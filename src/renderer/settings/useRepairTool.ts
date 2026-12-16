import { useLayoutEffect, useRef } from "react";

import { GAME_TOOLS } from "./game-tools";
import {
  gameVersionContextKey,
  getServerTarget,
  getServerVersion,
} from "../../shared/game-version";

import type { RemoteWebRootPayload } from "../../shared/types";

export function useRepairTool(
  version: RemoteWebRootPayload | null | undefined,
  installationUnavailable: boolean,
  settingsVisible: boolean,
  onOpen: (target: RemoteWebRootPayload) => void,
) {
  const serverVersion = getServerVersion(version);
  const versionLabel =
    serverVersion ?? (version === undefined ? "확인 중..." : "서버 조회 불가");
  const key =
    version?.installPath && serverVersion && !installationUnavailable
      ? gameVersionContextKey(version)
      : null;
  const requestId = useRef(0);
  useLayoutEffect(
    () => () => {
      requestId.current++;
    },
    [key, settingsVisible],
  );

  return {
    label: `${GAME_TOOLS.repair.label} ( ${versionLabel} )`,
    disabled: key === null,
    run: async (opener: HTMLButtonElement) => {
      if (!key || !version || !settingsVisible) return;
      const clicked = ++requestId.current;
      const refreshed = await window.electronAPI.remoteVersion.resolve(
        version.gameId,
        version.serviceId,
        true,
      );
      const target = getServerTarget(refreshed, version);
      if (
        target &&
        clicked === requestId.current &&
        opener.isConnected &&
        !opener.closest("[inert]")
      )
        onOpen(target);
    },
  };
}
