/** A result page as a person reads it, for tests: the page that a run's output draws, and its text piece by piece. */
import type { executeRecipe } from '@recued/engine';

import { createResultActionRegistry, renderRecipeResultPanel } from '../../recipes/recipe-result-panel.js';

export const pageOf = (recipe: { readonly recipe_id: string }, output: Awaited<ReturnType<typeof executeRecipe>>['output']): string => {
  const id = recipe.recipe_id, installed = [{ recipe_id: id, publisher_id: 'recued-core', version: 1, recipe_hash: 'h', recipe, source: 'local', installed_at: 1 }] as unknown as Parameters<typeof renderRecipeResultPanel>[1];
  return renderRecipeResultPanel({
    route_recipe_id: id, source_recipe_id: null, render_recipe_id: id, origin: 'recipe-detail',
    result: { recipe_id: id, recipe_hash: 'h', success: true, output, steps: [], errors: [], duration_ms: 12 },
  } as unknown as Parameters<typeof renderRecipeResultPanel>[0], installed, createResultActionRegistry(installed, null, false, new Set(), new Map(), new Set()), new Map(), new Map(), false, { recipe_detail: true, show_provenance: false });
};

const CHARACTERS: Readonly<Record<string, string>> = { '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
/** What a person sees, one piece for each element: nothing of a closed fold. */
export const piecesOf = (html: string): string[] => html.replace(/<details(?![^>]*\bopen\b)[^>]*>[\s\S]*?<\/details>/g, ' ').replace(/<(script|style|template)[\s\S]*?<\/\1>/g, ' ')
  .split(/<[^>]+>/).map((text) => text.replace(/&(?:quot|#39|lt|gt|amp);/g, (one) => CHARACTERS[one]!).trim()).filter(Boolean);
