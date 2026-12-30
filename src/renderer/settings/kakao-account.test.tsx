import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import SettingsContent from "../components/settings/SettingsContent";
import { SETTINGS_CONFIG } from "./settings-config";

import type { AccountUpdateData } from "../../shared/types";

const account = SETTINGS_CONFIG.find((category) => category.id === "account")!;
const showLoginWindow = vi.fn();
const triggerAccountValidation = vi.fn();
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
let update: (result: AccountUpdateData) => void;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("electronAPI", {
    getConfig: async (key: string) =>
      key === "kakaoAccountId" ? "cached" : undefined,
    onConfigChange: () => () => {},
    onAccountUpdate: (callback: typeof update) => {
      update = callback;
      return () => {};
    },
    triggerAccountValidation,
    showLoginWindow,
    sendDebugLog: vi.fn(),
  });
  root = createRoot(container);
  await act(async () =>
    root.render(
      <SettingsContent
        category={account}
        onClose={vi.fn()}
        onShowToast={vi.fn()}
        onRestartRequired={vi.fn()}
      />,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function expectButton(label: string, disabled: boolean) {
  const button = container.querySelector<HTMLButtonElement>(".setting-btn")!;
  expect(button.textContent).toBe(label);
  expect(button.disabled).toBe(disabled);
  expect(button.getAttribute("aria-busy")).toBe(String(disabled));
  return button;
}

it("locks the login button through manual login and account confirmation", async () => {
  expectButton("확인 중...", true);
  expect(container.textContent).not.toContain("cached");
  await act(async () => update({ loginRequired: true }));
  const login = expectButton("로그인", false);
  await act(async () => login.click());
  const busy = expectButton("진행 중...", true);
  expect(container.textContent).toContain(
    "카카오 로그인 창에서 계속해 주세요.",
  );
  await act(async () => busy.click());
  expect(showLoginWindow).toHaveBeenCalledOnce();
  await act(async () => update({ status: "checking" }));
  expectButton("확인 중...", true);
  await act(async () => update({ id: "fixture-account" }));
  expectButton("로그아웃", false);
  expect(container.textContent).toContain("접속 계정: fixture-account");
});

it("locks the button during logout and displays the confirmed result", async () => {
  await act(async () => update({ status: "logging-out" }));
  expectButton("로그아웃 중...", true);
  await act(async () => update({ loginRequired: true }));
  expectButton("로그인", false);
  expect(showLoginWindow).not.toHaveBeenCalled();
});

it("restores pending login on mount and allows retry after a failed check", async () => {
  await act(async () => update({ status: "logging-in" }));
  expectButton("진행 중...", true);
  await act(async () => update({ status: "error" }));
  const retry = expectButton("다시 확인", false);
  await act(async () => retry.click());
  expectButton("확인 중...", true);
  expect(triggerAccountValidation).toHaveBeenCalledTimes(2);
  expect(showLoginWindow).not.toHaveBeenCalled();
  await act(async () => update({ loginRequired: true }));
  expectButton("로그인", false);
});
