/** D-419 §5.5 — what a new day brings waits for the morning, and what happened just now does not (`goalQuiet`).
 *  ⛔ LIVE, 2026-12-24: a goal wrote to its owner's phone at 00:00:04 about a page of the afternoon before. */
import { describe, expect, it } from 'vitest';

import { GOAL_EMAIL_TOOL, GOAL_END_TOOL, GOAL_KEEP_TOOL, defaultQuietHoursPolicy, type GoalDraft, type QuietHoursPolicy } from '@recued/contracts';

import { goalQuiet } from '../goal-look.js';
import { DRAFT, OWN, TZ, WORKS, at, world as goalWorld, type Turned } from './goal-world.js';

const HOUR = 3_600_000;
const quietHours = (from: number, to: number, over: Partial<QuietHoursPolicy> = {}): QuietHoursPolicy =>
  ({ ...defaultQuietHoursPolicy(), enabled: true, from_minute: from * 60, to_minute: to * 60, ...over });
/** A goal's world whose nights are quiet as a server's are. */
const world = (policy: QuietHoursPolicy = defaultQuietHoursPolicy()): ReturnType<typeof goalWorld> => goalWorld({ quiet: (now) => goalQuiet(policy, now, TZ) });
const WAIT = { next: 'wait', then: 'Look who has paid.' };
/** Each turn keeps a list of its own, and ends as `end` says. */
const keeps = (one: ReturnType<typeof goalWorld>, end: Record<string, unknown> = WAIT): Turned => async (_turn, call) => {
  await call(GOAL_KEEP_TOOL, { title: `List ${String(one.state.turns.length)}`, text: 'x' }); await call(GOAL_END_TOOL, end);
};
const quota = (turns: number): GoalDraft => ({ ...WORKS, work: { ...WORKS.work!, quota: { turns, past: 'ask' } } });
const waits = { 'dish:dsh_remind': { name: 'Remind clients', on: true, stuck: [],
  waiting: [{ id: 'run_1', ask_id: 'ask_1', text: 'Send a reminder to Acme', since: at('2027-01-03', '10:00') }] } };

describe('D-419 §5.5 — when a goal keeps still', () => {
  it.each<[string, QuietHoursPolicy, string, boolean]>([
    ['with none set, midnight', defaultQuietHoursPolicy(), '00:00', true],
    ['with none set, a minute before 8', defaultQuietHoursPolicy(), '07:59', true],
    ['with none set, 8', defaultQuietHoursPolicy(), '08:00', false],
    ['with none set, the late evening', defaultQuietHoursPolicy(), '23:59', false],
    ['their own that begin in the evening', quietHours(22, 7), '22:00', true],
    ['their own that end before 8', quietHours(22, 7), '07:00', false],
    ['their own that end after 8', quietHours(22, 9), '08:30', true],
    ['⛔ somebody who sleeps by day, at night', quietHours(9, 17), '03:00', false],
    ['somebody who sleeps by day, by day', quietHours(9, 17), '10:00', true],
    ['⛔ their own that hold only approvals say nothing of messages', quietHours(22, 7, { applies_to: ['approval'] }), '03:00', true],
  ])('%s', (_when, policy, time, quiet) => { expect(goalQuiet(policy, at('2027-01-05', time), TZ)).toBe(quiet); });
});

describe('D-419 §5.5 — what a new day brings waits for the morning', () => {
  it('⛔ it falls behind in the morning, not at midnight, and its turn starts then', async () => {
    const one = world(); const { started, state, look } = one; state.turn = keeps(one); await started(WORKS); await one.tick();
    await look(at('2027-01-02', '08:30')); await look(at('2027-01-03', '08:30')); await one.settled();
    expect(state.turns).toHaveLength(1); const reads = state.reads.length;
    expect(await look(at('2027-01-04', '00:00'))).toEqual([]); expect(await look(at('2027-01-04', '07:30'))).toEqual([]); await one.settled();
    expect([state.turns.length, state.reads.length]).toEqual([1, reads]);
    expect(await look(at('2027-01-04', '08:30'))).toContain('Behind: it is at 3,000 EUR, and an even pace would be at 2,800 EUR.');
    await one.settled(); expect(state.turns).toHaveLength(2);
  });

  // Live, 2026-12-26: an email that had nothing to do with the goal ended a run at 2:34. Its number was read for that and held to
  // the new day, so the goal fell behind and an AI turn worked at 2:42, for a page that said what the evening's had said.
  it('⛔ a run that ends in the night has its number read, and judged by the day before: it falls behind in the morning', async () => {
    const one = world(); const { started, state, look, trail, service } = one; state.turn = keeps(one); await started(WORKS); await one.tick();
    for (const day of ['2027-01-02', '2027-01-03']) await look(at(day, '08:30'));
    await one.settled(); const reads = state.reads.length;
    state.automations['dish:dsh_remind'] = { ...state.automations['dish:dsh_remind']!, moved_at: at('2027-01-04', '02:34') };
    expect(await look(at('2027-01-04', '02:42'))).toEqual([]); await one.settled();
    expect([state.reads.length, state.turns.length]).toEqual([reads + 1, 1]);
    // An even pace is at 2,900 EUR on the 3rd and at 2,800 EUR on the 4th.
    expect((await service.page('goal_00001')).standing).toMatchObject({ kind: 'early', expected: 2_900 });
    // The morning reads the new day's, though the night's was read on the same date.
    await look(at('2027-01-04', '08:30')); await one.settled();
    expect([state.reads.length, state.turns.length]).toEqual([reads + 3, 2]);
    expect(trail()).toContain('Behind: it is at 3,000 EUR, and an even pace would be at 2,800 EUR.');
  });

  it('⛔ and so does a goal whose pace goes to what can still be reached, as the live one\'s did', async () => {
    const one = world(); const { started, state, look, trail, service } = one;
    state.turn = async (_turn, call) => { await call(GOAL_END_TOOL, { ...WAIT, out_of_reach: [{ amount: 1_200, why: 'Cove is closed until February.' }] }); };
    await started(WORKS); await one.tick(); state.read = { state: 'read', value: 2_500, unit: 'EUR', by: 'recipe' };
    for (const day of ['2027-01-09', '2027-01-10']) { await look(at(day, '08:30')); await one.settled(); }
    // An even pace to 1,200 EUR is at 2,520 EUR on the 10th and at 2,460 EUR on the 11th.
    const turns = state.turns.length;
    state.automations['dish:dsh_remind'] = { ...state.automations['dish:dsh_remind']!, moved_at: at('2027-01-11', '02:34') };
    await look(at('2027-01-11', '02:42')); await one.settled(); expect(state.turns).toHaveLength(turns);
    expect((await service.page('goal_00001')).standing).toMatchObject({ kind: 'on_track', expected: 2_520, at_best: { value: 1_200 } });
    await look(at('2027-01-11', '08:30')); await one.settled(); expect(state.turns).toHaveLength(turns + 1);
    expect(trail()).toContain('Behind: it is at 2,500 EUR, and an even pace to 1,200 EUR would be at 2,460 EUR.');
  });

  it('⛔ its last number is the morning\'s after its last day, also when one was read in the night between', async () => {
    const one = world(); const { started, state, look, goal } = one; state.turn = keeps(one); await started(WORKS); await one.tick();
    await look(at('2027-01-31', '08:30')); await one.settled(); const told = state.told.length;
    state.automations['dish:dsh_remind'] = { ...state.automations['dish:dsh_remind']!, moved_at: at('2027-02-01', '02:34') };
    await look(at('2027-02-01', '02:42')); await one.settled(); expect([goal().state, state.told.length]).toEqual(['running', told]);
    state.read = { state: 'read', value: 500, unit: 'EUR', by: 'recipe' };
    await look(at('2027-02-01', '08:30')); expect([goal().state, goal().ended_why]).toEqual(['ended', 'date']);
    expect(state.told.slice(told)).toEqual(['Everything clients owe us, paid by 31 January — Its date has passed. Still owed: 500 EUR, and the goal was 0 EUR.']);
  });

  it('⛔ what it prepared the afternoon before is told in the morning', async () => {
    const one = world(); const { started, state, service, tick } = one; state.turn = keeps(one); await started(WORKS); await tick();
    expect(state.told).toEqual([`${WORKS.words} — It prepared “List 1”.`]);
    await tick(6 * HOUR); await service.tell('goal_00001', 'Acme pays by card.'); await tick(); expect(state.turns).toHaveLength(2);
    state.now = at('2027-01-02', '00:00'); await tick(); state.now = at('2027-01-02', '07:59'); await tick(); expect(state.told).toHaveLength(1);
    state.now = at('2027-01-02', '08:00'); await tick();
    expect(state.told.slice(1)).toEqual([`${WORKS.words} — It prepared “List 2”.`]);
  });

  it('⛔ a step that goes on waiting is reminded of each morning, not each midnight', async () => {
    const { started, state, look } = world(); await started(); state.automations = waits as never;
    await look(at('2027-01-04', '10:30')); expect(state.told).toHaveLength(1);
    await look(at('2027-01-05', '00:00')); await look(at('2027-01-05', '07:00')); expect(state.told).toHaveLength(1);
    await look(at('2027-01-05', '08:00')); expect(state.told).toHaveLength(2);
  });

  it('⛔ its question to the owner comes in the morning of the day they chose', async () => {
    const { started, state, look } = world(); await started(OWN, 4);
    // 4 January 2027 is a Monday.
    await look(at('2027-01-04', '00:00')); await look(at('2027-01-04', '07:00')); expect(state.questions).toEqual([]);
    await look(at('2027-01-04', '08:00')); expect(state.questions).toEqual(['goal_00001']);
  });

  it.each<[string, QuietHoursPolicy, string, string]>([
    ['no quiet hours', defaultQuietHoursPolicy(), '07:30', '08:30'], ['⛔ quiet hours of their own', quietHours(22, 10), '09:30', '10:30'],
  ])('⛔ its last day is over: it ends in the morning, and says so then, with %s', async (_which, policy, still, morning) => {
    const { started, state, look, goal, service } = world(policy); await started();
    await look(at('2027-01-31', '12:00'));
    // A run that counts ended in the night, so its last number is known already.
    state.records = { 'recued-core.invoice-book': 1 }; state.read = { state: 'read', value: 400, unit: 'EUR', by: 'recipe' };
    expect(await look(at('2027-02-01', '02:00'))).toEqual(['Still owed: from 3,000 EUR to 400 EUR.']);
    expect((await service.page('goal_00001')).standing.kind).toBe('over');
    await look(at('2027-02-01', still)); expect([goal().state, state.told]).toEqual(['running', []]);
    await look(at('2027-02-01', morning)); expect([goal().state, goal().ended_why]).toEqual(['ended', 'date']); expect(state.told).toHaveLength(1);
  });

  it('⛔ reached in the night: its page says so at once, nothing more is worked on, and it ends in the morning', async () => {
    const one = world(); const { started, state, look, goal, service } = one;
    state.turn = async (_turn, call) => { await call(GOAL_EMAIL_TOOL, { to: 'pay@acme.example', subject: 'Your invoice', text: 'When do you pay?' }); await call(GOAL_END_TOOL, WAIT); };
    await started(WORKS); await one.tick(); expect([state.turns.length, state.own.length]).toEqual([1, 1]);
    state.records = { 'recued-core.invoice-book': 1 }; state.read = { state: 'read', value: 0, unit: 'EUR', by: 'recipe' };
    expect(await look(at('2027-01-10', '02:00'))).toContain('Still owed: from 3,000 EUR to 0 EUR.'); await one.settled();
    expect((await service.page('goal_00001')).standing.kind).toBe('reached');
    expect([goal().state, state.turns.length, state.told]).toEqual(['running', 1, []]);
    await look(at('2027-01-10', '08:30')); expect([goal().state, goal().ended_why, state.told.length]).toEqual(['ended', 'reached', 1]);
  });

  it('a check that comes due in the night waits for the morning', async () => {
    const one = world(); const { started, state, look } = one; state.turn = keeps(one, { ...WAIT, until: '2027-01-02T03:00' }); await started(WORKS); await one.tick();
    await look(at('2027-01-02', '03:30')); await one.settled(); expect(state.turns).toHaveLength(1);
    await look(at('2027-01-02', '08:30')); await one.settled(); expect(state.turns).toHaveLength(2);
  });
});

describe('D-419 §5.9 — its quota runs from morning to morning', () => {
  it('⛔ a turn that waited past it starts in the morning, not at midnight', async () => {
    const one = world(); const { started, state, tick, standing } = one; state.turn = keeps(one, { next: 'work', then: 'The next one' }); await started(quota(1)); await tick();
    expect([state.turns.length, state.goOn]).toEqual([1, ['2027-01-01']]);
    state.now = at('2027-01-02', '00:00'); await tick(); state.now = at('2027-01-02', '07:59'); await tick();
    expect(state.turns).toHaveLength(1); expect(await standing()).toMatchObject({ held_back: 'quota', turns_today: 1, turns_allowed: 1 });
    state.now = at('2027-01-02', '08:00'); await tick(); expect(state.turns).toHaveLength(2);
    expect(await standing()).toMatchObject({ turns_today: 1 });
  });

  it('their yes in the night to the question of that day lets it go on at once', async () => {
    const one = world(); const { started, state, tick, service } = one; state.turn = keeps(one, { next: 'work', then: 'The next one' }); await started(quota(1)); await tick();
    state.now = at('2027-01-02', '00:30'); await service.goOn('goal_00001', true, '2027-01-01'); await tick(); expect(state.turns).toHaveLength(2);
    // From its page, which names no day.
    await service.goOn('goal_00001', true); await tick(); expect(state.turns).toHaveLength(3);
  });

  it('⛔ quiet hours that begin in the evening leave that evening to its own day', async () => {
    const one = world(quietHours(22, 7)); const { started, state, tick, standing } = one; state.turn = keeps(one); await started(quota(2)); await tick();
    state.now = at('2027-01-02', '12:00'); await tick(); state.now = at('2027-01-02', '22:30'); expect(await standing()).toMatchObject({ turns_today: 0 });
    state.now = at('2027-01-03', '06:59'); expect(await standing()).toMatchObject({ turns_today: 0 });
    // Nor does the quiet morning of somebody who sleeps by day belong to the day before.
    const other = world(quietHours(9, 17)); other.state.turn = keeps(other); await other.started(quota(2)); await other.tick(); expect(await other.standing()).toMatchObject({ turns_today: 1 });
    other.state.now = at('2027-01-02', '10:00'); expect(await other.standing()).toMatchObject({ turns_today: 0 });
  });
});

describe('D-419 §5.5 — what happened just now does not wait', () => {
  it('⛔ what its owner tells it in the night starts a turn at once', async () => {
    const one = world(); const { started, state, tick, service } = one; state.turn = keeps(one); await started(WORKS); await tick();
    state.now = at('2027-01-02', '02:00'); await service.tell('goal_00001', 'Acme pays by card.'); await tick(); expect(state.turns).toHaveLength(2);
  });

  it('⛔ a payment written down in the night is read at once, and starts a turn while something it asked waits', async () => {
    const one = world(); const { started, state, look } = one;
    state.turn = async (_turn, call) => { if (state.turns.length === 1) await call(GOAL_EMAIL_TOOL, { to: 'pay@acme.example', subject: 'Your invoice', text: 'When do you pay?' }); await call(GOAL_END_TOOL, WAIT); };
    await started(WORKS); await one.tick();
    state.records = { 'recued-core.invoice-book': 1 }; state.read = { state: 'read', value: 1_000, unit: 'EUR', by: 'recipe' };
    expect(await look(at('2027-01-02', '02:00'))).toContain('Still owed: from 3,000 EUR to 1,000 EUR.'); await one.settled(); expect(state.turns).toHaveLength(2);
  });

  it('a goal that has no number yet is not left without one until the morning', async () => {
    const { started, state, look } = world(); state.now = at('2027-01-02', '01:00'); await started(); expect(state.reads).toHaveLength(1);
    await look(at('2027-01-02', '02:30')); expect(state.reads).toHaveLength(1);
  });
});
