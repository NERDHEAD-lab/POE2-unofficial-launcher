import axios from "axios";
import { app, autoUpdater as electronUpdater, dialog } from "electron";
import { autoUpdater } from "electron-updater";

import {
  UPDATE_DOWNLOAD_FAILURE_MESSAGE,
  UpdateStatus,
} from "../../../shared/types";
import { isShutdownRequested, requestShutdown } from "../../app-shutdown";
import {
  clearTrayRestart,
  prepareTrayRestart,
} from "../../idle-update-restart";
import { changelogService } from "../../services/ChangelogService";
import { noteLauncherActivity } from "../../state/LauncherActivity";
import { logger } from "../../utils/logger";
import {
  AppContext,
  ConfigChangeEvent,
  EventHandler,
  EventType,
  UIUpdateCheckEvent,
  UIUpdateDownloadEvent,
  UIUpdateInstallEvent,
} from "../types";

// Configure autoUpdater
// Both manual and automatic requests go through the same download lock.
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

// Prevent duplicate listeners
let isListenerAttached = false;
let currentCheckIsSilent = false;
let lastEmittedPercent = -1; // For throttling progress updates
let lastVersionInfo = "";
let automaticDownloadContext: AppContext | undefined;
let downloadLifecycle: "idle" | "active" | "failed" | "downloaded" = "idle";
let failPreparedInstallation: ((error: Error) => void) | undefined;

const isDownloadInProgress = () => downloadLifecycle === "active";
const isDownloadLifecycleOwned = () => downloadLifecycle !== "idle";
const autoUpdateEnabled = (context: AppContext) =>
  context.getConfig("launcherAutoUpdate") === true;
const canInstallOnExit = () =>
  !automaticDownloadContext || autoUpdateEnabled(automaticDownloadContext);

const TRANSIENT_UPDATE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const UPDATE_NETWORK_ERROR_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "EAI_AGAIN",
  "ENETUNREACH",
  "ENOTFOUND",
  "ERR_NETWORK",
  "ETIMEDOUT",
]);
const UPDATE_NETWORK_MESSAGE_PATTERNS = [
  /timeout/i,
  /timed out/i,
  /network/i,
  /internet.*disconnected/i,
  /net::ERR_/i,
] as const;

const isExpectedUpdateNetworkError = (error: unknown): boolean => {
  const httpStatus = getUpdateErrorHttpStatus(error);
  if (
    httpStatus !== undefined &&
    TRANSIENT_UPDATE_HTTP_STATUSES.has(httpStatus)
  ) {
    return true;
  }

  const code = getUpdateErrorCode(error);
  if (code && UPDATE_NETWORK_ERROR_CODES.has(code)) {
    return true;
  }

  const message = getUpdateErrorMessage(error);
  return UPDATE_NETWORK_MESSAGE_PATTERNS.some((pattern) =>
    pattern.test(message),
  );
};

const isGitHubRateLimitError = (error: unknown): boolean =>
  getUpdateErrorHttpStatus(error) === 403;

const describeUpdateError = (error: unknown): string => {
  const code = getUpdateErrorCode(error);
  const httpStatus = getUpdateErrorHttpStatus(error);
  const message = getUpdateErrorMessage(error);
  const parts: string[] = [];

  if (code) parts.push(code);
  if (httpStatus !== undefined) parts.push(`HTTP ${httpStatus}`);
  if (message) parts.push(message);

  return parts.length > 0 ? parts.join(": ") : "unknown network error";
};

const warnExpectedUpdateNetworkError = (
  phase: string,
  error: unknown,
  suffix: string,
) => {
  logger.warn(
    `[UpdateHandler] ${phase} could not reach update server (${describeUpdateError(error)}). ${suffix}`,
  );
};

function getUpdateErrorCode(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined;
  const code = error.code;
  return typeof code === "string" ? code : undefined;
}

function getUpdateErrorHttpStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined;
  const response = error.response;
  if (!isRecord(response)) return undefined;
  return typeof response.status === "number" ? response.status : undefined;
}

function getUpdateErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (isRecord(error) && typeof error.message === "string") {
    return error.message;
  }
  return String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const sendStatus = (context: AppContext, status: UpdateStatus) => {
  const win = context.mainWindow;
  if (win && !win.isDestroyed()) {
    win.webContents.send("update-status-change", {
      ...status,
      isSilent: currentCheckIsSilent,
    });
  }
};

const handleDownloadFailure = (context: AppContext, error: unknown) => {
  if (!isDownloadInProgress()) return;

  downloadLifecycle = "failed";
  lastEmittedPercent = -1;

  if (isExpectedUpdateNetworkError(error)) {
    warnExpectedUpdateNetworkError(
      "Update download",
      error,
      "The user can retry the download.",
    );
  } else {
    logger.error("[UpdateHandler] Failed to download update:", error);
  }

  sendStatus(context, {
    state: "error",
    message: UPDATE_DOWNLOAD_FAILURE_MESSAGE,
    version: lastVersionInfo,
  });
};

const attachUpdateListeners = (context: AppContext) => {
  if (isListenerAttached) return;

  // BaseUpdater registers its quit listener after update-downloaded. Keep it
  // registered even if the user switches off and back on during the download.
  app.on("quit", () => {
    if (!canInstallOnExit()) autoUpdater.autoInstallOnAppQuit = false;
  });

  autoUpdater.on("checking-for-update", () => {
    if (isDownloadLifecycleOwned()) return;

    lastVersionInfo = "";
    logger.log("[UpdateHandler] Checking for updates...");
    sendStatus(context, { state: "checking" });
  });

  autoUpdater.on("update-available", async (info) => {
    if (isDownloadLifecycleOwned()) return;

    lastVersionInfo = info.version; // Store version for progress updates
    logger.log(
      `[UpdateHandler] Update available: ${info.version} (Current: ${app.getVersion()}, Silent: ${currentCheckIsSilent})`,
    );

    if (autoUpdateEnabled(context)) {
      await downloadUpdate(context, "automatic");
      return;
    }

    // Fetch changelogs for the update
    const changelogs = await changelogService.fetchChangelogs(
      info.version,
      app.getVersion(),
    );

    if (isDownloadLifecycleOwned() || lastVersionInfo !== info.version) return;

    sendStatus(context, {
      state: "available",
      version: info.version,
      changelogs,
    });
  });

  autoUpdater.on("update-not-available", (info) => {
    if (isDownloadLifecycleOwned()) return;

    lastVersionInfo = "";
    logger.log(
      `[UpdateHandler] Update not available. (Current: ${app.getVersion()}, Latest: ${info.version})`,
    );
    sendStatus(context, { state: "idle" });
  });

  autoUpdater.on("error", (err, message) => {
    // AppUpdater marks errors from checkForUpdates() with this context.
    // A check started before download may finish while NSIS is starting.
    if (
      failPreparedInstallation &&
      !message?.startsWith("Cannot check for updates: ")
    ) {
      failPreparedInstallation(err);
      return;
    }
    if (isDownloadLifecycleOwned()) {
      // electron-updater emits this event before downloadUpdate() rejects.
      // The request promise owns download failure reporting so overlapping
      // or stale update-check errors cannot downgrade download-owned state.
      return;
    }

    if (isExpectedUpdateNetworkError(err)) {
      warnExpectedUpdateNetworkError(
        "Update check",
        err,
        "Will retry on the next check.",
      );
    } else {
      logger.error("[UpdateHandler] Update error:", err);
    }
    lastVersionInfo = "";
    sendStatus(context, { state: "idle" });
  });

  autoUpdater.on("download-progress", (progressObj) => {
    // Only send updates if percent increased by at least 10%
    // to prevent flooding the event bus and UI logs.
    const currentPercent = Math.floor(progressObj.percent / 10) * 10;
    if (currentPercent !== lastEmittedPercent) {
      lastEmittedPercent = currentPercent;
      sendStatus(context, {
        state: "downloading",
        progress: progressObj.percent,
        version: lastVersionInfo,
      });
    }
  });

  autoUpdater.on("update-downloaded", (info) => {
    noteLauncherActivity();
    lastVersionInfo = info.version;
    downloadLifecycle = "downloaded";
    logger.log(`[UpdateHandler] Update downloaded: ${info.version}`);
    sendStatus(context, { state: "downloaded", version: info.version });
    lastEmittedPercent = -1; // Reset for next time
  });

  isListenerAttached = true;
};

/**
 * Checks for updates smartly by verifying the tag first via GitHub API.
 * This prevents unnecessary downloads of `latest.yml` which inflates download counts.
 */
const checkForUpdatesSmart = async () => {
  try {
    const repo = "NERDHEAD-lab/POE2-unofficial-launcher";
    const url = `https://api.github.com/repos/${repo}/releases/latest`;

    logger.log(
      `[UpdateHandler] Smart Check: Fetching latest release from ${url}`,
    );
    const response = await axios.get(url, { timeout: 5000 });

    if (response.status === 200 && response.data?.tag_name) {
      const latestTag = response.data.tag_name; // e.g., "v0.7.0" or "0.7.0"
      const currentVersion = app.getVersion();

      // Remove 'v' prefix for comparison if present
      const cleanLatest = latestTag.replace(/^v/, "");
      const cleanCurrent = currentVersion.replace(/^v/, "");

      logger.log(
        `[UpdateHandler] Smart Check: Latest=${cleanLatest}, Current=${cleanCurrent}`,
      );

      // Simple string comparison for now as versions are strictly numeric + dots
      // In a real semver scenario, we'd use 'semver' package, but let's assume standard format.
      // Actually, simple string comparison "0.7.0" vs "0.6.3" works, but "0.10.0" < "0.9.0" in string.
      // We should be careful. Let's split and compare numbers.
      const parseVersion = (v: string) => v.split(".").map(Number);
      const [lMa, lMi, lPa] = parseVersion(cleanLatest);
      const [cMa, cMi, cPa] = parseVersion(cleanCurrent);

      let isNewer = false;
      if (lMa > cMa) isNewer = true;
      else if (lMa === cMa && lMi > cMi) isNewer = true;
      else if (lMa === cMa && lMi === cMi && lPa > cPa) isNewer = true;

      if (!isNewer) {
        logger.log(
          "[UpdateHandler] Smart Check: App is up to date (or newer). Skipping autoUpdater.",
        );
        return; // EXIT: Do not trigger autoUpdater
      }

      logger.log(
        "[UpdateHandler] Smart Check: New version detected. Triggering autoUpdater...",
      );
    }
  } catch (e: unknown) {
    if (isGitHubRateLimitError(e)) {
      logger.warn(
        "[UpdateHandler] GitHub API Rate Limit exceeded (403). Falling back to standard check.",
      );
    } else if (isExpectedUpdateNetworkError(e)) {
      warnExpectedUpdateNetworkError(
        "Smart Check",
        e,
        "Falling back to standard check.",
      );
    } else {
      logger.error(
        "[UpdateHandler] Smart Check failed. Falling back to standard check.",
        e,
      );
    }
  }

  // Fallback or explicit update required
  return autoUpdater.checkForUpdates();
};

/**
 * Triggers an update check immediately.
 * @param context App context
 * @param isSilent Whether to suppress UI popups if an update is found
 */
export const triggerUpdateCheck = async (
  context: AppContext,
  isSilent = false,
) => {
  const retryFailedDownload =
    isSilent && downloadLifecycle === "failed" && autoUpdateEnabled(context);
  if (isDownloadLifecycleOwned() && !retryFailedDownload) {
    logger.log(
      "[UpdateHandler] Skipping update check in download-owned state.",
    );
    return;
  }

  if (!app.isPackaged || process.env.VITE_DEV_SERVER_URL) {
    logger.log(`[UpdateHandler] Skipping update check in development mode.`);
    return;
  }

  logger.log(
    `[UpdateHandler] Manual/Triggered update check (isSilent: ${isSilent})`,
  );
  currentCheckIsSilent = isSilent;
  attachUpdateListeners(context);

  try {
    const result = await checkForUpdatesSmart();
    // Keep the retry button usable while checking. Only this scheduled check,
    // not a stale update-available event, can restart a failed download.
    if (
      retryFailedDownload &&
      result?.isUpdateAvailable &&
      downloadLifecycle === "failed"
    ) {
      lastVersionInfo = result.updateInfo.version;
      if (autoUpdateEnabled(context))
        await downloadUpdate(context, "automatic");
    }
  } catch (e) {
    if (isExpectedUpdateNetworkError(e)) {
      warnExpectedUpdateNetworkError(
        "Update check",
        e,
        "Will retry on the next check.",
      );
    } else {
      logger.error("[UpdateHandler] Failed check:", e);
    }
  }
};

/**
 * Handler: Check for Updates
 */
export const UpdateCheckHandler: EventHandler<UIUpdateCheckEvent> = {
  id: "UpdateCheckHandler",
  targetEvent: EventType.UI_UPDATE_CHECK,

  condition: () => true,

  handle: async (event, context: AppContext) => {
    const isSilent = event.payload?.isSilent ?? false;
    await triggerUpdateCheck(context, isSilent);
  },
};

async function downloadUpdate(
  context: AppContext,
  source: "manual" | "automatic",
) {
  if (isDownloadInProgress() || downloadLifecycle === "downloaded") {
    logger.log("[UpdateHandler] Ignoring duplicate download request.");
    return;
  }

  downloadLifecycle = "active";
  lastEmittedPercent = -1;
  currentCheckIsSilent = source === "automatic";
  automaticDownloadContext = source === "automatic" ? context : undefined;
  logger.log(`[UpdateHandler] Requesting ${source} download...`);

  try {
    attachUpdateListeners(context);
    sendStatus(context, {
      state: "requesting",
      progress: 0,
      version: lastVersionInfo,
    });
    await autoUpdater.downloadUpdate();
  } catch (error) {
    handleDownloadFailure(context, error);
  }
}

export const LauncherAutoUpdateHandler: EventHandler<ConfigChangeEvent> = {
  id: "LauncherAutoUpdateHandler",
  targetEvent: EventType.CONFIG_CHANGE,
  condition: ({ payload }) =>
    payload.key === "launcherAutoUpdate" && payload.newValue === true,
  handle: async (_event, context) => {
    // The user may opt in from either screen after we found an update.
    noteLauncherActivity();
    if (
      lastVersionInfo &&
      (downloadLifecycle === "idle" || downloadLifecycle === "failed") &&
      autoUpdateEnabled(context)
    ) {
      await downloadUpdate(context, "automatic");
    }
  },
};

export const UpdateDownloadHandler: EventHandler<UIUpdateDownloadEvent> = {
  id: "UpdateDownloadHandler",
  targetEvent: EventType.UI_UPDATE_DOWNLOAD,

  condition: () => true,

  handle: (_event, context) => downloadUpdate(context, "manual"),
};

function canInstallDownloadedUpdate(): boolean {
  return (
    downloadLifecycle === "downloaded" &&
    !(!app.isPackaged && process.env.VITE_DEV_SERVER_URL)
  );
}

function installPreparedUpdate(
  isSilent: boolean,
  allowQuit: () => void,
  idle = false,
): void {
  failPreparedInstallation = (error) => {
    failPreparedInstallation = undefined;
    electronUpdater.removeListener("before-quit-for-update", allowQuit);
    autoUpdater.autoInstallOnAppQuit = false;
    logger.error("[UpdateHandler] Installer could not start:", error);
    if (idle) clearTrayRestart();
    else
      dialog.showErrorBox(
        "업데이트를 설치하지 못했습니다",
        "설치 프로그램을 실행하지 못해 런처를 종료합니다. 런처를 다시 실행한 후 업데이트를 시도해 주세요.",
      );
    allowQuit();
    app.quit();
  };
  // BaseUpdater emits this on Electron's native updater immediately before its app.quit().
  electronUpdater.once("before-quit-for-update", allowQuit);
  try {
    autoUpdater.quitAndInstall(isSilent, true);
  } catch (error) {
    failPreparedInstallation?.(
      error instanceof Error ? error : new Error(String(error)),
    );
  }
}

// Closing for a detected game is different from the user quitting the app.
// Only suppress automatic installation once shutdown can no longer be cancelled.
export function quitAfterGameStart(): Promise<void> {
  return requestShutdown("quit", (allowQuit) => {
    if (automaticDownloadContext) autoUpdater.autoInstallOnAppQuit = false;
    allowQuit();
    app.quit();
  });
}

export function hasAutomaticUpdateReady(): boolean {
  return (
    app.isPackaged &&
    !process.env.VITE_DEV_SERVER_URL &&
    !!automaticDownloadContext &&
    autoUpdateEnabled(automaticDownloadContext) &&
    downloadLifecycle === "downloaded" &&
    !!lastVersionInfo
  );
}

export async function installAutomaticUpdateIfIdle(
  stillIdle: () => boolean,
  noGameProcesses: () => Promise<boolean>,
) {
  if (isShutdownRequested() || !hasAutomaticUpdateReady() || !stillIdle())
    return;
  let armed = false;
  let installing = false;
  try {
    await requestShutdown(
      "install",
      (allowQuit) => {
        if (!hasAutomaticUpdateReady()) {
          allowQuit();
          app.quit();
          return;
        }
        installing = true;
        installPreparedUpdate(true, allowQuit, true);
      },
      async () => {
        if (!stillIdle() || !(await noGameProcesses())) return false;
        if (!hasAutomaticUpdateReady() || !stillIdle()) return false;
        armed = prepareTrayRestart(lastVersionInfo);
        return armed;
      },
    );
  } finally {
    // An explicit quit during cleanup takes priority and must not relaunch.
    if (armed && !installing) clearTrayRestart();
    noteLauncherActivity();
  }
}

export function installDownloadedForRelaunch(allowQuit: () => void): boolean {
  if (!canInstallDownloadedUpdate() || !canInstallOnExit()) return false;
  installPreparedUpdate(true, allowQuit);
  return true;
}

export const UpdateInstallHandler: EventHandler<UIUpdateInstallEvent> = {
  id: "UpdateInstallHandler",
  targetEvent: EventType.UI_UPDATE_INSTALL,
  condition: () => true,
  handle: async (event) => {
    if (!canInstallDownloadedUpdate()) return;
    const isSilent = event.payload?.isSilent ?? true;
    await requestShutdown("install", (allowQuit) =>
      installPreparedUpdate(isSilent, allowQuit),
    );
  },
};
