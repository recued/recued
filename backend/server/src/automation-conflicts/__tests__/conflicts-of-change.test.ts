/** D-432 §6 — before a change goes: what it would newly put in the way of another automation, worked out on a copy, and the
 *  rpc that answers it. A change that adds nothing says nothing, however much stands there already. */
import type { AutomationConflictChange, RpcError } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { NEW_DISH_ID } from '../../ai-automation/record-starts-preview.js';
import { makeDishHandlers, type DishHandlerDeps } from '../../dish-handler.js';
import type { WsClient } from '../../ws-server.js';
import type { AutomationConflictsDeps } from '../conflicts.js';
import { DEAL, DEAL_CHANGED, FILE_ARRIVED, NEW_MAIL, aiOn, conflictsOf, step, taskOfFile, type Automation } from './owners-automations.js';

const setsDeal = (id: string, properties: Record<string, unknown>, more: Partial<Automation> = {}): Automation => ({
  id, on: [DEAL_CHANGED], steps: [step(`set_${id}`, 'acme.crm.deal.update', { deal_id: DEAL, properties })], ...more,
});
const makesTask = (id: string, more: Partial<Automation> = {}): Automation => ({
  id, on: [NEW_MAIL], steps: [step(`make_${id}`, 'core.work-entity.task.create', { title: '{{context.event.payload.record.subject}}' })], ...more,
});
/** Sets the stage of one deal its settings name, by the clock. */
const setsOne = (id: string, more: Partial<Automation> = {}): Automation => ({
  id, clock: true, variables: { deal: { type: 'string', default: '41' }, stage: { type: 'string', default: id } },
  steps: [step(`set_${id}`, 'acme.crm.deal.update', { deal_id: '{{config.deal}}', properties: { dealstage: '{{config.stage}}' } })], ...more,
});

/** Each automation the change puts in the way, with the names its lines hold. */
const gained = async (automations: readonly Automation[], method: AutomationConflictChange, request: unknown,
  { over = {}, installed = [] }: { over?: Partial<AutomationConflictsDeps>; installed?: readonly Automation[] } = {}) => {
  const { world, reader } = conflictsOf(automations, over, installed);
  const kept = structuredClone(world);
  const answer = await reader.ofChange(method, request);
  // It looks at a copy: nothing the server holds moves.
  expect(world).toEqual(kept);
  return answer.map(({ dish_id, name, conflicts }) => [dish_id ?? 'new', name, ...conflicts.map((each) => `${each.kind} ${each.others.map((other) => other.name).join('+')}`)]);
};

describe('what a change would newly put in the way', () => {
  const a = setsDeal('a', { dealstage: 'won' });
  const off = setsDeal('b', { dealstage: 'lost' }, { off: true });

  it('switching one on, by its switch or by its rule', async () => {
    const met = [['b', 'Auto b', 'same_field Auto a']];
    expect(await gained([a, off], 'dishes.update', { dish_id: 'b', enabled: true })).toEqual(met);
    const ruleOff = conflictsOf([a, setsDeal('b', { dealstage: 'lost' })]);
    (ruleOff.world.triggers[1] as { enabled: boolean }).enabled = false;
    expect((await ruleOff.reader.ofChange('triggers.update', { trigger_id: 't-b-0', enabled: true })).map(({ name }) => name)).toEqual(['Auto b']);
  });

  it('of several made at once: one switched on and given its first times meets another by both together', async () => {
    const byHand = setsOne('two', { clock: false, off: true }); const { reader } = conflictsOf([setsOne('one'), byHand], {}, [setsOne('three', { clock: false })]);
    const on = { method: 'dishes.update' as const, request: { dish_id: 'two', enabled: true } }; const times = { method: 'schedules.create' as const, request: { dish_id: 'two', enabled: true } };
    const met = async (...changes: Parameters<typeof reader.ofChanges>[0][number][]) => (await reader.ofChanges(changes)).map(({ dish_id, conflicts }) => [dish_id, ...conflicts.flatMap(({ others }) => others.map(({ name }) => name))]);
    expect(await met(on)).toEqual([]); expect(await met(times)).toEqual([]);
    expect(await met(on, times)).toEqual([['two', 'Auto one']]);
    // A recipe switched on for the first time: the times are of the automation that makes.
    expect(await met({ method: 'dishes.create', request: { recipe_id: 'r-three' } }, { method: 'schedules.create', request: { dish_id: NEW_DISH_ID } })).toEqual([[undefined, 'Auto one']]);
    // One that is refused leaves nothing to compare.
    expect(await met({ method: 'dishes.update', request: { dish_id: 'gone', enabled: true } }, on, times)).toEqual([]);
  });

  it('nothing for a rename, a switch-off, one that is gone, or a change that meets no one', async () => {
    const both = [a, setsDeal('b', { dealstage: 'lost' })];
    expect(await gained(both, 'dishes.update', { dish_id: 'b', name: 'Other' })).toEqual([]);
    expect(await gained(both, 'dishes.update', { dish_id: 'b', enabled: false })).toEqual([]);
    expect(await gained(both, 'dishes.update', { dish_id: 'gone', enabled: true })).toEqual([]);
    expect(await gained([a, setsDeal('b', { amount: 1 }, { off: true })], 'dishes.update', { dish_id: 'b', enabled: true })).toEqual([]);
  });

  it('nothing of what stands there already: a setting saved again, the switch pressed twice', async () => {
    const both = [setsOne('a'), setsOne('b')];
    expect(await gained(both, 'dishes.update', { dish_id: 'b', enabled: true })).toEqual([]);
    expect(await gained(both, 'dishes.update', { dish_id: 'b', config_overlay: { stage: 'later' } })).toEqual([]);
  });

  it('what one could do before, where it now surely does: both start on one event', async () => {
    const onNew = setsDeal('b', { dealstage: 'lost' }, { on: ['data.connection.api.acme.deal.**.created'] });
    expect(await gained([a, onNew], 'triggers.update', { trigger_id: 't-b-0', pattern: DEAL_CHANGED })).toEqual([['b', 'Auto b', 'same_field Auto a']]);
    expect(await gained([a, setsDeal('b', { dealstage: 'lost' })], 'triggers.update', { trigger_id: 't-b-0', pattern: 'data.connection.api.acme.deal.**.created' })).toEqual([]);
  });

  it('a setting that names the record another works on, and an account that is the other\'s', async () => {
    const apart = [setsOne('a'), setsOne('b', { settings: { deal: '42' } })];
    expect(await gained(apart, 'dishes.update', { dish_id: 'b', config_overlay: { deal: '41' } })).toEqual([['b', 'Auto b', 'same_field Auto a']]);
    const accounts = [setsOne('a', { dish: { connections: { 'acme-crm': 'eu' } } }), setsOne('b', { dish: { connections: { 'acme-crm': 'us' } } })];
    expect(await gained(accounts, 'dishes.update', { dish_id: 'b', connections: { 'acme-crm': 'eu' } })).toEqual([['b', 'Auto b', 'same_field Auto a']]);
    expect(await gained(accounts, 'dishes.update', { dish_id: 'b', connections: { 'acme-crm': 'asia' } })).toEqual([]);
  });

  it('a new automation, by its recipe\'s name, on the account chosen for it', async () => {
    const b = setsDeal('b', { dealstage: 'lost' });
    expect(await gained([a], 'dishes.create', { recipe_id: 'r-b' }, { installed: [b] })).toEqual([['new', 'Recipe b', 'same_field Auto a']]);
    expect(await gained([a], 'dishes.create', { recipe_id: 'r-b', enabled: false }, { installed: [b] })).toEqual([]);
    const onEu = setsDeal('a', { dealstage: 'won' }, { dish: { connections: { 'acme-crm': 'eu' } } });
    expect(await gained([onEu], 'dishes.create', { recipe_id: 'r-b', connections: { 'acme-crm': 'us' } }, { installed: [b] })).toEqual([]);
    expect(await gained([onEu], 'dishes.create', { recipe_id: 'r-b', connections: { 'acme-crm': 'eu' } }, { installed: [b] })).toHaveLength(1);
    // One that its own timer starts.
    expect(await gained([setsOne('a')], 'dishes.create', { recipe_id: 'r-b' }, { installed: [setsOne('b')] })).toEqual([['new', 'Recipe b', 'same_field Auto a']]);
  });

  it('a new rule, or a new schedule, for one that has none, and for a recipe with no automation yet', async () => {
    const idle = setsDeal('b', { dealstage: 'lost' }, { on: [] });
    expect(await gained([a, idle], 'triggers.create', { recipe_id: 'r-b', publisher_id: 'owner', pattern: DEAL_CHANGED, dish_id: 'b' })).toEqual([['b', 'Auto b', 'same_field Auto a']]);
    const waits = setsOne('b', { clock: false });
    expect(await gained([setsOne('a'), waits], 'schedules.create', { recipe_id: 'r-b', cron_expression: '0 9 * * *' })).toEqual([['b', 'Auto b', 'same_field Auto a']]);
    expect(await gained([setsOne('a'), waits], 'schedules.create', { recipe_id: 'r-b', dish_id: 'b', enabled: false })).toEqual([]);
    expect(await gained([setsOne('a')], 'schedules.create', { recipe_id: 'r-b' }, { installed: [setsOne('b')] })).toEqual([['new', 'Recipe b', 'same_field Auto a']]);
  });

  it('a new start that fills in the file that arrived, and none that leaves the file the owner picked (D-427 §3.5)', async () => {
    const both = [taskOfFile('a', { fills: 'file' }), taskOfFile('b', { on: [] })];
    const start = { recipe_id: 'r-b', publisher_id: 'owner', pattern: FILE_ARRIVED, dish_id: 'b' };
    expect(await gained(both, 'triggers.create', { ...start, fills: 'file' })).toEqual([['b', 'Auto b', 'made_twice Auto a']]);
    expect(await gained(both, 'triggers.create', start)).toEqual([]);
  });

  it('a rule with the one value it takes: two that never take one deal do not start together', async () => {
    const only = (dealstage: string) => ({ 'record.properties.dealstage': dealstage });
    const won = setsDeal('a', { amount: 1 }, { filter: only('won') });
    const idle = setsDeal('b', { amount: 5 }, { on: [] });
    const made = async (request: Record<string, unknown>, compiled: unknown = null) => {
      const { reader, world } = conflictsOf([won, idle], { simulation: { ...conflictsOf([won, idle]).simulation, shorthand: () => compiled as never } });
      expect(world.triggers).toHaveLength(1);
      return (await reader.ofChange('triggers.create', { recipe_id: 'r-b', publisher_id: 'owner', dish_id: 'b', ...request }))[0]?.conflicts[0]!.text;
    };
    const together = 'Both start at the same time', can = '“Auto a” can set the amount of the same deal too.';
    expect(await made({ pattern: DEAL_CHANGED, filter: only('won') })).toContain(together);
    expect(await made({ pattern: DEAL_CHANGED, filter: only('lost') })).toContain(can);
    expect(await made({ pattern: DEAL_CHANGED, filter: 'lost' })).toBeUndefined();
    expect(await made({ on: 'deal' }, { pattern: DEAL_CHANGED, filter: only('won') })).toContain(together);
    expect(await made({ on: 'deal' }, { pattern: DEAL_CHANGED, filter: only('lost') })).toContain(can);
    expect(await made({ on: 'deal', filter: only('won') }, { pattern: DEAL_CHANGED })).toBeUndefined();
  });

  it('a rule given another pattern: what narrowed the old one is gone, but not for a rule its recipe narrows', async () => {
    const only = (dealstage: string) => ({ 'record.properties.dealstage': dealstage });
    const pair = [setsDeal('a', { amount: 1 }, { filter: only('won') }), setsDeal('b', { amount: 5 }, { filter: only('lost') })];
    const again = { trigger_id: 't-b-0', pattern: DEAL_CHANGED };
    expect(await gained(pair, 'triggers.update', again)).toEqual([['b', 'Auto b', 'same_field Auto a']]);
    expect(await gained(pair, 'triggers.update', { trigger_id: 't-b-0', enabled: true })).toEqual([]);
    const { reader, world } = conflictsOf(pair);
    (world.triggers[1] as { origin: string }).origin = 'recipe';
    expect(await reader.ofChange('triggers.update', again)).toEqual([]);
  });

  it('a schedule for a recipe with no automation yet: its own rules stay off', async () => {
    const reader = conflictsOf([a], {}, [setsDeal('b', { dealstage: 'lost' })]).reader;
    const [byRule] = await reader.ofChange('dishes.create', { recipe_id: 'r-b' });
    expect(byRule!.conflicts[0]!.text).toContain('Both start at the same time');
    const [byClock] = await reader.ofChange('schedules.create', { recipe_id: 'r-b' });
    expect(byClock!.conflicts[0]!.text).toContain('can set the deal stage of the same deal too.');
  });

  it('a schedule or a timer switched on, or a schedule given to another automation', async () => {
    const world = () => {
      const made = conflictsOf([setsOne('a'), setsOne('b')]);
      (made.world.clocks as unknown as { enabled: boolean }[])[1]!.enabled = false;
      return made.reader;
    };
    const names = async (method: AutomationConflictChange, request: unknown) => (await world().ofChange(method, request)).map(({ name }) => name);
    expect(await names('schedules.update', { schedule_id: 'b', enabled: true })).toEqual(['Auto b']);
    expect(await names('schedules.update', { schedule_id: 'b', cron_expression: '0 1 * * *' })).toEqual([]);
    expect(await names('schedules.update', { schedule_id: 'gone', enabled: true })).toEqual([]);
    expect(await names('auto_run.update', { dish_id: 'b', enabled: true })).toEqual(['Auto b']);
    expect(await names('auto_run.update', { recipe_id: 'r-b', enabled: true })).toEqual(['Auto b']);
    expect(await names('auto_run.update', { dish_id: 'b', enabled: false })).toEqual([]);
    expect(await gained([setsOne('a')], 'auto_run.update', { recipe_id: 'r-b', enabled: true }, { installed: [setsOne('b')] })).toEqual([['new', 'Recipe b', 'same_field Auto a']]);
    // The schedule now starts one that nothing started.
    const spare: Automation = { ...setsOne('c', { clock: false }) };
    const other: Automation = { id: 'd', clock: true, steps: [step('look', 'acme.crm.deal.search', {})] };
    expect(await gained([setsOne('a'), spare, other], 'schedules.update', { schedule_id: 'd', dish_id: 'c' })).toEqual([['c', 'Auto c', 'same_field Auto a']]);
  });

  it('what a reviewed rehearsal would switch on: a rule, a schedule or a timer', async () => {
    const reviewed = (configuration: unknown): Partial<AutomationConflictsDeps> => ({ rehearsalReviewed: async (_target, review_id) => (review_id === 'r1' ? configuration as never : undefined) });
    const rule = { kind: 'trigger', enabled: true, pattern: DEAL_CHANGED, filter: null, fields: null, watch_interval_ms: null };
    const activate = (kind: string, id: string, review_id = 'r1') => ({ target: { kind, id }, expected_revision: 1, review_id, request_id: 'q' });
    const named = async (review_id: string) => {
      const made = conflictsOf([a, setsDeal('b', { dealstage: 'lost' })], reviewed(rule));
      (made.world.triggers[1] as { enabled: boolean }).enabled = false;
      return (await made.reader.ofChange('automation.rehearsal.activate', activate('trigger', 't-b-0', review_id))).map(({ name }) => name);
    };
    expect(await named('r1')).toEqual(['Auto b']);
    expect(await named('r2')).toEqual([]);
    const { world, reader } = conflictsOf([setsOne('a'), setsOne('b')], reviewed({ kind: 'schedule', enabled: true, cron_expression: '0 9 * * *', missed_policy: 'auto' }));
    (world.clocks as unknown as { enabled: boolean }[])[1]!.enabled = false;
    expect((await reader.ofChange('automation.rehearsal.activate', activate('schedule', 'b'))).map(({ name }) => name)).toEqual(['Auto b']);
    expect(await reader.ofChange('automation.rehearsal.activate', {})).toEqual([]);
  });

  it('an automation for Recued\'s AI: one line names every automation it would hold back', async () => {
    const ai = aiOn('ai', [NEW_MAIL], { off: true });
    const [answer] = await conflictsOf([makesTask('a'), makesTask('b', { on: ['data.mail.help.**.created'] }), makesTask('c'), ai]).reader.ofChange('dishes.update', { dish_id: 'ai', enabled: true });
    expect(answer!.conflicts.map(({ text }) => text)).toEqual([
      '“Auto a” and “Auto c” start on new emails too. One this automation takes does not start them.',
      '“Auto b” starts on new emails to help@example.com too. One this automation takes does not start it.',
    ]);
    expect(answer!.conflicts[0]!.others).toEqual([{ dish_id: 'a', name: 'Auto a' }, { dish_id: 'c', name: 'Auto c' }]);
    const many = [...'abcdef'].map((id) => makesTask(id));
    const [long] = await conflictsOf([...many, ai]).reader.ofChange('dishes.update', { dish_id: 'ai', enabled: true });
    expect(long!.conflicts[0]!.text).toMatch(/^“Auto a”, “Auto b”, “Auto c” and 3 more start on new emails too\./u);
    // Switched over with a model chosen, it takes the emails from here on.
    const { model_source_id, ...before } = ai.dish!.ai_automation!;
    const waiting = aiOn('ai', [NEW_MAIL], { dish: { ai_automation: before as never } });
    expect(await gained([makesTask('a'), waiting], 'dishes.update', { dish_id: 'ai', ai_automation: { ...before, model_source_id } })).toEqual([['ai', 'Auto ai', 'goes_first Auto a']]);
  });

  it('never names itself', async () => {
    const keeps: Automation = { id: 'a', off: true, on: [NEW_MAIL], steps: [step('keep', 'core.storage.shared.write', { key: 'data.shared.count.total', value: 1 })] };
    expect(await gained([keeps], 'dishes.update', { dish_id: 'a', enabled: true })).toEqual([]);
  });

  it('names those it meets alone, a copy of it among them', async () => {
    const three = [setsOne('a', { settings: { deal: '1' } }), setsOne('b', { off: true }), setsOne('c', { settings: { stage: 'x' }, copyOf: 'b' })];
    expect(await gained(three, 'dishes.update', { dish_id: 'b', enabled: true })).toEqual([['b', 'Auto b', 'same_field Auto c']]);
  });
});

describe('dishes.conflicts', () => {
  const both = [setsDeal('a', { dealstage: 'won' }), setsDeal('b', { dealstage: 'lost' }), setsDeal('c', { amount: 1 })];
  const call = async (args: unknown, deps: Partial<DishHandlerDeps> = { conflicts: conflictsOf(both).reader }) =>
    makeDishHandlers(deps as DishHandlerDeps)!.handlers['dishes.conflicts'](args as never, {} as WsClient);
  const refused = async (args: unknown, deps?: Partial<DishHandlerDeps>) => call(args, deps).then(() => 'answered', (error: RpcError) => error.code);

  it('answers one automation, or a change, with those that have a conflict alone', async () => {
    expect(await call({ dish_id: 'a' })).toMatchObject({ automations: [{ dish_id: 'a', name: 'Auto a', conflicts: [{ kind: 'same_field', step_id: 'set_a' }] }] });
    expect(await call({ dish_id: 'c' })).toEqual({ automations: [] });
    expect(await call({ change: { method: 'dishes.update', request: { dish_id: 'b', name: 'New' } } })).toEqual({ automations: [] });
  });
  it('refuses what it cannot answer', async () => {
    expect(await refused({ dish_id: 'gone' })).toBe('not_found');
    expect(await refused({})).toBe('bad_request');
    expect(await refused({ dish_id: 'a', change: { method: 'dishes.update', request: {} } })).toBe('bad_request');
    expect(await refused({ change: { method: 'dishes.delete', request: { dish_id: 'a' } } })).toBe('bad_request');
    expect(await refused({ dish_id: 'a' }, {})).toBe('not_configured');
  });
});
