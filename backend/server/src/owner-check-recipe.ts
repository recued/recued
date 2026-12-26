/** D-410 ruling 16, part 5 — a recipe as the evidence of one of the owner's own checks (spec §3.8: "a recipe that only
 *  reads, its output compared"). A company's own logic over its own systems: a budget left, an approval spread over
 *  two reads.
 *
 *  A recipe may be one only when Recued can prove, from its steps, each guard §3.8 says no check can drop:
 *  - it only reads (`isProvablyReadOnly`, the proof that lets a recipe run as a view), and costs nothing each run but
 *    Recued's own AI, which ruling 18 lets it ask (the form says it asks an AI at every call);
 *  - no AI step decides what the output a check names says (ruling 18, `recipeOutputAiReach`; `recipeAiSteps` counts a
 *    step it cannot resolve as one): only values read by rule vouch. An output whose record an AI step only chose
 *    vouches when the check ties it to the call; one the AI's reading never reaches vouches as if the recipe had none;
 *  - nothing Recued made vouches: it reads only through installed packs' reads, never Recued itself (a `core.*` op
 *    other than its AI, which reads none of its stores),
 *    the owner's Records (which runs write: a check on a Records read knows who wrote each record), or a store Recued
 *    keeps (`{{data.*}}`, `{{shared.*}}`, `{{vault.*}}`, a recipe's own `{{context.recipe.*}}`).
 *  The check keeps the recipe's hash from when it was proven, and runs only that recipe: one changed since vouches for
 *  nothing until the check is written again, which proves it again. The proof walks every installed pack's ops, so
 *  it runs when the check is written, not at each call. */
import {
  aiOutputReachOf, aiOutputReachOfSteps, getKernelOp, isProvablyReadOnly, kernelOpSpendsPerRun,
  parseOpId, recipeOpIds, recipeRecordsUsage, referableStepIds, refsIn,
  type AiOutputReach, type OwnerCheckRecipeOption, type PackOperationIndex, type RecipeDefinition,
} from '@recued/contracts';
import { canonicalJsonString, canonicalRecipeDefinition } from '@recued/recipes';
import { createHash } from 'node:crypto';

import { handleExecute, type ExecuteHandlerDeps } from './execute-handler.js';
import type { OwnerCheckRecipeRun } from './owner-check-sources.js';
import { readPackOperations, type PackOperationSource } from './pack-operation-source.js';
import { recipeAiSteps, type TriggerPreapprovalOpDeps } from './trigger-preapproval-ops.js';

export interface OwnerCheckRecipeDeps {
  readonly recipeOf: (recipe_id: string) => RecipeDefinition | null;
  /** Part 5b — the owner's own recipes: installed or saved on this server, never a bundled one they have not taken. */
  readonly ownRecipeIds?: () => readonly string[];
  /** The pack operations a recipe is read against, as `recipe.list` builds its read-only proof. */
  readonly packOperations: PackOperationSource;
  /** What tells an AI step from a read: the manifests and the installed packs' catalogs. */
  readonly opDeps: () => TriggerPreapprovalOpDeps;
}

/** The version a run of this recipe pins, as `handleExecute` hashes it (`authoredRecipeSha256`): a full sha256, since a
 *  check vouches by it, and a short hash a changed recipe could be made to match. */
export const ownerCheckRecipeSha256 = (recipe: RecipeDefinition): string =>
  createHash('sha256').update(canonicalJsonString(canonicalRecipeDefinition(recipe))).digest('hex');

/** A recipe proven for a check: its hash, the labels of its outputs, and the settings it declares. */
export interface OwnerCheckRecipeProof {
  readonly recipe_hash: string;
  /** Every output's label, in order. */
  readonly sections: readonly string[];
  readonly settings: readonly string[];
  /** Ruling 18 — the outputs an AI step's reading reaches, by label: `decided`, it decides what one says, which then
   *  vouches for nothing; `selected`, it only chose which record a read fetched or whether a step ran, and a check on
   *  that output must tie it to the call. An output not listed is one no AI step reaches. */
  readonly ai_sections?: Readonly<Record<string, AiOutputReach>>;
  /** It asks Recued's AI (a `core.ai.*` op) at every run: at every call the check reads it. */
  readonly asks_ai?: true;
}

/** Ruling 18 — what an AI step's reading reaches of each output, by label (`aiOutputReachOfSteps`). A read is a
 *  step that calls an op or an ingredient and is no AI step: the proof refuses every call that is not a read. */
export const recipeOutputAiReach = (
  recipe: RecipeDefinition, aiSteps: readonly string[],
): Record<string, AiOutputReach> => {
  const ai = new Set(aiSteps);
  const reads = new Set<string>();
  for (const where of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    for (const raw of (recipe[where] ?? []) as unknown[]) {
      const step = (raw ?? {}) as { id?: unknown; op?: unknown; ingredient?: unknown };
      if (typeof step.id === 'string' && !ai.has(step.id) && (typeof step.op === 'string' || typeof step.ingredient === 'string')) {
        reads.add(step.id);
      }
    }
  }
  const reach = aiOutputReachOfSteps(recipe as never, ai, reads);
  const stepIds = referableStepIds(recipe as never);
  const out: Record<string, AiOutputReach> = {};
  for (const section of outputsOf(recipe.output)) {
    const label = (section as { label?: unknown }).label;
    if (typeof label !== 'string' || label.trim().length === 0) continue;
    const got = aiOutputReachOf(section, reach, stepIds);
    if (got !== undefined) out[label] = out[label] === 'decided' ? 'decided' : got;
  }
  return out;
};

/** Recued's own AI: a `core.ai.*` op, which only computes over what it is given (it reads no store, reaches no one).
 *  Ruling 18 lets it sit in a check's recipe, its cost said on the form. */
const recuedAiOp = (op: string): boolean => parseOpId(op)?.tier === 'kernel' && getKernelOp(op)?.entity === 'ai';

/** Whether a recipe refers to a store Recued keeps: what it read there, Recued (or a run) wrote. All of `{{context}}` has
 *  what its last run kept in it. `own`: how the names start that are not Recued's after all. */
export const readsRecuedStore = (recipe: unknown, own: readonly string[] = []): boolean => refsIn(recipe).some(({ ns, path }) =>
  /^(?:data|shared|vault|context(?:\.recipe)?)$/.test(ns === 'context' && path !== '' ? `context.${path.split('.', 1)[0]}` : ns)
  && !own.some((start) => `${ns}.${path}`.startsWith(start)));

/** A recipe's outputs: `render`, the canonical surface, or a legacy recipe's `sidebar`, which the parser moves there.
 *  Never both: a run returns its sections in each, and one output counted twice is two outputs of that name. */
const outputsOf = <T>(output: { readonly render?: readonly T[]; readonly sidebar?: readonly T[] } | undefined): readonly T[] =>
  (output?.render ?? []).length > 0 ? output!.render! : output?.sidebar ?? [];

/** The labels of a recipe's outputs, in order, as a check names the one that is its evidence. */
export const recipeOutputLabels = (recipe: RecipeDefinition): string[] =>
  outputsOf(recipe.output)
    .map((section) => (section as { label?: unknown }).label)
    .filter((label): label is string => typeof label === 'string' && label.trim().length > 0);

type OwnerCheckRecipeVerdict = { readonly proof: OwnerCheckRecipeProof } | { readonly problems: readonly string[] };

/** The proof, ready for many recipes: the roster it walks is every pack's ops, so it is built once. */
const proverFor = async (deps: OwnerCheckRecipeDeps): Promise<(recipe: RecipeDefinition) => OwnerCheckRecipeVerdict> => {
  const roster = (await readPackOperations(deps.packOperations))();
  const opDeps = deps.opDeps();
  return (recipe) => proveWith(recipe, roster, opDeps);
};

/** Whether a recipe may be a check's evidence, with what the check needs of it; or why not, in the owner's words. */
export const proveOwnerCheckRecipe = async (deps: OwnerCheckRecipeDeps, recipe_id: string): Promise<OwnerCheckRecipeVerdict> => {
  const recipe = deps.recipeOf(recipe_id);
  if (recipe === null) return { problems: [`There is no recipe ${recipe_id} on this server.`] };
  return (await proverFor(deps))(recipe);
};

/** Part 5b — the owner's own recipes: installed or saved on this server (a stored row), never a bundled recipe they have
 *  not taken, nor one a test or one-shot run only registered in memory. */
export const ownRecipeIdsOf = (store: { ids(): string[]; getStored(recipe_id: string): unknown }): string[] =>
  store.ids().filter((recipe_id) => store.getStored(recipe_id) !== null);

/** Part 5b — the owner's own recipes a check may take its evidence from, by name: those the proof passes. A server that
 *  does not say which recipes are the owner's lists none. */
export const listOwnerCheckRecipes = async (deps: OwnerCheckRecipeDeps): Promise<OwnerCheckRecipeOption[]> => {
  if (deps.ownRecipeIds === undefined) return [];
  const prove = await proverFor(deps);
  return deps.ownRecipeIds().flatMap((recipe_id) => {
    const recipe = deps.recipeOf(recipe_id);
    if (recipe === null) return [];
    const verdict = prove(recipe);
    if (!('proof' in verdict)) return [];
    const ai = verdict.proof.ai_sections ?? {};
    const sections = verdict.proof.sections.filter((label) => ai[label] !== 'decided');
    const selected = sections.filter((label) => ai[label] === 'selected');
    return [{ recipe_id, name: recipe.metadata?.name || recipe_id, sections, settings: verdict.proof.settings,
      ...(selected.length > 0 ? { selected_sections: selected } : {}), ...(verdict.proof.asks_ai === true ? { asks_ai: true as const } : {}) }];
  }).sort((a, b) => a.name.localeCompare(b.name) || a.recipe_id.localeCompare(b.recipe_id));
};

const proveWith = (
  recipe: RecipeDefinition, roster: PackOperationIndex, opDeps: TriggerPreapprovalOpDeps,
): OwnerCheckRecipeVerdict => {
  const problems: string[] = [];
  if (!isProvablyReadOnly(recipe as never, roster)) {
    problems.push('It may change something, or does what Recued cannot read from its steps: a check\'s recipe only reads.');
  }
  // Ruling 18 — Recued's own AI may sit in a check's recipe (the owner, 2026-12-05: "yes go ahead"): one model call at
  // every call it checks, on the free pool or the owner's own key, which the form says. A metered vendor's op still
  // bars it, an AI vendor's among them.
  const ops = recipeOpIds(recipe as never, roster);
  if (ops.some((op) => !recuedAiOp(op) && (kernelOpSpendsPerRun(op) || roster.byOpId.get(op)?.row.spends_per_call === true))) {
    problems.push('It may cost something each run, and a check runs at every call.');
  }
  // Ruling 18 — an AI step bars only the outputs whose values its reading decides; it bars the recipe when that is
  // every output there is.
  const aiSteps = recipeAiSteps(recipe, opDeps);
  const aiSections = aiSteps.length > 0 ? recipeOutputAiReach(recipe, aiSteps) : {};
  const labels = recipeOutputLabels(recipe);
  if (labels.length > 0 && labels.every((label) => aiSections[label] === 'decided')) {
    problems.push('An AI step decides what each of its outputs says: only values read by rule vouch.');
  }
  if (ops.some((op) => parseOpId(op)?.tier === 'kernel' && !recuedAiOp(op))) {
    problems.push('It reads through Recued itself: a check\'s recipe reads only through installed packs\' reads.');
  }
  if (recipeRecordsUsage(recipe as never, roster).length > 0) {
    problems.push('It reads your Records, which runs write: a check on a Records read knows who wrote each record.');
  }
  if (readsRecuedStore(recipe)) {
    problems.push('It reads what Recued keeps itself, which Recued or a run may have written.');
  }
  const sections = recipeOutputLabels(recipe);
  if (sections.length === 0) problems.push('It shows nothing a check can name: give the output to compare a label.');
  if (problems.length > 0) return { problems };
  return { proof: { recipe_hash: ownerCheckRecipeSha256(recipe), sections, settings: Object.keys(recipe.variables ?? {}),
    ...(Object.keys(aiSections).length > 0 ? { ai_sections: aiSections } : {}),
    ...(ops.some(recuedAiOp) ? { asks_ai: true as const } : {}) } };
};

/** The first error a run reported, in a few words, for the check's refusal. */
export const runFailure = (errors: readonly unknown[]): string => {
  const first = errors[0] as { message?: unknown } | undefined;
  // A step's reason is written as a sentence, and each caller ends its own: a reason's full stop would double it.
  const said = typeof first?.message === 'string' ? first.message.slice(0, 200).replace(/[\s.]+$/u, '') : '';
  return said.length > 0 ? `: ${said}` : '';
};

/** Run a check's recipe as the owner's own run, every read fresh, only as it was proven: a recipe whose hash moved is
 *  refused before it runs. A run held for an approval, or one that did not finish, shows nothing. */
export const runOwnerCheckRecipe = async (
  deps: ExecuteHandlerDeps,
  input: { readonly recipe_id: string; readonly config: Readonly<Record<string, unknown>>; readonly recipe_hash: string },
): Promise<OwnerCheckRecipeRun> => {
  try {
    const response = await handleExecute(deps, {
      recipe_id: input.recipe_id, config: { ...input.config }, trigger_source: 'manual',
      // Recued reads the evidence for the owner's own check: the owner's read, with no client behind it.
      execution_source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'owner-check' },
    }, {
      fresh_reads: true,
      verifyRecipe: (recipe) => {
        if (ownerCheckRecipeSha256(recipe) !== input.recipe_hash) {
          throw new Error('its recipe changed since the check was written: write the check again');
        }
      },
    });
    if (response.awaiting_approval === true) return { unreadable: 'its recipe waits for your approval' };
    if (response.success !== true) return { unreadable: `its recipe did not finish${runFailure(response.errors)}` };
    return { sections: outputsOf(response.output) };
  } catch (error) {
    return { unreadable: error instanceof Error && error.message.length > 0 ? error.message : String(error) };
  }
};
