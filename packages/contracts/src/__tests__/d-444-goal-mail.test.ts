/** D-444 §4.2 — a goal and the emails of one kind: what may be chosen, how it is named, and which rule stands for it. */
import { describe, expect, it } from 'vitest';

import {
  GOAL_WAKES_ON_MAX, goalMailName, goalMailProblem, goalMailRule, goalMailSays, goalMailSums, parseGoalDraft, parseGoalMailKind, parseGoalNumber, parseGoalWork,
  matchesTriggerDispatchFilter, type GoalMailNumber, type MailFactTypeSpec,
} from '../index.js';

const QUOTES: MailFactTypeSpec = {
  id: 'custom_quote_answer', name: 'Quote answers', description: 'What clients say of our quotes.', identity: [['quote_no']],
  variables: [
    { name: 'quote_no', kind: 'id', required: true }, { name: 'answer', kind: 'enum', required: true, values: ['yes', 'not_yet', 'no'] },
    { name: 'total', kind: 'money', required: false }, { name: 'seats', kind: 'number', required: false }, { name: 'urgent', kind: 'boolean', required: false },
  ],
  states: [], notices: [],
};
const NUMBER: GoalMailNumber = { kind: 'mail', type: 'custom_quote_answer', where: { answer: 'yes' }, measure: 'Quote answers (answer: yes)', since: '2027-01-04' };
const DRAFT = { words: 'Ten clients say yes', number: NUMBER, target: { value: 10, way: 'up' }, target_on: '2027-03-31', automations: [] };
const errorOf = (parsed: object): string | undefined => (parsed as { error?: string }).error;

describe('a number that counts emails', () => {
  it('is a kind, what it must say, what to add up and from which day', () => {
    expect(parseGoalNumber(NUMBER)).toEqual({ value: NUMBER });
    const sum = { ...NUMBER, add_up: { variable: 'total', currency: 'EUR' } };
    expect(parseGoalNumber(sum)).toEqual({ value: sum });
    const { where: _where, ...any } = NUMBER;
    expect(parseGoalNumber(any)).toEqual({ value: any });
    expect(parseGoalDraft(DRAFT)).toEqual({ value: DRAFT });
  });
  it.each([
    [{ type: 'Quote answers' }, 'Choose a kind of email.'],
    [{ where: {} }, 'Choose what these emails must say.'],
    [{ where: { answer: 'yes', seats: 3 } }, 'Choose what these emails must say.'],
    [{ where: { answer: ['yes'] } }, 'Choose what these emails must say.'],
    [{ where: 'answer' }, 'Choose what these emails must say.'],
    [{ measure: ' ' }, 'Choose the emails to count.'],
    [{ add_up: 'total' }, 'Choose what to add up.'],
    [{ add_up: { variable: 'total', rate: 2 } }, 'Choose what to add up.'],
    [{ add_up: { variable: 'total', currency: 'euro' } }, 'Write the currency as three letters, such as EUR.'],
    [{ since: 'January' }, 'Set the first day that counts.'],
    [{ value: 3 }, 'Choose a kind of email.'],
  ])('refuses %j', (over, error) => { expect(errorOf(parseGoalNumber({ ...NUMBER, ...over }))).toBe(error); });
  it('counts nothing after its last day', () => {
    expect(errorOf(parseGoalDraft({ ...DRAFT, number: { ...NUMBER, since: '2027-04-01' } }))).toBe('The first day that counts comes after the day to reach it by.');
    expect(errorOf(parseGoalDraft({ ...DRAFT, number: { ...NUMBER, since: '2027-03-31' } }))).toBeUndefined();
  });
  it('is named by the kind, what is added up and what it must say', () => {
    expect(goalMailName(QUOTES, {})).toBe('Quote answers');
    expect(goalMailName(QUOTES, { where: { answer: 'not_yet' } })).toBe('Quote answers (answer: not yet)');
    expect(goalMailName(QUOTES, { where: { urgent: true }, add_up: { variable: 'total', currency: 'EUR' } })).toBe('Quote answers, total (urgent: yes)');
    // An id is written as it stands.
    expect(goalMailSays(QUOTES, { where: { quote_no: 'Q_12' } })).toBe('quote no: Q_12');
    expect(goalMailSays(QUOTES, { where: { complete: true } })).toBe('every required value read');
    expect(goalMailSays(QUOTES, {})).toBeUndefined();
    expect(goalMailName({ ...QUOTES, name: 'x'.repeat(400) }, {})).toHaveLength(200);
  });
  it('can add up money and numbers', () => {
    expect(goalMailSums(QUOTES)).toEqual([{ variable: 'total', money: true }, { variable: 'seats', money: false }]);
  });
  it.each([
    [{ type: 'custom_gone' as const }, 'That kind of email is not here any more. Choose again.'],
    [{ where: { colour: 'red' } }, '“Quote answers” has no such value any more. Choose again what these emails must say.'],
    [{ where: { answer: 'maybe' } }, '“Quote answers” has no such value any more. Choose again what these emails must say.'],
    [{ where: { total: 100 } }, '“Quote answers” has no such value any more. Choose again what these emails must say.'],
    [{ where: { template: 'mtpl_1' } }, '“Quote answers” has no such value any more. Choose again what these emails must say.'],
    [{ add_up: { variable: 'answer' } }, '“Quote answers” has no such value to add up any more. Choose again.'],
    [{ add_up: { variable: 'total' } }, 'Say which currency to add up.'],
    [{ add_up: { variable: 'seats', currency: 'EUR' } }, 'That value is not money. Leave out the currency.'],
    [{ add_up: { variable: 'total', currency: 'EUR' } }, undefined],
    [{ where: { complete: true } }, undefined], [{}, undefined],
  ])('is checked against the kinds that are here: %j', (over, problem) => { expect(goalMailProblem({ ...NUMBER, ...over }, [QUOTES])).toBe(problem); });
  it('knows the kinds of every server too', () => {
    expect(goalMailProblem({ type: 'purchase' }, [])).toBeUndefined();
  });
});

describe('the emails that wake a goal', () => {
  const work = (over: object = {}) => ({ uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' }, ...over });
  it('are kinds with what each must say, once each', () => {
    const wakes_on = [{ type: 'custom_quote_answer', where: { answer: 'yes' } }, { type: 'purchase' }];
    expect(parseGoalWork(work({ wakes_on }))).toEqual({ value: work({ wakes_on }) });
    expect(parseGoalWork(work({ wakes_on: [...wakes_on, wakes_on[0]] }))).toEqual({ value: work({ wakes_on }) });
    // None chosen is as if it were not said.
    expect(parseGoalWork(work({ wakes_on: [] }))).toEqual({ value: work() });
  });
  it('need its yes to reading the mail', () => {
    expect(errorOf(parseGoalWork({ ...work({ wakes_on: [{ type: 'purchase' }] }), uses: { kinds: ['calendar'], packs: [] } }))).toBe('Let it read your mail too, or no email can wake it.');
  });
  it('are few, and each is one kind', () => {
    const many = Array.from({ length: GOAL_WAKES_ON_MAX + 1 }, (_, at) => ({ type: `custom_kind_${String(at)}` }));
    expect(errorOf(parseGoalWork(work({ wakes_on: many })))).toBe('At most 5 kinds of email can wake a goal.');
    expect(errorOf(parseGoalWork(work({ wakes_on: 'purchase' })))).toBe('Choose which emails wake it.');
    expect(errorOf(parseGoalWork(work({ wakes_on: [{ type: 'purchase', since: '2027-01-01' }] })))).toBe('Choose a kind of email.');
    expect(errorOf(parseGoalMailKind(null))).toBe('Choose a kind of email.');
  });
  it('are those that start an automation\'s rule: once each comes to say it', () => {
    const rule = goalMailRule({ type: 'custom_quote_answer', where: { answer: 'yes' } }, [QUOTES])!;
    const event = (over: object) => ({ platform: 'mail_fact', slug: 'custom_quote_answer', entity_type: 'thing', event_kind: 'updated', record_id: 'thg_1', at: 1,
      record: { quote_no: '12', answer: 'yes', total: null, complete: true }, prev: { answer: null }, changed_fields: ['answer', 'last_email_at'], ...over });
    expect(rule.pattern).toBe('data.mail_fact.custom_quote_answer.thing.*');
    expect(matchesTriggerDispatchFilter(rule, event({}))).toBe(true);
    // A second yes, or another value of the same thing, is no news.
    expect(matchesTriggerDispatchFilter(rule, event({ changed_fields: ['total'] }))).toBe(false);
    expect(matchesTriggerDispatchFilter(rule, event({ record: { answer: 'no' } }))).toBe(false);
  });
});
