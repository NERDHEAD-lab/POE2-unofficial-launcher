import { bindings, createActor } from "./actor";
import armedUrl from "./armed.png";
import sheetUrl from "./combined.png";
import { createPainter } from "./paint";
import spearUrl from "./spear.png";

export function play(stage: HTMLElement, onError: () => void) {
  const canvas = stage.querySelector("canvas")!;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    onError();
    return;
  }
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [sheet, armed, spear] = [sheetUrl, armedUrl, spearUrl].map((url) => {
    const image = new Image();
    image.src = url;
    return image;
  });
  const hint = stage.querySelector<HTMLElement>(".sin-pickup")!;
  const action = stage.querySelector<HTMLElement>(".sin-action")!;
  // 런처의 고정 좌표계를 사용한다. 창 크기 변경 시 상위 app-scaler가 함께 확대한다.
  canvas.width = stage.clientWidth;
  canvas.height = stage.clientHeight;
  const scale = 3;
  const actor = createActor(canvas.width, canvas.height, scale, reduced);
  const keycaps = stage.querySelectorAll<HTMLElement>("kbd[data-key]");
  function showHeld() {
    keycaps.forEach((cap) =>
      cap.classList.toggle("pressed", actor.held.has(cap.dataset.key!)),
    );
  }
  function input(e: KeyboardEvent) {
    const down = e.type === "keydown";
    if (
      !bindings.includes(e.code) ||
      (down && (e.ctrlKey || e.metaKey || e.altKey))
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    actor.key(e.code, down);
    showHeld();
  }
  let last = 0,
    request = 0,
    disposed = false;
  function release() {
    actor.release();
    last = 0;
    showHeld();
  }
  Promise.all([sheet.decode(), armed.decode(), spear.decode()])
    .then(() => {
      if (disposed) return;
      const paint = createPainter(ctx, { sheet, armed, spear }, scale, reduced);
      let lastSpear: ReturnType<typeof actor.step>["spear"] | undefined,
        lastLabel = "";
      function tick(now: number) {
        const dt = last ? Math.min(100, now - last) : 0;
        last = now;
        const pose = actor.step(dt);
        if (stage.dataset.motion !== pose.mode)
          stage.dataset.motion = pose.mode;
        if (lastSpear !== pose.spear) {
          lastSpear = pose.spear;
          hint.hidden = !pose.spear;
          if (pose.spear) {
            hint.style.left = `${canvas.width / 2 + pose.spear.x}px`;
            hint.style.top = `${pose.spear.ground - 73 * scale}px`;
          }
        }
        const label = !pose.spear
          ? "창 버리기"
          : pose.canPickUp
            ? "창 줍기"
            : "앉기";
        if (label !== lastLabel) {
          lastLabel = action.textContent = label;
          hint.classList.toggle("ready", pose.canPickUp);
        }
        paint(pose, now);
        request = requestAnimationFrame(tick);
      }
      request = requestAnimationFrame(tick);
      stage.addEventListener("keydown", input);
      stage.addEventListener("keyup", input);
      stage.addEventListener("focusout", release);
      window.addEventListener("blur", release);
      document.addEventListener("visibilitychange", release);
    })
    .catch(() => {
      if (!disposed) onError();
    });
  return () => {
    disposed = true;
    cancelAnimationFrame(request);
    stage.removeEventListener("keydown", input);
    stage.removeEventListener("keyup", input);
    stage.removeEventListener("focusout", release);
    window.removeEventListener("blur", release);
    document.removeEventListener("visibilitychange", release);
  };
}
