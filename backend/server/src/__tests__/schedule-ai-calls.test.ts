import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import type { Schedule } from '@recued/scheduler';
import { makeScheduleHandlers } from '../schedule-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import type { WsClient } from '../ws-server.js';

const schedule = (id: string): Schedule => ({
  schedule_id: id, recipe_id: 'fixture/triage', publisher_id: 'fixture',
  cron_expression: '0 * * * *', enabled: true, created_at: Date.now(),
  last_run_at: null, next_run_at: null, last_status: null, last_error: null,
});

it('shares a durable UTC allowance across connections and preserves usage when the limit changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'schedule-ai-calls-'));
  const path = join(dir, 'schedules.db');
  const databases: Database.Database[] = [];
  const open = () => {
    const db = new Database(path);
    databases.push(db);
    return createScheduleStore(db);
  };
  const midnight = Date.UTC(2026, 11, 1);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(midnight - 1);
  try {
    const first = open();
    first.set(schedule('alpha'));
    first.set(schedule('beta'));
    const staleSchedule = first.get('alpha')!;
    const one = first.aiCalls!.bind('alpha', 'fixture/triage')!;
    expect(one('run-one')).toBeUndefined();
    expect(first.aiCalls!.setLimit('alpha', 2, null)).toMatchObject({ used: 1, limit: 2, resets_at: midnight });
    const second = open();
    second.set({ ...staleSchedule, cron_expression: '5 * * * *' });
    const two = second.aiCalls!.bind('alpha', 'fixture/triage')!;
    expect(second.aiCalls!.bind('alpha', 'another-recipe')).toBeUndefined();
    expect(two('run-two')).toBeUndefined();
    expect(one('run-one')).toMatchObject({ run_id: 'run-one', used: 2, limit: 2, resets_at: midnight });

    expect(second.aiCalls!.setLimit('alpha', null, 2).used).toBe(2);
    expect(two('run-two')).toBeUndefined();
    expect(() => first.aiCalls!.setLimit('alpha', 5, 2)).toThrow('The AI call limit changed');
    expect(first.aiCalls!.setLimit('alpha', 3, null).used).toBe(3);
    expect(second.aiCalls!.bind('beta', 'fixture/triage')!('run-beta')).toBeUndefined();
    expect(first.aiCalls!.get('beta').used).toBe(1);

    for (const db of databases) db.close();
    databases.length = 0;
    const restarted = open().aiCalls!;
    const afterRestart = restarted.bind('alpha', 'fixture/triage')!;
    expect(afterRestart('run-three')).toMatchObject({ run_id: 'run-three', used: 3, resets_at: midnight });
    vi.setSystemTime(midnight);
    expect(restarted.get('alpha')).toMatchObject({
      used: 0, limit: 3, last_stop: { run_id: 'run-three', used: 3, resets_at: midnight },
    });
    expect(afterRestart('run-four')).toBeUndefined();
    expect(restarted.get('alpha').used).toBe(1);
  } finally {
    for (const db of databases) db.close();
    vi.useRealTimers();
    rmSync(dir, { force: true, recursive: true });
  }
});

it('exposes settings only to the paired owner and rejects invalid limit values', async () => {
  const db = new Database(':memory:');
  try {
    const store = createScheduleStore(db);
    store.set(schedule('alpha'));
    const owner = {} as WsClient;
    const other = {} as WsClient;
    const { handlers } = makeScheduleHandlers({
      store, instanceId: 'fixture-server', localAutomationOwner: client => client === owner ? 'owner' : '',
    })!;
    const read = handlers['schedules.ai_calls.get'];
    const save = handlers['schedules.ai_calls.set_limit'];
    const args = { schedule_id: 'alpha', expected_limit: null, limit: 100 };
    await expect(read({ schedule_id: 'alpha' }, other)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(save(args, other)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(save({ ...args, limit: 1.5 }, owner)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(save(args, owner)).resolves.toMatchObject({ used: 0, limit: 100 });
    await expect(read({ schedule_id: 'alpha' }, owner)).resolves.toMatchObject({ limit: 100 });
  } finally {
    db.close();
  }
});
