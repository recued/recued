import type { RecipeDefinition } from '@recued/contracts';
import { receptionWorkflowBefore } from '@recued/ingredient-authoring';
import { canonicalRecipeDefinition, hashRecipe } from '@recued/recipes';

/** Whether a stored recipe is still the one a held run was asked with (`Checkpoint.recipe_source_hash`). 2026-12-25 — the
 *  workflows behind the owner's own links got names a person knows, and a hold from before still counts them as unchanged. */
export const isRecipeOfHold = (recipe: RecipeDefinition, recipe_source_hash: string | undefined): boolean =>
  [recipe, receptionWorkflowBefore(recipe)]
    .some((one) => one !== undefined && hashRecipe(canonicalRecipeDefinition(one)) === recipe_source_hash);
