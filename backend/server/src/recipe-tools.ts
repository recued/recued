/** Which installed recipe is a tool, and under what name. One rule, for the registry's list of them all
 *  (`createChatTier2Source`) and for the few a key was granted, looked up by name (`mcp-key-tools.ts`): the contract a run
 *  starts with is checked again before it writes, and a recipe found by one and not the other would refuse the write. */
import type { RecipeDefinition } from '@recued/contracts';
import { formatTier2ToolName, isRecipeChatExposed } from '@recued/recipes';

import { appToolName, codeOfToolName, toolNameCode } from './raw-op-tool-catalog.js';
import type { RecipeStore } from './recipe-store.js';

type Recipes = Pick<RecipeStore, 'get' | 'getStored'>;

export interface RecipeTool {
  readonly recipe_id: string;
  /** The stored row's; a bundled recipe has none, so its author. */
  readonly publisher_id: string;
  readonly recipe: RecipeDefinition;
  /** 2026-07-02 default flip: saved by the owner (Kitchen, compose, an authored recipe), so an absent `chat_exposed` means
   *  exposed. Bundled and pack recipes are distributed content, hidden unless their author opts in. */
  readonly user_authored: boolean;
}

/** The recipe under this id, or `null` when there is none or it is the kernel's own (`metadata.author: 'recued'`), which no
 *  catalog shows. Whether its author hides it is the caller's to ask (`isRecipeChatExposed`): the owner's grant can reach a
 *  hidden one. */
export const recipeTool = (store: Recipes, recipe_id: string): RecipeTool | null => {
  const recipe = store.get(recipe_id);
  if (!recipe || recipe.metadata?.author === 'recued') return null;
  const stored = store.getStored(recipe_id);
  return { recipe_id, publisher_id: stored?.publisher_id ?? recipe.metadata?.author ?? '', recipe,
    user_authored: stored?.source === 'inline' };
};

/** The recipe a tool name spells, `<publisher>/<recipe_id>`. A recipe id may hold a slash itself, so each slash is tried as
 *  the boundary: it is the one whose own publisher and id spell the name. */
export const recipeToolNamed = (store: Recipes, name: string): RecipeTool | null => {
  for (let at = name.indexOf('/'); at > 0; at = name.indexOf('/', at + 1)) {
    const found = recipeTool(store, name.slice(at + 1));
    if (found !== null && formatTier2ToolName(found.publisher_id, found.recipe_id) === name) return found;
  }
  return null;
};

/** The recipe an AI app means by the name it was given (`appToolName`), whoever may have it. That name ends with the recipe's
 *  id, or with the id's code: the ones it can be are few, and theirs is made again and compared. */
export const recipeToolOfApp = (store: Recipes & Pick<RecipeStore, 'ids'>, name: string): RecipeTool | null => {
  const code = codeOfToolName(name);
  return store.ids()
    .filter((id) => name.endsWith(`_${id}`) || (code !== undefined && toolNameCode(id) === code))
    .flatMap((id) => recipeTool(store, id) ?? [])
    .find((tool) => appToolName(formatTier2ToolName(tool.publisher_id, tool.recipe_id)) === name) ?? null;
};

/** The recipes a key has now, as the MCP door has them (`recipesSwitchedOn`), each looked up by its name: those its checklist
 *  names. ⛔ A seller's customer has only those their authors offer to AIs (D-247 D8): its checklist also names every recipe
 *  of a pack shared with all customers.
 *
 *  ⛔ NOT BY LISTING THE REGISTRY, for a check made before every write. A listing works out each recipe's connections: 140 to
 *  430 ms for 780 recipes (2026-11-08). It also reads the installed packs, and what is read while a plan is prepared (D-261)
 *  is what the plan depends on, so installing any pack ended a plan the owner had approved. */
export const grantedRecipeTools = (
  store: Recipes, checklist: Readonly<Record<string, boolean>>, { customer }: { readonly customer: boolean },
): string[] =>
  Object.keys(checklist).filter((name) => {
    const found = checklist[name] === true ? recipeToolNamed(store, name) : null;
    return found !== null && (!customer || isRecipeChatExposed(found.recipe, { user_authored: found.user_authored }));
  });
