import { describe, it, expect, vi, beforeEach, afterEach, Mock } from "vitest";

import { NEWS_REFRESH_INTERVAL } from "../../shared/news-config";
import { NewsService } from "../services/NewsService";
import { getLogHistory } from "../utils/logger";

const storeMocks = vi.hoisted(() => ({
  persisted: null as Record<string, unknown> | null,
  failWrite: false,
}));

// Mock fetch and electron-store
vi.stubGlobal("fetch", vi.fn());

vi.mock("electron-store", () => {
  return {
    default: class {
      data: Record<string, unknown> = {};
      constructor(options: { defaults?: Record<string, unknown> }) {
        storeMocks.persisted ??= options.defaults
          ? JSON.parse(JSON.stringify(options.defaults))
          : {};
        this.data = storeMocks.persisted!;
      }
      get(key: string) {
        return this.data[key];
      }
      set(key: string, value: unknown) {
        if (storeMocks.failWrite) throw new Error("fixture save failed");
        this.data[key] = value;
      }
    },
  };
});

describe("NewsService", () => {
  let service: NewsService;

  beforeEach(() => {
    vi.mocked(fetch).mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-07T00:00:00.000Z"));
    storeMocks.persisted = null;
    storeMocks.failWrite = false;
    service = new NewsService();
  });

  afterEach(() => {
    service.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const mockForumHtml = (id: string, title: string) => `
    <table class="forumTable">
      <tr class="headerRow"><th>Title</th></tr>
      <tr>
        <td class="title"><a class="title" href="/forum/view-thread/${id}">${title}</a></td>
        <td class="postBy"><div class="post_date">, Jan 01, 2024</div></td>
      </tr>
    </table>
  `;

  const mockNewsFetches = () => {
    (globalThis.fetch as Mock).mockImplementation((url: string) => {
      if (url.includes("notice/list.json")) {
        return Promise.resolve(
          Response.json([
            {
              title: "Dev Notice",
              url: "https://example.com/notice/dev.md",
              date: "2026-06-07",
              priority: true,
            },
          ]),
        );
      }

      const id = url.includes("2212") ? "patch-1" : "notice-1";
      const title = url.includes("2212") ? "Patch Note" : "Notice";
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve(mockForumHtml(id, title)),
      });
    });
  };

  const source = { game: "POE2", service: "GGG", category: "notice" } as const;
  const seedPosts = (
    ids: string[],
    category = "notice",
    game = "POE2",
    channel = "GGG",
  ) => {
    const data = storeMocks.persisted!;
    (data.items as Record<string, unknown>)[`${channel}-${game}-${category}`] =
      ids.map((id) => ({
        id,
        title: `Title ${id}`,
        link: `https://example.com/${id}`,
        date: "2026-10-22",
        type: category,
        isSticky: id === "pinned",
        isNew: false, // Deliberately stale cache flag must not be authoritative.
      }));
    const updated = data.lastUpdatedAt as Record<string, number>;
    updated[`${channel}-${game}-notice`] = Date.now();
    updated[`${channel}-${game}-patch-notes`] = Date.now();
    updated["dev-notice"] = Date.now();
  };
  const activate = () => {
    service.setSelectedContext(source);
    service.setActive(true);
    return service.getView("POE2", "GGG");
  };

  it("keeps actually displayed titles NEW until the next activation and never consumes unseen titles", () => {
    seedPosts(["pinned", "outside"]);
    const hidden = service.getView("POE2", "GGG");
    expect(
      service.reportDisplayed({ ...source, ...hidden, ids: ["pinned"] }),
    ).toBe(false);
    const first = activate();
    expect(
      service.reportDisplayed({
        ...source,
        ...first,
        ids: ["pinned", "not-cached"],
      }),
    ).toBe(true);
    expect(
      service.getView("POE2", "GGG").notices.map((item) => item.isNew),
    ).toEqual([true, true]);
    service.setActive(true); // duplicate show/focus and renderer cache queries retain the same generation.
    expect(service.getView("POE2", "GGG").generation).toBe(first.generation);
    seedPosts(["pinned", "outside", "arrived"]);
    expect(
      service.getView("POE2", "GGG").notices.map((item) => item.isNew),
    ).toEqual([true, true, true]);
    service.setActive(false);
    expect(
      service.reportDisplayed({ ...source, ...first, ids: ["outside"] }),
    ).toBe(false);
    const second = activate();
    expect(second.notices.map((item) => item.isNew)).toEqual([
      false,
      true,
      true,
    ]);
    expect(
      service.reportDisplayed({ ...source, ...first, ids: ["outside"] }),
    ).toBe(false);
  });

  it("scopes direct reads and rejects reports from a previous selection even after switching back", () => {
    seedPosts(["same-id"]);
    seedPosts(["same-id"], "patch-notes");
    seedPosts(["same-id"], "notice", "POE1");
    const first = activate();
    service.setSelectedContext({ game: "POE1", service: "GGG" });
    expect(
      service.reportDisplayed({ ...source, ...first, ids: ["same-id"] }),
    ).toBe(false);
    service.setSelectedContext(source);
    expect(
      service.reportDisplayed({ ...source, ...first, ids: ["same-id"] }),
    ).toBe(false);
    expect(service.getView("POE2", "GGG").notices[0].isNew).toBe(true);
    service.markAsRead("same-id", source);
    expect(service.getView("POE2", "GGG").notices[0].isNew).toBe(false);
    expect(service.getView("POE2", "GGG").patchNotes[0].isNew).toBe(true);
    expect(service.getView("POE1", "GGG").notices[0].isNew).toBe(true);
  });

  it("retains persisted scoped/pinned and legacy history across process restart without clearing unseen posts", () => {
    seedPosts(["pinned", "legacy", "unseen"]);
    storeMocks.persisted!.lastReadIds = ["legacy"];
    // A current cached pinned identity survives pruning of older history.
    storeMocks.persisted!.readKeys = [
      JSON.stringify(["GGG-POE2-notice", "pinned"]),
      ...Array.from({ length: 210 }, (_, index) => `old-${index}`),
    ];
    const first = activate();
    service.reportDisplayed({ ...source, ...first, ids: ["pinned"] });
    const restarted = new NewsService();
    restarted.setSelectedContext(source);
    restarted.setActive(true);
    expect(
      restarted.getView("POE2", "GGG").notices.map((item) => item.isNew),
    ).toEqual([false, false, true]);
    expect(storeMocks.persisted!.lastReadIds).toEqual(["legacy"]);
    restarted.stop();
  });

  it("leaves a title NEW after a failed persistence write and a later activation", () => {
    seedPosts(["not-saved"]);
    const first = activate();
    storeMocks.failWrite = true;
    expect(
      service.reportDisplayed({ ...source, ...first, ids: ["not-saved"] }),
    ).toBe(false);
    storeMocks.failWrite = false;
    service.setActive(false);
    expect(activate().notices[0].isNew).toBe(true);
  });

  it("should fetch news list correctly from GGG", async () => {
    const mockHtml = `
      <table class="forumTable">
        <tr class="headerRow"><th>Title</th></tr>
        <tr>
          <td class="title"><a class="title" href="/forum/view-thread/12345">Test Title</a></td>
          <td class="postBy"><div class="post_date">, Jan 01, 2024</div></td>
        </tr>
      </table>
    `;

    (globalThis.fetch as Mock).mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(mockHtml),
    });

    const items = await service.fetchNewsList("POE2", "GGG", "notice");

    expect(items.length).toBe(1);
    expect(items[0].title).toBe("Test Title");
    expect(items[0].link).toBe(
      "https://www.pathofexile.com/forum/view-thread/12345",
    );
    expect(items[0].id).toBe("12345");
  });

  it("decodes HTML entities in forum titles", async () => {
    (globalThis.fetch as Mock).mockResolvedValue({
      ok: true,
      text: () =>
        Promise.resolve(
          mockForumHtml(
            "3990149",
            "패스 오브 엑자일 1&amp;2 패키지 상품 가격 조정 안내",
          ),
        ),
    });

    const items = await service.fetchNewsList("POE2", "Kakao Games", "notice");

    expect(items[0].title).toBe(
      "패스 오브 엑자일 1&2 패키지 상품 가격 조정 안내",
    );
  });

  it("falls back to Kakao maintenance info when forum fetch redirects to inspection", async () => {
    (globalThis.fetch as Mock).mockResolvedValue({
      ok: true,
      url: "https://pathofexile.kakaogames.com/inspection",
      text: () =>
        Promise.resolve(`
          <div class="construction__data">
            <ul>
              <li><div><strong>점검시간</strong><div>2026년 06월 17일 07:00 ~ 06월 17일 10:00</div></div></li>
              <li><div><strong>점검내용</strong><div>카카오게임즈 서비스 전환을 위한 점검</div></div></li>
            </ul>
          </div>
        `),
    });

    const items = await service.fetchNewsList("POE2", "Kakao Games", "notice");

    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("카카오게임즈 점검 안내");
    expect(items[0].link).toBe("https://pathofexile.kakaogames.com/inspection");
    expect(items[0].date).toBe("2026년 06월 17일");
    expect(service.getContentFromCache(items[0].id)).toContain("점검내용");
  });

  it("should fetch post content correctly", async () => {
    const mockHtml = `
      <div class="forumPost">
        <div class="content">This is the <p>patch note</p> content.</div>
      </div>
    `;

    (globalThis.fetch as Mock).mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(mockHtml),
    });

    const link = "https://www.pathofexile.com/forum/view-thread/12345";
    const content = await service.fetchNewsContent("12345", link);

    expect(content).toContain("This is the <p>patch note</p> content.");
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 404 }));
    await expect(service.fetchNewsContent("12345", link)).resolves.toBe(
      content,
    );
  });

  it("refreshes due forum news and developer notices on one schedule", async () => {
    const onUpdated = vi.fn();
    mockNewsFetches();
    service.setActive(true);
    service.init(onUpdated);

    await service.refreshDue({
      game: "POE2",
      service: "GGG",
      reason: "test",
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    expect(onUpdated).toHaveBeenCalled();
    expect(service.getCacheItems("GGG-POE2-notice")[0].title).toBe("Notice");
    expect(service.getCacheItems("GGG-POE2-patch-notes")[0].title).toBe(
      "Patch Note",
    );
    expect(service.getCacheItems("dev-notice")[0].title).toBe("Dev Notice");
    expect(service.getLastUpdatedAt("GGG-POE2-notice")).toBe(Date.now());
    expect(service.getLastUpdatedAt("GGG-POE2-patch-notes")).toBe(Date.now());
    expect(service.getLastUpdatedAt("dev-notice")).toBe(Date.now());

    (globalThis.fetch as Mock).mockClear();
    onUpdated.mockClear();

    await service.refreshDue({
      game: "POE2",
      service: "GGG",
      reason: "not-due",
    });

    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(onUpdated).not.toHaveBeenCalled();

    vi.setSystemTime(new Date(Date.now() + NEWS_REFRESH_INTERVAL));
    const unchangedDueRefresh = await service.refreshDue({
      game: "POE2",
      service: "GGG",
      reason: "due-again",
    });

    expect(unchangedDueRefresh).toBe(false);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    expect(onUpdated).toHaveBeenCalled();
    expect(service.getLastUpdatedAt("GGG-POE2-notice")).toBe(Date.now());
  });

  it("manually refreshes all news sources before the scheduled interval", async () => {
    const onUpdated = vi.fn();
    mockNewsFetches();
    service.setActive(true);
    service.init(onUpdated);

    const changed = await service.refreshAllNews();

    expect(changed).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(9);
    expect(onUpdated).toHaveBeenCalled();
    expect(service.getCacheItems("GGG-POE2-notice")[0].title).toBe("Notice");
    expect(service.getCacheItems("GGG-POE2-patch-notes")[0].title).toBe(
      "Patch Note",
    );
    expect(service.getCacheItems("dev-notice")[0].title).toBe("Dev Notice");
    expect(service.getLastUpdatedAt("GGG-POE2-notice")).toBe(Date.now());
    expect(service.getLastUpdatedAt("GGG-POE2-patch-notes")).toBe(Date.now());
    expect(service.getLastUpdatedAt("Kakao Games-POE1-patch-notes")).toBe(
      Date.now(),
    );
    expect(service.getLastUpdatedAt("dev-notice")).toBe(Date.now());

    (globalThis.fetch as Mock).mockClear();
    onUpdated.mockClear();
    vi.setSystemTime(new Date(Date.now() + 1000));

    const unchanged = await service.refreshAllNews();

    expect(unchanged).toBe(false);
    expect(globalThis.fetch).toHaveBeenCalledTimes(9);
    expect(onUpdated).toHaveBeenCalled();
    expect(service.getLastUpdatedAt("GGG-POE2-notice")).toBe(Date.now());
    expect(service.getLastUpdatedAt("GGG-POE2-patch-notes")).toBe(Date.now());
    expect(service.getLastUpdatedAt("Kakao Games-POE1-patch-notes")).toBe(
      Date.now(),
    );
    expect(service.getLastUpdatedAt("dev-notice")).toBe(Date.now());
  });

  it("loads the configured selection on focus and refreshes a changed selection while active", async () => {
    const onUpdated = vi.fn();
    mockNewsFetches();
    service.init(onUpdated);

    service.setSelectedContext(source);
    service.getView("POE1", "GGG"); // Renderer can read its default before config arrives.
    const refreshedWhileInactive = await service.refreshDue({
      reason: "timer",
    });

    expect(refreshedWhileInactive).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();

    onUpdated.mockClear();
    service.setActive(true);
    await vi.waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(2));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(
      new Set(vi.mocked(fetch).mock.calls.map(([url]) => String(url))),
    ).toEqual(
      new Set([
        "https://nerdhead-lab.github.io/POE2-unofficial-launcher/notice/list.json",
        "https://www.pathofexile.com/forum/view-forum/2211",
        "https://www.pathofexile.com/forum/view-forum/2212",
      ]),
    );
    const initial = service.getView("POE2", "GGG");
    expect(initial.notices[0].title).toBe("Notice");
    expect(initial.patchNotes[0].title).toBe("Patch Note");
    expect(service.getCacheItems("dev-notice")[0].title).toBe("Dev Notice");

    vi.mocked(fetch).mockClear();
    onUpdated.mockClear();
    service.setSelectedContext({ game: "POE1", service: "Kakao Games" });
    await vi.waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(2));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      new Set(vi.mocked(fetch).mock.calls.map(([url]) => String(url))),
    ).toEqual(
      new Set([
        "https://poe.kakaogames.com/forum/view-forum/news",
        "https://poe.kakaogames.com/forum/view-forum/patch-notes",
      ]),
    );
    const switched = service.getView("POE1", "Kakao Games");
    expect(switched.active).toBe(true);
    expect(switched.notices).toHaveLength(1);
    expect(switched.patchNotes).toHaveLength(1);
  });

  it("reports one grouped failure after the successful board settles, retaining the failed board cache", async () => {
    const onUpdated = vi.fn();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const patch = Promise.withResolvers<Response>();
    const denied = new Response("fixture-private-response", { status: 403 });
    Object.defineProperties(denied, {
      url: {
        value:
          "https://fixture-user:fixture-password@forum.example.test/private-path?session=fixture-token",
      },
      redirected: { value: true },
    });
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (String(url).endsWith("/news2")) return denied;
      if (String(url).endsWith("/patch-notes2")) return patch.promise;
      return Response.json({ unexpected: true });
    });
    seedPosts(["old-notice"], "notice", "POE2", "Kakao Games");
    const lastNoticesSuccess = Date.now();
    vi.setSystemTime(lastNoticesSuccess + NEWS_REFRESH_INTERVAL);
    service.init(onUpdated);
    service.setActive(true, { game: "POE2", service: "Kakao Games" });
    onUpdated.mockClear();
    const refresh = service.refreshDue();
    const read = service.fetchNewsList("POE2", "Kakao Games", "notice");

    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(consoleError).not.toHaveBeenCalled();
    expect(onUpdated).not.toHaveBeenCalled();

    patch.resolve(new Response(mockForumHtml("2001", "New patch")));
    await expect(refresh).resolves.toBe(true);
    await expect(read).resolves.toEqual([
      expect.objectContaining({ id: "old-notice" }),
    ]);
    expect(service.getLastUpdatedAt("Kakao Games-POE2-notice")).toBe(
      lastNoticesSuccess,
    );
    expect(service.getLastUpdatedAt("dev-notice")).toBe(lastNoticesSuccess);
    expect(service.getLastUpdatedAt("Kakao Games-POE2-patch-notes")).toBe(
      Date.now(),
    );
    expect(service.getCacheItems("Kakao Games-POE2-patch-notes")[0].id).toBe(
      "2001",
    );
    expect(onUpdated).toHaveBeenCalledOnce();
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("[NEWS_REFRESH]"),
      "개발자 공지사항: 개발자 공지 응답 형식을 읽을 수 없습니다.\nPOE2 카카오게임즈 공지사항: 접근이 거부되었습니다 (HTTP 403)",
    );
    const logs = getLogHistory()
      .slice(-15)
      .map(({ content }) => content)
      .join("\n");
    expect(logs).toContain(
      "Kakao Games-POE2-notice, HTTP 403, host=forum.example.test, redirected=true",
    );
    expect(logs).not.toMatch(
      /fixture-(user|password|token|private-response)|private-path/,
    );
  });

  it("keeps the same request batch through overlapping focus, reads and late manual refreshes", async () => {
    const onUpdated = vi.fn();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const firstPatch = Promise.withResolvers<Response>();
    const manualPatch = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/2211")) return new Response(null, { status: 403 });
      if (path.endsWith("/news2")) return new Response(null, { status: 404 });
      if (path.endsWith("/2212")) return firstPatch.promise;
      if (path.endsWith("/patch-notes2")) return manualPatch.promise;
      if (path.endsWith("/list.json"))
        return Response.json([{ title: "Dev notice" }]);
      return new Response(mockForumHtml("other", "Other board"));
    });
    service.init(onUpdated);
    service.setActive(true, { ...source, reason: "show" });
    service.setActive(true, { ...source, reason: "focus" });
    onUpdated.mockClear();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(3);

    const manual = service.refreshAllNews();
    const repeatedManual = service.refreshAllNews();
    const read = service.fetchNewsList("POE2", "GGG", "patch-notes");
    firstPatch.resolve(new Response(mockForumHtml("2002", "First patch")));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(consoleError).not.toHaveBeenCalled();
    expect(onUpdated).not.toHaveBeenCalled();

    manualPatch.resolve(
      new Response(mockForumHtml("manual-patch", "Manual patch")),
    );
    await expect(Promise.all([manual, repeatedManual])).resolves.toEqual([
      true,
      true,
    ]);
    await expect(read).resolves.toEqual([
      expect.objectContaining({ id: "2002" }),
    ]);
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("[NEWS_REFRESH]"),
      "POE2 GGG 공지사항: 접근이 거부되었습니다 (HTTP 403)\nPOE2 카카오게임즈 공지사항: 요청이 실패했습니다 (HTTP 404)",
    );
    expect(onUpdated).toHaveBeenCalledOnce();
  });

  it("respects a failed board's 30-minute cooldown and lets manual refresh bypass it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let denied = true;
    vi.mocked(fetch).mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/2211") && denied)
        return new Response(null, { status: 403 });
      if (path.endsWith("/list.json")) return Response.json([]);
      return new Response(mockForumHtml("2003", "Forum post"));
    });
    seedPosts(["old"]);
    vi.setSystemTime(Date.now() + NEWS_REFRESH_INTERVAL);
    service.setActive(true, source);
    await service.refreshDue();
    vi.mocked(fetch).mockClear();

    vi.setSystemTime(Date.now() + 1000);
    await expect(service.refreshDue()).resolves.toBe(false);
    await expect(
      service.fetchNewsList("POE2", "GGG", "notice"),
    ).resolves.toEqual([expect.objectContaining({ id: "old" })]);
    expect(fetch).not.toHaveBeenCalled();
    await service.refreshAllNews();
    expect(fetch).toHaveBeenCalledTimes(9);

    const failedAt = Date.now();
    vi.mocked(fetch).mockClear();
    vi.setSystemTime(failedAt + NEWS_REFRESH_INTERVAL - 1);
    await service.refreshDue();
    expect(fetch).not.toHaveBeenCalled();

    denied = false;
    vi.setSystemTime(failedAt + NEWS_REFRESH_INTERVAL);
    await expect(service.refreshDue()).resolves.toBe(true);
    expect(service.getCacheItems(source)[0].id).toBe("2003");
    expect(service.getLastUpdatedAt(source)).toBe(Date.now());
  });

  it("retries transient HTTP and network failures with a delay, and stops immediately for 501 and 505", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const disconnected = new Response();
    vi.spyOn(disconnected, "text").mockRejectedValue(
      new TypeError("socket closed"),
    );
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(disconnected)
      .mockResolvedValue(new Response(null, { status: 429 }));
    const read = service.fetchNewsList("POE2", "GGG", "notice");

    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(consoleError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1001);
    await expect(read).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("[NEWS_REFRESH]"),
      "POE2 GGG 공지사항: 요청이 실패했습니다 (HTTP 429)",
    );

    vi.mocked(fetch)
      .mockClear()
      .mockResolvedValueOnce(new Response(null, { status: 501 }))
      .mockResolvedValue(new Response(null, { status: 505 }));
    const unsupported = Promise.all([
      service.fetchNewsList("POE2", "GGG", "patch-notes"),
      service.fetchNewsList("POE1", "GGG", "notice"),
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(consoleError).toHaveBeenLastCalledWith(
      expect.stringContaining("[NEWS_REFRESH]"),
      "POE2 GGG 패치노트: 요청이 실패했습니다 (HTTP 501)\nPOE1 GGG 공지사항: 요청이 실패했습니다 (HTTP 505)",
    );
    await expect(unsupported).resolves.toEqual([[], []]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
