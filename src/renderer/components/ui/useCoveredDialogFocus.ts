import { useLayoutEffect, useRef, type FocusEvent } from "react";

/** Return to the same control when a child dialog closes, even if its opener was removed. */
export function useCoveredDialogFocus(
  isOpen: boolean,
  covered: boolean,
  fallbackSelector?: string,
) {
  const ref = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<HTMLElement | null>(null);
  const wasCovered = useRef(false);

  useLayoutEffect(() => {
    if (isOpen && !covered && wasCovered.current && ref.current) {
      const previous = lastFocused.current;
      const target =
        previous &&
        ref.current.contains(previous) &&
        !previous.matches(":disabled")
          ? previous
          : (fallbackSelector &&
              ref.current.querySelector<HTMLElement>(fallbackSelector)) ||
            ref.current.querySelector<HTMLElement>("button:not(:disabled)");
      target?.focus({ preventScroll: true });
    }
    wasCovered.current = isOpen && covered;
    if (!isOpen) lastFocused.current = null;
  }, [isOpen, covered, fallbackSelector]);

  return {
    ref,
    onFocusCapture: (event: FocusEvent<HTMLDivElement>) => {
      lastFocused.current = event.target;
    },
  };
}
