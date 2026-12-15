import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  calendarTaskIdentity, calendarTaskIdentityKey, isDateOnlyDue, readTaskRepeatOptions, RECUED_BUILTIN_SOURCE_ID, RpcError, taskIdFromIdempotencyKey,
  timedDueMs, zonedWallClockToEpochMs, type Task, type TaskRepeatChangeRequest, type TaskRepeatOccurrence,
  taskChecklistDefinitions, type TaskChecklistStepDefinition, type TaskRepeatOptions, type TaskRepeatReschedulePreview,
  type TaskRepeatSnapshot, type TaskRepeatCompletionUndoPreview,
} from '@recued/contracts';
import { localMinuteAt, nextCronMatch } from '@recued/scheduler';
import { hasSavedTaskTime } from '../records/store.js';
import type { TaskWriteInput } from './work-entity-store.js';

export const ensureTaskRepeatSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_repeat_series (
      id TEXT PRIMARY KEY, revision INTEGER NOT NULL, frequency TEXT NOT NULL, mode TEXT NOT NULL,
      time_zone TEXT NOT NULL, all_day INTEGER NOT NULL, cron TEXT NOT NULL, template TEXT NOT NULL,
      paused INTEGER NOT NULL, head_task_id TEXT NOT NULL, head_slot INTEGER NOT NULL, next_slot INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_repeat_clock ON task_repeat_series (mode, paused, head_slot, id);
    CREATE TABLE IF NOT EXISTS task_repeat_occurrences (
      task_id TEXT PRIMARY KEY, series_id TEXT NOT NULL, slot INTEGER NOT NULL, scheduled_due_at INTEGER NOT NULL,
      retired TEXT, UNIQUE (series_id, slot)
    );
    CREATE TABLE IF NOT EXISTS task_repeat_completion_undo (
      next_task_id TEXT PRIMARY KEY NOT NULL,
      next_created_at INTEGER NOT NULL,
      task_id TEXT NOT NULL,
      task_created_at INTEGER NOT NULL,
      completed_at INTEGER NOT NULL,
      prior_next_slot INTEGER NOT NULL,
      next_edited INTEGER NOT NULL DEFAULT 0,
      undone_review_revision TEXT UNIQUE
    );
    CREATE TRIGGER IF NOT EXISTS task_repeat_successor_edited AFTER UPDATE ON data_task
    BEGIN
      UPDATE task_repeat_completion_undo SET next_edited = 1
      WHERE next_task_id = OLD.id AND next_created_at = OLD.created_at
        AND undone_review_revision IS NULL AND next_edited = 0;
    END;
  `);
};

const minute = 60_000;
const day = 86_400_000;
const localSource = RECUED_BUILTIN_SOURCE_ID('task');
const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const conflict = (message: string): never => { throw new RpcError('resource_changed', message, 409); };

type Template = Pick<TaskWriteInput, 'title' | 'body' | 'priority' | 'assigned_contact_id' | 'parent_project_id'> & {
  checklist_steps?: readonly TaskChecklistStepDefinition[];
};
type Timing = Pick<Series, 'all_day' | 'time_zone' | 'cron'>;
interface Series extends TaskRepeatOptions {
  id: string;
  revision: number;
  all_day: number;
  cron: string;
  template: string;
  paused: number;
  head_task_id: string;
  head_slot: number;
  next_slot: number;
}
interface Occurrence { task_id: string; series_id: string; slot: number; scheduled_due_at: number; retired: 'skipped' | 'removed' | null }
interface CompletionAdvance {
  next_task_id: string; next_created_at: number; task_id: string; task_created_at: number;
  completed_at: number; prior_next_slot: number; next_edited: number; undone_review_revision: string | null;
}

const isLocalTask = (task: Task | null): task is Task =>
  task !== null && task.source_id === localSource && task.sync_state === 'live' && task.deleted_at == null && !task.pending_write;
const nextSlot = (rule: Timing, after: number, previous: number): number => {
  const parts = rule.cron.split(' ');
  const next = nextCronMatch(parts, Math.floor(after / minute) * minute + minute, undefined, rule.time_zone);
  if (next === null) return invalid('The next repeat date could not be calculated.');
  const wallMinute = localMinuteAt(next, rule.time_zone);
  const dayBefore = next - day;
  const priorOffset = localMinuteAt(dayBefore, rule.time_zone) - dayBefore / minute;
  const earlier = (wallMinute - priorOffset) * minute;
  // A late completion can start the scan inside a repeated DST hour.
  const repeated = earlier < next && localMinuteAt(earlier, rule.time_zone) === wallMinute;
  if (repeated || wallMinute <= localMinuteAt(previous, rule.time_zone)) {
    const later = nextCronMatch(parts, next + minute, undefined, rule.time_zone);
    if (later === null) return invalid('The next repeat date could not be calculated.');
    return later;
  }
  return next;
};
const dueAtSlot = (rule: Timing, slot: number): number =>
  rule.all_day ? Math.floor(localMinuteAt(slot, rule.time_zone) * minute / day) * day : timedDueMs(slot);
const timingFor = (settings: TaskRepeatOptions, due: number): Timing & { first: number } => {
  if (!Number.isFinite(due) || Number.isNaN(new Date(due).getTime())) return invalid('Add a due date before setting a repeat.');
  const allDay = isDateOnlyDue(due);
  // Day-only tasks keep their date representation. Noon in their zone is
  // the occurrence's clock slot for rolling the next task into view.
  const first = allDay
    ? zonedWallClockToEpochMs(`${new Date(due).toISOString().slice(0, 10)}T12:00`, settings.time_zone)
    : Math.floor(due / minute) * minute;
  if (first === null) return invalid('This date is unavailable in the repeat time zone.');
  const wall = new Date(localMinuteAt(first, settings.time_zone) * minute);
  const clock = `${wall.getUTCMinutes()} ${wall.getUTCHours()}`;
  return { first, all_day: Number(allDay), time_zone: settings.time_zone,
    cron: settings.frequency === 'weekly' ? `${clock} * * ${wall.getUTCDay()}` : `${clock} ${wall.getUTCDate()} * *` };
};

export const createTaskRepeatStore = (db: Database.Database, tasks: {
  read(id: string): Task | null;
  write(input: TaskWriteInput, now: number): Task;
  remove(id: string, options?: { tombstone?: boolean; now?: number }): boolean;
}) => {
  const member = db.prepare('SELECT * FROM task_repeat_occurrences WHERE task_id = ?');
  const findSeries = db.prepare('SELECT * FROM task_repeat_series WHERE id = ?');
  const recent = db.prepare('SELECT * FROM task_repeat_occurrences WHERE series_id = ? ORDER BY slot DESC LIMIT 12');
  const remember = db.prepare('INSERT INTO task_repeat_occurrences (task_id, series_id, slot, scheduled_due_at) VALUES (?, ?, ?, ?)');
  const roll = db.prepare('UPDATE task_repeat_series SET head_task_id = ?, head_slot = ?, next_slot = ? WHERE id = ?');
  const previousSlot = db.prepare('SELECT MAX(slot) FROM task_repeat_occurrences WHERE series_id = ? AND slot < ?').pluck();
  const advanceReceipt = db.prepare('SELECT * FROM task_repeat_completion_undo WHERE next_task_id = ?');
  const undoReceipt = db.prepare('SELECT task_created_at FROM task_repeat_completion_undo WHERE task_id = ? AND undone_review_revision = ?').pluck();
  const withdrawn = db.prepare('SELECT 1 FROM task_repeat_completion_undo WHERE next_task_id = ? AND undone_review_revision IS NOT NULL');
  const recordAdvance = db.prepare(`INSERT INTO task_repeat_completion_undo
    (next_task_id, next_created_at, task_id, task_created_at, completed_at, prior_next_slot) VALUES (?, ?, ?, ?, ?, ?)`);
  const recordUndo = db.prepare('UPDATE task_repeat_completion_undo SET undone_review_revision = ? WHERE next_task_id = ?');
  const removeMembership = db.prepare('DELETE FROM task_repeat_occurrences WHERE task_id = ?');
  const rewind = db.prepare(`UPDATE task_repeat_series SET head_task_id = ?, head_slot = ?, next_slot = ?, revision = revision + 1
    WHERE id = ?`);
  const requireNotWithdrawn = (id: string) => {
    if (withdrawn.get(id)) conflict('This occurrence was withdrawn. Open the repeat schedule to find the current task.');
  };
  const moveOccurrence = db.prepare('UPDATE task_repeat_occurrences SET slot = ?, scheduled_due_at = ? WHERE task_id = ?');
  const moveSchedule = db.prepare(`UPDATE task_repeat_series
    SET all_day = ?, cron = ?, head_slot = ?, next_slot = ?, revision = revision + 1 WHERE id = ?`);
  const updateTemplate = db.prepare('UPDATE task_repeat_series SET template = ? WHERE id = ?');
  const retire = db.prepare('UPDATE task_repeat_occurrences SET retired = ? WHERE task_id = ? AND retired IS NULL');
  const dueSeries = db.prepare("SELECT * FROM task_repeat_series WHERE mode = 'on_schedule' AND paused = 0 AND head_slot <= ? ORDER BY head_slot, id LIMIT 1");
  const lookup = (id: string): Series | undefined => {
    const occurrence = member.get(id) as Occurrence | undefined;
    return occurrence ? findSeries.get(occurrence.series_id) as Series | undefined : undefined;
  };
  const project = (item: Occurrence): TaskRepeatOccurrence => {
    const task = tasks.read(item.task_id);
    const status = item.retired ?? (!isLocalTask(task) ? 'removed' : task.done ? 'completed' : 'open');
    return { task_id: item.task_id, scheduled_due_at: item.scheduled_due_at, due_at: task?.due_at ?? null, status,
      ...(status === 'completed' && task?.completed_at !== undefined ? { completed_at: task.completed_at } : {}) };
  };
  const read = (id: string): TaskRepeatSnapshot | null => {
    const row = lookup(id);
    if (!row) return null;
    const occurrence = project(member.get(id) as Occurrence);
    const occurrences = (recent.all(row.id) as Occurrence[]).map(project);
    const canReviewUndo = row.mode === 'after_completion' && occurrence.status === 'completed'
      && occurrences[0]?.task_id === row.head_task_id && occurrences[0].status === 'open' && occurrences[1]?.task_id === id;
    return { series_id: row.id, frequency: row.frequency, mode: row.mode, time_zone: row.time_zone,
      revision: row.revision, paused: row.paused === 1, head_task_id: row.head_task_id,
      ...(id === row.head_task_id && occurrence.status === 'open' ? { can_reschedule: true } : {}),
      ...(canReviewUndo ? { can_review_completion_undo: true } : {}), occurrence, occurrences };
  };
  const mint = (row: Series, slot: number, now: number): Task => {
    const seriesKey = createHash('sha256').update(row.id).digest('hex');
    const key = `task-repeat:${seriesKey}:${slot}`;
    const originalId = taskIdFromIdempotencyKey(key);
    const memberAtId = originalId ? member.get(originalId) as Occurrence | undefined : undefined;
    // A moved task keeps its ID. Its old slot can become a new occurrence.
    const id = (memberAtId?.series_id === row.id && memberAtId.slot !== slot) || (originalId && withdrawn.get(originalId))
      ? taskIdFromIdempotencyKey(`${key}:revision:${row.revision}`) : originalId;
    if (!id || tasks.read(id)) return conflict('The next occurrence already has a task.');
    const next = nextSlot(row, slot, slot);
    const due = dueAtSlot(row, slot);
    const { checklist_steps, ...template } = JSON.parse(row.template) as Template;
    // 2026-12-06 (D-342 §35, §37) — the next one is for the pursuits the one before it is for, as the owner last set them.
    const pursuitIds = row.head_task_id ? tasks.read(row.head_task_id)?.pursuit_ids : undefined;
    const task = tasks.write({ ...template, id, source_id: localSource, due_at: due, ...(pursuitIds?.length ? { pursuitIds } : {}),
      ...(checklist_steps?.length ? { checklist_edit: { expected_revision: 0, steps: checklist_steps } } : {}) }, now);
    remember.run(task.id, row.id, slot, due);
    roll.run(task.id, slot, next, row.id);
    return task;
  };
  const advanceClosed = (row: Series, now: number): Task | undefined =>
    row.mode === 'after_completion' && row.paused === 0
      ? mint(row, row.next_slot > now ? row.next_slot : nextSlot(row, now, row.head_slot), now)
      : undefined;

  const rememberCompletion = (row: Series, task: Task, next: Task | undefined): void => {
    if (row.mode === 'after_completion' && next && task.done && task.completed_at !== undefined)
      recordAdvance.run(next.id, next.created_at, task.id, task.created_at, task.completed_at, row.next_slot);
  };

  const writeMember = (row: Series, before: Task, input: TaskWriteInput, now: number): { task: Task; next?: Task } => {
    const done = input.done ?? before.done;
    const editsFuture = input.checklist_edit?.apply_to_future === true;
    if (editsFuture && row.head_task_id !== before.id) {
      return conflict('The series has moved on. Open the current occurrence to edit future checklist steps.');
    }
    if (!done && before.done && row.mode === 'after_completion' && row.head_task_id !== before.id)
      return conflict('The series has moved on. Open the current occurrence.');
    const completed_at = done ? before.done ? before.completed_at : input.completed_at ?? now : undefined;
    const task = tasks.write({ ...input, done, completed_at }, now);
    if (editsFuture) {
      row.template = JSON.stringify({ ...(JSON.parse(row.template) as Template), checklist_steps: taskChecklistDefinitions(task.checklist) });
      updateTemplate.run(row.template, row.id);
    }
    const next = done && !before.done && row.head_task_id === task.id ? advanceClosed(row, now) : undefined;
    rememberCompletion(row, task, next);
    return { task, next };
  };

  const tableExists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  const has = (table: string, where: string, ...values: Array<string | number>) =>
    !!tableExists.get(table) && !!db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get(...values);
  const successorUse = (task: Task): string | undefined => {
    const { id, created_at } = task;
    if (has('task_work_timers', 'task_id=? AND task_created_at=?', id, created_at) || hasSavedTaskTime(db, id, created_at))
      return 'The next task has a timer or logged time.';
    const linked = has('work_entity_body_link', "target_kind='task' AND target_id=?", id)
      || has('link', "(from_collection='task' AND from_id=?) OR (to_collection='task' AND to_id=?)", id, id)
      || has('work_entity_edge', "deleted_at IS NULL AND ((owner_kind='task' AND owner_local_id=?) OR (target_kind='task' AND target_local_id=?))", id, id)
      || has('calendar_task_blocks', 'task_key=?', calendarTaskIdentityKey(calendarTaskIdentity(task)))
      || has('task_handoff', 'task_id=?', id)
      || has('task_completion_evidence', 'task_id=? AND task_created_at=?', id, created_at)
      || has('reminders', 'record_ref_key=? OR from_task_id=?', JSON.stringify(['task', id, task.source_id, task.source_record_id ?? null, created_at]), id)
      || ['data_task', 'data_commitment'].some(table => has(table,
        "deleted_at IS NULL AND ? IN (SELECT value FROM json_each(CASE WHEN json_valid(blocks_task_ids) THEN blocks_task_ids ELSE '[]' END))", id));
    return linked ? 'The next task has linked work.' : undefined;
  };
  const reviewUndo = (row: Series, id: string) => {
    const original = tasks.read(id);
    const next = tasks.read(row.head_task_id);
    const occurrence = member.get(id) as Occurrence;
    if (row.mode !== 'after_completion' || !isLocalTask(original) || !original.done || occurrence.retired !== null
      || !isLocalTask(next) || next.done || occurrence.slot !== previousSlot.get(row.id, row.head_slot)) {
      return conflict('Open the latest completed occurrence to review undo.');
    }
    const receipt = advanceReceipt.get(next.id) as CompletionAdvance | undefined;
    let blockedReason: string | undefined;
    if (!receipt || receipt.task_id !== id || receipt.task_created_at !== original.created_at
      || receipt.completed_at !== original.completed_at || receipt.next_created_at !== next.created_at || receipt.undone_review_revision) {
      blockedReason = 'Recued cannot verify how this next task was created.';
    } else if (receipt.next_edited) blockedReason = 'The next task has been edited.';
    else blockedReason = successorUse(next);
    const preview: TaskRepeatCompletionUndoPreview = {
      due_at: original.due_at ?? null, next: { task_id: next.id, due_at: next.due_at ?? null },
      ...(blockedReason ? { blocked_reason: blockedReason } : {
        review_revision: createHash('sha256').update(JSON.stringify([
          row.id, row.revision, row.head_slot, next.id, next.created_at, original,
        ])).digest('hex'),
      }),
    };
    return { preview, original, next, slot: occurrence.slot, receipt };
  };

  return {
    read,
    writeOccurrence(input: TaskWriteInput, now: number): Task {
      const id = input.id;
      if (!id || input.source_id !== localSource) {
        if (input.checklist_edit?.apply_to_future) return invalid('Choose a recurring Recued task to edit future checklist steps.');
        return tasks.write(input, now);
      }
      return db.transaction(() => {
        const row = lookup(id);
        if (!row) {
          requireNotWithdrawn(id);
          if (input.checklist_edit?.apply_to_future) return invalid('Choose a recurring Recued task to edit future checklist steps.');
          return tasks.write(input, now);
        }
        const before = tasks.read(id);
        if (!isLocalTask(before)) return conflict('This repeat occurrence is unavailable.');
        return writeMember(row, before, input, now).task;
      }).immediate();
    },
    write(input: TaskWriteInput, now: number): Task {
      const settings = readTaskRepeatOptions(input.repeat);
      if (!settings) return invalid('Choose a weekly or monthly repeat and a time zone.');
      if (input.source_id !== localSource || input.done || input.due_at === undefined)
        return invalid('Choose an open Recued task with a due date for this repeat.');
      const timing = timingFor(settings, input.due_at);
      const next = nextSlot(timing, Math.max(timing.first, now), timing.first);
      return db.transaction(() => {
        const existing = input.id ? lookup(input.id) : undefined;
        if (existing) {
          const task = tasks.read(input.id!);
          if (!isLocalTask(task) || task.done || existing.mode !== settings.mode || existing.frequency !== settings.frequency
            || existing.time_zone !== settings.time_zone) return conflict('This task already has repeat settings. Open the task to check them.');
          return writeMember(existing, task, input, now).task;
        }
        if (input.checklist_edit?.apply_to_future) return invalid('Choose a recurring Recued task to edit future checklist steps.');
        if (input.id) requireNotWithdrawn(input.id);
        const prior = input.id ? tasks.read(input.id) : null;
        if (prior && (!isLocalTask(prior) || prior.done)) return conflict('Choose an open Recued task.');
        const task = tasks.write(input, now);
        const template: Template = { title: task.title, body: task.body, priority: task.priority,
          assigned_contact_id: task.assigned_contact_id, parent_project_id: task.parent_project_id,
          ...(task.checklist?.steps.length ? { checklist_steps: taskChecklistDefinitions(task.checklist) } : {}) };
        db.prepare(`INSERT INTO task_repeat_series
          (id, revision, frequency, mode, time_zone, all_day, cron, template, paused, head_task_id, head_slot, next_slot)
          VALUES (?, 1, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`).run(
          task.id, settings.frequency, settings.mode, settings.time_zone, timing.all_day,
          timing.cron, JSON.stringify(template), task.id, timing.first, next,
        );
        remember.run(task.id, task.id, timing.first, input.due_at!);
        return task;
      }).immediate();
    },
    complete(input: TaskWriteInput & { id: string; done: boolean }, now: number): { task: Task; next?: Task } {
      if (input.source_id !== localSource) return { task: tasks.write(input, now) };
      return db.transaction(() => {
        const row = lookup(input.id);
        if (!row) {
          requireNotWithdrawn(input.id);
          return { task: tasks.write(input, now) };
        }
        const before = tasks.read(input.id);
        if (!isLocalTask(before)) return conflict('This repeat occurrence is unavailable.');
        if (before.done === input.done) return { task: before };
        return writeMember(row, before, { ...before, done: input.done, updated_at: now, completed_at: input.completed_at }, now);
      }).immediate();
    },
    remove(id: string, options: { tombstone: boolean; now: number }): { removed: boolean; next?: Task } {
      return db.transaction(() => {
        const row = lookup(id);
        const before = row ? tasks.read(id) : null;
        const removed = tasks.remove(id, options);
        if (!row || !removed) return { removed };
        retire.run('removed', id);
        const next = row.head_task_id === id && isLocalTask(before) ? advanceClosed(row, options.now) : undefined;
        return { removed, next };
      }).immediate();
    },
    change(request: TaskRepeatChangeRequest, now: number): {
      repeat: TaskRepeatSnapshot;
      next?: Task;
      removed?: Task;
      reschedule_preview?: TaskRepeatReschedulePreview;
      undo_preview?: TaskRepeatCompletionUndoPreview;
      updated?: { before: Task; task: Task };
    } {
      return db.transaction(() => {
        const row = lookup(request.id);
        if (!row) throw new RpcError('not_found', 'This task has no repeat schedule.', 404);
        if (request.action === 'undo_completion' && request.review_revision) {
          const appliedTo = undoReceipt.get(request.id, request.review_revision);
          const current = tasks.read(request.id);
          if (isLocalTask(current) && current.created_at === appliedTo) return { repeat: read(request.id)! };
        }
        if (row.revision !== request.expected_revision) return conflict('The repeat schedule changed. Reopen the task and try again.');
        if (request.action === 'undo_completion') {
          const { preview, original, next, slot, receipt } = reviewUndo(row, request.id);
          if (request.review_revision === undefined) return { repeat: read(request.id)!, undo_preview: preview };
          if ('blocked_reason' in preview) return conflict(preview.blocked_reason);
          if (preview.review_revision !== request.review_revision || !receipt)
            return conflict('The repeat changed. Review the two occurrences again.');
          recordUndo.run(request.review_revision, next.id);
          if (!tasks.remove(next.id, { tombstone: true, now })) return conflict('The next task is unavailable.');
          removeMembership.run(next.id);
          rewind.run(original.id, slot, receipt.prior_next_slot, row.id);
          const task = tasks.write({ ...original, done: false, completed_at: undefined,
            updated_at: Math.max(original.updated_at + 1, now) }, now);
          return { repeat: read(original.id)!, removed: next, updated: { before: original, task } };
        }
        if (request.action === 'reschedule') {
          const before = tasks.read(request.id);
          const occurrence = member.get(request.id) as Occurrence;
          if (row.head_task_id !== request.id || !isLocalTask(before) || before.done || occurrence.retired !== null)
            return conflict('Open the current open occurrence to reschedule the series.');
          if ((before.due_at ?? null) !== request.expected_due_at)
            return conflict('The task’s due date changed. Reopen the task and review the new date.');
          const timing = timingFor(row, request.due_at);
          const previous = previousSlot.get(row.id, row.head_slot) as number | null;
          if (previous !== null && timing.first <= previous)
            return invalid('Choose a due date after the previous scheduled occurrence.');
          const next = nextSlot(timing, Math.max(now, timing.first), timing.first);
          const nextDue = dueAtSlot(timing, next);
          if (request.expected_next_due_at === undefined) {
            return { repeat: read(request.id)!, reschedule_preview: { due_at: request.due_at, next_due_at: nextDue } };
          }
          if (nextDue !== request.expected_next_due_at) return conflict('The next date changed. Review the schedule again.');
          const task = tasks.write({ ...before, due_at: request.due_at, updated_at: now }, now);
          moveOccurrence.run(timing.first, request.due_at, request.id);
          moveSchedule.run(timing.all_day, timing.cron, timing.first, next, row.id);
          return { repeat: read(request.id)!, updated: { before, task } };
        }
        let removed: Task | undefined;
        let next: Task | undefined;
        if (request.action === 'skip') {
          const occurrence = member.get(request.id) as Occurrence;
          if (occurrence.retired !== 'skipped') {
            const task = tasks.read(request.id);
            if (!isLocalTask(task) || task.done) return conflict('Only an open task occurrence can be skipped.');
            tasks.remove(task.id, { tombstone: true, now });
            retire.run('skipped', task.id);
            removed = task;
            if (row.head_task_id === task.id && row.paused === 0)
              next = row.mode === 'on_schedule' ? mint(row, row.next_slot, now) : advanceClosed(row, now);
          }
        } else {
          const pause = request.action === 'pause';
          if (Number(pause) !== row.paused) {
            db.prepare('UPDATE task_repeat_series SET paused = ?, revision = revision + 1 WHERE id = ?').run(Number(pause), row.id);
            if (!pause) {
              const head = tasks.read(row.head_task_id);
              const needsNext = !isLocalTask(head) || (row.mode === 'on_schedule' ? row.head_slot <= now : head.done);
              if (needsNext) {
                next = mint(row, nextSlot(row, Math.max(now, row.head_slot), row.head_slot), now);
                if (isLocalTask(head)) rememberCompletion(row, head, next);
              }
            }
          }
        }
        return { repeat: read(request.id)!, next, removed };
      }).immediate();
    },
    tick(now: number): Task[] {
      const created: Task[] = [];
      const advance = db.transaction(() => {
        const row = dueSeries.get(now) as Series | undefined;
        return row ? mint(row, row.next_slot, now) : undefined;
      });
      // Generate one upcoming occurrence and recover missed dates in small
      // batches so a restart does not monopolize the database writer.
      for (let count = 0; count < 32; count++) {
        const task = advance.immediate();
        if (!task) break;
        created.push(task);
      }
      return created;
    },
  };
};

export type TaskRepeatStore = ReturnType<typeof createTaskRepeatStore>;
