import type { GameVisibility } from "./game-visibility";
import type { FilterPanelAPI } from "./item-filters";
import type { NewsKeywordPreferences } from "./news-keywords";
import type {
  EventNotificationPreferences,
  PromotionDismissRequest,
  PromotionDismissResult,
  PromotionSnapshot,
} from "./promotions";
import type { WebShortcut, ShortcutCheck } from "./web-shortcuts";

export const CONFIG_CATEGORIES = [
  "Info",
  "General",
  "Game",
  "Appearance",
  "Patch",
  "Debug",
  "Performance",
  "Display",
] as const;

export type ConfigCategory = (typeof CONFIG_CATEGORIES)[number];

export interface ConfigDefinition {
  key: string;
  name: string;
  category: ConfigCategory;
  description: string;
}

export type NewsOpenMode = "inline" | "modal";
export const SERVICE_CHANNELS = ["Kakao Games", "GGG"] as const;
export type ServiceChannel = (typeof SERVICE_CHANNELS)[number];
export const ACTIVE_GAMES = ["POE1", "POE2"] as const;
export type ActiveGame = (typeof ACTIVE_GAMES)[number];
export type GameInstallPaths = Record<
  ServiceChannel,
  Record<ActiveGame, string>
>;

export interface GameInstallPathConflictResolution {
  configPath: string;
  registryPath: string;
  resolvedAt: number;
}

export type GameInstallPathConflictResolutions = Record<
  ServiceChannel,
  Record<ActiveGame, GameInstallPathConflictResolution | null>
>;

export interface LauncherPrompt {
  id: number;
  kind: "save" | "update" | "minimize" | "close";
  accent?: string;
  expiresAt: number;
}
export type LauncherPromptAction = "confirm" | "cancel" | "never";

export interface AppConfig {
  [key: string]: unknown;
  serviceChannel: ServiceChannel;
  activeGame: ActiveGame;
  dev_mode: boolean;
  debug_console: boolean;
  themeCache: Partial<
    Record<
      "POE1" | "POE2",
      {
        text: string;
        accent: string;
        footer: string;
        hash: string;
        assetPath?: string;
      }
    >
  >;
  autoFixPatchError: boolean;
  autoGameStartAfterFix: boolean;
  backupPatchFiles: boolean;
  autoLaunch: boolean;
  launcherAutoUpdate: boolean;
  startMinimized: boolean;
  closeAction: "minimize" | "close";
  quitOnGameStart: boolean;
  /** @deprecated Only read to recognize users who completed the original guide. */
  showOnboarding?: boolean;
  onboardingGuideVersions: Record<string, number> | null;
  newsOpenMode: NewsOpenMode;
  newsInitialCount: number;
  newsLoadMoreCount: number;
  newsKeywordPreferences: NewsKeywordPreferences;
  visibleGames: GameVisibility;
  showGameNameOnButton: boolean;
  webShortcuts: WebShortcut[];
  quickToolIds: string[];
  eventNotifications: EventNotificationPreferences;
  twitchRewardCheckEnabled: boolean;
  twitchRewardCheckMode: "periodic" | "game-start";
  /**
   * - "resource-saving": Optimization Mode (Background Scan OFF)
   * - "always-on": High Performance Mode (Background Scan ON)
   * Default: "resource-saving"
   */
  processWatchMode: "resource-saving" | "always-on";
  launcherVersion: string;
  aggressivePatchMode: boolean;
  skipDaumGameStarterUac: boolean;
  hideUacBypassSuggestion: boolean;
  hardwareAcceleration: boolean;
  autoResolution: boolean;
  resolutionMode: "1440x960" | "1080x720" | "fullscreen";
  // Account Caching
  askToSaveKakaoLogin: boolean;
  kakaoAccountId?: string;
  gggAccountId?: string;

  // Version Tracking
  knownGameVersions: Record<
    string, // Key: "${gameId}_${serviceId}"
    LocalGameVersion
  >;

  // Game installation paths cached by service/game after registry discovery.
  gameInstallPaths: GameInstallPaths;
  gameInstallPathConflictResolutions: GameInstallPathConflictResolutions;

  // Remote Theme Settings
  remoteThemeSettings: {
    autoApply: boolean;
    selectedThemes: Record<"POE1" | "POE2", string | "auto">;
    lastSync?: number; // 24h caching timestamp
    lastModified?: string; // For themes.json caching
  };
  patchReservations: PatchReservation[];
  renewedPatchReservations: RenewedPatchReservation[];
  silentPatchNotification: boolean;
  terminateAfterPatch: boolean;
  /**
   * Service specific applied font IDs.
   * Key: ServiceChannel ("Kakao Games", "GGG")
   * Value: Font ID (UUID)
   */
  appliedFonts?: Record<string, string>;
  /**
   * 커스텀 폰트 크기 보정 (%). 범위 50~150, 기본 100.
   * 게임 본체 폰트 metrics를 100% 기준으로 비례 조정한다.
   * (scratch/font-mutation-analysis.md 9.4)
   */
  fontScaleNoto?: number;
  fontScaleSpoqa?: number;
  /**
   * 마지막으로 폰트를 설치한 변조 스키마 버전 (FONT_MUTATION_SCHEMA).
   * 미설정이면 구버전(1)으로 간주. 설치된 폰트가 없으면 의미 없음.
   */
  fontMutationSchema?: number;
  /** 마지막으로 확인한 실행 파일별 Windows 폰트 정책. 명령의 입력/원본이 아닌 표시 캐시. */
  fontForceApplyState: FontForceApplyState;
}

export interface GameLaunchContext {
  gameId: AppConfig["activeGame"];
  serviceId: AppConfig["serviceChannel"];
}

export type GameInstallPathVerificationStatus =
  "valid" | "missing" | "unknown" | "not-checked";

export type GameInstallPathRegistryState =
  "found" | "key-missing" | "value-missing" | "value-empty" | "read-failed";

export type GameInstallPathConfigState =
  "found" | "empty" | "context-unavailable";

export type GameInstallPathTargetId =
  "registry-primary" | "registry-compatibility" | "config";

export type GameInstallPathRegistryTargetId = Exclude<
  GameInstallPathTargetId,
  "config"
>;

export type GameInstallPathTargetSnapshot =
  | {
      readonly targetId: GameInstallPathRegistryTargetId;
      readonly currentPath: string | null;
      readonly registryState: GameInstallPathRegistryState;
    }
  | {
      readonly targetId: "config";
      readonly currentPath: string | null;
    };

export type GameInstallPathTargetApplyStatus =
  "applied" | "unchanged" | "failed";

export type GameInstallPathTargetApplyFailureCode =
  | "target-not-allowed"
  | "invalid-snapshot"
  | "install-path-empty"
  | "install-path-invalid"
  | "install-path-check-failed"
  | "target-read-failed"
  | "target-changed"
  | "selection-invalidated"
  | "context-unavailable"
  | "mutation-failed"
  | "readback-failed";

export type GameInstallPathTargetApplyResult =
  | {
      readonly targetId: GameInstallPathTargetId;
      readonly status: Exclude<GameInstallPathTargetApplyStatus, "failed">;
      readonly path: string;
    }
  | {
      readonly targetId: GameInstallPathTargetId;
      readonly status: "failed";
      readonly code: GameInstallPathTargetApplyFailureCode;
      readonly retryable: boolean;
    };

export type GameInstallPathSelectionTargetDisabledReason =
  "target-read-failed" | "target-completed";

export interface GameInstallPathSelectionTargetDescriptor {
  readonly targetId: GameInstallPathTargetId;
  readonly currentPath: string | null;
  readonly selectedByDefault: boolean;
  readonly completed: boolean;
  readonly disabled: boolean;
  readonly disabledReason?: GameInstallPathSelectionTargetDisabledReason;
  readonly registryPath?: string;
  readonly registryValueName?: string;
}

export interface GameInstallPathSelectionDescriptor {
  readonly selectionId: string;
  readonly serviceId: AppConfig["serviceChannel"];
  readonly gameId: AppConfig["activeGame"];
  readonly path: string;
  readonly targets: readonly GameInstallPathSelectionTargetDescriptor[];
}

export type GameInstallPathSelectionResult =
  | {
      readonly ok: true;
      readonly status: "selected";
      readonly selection: GameInstallPathSelectionDescriptor;
    }
  | {
      readonly ok: false;
      readonly status: "canceled";
    }
  | {
      readonly ok: false;
      readonly status: "invalid";
      readonly code:
        | "install-path-empty"
        | "install-path-invalid"
        | "install-path-check-failed";
      readonly verification: "missing" | "unknown";
    }
  | {
      readonly ok: false;
      readonly status: "unavailable";
      readonly code: "selection-id-unavailable";
    };

export interface GameInstallPathSelectionApplyRequest {
  readonly selectionId: string;
  readonly targetIds: readonly GameInstallPathTargetId[];
}

export type GameInstallPathSelectionBatchFailureCode =
  | "selection-not-found"
  | "selection-expired"
  | "selection-owner-mismatch"
  | "selection-busy"
  | "selection-invalidated"
  | "invalid-target-ids"
  | "duplicate-target-ids"
  | "target-not-allowed"
  | "target-completed";

export type GameInstallPathSelectionBatchResult =
  | {
      readonly ok: false;
      readonly overall: "failed";
      readonly failureCode: GameInstallPathSelectionBatchFailureCode;
      readonly results: readonly [];
      readonly retryableTargetIds: readonly [];
    }
  | {
      readonly ok: boolean;
      readonly overall: "partial" | "failed";
      readonly failureCode: "selection-invalidated";
      readonly results: readonly GameInstallPathTargetApplyResult[];
      readonly retryableTargetIds: readonly [];
    }
  | {
      readonly ok: boolean;
      readonly overall: "success" | "partial" | "failed";
      readonly results: readonly GameInstallPathTargetApplyResult[];
      readonly retryableTargetIds: readonly GameInstallPathTargetId[];
      readonly diagnostics: GameInstallPathDiagnostics;
      readonly selection: GameInstallPathSelectionDescriptor;
    };

export interface GameInstallPathRegistryTargetDeleteRequest {
  readonly targetId: GameInstallPathRegistryTargetId;
  readonly expectedPath: string;
}

export type GameInstallPathRegistryTargetDeleteFailureCode =
  | "target-not-allowed"
  | "expected-path-empty"
  | "target-changed"
  | "target-missing"
  | "target-read-failed"
  | "mutation-failed"
  | "readback-failed";

export type GameInstallPathRegistryTargetDeleteResult =
  | {
      readonly targetId: GameInstallPathRegistryTargetId;
      readonly status: "deleted" | "unchanged";
    }
  | {
      readonly targetId: GameInstallPathRegistryTargetId;
      readonly status: "failed";
      readonly code: GameInstallPathRegistryTargetDeleteFailureCode;
      readonly retryable: boolean;
    };

export interface GameInstallPathRegistryTargetDeleteActionResult {
  readonly ok: boolean;
  readonly source: "registry";
  readonly result: GameInstallPathRegistryTargetDeleteResult;
  readonly diagnostics: GameInstallPathDiagnostics;
}

export interface GameInstallPathConfigDiagnostic {
  source: "config";
  path: string | null;
  state: GameInstallPathConfigState;
  verification: GameInstallPathVerificationStatus;
  executablePath?: string;
  error?: string;
}

export interface GameInstallPathRegistryDiagnostic {
  source: "registry";
  path: string | null;
  state: GameInstallPathRegistryState;
  verification: GameInstallPathVerificationStatus;
  executablePath?: string;
  error?: string;
  registryPath: string;
  registryValueName: string;
  aggregateState: GameInstallPathRegistryAggregateState;
  candidates: GameInstallPathRegistryCandidateDiagnostic[];
}

export type GameInstallPathRegistryAggregateState =
  "valid" | "absent" | "invalid" | "unknown";

export interface GameInstallPathRegistryCandidateDiagnostic {
  readonly targetId: GameInstallPathRegistryTargetId;
  path: string | null;
  state: GameInstallPathRegistryState;
  verification: GameInstallPathVerificationStatus;
  executablePath?: string;
  error?: string;
  registryPath: string;
  registryValueName: string;
  isActive: boolean;
}

export interface GameInstallPathDiagnostics {
  serviceId: AppConfig["serviceChannel"];
  gameId: AppConfig["activeGame"];
  executableName: string;
  config: GameInstallPathConfigDiagnostic;
  registry: GameInstallPathRegistryDiagnostic;
  hasPathConflict: boolean;
  isPathConflictAcknowledged: boolean;
  recommendedSource: "config" | "registry" | null;
}

export type GameInstallPathConflictAction =
  "launcher-config-only" | "sync-registry";

export type GameInstallPathClearSource = "config" | "registry";

export interface GameInstallPathRegistryTarget {
  registryPath: string;
  registryValueName: string;
  expectedPath: string;
}

export interface GameInstallPathConflictTarget {
  readonly targetId: GameInstallPathRegistryTargetId;
  readonly expectedPath: string;
  readonly expectedConfigPath: string;
}

export interface GameInstallPathRegisterRequest {
  expectedConfigPath: string;
}

export type GameInstallPathSaveResult =
  | {
      ok: true;
      path: string;
      diagnostics: GameInstallPathDiagnostics;
    }
  | {
      ok: false;
      canceled?: boolean;
      path?: string;
      verification: GameInstallPathVerificationStatus;
      error?: string;
      diagnostics?: GameInstallPathDiagnostics;
    };

export type GameInstallPathClearResult =
  | {
      ok: true;
      source: GameInstallPathClearSource;
      diagnostics: GameInstallPathDiagnostics;
    }
  | {
      ok: false;
      source: GameInstallPathClearSource;
      error?: string;
      diagnostics?: GameInstallPathDiagnostics;
    };

export type GameInstallPathConflictResolveResult =
  | {
      ok: true;
      action: GameInstallPathConflictAction;
      path: string;
      diagnostics: GameInstallPathDiagnostics;
    }
  | {
      ok: false;
      action: GameInstallPathConflictAction;
      path?: string;
      verification: GameInstallPathVerificationStatus;
      error?: string;
      diagnostics?: GameInstallPathDiagnostics;
    };

export type GameInstallPathRegisterResult =
  | {
      ok: true;
      path: string;
      registryPath: string;
      registryValueName: string;
      diagnostics: GameInstallPathDiagnostics;
    }
  | {
      ok: false;
      path?: string;
      verification: GameInstallPathVerificationStatus;
      error?: string;
      diagnostics?: GameInstallPathDiagnostics;
    };

export type OperationalNotification = {
  id: string;
  title: string;
  message: string;
} & (
  | {
      level: "warn";
      tone: "amber";
      action: "open-game-path-diagnostic";
      contextKey: string;
      serviceId: AppConfig["serviceChannel"];
      gameId: AppConfig["activeGame"];
    }
  | {
      level: "info";
      tone: "blue";
      action: "open-setting";
      settingId: string;
      settingLabel: string;
    }
);

export interface PatchReservation {
  id: string; // 고유 ID (UUID 또는 timestamp)
  gameId: AppConfig["activeGame"];
  serviceId: AppConfig["serviceChannel"];
  targetTime: string; // ISO String
  createdAt: string; // 생성일시
  retryCount?: number; // [v45] 패치 시도 횟수 추적용
}

export interface RenewedPatchReservationBase {
  id: string;
  gameId: AppConfig["activeGame"];
  serviceId: AppConfig["serviceChannel"];
  createdAt: string;
  lastNotifiedVersion?: string;
  /** Failed checks remain visible across restarts; older reservations need no migration. */
  lastCheckFailure?: {
    scheduleFingerprint: string;
    checkedAt: number;
    message: string;
  };
}

export type RenewedPatchReservation =
  | (RenewedPatchReservationBase & {
      schedule:
        | { kind: "once-at"; at: string }
        | {
            kind: "once-range";
            startsAt: string;
            endsAt: string;
            intervalMinutes: number;
          };
      action:
        | { kind: "notify" }
        | { kind: "auto-update"; launchAfterUpdate: boolean };
    })
  | (RenewedPatchReservationBase & {
      schedule:
        | { kind: "daily"; localTime: string }
        | { kind: "weekly"; weekday: number; localTime: string };
      action:
        { kind: "notify"; onlyNewVersion: boolean } | { kind: "auto-update" };
    });

type WithoutRenewedRuntimeFields<T> = T extends unknown
  ? Omit<T, "id" | "createdAt" | "lastNotifiedVersion">
  : never;

export type RenewedPatchReservationInput =
  WithoutRenewedRuntimeFields<RenewedPatchReservation>;

export type RenewedPatchReservationCommandResult =
  | { ok: true }
  | {
      ok: false;
      reason: "invalid" | "duplicate" | "not-found" | "service-unavailable";
    };

export interface ThemeAssets {
  background: string;
  logo: string;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  assets: ThemeAssets;
  assetsHashes?: Partial<ThemeAssets>;
  startDate?: string;
  endDate?: string;
  isLocalTime?: boolean;
}

export interface ThemesRemoteData {
  poe1: ThemeDefinition[];
  poe2: ThemeDefinition[];
}

// Granular Status Codes for granular UI feedback
export type RunStatus =
  | "idle"
  | "uninstalled" // "게시판이나 공식 홈페이지를 통해 먼저 설치해주세요."
  | "install_check_blocked" // "설치 경로 확인이 차단되었습니다."
  | "preparing" // "실행 절차 준비"
  | "processing" // "실행 절차 진행 중"
  | "authenticating" // "지정 PC 확인"
  | "ready" // "게임실행 준비가 완료되었습니다!"
  | "running" // "게임 실행 중"
  | "stopping" // "게임 종료 중..." (3초 대기)
  | "error";

export interface GameStatusState {
  gameId: AppConfig["activeGame"];
  serviceId: AppConfig["serviceChannel"];
  status: RunStatus;
  authWindowVisible?: boolean;
  errorCode?: string;
  timestamp?: number;
  installPathHealth?: GameInstallPathHealth;
}

export type GameInstallationStatus = "installed" | "uninstalled" | "unknown";

export interface GameInstallPathRegistryAdvisory {
  state: Exclude<GameInstallPathRegistryAggregateState, "valid">;
}

export interface GameInstallPathHealth {
  installationStatus: GameInstallationStatus;
  checkedAt: number;
  verifiedPath?: string;
  registryAdvisory?: GameInstallPathRegistryAdvisory;
}

export interface FileProgress {
  fileName: string;
  status: "waiting" | "downloading" | "done" | "error";
  progress: number;
  error?: string;
}

export interface BackupMetadata {
  timestamp: string; // ISO Date String
  pid?: number;
  files: string[];
  version?: string;
}

export interface PatchProgress {
  status: "waiting" | "downloading" | "done" | "error";
  total: number;
  current: number;
  overallProgress: number; // New: Overall percentage
  files: FileProgress[]; // New: Detailed list
  // Legacy/Convenience helpers for single-file view (optional, can be derived)
  fileName?: string;
  progress?: number;
  error?: string;
}

export interface DebugLogPayload {
  type: string; // Allow dynamic types (e.g., "process_normal", "process_admin")
  content: string;
  isError: boolean;
  timestamp: number;
  typeColor?: string; // Hex color for the [TYPE] label
  textColor?: string; // Hex color for the content text
  priority?: number;
}

export interface FatalErrorPayload {
  errorDetails: string;
  occurredAt: number;
}

export type LauncherLogAvailability =
  | {
      status: "available";
      dateKey: string;
      segmentCount: number;
      totalBytes: number;
    }
  | { status: "missing"; dateKey: string }
  | { status: "invalid" | "unavailable" };

export type LauncherLogSaveResult =
  | { status: "saved" }
  | { status: "canceled" }
  | { status: "missing" }
  | { status: "failed" };

export interface ChangelogItem {
  version: string;
  date: string;
  body: string;
  htmlUrl: string;
}

export interface AccountUpdateData {
  status?: "logging-in" | "logging-out" | "checking" | "error";
  id?: string;
  loginRequired?: boolean;
}

/** A read-only snapshot, never part of AppConfig. */
export type KakaoAccountSummary = AccountUpdateData & {
  points?: number;
};

export interface RemoteFontItem {
  id: string; // 폰트 바이너리 해시 (SHA-256)
  fullNames: { [lang: string]: string };
  familyNames: { [lang: string]: string };
  fileName: string;
  previewPath: string; // preview/${id}.png
  fileSize: number;
  license: { [lang: string]: string };
  licenseUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomFontData {
  id: string; // UUID
  alias: string; // 폰트 표시명 (예: "내 커스텀 폰트")
  fileName: string; // "fake_spoqa.ttf"
  originalName: string; // 메타데이터 원본 이름
  previewDataUrl?: string; // 미리보기 이미지 Data URI (base64)
  previewVersion?: number; // 미리보기 스타일 버전
  createdAt: number;
  updatedAt: number;
  remoteSourceId?: string | null; // 원격 서버(Catalog) 출처 식별자 (중복 방지용)
}

export interface UnifiedFontData extends CustomFontData {
  appliedServices: string[];
  isUnknown?: boolean;
  isDefault: boolean;
}

/**
 * 시스템 스캔을 통해 발견된 외부 변조 폰트 정보
 */
export interface DetectedExternalFont {
  path: string;
  hash: string;
  sourceServices: string[]; // ["Kakao Games", "GGG"] 형태의 배열
  originalName: string; // 시스템에서 추출한 (변조된) 이름
  previewDataUrl: string; // 추출된 SVG 썸네일
}

/**
 * 가져오기 마법사에서 확정된 개별 폰트 처리 정보
 */
export interface ImportSelection {
  path: string;
  alias: string;
  originalName: string;
}

/**
 * 폰트 파일 분석 결과 메타데이터
 */
export interface FontMetadata {
  id: string;
  originalName: string;
  fullNames: { [lang: string]: string };
  familyNames: { [lang: string]: string };
  previewDataUrl?: string;
  isKrSupported: boolean;
}

export type FontForceApplyTarget = "PathOfExile_KG.exe" | "PathOfExile.exe";
export type FontForceApplyState = Record<FontForceApplyTarget, boolean | null>;
export interface FontForceApplyPolicy {
  state: FontForceApplyState;
  errors: Partial<Record<FontForceApplyTarget, string>>;
}
export interface FontForceApplyUpdateResult extends FontForceApplyPolicy {
  error?: string;
  cancelled?: boolean;
}

export interface FontAPI {
  getForceApplyPolicy: () => Promise<FontForceApplyPolicy>;
  setForceApplyPolicy: (
    enabled: boolean,
  ) => Promise<FontForceApplyUpdateResult>;
  getFonts: () => Promise<CustomFontData[]>;
  getUnifiedFonts: () => Promise<UnifiedFontData[]>;
  pickFontFile: () => Promise<string | null>;
  readFile: (filePath: string) => Promise<string | null>;
  analyzeFile: (filePath: string) => Promise<FontMetadata>;
  addFont: (
    filePath: string,
    previewDataUrl?: string,
    customAlias?: string,
    remoteSourceId?: string | null,
  ) => Promise<CustomFontData>;
  removeFont: (id: string) => Promise<void>;
  updateAlias: (id: string, newAlias: string) => Promise<void>;
  applyBatch: (assignments: Record<string, string | null>) => Promise<void>;
  reapply: () => Promise<void>;
  checkMigration: () => Promise<{ prompt: boolean }>;
  completeMigration: () => Promise<void>;
  downloadRemote: (
    item: RemoteFontItem,
    customAlias?: string,
  ) => Promise<boolean>;
  openCustomFontsFolder: () => Promise<void>;
  getCatalog: () => Promise<RemoteFontItem[]>;
  syncCatalog: (force?: boolean) => Promise<void>;
  onFontUpdated: (callback: () => void) => () => void;
  onDownloadProgress: (
    callback: (data: { id: string; progress: number }) => void,
  ) => () => void;
  importExternalFont: (service: string) => Promise<boolean>; // Legacy (UI cleanup needed later)
  cleanupExternalFont: (service: string) => Promise<void>;
  // [Interactive Wizard APIs]
  detectExternalFontsDetail: () => Promise<DetectedExternalFont[]>;
  importSelectedExternalFonts: (selection: ImportSelection[]) => Promise<void>;
}

export interface RevalidateThemeColorsEventDetail {
  game: "POE1" | "POE2";
  assetPath: string;
}

export interface ElectronAPI extends FilterPanelAPI {
  dismissPromotion: (
    request: PromotionDismissRequest,
  ) => Promise<PromotionDismissResult>;
  getPromotions: () => Promise<PromotionSnapshot>;
  onPromotionsUpdated: (
    callback: (snapshot: PromotionSnapshot) => void,
  ) => () => void;
  getAllChangelogs: () => Promise<ChangelogItem[]>;
  onShowChangelog?: (
    callback: (
      data:
        | ChangelogItem[]
        | {
            changelogs: ChangelogItem[];
            oldVersion?: string;
            newVersion?: string;
          },
    ) => void,
  ) => () => void;

  triggerGameStart: (context: GameLaunchContext) => void;
  getGameInstallPathDiagnostics: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
  ) => Promise<GameInstallPathDiagnostics>;
  setGameInstallPath: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
    installPath: string,
  ) => Promise<GameInstallPathSaveResult>;
  pickGameInstallPathTargets: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
  ) => Promise<GameInstallPathSelectionResult>;
  applyGameInstallPathTargets: (
    selectionId: string,
    targetIds: readonly GameInstallPathTargetId[],
  ) => Promise<GameInstallPathSelectionBatchResult>;
  resolveGameInstallPathConflict: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
    action: GameInstallPathConflictAction,
    registryTarget: GameInstallPathConflictTarget,
  ) => Promise<GameInstallPathConflictResolveResult>;
  clearGameInstallPath: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
  ) => Promise<GameInstallPathClearResult>;
  deleteGameInstallPathRegistryTarget: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
    request: GameInstallPathRegistryTargetDeleteRequest,
  ) => Promise<GameInstallPathRegistryTargetDeleteActionResult>;
  registerGameInstallPath: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
    request: GameInstallPathRegisterRequest,
  ) => Promise<GameInstallPathRegisterResult>;
  minimizeWindow: () => void;
  closeWindow: () => void;
  getConfig: (
    key?: string,
    ignoreDependencies?: boolean,
    includeForced?: boolean,
  ) => Promise<unknown>;
  isConfigForced: (key: string) => Promise<boolean>;
  checkWebShortcut: (url: string) => Promise<ShortcutCheck>;
  saveQuickTools: (ids: string[], webShortcuts: WebShortcut[]) => Promise<void>;
  setConfig: (key: string, value: unknown) => Promise<void>;
  getFileHash: (path: string) => Promise<string>;
  onConfigChange: (
    callback: (key: string, value: unknown) => void,
  ) => () => void;
  onProgressMessage?: (callback: (text: string) => void) => void; // Deprecated
  onGameStatusUpdate?: (
    callback: (status: GameStatusState) => void,
  ) => () => void;
  onDebugLog?: (callback: (log: DebugLogPayload) => void) => () => void;
  onExceptionLog?: (callback: (log: DebugLogPayload) => void) => () => void;
  onPatchProgress?: (callback: (progress: PatchProgress) => void) => () => void; // New
  getGameStatus: (
    gameId: string,
    serviceId: string,
  ) => Promise<GameStatusState>;
  onShowPatchFixModal?: (
    callback: (data: {
      autoStart: boolean;
      serviceId?: string;
      gameId?: string;
    }) => void,
  ) => () => void; // New
  onShowPatchReservationModal?: (callback: () => void) => () => void; // New
  triggerPatchReservation: (reservation: PatchReservation) => void; // New
  deletePatchReservation: (id: string) => void; // New
  triggerRenewedPatchReservation: (
    reservation: RenewedPatchReservation,
  ) => Promise<RenewedPatchReservationCommandResult>;
  deleteRenewedPatchReservation: (
    id: string,
  ) => Promise<RenewedPatchReservationCommandResult>;
  triggerManualPatchFix: (
    serviceId?: AppConfig["serviceChannel"],
    gameId?: AppConfig["activeGame"],
  ) => void; // New
  triggerRestoreBackup: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
  ) => void; // New
  triggerPatchCancel: () => void; // New
  triggerForceRepair: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
    manualVersion?: string,
    target?: RemoteWebRootPayload,
  ) => Promise<boolean>; // New
  checkBackupAvailability?: (
    serviceId: AppConfig["serviceChannel"],
    gameId: AppConfig["activeGame"],
  ) => Promise<boolean | BackupMetadata>; // New
  getDebugHistory: () => Promise<DebugLogPayload[]>;
  saveReport: (files: { name: string; content: string }[]) => Promise<boolean>;
  getLauncherLogAvailability: (
    timestamp: number,
  ) => Promise<LauncherLogAvailability>;
  saveLauncherLogsForTimestamp: (
    timestamp: number,
  ) => Promise<LauncherLogSaveResult>;
  getNewsContent: (source: NewsSource, id: string) => Promise<string>;
  getNewsContentCache: (
    source: NewsSource,
    id: string,
  ) => Promise<string | null>;
  loadMoreNews: (request: NewsLoadMoreRequest) => Promise<boolean>;
  getLauncherCacheSize: () => Promise<number>;
  clearLauncherCache: () => Promise<boolean>;
  refreshAllNews: () => Promise<boolean>;
  getNewsLastUpdatedAt: () => Promise<number | null>;
  markNewsAsRead: (id: string, source: NewsSource) => Promise<void>;
  getNewsView: (
    game: AppConfig["activeGame"],
    service: AppConfig["serviceChannel"],
  ) => Promise<NewsViewSnapshot>;
  reportNewsDisplayed: (report: NewsDisplayReport) => Promise<boolean>;
  onNewsUpdated: (callback: () => void) => () => void;
  onWindowShow: (callback: () => void) => () => void;
  sendDebugLog: (log: DebugLogPayload) => void;
  checkForUpdates: () => Promise<void>; // Manually trigger check
  downloadUpdate: () => void; // Trigger download
  installUpdate: (isSilent?: boolean) => void; // Trigger install & restart
  onUpdateStatusChange: (
    callback: (status: UpdateStatus) => void,
  ) => () => void;
  getActiveTheme: (game: AppConfig["activeGame"]) => Promise<
    | (ThemeDefinition & {
        assets: Record<string, string>;
        isRemote: boolean;
      })
    | null
  >;
  getThemes: () => Promise<ThemesRemoteData | null>;
  syncThemesForce: () => Promise<boolean>;
  onThemeSynced: (callback: () => void) => () => void;

  // [UAC Bypass API]
  isUACBypassEnabled: () => Promise<boolean>;
  canSuggestUacBypass: () => Promise<boolean>;
  enableUACBypass: () => Promise<boolean>;
  disableUACBypass: () => Promise<boolean>;

  // Admin / UAC
  isAdmin: () => Promise<boolean>;
  relaunchAsAdmin: () => void;
  ensureAdminSession: () => Promise<boolean>;
  isAdminSessionActive: () => Promise<boolean>;

  // [App Control]
  relaunchApp: () => void;
  logoutSession: () => Promise<boolean>;
  deleteConfig: (key: string) => Promise<void>;
  onScalingModeChange?: (callback: (enabled: boolean) => void) => () => void;
  getPath: (name: string) => Promise<string>;
  openPath: (path: string) => Promise<string>;
  setWindowTitle: (title: string) => void;
  onTitleUpdated: (callback: (title: string) => void) => () => void;
  onTopCenterTitlebarHover: (
    callback: (hovered: boolean) => void,
  ) => () => void;
  onKakaoMaintenanceDetected: (
    callback: (
      info: KakaoMaintenanceInfo & {
        gameId: AppConfig["activeGame"];
        serviceId: "Kakao Games";
      },
    ) => void,
  ) => () => void;
  requestTitleUpdate: () => void;
  initialGameName: string;

  // [Account ID & Validation]
  getKakaoAccountSummary: (retry?: boolean) => Promise<KakaoAccountSummary>;
  triggerAccountValidation: (serviceId: AppConfig["serviceChannel"]) => void;
  showLoginWindow: (serviceId: AppConfig["serviceChannel"]) => void;
  deleteKakaoLoginCredentials: () => Promise<boolean>;
  onLauncherPrompt: (
    listener: (prompt: LauncherPrompt | null) => void,
  ) => () => void;
  respondToLauncherPrompt: (id: number, action: LauncherPromptAction) => void;
  onAccountUpdate: (callback: (data: AccountUpdateData) => void) => () => void;

  // [UAC Migration]
  onUacMigrationRequest: (callback: () => void) => () => void;
  onKakaoStarterUacRequest: (callback: () => void) => () => void;
  onKakaoStarterMigrationRequest: (
    callback: (request: KakaoGameStarterMigrationRequest) => void,
  ) => () => void;
  reportUacMigrationReady: () => Promise<boolean>;
  confirmUacMigration: () => void;
  confirmKakaoStarterUacBypass: () => Promise<boolean>;
  declineKakaoStarterUacBypass: () => Promise<boolean>;
  openKakaoGamesStarterInstaller: () => Promise<boolean>;
  uninstallDaumGameStarter: () => Promise<boolean>;
  dismissKakaoStarterMigrationPrompt: () => Promise<boolean>;

  // [Fatal Error Handling]
  onFatalError: (callback: (payload: FatalErrorPayload) => void) => () => void;
  reportFatalReady: () => void;

  // [Font Management]
  font: FontAPI;

  // [Remote Version] master socket / gh-pages fallback, refreshed on window focus
  remoteVersion: {
    resolve: (
      gameId: AppConfig["activeGame"],
      serviceId: AppConfig["serviceChannel"],
      fresh?: boolean,
    ) => Promise<RemoteWebRootPayload | null>;
    peek: (
      gameId: AppConfig["activeGame"],
      serviceId: AppConfig["serviceChannel"],
    ) => Promise<RemoteWebRootPayload | null>;
    onUpdated: (
      callback: (payload: RemoteWebRootPayload) => void,
    ) => () => void;
  };
}

export interface GameVersionContext {
  gameId: AppConfig["activeGame"];
  serviceId: AppConfig["serviceChannel"];
  installPath: string;
}

/** Legacy entries without a path remain observations, never installation proof. */
export interface LocalGameVersion {
  version: string;
  webRoot: string;
  timestamp: number;
  installPath?: string;
  observationSource?: "live-log" | "log-scan";
  sourceTimestamp?: number;
  completed?: {
    version: string;
    webRoot: string;
    installPath: string;
    timestamp: number;
    runId: string;
    evidence: "patch-done" | "game-startup";
    invalidatedAt?: number;
  };
}

export interface RemoteWebRootPayload extends GameVersionContext {
  webRoot: string;
  version: string;
  source: "master-socket" | "gh-pages" | null;
  status: "ok" | "unavailable" | "unknown" | "mismatch";
  /** Time this lookup completed, distinct from the fallback document's timestamp. */
  fetchedAt: number;
  sourceTimestamp: number | null;
  revision: number;
}

export const UPDATE_DOWNLOAD_FAILURE_MESSAGE =
  "다운로드를 시작하지 못했습니다. 다시 시도해주세요.";

export type UpdateStatus =
  | { state: "idle" }
  | { state: "checking"; isSilent?: boolean }
  | {
      state: "available";
      version: string;
      isSilent?: boolean;
      changelogs?: ChangelogItem[];
    }
  | { state: "not-available"; isSilent?: boolean }
  | {
      state: "requesting";
      progress: 0;
      version?: string;
      isSilent?: boolean;
    }
  | {
      state: "error";
      message?: string;
      version?: string;
      isSilent?: boolean;
    }
  | {
      state: "downloading";
      progress: number;
      version?: string;
      isSilent?: boolean;
    }
  | { state: "downloaded"; version: string; isSilent?: boolean };

export interface NewsItem {
  id: string; // Thread ID or unique hash
  title: string;
  link: string;
  date: string;
  type: NewsCategory;
  isNew?: boolean;
  isSticky?: boolean;
  publishedAt?: number;
  feedId?: string;
}

export type NewsBoardCategory = "notice" | "patch-notes" | "events";
export type NewsCategory = NewsBoardCategory | "news" | "dev-notice";

export interface KakaoMaintenanceInfo {
  url: string;
  title: string;
  description?: string;
  details: Array<{
    label: string;
    value: string;
  }>;
}

export interface KakaoGameStarterMigrationRequest {
  action: "install-kakaogames" | "remove-daum";
  installerUrl: string;
  daumExePath: string;
  kakaoExePath?: string;
}

export interface NewsContent {
  id: string;
  content: string;
  lastUpdated: number;
}

export interface NewsServiceState {
  items: Record<string, NewsItem[]>; // Key: "game-service-category"
  contents: Record<string, NewsContent>; // Key: threadId
  lastReadIds: string[]; // For 'N' marker logic
  readKeys: string[]; // Scoped game/service/board identities; legacy lastReadIds remain readable.
  lastUpdatedAt: Record<string, number>; // Key: "game-service-category" or "dev-notice"
}

export interface NewsSource {
  game: AppConfig["activeGame"];
  service: AppConfig["serviceChannel"];
  category: NewsBoardCategory;
}

export interface NewsBoardStatus {
  revision: number;
  hasMore: boolean;
  failed: boolean;
}

export interface NewsLoadMoreRequest extends NewsSource {
  generation: number;
  selectionRevision: number;
  boardRevision: number;
  target: number;
}

export interface NewsViewSnapshot {
  game: AppConfig["activeGame"];
  service: AppConfig["serviceChannel"];
  generation: number;
  selectionRevision: number;
  revision: number;
  active: boolean;
  notices: NewsItem[];
  patchNotes: NewsItem[];
  events: NewsItem[];
  boards: Record<NewsBoardCategory, NewsBoardStatus>;
}

export interface NewsDisplayReport extends NewsSource {
  generation: number;
  selectionRevision: number;
  ids: string[];
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
