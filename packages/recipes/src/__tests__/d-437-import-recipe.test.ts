/** D-437 §4.2 — `output.import`: what an author may write. Each part of an import can be run again, so a mistake that would
 *  lose records or do something twice is said when the recipe is written. */
import type { RecipeDefinition } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { unboundPackRefs } from '../op-step-lower.js';
import { canonicalRecipeDefinition } from '../parse.js';
import { validateRecipe } from '../validate.js';

const page = { id: 'page', op: 'recued-core.shop.customer.list', args: {}, from: '{{context.import.position}}', pages: 5 };
const people = { id: 'people', transform: 'map', array: '{{step.page.result}}', expression: { id: 'shop-{{item.id}}', values: { name: '{{item.name}}' } } };
const both = { rows: '{{step.people}}', next: '{{step.page.next_position}}' };
const recipe = (over: Record<string, unknown> = {}, output: Record<string, unknown> = {}): RecipeDefinition => ({
  recipe_id: 'people-from-the-shop', version: 1, ttl: 0,
  metadata: { name: 'People from the shop', description: 'Reads the customers of a shop.', author: 'recued', supported_platforms: [], tags: ['test'] },
  variables: {}, prefetch_steps: [], steps: [page, people], ...over, output: { render: [], import: both, ...output },
}) as unknown as RecipeDefinition;
const issues = (over: Record<string, unknown>, output: Record<string, unknown>, severity: string): Array<[string, string | undefined]> =>
  validateRecipe(recipe(over, output)).issues.filter((issue) => issue.severity === severity && /import/.test(issue.code)).map((issue) => [issue.code, issue.path]);
const errors = (over: Record<string, unknown> = {}, output: Record<string, unknown> = {}) => issues(over, output, 'error');
const of = (value: Record<string, unknown>) => ({ import: { ...both, ...value } });

describe('D-437 — a recipe that imports', () => {
  it('takes the records, how the list goes on, how many there are, whose they are, and what saves them', () => {
    expect(validateRecipe(recipe()).issues.filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(errors({}, of({ total: '{{step.page.result.total}}', account: '{{step.page.result.account}}', save: 'recued-core.front-desk.person.batch' }))).toEqual([]);
  });

  it('refuses records or numbers that are not one value of a step', () => {
    for (const rows of [undefined, '{{step.people}} ', 'people', '{{config.rows}}', ['{{step.people}}'], '{{step.people}}{{step.page}}']) {
      expect([rows, errors({}, of({ rows }))]).toEqual([rows, [['output_import_rows', 'output.import.rows']]]);
    }
    expect(errors({}, of({ total: 'about {{step.page.total}}' }))).toEqual([['output_import_value', 'output.import.total']]);
    expect(errors({}, of({ account: 7 }))).toEqual([['output_import_value', 'output.import.account']]);
    expect(errors({}, of({ amount: 5 }))).toEqual([['output_import_unknown_key', 'output.import.amount']]);
    expect(errors({}, { import: '{{step.people}}' })).toEqual([['output_import_shape', 'output.import']]);
  });

  it('⛔ refuses a place that is not that of the one list it reads: records would be missing, or come for ever', () => {
    const next = [['output_import_next', 'output.import.next']];
    for (const wrong of [undefined, '', '{{step.page.result.cursor}}', '{{step.people.next_position}}', '{{step.gone.next_position}}', 'x{{step.page.next_position}}']) {
      expect([wrong, errors({}, of({ next: wrong }))]).toEqual([wrong, next]);
    }
    // The step reads the beginning each time.
    expect(errors({ steps: [{ ...page, from: '' }, people] })).toEqual(next);
    expect(errors({ steps: [page, { ...page, id: 'more' }, people] })).toEqual(next);
  });

  it('takes a list an app hands in: its name, whether this part is the last, and what saves it', () => {
    const handed = { rows: '{{step.people}}', list: '{{config.list}}', last: '{{config.last}}', save: 'recued-core.front-desk.person.batch' };
    const shape = { ...people, array: '{{config.rows}}' };
    const said = (over: Record<string, unknown>, steps: unknown[] = [shape]) => errors({ steps }, { import: { ...handed, ...over } });
    expect([said({}), said({ list: '{{step.name}}', total: '{{step.people.0.total}}' })]).toEqual([[], []]);
    const [list, last] = ['list', 'last'].map((key) => ['output_import_list', `output.import.${key}`]);
    // Without a name every part would be a list of its own, and without its end none would ever be looked at.
    expect([said({ list: undefined }), said({ last: undefined }), said({ list: 'contacts' }), said({ last: true })]).toEqual([[list], [last], [list], [last]]);
    expect(said({ next: '{{step.page.next_position}}' })).toEqual([list]);
    expect(said({}, [page, people])).toEqual([list]);
    expect(said({ save: undefined })).toEqual([['output_import_save', 'output.import.save']]);
    expect(said({}, [shape, { id: 'more', op: 'core.mail.send', args: {} }])).toEqual([['output_import_only_reads', 'output.import']]);
  });

  it('⛔ refuses a step that saves, sends or spends, and anything that starts it by itself', () => {
    const only = [['output_import_only_reads', 'output.import']];
    for (const op of ['core.data.shared.write', 'core.mail.send', 'core.ai.summarize']) {
      expect([op, errors({ steps: [page, people, { id: 'more', op, args: {} }] })]).toEqual([op, only]);
    }
    expect(errors({}, { exchange: { to: 'x' } })).toContainEqual(['output_import_only_reads', 'output.exchange']);
    expect(errors({ auto_run: true })).toContainEqual(['output_import_by_itself', 'auto_run']);
    expect(errors({ event_triggers: [{ on: 'mail.created' }] })).toContainEqual(['output_import_by_itself', 'event_triggers']);
    expect(errors({ event_triggers: [] })).toEqual([]);
  });

  it('refuses a name in save that is no pack\'s, and a place no import asks for', () => {
    for (const save of ['person.batch', 'core.data.shared.write', 7]) expect([save, errors({}, of({ save }))]).toEqual([save, [['output_import_save', 'output.import.save']]]);
    expect(errors({}, { import: undefined })).toEqual([['import_position_without_import', 'output']]);
  });

  it('advises against one call for every record', () => {
    const each = { id: 'each', op: 'recued-core.shop.customer.get', args: { id: '{{item.id}}' }, foreach: '{{step.page.result}}' };
    expect(issues({ steps: [page, each, people] }, {}, 'warn')).toEqual([['output_import_call_per_record', 'steps.each']]);
  });

  it('counts the pack it saves into among those it needs, and keeps the block when a recipe is saved', () => {
    const importing = recipe({}, of({ save: 'recued-core.front-desk.person.batch' }));
    expect(unboundPackRefs(importing, new Set(['recued-core.shop']))).toEqual(['recued-core.front-desk']);
    expect(canonicalRecipeDefinition(importing).output.import).toEqual({ ...both, save: 'recued-core.front-desk.person.batch' });
  });
});
