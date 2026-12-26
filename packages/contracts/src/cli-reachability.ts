/** D-182 §7.2 — per-contract cli-tool reachability: the substrate the "Local
 *  tools" grid + the install grant dialog write, and the catalog gateway's `cli`
 *  authorization stage ENFORCES (increment 3).
 *
 *  A `cli` op (whisper / ffmpeg / magick / docling) is connection-LESS, and §8
 *  forbids exposing it as a RAW door tool. But a recipe TRIGGERED by a contract
 *  may internally run the binary — and the owner controls that per-contract:
 *  "this contract may trigger recipes, but none of its recipes may shell out to a
 *  local binary." That control is one INDEPENDENT per-(principal × cli-ingredient
 *  × risk_tier) grant, NOT a baseline+overlay — every contract-aware merge scope
 *  (`override` / `policy_matrix`) is tightening-only and cannot carry a
 *  per-contract LOOSEN, so reachability is a plain allowlist: a present row with
 *  `allowed: true` admits, an ABSENT row DENIES (fail-closed). No baseline ⇒ no
 *  overlay ⇒ no tightening-only conflict (resolves D-182 Codex F1).
 *
 *  This module is the shared (engine + backend) vocabulary: the row shape, the
 *  owner principal, and the execution-source → principal mapping. The store +
 *  resolver live server-side (`backend/server/src/storage/cli-reachability-store.ts`).
 *
 *  Spec: D-182 §7.2; decisions-log D-182 amendment (F1 RESOLVED). */

import { aiAutomationRunDecisionOf } from './ai-automation-order.js';
import { automationOfReactiveRun, type ExecutionSource } from './commits.js';

/** The owner's principal key (the "Self (you)" row of the §7.2 grid). The owner
 *  is D-177 `user_self`; their cli reachability bit lives under this principal,
 *  one row among the door/agent contracts. NB: this equals the `user_self` actor
 *  string by construction — the owner is the only `user_self` principal. */
export const CLI_REACHABILITY_OWNER_PRINCIPAL = 'user_self' as const;

/** One persisted per-(principal, cli-ingredient, risk_tier) reachability grant —
 *  the `cli_reachability_state` value_shape. `allowed: true` (a present row) ⇒
 *  reachable; absent ⇒ denied. `set_at` is epoch-ms (the contract store's
 *  `datetime` convention) — when the owner set the bit, for the grid + audit. */
export interface CliReachabilityState {
  allowed: boolean;
  set_at?: number;
}

/** The execution-source facets the principal mapping reads. The catalog gateway
 *  passes the full resolved ExecutionSource when one exists; the optional fields
 *  retain compatibility with legacy/source-less dispatches that can supply only
 *  actor + contract identity. */
export interface CliReachabilityExecutionSource {
  /** The execution channel. A server-derived `schedule`, and a `reactive` run an
   *  event trigger or a timer started, are the unattended sources that inherit
   *  the owner's already-authored cli reachability row. */
  channel?: string;
  /** Schedule cadence. Required with the other schedule-variant fields so a
   *  partial `{ channel, actor }` object cannot inherit owner reachability. */
  cron?: string;
  /** The D-153/D-177 actor (`user_self` / `contracted_user` / `anonymous` /
   *  `system`). */
  actor: string;
  /** The contract the call runs under, when there is one (a door/agent). Absent
   *  for the owner's own (`user_self`) path. */
  contract_id?: string;
  /** The server-derived origin recipe carried by schedule/reactive sources.
   *  Required alongside `schedule × system` before owner reachability applies;
   *  a partial source cannot promote a bare system actor. */
  source_recipe?: string;
  /** What a reactive run's host names it was started by: an event trigger, or a
   *  dish's timer on its own tick (`automationOfReactiveRun`). A run of neither
   *  is no automation's, and stays without a principal. */
  trigger_id?: string;
  dish_id?: string;
  event_kind?: string;
  /** D-410 — an AI automation's source context; only a run its automation decided at its case reads as the owner's
   *  (`aiAutomationRunDecisionOf`). */
  ai_automation?: unknown;
}

/** Map an execution source to its reachability PRINCIPAL (the §7.2 grid row key).
 *  Order matters (Codex F-V2): a **contract in force wins first** — any execution
 *  carrying a `contract_id` resolves to THAT contract's row, even when the actor
 *  is the owner. `execution_source.contract_id` is independent of the actor
 *  (`executionSourceContractId` — `commits.ts`), so a **self-restricted owner**
 *  (`actor: 'user_self'` running under a contract they minted to limit themselves)
 *  carries both; resolving owner-first would BYPASS that self-restriction and
 *  authorize against the full owner row. So:
 *
 *    1. a `contract_id` present → that contract's principal (honor the contract);
 *    2. else the actor is the UNRESTRICTED owner (`user_self`, no contract) →
 *       the owner principal;
 *    3. else a run one of the owner's own automations started → the owner
 *       principal: a complete, server-derived `schedule × system` source, or the
 *       `reactive × system` run of an event trigger or a timer, which its host
 *       names on it (D-417 Q7; the owner, 2026-12-22: "yes"; before, every
 *       shipped recipe that runs a program on a timer or as something arrives was
 *       refused). The owner switched each on, and D-215 deliberately keeps owner
 *       automation contract-free; the run inherits only the owner's pre-authored
 *       cli ACCESS row, while the independent risk/approval gate still decides
 *       whether the op holds;
 *    4. else a run an AI automation decided at its case (D-410 slice 11: a
 *       decision on its source, which only the host sets) → the owner principal,
 *       inherited as a schedule inherits it; the case's decision still decides
 *       whether the op holds;
 *    5. else (any other actor with no contract — `contracted_user` / `anonymous`
 *       / housekeeping `system`, or a reactive one no automation started: a fire
 *       of the server's own, a replay, an AI automation's turn) → `null`, and the
 *       resolver DENIES (fail-closed).
 *
 *  A `contracted_user` can never reach branch 2 — the engine sets `actor` from the
 *  execution source, an agent can't forge `user_self`, and a contracted run always
 *  carries its `contract_id` (branch 1). */
export const cliPrincipalFromExecutionSource = (
  src: CliReachabilityExecutionSource,
): string | null => {
  if (typeof src.contract_id === 'string' && src.contract_id.length > 0) return src.contract_id;
  if (src.actor === CLI_REACHABILITY_OWNER_PRINCIPAL) return CLI_REACHABILITY_OWNER_PRINCIPAL;
  if (
    src.actor === 'system'
    && typeof src.source_recipe === 'string'
    && src.source_recipe.length > 0
    && (src.channel === 'schedule'
      ? typeof src.cron === 'string' && src.cron.length > 0
      : automationOfReactiveRun(src as ExecutionSource) !== undefined)
  ) {
    return CLI_REACHABILITY_OWNER_PRINCIPAL;
  }
  // D-410 slice 11 — a run an AI automation decided at its case: D-200's own recipe on the owner's yes or the grid's,
  // which no model steers (`situations/access.ts`). As a schedule does, it inherits only the owner's own row for the
  // program; whether the call holds is still the case's decision (`aiAutomationRunDecisionCovers`). A turn, which
  // carries no decision, stays at `null`. Without it D-200's PDF was refused, so no paid document was ever made
  // (found by slice 11, driven live).
  if (aiAutomationRunDecisionOf(src as ExecutionSource) !== undefined) return CLI_REACHABILITY_OWNER_PRINCIPAL;
  return null;
};
