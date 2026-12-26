import { isProvablyReadOnly } from '@recued/contracts';
import { readPackOperations, type PackOperationSource } from './pack-operation-source.js';
import { resolveRecipeId } from './recipe-tool-name.js';
import type { RecipeStore } from './recipe-store.js';

/** 2026-12-24 — whether a recipe only reads, by the proof the recipe list shows (`provably_read_only`): one by its name, as
 *  Chat calls it, or one a call carries. A recipe that is not there, and any step the proof cannot place, is a no. On a source
 *  checkout, which has every pack, a search refused because its pack is not installed is a lookup that failed too. */
export const recipeOnlyReads = async (
  recipeStore: Pick<RecipeStore, 'get'>,
  recipe: string | object,
  packOperations: PackOperationSource,
): Promise<boolean> => {
  const body = typeof recipe === 'string' ? recipeStore.get(resolveRecipeId(recipe, recipeStore)) : recipe;
  return body ? isProvablyReadOnly(body as never, (await readPackOperations(packOperations))()) : false;
};
