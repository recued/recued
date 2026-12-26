/** D-348 §8 slice 2 — path 1's offers as the server composes them (`arrival-offers.ts`): made from what the
 *  housekeeping scan kept (the collection context's `arrivalOfferSources`), read against the installed recipes and
 *  the gates' reading of their writes, and armed through the dish and trigger handlers and the rehearsal store.
 *
 *  ⚠ One composition: `compose-listeners.ts` calls it, and so does the composed mail-facts test server
 *  (`__tests__/helpers/mail-facts-live-server.ts`), so what a test arms is armed as the server arms it. */

import { readOwnerOperationOverride, type IngredientManifest, type ScanFn } from '@recued/contracts';

import type { ArrivalRunSources } from '../arrival-offer-shared.js';
import { createArrivalOffers, type ArrivalOfferArming, type ArrivalOffers, type ArrivalOfferSources } from '../arrival-offers.js';
import { createDish, type DishHandlerDeps } from '../dish-handler.js';
import type { DishStore } from '../dish-store.js';
import { buildPackOpResolution } from '../pack-inventory.js';
import { resolveRecipePublisher } from '../recipe-grant-identity.js';
import type { RecipeStore } from '../recipe-store.js';
import type { AutomationRehearsalStore } from '../storage/automation-rehearsal-store.js';
import { handleTriggersCreate, type TriggersRpcDeps } from '../triggers/handler.js';
import type { TriggerPreapprovalOpDeps } from '../trigger-preapproval-ops.js';

export interface ComposeArrivalOffersInput {
  readonly sources: ArrivalOfferSources;
  readonly recipes: Pick<RecipeStore, 'get' | 'getStored'>;
  readonly manifestOf: (slug: string) => IngredientManifest | null | undefined;
  /** The contract store's scan: the installed packs, and the owner's rulings on ops (D-211). */
  readonly contractScan?: ScanFn;
  /** Absent ⇒ offers are listed, never armed. */
  readonly arming?: {
    readonly dishes: DishHandlerDeps;
    readonly dishStore: DishStore;
    readonly triggers: TriggersRpcDeps;
    readonly rehearsal: AutomationRehearsalStore;
  };
  readonly timeZone: () => string | undefined;
}

/** How the gates read a recipe's writes, as the trigger page reads them (`createTriggerPreapprovalGranter`'s
 *  `opDepsNow`), as of each call: the installed packs and the owner's rulings change. Path 2's suggestions read them
 *  the same way (`compose-arrival-suggestions.ts`). */
export const arrivalOpDepsOf = (
  manifestOf: (slug: string) => IngredientManifest | null | undefined,
  scan?: ScanFn,
) => (): TriggerPreapprovalOpDeps => ({
  manifestOf,
  ...(scan !== undefined
    ? { packs: buildPackOpResolution(() => scan('installed_pack', []), (slug) => manifestOf(slug) ?? null) }
    : {}),
  ownerOverrideOf: (ingredient_id: string, operation_id: string) => readOwnerOperationOverride({
    ...(scan !== undefined ? { scan } : {}), ingredient_id, operation_id,
  }),
});

/** The recipes the owner's runs were of. Recued ships some whose pack a new server has not installed: Chat runs those,
 *  and a trigger does (`refuseSwitchOnNotInstalled`), so what arrived is offered to them too. */
export const arrivalRecipesOf = (recipes: Pick<RecipeStore, 'get' | 'getStored'>): ArrivalRunSources['recipes'] => ({
  get: (recipe_id) => recipes.get(recipe_id),
  publisherOf: (recipe_id) => resolveRecipePublisher(recipes, recipe_id) ?? null,
});

/** How what arrived is armed, by path 1's offer and by path 2's automation (slice 4d, `compose-arrival-suggestions.ts`). */
export const arrivalArmingOf = (arming: NonNullable<ComposeArrivalOffersInput['arming']>): ArrivalOfferArming => ({
  mainDish: (recipe_id: string) => arming.dishStore.getDefault(recipe_id),
  // On, switching nothing on: only the trigger made for it would run, and it is made switched off.
  createDish: (dish) => createDish(arming.dishes, { ...dish, enabled: true }, { switchOn: false }).dish,
  createTrigger: async (trigger) => (await handleTriggersCreate(arming.triggers, { ...trigger, enabled: false })).trigger,
  rehearsal: arming.rehearsal,
});

export const composeArrivalOffers = (input: ComposeArrivalOffersInput): ArrivalOffers => {
  const { arming, contractScan: scan } = input;
  return createArrivalOffers({
    ...input.sources,
    recipes: arrivalRecipesOf(input.recipes),
    writes: arrivalOpDepsOf(input.manifestOf, scan),
    ...(arming !== undefined ? { arming: arrivalArmingOf(arming) } : {}),
    timeZone: input.timeZone,
  });
};
