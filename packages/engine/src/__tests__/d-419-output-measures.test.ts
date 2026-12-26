/** D-419 §5.2 — what a finished run gives for `output.measures`: the number itself, or none. Never a zero in its place. */
import { describe, expect, it } from 'vitest';
import type { NamespaceStores, RecipeDefinition, RecipeMeasure, RecipeStep } from '@recued/contracts';
import { executeRecipe } from '../execute.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const noIngredients: IngredientExecutor = async (slug) => { throw new Error(`unexpected ingredient ${slug}`); };
const run = async (steps: unknown[], measures: RecipeMeasure[], over: Partial<ExecutionContext> = {}) => {
  const recipe: RecipeDefinition = {
    recipe_id: 'probe', version: 1, ttl: 0, metadata: { name: 'p', description: 'd', author: 'a', supported_platforms: [] },
    variables: {}, prefetch_steps: [], steps: steps as RecipeStep[], output: { render: [], measures },
  };
  const stores: NamespaceStores = { vault: {}, config: {}, context: {}, meta: {}, step: {} };
  return executeRecipe({ recipe, stores, ingredientExecutor: noIngredients, ...over } as ExecutionContext);
};
const value = (id: string, given: unknown) => ({ id, transform: 'default', value: given });
const owed: RecipeMeasure = { label: 'Still owed', value: '{{step.total}}', unit: '{{step.unit}}', complete: '{{step.whole}}' };
const measured = async (total: unknown, whole: unknown = true) =>
  (await run([value('total', total), value('unit', ' EUR '), value('whole', whole)], [owed])).measures;

describe('D-419 — the numbers of a finished run', () => {
  it('gives each as a number, with its unit and whether it is complete', async () => {
    expect(await measured(7200.5)).toEqual([{ label: 'Still owed', value: 7200.5, unit: 'EUR', complete: true }]);
    expect(await measured(0)).toEqual([{ label: 'Still owed', value: 0, unit: 'EUR', complete: true }]);
  });

  it('reads a decimal as Records writes one, and no other text', async () => {
    expect((await measured('7200.0000'))?.[0]?.value).toBe(7200);
    expect((await measured('-12.5'))?.[0]?.value).toBe(-12.5);
    for (const text of ['USD 7200', '7,200', '', '1e3', '12 of 40']) expect([text, (await measured(text))?.[0]?.value]).toEqual([text, null]);
  });

  it('⛔ is no number, never a zero, for a step that gave none or did not run', async () => {
    for (const none of [null, false, [], {}, Number.NaN]) expect((await measured(none))?.[0]?.value).toBeNull();
    const skipped = await run([value('unit', 'EUR'), { ...value('total', 5), skip_when: '{{step.unit}} equal EUR' }, value('whole', true)], [owed]);
    expect(skipped.measures?.[0]).toEqual({ label: 'Still owed', value: null, unit: 'EUR', complete: true });
    const stopped = await run([{ ...value('unit', 'EUR'), stop_when: '{{step.unit}} equal EUR' }, value('total', 5), value('whole', true)], [owed]);
    expect(stopped.success).toBe(true);
    expect(stopped.measures?.[0]).toMatchObject({ value: null, complete: false });
  });

  it('says what the number leaves out when the run does, and nothing when it leaves nothing out', async () => {
    const left = async (said: unknown) => (await run([value('total', 5), value('said', said)],
      [{ label: 'n', value: '{{step.total}}', complete: true, not_counted: '{{step.said}}' }])).measures?.[0]?.not_counted;
    expect(await left(' Two in dollars are not counted. ')).toBe('Two in dollars are not counted.');
    for (const none of ['', '  ', null, 3, false]) expect(await left(none)).toBeUndefined();
    expect(await left('x'.repeat(500))).toHaveLength(200);
  });

  it('is complete only when the run says true, or the author says it always is', async () => {
    for (const said of ['true', 1, null, {}]) expect((await measured(5, said))?.[0]?.complete).toBe(false);
    expect((await run([value('total', 5)], [{ label: 'n', value: '{{step.total}}', complete: true }])).measures).toEqual([{ label: 'n', value: 5, complete: true }]);
  });

  it('gives none on a run that failed', async () => {
    const failed = await run([value('total', 5), value('unit', 'EUR'), { ...value('whole', true), fail_on: '{{step.whole}} equal true', fail_reason: 'no' }], [owed]);
    expect(failed.success).toBe(false);
    expect(failed.measures).toBeUndefined();
  });
});
