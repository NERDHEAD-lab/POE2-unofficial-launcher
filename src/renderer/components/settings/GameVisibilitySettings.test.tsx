import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { GameDisplayContext } from "../../settings/game-display-context";
import { GameVisibilitySettings } from "./GameVisibilitySettings";

import type { GameVisibility } from "../../../shared/game-visibility";

it("shows a passive switching guide and a separate live button example only for both games", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const setConfig = vi.fn();
  vi.stubGlobal("electronAPI", { setConfig });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (visibleGames: GameVisibility, showGameNameOnButton: boolean) =>
    act(async () =>
      root.render(
        <GameDisplayContext.Provider
          value={{ activeGame: "POE2", visibleGames, showGameNameOnButton }}
        >
          <GameVisibilitySettings onShowToast={vi.fn()} isHighlighted={false} />
        </GameDisplayContext.Provider>,
      ),
    );
  try {
    await show("both", true);
    const demo = host.querySelector<HTMLImageElement>(
      ".game-switch-guide img",
    )!;
    const example = host.querySelector<HTMLElement>(".game-start-preview")!;
    expect(demo.src).toContain("how-to-use-tooltip.gif");
    expect(host.querySelector(".logo-container")).toBeNull();
    expect(example.textContent).toBe("게임 시작 PoE 2");
    expect(example.closest("button, [role=button]")).toBeNull();
    await act(async () => {
      demo.click();
      example.click();
    });
    expect(setConfig).not.toHaveBeenCalled();
    await show("both", false);
    expect(host.querySelector(".game-start-preview")?.textContent).toBe(
      "게임 시작",
    );
    expect(host.querySelector(".game-switch-guide img")).toBe(demo);
    await show("POE1", false);
    expect(
      host.querySelector(".game-switch-guide, .game-start-preview"),
    ).toBeNull();
    expect(host.querySelector(".single-game img")?.getAttribute("alt")).toBe(
      "POE Logo",
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
