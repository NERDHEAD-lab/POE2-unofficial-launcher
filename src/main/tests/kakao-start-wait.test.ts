import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KakaoChallengeGate } from "../kakao/cloudflare-challenge";
import { KakaoStartWait } from "../kakao/start-wait";

const url = "https://pathofexile2.kakaogames.com/main";

function setup() {
  const report = vi.fn();
  const gate = new KakaoChallengeGate(
    (id) => wait.pause(id),
    (ids) => wait.resume(ids),
  );
  const wait = new KakaoStartWait(gate, report);
  const start = (trigger = "GAME_START_POE2") => {
    gate.setTrigger(1, trigger);
    wait.bindRoot(1);
  };
  start();
  return { report, gate, wait, start };
}

describe("Kakao launch before the first page handler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("expires an unresponsive retry on its own deadline and rejects late pages", () => {
    const { gate, start, report } = setup();
    vi.advanceTimersByTime(15000);
    start();
    gate.commit(1, url);
    gate.setTrigger(2, "GAME_START_POE2", 1);
    vi.advanceTimersByTime(29999);
    expect(report).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "timeout");
    gate.commit(2, url);
    expect(gate.pageState(2).blocked).toBe(true);
    expect(gate.pageState(1).blocked).toBe(true);
  });

  it("hands off to an authentication popup without limiting user input", () => {
    const { gate, wait, report } = setup();
    gate.setTrigger(2, "GAME_START_POE2", 1);
    gate.commit(2, "https://security-center.kakaogames.com/auth");
    wait.handoff(2);
    vi.advanceTimersByTime(60000);
    expect(report).not.toHaveBeenCalled();
    expect(gate.pageState(2).blocked).toBe(false);
  });

  it("resumes after a long Cloudflare check without accepting unrelated windows", () => {
    const { gate, wait, report } = setup();
    const request = { id: 5, webContentsId: 1, url, resourceType: "mainFrame" };
    gate.requestStarted(request);
    gate.responseStarted({
      ...request,
      statusCode: 403,
      responseHeaders: { "Cf-Mitigated": ["challenge"] },
    });
    gate.commit(1, url);
    vi.advanceTimersByTime(60000);
    expect(report).not.toHaveBeenCalled();
    const next = { ...request, id: 6 };
    gate.requestStarted(next);
    gate.responseStarted({ ...next, statusCode: 200 });
    gate.commit(1, url);
    wait.handoff(99);
    vi.advanceTimersByTime(30000);
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "timeout");
  });

  it("releases only the replaced game and respects completion of its successor", () => {
    const { wait, start, report } = setup();
    start("GAME_START_POE1");
    wait.finish("POE1");
    vi.advanceTimersByTime(60000);
    expect(report).toHaveBeenCalledExactlyOnceWith("POE2", "cancelled");
  });
});
