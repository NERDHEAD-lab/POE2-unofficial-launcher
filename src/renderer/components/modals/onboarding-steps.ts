import { LAUNCHER_AUTO_UPDATE_DESCRIPTION } from "../../../shared/config";

import type { AppConfig } from "../../../shared/types";

export type SettingKey =
  | "skipDaumGameStarterUac"
  | "autoFixPatchError"
  | "aggressivePatchMode"
  | "autoGameStartAfterFix"
  | "autoLaunch"
  | "startMinimized"
  | "quitOnGameStart"
  | "launcherAutoUpdate"
  | "twitchRewardCheckEnabled"
  | "backupPatchFiles";

export type OptionKey = SettingKey | "closeAction" | "twitchRewardCheckMode";

interface OnboardingSetting {
  key: Exclude<SettingKey, "quitOnGameStart">;
  label: string;
  description: string;
  icon: string;
  dependsOn?: SettingKey;
}

interface OnboardingStep {
  id: string;
  version: number;
  title: string;
  icon: string;
  settings?: (
    | OnboardingSetting
    | { key: "closeAction" }
    | { key: "quitOnGameStart" }
    | { key: "twitchRewardCheckMode" }
  )[];
  /** Apply in order. Omitted options keep their current value. */
  recommended?: (SettingKey | "closeAction")[];
}

export const finishStep: OnboardingStep = {
  id: "finish",
  version: 1,
  title: "설정 완료",
  icon: "check_circle",
};

export const onboardingSteps: OnboardingStep[] = [
  { id: "intro", version: 1, title: "런처 시작 안내 및 고지", icon: "info" },
  { id: "channel", version: 1, title: "서비스 채널 선택", icon: "language" },
  {
    id: "games",
    version: 1,
    title: "메인에 표시할 게임",
    icon: "sports_esports",
  },
  {
    id: "starter",
    version: 2,
    title: "카카오게임즈 스타터 권한 설정",
    icon: "verified_user",
    recommended: ["skipDaumGameStarterUac"],
    settings: [
      {
        key: "skipDaumGameStarterUac",
        label: "카카오게임즈 스타터 UAC 우회",
        description: "게임 실행 시 관리자 권한 확인 창을 생략합니다.",
        icon: "security",
      },
    ],
  },
  {
    id: "patch",
    version: 2,
    title: "패치 복구 설정",
    icon: "build_circle",
    // Save backup first so a failed backup never enables automatic repair.
    recommended: [
      "backupPatchFiles",
      "autoFixPatchError",
      "autoGameStartAfterFix",
    ],
    settings: [
      {
        key: "autoFixPatchError",
        label: "패치 오류 자동 수정",
        description: "패치 오류가 감지되면 확인 창 없이 복구합니다.",
        icon: "autorenew",
      },
      {
        key: "aggressivePatchMode",
        label: "한국인 모드",
        description:
          "패치 다운로드가 한 번만 실패해도 게임을 강제 종료하고 복구합니다.",
        icon: "offline_bolt",
        dependsOn: "autoFixPatchError",
      },
      {
        key: "autoGameStartAfterFix",
        label: "패치 복구 후 게임 자동 시작",
        description: "복구가 끝나면 게임을 자동으로 실행합니다.",
        icon: "play_circle",
        dependsOn: "autoFixPatchError",
      },
      {
        key: "backupPatchFiles",
        label: "패치 파일 백업",
        description: "패치 파일을 교체하기 전에 원본을 백업합니다.",
        icon: "save",
      },
    ],
  },
  {
    id: "launch",
    version: 1,
    title: "런처 실행 설정",
    icon: "power_settings_new",
    recommended: [
      "autoLaunch",
      "startMinimized",
      "closeAction",
      "quitOnGameStart",
    ],
    settings: [
      {
        key: "autoLaunch",
        label: "Windows 시작 시 자동 실행",
        description: "Windows에 로그인하면 런처를 자동으로 실행합니다.",
        icon: "desktop_windows",
      },
      {
        key: "startMinimized",
        label: "트레이에서 시작",
        description: "자동 실행할 때 창을 띄우지 않고 트레이에 표시합니다.",
        icon: "bottom_panel_open",
        dependsOn: "autoLaunch",
      },
      { key: "closeAction" },
      { key: "quitOnGameStart" },
    ],
  },
  {
    id: "updates",
    version: 1,
    title: "런처 업데이트 설정",
    icon: "system_update_alt",
    recommended: ["launcherAutoUpdate"],
    settings: [
      {
        key: "launcherAutoUpdate",
        label: "런처 자동 업데이트",
        description: LAUNCHER_AUTO_UPDATE_DESCRIPTION,
        icon: "download",
      },
    ],
  },
  {
    id: "drops",
    version: 1,
    title: "보상 알림 설정",
    icon: "notifications_active",
    recommended: ["twitchRewardCheckEnabled"],
    settings: [
      {
        key: "twitchRewardCheckEnabled",
        label: "트위치 드롭스 보상 자동 확인",
        description:
          "카카오게임즈 로그인 후 새 보상이 지급되면 Windows 알림을 보냅니다.",
        icon: "redeem",
      },
      { key: "twitchRewardCheckMode" },
    ],
  },
  finishStep,
];

// Frozen snapshot of the original guide. New steps must not be added here.
const legacyVersions = { intro: 1, starter: 1, patch: 1, finish: 1 };
type Progress = Pick<AppConfig, "showOnboarding" | "onboardingGuideVersions"> &
  Partial<Pick<AppConfig, "serviceChannel">>;
export type OnboardingFlow = "choose" | OnboardingStep[];
export type GuideChoice = "all" | "new" | "complete";

function unseenGuides(seen: Record<string, number>) {
  // A revision of a previously seen guide is not a new guide.
  return onboardingSteps.filter(
    ({ id }) => !Number.isSafeInteger(seen[id]) || seen[id] < 1,
  );
}

export function hasNewGuidesSinceLegacy() {
  return unseenGuides(legacyVersions).length > 0;
}

export function getOnboardingFlow(config: Progress): OnboardingFlow | null {
  const seen = config.onboardingGuideVersions;
  if (seen == null) {
    return config.showOnboarding === false ? "choose" : onboardingSteps;
  }
  const pending = unseenGuides(seen);
  if (
    config.serviceChannel === "GGG" &&
    pending.every(({ id }) => id === "starter")
  )
    return null;
  return pending.length ? pending : null;
}

export function guideVersionsFor(
  choice: GuideChoice,
  seen: Progress["onboardingGuideVersions"],
) {
  if (choice === "all") return {};
  if (choice === "new") return { ...legacyVersions };
  const updated = { ...seen };
  for (const { id, version } of onboardingSteps) {
    if (!Number.isSafeInteger(updated[id]) || updated[id] < version)
      updated[id] = version;
  }
  return updated;
}

export type OnboardingValues = Partial<Record<SettingKey, boolean | null>> & {
  closeAction?: AppConfig["closeAction"] | null;
  twitchRewardCheckMode?: AppConfig["twitchRewardCheckMode"] | null;
};

export async function readOption(key: OptionKey) {
  const value =
    key === "skipDaumGameStarterUac"
      ? await window.electronAPI.isUACBypassEnabled()
      : await window.electronAPI.getConfig(key);
  if (key === "closeAction") {
    if (value === "close" || value === "minimize") return value;
    throw new Error("Invalid launcher close setting");
  }
  if (key === "twitchRewardCheckMode") {
    if (value === "periodic" || value === "game-start") return value;
    throw new Error("Invalid reward check mode");
  }
  if (typeof value !== "boolean") throw new Error("Invalid onboarding option");
  return value;
}

export async function saveOption(
  key: OptionKey,
  values: OnboardingValues,
  recommend: boolean,
) {
  const api = window.electronAPI;
  if (key === "closeAction") {
    const action =
      recommend || values.closeAction !== "minimize" ? "minimize" : "close";
    await api.setConfig(key, action);
    return action;
  }
  if (key === "twitchRewardCheckMode") {
    const mode = values[key] === "periodic" ? "game-start" : "periodic";
    await api.setConfig(key, mode);
    return mode;
  }
  const value = recommend || !values[key];
  if (key !== "skipDaumGameStarterUac") {
    await api.setConfig(key, value);
    return value;
  }

  const accepted = value
    ? await api.enableUACBypass()
    : await api.disableUACBypass();
  if (!accepted) throw new Error("Starter setting rejected");

  // The existing handler acknowledges the preference before Windows applies it.
  for (const delay of [0, 200, 400, 800, 1600]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if ((await readOption(key)) === value) return value;
  }
  throw new Error("Starter setting not confirmed");
}
