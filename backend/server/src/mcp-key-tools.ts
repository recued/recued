/** What a key may reach: the `allowed_tools` of the contract its runs are checked against.
 *
 *  ⛔ ONE LIST, READ TWICE. A run takes its contract when it starts (`buildMcpContractSnapshot`), and the contract is
 *  read again from the live stores when the owner answers and just before a write of theirs is made
 *  (`approval-resume-authority.ts`). The second reading must find what the first did. They were two lists kept alike by
 *  hand, and the second had neither the recipes a key was granted nor the Records tools those use, so a key the owner
 *  had answered "Always" for was refused at every write to a pack's records ("The original contract permissions
 *  changed"), and one that may run any recipe lost the very write they had said yes to (2026-12-22). Add what a key may
 *  reach HERE, and both have it. */
import {
  KERNEL_OP_REGISTRY,
  MCP_INGREDIENT_TOOL_PREFIX,
  cliPrincipalFromExecutionSource,
  isCliIngredient,
  isGrantableKernelOp,
  type ExecutionSource,
} from '@recued/contracts';

import type { RecipeStore } from './recipe-store.js';
import { recipeUsesInstalledRecordsOperation } from './records/non-owner-exposure.js';
import type { RecordsStore } from './records/store.js';
import type { ServerExecutorConfig } from './server-executor.js';

/** Whether the key's own checklist has a tool, by its name on the wire. ⛔ What the owner chose for it, never an author's
 *  default: a kernel op is available to the owner by default, and reading defaults here would open 116 slugs, 53 of them
 *  reads (`email-list`, `mail-get`), to every app that ever connects. */
type HasTool = (tool_name: string) => boolean;

export interface KeyIngredientsDeps {
  readonly manifests: Pick<ServerExecutorConfig['manifests'], 'get' | 'slugs'>;
  readonly cliReachableSlugsForPrincipal?: ((principal: string) => ReadonlyArray<string>) | undefined;
}

export interface McpKeyToolsDeps extends KeyIngredientsDeps {
  /** The recipes that are tools, by name: every one, or at least every one this key was granted (`recipe-tools.ts`). */
  readonly recipeTools: () => ReadonlyArray<string>;
  readonly recipeStore?: Pick<RecipeStore, 'get'> | undefined;
  /** Absent: no Records tool is reached. */
  readonly recordsStore?: Pick<RecordsStore, 'isInstalledOperationId' | 'isInstalledCatalogOperation'> | undefined;
}

/** D-182 §8 — the local-program ingredients this key's contract was allowed to reach (§7.2), at any risk.
 *
 *  A `cli` ingredient can never be granted as a tool of its own (§8), so without this a recipe the key runs would be
 *  refused at its cli step (`tool_not_in_contract`) before the catalog gateway asks whether this operation, at its risk,
 *  is allowed. This only lets the step get that far: a grant to read never carries a delete, and a direct call to the
 *  ingredient stays refused at dispatch.
 *
 *  ⛔ Only real `cli` ingredients: `cli.reachability.set` does not check what its row names, so a stray row for another
 *  kind would otherwise get in. A store that cannot be read allows none. */
const reachableCliSlugs = (deps: KeyIngredientsDeps, source: ExecutionSource, installed: ReadonlySet<string>): readonly string[] => {
  const principal = cliPrincipalFromExecutionSource(source);
  if (deps.cliReachableSlugsForPrincipal === undefined || principal === null) return [];
  try {
    return deps.cliReachableSlugsForPrincipal(principal)
      .filter((slug) => installed.has(slug) && isCliIngredient(deps.manifests.get(slug)));
  } catch {
    return [];
  }
};

/** The ingredients a key reaches by its own grants, naming no recipe: what the AI gateway's door starts a run with
 *  (`listContractAllowedToolSlugs`), and all a plan approved ahead of time is given (D-261).
 *
 *  An ingredient is granted by its tool on the wire (`recued_ingredient_<slug>`), and a kernel op by its op id (D-232
 *  § 20.20), while a step is checked by its ingredient's slug, so both are turned into slugs here. ⚠ Only ingredients this
 *  server has: the registry of ops is a fixed list, and asking the checklist about all of them reached it for a seller's
 *  customer, whose contract is its only gate. */
export const keyIngredients = (deps: KeyIngredientsDeps, source: ExecutionSource, hasTool: HasTool): string[] => {
  const slugs = deps.manifests.slugs();
  const installed = new Set(slugs);
  return [...new Set([
    ...slugs.filter((slug) => hasTool(slug) || hasTool(`${MCP_INGREDIENT_TOOL_PREFIX}${slug}`)),
    ...reachableCliSlugs(deps, source, installed),
    ...KERNEL_OP_REGISTRY.flatMap(({ op, backing_slug }) => backing_slug !== undefined && installed.has(backing_slug)
      && isGrantableKernelOp(op) && hasTool(op) ? [backing_slug] : []),
  ])];
};

/** Everything a key reaches at the MCP door: its ingredients, the recipes it was granted, and the Records tools they use.
 *
 *  A granted recipe is named `<publisher>/<recipe_id>`, which is what lets its own steps run under that grant (D-232
 *  § 20.19, `grantingRecipeEntry`). ⚠ Safe beside slugs only because a slug never contains `/`. A key that may run any
 *  recipe names none, so each step of what it runs is still checked by itself.
 *
 *  A pack's Records tools are never offered or granted by themselves (D-221 §3.3, `isExternallyExposableIngredient`): they
 *  are here only when the key can run a recipe that uses one, or any recipe. */
export const mcpKeyTools = (deps: McpKeyToolsDeps, source: ExecutionSource, hasTool: HasTool): string[] => {
  const recipes = deps.recipeTools().filter((name) => {
    const slash = name.indexOf('/');
    return slash > 0 && slash !== name.length - 1 && hasTool(name);
  });
  const { recordsStore } = deps;
  const usesRecords = (name: string): boolean => {
    const recipe = deps.recipeStore?.get(name.slice(name.indexOf('/') + 1)) ?? null;
    return recipe !== null && recordsStore !== undefined && recipeUsesInstalledRecordsOperation(recipe, {
      isOperationId: (operation_id) => recordsStore.isInstalledOperationId(operation_id),
      isCatalogOperation: (catalog, operation) => recordsStore.isInstalledCatalogOperation(catalog, operation),
    });
  };
  const records = recordsStore !== undefined
    && (hasTool('recued_runRecipe') || hasTool('recipe.run') || recipes.some(usesRecords));
  return [...new Set([
    ...keyIngredients(deps, source, hasTool),
    ...recipes,
    ...(records ? deps.manifests.slugs().filter((slug) => deps.manifests.get(slug)?.surfaces?.records !== undefined) : []),
  ])];
};
