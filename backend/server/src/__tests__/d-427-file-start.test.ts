/** D-427 §3.5 — a start on a file's arrival that fills in the recipe's file setting: made, kept, checked and refused, with
 *  the real store, handler, dish automation and check for empty settings. That the run gets the file is in
 *  `wire-event-triggers.test.ts`; that its words ask, in contracts' `file-start.test.ts`. And what the dispatcher does
 *  with a file nobody handed over, with many at once, and with those that come while it is stopped. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcError, type RecipeDefinition } from '@recued/contracts';
import { createWarehouseEventBus, matchesPattern } from '@recued/warehouse-events';

import { createDishAutomation } from '../dish-automation.js';
import { createDish, mainDishFor, updateDish, type DishHandlerDeps } from '../dish-handler.js';
import { createDishGroupStore } from '../dish-group-store.js';
import { createDishStore } from '../dish-store.js';
import { createPreapprovalRecipeSources } from '../preapproval-recipe-sources.js';
import { createSchedule, type ScheduleHandlerDeps } from '../schedule-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import { createEventTriggerDispatcher } from '../triggers/dispatcher.js';
import { handleTriggersCreate, handleTriggersUpdate } from '../triggers/handler.js';
import { TRIGGER_QUEUE_MAX_KEYS } from '../triggers/queue.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { createUnattendedSettingsGate } from '../unattended-settings-gate.js';

const IMPORT = {
  recipe_id: 'import-sheet', version: 1, ttl: 0,
  metadata: { name: 'Import a sheet', description: 'test', author: 'test', supported_platforms: [] },
  variables: { sheet: { label: 'Sheet', type: 'file_ref' }, account: { label: 'Account', type: 'string' } },
  prefetch_steps: [], steps: [{ id: 'line', transform: 'template', template: '{{config.sheet}} {{config.account}}' }],
  output: { render: [] },
} as unknown as RecipeDefinition;
const ARRIVES = 'data.file.bank.file.created';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

const world = (recipe: RecipeDefinition = IMPORT) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const dishStore = createDishStore(db);
  const scheduleStore = createScheduleStore(db);
  const store = createEventTriggersStore(db);
  const automation = createDishAutomation({
    triggers: { store, reconcile: () => false, rebuild: () => undefined },
    schedules: { list: () => scheduleStore.list(), setEnabled: () => undefined, remove: () => undefined },
  } as unknown as Parameters<typeof createDishAutomation>[0]);
  const gate = createUnattendedSettingsGate({
    recipeOf: () => recipe, dishOf: (id) => dishStore.get(id), mainDishOf: (id) => dishStore.getDefault(id),
    ownRowsOf: (id) => automation.ownRows!(id), filledBy: (id) => automation.filledBy!(id),
  });
  const dishes: DishHandlerDeps = { store: dishStore, unattendedSettings: gate };
  const mainDish = (input: Parameters<typeof mainDishFor>[1]) => mainDishFor(dishes, input);
  const triggers = { store, dishStore, mainDish, unattendedSettings: gate };
  const schedules: ScheduleHandlerDeps = { store: scheduleStore, dishStore, instanceId: 'i-1', mainDish, unattendedSettings: gate };
  const start = (more: Record<string, unknown> = {}) =>
    handleTriggersCreate(triggers, { recipe_id: IMPORT.recipe_id, publisher_id: 'p', pattern: ARRIVES, fills: 'sheet', ...more });
  return { db, dishStore, store, dishes, triggers, schedules, start,
    dish: (config_overlay: Record<string, unknown>) => createDish(dishes, { recipe_id: IMPORT.recipe_id, config_overlay }).dish };
};
const refusedFor = (...missing: string[]) => expect.objectContaining({ code: 'dish_settings_missing', details: expect.objectContaining({ missing }) });

describe('a start that fills in the recipe’s file', () => {
  it('needs no file saved, only the other settings, and keeps the name through a restart and a pause', async () => {
    const w = world();
    await expect(w.start()).rejects.toEqual(refusedFor('account'));
    const dish = w.dish({ account: 'savings' });
    // A start that brings no file still needs one.
    await expect(w.start({ fills: undefined })).rejects.toEqual(refusedFor('sheet'));
    const { trigger } = await w.start();
    expect(trigger).toMatchObject({ pattern: ARRIVES, dish_id: dish.dish_id, fills: 'sheet', enabled: true });
    expect(createEventTriggersStore(w.db).get(trigger.trigger_id)).toEqual(trigger);
    await handleTriggersUpdate(w.triggers, { trigger_id: trigger.trigger_id, enabled: false });
    expect((await handleTriggersUpdate(w.triggers, { trigger_id: trigger.trigger_id, enabled: true })).trigger.fills).toBe('sheet');
    // A server from before such starts, reading the same row, hears no file arrive for it: it would run the recipe with
    // whatever file its settings name.
    const { pattern } = w.db.prepare('SELECT pattern FROM event_triggers').get() as { pattern: string };
    expect(matchesPattern(pattern, ARRIVES)).toBe(false);
  });

  it('is refused on anything but a file’s arrival, and for a setting that holds no file', async () => {
    const w = world();
    w.dish({ account: 'savings' });
    for (const pattern of ['data.mail.work.message.created', 'data.file.bank.file.updated', 'data.file.**']) {
      await expect(w.start({ pattern }), pattern).rejects.toMatchObject({ code: 'bad_request' });
    }
    await expect(w.start({ fills: 'account' })).rejects.toThrow('"Import a sheet" has no file setting "account"');
    const { trigger } = await w.start();
    await expect(handleTriggersUpdate(w.triggers, { trigger_id: trigger.trigger_id, pattern: 'data.mail.work.message.created' }))
      .rejects.toMatchObject({ code: 'bad_request' });
    expect((await handleTriggersUpdate(w.triggers, { trigger_id: trigger.trigger_id, pattern: 'data.file.post.file.created' })).trigger)
      .toMatchObject({ pattern: 'data.file.post.file.created', fills: 'sheet' });
  });

  it('goes by an example of a file’s name', async () => {
    const w = world();
    w.dish({ account: 'savings' });
    const filter = { 'record.origin': 'mail_attachment', 'record.name_shape': 'Statement 2026-12.CSV' };
    expect((await w.start({ filter })).trigger.filter).toEqual({ 'record.origin': 'mail_attachment', 'record.name_shape': 'statement #-#.csv' });
  });

  it('lets the automation be saved with the file empty until something else starts it', async () => {
    const w = world();
    const { dish_id } = w.dish({ account: 'savings' });
    await w.start({ dish_id });
    const save = (config_overlay: Record<string, unknown>) => updateDish(w.dishes, dish_id, { config_overlay });
    expect(save({ account: 'current' }).dish.config_overlay).toEqual({ account: 'current' });
    expect(() => save({})).toThrow(refusedFor('account'));
    // A schedule brings no file: it needs one saved, and then the settings do.
    const daily = { recipe_id: IMPORT.recipe_id, cron_expression: '0 9 * * *', dish_id };
    expect(() => createSchedule(w.schedules, daily)).toThrow(refusedFor('sheet'));
    expect(() => w.triggers.unattendedSettings.assertDish(w.dishStore.get(dish_id)!, true)).toThrow(refusedFor('sheet'));
    save({ account: 'current', sheet: 'file:1' });
    createSchedule(w.schedules, daily);
    expect(() => save({ account: 'current' })).toThrow(refusedFor('sheet'));
  });

  it('asks for the file again beside a start that brings none, and for a recipe with a timer of its own', async () => {
    const w = world();
    const { dish_id } = w.dish({ account: 'savings', sheet: 'file:1' });
    await w.start();
    await w.start({ fills: undefined, pattern: 'data.mail.work.message.created' });
    expect(() => updateDish(w.dishes, dish_id, { config_overlay: { account: 'savings' } })).toThrow(refusedFor('sheet'));
    const timed = world({ ...IMPORT, auto_run: { interval_ms: 60_000 } } as unknown as RecipeDefinition);
    const own = timed.dish({ account: 'savings', sheet: 'file:1' });
    await timed.start();
    expect(() => updateDish(timed.dishes, own.dish_id, { config_overlay: { account: 'savings' } })).toThrow(refusedFor('sheet'));
  });

  it('asks for what the recipe’s form asks for, though the recipe declares it empty', async () => {
    const w = world({ ...IMPORT, variables: { ...IMPORT.variables, account: { label: 'Account', type: 'string', default: '' } } } as unknown as RecipeDefinition);
    await expect(w.start()).rejects.toEqual(refusedFor('account'));
    const { dish_id } = w.dish({ account: 'savings' });
    await w.start({ dish_id });
    expect(() => updateDish(w.dishes, dish_id, { config_overlay: { account: '' } })).toThrow(refusedFor('account'));
    // Beside a schedule too, whose own runs would do without it.
    updateDish(w.dishes, dish_id, { config_overlay: { account: 'savings', sheet: 'file:1' } });
    createSchedule(w.schedules, { recipe_id: IMPORT.recipe_id, cron_expression: '0 9 * * *', dish_id });
    expect(() => updateDish(w.dishes, dish_id, { config_overlay: { account: '', sheet: 'file:1' } })).toThrow(refusedFor('account'));
  });

  it('is not reviewed ahead of its next run, whose file is not known yet', async () => {
    const w = world();
    const { dish_id, publisher_id } = w.dish({ account: 'savings' });
    const { trigger } = await w.start();
    const bare = w.store.create({ trigger_id: 't-bare', recipe_id: IMPORT.recipe_id, publisher_id, pattern: ARRIVES, enabled: true, dish_id, created_at: 1 });
    const sources = (key: string) => createPreapprovalRecipeSources({
      db: w.db, dishes: w.dishStore, groups: createDishGroupStore(w.db), triggers: w.store,
      recipes: { get: () => IMPORT, getStored: () => ({ publisher_id, recipe_json: JSON.stringify(IMPORT) }) },
    } as unknown as Parameters<typeof createPreapprovalRecipeSources>[0], { recipe_id: IMPORT.recipe_id, publisher_id,
      target: { kind: 'next_trigger', key } } as unknown as Parameters<typeof createPreapprovalRecipeSources>[1])(IMPORT.recipe_id, publisher_id);
    expect(sources(trigger.trigger_id)).toBeNull();
    expect(sources(bare.trigger_id)).not.toBeNull();
  });
});

describe('what a start that fills in the recipe’s file does with one', () => {
  type Deps = Parameters<typeof createEventTriggerDispatcher>[0];
  type Run = Deps['runtime']['runRecipe'];
  /** A start that fills in the file, `t-1`, and an ordinary one on the same arrivals, `t-plain`. */
  const running = (more: Partial<Deps> = {}) => {
    const db = new Database(':memory:');
    dbs.push(db);
    const store = createEventTriggersStore(db);
    const row = { recipe_id: 'import-sheet', publisher_id: 'p', pattern: 'data.file.*.file.created', enabled: true, created_at: 1 };
    store.create({ ...row, trigger_id: 't-1', fills: 'sheet' });
    store.create({ ...row, trigger_id: 't-plain' });
    const bus = createWarehouseEventBus();
    const ran: Record<string, string[]> = { 't-1': [], 't-plain': [] };
    const server: { refusal?: Error } = {};
    const runRecipe: Run = async ({ trigger_id, context }) => {
      if (server.refusal) throw server.refusal;
      ran[trigger_id]!.push((context.event as { payload: { record: { filename: string } } }).payload.record.filename);
    };
    const dispatcher = createEventTriggerDispatcher({ bus, store, runtime: { runRecipe }, ...more });
    dispatcher.rebuild();
    return { store, ran, server, dispatcher, arrives: (filename: string, slug = 'bank') => {
      bus.emit({ platform: 'file', slug, entity_type: 'file', event_kind: 'created', record_id: `file:${filename}`, at: 1, record: { filename } });
    } };
  };

  it('is not started by a file a program made for itself; any other start still is', async () => {
    const w = running();
    for (const name of ['~$january.xlsx', '.DS_Store', 'january.csv.crdownload', 'january.csv']) w.arrives(name);
    await w.dispatcher.drained();
    expect(w.ran['t-1']).toEqual(['january.csv']);
    expect(w.ran['t-plain']).toHaveLength(4);
  });

  it('keeps those a stopping server refused, and those that come while it is stopped; an ordinary start lets them go', async () => {
    const reading = new Set(['new-folder']);
    const isComplete = (_platform: string, slug: string) => !reading.has(slug);
    const w = running({ backfillState: { isComplete } as Deps['backfillState'] });
    w.server.refusal = new RpcError('draining', 'The server is restarting; try again in a moment.', 503);
    w.arrives('january.csv');
    await w.dispatcher.drained();
    w.dispatcher.dispose();
    w.arrives('february.csv');
    // One a folder's first read meets lay there before, and starts nothing on a running server either.
    w.arrives('old.csv', 'new-folder');
    await w.dispatcher.drained();
    delete w.server.refusal;
    reading.clear();
    w.dispatcher.rebuild();
    await vi.waitFor(() => expect(w.ran['t-1']).toEqual(['january.csv', 'february.csv']));
    await w.dispatcher.drained();
    expect(w.ran['t-plain']).toEqual([]);
    expect(w.store.listParkedTriggerEvents!(0, 10)).toEqual([]);
  });

  it('waits for a locked vault to open', async () => {
    let open = false;
    const w = running({ isVaultUnlocked: () => open, vaultPollMs: 5 });
    w.arrives('january.csv');
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(w.ran['t-1']).toEqual([]);
    open = true;
    await vi.waitFor(() => expect(w.ran['t-1']).toEqual(['january.csv']));
    expect(w.ran['t-plain']).toEqual([]);
  });

  it('takes every one of a folder full of them, and leaves room for what else happens', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const w = running();
    w.store.remove('t-plain');
    w.store.create({ trigger_id: 't-plain', recipe_id: 'r', publisher_id: 'p', pattern: 'data.mail.work.message.created', enabled: true, created_at: 1 });
    w.dispatcher.rebuild();
    const names = Array.from({ length: TRIGGER_QUEUE_MAX_KEYS + 100 }, (_, i) => `${i}.csv`);
    for (const name of names) w.arrives(name);
    expect(w.dispatcher.activeQueueKeys()).toBe(TRIGGER_QUEUE_MAX_KEYS / 2);
    await vi.waitFor(() => expect(w.ran['t-1']!.length).toBeGreaterThanOrEqual(names.length), { timeout: 20_000 });
    await w.dispatcher.drained();
    expect(w.ran['t-1']!.sort()).toEqual(names.sort());
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  }, 30_000);
});
