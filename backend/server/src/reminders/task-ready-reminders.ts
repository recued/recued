import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_TITLE_MAX, sameReminderRecordReference, taskSourceStatus,
  type Task, type TaskReadyReminderReference, type TaskReadyReminderSetRequest, type TaskReadyReminderStatus,
} from '@recued/contracts';
import type { NotificationBlock } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import type { WorkEntityResolver } from '../work-entity-resolver.js';
import type { ReminderDeliveryCandidate } from './reminder-delivery.js';

type Watch = NonNullable<TaskReadyReminderStatus['watch']>;
type WatchRow = Watch & { task_id: string; record_ref_json: string };
type Assessment = { state: 'closed' | 'unverified' | 'waiting' } | { state: 'ready'; title: string };

const reference = (task: Task): TaskReadyReminderReference => ({
  kind: 'task', id: task.id, source_id: task.source_id,
  source_record_id: task.source_record_id ?? null, created_at: task.created_at,
});
const savedReference = (row: WatchRow): TaskReadyReminderReference => JSON.parse(row.record_ref_json);

export const createTaskReadyReminders = (deps: {
  db: Database.Database;
  work: Pick<WorkEntityStore, 'getSource' | 'readTask' | 'listTaskCommitmentBlockers'>;
  resolver: Pick<WorkEntityResolver, 'sourceFreshness'>;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  publicBaseUrl?: () => string | null;
  now?: () => number;
}) => {
  const { db, work, resolver } = deps;
  const now = deps.now ?? Date.now;
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_ready_reminders (
      task_id TEXT PRIMARY KEY,
      watch_id TEXT NOT NULL UNIQUE,
      record_ref_json TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('waiting','delivered','cancelled')),
      checked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS task_ready_reminders_checks
      ON task_ready_reminders(checked_at, watch_id) WHERE state='waiting';
  `);
  const lookup = db.prepare('SELECT * FROM task_ready_reminders WHERE task_id=?');
  const pending = db.prepare("SELECT * FROM task_ready_reminders WHERE state='waiting' ORDER BY checked_at,watch_id LIMIT ?");
  const checked = db.prepare("UPDATE task_ready_reminders SET checked_at=? WHERE watch_id=? AND state='waiting'");
  const finish = db.prepare("UPDATE task_ready_reminders SET state=? WHERE watch_id=? AND state='waiting'");
  const arm = db.prepare(`INSERT INTO task_ready_reminders(task_id, watch_id, record_ref_json, state)
    VALUES (?,?,?,'waiting') ON CONFLICT(task_id) DO UPDATE SET
      watch_id=excluded.watch_id, record_ref_json=excluded.record_ref_json, state='waiting', checked_at=NULL`);
  const inFlight = new Set<string>();

  const rowFor = (ref: TaskReadyReminderReference): WatchRow | undefined => {
    const row = lookup.get(ref.id) as WatchRow | undefined;
    return row && sameReminderRecordReference(savedReference(row), ref) ? row : undefined;
  };
  const current = (task: Task, at: number): boolean => {
    if (task.sync_state !== 'live' || task.pending_write || task.deleted_at != null) return false;
    const source = work.getSource(task.source_id);
    if (!source || source.sync_posture === 'read_through') return false;
    const fresh = resolver.sourceFreshness('task', { source_id: source.id })?.[0];
    return taskSourceStatus(source.id, fresh, [source], at).current;
  };
  const assess = (ref: TaskReadyReminderReference, at: number): Assessment => {
    const task = work.readTask(ref.id);
    if (!task || !sameReminderRecordReference(reference(task), ref) || task.deleted_at != null || task.sync_state === 'tombstoned') {
      return { state: 'closed' };
    }
    if (!current(task, at)) return { state: 'unverified' };
    if (task.done) return { state: 'closed' };
    const commitments = task.source_id === RECUED_BUILTIN_SOURCE_ID('task')
      ? work.listTaskCommitmentBlockers([task.id]).get(task.id) : undefined;
    if (!task.blocks_task_ids.length && !commitments?.length) return { state: 'closed' };
    if (commitments?.some(commitment => commitment.state !== 'fulfilled')) return { state: 'waiting' };
    for (const id of new Set(task.blocks_task_ids)) {
      const prerequisite = work.readTask(id);
      if (id === task.id || !prerequisite || prerequisite.id !== id || !prerequisite.done || !current(prerequisite, at)) {
        return { state: 'waiting' };
      }
    }
    const title = task.title.replace(/\s+/gu, ' ').trim().slice(0, TASK_TITLE_MAX) || 'Untitled task';
    return { state: 'ready', title };
  };

  const status = (ref: TaskReadyReminderReference): TaskReadyReminderStatus => {
    const row = rowFor(ref);
    return {
      watch: row ? { watch_id: row.watch_id, state: row.state } : null,
      can_arm: row?.state !== 'waiting' && assess(ref, now()).state === 'waiting',
    };
  };

  const set = db.transaction((input: TaskReadyReminderSetRequest): TaskReadyReminderStatus => {
    const ref = input.record_ref;
    const previous = rowFor(ref);
    if (input.action === 'cancel') {
      if (previous?.watch_id !== input.watch_id) throw new RpcError('resource_changed', 'The reminder changed. Check its status again.', 409);
      if (inFlight.has(input.watch_id)) throw new RpcError('resource_changed', 'This reminder is being delivered. Check its status again.', 409);
      finish.run('cancelled', input.watch_id);
      return status(ref);
    }
    if (previous?.state === 'waiting') return status(ref);
    if ((previous?.watch_id ?? null) !== input.expected_watch_id) {
      throw new RpcError('resource_changed', 'The reminder changed. Check its status again.', 409);
    }
    const readiness = assess(ref, now()).state;
    if (readiness !== 'waiting') {
      throw new RpcError('resource_changed', readiness === 'ready' ? 'This task is already ready to start.'
        : 'Open a task with a confirmed dependency list before setting a reminder.', 409);
    }
    arm.run(ref.id, randomUUID(), JSON.stringify(ref));
    return status(ref);
  }).immediate;

  const candidates = db.transaction((at: number, limit: number): ReminderDeliveryCandidate[] => {
    const rows = pending.all(limit) as WatchRow[];
    const ready: ReminderDeliveryCandidate[] = [];
    for (const row of rows) {
      const ref = savedReference(row);
      const id = row.watch_id;
      if (inFlight.has(id)) continue;
      checked.run(at, id);
      const readiness = assess(ref, at);
      if (readiness.state === 'closed') finish.run('cancelled', id);
      if (readiness.state !== 'ready') continue;
      ready.push(async () => {
        const latest = rowFor(ref);
        if (latest?.watch_id !== id || latest.state !== 'waiting' || inFlight.has(id)) return null;
        // A send ahead of this one may have waited while a prerequisite reopened.
        const confirm = assess(ref, now());
        if (confirm.state !== 'ready') return null;
        inFlight.add(id);
        try {
          const activityId = `task-ready:${id}`;
          const link = `#data/task/${encodeURIComponent(ref.id)}`;
          const baseUrl = deps.publicBaseUrl?.();
          const message = {
            title: 'Task ready', text: `${confirm.title} is ready to start.`,
            ...(baseUrl ? { link_url: `${baseUrl.replace(/\/+$/, '')}/${link}` } : {}),
          };
          // Catch-up is durable even with no paired client connected. A restart
          // before the status commit writes the same activity ID on retry.
          await deps.auditLog.logActivity({ activity_id: activityId, timestamp: now(),
            action: 'notification_fired', target: ref.id, detail: JSON.stringify({ ...message, link_url: link }) });
          if (finish.run('delivered', id).changes !== 1) return null;
          // Commit before pushing so a retry cannot send a second notice.
          try { await deps.notifier.notify(message, undefined, { persisted_activity_id: activityId, ui_link_url: link }); }
          catch { /* The notice is available in catch-up. */ }
          return 'delivered';
        } catch {
          return 'failed';
        } finally {
          inFlight.delete(id);
        }
      });
    }
    return ready;
  }).immediate;

  return { get: status, set, candidates };
};

export type TaskReadyReminders = ReturnType<typeof createTaskReadyReminders>;
