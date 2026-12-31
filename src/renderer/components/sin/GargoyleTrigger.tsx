import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Toast } from "../ui/Toast";
import { previewStrike } from "./storm";
import "./SinEasterEgg.css";

const messages = [
  "ㄷㄱ... ㅈㄱ... ㄴㄷ...",
  "두ㄱ... ㅈ가... 니다...",
  "두건... 자가... 옵니다...",
  "두건 쓴 자가 찾...옵니다...",
  "두건 쓴 자가 찾아옵니다...",
];

// 단계가 바뀌면 이전 번개와 토스트의 타이머도 함께 정리한다.
function Omen({ level }: { level: number }) {
  const charge = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(true);
  const final = level === messages.length;
  useEffect(() => {
    const stop = charge.current && previewStrike(charge.current, level);
    const timer = window.setTimeout(
      () => setVisible(false),
      final ? 1050 : 1800,
    );
    return () => {
      window.clearTimeout(timer);
      stop?.();
    };
  }, [level, final]);
  return (
    <div className="sin-omen" role="status" aria-hidden={!visible}>
      {!final && visible && <canvas ref={charge} aria-hidden="true" />}
      <Toast message={messages[level - 1]} visible={visible} />
    </div>
  );
}

// 가고일 장식은 마스크가 적용되어 있으므로 같은 프레임의 바깥 레이어에 그린다.
export function GargoyleTrigger() {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [level, setLevel] = useState(0);
  const [canReturn, setCanReturn] = useState(false);
  function close() {
    setCanReturn(false);
    setLevel(0);
    setFrame(null);
  }
  const stage = useRef<HTMLElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const el = stage.current;
    if (level !== messages.length || !frame || !el) return;
    // 연속 클릭이 같은 위치에 나타나는 복귀 버튼으로 이어지지 않게 한다.
    const unlock = window.setTimeout(() => setCanReturn(true), 5000);
    const previous = document.activeElement;
    el.focus({ preventScroll: true });
    let disposed = false;
    let stop: (() => void) | undefined;
    import("./play")
      .then(({ play }) => {
        if (!disposed) stop = play(el, () => setFailed(true));
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      window.clearTimeout(unlock);
      disposed = true;
      stop?.();
      if (
        el.contains(document.activeElement) &&
        previous instanceof HTMLElement
      )
        previous.focus({ preventScroll: true });
    };
  }, [frame, level]);
  return (
    <>
      <div
        className="top-center-trigger"
        onClick={(e) => {
          // Chromium에서 연속 클릭 수가 2를 넘더라도 두 번마다 한 번만 진행한다.
          if (e.button !== 0 || e.detail < 2 || e.detail % 2 !== 0) return;
          setLevel((n) => Math.min(messages.length, n + 1));
          setFailed(false);
          setFrame(e.currentTarget.closest<HTMLElement>(".app-main-content"));
        }}
      />
      {frame &&
        level > 0 &&
        createPortal(<Omen key={level} level={level} />, frame)}
      {frame &&
        level === messages.length &&
        createPortal(
          <section
            className="sin-stage"
            ref={stage}
            tabIndex={-1}
            data-failed={failed || undefined}
            aria-label="이스터에그"
            onMouseDown={(e) => {
              e.preventDefault();
              stage.current?.focus({ preventScroll: true });
            }}
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                e.preventDefault();
                e.currentTarget.querySelector("button")?.focus();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          >
            <canvas aria-hidden="true" />
            <kbd className="sin-pickup" hidden aria-label="Z로 창 줍기">
              Z
            </kbd>
            <button
              type="button"
              className="sin-return"
              aria-label="런처로 돌아가기"
              disabled={!canReturn && !failed}
              onClick={close}
            />
            <div className="sin-guide">
              <div className="sin-heading">
                이스터에그 <b>BETA</b>
              </div>
              {failed ? (
                <p>동작을 불러오지 못했습니다.</p>
              ) : (
                <div className="sin-controls">
                  <span>
                    <kbd data-key="ArrowLeft">←</kbd>
                    <kbd data-key="ArrowUp">↑</kbd>
                    <kbd data-key="ArrowDown">↓</kbd>
                    <kbd data-key="ArrowRight">→</kbd>이동
                  </span>
                  <span>
                    <kbd data-key="KeyZ">Z</kbd>
                    <span className="sin-action">앉기</span>
                  </span>
                  <span>
                    <kbd data-key="KeyX">X</kbd>공격
                  </span>
                  <span>
                    <kbd data-key="KeyC">C</kbd>점프
                  </span>
                </div>
              )}
              <p>
                {canReturn || failed
                  ? "가고일을 다시 누르면 런처로 돌아갑니다."
                  : "Esc를 누르면 런처로 돌아갑니다."}
              </p>
            </div>
          </section>,
          frame,
        )}
    </>
  );
}
