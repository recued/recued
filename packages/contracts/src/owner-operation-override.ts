/** D-211 — the owner's global operation-default replacements.
 *
 * Pack authors declare `{ risk_tier, approval? }` on each operation. The owner
 * may replace either value for that operation globally; the resulting pair is
 * then fed into the existing admission pipeline (contract access, trust
 * ceilings, actor-scoped tightening overrides, grants, and approvals). These
 * rows therefore have no actor or contract-id segment: approval is an owner
 * ruling about the operation, not a property of one contract.
 */

import type { ContractRowLike, ScanFn } from './contract-dispatch.js';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { sha256Hex } from '@recued/crypto/hash';
import {
  isCatalogForm,
  isOperationApproval,
  type OperationApproval,
  type OperationRiskTier,
  type OperationSpec,
  type OwnerOverridePolicy,
} from './ingredient-catalog.js';
import { isRiskTier, type IngredientManifest } from './ingredient.js';
import { isActionRank, type ActionRank } from './ai-automation-grid.js';
import {
  OP_LIFT_BASES, OP_LIFT_LEVELS, isOpLiftBasis, isOpLiftLevel, opLiftChecksOf, opLiftUnavailable,
  type OpLiftBasis, type OpLiftLevel,
} from './op-lift.js';
import type { OpTermDeclaration, SettlesRecord } from './op-terms.js';
import type { PayoutLedgerTerm } from './payout-ledger.js';

/** Actorless/global row key: `(ingredient_id, operation_id)`. */
export const OWNER_OPERATION_SCOPE = 'owner_operation';

/** Canonical identity of the complete authored operation reviewed by an owner.
 * Shared by row stamps, pack-update review, and durable ask actions so none of
 * those seams can silently apply a decision to a newer operation body. */
export const operationSpecHash = (operation: OperationSpec): string =>
  sha256Hex(canonicalJSONStringify(operation));

/** Closed wire check for a canonical SHA-256 operation stamp. */
export const isOperationSpecHash = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** Wire policy for one global owner replacement. The confirm flag acknowledges
 * a downward risk reclassification and is never persisted. */
export interface OwnerOperationPolicyInput {
  risk?: OperationRiskTier;
  approval?: OperationApproval;
  /** D-410 slice 1b — the owner's action rank for the op, 1 to 5, read only by an AI automation's grid (§3.4, 9). */
  rank?: ActionRank;
  /** D-410 slice 9 — the owner's lift for an op that asks every time (§3.4, 9): the first lift opens what is known, the
   *  second what is new too, when the evidence vouches for it (`op-lift.ts`). */
  lift?: OpLiftLevel;
  /** D-410 slice 9 — what the lift is chosen on: evidence (the op's checks proven) or the owner's word. */
  lift_on?: OpLiftBasis;
  /** D-410 ruling 19 — Recued's AI advises on each ask of the op: a few points and a lean, on the ask's card. Only
   *  `true` is kept; off is its absence. */
  ask_advice?: boolean;
  confirm_risk_downgrade?: boolean;
  /** D-410 slice 1b — the owner was told what a rank below Recued's proposal unlocks, and chose it (§3.4, 9). */
  confirm_rank_below_proposal?: boolean;
  /** D-410 slice 9 — the owner was told what the lift opens, past the strongest warning, and chose it (§3.4, 9). */
  confirm_lift?: boolean;
}

/** The policy a row holds: what the owner chose, without the acknowledgements that let them choose it. */
export type OwnerOperationStoredPolicy = Omit<OwnerOperationPolicyInput,
  'confirm_risk_downgrade' | 'confirm_rank_below_proposal' | 'confirm_lift'>;

/** Stored owner ruling projected for RPC and pack-detail UI. */
export interface OwnerOperationView {
  ingredient_id: string;
  operation_id: string;
  policy: OwnerOperationStoredPolicy;
  risk?: OperationRiskTier;
  approval?: OperationApproval;
  rank?: ActionRank;
  /** D-410 slice 9 — for a rank below Recued's proposal, what it unlocks, as the owner was told when they chose it. */
  rank_words?: string;
  /** D-410 slice 9 — the lift, what it was chosen on, and the words the owner confirmed (§8: the log keeps them). */
  lift?: OpLiftLevel;
  lift_on?: OpLiftBasis;
  lift_words?: string;
  /** D-410 ruling 19 — Recued's AI advises on each ask of the op: true when on, absent when off. */
  ask_advice?: boolean;
  /** Hash of the author operation spec at the time of the ruling. */
  op_hash?: string;
  /** True when the currently loaded operation no longer matches `op_hash`. */
  stale?: boolean;
  written_at: number;
}

/** One global owner ruling whose stamped operation no longer matches an
 * incoming pack update. The install review shows only these rows: unchanged
 * rulings stay quiet, while a removed operation has no incoming defaults. */
export interface OwnerOperationUpdateReviewItem {
  ingredient_id: string;
  operation_id: string;
  change: 'changed' | 'removed';
  owner_policy: OwnerOperationStoredPolicy;
  /** Incoming pack defaults, present only while the operation still exists. */
  incoming?: {
    risk: OperationRiskTier;
    approval?: OperationApproval;
  };
}

/** One operation that differs between the installed pack and its update —
 *  EVERY operation, customized or not (`OwnerOperationUpdateReviewItem` covers
 *  only the ones the owner set a rule for).
 *
 *  ⛔ THERE IS NO RENAME. An operation id carries no durable identity across
 *  pack versions, so nothing can tie `abc` to `bcd`: that is `abc` REMOVED —
 *  the owner's rule for it goes dark, kept but doing nothing, in case the
 *  operation ever comes back — and `bcd` ADDED on the pack's defaults. */
export interface PackOperationUpdateDiffItem {
  ingredient_id: string;
  operation_id: string;
  change: 'added' | 'removed' | 'changed';
  /** The installed definition's risk and approval — absent for `added`. */
  installed?: { risk: OperationRiskTier; approval?: OperationApproval };
  /** The incoming definition's risk and approval — absent for `removed`. */
  incoming?: { risk: OperationRiskTier; approval?: OperationApproval };
  /** The owner's own rule for this operation, when they set one. */
  owner_policy?: OwnerOperationStoredPolicy;
}

/** What a pack update does to the pack's operations. `changed` is any change
 *  to the operation's definition (`operationSpecHash`) — the same test that
 *  marks an owner's rule stale — so risk and approval are carried on both
 *  sides to say what, if anything, moved there. */
export interface PackOperationUpdateDiff {
  items: PackOperationUpdateDiffItem[];
  /** Operations present in both versions with an identical definition. */
  unchanged: number;
}

/** One operation projected for the pack-detail owner-default editor. Unlike
 * the legacy catalog inventory, this includes the slug-keyed operation of a
 * simple-form ingredient too. */
export interface OwnerOperationSpecView {
  operation_id: string;
  operation_key: string;
  risk_tier: OperationRiskTier;
  /** Explicit pack operation approval. Absent keeps the resolver's existing
   * provider/risk fallback. */
  approval?: OperationApproval;
  /** D-410 slice 9 — Recued's proposal for the op's rank, and why, which the owner's own rank is compared with
   *  (`proposedRankForOperation`). Absent from a server older than the rank's control. */
  rank_proposal?: OwnerOperationRankProposalView;
  /** D-410 slice 9, part 3 — for an op that asks every time, the lifts it can take, or why it takes none
   *  (`ownerOperationLiftView`). Absent: it does not ask every time. */
  lift?: OwnerOperationLiftView;
  /** D-410 ruling 16, part 4 — for an op that declares a term and writes, which takes checks of the owner's own
   *  (§3.8): Recued's own checks it makes on every call (`recuedRecordChecksOfTerms`), each of which the owner may turn
   *  off or put a check of their own in place of; empty when it makes none, where the owner's checks only refuse more.
   *  Absent: it takes none, a read (which moves nothing) or an op with no term (not yet: a check on one is refused). */
  recued_checks?: readonly import('./op-term-checks.js').RecuedRecordCheck[];
  /** D-410 slice 9, piece 3 — how many of its actions ran on the owner's word since `since` (the last 30 days), and
   *  when the last did: a lift the owner chose on their word opened each, with no proof behind it (§3.4, 9; §8; §17:
   *  "prove it, or keep it"). Absent: none did. */
  owner_word?: { count: number; last_at: number; since: number };
}

/** D-410 slice 9 — Recued's proposed rank for an op (§3.1, §3.4 9): 1 look or draft to 5 pay or delete, and why. */
export interface OwnerOperationRankProposalView {
  rank: ActionRank;
  because: string;
}

/** D-410 slice 9, part 3 — one lift an op can take: its level, on what. */
export interface OwnerOperationLiftChoice {
  level: OpLiftLevel;
  on: OpLiftBasis;
}

/** D-410 slice 9, part 3 — what the pack's page offers for an op that asks every time: the lifts it can take, with
 *  what its payouts settle and whether it reads that record (so its checks can be tested), or why it takes none. */
export type OwnerOperationLiftView =
  | {
      term: PayoutLedgerTerm;
      record: SettlesRecord;
      reads_record: boolean;
      choices: OwnerOperationLiftChoice[];
    }
  | { unavailable: string };

/** D-410 slice 9, part 3 — an op's lift view from its terms as the gate reads them (`operationTermsOf`), or undefined
 *  for an op that does not ask every time. */
export const ownerOperationLiftView = (
  terms: readonly OpTermDeclaration[] | undefined,
): OwnerOperationLiftView | undefined => {
  const found = opLiftChecksOf(terms);
  if ('unavailable' in found) {
    return found.unavailable.cause === 'nothing_asks' ? undefined : { unavailable: found.unavailable.words };
  }
  const choices = OP_LIFT_LEVELS.flatMap((level) => OP_LIFT_BASES
    .filter((on) => opLiftUnavailable(terms, level, on) === undefined)
    .map((on): OwnerOperationLiftChoice => ({ level, on })));
  if (choices.length === 0) {
    const why = opLiftUnavailable(terms, 'known', 'owner_word');
    return { unavailable: why?.words ?? 'It cannot be lifted.' };
  }
  return { term: found.checks.term, record: found.checks.record, reads_record: found.checks.readsRecord, choices };
};

/** One loaded ingredient and every operation whose pack defaults the owner can
 * replace. */
export interface OwnerOperationIngredientView {
  ingredient_id: string;
  name: string;
  operations: OwnerOperationSpecView[];
  /** The AUTHORED slug of the pack that installed this ingredient, when the
   *  server could resolve one from its inventory.
   *
   *  ⛔ Without this the Permissions tab had to GUESS pack membership from the
   *  manifest's composition slugs, and a Records pack registers its catalog under
   *  a content-addressed `records-<hash>` id that matches no name any author
   *  wrote — so the guess missed and the tab rendered empty. Ownership is a fact
   *  the inventory already holds; it should never have been inferred client-side. */
  pack_slug?: string;
}

/** Project every loaded manifest into the D-211 operation inventory.
 * Catalog-form ingredients expose each declared operation; simple-form
 * ingredients expose their one exact slug-keyed operation. */
export const ownerOperationIngredientViews = (
  manifests: readonly IngredientManifest[],
): OwnerOperationIngredientView[] =>
  manifests
    .map((manifest): OwnerOperationIngredientView => {
      if (!isCatalogForm(manifest)) {
        return {
          ingredient_id: manifest.slug,
          name: manifest.name,
          operations: [{
            operation_id: manifest.slug,
            operation_key: manifest.slug,
            risk_tier: manifest.risk_tier,
          }],
        };
      }
      return {
        ingredient_id: manifest.slug,
        name: manifest.name,
        operations: Object.entries(manifest.operations ?? {})
          .map(([operation_key, operation]) => ({
            operation_id: operation.operation_id,
            operation_key,
            risk_tier: operation.risk_tier,
            ...(operation.approval !== undefined
              ? { approval: operation.approval }
              : {}),
          }))
          .sort((a, b) => a.operation_id.localeCompare(b.operation_id)),
      };
    })
    .sort((a, b) => a.ingredient_id.localeCompare(b.ingredient_id));

const NEVER_FROM_WIRE_FIELDS: ReadonlySet<string> = new Set([
  'confirm_risk_downgrade',
  'confirm_rank_below_proposal',
  'confirm_lift',
  'op_hash',
  // D-410 slice 9 — stamped by the server: the declaration a lift was chosen for, and what the owner was told.
  'lift_terms_hash',
  'lift_words',
  // D-410 slice 9 — and what they were told when they chose a rank below Recued's proposal.
  'rank_words',
]);

/** Strip acknowledgements/server stamps and nullish values while preserving
 * unknown keys so schema validation rejects wire typos loudly. */
export const ownerOperationRowValue = (
  input: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const value: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(input)) {
    if (NEVER_FROM_WIRE_FIELDS.has(key)) continue;
    if (field !== undefined && field !== null) value[key] = field;
  }
  return value;
};

export const isEmptyOwnerOperationPolicy = (
  input: Readonly<Record<string, unknown>>,
): boolean => Object.keys(ownerOperationRowValue(input)).length === 0;

/** D-410 ruling 19 — whether the owner switched the AI's advice on for this op's asks. */
export const ownerOperationAsksAdvice = (args: {
  scan?: ScanFn;
  ingredient_id: string;
  operation_id: string;
}): boolean => {
  if (args.scan === undefined) return false;
  const row = args.scan(OWNER_OPERATION_SCOPE, [args.ingredient_id, args.operation_id])
    .find((candidate: ContractRowLike) => candidate.segments.length === 2);
  return row?.value.ask_advice === true;
};

/** Read the global owner replacement for an exact operation. Invalid
 * hand-stored vocabulary is ignored so malformed local state cannot weaken an
 * admission decision. */
export const readOwnerOperationOverride = (args: {
  scan?: ScanFn;
  ingredient_id: string;
  operation_id: string;
}): OwnerOverridePolicy | undefined => {
  if (args.scan === undefined) return undefined;
  const row = args.scan(
    OWNER_OPERATION_SCOPE,
    [args.ingredient_id, args.operation_id],
  ).find((candidate: ContractRowLike) => candidate.segments.length === 2);
  if (row === undefined) return undefined;
  const risk = isRiskTier(row.value.risk) ? row.value.risk : undefined;
  const approval = isOperationApproval(row.value.approval)
    ? row.value.approval
    : undefined;
  // D-410 slice 1b — a rank only the grid reads; a malformed one is dropped, never read as a rank.
  const rank = isActionRank(row.value.rank) ? row.value.rank : undefined;
  // D-410 slice 9 — a lift only with all of its parts: one missing or malformed lifts nothing.
  const lift = isOpLiftLevel(row.value.lift) && isOpLiftBasis(row.value.lift_on)
    && typeof row.value.lift_terms_hash === 'string' && row.value.lift_terms_hash.length > 0
    ? { level: row.value.lift, on: row.value.lift_on, terms_hash: row.value.lift_terms_hash } : undefined;
  if (risk === undefined && approval === undefined && rank === undefined && lift === undefined) return undefined;
  return {
    ...(risk !== undefined ? { risk } : {}),
    ...(approval !== undefined ? { approval } : {}),
    ...(rank !== undefined ? { rank } : {}),
    ...(lift !== undefined ? { lift } : {}),
  };
};
