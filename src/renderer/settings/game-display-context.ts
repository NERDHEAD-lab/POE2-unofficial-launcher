import { createContext, type ComponentProps } from "react";

import { DEFAULT_CONFIG } from "../../shared/config";

import type { AppConfig } from "../../shared/types";
import type GameSelector from "../components/GameSelector";

export const GameDisplayContext = createContext<
  Pick<
    ComponentProps<typeof GameSelector>,
    "activeGame" | "visibleGames" | "poe1Theme" | "poe2Theme"
  > &
    Pick<AppConfig, "showGameNameOnButton">
>({
  activeGame: DEFAULT_CONFIG.activeGame,
  visibleGames: DEFAULT_CONFIG.visibleGames,
  showGameNameOnButton: DEFAULT_CONFIG.showGameNameOnButton,
});
