/** D-419 slice 1 — what a goal may be set to, and the sentence the owner's form shows when it may not. */
import { describe, expect, it } from 'vitest';
import { goalAmountText, goalAutomationDraftOf, goalAutomationKey, parseGoalDraft } from '../goals.js';

const draft = (over: Record<string, unknown> = {}) => ({
  words: 'Get everything clients owe us paid by 31 January',
  number: { kind: 'recipe', recipe_id: 'total-owed-by-date', measure: 'Still owed', config: { currency: 'EUR', due_by: '2027-01-31' } },
  target: { value: 0, way: 'down' }, target_on: '2027-01-31',
  automations: [{ ref: { kind: 'dish', dish_id: 'dsh_mail' }, counts: { kind: 'cases', playbook: 'getting_paid' } },
    { ref: { kind: 'prompt', schedule_id: 'ps_1' }, why: ' Lists who to call ' }],
  ...over,
});
const errorOf = (over: Record<string, unknown>): string | undefined => {
  const parsed = parseGoalDraft(draft(over));
  return 'error' in parsed ? parsed.error : undefined;
};

describe('D-419 — a goal as the owner sets it', () => {
  it('keeps what they set, trimmed, with every automation counting all its work unless one kind is chosen', () => {
    const parsed = parseGoalDraft(draft());
    expect(parsed).toEqual({ value: {
      words: 'Get everything clients owe us paid by 31 January',
      number: { kind: 'recipe', recipe_id: 'total-owed-by-date', measure: 'Still owed', config: { currency: 'EUR', due_by: '2027-01-31' } },
      target: { value: 0, way: 'down' }, target_on: '2027-01-31',
      automations: [{ ref: { kind: 'dish', dish_id: 'dsh_mail' }, counts: { kind: 'cases', playbook: 'getting_paid' } },
        { ref: { kind: 'prompt', schedule_id: 'ps_1' }, counts: { kind: 'all' }, why: 'Lists who to call' }],
    } });
  });

  it('can be about anything: a question the owner answers yes or no, on the days they choose', () => {
    const number = { kind: 'owner', question: 'Has a publisher said yes?', answer: 'yes_no', ask_on: [5, 1] };
    const parsed = parseGoalDraft(draft({ number, target: { value: 1, way: 'up' }, automations: [] }));
    expect('value' in parsed && parsed.value.number).toEqual({ ...number, ask_on: [1, 5] });
    expect(errorOf({ number, target: { value: 0, way: 'down' } })).toBe('A yes or no question is reached on yes.');
    expect(errorOf({ number: { ...number, ask_on: [] } })).toBe('Choose at least one day of the week to be asked on.');
    expect(errorOf({ number: { ...number, ask_on: [1, 1] } })).toBe('Choose at least one day of the week to be asked on.');
    expect(errorOf({ number: { ...number, ask_on: [8] } })).toBe('Choose at least one day of the week to be asked on.');
  });

  it('says what is missing in words for the form', () => {
    expect(errorOf({ words: '  ' })).toBe('Say what you want to reach, up to 240 characters.');
    expect(errorOf({ number: undefined })).toMatch(/^Choose what the goal is measured by/u);
    expect(errorOf({ target: { value: Number.NaN, way: 'down' } })).toBe('Set the number to reach.');
    expect(errorOf({ target: { value: 0 } })).toBe('Set the number to reach.');
    expect(errorOf({ target_on: '2027-02-30' })).toBe('Set the day to reach it by.');
  });

  it('refuses what the form never sends: a field it does not know, a reference in a setting, one automation twice', () => {
    expect(errorOf({ quota: 10 })).toBe('A goal does not take quota.');
    expect(errorOf({ number: { kind: 'recipe', recipe_id: 'r', measure: 'm', config: { currency: '{{vault.x}}' } } }))
      .toBe('The setting currency of its number is not valid.');
    const twice = { ref: { kind: 'dish', dish_id: 'dsh_mail' } };
    expect(errorOf({ automations: [twice, twice] })).toBe('An automation can be in a goal only once.');
    expect(errorOf({ automations: [{ ref: { kind: 'prompt', schedule_id: 'ps_1' }, counts: { kind: 'cases', playbook: 'getting_paid' } }] }))
      .toBe('Only an AI automation has kinds of cases to count.');
    // What the server keeps beside a link is no part of what its owner sets.
    const link = { ref: { kind: 'dish', dish_id: 'dsh_1' }, counts: { kind: 'all' }, why: 'It reminds them.' } as const;
    expect(goalAutomationDraftOf({ ...link, since: 1, switched_on_by_goal: true })).toEqual(link); expect(errorOf({ automations: [{ ...link, switched_on_by_goal: true }] })).not.toBe('');
    // What starts its work is its owner's to set, and only for a goal that works (§5.13).
    const work = { uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' } }; const wakes = { ...link, wakes: true } as const;
    expect(parseGoalDraft(draft({ automations: [wakes], work }))).toMatchObject({ value: { automations: [wakes], work } }); expect(goalAutomationDraftOf({ ...wakes, since: 1 })).toEqual(wakes);
    expect(errorOf({ automations: [wakes] })).toBe('Let Recued work on it too, or what an automation finds starts nothing.');
    for (const not of [false, 1, 'yes', null]) expect(errorOf({ automations: [{ ...link, wakes: not }], work })).toBe('Choose its automations from the list.');
    expect(errorOf({ automations: Array.from({ length: 41 }, (_, i) => ({ ref: { kind: 'dish', dish_id: `dsh_${String(i)}` } })) }))
      .toBe('A goal follows at most 40 automations.');
  });

  it('names an automation by its kind and its id, so a dish and a prompt with one id stay two', () => {
    expect(goalAutomationKey({ kind: 'dish', dish_id: 'x' })).toBe('dish:x');
    expect(goalAutomationKey({ kind: 'prompt', schedule_id: 'x' })).toBe('prompt:x');
  });

  it('writes an amount as its page and its trail both show it', () => {
    expect([goalAmountText(7200, 'EUR'), goalAmountText(2750.5, 'EUR'), goalAmountText(0, 'USD'), goalAmountText(45.25, '%'), goalAmountText(1250), goalAmountText(3.5, 'hours')])
      .toEqual(['7,200 EUR', '2,750.50 EUR', '0 USD', '45.25%', '1,250', '3.5 hours']);
  });
});
