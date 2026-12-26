/** D-419 slice 4 (§5.12) — what a goal is told of its owner's automations when it looks for one, by the names it then
 *  suggests them by. */
import type { InstallOffer } from '@recued/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

import { createGoalAutomations } from '../goal-automations.js';
import { ownedAutomations } from './owned-automations.js';

const TZ = 'Europe/Madrid';
let db: Database.Database | undefined;
afterEach(() => { db?.close(); db = undefined; });

interface Told { readonly name: string; readonly on?: boolean; readonly runs?: string; readonly settings?: readonly { readonly key: string; readonly now: string }[]; readonly [key: string]: unknown }
const owned = () => {
  db = new Database(':memory:'); const mine = ownedAutomations(() => db!, () => 0); const automations = createGoalAutomations({ ...mine.reads, facts: mine.facts, timeZone: () => TZ });
  const ask = async (about = '', goal: { readonly dishes?: readonly string[]; readonly packs?: readonly string[] } = {}, serves: (key: string) => readonly string[] = () => []) =>
    await automations.told({ automations: (goal.dishes ?? []).map((dish_id) => ({ ref: { kind: 'dish', dish_id }, counts: { kind: 'all' }, since: 0 })),
      ...(goal.packs !== undefined ? { work: { uses: { kinds: [], packs: goal.packs }, quota: { turns: 10, past: 'ask' } } } : {}) } as never, about, serves) as unknown as Record<
      'in_this_goal' | 'the_users_others' | 'could_be_switched_on' | 'packs_they_could_add', readonly Told[]> & Record<string, unknown>;
  return { ...mine, automations, ask };
};
const names = (told: readonly Told[] | undefined): string[] => (told ?? []).map((one) => one.name);
const EMAIL = [{ label: 'send an email', asks: true }];

describe('what a goal is told of the owner\'s automations', () => {
  it('its own with all they run with, the owner\'s others in a line each, and the ready-made ones of the packs it uses', async () => {
    const w = owned(); w.has('remind', 'Remind late payers', { variables: { days: { type: 'number', label: 'Days', default: 7 }, api_key: '' } }, [...EMAIL, { label: 'mark it as reminded', asks: false }], 'invoice-book');
    w.has('thank', 'Thank who paid', { auto_run: { interval_ms: 3_600_000 } }, EMAIL, 'invoice-book'); w.has('greet', 'Greet a new client', { event_triggers: [{ on: 'data.contact.created' }] }, EMAIL, 'crm-pack'); w.has('water', 'Water the plants', {}, EMAIL);
    w.owns('dsh_remind', 'remind', {}, '0 9 * * 1'); w.owns('dsh_water', 'water'); w.asksEvery('ps_1', 'Weekly owed', '0 9 * * 1');
    const told = await w.ask('', { dishes: ['dsh_remind'] }, (key) => (key === 'dish:dsh_remind' ? ['Nobody waits'] : []));
    expect(told.in_this_goal).toEqual([{ name: 'Remind late payers', on: true, does: 'It does remind late payers.', runs: 'Runs on Mondays at 9:00 AM.', settings: [{ key: 'days', label: 'Days', now: '7', takes: 'a number' }],
      only_the_user_sets: ['Api key'], asks_first: ['send an email'], without_asking: ['mark it as reminded'], also_serves_their_goals: ['Nobody waits'] }]);
    expect(told.the_users_others).toEqual([{ name: 'Water the plants', on: true, does: 'It does water the plants.', runs: 'Only when the user runs it.' },
      { name: 'Weekly owed', on: true, does: 'Asks Recued\'s AI: “Weekly owed, please.”', runs: 'Runs on Mondays at 9:00 AM.' }]);
    // The pack its own automation comes with; one its owner lets it use counts as well.
    expect(names(told.could_be_switched_on)).toEqual(['Thank who paid']); expect(told).not.toHaveProperty('packs_they_could_add');
    expect(names((await w.ask('', { packs: ['recued-core.crm-pack'] })).could_be_switched_on)).toEqual(['Greet a new client']);
  });

  it('by what it looks for: those that fit with their settings, and the packs the owner could add', async () => {
    const w = owned(); w.has('remind', 'Remind late payers', { variables: { days: 7 } }, EMAIL); w.has('chase', 'Chase invoices again', { variables: { days: 3 } }, EMAIL); w.has('water', 'Water the plants', {}, EMAIL);
    w.owns('dsh_remind', 'remind', {}, '0 9 * * 1'); w.owns('dsh_water', 'water');
    w.state.offers = [{ kind: 'pack', slug: 'kit-hire', name: 'Kit Hire', recipes: ['Remind who has kit'] }, { kind: 'recipe', slug: 'x', name: 'Not a pack', recipes: [] }] as unknown as InstallOffer[];
    const told = await w.ask('chase late payers');
    expect(told.the_users_others.map((one) => [one.name, one.settings?.length])).toEqual([['Remind late payers', 1], ['Water the plants', undefined]]);
    expect(told.could_be_switched_on.map((one) => [one.name, one.settings?.[0]?.now])).toEqual([['Chase invoices again', '3']]); expect(told.packs_they_could_add).toEqual([{ name: 'Kit Hire', has: ['Remind who has kit'] }]);
    w.state.offers = []; expect((await w.ask('repair boiler')).nothing_fits).toBe('None of the others does this, and no pack they could add does. Try other words once, or go on without one.');
    // Nobody looked at the marketplace: nothing is said of it.
    w.state.offers = undefined; expect((await w.ask('repair boiler')).nothing_fits).toBe('None of the others does this. Try other words once, or go on without one.');
  });

  it('⛔ not a recipe that starts from the page in front of its owner or that another program calls, nor one that only reads', async () => {
    const w = owned(); w.has('page', 'Chase from a page', { trigger: ['app.example.com/*'] }, EMAIL); w.has('hook', 'Chase from a hook', { webhook_triggers: [{ path: 'x' }] }, EMAIL); w.has('list', 'Chase list', {}, []);
    w.has('alone', 'Chase on its own', { auto_run: { interval_ms: 3_600_000 } }, []); w.has('used', 'Chase in use', {}, EMAIL); w.owns('dsh_used', 'used');
    expect(names((await w.ask('chase')).could_be_switched_on)).toEqual(['Chase on its own']);
    for (const name of ['Chase from a page', 'Chase from a hook']) expect(await w.automations.find(name)).toHaveProperty('near');
    // One that is in use is the owner's own, and one that only reads may still be named.
    expect(await w.automations.find('chase in use')).toMatchObject({ found: { kind: 'dish' } }); expect(await w.automations.find('“Chase list”')).toMatchObject({ found: { kind: 'recipe' } });
  });

  it('two of one name are told apart, and a name leads back to the same one', async () => {
    const w = owned(); w.has('remind', 'Remind clients', {}, EMAIL); w.owns('dsh_a', 'remind', {}, '0 9 * * 1'); w.asksEvery('ps_1', 'Remind clients', '0 9 * * 2');
    expect(names((await w.ask()).the_users_others)).toEqual(['Remind clients', 'Remind clients (2)']);
    expect(await w.automations.find('Remind clients (2)')).toMatchObject({ found: { id: 'prompt:ps_1' } }); expect(await w.automations.find('remind clients')).toMatchObject({ found: { id: 'dish:dsh_a' } });
  });

  it('⛔ one that Recued\'s AI runs by the owner\'s own rules says so, and none of its settings is offered', async () => {
    const w = owned(); w.has('answer', 'Answer customers', { ai_automation: { supported: true }, variables: { days: 7 }, event_triggers: [{ on: 'data.mail.created' }] }, EMAIL);
    w.owns('dsh_answer', 'answer', { ai_automation: { switched_over: true, model_source_id: 'free_pool' } as never });
    const [answer] = (await w.ask('answer customers')).the_users_others; expect(answer).toMatchObject({ asks_an_ai_at_each_run: true, only_the_user_sets: ['Days'] }); expect(answer).not.toHaveProperty('settings');
  });

  // Live, 2026-12-23: all a goal heard of one was its recipe's description, so it asked to remind two clients whom that one reminds.
  it('⛔ what its owner switched on in one that Recued\'s AI runs, as its page says it, and it is found by that', async () => {
    const w = owned(); const PAGE = { 'What it reads': ['It works each new email as a case.', 'It reminds each client whose invoice is unpaid: on its due date, and 7 and 14 days after.'], 'What it does on its own': ['Nothing yet: it is in rehearsal.'] };
    w.has('answer', 'Answer customers', { event_triggers: [{ on: 'data.mail.created' }] }, EMAIL); w.has('water', 'Water the plants', {}, EMAIL);
    w.owns('dsh_answer', 'answer', { ai_automation: { switched_over: true } as never }); w.owns('dsh_water', 'water', {}, '0 9 * * 1');
    // One its owner has not switched over keeps to its recipe, whatever its page says.
    w.owns('dsh_rules', 'answer', { name: 'By its rules', is_default: false, ai_automation: { switched_over: false } as never }); w.state.pages = { dsh_answer: PAGE, dsh_rules: { 'What it reads': ['It keeps today\'s rules.'] } };
    const [mine] = (await w.ask('', { dishes: ['dsh_answer'] })).in_this_goal; expect(mine).toMatchObject({ its_page_tells_the_user: PAGE, on: true }); expect(mine).not.toHaveProperty('does'); expect(mine).not.toHaveProperty('runs');
    const [found] = (await w.ask('unpaid invoice')).the_users_others; expect(found).toMatchObject({ name: 'Answer customers', its_page_tells_the_user: PAGE });
    const doing = await w.automations.doing({ automations: ['dsh_answer', 'dsh_water', 'dsh_rules', 'dsh_gone'].map((dish_id) => ({ ref: { kind: 'dish', dish_id } })) } as never);
    expect([...doing]).toEqual([['dish:dsh_answer', { its_page_tells_the_user: PAGE }], ['dish:dsh_water', { does: 'It does water the plants.', runs: 'Runs on Mondays at 9:00 AM.' }],
      ['dish:dsh_rules', { does: 'It does answer customers.', runs: expect.any(String) }]]);
  });

  it('many are shortened, and it says how to see the rest', async () => {
    const w = owned(); w.has('remind', 'Remind', {}, EMAIL); for (let n = 1; n <= 34; n += 1) w.owns(`dsh_${String(n).padStart(2, '0')}`, 'remind', { name: `Remind ${String(n)}`, is_default: n === 1 }, '0 9 * * 1');
    const told = await w.ask(); expect([told.the_users_others.length, told.and_others]).toEqual([30, '4 more. Say in about what you look for.']);
    // Those that fit come first, with all they run with.
    expect((await w.ask('Remind 33')).the_users_others[0]).toMatchObject({ name: expect.stringContaining('Remind 33'), asks_first: ['send an email'] });
  });
});

describe('the page a task opens', () => {
  it('is the automation\'s or the pack\'s of that name; a ready-made one opens its pack, and a name nobody has opens nothing', async () => {
    const w = owned(); w.has('remind', 'Remind clients', {}, EMAIL, 'invoice-book'); w.has('chase', 'Chase again', {}, EMAIL, 'invoice-book'); w.owns('dsh_a', 'remind'); w.asksEvery('ps_1', 'Weekly owed', '0 9 * * 1');
    w.state.installed = [{ slug: 'invoice-book', name: 'Invoice Book' }];
    expect(await Promise.all(['remind clients', 'Weekly owed', 'Invoice Book', 'Chase again', 'Somewhere'].map((name) => w.automations.opens(name)))).toEqual([
      { kind: 'dish', dish_id: 'dsh_a', name: 'Remind clients' }, { kind: 'prompt', schedule_id: 'ps_1', name: 'Weekly owed' }, { kind: 'pack', slug: 'invoice-book', name: 'Invoice Book' }, { kind: 'pack', slug: 'invoice-book', name: 'Invoice Book' }, undefined]);
    // One that is off is where they switch it on.
    w.has('greet', 'Invoice book', {}, EMAIL); w.owns('dsh_off', 'greet', { enabled: false }); expect(await w.automations.opens('Invoice Book')).toEqual({ kind: 'dish', dish_id: 'dsh_off', name: 'Invoice book' });
    expect(await w.automations.opens('connections')).toEqual({ kind: 'connections', name: 'Connections' });
    w.has('named-so', 'Connections'); w.owns('dsh_b', 'named-so'); expect(await w.automations.opens('Connections')).toEqual({ kind: 'dish', dish_id: 'dsh_b', name: 'Connections' });
  });
});
