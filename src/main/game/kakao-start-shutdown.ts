import { isShutdownRequested } from "../app-shutdown";
import { eventBus } from "../events/EventBus";
import {
  EventType,
  type AppContext,
  type GameStatusChangeEvent,
} from "../events/types";
import { getGameStatus } from "../state/GameStatusStore";

import type { AppConfig } from "../../shared/types";

const latestAttempts = new Map<AppConfig["activeGame"], symbol>();

export function createKakaoStartShutdownGuard(
  gameId: AppConfig["activeGame"],
  context: AppContext,
) {
  const attempt = Symbol();
  const serviceId = "Kakao Games";
  latestAttempts.set(gameId, attempt);

  return (interrupted = false): boolean => {
    if (!interrupted && !isShutdownRequested()) return false;

    const { status } = getGameStatus(gameId, serviceId);
    // Install-path refreshes preserve the phase but replace the cached status object.
    if (
      latestAttempts.get(gameId) === attempt &&
      (status === "preparing" || status === "processing")
    ) {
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
    }
    return true;
  };
}
