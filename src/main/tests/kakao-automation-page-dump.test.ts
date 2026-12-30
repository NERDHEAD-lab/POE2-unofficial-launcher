import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  discardAutomationDumpSession,
  dumpAutomationPage,
  startAutomationDumpSession,
} from "../kakao/automation-page-dump";

import type { BrowserWindow } from "electron";

const mocks = vi.hoisted(() => ({
  rm: vi.fn(),
  mkdir: vi.fn(),
  writeFile: vi.fn(),
  loggerError: vi.fn(),
  loggerLog: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("node:fs/promises", () => ({
  default: {
    rm: mocks.rm,
    mkdir: mocks.mkdir,
    writeFile: mocks.writeFile,
  },
}));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(
      () => String.raw`C:\Users\test\AppData\Roaming\POE2 Unofficial Launcher`,
    ),
    isPackaged: true,
  },
}));

vi.mock("../utils/logger", () => ({
  logger: {
    error: mocks.loggerError,
    log: mocks.loggerLog,
    warn: mocks.loggerWarn,
  },
}));

function diagnosticWindow(url: string) {
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => url,
    isDestroyed: () => false,
    executeJavaScript: vi.fn(async () => null),
    capturePage: vi.fn(),
  });
  return {
    contents,
    win: {
      id: 1,
      isDestroyed: () => false,
      getTitle: () => "Kakao game fixture",
      isVisible: () => false,
      isFocused: () => false,
      getBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      webContents: contents,
    } as unknown as BrowserWindow,
  };
}

describe("Kakao automation page dumps", () => {
  beforeEach(() => {
    delete process.env.VITE_KAKAO_PAGE_DUMP;
    mocks.rm.mockReset();
    mocks.mkdir.mockClear();
    mocks.writeFile.mockClear();
    mocks.loggerError.mockClear();
    mocks.loggerLog.mockClear();
    mocks.loggerWarn.mockClear();
  });

  it.each([
    ["https://accounts.kakao.com/login?continue=example", undefined],
    ["https://member.kakaogames.com/login?code=fixture", "GAME_START_POE2"],
    ["https://poe.kakaogames.com/", "ACCOUNT_MANUAL_LOGIN"],
  ])(
    "does not capture an authentication page at %s",
    async (url, triggerContext) => {
      const { contents, win } = diagnosticWindow(url);
      await dumpAutomationPage(win, {
        reason: "login-visible",
        triggerContext,
      });
      expect(contents.executeJavaScript).not.toHaveBeenCalled();
      expect(contents.capturePage).not.toHaveBeenCalled();
      expect(mocks.writeFile).not.toHaveBeenCalled();
    },
  );

  it("discards an in-flight screenshot when its document changes", async () => {
    const { contents, win } = diagnosticWindow("https://poe.kakaogames.com");
    contents.capturePage.mockImplementationOnce(async () => {
      contents.emit("did-navigate", {}, "https://accounts.kakao.com/login");
      return { toPNG: () => Buffer.from("new-document-pixels") };
    });
    await dumpAutomationPage(win, { reason: "navigated-during-capture" });
    expect(contents.capturePage).toHaveBeenCalledOnce();
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(mocks.loggerError).not.toHaveBeenCalled();
    await discardAutomationDumpSession("test-finished");
  });

  it("does not surface transient Windows directory cleanup races", async () => {
    const cleanupError = Object.assign(new Error("directory not empty"), {
      code: "ENOTEMPTY",
    });
    mocks.rm.mockRejectedValueOnce(cleanupError);

    startAutomationDumpSession({
      gameId: "POE2",
      serviceId: "Kakao Games",
      triggerContext: "GAME_START",
    });

    await expect(
      discardAutomationDumpSession("status-idle"),
    ).resolves.toBeUndefined();

    expect(mocks.rm).toHaveBeenCalledWith(
      expect.stringContaining("kakao-page-dumps"),
      expect.objectContaining({
        force: true,
        maxRetries: 5,
        recursive: true,
        retryDelay: 100,
      }),
    );
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      expect.stringContaining("Diagnostic dump directory cleanup was skipped"),
    );
  });
});
