import { powerMonitor } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NEWS_REFRESH_INTERVAL } from "../../shared/news-config";
import { normalizeNewsKeywordPreferences } from "../../shared/news-keywords";
import { newsHttpError } from "../services/news/news-request";
import { NewsScheduleService } from "../services/NewsScheduleService";
import { NewsService } from "../services/NewsService";
import { ScheduledTasksService } from "../services/ScheduledTasksService";

import type { NewsKeywordPreferences } from "../../shared/news-keywords";
import type { NewsLoadMoreRequest, NewsSource } from "../../shared/types";
import type { CommunityReader } from "../services/news/community-reader";

const fixture = vi.hoisted(() => ({
  disk: new Map<string, Record<string, unknown>>(),
  show: vi.fn<(value: { title: string; body: string }) => void>(),
  failNotification: false,
}));

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    powerMonitor: new EventEmitter(),
    Notification: class extends EventEmitter {
      constructor(private readonly options: { title: string; body: string }) {
        super();
      }
      static isSupported() {
        return true;
      }
      show() {
        fixture.show(this.options);
        this.emit(fixture.failNotification ? "failed" : "show");
      }
      close() {
        this.emit("close");
      }
    },
  };
});

vi.mock("electron-store", () => ({
  default: class {
    constructor(
      private readonly options: {
        name: string;
        defaults: Record<string, unknown>;
      },
    ) {
      if (!fixture.disk.has(options.name))
        fixture.disk.set(options.name, structuredClone(options.defaults));
    }
    get store() {
      return structuredClone(fixture.disk.get(this.options.name));
    }
    get(key: string) {
      return structuredClone(fixture.disk.get(this.options.name)?.[key]);
    }
    set(key: string, value: unknown) {
      fixture.disk.get(this.options.name)![key] = structuredClone(value);
    }
  },
}));

const globalPoe1 = { game: "POE1", service: "GGG" } as const;
const koreanPoe1 = { game: "POE1", service: "Kakao Games" } as const;
const patch = { ...globalPoe1, category: "patch-notes" } as const;
const newsRoute = "/forum/view-forum/news";
const patchRoute = "/forum/view-forum/patch-notes";

type Thread = { id: number; title: string; date: number; pinned?: boolean };
function forum(items: Thread[] = [], next?: string): Response {
  const html = items
    .map(
      ({ id, title, date, pinned }) =>
        '<tr><td class="title"><a href="/forum/view-thread/' +
        id +
        '">' +
        title +
        "</a></td>" +
        (pinned ? '<td><div class="flag sticky"></div></td>' : "") +
        '<td class="post_date">, ' +
        new Date(date).toISOString() +
        "</td></tr>",
    )
    .join("");
  return new Response(
    '<table id="view_forum_table">' +
      html +
      "</table>" +
      (next
        ? '<div class="pagination"><a href="' + next + '">Next</a></div>'
        : ""),
  );
}
const archive = () =>
  new Response(
    '<div class="newsListItem"><h2 class="title"><a href="/forum/view-thread/989">Common news</a></h2><div class="date">2026-12-10</div></div>',
  );
const thread = (
  id: number,
  title: string,
  date = Date.now(),
  pinned = false,
): Thread => ({ id, title, date, pinned });

describe("scheduled news and Windows keyword notifications", () => {
  let news: NewsService;
  let tasks: ScheduledTasksService;
  let scheduledNews: NewsScheduleService;
  let settings: {
    game: NewsSource["game"];
    service: NewsSource["service"];
    preferences: NewsKeywordPreferences;
  };
  let fetchBoard: ReturnType<typeof vi.fn<typeof fetch>>;
  let headlines: Thread[];

  const resetSchedule = () => {
    tasks = new ScheduledTasksService();
    scheduledNews = new NewsScheduleService(
      {
        getConfig: () => ({
          activeGame: settings.game,
          serviceChannel: settings.service,
          newsKeywordPreferences: settings.preferences,
        }),
      },
      tasks,
      news,
    );
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T08:00:00Z"));
    fixture.disk.clear();
    fixture.show.mockClear();
    fixture.failNotification = false;
    headlines = [];
    settings = {
      ...globalPoe1,
      preferences: normalizeNewsKeywordPreferences({
        keywords: ["drops", "Twitch"],
        notify: true,
      }),
    };
    news = new NewsService();
    news.init(vi.fn());
    resetSchedule();
    fetchBoard = vi.fn(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      return forum(path === newsRoute ? headlines : []);
    });
    vi.stubGlobal("fetch", fetchBoard);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    scheduledNews.stop();
    tasks.stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const start = async () => {
    tasks.init();
    scheduledNews.init();
    await vi.advanceTimersByTimeAsync(0);
    await news.refreshDue();
  };
  const tick = () => vi.advanceTimersByTimeAsync(NEWS_REFRESH_INTERVAL);
  const selection = () => news.getView(settings.game, settings.service);
  const extend = async (target: number) => {
    const view = selection();
    const request: NewsLoadMoreRequest = {
      ...patch,
      generation: view.generation,
      selectionRevision: view.selectionRevision,
      boardRevision: view.boards["patch-notes"].revision,
      target,
    };
    expect(await news.loadMore(request)).toBe(true);
  };

  it("polls only the active selection and catches one overdue refresh after suspend without creating a read activation", async () => {
    await start();
    const initialView = selection();
    expect(initialView.active).toBe(false);
    expect(fetchBoard).toHaveBeenCalledTimes(3);
    const initial = Date.now();
    fetchBoard.mockClear();

    vi.setSystemTime(initial + NEWS_REFRESH_INTERVAL - 1000);
    powerMonitor.emit("resume");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBoard).not.toHaveBeenCalled();

    vi.setSystemTime(initial + NEWS_REFRESH_INTERVAL * 4);
    powerMonitor.emit("resume");
    powerMonitor.emit("resume");
    await vi.advanceTimersByTimeAsync(0);
    expect(
      fetchBoard.mock.calls
        .map(([url]) => new URL(String(url)).pathname)
        .sort(),
    ).toEqual([newsRoute, patchRoute, "/news/archive"].sort());
    expect(selection()).toMatchObject({
      active: false,
      generation: initialView.generation,
    });
    fetchBoard.mockClear();
    scheduledNews.stop();
    tasks.stop();
    powerMonitor.emit("resume");
    await tick();
    expect(fetchBoard).not.toHaveBeenCalled();
  });

  it("stays idle in the tray when disabled or empty and takes a fresh silent baseline immediately on enable", async () => {
    settings.preferences.notify = false;
    await start();
    expect(fetchBoard).not.toHaveBeenCalled();
    news.setActive(true, globalPoe1);
    await news.refreshDue();
    news.setActive(false);
    fetchBoard.mockClear();
    settings.preferences = normalizeNewsKeywordPreferences({
      keywords: [],
      highlightMode: "both",
      notify: true,
    });
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchBoard).not.toHaveBeenCalled();

    headlines = [thread(201, "Twitch Drops before enabling", Date.now() - 500)];
    settings.preferences.keywords = ["drops"];
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBoard).toHaveBeenCalledTimes(3);
    expect(fixture.show).not.toHaveBeenCalled();
    headlines = [
      thread(202, "Twitch Drops after enabling", Date.now() + 500),
      ...headlines,
    ];
    await tick();
    expect(fixture.show).toHaveBeenCalledOnce();
    expect(fixture.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: expect.stringContaining("after enabling"),
      }),
    );
  });

  it("keeps each selection's original due time and keyword baseline on warm round trips", async () => {
    headlines = [thread(101, "Twitch Drops already seen")];
    await start();
    const swap = async (next: typeof globalPoe1 | typeof koreanPoe1) => {
      Object.assign(settings, next);
      scheduledNews.settingsChanged();
      await vi.advanceTimersByTimeAsync(0);
    };
    await vi.advanceTimersByTimeAsync(5000);
    await swap(koreanPoe1);
    fetchBoard.mockClear();
    headlines.unshift(thread(102, "Twitch Drops since last check"));
    await swap(globalPoe1);
    await swap(koreanPoe1);
    await swap(globalPoe1);
    await vi.advanceTimersByTimeAsync(NEWS_REFRESH_INTERVAL - 5001);
    expect(fetchBoard).not.toHaveBeenCalled();
    expect(fixture.show).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fixture.show).toHaveBeenCalledOnce();
    expect(fixture.show.mock.calls[0][0].body).toContain("since last check");
    await tick();
    expect(fixture.show).toHaveBeenCalledOnce();
  });

  it("reuses the game's baseline when a temporary keyword is removed while away", async () => {
    const list = vi.fn<CommunityReader["list"]>(async (url) => ({
      url,
      rows: [],
      next: null,
    }));
    news = new NewsService({ list, article: vi.fn() });
    resetSchedule();
    await start();
    settings.game = "POE2";
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(201);
    expect(list).toHaveBeenCalled();
    settings.preferences.keywords.push("temporary");
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(0);
    settings.preferences.keywords.pop();
    scheduledNews.settingsChanged();
    list.mockClear();
    fetchBoard.mockClear();
    settings.game = "POE1";
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBoard).not.toHaveBeenCalled();
    settings.game = "POE2";
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(200);
    expect(list).not.toHaveBeenCalled();
  });

  it("skips a brief POE2 visit, shares its running poll on return and lets a new service prime immediately", async () => {
    const delayed = Promise.withResolvers<void>();
    const list = vi.fn<CommunityReader["list"]>(async (url) => {
      await delayed.promise;
      return { url, rows: [], next: null };
    });
    news = new NewsService({ list, article: vi.fn() });
    resetSchedule();
    await start();
    news.setActive(true, globalPoe1);
    const select = (
      game: "POE1" | "POE2",
      service: "GGG" | "Kakao Games" = "GGG",
    ) => {
      Object.assign(settings, { game, service });
      scheduledNews.settingsChanged();
    };
    select("POE2");
    await vi.advanceTimersByTimeAsync(199);
    select("POE1");
    await vi.advanceTimersByTimeAsync(10);
    expect(list).not.toHaveBeenCalled();
    select("POE2");
    await vi.advanceTimersByTimeAsync(201);
    expect(list).toHaveBeenCalledTimes(2);
    fetchBoard.mockClear();
    select("POE1", "Kakao Games");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBoard).toHaveBeenCalled();
    select("POE2");
    await vi.advanceTimersByTimeAsync(210);
    delayed.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(list).toHaveBeenCalledTimes(2);
    expect(fixture.show).not.toHaveBeenCalled();
  });

  it("starts manual refresh during the grace period and uses it as the first silent poll", async () => {
    const list = vi.fn<CommunityReader["list"]>(async (url) => ({
      url,
      rows: [],
      next: null,
    }));
    news = new NewsService({ list, article: vi.fn() });
    resetSchedule();
    await start();
    settings.game = "POE2";
    scheduledNews.settingsChanged();
    const manual = news.refreshAllNews();
    expect(list).toHaveBeenCalled();
    await manual;
    list.mockClear();
    await vi.advanceTimersByTimeAsync(210);
    expect(list).not.toHaveBeenCalled();
    expect(fixture.show).not.toHaveBeenCalled();
  });

  it("accepts an immediate page request on a warm POE2 visit with only the disk cache", async () => {
    const list = vi.fn<CommunityReader["list"]>(async (url) => ({
      url,
      rows: [],
      next: null,
    }));
    settings.preferences.notify = false;
    const saved = fixture.disk.get("news-cache")!;
    saved.items = {
      "GGG-POE2-patch-notes": [
        {
          id: "forum:ggg:9222",
          title: "old",
          link: "https://www.pathofexile.com/forum/view-thread/9222",
          date: "today",
          type: "patch-notes",
        },
      ],
    };
    saved.lastUpdatedAt = Object.fromEntries(
      ["notice", "patch-notes", "events"].map((board) => [
        "GGG-POE2-" + board,
        Date.now(),
      ]),
    );
    news = new NewsService({ list, article: vi.fn() });
    resetSchedule();
    await start();
    news.setActive(true, globalPoe1);
    await news.refreshDue();
    settings.game = "POE2";
    scheduledNews.settingsChanged();
    const view = selection();
    expect(
      await news.loadMore({
        ...patch,
        game: "POE2",
        generation: view.generation,
        selectionRevision: view.selectionRevision,
        boardRevision: view.boards["patch-notes"].revision,
        target: 15,
      }),
    ).toBe(true);
    expect(list).toHaveBeenCalledOnce();
  });

  it("does not carry a cancelled first poll onto a warm selection", async () => {
    await start();
    fetchBoard.mockClear();
    Object.assign(settings, koreanPoe1);
    scheduledNews.settingsChanged();
    Object.assign(settings, globalPoe1);
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBoard).not.toHaveBeenCalled();
    Object.assign(settings, koreanPoe1);
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBoard).toHaveBeenCalled();
    expect(fixture.show).not.toHaveBeenCalled();
  });

  it("alerts once for a new official identity shared by two boards and retries an explicit Windows failure", async () => {
    const timestamp = Date.now();
    headlines = [thread(301, "Twitch Drops previous", timestamp)];
    await start();
    expect(fixture.show).not.toHaveBeenCalled();
    headlines = [
      thread(302, "Twitch Drops new same timestamp", timestamp),
      ...headlines,
    ];
    fixture.failNotification = true;
    await tick();
    expect(fixture.show).toHaveBeenCalledOnce();
    const content = fixture.show.mock.calls[0][0];
    expect(content.body).toBe(
      "Twitch Drops new same timestamp\n일치한 키워드 · drops, Twitch",
    );
    fixture.failNotification = false;
    await tick();
    expect(fixture.show).toHaveBeenCalledTimes(2);
    await tick();
    expect(fixture.show).toHaveBeenCalledTimes(2);
  });

  it("stops polling a missing original but checks a new post with the same title", async () => {
    settings.game = "POE2";
    settings.service = "Kakao Games";
    const cards: { category: string; title: string; link: string }[] = [];
    const card = (id: number) => ({
      category: "event",
      title: "Twitch Drops",
      link: `https://poe2.kakaogames.com/community/post/${id}`,
    });
    const article = vi.fn<CommunityReader["article"]>(async (url) => {
      if (url.endsWith("/4511")) throw newsHttpError(404);
      return { url, html: "<p>Reposted</p>", publishedAt: Date.now() };
    });
    news = new NewsService({
      list: async (url) => ({ url, rows: [], next: null }),
      article,
    });
    news.init(vi.fn());
    resetSchedule();
    fetchBoard.mockImplementation(async (url) =>
      String(url).endsWith("poe2EaLandingPage")
        ? Response.json({ news: cards })
        : forum(),
    );
    await start();
    cards.push(card(4511));
    await tick();
    await tick();
    expect(article).toHaveBeenCalledOnce();
    expect(fixture.show).not.toHaveBeenCalled();

    cards.push(card(4693));
    await tick();
    expect(article.mock.calls.map(([url]) => url)).toEqual([
      card(4511).link,
      card(4693).link,
    ]);
    expect(fixture.show).toHaveBeenCalledOnce();
  });

  it("checks only new matching home cards against the official original and retries missing publication metadata", async () => {
    const startTime = Date.now();
    settings.game = "POE2";
    settings.service = "Kakao Games";
    const card = (id: number, title: string, forumLink = false) => ({
      category: "event",
      title,
      link:
        (forumLink
          ? "https://poe.kakaogames.com/forum/view-thread/"
          : "https://poe2.kakaogames.com/kr/community/post/") + id,
      startDttm: new Date(startTime + NEWS_REFRESH_INTERVAL * 12).toISOString(),
    });
    let cards = [card(500, "Twitch Drops already shown at startup")];
    let duplicate = false;
    let publicationReady = false;
    const list = vi.fn<CommunityReader["list"]>(async (url) => ({
      url,
      next: null,
      rows:
        duplicate && url.includes("announcement")
          ? [
              {
                href: "/kr/community/post/1318",
                title: "Twitch Drops also in official news",
                date: new Intl.DateTimeFormat("ko-KR", {
                  dateStyle: "long",
                  timeStyle: "medium",
                }).format(startTime + 5000),
                pinned: false,
              },
            ]
          : [],
    }));
    const article = vi.fn<CommunityReader["article"]>(async (url) => ({
      url,
      html: "<p>Original</p>",
      publishedAt: url.endsWith("/501")
        ? startTime - NEWS_REFRESH_INTERVAL
        : publicationReady
          ? startTime + 1000
          : undefined,
    }));
    news = new NewsService({ list, article });
    news.init(vi.fn());
    resetSchedule();
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("poe2EaLandingPage"))
        return Response.json({ news: cards });

      return forum();
    });
    await start();
    expect(article).not.toHaveBeenCalled();
    expect(fixture.show).not.toHaveBeenCalled();

    duplicate = true;
    cards = [
      card(501, "Twitch Drops republished old card"),
      card(1389, "Drops home-only original, pending date"),
      card(1318, "Twitch Drops also in official news"),
      card(3999106, "Drops original on the Korean forum", true),
      card(502, "Unmatched home story"),
    ];
    await tick();
    expect(article.mock.calls.map(([url]) => url.split("/").at(-1))).toEqual([
      "501",
      "1389",
    ]);
    expect(
      fixture.show.mock.calls
        .map(([notice]) => notice.body.split("\n")[0])
        .sort(),
    ).toEqual(["Twitch Drops also in official news"]);

    expect(
      fetchBoard.mock.calls.some(([url]) => String(url).includes("/forum/")),
    ).toBe(false);
    publicationReady = true;
    await tick();
    expect(article.mock.calls.map(([url]) => url.split("/").at(-1))).toEqual([
      "501",
      "1389",
      "1389",
    ]);
    expect(fixture.show).toHaveBeenCalledTimes(2);
    expect(fixture.show.mock.calls.at(-1)?.[0].body).toContain(
      "home-only original",
    );

    scheduledNews.stop();
    tasks.stop();
    news = new NewsService({ list, article });
    news.init(vi.fn());
    resetSchedule();
    await start();
    await tick();
    expect(fixture.show).toHaveBeenCalledTimes(2);
    expect(article).toHaveBeenCalledTimes(3);
  });

  it("primes after a previously disabled in-flight refresh so the first new title is not swallowed", async () => {
    const oldHead = Promise.withResolvers<Response>();
    let newsLoads = 0;
    settings.preferences.notify = false;
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      if (path !== newsRoute) return forum();
      return ++newsLoads === 1 ? oldHead.promise : forum(headlines);
    });
    await start();
    news.setActive(true, globalPoe1);
    const inFlight = news.refreshDue();
    expect(newsLoads).toBe(1);

    settings.preferences.notify = true;
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(0);
    headlines = [thread(450, "Twitch Drops already in the first snapshot")];
    oldHead.resolve(forum(headlines));
    await inFlight;
    await vi.advanceTimersByTimeAsync(0);
    await news.refreshDue();
    expect(newsLoads).toBe(2);
    expect(fixture.show).not.toHaveBeenCalled();

    headlines = [
      thread(451, "Twitch Drops after the armed snapshot", Date.now() + 1000),
      ...headlines,
    ];
    await tick();
    expect(fixture.show).toHaveBeenCalledOnce();
    expect(fixture.show.mock.calls[0][0].body).toContain(
      "after the armed snapshot",
    );
  });

  it("bounds a tray poll to first pages after the user loads older pages and keeps the next cursor", async () => {
    const fixedDate = Date.now() - 1000;
    const patchPage = (page: number) =>
      Array.from({ length: 30 }, (_, index) =>
        thread(
          (page - 1) * 30 + index + 1,
          "Patch " + page + "/" + index,
          fixedDate,
        ),
      );
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.startsWith(patchRoute)) {
        const page = Number(path.match(/\/page\/(\d+)$/)?.[1] ?? 1);
        return forum(patchPage(page), patchRoute + "/page/" + (page + 1));
      }
      return path === "/news/archive" ? archive() : forum();
    });
    news.init(
      vi.fn(),
      () => 15,
      undefined,
      () => 100,
    );
    await start();
    news.setActive(true, globalPoe1);
    await extend(115);
    expect(
      selection()
        .patchNotes.map(({ id }) => id)
        .at(-1),
    ).toBe("forum:ggg:115");
    news.setActive(false);
    fetchBoard.mockClear();
    await tick();
    expect(
      fetchBoard.mock.calls
        .map(([url]) => new URL(String(url)).pathname)
        .filter((path) => path.startsWith(patchRoute)),
    ).toEqual([patchRoute]);
    expect(
      selection()
        .patchNotes.map(({ id }) => id)
        .at(-1),
    ).toBe("forum:ggg:115");

    news.setActive(true, globalPoe1);
    fetchBoard.mockClear();
    await extend(125);
    expect(
      fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([patchRoute + "/page/5"]);
    expect(
      selection()
        .patchNotes.map(({ id }) => id)
        .at(-1),
    ).toBe("forum:ggg:125");
  });

  it("restores the initial and previously opened row counts on focus without waiting for refresh due", async () => {
    const publishedAt = Date.now() - 1000;
    let edition = 100;
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      if (!path.startsWith(patchRoute)) return forum();
      const page = Number(path.match(/\/page\/(\d+)$/)?.[1] ?? 1);
      return forum(
        Array.from({ length: 3 }, (_, index) =>
          thread(
            edition - ((page - 1) * 3 + index),
            "Patch " + page + "/" + index,
            publishedAt,
          ),
        ),
        patchRoute + "/page/" + (page + 1),
      );
    });
    news.init(
      vi.fn(),
      () => 5,
      undefined,
      () => 5,
    );
    await start();
    expect(selection().patchNotes).toHaveLength(3);
    news.setActive(true, globalPoe1);
    await vi.waitFor(() => expect(selection().patchNotes).toHaveLength(5));
    await extend(10);
    expect(selection().patchNotes).toHaveLength(10);

    news.setActive(false);
    edition = 200;
    await tick();
    expect(selection().patchNotes).toHaveLength(3);
    await tick();
    expect(selection().patchNotes).toHaveLength(3);
    fetchBoard.mockClear();

    news.setActive(true, globalPoe1);
    await vi.waitFor(() => expect(selection().patchNotes).toHaveLength(10));
    expect(selection().patchNotes.map(({ id }) => id)).toEqual(
      Array.from({ length: 10 }, (_, index) => "forum:ggg:" + (200 - index)),
    );
    expect(
      fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([
      patchRoute + "/page/2",
      patchRoute + "/page/3",
      patchRoute + "/page/4",
    ]);
  });

  it("reopens the continuation if the new tray head no longer overlaps the exhausted prior pages", async () => {
    let phase: "initial" | "new" | "failure" = "initial";
    const archiveDate = Date.now() - 1000;
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      if (path === patchRoute) {
        if (phase === "failure") return new Response(null, { status: 403 });
        return forum(
          (phase === "initial" ? [6, 5] : [9, 8]).map((id) =>
            thread(id, "Patch " + id, archiveDate),
          ),
          patchRoute + "/page/2",
        );
      }
      if (path === patchRoute + "/page/2")
        return forum(
          (phase === "initial" ? [4, 3] : [7, 6, 5, 4, 3]).map((id) =>
            thread(id, "Patch " + id, archiveDate),
          ),
        );
      return forum();
    });
    news.init(
      vi.fn(),
      () => 4,
      undefined,
      () => 4,
    );
    await start();
    // The priming tray pass reads one page. Load and exhaust the first edition explicitly.
    news.setActive(true, globalPoe1);
    await extend(4);
    expect(selection().boards["patch-notes"].hasMore).toBe(false);
    news.setActive(false);

    phase = "failure";
    await tick();
    expect(selection().boards["patch-notes"].failed).toBe(true);
    phase = "new";
    await tick();
    expect(selection().boards["patch-notes"]).toMatchObject({
      failed: false,
      hasMore: true,
    });
    expect(selection().patchNotes.map(({ title }) => title)).toEqual([
      "Patch 9",
      "Patch 8",
    ]);
    news.setActive(true, globalPoe1);
    await extend(6);
    await extend(7);
    expect(selection().patchNotes.map(({ title }) => title)).toEqual([
      "Patch 9",
      "Patch 8",
      "Patch 7",
      "Patch 6",
      "Patch 5",
      "Patch 4",
      "Patch 3",
    ]);
  });

  it("resumes from the current first page rather than merging an unconnected disk cache after restart", async () => {
    const archiveDate = Date.now() - 1000;
    let updated = false;
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      if (!path.startsWith(patchRoute)) return forum();
      const page = Number(path.match(/\/page\/(\d+)$/)?.[1] ?? 1);
      const ids = updated
        ? [
            [10, 9],
            [8, 7],
            [6, 5],
            [4, 3],
          ][page - 1]
        : [4, 3];
      return forum(
        ids.map((id) => thread(id, "Patch " + id, archiveDate)),
        updated && page < 4 ? patchRoute + "/page/" + (page + 1) : undefined,
      );
    });
    news.init(
      vi.fn(),
      () => 2,
      undefined,
      () => 2,
    );
    await start();
    expect(selection().patchNotes.map(({ title }) => title)).toEqual([
      "Patch 4",
      "Patch 3",
    ]);
    scheduledNews.stop();
    tasks.stop();

    updated = true;
    news = new NewsService();
    news.init(
      vi.fn(),
      () => 2,
      undefined,
      () => 2,
    );
    resetSchedule();
    await start();
    news.setActive(true, globalPoe1);
    await extend(4);
    expect(selection().patchNotes.map(({ title }) => title)).toEqual([
      "Patch 10",
      "Patch 9",
      "Patch 8",
      "Patch 7",
    ]);
    await extend(6);
    expect(selection().patchNotes.map(({ title }) => title)).toEqual([
      "Patch 10",
      "Patch 9",
      "Patch 8",
      "Patch 7",
      "Patch 6",
      "Patch 5",
    ]);
  });

  it("alerts for posts that moved off the first page before the next poll and stops at the last observed head", async () => {
    const timestamp = Date.now();
    let updated = false;
    const patchThread = (id: number) =>
      thread(
        id,
        "Twitch Drops Patch " + id,
        timestamp + Math.max(0, id - 6) * 1000,
      );
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      if (path === patchRoute)
        return forum(
          (updated ? [9, 8] : [6, 5]).map(patchThread),
          patchRoute + "/page/2",
        );
      if (path === patchRoute + "/page/2")
        return forum([7, 6].map(patchThread), patchRoute + "/page/3");
      if (path === patchRoute + "/page/3")
        return forum([5, 4, 3].map(patchThread));
      return forum();
    });
    await start();
    expect(fixture.show).not.toHaveBeenCalled();
    updated = true;
    fetchBoard.mockClear();
    await tick();
    expect(
      fixture.show.mock.calls.map(([options]) => options.body.split("\n")[0]),
    ).toEqual([
      "Twitch Drops Patch 9",
      "Twitch Drops Patch 8",
      "Twitch Drops Patch 7",
    ]);
    const pages = fetchBoard.mock.calls.map(
      ([url]) => new URL(String(url)).pathname,
    );
    expect(pages.filter((path) => path.startsWith(patchRoute))).toEqual([
      patchRoute,
      patchRoute + "/page/2",
    ]);
    fetchBoard.mockClear();
    news.setActive(true, globalPoe1);
    await extend(8);
    expect(selection().patchNotes.map(({ id }) => id)).toEqual(
      [9, 8, 7, 6, 5, 4, 3].map((id) => "forum:ggg:" + id),
    );
    expect(
      fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([patchRoute + "/page/3"]);
  });

  it("uses the new pagination signatures when the first page changes after crossing an old page", async () => {
    const timestamp = Date.now();
    let updated = false;
    const ids = () => selection().patchNotes.map(({ id }) => id);
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      if (!path.startsWith(patchRoute)) return forum();
      const page = Number(path.match(/\/page\/(\d+)$/)?.[1] ?? 1);
      const pages = updated
        ? [
            [8, 7],
            [6, 5],
            [4, 3],
            [2, 1],
          ]
        : [
            [6, 5],
            [4, 3],
            [2, 1],
          ];
      return forum(
        pages[page - 1].map((id) =>
          thread(
            id,
            "Twitch Drops Patch " + id,
            timestamp + Math.max(0, id - 6) * 1000,
          ),
        ),
        page < pages.length ? patchRoute + "/page/" + (page + 1) : undefined,
      );
    });
    news.init(
      vi.fn(),
      () => 2,
      undefined,
      () => 4,
    );
    await start();
    news.setActive(true, globalPoe1);
    await extend(4);
    expect(ids()).toEqual([6, 5, 4, 3].map((id) => "forum:ggg:" + id));
    news.setActive(false);
    updated = true;
    await tick();
    expect(ids()).toEqual([8, 7, 6, 5].map((id) => "forum:ggg:" + id));

    news.setActive(true, globalPoe1);
    fetchBoard.mockClear();
    await extend(8);
    expect(ids()).toEqual(
      [8, 7, 6, 5, 4, 3, 2, 1].map((id) => "forum:ggg:" + id),
    );
    expect(
      fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([patchRoute + "/page/3", patchRoute + "/page/4"]);
  });

  it("extends a finished tray head without redownloading it when a manual refresh joins the unfinished batch", async () => {
    let holdArchive = true;
    const pending = Promise.withResolvers<Response>();
    let patchFirstPages = 0;
    let patchSecondPages = 0;
    fetchBoard.mockImplementation(async (url) => {
      const { hostname, pathname } = new URL(String(url));
      if (hostname === "www.pathofexile.com" && pathname === "/news/archive")
        return holdArchive ? pending.promise : archive();
      if (hostname === "www.pathofexile.com" && pathname === patchRoute) {
        patchFirstPages++;
        return forum([thread(1, "First patch")], patchRoute + "/page/2");
      }
      if (
        hostname === "www.pathofexile.com" &&
        pathname === patchRoute + "/page/2"
      ) {
        patchSecondPages++;
        return forum(
          Array.from({ length: 18 }, (_, index) =>
            thread(index + 2, "Older patch"),
          ),
        );
      }
      return forum();
    });
    tasks.init();
    scheduledNews.init();
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(selection().patchNotes).toHaveLength(1));
    expect(patchSecondPages).toBe(0);
    const manual = news.refreshAllNews();
    holdArchive = false;
    pending.resolve(archive());
    await manual;
    expect(selection().patchNotes).toHaveLength(15);
    expect(patchFirstPages).toBe(1);
    expect(patchSecondPages).toBe(1);
  });

  it("extends a healthy feed without recounting a failed one when manual refresh joins at the alert deadline", async () => {
    Object.assign(settings, koreanPoe1);
    const pending = Promise.withResolvers<Response>();
    const first = [thread(3, "Notice 3"), thread(2, "Notice 2")];
    let holdPatch = false;
    let attempts = 0;
    fetchBoard.mockImplementation(async (url) => {
      const { hostname, pathname } = new URL(String(url));
      if (pathname === "/news/archive") return archive();
      if (hostname !== "poe.kakaogames.com") return forum();
      if (pathname === patchRoute && holdPatch) return pending.promise;
      if (pathname === newsRoute) return forum(first, newsRoute + "/page/2");
      if (pathname === newsRoute + "/page/2")
        return forum([thread(1, "Notice 1", first[0].date - 1000)]);
      if (pathname === "/forum/view-forum/notice") {
        attempts++;
        return new Response(null, { status: 403 });
      }
      return forum();
    });
    await start();
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL - 600);
    holdPatch = true;
    const tray = news.refreshDue({ prime: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(2);
    expect(selection().notices).toHaveLength(2);
    vi.setSystemTime(Date.now() + 600);
    const manual = news.refreshAllNews();
    holdPatch = false;
    pending.resolve(forum());
    await Promise.all([tray, manual]);
    expect(attempts).toBe(2);
    expect(selection().notices).toHaveLength(3);
    expect(console.error).not.toHaveBeenCalled();
    await news.refreshDue({ force: true });
    expect(attempts).toBe(3);
    expect(console.error).toHaveBeenCalledOnce();
  });

  it.each([
    { changed: false, recovered: false },
    { changed: true, recovered: false },
    { changed: true, recovered: true },
  ])(
    "only rearms a failed second page after recovery (changed head: $changed, recovered: $recovered)",
    async ({ changed, recovered }) => {
      const second = patchRoute + "/page/2";
      let first = [thread(2, "Patch 2"), thread(1, "Patch 1")];
      let offline = true;
      fetchBoard.mockImplementation(async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === "/news/archive") return archive();
        if (path === patchRoute) return forum(first, second);
        if (path === second && offline)
          return new Response(null, { status: 403 });
        return forum();
      });
      await start();
      news.setActive(true, globalPoe1);
      await tick();
      await tick();
      expect(console.error).toHaveBeenCalledOnce();
      news.setActive(false);
      if (changed) first = [thread(3, "Patch 3"), first[0]];
      fetchBoard.mockClear();
      await tick();
      const paths = () =>
        fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname);
      expect(paths()).toContain(patchRoute);
      expect(paths()).not.toContain(second);
      expect(selection().boards["patch-notes"].failed).toBe(!changed);
      offline = !recovered;
      news.setActive(true, globalPoe1);
      await vi.advanceTimersByTimeAsync(0);
      expect(selection().boards["patch-notes"].failed).toBe(!recovered);
      offline = true;
      await tick();
      expect(console.error).toHaveBeenCalledOnce();
      await tick();
      expect(paths().filter((path) => path === second)).toHaveLength(
        changed ? 3 : 2,
      );
      expect(console.error).toHaveBeenCalledTimes(recovered ? 2 : 1);
    },
  );

  it("retries a failed tray head from the first page before resuming its past-page cursor", async () => {
    let phase: "initial" | "failure" | "recovered" | "empty" = "initial";
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/news/archive") return archive();
      if (path === patchRoute) {
        if (phase === "failure") return new Response(null, { status: 403 });
        if (phase === "empty") return forum();
        return forum(
          (phase === "initial" ? [2, 1] : [3, 2]).map((id) =>
            thread(id, "Patch " + id),
          ),
          patchRoute + "/page/2",
        );
      }
      if (path === patchRoute + "/page/2") return forum([thread(1, "Patch 1")]);
      return forum();
    });
    news.init(
      vi.fn(),
      () => 2,
      undefined,
      () => 2,
    );
    await start();
    phase = "failure";
    await tick();
    expect(selection().boards["patch-notes"]).toMatchObject({
      failed: true,
      hasMore: true,
    });
    phase = "recovered";
    news.setActive(true, globalPoe1);
    fetchBoard.mockClear();
    await extend(4);
    expect(selection().patchNotes.map(({ title }) => title)).toEqual([
      "Patch 3",
      "Patch 2",
      "Patch 1",
    ]);
    expect(selection().boards["patch-notes"]).toMatchObject({
      failed: false,
      hasMore: false,
    });
    expect(
      fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([patchRoute, patchRoute + "/page/2"]);
    news.setActive(false);
    phase = "empty";
    await tick();
    expect(selection().patchNotes).toEqual([]);
    expect(selection().boards["patch-notes"]).toMatchObject({
      failed: false,
      hasMore: false,
    });
  });

  it("keeps watching unchanged terms after adding one and discards the old selection's delayed success", async () => {
    await start();
    const beforeConfig = Date.now() + 1000;
    vi.setSystemTime(beforeConfig);
    settings.preferences.keywords.push("hotfix");
    headlines = [
      thread(401, "Hotfix only", beforeConfig - 1),
      thread(402, "Twitch Drops for the existing keyword", beforeConfig - 1),
    ];
    scheduledNews.settingsChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(fixture.show).toHaveBeenCalledOnce();
    expect(fixture.show.mock.calls[0][0].body).toContain("existing keyword");

    const pending = Promise.withResolvers<Response>();
    fetchBoard.mockImplementation(async (url) => {
      const target = new URL(String(url));
      if (
        target.hostname === "www.pathofexile.com" &&
        target.pathname === newsRoute
      )
        return pending.promise;
      return target.pathname === "/news/archive" ? archive() : forum();
    });
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    const old = news.refreshDue();
    Object.assign(settings, koreanPoe1);
    scheduledNews.settingsChanged();
    pending.resolve(
      forum([thread(403, "Twitch Drops from the old selection")]),
    );
    await old;
    await vi.advanceTimersByTimeAsync(0);
    expect(fixture.show).toHaveBeenCalledOnce();
  });
});
