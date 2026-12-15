import { isReminderTaskDueTime, type Reminder, type ReminderRecordReference,
  type ReminderTaskDeadlineIssue, type Task } from '@recued/contracts';
import type { ReminderStore } from '../storage/reminder-store.js';
import { reminderRevision } from './reminder-revision.js';
import { readReminderTask, type ReminderTaskReader } from './task-open-reminder.js';

type TaskDeadline = { dueAt: number; projectHeld?: true }
  | { issue: 'task_completed' | 'task_unavailable' | ReminderTaskDeadlineIssue };

/** The actual deadline, also used to preview what would happen on resume. */
export const deadlineForTask = (task: Task): TaskDeadline => {
  if (task.done) return { issue: 'task_completed' };
  if (task.repeat_series) return { issue: 'repeating_task' };
  return isReminderTaskDueTime(task.due_at) ? { dueAt: task.due_at } : { issue: 'missing_due_time' };
};

export const readReminderTaskDeadline = (
  ref: ReminderRecordReference | undefined, readTask: ReminderTaskReader | undefined,
): TaskDeadline => {
  const task = readReminderTask(ref, readTask);
  if (typeof task === 'string') return { issue: task };
  const deadline = deadlineForTask(task);
  if (!task.project_work_hold || task.done) return deadline;
  return 'dueAt' in deadline ? { ...deadline, projectHeld: true } : { issue: 'project_on_hold' };
};

export const taskDeadlineReminderTime = (dueAt: number, leadMinutes: number): number => dueAt - leadMinutes * 60_000;

type DeadlineStore = Pick<ReminderStore, 'get' | 'markSkipped' | 'updateTaskDeadline'>;

export const skipElapsedProjectDeadline = (
  store: DeadlineStore, reminder: Reminder, at: number, now: number,
): Reminder | null => {
  return store.markSkipped(reminder.reminder_id, now, reminderRevision(reminder), 'project_hold_elapsed', at)
    ? store.get(reminder.reminder_id) : null;
};

export const refreshTaskDeadlineReminder = (
  store: DeadlineStore,
  readTask: ReminderTaskReader | undefined, reminder: Reminder, now: number,
): Reminder | null => {
  const lead_minutes = reminder.task_deadline_lead_minutes;
  if (!lead_minutes || reminder.state !== 'pending') return reminder;
  const deadline = readReminderTaskDeadline(reminder.record_ref, readTask);
  if ('dueAt' in deadline) {
    const at = taskDeadlineReminderTime(deadline.dueAt, lead_minutes);
    if (!deadline.projectHeld && reminder.task_deadline_issue === 'project_on_hold' && at <= now) {
      return skipElapsedProjectDeadline(store, reminder, at, now);
    }
    const issue = deadline.projectHeld ? 'project_on_hold' : undefined;
    if (reminder.at === at && reminder.task_deadline_issue === issue) return reminder;
    return store.updateTaskDeadline(reminder, { at, lead_minutes, ...(issue ? { issue } : {}) }, now);
  }
  if (deadline.issue === 'task_completed' || deadline.issue === 'task_unavailable') {
    return store.markSkipped(reminder.reminder_id, now, reminderRevision(reminder), deadline.issue)
      ? store.get(reminder.reminder_id) : null;
  }
  if (reminder.task_deadline_issue === deadline.issue) return reminder;
  return store.updateTaskDeadline(reminder, { at: reminder.at, lead_minutes, issue: deadline.issue }, now);
};
