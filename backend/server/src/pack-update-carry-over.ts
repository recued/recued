/** D-294 — what an update carries over: the choices an install made, read
 *  back so the update dialog STARTS at them rather than at a fresh install's
 *  defaults.
 *
 *  ── The Access level: {@link packCurrentAccess}, below.
 *
 *  ── Who may use it: who a pack is shared with NOW, read back from its install
 *  fan-out rows, so an update's "Who may use it" choice STARTS there.
 *
 *  ⛔ AN UPDATE REPLACES THE PACK'S SHARE, AND THE DIALOG STARTED AT "ONLY YOU".
 *  The fan-out (`applyInstallAudienceGrantIds`) clears every row it stamped with
 *  this pack and writes the dialog's audience afresh, so pressing Update on a
 *  pack shared with customers or other agreements withdrew it from all of them.
 *
 *  The owner's choice itself is stored nowhere — only its expansion into rows
 *  (`contract_grant`, stamped `source_pack`), one per (agreement, operation). So
 *  this reads the rows back and answers with the selection that, re-applied NOW,
 *  reaches exactly the same live agreements:
 *   - "All customers" / "Everyone else you have an agreement with" only when
 *     EVERY live agreement of that kind has the pack — never because the owner
 *     once ticked it. A customer added since the install never got the pack
 *     ("anyone added later starts with nothing until you share again"), and
 *     re-ticking the box would hand it over without anyone deciding to;
 *   - a customer package (tier) only when every live customer in it has it;
 *   - every other agreement that has it, one by one (`contract_ids`).
 *  "You" is unticked only when the pack pinned owner revokes (the fan-out's
 *  customer-only form).
 *
 *  Rows the owner set one operation at a time (unstamped) are not a pack-level
 *  share and are not read here; the fan-out leaves them alone
 *  (`setForSourcePack`), so they survive the update as they are. */

import {
  installGrantableOps,
  normalizeBulkPackInstallPlan,
  OWNER_CONTRACT_ID,
  type BulkPackManifest,
  type IngredientManifest,
  type InstallAccessTier,
  type InstallAudienceSelection,
  type PackListEntry,
} from '@recued/contracts';

import { gateGrantGoverningContractId } from './grant-governing-contract.js';
import {
  customerTierByContractForInstallAudience,
  type SellerInstallAudienceStore,
} from './ingredient-authoring/install-composition.js';
import { createConnectionCatalogBindingStore } from './storage/connection-catalog-binding-store.js';
import { createPackConnectionDefaultStore } from './storage/pack-connection-default-store.js';
import { createContractDefinitionStore } from './storage/contract-definition-store.js';
import { packsSharing, type GrantEntryRow } from './storage/contract-grant-entry-store.js';
import type { ContractStore } from './storage/contract-store.js';
import type { LocalManifestStore } from './ingredient-authoring/local-manifest-store.js';
import { getInstalledPack, pickedPackAccess } from './pack-inventory.js';
import {
  compositionPackCurrentAccess,
  currentPackAccess,
  installedCompositionCatalogs,
  recordsPackCurrentAccess,
} from './pack-operation-update-diff.js';
import { packRecipeAccess } from './recipe-grant-seed.js';
import type { RecipeStore } from './recipe-store.js';

interface PackAccessDeps {
  readonly contractStore: ContractStore;
  readonly localManifestStore?: Pick<LocalManifestStore, 'getManifest'> | undefined;
  readonly recipeStore: RecipeStore;
  readonly getManifest?: ((slug: string) => IngredientManifest | undefined) | undefined;
}

/** The Access level a pack holds NOW, where an update's choice starts and what an update nobody picked a level for keeps:
 *  what its granted actions tell (`currentPackAccess`, D-293), else its recipes ({@link currentRecipeAccess}).
 *  `records` is a Records pack's catalog, whose id its grants and its recipes are kept under. */
export const packCurrentAccess = (
  deps: PackAccessDeps,
  manifest: BulkPackManifest,
  records?: Parameters<typeof recordsPackCurrentAccess>[2],
): InstallAccessTier | undefined => {
  const { contractStore, localManifestStore: installed } = deps;
  const byActions = installed === undefined
    ? undefined
    : records === undefined
      ? compositionPackCurrentAccess(contractStore, installed, manifest)
      : recordsPackCurrentAccess(contractStore, installed, records);
  // A pack of actions alone has no recipe to ask.
  return byActions !== undefined || normalizeBulkPackInstallPlan(manifest).recipes.length === 0
    ? byActions
    : currentRecipeAccess(deps, manifest, records).startsAt;
};

/** What is known of the level its recipes are at (`packRecipeAccess`, D-247 D15.1). */
export const currentRecipeAccess = (
  { contractStore, localManifestStore: installed, ...deps }: PackAccessDeps,
  manifest: BulkPackManifest,
  records?: Parameters<typeof recordsPackCurrentAccess>[2],
): ReturnType<typeof packRecipeAccess> => {
  const name = records?.catalog.slug ?? manifest.slug;
  return packRecipeAccess({
    store: deps.recipeStore,
    contractStore,
    isInstalled: (other) => getInstalledPack(contractStore, other) !== null,
    getManifest: (slug) => deps.getManifest?.(slug) ?? installed?.getManifest(slug) ?? undefined,
  }, {
    name,
    filedUnder: [...new Set([manifest.slug, name])],
    includes: normalizeBulkPackInstallPlan(manifest).recipes.map(({ slug }) => slug),
    picked: pickedPackAccess(contractStore, name),
    // No recipe listed leaves the actions its level grants: none, for a pack of recipes alone.
    onlyRecipes: installGrantableOps(manifest, new Map()).length === 0,
  });
};

export const currentPackAudience = (input: {
  contractStore: ContractStore;
  sellerStore?: SellerInstallAudienceStore;
  /** The id the fan-out stamps: the pack slug, or a Records pack's catalog id. */
  sourcePack: string;
  now: () => number;
}): InstallAudienceSelection => {
  let owner = true;
  const shared = new Set<string>();
  for (const row of input.contractStore.scan('contract_grant', [])) {
    if (row.segments.length !== 2) continue;
    const value = row.value as Partial<GrantEntryRow> | null;
    if (!packsSharing(value).includes(input.sourcePack)) continue;
    const contractId = row.segments[0]!;
    if (contractId === OWNER_CONTRACT_ID) {
      if (value?.granted === false) owner = false;
      continue;
    }
    if (value?.granted === true) shared.add(contractId);
  }
  if (shared.size === 0) return { owner, all_customers: false, all_other_contracts: false };

  const definitions = createContractDefinitionStore(input.contractStore);
  const live = definitions.list().filter((def) =>
    gateGrantGoverningContractId(def.contract_id, definitions, input.now) !== undefined);
  const customers = live.filter((def) => def.grant_kind === 'customer_instance').map((def) => def.contract_id);
  const others = live.filter((def) => def.grant_kind !== 'customer_instance').map((def) => def.contract_id);
  const covered = new Set<string>();

  const allCustomers = customers.length > 0 && customers.every((id) => shared.has(id));
  if (allCustomers) for (const id of customers) covered.add(id);
  const tierIds: string[] = [];
  if (!allCustomers) {
    const tierOf = customerTierByContractForInstallAudience(input.sellerStore?.listCustomers() ?? []);
    const members = new Map<string, string[]>();
    for (const id of customers) {
      const tier = tierOf.get(id);
      if (tier !== undefined) members.set(tier, [...(members.get(tier) ?? []), id]);
    }
    for (const [tier, ids] of [...members].sort(([a], [b]) => a.localeCompare(b))) {
      if (!ids.every((id) => shared.has(id))) continue;
      tierIds.push(tier);
      for (const id of ids) covered.add(id);
    }
  }
  const allOthers = others.length > 0 && others.every((id) => shared.has(id));
  if (allOthers) for (const id of others) covered.add(id);

  const liveIds = new Set(live.map((def) => def.contract_id));
  const oneByOne = [...shared].filter((id) => liveIds.has(id) && !covered.has(id)).sort();
  return {
    owner,
    all_customers: allCustomers,
    all_other_contracts: allOthers,
    ...(tierIds.length > 0 ? { customer_tier_ids: tierIds } : {}),
    ...(oneByOne.length > 0 ? { contract_ids: oneByOne } : {}),
  };
};

/** A list with no default still belongs to the pack. A deleted account's
 *  dormant binding does not make a list usable. */
export const setUpPackConnections = (
  contractStore: ContractStore,
  packSlug: string,
  isSetUp?: (connection_name: string) => boolean,
): Set<string> => new Set(
  createConnectionCatalogBindingStore(contractStore).list()
    .filter(binding => binding.installed_pack_id === packSlug
      && (isSetUp === undefined || isSetUp(binding.connection_name)))
    .map(binding => binding.connection_name),
);

/** The account a composition pack is bound to NOW — where an update's Connect
 *  choice STARTS.
 *
 *  ⛔ THE UPDATE DIALOG PROPOSED THE FIRST MATCHING ACCOUNT BY NAME, not the one
 *  the pack uses, and an update re-binds (`writeConnectionBinding` drops the
 *  pack's binding and binds the dialog's pick): an owner with two accounts of
 *  one vendor was silently moved to the other, and one whose pick another pack
 *  already held was left UNBOUND.
 *
 *  With more than one connection on the pack's list (D-320), it is the pack's
 *  stored default, which an update keeps the whole list around
 *  (`writeConnectionBinding`). With several and no default, give the dialog
 *  their names: otherwise it treats the update as a first install and picks
 *  the first matching account, even one outside the list.
 *
 *  With `isSetUp`, it is the run's own rule (`execute-handler.ts`,
 *  `packConnectionFor`): only connections that are set up count. ⛔ A deleted
 *  connection's binding stays, dormant (re-enrolling the name restores it, D-320
 *  slice 2h). Counted, a list of it and one other named no connection while every
 *  run went to the other, and an update then fell back to the pack's authored name
 *  and replaced the list with it. Without `isSetUp` every binding counts, for a
 *  caller that cannot tell. */
export const packUpdateConnections = (
  contractStore: ContractStore,
  packSlug: string,
  isSetUp?: (connection_name: string) => boolean,
): Pick<PackListEntry, 'current_connection' | 'current_connections'> => {
  const bound = setUpPackConnections(contractStore, packSlug, isSetUp);
  if (bound.size === 0) return {};
  if (bound.size === 1) return { current_connection: [...bound][0]! };
  const defaults = createPackConnectionDefaultStore(contractStore).forPack(packSlug)
    .map((row) => row.connection_name)
    .filter((name) => bound.has(name));
  return defaults.length === 1
    ? { current_connection: defaults[0]! }
    : { current_connections: [...bound].sort() };
};

export const currentPackConnection = (
  contractStore: ContractStore,
  packSlug: string,
  isSetUp?: (connection_name: string) => boolean,
): string | undefined => packUpdateConnections(contractStore, packSlug, isSetUp).current_connection;

/** D-294 — where a generated MCP pack's RE-review starts: the Access it holds now and who may
 *  use it now, read back the way `packs.list` reads any other pack's. `null` when the pack is
 *  not installed yet, so a first review starts at the install defaults.
 *
 *  ⛔ The re-review opened at those defaults every time (Read, only you) and committed them
 *  as an explicit choice, which D-294's carry-over never overrides: re-reviewing a pack the
 *  owner had shared, at Read + write, withdrew the share and narrowed the Access (2026-09-24
 *  audit). A generated pack authors no default grants (every group starts off), so every
 *  group it holds is the owner's choice. */
export const currentGeneratedPackChoices = (input: {
  contractStore: ContractStore;
  localManifestStore: Pick<LocalManifestStore, 'getManifest'>;
  sellerStore?: SellerInstallAudienceStore;
  packSlug: string;
  now: () => number;
}): { access?: InstallAccessTier; audience: InstallAudienceSelection } | null => {
  if (getInstalledPack(input.contractStore, input.packSlug) === null) return null;
  const access = currentPackAccess({
    store: input.contractStore,
    installedPackId: input.packSlug,
    catalogs: installedCompositionCatalogs(input.contractStore, input.localManifestStore, input.packSlug),
    defaults: new Set(),
  });
  const audience = currentPackAudience({
    contractStore: input.contractStore,
    ...(input.sellerStore !== undefined ? { sellerStore: input.sellerStore } : {}),
    sourcePack: input.packSlug,
    now: input.now,
  });
  return { ...(access !== undefined ? { access } : {}), audience };
};
