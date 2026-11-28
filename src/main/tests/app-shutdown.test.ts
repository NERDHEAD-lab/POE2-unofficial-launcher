import { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isReady: vi.fn(),
  quit: vi.fn(),
  on: vi.fn(),
  getAllWindows: vi.fn(),
  fromPartition: vi.fn(),
  flush: vi.fn(),
  discard: vi.fn(),
  stop: vi.fn(),
  stopWatcher: vi.fn(),
  wakeWatcher: vi.fn(),
  cleanup: vi.fn(),
  showErrorBox: vi.fn(),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("electron", () => ({
  app: { isReady: mocks.isReady, quit: mocks.quit, on: mocks.on },
  BrowserWindow: { getAllWindows: mocks.getAllWindows },
  session: { fromPartition: mocks.fromPartition },
  ipcMain: { on: vi.fn() },
  dialog: { showErrorBox: mocks.showErrorBox },
}));
vi.mock("../kakao/automation-page-dump", () => ({
  discardAutomationDumpSession: mocks.discard,
}));
vi.mock("../services/ServiceManager", () => ({
  serviceManager: {
    get: () => ({ stop: mocks.stopWatcher, wakeUp: mocks.wakeWatcher }),
    stopAll: mocks.stop,
  },
}));
vi.mock("../utils/powershell", () => ({
  PowerShellManager: { getInstance: () => ({ cleanup: mocks.cleanup }) },
}));
vi.mock("../utils/logger", () => ({ logger: mocks.logger }));

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("application shutdown", () => {
  let events: EventEmitter;
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.useFakeTimers();
    events = new EventEmitter();
    mocks.on.mockImplementation((event, listener) =>
      events.on(event, listener),
    );
    mocks.isReady.mockReturnValue(true);
    mocks.getAllWindows.mockReturnValue([]);
    mocks.fromPartition.mockReturnValue({
      cookies: { flushStore: mocks.flush },
    });
    mocks.flush.mockResolvedValue(undefined);
    mocks.discard.mockResolvedValue(undefined);
    mocks.stop.mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it("shares preparation and waits for cookie persistence before irreversible cleanup", async () => {
    const storage = deferred();
    const services = deferred();
    mocks.flush.mockReturnValueOnce(storage.promise);
    mocks.stop.mockReturnValueOnce(services.promise);
    const { prepareForShutdown } = await import("../app-shutdown");
    const first = prepareForShutdown();
    const second = prepareForShutdown();
    expect(mocks.fromPartition).toHaveBeenCalledWith("persist:kakao_game");
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    expect(mocks.stopWatcher).not.toHaveBeenCalled();
    expect(mocks.wakeWatcher).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    storage.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.stopWatcher).toHaveBeenCalledTimes(1);
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.cleanup).not.toHaveBeenCalled();
    services.resolve();
    await Promise.all([first, second]);
    await prepareForShutdown();
    expect(mocks.cleanup).toHaveBeenCalledTimes(1);
    expect(mocks.flush).toHaveBeenCalledTimes(1);
  });

  it("permits retry after a failed cookie write without destroying services", async () => {
    mocks.flush.mockRejectedValueOnce(new Error("disk failure"));
    const { prepareForShutdown } = await import("../app-shutdown");
    await expect(prepareForShutdown()).rejects.toThrow("disk failure");
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.cleanup).not.toHaveBeenCalled();
    await prepareForShutdown();
    expect(mocks.flush).toHaveBeenCalledTimes(2);
    expect(mocks.cleanup).toHaveBeenCalledTimes(1);
  });

  it("aborts after 10 seconds if cookie persistence never completes", async () => {
    mocks.flush.mockReturnValueOnce(new Promise(() => {}));
    const { prepareForShutdown, registerShutdownHandlers } =
      await import("../app-shutdown");
    const diagnostic = vi.fn();
    registerShutdownHandlers(vi.fn(), vi.fn(), diagnostic, () => "other");
    const result = expect(prepareForShutdown()).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(diagnostic).toHaveBeenLastCalledWith("quit", "timeout");
    expect(mocks.stop).not.toHaveBeenCalled();
    await prepareForShutdown();
    expect(mocks.flush).toHaveBeenCalledTimes(2);
  });

  it("bounds service shutdown but still cleans up PowerShell before quitting", async () => {
    mocks.discard.mockReturnValueOnce(new Promise(() => {}));
    const { prepareForShutdown } = await import("../app-shutdown");
    const result = prepareForShutdown();
    await vi.advanceTimersByTimeAsync(5_000);
    await result;
    expect(mocks.logger.warn).toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.stopWatcher).toHaveBeenCalledBefore(mocks.cleanup);
    expect(mocks.cleanup).toHaveBeenCalledTimes(1);
  });

  it("delays repeated before-quit events and re-enters quit only once after saving", async () => {
    const storage = deferred();
    mocks.flush.mockReturnValueOnce(storage.promise);
    mocks.getAllWindows.mockImplementationOnce(() => {
      throw new Error("window inspection failed");
    });
    const { registerShutdownHandlers } = await import("../app-shutdown");
    const setQuitting = vi.fn();
    registerShutdownHandlers(setQuitting, vi.fn(), vi.fn(), () => "other");
    const first = { preventDefault: vi.fn() };
    const second = { preventDefault: vi.fn() };
    events.emit("before-quit", first);
    events.emit("before-quit", second);
    expect(first.preventDefault).toHaveBeenCalledTimes(1);
    expect(second.preventDefault).toHaveBeenCalledTimes(1);
    expect(mocks.quit).not.toHaveBeenCalled();
    expect(setQuitting).not.toHaveBeenCalledWith(true);
    storage.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.quit).toHaveBeenCalledTimes(1);
    const resumed = { preventDefault: vi.fn() };
    events.emit("before-quit", resumed);
    expect(setQuitting).toHaveBeenCalledWith(true);
    expect(resumed.preventDefault).not.toHaveBeenCalled();
    expect(mocks.cleanup).toHaveBeenCalledTimes(1);
  });

  it("cancels quit on storage failure and allows a later quit request", async () => {
    mocks.flush.mockRejectedValueOnce(new Error("disk failure"));
    const { isShutdownRequested, registerShutdownHandlers } =
      await import("../app-shutdown");
    const setQuitting = vi.fn();
    registerShutdownHandlers(setQuitting, vi.fn(), vi.fn(), () => "other");
    events.emit("before-quit", { preventDefault: vi.fn() });
    expect(isShutdownRequested()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(isShutdownRequested()).toBe(false);
    expect(mocks.stopWatcher).not.toHaveBeenCalled();
    expect(mocks.wakeWatcher).toHaveBeenCalledOnce();
    expect(mocks.quit).not.toHaveBeenCalled();
    expect(setQuitting).toHaveBeenLastCalledWith(false);
    expect(mocks.showErrorBox).toHaveBeenCalledTimes(1);
    events.emit("before-quit", { preventDefault: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.quit).toHaveBeenCalledTimes(1);
    expect(isShutdownRequested()).toBe(true);
  });

  it("does not create an Electron session during early bootstrap quit", async () => {
    mocks.isReady.mockReturnValue(false);
    const { registerShutdownHandlers } = await import("../app-shutdown");
    registerShutdownHandlers(vi.fn(), vi.fn(), vi.fn(), () => "other");
    const event = { preventDefault: vi.fn() };
    events.emit("before-quit", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(mocks.fromPartition).not.toHaveBeenCalled();
  });

  it("correlates closed and surviving windows without overriding an unload veto", async () => {
    const makeWindow = (id: number) =>
      Object.assign(new EventEmitter(), {
        id,
        isDestroyed: vi.fn(() => false),
        getTitle: vi.fn(() => "private-title"),
        webContents: Object.assign(new EventEmitter(), {
          id: id + 100,
          getURL: vi.fn(() => "https://example.test/?token=private-value"),
        }),
      });
    const main = makeWindow(1);
    const kakao = makeWindow(2);
    const windows = [main];
    mocks.getAllWindows.mockReturnValue(windows);

    const { registerShutdownHandlers } = await import("../app-shutdown");
    registerShutdownHandlers(vi.fn(), vi.fn(), vi.fn(), (window) =>
      window.id === 1 ? "main" : "kakao",
    );
    events.emit("before-quit", { preventDefault: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    events.emit("before-quit", { preventDefault: vi.fn() });

    windows.push(kakao);
    events.emit("browser-window-created", {}, kakao);
    main.emit("close", { defaultPrevented: false });
    main.isDestroyed.mockReturnValue(true);
    main.emit("closed");
    const unload = { preventDefault: vi.fn() };
    kakao.webContents.emit("will-prevent-unload", unload);
    const closing = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    kakao.on("close", (event: typeof closing) => event.preventDefault());
    kakao.emit("close", closing);
    await vi.advanceTimersByTimeAsync(5_000);
    events.emit("will-quit");

    const lines = mocks.logger.log.mock.calls.map(([line]) => String(line));
    const phases = lines.filter((line) => line.includes('"attemptId"'));
    const record = (phase: string, windowId?: number) => {
      const prefix = `[Shutdown] ${phase} `;
      const line = phases.find(
        (line) =>
          line.startsWith(prefix) &&
          (windowId === undefined || line.includes(`"windowId":${windowId},`)),
      );
      expect(line, phase).toBeDefined();
      return JSON.parse(line!.slice(prefix.length));
    };
    expect(record("requested").windows).toEqual([
      { windowId: 1, webContentsId: 101, role: "main" },
    ]);
    expect(record("window-closed")).toMatchObject({ windowId: 1 });
    expect(record("window-created")).toMatchObject({ windowId: 2 });
    expect(record("will-prevent-unload")).toMatchObject({ windowId: 2 });
    expect(record("window-close-dispatched", 2)).toMatchObject({
      windowId: 2,
      defaultPrevented: true,
    });
    expect(record("surviving-windows").windows).toEqual([
      { windowId: 2, webContentsId: 102, role: "kakao" },
    ]);
    expect(record("will-quit")).toMatchObject({
      pid: process.pid,
      attemptId: 1,
      trigger: "quit",
    });
    expect(phases.join("\n")).not.toMatch(/private-title|private-value/);
    expect(unload.preventDefault).not.toHaveBeenCalled();
  });
});
