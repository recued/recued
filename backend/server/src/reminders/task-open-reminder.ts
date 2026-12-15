import { isLocalTaskReminderReference, type Reminder, type ReminderRecordReference, type ReminderSkipReason, type Task } from '@recued/contracts';

export type ReminderTaskReader = (id: string) => Task | null;

/** A read failure leaves the reminder waiting for a confirmed task. */
export const readReminderTask = (
  ref: ReminderRecordReference | undefined, readTask: ReminderTaskReader | undefined,
): Task | 'unconfirmed' | 'task_unavailable' => {
  if (!isLocalTaskReminderReference(ref)) return 'task_unavailable';
  if (!readTask) return 'unconfirmed';
  try {
    const task = readTask(ref.id);
    if (!task || task.id !== ref.id || task.source_id !== ref.source_id
      || (task.source_record_id ?? null) !== ref.source_record_id || task.created_at !== ref.created_at
      || task.deleted_at != null || task.sync_state === 'tombstoned') return 'task_unavailable';
    if (task.sync_state !== 'live' || task.pending_write) return 'unconfirmed';
    return task;
  } catch {
    return 'unconfirmed';
  }
};

export const checkReminderTask = (
  reminder: Reminder, readTask: ReminderTaskReader | undefined,
): 'open' | 'unconfirmed' | ReminderSkipReason => {
  const task = readReminderTask(reminder.record_ref, readTask);
  return typeof task === 'string' ? task : task.done ? 'task_completed' : 'open';
};
