import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import "./BoardTooltip.css";

interface BoardTooltipProps {
  trigger: (descriptionId: string) => ReactNode;
  children: ReactNode;
  className?: string;
  placement?: "top" | "bottom" | "right";
  overflowRef?: RefObject<HTMLElement | null>;
}

function isTitleClipped(text: HTMLElement) {
  // Both rectangles retain subpixel widths when the launcher scales the list.
  const range = document.createRange();
  range.selectNodeContents(text);
  return (
    range.getBoundingClientRect().width > text.getBoundingClientRect().width
  );
}

export function BoardTooltip({
  trigger,
  children,
  className = "",
  placement = "bottom",
  overflowRef,
  ...attributes
}: BoardTooltipProps) {
  const id = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  function show() {
    const text = overflowRef?.current;
    if (!overflowRef || (text && isTitleClipped(text))) setOpen(true);
  }

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const tip = tooltipRef.current;
    if (!open || !anchor || !tip) return;

    const dismiss = () => setOpen(false);
    const position = () => {
      const text = overflowRef?.current;
      if (text && !isTitleClipped(text)) return dismiss();
      const rect = anchor.getBoundingClientRect();
      const box = tip.getBoundingClientRect();
      const scale = box.width / (tip.offsetWidth || 1);
      const gap = 10 * scale;
      if (placement === "right") {
        const right = rect.right + gap;
        const left = rect.left - gap - box.width;
        if (right + box.width <= window.innerWidth - 8 || left >= 8) {
          tip.style.left =
            (right + box.width <= window.innerWidth - 8 ? right : left) + "px";
          tip.style.top =
            Math.max(
              8,
              Math.min(rect.top, window.innerHeight - box.height - 8),
            ) + "px";
          return;
        }
      }
      const left = rect.left + (rect.width - box.width) / 2;
      const below = rect.bottom + gap;
      const above = rect.top - box.height - gap;
      const useAbove =
        (placement === "top" && above >= 8) ||
        below + box.height > window.innerHeight - 8;
      tip.style.left =
        Math.max(8, Math.min(left, window.innerWidth - box.width - 8)) + "px";
      tip.style.top = Math.max(8, useAbove ? above : below) + "px";
    };

    // The top layer escapes the dashboard's clipped scrolling lists.
    tip.showPopover();
    position();
    const observer = new ResizeObserver(position);
    observer.observe(anchor);
    observer.observe(tip);
    if (overflowRef?.current) observer.observe(overflowRef.current);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("blur", dismiss);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("blur", dismiss);
      tip.hidePopover();
    };
  }, [open, overflowRef, placement]);

  return (
    <span
      {...attributes}
      ref={anchorRef}
      className={`board-tooltip-trigger ${className}`}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") show();
      }}
      onPointerLeave={(event) => {
        if (!event.currentTarget.querySelector(":focus-visible"))
          setOpen(false);
      }}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) show();
      }}
      onBlur={() => setOpen(false)}
      onClickCapture={() => setOpen(false)}
    >
      {trigger(id)}
      <span
        ref={tooltipRef}
        id={id}
        role="tooltip"
        popover="hint"
        className="board-tooltip"
        onToggle={(event) => {
          if (event.newState === "closed") setOpen(false);
        }}
      >
        {children}
      </span>
    </span>
  );
}
