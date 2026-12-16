import { GAME_SERVICE_PROFILES } from "../../config/GameServiceProfiles";
import { EventType } from "../types";

import type { TwitchRewardService } from "../../services/TwitchRewardService";
import type {
  AppContext,
  ConfigChangeEvent,
  ConfigDeleteEvent,
  EventHandler,
  ProcessEvent,
} from "../types";

function rewards(context: AppContext) {
  return context.serviceManager.get<TwitchRewardService>("TwitchRewardService");
}

async function syncSettings(
  event: ConfigChangeEvent | ConfigDeleteEvent,
  context: AppContext,
) {
  const { key } = event.payload;
  if (
    key === "twitchRewardCheckEnabled" ||
    key === "twitchRewardCheckMode" ||
    key === "kakaoAccountId"
  ) {
    rewards(context)?.settingsChanged(key === "kakaoAccountId");
  }
}

export const TwitchRewardSettingsHandler: EventHandler<ConfigChangeEvent> = {
  id: "TwitchRewardSettingsHandler",
  targetEvent: EventType.CONFIG_CHANGE,
  handle: syncSettings,
};

export const TwitchRewardSettingsDeleteHandler: EventHandler<ConfigDeleteEvent> =
  {
    id: "TwitchRewardSettingsDeleteHandler",
    targetEvent: EventType.CONFIG_DELETE,
    handle: syncSettings,
  };

export const TwitchRewardGameStartHandler: EventHandler<ProcessEvent> = {
  id: "TwitchRewardGameStartHandler",
  targetEvent: EventType.PROCESS_START,
  condition: ({ payload }) =>
    payload.serviceId === "Kakao Games" &&
    GAME_SERVICE_PROFILES["Kakao Games"].processKeywords.some(
      (name) => name.toLowerCase() === payload.name.toLowerCase(),
    ),
  handle: async (_, context) => {
    rewards(context)?.gameStarted();
  },
};
