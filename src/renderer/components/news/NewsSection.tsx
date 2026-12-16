import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { orderKeywordRows, useNewsDay } from "./news-keyword-order";
import { newsRowInsets } from "./news-scroll";
import NewsItem from "./NewsItem";
import { useNewsVisibility } from "./useNewsVisibility";

import type { NewsKeywordPreferences } from "../../../shared/news-keywords";
import type {
  NewsItem as NewsItemType,
  NewsOpenMode,
  NewsSource,
  NewsViewSnapshot,
} from "../../../shared/types";

interface NewsSectionProps {
  title: string;
  items: NewsItemType[];
  forumUrl: string;
  openMode: NewsOpenMode;
  onShowModal: (item: NewsItemType, source: NewsSource) => void;
  wide: boolean;
  initialCount: number;
  loadMoreCount: number;
  visibilityEnabled: boolean;
  deferInitialLoad?: boolean;
  newsView?: NewsViewSnapshot;
  source: NewsSource;
  keywordPreferences?: NewsKeywordPreferences;
}

function useNewsGroup(source: NewsSource, group: "pinned" | "priority") {
  const key = `poe-launcher:${group}-open:${source.game}:${source.service}:${source.category}`;
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem(key) !== "false";
    } catch {
      return true;
    }
  });
  const toggle = () => {
    setOpen(!open);
    try {
      window.localStorage.setItem(key, String(!open));
    } catch {
      // Keep the toggle usable when profile storage is unavailable.
    }
  };
  return { group, open, toggle };
}

const NewsSection: React.FC<NewsSectionProps> = ({
  title,
  items,
  forumUrl,
  openMode,
  onShowModal,
  wide,
  initialCount,
  loadMoreCount,
  visibilityEnabled,
  deferInitialLoad,
  newsView,
  source,
  keywordPreferences,
}) => {
  const [visibleCount, setVisibleCount] = useState(initialCount);
  const priorityGroup = useNewsGroup(source, "priority");
  const pinGroup = useNewsGroup(source, "pinned");
  const [isLoading, setIsLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const previousOpen = useRef({
    pinned: pinGroup.open,
    priority: priorityGroup.open,
  });
  const requestPending = useRef(false);
  const initialRequest = useRef(false);
  const listId = useId();
  const board = newsView?.boards[source.category];
  const pinByDate = !!(
    keywordPreferences?.pinEnabled &&
    keywordPreferences.pinDays &&
    keywordPreferences.keywords.length
  );
  const day = useNewsDay(pinByDate);
  const groups = useMemo(() => {
    const official = items.filter(({ isSticky }) => isSticky);
    const ordinary = items.filter(({ isSticky }) => !isSticky);
    // Official pins arrive with the first page and never consume ordinary slots.
    // A dated match can also come from a later page already in the cache.
    const rows = orderKeywordRows(
      [
        ...official,
        ...(pinByDate ? ordinary : ordinary.slice(0, visibleCount)),
      ],
      keywordPreferences,
      official.length + initialCount,
      day,
    );
    const promoted: typeof rows = [];
    const pinned: typeof rows = [];
    const regular: typeof rows = [];
    let shownCount = 0;
    for (const row of rows) {
      if (!row.item.isSticky) {
        if (shownCount >= visibleCount) continue;
        shownCount++;
      }
      if (row.promoted) promoted.push(row);
      else if (row.item.isSticky) pinned.push(row);
      else regular.push(row);
    }
    return {
      promoted,
      pinned,
      regular,
      shownCount,
      ordinaryCount: ordinary.length,
    };
  }, [items, visibleCount, pinByDate, keywordPreferences, initialCount, day]);
  const { promoted, pinned, regular, shownCount, ordinaryCount } = groups;
  const bothGroups = promoted.length > 0 && pinned.length > 0;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (priorityGroup.open && !previousOpen.current.priority) {
      list.scrollTop = 0;
    } else if (pinGroup.open && !previousOpen.current.pinned) {
      const firstPin = list.querySelector<HTMLElement>(
        ".news-pinned-toggle + .news-item-container",
      );
      list.scrollTop = firstPin
        ? firstPin.offsetTop - newsRowInsets(list)(firstPin).top
        : 0;
    }
    previousOpen.current = {
      pinned: pinGroup.open,
      priority: priorityGroup.open,
    };
  }, [pinGroup.open, priorityGroup.open]);

  useNewsVisibility(
    listRef,
    visibilityEnabled,
    newsView,
    source,
    groups,
    pinGroup.open,
    priorityGroup.open,
  );

  const requestPage = useCallback(
    async (target: number) => {
      if (!newsView?.active || !board?.hasMore || requestPending.current)
        return false;
      requestPending.current = true;
      setIsLoading(true);
      try {
        return await window.electronAPI.loadMoreNews({
          ...source,
          generation: newsView.generation,
          selectionRevision: newsView.selectionRevision,
          boardRevision: board.revision,
          target,
        });
      } catch {
        return false;
      } finally {
        requestPending.current = false;
        setIsLoading(false);
      }
    },
    [board, newsView, source],
  );

  useEffect(() => {
    if (
      initialRequest.current ||
      deferInitialLoad ||
      !visibilityEnabled ||
      !newsView?.active ||
      !board?.hasMore ||
      board.failed ||
      (!board.revision && !ordinaryCount) ||
      ordinaryCount >= initialCount
    )
      return;
    initialRequest.current = true;
    void requestPage(initialCount).then((accepted) => {
      if (!accepted) initialRequest.current = false;
    });
  }, [
    board,
    deferInitialLoad,
    initialCount,
    newsView,
    ordinaryCount,
    requestPage,
    visibilityEnabled,
  ]);

  const loadMore = async (retry = false) => {
    if (requestPending.current || !visibilityEnabled || !newsView?.active)
      return;
    const target = Math.min(
      Number.MAX_SAFE_INTEGER,
      Math.max(initialCount, shownCount + loadMoreCount),
    );
    if (
      !retry &&
      (ordinaryCount >= target || !board?.hasMore || board.failed)
    ) {
      setVisibleCount((current) => Math.max(current, target));
    } else if (await requestPage(target)) {
      setVisibleCount((current) => Math.max(current, target));
    }
  };

  const renderItem = ({ item, matches }: (typeof regular)[number]) => {
    return (
      <NewsItem
        key={item.id}
        item={item}
        source={source}
        openMode={openMode}
        onRead={(id) => void window.electronAPI.markNewsAsRead(id, source)}
        onShowModal={onShowModal}
        highlight={
          keywordPreferences && matches.length
            ? { mode: keywordPreferences.highlightMode, matches }
            : undefined
        }
      />
    );
  };

  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const { clientHeight, scrollHeight, scrollTop } = event.currentTarget;
    if (
      scrollHeight > clientHeight &&
      scrollHeight - scrollTop - clientHeight <= 16 &&
      (ordinaryCount > shownCount || (board?.hasMore && !board.failed))
    ) {
      void loadMore();
    }
  };

  const renderToggle = (
    { group, open, toggle }: ReturnType<typeof useNewsGroup>,
    count: number,
  ) =>
    count > 0 && (
      <button
        key={group}
        className={`news-group-toggle news-${group}-toggle`}
        aria-expanded={open}
        aria-controls={listId}
        type="button"
        onClick={toggle}
      >
        <span aria-hidden="true">{open ? "▾" : "▸"}</span>{" "}
        {group === "priority" ? "관심글" : "고정글"} {count}개
      </button>
    );
  const priorityToggle = renderToggle(priorityGroup, promoted.length);
  const pinToggle = renderToggle(pinGroup, pinned.length);
  // Keep all items under the same parent so a change of group preserves an open article.
  const posts: React.ReactNode[] = [];
  if (bothGroups) posts.push(priorityToggle);
  if (priorityGroup.open) posts.push(...promoted.map(renderItem));
  if (bothGroups) posts.push(pinToggle);
  if (pinGroup.open) posts.push(...pinned.map(renderItem));
  const showPriority = priorityGroup.open && promoted.length > 0;
  const showPins = pinGroup.open && pinned.length > 0;
  if ((showPriority || showPins) && regular.length) {
    posts.push(
      <div
        key="regular-divider"
        className="news-pinned-divider"
        role="separator"
        aria-label="일반 게시글"
      >
        일반 게시글
      </div>,
    );
  }
  posts.push(...regular.map(renderItem));

  return (
    <section
      className={wide ? "news-section event-news-section" : "news-section"}
    >
      <div
        className={
          wide ? "news-section-header long" : "news-section-header short"
        }
      >
        <h3 className="news-section-title">{title}</h3>
        <button
          className="view-more-btn"
          onClick={() => window.open(forumUrl, "_blank")}
          type="button"
        >
          자세히 보기{" "}
          <span className="arrow" aria-hidden="true">
            ▶
          </span>
        </button>
      </div>

      {!bothGroups && (priorityToggle || pinToggle)}

      <div
        id={listId}
        className={bothGroups ? "news-list news-list-grouped" : "news-list"}
        ref={listRef}
        onScroll={handleScroll}
      >
        {posts}
        {!items.length && !board?.failed && (
          <div className="no-news">
            {board?.revision
              ? board.hasMore
                ? "이 페이지에서 표시할 게시글을 찾지 못했습니다."
                : "게시글이 없습니다."
              : "게시글을 불러오는 중…"}
          </div>
        )}
        {(ordinaryCount > shownCount || board?.hasMore) && (
          <button
            className="news-more-button"
            type="button"
            disabled={isLoading}
            onClick={() => void loadMore(!!board?.failed)}
          >
            {isLoading
              ? "불러오는 중…"
              : board?.failed
                ? "불러오기 다시 시도"
                : "게시글 더 보기"}
          </button>
        )}
      </div>
    </section>
  );
};

export default NewsSection;
