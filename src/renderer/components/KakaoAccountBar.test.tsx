import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { GameStateProvider } from "../contexts/GameStateContext";
import { KakaoAccountBar } from "./KakaoAccountBar";

import type {
  AccountUpdateData,
  GameStatusState,
  KakaoAccountSummary,
} from "../../shared/types";

const read = vi.fn<(retry?: boolean) => Promise<KakaoAccountSummary>>();
const login = vi.fn();
const logout = vi.fn();
let update: (data: AccountUpdateData) => void;
let game: (state: GameStatusState) => void;
let root: Root;
const container = document.createElement("div");
const action = () => container.querySelector("button")!;
const click = async (selector: string) =>
  act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
const render = async () =>
  act(async () =>
    root.render(
      <GameStateProvider>
        <KakaoAccountBar />
      </GameStateProvider>,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("electronAPI", {
    onFilterPanelVisibility: () => vi.fn(),
    toggleFilterPanel: vi.fn(),
    getKakaoAccountSummary: read,
    showLoginWindow: login,
    logoutSession: logout,
    onAccountUpdate: (fn: typeof update) => {
      update = fn;
      return vi.fn();
    },
    onGameStatusUpdate: (fn: typeof game) => {
      game = fn;
      return vi.fn();
    },
  });
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  container.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const kakaoGame = { gameId: "POE2", serviceId: "Kakao Games" } as const;

it("refreshes a delayed website session before any game or login action", async () => {
  vi.useFakeTimers();
  read
    .mockResolvedValueOnce({ status: "error" })
    .mockResolvedValueOnce({ status: "error" })
    .mockResolvedValue({ id: "BeforeLaunch", points: 12 });
  await render();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(7000);
  });
  expect(read.mock.calls).toEqual([[false], [false], [false]]);
  expect(login).not.toHaveBeenCalled();
  expect(container.textContent).toBe("BeforeLaunch12로그아웃");
});

it("does not restart the initial retry sequence when focus returns", async () => {
  vi.useFakeTimers();
  read.mockResolvedValue({ status: "error" });
  await render();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(read.mock.calls).toEqual([[false], [false], [false]]);
  expect(action().textContent).toBe("다시 확인");
  expect(action().disabled).toBe(false);
});

it("waits for the website session to catch up with a successful game launch", async () => {
  vi.useFakeTimers();
  read
    .mockResolvedValueOnce({ loginRequired: true })
    .mockResolvedValueOnce({ status: "error" })
    .mockResolvedValueOnce({ loginRequired: true })
    .mockResolvedValue({ id: "Exile#1234", points: 1234 });
  await render();
  expect(action().textContent).toBe("로그인");
  await act(async () => game({ ...kakaoGame, status: "processing" }));
  expect(action().textContent).toBe("확인 중...");
  await act(async () => game({ ...kakaoGame, status: "ready" }));
  expect(read).toHaveBeenCalledOnce();
  await act(async () => game({ ...kakaoGame, status: "running" }));
  expect(action().disabled).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(action().textContent).toBe("확인 중...");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(container.textContent).toBe("Exile#12341,234로그아웃");
  expect(read).toHaveBeenCalledTimes(4);
  expect(login).not.toHaveBeenCalled();
});

it("stops reconciling a stale session when the user logs out", async () => {
  vi.useFakeTimers();
  read
    .mockResolvedValueOnce({ loginRequired: true })
    .mockRejectedValue(new Error("offline"));
  await render();
  await act(async () => game({ ...kakaoGame, status: "running" }));
  await act(async () => update({ status: "logging-out" }));
  await act(async () => update({ loginRequired: true }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(action().textContent).toBe("로그인");
});

it.each(["idle", "error"] as const)(
  "skips delayed retries when game startup ends in %s",
  async (status) => {
    vi.useFakeTimers();
    read.mockResolvedValue({ loginRequired: true });
    await render();
    await act(async () => game({ ...kakaoGame, status: "processing" }));
    await act(async () => game({ ...kakaoGame, status }));
    expect(action().textContent).toBe("로그인");
    expect(action().disabled).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(read).toHaveBeenCalledTimes(2);
  },
);

it("bounds retries when the website still requires login", async () => {
  vi.useFakeTimers();
  read.mockResolvedValue({ loginRequired: true });
  await render();
  await act(async () => game({ ...kakaoGame, status: "running" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20000);
  });
  expect(action().textContent).toBe("로그인");
  expect(action().disabled).toBe(false);
  expect(read).toHaveBeenCalledTimes(4);
  expect(login).not.toHaveBeenCalled();
});

it("opens the same login once, refreshes on confirmation and never persists points", async () => {
  read
    .mockResolvedValueOnce({ loginRequired: true })
    .mockResolvedValue({ id: "Exile#1234", points: 1234 });
  await render();
  expect(action().textContent).toBe("로그인");
  await click(".kakao-account-bar button");
  await click(".kakao-account-bar button");
  expect(action().disabled).toBe(true);
  expect(login).toHaveBeenCalledExactlyOnceWith("Kakao Games");
  await act(async () => update({ id: "Exile#1234" }));
  expect(container.textContent).toContain("Exile#1234");
  expect(container.textContent).toContain("1,234");
  expect(action().textContent).toBe("로그아웃");
});
it("ignores an older snapshot after logout", async () => {
  let finish!: (data: KakaoAccountSummary) => void;
  read.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render();
  await act(async () => update({ status: "logging-out" }));
  expect(action().disabled).toBe(true);
  await act(async () => update({ loginRequired: true }));
  await act(async () => finish({ id: "old", points: 99 }));
  expect(container.textContent).toBe("로그인");
});
it("only logs out after confirmation, without replacing missing points with zero", async () => {
  read.mockResolvedValue({ id: "Exile#1234" });
  logout.mockResolvedValue(true);
  await render();
  expect(container.querySelector(".kakao-account-points")?.textContent).toBe(
    "—",
  );
  await click(".kakao-account-bar button");
  await click(".btn-confirm-secondary");
  expect(logout).not.toHaveBeenCalled();
  await click(".kakao-account-bar button");
  await click(".btn-confirm-primary");
  expect(logout).toHaveBeenCalledOnce();
  expect(container.textContent).toBe("로그인");
});
it("disables retry while a background read is still pending", async () => {
  vi.useFakeTimers();
  const poll = Promise.withResolvers<KakaoAccountSummary>();
  read
    .mockResolvedValueOnce({ status: "error" })
    .mockReturnValueOnce(poll.promise)
    .mockResolvedValueOnce({ id: "Recovered", points: 1 });
  await render();
  expect(action().textContent).toBe("다시 확인");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300000);
  });
  expect(action().disabled).toBe(true);
  expect(read).toHaveBeenLastCalledWith(false);
  await act(async () => poll.resolve({ status: "error" }));
  expect(action().disabled).toBe(false);
  await click(".kakao-account-bar button");
  expect(read).toHaveBeenLastCalledWith(true);
  expect(action().textContent).toBe("로그아웃");
});

it("retries failed checks, preserves zero, and pauses operations while launching", async () => {
  read
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ id: "Exile#1234", points: 0 });
  await render();
  expect(action().textContent).toBe("다시 확인");
  expect(read).toHaveBeenLastCalledWith(false);
  await click(".kakao-account-bar button");
  expect(read).toHaveBeenLastCalledWith(true);
  expect(container.querySelector(".kakao-account-points")?.textContent).toBe(
    "0",
  );
  const state = { gameId: "POE1", serviceId: "Kakao Games" } as const;
  await act(async () => game({ ...state, status: "authenticating" }));
  expect(action().disabled).toBe(true);
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => game({ ...state, status: "running" }));
  expect(action().disabled).toBe(false);
  expect(read).toHaveBeenCalledTimes(3);
});
