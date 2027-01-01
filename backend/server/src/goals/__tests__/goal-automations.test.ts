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
    await automations.told({ words: 'Nobody pays us late', automations: (goal.dishes ?? []).map((dish_id) => ({ ref: { kind: 'dish', dish_id }, counts: { kind: 'all' }, since: 0 })),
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
    // What a pack does stands beside its name, where its line is known.
    w.state.offers = ['kit-hire', 'newer'].map((slug) => ({ kind: 'pack', slug, name: `The ${slug} pack`, recipes: [] })) as unknown as InstallOffer[]; w.state.lines = { 'kit-hire': 'who has your kit' };
    expect((await w.ask('repair boiler')).packs_they_could_add).toEqual([{ name: 'The kit-hire pack', does: 'who has your kit' }, { name: 'The newer pack' }]);
    // Nobody looked at the marketplace: nothing is said of it.
    w.state.offers = undefined; expect((await w.ask('repair boiler')).nothing_fits).toBe('None of the others does this. Try other words once, or go on without one.');
  });

  describe('when no pack is found by the words of a search (§5.14)', () => {
    /** One they have in the goal, one beside it, and two ready-made ones, of a pack they have. */
    const searching = () => {
      const w = owned(); w.has('remind', 'Remind late payers', { variables: { days: 7 } }, EMAIL); w.has('mail', 'Send an email', {}, EMAIL); w.has('water', 'Water the plants', {}, EMAIL, 'garden');
      w.has('dig', 'Dig the garden over', {}, EMAIL, 'garden'); w.has('seeds', 'List the seeds', {}, [], 'garden'); w.has('answer', 'Answer customers', { ai_automation: { supported: true }, event_triggers: [{ on: 'data.mail.created' }] }, EMAIL);
      w.owns('dsh_remind', 'remind', {}, '0 9 * * 1'); w.owns('dsh_water', 'water'); w.owns('dsh_answer', 'answer', { ai_automation: { switched_over: true, model_source_id: 'free_pool' } as never });
      w.state.pages = { dsh_answer: { 'On its own': ['Reminds a client about an unpaid invoice.'] } };
      return w;
    };
    const KIT = { slug: 'kit-hire', name: 'Kit Hire', does: 'who has your kit' };

    it('the list of what each pack does is read for all they want, and for what they have with what it does', async () => {
      const w = searching(); w.state.listed = { add: [KIT], have: [] };
      const told = await w.ask('email who borrows', { dishes: ['dsh_remind'] });
      expect(w.state.wished).toEqual([{ wants: 'Nobody pays us late', about: 'email who borrows', has: [{ name: 'Remind late payers', does: 'It does remind late payers.' },
        { name: 'Send an email', does: 'It does send an email.' }, { name: 'Water the plants', does: 'It does water the plants.' },
        // Of one that Recued's AI runs, its page says what it does.
        { name: 'Answer customers', does: expect.stringContaining('Reminds a client about an unpaid invoice.') as string }] }]);
      expect(told.packs_they_could_add).toEqual([{ name: 'Kit Hire', does: 'who has your kit' }]);
      expect(told).not.toHaveProperty('no_pack_does_this'); expect(told).not.toHaveProperty('nothing_fits');
      expect(told.how).toContain('Take one they have already, or one that could be switched on, before a pack to add.');
    });

    it('⛔ it is read only then: not when the words found one, nor when nobody may look at the marketplace, nor without words', async () => {
      const w = searching(); w.state.listed = { add: [KIT], have: [] };
      w.state.offers = [{ kind: 'pack', slug: 'tool-shed', name: 'Tool Shed', recipes: [] }] as unknown as InstallOffer[];
      expect((await w.ask('repair boiler')).packs_they_could_add).toEqual([{ name: 'Tool Shed' }]);
      w.state.offers = undefined; expect(await w.ask('repair boiler')).not.toHaveProperty('packs_they_could_add');
      w.state.offers = []; await w.ask();
      expect(w.state.wished).toEqual([]);
      // A recipe that installs alone is no pack.
      w.state.offers = [{ kind: 'recipe', slug: 'x', name: 'Not a pack', recipes: [] }] as unknown as InstallOffer[];
      expect((await w.ask('repair boiler')).packs_they_could_add).toHaveLength(1); expect(w.state.wished).toHaveLength(1);
    });

    it('of a pack they have already, its automations come first, and none that shows nothing', async () => {
      const w = searching(); w.state.listed = { add: [], have: ['garden'] };
      const told = await w.ask('email who borrows');
      expect(names(told.the_users_others)).toEqual(['Water the plants', 'Remind late payers', 'Answer customers']); expect(told.the_users_others[0]).toHaveProperty('asks_first');
      expect(names(told.could_be_switched_on)).toEqual(['Dig the garden over', 'Send an email']);
      for (const nothing of ['packs_they_could_add', 'no_pack_does_this', 'nothing_fits']) expect(told).not.toHaveProperty(nothing);
      expect(told.how).not.toContain('before a pack to add');
    });

    it('⛔ when none does it, that is said beside whatever else came near, and it is not sent to look again', async () => {
      const w = searching(); w.state.listed = { add: [], have: [] };
      const near = await w.ask('email who borrows'); expect(names(near.could_be_switched_on)).toEqual(['Send an email']);
      const nothing = await w.ask('repair boiler'); expect(nothing).not.toHaveProperty('could_be_switched_on');
      for (const told of [near, nothing]) {
        expect(told.no_pack_does_this).toMatch(/^No pack does this: .* Do not look for it again\. If nothing above does it either, do what you can of it yourself/u);
        expect(told).not.toHaveProperty('nothing_fits'); expect(JSON.stringify(told)).not.toContain('other words');
      }
      // Nobody could say: it is told what the words found, as before.
      w.state.listed = undefined; expect((await w.ask('repair boiler')).nothing_fits).toBe('None of the others does this, and no pack they could add does. Try other words once, or go on without one.');
    });
  });

  // Live, 2027-01-01: its owner had added the pack that keeps their contracts, for a goal that asked for it, and the goal was told of
  // the two that write a contract down, and not of the one that says which has to be decided.
  it('one that only shows something, after those that do something, and that it can be given times', async () => {
    const w = owned(); const SHOWS = { output: { render: [{ type: 'table', label: 'Needs a decision', source: 'step.table' }] } };
    w.has('due', 'Contracts to decide', { ...SHOWS, variables: { within_days: 60 } }, [], 'contracts'); w.has('record', 'Record new contracts', { ...SHOWS, variables: { label: null } }, EMAIL, 'contracts');
    w.has('one', 'One of the contracts', { ...SHOWS, variables: { id: null } }, [], 'contracts'); w.has('check', 'Check the contracts', {}, [], 'contracts'); w.state.here.add('contracts');
    for (const [about, packs] of [['contracts', []], ['', ['recued-core.contracts']]] as const) {
      const { could_be_switched_on: offered } = await w.ask(about, { packs }); expect(names(offered), about).toEqual(['Record new contracts', 'Contracts to decide']);
      expect(offered[0]!.runs).toBe('Only when the user runs it.'); expect(offered[1]!.runs).toBe('Only when the user runs it. Give it times in when and it runs by itself: at your next turn you read what it shows.');
    }
    // By the list of what each pack does, though none of its words was looked for.
    w.state.listed = { add: [], have: ['contracts'] }; expect(names((await w.ask('no supplier renews unasked')).could_be_switched_on)).toEqual(['Record new contracts', 'Contracts to decide']);
    // Five of those at most, and the ones that do something are still all there.
    for (let n = 1; n <= 7; n += 1) { w.has(`list${String(n)}`, `List ${String(n)} of contracts`, SHOWS, [], 'contracts'); w.has(`do${String(n)}`, `Write ${String(n)} of contracts`, SHOWS, EMAIL, 'contracts'); }
    const all = (await w.ask('', { packs: ['recued-core.contracts'] })).could_be_switched_on; const many = names(all); expect(many.filter((name) => /^(?:List|Contracts)/u.test(name))).toHaveLength(5);
    expect(many.slice(0, 8).every((name) => /^(?:Write|Record)/u.test(name))).toBe(true);
    // One that writes something down shows that as well, and is offered no times: it would write the same again.
    expect(all.slice(0, 8).map((one) => one.runs)).toEqual(Array(8).fill('Only when the user runs it.'));
  });

  it('⛔ not a recipe that starts from the page in front of its owner or that another program calls, nor one that shows nothing', async () => {
    const w = owned(); w.has('page', 'Chase from a page', { trigger: ['app.example.com/*'] }, EMAIL); w.has('hook', 'Chase from a hook', { webhook_triggers: [{ path: 'x' }] }, EMAIL); w.has('list', 'Chase list', {}, []);
    w.has('alone', 'Chase on its own', { auto_run: { interval_ms: 3_600_000 } }, []); w.has('used', 'Chase in use', {}, EMAIL); w.owns('dsh_used', 'used');
    expect(names((await w.ask('chase')).could_be_switched_on)).toEqual(['Chase on its own']);
    for (const name of ['Chase from a page', 'Chase from a hook']) expect(await w.automations.find(name)).toHaveProperty('near');
    // One that is in use is the owner's own, and one that shows nothing may still be named.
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
