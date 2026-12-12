import React, { useEffect } from "react";

import { CONFIG_KEYS } from "../../shared/config";
import {
  AppConfig,
  RevalidateThemeColorsEventDetail,
} from "../../shared/types";
import { logger } from "../utils/logger";
import { extractThemeColors } from "../utils/theme";

/**
 * Silent component that listens for theme revalidation events
 * and handles background extraction and caching.
 */
const ThemeRevalidator: React.FC<{
  onSource?: (
    game: AppConfig["activeGame"],
    source: string,
    hash: string,
  ) => void;
}> = ({ onSource }) => {
  useEffect(() => {
    const latest = new Map<string, symbol>();
    let writes = Promise.resolve();
    const readCache = async () =>
      ((await window.electronAPI.getConfig(
        CONFIG_KEYS.THEME_CACHE,
      )) as AppConfig["themeCache"]) ?? {};
    const handleRevalidate = async (event: Event) => {
      const customEvent =
        event as CustomEvent<RevalidateThemeColorsEventDetail>;
      const { game, assetPath } = customEvent.detail;

      if (!window.electronAPI) return;
      const request = Symbol();
      latest.set(game, request);

      try {
        const fsHash = await window.electronAPI
          .getFileHash(assetPath)
          .catch((error) => {
            if (latest.get(game) === request) onSource?.(game, assetPath, "");
            throw error;
          });
        if (latest.get(game) !== request) return;
        onSource?.(game, assetPath, fsHash);
        const cached = (await readCache())[game];
        if (latest.get(game) !== request) return;
        if (
          cached &&
          cached.hash === fsHash &&
          cached.assetPath === assetPath
        ) {
          logger.log(`[Theme] ${game} theme is already up-to-date in cache.`);
          return;
        }

        logger.log(
          `[Theme] Extracting colors (Revalidate) for ${game} from: ${assetPath}`,
        );
        const colors = await extractThemeColors(assetPath);

        // Both games share one config key. Only serialize the read/merge/write.
        const save = async () => {
          if (latest.get(game) !== request) return;
          const cache = await readCache();
          if (latest.get(game) !== request) return;
          await window.electronAPI.setConfig(CONFIG_KEYS.THEME_CACHE, {
            ...cache,
            [game]: { ...colors, hash: fsHash, assetPath },
          });
        };
        writes = writes.then(save, save);
        await writes;
      } catch (err) {
        logger.error(`[Theme] Failed to revalidate ${game} theme:`, err);
      }
    };

    window.addEventListener("REVALIDATE_THEME_COLORS", handleRevalidate);
    return () => {
      latest.clear();
      window.removeEventListener("REVALIDATE_THEME_COLORS", handleRevalidate);
    };
  }, [onSource]);

  return null;
};

export default ThemeRevalidator;
