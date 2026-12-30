// @vitest-environment node
import {
  mkdtempSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { registerKakaoLoginCredentialIpc } from "../kakao/login-credentials";
import type { IpcMainInvokeEvent, WebContents } from "electron";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const electron = vi.hoisted(() => {
  const kakaoSession = {};
  const cipher = new Map<string, string>();
  let sequence = 0;
  return {
    handlers: new Map<string, Handler>(),
    kakaoSession,
    getPath: vi.fn<() => string>(),
    encrypt: vi.fn((value: string) => {
      const token = `test-encrypted-${++sequence}`;
      cipher.set(token, value);
      return Buffer.from(token);
    }),
    decrypt: vi.fn((buffer: Buffer) => {
      const value = cipher.get(buffer.toString());
      if (value === undefined) throw new Error("Unknown ciphertext");
      return value;
    }),
    encryptionAvailable: vi.fn(() => true),
  };
});

vi.mock("electron", () => {
  const api = {
    app: { getPath: electron.getPath },
    ipcMain: {
      on: (channel: string, callback: Handler) =>
        electron.handlers.set(channel, callback),
      handle: (channel: string, callback: Handler) =>
        electron.handlers.set(channel, callback),
    },
    session: { fromPartition: () => electron.kakaoSession },
    safeStorage: {
      isEncryptionAvailable: electron.encryptionAvailable,
      encryptString: electron.encrypt,
      decryptString: electron.decrypt,
    },
  };
  return { ...api, default: api };
});

const fixture = {
  loginId: "test@example.invalid",
  password: "isolated-fixture-password",
};
const appFrame = { detached: false };
const appEvent = {
  sender: { mainFrame: appFrame },
  senderFrame: appFrame,
} as unknown as IpcMainInvokeEvent;

function loginEvent() {
  const frame = {
    detached: false,
    url: "https://accounts.kakao.com/login/?continue=example",
    origin: "https://accounts.kakao.com",
  };
  return {
    sender: {
      id: 5,
      isDestroyed: () => false,
      mainFrame: frame,
      session: electron.kakaoSession,
    },
    senderFrame: frame,
  };
}

function invoke(channel: string, event: unknown, ...args: unknown[]) {
  return electron.handlers.get(`kakao-credentials:${channel}`)!(
    event as IpcMainInvokeEvent,
    ...args,
  );
}

let directory: string;
let file: string;
let trigger: string;
let isolated: boolean;
const consent = vi.fn(async () => true);
let task: number;
const successfulDocument = vi.fn(() => true);
let flow: ReturnType<typeof registerKakaoLoginCredentialIpc>;
function home(path = "https://poe.kakaogames.com/") {
  const message = loginEvent();
  message.senderFrame.url = path;
  message.senderFrame.origin = new URL(path).origin;
  return message as unknown as Electron.IpcMainEvent;
}
async function approve(event: ReturnType<typeof loginEvent>, value = fixture) {
  const request = { ...event, returnValue: false };
  await invoke("ask", request, 34);
  expect(request.returnValue).toBe(true);
  invoke("stage", event, 34, value);
}
function verified() {
  flow.accountVerified(home(), 34, "verified");
}

async function register() {
  const { registerKakaoLoginCredentialIpc } =
    await import("../kakao/login-credentials");
  flow = registerKakaoLoginCredentialIpc({
    askToSave: consent,
    gate: {
      successfulDocument,
      taskId: () => task,
      accepts: (id, documentId) => id === 5 && documentId === 34,
    },
    getTrigger: () => trigger,
    getAppContents: () => appEvent.sender as WebContents,
    isIsolated: () => isolated,
  });
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  directory = mkdtempSync(path.join(tmpdir(), "poe2-kakao-credential-test-"));
  file = path.join(directory, "kakao-login-credentials.bin");
  electron.getPath.mockReturnValue(directory);
  electron.encryptionAvailable.mockReturnValue(true);
  trigger = "ACCOUNT_MANUAL_LOGIN";
  isolated = true;
  task = 100;
  await register();
});

afterEach(() => {
  flow.discard();
  electron.handlers.clear();
  try {
    unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  rmdirSync(directory);
});

it.runIf(process.platform === "win32")(
  "keeps only ciphertext on disk and clears autofill from the app window",
  async () => {
    const event = loginEvent();
    expect(invoke("read", event, 34)).toEqual({ credentials: null });
    await approve(event);
    expect(() => readFileSync(file)).toThrow(/ENOENT/);
    verified();
    const firstCiphertext = readFileSync(file);
    expect(firstCiphertext.toString()).toMatch(/^test-encrypted-\d+$/);
    vi.resetModules();
    await register();
    expect(invoke("read", event, 34)).toEqual({ credentials: fixture });

    const replacement = { loginId: "replacement", password: "new-fixture-pw" };
    await approve(event, replacement);
    expect(readFileSync(file)).toEqual(firstCiphertext);
    verified();
    expect(readFileSync(file)).not.toEqual(firstCiphertext);
    expect(invoke("read", event, 34)).toEqual({ credentials: replacement });
    expect(invoke("delete", event)).toBe(false);
    writeFileSync(`${file}.tmp`, firstCiphertext);
    expect(invoke("delete", appEvent)).toBe(true);
    expect(invoke("read", event, 34)).toEqual({ credentials: null });
    expect(() => readFileSync(file)).toThrow(/ENOENT/);
    expect(() => readFileSync(`${file}.tmp`)).toThrow(/ENOENT/);
  },
);

it("does not give secrets to wrong frames, origins, documents, or background checks", () => {
  const event = loginEvent();
  expect(invoke("read", event, null)).toBeNull();
  invoke("stage", event, 33, fixture);
  expect(
    invoke("read", { ...event, senderFrame: { ...event.senderFrame } }, 34),
  ).toBeNull();
  expect(
    invoke("read", { ...event, sender: { ...event.sender, session: {} } }, 34),
  ).toBeNull();
  event.senderFrame.url = "https://accounts.kakao.com/qr_login";
  expect(invoke("read", event, 34)).toBeNull();
  event.senderFrame.url = "https://accounts.kakao.com/login";
  event.senderFrame.origin = "null";
  expect(invoke("read", event, 34)).toBeNull();
  trigger = "ACCOUNT_VALIDATION";
  expect(invoke("read", loginEvent(), 34)).toBeNull();
  trigger = "GAME_START_POE2";
  isolated = false;
  expect(invoke("read", loginEvent(), 34)).toBeNull();
  expect(electron.decrypt).not.toHaveBeenCalled();
  expect(electron.encrypt).not.toHaveBeenCalled();
});

it("leaves the normal login path available when encryption is unavailable", () => {
  electron.encryptionAvailable.mockReturnValue(false);
  const event = loginEvent();
  expect(invoke("read", event, 34)).toBeNull();
  invoke("stage", event, 34, fixture);
  expect(electron.encrypt).not.toHaveBeenCalled();
});

it("only stages once with affirmative consent on the matching document", async () => {
  const event = loginEvent();
  consent.mockResolvedValueOnce(false);
  const request = { ...event, returnValue: true };
  await invoke("ask", request, 34);
  expect(request.returnValue).toBe(false);
  invoke("stage", event, 34, fixture);
  expect(electron.encrypt).not.toHaveBeenCalled();
  await approve(event);
  invoke("stage", event, 34, fixture);
  expect(electron.encrypt).toHaveBeenCalledOnce();
  task++;
  flow.accountVerified(home(), 34, "unrelated");
  expect(() => readFileSync(file)).toThrow(/ENOENT/);
});

it("keeps a manual save pending until its own successful home document confirms an account", async () => {
  await approve(loginEvent());
  trigger = "ACCOUNT_VALIDATION";
  verified();
  trigger = "ACCOUNT_MANUAL_LOGIN";
  successfulDocument.mockReturnValueOnce(false);
  verified();
  flow.accountVerified(
    home("https://member.kakaogames.com/login"),
    34,
    "fixture",
  );
  flow.accountVerified(home(), 34, " ");
  expect(() => readFileSync(file)).toThrow(/ENOENT/);
  verified();
  expect(invoke("read", loginEvent(), 34)).toEqual({ credentials: fixture });
});

it("rejects an earlier consent if the document changes while deciding", async () => {
  const event = loginEvent();
  const decision = Promise.withResolvers<boolean>();
  consent.mockReturnValueOnce(decision.promise);
  const request = { ...event, returnValue: true };
  const result = invoke("ask", request, 34);
  event.senderFrame.detached = true;
  decision.resolve(true);
  await result;
  expect(request.returnValue).toBe(false);
  expect(electron.encrypt).not.toHaveBeenCalled();
});

it("requires a matching game task and an authenticated launcher completion document", async () => {
  trigger = "GAME_START_POE2";
  await approve(loginEvent());
  invoke("game-authorized", home(), 34);
  invoke(
    "game-authorized",
    home("https://pubsvc.kakaogames.com/game/completed.html"),
    34,
  );
  const done = home("https://pubsvc.kakaogames.com/launcher/completed.html");
  successfulDocument.mockReturnValueOnce(false);
  invoke("game-authorized", done, 34);
  expect(() => readFileSync(file)).toThrow(/ENOENT/);
  task++;
  invoke("game-authorized", done, 34);
  task--;
  expect(() => readFileSync(file)).toThrow(/ENOENT/);
  invoke("game-authorized", done, 34);
  expect(invoke("read", loginEvent(), 34)).toEqual({ credentials: fixture });
});

it("preserves consent across history changes on the submitting login document only", async () => {
  trigger = "GAME_START_POE2";
  await approve(loginEvent());
  flow.navigated(5, "https://accounts.kakao.com/login/?step=next", 34);
  flow.navigated(5, "https://accounts.kakao.com/login/#continue", 34);
  const done = home(
    "https://pubsvc.kakaogames.com/securitycenter/completed.html",
  );
  invoke("game-authorized", done, 34);
  expect(invoke("read", loginEvent(), 34)).toEqual({ credentials: fixture });
});

it.each([
  "retry",
  "other-document",
  "other-window",
  "returned",
  "qr",
  "simple",
  "delete",
  "cancel",
  "timeout",
])("discards the pending replacement on %s", async (reason) => {
  vi.useFakeTimers();
  try {
    const event = loginEvent();
    await approve(event);
    if (reason === "retry")
      flow.navigated(5, "https://accounts.kakao.com/login/");
    if (reason === "other-document")
      flow.navigated(5, event.senderFrame.url, 35);
    if (reason === "other-window") flow.navigated(7, event.senderFrame.url, 34);
    if (reason === "returned") {
      flow.navigated(5, "https://accounts.kakao.com/other", 34);
      flow.navigated(5, event.senderFrame.url, 34);
    }
    if (reason === "qr")
      flow.navigated(5, "https://accounts.kakao.com/qr_login", 34);
    if (reason === "simple")
      flow.navigated(5, "https://accounts.kakao.com/login/simple", 34);
    if (reason === "delete") invoke("delete", appEvent);
    if (reason === "cancel") invoke("discard", event, 34);
    if (reason === "timeout") vi.advanceTimersByTime(301000);
    verified();
    expect(() => readFileSync(file)).toThrow(/ENOENT/);
  } finally {
    vi.useRealTimers();
  }
});
