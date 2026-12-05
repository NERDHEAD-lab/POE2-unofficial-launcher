import Store from "electron-store";
import { parse } from "node-html-parser";

import { NEWS_REFRESH_LOG_TYPE } from "../../shared/debug-log-policy";
import { isKakaoInspectionUrlString } from "../../shared/kakao-url-policy";
import {
  MAX_NEWS_COUNT,
  NEWS_REFRESH_INTERVAL,
  GGG_BASE_URL,
  KAKAO_BASE_URL,
  NEWS_URL_MAP,
  NEWS_CACHE_STORE_NAME,
  NEWS_CACHE_DEFAULTS,
} from "../../shared/news-config";
import {
  NewsItem,
  NewsCategory,
  NewsServiceState,
  NewsContent,
  AppConfig,
  NewsSource,
  NewsDisplayReport,
  NewsViewSnapshot,
} from "../../shared/types";
import {
  createKakaoMaintenanceNewsItem,
  extractKakaoMaintenanceInfoFromHtml,
  formatKakaoMaintenanceContent,
} from "../kakao/maintenance-info";
import { Logger } from "../utils/logger";

type ForumNewsCategory = Extract<NewsCategory, "notice" | "patch-notes">;

type NewsSelection = {
  game: AppConfig["activeGame"];
  service: AppConfig["serviceChannel"];
};

type NewsRefreshContext = NewsSelection & {
  reason?: string;
  force?: boolean;
};

type NewsRefreshSource =
  | {
      kind: "forum";
      key: string;
      game: AppConfig["activeGame"];
      service: AppConfig["serviceChannel"];
      category: ForumNewsCategory;
    }
  | {
      kind: "dev";
      key: "dev-notice";
    };

type SourceRefreshResult = { changed: boolean } | { failure: Error };

type NewsRefreshBatch = {
  requests: Map<string, Promise<SourceRefreshResult>>;
  done: Promise<Set<string>>;
  manual: boolean;
};

class NewsFetchError extends Error {}

class NewsRefreshError extends AggregateError {
  constructor(
    failures: Error[],
    readonly changed: Set<string>,
  ) {
    super(failures, failures.map((failure) => failure.message).join("\n"));
  }
}

const DEV_NOTICE_KEY = "dev-notice";
const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const FORUM_REFRESH_CATEGORIES: ForumNewsCategory[] = ["notice", "patch-notes"];
const FORUM_REFRESH_COMBINATIONS: NewsSelection[] = [
  { game: "POE1", service: "GGG" },
  { game: "POE2", service: "GGG" },
  { game: "POE1", service: "Kakao Games" },
  { game: "POE2", service: "Kakao Games" },
];

const isForumNewsCategory = (
  category: NewsCategory,
): category is ForumNewsCategory => {
  return category === "notice" || category === "patch-notes";
};

export class NewsService {
  private store: Store<NewsServiceState>;
  private refreshTimer: NodeJS.Timeout | null = null;
  private onUpdated: (() => void) | null = null;
  private isActive = false;
  private generation = 0;
  private selectionRevision = 0;
  private viewRevision = 0;
  private selectedContext: NewsSelection | null = null;
  private baselineRead = new Set<string>();
  private baselineLegacy = new Set<string>();
  private explicitReads = new Set<string>();
  private refreshBatch: NewsRefreshBatch | null = null;
  private lastFailedAt = new Map<string, number>();
  private logger = new Logger({ type: "NEWS_SERVICE", typeColor: "#ce9178" });
  private refreshLogger = new Logger({
    type: NEWS_REFRESH_LOG_TYPE,
    typeColor: "#ce9178",
  });

  constructor() {
    this.store = new Store<NewsServiceState>({
      name: NEWS_CACHE_STORE_NAME,
      defaults: NEWS_CACHE_DEFAULTS,
    });
    this.captureReadBaseline();
  }

  init(onUpdated: () => void) {
    this.onUpdated = onUpdated;
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = setInterval(
      () => void this.refreshDue({ reason: "timer" }),
      NEWS_REFRESH_INTERVAL,
    );
  }

  stop() {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private captureReadBaseline() {
    this.baselineRead = new Set(this.store.get("readKeys") || []);
    this.baselineLegacy = new Set(this.store.get("lastReadIds") || []);
    this.explicitReads.clear();
  }

  private updateSelectedContext(context: NewsSelection): boolean {
    if (
      this.selectedContext?.game === context.game &&
      this.selectedContext.service === context.service
    )
      return false;
    this.selectedContext = { game: context.game, service: context.service };
    this.selectionRevision++;
    return true;
  }

  setSelectedContext(context: NewsSelection) {
    if (!this.updateSelectedContext(context)) return;
    this.emitUpdated();
    if (this.isActive) void this.refreshDue({ reason: "selection" });
  }

  setActive(isActive: boolean, context?: NewsRefreshContext) {
    const selectionChanged = context && this.updateSelectedContext(context);
    const changed = this.isActive !== isActive;
    if (isActive && changed) {
      this.generation++;
      this.captureReadBaseline();
    }
    this.isActive = isActive;
    if (changed || selectionChanged) this.emitUpdated();
    if (isActive && this.selectedContext) {
      void this.refreshDue({ reason: context?.reason ?? "resume" });
    }
  }

  getView(
    game: AppConfig["activeGame"],
    service: AppConfig["serviceChannel"],
  ): NewsViewSnapshot {
    return {
      game,
      service,
      generation: this.generation,
      selectionRevision: this.selectionRevision,
      revision: this.viewRevision,
      active:
        this.isActive &&
        this.selectedContext?.game === game &&
        this.selectedContext.service === service,
      notices: this.getCacheItems({ game, service, category: "notice" }),
      patchNotes: this.getCacheItems({
        game,
        service,
        category: "patch-notes",
      }),
    };
  }

  reportDisplayed(report: NewsDisplayReport): boolean {
    if (
      !this.isActive ||
      report.generation !== this.generation ||
      report.selectionRevision !== this.selectionRevision ||
      report.game !== this.selectedContext?.game ||
      report.service !== this.selectedContext.service ||
      !isForumNewsCategory(report.category) ||
      !Array.isArray(report.ids)
    )
      return false;
    const key = this.getForumKey(report.game, report.service, report.category);
    const valid = new Set(this.getCacheItems(key).map((item) => item.id));
    return this.persistReadKeys(
      report.ids
        .filter((id) => valid.has(id))
        .map((id) => this.readKey(key, id)),
    );
  }

  private readKey(sourceKey: string, id: string) {
    return JSON.stringify([sourceKey, id]);
  }

  private persistReadKeys(keys: string[]): boolean {
    if (!keys.length) return true;
    try {
      const previous = this.store.get("readKeys") || [];
      const next = [...new Set([...previous, ...keys])];
      // All currently cached identities, including pinned posts, survive pruning.
      const cached = new Set<string>();
      for (const [source, items] of Object.entries(
        this.store.get("items") || {},
      )) {
        for (const item of items) cached.add(this.readKey(source, item.id));
      }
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

  async refreshDue(context?: Partial<NewsRefreshContext>): Promise<boolean> {
    if (!this.isActive && !context?.force) return false;
    const dueSources = this.getRefreshSources(context).filter(
      (source) =>
        context?.force ||
        this.refreshBatch?.requests.has(source.key) ||
        this.isRefreshDue(source.key),
    );
    if (dueSources.length === 0) return false;
    const changed = await this.queueRefresh(
      dueSources,
      context?.reason ?? "timer",
    );
    return dueSources.some((source) => changed.has(source.key));
  }

  async refreshAllNews(): Promise<boolean> {
    const changed = await this.queueRefresh(
      this.getAllRefreshSources(),
      "manual",
      true,
    );
    return changed.size > 0;
  }

  private queueRefresh(
    sources: NewsRefreshSource[],
    reason: string,
    manual = false,
  ): Promise<Set<string>> {
    if (!this.refreshBatch) {
      const batch: NewsRefreshBatch = {
        requests: new Map(),
        done: Promise.resolve()
          .then(() => this.finishRefresh(batch))
          .catch((error: unknown) => {
            if (!(error instanceof NewsRefreshError)) throw error;
            this.refreshLogger.error(error.message);
            return error.changed;
          }),
        manual: false,
      };
      this.refreshBatch = batch;
    }
    const batch = this.refreshBatch;
    batch.manual ||= manual;

    const added = sources.filter((source) => !batch.requests.has(source.key));
    if (added.length) {
      this.logger.log(
        `News refresh (${reason}): ${added.map((source) => source.key).join(", ")}`,
      );
      for (const source of added) {
        batch.requests.set(source.key, this.refreshSource(source));
      }
    }
    return batch.done;
  }

  private async finishRefresh(batch: NewsRefreshBatch): Promise<Set<string>> {
    // Keep settled keys in the batch while any other source is still running.
    // A selection or manual refresh can add more sources during that wait.
    let entries: [string, Promise<SourceRefreshResult>][];
    let results: SourceRefreshResult[];
    do {
      entries = [...batch.requests];
      results = await Promise.all(entries.map(([, request]) => request));
    } while (entries.length !== batch.requests.size);
    this.refreshBatch = null;

    const changed = new Set<string>();
    const failures: Error[] = [];
    for (const [index, result] of results.entries()) {
      if ("failure" in result) {
        failures.push(result.failure);
      } else if (result.changed) {
        changed.add(entries[index][0]);
      }
    }

    if (batch.manual || failures.length < results.length) this.emitUpdated();
    if (failures.length) throw new NewsRefreshError(failures, changed);
    return changed;
  }

  private async refreshSource(
    source: NewsRefreshSource,
  ): Promise<SourceRefreshResult> {
    try {
      const changed =
        source.kind === "dev"
          ? await this.fetchDevNoticeList()
          : await this.fetchForumList(source);
      this.markRefreshed(source.key);
      this.lastFailedAt.delete(source.key);
      return { changed };
    } catch (error) {
      this.lastFailedAt.set(source.key, Date.now());
      const label =
        source.kind === "dev"
          ? "개발자 공지사항"
          : `${source.game} ${source.service === "Kakao Games" ? "카카오게임즈" : "GGG"} ${source.category === "notice" ? "공지사항" : "패치노트"}`;
      // Only include our own error messages, never response bodies or URL data.
      const reason =
        error instanceof NewsFetchError
          ? error.message
          : "게시판 데이터를 처리할 수 없습니다.";
      return { failure: new Error(`${label}: ${reason}`) };
    }
  }

  private async readList(source: NewsRefreshSource): Promise<NewsItem[]> {
    if (
      this.refreshBatch?.requests.has(source.key) ||
      this.isRefreshDue(source.key)
    ) {
      await this.queueRefresh([source], "read");
    }
    return this.getCacheItems(source.key);
  }

  private isRefreshDue(key: string): boolean {
    const lastAttempt = Math.max(
      this.getLastUpdatedAt(key) ?? -Infinity,
      this.lastFailedAt.get(key) ?? -Infinity,
    );
    return Date.now() - lastAttempt >= NEWS_REFRESH_INTERVAL;
  }

  private getRefreshSources(
    context?: Partial<NewsRefreshContext>,
  ): NewsRefreshSource[] {
    const game = context?.game ?? this.selectedContext?.game;
    const service = context?.service ?? this.selectedContext?.service;
    const sources: NewsRefreshSource[] = [{ kind: "dev", key: DEV_NOTICE_KEY }];

    if (!game || !service) {
      return sources;
    }

    for (const category of FORUM_REFRESH_CATEGORIES) {
      sources.push({
        kind: "forum",
        key: this.getForumKey(game, service, category),
        game,
        service,
        category,
      });
    }

    return sources;
  }

  private getAllRefreshSources(): NewsRefreshSource[] {
    const sources: NewsRefreshSource[] = [{ kind: "dev", key: DEV_NOTICE_KEY }];

    for (const { game, service } of FORUM_REFRESH_COMBINATIONS) {
      for (const category of FORUM_REFRESH_CATEGORIES) {
        sources.push({
          kind: "forum",
          key: this.getForumKey(game, service, category),
          game,
          service,
          category,
        });
      }
    }

    return sources;
  }

  private getForumKey(
    game: AppConfig["activeGame"],
    service: AppConfig["serviceChannel"],
    category: ForumNewsCategory,
  ) {
    return `${service}-${game}-${category}`;
  }

  private markRefreshed(key: string) {
    const lastUpdatedAt = this.store.get("lastUpdatedAt") || {};
    lastUpdatedAt[key] = Date.now();
    this.store.set("lastUpdatedAt", lastUpdatedAt);
  }

  getLastUpdatedAt(
    keyOrConfig:
      | string
      | {
          game: AppConfig["activeGame"];
          service: AppConfig["serviceChannel"];
          category: NewsCategory;
        },
  ): number | null {
    const key =
      typeof keyOrConfig === "string"
        ? keyOrConfig
        : this.getNewsKey(
            keyOrConfig.game,
            keyOrConfig.service,
            keyOrConfig.category,
          );
    return this.store.get("lastUpdatedAt")?.[key] ?? null;
  }

  private getNewsKey(
    game: AppConfig["activeGame"],
    service: AppConfig["serviceChannel"],
    category: NewsCategory,
  ) {
    if (category === "dev-notice") {
      return DEV_NOTICE_KEY;
    }

    return `${service}-${game}-${category}`;
  }

  private emitUpdated() {
    this.viewRevision++;
    this.onUpdated?.();
  }

  private async fetchWithRetry(
    url: string,
    options: RequestInit,
    sourceKey?: string,
  ): Promise<{ body: string; url: string }> {
    const maxAttempts = 3;
    for (let attempt = 1; ; attempt++) {
      const signal = AbortSignal.timeout(15000);
      const result = await fetch(url, { ...options, signal })
        .then(async (response) =>
          response.ok
            ? { body: await response.text(), url: response.url }
            : response,
        )
        .catch((error: unknown) => {
          const timedOut =
            signal.aborted ||
            (error instanceof Error && error.name === "TimeoutError");
          return new NewsFetchError(
            timedOut
              ? "요청 시간이 초과되었습니다."
              : "네트워크 연결에 실패했습니다.",
          );
        });
      if (result instanceof NewsFetchError) {
        if (attempt === maxAttempts) throw result;
      } else if ("ok" in result) {
        const { status } = result;
        await result.body?.cancel().catch(() => undefined);
        if (!RETRYABLE_HTTP_STATUSES.has(status) || attempt === maxAttempts) {
          if (sourceKey && result.url && URL.canParse(result.url)) {
            this.logger.warn(
              `News board HTTP failure (${sourceKey}, HTTP ${status}, host=${new URL(result.url).hostname}, redirected=${result.redirected}).`,
            );
          }
          const reason =
            status === 403 ? "접근이 거부되었습니다" : "요청이 실패했습니다";
          throw new NewsFetchError(`${reason} (HTTP ${status})`);
        }
      } else {
        return result;
      }

      this.logger.warn(
        `Retrying news request (${attempt}/${maxAttempts - 1}).`,
      );
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }

  async fetchNewsList(
    game: AppConfig["activeGame"],
    service: AppConfig["serviceChannel"],
    category: NewsCategory,
  ): Promise<NewsItem[]> {
    if (category === "dev-notice") {
      return this.fetchDevNotices();
    }

    if (!isForumNewsCategory(category)) {
      return [];
    }

    const key = this.getForumKey(game, service, category);
    if (!NEWS_URL_MAP[key]) return [];
    return this.readList({ kind: "forum", key, game, service, category });
  }

  private async fetchForumList({
    game,
    service,
    category,
    key,
  }: Extract<NewsRefreshSource, { kind: "forum" }>): Promise<boolean> {
    const url = NEWS_URL_MAP[key];
    this.logger.log(`Fetching ${category} for ${service}-${game}...`);

    const { body: html, url: responseUrl } = await this.fetchWithRetry(
      url,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      },
      key,
    );

    const root = parse(html);
    const finalUrl = responseUrl || url;
    const lastReadIds = this.store.get("lastReadIds");
    const maintenanceInfo =
      service === "Kakao Games" || isKakaoInspectionUrlString(finalUrl)
        ? extractKakaoMaintenanceInfoFromHtml(html, finalUrl)
        : null;

    if (maintenanceInfo) {
      const items = [
        createKakaoMaintenanceNewsItem(maintenanceInfo, category, lastReadIds),
      ];
      this.updateCache(
        items[0].id,
        formatKakaoMaintenanceContent(maintenanceInfo),
      );

      items.forEach((item) => {
        item.isNew = undefined;
      });
      const cachedItems = this.store.get("items")[key] || [];
      const isChanged = JSON.stringify(cachedItems) !== JSON.stringify(items);

      if (isChanged) {
        const allItems = this.store.get("items");
        allItems[key] = items;
        this.store.set("items", allItems);

        this.logger.log(`Maintenance notice updated for ${key}.`);
        this.garbageCollect();
      }

      return isChanged;
    }

    const table =
      root.getElementById("view_forum_table") ||
      root.querySelector(".forumTable");
    if (!table) {
      throw new NewsFetchError("게시판 목록을 찾을 수 없습니다.");
    }

    const rows = table.querySelectorAll("tr");
    const items: NewsItem[] = [];

    for (const row of rows) {
      if (items.length >= MAX_NEWS_COUNT) break;

      const titleAnchor = row.querySelector(".title a");
      const dateElement = row.querySelector(".post_date");

      if (titleAnchor) {
        const title = titleAnchor.text.trim();
        const link = titleAnchor.getAttribute("href") || "";

        let date = dateElement ? dateElement.innerText.trim() : "";
        date = date.replace(/^,\s*/, "");

        const fullLink = link.startsWith("http")
          ? link
          : (service === "GGG" ? GGG_BASE_URL : KAKAO_BASE_URL) + link;

        const idMatch = link.match(/view-thread\/(\d+)/);
        const id = idMatch ? idMatch[1] : link;

        // Detect Sticky flag
        const isSticky = !!row.querySelector("td.flags.first div.flag.sticky");

        items.push({
          id,
          title,
          link: fullLink,
          date,
          type: category,
          isNew: undefined,
          isSticky,
        });
      }
    }

    // Check if data has changed compared to cache
    const cachedItems = this.store.get("items")[key] || [];
    const isChanged = JSON.stringify(cachedItems) !== JSON.stringify(items);

    if (isChanged) {
      const allItems = this.store.get("items");
      allItems[key] = items;
      this.store.set("items", allItems);

      this.logger.log(`News updated for ${key}. (New items detected)`);

      // Run garbage collection to clean up orphaned contents
      this.garbageCollect();
    }

    this.logger.log(`Successfully fetched ${category} for ${service}-${game}.`);
    return isChanged;
  }

  async fetchDevNotices(): Promise<NewsItem[]> {
    return this.readList({ kind: "dev", key: DEV_NOTICE_KEY });
  }

  private async fetchDevNoticeList(): Promise<boolean> {
    const url = NEWS_URL_MAP[DEV_NOTICE_KEY];
    this.logger.log("Fetching developer notices...");

    const { body } = await this.fetchWithRetry(
      url,
      { headers: { "Cache-Control": "no-cache" } },
      DEV_NOTICE_KEY,
    );
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      throw new NewsFetchError("개발자 공지 응답 형식을 읽을 수 없습니다.");
    }

    if (!Array.isArray(data)) {
      throw new NewsFetchError("개발자 공지 응답 형식을 읽을 수 없습니다.");
    }

    const items: NewsItem[] = data.map(
      (file: {
        title?: string;
        url?: string;
        date?: string;
        priority?: boolean;
      }) => {
        const title = file.title || "Untitled";
        const link = file.url || "";
        // Use link or title as ID
        const id = link || `dev-notice-${title}`;

        return {
          id,
          title,
          link,
          date: file.date || new Date().toISOString().split("T")[0],
          type: "dev-notice" as NewsCategory,
          isNew: false,
          isSticky: !!file.priority,
        };
      },
    );

    // Sort: Priority (Sticky) first, then by date descending
    const sortedItems = items
      .sort((a, b) => {
        if (a.isSticky && !b.isSticky) return -1;
        if (!a.isSticky && b.isSticky) return 1;
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      })
      .slice(0, MAX_NEWS_COUNT);

    const cachedItems = this.getCacheItems(DEV_NOTICE_KEY);
    const isChanged =
      JSON.stringify(cachedItems) !== JSON.stringify(sortedItems);
    const allItems = this.store.get("items");
    allItems[DEV_NOTICE_KEY] = sortedItems;
    this.store.set("items", allItems);

    if (isChanged) {
      this.logger.log(
        `Successfully fetched ${sortedItems.length} developer notices.`,
      );
    }

    return isChanged;
  }

  private updateCache(id: string, cleanHtml: string) {
    const contents = this.store.get("contents");
    const isChanged = contents[id]?.content !== cleanHtml;

    contents[id] = {
      id,
      content: cleanHtml,
      lastUpdated: Date.now(),
    };
    this.store.set("contents", contents);

    if (isChanged) {
      this.logger.log(`Content updated for post ${id}.`);
    }
  }

  async fetchNewsContent(id: string, link: string): Promise<string> {
    this.logger.log(`Fetching content for post ${id}...`);
    try {
      const { body: html, url: responseUrl } = await this.fetchWithRetry(link, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      });

      const maintenanceInfo = extractKakaoMaintenanceInfoFromHtml(
        html,
        responseUrl || link,
      );

      if (maintenanceInfo) {
        const cleanHtml = formatKakaoMaintenanceContent(maintenanceInfo);
        this.updateCache(id, cleanHtml);
        return cleanHtml;
      }

      const isMarkdown =
        link.toLowerCase().endsWith(".md") ||
        id.startsWith("dev-notice-") ||
        !link.includes("forum/view-thread");

      if (isMarkdown) {
        // For Markdown files, we return the raw content without HTML parsing
        this.logger.log(`Detected Markdown content for ${id}. Processing...`);

        let processedContent = html.trim();

        // Path transformation for relative images (Issue fix)
        // Extract base directory from the link (e.g., https://.../notice/file.md -> https://.../notice/)
        const baseUrl = link.substring(0, link.lastIndexOf("/") + 1);

        // 1. Transform Markdown image syntax: ![alt](relative-path)
        processedContent = processedContent.replace(
          /(!\[.*?\]\()((?!(?:http|https|data):).*?)(\))/g,
          (_, prefix, path, suffix) => {
            const absolutePath = path.startsWith("/")
              ? new URL(path, new URL(link).origin).toString()
              : baseUrl + path;
            this.logger
              .silent()
              .log(`Transforming image path: ${path} -> ${absolutePath}`);
            return `${prefix}${absolutePath}${suffix}`;
          },
        );

        // 2. Transform HTML img tags: <img src="relative-path">
        processedContent = processedContent.replace(
          /(<img\s+[^>]*src=["'])((?!(?:http|https|data):).*?)(["'][^>]*>)/gi,
          (_, prefix, path, suffix) => {
            const absolutePath = path.startsWith("/")
              ? new URL(path, new URL(link).origin).toString()
              : baseUrl + path;
            this.logger
              .silent()
              .log(`Transforming img tag src: ${path} -> ${absolutePath}`);
            return `${prefix}${absolutePath}${suffix}`;
          },
        );

        const lines = processedContent.split("\n");

        // If first line is a title (# ), remove it to avoid redundancy with the modal title
        if (lines[0] && lines[0].startsWith("# ")) {
          this.logger.log(`Stripping redundant H1 title from ${id}`);
          processedContent = lines.slice(1).join("\n").trim();
        }

        this.updateCache(id, processedContent);
        return processedContent;
      }

      const root = parse(html);

      const content =
        root.querySelector(".forumPost .content") ||
        root.querySelector(".newsPost .content") ||
        root.querySelector(".content-container .content");

      let cleanHtml = "";

      if (!content) {
        // 대체제 (.lbox-container 조각들) 확인 및 병합 시도
        const lboxContainers = root.querySelectorAll(".lbox-container");
        if (lboxContainers.length > 0) {
          this.logger.log(
            `[NewsService] Basic content selector missed for post ${id}. ` +
              `Falling back to merging ${lboxContainers.length} .lbox-container elements.`,
          );

          const unwantedSelectors = [
            ".post_author_info",
            ".report_button",
            ".content-footer",
            ".social-buttons",
            "script",
            "style",
          ];

          lboxContainers.forEach((container) => {
            unwantedSelectors.forEach((sel) => {
              container.querySelectorAll(sel).forEach((el) => el.remove());
            });
          });

          cleanHtml = lboxContainers
            .map((container) => container.innerHTML.trim())
            .join("\n");
        } else {
          // 대체제도 없는 최종적인 구조 붕괴 상황에만 예외 발생
          throw new Error(
            `게시글 본문(content) 및 대체 컨테이너(lbox-container)를 모두 찾을 수 없습니다. (HTML 구조 붕괴 또는 글 삭제)\n` +
              `Target URL: ${link}\n` +
              `Tested Selectors: .forumPost .content, .newsPost .content, .content-container .content, .lbox-container`,
          );
        }
      } else {
        // Remove unnecessary elements (author info, buttons, etc.)
        const unwantedSelectors = [
          ".post_author_info",
          ".report_button",
          ".content-footer",
          ".social-buttons",
          "script",
          "style",
        ];
        unwantedSelectors.forEach((sel) => {
          content.querySelectorAll(sel).forEach((el) => el.remove());
        });
        cleanHtml = content.innerHTML.trim();
      }

      this.updateCache(id, cleanHtml);
      this.logger.log(`Successfully fetched content for post ${id}.`);

      return cleanHtml;
    } catch (error) {
      this.logger.error(`Failed to fetch news content for ${id}:`, error);
      return (
        this.store.get("contents")[id]?.content ||
        "오프라인 상태이거나 내용을 불러오는 데 실패했습니다."
      );
    }
  }

  getContentFromCache(id: string): string | null {
    return this.store.get("contents")[id]?.content || null;
  }

  markAsRead(id: string, source?: NewsSource): void {
    this.markMultipleAsRead([id], source);
  }

  markMultipleAsRead(ids: string[], source?: NewsSource): void {
    // Legacy unscoped history remains readable. New forum writes require a source
    // so identical thread IDs on other boards cannot be consumed together.
    if (!source) return;
    const sources = [
      this.getForumKey(source.game, source.service, source.category),
    ];
    const keys: string[] = [];
    for (const key of sources) {
      const valid = new Set(this.getCacheItems(key).map((item) => item.id));
      for (const id of ids) if (valid.has(id)) keys.push(this.readKey(key, id));
    }
    this.persistReadKeys(keys);
    keys.forEach((key) => this.explicitReads.add(key));
    if (keys.length) this.emitUpdated();
  }

  getCacheItems(
    keyOrConfig:
      | string
      | {
          game: AppConfig["activeGame"];
          service: AppConfig["serviceChannel"];
          category: NewsCategory;
        },
  ): NewsItem[] {
    const key =
      typeof keyOrConfig === "string"
        ? keyOrConfig
        : this.getNewsKey(
            keyOrConfig.game,
            keyOrConfig.service,
            keyOrConfig.category,
          );
    return (this.store.get("items")[key] || []).map((item) => ({
      ...item,
      isNew:
        key !== DEV_NOTICE_KEY &&
        !this.baselineLegacy.has(item.id) &&
        !this.baselineRead.has(this.readKey(key, item.id)) &&
        !this.explicitReads.has(this.readKey(key, item.id)),
    }));
  }

  private garbageCollect() {
    try {
      const itemsMap = this.store.get("items") || {};
      const activeIds = new Set<string>();

      Object.values(itemsMap).forEach((items) => {
        if (Array.isArray(items)) {
          items.forEach((item: NewsItem) => activeIds.add(item.id));
        }
      });

      const contentsMap = this.store.get("contents") || {};
      const nextContents: Record<string, NewsContent> = {};
      let removedCount = 0;

      Object.keys(contentsMap).forEach((id) => {
        if (activeIds.has(id)) {
          nextContents[id] = contentsMap[id];
        } else {
          removedCount++;
        }
      });

      if (removedCount > 0) {
        this.store.set("contents", nextContents);
        this.logger.log(
          `Garbage collection finished. Removed ${removedCount} orphaned contents.`,
        );
      }
    } catch (e) {
      this.logger.error("Failed to run news garbage collection:", e);
    }
  }
}

export const newsService = new NewsService();
