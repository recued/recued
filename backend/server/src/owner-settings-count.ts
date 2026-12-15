/** D-410 slice 10, the digest's third step, its second part (spec §8; §3.4, 9; §3.8) — how many of the owner's own
 *  settings stand apart from Recued's proposals, counted from the contract store as the gate reads it now:
 *
 *  - an action ranked below Recued's proposal (`proposedRankForOperation`): the grid reads the owner's rank whatever its
 *    pack has declared since;
 *  - an action lifted, while its lift was written for the action's terms as they are (`ownerLiftHolds`): a pack update
 *    that changes them sets the lift aside until the owner lifts it again;
 *  - each of Recued's checks on an action turned off, or with one of the owner's in its place, while the check that does
 *    so was written for the action's terms as they are: a pack update brings Recued's checks back until the owner
 *    looks again (the gate's `recuedChecksOff`). One with the owner's in its place is not counted as turned off too;
 *  - each of the owner's checks in place of none of Recued's (it has a source, and nothing it replaces holds): it only
 *    refuses more, and the gate runs it whatever the terms.
 *
 *  Not counted: an action its pack no longer declares, or whose pack is not loaded, since nothing reads its rows; and a
 *  row that cannot be read as a check, which refuses every call of its action rather than letting one through. */
import {
  OWNER_CHECK_SCOPE, OWNER_OPERATION_SCOPE, isActionRank, isCatalogForm, isOpLiftBasis, isOpLiftLevel, opLiftTermsHash,
  operationTermsOf, ownerCheckOfRow, proposedRankForOperation,
  type IngredientManifest, type OwnerSettingsCount,
} from '@recued/contracts';
import type { ContractStore } from './storage/contract-store.js';

export interface OwnerSettingsCountDeps {
  readonly store: Pick<ContractStore, 'scan'>;
  readonly getManifest: (slug: string) => IngredientManifest | null | undefined;
}

/** An action as its pack declares it now, and the hash of its terms as the gate reads them; none for one not declared. */
interface DeclaredAction {
  readonly manifest: IngredientManifest;
  readonly termsHash: string;
}

export const countOwnerSettings = (deps: OwnerSettingsCountDeps): OwnerSettingsCount => {
  const declared = new Map<string, DeclaredAction | null>();
  const actionOf = (ingredient_id: string, operation_id: string): DeclaredAction | null => {
    const id = JSON.stringify([ingredient_id, operation_id]);
    const known = declared.get(id);
    if (known !== undefined) return known;
    const manifest = deps.getManifest(ingredient_id) ?? undefined;
    // As the owner's rows are written (D-211): a catalog's action by its id, a simple ingredient's one by its slug.
    const key = manifest === undefined ? undefined : isCatalogForm(manifest)
      ? Object.keys(manifest.operations ?? {}).find((name) => manifest.operations?.[name]?.operation_id === operation_id)
      : operation_id === manifest.slug ? manifest.slug : undefined;
    const action = manifest === undefined || key === undefined ? null
      : { manifest, termsHash: opLiftTermsHash(operationTermsOf(manifest, key)) };
    declared.set(id, action);
    return action;
  };

  let ranked_below = 0;
  let lifted = 0;
  for (const row of deps.store.scan(OWNER_OPERATION_SCOPE)) {
    const [ingredient_id, operation_id] = row.segments;
    if (row.segments.length !== 2 || ingredient_id === undefined || operation_id === undefined) continue;
    const action = actionOf(ingredient_id, operation_id);
    if (action === null) continue;
    const value = (row.value ?? {}) as Record<string, unknown>;
    if (isActionRank(value.rank) && value.rank < proposedRankForOperation(action.manifest, operation_id).rank) ranked_below += 1;
    if (isOpLiftLevel(value.lift) && isOpLiftBasis(value.lift_on) && value.lift_terms_hash === action.termsHash) lifted += 1;
  }

  // Recued's checks, each by its action and kind, so two of the owner's checks naming one count it once.
  const off = new Set<string>();
  const inPlace = new Set<string>();
  let checks_added = 0;
  for (const row of deps.store.scan(OWNER_CHECK_SCOPE)) {
    if (row.segments.length !== 3) continue;
    const check = ownerCheckOfRow({ segments: row.segments, value: (row.value ?? {}) as Record<string, unknown> });
    if (check === undefined) continue;
    const action = actionOf(check.ingredient_id, check.operation_id);
    if (action === null) continue;
    const replaced = check.terms_hash === action.termsHash ? check.replaces ?? [] : [];
    const each = (kind: string): string => JSON.stringify([check.ingredient_id, check.operation_id, kind]);
    if (check.source === undefined) for (const kind of replaced) off.add(each(kind));
    else if (replaced.length === 0) checks_added += 1;
    else for (const kind of replaced) inPlace.add(each(kind));
  }
  return {
    ranked_below, lifted, checks_off: [...off].filter((key) => !inPlace.has(key)).length, checks_in_place: inPlace.size,
    checks_added,
  };
};
