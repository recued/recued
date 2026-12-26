/** Content-addressed versioning for dispatch-time contract authority.
 *
 * A snapshot is assembled from more than one mutable source: contract lifecycle,
 * bearer/tool grants, per-contract grant rows, and door-specific trust policy. A
 * counter stored on `contract_definition` would therefore miss real authority
 * changes made outside that row. Instead, every producer finalizes through this
 * module and versions the exact authority fields it persists on the snapshot.
 *
 * The scheme name is domain-separated and versioned so a future canonicalization
 * change cannot silently reuse an old digest vocabulary. `resolved_at` is excluded:
 * two dispatches under identical authority are the same contract version.
 */

import { createHash } from 'node:crypto';

import type { ContractSnapshot } from '@recued/contracts';

const CONTRACT_SNAPSHOT_VERSION_SCHEME = 'authority-sha256-v1';

export type ContractSnapshotAuthority = Pick<
  ContractSnapshot,
  | 'contract_id'
  | 'allowed_tools'
  | 'approval_required'
  | 'scope_restrictions'
  | 'read_spheres'
  | 'max_risk_without_approval'
  // ⛔ THIS `Pick` IS THE DECLARATION OF WHAT COUNTS AS AUTHORITY, so a field
  // hashed below but missing here is a compile error, not a silent omission.
  // ⚠ vitest stayed green on the missing key — the runtime spread works either
  // way; only `tsc` sees it. Same shape as the recorded `npm run ci` scar.
  | 'standing_closure_operation_ids'
>;

export type ContractSnapshotResolution = Omit<
  ContractSnapshot,
  'contract_version'
>;

/** Snapshot authority arrays are sets semantically. Canonical sorting and
 * deduplication make their version independent of store iteration order. */
const canonicalStringSet = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...new Set(values)].sort();

/** Derive the opaque content version for one resolved authority state. */
export const deriveContractSnapshotVersion = (
  authority: ContractSnapshotAuthority,
): string => {
  const canonical = JSON.stringify({
    scheme: CONTRACT_SNAPSHOT_VERSION_SCHEME,
    contract_id: authority.contract_id,
    allowed_tools: canonicalStringSet(authority.allowed_tools),
    approval_required: canonicalStringSet(authority.approval_required),
    scope_restrictions: canonicalStringSet(authority.scope_restrictions),
    ...(authority.read_spheres === undefined ? {} : { read_spheres: canonicalStringSet(authority.read_spheres) }),
    max_risk_without_approval: authority.max_risk_without_approval ?? null,
    // ⛔⛔ IN THE DIGEST, NOT BESIDE IT. The standing closure IS authority — it
    // decides which ops admit without asking. Two doors whose closures differ
    // but whose versions matched would make every audit row claiming "this is
    // the exact policy that was in force" untrue for one of them.
    standing_closure_operation_ids:
      authority.standing_closure_operation_ids === undefined
        ? null
        : canonicalStringSet(authority.standing_closure_operation_ids),
  });
  const digest = createHash('sha256').update(canonical, 'utf8').digest('hex');
  return `${CONTRACT_SNAPSHOT_VERSION_SCHEME}:${digest}`;
};

/** Whether a contract, read again, still gives a run what it started with: the check before a run changes something of the
 *  owner's (`execute-handler.ts`). Every field above but one, and each list as a set, since two doors list the same tools
 *  in another order.
 *
 *  ⛔ NOT THE STANDING APPROVAL. A contract read again never carries it, on purpose: after "Ask me at each step", the run
 *  goes on under the contract read again, and with it there every step would pass unasked. It lets a write go unasked and
 *  permits nothing by itself, and a write it let through never comes to this check. */
export const contractGivesTheSame = (started: ContractSnapshotAuthority, now: ContractSnapshotAuthority): boolean => {
  const permits = ({ standing_closure_operation_ids: _standing, ...rest }: ContractSnapshotAuthority): string =>
    deriveContractSnapshotVersion(rest);
  return permits(started) === permits(now);
};

/** Freeze a resolved snapshot and bind its `contract_version` to the exact
 * authority fields stored beside it. Every production snapshot producer uses
 * this boundary; callers cannot supply a version independently. */
export const buildVersionedContractSnapshot = (
  input: ContractSnapshotResolution,
): ContractSnapshot => {
  const authority: ContractSnapshotAuthority = {
    contract_id: input.contract_id,
    allowed_tools: Object.freeze([...new Set(input.allowed_tools)]),
    approval_required: Object.freeze([...new Set(input.approval_required)]),
    scope_restrictions: Object.freeze([...new Set(input.scope_restrictions)]),
    ...(input.read_spheres === undefined ? {} : { read_spheres: Object.freeze([...new Set(input.read_spheres)]) }),
    ...(input.max_risk_without_approval !== undefined
      ? { max_risk_without_approval: input.max_risk_without_approval }
      : {}),
    ...(input.standing_closure_operation_ids === undefined
      ? {}
      : {
          standing_closure_operation_ids:
            Object.freeze([...new Set(input.standing_closure_operation_ids)]),
        }),
  };

  return Object.freeze({
    contract_id: authority.contract_id,
    contract_version: deriveContractSnapshotVersion(authority),
    allowed_tools: authority.allowed_tools,
    approval_required: authority.approval_required,
    scope_restrictions: authority.scope_restrictions,
    ...(authority.read_spheres === undefined ? {} : { read_spheres: authority.read_spheres }),
    resolved_at: input.resolved_at,
    ...(authority.max_risk_without_approval !== undefined
      ? { max_risk_without_approval: authority.max_risk_without_approval }
      : {}),
    ...(authority.standing_closure_operation_ids === undefined
      ? {}
      : { standing_closure_operation_ids: authority.standing_closure_operation_ids }),
  });
};
