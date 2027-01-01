/** D-419 §5.14 — a goal whose number counts from a first day, started again: its owner says whether it goes on from that day or
 *  counts anew. Nothing in the goal says which. */
import { describe, expect, it } from 'vitest';

import type { GoalDraft, RecipeDefinition } from '@recued/contracts';

import { goalFirstDaySetting } from '../goal-number.js';
import { DRAFT, at, refusal, world } from './goal-world.js';

const YEAR: GoalDraft = {
  ...DRAFT, words: 'Win 12 quotes this year', automations: [], target: { value: 12, way: 'up' }, target_on: '2027-12-31',
  number: { kind: 'recipe', recipe_id: 'made-up-wins', measure: 'Won', config: { since: '2027-01-01', team: 'North' } },
};

/** The goal of 2027, over at `won` and looked at again on `day`. */
const over = async (won: number, day = '2028-01-05', ends = '2028-01-01') => {
  const w = world(); w.state.first_day = 'since';
  const number = (value: number): void => { w.state.read = { state: 'read', value, by: 'recipe' }; };
  number(0); await w.started(YEAR);
  number(won); await w.look(at(ends));
  w.state.now = at(day);
  const again = async () => (await w.service.page('goal_00001')).again;
  /** What its owner changes on its page before they start it again. */
  const save = (draft: Partial<GoalDraft>) => w.service.save({ goal_id: 'goal_00001', revision: w.goal().revision, draft: { ...YEAR, ...draft } });
  return { ...w, number, again, save };
};

describe('D-419 §5.14 — what starting a goal again can mean', () => {
  it('offers to go on from its first day, or to count anew from the day after its last one', async () => {
    const { goal, again, save } = await over(9);
    expect(goal()).toMatchObject({ state: 'ended', ended_why: 'date' });
    expect(await again()).toEqual({ go_on_from: '2027-01-01', anew_from: '2028-01-01' });
    // Its owner sets a later day first, and may put that right: the day it ended with stays the one that counts.
    await save({ target_on: '2028-12-31' }); await save({ target_on: '2028-06-30' });
    expect(await again()).toEqual({ go_on_from: '2027-01-01', anew_from: '2028-01-01' });
  });

  it('has nothing to go on for once it is there, unless its target is another by now', async () => {
    const { goal, again, save } = await over(12);
    expect(goal()).toMatchObject({ ended_why: 'reached' });
    expect(await again()).toEqual({ anew_from: '2028-01-01' });
    await save({ target_on: '2028-12-31', target: { value: 30, way: 'up' } });
    expect(await again()).toEqual({ go_on_from: '2027-01-01', anew_from: '2028-01-01' });
  });

  it('counts anew from today while its last day is still to come', async () => {
    const { again } = await over(12, '2027-10-20', '2027-10-15');
    expect(await again()).toEqual({ anew_from: '2027-10-20' });
  });

  it('⛔ asks nothing where there is nothing to choose', async () => {
    const moved = await over(9);
    // They set the first day themselves.
    await moved.save({ target_on: '2028-12-31', number: { ...YEAR.number, config: { since: '2028-01-01', team: 'North' } } as GoalDraft['number'] });
    expect(await moved.again()).toBeUndefined();
    const today = await over(12, '2027-10-20', '2027-10-15');
    await today.save({ number: { ...YEAR.number, config: { since: '2027-10-20' } } as GoalDraft['number'] });
    expect(await today.again()).toBeUndefined();
    // A number without a first day; one whose only other day is the goal's last one, given by hand; and a goal that runs.
    const none = await over(9); none.state.first_day = undefined;
    expect(await none.again()).toBeUndefined();
    const last = await over(9);
    await last.save({ number: { ...YEAR.number, config: { since: '2027-12-31' } } as GoalDraft['number'] });
    expect(await last.again()).toBeUndefined();
    const runs = world(); runs.state.first_day = 'since'; runs.state.read = { state: 'read', value: 3, by: 'recipe' };
    await runs.started(YEAR); runs.state.now = at('2027-06-01');
    expect((await runs.service.page('goal_00001')).again).toBeUndefined();
  });

  it('goes on: what came before still counts', async () => {
    const { goal, save, service, state, trail } = await over(9);
    const saved = await save({ target_on: '2028-03-31' });
    expect(trail().at(-1)).toBe('You moved its date from 31 December 2027 to 31 March 2028.');
    await service.start('goal_00001', saved.revision);
    expect(goal()).toMatchObject({ state: 'running', number: YEAR.number });
    expect(goal()).not.toHaveProperty('ended_target_on');
    expect(state.reads.at(-1)).toBe('2028-03-31 {"since":"2027-01-01","team":"North"}');
    expect(trail().at(-1)).toBe('You started it. 9 on 5 January, to 12 by 31 March.');
  });

  it('counts anew: its number is read from the new first day, and its record says so', async () => {
    const { goal, look, number, save, service, state, trail } = await over(12);
    const saved = await save({ target_on: '2028-12-31' }); number(1);
    await service.start('goal_00001', saved.revision, { count_from: '2028-01-01' });
    expect(goal()).toMatchObject({ state: 'running', number: { config: { since: '2028-01-01', team: 'North' } } });
    expect(state.reads.at(-1)).toBe('2028-12-31 {"since":"2028-01-01","team":"North"}');
    expect(trail().at(-1)).toBe('You started it, counting anew from 1 January. 1 on 5 January, to 12 by 31 December.');
    // The next time, it is the year it ran last that is over.
    number(4); await look(at('2029-01-01'));
    expect((await service.page('goal_00001')).again).toEqual({ go_on_from: '2028-01-01', anew_from: '2029-01-01' });
  });

  it('⛔ keeps nothing of a start that is refused, or of a new count its number has no day for', async () => {
    const { goal, number, save, service, state } = await over(12);
    const saved = await save({ target_on: '2028-12-31' });
    expect(await refusal(service.start('goal_00001', saved.revision))).toBe('bad_request: It is there already: 12. Set another target.');
    number(20);
    expect(await refusal(service.start('goal_00001', saved.revision, { count_from: '2028-01-01' }))).toContain('It is there already');
    number(0); state.first_day = undefined;
    expect(await refusal(service.start('goal_00001', saved.revision, { count_from: '2028-01-01' }))).toContain('conflict');
    expect(goal()).toEqual(saved);
  });
});

describe('D-419 §5.14 — the setting that says from which day a number counts', () => {
  const recipe = (variables: Record<string, unknown>, date_setting?: string): RecipeDefinition => ({
    recipe_id: 'made-up-wins', variables, output: { measures: [{ label: 'Won', value: '{{step.n}}', complete: '{{step.all}}', ...(date_setting !== undefined ? { date_setting } : {}) }] },
  } as unknown as RecipeDefinition);
  const day = { label: 'A day', type: 'date' };
  const setting = (one: RecipeDefinition | null, measure = 'Won') => goalFirstDaySetting({ recipeOf: () => one }, { recipe_id: 'made-up-wins', measure });

  it.each([
    ['the one day beside the goal\'s last one', recipe({ since: day, until: day, team: { type: 'string' } }, 'until'), 'since'],
    ['the only day of a number that counts up to today', recipe({ since: day }), 'since'],
    ['⛔ none, where a number takes only the goal\'s last day', recipe({ until: day }, 'until'), undefined],
    ['⛔ none, where two are left and nothing says which', recipe({ since: day, not_after: day, until: day }, 'until'), undefined],
  ])('is %s', (_what, one, expected) => { expect(setting(one)).toBe(expected); });

  it('⛔ is none once its recipe is gone, or gives another number', () => {
    expect(setting(null)).toBeUndefined();
    expect(setting(recipe({ since: day }), 'Lost')).toBeUndefined();
  });
});
