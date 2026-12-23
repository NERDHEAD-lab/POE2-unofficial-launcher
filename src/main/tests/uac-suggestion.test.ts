import { beforeEach, describe, expect, it, vi } from "vitest";

import { SimpleUacBypass } from "../utils/uac/uac-migration";

const execute = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ app: {} }));
vi.mock("../utils/logger", () => ({ logger: {} }));
vi.mock("../utils/powershell", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PowerShellManager: { getInstance: () => ({ execute }) },
}));
vi.mock("fs", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  existsSync: (path: string) => path === "C:\\Example\\KakaogamesStarter.exe",
}));

describe("starter suggestion probe", () => {
  beforeEach(() => {
    execute.mockReset().mockImplementation(async (command: string) => ({
      code: 0,
      stdout:
        command.includes("KakaogamesStarter") && !command.includes("Layers")
          ? 'OK:"C:\\Example\\KakaogamesStarter.exe" "%1"'
          : "OK:",
      stderr: "",
    }));
  });

  it("suggests only after confirming that the installed starter has no setting", async () => {
    expect(await SimpleUacBypass.canSuggestUacBypass()).toBe(true);
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("Layers"),
      false,
      "redact",
    );
  });

  it.each([
    { code: 1, stdout: "OK:", stderr: "" },
    { code: 0, stdout: "", stderr: "" },
    { code: 0, stdout: "OK:", stderr: "access denied" },
    { code: 0, stdout: "OK:RUNASINVOKER", stderr: "" },
  ])("does not suggest on unavailable or enabled status %j", async (result) => {
    const read = execute.getMockImplementation()!;
    execute.mockImplementation((command: string) =>
      command.includes("Layers") ? result : read(command),
    );
    expect(await SimpleUacBypass.canSuggestUacBypass()).toBe(false);
  });
});
