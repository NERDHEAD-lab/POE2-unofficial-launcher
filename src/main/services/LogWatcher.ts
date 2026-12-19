import fs from "fs";
import path from "path";

import {
  gameVersionKey,
  normalizeInstallPath,
  isKnownGameVersion,
} from "../../shared/game-version";
import { AppConfig, GameVersionContext } from "../../shared/types";
import { GAME_SERVICE_PROFILES } from "../config/GameServiceProfiles";
import { eventBus } from "../events/EventBus";
import {
  AppContext,
  EventType,
  IService,
  ProcessEvent,
  LogErrorDetectedEvent,
} from "../events/types";
import { Logger } from "../utils/logger";
import { LogParser } from "../utils/LogParser";
import { getGameInstallPath } from "../utils/registry";

const ERROR_PATTERN = "Transferred a partial file";
const ERROR_THRESHOLD = 10;

// The process watcher polls every three seconds. The new log can arrive first.
const PID_DISCOVERY_GRACE_MS = 6000;

const logger = new Logger({
  type: "LOG_WATCHER",
  typeColor: "#4fc1ff",
  priority: 5,
});

export class LogWatcher implements IService {
  public readonly id = "LogWatcher";
  private monitors = new Map<string, GameLogMonitor>();

  constructor(private context: AppContext) {}

  public init() {
    eventBus.on(EventType.PROCESS_START, (event: ProcessEvent) => {
      const { name, pid, path: executable } = event.payload;
      const serviceId =
        event.payload.serviceId ??
        (this.context.getConfig(
          "serviceChannel",
        ) as AppConfig["serviceChannel"]);
      const gameId =
        event.payload.gameId ??
        (this.context.getConfig("activeGame") as AppConfig["activeGame"]);
      const profile = GAME_SERVICE_PROFILES[serviceId];
      if (
        !profile?.processKeywords.some((keyword) =>
          name.toLowerCase().includes(keyword.toLowerCase()),
        )
      )
        return;

      // Register synchronously so overlapping starts share one reader and cursor.
      const key = gameVersionKey({ gameId, serviceId });
      let monitor = this.monitors.get(key);
      if (!monitor) {
        monitor = new GameLogMonitor(this.context, serviceId, gameId);
        this.monitors.set(key, monitor);
      }
      monitor.track(pid, executable);
    });

    eventBus.on(EventType.PROCESS_STOP, (event: ProcessEvent) => {
      for (const [key, monitor] of this.monitors) {
        if (monitor.untrack(event.payload.pid)) this.monitors.delete(key);
      }
    });
  }

  public async stop(): Promise<void> {
    for (const monitor of this.monitors.values()) monitor.stop();
    this.monitors.clear();
  }
}

class GameLogMonitor {
  private processes = new Map<number, string | undefined>();
  private timer?: NodeJS.Timeout;
  private reading = false;
  private offset = 0;
  private historicalSize = 0;
  private markerPid?: number;
  private owner?: number;
  private waitingSince?: number;
  private errorCount = 0;
  private reportedErrors = 0;

  constructor(
    private context: AppContext,
    private serviceId: AppConfig["serviceChannel"],
    private gameId: AppConfig["activeGame"],
  ) {}

  track(pid: number, executable?: string) {
    this.processes.set(pid, executable);
    if (!this.timer && !this.reading) void this.start();
  }

  untrack(pid: number) {
    if (!this.processes.delete(pid) || this.processes.size) return false;
    this.stop();
    return true;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.processes.clear();
  }

  private async start() {
    this.reading = true;
    try {
      const { serviceId, gameId } = this;
      logger.log(`Starting log monitor for ${serviceId} / ${gameId}`);
      const installPath = await getGameInstallPath(serviceId, gameId);
      if (!installPath) return;

      const profile = GAME_SERVICE_PROFILES[serviceId];
      const logPath = path.join(installPath, "logs", profile.logFileName);
      this.historicalSize = (await fs.promises.stat(logPath)).size;
      this.offset = await LogParser.findLastMarkerOffset(
        logPath,
        profile.logStartMarker,
      );
      if (!this.processes.size) return;
      this.timer = setInterval(
        () => this.checkLog(logPath, { serviceId, gameId, installPath }),
        1000,
      );
    } catch (e) {
      logger.error(`Failed to start: ${e}`);
    } finally {
      this.reading = false;
    }
  }

  private matches(pid: number, installPath: string) {
    const executable = this.processes.get(pid);
    return (
      this.processes.has(pid) &&
      (!executable ||
        normalizeInstallPath(path.dirname(executable)) ===
          normalizeInstallPath(installPath))
    );
  }

  private resetSession(markerPid?: number) {
    this.markerPid = markerPid;
    this.owner = undefined;
    this.waitingSince = undefined;
    this.errorCount = 0;
    this.reportedErrors = 0;
  }

  private async checkLog(logPath: string, game: GameVersionContext) {
    if (this.reading || !this.processes.size) return;
    this.reading = true;
    try {
      const { size } = await fs.promises.stat(logPath);
      if (size < this.offset) {
        this.offset = 0;
        this.historicalSize = 0;
        this.resetSession();
      }
      if (size === this.offset) return;
      const stream = fs.createReadStream(logPath, {
        start: this.offset,
        end: size - 1,
        encoding: "utf8",
      });
      let data = "";
      for await (const chunk of stream) data += chunk;
      if (!this.processes.size) return;

      const marker = GAME_SERVICE_PROFILES[game.serviceId].logStartMarker;
      const lines = data.split("\n");
      // Keep an unfinished line at the cursor, including partial UTF-8 characters.
      lines.pop();
      const lastMarker = lines.findLastIndex((line) => line.includes(marker));
      for (const [i, line] of lines.entries()) {
        const historical = this.offset < this.historicalSize;
        if (i === lastMarker)
          this.resetSession(Number(LogParser.extractPid(line)) || undefined);
        if (i > lastMarker && !this.consume(line, historical, game)) break;
        this.offset += Buffer.byteLength(line + "\n");
      }
      if (
        this.owner &&
        this.matches(this.owner, game.installPath) &&
        this.errorCount > this.reportedErrors
      ) {
        const aggressive =
          this.context.getConfig("aggressivePatchMode") === true &&
          this.context.getConfig("autoFixPatchError") === true;
        if (this.errorCount >= (aggressive ? 1 : ERROR_THRESHOLD)) {
          this.reportedErrors = this.errorCount;
          eventBus.emit<LogErrorDetectedEvent>(
            EventType.LOG_ERROR_DETECTED,
            this.context,
            {
              gameId: game.gameId,
              serviceId: game.serviceId,
              pid: this.owner,
              errorCount: this.errorCount,
              logPath,
            },
          );
        }
      }
    } catch (e) {
      logger.error(`Error during check: ${e}`);
    } finally {
      this.reading = false;
    }
  }

  private consume(
    line: string,
    isHistorical: boolean,
    game: GameVersionContext,
  ) {
    const sourcePid = Number(LogParser.extractPid(line)) || undefined;
    const backupWebRoot = LogParser.extractBackupWebRoot(line);
    const webRoot = backupWebRoot ? null : LogParser.extractWebRoot(line);
    if (webRoot && !isKnownGameVersion(LogParser.extractVersion(webRoot)))
      return true;

    // A PID-less patcher line can use an identified session, never the last
    // process we happened to see. Keep sourcePid as the line's own evidence.
    const pid = sourcePid ?? this.owner ?? this.markerPid;
    if (!pid) return true;
    if (!this.matches(pid, game.installPath)) {
      // If the patcher restarted between process polls, retry this root.
      if (webRoot && !this.processes.has(pid)) {
        this.waitingSince ??= Date.now();
        if (Date.now() - this.waitingSince < PID_DISCOVERY_GRACE_MS)
          return false;
      }
      return true;
    }
    if (pid !== this.owner) {
      // A helper's ordinary log must not open an empty reservation session.
      // Preserve retries for a single patcher that fails before its first root.
      const patchStart =
        !this.owner &&
        this.processes.size === 1 &&
        sourcePid === pid &&
        (!this.markerPid || this.markerPid === pid) &&
        (line.includes("] Started patching ") ||
          line.includes("] Send patching protocol "));
      if (!webRoot && !patchStart) return true;
      this.resetSession(pid);
      this.owner = pid;
      logger.log(`Session Marker Found (PID: ${pid})`);
      eventBus.emit(EventType.LOG_SESSION_START, this.context, {
        ...game,
        pid,
        sourcePid,
        isHistorical,
        timestamp: Date.now(),
      });
    }

    const payload = {
      gameId: game.gameId,
      serviceId: game.serviceId,
      pid,
      timestamp: Date.now(),
    };
    if (backupWebRoot) {
      logger.log(`Backup Web Root Found: ${backupWebRoot}`);
      eventBus.emit(EventType.LOG_BACKUP_WEB_ROOT_FOUND, this.context, {
        ...payload,
        backupWebRoot,
      });
    } else if (webRoot) {
      logger.log(`Web Root Found: ${webRoot}`);
      eventBus.emit(EventType.LOG_WEB_ROOT_FOUND, this.context, {
        ...payload,
        sourcePid,
        installPath: game.installPath,
        isHistorical,
        webRoot,
      });
    }

    if (LogParser.isPatchCheckComplete(line)) {
      logger.log(`Patch Check Complete Detected (PID: ${pid})`);
      eventBus.emit(EventType.LOG_PATCH_CHECK_COMPLETE, this.context, payload);
    }
    const startupTime = LogParser.extractStartupTime(line);
    if (startupTime !== null && !isHistorical) {
      logger.log(`Game Startup Detected (PID: ${pid}, Time: ${startupTime}s)`);
      eventBus.emit(EventType.LOG_GAME_STARTUP, this.context, {
        ...payload,
        sourcePid,
        installPath: game.installPath,
        isHistorical,
        startupTime,
      });
    }
    if (line.includes(ERROR_PATTERN)) this.errorCount++;
    return true;
  }
}
