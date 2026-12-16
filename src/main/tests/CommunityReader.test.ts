import { afterEach, expect, it, vi } from "vitest";

import { communityReader } from "../services/news/community-reader";
import { NewsNotFoundError } from "../services/news/news-request";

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
        return Function("return " + code)();
      },
    };
  },
}));

const url = "https://poe2.kakaogames.com/community/post/4511";
const missing = "찾고 있는 리소스가 존재하지 않거나 제거되었습니다.";
const errorPage = (message: string) =>
  `<main class="poe2-community"><div class="error-section__content">${message}</div></main>`;

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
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
  document.body.innerHTML = `<main class="poe2-community"><div class="post"><div class="user-content"><p class="error-section__content">${missing}</p></div></div></main>`;
  await vi.advanceTimersByTimeAsync(200);
  await expect(result).resolves.toMatchObject({
    html: expect.stringContaining(missing),
  });
});
