import { reminderDetailLink, type Reminder } from '@recued/contracts';
import type { ReminderStore } from '../storage/reminder-store.js';
import {
  BROWSER_PUSH_LIFETIME_MS, createBrowserPushQueue, type BrowserPushOptions, type BrowserPushRun,
} from './browser-push-queue.js';
import { checkReminderTask, type ReminderTaskReader } from './task-open-reminder.js';
import { readReminderTaskDeadline, taskDeadlineReminderTime } from './task-deadline-reminders.js';

export function createBrowserReminderPush(opts: BrowserPushOptions) {
  const queue = createBrowserPushQueue(opts, 'reminder');
  const prune = () => opts.db.prepare(`
    DELETE FROM browser_reminder_push_deliveries AS delivery WHERE NOT EXISTS (
      SELECT 1 FROM reminders WHERE reminder_id = delivery.reminder_id AND at = delivery.reminder_at
    )
  `).run();

  return {
    status: queue.status,
    key: queue.key,
    enable: queue.enable,
    disable: queue.disable,
    retireQueued: queue.retireQueued,
    enqueue(reminder: Reminder, now: number) {
      const expires = reminder.event_anchor
        ? Math.min(now + BROWSER_PUSH_LIFETIME_MS, reminder.at + reminder.event_anchor.lead_minutes * 60_000)
        : now + BROWSER_PUSH_LIFETIME_MS;
      if (!reminder.clock) queue.enqueue(reminder.reminder_id, reminder.at, expires, now);
    },
    flush(input: BrowserPushRun & {
      store: Pick<ReminderStore, 'get'>;
      verifyEvent?: (reminder: Reminder) => Promise<'send' | 'retry' | 'retire'>;
      readTask?: ReminderTaskReader;
    }): Promise<void> {
      if (input.signal.aborted) return Promise.resolve();
      // Keep the settled receipt while the same timed reminder can be retried.
      prune();
      return queue.flush({
        ...input,
        async read(job) {
          const read = () => {
            const reminder = input.store.get(job.record_id);
            return reminder && reminder.state !== 'cancelled' && reminder.state !== 'skipped'
              && reminder.at === job.record_at ? reminder : null;
          };
          let reminder = read();
          if (!reminder) return null;
          if (reminder.event_anchor) {
            const lead = reminder.event_anchor.lead_minutes;
            const verified = await input.verifyEvent?.(reminder) ?? 'retry';
            reminder = read();
            if (verified === 'retire' || !reminder) return null;
            if (verified === 'retry' || reminder.event_anchor?.lead_minutes !== lead) return 'retry';
          }
          if (reminder.task_deadline_lead_minutes) {
            const timing = readReminderTaskDeadline(reminder.record_ref, input.readTask);
            if ('issue' in timing) return timing.issue === 'unconfirmed' ? 'retry' : null;
            if (timing.projectHeld) return null;
            if (taskDeadlineReminderTime(timing.dueAt, reminder.task_deadline_lead_minutes) !== reminder.at) return null;
            if (reminder.at > input.now()) return 'retry';
          } else if (reminder.only_if_task_open) {
            const check = checkReminderTask(reminder, input.readTask);
            if (check !== 'open') return check === 'unconfirmed' ? 'retry' : null;
          }
          reminderDetailLink(job.record_id);
          return { reminder_id: job.record_id };
        },
      });
    },
  };
}

export type BrowserReminderPush = ReturnType<typeof createBrowserReminderPush>;
