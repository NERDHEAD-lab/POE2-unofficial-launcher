// @vitest-environment-options {"url":"https://poe.kakaogames.com/"}
/// <reference types="vitest/jsdom" />
import { ipcRenderer } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcRenderer: { send: vi.fn(), invoke: vi.fn(), on: vi.fn() },
}));
vi.mock("../utils/preload-logger", () => ({
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

async function loadPage(
  trigger: string,
  blocked: boolean,
  beforeReady?: () => void,
  signedOut = false,
) {
  vi.mocked(ipcRenderer.invoke).mockImplementation(async (channel) => {
    if (channel === "kakao:get-page-state")
      return { blocked, documentId: 7, signedOut };
    if (channel === "account:get-trigger-context") return trigger;
  });
  let ready: (() => Promise<void>) | undefined;
  vi.spyOn(window, "addEventListener").mockImplementation((event, listener) => {
    if (event === "DOMContentLoaded") ready = listener as () => Promise<void>;
  });
  await import("../kakao/preload");
  beforeReady?.();
  await ready?.();
  await vi.advanceTimersByTimeAsync(0);
}

describe("Cloudflare preload dispatch", () => {
  it("never clicks the provider again when the callback clears its query before DOM ready", async () => {
    const originalUrl = window.location.href;
    try {
      jsdom.reconfigure({
        url: "https://member.kakaogames.com/login?code=fixture",
      });
      document.body.innerHTML = "<button>카카오 로그인</button>";
      const clicked = vi.fn();
      document.querySelector("button")!.onclick = clicked;
      await loadPage("ACCOUNT_MANUAL_LOGIN", false, () =>
        window.history.replaceState({}, "", "/login"),
      );
      expect(ipcRenderer.send).toHaveBeenCalledWith(
        "automation:update-timeout",
        -1,
        7,
      );
      await vi.advanceTimersByTimeAsync(1500);
      expect(clicked).not.toHaveBeenCalled();
      expect(ipcRenderer.send).toHaveBeenCalledWith(
        "window-visibility-request",
        true,
        7,
      );
    } finally {
      jsdom.reconfigure({ url: originalUrl });
    }
  });

  it("does not reconnect a signed-out PoE account through a remaining games session", async () => {
    window.history.replaceState({}, "", "/");
    const clicked = vi.fn();
    await loadPage(
      "ACCOUNT_VALIDATION",
      false,
      () => {
        document.body.innerHTML =
          '<div class="kg-ggb__btn--my-info"><em>user</em></div><div id="statusBar"><div class="statusItem loggedInStatus"><div class="profile-link"><a></a></div></div><div class="row2 loggedOut"><a class="statusItem">로그인</a></div></div>';
        document.querySelector<HTMLElement>(".loggedOut a")!.onclick = clicked;
      },
      true,
    );
    expect(clicked).not.toHaveBeenCalled();
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      "kakao:login-required",
      { url: location.origin },
      7,
    );
  });

  it("does not start a login when settings reopen after an explicit logout", async () => {
    window.history.replaceState({}, "", "/");
    const clicked = vi.fn();
    await loadPage(
      "ACCOUNT_VALIDATION",
      false,
      () => {
        document.body.innerHTML =
          '<button class="kg-ggb__btn--login">로그인</button>';
        document.querySelector("button")!.onclick = clicked;
      },
      true,
    );
    expect(clicked).not.toHaveBeenCalled();
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      "kakao:login-required",
      { url: location.origin },
      7,
    );
  });

  it.each(["GAME_START_POE1", "GAME_START_POE2", "ACCOUNT_MANUAL_LOGIN"])(
    "leaves account choice to the user after logout (%s)",
    async (trigger) => {
      const originalUrl = location.href;
      const clicked = vi.fn();
      try {
        jsdom.reconfigure({ url: "https://accounts.kakao.com/login/simple" });
        await loadPage(
          trigger,
          false,
          () => {
            document.body.innerHTML =
              '<ul class="list_easy"><li><a role="button">account</a></li></ul>';
            document.querySelector("a")!.onclick = clicked;
          },
          true,
        );
        expect(clicked).not.toHaveBeenCalled();
        expect(ipcRenderer.send).toHaveBeenCalledWith(
          "window-visibility-request",
          true,
          7,
        );
      } finally {
        jsdom.reconfigure({ url: originalUrl });
      }
    },
  );

  it.each(["ACCOUNT_MANUAL_LOGIN", "ACCOUNT_VALIDATION"])(
    "enters login once on a signed-out home page despite repeated DOM updates (%s)",
    async (trigger) => {
      window.history.replaceState({}, "", "/");
      await loadPage(trigger, false);
      const login = document.createElement("button");
      login.className = "kg-ggb__btn--login";
      login.disabled = true;
      const clicked = vi.fn();
      login.onclick = clicked;
      document.body.append(login);
      await vi.advanceTimersByTimeAsync(0);
      expect(clicked).not.toHaveBeenCalled();
      login.disabled = false;
      await vi.advanceTimersByTimeAsync(0);
      expect(clicked).toHaveBeenCalledOnce();
      document.body.append(document.createElement("div"));
      await vi.advanceTimersByTimeAsync(0);
      expect(clicked).toHaveBeenCalledOnce();
      expect(
        vi.mocked(ipcRenderer.send).mock.calls.map(([channel]) => channel),
      ).not.toContain("account:trigger-validation");
    },
  );

  const entry = '<a role="button">account</a>';
  const list = (items: string) => '<ul class="list_easy">' + items + "</ul>";
  const row = "<li>" + entry + "</li>";
  const profile = '<a role="button" class="wrap_profile">profile</a>';
  const saved = "<li>" + profile + "<button>삭제</button></li>";
  const alternative = "<li>" + profile + "</li>";
  it.each([
    ["one account", list(row), true],
    [
      "one saved account and another sign-in option",
      list(saved + alternative),
      true,
    ],
    ["two saved profiles", list(saved + saved), false],
    ["unknown first row", list(alternative + saved), false],
    [
      "removal text only inside a name",
      list(alternative.replace("profile</a>", "삭제</a>") + alternative),
      false,
    ],
    ["two accounts", list(row + row), false],
    ["two lists", list(row) + list(row), false],
    ["two choices in one row", list("<li>" + entry + entry + "</li>"), false],
  ] as const)(
    "resumes only an unambiguous saved session (%s)",
    async (_label, markup, resume) => {
      const originalUrl = location.href;
      const clicked = vi.fn();
      try {
        jsdom.reconfigure({ url: "https://accounts.kakao.com/login/simple" });
        await loadPage("ACCOUNT_VALIDATION", false, () => {
          document.body.innerHTML = markup;
          document.querySelectorAll("a").forEach((a) => {
            a.onclick = clicked;
          });
        });
        expect(clicked).toHaveBeenCalledTimes(resume ? 1 : 0);
        if (!resume)
          expect(ipcRenderer.send).toHaveBeenCalledWith(
            "kakao:login-required",
            { url: location.origin + location.pathname },
            7,
          );
      } finally {
        jsdom.reconfigure({ url: originalUrl });
      }
    },
  );

  it("waits for both account indicators on return from manual login", async () => {
    window.history.replaceState({}, "", "/");
    document.body.innerHTML =
      '<div class="kg-ggb__btn--my-info"><em>fixture</em></div>';
    await loadPage("ACCOUNT_MANUAL_LOGIN", false);
    expect(
      vi.mocked(ipcRenderer.send).mock.calls.map(([channel]) => channel),
    ).not.toContain("kakao:account-id-fetched");
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div id="statusBar"><div class="statusItem loggedInStatus"><div class="profile-link"><a>fixture-account</a></div></div></div>',
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      "kakao:account-id-fetched",
      "fixture-account",
      7,
    );
  });

  it("pauses an existing parent's account observer while a child needs verification", async () => {
    window.history.replaceState({}, "", "/#validateLogin");
    await loadPage("ACCOUNT_VALIDATION", false);
    const paused = vi
      .mocked(ipcRenderer.on)
      .mock.calls.find(([channel]) => channel === "kakao:page-paused")?.[1];
    const resumed = vi
      .mocked(ipcRenderer.on)
      .mock.calls.find(([channel]) => channel === "kakao:page-resumed")?.[1];
    paused?.({} as Electron.IpcRendererEvent);
    await vi.advanceTimersByTimeAsync(20000);
    document.body.innerHTML =
      '<div class="kg-ggb__btn--my-info"><em>fixture</em></div><div id="statusBar"><div class="statusItem loggedInStatus"><div class="profile-link"><a>fixture-account</a></div></div></div>';
    await vi.advanceTimersByTimeAsync(0);
    expect(ipcRenderer.send).not.toHaveBeenCalledWith(
      "kakao:account-id-fetched",
      "fixture-account",
      7,
    );
    resumed?.({} as Electron.IpcRendererEvent);
    await vi.advanceTimersByTimeAsync(0);
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      "kakao:account-id-fetched",
      "fixture-account",
      7,
    );
  });

  it("excludes verification time from an already scheduled login-required delay", async () => {
    window.history.replaceState({}, "", "/login");
    await loadPage("ACCOUNT_VALIDATION", false);
    await vi.advanceTimersByTimeAsync(3000);
    vi.mocked(ipcRenderer.on).mock.calls.find(
      ([channel]) => channel === "kakao:page-paused",
    )?.[1]({} as Electron.IpcRendererEvent);
    await vi.advanceTimersByTimeAsync(20000);
    expect(
      vi
        .mocked(ipcRenderer.send)
        .mock.calls.some(([channel]) => channel === "kakao:login-required"),
    ).toBe(false);
    vi.mocked(ipcRenderer.on).mock.calls.find(
      ([channel]) => channel === "kakao:page-resumed",
    )?.[1]({} as Electron.IpcRendererEvent);
    await vi.advanceTimersByTimeAsync(4999);
    expect(
      vi
        .mocked(ipcRenderer.send)
        .mock.calls.some(([channel]) => channel === "kakao:login-required"),
    ).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(
      vi
        .mocked(ipcRenderer.send)
        .mock.calls.some(([channel]) => channel === "kakao:login-required"),
    ).toBe(true);
  });
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    document.body.innerHTML = "";
  });
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(11000);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each([
    ["GAME_START_POE1", "/#autoStart"],
    ["ACCOUNT_VALIDATION", "/login?__cf_chl_rt_tk=fixture"],
    ["ACCOUNT_MANUAL_LOGIN", "/"],
  ])(
    "defers %s handlers and their timers while challenged",
    async (trigger, path) => {
      window.history.replaceState({}, "", path);
      await loadPage(trigger, true);
      await vi.advanceTimersByTimeAsync(20000);
      expect(ipcRenderer.send).not.toHaveBeenCalled();
    },
  );

  it("runs the original game handler on the next normal document", async () => {
    window.history.replaceState({}, "", "/#autoStart");
    document.body.innerHTML =
      '<a id="signupButton" href="#"><span>지금 무료로 플레이하기</span></a>';
    const clicked = vi.fn();
    document.querySelector("a")!.addEventListener("click", (event) => {
      event.preventDefault();
      clicked();
    });
    await loadPage("GAME_START_POE1", false);
    expect(clicked).toHaveBeenCalledOnce();
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      "automation:update-timeout",
      10000,
      7,
    );
  });

  it("keeps a normal account validation handler's disabled timeout", async () => {
    window.history.replaceState({}, "", "/#validateLogin");
    await loadPage("ACCOUNT_VALIDATION", false);
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      "account:update-timeout",
      -1,
      7,
    );
  });

  it("retries a deferred document when a sibling is verified, without executing twice", async () => {
    window.history.replaceState({}, "", "/#autoStart");
    document.body.innerHTML = '<button id="signupButton">시작</button>';
    const clicked = vi.fn();
    document.querySelector("button")!.addEventListener("click", clicked);
    await loadPage("GAME_START_POE1", true);
    vi.mocked(ipcRenderer.invoke).mockImplementation(async (channel) =>
      channel === "kakao:get-page-state"
        ? { blocked: false, documentId: 7 }
        : "GAME_START_POE1",
    );
    const resume = vi
      .mocked(ipcRenderer.on)
      .mock.calls.find(([channel]) => channel === "kakao:page-resumed")?.[1];
    resume?.({} as Electron.IpcRendererEvent);
    resume?.({} as Electron.IpcRendererEvent);
    await vi.advanceTimersByTimeAsync(0);
    expect(clicked).toHaveBeenCalledOnce();
  });
});
