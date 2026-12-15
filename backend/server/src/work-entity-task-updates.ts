import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_COMPLETION_NOTE_MAX, readReminderMailReference, reminderMailReference, sameReminderMailReference,
  type CollectionRecord, type ReminderMailReference, type Task,
  type TaskMailUpdateRequest, type TaskMailUpdateResult, type TaskUpdateEntry, type TaskUpdateHistory,
} from '@recued/contracts';
import { TASK_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';

const LOCAL_TASK = RECUED_BUILTIN_SOURCE_ID('task');
const PAGE_SIZE = 20;
const requestId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

interface UpdateRow {
  sequence: number;
  request_id: string;
  request_hash: string;
  task_id: string;
  task_created_at: number;
  recorded_at: number;
  note: string;
  email_ref: string;
}

const localTask = (task: Task): boolean =>
  task.source_id === LOCAL_TASK && task.deleted_at == null && task.sync_state === 'live' && !task.pending_write;

export const createTaskUpdates = (deps: {
  db: Database.Database; work: Pick<WorkEntityStore, 'readTask'>;
  getMail(slug: string, id: string): CollectionRecord | null;
  getIncarnation(slug: string): string | null;
  now?: () => number;
}) => {
  const { db } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_mail_updates (
      sequence INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
      task_id TEXT NOT NULL, task_created_at INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
      note TEXT NOT NULL, email_ref TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_mail_updates_recent ON task_mail_updates(task_id, task_created_at, sequence DESC);
    CREATE TRIGGER IF NOT EXISTS delete_task_mail_updates AFTER DELETE ON ${TASK_TABLE}
    BEGIN
      DELETE FROM task_mail_updates WHERE task_id = OLD.id;
    END;
  `);
  const find = db.prepare('SELECT * FROM task_mail_updates WHERE request_id=?');
  const list = db.prepare(`SELECT * FROM task_mail_updates WHERE task_id=? AND task_created_at=? AND sequence<?
    ORDER BY sequence DESC LIMIT ?`);
  const insert = db.prepare(`INSERT INTO task_mail_updates
    (request_id, request_hash, task_id, task_created_at, recorded_at, note, email_ref) VALUES(?,?,?,?,?,?,?)`);

  const retainedMail = (ref: ReminderMailReference): TaskUpdateEntry['email'] => {
    const record = deps.getMail(ref.slug, ref.record_id);
    const actual = record && reminderMailReference(ref.slug, record, deps.getIncarnation(ref.slug));
    if (!record || !actual || !sameReminderMailReference(actual, ref)) return null;
    const subject = record.hot_fields.subject;
    return { ref: actual, subject: typeof subject === 'string' ? subject.slice(0, 1024) : '' };
  };
  const describe = (row: UpdateRow): TaskUpdateEntry => {
    const ref = readReminderMailReference(JSON.parse(row.email_ref));
    return { id: row.request_id, recorded_at: row.recorded_at, note: row.note, email: ref ? retainedMail(ref) : null };
  };
  const add = db.transaction((input: TaskMailUpdateRequest): TaskMailUpdateResult => {
    const email = readReminderMailReference(input?.email);
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !['request_id', 'task_id', 'task_created_at', 'note', 'email'].includes(key))
      || typeof input.request_id !== 'string' || !requestId.test(input.request_id)
      || typeof input.task_id !== 'string' || !input.task_id.trim() || input.task_id.length > 2048
      || !Number.isSafeInteger(input.task_created_at) || input.task_created_at < 0
      || typeof input.note !== 'string' || !input.note.trim() || input.note.length > TASK_COMPLETION_NOTE_MAX || !email) {
      throw new RpcError('bad_request', 'Choose a Recued task and an email, and enter an update.', 400);
    }
    const task = deps.work.readTask(input.task_id);
    if (!task || !localTask(task) || task.created_at !== input.task_created_at) {
      throw new RpcError('resource_changed', 'The task changed or is unavailable. Choose it again.', 409);
    }
    const { request_id } = input, task_id = task.id, task_created_at = task.created_at;
    const note = input.note.trim(), email_ref = JSON.stringify(email);
    const hash = createHash('sha256').update(JSON.stringify([task_id, task_created_at, note, email])).digest('hex');
    const prior = find.get(request_id) as UpdateRow | undefined;
    if (prior) {
      if (prior.request_hash !== hash) throw new RpcError('conflict', 'This save already belongs to another task update.', 409);
      return { task_id, task_created_at, entry: describe(prior) };
    }
    const retained = retainedMail(email);
    if (!retained) throw new RpcError('resource_changed', 'The email or mailbox changed. Reopen it from Mail and try again.', 409);
    const recorded_at = (deps.now ?? Date.now)();
    insert.run(request_id, hash, task_id, task_created_at, recorded_at, note, email_ref);
    return { task_id, task_created_at, entry: { id: request_id, recorded_at, note, email: retained } };
  });
  return {
    add: add.immediate,
    read(task: Task, before?: number): TaskUpdateHistory | undefined {
      if (!localTask(task)) return;
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
        throw new RpcError('bad_request', 'Choose a valid page of task updates.', 400);
      }
      const rows = list.all(task.id, task.created_at, before ?? Number.MAX_SAFE_INTEGER, PAGE_SIZE + 1) as UpdateRow[];
      const page = rows.slice(0, PAGE_SIZE);
      return { entries: page.map(describe),
        ...(rows.length > PAGE_SIZE ? { next_before: page[PAGE_SIZE - 1]!.sequence } : {}) };
    },
  };
};

export type TaskUpdates = ReturnType<typeof createTaskUpdates>;
