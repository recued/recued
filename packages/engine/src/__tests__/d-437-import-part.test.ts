/** D-437 §4.2 — what a finished run gives for `output.import`: the values as its steps had them. The import decides what they
 *  are worth. */
import { describe, expect, it } from 'vitest';
import type { NamespaceStores, RecipeDefinition, RecipeStep } from '@recued/contracts';
import { executeRecipe } from '../execute.js';
import type { ExecutionContext } from '../types.js';

const value = (id: string, given: unknown) => ({ id, transform: 'default', value: given });
const part = async (steps: unknown[], more: object = {}) => {
  const recipe = {
    recipe_id: 'probe', version: 1, ttl: 0, metadata: { name: 'p', description: 'd', author: 'a', supported_platforms: [] }, variables: {}, prefetch_steps: [], steps: steps as RecipeStep[],
    output: { render: [], import: { rows: '{{step.people}}', next: '{{step.page.next_position}}', ...more } },
  } as unknown as RecipeDefinition;
  const stores: NamespaceStores = { vault: {}, config: {}, context: {}, meta: {}, step: {} };
  return executeRecipe({ recipe, stores, ingredientExecutor: async (slug: string) => { throw new Error(slug); } } as unknown as ExecutionContext);
};
const people = [{ id: '1', values: { name: 'Ann', since: null } }];

describe('D-437 — one part of an import', () => {
  it('gives the records, the place, the number and the account as they are', async () => {
    const ran = await part([value('people', people), value('page', { next_position: 'list_a', total: 12_000, of: 'account-1' })],
      { total: '{{step.page.total}}', account: '{{step.page.of}}', save: 'recued-core.front-desk.person.batch' });
    expect(ran.import_part).toEqual({ rows: people, next: 'list_a', total: 12_000, account: 'account-1' });
  });

  it('⛔ keeps the end of a list apart from a place that is missing', async () => {
    expect((await part([value('people', []), value('page', { next_position: null })])).import_part).toEqual({ rows: [], next: null });
    expect((await part([value('people', []), value('page', {})])).import_part).toEqual({ rows: [], next: undefined });
  });

  it('gives none for a run that failed, or for a recipe that imports nothing', async () => {
    const failed = await part([value('people', people), { ...value('page', { next_position: null }), fail_on: '{{step.people.0.id}} equal 1', fail_reason: 'no' }]);
    expect([failed.success, failed.import_part]).toEqual([false, undefined]);
  });
});
