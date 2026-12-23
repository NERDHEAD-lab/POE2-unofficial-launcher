import React, { useEffect, useRef, useState } from "react";

import itemBg from "../../assets/layout/img-news-bg.png";
import { logger } from "../../utils/logger";
import { BoardTooltip } from "./BoardTooltip";
import { CommunityUpdatesLoading } from "./CommunityUpdatesLoading";
import { getNewsContentClassName, renderNewsContentHtml } from "./news-content";
import { scrollExpandedNewsItemIntoView } from "./news-scroll";

import type { NewsHighlightMode } from "../../../shared/news-keywords";
import type {
  NewsItem as NewsItemType,
  NewsOpenMode,
  NewsSource,
} from "../../../shared/types";

interface NewsItemProps {
  item: NewsItemType;
  source: NewsSource;
  openMode: NewsOpenMode;
  onRead: (id: string) => void;
  onShowModal: (item: NewsItemType, source: NewsSource) => void;
  highlight?: { mode: NewsHighlightMode; matches: string[] };
}

const NewsItem: React.FC<NewsItemProps> = ({
  item,
  source,
  openMode,
  onRead,
  onShowModal,
  highlight,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [content, setContent] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const itemRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const pendingOpenScrollRef = useRef(false);

  useEffect(() => {
    if (!isExpanded || !pendingOpenScrollRef.current) return;

    const frameId = window.requestAnimationFrame(() => {
      if (itemRef.current) {
        scrollExpandedNewsItemIntoView(itemRef.current);
      }

      if (content || !isLoading) {
        pendingOpenScrollRef.current = false;
      }
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [content, isExpanded, isLoading]);

  useEffect(() => {
    if (openMode !== "modal") return;

    pendingOpenScrollRef.current = false;

    let isCancelled = false;
    void Promise.resolve().then(() => {
      if (isCancelled) return;
      setIsExpanded(false);
      setIsLoading(false);
    });

    return () => {
      isCancelled = true;
    };
  }, [openMode]);

  const handleToggle = () => {
    if (openMode === "modal") {
      onShowModal(item, source);
      onRead(item.id);
      return;
    }

    const nextExpanded = !isExpanded;
    if (nextExpanded) {
      onRead(item.id);
      pendingOpenScrollRef.current = true;
      setContent(null);
      setIsLoading(true);
    } else {
      pendingOpenScrollRef.current = false;
    }

    setIsExpanded(nextExpanded);
  };

  useEffect(() => {
    if (!isExpanded || openMode !== "inline") return;
    let cancelled = false;
    const load = async () => {
      let cached: string | null = null;
      try {
        cached = await window.electronAPI.getNewsContentCache(source, item.id);
        if (cancelled) return;
        if (cached) setContent(cached);
        const result = await window.electronAPI.getNewsContent(source, item.id);
        if (!cancelled) setContent(result);
      } catch (error) {
        logger.error("Failed to load news content:", error);
        if (!cached && !cancelled)
          setContent("내용을 불러오는 데 실패했습니다.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [isExpanded, item.id, openMode, source]);

  const bordered = highlight && highlight.mode !== "star";
  return (
    <div
      ref={itemRef}
      className={`news-item-container ${isExpanded ? "expanded" : ""}`}
      style={{ backgroundImage: `url(${itemBg})` }}
    >
      <BoardTooltip
        overflowRef={titleRef}
        trigger={() => (
          <button
            className={
              bordered
                ? "news-item-header news-keyword-border"
                : "news-item-header"
            }
            onClick={handleToggle}
            aria-expanded={openMode === "inline" ? isExpanded : undefined}
            aria-description={
              highlight
                ? "관심 키워드 " + highlight.matches.join(", ")
                : undefined
            }
            type="button"
          >
            <div className="news-item-title-row" data-news-title-id={item.id}>
              {item.isSticky && <span className="news-sticky-icon">📌</span>}
              {highlight && highlight.mode !== "border" && (
                <span className="news-keyword-star" aria-hidden="true">
                  ★
                </span>
              )}
              <span ref={titleRef} className="news-item-title">
                {item.title}
              </span>
              {item.isNew && <span className="new-badge">N</span>}
            </div>
            <span className="news-item-date">{item.date}</span>
          </button>
        )}
      >
        <strong>{item.title}</strong>
      </BoardTooltip>

      {isExpanded && (
        <div className="news-item-content-wrapper">
          <button
            className="news-browser-btn"
            type="button"
            onClick={(e) => {
              e.stopPropagation(); // 부모의 toggle 이벤트 전파 방지
              window.open(item.link, "_blank");
            }}
          >
            <span>🌐</span> 브라우저에서 보기
          </button>

          <div className="news-scroll-view">
            {isLoading && !content ? (
              <div className="news-content-loading">내용을 불러오는 중…</div>
            ) : (
              <div
                className={getNewsContentClassName(item, "inline")}
                onClick={(e) => {
                  const target = e.target as HTMLElement;
                  const anchor = target.closest("a");
                  if (anchor && anchor.href) {
                    e.preventDefault();
                    window.open(anchor.href, "_blank");
                  }
                }}
                dangerouslySetInnerHTML={{
                  __html: renderNewsContentHtml(item, content || ""),
                }}
              />
            )}
            {isLoading && content && <CommunityUpdatesLoading item={item} />}
          </div>
        </div>
      )}
    </div>
  );
};

export default NewsItem;
