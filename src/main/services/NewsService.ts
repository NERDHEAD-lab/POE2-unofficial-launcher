import { parse } from "node-html-parser";

import { NEWS_REFRESH_LOG_TYPE } from "../../shared/debug-log-policy";
import { isKakaoInspectionUrlString } from "../../shared/kakao-url-policy";
import {
  getNewsFeeds,
  NEWS_BOARD_CATEGORIES,
  NEWS_BOARD_LABELS,
  NEWS_INITIAL_COUNT,
  NEWS_LOAD_MORE_COUNT,
  NEWS_REFRESH_INTERVAL,
  NEWS_REFRESH_SOURCES,
  NEWS_SELECTIONS,
  NEWS_SELECTION_DELAY_MS,
  normalizeNewsCount,
  type NewsFeed,
} from "../../shared/news-config";
import {
  createKakaoMaintenanceNewsItem,
  extractKakaoMaintenanceInfoFromHtml,
  formatKakaoMaintenanceContent,
} from "../kakao/maintenance-info";
import { Logger } from "../utils/logger";
import { communityReader, type CommunityReader } from "./news/community-reader";
import {
  boardHasMore,
  copyNewsBoard,
  fillNewsBoard,
  openNewsBoard,
  publishedBoardItems,
  retainNewsBoardPages,
  type NewsBoard,
  type NewsHeadBoundary,
} from "./news/news-board";
import { NewsCache } from "./news/news-cache";
import {
  NEWS_LIST_TIMEOUT_MS,
  NewsFetchError,
  NewsNotFoundError,
  newsHttpError,
  newsRequestError,
} from "./news/news-request";
import {
  eventGames,
  sharedEventGames,
  forumArticleBody,
  isEventTopic,
  parseArticleLink,
  parseCommunityPage,
  parseForumPage,
  parseGggNewsArchive,
  parseKakaoLandingEvents,
  parseNewsDate,
  prepareArticleHtml,
  publicHttpsLink,
  type NewsCursor,
  type NewsPage,
} from "./news/news-sources";

import type {
  NewsBoardCategory,
  NewsCategory,
  NewsContent,
  NewsDisplayReport,
  NewsItem,
  NewsLoadMoreRequest,
  NewsServiceState,
  NewsSource,
  NewsViewSnapshot,
} from "../../shared/types";

export type NewsSelection = Pick<NewsSource, "game" | "service">;
type NewsRefreshContext = NewsSelection & {
  reason?: string;
  force?: boolean;
  prime?: boolean;
};
export interface NewsFeedHead {
  source: NewsSource;
  feedId: string;
  items: NewsItem[];
  checkedAt: number;
}
export interface NewsScheduleHooks {
  backgroundAllowed: () => boolean;
  needsBaseline: () => boolean;
  finishBaseline: (token: number) => void;
  capture: (source: NewsSource) => number | undefined;
  observed: (token: number, heads: NewsFeedHead[]) => void;
  boundary: (
    token: number,
    source: NewsSource,
    feedId: string,
  ) => NewsHeadBoundary | undefined;
  reschedule: () => void;
}
type BoardFailure = {
  key: string;
  message: string;
  firstAt: number;
  notified: boolean;
  needsContinuation: boolean;
};
type SourceRefreshResult = {
  changed: boolean;
  failure?: BoardFailure;
  observation?: { token: number; heads: NewsFeedHead[] };
};
type HttpPage = { body: string; url: string };
type PageTransfer<T> = {
  result: Promise<T>;
  consumers: Set<() => boolean>;
  abandoned?: boolean;
};
type PageRequests = {
  http: Map<string, PageTransfer<HttpPage>>;
  community: Map<
    string,
    PageTransfer<Awaited<ReturnType<CommunityReader["list"]>>>
  >;
};
type NewsRefreshBatch = {
  requests: Map<string, Promise<SourceRefreshResult>>;
  pending: Set<string>;
  observers: Map<string, number | undefined>;
  completedHeads: Set<string>;
  failures: Map<string, BoardFailure>;
  pages: PageRequests;
  done: Promise<Set<string>>;
  manualErrors?: BoardFailure[];
  cancelled: Set<string>;
};

const REFRESH_GROUP_WINDOW_MS = 60_000;
const CONTENT_FAILURE = "오프라인 상태이거나 내용을 불러오는 데 실패했습니다.";
const RECENT_ARTICLE_COUNT = 40;
const HTTP_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

const selectionKey = ({ game, service }: NewsSelection) =>
  [service, game].join("-");
const boardKey = (source: NewsSource) =>
  selectionKey(source) + "-" + source.category;
const hasBoardFailure = (board: NewsBoard) =>
  board.feeds.some(({ failure, headFailure }) => !!(failure || headFailure));
const readKey = (key: string, id: string) => JSON.stringify([key, id]);
const extensionKey = (request: NewsLoadMoreRequest) =>
  JSON.stringify([
    boardKey(request),
    request.generation,
    request.selectionRevision,
    request.boardRevision,
  ]);
const newPageRequests = (): PageRequests => ({
  http: new Map(),
  community: new Map(),
});
const legacyForumId = ({ game, service, category }: NewsSource) =>
  game === "POE1" && service === "Kakao Games" && category === "notice"
    ? "forum:news"
    : undefined;

function shareRequest<K, V>(
  requests: Map<K, Promise<V>>,
  key: K,
  load: () => Promise<V>,
): Promise<V> {
  let request = requests.get(key);
  if (!request) {
    request = load();
    requests.set(key, request);
  }
  return request;
}

function isBoardCategory(
  category: NewsCategory,
): category is NewsBoardCategory {
  return Object.hasOwn(NEWS_BOARD_LABELS, category);
}

export class NewsService {
  private readonly store = new NewsCache();
  private retryLegacyContents = false;
  private pendingDisplay?: {
    keys: Set<string>;
    result: PromiseWithResolvers<boolean>;
    timer: ReturnType<typeof setTimeout>;
  };
  private schedule?: NewsScheduleHooks;
  private onUpdated: (() => void) | null = null;
  private getInitialCount: () => number = () => NEWS_INITIAL_COUNT;
  private getLoadMoreCount: () => number = () => NEWS_LOAD_MORE_COUNT;
  private isShuttingDown: () => boolean = () => false;
  private lifecycleRevision = 0;
  private isActive = false;
  private generation = 0;
  private selectionRevision = 0;
  private viewRevision = 0;
  private selectedContext: NewsSelection | null = null;
  private baselineRead = new Set<string>();
  private explicitReads = new Set<string>();
  private readonly batches = new Map<string, NewsRefreshBatch>();
  private readonly pendingPages = newPageRequests();
  private manualRefresh?: Promise<boolean>;
  private selectionTimer?: ReturnType<typeof setTimeout>;
  private readonly failedRefreshes = new Map<
    string,
    { lastAt: number; failure?: BoardFailure }
  >();
  private readonly retiredBoards = new Set<string>();
  private boards = new Map<string, NewsBoard>();
  private boardRevisions = new Map<string, number>();
  private extensions = new Map<string, Promise<boolean>>();
  private details = new Map<string, Promise<string>>();
  private communityArticles = new Map<
    string,
    ReturnType<CommunityReader["article"]>
  >();
  private logger = new Logger({ type: "NEWS_SERVICE", typeColor: "#ce9178" });
  private refreshLogger = new Logger({
    type: NEWS_REFRESH_LOG_TYPE,
    typeColor: "#ce9178",
  });

  constructor(private readonly community: CommunityReader = communityReader) {
    this.captureReadBaseline();
    try {
      this.migrateLegacyContents();
    } catch {
      this.retryLegacyContents = true;
      this.logger.warn(
        "Failed to upgrade archived news bodies. Will retry before replacing the board.",
      );
    }
  }

  init(
    onUpdated: () => void,
    getInitialCount?: () => number,
    isShuttingDown?: () => boolean,
    getLoadMoreCount?: () => number,
  ) {
    this.onUpdated = onUpdated;
    if (getInitialCount) this.getInitialCount = getInitialCount;
    if (getLoadMoreCount) this.getLoadMoreCount = getLoadMoreCount;
    if (isShuttingDown) this.isShuttingDown = isShuttingDown;
  }

  setSchedule(schedule?: NewsScheduleHooks) {
    this.schedule = schedule;
  }

  stop() {
    clearTimeout(this.selectionTimer);
    this.selectionTimer = undefined;
    this.flushDisplayed();
    this.lifecycleRevision++;
    this.isActive = false;
  }

  private captureReadBaseline() {
    this.baselineRead = new Set(this.store.get("readKeys") || []);
    const items = this.store.get("items") || {};
    const legacy = new Set(this.store.get("lastReadIds") || []);
    for (const source of NEWS_REFRESH_SOURCES) {
      // A recently checked forum cache still needs a first community refresh.
      if (
        source.game === "POE2" &&
        items[boardKey(source)]?.some(
          (item) =>
            parseArticleLink(item.link, source.service)?.kind !== "community",
        )
      )
        this.retiredBoards.add(boardKey(source));
      for (const key of this.legacyReadKeys(
        source,
        items,
        this.baselineRead,
        legacy,
      ))
        this.baselineRead.add(key);
    }
    this.explicitReads.clear();
  }

  private sameSelection(context: NewsSelection): boolean {
    return (
      this.selectedContext?.game === context.game &&
      this.selectedContext.service === context.service
    );
  }

  private updateSelectedContext(context: NewsSelection): boolean {
    if (this.sameSelection(context)) return false;
    this.flushDisplayed();
    clearTimeout(this.selectionTimer);
    this.selectionTimer = undefined;
    // Let a brief visit show the cache without creating a Chromium reader.
    if (
      this.selectedContext &&
      this.schedule &&
      context.game === "POE2" &&
      !this.batches.has(selectionKey(context)) &&
      (this.schedule.needsBaseline() ||
        NEWS_BOARD_CATEGORIES.some((category) =>
          this.isRefreshDue(boardKey({ ...context, category })),
        ))
    ) {
      this.selectionTimer = setTimeout(() => {
        this.selectionTimer = undefined;
        if (this.isActive) void this.refreshSelection("selection", true);
        this.schedule?.reschedule();
      }, NEWS_SELECTION_DELAY_MS);
    }
    this.selectedContext = { game: context.game, service: context.service };
    this.selectionRevision++;
    return true;
  }

  setSelectedContext(context: NewsSelection) {
    if (!this.updateSelectedContext(context)) return;
    this.emitUpdated();
    if (this.canRefreshAutomatically())
      void this.refreshSelection("selection", this.isActive);
    this.schedule?.reschedule();
  }

  setActive(isActive: boolean, context?: NewsRefreshContext) {
    const selectionChanged = context && this.updateSelectedContext(context);
    const changed = this.isActive !== isActive;
    if (!isActive) this.flushDisplayed();
    if (isActive && changed) {
      this.generation++;
      this.captureReadBaseline();
    }
    this.isActive = isActive;
    if (changed || selectionChanged) this.emitUpdated();
    if (
      (changed || selectionChanged || isActive) &&
      this.canRefreshAutomatically() &&
      this.selectedContext
    ) {
      void this.refreshSelection(
        context?.reason ?? "resume",
        isActive && (changed || !!selectionChanged),
      );
    }
    if (changed || selectionChanged) this.schedule?.reschedule();
  }

  private async refreshSelection(reason: string, restore: boolean) {
    if (this.selectionTimer || this.schedule?.needsBaseline()) return;
    const selection = this.selectedContext;
    const generation = this.generation;
    const selectionRevision = this.selectionRevision;
    await this.refreshDue({ reason });
    if (!restore || !selection) return;
    await Promise.all(
      NEWS_BOARD_CATEGORIES.map(async (category) => {
        const source = { ...selection, category };
        const getRequest = (): NewsLoadMoreRequest | undefined => {
          const board = this.boards.get(boardKey(source));
          if (!board || !boardHasMore(board) || hasBoardFailure(board))
            return undefined;
          const target = Math.max(
            normalizeNewsCount(this.getInitialCount(), NEWS_INITIAL_COUNT),
            board.restoreTarget ?? 0,
          );
          const request = {
            ...source,
            generation,
            selectionRevision,
            boardRevision: board.revision,
            target,
          };
          return this.isCurrentView(request) &&
            publishedBoardItems(board).filter((item) => !item.isSticky).length <
              target
            ? request
            : undefined;
        };
        let request = getRequest();
        if (!request) return;
        const existing = this.extensions.get(extensionKey(request));
        if (existing) {
          await existing;
          request = getRequest();
        }
        if (request) await this.extendBoard(request, true);
      }),
    );
  }

  getView(
    game: NewsSource["game"],
    service: NewsSource["service"],
  ): NewsViewSnapshot {
    const items = this.store.get("items") || {};
    const lastUpdated = this.currentUpdates();
    return {
      game,
      service,
      generation: this.generation,
      selectionRevision: this.selectionRevision,
      revision: this.viewRevision,
      active: this.isActive && this.sameSelection({ game, service }),
      notices: this.getCacheItems({ game, service, category: "notice" }, items),
      patchNotes: this.getCacheItems(
        { game, service, category: "patch-notes" },
        items,
      ),
      events: this.getCacheItems({ game, service, category: "events" }, items),
      boards: {
        notice: this.boardStatus(
          boardKey({ game, service, category: "notice" }),
          items,
          lastUpdated,
        ),
        "patch-notes": this.boardStatus(
          boardKey({ game, service, category: "patch-notes" }),
          items,
          lastUpdated,
        ),
        events: this.boardStatus(
          boardKey({ game, service, category: "events" }),
          items,
          lastUpdated,
        ),
      },
    };
  }

  private boardStatus(
    key: string,
    items: NewsServiceState["items"],
    lastUpdated: NewsServiceState["lastUpdatedAt"],
  ) {
    const board = this.boards.get(key);
    const knownEmpty =
      !board && lastUpdated[key] !== undefined && !items[key]?.length;
    return {
      revision: board?.revision ?? (knownEmpty ? 1 : 0),
      hasMore: board ? boardHasMore(board) : !knownEmpty,
      failed: !!board && hasBoardFailure(board),
    };
  }

  private isCurrentView(
    report: NewsDisplayReport | NewsLoadMoreRequest,
  ): boolean {
    return (
      !!report &&
      this.isActive &&
      report.generation === this.generation &&
      report.selectionRevision === this.selectionRevision &&
      this.sameSelection(report) &&
      isBoardCategory(report.category)
    );
  }

  async reportDisplayed(report: NewsDisplayReport): Promise<boolean> {
    if (!this.isCurrentView(report) || !Array.isArray(report.ids)) return false;
    const keys = this.validReadKeys(report, report.ids);
    const saved = this.store.get("readKeys");
    if (keys.every((key) => saved.includes(key))) return true;

    // One visibility callback per board may arrive in separate IPC turns.
    const pending = (this.pendingDisplay ??= {
      keys: new Set<string>(),
      result: Promise.withResolvers<boolean>(),
      timer: setTimeout(() => this.flushDisplayed(), 50),
    });
    for (const key of keys) pending.keys.add(key);
    return pending.result.promise;
  }

  private flushDisplayed() {
    const pending = this.pendingDisplay;
    if (!pending) return;
    this.pendingDisplay = undefined;
    clearTimeout(pending.timer);
    pending.result.resolve(this.persistReadKeys([...pending.keys]));
  }

  markAsRead(id: string, source?: NewsSource): void {
    if (
      !source ||
      !this.sameSelection(source) ||
      !isBoardCategory(source.category)
    )
      return;
    const keys = this.validReadKeys(source, [id]);
    this.persistReadKeys(keys);
    keys.forEach((key) => this.explicitReads.add(key));
    if (keys.length) this.emitUpdated();
  }

  private validReadKeys(source: NewsSource, ids: string[]): string[] {
    const key = boardKey(source);
    const valid = new Set(this.getCacheItems(source).map((item) => item.id));
    return ids.filter((id) => valid.has(id)).map((id) => readKey(key, id));
  }

  private persistReadKeys(keys: string[]): boolean {
    if (!keys.length) return true;
    try {
      const previous = this.store.get("readKeys") || [];
      const next = [...new Set([...previous, ...keys])];
      const cached = new Set<string>();
      for (const [key, items] of Object.entries(
        this.store.get("items") || {},
      )) {
        for (const item of items) cached.add(readKey(key, item.id));
      }
      keys.forEach((key) => cached.add(key));
      const recent = new Set(
        next.filter((key) => !cached.has(key)).slice(-200),
      );
      const retained = next.filter((key) => cached.has(key) || recent.has(key));
      if (JSON.stringify(retained) !== JSON.stringify(previous))
        this.store.set("readKeys", retained);
      return true;
    } catch (error) {
      this.logger.error("Failed to save displayed news identities:", error);
      return false;
    }
  }

  private legacyReadKeys(
    source: NewsSource,
    items: NewsServiceState["items"],
    scoped: Set<string>,
    legacy: Set<string>,
  ): string[] {
    const key = boardKey(source);
    return (items[key] || []).flatMap((item) => {
      if (
        !/^\d+$/.test(item.id) ||
        (!legacy.has(item.id) && !scoped.has(readKey(key, item.id)))
      )
        return [];
      const article = parseArticleLink(item.link, source.service);
      return article?.kind === "forum" && article.id.endsWith(":" + item.id)
        ? [readKey(key, article.id)]
        : [];
    });
  }

  private wasRead(source: NewsSource, id: string): boolean {
    const key = boardKey(source);
    const identity = readKey(key, id);
    return this.explicitReads.has(identity) || this.baselineRead.has(identity);
  }

  async refreshDue(context?: Partial<NewsRefreshContext>): Promise<boolean> {
    if (
      this.isShuttingDown() ||
      (!this.canRefreshAutomatically() && !context?.force)
    )
      return false;
    const game = context?.game ?? this.selectedContext?.game;
    const service = context?.service ?? this.selectedContext?.service;
    if (!game || !service) return false;
    if (context?.prime) {
      const sample = { game, service, category: "notice" } as const;
      const token = this.schedule?.capture(sample);
      if (token === undefined) return false;
      const selection = this.selectionRevision;
      const pending = this.batches.get(selectionKey(sample));
      const obsolete =
        pending &&
        NEWS_BOARD_CATEGORIES.some((category) => {
          const key = boardKey({ game, service, category });
          return (
            pending.requests.has(key) && pending.observers.get(key) !== token
          );
        });
      if (obsolete) {
        await pending.done;
        if (
          this.isShuttingDown() ||
          selection !== this.selectionRevision ||
          this.schedule?.capture(sample) !== token
        )
          return false;
      }
    }
    // Focus and timer refreshes must agree on the same deadline.
    if (
      !context?.force &&
      !context?.prime &&
      !this.batches.has(selectionKey({ game, service })) &&
      this.nextRefreshAt({ game, service }) > Date.now()
    )
      return false;
    const sources = NEWS_BOARD_CATEGORIES.map((category) => ({
      game,
      service,
      category,
    })).filter((source) => {
      const key = boardKey(source);
      return (
        context?.force ||
        context?.prime ||
        this.batches.get(selectionKey(source))?.requests.has(key) ||
        this.isRefreshDue(key)
      );
    });
    if (!sources.length) return false;
    const changed = await this.queueRefresh(
      sources,
      context?.reason ?? "timer",
      undefined,
      !context?.force && this.sameSelection({ game, service }),
      !context?.force && (!this.isActive || context?.prime === true),
    );
    return sources.some((source) => changed.has(boardKey(source)));
  }

  refreshAllNews(): Promise<boolean> {
    if (this.manualRefresh) return this.manualRefresh;
    const lifetime = this.lifecycleRevision;
    const errors: BoardFailure[] = [];
    const pages = newPageRequests();
    this.manualRefresh = Promise.all(
      NEWS_SELECTIONS.map((selection) =>
        this.queueRefresh(
          NEWS_BOARD_CATEGORIES.map((category) => ({ ...selection, category })),
          "manual",
          { errors, pages },
        ),
      ),
    )
      .then((results) => {
        if (this.isShuttingDown() || lifetime !== this.lifecycleRevision)
          return false;
        this.emitUpdated();
        this.reportRefreshFailures(errors);
        return results.some((changed) => changed.size > 0);
      })
      .finally(() => {
        this.manualRefresh = undefined;
      });
    return this.manualRefresh;
  }

  private currentUpdates() {
    const updates = this.store.get("lastUpdatedAt") || {};
    if (!this.retiredBoards.size) return updates;
    const valid = { ...updates };
    for (const key of this.retiredBoards) delete valid[key];
    return valid;
  }

  private isRefreshDue(key: string): boolean {
    const lastAttempt = Math.max(
      this.getLastUpdatedAt(key) ?? -Infinity,
      this.failedRefreshes.get(key)?.lastAt ?? -Infinity,
    );
    return Date.now() - lastAttempt >= NEWS_REFRESH_INTERVAL;
  }

  private canRefreshAutomatically(): boolean {
    return this.isActive || this.schedule?.backgroundAllowed() === true;
  }

  nextAutomaticRefreshAt(): number | null {
    if (
      this.isShuttingDown() ||
      this.selectionTimer ||
      !this.selectedContext ||
      !this.canRefreshAutomatically()
    )
      return null;
    return this.nextRefreshAt(this.selectedContext);
  }

  private nextRefreshAt(selection: NewsSelection): number {
    const lastUpdatedAt = this.currentUpdates();
    const times = NEWS_BOARD_CATEGORIES.map((category) => {
      const key = boardKey({ ...selection, category });
      return Math.max(
        lastUpdatedAt[key] ?? 0,
        this.failedRefreshes.get(key)?.lastAt ?? 0,
      );
    });
    if (times.some((time) => !time)) return Date.now();
    // Align nearby boards without polling any of them before its cooldown ends.
    const cutoff = Math.min(...times) + REFRESH_GROUP_WINDOW_MS;
    return (
      Math.max(...times.filter((time) => time <= cutoff)) +
      NEWS_REFRESH_INTERVAL
    );
  }

  private queueRefresh(
    sources: NewsSource[],
    reason: string,
    manual?: { errors: BoardFailure[]; pages: PageRequests },
    selectionOnly = false,
    headsOnly = false,
  ): Promise<Set<string>> {
    const selection = sources[0];
    const scope = selectionKey(selection);
    let batch = this.batches.get(scope);
    if (!batch) {
      const lifetime = this.lifecycleRevision;
      const created: NewsRefreshBatch = {
        requests: new Map(),
        pending: new Set(),
        observers: new Map(),
        completedHeads: new Set(),
        failures: new Map(),
        pages: manual?.pages ?? newPageRequests(),
        done: Promise.resolve().then(() =>
          this.finishRefresh(selection, created, lifetime),
        ),
        cancelled: new Set(),
      };
      this.batches.set(scope, created);
      batch = created;
    }
    if (manual) batch.manualErrors = manual.errors;
    const added = sources.filter((source) => {
      const key = boardKey(source);
      return (
        !batch.requests.has(key) ||
        batch.cancelled.has(key) ||
        (manual && batch.completedHeads.has(key))
      );
    });
    if (added.length) {
      this.logger.log(
        "News refresh (" + reason + "): " + added.map(boardKey).join(", "),
      );
      const lifetime = this.lifecycleRevision;
      const shouldContinue = () =>
        !this.isShuttingDown() &&
        this.lifecycleRevision === lifetime &&
        (batch.manualErrors !== undefined ||
          !selectionOnly ||
          this.canRefreshAutomatically());
      for (const source of added) {
        const key = boardKey(source);
        const token = this.schedule?.capture(source);
        batch.cancelled.delete(key);
        batch.completedHeads.delete(key);
        batch.observers.set(key, token);
        batch.pending.add(key);
        batch.requests.set(
          key,
          this.refreshBoard(
            source,
            batch,
            shouldContinue,
            headsOnly,
            token,
          ).then((result) => {
            batch.pending.delete(key);
            // Even an unchanged list has a new paging revision and may have a new failure state.
            if (
              batch.pending.size &&
              !batch.cancelled.has(key) &&
              this.sameSelection(source)
            )
              this.emitUpdated();
            return result;
          }),
        );
      }
    }
    return batch.done;
  }

  private async finishRefresh(
    selection: NewsSelection,
    batch: NewsRefreshBatch,
    lifetime: number,
  ): Promise<Set<string>> {
    let entries: [string, Promise<SourceRefreshResult>][];
    let results: SourceRefreshResult[];
    do {
      entries = [...batch.requests];
      results = await Promise.all(entries.map(([, request]) => request));
    } while (
      entries.length !== batch.requests.size ||
      entries.some(([key, request]) => batch.requests.get(key) !== request)
    );
    this.batches.delete(selectionKey(selection));
    if (this.isShuttingDown() || lifetime !== this.lifecycleRevision)
      return new Set();
    const current = this.sameSelection(selection) || !this.selectedContext;
    if (current && (this.selectedContext || !batch.manualErrors))
      this.emitUpdated();
    const failures = results.flatMap(({ failure }) => failure ?? []);
    if (batch.manualErrors) batch.manualErrors.push(...failures);
    else if (current) this.reportRefreshFailures(failures);
    const observations = new Map<number, NewsFeedHead[]>();
    for (const { observation } of results) {
      if (!observation) continue;
      const heads = observations.get(observation.token) ?? [];
      heads.push(...observation.heads);
      observations.set(observation.token, heads);
    }
    for (const [token, heads] of observations)
      this.schedule?.observed(token, heads);
    // A complete manual poll can also establish the initial keyword baseline.
    const tokens = [...batch.observers.values()];
    const token = tokens[0];
    if (
      token !== undefined &&
      tokens.length === NEWS_BOARD_CATEGORIES.length &&
      !batch.cancelled.size &&
      tokens.every((value) => value === token)
    )
      this.schedule?.finishBaseline(token);
    const selected = this.selectedContext;
    if (
      this.canRefreshAutomatically() &&
      selected &&
      NEWS_BOARD_CATEGORIES.some((category) =>
        batch.cancelled.has(boardKey({ ...selected, category })),
      )
    )
      void this.refreshDue({ reason: "selection-resumed" });
    this.schedule?.reschedule();
    return new Set(
      entries
        .filter((_entry, index) => results[index].changed)
        .map(([key]) => key),
    );
  }

  private async refreshBoard(
    source: NewsSource,
    batch: NewsRefreshBatch,
    shouldContinue: () => boolean,
    headsOnly: boolean,
    observationToken?: number,
  ): Promise<SourceRefreshResult> {
    const key = boardKey(source);
    const checkedAt = Date.now();
    const revision = (this.boardRevisions.get(key) ?? 0) + 1;
    this.boardRevisions.set(key, revision);
    const initialCount = normalizeNewsCount(
      this.getInitialCount(),
      NEWS_INITIAL_COUNT,
    );
    const previous = this.boards.get(key);
    const cached = this.cachedItems(source);
    const published = cached.filter((item) => !item.isSticky).length;
    const target = Math.max(
      initialCount,
      published,
      previous?.restoreTarget ?? 0,
    );
    const board = openNewsBoard(
      getNewsFeeds(source),
      cached,
      revision,
      legacyForumId(source),
    );
    try {
      const bounded = headsOnly && !batch.manualErrors;
      if (
        !(await this.fillBoard(
          source,
          board,
          target,
          batch.pages,
          shouldContinue,
          bounded,
          observationToken,
        ))
      ) {
        batch.cancelled.add(key);
        return { changed: false };
      }
      if (bounded && batch.manualErrors) {
        if (
          !(await this.fillBoard(
            source,
            board,
            target,
            batch.pages,
            shouldContinue,
            false,
            observationToken,
          ))
        ) {
          batch.cancelled.add(key);
          return { changed: false };
        }
      }
      const observation =
        observationToken === undefined
          ? undefined
          : {
              token: observationToken,
              heads: board.feeds.flatMap(
                ({ feed, observedHead, headNeedsContinuation }) =>
                  observedHead && !headNeedsContinuation
                    ? [
                        {
                          source,
                          feedId: feed.id,
                          items: observedHead,
                          checkedAt,
                        },
                      ]
                    : [],
              ),
            };
      const failures = board.feeds.flatMap(({ failure }) =>
        failure ? [this.errorMessage(failure)] : [],
      );
      const failedContinuation = board.feeds.some(
        ({ started, failure }) => started && failure,
      );
      if (bounded && !batch.manualErrors) {
        retainNewsBoardPages(board, previous);
        if (
          boardHasMore(board) &&
          publishedBoardItems(board).filter((item) => !item.isSticky).length <
            target
        )
          board.restoreTarget = target;
        batch.completedHeads.add(key);
      }
      const changed = this.saveBoard(source, board);
      if (!failures.length) {
        this.store.set("lastUpdatedAt", {
          ...this.store.get("lastUpdatedAt"),
          [key]: Date.now(),
        });
        this.retiredBoards.delete(key);
        // A changed head discards old cursors. Wait for the missing pages to
        // be restored before declaring a later-page failure resolved.
        const pending =
          board.restoreTarget &&
          this.failedRefreshes.get(key)?.failure?.needsContinuation;
        if (!pending && !hasBoardFailure(board))
          this.failedRefreshes.delete(key);
        return { changed, observation };
      }
      return {
        changed,
        observation,
        failure: this.recordBoardFailure(
          batch,
          source,
          [...new Set(failures)].join(" / "),
          failedContinuation,
        ),
      };
    } catch (error) {
      return {
        changed: false,
        failure: this.recordBoardFailure(
          batch,
          source,
          this.errorMessage(error),
        ),
      };
    }
  }

  private recordBoardFailure(
    batch: NewsRefreshBatch,
    source: NewsSource,
    reason: string,
    failedContinuation = false,
  ): BoardFailure {
    const key = boardKey(source);
    // A manual refresh can extend a tray check using the same rejected page.
    // Keep the original failure time while other feeds continue loading.
    const recorded = batch.failures.get(key);
    if (recorded) {
      recorded.needsContinuation ||= failedContinuation;
      return recorded;
    }
    const { game, service, category } = source;
    const name = service === "Kakao Games" ? "카카오게임즈" : "GGG";
    const message =
      [game, name, NEWS_BOARD_LABELS[category]].join(" ") + ": " + reason;
    this.logger.warn(message);
    const previous = this.failedRefreshes.get(key);
    const now = Date.now();
    // A long gap without polling isn't evidence of a continuous outage.
    const failure = {
      key,
      message,
      firstAt:
        previous?.failure && now - previous.lastAt <= 2 * NEWS_REFRESH_INTERVAL
          ? previous.failure.firstAt
          : now,
      notified: previous?.failure?.notified ?? false,
      needsContinuation:
        failedContinuation || !!previous?.failure?.needsContinuation,
    };
    batch.failures.set(key, failure);
    this.failedRefreshes.set(key, { lastAt: now, failure });
    return failure;
  }

  private reportRefreshFailures(failures: BoardFailure[]) {
    const messages: string[] = [];
    for (const failure of failures) {
      // Another board can keep a manual refresh open after this one recovers.
      const refresh = this.failedRefreshes.get(failure.key);
      if (
        refresh?.failure !== failure ||
        failure.notified ||
        refresh.lastAt - failure.firstAt < NEWS_REFRESH_INTERVAL
      )
        continue;
      failure.notified = true;
      messages.push(failure.message);
    }
    if (messages.length) this.refreshLogger.error(messages.join("\n"));
  }

  private errorMessage(error: unknown): string {
    // Locally generated messages omit paths, credentials and response data.
    return error instanceof NewsFetchError
      ? error.message
      : "게시판 데이터를 처리할 수 없습니다.";
  }

  async fetchNewsList(
    game: NewsSource["game"],
    service: NewsSource["service"],
    category: NewsCategory,
  ): Promise<NewsItem[]> {
    if (!isBoardCategory(category)) return [];
    const source = { game, service, category };
    const key = boardKey(source);
    if (
      this.batches.get(selectionKey(source))?.requests.has(key) ||
      this.isRefreshDue(key)
    )
      await this.queueRefresh([source], "read");
    return this.getCacheItems(source);
  }

  async loadMore(request: NewsLoadMoreRequest): Promise<boolean> {
    return this.extendBoard(request);
  }

  private async extendBoard(
    request: NewsLoadMoreRequest,
    restore = false,
  ): Promise<boolean> {
    if (this.isShuttingDown() || !this.isCurrentView(request)) return false;
    const key = boardKey(request);
    const board = this.boards.get(key);
    if (
      (board?.revision ?? 0) !== request.boardRevision ||
      this.batches.get(selectionKey(request))?.pending.has(key)
    )
      return false;
    if (!Number.isSafeInteger(request.target) || request.target < 1)
      return false;
    const cached = this.cachedItems(request);
    const publishedCount = cached.filter(({ isSticky }) => !isSticky).length;
    const initialCount = normalizeNewsCount(
      this.getInitialCount(),
      NEWS_INITIAL_COUNT,
    );
    const loadMoreCount = normalizeNewsCount(
      this.getLoadMoreCount(),
      NEWS_LOAD_MORE_COUNT,
    );
    const limit = restore
      ? Math.max(initialCount, board?.restoreTarget ?? 0)
      : Math.max(initialCount, publishedCount + loadMoreCount);
    if (request.target > limit) return false;
    const extensionId = extensionKey(request);
    const current = this.extensions.get(extensionId);
    if (current) return current;

    const revision = this.boardRevisions.get(key) ?? 0;
    const lifetime = this.lifecycleRevision;
    const shouldContinue = () =>
      !this.isShuttingDown() &&
      this.lifecycleRevision === lifetime &&
      this.isCurrentView(request) &&
      (this.boardRevisions.get(key) ?? 0) === revision;
    const next = board
      ? copyNewsBoard(board)
      : openNewsBoard(
          getNewsFeeds(request),
          cached,
          revision,
          legacyForumId(request),
        );
    next.target = publishedCount;
    const extend = async () => {
      const pages = newPageRequests();
      const failedHeads = next.feeds.filter(({ headFailure }) => headFailure);
      if (failedHeads.length) {
        const retry = openNewsBoard(
          failedHeads.map(({ feed }) => feed),
          cached,
          revision,
          legacyForumId(request),
        );
        if (
          !(await this.fillBoard(
            request,
            retry,
            request.target,
            pages,
            shouldContinue,
            true,
          ))
        )
          return false;
        retainNewsBoardPages(retry, next);
        next.feeds = next.feeds.map(
          (state) =>
            retry.feeds.find(({ feed }) => feed.id === state.feed.id) ?? state,
        );
        if (retry.feeds.some(({ headFailure }) => headFailure)) return true;
      }
      return this.fillBoard(
        request,
        next,
        request.target,
        pages,
        shouldContinue,
      );
    };
    const extension = extend()
      .then((completed) => {
        if (!completed || !shouldContinue()) return false;
        next.revision = revision + 1;
        this.saveBoard(request, next);
        // A successful page retry ends the outage but keeps the refresh cooldown.
        const refresh = this.failedRefreshes.get(key);
        if (
          refresh &&
          board &&
          (hasBoardFailure(board) ||
            (board.restoreTarget && !next.restoreTarget)) &&
          !hasBoardFailure(next)
        )
          delete refresh.failure;
        this.boardRevisions.set(key, next.revision);
        this.emitUpdated();
        return true;
      })
      .catch(() => false)
      .finally(() => {
        if (this.extensions.get(extensionId) === extension)
          this.extensions.delete(extensionId);
      });
    this.extensions.set(extensionId, extension);
    return extension;
  }

  private fillBoard(
    source: NewsSource,
    board: NewsBoard,
    target: number,
    requests: PageRequests,
    shouldContinue: () => boolean,
    headsOnly = false,
    observationToken?: number,
  ) {
    return fillNewsBoard(
      board,
      target,
      (feed, cursor) =>
        this.readPage(source, feed, cursor, requests, shouldContinue),
      shouldContinue,
      headsOnly,
      observationToken === undefined
        ? undefined
        : (feedId) => this.schedule?.boundary(observationToken, source, feedId),
    );
  }

  private saveBoard(source: NewsSource, board: NewsBoard): boolean {
    const key = boardKey(source);
    const items = publishedBoardItems(board);
    if (
      board.restoreTarget &&
      (items.filter((item) => !item.isSticky).length >= board.restoreTarget ||
        !boardHasMore(board))
    )
      board.restoreTarget = undefined;
    const previous = this.store.get("items") || {};
    const changed =
      JSON.stringify(previous[key] ?? []) !== JSON.stringify(items);
    if (changed) {
      // Numeric legacy body keys require the original board to identify their provider.
      if (this.retryLegacyContents) {
        this.migrateLegacyContents();
        this.retryLegacyContents = false;
      }
      this.persistReadKeys(
        this.legacyReadKeys(
          source,
          previous,
          new Set(this.store.get("readKeys") || []),
          new Set(this.store.get("lastReadIds") || []),
        ),
      );
      // Once the last forum row is replaced, a restart cannot detect its stale timestamp.
      if (this.retiredBoards.has(key)) {
        const times = { ...this.store.get("lastUpdatedAt") };
        delete times[key];
        this.store.set("lastUpdatedAt", times);
      }
      const next = { ...previous, [key]: items };
      this.store.set("items", next);
      this.collectOldContents(next);
    }
    this.boards.set(key, board);
    return changed;
  }

  private requestPage<T>(
    batch: Map<string, PageTransfer<T>>,
    pending: Map<string, PageTransfer<T>>,
    url: string,
    shouldContinue: () => boolean,
    load: () => Promise<T>,
    kind: "community" | "http",
    source: NewsSource,
  ) {
    // A hidden view can stop needing a page while another board still needs it.
    let transfer = batch.get(url);
    if (!transfer || transfer.abandoned) transfer = pending.get(url);
    if (!transfer) {
      const consumers = new Set([shouldContinue]);
      const needed = () => [...consumers].some((active) => active());
      const result = this.requestWithRetry(
        load,
        kind,
        boardKey(source),
        needed,
      ).finally(() => {
        // Other boards can keep the batch open across a pause and resume.
        if (transfer && !needed()) transfer.abandoned = true;
        consumers.clear();
        pending.delete(url);
      });
      transfer = { result, consumers };
      pending.set(url, transfer);
    } else if (transfer.consumers.size) {
      transfer.consumers.add(shouldContinue);
    }
    batch.set(url, transfer);
    return transfer.result;
  }

  private async readPage(
    source: NewsSource,
    feed: NewsFeed,
    cursor: NewsCursor,
    requests: PageRequests,
    shouldContinue: () => boolean,
  ): Promise<NewsPage> {
    const details = this.details;
    let page: NewsPage | null;
    if (feed.kind === "community") {
      const result = await this.requestPage(
        requests.community,
        this.pendingPages.community,
        feed.url + ":" + cursor,
        shouldContinue,
        () => this.community.list(feed.url, Number(cursor)),
        "community",
        source,
      );
      page = parseCommunityPage(
        result.rows,
        result.url,
        result.next,
        source,
        feed,
      );
      if (result.rows.length && !page.items.length)
        throw new NewsFetchError(
          "공식 커뮤니티 게시글 링크를 찾을 수 없습니다.",
        );
    } else {
      const url = String(cursor);
      const result = await this.requestPage(
        requests.http,
        this.pendingPages.http,
        url,
        shouldContinue,
        () =>
          this.fetchHttpPage(
            url,
            (target) =>
              new URL(target).origin === new URL(url).origin ||
              (source.service === "Kakao Games" &&
                isKakaoInspectionUrlString(target)),
            NEWS_LIST_TIMEOUT_MS,
          ),
        "http",
        source,
      );
      const maintenance =
        source.service === "Kakao Games"
          ? extractKakaoMaintenanceInfoFromHtml(result.body, result.url)
          : null;
      if (maintenance && source.category !== "events") {
        if (cursor !== feed.url) {
          throw new NewsFetchError("게시판의 다음 페이지가 점검 중입니다.");
        }
        const item = createKakaoMaintenanceNewsItem(
          maintenance,
          source.category,
          [],
        );
        item.feedId = feed.id;
        item.isNew = undefined;
        if (details === this.details)
          this.updateContent(
            item.id,
            formatKakaoMaintenanceContent(maintenance),
          );
        return { items: [item], next: null, maintenance: true };
      }
      if (feed.kind === "landing") {
        try {
          page = parseKakaoLandingEvents(result.body, source, feed);
        } catch {
          page = null;
        }
      } else if (feed.kind === "archive") {
        page = parseGggNewsArchive(result.body, result.url, source, feed);
      } else {
        page = parseForumPage(result.body, result.url, source, feed);
      }
    }

    if (!page) throw new NewsFetchError("게시판 목록을 찾을 수 없습니다.");
    const ordinaryIds = page.items
      .filter(({ isSticky }) => !isSticky)
      .map(({ id }) => id);
    if (ordinaryIds.length) page.signature ??= JSON.stringify(ordinaryIds);
    const dates = page.items.flatMap(({ isSticky, publishedAt }) =>
      !isSticky && publishedAt !== undefined ? [publishedAt] : [],
    );
    page.oldest ??= dates.length ? Math.min(...dates) : undefined;
    if (feed.filter) {
      if (feed.filter === "event-topic")
        page.items = page.items.filter(({ title }) => {
          const games = eventGames(title);
          return (
            isEventTopic(title, source.game) &&
            (!games.size || games.has(source.game))
          );
        });
      else
        Object.assign(
          page,
          await this.filterSharedEvents(
            page.items,
            source,
            requests,
            shouldContinue,
          ),
        );
    }
    return page;
  }

  private async filterSharedEvents(
    items: NewsItem[],
    source: NewsSource,
    requests: PageRequests,
    shouldContinue: () => boolean,
  ): Promise<Pick<NewsPage, "items" | "failure">> {
    const selected: NewsItem[] = [];
    let failure: Error | undefined;
    for (let start = 0; start < items.length; start += 4) {
      if (!shouldContinue()) break;
      const games = await Promise.allSettled(
        items.slice(start, start + 4).map(async (item) => {
          const declared = eventGames(item.title);
          if (declared.size) return declared;
          const { body } = await this.requestPage(
            requests.http,
            this.pendingPages.http,
            item.link,
            shouldContinue,
            () =>
              this.fetchHttpPage(
                item.link,
                (target) =>
                  parseArticleLink(target, source.service)?.id === item.id,
              ),
            "http",
            source,
          );
          const article = forumArticleBody(body);
          if (!article.length)
            throw new NewsFetchError(
              "공용 이벤트의 대상 게임을 확인하지 못했습니다.",
            );
          return sharedEventGames(article, item.publishedAt);
        }),
      );
      games.forEach((result, index) => {
        if (result.status === "rejected") {
          failure ??= new NewsFetchError(
            "공용 이벤트의 대상 게임을 확인하지 못했습니다.",
          );
        } else if (result.value.has(source.game)) {
          selected.push(items[start + index]);
        }
      });
    }
    return { items: selected, failure };
  }

  getLastUpdatedAt(source: NewsSource | string): number | null {
    return (
      this.currentUpdates()[
        typeof source === "string" ? source : boardKey(source)
      ] ?? null
    );
  }

  getLatestUpdatedAt(): number | null {
    const updated = this.currentUpdates();
    const times = NEWS_REFRESH_SOURCES.flatMap((source) => {
      const value = updated[boardKey(source)];
      return typeof value === "number" && Number.isFinite(value) ? [value] : [];
    });
    return times.length ? Math.max(...times) : null;
  }

  private emitUpdated() {
    this.viewRevision++;
    this.onUpdated?.();
  }

  private async requestWithRetry<T>(
    load: () => Promise<T>,
    kind: "community" | "http",
    sourceKey?: string,
    needed?: () => boolean,
  ): Promise<T> {
    const lifetime = this.lifecycleRevision;
    const stopped = () =>
      this.isShuttingDown() ||
      lifetime !== this.lifecycleRevision ||
      (needed && !needed());
    const delays = [1000, 2000];
    for (let attempt = 0; ; attempt++) {
      try {
        return await load();
      } catch (error) {
        const failure = newsRequestError(error, kind === "community");
        const retry =
          failure.retryable && attempt < delays.length && !stopped();
        if (sourceKey || retry) {
          this.logger.warn(
            `News ${kind} request (${sourceKey ?? "article"}, attempt ${attempt + 1}, ${failure.diagnostic}): ${retry ? "retrying" : "failed"}.`,
          );
        }
        if (!retry) throw failure;
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        if (stopped()) throw failure;
      }
    }
  }

  private fetchWithRetry(
    url: string,
    allowRedirect: (url: string) => boolean,
  ): Promise<HttpPage> {
    return this.requestWithRetry(
      () => this.fetchHttpPage(url, allowRedirect),
      "http",
    );
  }

  private async fetchHttpPage(
    url: string,
    allowRedirect: (url: string) => boolean,
    timeoutMs = 15_000,
  ): Promise<HttpPage> {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      return await this.fetchPublicPage(url, allowRedirect, signal);
    } catch (error) {
      throw signal.aborted ? signal.reason : error;
    }
  }

  private async fetchPublicPage(
    url: string,
    allowRedirect: (url: string) => boolean,
    signal: AbortSignal,
  ): Promise<HttpPage> {
    let current = url;
    for (let hop = 0; hop <= 3; hop++) {
      const response = await fetch(current, {
        headers: HTTP_HEADERS,
        redirect: "manual",
        signal,
      });
      if (response.ok) {
        const final = response.url || current;
        if (!publicHttpsLink(final) || !allowRedirect(final))
          throw new NewsFetchError("공식 게시판 주소를 확인할 수 없습니다.");
        return { body: await response.text(), url: final };
      }
      if (![301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        const host = URL.parse(response.url || current)?.hostname ?? "unknown";
        throw newsHttpError(
          response.status,
          `, host=${host}, redirected=${response.redirected || current !== url}`,
          isKakaoInspectionUrlString(response.url || current)
            ? "maintenance"
            : "resource",
        );
      }
      const location = response.headers.get("location");
      const next = location && publicHttpsLink(location, current);
      await response.body?.cancel().catch(() => undefined);
      if (!next || !allowRedirect(next.href))
        throw new NewsFetchError("공식 게시판 주소를 확인할 수 없습니다.");
      current = next.href;
    }
    throw new NewsFetchError("공식 게시판 주소를 확인할 수 없습니다.");
  }

  getCacheItems(
    source: NewsSource,
    items = this.store.get("items") || {},
  ): NewsItem[] {
    return this.cachedItems(source, items).map((item) => ({
      ...item,
      isNew: !this.wasRead(source, item.id),
    }));
  }

  private cachedItems(
    source: NewsSource,
    items = this.store.get("items") || {},
  ): NewsItem[] {
    return (items[boardKey(source)] || []).flatMap((item) => {
      const article = parseArticleLink(item.link, source.service);
      if (source.game === "POE2" && article?.kind !== "community") return [];
      if (article) {
        return [
          {
            ...item,
            id: article.id,
            publishedAt: item.publishedAt ?? parseNewsDate(item.date),
            isNew: undefined,
          },
        ];
      }
      return item.id.startsWith("kakao-maintenance-") &&
        source.service === "Kakao Games" &&
        isKakaoInspectionUrlString(item.link)
        ? [{ ...item, isNew: undefined }]
        : [];
    });
  }

  private migrateLegacyContents() {
    const contents = this.store.get("contents") || {};
    const items = this.store.get("items") || {};
    const matches = new Map<string, Map<string, string>>();
    for (const source of NEWS_REFRESH_SOURCES) {
      for (const item of items[boardKey(source)] || []) {
        const article = parseArticleLink(item.link, source.service);
        if (
          !article ||
          article.kind !== "forum" ||
          !article.id.endsWith(":" + item.id)
        )
          continue;
        const legacyId = article.id.split(":").at(-1)!;
        const identities = matches.get(legacyId) ?? new Map();
        identities.set(article.id, item.link);
        matches.set(legacyId, identities);
      }
    }
    let changed = false;
    const updated = { ...contents };
    for (const [legacyId, identities] of matches) {
      const [[id, link]] = identities;
      const item = contents[legacyId];
      if (!item) continue;
      if (identities.size === 1 && !contents[id])
        updated[id] = {
          ...item,
          id,
          content: prepareArticleHtml([parse(item.content)], link),
        };
      updated["legacy:" + legacyId] = item;
      delete updated[legacyId];
      changed = true;
    }
    if (changed) this.store.saveContents(updated);
  }

  private updateContent(id: string, content: string) {
    this.collectOldContents(this.store.get("items") || {}, {
      ...this.store.get("contents"),
      [id]: { id, content, lastUpdated: Date.now() },
    });
  }

  private collectOldContents(
    items: NewsServiceState["items"],
    contents?: Record<string, NewsContent>,
  ) {
    const all = contents ?? this.store.get("contents") ?? {};
    const cached = new Set(
      Object.values(items).flatMap((board) => board.map(({ id }) => id)),
    );
    const orphaned = Object.entries(all)
      .filter(
        ([id]) =>
          (id.startsWith("forum:") || id.startsWith("community:")) &&
          !cached.has(id),
      )
      .sort(([, a], [, b]) => b.lastUpdated - a.lastUpdated);
    const expired = orphaned.slice(RECENT_ARTICLE_COUNT);
    if (!contents && !expired.length) return;
    const kept = { ...all };
    for (const [id] of expired) delete kept[id];
    this.store.saveContents(kept);
  }

  getContentCacheSize(): number {
    return this.store.contentSize();
  }

  clearContentCache() {
    this.store.clearContents();
    // Readers already in flight may finish, but must not repopulate the cleared cache.
    this.details = new Map();
    this.communityArticles = new Map();
  }

  getContentFromCache(source: NewsSource, id: string): string | null {
    if (
      !source ||
      !isBoardCategory(source.category) ||
      !this.cachedItems(source).some((item) => item.id === id)
    )
      return null;
    return this.store.get("contents")?.[id]?.content || null;
  }

  private readCommunityArticle(
    id: string,
    url: string,
    service: NewsSource["service"],
  ) {
    const request = shareRequest(this.communityArticles, id, () =>
      this.community.article(url, service),
    );
    return request.finally(() => {
      if (this.communityArticles.get(id) === request)
        this.communityArticles.delete(id);
    });
  }

  async readArticlePublication(
    source: NewsSource,
    item: NewsItem,
  ): Promise<number | "missing" | undefined> {
    const article = parseArticleLink(item.link, source.service);
    if (article?.kind !== "community" || article.id !== item.id)
      return undefined;
    try {
      return (
        await this.readCommunityArticle(
          article.id,
          article.url.href,
          source.service,
        )
      ).publishedAt;
    } catch (error) {
      return error instanceof NewsNotFoundError ? "missing" : undefined;
    }
  }

  async fetchNewsContent(source: NewsSource, id: string): Promise<string> {
    if (!source || !isBoardCategory(source.category)) return CONTENT_FAILURE;
    const item = this.cachedItems(source).find((entry) => entry.id === id);
    if (!item) return CONTENT_FAILURE;
    const cached = this.store.get("contents")?.[id]?.content;
    const details = this.details;
    return shareRequest(details, id, async () => {
      try {
        const article = parseArticleLink(item.link, source.service);
        let content: string;
        if (!article) {
          // Maintenance notices have no permanent article URL. Only restore
          // the exact notice still served by the official inspection page.
          if (cached) return cached;
          if (
            source.service !== "Kakao Games" ||
            source.category === "events" ||
            !publicHttpsLink(item.link) ||
            !isKakaoInspectionUrlString(item.link)
          )
            return CONTENT_FAILURE;
          const { body, url } = await this.fetchWithRetry(
            item.link,
            isKakaoInspectionUrlString,
          );
          const info = extractKakaoMaintenanceInfoFromHtml(body, url);
          if (
            !info ||
            createKakaoMaintenanceNewsItem(info, source.category, []).id !== id
          )
            return CONTENT_FAILURE;
          content = formatKakaoMaintenanceContent(info);
        } else if (article.kind === "community") {
          const page = await this.readCommunityArticle(
            id,
            article.url.href,
            source.service,
          );
          content = prepareArticleHtml([parse(page.html)], page.url);
        } else {
          const { body, url } = await this.fetchWithRetry(
            article.url.href,
            (target) =>
              parseArticleLink(target, source.service)?.id === id ||
              (source.service === "Kakao Games" &&
                isKakaoInspectionUrlString(target)),
          );
          const maintenance =
            source.service === "Kakao Games"
              ? extractKakaoMaintenanceInfoFromHtml(body, url)
              : null;
          content = maintenance
            ? formatKakaoMaintenanceContent(maintenance)
            : prepareArticleHtml(forumArticleBody(body), url);
        }
        if (!content.trim()) return cached ?? CONTENT_FAILURE;
        if (details === this.details) this.updateContent(id, content);
        return content;
      } catch (error) {
        if (error instanceof NewsNotFoundError)
          return cached ?? "게시글을 찾을 수 없습니다.";
        return cached ?? CONTENT_FAILURE;
      }
    }).finally(() => details.delete(id));
  }
}

export const newsService = new NewsService();
