import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ACTIVE_GAMES } from "../../shared/types";
import { useGameState } from "../contexts/GameStateContext";
import {
  kakaoAccountAction,
  kakaoLogoutConfirmation,
} from "../utils/kakao-account";
import ConfirmModal from "./ui/ConfirmModal";
import "./KakaoAccountBar.css";

import type { KakaoAccountSummary } from "../../shared/types";

const channel = "Kakao Games";
const accountRetryDelays = [2000, 5000];

export function KakaoAccountBar() {
  const { getActiveGameState } = useGameState();
  const states = ACTIVE_GAMES.map(
    (game) => getActiveGameState(game, channel).status,
  );
  const launching = states.some((status) =>
    ["preparing", "processing", "authenticating", "ready"].includes(status),
  );
  const running = states.includes("running");
  const retryTimer = useRef<number | undefined>(undefined);
  const [account, setAccount] = useState<KakaoAccountSummary>({
    status: "checking",
  });
  const [confirmId, setConfirmId] = useState<string>();
  const [panelOpen, setPanelOpen] = useState(false);
  useEffect(() => window.electronAPI.onFilterPanelVisibility(setPanelOpen), []);
  const sequence = useRef(0);
  const pending = useRef(false);
  const lastRead = useRef(0);
  const invalidate = useCallback(() => {
    ++sequence.current;
    pending.current = false;
    window.clearTimeout(retryTimer.current);
  }, []);

  const refresh = useCallback(
    (reason: "auto" | "launched" | "retry" = "auto") => {
      if (pending.current || launching) return;
      pending.current = true;
      const token = ++sequence.current;
      const afterLaunch = reason === "launched";
      const initialRead = reason === "auto" && !lastRead.current;
      if (afterLaunch) {
        setConfirmId(undefined);
        setAccount({ status: "checking" });
      } else {
        // Do not offer a manual retry while a focus/poll check owns the request.
        setAccount((current) =>
          current.status === "error" ? { status: "checking" } : current,
        );
      }

      async function read(attempt: number) {
        if (token !== sequence.current) return;
        let data: KakaoAccountSummary;
        try {
          data = await window.electronAPI.getKakaoAccountSummary(
            reason === "retry",
          );
        } catch {
          data = { status: "error" };
        }
        if (token !== sequence.current) return;
        lastRead.current = Date.now();
        // Kakao may have resumed before the PoE site finishes its redirect.
        // Re-read the homepage without requesting another provider sign-in.
        const delay = accountRetryDelays[attempt];
        if (
          delay &&
          ((afterLaunch && (data.status === "error" || data.loginRequired)) ||
            (initialRead && data.status === "error"))
        ) {
          if (initialRead) {
            pending.current = false;
            setAccount(data);
          }
          retryTimer.current = window.setTimeout(() => {
            if (token !== sequence.current) return;
            pending.current = true;
            setAccount({ status: "checking" });
            void read(attempt + 1);
          }, delay);
          return;
        }
        pending.current = false;
        setAccount(data);
        setConfirmId((id) => (id === data.id ? id : undefined));
      }
      void read(0);
    },
    [launching],
  );

  useEffect(() => {
    const unsubscribe = window.electronAPI.onAccountUpdate((data) => {
      invalidate();
      pending.current = !!data.status && data.status !== "error";
      setConfirmId(undefined);
      setAccount(data);
      if (data.id) refresh();
    });
    const onFocus = () => {
      if (!document.hidden && Date.now() - lastRead.current >= 30000) refresh();
    };
    const timer = window.setInterval(onFocus, 300000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    let active = true;
    queueMicrotask(() => {
      if (active) refresh(running ? "launched" : "auto");
    });
    return () => {
      active = false;
      unsubscribe();
      invalidate();
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh, invalidate, running]);

  function handleAction() {
    if (account.id) {
      if (panelOpen) void window.electronAPI.toggleFilterPanel();
      setConfirmId(account.id);
    } else if (account.loginRequired) {
      ++sequence.current;
      pending.current = true;
      setAccount({ status: "logging-in" });
      window.electronAPI.showLoginWindow(channel);
    } else {
      refresh("retry");
    }
  }

  async function logout() {
    setConfirmId(undefined);
    if (!confirmId || account.id !== confirmId || launching) return;
    const token = ++sequence.current;
    pending.current = true;
    setAccount({ status: "logging-out" });
    const ok = await window.electronAPI.logoutSession().catch(() => false);
    if (token === sequence.current) {
      pending.current = false;
      setAccount(ok ? { loginRequired: true } : { status: "error" });
    }
  }

  const points = account.points?.toLocaleString("ko-KR");
  const pointsLabel =
    points === undefined
      ? "보유 포인트를 확인할 수 없습니다"
      : "보유 포인트 " + points;
  const busy = !!account.status && account.status !== "error";
  return (
    <div className="kakao-account-bar" aria-live="polite">
      {account.id && (
        <>
          <span className="kakao-account-name" title={account.id}>
            {account.id}
          </span>
          <span
            className="kakao-account-points"
            title={pointsLabel}
            aria-label={pointsLabel}
          >
            <span className="kakao-account-coin" aria-hidden="true" />
            {points ?? "—"}
          </span>
        </>
      )}
      <button
        type="button"
        disabled={launching || busy}
        onClick={handleAction}
        title={
          launching
            ? "게임 실행 중에는 계정을 변경할 수 없습니다"
            : account.status === "error"
              ? "카카오게임즈 계정 확인 실패"
              : undefined
        }
      >
        {launching && !account.id ? "확인 중..." : kakaoAccountAction(account)}
      </button>
      {account.id && (
        <button
          className="filter-toggle"
          type="button"
          aria-expanded={panelOpen}
          aria-label="계정 패널"
          title={panelOpen ? "계정 패널 닫기" : "계정 패널 열기"}
          onClick={() => void window.electronAPI.toggleFilterPanel()}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <rect x="2" y="3" width="16" height="14" rx="2" />
            <path d="M12 3v14" />
            <path d={panelOpen ? "m6 7 3 3-3 3" : "m9 7-3 3 3 3"} />
          </svg>
        </button>
      )}
      {confirmId &&
        !launching &&
        confirmId === account.id &&
        createPortal(
          <ConfirmModal
            isOpen
            {...kakaoLogoutConfirmation}
            onConfirm={logout}
            onCancel={() => setConfirmId(undefined)}
          />,
          document.getElementById("app-container") ?? document.body,
        )}
    </div>
  );
}
