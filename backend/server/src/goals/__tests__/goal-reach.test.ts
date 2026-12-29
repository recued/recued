/** D-419 §5.2 — how near a goal can still come: its AI says what cannot come in time and why, the server adds it up, and its
 *  owner sees that first (`goal-reach.ts`). The model is told here, by the calls it would make. */
import { describe, expect, it } from 'vitest';

import {
  GOAL_END_TOOL, GOAL_KEEP_TOOL, GOAL_OUT_OF_REACH_MAX, GOAL_RECORD_TOOL, GOAL_WHY_MAX, goalAtBestText, goalStandingLabel,
  type Goal, type GoalDraft, type GoalOutOfReach, type GoalStanding,
} from '@recued/contracts';

import { cameAfterAll, goalAtBest, namesAmount, readOutOfReach, readsAmount, withAtBest, wrongWayRound } from '../goal-reach.js';
import { goalStanding } from '../goal-standing.js';
import { DRAFT, OWN, TZ, WORKS, YES_NO, at, world as goalWorld, type Turned } from './goal-world.js';

const HOUR = 3_600_000;
const world = (...from: Parameters<typeof goalWorld>): ReturnType<typeof goalWorld> => {
  const one = goalWorld(...from); one.state.onRead = () => { one.state.now += 1_000; }; return one;
};
const goalOf = (draft: GoalDraft, over: Partial<Goal> = {}): Goal => ({ work: WORKS.work, ...draft, goal_id: 'goal_00001', revision: 1, state: 'running', created_at: 0, updated_at: 0, ...over }) as unknown as Goal;
const OWED = goalOf(DRAFT); const SIGN = goalOf(OWN); const YES = goalOf(YES_NO);
const stands = (value: number, over: Partial<GoalStanding> = {}): GoalStanding => ({ kind: 'on_track', days_left: 22, now: { value, unit: 'EUR', at: 0 }, ...over });
const BOLT: GoalOutOfReach = { amount: 800, why: 'Bolt agreed to pay on 15 February.' };
const COVE: GoalOutOfReach = { amount: 1_200, why: 'Cove is closed until 8 February.' };
/** An amount that stands in nothing a turn read. */
const NOWHERE = (): boolean => false;

describe('D-419 §5.2 — the sum of what cannot come in time', () => {
  it.each<[string, Goal, GoalStanding, readonly GoalOutOfReach[] | undefined, ReturnType<typeof goalAtBest>]>([
    ['what is owed comes down to it', OWED, stands(3_000), [BOLT, COVE], { value: 2_000, why: [COVE.why, BOLT.why] }],
    ['what is counted up gets that much less far', SIGN, stands(4, { now: { value: 4, at: 0 } }), [{ amount: 3, why: 'Three of them decide in March.' }], { value: 7, why: ['Three of them decide in March.'] }],
    ['a yes or no has no amount', YES, { kind: 'open', days_left: 22 }, [{ why: 'The jury meets in March.' }], { why: ['The jury meets in March.'] }],
    ['cents add up to cents', OWED, stands(3_000), [{ amount: 0.1, why: 'a' }, { amount: 0.2, why: 'b' }], { value: 0.3, why: ['b', 'a'] }],
    ['a number that was not read yet', OWED, { kind: 'unread', days_left: 22 }, [BOLT], { value: 800, why: [BOLT.why] }],
    ['where only that is left', OWED, stands(800), [BOLT], { value: 800, why: [BOLT.why] }],
    ['⛔ nothing once the number is nearer: what was said did not hold', OWED, stands(799), [BOLT], undefined],
    ['⛔ nothing for one that is reached', OWED, stands(0, { kind: 'reached' }), [BOLT], undefined],
    ['⛔ nothing for one whose date has passed', OWED, stands(3_000, { kind: 'over', days_left: 0 }), [BOLT], undefined],
    ['nothing when all of it can come', OWED, stands(3_000), [], undefined],
    ['nothing when no turn spoke of it', OWED, stands(3_000), undefined, undefined],
    ['⛔ nothing for one that only watches now', goalOf(DRAFT, { work: undefined }), stands(3_000), [BOLT], undefined],
    ['⛔ nothing for one that ended', goalOf(DRAFT, { state: 'ended' }), stands(3_000), [BOLT], undefined],
  ])('%s', (_name, goal, standing, said, best) => { expect(goalAtBest(goal, standing, said)).toEqual(best); });

  it('is said in one sentence, with why, and as many reasons as fit', () => {
    const text = (goal: Goal, standing: GoalStanding, said: readonly GoalOutOfReach[]): string => goalAtBestText(goal, { ...standing, at_best: goalAtBest(goal, standing, said)! }, '31 January');
    expect(text(OWED, stands(3_000), [BOLT, { amount: 1, why: 'And one euro' }])).toBe('At best it comes down to 801 EUR by 31 January, not to 0 EUR. Bolt agreed to pay on 15 February. And one euro.');
    expect(text(SIGN, stands(4, { now: { value: 4, at: 0 } }), [{ amount: 3, why: 'Three of them decide in March.' }])).toBe('At best it gets to 7 by 31 January, not to 10. Three of them decide in March.');
    expect(text(YES, { kind: 'open', days_left: 22 }, [{ why: 'The jury meets in March.' }])).toBe('It can\'t be a yes by 31 January. The jury meets in March.');
    expect(text(OWED, stands(3_000), [5, 4, 3, 2, 1].map((amount) => ({ amount, why: `Reason ${String(amount)}.` })))).toBe('At best it comes down to 15 EUR by 31 January, not to 0 EUR. Reason 5. Reason 4. Reason 3. And 2 more.');
    expect(goalAtBestText(OWED, stands(3_000), '31 January')).toBe('');
  });

  it('⛔ is what its pace goes to: one that is as far as it can be by now is not behind', () => {
    const paced = (goal: Goal, said: readonly GoalOutOfReach[] | undefined, ...read: readonly (readonly [string, number])[]): Pick<GoalStanding, 'kind' | 'expected' | 'at_best'> => {
      const last = at(read.at(-1)![0], '18:00');
      const { kind, expected, at_best } = withAtBest(goal, goalStanding(goal, read.map(([on, value]) => ({ at: at(on), state: 'read', value, by: 'recipe' })), last, TZ), said, TZ);
      return { kind, ...(expected !== undefined ? { expected } : {}), ...(at_best !== undefined ? { at_best } : {}) };
    };
    // Live, Christmas 2026: 5,240 on the 23rd, 4,610 since, 3,025 of it out of reach by the 27th.
    const shop = goalOf(DRAFT, { target_on: '2026-12-27' }); const away: readonly GoalOutOfReach[] = [{ amount: 2_400, why: 'Closed.' }, { amount: 625, why: 'In January.' }]; const best = { value: 3_025, why: ['Closed.', 'In January.'] };
    const read: readonly (readonly [string, number])[] = [['2026-12-23', 5_240], ['2026-12-25', 4_610]];
    expect(paced(shop, undefined, ...read)).toEqual({ kind: 'behind', expected: 3_930 });
    expect(paced(shop, away, ...read)).toEqual({ kind: 'on_track', expected: 4_686.25, at_best: best });
    expect(paced(shop, away, ...read, ['2026-12-26', 4_610])).toEqual({ kind: 'behind', expected: 4_132.5, at_best: best });
    // With only that left, nothing more can come: it is where it can be, on its last day too.
    expect(paced(shop, away, ...read, ['2026-12-27', 3_025])).toEqual({ kind: 'on_track', expected: 3_578.75, at_best: best });
    // Counted up, and too soon to tell; and a yes or no, or a number nobody has read yet, has no pace.
    const three: readonly GoalOutOfReach[] = [{ amount: 3, why: 'Three of them decide in March.' }];
    expect(paced(SIGN, three, ['2027-01-01', 1], ['2027-01-16', 3])).toMatchObject({ kind: 'behind', at_best: { value: 7 } });
    expect(paced(SIGN, three, ['2027-01-01', 1], ['2027-01-16', 4])).toMatchObject({ kind: 'on_track', expected: 3.8 });
    expect(paced(SIGN, undefined, ['2027-01-01', 1], ['2027-01-16', 4])).toMatchObject({ kind: 'behind', expected: 5.2 });
    expect(paced(SIGN, three, ['2027-01-01', 1], ['2027-01-02', 1])).toMatchObject({ kind: 'early', at_best: { value: 7 } });
    expect(withAtBest(YES, { kind: 'open', days_left: 22 }, [{ why: 'In March.' }], TZ)).toEqual({ kind: 'open', days_left: 22, at_best: { why: ['In March.'] } });
    expect(withAtBest(OWED, { kind: 'unread', days_left: 22 }, [BOLT], TZ)).toEqual({ kind: 'unread', days_left: 22, at_best: { value: 800, why: [BOLT.why] } });
  });

  it('is what the goal\'s label says, in place of its pace', () => {
    const at_best = { value: 800, why: [BOLT.why] };
    expect([goalStandingLabel(OWED, stands(3_000, { at_best })), goalStandingLabel(OWED, stands(3_000, { kind: 'behind', at_best })), goalStandingLabel(OWED, stands(3_000)),
      goalStandingLabel(YES, { kind: 'open', at_best: { why: ['x'] } }), goalStandingLabel(OWED, stands(0, { kind: 'reached', at_best }))])
      .toEqual(['Can\'t be fully reached', 'Can\'t be fully reached', 'On track', 'Can\'t be reached in time', 'Reached']);
  });

  it.each<[string, unknown, Goal, GoalStanding, ReturnType<typeof readOutOfReach>]>([
    ['as it is given', [BOLT, COVE], OWED, stands(3_000), { said: [BOLT, COVE] }],
    ['nothing in the way', [], OWED, stands(3_000), { said: [] }],
    ['an amount of nothing is nothing in the way', [{ amount: 0, why: 'All can come.' }], OWED, stands(3_000), { said: [] }],
    ['an amount in quotes', [{ amount: '800', why: ` ${BOLT.why} ` }], OWED, stands(3_000), { said: [BOLT] }],
    ['a yes or no keeps only why', [{ amount: 1, why: 'The jury meets in March.' }], YES, { kind: 'open', days_left: 22 }, { said: [{ why: 'The jury meets in March.' }] }],
    ['all that is left', [{ amount: 3_000, why: 'x' }], OWED, stands(3_000), { said: [{ amount: 3_000, why: 'x' }] }],
    ['with no number to hold it against', [COVE], OWED, { kind: 'unread', days_left: 22 }, { said: [COVE] }],
    ['⛔ not spoken of is not "nothing": what was said before stands', undefined, OWED, stands(3_000), {}],
    ['⛔ more than is left', [BOLT, COVE], OWED, stands(1_500), { problem: 'out_of_reach adds up to 2,000 EUR, and only 1,500 EUR is left to come. Name only what is part of that.' }],
    ['⛔ no list', 'Bolt', OWED, stands(3_000), { problem: 'Give out_of_reach as a list: [] when all that is left can still come in time.' }],
    ['⛔ no reason', [{ amount: 800 }], OWED, stands(3_000), { problem: 'Say in each part of out_of_reach why it cannot come in time.' }],
    ['⛔ a reason too long to read', [{ amount: 800, why: 'x'.repeat(GOAL_WHY_MAX + 1) }], OWED, stands(3_000), { problem: `Keep each why in out_of_reach to ${String(GOAL_WHY_MAX)} characters.` }],
    ...([undefined, 'much', -5, Number.NaN] as const).map((amount): [string, unknown, Goal, GoalStanding, ReturnType<typeof readOutOfReach>] => [`⛔ no amount: ${String(amount)}`, [{ ...(amount !== undefined ? { amount } : {}), why: 'x' }], OWED, stands(3_000),
      { problem: 'Say in each part of out_of_reach how much of what is left it is, as a number, such as 800.' }]),
    ['⛔ too many', Array.from({ length: GOAL_OUT_OF_REACH_MAX + 1 }, () => ({ amount: 1, why: 'x' })), OWED, stands(3_000), { problem: `Give at most ${String(GOAL_OUT_OF_REACH_MAX)} parts in out_of_reach: put the smallest together.` }],
  ])('reads what a turn says: %s', (_name, raw, goal, standing, read) => { expect(readOutOfReach(raw, goal, standing)).toEqual(read); });

  it.each<[string, number, boolean]>([
    ['is 2,690 USD.', 2_690, true], ['2.690,00 €', 2_690, true], ['2 690 kr', 2_690, true], ['2690, then', 2_690, true], ['1,234,567', 1_234_567, true], ['2.690,50', 2_690.5, true], ['2,690.5', 2_690.5, true],
    ['12,690', 2_690, false], ['2,690,480', 2_690, false], ['2,690.50', 2_690, false], ['2,6901', 2_690, false], ['1,320', 320, false],
  ])('finds an amount however a page writes it: %s', (text, value, named) => { expect(namesAmount(text, value)).toBe(named); });
  it('looks for it only where an AI was seen to take it for the sum, and where it is no day or count', () => {
    const texts = ['The most it can come down to is 2,200 EUR, on the 40th.'];
    expect([wrongWayRound(OWED, stands(3_000), 800, texts, NOWHERE), wrongWayRound(OWED, stands(3_000), 900, texts, NOWHERE), wrongWayRound(OWED, stands(3_000), 800, [], NOWHERE),
      wrongWayRound(OWED, stands(3_000), undefined, texts, NOWHERE), wrongWayRound(OWED, stands(840), 800, texts, NOWHERE), wrongWayRound(OWED, { kind: 'unread', days_left: 22 }, 800, texts, NOWHERE),
      wrongWayRound(SIGN, stands(3_000), 800, texts, NOWHERE)]).toEqual([2_200, undefined, undefined, undefined, undefined, undefined, undefined]);
  });
  // Live, 2026-12-26: with one payment left that could still come, 625 USD was both that client's half and the figure. Four pages
  // that told their owner to look for it in the bank were stopped, and three of them lost it.
  it('⛔ leaves an amount alone that the turn read somewhere: it is somebody\'s, and no sum of its AI\'s', () => {
    const page = ['Check your bank for Acme’s 2,200 EUR and mark it against INV-2036.'];
    expect(wrongWayRound(OWED, stands(3_000), 800, page, (amount) => amount === 2_200)).toBeUndefined();
    expect(wrongWayRound(OWED, stands(3_000), 800, page, (amount) => amount === 1_250)).toBe(2_200);
  });
  it.each<[string, unknown, boolean]>([
    ['a number, however deep', { output: { rows: [{ invoice: 'INV-2036', outstanding_2dp: 2_200.5 }] } }, true],
    ['as a book writes it', { outstanding: '2200.5000' }, true],
    ['in a client\'s email', { body: 'Hi Robin,\nI have paid 2.200,50 of INV-2036 today.' }, true],
    ['in a task it gave', { tasks_you_gave: [{ task: 'Look in the bank for Acme’s 2,200.50 EUR' }] }, true],
    ['as part of what cannot come', { you_said_cannot_come_in_time: [{ amount: '2,200.50 EUR', why: 'In March.' }] }, true],
    ['⛔ in the goal\'s own note, its list of pages, or its trail', { note_from_your_last_turn: { then: 'At most 2,200.50 EUR' }, results_you_kept: [{ title: 'At most 2,200.50 EUR' }], lately: ['It prepared “At most 2,200.50 EUR”.'] }, false],
    ['⛔ another amount', { outstanding: '2200.0000', total: 22_005, body: 'I have paid 200.50 of 12,200.50.' }, false],
    ['⛔ the number of an invoice', { body: 'INV-2200.50' }, false], ['⛔ nothing', null, false],
  ])('finds an amount in what was read: %s', (_name, read, found) => { expect(readsAmount(read, 2_200.5)).toBe(found); });
  // Live, 2026-12-24: "three payments can still reach you …: 625 USD, 640 USD and 320 USD — 1,585 USD in all" was right, was
  // stopped, and its AI took it out of the page.
  it.each<[string, string, boolean]>([
    ['the parts before it', 'Of that, two payments can still reach you by Saturday 26 December: Acme’s 1,250 EUR and Cove’s 950 EUR — 2,200 EUR in all.', false],
    ['the parts after it, with the numbers of their invoices', '2.200,00 € können noch kommen: 1.250,00 € für INV-2031 und 950 € für INV-2033.', false],
    ['parts with cents', '1 500 + 400,50 + 299,50 = 2 200 kr.', false],
    ['⛔ no parts', 'With Bolt out, the most it can come down to is 2,200 EUR.', true],
    ['⛔ the parts of something else, in the sentence before', '**It is 800 + 1,250 + 950 = 3,000 EUR.** The most it can come down to is 2,200 EUR.', true],
    ['⛔ amounts that add up to something else', 'Of 3,000 EUR Acme owes 1,250 EUR and Bolt 800 EUR, so it comes down to 2,200 EUR.', true],
    ['⛔ nothing beside it is no part', 'It comes down to 2,200 EUR, not 0, by the end.', true],
    ['⛔ nothing before it is no part', 'Not to 0 EUR but to 2,200 EUR.', true],
    ['⛔ right in one sentence, and the wrong way round in the next', 'Acme’s 1,250 and Cove’s 950 make 2,200 EUR. So it comes down to 2,200 EUR.', true],
  ])('leaves a sentence alone that has the parts beside their sum: %s', (_name, text, wrong) => { expect(wrongWayRound(OWED, stands(3_000), 800, [text], NOWHERE)).toBe(wrong ? 2_200 : undefined); });

  it('knows a number that moved by as much as one part: it may have come after all', () => {
    expect([cameAfterAll(OWED, [BOLT, COVE], 3_000, 2_200), cameAfterAll(OWED, [BOLT, COVE], 3_000, 2_201), cameAfterAll(OWED, [BOLT], 2_200, 3_000), cameAfterAll(OWED, undefined, 3_000, 0),
      cameAfterAll(SIGN, [{ amount: 3, why: 'x' }], 4, 7), cameAfterAll(SIGN, [{ amount: 3, why: 'x' }], 7, 4), cameAfterAll(YES, [{ why: 'x' }], 0, 1)]).toEqual([true, false, false, false, true, false, false]);
  });
});

/** Waits over a night and a half, so that a day can pass without a turn. */
const ends = (out_of_reach?: unknown): Record<string, unknown> => ({ next: 'wait', then: 'See who has paid', waiting_for: 'Acme to answer', until: '2027-01-07', ...(out_of_reach !== undefined ? { out_of_reach } : {}) });
const says = (out_of_reach?: unknown): Turned => async (_turn, call) => { await call(GOAL_END_TOOL, ends(out_of_reach)); };
const FEB = 'Bolt agreed to pay on 15 February.';
const TOP = `At best it comes down to 800 EUR by 31 January, not to 0 EUR. ${FEB}`;

describe('D-419 §5.2 — a goal that cannot be fully reached', () => {
  it('its page and its list say how near it can come and why, its trail says when that was seen, and its owner hears it once', async () => {
    const { started, state, tick, service, trail } = world(); state.turn = says([BOLT]);
    await started(WORKS); await tick();
    expect((await service.page('goal_00001')).standing).toMatchObject({ kind: 'early', at_best: { value: 800, why: [FEB] } });
    expect((await service.list())[0]!.standing.at_best).toEqual({ value: 800, why: [FEB] });
    expect(trail().slice(-2)).toEqual([TOP, 'It worked, and left nothing new.']);
    expect(state.told).toEqual([`${WORKS.words} — ${TOP}`]);
    // The next turn says it in other words, and one more cannot come: the page says so, and nobody is called again.
    state.turn = says([{ amount: 800, why: 'Bolt pays in February' }]); await service.tell('goal_00001', 'Acme is slow.'); await tick();
    expect(trail().slice(-2)).toEqual(['You told it: “Acme is slow.”', 'It worked, and left nothing new.']);
    state.turn = says([BOLT, COVE]); await service.tell('goal_00001', 'Cove is closed.'); await tick();
    expect((await service.page('goal_00001')).standing.at_best).toEqual({ value: 2_000, why: [COVE.why, FEB] });
    expect(trail().at(-2)).toBe(`At best it comes down to 2,000 EUR by 31 January, not to 0 EUR. ${COVE.why} ${FEB}`);
    expect(state.told).toHaveLength(1);
  });

  it('⛔ a turn that does not speak of it, or that ended without its end, takes nothing back; one that says nothing is in the way does', async () => {
    const { started, state, tick, service, trail } = world(); const best = async (): Promise<unknown> => (await service.page('goal_00001')).standing.at_best?.value;
    state.turn = says([BOLT]); await started(WORKS); await tick();
    state.turn = says(); await service.tell('goal_00001', 'One.'); await tick(); expect(await best()).toBe(800);
    state.turn = () => ({ kind: 'answered', text: 'Done.' }); await service.tell('goal_00001', 'Two.'); await tick(); expect(await best()).toBe(800);
    state.turn = () => ({ kind: 'failed' }); await service.tell('goal_00001', 'Three.'); await tick(); expect(await best()).toBe(800);
    state.turn = says([]); await tick(2 * HOUR); expect(await best()).toBeUndefined();
    expect(trail().slice(-2)).toEqual(['By what it read since, all of it can still come in time.', 'It worked, and left nothing new.']);
    // Nothing to take back: nothing said.
    await service.tell('goal_00001', 'Four.'); await tick(); expect(trail().slice(-2)).toEqual(['You told it: “Four.”', 'It worked, and left nothing new.']);
    // It comes up again: on its page, and not on the phone a second time.
    state.turn = says([BOLT]); await service.tell('goal_00001', 'Five.'); await tick();
    expect(await best()).toBe(800); expect(state.told.filter((one) => one.includes('At best'))).toHaveLength(1);
  });

  it('its owner is told outside their quiet hours, in one message with what it prepared', async () => {
    const { started, state, tick } = world(); state.quiet = true;
    state.turn = async (_turn, call) => {
      await call(GOAL_KEEP_TOOL, { title: 'Who owes what', text: '- Bolt: 800 EUR' }); await call(GOAL_END_TOOL, ends([BOLT]));
    };
    await started(WORKS); await tick(); await tick(HOUR); expect(state.told).toEqual([]);
    state.quiet = false; await tick(HOUR); await tick(HOUR);
    expect(state.told).toEqual([`${WORKS.words} — ${TOP} It prepared “Who owes what”.`]);
  });

  it('⛔ what no longer holds by the morning is not told', async () => {
    const { started, state, tick, service } = world(); state.quiet = true;
    state.turn = says([BOLT]); await started(WORKS); await tick();
    state.turn = says([]); await service.tell('goal_00001', 'Bolt paid.'); await tick();
    state.quiet = false; await tick(HOUR); expect(state.told).toEqual([]);
  });

  it('the turns after it are given the sum with the number, and what was said in their record', async () => {
    const { started, state, tick, service } = world(); const records: Record<string, unknown>[] = [];
    state.turn = async (_turn, call) => { records.push((await call(GOAL_RECORD_TOOL)).result!); await call(GOAL_END_TOOL, ends([BOLT])); };
    await started(WORKS); await tick(); await service.tell('goal_00001', 'Acme is slow.'); await tick();
    const [first, second] = state.turns.map((turn) => turn.message);
    expect(first).not.toContain('At best'); expect(records[0]).not.toHaveProperty('you_said_cannot_come_in_time');
    expect(second).toContain('At best it still comes down to 800 EUR by then, not to 0 EUR: Recued added up what you said cannot come in time, which is in the record, and says so at the top of the goal\'s page.');
    // ⛔ Whom it is about is in the record alone, whose people reach the model as every result's do (D-412).
    expect(second).not.toContain('Bolt'); expect(records[1]).toMatchObject({ you_said_cannot_come_in_time: [{ amount: '800 EUR', why: FEB }] });
  });

  it('⛔ what it said cannot come is out of its pace: it does not wake for falling behind a number it cannot reach', async () => {
    const { started, state, tick, look, service, trail } = world(); state.turn = says([BOLT, COVE]); await started(WORKS); await tick();
    const reads = (value: number): void => { state.read = { state: 'read', value, unit: 'EUR', by: 'recipe' }; };
    // An even pace to 0 has it at 2,100 as the 11th begins, and one to the 2,000 that can still be reached at 2,700.
    reads(2_650); for (const day of ['2027-01-07', '2027-01-11']) { await look(at(day)); await tick(); }
    expect(trail().filter((line) => /^(?:Behind|It caught up)/u.test(line))).toEqual([]);
    expect((await service.page('goal_00001')).standing).toMatchObject({ kind: 'on_track', expected: 2_700, at_best: { value: 2_000 } });
    await service.tell('goal_00001', 'Acme is slow.'); await tick();
    expect(state.turns.at(-1)!.message).toContain(' It is 2,650 EUR now. At best it still comes down to 2,000 EUR by then, not to 0 EUR: Recued added up what you said cannot come in time,'
      + ' which is in the record, and says so at the top of the goal\'s page. An even pace to that would be at 2,700 EUR now, so it is on track.');
    // Behind that, it wakes.
    const turns = state.turns.length; await look(at('2027-01-16')); await tick();
    expect(trail()).toContain('Behind: it is at 2,650 EUR, and an even pace to 2,000 EUR would be at 2,533.33 EUR.');
    expect(state.turns).toHaveLength(turns + 1); expect(state.turns.at(-1)!.message).toContain(' An even pace to that would be at 2,533.33 EUR now, so it is behind.');
  });

  it('⛔ a page that has what can still come in, which its AI takes for how near the goal can come, is looked at once before the turn ends', async () => {
    const { started, state, tick, service, standing } = world(); const said: unknown[] = [];
    const turn = (text: string | undefined, ...parts: readonly GoalOutOfReach[]): Turned => async (_turn, call) => {
      if (text !== undefined) await call(GOAL_KEEP_TOOL, { title: 'Who owes what', text });
      for (const _ of [1, 2]) { const out = await call(GOAL_END_TOOL, ends(parts)); said.push(out.refused ?? out.result); }
    };
    const next = async (told: string, one: Turned): Promise<unknown> => { said.length = 0; state.turn = one; state.now += 60_000; await service.tell('goal_00001', told); await tick(); return said[0]; };
    state.turn = turn('With Bolt out, the most it can come down to is 2,200 EUR.', BOLT); await started(WORKS); await tick();
    const WRONG = 'Not ended yet. What you kept in this turn has 2,200 EUR in it. That is what can still come in, not how near the goal can come: that is 800 EUR, and Recued says so at the top of the goal\'s page.'
      + ' If what you kept says how near the goal can come, take that sentence out with goal.keep_result. Then end the turn again.';
    // Once in a turn: a page may name that amount and be right.
    expect(said).toEqual([WRONG, { ended: true }]); expect((await standing()).pointer).toMatchObject({ next: 'wait' });
    // A later turn that writes it again is told again, and one whose page does not name it ends.
    expect(await next('One.', turn('At most 2.200,00 EUR.', BOLT))).toBe(WRONG);
    expect(await next('Two.', turn('Bolt: 800 EUR. Acme: 1,000 EUR.', BOLT))).toEqual({ ended: true });
    // Of the pages, only what this turn kept: here none, and an earlier one has it.
    await next('Three.', turn('At most 2,200 EUR.', BOLT)); expect(await next('Four.', turn(undefined, BOLT))).toEqual({ ended: true });
    // Nothing is out of reach: the amount says nothing wrong.
    expect(await next('Five.', turn('At most 3,000 EUR.'))).toEqual({ ended: true });
  });

  it('⛔ a page that names what one client still pays ends its turn, once the turn has read that amount: not when only the goal itself wrote it', async () => {
    const { started, state, tick, service } = world(); const said: unknown[] = [];
    const page = 'Look in the bank for Acme’s 2,200 EUR.';
    const turn = (then: string, ...read: readonly (readonly [string, unknown])[]): Turned => async (_turn, call) => {
      for (const [tool_name, result] of read) state.seen.push({ tool_name, result });
      await call(GOAL_RECORD_TOOL); await call(GOAL_KEEP_TOOL, { title: 'Who owes what', text: `${page} ${then}` });
      const out = await call(GOAL_END_TOOL, { ...ends([BOLT]), then }); said.push(out.refused === undefined ? 'ended' : 'stopped');
    };
    const next = async (one: Turned, told = 'And now?'): Promise<void> => { state.turn = one; state.now += 60_000; await service.tell('goal_00001', told); await tick(); };
    state.turn = turn('One.', ['recued-core/list-open-invoices', { rows: [{ invoice: 'INV-2036', outstanding: '2200.0000' }] }]); await started(WORKS); await tick();
    await next(turn('Two.', ['mail.read', { body: 'I have paid 2,200 of INV-2036 today.' }]));
    // Its own page, and in the record the note it left with that amount: that is no reading.
    await next(turn('At most 2,200 EUR.', ['goal.read_result', { text: page }])); await next(turn('Four.'));
    // Its owner told it, which its record says.
    await next(turn('Five.'), 'Acme owes 2,200 EUR.');
    expect(said).toEqual(['ended', 'ended', 'stopped', 'stopped', 'ended']);
  });

  it('⛔ a turn that says more cannot come than is left does not end so, and says it again', async () => {
    const { started, state, tick, service } = world(); const said: unknown[] = [];
    state.turn = async (_turn, call) => { for (const amount of [3_500, 500]) { const out = await call(GOAL_END_TOOL, ends([{ amount, why: FEB }])); said.push(out.refused ?? out.result); } };
    await started(WORKS); await tick();
    expect(said).toEqual(['out_of_reach adds up to 3,500 EUR, and only 3,000 EUR is left to come. Name only what is part of that.', { ended: true }]);
    expect((await service.page('goal_00001')).standing.at_best?.value).toBe(500);
  });

  it('a payment as large as one that could not come starts a turn, and a smaller one waits for the next check', async () => {
    const { started, state, tick, look, trail } = world(); state.turn = says([BOLT, COVE]); await started(WORKS); await tick();
    state.records = { 'recued-core.invoice-book': 1 }; state.read = { state: 'read', value: 2_500, unit: 'EUR', by: 'recipe' };
    await look(state.now + 2 * HOUR); await tick(); expect(state.turns).toHaveLength(1);
    state.records = { 'recued-core.invoice-book': 2 }; state.read = { state: 'read', value: 1_700, unit: 'EUR', by: 'recipe' };
    await look(state.now + 2 * HOUR); await tick();
    expect(state.turns).toHaveLength(2); expect(state.turns[1]!.shown).toBe('Recued started to work on this goal: its number moved by as much as it had said could not come in time.');
    expect(state.turns[1]!.message).toContain('You work now because its number moved by as much as you had said cannot come in time, so look whether that still holds.');
    expect(trail()).toContain('Still owed: from 2,500 EUR to 1,700 EUR.');
  });

  it('⛔ a number already nearer than that says so by itself', async () => {
    const { started, state, tick, look, service } = world(); state.turn = says([BOLT, COVE]); await started(WORKS); await tick();
    state.turn = says(); state.records = { 'recued-core.invoice-book': 1 }; state.read = { state: 'read', value: 1_999, unit: 'EUR', by: 'recipe' }; await look(state.now + 2 * HOUR);
    expect((await service.page('goal_00001')).standing.at_best).toBeUndefined();
  });

  it('⛔ another target or another last day forgets it; other words do not', async () => {
    const { started, state, tick, service, goal } = world(); const best = async (): Promise<unknown> => (await service.page('goal_00001')).standing.at_best?.value;
    const change = async (draft: GoalDraft): Promise<unknown> => { await service.save({ goal_id: 'goal_00001', revision: goal().revision, draft }); const now = await best(); await tick(); return now; };
    state.turn = says([BOLT]); await started(WORKS); await tick(); state.turn = says();
    expect(await change({ ...WORKS, words: 'All paid by 31 January' })).toBe(800);
    expect(await change({ ...WORKS, target_on: '2027-02-28' })).toBeUndefined(); expect(await best()).toBeUndefined();
    // For the goal as it is now it is news again.
    state.turn = says([BOLT]); await service.tell('goal_00001', 'Bolt pays in March.'); await tick();
    expect(state.told.filter((one) => one.includes('At best'))).toHaveLength(2);
    state.turn = says(); expect(await change({ ...WORKS, target_on: '2027-02-28', target: { value: 500, way: 'down' } })).toBeUndefined();
  });

  it('⛔ what a turn says of a goal its owner changed meanwhile is of the goal as it was', async () => {
    const { started, state, tick, service, goal } = world(); let changed = false;
    state.turn = async (_turn, call) => {
      if (!changed) { changed = true; await service.save({ goal_id: 'goal_00001', revision: goal().revision, draft: { ...WORKS, target_on: '2027-02-28' } }); await call(GOAL_END_TOOL, ends([BOLT])); return; }
      await call(GOAL_END_TOOL, ends());
    };
    await started(WORKS); await tick();
    expect(state.turns.length).toBeGreaterThan(1); expect((await service.page('goal_00001')).standing.at_best).toBeUndefined(); expect(state.told).toEqual([]);
  });

  it('one started again begins without it', async () => {
    const { started, state, tick, service, goal } = world(); state.turn = says([BOLT]); await started(WORKS); await tick();
    await service.end('goal_00001', goal().revision); expect((await service.page('goal_00001')).standing.at_best).toBeUndefined();
    state.turn = says(); await service.start('goal_00001', goal().revision); await tick();
    expect((await service.page('goal_00001')).standing.at_best).toBeUndefined();
  });

  it('a yes or no says that it cannot be a yes in time', async () => {
    const { started, state, tick, service } = world(); state.turn = says([{ why: 'The jury meets in March.' }]);
    await started({ ...YES_NO, work: WORKS.work! }); await tick();
    expect((await service.page('goal_00001')).standing).toMatchObject({ at_best: { why: ['The jury meets in March.'] } });
    expect(state.told).toEqual(['A publisher says yes — It can\'t be a yes by 31 January. The jury meets in March.']);
    await service.tell('goal_00001', 'Fine.'); await tick(); expect(state.turns[1]!.message).toContain('By what you said before, it cannot be a yes in time: the record has why.');
  });
});
