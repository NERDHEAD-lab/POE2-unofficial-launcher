import { WebContentsView } from "electron";

import { KAKAO_BASE_URLS } from "../../shared/kakao-url-policy";
import { KAKAO_ACCOUNT_VALIDATION_SELECTORS } from "./account-validation-dom";
import { KAKAO_PARTITION } from "./session";

import type { KakaoAccountSummary } from "../../shared/types";

// Self-contained for the isolated world. Never return the Kakao email or page HTML.
export function readAccountHeader(
  origin: string,
  selectors: typeof KAKAO_ACCOUNT_VALIDATION_SELECTORS,
  sync: "allow" | "manual" | "started",
): KakaoAccountSummary | "sync" | "wait" {
  if (
    location.origin !== origin ||
    location.pathname !== "/" ||
    document.readyState === "loading"
  )
    return "wait";
  const visible = (
    selector: string,
    match?: (node: HTMLElement) => boolean,
  ) => {
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>(selector),
    ).filter(
      (node) =>
        (!match || match(node)) &&
        node.getClientRects().length &&
        getComputedStyle(node).visibility === "visible",
    );
    return nodes.length === 1 ? nodes[0] : null;
  };
  const upper = visible(selectors.GGB_NICKNAME)?.textContent?.trim();
  // Sign-up and support links on the same row share the login CSS class.
  const login = visible(
    selectors.STATUS_LOGIN_BTN,
    (node) =>
      node instanceof HTMLAnchorElement &&
      node.textContent?.trim() === "로그인" &&
      node.origin === origin &&
      node.pathname === "/login",
  );
  const profile = visible(selectors.STATUS_NICKNAME);
  if (!upper) {
    return !profile && login && visible(selectors.GGB_LOGIN_BTN)
      ? { loginRequired: true }
      : "wait";
  }
  if (visible(selectors.GGB_LOGIN_BTN)) return "wait";
  if (!profile && login) {
    if (sync === "manual") return { loginRequired: true };
    if (sync === "started") return "wait";
    login.click();
    return "sync";
  }

  const id = profile?.textContent?.trim();
  if (!id || login) return "wait";
  // The shop displays an unlabelled number next to a coin. Exclude guild
  // balances, messages and other numeric content on the same page.
  const balance = visible(
    "#statusBar .purchaseLink .shopCurrentCoinValue.account",
  );
  const amount = balance?.textContent?.trim();
  if (
    !amount ||
    balance?.childElementCount ||
    !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount)
  )
    return { id };
  const points = Number(amount.replaceAll(",", ""));
  return Number.isSafeInteger(points) ? { id, points } : { id };
}

const unavailable: KakaoAccountSummary = { status: "error" };

// A passive check must not take over the game window or load its login preload.
async function readSummary(
  signal: AbortSignal,
  maySync: boolean,
): Promise<KakaoAccountSummary> {
  const view = new WebContentsView({
    webPreferences: {
      partition: KAKAO_PARTITION,
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
      disableDialogs: true,
    },
  });
  const page = view.webContents;
  const close = () => {
    if (!page.isDestroyed()) page.close();
  };
  signal.addEventListener("abort", close, { once: true });
  const timer = setTimeout(close, 15000);
  try {
    view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    page.setAudioMuted(true);
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    const origin = KAKAO_BASE_URLS.POE1;
    const args = JSON.stringify(KAKAO_ACCOUNT_VALIDATION_SELECTORS);
    let sync = maySync ? "allow" : "manual";
    await page.loadURL(origin);
    let previous: KakaoAccountSummary | undefined;
    let attempts = 0;
    while (!signal.aborted && !page.isDestroyed()) {
      if (
        !page.isLoadingMainFrame() &&
        URL.parse(page.getURL())?.origin === origin
      ) {
        const code = `(${readAccountHeader.toString()})(${JSON.stringify(origin)},${args},${JSON.stringify(sync)})`;
        const result: ReturnType<typeof readAccountHeader> =
          await page.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
        if (signal.aborted || page.isDestroyed()) return unavailable;
        if (result === "sync") sync = "started";
        if (
          typeof result === "object" &&
          result &&
          !page.isLoadingMainFrame()
        ) {
          attempts = previous && result.id === previous.id ? attempts + 1 : 1;
          if (
            attempts >= 2 &&
            (result.loginRequired ||
              result.points !== undefined ||
              attempts >= 5)
          )
            return result;
          previous = result;
        } else previous = undefined;
      } else previous = undefined;
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    return unavailable;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", close);
    close();
  }
}

export type SessionCheckResult = "restored" | "login-required" | "error";

export class KakaoAccountReader {
  private sessionCheck: "initial" | "complete" | "failed" = "initial";
  private pending?: {
    controller: AbortController;
    result: Promise<KakaoAccountSummary>;
  };

  constructor(
    private readonly checkSession?: (
      signal: AbortSignal,
    ) => Promise<SessionCheckResult>,
  ) {}

  private async readCurrent(
    signal: AbortSignal,
    maySync: boolean,
    retry: boolean,
  ) {
    const header = await readSummary(signal, maySync);
    if (signal.aborted || header.status === "error") return unavailable;
    if (this.sessionCheck === "complete" || !this.checkSession) return header;

    // After restarting Electron, both website headers can appear signed out
    // while Kakao can still resume the session. Never repeat SSO on each poll.
    if (!maySync || !header.loginRequired) {
      this.sessionCheck = "complete";
      return header;
    }
    if (this.sessionCheck === "failed" && !retry) return unavailable;
    const result = await this.checkSession(signal).catch(
      () => "error" as const,
    );
    if (signal.aborted) return unavailable;
    this.sessionCheck = result === "error" ? "failed" : "complete";
    if (result === "error") return unavailable;
    if (result === "login-required") return header;
    return readSummary(signal, maySync);
  }

  read(maySync: boolean, retry = false) {
    if (this.pending) return this.pending.result;
    const controller = new AbortController();
    const result = this.readCurrent(controller.signal, maySync, retry)
      .catch(() => unavailable)
      .finally(() => {
        if (this.pending?.controller === controller) this.pending = undefined;
      });
    this.pending = { controller, result };
    return result;
  }
  cancel() {
    this.pending?.controller.abort();
    this.pending = undefined;
  }
}
