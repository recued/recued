/** What a `once_a_day` time check asks of its dish (`onceADayRuns`): its newest run since the
 *  window opened, and since when its timer is on.
 *
 *  Read from the run history and the timer's own row, so there is nothing new to keep and a
 *  restart repeats no run. Any run of the dish counts, the owner's own by hand too: the app
 *  says when the next one comes from that same newest run. A check that found its window shut
 *  leaves no record. ⛔ The clean-up of repeated runs must keep each dish's own
 *  (`housekeeping/tasks/audit-compaction.ts`). */

import type Database from 'better-sqlite3';
import type { TimerDay, TimerLastRun } from '@recued/contracts';

export const readTimerDay = (db: Database.Database, dish_id: string, opened_at: number): TimerDay => {
  const started = `json_extract(data, '$.started_at')`;
  const last = db.prepare(
    `SELECT ${started} AS started_at, json_extract(data, '$.commit_status') AS commit_status FROM audit_entries
      WHERE ${started} >= ? AND json_extract(data, '$.dish_id') = ? ORDER BY ${started} DESC LIMIT 1`,
  ).get(opened_at, dish_id) as TimerLastRun | undefined;
  const timer = db.prepare('SELECT updated_at FROM auto_run_timers WHERE dish_id = ?')
    .get(dish_id) as { updated_at: number } | undefined;
  return { last: last ?? null, on_since: timer?.updated_at ?? Number.POSITIVE_INFINITY };
};
