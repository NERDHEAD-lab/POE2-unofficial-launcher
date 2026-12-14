import type { ActiveGame } from "./types";

export type GameVisibility = "both" | ActiveGame;

export function gameVisibility(value: unknown): GameVisibility {
  return value === "POE1" || value === "POE2" ? value : "both";
}

export function isVisibleGame(visibility: unknown, game: ActiveGame) {
  const scope = gameVisibility(visibility);
  return scope === "both" || scope === game;
}

export function visibleSelection(visibility: unknown, current: ActiveGame) {
  const scope = gameVisibility(visibility);
  return scope === "both" ? current : scope;
}
