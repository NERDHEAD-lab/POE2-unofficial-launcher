import { describe, expect, it } from "vitest";

import { getLauncherTitle } from "./naming";

describe("launcher title", () => {
  it("marks a development build even when the version matches a release", () => {
    expect(getLauncherTitle("PoE 2", "1.10.1", false, true)).toBe(
      "[DEV] PoE 2 Unofficial Launcher v1.10.1",
    );
    expect(getLauncherTitle("PoE 2", "1.10.1", false, false)).toBe(
      "PoE 2 Unofficial Launcher v1.10.1",
    );
  });

  it("keeps the game name and low-resolution indicator in a development build", () => {
    expect(getLauncherTitle("PoE", "1.10.1", true, true)).toBe(
      "[DEV] PoE Unofficial Launcher v1.10.1 [저해상도 모드]",
    );
  });
});
