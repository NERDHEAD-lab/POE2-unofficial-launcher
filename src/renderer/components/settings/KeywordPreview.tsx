import { useMemo } from "react";

import { orderKeywordRows, useNewsDay } from "../news/news-keyword-order";
import NewsItem from "../news/NewsItem";

import type { NewsKeywordPreferences } from "../../../shared/news-keywords";
import type { NewsItem as Post } from "../../../shared/types";

const source = {
  game: "POE2",
  service: "Kakao Games",
  category: "events",
} as const;

function examplePosts(day: number, keyword: string): Post[] {
  const examples = [
    [0, "주말 서버 점검 안내"],
    [
      1,
      keyword === "드롭스"
        ? "트위치 드롭스 이벤트 안내"
        : keyword + " 이벤트 안내",
    ],
    [2, "보관함 할인 안내"],
    [10, "신규 리그 " + keyword + " 보상 안내"],
    [12, "신규 리그 출시 일정 안내"],
  ] as const;
  return examples.map(([age, title]) => {
    const date = new Date((day - age) * 86400000);
    const month = date.getUTCMonth();
    const dateOfMonth = date.getUTCDate();
    return {
      id: "keyword-preview-" + age,
      title,
      date: `${month + 1}. ${dateOfMonth}.`,
      publishedAt: new Date(
        date.getUTCFullYear(),
        month,
        dateOfMonth,
      ).getTime(),
      link: "",
      type: "events",
    };
  });
}

export default function KeywordPreview({
  preferences,
  modeLabel,
}: {
  preferences: NewsKeywordPreferences;
  modeLabel?: string;
}) {
  const day = useNewsDay(true);
  const rows = useMemo(() => {
    const keywords = preferences.keywords.length
      ? preferences.keywords
      : ["드롭스"];
    const posts = examplePosts(day, keywords[0]);
    return orderKeywordRows(
      posts,
      { ...preferences, keywords },
      posts.length,
      day,
    );
  }, [day, preferences]);
  const count = rows.filter((row) => row.promoted).length;
  return (
    <figure
      className="news-keyword-preview"
      aria-label={[
        "미리보기",
        rows.find(({ matches }) => matches.length)?.item.title,
        modeLabel,
      ].join(" · ")}
    >
      <figcaption>
        미리보기
        <span className="setting-description" aria-live="polite">
          최초 표시 수 {rows.length}개 기준 ·{" "}
          {preferences.pinEnabled ? `상단 고정 ${count}개` : "최신순"}
        </span>
      </figcaption>
      <div inert>
        {rows.map(({ item, matches }) => (
          <NewsItem
            key={item.id}
            item={item}
            source={source}
            openMode="modal"
            highlight={
              matches.length
                ? { mode: preferences.highlightMode, matches }
                : undefined
            }
            onRead={() => {}}
            onShowModal={() => {}}
          />
        ))}
      </div>
    </figure>
  );
}
