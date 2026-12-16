import { useEffect, useRef, useState } from "react";

import { logger } from "../utils/logger";

import type { AppConfig } from "../../shared/types";

type Theme = Awaited<ReturnType<typeof window.electronAPI.getActiveTheme>>;

export function useGameThemes(
  ready: boolean,
  settings: AppConfig["remoteThemeSettings"],
  game: AppConfig["activeGame"],
) {
  const [themes, setThemes] = useState<[Theme, Theme]>();
  const checkOnSwitch = useRef<() => void>(undefined);

  useEffect(() => {
    if (!ready) return;
    let revision = 0;
    let checkedAt = 0;
    const refresh = async () => {
      const request = ++revision;
      checkedAt = Date.now();
      try {
        const result = await Promise.all([
          window.electronAPI.getActiveTheme("POE1"),
          window.electronAPI.getActiveTheme("POE2"),
        ]);
        if (request === revision) setThemes(result);
      } catch (error) {
        if (request !== revision) return;
        checkedAt = 0;
        logger.error("[Theme] Failed to sync themes:", error);
      }
    };
    // Recheck date-based themes on a later switch, outside rapid round trips.
    checkOnSwitch.current = () => {
      if (Date.now() - checkedAt >= 60_000) void refresh();
    };
    const unsubscribe = window.electronAPI.onThemeSynced(refresh);
    void refresh();
    return () => {
      revision++;
      checkOnSwitch.current = undefined;
      unsubscribe();
    };
  }, [ready, settings]);

  useEffect(() => {
    checkOnSwitch.current?.();
  }, [game]);

  return {
    poe1Theme: themes?.[0] ?? null,
    poe2Theme: themes?.[1] ?? null,
    isThemesSynced: !!themes,
  };
}
