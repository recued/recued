/** D-410 ruling 25, part 5e, step 1 — a sales case's price, worked out by the owner's own recipe and held by checkpoint
 *  1 (§3.9). Recued adds nothing up: the recipe does the sums, VAT and charges included, and returns the price in the
 *  format (`ai-automation-price.ts`); Recued checks what it can know without the arithmetic.
 *
 *  - How it was made: the recipe is §3.8's, proven as a check's recipe is (`owner-check-recipe.ts`): it only reads,
 *    through installed packs' reads, never what Recued keeps; it costs nothing each run but Recued's own AI; no AI step
 *    decides what its price says (ruling 18); and it runs only as it was proven, its hash stamped on the source, every
 *    read fresh.
 *  - The format, field by field, and whose price it is: the case's authenticated sender, so a price from someone else's
 *    order (an order id the email names, which is only an input) is no price.
 *  - The owner's ceilings: the largest total the AI may agree to on its own, and the discount limit under the lowest
 *    total, so a mistake in the recipe gives away no more than the settings do.
 *  - The owner's own quote, when the price carries one (step 4): every amount it writes is one of the price's figures
 *    or its total, so a reply that puts it in states no other, and never the lowest total.
 *  - A price worked out at a total a reply agrees (step 5), for a recipe that takes the total agreed: its total is that
 *    total, in the case's currency, and its lowest total holds nothing.
 *
 *  A price that fails, or none, leaves the case without one: every amount its replies state asks (§7.3).
 *
 *  Spec: D-410 §3.9, §12 (5e). */
import {
  aiAutomationAgreedPrice, aiAutomationPriceConfig, aiAutomationPriceMissingWords, aiAutomationPriceProblems,
  parseAiAutomationPrice,
  type AiAutomationPrice, type AiAutomationPriceHolds, type AiAutomationPriceInput, type AiAutomationPriceInputs,
  type AiAutomationPriceSource, type AiAutomationPriceSourceDraft,
} from '@recued/contracts';

import { ownerCheckRecipeSha256, proveOwnerCheckRecipe, type OwnerCheckRecipeDeps } from '../owner-check-recipe.js';
import type { OwnerCheckRecipeRun } from '../owner-check-sources.js';
import { aiAutomationQuoteProblems } from './draft-reading.js';

export interface AiAutomationPriceSourceDeps {
  /** What proves a recipe may work out a price: a check's recipe proof (§3.8), and the owner's own recipes. */
  readonly recipeCheck: OwnerCheckRecipeDeps;
  /** Run the recipe as the owner's own run, every read fresh, only as it was proven (`runOwnerCheckRecipe`). */
  readonly runRecipe: (input: {
    readonly recipe_id: string; readonly config: Readonly<Record<string, unknown>>; readonly recipe_hash: string;
  }) => Promise<OwnerCheckRecipeRun>;
}

/** A price source proven, stamped with the recipe's hash; or why the recipe may not work out a price. */
export type AiAutomationPriceSourceProof =
  | { readonly source: AiAutomationPriceSource; readonly asks_ai?: true }
  | { readonly problems: readonly string[] };

/** Prove a price source as the form sends it: its recipe is one of the owner's own and only reads, as a check's must;
 *  the output it names is one no AI step decides; and each setting it fills is the recipe's. Stamped with the recipe as
 *  proven, which is the only one it runs. */
export const proveAiAutomationPriceSource = async (
  deps: AiAutomationPriceSourceDeps, draft: AiAutomationPriceSourceDraft,
): Promise<AiAutomationPriceSourceProof> => {
  // The owner's own recipe, as the check's list offers: installed or saved here, never a bundled one they have not taken.
  if (deps.recipeCheck.ownRecipeIds !== undefined && !deps.recipeCheck.ownRecipeIds().includes(draft.recipe_id)) {
    return { problems: [`${draft.recipe_id} is not one of your recipes: install it or save it on this server first.`] };
  }
  const verdict = await proveOwnerCheckRecipe(deps.recipeCheck, draft.recipe_id);
  if (!('proof' in verdict)) return { problems: verdict.problems };
  const { proof } = verdict;
  const problems: string[] = [];
  if (!proof.sections.includes(draft.section)) {
    problems.push(`Your recipe shows no "${draft.section}": name the output that is the price.`);
  } else if (proof.ai_sections?.[draft.section] === 'decided') {
    problems.push(`An AI step decides what "${draft.section}" says: a price is worked out by reads and steps that compute.`);
  }
  const unknown = Object.keys(draft.config).filter((setting) => !proof.settings.includes(setting));
  if (unknown.length > 0) {
    problems.push(`Your recipe has no setting ${unknown.map((setting) => `"${setting}"`).join(', ')}.`);
  }
  if (problems.length > 0) return { problems };
  return {
    source: { recipe_id: draft.recipe_id, config: draft.config, section: draft.section, recipe_hash: proof.recipe_hash },
    ...(proof.asks_ai === true ? { asks_ai: true as const } : {}),
  };
};

/** A case's price, held by checkpoint 1; or why it has none, each reason in the owner's words. A price the recipe worked
 *  out in the format, which only whose it is or the ceilings refused, comes back with its reasons; one the case's
 *  inputs could not fill, with the inputs it lacks (part 5e, step 2: its turn may ask the sender for them). */
export type AiAutomationPriceWorked =
  | { readonly price: AiAutomationPrice }
  | {
    readonly problems: readonly string[];
    readonly price?: AiAutomationPrice;
    readonly missing?: readonly AiAutomationPriceInput[];
  };

/** The total a reply agrees, which a price is worked out at (step 5): as the format writes an amount, in the currency
 *  of the case's price. */
export interface AiAutomationPriceAgreed {
  readonly currency: string;
  readonly total: string;
}

/** Work out a case's price: the recipe run as it was proven, on the case's inputs, its output read as a price and held
 *  to the case's sender and the owner's ceilings (checkpoint 1, §3.9). A recipe changed since it was tried gives no
 *  price until the owner tries it again; the run refuses one that changes between this look and its start.
 *  Step 5 — `agreed`: the price at the total a reply agrees, which the recipe takes as its `agreed_total`, held to that
 *  total too (`aiAutomationAgreedPrice`). Without it, the recipe is given no total agreed, whatever the inputs say. */
export const workOutAiAutomationPrice = async (
  deps: AiAutomationPriceSourceDeps,
  source: AiAutomationPriceSource,
  inputs: AiAutomationPriceInputs,
  holds: AiAutomationPriceHolds,
  agreed?: AiAutomationPriceAgreed,
): Promise<AiAutomationPriceWorked> => {
  const recipe = deps.recipeCheck.recipeOf(source.recipe_id);
  if (recipe === null) return { problems: [`No price: your price recipe ${source.recipe_id} is no longer on this server.`] };
  if (ownerCheckRecipeSha256(recipe) !== source.recipe_hash) {
    return { problems: ['No price: your price recipe changed since it was tried. Try it again on the Sales settings, and keep it.'] };
  }
  const { agreed_total: given, ...own } = inputs;
  void given;
  const bound = aiAutomationPriceConfig(source, agreed === undefined ? own : { ...own, agreed_total: agreed.total });
  if ('missing' in bound) return { problems: [`No price: ${aiAutomationPriceMissingWords(bound.missing)}.`], missing: bound.missing };
  const ran = await deps.runRecipe({ recipe_id: source.recipe_id, config: bound.config, recipe_hash: source.recipe_hash });
  if ('unreadable' in ran) return { problems: [`No price: ${ran.unreadable}.`] };
  const named = ran.sections.filter((section) => section.label === source.section);
  if (named.length !== 1) {
    return {
      problems: [named.length === 0
        ? `No price: your recipe showed no "${source.section}".`
        : `No price: your recipe showed "${source.section}" ${named.length} times.`],
    };
  }
  const parsed = parseAiAutomationPrice(named[0]!.data);
  if (!parsed.ok) return { problems: parsed.problems.map((problem) => `Your recipe's price does not keep the format. ${problem}`) };
  // Step 5 — a price at a total agreed comes to that total, and has no room below it.
  const at = agreed === undefined ? { price: parsed.price } : aiAutomationAgreedPrice(parsed.price, agreed);
  if ('problems' in at) return { problems: at.problems, price: parsed.price };
  // Step 4 — and the owner's own quote held to it: every amount it writes is one the price holds.
  const problems = [...aiAutomationPriceProblems(at.price, holds), ...aiAutomationQuoteProblems(at.price)];
  return problems.length > 0 ? { problems, price: at.price } : { price: at.price };
};

/** What the automation needs of the price checkpoint: a source proven, and a case's price worked out by it. */
export interface AiAutomationPrices {
  readonly prove: (draft: AiAutomationPriceSourceDraft) => Promise<AiAutomationPriceSourceProof>;
  readonly workOut: (
    source: AiAutomationPriceSource, inputs: AiAutomationPriceInputs, holds: AiAutomationPriceHolds,
    agreed?: AiAutomationPriceAgreed,
  ) => Promise<AiAutomationPriceWorked>;
}

/** The price checkpoint over the server's own proof and run (as composed: `compose-listeners.ts`). */
export const createAiAutomationPrices = (deps: AiAutomationPriceSourceDeps): AiAutomationPrices => ({
  prove: (draft) => proveAiAutomationPriceSource(deps, draft),
  workOut: (source, inputs, holds, agreed) => workOutAiAutomationPrice(deps, source, inputs, holds, agreed),
});
