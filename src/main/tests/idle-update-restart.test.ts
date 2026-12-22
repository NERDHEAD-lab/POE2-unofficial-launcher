import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { consumeTrayRestart, prepareTrayRestart } from "../idle-update-restart";

let dir: string;
vi.mock("electron", () => ({
  app: { isPackaged: true, getPath: () => dir, getVersion: () => "1.11.0" },
}));
vi.mock("../utils/logger", () => ({ logger: { warn: vi.fn() } }));
const argv = process.argv;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "poe-tray-test-"));
  process.argv = ["launcher.exe", "--updated"];
});
afterEach(() => {
  process.argv = argv;
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("only hides the matching NSIS restart once", () => {
  expect(consumeTrayRestart()).toBe(false);
  expect(prepareTrayRestart("1.11.0")).toBe(true);
  expect(consumeTrayRestart()).toBe(true);
  expect(consumeTrayRestart()).toBe(false);
});

it.each(["direct", "stale", "version", "corrupt"])(
  "discards a %s restart intent",
  (reason) => {
    vi.useFakeTimers();
    prepareTrayRestart(reason === "version" ? "1.12.0" : "1.11.0");
    if (reason === "direct") process.argv.pop();
    if (reason === "stale") vi.advanceTimersByTime(15 * 60_000);
    if (reason === "corrupt")
      fs.writeFileSync(path.join(dir, "idle-update-restart.json"), "{");
    expect(consumeTrayRestart()).toBe(false);
    expect(fs.readdirSync(dir)).toEqual([]);
  },
);
