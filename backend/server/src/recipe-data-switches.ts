/** What a recipe's own steps need besides the recipe's switch, by the switches a contract allows it with ("Your mail").
 *
 *  Allowing a recipe allows its steps' actions, never the data they touch: that has a switch of its own, checked at the
 *  step (`scope_not_in_restrictions`). An email's files take one more, "Read a received file": sending them reads them,
 *  which is an action no step of the recipe names (D-172). Nothing said so. The owner ticked "Send a composed email", an AI app ran it, the
 *  owner approved, and the run stopped on an error. Read here by the two that say it first: the Contracts page, beside
 *  the recipe's own switch, and `handleExecute`, before it asks anyone about a run that is certain to be refused.
 *
 *  Not read: a recipe this one runs (it is refused at its own start), and a trigger's steps, which only the owner's
 *  automations take. */
import { dispatchDataSwitch, kernelOpBackingSlug, type IngredientManifest, type RecipeDefinition } from '@recued/contracts';

import { DATA_FILE_READ_INGREDIENT_SLUG } from './collections/file/file-read-handler.js';

/** The action that reads a stored file ("Read a received file"), which has a switch among the actions. */
export const READ_FILE_OP = 'core.storage.data-file-read';

export interface RecipeDataSwitch {
  /** The grant entry: "data.mail", or {@link READ_FILE_OP}. */
  readonly entry: string;
  readonly step_id: string;
  readonly ingredient: string;
  readonly phase: 'prefetch' | 'sequential';
  /** Every run takes this step: nothing on it can skip it, and nothing before it can end the run first. */
  readonly certain: boolean;
  /** What needs it, when it is one use of the step and not the step itself. */
  readonly when?: string;
}

type AnyStep = Readonly<Record<string, unknown>> & { readonly id: string };
const slugOf = (step: AnyStep): string | undefined => typeof step.ingredient === 'string' ? step.ingredient
  : typeof step.op === 'string' ? kernelOpBackingSlug(step.op) : undefined;

export const recipeDataSwitches = (
  recipe: Pick<RecipeDefinition, 'prefetch_steps' | 'steps'>, manifestOf: (slug: string) => IngredientManifest | null | undefined,
  /** For one run: whether the email it sends carries files, by the rule the send is refused by. Absent: any run of it. */
  carriesFiles?: (attachments: unknown) => boolean,
): RecipeDataSwitch[] => {
  const found: RecipeDataSwitch[] = [];
  const stepsOf = (phase: RecipeDataSwitch['phase']) =>
    ((phase === 'prefetch' ? recipe.prefetch_steps : recipe.steps) ?? []) as unknown as readonly AnyStep[];
  // A recipe with a step that reads files is allowed that action by its own switch.
  const readsFiles = [...stepsOf('prefetch'), ...stepsOf('sequential')].some((step) => slugOf(step) === DATA_FILE_READ_INGREDIENT_SLUG);
  let mayEnd = false;
  for (const phase of ['prefetch', 'sequential'] as const) {
    for (const step of stepsOf(phase)) {
      const slug = slugOf(step);
      const kind = slug === undefined ? undefined : manifestOf(slug)?.kind;
      if (slug !== undefined && kind !== undefined) {
        const input = (step.input ?? step.args) as Record<string, unknown> | undefined;
        const of = { step_id: step.id, ingredient: slug, phase };
        const certain = !mayEnd && step.skip_when === undefined && step.foreach === undefined && step.optional !== true;
        const entry = dispatchDataSwitch({ kind, slug }, input);
        if (entry !== undefined) found.push({ entry, ...of, certain });
        // An email's files are read as the owner's files are (D-172), only when it carries some.
        if (slug === 'mail-send' && input?.attachments !== undefined && carriesFiles?.(input.attachments) !== false) {
          for (const file of ['data.file', ...(readsFiles ? [] : [READ_FILE_OP])]) {
            found.push({ entry: file, ...of, certain: certain && carriesFiles !== undefined, when: 'to attach files' });
          }
        }
      }
      if (step.guard !== undefined || step.stop_when !== undefined || step.fail_on !== undefined) mayEnd = true;
    }
  }
  return found;
};

/** The same for the page where a recipe is switched on: each switch once, `always` when every run needs it, and what
 *  for only when nothing else in the recipe needs it. */
export const recipeSwitchesNeeded = (
  recipe: Pick<RecipeDefinition, 'prefetch_steps' | 'steps'>, manifestOf: (slug: string) => IngredientManifest | null | undefined,
): Array<{ entry: string; always: boolean; when?: string }> => {
  const needs = recipeDataSwitches(recipe, manifestOf);
  return [...new Set(needs.map(({ entry }) => entry))].map((entry) => {
    const uses = needs.filter((need) => need.entry === entry);
    const when = uses.every((need) => need.when !== undefined) ? uses[0]!.when : undefined;
    return { entry, always: uses.some((need) => need.certain), ...(when !== undefined ? { when } : {}) };
  });
};
