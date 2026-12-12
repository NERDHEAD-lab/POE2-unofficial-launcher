import { FORUM_URLS } from "./urls";

import type { NewsBoardCategory, NewsSource } from "./types";

export const NEWS_INITIAL_COUNT = 15;
export const NEWS_LOAD_MORE_COUNT = 5;
export const NEWS_MAX_BATCH_COUNT = 100;
export const NEWS_REFRESH_INTERVAL = 1000 * 60 * 30;
export const NEWS_SELECTION_DELAY_MS = 200;

export function normalizeNewsCount(value: unknown, fallback: number): number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= NEWS_MAX_BATCH_COUNT
    ? value
    : fallback;
}

export const NEWS_BOARD_LABELS: Record<NewsBoardCategory, string> = {
  notice: "공지사항",
  "patch-notes": "패치노트",
  events: "이벤트",
};
export const NEWS_BOARD_CATEGORIES = Object.keys(
  NEWS_BOARD_LABELS,
) as NewsBoardCategory[];

export const NEWS_SELECTIONS = [
  { game: "POE1", service: "GGG" },
  { game: "POE2", service: "GGG" },
  { game: "POE1", service: "Kakao Games" },
  { game: "POE2", service: "Kakao Games" },
] as const;

export const NEWS_REFRESH_SOURCES: NewsSource[] = NEWS_SELECTIONS.flatMap(
  (selection) =>
    NEWS_BOARD_CATEGORIES.map((category) => ({ ...selection, category })),
);

export interface NewsFeed {
  id: string;
  kind: "forum" | "community" | "landing" | "archive";
  url: string;
  filter?: "event-topic" | "shared-event";
  priority: number;
}

export function getNewsFeeds({
  game,
  service,
  category,
}: NewsSource): NewsFeed[] {
  const kakao = service === "Kakao Games";
  const forum = FORUM_URLS[service];
  const community = kakao
    ? "https://poe2.kakaogames.com"
    : "https://pathofexile2.com/en";
  const forumFeed = (
    slug: string,
    filter?: NewsFeed["filter"],
    priority = 0,
  ): NewsFeed => ({
    kind: "forum",
    id: `forum:${slug}`,
    url: `${forum}/${slug}`,
    filter,
    priority,
  });
  const communityFeed = (
    slug: string,
    filter?: NewsFeed["filter"],
  ): NewsFeed => ({
    kind: "community",
    id: `community:${slug}`,
    url: `${community}/community/${slug}/new`,
    filter,
    priority: 0,
  });

  if (game === "POE1") {
    if (category === "patch-notes") return [forumFeed("patch-notes")];
    if (category === "events")
      return kakao
        ? [forumFeed("event", "shared-event")]
        : [
            forumFeed("news", "event-topic"),
            {
              id: "archive:news",
              kind: "archive",
              url: "https://www.pathofexile.com/news/archive",
              priority: 0,
            },
          ];
    return kakao
      ? [forumFeed("notice"), forumFeed("news")]
      : [forumFeed("news")];
  }

  const archiveNews = kakao ? "news2" : "2211";
  if (category === "notice")
    return [
      communityFeed("announcement"),
      forumFeed(archiveNews, undefined, 1),
    ];
  if (category === "patch-notes")
    return [
      communityFeed("patch-notes"),
      forumFeed(kakao ? "patch-notes2" : "2212", undefined, 1),
    ];

  const feeds = [
    communityFeed("announcement", "event-topic"),
    forumFeed(archiveNews, "event-topic"),
  ];
  if (kakao) {
    feeds.push(forumFeed("event", "shared-event"), {
      id: "landing:events",
      kind: "landing",
      url: "https://web-contents-api.pcpf.kakaogames.com/contents/poe2EaLandingPage",
      priority: 0,
    });
  }
  return feeds;
}

export function getNewsBoardUrl(source: NewsSource): string {
  if (
    source.category === "events" &&
    source.game === "POE2" &&
    source.service === "Kakao Games"
  ) {
    return "https://pathofexile2.kakaogames.com/main";
  }
  return getNewsFeeds(source)[0].url;
}

export const NEWS_CACHE_STORE_NAME = "news-cache";
export const NEWS_CACHE_DEFAULTS = {
  items: {},
  contents: {},
  lastReadIds: [],
  readKeys: [],
  lastUpdatedAt: {},
};
