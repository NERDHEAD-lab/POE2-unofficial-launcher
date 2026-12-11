import { useEffect, type RefObject } from "react";

export function useScrollToSetting(
  target: RefObject<HTMLElement | null>,
  isHighlighted = false,
) {
  useEffect(() => {
    if (!isHighlighted || !target.current) return;
    // Wait for the settings modal transition and its dependent controls to settle.
    const timer = setTimeout(() => {
      target.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 500);
    return () => clearTimeout(timer);
  }, [isHighlighted, target]);
}
