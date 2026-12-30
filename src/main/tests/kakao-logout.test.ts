// @vitest-environment-options {"url":"https://poe.kakaogames.com/"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KAKAO_ACCOUNT_VALIDATION_SELECTORS } from "../kakao/account-validation-dom";
import { checkLogoutPage, logoutKakao } from "../kakao/logout";

const page = vi.hoisted(() => ({
  on: vi.fn(),
  isDestroyed: vi.fn(() => false),
  close: vi.fn(),
  loadURL: vi.fn(),
  getURL: vi.fn(() => "https://poe.kakaogames.com/"),
  isLoadingMainFrame: () => false,
  setWindowOpenHandler: vi.fn(),
  executeJavaScriptInIsolatedWorld: vi.fn(),
}));
vi.mock("electron", () => ({
  WebContentsView: class {
    webContents = page;
    setBounds() {}
  },
}));
vi.mock("../kakao/session", () => ({ KAKAO_PARTITION: "persist:kakao_game" }));

const origin = "https://poe.kakaogames.com";
const loginButtons =
  '<button class="kg-ggb__btn--login">로그인</button><div id="statusBar"><div class="row2 loggedOut"><a class="statusItem">로그인</a></div></div>';
const logoutButton = '<button class="kg-ggb__btn--logout">로그아웃</button>';
function probe(canClick = true) {
  return checkLogoutPage(origin, KAKAO_ACCOUNT_VALIDATION_SELECTORS, canClick);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue({
    length: 1,
  } as DOMRectList);
  page.close.mockImplementation(() => {
    page.isDestroyed.mockReturnValue(true);
  });
  page.isDestroyed.mockReturnValue(false);
  page.executeJavaScriptInIsolatedWorld.mockReset();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Kakao Games logout", () => {
  it("only clicks the unique logout control while the account header is present", () => {
    document.body.innerHTML =
      '<div class="kg-ggb__btn--my-info"><em>user</em></div>' + logoutButton;
    const clicked = vi.fn();
    document.querySelector("button")!.onclick = clicked;
    expect(probe()).toBe("clicked");
    expect(probe(false)).toBe("wait");
    document.body.insertAdjacentHTML("beforeend", logoutButton);
    expect(probe()).toBe("wait");
    expect(clicked).toHaveBeenCalledOnce();
  });

  it("does not treat missing account text or partial logout as success", () => {
    document.body.innerHTML =
      '<button class="kg-ggb__btn--login">로그인</button>';
    expect(probe()).toBe("wait");
    document.body.innerHTML = loginButtons;
    expect(probe()).toBe("signed-out");
    expect(
      checkLogoutPage(
        "https://other.invalid",
        KAKAO_ACCOUNT_VALIDATION_SELECTORS,
        true,
      ),
    ).toBe("wait");
    document.body.insertAdjacentHTML("beforeend", logoutButton);
    expect(probe(false)).toBe("wait");
  });

  it("requires consecutive confirmations and retires its own view", async () => {
    const inspect = page.executeJavaScriptInIsolatedWorld;
    inspect
      .mockResolvedValueOnce("signed-out")
      .mockResolvedValueOnce("signed-out")
      .mockResolvedValueOnce("clicked")
      .mockResolvedValueOnce("signed-out")
      .mockResolvedValueOnce("wait")
      .mockResolvedValue("signed-out");
    const result = logoutKakao(new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    expect(inspect).toHaveBeenCalledTimes(3);
    expect(page.close).not.toHaveBeenCalled();
    const navigate = page.on.mock.calls.find(
      ([name]) => name === "did-navigate",
    )![1];
    navigate({}, "https://member.kakaogames.com/");
    navigate({}, origin);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(result).resolves.toBe(true);
    expect(inspect).toHaveBeenCalledTimes(7);
    expect(page.close).toHaveBeenCalledOnce();
  });

  it.each(["abort", "timeout"])("fails closed on %s", async (cause) => {
    const controller = new AbortController();
    const result = logoutKakao(controller.signal);
    await vi.advanceTimersByTimeAsync(500);
    if (cause === "abort") controller.abort();
    await vi.advanceTimersByTimeAsync(20000);
    await expect(result).resolves.toBe(false);
    expect(page.close).toHaveBeenCalledOnce();
  });
});
