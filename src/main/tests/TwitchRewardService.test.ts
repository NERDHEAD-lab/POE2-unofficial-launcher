import { powerMonitor } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TwitchRewardGameStartHandler,
  TwitchRewardSettingsHandler,
} from "../events/handlers/TwitchRewardHandler";
import { EventType, type AppContext } from "../events/types";
import { ScheduledTasksService } from "../services/ScheduledTasksService";
import { TwitchRewardService } from "../services/TwitchRewardService";

import type { TwitchReward } from "../kakao/twitch-rewards";

const fixture = vi.hoisted(() => ({
  disk: {} as Record<string, unknown>,
  show: vi.fn(),
  fail: false,
  delay: false,
}));

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    powerMonitor: new EventEmitter(),
    Notification: class extends EventEmitter {
      private timer?: ReturnType<typeof setTimeout>;
      constructor(private options: { body: string }) {
        super();
      }
      static isSupported() {
        return true;
      }
      show() {
        const deliver = () => {
          fixture.show(this.options.body);
          this.emit(fixture.fail ? "failed" : "show");
        };
        if (fixture.delay) this.timer = setTimeout(deliver, 50);
        else deliver();
      }
      close() {
        clearTimeout(this.timer);
        this.emit("close");
      }
    },
  };
});

vi.mock("electron-store", () => ({
  default: class {
    get(key: string) {
      return structuredClone(fixture.disk[key] ?? {});
    }
    set(key: string, value: unknown) {
      fixture.disk[key] = structuredClone(value);
    }
  },
}));

const old = { name: "포탈 이펙트", receivedAt: "2026. 11. 15. 오전 11:02:03" };
const recent = { name: "날개", receivedAt: "2026. 11. 19. 오후 3:45:00" };
const interval = 30 * 60_000;
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);
const read =
  vi.fn<
    (account: string, signal: AbortSignal) => Promise<TwitchReward[] | null>
  >();
let config: {
  kakaoAccountId: string | null;
  twitchRewardCheckEnabled: boolean;
  twitchRewardCheckMode: string;
};
let service: TwitchRewardService;
let tasks: ScheduledTasksService;
let shuttingDown = false;
const currentAccount = vi.fn(async () => config.kakaoAccountId);
function createService() {
  return new TwitchRewardService(
    context,
    tasks,
    () => shuttingDown,
    read,
    currentAccount,
  );
}
const context = {
  getConfig: () => config,
  serviceManager: { get: () => service },
} as unknown as AppContext;

async function set(
  key: keyof typeof config,
  newValue: string | boolean | null,
) {
  const oldValue = config[key];
  Object.assign(config, { [key]: newValue });
  await TwitchRewardSettingsHandler.handle(
    {
      type: EventType.CONFIG_CHANGE,
      payload: { key, oldValue, newValue },
    },
    context,
  );
  await tick();
}

async function start(
  name = "PathOfExile_KG.exe",
  serviceId: "Kakao Games" | "GGG" = "Kakao Games",
) {
  const event = {
    type: EventType.PROCESS_START,
    payload: { name, pid: 123, serviceId },
  } as const;
  if (TwitchRewardGameStartHandler.condition!(event, context))
    await TwitchRewardGameStartHandler.handle(event, context);
  await tick();
}

beforeEach(() => {
  vi.useFakeTimers();
  config = {
    kakaoAccountId: "Alpha#1234",
    twitchRewardCheckEnabled: false,
    twitchRewardCheckMode: "periodic",
  };
  fixture.disk = {};
  fixture.fail = false;
  fixture.delay = false;
  shuttingDown = false;
  currentAccount.mockClear();
  fixture.show.mockClear();
  read.mockReset().mockResolvedValue([old]);
  tasks = new ScheduledTasksService();
  tasks.init();
  service = createService();
  service.init();
});

afterEach(() => {
  service.stop();
  tasks.stop();
  vi.useRealTimers();
});

describe("TwitchRewardService", () => {
  it("waits for opt-in and login, seeds only a successful list and checks overdue work once after resume", async () => {
    await tick(interval);
    await set("kakaoAccountId", null);
    await set("twitchRewardCheckEnabled", true);
    await tick(interval);
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(null);
    await set("kakaoAccountId", "Alpha#1234");
    expect(fixture.disk).toEqual({});
    await tick(interval);
    expect(fixture.show).not.toHaveBeenCalled();
    read.mockResolvedValue([recent, old]);
    await start();
    await tick(interval - 5);
    expect(read).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + interval * 5);
    powerMonitor.emit("resume");
    await tick();
    expect(read).toHaveBeenCalledTimes(3);
    expect(fixture.show.mock.calls).toEqual([[recent.name]]);
    expect(JSON.stringify(fixture.disk)).not.toMatch(/Alpha|포탈|날개/);
  });

  it("preserves per-account multiplicity across restart, reorder, missing rows and switching accounts", async () => {
    read.mockResolvedValue([old, recent]);
    await set("twitchRewardCheckEnabled", true);
    service.stop();
    read.mockResolvedValue([recent, old, old]);
    service = createService();
    service.init();
    await tick();
    expect(fixture.show.mock.calls).toEqual([[old.name]]);
    read.mockResolvedValueOnce([old]);
    await tick(interval * 2);
    read.mockResolvedValue([
      { name: "새 계정의 기존 보상", receivedAt: recent.receivedAt },
    ]);
    await set("kakaoAccountId", "Beta#5678");
    read.mockResolvedValue([old, recent, old]);
    await set("kakaoAccountId", "Alpha#1234");
    expect(fixture.show).toHaveBeenCalledTimes(1);
    await set("twitchRewardCheckEnabled", false);
    read.mockResolvedValue([old, recent, old, recent]);
    await set("twitchRewardCheckEnabled", true);
    expect(fixture.show).toHaveBeenCalledTimes(1);
  });

  it("uses only a real Kakao client after initial setup in game mode, including across restart", async () => {
    await set("twitchRewardCheckMode", "game-start");
    read.mockResolvedValue([]);
    await set("twitchRewardCheckEnabled", true);
    service.stop();
    service = createService();
    service.init();
    read.mockResolvedValue([recent]);
    await start("POE2_Launcher.exe");
    await start("PathOfExile.exe", "GGG");
    await tick(interval * 2);
    powerMonitor.emit("resume");
    await tick();
    expect(read).toHaveBeenCalledTimes(1);
    await start();
    await tick(interval);
    expect(read).toHaveBeenCalledTimes(2);
    expect(fixture.show.mock.calls).toEqual([[recent.name]]);
    await set("twitchRewardCheckMode", "periodic");
    await tick(interval);
    expect(read).toHaveBeenCalledTimes(4);
    expect(fixture.show).toHaveBeenCalledTimes(1);
  });

  it("checks the live session when login during game launch bypasses account settings", async () => {
    await set("twitchRewardCheckMode", "game-start");
    await set("twitchRewardCheckEnabled", true);
    service.loginRequired();
    config.kakaoAccountId = null;
    currentAccount.mockResolvedValueOnce("Alpha#1234");
    read.mockResolvedValue([old, recent]);
    await start();
    expect(read).toHaveBeenLastCalledWith("Alpha#1234", expect.anything());
    expect(fixture.show.mock.calls).toEqual([[recent.name]]);
  });

  it("rechecks the session on opt-in after signing in through the game while disabled", async () => {
    service.loginRequired();
    config.kakaoAccountId = null;
    await start();
    expect(currentAccount).not.toHaveBeenCalled();
    currentAccount.mockResolvedValueOnce("Alpha#1234");
    await set("twitchRewardCheckEnabled", true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(fixture.show).not.toHaveBeenCalled();
    expect(fixture.disk.seen).toBeDefined();
  });

  it("retains a game detection from the process watcher's initial scan without fetching before init", async () => {
    await set("twitchRewardCheckMode", "game-start");
    await set("twitchRewardCheckEnabled", true);
    service.stop();
    service = createService();
    read.mockResolvedValue([recent, old]);
    await start();
    expect(read).toHaveBeenCalledTimes(1);
    service.init();
    await tick(interval);
    expect(fixture.show.mock.calls).toEqual([[recent.name]]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("defers a failed notification and ignores responses while quitting", async () => {
    await set("twitchRewardCheckEnabled", true);
    const previous = structuredClone(fixture.disk);
    read.mockResolvedValue([old, recent]);
    fixture.fail = true;
    await tick(interval);
    expect(fixture.disk).toEqual(previous);
    fixture.fail = false;
    currentAccount.mockImplementationOnce(async () => {
      shuttingDown = true;
      return config.kakaoAccountId;
    });
    await tick(interval);
    expect(fixture.disk).toEqual(previous);
    expect(fixture.show).toHaveBeenCalledTimes(1);
    shuttingDown = false;
    await tick(interval * 2);
    expect(fixture.show.mock.calls).toEqual([[recent.name], [recent.name]]);
    expect(fixture.disk).not.toEqual(previous);
  });

  it("withdraws a pending Windows notification when logging out", async () => {
    await set("twitchRewardCheckEnabled", true);
    const previous = structuredClone(fixture.disk);
    fixture.delay = true;
    read.mockResolvedValue([recent, old]);
    await tick(interval);
    service.loginRequired();
    await tick(100);
    expect(fixture.show).not.toHaveBeenCalled();
    expect(fixture.disk).toEqual(previous);
  });

  it.each(["logout", "disabled", "account", "shutdown"])(
    "discards an old response on %s",
    async (reason) => {
      await set("twitchRewardCheckEnabled", true);
      const delayed = Promise.withResolvers<TwitchReward[]>();
      read.mockReturnValueOnce(delayed.promise);
      await tick(interval);
      const signal = read.mock.calls.at(-1)![1];
      if (reason === "logout") service.loginRequired();
      if (reason === "disabled") await set("twitchRewardCheckEnabled", false);
      if (reason === "account") await set("kakaoAccountId", "Beta#5678");
      if (reason === "shutdown") service.stop();
      expect(signal.aborted).toBe(true);
      delayed.resolve([recent, old]);
      await tick(interval);
      expect(fixture.show).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(reason === "account" ? 4 : 2);
    },
  );
});
