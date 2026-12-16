import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KakaoChallengeGate } from "../kakao/cloudflare-challenge";
import { SecurityCenterWait } from "../kakao/security-center-wait";

const url = "https://security-center.kakaogames.com/auth";

function setup(trigger = "GAME_START_POE2") {
  const gate = new KakaoChallengeGate(vi.fn());
  const wc = {
    id: 6,
    send: vi.fn(),
    mainFrame: { frameToken: "original" },
    getURL: () => url,
    isLoadingMainFrame: () => false,
    isDestroyed: () => false,
  };
  const show = vi.fn(() => true);
  const report = vi.fn();
  const active = vi.fn(() => true);
  const wait = new SecurityCenterWait(gate, { show, report, active });
  gate.setTrigger(6, trigger);
  gate.commit(6, url);
  const doc = gate.pageState(6).documentId!;
  wait.commit(wc);
  const start = (target = "test-starter://open") => {
    wait.navigating(6, target);
    gate.beginNavigation(6);
  };
  return { gate, wc, doc, show, report, wait, start };
}

describe("hidden Kakao game authentication", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("recovers the actual stop without a sent request before the delayed reveal", () => {
    const { gate, wc, doc, start, wait, show, report } = setup();
    start();
    expect(gate.accepts(6, doc)).toBe(false);
    wait.stopped(wc);
    expect(gate.accepts(6, doc)).toBe(true);
    expect(wc.send).toHaveBeenCalledExactlyOnceWith("kakao:page-resumed");
    vi.advanceTimersByTime(8000);
    wait.reveal(6);
    expect(show).toHaveBeenCalledExactlyOnceWith(6);
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "visible");
    vi.advanceTimersByTime(90000);
    expect(show).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("replays only a matching request received during the external call", () => {
    const { wc, doc, start, wait, show } = setup("GAME_START_POE1");
    start();
    wait.defer(6, doc + 1, true);
    wait.stopped(wc);
    expect(show).not.toHaveBeenCalled();
    start();
    wait.defer(6, doc, true);
    expect(show).not.toHaveBeenCalled();
    wait.stopped(wc);
    wait.stopped(wc);
    expect(show).toHaveBeenCalledExactlyOnceWith(6);
  });

  it.each([
    "new frame",
    "new navigation",
    "network request",
    "new document",
    "new task",
  ])("does not restore stale IPC after a %s", (change) => {
    const { wc, doc, start, wait, show, gate } = setup();
    start();
    wait.defer(6, doc, true);
    if (change === "new frame") wc.mainFrame = { frameToken: "replacement" };
    if (change === "new navigation") start("https://example.com/");
    if (change === "network request")
      gate.requestStarted({
        id: 10,
        webContentsId: 6,
        url,
        resourceType: "mainFrame",
      });
    if (change === "new document") gate.commit(6, url);
    if (change === "new task") gate.setTrigger(6, "ACCOUNT_VALIDATION");
    wait.stopped(wc);
    expect(gate.accepts(6, doc)).toBe(false);
    expect(show).not.toHaveBeenCalled();
  });

  it("limits hidden time even if the preload stalls or repeatedly requests hide", () => {
    const { wait, show, report } = setup("GAME_START_POE1");
    vi.advanceTimersByTime(29999);
    wait.hidden(6);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(show).toHaveBeenCalledExactlyOnceWith(6);
    expect(report).toHaveBeenCalledWith("POE1", "visible");
    wait.hidden(6);
    expect(report).toHaveBeenLastCalledWith("POE1", "hidden");
    show.mockReturnValue(false);
    vi.advanceTimersByTime(30000);
    expect(report).toHaveBeenLastCalledWith("POE1", "failed");
  });

  it("ends an unresolved transition and disallows late status updates from the failed task", () => {
    const { gate, doc, start, show, report } = setup();
    start("https://example.com/");
    vi.advanceTimersByTime(30000);
    expect(show).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "failed");
    gate.setTrigger(8, "GAME_START_POE2", 6);
    gate.commit(8, url);
    expect(gate.accepts(8, gate.pageState(8).documentId)).toBe(false);
    gate.commit(6, url);
    expect(gate.accepts(6, gate.pageState(6).documentId)).toBe(false);
    gate.setTrigger(6, "GAME_START_POE2");
    gate.commit(6, url);
    expect(gate.accepts(6, doc)).toBe(false);
    expect(gate.accepts(6, gate.pageState(6).documentId)).toBe(true);
  });

  it("blocks late visibility and timeout IPC even when a sibling completed the launch", () => {
    const { wait, gate, doc, show, report } = setup();
    gate.setTrigger(7, "GAME_START_POE2", 6);
    gate.setTrigger(8, "ACCOUNT_VALIDATION");
    expect(wait.managesTimeout(6)).toBe(true);
    expect(wait.managesTimeout(7)).toBe(true);
    expect(wait.managesTimeout(8)).toBe(false);
    wait.finish("POE2");
    expect(gate.accepts(6, doc)).toBe(false);
    vi.advanceTimersByTime(31000);
    expect(show).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it("unlocks only the interrupted game when its opener starts a different task", () => {
    const { wait, gate, report } = setup();
    gate.setTrigger(7, "GAME_START_POE2", 6);
    wait.replacing(7, "GAME_START_POE1");
    vi.advanceTimersByTime(31000);
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "cancelled");
  });

  it("preserves the hidden deadline but not the old prompt when security reloads", () => {
    const { gate, wc, doc, wait, show, start } = setup();
    vi.advanceTimersByTime(20000);
    start();
    wait.defer(6, doc, true);
    gate.commit(6, url);
    wc.mainFrame = { frameToken: "reloaded" };
    wait.commit(wc);
    wait.stopped(wc);
    vi.advanceTimersByTime(9999);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(show).toHaveBeenCalledExactlyOnceWith(6);
  });

  it("does not turn a failed show into an invisible unlimited wait", () => {
    const { wait, show, report } = setup();
    show.mockImplementation(() => {
      throw new Error("window closed");
    });
    wait.reveal(6);
    vi.advanceTimersByTime(60000);
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "failed");
  });

  it.each(["ACCOUNT_VALIDATION", "ACCOUNT_MANUAL_LOGIN"])(
    "leaves %s alone",
    (trigger) => {
      const { wait, show, report } = setup(trigger);
      expect(wait.reveal(6)).toBe(false);
      vi.advanceTimersByTime(30000);
      expect(show).not.toHaveBeenCalled();
      expect(report).not.toHaveBeenCalled();
    },
  );

  it("defers to another verification and re-arms the hidden deadline after it ends", () => {
    const { gate, wait, show, report } = setup();
    gate.setTrigger(7, "GAME_START_POE2", 6);
    const request = {
      id: 1,
      url: "https://poe.kakaogames.com/",
      resourceType: "mainFrame",
      webContentsId: 7,
    };
    gate.requestStarted(request);
    gate.responseStarted({
      ...request,
      statusCode: 403,
      responseHeaders: { "cf-mitigated": ["challenge"] },
    });
    vi.advanceTimersByTime(31000);
    expect(show).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    gate.requestFailed({ id: 1, webContentsId: 7 });
    wait.resume([6, 7]);
    vi.advanceTimersByTime(30000);
    expect(show).toHaveBeenCalledExactlyOnceWith(6);
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "visible");
  });
});
