/** D-437 §4.8 — running a recipe that imports begins its import, and comes back at once with how far it is. Asked again, it
 *  says the same of the one under way. */
import { recordsPrincipalFromExecutionSource, type Channel } from '@recued/contracts';
import { hashRecipe } from '@recued/recipes';

import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { resolveRecipePublisher } from '../recipe-grant-identity.js';
import { runBearerToolNames } from '../recipe-resume-authority.js';
import type { ExecuteRequest, ExecuteResponse, InternalExecuteOverrides } from '../types.js';
import { refuseImport } from '../unattended-settings-gate.js';
import { importProgress } from './import-words.js';

/** Where someone is there who asked for it. ⛔ A scheduled prompt and a goal run recipes as the owner too, with nobody there. */
const SOMEONE_ASKED: ReadonlySet<Channel> = new Set(['user', 'chat', 'messenger', 'mcp']);

/** What the owner's page, their chat and an app's call ask before they run a recipe. Undefined: it is no import, and runs as any
 *  recipe does. So does one that comes with its body, as Kitchen tries a recipe: it reads the first part, and that is all. */
export const beginImport = async (deps: Pick<ExecuteHandlerDeps, 'recipeStore' | 'imports'>, request: ExecuteRequest,
  { entry_tool_name }: Pick<InternalExecuteOverrides, 'entry_tool_name'> = {}): Promise<ExecuteResponse | undefined> => {
  const { recipe_id, execution_source, config, connections, dish_id, instance_id } = request, start = deps.imports?.start;
  if (start === undefined || request.recipe !== undefined || recipe_id === undefined || execution_source === undefined) return undefined;
  const recipe = deps.recipeStore.get(recipe_id);
  // Changed since its page was drawn: the run handler refuses that in its own words.
  if (recipe?.output?.import === undefined || (request.expected_recipe_hash ?? hashRecipe(recipe)) !== hashRecipe(recipe)) return undefined;
  if (!SOMEONE_ASKED.has(execution_source.channel) || recordsPrincipalFromExecutionSource(execution_source) === null) refuseImport(recipe);
  const at = Date.now(), publisher = resolveRecipePublisher(deps.recipeStore, recipe.recipe_id, recipe);
  const begun = await start({ recipe_id: recipe.recipe_id,
    ...(config !== undefined ? { config } : {}), ...(connections !== undefined ? { connections } : {}), ...(dish_id !== undefined ? { dish_id } : {}) },
  { execution_source,
    tool_names: runBearerToolNames(execution_source, { entry_tool_name, ...(publisher !== undefined ? { qualified: `${publisher}/${recipe.recipe_id}` } : {}) }),
    ...(instance_id !== undefined ? { instance_id } : {}), ...(entry_tool_name !== undefined ? { entry_tool_name } : {}) });
  if ('answer' in begun) return begun.answer;
  const said = [{ type: 'text' as const, data: importProgress(begun.import, 'owner') }];
  return { recipe_id: recipe.recipe_id, recipe_hash: hashRecipe(recipe), success: true, output: { render: said, sidebar: said }, steps: [], errors: [],
    duration_ms: Date.now() - at, import: begun.import };
};
