/** D-268 amendment 5 — a running automation is stopped, by the owner's "Stop run" or by a restart, on a composed server and
 *  with the schedulers' own start-up code: one that a schedule, the recipe's own timer or an email started. It stays on.
 *  Until 2026-12-29 that one run turned it off. The rules it follows: `d-268-waited-run-ended.test.ts`. */
import type { RecipeDefinition } from '@recued/contracts';
import { expect, it, vi } from 'vitest';

import { createAutoRunSettingsStore, createCircuitBreakerStore } from '../auto-run-scheduler.js';
import { bootAutoRunScheduler } from '../composition/data/scheduler/auto-run/boot.js';
import { bootCronScheduler } from '../composition/data/scheduler/cron/boot.js';
import type { SchedulerBootContext } from '../composition/data/scheduler/registry.js';
import { createDish } from '../dish-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import { arm, fires, mailWithPdf, RECEIVED, withServer } from './helpers/file-recipes-server.js';
import type { GmailMessage } from './helpers/mail-facts-live-server.js';

/** Pages that never answer, until whoever asked for one gives up; and the recipes that read theirs. */
const { reading } = vi.hoisted(() => ({ reading: new Set<string>() }));
vi.mock('../http-toolkit/public-fetch.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../http-toolkit/public-fetch.js')>(),
  publicFetch: (address: string, { signal }: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
    reading.add(address.split('/').at(-1)!);
    signal?.addEventListener('abort', () => reject(new Error('Given up.')), { once: true });
  }),
}));

const asks = { id: 'task', op: 'core.work-entity.task.create', args: { title: 'New' } };
/** Its last step reads its page. */
const recipe = (recipe_id: string, more: object = {}, ...before: object[]): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, variables: { sheet: { label: 'Sheet', type: 'file_ref', default: '' } }, ...more,
  metadata: { name: recipe_id, description: 'test', author: 'recued-core', supported_platforms: [] },
  steps: [{ id: 'card', transform: 'to_summary', fields: [{ label: 'Task', value: 'made' }] }, ...before,
    { id: 'get', op: 'core.http.get', args: { address: `https://slow.example.com/${recipe_id}` } }],
  output: { render: [{ type: 'summary', source: 'step.card' }] },
}) as unknown as RecipeDefinition;

it('⛔ stays on and tells nobody, however it was started: only a file it did not finish with is told', () => withServer(async (live) => {
  const { execution: { executeDeps, notificationBlock }, storage: { db }, automationNotices, triggers } = live;
  const registry = executeDeps.inFlightRegistry!;
  const soon = <T>(look: () => T | Promise<T>) => vi.waitFor(look, { timeout: 15_000, interval: 10 });
  const running = (...recipe_ids: string[]) => soon(() => { expect([...reading].sort()).toEqual(recipe_ids); });
  /** As "Stop run" in Logs does. */
  const ownerStops = async (...recipe_ids: string[]) => {
    await running(...recipe_ids);
    const runs = registry.snapshot().entries.filter(({ recipe_id }) => recipe_ids.includes(recipe_id));
    expect(runs.map(({ run_id }) => registry.kill(run_id!))).toEqual(recipe_ids.map(() => 'killed'));
    reading.clear();
  };
  const told = () => automationNotices.map(({ notice: { title, text } }) => `${title}. ${text}`);

  const scheduleStore = createScheduleStore(db!);
  const due = Date.now() - 1_000;
  scheduleStore.set({ schedule_id: 's1', recipe_id: 'by-schedule', publisher_id: 'recued-core', cron_expression: '* * * * *', enabled: true,
    created_at: due, last_run_at: null, next_run_at: due, last_status: null, last_error: null } as never);
  const { dish } = createDish(live.dishDeps, { recipe_id: 'by-timer', publisher_id: 'recued-core', name: 'By timer', enabled: true });
  const autoRunSettingsStore = createAutoRunSettingsStore(db!);
  autoRunSettingsStore.setEnabled(dish.dish_id, 'by-timer', true);
  const context = { db, scheduleStore, autoRunSettingsStore, executeDeps, recipeStore: executeDeps.recipeStore, registry: { register: () => {} },
    onAutomationFailure: (notice: never, unit: never) => { automationNotices.push({ notice, unit }); } } as unknown as SchedulerBootContext;

  const cron = bootCronScheduler(context)!;
  try {
    await ownerStops('by-schedule');
    await soon(() => expect(scheduleStore.get('s1')).toMatchObject(
      { enabled: true, last_status: 'error', last_error: 'The run was stopped before it finished.' }));
    expect(scheduleStore.get('s1')!.consecutive_failures ?? 0).toBe(0);
  } finally { await cron.getHandle()!.stop(); }

  const timers = bootAutoRunScheduler(context)!;
  try {
    await ownerStops('by-timer');
    await soon(() => expect(timers.getHandle()!.roster.get(dish.dish_id)).toMatchObject(
      { auto_disabled: false, consecutive_failures: 0, last_finished_at: expect.any(Number) }));
    expect(createCircuitBreakerStore(db!).get(dish.dish_id)?.auto_disabled ?? false).toBe(false);
  } finally { await timers.getHandle()!.stop(); }
  expect(told()).toEqual([]);

  // Each email starts one that takes no file, one that is given its file, and one that asks first.
  const mailbox: GmailMessage[] = [];
  await live.firstSync(mailbox);
  await arm(live, 'by-email', RECEIVED, {});
  for (const id of ['by-file', 'after-a-yes']) await arm(live, id, RECEIVED, {}, { fills: 'sheet' });
  const notTaken = (id: string, file: string) => `${id} did not finish with a file. “${file}”: The run was stopped before it finished. The automation keeps running.`;
  const came = live.receive(mailbox, mailWithPdf('m1', Date.now() - 30_000, 'may.pdf'));
  await ownerStops('by-email', 'by-file');
  await came;
  expect(told()).toEqual([notTaken('by-file', 'may.pdf')]);
  await Promise.all([live.approveHeld('after-a-yes'), ownerStops('after-a-yes')]);
  await soon(() => expect(told().slice(1)).toEqual([notTaken('after-a-yes', 'may.pdf')]));

  // The server restarts as a run goes on from what the owner allowed: that run is kept for the next start, so nothing is said
  // of its file yet.
  const next = live.receive(mailbox, mailWithPdf('m2', Date.now() - 20_000, 'june.pdf'));
  const ask_id = await soon(async () => {
    const held = await live.heldRuns('after-a-yes');
    expect(held).toHaveLength(1);
    return held[0]!.ask_id!;
  });
  await running('by-email', 'by-file');
  const report = registry.reportProgress.bind(registry);
  registry.reportProgress = (run_id, kind) => {
    report(run_id, kind);
    if (live.work.listTasks().length === 2) { executeDeps.isDraining = () => true; registry.killAll(); }
  };
  await Promise.all([next, notificationBlock!.submitAnswer({ ask_id, option: 'approve', via: 'ui' })]);
  await soon(() => expect(registry.snapshot().entries).toEqual([]));
  await soon(async () => expect(await live.heldRuns('after-a-yes')).toEqual([expect.objectContaining({ ask_id })]));
  triggers.dispatcher.dispose();
  expect(told().slice(2)).toEqual([notTaken('by-file', 'june.pdf')]);

  for (const { trigger_id } of triggers.store.list()) expect(triggers.store.get(trigger_id)).toMatchObject({ enabled: true, last_error: null });
  // The history has both.
  expect(await fires(live, 'by-email')).toEqual(['failed', 'failed']);
}, [recipe('by-schedule'), recipe('by-timer', { auto_run: { interval_ms: 60_000 } }), recipe('by-email'), recipe('by-file'), recipe('after-a-yes', {}, asks)]), 90_000);
