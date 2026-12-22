import type { KakaoGameId } from "../../shared/kakao-url-policy";
import type { KakaoChallengeGate } from "./cloudflare-challenge";

const FIRST_PAGE_TIMEOUT_MS = 30_000;

/** Covers the gap before a page handler can install its own timeout policy. */
export class KakaoStartWait {
  private pending?: { id: number; game: KakaoGameId };
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly gate: KakaoChallengeGate,
    private readonly report: (
      game: KakaoGameId,
      result: "timeout" | "cancelled",
    ) => void,
  ) {}

  bindRoot(id: number) {
    const game = this.gate.launchGame(id);
    const previous = this.pending;
    if (!game && previous?.id !== id) return;
    this.clear();
    if (previous && previous.game !== game)
      this.report(previous.game, "cancelled");
    if (!game) return;
    this.pending = { id, game };
    this.arm();
  }

  finish(game: KakaoGameId) {
    if (this.pending?.game === game) this.clear();
  }

  handoff(id: number) {
    if (this.pending && this.gate.taskMembers(id).includes(this.pending.id))
      this.clear();
  }

  pause(id: number) {
    if (this.pending && this.gate.taskMembers(id).includes(this.pending.id)) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  resume(ids: number[]) {
    if (this.pending && ids.includes(this.pending.id)) this.arm();
  }

  private clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }

  private arm() {
    const pending = this.pending;
    if (!pending || this.timer) return;
    this.timer = setTimeout(() => {
      if (this.pending !== pending) return;
      this.clear();
      if (this.gate.launchGame(pending.id) !== pending.game) return;
      this.gate.retireTask(pending.id);
      this.report(pending.game, "timeout");
    }, FIRST_PAGE_TIMEOUT_MS);
  }
}
