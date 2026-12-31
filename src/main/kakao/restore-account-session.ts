import path from "node:path";

import { WebContentsView } from "electron";

import { KAKAO_BASE_URLS } from "../../shared/kakao-url-policy";
import { isExpectedNavigationAbort } from "./navigation-error";
import { KAKAO_PARTITION } from "./session";

import type { SessionCheckResult } from "./account-summary";
import type { createKakaoPageFilter } from "./session";

// Run the same validation preload as Settings without borrowing the game
// window. Its login-required result ends the check before credential entry.
export async function restoreAccountSession(
  signal: AbortSignal,
  bind: (id: number, parentId?: number) => void,
  accepts: ReturnType<typeof createKakaoPageFilter>,
): Promise<SessionCheckResult> {
  if (signal.aborted) return "error";
  const views = new Map<Electron.WebContents, WebContentsView>();
  const { promise, resolve } = Promise.withResolvers<SessionCheckResult>();
  const stop = () => resolve("error");
  const preferences = {
    partition: KAKAO_PARTITION,
    preload: path.join(__dirname, "kakao/preload.js"),
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    backgroundThrottling: false,
    disableDialogs: true,
  };

  function createView(
    options: Electron.WebContentsViewConstructorOptions = {},
    parentId?: number,
  ): Electron.WebContents {
    const view = new WebContentsView({
      ...options,
      webPreferences: { ...options.webPreferences, ...preferences },
    });
    view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    const page = view.webContents;
    views.set(page, view);
    page.setAudioMuted(true);
    bind(page.id, parentId);
    page.ipc.on("kakao:account-id-fetched", (event, id, documentId) => {
      if (id && accepts(event, documentId, "kakao:account-id-fetched"))
        resolve("restored");
    });
    page.ipc.on("kakao:login-required", (event, _data, documentId) => {
      if (accepts(event, documentId, "kakao:login-required"))
        resolve("login-required");
    });
    page.setWindowOpenHandler(() => {
      if (signal.aborted || views.size >= 3) return { action: "deny" };
      // Keep the provider's opener relationship, but never create a native
      // popup or attach any of the validation views to the launcher.
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          show: false,
          webPreferences: preferences,
        },
        createWindow: (child) => createView(child, page.id),
      };
    });
    return page;
  }

  const timeout = setTimeout(stop, 20000);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const root = createView();
    root.once("destroyed", stop);
    void root
      .loadURL(KAKAO_BASE_URLS.POE1 + "/#validateLogin")
      .catch((error) => {
        // The login redirect may replace the initial page before load completes.
        if (!isExpectedNavigationAbort(error)) stop();
      });
    return await promise;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
    // A callback can already have closed its popup and destroyed its view.
    for (const webContents of views.keys())
      if (!webContents.isDestroyed()) webContents.close();
  }
}
