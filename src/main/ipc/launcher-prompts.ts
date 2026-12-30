import path from "node:path";

import { BrowserWindow, ipcMain } from "electron";

import type {
  AppConfig,
  LauncherPrompt,
  LauncherPromptAction,
} from "../../shared/types";
import type { IpcMainEvent, WebContents } from "electron";

export const PROMPT_PARTITION = "launcher-login-prompt";

interface Options {
  mainWindow: () => BrowserWindow | null;
  getConfig: (key: string) => unknown;
  quit: () => Promise<void>;
  setNever: () => void;
  shuttingDown: () => boolean;
  authenticating: () => boolean;
  preload: string;
  rendererUrl?: string;
}

function fromWindow(event: IpcMainEvent, win: BrowserWindow | null) {
  return (
    win &&
    !win.isDestroyed() &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    !event.senderFrame.detached
  );
}

// The login page never hosts the consent controls. Only the launcher's own
// modal may approve saving. Game-start notifications stay inside the main UI.
export function registerLauncherPrompts(options: Options) {
  let sequence = 0;
  let login: {
    window: BrowserWindow;
    prompt: LauncherPrompt;
    finish: (action: LauncherPromptAction) => void;
  } | null = null;
  let game: {
    prompt: LauncherPrompt;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  const pids = new Set<number>();
  let queued = false;
  let rendererReady = false;
  let windowReady = false;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let launcherActive = false;
  let skipClient = false;

  function authenticating() {
    return !!login || options.authenticating();
  }

  function sendGame() {
    const win = options.mainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send("launcher:prompt", game?.prompt ?? null);
  }

  function finishGame(confirm: boolean) {
    if (!game) return;
    const { prompt, timer } = game;
    game = null;
    clearTimeout(timer);
    sendGame();
    if (!confirm && launcherActive) skipClient = true;
    const win = options.mainWindow();
    if (
      !confirm ||
      !win ||
      win.isDestroyed() ||
      !win.isVisible() ||
      win.isMinimized() ||
      authenticating() ||
      !pids.size ||
      options.shuttingDown() ||
      options.getConfig("quitOnGameStart") !== true ||
      options.getConfig("closeAction") !== prompt.kind
    )
      return;
    if (prompt.kind === "close") void options.quit();
    else win.close();
  }

  function showGame() {
    clearTimeout(waiting);
    if (!queued || login || !rendererReady || !windowReady) return;
    queued = false;
    const win = options.mainWindow();
    if (
      !win ||
      win.isDestroyed() ||
      !pids.size ||
      options.shuttingDown() ||
      options.getConfig("quitOnGameStart") !== true
    )
      return;
    const kind =
      options.getConfig("closeAction") === "close" ? "close" : "minimize";
    if (!win.isVisible() || win.isMinimized()) {
      // Hiding in the tray already fulfills minimization. A pending exit
      // (or taskbar minimization) still needs its visible cancel window.
      queued = kind === "close" || win.isMinimized();
      return;
    }
    if (authenticating()) {
      queued = true;
      waiting = setTimeout(showGame, 500);
      return;
    }
    const prompt: LauncherPrompt = {
      id: ++sequence,
      kind,
      expiresAt: Date.now() + 5000,
    };
    game = { prompt, timer: setTimeout(() => finishGame(true), 5000) };
    sendGame();
  }

  ipcMain.on("launcher:prompt-ready", (event) => {
    if (login && fromWindow(event, login.window)) {
      event.sender.send("launcher:prompt", login.prompt);
    } else if (fromWindow(event, options.mainWindow())) {
      rendererReady = true;
      if (game) sendGame();
      else showGame();
    }
  });
  ipcMain.on(
    "launcher:prompt-response",
    (event, id: unknown, action: unknown) => {
      if (action !== "confirm" && action !== "cancel" && action !== "never")
        return;
      if (login && id === login.prompt.id && fromWindow(event, login.window)) {
        login.finish(Date.now() < login.prompt.expiresAt ? action : "cancel");
      } else if (
        game &&
        id === game.prompt.id &&
        fromWindow(event, options.mainWindow()) &&
        action !== "never"
      ) {
        finishGame(action === "confirm");
      }
    },
  );

  return {
    authenticating,
    windowReady() {
      windowReady = true;
      showGame();
    },
    windowUnavailable(hidden: boolean) {
      clearTimeout(waiting);
      const resume =
        (game !== null || queued) &&
        (!hidden || options.getConfig("closeAction") === "close");
      if (game) {
        clearTimeout(game.timer);
        game = null;
        sendGame();
      }
      queued = resume;
      if (hidden) login?.finish("cancel");
    },
    gameStarted(pid: number, name = "") {
      const first = pids.size === 0;
      pids.add(pid);
      // A client can appear one poll after its launcher has exited. A new
      // launcher always starts a new handoff, even after a cancelled launch.
      if (/^poe2?_launcher\.exe$/i.test(name)) {
        launcherActive = true;
        skipClient = false;
      } else if (name.toLowerCase() === "pathofexile_kg.exe") {
        launcherActive = false;
        if (skipClient) {
          skipClient = false;
          return;
        }
      } else if (first) launcherActive = false;
      // Kakao starts both a launcher and a client. Cancelling covers both.
      if (!first || options.getConfig("quitOnGameStart") !== true) return;
      queued = true;
      showGame();
    },
    gameStopped(pid: number) {
      pids.delete(pid);
      if (!pids.size) {
        queued = false;
        clearTimeout(waiting);
        launcherActive = false;
        finishGame(false);
      }
    },
    dismiss() {
      clearTimeout(waiting);
      queued = false;
      finishGame(false);
      login?.finish("cancel");
    },
    async askToSave(sender: WebContents, update: boolean): Promise<boolean> {
      const parent = BrowserWindow.fromWebContents(sender);
      if (
        !parent ||
        parent.isDestroyed() ||
        !parent.isVisible() ||
        login ||
        options.shuttingDown() ||
        options.getConfig("askToSaveKakaoLogin") === false
      )
        return false;
      if (game) {
        finishGame(false);
        skipClient = false;
        queued = true;
      }
      const win = new BrowserWindow({
        parent,
        modal: true,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        width: 440,
        height: 206,
        useContentSize: true,
        show: false,
        skipTaskbar: true,
        backgroundColor: "#181818",
        title: "비공식 런처 · 카카오 로그인 정보",
        webPreferences: {
          partition: PROMPT_PARTITION,
          preload: options.preload,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      const theme = options.getConfig("themeCache") as
        AppConfig["themeCache"] | undefined;
      const accent =
        theme?.[options.getConfig("activeGame") as AppConfig["activeGame"]]
          ?.accent;
      const prompt: LauncherPrompt = {
        id: ++sequence,
        kind: update ? "update" : "save",
        expiresAt: Date.now() + 30000,
        accent,
      };
      return new Promise<boolean>((resolve) => {
        const cancel = () => finish("cancel");
        const timer = setTimeout(cancel, 30000);
        function finish(action: LauncherPromptAction) {
          if (login?.window !== win) return;
          login = null;
          clearTimeout(timer);
          parent!.off("hide", cancel);
          sender.off("destroyed", cancel);
          try {
            if (!win.isDestroyed()) win.destroy();
            if (action === "never") options.setNever();
          } finally {
            resolve(action === "confirm");
            showGame();
          }
        }
        login = { window: win, prompt, finish };
        parent.once("hide", cancel);
        sender.once("destroyed", cancel);
        win.once("closed", cancel);
        win.webContents.once("render-process-gone", cancel);
        win.once("ready-to-show", () => {
          if (login?.window === win) win.show();
        });
        const hash = "kakao-save-prompt";
        const loading = options.rendererUrl
          ? win.loadURL(new URL("#" + hash, options.rendererUrl).href)
          : win.loadFile(path.join(process.env.DIST as string, "index.html"), {
              hash,
            });
        void loading.catch(cancel);
      });
    },
  };
}
