import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameBackground } from "./useGameBackground";
import { useGameThemes } from "./useGameThemes";
import { useLauncherConfig } from "./useLauncherConfig";
import { DEFAULT_CONFIG } from "../../shared/config";
import GameSelector from "../components/GameSelector";
import ThemeRevalidator from "../components/ThemeRevalidator";

vi.mock("../utils/theme", () => ({ extractThemeColors: async () => ({}) }));
vi.mock("../utils/logger", () => ({
  logger: { log: vi.fn(), error: vi.fn() },
}));

function Launcher() {
  const { config, isConfigLoaded, handleGameChange } = useLauncherConfig();
  const { activeGame } = config;
  const themes = useGameThemes(
    isConfigLoaded,
    config.remoteThemeSettings,
    activeGame,
  );
  const { bgImage, bgOpacity } = useGameBackground(activeGame, isConfigLoaded);
  return (
    <>
      <GameSelector activeGame={activeGame} onGameChange={handleGameChange} />
      <output>
        {[activeGame, bgImage, bgOpacity, themes.poe1Theme?.id].join("/")}
      </output>
    </>
  );
}

describe("launcher game switching", () => {
  let host: HTMLDivElement;
  let root: Root;
  let changed: (key: string, value: unknown) => void;
  let synced: () => void;
  const save = vi.fn<(key: string, value: unknown) => Promise<void>>();
  const read = vi.fn<(key?: string) => Promise<unknown>>();
  const theme = vi.fn<() => Promise<unknown>>();
  const state = () => host.querySelector("output")?.textContent;
  const select = (index: number) =>
    act(async () => host.querySelectorAll("img")[index].click());
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    save.mockReset().mockResolvedValue(undefined);
    read.mockReset().mockResolvedValue(DEFAULT_CONFIG);
    theme.mockReset().mockResolvedValue(null);
    vi.stubGlobal("electronAPI", {
      getConfig: read,
      setConfig: save,
      getActiveTheme: theme,
      onConfigChange: (callback: typeof changed) => {
        changed = callback;
        return vi.fn();
      },
      onThemeSynced: (callback: typeof synced) => {
        synced = callback;
        return vi.fn();
      },
    });
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps both theme caches when a superseded hash finishes last", async () => {
    const delayed = Promise.withResolvers<string>();
    window.electronAPI.getFileHash = vi.fn(async (path) =>
      path === "old" ? delayed.promise : path,
    );
    let cache: unknown = {};
    read.mockImplementation(async () => cache);
    save.mockImplementation(async (_, value) => {
      cache = value;
    });
    const onSource = vi.fn();
    await act(async () =>
      root.render(<ThemeRevalidator onSource={onSource} />),
    );
    const check = (game: string, assetPath: string) =>
      window.dispatchEvent(
        new CustomEvent("REVALIDATE_THEME_COLORS", {
          detail: { game, assetPath },
        }),
      );
    await act(async () => {
      check("POE1", "old");
      check("POE1", "one");
      check("POE2", "two");
    });
    await act(async () => delayed.resolve("old"));
    expect(onSource.mock.calls).toEqual([
      ["POE1", "one", "one"],
      ["POE2", "two", "two"],
    ]);
    expect(cache).toEqual({
      POE1: { assetPath: "one", hash: "one" },
      POE2: { assetPath: "two", hash: "two" },
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("takes the second click before the first write returns and ignores its late echo", async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    save.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await act(async () => root.render(<Launcher />));
    await select(1);
    expect(state()).toBe("POE2/POE1/0/");
    await select(0);
    expect(state()).toBe("POE1/POE1/1/");
    expect(save.mock.calls.map(([, game]) => game)).toEqual(["POE2", "POE1"]);
    await act(async () => {
      changed("activeGame", "POE2");
      first.resolve();
    });
    expect(state()).toBe("POE1/POE1/1/");
    await act(async () => {
      changed("activeGame", "POE1");
      second.resolve();
    });
    await tick(500);
    expect(state()).toBe("POE1/POE1/1/");
    expect(theme).toHaveBeenCalledTimes(2);
  });

  it("retargets the image during the reveal delay and recovers the current failed write", async () => {
    await act(async () => root.render(<Launcher />));
    await select(1);
    await tick(400);
    await tick(25);
    expect(state()).toBe("POE2/POE2/0/");
    await select(0);
    await tick(0);
    await tick(50);
    expect(state()).toBe("POE1/POE1/1/");
    save.mockRejectedValueOnce(new Error("write failed"));
    read.mockResolvedValueOnce("POE1");
    await select(1);
    expect(state()).toBe("POE1/POE1/1/");
  });

  it("cannot roll back a newer selection from a delayed error recovery or theme result", async () => {
    const old = Promise.withResolvers<unknown>();
    const rollback = Promise.withResolvers<unknown>();
    theme.mockReturnValueOnce(old.promise);
    await act(async () => root.render(<Launcher />));
    save.mockRejectedValueOnce(new Error("write failed"));
    read.mockReturnValueOnce(rollback.promise);
    await select(1);
    await select(0);
    theme.mockResolvedValueOnce({ id: "fresh" });
    await act(async () => {
      synced();
    });
    await act(async () => {
      rollback.resolve("POE2");
      old.resolve({ id: "old" });
    });
    expect(state()).toBe("POE1/POE1/1/fresh");
  });
});
