import { Notification } from "electron";
import Store from "electron-store";

import {
  NewsKeywordMonitor,
  type KeywordNewsAlert,
} from "./news/news-keyword-monitor";
import { newsService } from "./NewsService";
import { NEWS_BOARD_LABELS } from "../../shared/news-config";
import { normalizeNewsKeywordPreferences } from "../../shared/news-keywords";
import { logger } from "../utils/logger";

import type { NewsSelection, NewsService } from "./NewsService";
import type { ScheduledTasksService } from "./ScheduledTasksService";
import type { AppConfig } from "../../shared/types";
import type { AppContext, IService } from "../events/types";

interface NewsKeywordHistory {
  seen: Record<string, string[]>;
}

const TASK_ID = "community-boards";

export class NewsScheduleService implements IService {
  readonly id = "NewsScheduleService";
  private readonly monitor: NewsKeywordMonitor;
  private unregister?: () => void;
  private selection?: NewsSelection;
  private releasePoll?: () => void;

  private running = false;
  private readonly notifications = new Set<Notification>();
  private readonly retryAlerts = new Map<KeywordNewsAlert, number>();
  private readonly sending = new Set<KeywordNewsAlert>();

  constructor(
    private readonly context: Pick<AppContext, "getConfig">,
    private readonly tasks: ScheduledTasksService,
    private readonly news: NewsService = newsService,
  ) {
    const store = new Store<NewsKeywordHistory>({
      name: "news-keyword-history",
      defaults: { seen: {} },
    });
    this.monitor = new NewsKeywordMonitor(
      (scope) => store.get("seen")?.[scope] ?? [],
      (scope, identities) =>
        store.set("seen", { ...store.get("seen"), [scope]: identities }),
    );
  }

  init(): void {
    if (this.running) return;
    this.running = true;
    this.news.setSchedule({
      backgroundAllowed: () => this.monitor.enabled,
      needsBaseline: () => this.monitor.pendingBaseline !== undefined,
      finishBaseline: (token) => this.monitor.finishBaseline(token),
      capture: (source) => {
        this.syncSettings();
        return this.monitor.capture(source);
      },
      observed: (token, heads) => {
        if (!this.running) return;
        this.syncSettings();
        if (!this.monitor.accepts(token) || !heads.length) return;
        try {
          const { alerts, lookups } = this.monitor.observe(token, heads);
          this.dispatchAlerts(token, alerts);
          for (const lookup of lookups) {
            void this.news
              .readArticlePublication(lookup.source, lookup.item)
              .then((publishedAt) => {
                if (this.running) this.syncSettings();
                const alert = this.monitor.finishLandingLookup(
                  token,
                  lookup,
                  this.running ? publishedAt : undefined,
                );
                if (alert) this.dispatchAlerts(token, [alert], false);
              })
              .catch((error) => {
                logger.error(
                  "[NewsScheduleService] Failed to record an official home article:",
                  error,
                );
              });
          }
        } catch (error) {
          logger.error(
            "[NewsScheduleService] Failed to record or send a keyword notification:",
            error,
          );
        }
      },
      boundary: (token, source, feedId) =>
        this.monitor.boundary(token, source, feedId),
      reschedule: () => this.tasks.reschedule(TASK_ID),
    });
    this.unregister = this.tasks.register({
      id: TASK_ID,
      eligible: () =>
        this.running && this.news.nextAutomaticRefreshAt() !== null,
      dueAt: () =>
        this.monitor.pendingBaseline !== undefined
          ? Date.now()
          : this.news.nextAutomaticRefreshAt(),
      wakeOnResume: true,
      run: async (reason) => {
        // A different selection may start now. The old poll still owns its cache.
        const released = Promise.withResolvers<void>();
        this.releasePoll = released.resolve;
        try {
          await Promise.race([
            this.news.refreshDue({
              reason,
              prime: this.monitor.pendingBaseline !== undefined,
            }),
            released.promise,
          ]);
        } finally {
          this.releasePoll = undefined;
        }
      },
      cancel: () => this.news.stop(),
    });
    this.settingsChanged();
  }

  stop(): void {
    this.running = false;
    this.releasePoll?.();
    this.unregister?.();
    this.unregister = undefined;
    this.news.setSchedule(undefined);

    this.retryAlerts.clear();
    this.sending.clear();
    for (const notification of this.notifications) notification.close();
    this.notifications.clear();
  }

  settingsChanged(): void {
    if (!this.running) return;
    const selection = this.syncSettings();
    if (
      selection.game !== this.selection?.game ||
      selection.service !== this.selection.service
    ) {
      this.releasePoll?.();
      this.selection = selection;
    }
    this.news.setSelectedContext(selection);
    this.tasks.reschedule(TASK_ID, "settings");
  }

  private syncSettings() {
    const config = this.context.getConfig() as AppConfig;
    const selection = {
      game: config.activeGame,
      service: config.serviceChannel,
    };
    this.monitor.update(
      selection,
      normalizeNewsKeywordPreferences(config.newsKeywordPreferences),
      Date.now(),
    );

    return selection;
  }

  private dispatchAlerts(
    token: number,
    alerts: KeywordNewsAlert[],
    retryPrevious = true,
  ) {
    for (const alert of alerts) this.retryAlerts.set(alert, token);
    for (const [alert, issued] of this.retryAlerts) {
      if (issued !== token) this.retryAlerts.delete(alert);
      else if (
        !this.sending.has(alert) &&
        (retryPrevious || alerts.includes(alert))
      ) {
        this.sending.add(alert);
        void this.notify(alert)
          .then((delivered) => {
            if (delivered) this.retryAlerts.delete(alert);
          })
          .finally(() => this.sending.delete(alert));
      }
    }
  }

  private async notify({
    source,
    item,
    matches,
  }: KeywordNewsAlert): Promise<boolean> {
    if (!this.running || !Notification.isSupported()) return false;
    const game = source.game === "POE2" ? "PoE 2" : "PoE 1";
    const service = source.service === "Kakao Games" ? "카카오게임즈" : "GGG";
    try {
      const notification = new Notification({
        title: [game, service, NEWS_BOARD_LABELS[source.category]].join(" · "),
        body: item.title + "\n일치한 키워드 · " + matches.join(", "),
      });
      this.notifications.add(notification);
      return await new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => resolve(true), 5000);
        notification.once("close", () =>
          this.notifications.delete(notification),
        );
        notification.once("show", () => {
          clearTimeout(timeout);
          resolve(true);
        });
        const failed = () => {
          clearTimeout(timeout);
          this.notifications.delete(notification);
          logger.warn(
            "[NewsScheduleService] Windows 알림을 표시하지 못했습니다.",
          );
          resolve(false);
        };
        notification.once("failed", failed);
        try {
          notification.show();
        } catch {
          failed();
        }
      });
    } catch {
      return false;
    }
  }
}
