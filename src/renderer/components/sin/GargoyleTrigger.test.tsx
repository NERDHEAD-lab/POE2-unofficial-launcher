import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { GargoyleTrigger } from "./GargoyleTrigger";

vi.mock("./storm", () => ({ previewStrike: vi.fn() }));
vi.mock("./play", () => ({ play: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("더블클릭마다 토스트 하나만 갱신하고 다섯 번째 진입 후 복귀하면 처음부터 시작한다", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const host = document.createElement("div");
  host.className = "app-main-content";
  document.body.append(host);
  const root = createRoot(host);
  const toast = () => host.querySelectorAll(".shared-toast.visible");
  const click = (detail: number) =>
    act(() => {
      host
        .querySelector(".top-center-trigger")!
        .dispatchEvent(new MouseEvent("click", { detail, bubbles: true }));
    });
  try {
    await act(async () => root.render(<GargoyleTrigger />));
    click(1);
    expect(toast()).toHaveLength(0);
    click(2);
    expect(toast()[0].textContent).toBe("ㄷㄱ... ㅈㄱ... ㄴㄷ...");
    act(() => {
      vi.advanceTimersByTime(1700);
    });
    click(3);
    click(4);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(toast()).toHaveLength(1);
    expect(toast()[0].textContent).toBe("두ㄱ... ㅈ가... 니다...");
    act(() => {
      vi.advanceTimersByTime(1900);
    });
    expect(toast()).toHaveLength(0);
    expect(host.querySelector(".sin-omen canvas")).toBeNull();
    click(2);
    expect(toast()[0].textContent).toBe("두건... 자가... 옵니다...");
    click(2);
    expect(toast()[0].textContent).toBe("두건 쓴 자가 찾...옵니다...");
    expect(host.querySelector(".sin-stage")).toBeNull();
    click(2);
    expect(toast()).toHaveLength(1);
    expect(toast()[0].textContent).toBe("두건 쓴 자가 찾아옵니다...");
    expect(host.querySelector(".sin-stage")).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1250);
    });
    expect(toast()).toHaveLength(0);
    const exit = host.querySelector<HTMLButtonElement>(".sin-return")!;
    expect(exit.disabled).toBe(true);
    act(() => {
      for (let n = 0; n < 14; n++) exit.click();
      vi.advanceTimersByTime(3749);
    });
    expect(exit.disabled).toBe(true);
    expect(host.querySelector(".sin-stage")).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(exit.disabled).toBe(false);
    act(() => exit.click());
    expect(host.querySelector(".sin-omen")).toBeNull();
    click(2);
    expect(toast()[0].textContent).toBe("ㄷㄱ... ㅈㄱ... ㄴㄷ...");
    for (let i = 0; i < 4; i++) click(2);
    expect(host.querySelector<HTMLButtonElement>(".sin-return")!.disabled).toBe(
      true,
    );
    act(() => {
      host
        .querySelector(".sin-stage")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
    });
    expect(host.querySelector(".sin-stage")).toBeNull();
    // 중간에 닫은 창의 잠금 타이머가 재진입한 창을 일찍 풀지 않는다.
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    for (let i = 0; i < 5; i++) click(2);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(host.querySelector<HTMLButtonElement>(".sin-return")!.disabled).toBe(
      true,
    );
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
