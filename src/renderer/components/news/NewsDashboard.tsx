import React, { useEffect, useMemo, useState } from "react";

import "./NewsDashboard.css";
import NewsSection from "./NewsSection";
import {
  NEWS_BOARD_LABELS,
  NEWS_INITIAL_COUNT,
  NEWS_LOAD_MORE_COUNT,
  getNewsBoardUrl,
  normalizeNewsCount,
} from "../../../shared/news-config";
import { normalizeNewsKeywordPreferences } from "../../../shared/news-keywords";

import type {
  AppConfig,
  NewsSource,
  NewsItem,
  NewsViewSnapshot,
} from "../../../shared/types";

interface NewsDashboardProps {
  activeGame: AppConfig["activeGame"];
  serviceChannel: AppConfig["serviceChannel"];
  openMode: AppConfig["newsOpenMode"];
  initialCount: number;
  loadMoreCount: number;
  keywordPreferences?: AppConfig["newsKeywordPreferences"];
  onItemClick: (item: NewsItem, source: NewsSource) => void;
  visibilityBlocked: boolean;
}

const NewsDashboard: React.FC<NewsDashboardProps> = ({
  activeGame,
  serviceChannel,
  openMode,
  initialCount,
  loadMoreCount,
  keywordPreferences,
  onItemClick,
  visibilityBlocked,
}) => {
  const [snapshot, setSnapshot] = useState<NewsViewSnapshot>();
  const keywords = useMemo(
    () => normalizeNewsKeywordPreferences(keywordPreferences),
    [keywordPreferences],
  );
  const sources = useMemo(
    () =>
      ({
        notice: {
          game: activeGame,
          service: serviceChannel,
          category: "notice",
        },
        "patch-notes": {
          game: activeGame,
          service: serviceChannel,
          category: "patch-notes",
        },
        events: {
          game: activeGame,
          service: serviceChannel,
          category: "events",
        },
      }) satisfies Record<NewsSource["category"], NewsSource>,
    [activeGame, serviceChannel],
  );

  useEffect(() => {
    let disposed = false;
    let requestSerial = 0;
    const loadView = async () => {
      const request = ++requestSerial;
      try {
        const view = await window.electronAPI.getNewsView(
          activeGame,
          serviceChannel,
        );
        if (
          !disposed &&
          request === requestSerial &&
          view.game === activeGame &&
          view.service === serviceChannel
        ) {
          setSnapshot((previous) =>
            previous && previous.revision > view.revision ? previous : view,
          );
        }
      } catch {
        // Keep the last known snapshot during an IPC interruption.
      }
    };
    const unsubscribe = window.electronAPI.onNewsUpdated(() => void loadView());
    void loadView();
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [activeGame, serviceChannel]);

  const view =
    snapshot?.game === activeGame && snapshot.service === serviceChannel
      ? snapshot
      : undefined;
  const firstCount = normalizeNewsCount(initialCount, NEWS_INITIAL_COUNT);
  const nextCount = normalizeNewsCount(loadMoreCount, NEWS_LOAD_MORE_COUNT);
  const renderSection = (
    category: NewsSource["category"],
    items: NewsItem[] | undefined,
  ) => {
    const source = sources[category];
    return (
      <NewsSection
        key={[activeGame, serviceChannel, category, firstCount].join("-")}
        title={NEWS_BOARD_LABELS[category]}
        items={items ?? []}
        forumUrl={getNewsBoardUrl(source)}
        openMode={openMode}
        onShowModal={onItemClick}
        wide={category === "events"}
        initialCount={firstCount}
        loadMoreCount={nextCount}
        keywordPreferences={keywords}
        visibilityEnabled={!!view && !visibilityBlocked}
        newsView={view}
        source={source}
      />
    );
  };

  return (
    <>
      <div className="event-news-container">
        {renderSection("events", view?.events)}
      </div>
      <div className="news-dashboard-container">
        <div className="news-dashboard-content">
          {renderSection("notice", view?.notices)}
          <div className="divider" />
          {renderSection("patch-notes", view?.patchNotes)}
        </div>
      </div>
    </>
  );
};

export default NewsDashboard;
