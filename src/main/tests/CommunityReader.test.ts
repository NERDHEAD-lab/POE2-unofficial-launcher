import { parse } from "node-html-parser";
import { afterEach, expect, it, vi } from "vitest";

import { communityReader } from "../services/news/community-reader";
import { NewsNotFoundError } from "../services/news/news-request";
import { prepareArticleHtml } from "../services/news/news-sources";

const runDom = (code: string) => Function("return " + code)();
const evaluateDom = vi.fn(runDom);

vi.mock("electron", () => ({
  session: {
    fromPartition: () => ({
      setPermissionCheckHandler() {},
      setPermissionRequestHandler() {},
      on() {},
    }),
  },
  WebContentsView: class {
    setBounds() {}
    webContents = {
      url: "",
      on() {},
      setAudioMuted() {},
      setWindowOpenHandler() {},
      async loadURL(url: string) {
        this.url = url;
      },
      getURL() {
        return this.url;
      },
      isDestroyed: () => false,
      close() {},
      // Run the reader's own serialized DOM operation against the fixture.
      async executeJavaScriptInIsolatedWorld(
        _: number,
        [{ code }]: { code: string }[],
      ) {
        return evaluateDom(code);
      },
    };
  },
}));

const url = "https://poe2.kakaogames.com/community/post/4511";
const missing = "찾고 있는 리소스가 존재하지 않거나 제거되었습니다.";
const errorPage = (message: string) =>
  `<main class="poe2-community"><div class="error-section__content">${message}</div></main>`;

afterEach(() => {
  evaluateDom.mockReset();
  document.body.replaceChildren();
  vi.useRealTimers();
});

it("allows a slow board to load after 12 seconds but times out a stalled list at 30 seconds", async () => {
  vi.useFakeTimers();
  const board = "https://poe2.kakaogames.com/community/patch-notes/new";
  const slow = communityReader.list(board, 0);
  const loaded = expect(slow).resolves.toMatchObject({ rows: [], next: null });
  await vi.advanceTimersByTimeAsync(20_000);
  document.body.innerHTML =
    '<div class="feed"><div class="no-results"></div></div>';
  await vi.advanceTimersByTimeAsync(120);
  await loaded;

  evaluateDom.mockImplementationOnce(() => new Promise(() => {}));
  const stalled = communityReader.list(board, 0);
  const timedOut = expect(stalled).rejects.toMatchObject({
    diagnostic: "community content timeout",
  });
  await vi.advanceTimersByTimeAsync(30_000);
  await timedOut;
});

it("recognizes community author pins but ignores icons inside post content", async () => {
  const url = "https://poe2.kakaogames.com/community/patch-notes/new";
  const row = (id: number, author: string, body = "", extra = "") => `
    <div class="feed-item feed__post ${extra}"><a class="default-feed" href="/community/post/${id}">
      <div class="feed-author default-feed__author">${author}<span title="2026년 12월 17일 오전 10:21:12"></span></div>
      <div class="default-feed__title">Patch ${id}</div><div class="user-content">${body}</div>
    </a></div>`;
  const icon = '<svg class="poe-icon feed-author__pin"></svg>';
  document.body.innerHTML = `<div class="feed">${row(12991, icon)}${row(15423, "", icon)}${row(12964, "", "", "feed-item--sticky")}</div>`;
  const { rows, next } = await communityReader.list(url, 0);
  expect(rows.map(({ title, pinned }) => [title, pinned])).toEqual([
    ["Patch 12991", true],
    ["Patch 15423", false],
    ["Patch 12964", true],
  ]);
  expect(next).toBeNull();
});

it.each([
  missing,
  "The resource you are looking for does not exist or has been removed.",
])(
  "stops on an explicit missing post before the content timeout (%s)",
  async (message) => {
    vi.useFakeTimers();
    document.body.innerHTML = errorPage(message);
    const result = communityReader.article(url, "Kakao Games");
    await expect(result).rejects.toBeInstanceOf(NewsNotFoundError);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("continues loading on a temporary error and accepts a post quoting the missing message", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = errorPage("잠시 후 다시 시도해 주세요.");
  const result = communityReader.article(url, "Kakao Games");
  await vi.advanceTimersByTimeAsync(200);
  document.body.innerHTML = `<main class="poe2-community"><div class="post"><div class="user-content"><p class="error-section__content">${missing}</p></div><div class="author-footer"><div class="author-footer__author"><span title="2026년 12월 12일 오후 1:23:00"></span></div></div></div></main>`;
  await vi.advanceTimersByTimeAsync(200);
  await expect(result).resolves.toMatchObject({
    html: expect.stringContaining(missing),
    publishedAt: new Date(2026, 11, 12, 13, 23).getTime(),
  });
});

const post = (comments: string) =>
  `<main><div class="post"><div class="patch-notes"><div class="user-content patch-notes__content"><p>통합 안내</p></div></div>
    <div class="patch-notes-footer"><div class="patch-notes-footer__author"><span title="2026년 12월 17일 오전 10:21:12"></span></div></div>
    <div class="post__locked"></div><div class="comment-list" id="comments">${comments}</div></div></main>`;

const reply = (content: string, staff = true) =>
  `<div class="comment">
    <h3 class="comment__author contribution-header ${staff ? "contribution-header--theme-staff" : ""}">관리자<span title="2026년 12월 18일 오후 12:12:47"></span></h3>
    <div class="user-content comment__content">${content}</div>
    <div class="comment__actions">추천</div>
  </div>`;

it("appends only official top-level replies in board order, once each (12991)", async () => {
  const updates = [5, 4, 3, 2, 1].map((n) =>
    reply(`<h2 id="100b-hotfix">핫픽스 ${n}</h2>`),
  );
  document.body.innerHTML = post(
    reply(`일반 댓글 ${reply("인용된 댓글")}`, false) +
      updates.join("") +
      updates[0] +
      reply("  ") +
      reply(
        '<span class="contribution-header--theme-staff comment__author">사칭</span>',
        false,
      ),
  );
  const page = await communityReader.article(url, "Kakao Games");
  const result = document.createElement("div");
  result.innerHTML = page.html;
  expect(result.textContent?.replace(/\s+/g, "")).toBe(
    "통합안내추가안내핫픽스5핫픽스4핫픽스3핫픽스2핫픽스1",
  );
  expect(result.querySelector("[id]")).toBeNull();
  expect(page.publishedAt).toBe(new Date(2026, 11, 17, 10, 21, 12).getTime());
});

it("waits for pending comments and passes the combined article through the normal link and HTML cleanup", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = post('<div class="loading-indicator"></div>');
  const result = communityReader.article(url, "Kakao Games");
  await vi.advanceTimersByTimeAsync(300);
  document.querySelector(".comment-list")!.innerHTML = reply(
    '<p><a href="/news/1">링크</a><img src="/a.png" srcset="/bad"><script>unsafe()</script><iframe></iframe></p>',
  );
  await vi.advanceTimersByTimeAsync(200);
  const page = await result;
  const html = prepareArticleHtml([parse(page.html)], page.url);
  expect(html).toContain('href="https://poe2.kakaogames.com/news/1"');
  expect(html).toContain('src="https://poe2.kakaogames.com/a.png"');
  expect(html).not.toMatch(/unsafe|srcset|iframe/);
});

it.each(["loading", "unresponsive"])(
  "keeps a loaded article when comments stay %s",
  async (state) => {
    if (state === "unresponsive") {
      evaluateDom
        .mockImplementationOnce(runDom)
        .mockImplementationOnce(() => new Promise(() => {}));
    }
    vi.useFakeTimers();
    document.body.innerHTML = post('<div class="loading-indicator"></div>');
    const result = communityReader.article(url, "Kakao Games");
    await vi.advanceTimersByTimeAsync(1300);
    expect(vi.getTimerCount()).toBe(0);
    await expect(result).resolves.toMatchObject({ html: "<p>통합 안내</p>" });
  },
);

it("leaves a post with only player replies unchanged and does not substitute a reply for a pending post", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = post(reply("일반 댓글", false));
  document.querySelector(".patch-notes")!.remove();
  const result = communityReader.article(url, "Kakao Games");
  await vi.advanceTimersByTimeAsync(200);
  document.body.innerHTML = post(reply("일반 댓글", false));
  await vi.advanceTimersByTimeAsync(200);
  await expect(result).resolves.toMatchObject({ html: "<p>통합 안내</p>" });
});
