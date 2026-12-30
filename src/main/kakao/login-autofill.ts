import { isKakaoPasswordLoginUrl } from "../../shared/kakao-url-policy";
import {
  KAKAO_LOGIN_ID_INPUT,
  KAKAO_LOGIN_PASSWORD_INPUT,
} from "./visibility-policy";

import type {
  KakaoLoginAutofillState,
  KakaoLoginCredentials,
} from "./login-credentials";

function getLoginFields() {
  if (
    window !== window.top ||
    !isKakaoPasswordLoginUrl(new URL(window.location.href))
  ) {
    return null;
  }

  const ids = document.querySelectorAll<HTMLInputElement>(KAKAO_LOGIN_ID_INPUT);
  const passwords = document.querySelectorAll<HTMLInputElement>(
    KAKAO_LOGIN_PASSWORD_INPUT,
  );
  if (ids.length !== 1 || passwords.length !== 1) return null;
  const [loginId] = ids;
  const [password] = passwords;
  if (
    !["text", "email", "tel"].includes(loginId.type) ||
    password.type !== "password" ||
    loginId.form !== password.form ||
    ![loginId, password].every(
      (input) =>
        !input.readOnly &&
        !input.matches(":disabled") &&
        input.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }),
    )
  ) {
    return null;
  }
  return { loginId, password };
}

function fillInput(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export function setupKakaoLoginAutofill({
  read,
  ask,
  stage,
  discard,
}: {
  read: () => Promise<KakaoLoginAutofillState | null>;
  ask: () => boolean;
  stage: (credentials: KakaoLoginCredentials) => void;
  discard: () => void;
}) {
  if (!isKakaoPasswordLoginUrl(new URL(window.location.href))) return;

  let attemptedRead = false;
  let pendingFill = false;
  let disposed = false;
  let typed = false;
  let state: KakaoLoginAutofillState | null = null;
  let staged = false;
  const revoke = () => {
    if (!staged) return;
    staged = false;
    discard();
  };
  const onInput = (event: Event) => {
    const target = event.target;
    if (
      target instanceof HTMLInputElement &&
      (target.matches(KAKAO_LOGIN_ID_INPUT) ||
        target.matches(KAKAO_LOGIN_PASSWORD_INPUT))
    ) {
      typed = true;
      if (event.isTrusted) revoke();
    }
  };

  let handlingClick = false;
  const onLogin = (event: Event) => {
    if (
      !event.isTrusted ||
      !state ||
      (handlingClick && event.type === "submit") ||
      !navigator.userActivation?.isActive
    )
      return;
    const fields = getLoginFields();
    if (!fields) return;
    const form = fields.password.form;
    if (!form) return;
    if (event.type === "click") {
      const submitter = event
        .composedPath()
        .find(
          (node) =>
            node instanceof HTMLButtonElement ||
            node instanceof HTMLInputElement,
        );
      if (
        !(
          submitter instanceof HTMLButtonElement ||
          submitter instanceof HTMLInputElement
        ) ||
        submitter.form !== form ||
        submitter.type !== "submit" ||
        submitter.disabled
      )
        return;
      // A click (including an implicit Enter click) can also trigger submit.
      handlingClick = true;
      window.setTimeout(() => {
        handlingClick = false;
      }, 0);
    } else if (event.target !== form) return;

    revoke();
    if (
      !fields.loginId.value.trim() ||
      !fields.password.value ||
      !fields.loginId.validity.valid ||
      !fields.password.validity.valid ||
      (state.credentials?.loginId === fields.loginId.value &&
        state.credentials.password === fields.password.value)
    )
      return;

    // The trusted, local prompt answers before the original event continues.
    // No synthetic click, no submit replay, and no credentials on this request.
    try {
      if (!ask()) return;
      const current = getLoginFields();
      if (
        current?.loginId !== fields.loginId ||
        current.password !== fields.password
      )
        return;
      stage({
        loginId: current.loginId.value,
        password: current.password.value,
      });
      staged = true;
    } catch {
      // Saving is optional; never cancel the site's original user action.
    }
  };
  window.addEventListener("input", onInput, true);
  window.addEventListener("click", onLogin, true);
  window.addEventListener("submit", onLogin, true);

  const refresh = () => {
    if (disposed || (attemptedRead && !pendingFill)) return;
    const fields = getLoginFields();
    if (!fields) return;
    if (!attemptedRead) {
      attemptedRead = true;
      void read()
        .then((result) => {
          if (disposed) return;
          state = result;
          pendingFill = !!state?.credentials;
          refresh();
        })
        .catch(() => {
          /* Keep normal login usable. */
        });
      return;
    }
    // The form may have disappeared while reading. Consume the one fill
    // only when an eligible form is visible again, never over manual input.
    pendingFill = false;
    const credentials = state?.credentials;
    if (!credentials || typed || fields.loginId.value || fields.password.value)
      return;
    fillInput(fields.loginId, credentials.loginId);
    const updated = getLoginFields();
    if (
      updated &&
      updated.loginId.value === credentials.loginId &&
      !updated.password.value
    )
      fillInput(updated.password, credentials.password);
  };
  const observer = new MutationObserver(refresh);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "class",
      "style",
      "hidden",
      "disabled",
      "readonly",
      "type",
    ],
  });
  window.addEventListener(
    "pagehide",
    () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener("input", onInput, true);
      window.removeEventListener("click", onLogin, true);
      window.removeEventListener("submit", onLogin, true);
      state = null;
    },
    { once: true },
  );
  refresh();
}
