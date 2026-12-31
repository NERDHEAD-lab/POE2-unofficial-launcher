import { LAUNCHER_AUTO_UPDATE_DESCRIPTION } from "../../shared/config";
import {
  NEWS_INITIAL_COUNT,
  NEWS_LOAD_MORE_COUNT,
  NEWS_MAX_BATCH_COUNT,
  normalizeNewsCount,
} from "../../shared/news-config";
import { NEWS_KEYWORD_CONFIG_KEY } from "../../shared/news-keywords";
import {
  type AccountUpdateData,
  BackupMetadata,
  AppConfig,
  ThemeDefinition,
} from "../../shared/types";
import imgUacTooltip from "../assets/settings/uac-tooltip.png";
import { GameVisibilitySettings } from "../components/settings/GameVisibilitySettings";
import { NewsKeywordSettings } from "../components/settings/NewsKeywordSettings";
import { logger } from "../utils/logger";
import {
  GAME_TOOLS,
  ONBOARDING_REPLAY_ID,
  QUICK_TOOL_EDITOR_ID,
} from "./game-tools";
import { launcherCacheButton } from "./launcher-cache";
import {
  SettingsCategory,
  SettingValue,
  DescriptionVariant,
  type SettingChangeContext,
} from "./types";

function showKakaoAccountStatus(
  control: Pick<
    SettingChangeContext,
    | "resetDescription"
    | "addDescription"
    | "setDisabled"
    | "setButtonText"
    | "setVariant"
  >,
  data: AccountUpdateData,
) {
  control.resetDescription();
  const pending =
    data.status === "logging-in" ||
    data.status === "logging-out" ||
    data.status === "checking";
  control.setDisabled(pending);
  if (pending) {
    control.setVariant("default");
    if (data.status === "logging-out") {
      control.setButtonText("로그아웃 중...");
      return;
    }
    const login = data.status === "logging-in";
    control.setButtonText(login ? "진행 중..." : "확인 중...");
    control.addDescription(
      login
        ? "카카오 로그인 창에서 계속해 주세요."
        : "접속 계정을 확인하고 있습니다.",
    );
  } else if (data.id) {
    control.addDescription(`접속 계정: ${data.id}`);
    control.setButtonText("로그아웃");
    control.setVariant("danger");
  } else {
    control.addDescription(
      data.loginRequired
        ? "계정 확인을 위해 로그인해 주세요."
        : "계정을 확인하지 못했습니다.",
      "warning",
    );
    control.setButtonText(data.loginRequired ? "로그인" : "다시 확인");
    control.setVariant("primary");
  }
}

// Helper for Process Watch Mode Description (Warnings Only)
const updateProcessWatchModeDescription = async (
  mode: string,
  addDescription: (text: string, variant?: DescriptionVariant) => void,
  resetDescription: () => void,
) => {
  resetDescription();

  const isAlwaysOn = mode === "always-on";

  if (isAlwaysOn) {
    // Check for warnings
    const autoLaunch = await window.electronAPI?.getConfig("autoLaunch");
    const closeAction = await window.electronAPI?.getConfig("closeAction");

    const warnings: string[] = [];
    if (!autoLaunch)
      warnings.push("- 컴퓨터 시작 시 자동 실행이 꺼져 있습니다.");
    if (closeAction === "close")
      warnings.push(
        "- 닫기 설정이 '종료'로 되어 있습니다. (트레이 최소화 권장)",
      );

    if (warnings.length > 0) {
      addDescription(
        "[주의]\n" +
          warnings.join("\n") +
          "\n\n런처가 실행 중이지 않으면 감지가 불가능할 수 있습니다.",
        "warning",
      );
    }
  }
};

// Helper for Aggressive Mode Description
const updateAggressiveModeDescription = (
  aggressiveModeEnabled: boolean,
  uacBypassEnabled: boolean,
  addDescription: (text: string, variant?: DescriptionVariant) => void,
  resetDescription: () => void,
) => {
  resetDescription();
  if (aggressiveModeEnabled && !uacBypassEnabled) {
    addDescription(
      "[주의] 카카오게임즈 스타터 UAC 우회가 꺼져있을 경우, 강제 종료 시 관리자 권한 요청(UAC)이 발생할 수 있습니다.",
      "warning",
    );
  }
};

// --- Theme Settings Helpers ---

const formatThemeDate = (dateStr?: string, isLocal?: boolean) => {
  if (!dateStr) return "";
  const d = new Date(dateStr.replace(" ", "T") + (isLocal ? "" : "Z"));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
};

const formatFullDate = (timestamp?: number) => {
  if (!timestamp) return "기록 없음";
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
};

const updateThemeSyncDescription = async (
  addDescription: (text: string, variant?: DescriptionVariant) => void,
  resetDescription: () => void,
) => {
  if (!window.electronAPI) return;
  const config = (await window.electronAPI.getConfig(
    "remoteThemeSettings",
  )) as AppConfig["remoteThemeSettings"];
  resetDescription();
  addDescription(
    "서버에서 최신 테마 리소스 정보를 즉시 가져옵니다. (4시간마다 자동 체크)",
  );
  addDescription(`마지막 확인: ${formatFullDate(config?.lastSync)}`, "info");
};

const handleThemeInit = async (
  game: "POE1" | "POE2",
  setValue: (v: SettingValue) => void,
  setOptions: (options: { label: string; value: string }[]) => void,
) => {
  const config = (await window.electronAPI?.getConfig(
    "remoteThemeSettings",
  )) as AppConfig["remoteThemeSettings"];
  const current = config?.selectedThemes?.[game] || "auto";
  setValue(current);

  const themes = await window.electronAPI?.getThemes();
  const gameThemes = game === "POE1" ? themes?.poe1 : themes?.poe2;

  if (gameThemes) {
    const now = new Date();
    const dynamicOptions = [
      { label: "자동 (기간 한정 반영)", value: "auto" },
      ...gameThemes
        .filter((t: ThemeDefinition) => {
          if (!t.startDate) return true;
          const isLocal = !!t.isLocalTime;
          return (
            new Date(t.startDate.replace(" ", "T") + (isLocal ? "" : "Z")) <=
            now
          );
        })
        .map((t: ThemeDefinition) => {
          const isLocal = !!t.isLocalTime;
          const start = formatThemeDate(t.startDate, isLocal);
          const end = formatThemeDate(t.endDate, isLocal);
          const period = start ? ` - ${start} ~ ${end}` : "";
          return {
            label: `${t.name} ( ${t.id} )${period}`,
            value: t.id,
          };
        }),
    ];
    setOptions(dynamicOptions);
  }
};

const handleThemeChange = async (
  game: "POE1" | "POE2",
  val: SettingValue,
  showToast: (msg: string) => void,
) => {
  const config = (await window.electronAPI?.getConfig(
    "remoteThemeSettings",
  )) as AppConfig["remoteThemeSettings"];
  const newConfig: AppConfig["remoteThemeSettings"] = {
    ...(config || {
      autoApply: true,
      selectedThemes: { POE1: "auto", POE2: "auto" },
    }),
    selectedThemes: {
      ...(config?.selectedThemes || { POE1: "auto", POE2: "auto" }),
      [game]: val as string,
    },
  };
  await window.electronAPI?.setConfig("remoteThemeSettings", newConfig);
  showToast(
    `[${game === "POE1" ? "PoE 1" : "PoE 2"} 테마] ${
      val === "auto" ? "자동" : val
    } 적용`,
  );
};

const initBackupButton = async (
  {
    setValue: _setValue,
    addDescription,
    resetDescription,
    setDisabled: _setDisabled,
    setVisible,
  }: {
    setValue: (v: SettingValue) => void;
    addDescription: (text: string, variant?: DescriptionVariant) => void;
    resetDescription: () => void;
    setDisabled: (v: boolean) => void;
    setVisible: (v: boolean) => void;
  },
  service: "Kakao Games" | "GGG",
  game: "POE1" | "POE2",
) => {
  if (!window.electronAPI?.checkBackupAvailability) {
    setVisible(false);
    return;
  }

  const result = await window.electronAPI.checkBackupAvailability(
    service,
    game,
  );

  if (!result) {
    setVisible(false);
    return;
  }

  setVisible(true);

  if (typeof result === "object" && "timestamp" in result) {
    const meta = result as BackupMetadata;
    const dateStr = new Date(meta.timestamp).toLocaleString();
    let desc = "기존에 백업된 데이터로 게임을 복구합니다.";
    if (meta.version) desc += `\n- 버전: ${meta.version}`;
    desc += `\n- 백업 일시: ${dateStr}`;
    if (Array.isArray(meta.files)) desc += `\n- 파일: ${meta.files.length}개`;

    resetDescription();
    addDescription(desc);
  }
};

const initDevOption =
  (key: string) =>
  async ({
    setValue,
    setDisabled,
    addDescription,
    resetDescription: _resetDescription,
    setVisible: _setVisible,
  }: {
    setValue: (v: SettingValue) => void;
    addDescription: (text: string, variant?: DescriptionVariant) => void;
    resetDescription: () => void;
    setDisabled: (v: boolean) => void;
    setVisible: (v: boolean) => void;
  }) => {
    // 1. Force retrieval of raw value (ignore dependencies like dev_mode)
    if (window.electronAPI?.getConfig) {
      const rawValue = await window.electronAPI.getConfig(key, true);
      if (typeof rawValue === "boolean") {
        setValue(rawValue);
      }
    }

    // 2. Forced Setting Check (dev:test mode)
    if (window.electronAPI?.isConfigForced) {
      const isForced = await window.electronAPI.isConfigForced(key);
      if (isForced) {
        setValue(true);
        setDisabled(true);
        if (key === "dev_mode") {
          addDescription(
            "개발자 테스트 모드로 인해 이 설정은 강제 활성화되었습니다.",
            "info",
          );
        }
      }
    }
  };

export const SETTINGS_CONFIG: SettingsCategory[] = [
  {
    id: "general",
    label: "일반",
    icon: "settings",
    sections: [
      {
        id: "gen_launcher",
        title: "런쳐 설정",
        items: [
          {
            id: "autoLaunch",
            type: "check",
            label: "컴퓨터 시작 시 자동 실행",
            description: "컴퓨터 시작 시 게임 런처를 자동으로 실행합니다.",
            icon: "power_settings_new",

            onChangeListener: (val, { showToast }) => {
              showToast(
                `[컴퓨터 시작 시 자동 실행] ${val ? "ON (켜짐)" : "OFF (꺼짐)"}`,
              );
            },
          },
          {
            id: "launcherAutoUpdate",
            type: "check",
            label: "런처 자동 업데이트",
            description: LAUNCHER_AUTO_UPDATE_DESCRIPTION,
            icon: "download",
          },
          {
            id: "quitOnGameStart",
            type: "check",
            label: "게임 실행 시 런처 닫기",
            description:
              "게임 실행 시 런처를 자동으로 닫습니다. (닫기 설정을 따름)",
            icon: "exit_to_app",
          },
          {
            id: "startMinimized",
            type: "check",
            label: "트레이로 최소화하여 실행",
            description:
              "자동 실행 시 창을 띄우지 않고 트레이 아이콘으로 시작합니다.",
            dependsOn: "autoLaunch",
            icon: "visibility_off",
          },
          {
            id: "closeAction",
            type: "radio",
            label: "닫기 설정",
            options: [
              { label: "트레이로 최소화", value: "minimize" },
              { label: "게임 런처 닫기", value: "close" },
            ],
            icon: "close", // Will be hidden by CSS but good for metadata
            onChangeListener: (val, { showToast }) => {
              showToast(
                `[닫기 설정] ${
                  val === "minimize" ? "트레이로 최소화" : "게임 런처 닫기"
                }`,
              );
            },
          },
        ],
      },
      {
        id: "gen_locale",
        title: "언어 설정",
        items: [
          {
            id: "language",
            type: "select",
            label: "런처 언어",
            description: "런처 언어를 변경합니다. (추후 지원 예정)",
            defaultValue: "ko",
            options: [
              { label: "한국어 (Korean)", value: "ko" },
              // { label: "English", value: "en" },
            ],
            icon: "translate",
            onChangeListener: (val, { showToast }) => {
              showToast(
                `[런처 언어] ${val === "ko" ? "한국어 (Korean)" : "English"}`,
              );
            },
          },
        ],
      },
    ],
  },
  {
    id: "Display",
    label: "화면",
    icon: "monitor",
    sections: [
      {
        id: "resolution",
        title: "해상도 및 창 크기",
        items: [
          {
            id: "autoResolution",
            type: "switch",
            label: "해상도 자동 조정 (권장)",
            description:
              "1440×960 또는 1080×720으로 맞추고, 더 작은 화면에서는 창을 최대화합니다.",
            onChangeListener: (val, { showToast }) => {
              if (val === false) {
                showToast("현재 해상도가 수동 설정으로 유지됩니다.", "success");
              } else {
                showToast(
                  "모니터 환경에 맞춰 최적의 해상도가 자동으로 적용됩니다.",
                );
              }
            },
          },
          {
            id: "resolutionMode",
            type: "select",
            label: "수동 해상도 선택",
            description: "원하는 창 크기 또는 모드를 선택합니다.",
            dependsOn: { key: "autoResolution", value: false },
            options: [
              { label: "창모드 (1440x960) - 기본", value: "1440x960" },
              {
                label: "창모드 (1080x720) - 소형 (노트북 등)",
                value: "1080x720",
              },
              { label: "전체창 (3:2 비율 고정)", value: "fullscreen" },
            ],
            onChangeListener: async (val, { showToast, showConfirm }) => {
              const labelMap: Record<string, string> = {
                "1440x960": "창모드 (1440x960)",
                "1080x720": "창모드 (1080x720)",
                fullscreen: "전체창 (3:2 비율)",
              };

              // 1. Show Toast for immediate feedback
              showToast(`[해상도 변경] ${labelMap[val as string] || val}`);

              // 2. Safe Revert Logic (Timer)
              return new Promise<boolean>((resolve) => {
                showConfirm({
                  title: "해상도 변경 확인",
                  message:
                    "변경된 해상도를 유지하시겠습니까?\n(10초 내에 확인하지 않으면 이전 설정으로 복구됩니다.)",
                  confirmText: "유지",
                  cancelText: "복구",
                  variant: "primary",
                  timeoutSeconds: 10,
                  onConfirm: () => {
                    showToast("해상도 설정이 저장되었습니다.", "success");
                    resolve(true);
                  },
                  onCancel: () => {
                    showToast("이전 해상도로 복구되었습니다.", "warning");
                    resolve(false); // Triggers auto-revert in SettingsContent
                  },
                });
              });
            },
          },
        ],
      },
      {
        id: "graphics",
        title: "그래픽",
        items: [
          {
            id: "hardwareAcceleration",
            type: "switch",
            label: "하드웨어 가속 사용",
            description: "런처 화면이 깜빡이거나 잔상이 남으면 꺼 보세요.",
            requiresRestart: true,
          },
        ],
      },
      {
        id: "game_visibility",
        title: "게임 선택",
        items: [],
        extra: {
          id: "visibleGames",
          label: "메인에 표시할 게임",
          icon: "sports_esports",
          component: GameVisibilitySettings,
        },
      },
      {
        id: "quick_tools",
        title: "빠른 도구",
        items: [
          {
            id: QUICK_TOOL_EDITOR_ID,
            type: "button",
            label: "빠른 도구 목록 편집",
            description:
              "메인 화면에 표시할 도구와 웹 바로가기를 추가하고 순서를 바꿉니다.",
            buttonText: "목록 편집",
            icon: "edit_note",
            variant: "primary",
            defaultValue: false,
            actionId: QUICK_TOOL_EDITOR_ID,
          },
        ],
      },
      {
        id: "news_boards",
        title: "게시판",
        extra: {
          id: NEWS_KEYWORD_CONFIG_KEY,
          label: "관심 키워드",
          icon: "star",
          component: NewsKeywordSettings,
        },
        items: [
          {
            id: "newsInitialCount",
            type: "number",
            label: "최초 표시 수",
            description: "게시판을 열 때 표시할 일반 게시글 수입니다.",
            min: 1,
            max: NEWS_MAX_BATCH_COUNT,
            step: 1,
            suffix: "개",
            onInit: async ({ setValue }) =>
              setValue(
                normalizeNewsCount(
                  await window.electronAPI.getConfig("newsInitialCount"),
                  NEWS_INITIAL_COUNT,
                ),
              ),
          },
          {
            id: "newsLoadMoreCount",
            type: "number",
            label: "추가 표시 수",
            description:
              "목록 끝까지 스크롤할 때 한 번에 추가할 게시글 수입니다.",
            min: 1,
            max: NEWS_MAX_BATCH_COUNT,
            step: 1,
            suffix: "개",
            onInit: async ({ setValue }) =>
              setValue(
                normalizeNewsCount(
                  await window.electronAPI.getConfig("newsLoadMoreCount"),
                  NEWS_LOAD_MORE_COUNT,
                ),
              ),
          },
          {
            id: "newsOpenMode",
            type: "select",
            label: "게시글 열기 방식",
            options: [
              { label: "목록에서 펼치기", value: "inline" },
              { label: "별도 창에서 열기", value: "modal" },
            ],
          },
        ],
      },
      {
        id: "disp_theme",
        title: "테마",
        items: [
          {
            id: "theme_mode_poe1",
            type: "select",
            // Value is stored in remoteThemeSettings.selectedThemes, not in a
            // top-level config key. defaultValue marks this as not store-backed
            // for the integrity test.
            defaultValue: "auto",
            label: "Path of Exile 1 테마",
            description:
              "런처에서 Path of Exile 1 선택 시 적용될 테마를 설정합니다.",
            icon: "palette",
            options: [],
            onInit: async ({ setValue, setOptions }) =>
              handleThemeInit("POE1", setValue, setOptions),
            onChangeListener: async (val, { showToast }) =>
              handleThemeChange("POE1", val, showToast),
            refreshOn: ["remoteThemeSettings"],
          },
          {
            id: "theme_mode_poe2",
            type: "select",
            defaultValue: "auto",
            label: "Path of Exile 2 테마",
            description:
              "런처에서 Path of Exile 2 선택 시 적용될 테마를 설정합니다.",
            icon: "palette",
            options: [],
            onInit: async ({ setValue, setOptions }) =>
              handleThemeInit("POE2", setValue, setOptions),
            onChangeListener: async (val, { showToast }) =>
              handleThemeChange("POE2", val, showToast),
            refreshOn: ["remoteThemeSettings"],
          },
          {
            id: "theme_sync_trigger",
            type: "button",
            label: "테마 리소스 갱신",
            buttonText: "업데이트 확인",
            icon: "sync",
            onInit: async ({ addDescription, resetDescription }) => {
              await updateThemeSyncDescription(
                addDescription,
                resetDescription,
              );
            },
            onClickListener: async ({
              showToast,
              setDisabled,
              setButtonText,
              addDescription,
              resetDescription,
            }) => {
              if (!window.electronAPI) return;
              try {
                setDisabled(true);
                setButtonText("갱신 중...");
                const isUpdated = await window.electronAPI.syncThemesForce();
                if (isUpdated) {
                  showToast("테마 리소스 정보가 갱신되었습니다.", "success");
                } else {
                  showToast("이미 최신 상태이거나 변경 사항이 없습니다.");
                }
                // Always update timestamp after sync attempt
                await updateThemeSyncDescription(
                  addDescription,
                  resetDescription,
                );
              } catch (error) {
                showToast(`갱신 중 오류가 발생했습니다: ${error}`, "error");
              } finally {
                setDisabled(false);
                setButtonText("업데이트 확인");
              }
            },
          },
        ],
      },
    ],
  },
  {
    id: "performance",
    label: "성능",
    icon: "speed",
    sections: [
      {
        id: "perf_process",
        title: "프로세스 관리",
        items: [
          {
            id: "processWatchMode", // Match config name (but manual sync via defaultValue)
            type: "radio",
            label: "패치 오류 감지 모드",
            description: "",
            defaultValue: "resource-saving", // Prevents auto-sync to store
            options: [
              {
                label: "런처를 통한 실행만 감지",
                value: "resource-saving",
                description:
                  "런처의 [게임 시작] 버튼으로 실행할 때만 패치 오류를 검사합니다.",
              },
              {
                label: "항상 감지 (모든 경로)",
                value: "always-on",
                description:
                  "런처가 켜져 있다면, 홈페이지(카카오게임즈) 혹은 바로가기 실행(GGG) 시에도 즉시 오류를 감지합니다.",
              },
            ],
            icon: "monitor_heart",
            onInit: async ({
              setValue,
              addDescription,
              setLabel,
              resetDescription,
            }) => {
              // Manual Sync: Read from actual config
              const mode = (await window.electronAPI?.getConfig(
                "processWatchMode",
              )) as string;

              // Default to resource-saving if undefined/null
              const currentMode =
                mode === "always-on" ? "always-on" : "resource-saving";
              setValue(currentMode);

              // Clear default static label - Radio has its own labels
              setLabel("패치 오류 감지 모드");

              // Update Description using Helper
              await updateProcessWatchModeDescription(
                currentMode,
                addDescription,
                resetDescription,
              );
            },
            onChangeListener: async (
              val,
              { addDescription, resetDescription, showToast },
            ) => {
              // Manual Sync: Write to actual config
              // val is already string "resource-saving" | "always-on" due to Radio type
              const newMode = val as string;
              await window.electronAPI?.setConfig("processWatchMode", newMode);

              const isAlwaysOn = newMode === "always-on";

              showToast(
                `[패치 오류 감지] ${isAlwaysOn ? "항상 감지 (모든 경로)" : "런처를 통한 실행만 감지"}`,
              );

              // Update Description using Helper
              await updateProcessWatchModeDescription(
                newMode,
                addDescription,
                resetDescription,
              );
            },
          },
        ],
      },
    ],
  },
  {
    id: "account",
    label: "계정",
    icon: "manage_accounts",
    sections: [
      {
        id: "acc_kakao",
        title: "Kakao 계정 연동",
        items: [
          {
            id: "kakaoAccountId",
            type: "button",
            label: "카카오 계정",
            buttonText: "확인 중...",
            disabled: true,
            busyWhenDisabled: true,
            variant: "default",
            icon: "manage_accounts",
            onInit: (control) => {
              if (!window.electronAPI) return;
              showKakaoAccountStatus(control, { status: "checking" });
              const cleanup = window.electronAPI.onAccountUpdate((data) =>
                showKakaoAccountStatus(control, data),
              );
              window.electronAPI.triggerAccountValidation("Kakao Games");
              return cleanup;
            },
            onClickListener: async (control) => {
              if (!window.electronAPI) return;
              const { getButtonText, showConfirm, showToast } = control;
              const mode = getButtonText();

              if (mode === "로그인") {
                showKakaoAccountStatus(control, { status: "logging-in" });
                window.electronAPI.showLoginWindow("Kakao Games");
              } else if (mode === "다시 확인") {
                showKakaoAccountStatus(control, { status: "checking" });
                window.electronAPI.triggerAccountValidation("Kakao Games");
              } else if (mode === "로그아웃") {
                return new Promise<void>((resolve) => {
                  showConfirm({
                    title: "로그아웃 확인",
                    message:
                      "카카오게임즈에서 로그아웃할까요? 이 PC에 저장된 로그인 정보는 유지됩니다.",
                    confirmText: "로그아웃",
                    variant: "danger",
                    onConfirm: async () => {
                      try {
                        const success =
                          await window.electronAPI!.logoutSession();
                        showToast(
                          success
                            ? "로그아웃했습니다."
                            : "로그아웃을 확인하지 못했습니다.",
                        );
                      } catch {
                        showToast("로그아웃을 확인하지 못했습니다.");
                      } finally {
                        resolve();
                      }
                    },
                    onCancel: () => {
                      resolve();
                    },
                  });
                });
              }
            },
          },
          {
            id: "askToSaveKakaoLogin",
            type: "check",
            label: "로그인 정보 저장 여부 묻기",
            icon: "password",
          },
          {
            id: "delete_kakao_login_credentials",
            type: "button",
            label: "저장된 카카오 로그인 정보",
            buttonText: "삭제",
            variant: "danger",
            defaultValue: false,
            onClickListener: async ({ showToast }) => {
              try {
                const deleted =
                  await window.electronAPI.deleteKakaoLoginCredentials();
                showToast(
                  deleted
                    ? "저장된 카카오 로그인 정보를 삭제했습니다."
                    : "카카오 로그인 정보를 삭제하지 못했습니다.",
                );
              } catch {
                showToast("카카오 로그인 정보를 삭제하지 못했습니다.");
              }
            },
          },
        ],
      },
      {
        id: "acc_ggg",
        title: "GGG 계정 연동",
        items: [
          {
            id: "gggAccountId",
            type: "button",
            label: "GGG 계정",
            buttonText: "준비 중",
            variant: "default",
            disabled: true,
            description: "GGG(Global) 계정 연동 기능은 추후 지원 예정입니다.",
            icon: "public",
          },
        ],
      },
    ],
  },
  {
    id: "game",
    label: "게임",
    icon: "sports_esports",
    sections: [
      {
        id: "game_events",
        title: "게임 이벤트",
        items: [
          GAME_TOOLS.events,
          {
            id: "twitchRewardCheckEnabled",
            type: "switch",
            label: "트위치 드롭스 보상 자동 확인",
            description:
              "카카오게임즈에 로그인하면 트위치에서 받은 드롭스를 확인하고 새로 지급된 보상을 Windows 알림으로 알려줍니다.",
          },
          {
            id: "twitchRewardCheckMode",
            type: "radio",
            label: "보상 확인 시점",
            dependsOn: "twitchRewardCheckEnabled",
            options: [
              { label: "주기적으로 확인 (30분마다)", value: "periodic" },
              { label: "게임 실행 시 확인", value: "game-start" },
            ],
          },
        ],
      },
      {
        id: "patch_management",
        title: "패치 관리",
        items: [GAME_TOOLS.reservation],
      },
      {
        id: "install_path",
        title: "설치 경로",
        items: [
          {
            id: "openGamePathDiagnosticBtn",
            type: "button",
            defaultValue: false,
            label: "게임 경로 진단",
            buttonText: "열기",
            variant: "primary",
            description:
              "서비스와 게임별 설치 경로를 확인하거나 직접 지정합니다.",
            icon: "folder_open",
            onClickListener: () => {
              window.dispatchEvent(
                new CustomEvent("open-game-path-diagnostic-modal"),
              );
            },
          },
        ],
      },
      {
        id: "adv_process",
        title: "프로세스 관리",
        items: [
          {
            id: "skipDaumGameStarterUac",
            type: "check",
            label: "카카오게임즈 스타터 UAC 우회",
            description:
              "게임 실행 시 카카오게임즈 스타터의 관리자 권한 확인 창을 생략합니다.",
            icon: "speed",
            infoImage: imgUacTooltip,
            // [Sync] Explicitly handle init/change as requested
            onInit: async ({ setValue }) => {
              if (window.electronAPI) {
                const result = await window.electronAPI.isUACBypassEnabled();
                setValue(result);
              } else {
                setValue(false);
              }
            },
            onChangeListener: async (val, { showToast }) => {
              if (window.electronAPI) {
                // Return Promise to trigger auto-disable in SettingsContent.tsx
                return (async () => {
                  try {
                    showToast(
                      `[UAC 우회] ${val ? "적용 중..." : "해제 중..."}`,
                    );
                    const result = val
                      ? await window.electronAPI!.enableUACBypass()
                      : await window.electronAPI!.disableUACBypass();

                    if (result) {
                      showToast(
                        `[UAC 우회] ${val ? "적용 완료" : "해제 완료"}`,
                        "success",
                      );
                      return true;
                    } else {
                      showToast(
                        `[UAC 우회] ${val ? "적용 실패" : "해제 실패"}`,
                        "error",
                      );
                      return false;
                    }
                  } catch (error) {
                    showToast(`[UAC 우회] 오류 발생: ${error}`, "error");
                    return false;
                  }
                })();
              }
            },
          },
          {
            id: "hideUacBypassSuggestion",
            type: "check",
            label: "이 설정을 알림으로 제안하지 않음",
            dependsOn: { key: "skipDaumGameStarterUac", value: false },
          },
        ],
      },
      {
        id: "custom_ui",
        title: "커스텀 환경 설정",
        items: [GAME_TOOLS.font],
      },
      {
        id: "adv_patch",
        title: "패치 복구 설정",
        items: [
          GAME_TOOLS.repair,
          {
            id: "autoFixPatchError",
            type: "check",
            label: "패치 오류 자동 수정 (Auto Fix)",
            description:
              "게임 실행 로그에서 패치 오류가 감지되면, 확인 창 없이 즉시 복구를 진행합니다.",
            icon: "autorenew",
          },
          {
            id: "aggressivePatchMode",
            type: "check",
            label: "한국인 모드",
            description:
              "단 한번이라도 다운로드에 실패하면 지체없이 강제 종료 후 복구합니다.",
            icon: "offline_bolt",
            dependsOn: "autoFixPatchError",
            refreshOn: ["skipDaumGameStarterUac"],
            onInit: async ({ addDescription, resetDescription }) => {
              if (window.electronAPI) {
                const aggressiveMode = await window.electronAPI.getConfig(
                  "aggressivePatchMode",
                );
                const uacBypassEnabled = await window.electronAPI.getConfig(
                  "skipDaumGameStarterUac",
                );

                updateAggressiveModeDescription(
                  !!aggressiveMode,
                  !!uacBypassEnabled,
                  addDescription,
                  resetDescription,
                );
              } else {
                updateAggressiveModeDescription(
                  false,
                  false, // Both default to false
                  addDescription,
                  resetDescription,
                );
              }
            },
            onChangeListener: async (
              val,
              { addDescription, resetDescription },
            ) => {
              if (window.electronAPI) {
                const uacBypassEnabled = await window.electronAPI.getConfig(
                  "skipDaumGameStarterUac",
                );
                updateAggressiveModeDescription(
                  val === true, // Current checkbox state
                  !!uacBypassEnabled,
                  addDescription,
                  resetDescription,
                );
              }
            },
          },
          {
            id: "autoGameStartAfterFix",
            type: "check",
            label: "패치 복구 후 게임 자동 시작",
            description:
              "패치 오류 자동 수정이 완료되면, 해당 서비스를 통해 게임을 자동으로 실행합니다.",
            icon: "play_circle",
            dependsOn: "autoFixPatchError",
          },
          {
            id: "backupPatchFiles",
            type: "check",
            label: "패치 파일 백업 (Backup)",
            description:
              "패치 파일 교체 시 원본 파일을 안전한 곳(.patch_backups)에 보관합니다.",
            icon: "save",
          },
          {
            id: "restore_kakao_poe1",
            type: "button",
            label: "카카오 POE1 복구",
            buttonText: "복구 실행",
            icon: "history",
            dependsOn: "backupPatchFiles",
            onInit: (context) =>
              initBackupButton(context, "Kakao Games", "POE1"),
            onClickListener: () => {
              window.electronAPI?.triggerRestoreBackup("Kakao Games", "POE1");
            },
          },
          {
            id: "restore_kakao_poe2",
            type: "button",
            label: "카카오 POE2 복구",
            buttonText: "복구 실행",
            icon: "history",
            dependsOn: "backupPatchFiles",
            onInit: (context) =>
              initBackupButton(context, "Kakao Games", "POE2"),
            onClickListener: () => {
              window.electronAPI?.triggerRestoreBackup("Kakao Games", "POE2");
            },
          },
          {
            id: "restore_ggg_poe1",
            type: "button",
            label: "GGG POE1 복구",
            buttonText: "복구 실행",
            icon: "history",
            dependsOn: "backupPatchFiles",
            onInit: (context) => initBackupButton(context, "GGG", "POE1"),
            onClickListener: () => {
              window.electronAPI?.triggerRestoreBackup("GGG", "POE1");
            },
          },
          {
            id: "restore_ggg_poe2",
            type: "button",
            label: "GGG POE2 복구",
            buttonText: "복구 실행",
            icon: "history",
            dependsOn: "backupPatchFiles",
            onInit: (context) => initBackupButton(context, "GGG", "POE2"),
            onClickListener: () => {
              window.electronAPI?.triggerRestoreBackup("GGG", "POE2");
            },
          },
        ],
      },
    ],
  },
  {
    id: "advanced",
    label: "고급 기능",
    icon: "terminal",
    sections: [
      {
        id: "launcher_management",
        title: "런처 관리",
        items: [
          launcherCacheButton,
          {
            id: ONBOARDING_REPLAY_ID,
            type: "button",
            label: "온보딩",
            description: "처음 실행할 때의 안내와 설정을 확인합니다.",
            icon: "menu_book",
            buttonText: "다시 보기",
            defaultValue: false,
            actionId: ONBOARDING_REPLAY_ID,
          },
        ],
      },
      {
        id: "adv_debug",
        title: "디버깅",
        items: [
          {
            id: "dev_mode",
            type: "check",
            label: "개발자 모드 활성화",
            icon: "bug_report",
            onInit: initDevOption("dev_mode"),
          },
          {
            id: "debug_console",
            type: "check",
            label: "디버그 콘솔 표시",
            icon: "terminal",
            dependsOn: "dev_mode",
            onInit: initDevOption("debug_console"),
          },
          {
            id: "show_inactive_windows",
            type: "check",
            label: "비활성 윈도우 표시",
            icon: "visibility",
            dependsOn: "dev_mode",
            onInit: initDevOption("show_inactive_windows"),
          },
          {
            id: "show_inactive_window_console",
            type: "check",
            label: "DevTools 표시 (Show DevTools)",
            icon: "javascript",
            dependsOn: "dev_mode",
            onInit: initDevOption("show_inactive_window_console"),
          },
        ],
      },
    ],
  },
  {
    id: "about",
    label: "정보",
    icon: "info",
    sections: [
      {
        id: "abt_info",
        title: "일반 정보",
        items: [
          {
            id: "version_info",
            type: "text",
            label: "현재 버전",
            value: `v${__APP_VERSION__} (${__APP_HASH__})`,
            icon: "tag",
          },
          {
            id: "license_open",
            type: "text",
            label: "오픈소스 라이선스",
            value:
              "GNU Affero General Public License v3.0 (AGPL-3.0)\n본 프로그램은 모든 사용자에게 소스 코드 열람, 수정 및 배포의 자유를 보장하는 강력한 카피레프트(Copyleft) 라이선스를 따릅니다. 수정된 버전을 배포하거나 활용할 경우, 동일한 조건으로 소스 코드를 공개해야 합니다.",
            isExpandable: true,
            externalLink: {
              label: "전체 라이선스 보기 (Full License)",
              url: "https://github.com/NERDHEAD-lab/POE2-unofficial-launcher/blob/master/LICENSE",
            },
            icon: "description",
          },
        ],
      },
      {
        id: "abt_paths",
        title: "경로 정보",
        items: [
          {
            id: "btn_open_install",
            type: "button",
            label: "런처 설치 경로",
            buttonText: "폴더 열기",
            icon: "folder_shared",
            onInit: async ({ addDescription, resetDescription }) => {
              if (window.electronAPI) {
                const exePath = await window.electronAPI.getPath("exe");
                const installDir = exePath.substring(
                  0,
                  Math.max(exePath.lastIndexOf("\\"), exePath.lastIndexOf("/")),
                );
                resetDescription();
                addDescription(installDir, "info");
              }
            },
            onClickListener: async () => {
              if (window.electronAPI) {
                const exePath = await window.electronAPI.getPath("exe");
                const installDir = exePath.substring(
                  0,
                  Math.max(exePath.lastIndexOf("\\"), exePath.lastIndexOf("/")),
                );
                await window.electronAPI.openPath(installDir);
              }
            },
          },
          {
            id: "btn_open_config",
            type: "button",
            label: "설정 파일 경로",
            buttonText: "폴더 열기",
            icon: "settings_system_daydream",
            onInit: async ({ addDescription, resetDescription }) => {
              if (window.electronAPI) {
                const userDataPath =
                  await window.electronAPI.getPath("userData");
                resetDescription();
                addDescription(userDataPath, "info");
              }
            },
            onClickListener: async () => {
              if (window.electronAPI) {
                const userDataPath =
                  await window.electronAPI.getPath("userData");
                await window.electronAPI.openPath(userDataPath);
              }
            },
          },
          {
            id: "btn_open_logs",
            type: "button",
            label: "로그 폴더 경로",
            buttonText: "폴더 열기",
            defaultValue: false,
            icon: "folder_shared",
            onInit: async ({ addDescription, resetDescription }) => {
              try {
                const logsPath = await window.electronAPI.getPath("logs");
                resetDescription();
                addDescription(logsPath, "info");
              } catch (error) {
                resetDescription();
                addDescription(
                  "로그 폴더 경로를 불러오지 못했습니다.",
                  "error",
                );
                logger.error(
                  "[Settings] Failed to load log directory path:",
                  error,
                );
              }
            },
            onClickListener: async () => {
              const logsPath = await window.electronAPI.getPath("logs");
              await window.electronAPI.openPath(logsPath);
            },
          },
        ],
      },
    ],
  },
];
