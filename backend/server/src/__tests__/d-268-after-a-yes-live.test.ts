/** D-268 amendment 4 — an automation whose run fails after the owner's yes, on a composed server and with the schedulers' own
 *  start-up code: started by a schedule, by the recipe's own timer and by an email's file. Until 2026-12-29 it told nobody
 *  and stayed on, six failures out of six. The rules it follows: `d-268-waited-run-ended.test.ts`. */
import type { RecipeDefinition } from '@recued/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { createAutoRunSettingsStore, createCircuitBreakerStore } from '../auto-run-scheduler.js';
import { bootAutoRunScheduler } from '../composition/data/scheduler/auto-run/boot.js';
import { bootCronScheduler } from '../composition/data/scheduler/cron/boot.js';
import type { SchedulerBootContext } from '../composition/data/scheduler/registry.js';
import { createDish } from '../dish-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import { arm, mailWithPdf, RECEIVED, withServer } from './helpers/file-recipes-server.js';
import type { GmailMessage } from './helpers/mail-facts-live-server.js';

afterEach(() => { vi.unstubAllGlobals(); });

/** Its first and its third step ask, and its fourth reads a file that is not there. */
const recipe = (recipe_id: string, more: object = {}): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, variables: {}, ...more,
  metadata: { name: recipe_id, description: 'test', author: 'recued-core', supported_platforms: [] },
  steps: [
    { id: 'first', op: 'core.work-entity.task.create', args: { title: 'First' } },
    { id: 'card', transform: 'to_summary', fields: [{ label: 'Task', value: 'made' }] },
    { id: 'second', op: 'core.work-entity.task.create', args: { title: 'Second' } },
    { id: 'read', op: 'core.storage.data-file-read', args: { record_id: 'no-such-file' } },
  ],
  output: { render: [{ type: 'summary', source: 'step.card' }] },
}) as unknown as RecipeDefinition;

it('⛔ tells the owner and stops, however it was started', () => withServer(async (live) => {
  const { execution: { executeDeps, notificationBlock }, storage: { db }, automationNotices, triggers } = live;
  // What carries a run on for a peer has a copy of these from before the schedulers start (`wire-mcp-http-transport.ts`).
  const copy = { ...executeDeps };
  const scheduleStore = createScheduleStore(db!);
  const due = Date.now() - 1_000;
  scheduleStore.set({ schedule_id: 's1', recipe_id: 'by-schedule', publisher_id: 'recued-core', cron_expression: '* * * * *', enabled: true,
    created_at: due, last_run_at: null, next_run_at: due, last_status: null, last_error: null } as never);
  const { dish } = createDish(live.dishDeps, { recipe_id: 'by-timer', publisher_id: 'recued-core', name: 'By timer', enabled: true });
  const autoRunSettingsStore = createAutoRunSettingsStore(db!);
  autoRunSettingsStore.setEnabled(dish.dish_id, 'by-timer', true);
  const onAutomationFailure: SchedulerBootContext['onAutomationFailure'] = (notice, unit) => { automationNotices.push({ notice, unit }); };
  const context = { db, scheduleStore, autoRunSettingsStore, executeDeps, recipeStore: executeDeps.recipeStore, registry: { register: () => {} },
    onAutomationFailure } as unknown as SchedulerBootContext;
  const asks = () => notificationBlock!.listOpenAsks();
  /** The owner says yes to both steps that ask, one after the other. */
  const allowBoth = async (): Promise<void> => {
    for (let n = 0; n < 2; n += 1) {
      await vi.waitFor(async () => expect(await asks()).toHaveLength(1), { timeout: 10_000 });
      expect(told()).toEqual([]);
      const { ask_id } = (await asks())[0]!;
      await notificationBlock!.submitAnswer({ ask_id, option: 'approve', via: 'ui' });
      await vi.waitFor(async () => expect((await asks()).map((ask) => ask.ask_id)).not.toContain(ask_id));
    }
    await vi.waitFor(() => expect(told()).toHaveLength(1), { timeout: 10_000 });
  };
  const told = () => automationNotices.map(({ notice: { title }, unit: { kind } }) => [kind, title]);

  const cron = bootCronScheduler(context)!;
  try {
    await allowBoth();
    expect(told()).toEqual([['schedule', 'by-schedule has stopped']]);
    expect(scheduleStore.get('s1')).toMatchObject({ enabled: false, consecutive_failures: 1, last_status: 'error', last_error: expect.any(String) });
  } finally { await cron.getHandle()!.stop(); }

  automationNotices.length = 0;
  const timers = bootAutoRunScheduler(context)!;
  try {
    await allowBoth();
    expect(told()).toEqual([['auto_run', 'By timer · by-timer has stopped']]);
    expect(createCircuitBreakerStore(db!).get(dish.dish_id)).toMatchObject({ auto_disabled: true, consecutive_failures: 1 });
  } finally { await timers.getHandle()!.stop(); }

  automationNotices.length = 0;
  const mailbox: GmailMessage[] = [];
  await live.firstSync(mailbox);
  await arm(live, 'by-email', RECEIVED, {});
  await live.receive(mailbox, mailWithPdf('m1', Date.now() - 30_000));
  await allowBoth();
  expect(told()).toEqual([['trigger', 'by-email has stopped']]);
  const start = triggers.store.list().find((row) => row.recipe_id === 'by-email')!;
  expect(start).toMatchObject({ enabled: false, last_error: expect.any(String) });
  expect(Object.keys(copy.waitedRunEnded!).sort()).toEqual(['auto_run', 'schedule', 'trigger']);

  // Books that cannot be kept are logged: thrown on, the run would be taken for one that broke off, and might run again.
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  copy.waitedRunEnded!.trigger = () => { throw new Error('the database is closed'); };
  triggers.store.update(start.trigger_id, { enabled: true });
  triggers.dispatcher.rebuild();
  await live.receive(mailbox, mailWithPdf('m2', Date.now() - 20_000));
  expect([await live.approveHeld('by-email'), await live.approveHeld('by-email')]).toEqual([1, 1]);
  expect(warn).toHaveBeenCalledWith('[d-268] could not record how a run that had waited ended', expect.any(Error));
  warn.mockRestore();
}, [recipe('by-schedule'), recipe('by-timer', { auto_run: { interval_ms: 60_000 } }), recipe('by-email')]), 90_000);
