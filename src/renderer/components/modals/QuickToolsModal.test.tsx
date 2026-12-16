import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { QuickToolsModal } from "./QuickToolsModal";
import { defaultWebShortcuts } from "../../../shared/web-shortcuts";
import { resolveQuickTools } from "../../settings/quick-tools";

it("edits whole pages, sections and options independently, preserves their order, and restores the four original shortcuts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const save = vi
    .fn<(ids: string[]) => Promise<void>>()
    .mockResolvedValue(undefined);
  const close = vi.fn();
  function Editor() {
    const [tools, setTools] = useState(() => resolveQuickTools(undefined));
    return (
      <QuickToolsModal
        tools={tools}
        onClose={close}
        onSave={async (ids) => {
          await save(ids);
          setTools(resolveQuickTools(ids));
        }}
      />
    );
  }
  const action = (label: string) =>
    [...host.querySelectorAll("button")].find((button) => {
      if (button.hasAttribute("aria-label"))
        return button.getAttribute("aria-label") === label;
      const content = button.cloneNode(true) as HTMLElement;
      content
        .querySelectorAll('[aria-hidden="true"]')
        .forEach((icon) => icon.remove());
      return content.textContent?.trim() === label;
    })!;
  const click = async (label: string) => {
    expect(action(label)).toBeDefined();
    await act(async () => action(label).click());
  };
  try {
    await act(async () => root.render(<Editor />));
    expect(host.querySelector("select")).toBeNull();
    const pages = [...host.querySelectorAll(".quick-tools-branch")];
    expect(document.activeElement).toBe(action("일반"));
    expect(
      pages.every((page) => page.getAttribute("aria-expanded") === "false"),
    ).toBe(true);
    expect(pages.map((page) => page.lastChild?.textContent)).toEqual([
      "일반",
      "화면",
      "성능",
      "계정",
      "게임",
      "고급 기능",
      "정보",
    ]);
    const initial = [...host.querySelectorAll("ol strong")].map(
      (n) => n.textContent,
    );
    expect(initial).toEqual([
      "이벤트 알림 관리",
      "게임 패치 예약",
      "커스텀 폰트 설정",
      "실행 파일 강제 복구",
    ]);
    await click("일반 고정");
    expect(action("일반").getAttribute("aria-expanded")).toBe("false");
    expect(action("일반 고정 해제").getAttribute("aria-pressed")).toBe("true");
    await click("화면");
    await click("게시판");
    await click("정보");
    expect(action("관심 키워드 고정")).toBeDefined();
    expect(action("현재 버전 고정")).toBeUndefined();
    await click("일반 정보 고정");
    expect(action("현재 버전 고정")).toBeUndefined();
    await click("일반 정보");
    await click("현재 버전 고정");
    expect(save).toHaveBeenCalledTimes(3);
    await click("정보");
    expect(action("현재 버전 고정 해제")).toBeUndefined();
    expect(action("게시판").getAttribute("aria-expanded")).toBe("true");
    await click("정보");
    expect(action("현재 버전 고정 해제").getAttribute("aria-pressed")).toBe(
      "true",
    );
    await click("선택한 도구 위로 이동");
    expect(save.mock.lastCall?.[0].slice(-3)).toEqual([
      "page:general",
      "version_info",
      "section:about/abt_info",
    ]);
    await click("현재 버전 고정 해제");
    save.mockRejectedValueOnce(new Error("disk"));
    await click("정보 고정");
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "저장하지 못했습니다",
    );
    expect(action("정보 고정").getAttribute("aria-pressed")).toBe("false");
    await click("기본 목록 복원");
    expect(
      [...host.querySelectorAll("ol strong")].map((n) => n.textContent),
    ).toEqual(initial);
    expect(
      resolveQuickTools(["removed-option", "version_info", "version_info"]).map(
        (t) => t.label,
      ),
    ).toEqual(["현재 버전"]);
    expect(resolveQuickTools([])).toEqual([]);
    expect(
      resolveQuickTools([
        "section:performance/perf_process",
        "section:game/adv_process",
      ]).map((t) => t.menuLabel),
    ).toEqual(["성능 › 프로세스 관리", "게임 › 프로세스 관리"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("edits the web catalog separately from the displayed tools, including cancel, delete and restore", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function Editor() {
    const [entries, setEntries] = useState(defaultWebShortcuts);
    const [ids, setIds] = useState<string[]>([]);
    return (
      <QuickToolsModal
        tools={resolveQuickTools(ids, entries)}
        shortcuts={entries}
        onClose={() => {}}
        onSave={async (next, items) => {
          setIds(next);
          if (items) setEntries(items);
        }}
      />
    );
  }
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click());
  const action = (label: string) => click('[aria-label="' + label + '"]');
  const catalog = () => host.querySelectorAll(".web-catalog-name").length;
  const pinned = () => host.querySelectorAll("ol strong").length;
  try {
    await act(async () => root.render(<Editor />));
    expect(catalog()).toBe(3);
    await action("PoE Ninja 메인에 추가");
    expect(pinned()).toBe(1);
    await action("PoE Ninja 수정");
    expect(host.querySelector(".web-shortcut-modal .game-preview")).toBeNull();
    await click(".web-field-title input");
    expect(
      host.querySelectorAll('.web-shortcut-modal input[type="text"]'),
    ).toHaveLength(4);
    await click(".web-shortcut-modal .game-scope-checks input");
    expect(
      host.querySelectorAll('.web-shortcut-modal input[type="text"]'),
    ).toHaveLength(2);
    expect(
      host.querySelector(
        ".web-shortcut-modal .game-scope-checks input:disabled",
      ),
    ).not.toBeNull();
    await click('.web-shortcut-modal button[type="submit"]');
    expect(host.querySelector("ol")?.textContent).toContain("PoE 2");
    await action("PoE Ninja 메인에서 빼기");
    expect([pinned(), catalog()]).toEqual([0, 3]);
    await action("PoE Ninja 메인에 추가");
    await action("PoE Ninja 삭제");
    await click(".remove-shortcut-modal .default");
    expect([pinned(), catalog()]).toEqual([1, 3]);
    await action("PoE Ninja 삭제");
    await click(".remove-shortcut-modal .danger");
    expect([pinned(), catalog()]).toEqual([0, 2]);
    await click(".web-restore");
    expect([pinned(), catalog()]).toEqual([0, 3]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
