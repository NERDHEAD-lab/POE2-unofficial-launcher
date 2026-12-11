import { scheduler } from "node:timers/promises";

import type { NewsCursor, NewsPage } from "./news-sources";
import type { NewsFeed } from "../../../shared/news-config";
import type { NewsItem } from "../../../shared/types";

const PAGES_PER_BATCH = 4;

interface FeedState {
  feed: NewsFeed;
  items: NewsItem[];
  partial?: NewsItem[];
  cached: NewsItem[];
  cursor: NewsCursor | null;
  seen: Set<NewsCursor>;
  pageSignatures: Set<string>;
  started: boolean;
  firstPage?: NewsItem[];
  observedHead?: NewsItem[];
  headNeedsContinuation?: boolean;
  failure?: Error;
  headFailure?: Error;
  discardCachedOrdinary?: boolean;
  oldest?: number;
}

export interface NewsBoard {
  revision: number;
  target: number;
  restoreTarget?: number;
  feeds: FeedState[];
}

export interface NewsHeadBoundary {
  newest: number;
  identities: ReadonlySet<string>;
}

export function openNewsBoard(
  feeds: NewsFeed[],
  cached: NewsItem[],
  revision: number,
  legacyForumId = feeds.find(({ kind }) => kind === "forum")?.id,
): NewsBoard {
  return {
    revision,
    target: 0,
    feeds: feeds.map((feed) => ({
      feed,
      items: [],
      cached: cached.filter(
        (item) => (item.feedId ?? legacyForumId) === feed.id,
      ),
      cursor: feed.kind === "community" ? 0 : feed.url,
      seen: new Set(),
      pageSignatures: new Set(),
      started: false,
    })),
  };
}

export function copyNewsBoard(board: NewsBoard): NewsBoard {
  return {
    ...board,
    feeds: board.feeds.map((state) => ({
      ...state,
      seen: new Set(state.seen),
      pageSignatures: new Set(state.pageSignatures),
    })),
  };
}

/** Applies a new first page without reloading the pages retained for scrolling. */
export function retainNewsBoardPages(
  board: NewsBoard,
  previous: NewsBoard | undefined,
): void {
  for (const next of board.feeds) {
    if (next.firstPage && next.cursor === null) continue;
    const prior = previous?.feeds.find(({ feed }) => feed.id === next.feed.id);
    const previousHead = prior?.firstPage;
    if (
      next.firstPage &&
      (!previousHead ||
        next.firstPage.length !== previousHead.length ||
        next.firstPage.some(
          (item, index) =>
            item.id !== previousHead[index].id ||
            !!item.isSticky !== !!previousHead[index].isSticky,
        ))
    ) {
      // A changed first page can shift every later cursor and invalidate prior page signatures.
      next.discardCachedOrdinary = true;
      continue;
    }
    const recent = new Map(next.items.map((item) => [item.id, item]));
    for (const item of [...(prior?.items ?? []), ...next.cached]) {
      if (recent.has(item.id)) continue;
      if (
        next.firstPage &&
        (item.isSticky || item.id.startsWith("kakao-maintenance-"))
      )
        continue;
      if (
        next.started &&
        !next.firstPage &&
        item.id.startsWith("kakao-maintenance-")
      )
        continue;
      recent.set(item.id, item);
    }
    next.items = [...recent.values()];

    if (!prior?.started) continue;
    next.headFailure = next.failure;
    const advanced =
      next.seen.size > 1 &&
      (prior.cursor === null || next.seen.has(prior.cursor));
    if (advanced) continue;
    next.failure = prior.failure;
    next.partial = prior.partial;
    next.firstPage ??= prior.firstPage;
    next.started = true;
    next.seen = new Set([...prior.seen, ...next.seen]);
    next.pageSignatures = new Set([
      ...prior.pageSignatures,
      ...next.pageSignatures,
    ]);
    if (prior.cursor !== null || prior.seen.size > 1)
      next.cursor = prior.cursor;
    if (prior.seen.size > 1) next.oldest = prior.oldest;
  }
}

export function dateOrder(a: NewsItem, b: NewsItem): number {
  return (b.publishedAt ?? 0) - (a.publishedAt ?? 0);
}

// This official forum thread forwards readers to the following community post.
export const FORWARDED_FORUM_POSTS: Readonly<Record<string, string>> = {
  "forum:ggg:4023062": "community:ggg:683",
};

export function boardItems(
  board: NewsBoard,
  throughPriority = Infinity,
  confirmedOnly = false,
): NewsItem[] {
  const feedRows = (state: FeedState) =>
    confirmedOnly && (state.failure || state.headFailure)
      ? [
          ...state.items,
          ...(state.partial ?? []),
          ...state.cached.filter((item) =>
            item.isSticky ? !state.firstPage : !state.discardCachedOrdinary,
          ),
        ]
      : state.items;
  const direct = new Set(
    board.feeds.flatMap((state) => feedRows(state).map(({ id }) => id)),
  );
  const items = new Map<string, NewsItem>();
  const feeds = board.feeds.filter(
    ({ feed }) => feed.priority <= throughPriority,
  );
  for (const priority of new Set(feeds.map(({ feed }) => feed.priority))) {
    const group = feeds.filter(({ feed }) => feed.priority === priority);
    const unique = new Map<string, NewsItem>();
    for (const row of group.flatMap(feedRows)) {
      const previous = unique.get(row.id);
      const better =
        !previous ||
        (previous.feedId?.startsWith("landing:") &&
          !row.feedId?.startsWith("landing:"));
      if (better)
        unique.set(
          row.id,
          previous?.isSticky ? { ...row, isSticky: true } : row,
        );
      else if (row.isSticky && !previous.isSticky)
        unique.set(row.id, { ...previous, isSticky: true });
    }
    const rows = [...unique.values()];
    if (group.length > 1) rows.sort(dateOrder);
    const cutoff =
      confirmedOnly && group.length > 1 && !group.some((state) => state.failure)
        ? Math.max(
            ...group.map(({ cursor, oldest }) =>
              cursor !== null ? (oldest ?? -Infinity) : -Infinity,
            ),
          )
        : -Infinity;
    for (const item of rows) {
      if (
        !item.isSticky &&
        cutoff !== -Infinity &&
        (item.publishedAt ?? 0) < cutoff
      )
        continue;
      if (direct.has(FORWARDED_FORUM_POSTS[item.id])) continue;
      const previous = items.get(item.id);
      if (!previous) items.set(item.id, item);
      else if (item.isSticky && !previous.isSticky)
        items.set(item.id, { ...previous, isSticky: true });
    }
  }
  return [...items.values()];
}

export function publishedBoardItems(board: NewsBoard): NewsItem[] {
  let remaining = board.target;
  return boardItems(board, Infinity, true).filter(({ isSticky }) => {
    if (isSticky) return true;
    if (remaining <= 0) return false;
    remaining--;
    return true;
  });
}

export function boardHasMore(board: NewsBoard): boolean {
  return (
    board.feeds.some(
      ({ cursor, headFailure }) => cursor !== null || !!headFailure,
    ) ||
    boardItems(board, Infinity, true).filter(({ isSticky }) => !isSticky)
      .length > board.target
  );
}

export async function fillNewsBoard(
  board: NewsBoard,
  target: number,
  fetchPage: (feed: NewsFeed, cursor: NewsCursor) => Promise<NewsPage>,
  shouldContinue: () => boolean,
  headsOnly = false,
  notificationBoundary?: (feedId: string) => NewsHeadBoundary | undefined,
): Promise<boolean> {
  board.target = Math.max(board.target, target);
  const attempted = new Set<FeedState>();
  let rounds = 0;
  for (const { feed } of board.feeds) {
    const group = board.feeds.filter(
      (state) => state.feed.priority === feed.priority,
    );
    if (group[0].feed !== feed) continue;
    const filledFromEarlier =
      boardItems(board, feed.priority - 1).filter((item) => !item.isSticky)
        .length >= target;

    while (true) {
      if (!shouldContinue()) return false;
      const ordinary = boardItems(board, feed.priority).filter(
        (item) => !item.isSticky,
      );
      const cutoff = ordinary[target - 1]?.publishedAt ?? 0;
      const candidates = group.filter(
        (state) =>
          state.cursor !== null &&
          (!state.failure || !attempted.has(state)) &&
          (headsOnly
            ? !state.started || state.headNeedsContinuation
            : filledFromEarlier
              ? state.headNeedsContinuation ||
                (state.feed.kind === "forum" && !state.started)
              : !state.started ||
                state.headNeedsContinuation ||
                state.failure ||
                ordinary.length < target ||
                (group.length > 1 &&
                  state.oldest !== undefined &&
                  state.oldest > cutoff)),
      );
      if (!candidates.length) break;

      await Promise.all(
        candidates.map(async (state) => {
          const cursor = state.cursor;
          if (cursor === null) return;
          attempted.add(state);
          try {
            const { items, next, oldest, failure, signature, maintenance } =
              await fetchPage(state.feed, cursor);
            if (!shouldContinue()) return;
            if (failure) {
              state.failure = failure;
              state.partial = items.map((item) =>
                state.started && state.feed.kind === "forum" && item.isSticky
                  ? { ...item, isSticky: false }
                  : item,
              );
              return;
            }
            const merged = new Map(state.items.map((item) => [item.id, item]));
            const rows = maintenance
              ? [
                  ...items,
                  ...state.cached.filter(
                    (item) => item.isSticky && item.id.startsWith("forum:"),
                  ),
                ]
              : items;
            for (const row of rows) {
              const item =
                state.started && state.feed.kind === "forum" && row.isSticky
                  ? { ...row, isSticky: false }
                  : row;
              const previous = merged.get(item.id);
              if (!previous) merged.set(item.id, item);
              else if (item.isSticky && !previous.isSticky)
                merged.set(item.id, { ...previous, isSticky: true });
            }
            state.items = [...merged.values()];
            state.failure = undefined;
            state.partial = undefined;
            const first = !state.started;
            if (first && !maintenance) state.firstPage = items;
            state.oldest = oldest;
            state.started = true;
            state.seen.add(cursor);
            const duplicate =
              !!signature && state.pageSignatures.has(signature);
            if (signature) state.pageSignatures.add(signature);
            state.cursor =
              next !== null && !state.seen.has(next) && !duplicate
                ? next
                : null;
            if ((first || state.headNeedsContinuation) && !maintenance) {
              const boundary = notificationBoundary?.(state.feed.id);
              state.observedHead = [...(state.observedHead ?? []), ...items];
              state.headNeedsContinuation = !!(
                boundary &&
                state.cursor !== null &&
                oldest !== undefined &&
                oldest >= boundary.newest &&
                !items.some(
                  ({ id, isSticky }) =>
                    !isSticky &&
                    boundary.identities.has(FORWARDED_FORUM_POSTS[id] ?? id),
                )
              );
            }
          } catch (error) {
            state.failure =
              error instanceof Error
                ? error
                : new Error("게시판을 읽을 수 없습니다.");
          }
        }),
      );
      if (++rounds % PAGES_PER_BATCH === 0) await scheduler.yield();
    }
  }
  return shouldContinue();
}
