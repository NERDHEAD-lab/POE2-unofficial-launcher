import { createHash } from "node:crypto";

import { Notification } from "electron";
import Store from "electron-store";

import {
  readKakaoAccount,
  readTwitchRewards,
  type TwitchReward,
} from "../kakao/twitch-rewards";
import { logger } from "../utils/logger";

import type { ScheduledTasksService } from "./ScheduledTasksService";
import type { AppConfig } from "../../shared/types";
import type { AppContext, IService } from "../events/types";

const TASK_ID = "twitch-rewards";
const INTERVAL = 30 * 60_000;
type History = Record<string, Record<string, number>>;

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export class TwitchRewardService implements IService {
  readonly id = "TwitchRewardService";
  private unregister?: () => void;
  private history?: Store<{ seen: History }>;
  private enabled = false;
  private mode: AppConfig["twitchRewardCheckMode"] = "periodic";
  private accountHint?: string;
  private loggedOut = false;
  private authenticated = false;
  private startupGameDetected = false;
  private next: number | null = null;
  private request?: AbortController;
  private readonly notifications = new Set<Notification>();

  constructor(
    private readonly context: Pick<AppContext, "getConfig">,
    private readonly tasks: ScheduledTasksService,
    private readonly shuttingDown: () => boolean,
    private readonly read = readTwitchRewards,
    private readonly currentAccount = readKakaoAccount,
  ) {}

  init(): void {
    if (this.unregister) return;
    this.unregister = this.tasks.register({
      id: TASK_ID,
      eligible: () => this.enabled && !this.loggedOut,
      dueAt: () => this.next,
      wakeOnResume: true,
      run: () => this.check(),
      cancel: () => this.cancel(),
    });
    this.settingsChanged();
    // ProcessWatcher의 최초 검사에서 등록 순서상 먼저 전달된 실행 신호.
    if (this.startupGameDetected) this.gameStarted();
    this.startupGameDetected = false;
  }

  stop(): void {
    this.unregister?.();
    this.unregister = undefined;
    this.startupGameDetected = false;
    this.enabled = false;
  }

  private cancel(): void {
    this.authenticated = false;
    this.request?.abort();
    this.request = undefined;
    this.next = null;
    for (const notification of this.notifications) notification.close();
    this.notifications.clear();
  }

  loginRequired(): void {
    // 인증 필요 응답이 와도 설정의 마지막 계정 이름은 그대로 남는다.
    this.loggedOut = true;
    this.accountHint = undefined;
    this.cancel();
    this.tasks.reschedule(TASK_ID);
  }

  settingsChanged(accountUpdated = false): void {
    if (!this.unregister) return;
    const config = this.context.getConfig() as AppConfig;
    if (accountUpdated && !config.kakaoAccountId) {
      this.loginRequired();
      return;
    }
    const enabled = config.twitchRewardCheckEnabled === true;
    // 확인을 꺼 둔 동안 게임에서 다시 로그인했을 수 있다.
    if (accountUpdated || (enabled && !this.enabled)) this.loggedOut = false;
    const account = this.loggedOut ? undefined : config.kakaoAccountId?.trim();
    const mode =
      config.twitchRewardCheckMode === "game-start" ? "game-start" : "periodic";
    if (
      enabled === this.enabled &&
      account === this.accountHint &&
      mode === this.mode
    )
      return;

    if (!enabled || account !== this.accountHint) this.cancel();
    this.accountHint = account;
    this.mode = mode;
    this.enabled = enabled;
    if (enabled) {
      this.history ??= new Store<{ seen: History }>({
        name: "twitch-reward-history",
        defaults: { seen: {} },
      });
      // 두 모드 모두 첫 확인은 기존 지급 내역을 알림 없이 기록한다.
      const seen = this.history.get("seen");
      const first = account
        ? !seen[digest(account)]
        : !Object.keys(seen).length;
      this.next =
        (first || mode === "periodic") && !this.request ? Date.now() : null;
    } else {
      // 다시 켜면 꺼진 동안의 보상도 새 기준에 포함한다.
      this.history?.set("seen", {});
    }
    this.tasks.reschedule(TASK_ID, "settings");
  }

  gameStarted(): void {
    if (this.shuttingDown()) return;
    if (!this.unregister) {
      this.startupGameDetected = true;
      return;
    }
    if (!this.enabled) return;
    if (this.mode !== "game-start" && this.authenticated) return;
    this.loggedOut = false;
    this.next = Date.now();
    this.tasks.reschedule(TASK_ID, "game-start");
  }

  private async check(): Promise<void> {
    this.next = null;
    if (!this.enabled || this.loggedOut || !this.history) return;
    if (this.shuttingDown()) {
      if (this.mode === "periodic") this.next = Date.now() + INTERVAL;
      return;
    }
    const request = new AbortController();
    this.request = request;
    const timeout = setTimeout(() => request.abort(), 15_000);
    try {
      const account = await this.currentAccount(request.signal);
      if (request.signal.aborted || this.shuttingDown()) return;
      this.authenticated = !!account;
      if (!account) return;
      const rewards = await this.read(account, request.signal);
      if (request.signal.aborted || this.shuttingDown()) return;
      if (!rewards) {
        logger.warn(
          "[TwitchRewardService] 보상 목록을 확인할 수 없어 기존 기록을 유지합니다.",
        );
        return;
      }
      await this.record(this.history, digest(account), rewards, request.signal);
    } catch {
      // 네트워크 오류나 비공개 응답 본문은 진단 로그에 포함하지 않는다.
      if (!request.signal.aborted)
        logger.warn("[TwitchRewardService] 드롭스 보상 확인에 실패했습니다.");
    } finally {
      clearTimeout(timeout);
      if (this.request === request) {
        this.request = undefined;
        if (this.mode === "periodic") this.next = Date.now() + INTERVAL;
      }
    }
  }

  private async record(
    store: Store<{ seen: History }>,
    key: string,
    rewards: TwitchReward[],
    signal: AbortSignal,
  ) {
    const seen = store.get("seen");
    const previous = seen[key];
    const counts: Record<string, number> = {};
    const added: string[] = [];
    for (const { name, receivedAt } of rewards) {
      const id = digest(JSON.stringify([name, receivedAt]));
      counts[id] = (counts[id] ?? 0) + 1;
      if (previous && counts[id] > (previous[id] ?? 0)) added.push(name);
    }
    if (previous && !added.length) return;
    // 일시적으로 빠진 행이 복구되더라도 이미 알린 내역은 유지한다.
    const merged = { ...previous };
    for (const [id, count] of Object.entries(counts))
      merged[id] = Math.max(merged[id] ?? 0, count);
    if (added.length && !(await this.notify(added, signal))) return;
    if (signal.aborted || this.shuttingDown()) return;
    store.set("seen", { ...seen, [key]: merged });
    if (!previous)
      logger.log("[TwitchRewardService] 기존 드롭스 보상 내역을 저장했습니다.");
  }

  private notify(names: string[], signal: AbortSignal) {
    if (!Notification.isSupported()) return;
    const notification = new Notification({
      title: "트위치 드롭스 보상 수령",
      body:
        names.length > 3
          ? names.slice(0, 2).join(", ") + " 외 " + (names.length - 2) + "개"
          : names.join(", "),
    });
    this.notifications.add(notification);
    const remove = () => this.notifications.delete(notification);
    notification.once("close", remove);
    return new Promise<boolean>((resolve) => {
      const failed = () => {
        remove();
        resolve(false);
      };
      const abort = () => {
        notification.close();
        failed();
      };
      signal.addEventListener("abort", abort, { once: true });
      notification.once("failed", failed);
      notification.once("show", () => {
        signal.removeEventListener("abort", abort);
        resolve(true);
      });
      try {
        notification.show();
      } catch {
        failed();
      }
    });
  }
}
