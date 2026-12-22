// @vitest-environment node
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { eventBus } from "../events/EventBus";
import {
  AutoPatchProcessStartHandler,
  AutoPatchProcessStopHandler,
  clearAutoPatchRun,
  GameVersionCompletionHandler,
  getAutoPatchRunIdForPid,
  LogSessionHandler,
  LogWebRootHandler,
  registerAutoPatchExpectation,
} from "../events/handlers/AutoPatchHandler";
import { EventType, type AppContext, type ProcessEvent } from "../events/types";
import { GameVersionScanner } from "../services/GameVersionScanner";
import { LogWatcher } from "../services/LogWatcher";
import { setConfigWithEvent } from "../utils/config-utils";
import { getGameInstallPath } from "../utils/registry";

import type { AppConfig } from "../../shared/types";

vi.mock("../services/PatchManager", () => ({ PatchManager: class {} }));
vi.mock("../utils/config-utils", () => ({ setConfigWithEvent: vi.fn() }));
vi.mock("../utils/powershell", () => ({ PowerShellManager: {} }));
vi.mock("../utils/registry", () => ({ getGameInstallPath: vi.fn() }));

const marker = "***** KAKAO LOG FILE OPENING *****\n";
const root = (pid: number, version: string) =>
  `[INFO Client ${pid}] Web root: https://example.test/patch/${version}/\n`;
const startup = (pid: number) =>
  `[INFO Client ${pid}] [STARTUP] Game in 1.22139 seconds\n`;
const key = "POE2_Kakao Games";
let dir: string;
let log: string;
let config: AppConfig;
const context = {
  getConfig: (key?: keyof AppConfig) => (key ? config[key] : config),
} as AppContext;
const watcher = new LogWatcher(context);
const unexpectedRetry = vi.fn();
eventBus.on(EventType.PATCH_RETRY_REQUESTED, unexpectedRetry);
eventBus.on(EventType.PATCH_RESERVATION_FAILED, unexpectedRetry);
eventBus.register(AutoPatchProcessStartHandler);
eventBus.register(AutoPatchProcessStopHandler);
eventBus.register(LogSessionHandler);
eventBus.register(LogWebRootHandler);
eventBus.register(GameVersionCompletionHandler);
watcher.init();

const active = new Set<number>();
async function processEvent(pid: number, start = true, installPath = dir) {
  if (start) active.add(pid);
  else active.delete(pid);
  await eventBus.emit<ProcessEvent>(
    start ? EventType.PROCESS_START : EventType.PROCESS_STOP,
    context,
    {
      pid,
      path: path.join(installPath, "PathOfExile_KG.exe"),
      name: "PathOfExile_KG.exe",
      gameId: "POE2",
      serviceId: "Kakao Games",
    },
  );
}

// Drive log polls explicitly so the test controls the order of log writes
// and process discovery without depending on the machine's clock.
const polls = new Set<() => Promise<void>>();
async function poll() {
  await vi.waitFor(() => expect(polls.size).toBe(1));
  for (const read of polls) await read();
}

beforeEach(() => {
  unexpectedRetry.mockClear();
  vi.stubGlobal("setInterval", (read: () => Promise<void>) => {
    polls.add(read);
    return read;
  });
  vi.stubGlobal("clearInterval", (read: () => Promise<void>) =>
    polls.delete(read),
  );
  dir = fs.mkdtempSync(path.join(tmpdir(), "game-version-"));
  fs.mkdirSync(path.join(dir, "logs"));
  log = path.join(dir, "logs", "KakaoClient.txt");
  config = { knownGameVersions: {} } as AppConfig;
  vi.mocked(getGameInstallPath).mockResolvedValue(dir);
  vi.mocked(setConfigWithEvent).mockImplementation((key, value) => {
    Object.assign(config, { [key]: value });
  });
});

afterEach(async () => {
  for (const pid of active) await processEvent(pid, false);
  await watcher.stop();
  clearAutoPatchRun("reservation");
  vi.unstubAllGlobals();
  expect(polls.size).toBe(0);
  fs.rmSync(dir, { recursive: true, force: true });
});

it("scans the last usable primary address, never a backup or a partial record", async () => {
  fs.writeFileSync(
    log,
    marker +
      root(10, "old") +
      marker +
      root(20, "new") +
      "[INFO Client 20] Backup Web root: https://example.test/patch/mirror/\n" +
      "[INFO Client 20] Web root: https://example.test/patch/\n" +
      "[INFO Client 20] Web root: https://example.test/patch/trunc",
  );
  expect(
    (await GameVersionScanner.scanGame("Kakao Games", "POE2"))?.version,
  ).toBe("new");
});

it("keeps the log writer when a second process is discovered during initialization", async () => {
  registerAutoPatchExpectation("POE2", "Kakao Games", 0, "reservation");
  fs.writeFileSync(
    log,
    marker + "[INFO Client 22] Initializing\n" + root(11, "new"),
  );
  await processEvent(11);
  await processEvent(22);
  await poll();
  expect(config.knownGameVersions[key]?.version).toBe("new");
  fs.appendFileSync(log, startup(22));
  await poll();
  expect(config.knownGameVersions[key].completed).toBeUndefined();
  await processEvent(22, false);
  expect(unexpectedRetry).not.toHaveBeenCalled();
  expect(getAutoPatchRunIdForPid(22)).toBeUndefined();
  fs.appendFileSync(log, startup(11));
  await poll();
  expect(config.knownGameVersions[key]?.completed).toMatchObject({
    version: "new",
    runId: "reservation",
  });
});

it("does not assign a restarted writer's PID-less lines to the remaining process", async () => {
  registerAutoPatchExpectation("POE2", "Kakao Games", 3, "reservation");
  fs.writeFileSync(log, marker + root(61, "old"));
  await processEvent(61);
  await poll();
  fs.appendFileSync(
    log,
    "[INFO Client 62] " +
      marker +
      "Web root: https://example.test/patch/new/\n[STARTUP] Game in 2 seconds\n",
  );
  await poll();
  expect(config.knownGameVersions[key].version).toBe("old");
  expect(config.knownGameVersions[key].completed).toBeUndefined();
  await processEvent(62);
  await processEvent(61, false);
  await poll();
  expect(config.knownGameVersions[key].version).toBe("new");
  expect(config.knownGameVersions[key].completed?.runId).toBe("reservation");
  expect(unexpectedRetry).not.toHaveBeenCalled();
});

it("retains the marker PID on the initial scan without converting historical lines to proof", async () => {
  fs.writeFileSync(
    log,
    marker +
      root(70, "old") +
      "[INFO Client 71] " +
      marker +
      "Web root: https://example.test/patch/latest/\n[STARTUP] Game in 2 seconds\n",
  );
  await processEvent(71);
  await processEvent(72);
  await poll();
  expect(config.knownGameVersions[key].version).toBe("latest");
  expect(config.knownGameVersions[key].completed).toBeUndefined();
});

it.each([false, true])(
  "keeps the retry when no matching successor exists (other install: %s)",
  async (otherInstall) => {
    registerAutoPatchExpectation("POE2", "Kakao Games", 0, "reservation");
    fs.writeFileSync(log, marker + "[INFO Client 73] Started patching game\n");
    await processEvent(73);
    await poll();
    if (otherInstall) await processEvent(74, true, path.join(dir, "elsewhere"));
    await processEvent(73, false);
    expect(unexpectedRetry).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: EventType.PATCH_RETRY_REQUESTED,
        payload: expect.objectContaining({ runId: "reservation" }),
      }),
    );
  },
);

it.each([
  [0, 73, 74],
  [0, 74, 73],
  [3, 73, 74],
  [3, 74, 73],
])(
  "reports a single failure on attempt %i when %i then %i exit without a root",
  async (attempt, first, last) => {
    registerAutoPatchExpectation("POE2", "Kakao Games", attempt, "reservation");
    fs.writeFileSync(log, marker + "[INFO Client 73] Started patching game\n");
    await processEvent(73);
    await poll();
    await processEvent(74);
    await processEvent(first, false);
    expect(unexpectedRetry).not.toHaveBeenCalled();
    await processEvent(last, false);
    expect(unexpectedRetry).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type:
          attempt === 0
            ? EventType.PATCH_RETRY_REQUESTED
            : EventType.PATCH_RESERVATION_FAILED,
        payload: expect.objectContaining({ runId: "reservation" }),
      }),
    );
  },
);

it.each([
  [0, false],
  [3, false],
  [0, true],
  [3, true],
] as const)(
  "does not retry or fail when another patcher takes over attempt %i (early root: %s)",
  async (attempt, early) => {
    registerAutoPatchExpectation("POE2", "Kakao Games", attempt, "reservation");
    fs.writeFileSync(log, marker + "[INFO Client 73] Started patching game\n");
    await processEvent(73);
    await poll();
    if (!early) await processEvent(74);
    fs.appendFileSync(log, marker + root(74, "new"));
    await poll();
    if (early) await processEvent(74);
    await processEvent(73, false);
    await poll();
    expect(unexpectedRetry).not.toHaveBeenCalled();
    fs.appendFileSync(log, startup(74));
    await poll();
    expect(config.knownGameVersions[key].completed?.runId).toBe("reservation");
  },
);

it("waits for a restarted client instead of assigning its early log to the old process", async () => {
  fs.writeFileSync(log, marker + root(31, "old") + startup(31));
  await processEvent(31);
  await poll();
  expect(config.knownGameVersions[key]?.version).toBe("old");
  expect(config.knownGameVersions[key].completed).toBeUndefined();
  fs.appendFileSync(
    log,
    marker + root(32, "new") + "[INFO Client 32] Finished checking files\n",
  );
  await poll();
  expect(config.knownGameVersions[key].version).toBe("old");
  await processEvent(32);
  await processEvent(31, false);
  await poll();
  expect(config.knownGameVersions[key]?.version).toBe("new");
  expect(config.knownGameVersions[key].completed).toBeUndefined();
  fs.appendFileSync(log, startup(32));
  await poll();
  expect(config.knownGameVersions[key]?.completed?.version).toBe("new");
});

it("rejects a foreign install and a stopped writer even while a sibling remains", async () => {
  fs.writeFileSync(log, marker + root(41, "wrong"));
  await processEvent(41, true, path.join(dir, "elsewhere"));
  await processEvent(42);
  await poll();
  expect(config.knownGameVersions[key]).toBeUndefined();
  fs.appendFileSync(log, marker + root(42, "latest"));
  await poll();
  expect(config.knownGameVersions[key].version).toBe("latest");
  await processEvent(42, false);
  fs.appendFileSync(log, startup(42));
  await poll();
  expect(config.knownGameVersions[key].completed).toBeUndefined();
});

it("waits for a full line and keeps the primary version through a backup and a malformed root", async () => {
  fs.writeFileSync(log, marker);
  await processEvent(51);
  await poll();
  fs.appendFileSync(log, root(51, "release").slice(0, -3));
  await poll();
  expect(config.knownGameVersions[key]).toBeUndefined();
  fs.appendFileSync(
    log,
    "e/\n" +
      "[INFO Client 51] Backup Web root: https://example.test/patch/mirror/\n" +
      "[INFO Client 51] Web root: https://example.test/patch/\n" +
      "Finished checking files\n" +
      startup(51),
  );
  await poll();
  expect(config.knownGameVersions[key].completed?.version).toBe("release");
});
