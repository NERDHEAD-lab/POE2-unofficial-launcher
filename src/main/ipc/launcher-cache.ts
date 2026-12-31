import {
  ipcMain,
  session,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";

import { newsService } from "../services/NewsService";

export function registerLauncherCacheIpc(
  getMainWindow: () => BrowserWindow | null,
  partitions: string[],
) {
  function sessionsFor(event: IpcMainInvokeEvent) {
    const main = getMainWindow()?.webContents;
    if (!main || event.sender !== main || event.senderFrame !== main.mainFrame)
      throw new Error("Unexpected cache request");
    return [
      main.session,
      ...partitions.map((name) => session.fromPartition(name)),
    ];
  }

  ipcMain.handle("launcher-cache:size", async (event) => {
    const sizes = await Promise.all(
      sessionsFor(event).map((s) => s.getCacheSize()),
    );
    return sizes.reduce(
      (total, size) => total + size,
      newsService.getContentCacheSize(),
    );
  });

  ipcMain.handle("launcher-cache:clear", async (event) => {
    const sessions = sessionsFor(event);
    // Only HTTP responses. Cookies and site storage belong to the user's login.
    const results = await Promise.allSettled([
      ...sessions.map((s) => s.clearCache()),
      Promise.resolve().then(() => newsService.clearContentCache()),
    ]);
    return results.every((result) => result.status === "fulfilled");
  });
}
