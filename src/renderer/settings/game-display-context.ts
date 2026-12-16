import { createContext, type ComponentProps } from "react";

import type GameSelector from "../components/GameSelector";

export const GameDisplayContext = createContext<
  Pick<
    ComponentProps<typeof GameSelector>,
    "activeGame" | "visibleGames" | "poe1Theme" | "poe2Theme"
  >
>({ activeGame: "POE2", visibleGames: "both" });
