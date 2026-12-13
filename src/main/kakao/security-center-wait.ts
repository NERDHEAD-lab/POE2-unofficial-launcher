import { SECURITY_CENTER_HIDDEN_TIMEOUT_MS } from "./visibility-policy";
import {
  isKakaoSecurityCenterUrl,
  isKakaoStarterInstallPopupUrl,
  type KakaoGameId,
} from "../../shared/kakao-url-policy";

import type { KakaoChallengeGate } from "./cloudflare-challenge";

type AuthContents = Pick<
  Electron.WebContents,
  "id" | "getURL" | "isDestroyed" | "isLoadingMainFrame" | "send"
> & {
  readonly mainFrame: Pick<Electron.WebFrameMain, "frameToken">;
};

interface Wait {
  wc: AuthContents;
  game: KakaoGameId;
  documentId: number;
  frame: string;
  url: string;
  timer?: ReturnType<typeof setTimeout>;
  deadline?: number;
  visible: boolean;
  external?: { reveal: boolean };
}

interface Actions {
  active(game: KakaoGameId): boolean;
  show(id: number): boolean;
  report(
    game: KakaoGameId,
    result: "visible" | "hidden" | "failed" | "cancelled",
  ): void;
}

/** Only the current game launch can own a Security Center user prompt. */
export class SecurityCenterWait {
  private current?: Wait;

  constructor(
    private readonly gate: KakaoChallengeGate,
    private readonly actions: Actions,
  ) {}

  managesTimeout(id: number) {
    return (
      !!this.current && this.gate.taskMembers(this.current.wc.id).includes(id)
    );
  }

  replacing(id: number, next: string) {
    const w = this.current;
    if (!w || !this.managesTimeout(id)) return;
    this.clear();
    if (next !== `GAME_START_${w.game}` && this.actions.active(w.game))
      this.actions.report(w.game, "cancelled");
  }

  finish(game: KakaoGameId) {
    if (this.current?.game === game) this.clear();
  }

  clear(id?: number) {
    const w = this.current;
    if (!w || (id !== undefined && id !== w.wc.id)) return;
    clearTimeout(w.timer);
    this.gate.finishDocument(w.wc.id, w.documentId);
    this.current = undefined;
  }

  commit(wc: AuthContents) {
    const game = this.gate.launchGame(wc.id);
    // A reload replaces the document and its pending IPC, not the hidden time budget.
    const previous = this.current;
    const deadline =
      previous?.timer && previous.game === game && this.managesTimeout(wc.id)
        ? previous.deadline
        : undefined;
    this.clear(wc.id);
    if (!game) return false;
    const url = URL.parse(wc.getURL());
    const { documentId } = this.gate.pageState(wc.id);
    if (
      !url ||
      url.protocol !== "https:" ||
      !isKakaoSecurityCenterUrl(url) ||
      isKakaoStarterInstallPopupUrl(url) ||
      documentId === null ||
      !this.gate.ownsDocument(wc.id, documentId)
    )
      return false;
    if (!this.actions.active(game)) {
      this.gate.finishDocument(wc.id, documentId);
      return false;
    }
    this.clear();
    this.current = {
      wc,
      game,
      documentId,
      frame: wc.mainFrame.frameToken,
      url: wc.getURL(),
      visible: false,
    };
    this.arm(this.current, deadline);
    return true;
  }

  navigating(id: number, target: string) {
    const w = this.current;
    if (!w || w.wc.id !== id) return;
    // Another start invalidates any earlier recovery, even back to the same URL.
    w.external = undefined;
    const protocol = URL.parse(target)?.protocol;
    if (
      protocol &&
      !/^(https?|about|data|blob|javascript|file|chrome|chrome-error|ftp|filesystem):$/.test(
        protocol,
      ) &&
      this.gate.accepts(id, w.documentId)
    )
      w.external = { reveal: false };
  }

  defer(id: number, documentId: number | null | undefined, visible: boolean) {
    const w = this.current;
    if (w?.external && w.wc.id === id && w.documentId === documentId)
      w.external.reveal = visible;
  }

  stopped(wc: AuthContents) {
    const w = this.current;
    if (!w?.external || w.wc !== wc || wc.isLoadingMainFrame()) return;
    const { reveal } = w.external;
    w.external = undefined;
    if (
      !this.sameFrame(w) ||
      wc.getURL() !== w.url ||
      !this.actions.active(w.game)
    )
      return;
    if (
      !this.gate.accepts(wc.id, w.documentId) &&
      !this.gate.restoreUnsentNavigation(wc.id, w.documentId)
    )
      return;
    // Preload only dispatches again if initial page setup was deferred.
    wc.send("kakao:page-resumed");
    if (reveal) this.reveal(wc.id);
  }

  hidden(id: number) {
    const w = this.current;
    if (!w || w.wc.id !== id || !w.visible) return;
    w.visible = false;
    this.arm(w);
    if (this.actions.active(w.game)) this.actions.report(w.game, "hidden");
  }

  resume(ids: number[]) {
    const w = this.current;
    if (w && ids.includes(w.wc.id)) this.arm(w);
  }

  private sameFrame(w: Wait) {
    return !w.wc.isDestroyed() && w.wc.mainFrame.frameToken === w.frame;
  }

  private arm(
    w: Wait,
    deadline = performance.now() + SECURITY_CENTER_HIDDEN_TIMEOUT_MS,
  ) {
    if (w.timer || w.visible) return;
    w.deadline = deadline;
    w.timer = setTimeout(
      () => {
        w.timer = undefined;
        if (this.current === w) this.reveal(w.wc.id);
      },
      Math.max(0, Math.ceil(deadline - performance.now())),
    );
  }

  /** Used by both the preload request and the main-process deadline. */
  reveal(id: number) {
    const w = this.current;
    if (!w || w.wc.id !== id) return false;
    if (
      !this.actions.active(w.game) ||
      !this.gate.ownsDocument(id, w.documentId)
    ) {
      this.clear();
      return true;
    }
    if (this.gate.taskBlocked(id)) return true;
    let visible = false;
    try {
      visible =
        this.gate.accepts(id, w.documentId) &&
        this.sameFrame(w) &&
        this.actions.show(id);
    } catch {
      // A native window can disappear during show. Never leave it waiting unseen.
    }
    if (this.current !== w) return true;
    if (visible) {
      clearTimeout(w.timer);
      w.timer = undefined;
      w.visible = true;
      this.actions.report(w.game, "visible");
    } else {
      this.clear();
      this.gate.retireTask(id);
      this.actions.report(w.game, "failed");
    }
    return true;
  }
}
