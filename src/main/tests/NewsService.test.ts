import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  NEWS_REFRESH_INTERVAL,
  NEWS_REFRESH_SOURCES,
} from "../../shared/news-config";
import { newsHttpError } from "../services/news/news-request";
import { NewsService } from "../services/NewsService";
import { getLogHistory } from "../utils/logger";

import type { NewsSource } from "../../shared/types";
import type { CommunityReader } from "../services/news/community-reader";

const store = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  articles: {} as Record<string, unknown>,
  read: vi.fn(),
  write: vi.fn(),
  failWrite: false,
  failOpen: false,
}));
vi.mock("electron-store", () => ({
  default: class {
    private readonly data: Record<string, unknown>;
    constructor({
      name,
      defaults,
    }: {
      name: string;
      defaults: Record<string, unknown>;
    }) {
      if (name === "news-contents" && store.failOpen)
        throw new Error("test open failed");
      this.data = name === "news-contents" ? store.articles : store.state;
      for (const [key, value] of Object.entries(defaults))
        this.data[key] ??= structuredClone(value);
    }
    get store() {
      store.read();
      return structuredClone(this.data);
    }
    get(key: string) {
      store.read();
      return structuredClone(this.data[key]);
    }
    set(key: string, value: unknown) {
      if (store.failWrite) throw new Error("test store unavailable");
      store.write(key);
      this.data[key] = structuredClone(value);
    }
  },
}));

const gggPoe1 = { game: "POE1", service: "GGG" } as const;
const gggPoe2 = { game: "POE2", service: "GGG" } as const;
const kakaoPoe1 = { game: "POE1", service: "Kakao Games" } as const;
const kakaoPoe2 = { game: "POE2", service: "Kakao Games" } as const;
const gggPatch = { ...gggPoe1, category: "patch-notes" } as const;
const kakaoForumNotice = { ...kakaoPoe1, category: "notice" } as const;
const kakaoNotice = { ...kakaoPoe2, category: "notice" } as const;
const key = (source: NewsSource) =>
  [source.service, source.game, source.category].join("-");
const gggForumId = (id: number) => "forum:ggg:" + id;
const kakaoForumId = (id: number) => "forum:kakao:" + id;

type Row = { id: number; title?: string; date?: string; pinned?: boolean };

function forum(rows: Row[] = [], next?: string): Response {
  const messages = rows
    .map(
      ({ id, title, date, pinned }) =>
        "<tr><td>" +
        (pinned ? '<div class="flag sticky"></div>' : "") +
        '</td><td class="title"><a href="/forum/view-thread/' +
        id +
        '">' +
        (title ?? "Forum post " + id) +
        '</a></td><td><span class="post_date">, ' +
        (date ?? "December 10, 2026") +
        "</span></td></tr>",
    )
    .join("");
  return new Response(
    '<table id="view_forum_table">' +
      messages +
      "</table>" +
      (next
        ? '<div class="pagination"><a href="' + next + '">다음</a></div>'
        : ""),
  );
}

function forumBody(body: string): Response {
  return new Response(
    '<div class="forumPost"><div class="content">' + body + "</div></div>",
  );
}

function inspection(description: string): Response {
  const response = new Response(
    '<div class="construction__data"><ul><li><div><strong>점검시간</strong><div>2026년 06월 17일 07:00 ~ 2026년 06월 17일 10:00</div></div></li><li><div><strong>점검내용</strong><div>' +
      description +
      "</div></div></li></ul></div>",
  );
  Object.defineProperty(response, "url", {
    value: "https://pathofexile.kakaogames.com/inspection",
  });
  return response;
}

const rows = (start: number, count: number, date?: string): Row[] =>
  Array.from({ length: count }, (_, index) => ({ id: start + index, date }));

function defaultResponse(url: string) {
  const path = new URL(url).pathname;
  if (path === "/news/archive")
    return new Response(
      '<div class="newsListItem"><h2 class="title"><a href="/forum/view-thread/9999">General news</a></h2><div class="date">December 1, 2026</div></div>',
    );
  if (path.endsWith("poe2EaLandingPage")) return Response.json({ news: [] });
  return forum();
}

function seedBoard(source: NewsSource, posts: Row[], legacy = false) {
  const community = source.game === "POE2" && !legacy;
  const serviceKey = source.service === "GGG" ? "ggg" : "kakao";
  const origin =
    source.service === "GGG"
      ? "https://www.pathofexile.com"
      : "https://poe.kakaogames.com";
  (store.state.items as Record<string, unknown>)[key(source)] = posts.map(
    ({ id, pinned }) => ({
      id: community
        ? "community:" + serviceKey + ":" + id
        : serviceKey === "ggg"
          ? gggForumId(id)
          : kakaoForumId(id),
      title: "Cached post " + id,
      link: community
        ? (source.service === "GGG"
            ? "https://pathofexile2.com/en"
            : "https://poe2.kakaogames.com") +
          "/community/post/" +
          id
        : origin + "/forum/view-thread/" + id,
      date: "2026-12-10",
      type: source.category,
      isSticky: pinned,
      isNew: false,
    }),
  );
}

function seedFreshTimestamps() {
  store.state.lastUpdatedAt = Object.fromEntries(
    NEWS_REFRESH_SOURCES.map((source) => [key(source), Date.now()]),
  );
}

describe("NewsService", () => {
  let service: NewsService;
  let fetchBoard: ReturnType<typeof vi.fn<typeof fetch>>;
  let list: ReturnType<typeof vi.fn<CommunityReader["list"]>>;
  let article: ReturnType<typeof vi.fn<CommunityReader["article"]>>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T00:00:00Z"));
    store.state = {};
    store.articles = {};
    store.write.mockClear();
    store.read.mockClear();
    store.failWrite = false;
    store.failOpen = false;
    fetchBoard = vi.fn(async (url) => defaultResponse(String(url)));
    vi.stubGlobal("fetch", fetchBoard);
    list = vi.fn(async (url) => ({ rows: [], url, next: null }));
    article = vi.fn(async (url) => ({ html: "<p>Community body</p>", url }));
    service = new NewsService({ list, article });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    service.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const activate = (selection: Pick<NewsSource, "game" | "service">) => {
    service.setActive(true, selection);
    return service.getView(selection.game, selection.service);
  };

  const requestMore = (source: NewsSource, target: number) => {
    const view = service.getView(source.game, source.service);
    return {
      ...source,
      generation: view.generation,
      selectionRevision: view.selectionRevision,
      boardRevision: view.boards[source.category].revision,
      target,
    };
  };

  it("keeps seen and pinned titles NEW in the same activation and persists only the actually displayed title", async () => {
    const source = { ...gggPoe2, category: "notice" } as const;
    seedFreshTimestamps();
    seedBoard(source, [{ id: 100, pinned: true }, { id: 101 }]);
    service = new NewsService({ list, article });
    const hidden = service.getView(source.game, source.service);
    expect(
      await service.reportDisplayed({
        ...source,
        ...hidden,
        ids: ["community:ggg:100"],
      }),
    ).toBe(false);

    const first = activate(source);
    const reported = service.reportDisplayed({
      ...source,
      ...first,
      ids: ["community:ggg:100", "community:ggg:999"],
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(await reported).toBe(true);
    expect(activate(source).generation).toBe(first.generation);
    expect(
      service
        .getView(source.game, source.service)
        .notices.map((item) => item.isNew),
    ).toEqual([true, true]);
    service.setActive(false);
    expect(
      await service.reportDisplayed({
        ...source,
        ...first,
        ids: ["community:ggg:101"],
      }),
    ).toBe(false);
    expect(activate(source).notices.map((item) => item.isNew)).toEqual([
      false,
      true,
    ]);
    expect(
      await service.reportDisplayed({
        ...source,
        ...first,
        ids: ["community:ggg:101"],
      }),
    ).toBe(false);

    const restarted = new NewsService({ list, article });
    expect(
      restarted
        .getView(source.game, source.service)
        .notices.map((item) => item.isNew),
    ).toEqual([false, true]);
  });

  it("rejects stale selection reports and scopes explicit opens by board", async () => {
    const source = { ...gggPoe2, category: "notice" } as const;
    seedFreshTimestamps();
    seedBoard(source, [{ id: 200 }]);
    seedBoard({ ...source, category: "patch-notes" }, [{ id: 200 }]);
    seedBoard({ ...source, ...gggPoe1 }, [{ id: 200 }]);
    service = new NewsService({ list, article });
    const view = activate(source);
    service.setSelectedContext(gggPoe1);
    service.setSelectedContext(gggPoe2);
    expect(
      await service.reportDisplayed({
        ...source,
        ...view,
        ids: ["community:ggg:200"],
      }),
    ).toBe(false);
    service.markAsRead("community:ggg:200", source);
    expect(service.getView("POE2", "GGG").notices[0].isNew).toBe(false);
    expect(service.getView("POE2", "GGG").patchNotes[0].isNew).toBe(true);
    expect(service.getView("POE1", "GGG").notices[0].isNew).toBe(true);
  });

  it("retains NEW across reactivation when saving a display report fails", async () => {
    seedFreshTimestamps();
    seedBoard(gggPatch, [{ id: 300 }]);
    service = new NewsService({ list, article });
    const view = activate(gggPatch);
    store.failWrite = true;
    const report = service.reportDisplayed({
      ...gggPatch,
      ...view,
      ids: [gggForumId(300)],
    });
    service.setActive(false);
    expect(await report).toBe(false);
    store.failWrite = false;
    expect(activate(gggPatch).patchNotes[0].isNew).toBe(true);
  });

  it("batches visible titles across boards and does no cache I/O on warm focus and selection changes", async () => {
    const notice = { ...gggPoe1, category: "notice" } as const;
    seedFreshTimestamps();
    seedBoard(notice, [{ id: 11 }]);
    seedBoard(gggPatch, [{ id: 12 }]);
    service = new NewsService({ list, article });
    store.read.mockClear();
    const checkedAt = Date.now();
    const view = activate(notice);
    const visible = (snapshot: typeof view) => [
      service.reportDisplayed({
        ...notice,
        ...snapshot,
        ids: [gggForumId(11)],
      }),
      service.reportDisplayed({
        ...gggPatch,
        ...snapshot,
        ids: [gggForumId(12)],
      }),
    ];
    const reports = visible(view);
    service.setActive(false);
    expect(await Promise.all(reports)).toEqual([true, true]);
    expect(store.write.mock.calls).toEqual([["readKeys"]]);
    store.write.mockClear();
    service.setSelectedContext(gggPoe2);
    service.setSelectedContext(gggPoe1);
    const next = activate(notice);
    expect(next.notices[0].isNew).toBe(false);
    expect(next.patchNotes[0].isNew).toBe(false);
    const repeat = visible(next);
    await vi.advanceTimersByTimeAsync(100);
    expect(await Promise.all(repeat)).toEqual([true, true]);
    expect(service.getLatestUpdatedAt()).toBe(checkedAt);
    expect(store.read).not.toHaveBeenCalled();
    expect(store.write).not.toHaveBeenCalled();
    expect(fetchBoard).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("keeps the old body on a failed split and prefers the separate copy after an interrupted migration", () => {
    seedBoard(gggPatch, [{ id: 42 }]);
    const id = gggForumId(42);
    const original = { [id]: { id, content: "old", lastUpdated: 1 } };
    store.state.contents = original;
    store.failWrite = true;
    service = new NewsService({ list, article });
    expect(service.getContentFromCache(gggPatch, id)).toBe("old");
    expect(store.state.contents).toEqual(original);
    store.failWrite = false;
    store.articles.contents = { [id]: { id, content: "new", lastUpdated: 2 } };
    service = new NewsService({ list, article });
    expect(store.state.contents).toEqual({});
    expect(service.getContentFromCache(gggPatch, id)).toBe("new");
  });

  it.each([false, true])(
    "clears an unavailable article store after recovery, preserving reads and lists (legacy copy: %s)",
    (legacy) => {
      seedBoard(gggPatch, [{ id: 42 }]);
      const id = gggForumId(42);
      const body = { [id]: { id, content: "안내", lastUpdated: 1 } };
      if (legacy) store.state.contents = body;
      store.articles.contents = body;
      store.state.readKeys = [id];
      store.failOpen = true;
      service = new NewsService({ list, article });
      expect(() => service.getContentCacheSize()).toThrow();
      expect(() => service.clearContentCache()).toThrow();
      expect(service.getContentFromCache(gggPatch, id)).toBe(
        legacy ? "안내" : null,
      );
      store.failOpen = false;
      const before = structuredClone(store.state);
      service.clearContentCache();
      expect(service.getContentCacheSize()).toBe(0);
      expect(store.state).toEqual({ ...before, contents: {} });
      const restarted = new NewsService({ list, article });
      expect(restarted.getContentFromCache(gggPatch, id)).toBeNull();
      expect(restarted.getView("POE1", "GGG").patchNotes[0].id).toBe(id);
    },
  );

  it("does not put a late response back into the cache or share it with a new reader", async () => {
    seedBoard(gggPatch, [{ id: 42 }]);
    service = new NewsService({ list, article });
    const pending = Promise.withResolvers<Response>();
    fetchBoard
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(forumBody("fresh"));
    const id = gggForumId(42);
    const stale = service.fetchNewsContent(gggPatch, id);
    service.clearContentCache();
    const fresh = service.fetchNewsContent(gggPatch, id);
    pending.resolve(forumBody("stale"));
    expect(await fresh).toContain("fresh");
    await stale;
    expect(service.getContentFromCache(gggPatch, id)).toContain("fresh");
  });

  it("can start with an unavailable article file and reconnects a legacy body after write recovery", async () => {
    seedBoard(gggPatch, [{ id: 42 }]);
    const boards = store.state.items as Record<string, { id: string }[]>;
    boards[key(gggPatch)][0].id = "42";
    store.state.contents = {
      "42": { id: "42", content: "Saved body", lastUpdated: 1 },
    };
    store.failOpen = store.failWrite = true;
    service = new NewsService({ list, article });
    expect(service.getView("POE1", "GGG").patchNotes[0].id).toBe(
      gggForumId(42),
    );
    store.failOpen = store.failWrite = false;
    fetchBoard.mockImplementation(async () =>
      forum([{ id: 42, title: "Updated title" }]),
    );
    await service.fetchNewsList("POE1", "GGG", "patch-notes");
    expect(service.getView("POE1", "GGG").patchNotes[0].title).toBe(
      "Updated title",
    );
    const restarted = new NewsService({ list, article });
    expect(restarted.getContentFromCache(gggPatch, gggForumId(42))).toContain(
      "Saved body",
    );
    expect(store.state.contents).toEqual({});
  });

  it("keeps retired forum reads and bodies separate from community posts with the same number", async () => {
    const oldLink = "https://poe.kakaogames.com/forum/view-thread/1442";
    store.state.items = {
      [key(kakaoNotice)]: [
        {
          id: "1442",
          link: oldLink,
          title: "Polls?",
          date: "2024-01-01",
          type: "notice",
        },
      ],
    };
    store.state.contents = {
      "1442": {
        id: "1442",
        content: '<a href="/forum">Poll archive</a>',
        lastUpdated: 10,
      },
    };
    store.state.lastReadIds = ["1442"];
    store.state.readKeys = [JSON.stringify([key(kakaoNotice), "1442"])];
    service = new NewsService({ list, article });
    expect(store.state.contents).toEqual({});
    list.mockImplementation(async (url) => ({
      url,
      rows: url.includes("announcement")
        ? [
            {
              href: "/kr/community/post/1442",
              title: "정식 출시 D-1",
              date: "2026년 12월 11일 오전 11:27:43",
              pinned: false,
            },
            {
              href: "/kr/news/1442",
              title: "정식 출시 D-1",
              date: "2026년 12월 11일 오전 11:27:43",
              pinned: false,
            },
            {
              href: "/kr/community/post/1294",
              title: "상품 가격 정기 조정 안내",
              date: "2026년 11월 26일 오전 10:30:35",
              pinned: false,
            },
          ]
        : [],
      next: null,
    }));
    expect(service.getView("POE2", "Kakao Games").notices).toEqual([]);

    const items = await service.fetchNewsList(
      kakaoNotice.game,
      kakaoNotice.service,
      kakaoNotice.category,
    );
    expect(items.map(({ id, isNew }) => [id, isNew])).toEqual([
      ["community:kakao:1442", true],
      ["community:kakao:1294", true],
    ]);
    expect(
      service.getContentFromCache(kakaoNotice, "community:kakao:1442"),
    ).toBeNull();
    expect(
      service.getContentFromCache(kakaoNotice, "forum:kakao:1442"),
    ).toBeNull();
    await expect(
      service.fetchNewsContent(kakaoNotice, "community:kakao:1442"),
    ).resolves.toContain("Community body");
    expect(article).toHaveBeenCalledWith(
      "https://poe2.kakaogames.com/kr/community/post/1442",
      "Kakao Games",
    );
    const restarted = new NewsService({ list, article });
    expect(
      restarted.getContentFromCache(kakaoNotice, "forum:kakao:1442"),
    ).toBeNull();
    expect(
      restarted
        .getView("POE2", "Kakao Games")
        .notices.find(({ id }) => id === "forum:kakao:1442"),
    ).toBeUndefined();
  });

  it("shows a missing post immediately without replacing cached content or blocking a later read", async () => {
    const id = "community:kakao:4511";
    store.state.items = {
      [key(kakaoNotice)]: [
        {
          id,
          title: "1.0.0 핫픽스 7",
          date: "2026년 12월 13일 오후 12:20:27",
          link: "https://poe2.kakaogames.com/community/post/4511",
        },
      ],
    };
    service = new NewsService({ list, article });
    article.mockRejectedValueOnce(newsHttpError(404));
    await expect(service.fetchNewsContent(kakaoNotice, id)).resolves.toBe(
      "게시글을 찾을 수 없습니다.",
    );
    expect(service.getContentFromCache(kakaoNotice, id)).toBeNull();
    const restored = await service.fetchNewsContent(kakaoNotice, id);
    expect(restored).toContain("Community body");
    article.mockRejectedValueOnce(newsHttpError(410));
    await expect(service.fetchNewsContent(kakaoNotice, id)).resolves.toBe(
      restored,
    );
    expect(service.getContentFromCache(kakaoNotice, id)).toBe(restored);
  });

  it.each([kakaoPoe2, gggPoe2])(
    "excludes retired forum pins from all $service boards before refresh, on failure and after restart",
    async (selection) => {
      seedFreshTimestamps();
      for (const category of ["notice", "patch-notes", "events"] as const) {
        seedBoard(
          { ...selection, category },
          [{ id: 1, pinned: true }, { id: 2 }],
          true,
        );
      }
      service = new NewsService({ list, article });
      const snapshot = (instance: NewsService) =>
        instance.getView(selection.game, selection.service);
      const empty = { notices: [], patchNotes: [], events: [] };
      expect(snapshot(service)).toMatchObject(empty);
      list.mockRejectedValue(new Error("offline"));
      activate(selection);
      expect(service.nextAutomaticRefreshAt()).toBe(Date.now());
      await service.refreshDue();
      expect(list).toHaveBeenCalledTimes(2);
      expect(snapshot(service)).toMatchObject(empty);
      expect(service.nextAutomaticRefreshAt()).toBeGreaterThan(Date.now());
      const restarted = new NewsService({ list, article });
      expect(snapshot(restarted)).toMatchObject(empty);
      list.mockImplementation(async (url) => ({
        url,
        rows: [
          {
            href: "/community/post/1442",
            title: "Launch event",
            date: "December 12, 2026",
            pinned: false,
          },
        ],
        next: null,
      }));
      restarted.setActive(true, selection);
      await restarted.refreshDue();
      const current = snapshot(restarted);
      for (const items of [current.notices, current.events, current.patchNotes])
        expect(items.map((item) => item.title)).toEqual(["Launch event"]);
      restarted.stop();
      expect(
        fetchBoard.mock.calls.map(([url]) => String(url)),
      ).not.toContainEqual(expect.stringContaining("/forum/"));
    },
  );

  it.each([kakaoPoe2, gggPoe2])(
    "reads only dedicated $service community posts and keeps pins across paging and refresh failures",
    async (selection) => {
      const source = { ...selection, category: "patch-notes" } as const;
      let pinned = true;
      list.mockImplementation(async (url, offset) => ({
        url,
        rows: url.includes("patch-notes")
          ? rows(1000 + offset, offset ? 5 : 16).map(({ id }) => ({
              href: "/community/post/" + id,
              title: "Patch " + id,
              date: "December 17, 2026 at 10:00:00 AM",
              pinned: pinned && id === 1000,
            }))
          : [],
        next: !offset && url.includes("patch-notes") ? 16 : null,
      }));
      const view = () =>
        service.getView(selection.game, selection.service).patchNotes;
      activate(selection);
      await service.refreshDue();
      expect(view()).toHaveLength(16);
      expect(view()[0].isSticky).toBe(true);
      await expect(service.loadMore(requestMore(source, 20))).resolves.toBe(
        true,
      );
      expect(view()).toHaveLength(21);
      list.mockRejectedValueOnce(new Error("offline"));
      vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
      await service.fetchNewsList(
        selection.game,
        selection.service,
        "patch-notes",
      );
      expect(view()[0].isSticky).toBe(true);
      pinned = false;
      await service.refreshDue({ force: true });
      expect(view().some((item) => item.isSticky)).toBe(false);
      expect(
        fetchBoard.mock.calls.map(([url]) => String(url)),
      ).not.toContainEqual(expect.stringContaining("/forum/"));
    },
  );

  it("reads the Kakao inspection notice from a confirmed official redirect", async () => {
    fetchBoard.mockImplementation(async () =>
      inspection("서비스 전환을 위한 점검"),
    );
    const [item] = await service.fetchNewsList("POE1", "Kakao Games", "notice");
    expect(item).toMatchObject({
      title: "카카오게임즈 점검 안내",
      date: "2026년 06월 17일",
      isSticky: true,
    });
    expect(service.getContentFromCache(kakaoForumNotice, item.id)).toContain(
      "서비스 전환",
    );
    service.clearContentCache();
    expect(await service.fetchNewsContent(kakaoForumNotice, item.id)).toContain(
      "서비스 전환",
    );
    expect(service.getContentCacheSize()).toBeGreaterThan(0);
    service.clearContentCache();
    fetchBoard.mockResolvedValueOnce(inspection("다음 주 점검"));
    expect(
      await service.fetchNewsContent(kakaoForumNotice, item.id),
    ).not.toContain("다음 주 점검");
    expect(service.getContentFromCache(kakaoForumNotice, item.id)).toBeNull();
  });

  it("does not classify a missing maintenance page as a missing article", async () => {
    seedBoard(kakaoForumNotice, [{ id: 333 }]);
    service = new NewsService({ list, article });
    fetchBoard
      .mockResolvedValueOnce(
        Response.redirect("https://pathofexile.kakaogames.com/inspection"),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(
      service.fetchNewsContent(kakaoForumNotice, kakaoForumId(333)),
    ).resolves.toContain("불러오는 데 실패했습니다");
    expect(fetchBoard).toHaveBeenCalledTimes(2);
  });

  it("replaces provisional pins when the first shared event page succeeds on retry", async () => {
    const source = { ...kakaoPoe1, category: "events" } as const;
    let partial = true;
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/event"))
        return forum([
          { id: 335, title: "PoE 1 Event", pinned: partial },
          ...(partial ? [{ id: 336, title: "Shared event" }] : []),
        ]);
      if (path.endsWith("/336")) return new Response(null, { status: 403 });
      return defaultResponse(String(url));
    });
    activate(source);
    await service.refreshDue();
    expect(service.getView(source.game, source.service).events).toEqual([
      expect.objectContaining({ id: "forum:kakao:335", isSticky: true }),
    ]);
    partial = false;
    await expect(service.loadMore(requestMore(source, 15))).resolves.toBe(true);
    expect(service.getView(source.game, source.service).events).toEqual([
      expect.objectContaining({ id: "forum:kakao:335", isSticky: false }),
    ]);
  });

  it("loads forum details for the stored official article and returns its source-specific cache if the site fails", async () => {
    fetchBoard.mockImplementation(async (url) =>
      String(url).includes("view-thread")
        ? forumBody('Patch &amp; fixes <img src="/patch.jpg">')
        : forum([{ id: 555, title: "Changes &amp; fixes" }]),
    );
    const [post] = await service.fetchNewsList("POE1", "GGG", "patch-notes");
    expect(post.title).toBe("Changes & fixes");
    const content = await service.fetchNewsContent(gggPatch, post.id);
    expect(content).toContain('src="https://www.pathofexile.com/patch.jpg"');
    fetchBoard.mockResolvedValue(new Response(null, { status: 404 }));
    expect(await service.fetchNewsContent(gggPatch, post.id)).toBe(content);
    const before = fetchBoard.mock.calls.length;
    expect(await service.fetchNewsContent(gggPatch, "forum:ggg:556")).toContain(
      "실패했습니다",
    );
    expect(fetchBoard).toHaveBeenCalledTimes(before);
  });

  it("exposes only authorized page sizes and preserves the final buffer after the cursor ends", async () => {
    const firstPage = "/forum/view-forum/patch-notes";
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === firstPage)
        return forum(rows(1000, 30), firstPage + "/page/2");
      if (path === firstPage + "/page/2") return forum(rows(1030, 7));
      return defaultResponse(String(url));
    });
    activate(gggPatch);
    await service.refreshDue();
    expect(
      service.getView("POE1", "GGG").patchNotes.map(({ id }) => id),
    ).toEqual(rows(1000, 15).map(({ id }) => gggForumId(id)));
    for (const size of [20, 25, 30, 35, 40]) {
      await service.loadMore(requestMore(gggPatch, size));
      const view = service.getView("POE1", "GGG");
      expect(view.patchNotes.map(({ id }) => id)).toEqual(
        rows(1000, Math.min(size, 37)).map(({ id }) => gggForumId(id)),
      );
      expect(view.boards["patch-notes"].hasMore).toBe(size < 37);
    }
    const patches = fetchBoard.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.includes(firstPage));
    expect(patches).toEqual([
      "https://www.pathofexile.com" + firstPage,
      "https://www.pathofexile.com" + firstPage + "/page/2",
    ]);
  });

  it("fetches the next page of a newer source before exposing an older merged buffer", async () => {
    const source = { ...kakaoPoe1, category: "notice" } as const;
    service.init(vi.fn(), () => 30);
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/notice"))
        return forum(rows(1000, 30, "December 1, 2026"), path + "/page/2");
      if (path.endsWith("/notice/page/2"))
        return forum(rows(1030, 30, "November 1, 2026"));
      if (path.endsWith("/news")) return forum(rows(3000, 30, "March 1, 2026"));
      return defaultResponse(String(url));
    });
    activate(source);
    await service.refreshDue();
    expect(
      service.getView("POE1", "Kakao Games").notices.map(({ id }) => id),
    ).toEqual(rows(1000, 30).map(({ id }) => kakaoForumId(id)));
    await service.loadMore(requestMore(source, 35));
    expect(
      service.getView("POE1", "Kakao Games").notices.map(({ id }) => id),
    ).toEqual(rows(1000, 35).map(({ id }) => kakaoForumId(id)));
  });

  it("drains enough pages to retain the configured list size on refresh", async () => {
    const firstPage = "/forum/view-forum/patch-notes";
    service.init(
      vi.fn(),
      () => 100,
      undefined,
      () => 100,
    );
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (!path.startsWith(firstPage)) return defaultResponse(String(url));
      const page = Number(path.match(/\/page\/(\d+)$/)?.[1] ?? 1);
      return forum(
        rows(1000 + (page - 1) * 30, 30),
        firstPage + "/page/" + (page + 1),
      );
    });
    activate(gggPatch);
    await service.refreshDue();
    await expect(service.loadMore(requestMore(gggPatch, 201))).resolves.toBe(
      false,
    );
    await expect(service.loadMore(requestMore(gggPatch, 200))).resolves.toBe(
      true,
    );
    const expected = rows(1000, 200).map(({ id }) => gggForumId(id));
    expect(
      service.getView("POE1", "GGG").patchNotes.map(({ id }) => id),
    ).toEqual(expected);
    await service.refreshDue({ force: true });
    expect(
      service.getView("POE1", "GGG").patchNotes.map(({ id }) => id),
    ).toEqual(expected);
  });

  it("applies a larger initial count before allowing its next batch", async () => {
    const firstPage = "/forum/view-forum/patch-notes";
    let initialCount = 15;
    service.init(vi.fn(), () => initialCount);
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (!path.startsWith(firstPage)) return defaultResponse(String(url));
      const page = Number(path.match(/\/page\/(\d+)$/)?.[1] ?? 1);
      return forum(
        rows(1000 + (page - 1) * 30, 30),
        firstPage + "/page/" + (page + 1),
      );
    });
    activate(gggPatch);
    await service.refreshDue();
    expect(service.getView("POE1", "GGG").patchNotes).toHaveLength(15);

    initialCount = 100;
    await expect(service.loadMore(requestMore(gggPatch, 105))).resolves.toBe(
      false,
    );
    await expect(service.loadMore(requestMore(gggPatch, 100))).resolves.toBe(
      true,
    );
    expect(service.getView("POE1", "GGG").patchNotes).toHaveLength(100);
    await expect(service.loadMore(requestMore(gggPatch, 105))).resolves.toBe(
      true,
    );
    expect(service.getView("POE1", "GGG").patchNotes).toHaveLength(105);
  });

  it("bounds further loads by the rows actually published after a page fails", async () => {
    const firstPage = "/forum/view-forum/patch-notes";
    let fail = true;
    let initialCount = 15;
    service.init(vi.fn(), () => initialCount);
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === firstPage)
        return forum(rows(1000, 18), firstPage + "/page/2");
      if (path === firstPage + "/page/2")
        return fail
          ? new Response(null, { status: 403 })
          : forum(rows(1018, 12));
      return defaultResponse(String(url));
    });
    activate(gggPatch);
    await service.refreshDue();
    initialCount = 100;
    await expect(service.loadMore(requestMore(gggPatch, 100))).resolves.toBe(
      true,
    );
    const partial = service.getView("POE1", "GGG");
    expect(partial.patchNotes).toHaveLength(18);
    expect(partial.boards["patch-notes"].failed).toBe(true);

    initialCount = 15;
    fail = false;
    fetchBoard.mockClear();
    await expect(service.loadMore(requestMore(gggPatch, 24))).resolves.toBe(
      false,
    );
    expect(fetchBoard).not.toHaveBeenCalled();
    await expect(service.loadMore(requestMore(gggPatch, 23))).resolves.toBe(
      true,
    );
    expect(service.getView("POE1", "GGG").patchNotes).toHaveLength(23);
  });

  it("retries an unreadable page but stops at Kakao's explicit empty forum even with a next link", async () => {
    const source = { ...kakaoPoe1, category: "events" } as const;
    const path = "/forum/view-forum/event";
    const next = path + "/page/7";
    let empty = false;
    fetchBoard.mockImplementation(async (url) => {
      const current = new URL(String(url)).pathname;
      if (current === path)
        return forum(
          rows(1, 15).map((row) => ({ ...row, title: "PoE 1 행사 " + row.id })),
          next,
        );
      if (current === next)
        return new Response(
          empty
            ? '<div class="layoutBoxContent"><h3 class="strip-heading centered">게시글 없음</h3></div>' +
                '<div class="pagination"><a href="/forum/view-forum/event/page/8">다음</a></div>'
            : '<div class="layoutBoxContent">게시글 없음</div>',
        );
      return defaultResponse(String(url));
    });
    activate(source);
    await service.refreshDue();
    const view = () => service.getView(source.game, source.service);
    const original = view().events;
    expect(original).toHaveLength(15);
    await service.loadMore(requestMore(source, 20));
    expect(view().boards.events).toMatchObject({ failed: true, hasMore: true });
    empty = true;
    fetchBoard.mockClear();
    await service.loadMore(requestMore(source, 20));
    expect(view().events).toEqual(original);
    expect(view().boards.events).toMatchObject({
      failed: false,
      hasMore: false,
    });
    expect(
      fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([next]);
  });

  it("retains previously published pages after a partial refresh and retries the failing page", async () => {
    const firstPage = "/forum/view-forum/patch-notes";
    let fail = false;
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === firstPage)
        return forum(rows(1000, 30), firstPage + "/page/2");
      if (path === firstPage + "/page/2")
        return fail
          ? new Response(null, { status: 403 })
          : forum(rows(1030, 30));
      return defaultResponse(String(url));
    });
    activate(gggPatch);
    await service.refreshDue();
    for (const size of [20, 25, 30, 35])
      await service.loadMore(requestMore(gggPatch, size));
    fail = true;
    await service.refreshDue({ force: true });
    const failed = service.getView("POE1", "GGG");
    expect(failed.patchNotes.map(({ id }) => id)).toEqual(
      rows(1000, 35).map(({ id }) => gggForumId(id)),
    );
    expect(failed.boards["patch-notes"]).toMatchObject({
      failed: true,
      hasMore: true,
    });
    fetchBoard.mockClear();
    fail = false;
    await service.loadMore(requestMore(gggPatch, 40));
    expect(service.getView("POE1", "GGG").patchNotes).toHaveLength(40);
    expect(
      fetchBoard.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([firstPage + "/page/2"]);

    // Retrying the failed page recovered this board without a full refresh.
    fail = true;
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    await service.refreshDue();
    expect(service.getView("POE1", "GGG").boards["patch-notes"].failed).toBe(
      true,
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it("retains upgraded Kakao news when the added operating notices succeed but the old feed becomes malformed", async () => {
    const source = { ...kakaoPoe1, category: "notice" } as const;
    store.state.items = {
      [key(source)]: [
        {
          id: "321",
          link: "https://poe.kakaogames.com/forum/view-thread/321",
          title: "Already cached",
          date: "December 2, 2026",
          type: "notice",
        },
      ],
    };
    service = new NewsService({ list, article });
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/notice"))
        return forum([{ id: 322, title: "New operating notice" }]);
      if (path.endsWith("/news"))
        return new Response(
          '<table id="view_forum_table"><tr><td class="title"><a href="/unsupported-layout">Existing news</a></td></tr></table>',
        );
      return defaultResponse(String(url));
    });
    activate(source);
    await service.refreshDue();
    const view = service.getView(source.game, source.service);
    expect(view.notices.map(({ title }) => title)).toEqual([
      "New operating notice",
      "Already cached",
    ]);
    expect(view.boards.notice.failed).toBe(true);
  });

  it("shares overlapping cursor requests and drops their updates after a selection change or newer refresh", async () => {
    const firstPage = "/forum/view-forum/patch-notes";
    let delayedPage = Promise.withResolvers<Response>();
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === firstPage)
        return forum(rows(1000, 15), firstPage + "/page/2");
      if (path === firstPage + "/page/2") return delayedPage.promise;
      return defaultResponse(String(url));
    });
    activate(gggPatch);
    await service.refreshDue();
    const request = requestMore(gggPatch, 20);
    const first = service.loadMore(request);
    const repeated = service.loadMore(request);
    service.setSelectedContext(gggPoe2);
    delayedPage.resolve(forum(rows(1015, 5)));
    await expect(Promise.all([first, repeated])).resolves.toEqual([
      false,
      false,
    ]);
    expect(service.getView("POE1", "GGG").patchNotes).toHaveLength(15);
    expect(
      fetchBoard.mock.calls.filter(([url]) =>
        String(url).endsWith(firstPage + "/page/2"),
      ),
    ).toHaveLength(1);
    await service.refreshDue();
    service.setSelectedContext(gggPoe1);
    delayedPage = Promise.withResolvers<Response>();
    const late = service.loadMore(requestMore(gggPatch, 20));
    await service.refreshDue({ force: true });
    delayedPage.resolve(forum(rows(1015, 5)));
    await expect(late).resolves.toBe(false);
    expect(service.getView("POE1", "GGG").patchNotes).toHaveLength(15);
  });

  it("reuses the outstanding board request when switching away and back", async () => {
    const delayed = Promise.withResolvers<Response>();
    let gggPatchRequests = 0;
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url));
      if (
        path.hostname === "www.pathofexile.com" &&
        path.pathname.endsWith("/patch-notes")
      ) {
        gggPatchRequests++;
        return gggPatchRequests === 1 ? delayed.promise : forum([{ id: 9222 }]);
      }
      return defaultResponse(String(url));
    });
    activate(gggPoe1);
    const refresh = service.refreshDue();
    service.setSelectedContext(kakaoPoe1);
    service.setSelectedContext(gggPoe1);
    delayed.resolve(forum([{ id: 9111 }]));
    await refresh;
    expect(
      service.getView("POE1", "GGG").patchNotes.map(({ id }) => id),
    ).toEqual([gggForumId(9111)]);
    expect(gggPatchRequests).toBe(1);
  });

  it("publishes a ready board, completes a second selection independently and caches late results quietly", async () => {
    const delayed = Promise.withResolvers<Response>();
    const updated = vi.fn();
    service.init(updated);
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url));
      if (path.hostname === "www.pathofexile.com") {
        if (path.pathname.endsWith("/patch-notes")) return delayed.promise;
        if (path.pathname.endsWith("/view-forum/news"))
          return forum([{ id: 9210 }]);
      }
      return defaultResponse(String(url));
    });
    activate(gggPoe1);
    const first = service.refreshDue();
    updated.mockClear();
    await vi.advanceTimersByTimeAsync(0);
    expect(updated).toHaveBeenCalled();
    expect(service.getLastUpdatedAt(gggPatch)).toBeNull();
    service.setSelectedContext(kakaoPoe1);
    const completed = vi.fn();
    const second = service.refreshDue().then(completed);
    await vi.advanceTimersByTimeAsync(0);
    expect(completed).toHaveBeenCalledOnce();
    updated.mockClear();
    delayed.resolve(forum([{ id: 9211 }]));
    await Promise.all([first, second]);
    expect(updated).not.toHaveBeenCalled();
    expect(
      service.getView("POE1", "GGG").patchNotes.map(({ id }) => id),
    ).toEqual([gggForumId(9211)]);
  });

  it("can page an unchanged board using the last published revision before a slow sibling finishes", async () => {
    const notice = { ...gggPoe1, category: "notice" } as const;
    const delayed = Promise.withResolvers<Response>();
    let slow = false;
    let published = requestMore(notice, 4);
    service.init(
      () => {
        published = requestMore(notice, 4);
      },
      () => 2,
    );
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/view-forum/news"))
        return forum(rows(700, 2), path + "/page/2");
      if (path.endsWith("/news/page/2")) return forum(rows(702, 2));
      if (slow && path.endsWith("/patch-notes")) return delayed.promise;
      return defaultResponse(String(url));
    });
    activate(gggPoe1);
    await service.refreshDue();
    const first = published.boardRevision;
    slow = true;
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    const next = service.refreshDue();
    await vi.advanceTimersByTimeAsync(0);
    expect(published.boardRevision).toBeGreaterThan(first);
    expect(await service.loadMore(published)).toBe(true);
    expect(service.getView("POE1", "GGG").notices).toHaveLength(4);
    delayed.resolve(forum());
    await next;
  });

  it("keeps a late automatic failure off the newly selected screen", async () => {
    fetchBoard.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await service.fetchNewsList("POE1", "GGG", "patch-notes");
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    const delayed = Promise.withResolvers<Response>();
    fetchBoard.mockImplementation(async (url) =>
      String(url).endsWith("pathofexile.com/forum/view-forum/patch-notes")
        ? delayed.promise
        : defaultResponse(String(url)),
    );
    activate(gggPoe1);
    const old = service.refreshDue();
    service.setSelectedContext(kakaoPoe1);
    await service.refreshDue();
    vi.mocked(console.error).mockClear();
    delayed.resolve(new Response(null, { status: 403 }));
    await old;
    expect(console.error).not.toHaveBeenCalled();
    expect(service.getLastUpdatedAt(gggPatch)).toBeNull();
  });

  it("shares running Kakao event pages and bodies across manual and automatic refreshes, and publishes the final manual timestamp", async () => {
    const shared = Promise.withResolvers<Response>();
    const body = Promise.withResolvers<Response>();
    const last = Promise.withResolvers<Response>();
    const updated = vi.fn();
    service.init(updated);
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/view-forum/event")) return shared.promise;
      if (path.endsWith("/4023119")) return body.promise;
      if (path.endsWith("poe2EaLandingPage")) return last.promise;
      return defaultResponse(String(url));
    });
    activate(kakaoPoe1);
    const automatic = service.refreshDue();
    const manual = service.refreshAllNews();
    await vi.advanceTimersByTimeAsync(0);
    const calls = (end: string) =>
      fetchBoard.mock.calls.filter(([url]) => String(url).endsWith(end));
    expect(calls("/view-forum/event")).toHaveLength(1);
    shared.resolve(
      forum([{ id: 4023119, title: "득템 기운을 찾아라! 이벤트" }]),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("/4023119")).toHaveLength(1);
    body.resolve(
      forumBody(
        "<p>패스 오브 엑자일 2의 정식 출시를 앞두고 진행한 행사입니다.</p>",
      ),
    );
    await automatic;
    await vi.advanceTimersByTimeAsync(10);
    updated.mockClear();
    last.resolve(Response.json({ news: [] }));
    await manual;
    expect(updated).toHaveBeenCalled();
    expect(service.getLatestUpdatedAt()).toBe(Date.now());
    expect(service.getView("POE1", "Kakao Games").events).toHaveLength(0);
    expect(service.getView("POE2", "Kakao Games").events).toHaveLength(0);
  });

  it("keeps scanning the shared event board after an empty filtered page and ignores common eligibility footers", async () => {
    const eventPath = "/forum/view-forum/event";
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === eventPath)
        return forum(
          [
            {
              id: 4023119,
              title: "유배자여, 득템 기운을 찾아라! 이벤트 당첨자 발표",
            },
            { id: 4016240, title: "조나단 디렉터 초청 쇼케이스 토크쇼" },
            {
              id: 2687383,
              title: "패스 오브 엑자일 1&2 이벤트 규약",
              pinned: true,
            },
          ],
          eventPath + "/page/2",
        );
      if (path === eventPath + "/page/2")
        return forum([
          {
            id: 3983200,
            title: "패스 오브 엑자일 1 - 나만의 비밀 공간 이벤트",
          },
        ]);
      if (path.endsWith("/4023119"))
        return forumBody(
          "<p>패스 오브 엑자일 2의 정식 출시를 앞두고 진행한 행사입니다.</p><p>본 이벤트는 패스 오브 엑자일 1&2 이벤트 규약을 따릅니다.</p>",
        );
      if (path.endsWith("/4016240"))
        return forumBody(
          "<p>패스 오브 엑자일 2의 개발을 이끌고 있는 디렉터와 함께 합니다.</p>",
        );
      return defaultResponse(String(url));
    });
    const first = await service.fetchNewsList("POE1", "Kakao Games", "events");
    const second = await service.fetchNewsList("POE2", "Kakao Games", "events");
    expect(first.map(({ id }) => id)).toEqual([
      kakaoForumId(2687383),
      kakaoForumId(3983200),
    ]);
    expect(second).toEqual([]);
  });

  it("attributes only undetermined legacy Kakao events to POE1, respecting explicit games and missing dates", async () => {
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/event"))
        return forum([
          { id: 1, date: "2024. 11. 22.", title: "출시 행사" },
          { id: 2, date: "2024. 11. 12.", title: "팀 파이트 당첨자 안내" },
          { id: 3, date: "2023. 8. 17.", title: "엑자일콘" },
          { id: 4, date: "미상", title: "행사 안내" },
        ]);
      if (path.endsWith("/3"))
        return new Response(
          '<div class="lbox-container">' +
            "행사 소개 ".repeat(300) +
            '</div><div class="lbox-container">패스 오브 엑자일 2 시연</div>',
        );
      if (path.includes("view-thread"))
        return forumBody("이벤트 안내 유의사항 패스 오브 엑자일 2 이벤트 규약");
      return defaultResponse(String(url));
    });
    const ids = async (game: "POE1" | "POE2") =>
      (await service.fetchNewsList(game, "Kakao Games", "events")).map(
        (post) => post.id,
      );
    expect(await ids("POE1")).toEqual([kakaoForumId(2)]);
    expect(await ids("POE2")).toEqual([]);
  });

  it("keeps community event dates and pins, includes home-only events and rejects old forum cards", async () => {
    list.mockImplementation(async (url) => ({
      url,
      next: null,
      rows: [
        "《 그림자 속 보스를 찾아라! 》이벤트 안내",
        "스타터 빌드 콘테스트(with 게이머비누)",
        "패스 오브 엑자일 2 친구 초대 캠페인 안내",
        "정식 출시 기념 Discord 퀘스트 안내",
        "패스 오브 엑자일 2 정식 출시 기념 – PC방 공짜 오픈런!",
        "게임 내 친구 초대 페이지 연결 오류 안내",
        "PC방 혜택 미스터리 박스 오류 안내",
        "패스 오브 엑자일 1 이벤트",
        "콘테스트 점검 안내",
      ].map((title, index) => ({
        href: "/community/post/" + (20260 + index),
        title,
        date: "2026년 12월 21일 오전 9:00:00",
        pinned: index === 0,
      })),
    }));
    fetchBoard.mockImplementation(async () =>
      Response.json({
        news: [
          {
            category: "event",
            title: "그림자 속 보스를 찾아라!",
            link: "https://poe2.kakaogames.com/kr/community/post/20260",
            startDttm: "2026-12-21T02:00:00Z",
          },
          {
            category: "event",
            title: "사전예약 인증 이벤트",
            link: "https://poe.kakaogames.com/forum/view-thread/3999106",
          },
          {
            category: "event",
            title: "프리미엄 PC방 혜택 안내",
            link: "https://poe2.kakaogames.com/community/post/2853",
            startDttm: "2026-12-12T07:30:00Z",
          },
          {
            category: "news",
            title: "일반 공지",
            link: "https://poe2.kakaogames.com/community/post/1442",
          },
        ],
      }),
    );
    const items = await service.fetchNewsList("POE2", "Kakao Games", "events");
    expect(items.map((item) => item.id)).toEqual(
      [20260, 20261, 20262, 20263, 20264, 2853].map(
        (id) => "community:kakao:" + id,
      ),
    );
    expect(items[0]).toMatchObject({
      isSticky: true,
      date: "2026년 12월 21일 오전 9:00:00",
    });
    expect(items.at(-1)?.date).toContain("공식 홈 게시");
    expect(fetchBoard).toHaveBeenCalledTimes(1);
  });

  it("includes GGG's Refer a Friend campaign without mixing in release news", async () => {
    list.mockImplementation(async (url) => ({
      url,
      next: null,
      rows: [
        "Path of Exile 2 Refer a Friend",
        "Path of Exile 2 Full Release - Live Updates",
      ].map((title, i) => ({
        href: "/en/community/post/" + (2204 + i),
        title,
        date: "December 12, 2026",
        pinned: false,
      })),
    }));
    const items = await service.fetchNewsList("POE2", "GGG", "events");
    expect(items.map((item) => item.id)).toEqual(["community:ggg:2204"]);
  });

  it("fills a sparse GGG PoE1 event list from the public news archive without including clearly PoE2-only campaigns", async () => {
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/forum/view-forum/news")
        return forum([
          {
            id: 610,
            title: "Path of Exile 1 Race Event",
            date: "December 8, 2026",
          },
        ]);
      if (path === "/news/archive")
        return new Response(
          '<div class="newsListItem"><h2 class="title"><a href="/forum/view-thread/610">Path of Exile 1 Race Event</a></h2><div class="date">December 8, 2026</div></div>' +
            '<div class="newsListItem"><h2 class="title"><a href="/forum/view-thread/611">New Twitch Drops</a></h2><div class="date">December 7, 2026</div><div class="content">Watch Path of Exile 2 streams.</div></div>' +
            '<div class="pagination"><a href="/news/archive/page/2">Next</a></div>',
        );
      if (path === "/news/archive/page/2")
        return new Response(
          '<div class="newsListItem"><h2 class="title"><a href="/forum/view-thread/612">New Twitch Drops</a></h2><div class="date">December 5, 2026</div><div class="content">Watch Path of Exile 1 streams.</div></div>',
        );
      return defaultResponse(String(url));
    });
    const items = await service.fetchNewsList("POE1", "GGG", "events");
    expect(items.map(({ id }) => id)).toEqual([
      gggForumId(610),
      gggForumId(612),
    ]);
  });

  it("automatically reaches the first qualifying community events after multiple filtered-out pages", async () => {
    list.mockImplementation(async (url, offset) => ({
      url,
      rows:
        offset < 8
          ? [
              {
                href: "/en/community/post/" + (500 + offset),
                title: "Server maintenance",
                date: "December 11, 2026",
                pinned: false,
              },
            ]
          : rows(800, 15).map(({ id }) => ({
              href: "/en/community/post/" + id,
              title: "Path of Exile 2 Race Event " + id,
              date: "December 1, 2026",
              pinned: false,
            })),
      next: offset < 8 ? offset + 1 : null,
    }));
    const items = await service.fetchNewsList("POE2", "GGG", "events");
    expect(items.map(({ id }) => id)).toEqual(
      rows(800, 15).map(({ id }) => "community:ggg:" + id),
    );
    expect(list).toHaveBeenCalledTimes(9);
  });

  it("reports a recently checked empty board as empty after restarting", async () => {
    await service.fetchNewsList("POE1", "GGG", "patch-notes");
    const restarted = new NewsService({ list, article });
    expect(
      restarted.getView("POE1", "GGG").boards["patch-notes"],
    ).toMatchObject({
      revision: 1,
      hasMore: false,
      failed: false,
    });
  });

  it("shares one retry sequence for a recovering community page and never alerts on intermediate errors", async () => {
    list
      .mockRejectedValueOnce(
        Object.assign(new Error("private-url"), {
          code: "ERR_CONNECTION_RESET",
        }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error("private-url"), { name: "TimeoutError" }),
      );
    const notice = service.fetchNewsList("POE2", "GGG", "notice");
    await vi.advanceTimersByTimeAsync(999);
    const events = service.fetchNewsList("POE2", "GGG", "events");
    expect(list).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2000);
    expect(list).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all([notice, events]);
    expect(list).toHaveBeenCalledTimes(3);
    expect(service.getLastUpdatedAt({ ...gggPoe2, category: "notice" })).toBe(
      Date.now(),
    );
    expect(service.getLastUpdatedAt({ ...gggPoe2, category: "events" })).toBe(
      Date.now(),
    );
    expect(console.error).not.toHaveBeenCalled();
    const log = getLogHistory()
      .slice(-12)
      .map(({ content }) => content)
      .join("\n");
    expect(log).toContain("ERR_CONNECTION_RESET");
    expect(log).not.toContain("private-url");
  });

  it("keeps cached boards on timeout and groups only sustained failures at the next automatic check", async () => {
    const events = { ...kakaoPoe2, category: "events" } as const;
    const patch = { ...kakaoPoe2, category: "patch-notes" } as const;
    const now = Date.now();
    store.state.lastUpdatedAt = {
      [key(kakaoNotice)]: now - NEWS_REFRESH_INTERVAL,
      [key(events)]: now - NEWS_REFRESH_INTERVAL + 12_000,
      [key(patch)]: now - NEWS_REFRESH_INTERVAL + 61_000,
    };
    store.state.items = {
      [key(kakaoNotice)]: [
        {
          id: "community:kakao:911",
          feedId: "community:announcement",
          title: "Cached notice",
          link: "https://poe2.kakaogames.com/community/post/911",
          type: "notice",
          date: "2026-12-10",
        },
      ],
    };
    service = new NewsService({ list, article });
    list.mockRejectedValue(
      Object.assign(new Error("private-url"), { name: "TimeoutError" }),
    );
    activate(kakaoPoe2);
    expect(service.nextAutomaticRefreshAt()).toBe(now + 12_000);
    await vi.advanceTimersByTimeAsync(11_999);
    await service.refreshDue();
    expect(list).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const refresh = service.refreshDue();
    await vi.advanceTimersByTimeAsync(2999);
    expect(console.error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await refresh;
    expect(list).toHaveBeenCalledTimes(3);
    expect(console.error).not.toHaveBeenCalled();
    expect(
      service.getView("POE2", "Kakao Games").notices.map((item) => item.id),
    ).toContain("community:kakao:911");
    expect(service.getLastUpdatedAt(kakaoNotice)).toBe(
      now - NEWS_REFRESH_INTERVAL,
    );
    expect(service.nextAutomaticRefreshAt()).toBe(now + 61_000);
    await service.refreshDue();
    expect(list).toHaveBeenCalledTimes(3);

    // Patch notes time out for the first time while both other boards fail again.
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    const second = service.refreshDue();
    await vi.advanceTimersByTimeAsync(3000);
    await second;
    expect(console.error).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[NEWS_REFRESH]"),
      "POE2 카카오게임즈 공지사항: 요청 시간이 초과되었습니다.\nPOE2 카카오게임즈 이벤트: 요청 시간이 초과되었습니다.",
    );
  });

  it("pauses automatic retries when hidden, but keeps a shared transfer needed by another board", async () => {
    let events = 0;
    fetchBoard.mockImplementation(async (url) => {
      if (String(url).endsWith("/event") && ++events === 1)
        return new Response(null, { status: 503 });
      return defaultResponse(String(url));
    });
    list.mockRejectedValue(
      Object.assign(new Error("offline"), {
        code: "ERR_INTERNET_DISCONNECTED",
      }),
    );
    activate(kakaoPoe2);
    const automatic = service.refreshDue();
    await vi.advanceTimersByTimeAsync(100);
    const other = service.fetchNewsList("POE1", "Kakao Games", "events");
    expect(events).toBe(1);
    service.setActive(false);
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all([automatic, other]);
    expect(events).toBe(2);
    expect(list).toHaveBeenCalledTimes(2);
    expect(service.getLastUpdatedAt(kakaoNotice)).toBeNull();
    expect(
      service.getLastUpdatedAt({ ...kakaoPoe1, category: "events" }),
    ).not.toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("reopens a cancelled shared page when focus returns before another board finishes", async () => {
    const patch = Promise.withResolvers<void>();
    let announcements = 0;
    list.mockImplementation(async (url) => {
      if (url.includes("/patch-notes/")) await patch.promise;
      if (url.includes("/announcement/") && ++announcements === 1)
        throw Object.assign(new Error("lost"), {
          code: "ERR_CONNECTION_RESET",
        });
      return { rows: [], url, next: null };
    });
    activate(kakaoPoe2);
    const pending = service.refreshDue();
    await vi.advanceTimersByTimeAsync(100);
    service.setActive(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(announcements).toBe(1);
    activate(kakaoPoe2);
    await vi.advanceTimersByTimeAsync(0);
    patch.resolve();
    await pending;
    expect(announcements).toBe(2);
    expect(service.getLastUpdatedAt(kakaoNotice)).not.toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(["automatic", "manual"])(
    "drops completed errors and pending retries on stop during a %s refresh",
    async (mode) => {
      list.mockImplementation(async (url) => {
        if (url.includes("patch-notes") && url.includes("kakaogames.com"))
          throw Object.assign(new Error("offline"), {
            code: "ERR_INTERNET_DISCONNECTED",
          });
        throw new Error("private-url");
      });
      if (mode === "automatic") activate(kakaoPoe2);
      const pending =
        mode === "manual" ? service.refreshAllNews() : service.refreshDue();
      await vi.advanceTimersByTimeAsync(100);
      expect(service.getView("POE2", "Kakao Games").boards.notice.failed).toBe(
        true,
      );
      const attempts = list.mock.calls.length;
      service.stop();
      await vi.advanceTimersByTimeAsync(3000);
      await pending;
      expect(list).toHaveBeenCalledTimes(attempts);
      expect(console.error).not.toHaveBeenCalled();
    },
  );

  it("logs a sanitized first failure and throttles automatic retries without blocking manual checks", async () => {
    const patch = Promise.withResolvers<Response>();
    let patchPending = true;
    const denied = new Response(null, { status: 403 });
    Object.defineProperties(denied, {
      url: {
        value:
          "https://fixture-user:fixture-password@forum.example.test/private-path?session=fixture-token",
      },
      redirected: { value: true },
    });
    const onUpdated = vi.fn();
    const notice = { ...gggPoe1, category: "notice" } as const;
    seedBoard(notice, [{ id: 900 }]);
    service = new NewsService({ list, article });
    fetchBoard.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/view-forum/news")) return denied;
      if (path.endsWith("/patch-notes") && patchPending) return patch.promise;
      return defaultResponse(String(url));
    });
    service.init(onUpdated);
    activate(gggPoe1);
    onUpdated.mockClear();
    const refresh = service.refreshDue();
    const read = service.fetchNewsList("POE1", "GGG", "notice");
    await vi.advanceTimersByTimeAsync(0);
    expect(console.error).not.toHaveBeenCalled();
    expect(onUpdated).toHaveBeenCalled();
    expect(service.getView("POE1", "GGG").boards.notice.failed).toBe(true);
    onUpdated.mockClear();
    patch.resolve(forum([{ id: 911 }]));
    patchPending = false;
    expect(await refresh).toBe(true);
    expect(await read).toEqual([
      expect.objectContaining({ id: gggForumId(900) }),
    ]);
    expect(service.getLastUpdatedAt(notice)).toBeNull();
    expect(service.getLastUpdatedAt(gggPatch)).toBe(Date.now());
    expect(console.error).not.toHaveBeenCalled();
    expect(onUpdated).toHaveBeenCalledOnce();
    const logs = getLogHistory()
      .slice(-12)
      .map(({ content }) => content)
      .join("\n");
    expect(logs).toContain("host=forum.example.test, redirected=true");
    expect(logs).not.toMatch(/fixture-(user|password|token)|private-path/);
    fetchBoard.mockClear();
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL - 1);
    await service.refreshDue();
    expect(fetchBoard).not.toHaveBeenCalled();
    await Promise.all([service.refreshAllNews(), service.refreshAllNews()]);
    expect(console.error).not.toHaveBeenCalled();
    expect(
      fetchBoard.mock.calls.some(([url]) =>
        String(url).endsWith("/view-forum/news"),
      ),
    ).toBe(true);
    expect(
      fetchBoard.mock.calls.filter(
        ([url]) =>
          String(url) === "https://www.pathofexile.com/forum/view-forum/news",
      ),
    ).toHaveLength(1);
  });

  it("alerts once per outage across manual and automatic refreshes and resets after success", async () => {
    const start = Date.now();
    const url = "https://www.pathofexile.com/forum/view-forum/patch-notes";
    let offline = true;
    fetchBoard.mockImplementation(async (target) =>
      offline && String(target) === url
        ? new Response(null, { status: 403 })
        : defaultResponse(String(target)),
    );
    const read = () => service.fetchNewsList("POE1", "GGG", "patch-notes");
    await read();
    vi.setSystemTime(start + 30 * 60_000 - 1);
    await service.refreshAllNews();
    expect(console.error).not.toHaveBeenCalled();
    vi.setSystemTime(start + 30 * 60_000);
    await Promise.all([service.refreshAllNews(), service.refreshAllNews()]);
    expect(console.error).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[NEWS_REFRESH]"),
      "POE1 GGG 패치노트: 접근이 거부되었습니다 (HTTP 403)",
    );
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    await read();
    expect(console.error).toHaveBeenCalledOnce();
    offline = false;
    await service.refreshAllNews();
    expect(service.getLastUpdatedAt(gggPatch)).toBe(Date.now());
    offline = true;
    await service.refreshAllNews();
    expect(console.error).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    await read();
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("does not treat two isolated failures separated by hours without checks as continuous", async () => {
    fetchBoard.mockImplementation(
      async () => new Response(null, { status: 403 }),
    );
    const read = () => service.fetchNewsList("POE1", "GGG", "patch-notes");
    await read();
    vi.setSystemTime(Date.now() + 6 * 60 * 60_000);
    await read();
    expect(console.error).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    await read();
    expect(console.error).toHaveBeenCalledOnce();
  });

  it("retries transient network and HTTP errors but does not repeat a permanent denial", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchBoard
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValue(new Response(null, { status: 501 }));
    const pending = service.fetchNewsList("POE1", "GGG", "patch-notes");
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchBoard).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchBoard).toHaveBeenCalledTimes(2);
    expect(console.error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1001);
    expect(await pending).toEqual([]);
    expect(fetchBoard).toHaveBeenCalledTimes(3);
    expect(timeout).toHaveBeenCalledWith(30_000);
    expect(console.error).not.toHaveBeenCalled();
    expect(service.getView("POE1", "GGG").boards["patch-notes"].failed).toBe(
      true,
    );
  });
});
