import { beforeEach, describe, expect, it, vi } from "vitest";

import { eventBus } from "../events/EventBus";
import { CleanupLauncherWindowHandler } from "../events/handlers/CleanupLauncherWindowHandler";
import { GameProcessStartHandler } from "../events/handlers/GameProcessStatusHandler";
import { GameStatusSyncHandler } from "../events/handlers/GameStatusSyncHandler";
import { StartPoe1KakaoHandler } from "../events/handlers/StartPoe1KakaoHandler";
import { StartPoe2KakaoHandler } from "../events/handlers/StartPoe2KakaoHandler";
import {
  EventType,
  type AppContext,
  type GameStatusChangeEvent,
  type ProcessEvent,
} from "../events/types";
import {
  getGameStatus,
  resetGameStatusCacheForTests,
} from "../state/GameStatusStore";

const mocks = vi.hoisted(() => ({
  getAllWindows: vi.fn(),
  isShutdownRequested: vi.fn(),
  readMaintenance: vi.fn(),
}));

vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: mocks.getAllWindows },
}));
vi.mock("../app-shutdown", () => ({
  isShutdownRequested: mocks.isShutdownRequested,
}));
vi.mock("../kakao/maintenance-info", () => ({
  extractKakaoMaintenanceInfoFromWebContents: mocks.readMaintenance,
}));

const launcher = { name: "POE2_Launcher.exe", pid: 77, path: "" };

function setupProcessStart(closeAction: "minimize" | "close") {
  const mainWindow = {
    isDestroyed: () => false,
    close: vi.fn(),
    webContents: { send: vi.fn() },
  };
  const gameWindow = {
    id: 2,
    isDestroyed: () => false,
    loadURL: vi.fn().mockResolvedValue(undefined),
    hide: vi.fn(),
  };
  const auxiliaryWindow = {
    id: 3,
    isDestroyed: () => false,
    webContents: { getURL: () => "about:blank" },
    close: vi.fn(),
  };
  const config = { quitOnGameStart: true, closeAction };
  const context = {
    mainWindow,
    gameWindow,
    launchPrompts: {
      authenticating: () => false,
      gameStarted: vi.fn(),
      gameStopped: vi.fn(),
    },
    getConfig: (key: keyof typeof config) => config[key],
  } as unknown as AppContext;
  mocks.getAllWindows.mockReturnValue([
    mainWindow,
    gameWindow,
    auxiliaryWindow,
  ]);
  const notify = () =>
    eventBus.emit<ProcessEvent>(EventType.PROCESS_START, context, launcher);
  return { notify, mainWindow, gameWindow, auxiliaryWindow, context };
}

describe("Kakao windows during launcher shutdown", () => {
  beforeEach(() => {
    resetGameStatusCacheForTests();
    vi.resetAllMocks();
    mocks.isShutdownRequested.mockReturnValue(false);
    mocks.readMaintenance.mockResolvedValue(null);
    eventBus.register(CleanupLauncherWindowHandler);
    eventBus.register(GameProcessStartHandler);
    eventBus.register(GameStatusSyncHandler);
  });

  it.each([
    ["POE1", StartPoe1KakaoHandler, "https://poe.kakaogames.com/"],
    ["POE2", StartPoe2KakaoHandler, "https://pathofexile2.kakaogames.com/main"],
  ] as const)(
    "loads a new %s document before retrying an existing home",
    async (gameId, handler, home) => {
      let url: string = home;
      const win = {
        isDestroyed: () => false,
        webContents: { id: 93, getURL: () => url, send: vi.fn() },
        loadURL: vi.fn(async (target: string) => {
          url = new URL(target).href;
        }),
      };
      const context = {
        ensureGameWindow: () => win,
        disableValidationMode: vi.fn(),
      } as unknown as AppContext;
      const payload = { gameId, serviceId: "Kakao Games" } as const;
      await handler.handle(
        { type: EventType.UI_GAME_START_CLICK, payload },
        context,
      );
      expect(win.loadURL).toHaveBeenNthCalledWith(1, "about:blank");
      expect(url).toBe(home + "#autoStart");
      expect(win.webContents.send).toHaveBeenCalledExactlyOnceWith(
        "execute-game-start",
        payload,
      );
    },
  );

  it.each([
    ["POE1", StartPoe1KakaoHandler],
    ["POE2", StartPoe2KakaoHandler],
  ] as const)(
    "does not start %s on a pending or failed logout",
    async (gameId, handler) => {
      const logout = Promise.withResolvers<boolean>();
      const ensureGameWindow = vi.fn();
      const context = {
        kakaoLogout: { result: logout.promise, startQueued: false },
        ensureGameWindow,
      } as unknown as AppContext;
      const pending = handler.handle(
        {
          type: EventType.UI_GAME_START_CLICK,
          payload: { gameId, serviceId: "Kakao Games" },
        },
        context,
      );
      expect(ensureGameWindow).not.toHaveBeenCalled();
      logout.resolve(false);
      await pending;
      expect(ensureGameWindow).not.toHaveBeenCalled();
    },
  );

  it("starts only the first queued game after successful logout", async () => {
    const logout = Promise.withResolvers<boolean>();
    const win = {
      isDestroyed: () => false,
      webContents: { id: 97, getURL: () => "", send: vi.fn() },
      loadURL: vi.fn(async () => {}),
    };
    const ensureGameWindow = vi.fn(() => win);
    const context = {
      kakaoLogout: { result: logout.promise, startQueued: false },
      ensureGameWindow,
      disableValidationMode: vi.fn(),
    } as unknown as AppContext;
    const first = StartPoe1KakaoHandler.handle(
      {
        type: EventType.UI_GAME_START_CLICK,
        payload: { gameId: "POE1", serviceId: "Kakao Games" },
      },
      context,
    );
    const second = StartPoe2KakaoHandler.handle(
      {
        type: EventType.UI_GAME_START_CLICK,
        payload: { gameId: "POE2", serviceId: "Kakao Games" },
      },
      context,
    );
    expect(ensureGameWindow).not.toHaveBeenCalled();
    logout.resolve(true);
    await Promise.all([first, second]);
    expect(ensureGameWindow).toHaveBeenCalledOnce();
    expect(win.webContents.send).toHaveBeenCalledWith("execute-game-start", {
      gameId: "POE1",
      serviceId: "Kakao Games",
    });
  });

  it("does not restart a timed-out launch when a slow homepage finishes loading", async () => {
    let resolveLoad!: () => void;
    const win = {
      isDestroyed: () => false,
      webContents: { id: 93, getURL: () => "", send: vi.fn() },
      loadURL: () =>
        new Promise<void>((resolve) => {
          resolveLoad = resolve;
        }),
    };
    const context = {
      ensureGameWindow: () => win,
      disableValidationMode: vi.fn(),
    } as unknown as AppContext;
    const payload = { gameId: "POE2", serviceId: "Kakao Games" } as const;
    const pending = StartPoe2KakaoHandler.handle(
      { type: EventType.UI_GAME_START_CLICK, payload },
      context,
    );
    await eventBus.emit<GameStatusChangeEvent>(
      EventType.GAME_STATUS_CHANGE,
      context,
      { ...payload, status: "error" },
    );
    resolveLoad();
    await pending;
    expect(getGameStatus("POE2", "Kakao Games").status).toBe("error");
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it("identifies a game-triggered quit even without a recognized GGG path", async () => {
    const { context, mainWindow } = setupProcessStart("close");
    await eventBus.emit<ProcessEvent>(EventType.PROCESS_START, context, {
      name: "PathOfExile.exe",
      pid: 78,
      path: "",
    });
    expect(context.launchPrompts?.gameStarted).toHaveBeenCalledWith(
      78,
      "PathOfExile.exe",
    );
    expect(mainWindow.close).not.toHaveBeenCalled();
  });

  it("resets the automation window while the close can still be cancelled", async () => {
    const { notify, context, mainWindow, gameWindow, auxiliaryWindow } =
      setupProcessStart("close");
    await notify();
    expect(context.launchPrompts?.gameStarted).toHaveBeenCalledWith(
      launcher.pid,
      launcher.name,
    );
    expect(mainWindow.close).not.toHaveBeenCalled();
    expect(gameWindow.loadURL).toHaveBeenCalledWith("about:blank");
    expect(gameWindow.hide).toHaveBeenCalledOnce();
    expect(auxiliaryWindow.close).toHaveBeenCalledOnce();
  });

  it("preserves login, consent and MFA windows when the process is detected", async () => {
    const { notify, context, mainWindow, gameWindow, auxiliaryWindow } =
      setupProcessStart("minimize");
    context.launchPrompts!.authenticating = () => true;
    await notify();
    expect(context.launchPrompts?.gameStarted).toHaveBeenCalledWith(
      launcher.pid,
      launcher.name,
    );
    expect(gameWindow.loadURL).not.toHaveBeenCalled();
    expect(gameWindow.hide).not.toHaveBeenCalled();
    expect(mainWindow.close).not.toHaveBeenCalled();
    expect(auxiliaryWindow.close).not.toHaveBeenCalled();
  });

  it("leaves subsequent window cleanup to Electron if quit starts during a reset", async () => {
    const { notify, gameWindow, auxiliaryWindow } =
      setupProcessStart("minimize");
    let finishReset!: () => void;
    gameWindow.loadURL.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishReset = resolve;
      }),
    );
    const cleaning = notify();
    expect(gameWindow.loadURL).toHaveBeenCalledOnce();

    mocks.isShutdownRequested.mockReturnValue(true);
    finishReset();
    await cleaning;

    expect(gameWindow.hide).not.toHaveBeenCalled();
    expect(auxiliaryWindow.close).not.toHaveBeenCalled();
  });

  it.each([
    ["POE1", StartPoe1KakaoHandler],
    ["POE2", StartPoe2KakaoHandler],
  ] as const)(
    "does not start %s page automation if quit begins during navigation and allows retry",
    async (gameId, handler) => {
      let finishLoad!: () => void;
      const gameWindow = {
        isDestroyed: () => false,
        loadURL: vi.fn().mockReturnValueOnce(
          new Promise<void>((resolve) => {
            finishLoad = resolve;
          }),
        ),
        webContents: { id: 4, getURL: () => "", send: vi.fn() },
      };
      const context = {
        ensureGameWindow: vi.fn(() => gameWindow),
        disableValidationMode: vi.fn(),
      } as unknown as AppContext;
      const request = {
        type: EventType.UI_GAME_START_CLICK as const,
        payload: { gameId, serviceId: "Kakao Games" as const },
      };
      const starting = handler.handle(request, context);
      expect(gameWindow.loadURL).toHaveBeenCalledOnce();
      expect(getGameStatus(gameId, "Kakao Games").status).toBe("preparing");
      const installPathHealth = {
        installationStatus: "installed",
        checkedAt: 100,
      } as const;
      await eventBus.emit<GameStatusChangeEvent>(
        EventType.GAME_STATUS_CHANGE,
        context,
        {
          ...request.payload,
          status: "preparing",
          installPathHealth,
        },
      );

      mocks.isShutdownRequested.mockReturnValue(true);
      finishLoad();
      await starting;
      await handler.handle(request, context);

      expect(context.ensureGameWindow).toHaveBeenCalledOnce();
      expect(gameWindow.loadURL).toHaveBeenCalledOnce();
      expect(mocks.readMaintenance).not.toHaveBeenCalled();
      expect(gameWindow.webContents.send).not.toHaveBeenCalled();
      expect(getGameStatus(gameId, "Kakao Games")).toMatchObject({
        status: "idle",
        installPathHealth,
      });

      mocks.isShutdownRequested.mockReturnValue(false);
      await handler.handle(request, context);
      expect(gameWindow.loadURL).toHaveBeenCalledTimes(2);
      expect(gameWindow.webContents.send).toHaveBeenCalledWith(
        "execute-game-start",
        { gameId, serviceId: "Kakao Games" },
      );
    },
  );

  it("preserves a newer running state when cookie failure and a cancelled load finish together", async () => {
    let failLoad!: (error: Error) => void;
    const gameWindow = {
      isDestroyed: () => false,
      loadURL: vi.fn().mockReturnValueOnce(
        new Promise<void>((_resolve, reject) => {
          failLoad = reject;
        }),
      ),
      webContents: { id: 5, getURL: () => "", send: vi.fn() },
    };
    const context = {
      ensureGameWindow: () => gameWindow,
      disableValidationMode: vi.fn(),
    } as unknown as AppContext;
    const payload = { gameId: "POE2", serviceId: "Kakao Games" } as const;
    const starting = StartPoe2KakaoHandler.handle(
      { type: EventType.UI_GAME_START_CLICK, payload },
      context,
    );
    mocks.isShutdownRequested.mockReturnValue(true);
    await eventBus.emit<GameStatusChangeEvent>(
      EventType.GAME_STATUS_CHANGE,
      context,
      { ...payload, status: "running" },
    );

    failLoad(new Error("navigation failed"));
    queueMicrotask(() => mocks.isShutdownRequested.mockReturnValue(false));
    await starting;

    expect(getGameStatus("POE2", "Kakao Games").status).toBe("running");
    expect(gameWindow.webContents.send).not.toHaveBeenCalled();
  });
});
