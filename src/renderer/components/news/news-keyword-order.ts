import { useSyncExternalStore } from "react";

import { matchNewsKeywords } from "../../../shared/news-keywords";

import type { NewsKeywordPreferences } from "../../../shared/news-keywords";
import type { NewsItem } from "../../../shared/types";

// Compare local calendar dates, including days shorter or longer than 24 hours.
function calendarDay(date: Date) {
  return (
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
  );
}

const today = () => calendarDay(new Date());
const inactive = () => () => {};

function subscribeToDateChange(update: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    clearTimeout(timer);
    const now = new Date();
    const midnight = new Date(now).setHours(24, 0, 0, 0);
    timer = setTimeout(refresh, midnight - now.getTime());
  };
  function refresh() {
    update();
    schedule();
  }
  schedule();
  window.addEventListener("focus", refresh);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus", refresh);
  };
}

export function useNewsDay(enabled: boolean) {
  return useSyncExternalStore(
    enabled ? subscribeToDateChange : inactive,
    today,
  );
}

/** Keep the board's original order for all unpromoted rows. */
export function orderKeywordRows(
  items: NewsItem[],
  preferences: NewsKeywordPreferences | undefined,
  initialCount: number,
  day: number,
) {
  const rows = items.map((item, index) => {
    const matches = preferences?.keywords.length
      ? matchNewsKeywords(item.title, preferences.keywords)
      : [];
    let promoted = false;
    if (preferences?.pinEnabled && matches.length) {
      if (preferences.pinDays === 0) {
        promoted = index < initialCount;
      } else if (item.publishedAt !== undefined) {
        const age = day - calendarDay(new Date(item.publishedAt));
        promoted = age >= 0 && age < preferences.pinDays;
      }
    }
    return { item, matches, promoted };
  });
  if (rows.some((row) => row.promoted)) {
    rows.sort(
      (a, b) =>
        Number(b.promoted) - Number(a.promoted) ||
        (a.promoted
          ? (b.item.publishedAt ?? 0) - (a.item.publishedAt ?? 0)
          : 0),
    );
  }
  return rows;
}
