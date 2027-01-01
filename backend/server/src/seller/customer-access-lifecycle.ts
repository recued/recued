/** D-196 Seller Economy - source-qualified customer access lifecycle core.
 *
 *  This is the reusable substrate behind the future `customer-access-*` kernel
 *  ops. It keeps D-196's one-contract-table invariant: a tier points at a
 *  `grant_kind: 'customer_template'` contract, while issue/swap stamps a
 *  self-contained `grant_kind: 'customer_instance'` contract and binds the
 *  existing inbound-token substrate to that instance.
 */

import {
  CONTRACT_DEFINITION_SCOPE,
  type ConvergentWriteResult,
  isContractActive,
  type ContractDefinition,
  type IssuedMcpInboundToken,
  SELLER_CUSTOMER_CLOSE_REASONS,
  SELLER_ORDER_LIST_MAX_LIMIT,
  type SellerCustomerCloseReason,
  type SellerCustomer,
  type SellerLifecycleSource,
  type SellerOrder,
  type SellerOrderPhase,
  type SellerTier,
} from '@recued/contracts';
import { createHash, randomUUID } from 'node:crypto';

import type { ChatInboundTokenStore } from '../storage/chat-inbound-token-store.js';
import { copyCliReachabilityRows } from '../storage/cli-reachability-store.js';
import type { ContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import type { ContractStore } from '../storage/contract-store.js';
import { carryPrimitiveGrandfatherMark } from '../owner-grant-reconcile.js';
import { stableStringify } from '../source-mirror/hash.js';
import type {
  SellerClaimPayload,
  SellerClaimStore,
  SellerIssuedClaim,
} from '../storage/seller-claim-store.js';
import type { SellerOrderStore } from '../storage/seller-order-store.js';
import { resolveSellerSourceStatusPolicyAction } from './customer-access-admission.js';
import { pickCustomerRecord } from './customer-record-pick.js';
import {
  SellerStoreConflictError,
  type SellerCustomerPeriodSetBy,
  type SellerStore,
} from '../storage/seller-store.js';

export class SellerCustomerAccessError extends Error {
  constructor(detail: string) {
    super(`seller_customer_access_invalid: ${detail}`);
    this.name = 'SellerCustomerAccessError';
  }
}

export interface SellerCustomerAccessLifecycleDeps {
  readonly sellerStore: SellerStore;
  readonly contractStore: ContractStore;
  readonly grantEntryStore: ContractGrantEntryStore;
  readonly inboundTokenStore: ChatInboundTokenStore;
  readonly mintedBy: string;
  readonly now?: () => number;
  readonly newContractId?: () => string;
  readonly newCustomerId?: () => string;
  /** Optional one-time delivery envelope. The store alone is enough to revoke
   *  outstanding claims on close. Token-issuing operations need both the store
   *  and payload builder; production seller RPCs require that pair. */
  readonly sellerClaimStore?: SellerClaimStore;
  readonly buildClaimPayload?: (input: {
    readonly bearer_plaintext: string;
    readonly contract: ContractDefinition;
  }) => SellerClaimPayload;
  readonly requireClaimOnTokenIssue?: boolean;
  /** D-443 — the orders, so access can be given for one of them exactly once.
   *  Absent ⇒ an issue that names an order is refused. */
  readonly orderStore?: Pick<SellerOrderStore, 'getOrder' | 'linkOrderCustomer' | 'listOrders'>;
  /** Optional shared transaction wrapper. When every store is backed by the same
   *  better-sqlite3 connection, `ContractStore.transaction` makes the multi-row
   *  lifecycle change atomic across seller rows, contract rows, grant rows, and
   *  inbound-token rows. */
  readonly transaction?: (fn: () => void) => void;
}

export interface SellerCustomerAccessIssueInput {
  readonly lifecycle_source: SellerLifecycleSource;
  readonly door_id: string;
  readonly source_customer_id: string;
  readonly entitlement_key: string;
  readonly email?: string | null;
  readonly current_period_end?: number | null;
  readonly source_status?: string | null;
  /** Which purchase this is for, at a provider. Each subscription has an access of
   *  its own (D-443): one that has none yet gets a new one, with a new key, however
   *  many the buyer has or had before. */
  readonly external_subscription_id?: string | null;
  /** The paid order this is for, linked to the customer in the same write (D-443). For a
   *  one-time pass (`lifecycle_source: 'manual'`) it is the purchase itself: its term is
   *  added to the end of the buyer's open pass for the same package, or starts a new
   *  access, and a second run for the same order gives nothing more. A subscription names
   *  the purchase (`external_subscription_id`), and its first order is only linked. */
  readonly order_key?: string;
  /** INTERNAL: the owner is giving access by hand, so a buyer whose earlier access
   *  is closed gets a new one. Without it (a recipe, chat, MCP) such an issue is
   *  refused: nothing says that it is a new purchase and not an old one repeated. */
  readonly former_customer_may_return?: boolean;
}

export interface SellerCustomerAccessIssueResult {
  /** The convergent-write branch — derived from the contracts type, NOT a
   *  second hand-kept copy of the union (a copied vocabulary rots: a subset
   *  typechecks). See `contracts/src/convergent-write.ts` for the pattern +
   *  the refuse-on-identity-change rule this op enforces below. */
  readonly result: ConvergentWriteResult;
  readonly customer: SellerCustomer;
  /** Present when `result === 'created'`, and when a pass was paid for again whose
   *  link was never opened: its key is replaced, so that there is a link to send. */
  readonly issued_token: IssuedMcpInboundToken | null;
  /** Present only when a one-time claim store is wired. */
  readonly issued_claim: SellerIssuedClaim | null;
}

export interface SellerCustomerAccessTargetInput {
  readonly customer_id?: string;
  readonly lifecycle_source?: SellerLifecycleSource;
  readonly door_id?: string;
  readonly source_customer_id?: string;
  /** Which of the buyer's accesses is meant; see `pickCustomerRecord` for what
   *  happens without it. */
  readonly external_subscription_id?: string | null;
}

export interface SellerCustomerAccessExtendInput extends SellerCustomerAccessTargetInput {
  readonly current_period_end?: number | null;
  readonly source_status?: string | null;
  readonly email?: string | null;
  /** D-309 — INTERNAL: how this write's end date was chosen, for "re-apply to
   *  everyone you haven't changed by hand". Absent, a caller-named end date is a
   *  hand change. Only the server's own package rules (the D-308 repair, a
   *  package re-apply) pass `'package'`; the kernel op strips it. */
  readonly period_origin?: SellerCustomerPeriodSetBy;
}

export interface SellerCustomerAccessSwapTierInput extends SellerCustomerAccessTargetInput {
  readonly entitlement_key: string;
  readonly current_period_end?: number | null;
  readonly source_status?: string | null;
}

export interface SellerCustomerAccessCloseInput extends SellerCustomerAccessTargetInput {
  readonly reason: SellerCustomerCloseReason;
  readonly source_status?: string | null;
  /** Instead of a customer: the paid order of a one-time pass whose money went back. The
   *  access it gave is closed, unless that may be running on something else, another pass
   *  or time the owner gave. Then nothing changes, and the customer comes back open. */
  readonly order_key?: string;
}

export interface SellerCustomerAccessReissueTokenInput
  extends SellerCustomerAccessTargetInput {}

export interface SellerCustomerAccessReissueTokenResult {
  readonly customer: SellerCustomer;
  readonly issued_token: IssuedMcpInboundToken;
  readonly issued_claim: SellerIssuedClaim | null;
}

export interface SellerCustomerAccessBulkAdjustTierInput {
  readonly lifecycle_source: SellerLifecycleSource;
  readonly tier_id: string;
  readonly customer_ids?: readonly string[];
}

export interface SellerCustomerAccessBulkAdjustTierResult {
  readonly tier: SellerTier;
  readonly adjusted_customers: readonly SellerCustomer[];
  readonly skipped_closed_customers: readonly SellerCustomer[];
}

/** D-309 — re-apply a manual package to some of its open customers. The caller
 *  has already decided who and computed each end date (it knows their orders and
 *  enrollments); this applies it, all or nothing. */
export interface SellerCustomerAccessReapplyInput {
  readonly tier_id: string;
  readonly customer_ids: readonly string[];
  /** Re-stamp each agreement from the package's template. */
  readonly permissions: boolean;
  /** The exact end date to set per customer (null: no end), recorded as set by
   *  the package. Unlike `extendCustomer` it may SHORTEN: re-applying the package
   *  is the owner asking for exactly its terms. Absent: end dates are untouched. */
  readonly period_ends?: ReadonlyMap<string, number | null>;
}

export interface SellerCustomerAccessLifecycle {
  issueCustomer(input: SellerCustomerAccessIssueInput): SellerCustomerAccessIssueResult;
  extendCustomer(input: SellerCustomerAccessExtendInput): SellerCustomer;
  swapCustomerTier(input: SellerCustomerAccessSwapTierInput): SellerCustomer;
  closeCustomer(input: SellerCustomerAccessCloseInput): SellerCustomer;
  reissueCustomerToken(
    input: SellerCustomerAccessReissueTokenInput,
  ): SellerCustomerAccessReissueTokenResult;
  bulkAdjustTierCustomers(
    input: SellerCustomerAccessBulkAdjustTierInput,
  ): SellerCustomerAccessBulkAdjustTierResult;
  /** D-309 — see `SellerCustomerAccessReapplyInput`. */
  reapplyTierToCustomers(
    input: SellerCustomerAccessReapplyInput,
  ): { readonly tier: SellerTier; readonly customers: readonly SellerCustomer[] };
  /** D-309 — whether the customer's permissions differ from what the package last
   *  stamped onto them: a hand edit, a pack share. A customer from before the
   *  stamp was recorded is compared with the package's template as it is now. */
  permissionsChangedByHand(customer_id: string): boolean;
}

const HOURS_TO_MS = 60 * 60 * 1000;

/** An order whose money has come in and that nothing has ended since. ⚠ Not
 *  `complete`: one the owner closed as settled another way is given nothing, unless
 *  it already was (`requireGivableOrder`). */
const GIVABLE_ORDER_PHASES: readonly SellerOrderPhase[] =
  ['paid', 'fulfilling', 'approved', 'delivering', 'needs_owner'];

const clean = (value: string, field: string): string => {
  const out = value.trim();
  if (out.length === 0) {
    throw new SellerCustomerAccessError(`${field} must be a non-empty string`);
  }
  return out;
};

/** The subscription a request names; a blank one names none. */
const subscriptionOf = (
  input: { readonly external_subscription_id?: string | null },
): string | null => {
  const id = input.external_subscription_id?.trim() ?? '';
  return id.length === 0 ? null : id;
};

const ensurePeriod = (value: number | null | undefined, field: string): number | null | undefined => {
  if (value === undefined || value === null) return value;
  if (!Number.isInteger(value) || value < 0) {
    throw new SellerCustomerAccessError(`${field} must be a non-negative integer`);
  }
  return value;
};

const cleanCloseReason = (value: string): SellerCustomerCloseReason => {
  const reason = clean(value, 'reason');
  if (!(SELLER_CUSTOMER_CLOSE_REASONS as readonly string[]).includes(reason)) {
    throw new SellerCustomerAccessError(`unknown close reason '${reason}'`);
  }
  return reason as SellerCustomerCloseReason;
};

const runAtomic = <T>(
  transaction: ((fn: () => void) => void) | undefined,
  fn: () => T,
): T => {
  let result: T | undefined;
  if (transaction) {
    transaction(() => {
      result = fn();
    });
  } else {
    result = fn();
  }
  return result as T;
};

const rejectCallerTokenAuthority = (
  input: object,
  operation: 'issue' | 'reissueCustomerToken',
): void => {
  for (const field of [
    'token_grants',
    'token_label',
    'token_expires_at',
    'token_concurrency_tier',
    'token_chat_mode',
  ]) {
    if (Object.prototype.hasOwnProperty.call(input, field)) {
      throw new SellerCustomerAccessError(
        `${operation} derives ${field} server-side and must not accept it from a caller`,
      );
    }
  }
};

export const createSellerCustomerAccessLifecycle = (
  deps: SellerCustomerAccessLifecycleDeps,
): SellerCustomerAccessLifecycle => {
  const now = deps.now ?? (() => Date.now());
  const newContractId = deps.newContractId ?? (() => `ct_customer_${randomUUID()}`);
  const newCustomerId = deps.newCustomerId ?? (() => `seller_customer_${randomUUID()}`);

  const issueClaim = (input: {
    readonly customer: SellerCustomer;
    readonly contract: ContractDefinition;
    readonly issued_token: IssuedMcpInboundToken;
    readonly now: number;
  }): SellerIssuedClaim | null => {
    if (!deps.sellerClaimStore || !deps.buildClaimPayload) {
      if (deps.requireClaimOnTokenIssue === true) {
        throw new SellerCustomerAccessError(
          'one-time customer claim delivery is not configured',
        );
      }
      return null;
    }
    const issuedClaim = deps.sellerClaimStore.issue({
      customer_id: input.customer.customer_id,
      contract_id: input.contract.contract_id,
      payload: deps.buildClaimPayload({
        bearer_plaintext: input.issued_token.bearer_plaintext,
        contract: input.contract,
      }),
      now: input.now,
    });
    // Keep this invariant inside the lifecycle transaction. A faulty/out-of-
    // tree store that violates its non-null return contract must roll back the
    // customer contract, bearer, and seller row instead of surfacing a failure
    // after those effects have committed.
    if (issuedClaim === null || issuedClaim === undefined) {
      if (deps.requireClaimOnTokenIssue === true) {
        throw new SellerCustomerAccessError(
          'one-time customer claim delivery is not configured',
        );
      }
      return null;
    }
    return issuedClaim;
  };

  const contractDefinition = (contract_id: string): ContractDefinition | null => {
    const row = deps.contractStore.get(CONTRACT_DEFINITION_SCOPE, [contract_id]);
    return row ? (row.value as ContractDefinition) : null;
  };

  const requireTier = (
    lifecycle_source: SellerLifecycleSource,
    door_id: string,
    entitlement_key: string,
    opts?: { readonly requireActive?: boolean },
  ) => {
    const tier = deps.sellerStore.findTier({ lifecycle_source, door_id, entitlement_key });
    if (!tier) {
      throw new SellerCustomerAccessError(
        `tier not found for ${lifecycle_source}/${door_id}/${entitlement_key}`,
      );
    }
    if ((opts?.requireActive ?? true) && !tier.active) {
      throw new SellerCustomerAccessError(`tier '${tier.tier_id}' is inactive`);
    }
    return tier;
  };

  const requireTemplate = (template_contract_id: string): ContractDefinition => {
    const template = contractDefinition(template_contract_id);
    if (!template) {
      throw new SellerCustomerAccessError(
        `template_contract_id '${template_contract_id}' was not found`,
      );
    }
    if (template.grant_kind !== 'customer_template') {
      throw new SellerCustomerAccessError(
        `template_contract_id '${template_contract_id}' must be a customer_template`,
      );
    }
    if (!isContractActive(template, now())) {
      throw new SellerCustomerAccessError(
        `template_contract_id '${template_contract_id}' is not active`,
      );
    }
    return template;
  };

  const requireTierById = (
    tier_id: string,
    lifecycle_source: SellerLifecycleSource,
  ): SellerTier => {
    const tier = deps.sellerStore.getTier(clean(tier_id, 'tier_id'));
    if (!tier) {
      throw new SellerCustomerAccessError(`tier '${tier_id}' was not found`);
    }
    if (tier.lifecycle_source !== lifecycle_source) {
      throw new SellerCustomerAccessError(
        `tier '${tier.tier_id}' does not match lifecycle_source '${lifecycle_source}'`,
      );
    }
    return tier;
  };

  const requireCustomerContract = (contract_id: string): ContractDefinition => {
    const contract = contractDefinition(contract_id);
    if (!contract) {
      throw new SellerCustomerAccessError(
        `customer contract_id '${contract_id}' was not found`,
      );
    }
    if (contract.grant_kind !== 'customer_instance') {
      throw new SellerCustomerAccessError(
        `customer contract_id '${contract_id}' must be a customer_instance`,
      );
    }
    if (!isContractActive(contract, now())) {
      throw new SellerCustomerAccessError(
        `customer contract_id '${contract_id}' is not active`,
      );
    }
    return contract;
  };

  const stampCustomerContract = (
    template: ContractDefinition,
    input: {
      readonly contract_id: string;
      readonly display_name: string;
      readonly existing?: ContractDefinition | null;
    },
  ): ContractDefinition => {
    const existing = input.existing ?? contractDefinition(input.contract_id);
    const def: ContractDefinition = {
      contract_id: input.contract_id,
      minted_at: existing?.minted_at ?? now(),
      minted_by: existing?.minted_by ?? deps.mintedBy,
      display_name: input.display_name,
      scope: template.scope,
      grant_kind: 'customer_instance',
      ...(template.door_types !== undefined ? { door_types: [...template.door_types] } : {}),
      ...(template.read_spheres !== undefined ? { read_spheres: [...template.read_spheres] } : {}),
      ...(template.approved_actions_template !== undefined
        ? { approved_actions_template: template.approved_actions_template }
        : {}),
    };
    deps.contractStore.put(CONTRACT_DEFINITION_SCOPE, [def.contract_id], def);

    for (const row of deps.grantEntryStore.listForContract(def.contract_id)) {
      deps.grantEntryStore.clear(def.contract_id, row.entry_key);
    }
    for (const row of deps.grantEntryStore.listForContract(template.contract_id)) {
      deps.grantEntryStore.set(def.contract_id, row.entry_key, row.granted, now());
    }

    return def;
  };

  /** ⛔ D-297 — THE CUSTOMER'S AGREEMENT UNDER A NEW ID. A bearer rotation (Reissue
   *  token, and "Message customer", which reissues underneath) changes the key and
   *  nothing the key opens.
   *
   *  It used to re-stamp from the TIER TEMPLATE, which reset everything the owner
   *  had set for this one customer: hand-edited grants, a pack shared with them, a
   *  CLI allow-list, a usage cap. A routine "send them a fresh link" silently took
   *  all of it. Owner, 2026-09-23: *"it shouldn't wipe the hand edits"*. Moving to
   *  another package still re-stamps (`stampCustomerContract`): the customer is on
   *  a different plan and starts from that package's wording.
   *
   *  Carried verbatim, all in the contract store:
   *  - the definition, every field but identity and revocation — a usage cap and
   *    what is left of it included, so a new link is never a quota refill;
   *  - every grant row with the packs that share it, so a later update or
   *    uninstall of one still finds its share here (D-294);
   *  - the CLI allow-list rows, keyed by the contract id;
   *  - the primitive-grandfather mark, the record of whether the agreement was
   *    grandfathered (since D-298 the grandfather runs once per server, so a new
   *    id is never covered at a later boot either way). */
  const carryCustomerContract = (
    existing: ContractDefinition,
    contract_id: string,
  ): ContractDefinition => {
    const {
      contract_id: _retiredId,
      minted_at: _retiredMintedAt,
      minted_by: _retiredMintedBy,
      revoked_at: _revokedAt,
      revocation_reason: _revocationReason,
      ...agreement
    } = existing;
    const def: ContractDefinition = {
      ...agreement,
      contract_id,
      minted_at: now(),
      minted_by: deps.mintedBy,
    };
    deps.contractStore.put(CONTRACT_DEFINITION_SCOPE, [def.contract_id], def);
    deps.grantEntryStore.copyContract(existing.contract_id, contract_id);
    copyCliReachabilityRows(deps.contractStore, existing.contract_id, contract_id);
    carryPrimitiveGrandfatherMark(deps.contractStore, existing.contract_id, contract_id);
    return def;
  };

  const grantMapForContract = (contract_id: string): Readonly<Record<string, boolean>> => {
    const out: Record<string, boolean> = {};
    for (const row of deps.grantEntryStore.listForContract(contract_id)) {
      out[row.entry_key] = row.granted;
    }
    return out;
  };

  const grantMapForTemplate = (
    template: ContractDefinition,
  ): Readonly<Record<string, boolean>> => grantMapForContract(template.contract_id);

  /** D-309 — what an agreement grants, without whose it is: exactly the parts
   *  `stampCustomerContract` copies from the template. A fresh stamp therefore has
   *  its template's fingerprint, and a later hand edit or pack share changes it.
   *  (`source_pack` and `set_at` are the edit's history, not its effect; a stamp
   *  does not copy them.) */
  const agreementFingerprint = (contract_id: string): string | null => {
    const def = contractDefinition(contract_id);
    if (def === null) return null;
    const grants = deps.grantEntryStore.listForContract(contract_id)
      .map((row) => [row.entry_key, row.granted] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `sha256:${createHash('sha256').update(stableStringify({
      scope: def.scope,
      door_types: def.door_types ?? null,
      read_spheres: def.read_spheres ?? null,
      approved_actions_template: def.approved_actions_template ?? null,
      grants,
    })).digest('hex')}`;
  };

  const revokeContract = (contract_id: string, reason: string): void => {
    const def = contractDefinition(contract_id);
    if (!def) return;
    if (def.revoked_at !== undefined && def.revoked_at !== null) return;
    deps.contractStore.put(CONTRACT_DEFINITION_SCOPE, [contract_id], {
      ...def,
      revoked_at: now(),
      revocation_reason: reason,
    } satisfies ContractDefinition);
  };

  /** Who the key's holder is in the audit trail and in a gateway conversation. One
   *  ACTIVE key per handle is a database rule, so a buyer's second access (D-443)
   *  has a handle of its own; their first keeps the plain one. */
  const peerHandle = (
    customer: Pick<SellerCustomer, 'customer_id' | 'lifecycle_source' | 'source_customer_id' | 'door_id'>,
  ): string => {
    const plain = `seller:${customer.lifecycle_source}:${customer.door_id}:${customer.source_customer_id}`;
    const others = deps.sellerStore.listCustomersBySource(customer)
      .some((row) => row.customer_id !== customer.customer_id);
    return others ? `${plain}:${customer.customer_id}` : plain;
  };

  const graceUntil = (period_end: number | null): number | null => {
    if (period_end === null) return null;
    const settings = deps.sellerStore.getSettings();
    return period_end + settings.default_grace_hours * HOURS_TO_MS;
  };

  const periodForIssue = (
    lifecycle_source: SellerLifecycleSource,
    current_period_end: number | null | undefined,
    pass_duration_seconds: number | null,
  ): number | null => {
    const explicit = ensurePeriod(current_period_end, 'current_period_end');
    const period_end = explicit !== undefined
      ? explicit
      : pass_duration_seconds !== null
        ? now() + pass_duration_seconds * 1000
        : null;
    if (lifecycle_source !== 'manual' && period_end === null) {
      throw new SellerCustomerAccessError(
        `current_period_end must be finite for non-manual lifecycle_source '${lifecycle_source}'`,
      );
    }
    return period_end;
  };

  /** D-443 — a pass paid for again: its whole length on top of what is left, or from
   *  now when nothing is. undefined leaves an access that never ends as it is. */
  const periodAfterAnotherPass = (
    existing: SellerCustomer,
    pass_duration_seconds: number | null,
  ): number | null | undefined =>
    existing.current_period_end === null
      ? undefined
      : pass_duration_seconds === null
        ? null
        : Math.max(now(), existing.current_period_end) + pass_duration_seconds * 1000;

  /** `changed` says whether THIS write set the end date (so its origin is the
   *  one to record), rather than keeping the one already there. */
  const periodForUpdate = (
    existing: SellerCustomer,
    current_period_end: number | null | undefined,
  ): { current_period_end: number | null; grace_until: number | null; changed: boolean } => {
    const explicit = ensurePeriod(current_period_end, 'current_period_end');
    if (explicit === undefined) {
      if (existing.lifecycle_source !== 'manual' && existing.current_period_end === null) {
        throw new SellerCustomerAccessError(
          `current_period_end must be finite for non-manual lifecycle_source '${existing.lifecycle_source}'`,
        );
      }
      return {
        current_period_end: existing.current_period_end,
        grace_until: existing.grace_until,
        changed: false,
      };
    }
    if (explicit === null) {
      if (existing.lifecycle_source !== 'manual') {
        throw new SellerCustomerAccessError(
          `current_period_end must be finite for non-manual lifecycle_source '${existing.lifecycle_source}'`,
        );
      }
      return { current_period_end: null, grace_until: null, changed: true };
    }
    if (existing.current_period_end !== null && existing.current_period_end >= explicit) {
      return {
        current_period_end: existing.current_period_end,
        grace_until: existing.grace_until,
        changed: false,
      };
    }
    return { current_period_end: explicit, grace_until: graceUntil(explicit), changed: true };
  };

  const assertTargetMatchesCustomer = (
    input: SellerCustomerAccessTargetInput,
    customer: SellerCustomer,
  ): void => {
    if (
      input.lifecycle_source !== undefined
      && input.lifecycle_source !== customer.lifecycle_source
    ) {
      throw new SellerCustomerAccessError(
        `customer_id '${customer.customer_id}' does not match lifecycle_source '${input.lifecycle_source}'`,
      );
    }
    if (
      input.source_customer_id !== undefined
      && clean(input.source_customer_id, 'source_customer_id') !== customer.source_customer_id
    ) {
      throw new SellerCustomerAccessError(
        `customer_id '${customer.customer_id}' does not match source_customer_id '${input.source_customer_id}'`,
      );
    }
    if (input.door_id !== undefined && clean(input.door_id, 'door_id') !== customer.door_id) {
      throw new SellerCustomerAccessError(
        `customer_id '${customer.customer_id}' does not match door_id '${input.door_id}'`,
      );
    }
    const subscription = subscriptionOf(input);
    if (subscription !== null && subscription !== customer.external_subscription_id) {
      throw new SellerCustomerAccessError(
        `customer_id '${customer.customer_id}' does not match external_subscription_id '${subscription}'`,
      );
    }
  };

  const findCustomer = (
    input: SellerCustomerAccessTargetInput,
    opts?: { readonly ending?: boolean },
  ): SellerCustomer => {
    if (input.customer_id !== undefined) {
      const customer_id = clean(input.customer_id, 'customer_id');
      const customer = deps.sellerStore.getCustomer(customer_id);
      if (!customer) {
        throw new SellerCustomerAccessError(`customer not found for customer_id '${customer_id}'`);
      }
      assertTargetMatchesCustomer(input, customer);
      return customer;
    }
    if (
      input.lifecycle_source === undefined
      || input.source_customer_id === undefined
      || input.door_id === undefined
    ) {
      throw new SellerCustomerAccessError(
        'customer target requires customer_id or lifecycle_source/source_customer_id/door_id',
      );
    }
    const subscription = subscriptionOf(input);
    const who = `${input.lifecycle_source}/${input.door_id}/${input.source_customer_id}`;
    const pick = pickCustomerRecord(
      deps.sellerStore.listCustomersBySource({
        lifecycle_source: input.lifecycle_source,
        source_customer_id: clean(input.source_customer_id, 'source_customer_id'),
        door_id: clean(input.door_id, 'door_id'),
      }),
      { external_subscription_id: subscription, ending: opts?.ending === true },
    );
    if (pick.found === 'none') {
      throw new SellerCustomerAccessError(subscription === null
        ? `customer not found for ${who}`
        : `customer not found for ${who} with subscription '${subscription}'`);
    }
    if (pick.found === 'unclear') {
      throw new SellerCustomerAccessError(
        `${who} ${pick.reason}, so say which with external_subscription_id or customer_id`,
      );
    }
    return pick.customer;
  };

  const requireOpenCustomer = (customer: SellerCustomer, operation: string): void => {
    if (customer.access_state === 'closed') {
      throw new SellerCustomerAccessError(
        `${operation} cannot modify closed customer '${customer.customer_id}'`,
      );
    }
  };

  const extendExistingCustomer = (
    existing: SellerCustomer,
    input: Omit<SellerCustomerAccessExtendInput, keyof SellerCustomerAccessTargetInput>,
    /** Set on an access that named none: it is this subscription's from now on. */
    external_subscription_id?: string,
  ): SellerCustomer => {
    requireOpenCustomer(existing, 'extend');
    const period = periodForUpdate(existing, input.current_period_end);
    // D-309 — only a manual customer's end date can be "changed by hand"; a
    // provider's is its own truth. A caller-named date is a hand change unless
    // the server's own package rule chose it.
    const origin = input.period_origin
      ?? (input.current_period_end !== undefined ? 'hand' : undefined);
    return runAtomic(deps.transaction, () =>
      deps.sellerStore.upsertCustomer({
        customer_id: existing.customer_id,
        lifecycle_source: existing.lifecycle_source,
        source_customer_id: existing.source_customer_id,
        door_id: existing.door_id,
        email: input.email,
        tier_id: existing.tier_id,
        contract_id: existing.contract_id,
        external_subscription_id,
        source_status: input.source_status,
        current_period_end: period.current_period_end,
        grace_until: period.grace_until,
        access_state: 'active',
        ...(period.changed && origin !== undefined && existing.lifecycle_source === 'manual'
          ? { period_set_by: origin }
          : {}),
        now: now(),
      }));
  };

  /** A new key, and a link to it, for an open access; the old key stops. */
  const replaceCustomerKey = (existing: SellerCustomer): SellerCustomerAccessReissueTokenResult => {
    requireOpenCustomer(existing, 'reissueCustomerToken');
    const agreement = requireCustomerContract(existing.contract_id);
    const tier = deps.sellerStore.getTier(existing.tier_id);
    if (!tier) {
      throw new SellerCustomerAccessError(
        `tier '${existing.tier_id}' was not found`,
      );
    }
    // ⛔⛔ ROTATION MINTS A FRESH CONTRACT. It used to bind the replacement to
    // `existing.contract_id`, which made contract:token 1:many and left
    // per-token `revoked_at` as the only thing that could kill the OLD bearer
    // without killing the contract the NEW one needs. A fresh contract per
    // rotation restores 1:1, so revoking a contract revokes exactly one
    // bearer — which is what lets the token stop carrying its own revocation.
    //
    // ⚠ The customer's `contract_id` therefore ROTATES. It was previously
    // stable identity; the owner ruled it may move. ⛔ D-297 — WHAT THE ID
    // OPENS DOES NOT MOVE: the new contract carries the old one's agreement
    // (`carryCustomerContract`). It used to be re-seeded from the TIER
    // TEMPLATE, which wiped every hand edit and pack share on a routine
    // "send them a fresh link". The template no longer matters here, so a
    // retired template no longer blocks a reissue either.
    const rotated_contract_id = clean(newContractId(), 'generated contract_id');
    if (
      contractDefinition(rotated_contract_id)
      || deps.sellerStore.listCustomers({ contract_id: rotated_contract_id }).length > 0
    ) {
      throw new SellerStoreConflictError(
        `generated contract_id '${rotated_contract_id}' is already in use`,
      );
    }
    const oldTokenIds = new Set(
      [existing.inbound_token_id, existing.mcp_token_id].filter(
        (token_id): token_id is string => token_id !== null,
      ),
    );
    const previousToken = [...oldTokenIds]
      .map((token_id) => deps.inboundTokenStore.getTokenById(token_id))
      .find((record) => record !== null) ?? null;

    return runAtomic(deps.transaction, () => {
      const issuedAt = now();
      // ⛔⛔ THE OLD TOKENS ARE STILL REVOKED PER TOKEN, and that is not
      // belt-and-braces — it is REQUIRED. The partial unique index
      // `uq_chat_inbound_tokens_peer_active` is
      // `(peer_handle) WHERE peer_handle IS NOT NULL AND revoked_at IS NULL`,
      // so "one ACTIVE token per peer" is enforced by the token row's own
      // `revoked_at`. Drop this and issuing the replacement under the same
      // peer_handle throws `peer_handle_conflict`.
      //
      // 🔑 This is why `revoked_at` cannot follow `expires_at` onto the
      // contract: a SQLite partial index cannot consult another table's
      // liveness. Found by driving the rotation, not by reading.
      for (const token_id of oldTokenIds) {
        deps.inboundTokenStore.revokeToken({ token_id, now: issuedAt });
      }
      const rotated = carryCustomerContract(agreement, rotated_contract_id);
      // …and what they have used: usage is keyed by contract, so it moves too,
      // or the period's limit would refill and the history fall out of view.
      deps.sellerStore.moveUsageRollups(existing.contract_id, rotated.contract_id);
      const issued_token = deps.inboundTokenStore.issueToken({
        value: {
          label: previousToken?.label ?? `${tier.display_name} customer token`,
          peer_handle: previousToken?.peer_handle ?? peerHandle(existing),
          grants: grantMapForContract(rotated.contract_id),
          concurrency_tier: previousToken?.concurrency_tier ?? 3,
          chat_mode: previousToken?.chat_mode ?? null,
          contract_id: rotated.contract_id,
        },
        now: issuedAt,
      });
      // ⛔ THE OLD CONTRACT DIES AFTER the replacement exists, never before —
      // the same retire-after-mint ordering the reception door bind uses, so
      // there is no instant with no live credential. Revoking it is what kills
      // the old bearers; they are no longer revoked one by one.
      revokeContract(existing.contract_id, 'rotated by reissueCustomerToken');
      const customer = deps.sellerStore.upsertCustomer({
        customer_id: existing.customer_id,
        lifecycle_source: existing.lifecycle_source,
        source_customer_id: existing.source_customer_id,
        door_id: existing.door_id,
        tier_id: existing.tier_id,
        contract_id: rotated.contract_id,
        inbound_token_id: issued_token.record.token_id,
        mcp_token_id: issued_token.record.token_id,
        claim_email_sent_at: null,
        claim_email_marker: null,
        access_state: existing.access_state,
        now: issuedAt,
      });
      const issued_claim = issueClaim({
        customer,
        // ⛔ THE ROTATED contract, not `existing` — which is now revoked, and
        // `requireCustomerContract` refuses a dead one. The claim describes
        // what the customer is being handed, and that is the new credential.
        contract: rotated,
        issued_token,
        now: issuedAt,
      });
      return { customer, issued_token, issued_claim };
    });
  };

  const orderNamed = (raw_order_key: string): SellerOrder => {
    if (deps.orderStore === undefined) {
      throw new SellerCustomerAccessError('order_key cannot be used here: there are no orders');
    }
    const order_key = clean(raw_order_key, 'order_key');
    const order = deps.orderStore.getOrder(order_key);
    if (order === null) throw new SellerCustomerAccessError(`order '${order_key}' does not exist`);
    return order;
  };

  /** D-443 — the order an issue names: paid for, and for this package. */
  const requireGivableOrder = (
    raw_order_key: string,
    wanted: {
      readonly lifecycle_source: SellerLifecycleSource;
      readonly entitlement_key: string;
      readonly subscription: string | null;
    },
  ): SellerOrder => {
    const order = orderNamed(raw_order_key);
    if (wanted.lifecycle_source !== 'manual'
      && (wanted.subscription === null || order.pricing_kind !== 'recurring' || order.provider !== wanted.lifecycle_source)) {
      throw new SellerCustomerAccessError(
        `order ${order.order_handle} can only be given with the subscription it bought, named with external_subscription_id`,
      );
    }
    const given = order.phase === 'complete' && order.customer_id !== null;
    if (order.paid_at === null || !(given || GIVABLE_ORDER_PHASES.includes(order.phase))) {
      throw new SellerCustomerAccessError(
        `order ${order.order_handle} is '${order.phase}', so no access is given for it`,
      );
    }
    if (order.entitlement_key !== wanted.entitlement_key) {
      throw new SellerCustomerAccessError(
        `order ${order.order_handle} did not sell '${wanted.entitlement_key}'`,
      );
    }
    return order;
  };

  const passOf = (order: SellerOrder): SellerCustomer => {
    const customer = order.customer_id === null ? null : deps.sellerStore.getCustomer(order.customer_id);
    if (customer === null || customer.lifecycle_source !== 'manual') {
      throw new SellerCustomerAccessError(`order ${order.order_handle} gave nobody a one-time pass`);
    }
    return customer;
  };

  /** Whether a pass may still be running on something else than `order`. ⛔ In doubt it may:
   *  closing it would take away what somebody paid for. Each pass adds the package's length
   *  at the end, so the one before the last is over one length before the end date, the one
   *  before that two, and what is left before them all is time nobody paid for. */
  const mayRunWithout = (customer: SellerCustomer, order: SellerOrder): boolean => {
    const tier = deps.sellerStore.getTier(customer.tier_id);
    if (tier === null || tier.entitlement_key !== order.entitlement_key) return true;
    const paid = deps.orderStore!
      .listOrders({ customer_id: customer.customer_id, limit: SELLER_ORDER_LIST_MAX_LIMIT })
      .flatMap((row) => (row.paid_at === null ? [] : [{ ...row, paid_at: row.paid_at }]))
      .sort((a, b) => b.paid_at - a.paid_at);
    const isAnother = (row: SellerOrder): boolean =>
      row.order_key !== order.order_key && row.phase !== 'refunded';
    if (tier.pass_duration_seconds === null) {
      return paid.some(isAnother) || paid.every((row) => row.paid_at > customer.created_at);
    }
    const length = tier.pass_duration_seconds * 1000;
    const end = customer.current_period_end ?? Infinity;
    return end - paid.length * length > now() || paid.some((row, later) =>
      isAnother(row) && Math.max(end - later * length, row.paid_at + length) > now());
  };

  const linkOrder = (order: SellerOrder, customer: SellerCustomer): void => {
    deps.orderStore!.linkOrderCustomer({
      order_key: order.order_key,
      expected_revision: order.revision,
      customer_id: customer.customer_id,
      now: now(),
    });
  };

  /** An access that is already the buyer's: nothing new to send, unless nobody ever
   *  opened its link. Then its key is replaced, for a link that works. */
  const withLinkToOpen = (customer: SellerCustomer): SellerCustomerAccessIssueResult => {
    if (deps.sellerClaimStore?.keyNeverOpened(customer.contract_id) !== true) {
      return { result: 'extended', customer, issued_token: null, issued_claim: null };
    }
    return { result: 'extended', ...replaceCustomerKey(customer) };
  };

  /** A second run for an order whose access was given: no more time, and the link
   *  again only while the order is still being delivered. */
  const repeatIssueForOrder = (
    order: SellerOrder,
    customer_id: string,
    wanted: { readonly source_customer_id: string; readonly door_id: string },
  ): SellerCustomerAccessIssueResult => {
    const customer = deps.sellerStore.getCustomer(customer_id);
    if (
      customer === null
      || customer.source_customer_id !== wanted.source_customer_id
      || customer.door_id !== wanted.door_id
    ) {
      throw new SellerCustomerAccessError(
        `order ${order.order_handle} already belongs to another customer`,
      );
    }
    requireOpenCustomer(customer, `order ${order.order_handle}`);
    return order.phase === 'complete'
      ? { result: 'extended', customer, issued_token: null, issued_claim: null }
      : runAtomic(deps.transaction, () => withLinkToOpen(customer));
  };

  /** The access an issue goes on with; undefined when it is a purchase that gets its
   *  own. ⛔ A closed access is never reopened (D-196 §6), so one that comes back here
   *  is refused by `requireOpenCustomer`: that is what keeps an old event, or a
   *  second run of an old recipe, from giving a refunded buyer their access back. */
  const accessToContinue = (
    buyer: Pick<SellerCustomer, 'lifecycle_source' | 'source_customer_id' | 'door_id' | 'tier_id'>,
    purchase: {
      readonly subscription: string | null;
      readonly ordered: boolean;
      readonly former_customer_may_return: boolean;
    },
  ): SellerCustomer | undefined => {
    if (purchase.subscription !== null || buyer.lifecycle_source !== 'manual') {
      const pick = pickCustomerRecord(
        deps.sellerStore.listCustomersBySource(buyer),
        { external_subscription_id: purchase.subscription, ending: false },
      );
      if (pick.found === 'unclear') {
        throw new SellerCustomerAccessError(
          `${buyer.lifecycle_source}/${buyer.door_id}/${buyer.source_customer_id} ${pick.reason}, `
            + 'so say which with external_subscription_id',
        );
      }
      return pick.found === 'one' ? pick.customer : undefined;
    }
    const records = deps.sellerStore.listCustomersBySource(buyer);
    const open = records.filter((row) => row.access_state !== 'closed');
    const samePackage = open.find((row) => row.tier_id === buyer.tier_id);
    // A paid order beside another package, or after a closed one, is a new purchase.
    if (samePackage !== undefined || purchase.ordered) return samePackage;
    return open[0] ?? (purchase.former_customer_may_return ? undefined : records[0]);
  };

  const restampCustomerFromTierTemplate = (
    existing: SellerCustomer,
    tier: SellerTier,
    template: ContractDefinition,
  ): SellerCustomer => {
    requireCustomerContract(existing.contract_id);
    stampCustomerContract(template, {
      contract_id: existing.contract_id,
      display_name: `${tier.display_name} customer ${existing.source_customer_id}`,
    });
    const grants = grantMapForTemplate(template);
    const tokenIds = new Set(
      [existing.inbound_token_id, existing.mcp_token_id].filter(
        (token_id): token_id is string => token_id !== null,
      ),
    );
    for (const token_id of tokenIds) {
      const updated = deps.inboundTokenStore.updateTokenGrants({
        token_id,
        grants,
        now: now(),
      });
      if (!updated) {
        throw new SellerCustomerAccessError(
          `inbound token '${token_id}' was not found`,
        );
      }
    }
    return deps.sellerStore.upsertCustomer({
      customer_id: existing.customer_id,
      lifecycle_source: existing.lifecycle_source,
      source_customer_id: existing.source_customer_id,
      door_id: existing.door_id,
      tier_id: existing.tier_id,
      contract_id: existing.contract_id,
      access_state: existing.access_state,
      permissions_stamp: agreementFingerprint(existing.contract_id),
      now: now(),
    });
  };

  return {
    issueCustomer(input) {
      rejectCallerTokenAuthority(input, 'issue');
      if (Object.prototype.hasOwnProperty.call(input, 'customer_id')) {
        throw new SellerCustomerAccessError(
          'customer_id is server-generated and must not be supplied on issue',
        );
      }
      const lifecycle_source = input.lifecycle_source;
      const door_id = clean(input.door_id, 'door_id');
      const source_customer_id = clean(input.source_customer_id, 'source_customer_id');
      const entitlement_key = clean(input.entitlement_key, 'entitlement_key');
      const tier = requireTier(lifecycle_source, door_id, entitlement_key, {
        requireActive: false,
      });
      const subscription = subscriptionOf(input);
      const order = input.order_key === undefined
        ? null
        : requireGivableOrder(input.order_key, { lifecycle_source, entitlement_key, subscription });
      // A pass is its order; a subscription's order is only linked to what the subscription got.
      const passOrder = lifecycle_source === 'manual' ? order : null;
      if (passOrder !== null && passOrder.customer_id !== null) {
        return repeatIssueForOrder(passOrder, passOrder.customer_id, { source_customer_id, door_id });
      }
      const existing = accessToContinue(
        { lifecycle_source, source_customer_id, door_id, tier_id: tier.tier_id },
        {
          subscription,
          ordered: passOrder !== null,
          former_customer_may_return: input.former_customer_may_return === true,
        },
      );

      if (existing) {
        if (existing.tier_id !== tier.tier_id) {
          throw new SellerCustomerAccessError(
            'issue cannot change an existing customer tier; use swapCustomerTier',
          );
        }
        const current_period_end = passOrder !== null && input.current_period_end === undefined
          ? periodAfterAnotherPass(existing, tier.pass_duration_seconds)
          : periodForIssue(
              lifecycle_source,
              input.current_period_end,
              tier.pass_duration_seconds,
            );
        return runAtomic(deps.transaction, () => {
          const extended = extendExistingCustomer(existing, {
            ...(current_period_end !== undefined ? { current_period_end } : {}),
            source_status: input.source_status,
            email: input.email,
            period_origin: input.current_period_end !== undefined ? 'hand' : 'package',
          }, subscription ?? undefined);
          const issued: SellerCustomerAccessIssueResult = passOrder === null
            ? { result: 'extended', customer: extended, issued_token: null, issued_claim: null }
            : withLinkToOpen(extended);
          if (order !== null) linkOrder(order, issued.customer);
          return issued;
        });
      }

      if (!tier.active) {
        throw new SellerCustomerAccessError(`tier '${tier.tier_id}' is inactive`);
      }
      const template = requireTemplate(tier.template_contract_id);
      const period_end = periodForIssue(
        lifecycle_source,
        input.current_period_end,
        tier.pass_duration_seconds,
      );
      return runAtomic(deps.transaction, () => {
        const customer_id = clean(newCustomerId(), 'generated customer_id');
        const idConflict = deps.sellerStore.getCustomer(customer_id);
        if (idConflict) {
          throw new SellerStoreConflictError(
            `generated customer_id '${customer_id}' is already bound to `
              + `${idConflict.lifecycle_source}/${idConflict.door_id}`
              + `/${idConflict.source_customer_id}`,
          );
        }
        const contract_id = clean(newContractId(), 'generated contract_id');
        if (
          contractDefinition(contract_id)
          || deps.sellerStore.listCustomers({ contract_id }).length > 0
        ) {
          throw new SellerStoreConflictError(
            `generated contract_id '${contract_id}' is already in use`,
          );
        }
        const contract = stampCustomerContract(template, {
          contract_id,
          display_name: `${tier.display_name} customer ${source_customer_id}`,
        });
        const issued_token = deps.inboundTokenStore.issueToken({
          value: {
            label: `${tier.display_name} customer token`,
            peer_handle: peerHandle({ customer_id, lifecycle_source, source_customer_id, door_id }),
            grants: grantMapForContract(contract.contract_id),
            concurrency_tier: 3,
            chat_mode: null,
            contract_id: contract.contract_id,
          },
          now: now(),
        });
        const customer = deps.sellerStore.upsertCustomer({
          customer_id,
          lifecycle_source,
          source_customer_id,
          door_id,
          email: input.email,
          tier_id: tier.tier_id,
          contract_id: contract.contract_id,
          inbound_token_id: issued_token.record.token_id,
          mcp_token_id: issued_token.record.token_id,
          external_subscription_id: subscription,
          source_status: input.source_status,
          current_period_end: period_end,
          grace_until: graceUntil(period_end),
          access_state: 'active',
          ...(lifecycle_source === 'manual'
            ? { period_set_by: input.current_period_end !== undefined ? 'hand' as const : 'package' as const }
            : {}),
          permissions_stamp: agreementFingerprint(contract.contract_id),
          now: now(),
        });
        const issued_claim = issueClaim({
          customer,
          contract,
          issued_token,
          now: now(),
        });
        if (order !== null) linkOrder(order, customer);
        return { result: 'created', customer, issued_token, issued_claim };
      });
    },

    extendCustomer(input) {
      return extendExistingCustomer(findCustomer(input), input);
    },

    swapCustomerTier(input) {
      const existing = findCustomer(input);
      requireOpenCustomer(existing, 'swapCustomerTier');
      requireCustomerContract(existing.contract_id);
      const tier = requireTier(
        existing.lifecycle_source,
        existing.door_id,
        clean(input.entitlement_key, 'entitlement_key'),
      );
      // A swap to the tier already held is not a tier move, and re-stamping for
      // one is destructive: it clears the customer contract's grant entries back
      // to the template (dropping per-customer `contract.grant.write` edits) and
      // forces `access_state: 'active'`, which would silently cancel a grace
      // period a payment-failure close had just opened. The reconciler never
      // reaches here — it guards on `provider.tier_id !== local.tier_id` before
      // dispatching — but an event-driven caller cannot read local tier state to
      // make that comparison itself, so the op owns it. Period and status moves
      // are `extendCustomer`'s job, not a no-op swap's.
      // Guards above stay armed: a closed customer, a revoked contract, or a
      // tier that is not on this door still throws.
      if (tier.tier_id === existing.tier_id) return existing;
      const template = requireTemplate(tier.template_contract_id);
      const period = periodForUpdate(existing, input.current_period_end);
      return runAtomic(deps.transaction, () => {
        stampCustomerContract(template, {
          contract_id: existing.contract_id,
          display_name: `${tier.display_name} customer ${existing.source_customer_id}`,
        });
        const tokenIds = new Set(
          [existing.inbound_token_id, existing.mcp_token_id].filter(
            (token_id): token_id is string => token_id !== null,
          ),
        );
        for (const token_id of tokenIds) {
          const updated = deps.inboundTokenStore.updateTokenGrants({
            token_id,
            grants: grantMapForTemplate(template),
            now: now(),
          });
          if (!updated) {
            throw new SellerCustomerAccessError(
              `inbound token '${token_id}' was not found`,
            );
          }
        }
        return deps.sellerStore.upsertCustomer({
          customer_id: existing.customer_id,
          lifecycle_source: existing.lifecycle_source,
          source_customer_id: existing.source_customer_id,
          door_id: existing.door_id,
          tier_id: tier.tier_id,
          contract_id: existing.contract_id,
          source_status: input.source_status,
          current_period_end: period.current_period_end,
          grace_until: period.grace_until,
          access_state: 'active',
          ...(period.changed && existing.lifecycle_source === 'manual'
            ? { period_set_by: 'hand' as const }
            : {}),
          permissions_stamp: agreementFingerprint(existing.contract_id),
          now: now(),
        });
      });
    },

    closeCustomer(input) {
      const order = input.order_key === undefined ? null : orderNamed(input.order_key);
      const existing = order === null ? findCustomer(input, { ending: true }) : passOf(order);
      if (order !== null && existing.access_state !== 'closed' && mayRunWithout(existing, order)) {
        return existing;
      }
      const reason = cleanCloseReason(input.reason);
      const source_status = input.source_status?.trim() ? input.source_status : reason;
      // A status policy can prevent a not-yet-closed transition from revoking
      // authority; it cannot resurrect a bearer/contract already revoked by a
      // prior close. Preserve the old idempotent-close behavior in that case.
      const policyAction = existing.access_state === 'closed'
        || existing.lifecycle_source === 'manual'
        ? 'close_now'
        : resolveSellerSourceStatusPolicyAction(
          deps.sellerStore.getSettings(),
          {
            lifecycle_source: existing.lifecycle_source,
            source_status: input.source_status?.trim() ? input.source_status : null,
            current_period_end: existing.current_period_end,
          },
          reason,
        ) ?? 'close_now';
      return runAtomic(deps.transaction, () => {
        if (policyAction === 'keep_active') {
          return deps.sellerStore.upsertCustomer({
            customer_id: existing.customer_id,
            lifecycle_source: existing.lifecycle_source,
            source_customer_id: existing.source_customer_id,
            door_id: existing.door_id,
            tier_id: existing.tier_id,
            contract_id: existing.contract_id,
            source_status,
            grace_until: null,
            access_state: 'active',
            now: now(),
          });
        }
        if (policyAction === 'grace') {
          const settings = deps.sellerStore.getSettings();
          const graceBase = Math.max(existing.current_period_end ?? now(), now());
          return deps.sellerStore.upsertCustomer({
            customer_id: existing.customer_id,
            lifecycle_source: existing.lifecycle_source,
            source_customer_id: existing.source_customer_id,
            door_id: existing.door_id,
            tier_id: existing.tier_id,
            contract_id: existing.contract_id,
            source_status,
            grace_until: graceBase + settings.default_grace_hours * HOURS_TO_MS,
            access_state: 'grace',
            now: now(),
          });
        }
        const tokenIds = new Set(
          [existing.inbound_token_id, existing.mcp_token_id].filter(
            (token_id): token_id is string => token_id !== null,
          ),
        );
        for (const token_id of tokenIds) {
          deps.inboundTokenStore.revokeToken({
            token_id,
            now: now(),
          });
        }
        deps.sellerClaimStore?.revokeCustomerClaims(existing.customer_id, now());
        revokeContract(existing.contract_id, reason);
        return deps.sellerStore.upsertCustomer({
          customer_id: existing.customer_id,
          lifecycle_source: existing.lifecycle_source,
          source_customer_id: existing.source_customer_id,
          door_id: existing.door_id,
          tier_id: existing.tier_id,
          contract_id: existing.contract_id,
          source_status,
          access_state: 'closed',
          now: now(),
        });
      });
    },

    reissueCustomerToken(input) {
      rejectCallerTokenAuthority(input, 'reissueCustomerToken');
      if (Object.prototype.hasOwnProperty.call(input, 'source_status')) {
        throw new SellerCustomerAccessError(
          'reissueCustomerToken is bearer rotation only and must not change source_status',
        );
      }
      return replaceCustomerKey(findCustomer(input));
    },

    bulkAdjustTierCustomers(input) {
      const tier = requireTierById(input.tier_id, input.lifecycle_source);
      const selectedIds = input.customer_ids?.map((id) =>
        clean(id, 'customer_id'));
      if (selectedIds !== undefined && selectedIds.length === 0) {
        throw new SellerCustomerAccessError('customer_ids must not be empty');
      }
      if (
        selectedIds !== undefined
        && new Set(selectedIds).size !== selectedIds.length
      ) {
        throw new SellerCustomerAccessError('customer_ids must not contain duplicates');
      }
      const template = requireTemplate(tier.template_contract_id);

      const customers =
        selectedIds === undefined
          ? deps.sellerStore.listCustomers({
              lifecycle_source: tier.lifecycle_source,
              tier_id: tier.tier_id,
            })
          : selectedIds.map((customer_id) => {
              const customer = deps.sellerStore.getCustomer(customer_id);
              if (!customer) {
                throw new SellerCustomerAccessError(
                  `customer not found for customer_id '${customer_id}'`,
                );
              }
              if (
                customer.lifecycle_source !== tier.lifecycle_source
                || customer.tier_id !== tier.tier_id
              ) {
                throw new SellerCustomerAccessError(
                  `customer_id '${customer.customer_id}' does not belong to tier '${tier.tier_id}'`,
                );
              }
              return customer;
            });
      const openCustomers = customers.filter(
        (customer) => customer.access_state !== 'closed',
      );
      const skipped_closed_customers = customers.filter(
        (customer) => customer.access_state === 'closed',
      );

      return runAtomic(deps.transaction, () => ({
        tier,
        adjusted_customers: openCustomers.map((customer) =>
          restampCustomerFromTierTemplate(customer, tier, template),
        ),
        skipped_closed_customers,
      }));
    },

    reapplyTierToCustomers(input) {
      const tier = requireTierById(input.tier_id, 'manual');
      const ids = input.customer_ids.map((id) => clean(id, 'customer_id'));
      if (new Set(ids).size !== ids.length) {
        throw new SellerCustomerAccessError('customer_ids must not contain duplicates');
      }
      if (!input.permissions && input.period_ends === undefined) {
        throw new SellerCustomerAccessError('re-apply needs its permissions, its length, or both');
      }
      const customers = ids.map((customer_id) => {
        const customer = deps.sellerStore.getCustomer(customer_id);
        if (!customer) {
          throw new SellerCustomerAccessError(`customer not found for customer_id '${customer_id}'`);
        }
        if (customer.lifecycle_source !== 'manual' || customer.tier_id !== tier.tier_id) {
          throw new SellerCustomerAccessError(
            `customer_id '${customer_id}' does not belong to tier '${tier.tier_id}'`,
          );
        }
        requireOpenCustomer(customer, 'reapplyTierToCustomers');
        if (input.period_ends !== undefined && !input.period_ends.has(customer_id)) {
          throw new SellerCustomerAccessError(`no end date was given for customer_id '${customer_id}'`);
        }
        return customer;
      });
      const template = input.permissions ? requireTemplate(tier.template_contract_id) : null;
      return runAtomic(deps.transaction, () => ({
        tier,
        customers: customers.map((customer) => {
          const stamped = template === null
            ? customer
            : restampCustomerFromTierTemplate(customer, tier, template);
          if (input.period_ends === undefined) return stamped;
          const end = ensurePeriod(input.period_ends.get(customer.customer_id), 'current_period_end') ?? null;
          // Set EXACTLY, not through `periodForUpdate`: that never shortens, and
          // re-applying the package means its terms, whichever way they move.
          return deps.sellerStore.upsertCustomer({
            customer_id: stamped.customer_id,
            lifecycle_source: stamped.lifecycle_source,
            source_customer_id: stamped.source_customer_id,
            door_id: stamped.door_id,
            tier_id: stamped.tier_id,
            contract_id: stamped.contract_id,
            current_period_end: end,
            grace_until: graceUntil(end),
            access_state: stamped.access_state,
            period_set_by: 'package',
            now: now(),
          });
        }),
      }));
    },

    permissionsChangedByHand(customer_id) {
      const customer = deps.sellerStore.getCustomer(clean(customer_id, 'customer_id'));
      if (!customer) {
        throw new SellerCustomerAccessError(`customer not found for customer_id '${customer_id}'`);
      }
      const current = agreementFingerprint(customer.contract_id);
      const stamp = deps.sellerStore.customerStamps(customer.customer_id)?.permissions_stamp ?? null;
      if (stamp !== null) return current !== stamp;
      // From before the stamp was recorded: compared with the template as it is
      // now, so a package edited since reads as changed too, and waits for the
      // owner to pick it.
      const tier = deps.sellerStore.getTier(customer.tier_id);
      const template = tier === null ? null : agreementFingerprint(tier.template_contract_id);
      return template === null || current !== template;
    },
  };
};
