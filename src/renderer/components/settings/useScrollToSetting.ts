import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type RefObject,
} from "react";

export const SettingScrollSuspended = createContext(false);

export function useScrollToSetting(
  target: RefObject<HTMLElement | null>,
  isHighlighted = false,
) {
  const suspended = useContext(SettingScrollSuspended);
  const scrolled = useRef(false);
  useEffect(() => {
    if (!isHighlighted) {
      scrolled.current = false;
      return;
    }
    if (!target.current || suspended || scrolled.current) return;
    const previousFocus = document.activeElement;
    // Wait for the settings modal transition and its dependent controls to settle.
    const timer = setTimeout(() => {
      const row = target.current;
      if (!row || row.closest("[inert]")) return;
      scrolled.current = true;
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      if (
        document.activeElement === previousFocus &&
        !row.contains(document.activeElement)
      ) {
        const control = row.querySelector<HTMLElement>(
          "button:enabled, input:enabled, select:enabled",
        );
        (control ?? row).focus({ preventScroll: true });
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [isHighlighted, suspended, target]);
}
