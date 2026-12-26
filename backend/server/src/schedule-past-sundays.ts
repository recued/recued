/** D-308 — once per server, before the scheduler's first tick: a schedule that writes Sunday as 7 missed none of the Sundays so far.
 *
 *  The scheduler took only 0 for Sunday until 2026-12-23, so `0 10 * * 6,7` ran on Saturdays, and gave the next Saturday as its next
 *  run. Now that 7 is Sunday too, the last one reads as missed, and the first start after the update would run it there and then: on
 *  a Wednesday evening, when tried. So what it missed is counted from after the Sundays that follow its last run, and a Sunday that
 *  now comes first is its next run. ⛔ A day it did miss still counts: the Saturday before, with the server off. */

import { cronMatchesAt, nextScheduleMatch, scheduleCronZone, scheduleHandledThrough, type Schedule } from '@recued/scheduler';

import type { ScheduleStore } from './schedule-store.js';
import { createDataRepairLedger } from './storage/data-repair-ledger.js';

export const PAST_SUNDAYS_ID = 'schedule-past-sundays-v1';

/** Is Sunday one of its days only since 7 is? `0-7` and `*` had it as 0. */
const gainsSunday = ({ mode, cron_expression }: Schedule): boolean => {
  const days = (cron_expression.trim().split(/\s+/u)[4] ?? '').split(',').map((one) => one.split('-').map(Number));
  const names = (day: number): boolean => days.some(([first, last = first]) => first! <= day && day <= last!);
  return mode !== 'one_shot' && names(7) && !names(0);
};

export const settlePastSundays = (store: ScheduleStore, now: number, serverTimeZone?: string): void => {
  const db = store.realmDatabase;
  if (db === undefined) return;
  const ledger = createDataRepairLedger(db);
  if (ledger.get(PAST_SUNDAYS_ID) !== null) return;
  // The tick runs what falls in this very minute.
  const minute = Math.floor(now / 60_000) * 60_000;
  db.transaction(() => {
    // Again under the write lock: another process on this database may have done it since.
    if (ledger.get(PAST_SUNDAYS_ID) !== null) return;
    const settled: Array<{ schedule_id: string; recurrence_effective_at?: number; next_run_at?: number }> = [];
    for (const schedule of store.list().filter(gainsSunday)) {
      const zone = scheduleCronZone(schedule, serverTimeZone), from = scheduleHandledThrough(schedule);
      let through = from;
      while (through !== null) {
        const at = nextScheduleMatch(schedule, through + 60_000, zone);
        if (at === null || at >= minute || !cronMatchesAt(['*', '*', '*', '*', '0'], new Date(at), zone)) break;
        through = at;
      }
      const next = nextScheduleMatch(schedule, now + 60_000, zone);
      const change = {
        ...(through !== null && through !== from ? { recurrence_effective_at: through } : {}),
        ...(schedule.enabled && schedule.next_run_at !== null && next !== null && next < schedule.next_run_at ? { next_run_at: next } : {}),
      };
      if (Object.keys(change).length === 0) continue;
      store.updateRun(schedule.schedule_id, change);
      settled.push({ schedule_id: schedule.schedule_id, ...change });
    }
    ledger.record({ repair_id: PAST_SUNDAYS_ID, applied_at: now, summary: { settled } });
  }).immediate();
};
