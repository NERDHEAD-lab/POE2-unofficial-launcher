import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, ipcMain, safeStorage, session } from "electron";

import {
  isKakaoPasswordLoginUrl,
  isKakaoLauncherUrl,
  isKakaoPoeHomeUrl,
  KAKAO_ACCOUNTS_ORIGIN,
} from "../../shared/kakao-url-policy";
import { KAKAO_PARTITION } from "./session";

import type { KakaoChallengeGate } from "./cloudflare-challenge";
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

export type KakaoLoginCredentials = { loginId: string; password: string };
export type KakaoLoginAutofillState = {
  credentials: KakaoLoginCredentials | null;
};

function credentialPath(): string {
  return path.join(app.getPath("userData"), "kakao-login-credentials.bin");
}

function writeCredential(encrypted: Buffer) {
  const destination = credentialPath();
  // The main process is a single writer. Remove a staged write left by a crash.
  const temporary = `${destination}.tmp`;
  rmSync(temporary, { force: true });
  try {
    writeFileSync(temporary, encrypted, { flag: "wx", mode: 0o600 });
    renameSync(temporary, destination);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function canEncrypt() {
  return process.platform === "win32" && safeStorage.isEncryptionAvailable();
}

function isLoginCredentials(value: unknown): value is KakaoLoginCredentials {
  if (typeof value !== "object" || value === null) return false;
  const { loginId, password } = value as Partial<KakaoLoginCredentials>;
  return (
    typeof loginId === "string" &&
    loginId.trim().length > 0 &&
    loginId.length <= 512 &&
    typeof password === "string" &&
    password.length > 0 &&
    password.length <= 4096
  );
}

export function registerKakaoLoginCredentialIpc({
  gate,
  askToSave,
  getTrigger,
  getAppContents,
  isIsolated,
}: {
  gate: Pick<KakaoChallengeGate, "accepts" | "taskId" | "successfulDocument">;
  askToSave: (sender: WebContents, update: boolean) => Promise<boolean>;
  getTrigger: (webContentsId: number) => string | null;
  getAppContents: () => WebContents | undefined;
  isIsolated: (contents: WebContents) => boolean;
}) {
  type Sender = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;
  const acceptsPage = (
    { sender, senderFrame }: Sender,
    documentId: unknown,
  ) => {
    if (
      !senderFrame ||
      sender.isDestroyed() ||
      senderFrame.detached ||
      senderFrame !== sender.mainFrame ||
      sender.session !== session.fromPartition(KAKAO_PARTITION) ||
      !isIsolated(sender) ||
      typeof documentId !== "number" ||
      !gate.accepts(sender.id, documentId)
    ) {
      return null;
    }
    const url = URL.parse(senderFrame.url);
    return url?.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      url.origin === senderFrame.origin
      ? url
      : null;
  };
  const acceptsLoginPage = (event: Sender, documentId: unknown) => {
    const url = acceptsPage(event, documentId);
    const { sender } = event;
    const trigger = getTrigger(sender.id);
    return (
      url !== null &&
      isKakaoPasswordLoginUrl(url) &&
      (trigger === "ACCOUNT_MANUAL_LOGIN" ||
        trigger === "GAME_START_POE1" ||
        trigger === "GAME_START_POE2")
    );
  };

  // A grant is one-shot and bound to this exact top-level document.
  // A pending replacement is encrypted in memory only until authentication.
  let grant:
    { senderId: number; documentId: number; expiresAt: number } | undefined;
  let pending:
    | {
        task: number;
        trigger: string;
        encrypted: Buffer;
        form?: { senderId: number; documentId: number; pathname: string };
      }
    | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  function discard() {
    revision++;
    grant = undefined;
    pending?.encrypted.fill(0);
    pending = undefined;
    clearTimeout(expiry);
  }
  function commit() {
    if (!pending) return;
    try {
      writeCredential(pending.encrypted);
    } catch {
      // A write failure must not interrupt authentication or game launch.
    } finally {
      discard();
    }
  }
  function readStored() {
    try {
      const value: unknown = JSON.parse(
        safeStorage.decryptString(readFileSync(credentialPath())),
      );
      return isLoginCredentials(value) ? value : null;
    } catch {
      return null;
    }
  }

  ipcMain.handle(
    "kakao-credentials:read",
    (event, documentId: unknown): KakaoLoginAutofillState | null => {
      if (!acceptsLoginPage(event, documentId) || !canEncrypt()) return null;
      discard();
      return { credentials: readStored() };
    },
  );

  // Delay only the submitting page. Main and the launcher's trusted dialog
  // keep processing events. Always release the original event, even on error.
  ipcMain.on("kakao-credentials:ask", async (event, documentId: unknown) => {
    let approved = false;
    try {
      if (
        typeof documentId !== "number" ||
        !acceptsLoginPage(event, documentId) ||
        !canEncrypt()
      )
        return;
      discard();
      const request = revision;
      const accepted = await askToSave(event.sender, !!readStored());
      if (
        accepted &&
        revision === request &&
        acceptsLoginPage(event, documentId)
      ) {
        grant = {
          senderId: event.sender.id,
          documentId,
          expiresAt: Date.now() + 3000,
        };
        approved = true;
      }
    } catch {
      approved = false;
    } finally {
      event.returnValue = approved;
    }
  });
  ipcMain.on(
    "kakao-credentials:stage",
    (event, documentId: unknown, value: unknown) => {
      if (
        !grant ||
        grant.senderId !== event.sender.id ||
        grant.documentId !== documentId ||
        !acceptsLoginPage(event, documentId)
      )
        return;
      const permit = grant;
      grant = undefined;
      const task = gate.taskId(event.sender.id);
      const trigger = getTrigger(event.sender.id);
      if (
        permit.expiresAt <= Date.now() ||
        task === undefined ||
        !trigger ||
        !canEncrypt() ||
        !isLoginCredentials(value)
      )
        return;
      try {
        const { loginId, password } = value;
        pending = {
          task,
          trigger,
          form: {
            senderId: permit.senderId,
            documentId: permit.documentId,
            pathname: new URL(event.sender.mainFrame.url).pathname,
          },
          encrypted: safeStorage.encryptString(
            JSON.stringify({ loginId, password }),
          ),
        };
        expiry = setTimeout(discard, 5 * 60_000);
      } catch {
        discard();
      }
    },
  );
  ipcMain.on("kakao-credentials:discard", (event, documentId: unknown) => {
    if (
      acceptsLoginPage(event, documentId) &&
      pending?.task === gate.taskId(event.sender.id)
    )
      discard();
  });
  ipcMain.on(
    "kakao-credentials:game-authorized",
    (event, documentId: unknown) => {
      if (
        !pending ||
        !pending.trigger.startsWith("GAME_START_") ||
        pending.trigger !== getTrigger(event.sender.id) ||
        pending.task !== gate.taskId(event.sender.id)
      )
        return;
      const url = acceptsPage(event, documentId);
      if (
        url &&
        isKakaoLauncherUrl(url) &&
        ["/launcher/completed.html", "/securitycenter/completed.html"].includes(
          url.pathname,
        ) &&
        gate.successfulDocument(event.sender.id, url)
      )
        commit();
    },
  );

  ipcMain.handle("kakao-credentials:delete", ({ sender, senderFrame }) => {
    if (
      sender !== getAppContents() ||
      !senderFrame ||
      senderFrame.detached ||
      senderFrame !== sender.mainFrame
    ) {
      return false;
    }
    discard();
    try {
      const destination = credentialPath();
      rmSync(`${destination}.tmp`, { force: true });
      rmSync(destination, { force: true });
      return true;
    } catch {
      return false;
    }
  });
  return {
    discard,
    validationStarted(sourceTask: number | undefined, targetId: number) {
      const next = gate.taskId(targetId);
      if (
        !pending ||
        pending.trigger !== "ACCOUNT_MANUAL_LOGIN" ||
        pending.task !== sourceTask ||
        next === undefined
      ) {
        discard();
        return;
      }
      pending.task = next;
      pending.trigger = "ACCOUNT_VALIDATION";
    },
    accountVerified(event: IpcMainEvent, documentId: unknown, id: string) {
      if (
        !pending ||
        pending.trigger !== "ACCOUNT_VALIDATION" ||
        pending.task !== gate.taskId(event.sender.id) ||
        typeof id !== "string" ||
        !id.trim()
      )
        return;
      const url = acceptsPage(event, documentId);
      if (
        url &&
        isKakaoPoeHomeUrl(url) &&
        gate.successfulDocument(event.sender.id, url)
      )
        commit();
    },
    navigated(senderId: number, url: string, inPageDocumentId?: number | null) {
      if (!pending || pending.task !== gate.taskId(senderId)) return;
      const destination = URL.parse(url);
      const { form } = pending;
      // Kakao updates history on submit. Only retain the original password
      // form across query/hash changes, never a new login or a return to it.
      if (form?.senderId === senderId) {
        if (
          inPageDocumentId === form.documentId &&
          destination &&
          isKakaoPasswordLoginUrl(destination) &&
          destination.pathname === form.pathname
        )
          return;
        pending.form = undefined;
      }
      if (
        destination?.origin === KAKAO_ACCOUNTS_ORIGIN &&
        (isKakaoPasswordLoginUrl(destination) ||
          destination.pathname.includes("qr_login") ||
          destination.pathname.includes("/login/simple"))
      )
        discard();
    },
  };
}
