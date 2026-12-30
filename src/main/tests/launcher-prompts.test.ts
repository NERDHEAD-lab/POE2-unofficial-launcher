import { EventEmitter } from "node:events";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { registerLauncherPrompts } from "../ipc/launcher-prompts";

import type { BrowserWindow, WebContents } from "electron";

const ipc = vi.hoisted(() => ({ on: vi.fn() }));
const windows: TestWindow[] = [];
class TestWindow extends EventEmitter {
  static fromWebContents(sender: unknown) {
    return windows.find((win) => win.webContents === sender);
  }
  destroyed = false;
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: { detached: false },
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    isDestroyed: () => this.destroyed,
  });
  isDestroyed = () => this.destroyed;
  isVisible = () => true;
  isMinimized = () => false;
  close = vi.fn();
  show = vi.fn();
  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
  loadURL = vi.fn(async () => {});
  constructor() {
    super();
    windows.push(this);
  }
}
vi.mock("electron", () => ({
  ipcMain: ipc,
  get BrowserWindow() {
    return TestWindow;
  },
}));
function fixture(ready = true) {
  const main = new TestWindow();
  const parent = new TestWindow();
  const options: Record<string, unknown> = {
    quitOnGameStart: true,
    closeAction: "minimize",
    askToSaveKakaoLogin: true,
  };
  const quit = vi.fn(async () => {});
  const never = vi.fn();
  const authenticating = vi.fn(() => false);
  const flow = registerLauncherPrompts({
    authenticating,
    mainWindow: () => main as unknown as BrowserWindow,
    getConfig: (key) => options[key],
    quit,
    setNever: never,
    shuttingDown: () => false,
    preload: "test",
    rendererUrl: "http://localhost/",
  });
  const rendererReady = () =>
    ipc.on.mock.calls.find(
      ([channel]) => channel === "launcher:prompt-ready",
    )![1]({
      sender: main.webContents,
      senderFrame: main.webContents.mainFrame,
    });
  if (ready) {
    flow.windowReady();
    rendererReady();
  }
  const reply = (win: TestWindow, id: number, action: string) => {
    const handler = ipc.on.mock.calls.find(
      ([channel]) => channel === "launcher:prompt-response",
    )![1];
    handler(
      { sender: win.webContents, senderFrame: win.webContents.mainFrame },
      id,
      action,
    );
  };
  const ask = () =>
    flow.askToSave(parent.webContents as unknown as WebContents, false);
  return {
    main,
    parent,
    flow,
    options,
    reply,
    ask,
    quit,
    never,
    authenticating,
    rendererReady,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  windows.length = 0;
});
afterEach(() => vi.useRealTimers());

it("reserves a full five seconds after login times out, without blocking the game", async () => {
  const { main, flow, ask } = fixture();
  const decision = ask();
  flow.gameStarted(1);
  vi.advanceTimersByTime(29999);
  expect(main.webContents.send).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  await expect(decision).resolves.toBe(false);
  expect(main.webContents.send).toHaveBeenCalledWith(
    "launcher:prompt",
    expect.objectContaining({ kind: "minimize", expiresAt: Date.now() + 5000 }),
  );
  vi.advanceTimersByTime(4999);
  expect(main.close).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(main.close).toHaveBeenCalledOnce();
});
it("accepts consent only from the trusted popup, handles never and skips disabled prompts", async () => {
  const { main, parent, flow, ask, reply, never, options } = fixture();
  const decision = ask();
  reply(main, 1, "confirm");
  reply(parent, 1, "confirm");
  reply(windows[2], 1, "never");
  expect(await decision).toBe(false);
  expect(never).toHaveBeenCalledOnce();
  options.askToSaveKakaoLogin = false;
  expect(await ask()).toBe(false);
  options.askToSaveKakaoLogin = true;
  const next = ask();
  reply(windows[3], 2, "confirm");
  expect(await next).toBe(true);
  const last = ask();
  flow.dismiss();
  expect(await last).toBe(false);
});
it("cancels once across launcher/client starts, ignores stale responses and acts immediately on request", () => {
  const { main, flow, reply } = fixture();
  flow.gameStarted(1);
  reply(main, 1, "cancel");
  flow.gameStarted(2);
  flow.gameStopped(1);
  vi.advanceTimersByTime(6000);
  expect(main.close).not.toHaveBeenCalled();
  flow.gameStopped(2);
  flow.gameStarted(3);
  reply(main, 1, "confirm");
  expect(main.close).not.toHaveBeenCalled();
  reply(main, 2, "confirm");
  expect(main.close).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(5000);
  expect(main.close).toHaveBeenCalledOnce();
});
it("uses the existing game quit path and cancels on stop or changed settings", () => {
  const { main, flow, quit, options } = fixture();
  options.closeAction = "close";
  options.quitOnGameStart = false;
  flow.gameStarted(1);
  expect(main.webContents.send).not.toHaveBeenCalled();
  flow.gameStopped(1);
  options.quitOnGameStart = true;
  flow.gameStarted(2);
  flow.gameStopped(2);
  vi.advanceTimersByTime(5000);
  expect(quit).not.toHaveBeenCalled();
  flow.gameStarted(3);
  options.quitOnGameStart = false;
  vi.advanceTimersByTime(5000);
  expect(quit).not.toHaveBeenCalled();
  flow.gameStopped(3);
  options.quitOnGameStart = true;
  flow.gameStarted(4);
  vi.advanceTimersByTime(5000);
  expect(quit).toHaveBeenCalledOnce();
  expect(main.close).not.toHaveBeenCalled();
});

it("waits for the visible startup window and the renderer before counting down", () => {
  const { main, flow, quit, options, rendererReady } = fixture(false);
  options.closeAction = "close";
  main.isVisible = () => false;
  flow.gameStarted(10);
  vi.advanceTimersByTime(6300);
  main.isVisible = () => true;
  flow.windowReady();
  vi.advanceTimersByTime(6300);
  expect(quit).not.toHaveBeenCalled();
  rendererReady();
  vi.advanceTimersByTime(4999);
  expect(quit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(quit).toHaveBeenCalledOnce();
});
it("does not close over a second factor after consent or cut its five seconds short", async () => {
  const { flow, main, ask, reply, authenticating } = fixture();
  const decision = ask();
  flow.gameStarted(1);
  authenticating.mockReturnValue(true);
  reply(windows[2], 1, "confirm");
  expect(await decision).toBe(true);
  vi.advanceTimersByTime(7500);
  expect(main.webContents.send).not.toHaveBeenCalled();
  expect(main.close).not.toHaveBeenCalled();
  authenticating.mockReturnValue(false);
  vi.advanceTimersByTime(5499);
  expect(main.close).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(main.close).toHaveBeenCalledOnce();
});
it("remembers cancellation over a gap between Kakao launcher and client, once", () => {
  const { flow, main, reply } = fixture();
  flow.gameStarted(1, "POE2_Launcher.exe");
  reply(main, 1, "cancel");
  flow.gameStopped(1);
  vi.advanceTimersByTime(3100);
  flow.gameStarted(2, "PathOfExile_KG.exe");
  vi.advanceTimersByTime(7000);
  expect(main.close).not.toHaveBeenCalled();
  flow.gameStopped(2);
  flow.gameStarted(3, "POE2_Launcher.exe");
  vi.advanceTimersByTime(5000);
  expect(main.close).toHaveBeenCalledOnce();
});

it("resumes a pending quit only when the launcher is visible, with a fresh cancel window", () => {
  const { flow, main, quit, options } = fixture();
  options.closeAction = "close";
  main.isVisible = () => false;
  flow.gameStarted(11);
  vi.advanceTimersByTime(8000);
  expect(main.webContents.send).not.toHaveBeenCalled();
  main.isVisible = () => true;
  flow.windowReady();
  vi.advanceTimersByTime(3000);
  main.isMinimized = () => true;
  flow.windowUnavailable(false);
  vi.advanceTimersByTime(6000);
  main.isMinimized = () => false;
  flow.windowReady();
  vi.advanceTimersByTime(4999);
  expect(quit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(quit).toHaveBeenCalledOnce();
});
