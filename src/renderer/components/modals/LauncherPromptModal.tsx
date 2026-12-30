import { useEffect, useState } from "react";

import "../ui/ConfirmModal.css";
import "./LauncherPromptModal.css";

import type {
  LauncherPrompt,
  LauncherPromptAction,
} from "../../../shared/types";
import type { CSSProperties } from "react";

export function LauncherPromptModal() {
  const [prompt, setPrompt] = useState<LauncherPrompt | null>(null);
  useEffect(() => {
    const listen = () => window.electronAPI?.onLauncherPrompt?.(setPrompt);
    const splash = document.getElementById("launcher-splash");
    if (!splash?.parentNode) return listen();

    // The main process starts the countdown on subscription. Wait until
    // App has removed its startup cover, even when theme downloads are slow.
    let unsubscribe: (() => void) | undefined;
    const observer = new MutationObserver(() => {
      if (splash.isConnected) return;
      observer.disconnect();
      unsubscribe = listen();
    });
    observer.observe(splash.parentNode, { childList: true });
    return () => {
      observer.disconnect();
      unsubscribe?.();
    };
  }, []);
  return prompt ? <Prompt key={prompt.id} prompt={prompt} /> : null;
}

function Prompt({ prompt }: { prompt: LauncherPrompt }) {
  const remaining = () =>
    Math.max(1, Math.ceil((prompt.expiresAt - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(remaining);
  const login = prompt.kind === "save" || prompt.kind === "update";
  const minimize = prompt.kind === "minimize";
  const respond = (action: LauncherPromptAction) =>
    window.electronAPI.respondToLauncherPrompt(prompt.id, action);

  useEffect(() => {
    // Main owns the deadline even if a game throttles the renderer.
    const timer = window.setInterval(
      () =>
        setSeconds(
          Math.max(1, Math.ceil((prompt.expiresAt - Date.now()) / 1000)),
        ),
      200,
    );
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.electronAPI.respondToLauncherPrompt(prompt.id, "cancel");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [prompt]);

  const action = prompt.kind === "update" ? "변경" : "저장";
  const title = login
    ? `카카오 로그인 정보를 ${action}할까요?`
    : "게임이 실행되었습니다";
  const message = minimize
    ? "잠시 후 런처를 트레이로 최소화합니다."
    : "잠시 후 런처가 종료됩니다.";
  return (
    <div
      className={`confirm-modal-overlay launcher-prompt${login ? " login-prompt" : ""}`}
      style={
        prompt.accent
          ? ({ "--theme-accent": prompt.accent } as CSSProperties)
          : undefined
      }
    >
      <section
        className="confirm-modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="launcher-question"
        aria-describedby="launcher-detail"
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const buttons = Array.from(
            event.currentTarget.querySelectorAll("button"),
          );
          const at = buttons.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          event.preventDefault();
          buttons[
            (at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
          ].focus();
        }}
      >
        <div className="confirm-modal-header">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {login ? (
              <>
                <rect x="4.5" y="10" width="15" height="11.5" rx="2.5" />
                <path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3" />
                <circle
                  cx="12"
                  cy="15.1"
                  r="1.55"
                  fill="currentColor"
                  stroke="none"
                />
                <path d="M12 15.7v1.6" />
              </>
            ) : (
              <>
                <circle cx="12" cy="12" r="9.5" />
                <path d="m7.65 12.2 2.85 2.9 5.95-6.05" />
              </>
            )}
          </svg>
          <h2 className="confirm-title" id="launcher-question">
            {title}
          </h2>
        </div>
        <div className="confirm-modal-body">
          <p className="confirm-message" id="launcher-detail">
            {login ? (
              <>
                비공식 런처가 이 PC에 아이디와 비밀번호를 저장하고
                <br />
                다음 로그인부터 자동으로 입력합니다.
              </>
            ) : (
              message
            )}
          </p>
        </div>
        <div className="confirm-modal-actions">
          {login && (
            <button
              className="never"
              title="설정 → 계정에서 다시 켤 수 있습니다."
              onClick={() => respond("never")}
            >
              다시 묻지 않기
            </button>
          )}
          <button
            autoFocus
            className="btn-confirm-secondary"
            onClick={() => respond("cancel")}
          >
            {login ? `나중에 (${seconds}초)` : "취소"}
          </button>
          <button
            className="btn-confirm-primary btn-primary"
            onClick={() => respond("confirm")}
          >
            {login
              ? action
              : `${minimize ? "최소화" : "런처 종료"} (${seconds}초)`}
          </button>
        </div>
      </section>
    </div>
  );
}
