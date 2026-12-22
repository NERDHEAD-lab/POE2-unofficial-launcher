import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UpdateSchedulerService } from "../services/UpdateSchedulerService";
import {
  resetGameStatusCacheForTests,
  updateGameStatusCache,
} from "../state/GameStatusStore";
import {
  beginPatchActivity,
  noteLauncherActivity,
} from "../state/LauncherActivity";

import type { AppContext } from "../events/types";

const state = vi.hoisted(() => ({
  ready: true,
  auth: false,
  hiddenLogin: false,
  reserved: false,
  manual: false,
  tray: true,
  visible: false,
  minimized: false,
  probe: vi.fn(),
  install: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { isPackaged: true },
  BrowserWindow: {
    getAllWindows: () => (state.auth ? [{ isVisible: () => true }] : []),
  },
}));
vi.mock("../app-shutdown", () => ({ isShutdownRequested: () => false }));
vi.mock("../events/handlers/AutoPatchHandler", () => ({
  hasPendingManualPatches: () => state.manual,
}));
vi.mock("../events/handlers/GameProcessStatusHandler", () => ({
  SUPPORTED_PROCESS_NAMES: ["PathOfExile.exe", "POE2_Launcher.exe"],
}));
vi.mock("../events/handlers/UpdateHandler", () => ({
  hasAutomaticUpdateReady: () => state.ready,
  installAutomaticUpdateIfIdle: (stillIdle: () => boolean) => {
    if (stillIdle()) state.install();
  },
}));
vi.mock("../managers/TrayManager", () => ({
  trayManager: { isAvailable: () => state.tray },
}));
vi.mock("../services/ServiceManager", () => ({
  serviceManager: { get: () => ({ hasPendingWork: () => state.reserved }) },
}));
vi.mock("../utils/powershell", () => ({
  PowerShellManager: { getInstance: () => ({ execute: state.probe }) },
}));
vi.mock("../utils/logger", () => ({ logger: { log: vi.fn(), warn: vi.fn() } }));

const scheduler = new UpdateSchedulerService({
  hasActiveLogin: () => state.hiddenLogin,
  mainWindow: {
    isDestroyed: () => false,
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
  },
} as unknown as AppContext);
const idle = { stdout: "0\r\n", stderr: "", code: 0 };
const delay = 300_000;

describe("automatic update in the tray", () => {
  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "performance"],
    });
    vi.clearAllMocks();
    state.ready = state.tray = true;
    state.visible =
      state.hiddenLogin =
      state.minimized =
      state.auth =
      state.reserved =
      state.manual =
        false;
    state.probe.mockResolvedValue(idle);
    await scheduler.init();
  });
  afterEach(async () => {
    await scheduler.stop();
    resetGameStatusCacheForTests();
    vi.useRealTimers();
  });

  it("requires five continuous minutes after even a brief window restore", async () => {
    await vi.advanceTimersByTimeAsync(delay - 15_000);
    noteLauncherActivity();
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(state.install).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.probe).toHaveBeenCalledWith(
      expect.stringContaining("'PathOfExile','POE2_Launcher'"),
      false,
      true,
    );
    expect(state.install).toHaveBeenCalledOnce();
  });

  it.each([
    "visible",
    "minimized",
    "auth",
    "hiddenLogin",
    "reserved",
    "manual",
    "tray",
    "ready",
  ] as const)("defers for %s", async (key) => {
    state[key] = !state[key];
    await vi.advanceTimersByTimeAsync(delay);
    expect(state.probe).not.toHaveBeenCalled();
    expect(state.install).not.toHaveBeenCalled();
  });

  it.each([
    "preparing",
    "processing",
    "authenticating",
    "ready",
    "running",
    "stopping",
  ] as const)("defers during %s for any game", async (status) => {
    updateGameStatusCache({ gameId: "POE2", serviceId: "Kakao Games", status });
    await vi.advanceTimersByTimeAsync(delay);
    expect(state.probe).not.toHaveBeenCalled();
  });

  it("waits again after all overlapping patches have finished", async () => {
    const finish = beginPatchActivity();
    const finishOther = beginPatchActivity();
    finish();
    await vi.advanceTimersByTimeAsync(delay);
    finishOther();
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(state.install).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.install).toHaveBeenCalledOnce();
  });

  it.each([{ stdout: "1" }, { stdout: "" }, { stderr: "error" }, { code: 1 }])(
    "requires positive evidence of no running game (%j)",
    async (result) => {
      await vi.advanceTimersByTimeAsync(120_000);
      state.probe.mockResolvedValueOnce({ ...idle, ...result });
      await vi.advanceTimersByTimeAsync(30_000 + delay - 1);
      expect(state.install).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(state.install).toHaveBeenCalledOnce();
    },
  );
  it.each(["restore", "stop"])(
    "rechecks after an asynchronous probe and %s",
    async (action) => {
      let finish!: (value: typeof idle) => void;
      state.probe.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      await vi.advanceTimersByTimeAsync(delay + 30_000);
      expect(state.probe).toHaveBeenCalledOnce();
      if (action === "stop") await scheduler.stop();
      else noteLauncherActivity();
      finish(idle);
      await vi.advanceTimersByTimeAsync(0);
      expect(state.install).not.toHaveBeenCalled();
    },
  );
});
