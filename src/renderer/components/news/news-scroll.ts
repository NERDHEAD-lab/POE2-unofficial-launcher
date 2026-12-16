export const EXPANDED_NEWS_SCROLL_MARGIN = 4;

// The second sticky header sits below interest rows, and above all other rows.
// Keep visibility reports and scrolling on the same unobstructed region.
export function newsRowInsets(list: HTMLElement) {
  const pin = list.querySelector<HTMLElement>(":scope > .news-pinned-toggle");
  const height = pin?.offsetHeight ?? 0;
  const step =
    pin && height ? height + parseFloat(getComputedStyle(pin).marginBottom) : 0;
  const before = { top: step, bottom: height };
  const after = { top: 2 * step, bottom: 0 };
  return (row: Element) =>
    pin && pin.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_PRECEDING
      ? before
      : after;
}

export type ExpandedNewsScrollSnapshot = {
  containerScrollTop: number;
  containerTop: number;
  containerBottom: number;
  itemTop: number;
  itemBottom: number;
  contentBottom?: number;
  margin?: number;
};

export function getExpandedNewsScrollTop(
  snapshot: ExpandedNewsScrollSnapshot,
): number | null {
  const margin = snapshot.margin ?? EXPANDED_NEWS_SCROLL_MARGIN;
  const bottom = snapshot.contentBottom ?? snapshot.itemBottom;
  const isItemAboveView = snapshot.itemTop < snapshot.containerTop;
  const isExpandedContentClipped = bottom > snapshot.containerBottom;

  if (!isItemAboveView && !isExpandedContentClipped) {
    return null;
  }

  return Math.max(
    0,
    snapshot.containerScrollTop +
      snapshot.itemTop -
      snapshot.containerTop -
      margin,
  );
}

export function scrollExpandedNewsItemIntoView(itemElement: HTMLElement) {
  const scrollContainer = itemElement.closest(
    ".news-list",
  ) as HTMLElement | null;
  if (!scrollContainer) return;

  // The launcher scales its whole surface. Use the list's unscaled layout
  // coordinates for both the item and the scroll target.
  const { scrollTop, clientHeight } = scrollContainer;
  const insets = newsRowInsets(scrollContainer)(itemElement);
  const targetTop = getExpandedNewsScrollTop({
    containerScrollTop: scrollTop,
    containerTop: scrollTop + insets.top,
    containerBottom: scrollTop + clientHeight - insets.bottom,
    itemTop: itemElement.offsetTop,
    itemBottom: itemElement.offsetTop + itemElement.offsetHeight,
  });

  if (targetTop === null) return;

  scrollContainer.scrollTo({
    top: targetTop,
    behavior: "smooth",
  });
}
