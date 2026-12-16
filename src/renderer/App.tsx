/* eslint-disable import-x/order */
import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";

import { CONFIG_KEYS } from "../shared/config";
import { NEWS_KEYWORD_CONFIG_KEY } from "../shared/news-keywords";
import {
  assessGameVersion,
  gameVersionKey,
  gameVersionContextKey,
  versionContextFromConfig,
} from "../shared/game-version";
import {
  AppConfig,
  GameVersionContext,
  RemoteWebRootPayload,
  RunStatus,
  NewsItem,
  NewsSource,
  NewsOpenMode,
  ChangelogItem,
  UpdateStatus,
  PatchProgress,
  KakaoMaintenanceInfo,
  KakaoGameStarterMigrationRequest,
  GameInstallPathConflictTarget,
  GameInstallPathDiagnostics,
  GameInstallPathRegistryTargetDeleteRequest,
  GameInstallPathSelectionBatchResult,
  GameInstallPathSelectionDescriptor,
  GameInstallPathSelectionResult,
  GameInstallPathTargetId,
  OperationalNotification,
  RenewedPatchReservation,
  RenewedPatchReservationInput,
} from "../shared/types";
import { DOWNLOAD_URLS, SUPPORT_URLS } from "../shared/urls";

import "./App.css";
import iconGithub from "./assets/icon-github.svg";
import bannerBottom from "./assets/layout/banner-bottom.png";
import bgPoe from "./assets/poe1/bg-keepers.png";
import bgPoe2 from "./assets/poe2/bg-forest.webp";
import GameBackground from "./components/GameBackground";
import GameSelector from "./components/GameSelector";
import GameStartButton from "./components/GameStartButton";
import ChangelogModal from "./components/modals/ChangelogModal";
import FontCatalogModal from "./components/modals/FontCatalogModal";
import GamePathDiagnosticModal from "./components/modals/GamePathDiagnosticModal";
import FontManagerModal from "./components/modals/FontManagerModal";
import FontMigrationModal from "./components/modals/FontMigrationModal";
import { ForcedRepairModal } from "./components/modals/ForcedRepairModal";
import KakaoMaintenanceModal from "./components/modals/KakaoMaintenanceModal";
import KakaoStarterMigrationModal from "./components/modals/KakaoStarterMigrationModal";
import KakaoStarterUacModal from "./components/modals/KakaoStarterUacModal";
import MigrationModal from "./components/modals/MigrationModal";
import NoticeModal from "./components/modals/NoticeModal";
import { OnboardingModal } from "./components/modals/OnboardingModal";
import { PatchFixModal } from "./components/modals/PatchFixModal";
import { PatchReservationModal } from "./components/modals/PatchReservationModal";
import EventNotificationModal from "./components/modals/EventNotificationModal";
import NewsDashboard from "./components/news/NewsDashboard";
import { BoardTooltip } from "./components/news/BoardTooltip";
import OfficialLinkButtons from "./components/OfficialLinkButtons";
import PromotionStatus from "./components/PromotionStatus";
import ServiceChannelSelector from "./components/ServiceChannelSelector";
import { QuickToolsModal } from "./components/modals/QuickToolsModal";
import { GameDisplayContext } from "./settings/game-display-context";
import { resolveQuickTools, mainQuickTools } from "./settings/quick-tools";
import { normalizeWebShortcuts } from "../shared/web-shortcuts";
import SettingsModal from "./components/settings/SettingsModal";
import {
  GAME_TOOLS,
  SettingActionsContext,
  QUICK_TOOL_EDITOR_ID,
  type GameToolSettingId,
  type SettingAction,
} from "./settings/game-tools";
import { useRepairTool } from "./settings/useRepairTool";
import SupportLinks from "./components/SupportLinks";
import TitleBar from "./components/TitleBar";
import UpdateModal from "./components/UpdateModal";
import { useGameState } from "./contexts/GameStateContext";
import { RemoteVersions, VersionService } from "./services/VersionService";
import {
  beginUpdateDownloadRequest,
  syncUpdateDownloadRequestLock,
} from "./utils/update-download-request";
import {
  getGameStartButtonLabel,
  shouldOpenGamePathDiagnostic,
} from "./utils/game-start-label";
import {
  applyGamePathSelectionBatchForContext,
  createGamePathModalOperationTracker,
  type GamePathModalOperation,
  type GamePathSelectionPresentationResult,
  updateGamePathModalForContext,
} from "./utils/game-path-modal-state";
import { createGamePathRegistryWarning } from "./utils/game-path-registry-warning";
import { useGameThemes } from "./hooks/useGameThemes";
import { useLauncherConfig } from "./hooks/useLauncherConfig";
import { logger } from "./utils/logger";
import { applyThemeColors, DEFAULT_THEME_COLORS } from "./utils/theme";

// Status Message Configuration Interface
interface StatusMessageConfig {
  message: string;
  timeout: number; // -1 for infinite (sticky), otherwise duration in ms
}

type KakaoMaintenanceModalInfo = KakaoMaintenanceInfo & {
  gameId: AppConfig["activeGame"];
  serviceId: "Kakao Games";
};

type GamePathModalMode = "conflict" | "missing" | "diagnostic";

type GamePathModalState = {
  generation: number;
  mode: GamePathModalMode;
  gameId: AppConfig["activeGame"];
  serviceId: AppConfig["serviceChannel"];
  diagnostics: GameInstallPathDiagnostics | null;
  busy: boolean;
  errorMessage?: string;
  highlightManual?: boolean;
  showRegistrySyncConfirm?: boolean;
  showRegistryRegisterConfirm?: boolean;
  selection?: GameInstallPathSelectionDescriptor;
  selectionApplyResult?: GamePathSelectionPresentationResult;
  registryDeleteTarget?: GameInstallPathRegistryTargetDeleteRequest;
  manualSaveToastId?: number;
  registrySaveToastId?: number;
};

type GamePathSource = "config" | "registry";

const getRegistryConflictTarget = (
  diagnostics: GameInstallPathDiagnostics,
): GameInstallPathConflictTarget | null => {
  const registryTarget = diagnostics.registry.candidates.find(
    (candidate) => candidate.isActive && candidate.path,
  );
  if (!registryTarget?.path || !diagnostics.config.path) return null;

  return {
    targetId: registryTarget.targetId,
    expectedPath: registryTarget.path,
    expectedConfigPath: diagnostics.config.path,
  };
};

// Status Message Mapping (Configuration)
const STATUS_MESSAGES: Record<RunStatus, StatusMessageConfig> = {
  idle: { message: "", timeout: 0 }, // [Updated] Clean idle state
  uninstalled: { message: "설치된 게임을 찾을 수 없습니다.", timeout: -1 }, // Sticky
  install_check_blocked: {
    message: "설치 경로 확인이 차단되었습니다.",
    timeout: -1,
  },
  preparing: { message: "실행 절차 준비 중...", timeout: 3000 },
  processing: { message: "실행 절차 진행 중...", timeout: 3000 },
  authenticating: { message: "지정 PC 확인 중...", timeout: -1 },
  ready: { message: "게임 실행 준비 완료! 잠시 후 실행됩니다.", timeout: 3000 },
  running: { message: "게임 실행 중", timeout: -1 }, // Sticky
  stopping: { message: "게임이 종료되었습니다.", timeout: 0 }, // Shown during transition
  error: { message: "실행 오류 발생", timeout: 3000 },
};

const formatNewsRefreshTime = (lastUpdatedAt: number | null) => {
  if (!lastUpdatedAt) {
    return "마지막 확인: 아직 확인 전";
  }

  const time = new Date(lastUpdatedAt).toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return `마지막 확인: ${time}`;
};

const formatUnknownError = (error: unknown) => {
  return error instanceof Error ? error.message : String(error);
};

const getGamePathSaveErrorMessage = (
  verification: string,
  fallback?: string,
) => {
  if (verification === "missing") {
    return fallback || "선택한 폴더에서 게임 실행 파일을 찾을 수 없습니다.";
  }

  if (verification === "unknown") {
    return "선택한 폴더의 실행 파일을 확인할 수 없습니다.";
  }

  return fallback || "게임 경로를 저장하지 못했습니다.";
};

const getGamePathSelectionErrorMessage = (
  result: Exclude<GameInstallPathSelectionResult, { ok: true }>,
) => {
  if (result.status === "canceled") return undefined;
  if (result.status === "unavailable") {
    return "경로 선택 세션을 만들 수 없습니다. 잠시 후 다시 시도해 주세요.";
  }
  return getGamePathSaveErrorMessage(result.verification);
};

const getGamePathBatchErrorMessage = (
  result: GameInstallPathSelectionBatchResult,
) => {
  if (result.results.length > 0) return undefined;
  if (!("failureCode" in result)) return undefined;
  if (result.failureCode === "selection-busy") {
    return "선택한 경로를 이미 적용 중입니다.";
  }
  if (
    result.failureCode === "selection-not-found" ||
    result.failureCode === "selection-expired" ||
    result.failureCode === "selection-invalidated"
  ) {
    return "경로 선택이 만료되었습니다. 폴더를 다시 선택해 주세요.";
  }
  return "선택한 저장 위치에 경로를 적용하지 못했습니다.";
};

const NEWS_OPEN_MODE_OPTIONS: Array<{
  mode: NewsOpenMode;
  icon: string;
  label: string;
  description: string;
}> = [
  {
    mode: "inline",
    icon: "view_agenda",
    label: "목록에서 펼치기",
    description: "선택한 글의 본문을 제목 아래에 펼칩니다.",
  },
  {
    mode: "modal",
    icon: "open_in_full",
    label: "팝업으로 열기",
    description: "선택한 글의 본문을 팝업에서 읽습니다.",
  },
];

// Session-level flags or refs

// --- 🛠️ Testing Scenarios (Toggle as needed) ---
// "DELAYED"   : Crash after 2 seconds (Child component)
// "IMMEDIATE" : Crash immediately during App render
// "NULL_REF"  : Crash due to null reference during render
// "NONE"      : No crash
const TEST_CRASH_MODE = (import.meta.env.VITE_TEST_CRASH_MODE || "NONE") as
  "DELAYED" | "IMMEDIATE" | "NULL_REF" | "NONE";

const TestCrashComponent = () => {
  const [shouldCrash, setShouldCrash] = useState(false);

  useEffect(() => {
    if (TEST_CRASH_MODE !== "DELAYED") return;
    const timer = setTimeout(() => {
      setShouldCrash(true);
    }, 2000);
    return () => clearTimeout(timer);
  }, []);

  if (shouldCrash) {
    throw new Error(
      "REAL CASE TEST: A child component (TestCrashComponent) has crashed after 2 seconds.\n\n" +
        "This confirms the ErrorBoundary works and the FatalErrorModal appears over the UI.",
    );
  }

  return null;
};

function App() {
  // 1. [TEST] Immediate Crash Scenario
  if (TEST_CRASH_MODE === "IMMEDIATE") {
    throw new Error(
      "IMMEDIATE CRASH TEST: App component crashed right at the start of rendering.\n\n" +
        "This specifically verifies that the main.tsx Root ErrorBoundary can handle failures even before App mounts.",
    );
  }

  // 2. [TEST] Null Reference Scenario
  if (TEST_CRASH_MODE === "NULL_REF") {
    const badData = null as unknown as { property_of_null: string };
    console.log(badData.property_of_null); // Explicit crash
  }

  // Configuration State (Unified)
  const { config, setConfigState, isConfigLoaded, handleGameChange } =
    useLauncherConfig();

  // [SteamDeck] 덱 전용 UI(lsfg 토글 등) 노출 여부
  const [isSteamDeck, setIsSteamDeck] = useState(false);
  useEffect(() => {
    window.electronAPI
      ?.isSteamDeck?.()
      .then((value) => setIsSteamDeck(Boolean(value)))
      .catch(() => setIsSteamDeck(false));
  }, []);
  const currentNewsOpenMode: NewsOpenMode =
    config.newsOpenMode === "modal" ? "modal" : "inline";

  const { poe1Theme, poe2Theme, isThemesSynced } = useGameThemes(
    isConfigLoaded,
    config.remoteThemeSettings,
    config.activeGame,
  );

  // Patch Reservation State
  const [isPatchReservationOpen, setIsPatchReservationOpen] = useState(false);
  const [reservationSettingId, setReservationSettingId] = useState<string>();
  const [isEventNotificationOpen, setIsEventNotificationOpen] = useState(false);

  // UI States (Local only)
  const [isQuickToolsOpen, setIsQuickToolsOpen] = useState(false);
  const webShortcuts = useMemo(
    () => normalizeWebShortcuts(config.webShortcuts),
    [config.webShortcuts],
  );
  const quickTools = useMemo(
    () =>
      resolveQuickTools(
        config.quickToolIds,
        webShortcuts,
        config.activeGame,
        config.serviceChannel,
      ),
    [
      config.quickToolIds,
      webShortcuts,
      config.activeGame,
      config.serviceChannel,
    ],
  );
  const menuTools = useMemo(() => {
    const tools = mainQuickTools(
      quickTools,
      webShortcuts,
      config.activeGame,
      config.serviceChannel,
    );
    // [SteamDeck] 시스템 폰트 설치가 PowerShell/Win32 API 의존이라 덱에서는
    // 동작하지 않으므로 메인 메뉴에서 폰트 도구를 숨긴다
    return isSteamDeck
      ? tools.filter((tool) => tool.id !== GAME_TOOLS.font.id)
      : tools;
  }, [
    quickTools,
    webShortcuts,
    config.activeGame,
    config.serviceChannel,
    isSteamDeck,
  ]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFontModalOpen, setIsFontModalOpen] = useState(false);
  const [isFontCatalogOpen, setIsFontCatalogOpen] = useState(false);
  const [settingsFocusId, setSettingsFocusId] = useState<string | undefined>(
    undefined,
  );
  const [gamePathModalState, setGamePathModalState] =
    useState<GamePathModalState | null>(null);
  const gamePathModalGenerationRef = useRef(0);
  const gamePathModalOperationTrackerRef = useRef(
    createGamePathModalOperationTracker(),
  );
  const shownGamePathConflictKeysRef = useRef<Set<string>>(new Set());

  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [isMigrationModalOpen, setIsMigrationModalOpen] = useState(false); // [UAC Migration]
  const [isKakaoStarterUacModalOpen, setIsKakaoStarterUacModalOpen] =
    useState(false);
  const [kakaoStarterMigrationRequest, setKakaoStarterMigrationRequest] =
    useState<KakaoGameStarterMigrationRequest | null>(null);
  const [kakaoMaintenanceInfo, setKakaoMaintenanceInfo] =
    useState<KakaoMaintenanceModalInfo | null>(null);
  const [isFontMigrationOpen, setIsFontMigrationOpen] = useState(false);

  // --- Global Game State ---
  const { getActiveGameState, syncGameState } = useGameState();

  // Computed: Current Active Status based on selection
  const activeGameStatus = useMemo(() => {
    return getActiveGameState(config.activeGame, config.serviceChannel);
  }, [config.activeGame, config.serviceChannel, getActiveGameState]);
  const operationalNotifications = useMemo(() => {
    if (!isConfigLoaded) return [];
    const warning = createGamePathRegistryWarning(activeGameStatus, {
      serviceId: config.serviceChannel,
      gameId: config.activeGame,
    });
    return warning ? [warning] : [];
  }, [
    activeGameStatus,
    config.activeGame,
    config.serviceChannel,
    isConfigLoaded,
  ]);
  const isFontMigrationBlockedByRunningGame = useMemo(() => {
    return (
      getActiveGameState(config.activeGame, "Kakao Games").status ===
        "running" ||
      getActiveGameState(config.activeGame, "GGG").status === "running"
    );
  }, [config.activeGame, getActiveGameState]);

  // Sync initial and switched state
  useEffect(() => {
    syncGameState(config.activeGame, config.serviceChannel);
  }, [config.activeGame, config.serviceChannel, syncGameState]);

  useEffect(() => {
    if (!isFontMigrationOpen) return;
    syncGameState(config.activeGame, "Kakao Games");
    syncGameState(config.activeGame, "GGG");
  }, [config.activeGame, isFontMigrationOpen, syncGameState]);

  useEffect(() => {
    if (!isConfigLoaded || !window.electronAPI || gamePathModalState) return;

    const serviceId = config.serviceChannel;
    const gameId = config.activeGame;
    const contextKey = `${serviceId}:${gameId}`;
    if (shownGamePathConflictKeysRef.current.has(contextKey)) return;

    let canceled = false;
    window.electronAPI
      .getGameInstallPathDiagnostics(serviceId, gameId)
      .then((diagnostics) => {
        if (canceled) return;

        const hasUsablePath =
          diagnostics.config.verification === "valid" ||
          diagnostics.registry.verification === "valid";
        if (
          !diagnostics.hasPathConflict ||
          diagnostics.isPathConflictAcknowledged ||
          !hasUsablePath
        ) {
          return;
        }

        shownGamePathConflictKeysRef.current.add(contextKey);
        const generation = ++gamePathModalGenerationRef.current;
        gamePathModalOperationTrackerRef.current.activateGeneration(generation);
        setGamePathModalState({
          generation,
          mode: "conflict",
          serviceId,
          gameId,
          diagnostics,
          busy: false,
        });
      })
      .catch((error) => {
        logger.warn(
          `[App] Failed to check game path conflict: ${formatUnknownError(error)}`,
        );
      });

    return () => {
      canceled = true;
    };
  }, [
    isConfigLoaded,
    config.activeGame,
    config.serviceChannel,
    config.gameInstallPaths,
    gamePathModalState,
  ]);

  // Active Status Message State
  const [activeMessage, setActiveMessage] = useState<string>("");

  // Changelog State
  const [changelogs, setChangelogs] = useState<ChangelogItem[]>([]);
  const [versionRange, setVersionRange] = useState<{
    old?: string;
    new?: string;
  }>({});
  const [isChangelogOpen, setIsChangelogOpen] = useState(false);

  // [New] Global Event Listener for Changelog
  useEffect(() => {
    const handleShowChangelogs = (event: Event) => {
      const customEvent = event as CustomEvent<ChangelogItem[]>;
      setChangelogs(customEvent.detail);
      setVersionRange({}); // Clear version range for generic changelog display
      setIsChangelogOpen(true);
    };

    window.addEventListener("SHOW_CHANGELOGS", handleShowChangelogs);
    return () => {
      window.removeEventListener("SHOW_CHANGELOGS", handleShowChangelogs);
    };
  }, []);
  const prevStatusRef = useRef<RunStatus>("idle");

  // Update State
  // Update State (Using object for richer metadata)
  const [updateState, setUpdateState] = useState<UpdateStatus>({
    state: "idle",
  });
  const updateDownloadRequestLockRef = useRef(false);

  // Changelog Listener
  useEffect(() => {
    if (window.electronAPI?.onShowChangelog) {
      window.electronAPI.onShowChangelog((data) => {
        // Handle both old (array only) and new (object) payload for safety
        if (Array.isArray(data)) {
          setChangelogs(data);
          setVersionRange({});
        } else {
          setChangelogs(data.changelogs);
          setVersionRange({ old: data.oldVersion, new: data.newVersion });
        }
        setIsChangelogOpen(true);
      });
    }
  }, []);

  // Forced Repair Modal State
  const [isForcedRepairOpen, setIsForcedRepairOpen] = useState(false);
  const [repairVersionInfo, setRepairVersionInfo] =
    useState<RemoteWebRootPayload | null>(null);
  const [remoteVersions, setRemoteVersions] = useState<RemoteVersions | null>(
    null,
  );
  const [repairLookup, setRepairLookup] = useState<{
    selectionKey: string;
    context: GameVersionContext | null;
  } | null>(null);
  const selectionKey = gameVersionContextKey(versionContextFromConfig(config));
  const installationUnavailable =
    activeGameStatus.status === "uninstalled" ||
    activeGameStatus.status === "install_check_blocked";
  const repairVersion =
    repairLookup?.selectionKey === selectionKey
      ? VersionService.getSnapshot(remoteVersions, repairLookup.context)
      : undefined;

  useEffect(() => {
    let cancelled = false;
    let lookupId = 0;
    const applyEntry = (entry: RemoteWebRootPayload | null) => {
      if (cancelled || !entry) return;
      setRemoteVersions((prev) => VersionService.applySnapshot(prev, entry));
    };
    const selectLookup = (lookup: Promise<RemoteWebRootPayload | null>) => {
      const id = ++lookupId;
      void lookup
        .catch(() => null)
        .then((entry) => {
          if (cancelled || id !== lookupId) return;
          applyEntry(entry);
          setRepairLookup({ selectionKey, context: entry });
        });
    };
    const versions = window.electronAPI.remoteVersion;
    const unsubscribe = versions.onUpdated((entry) => {
      applyEntry(entry);
      if (
        entry.gameId !== config.activeGame ||
        entry.serviceId !== config.serviceChannel
      )
        return;
      // A different path may be newly detected, or belong to a late lookup.
      // Main's cache for the currently verified installation distinguishes the two.
      selectLookup(versions.peek(entry.gameId, entry.serviceId));
    });
    selectLookup(versions.resolve(config.activeGame, config.serviceChannel));
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [
    config.activeGame,
    config.serviceChannel,
    selectionKey,
    installationUnavailable,
  ]);

  const handleForcedRepairRequest = useCallback(
    (target: RemoteWebRootPayload) => {
      setRepairVersionInfo({ ...target });
      setIsForcedRepairOpen(true);
    },
    [],
  );

  const handleForcedRepairConfirm = useCallback(
    async (version: string) => {
      if (!repairVersionInfo) return false;
      const manualVersion =
        version.trim() !== repairVersionInfo.version
          ? version.trim()
          : undefined;
      const started = await window.electronAPI.triggerForceRepair(
        repairVersionInfo.serviceId,
        repairVersionInfo.gameId,
        manualVersion,
        repairVersionInfo,
      );
      if (started) setIsForcedRepairOpen(false);
      return started;
    },
    [repairVersionInfo],
  );

  // [UAC Migration] Listener
  useEffect(() => {
    if (window.electronAPI) {
      const cleanups: Array<() => void> = [];

      if (window.electronAPI.onUacMigrationRequest) {
        cleanups.push(
          window.electronAPI.onUacMigrationRequest(() => {
            setIsMigrationModalOpen(true);
          }),
        );
      }

      if (window.electronAPI.onKakaoStarterUacRequest) {
        cleanups.push(
          window.electronAPI.onKakaoStarterUacRequest(() => {
            setIsKakaoStarterUacModalOpen(true);
          }),
        );
      }

      if (window.electronAPI.onKakaoStarterMigrationRequest) {
        cleanups.push(
          window.electronAPI.onKakaoStarterMigrationRequest((request) => {
            setKakaoStarterMigrationRequest(request);
          }),
        );
      }

      if (window.electronAPI.onKakaoMaintenanceDetected) {
        cleanups.push(
          window.electronAPI.onKakaoMaintenanceDetected((info) => {
            setKakaoMaintenanceInfo(info);
          }),
        );
      }

      // Signal to Main that Renderer is ready to receive UAC migration requests
      window.electronAPI.reportUacMigrationReady();

      return () => {
        cleanups.forEach((cleanup) => cleanup());
      };
    }
  }, []);

  // [Font Migration] 부팅 시 구버전 변조 폰트 감지 → 안내
  // 적용된 커스텀 폰트가 없으면 main에서 prompt=false 반환(스키마만 기록).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { prompt } = await window.electronAPI.font.checkMigration();
        if (!cancelled && prompt) setIsFontMigrationOpen(true);
      } catch {
        // 실패 시 안내 생략 (다음 부팅에 재시도)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFontMigrationConfirm = async () => {
    await window.electronAPI.font.completeMigration();
    setIsFontMigrationOpen(false);
  };

  const handleMigrationConfirm = () => {
    window.electronAPI?.confirmUacMigration();
    setIsMigrationModalOpen(false);
  };

  const handleMigrationCancel = () => {
    setIsMigrationModalOpen(false);
  };

  const handleKakaoStarterUacConfirm = async () => {
    const success =
      (await window.electronAPI?.confirmKakaoStarterUacBypass()) === true;
    if (success) {
      setIsKakaoStarterUacModalOpen(false);
    }
    return success;
  };

  const handleKakaoStarterUacDecline = async () => {
    await window.electronAPI?.declineKakaoStarterUacBypass();
    setIsKakaoStarterUacModalOpen(false);
  };

  const handleOpenKakaoStarterInstaller = async () => {
    return (
      (await window.electronAPI?.openKakaoGamesStarterInstaller()) === true
    );
  };

  const handleUninstallDaumGameStarter = async () => {
    return (await window.electronAPI?.uninstallDaumGameStarter()) === true;
  };

  const handleCloseKakaoStarterMigration = () => {
    setKakaoStarterMigrationRequest(null);
    void window.electronAPI?.dismissKakaoStarterMigrationPrompt();
  };

  // Launcher Title State (Managed by Main Process via Events)
  const [appTitle, setAppTitle] = useState<string | undefined>(undefined);
  const [isTopCenterTitlebarHovered, setIsTopCenterTitlebarHovered] =
    useState(false);

  useEffect(() => {
    if (window.electronAPI?.onTitleUpdated) {
      const cleanup = window.electronAPI.onTitleUpdated((newTitle) => {
        setAppTitle(newTitle);
      });
      window.electronAPI.requestTitleUpdate();
      return cleanup;
    }
  }, []);

  useEffect(() => {
    return window.electronAPI?.onTopCenterTitlebarHover?.(
      setIsTopCenterTitlebarHovered,
    );
  }, []);

  // Patch Modal State
  const [patchModalState, setPatchModalState] = useState<{
    isOpen: boolean;
    mode: "confirm" | "progress" | "done" | "error";
    gameId?: string;
    serviceId?: string;
    progress?: PatchProgress;
    autoStart?: boolean;
  }>({
    isOpen: false,
    mode: "confirm",
  });

  // Patch Progress Listener
  useEffect(() => {
    if (window.electronAPI) {
      if (window.electronAPI.onPatchProgress) {
        window.electronAPI.onPatchProgress((progress: PatchProgress) => {
          const isDone = progress.status === "done";
          if (isDone) {
            setActiveMessage(
              "패치 복구가 완료되었습니다. 이제 게임을 실행할 수 있습니다.",
            );
            // Auto-clear after 5 seconds
            setTimeout(() => setActiveMessage(""), 5000);
          }

          setPatchModalState((prev) => ({
            ...prev,
            mode: isDone
              ? "done"
              : progress.status === "error"
                ? "error"
                : "progress",
            isOpen: true,
            progress,
          }));
        });
      }

      // Listener for showing modal (from AutoPatchHandler or Manual trigger)
      if (window.electronAPI.onShowPatchFixModal) {
        window.electronAPI.onShowPatchFixModal(
          (data: {
            autoStart: boolean;
            serviceId?: string;
            gameId?: string;
          }) => {
            // data: { autoStart: boolean, serviceId?: string, gameId?: string }
            const isAuto = data.autoStart;
            setPatchModalState((prev) => ({
              ...prev,
              isOpen: true,
              mode: isAuto ? "progress" : "confirm",
              autoStart: isAuto,
              serviceId: data.serviceId,
              gameId: data.gameId,
            }));
          },
        );
      }

      // [New] Listener for Patch Reservation Modal
      if (window.electronAPI.onShowPatchReservationModal) {
        window.electronAPI.onShowPatchReservationModal(() => {
          setIsPatchReservationOpen(true);
        });
      }
    }
  }, []);

  const handlePatchConfirm = useCallback(() => {
    // Trigger Manual Fix execution via Main IPC
    window.electronAPI.triggerManualPatchFix();
    setPatchModalState((prev) => ({
      ...prev,
      mode: "progress",
      progress: {
        status: "waiting",
        overallProgress: 0,
        total: 0,
        current: 0,
        files: [],
      },
    }));
  }, []);

  const handlePatchCancel = useCallback(() => {
    // We need to check the *current* state mode.
    // Since this callback depends on patchModalState.mode, it will update when mode changes.
    // However, onCancel is NOT a dependency of the auto-close effect in PatchFixModal, so this is safe.
    setPatchModalState((prev) => {
      if (prev.mode === "progress") {
        window.electronAPI.triggerPatchCancel();
      }
      return { ...prev, isOpen: false };
    });
  }, []);

  const handlePatchClose = useCallback(() => {
    setPatchModalState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  // Update Check Effect
  useEffect(() => {
    if (window.electronAPI) {
      // Listen for update status
      const unsubscribe = window.electronAPI.onUpdateStatusChange((status) => {
        logger.log("[App] Update status:", status);
        if (
          !syncUpdateDownloadRequestLock(updateDownloadRequestLockRef, status)
        ) {
          return;
        }
        setUpdateState(status);

        if (status.state === "available" && !status.isSilent) {
          setIsUpdateModalOpen(true);
        }
      });

      // Trigger check
      window.electronAPI.checkForUpdates();
      return unsubscribe;
    }
  }, []);

  const handleUpdateClick = () => {
    beginUpdateDownloadRequest(
      updateState,
      updateDownloadRequestLockRef,
      setUpdateState,
      () => window.electronAPI.downloadUpdate(),
    );
  };

  const handleInstallClick = (isSilent = true) => {
    window.electronAPI.installUpdate(isSilent);
  };

  const handleUpdateDismiss = () => {
    setIsUpdateModalOpen(false);
  };

  const closeSettings = () => {
    if (reservationSettingId) {
      setReservationSettingId(undefined);
      return;
    }
    setIsSettingsOpen(false);
    setSettingsFocusId(undefined);
  };

  const openSettingsWithFocus = (configId: string) => {
    setSettingsFocusId(configId);
    setIsSettingsOpen(true);
  };

  const settingsOpen = isSettingsOpen || !!reservationSettingId;
  const settingsCovered =
    isQuickToolsOpen ||
    gamePathModalState !== null ||
    isEventNotificationOpen ||
    isFontModalOpen ||
    isForcedRepairOpen ||
    patchModalState.isOpen ||
    (isPatchReservationOpen && !reservationSettingId);
  const repairTool = useRepairTool(
    repairVersion,
    installationUnavailable,
    settingsOpen && !settingsCovered,
    handleForcedRepairRequest,
  );
  const toolActions = {
    [QUICK_TOOL_EDITOR_ID]: {
      run: () => setIsQuickToolsOpen(true),
      disabled: !isConfigLoaded,
    },
    [GAME_TOOLS.events.id]: { run: () => setIsEventNotificationOpen(true) },
    [GAME_TOOLS.reservation.id]: {
      run: () => {
        if (isSettingsOpen) setSettingsFocusId(GAME_TOOLS.reservation.id);
        setReservationSettingId(undefined);
        setIsPatchReservationOpen(true);
      },
    },
    [GAME_TOOLS.font.id]: { run: () => setIsFontModalOpen(true) },
    [GAME_TOOLS.repair.id]: repairTool,
  } satisfies Record<
    GameToolSettingId | typeof QUICK_TOOL_EDITOR_ID,
    SettingAction
  >;

  // Effect: Handle Generic Status Message & Timers
  useEffect(() => {
    const status = activeGameStatus.status;
    const prevStatus = prevStatusRef.current;

    // Ignore initial mount idle state (don't show "Game Exited" on boot)
    if (status === "idle" && prevStatus === "idle") {
      return;
    }

    // Also ignore transition from "uninstalled" to "idle" (re-install or config switch)
    // BUT we must CLEAR the sticky "uninstalled" message!
    if (
      status === "idle" &&
      (prevStatus === "uninstalled" || prevStatus === "install_check_blocked")
    ) {
      setTimeout(() => setActiveMessage(""), 0);
      prevStatusRef.current = status;
      return;
    }

    prevStatusRef.current = status;

    const config = STATUS_MESSAGES[status];
    if (!config) return;

    let messageText = config.message;

    // Special Case: Error Code Overrides
    if (status === "authenticating" && activeGameStatus.authWindowVisible) {
      messageText = "카카오게임즈 인증을 완료해 주세요.";
    } else if (
      status === "error" &&
      activeGameStatus.errorCode === "KAKAO_AUTH_WINDOW_FAILED"
    ) {
      messageText = "인증 창을 열 수 없습니다. 다시 시도해 주세요.";
    } else if (status === "error" && activeGameStatus.errorCode) {
      messageText = `오류: ${activeGameStatus.errorCode}`;
    }

    // Set Message (Async to avoid synchronous setState warning)
    setTimeout(() => setActiveMessage(messageText), 0);

    // clear previous timers handled by useEffect cleanup

    // If timeout is defined and positive, set auto-clear
    if (
      config.timeout > 0 &&
      activeGameStatus.errorCode !== "KAKAO_AUTH_WINDOW_FAILED"
    ) {
      const timer = setTimeout(() => {
        setActiveMessage("");
      }, config.timeout);
      return () => clearTimeout(timer);
    }
  }, [
    activeGameStatus.status,
    activeGameStatus.errorCode,
    activeGameStatus.authWindowVisible,
  ]);

  // Compute Active Status Message (Context Aware)
  const activeStatusMessage = useMemo(() => {
    // Only show status if it matches the currently selected Game & Service context
    if (
      activeGameStatus.gameId === config.activeGame &&
      activeGameStatus.serviceId === config.serviceChannel
    ) {
      return activeMessage;
    }
  }, [
    activeGameStatus.gameId,
    activeGameStatus.serviceId,
    config.activeGame,
    config.serviceChannel,
    activeMessage,
  ]);

  const shouldShowGamePathManualPrompt = useMemo(() => {
    if (
      activeGameStatus.gameId !== config.activeGame ||
      activeGameStatus.serviceId !== config.serviceChannel
    ) {
      return false;
    }

    return (
      activeGameStatus.status === "uninstalled" ||
      activeGameStatus.status === "install_check_blocked"
    );
  }, [
    activeGameStatus.gameId,
    activeGameStatus.serviceId,
    activeGameStatus.status,
    config.activeGame,
    config.serviceChannel,
  ]);

  // Compute Button Disabled State
  const isButtonDisabled = useMemo(() => {
    // Context mismatch check
    if (
      activeGameStatus.gameId !== config.activeGame ||
      activeGameStatus.serviceId !== config.serviceChannel
    ) {
      return false; // Actually, if context mismatch, we might want to allow "Starting" new context?
      // But adhering to original logic:
      return false;
    }

    const s = activeGameStatus.status;

    // ACTIVE: "Install" button should be ENABLED (not disabled)
    // allowing user to click and go to download page.
    if (s === "uninstalled") return false;
    if (s === "install_check_blocked") return false;

    // Running states -> Disabled
    if (
      s === "preparing" ||
      s === "processing" ||
      s === "authenticating" ||
      s === "ready" ||
      s === "running"
    ) {
      return true;
    }

    // Idle / Error -> Enabled
    return false;
  }, [activeGameStatus, config.activeGame, config.serviceChannel]);

  // Whether the install needs patching: local last-seen version differs from remote latest.
  // Only meaningful when game is installed and we have both versions.
  const isUpdateNeeded = useMemo(() => {
    if (
      activeGameStatus.status === "uninstalled" ||
      activeGameStatus.status === "install_check_blocked"
    ) {
      return false;
    }
    const context = versionContextFromConfig(config);
    return (
      assessGameVersion(
        context,
        VersionService.getSnapshot(remoteVersions, context),
        config.knownGameVersions?.[gameVersionKey(context)],
      ) === "changed"
    );
  }, [activeGameStatus.status, config, remoteVersions]);

  const gameStartButtonLabel = useMemo(
    () => getGameStartButtonLabel(activeGameStatus.status, isUpdateNeeded),
    [activeGameStatus.status, isUpdateNeeded],
  );

  // Effect 1: Theme Application (Single Source of Truth)
  // Re-applies CSS variables whenever the cache for the active game changes.
  useEffect(() => {
    if (!isConfigLoaded) return;

    const cached = config.themeCache[config.activeGame];
    if (cached) {
      applyThemeColors(cached);
    } else {
      applyThemeColors(DEFAULT_THEME_COLORS);
    }
  }, [isConfigLoaded, config.activeGame, config.themeCache]);

  // [Splash] Remove launcher splash screen ONLY after initial theme sync is complete
  useEffect(() => {
    if (isThemesSynced) {
      const splash = document.getElementById("launcher-splash");
      if (splash) {
        // [Optimization] Small delay to ensure the first themed frame is rendered
        const timer = setTimeout(() => {
          splash.classList.add("fade-out");
          setTimeout(() => splash.remove(), 1000);
          logger.log("[Splash] Theme synced. Splash screen removed.");
        }, 300);
        return () => clearTimeout(timer);
      }
    }
  }, [isThemesSynced]);

  // Effect 2c: Trigger Theme Revalidation Event
  // Only triggered when the actual background definition (path) changes.
  useEffect(() => {
    // [Fix] Wait for the initial theme sync to finish before triggering revalidation.
    // This prevents re-extracting from default assets while remote themes are still loading.
    if (!isConfigLoaded || !isThemesSynced) return;

    const poe1Bg = (poe1Theme && poe1Theme.assets?.background) || bgPoe;
    const poe2Bg = (poe2Theme && poe2Theme.assets?.background) || bgPoe2;

    const dispatchRevalidate = (game: "POE1" | "POE2", assetPath: string) => {
      window.dispatchEvent(
        new CustomEvent("REVALIDATE_THEME_COLORS", {
          detail: { game, assetPath },
        }),
      );
    };

    dispatchRevalidate("POE1", poe1Bg);
    dispatchRevalidate("POE2", poe2Bg);
  }, [isConfigLoaded, isThemesSynced, poe1Theme, poe2Theme]);

  const handleChannelChange = (channel: AppConfig["serviceChannel"]) => {
    // 2. User triggered change moves the "Source of Truth"
    window.electronAPI?.setConfig(CONFIG_KEYS.SERVICE_CHANNEL, channel);
  };

  const openDownloadPage = useCallback(
    async (
      serviceId: AppConfig["serviceChannel"],
      gameId: AppConfig["activeGame"],
    ) => {
      // [SteamDeck] 웹 다운로드 페이지 대신 런처가 공식 설치 프로그램을 직접
      // 받아 실행한다. 브라우저로 받으면 (특히 스팀덱에서) 런처가 접근할 수
      // 없는 위치에 설치되기 쉽다. 실패하면 기존처럼 다운로드 페이지를 연다.
      try {
        const result = await window.electronAPI?.runGameSetupInstaller?.(
          serviceId,
          gameId,
        );
        if (result?.ok) {
          logger.log(
            `[App] Official setup launched in-launcher for ${gameId} / ${serviceId}`,
          );
          return;
        }
        if (result?.error) {
          logger.warn(`[App] In-launcher setup failed: ${result.error}`);
        }
      } catch (error) {
        logger.warn(`[App] In-launcher setup threw: ${String(error)}`);
      }

      const downloadUrl = DOWNLOAD_URLS[serviceId][gameId];
      if (downloadUrl) {
        window.open(downloadUrl, "_blank");
        return;
      }

      logger.error(`[App] No download URL found for ${gameId} / ${serviceId}`);
    },
    [],
  );

  const beginGamePathModalOperation = useCallback(
    (
      operation: GamePathModalOperation,
      state: GamePathModalState,
      selectionId?: string,
    ) =>
      gamePathModalOperationTrackerRef.current.begin(operation, {
        generation: state.generation,
        serviceId: state.serviceId,
        gameId: state.gameId,
        ...(selectionId ? { selectionId } : {}),
      }),
    [],
  );

  const openGamePathModal = useCallback(
    async (
      mode: GamePathModalMode,
      serviceId: AppConfig["serviceChannel"],
      gameId: AppConfig["activeGame"],
      options?: { highlightManual?: boolean },
    ) => {
      if (!window.electronAPI) {
        logger.warn("Electron API not available");
        return;
      }

      const generation = ++gamePathModalGenerationRef.current;
      const initialState: GamePathModalState = {
        generation,
        mode,
        serviceId,
        gameId,
        diagnostics: null,
        busy: true,
        highlightManual: options?.highlightManual ?? false,
        showRegistrySyncConfirm: false,
        showRegistryRegisterConfirm: false,
      };
      gamePathModalOperationTrackerRef.current.activateGeneration(generation);
      const request = gamePathModalOperationTrackerRef.current.begin(
        "diagnostics",
        initialState,
      );
      if (!request) return;
      setGamePathModalState(initialState);

      try {
        const diagnostics =
          await window.electronAPI.getGameInstallPathDiagnostics(
            serviceId,
            gameId,
          );

        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              diagnostics,
              busy: false,
              errorMessage: undefined,
            }),
            request,
          ),
        );
      } catch (error) {
        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              busy: false,
              errorMessage: `게임 경로를 확인하지 못했습니다. ${formatUnknownError(error)}`,
            }),
            request,
          ),
        );
      }
    },
    [],
  );

  const handleOperationalNotificationClick = useCallback(
    (notification: OperationalNotification) => {
      if (notification.action !== "open-game-path-diagnostic") return;
      void openGamePathModal(
        "diagnostic",
        notification.serviceId,
        notification.gameId,
      );
    },
    [openGamePathModal],
  );

  const handleGamePathContextChange = useCallback(
    async (
      serviceId: AppConfig["serviceChannel"],
      gameId: AppConfig["activeGame"],
    ) => {
      if (!window.electronAPI || !gamePathModalState) {
        return;
      }

      if (
        gamePathModalState.serviceId === serviceId &&
        gamePathModalState.gameId === gameId
      ) {
        return;
      }

      const generation = ++gamePathModalGenerationRef.current;
      gamePathModalOperationTrackerRef.current.activateGeneration(generation);
      const request = gamePathModalOperationTrackerRef.current.begin(
        "diagnostics",
        { generation, serviceId, gameId },
      );
      if (!request) return;

      setGamePathModalState((current) =>
        current
          ? {
              ...current,
              generation,
              mode: "diagnostic",
              serviceId,
              gameId,
              diagnostics: null,
              busy: true,
              errorMessage: undefined,
              highlightManual: false,
              showRegistrySyncConfirm: false,
              showRegistryRegisterConfirm: false,
              selection: undefined,
              selectionApplyResult: undefined,
              registryDeleteTarget: undefined,
            }
          : current,
      );

      try {
        const diagnostics =
          await window.electronAPI.getGameInstallPathDiagnostics(
            serviceId,
            gameId,
          );

        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({ ...matched, diagnostics, busy: false }),
            request,
          ),
        );
      } catch (error) {
        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              busy: false,
              errorMessage: `게임 경로를 확인하지 못했습니다. ${formatUnknownError(error)}`,
            }),
            request,
          ),
        );
      }
    },
    [gamePathModalState],
  );

  const handleGamePathModalClose = useCallback(() => {
    gamePathModalOperationTrackerRef.current.invalidate();
    setGamePathModalState(null);
  }, []);

  const handleUseGamePath = useCallback(
    async (source: GamePathSource) => {
      if (!window.electronAPI || !gamePathModalState?.diagnostics) return;

      const { serviceId, gameId, diagnostics } = gamePathModalState;
      const installPath = diagnostics[source].path;
      if (!installPath) {
        setGamePathModalState((current) =>
          current
            ? {
                ...current,
                errorMessage: "저장할 경로가 없습니다.",
              }
            : current,
        );
        return;
      }

      if (
        source === "config" &&
        diagnostics.hasPathConflict &&
        diagnostics.registry.path
      ) {
        setGamePathModalState((current) =>
          current
            ? {
                ...current,
                showRegistrySyncConfirm: true,
                showRegistryRegisterConfirm: false,
                registryDeleteTarget: undefined,
                errorMessage: undefined,
              }
            : current,
        );
        return;
      }

      setGamePathModalState((current) =>
        current ? { ...current, busy: true, errorMessage: undefined } : current,
      );

      try {
        const result = await window.electronAPI.setGameInstallPath(
          serviceId,
          gameId,
          installPath,
        );

        if (result.ok) {
          gamePathModalOperationTrackerRef.current.invalidate();
          setGamePathModalState(null);
          void syncGameState(gameId, serviceId);
          return;
        }

        setGamePathModalState((current) =>
          current
            ? {
                ...current,
                diagnostics: result.diagnostics || current.diagnostics,
                busy: false,
                errorMessage: getGamePathSaveErrorMessage(
                  result.verification,
                  result.error,
                ),
              }
            : current,
        );
      } catch (error) {
        setGamePathModalState((current) =>
          current
            ? {
                ...current,
                busy: false,
                errorMessage: `게임 경로를 저장하지 못했습니다. ${formatUnknownError(error)}`,
              }
            : current,
        );
      }
    },
    [gamePathModalState, syncGameState],
  );

  const handleManualGamePathSelect = useCallback(async () => {
    if (!window.electronAPI || !gamePathModalState) return;

    const { serviceId, gameId } = gamePathModalState;
    const request = beginGamePathModalOperation("picker", gamePathModalState);
    if (!request) return;
    setGamePathModalState((current) =>
      updateGamePathModalForContext(
        current,
        serviceId,
        gameId,
        (matched) => ({
          ...matched,
          busy: true,
          errorMessage: undefined,
          selection: undefined,
          selectionApplyResult: undefined,
          registryDeleteTarget: undefined,
        }),
        request,
      ),
    );

    try {
      const result = await window.electronAPI.pickGameInstallPathTargets(
        serviceId,
        gameId,
      );
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;

      if (result.ok) {
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              mode: "diagnostic",
              busy: false,
              errorMessage: undefined,
              highlightManual: false,
              showRegistrySyncConfirm: false,
              showRegistryRegisterConfirm: false,
              selection: result.selection,
              selectionApplyResult: undefined,
            }),
            request,
          ),
        );
        return;
      }

      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            busy: false,
            errorMessage: getGamePathSelectionErrorMessage(result),
          }),
          request,
        ),
      );
    } catch (error) {
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            busy: false,
            errorMessage: `수동 경로를 선택하지 못했습니다. ${formatUnknownError(error)}`,
          }),
          request,
        ),
      );
    }
  }, [beginGamePathModalOperation, gamePathModalState]);

  const handleApplyGamePathTargets = useCallback(
    async (targetIds: readonly GameInstallPathTargetId[]) => {
      if (!window.electronAPI || !gamePathModalState?.selection) return;

      const { serviceId, gameId, selection } = gamePathModalState;
      const request = beginGamePathModalOperation(
        "apply",
        gamePathModalState,
        selection.selectionId,
      );
      if (!request) return;
      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            busy: true,
            errorMessage: undefined,
          }),
          request,
        ),
      );

      try {
        const result = await window.electronAPI.applyGameInstallPathTargets(
          selection.selectionId,
          targetIds,
        );
        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
        setGamePathModalState((current) => {
          const updated = applyGamePathSelectionBatchForContext(
            current,
            serviceId,
            gameId,
            result,
            request,
          );
          return updateGamePathModalForContext(
            updated,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              errorMessage: getGamePathBatchErrorMessage(result),
              manualSaveToastId: result.ok
                ? Date.now()
                : matched.manualSaveToastId,
            }),
            request,
          );
        });
        if (result.ok) void syncGameState(gameId, serviceId);
      } catch (error) {
        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              busy: false,
              errorMessage: `게임 경로를 적용하지 못했습니다. ${formatUnknownError(error)}`,
            }),
            request,
          ),
        );
      }
    },
    [beginGamePathModalOperation, gamePathModalState, syncGameState],
  );

  const handleGamePathSelectionClose = useCallback(() => {
    setGamePathModalState((current) =>
      current
        ? {
            ...current,
            selection: undefined,
            selectionApplyResult: undefined,
          }
        : current,
    );
  }, []);

  const handleGamePathConflictConfirmClose = useCallback(() => {
    setGamePathModalState((current) =>
      current ? { ...current, showRegistrySyncConfirm: false } : current,
    );
  }, []);

  const handleGamePathRegistryRegisterRequest = useCallback(() => {
    setGamePathModalState((current) =>
      current
        ? {
            ...current,
            showRegistryRegisterConfirm: true,
            showRegistrySyncConfirm: false,
            registryDeleteTarget: undefined,
            errorMessage: undefined,
          }
        : current,
    );
  }, []);

  const handleGamePathRegistryRegisterConfirmClose = useCallback(() => {
    setGamePathModalState((current) =>
      current ? { ...current, showRegistryRegisterConfirm: false } : current,
    );
  }, []);

  const handleRegisterGamePath = useCallback(async () => {
    if (!window.electronAPI || !gamePathModalState?.diagnostics) return;

    const { serviceId, gameId, diagnostics } = gamePathModalState;
    const expectedConfigPath = diagnostics.config.path;
    if (!expectedConfigPath) {
      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            showRegistryRegisterConfirm: false,
            errorMessage:
              "등록할 런처 설정 경로가 없습니다. 다시 진단해 주세요.",
          }),
        ),
      );
      return;
    }

    const request = beginGamePathModalOperation("register", gamePathModalState);
    if (!request) return;

    setGamePathModalState((current) =>
      updateGamePathModalForContext(
        current,
        serviceId,
        gameId,
        (matched) => ({
          ...matched,
          busy: true,
          showRegistryRegisterConfirm: false,
          errorMessage: undefined,
        }),
        request,
      ),
    );

    try {
      const result = await window.electronAPI.registerGameInstallPath(
        serviceId,
        gameId,
        { expectedConfigPath },
      );
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;

      if (result.ok) {
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              mode: "diagnostic",
              diagnostics: result.diagnostics,
              busy: false,
              errorMessage: undefined,
              showRegistryRegisterConfirm: false,
              registrySaveToastId: Date.now(),
            }),
            request,
          ),
        );
        void syncGameState(gameId, serviceId);
        return;
      }

      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            diagnostics: result.diagnostics || matched.diagnostics,
            busy: false,
            errorMessage:
              result.error || getGamePathSaveErrorMessage(result.verification),
          }),
          request,
        ),
      );
    } catch (error) {
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            busy: false,
            errorMessage: `레지스트리 게임 경로를 등록하지 못했습니다. ${formatUnknownError(error)}`,
          }),
          request,
        ),
      );
    }
  }, [beginGamePathModalOperation, gamePathModalState, syncGameState]);

  const handleClearGamePath = useCallback(async () => {
    if (!window.electronAPI || !gamePathModalState) return;

    const { serviceId, gameId } = gamePathModalState;
    const request = beginGamePathModalOperation(
      "config-clear",
      gamePathModalState,
    );
    if (!request) return;
    setGamePathModalState((current) =>
      updateGamePathModalForContext(
        current,
        serviceId,
        gameId,
        (matched) => ({
          ...matched,
          busy: true,
          errorMessage: undefined,
          showRegistryRegisterConfirm: false,
        }),
        request,
      ),
    );

    try {
      const result = await window.electronAPI.clearGameInstallPath(
        serviceId,
        gameId,
      );
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;

      if (result.ok) {
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              mode: "diagnostic",
              diagnostics: result.diagnostics,
              busy: false,
              errorMessage: undefined,
              showRegistrySyncConfirm: false,
              showRegistryRegisterConfirm: false,
            }),
            request,
          ),
        );
        void syncGameState(gameId, serviceId);
        return;
      }

      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            diagnostics: result.diagnostics || matched.diagnostics,
            busy: false,
            errorMessage:
              result.error || "저장된 게임 경로를 삭제하지 못했습니다.",
          }),
          request,
        ),
      );
    } catch (error) {
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            busy: false,
            errorMessage: `게임 경로를 삭제하지 못했습니다. ${formatUnknownError(error)}`,
          }),
          request,
        ),
      );
    }
  }, [beginGamePathModalOperation, gamePathModalState, syncGameState]);

  const handleGamePathRegistryDeleteRequest = useCallback(
    (request: GameInstallPathRegistryTargetDeleteRequest) => {
      setGamePathModalState((current) =>
        current
          ? {
              ...current,
              registryDeleteTarget: request,
              showRegistrySyncConfirm: false,
              showRegistryRegisterConfirm: false,
              errorMessage: undefined,
            }
          : current,
      );
    },
    [],
  );

  const handleGamePathRegistryDeleteConfirmClose = useCallback(() => {
    setGamePathModalState((current) =>
      current ? { ...current, registryDeleteTarget: undefined } : current,
    );
  }, []);

  const handleDeleteGamePathRegistryTarget = useCallback(async () => {
    if (!window.electronAPI || !gamePathModalState?.registryDeleteTarget) {
      return;
    }

    const { serviceId, gameId, registryDeleteTarget } = gamePathModalState;
    const request = beginGamePathModalOperation("delete", gamePathModalState);
    if (!request) return;
    setGamePathModalState((current) =>
      updateGamePathModalForContext(
        current,
        serviceId,
        gameId,
        (matched) => ({
          ...matched,
          busy: true,
          errorMessage: undefined,
        }),
        request,
      ),
    );

    try {
      const result =
        await window.electronAPI.deleteGameInstallPathRegistryTarget(
          serviceId,
          gameId,
          registryDeleteTarget,
        );
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            diagnostics: result.diagnostics,
            busy: false,
            registryDeleteTarget: undefined,
            errorMessage: result.ok
              ? undefined
              : "레지스트리 경로값을 삭제하지 못했습니다. 최신 상태를 확인해 주세요.",
          }),
          request,
        ),
      );
      if (result.ok) void syncGameState(gameId, serviceId);
    } catch (error) {
      if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            busy: false,
            errorMessage: `레지스트리 경로값을 삭제하지 못했습니다. ${formatUnknownError(error)}`,
          }),
          request,
        ),
      );
    }
  }, [beginGamePathModalOperation, gamePathModalState, syncGameState]);

  const handleResolveGamePathConflict = useCallback(
    async (action: "launcher-config-only" | "sync-registry") => {
      if (!window.electronAPI || !gamePathModalState) return;

      const { serviceId, gameId, diagnostics } = gamePathModalState;
      const registryTarget = diagnostics
        ? getRegistryConflictTarget(diagnostics)
        : null;
      if (!registryTarget) {
        setGamePathModalState((current) =>
          current
            ? {
                ...current,
                errorMessage:
                  "동기화할 레지스트리 대상을 확인할 수 없습니다. 다시 진단해 주세요.",
              }
            : current,
        );
        return;
      }

      const request = beginGamePathModalOperation(
        "conflict",
        gamePathModalState,
      );
      if (!request) return;

      setGamePathModalState((current) =>
        updateGamePathModalForContext(
          current,
          serviceId,
          gameId,
          (matched) => ({
            ...matched,
            busy: true,
            errorMessage: undefined,
            showRegistrySyncConfirm: false,
            showRegistryRegisterConfirm: false,
            registryDeleteTarget: undefined,
          }),
          request,
        ),
      );

      try {
        const result = await window.electronAPI.resolveGameInstallPathConflict(
          serviceId,
          gameId,
          action,
          registryTarget,
        );
        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;

        if (result.ok) {
          gamePathModalOperationTrackerRef.current.invalidate();
          setGamePathModalState(null);
          void syncGameState(gameId, serviceId);
          return;
        }

        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              diagnostics: result.diagnostics || matched.diagnostics,
              busy: false,
              errorMessage:
                result.verification === "valid" &&
                result.action === "sync-registry"
                  ? "레지스트리 설치 경로를 업데이트하지 못했습니다."
                  : result.verification === "valid" &&
                      result.action === "launcher-config-only"
                    ? "경로 충돌 확인 상태를 저장하지 못했습니다."
                    : getGamePathSaveErrorMessage(
                        result.verification,
                        result.error,
                      ),
            }),
            request,
          ),
        );
      } catch (error) {
        if (!gamePathModalOperationTrackerRef.current.finish(request)) return;
        setGamePathModalState((current) =>
          updateGamePathModalForContext(
            current,
            serviceId,
            gameId,
            (matched) => ({
              ...matched,
              busy: false,
              errorMessage: `게임 경로 충돌을 처리하지 못했습니다. ${formatUnknownError(error)}`,
            }),
            request,
          ),
        );
      }
    },
    [beginGamePathModalOperation, gamePathModalState, syncGameState],
  );

  const handleGamePathInstall = useCallback(() => {
    if (!gamePathModalState) return;

    void openDownloadPage(
      gamePathModalState.serviceId,
      gamePathModalState.gameId,
    );
    gamePathModalOperationTrackerRef.current.invalidate();
    setGamePathModalState(null);
  }, [gamePathModalState, openDownloadPage]);

  useEffect(() => {
    const handleOpenGamePathModal = () => {
      void openGamePathModal(
        "diagnostic",
        config.serviceChannel,
        config.activeGame,
      );
    };

    window.addEventListener(
      "open-game-path-diagnostic-modal",
      handleOpenGamePathModal,
    );

    return () => {
      window.removeEventListener(
        "open-game-path-diagnostic-modal",
        handleOpenGamePathModal,
      );
    };
  }, [config.activeGame, config.serviceChannel, openGamePathModal]);

  const handleGameStart = () => {
    if (!window.electronAPI) {
      logger.warn("Electron API not available");
      return;
    }

    if (shouldOpenGamePathDiagnostic(activeGameStatus.status)) {
      void openGamePathModal(
        "missing",
        config.serviceChannel,
        config.activeGame,
      );
      return;
    }

    window.electronAPI.triggerGameStart({
      gameId: config.activeGame,
      serviceId: config.serviceChannel,
    });
    logger.log(`Game Start Triggered via IPC (${config.activeGame})`);
  };

  const [newsLastUpdatedAt, setNewsLastUpdatedAt] = useState<number | null>(
    null,
  );
  const [isNewsRefreshing, setIsNewsRefreshing] = useState(false);
  const [openedNews, setOpenedNews] = useState<{
    item: NewsItem;
    source: NewsSource;
  } | null>(null);
  const selectedNotice =
    openedNews?.source.game === config.activeGame &&
    openedNews.source.service === config.serviceChannel
      ? openedNews
      : null;
  if (openedNews && !selectedNotice) setOpenedNews(null);
  const handleNoticeClick = useCallback(
    (item: NewsItem, source: NewsSource) => {
      setOpenedNews({ item, source });
    },
    [],
  );

  const handleNewsOpenModeChange = useCallback(
    (mode: NewsOpenMode) => {
      setConfigState((prev) => ({
        ...prev,
        newsOpenMode: mode,
      }));
      void window.electronAPI?.setConfig(CONFIG_KEYS.NEWS_OPEN_MODE, mode);
    },
    [setConfigState],
  );

  useEffect(() => {
    if (!window.electronAPI) return;
    let isMounted = true;
    let requestSerial = 0;

    const load = async () => {
      const request = ++requestSerial;
      try {
        const lastUpdatedAt = await window.electronAPI.getNewsLastUpdatedAt();
        if (isMounted && request === requestSerial)
          setNewsLastUpdatedAt(lastUpdatedAt);
      } catch (error) {
        logger.error("Failed to read news refresh time:", error);
      }
    };

    const unsubscribe = window.electronAPI.onNewsUpdated(() => {
      void load();
    });
    void load();

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const handleManualNewsRefresh = useCallback(async () => {
    if (!window.electronAPI || isNewsRefreshing) return;

    setIsNewsRefreshing(true);
    try {
      await window.electronAPI.refreshAllNews();
    } catch (error) {
      logger.error("Failed to refresh news sections:", error);
    } finally {
      setIsNewsRefreshing(false);
    }
  }, [isNewsRefreshing]);

  const handleOnboardingFinish = () => {
    window.electronAPI?.setConfig(CONFIG_KEYS.SHOW_ONBOARDING, false);
  };

  const handleAddPatchReservation = useCallback(
    (res: Omit<AppConfig["patchReservations"][0], "id" | "createdAt">) => {
      const newRes = {
        ...res,
        id: Date.now().toString(),
        createdAt: new Date().toISOString(),
      };
      window.electronAPI.triggerPatchReservation(newRes);
    },
    [],
  );

  const handleRemovePatchReservation = useCallback((id: string) => {
    window.electronAPI.deletePatchReservation(id);
  }, []);

  const handleAddRenewedPatchReservation = useCallback(
    (res: RenewedPatchReservationInput) =>
      window.electronAPI.triggerRenewedPatchReservation({
        ...res,
        id: `renewed_${Date.now()}`,
        createdAt: new Date().toISOString(),
      } as RenewedPatchReservation),
    [],
  );

  const handleRemoveRenewedPatchReservation = useCallback(
    (id: string) => window.electronAPI.deleteRenewedPatchReservation(id),
    [],
  );

  const handleSilentPatchNotificationToggle = useCallback(
    (enabled: boolean) => {
      window.electronAPI.setConfig(
        CONFIG_KEYS.SILENT_PATCH_NOTIFICATION,
        enabled,
      );
    },
    [],
  );

  const handleTerminateAfterPatchToggle = useCallback((enabled: boolean) => {
    window.electronAPI.setConfig(CONFIG_KEYS.TERMINATE_AFTER_PATCH, enabled);
  }, []);

  // --- Auto Scaling Logic (Scale-to-Fit) ---
  const BASE_WIDTH = 1440;
  const BASE_HEIGHT = 960;
  const TITLE_BAR_HEIGHT = 32;
  const [scale, setScale] = useState(() => {
    // Initial calculation to prevent 1.0 -> actual_scale flicker
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;
    const widthRatio = windowWidth / BASE_WIDTH;
    const heightRatio = windowHeight / BASE_HEIGHT;
    return Math.min(widthRatio, heightRatio);
  });

  useEffect(() => {
    const updateScale = () => {
      const windowWidth = window.innerWidth;
      const windowHeight = window.innerHeight;

      // Calculate ratios for both dimensions
      const widthRatio = windowWidth / BASE_WIDTH;
      const heightRatio = windowHeight / BASE_HEIGHT;

      // Use the smaller ratio to ensure UI fits within the window
      const newScale = Math.min(widthRatio, heightRatio);
      setScale(newScale);

      // Sync CSS variable for modals and other floating elements
      document.documentElement.style.setProperty(
        "--app-scale",
        newScale.toString(),
      );
      const frameTop = (windowHeight - BASE_HEIGHT * newScale) / 2;
      document.documentElement.style.setProperty(
        "--app-modal-overlay-top",
        `${frameTop + TITLE_BAR_HEIGHT * newScale}px`,
      );
    };

    updateScale();
    window.addEventListener("resize", updateScale);
    return () => {
      window.removeEventListener("resize", updateScale);
      document.documentElement.style.removeProperty("--app-modal-overlay-top");
    };
  }, []);

  return (
    <>
      {TEST_CRASH_MODE !== "NONE" && <TestCrashComponent />}
      <OnboardingModal
        isOpen={config.showOnboarding}
        onFinish={handleOnboardingFinish}
      />

      <MigrationModal
        isOpen={isMigrationModalOpen}
        onConfirm={handleMigrationConfirm}
        onCancel={handleMigrationCancel}
      />

      <KakaoStarterUacModal
        isOpen={isKakaoStarterUacModalOpen}
        onConfirm={handleKakaoStarterUacConfirm}
        onDecline={handleKakaoStarterUacDecline}
      />

      <KakaoStarterMigrationModal
        request={kakaoStarterMigrationRequest}
        onInstall={handleOpenKakaoStarterInstaller}
        onUninstallDaum={handleUninstallDaumGameStarter}
        onClose={handleCloseKakaoStarterMigration}
      />

      <KakaoMaintenanceModal
        info={kakaoMaintenanceInfo}
        onClose={() => setKakaoMaintenanceInfo(null)}
      />

      <FontMigrationModal
        isOpen={isFontMigrationOpen}
        onConfirm={handleFontMigrationConfirm}
        onCancel={() => setIsFontMigrationOpen(false)}
        isGameRunning={isFontMigrationBlockedByRunningGame}
      />

      {isChangelogOpen && (
        <ChangelogModal
          changelogs={changelogs}
          oldVersion={versionRange.old}
          newVersion={versionRange.new}
          onClose={() => setIsChangelogOpen(false)}
        />
      )}

      <UpdateModal
        isOpen={isUpdateModalOpen}
        version={"version" in updateState ? updateState.version || "" : ""}
        status={updateState}
        onUpdate={handleUpdateClick}
        onInstall={handleInstallClick}
        onClose={handleUpdateDismiss}
      />

      <GamePathDiagnosticModal
        isOpen={gamePathModalState !== null}
        mode={gamePathModalState?.mode ?? "missing"}
        serviceId={gamePathModalState?.serviceId ?? config.serviceChannel}
        gameId={gamePathModalState?.gameId ?? config.activeGame}
        diagnostics={gamePathModalState?.diagnostics ?? null}
        busy={gamePathModalState?.busy ?? false}
        errorMessage={gamePathModalState?.errorMessage}
        highlightManual={gamePathModalState?.highlightManual ?? false}
        showRegistrySyncConfirm={
          gamePathModalState?.showRegistrySyncConfirm ?? false
        }
        showRegistryRegisterConfirm={
          gamePathModalState?.showRegistryRegisterConfirm ?? false
        }
        selection={gamePathModalState?.selection}
        selectionApplyResult={gamePathModalState?.selectionApplyResult}
        registryDeleteTarget={gamePathModalState?.registryDeleteTarget}
        manualSaveToastId={gamePathModalState?.manualSaveToastId}
        registrySaveToastId={gamePathModalState?.registrySaveToastId}
        onClose={handleGamePathModalClose}
        onContextChange={handleGamePathContextChange}
        onUsePath={handleUseGamePath}
        onClearPath={() => void handleClearGamePath()}
        onManualSelect={handleManualGamePathSelect}
        onApplyTargets={(targetIds) =>
          void handleApplyGamePathTargets(targetIds)
        }
        onCloseSelection={handleGamePathSelectionClose}
        onRegistryDeleteRequest={handleGamePathRegistryDeleteRequest}
        onRegistryDeleteConfirmClose={handleGamePathRegistryDeleteConfirmClose}
        onConfirmDeleteRegistryTarget={() =>
          void handleDeleteGamePathRegistryTarget()
        }
        onRegistrySyncConfirmClose={handleGamePathConflictConfirmClose}
        onRegistryRegisterRequest={handleGamePathRegistryRegisterRequest}
        onRegistryRegisterConfirmClose={
          handleGamePathRegistryRegisterConfirmClose
        }
        onKeepLauncherConfig={() =>
          void handleResolveGamePathConflict("launcher-config-only")
        }
        onSyncRegistry={() =>
          void handleResolveGamePathConflict("sync-registry")
        }
        onConfirmRegisterRegistry={() => void handleRegisterGamePath()}
        onInstall={
          gamePathModalState?.mode === "missing"
            ? handleGamePathInstall
            : undefined
        }
      />

      <SettingActionsContext.Provider value={toolActions}>
        <GameDisplayContext.Provider
          value={{
            activeGame: config.activeGame,
            visibleGames: config.visibleGames,
            poe1Theme,
            poe2Theme,
          }}
        >
          <SettingsModal
            isOpen={settingsOpen}
            covered={settingsCovered}
            onClose={closeSettings}
            initialSettingId={reservationSettingId ?? settingsFocusId}
          />
        </GameDisplayContext.Provider>
      </SettingActionsContext.Provider>

      {isQuickToolsOpen && (
        <QuickToolsModal
          tools={quickTools}
          shortcuts={webShortcuts}
          game={config.activeGame}
          service={config.serviceChannel}
          onClose={() => setIsQuickToolsOpen(false)}
          onSave={async (ids, entries) => {
            if (entries) await window.electronAPI.saveQuickTools(ids, entries);
            else await window.electronAPI.setConfig("quickToolIds", ids);
          }}
        />
      )}

      <PatchFixModal
        isOpen={patchModalState.isOpen}
        mode={patchModalState.mode}
        gameId={patchModalState.gameId}
        serviceId={patchModalState.serviceId}
        progress={patchModalState.progress}
        autoStart={patchModalState.autoStart}
        onConfirm={handlePatchConfirm}
        onCancel={handlePatchCancel}
        onClose={handlePatchClose}
      />

      {isEventNotificationOpen && (
        <EventNotificationModal
          onClose={() => setIsEventNotificationOpen(false)}
          preferences={config.eventNotifications}
          onSave={(preferences) =>
            window.electronAPI.setConfig("eventNotifications", preferences)
          }
        />
      )}
      {/* Modal: Patch Reservation */}
      <PatchReservationModal
        isOpen={isPatchReservationOpen}
        covered={!!reservationSettingId}
        reservations={config.patchReservations}
        renewedReservations={config.renewedPatchReservations || []}
        activeGame={config.activeGame}
        activeService={config.serviceChannel}
        silentNotification={config.silentPatchNotification}
        terminateAfterPatch={config.terminateAfterPatch}
        onSilentToggle={handleSilentPatchNotificationToggle}
        onTerminateAfterPatchToggle={handleTerminateAfterPatchToggle}
        onAdd={handleAddPatchReservation}
        onDelete={handleRemovePatchReservation}
        onAddRenewed={handleAddRenewedPatchReservation}
        onDeleteRenewed={handleRemoveRenewedPatchReservation}
        onClose={() => setIsPatchReservationOpen(false)}
        onNavigateToSetting={setReservationSettingId}
        launcherConfig={{
          autoLaunch: config.autoLaunch,
          closeAction: config.closeAction,
          autoFixPatchError: config.autoFixPatchError,
          skipDaumGameStarterUac: config.skipDaumGameStarterUac,
          serviceChannel: config.serviceChannel,
        }}
      />

      <FontManagerModal
        isVisible={isFontModalOpen}
        onClose={() => setIsFontModalOpen(false)}
        gameId={config.activeGame}
        onOpenCatalog={() => setIsFontCatalogOpen(true)}
        fontForceApplyState={config.fontForceApplyState}
      />

      <FontCatalogModal
        isVisible={isFontCatalogOpen}
        onClose={() => setIsFontCatalogOpen(false)}
        onFontInstalled={() => {
          // 폰트 설치 시 UI 갱신 유도
        }}
      />

      <NoticeModal
        article={selectedNotice}
        onClose={() => setOpenedNews(null)}
      />

      {isForcedRepairOpen && repairVersionInfo && (
        <ForcedRepairModal
          key={`${repairVersionInfo.revision}`}
          isOpen={isForcedRepairOpen}
          gameId={repairVersionInfo.gameId}
          serviceId={repairVersionInfo.serviceId}
          versionInfo={repairVersionInfo}
          onCancel={() => setIsForcedRepairOpen(false)}
          onConfirm={handleForcedRepairConfirm}
        />
      )}

      {/* Scalable UI Content */}
      <div
        className="app-scaler"
        style={{
          transform: `scale(${scale})`,
          width: `${BASE_WIDTH}px`,
          height: `${BASE_HEIGHT}px`,
          transformOrigin: "center center",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          zIndex: 10,
          flexShrink: 0,
          backgroundColor: "#000",
        }}
      >
        <GameBackground
          game={config.activeGame}
          cache={config.themeCache}
          ready={isConfigLoaded}
          frameHeight={BASE_HEIGHT * scale}
        />
        {/* 1. Top Title Bar (Outside Frame, High Z-Index) */}
        <TitleBar
          title={appTitle}
          showUpdateIcon={
            updateState.state === "available" ||
            updateState.state === "requesting" ||
            updateState.state === "downloading" ||
            updateState.state === "downloaded" ||
            updateState.state === "error"
          }
          onUpdateClick={() => setIsUpdateModalOpen(true)}
          devMode={config.dev_mode}
          debugConsole={config.debug_console}
          operationalNotifications={operationalNotifications}
          onOperationalNotificationClick={handleOperationalNotificationClick}
        />

        {/* 2. Main Content Frame */}
        <div
          className="app-main-content"
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            position: "relative",
            zIndex: 10,
            minHeight: 0 /* Force flex constraints */,
            overflow: "hidden" /* Clip any runaway contents */,
            paddingTop:
              "32px" /* Ensure content starts below absolute TitleBar */,
          }}
        >
          {/* Gothic Top Frame Decorations (Now Inside Main Content) */}
          <div
            className={`frame-decoration top-center ${
              isTopCenterTitlebarHovered ? "titlebar-hover" : ""
            }`}
          >
            {/* Blue Fire Overlay (Localized Ripple) */}
            <div className="top-center-blue" />
            {/* Interactive Hit Zone for Blue Fire (Top Central Demon) */}
            <div className="top-center-trigger" />
          </div>
          <div className="frame-decoration top-left"></div>
          <div className="frame-decoration top-right"></div>

          <div className="app-layout">
            {/* === Left Panel: Controls (400px width) === */}
            <div className="left-panel">
              {/* Section A: Game Selector (Top) */}
              <div style={{ marginTop: "10px" }}>
                <GameSelector
                  visibleGames={config.visibleGames}
                  activeGame={config.activeGame}
                  onGameChange={handleGameChange}
                  poe1Theme={poe1Theme}
                  poe2Theme={poe2Theme}
                />
              </div>

              {/* Section B: Menu Area (Middle) - Flex Grow */}
              <div
                className="middle-menu-area"
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "flex-start" /* Top align */,
                  alignItems: "flex-start" /* Left align */,
                  paddingTop: "40px" /* Some top spacing */,
                  paddingLeft: "20px" /* Small padding for left alignment */,
                  paddingRight: "20px" /* Symmetric padding */,
                }}
              >
                <SupportLinks
                  repair={repairTool}
                  tools={menuTools}
                  editDisabled={!isConfigLoaded}
                  onEdit={() => setIsQuickToolsOpen(true)}
                  onOpenSetting={openSettingsWithFocus}
                />
              </div>

              {/* Section C: Game Start & Company Logos (Bottom) */}
              <div className="bottom-controls">
                <div style={{ width: "340px", marginBottom: "4px" }}>
                  <ServiceChannelSelector
                    gameStatus={activeGameStatus}
                    onChannelChange={handleChannelChange}
                    onSettingsClick={() => setIsSettingsOpen(true)}
                  />
                </div>

                {/* Official Links (Homepage/Trade) */}
                <OfficialLinkButtons
                  activeGame={config.activeGame}
                  serviceChannel={config.serviceChannel}
                />

                {/* [SteamDeck] lsfg-vk 프레임 생성 토글 (게임 재실행 시 적용) */}
                {isSteamDeck && (
                  <button
                    onClick={() =>
                      window.electronAPI?.setConfig(
                        "lsfgEnabled",
                        !(config.lsfgEnabled === true),
                      )
                    }
                    title="Lossless Scaling(lsfg-vk) 프레임 생성 — 변경 후 게임을 다시 실행하면 적용됩니다"
                    style={{
                      width: "340px",
                      margin: "4px 0",
                      padding: "6px 12px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                      background:
                        config.lsfgEnabled === true
                          ? "var(--theme-accent)"
                          : "rgba(0, 0, 0, 0.45)",
                      color: config.lsfgEnabled === true ? "#000" : "#ddd",
                      border: "1px solid var(--theme-accent)",
                      borderRadius: "6px",
                      fontSize: "13px",
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                      style={{ flexShrink: 0 }}
                    >
                      <circle cx="8.2" cy="7.2" r="3.9" />
                      <polygon points="4.6,6.4 0.8,7.6 4.7,8.9" />
                      <path d="M4.4 12.6c1.6 1.1 3.7 1.7 6 1.7 2.8 0 5.9-.9 8.3-2.5l3.2-2.1c.6 1 .9 2.2.9 3.4 0 4.4-4.4 7.4-10.4 7.4-5 0-8.9-2.5-9.6-6.2z" />
                      <circle
                        cx="9.4"
                        cy="6.4"
                        r="0.9"
                        fill="rgba(0,0,0,0.55)"
                      />
                    </svg>
                    프레임 생성 {config.lsfgEnabled === true ? "ON" : "OFF"}
                  </button>
                )}

                {/* [SteamDeck] PoE1 무음 모드 — 필터 알림음만 남기고 음향을
                    꺼서 성능 향상 (production_Config.ini 편집, 재실행 시 적용) */}
                {isSteamDeck && config.activeGame === "POE1" && (
                  <button
                    onClick={() =>
                      window.electronAPI?.setConfig(
                        "poe1QuietSoundEnabled",
                        !(config.poe1QuietSoundEnabled === true),
                      )
                    }
                    title="게임 음향을 꺼서 성능을 올립니다 (아이템 필터 알림음만 유지) — 변경 후 게임을 다시 실행하면 적용됩니다"
                    style={{
                      width: "340px",
                      margin: "4px 0",
                      padding: "6px 12px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                      background:
                        config.poe1QuietSoundEnabled === true
                          ? "var(--theme-accent)"
                          : "rgba(0, 0, 0, 0.45)",
                      color:
                        config.poe1QuietSoundEnabled === true ? "#000" : "#ddd",
                      border: "1px solid var(--theme-accent)",
                      borderRadius: "6px",
                      fontSize: "13px",
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                      style={{ flexShrink: 0 }}
                    >
                      {/* 스피커 본체 */}
                      <path d="M3 9v6h4l5 4.5v-15L7 9H3z" />
                      {config.poe1QuietSoundEnabled === true ? (
                        /* 음소거 X */
                        <path
                          d="M15.5 9.5l5 5m0-5l-5 5"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          fill="none"
                        />
                      ) : (
                        /* 음파 */
                        <path
                          d="M15.5 8.5a5 5 0 010 7M18 6a9 9 0 010 12"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          fill="none"
                        />
                      )}
                    </svg>
                    무음 모드(필터음만){" "}
                    {config.poe1QuietSoundEnabled === true ? "ON" : "OFF"}
                  </button>
                )}

                <GameStartButton
                  onClick={handleGameStart}
                  label={gameStartButtonLabel}
                  disabled={isButtonDisabled}
                  className={isButtonDisabled ? "disabled" : ""}
                  style={
                    isButtonDisabled
                      ? {
                          opacity: 0.5,
                          cursor: "not-allowed",
                          pointerEvents: "none",
                        }
                      : {}
                  }
                />

                {/* Progress Info Message */}
                <div
                  className={
                    shouldShowGamePathManualPrompt
                      ? "active-status-message with-action"
                      : "active-status-message"
                  }
                  style={{
                    height: "20px",
                    marginTop: "2px",
                    marginBottom: "2px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--theme-accent)",
                    fontSize: "13px",
                    fontWeight: 500,
                    textShadow: "0 1px 2px rgba(0,0,0,0.5)",
                    opacity: activeStatusMessage ? 1 : 0,
                    transition: "opacity 0.3s ease-in-out",
                  }}
                >
                  {shouldShowGamePathManualPrompt ? (
                    <>
                      <span>이미 게임이 설치되어 있나요?</span>
                      <button
                        type="button"
                        className="status-manual-path-button"
                        onClick={() =>
                          void openGamePathModal(
                            "missing",
                            config.serviceChannel,
                            config.activeGame,
                            { highlightManual: true },
                          )
                        }
                      >
                        수동 설정
                      </button>
                    </>
                  ) : (
                    activeStatusMessage || " "
                  )}
                </div>

                {/* Company Logos - Removed and moved to Service Channel Dropdown */}
                <div className="company-logos" style={{ display: "none" }} />
              </div>
            </div>

            {/* === Right Panel: Content Area === */}
            <div className="right-panel">
              <div className="news-refresh-toolbar">
                <PromotionStatus
                  activeGame={config.activeGame}
                  serviceChannel={config.serviceChannel}
                  showOtherGameDrops={
                    config.eventNotifications?.highlights
                      ?.showOtherGameDrops === true
                  }
                />
                <div className="news-open-mode-panel">
                  <span className="news-open-mode-label">게시글 보기:</span>
                  <div
                    className="news-open-mode-toggle"
                    role="group"
                    aria-label="게시글 열기 방식"
                  >
                    {NEWS_OPEN_MODE_OPTIONS.map((option) => (
                      <BoardTooltip
                        key={option.mode}
                        trigger={(id) => (
                          <button
                            className={`news-open-mode-button ${
                              currentNewsOpenMode === option.mode
                                ? "active"
                                : ""
                            }`}
                            onClick={() =>
                              handleNewsOpenModeChange(option.mode)
                            }
                            aria-describedby={id}
                            aria-label={option.label}
                            aria-pressed={currentNewsOpenMode === option.mode}
                            type="button"
                          >
                            <span className="material-symbols-outlined">
                              {option.icon}
                            </span>
                          </button>
                        )}
                      >
                        <strong>{option.label}</strong>
                        <span>{option.description}</span>
                      </BoardTooltip>
                    ))}
                  </div>
                </div>
                <BoardTooltip
                  trigger={(id) => (
                    <button
                      type="button"
                      className="news-keyword-shortcut"
                      aria-describedby={id}
                      onClick={() =>
                        openSettingsWithFocus(NEWS_KEYWORD_CONFIG_KEY)
                      }
                    >
                      <span
                        className="material-symbols-outlined"
                        aria-hidden="true"
                      >
                        sell
                      </span>
                      관심 키워드
                    </button>
                  )}
                >
                  <strong>관심 키워드</strong>
                  <span>
                    게시글 제목 강조와 새 글 Windows 알림을 설정합니다.
                  </span>
                </BoardTooltip>
                <div className="news-refresh-status-panel">
                  <span className="news-refresh-toolbar-time">
                    {formatNewsRefreshTime(newsLastUpdatedAt)}
                  </span>
                  <BoardTooltip
                    trigger={(id) => (
                      <button
                        className="news-refresh-toolbar-button"
                        onClick={handleManualNewsRefresh}
                        disabled={isNewsRefreshing}
                        aria-describedby={id}
                        aria-label="전체 게시판 새로고침"
                        type="button"
                      >
                        <span
                          className={`material-symbols-outlined ${
                            isNewsRefreshing ? "spinning" : ""
                          }`}
                        >
                          refresh
                        </span>
                      </button>
                    )}
                  >
                    <strong>전체 게시판 새로고침</strong>
                    <span>
                      {isNewsRefreshing
                        ? "새 글을 확인하고 있습니다."
                        : "공지사항, 패치노트, 이벤트의 새 글을 확인합니다."}
                    </span>
                  </BoardTooltip>
                </div>
              </div>
              <NewsDashboard
                activeGame={config.activeGame}
                serviceChannel={config.serviceChannel}
                openMode={currentNewsOpenMode}
                initialCount={config.newsInitialCount}
                loadMoreCount={config.newsLoadMoreCount}
                keywordPreferences={config.newsKeywordPreferences}
                onItemClick={handleNoticeClick}
                visibilityBlocked={Boolean(
                  config.showOnboarding ||
                  isQuickToolsOpen ||
                  isSettingsOpen ||
                  isFontModalOpen ||
                  isFontCatalogOpen ||
                  isUpdateModalOpen ||
                  isMigrationModalOpen ||
                  isKakaoStarterUacModalOpen ||
                  kakaoStarterMigrationRequest ||
                  kakaoMaintenanceInfo ||
                  isFontMigrationOpen ||
                  isChangelogOpen ||
                  gamePathModalState ||
                  patchModalState.isOpen ||
                  isEventNotificationOpen ||
                  isPatchReservationOpen ||
                  selectedNotice ||
                  isForcedRepairOpen,
                )}
              />
            </div>
          </div>

          {/* Footer Section (Button + Image Separation) */}
          <div className="footer-section">
            {/* 1. Background Image Wrapper (Clipped) */}
            <div className="footer-bg-wrapper">
              <img
                src={bannerBottom}
                className="footer-bg-image"
                alt="Footer Banner"
              />
            </div>

            {/* 2. Content Overlay (Text & Icon) */}
            <div className="footer-content">
              <span className="credits-text">Powered by NERDHEAD LAB</span>
              <a
                href={SUPPORT_URLS.GITHUB_REPO}
                target="_blank"
                className="github-link"
              >
                <img
                  src={iconGithub}
                  className="github-icon"
                  alt="GitHub Repo"
                />
              </a>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export default App;
