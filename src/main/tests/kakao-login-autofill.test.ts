// @vitest-environment-options {"url":"https://accounts.kakao.com/login"}
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setupKakaoLoginAutofill } from "../kakao/login-autofill";

const actions = { ask: vi.fn(() => false), stage: vi.fn(), discard: vi.fn() };
const credentials = {
  loginId: "autofill-test@example.invalid",
  password: "autofill-fixture-only",
};
let loginId: HTMLInputElement;
let password: HTMLInputElement;
let submit: ReturnType<typeof vi.fn<(event: Event) => void>>;

function addLoginForm() {
  document.body.innerHTML = `
    <form>
      <input name="loginId" />
      <input name="password" type="password" />
      <button type="submit">로그인</button>
    </form>
  `;
  loginId = document.querySelector<HTMLInputElement>('[name="loginId"]')!;
  password = document.querySelector<HTMLInputElement>('[name="password"]')!;
  for (const input of [loginId, password]) {
    Object.defineProperty(input, "checkVisibility", {
      value: () => !input.closest("[hidden]"),
    });
  }
  submit = vi.fn((event: Event) => event.preventDefault());
  document.querySelector("form")!.addEventListener("submit", submit);
}

beforeEach(() => {
  window.history.replaceState({}, "", "/login");
  document.body.innerHTML = "";
});

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  document.body.innerHTML = "";
});

it("fills a delayed login form without submitting or silently saving it", async () => {
  const read = vi.fn(async () => ({ credentials }));
  setupKakaoLoginAutofill({ read, ...actions });
  expect(read).not.toHaveBeenCalled();

  addLoginForm();
  await vi.waitFor(() => {
    expect(loginId.value).toBe(credentials.loginId);
    expect(password.value).toBe(credentials.password);
  });
  expect(submit).not.toHaveBeenCalled();
  const saveButton = Array.from(document.querySelectorAll("button")).find(
    (button) => button.textContent === "이 PC에 로그인 정보 저장",
  );
  expect(saveButton).toBeUndefined();
  expect(submit).not.toHaveBeenCalled();
  document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
  expect(submit).toHaveBeenCalledOnce();
  expect(actions.ask).not.toHaveBeenCalled();
  expect(actions.stage).not.toHaveBeenCalled();
});

it("keeps manual keystrokes entered while the stored credential is loading", async () => {
  addLoginForm();
  const result = Promise.withResolvers<{ credentials: typeof credentials }>();
  setupKakaoLoginAutofill({
    read: () => result.promise,
    ...actions,
  });

  loginId.value = "another-account";
  loginId.dispatchEvent(new Event("input", { bubbles: true }));
  result.resolve({ credentials });
  await result.promise;
  expect(loginId.value).toBe("another-account");
  expect(password.value).toBe("");
});

it("notices the same form becoming visible", async () => {
  addLoginForm();
  const form = document.querySelector("form")!;
  form.hidden = true;
  const read = vi.fn(async () => ({ credentials }));
  setupKakaoLoginAutofill({ read, ...actions });
  expect(read).not.toHaveBeenCalled();

  form.hidden = false;
  await vi.waitFor(() => {
    expect(loginId.value).toBe(credentials.loginId);
    expect(password.value).toBe(credentials.password);
  });
  expect(submit).not.toHaveBeenCalled();
});

it("does not request saved credentials from the QR login route", () => {
  window.history.replaceState({}, "", "/qr_login");
  addLoginForm();
  const read = vi.fn(async () => ({ credentials }));
  setupKakaoLoginAutofill({ read, ...actions });
  expect(read).not.toHaveBeenCalled();
  expect(password.value).toBe("");
});

it.each([false, true])(
  "retains a delayed fill until visible without overwriting edits (%s)",
  async (edited) => {
    addLoginForm();
    const result = Promise.withResolvers<{ credentials: typeof credentials }>();
    const read = vi.fn(() => result.promise);
    setupKakaoLoginAutofill({ read, ...actions });
    const form = document.querySelector("form")!;
    form.hidden = true;
    result.resolve({ credentials });
    await result.promise;
    expect(password.value).toBe("");
    if (edited) loginId.value = "changed";
    form.hidden = false;
    await Promise.resolve();
    expect(loginId.value).toBe(edited ? "changed" : credentials.loginId);
    expect(password.value).toBe(edited ? "" : credentials.password);
    expect(read).toHaveBeenCalledOnce();
  },
);
