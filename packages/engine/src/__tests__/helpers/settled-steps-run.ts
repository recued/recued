/** For the tests of `settled-steps.ts`: a recipe of a few steps, its settings, and the engine's own run of it to compare with. */
import type { NamespaceStores, RecipeDefinition } from '@recued/contracts';

import { executeRecipe } from '../../execute.js';

export type Step = Record<string, unknown> & { id: string };
export const CONFIG = { title: '  Water bill, March ', to: ['dana@example.com', 'kim@example.com'], count: 2, off: false, blank: '', file: 'file:1' };

export const recipeOf = (steps: readonly Step[], over: Partial<RecipeDefinition> = {}): RecipeDefinition => ({
  recipe_id: 'settled', version: 1, ttl: 0, metadata: { name: 'Settled', description: 'test', author: 'test', supported_platforms: [] },
  variables: {}, prefetch_steps: [], steps, output: { render: [] }, ...over,
} as unknown as RecipeDefinition);
export const stores = (config: Record<string, unknown> = CONFIG, context: Record<string, unknown> = {}): NamespaceStores =>
  ({ vault: {}, config, context, meta: {}, step: {} }) as unknown as NamespaceStores;

/** The engine's own run of these steps: each one's value, and where the run ended before its last. */
export const run = async (recipe: RecipeDefinition, config: Record<string, unknown> = CONFIG) => {
  const result = await executeRecipe({ recipe, stores: stores({ ...config }),
    ingredientExecutor: async (slug) => { throw new Error(`unexpected ingredient '${slug}'`); } });
  return { values: Object.fromEntries(result.steps.map((log) => [log.id, log.result])), ran: result.steps.map((log) => log.id) };
};

/** The engine's own run, every call answered: which steps made one. */
export const calls = async (steps: readonly Step[], config: Record<string, unknown> = CONFIG) => {
  const made = new Set<string>();
  const one = { id: '1', number: 1, ok: true, title: 'x', name: 'x', email: 'a@b.c' };
  const answer = { ...one, result: [one, one], items: [one], rows: [one], entries: [{ key: 'k', value: one }], stdout: 'x', exit_code: 1 };
  const result = await executeRecipe({ recipe: recipeOf(steps), stores: stores({ ...config }),
    ingredientExecutor: async (slug) => { made.add(slug); return answer; } });
  return { made: [...made], ran: new Set(result.steps.map((log) => log.id)) };
};
