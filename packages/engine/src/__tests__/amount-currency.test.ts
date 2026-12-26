/** A recipe says which currency its amounts are in (`metadata.currency`), usually by naming the step that asks the service.
 *  So nothing it writes may be worked out, or brought back from an earlier run, without that answer. */
import { createInMemoryStore } from '@recued/cache';
import type { NamespaceStores, RecipeDefinition } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { executeRecipe } from '../execute.js';
import { settleSteps } from '../settled-steps.js';

const recipe = {
  recipe_id: 'pipeline', version: 1, ttl: 3600,
  metadata: { name: 'Pipeline', description: 'test', author: 'test', supported_platforms: [], currency: '{{step.shop.companyCurrency}}' },
  variables: {}, prefetch_steps: [{ id: 'shop', ingredient: 'shop-reader', optional: true }],
  steps: [
    { id: 'line', transform: 'template', template: 'Open: {{config.total:currency}}' },
    { id: 'lines', transform: 'map', array: [{ amount: '250' }], expression: 'Deal of {{item.amount:currency}}' },
    { id: 'table', transform: 'to_table', array: [{ amount: 250 }], columns: [{ field: 'amount', label: 'Amount', format: 'currency' }] },
    { id: 'card', transform: 'to_summary', fields: [{ label: 'Open', value: '{{config.total}}', format: 'currency' }] },
  ],
  output: { render: [] },
} as unknown as RecipeDefinition;
const stores = (): NamespaceStores => ({ vault: {}, config: { total: 12_000 }, context: {}, meta: {}, step: {} });
const cache = createInMemoryStore();

/** What the recipe writes when the service gives this answer. Every run shares one cache, as an owner's do. */
const run = async (answer: () => unknown): Promise<unknown[]> => {
  const result = await executeRecipe({ recipe, stores: stores(), ingredientExecutor: async () => answer(),
    stepCache: { store: cache, ingredientPolicy: () => ({ cacheable: false, ttl_seconds: 0 }) } } as Parameters<typeof executeRecipe>[0]);
  const { line, lines, table, card } = Object.fromEntries(result.steps.map((log) => [log.id, log.result])) as Record<string, never>;
  return [line, lines, (table as { columns: { currency: unknown }[] }).columns[0]!.currency, (card as { fields: { currency: unknown }[] }).fields[0]!.currency];
};

describe('a recipe that asks which currency its amounts are in', () => {
  it('writes every amount in it, and each run\'s own: never the one an earlier run was told', async () => {
    expect(await run(() => ({ companyCurrency: 'EUR' }))).toEqual(['Open: €12,000.00', ['Deal of €250.00'], 'EUR', 'EUR']);
    expect(await run(() => ({ companyCurrency: 'USD' }))).toEqual(['Open: $12,000.00', ['Deal of $250.00'], 'USD', 'USD']);
    expect(await run(() => ({ companyCurrency: 'EUR' }))).toEqual(['Open: €12,000.00', ['Deal of €250.00'], 'EUR', 'EUR']);
  });

  it('⛔ writes them without a sign when it gets no answer', async () => {
    expect(await run(() => { throw new Error('not allowed'); })).toEqual(['Open: 12,000.00', ['Deal of 250.00'], null, null]);
  });

  it('⛔ and none is worked out before the run, which has not asked yet; one that says nothing still is, in dollars', () => {
    const settled = (metadata: object) => settleSteps({ ...recipe, metadata } as RecipeDefinition, stores()).values;
    expect(settled(recipe.metadata)).not.toHaveProperty('line');
    expect(settled({ ...recipe.metadata, currency: undefined })).toMatchObject({ line: 'Open: $12,000.00' });
  });
});
