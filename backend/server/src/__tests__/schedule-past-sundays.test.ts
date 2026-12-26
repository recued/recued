/** The first start after the update that counts 7 as Sunday, on the real store, scheduler and start-up code. A weekend schedule
 *  written `6,7` last ran on a Saturday, so the Sunday after it read as missed, and the start ran it there and then. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Schedule } from '@recued/scheduler';
import { bootCronScheduler } from '../composition/data/scheduler/cron/boot.js';
import type { SchedulerBootContext } from '../composition/data/scheduler/registry.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { PAST_SUNDAYS_ID, settlePastSundays } from '../schedule-past-sundays.js';
import { createScheduleStore } from '../schedule-store.js';
import { createScheduler } from '../scheduler.js';
import { createDataRepairLedger } from '../storage/data-repair-ledger.js';

const ZONE = 'Europe/Madrid';
const at = (day: string, time = '10:00'): number => Date.parse(`2026-${day}T${time}:00+01:00`);
const SATURDAY = at('12-19'), WEDNESDAY = at('12-23', '20:00');

let db: Database.Database;
let store: ReturnType<typeof createScheduleStore>;
beforeEach(() => { db = new Database(':memory:'); store = createScheduleStore(db); });
afterEach(() => { vi.useRealTimers(); db.close(); });

/** As the version before left it: its next run is the one that version planned. */
const seed = (cron_expression: string, over: Partial<Schedule> = {}): void => store.set({
  schedule_id: 's1', recipe_id: 'weekend-digest', publisher_id: 'me', cron_expression, time_zone: ZONE, enabled: true, created_at: 0,
  last_run_at: SATURDAY, next_run_at: at('12-26'), last_status: 'success', last_error: null, ...over } as Schedule);
const row = (): Schedule => store.get('s1')!;
const deps = { recipeStore: { get: (id: string) => ({ recipe_id: id, version: 1, steps: [] }), size: () => 1 },
  executorConfig: { manifests: { get: () => undefined, size: () => 0 }, vault: {} }, baseVault: {}, instanceId: 'test' } as unknown as ExecuteHandlerDeps;
/** What the scheduler runs when its clock ticks at each of these times. */
const ticks = async (...times: number[]): Promise<Array<[number, string]>> => {
  const ran: Array<[number, string]> = [];
  let now = 0;
  const scheduler = createScheduler({ store, executeDeps: deps, now: () => now, serverTimeZone: () => ZONE,
    execute: (async (_deps: unknown, request: { trigger_source: string }) => { ran.push([now, request.trigger_source]); return { success: true, steps: [], errors: [] }; }) as never });
  for (now of times) await scheduler.tick();
  return ran;
};

describe('schedules that wrote Sunday as 7, at the first start after the update', () => {
  it('⛔ runs nothing late for the Sundays so far, and runs on the next one', async () => {
    seed('0 10 * * 6,7');
    // Without the step, it would: this is what the step is for.
    expect(await ticks(WEDNESDAY)).toEqual([[WEDNESDAY, 'backfill']]);
    seed('0 10 * * 6,7');
    settlePastSundays(store, WEDNESDAY, ZONE);
    expect(await ticks(WEDNESDAY, at('12-26'), at('12-27'), at('12-28'))).toEqual([[at('12-26'), 'schedule'], [at('12-27'), 'schedule']]);
    // Twice a day: neither of that Sunday's.
    db.exec('DELETE FROM data_repairs');
    seed('0 9,17 * * 6,7', { last_run_at: at('12-19', '17:00') });
    settlePastSundays(store, WEDNESDAY, ZONE);
    expect(row().recurrence_effective_at).toBe(at('12-20', '17:00'));
    expect(await ticks(WEDNESDAY)).toEqual([]);
  });

  it('⛔ still catches up on a day it did miss', async () => {
    // Off since Friday: that Saturday was missed, by the days as they were read before.
    for (const [cron, last] of [['0 10 * * 5-7', at('12-18')], ['0 10 * * 1-7', at('12-18')]] as const) {
      seed(cron, { last_run_at: last, next_run_at: SATURDAY, missed_policy: 'catch_up' });
      createDataRepairLedger(db); db.exec('DELETE FROM data_repairs');
      settlePastSundays(store, at('12-20', '20:00'), ZONE);
      expect(row()).not.toHaveProperty('recurrence_effective_at');
      expect(await ticks(at('12-20', '20:00'))).toEqual([[at('12-20', '20:00'), 'backfill']]);
    }
    // Off since Saturday evening: of Sunday and Monday, only Monday was missed.
    db.exec('DELETE FROM data_repairs');
    seed('0 10 * * 1-7', { next_run_at: at('12-21') });
    settlePastSundays(store, at('12-21', '20:00'), ZONE);
    expect(row().recurrence_effective_at).toBe(at('12-20'));
    expect(await ticks(at('12-21', '20:00'))).toEqual([[at('12-21', '20:00'), 'backfill']]);
  });

  it('gives Sunday as the next run where it now comes first, and runs one that falls in this minute', async () => {
    seed('0 10 * * 1-7', { next_run_at: at('12-21') });
    settlePastSundays(store, at('12-19', '20:00'), ZONE);
    expect(row()).toMatchObject({ next_run_at: at('12-20') });
    expect(row()).not.toHaveProperty('recurrence_effective_at');
    db.exec('DELETE FROM data_repairs');
    seed('0 10 * * 6,7');
    settlePastSundays(store, at('12-20') + 20_000, ZONE);
    expect(await ticks(at('12-20') + 20_000)).toEqual([[at('12-20') + 20_000, 'schedule']]);
  });

  it('leaves alone what ran on Sundays already, what never ran, what is off, and a single run', () => {
    const before: Array<[string, Partial<Schedule>]> = [['0 10 * * 0,6', {}], ['0 10 * * *', {}], ['0 10 * * 0-7', {}], ['0 10 * * */7', {}], ['0 7 * * 1-5', {}],
      ['0 10 * * 6,7', { last_run_at: null }], ['0 10 * * 6,7', { mode: 'one_shot', run_at: at('12-26') }], ['0 10 * * 1-7', { enabled: false, last_run_at: null, next_run_at: at('12-28') }]];
    for (const [index, [cron, over]] of before.entries()) seed(cron, { ...over, schedule_id: `s${index}` });
    const rows = store.list();
    settlePastSundays(store, WEDNESDAY, ZONE);
    expect(store.list()).toEqual(rows);
    expect(createDataRepairLedger(db).get(PAST_SUNDAYS_ID)).toMatchObject({ applied_at: WEDNESDAY, summary: { settled: [] } });
  });

  it("reads a schedule without a clock of its own on the server's, and says what it changed", () => {
    // Sunday 20 December, 08:00 in Hong Kong, is midnight in UTC, and still Saturday evening in New York.
    seed('0 8 * * 6,7', { time_zone: undefined, last_run_at: Date.parse('2026-12-19T00:00:00Z'), next_run_at: Date.parse('2026-12-26T00:00:00Z') });
    settlePastSundays(store, WEDNESDAY, 'Asia/Hong_Kong');
    const sunday = Date.parse('2026-12-20T00:00:00Z');
    expect(row().recurrence_effective_at).toBe(sunday);
    expect(createDataRepairLedger(db).get(PAST_SUNDAYS_ID)!.summary).toEqual({ settled: [{ schedule_id: 's1', recurrence_effective_at: sunday }] });
  });

  it('happens once: a Sunday missed after the update is caught up', async () => {
    seed('0 10 * * 6,7');
    settlePastSundays(store, WEDNESDAY, ZONE);
    expect(await ticks(at('12-26'))).toHaveLength(1);
    // The server is off that Sunday, and starts on Monday.
    settlePastSundays(store, at('12-28'), ZONE);
    expect(await ticks(at('12-28'))).toEqual([[at('12-28'), 'backfill']]);
  });

  it('⛔ is done by the start of the server, before its first tick', async () => {
    vi.useFakeTimers({ now: WEDNESDAY });
    const start = async (): Promise<void> => {
      const slot = bootCronScheduler({ scheduleStore: store, executeDeps: { ...deps }, serverTimeZone: () => ZONE, registry: { register: () => {} } } as unknown as SchedulerBootContext)!;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      await slot.getHandle()!.stop();
    };
    seed('0 10 * * 6,7');
    await start();
    expect(row()).toMatchObject({ last_run_at: SATURDAY, recurrence_effective_at: at('12-20') });
    // The same start, told that the step is done, does run it late.
    seed('0 10 * * 6,7');
    await start();
    expect(row().last_run_at).toBeGreaterThanOrEqual(WEDNESDAY);
  });
});
