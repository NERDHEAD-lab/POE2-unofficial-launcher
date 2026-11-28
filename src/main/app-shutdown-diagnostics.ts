import { app, BrowserWindow } from "electron";

import { logger } from "./utils/logger";

export type ShutdownTrigger = "quit" | "relaunch" | "install";
export type ShutdownWindowRole = "main" | "debug" | "kakao" | "other";

const SURVIVOR_DELAY_MS = 5_000;

/** Observe Electron's quit sequence without changing whether any window closes. */
export function createShutdownDiagnostics(
  windowRole: (window: BrowserWindow) => ShutdownWindowRole,
) {
  const watched = new WeakSet<BrowserWindow>();
  let nextId = 0;
  let attempt: { id: number; trigger: ShutdownTrigger } | undefined;
  let survivorTimer: ReturnType<typeof setTimeout> | undefined;

  function observe<T>(read: () => T): T | undefined {
    try {
      return read();
    } catch {
      /* Diagnostic failures must not interrupt Electron events. */
    }
  }

  function report(phase: string, fields: object = {}) {
    if (!attempt) return;
    const { id: attemptId, trigger } = attempt;
    observe(() =>
      logger.log(
        `[Shutdown] ${phase} ${JSON.stringify({ pid: process.pid, attemptId, trigger, ...fields })}`,
      ),
    );
  }

  function describe(window: BrowserWindow) {
    return {
      windowId: window.id,
      webContentsId: window.webContents.id,
      role: windowRole(window),
    };
  }

  function watch(window: BrowserWindow, created = false) {
    if (watched.has(window) || window.isDestroyed()) return;
    let fields = describe(window);
    const contents = window.webContents;
    watched.add(window);
    if (created) report("window-created", fields);

    window.on("close", (event) =>
      observe(() => {
        if (!attempt || window.isDestroyed()) return;
        const closeAttempt = attempt;
        fields = describe(window);
        const closingWindow = fields;
        report("window-close", closingWindow);
        queueMicrotask(() =>
          observe(() => {
            if (attempt === closeAttempt) {
              report("window-close-dispatched", {
                ...closingWindow,
                defaultPrevented: Boolean(event.defaultPrevented),
                destroyed: window.isDestroyed(),
              });
            }
          }),
        );
      }),
    );
    contents.on("will-prevent-unload", () =>
      observe(() => {
        if (!attempt || window.isDestroyed()) return;
        fields = describe(window);
        report("will-prevent-unload", fields);
      }),
    );
    window.on("closed", () => report("window-closed", fields));
  }

  function currentWindows() {
    if (!app.isReady()) return [];
    return BrowserWindow.getAllWindows().filter(
      (window) => !window.isDestroyed(),
    );
  }

  function clearSurvivorTimer() {
    clearTimeout(survivorTimer);
    survivorTimer = undefined;
  }

  function start(trigger: ShutdownTrigger) {
    attempt = { id: ++nextId, trigger };
    const windows = observe(currentWindows) ?? [];
    for (const window of windows) observe(() => watch(window));
    report("requested", { windows: snapshots(windows) });
  }

  function snapshots(windows: BrowserWindow[]) {
    return windows.flatMap((window) => {
      const snapshot = observe(() => describe(window));
      return snapshot ? [snapshot] : [];
    });
  }

  app.on("browser-window-created", (_event, window) =>
    observe(() => watch(window, true)),
  );
  app.on("will-quit", () => {
    report("will-quit");
    clearSurvivorTimer();
  });

  return {
    start,
    report,
    supersede(trigger: ShutdownTrigger) {
      if (!attempt) return;
      attempt.trigger = trigger;
      report("request-updated");
    },
    cancel() {
      report("cancelled");
      attempt = undefined;
      clearSurvivorTimer();
    },
    commit() {
      report("committed");
      observe(() => {
        survivorTimer = setTimeout(() => {
          survivorTimer = undefined;
          const windows = observe(currentWindows);
          if (windows && windows.length > 0) {
            report("surviving-windows", { windows: snapshots(windows) });
          }
        }, SURVIVOR_DELAY_MS);
        survivorTimer.unref();
      });
    },
  };
}
