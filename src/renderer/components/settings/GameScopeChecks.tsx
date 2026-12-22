import {
  isVisibleGame,
  type GameVisibility,
} from "../../../shared/game-visibility";
import { ACTIVE_GAMES } from "../../../shared/types";
import { CheckInput } from "./items/SettingCheck";
import "./GameScopeChecks.css";

export function GameScopeChecks({
  value,
  onChange,
  disabled = false,
}: {
  value: GameVisibility;
  onChange: (next: GameVisibility) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label="표시할 게임" className="game-scope-checks">
      {ACTIVE_GAMES.map((game, i) => {
        const checked = isVisibleGame(value, game);
        const last = checked && value !== "both";
        return (
          <label
            key={game}
            className="checkbox-wrapper"
            title={last ? "다른 게임을 먼저 선택해 주세요." : undefined}
          >
            <CheckInput
              checked={checked}
              disabled={disabled || last}
              onChange={(e) =>
                onChange(
                  e.target.checked ? "both" : game === "POE1" ? "POE2" : "POE1",
                )
              }
            />
            PoE {i + 1}
          </label>
        );
      })}
    </div>
  );
}
