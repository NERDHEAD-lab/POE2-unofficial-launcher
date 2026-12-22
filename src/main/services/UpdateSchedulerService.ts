import { app, BrowserWindow } from "electron";

import { isShutdownRequested } from "../app-shutdown";
import { hasPendingManualPatches } from "../events/handlers/AutoPatchHandler";
import { SUPPORTED_PROCESS_NAMES } from "../events/handlers/GameProcessStatusHandler";
import {
  hasAutomaticUpdateReady,
  installAutomaticUpdateIfIdle,
  triggerUpdateCheck,
} from "../events/handlers/UpdateHandler";
import { AppContext, IService } from "../events/types";
import { trayManager } from "../managers/TrayManager";
import {
  getAllGameStatuses,
  isLaunchBlockingStatus,
} from "../state/GameStatusStore";
import {
  hasActivePatches,
  hasBeenIdleFor,
  noteLauncherActivity,
} from "../state/LauncherActivity";
import { logger } from "../utils/logger";
import { PowerShellManager } from "../utils/powershell";
import { serviceManager } from "./ServiceManager";

import type { PatchReservationService } from "./PatchReservationService";

const IDLE_DELAY = 5 * 60_000;

// ProcessWatcher may be asleep in the tray. Require an explicit zero, not
// an empty result that could also indicate an unavailable process list.
async function noGameProcesses(): Promise<boolean> {
  const names = SUPPORTED_PROCESS_NAMES.map(
    (name) => "'" + name.replace(/\.exe$/i, "") + "'",
  ).join(",");
  const result = await PowerShellManager.getInstance().execute(
    `@(Get-Process -ErrorAction Stop | Where-Object { $_.ProcessName -in @(${names}) }).Count`,
    false,
    true,
  );
  return (
    result.code === 0 && !result.stderr.trim() && result.stdout.trim() === "0"
  );
}

export class UpdateSchedulerService implements IService {
  public readonly id = "UpdateSchedulerService";
  private intervalId: NodeJS.Timeout | null = null;
  private idleTimer?: NodeJS.Timeout;
  private checkingIdle = false;
  private waitingForGameExit = false;
  private readonly INTERVAL = 1000 * 60 * 60 * 4; // 4 hours

  constructor(private context: AppContext) {}

  private isInTrayAndFree(): boolean {
    const win = this.context.mainWindow;
    return (
      !!win &&
      !win.isDestroyed() &&
      !win.isVisible() &&
      !win.isMinimized() &&
      trayManager.isAvailable() &&
      !this.context.hasActiveLogin?.() &&
      !BrowserWindow.getAllWindows().some(
        (w) =>
          w.isVisible() ||
          w.isMinimized() ||
          this.context.isForcedVisible?.(w.id),
      ) &&
      !getAllGameStatuses().some(
        ({ status }) => isLaunchBlockingStatus(status) || status === "stopping",
      ) &&
      !hasPendingManualPatches() &&
      !hasActivePatches() &&
      !serviceManager
        .get<PatchReservationService>("PatchReservationService")
        ?.hasPendingWork()
    );
  }

  private async checkGameExit(): Promise<boolean> {
    let clear = false;
    try {
      clear = await noGameProcesses();
      return clear;
    } finally {
      // Start a fresh five minutes at the first confirmed absence of a game.
      if (this.waitingForGameExit || !clear) noteLauncherActivity();
      this.waitingForGameExit = !clear;
    }
  }

  private async checkIdleUpdate() {
    if (
      this.checkingIdle ||
      !hasAutomaticUpdateReady() ||
      isShutdownRequested()
    )
      return;
    const timer = this.idleTimer;
    this.checkingIdle = true;
    try {
      if (!this.isInTrayAndFree()) {
        noteLauncherActivity();
        return;
      }
      // Keep sampling during the entire idle window, even in resource-saving mode.
      if (!(await this.checkGameExit())) return;
      if (!hasBeenIdleFor(IDLE_DELAY)) return;
      await installAutomaticUpdateIfIdle(
        () =>
          !!timer &&
          timer === this.idleTimer &&
          this.isInTrayAndFree() &&
          hasBeenIdleFor(IDLE_DELAY),
        () => this.checkGameExit(),
      );
    } catch (error) {
      noteLauncherActivity();
      logger.warn("[UpdateSchedulerService] Deferring idle install.", error);
    } finally {
      this.checkingIdle = false;
    }
  }

  public async init(): Promise<void> {
    clearInterval(this.idleTimer);
    noteLauncherActivity();
    if (app.isPackaged && !process.env.VITE_DEV_SERVER_URL) {
      this.idleTimer = setInterval(() => void this.checkIdleUpdate(), 15_000);
    }
    if (this.intervalId) {
      clearInterval(this.intervalId);
    }

    logger.log(
      "[UpdateSchedulerService] Starting background update scheduler.",
    );

    this.intervalId = setInterval(async () => {
      if (!app.isPackaged || process.env.VITE_DEV_SERVER_URL) {
        return;
      }

      logger.log("[UpdateSchedulerService] Background update check triggered.");
      await triggerUpdateCheck(this.context, true);
    }, this.INTERVAL);
  }

  public async stop(): Promise<void> {
    clearInterval(this.idleTimer);
    this.idleTimer = undefined;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      logger.log(
        "[UpdateSchedulerService] Background update scheduler stopped.",
      );
    }
  }
}
