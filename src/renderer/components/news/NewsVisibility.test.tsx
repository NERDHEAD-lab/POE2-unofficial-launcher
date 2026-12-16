import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NewsDashboard from "./NewsDashboard";
import NewsSection from "./NewsSection";
import { normalizeNewsKeywordPreferences } from "../../../shared/news-keywords";

import type { NewsSource, NewsViewSnapshot } from "../../../shared/types";

type Observer = {
  callback: IntersectionObserverCallback;
  rootMargin?: string;
  targets: Element[];
  disconnected: boolean;
};
const source = { game: "POE2", service: "GGG", category: "notice" } as const;
const finished = { revision: 1, hasMore: false, failed: false };
const view: NewsViewSnapshot = {
  ...source,
  generation: 4,
  selectionRevision: 7,
  revision: 10,
  active: true,
  notices: ["visible", "outside"].map((id) => ({
    id,
    title: id,
    link: "https://example.com/" + id,
    date: "today",
    type: "notice",
    isNew: true,
  })),
  patchNotes: [],
  events: [],
  boards: { notice: finished, "patch-notes": finished, events: finished },
};

describe("news title display reports", () => {
  let root: Root;
  let container: HTMLDivElement;
  let observers: Observer[];
  const report = vi.fn().mockResolvedValue(true);
  const send = (observer: Observer, visible: boolean) =>
    observer.callback(
      observer.targets.map((target) => ({
        target,
        isIntersecting: visible && target.textContent?.includes("visible"),
        intersectionRect: {
          width: visible ? 100 : 0,
          height: visible ? 20 : 0,
        },
      })) as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
  const render = (
    enabled: boolean,
    snapshot = view,
    board: NewsSource = source,
  ) =>
    act(async () => {
      root.render(
        <NewsSection
          title="공지사항"
          items={snapshot.notices}
          forumUrl=""
          openMode="modal"
          onShowModal={vi.fn()}
          wide={false}
          initialCount={15}
          loadMoreCount={5}
          visibilityEnabled={enabled}
          newsView={snapshot}
          source={board}
        />,
      );
    });

  beforeEach(() => {
    window.localStorage.clear();
    observers = [];
    report.mockClear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        state: Observer;
        constructor(
          callback: IntersectionObserverCallback,
          options?: IntersectionObserverInit,
        ) {
          this.state = {
            callback,
            rootMargin: options?.rootMargin,
            targets: [],
            disconnected: false,
          };
          observers.push(this.state);
        }
        observe(target: Element) {
          this.state.targets.push(target);
        }
        disconnect() {
          this.state.disconnected = true;
        }
      },
    );
    window.electronAPI = {
      reportNewsDisplayed: report,
    } as unknown as typeof window.electronAPI;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("shows the full title only when the rendered text is clipped and dismisses it on list scroll", async () => {
    await render(false);
    const row = container.querySelector<HTMLElement>(".news-item-container")!;
    const title = row.querySelector<HTMLElement>(".news-item-title")!;
    const tip = row.querySelector<HTMLElement>('[role="tooltip"]')!;
    const show = vi.fn();
    const hide = vi.fn();
    Object.assign(tip, { showPopover: show, hidePopover: hide });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const renderedWidth = 127.8125;
    const range = document.createRange();
    Object.assign(range, {
      getBoundingClientRect: () => DOMRect.fromRect({ width: renderedWidth }),
    });
    const rangeFactory = vi
      .spyOn(document, "createRange")
      .mockReturnValue(range);
    const titleBox = vi.spyOn(title, "getBoundingClientRect");
    titleBox.mockReturnValue(DOMRect.fromRect({ width: renderedWidth }));
    const point = (type: string) =>
      act(() => {
        title.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerType: "mouse" }),
        );
      });

    point("pointerover");
    expect(show).not.toHaveBeenCalled();
    point("pointerout");
    titleBox.mockReturnValue(DOMRect.fromRect({ width: renderedWidth - 0.25 }));
    point("pointerover");
    expect(show).toHaveBeenCalledOnce();
    expect(tip.textContent).toBe(view.notices[0].title);
    act(() => {
      container.querySelector(".news-list")!.dispatchEvent(new Event("scroll"));
    });
    expect(hide).toHaveBeenCalledOnce();
    rangeFactory.mockRestore();
  });

  it("reports only a title intersecting the scrollport, and drops a late observer report after a modal blocks it", async () => {
    await render(true);
    const observer = observers[0];
    send(observer, false);
    expect(report).not.toHaveBeenCalled();
    send(observer, true);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        ...source,
        generation: 4,
        selectionRevision: 7,
        ids: ["visible"],
      }),
    );
    report.mockClear();
    await render(false);
    expect(observer.disconnected).toBe(true);
    send(observer, true);
    expect(report).not.toHaveBeenCalled();
  });

  it("does not observe inactive or loading views, and begins observing after that barrier clears", async () => {
    await render(true, { ...view, active: false });
    expect(observers).toHaveLength(0);
    await render(false);
    expect(observers).toHaveLength(0);
    await render(true);
    send(observers[0], true);
    expect(report).toHaveBeenCalledOnce();
  });

  it("starts with pins expanded and only reports visible titles after collapsing them", async () => {
    const pinned = {
      ...view.notices[0],
      id: "visible-pin",
      title: "visible pin",
      isSticky: true,
    };
    await render(true, { ...view, notices: [pinned, ...view.notices] });
    const summary = container.querySelector<HTMLButtonElement>(
      "button[aria-expanded=true]",
    )!;
    expect(summary.textContent).toContain("고정글 1개");
    const list = container.querySelector<HTMLDivElement>(".news-list")!;
    expect(list.contains(summary)).toBe(false);
    const group = document.getElementById(
      summary.getAttribute("aria-controls")!,
    )!;
    const divider = list.querySelector('[role="separator"]');
    expect(group).toBe(list);
    expect(divider?.previousElementSibling?.textContent).toContain(
      "visible pin",
    );
    expect(divider?.nextElementSibling?.textContent).toContain("visible");
    expect(container.textContent).toContain("visible pin");
    expect(container.textContent).toContain("outside");
    send(observers.at(-1)!, true);
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ ids: ["visible-pin", "visible"] }),
    );

    await act(async () => summary.click());
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    expect(list.querySelector('[role="separator"]')).toBeNull();
    expect(container.textContent).not.toContain("visible pin");
    expect(container.textContent).toContain("outside");
    send(observers.at(-1)!, true);
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ ids: ["visible"] }),
    );
    list.scrollTop = 120;
    await act(async () => summary.click());
    expect(list.scrollTop).toBe(0);
  });

  it("restores the last pin toggle for each game, service and board", async () => {
    const pinnedView = {
      ...view,
      notices: [{ ...view.notices[0], isSticky: true }],
    };
    const reopen = async (board: NewsSource) => {
      await act(async () => root.render(null));
      await render(false, pinnedView, board);
      return container.querySelector<HTMLButtonElement>(".news-pinned-toggle")!;
    };

    const initial = await reopen(source);
    await act(async () => initial.click());
    for (const other of [
      { ...source, game: "POE1" },
      { ...source, service: "Kakao Games" },
      { ...source, category: "patch-notes" },
    ] satisfies NewsSource[]) {
      expect((await reopen(other)).getAttribute("aria-expanded")).toBe("true");
    }
    const restored = await reopen(source);
    expect(restored.getAttribute("aria-expanded")).toBe("false");
    await act(async () => restored.click());
    expect((await reopen(source)).getAttribute("aria-expanded")).toBe("true");
  });

  it("does not count promoted pins against the ordinary page or leave an empty pin toggle", async () => {
    const items = [
      ...["pin1", "pin2"].map((id) => ({
        ...view.notices[0],
        id,
        isSticky: true,
        title: "드롭스 " + id,
      })),
      ...view.notices.map((item) => ({ ...item, title: "드롭스 " + item.id })),
    ];
    await act(async () =>
      root.render(
        <NewsSection
          title="공지사항"
          items={items}
          forumUrl=""
          openMode="modal"
          onShowModal={vi.fn()}
          wide={false}
          initialCount={1}
          loadMoreCount={1}
          visibilityEnabled
          newsView={view}
          source={source}
          keywordPreferences={normalizeNewsKeywordPreferences({
            keywords: ["드롭스"],
            pinEnabled: true,
            pinDays: 0,
          })}
        />,
      ),
    );
    const titles = () =>
      [...container.querySelectorAll("[data-news-title-id]")].map((el) =>
        el.getAttribute("data-news-title-id"),
      );
    expect(titles()).toEqual(["pin1", "pin2", "visible"]);
    expect(container.textContent).toContain("관심글 3개");
    expect(container.querySelector(".news-pinned-toggle")).toBeNull();
    const interest = container.querySelector<HTMLButtonElement>(
      ".news-priority-toggle",
    )!;
    await act(async () => interest.click());
    expect(titles()).toEqual([]);
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".news-more-button")!.click(),
    );
    expect(titles()).toEqual(["outside"]);
    expect(container.querySelector('[role="separator"]')).toBeNull();
    await act(async () => interest.click());
    expect(titles()).toEqual(["pin1", "pin2", "visible", "outside"]);
    expect(container.textContent).toContain("관심글 3개");
    expect(
      container.querySelector('[aria-label="일반 게시글"]')?.nextElementSibling
        ?.textContent,
    ).toContain("outside");
    expect(container.querySelector(".news-more-button")).toBeNull();
  });

  it("places matching toggles above each group and restores them independently per board", async () => {
    const items = [
      { ...view.notices[0], id: "pin", isSticky: true, title: "점검" },
      { ...view.notices[0], isSticky: true },
      view.notices[1],
    ];
    const reopen = async (board: NewsSource) => {
      await act(async () => root.render(null));
      await act(async () =>
        root.render(
          <NewsSection
            title="공지사항"
            items={items}
            forumUrl=""
            openMode="modal"
            onShowModal={vi.fn()}
            wide={false}
            initialCount={5}
            loadMoreCount={5}
            visibilityEnabled
            newsView={view}
            source={board}
            keywordPreferences={normalizeNewsKeywordPreferences({
              keywords: ["visible"],
              pinEnabled: true,
              pinDays: 0,
            })}
          />,
        ),
      );
    };
    const interest = () =>
      container.querySelector<HTMLButtonElement>(".news-priority-toggle")!;
    const pin = () =>
      container.querySelector<HTMLButtonElement>(".news-pinned-toggle")!;
    const expanded = () =>
      [interest(), pin()].map((button) => button.getAttribute("aria-expanded"));
    const observed = () =>
      observers
        .at(-1)
        ?.targets.map((el) => el.getAttribute("data-news-title-id"));
    await reopen(source);
    expect(expanded()).toEqual(["true", "true"]);
    expect(interest().nextElementSibling?.textContent).toContain("visible");
    expect(pin().nextElementSibling?.textContent).toContain("점검");
    expect(observed()).toEqual(["visible", "pin", "outside"]);
    // Give the two sticky headers their rendered metrics in the DOM test.
    Object.defineProperty(pin(), "offsetHeight", { value: 28 });
    pin().style.marginBottom = "4px";
    await act(async () => interest().click());
    await act(async () => interest().click());
    const previous = observers.filter((observer) => !observer.disconnected);
    expect(
      previous.map(({ rootMargin, targets }) => [
        rootMargin,
        targets.map((el) => el.getAttribute("data-news-title-id")),
      ]),
    ).toEqual([
      ["-32px 0px -28px 0px", ["visible"]],
      ["-64px 0px 0px 0px", ["pin", "outside"]],
    ]);
    await act(async () => interest().click());
    for (const observer of previous) {
      expect(observer.disconnected).toBe(true);
      send(observer, true);
    }
    expect(report).not.toHaveBeenCalled();
    expect(observed()).toEqual(["pin", "outside"]);
    await reopen({ ...source, game: "POE1" });
    expect(expanded()).toEqual(["true", "true"]);
    await reopen(source);
    expect(expanded()).toEqual(["false", "true"]);
    await act(async () => pin().click());
    expect(observed()).toEqual(["outside"]);
    expect(container.querySelector('[role="separator"]')).toBeNull();
    await act(async () => interest().click());
    await reopen(source);
    expect(expanded()).toEqual(["true", "false"]);
    expect(observed()).toEqual(["visible", "outside"]);
  });

  it("observes a cached match outside the initial page only when promoted by date", async () => {
    const items = view.notices.map((post) => ({
      ...post,
      publishedAt: Date.now(),
    }));
    const show = (pinDays: number) =>
      act(async () =>
        root.render(
          <NewsSection
            title="공지사항"
            items={items}
            forumUrl=""
            openMode="modal"
            onShowModal={vi.fn()}
            wide={false}
            initialCount={1}
            loadMoreCount={1}
            visibilityEnabled
            newsView={view}
            source={source}
            keywordPreferences={normalizeNewsKeywordPreferences({
              keywords: ["outside"],
              pinEnabled: true,
              pinDays,
            })}
          />,
        ),
      );
    const observed = () =>
      observers
        .at(-1)
        ?.targets.map((el) => el.getAttribute("data-news-title-id"));
    await show(0);
    expect(observed()).toEqual(["visible"]);
    await show(7);
    expect(observers[0].disconnected).toBe(true);
    expect(observed()).toEqual(["outside"]);
    await show(0);
    expect(observed()).toEqual(["visible"]);
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".news-more-button")!.click(),
    );
    expect(observed()).toEqual(["visible", "outside"]);
  });

  it("merges keyword matches above the remaining pins and restores their groups on expiry", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 12, 23, 59, 59));
      Object.assign(window.electronAPI, {
        markNewsAsRead: vi.fn(),
        getNewsContentCache: vi.fn().mockResolvedValue(null),
        getNewsContent: vi.fn().mockResolvedValue("인라인 본문"),
      });
      const post = (id: string, day?: number) => ({
        ...view.notices[0],
        id,
        title:
          id === "latest" || id === "notice" ? "점검 안내" : "ＤＲＯＰＳ " + id,
        publishedAt: day ? new Date(2026, 11, day).getTime() : undefined,
      });
      const items = [
        { ...post("notice", 12), isSticky: true },
        { ...post("official", 6), isSticky: true },
        post("latest", 12),
        post("recent", 11),
        post("boundary", 6),
        post("expired", 5),
        post("unknown"),
        post("extra", 4),
      ];
      const show = (pinEnabled: boolean, pinDays: number) =>
        act(async () =>
          root.render(
            <NewsSection
              title="이벤트"
              items={items}
              forumUrl=""
              openMode="inline"
              onShowModal={vi.fn()}
              wide
              initialCount={5}
              loadMoreCount={1}
              visibilityEnabled
              newsView={view}
              source={source}
              keywordPreferences={normalizeNewsKeywordPreferences({
                keywords: ["drops"],
                pinEnabled,
                pinDays,
              })}
            />,
          ),
        );
      const ids = () =>
        [
          ...container.querySelectorAll<HTMLElement>("[data-news-title-id]"),
        ].map((el) => el.dataset.newsTitleId);
      await show(false, 7);
      expect(ids()).toEqual([
        "notice",
        "official",
        "latest",
        "recent",
        "boundary",
        "expired",
        "unknown",
      ]);
      await show(true, 7);
      expect(ids()).toEqual([
        "recent",
        "official",
        "boundary",
        "notice",
        "latest",
        "expired",
        "unknown",
      ]);
      const toggle = () =>
        container.querySelector<HTMLButtonElement>(".news-pinned-toggle")!;
      expect(toggle().textContent).toContain("고정글 1개");
      expect(toggle().nextElementSibling?.textContent).toContain("점검 안내");
      expect(container.querySelectorAll(".news-sticky-icon")).toHaveLength(2);
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(".news-pinned-toggle")!
          .click(),
      );
      expect(ids()).toEqual([
        "recent",
        "official",
        "boundary",
        "latest",
        "expired",
        "unknown",
      ]);
      expect(
        observers
          .at(-1)
          ?.targets.map((el) => el.getAttribute("data-news-title-id")),
      ).toEqual(ids());
      const boundary = () =>
        container
          .querySelector('[data-news-title-id="boundary"]')!
          .closest("button")!;
      await act(async () => boundary().click());
      expect(boundary().getAttribute("aria-expanded")).toBe("true");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(boundary().getAttribute("aria-expanded")).toBe("true");
      expect(window.electronAPI.getNewsContent).toHaveBeenCalledOnce();
      expect(toggle().textContent).toContain("고정글 2개");
      expect(ids()).toEqual([
        "recent",
        "latest",
        "boundary",
        "expired",
        "unknown",
      ]);
      expect(container.querySelectorAll(".news-keyword-star")).toHaveLength(4);
      await show(true, 0);
      expect(ids()).toEqual([
        "recent",
        "official",
        "boundary",
        "expired",
        "unknown",
        "latest",
      ]);
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(".news-more-button")!
          .click(),
      );
      expect(ids()).toEqual([
        "recent",
        "official",
        "boundary",
        "expired",
        "unknown",
        "latest",
        "extra",
      ]);
      expect(container.querySelectorAll(".news-keyword-star")).toHaveLength(6);
      await show(true, 30);
      expect(ids()).toEqual([
        "recent",
        "official",
        "boundary",
        "expired",
        "extra",
        "latest",
        "unknown",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("requests exactly the configured number of additional items", async () => {
    const loadMore = vi.fn().mockResolvedValue(true);
    window.electronAPI.loadMoreNews = loadMore;
    await act(async () => {
      root.render(
        <NewsSection
          title="공지사항"
          items={view.notices}
          forumUrl="https://www.pathofexile.com/forum/view-forum/news"
          openMode="inline"
          onShowModal={vi.fn()}
          wide={false}
          initialCount={2}
          loadMoreCount={7}
          visibilityEnabled
          newsView={{
            ...view,
            boards: { ...view.boards, notice: { ...finished, hasMore: true } },
          }}
          source={source}
        />,
      );
    });
    const more = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "게시글 더 보기",
    );
    await act(async () => more?.click());
    expect(loadMore).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ...source,
        target: 9,
        boardRevision: 1,
      }),
    );
  });

  it("shows cached titles on return without reusing the previous paging or read activation", async () => {
    const pending = Promise.withResolvers<NewsViewSnapshot>();
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        ...view,
        boards: { ...view.boards, notice: { ...finished, hasMore: true } },
      })
      .mockResolvedValueOnce({ ...view, game: "POE1", notices: [] })
      .mockReturnValueOnce(pending.promise);
    window.electronAPI = {
      reportNewsDisplayed: report,
      getNewsView: load,
      loadMoreNews: vi.fn().mockResolvedValue(true),
      onNewsUpdated: () => () => {},
    } as unknown as typeof window.electronAPI;
    const show = (game: "POE1" | "POE2") =>
      act(async () =>
        root.render(
          <NewsDashboard
            activeGame={game}
            serviceChannel="GGG"
            openMode="modal"
            onItemClick={vi.fn()}
            initialCount={15}
            loadMoreCount={5}
            visibilityBlocked={false}
          />,
        ),
      );
    await show("POE2");
    await show("POE1");
    expect(container.textContent).not.toContain("visible");
    vi.mocked(window.electronAPI.loadMoreNews).mockClear();
    const count = observers.length;
    await show("POE2");
    expect(container.textContent).toContain("visible");
    expect(window.electronAPI.loadMoreNews).not.toHaveBeenCalled();
    expect(observers).toHaveLength(count);
    await act(async () =>
      pending.resolve({ ...view, revision: view.revision + 1, notices: [] }),
    );
    expect(container.textContent).not.toContain("visible");
  });

  it("only fills a sparse cached POE2 board after the user stays on that selection", async () => {
    vi.useFakeTimers();
    try {
      const more = vi.fn().mockResolvedValue(true);
      window.electronAPI = {
        reportNewsDisplayed: report,
        loadMoreNews: more,
        onNewsUpdated: () => () => {},
        getNewsView: async (game: string) => ({
          ...view,
          game,
          notices: game === "POE2" ? view.notices.slice(0, 1) : [],
          boards: {
            ...view.boards,
            notice: { revision: 0, hasMore: true, failed: false },
          },
        }),
      } as unknown as typeof window.electronAPI;
      const show = (game: "POE1" | "POE2") =>
        act(async () =>
          root.render(
            <NewsDashboard
              activeGame={game}
              serviceChannel="GGG"
              openMode="modal"
              onItemClick={vi.fn()}
              initialCount={15}
              loadMoreCount={5}
              visibilityBlocked={false}
            />,
          ),
        );
      await show("POE1");
      await show("POE2");
      expect(container.textContent).toContain("visible");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(199);
      });
      await show("POE1");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(more).not.toHaveBeenCalled();
      await show("POE2");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(more).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the newest Main snapshot when cache requests return in reverse order", async () => {
    const pending: Array<(value: NewsViewSnapshot) => void> = [];
    let updated = () => {};
    window.electronAPI = {
      reportNewsDisplayed: report,
      getNewsView: vi.fn(
        () => new Promise<NewsViewSnapshot>((resolve) => pending.push(resolve)),
      ),
      loadMoreNews: vi.fn(),
      onNewsUpdated: vi.fn((callback) => {
        updated = callback;
        return () => {};
      }),
    } as unknown as typeof window.electronAPI;
    await act(async () =>
      root.render(
        <NewsDashboard
          activeGame="POE2"
          serviceChannel="GGG"
          openMode="modal"
          onItemClick={vi.fn()}
          initialCount={15}
          loadMoreCount={5}
          visibilityBlocked={false}
        />,
      ),
    );
    await act(async () => {
      updated();
    });
    await act(async () => {
      pending[1]({
        ...view,
        revision: 12,
        notices: [{ ...view.notices[0], title: "new snapshot" }],
      });
    });
    await act(async () => {
      pending[0]({
        ...view,
        revision: 11,
        notices: [{ ...view.notices[0], title: "stale snapshot" }],
      });
    });
    expect(container.textContent).toContain("new snapshot");
    expect(container.textContent).not.toContain("stale snapshot");
    expect(window.electronAPI.loadMoreNews).not.toHaveBeenCalled();
  });
});
