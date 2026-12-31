import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { definitionsFor } from "../../shared/filter-packs";
import { FilterPanel } from "./FilterPanel";

import type { FilterPanelState } from "../../shared/item-filters";

const mine = '.fp-rows[aria-label="구독 중"]';
const packs = '.fp-rows[aria-label="추천 필터 팩"]';
const panelKey = "poe-launcher:account-panel";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.removeItem(panelKey);
});

it("shows the dance only while loading without existing results", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  let publish!: (state: FilterPanelState) => void;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("filterView", {
    onState: (callback: typeof publish) => {
      publish = callback;
      return vi.fn();
    },
  });
  const loading: FilterPanelState = {
    game: "POE2",
    embedded: false,
    packDefinitions: [],
    refreshing: true,
  };
  try {
    await act(async () => root.render(<FilterPanel />));
    await act(async () => publish(loading));
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "로딩 중...",
    );
    expect(container.querySelector(".sin-dance")).not.toBeNull();
    await act(async () =>
      publish({ ...loading, refreshing: false, error: "read" }),
    );
    expect(container.querySelector(".sin-dance")).toBeNull();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => publish({ ...loading, items: [] }));
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector(".fp-list")).not.toBeNull();
    expect(container.querySelector(".fp-spin")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("separates pack actions from individual actions and confirms only the displayed membership", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const send = vi.fn();
  const single = vi.fn();
  let publish!: (s: FilterPanelState) => void;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("filterView", {
    onState: (callback: typeof publish) => {
      publish = callback;
      return vi.fn();
    },
    setPackSubscription: send,
    setSubscription: single,
  });
  const show = async (count: number, size = 2) =>
    act(async () => {
      const items = ["Endgame Mapping", "Early Mapping", "Uber-Strict Filter"]
        .slice(0, size)
        .map((name, i) => ({
          id: "i" + i,
          name,
          author: "fubgun#1755",
          followers: 100 - i,
          subscribed: i < count,
        }));
      publish({
        game: "POE2",
        embedded: false,
        items,
        refreshing: false,
        packDefinitions: definitionsFor("POE2"),
      });
    });
  const hit = async (s: string) =>
    act(async () => container.querySelector<HTMLButtonElement>(s)!.click());
  const action = `${packs} .fp-group-row .fp-actions button`;
  try {
    await act(async () => root.render(<FilterPanel />));
    await show(0);
    expect(container.querySelector(action)?.textContent).toBe("전체 구독");
    await hit(action);
    expect(send).toHaveBeenCalledWith(
      "POE2",
      "fubgun",
      true,
      expect.any(String),
    );
    await show(1);
    expect(container.querySelector(action)?.textContent).toBe("업데이트");
    await hit(`${packs} .fp-group-row .fp-group-toggle`);
    await hit(`${packs} .fp-group li button`);
    expect(single).toHaveBeenCalledWith("POE2", "i1", true);
    await show(2);
    await hit(action);
    expect(send).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".fp-remove")?.textContent).toBe("2개 해제");
    await show(3, 3);
    expect(container.querySelector(".fp-remove")).toBeNull();
    await hit(action);
    await hit(".fp-remove");
    expect(send).toHaveBeenLastCalledWith(
      "POE2",
      "fubgun",
      false,
      expect.any(String),
    );
    await show(1, 1);
    await hit(action);
    expect(container.querySelectorAll(".fp-remove")).toHaveLength(1);
    expect(
      container.querySelector(`${packs} .fp-group li .fp-remove`),
    ).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("groups subscriptions by full author and sorts each section independently", async () => {
  const rootElement = document.createElement("div");
  const root = createRoot(rootElement);
  let publish!: (state: FilterPanelState) => void;
  const single = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("filterView", {
    onState: (fn: typeof publish) => {
      publish = fn;
      return vi.fn();
    },
    setSubscription: single,
  });
  const items = [
    {
      id: "1",
      name: "Zulu",
      author: "Bravo#3333",
      followers: 65,
      subscribed: true,
    },
    {
      id: "2",
      name: "Alpha",
      author: "Bravo#3333",
      followers: 50,
      subscribed: true,
    },
    {
      id: "3",
      name: "Gamma",
      author: "Bravo#2222",
      followers: 100,
      subscribed: true,
    },
    {
      id: "4",
      name: "Other",
      author: "Bravo#2222",
      followers: 999,
      subscribed: false,
    },
  ];
  const first = (s: string) => rootElement.querySelector<HTMLElement>(s)!;
  const texts = (s: string) =>
    Array.from(rootElement.querySelectorAll(s), (el) => el.textContent);
  const click = (s: string) => act(async () => first(s).click());
  const sort = async (value: string) =>
    act(async () => {
      const select = first(
        'select[aria-label="구독 중 정렬"]',
      ) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  try {
    await act(async () => root.render(<FilterPanel />));
    await act(async () =>
      publish({
        game: "POE2",
        embedded: false,
        items,
        refreshing: false,
        packDefinitions: definitionsFor("POE2"),
      }),
    );
    first(".fp-list").scrollTo = vi.fn();
    const toggle = '[role="switch"]';
    expect((first(toggle) as HTMLInputElement).checked).toBe(true);
    expect(window.localStorage.getItem(panelKey)).toBeNull();
    await click(toggle);
    expect((first(toggle) as HTMLInputElement).checked).toBe(false);
    expect(texts('ul[aria-label="구독 중"] strong')).toEqual([
      "Alpha",
      "Gamma",
      "Zulu",
    ]);
    await click(toggle);
    expect(texts(`${mine} .fp-group h3 strong`)).toEqual([
      "Bravo#2222",
      "Bravo#3333",
    ]);
    expect(texts(`${mine} .fp-group .fp-count`)).toEqual(["1", "2"]);
    expect(texts(`${mine} .fp-group li strong`)).toEqual([
      "Gamma",
      "Alpha",
      "Zulu",
    ]);
    const author = (name: string) =>
      `${mine} button[aria-label="${name} 접기"]`;
    await click(`${mine} .fp-group li button`);
    expect(rootElement.querySelector(".fp-remove")).not.toBeNull();
    await click(author("Bravo#2222"));
    expect(texts(`${mine} .fp-group li strong`)).toEqual(["Alpha", "Zulu"]);
    expect(single).not.toHaveBeenCalled();
    await sort("popular");
    expect(texts(`${mine} .fp-group li strong`)).toEqual(["Zulu", "Alpha"]);
    await click(`${mine} button[aria-label="Bravo#2222 펼치기"]`);
    expect(rootElement.querySelector(".fp-remove")).toBeNull();
    expect(texts(`${mine} .fp-group h3 strong`)).toEqual([
      "Bravo#3333",
      "Bravo#2222",
    ]);
    expect(texts(`${mine} .fp-group li strong`)).toEqual([
      "Zulu",
      "Alpha",
      "Gamma",
    ]);
    expect(texts('ul[aria-label="필터 목록"] strong')).toEqual([
      "Other",
      "Gamma",
      "Zulu",
      "Alpha",
    ]);
    await click(`${mine} .fp-group li button`);
    await click(`${mine} .fp-group .fp-remove`);
    expect(single).toHaveBeenCalledWith("POE2", "1", false);
    await click(toggle);
    expect(texts('ul[aria-label="구독 중"] strong')).toEqual([
      "Gamma",
      "Zulu",
      "Alpha",
    ]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("restores shared panel choices but keeps expanded packs separate by game", async () => {
  const element = document.createElement("div");
  const root = createRoot(element);
  let publish!: (state: FilterPanelState) => void;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("filterView", {
    onState: (fn: typeof publish) => {
      publish = fn;
      return vi.fn();
    },
  });
  const show = (game: FilterPanelState["game"], author: string) =>
    act(async () =>
      publish({
        game,
        embedded: false,
        refreshing: false,
        items: [
          {
            id: "private-id",
            name: "Alpha",
            author,
            followers: 1,
            subscribed: true,
          },
        ],
        packDefinitions: [
          { id: "same-pack", name: "Pack", author, filters: ["Alpha"] },
        ],
      }),
    );
  const find = (s: string) => element.querySelector<HTMLElement>(s)!;
  const click = (s: string) => act(async () => find(s).click());
  const expanded = (s: string) => find(s).getAttribute("aria-expanded");
  const grouped = () => (find('[role="switch"]') as HTMLInputElement).checked;
  try {
    window.localStorage.setItem(
      panelKey,
      JSON.stringify({ otherTab: { sort: "name" } }),
    );
    await act(async () => root.render(<FilterPanel />));
    await show("POE2", "One#1111");
    const author = `${mine} .fp-group-toggle`;
    expect(expanded(author)).toBe("true");
    await click(author);
    expect(expanded(author)).toBe("false");
    expect(expanded(`${packs} .fp-group-toggle`)).toBe("false");
    await show("POE1", "One#1111");
    expect(expanded(author)).toBe("true");
    await show("POE2", "Two#2222");
    expect(expanded(author)).toBe("true");
    await show("POE2", "One#1111");
    expect(expanded(author)).toBe("false");
    await click(author);
    find(".fp-list").scrollTo = vi.fn();
    await click('[role="switch"]');
    await click(`${packs} .fp-group .fp-group-toggle`);
    await click(".fp-fold");
    await act(async () => {
      const sort = find(
        'select[aria-label="필터 목록 정렬"]',
      ) as HTMLSelectElement;
      sort.value = "name";
      sort.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(`${packs} .fp-group li button`);
    expect(element.querySelector(".fp-remove")).not.toBeNull();
    const saved = window.localStorage.getItem(panelKey)!;
    expect(JSON.parse(saved)).toEqual({
      otherTab: { sort: "name" },
      filters: {
        groupByAuthor: false,
        subscriptions: { expanded: false, sort: "name" },
        packs: { expanded: true, sort: "popular" },
        list: { expanded: true, sort: "name" },
        openPacks: { POE1: [], POE2: ["same-pack"] },
        collapsedAuthors: { POE1: [], POE2: [] },
      },
    });
    await act(async () => root.render(null));
    await act(async () => root.render(<FilterPanel />));
    await show("POE2", "Two#2222");
    expect(grouped()).toBe(false);
    expect(expanded(".fp-fold")).toBe("false");
    expect(expanded(`${packs} .fp-group .fp-group-toggle`)).toBe("true");
    expect(element.querySelector(".fp-remove")).toBeNull();
    expect(
      Array.from(element.querySelectorAll("select"), (s) => s.value),
    ).toEqual(["name", "popular", "name"]);
    await show("POE1", "Two#2222");
    expect(grouped()).toBe(false);
    expect(expanded(`${packs} .fp-group .fp-group-toggle`)).toBe("false");
    await click(".fp-fold");
    await show("POE2", "Two#2222");
    expect(expanded(".fp-fold")).toBe("true");
    expect(expanded(`${packs} .fp-group .fp-group-toggle`)).toBe("true");
    await act(async () => root.render(null));
    window.localStorage.setItem(panelKey, "{");
    await act(async () => root.render(<FilterPanel />));
    await show("POE2", "Two#2222");
    expect(grouped()).toBe(true);
    expect(expanded(".fp-fold")).toBe("true");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    await click(".fp-fold");
    expect(expanded(".fp-fold")).toBe("false");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
