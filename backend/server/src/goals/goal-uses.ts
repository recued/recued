/** D-419 slice 3 (§5.8, G4) — the packs its owner can let a goal use, what a goal reads each with, and what its number and
 *  its automations work with already, which is where the list they tick starts. ⛔ Nothing here lets a goal use anything:
 *  only its owner does. */

import {
  GOAL_LOOK_UP_ACTIONS, GOAL_PACK_REF, GOAL_USE_KINDS, GOAL_WEB_PACKS, getKernelOp, goalTurnSource, isExternallyExposableIngredient, operationPathTemplate, parseOpId, RAW_OP_TOOL_PREFIX, recipeBundleSharedPrefix, recipeOpIds,
  type ExecutionSource, type GoalPackChoice, type GoalUseKind, type GoalUses, type IngredientManifest, type RecipeDefinition,
} from '@recued/contracts';
import { formatTier2ToolName } from '@recued/recipes';

import { buildPackOpResolution, type InstalledPackScan } from '../pack-inventory.js';
import { declaredOpId } from '../raw-op-tool-catalog.js';
import { goalReadingProblems, type GoalNumberDeps } from './goal-number.js';
import { goalActionPath, type GoalActionPath } from './goal-targets.js';

export interface GoalReadsDeps {
  readonly installed: InstalledPackScan;
  readonly manifestOf: (slug: string) => IngredientManifest | null;
  /** What the proof that a recipe only reads needs: the one a goal's number passes. */
  readonly proof: GoalNumberDeps;
  /** The recipes that came with a pack, by the name its row is kept under. */
  readonly recipesOf: (pack_slug: string) => readonly string[];
  readonly publisherOf: (recipe_id: string) => string | undefined;
  /** Whether the owner lets their own AI run a recipe: what they turned off for it is off for their goals. */
  readonly runs: (publisher: string, recipe_id: string) => boolean;
}

export interface GoalPacksDeps extends GoalReadsDeps {
  /** Whether the owner's own switches let a source call one of a pack's actions, by the id its pack declares. */
  readonly granted: (source: ExecutionSource, operation: string) => boolean;
  /** The accounts connected for an app's catalog: none, the one a goal would use, or several with no default among them. */
  readonly account: (catalog: string) => 'none' | 'one' | 'pick';
  /** What a pack is called where its owner sees it. Its catalog's own name may be a code: a Records pack's, or that of one
   *  made from an MCP server's tools. */
  readonly nameOf?: (pack_slug: string) => Promise<string | undefined>;
}

/** "invoice-book" as words, for a pack whose name nothing keeps. */
const words = (slug: string): string => slug.split('-').map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join(' ');

/** The name each installed catalog goes by, where a pack can be found under two: a Records pack's own, not the code its
 *  row is kept under, and an app's that carries the catalog's name. ⛔ Without the open web's (`GOAL_WEB_PACKS`), or, for a
 *  question, those that can look it up alone, each with the actions that do. */
const packByCatalog = (
  deps: Pick<GoalPacksDeps, 'installed' | 'manifestOf'>, looksUp = false,
): Map<string, { readonly pack: string; readonly operations: ReadonlySet<string> }> => {
  const catalogs = new Map<string, { pack: string; operations: ReadonlySet<string> }>();
  for (const [pack, { catalog_slug, operations: all }] of buildPackOpResolution(deps.installed, deps.manifestOf)) {
    const records = deps.manifestOf(catalog_slug)?.surfaces?.records !== undefined;
    const operations = looksUp ? new Set([...all].filter((operation) => GOAL_LOOK_UP_ACTIONS.has(`${pack}.${operation}`))) : all;
    if (!GOAL_PACK_REF.test(pack) || (looksUp ? operations.size === 0 : GOAL_WEB_PACKS.has(pack)) || (catalogs.has(catalog_slug) && pack.endsWith(`.${catalog_slug}`) === records)) continue;
    catalogs.set(catalog_slug, { pack, operations });
  }
  return catalogs;
};

/** What a goal reads the packs it may use with, besides their own actions: their recipes that Recued can prove only read, as
 *  the tools they are called by. A pack that keeps the owner's records is read through these alone, since no AI is given its
 *  own actions (D-221 §3.3).
 *  ⛔ None that works with a pack the goal may not use as well. */
export const goalReads = async (deps: GoalReadsDeps): Promise<(packs: readonly string[]) => string[]> => {
  const problemsOf = await goalReadingProblems(deps.proof);
  const byCatalog = new Map([...packByCatalog(deps)].map(([catalog, { pack }]) => [catalog, pack]));
  const recipes = new Map<string, readonly string[]>();
  for (const { segments: [slug], value } of deps.installed()) {
    const { publisher, authored_pack_slug } = (value ?? {}) as { readonly publisher?: unknown; readonly authored_pack_slug?: unknown };
    if (typeof slug !== 'string' || typeof publisher !== 'string') continue;
    // A Records pack's row is kept under a code; its owner ticks it by its own name.
    for (const name of [slug, authored_pack_slug]) if (typeof name === 'string' && name !== '') recipes.set(`${publisher}.${name}`, deps.recipesOf(slug));
  }
  return (packs) => {
    const uses = new Set(packs.filter((pack) => !GOAL_WEB_PACKS.has(pack)));
    // What a pack keeps under its own name beside its records is the pack's as well: Rental Book's currency.
    const own = [...uses].flatMap((pack) => recipeBundleSharedPrefix(pack.replace('.', '/'), 'state') ?? []);
    return [...new Set([...uses].flatMap((pack) => recipes.get(pack) ?? []))].sort().flatMap((recipe_id) => {
      const recipe = deps.proof.recipeOf(recipe_id); const publisher = deps.publisherOf(recipe_id);
      if (recipe === null || publisher === undefined || !deps.runs(publisher, recipe_id) || problemsOf(recipe, false, own).length > 0) return [];
      return recipeOpIds(recipe, { byOpId: new Map(), byCatalog }).every((id) => uses.has(id.split('.').slice(0, 2).join('.')))
        ? [formatTier2ToolName(publisher, recipe_id)] : [];
    });
  };
};

/** Where one of the packs' actions finds the record it works on, by the tool a goal calls it as. */
export const goalActionPaths = (deps: Pick<GoalPacksDeps, 'installed' | 'manifestOf'>): ((tool: string) => GoalActionPath | undefined) => (tool) => {
  const [publisher, pack, ...operation] = tool.startsWith(RAW_OP_TOOL_PREFIX) ? tool.slice(RAW_OP_TOOL_PREFIX.length).split('.') : [];
  const catalog = buildPackOpResolution(deps.installed, deps.manifestOf).get(`${publisher ?? ''}.${pack ?? ''}`)?.catalog_slug;
  const path = catalog === undefined ? undefined : operationPathTemplate(deps.manifestOf(catalog), operation.join('.'));
  return path === undefined ? undefined : goalActionPath(operation.join('.'), path);
};

/** What each of a goal's packs is called where its owner sees it, one that is gone too. */
export const goalPackNames = (deps: Pick<GoalPacksDeps, 'installed' | 'manifestOf' | 'nameOf'>) => {
  const catalogOf = new Map([...packByCatalog(deps)].map(([catalog, { pack }]) => [pack, catalog]));
  return async (pack: string): Promise<string> => {
    const slug = pack.slice(pack.indexOf('.') + 1);
    const manifest = deps.manifestOf(catalogOf.get(pack) ?? '');
    return (await deps.nameOf?.(slug)) ?? (manifest !== null && manifest.surfaces?.records === undefined && manifest.name !== '' ? manifest.name : words(slug));
  };
};

/** Each pack that keeps records here or reaches a connected app, and of which a goal's turn would be given anything. */
export const goalPacks = async (deps: GoalPacksDeps): Promise<GoalPackChoice[]> => {
  const reads = await goalReads(deps); const nameOf = goalPackNames(deps);
  const packs = await Promise.all([...packByCatalog(deps)].map(async ([catalog, { pack, operations }]): Promise<GoalPackChoice | undefined> => {
    const manifest = deps.manifestOf(catalog);
    if (manifest === null) return undefined;
    const kind = manifest.surfaces?.records !== undefined ? 'records' : 'app';
    const account = kind === 'app' && manifest.kind === 'connection' ? deps.account(catalog) : 'one';
    if (account === 'none') return undefined;
    const source = goalTurnSource({ goal_id: '-', wake_id: '-', uses: { kinds: [], packs: [pack] } }, { chat_session_id: '-', turn_id: '-' });
    const acts = isExternallyExposableIngredient(manifest) && [...operations].some((operation) => deps.granted(source, declaredOpId(manifest, operation)));
    if (!acts && reads([pack]).length === 0) return undefined;
    return { pack, name: await nameOf(pack), kind, ...(account === 'pick' ? { pick_account: true as const } : {}) };
  }));
  return packs.filter((one) => one !== undefined).sort((a, b) => a.name.localeCompare(b.name) || a.pack.localeCompare(b.pack));
};

/** The HTTP Toolkit's recipes that read a page. ⛔ Not the one that saves a file. */
const PAGE_RECIPES = ['get-web-address', 'read-web-address'] as const;

/** What a goal's questions for the web are looked up with (§5.8, G4): the web packs its owner set up, each with the one
 *  account it would use, and beside them the recipes that read a page. Nothing without a pack: those recipes open an
 *  address, and find none.
 *  ⛔ For the turn that is given a question and nothing else: never for one that reads the owner's things. */
export const goalWeb = async (deps: GoalPacksDeps): Promise<{ readonly packs: readonly string[]; readonly reads: readonly string[] } | undefined> => {
  const packs = [...packByCatalog(deps, true)].flatMap(([catalog, { pack, operations }]) => {
    const manifest = deps.manifestOf(catalog);
    if (manifest === null || !isExternallyExposableIngredient(manifest) || (manifest.kind === 'connection' && deps.account(catalog) !== 'one')) return [];
    const source = goalTurnSource({ goal_id: '-', wake_id: '-', uses: { kinds: [], packs: [pack] }, looks_up: true }, { chat_session_id: '-', turn_id: '-' });
    return [...operations].some((operation) => deps.granted(source, declaredOpId(manifest, operation))) ? [pack] : [];
  }).sort();
  if (packs.length === 0) return undefined;
  const problemsOf = await goalReadingProblems(deps.proof);
  const reads = PAGE_RECIPES.flatMap((recipe_id) => {
    const recipe = deps.proof.recipeOf(recipe_id);
    return recipe !== null && deps.publisherOf(recipe_id) === 'recued-core' && deps.runs('recued-core', recipe_id) && problemsOf(recipe, true).length === 0
      ? [formatTier2ToolName('recued-core', recipe_id)] : [];
  });
  return { packs, reads };
};

const KIND_OF_ENTITY: Readonly<Record<string, GoalUseKind>> = { mail: 'mail', calendar: 'calendar', file: 'files', contact: 'contacts' };

/** What a recipe works with, read from its steps: of the owner's mail, calendar, files and contacts, and of their packs. */
export const recipeUsesReader = (deps: Pick<GoalPacksDeps, 'installed' | 'manifestOf'>): ((recipe: RecipeDefinition | null) => GoalUses | undefined) => {
  const byCatalog = new Map([...packByCatalog(deps)].map(([catalog, { pack }]) => [catalog, pack]));
  const known = new Set(byCatalog.values());
  return (recipe) => {
    if (recipe === null) return undefined;
    const kinds = new Set<GoalUseKind>(); const packs = new Set<string>();
    for (const id of recipeOpIds(recipe, { byOpId: new Map(), byCatalog })) {
      if (parseOpId(id)?.tier === 'kernel') {
        const kind = KIND_OF_ENTITY[getKernelOp(id)?.entity ?? ''];
        if (kind !== undefined) kinds.add(kind);
        continue;
      }
      const pack = id.split('.').slice(0, 2).join('.');
      if (known.has(pack)) packs.add(pack);
    }
    // The one read over several of the stores names which in its input.
    for (const step of [...recipe.prefetch_steps ?? [], ...recipe.steps ?? [], ...recipe.trigger_steps ?? []]) {
      const input = 'input' in step ? step.input as { readonly collection?: unknown } | undefined : undefined;
      const kind = typeof input?.collection === 'string' ? KIND_OF_ENTITY[input.collection.replace(/^data\./u, '')] : undefined;
      if (kind !== undefined) kinds.add(kind);
    }
    return kinds.size === 0 && packs.size === 0 ? undefined : { kinds: GOAL_USE_KINDS.filter((kind) => kinds.has(kind)), packs: [...packs].sort() };
  };
};
