// @vitest-environment-options {"url":"https://poe.kakaogames.com/"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  KakaoAccountReader,
  readAccountHeader,
} from "../kakao/account-summary";
import { KAKAO_ACCOUNT_VALIDATION_SELECTORS } from "../kakao/account-validation-dom";
import { restoreAccountSession } from "../kakao/restore-account-session";

const page = vi.hoisted(() => ({
  id: 42,
  once: vi.fn(),
  ipc: { on: vi.fn() },
  isDestroyed: vi.fn(() => false),
  close: vi.fn(),
  loadURL: vi.fn(),
  getURL: () => "https://poe.kakaogames.com/",
  isLoadingMainFrame: () => false,
  setWindowOpenHandler: vi.fn(),
  setAudioMuted: vi.fn(),
  executeJavaScriptInIsolatedWorld: vi.fn(),
}));
vi.mock("electron", () => ({
  WebContentsView: class {
    constructor() {
      page.isDestroyed.mockReturnValue(false);
    }
    webContents = page;
    setBounds() {}
  },
}));
vi.mock("../kakao/session", () => ({ KAKAO_PARTITION: "persist:kakao_game" }));

const upper = '<button class="kg-ggb__btn--my-info"><em>email</em></button>';
const lowerLogin =
  '<div id="statusBar"><div class="row2 loggedOut"><a class="statusItem" href="/login">로그인</a><a class="statusItem" href="/login/kakao">회원 가입</a><a class="statusItem" href="https://kakaogames.oqupie.com/portal/2216">고객센터</a></div></div>';
const loggedIn =
  upper +
  '<div id="statusBar"><div class="statusItem loggedInStatus"><span class="profile-link"><a>Exile#1234</a></span></div></div>';
function check(sync: "allow" | "manual" | "started" = "allow") {
  return readAccountHeader(
    location.origin,
    KAKAO_ACCOUNT_VALIDATION_SELECTORS,
    sync,
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue({
    length: 1,
  } as DOMRectList);
  page.close.mockImplementation(() => page.isDestroyed.mockReturnValue(true));
  page.isDestroyed.mockReturnValue(false);
  page.executeJavaScriptInIsolatedWorld.mockReset();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Kakao account header", () => {
  it("identifies two signed out headers without clicking in the passive view", () => {
    document.body.innerHTML = lowerLogin;
    expect(check()).toBe("wait");
    document.body.insertAdjacentHTML(
      "afterbegin",
      '<button class="kg-ggb__btn--login">로그인</button>',
    );
    const click = vi
      .spyOn(HTMLElement.prototype, "click")
      .mockImplementation(() => {});
    expect(check()).toEqual({ loginRequired: true });
    expect(click).not.toHaveBeenCalled();
  });
  it("checks the existing session before reporting signed out on startup", async () => {
    const signedIn = { id: "BeforeLaunch#1234", points: 0 };
    const checkSession = vi.fn(async () => {
      expect(page.close).toHaveBeenCalledOnce();
      page.executeJavaScriptInIsolatedWorld.mockResolvedValue(signedIn);
      return "restored" as const;
    });
    page.executeJavaScriptInIsolatedWorld.mockResolvedValue({
      loginRequired: true,
    });
    const reader = new KakaoAccountReader(checkSession);
    const initial = reader.read(true);
    expect(reader.read(true)).toBe(initial);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await initial).toEqual(signedIn);
    expect(checkSession).toHaveBeenCalledOnce();
    expect(page.close).toHaveBeenCalledTimes(2);
  });
  it("waits for the verified account after a login redirect aborts the initial load", async () => {
    page.loadURL.mockRejectedValueOnce({ code: "ERR_ABORTED" });
    const accepts = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const pending = restoreAccountSession(
      new AbortController().signal,
      vi.fn(),
      accepts,
    );
    const report = page.ipc.on.mock.calls.find(
      ([channel]) => channel === "kakao:account-id-fetched",
    )![1];
    await vi.advanceTimersByTimeAsync(1);
    report({}, "stale", 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.close).not.toHaveBeenCalled();
    report({}, "verified", 2);
    expect(await pending).toBe("restored");
    expect(page.close).toHaveBeenCalledOnce();
  });
  it("waits for a manual retry after a failed session probe", async () => {
    const checkSession = vi
      .fn()
      .mockResolvedValueOnce("error")
      .mockResolvedValueOnce("login-required");
    page.executeJavaScriptInIsolatedWorld.mockResolvedValue({
      loginRequired: true,
    });
    const reader = new KakaoAccountReader(checkSession);
    const first = reader.read(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(await first).toEqual({ status: "error" });
    const poll = reader.read(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(await poll).toEqual({ status: "error" });
    expect(checkSession).toHaveBeenCalledOnce();
    const retry = reader.read(true, true);
    await vi.advanceTimersByTimeAsync(500);
    expect(await retry).toEqual({ loginRequired: true });
    expect(checkSession).toHaveBeenCalledTimes(2);
  });
  it.each([true, false])(
    "does not repeat sign-in on polling or reconnect after logout (maySync %s)",
    async (maySync) => {
      const checkSession = vi.fn(async () => "login-required" as const);
      page.executeJavaScriptInIsolatedWorld.mockResolvedValue({
        loginRequired: true,
      });
      const reader = new KakaoAccountReader(checkSession);
      for (let i = 0; i < 2; i++) {
        const next = reader.read(maySync);
        await vi.advanceTimersByTimeAsync(500);
        expect(await next).toEqual({ loginRequired: true });
      }
      expect(checkSession).toHaveBeenCalledTimes(maySync ? 1 : 0);
    },
  );
  it("discards a late session result when game start or manual login takes over", async () => {
    const check = Promise.withResolvers<"restored">();
    const checkSession = vi.fn((_signal: AbortSignal) => check.promise);
    page.executeJavaScriptInIsolatedWorld.mockResolvedValue({
      loginRequired: true,
    });
    const reader = new KakaoAccountReader(checkSession);
    const pending = reader.read(true);
    await vi.advanceTimersByTimeAsync(500);
    reader.cancel();
    expect(checkSession.mock.calls[0][0].aborted).toBe(true);
    check.resolve("restored");
    expect(await pending).toEqual({ status: "error" });
    expect(page.loadURL).toHaveBeenCalledOnce();
  });
  it("only syncs a unique, same-site PoE link for a valid provider session", () => {
    document.body.innerHTML = upper + lowerLogin;
    const link = document.querySelector("a")!;
    const click = vi.spyOn(link, "click").mockImplementation(() => {});
    expect(check()).toBe("sync");
    expect(check("started")).toBe("wait");
    expect(check("manual")).toEqual({ loginRequired: true });
    link.href = "https://example.org/login";
    expect(check()).toBe("wait");
    link.href = "/login";
    link.after(link.cloneNode(true));
    expect(check()).toBe("wait");
    expect(click).toHaveBeenCalledOnce();
  });
  // The official signed-in header displays the amount and a coin without a text label.
  const shop = (amount: string) =>
    '<a class="statusItem purchaseLink"><span class="coins"><span class="amount shopCurrentCoinValue account">' +
    amount +
    '</span></span><span class="pointsIcon"></span></a>';

  it.each([
    ["0", 0],
    ["8", 8],
    ["1,234", 1234],
    ["12000", 12000],
  ] as const)(
    "reads only the personal PoE shop balance %s",
    (amount, points) => {
      document.body.innerHTML = loggedIn;
      const header = document.getElementById("statusBar")!;
      header.insertAdjacentHTML(
        "beforeend",
        '<div class="row1">' +
          shop(amount) +
          '<a class="purchaseLink"><span class="shopCurrentCoinValue guild">45</span></a></div>' +
          '<div class="row2"><a class="statusItem privateMessageStatus hasMessages">3</a></div>',
      );
      document.body.insertAdjacentHTML("beforeend", shop("999"));
      expect(check()).toEqual({ id: "Exile#1234", points });
    },
  );
  it.each([
    "",
    "  ",
    "123 캐시",
    "12,34",
    "-5",
    "9007199254740992",
    "<b>3</b>1,200",
  ])("leaves the balance unknown for invalid amount %s", (amount) => {
    document.body.innerHTML = loggedIn;
    document
      .getElementById("statusBar")!
      .insertAdjacentHTML("beforeend", shop(amount));
    expect(check()).toEqual({ id: "Exile#1234" });
  });
  it("rejects missing, hidden and ambiguous balances or a foreign page", () => {
    document.body.innerHTML = loggedIn;
    const header = document.getElementById("statusBar")!;
    header.insertAdjacentHTML("beforeend", '<span title="포인트">1234</span>');
    expect(check()).toEqual({ id: "Exile#1234" });
    header.insertAdjacentHTML("beforeend", shop("123"));
    const field = header.querySelector<HTMLElement>(".shopCurrentCoinValue")!;
    field.style.visibility = "hidden";
    expect(check()).toEqual({ id: "Exile#1234" });
    field.style.visibility = "visible";
    expect(
      readAccountHeader(
        "https://example.org",
        KAKAO_ACCOUNT_VALIDATION_SELECTORS,
        "allow",
      ),
    ).toBe("wait");
    header.insertAdjacentHTML("beforeend", shop("456"));
    expect(check()).toEqual({ id: "Exile#1234" });
  });
  it("shares a bounded read and retires its hidden page on cancel", async () => {
    page.executeJavaScriptInIsolatedWorld.mockResolvedValue("wait");
    const reader = new KakaoAccountReader();
    const first = reader.read(true);
    expect(reader.read(true)).toBe(first);
    await vi.advanceTimersByTimeAsync(50);
    reader.cancel();
    await vi.advanceTimersByTimeAsync(250);
    expect(await first).toEqual({ status: "error" });
    expect(page.loadURL).toHaveBeenCalledOnce();
    expect(page.close).toHaveBeenCalledOnce();
    expect(page.setAudioMuted).toHaveBeenCalledWith(true);
  });
  it("waits for stable login after synchronizing once and closes on success", async () => {
    const summary = { id: "Exile#1234", points: 5 };
    page.executeJavaScriptInIsolatedWorld
      .mockResolvedValueOnce("sync")
      .mockResolvedValue(summary);
    const first = new KakaoAccountReader().read(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(await first).toEqual(summary);
    expect(
      page.executeJavaScriptInIsolatedWorld.mock.calls[1][1][0].code,
    ).toMatch(/,"started"\)$/);
    expect(page.close).toHaveBeenCalledOnce();
  });
  it("keeps failed checks separate from signed out", async () => {
    page.executeJavaScriptInIsolatedWorld.mockResolvedValue("wait");
    const first = new KakaoAccountReader().read(true);
    await vi.advanceTimersByTimeAsync(15500);
    expect(await first).toEqual({ status: "error" });
    expect(page.close).toHaveBeenCalledOnce();
  });
});
