import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_DATE_BATCH_LIMIT,
  type Task, type TaskDateBatchReview, type TaskDateBatchReviewRequest, type TaskDateBatchRow,
  type TaskDateBatchUndoRequest, type TaskDateBatchUndoResult, type TaskDateBatchWriteRequest,
} from '@recued/contracts';
import { TASK_TABLE, type WorkEntityStore } from './storage/work-entity-store.js';
import { taskUpdateWriteInput } from './work-entity-ingredients.js';

const LOCAL_TASK = RECUED_BUILTIN_SOURCE_ID('task');
const isBatchId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);
const isTaskId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 2048;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isDue = (value: unknown): value is number | null => value === null || isNumber(value);
const checkedDate = (value: unknown): value is number | null =>
  value === null || (isNumber(value) && Number.isFinite(new Date(value).getTime()));
const changed = (message: string) => new RpcError('resource_changed', message, 409);

interface SavedDateChange {
  batch_id: string;
  task_id: string;
  task_created_at: number;
  previous_due_at: number | null;
  saved_due_at: number | null;
  previous_event_deadline: string | null;
  saved_at: number;
  deadline_changed: number;
  restored_at: number | null;
}

export const createTaskDateBatches = (deps: {
  db: Database.Database;
  store: WorkEntityStore;
  now?: () => number;
  publish(task: Task, before: Task): void;
}) => {
  const { db, store, publish } = deps;
  const now = deps.now ?? Date.now;
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_date_batch_change (
      batch_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      task_created_at INTEGER NOT NULL,
      previous_due_at REAL,
      saved_due_at REAL,
      previous_event_deadline TEXT,
      saved_at INTEGER NOT NULL,
      deadline_changed INTEGER NOT NULL DEFAULT 0,
      restored_at INTEGER,
      PRIMARY KEY (batch_id, task_id)
    );
    CREATE INDEX IF NOT EXISTS idx_task_date_batch_latest ON task_date_batch_change(saved_at DESC);
    CREATE INDEX IF NOT EXISTS idx_task_date_batch_current ON task_date_batch_change(task_id, task_created_at)
      WHERE restored_at IS NULL AND deadline_changed = 0;
    CREATE TRIGGER IF NOT EXISTS task_date_batch_invalidate AFTER UPDATE OF due_at, event_deadline, deleted_at, source_id ON ${TASK_TABLE}
    WHEN OLD.due_at IS NOT NEW.due_at OR OLD.event_deadline IS NOT NEW.event_deadline
      OR OLD.deleted_at IS NOT NEW.deleted_at OR OLD.source_id IS NOT NEW.source_id
    BEGIN
      UPDATE task_date_batch_change SET deadline_changed = 1
      WHERE task_id=OLD.id AND task_created_at=OLD.created_at AND restored_at IS NULL AND deadline_changed=0;
    END;
    CREATE TRIGGER IF NOT EXISTS task_date_batch_task_removed AFTER DELETE ON ${TASK_TABLE}
    BEGIN
      UPDATE task_date_batch_change SET deadline_changed = 1, previous_event_deadline = NULL
      WHERE task_id=OLD.id AND task_created_at=OLD.created_at;
    END;
  `);
  const latest = db.prepare<[], { batch_id: string }>(`SELECT batch_id FROM task_date_batch_change
    ORDER BY saved_at DESC, rowid DESC LIMIT 1`);
  const find = db.prepare<[string, string], SavedDateChange>(`SELECT * FROM task_date_batch_change WHERE batch_id=? AND task_id=?`);
  const list = db.prepare<[string], SavedDateChange>(`SELECT * FROM task_date_batch_change WHERE batch_id=? ORDER BY rowid`);
  const count = db.prepare<[string], { count: number }>(`SELECT COUNT(*) AS count FROM task_date_batch_change WHERE batch_id=?`);
  const insert = db.prepare(`INSERT INTO task_date_batch_change
    (batch_id, task_id, task_created_at, previous_due_at, saved_due_at, previous_event_deadline, saved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const markRestored = db.prepare(`UPDATE task_date_batch_change SET restored_at=? WHERE batch_id=? AND task_id=?`);

  const writable = (): boolean => {
    const source = store.getSource(LOCAL_TASK);
    return source?.source_kind === 'builtin' && source.top_tier_kind === 'task'
      && source.write_capable && source.sync_posture !== 'read_through';
  };
  const originalTask = (id: string, createdAt: number): Task | null => {
    const task = store.readTask(id);
    return task?.source_id === LOCAL_TASK && task.created_at === createdAt && task.deleted_at == null ? task : null;
  };
  const canWrite = (task: Task | null): task is Task =>
    task !== null && !task.done && task.sync_state === 'live' && !task.pending_write;

  const snapshot = (batchId: string) => {
    const records = list.all(batchId);
    if (records.length === 0) return null;
    const sourceWritable = writable();
    const changes = records.map(record => {
      const task = originalTask(record.task_id, record.task_created_at);
      const currentDue = task?.due_at ?? null;
      const status: TaskDateBatchRow['status'] = record.restored_at !== null ? 'restored'
        : !sourceWritable || !canWrite(task) ? 'unavailable'
          : record.deadline_changed === 1 || currentDue !== record.saved_due_at || task.event_deadline ? 'changed'
            : 'restorable';
      const row: TaskDateBatchRow = {
        task_id: record.task_id, title: task?.title ?? null,
        previous_due_at: record.previous_due_at, saved_due_at: record.saved_due_at, current_due_at: currentDue,
        restore_event_deadline: record.previous_event_deadline !== null, status,
      };
      return { record, row, task };
    });
    const review: TaskDateBatchReview = {
      batch_id: batchId, saved_at: records.at(-1)!.saved_at,
      revision: createHash('sha256').update(JSON.stringify([batchId, changes.map(({ row }) =>
        [row.task_id, row.current_due_at, row.status])])).digest('hex'),
      rows: changes.map(({ row }) => row),
    };
    return { review, changes };
  };
  const read = db.transaction((input: TaskDateBatchReviewRequest): TaskDateBatchReview | null => {
    const batchId = input?.batch_id ?? latest.get()?.batch_id;
    return batchId ? snapshot(batchId)?.review ?? null : null;
  });
  const write = db.transaction((args: TaskDateBatchWriteRequest) => {
    const before = originalTask(args.task_id, args.task_created_at);
    const existing = find.get(args.batch_id, args.task_id);
    if (existing) {
      if (existing.task_created_at !== args.task_created_at || existing.saved_due_at !== args.due_at || !before)
        throw changed('This date change belongs to an earlier task or request.');
      // A retry acknowledges the original write even if someone has since edited the task.
      return { task: before };
    }
    if (!writable() || !canWrite(before)) throw changed('This task is no longer available for a date change.');
    const previousDue = before.due_at ?? null;
    if (previousDue === args.due_at) return { task: before };
    if (previousDue !== args.expected_due_at) throw changed('This task’s due date changed. Review the current date before trying again.');
    if (count.get(args.batch_id)!.count >= TASK_DATE_BATCH_LIMIT) {
      throw new RpcError('bad_request', `Choose up to ${TASK_DATE_BATCH_LIMIT} tasks in a batch.`, 400);
    }
    const at = now();
    const task = store.writeTask(taskUpdateWriteInput(deps, before, {
      id: before.id, ...(args.due_at === null ? { clear_due_at: true } : { due_at: args.due_at }),
    }), at);
    insert.run(args.batch_id, task.id, task.created_at, previousDue, task.due_at ?? null,
      before.event_deadline ? JSON.stringify(before.event_deadline) : null, at);
    return { task, before };
  });
  const restore = db.transaction((args: TaskDateBatchUndoRequest) => {
    const state = snapshot(args.batch_id);
    if (!state) throw changed('This date change receipt is unavailable.');
    const ids = new Set(args.task_ids);
    const chosen = state.changes.filter(({ row }) => ids.has(row.task_id));
    if (chosen.length !== ids.size) throw new RpcError('bad_request', 'Choose tasks from this date change receipt.', 400);
    if (chosen.every(({ row }) => row.status === 'restored')) {
      return { review: state.review, restored: chosen.length, writes: [] };
    }
    if (state.review.revision !== args.revision || chosen.some(({ row }) => row.status !== 'restorable')) {
      throw changed('One or more tasks changed. Review the current deadlines before restoring them.');
    }
    const at = now();
    const writes = chosen.map(({ task, record }) => {
      const input = taskUpdateWriteInput(deps, task!, {
        id: record.task_id,
        ...(record.previous_due_at === null ? { clear_due_at: true } : { due_at: record.previous_due_at }),
      });
      if (record.previous_event_deadline) input.eventDeadline = JSON.parse(record.previous_event_deadline) as Task['event_deadline'];
      markRestored.run(at, args.batch_id, record.task_id);
      return { task: store.writeTask(input, at), before: task! };
    });
    return { review: snapshot(args.batch_id)!.review, restored: writes.length, writes };
  });

  return {
    write(args: TaskDateBatchWriteRequest): Task {
      if (!isBatchId(args?.batch_id) || !isTaskId(args.task_id) || !isNumber(args.task_created_at)
        || !isDue(args.expected_due_at) || !checkedDate(args.due_at)) {
        throw new RpcError('bad_request', 'Choose a task and a valid due date.', 400);
      }
      const result = write.immediate(args);
      if (result.before) publish(result.task, result.before);
      return result.task;
    },
    review(input: TaskDateBatchReviewRequest): TaskDateBatchReview | null {
      if (input?.batch_id !== undefined && !isBatchId(input.batch_id))
        throw new RpcError('bad_request', 'Choose a date change receipt.', 400);
      return read(input);
    },
    undo(args: TaskDateBatchUndoRequest): TaskDateBatchUndoResult {
      if (!isBatchId(args?.batch_id) || typeof args.revision !== 'string' || !/^[0-9a-f]{64}$/u.test(args.revision)
        || !Array.isArray(args.task_ids) || args.task_ids.length === 0 || args.task_ids.length > TASK_DATE_BATCH_LIMIT
        || !args.task_ids.every(isTaskId) || new Set(args.task_ids).size !== args.task_ids.length) {
        throw new RpcError('bad_request', 'Review the selected deadlines before restoring them.', 400);
      }
      const { writes, ...result } = restore.immediate(args);
      for (const write of writes) publish(write.task, write.before);
      return result;
    },
  };
};

export type TaskDateBatches = ReturnType<typeof createTaskDateBatches>;
