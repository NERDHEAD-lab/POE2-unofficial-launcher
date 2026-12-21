import { isShutdownCommitted, isShutdownRequested } from "../app-shutdown";
import { EventNotificationService } from "./EventNotificationService";
import { LogWatcher } from "./LogWatcher";
import { NewsScheduleService } from "./NewsScheduleService";
import { PatchReservationService } from "./PatchReservationService";
import { ProcessWatcher } from "./ProcessWatcher";
import { ScheduledTasksService } from "./ScheduledTasksService";
import { serviceManager } from "./ServiceManager";
import { themeCacheManager } from "./ThemeCacheManager";
import { TwitchRewardService } from "./TwitchRewardService";
import { UpdateSchedulerService } from "./UpdateSchedulerService";

import type { AppContext } from "../events/types";

export function registerCoreServices(appContext: AppContext) {
  serviceManager.register(themeCacheManager);
  serviceManager.register(new ProcessWatcher(appContext, isShutdownRequested));
  serviceManager.register(new LogWatcher(appContext));
  serviceManager.register(
    new PatchReservationService(appContext, isShutdownCommitted),
  );
  serviceManager.register(new UpdateSchedulerService(appContext));
  serviceManager.register(new EventNotificationService(appContext));
  const scheduledTasks = new ScheduledTasksService();
  serviceManager.register(scheduledTasks);
  serviceManager.register(new NewsScheduleService(appContext, scheduledTasks));
  serviceManager.register(
    new TwitchRewardService(appContext, scheduledTasks, isShutdownRequested),
  );
}

export async function initializeCoreServices(appContext: AppContext) {
  registerCoreServices(appContext);
  await serviceManager.initAll();

  return {
    processWatcher: getProcessWatcher(),
  };
}

export function getProcessWatcher() {
  return serviceManager.get<ProcessWatcher>("ProcessWatcher");
}

export function getPatchReservationService() {
  return serviceManager.get<PatchReservationService>("PatchReservationService");
}
