import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

import "./ToolDialog.css";

interface Props {
  name: string;
  title: string;
  icon: string;
  initialFocus: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function ToolDialog({
  name,
  title,
  icon,
  initialFocus,
  busy,
  onClose,
  children,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.querySelector<HTMLElement>(initialFocus)?.focus();
    return () => {
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        !opener.closest("[inert]")
      )
        opener.focus();
    };
  }, [initialFocus]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const controls = ref.current?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
    );
    if (!controls?.length) return;
    const first = controls[0],
      last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className={`tool-dialog-overlay ${name}-overlay`} onClick={onClose}>
      <div
        ref={ref}
        className={`tool-dialog ${name}-modal`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={name + "-title"}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <header className="tool-dialog-header">
          <span
            className="material-symbols-outlined tool-dialog-icon"
            aria-hidden="true"
          >
            {icon}
          </span>
          <h2 id={name + "-title"}>{title}</h2>
          <button
            type="button"
            className={`tool-dialog-close ${name}-close`}
            aria-label={title + " 닫기"}
            aria-disabled={busy}
            onClick={onClose}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              close
            </span>
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
