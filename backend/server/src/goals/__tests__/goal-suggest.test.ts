/** D-419 slice 4 (§5.12) — what a goal suggests about an automation: what its owner reads before they answer, what their yes
 *  does, and what it never does. Through the goal's own tools and service, over automations kept in memory
 *  (`owned-automations.ts`); `d-419-goal-suggestions-composed.test.ts` has the server's own. */
import { RpcError, goalAutomationDraftOf, type GoalDraft } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import type { GoalActKept } from '../goal-store.js';
import { goalSuggestionRefused } from '../goal-suggest.js';
import { at, DRAFT, wait, world, WORKS, type Called, type Turned } from './goal-world.js';

const END: [string, Record<string, unknown>] = ['goal.end_turn', { next: 'wait', then: 'See what they said', waiting_for: 'their answer' }];
const WHY = 'Late invoices are what keeps this goal behind.';
const WATCH: GoalDraft = { ...WORKS, automations: [] };
type World = ReturnType<typeof world>;

/** The owner's automations: one that reminds clients and starts at times of its own, one that starts by itself, and a
 *  ready-made one they have not switched on. */
const stocked = (over: Parameters<typeof world>[0] = {}) => {
  const w = world(over); const { owned } = w;
  owned.has('remind-late', 'Remind late payers', { variables: { days_overdue: { type: 'number', label: 'Days overdue', default: 7 }, tone: { type: 'enum', label: 'Tone', options: ['Friendly', 'Firm'], default: 'Friendly' } } },
    [{ label: 'send an email', asks: true }, { label: 'mark the invoice as reminded', asks: false }], 'invoice-book');
  owned.has('thank-payer', 'Thank clients who paid', { auto_run: { interval_ms: 3_600_000 } }, [{ label: 'send an email', asks: true }], 'invoice-book');
  owned.has('chase-again', 'Chase again', { variables: { days: { type: 'number', label: 'Days between', default: 7 }, mailbox: null, signature: { type: 'file', label: 'Your signature', optional: true } },
    steps: [{ id: 'send', op: 'core.mail.send', args: { sender_mail_instance: '{{config.mailbox}}', instance: '{{config.mailbox}}', slug: '{{config.mailbox}}' } }] }, [{ label: 'send an email', asks: true }], 'invoice-book');
  owned.owns('dsh_remind', 'remind-late', {}, '0 9 * * 1');
  return w;
};
/** One that answers clients by rules of its owner's: set up and theirs, or a ready-made one nobody set up. */
const answers = (w: World, settings?: Record<string, unknown>, enabled = true): void => {
  w.owned.has('answer-clients', 'Answer clients', { metadata: { name: 'Answer clients', description: 'It answers clients.', ai_automation: { version: 1 } }, variables: { tone: { type: 'enum', label: 'Tone', options: ['Friendly', 'Firm'], default: 'Friendly' } } }, [{ label: 'send an email', asks: true }]);
  if (settings !== undefined) w.owned.owns('dsh_answer', 'answer-clients', { enabled, ai_automation: { switched_over: true, ...settings } as never });
};
/** One turn that makes a call, this often, and ends, and what the last of them gave back. */
const says = async (w: World, args: Record<string, unknown>, tool = 'goal.suggest', times = 1): Promise<Called> => {
  let got: Called = {};
  w.state.turn = async (_turn, call) => { for (let n = 0; n < times; n += 1) got = await call(tool, args); await call(...END); };
  await (w.store.get('goal_00001') === undefined ? w.started(WORKS).then(() => w.settled()) : w.tick(3_600_000).then(() => w.service.tell('goal_00001', 'Go on.')).then(() => w.settled()));
  if (Object.keys(got).length === 0) { await w.service.tell('goal_00001', 'Go on.'); await w.tick(); }
  w.state.turn = undefined;
  return got;
};
/** Their answer, and the goal's look that follows it. */
const answered = async (w: World, { asked }: Called, yes = true, note?: string): Promise<void> => { await w.answer(asked!, yes, note); await w.settled(); await w.tick(3_600_000); };
const links = (w: World) => w.goal().automations.map((link) => [link.ref.kind === 'dish' ? link.ref.dish_id : link.ref.schedule_id, link.why, link.switched_on_by_goal]);
const dish = (w: World, id: string) => w.owned.state.dishes.find((one) => one.dish_id === id);

describe('a suggestion, before its owner answers', () => {
  it('⛔ shows all it will do from then on, and changes nothing by itself', async () => {
    const w = stocked();
    const { asked } = await says(w, { do: 'add', automation: 'chase again', settings: { days: 14 }, when: '0 9 * * 1-5', why: WHY });
    expect(asked).toBe('run_goal_1');
    expect(w.state.shown).toEqual([{
      'What it does': 'It does chase again.', 'When it runs': 'Runs on weekdays at 9:00 AM.', 'Days between': '14, instead of 7', 'Its other settings': 'Mailbox: me@studio.example',
      'Asks you first': 'Send an email', Why: WHY,
    }]);
    expect(w.trail()).toContainEqual(expect.stringContaining('Add the automation “Chase again”: set “Days between” to 14 and run it on weekdays at 9:00 AM'));
    expect([w.owned.state.dishes.length, w.owned.state.schedules.length, links(w)]).toEqual([1, 1, [['dsh_remind', undefined, undefined]]]);
  });

  it('says where it can get in the way of another automation, as the app does before a change made there', async () => {
    const w = stocked(); const TWICE = '“Remind late payers” also sets the status of the same invoice. The last one to run decides.';
    w.owned.state.ways = [TWICE, '“Thank clients who paid” answers new emails too. Whoever wrote can get two answers.'];
    const { asked } = await says(w, { do: 'add', automation: 'Chase again', settings: { days: 14 }, when: '0 9 * * 1-5', why: WHY });
    const read = Object.entries(w.state.shown[0]!);
    expect(read.slice(-2)).toEqual([['Can get in the way', w.owned.state.ways.join('\n')], ['Why', WHY]]);
    // As a yes would leave it: on, with all its settings and its first times.
    expect(w.owned.state.compared).toEqual([{ recipe_id: 'chase-again', settings: { days: 14, mailbox: 'work' }, on: true, times: { on: true } }]);
    // ⛔ They saw to the other one before they answered: their yes still does what they read.
    w.owned.state.ways = [];
    await answered(w, { asked: asked! });
    expect(dish(w, 'dsh_made1')).toMatchObject({ enabled: true, config_overlay: { days: 14 } });
  });

  it('⛔ a comparison that fails holds up nothing, and a goal\'s log says so', async () => {
    const w = stocked(); w.owned.state.ways = new Error('no recipe');
    const { asked } = await says(w, { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 14 }, when: '0 8 * * 1', why: WHY });
    expect(asked).toBeDefined(); expect(w.state.shown[0]).not.toHaveProperty('Can get in the way');
    expect(w.state.log).toContain('a suggestion could not be compared with the other automations');
    expect(w.owned.state.compared).toEqual([{ recipe_id: 'remind-late', dish_id: 'dsh_remind', settings: { days_overdue: 14 }, times: { schedule_id: 'sch_dsh_remind', on: true } }]);
  });

  it('compares nothing for one that is switched off, or a prompt they scheduled', async () => {
    const w = stocked(); w.owned.state.ways = ['Never read.'];
    await says(w, { do: 'switch_off', automation: 'Remind late payers', why: WHY });
    expect(w.state.shown[0]).toMatchObject({ Why: WHY }); expect(w.owned.state.compared).toEqual([]);
  });

  it('a change is shown beside what it was; one the owner switched off is said to stay off', async () => {
    const w = stocked(); w.owned.state.allowed['remind-late'] = ['mark the invoice as reminded'];
    expect(await says(w, { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 14, Tone: 'firm' }, when: '0 9 * * 1', why: WHY })).toHaveProperty('asked');
    expect(w.state.shown[0]).toEqual({ 'What it does': 'It does remind late payers.', 'When it runs': 'Runs on Mondays at 9:00 AM.', 'Days overdue': '14, instead of 7', Tone: 'Firm, instead of Friendly',
      'Asks you first': 'Send an email', 'Does without asking': 'Mark the invoice as reminded', Why: WHY });
    const off = stocked(); off.owned.state.dishes = off.owned.state.dishes.map((one) => ({ ...one, enabled: false })); off.owned.state.schedules = off.owned.state.schedules.map((one) => ({ ...one, enabled: false }));
    await says(off, { do: 'change', automation: 'Remind late payers', when: '0 9 * * 1,4', why: WHY });
    expect(off.state.shown[0]!['When it runs']).toBe('Runs on Mondays and Thursdays at 9:00 AM. Before: runs on Mondays at 9:00 AM. It is switched off, and stays so.');
    const byHand = stocked(); byHand.owned.state.schedules = [];
    await says(byHand, { do: 'change', automation: 'Remind late payers', when: '0 9 * * 1', why: WHY });
    expect(byHand.state.shown[0]!['When it runs']).toBe('Runs on Mondays at 9:00 AM. Before: only when you run it.');
  });

  it.each<[string, Record<string, unknown>, string | RegExp, ((w: World) => void)?]>([
    ['a name nobody has', { do: 'add', automation: 'Chase them' }, /^Not asked yet\. The user has no automation called “Chase them”\. The nearest: “Chase again”/u],
    ['a pack', { do: 'add', automation: 'Kit Hire' }, '“Kit Hire” is a pack, not an automation.', (w) => { w.owned.state.installed = [{ slug: 'kit-hire', name: 'Kit Hire' }]; }],
    ['no reason', { do: 'add', automation: 'Chase again', why: ' ' }, 'Say in why how it helps this goal'],
    ['nothing it knows', { do: 'install', automation: 'Chase again' }, 'Say in do one of: add, change, switch_on, switch_off.'],
    ['no times, for one that runs by hand', { do: 'add', automation: 'Chase again' }, '“Chase again” runs only when the user runs it. Say in when at which times'],
    ['times nobody could read', { do: 'add', automation: 'Chase again', when: '0 9 13 * 5' }, '“0 9 13 * 5” cannot be said in words the user would read.'],
    ['times too close together', { do: 'add', automation: 'Chase again', when: '*/2 * * * *' }, 'A schedule runs every five minutes at most.'],
    ['times for one that starts by itself', { do: 'add', automation: 'Thank clients who paid', when: '0 9 * * *' }, /“Thank clients who paid” starts by itself\. Runs .+ Leave when out\./u],
    ['a setting it does not have', { do: 'change', automation: 'Remind late payers', settings: { language: 'es' } }, 'It has no setting “language”. You can set: days_overdue, tone.'],
    ['what holds already', { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 7 } }, 'Nothing would change: “Remind late payers” is in this goal, and on, and has these settings and times already.'],
    ['one that is off already', { do: 'switch_off', automation: 'Chase again' }, '“Chase again” is not switched on.'],
    ['a mailbox to choose, of two that fit', { do: 'add', automation: 'Chase again', when: '0 9 * * *' }, '“Chase again” cannot run without this setting. Give it in settings: mailbox (“Mailbox”) takes one of: me@studio.example, me@home.example.',
      (w) => { w.owned.state.mailboxes = [...w.owned.state.mailboxes, { value: 'home', label: 'me@home.example' }]; }],
    ['settings with a switch', { do: 'switch_off', automation: 'Remind late payers', settings: { tone: 'Firm' } }, 'To switch one off, leave out settings and when.'],
  ])('⛔ is refused with what to put right, and nobody is asked: %s', async (_name, args, said, arrange) => {
    const w = stocked(); arrange?.(w);
    const { refused } = await says(w, { why: WHY, ...args });
    if (typeof said === 'string') expect(refused).toContain(said); else expect(refused).toMatch(said);
    expect([w.state.runs_held, w.state.shown]).toEqual([0, []]);
  });

  it.each<[string, Record<string, unknown>, string, (w: World) => void]>([
    ['a setting only they fill in', { automation: 'Chase again' }, 'cannot run before the user fills in “Your signature”, which only they can.', (w) => {
      w.owned.state.recipes['chase-again'] = { ...w.owned.state.recipes['chase-again']!, variables: { signature: { type: 'file', label: 'Your signature' } } } as never; }],
    ['a pack that is missing', { automation: 'Chase again' }, 'It works with “Kit Hire”, which the user has not added. Leave them a task for it with goal.add_task, with “Kit Hire” in opens', (w) => {
      w.owned.state.problems['chase-again'] = { text: 'It works with “Kit Hire”, which the user has not added.', opens: 'Kit Hire' }; }],
    ['a mailbox, with none connected', { automation: 'Chase again' }, '“Chase again” needs a mailbox it can send from, which the user has not connected. Leave them a task for it with goal.add_task, with “Connections” in opens', (w) => { w.owned.state.mailboxes = []; }],
    ['the times of one that has several', { do: 'change', automation: 'Remind late payers' }, '“Remind late payers” has several times of its own, which only the user changes. Leave them a task', (w) => {
      w.owned.state.schedules = [...w.owned.state.schedules, { ...w.owned.state.schedules[0]!, schedule_id: 'sch_friday', cron_expression: '0 12 * * 5' }]; }],
    ['the times of one whose next run is approved', { do: 'change', automation: 'Remind late payers' }, 'The next run of “Remind late payers” is approved for the time it has now, and only the user can take that back. Leave them a task', (w) => {
      w.owned.state.schedules = w.owned.state.schedules.map((one) => ({ ...one, preapproval: { proposal_id: 'p', future_execution_ref: 'f', execution_status: 'active' as const } })); }],
    ['a prompt that runs once', { automation: 'Call the bank', when: undefined }, '“Call the bank” runs once, at a time only the user sets. Leave them a task', (w) => { w.owned.asksEvery('ps_once', 'Call the bank', '', { mode: 'one_shot', enabled: false } as never); }],
    ['new times for a prompt that runs once', { automation: 'Call the bank' }, '“Call the bank” runs once, at a time only the user sets.', (w) => { w.owned.asksEvery('ps_once', 'Call the bank', '', { mode: 'one_shot' } as never); }],
    ['one that works by rules, which nobody set up', { automation: 'Answer clients', when: undefined }, '“Answer clients” works by rules that only the user sets up. Leave them a task', (w) => { answers(w); }],
    ['how one works that follows their rules', { do: 'change', automation: 'Answer clients', when: undefined, settings: { tone: 'Firm' } }, 'Only the user changes how “Answer clients” works: it follows rules of their own.', (w) => { answers(w, { model_source_id: 'm' }); }],
    ['one that has no AI account to work with', { automation: 'Answer clients', when: undefined }, 'The user has not chosen the AI account “Answer clients” works with.', (w) => { answers(w, {}, false); }],
    ['one Recued paused over a payout', { automation: 'Answer clients', when: undefined }, 'Only the user lets it go on. Leave them a task', (w) => { answers(w, { model_source_id: 'm', paused: true, paused_why: 'payout_changed' }); }],
    ['a connection that is missing', { automation: 'Chase again' }, 'Leave them a task for it with goal.add_task, with “Chase again” in opens', (w) => { w.owned.state.problems['chase-again'] = { text: 'No email account can send' }; }],
  ])('⛔ what only its owner can do is a task for them, never a yes: %s', async (_name, args, said, arrange) => {
    const w = stocked(); arrange(w);
    expect((await says(w, { do: 'add', when: '0 9 * * *', why: WHY, ...args })).refused).toContain(said); expect(w.state.runs_held).toBe(0);
  });
});

describe('the owner\'s yes', () => {
  it('does what they read, and all of it: the automation is on, in the goal, and still asks', async () => {
    const w = stocked();
    const { asked } = await says(w, { do: 'add', automation: 'Chase again', settings: { days: 14 }, when: '0 9 * * 1-5', why: WHY });
    await answered(w, { asked });
    expect(dish(w, 'dsh_made1')).toMatchObject({ recipe_id: 'chase-again', enabled: true, config_overlay: { days: 14, mailbox: 'work' } });
    expect(w.owned.state.schedules.at(-1)).toMatchObject({ dish_id: 'dsh_made1', cron_expression: '0 9 * * 1-5', enabled: true });
    expect(links(w)).toEqual([['dsh_remind', undefined, undefined], ['dsh_made1', WHY, true]]);
    expect((await w.standing()).acts[0]).toMatchObject({ kind: 'ask', state: 'done', text: 'Add the automation “Chase again”: set “Days between” to 14 and run it on weekdays at 9:00 AM' });
    // Approving it twice does it once.
    const { source, tool, args } = w.held.get(asked!)!;
    expect(await w.tools.run(tool, args, { channel: 'internal_function_call', execution_source: source, session_id: 'again', owner_approved: true })).toMatchObject({ ok: true });
    expect([w.owned.state.made, w.owned.state.schedules.length]).toEqual([1, 2]);
  });

  it('changes the settings and the times of one they have, and leaves the rest as they set it', async () => {
    const w = stocked(); w.owned.state.dishes = w.owned.state.dishes.map((one) => ({ ...one, config_overlay: { tone: 'Firm' } }));
    const { asked } = await says(w, { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 14 }, when: '0 9 * * 1,4', why: WHY });
    await w.answer(asked!, true);
    expect(dish(w, 'dsh_remind')).toMatchObject({ enabled: true, config_overlay: { tone: 'Firm', days_overdue: 14 } });
    expect(w.owned.state.schedules).toEqual([expect.objectContaining({ schedule_id: 'sch_dsh_remind', cron_expression: '0 9 * * 1,4', enabled: true })]);
    // It was on before: the goal did not switch it on.
    expect(links(w)).toEqual([['dsh_remind', undefined, undefined]]);
  });

  it('switches one off and on again, and neither is news to the goal\'s next look', async () => {
    const w = stocked(); w.state.automations['dish:dsh_remind'] = { name: 'Remind late payers', on: true, stuck: [], waiting: [] };
    const off = await says(w, { do: 'switch_off', automation: 'Remind late payers', why: 'It writes to clients who paid.' });
    expect(w.state.shown[0]).toEqual({ 'What it does': 'It does remind late payers.', 'When it runs': 'Runs on Mondays at 9:00 AM. It stops when you say yes.', Why: 'It writes to clients who paid.' });
    await w.answer(off.asked!, true); w.state.automations['dish:dsh_remind'] = { name: 'Remind late payers', on: false, stuck: [], waiting: [] };
    expect([dish(w, 'dsh_remind')!.enabled, w.owned.state.schedules[0]!.enabled]).toEqual([false, false]);
    await w.tick(3_600_000); expect(w.trail().join('\n')).not.toMatch(/switched off, so|was switched off/u);
    const on = await says(w, { do: 'switch_on', automation: 'Remind late payers', why: WHY });
    expect(w.state.shown[1]).toMatchObject({ 'When it runs': 'Runs on Mondays at 9:00 AM.', 'Its settings': 'Days overdue: 7\nTone: Friendly' });
    await answered(w, on); expect([dish(w, 'dsh_remind')!.enabled, links(w)]).toEqual([true, [['dsh_remind', undefined, true]]]);
    // Off again, there is nothing left to ask its owner about at the goal's end.
    const again = await says(w, { do: 'switch_off', automation: 'Remind late payers', why: 'All of them paid.' }); await w.answer(again.asked!, true); expect(links(w)).toEqual([['dsh_remind', undefined, undefined]]);
  });

  it('one they ran by hand starts by itself because of the goal once it has times, whether it was in the goal or not', async () => {
    const added = stocked(); added.owned.owns('dsh_chase', 'chase-again', { config_overlay: { mailbox: 'work' } });
    const first = await says(added, { do: 'add', automation: 'Chase again', when: '0 9 * * 1', why: WHY }); await added.answer(first.asked!, true);
    expect(links(added).at(-1)).toEqual(['dsh_chase', WHY, true]);
    const had = stocked(); had.owned.state.schedules = [];
    const times = await says(had, { do: 'change', automation: 'Remind late payers', when: '0 9 * * 1', why: WHY }); await had.answer(times.asked!, true);
    expect([had.owned.state.schedules.map((one) => [one.cron_expression, one.enabled]), links(had)]).toEqual([[['0 9 * * 1', true]], [['dsh_remind', undefined, true]]]);
  });

  it('new times for one that is off start nothing, and its owner reads that', async () => {
    const w = stocked(); w.owned.state.schedules = []; w.owned.host.change('dsh_remind', { on: false });
    const { asked } = await says(w, { do: 'change', automation: 'Remind late payers', when: '0 9 * * 1,4', why: WHY });
    expect(w.state.shown[0]!['When it runs']).toBe('Runs on Mondays and Thursdays at 9:00 AM. Before: only when you run it. It is switched off, and stays so.');
    await w.answer(asked!, true);
    expect([dish(w, 'dsh_remind')!.enabled, w.owned.state.schedules.map((one) => [one.cron_expression, one.enabled]), links(w)]).toEqual([false, [['0 9 * * 1,4', false]], [['dsh_remind', undefined, undefined]]]);
  });

  it('⛔ lets none of its steps go without asking', async () => {
    const w = stocked(); const { asked } = await says(w, { do: 'add', automation: 'Thank clients who paid', why: WHY });
    await w.answer(asked!, true); expect(w.owned.state.allowed).toEqual({});
    let told: Record<string, unknown> | undefined; w.state.turn = async (_turn, call) => { told = (await call('goal.automations')).result; await call(...END); };
    await w.service.tell('goal_00001', 'What have you got?'); await w.tick();
    expect((told!.in_this_goal as { name: string; asks_first?: string[] }[]).find((one) => one.name === 'Thank clients who paid')).toMatchObject({ asks_first: ['send an email'] });
  });

  it('⛔ is the only thing that does it: the call by itself, or a turn\'s own, changes nothing', async () => {
    const w = stocked(); const { asked } = await says(w, { do: 'switch_off', automation: 'Remind late payers', why: WHY });
    const { source, tool, args } = w.held.get(asked!)!;
    for (const channel of ['internal_function_call', 'mcp_wire'] as const) {
      expect(await w.tools.run(tool, args, { channel, execution_source: source, session_id: 'x' })).toMatchObject({ ok: false });
    }
    expect(dish(w, 'dsh_remind')!.enabled).toBe(true);
  });
});

describe('⛔ a suggestion its owner refused (proof 1)', () => {
  const refuse = async (w: World, args: Record<string, unknown>, note?: string): Promise<void> => { await answered(w, await says(w, args), false, note); };
  it('changes nothing, and is not made again: not in other words, nor weeks after', async () => {
    const w = stocked(); const change = { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 14 }, why: WHY };
    await refuse(w, change);
    expect([dish(w, 'dsh_remind')!.config_overlay, links(w)]).toEqual([{}, [['dsh_remind', undefined, undefined]]]);
    expect((await says(w, { ...change, settings: { days_overdue: 21 }, why: 'Another reason.' })).refused)
      .toBe('Not asked. The user said no to this today: Change the automation “Remind late payers”: set “Days overdue” to 14. Go on without it, and do not suggest it again.');
    w.state.now = at('2027-01-25'); expect((await says(w, change)).refused).toContain('The user said no to this on 1 January');
    // Something else about the same one was not refused.
    expect(await says(w, { ...change, settings: { tone: 'Firm' } })).toHaveProperty('asked');
  });
  it('with what they said beside it, a changed one may be; that very one may not', async () => {
    const w = stocked(); const change = { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 30 }, why: WHY };
    await refuse(w, change, 'A month is too long.');
    expect((await says(w, change)).refused).toMatch(/Their note: A month is too long\. Go on without it/u);
    // A turn after the one that read the note hears it once more, and may ask all the same.
    const shorter = { ...change, settings: { days_overdue: 14 } };
    expect((await says(w, shorter)).refused).toBe('Not asked yet. Today the user said no to “Change the automation “Remind late payers”: set “Days overdue” to 30”, and wrote: “A month is too long.”'
      + ' If what you ask now goes against that, go on without it. If it does not, make the same call again, and they are asked.');
    expect(await says(w, shorter, 'goal.suggest', 2)).toHaveProperty('asked');
  });
  it('one about an automation waits at a time, three of a goal\'s at most, and one that no longer holds is taken back', async () => {
    const w = stocked(); const about = (automation: string, over: Record<string, unknown> = {}) => says(w, { do: 'add', automation, why: WHY, when: '0 9 * * *', ...over });
    for (const n of [1, 2]) w.owned.has(`more-${String(n)}`, `More ${String(n)}`, {}, [{ label: 'change a record', asks: true }]);
    expect(await about('Chase again')).toHaveProperty('asked');
    const [waiting] = (await w.standing()).acts;
    expect((await about('Chase again', { when: '0 10 * * *' })).refused).toBe('Not asked. The user has not answered what you already suggested about “Chase again” today: Add the automation “Chase again”: run it every day at 9:00 AM.'
      + ` Wait for their answer. Only if it no longer holds, take it back first with goal.take_back, by its id ${waiting!.act_id}.`);
    for (const n of [1, 2]) expect(await about(`More ${String(n)}`)).toHaveProperty('asked');
    expect((await about('Thank clients who paid', { when: undefined })).refused).toBe('Not asked. 3 of your suggestions wait for the user\'s answer. Make no other until they answered one, or take back one that no longer holds.');
    const waits = (await w.standing()).acts.find((act) => act.text.includes('More 1'))!;
    expect((await says(w, { id: waits.act_id, why: 'It is not needed.' }, 'goal.take_back')).result).toBeDefined();
    expect(await about('Thank clients who paid', { when: undefined })).toHaveProperty('asked');
  });
  it('three times in a row, it stops suggesting for a while', async () => {
    const w = stocked(); for (const n of [1, 2, 3]) { w.owned.has(`more-${String(n)}`, `More ${String(n)}`, {}, []); await refuse(w, { do: 'add', automation: `More ${String(n)}`, when: '0 9 * * *', why: WHY }); }
    expect((await says(w, { do: 'add', automation: 'Chase again', when: '0 9 * * *', why: WHY })).refused).toBe('Not asked. The user said no the last 3 times you suggested something about an automation. Go on without it.');
  });
});

describe('⛔ what its owner just said yes to', () => {
  const change = { do: 'change', automation: 'Chase again', settings: { days: 30 }, why: WHY };
  it('runs first: its next turn does not ask to change it, until they say something about it', async () => {
    const w = stocked(); const { asked } = await says(w, { do: 'add', automation: 'Chase again', settings: { days: 14 }, when: '0 9 * * 1-5', why: WHY });
    let got: Called = {}; w.state.turn = async (_turn, call) => { got = await call('goal.suggest', change); await call(...END); };
    await answered(w, { asked }); for (const paused of [true, false]) await w.service.pause('goal_00001', w.goal().revision, paused);
    await w.settled(); expect(got.refused).toBe('Not asked. The user said yes to this today: Add the automation “Chase again”: set “Days between” to 14 and run it on weekdays at 9:00 AM. Let it run first.'
      + ' Suggest a change only once what it did, or what the user tells you, shows that it does not fit.');
    await w.service.tell('goal_00001', 'Every month is enough.'); await w.settled(); expect(got).toHaveProperty('asked');
  });
  it('for a day, and only for a change: not when they wrote beside their yes, nor to switch it off', () => {
    const now = at('2027-01-05', '12:00'); const HOUR = 3_600_000;
    const yes = (over: Partial<GoalActKept> = {}): GoalActKept => ({ act_id: 'a', goal_id: 'g', wake_id: 'w', at: now - 2 * HOUR, settled_at: now - HOUR, kind: 'ask', state: 'done', ref: 'r', tool: 'goal.suggest', content: 'c',
      text: 'Add the automation “Chase again”', targets: ['automation:dish:dsh_1'], ...over });
    const refused = (act: GoalActKept, does = 'change', told_at?: number) => goalSuggestionRefused({ do: does, automation: 'Chase again', of: 'dish:dsh_1', settings: { days: 30 }, why: WHY, state: 's' }, [act], now, 'Europe/Madrid', told_at);
    expect([refused(yes()), refused(yes(), 'change', now - 90 * 60_000)]).toEqual([expect.stringContaining('Let it run first.'), expect.stringContaining('Let it run first.')]);
    expect([refused(yes(), 'switch_off'), refused(yes({ note: 'Monthly is enough' })), refused(yes({ settled_at: now - 25 * HOUR })), refused(yes(), 'change', now - HOUR / 2), refused(yes({ state: 'failed' })),
      refused(yes({ targets: ['automation:dish:dsh_2'] }))]).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });
});

describe('⛔ whom its settings name', () => {
  const writes = () => { const w = stocked(); for (const n of ['one', 'two']) w.owned.has(`write-${n}`, `Write ${n}`, { variables: { to: { type: 'string', label: 'Send to', default: '' } } }, [{ label: 'send an email', asks: true }]); return w; };
  const to = (automation: string, address: string) => ({ do: 'add', automation, settings: { to: address }, when: '0 9 * * *', why: WHY });
  it('is asked about as an email to them would be: not while another step about them waits', async () => {
    const w = writes(); w.state.automations['dish:dsh_remind'] = { name: 'Remind late payers', on: true, stuck: [], waiting: [wait({ text: 'Send a reminder to Acme', targets: ['to:billing@acme.example'] })] };
    expect((await says(w, to('Write one', 'ana@acme.example'))).refused).toContain('already waits for the user\'s yes on this: Send a reminder to Acme.');
    expect(await says(w, to('Write one', 'bo@bolt.example'))).toHaveProperty('asked');
  });
  it('a no to one suggestion is no word on another that writes to them', async () => {
    const w = writes(); await answered(w, await says(w, to('Write one', 'ana@acme.example')), false);
    expect(await says(w, to('Write two', 'ana@acme.example'))).toHaveProperty('asked');
  });
});

describe('⛔ an automation that changed since they were asked (proof 2)', () => {
  const NOT = '“Chase again” is not as it was when you were asked, so nothing was changed. Your goal looks at it again.';
  it.each<[string, (w: World) => void]>([
    ['its recipe', (w) => { w.owned.has('chase-again', 'Chase again', { variables: { days: { type: 'number', label: 'Days between', default: 7 } } }, [{ label: 'send an email', asks: true }, { label: 'pay an invoice', asks: true }]); }],
    ['its owner switched it on by themselves', (w) => { w.owned.owns('dsh_theirs', 'chase-again', {}, '0 12 * * *'); }],
    ['its recipe is gone', (w) => { delete w.owned.state.recipes['chase-again']; }],
    ['the mailbox it was to send from', (w) => { w.owned.state.mailboxes = [{ value: 'other', label: 'other@studio.example' }]; }],
    ['a pack it needs was removed', (w) => { w.owned.state.problems['chase-again'] = { text: 'It works with “Kit Hire”, which the user has not added.' }; }],
    ['its recipe, while the yes is carried out', (w) => { w.owned.state.meanwhile = () => { w.owned.has('chase-again', 'Chase again', {}, []); }; }],
  ])('is left as it is, and the owner and the goal hear why: %s', async (_name, change) => {
    const w = stocked(); const { asked } = await says(w, { do: 'add', automation: 'Chase again', when: '0 9 * * 1-5', why: WHY });
    change(w); const dishes = w.owned.state.dishes.length; await answered(w, { asked });
    expect([w.owned.state.made, w.owned.state.dishes.length, w.owned.state.schedules.filter((one) => one.dish_id === 'dsh_made1'), links(w)]).toEqual([0, dishes, [], [['dsh_remind', undefined, undefined]]]);
    expect((await w.standing()).acts[0]).toMatchObject({ state: 'failed', note: NOT }); expect(w.trail().join('\n')).toContain(NOT);
  });

  it.each<[string, (w: World) => void]>([
    ['its settings', (w) => { w.owned.state.dishes = w.owned.state.dishes.map((one) => ({ ...one, config_overlay: { days_overdue: 3 } })); }],
    ['what may go without asking', (w) => { w.owned.state.allowed['remind-late'] = ['send an email']; }],
    ['its times', (w) => { w.owned.state.schedules = w.owned.state.schedules.map((one) => ({ ...one, cron_expression: '0 7 * * *' })); }],
    ['whether it is on', (w) => { w.owned.host.change('dsh_remind', { on: false }); }],
    ['it was deleted', (w) => { w.owned.state.dishes = []; w.owned.state.schedules = []; }],
  ])('is left as it is when it is one they have: %s', async (_name, change) => {
    const w = stocked(); const { asked } = await says(w, { do: 'change', automation: 'Remind late payers', settings: { tone: 'Firm' }, why: WHY });
    change(w); const before = JSON.stringify([w.owned.state.dishes, w.owned.state.schedules]); await answered(w, { asked });
    expect(JSON.stringify([w.owned.state.dishes, w.owned.state.schedules])).toBe(before); expect((await w.standing()).acts[0]).toMatchObject({ state: 'failed', note: expect.stringContaining('is not as it was when you were asked') });
  });

  it('a yes that could only be done in part is not done at all', async () => {
    const w = stocked(); const { asked } = await says(w, { do: 'add', automation: 'Chase again', when: '0 9 * * 1-5', why: WHY });
    w.owned.state.breaks = { at: 'times', error: new RpcError('invalid_request', 'A schedule could not be made', 400) }; await answered(w, { asked });
    expect([w.owned.state.dishes.length, w.owned.state.schedules.length, links(w).length]).toEqual([1, 1, 1]);
    expect((await w.standing()).acts[0]).toMatchObject({ state: 'failed', note: 'A schedule could not be made. Nothing was changed.' });
  });

  it('nothing is changed for a goal that is over', async () => {
    const w = stocked(); const { asked } = await says(w, { do: 'switch_off', automation: 'Remind late payers', why: WHY });
    await w.service.end('goal_00001', w.goal().revision); await w.answer(asked!, true);
    expect(dish(w, 'dsh_remind')!.enabled).toBe(true);
  });
});

describe('⛔ an automation in two goals (proof 3)', () => {
  const second = async (w: World, words = 'Nobody waits for an answer'): Promise<void> => {
    const goal = await w.service.save({ goal_id: 'goal_00002', revision: null, draft: { ...DRAFT, words, automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' } }] } });
    await w.service.start('goal_00002', goal.revision); await w.settled();
  };
  it('the approval names the other goal, and both keep what was changed and for whom', async () => {
    const w = stocked(); await second(w);
    const { asked } = await says(w, { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 14 }, why: WHY });
    expect(w.state.shown[0]!['Also serves']).toBe('Your goal “Nobody waits for an answer”');
    await w.answer(asked!, true);
    expect(w.store.trail('goal_00002', 50).map((entry) => entry.text)).toContain(`For your goal “${WORKS.words}”, you said yes to this: Change the automation “Remind late payers”: set “Days overdue” to 14.`);
    expect((await w.service.page('goal_00002')).automations[0]).toMatchObject({ also_serves: [WORKS.words] });
  });
  /** What another goal suggests, in a turn of its own. */
  const other = async (w: World, args: Record<string, unknown>): Promise<void> => {
    await w.service.save({ goal_id: 'goal_00002', revision: null, draft: { ...WORKS, words: 'Nobody waits for an answer' } }).then((goal) => w.service.start('goal_00002', goal.revision));
    let got: Called = {}; const turn: Turned = async ({ goal }, call) => { if (goal.goal_id === 'goal_00002') got = await call('goal.suggest', args); await call(...END); };
    w.state.turn = turn; await w.tick(); if (got.asked === undefined) { await w.service.tell('goal_00002', 'Go on.'); await w.tick(3_600_000); }
    expect(got).toHaveProperty('asked');
  };
  it('what the other goal last asked about it is said too, so two goals that pull it apart are seen', async () => {
    const w = stocked(); const first = await says(w, { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 14 }, why: WHY }); await w.answer(first.asked!, true);
    await other(w, { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 3 }, why: 'They wait too long.' });
    expect(w.state.shown.at(-1)).toMatchObject({ 'Days overdue': '3, instead of 14',
      'Also serves': `Your goal “${WORKS.words}”. On 1 January it asked you: Change the automation “Remind late payers”: set “Days overdue” to 14. You said yes.` });
  });
  it('so is what it asked when it added it, though it was only a ready-made one then', async () => {
    const w = stocked(); const first = await says(w, { do: 'add', automation: 'Chase again', settings: { days: 14 }, when: '0 9 * * 1-5', why: WHY }); await w.answer(first.asked!, true);
    await other(w, { do: 'add', automation: 'Chase again', settings: { days: 3 }, why: 'They wait too long.' });
    expect(w.state.shown.at(-1)).toMatchObject({ 'Days between': '3, instead of 14',
      'Also serves': `Your goal “${WORKS.words}”. On 1 January it asked you: Add the automation “Chase again”: set “Days between” to 14 and run it on weekdays at 9:00 AM. You said yes.` });
    expect(w.owned.state.made).toBe(1);
  });
  it('one that serves only a goal that is over, or one not started, is nobody else\'s', async () => {
    const w = stocked(); await second(w); await w.service.end('goal_00002', w.store.get('goal_00002')!.revision);
    await w.service.save({ goal_id: 'goal_00003', revision: null, draft: { ...DRAFT, words: 'Not started' } });
    await says(w, { do: 'change', automation: 'Remind late payers', settings: { days_overdue: 14 }, why: WHY }); expect(w.state.shown[0]).not.toHaveProperty('Also serves');
  });
});

describe('a scheduled prompt', () => {
  const asking = () => { const w = stocked(); w.owned.asksEvery('ps_1', 'Weekly owed', '0 9 * * 1'); w.state.automations['prompt:ps_1'] = { name: 'Weekly owed', on: true, stuck: [], waiting: [] }; return w; };
  it('is shown with its words, takes new times, and keeps its words', async () => {
    const w = asking(); const { asked } = await says(w, { do: 'add', automation: 'Weekly owed', when: '0 9 * * 1,4', why: WHY });
    expect(w.state.shown[0]).toMatchObject({ 'What it does': 'Asks Recued\'s AI: “Weekly owed, please.”', 'When it runs': 'Runs on Mondays and Thursdays at 9:00 AM. Before: runs on Mondays at 9:00 AM.', 'Uses AI': 'At each run' });
    await w.answer(asked!, true); expect(w.owned.state.prompts[0]).toMatchObject({ cron_expression: '0 9 * * 1,4', enabled: true, prompt: 'Weekly owed, please.' });
    expect(links(w)).toEqual([['dsh_remind', undefined, undefined], ['ps_1', WHY, undefined]]);
    expect((await says(w, { do: 'change', automation: 'Weekly owed', settings: { prompt: 'Say hello' }, why: WHY })).refused).toContain('Its words are the user\'s own');
  });
  it('⛔ whose new times went in and whose switch did not says exactly that', async () => {
    const w = asking(); w.owned.state.prompts = w.owned.state.prompts.map((one) => ({ ...one, enabled: false }));
    const { asked } = await says(w, { do: 'add', automation: 'Weekly owed', when: '0 9 * * 1,4', why: WHY });
    w.owned.state.breaks = { at: 'control', error: new RpcError('conflict', 'This prompt changed.', 409) }; await answered(w, { asked });
    expect((await w.standing()).acts[0]).toMatchObject({ state: 'failed', note: '“Weekly owed” has its new times, but the rest was not done. It changed meanwhile. Your goal looks at it again.' });
    expect(links(w)).toEqual([['dsh_remind', undefined, undefined]]);
  });
});

describe('at the goal\'s end (G6)', () => {
  const ended = async () => {
    const w = stocked(); const { asked } = await says(w, { do: 'add', automation: 'Chase again', when: '0 9 * * 1-5', why: WHY }); await w.answer(asked!, true);
    w.state.automations['dish:dsh_made1'] = { name: 'Chase again', on: true, stuck: [], waiting: [] };
    await w.service.end('goal_00001', w.goal().revision); return w;
  };
  it('its owner keeps what it switched on, or switches it off, once each', async () => {
    const kept = await ended(); await kept.service.keepAutomation('goal_00001', 'dish:dsh_made1', true);
    expect([dish(kept, 'dsh_made1')!.enabled, links(kept).at(-1), kept.trail().at(-1)]).toEqual([true, ['dsh_made1', WHY, undefined], 'You kept “Chase again” on.']);
    const off = await ended(); await off.service.keepAutomation('goal_00001', 'dish:dsh_made1', false);
    expect([dish(off, 'dsh_made1')!.enabled, off.trail().at(-1)]).toEqual([false, 'You switched off “Chase again”.']);
    await expect(off.service.keepAutomation('goal_00001', 'dish:dsh_made1', false)).rejects.toMatchObject({ code: 'conflict' });
  });
  it('⛔ never one they switched on themselves, nor while the goal still runs', async () => {
    const w = await ended(); await expect(w.service.keepAutomation('goal_00001', 'dish:dsh_remind', false)).rejects.toMatchObject({ code: 'conflict' }); expect(dish(w, 'dsh_remind')!.enabled).toBe(true);
    const runs = stocked(); const { asked } = await says(runs, { do: 'add', automation: 'Chase again', when: '0 9 * * 1-5', why: WHY }); await runs.answer(asked!, true);
    await expect(runs.service.keepAutomation('goal_00001', 'dish:dsh_made1', false)).rejects.toMatchObject({ code: 'conflict' }); expect(dish(runs, 'dsh_made1')!.enabled).toBe(true);
  });
  it.each([true, false])('a goal that ends by itself says that one still runs, and nothing of one that does not: %s', async (on) => {
    const w = stocked(); const { asked } = await says(w, { do: 'add', automation: 'Chase again', when: '0 9 * * 1-5', why: WHY }); await w.answer(asked!, true);
    w.state.automations['dish:dsh_made1'] = { name: 'Chase again', on, stuck: [], waiting: [] };
    await w.look(at('2027-02-01')); await w.settled(); const last = w.state.told.at(-1)!; expect(w.goal().state).toBe('ended');
    if (on) expect(last).toMatch(/One automation it suggested still runs\. Open the goal to keep it or switch it off\.$/u); else expect(last).not.toContain('still runs');
  });
  it('an edit of the goal keeps who switched it on', async () => {
    const w = stocked(); const { asked } = await says(w, { do: 'add', automation: 'Chase again', when: '0 9 * * 1-5', why: WHY }); await w.answer(asked!, true);
    const { revision, automations } = w.goal(); await w.service.save({ goal_id: 'goal_00001', revision, draft: { ...WATCH, words: 'Nobody owes us anything', automations: automations.map(goalAutomationDraftOf) } });
    expect([w.goal().words, links(w).at(-1)]).toEqual(['Nobody owes us anything', ['dsh_made1', WHY, true]]);
  });
});
