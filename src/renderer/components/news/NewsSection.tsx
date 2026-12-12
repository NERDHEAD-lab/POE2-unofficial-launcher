import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { orderKeywordRows, useNewsDay } from "./news-keyword-order";
import NewsItem from "./NewsItem";
import { useNewsVisibility } from "./useNewsVisibility";
import { matchNewsKeywords } from "../../../shared/news-keywords";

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
  const pinnedStorageKey = `poe-launcher:pinned-open:${source.game}:${source.service}:${source.category}`;
  const [pinnedOpen, setPinnedOpen] = useState(() => {
    try {
      return window.localStorage.getItem(pinnedStorageKey) !== "false";
    } catch {
      return true;
    }
  });
  const [isLoading, setIsLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const requestPending = useRef(false);
  const initialRequest = useRef(false);
  const pinnedId = useId();
  const board = newsView?.boards[source.category];
  const pinned = useMemo(
    () => items.filter(({ isSticky }) => isSticky),
    [items],
  );
  const ordinary = useMemo(
    () => items.filter(({ isSticky }) => !isSticky),
    [items],
  );
  const pinByDate = !!(
    keywordPreferences?.pinEnabled &&
    keywordPreferences.pinDays &&
    keywordPreferences.keywords.length
  );
  const day = useNewsDay(pinByDate);
  const shown = useMemo(() => {
    // A cached board can already contain more than one page on re-entry.
    const candidates = pinByDate ? ordinary : ordinary.slice(0, visibleCount);
    return orderKeywordRows(
      candidates,
      keywordPreferences,
      initialCount,
      day,
    ).slice(0, visibleCount);
  }, [
    ordinary,
    visibleCount,
    pinByDate,
    keywordPreferences,
    initialCount,
    day,
  ]);
  useNewsVisibility(
    listRef,
    visibilityEnabled,
    newsView,
    source,
    shown,
    pinnedOpen,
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
      (!board.revision && !ordinary.length) ||
      ordinary.length >= initialCount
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
    ordinary.length,
    requestPage,
    visibilityEnabled,
  ]);

  const loadMore = async (retry = false) => {
    if (requestPending.current || !visibilityEnabled || !newsView?.active)
      return;
    const target = Math.min(
      Number.MAX_SAFE_INTEGER,
      Math.max(initialCount, shown.length + loadMoreCount),
    );
    if (
      !retry &&
      (ordinary.length >= target || !board?.hasMore || board.failed)
    ) {
      setVisibleCount((current) => Math.max(current, target));
    } else if (await requestPage(target)) {
      setVisibleCount((current) => Math.max(current, target));
    }
  };

  const renderItem = (
    item: NewsItemType,
    matches = keywordPreferences
      ? matchNewsKeywords(item.title, keywordPreferences.keywords)
      : [],
  ) => {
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

  const togglePinned = () => {
    const nextOpen = !pinnedOpen;
    if (nextOpen && listRef.current) listRef.current.scrollTop = 0;
    setPinnedOpen(nextOpen);
    try {
      window.localStorage.setItem(pinnedStorageKey, String(nextOpen));
    } catch {
      // Keep the toggle usable when profile storage is unavailable.
    }
  };

  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const { clientHeight, scrollHeight, scrollTop } = event.currentTarget;
    if (
      scrollHeight > clientHeight &&
      scrollHeight - scrollTop - clientHeight <= 16 &&
      (ordinary.length > shown.length || (board?.hasMore && !board.failed))
    ) {
      void loadMore();
    }
  };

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

      {!!pinned.length && (
        <button
          className="news-pinned-toggle"
          aria-expanded={pinnedOpen}
          aria-controls={pinnedId}
          type="button"
          onClick={togglePinned}
        >
          <span aria-hidden="true">{pinnedOpen ? "▾" : "▸"}</span> 고정글{" "}
          {pinned.length}개
        </button>
      )}

      <div className="news-list" ref={listRef} onScroll={handleScroll}>
        {!!pinned.length && (
          <div id={pinnedId} hidden={!pinnedOpen}>
            {pinnedOpen && pinned.map((item) => renderItem(item))}
          </div>
        )}
        {pinnedOpen && pinned.length > 0 && shown.length > 0 && (
          <div
            className="news-pinned-divider"
            role="separator"
            aria-label="일반 게시글"
          >
            일반 게시글
          </div>
        )}
        {shown.map(({ item, matches }) => renderItem(item, matches))}
        {!items.length && !board?.failed && (
          <div className="no-news">
            {board?.revision
              ? board.hasMore
                ? "이 페이지에서 표시할 게시글을 찾지 못했습니다."
                : "게시글이 없습니다."
              : "게시글을 불러오는 중…"}
          </div>
        )}
        {(ordinary.length > shown.length || board?.hasMore) && (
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
