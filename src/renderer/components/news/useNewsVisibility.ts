import { useLayoutEffect, type RefObject } from "react";

import { newsRowInsets } from "./news-scroll";

import type { NewsSource, NewsViewSnapshot } from "../../../shared/types";

/** Reports only titles intersecting the actual list scrollport. Main owns all
 * read state and rejects late activation/selection reports. */
export function useNewsVisibility(
  listRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  view: NewsViewSnapshot | undefined,
  source: NewsSource | undefined,
  visibleRows: object,
  pinnedOpen: boolean,
  priorityOpen: boolean,
) {
  useLayoutEffect(() => {
    const list = listRef.current;
    if (
      !enabled ||
      !list ||
      !view?.active ||
      !source ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    let cancelled = false;
    const reported = new Set<string>();
    const report: IntersectionObserverCallback = (entries) => {
      if (cancelled || document.visibilityState !== "visible") return;
      const ids = entries
        .filter(
          (entry) =>
            entry.isIntersecting &&
            entry.intersectionRect.width > 0 &&
            entry.intersectionRect.height > 0,
        )
        .map((entry) => (entry.target as HTMLElement).dataset.newsTitleId)
        .filter((id): id is string => !!id && !reported.has(id));
      if (!ids.length) return;
      ids.forEach((id) => reported.add(id));
      void window.electronAPI.reportNewsDisplayed({
        ...source,
        generation: view.generation,
        selectionRevision: view.selectionRevision,
        ids,
      });
    };
    const insetsFor = newsRowInsets(list);
    const observers = new Map<string, IntersectionObserver>();
    list.querySelectorAll("[data-news-title-id]").forEach((title) => {
      const { top, bottom } = insetsFor(title);
      const rootMargin = `${-top}px 0px ${-bottom}px 0px`;
      let observer = observers.get(rootMargin);
      if (!observer) {
        observer = new IntersectionObserver(report, { root: list, rootMargin });
        observers.set(rootMargin, observer);
      }
      observer.observe(title);
    });
    return () => {
      cancelled = true;
      observers.forEach((observer) => observer.disconnect());
    };
  }, [listRef, enabled, view, source, visibleRows, pinnedOpen, priorityOpen]);
}
