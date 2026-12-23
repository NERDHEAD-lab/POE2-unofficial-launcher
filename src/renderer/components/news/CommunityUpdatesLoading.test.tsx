import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import NoticeModal from "../modals/NoticeModal";
import NewsItem from "./NewsItem";

const source = {
  game: "POE2",
  service: "Kakao Games",
  category: "patch-notes",
} as const;

let root: Root;

async function openArticle(
  surface: "inline" | "modal",
  cached: string | null,
  id = "community:kakao:12991",
) {
  const item = {
    id,
    type: id === "dev-notice" ? ("dev-notice" as const) : source.category,
    title: "통합 안내",
    date: "today",
    link: "https://poe2.kakaogames.com/community/post/12991",
  };
  const pending = Promise.withResolvers<string>();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("electronAPI", {
    getNewsContentCache: async () => cached,
    getNewsContent: () => pending.promise,
  });
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => {
    root.render(
      surface === "modal" ? (
        <NoticeModal article={{ item, source }} onClose={vi.fn()} />
      ) : (
        <NewsItem
          item={item}
          source={source}
          openMode="inline"
          onRead={vi.fn()}
          onShowModal={vi.fn()}
        />
      ),
    );
  });
  if (surface === "inline") {
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".news-item-header")!.click(),
    );
  }
  return { host, pending };
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["inline", "modal"] as const)(
  "signals a refresh under the cached community post in %s view",
  async (surface) => {
    const { host, pending } = await openArticle(surface, "<p>저장된 본문</p>");

    expect(host.querySelector(".forum-content")?.textContent).toBe(
      "저장된 본문",
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      "추가 안내 확인 중…",
    );
    const latest = surface === "inline" ? "본문과 핫픽스 5" : "본문만";
    await act(async () => pending.resolve(latest));
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector(".forum-content")?.textContent).toBe(latest);
  },
);

it.each([
  ["community:kakao:12991", null],
  ["forum:kakao:12991", "저장된 본문"],
  ["dev-notice", "공지"],
] as const)(
  "does not show a separate update status for %s without a cached community post",
  async (id, cached) => {
    const { host } = await openArticle("inline", cached, id);

    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.textContent).toContain(cached ?? "내용을 불러오는 중");
  },
);

it("clears the indicator and retains the cached article if the refresh fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { host, pending } = await openArticle("modal", "저장된 본문");
  await act(async () => pending.reject(new Error("offline")));
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelector(".forum-content")?.textContent).toBe("저장된 본문");
});

it("shows only the initial loader when reopening a failed post without a cache", async () => {
  const { host, pending } = await openArticle("inline", null);
  const toggle = host.querySelector<HTMLButtonElement>(".news-item-header")!;
  await act(async () => pending.resolve("내용을 불러오는 데 실패했습니다."));
  await act(async () => toggle.click());
  vi.stubGlobal("electronAPI", {
    getNewsContentCache: async () => null,
    getNewsContent: () => new Promise(() => {}),
  });
  await act(async () => toggle.click());
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelector(".news-content-loading")?.textContent).toBe(
    "내용을 불러오는 중…",
  );
});
