import { createHash } from 'node:crypto';
import type { RecipeDefinition } from '@recued/contracts';
import { canonicalJsonString, canonicalRecipeDefinition } from '@recued/recipes';
import recipe from './browser-frame-text-recipe.generated.json';
import currentRecipe from './current-video-frame-text-recipe.generated.json';

export const VIDEO_FRAME_TEXT_RECIPE_ID = recipe.recipe_id;
export const CURRENT_VIDEO_FRAME_TEXT_RECIPE_ID = currentRecipe.recipe_id;
const identity = (definition: typeof recipe | typeof currentRecipe) => createHash('sha256')
  .update(canonicalJsonString(canonicalRecipeDefinition(definition as unknown as RecipeDefinition))).digest('hex');
export const VIDEO_FRAME_TEXT_RECIPE_SHA256 = identity(recipe);
export const CURRENT_VIDEO_FRAME_TEXT_RECIPE_SHA256 = identity(currentRecipe);

/** Bind the authored recipe in the caller's scope. Only template references
 * from the authored recipe are rewritten. Actual input values stay in config. */
export function frameTextPlan(
  prefix: string,
  bindings: Record<keyof typeof currentRecipe.variables, string> & Partial<Record<'caption' | 'at_seconds', string>>,
  target: string,
  current = false,
) {
  const definition = current ? currentRecipe : recipe;
  const bind = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(/\{\{(?:config\.([a-z_]+)|step\.([a-z_]+)([^}]*))\}\}/gu,
        (_match, variable: keyof typeof recipe.variables | undefined, step: string, path: string) => {
          if (variable === undefined) return `{{step.${prefix}_${step}${path}}}`;
          const binding = bindings[variable];
          if (binding === undefined) throw new Error('Missing frame recipe binding for ' + variable);
          return binding;
        });
    }
    if (Array.isArray(value)) return value.map(bind);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, bind(item)]));
  };
  const steps = definition.steps.map((step) => {
    const bound = bind(step) as Record<string, unknown>;
    return {
      ...bound, id: `${prefix}_${step.id}`,
      ...(step.op?.startsWith('core.dom.') && bound.args !== null && typeof bound.args === 'object'
        ? { args: { ...bound.args, target } } : {}),
    };
  });
  return {
    steps,
    output: definition.output.render.map(part => ({ ...part, source: part.source.replace(/^step\./u, `step.${prefix}_`) })),
    dependsOn: definition.depends_on,
  };
}
