/** D-444 — an email of the owner's kind starts an automation, and the start stands in the flow of the automation that
 *  wrote the email it answers.
 *
 *  Over the real stores and the real reconciler, as compose-listeners wires them. What a kind and its template read is
 *  D-315's; that such a trigger fires is `d-315-trigger-shorthand.test.ts`. */

import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';

import { triggerDispatchRejection, type Dish, type MailFactTypeSpec, type RecipeDefinition } from '@recued/contracts';

import { createDishAutomation } from '../dish-automation.js';
import { createDishContextStore } from '../dish-context-store.js';
import { createDish, deleteDish, mainDishFor, type DishHandlerDeps } from '../dish-handler.js';
import { createDishStore } from '../dish-store.js';
import { reconcileDeclarativeTriggers, type StoredRecipeRowLike } from '../triggers/declarative-reconciler.js';
import { handleTriggersCreate, handleTriggersList, handleTriggersUpdate, type TriggersRpcDeps } from '../triggers/handler.js';
import { createEventTriggersStore, type EventTriggersStore } from '../triggers/store.js';

const NOW = Date.UTC(2026, 11, 31, 9, 0, 0);
const KIND = {
  id: 'custom_gate_answer', name: 'Answer at the gate', description: 'Whether we may come in.',
  variables: [{ name: 'pass', kind: 'id', required: true }, { name: 'answer', kind: 'boolean', required: true }],
  states: [], notices: [], identity: [['pass']],
} as unknown as MailFactTypeSpec;
const YES = { on: 'mail_fact.custom_gate_answer', fields: ['answer'], where: { answer: true } };

let db: Database.Database;
let store: EventTriggersStore;
let dishes: DishHandlerDeps;
let deps: TriggersRpcDeps;
let recipes: StoredRecipeRowLike[];
let ask: Dish;
let open: Dish;

const make = (recipe_id: string): Dish => createDish(dishes, { recipe_id, publisher_id: 'local' }).dish;
const add = async (args: Record<string, unknown> = YES, to = open, from = ask) => (await handleTriggersCreate(deps, {
  recipe_id: to.recipe_id, publisher_id: to.publisher_id, dish_id: to.dish_id, after_dish_id: from.dish_id, ...args,
})).trigger;
const listed = async (id: string) => (await handleTriggersList(deps)).triggers.find((row) => row.trigger_id === id);
const follow = async (trigger_id: string, ids: string[]) =>
  (await handleTriggersUpdate(deps, { trigger_id, after_dish_ids: ids })).trigger;

beforeEach(() => {
  db = new Database(':memory:');
  store = createEventTriggersStore(db);
  dishes = { store: createDishStore(db), contextStore: createDishContextStore(db), now: () => NOW };
  recipes = [];
  deps = { store, dishStore: dishes.store, mainDish: (input) => mainDishFor(dishes, input), now: () => NOW, mailFactTypes: () => [KIND] };
  dishes.automation = createDishAutomation({
    triggers: {
      store,
      reconcile: () => reconcileDeclarativeTriggers({
        store, listStored: () => recipes, listDishes: () => dishes.store.list(), now: () => NOW,
      }).changed,
      rebuild: () => undefined,
    },
    log: () => undefined,
  });
  ask = make('ask');
  open = make('open');
});

describe('a start on a mail fact, added in the flow of another automation', () => {
  it('is kept with that automation, and read back the same from every call', async () => {
    const made = await add();
    expect(made).toMatchObject({
      dish_id: open.dish_id, enabled: true, pattern: 'data.mail_fact.custom_gate_answer.thing.*',
      filter: { 'record.answer': true }, fields: ['answer'], after_dish_ids: [ask.dish_id],
    });
    expect(await listed(made.trigger_id)).toEqual({ ...made, config_overlay: {} });
    expect(store.get(made.trigger_id)).toEqual(made);
    // A server that starts again finds it.
    expect(createEventTriggersStore(db).list()).toEqual([made]);
  });

  it('starts when the answer becomes yes, and not again for the next email about the same pass', async () => {
    const row = await add();
    const event = (changed_fields: string[], prev?: object) => ({
      platform: 'mail_fact', changed_fields, record: { pass: 'P-1', answer: true }, ...(prev && { prev }),
    });
    expect(triggerDispatchRejection(row, event(['pass', 'answer', 'last_email_at']))).toBeNull();
    expect(triggerDispatchRejection(row, event(['answer'], { pass: 'P-1', answer: false }))).toBeNull();
    expect(triggerDispatchRejection(row, event(['note'], { pass: 'P-1', answer: true }))).toMatchObject({ reason: 'changed_fields' });
  });

  it('leaves a link between two runs as it was: nothing is kept beside it', async () => {
    const link = await add({ pattern: `run.ask.${ask.dish_id}.completed` });
    expect(link).not.toHaveProperty('after_dish_ids');
    await expect(add({ pattern: 'data.mail.**' })).rejects.toThrow(/result/);
  });

  it('never starts one automation twice for one email', async () => {
    await add();
    const refused = (args: Record<string, unknown>) => expect(add(args)).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/twice/) });
    await refused(YES);
    // Every answer includes the yes; so does every kind of email.
    await refused({ on: YES.on });
    await refused({ on: YES.on, fields: ['answer'] });
    await refused({ on: 'mail_fact' });
    // One pass's yes is one of the yeses it starts on already.
    await refused({ ...YES, where: { answer: true, pass: 'P-1' } });
    expect(store.list()).toHaveLength(1);
    // The no, another value of it, another kind and another automation are other starts.
    await add({ ...YES, where: { answer: false } });
    await add({ ...YES, fields: ['pass'] });
    await add({ on: 'mail_fact.shipment', fields: ['state'], where: { state: 'delivered' } });
    await add(YES, make('note'));
    expect(store.list()).toHaveLength(5);
  });

  it('names a paused rule instead of adding a second one', async () => {
    const { trigger_id } = await add();
    await handleTriggersUpdate(deps, { trigger_id, enabled: false });
    await expect(add()).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/paused/) });
  });
});

describe('the flows it is drawn in', () => {
  it('can be several, are replaced as a whole, and change nothing an approval was given for', async () => {
    const other = make('ask-again');
    const { trigger_id } = await add();
    const revision = () => db.prepare('SELECT revision, content_hash FROM preapproval_resource_identity WHERE kind = ? AND key = ?')
      .get('next_trigger', trigger_id);
    const before = revision();
    expect(before).toBeDefined();
    expect((await follow(trigger_id, [ask.dish_id, other.dish_id, other.dish_id])).after_dish_ids).toEqual([ask.dish_id, other.dish_id]);
    expect((await listed(trigger_id))?.after_dish_ids).toEqual([ask.dish_id, other.dish_id]);
    expect(await follow(trigger_id, [])).not.toHaveProperty('after_dish_ids');
    expect(revision()).toEqual(before);
    // A change of the rule itself is one an approval has to follow.
    await handleTriggersUpdate(deps, { trigger_id, enabled: false });
    expect(revision()).not.toEqual(before);
  });

  it('are automations that exist, never its own, and only for an email', async () => {
    const { trigger_id } = await add();
    await expect(follow(trigger_id, [open.dish_id])).rejects.toThrow(/follow itself/);
    await expect(add(YES, open, open)).rejects.toThrow(/follow itself/);
    await expect(follow(trigger_id, ['dsh_nobody'])).rejects.toMatchObject({ code: 'not_found' });
    await expect(follow('evt_nobody', [ask.dish_id])).rejects.toMatchObject({ code: 'not_found' });
    const mail = (await handleTriggersCreate(deps, { recipe_id: 'open', publisher_id: 'local', dish_id: open.dish_id, pattern: 'data.mail.**' })).trigger;
    await expect(follow(mail.trigger_id, [ask.dish_id])).rejects.toThrow(/mail fact/);
    expect((await listed(trigger_id))?.after_dish_ids).toEqual([ask.dish_id]);
  });

  it('do not show a rule that was pointed at something else than an email', async () => {
    const { trigger_id } = await add();
    const { trigger } = await handleTriggersUpdate(deps, { trigger_id, pattern: 'data.mail.**' });
    expect(trigger).not.toHaveProperty('after_dish_ids');
    expect(await listed(trigger_id)).not.toHaveProperty('after_dish_ids');
  });

  it('go with a deleted automation: its own rule too, another’s start stays on', async () => {
    const other = make('ask-again');
    const { trigger_id } = await add();
    await follow(trigger_id, [ask.dish_id, other.dish_id]);
    deleteDish(dishes, ask.dish_id);
    expect(await listed(trigger_id)).toMatchObject({ enabled: true, after_dish_ids: [other.dish_id] });
    deleteDish(dishes, open.dish_id);
    expect(store.list()).toEqual([]);
    expect(db.prepare('SELECT * FROM event_trigger_follows').all()).toEqual([]);
  });

  it('stay when an update of the recipe re-makes its own rule', async () => {
    const declare = (fields: string[]): StoredRecipeRowLike[] => [{ recipe_id: 'open', publisher_id: 'local', recipe_json: JSON.stringify({
      recipe_id: 'open', version: 1, event_triggers: [{ on: 'mail_fact.shipment', fields }],
    } as Partial<RecipeDefinition>) }];
    recipes = declare(['state']);
    dishes.automation!.settingsChanged(open);
    const [own] = store.list();
    await follow(own!.trigger_id, [ask.dish_id]);
    recipes = declare(['state', 'tracking_number']);
    dishes.automation!.settingsChanged(open);
    const [next] = store.list();
    expect(next).toMatchObject({ fields: ['state', 'tracking_number'], after_dish_ids: [ask.dish_id] });
    expect(next!.trigger_id).not.toBe(own!.trigger_id);
  });
});
