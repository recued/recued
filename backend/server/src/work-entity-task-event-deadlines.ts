import { timedDueMs, type Task, type TaskEventDeadline } from '@recued/contracts';
import { reminderTimeBeforeEvent, type CalendarReminderReader } from './reminders/calendar-event-reminders.js';
import type { WorkEntityStore } from './storage/work-entity-store.js';

export const taskDueBeforeEvent = (startAt: number, leadMinutes: number): number | undefined => {
  const dueAt = reminderTimeBeforeEvent(startAt, leadMinutes);
  return Number.isSafeInteger(dueAt) && Math.abs(dueAt) < 8.64e15 ? timedDueMs(dueAt) : undefined;
};

export const createTaskEventDeadlineReconciler = (deps: {
  work: Pick<WorkEntityStore, 'listTaskEventDeadlines'>;
  calendar: CalendarReminderReader;
  apply(task: Task, status: TaskEventDeadline['status'], dueAt?: number): void;
}) => {
  const batchSize = 50;
  let after = '';
  let running = false;
  const reconcile = async (active: () => boolean): Promise<void> => {
    const tasks = deps.work.listTaskEventDeadlines(after, batchSize);
    after = tasks.length < batchSize ? '' : tasks[tasks.length - 1]!.id;
    const timings = new Map<string, ReturnType<CalendarReminderReader['saved']>>();
    for (const task of tasks) {
      if (!active()) return;
      const deadline = task.event_deadline!;
      const key = JSON.stringify(deadline.event);
      let timing = timings.get(key);
      if (!timing) {
        timing = deps.calendar.saved(deadline.event);
        // A missing cached provider row is ambiguous. Confirm it at the source.
        if ('issue' in timing && timing.issue === 'unconfirmed') timing = await deps.calendar.verify(deadline.event, active);
        timings.set(key, timing);
      }
      if (!active()) return;
      if ('startAt' in timing) {
        const dueAt = taskDueBeforeEvent(timing.startAt, deadline.lead_minutes);
        if (dueAt !== undefined && dueAt !== task.due_at) deps.apply(task, 'following', dueAt);
      } else if (timing.issue === 'event_cancelled' || timing.issue === 'event_changed') {
        deps.apply(task, timing.issue);
      }
    }
  };
  return async (active: () => boolean): Promise<void> => {
    if (running || !active()) return;
    running = true;
    try { await reconcile(active); } finally { running = false; }
  };
};
