import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  isDateOnlyDue, readTaskRepeatOptions, RECUED_BUILTIN_SOURCE_ID, RpcError, taskIdFromIdempotencyKey,
  timedDueMs, zonedWallClockToEpochMs, type Task, type TaskRepeatChangeRequest, type TaskRepeatOccurrence,
  type TaskRepeatOptions, type TaskRepeatSnapshot,
} from '@recued/contracts';
import { localMinuteAt, nextCronMatch } from '@recued/scheduler';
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
  `);
};

const minute = 60_000;
const day = 86_400_000;
const localSource = RECUED_BUILTIN_SOURCE_ID('task');
const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const conflict = (message: string): never => { throw new RpcError('resource_changed', message, 409); };

type Template = Pick<TaskWriteInput, 'title' | 'body' | 'priority' | 'assigned_contact_id' | 'parent_project_id'>;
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
    return { series_id: row.id, frequency: row.frequency, mode: row.mode, time_zone: row.time_zone,
      revision: row.revision, paused: row.paused === 1, head_task_id: row.head_task_id,
      occurrence: project(member.get(id) as Occurrence),
      occurrences: (recent.all(row.id) as Occurrence[]).map(project) };
  };
  const mint = (row: Series, slot: number, now: number): Task => {
    const seriesKey = createHash('sha256').update(row.id).digest('hex');
    const id = taskIdFromIdempotencyKey(`task-repeat:${seriesKey}:${slot}`);
    if (!id || tasks.read(id)) return conflict('The next occurrence already has a task.');
    const next = nextSlot(row, slot, slot);
    const due = dueAtSlot(row, slot);
    const template = JSON.parse(row.template) as Template;
    const task = tasks.write({ ...template, id, source_id: localSource, due_at: due }, now);
    remember.run(task.id, row.id, slot, due);
    roll.run(task.id, slot, next, row.id);
    return task;
  };
  const advanceClosed = (row: Series, now: number): Task | undefined =>
    row.mode === 'after_completion' && row.paused === 0
      ? mint(row, row.next_slot > now ? row.next_slot : nextSlot(row, now, row.head_slot), now)
      : undefined;

  const writeMember = (row: Series, before: Task, input: TaskWriteInput, now: number): { task: Task; next?: Task } => {
    const done = input.done ?? before.done;
    if (!done && before.done && row.mode === 'after_completion' && row.head_task_id !== before.id)
      return conflict('The series has moved on. Open the current occurrence.');
    const completed_at = done ? before.done ? before.completed_at : input.completed_at ?? now : undefined;
    const task = tasks.write({ ...input, done, completed_at }, now);
    const next = done && !before.done && row.head_task_id === task.id ? advanceClosed(row, now) : undefined;
    return { task, next };
  };

  return {
    read,
    writeOccurrence(input: TaskWriteInput, now: number): Task {
      const id = input.id;
      if (!id || input.source_id !== localSource) return tasks.write(input, now);
      return db.transaction(() => {
        const row = lookup(id);
        if (!row) return tasks.write(input, now);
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
        const prior = input.id ? tasks.read(input.id) : null;
        if (prior && (!isLocalTask(prior) || prior.done)) return conflict('Choose an open Recued task.');
        const task = tasks.write(input, now);
        const template: Template = { title: task.title, body: task.body, priority: task.priority,
          assigned_contact_id: task.assigned_contact_id, parent_project_id: task.parent_project_id };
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
        if (!row) return { task: tasks.write(input, now) };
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
    change(request: TaskRepeatChangeRequest, now: number): { repeat: TaskRepeatSnapshot; next?: Task; skipped?: Task } {
      return db.transaction(() => {
        const row = lookup(request.id);
        if (!row) throw new RpcError('not_found', 'This task has no repeat schedule.', 404);
        if (row.revision !== request.expected_revision) return conflict('The repeat schedule changed. Reopen the task and try again.');
        let skipped: Task | undefined;
        let next: Task | undefined;
        if (request.action === 'skip') {
          const occurrence = member.get(request.id) as Occurrence;
          if (occurrence.retired !== 'skipped') {
            const task = tasks.read(request.id);
            if (!isLocalTask(task) || task.done) return conflict('Only an open task occurrence can be skipped.');
            tasks.remove(task.id, { tombstone: true, now });
            retire.run('skipped', task.id);
            skipped = task;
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
              if (needsNext) next = mint(row, nextSlot(row, Math.max(now, row.head_slot), row.head_slot), now);
            }
          }
        }
        return { repeat: read(request.id)!, next, skipped };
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
