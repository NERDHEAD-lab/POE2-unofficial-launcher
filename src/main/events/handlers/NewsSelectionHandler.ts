import { NEWS_KEYWORD_CONFIG_KEY } from "../../../shared/news-keywords";
import { NewsScheduleService } from "../../services/NewsScheduleService";
import { newsService } from "../../services/NewsService";
import { EventType } from "../types";

import type { AppConfig } from "../../../shared/types";
import type {
  AppContext,
  ConfigChangeEvent,
  ConfigDeleteEvent,
  EventHandler,
} from "../types";

function syncNewsConfig(key: string, context: AppContext) {
  if (
    key !== "activeGame" &&
    key !== "serviceChannel" &&
    key !== NEWS_KEYWORD_CONFIG_KEY
  )
    return;
  const schedule = context.serviceManager.get<NewsScheduleService>(
    "NewsScheduleService",
  );
  if (schedule) {
    schedule.settingsChanged();
  } else if (key !== NEWS_KEYWORD_CONFIG_KEY) {
    const config = context.getConfig() as AppConfig;
    newsService.setSelectedContext({
      game: config.activeGame,
      service: config.serviceChannel,
    });
  }
}

export const NewsSelectionHandler: EventHandler<ConfigChangeEvent> = {
  id: "NewsSelectionHandler",
  targetEvent: EventType.CONFIG_CHANGE,
  handle: async (event, context) => {
    syncNewsConfig(event.payload.key, context);
  },
};

export const NewsSettingsDeleteHandler: EventHandler<ConfigDeleteEvent> = {
  id: "NewsSettingsDeleteHandler",
  targetEvent: EventType.CONFIG_DELETE,
  handle: async (event, context) => {
    syncNewsConfig(event.payload.key, context);
  },
};
