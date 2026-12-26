/** 2026-12-25 — why a call the owner said yes to was not done, or may not have been, as the owner's notice says it.
 *
 *  `raw-op-dispatch.ts` tells whoever made the call, an AI or an app, in the terms it can act on ("bearer 'mcp_…' no
 *  longer exists", "Fresh MCP authority denied the approved operation"), and the run's record keeps that. The owner read
 *  the same sentence under "What you allowed failed". Here it is said for a person, by the outcome's code; a sentence
 *  written for a person already (an app's own refusal, a goal that is over) stays as it is.
 *
 *  Pure. */
import { failedActionWhy } from './chat-failed-run-outcome.js';
import { appChangeFailure } from './app-change-error.js';

/** The denials said as a sentence for the owner already (`approval-resume-authority.ts`). */
export const GOAL_OVER = 'Recued does not work on the goal it was asked for any more.';
export const GOAL_UNREAD = 'The goal it was asked for cannot be read now.';

const UNSURE = 'Recued cannot tell whether it went through. Check Logs before you try again.';
const NOT_ALLOWED = 'It is no longer allowed, so it was not done.';
const ACCESS_ENDED = 'The access of whoever asked for it has ended, so it was not done.';
const NOT_CHECKED = 'Recued could not check that it is still allowed, so it was not done.';
const CHANGED = 'What it would run has changed since the yes, so it was not done. It has to be asked for again.';
const NOT_READ = 'Recued could not read what it had kept of it, so it was not done.';

const WORDS: ReadonlyMap<string, string> = new Map(Object.entries({
  operation_identity_drift: CHANGED,
  operation_binding_drift: CHANGED,
  operation_unavailable: 'What it needs is not here any more, so it was not done.',
  hold_unavailable: 'It needed another yes and Recued could not ask for it, so it was not done.',
  resume_authority_unavailable: NOT_CHECKED,
  resume_authority_error: NOT_CHECKED,
  resume_contract_snapshot_missing: NOT_CHECKED,
  authority_resolution_failed: NOT_CHECKED,
  tier1_registry_unavailable: NOT_CHECKED,
  seller_admission_error: NOT_CHECKED,
  bearer_missing: ACCESS_ENDED,
  bearer_inactive: ACCESS_ENDED,
  bearer_kind_invalid: ACCESS_ENDED,
  bearer_binding_changed: ACCESS_ENDED,
  bound_contract_inactive: ACCESS_ENDED,
  contract_unavailable: ACCESS_ENDED,
  bearer_grant_revoked: NOT_ALLOWED,
  contract_grant_revoked: NOT_ALLOWED,
  contract_read_scope_changed: NOT_ALLOWED,
  contract_policy_denied: NOT_ALLOWED,
  door_type_denied: NOT_ALLOWED,
  route_unavailable: NOT_ALLOWED,
  seller_access_denied: NOT_ALLOWED,
  seller_usage_policy_invalid: NOT_ALLOWED,
  tool_not_granted: NOT_ALLOWED,
  unsupported_source: NOT_ALLOWED,
  checkpoint_store_unavailable: NOT_READ,
  checkpoint_read_failed: NOT_READ,
  checkpoint_claim_failed: NOT_READ,
  raw_op_dispatch_in_doubt: UNSURE,
  tier1_call_threw: UNSURE,
}));

/** A bare code ("not_found") says nothing to a person. */
const CODE = /^[\w.:-]+$/u;

export const approvedCallWords = (
  outcome: { readonly kind: 'failed' | 'in_doubt'; readonly code: string; readonly message: string; readonly app_error?: string },
): string => {
  const answer = appChangeFailure(outcome);
  if (answer?.app_error !== undefined) return answer.app_error;
  for (const said of [GOAL_OVER, GOAL_UNREAD]) if (outcome.message.endsWith(said)) return `${said} It was not done.`;
  const words = WORDS.get(outcome.code) ?? (outcome.code.startsWith('seller_') ? NOT_ALLOWED : undefined);
  if (words !== undefined) return words;
  const own = CODE.test(outcome.message.trim()) ? undefined : failedActionWhy(outcome.message);
  return own ?? (outcome.kind === 'in_doubt' ? UNSURE : 'It failed, and no reason was given.');
};
