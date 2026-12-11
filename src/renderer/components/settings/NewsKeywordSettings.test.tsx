import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NewsKeywordSettings } from "./NewsKeywordSettings";
import SettingsModal from "./SettingsModal";
import { DEFAULT_CONFIG } from "../../../shared/config";
import {
  NEWS_KEYWORD_CONFIG_KEY,
  normalizeNewsKeywordPreferences,
} from "../../../shared/news-keywords";

import type { NewsKeywordPreferences } from "../../../shared/news-keywords";

describe("board keyword settings", () => {
  let container: HTMLDivElement;
  let root: Root;
  let stored: NewsKeywordPreferences;
  let save: ReturnType<
    typeof vi.fn<(key: string, value: NewsKeywordPreferences) => Promise<void>>
  >;
  const toast = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    stored = normalizeNewsKeywordPreferences(undefined);
    save = vi.fn(async (_key, value) => {
      stored = value;
    });
    window.electronAPI = {
      getConfig: async () => stored,
      onConfigChange: () => () => {},
      setConfig: save,
    } as unknown as typeof window.electronAPI;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    toast.mockClear();
  });

  const render = () =>
    act(async () => {
      root.render(<NewsKeywordSettings onShowToast={toast} />);
    });
  const input = () =>
    container.querySelector<HTMLInputElement>(".news-keyword-form input")!;
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find(
      (item) =>
        item.textContent === name || item.getAttribute("aria-label") === name,
    );
  const enter = (isComposing = false) =>
    act(async () => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  const change = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input(), value);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const mode = (label: string) =>
    container.querySelector<HTMLInputElement>(
      `input[type="radio"][aria-label="${label}"]`,
    )!;
  const notification = () =>
    container.querySelector<HTMLInputElement>('[role="switch"]')!;

  it("opens the keyword editor from a closed settings modal and focuses it only for its shortcut", async () => {
    vi.useFakeTimers();
    try {
      Object.assign(window.electronAPI, {
        getConfig: async (key: keyof typeof DEFAULT_CONFIG) =>
          DEFAULT_CONFIG[key],
        getThemes: async () => [],
      });
      const show = (isOpen: boolean, initialSettingId?: string) =>
        act(async () => {
          root.render(
            <SettingsModal
              isOpen={isOpen}
              initialSettingId={initialSettingId}
              onClose={() => {}}
            />,
          );
        });
      await show(false);
      await show(true, NEWS_KEYWORD_CONFIG_KEY);
      await act(() => vi.advanceTimersByTimeAsync(20));
      expect(
        container.querySelector(".sidebar-item.active")?.textContent,
      ).toContain("화면");
      expect(document.activeElement).toBe(input());
      await change("할인");
      expect(input().value).toBe("할인");
      const selectCategory = (label: string) =>
        act(async () => {
          [...container.querySelectorAll<HTMLElement>(".sidebar-item")]
            .find((item) => item.lastElementChild?.textContent === label)!
            .click();
        });
      await selectCategory("일반");
      await selectCategory("화면");
      expect(
        container.querySelector(".news-keyword-settings.highlighted"),
      ).toBeNull();
      expect(document.activeElement).not.toBe(input());
      await show(false);
      await act(() => vi.advanceTimersByTimeAsync(210));
      await show(true, "newsInitialCount");
      await act(() => vi.advanceTimersByTimeAsync(20));
      expect(
        container.querySelector(".setting-item.highlighted")?.textContent,
      ).toContain("최초 표시 수");
      expect(document.activeElement).not.toBe(input());
    } finally {
      vi.useRealTimers();
    }
  });

  it("persists distinct keyword tags, restores the shared preview mode, and keeps OS examples illustrative", async () => {
    await render();
    expect(notification().checked).toBe(false);
    const combinedMode = mode("별 표시 + 테두리 강조");
    expect(combinedMode.checked).toBe(true);
    expect(combinedMode.labels?.[0].textContent).toBe("★ 표시 + 테두리 강조");
    expect(
      container.querySelector("figure[aria-label]")?.getAttribute("aria-label"),
    ).toContain("트위치 드롭스 이벤트 안내");
    expect(container.textContent).not.toContain("Windows 알림 예시");

    await change(" \u00a0 ");
    await enter();
    expect(save).not.toHaveBeenCalled();
    await change("Drop\u3000Rewards");
    await enter(true);
    expect(save).not.toHaveBeenCalled();
    await enter();
    expect(stored.keywords).toEqual(["Drop Rewards"]);

    await change("ＤＲＯＰ   rewards");
    await act(async () => button("추가")!.click());
    expect(save).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("이미 등록한 키워드입니다.");

    await act(async () => mode("테두리 강조").click());
    await act(async () => notification().click());
    expect(container.textContent).toContain("Windows 알림 예시");
    expect(container.textContent).toContain("일치한 키워드 · Drop Rewards");

    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(notification().checked).toBe(true);
    expect(mode("테두리 강조").checked).toBe(true);
    expect(
      container.querySelector("figure[aria-label]")?.getAttribute("aria-label"),
    ).toContain("테두리 강조");
    await act(async () => button("Drop Rewards 삭제")!.click());
    expect(stored.keywords).toEqual([]);
    expect(container.textContent).toContain(
      "키워드를 추가하면 새 게시글 확인을 시작합니다.",
    );
    expect(container.textContent).not.toContain("Windows 알림 예시");
  });

  it("disables conflicting changes while saving and lets a failed tag be retried without erasing a new draft", async () => {
    const pending = Promise.withResolvers<void>();
    save.mockImplementationOnce(() => pending.promise);
    await render();
    await change("드롭스");
    await enter();
    expect(button("드롭스 삭제")?.disabled).toBe(true);
    expect(mode("별 표시").closest("fieldset")?.disabled).toBe(true);
    expect(notification().disabled).toBe(true);

    await change("핫픽스");
    await act(async () => pending.reject(new Error("fixture save rejected")));
    expect(input().value).toBe("핫픽스");
    expect(container.textContent).toContain("저장하지 못한 키워드 · 드롭스");
    await act(async () => button("다시 시도")!.click());
    expect(stored.keywords).toEqual(["드롭스"]);
    expect(input().value).toBe("핫픽스");
    await enter();
    expect(stored.keywords).toEqual(["드롭스", "핫픽스"]);
  });
});
