import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { DEFAULT_CONFIG } from "../../shared/config";
import { GameDisplayContext } from "../settings/game-display-context";
import { getGameStartButtonLabel } from "../utils/game-start-label";
import GameStartButton from "./GameStartButton";

import type { GameVisibility } from "../../shared/game-visibility";
import type { ActiveGame } from "../../shared/types";

it.each([
  ["idle", false, "게임 시작"],
  ["uninstalled", true, "설치하기"],
  ["idle", true, "업데이트"],
  ["install_check_blocked", true, "경로 확인"],
] as const)(
  "shows the selected game only in dual mode for %s (update %s)",
  async (status, update, label) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const onClick = vi.fn();
    const show = async (
      activeGame: ActiveGame,
      visibleGames: GameVisibility,
      showGameNameOnButton = DEFAULT_CONFIG.showGameNameOnButton,
    ) => {
      await act(async () =>
        root.render(
          <GameDisplayContext.Provider
            value={{ activeGame, visibleGames, showGameNameOnButton }}
          >
            <GameStartButton
              onClick={onClick}
              label={getGameStartButtonLabel(status, update)}
            />
          </GameDisplayContext.Provider>,
        ),
      );
      return host.querySelector("button")!.textContent;
    };
    try {
      expect(await show("POE1", "both")).toBe(`${label} PoE`);
      expect(await show("POE2", "both")).toBe(`${label} PoE 2`);
      expect(await show("POE2", "both", false)).toBe(label);
      expect(await show("POE1", "both", false)).toBe(label);
      expect(await show("POE2", "POE2")).toBe(label);
      expect(await show("POE1", "POE1")).toBe(label);
      expect(onClick).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  },
);
