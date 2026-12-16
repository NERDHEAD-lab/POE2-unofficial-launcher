import { useCallback, useEffect, useRef, useState } from "react";

import { CONFIG_KEYS, DEFAULT_CONFIG } from "../../shared/config";
import { visibleSelection } from "../../shared/game-visibility";
import { logger } from "../utils/logger";

import type { AppConfig } from "../../shared/types";

export function useLauncherConfig() {
  const [config, setConfigState] = useState<AppConfig>(DEFAULT_CONFIG);
  const [isConfigLoaded, setIsConfigLoaded] = useState(false);
  const pending = useRef<AppConfig["activeGame"] | undefined>(undefined);
  const revision = useRef(0);
  const confirmed = useRef(DEFAULT_CONFIG.activeGame);

  useEffect(() => {
    if (!window.electronAPI) return;
    let disposed = false;
    const initial = revision.current;
    void window.electronAPI.getConfig().then((raw) => {
      if (disposed) return;
      const loaded = raw as AppConfig;
      const unchanged = initial === revision.current;
      if (unchanged) confirmed.current = loaded.activeGame;
      setConfigState((prev) =>
        unchanged ? loaded : { ...loaded, activeGame: prev.activeGame },
      );
      setIsConfigLoaded(true);
    });

    const unsubscribe = window.electronAPI.onConfigChange((key, value) => {
      if (key === CONFIG_KEYS.ACTIVE_GAME) {
        confirmed.current = value as AppConfig["activeGame"];
        // Main broadcasts writes before resolving config:set. Keep the latest click visible.
        if (pending.current) return;
        revision.current++;
      }
      setConfigState((prev) => ({ ...prev, [key]: value }));
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);

  const handleGameChange = useCallback(
    async (game: AppConfig["activeGame"]) => {
      if (!window.electronAPI) return;
      const request = ++revision.current;
      pending.current = game;
      setConfigState((prev) => ({ ...prev, activeGame: game }));
      try {
        await window.electronAPI.setConfig(CONFIG_KEYS.ACTIVE_GAME, game);
        if (revision.current === request) confirmed.current = game;
      } catch (error) {
        if (revision.current !== request) return;
        logger.error("[App] Failed to change game:", error);
        const saved = await window.electronAPI
          .getConfig(CONFIG_KEYS.ACTIVE_GAME)
          .catch(() => confirmed.current);
        if (revision.current !== request) return;
        const activeGame =
          saved === "POE1" || saved === "POE2" ? saved : confirmed.current;
        confirmed.current = activeGame;
        setConfigState((prev) => ({ ...prev, activeGame }));
      } finally {
        if (revision.current === request) pending.current = undefined;
      }
    },
    [],
  );

  const selected = visibleSelection(config.visibleGames, config.activeGame);
  return {
    config:
      selected === config.activeGame
        ? config
        : { ...config, activeGame: selected },
    setConfigState,
    isConfigLoaded,
    handleGameChange,
  };
}
