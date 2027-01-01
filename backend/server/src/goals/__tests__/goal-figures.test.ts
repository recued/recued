/** D-419 §5.8 — the amounts in an email a goal writes that its AI read nowhere, named above the email its owner is asked about. */
import { describe, expect, it } from 'vitest';

import { GOAL_EMAIL_TOOL, GOAL_END_TOOL, GOAL_RECORD_TOOL, GOAL_RESULT_TOOL } from '@recued/contracts';

import { amountsReadNowhere, amountsToCheck } from '../goal-figures.js';
import type { GoalRead } from '../goal-tools.js';
import { WORKS, world } from './goal-world.js';

describe('D-419 §5.8 — an amount that stands in nothing its AI read', () => {
  it.each<[string, string, unknown, string[]]>([
    ['⛔ made up: a price and what it comes to', 'It is $50 per plot for a year, which comes to $2,300.', { body: 'We are 46 plots. What does a whole society pay?' }, ['$50', '$2,300']],
    ['⛔ a discount', 'You would get 20% off.', { body: 'Is there a discount?' }, ['20%']],
    ['⛔ each once, in the order of the email', 'It is $90 now. Later it is $80, never $90.', {}, ['$90', '$80']],
    ['⛔ a small one that stands there as a count', 'It costs $46.', { body: 'We are 46 plots.' }, ['$46']],
    ['⛔ a share that stands there as a count', 'You would get 20% off.', { body: 'We are 20 people.' }, ['20%']],
    ['⛔ cents that were not read', 'It is $4.80 a month.', { body: 'It is $4 a month.' }, ['$4.80']],
    ['⛔ what a note of its own says', 'It is $92 a year.', { note_from_your_last_turn: { then: 'Offer $92 a year.' }, lately: ['You kept “$92 a year”.'], results_you_kept: [{ title: '$92 a year' }] }, ['$92']],
    ['⛔ beside one that was read', 'You owe $1,200. Pay this week and it is $1,100.', { rows: [{ outstanding: 1200 }] }, ['$1,100']],
    ['⛔ a count of things, in cents', 'It is $400.', { views: 40_000 }, ['$400']],

    ['a number in a record', 'You still owe $1,200.', { rows: [{ outstanding: 1200 }] }, []],
    ['one a book writes as text', 'You still owe $1,200.50.', { rows: [{ outstanding: '1200.5000' }] }, []],
    ['one an app keeps in cents', 'You still owe $400.', { amount_due: 40_000 }, []],
    ['one written in another way', 'You still owe €1,200.', { body: 'Es sind noch 1.200 Euro offen.' }, []],
    ['one with a point for its thousands', 'Es sind noch €1.250 offen.', { rows: [{ outstanding: 1250 }] }, []],
    ['one without a currency there', 'You still owe $1,200.', { body: 'INV-7;Acme;1200;open' }, []],
    ['a small one written as money', 'It is $6 a month.', { body: 'Pro costs 6 dollars a month.' }, []],
    ['a small one that is all its field has', 'You still owe $45.', { text: 'name,owed,state\nAcme,45,open' }, []],
    ['a share', 'You get 20% off.', { body: 'Members get a 20% discount.' }, []],
    ['a total beside the parts that were read', 'You owe $625, $640 and $320, which is $1,585 in all.', { rows: [{ owed: 625 }, { owed: 640 }, { owed: 320 }] }, []],
    ['figures that are no money', 'Invoice 2031 is for 46 plots. Call me at 10.30 on 14 January 2027.', {}, []],
    ['an email without a figure', 'Hello, when can we talk?', {}, []],
  ])('%s', (_what, email, read, found) => { expect(amountsReadNowhere(email, [read])).toEqual(found); });

  it('looks in all that was read', () => {
    const email = 'It is $50, or $2,300 for all.';
    expect([[{}], [{ body: '$50 each' }], [{ body: '$50 each' }, { total: 2300 }], [undefined, 'It is $50, and 2,300 dollars for all.']].map((read) => amountsReadNowhere(email, read)))
      .toEqual([['$50', '$2,300'], ['$2,300'], [], []]);
  });

  it('⛔ says that it was not found, and nothing of whether it is right', () => {
    const WHERE = 'in the emails, files or records that your AI read before it wrote this.';
    expect(amountsToCheck([])).toBeUndefined();
    expect(amountsToCheck(['$50'])).toEqual({ label: 'Amount to check', value: `$50. Recued did not find it ${WHERE}` });
    expect(amountsToCheck(['$50', '$2,300'])).toEqual({ label: 'Amounts to check', value: `$50 and $2,300. Recued did not find them ${WHERE}` });
    expect(amountsToCheck(['$1', '$2', '$3', '$4', '$5', '$6', '$7'])!.value).toBe(`$1, $2, $3, $4, $5 and 2 more. Recued did not find them ${WHERE}`);
  });
});

describe('D-419 §5.8 — what a goal\'s turn read', () => {
  const PRICE = '$450 a workshop';
  /** A text whose end, with the price, the record leaves out: the turn has to read the rest by its id. */
  const LONG = `${'A line of it. '.repeat(600)}It is ${PRICE}.`;
  interface From {
    readonly words?: string; readonly told?: string;
    /** A result kept on the goal, which its turn reads again unless `reads` is false. The same for what an automation found. */
    readonly kept?: { readonly web?: true }; readonly found?: true; readonly reads?: false;
    readonly seen?: readonly GoalRead[];
  }
  /** What the owner is told of the amounts in an email that names this price. */
  const checked = async ({ words, told, kept, found, reads, seen = [] }: From = {}): Promise<string | undefined> => {
    const { started, state, tick, service, store } = world();
    state.turn = async (_turn, call) => {
      const record = JSON.stringify((await call(GOAL_RECORD_TOOL)).result); state.seen.push(...seen);
      const id = kept !== undefined ? 'r1' : /goal\.read_result: ([0-9a-f-]{36})/u.exec(record)?.[1];
      if (id !== undefined && reads !== false) expect((await call(GOAL_RESULT_TOOL, { result_id: id })).result).toMatchObject({ text: LONG });
      await call(GOAL_EMAIL_TOOL, { to: 'ana@acme.example', subject: 'Your workshop', text: `Hello Ana, it is ${PRICE}.` });
      await call(GOAL_END_TOOL, { next: 'wait', then: 'See what they say', waiting_for: 'their answer', waiting_on: 'somebody_else' });
    };
    await started({ ...WORKS, ...(words !== undefined ? { words } : {}) });
    if (kept !== undefined) store.worked('goal_00001', { at: state.now, results: [{ result_id: 'r1', at: state.now, title: 'What a workshop costs', text: LONG, ...kept }] });
    if (found === true) { state.now += 60_000; service.runShown('dsh_remind', state.now, () => LONG); }
    if (told !== undefined) await service.tell('goal_00001', told);
    await tick(); expect(state.shown).toHaveLength(1);
    return state.shown[0]!['Amount to check'];
  };
  const NOT_FOUND = '$450. Recued did not find it in the emails, files or records that your AI read before it wrote this.';

  it.each<[string, From]>([
    ['nothing of it', {}],
    ['it only on a page of its own: a price it made up earlier would speak for itself', { kept: {} }],
    ['only the beginning of what the web answered', { kept: { web: true }, reads: false }],
    ['only the beginning of what an automation found', { found: true, reads: false }],
  ])('⛔ has %s: its owner is told', async (_what, from) => { expect(await checked(from)).toBe(NOT_FOUND); });

  it.each<[string, From]>([
    ['in an email', { seen: [{ tool_name: 'mail.read', result: { body: `We agreed on ${PRICE}.` } }] }],
    ['in what the web answered', { kept: { web: true } }],
    ['in what one of its automations found', { found: true }],
    ['in the goal, as its owner wrote it', { words: `Ten workshops at ${PRICE}` }],
    ['in what its owner told it', { told: `It is ${PRICE}.` }],
  ])('has the price %s: nothing is said', async (_where, from) => { expect(await checked(from)).toBeUndefined(); });
});
