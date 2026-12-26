/** D-196 — the incremental tier fold every provider synchronization shares.
 *
 *  Extracted from `stripe-entitlement-sync.ts` (2026-09-03) when Paddle and
 *  Lemon Squeezy joined: the provider half differs per vendor (what is read,
 *  through which catalog, what a "tier identity" is), the LOCAL half does not.
 *  Given one complete provider snapshot of entitlement records for one door:
 *
 *  - a record with no tier mints a zero-grant `customer_template` shell + tier;
 *  - an existing tier keeps its template and every authored grant/policy field,
 *    and is re-activated if it was orphaned;
 *  - a tier whose template is missing or inactive gets a fresh zero-grant shell;
 *  - a missing package stays active unless selected in a reviewed import.
 *    The legacy RPC may only orphan packages without open customers.
 *
 *  Runs inside ONE contract-store transaction. Conflicts (a generated id in
 *  use, a tier pointing at a non-template contract) throw
 *  `SellerTierFoldConflictError`; the caller maps it to its own error kind. */
import { createHash, randomUUID } from 'node:crypto';

import {
  CONTRACT_DEFINITION_SCOPE,
  isContractActive,
  type DoorType,
  type SellerProviderSource,
  type SellerProviderImportItem,
  type SellerProviderImportRequest,
  type SellerProviderImportReview,
} from '@recued/contracts';

import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import type { ContractStore } from '../storage/contract-store.js';
import type { SellerStore } from '../storage/seller-store.js';

import { mintCustomerTemplateShell } from './customer-template-shell.js';

/** One provider-side identity a tier is keyed on. `key` becomes the tier's
 *  `entitlement_key` (Stripe: the feature `lookup_key`; Paddle / Lemon
 *  Squeezy: the product id), `external_id` its `external_entitlement_id`. */
export interface ProviderEntitlementRecord {
  readonly key: string;
  readonly name: string;
  readonly external_id: string;
}

export class SellerTierFoldConflictError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'SellerTierFoldConflictError';
  }
}

export interface FoldProviderEntitlementTiersInput {
  readonly sellerStore: SellerStore;
  readonly contractStore: ContractStore;
  readonly lifecycle_source: SellerProviderSource;
  readonly connection_name: string;
  readonly store_id?: string;
  readonly beforeRead: string;
  readonly intent: SellerProviderImportRequest | null;
  readonly door_id: string;
  readonly door_type: DoorType;
  /** The COMPLETE provider snapshot — the caller must have proven the walk. */
  readonly records: readonly ProviderEntitlementRecord[];
  readonly now: number;
  readonly mintedBy: string;
  readonly templateDisplayName: (record: ProviderEntitlementRecord) => string;
  readonly newTierId?: () => string;
  readonly newContractId?: () => string;
  /** The caller's request-string cleaner, so a generated id that comes back
   *  empty is refused in the caller's own error vocabulary. */
  readonly cleanId: (value: unknown, field: string) => string;
}

export interface FoldProviderEntitlementTiersOutcome {
  readonly created_tier_ids: readonly string[];
  readonly preserved_tier_ids: readonly string[];
  readonly recreated_template_tier_ids: readonly string[];
  readonly reactivated_tier_ids: readonly string[];
  readonly orphaned_tier_ids: readonly string[];
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** An import reconciles ONE provider and category, even when the catalog
 *  read is scoped to one store. Compare actual rows, including membership,
 *  so same-tick edits and moves between packages invalidate the review. */
export function providerTierState(
  sellerStore: SellerStore, lifecycle_source: SellerProviderSource, door_id: string,
) {
  const tiers = sellerStore.listTiers({ lifecycle_source, door_id });
  const counts = new Map(tiers.map(tier => [tier.tier_id, 0]));
  const customers = sellerStore.listCustomers().filter(c => counts.has(c.tier_id));
  for (const customer of customers) {
    if (customer.access_state !== 'closed') {
      counts.set(customer.tier_id, (counts.get(customer.tier_id) ?? 0) + 1);
    }
  }
  return { tiers, counts, revision: digest([tiers, customers]) };
}

export const foldProviderEntitlementTiers = (
  input: FoldProviderEntitlementTiersInput,
): FoldProviderEntitlementTiersOutcome | SellerProviderImportReview => {
  const { sellerStore, contractStore, lifecycle_source, door_id, now: syncNow } = input;
  const recordKeys = new Set(input.records.map((record) => record.key));
  const rawNewContractId = input.newContractId ?? (() => `ct_${randomUUID()}`);
  const grantEntryStore = createContractGrantEntryStore(contractStore);
  const definitionStore = createContractDefinitionStore(contractStore, {
    now: () => syncNow,
    newId: () => {
      const contractId = input.cleanId(rawNewContractId(), 'generated contract_id');
      if (
        contractStore.get(CONTRACT_DEFINITION_SCOPE, [contractId])
        || grantEntryStore.listForContract(contractId).length > 0
        || sellerStore.listTiers().some(
          (tier) => tier.template_contract_id === contractId,
        )
        || sellerStore.listCustomers({ contract_id: contractId }).length > 0
      ) {
        throw new SellerTierFoldConflictError(
          `generated contract_id '${contractId}' is already in use`,
        );
      }
      return contractId;
    },
  });
  const newTierId = input.newTierId ?? (() => `seller_tier_${randomUUID()}`);
  const created_tier_ids: string[] = [];
  const preserved_tier_ids: string[] = [];
  const recreated_template_tier_ids: string[] = [];
  const reactivated_tier_ids: string[] = [];
  const orphaned_tier_ids: string[] = [];

  const mintTemplateShell = (record: ProviderEntitlementRecord) =>
    mintCustomerTemplateShell(definitionStore, {
      minted_by: input.mintedBy,
      display_name: input.templateDisplayName(record),
      door_type: input.door_type,
    });

  let review: SellerProviderImportReview | undefined;
  contractStore.transaction(() => {
    const { tiers, counts, revision: current } = providerTierState(sellerStore, lifecycle_source, door_id);
    if (current !== input.beforeRead) {
      throw new SellerTierFoldConflictError('Packages or customers changed while reading the catalog. Review again.');
    }
    const byKey = new Map(tiers.map(tier => [tier.entitlement_key, tier]));
    const missing = tiers.filter(tier => tier.active && !recordKeys.has(tier.entitlement_key));
    const grantCount = (id: string) => input.intent
      ? grantEntryStore.listForContract(id).filter(row => row.granted).length : 0;
    const items: SellerProviderImportItem[] = input.records.map(record => {
      const tier = byKey.get(record.key);
      const template = tier && definitionStore.get(tier.template_contract_id);
      if (template && template.grant_kind !== 'customer_template') {
        throw new SellerTierFoldConflictError(
          `tier '${tier!.tier_id}' references non-template contract '${template.contract_id}'`,
        );
      }
      const replace = !!tier && (!template || !isContractActive(template, syncNow));
      return {
        tier_id: tier?.tier_id ?? null,
        entitlement_key: record.key,
        display_name: tier?.display_name ?? record.name,
        change: !tier ? 'create' : !tier.active ? 'reactivate'
          : tier.external_entitlement_id !== record.external_id ? 'update' : 'preserve',
        recreate_template: replace,
        template_grant_count: tier && !replace ? grantCount(tier.template_contract_id) : 0,
        customer_count: tier ? counts.get(tier.tier_id) ?? 0 : 0,
      };
    });
    for (const tier of missing) {
      items.push({
        tier_id: tier.tier_id, entitlement_key: tier.entitlement_key,
        display_name: tier.display_name, change: 'missing', recreate_template: false,
        template_grant_count: grantCount(tier.template_contract_id),
        customer_count: counts.get(tier.tier_id) ?? 0,
      });
    }

    // This digest compares two server-derived snapshots. No caller-supplied
    // row, template, count or catalog entry participates in a mutation.
    const revision = digest([
      lifecycle_source, input.connection_name, input.store_id, door_id, input.door_type,
      input.records, current, items,
    ]);
    const intent = input.intent;
    if (intent?.phase === 'review') {
      review = { phase: 'review', provider: lifecycle_source, connection_name: input.connection_name, revision, items };
      return;
    }
    const allowed = new Set(missing.map(tier => tier.tier_id));
    const deactivate = intent ? new Set(intent.deactivate_tier_ids) : allowed;
    if (intent) {
      if (intent.revision !== revision || [...deactivate].some(id => !allowed.has(id))) {
        throw new SellerTierFoldConflictError('The catalog or import target changed. Review again.');
      }
    } else if (missing.some(tier => counts.get(tier.tier_id))) {
      // Older clients have no decision step. Refuse the entire write instead
      // of silently taking an existing customer's package out of service.
      throw new SellerTierFoldConflictError('Review missing packages with customers in an updated webclient.');
    }

    for (const [index, record] of input.records.entries()) {
      const existing = byKey.get(record.key);
      if (!existing) {
        const template = mintTemplateShell(record);
        const tier = sellerStore.upsertTier({
          tier_id: input.cleanId(newTierId(), 'generated tier_id'),
          door_id,
          lifecycle_source,
          entitlement_key: record.key,
          display_name: record.name,
          template_contract_id: template.contract_id,
          external_entitlement_id: record.external_id,
          usage_policy_json: {},
          customer_status_enabled_default: false,
          active: true,
          now: syncNow,
        });
        created_tier_ids.push(tier.tier_id);
        continue;
      }

      const replacement = items[index]!.recreate_template ? mintTemplateShell(record) : null;
      sellerStore.upsertTier({
        tier_id: existing.tier_id,
        door_id,
        lifecycle_source,
        entitlement_key: record.key,
        ...(replacement ? { template_contract_id: replacement.contract_id } : {}),
        external_entitlement_id: record.external_id,
        active: true,
        now: syncNow,
      });
      preserved_tier_ids.push(existing.tier_id);
      if (replacement) recreated_template_tier_ids.push(existing.tier_id);
      if (!existing.active) reactivated_tier_ids.push(existing.tier_id);
    }

    for (const tier of missing) {
      if (!deactivate.has(tier.tier_id)) continue;
      sellerStore.upsertTier({
        tier_id: tier.tier_id,
        door_id,
        lifecycle_source,
        entitlement_key: tier.entitlement_key,
        active: false,
        now: syncNow,
      });
      orphaned_tier_ids.push(tier.tier_id);
    }
  });

  return review ?? {
    created_tier_ids,
    preserved_tier_ids,
    recreated_template_tier_ids,
    reactivated_tier_ids,
    orphaned_tier_ids,
  };
};
