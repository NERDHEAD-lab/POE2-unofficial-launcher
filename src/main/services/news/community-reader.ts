import { WebContentsView, session } from "electron";

import {
  NEWS_LIST_TIMEOUT_MS,
  NewsFetchError,
  NewsNotFoundError,
  newsHttpError,
} from "./news-request";
import {
  parseArticleLink,
  parseNewsDate,
  publicHttpsLink,
  type CommunityRow,
} from "./news-sources";

import type { AppConfig } from "../../../shared/types";

type Service = AppConfig["serviceChannel"];
type CommunityList = { rows: CommunityRow[]; next: number | null; url: string };
type CommunityArticle = { html: string; url: string; publishedAt?: number };

export interface CommunityReader {
  list(url: string, offset: number): Promise<CommunityList>;
  article(url: string, service: Service): Promise<CommunityArticle>;
}

const ARTICLE_TIMEOUT_MS = 12_000;
const COMMENT_WAIT = 1_200;
const PARTITION = "community-news";
let newsSession: Electron.Session | undefined;

function isolatedNewsSession(): Electron.Session {
  if (newsSession) return newsSession;
  const isolated = session.fromPartition(PARTITION, { cache: false });
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, reply) =>
    reply(false),
  );
  isolated.on("will-download", (event) => event.preventDefault());
  newsSession = isolated;
  return isolated;
}

function readListDom() {
  const feed = document.querySelector(".feed");
  const rows = Array.from(
    feed?.querySelectorAll(".feed-item a.default-feed[href]") ?? [],
  ).map((anchor) => ({
    href: anchor.getAttribute("href") ?? "",
    title: anchor.querySelector(".default-feed__title")?.textContent ?? "",
    date: anchor.querySelector("span[title]")?.getAttribute("title") ?? "",
    pinned:
      !!anchor.querySelector(
        ":scope > .default-feed__author > .feed-author__pin",
      ) || !!anchor.closest(".feed-item--pinned, .feed-item--sticky"),
  }));
  const hasMore =
    feed?.lastElementChild?.classList.contains("loading-indicator") ?? false;
  const explicitlyEmpty =
    !!feed?.querySelector(".empty-feed, .no-results") ||
    /(?:no (?:posts|results)|게시글이 없습니다|게시물이 없습니다)/i.test(
      feed?.textContent?.trim() ?? "",
    );
  return { rows, hasMore, explicitlyEmpty };
}

function scrollListDom() {
  document
    .querySelector(".feed > .loading-indicator:last-child")
    ?.scrollIntoView({
      block: "end",
    });
  const scroller = document.scrollingElement;
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

function readArticleDom() {
  const post = document.querySelector("main .post");
  const body = post?.querySelector(".user-content");
  // The community shell loads with HTTP 200 even when the post itself is missing.
  const error = !post
    ? document
        .querySelector(".poe2-community .error-section__content")
        ?.textContent?.trim()
    : undefined;
  return {
    missing:
      error === "찾고 있는 리소스가 존재하지 않거나 제거되었습니다." ||
      error ===
        "The resource you are looking for does not exist or has been removed.",
    html: body && !body.closest(".comment-list") ? body.innerHTML : "",
    checkComments: !!post?.querySelector(
      ":scope > .comment-list, :scope > .post__locked, :scope > .patch-notes",
    ),
    date:
      post
        ?.querySelector(
          ":scope > .author-footer .author-footer__author > span[title], :scope > .patch-notes-footer .patch-notes-footer__author > span[title]",
        )
        ?.getAttribute("title") ?? "",
  };
}

// Only trust the site's author header on a top-level reply. Quoted content
// and display names can look like staff posts, too.
function readStaffUpdatesDom() {
  const list = document
    .querySelector("main .post")
    ?.querySelector(":scope > .comment-list");
  const comments = list?.querySelectorAll(":scope > .comment");
  if (!comments?.length) {
    list?.querySelector(":scope > .loading-indicator")?.scrollIntoView?.();
    return null;
  }
  const updates = new Set<string>();
  for (const comment of comments) {
    if (
      !comment.querySelector(
        ":scope > .comment__author.contribution-header--theme-staff",
      )
    )
      continue;
    const content = comment.querySelector(
      ":scope > .user-content.comment__content",
    );
    if (
      content &&
      (content.textContent?.trim() || content.querySelector("img"))
    ) {
      // Separate hotfixes can reuse the same heading ID on the site.
      const copy = content.cloneNode(true) as Element;
      copy
        .querySelectorAll("[id]")
        .forEach((node) => node.removeAttribute("id"));
      updates.add(copy.innerHTML.trim());
    }
  }
  return Array.from(updates);
}

async function appendStaffUpdates(
  contents: Electron.WebContents,
  html: string,
  deadline: number,
) {
  const until = Math.min(deadline, Date.now() + COMMENT_WAIT);
  const wait = until - Date.now();
  if (wait <= 0) return html;

  // A renderer may stop responding even after it returned the original post.
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<string[]>((resolve) => {
    timer = setTimeout(() => resolve([]), wait);
  });
  try {
    while (Date.now() < until && !contents.isDestroyed()) {
      const updates = await Promise.race([
        timeout,
        evaluate(contents, readStaffUpdatesDom),
      ]);
      if (updates === null) {
        await pollDelay();
        continue;
      }
      if (!updates.length) return html;
      const replies = updates
        .map((update) => `<div class="community-staff-update">${update}</div>`)
        .join("");
      return `${html}<section class="community-staff-updates"><h2>추가 안내</h2>${replies}</section>`;
    }
  } catch {
    return html;
  } finally {
    clearTimeout(timer);
  }
  return html;
}

async function readInCommunityWindow<T>(
  url: string,
  validUrl: (value: string) => boolean,
  read: (contents: Electron.WebContents) => Promise<T>,
  timeoutMs = ARTICLE_TIMEOUT_MS,
  offscreen = false,
): Promise<T> {
  const invalidUrl = () =>
    new NewsFetchError(
      "공식 게시판 주소를 확인할 수 없습니다.",
      false,
      "invalid community URL",
    );
  if (!validUrl(url)) throw invalidUrl();
  const view = new WebContentsView({
    webPreferences: {
      session: isolatedNewsSession(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      // The infinite scroll sentinel needs a rendered viewport even in a detached view.
      offscreen,
    },
  });
  view.setBounds({ x: 0, y: 0, width: 1024, height: 768 });
  const contents = view.webContents;
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", (details) => {
    if (!details.isMainFrame || !validUrl(details.url))
      details.preventDefault();
  });
  let loaded = false;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    contents.on("will-redirect", (details) => {
      if (!details.isMainFrame || !validUrl(details.url)) {
        details.preventDefault();
        if (details.isMainFrame) reject(invalidUrl());
      }
    });
    // A 403 or 503 can load as an ordinary document with no feed.
    contents.on("did-navigate", (_event, _url, status) => {
      if (status >= 400) reject(newsHttpError(status));
    });
    timer = setTimeout(
      () =>
        reject(
          new NewsFetchError(
            "요청 시간이 초과되었습니다.",
            true,
            loaded
              ? "community content timeout"
              : "community navigation timeout",
          ),
        ),
      timeoutMs,
    );
  });
  try {
    const operation = async () => {
      const target = new URL(url);
      if (
        target.hostname === "pathofexile2.com" ||
        target.hostname === "www.pathofexile2.com"
      ) {
        target.pathname =
          "/en" + target.pathname.replace(/^\/(en|kr)(?=\/)/, "");
      }
      await contents.loadURL(target.href);
      loaded = true;
      if (!validUrl(contents.getURL())) throw invalidUrl();
      return read(contents);
    };
    return await Promise.race([deadline, operation()]);
  } finally {
    clearTimeout(timer);
    if (!contents.isDestroyed()) contents.close();
  }
}

function evaluate<T>(
  contents: Electron.WebContents,
  operation: () => T,
): Promise<T> {
  return contents.executeJavaScriptInIsolatedWorld(1001, [
    {
      code: `(${operation.toString()})()`,
    },
  ]) as Promise<T>;
}

const pollDelay = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 120));

export const communityReader: CommunityReader = {
  async list(url, offset) {
    const start = new URL(url);
    const route = (path: string) =>
      path.replace(/^\/(kr|en)\//, "/").replace(/\/$/, "");
    const validUrl = (value: string) => {
      const target = publicHttpsLink(value);
      return (
        !!target &&
        target.origin === start.origin &&
        route(target.pathname) === route(start.pathname)
      );
    };
    return readInCommunityWindow(
      url,
      validUrl,
      async (contents) => {
        while (!contents.isDestroyed()) {
          const { rows, hasMore, explicitlyEmpty } = await evaluate(
            contents,
            readListDom,
          );
          if (
            rows.length > offset ||
            explicitlyEmpty ||
            (rows.length > 0 && !hasMore)
          ) {
            return {
              rows: rows.slice(offset),
              next: hasMore ? rows.length : null,
              url: contents.getURL(),
            };
          }
          if (rows.length > 0 && hasMore)
            await evaluate(contents, scrollListDom);
          await pollDelay();
        }
        throw new Error("Community list closed");
      },
      NEWS_LIST_TIMEOUT_MS,
      offset > 0,
    );
  },
  async article(url, service) {
    const start = parseArticleLink(url, service);
    // Leave room to return a slow-loading article before the window times out.
    const deadline = Date.now() + ARTICLE_TIMEOUT_MS - 300;
    const validUrl = (value: string) => {
      const target = parseArticleLink(value, service);
      return !!target && target.kind === "community" && target.id === start?.id;
    };
    return readInCommunityWindow(url, validUrl, async (contents) => {
      while (!contents.isDestroyed()) {
        const { html, date, missing, checkComments } = await evaluate(
          contents,
          readArticleDom,
        );
        if (missing) throw new NewsNotFoundError("게시글을 찾을 수 없습니다.");
        if (html.trim())
          return {
            html: checkComments
              ? await appendStaffUpdates(contents, html, deadline)
              : html,
            url: contents.getURL(),
            publishedAt: parseNewsDate(date.trim(), "local"),
          };
        await pollDelay();
      }
      throw new Error("Community article closed");
    });
  },
};
