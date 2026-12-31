import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CONFIG_METADATA, DEFAULT_CONFIG } from "../../../shared/config";
import { GameStateProvider } from "../../contexts/GameStateContext";
import { GameDisplayContext } from "../../settings/game-display-context";
import {
  getOnboardingFlow,
  guideVersionsFor,
  onboardingSteps,
} from "./onboarding-steps";
import { OnboardingModal } from "./OnboardingModal";

import type { GameVisibility } from "../../../shared/game-visibility";
import type { GameStatusState } from "../../../shared/types";

const select = (value: string) =>
  act(async () =>
    host.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click(),
  );
const checked = (name = "serviceChannel") =>
  host.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
const newGuides = onboardingSteps.filter(({ id }) =>
  ["channel", "games", "launch", "updates", "drops"].includes(id),
);
const getGameStatus = vi.fn();
const onGameStatusUpdate = vi.fn();
const render = (view: ReactNode) =>
  root.render(<GameStateProvider>{view}</GameStateProvider>);
const setConfig = vi.fn();
const getConfig = vi.fn();
const enableUACBypass = vi.fn();
const isUACBypassEnabled = vi.fn();
const finish = vi.fn();
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  isUACBypassEnabled.mockResolvedValue(true);
  enableUACBypass.mockResolvedValue(true);
  getConfig.mockImplementation(async (key: string) =>
    key === "closeAction"
      ? "minimize"
      : key === "autoFixPatchError" || key === "autoGameStartAfterFix",
  );
  getGameStatus.mockImplementation(async (gameId, serviceId) => ({
    gameId,
    serviceId,
    status: "idle",
  }));
  vi.stubGlobal("electronAPI", {
    getGameStatus,
    onGameStatusUpdate,
    isUACBypassEnabled,
    enableUACBypass,
    getConfig,
    setConfig,
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  host.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const next = () =>
  act(async () => host.querySelector<HTMLButtonElement>(".btn-next")!.click());
const advanceToStarter = async () => {
  await next();
  await next();
  await next();
};
const skip = () =>
  act(async () => host.querySelector<HTMLButtonElement>(".btn-skip")!.click());
const escape = () =>
  act(async () => {
    host
      .querySelector(".btn-next")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
  });

it("requires an explicit choice to complete the first run", async () => {
  await act(async () => render(<OnboardingModal onFinish={finish} />));
  expect(host.querySelector(".onboarding-skip-all button")).not.toBeNull();
  await escape();
  expect(finish).not.toHaveBeenCalled();
  await advanceToStarter();
  await next();
  await skip();
  await skip();
  await skip();
  await skip();
  expect(host.querySelector(".btn-next")?.textContent).toBe("완료");
  expect(host.querySelector(".onboarding-game-guide")).toBeNull();
  await next();
  expect(finish).toHaveBeenCalledTimes(1);
  expect(setConfig).not.toHaveBeenCalled();
});

it("shows only the game choice if all earlier guides were completed", () => {
  const seen = guideVersionsFor("complete", null);
  delete seen.games;
  expect(getOnboardingFlow({ onboardingGuideVersions: seen })).toEqual([
    expect.objectContaining({ id: "games" }),
  ]);
});

it("uses the old flag only until a choice is saved, including after restart", () => {
  expect(CONFIG_METADATA.ONBOARDING_GUIDE_VERSIONS.key).toBe(
    "onboardingGuideVersions",
  );
  expect(DEFAULT_CONFIG.onboardingGuideVersions).toBeNull();
  expect(getOnboardingFlow(DEFAULT_CONFIG)).toBe(onboardingSteps);
  expect(getOnboardingFlow({ ...DEFAULT_CONFIG, showOnboarding: true })).toBe(
    onboardingSteps,
  );
  const returning = { ...DEFAULT_CONFIG, showOnboarding: false };
  expect(getOnboardingFlow(returning)).toBe("choose");
  const load = (choice: "all" | "new" | "complete") =>
    getOnboardingFlow({
      ...returning,
      onboardingGuideVersions: guideVersionsFor(choice, null),
    });
  expect(load("all")).toEqual(onboardingSteps);
  expect(load("new")).toEqual(newGuides);
  expect(newGuides.map(({ id }) => id)).toEqual([
    "channel",
    "games",
    "launch",
    "updates",
    "drops",
  ]);
  expect(load("complete")).toBeNull();
});

it("only shows missing guides, preserving newer or unknown records", () => {
  const seen = {
    channel: 1,
    games: 1,
    launch: 1,
    updates: 1,
    drops: 1,
    intro: 3,
    starter: 1,
    finish: 1,
    other: 5,
  };
  const config = { showOnboarding: true, onboardingGuideVersions: seen };
  expect(getOnboardingFlow(config)).toEqual([
    onboardingSteps.find(({ id }) => id === "patch"),
  ]);
  const updated = guideVersionsFor("complete", seen);
  expect(updated).toEqual({ ...seen, starter: 2, patch: 2 });
  expect(
    getOnboardingFlow({ ...config, onboardingGuideVersions: updated }),
  ).toBeNull();
  expect(seen.starter).toBe(1);
});

it.each([
  ["건너뛰기", "complete"],
  ["처음부터", "all"],
  ["새로운 가이드만", "new"],
])(
  "saves the upgrade choice %s without changing launcher options",
  async (label, choice) => {
    await act(async () =>
      render(<OnboardingModal flow="choose" onFinish={finish} />),
    );
    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.map((x) => x.textContent)).toEqual([
      "건너뛰기",
      "새로운 가이드만",
      "처음부터",
    ]);
    expect(host.textContent).toContain(
      "새 가이드가 추가되어 처음부터 다시 보시길 권장합니다.",
    );
    expect(host.textContent).toContain("고급 기능");
    expect(document.activeElement?.textContent).toBe("처음부터");
    await act(async () =>
      buttons.find((x) => x.textContent === label)!.click(),
    );
    expect(finish).toHaveBeenCalledWith(choice);
    expect(setConfig).not.toHaveBeenCalled();
    expect(isUACBypassEnabled).not.toHaveBeenCalled();
  },
);

it("offers only genuinely new IDs when the guide list grows", () => {
  const extra = { id: "extra", version: 1, title: "추가 안내", icon: "info" };
  onboardingSteps.push(extra);
  try {
    expect(
      getOnboardingFlow({
        showOnboarding: false,
        onboardingGuideVersions: guideVersionsFor("new", null),
      }),
    ).toEqual([...newGuides, extra]);
  } finally {
    onboardingSteps.pop();
  }
});

it("lets the user retry a failed skip-all without applying recommendations", async () => {
  finish.mockRejectedValueOnce(new Error("write failed"));
  await act(async () => render(<OnboardingModal onFinish={finish} />));
  await next();
  const button = host.querySelector<HTMLButtonElement>(
    ".onboarding-skip-all button",
  )!;
  expect(button.textContent).toBe("skip_next");
  expect(host.querySelector('[role="tooltip"]')?.textContent).toBe("건너뛰기");
  await act(async () => button.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("저장");
  await act(async () => button.click());
  expect(finish).toHaveBeenLastCalledWith("complete");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(enableUACBypass).not.toHaveBeenCalled();
  expect(setConfig).not.toHaveBeenCalled();
});

it.each([true, false])(
  "allows a settings step to be last, applying only if requested (%s)",
  async (apply) => {
    isUACBypassEnabled.mockResolvedValue(false);
    await act(async () =>
      render(
        <OnboardingModal
          flow={onboardingSteps.filter(
            ({ id }) => id === "starter" || id === "patch",
          )}
          onFinish={finish}
        />,
      ),
    );
    expect(host.textContent).toContain("단계 1 / 2");
    await skip();
    expect(finish).not.toHaveBeenCalled();
    expect(host.textContent).toContain("단계 2 / 2");
    if (apply) await next();
    else await skip();
    expect(setConfig.mock.calls).toEqual(
      apply ? [["backupPatchFiles", true]] : [],
    );
    expect(finish).not.toHaveBeenCalled();
    expect(host.querySelector(".btn-next")?.textContent).toBe("완료");
    await next();
    expect(finish).toHaveBeenCalledExactlyOnceWith("complete");
  },
);

it("allows early exit and shows current options on each replay without saving", async () => {
  const open = () =>
    act(async () => render(<OnboardingModal replay onFinish={finish} />));
  await open();
  await advanceToStarter();
  expect(host.querySelector(".uac-card.active")).not.toBeNull();
  await escape();
  expect(finish).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await open();
  expect(host.textContent).toContain("단계 1 / 9");
  await advanceToStarter();
  await next();
  expect(
    Array.from(host.querySelectorAll(".uac-card"), (el) =>
      el.classList.contains("active"),
    ),
  ).toEqual([true, false, true, false]);
  await skip();
  await skip();
  await skip();
  expect(host.textContent).toContain("트위치 드롭스 보상 자동 확인");
  await skip();
  expect(host.querySelector(".btn-next")?.textContent).toBe("완료");
  await next();
  expect(finish).toHaveBeenCalledTimes(2);
  expect(setConfig).not.toHaveBeenCalled();
});

it("keeps reverse tab in the replay after clicking the backdrop", async () => {
  await act(async () => render(<OnboardingModal replay onFinish={finish} />));
  const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
  dialog.focus();
  const tab = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  dialog.dispatchEvent(tab);
  expect(tab.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(host.querySelector(".btn-next"));
});

it("offers recommendations only when needed and skips one step without writes", async () => {
  isUACBypassEnabled.mockResolvedValue(false);
  await act(async () => render(<OnboardingModal onFinish={finish} />));
  expect(host.querySelector(".btn-skip")).toBeNull();
  expect(host.querySelector(".btn-next")?.textContent).toBe("다음 단계");
  await advanceToStarter();
  expect(host.querySelector(".btn-skip")?.textContent).toBe("건너뛰기");
  expect(host.querySelector(".btn-next")?.textContent).toBe(
    "권장 설정으로 계속",
  );
  await skip();
  expect(host.textContent).toContain("단계 5 / 9");
  expect(enableUACBypass).not.toHaveBeenCalled();
  expect(setConfig).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
});

it("offers to keep successful edits only on their own step, including on return", async () => {
  const label = () => host.querySelector(".btn-skip")?.textContent;
  const toggleKoreanMode = () =>
    act(async () =>
      host.querySelectorAll<HTMLButtonElement>('[role="switch"]')[1].click(),
    );
  await act(async () => render(<OnboardingModal replay onFinish={finish} />));
  await advanceToStarter();
  await next();
  expect(label()).toBe("건너뛰기");
  setConfig.mockRejectedValueOnce(new Error("write"));
  await toggleKoreanMode();
  expect(label()).toBe("건너뛰기");
  await toggleKoreanMode();
  expect(label()).toBe("현재 설정으로 계속");
  expect(host.querySelector(".btn-next")?.textContent).toBe(
    "권장 설정으로 계속",
  );
  await skip();
  expect(host.textContent).toContain("런처 실행 설정");
  expect(label()).toBe("건너뛰기");
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  expect(label()).toBe("현재 설정으로 계속");
  await toggleKoreanMode();
  expect(label()).toBe("건너뛰기");
  expect(setConfig.mock.calls).toEqual([
    ["aggressivePatchMode", true],
    ["aggressivePatchMode", true],
    ["aggressivePatchMode", false],
  ]);
});

it("distinguishes an unknown switch from a pending change and a confirmed value", async () => {
  const initial = Promise.withResolvers<boolean>();
  const confirmed = Promise.withResolvers<boolean>();
  isUACBypassEnabled
    .mockReturnValueOnce(initial.promise)
    .mockReturnValue(confirmed.promise);
  await act(async () => render(<OnboardingModal onFinish={finish} />));
  await advanceToStarter();
  const card = host.querySelector<HTMLButtonElement>(".uac-card")!;
  expect(card.disabled).toBe(true);
  expect(card.hasAttribute("aria-checked")).toBe(false);
  expect(card.getAttribute("aria-description")).toBe("확인 중...");
  await act(async () => initial.resolve(false));
  expect(card.disabled).toBe(false);
  await act(async () => card.click());
  expect(card.disabled).toBe(true);
  expect(card.getAttribute("aria-checked")).toBe("false");
  expect(card.getAttribute("aria-description")).toBe("적용 중...");
  await act(async () => card.click());
  expect(enableUACBypass).toHaveBeenCalledTimes(1);
  await act(async () => confirmed.resolve(true));
  expect(card.getAttribute("aria-checked")).toBe("true");
  expect(card.hasAttribute("aria-description")).toBe(false);
  expect(card.disabled).toBe(false);
});

it("shows a failed read as unknown and only marks the retry as checking", async () => {
  const retry = Promise.withResolvers<boolean>();
  isUACBypassEnabled
    .mockRejectedValueOnce(new Error("cannot read"))
    .mockReturnValueOnce(retry.promise);
  await act(async () => render(<OnboardingModal onFinish={finish} />));
  await advanceToStarter();
  const card = host.querySelector<HTMLButtonElement>(".uac-card")!;
  expect(card.disabled).toBe(true);
  expect(card.getAttribute("aria-busy")).toBe("false");
  expect(card.querySelector(".uac-toggle")).toBeNull();
  expect(host.querySelector(".btn-next")?.textContent).toBe("다시 확인");
  await next();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(card.getAttribute("aria-description")).toBe("확인 중...");
  expect(card.querySelector(".onboarding-switch-spinner")).not.toBeNull();
  await act(async () => retry.resolve(true));
  expect(card.getAttribute("aria-checked")).toBe("true");
  expect(card.querySelector(".onboarding-switch-spinner")).toBeNull();
  expect(enableUACBypass).not.toHaveBeenCalled();
});

it("waits for the starter setting to take effect before advancing", async () => {
  const applied = Promise.withResolvers<boolean>();
  isUACBypassEnabled
    .mockResolvedValueOnce(false)
    .mockReturnValue(applied.promise);
  await act(async () => render(<OnboardingModal onFinish={finish} />));
  await advanceToStarter();
  await next();
  await next();
  expect(enableUACBypass).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("단계 4 / 9");
  expect(host.querySelector<HTMLButtonElement>(".btn-skip")!.disabled).toBe(
    true,
  );
  await act(async () => applied.resolve(true));
  expect(host.textContent).toContain("단계 5 / 9");
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  expect(host.querySelector(".btn-skip")).toBeNull();
  expect(host.querySelector(".btn-next")?.textContent).toBe("다음 단계");
});

it("offers recovery only after a failed recommendation and allows skipping", async () => {
  vi.useFakeTimers();
  isUACBypassEnabled.mockResolvedValue(false);
  await act(async () => render(<OnboardingModal replay onFinish={finish} />));
  await advanceToStarter();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await next();
  await act(async () => {
    await vi.runAllTimersAsync();
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("스타터");
  expect(host.textContent).toContain("단계 4 / 9");
  await skip();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain("단계 5 / 9");
});

it("enables backup, repair and automatic start without changing Korean mode", async () => {
  getConfig.mockImplementation(
    async (key: string) => key === "aggressivePatchMode",
  );
  await act(async () => render(<OnboardingModal replay onFinish={finish} />));
  await advanceToStarter();
  await next();
  const korean = () =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>('[role="switch"]'),
    ).find((button) => button.textContent?.includes("한국인 모드"))!;
  expect(korean().disabled).toBe(true);
  expect(korean().hasAttribute("aria-description")).toBe(false);
  expect(korean().querySelector(".onboarding-switch-spinner")).toBeNull();
  expect(korean().textContent).toContain("관리자 권한");
  expect(korean().querySelector(".onboarding-recommended")).toBeNull();
  expect(host.querySelectorAll(".onboarding-recommended")).toHaveLength(3);
  setConfig.mockRejectedValueOnce(new Error("backup was not saved"));
  await next();
  expect(setConfig.mock.calls).toEqual([["backupPatchFiles", true]]);
  expect(host.textContent).toContain("단계 5 / 9");
  await next();
  expect(setConfig.mock.calls.slice(1)).toEqual([
    ["backupPatchFiles", true],
    ["autoFixPatchError", true],
    ["autoGameStartAfterFix", true],
  ]);
  expect(host.textContent).toContain("단계 6 / 9");
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  expect(host.querySelector(".btn-skip")).toBeNull();
  expect(korean().disabled).toBe(false);
  expect(korean().getAttribute("aria-checked")).toBe("true");
  await act(async () => korean().click());
  expect(setConfig).toHaveBeenLastCalledWith("aggressivePatchMode", false);
  await next();
  expect(setConfig).toHaveBeenCalledTimes(5);
});

it("defaults to Kakao, skips the starter for GGG and restores it on going back", async () => {
  await act(async () => render(<OnboardingModal onFinish={finish} />));
  await next();
  expect(checked()).toBe("Kakao Games");
  expect(setConfig).not.toHaveBeenCalled();
  await select("GGG");
  expect(setConfig).toHaveBeenCalledWith("serviceChannel", "GGG");
  expect(checked()).toBe("GGG");
  expect(host.textContent).toContain("단계 2 / 8");
  await next();
  await next();
  expect(host.textContent).toContain("패치 복구 설정");
  expect(isUACBypassEnabled).not.toHaveBeenCalled();
  await act(async () =>
    host.querySelectorAll<HTMLButtonElement>('[role="switch"]')[1].click(),
  );
  expect(host.textContent).toContain("강제 종료 시 관리자 권한");
  expect(host.textContent).not.toContain("UAC");
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  await select("Kakao Games");
  await next();
  await next();
  expect(host.textContent).toContain("스타터 권한 설정");
  expect(host.textContent).toContain("단계 4 / 9");
  expect(isUACBypassEnabled).toHaveBeenCalledOnce();
});

const installationRows = () =>
  Array.from(host.querySelectorAll(".onboarding-install-row"), (row) =>
    Array.from(row.children, (part) => part.textContent),
  );

it("shows each game's installation result without inferring it from launch state or selecting a channel", async () => {
  const openPath = vi.fn();
  const delayed = Promise.withResolvers<GameStatusState>();
  getGameStatus.mockImplementation(async (gameId, serviceId) => {
    if (serviceId === "GGG" && gameId === "POE2") return delayed.promise;
    const installationStatus =
      serviceId === "GGG"
        ? "unknown"
        : gameId === "POE1"
          ? "uninstalled"
          : "installed";
    return {
      gameId,
      serviceId,
      status: "idle",
      installPathHealth: { installationStatus, checkedAt: 1 },
    };
  });
  const showChannel = (pathDialogOpen: boolean) =>
    act(async () =>
      render(
        <OnboardingModal
          flow={newGuides}
          onFinish={finish}
          onOpenGamePath={openPath}
          pathDialogOpen={pathDialogOpen}
        />,
      ),
    );
  await showChannel(false);
  expect(installationRows()).toEqual([
    ["PoE", "미설치"],
    ["PoE 2", "설치됨"],
    ["PoE", "확인 필요"],
    ["PoE 2", "확인 중"],
  ]);
  const checking = () =>
    host.querySelectorAll(
      '.onboarding-install-status.loading[aria-busy="true"]',
    );
  expect(checking()).toHaveLength(1);
  const update = onGameStatusUpdate.mock.calls[0][0];
  const pair = { gameId: "POE2", serviceId: "GGG", status: "idle" } as const;
  await act(async () =>
    update({
      ...pair,
      installPathHealth: { installationStatus: "installed", checkedAt: 2 },
    }),
  );
  await act(async () =>
    delayed.resolve({
      ...pair,
      installPathHealth: { installationStatus: "uninstalled", checkedAt: 1 },
    }),
  );
  expect(installationRows()[3]).toEqual(["PoE 2", "설치됨"]);
  expect(checking()).toHaveLength(0);
  expect(getGameStatus).toHaveBeenCalledTimes(4);
  expect(checked()).toBe("Kakao Games");
  const pathButton = () =>
    host.querySelector<HTMLButtonElement>(".onboarding-path-help button");
  pathButton()!.focus();
  await act(async () => pathButton()!.click());
  expect(openPath).toHaveBeenCalledWith("Kakao Games", "POE1");
  expect(setConfig).not.toHaveBeenCalled();
  await showChannel(true);
  await act(async () =>
    update({
      gameId: "POE1",
      serviceId: "Kakao Games",
      installPathHealth: { installationStatus: "installed", checkedAt: 3 },
    }),
  );
  expect(pathButton()).toBeNull();
  await showChannel(false);
  expect(document.activeElement).toBe(
    host.querySelector('input[name="serviceChannel"]:checked'),
  );
  await select("GGG");
  await act(async () => pathButton()!.click());
  expect(openPath).toHaveBeenLastCalledWith("GGG", "POE1");
  expect(finish).not.toHaveBeenCalled();
});

it("distinguishes a failed check from a pending cache entry without blocking navigation", async () => {
  const slow = Promise.withResolvers<GameStatusState>();
  getGameStatus
    .mockRejectedValueOnce(new Error("offline"))
    .mockReturnValueOnce(slow.promise);
  await act(async () =>
    render(
      <OnboardingModal
        flow={newGuides}
        initialChannel="GGG"
        onFinish={finish}
      />,
    ),
  );
  expect(installationRows().map((row) => row[1])).toEqual([
    "확인 필요",
    "확인 중",
    "확인 중",
    "확인 중",
  ]);
  expect(checked()).toBe("GGG");
  await next();
  await act(async () =>
    slow.resolve({
      gameId: "POE2",
      serviceId: "Kakao Games",
      status: "running",
    }),
  );
  expect(host.textContent).toContain("메인에 표시할 게임");
  expect(setConfig).not.toHaveBeenCalled();
});

it("waits for installation events on cache misses and continues to accept delayed results", async () => {
  vi.useFakeTimers();
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  const update = onGameStatusUpdate.mock.calls[0][0];
  expect(
    host.querySelectorAll(".onboarding-install-status.loading"),
  ).toHaveLength(4);
  await act(async () =>
    update({
      gameId: "POE1",
      serviceId: "GGG",
      status: "idle",
      installPathHealth: { installationStatus: "installed", checkedAt: 1 },
    }),
  );
  expect(installationRows()[2]).toEqual(["PoE", "설치됨"]);
  expect(
    host.querySelectorAll(".onboarding-install-status.loading"),
  ).toHaveLength(3);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(installationRows().map((row) => row[1])).toEqual([
    "확인 필요",
    "확인 필요",
    "설치됨",
    "확인 필요",
  ]);
  await act(async () =>
    update({
      gameId: "POE2",
      serviceId: "GGG",
      status: "uninstalled",
      installPathHealth: { installationStatus: "uninstalled", checkedAt: 2 },
    }),
  );
  expect(installationRows()[3]).toEqual(["PoE 2", "미설치"]);
  expect(getGameStatus).toHaveBeenCalledTimes(4);
});

it("shows the channel switch demo only on the channel step without changing the provider", async () => {
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  const guide = host.querySelector(".onboarding-channel-guide")!;
  expect(guide.querySelector("img")?.src).toContain(
    "service-channel-switch.gif",
  );
  expect(guide.textContent).toContain(
    "언제든지 서비스 채널을 바꿀 수 있습니다.",
  );
  await next();
  expect(host.querySelector(".onboarding-channel-guide")).toBeNull();
  expect(setConfig).not.toHaveBeenCalled();
});

it("previews the saved game after the channel step and changes only visibleGames", async () => {
  const show = (visibleGames: GameVisibility) =>
    render(
      <GameDisplayContext.Provider
        value={{ activeGame: "POE2", visibleGames, showGameNameOnButton: true }}
      >
        <OnboardingModal flow={newGuides} onFinish={finish} />
      </GameDisplayContext.Provider>,
    );
  setConfig.mockImplementation(async (_, value) => show(value));
  await act(async () => show("POE1"));
  await next();
  expect(host.textContent).toContain("단계 2 / 5");
  expect(checked("gameDisplay")).toBe("single");
  expect(checked("visibleGames")).toBe("POE1");
  const image = () =>
    host.querySelector<HTMLImageElement>(".onboarding-game-guide img")!;
  expect(image().alt).toBe("POE Logo");
  expect(setConfig).not.toHaveBeenCalled();
  const poe2 = host.querySelector<HTMLInputElement>('input[value="POE2"]')!;
  poe2.focus();
  const save = Promise.withResolvers<void>();
  setConfig.mockImplementationOnce(async (_, value) => {
    await save.promise;
    show(value);
  });
  await select("POE2");
  expect(host.querySelector<HTMLButtonElement>(".btn-next")!.disabled).toBe(
    true,
  );
  await act(async () => save.resolve());
  expect(document.activeElement).toBe(poe2);
  expect(image().alt).toBe("POE2 Logo");
  await select("both");
  expect(image().src).toContain("how-to-use-tooltip.gif");
  expect(image().alt).toContain("런처 제목");
  expect(image().alt).toContain("클릭하거나 드래그");
  expect(host.textContent).toContain("드래그");
  expect(checked("visibleGames")).toBeUndefined();
  await select("single");
  expect(checked("visibleGames")).toBe("POE2");
  expect(setConfig.mock.calls).toEqual([
    ["visibleGames", "POE2"],
    ["visibleGames", "both"],
    ["visibleGames", "POE2"],
  ]);
  await next();
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  expect(image().alt).toBe("POE2 Logo");
});

it("keeps the button name preference when switching games and restores focus after a failed save", async () => {
  const config = {
    activeGame: DEFAULT_CONFIG.activeGame,
    visibleGames: DEFAULT_CONFIG.visibleGames,
    showGameNameOnButton: DEFAULT_CONFIG.showGameNameOnButton,
  };
  const show = () =>
    render(
      <GameDisplayContext.Provider value={{ ...config }}>
        <OnboardingModal flow={newGuides} onFinish={finish} />
      </GameDisplayContext.Provider>,
    );
  setConfig.mockImplementation(async (key, value) => {
    Object.assign(config, { [key]: value });
    show();
  });
  await act(async () => show());
  await next();
  const checkbox = () =>
    host.querySelector<HTMLInputElement>('input[name="showGameNameOnButton"]');
  expect(checkbox()?.checked).toBe(true);
  checkbox()!.focus();
  await act(async () => checkbox()!.click());
  expect(setConfig).toHaveBeenCalledExactlyOnceWith(
    "showGameNameOnButton",
    false,
  );
  expect(checkbox()?.checked).toBe(false);
  expect(document.activeElement).toBe(checkbox());
  await select("single");
  expect(checkbox()).toBeNull();
  await select("both");
  expect(checkbox()?.checked).toBe(false);
  setConfig.mockRejectedValueOnce(new Error("write"));
  checkbox()!.focus();
  await act(async () => checkbox()!.click());
  expect(checkbox()?.checked).toBe(false);
  expect(document.activeElement).toBe(checkbox());
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});

it("keeps the previous game preview when saving fails", async () => {
  const write = Promise.withResolvers<void>();
  setConfig.mockReturnValueOnce(write.promise);
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  await next();
  await select("single");
  expect(host.querySelector<HTMLButtonElement>(".btn-next")!.disabled).toBe(
    true,
  );
  await act(async () => write.reject(new Error("write")));
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(checked("gameDisplay")).toBe("both");
  expect(host.querySelector(".onboarding-game-guide img")).not.toBeNull();
});

it("keeps the saved provider and close preference when skipping all new options", async () => {
  getConfig.mockImplementation(async (key) => {
    if (key === "closeAction") return "close";
    if (key === "twitchRewardCheckMode") return "game-start";
    return true;
  });
  await act(async () =>
    render(
      <OnboardingModal
        flow={newGuides}
        initialChannel="GGG"
        onFinish={finish}
      />,
    ),
  );
  expect(checked()).toBe("GGG");
  await next();
  await next();
  expect(checked("closeAction")).toBe("close");
  expect(checked("quitOnGameStart")).toBe("follow");
  expect(host.textContent).toContain("닫기");
  await skip();
  expect(
    host.querySelector('[role="switch"]')?.getAttribute("aria-checked"),
  ).toBe("true");
  expect(host.querySelector(".btn-skip")).toBeNull();
  await next();
  expect(host.textContent).toContain("트위치 드롭스 보상 자동 확인");
  expect(checked("twitchRewardCheckMode")).toBe("game-start");
  expect(host.querySelector(".btn-next")?.textContent).toBe("다음 단계");
  await next();
  expect(finish).not.toHaveBeenCalled();
  await next();
  expect(finish).toHaveBeenCalledWith("complete");
  expect(setConfig).not.toHaveBeenCalled();
});

it("does not lose the current channel if a switch fails", async () => {
  setConfig.mockRejectedValueOnce(new Error("write"));
  await act(async () =>
    render(
      <OnboardingModal
        flow={newGuides}
        initialChannel="GGG"
        onFinish={finish}
      />,
    ),
  );
  await select("Kakao Games");
  expect(checked()).toBe("GGG");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await select("Kakao Games");
  expect(checked()).toBe("Kakao Games");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("keeps keyboard focus inside the radio group after a channel change", async () => {
  const write = Promise.withResolvers<void>();
  setConfig.mockReturnValueOnce(write.promise);
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  const ggg = host.querySelector<HTMLInputElement>('input[value="GGG"]')!;
  ggg.focus();
  await select("GGG");
  expect(host.querySelector<HTMLButtonElement>(".btn-next")?.disabled).toBe(
    true,
  );
  await act(async () => write.resolve());
  expect(document.activeElement).toBe(ggg);
});

it("changes the follow label in both directions without overwriting either preference", async () => {
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  await next();
  await next();
  const follow = host.querySelector<HTMLInputElement>('input[value="follow"]')!;
  expect(checked("closeAction")).toBe("minimize");
  expect(checked("quitOnGameStart")).toBe("keep");
  expect(follow.parentElement?.textContent).toContain("트레이로 최소화");
  await select("close");
  expect(host.querySelector(".btn-skip")?.textContent).toBe(
    "현재 설정으로 계속",
  );
  expect(checked("quitOnGameStart")).toBe("keep");
  expect(follow.parentElement?.textContent).toBe("런처 종료");
  const write = Promise.withResolvers<void>();
  setConfig.mockReturnValueOnce(write.promise);
  follow.focus();
  await select("follow");
  await act(async () => write.resolve());
  expect(document.activeElement).toBe(follow);
  await select("minimize");
  expect(checked("quitOnGameStart")).toBe("follow");
  expect(host.querySelector(".btn-skip")?.textContent).toBe(
    "현재 설정으로 계속",
  );
  expect(follow.parentElement?.textContent).toContain("트레이로 최소화");
  await select("keep");
  expect(host.querySelector(".btn-skip")?.textContent).toBe("건너뛰기");
  expect(checked("closeAction")).toBe("minimize");
  expect(setConfig.mock.calls).toEqual([
    ["closeAction", "close"],
    ["quitOnGameStart", true],
    ["closeAction", "minimize"],
    ["quitOnGameStart", false],
  ]);
});

it("disables both action groups until the close setting can be read", async () => {
  getConfig.mockImplementation(async (key) =>
    key === "closeAction" ? null : true,
  );
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  await next();
  await next();
  expect(host.querySelectorAll("fieldset:disabled")).toHaveLength(2);
  expect(host.querySelector(".btn-next")?.textContent).toBe("다시 확인");
  getConfig.mockResolvedValueOnce("close");
  await next();
  expect(host.querySelectorAll("fieldset:disabled")).toHaveLength(0);
  expect(checked("closeAction")).toBe("close");
  expect(checked("quitOnGameStart")).toBe("follow");
  expect(setConfig).not.toHaveBeenCalled();
});

it("compares edits against the applied recommendations on returning to the step", async () => {
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  await next();
  await next();
  await select("follow");
  await select("keep");
  await next();
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  expect(checked("quitOnGameStart")).toBe("follow");
  await select("keep");
  expect(host.querySelector(".btn-skip")?.textContent).toBe(
    "현재 설정으로 계속",
  );
  await skip();
  expect(setConfig).toHaveBeenLastCalledWith("quitOnGameStart", false);
});

it("accepts manually matched options as part of the recommended settings", async () => {
  getConfig.mockImplementation(async (key) =>
    key === "closeAction" ? "close" : false,
  );
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  await next();
  await next();
  await select("minimize");
  await next();
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".btn-prev")!.click(),
  );
  await select("close");
  expect(host.querySelector(".btn-skip")?.textContent).toBe(
    "현재 설정으로 계속",
  );
});

it("enables both startup options and tray on launch, leaving updates opt-in", async () => {
  getConfig.mockImplementation(async (key) =>
    key === "closeAction" ? "close" : false,
  );
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  await next();
  await next();
  expect(checked("closeAction")).toBe("close");
  expect(checked("quitOnGameStart")).toBe("keep");
  expect(
    host.querySelectorAll<HTMLButtonElement>('[role="switch"]')[1].disabled,
  ).toBe(true);
  await next();
  expect(setConfig.mock.calls).toEqual([
    ["autoLaunch", true],
    ["startMinimized", true],
    ["closeAction", "minimize"],
    ["quitOnGameStart", true],
  ]);
  expect(host.textContent).toContain("단계 4 / 5");
  expect(
    host.querySelector('[role="switch"]')?.getAttribute("aria-checked"),
  ).toBe("false");
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="switch"]')!.click(),
  );
  expect(setConfig).toHaveBeenLastCalledWith("launcherAutoUpdate", true);
  await next();
  expect(setConfig).toHaveBeenCalledTimes(5);
});

it("offers only the new Drops guide and enables checking without changing its schedule", async () => {
  const seen = guideVersionsFor("complete", null);
  delete seen.drops;
  const flow = getOnboardingFlow({ onboardingGuideVersions: seen });
  expect(flow).toEqual([expect.objectContaining({ id: "drops" })]);
  await act(async () =>
    render(<OnboardingModal flow={flow!} onFinish={finish} />),
  );
  expect(host.querySelector(".header-text")?.textContent).toMatch(
    /단계 1 \/ 1.*보상 알림 설정/,
  );
  const option = host.querySelector('[role="switch"]')!;
  expect(option.textContent).toContain("트위치 드롭스 보상 자동 확인");
  expect(option.textContent).toContain("카카오게임즈");
  expect(option.textContent).toContain("권장 설정");
  expect(option.getAttribute("aria-checked")).toBe("false");
  expect(host.querySelector('input[name="twitchRewardCheckMode"]')).toBeNull();
  expect(host.querySelector(".btn-next")?.textContent).toBe(
    "권장 설정으로 계속",
  );
  expect(setConfig).not.toHaveBeenCalled();
  await next();
  expect(setConfig.mock.calls).toEqual([["twitchRewardCheckEnabled", true]]);
  expect(host.querySelector(".final-step")).not.toBeNull();
  expect(host.querySelector(".step-indicator")).toBeNull();
});

it("edits the saved Drops schedule on GGG only after enabling checks and preserves it on errors", async () => {
  getConfig.mockImplementation(async (key) =>
    key === "twitchRewardCheckMode" ? "game-start" : false,
  );
  const flow = onboardingSteps.filter(({ id }) => id === "drops");
  await act(async () =>
    render(
      <OnboardingModal flow={flow} initialChannel="GGG" onFinish={finish} />,
    ),
  );
  const toggle = () =>
    act(async () =>
      host.querySelector<HTMLButtonElement>('[role="switch"]')!.click(),
    );
  await toggle();
  expect(checked("twitchRewardCheckMode")).toBe("game-start");
  setConfig.mockRejectedValueOnce(new Error("write"));
  await select("periodic");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(checked("twitchRewardCheckMode")).toBe("game-start");
  await select("periodic");
  expect(checked("twitchRewardCheckMode")).toBe("periodic");
  await toggle();
  expect(host.querySelector('input[name="twitchRewardCheckMode"]')).toBeNull();
  expect(setConfig.mock.calls).toEqual([
    ["twitchRewardCheckEnabled", true],
    ["twitchRewardCheckMode", "periodic"],
    ["twitchRewardCheckMode", "periodic"],
    ["twitchRewardCheckEnabled", false],
  ]);
});

it("offers auto-update, confirms after saving and finishes a short flow only on completion", async () => {
  expect(DEFAULT_CONFIG.launcherAutoUpdate).toBe(false);
  const updates = onboardingSteps.filter(
    ({ id }) => id === "updates" || id === "finish",
  );
  await act(async () =>
    render(<OnboardingModal flow={updates} onFinish={finish} />),
  );
  expect(host.querySelector('[role="switch"]')?.textContent).toContain(
    "권장 설정",
  );
  expect(host.querySelector(".btn-skip")?.textContent).toBe("건너뛰기");
  expect(setConfig).not.toHaveBeenCalled();
  setConfig.mockRejectedValueOnce(new Error("write"));
  await next();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.querySelector(".final-step")).toBeNull();
  await next();
  expect(setConfig).toHaveBeenLastCalledWith("launcherAutoUpdate", true);
  expect(host.textContent).toContain("런처 기본 설정을 마쳤습니다.");
  expect(host.querySelector(".step-indicator")).toBeNull();
  expect(host.querySelector(".onboarding-skip-all")).toBeNull();
  expect(host.querySelector(".onboarding-game-guide")).toBeNull();
  expect(host.querySelector(".btn-next")?.textContent).toBe("완료");
  expect(finish).not.toHaveBeenCalled();
  await next();
  expect(finish).toHaveBeenCalledExactlyOnceWith("complete");
});

it("preserves the regular close behavior on keep and retries only failed recommendations", async () => {
  const config: Record<string, unknown> = {
    ...DEFAULT_CONFIG,
    quitOnGameStart: true,
    closeAction: "close",
  };
  getConfig.mockImplementation(async (key) => config[key]);
  setConfig.mockImplementation(async (key, value) => {
    config[key] = value;
  });
  await act(async () =>
    render(<OnboardingModal flow={newGuides} onFinish={finish} />),
  );
  await next();
  await next();
  await select("keep");
  expect(setConfig.mock.calls).toEqual([["quitOnGameStart", false]]);
  expect(config.closeAction).toBe("close");
  setConfig
    .mockImplementationOnce(async (key, value) => {
      config[key] = value;
    })
    .mockRejectedValueOnce(new Error("fail"));
  await next();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).toContain("런처 실행 설정");
  await next();
  expect(setConfig.mock.calls.slice(3)).toEqual([
    ["startMinimized", true],
    ["closeAction", "minimize"],
    ["quitOnGameStart", true],
  ]);
  await skip();
  expect(config.launcherAutoUpdate).toBe(false);
  await skip();
  expect(config.twitchRewardCheckEnabled).toBe(false);
  expect(host.querySelector(".final-step")).not.toBeNull();
});

it("opens game settings only after completing the guide successfully", async () => {
  const openGame = vi.fn();
  await act(async () =>
    render(
      <OnboardingModal
        flow={[]}
        onFinish={finish}
        onOpenGameSettings={openGame}
      />,
    ),
  );
  const shortcut = host.querySelector<HTMLButtonElement>(
    ".automation-guide-box button",
  )!;
  expect(shortcut.textContent).toContain("설정 바로가기");
  finish.mockRejectedValueOnce(new Error("write"));
  await act(async () => shortcut.click());
  expect(openGame).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => shortcut.click());
  expect(finish).toHaveBeenLastCalledWith("complete");
  expect(openGame).toHaveBeenCalledOnce();
});

it("does not open an empty guide when only the starter is unseen on GGG", () => {
  const seen = guideVersionsFor("complete", null);
  delete seen.starter;
  expect(
    getOnboardingFlow({ serviceChannel: "GGG", onboardingGuideVersions: seen }),
  ).toBeNull();
});
