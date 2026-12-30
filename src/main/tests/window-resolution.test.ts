import { beforeEach, expect, it, vi } from "vitest";

import { applyResolutionRules } from "../utils/window-resolution";

import type { BrowserWindow } from "electron";

const area = vi.hoisted(() => ({ width: 1920, height: 1040 }));
vi.mock("electron", () => ({
  screen: { getDisplayNearestPoint: () => ({ workAreaSize: area }) },
}));
vi.mock("../utils/logger", () => ({ logger: { log: vi.fn() } }));

beforeEach(() => {
  Object.assign(area, { width: 1920, height: 1040 });
});

function windowFixture(width = 1440, height = 960) {
  let resizable = false;
  let maximizable = false;
  let maximized = false;
  let fullscreen = false;
  const calls: string[] = [];
  const win = {
    isDestroyed: () => false,
    getBounds: () => ({ x: 0, y: 0, width, height }),
    getSize: () => [width, height],
    isResizable: () => resizable,
    isMaximizable: () => maximizable,
    isMaximized: () => maximized,
    isFullScreen: () => fullscreen,
    setResizable(value: boolean) {
      resizable = value;
      calls.push("resize " + value);
    },
    setMaximizable(value: boolean) {
      maximizable = value;
      calls.push("maximize " + value);
    },
    setSize(w: number, h: number) {
      expect(resizable).toBe(true);
      width = w;
      height = h;
      calls.push("size");
    },
    center: () => calls.push("center"),
    setAspectRatio: () => calls.push("aspect"),
    maximize() {
      maximized = true;
      calls.push("maximized");
    },
    unmaximize() {
      maximized = false;
      calls.push("restored");
    },
    setFullScreen(value: boolean) {
      if (value) expect(resizable && maximizable).toBe(true);
      fullscreen = value;
      calls.push("fullscreen " + value);
    },
  };
  return { win: win as unknown as BrowserWindow, calls };
}

it.each([
  [1440, 960],
  [1431, 969],
])("keeps a matching fixed window untouched at %i x %i", (width, height) => {
  const { win, calls } = windowFixture(width, height);
  expect(applyResolutionRules(win, {})).toBe(false);
  expect(calls).toEqual([]);
});

it.each([
  [1430, 960],
  [1440, 970],
])(
  "unlocks, resizes and centers only once at the DPI tolerance boundary %i x %i",
  (width, height) => {
    const { win, calls } = windowFixture(width, height);
    expect(applyResolutionRules(win, {})).toBe(true);
    expect(applyResolutionRules(win, {})).toBe(false);
    expect(calls).toEqual(["resize true", "size", "center", "resize false"]);
  },
);

it.each([
  [1450, 970, "1440x960"],
  [1449, 970, "1080x720"],
  [1450, 969, "1080x720"],
  [1090, 730, "1080x720"],
  [1089, 730, "fullscreen"],
  [1090, 729, "fullscreen"],
] as const)("preserves the auto mode at %i x %i", (width, height, mode) => {
  Object.assign(area, { width, height });
  const { win, calls } = windowFixture();
  const report = vi.fn();
  applyResolutionRules(win, { autoResolution: true }, report);
  expect(report).toHaveBeenCalledExactlyOnceWith(mode);
  expect(win.isMaximized()).toBe(mode === "fullscreen");
  expect(win.isFullScreen()).toBe(false);
  if (mode === "1080x720") expect(win.getSize()).toEqual([1080, 720]);
  calls.length = 0;
  applyResolutionRules(win, {});
  expect(calls).toEqual([]);
});

it.each([true, false])(
  "restores fixed constraints after a large window (auto %s)",
  (autoResolution) => {
    area.width = 1024;
    const { win, calls } = windowFixture();
    applyResolutionRules(win, { autoResolution, resolutionMode: "fullscreen" });
    expect(win.isFullScreen()).toBe(!autoResolution);
    expect(win.isMaximized()).toBe(autoResolution);
    calls.length = 0;
    const fixed = {
      autoResolution: false,
      resolutionMode: "1440x960",
    } as const;
    applyResolutionRules(win, fixed);
    applyResolutionRules(win, fixed);
    expect(calls).toEqual([
      autoResolution ? "restored" : "fullscreen false",
      "resize false",
      "maximize false",
    ]);
  },
);
