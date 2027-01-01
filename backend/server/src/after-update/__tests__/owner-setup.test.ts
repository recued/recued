/** D-446 — what a point can ask about an owner, read from the real stores. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import type { RecipeDefinition } from '@recued/contracts';

import { createCircuitBreakerStore } from '../../auto-run-scheduler.js';
import { createDishStore } from '../../dish-store.js';
import { createRecipeStore } from '../../recipe-store.js';
import { createScheduleStore } from '../../schedule-store.js';
import { createConnectionStore } from '../../storage/connection-store.js';
import { createContractStore } from '../../storage/contract-store.js';
import { createMailFactStore } from '../../storage/mail-fact-store.js';
import { createEventTriggersStore } from '../../triggers/store.js';
import { readOwnerSetup, type OwnerSetupSources } from '../owner-setup.js';

const recipe = (recipe_id: string, name?: string): RecipeDefinition =>
  ({ recipe_id, version: 1, ...(name === undefined ? {} : { metadata: { name } }), steps: [], output: { type: 'text', value: 'x' } }) as never;

const world = (over: Partial<OwnerSetupSources> = {}) => {
  const db = new Database(':memory:');
  const recipeStore = createRecipeStore('/nowhere', db), dishStore = createDishStore(db), connectionStore = createConnectionStore(db);
  const contractStore = createContractStore(db), mailFactStore = createMailFactStore(db);
  const goals: { goal_id: string; state: string }[] = [];
  const setup = () => readOwnerSetup({ db, recipeStore, dishStore, connectionStore, contractStore, mailFactStore, sellerStore: undefined,
    goalStore: { states: () => goals, get: (goal_id: string) => ({ goal_id, words: `Goal ${goal_id}` }) } as never,
    llmConfig: () => undefined, ...over });
  const dish = (dish_id: string, recipe_id: string, name: string, config_overlay = {}): void => dishStore.set({
    dish_id, recipe_id, publisher_id: 'owner', name, is_default: false, config_overlay, enabled: true, created_at: 1 });
  return { db, recipeStore, dishStore, connectionStore, contractStore, mailFactStore, goals, setup, dish };
};

describe('what an owner has set up', () => {
  it('is nothing on a new server', () => {
    const owner = world().setup();
    expect([owner.recipes(), [...owner.packs()], owner.connections(), owner.goals(), owner.stoppedAutomations(), owner.wordTemplates(),
      owner.models(), owner.chatModels()]).toEqual([[], [], [], [], [], [], [], []]);
    expect([owner.hasMailFacts('bill'), owner.hasCustomers(), owner.hasStoppedActions()]).toEqual([false, false, false]);
  });

  it('has each recipe with its name, whose it is, what starts it and what was saved for it', () => {
    const { db, recipeStore, setup, dish } = world();
    recipeStore.save(recipe('my-list', ' My list '), 'owner', 'inline');
    recipeStore.save(recipe('from-a-pack'), 'recued-core', 'pair-sync');
    dish('d1', 'my-list', 'Morning', { place: 'Oslo' });
    const starts = createEventTriggersStore(db);
    const create = (pattern: string, enabled: boolean) => starts.create({ recipe_id: 'my-list', publisher_id: 'owner', pattern, enabled, origin: 'user', created_at: 1 } as never);
    create('data.contact.**.created', true);
    create('data.contact.**.updated', false);
    const [theirs, packs] = setup().recipes().slice().sort((a, b) => b.id.localeCompare(a.id));
    expect(theirs).toMatchObject({ id: 'my-list', name: 'My list', own: true, starts_on: ['data.contact.**.created'], saved: [{ place: 'Oslo' }] });
    expect(packs).toMatchObject({ id: 'from-a-pack', name: 'from-a-pack', own: false, starts_on: [], saved: [] });
    expect(theirs!.json).toContain('"my-list"');
  });

  it('has the accounts Recued calls, by name, service and host, and nothing of their keys', () => {
    const { connectionStore, setup } = world();
    const add = (kind: string, name: string, display_name: string, config: object) => connectionStore.upsert({ kind, name, display_name,
      config_json: JSON.stringify(config), auth_ciphertext: 'sealed-key', enrolled_at: 1, updated_at: 1 } as never);
    add('api', 'help', 'Help desk', { vendor: 'zendesk', base_url: 'https://Acme.zendesk.com/api' });
    add('api', 'bare', ' ', { base_url: 'not an address' });
    add('notification', 'chat', 'Team chat', { vendor: 'slack' });
    const found = setup().connections();
    expect(found).toHaveLength(2);
    expect(found).toEqual(expect.arrayContaining([
      { name: 'Help desk', service: 'zendesk', host: 'acme.zendesk.com' }, { name: 'bare', service: '', host: '' }]));
  });

  it('has the installed packs under both names of one', () => {
    const { contractStore, setup } = world();
    const row = { publisher: 'recued-core', installed_at: 1 };
    contractStore.put('installed_pack', ['lamps'], { ...row, pack_slug: 'lamps', version: '2' });
    contractStore.put('installed_pack', ['records-1'], { ...row, pack_slug: 'records-1', version: '1', authored_pack_slug: 'my-book' });
    expect([...setup().packs()].sort()).toEqual(['lamps', 'my-book', 'records-1']);
  });

  it('has the automations that Recued switched off after a failure, by the name of the dish or the recipe', () => {
    const { db, recipeStore, setup, dish } = world();
    recipeStore.save(recipe('digest', 'Digest'), 'owner', 'inline');
    dish('d1', 'digest', 'Morning digest');
    const schedules = createScheduleStore(db), breakers = createCircuitBreakerStore(db);
    const schedule = (schedule_id: string, enabled: boolean, last_status: string | null, dish_id?: string) => schedules.set({
      schedule_id, recipe_id: 'digest', publisher_id: 'owner', cron_expression: '0 8 * * *', enabled, created_at: 1, last_run_at: 2, next_run_at: null,
      last_status, last_error: null, ...(dish_id === undefined ? {} : { dish_id }) } as never);
    schedule('failed', false, 'error', 'd1');
    schedule('failed-without-a-dish', false, 'error');
    schedule('paused-by-the-owner', false, 'success', 'd1');
    schedule('still-on', true, 'error', 'd1');
    breakers.set({ dish_id: 'd2', recipe_id: 'gone', consecutive_failures: 3, auto_disabled: true });
    breakers.set({ dish_id: 'd1', recipe_id: 'digest', consecutive_failures: 1, auto_disabled: false });
    const starts = createEventTriggersStore(db);
    const startsOnMail = (name: string, now: { readonly enabled: boolean; readonly last_error?: string }) => {
      dish(`d-${name}`, 'digest', name);
      starts.create({ trigger_id: `t-${name}`, recipe_id: 'digest', publisher_id: 'owner', pattern: 'data.mail.**.created', enabled: true, origin: 'user',
        created_at: 1, dish_id: `d-${name}` } as never);
      starts.update(`t-${name}`, now);
    };
    startsOnMail('New mail', { enabled: false, last_error: 'Limit reached' });
    startsOnMail('Mail that the owner paused', { enabled: false });
    startsOnMail('Mail that failed once', { enabled: true, last_error: 'Not now' });
    expect([...setup().stoppedAutomations()].sort()).toEqual(['Digest', 'Morning digest', 'New mail', 'gone']);
  });

  it('has the goals that have not ended, the templates that read words, and the models in use', () => {
    const { goals, mailFactStore, setup } = world({ llmConfig: () => ({ slot_1: { provider: 'openai', model: 'gpt-4o', api_key: 'k' },
      slot_2: { provider: 'openai', model: '', api_key: 'k' }, free_pool: [{ id: 'f', type: 'api', provider: 'openai-compatible', model: 'llama', api_key: '' }],
      transcription_slot: { provider: 'openai', model: 'whisper-1', api_key: 'k' } }) as never });
    goals.push({ goal_id: 'one', state: 'running' }, { goal_id: 'two', state: 'ended' });
    const template = (name: string, find: object) => mailFactStore.createTemplate({ origin: { kind: 'owner' }, active: true, definition: { name, type: 'bill',
      entrance: { from: ['a@b.example'] }, rules: [{ target: { variable: 'state' }, source: 'body', find }], html: false, ai: 'off' } } as never);
    template('Words', { kind: 'keyword_map', cases: [{ contains: 'Approved', value: 'yes' }] });
    template('Label', { kind: 'after_label', label: 'Total' });
    const owner = setup();
    expect([owner.goals().map(({ goal_id }) => goal_id), owner.wordTemplates(), owner.models().map(({ model }) => model), owner.chatModels().map(({ model }) => model)])
      .toEqual([['one'], ['Words'], ['gpt-4o', 'llama', 'whisper-1'], ['gpt-4o', 'llama']]);
  });

  it('knows whether an action was ever stopped', () => {
    const { db, setup } = world();
    db.exec(`CREATE TABLE commits (key TEXT, data TEXT);
      INSERT INTO commits VALUES ('a', '{"status":"succeeded"}')`);
    expect(setup().hasStoppedActions()).toBe(false);
    db.exec(`INSERT INTO commits VALUES ('b', '{"status":"cancelled"}')`);
    expect(setup().hasStoppedActions()).toBe(true);
  });
});
