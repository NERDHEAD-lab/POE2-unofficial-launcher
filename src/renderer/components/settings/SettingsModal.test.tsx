import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import SettingsModal from "./SettingsModal";
import { GAME_TOOLS } from "../../settings/game-tools";

it("finishes pending shortcut navigation when uncovered and preserves the user's position after a completed scroll", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const original = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView",
  );
  const visited: string[] = [];
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value(this: HTMLElement) {
      visited.push(
        this.querySelector(".label-wrapper")?.textContent?.trim() ?? "",
      );
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = async (id: string, covered: boolean) => {
    await act(async () =>
      root.render(
        <SettingsModal
          isOpen
          onClose={() => {}}
          initialSettingId={id}
          covered={covered}
        />,
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
  };
  const settle = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
  };
  try {
    const repair = GAME_TOOLS.repair;
    await render(repair.id, false);
    await render(repair.id, true);
    await settle();
    expect(visited).toEqual([]);
    await render(repair.id, false);
    await settle();
    expect(visited).toEqual([repair.label]);
    await render(repair.id, true);
    await render(repair.id, false);
    await settle();
    expect(visited).toEqual([repair.label]);

    const reservation = GAME_TOOLS.reservation;
    await render(reservation.id, true);
    await settle();
    await render(reservation.id, false);
    await settle();
    expect(visited).toEqual([repair.label, reservation.label]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (original)
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
