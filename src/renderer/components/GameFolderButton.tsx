import { useLayoutEffect, useRef, useState } from "react";

import { BoardTooltip } from "./news/BoardTooltip";

import type { GameStatusState } from "../../shared/types";

type FolderAction = "idle" | "checking" | "failed" | { unavailableAt: number };

export default function GameFolderButton({
  gameStatus,
  path,
}: {
  gameStatus: GameStatusState;
  path?: string;
}) {
  const { gameId, serviceId, status, installPathHealth: health } = gameStatus;
  const [action, setAction] = useState<FolderAction>("idle");
  const latestCheck = useRef(health?.checkedAt);
  const unavailable =
    typeof action === "object" && action.unavailableAt === health?.checkedAt;

  // A same-folder refresh preserves the pending click. Changing targets unmounts it.
  useLayoutEffect(() => {
    latestCheck.current = health?.checkedAt;
    return () => {
      latestCheck.current = undefined;
    };
  }, [health?.checkedAt]);

  async function openFolder() {
    if (
      !path ||
      !health ||
      unavailable ||
      action === "checking" ||
      !window.electronAPI
    )
      return;
    setAction("checking");
    const diagnostics = await window.electronAPI
      .getGameInstallPathDiagnostics(serviceId, gameId)
      .catch(() => null);
    if (latestCheck.current === undefined) return;
    const current =
      diagnostics &&
      [diagnostics.config, diagnostics.registry].find(
        (source) => source.verification === "valid",
      );
    if (current?.path !== path) {
      setAction({ unavailableAt: latestCheck.current });
      return;
    }
    try {
      const error = await window.electronAPI.openPath(path);
      setAction(error ? "failed" : "idle");
    } catch {
      setAction("failed");
    }
  }

  const missing =
    status === "uninstalled" || health?.installationStatus === "uninstalled";
  let hint =
    path && !unavailable
      ? path
      : missing
        ? "게임 설치 후 열 수 있습니다."
        : "설치 경로를 먼저 확인해 주세요.";
  if (action === "checking") hint = "설치 경로를 확인하고 있습니다.";
  if (action === "failed") hint = "폴더를 열지 못했습니다. 다시 시도해 주세요.";

  return (
    <BoardTooltip
      placement="top"
      trigger={(id) => (
        <button
          type="button"
          className="game-folder-button"
          aria-label="설치 폴더 열기"
          aria-describedby={id}
          disabled={!path || unavailable || action === "checking"}
          onClick={openFolder}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            folder_open
          </span>
        </button>
      )}
    >
      <strong>설치 폴더 열기</strong>
      <span>{hint}</span>
    </BoardTooltip>
  );
}
