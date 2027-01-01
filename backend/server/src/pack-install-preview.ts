/** D-247 D15 — what installing this pack will make the AI able to reach.
 *
 *  ## Why the SERVER answers this
 *
 *  ⛔⛔ THE MANIFEST CANNOT. `chat_exposed` lives on the recipe BODY, and 0 of
 *  2,310 shipped recipe refs across 340 packs carry one — `normalizeBulkPackInstallPlan`
 *  yields `{slug, version}` and the body is resolved at install time. A picker
 *  reasoning from the manifest alone can show a COUNT and cannot say WHICH.
 *
 *  ⇒ And it resolves through `resolvePackRecipeBodies`, the SAME function the
 *  install runs, for the reason `grant-op-universe.ts` states about its own
 *  derivation: *"the derivation IS the gate's read path, and two private copies
 *  would drift."* A preview that named different recipes from the ones the
 *  install enables is worse than no preview — the owner would have consented to a
 *  list that was never true.
 *
 *  ## ⛔ NO PRECISE-LOOKING FALLBACK
 *
 *  If the bodies cannot be resolved the preview says so (`resolved: false`) and
 *  the picker renders nothing rather than a number it cannot verify. A count the
 *  picker cannot stand behind is the assurance-shaped non-assurance this
 *  substrate refuses.
 *
 *  ## The three classes (D10) are CONSENT COPY, never a gate
 *
 *  Nothing rests on getting the class right except the sentence the owner reads:
 *  under D2 an open adapter's raw op stays OFF, and under D4 its destructive call
 *  still asks. ⚠ Which is also why an underivable closure reports `'unknown'`
 *  rather than guessing — a wrong label here is a wrong sentence, and a confident
 *  wrong sentence is worse than an honest blank. */

import {
  kernelOpForBackingSlug,
  kernelOpRiskTier,
  type BulkPackManifest,
  type IngredientManifest,
  type OperationRiskTier,
  type OwnerRecipeSwitch,
  type RecipeDefinition,
} from '@recued/contracts';
import { normalizeBulkPackInstallPlan, recipeOpIds } from '@recued/contracts';
import { isRecipeChatExposed } from '@recued/recipes';

import { resolvePackRecipeBodies } from './pack-install-handler.js';
import type { MarketplaceRecipeResult } from '@recued/marketplace';
import type { RecipeStore } from './recipe-store.js';

/** D10's discriminator. `unknown` is a real answer, not a fallback. */
export type RecipeGrantClass =
  | 'constraining'
  | 'read_adapter'
  | 'open_adapter'
  | 'unknown';

export interface PackInstallPreviewRecipe {
  readonly publisher_id: string;
  readonly recipe_id: string;
  readonly name: string;
  readonly grant_class: RecipeGrantClass;
  /** The highest risk tier in the recipe's closure, or null when underivable. */
  readonly top_risk: OperationRiskTier | null;
  /** The closure, for the "grants X with no added constraint" sentence. */
  readonly operation_ids: readonly string[];
  /** The owner's own switch for it as it stands (D15.1). Absent where there is none yet. */
  readonly owner_switch?: OwnerRecipeSwitch;
}

export interface PackInstallPreview {
  /** ⛔ false ⇒ the bodies could not be resolved. The picker must render NOTHING
   *  rather than a count, and the install proceeds under existing pack-level
   *  consent, unchanged. */
  readonly resolved: boolean;
  readonly will_enable: readonly PackInstallPreviewRecipe[];
  /** Refs that resolved but are NOT chat-exposed, so the install writes them
   *  closed. Surfaced as a count only — the owner is deciding about what opens. */
  readonly hidden_count: number;
  /** What every recipe the pack brings is called, the hidden ones too: the manifest names each by its
   *  slug alone, and the page that installs it listed "reconcile-meeting-outcomes-minutes (v3)". */
  readonly recipe_names?: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
}

export const RISK_RANK: Record<OperationRiskTier, number> = {
  read: 0, write: 1, admin: 2, destructive: 3,
};

/** Where the risk of what a recipe calls is read. */
export interface RecipeRiskLookups {
  /** The catalogs this server has now. */
  readonly getManifest: (slug: string) => IngredientManifest | undefined;
  /** What a pack's own action (`<publisher>.<pack>.<action>`) may do.
   *
   *  ⛔ `getManifest` CANNOT SAY BEFORE THE PACK IS INSTALLED: its actions are in no
   *  catalog yet, and that is when the level is picked. Without this, 429 of the 683
   *  recipes the shipped packs offer had no level at all, 211 of which only look, and 12
   *  that change something were listed as reading (counted 2026-12-23). */
  readonly packActionRisk?: ((opId: string) => OperationRiskTier | undefined) | undefined;
}

const TEMPLATED = '{{';

/** What one step may do: `undefined` when it calls nothing (a transform, a guard), `null`
 *  when nothing here can tell. */
const stepRisk = (
  step: Record<string, unknown>,
  { getManifest, packActionRisk }: RecipeRiskLookups,
): OperationRiskTier | null | undefined => {
  if (typeof step.op === 'string') {
    return step.op.includes(TEMPLATED) ? null : kernelOpRiskTier(step.op) ?? packActionRisk?.(step.op) ?? null;
  }
  if (typeof step.ingredient !== 'string') return undefined;
  if (step.ingredient.includes(TEMPLATED)) return null;
  const kernelOp = kernelOpForBackingSlug(step.ingredient);
  if (kernelOp !== undefined) return kernelOpRiskTier(kernelOp);
  const manifest = getManifest(step.ingredient);
  if (manifest?.operations === undefined) return manifest?.risk_tier ?? null;
  // A catalog holds many actions, and the step says which one it calls.
  const operation = (step.input as { operation?: unknown } | undefined)?.operation;
  return typeof operation === 'string' && Object.hasOwn(manifest.operations, operation)
    ? manifest.operations[operation]!.risk_tier ?? null
    : null;
};

/** True when the recipe NARROWS what its ops can do — the D10 `constraining`
 *  test, read off the authored body. */
const isConstraining = (recipe: RecipeDefinition, opCount: number): boolean => {
  if (opCount >= 2) return true;
  const steps = [...(recipe.steps ?? []), ...(recipe.prefetch_steps ?? [])] as ReadonlyArray<
    Record<string, unknown>
  >;
  for (const step of steps) {
    if (step.skip_when !== undefined || step.fail_on !== undefined) return true;
    // A transform step reshapes or filters — that is a constraint on what the
    // caller can get back, which is the point of the class.
    if (typeof step.transform === 'string') return true;
    const input = step.input;
    if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
      // A LITERAL arg (not a `{{ref}}`) is a pin: the caller cannot choose it.
      for (const v of Object.values(input as Record<string, unknown>)) {
        if (typeof v === 'string' && !v.includes('{{')) return true;
        if (typeof v === 'number' || typeof v === 'boolean') return true;
      }
    }
  }
  return false;
};

/** D-247 D15.1 — the most a recipe may do, over every step it can run: `read` when it
 *  calls nothing, `null` when any step's action cannot be told.
 *
 *  ⛔⛔ SHARED BY THE PREVIEW AND THE SEED ON PURPOSE. The preview tells the owner
 *  which tier a recipe sits at; the seed decides whether their chosen ceiling
 *  covers it. Two derivations would let the dialog promise one thing and the
 *  install write another — and the owner would have no way to see the
 *  disagreement.
 *
 *  ⛔ ONE STEP NOBODY CAN PLACE MAKES THE WHOLE RECIPE UNKNOWN. It used to be left out
 *  and the rest answered for it, so "read the mail, then call an action nobody has
 *  heard of" was a reading.
 *
 *  D-437 — an import may do what it saves with, which none of its steps says. */
export const recipeTopRisk = (
  recipe: RecipeDefinition,
  lookups: RecipeRiskLookups,
): OperationRiskTier | null => {
  let top: OperationRiskTier = 'read';
  const save = recipe.output?.import?.save;
  for (const step of [...(recipe.prefetch_steps ?? []), ...(recipe.steps ?? []), ...(recipe.trigger_steps ?? []),
    ...(save !== undefined ? [{ op: save }] : [])]) {
    const risk = stepRisk(step as unknown as Record<string, unknown>, lookups);
    if (risk === null) return null;
    if (risk !== undefined && RISK_RANK[risk] > RISK_RANK[top]) top = risk;
  }
  return top;
};

export interface PackInstallPreviewDeps extends RecipeRiskLookups {
  readonly recipeStore: Pick<RecipeStore, 'getBundled'>;
  readonly resolveMarketplaceRecipe?: (slug: string) => Promise<MarketplaceRecipeResult | null>;
  /** The owner's own switch for a recipe as it stands, and whether this install leaves it (D15.1). */
  readonly ownerSwitch?: (recipe: {
    readonly recipe_id: string;
    readonly publisher_id: string;
    readonly recipe: RecipeDefinition;
  }) => OwnerRecipeSwitch | undefined;
}

export const buildPackInstallPreview = async (
  manifest: BulkPackManifest,
  deps: PackInstallPreviewDeps,
): Promise<PackInstallPreview> => {
  let resolvedRefs;
  try {
    const plan = normalizeBulkPackInstallPlan(manifest);
    resolvedRefs = await resolvePackRecipeBodies(plan, manifest.publisher, deps);
  } catch {
    // ⛔ Fail to UNRESOLVED, never to an empty list. "Nothing will be enabled" and
    // "we could not tell" are different sentences and the owner acts on them
    // differently.
    return { resolved: false, will_enable: [], hidden_count: 0 };
  }

  const will_enable: PackInstallPreviewRecipe[] = [];
  const recipe_names: Array<{ slug: string; name: string }> = [];
  let hidden_count = 0;
  for (const ref of resolvedRefs) {
    const body = ref.recipe?.recipe;
    if (body == null) return { resolved: false, will_enable: [], hidden_count: 0 };
    const name = body.metadata?.name?.trim();
    if (name) recipe_names.push({ slug: ref.slug, name });
    // Pack content, so `user_authored` is false — the same call the seed makes.
    if (!isRecipeChatExposed(body, { user_authored: false })) {
      hidden_count += 1;
      continue;
    }
    const ops = [...new Set(recipeOpIds(body))].sort();
    const top_risk = recipeTopRisk(body, deps);
    // ⛔ What nobody can place is `unknown` even where the recipe narrows it: "a narrower
    // capability than the operations it uses" would be a claim about actions nobody read.
    const grant_class: RecipeGrantClass = top_risk === null
      ? 'unknown'
      : isConstraining(body, ops.length)
        ? 'constraining'
        : top_risk === 'read'
          ? 'read_adapter'
          : 'open_adapter';
    const owner_switch = deps.ownerSwitch?.(ref.recipe!);
    will_enable.push({
      publisher_id: ref.recipe!.publisher_id,
      recipe_id: ref.recipe!.recipe_id,
      name: body.metadata?.name ?? ref.recipe!.recipe_id,
      grant_class,
      top_risk,
      operation_ids: ops,
      ...(owner_switch === undefined ? {} : { owner_switch }),
    });
  }
  return { resolved: true, will_enable, hidden_count, recipe_names };
};
