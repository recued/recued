/** D-419 §5.2 — a goal's number, read by one of the owner's recipes: which recipes may give one, and one fresh read.
 *
 *  A recipe may be a goal's number only when Recued can prove, from its steps, that reading it changes nothing and that
 *  no AI had a hand in it. It is the proof an owner's check needs (`owner-check-recipe.ts`), with two differences:
 *  - it may read the owner's Records, where the Invoice Book lives. A check refuses those, since a run may have written
 *    them; a goal's own turns never write to a record its number reads without asking (§5.2);
 *  - it has no AI step at all, where a check bars only the outputs one decides. A goal reads its number again and again,
 *    and a look uses no AI (§5.5).
 *  It is proven before every read, so a recipe that changed is proven again, and only what was proven runs. */
import {
  isProvablyReadOnly, parseOpId, recipeOpIds, recipeSpendsPerRun,
  type GoalConfigValue, type GoalNumberOption, type GoalNumberSetting, type GoalReading, type RecipeDefinition, type RecipeMeasure,
  type ResolvedRecipeMeasure,
} from '@recued/contracts';

import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { ownerCheckRecipeSha256, readsRecuedStore, runFailure, type OwnerCheckRecipeDeps } from '../owner-check-recipe.js';
import { readPackOperations } from '../pack-operation-source.js';
import { executeResponseAuditRunId } from '../types.js';
import { recipeAiSteps } from '../trigger-preapproval-ops.js';

export type GoalNumberDeps = OwnerCheckRecipeDeps;

export interface GoalNumberProof {
  readonly recipe_hash: string;
  readonly measures: readonly RecipeMeasure[];
}
type GoalNumberVerdict = { readonly proof: GoalNumberProof } | { readonly problems: readonly string[] };

const PAGE_OPS: ReadonlySet<string> = new Set(['core.http.get', 'core.http.read']);

/** What stands against a goal reading with a recipe, in its owner's words: nothing when Recued can prove, from its steps,
 *  that it changes nothing, asks no AI, costs nothing and reads installed packs alone, or, for a question that is looked up,
 *  web pages (`opensPages`). `own` is how the keys start under which a pack the goal may use keeps something of its own
 *  beside its records: that is the pack's, not Recued's. Ready for many recipes: the roster it walks is every pack's ops,
 *  so it is built once. */
export const goalReadingProblems = async (deps: GoalNumberDeps): Promise<(recipe: RecipeDefinition, opensPages?: boolean, own?: readonly string[]) => string[]> => {
  const roster = (await readPackOperations(deps.packOperations))();
  const opDeps = deps.opDeps();
  return (recipe, opensPages = false, own = []) => {
    const problems: string[] = [];
    // The AI first: such a step is not proven to only read either, and what the owner can act on is that it asks an AI.
    const asksAi = recipeAiSteps(recipe, opDeps).length > 0;
    if (asksAi) problems.push('It asks an AI: a goal\'s number is read by rule, every time.');
    if (!isProvablyReadOnly(recipe as never, roster)) {
      problems.push('It may change something, or does what Recued cannot read from its steps: a goal\'s number is only ever read.');
    }
    const ops = recipeOpIds(recipe as never, roster);
    if (!asksAi && (ops.some((op) => parseOpId(op)?.tier === 'kernel' && !(opensPages && PAGE_OPS.has(op))) || readsRecuedStore(recipe, own))) {
      problems.push('It reads what Recued keeps itself: a goal\'s number is read through an installed pack.');
    }
    if (recipeSpendsPerRun(recipe as never, roster)) {
      problems.push('It may cost something each run, and a goal reads its number every day.');
    }
    return problems;
  };
};

/** The proof that a recipe may give a number, ready for many. */
const proverFor = async (deps: GoalNumberDeps): Promise<(recipe: RecipeDefinition) => GoalNumberVerdict> => {
  const problemsOf = await goalReadingProblems(deps);
  return (recipe) => {
    const measures = recipe.output?.measures ?? [];
    if (measures.length === 0) return { problems: ['It gives no number a goal can follow.'] };
    const problems = problemsOf(recipe);
    return problems.length > 0 ? { problems } : { proof: { recipe_hash: ownerCheckRecipeSha256(recipe), measures } };
  };
};

/** Whether a recipe may give a goal its number; or why not, in the owner's words. */
export const proveGoalNumber = async (deps: GoalNumberDeps, recipe_id: string): Promise<GoalNumberVerdict> => {
  const recipe = deps.recipeOf(recipe_id);
  return recipe === null ? { problems: ['Its recipe is not on this server any more.'] } : (await proverFor(deps))(recipe);
};

/** The settings the owner fills for a number: the recipe's own, without the one that takes the goal's date. */
const settingsOf = (recipe: RecipeDefinition, measure: RecipeMeasure): GoalNumberSetting[] =>
  Object.entries(recipe.variables ?? {}).flatMap(([key, raw]) => {
    if (key === measure.date_setting) return [];
    const hint = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as {
      label?: unknown; help?: unknown; type?: unknown; default?: unknown; optional?: unknown; options?: unknown } : undefined;
    const given = hint === undefined ? raw : hint.default;
    const type = hint?.type === 'number' || typeof given === 'number' ? 'number' : hint?.type === 'boolean' || typeof given === 'boolean' ? 'boolean'
      : hint?.type === 'date' ? 'date' : 'text';
    return [{
      key, label: typeof hint?.label === 'string' && hint.label.trim() !== '' ? hint.label : key.replaceAll('_', ' '), type,
      ...(typeof hint?.help === 'string' ? { help: hint.help } : {}),
      ...(typeof given === 'string' || typeof given === 'number' || typeof given === 'boolean' ? { default: given } : {}),
      ...(hint?.optional === true || (given !== undefined && given !== null) ? {} : { required: true as const }),
      ...(Array.isArray(hint?.options) ? { options: hint.options.filter((one): one is string => typeof one === 'string') } : {}),
    }];
  });

/** The setting that says from which day a number counts: the only day it takes beside the goal's own. */
export const goalFirstDaySetting = (deps: Pick<GoalNumberDeps, 'recipeOf'>, number: { readonly recipe_id: string; readonly measure: string }): string | undefined => {
  const recipe = deps.recipeOf(number.recipe_id); const measure = recipe?.output?.measures?.find((one) => one.label === number.measure);
  const days = recipe == null || measure === undefined ? [] : settingsOf(recipe, measure).filter((one) => one.type === 'date');
  return days.length === 1 ? days[0]!.key : undefined;
};

/** The numbers a goal can follow: one for each measure of the owner's own recipes that the proof passes. */
export const listGoalNumbers = async (deps: GoalNumberDeps): Promise<GoalNumberOption[]> => {
  const recipes = (deps.ownRecipeIds?.() ?? []).flatMap((recipe_id) => {
    const recipe = deps.recipeOf(recipe_id);
    return recipe?.output?.measures === undefined ? [] : [{ recipe_id, recipe }];
  });
  if (recipes.length === 0) return [];
  const prove = await proverFor(deps);
  return recipes.flatMap(({ recipe_id, recipe }) => {
    const verdict = prove(recipe);
    return 'proof' in verdict ? verdict.proof.measures.map((measure): GoalNumberOption => ({
      recipe_id, name: recipe.metadata?.name || recipe_id, measure: measure.label, takes_date: measure.date_setting !== undefined,
      settings: settingsOf(recipe, measure),
    })) : [];
  }).sort((a, b) => a.name.localeCompare(b.name) || a.measure.localeCompare(b.measure));
};

/** A reading before the goal's store dates it. */
export type GoalNumberRead = GoalReading extends infer One ? One extends GoalReading ? Omit<One, 'at'> : never : never;

/** Read the number once, fresh, as the owner's own run. ⛔ A recipe that is gone, may not give a number any more, waits
 *  for an approval or did not finish is a read that `failed`; one that says it did not read everything is `incomplete`.
 *  Neither is a number. */
export const readGoalNumber = async (
  deps: { readonly number: GoalNumberDeps; readonly execute: ExecuteHandlerDeps },
  input: { readonly recipe_id: string; readonly measure: string; readonly config: Readonly<Record<string, GoalConfigValue>>;
    readonly target_on: string },
): Promise<GoalNumberRead> => {
  const failed = (why: string, run_id?: string): GoalNumberRead =>
    ({ state: 'failed', why, by: 'recipe', ...(run_id === undefined ? {} : { run_id }) });
  try {
    const verdict = await proveGoalNumber(deps.number, input.recipe_id);
    if (!('proof' in verdict)) return failed(verdict.problems[0]!);
    const { proof } = verdict;
    const measure = proof.measures.find((one) => one.label === input.measure);
    if (measure === undefined) return failed(`Its recipe gives no "${input.measure}" any more.`);
    let given: readonly ResolvedRecipeMeasure[] = [];
    const response = await handleExecute(deps.execute, {
      recipe_id: input.recipe_id, trigger_source: 'manual',
      config: { ...input.config, ...(measure.date_setting === undefined ? {} : { [measure.date_setting]: input.target_on }) },
      execution_source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'goal' },
    }, {
      fresh_reads: true,
      verifyRecipe: (recipe) => {
        if (ownerCheckRecipeSha256(recipe) !== proof.recipe_hash) throw new Error('Its recipe changed while it was read.');
      },
      on_measures: (measures) => { given = measures; },
    });
    const run_id = executeResponseAuditRunId(response);
    if (response.awaiting_approval === true) return failed('Its recipe waits for your approval.', run_id);
    if (response.success !== true) return failed(`Its recipe did not finish${runFailure(response.errors)}.`, run_id);
    const got = given.find((one) => one.label === input.measure);
    if (got === undefined || got.value === null) return failed('Its recipe gave no number.', run_id);
    if (!got.complete) {
      return { state: 'incomplete', why: 'Not everything it counts could be read.', by: 'recipe', ...(run_id === undefined ? {} : { run_id }) };
    }
    return { state: 'read', value: got.value, by: 'recipe', ...(got.unit === undefined ? {} : { unit: got.unit }),
      ...(got.not_counted === undefined ? {} : { not_counted: /[.!?…]$/u.test(got.not_counted) ? got.not_counted : `${got.not_counted}.` }),
      ...(run_id === undefined ? {} : { run_id }) };
  } catch (error) {
    return failed(error instanceof Error && error.message.length > 0 ? error.message.slice(0, 200) : 'It could not be read.');
  }
};
