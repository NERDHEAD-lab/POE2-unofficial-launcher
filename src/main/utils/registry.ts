import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import { app } from "electron";

import { PowerShellManager } from "./powershell";
import { CONFIG_KEYS, DEFAULT_CONFIG } from "../../shared/config";
import {
  ActiveGame,
  AppConfig,
  GameInstallPathConflictAction,
  GameInstallPathConflictTarget,
  GameInstallPathConflictResolution,
  GameInstallPathConflictResolveResult,
  GameInstallPathConflictResolutions,
  GameInstallPathClearResult,
  GameInstallPathClearSource,
  GameInstallPathConfigDiagnostic,
  GameInstallPathDiagnostics,
  GameInstallPathHealth,
  GameInstallPaths,
  GameInstallPathRegistryAggregateState,
  GameInstallPathRegistryCandidateDiagnostic,
  GameInstallPathRegistryDiagnostic,
  GameInstallPathRegistryTarget,
  GameInstallPathRegistryTargetDeleteFailureCode,
  GameInstallPathRegistryTargetDeleteRequest,
  GameInstallPathRegistryTargetDeleteResult,
  GameInstallPathRegistryTargetId,
  GameInstallPathRegisterRequest,
  GameInstallPathRegisterResult,
  GameInstallPathSaveResult,
  GameInstallPathTargetApplyFailureCode,
  GameInstallPathTargetApplyResult,
  GameInstallPathTargetId,
  GameInstallPathTargetSnapshot,
  GameInstallPathVerificationStatus,
  GameInstallationStatus,
  ServiceChannel,
} from "../../shared/types";
import { ContextProvider } from "../context-provider";
import { setConfigWithEvent } from "../utils/config-utils";
import { logger } from "../utils/logger";
import { scanSteamDeckGameInstallPath } from "../utils/steamdeck-scan";

type RegistryReadResult =
  | {
      ok: true;
      value: string | null;
      state: "found" | "key-missing" | "value-missing" | "value-empty";
    }
  | { ok: false; error: string };

type InstallPathVerificationStatus = Exclude<
  GameInstallPathVerificationStatus,
  "not-checked"
>;

type ExecFileError = Error & {
  code?: number | string;
  stdout?: string | Buffer;
  stderr?: string | Buffer;
};

type InstallPathResolution = {
  path: string | null;
  source?: "config" | "registry";
  error?: string;
  verifyError?: string;
  diagnostics: string[];
};

type ConfiguredInstallPathResult =
  | { state: "found"; path: string }
  | { state: "empty" | "context-unavailable"; path: null };

type RegistryInstallPathInfo = {
  path: string;
  key: string;
};

type RegistryInstallPathInspection = {
  activeCandidate: GameInstallPathRegistryCandidateDiagnostic | null;
  aggregateState: GameInstallPathRegistryAggregateState;
  candidates: GameInstallPathRegistryCandidateDiagnostic[];
  displayedCandidate: GameInstallPathRegistryCandidateDiagnostic;
};

type RegistryTargetValidation =
  | {
      ok: true;
      currentPath: string;
      registryInfo: RegistryInstallPathInfo;
    }
  | { ok: false; error: string };

type RegistryTargetResolution =
  | {
      ok: true;
      expectedPath: string;
      registryInfo: RegistryInstallPathInfo;
    }
  | { ok: false; error: string };

type ConditionalRegistryMutationStatus =
  "mutated" | "changed" | "missing" | "read-failed" | "mutation-failed";

type ConditionalRegistryMutationResult =
  | { status: "mutated" }
  | {
      status: Exclude<ConditionalRegistryMutationStatus, "mutated">;
      error?: string;
    };

type AtomicRegistryRegistrationResult =
  | { status: "registered" }
  | {
      status: "changed" | "read-failed" | "mutation-failed" | "readback-failed";
      error?: string;
    };

type ResolvedGameInstallPathTarget =
  | {
      targetId: "config";
      kind: "config";
    }
  | {
      targetId: GameInstallPathRegistryTargetId;
      kind: "registry";
      registryPath: string;
      registryValueName: string;
      registryInfo: RegistryInstallPathInfo;
    };

type GameInstallPathTargetResolution =
  | { ok: true; target: ResolvedGameInstallPathTarget }
  | {
      ok: false;
      code: "target-not-allowed";
      retryable: false;
    };

type AtomicGameInstallPathTargetApplyResult =
  | { status: "applied" | "unchanged" }
  | {
      status: "changed" | "read-failed" | "mutation-failed" | "readback-failed";
      error?: string;
    };

type AtomicGameInstallPathRegistryTargetDeleteResult =
  | { status: "deleted" | "unchanged" }
  | {
      status:
        | "changed"
        | "missing"
        | "read-failed"
        | "mutation-failed"
        | "readback-failed";
      error?: string;
    };

const GAME_EXECUTABLE_NAMES = {
  "Kakao Games": "PathOfExile_KG.exe",
  GGG: "PathOfExile.exe",
} as const satisfies Record<ServiceChannel, string>;

const getGameExecutableName = (serviceId: AppConfig["serviceChannel"]) =>
  GAME_EXECUTABLE_NAMES[serviceId];

/**
 * Registry Mapping for Game Installation Paths
 */
export const GAME_INSTALL_REGISTRY_MAP = {
  "Kakao Games": {
    POE1: [
      {
        path: "HKCU:\\Software\\Kakaogames\\POE",
        key: "InstallPath",
      },
      {
        path: "HKCU:\\Software\\DaumGames\\POE",
        key: "InstallPath",
      },
    ],
    POE2: [
      {
        path: "HKCU:\\Software\\Kakaogames\\POE2",
        key: "InstallPath",
      },
      {
        path: "HKCU:\\Software\\DaumGames\\POE2",
        key: "InstallPath",
      },
    ],
  },
  GGG: {
    POE1: [
      {
        path: "HKCU:\\Software\\GrindingGearGames\\Path of Exile",
        key: "InstallLocation",
      },
    ],
    POE2: [
      {
        path: "HKCU:\\Software\\GrindingGearGames\\Path of Exile 2",
        key: "InstallLocation",
      },
    ],
  },
} as const satisfies Record<
  ServiceChannel,
  Record<ActiveGame, readonly RegistryInstallPathInfo[]>
>;

export const DAUM_STARTER_PROTOCOL_KEY =
  "Registry::HKEY_CLASSES_ROOT\\daumgamestarter\\shell\\open\\command";

// @ts-expect-error - injected by vite
const APP_GUID = __APP_GUID__;

export const LAUNCHER_UNINSTALL_REG_KEY = `Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${APP_GUID}`;
export const LAUNCHER_APP_REG_KEY = `Registry::HKEY_CURRENT_USER\\Software\\${APP_GUID}`;

/**
 * Standardize registry paths to PowerShell Registry:: provider format
 */
const standardizeRegPath = (path: string): string => {
  if (path.startsWith("HKCU:\\"))
    return path.replace("HKCU:\\", "Registry::HKEY_CURRENT_USER\\");
  if (path.startsWith("HKLM:\\"))
    return path.replace("HKLM:\\", "Registry::HKEY_LOCAL_MACHINE\\");
  if (path.startsWith("HKCR:\\"))
    return path.replace("HKCR:\\", "Registry::HKEY_CLASSES_ROOT\\");
  return path;
};

const toRegExePath = (regPath: string): string | null => {
  const finalPath = standardizeRegPath(regPath);
  const prefixMap: Array<[string, string]> = [
    ["Registry::HKEY_CURRENT_USER\\", "HKCU\\"],
    ["Registry::HKEY_LOCAL_MACHINE\\", "HKLM\\"],
    ["Registry::HKEY_CLASSES_ROOT\\", "HKCR\\"],
  ];

  for (const [powershellPrefix, regExePrefix] of prefixMap) {
    if (finalPath.startsWith(powershellPrefix)) {
      return finalPath.replace(powershellPrefix, regExePrefix);
    }
  }

  return null;
};

/**
 * Normalize installation path while preserving a root trailing separator.
 */
const normalizePath = (rawPath: string): string => {
  if (!rawPath) return "";
  let normalized = path.normalize(rawPath.trim());
  const root = path.parse(normalized).root;
  while (
    normalized.length > root.length &&
    (normalized.endsWith("\\") || normalized.endsWith("/"))
  ) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
};

const createDefaultGameInstallPaths = (): GameInstallPaths => ({
  "Kakao Games": { ...DEFAULT_CONFIG.gameInstallPaths["Kakao Games"] },
  GGG: { ...DEFAULT_CONFIG.gameInstallPaths.GGG },
});

const createDefaultGameInstallPathConflictResolutions =
  (): GameInstallPathConflictResolutions => ({
    "Kakao Games": {
      ...DEFAULT_CONFIG.gameInstallPathConflictResolutions["Kakao Games"],
    },
    GGG: { ...DEFAULT_CONFIG.gameInstallPathConflictResolutions.GGG },
  });

const completeGameInstallPaths = (value: unknown): GameInstallPaths => {
  const completed = createDefaultGameInstallPaths();

  if (!value || typeof value !== "object") return completed;

  const rawPaths = value as Partial<
    Record<
      AppConfig["serviceChannel"],
      Partial<Record<AppConfig["activeGame"], unknown>>
    >
  >;

  for (const serviceId of Object.keys(completed) as Array<
    AppConfig["serviceChannel"]
  >) {
    for (const gameId of Object.keys(completed[serviceId]) as Array<
      AppConfig["activeGame"]
    >) {
      const rawPath = rawPaths[serviceId]?.[gameId];
      if (typeof rawPath === "string") {
        completed[serviceId][gameId] = rawPath;
      }
    }
  }

  return completed;
};

const normalizeGameInstallPaths = (value: unknown): GameInstallPaths => {
  const normalized = completeGameInstallPaths(value);

  for (const serviceId of Object.keys(normalized) as Array<
    AppConfig["serviceChannel"]
  >) {
    for (const gameId of Object.keys(normalized[serviceId]) as Array<
      AppConfig["activeGame"]
    >) {
      normalized[serviceId][gameId] = normalizePath(
        normalized[serviceId][gameId],
      );
    }
  }

  return normalized;
};

const normalizeGameInstallPathConflictResolutions = (
  value: unknown,
): GameInstallPathConflictResolutions => {
  const normalized = createDefaultGameInstallPathConflictResolutions();

  if (!value || typeof value !== "object") return normalized;

  const rawResolutions = value as Partial<
    Record<
      AppConfig["serviceChannel"],
      Partial<Record<AppConfig["activeGame"], unknown>>
    >
  >;

  for (const serviceId of Object.keys(normalized) as Array<
    AppConfig["serviceChannel"]
  >) {
    for (const gameId of Object.keys(normalized[serviceId]) as Array<
      AppConfig["activeGame"]
    >) {
      const rawResolution = rawResolutions[serviceId]?.[gameId];
      if (!rawResolution || typeof rawResolution !== "object") {
        normalized[serviceId][gameId] = null;
        continue;
      }

      const resolution =
        rawResolution as Partial<GameInstallPathConflictResolution>;
      if (
        typeof resolution.configPath !== "string" ||
        typeof resolution.registryPath !== "string" ||
        typeof resolution.resolvedAt !== "number"
      ) {
        normalized[serviceId][gameId] = null;
        continue;
      }

      normalized[serviceId][gameId] = {
        configPath: normalizePath(resolution.configPath),
        registryPath: normalizePath(resolution.registryPath),
        resolvedAt: resolution.resolvedAt,
      };
    }
  }

  return normalized;
};

const getConfiguredGameInstallPath = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): ConfiguredInstallPathResult => {
  const context = ContextProvider.get();
  if (!context) return { state: "context-unavailable", path: null };

  const config = context.getConfig() as AppConfig;
  const gameInstallPaths = normalizeGameInstallPaths(config.gameInstallPaths);
  const installPath = gameInstallPaths[serviceId]?.[gameId];

  return installPath
    ? { state: "found", path: installPath }
    : { state: "empty", path: null };
};

const persistDiscoveredGameInstallPath = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  installPath: string,
): Promise<boolean> => {
  const context = ContextProvider.get();
  if (!context) return false;

  const config = context.getConfig() as AppConfig;
  const currentPaths = normalizeGameInstallPaths(config.gameInstallPaths);

  if (currentPaths[serviceId][gameId] === installPath) return true;

  const nextValue: GameInstallPaths = {
    ...currentPaths,
    [serviceId]: {
      ...currentPaths[serviceId],
      [gameId]: installPath,
    },
  };

  setConfigWithEvent(CONFIG_KEYS.GAME_INSTALL_PATHS, nextValue);
  return true;
};

const persistGameInstallPathConflictResolution = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  resolution: GameInstallPathConflictResolution | null,
): Promise<boolean> => {
  const context = ContextProvider.get();
  if (!context) return false;

  const config = context.getConfig() as AppConfig;
  const currentResolutions = normalizeGameInstallPathConflictResolutions(
    config.gameInstallPathConflictResolutions,
  );

  const nextValue: GameInstallPathConflictResolutions = {
    ...currentResolutions,
    [serviceId]: {
      ...currentResolutions[serviceId],
      [gameId]: resolution,
    },
  };

  setConfigWithEvent(
    CONFIG_KEYS.GAME_INSTALL_PATH_CONFLICT_RESOLUTIONS,
    nextValue,
  );
  return true;
};

const isGameInstallPathConflictAcknowledged = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  configPath: string | null,
  registryPath: string | null,
) => {
  if (!configPath || !registryPath) return false;

  const context = ContextProvider.get();
  if (!context) return false;

  const config = context.getConfig() as AppConfig;
  const resolutions = normalizeGameInstallPathConflictResolutions(
    config.gameInstallPathConflictResolutions,
  );
  const resolution = resolutions[serviceId]?.[gameId];

  if (!resolution) return false;

  return (
    areSameInstallPath(resolution.configPath, configPath) &&
    areSameInstallPath(resolution.registryPath, registryPath)
  );
};

/**
 * Executes a PowerShell command, optionally with Admin privileges (RunAs).
 */
/**
 * Executes a PowerShell command, optionally with Admin privileges (RunAs).
 * Delegates to the Singleton PowerShellManager.
 */
export const runPowerShell = async (
  psCommand: string,
  useAdmin: boolean = false,
): Promise<{ stdout: string; stderr: string; code: number | null }> => {
  return PowerShellManager.getInstance().execute(psCommand, useAdmin);
};

const toOutputString = (value: string | Buffer | undefined): string => {
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return value ?? "";
};

const formatError = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  return String(error);
};

const escapePowerShellSingleQuotedString = (value: string): string =>
  value.replace(/'/g, "''");

const isMissingPathError = (error: unknown): boolean => {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ((error as NodeJS.ErrnoException).code === "ENOENT" ||
      (error as NodeJS.ErrnoException).code === "ENOTDIR")
  );
};

const parseRegQueryValue = (
  stdout: string,
  key: string,
): { found: boolean; value: string | null; state: "found" | "value-empty" } => {
  const lowerKey = key.toLowerCase();

  for (const line of stdout.split(/\r?\n/)) {
    const match = line.trimStart().match(/^(.*?)\s+REG_\S+\s*(.*)$/i);
    if (!match) continue;

    if (match[1].trim().toLowerCase() === lowerKey) {
      const value = match[2].trim();
      return {
        found: true,
        value: value || null,
        state: value ? "found" : "value-empty",
      };
    }
  }

  return { found: false, value: null, state: "value-empty" };
};

const parsePowerShellRegistryOutput = (stdout: string): RegistryReadResult => {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const marker = lines[0];

  if (marker === "__REG_KEY_MISSING__") {
    return { ok: true, value: null, state: "key-missing" };
  }

  if (marker === "__REG_VALUE_MISSING__") {
    return { ok: true, value: null, state: "value-missing" };
  }

  if (marker === "__REG_VALUE_EMPTY__") {
    return { ok: true, value: null, state: "value-empty" };
  }

  if (marker === "__REG_VALUE_FOUND__") {
    const value = lines.slice(1).join("\n").trim();
    return {
      ok: true,
      value: value || null,
      state: value ? "found" : "value-empty",
    };
  }

  const value = stdout.trim();
  return {
    ok: true,
    value: value || null,
    state: value ? "found" : "value-missing",
  };
};

const queryRegistryWithRegExe = async (
  regPath: string,
  key: string,
): Promise<RegistryReadResult> => {
  const queryPath = toRegExePath(regPath);
  if (!queryPath) {
    return { ok: false, error: `Unsupported registry path: ${regPath}` };
  }

  return new Promise<RegistryReadResult>((resolve) => {
    execFile(
      "reg.exe",
      ["query", queryPath, "/v", key],
      { windowsHide: true, timeout: 5000 },
      (error, stdout, stderr) => {
        if (!error) {
          const parsed = parseRegQueryValue(toOutputString(stdout), key);
          resolve({
            ok: true,
            value: parsed.value,
            state: parsed.found ? parsed.state : "value-missing",
          });
          return;
        }

        const execError = error as ExecFileError;
        if (execError.code === 1 || execError.code === "1") {
          execFile(
            "reg.exe",
            ["query", queryPath],
            { windowsHide: true, timeout: 5000 },
            (pathError) => {
              if (!pathError) {
                resolve({ ok: true, value: null, state: "value-missing" });
                return;
              }

              const pathExecError = pathError as ExecFileError;
              if (pathExecError.code === 1 || pathExecError.code === "1") {
                resolve({ ok: true, value: null, state: "key-missing" });
                return;
              }

              resolve({
                ok: false,
                error: formatError(pathExecError),
              });
            },
          );
          return;
        }

        resolve({
          ok: false,
          error:
            toOutputString(execError.stderr) ||
            toOutputString(stderr) ||
            formatError(execError),
        });
      },
    );
  });
};

const readRegistryValueDetailed = async (
  regPath: string,
  key: string,
): Promise<RegistryReadResult> => {
  const finalPath = standardizeRegPath(regPath);
  const psCommand = `
      $path = "${finalPath}"
      $name = "${key}"
      if (-not (Test-Path -LiteralPath $path)) {
        Write-Output "__REG_KEY_MISSING__"
      } else {
        $item = Get-Item -LiteralPath $path -ErrorAction Stop
        if ($item.GetValueNames() -notcontains $name) {
          Write-Output "__REG_VALUE_MISSING__"
        } else {
          $value = $item.GetValue($name, $null)
          if ($null -eq $value) {
            Write-Output "__REG_VALUE_MISSING__"
          } elseif ([string]::IsNullOrWhiteSpace([string]$value)) {
            Write-Output "__REG_VALUE_EMPTY__"
          } else {
            Write-Output "__REG_VALUE_FOUND__"
            Write-Output $value
          }
        }
      }
    `.trim();

  try {
    const { stdout, stderr, code } = await runPowerShell(psCommand);

    if (code === 0) {
      return parsePowerShellRegistryOutput(stdout);
    }

    const fallback = await queryRegistryWithRegExe(regPath, key);
    if (fallback.ok) return fallback;

    return {
      ok: false,
      error: `PowerShell failed (${stderr || `exit code ${code}`}); reg.exe failed (${fallback.error})`,
    };
  } catch (error) {
    const fallback = await queryRegistryWithRegExe(regPath, key);
    if (fallback.ok) return fallback;

    return {
      ok: false,
      error: `PowerShell threw (${formatError(error)}); reg.exe failed (${fallback.error})`,
    };
  }
};

/**
 * Reads a single registry value
 */
export const readRegistryValue = async (
  regPath: string,
  key: string,
): Promise<string | null> => {
  const result = await readRegistryValueDetailed(regPath, key);
  return result.ok ? result.value : null;
};

const writeRegistryWithRegExe = async (
  regPath: string,
  key: string,
  value: string,
): Promise<boolean> => {
  const addPath = toRegExePath(regPath);
  if (!addPath) return false;

  return new Promise<boolean>((resolve) => {
    execFile(
      "reg.exe",
      ["add", addPath, "/v", key, "/t", "REG_SZ", "/d", value, "/f"],
      { windowsHide: true, timeout: 5000 },
      (error) => resolve(!error),
    );
  });
};

const deleteRegistryWithRegExe = async (
  regPath: string,
  key: string,
): Promise<boolean> => {
  const deletePath = toRegExePath(regPath);
  if (!deletePath) return false;

  // 값이 없으면 reg.exe delete가 오류를 내므로, 없는 경우를 성공으로 간주
  const current = await queryRegistryWithRegExe(regPath, key);
  if (
    current.ok &&
    current.state !== "found" &&
    current.state !== "value-empty"
  ) {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    execFile(
      "reg.exe",
      ["delete", deletePath, "/v", key, "/f"],
      { windowsHide: true, timeout: 5000 },
      (error) => resolve(!error),
    );
  });
};

/**
 * Writes a single registry value
 */
export const writeRegistryValue = async (
  regPath: string,
  key: string,
  value: string,
  useAdmin: boolean = false,
): Promise<boolean> => {
  try {
    const finalPath = standardizeRegPath(regPath);
    const safePath = escapePowerShellSingleQuotedString(finalPath);
    const safeKey = escapePowerShellSingleQuotedString(key);
    const safeValue = escapePowerShellSingleQuotedString(value);

    const psCommand = `
      $path = '${safePath}'
      $name = '${safeKey}'
      $value = '${safeValue}'
      if (-not (Test-Path -Path $path)) {
        New-Item -Path $path -Force | Out-Null
      }
      New-ItemProperty -Path $path -Name $name -Value $value -PropertyType String -Force | Out-Null
    `.trim();

    const { code } = await runPowerShell(psCommand, useAdmin);
    if (code === 0) return true;

    // [SteamDeck] PowerShell이 없는 Wine 환경 폴백 (읽기 폴백과 대칭)
    return await writeRegistryWithRegExe(regPath, key, value);
  } catch (_e) {
    return writeRegistryWithRegExe(regPath, key, value).catch(() => false);
  }
};

export const deleteRegistryValue = async (
  regPath: string,
  key: string,
  useAdmin: boolean = false,
): Promise<boolean> => {
  try {
    const finalPath = standardizeRegPath(regPath);
    const safePath = escapePowerShellSingleQuotedString(finalPath);
    const safeKey = escapePowerShellSingleQuotedString(key);

    const psCommand = `
      $path = '${safePath}'
      $name = '${safeKey}'
      if (Test-Path -LiteralPath $path) {
        $item = Get-Item -LiteralPath $path -ErrorAction Stop
        if ($item.GetValueNames() -contains $name) {
          Remove-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop
        }
      }
    `.trim();

    const { code } = await runPowerShell(psCommand, useAdmin);
    if (code === 0) return true;

    // [SteamDeck] PowerShell이 없는 Wine 환경 폴백 (읽기 폴백과 대칭)
    return await deleteRegistryWithRegExe(regPath, key);
  } catch (_e) {
    return deleteRegistryWithRegExe(regPath, key).catch(() => false);
  }
};

const getGameExecutablePath = (
  serviceId: AppConfig["serviceChannel"],
  installPath: string,
) => path.join(installPath, getGameExecutableName(serviceId));

const verifyGameInstallPath = async (
  serviceId: AppConfig["serviceChannel"],
  installPath: string,
): Promise<{
  status: InstallPathVerificationStatus;
  executablePath: string;
  error?: string;
}> => {
  const executablePath = getGameExecutablePath(serviceId, installPath);

  try {
    const stats = await fs.stat(executablePath);

    return stats.isFile()
      ? { status: "valid", executablePath }
      : { status: "missing", executablePath };
  } catch (error) {
    if (isMissingPathError(error)) {
      return { status: "missing", executablePath };
    }

    return { status: "unknown", executablePath, error: formatError(error) };
  }
};

const getRegistryInstallPathCandidates = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): readonly RegistryInstallPathInfo[] =>
  GAME_INSTALL_REGISTRY_MAP[serviceId][gameId];

const getRegistryInstallPathTargetId = (
  serviceId: AppConfig["serviceChannel"],
  candidateIndex: number,
): GameInstallPathRegistryTargetId | null => {
  if (candidateIndex === 0) return "registry-primary";
  if (serviceId === "Kakao Games" && candidateIndex === 1) {
    return "registry-compatibility";
  }
  return null;
};

export const resolveGameInstallPathTarget = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  targetId: string,
): GameInstallPathTargetResolution => {
  if (targetId === "config") {
    return { ok: true, target: { targetId, kind: "config" } };
  }

  const candidateIndex =
    targetId === "registry-primary"
      ? 0
      : targetId === "registry-compatibility" && serviceId === "Kakao Games"
        ? 1
        : -1;
  const registryInfo =
    candidateIndex >= 0
      ? getRegistryInstallPathCandidates(serviceId, gameId)[candidateIndex]
      : undefined;

  if (!registryInfo) {
    return {
      ok: false,
      code: "target-not-allowed",
      retryable: false,
    };
  }

  return {
    ok: true,
    target: {
      targetId: targetId as GameInstallPathRegistryTargetId,
      kind: "registry",
      registryPath: registryInfo.path,
      registryValueName: registryInfo.key,
      registryInfo,
    },
  };
};

const getRegistryInstallPathCandidate = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  registryPath: string,
  registryValueName: string,
): RegistryInstallPathInfo | null =>
  getRegistryInstallPathCandidates(serviceId, gameId).find(
    (candidate) =>
      candidate.path.toLowerCase() === registryPath.toLowerCase() &&
      candidate.key.toLowerCase() === registryValueName.toLowerCase(),
  ) ?? null;

const inspectRegistryInstallPaths = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): Promise<RegistryInstallPathInspection> => {
  const candidates: GameInstallPathRegistryCandidateDiagnostic[] = [];

  const registryInfos = getRegistryInstallPathCandidates(serviceId, gameId);
  for (const [candidateIndex, registryInfo] of registryInfos.entries()) {
    const targetId = getRegistryInstallPathTargetId(serviceId, candidateIndex);
    if (!targetId) continue;

    const registryResult = await readRegistryValueDetailed(
      registryInfo.path,
      registryInfo.key,
    );

    if (!registryResult.ok) {
      candidates.push({
        targetId,
        path: null,
        state: "read-failed",
        verification: "not-checked",
        error: registryResult.error,
        registryPath: registryInfo.path,
        registryValueName: registryInfo.key,
        isActive: false,
      });
      continue;
    }

    const installPath = registryResult.value
      ? normalizePath(registryResult.value)
      : null;
    const candidate: GameInstallPathRegistryCandidateDiagnostic = {
      targetId,
      path: installPath,
      state: registryResult.state,
      verification: "not-checked",
      registryPath: registryInfo.path,
      registryValueName: registryInfo.key,
      isActive: false,
    };

    if (installPath) {
      const verification = await verifyGameInstallPath(serviceId, installPath);
      candidate.verification = verification.status;
      candidate.executablePath = verification.executablePath;
      candidate.error = verification.error;
    }

    candidates.push(candidate);
  }

  const activeCandidate =
    candidates.find((candidate) => candidate.verification === "valid") ?? null;
  if (activeCandidate) activeCandidate.isActive = true;

  const displayedCandidate =
    activeCandidate ??
    candidates.find((candidate) => candidate.path !== null) ??
    candidates.find((candidate) => candidate.state === "read-failed") ??
    candidates[0];

  let aggregateState: GameInstallPathRegistryAggregateState;
  if (activeCandidate) {
    aggregateState = "valid";
  } else if (
    candidates.some(
      (candidate) =>
        candidate.state === "read-failed" ||
        candidate.verification === "unknown",
    )
  ) {
    aggregateState = "unknown";
  } else if (candidates.some((candidate) => candidate.path !== null)) {
    aggregateState = "invalid";
  } else {
    aggregateState = "absent";
  }

  return {
    activeCandidate,
    aggregateState,
    candidates,
    displayedCandidate,
  };
};

const mutateRegistryInstallPathConditionally = async (
  registryInfo: RegistryInstallPathInfo,
  expectedPath: string,
  mutation: { kind: "set"; installPath: string } | { kind: "delete" },
): Promise<ConditionalRegistryMutationResult> => {
  const finalPath = standardizeRegPath(registryInfo.path);
  const safePath = escapePowerShellSingleQuotedString(finalPath);
  const safeKey = escapePowerShellSingleQuotedString(registryInfo.key);
  const safeExpectedPath = escapePowerShellSingleQuotedString(
    normalizePath(expectedPath),
  );
  const mutationCommand =
    mutation.kind === "set"
      ? `Set-ItemProperty -LiteralPath $path -Name $name -Value '${escapePowerShellSingleQuotedString(normalizePath(mutation.installPath))}' -ErrorAction Stop`
      : "Remove-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop";

  const psCommand = `
    $path = '${safePath}'
    $name = '${safeKey}'
    $expectedPath = '${safeExpectedPath}'

    function Normalize-InstallPath([string]$rawPath) {
      if ([string]::IsNullOrWhiteSpace($rawPath)) {
        return $null
      }

      $normalized = [System.IO.Path]::GetFullPath($rawPath.Trim())
      while ($normalized.EndsWith('\\') -or $normalized.EndsWith('/')) {
        $normalized = $normalized.Substring(0, $normalized.Length - 1)
      }
      return $normalized
    }

    try {
      if (-not (Test-Path -LiteralPath $path)) {
        Write-Output "__REG_CONDITIONAL_MISSING__"
        return
      }

      $item = Get-Item -LiteralPath $path -ErrorAction Stop
      if ($item.GetValueNames() -notcontains $name) {
        Write-Output "__REG_CONDITIONAL_MISSING__"
        return
      }

      $currentValue = $item.GetValue($name, $null)
      if ($null -eq $currentValue -or [string]::IsNullOrWhiteSpace([string]$currentValue)) {
        Write-Output "__REG_CONDITIONAL_MISSING__"
        return
      }

      $currentNormalized = Normalize-InstallPath ([string]$currentValue)
      $expectedNormalized = Normalize-InstallPath $expectedPath
    } catch {
      Write-Output "__REG_CONDITIONAL_READ_FAILED__"
      Write-Output $_.Exception.Message
      return
    }

    if ($currentNormalized -ine $expectedNormalized) {
      Write-Output "__REG_CONDITIONAL_CHANGED__"
      return
    }

    try {
      ${mutationCommand}
      Write-Output "__REG_CONDITIONAL_MUTATED__"
    } catch {
      Write-Output "__REG_CONDITIONAL_MUTATION_FAILED__"
      Write-Output $_.Exception.Message
    }
  `.trim();

  try {
    const { stdout, stderr, code } = await runPowerShell(psCommand);
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const marker = lines[0];
    const detail = lines.slice(1).join("; ");

    if (marker === "__REG_CONDITIONAL_MUTATED__") {
      return code === 0
        ? { status: "mutated" }
        : {
            status: "mutation-failed",
            error: `PowerShell exited with code ${code} after reporting mutation.`,
          };
    }
    if (marker === "__REG_CONDITIONAL_CHANGED__") {
      return { status: "changed" };
    }
    if (marker === "__REG_CONDITIONAL_MISSING__") {
      return { status: "missing" };
    }
    if (marker === "__REG_CONDITIONAL_READ_FAILED__") {
      return { status: "read-failed", error: detail || stderr };
    }
    if (marker === "__REG_CONDITIONAL_MUTATION_FAILED__") {
      return { status: "mutation-failed", error: detail || stderr };
    }

    return {
      status: "read-failed",
      error: `Unexpected conditional registry result (code=${code}, output=${stdout || stderr || "empty"}).`,
    };
  } catch (error) {
    return { status: "read-failed", error: formatError(error) };
  }
};

const formatConditionalRegistryMutationError = (
  result: Exclude<ConditionalRegistryMutationResult, { status: "mutated" }>,
) => {
  switch (result.status) {
    case "changed":
      return "Registry target changed since diagnostics. Run diagnostics again.";
    case "missing":
      return "Registry target is missing. Run diagnostics again.";
    case "read-failed":
      return `Registry target could not be read.${result.error ? ` ${result.error}` : ""}`;
    case "mutation-failed":
      return `Registry target mutation failed.${result.error ? ` ${result.error}` : ""}`;
  }
};

const registerCanonicalRegistryInstallPathAtomically = async (
  candidates: readonly RegistryInstallPathInfo[],
  installPath: string,
): Promise<AtomicRegistryRegistrationResult> => {
  const [canonical, legacy] = candidates;
  if (!canonical || !legacy) {
    return {
      status: "read-failed",
      error: "Canonical and legacy registry candidates are required.",
    };
  }

  const canonicalPath = escapePowerShellSingleQuotedString(
    standardizeRegPath(canonical.path),
  );
  const canonicalName = escapePowerShellSingleQuotedString(canonical.key);
  const legacyPath = escapePowerShellSingleQuotedString(
    standardizeRegPath(legacy.path),
  );
  const legacyName = escapePowerShellSingleQuotedString(legacy.key);
  const expectedPath = escapePowerShellSingleQuotedString(
    normalizePath(installPath),
  );

  const psCommand = `
    $canonicalPath = '${canonicalPath}'
    $canonicalName = '${canonicalName}'
    $legacyPath = '${legacyPath}'
    $legacyName = '${legacyName}'
    $expectedPath = '${expectedPath}'

    function Normalize-InstallPath([string]$rawPath) {
      if ([string]::IsNullOrWhiteSpace($rawPath)) {
        return $null
      }

      $normalized = [System.IO.Path]::GetFullPath($rawPath.Trim())
      while ($normalized.EndsWith('\\') -or $normalized.EndsWith('/')) {
        $normalized = $normalized.Substring(0, $normalized.Length - 1)
      }
      return $normalized
    }

    function Assert-RegistryValueAbsent([string]$candidatePath, [string]$candidateName) {
      if (-not (Test-Path -LiteralPath $candidatePath -ErrorAction Stop)) {
        return $true
      }

      $item = Get-Item -LiteralPath $candidatePath -ErrorAction Stop
      if ($item.GetValueNames() -notcontains $candidateName) {
        return $true
      }

      $currentValue = $item.GetValue($candidateName, $null)
      return $null -eq $currentValue -or [string]::IsNullOrWhiteSpace([string]$currentValue)
    }

    try {
      $canonicalAbsent = Assert-RegistryValueAbsent $canonicalPath $canonicalName
      $legacyAbsent = Assert-RegistryValueAbsent $legacyPath $legacyName
    } catch {
      Write-Output "__REG_REGISTER_READ_FAILED__"
      Write-Output $_.Exception.Message
      return
    }

    if (-not $canonicalAbsent -or -not $legacyAbsent) {
      Write-Output "__REG_REGISTER_CHANGED__"
      return
    }

    try {
      if (-not (Test-Path -LiteralPath $canonicalPath -ErrorAction Stop)) {
        New-Item -Path $canonicalPath -Force -ErrorAction Stop | Out-Null
      }
      New-ItemProperty -LiteralPath $canonicalPath -Name $canonicalName -Value $expectedPath -PropertyType String -Force -ErrorAction Stop | Out-Null
    } catch {
      Write-Output "__REG_REGISTER_MUTATION_FAILED__"
      Write-Output $_.Exception.Message
      return
    }

    try {
      $createdItem = Get-Item -LiteralPath $canonicalPath -ErrorAction Stop
      $createdValue = $createdItem.GetValue($canonicalName, $null)
      if ((Normalize-InstallPath ([string]$createdValue)) -ine (Normalize-InstallPath $expectedPath)) {
        Write-Output "__REG_REGISTER_READBACK_FAILED__"
        return
      }
    } catch {
      Write-Output "__REG_REGISTER_READBACK_FAILED__"
      Write-Output $_.Exception.Message
      return
    }

    Write-Output "__REG_REGISTERED__"
  `.trim();

  try {
    const { stdout, stderr, code } = await runPowerShell(psCommand);
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const marker = lines[0];
    const detail = lines.slice(1).join("; ");

    if (marker === "__REG_REGISTERED__") {
      return code === 0
        ? { status: "registered" }
        : {
            status: "mutation-failed",
            error: `PowerShell exited with code ${code} after reporting registration.`,
          };
    }
    if (marker === "__REG_REGISTER_CHANGED__") {
      return { status: "changed" };
    }
    if (marker === "__REG_REGISTER_READ_FAILED__") {
      return { status: "read-failed", error: detail || stderr };
    }
    if (marker === "__REG_REGISTER_MUTATION_FAILED__") {
      return { status: "mutation-failed", error: detail || stderr };
    }
    if (marker === "__REG_REGISTER_READBACK_FAILED__") {
      return { status: "readback-failed", error: detail || stderr };
    }

    return {
      status: "read-failed",
      error: `Unexpected registry registration result (code=${code}, output=${stdout || stderr || "empty"}).`,
    };
  } catch (error) {
    return { status: "read-failed", error: formatError(error) };
  }
};

const formatRegistryRegistrationError = (
  result: Exclude<AtomicRegistryRegistrationResult, { status: "registered" }>,
) => {
  switch (result.status) {
    case "changed":
      return "Registry candidates changed since diagnostics. Run diagnostics again.";
    case "read-failed":
      return `Registry candidates could not be read.${result.error ? ` ${result.error}` : ""}`;
    case "mutation-failed":
      return `Registry install path registration failed.${result.error ? ` ${result.error}` : ""}`;
    case "readback-failed":
      return `Registered registry install path could not be verified.${result.error ? ` ${result.error}` : ""}`;
  }
};

const applyRegistryInstallPathTargetAtomically = async (
  registryInfo: RegistryInstallPathInfo,
  snapshot: Extract<
    GameInstallPathTargetSnapshot,
    { targetId: GameInstallPathRegistryTargetId }
  >,
  installPath: string,
): Promise<AtomicGameInstallPathTargetApplyResult> => {
  const safePath = escapePowerShellSingleQuotedString(
    standardizeRegPath(registryInfo.path),
  );
  const safeName = escapePowerShellSingleQuotedString(registryInfo.key);
  const safeExpectedState = escapePowerShellSingleQuotedString(
    snapshot.registryState,
  );
  const safeExpectedPath = escapePowerShellSingleQuotedString(
    snapshot.currentPath ? normalizePath(snapshot.currentPath) : "",
  );
  const safeSelectedPath = escapePowerShellSingleQuotedString(
    normalizePath(installPath),
  );

  const psCommand = `
    $path = '${safePath}'
    $name = '${safeName}'
    $expectedState = '${safeExpectedState}'
    $expectedPath = '${safeExpectedPath}'
    $selectedPath = '${safeSelectedPath}'

    function Normalize-InstallPath([string]$rawPath) {
      if ([string]::IsNullOrWhiteSpace($rawPath)) {
        return $null
      }

      $normalized = [System.IO.Path]::GetFullPath($rawPath.Trim())
      $root = [System.IO.Path]::GetPathRoot($normalized)
      while ($normalized.Length -gt $root.Length -and ($normalized.EndsWith('\\') -or $normalized.EndsWith('/'))) {
        $normalized = $normalized.Substring(0, $normalized.Length - 1)
      }
      return $normalized
    }

    try {
      if (-not (Test-Path -LiteralPath $path -ErrorAction Stop)) {
        $currentState = 'key-missing'
        $currentPath = $null
      } else {
        $item = Get-Item -LiteralPath $path -ErrorAction Stop
        if ($item.GetValueNames() -notcontains $name) {
          $currentState = 'value-missing'
          $currentPath = $null
        } else {
          $currentValue = $item.GetValue($name, $null)
          if ($null -eq $currentValue -or [string]::IsNullOrWhiteSpace([string]$currentValue)) {
            $currentState = 'value-empty'
            $currentPath = $null
          } else {
            $currentState = 'found'
            $currentPath = Normalize-InstallPath ([string]$currentValue)
          }
        }
      }
    } catch {
      Write-Output '__GAME_INSTALL_TARGET_READ_FAILED__'
      Write-Output $_.Exception.Message
      return
    }

    if ($currentState -ine $expectedState) {
      Write-Output '__GAME_INSTALL_TARGET_CHANGED__'
      return
    }

    if ($expectedState -ieq 'found') {
      $expectedNormalized = Normalize-InstallPath $expectedPath
      if ($currentPath -ine $expectedNormalized) {
        Write-Output '__GAME_INSTALL_TARGET_CHANGED__'
        return
      }
    }

    $selectedNormalized = Normalize-InstallPath $selectedPath
    if ($currentState -ieq 'found' -and $currentPath -ieq $selectedNormalized) {
      Write-Output '__GAME_INSTALL_TARGET_UNCHANGED__'
      return
    }

    try {
      if ($currentState -ieq 'key-missing') {
        New-Item -Path $path -Force -ErrorAction Stop | Out-Null
      }
      New-ItemProperty -LiteralPath $path -Name $name -Value $selectedNormalized -PropertyType String -Force -ErrorAction Stop | Out-Null
    } catch {
      Write-Output '__GAME_INSTALL_TARGET_MUTATION_FAILED__'
      Write-Output $_.Exception.Message
      return
    }

    try {
      $readBackItem = Get-Item -LiteralPath $path -ErrorAction Stop
      if ($readBackItem.GetValueNames() -notcontains $name) {
        Write-Output '__GAME_INSTALL_TARGET_READBACK_FAILED__'
        return
      }
      $readBackValue = $readBackItem.GetValue($name, $null)
      if ((Normalize-InstallPath ([string]$readBackValue)) -ine $selectedNormalized) {
        Write-Output '__GAME_INSTALL_TARGET_READBACK_FAILED__'
        return
      }
    } catch {
      Write-Output '__GAME_INSTALL_TARGET_READBACK_FAILED__'
      Write-Output $_.Exception.Message
      return
    }

    Write-Output '__GAME_INSTALL_TARGET_APPLIED__'
  `.trim();

  try {
    const { stdout, stderr, code } = await runPowerShell(psCommand);
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const marker = lines[0];
    const detail = lines.slice(1).join("; ");

    if (marker === "__GAME_INSTALL_TARGET_APPLIED__") {
      return code === 0
        ? { status: "applied" }
        : {
            status: "mutation-failed",
            error: `PowerShell exited with code ${code} after reporting mutation.`,
          };
    }
    if (marker === "__GAME_INSTALL_TARGET_UNCHANGED__") {
      return code === 0
        ? { status: "unchanged" }
        : {
            status: "read-failed",
            error: `PowerShell exited with code ${code} after reporting an unchanged target.`,
          };
    }
    if (marker === "__GAME_INSTALL_TARGET_CHANGED__") {
      return { status: "changed" };
    }
    if (marker === "__GAME_INSTALL_TARGET_READ_FAILED__") {
      return { status: "read-failed", error: detail || stderr };
    }
    if (marker === "__GAME_INSTALL_TARGET_MUTATION_FAILED__") {
      return { status: "mutation-failed", error: detail || stderr };
    }
    if (marker === "__GAME_INSTALL_TARGET_READBACK_FAILED__") {
      return { status: "readback-failed", error: detail || stderr };
    }

    return {
      status: "read-failed",
      error: `Unexpected registry target result (code=${code}, output=${stdout || stderr || "empty"}).`,
    };
  } catch (error) {
    return { status: "read-failed", error: formatError(error) };
  }
};

const deleteRegistryInstallPathTargetAtomically = async (
  registryInfo: RegistryInstallPathInfo,
  expectedPath: string,
): Promise<AtomicGameInstallPathRegistryTargetDeleteResult> => {
  const safePath = escapePowerShellSingleQuotedString(
    standardizeRegPath(registryInfo.path),
  );
  const safeName = escapePowerShellSingleQuotedString(registryInfo.key);
  const safeExpectedPath = escapePowerShellSingleQuotedString(
    normalizePath(expectedPath),
  );

  const psCommand = `
    $path = '${safePath}'
    $name = '${safeName}'
    $expectedPath = '${safeExpectedPath}'

    function Normalize-InstallPath([string]$rawPath) {
      if ([string]::IsNullOrWhiteSpace($rawPath)) {
        return $null
      }

      $normalized = [System.IO.Path]::GetFullPath($rawPath.Trim())
      $root = [System.IO.Path]::GetPathRoot($normalized)
      while ($normalized.Length -gt $root.Length -and ($normalized.EndsWith('\\') -or $normalized.EndsWith('/'))) {
        $normalized = $normalized.Substring(0, $normalized.Length - 1)
      }
      return $normalized
    }

    try {
      if (-not (Test-Path -LiteralPath $path -ErrorAction Stop)) {
        Write-Output '__GAME_INSTALL_TARGET_DELETE_MISSING__'
        return
      }

      $item = Get-Item -LiteralPath $path -ErrorAction Stop
      if ($item.GetValueNames() -notcontains $name) {
        Write-Output '__GAME_INSTALL_TARGET_DELETE_UNCHANGED__'
        return
      }

      $currentValue = $item.GetValue($name, $null)
      if ($null -eq $currentValue -or [string]::IsNullOrWhiteSpace([string]$currentValue)) {
        Write-Output '__GAME_INSTALL_TARGET_DELETE_CHANGED__'
        return
      }

      $currentPath = Normalize-InstallPath ([string]$currentValue)
      $expectedNormalized = Normalize-InstallPath $expectedPath
      if ($currentPath -ine $expectedNormalized) {
        Write-Output '__GAME_INSTALL_TARGET_DELETE_CHANGED__'
        return
      }
    } catch {
      Write-Output '__GAME_INSTALL_TARGET_DELETE_READ_FAILED__'
      Write-Output $_.Exception.Message
      return
    }

    try {
      Remove-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop
    } catch {
      Write-Output '__GAME_INSTALL_TARGET_DELETE_MUTATION_FAILED__'
      Write-Output $_.Exception.Message
      return
    }

    try {
      if (-not (Test-Path -LiteralPath $path -ErrorAction Stop)) {
        Write-Output '__GAME_INSTALL_TARGET_DELETE_READBACK_FAILED__'
        return
      }

      $readBackItem = Get-Item -LiteralPath $path -ErrorAction Stop
      if ($readBackItem.GetValueNames() -contains $name) {
        Write-Output '__GAME_INSTALL_TARGET_DELETE_READBACK_FAILED__'
        return
      }
    } catch {
      Write-Output '__GAME_INSTALL_TARGET_DELETE_READBACK_FAILED__'
      Write-Output $_.Exception.Message
      return
    }

    Write-Output '__GAME_INSTALL_TARGET_DELETE_DELETED__'
  `.trim();

  try {
    const { stdout, stderr, code } = await runPowerShell(psCommand);
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const marker = lines[0];
    const detail = lines.slice(1).join("; ");

    if (marker === "__GAME_INSTALL_TARGET_DELETE_DELETED__") {
      return code === 0
        ? { status: "deleted" }
        : {
            status: "mutation-failed",
            error: `PowerShell exited with code ${code} after reporting deletion.`,
          };
    }
    if (marker === "__GAME_INSTALL_TARGET_DELETE_UNCHANGED__") {
      return code === 0
        ? { status: "unchanged" }
        : {
            status: "read-failed",
            error: `PowerShell exited with code ${code} after reporting an absent target value.`,
          };
    }
    if (marker === "__GAME_INSTALL_TARGET_DELETE_CHANGED__") {
      return { status: "changed" };
    }
    if (marker === "__GAME_INSTALL_TARGET_DELETE_MISSING__") {
      return { status: "missing" };
    }
    if (marker === "__GAME_INSTALL_TARGET_DELETE_READ_FAILED__") {
      return { status: "read-failed", error: detail || stderr };
    }
    if (marker === "__GAME_INSTALL_TARGET_DELETE_MUTATION_FAILED__") {
      return { status: "mutation-failed", error: detail || stderr };
    }
    if (marker === "__GAME_INSTALL_TARGET_DELETE_READBACK_FAILED__") {
      return { status: "readback-failed", error: detail || stderr };
    }

    return {
      status: "read-failed",
      error: `Unexpected registry target deletion result (code=${code}, output=${stdout || stderr || "empty"}).`,
    };
  } catch (error) {
    return { status: "read-failed", error: formatError(error) };
  }
};

const getRegistryInstallPathLabel = (
  candidate: Pick<
    GameInstallPathRegistryCandidateDiagnostic,
    "registryPath" | "registryValueName"
  >,
) => `${candidate.registryPath} / ${candidate.registryValueName}`;

const formatDiagnostics = (diagnostics: string[]) => {
  return diagnostics.length > 0 ? diagnostics.join("; ") : "no details";
};

const formatPathCheckFailure = (
  serviceId: AppConfig["serviceChannel"],
  source: "config" | "registry",
  installPath: string,
  status: InstallPathVerificationStatus,
  error?: string,
) => {
  const executableName = getGameExecutableName(serviceId);
  const executablePath = getGameExecutablePath(serviceId, installPath);

  if (status === "missing") {
    return `${source}=path-invalid (${executableName} missing at ${executablePath})`;
  }

  return `${source}=path-check-blocked (${executablePath}: ${error || "unknown error"})`;
};

const logInstallPathResolutionFailure = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  resolution: InstallPathResolution,
) => {
  const message = `[Registry] Install path unresolved for ${gameId} (${serviceId}): ${formatDiagnostics(resolution.diagnostics)}`;

  if (resolution.error || resolution.verifyError) {
    logger.warn(
      `${message}${resolution.error ? `; error=${resolution.error}` : ""}${resolution.verifyError ? `; verifyError=${resolution.verifyError}` : ""}`,
    );
    return;
  }

  logger.log(message);
};

const resolveGameInstallPath = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): Promise<InstallPathResolution> => {
  const diagnostics: string[] = [];
  const configuredPath = getConfiguredGameInstallPath(serviceId, gameId);
  let configuredVerifyError: string | undefined;

  if (configuredPath.path !== null) {
    const configuredInstallPath = configuredPath.path;
    const configuredStatus = await verifyGameInstallPath(
      serviceId,
      configuredInstallPath,
    );

    if (configuredStatus.status === "valid") {
      return { path: configuredInstallPath, source: "config", diagnostics };
    }

    configuredVerifyError = configuredStatus.error;
    diagnostics.push(
      formatPathCheckFailure(
        serviceId,
        "config",
        configuredInstallPath,
        configuredStatus.status,
        configuredStatus.error,
      ),
    );
  } else if (configuredPath.state === "context-unavailable") {
    diagnostics.push("config=context-unavailable");
  } else {
    diagnostics.push("config=empty");
  }

  // [SteamDeck] 레지스트리 탐지가 실패했을 때, 모든 Proton 프리픽스를 스캔해
  // 알려진 설치 폴더를 찾는 리눅스식 폴백. 찾으면 config에 저장해 다음부터는
  // 스캔 없이 바로 쓴다.
  const trySteamDeckScan = async (): Promise<InstallPathResolution | null> => {
    const scannedPath = await scanSteamDeckGameInstallPath(serviceId, gameId);
    if (!scannedPath) return null;

    const scannedStatus = await verifyGameInstallPath(serviceId, scannedPath);
    if (scannedStatus.status !== "valid") {
      diagnostics.push(
        formatPathCheckFailure(
          serviceId,
          "registry",
          scannedPath,
          scannedStatus.status,
          scannedStatus.error,
        ),
      );
      return null;
    }

    diagnostics.push(`deck-scan=found (${scannedPath})`);
    await persistDiscoveredGameInstallPath(serviceId, gameId, scannedPath);
    return { path: scannedPath, source: "config", diagnostics };
  };

  const registryInspection = await inspectRegistryInstallPaths(
    serviceId,
    gameId,
  );

  for (const candidate of registryInspection.candidates) {
    const registryLabel = getRegistryInstallPathLabel(candidate);

    if (candidate.state === "read-failed") {
      diagnostics.push(`registry=read-failed (${registryLabel})`);
      continue;
    }

    if (!candidate.path) {
      diagnostics.push(`registry=${candidate.state} (${registryLabel})`);
      continue;
    }

    if (
      candidate.verification === "missing" ||
      candidate.verification === "unknown"
    ) {
      diagnostics.push(
        `${formatPathCheckFailure(
          serviceId,
          "registry",
          candidate.path,
          candidate.verification,
          candidate.error,
        )} (${registryLabel})`,
      );
    }
  }

  if (registryInspection.activeCandidate?.path) {
    const activePath = registryInspection.activeCandidate.path;
    if (configuredPath.state === "empty") {
      await persistDiscoveredGameInstallPath(serviceId, gameId, activePath);
    }

    return { path: activePath, source: "registry", diagnostics };
  }

  const registryReadError = registryInspection.candidates.find(
    (candidate) => candidate.state === "read-failed",
  )?.error;
  const registryVerifyError = registryInspection.candidates.find(
    (candidate) => candidate.verification === "unknown",
  )?.error;

  const deckResolution = await trySteamDeckScan();
  if (deckResolution) return deckResolution;

  return {
    path: null,
    error: registryReadError,
    verifyError: registryVerifyError ?? configuredVerifyError,
    diagnostics,
  };
};

const areSameInstallPath = (left: string | null, right: string | null) => {
  if (!left || !right) return false;
  return (
    normalizePath(left).toLowerCase() === normalizePath(right).toLowerCase()
  );
};

const resolveRegistryTarget = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  target: GameInstallPathRegistryTarget | undefined,
): RegistryTargetResolution => {
  if (
    !target ||
    typeof target.registryPath !== "string" ||
    typeof target.registryValueName !== "string" ||
    typeof target.expectedPath !== "string"
  ) {
    return { ok: false, error: "Registry target is missing or malformed." };
  }

  const registryInfo = getRegistryInstallPathCandidate(
    serviceId,
    gameId,
    target.registryPath,
    target.registryValueName,
  );
  if (!registryInfo) {
    return {
      ok: false,
      error: "Registry target is not allowed for this game context.",
    };
  }

  const expectedPath = normalizePath(target.expectedPath);
  if (!expectedPath) {
    return { ok: false, error: "Expected registry install path is empty." };
  }

  return { ok: true, expectedPath, registryInfo };
};

const resolveConflictRegistryTarget = (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  target: GameInstallPathConflictTarget | undefined,
): RegistryTargetResolution => {
  if (
    !target ||
    typeof target.targetId !== "string" ||
    typeof target.expectedPath !== "string"
  ) {
    return { ok: false, error: "Registry target is missing or malformed." };
  }

  const targetResolution = resolveGameInstallPathTarget(
    serviceId,
    gameId,
    target.targetId,
  );
  if (!targetResolution.ok || targetResolution.target.kind !== "registry") {
    return {
      ok: false,
      error: "Registry target is not allowed for this game context.",
    };
  }

  const expectedPath = normalizePath(target.expectedPath);
  if (!expectedPath) {
    return { ok: false, error: "Expected registry install path is empty." };
  }

  return {
    ok: true,
    expectedPath,
    registryInfo: targetResolution.target.registryInfo,
  };
};

const validateRegistryTargetCurrent = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  target: GameInstallPathConflictTarget | undefined,
): Promise<RegistryTargetValidation> => {
  const targetResolution = resolveConflictRegistryTarget(
    serviceId,
    gameId,
    target,
  );
  if (!targetResolution.ok) return targetResolution;

  const registryResult = await readRegistryValueDetailed(
    targetResolution.registryInfo.path,
    targetResolution.registryInfo.key,
  );
  const { expectedPath, registryInfo } = targetResolution;
  if (!registryResult.ok) {
    return {
      ok: false,
      error: `Registry target could not be read: ${registryResult.error}`,
    };
  }

  const currentPath = registryResult.value
    ? normalizePath(registryResult.value)
    : null;
  if (!currentPath) {
    return {
      ok: false,
      error: `Registry target changed (${registryResult.state}). Run diagnostics again.`,
    };
  }

  if (!areSameInstallPath(currentPath, expectedPath)) {
    return {
      ok: false,
      error:
        "Registry target changed since diagnostics. Run diagnostics again.",
    };
  }

  return { ok: true, currentPath, registryInfo };
};

const getRecommendedInstallPathSource = (
  configDiagnostic: GameInstallPathConfigDiagnostic,
  registryDiagnostic: GameInstallPathRegistryDiagnostic,
): "config" | "registry" | null => {
  if (
    configDiagnostic.verification === "valid" &&
    registryDiagnostic.verification !== "valid"
  ) {
    return "config";
  }

  if (
    registryDiagnostic.verification === "valid" &&
    configDiagnostic.verification !== "valid"
  ) {
    return "registry";
  }

  return null;
};

/**
 * Reads and verifies both saved config and registry paths without updating config.
 */
export const getGameInstallPathDiagnostics = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): Promise<GameInstallPathDiagnostics> => {
  const configuredPath = getConfiguredGameInstallPath(serviceId, gameId);
  const configDiagnostic: GameInstallPathConfigDiagnostic = {
    source: "config",
    path: configuredPath.path,
    state: configuredPath.state,
    verification: "not-checked",
  };

  if (configuredPath.path) {
    const verification = await verifyGameInstallPath(
      serviceId,
      configuredPath.path,
    );
    configDiagnostic.verification = verification.status;
    configDiagnostic.executablePath = verification.executablePath;
    configDiagnostic.error = verification.error;
  }

  const registryInspection = await inspectRegistryInstallPaths(
    serviceId,
    gameId,
  );
  const displayedRegistryCandidate = registryInspection.displayedCandidate;
  const registryDiagnostic: GameInstallPathRegistryDiagnostic = {
    source: "registry",
    path: displayedRegistryCandidate.path,
    state: displayedRegistryCandidate.state,
    verification: displayedRegistryCandidate.verification,
    executablePath: displayedRegistryCandidate.executablePath,
    error: displayedRegistryCandidate.error,
    registryPath: displayedRegistryCandidate.registryPath,
    registryValueName: displayedRegistryCandidate.registryValueName,
    aggregateState: registryInspection.aggregateState,
    candidates: registryInspection.candidates,
  };

  const hasPathConflict =
    Boolean(configDiagnostic.path && registryDiagnostic.path) &&
    !areSameInstallPath(configDiagnostic.path, registryDiagnostic.path);

  return {
    serviceId,
    gameId,
    executableName: getGameExecutableName(serviceId),
    config: configDiagnostic,
    registry: registryDiagnostic,
    hasPathConflict,
    isPathConflictAcknowledged:
      hasPathConflict &&
      isGameInstallPathConflictAcknowledged(
        serviceId,
        gameId,
        configDiagnostic.path,
        registryDiagnostic.path,
      ),
    recommendedSource: getRecommendedInstallPathSource(
      configDiagnostic,
      registryDiagnostic,
    ),
  };
};

export const deriveGameInstallPathTargetSnapshots = (
  diagnostics: GameInstallPathDiagnostics,
): readonly GameInstallPathTargetSnapshot[] => {
  return [
    ...diagnostics.registry.candidates.map(
      (candidate): GameInstallPathTargetSnapshot => ({
        targetId: candidate.targetId,
        currentPath: candidate.path,
        registryState: candidate.state,
      }),
    ),
    {
      targetId: "config",
      currentPath: diagnostics.config.path,
    },
  ];
};

export const collectGameInstallPathTargetSnapshots = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): Promise<readonly GameInstallPathTargetSnapshot[]> => {
  const diagnostics = await getGameInstallPathDiagnostics(serviceId, gameId);
  return deriveGameInstallPathTargetSnapshots(diagnostics);
};

const createGameInstallPathTargetFailure = (
  targetId: GameInstallPathTargetId,
  code: GameInstallPathTargetApplyFailureCode,
  retryable: boolean,
): GameInstallPathTargetApplyResult => ({
  targetId,
  status: "failed",
  code,
  retryable,
});

const createGameInstallPathRegistryTargetDeleteFailure = (
  targetId: GameInstallPathRegistryTargetId,
  code: GameInstallPathRegistryTargetDeleteFailureCode,
  retryable: boolean,
): GameInstallPathRegistryTargetDeleteResult => ({
  targetId,
  status: "failed",
  code,
  retryable,
});

const areSameSnapshotPaths = (
  left: string | null,
  right: string | null,
): boolean => {
  if (left === null || right === null) return left === right;
  return areSameInstallPath(left, right);
};

const applyConfigInstallPathTarget = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  snapshot: Extract<GameInstallPathTargetSnapshot, { targetId: "config" }>,
  installPath: string,
): Promise<GameInstallPathTargetApplyResult> => {
  const context = ContextProvider.get();
  if (!context) {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      "context-unavailable",
      true,
    );
  }

  const config = context.getConfig() as AppConfig;
  const persistedPaths = completeGameInstallPaths(config.gameInstallPaths);
  const currentPaths = normalizeGameInstallPaths(persistedPaths);
  const currentPath = currentPaths[serviceId][gameId] || null;
  const expectedPath = snapshot.currentPath
    ? normalizePath(snapshot.currentPath)
    : null;

  if (!areSameSnapshotPaths(currentPath, expectedPath)) {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      "target-changed",
      true,
    );
  }

  if (currentPath && areSameInstallPath(currentPath, installPath)) {
    return {
      targetId: snapshot.targetId,
      status: "unchanged",
      path: installPath,
    };
  }

  const nextValue: GameInstallPaths = {
    ...persistedPaths,
    [serviceId]: {
      ...persistedPaths[serviceId],
      [gameId]: installPath,
    },
  };

  try {
    setConfigWithEvent(CONFIG_KEYS.GAME_INSTALL_PATHS, nextValue);
  } catch (_error) {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      "mutation-failed",
      true,
    );
  }

  return {
    targetId: snapshot.targetId,
    status: "applied",
    path: installPath,
  };
};

export const applyGameInstallPathTarget = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  snapshot: GameInstallPathTargetSnapshot,
  installPath: string,
): Promise<GameInstallPathTargetApplyResult> => {
  const targetResolution = resolveGameInstallPathTarget(
    serviceId,
    gameId,
    snapshot.targetId,
  );
  if (!targetResolution.ok) {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      targetResolution.code,
      targetResolution.retryable,
    );
  }

  const normalizedInstallPath = normalizePath(installPath);
  if (!normalizedInstallPath) {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      "install-path-empty",
      false,
    );
  }

  const verification = await verifyGameInstallPath(
    serviceId,
    normalizedInstallPath,
  );
  if (verification.status !== "valid") {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      verification.status === "missing"
        ? "install-path-invalid"
        : "install-path-check-failed",
      verification.status === "unknown",
    );
  }

  if (targetResolution.target.kind === "config") {
    if (snapshot.targetId !== "config") {
      return createGameInstallPathTargetFailure(
        snapshot.targetId,
        "invalid-snapshot",
        false,
      );
    }
    return applyConfigInstallPathTarget(
      serviceId,
      gameId,
      snapshot,
      normalizedInstallPath,
    );
  }

  if (snapshot.targetId === "config" || !("registryState" in snapshot)) {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      "invalid-snapshot",
      false,
    );
  }

  if (snapshot.registryState === "read-failed") {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      "target-read-failed",
      true,
    );
  }

  const hasValidSnapshotShape =
    snapshot.registryState === "found"
      ? Boolean(snapshot.currentPath)
      : snapshot.currentPath === null;
  if (!hasValidSnapshotShape) {
    return createGameInstallPathTargetFailure(
      snapshot.targetId,
      "invalid-snapshot",
      false,
    );
  }

  const mutationResult = await applyRegistryInstallPathTargetAtomically(
    targetResolution.target.registryInfo,
    snapshot,
    normalizedInstallPath,
  );
  if (
    mutationResult.status === "applied" ||
    mutationResult.status === "unchanged"
  ) {
    return {
      targetId: snapshot.targetId,
      status: mutationResult.status,
      path: normalizedInstallPath,
    };
  }

  const failureCode: GameInstallPathTargetApplyFailureCode =
    mutationResult.status === "changed"
      ? "target-changed"
      : mutationResult.status === "read-failed"
        ? "target-read-failed"
        : mutationResult.status;
  return createGameInstallPathTargetFailure(
    snapshot.targetId,
    failureCode,
    true,
  );
};

export const deleteGameInstallPathRegistryTarget = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  request: GameInstallPathRegistryTargetDeleteRequest,
): Promise<GameInstallPathRegistryTargetDeleteResult> => {
  const targetResolution = resolveGameInstallPathTarget(
    serviceId,
    gameId,
    request.targetId,
  );
  if (!targetResolution.ok || targetResolution.target.kind !== "registry") {
    return createGameInstallPathRegistryTargetDeleteFailure(
      request.targetId,
      "target-not-allowed",
      false,
    );
  }

  const expectedPath = normalizePath(request.expectedPath);
  if (!expectedPath) {
    return createGameInstallPathRegistryTargetDeleteFailure(
      request.targetId,
      "expected-path-empty",
      false,
    );
  }

  const deletionResult = await deleteRegistryInstallPathTargetAtomically(
    targetResolution.target.registryInfo,
    expectedPath,
  );
  if (
    deletionResult.status === "deleted" ||
    deletionResult.status === "unchanged"
  ) {
    return {
      targetId: request.targetId,
      status: deletionResult.status,
    };
  }

  const failureCode: GameInstallPathRegistryTargetDeleteFailureCode =
    deletionResult.status === "changed"
      ? "target-changed"
      : deletionResult.status === "missing"
        ? "target-missing"
        : deletionResult.status === "read-failed"
          ? "target-read-failed"
          : deletionResult.status;
  return createGameInstallPathRegistryTargetDeleteFailure(
    request.targetId,
    failureCode,
    true,
  );
};

export const setGameInstallPath = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  installPath: string,
): Promise<GameInstallPathSaveResult> => {
  const normalizedInstallPath = normalizePath(installPath);

  if (!normalizedInstallPath) {
    return {
      ok: false,
      verification: "not-checked",
      error: "Install path is empty.",
    };
  }

  const verification = await verifyGameInstallPath(
    serviceId,
    normalizedInstallPath,
  );
  if (verification.status !== "valid") {
    return {
      ok: false,
      path: normalizedInstallPath,
      verification: verification.status,
      error:
        verification.error ||
        `${getGameExecutableName(serviceId)}를 선택한 폴더에서 찾을 수 없습니다.`,
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const persisted = await persistDiscoveredGameInstallPath(
    serviceId,
    gameId,
    normalizedInstallPath,
  );

  if (!persisted) {
    return {
      ok: false,
      path: normalizedInstallPath,
      verification: verification.status,
      error: "App context is not available.",
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  return {
    ok: true,
    path: normalizedInstallPath,
    diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
  };
};

export const registerGameInstallPath = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  request: GameInstallPathRegisterRequest,
): Promise<GameInstallPathRegisterResult> => {
  if (serviceId !== "Kakao Games") {
    return {
      ok: false,
      verification: "not-checked",
      error:
        "Registry install path registration is only supported for Kakao Games.",
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const configuredPath = getConfiguredGameInstallPath(serviceId, gameId);
  const configPath = configuredPath.path;
  if (!configPath) {
    return {
      ok: false,
      verification: "not-checked",
      error: "Launcher config path is empty.",
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const verification = await verifyGameInstallPath(serviceId, configPath);
  if (verification.status !== "valid") {
    return {
      ok: false,
      path: configPath,
      verification: verification.status,
      error:
        verification.error ||
        `런처 설정 경로에서 ${getGameExecutableName(serviceId)}를 찾을 수 없습니다.`,
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  if (
    !request ||
    typeof request.expectedConfigPath !== "string" ||
    !areSameInstallPath(configPath, request.expectedConfigPath)
  ) {
    return {
      ok: false,
      path: configPath,
      verification: verification.status,
      error:
        "Launcher config path changed since confirmation. Run diagnostics again.",
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const candidates = getRegistryInstallPathCandidates(serviceId, gameId);
  const canonical = candidates[0];
  if (!canonical || !canonical.path.includes("\\Kakaogames\\")) {
    return {
      ok: false,
      path: configPath,
      verification: verification.status,
      error: "Canonical Kakaogames registry candidate is unavailable.",
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const registrationResult =
    await registerCanonicalRegistryInstallPathAtomically(
      candidates,
      configPath,
    );
  if (registrationResult.status !== "registered") {
    return {
      ok: false,
      path: configPath,
      verification: verification.status,
      error: formatRegistryRegistrationError(registrationResult),
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  logger.log(
    `[Registry] Registered canonical install path for ${gameId} (${serviceId}); legacy registry candidate remains unchanged.`,
  );

  return {
    ok: true,
    path: configPath,
    registryPath: canonical.path,
    registryValueName: canonical.key,
    diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
  };
};

export const clearGameInstallPath = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  source: GameInstallPathClearSource,
  registryTarget?: GameInstallPathRegistryTarget,
): Promise<GameInstallPathClearResult> => {
  if (source === "config") {
    const context = ContextProvider.get();
    if (!context) {
      return {
        ok: false,
        source,
        error: "App context is not available.",
        diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
      };
    }

    const config = context.getConfig() as AppConfig;
    const currentPaths = normalizeGameInstallPaths(config.gameInstallPaths);
    const nextValue: GameInstallPaths = {
      ...currentPaths,
      [serviceId]: {
        ...currentPaths[serviceId],
        [gameId]: "",
      },
    };

    setConfigWithEvent(CONFIG_KEYS.GAME_INSTALL_PATHS, nextValue);

    return {
      ok: true,
      source,
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const targetResolution = resolveRegistryTarget(
    serviceId,
    gameId,
    registryTarget,
  );
  if (!targetResolution.ok) {
    return {
      ok: false,
      source,
      error: targetResolution.error,
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const mutationResult = await mutateRegistryInstallPathConditionally(
    targetResolution.registryInfo,
    targetResolution.expectedPath,
    { kind: "delete" },
  );
  if (mutationResult.status !== "mutated") {
    return {
      ok: false,
      source,
      error: formatConditionalRegistryMutationError(mutationResult),
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  return {
    ok: true,
    source,
    diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
  };
};

export const resolveGameInstallPathConflict = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  action: GameInstallPathConflictAction,
  registryTarget: GameInstallPathConflictTarget,
): Promise<GameInstallPathConflictResolveResult> => {
  const diagnostics = await getGameInstallPathDiagnostics(serviceId, gameId);
  const configPath = diagnostics.config.path;

  if (!configPath) {
    return {
      ok: false,
      action,
      verification: "not-checked",
      error: "Launcher config path is empty.",
      diagnostics,
    };
  }

  const verification = await verifyGameInstallPath(serviceId, configPath);
  if (verification.status !== "valid") {
    return {
      ok: false,
      action,
      path: configPath,
      verification: verification.status,
      error:
        verification.error ||
        `런처 설정 경로에서 ${getGameExecutableName(serviceId)}를 찾을 수 없습니다.`,
      diagnostics,
    };
  }

  if (
    typeof registryTarget?.expectedConfigPath !== "string" ||
    !areSameInstallPath(configPath, registryTarget.expectedConfigPath)
  ) {
    return {
      ok: false,
      action,
      path: configPath,
      verification: verification.status,
      error:
        "Launcher config path changed since confirmation. Run diagnostics again.",
      diagnostics,
    };
  }

  if (action === "launcher-config-only") {
    const targetValidation = await validateRegistryTargetCurrent(
      serviceId,
      gameId,
      registryTarget,
    );
    if (!targetValidation.ok) {
      return {
        ok: false,
        action,
        path: configPath,
        verification: verification.status,
        error: targetValidation.error,
        diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
      };
    }

    const persisted = await persistGameInstallPathConflictResolution(
      serviceId,
      gameId,
      {
        configPath,
        registryPath: targetValidation.currentPath,
        resolvedAt: Date.now(),
      },
    );

    if (!persisted) {
      return {
        ok: false,
        action,
        path: configPath,
        verification: verification.status,
        error: "App context is not available.",
        diagnostics,
      };
    }

    logger.log(
      `[Registry] User kept launcher install path for ${gameId} (${serviceId}); registry path remains unchanged.`,
    );

    return {
      ok: true,
      action,
      path: configPath,
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const targetResolution = resolveConflictRegistryTarget(
    serviceId,
    gameId,
    registryTarget,
  );
  if (!targetResolution.ok) {
    return {
      ok: false,
      action,
      path: configPath,
      verification: verification.status,
      error: targetResolution.error,
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  const mutationResult = await mutateRegistryInstallPathConditionally(
    targetResolution.registryInfo,
    targetResolution.expectedPath,
    { kind: "set", installPath: configPath },
  );
  if (mutationResult.status !== "mutated") {
    return {
      ok: false,
      action,
      path: configPath,
      verification: verification.status,
      error: formatConditionalRegistryMutationError(mutationResult),
      diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
    };
  }

  await persistGameInstallPathConflictResolution(serviceId, gameId, null);

  logger.log(
    `[Registry] Updated registry install path for ${gameId} (${serviceId}) from launcher config path.`,
  );

  return {
    ok: true,
    action,
    path: configPath,
    diagnostics: await getGameInstallPathDiagnostics(serviceId, gameId),
  };
};

/**
 * Identify the installation path of the game from saved config, then Registry.
 */
export const getGameInstallPath = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): Promise<string | null> => {
  const resolution = await resolveGameInstallPath(serviceId, gameId);

  if (!resolution.path) {
    logInstallPathResolutionFailure(serviceId, gameId, resolution);
  }

  return resolution.path;
};

/**
 * Reads the DaumGameStarter protocol command
 * Default key (empty string name) in HKCR
 */
export const getDaumGameStarterCommand = async (): Promise<string | null> => {
  const finalPath = standardizeRegPath(DAUM_STARTER_PROTOCOL_KEY);
  // Most robust way to get (Default) value across all hives
  const psCommand = `
    if (Test-Path "${finalPath}") {
      (Get-Item -Path "${finalPath}").GetValue("")
    }
  `.trim();
  const { stdout, code } = await runPowerShell(psCommand);
  return code === 0 && stdout ? stdout.trim() : null;
};

/**
 * Updates the DaumGameStarter protocol command
 */
export const setDaumGameStarterCommand = async (
  command: string,
): Promise<boolean> => {
  // Try to write to both HKCU and HKLM to ensure override or machine-wide update
  const psCommand = `
    $ErrorActionPreference = "Stop"
    $paths = @(
      "Registry::HKEY_CURRENT_USER\\Software\\Classes\\daumgamestarter\\shell\\open\\command",
      "Registry::HKEY_LOCAL_MACHINE\\Software\\Classes\\daumgamestarter\\shell\\open\\command"
    )
    $success = $false
    foreach ($p in $paths) {
      if (Test-Path $p) {
        try {
          Set-Item -Path $p -Value "${command}" -Force
          $success = $true
        } catch {
          # Might fail due to permissions, continue to next path
        }
      }
    }
    
    if (-not $success) {
      # Fallback: create in HKCU as a user-level override
      $p = "Registry::HKEY_CURRENT_USER\\Software\\Classes\\daumgamestarter\\shell\\open\\command"
      New-Item -Path $p -Force | Out-Null
      Set-Item -Path $p -Value "${command}" -Force
      $success = $true
    }
    
    Write-Host "RESULT:$success"
  `.trim();
  const { stdout, code } = await runPowerShell(psCommand, true);
  return code === 0 && stdout.includes("RESULT:True");
};

/**
 * Checks if the game is installed by verifying the service-specific executable in the resolved folder.
 */
export const getGameInstallationStatus = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): Promise<GameInstallationStatus> => {
  const resolution = await resolveGameInstallPath(serviceId, gameId);

  if (resolution.path) return "installed";

  if (resolution.error) {
    logInstallPathResolutionFailure(serviceId, gameId, resolution);
    return "unknown";
  }

  if (resolution.verifyError) {
    logInstallPathResolutionFailure(serviceId, gameId, resolution);
    return "unknown";
  }

  logInstallPathResolutionFailure(serviceId, gameId, resolution);
  return "uninstalled";
};

/**
 * Produces the install availability and Kakao registry advisory from one path
 * inspection. A valid configured path remains authoritative for launching, but
 * Kakao registry candidates are still inspected so recovery guidance can be
 * carried with the same status reconciliation result.
 */
export const getGameInstallPathHealth = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
  checkedAt = Date.now(),
): Promise<GameInstallPathHealth> => {
  const diagnostics: string[] = [];
  const configuredPath = getConfiguredGameInstallPath(serviceId, gameId);
  let configuredVerification: InstallPathVerificationStatus | null = null;
  let configuredVerifyError: string | undefined;

  if (configuredPath.path) {
    const verification = await verifyGameInstallPath(
      serviceId,
      configuredPath.path,
    );
    configuredVerification = verification.status;
    configuredVerifyError = verification.error;

    if (verification.status !== "valid") {
      diagnostics.push(
        formatPathCheckFailure(
          serviceId,
          "config",
          configuredPath.path,
          verification.status,
          verification.error,
        ),
      );
    }
  } else {
    diagnostics.push(`config=${configuredPath.state}`);
  }

  const verifiedConfigPath =
    configuredVerification === "valid" ? configuredPath.path : null;
  if (verifiedConfigPath && serviceId === "GGG") {
    return {
      installationStatus: "installed",
      checkedAt,
      verifiedPath: verifiedConfigPath,
    };
  }

  const registryInspection = await inspectRegistryInstallPaths(
    serviceId,
    gameId,
  );

  if (verifiedConfigPath) {
    return {
      installationStatus: "installed",
      checkedAt,
      verifiedPath: verifiedConfigPath,
      ...(registryInspection.aggregateState === "valid"
        ? {}
        : {
            registryAdvisory: {
              state: registryInspection.aggregateState,
            },
          }),
    };
  }

  if (registryInspection.activeCandidate?.path) {
    if (configuredPath.state === "empty") {
      await persistDiscoveredGameInstallPath(
        serviceId,
        gameId,
        registryInspection.activeCandidate.path,
      );
    }

    return {
      installationStatus: "installed",
      checkedAt,
      verifiedPath: registryInspection.activeCandidate.path,
    };
  }

  for (const candidate of registryInspection.candidates) {
    const registryLabel = getRegistryInstallPathLabel(candidate);
    if (candidate.state === "read-failed") {
      diagnostics.push(`registry=read-failed (${registryLabel})`);
    } else if (!candidate.path) {
      diagnostics.push(`registry=${candidate.state} (${registryLabel})`);
    } else if (
      candidate.verification === "missing" ||
      candidate.verification === "unknown"
    ) {
      diagnostics.push(
        `${formatPathCheckFailure(
          serviceId,
          "registry",
          candidate.path,
          candidate.verification,
          candidate.error,
        )} (${registryLabel})`,
      );
    }
  }

  const hasUnknownResult =
    configuredVerification === "unknown" ||
    Boolean(configuredVerifyError) ||
    registryInspection.aggregateState === "unknown";
  const resolution: InstallPathResolution = {
    path: null,
    error: registryInspection.candidates.find(
      (candidate) => candidate.state === "read-failed",
    )?.error,
    verifyError:
      registryInspection.candidates.find(
        (candidate) => candidate.verification === "unknown",
      )?.error ?? configuredVerifyError,
    diagnostics,
  };
  logInstallPathResolutionFailure(serviceId, gameId, resolution);

  return {
    installationStatus: hasUnknownResult ? "unknown" : "uninstalled",
    checkedAt,
  };
};

export const isGameInstalled = async (
  serviceId: AppConfig["serviceChannel"],
  gameId: AppConfig["activeGame"],
): Promise<boolean> => {
  return (await getGameInstallationStatus(serviceId, gameId)) === "installed";
};

/**
 * Synchronizes the app's installation path in the registry with the actual current execution path.
 * This is crucial for fixing the issue where manual move (copy-paste) causes updates to land in the old directory.
 */
export async function syncInstallLocation() {
  if (!app.isPackaged) return;

  try {
    const currentExePath = app.getPath("exe");
    const currentInstallDir = path.dirname(currentExePath);
    const exeName = path.basename(currentExePath);
    // [Fix] Use explicit Product Name from Build Configuration (Single Source of Truth)
    // @ts-expect-error - injected by vite
    const productName = __PRODUCT_NAME__;
    const uninstallerName = `Uninstall ${productName}.exe`;

    // [Strict] We only update if the key explicitly exists. No arbitrary creation.
    const targetKey = LAUNCHER_UNINSTALL_REG_KEY;

    // Verify key existence before doing anything
    const psCheckCommand = `Test-Path "${targetKey}"`;
    const { stdout: exists } = await runPowerShell(psCheckCommand);

    if (exists.trim().toLowerCase() !== "true") {
      logger.warn(
        `[Main] Registry key not found for ${productName}. Skipping sync to avoid registry pollution.`,
      );
      return;
    }

    const updates = [
      { key: "InstallLocation", value: currentInstallDir },
      {
        key: "UninstallString",
        value: `"${path.join(currentInstallDir, uninstallerName)}" /currentuser`,
      },
      {
        key: "QuietUninstallString",
        value: `"${path.join(currentInstallDir, uninstallerName)}" /currentuser /S`,
      },
      {
        key: "DisplayIcon",
        value: `${path.join(currentInstallDir, exeName)},0`,
      },
    ];

    for (const update of updates) {
      const currentValue = await readRegistryValue(targetKey, update.key);

      if (!currentValue) {
        logger.warn(
          `[Main] Registry Value for ${update.key} is missing. Restoring...`,
        );
        await writeRegistryValue(targetKey, update.key, update.value, false);
      } else if (currentValue !== update.value) {
        logger.log(
          `[Main] Updating ${update.key}: "${currentValue}" -> "${update.value}"`,
        );
        await writeRegistryValue(targetKey, update.key, update.value, false);
      } else {
        // Value matches, do strictly nothing
      }
    }

    // [New] Sync explicit App Key (HKCU\Software\{GUID}) for Updater/Auto-Patch
    const appKey = LAUNCHER_APP_REG_KEY;
    const { stdout: appKeyExists } = await runPowerShell(
      `Test-Path "${appKey}"`,
    );

    if (appKeyExists.trim().toLowerCase() === "true") {
      const currentAppPath = await readRegistryValue(appKey, "InstallLocation");
      if (currentAppPath !== currentInstallDir) {
        logger.log(
          `[Main] Updating App Registry InstallLocation: "${currentAppPath}" -> "${currentInstallDir}"`,
        );
        await writeRegistryValue(
          appKey,
          "InstallLocation",
          currentInstallDir,
          false,
        );
      }
    }
  } catch (error) {
    logger.error("[Main] Error during InstallLocation synchronization:", error);
  }
}
