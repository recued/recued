import type Database from 'better-sqlite3';
import { DAY_MS, RpcError, type ScheduleAiCallAllowance, type ScheduleAiCallStop } from '@recued/contracts';
import type { Schedule } from '@recued/scheduler';
import { commitLocalTransaction } from '../local-transaction.js';

interface UsageRow {
  resets_at: number;
  used: number;
  active_limit: number | null;
  last_stop: string | null;
}

type RecurringSchedule = Pick<Schedule, 'schedule_id' | 'recipe_id' | 'daily_ai_call_limit'>;

export interface ScheduleAiCalls {
  get(scheduleId: string): ScheduleAiCallAllowance;
  setLimit(scheduleId: string, limit: number | null, expectedLimit: number | null): ScheduleAiCallAllowance;
  bind(scheduleId: string, recipeId: string): ((runId: string) => ScheduleAiCallStop | undefined) | undefined;
}

/** One counter and the most recent refusal per schedule. Reservations and
 * settings changes take the same SQLite write lock. A failed provider call
 * still spent its reservation. */
export const createScheduleAiCalls = (
  db: Database.Database,
  readSchedule: (scheduleId: string) => Schedule | null,
  writeLimit: (schedule: Schedule, limit: number | null) => void,
  now: () => number = Date.now,
): ScheduleAiCalls => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedule_ai_call_usage (
      schedule_id  TEXT NOT NULL PRIMARY KEY,
      resets_at    INTEGER NOT NULL,
      used         INTEGER NOT NULL,
      active_limit INTEGER,
      last_stop    TEXT
    );
  `);
  const read = db.prepare('SELECT resets_at, used, active_limit, last_stop FROM schedule_ai_call_usage WHERE schedule_id = ?');
  const write = db.prepare(`
    INSERT INTO schedule_ai_call_usage (schedule_id, resets_at, used, active_limit, last_stop)
    VALUES (@schedule_id, @resets_at, @used, @active_limit, @last_stop)
    ON CONFLICT (schedule_id) DO UPDATE SET
      resets_at = excluded.resets_at, used = excluded.used,
      active_limit = excluded.active_limit, last_stop = excluded.last_stop
  `);
  // An already launched run can still have calls to make after deletion.
  // Retain its shared counter through the day, then reclaim orphaned rows.
  const prune = db.prepare(`
    DELETE FROM schedule_ai_call_usage WHERE resets_at <= ?
      AND NOT EXISTS (SELECT 1 FROM schedules WHERE schedules.schedule_id = schedule_ai_call_usage.schedule_id)
  `);
  const nextReset = (at: number): number => (Math.floor(at / DAY_MS) + 1) * DAY_MS;
  const startedAt = now();
  let prunedFor = nextReset(startedAt);
  prune.run(startedAt);

  const requireSchedule = (id: string): Schedule => {
    const schedule = readSchedule(id);
    if (!schedule || schedule.mode === 'one_shot') {
      throw new RpcError('not_found', 'Recurring recipe schedule not found.', 404);
    }
    return schedule;
  };
  const currentUsage = (schedule: RecurringSchedule, at: number): UsageRow => {
    const stored = read.get(schedule.schedule_id) as UsageRow | undefined;
    const live = readSchedule(schedule.schedule_id);
    const limit = live?.recipe_id === schedule.recipe_id
      ? live.daily_ai_call_limit ?? null
      : stored ? stored.active_limit : schedule.daily_ai_call_limit ?? null;
    const resetsAt = Math.max(nextReset(at), stored?.resets_at ?? 0);
    return {
      resets_at: resetsAt,
      used: stored?.resets_at === resetsAt ? stored.used : 0,
      active_limit: limit,
      last_stop: stored?.last_stop ?? null,
    };
  };
  const project = (row: UsageRow): ScheduleAiCallAllowance => ({
    limit: row.active_limit,
    used: row.used,
    resets_at: row.resets_at,
    ...(row.last_stop ? { last_stop: JSON.parse(row.last_stop) as ScheduleAiCallStop } : {}),
  });
  const reserve = db.transaction((schedule: RecurringSchedule, runId: string): ScheduleAiCallStop | undefined => {
    const at = now();
    const row = currentUsage(schedule, at);
    if (row.resets_at > prunedFor) {
      prune.run(at);
      prunedFor = row.resets_at;
    }
    const limit = row.active_limit;
    if (limit !== null && row.used >= limit) {
      const stop = { run_id: runId, stopped_at: at, used: row.used, limit, resets_at: row.resets_at };
      write.run({ ...row, schedule_id: schedule.schedule_id, last_stop: JSON.stringify(stop) });
      return stop;
    }
    write.run({ ...row, schedule_id: schedule.schedule_id, used: row.used + 1 });
  });
  const get = db.transaction((id: string) => project(currentUsage(requireSchedule(id), now())));

  return {
    get,
    setLimit: (id, limit, expectedLimit) => commitLocalTransaction(db, () => {
      const schedule = requireSchedule(id);
      const row = currentUsage(schedule, now());
      if (row.active_limit === limit) return project(row);
      if (row.active_limit !== expectedLimit) {
        throw new RpcError('conflict', 'The AI call limit changed. Refresh it before saving again.', 409);
      }
      writeLimit(schedule, limit);
      row.active_limit = limit;
      write.run({ ...row, schedule_id: id });
      return project(row);
    }),
    bind(id, recipeId) {
      const schedule = readSchedule(id);
      if (!schedule || schedule.recipe_id !== recipeId || schedule.mode === 'one_shot') return undefined;
      return runId => reserve.immediate(schedule, runId);
    },
  };
};
