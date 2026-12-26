/** D-419 §5.2 — `output.measures`, the numbers a goal follows: what an author may write, and that a mistake is said when
 *  the recipe is written, not met later as a number that never reads. */
import type { RecipeDefinition } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { canonicalRecipeDefinition, parseRecipe } from '../parse.js';
import { validateRecipe } from '../validate.js';

const owed = { label: 'Still owed', value: '{{step.total}}', unit: '{{step.currency}}', complete: '{{step.whole}}', date_setting: 'due_by' };
const recipe = (measures: unknown, output: Record<string, unknown> = { render: [] }): RecipeDefinition => ({
  recipe_id: 'measures', version: 1, ttl: 0,
  metadata: { name: 'Measures', description: 'Recipe under test for the numbers a goal follows.', author: 'recued', supported_platforms: [], tags: ['test'] },
  variables: { due_by: { label: 'Due by', type: 'date', optional: true }, rows: { label: 'Rows', type: 'number', default: 5 } },
  prefetch_steps: [],
  steps: [{ id: 'total', transform: 'default', value: 5 }, { id: 'currency', transform: 'default', value: 'EUR' },
    { id: 'whole', transform: 'default', value: true }],
  output: { ...output, measures },
}) as unknown as RecipeDefinition;
const errors = (measures: unknown, output?: Record<string, unknown>): Array<[string, string | undefined]> =>
  validateRecipe(recipe(measures, output)).issues.filter((issue) => issue.severity === 'error').map((issue) => [issue.code, issue.path]);

describe('D-419 — the numbers a recipe gives a goal', () => {
  it('takes a label, one ref to a number, its unit, whether it is complete, and the setting that takes the goal\'s date', () => {
    expect(errors([owed])).toEqual([]);
    expect(errors([{ label: 'Subscribers', value: '{{step.total.count}}', complete: true }])).toEqual([]);
    expect(errors([{ ...owed, unit: 'EUR' }, { ...owed, label: 'Billed' }])).toEqual([]);
    expect(errors([{ ...owed, not_counted: '{{step.currency}}' }])).toEqual([]);
  });

  it('⛔ refuses a value that is text made from the number: a goal could not compare it', () => {
    for (const value of ['{{step.currency}} {{step.total}}', 'USD 7200', 'step.total', 7200, '{{config.rows}}', undefined]) {
      expect([value, errors([{ ...owed, value }])]).toEqual([value, [['output_measure_value', 'output.measures[0].value']]]);
    }
  });

  it('⛔ refuses one that does not say whether it is complete: a goal would count a part as the number', () => {
    const { complete: _complete, ...silent } = owed;
    expect(errors([silent])).toEqual([['output_measure_complete', 'output.measures[0].complete']]);
    expect(errors([{ ...owed, complete: false }])).toEqual([['output_measure_complete', 'output.measures[0].complete']]);
    expect(errors([{ ...owed, complete: 'yes' }])).toEqual([['output_measure_complete', 'output.measures[0].complete']]);
  });

  it('refuses what it leaves out when that is no step\'s text: every run would say it, true or not', () => {
    for (const not_counted of ['Dollars are not counted.', '{{step.total}} in dollars', 2, '']) {
      expect([not_counted, errors([{ ...owed, not_counted }])]).toEqual([not_counted, [['output_measure_not_counted', 'output.measures[0].not_counted']]]);
    }
    expect(errors([{ ...owed, not_counted: '{{step.gone}}' }])).toEqual([['undeclared_step_ref', 'output.measures[0].not_counted']]);
  });

  it('refuses a step that does not exist, a setting that does not, and one that is not a day', () => {
    expect(errors([{ ...owed, value: '{{step.gone}}' }])).toEqual([['undeclared_step_ref', 'output.measures[0].value']]);
    expect(errors([{ ...owed, unit: '{{step.gone}}' }])).toEqual([['undeclared_step_ref', 'output.measures[0].unit']]);
    expect(errors([{ ...owed, date_setting: 'gone' }])).toEqual([['output_measure_date_setting', 'output.measures[0].date_setting']]);
    expect(errors([{ ...owed, date_setting: 'rows' }])).toEqual([['output_measure_date_setting', 'output.measures[0].date_setting']]);
  });

  it('refuses two of one label, a label with a ref in it, a field it does not know, and an empty or a long list', () => {
    expect(errors([owed, owed])).toEqual([['output_measure_label', 'output.measures[1].label']]);
    expect(errors([{ ...owed, label: 'Owed in {{step.currency}}' }])).toEqual([['output_measure_label', 'output.measures[0].label']]);
    expect(errors([{ ...owed, title: 'x' }])).toEqual([['output_measure_unknown_key', 'output.measures[0].title']]);
    expect(errors([])).toEqual([['output_measures_shape', 'output.measures']]);
    expect(errors(owed)).toEqual([['output_measures_shape', 'output.measures']]);
    expect(errors(Array.from({ length: 9 }, (_, i) => ({ ...owed, label: `n${String(i)}` })))).toEqual([['output_measures_shape', 'output.measures']]);
  });

  it('refuses it on a recipe that fires at a peer: a goal\'s number is only ever read', () => {
    expect(errors([owed], { exchange: { ref: '{{step.total}}', deliver_to: 'x/y' } })).toContainEqual(['output_measures_with_exchange', 'output.measures']);
  });

  it('keeps them through a parse and in what the recipe\'s hash is made of', () => {
    const parsed = parseRecipe(recipe([owed], { sidebar: [] }));
    expect(parsed.ok && parsed.recipe.output).toEqual({ render: [], measures: [owed] });
    expect(canonicalRecipeDefinition(recipe([owed])).output.measures).toEqual([owed]);
  });
});
