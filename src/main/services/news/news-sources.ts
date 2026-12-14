import { parse, type HTMLElement } from "node-html-parser";

import type { NewsFeed } from "../../../shared/news-config";
import type { AppConfig, NewsItem, NewsSource } from "../../../shared/types";

type Service = AppConfig["serviceChannel"];
type Game = AppConfig["activeGame"];

export type NewsCursor = string | number;

export interface NewsPage {
  items: NewsItem[];
  next: NewsCursor | null;
  maintenance?: boolean;
  oldest?: number;
  failure?: Error;
  signature?: string;
}

type Article = { id: string; kind: "forum" | "community"; url: URL };

const forumHosts = {
  GGG: ["www.pathofexile.com", "pathofexile.com"],
  "Kakao Games": ["poe.kakaogames.com"],
};
const communityHosts = {
  GGG: ["pathofexile2.com", "www.pathofexile2.com"],
  "Kakao Games": ["poe2.kakaogames.com"],
};

export function publicHttpsLink(value: string, base?: string): URL | null {
  if (!value.trim() || !URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  return url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port
    ? url
    : null;
}

export function parseArticleLink(
  value: string,
  service: Service,
  base?: string,
): Article | null {
  const url = publicHttpsLink(value, base);
  if (!url) return null;
  const vendor = service === "GGG" ? "ggg" : "kakao";
  const thread = /^\/forum\/view-thread\/(\d+)(?:\/|$)/.exec(url.pathname);
  if (thread && forumHosts[service].includes(url.hostname)) {
    url.pathname = `/forum/view-thread/${thread[1]}`;
    url.search = "";
    url.hash = "";
    return { id: `forum:${vendor}:${thread[1]}`, kind: "forum", url };
  }

  const post = /^\/(?:kr\/|en\/)?(?:community\/post|news)\/(\d+)\/?$/.exec(
    url.pathname,
  );
  if (post && communityHosts[service].includes(url.hostname)) {
    url.search = "";
    url.hash = "";
    return { id: `community:${vendor}:${post[1]}`, kind: "community", url };
  }

  return null;
}

export function parseNewsDate(
  date: string,
  koreanZone: "KST" | "local" = "KST",
): number | undefined {
  const korean =
    /^(\d{4})(?:년|\.)\s*(\d{1,2})(?:월|\.)\s*(\d{1,2})(?:일|\.)?\s*(?:(오전|오후)\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
      date,
    );
  if (korean) {
    const [, year, month, day, meridiem, hour, minute, second] = korean;
    const parts = [
      Number(year),
      Number(month) - 1,
      Number(day),
      (Number(hour ?? 0) % 12) + (meridiem === "오후" ? 12 : 0),
      Number(minute ?? 0),
      Number(second ?? 0),
    ] as const;
    if (koreanZone === "local") return new Date(...parts).getTime();
    return Date.UTC(
      parts[0],
      parts[1],
      parts[2],
      parts[3] - 9,
      parts[4],
      parts[5],
    );
  }
  const timestamp = Date.parse(date.replace(/\s+at\s+/i, " "));
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function newsItem(
  article: Article,
  title: string,
  date: string,
  source: NewsSource,
  feed: NewsFeed,
  isSticky = false,
): NewsItem {
  return {
    id: article.id,
    link: article.url.href,
    title,
    date,
    type: source.category,
    feedId: feed.id,
    isSticky,
    publishedAt: parseNewsDate(date),
  };
}

export function parseForumPage(
  html: string,
  url: string,
  source: NewsSource,
  feed: NewsFeed,
): NewsPage | null {
  const page = parse(html);
  const table =
    page.getElementById("view_forum_table") ??
    page.querySelector(".forumTable");
  if (!table) {
    // Kakao's pager can still link to more pages after the last topic.
    const empty = page.querySelector(
      ".layoutBoxContent h3.strip-heading.centered",
    );
    return source.service === "Kakao Games" &&
      empty?.text.trim() === "게시글 없음"
      ? { items: [], next: null }
      : null;
  }
  const items: NewsItem[] = [];
  let hasTitleRows = false;
  for (const row of table.querySelectorAll("tr")) {
    const anchor = row.querySelector(".title a");
    const title = anchor?.text.trim();
    const href = anchor?.getAttribute("href");
    if (!title) continue;
    hasTitleRows = true;
    if (!href) continue;
    const article = parseArticleLink(href, source.service, url);
    if (!article) continue;
    const date =
      row.querySelector(".post_date")?.text.trim().replace(/^,\s*/, "") ?? "";
    items.push(
      newsItem(
        article,
        title,
        date,
        source,
        feed,
        !!row.querySelector(".flag.sticky"),
      ),
    );
  }
  if (hasTitleRows && !items.length) return null;

  return { items, next: nextArchivePage(page, url, feed.url) };
}

function nextArchivePage(
  page: HTMLElement,
  url: string,
  base: string,
): string | null {
  const board = new URL(base);
  const nextLink = page
    .querySelectorAll(".pagination a")
    .find(
      (anchor) =>
        anchor.getAttribute("rel") === "next" ||
        /^(?:다음|next)(?:\s*[»›>])?$/i.test(anchor.text.trim()),
    )
    ?.getAttribute("href");
  const next = nextLink && publicHttpsLink(nextLink, url);
  const nextPage =
    next &&
    next.origin === board.origin &&
    next.pathname.startsWith(`${board.pathname}/page/`) &&
    /\/page\/[1-9]\d*\/?$/.test(next.pathname);

  return nextPage ? next.href : null;
}

export function parseGggNewsArchive(
  html: string,
  url: string,
  source: NewsSource,
  feed: NewsFeed,
): NewsPage | null {
  const page = parse(html);
  const articles = page.querySelectorAll(".newsListItem");
  if (!articles.length) return null;
  const dates: number[] = [];
  const ids: string[] = [];
  const items = articles.flatMap((row) => {
    const anchor = row.querySelector("h2.title a");
    const date = row.querySelector(".date")?.text.trim() ?? "";
    const timestamp = parseNewsDate(date);
    if (timestamp !== undefined) dates.push(timestamp);
    const title = anchor?.text.trim();
    const href = anchor?.getAttribute("href");
    if (!title || !href) return [];
    const article = parseArticleLink(href, source.service, url);
    if (article) ids.push(article.id);
    const summary = row.querySelector(".content")?.text.trim() ?? "";
    const games = eventGames(title + " " + summary);
    if (
      !article ||
      !isEventTopic(title + " " + summary) ||
      (games.size && !games.has(source.game))
    )
      return [];
    return [newsItem(article, title, date, source, feed)];
  });
  return {
    items,
    oldest: dates.length ? Math.min(...dates) : undefined,
    signature: ids.length ? JSON.stringify(ids) : undefined,
    next: nextArchivePage(page, url, feed.url),
  };
}

export type CommunityRow = {
  href: string;
  title: string;
  date: string;
  pinned: boolean;
};

export function parseCommunityPage(
  rows: CommunityRow[],
  url: string,
  next: number | null,
  source: NewsSource,
  feed: NewsFeed,
): NewsPage {
  const items = rows.flatMap(({ href, title, date, pinned }) => {
    const article = parseArticleLink(href, source.service, url);
    if (article?.kind !== "community" || !title.trim()) return [];
    const item = newsItem(
      article,
      title.trim(),
      date.trim(),
      source,
      feed,
      pinned,
    );
    return [{ ...item, publishedAt: parseNewsDate(item.date, "local") }];
  });
  return { items, next };
}

export function parseKakaoLandingEvents(
  json: string,
  source: NewsSource,
  feed: NewsFeed,
): NewsPage | null {
  const data: { news?: unknown } | null = JSON.parse(json);
  if (!Array.isArray(data?.news)) return null;
  const items = data.news.flatMap((row: unknown) => {
    if (!row || typeof row !== "object") return [];
    const { category, title, link, startDttm } = row as Record<string, unknown>;
    if (
      category !== "event" ||
      typeof title !== "string" ||
      !title.trim() ||
      typeof link !== "string"
    )
      return [];
    const article = parseArticleLink(
      link,
      source.service,
      "https://poe2.kakaogames.com",
    );
    if (!article) return [];
    const publishedAt =
      typeof startDttm === "string" ? parseNewsDate(startDttm) : undefined;
    const date =
      publishedAt === undefined
        ? ""
        : "공식 홈 게시 " +
          new Intl.DateTimeFormat("ko-KR", {
            timeZone: "Asia/Seoul",
            dateStyle: "medium",
          }).format(publishedAt);
    return [
      { ...newsItem(article, title.trim(), date, source, feed), publishedAt },
    ];
  });
  return { items, next: null };
}

export function isEventTopic(title: string): boolean {
  const topic =
    /(?:\b(?:twitch|discord|youtube)\s+drops?\b|\bdiscord quest\b|\b(?:race|racing|tournament|gauntlet|giveaway|contest|competition|event|events)\b|이벤트|드롭스|디스코드\s*퀘스트|레이스|대회|시청\s*보상|라이브\s*방송)/i;
  // "Drop rate" and game events in patch/maintenance notices are ordinary news.
  const maintenance =
    /(?:\b(?:scheduled maintenance|server maintenance|patch notes)\b|점검|패치\s*노트)/i;
  return topic.test(title) && !maintenance.test(title);
}

// Kakao's shared event board starts its POE2 launch events on this date
// (forum thread 3587585). Use this fallback only after checking the body.
const KAKAO_POE2_EVENTS_START = Date.parse("2024-11-22T00:00:00+09:00");

export function sharedEventGames(article: HTMLElement[], publishedAt?: number) {
  const legacy =
    publishedAt !== undefined && publishedAt < KAKAO_POE2_EVENTS_START;
  const text = legacy
    ? article.map((block) => block.text).join("\n")
    : article[0].text;
  const introduction = text
    .split(
      /(?:유의사항|개인정보 처리방침|본\s*이벤트는[^.]*이벤트\s*규약)/,
      1,
    )[0]
    .trim();
  const games = eventGames(legacy ? introduction : introduction.slice(0, 1500));
  if (legacy && !games.size && introduction) games.add("POE1");
  return games;
}

export function eventGames(text: string): Set<Game> {
  const games = new Set<Game>();
  if (/(?:path of exile|poe|패스\s*오브\s*엑자일)\s*1(?:\D|$)/i.test(text))
    games.add("POE1");
  if (/(?:path of exile|poe|패스\s*오브\s*엑자일)\s*2(?:\D|$)/i.test(text))
    games.add("POE2");
  if (
    /(?:path of exile|poe|패스\s*오브\s*엑자일)\s*1\s*(?:&|and|및|·|\/|과)\s*2(?:\D|$)/i.test(
      text,
    )
  )
    games.add("POE2");
  return games;
}

export function forumArticleBody(html: string): HTMLElement[] {
  const root = parse(html);
  const content =
    root.querySelector(".forumPost .content") ??
    root.querySelector(".newsPost .content") ??
    root.querySelector(".content-container .content");
  return content ? [content] : root.querySelectorAll(".lbox-container");
}

export function forumArticlePublication(html: string): number | undefined {
  const date = parse(html)
    .querySelector("tr.newsPost.newsPostInfo .posted-by > span.post_date")
    ?.text.trim()
    .replace(/^,\s*/, "");
  return date ? parseNewsDate(date) : undefined;
}

export function prepareArticleHtml(parts: HTMLElement[], url: string): string {
  return parts
    .map((content) => {
      content
        .querySelectorAll(
          ".post_author_info, .report_button, .content-footer, .social-buttons, script, style, iframe, form",
        )
        .forEach((element) => element.remove());
      for (const [selector, attribute] of [
        ["[href]", "href"],
        ["[src]", "src"],
      ]) {
        for (const element of content.querySelectorAll(selector)) {
          const link = publicHttpsLink(
            element.getAttribute(attribute) ?? "",
            url,
          );
          if (link) element.setAttribute(attribute, link.href);
          else element.removeAttribute(attribute);
        }
      }
      content
        .querySelectorAll("[srcset]")
        .forEach((element) => element.removeAttribute("srcset"));
      return content.innerHTML.trim();
    })
    .filter(Boolean)
    .join("\n");
}
