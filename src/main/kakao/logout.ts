import { WebContentsView } from "electron";

import { KAKAO_BASE_URLS } from "../../shared/kakao-url-policy";
import { KAKAO_ACCOUNT_VALIDATION_SELECTORS } from "./account-validation-dom";
import { KAKAO_PARTITION } from "./session";

// Runs in an isolated world. Only return UI states, never page or account data.
export function checkLogoutPage(
  origin: string,
  selectors: typeof KAKAO_ACCOUNT_VALIDATION_SELECTORS,
  canClick: boolean,
) {
  if (location.origin !== origin || document.readyState === "loading")
    return "wait";
  const visible = (selector: string) => {
    const el = document.querySelector<HTMLElement>(selector);
    return el &&
      el.getClientRects().length &&
      getComputedStyle(el).visibility === "visible"
      ? el
      : null;
  };
  const logout = visible(selectors.GGB_LOGOUT_BTN);
  const account = visible(selectors.GGB_NICKNAME);
  if (
    logout &&
    account &&
    canClick &&
    logout instanceof HTMLButtonElement &&
    !logout.disabled &&
    logout.getAttribute("aria-disabled") !== "true" &&
    logout.textContent?.trim() === "로그아웃" &&
    document.querySelectorAll(selectors.GGB_LOGOUT_BTN).length === 1
  ) {
    logout.click();
    return "clicked";
  }
  if (
    !logout &&
    !account &&
    !visible(selectors.STATUS_NICKNAME) &&
    visible(selectors.GGB_LOGIN_BTN) &&
    visible(selectors.STATUS_LOGIN_BTN)
  )
    return "signed-out";
  return "wait";
}

// No login preload: the regular account window would sign back in or close
// before the provider's logout navigation finishes.
export async function logoutKakao(signal: AbortSignal): Promise<boolean> {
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
  const timer = setTimeout(close, 20000);
  try {
    view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    const origin = KAKAO_BASE_URLS.POE1;
    const args = JSON.stringify(KAKAO_ACCOUNT_VALIDATION_SELECTORS);
    let canClick = true;
    let signedOut = false;
    let returned = false;
    await page.loadURL(origin);
    page.on("did-navigate", (_event, url) => {
      // The initial header can still be rendering. Only trust a fresh
      // home document after the official logout redirect.
      returned = !canClick && URL.parse(url)?.origin === origin;
      signedOut = false;
    });
    while (!page.isDestroyed() && !signal.aborted) {
      if (
        !page.isLoadingMainFrame() &&
        URL.parse(page.getURL())?.origin === origin
      ) {
        const code = `(${checkLogoutPage.toString()})(${JSON.stringify(origin)},${args},${canClick})`;
        const state = await page.executeJavaScriptInIsolatedWorld(1001, [
          { code },
        ]);
        if (state === "clicked") canClick = false;
        if (state === "signed-out" && signedOut && !page.isLoadingMainFrame())
          return true;
        signedOut = returned && state === "signed-out";
      } else signedOut = false;
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", close);
    close();
  }
}
