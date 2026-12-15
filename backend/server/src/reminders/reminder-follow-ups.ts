import type Database from 'better-sqlite3';
import {
  calendarDayMs, RECUED_BUILTIN_SOURCE_ID, REMINDER_FOLLOW_UP_MAIL_KEY, RpcError, TASK_TITLE_MAX,
  type Reminder, type ReminderFollowUp, type ReminderFollowUpCreateRequest, type ReminderFollowUpCreateResult, type Task,
} from '@recued/contracts';
import type { ReminderStore } from '../storage/reminder-store.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';

const SOURCE = RECUED_BUILTIN_SOURCE_ID('task');

const taskBody = (reminder: Reminder): string => {
  const recordLink = (kind: 'mail' | 'calendar', slug: string, id: string) =>
    `#data/${kind}/record/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`;
  const { mail_ref, event_anchor, record_ref, text } = reminder;
  const source = mail_ref ? `Email: ${recordLink('mail', mail_ref.slug, mail_ref.record_id)}`
    : event_anchor ? `Calendar event: ${recordLink('calendar', event_anchor.slug, event_anchor.record_id)}`
      : record_ref?.kind === 'commitment' ? `Commitment: #data/commitment/${encodeURIComponent(record_ref.id)}` : '';
  return source ? `${text}\n\n${source}` : text;
};

/** Commit the task and its reminder receipt together on the realm connection. */
export const createReminderFollowUps = (deps: {
  db: Database.Database;
  reminders: Pick<ReminderStore, 'get'>;
  work: Pick<WorkEntityStore, 'getSource' | 'readTask' | 'writeTask'>;
  publish(task: Task): void;
  now?: () => number;
}) => {
  const { db, reminders, work } = deps;
  db.exec(`CREATE TABLE IF NOT EXISTS reminder_follow_up_tasks (
    reminder_id TEXT PRIMARY KEY NOT NULL REFERENCES reminders(reminder_id) ON DELETE CASCADE,
    task_id TEXT NOT NULL,
    task_created_at INTEGER NOT NULL
  )`);
  const find = db.prepare('SELECT task_id, task_created_at FROM reminder_follow_up_tasks WHERE reminder_id=?');
  const record = db.prepare('INSERT INTO reminder_follow_up_tasks (reminder_id,task_id,task_created_at) VALUES (?,?,?)');
  const eligible = (reminder: Pick<Reminder, 'state' | 'record_ref'>) =>
    reminder.state === 'delivered' && reminder.record_ref?.kind !== 'task';
  const writable = () => {
    const source = work.getSource(SOURCE);
    return source?.source_kind === 'builtin' && source.top_tier_kind === 'task' && source.write_capable
      && source.sync_posture !== 'read_through';
  };
  const reference = (task: Task): ReminderFollowUpCreateResult['task'] => ({
    kind: 'task', id: task.id, created_at: task.created_at, source_id: task.source_id,
    source_record_id: task.source_record_id ?? null,
  });
  const status = (reminder: Pick<Reminder, 'reminder_id' | 'state' | 'record_ref'>): ReminderFollowUp | undefined => {
    if (!eligible(reminder)) return undefined;
    const saved = find.get(reminder.reminder_id) as { task_id: string; task_created_at: number } | undefined;
    if (!saved) return writable() ? { status: 'available' } : undefined;
    const task = work.readTask(saved.task_id);
    return task && task.created_at === saved.task_created_at && task.source_id === SOURCE
      && task.deleted_at == null && task.sync_state === 'live' && !task.pending_write
      ? { status: 'linked', task: reference(task) } : { status: 'removed' };
  };

  const save = db.transaction((request: ReminderFollowUpCreateRequest) => {
    const reminder = reminders.get(request.reminder_id);
    if (!reminder) throw new RpcError('not_found', 'This reminder is no longer available.', 404);
    const existing = status(reminder);
    if (existing?.status === 'linked') return { result: { task: existing.task } };
    if (existing?.status === 'removed')
      throw new RpcError('resource_changed', 'The follow-up task was removed. Check Recently deleted for it.', 409);
    if (existing?.status !== 'available')
      throw new RpcError('bad_request', 'Choose a delivered reminder and a writable Recued Tasks source.', 400);
    const title = typeof request.title === 'string' ? request.title.trim() : '';
    if (!title || title.length > TASK_TITLE_MAX)
      throw new RpcError('bad_request', `Enter a task title of up to ${TASK_TITLE_MAX} characters.`, 400);
    const due = typeof request.due_on === 'string' ? calendarDayMs(request.due_on) : null;
    if (request.due_on !== undefined && due === null)
      throw new RpcError('bad_request', 'Choose a valid task due date.', 400);
    const task = work.writeTask({
      source_id: SOURCE, title, body: taskBody(reminder), ...(due === null ? {} : { due_at: due }),
      ...(reminder.mail_ref ? { source_extension_blob: { [REMINDER_FOLLOW_UP_MAIL_KEY]: reminder.mail_ref } } : {}),
    }, deps.now?.());
    record.run(reminder.reminder_id, task.id, task.created_at);
    return { result: { task: reference(task) }, created: task };
  }).immediate;

  return {
    status,
    create(request: ReminderFollowUpCreateRequest): ReminderFollowUpCreateResult {
      const { result, created } = save(request);
      if (created) deps.publish(created);
      return result;
    },
  };
};

export type ReminderFollowUps = ReturnType<typeof createReminderFollowUps>;
