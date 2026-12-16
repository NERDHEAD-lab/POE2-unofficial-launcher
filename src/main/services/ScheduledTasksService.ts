import { powerMonitor } from "electron";

import { logger } from "../utils/logger";

import type { IService } from "../events/types";

interface ScheduledTask {
  id: string;
  eligible: () => boolean;
  dueAt: () => number | null;
  wakeOnResume: boolean;
  run: (reason: string) => Promise<unknown>;
  cancel: () => void;
}

interface Job {
  task: ScheduledTask;
  timer?: ReturnType<typeof setTimeout>;
  running: boolean;
}

export class ScheduledTasksService implements IService {
  readonly id = "ScheduledTasksService";
  private readonly jobs = new Map<string, Job>();
  private started = false;
  private readonly resume = () => {
    for (const { task } of this.jobs.values()) {
      if (task.wakeOnResume) this.reschedule(task.id, "power-resume");
    }
  };

  init(): void {
    if (this.started) return;
    this.started = true;
    powerMonitor.on("resume", this.resume);
    for (const id of this.jobs.keys()) this.reschedule(id, "startup");
  }

  stop(): void {
    this.started = false;
    powerMonitor.removeListener("resume", this.resume);
    for (const id of this.jobs.keys()) this.unregister(id);
  }

  register(task: ScheduledTask): () => void {
    if (this.jobs.has(task.id))
      throw new Error("Scheduled task already registered: " + task.id);
    this.jobs.set(task.id, { task, running: false });
    this.reschedule(task.id, "startup");
    return () => this.unregister(task.id);
  }

  reschedule(id: string, reason = "timer"): void {
    const job = this.jobs.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    job.timer = undefined;
    if (!this.started || job.running || !job.task.eligible()) return;
    const due = job.task.dueAt();
    if (due === null) return;
    job.timer = setTimeout(
      () => {
        job.timer = undefined;
        if (!this.started || !job.task.eligible()) return;
        job.running = true;
        void job.task
          .run(reason)
          .catch((error) => {
            logger.error(
              "[ScheduledTasksService] Task failed: " + job.task.id,
              error,
            );
          })
          .finally(() => {
            job.running = false;
            if (this.jobs.get(id) === job) this.reschedule(id);
          });
      },
      Math.max(0, due - Date.now()),
    );
  }

  private unregister(id: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    clearTimeout(job.timer);
    job.task.cancel();
  }
}
