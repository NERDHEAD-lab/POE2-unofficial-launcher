import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  EventType,
  type AppContext,
  type UIUpdateDownloadEvent,
  type UIUpdateInstallEvent,
} from "../events/types";

type AutoUpdaterListener = (...args: unknown[]) => void;

const mocks = vi.hoisted(() => ({
  app: {
    getPath: vi.fn((name: string) =>
      name === "appData"
        ? "C:\\Users\\test\\AppData\\Roaming"
        : "C:\\test\\app.exe",
    ),
    getVersion: vi.fn(() => "1.3.3"),
    isPackaged: true,
    isReady: () => true,
    on: vi.fn(),
    exit: vi.fn(),
    relaunch: vi.fn(),
    quit: vi.fn(),
  },
  ipcOn: vi.fn(),
  nativeUpdater: { once: vi.fn(), removeListener: vi.fn() },
  autoUpdaterListeners: new Map<string, AutoUpdaterListener>(),
  autoUpdater: {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    on: vi.fn(),
    quitAndInstall: vi.fn(),
  },
  axiosGet: vi.fn(),
  axiosIsAxiosError: vi.fn(),
  fetchChangelogs: vi.fn(),
  emit: vi.fn(),
  flush: vi.fn(),
  stop: vi.fn(),
  prepareTrayRestart: vi.fn(() => true),
  clearTrayRestart: vi.fn(),
  saveDiagnostic: vi.fn(),
  showErrorBox: vi.fn(),
  logger: {
    log: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("electron", () => ({
  app: mocks.app,
  BrowserWindow: { getAllWindows: () => [] },
  autoUpdater: mocks.nativeUpdater,
  ipcMain: { on: mocks.ipcOn },
  session: { fromPartition: () => ({ cookies: { flushStore: mocks.flush } }) },
  dialog: { showErrorBox: mocks.showErrorBox },
}));

vi.mock("../kakao/automation-page-dump", () => ({
  discardAutomationDumpSession: vi.fn(),
}));
vi.mock("../idle-update-restart", () => ({
  prepareTrayRestart: mocks.prepareTrayRestart,
  clearTrayRestart: mocks.clearTrayRestart,
}));
vi.mock("../services/ServiceManager", () => ({
  serviceManager: { get: () => undefined, stopAll: mocks.stop },
}));

vi.mock("electron-updater", () => ({
  autoUpdater: mocks.autoUpdater,
}));

vi.mock("axios", () => ({
  default: {
    get: mocks.axiosGet,
    isAxiosError: mocks.axiosIsAxiosError,
  },
}));

vi.mock("../services/ChangelogService", () => ({
  changelogService: {
    fetchChangelogs: mocks.fetchChangelogs,
  },
}));

vi.mock("../events/EventBus", () => ({ eventBus: { emit: mocks.emit } }));

vi.mock("../utils/logger", () => ({
  logger: mocks.logger,
}));

vi.mock("../utils/powershell", () => ({
  PowerShellManager: {
    getInstance: vi.fn(() => ({
      cleanup: vi.fn(),
    })),
  },
}));

const context = {
  mainWindow: null,
} as unknown as AppContext;
let nativeUpdaterEvents: EventEmitter;

const downloadEvent: UIUpdateDownloadEvent = {
  type: EventType.UI_UPDATE_DOWNLOAD,
  payload: undefined,
};

const installEvent: UIUpdateInstallEvent = {
  type: EventType.UI_UPDATE_INSTALL,
  payload: { isSilent: false },
};

const createWindowContext = () => {
  const send = vi.fn();
  const getConfig = vi.fn((_key: string) => false);
  const windowContext = {
    getConfig,
    mainWindow: {
      isDestroyed: () => false,
      webContents: { send },
    },
  } as unknown as AppContext;

  return { context: windowContext, send, getConfig };
};

const createDeferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, reject, resolve };
};

const emitAutoUpdaterEvent = (
  event: string,
  payload: unknown,
  context?: string,
) => {
  const listener = mocks.autoUpdaterListeners.get(event);
  expect(listener, `Missing autoUpdater listener for ${event}`).toBeDefined();
  return listener?.(payload, context);
};

async function loadUpdateHandler() {
  vi.resetModules();
  const handler = await import("../events/handlers/UpdateHandler");
  const { registerShutdownHandlers } = await import("../app-shutdown");
  registerShutdownHandlers(
    vi.fn(),
    handler.installDownloadedForRelaunch,
    mocks.saveDiagnostic,
    () => "other",
  );
  return handler;
}

// Exercise the same IPC and Electron events as the fatal-error button and updater.
const relaunch = () =>
  mocks.ipcOn.mock.calls.find(
    ([channel]) => channel === "app:relaunch",
  )![1]() as Promise<void>;
const beforeQuit = () => {
  const event = { preventDefault: vi.fn() };
  mocks.app.on.mock.calls.find(([channel]) => channel === "before-quit")![1](
    event,
  );
  return event;
};

describe("UpdateHandler", () => {
  beforeEach(() => {
    delete process.env.VITE_DEV_SERVER_URL;
    vi.clearAllMocks();
    mocks.autoUpdaterListeners.clear();
    mocks.autoUpdater.on.mockImplementation(
      (event: string, listener: AutoUpdaterListener) => {
        mocks.autoUpdaterListeners.set(event, listener);
        return mocks.autoUpdater;
      },
    );
    mocks.autoUpdater.downloadUpdate.mockResolvedValue(undefined);
    mocks.flush.mockResolvedValue(undefined);
    mocks.stop.mockResolvedValue(undefined);
    nativeUpdaterEvents = new EventEmitter();
    mocks.nativeUpdater.once.mockImplementation(
      nativeUpdaterEvents.once.bind(nativeUpdaterEvents),
    );
    mocks.nativeUpdater.removeListener.mockImplementation(
      nativeUpdaterEvents.removeListener.bind(nativeUpdaterEvents),
    );
    mocks.autoUpdater.quitAndInstall.mockReset();
    mocks.fetchChangelogs.mockResolvedValue([]);
    mocks.app.isPackaged = true;
    mocks.app.getVersion.mockReturnValue("1.3.3");
    mocks.autoUpdater.checkForUpdates.mockResolvedValue(undefined);
    mocks.axiosIsAxiosError.mockImplementation(
      (error: unknown) =>
        typeof error === "object" && error !== null && "isAxiosError" in error,
    );
  });

  const noGames = async () => true;
  async function automaticDownload() {
    const handler = await loadUpdateHandler();
    const { context, getConfig } = createWindowContext();
    getConfig.mockReturnValue(true);
    await handler.triggerUpdateCheck(context, true);
    await emitAutoUpdaterEvent("update-available", { version: "1.3.4" });
    expect(handler.hasAutomaticUpdateReady()).toBe(false);
    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
    return { ...handler, getConfig };
  }

  it("uses the downloaded version to restart silently only after opting in", async () => {
    const handler = await automaticDownload();
    handler.getConfig.mockReturnValue(false);
    await handler.installAutomaticUpdateIfIdle(() => true, noGames);
    expect(mocks.flush).not.toHaveBeenCalled();
    handler.getConfig.mockReturnValue(true);
    await handler.installAutomaticUpdateIfIdle(() => true, noGames);
    expect(mocks.prepareTrayRestart).toHaveBeenCalledWith("1.3.4");
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(mocks.clearTrayRestart).not.toHaveBeenCalled();
  });

  it("lets a scheduled patch start while cookies are saving and cancels the idle install", async () => {
    const handler = await automaticDownload();
    const { isShutdownRequested } = await import("../app-shutdown");
    const save = createDeferred();
    mocks.flush.mockReturnValueOnce(save.promise);
    let patchRunning = false;
    const install = handler.installAutomaticUpdateIfIdle(
      () => !patchRunning,
      noGames,
    );
    expect(mocks.flush).toHaveBeenCalledOnce();
    if (!isShutdownRequested()) patchRunning = true;
    save.resolve();
    await install;
    expect(patchRunning).toBe(true);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("rechecks for an external game after saving cookies", async () => {
    const handler = await automaticDownload();
    const save = createDeferred();
    mocks.flush.mockReturnValueOnce(save.promise);
    const check = vi.fn(async () => false);
    const install = handler.installAutomaticUpdateIfIdle(() => true, check);
    expect(check).not.toHaveBeenCalled();
    save.resolve();
    await install;
    expect(check).toHaveBeenCalledOnce();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("skips automatic installation on launcher exit triggered by game start", async () => {
    const handler = await automaticDownload();
    await handler.quitAfterGameStart();
    expect(mocks.app.quit).toHaveBeenCalledOnce();
    mocks.app.on.mock.calls.find(([channel]) => channel === "quit")![1]();
    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);
  });

  it("preserves a direct quit when a pending final game probe rejects", async () => {
    const handler = await automaticDownload();
    const probe = createDeferred<boolean>();
    const check = vi.fn(() => probe.promise);
    const install = handler.installAutomaticUpdateIfIdle(() => true, check);
    await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
    beforeQuit();
    probe.reject(new Error("process list unavailable"));
    await install;
    expect(mocks.showErrorBox).not.toHaveBeenCalled();
    expect(mocks.app.quit).toHaveBeenCalledOnce();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("never takes over a manual download, even after opting in", async () => {
    const handler = await loadUpdateHandler();
    const { context, getConfig } = createWindowContext();
    await handler.UpdateDownloadHandler.handle(downloadEvent, context);
    getConfig.mockReturnValue(true);
    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
    await handler.installAutomaticUpdateIfIdle(() => true, noGames);
    expect(mocks.flush).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it.each(["window", "opt-out", "cookies", "marker"])(
    "cancels idle installation before stopping services when interrupted by %s",
    async (reason) => {
      const handler = await automaticDownload();
      const save = createDeferred();
      mocks.flush.mockReturnValueOnce(save.promise);
      let idle = true;
      const install = handler.installAutomaticUpdateIfIdle(() => idle, noGames);
      if (reason === "window") idle = false;
      if (reason === "opt-out") handler.getConfig.mockReturnValue(false);
      if (reason === "marker")
        mocks.prepareTrayRestart.mockReturnValueOnce(false);
      if (reason === "cookies") save.reject(new Error("disk failure"));
      else save.resolve();
      await install;
      expect(mocks.stop).not.toHaveBeenCalled();
      expect(mocks.showErrorBox).not.toHaveBeenCalled();
      expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
      expect(mocks.app.quit).not.toHaveBeenCalled();
      handler.getConfig.mockReturnValue(true);
      await handler.installAutomaticUpdateIfIdle(() => true, noGames);
      expect(mocks.autoUpdater.quitAndInstall).toHaveBeenCalledOnce();
    },
  );

  it.each(["saving", "stopping"])(
    "honors an explicit quit while %s without relaunching",
    async (stage) => {
      const handler = await automaticDownload();
      const wait = createDeferred();
      (stage === "saving" ? mocks.flush : mocks.stop).mockReturnValueOnce(
        wait.promise,
      );
      const install = handler.installAutomaticUpdateIfIdle(() => true, noGames);
      if (stage === "stopping") {
        await vi.waitFor(() => expect(mocks.stop).toHaveBeenCalledOnce());
        const { isShutdownRequested } = await import("../app-shutdown");
        expect(isShutdownRequested()).toBe(true);
      }
      beforeQuit();
      wait.resolve();
      await install;
      expect(mocks.app.quit).toHaveBeenCalledOnce();
      expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
      expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
      if (stage === "stopping")
        expect(mocks.clearTrayRestart).toHaveBeenCalledOnce();
      else expect(mocks.prepareTrayRestart).not.toHaveBeenCalled();
    },
  );

  it("clears the restart intent without a dialog when a background installer fails", async () => {
    const handler = await automaticDownload();
    mocks.autoUpdater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error("installer failed");
    });
    await handler.installAutomaticUpdateIfIdle(() => true, noGames);
    expect(mocks.clearTrayRestart).toHaveBeenCalledOnce();
    expect(mocks.showErrorBox).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);
  });

  it("waits for shutdown preparation before installing and ignores duplicate requests", async () => {
    const pending = createDeferred();
    mocks.flush.mockReturnValueOnce(pending.promise);
    const { UpdateDownloadHandler, UpdateInstallHandler } =
      await loadUpdateHandler();
    await UpdateDownloadHandler.handle(downloadEvent, context);
    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });

    const first = UpdateInstallHandler.handle(installEvent, context);
    await relaunch();
    expect(beforeQuit().preventDefault).toHaveBeenCalledOnce();
    await UpdateInstallHandler.handle(
      { ...installEvent, payload: { isSilent: true } },
      context,
    );
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();

    pending.resolve();
    await first;
    expect(mocks.autoUpdater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(
      false,
      true,
    );
    expect(mocks.app.relaunch).not.toHaveBeenCalled();
  });

  it("keeps the downloaded update available for retry after storage preparation fails", async () => {
    mocks.flush.mockRejectedValueOnce(new Error("storage failure"));
    const { UpdateDownloadHandler, UpdateInstallHandler } =
      await loadUpdateHandler();
    await UpdateDownloadHandler.handle(downloadEvent, context);
    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });

    await UpdateInstallHandler.handle(installEvent, context);
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(mocks.app.quit).not.toHaveBeenCalled();
    expect(mocks.showErrorBox).toHaveBeenCalledTimes(1);

    await UpdateInstallHandler.handle(installEvent, context);
    expect(mocks.flush).toHaveBeenCalledTimes(2);
    expect(mocks.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it("does not stop the app for an install request without a completed download", async () => {
    const { UpdateInstallHandler } = await loadUpdateHandler();
    await UpdateInstallHandler.handle(installEvent, context);
    expect(mocks.flush).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it.each(["event", "throw"])(
    "quits without auto-install retry after installer startup failure (%s)",
    async (mode) => {
      const { UpdateDownloadHandler, UpdateInstallHandler } =
        await loadUpdateHandler();
      await UpdateDownloadHandler.handle(downloadEvent, context);
      emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
      const error = new Error("installer missing");
      if (mode === "event") {
        await relaunch();
        const stale = new Error("update check timeout");
        emitAutoUpdaterEvent(
          "error",
          stale,
          `Cannot check for updates: ${stale.stack}`,
        );
        expect(mocks.app.quit).not.toHaveBeenCalled();
        expect(mocks.showErrorBox).not.toHaveBeenCalled();
        expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
        emitAutoUpdaterEvent("error", error, error.stack);
      } else {
        mocks.autoUpdater.quitAndInstall.mockImplementationOnce(() => {
          throw error;
        });
        await UpdateInstallHandler.handle(installEvent, context);
      }
      expect(mocks.app.relaunch).not.toHaveBeenCalled();
      expect(mocks.showErrorBox).toHaveBeenCalledTimes(1);
      expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);
      expect(mocks.app.quit).toHaveBeenCalledTimes(1);
    },
  );

  it("schedules one plain restart only after saving, even when diagnostics fail", async () => {
    const storage = createDeferred();
    mocks.flush.mockReturnValueOnce(storage.promise);
    mocks.saveDiagnostic.mockImplementationOnce(() => {
      throw new Error("unavailable");
    });
    await loadUpdateHandler();
    const first = relaunch();
    await relaunch();
    expect(beforeQuit().preventDefault).toHaveBeenCalledOnce();
    expect(mocks.app.relaunch).not.toHaveBeenCalled();
    expect(mocks.app.exit).not.toHaveBeenCalled();
    storage.resolve();
    await first;
    expect(mocks.app.relaunch).toHaveBeenCalledOnce();
    expect(mocks.app.exit).toHaveBeenCalledExactlyOnceWith(0);
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(mocks.saveDiagnostic.mock.calls).toEqual([
      ["relaunch", "started"],
      ["relaunch", "saved"],
    ]);
  });

  it.each([true, false])(
    "hands a restart to a download completed while saving (explicit install: %s)",
    async (explicit) => {
      const storage = createDeferred();
      const { UpdateDownloadHandler, UpdateInstallHandler } =
        await loadUpdateHandler();
      await UpdateDownloadHandler.handle(downloadEvent, context);
      mocks.flush.mockReturnValueOnce(storage.promise);
      const first = relaunch();
      emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
      if (explicit) await UpdateInstallHandler.handle(installEvent, context);
      storage.resolve();
      await first;
      expect(mocks.autoUpdater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(
        !explicit,
        true,
      );
      expect(mocks.app.relaunch).not.toHaveBeenCalled();
      expect(mocks.app.exit).not.toHaveBeenCalled();
      expect(beforeQuit().preventDefault).toHaveBeenCalledOnce();
      nativeUpdaterEvents.emit("before-quit-for-update");
      expect(beforeQuit().preventDefault).not.toHaveBeenCalled();
      expect(mocks.saveDiagnostic).toHaveBeenLastCalledWith(
        "relaunch",
        "saved",
      );
    },
  );

  it("preserves install-on-quit when ordinary quit was first", async () => {
    const storage = createDeferred();
    mocks.flush.mockReturnValueOnce(storage.promise);
    const { UpdateDownloadHandler, UpdateInstallHandler } =
      await loadUpdateHandler();
    await UpdateDownloadHandler.handle(downloadEvent, context);
    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
    expect(beforeQuit().preventDefault).toHaveBeenCalledOnce();
    await relaunch();
    await UpdateInstallHandler.handle(installEvent, context);
    storage.resolve();
    await vi.waitFor(() => expect(mocks.app.quit).toHaveBeenCalledOnce());
    expect(mocks.app.relaunch).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
  });

  it("leaves no restart reservation after a write failure and lets a later ordinary quit finish", async () => {
    mocks.flush.mockRejectedValueOnce(new Error("write failed"));
    await loadUpdateHandler();
    await relaunch();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.app.exit).not.toHaveBeenCalled();
    expect(mocks.showErrorBox).toHaveBeenCalledOnce();
    expect(beforeQuit().preventDefault).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(mocks.app.quit).toHaveBeenCalledOnce());
    expect(mocks.app.relaunch).not.toHaveBeenCalled();
    expect(mocks.saveDiagnostic.mock.calls).toEqual([
      ["relaunch", "started"],
      ["relaunch", "failed"],
      ["quit", "started"],
      ["quit", "saved"],
    ]);
  });

  it("finishes closing with recovery instructions if restart scheduling fails", async () => {
    mocks.app.relaunch.mockImplementationOnce(() => {
      throw new Error("unavailable");
    });
    await loadUpdateHandler();
    await relaunch();
    expect(mocks.showErrorBox).toHaveBeenCalledOnce();
    expect(mocks.app.exit).toHaveBeenCalledExactlyOnceWith(0);
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("falls back without logging an error when the smart update check times out", async () => {
    const timeoutError = Object.assign(
      new Error("timeout of 5000ms exceeded"),
      {
        code: "ECONNABORTED",
        isAxiosError: true,
      },
    );
    mocks.axiosGet.mockRejectedValueOnce(timeoutError);

    const { triggerUpdateCheck } = await loadUpdateHandler();
    await triggerUpdateCheck(context, true);

    expect(mocks.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Smart Check could not reach update server"),
    );
    expect(mocks.logger.error).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it("does not promote standard update connectivity failures to error logs", async () => {
    mocks.axiosGet.mockResolvedValueOnce({
      status: 200,
      data: {
        tag_name: "v1.3.4",
      },
    });
    mocks.autoUpdater.checkForUpdates.mockRejectedValueOnce(
      Object.assign(new Error("net::ERR_INTERNET_DISCONNECTED"), {
        code: "ERR_NETWORK",
      }),
    );

    const { triggerUpdateCheck } = await loadUpdateHandler();
    await triggerUpdateCheck(context, true);

    expect(mocks.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Update check could not reach update server"),
    );
    expect(mocks.logger.error).not.toHaveBeenCalled();
  });

  it("keeps manual mode until opt-in, then downloads an already available update only once", async () => {
    const {
      triggerUpdateCheck,
      LauncherAutoUpdateHandler,
      UpdateDownloadHandler,
    } = await loadUpdateHandler();
    const { context, getConfig, send } = createWindowContext();
    await triggerUpdateCheck(context);
    await emitAutoUpdaterEvent("update-available", { version: "1.3.4" });
    expect(mocks.autoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({ state: "available" }),
    );

    getConfig.mockImplementation((key) => key === "launcherAutoUpdate");
    await LauncherAutoUpdateHandler.handle(
      {
        type: EventType.CONFIG_CHANGE,
        payload: { key: "launcherAutoUpdate", oldValue: false, newValue: true },
      },
      context,
    );
    await UpdateDownloadHandler.handle(downloadEvent, context);
    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledOnce();
    expect(send).toHaveBeenLastCalledWith("update-status-change", {
      state: "requesting",
      version: "1.3.4",
      progress: 0,
      isSilent: true,
    });
  });

  it.each([true, false])(
    "uses the latest automatic install preference at quit (enabled=%s)",
    async (enabled) => {
      const { triggerUpdateCheck, installDownloadedForRelaunch } =
        await loadUpdateHandler();
      const { context, getConfig, send } = createWindowContext();
      getConfig.mockReturnValue(true);
      await triggerUpdateCheck(context, true);
      await emitAutoUpdaterEvent("update-available", { version: "1.3.4" });
      expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledOnce();
      getConfig.mockReturnValue(false);
      emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
      expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
      expect(send).toHaveBeenLastCalledWith("update-status-change", {
        state: "downloaded",
        version: "1.3.4",
        isSilent: true,
      });
      expect(mocks.app.quit).not.toHaveBeenCalled();
      getConfig.mockReturnValue(enabled);
      if (!enabled) expect(installDownloadedForRelaunch(vi.fn())).toBe(false);
      mocks.app.on.mock.calls.find(([channel]) => channel === "quit")![1]();
      expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(enabled);
      expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    },
  );

  it("recovers a failed automatic download on the next scheduled check, not on late events", async () => {
    const { triggerUpdateCheck } = await loadUpdateHandler();
    const { context, getConfig, send } = createWindowContext();
    getConfig.mockReturnValue(true);
    mocks.autoUpdater.downloadUpdate.mockRejectedValueOnce(
      new Error("timeout"),
    );
    await triggerUpdateCheck(context);
    await emitAutoUpdaterEvent("update-available", { version: "1.3.4" });
    await emitAutoUpdaterEvent("update-available", { version: "1.3.4" });
    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledOnce();

    mocks.axiosGet.mockResolvedValueOnce({
      status: 200,
      data: { tag_name: "v1.3.5" },
    });
    mocks.autoUpdater.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: "1.3.5" },
    });
    await triggerUpdateCheck(context, true);
    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "requesting",
        version: "1.3.5",
        isSilent: true,
      }),
    );
  });

  it("waits for opt-in again if the user disables automatic updates during a retry check", async () => {
    const { triggerUpdateCheck, LauncherAutoUpdateHandler } =
      await loadUpdateHandler();
    const { context, getConfig, send } = createWindowContext();
    getConfig.mockReturnValue(true);
    mocks.autoUpdater.downloadUpdate.mockRejectedValueOnce(
      new Error("timeout"),
    );
    await triggerUpdateCheck(context);
    await emitAutoUpdaterEvent("update-available", { version: "1.3.4" });
    const pending = createDeferred<{
      isUpdateAvailable: boolean;
      updateInfo: { version: string };
    }>();
    mocks.autoUpdater.checkForUpdates.mockReturnValueOnce(pending.promise);
    const retry = triggerUpdateCheck(context, true);
    getConfig.mockReturnValue(false);
    pending.resolve({
      isUpdateAvailable: true,
      updateInfo: { version: "1.3.5" },
    });
    await retry;
    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledOnce();
    getConfig.mockReturnValue(true);
    await LauncherAutoUpdateHandler.handle(
      {
        type: EventType.CONFIG_CHANGE,
        payload: { key: "launcherAutoUpdate", oldValue: false, newValue: true },
      },
      context,
    );
    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({ state: "requesting", version: "1.3.5" }),
    );
  });

  it("keeps a manual retry installable after automatic download fails and the option is turned off", async () => {
    const { triggerUpdateCheck, UpdateDownloadHandler } =
      await loadUpdateHandler();
    const { context, getConfig, send } = createWindowContext();
    getConfig.mockReturnValue(true);
    mocks.autoUpdater.downloadUpdate.mockRejectedValueOnce(
      new Error("timeout"),
    );
    await triggerUpdateCheck(context);
    await emitAutoUpdaterEvent("update-available", { version: "1.3.4" });
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({ state: "error", isSilent: true }),
    );
    getConfig.mockReturnValue(false);
    await UpdateDownloadHandler.handle(downloadEvent, context);
    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
    mocks.app.on.mock.calls.find(([channel]) => channel === "quit")![1]();
    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({ state: "downloaded", isSilent: false }),
    );
  });

  it("leaves patch notes in the menu instead of opening them on startup when automatic updates are enabled", async () => {
    const { ChangelogCheckHandler } =
      await import("../events/handlers/ChangelogCheckHandler");
    const { context, getConfig } = createWindowContext();
    const event = {
      type: EventType.CONFIG_CHANGE,
      payload: { key: "launcherVersion", oldValue: "1.3.3", newValue: "1.3.4" },
    } as const;
    mocks.fetchChangelogs.mockResolvedValue([{ version: "1.3.4" }]);
    getConfig.mockReturnValue(true);
    await ChangelogCheckHandler.handle(event, context);
    expect(mocks.emit).not.toHaveBeenCalled();
    getConfig.mockReturnValue(false);
    await ChangelogCheckHandler.handle(event, context);
    expect(mocks.emit).toHaveBeenCalledExactlyOnceWith(
      EventType.SHOW_CHANGELOG,
      context,
      expect.objectContaining({ newVersion: "1.3.4" }),
    );
  });

  it("broadcasts requesting immediately and ignores duplicate downloads until completion", async () => {
    const deferred = createDeferred();
    mocks.autoUpdater.downloadUpdate.mockReturnValueOnce(deferred.promise);

    const { UpdateDownloadHandler } = await loadUpdateHandler();
    const { context: windowContext, send } = createWindowContext();

    const firstRequest = UpdateDownloadHandler.handle(
      downloadEvent,
      windowContext,
    );
    const duplicateRequest = UpdateDownloadHandler.handle(
      downloadEvent,
      windowContext,
    );
    await duplicateRequest;

    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "requesting",
        progress: 0,
      }),
    );

    emitAutoUpdaterEvent("download-progress", { percent: 7.25 });
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "downloading",
        progress: 7.25,
      }),
    );

    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "downloaded",
        version: "1.3.4",
      }),
    );

    deferred.resolve();
    await firstRequest;
  });

  it("unlocks after a download failure so the user can retry", async () => {
    mocks.autoUpdater.downloadUpdate.mockRejectedValueOnce(
      new Error("download failed"),
    );

    const { UpdateDownloadHandler } = await loadUpdateHandler();
    const { context: windowContext, send } = createWindowContext();

    await UpdateDownloadHandler.handle(downloadEvent, windowContext);

    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "error",
        message: "다운로드를 시작하지 못했습니다. 다시 시도해주세요.",
      }),
    );

    const retry = createDeferred();
    mocks.autoUpdater.downloadUpdate.mockReturnValueOnce(retry.promise);
    const retryRequest = UpdateDownloadHandler.handle(
      downloadEvent,
      windowContext,
    );

    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "requesting",
        progress: 0,
      }),
    );

    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
    retry.resolve();
    await retryRequest;
  });

  it("does not let overlapping update checks downgrade an active download", async () => {
    const first = createDeferred();
    mocks.autoUpdater.downloadUpdate.mockReturnValueOnce(first.promise);

    const { triggerUpdateCheck, UpdateDownloadHandler } =
      await loadUpdateHandler();
    const { context: windowContext, send } = createWindowContext();
    const firstRequest = UpdateDownloadHandler.handle(
      downloadEvent,
      windowContext,
    );

    emitAutoUpdaterEvent("checking-for-update", undefined);
    emitAutoUpdaterEvent("update-not-available", { version: "1.3.3" });
    emitAutoUpdaterEvent("error", new Error("overlapping check failed"));
    await triggerUpdateCheck(windowContext, true);

    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "requesting",
        progress: 0,
      }),
    );
    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();

    first.reject(new Error("download failed"));
    await firstRequest;
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "error",
        message: "다운로드를 시작하지 못했습니다. 다시 시도해주세요.",
      }),
    );
  });

  it("does not publish a late available state over a completed download", async () => {
    mocks.axiosGet.mockResolvedValueOnce({
      status: 200,
      data: { tag_name: "v1.3.3" },
    });
    const changelogs = createDeferred<never[]>();
    mocks.fetchChangelogs.mockReturnValueOnce(changelogs.promise);

    const { triggerUpdateCheck, UpdateDownloadHandler } =
      await loadUpdateHandler();
    const { context: windowContext, send } = createWindowContext();
    await triggerUpdateCheck(windowContext, true);

    const availableEvent = emitAutoUpdaterEvent("update-available", {
      version: "1.3.4",
    });
    const download = createDeferred();
    mocks.autoUpdater.downloadUpdate.mockReturnValueOnce(download.promise);
    const downloadRequest = UpdateDownloadHandler.handle(
      downloadEvent,
      windowContext,
    );

    emitAutoUpdaterEvent("update-downloaded", { version: "1.3.4" });
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "downloaded",
        version: "1.3.4",
      }),
    );

    changelogs.resolve([]);
    await availableEvent;
    expect(send).toHaveBeenLastCalledWith(
      "update-status-change",
      expect.objectContaining({
        state: "downloaded",
        version: "1.3.4",
      }),
    );

    download.resolve();
    await downloadRequest;
  });
});
