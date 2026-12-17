import { isShutdownRequested } from "../app-shutdown";
import { eventBus } from "../events/EventBus";
import {
  EventType,
  type AppContext,
  type GameStatusChangeEvent,
} from "../events/types";
import { getGameStatus } from "../state/GameStatusStore";

import type { AppConfig } from "../../shared/types";
import type { BrowserWindow } from "electron";

const latestAttempts = new Map<AppConfig["activeGame"], symbol>();

export function createKakaoStartGuard(
  gameId: AppConfig["activeGame"],
  context: AppContext,
) {
  const attempt = Symbol();
  const serviceId = "Kakao Games";
  latestAttempts.set(gameId, attempt);

  return (interrupted = false): boolean => {
    if (latestAttempts.get(gameId) !== attempt) return true;
    const { status } = getGameStatus(gameId, serviceId);
    // Install-path refreshes preserve the phase but replace the cached status object.
    if (status !== "preparing" && status !== "processing") return true;
    if (!interrupted && !isShutdownRequested()) return false;

    latestAttempts.delete(gameId);
    void eventBus.emit<GameStatusChangeEvent>(
      EventType.GAME_STATUS_CHANGE,
      context,
      {
        gameId,
        serviceId,
        status: "idle",
      },
    );
    return true;
  };
}

// A fragment-only navigation never starts a new preload. Leave the existing
// document first, without adding cache-busting parameters to the official URL.
export async function loadKakaoStartUrl(
  window: BrowserWindow,
  url: string,
  isInterrupted: () => boolean,
) {
  const current = window.webContents.getURL().split("#")[0];
  if (current && current === new URL(url).href.split("#")[0]) {
    await window.loadURL("about:blank");
    if (isInterrupted() || window.isDestroyed()) return;
  }
  await window.loadURL(url);
}
