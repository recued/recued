/** D-157 N.8 — the stale-checkpoint retention sweep (the optional,
 *  generous, days-scale staleness guard + checkpoint garbage collection).
 *
 *  A preflight gate checkpoints the run and ends the execution; the
 *  checkpoint is consumed when the user answers (D-157 § A.2). When no
 *  answer ever arrives, the row sits forever — and since the
 *  pii-ledger-in-checkpoint slice (`Checkpoint.pii_ledgers`) it can
 *  carry config/context-sourced values the run-record ensemble holds
 *  nowhere else. This sweep is the missing pruner, in two halves:
 *
 *  1. **The staleness guard** (the N.8 SHOULD; D-158 `stale_after` /
 *     O-5). An `awaiting_approval` run whose checkpoint is older than
 *     `preflight.stale_after_days` is expired: the still-open ask is
 *     cancelled (close-broadcast clears the prompt on every channel),
 *     the run anchor is retired `'failed'` with a
 *     `RECIPE_APPROVAL_TIMEOUT` error ("Re-run the recipe to try
 *     again"), and the original checkpoint is deleted. Eligible owner
 *     holds stage a separate, time-limited continuation. This is product policy
 *     against an approval clicked months later firing into a changed
 *     world — NOT a technical timeout (D-157 TR-7 / D-158 I-5): the
 *     window is measured in days and configurable; `0` disables the
 *     guard entirely.
 *
 *  2. **Garbage collection** (the boot sweep's `orphaned` / `terminal`
 *     counters, previously "left for a follow-up retention slice").
 *     A checkpoint whose anchor is missing (orphaned), terminal (the
 *     run already completed), or superseded (the awaiting anchor points
 *     at a NEWER checkpoint) is unconsumable by construction — the
 *     resumer's at-entry guard skips all three classes — so the row is
 *     crash residue. These are deleted after a fixed 24 h grace
 *     (`GARBAGE_GRACE_MS`, generous against any in-flight write race),
 *     independent of the staleness guard's setting: deleting a dead
 *     run's leftover row is substrate hygiene, not approval policy.
 *
 *  **Never drops a real decision.** An ask the user already ANSWERED is
 *  never expired, no matter how old — the answer's dispatch (with its
 *  boot-retry loop) owns that checkpoint; the sweep defers (D-158 TR-4:
 *  the forbidden failure is silently dropping a decision the user made).
 *  The race against an answer arriving mid-sweep is closed by the
 *  block's answer/cancel serializer: the sweep proceeds only when its
 *  `cancelAsk` WINS (`'cancelled'`) or no live answer path exists (ask
 *  `handled` / missing / never raised); a lost race defers to the next
 *  tick.
 *
 *  An answer that arrives AFTER expiry hits the preflight handler's
 *  designed degrade: missing checkpoint → silent skip ("the run was
 *  reaped by a staleness guard" — preflight-reconciliation.ts).
 *
 *  Idempotent; concurrent calls coalesce into one in-flight pass
 *  (mirrors `createAuditRetention`).
 *
 *  Spec: D-157 § N.8 SHOULD/MAY + D-158
 *  staleness guard (P3 / O-5). */

import {
  AI_AUTOMATION_NOTIFY_FIRST_LONGEST_WAIT_MS, isGatedActionTerminal, isHeldRunAnchorStatus, OWNER_CHECK_PERSON_HOURS_MAX,
} from '@recued/contracts';
import type { Checkpoint, RecipeError } from '@recued/contracts';
import {
  buildAuditEntry,
  type AuditEntry,
  type AuditLogStore,
  type CheckpointStore,
  type CommitStore,
} from '@recued/storage';
import { preflightAskHoldsCheckpoint } from '@recued/gateway';
import { browserTrials } from './bridges/browser-trials.js';
import type { GatedActionRecord, GatedActionStore } from './gated-action-store.js';
import type { McpActionStore } from './mcp-action-store.js';
import type { OwnerCheckPersonAskStore } from './storage/owner-check-person-store.js';
import { runAsklessCheckpointDecision } from './checkpoint-decisions.js';
import { carriedFromPausedRun } from './execution/paused-run-carry.js';
import { stageApprovalRecovery } from './approval-recovery.js';

/** Fixed grace for the garbage-collection half — generous against any
 *  crash-window or in-flight pause write (checkpoint → raise → anchor
 *  append all happen within one request). NOT the staleness guard's
 *  knob: garbage rows are unconsumable regardless of approval policy. */
export const GARBAGE_GRACE_MS = 24 * 3_600_000;

/** D-410 ruling 22 — a colleague's hold older than the longest a check may wait, and a day: its ask was lost, unless the
 *  colleague wrote back, whose ask waits with no time limit (`CheckpointRetentionDeps.colleagueAsks`). */
export const COLLEAGUE_HOLD_OUTLIVED_MS = OWNER_CHECK_PERSON_HOURS_MAX * 3_600_000 + GARBAGE_GRACE_MS;

/** D-410 slice 10 — a hold for its time (Notify first) older than the longest an item waits, and a day: its item was
 *  lost. */
export const NOTIFY_FIRST_HOLD_OUTLIVED_MS = AI_AUTOMATION_NOTIFY_FIRST_LONGEST_WAIT_MS + GARBAGE_GRACE_MS;

export interface CheckpointRetentionConfig {
  /** Days an `awaiting_approval` checkpoint may sit unanswered before
   *  the staleness guard expires it. `null` disables the guard (the
   *  wire format carries `0` as the off sentinel; the composer
   *  collapses `0 → null` here — mirrors `audit.retention_days`).
   *  Garbage collection runs either way.
   *
   *  ⛔ `awaiting_approval` ONLY, AND THAT ASYMMETRY IS THE DESIGN — a peer
   *  hold never expires by age. Ruled 2026-08-14 after an audit raised the
   *  asymmetry as a defect (AUD-1). It is not one: an approval hold waits on
   *  the OWNER, whose silence this server is entitled to interpret, while a
   *  peer hold waits on ANOTHER PRINCIPAL, whose answer is theirs to give when
   *  they are ready. Timing it out would be this server deciding another
   *  owner's question went unanswered. Do not "fix" the scope to
   *  `isHeldRunAnchorStatus` for symmetry — the GC half already uses that
   *  predicate precisely so peer holds are never collected as crash residue,
   *  and the two halves differ on purpose. */
  staleAfterDays: number | null;
}

/** The narrow ask-state reads the sweep needs from the notification
 *  block. Structural subset of `NotificationBlock` — the composer
 *  passes the block's own methods through. Optional as a pair: absent
 *  (db-less harness) the block was never constructed, so no inbound
 *  answer path exists and expiry proceeds without prompt bookkeeping. */
export interface CheckpointRetentionAskHooks {
  /** One durable ask row's lifecycle state + handler payload, or `null`
   *  when unknown. The payload read backs the batch-hold detection
   *  (codex BLOCKER 1 fold below). */
  getAsk(ask_id: string): Promise<{
    status: 'open' | 'answered' | 'handled';
    handler_payload: Record<string, unknown>;
  } | null>;
  /** Race-safe terminal close of a still-`open` ask + close-broadcast
   *  across its delivered channels. `'not_open'` ⇒ an answer won. */
  cancelAsk(ask_id: string): Promise<'cancelled' | 'not_open'>;
  /** Raw-op holds have no run anchor/ask pointer. Enumerating by the exact
   * checkpoint payload distinguishes a live/answered ask from true residue. */
  listUnresolvedAsks?(): Promise<Array<{
    ask_id: string;
    status: 'open' | 'answered' | 'handled';
    handler_kind: string;
    handler_payload: Record<string, unknown>;
  }>>;
}

export interface CheckpointRetentionDeps {
  checkpointStore: CheckpointStore;
  auditLog: AuditLogStore;
  commitStore?: Pick<CommitStore, 'listByRun'> | undefined;
  /** Raw-op checkpoints intentionally have no run anchor. Their operation
   * receipt is therefore the liveness/terminal authority for retention. */
  gatedActionStore?: Pick<
    GatedActionStore,
    'createHeld' | 'get' | 'getByCheckpoint' | 'getBySubject' | 'linkApproval' | 'finish'
  >;
  /** Ask-state hooks off the notification block. Absent ⇒ no block this
   *  process ⇒ no answer can arrive ⇒ expiry skips prompt bookkeeping. */
  askHooks?: CheckpointRetentionAskHooks;
  now?: () => number;
  /** Live config view — read on every pass so a runtime reconfigure
   *  takes effect without restart. */
  config: () => CheckpointRetentionConfig;
  /** Optional observer after a stale awaiting-approval run is durably retired.
   * Used by additive learners that had deferred closure while the run was held. */
  onExpired?: (terminalEntry: AuditEntry, checkpoint: Checkpoint) => Promise<void> | void;
  /** 2026-12-25 — the asks a colleague's holds wait on: one still open is no lost ask, however old its hold. Absent: a
   *  hold is told by its age alone. */
  colleagueAsks?: Pick<OwnerCheckPersonAskStore, 'waitingFor'>;
  /** D-329 — the AI app's view of a raw-op hold (`recued_actionStatus`). An expiry settles it
   *  `cancelled`: without this it stayed `awaiting_approval` until a status read found no
   *  checkpoint and reported `in_doubt`, "the side effect may have occurred", for a call that
   *  never ran. Absent ⇒ that read is all an app gets. */
  mcpActionStore?: Pick<McpActionStore, 'finish'>;
  /** D-329 — told after a raw-op hold expired, its receipt settled and its checkpoint gone:
   *  the chat settles a held write's card and tells its conversation. Advisory. */
  onRawOpExpired?: (checkpoint: Checkpoint) => Promise<void> | void;
}

export interface CheckpointRetentionResult {
  /** Checkpoint rows the pass walked. */
  inspected: number;
  /** Awaiting runs the staleness guard expired (ask cancelled, anchor
   *  retired `'failed'`/`RECIPE_APPROVAL_TIMEOUT`, checkpoint deleted). */
  expired: number;
  recoverable_run_ids?: string[];
  /** Orphaned / terminal / superseded rows deleted past the grace. */
  garbage_collected: number;
  /** Rows left for the answer path: the ask is `answered` (a real
   *  decision mid-dispatch — never dropped) or an answer won the
   *  cancel race this instant. Re-examined next tick. */
  deferred: number;
  /** Per-row failures (I/O threw). Retried next tick. */
  failed: number;
  duration_ms: number;
}

export interface CheckpointRetention {
  run(): Promise<CheckpointRetentionResult>;
  /** Cron-ready wrapper — never throws; logs the failure as a
   *  `checkpoint_retention_prune` activity and returns `null`. */
  runSafe(): Promise<CheckpointRetentionResult | null>;
}

export const createCheckpointRetention = (
  deps: CheckpointRetentionDeps,
): CheckpointRetention => {
  let inflight: Promise<CheckpointRetentionResult> | null = null;
  const nowOf = deps.now ?? Date.now;

  /** The expiry audit row — mirrors the deny path's shape
   *  (`preflight-resumer.ts denyRun`): the same `run_id` keys the row,
   *  so INSERT OR REPLACE retires the `'awaiting_approval'` anchor to
   *  `'failed'` in one write. `recipe_hash` stays the anchor's
   *  historical hash (nothing was re-attempted now); duration spans
   *  original start → expiry, so `buildAuditEntry` reproduces the
   *  original `started_at` exactly. The terminal row drops the
   *  `checkpoint_id` / `ask_id` pairing fields, exactly like a deny. */
  const buildExpiryEntry = (
    anchor: AuditEntry,
    checkpoint: Checkpoint,
    staleAfterDays: number,
    nowMs: number,
    recovery?: Record<string, unknown>,
  ): AuditEntry => {
    const staleError: RecipeError = {
      error_id: `preflight-stale-${nowMs.toString(36)}-${checkpoint.run_id}`,
      code: 'RECIPE_APPROVAL_TIMEOUT',
      message:
        `Preflight approval at step '${checkpoint.gated_step_id}' was not `
          + `answered within ${staleAfterDays} day${staleAfterDays === 1 ? '' : 's'} `
          + (recovery ? '— the approval expired before the held action started.'
            : '— the staleness guard expired the paused run. Re-run the recipe to try again.'),
      severity: 'error',
      source: {
        // D-182 §8 — this builder runs ONLY for a recipe checkpoint (a raw-op
        // checkpoint has no `awaiting_approval` anchor → it falls into the
        // garbage-GC branch above, never here). Read the recipe id off the
        // anchor (always present on a recipe-run `AuditEntry`); the gated step
        // id is checkpoint-only, coalesced for the recipe-less type.
        recipe_id: anchor.recipe_id,
        step_id: checkpoint.gated_step_id ?? '',
        ingredient_slug: null,
      },
      details: {
        checkpoint_id: checkpoint.checkpoint_id,
        ...(anchor.ask_id !== undefined ? { ask_id: anchor.ask_id } : {}),
        stale_after_days: staleAfterDays,
        ...recovery,
      },
      timestamp: new Date(nowMs).toISOString(),
      retryable: false,
    };
    return buildAuditEntry({
      recipe_id: anchor.recipe_id,
      recipe_hash: anchor.recipe_hash,
      commit_status: 'failed',
      duration_ms: Math.max(0, nowMs - anchor.started_at),
      errors: [staleError],
      config_snapshot: { ...anchor.config_snapshot },
      trigger_url: anchor.trigger_url ?? null,
      trigger_source: anchor.trigger_source ?? null,
      instance_id: anchor.instance_id ?? null,
      run_id: checkpoint.run_id,
      now: nowMs,
      // This record replaces the paused one: keep what links the run and what
      // it did before it paused.
      ...carriedFromPausedRun(anchor),
    });
  };

  /** Exact crash marker for an expiry whose terminal audit write committed but
   * whose receipt settlement/checkpoint delete did not. A generic terminal run
   * must never be projected into this operation receipt. */
  const recordedApprovalTimeout = (
    anchor: AuditEntry,
    checkpoint: Checkpoint,
  ): RecipeError | undefined => anchor.commit_status === 'failed'
    ? anchor.errors?.find((error) =>
        error.code === 'RECIPE_APPROVAL_TIMEOUT'
          && error.error_id.startsWith('preflight-stale-')
          && error.source?.step_id === checkpoint.gated_step_id
          && error.details?.checkpoint_id === checkpoint.checkpoint_id)
    : undefined;

  const exactGatedAction = async (
    checkpoint: Checkpoint,
  ): Promise<GatedActionRecord | null> => {
    const store = deps.gatedActionStore;
    if (store === undefined) {
      if (checkpoint.preflight_context?.gated_action_settlement_mode !== undefined) {
        throw new Error(
          `receipt-backed checkpoint has no gated-action store for run ${checkpoint.run_id}`,
        );
      }
      return null;
    }
    let action = await store.getByCheckpoint(checkpoint.checkpoint_id);
    if (action === null && checkpoint.gated_step_id !== undefined) {
      const subject = await store.getBySubject(
        checkpoint.run_id,
        checkpoint.gated_step_id,
      );
      if (subject?.current_checkpoint_id === checkpoint.checkpoint_id) {
        action = subject;
      }
    }
    if (
      action === null
      && checkpoint.preflight_context?.gated_action_settlement_mode !== undefined
    ) {
      throw new Error(
        `receipt-backed checkpoint has no exact gated action for run ${checkpoint.run_id}`,
      );
    }
    return action;
  };

  /** Cancellation is part of expiry's durable commit, not an advisory owner
   * projection. Verify the postcondition so commit-then-throw adapters converge
   * without losing the checkpoint that makes retry possible. */
  const settleExpiredGatedAction = async (
    checkpoint: Checkpoint,
    error: RecipeError,
    knownAction?: GatedActionRecord | null,
  ): Promise<void> => {
    const store = deps.gatedActionStore;
    const action = knownAction === undefined
      ? await exactGatedAction(checkpoint)
      : knownAction;
    if (action === null || store === undefined) return;
    if (action.status === 'cancelled') return;
    if (isGatedActionTerminal(action.status)) {
      throw new Error(
        `expiry receipt conflict for run ${checkpoint.run_id}: status=${action.status}`,
      );
    }
    if (action.status === 'dispatching') {
      throw new Error(
        `expiry cannot cancel dispatching action for run ${checkpoint.run_id}`,
      );
    }
    const items = action.approved_bound?.requests
      ?? checkpoint.foreach_progress?.source_length
      ?? 1;
    let settled: GatedActionRecord | null;
    try {
      settled = await store.finish(action.action_ref, {
        status: 'cancelled',
        status_message: error.message,
        result: {
          code: error.code,
          checkpoint_id: checkpoint.checkpoint_id,
          step_id: checkpoint.gated_step_id,
        },
        observed: { items, succeeded: 0, failed: 0 },
      });
    } catch (finishError) {
      try {
        settled = await store.get(action.action_ref);
      } catch {
        throw finishError;
      }
      if (settled?.status !== 'cancelled') throw finishError;
    }
    if (settled?.status !== 'cancelled') {
      throw new Error(
        `expiry receipt did not reach cancelled for run ${checkpoint.run_id}`,
      );
    }
  };

  const runOnce = async (): Promise<CheckpointRetentionResult> => {
    const start = nowOf();
    const cfg = deps.config();
    const staleAfterMs =
      cfg.staleAfterDays === null ? null : cfg.staleAfterDays * 86_400_000;

    const result: CheckpointRetentionResult = {
      inspected: 0,
      expired: 0,
      garbage_collected: 0,
      deferred: 0,
      failed: 0,
      duration_ms: 0,
    };
    const recordRecipeExpiry = (runId: string, error: RecipeError): void => {
      result.expired++;
      const recoveryDeadline = error.details?.recovery_expires_at;
      if (typeof recoveryDeadline === 'number' && recoveryDeadline > start) {
        (result.recoverable_run_ids ??= []).push(runId);
      }
    };

    let checkpoints: Checkpoint[];
    try {
      checkpoints = await deps.checkpointStore.list();
    } catch (e) {
      console.warn(
        '[checkpoint-retention] checkpoint list failed; skipping pass: '
          + (e instanceof Error ? e.message : String(e)),
      );
      result.duration_ms = nowOf() - start;
      return result;
    }

    for (const checkpoint of checkpoints) {
      result.inspected++;
      const age = start - checkpoint.created_at;
      // Below every threshold — the common case exits before any I/O.
      if (
        age < GARBAGE_GRACE_MS
        && (staleAfterMs === null || age < staleAfterMs)
      ) {
        continue;
      }

      // D-410 ruling 22 — a call held for a colleague's yes lives as long as their ask: it lapses, and the colleague's
      // sweep continues the call, which ends the hold. Only one that outlived the longest wait and a day's grace (its
      // ask lost) is cleared here, as an approval that expired.
      if (checkpoint.raw_op?.waiting_for === 'colleague') {
        if (age < COLLEAGUE_HOLD_OUTLIVED_MS) continue;
        try {
          // The colleague wrote back, so their ask has no time limit: it still waits for this hold.
          if (deps.colleagueAsks?.waitingFor(checkpoint.run_id)?.checkpoint_id === checkpoint.checkpoint_id) continue;
          await deps.checkpointStore.delete(checkpoint.checkpoint_id);
          result.expired++;
        } catch (e) {
          console.warn(`[checkpoint-retention] a colleague's hold was not cleared (${checkpoint.checkpoint_id}): `
            + (e instanceof Error ? e.message : String(e)));
          result.failed++;
          continue;
        }
        try {
          await deps.onRawOpExpired?.(checkpoint);
        } catch {
          // The expiry is already durable; telling the chat is advisory.
        }
        continue;
      }
      // D-410 slice 10 — a call held for its time (Notify first): its automation lets it go, or has it ask. While it
      // waits for its time its receipt points at no ask, and only one that outlived the longest wait and a day's grace
      // (its item lost) is cleared here, its receipt with it, as an approval nobody answered. One that asks instead is
      // any raw hold, below.
      if (checkpoint.raw_op?.waiting_for === 'notify_first' && deps.gatedActionStore !== undefined) {
        try {
          const action = await deps.gatedActionStore.getByCheckpoint(checkpoint.checkpoint_id);
          if (action === null || action.current_ask_id === undefined) {
            if (age < NOTIFY_FIRST_HOLD_OUTLIVED_MS) continue;
            // A go has claimed it: the go settles it.
            if (action?.status === 'dispatching') {
              result.deferred++;
              continue;
            }
            if (action !== null && !isGatedActionTerminal(action.status)) {
              await deps.gatedActionStore.finish(action.action_ref, {
                status: 'cancelled',
                status_message: 'Its time never came: what it waited on was lost, and nothing ran.',
                result: { code: 'RECIPE_APPROVAL_TIMEOUT', checkpoint_id: checkpoint.checkpoint_id, op_id: checkpoint.raw_op.op_id },
                observed: { items: 1, succeeded: 0, failed: 0 },
              });
            }
            await deps.checkpointStore.delete(checkpoint.checkpoint_id);
            result.expired++;
            try {
              await deps.onRawOpExpired?.(checkpoint);
            } catch {
              // The expiry is already durable; telling the chat is advisory.
            }
            continue;
          }
        } catch (e) {
          console.warn(`[checkpoint-retention] a hold for its time was not cleared (${checkpoint.checkpoint_id}): `
            + (e instanceof Error ? e.message : String(e)));
          result.failed++;
          continue;
        }
      }
      // A recipe-less raw operation deliberately has no AuditEntry anchor.
      // Its exact operation receipt plus notification ask are the lifecycle
      // authorities; classifying `anchor === null` as generic garbage would
      // silently destroy a perfectly live approval after 24 hours.
      if (checkpoint.raw_op !== undefined) {
        try {
          const actionStore = deps.gatedActionStore;
          if (actionStore === undefined) {
            // Legacy/db-less composition cannot prove whether an anchorless
            // ask is live. Preserve it rather than erase a possible decision.
            result.deferred++;
            continue;
          }

          let unresolved: Awaited<
            ReturnType<NonNullable<CheckpointRetentionAskHooks['listUnresolvedAsks']>>
          > | undefined;
          const findExactAsk = async () => {
            if (unresolved === undefined) {
              if (deps.askHooks?.listUnresolvedAsks === undefined) return undefined;
              unresolved = await deps.askHooks.listUnresolvedAsks();
            }
            // Its own ask, or a round's gathered one that lists it (D-177 §N.15.9).
            return unresolved.find((ask) => preflightAskHoldsCheckpoint(ask, checkpoint.checkpoint_id));
          };

          let action = await actionStore.getByCheckpoint(checkpoint.checkpoint_id);
          if (action === null) {
            // Boot normally creates this first. Retention repeats the same
            // idempotent repair so a missed/late boot pass cannot make a raw
            // hold immortal or force it through the generic garbage branch.
            action = await actionStore.createHeld({
              run_id: checkpoint.run_id,
              gated_step_id: 'raw_op',
              checkpoint_id: checkpoint.checkpoint_id,
              ingredient_slug: checkpoint.raw_op.catalog_slug,
              operation_id: checkpoint.raw_op.operation,
              ...(checkpoint.raw_op.connection_name !== ''
                ? { connection_name: checkpoint.raw_op.connection_name }
                : {}),
              ...(checkpoint.preflight_context?.egress_bound !== undefined
                ? { approved_bound: checkpoint.preflight_context.egress_bound }
                : {}),
              ...(checkpoint.preflight_context?.gated_action_settlement_mode !== undefined
                ? {
                    settlement_mode:
                      checkpoint.preflight_context.gated_action_settlement_mode,
                  }
                : {}),
            });
            const recoveredAsk = await findExactAsk();
            if (recoveredAsk !== undefined) {
              const linked = await actionStore.linkApproval(
                action.action_ref,
                action.action_ref,
                recoveredAsk.ask_id,
              );
              if (linked === null || linked.current_ask_id !== recoveredAsk.ask_id) {
                throw new Error('raw-op receipt did not retain its recovered ask link');
              }
              action = linked;
            }
          }

          const pointedAsk = action.current_ask_id !== undefined && deps.askHooks !== undefined
            ? await deps.askHooks.getAsk(action.current_ask_id)
            : null;
          const ask = pointedAsk !== null && action.current_ask_id !== undefined
            ? { ask_id: action.current_ask_id, ...pointedAsk }
            : await findExactAsk();

          if (isGatedActionTerminal(action.status)) {
            if (age < GARBAGE_GRACE_MS) continue;
            if (ask?.status === 'answered') {
              result.deferred++;
              continue;
            }
            if (ask?.status === 'open' && deps.askHooks !== undefined) {
              const cancelled = await deps.askHooks.cancelAsk(ask.ask_id);
              if (cancelled === 'not_open') {
                result.deferred++;
                continue;
              }
            }
            await deps.checkpointStore.delete(checkpoint.checkpoint_id);
            result.garbage_collected++;
            continue;
          }

          // A claimed dispatch is no longer an unanswered approval. The raw
          // resumer/boot repair owns its conservative terminalization.
          if (action.status === 'dispatching') {
            result.deferred++;
            continue;
          }
          if (staleAfterMs === null || age < staleAfterMs) continue;
          if (ask?.status === 'answered') {
            result.deferred++;
            continue;
          }
          if (ask?.status === 'open' && deps.askHooks !== undefined) {
            const cancelled = await deps.askHooks.cancelAsk(ask.ask_id);
            if (cancelled === 'not_open') {
              result.deferred++;
              continue;
            }
          }

          const expiry = {
            status: 'cancelled' as const,
            status_message:
              'Nobody answered in time, so nothing was done. Start it again if it is still wanted.',
            result: {
              code: 'RECIPE_APPROVAL_TIMEOUT',
              checkpoint_id: checkpoint.checkpoint_id,
              op_id: checkpoint.raw_op.op_id,
            },
            observed: { items: 1, succeeded: 0, failed: 0 },
          };
          let settled;
          try {
            settled = await actionStore.finish(action.action_ref, expiry);
          } catch (error) {
            try {
              settled = await actionStore.get(action.action_ref);
            } catch {
              throw error;
            }
            if (settled === null || !isGatedActionTerminal(settled.status)) throw error;
          }
          if (settled === null || !isGatedActionTerminal(settled.status)) {
            throw new Error('raw-op expiry receipt did not reach a terminal state');
          }
          // Before the checkpoint goes, while a failure here still retries the row.
          await deps.mcpActionStore?.finish(checkpoint.run_id, {
            status: 'cancelled',
            status_message: 'Nobody answered in time, so nothing was done.',
            result: { status: 'cancelled', code: 'RECIPE_APPROVAL_TIMEOUT', expired: true,
              message: 'The owner did not answer the approval in time, so the call was not run. Ask again to try again.' },
          });
          await deps.checkpointStore.delete(checkpoint.checkpoint_id);
          result.expired++;
          try {
            await deps.onRawOpExpired?.(checkpoint);
          } catch {
            // The expiry is already durable; telling the chat is advisory.
          }
        } catch (e) {
          console.warn(
            `[checkpoint-retention] raw-op retention failed for checkpoint `
              + `${checkpoint.checkpoint_id}: `
              + (e instanceof Error ? e.message : String(e)),
          );
          result.failed++;
        }
        continue;
      }

      // The list is only a walk snapshot. Wait behind an accepted inbox
      // decision, then reload the exact hold before reading its run/receipt.
      const listed = checkpoint;
      try {
        await runAsklessCheckpointDecision(deps, listed.checkpoint_id, async () => {
          const checkpoint = await deps.checkpointStore.get(listed.checkpoint_id);
          if (checkpoint === null || checkpoint.run_id !== listed.run_id
            || checkpoint.recipe_id !== listed.recipe_id || checkpoint.gated_step_id !== listed.gated_step_id
            || checkpoint.raw_op !== undefined) {
            result.deferred++;
            return;
          }
          let anchor: AuditEntry | null;
          try {
            anchor = await deps.auditLog.get(checkpoint.run_id);
          } catch (e) {
            console.warn(
              `[checkpoint-retention] auditLog.get(${checkpoint.run_id}) failed: `
                + (e instanceof Error ? e.message : String(e)),
            );
            result.failed++;
            return;
          }
          const activatedAt = checkpoint.approval_recovery && anchor?.checkpoint_id === checkpoint.checkpoint_id
            ? anchor.started_at : checkpoint.created_at;
          const age = start - activatedAt;

          // Crash recovery for the only split durability window in recipe expiry:
          // audit append succeeded, receipt settlement or checkpoint delete did
          // not. Repair the exact operation before generic terminal-anchor GC can
          // discard the checkpoint that identifies it.
          if (anchor !== null) {
            const priorTimeout = recordedApprovalTimeout(anchor, checkpoint);
            if (priorTimeout !== undefined) {
              try {
                await settleExpiredGatedAction(checkpoint, priorTimeout);
                await deps.checkpointStore.delete(checkpoint.checkpoint_id);
                recordRecipeExpiry(checkpoint.run_id, priorTimeout);
                try {
                  await deps.onExpired?.(anchor, checkpoint);
                } catch {
                  // The expiry is already durable. Advisory observers do not own
                  // receipt/checkpoint convergence.
                }
              } catch (e) {
                console.warn(
                  `[checkpoint-retention] expiry recovery failed for run ${checkpoint.run_id}: `
                    + (e instanceof Error ? e.message : String(e)),
                );
                result.failed++;
              }
              return;
            }
          }

          // A durable owner denial may still be repairing its receipt. Its
          // checkpoint is needed by the denial retry; terminal-anchor GC must
          // not discard that continuation before the receipt reaches denied.
          if (anchor?.commit_status === 'failed' && anchor.errors?.some(error =>
            error.code === 'RECIPE_POLICY_DENIED' && error.error_id.startsWith('preflight-deny-')
            && error.source?.step_id === checkpoint.gated_step_id && error.details?.denied_by === 'owner'
            && error.details?.checkpoint_id === checkpoint.checkpoint_id)) {
            const action = await exactGatedAction(checkpoint);
            if (action !== null && action.status !== 'denied') { result.deferred++; return; }
          }

          // D-234 § 234.4 — ⛔⛔ THE PREDICATE, NOT THE LITERAL, AND THIS IS THE SITE
          // THAT PROVES WHY THE PREDICATE EXISTS. This branch classifies a checkpoint
          // as GARBAGE and deletes it. Comparing against `'awaiting_approval'` alone
          // means every run held for a PEER'S answer looks like crash residue, and
          // gets swept after the grace period — the run destroyed, silently, with no
          // test catching it because no fixture writes the new status. `isHeld…`
          // asks the question this branch actually means: is a live hold still
          // pointing at this checkpoint?
          if (
            anchor === null
            || !isHeldRunAnchorStatus(anchor.commit_status)
            || (anchor.checkpoint_id !== undefined
              && anchor.checkpoint_id !== checkpoint.checkpoint_id)
          ) {
            // Garbage half — orphaned (no anchor), terminal (run already
            // completed), or superseded (a newer pause owns the anchor).
            // All three are crash residue the resumer's at-entry guard
            // would skip; the row is unconsumable.
            if (age < GARBAGE_GRACE_MS) return;
            try {
              // Best-effort zombie-prompt close: a crash between an answer
              // dispatch's skip and its checkpoint delete (or between this
              // sweep's own expiry row and its delete) can leave a live
              // card pointing at a finished run. TERMINAL anchors only —
              // a superseded-awaiting anchor's `ask_id` belongs to the
              // NEWER pause that rewrote the row in place (the live prompt
              // of a live run); cancelling it would strand that run until
              // the staleness guard, since the boot sweep skips
              // `alreadyPaired` anchors. Idempotent; `'not_open'` is the
              // normal outcome — in particular a terminal batch member's
              // anchor can point at the shared batch ask, which by then is
              // past `open` (members only resume through an answer).
              // ⚠ ALSO THE PREDICATE, for the same reason one level down: this
              // closes a zombie prompt on a TERMINAL anchor. A peer-held anchor is
              // not terminal, and cancelling its ask would be cancelling a live
              // conversation on ANOTHER server.
              if (
                anchor !== null
                && !isHeldRunAnchorStatus(anchor.commit_status)
                && anchor.ask_id !== undefined
                && deps.askHooks !== undefined
              ) {
                try {
                  await deps.askHooks.cancelAsk(anchor.ask_id);
                } catch {
                  // best-effort — the checkpoint delete below is the work.
                }
              }
              await deps.checkpointStore.delete(checkpoint.checkpoint_id);
              result.garbage_collected++;
            } catch (e) {
              console.warn(
                `[checkpoint-retention] garbage delete failed for checkpoint `
                  + `${checkpoint.checkpoint_id}: `
                  + (e instanceof Error ? e.message : String(e)),
              );
              result.failed++;
            }
            return;
          }

          // Staleness-guard half — awaiting anchor, current checkpoint.
          //
          // D-210 Phase C — an ASK-LESS hold falls straight past every deferral
          // below and expires. That is correct, and it is worth saying why,
          // because Phase C made ask-less holds ROUTINE (a notify-mode reception
          // hold is never given a durable ask; the webclient inbox owns its
          // lifecycle) and the obvious-looking "a party owns it, so don't expire
          // it" change is WRONG:
          //
          //   - every deferral below protects ASK bookkeeping — a batch member's
          //     lifecycle, an answered-but-undispatched ask, an open-cancel race.
          //     An ask-less hold has none of it, so there is nothing to defer TO.
          //   - staleness is ORIGIN-INDEPENDENT product policy, not a technical
          //     timeout: `preflight.stale_after_days` is documented as the guard
          //     against "an approval clicked months later firing into a changed
          //     world". A reception submission from a stranger is that risk, not
          //     an exception to it.
          //   - the owner already decides: `stale_after_days = 0` means wait
          //     forever. A hard-coded never-expire rule for one party would take
          //     that choice away AND grow checkpoints holding visitor PII without
          //     bound — the inbox implements no expiry of its own, and an awaiting
          //     anchor is exempt from both audit-retention passes precisely
          //     BECAUSE this guard is what eventually makes it terminal.
          //
          // Pinned by the two D-210 Phase C cases in `checkpoint-retention.test.ts`.
          if (staleAfterMs === null || age < staleAfterMs) return;
          try {
            if (anchor.ask_id !== undefined && deps.askHooks !== undefined) {
              const ask = await deps.askHooks.getAsk(anchor.ask_id);
              // codex BLOCKER 1 fold — a batch-registered hold (D-177 P5a)
              // is NEVER expired through its member pointer. A join
              // re-renders the batch ask: only the JOINING run's anchor
              // gets the fresh `ask_id`; older members keep their
              // superseded (cancelled → `handled`) ask, so this row's
              // state says nothing about the LIVE batch ask still covering
              // the member — expiring on it would delete a checkpoint a
              // live prompt's approve is about to resume (a dropped
              // decision). The batch substrate owns its members' lifecycle;
              // defer unconditionally.
              if (
                ask !== null
                && typeof ask.handler_payload.batch_id === 'string'
                && ask.handler_payload.batch_id.length > 0
              ) {
                result.deferred++;
                return;
              }
              if (ask !== null && ask.status === 'answered') {
                // A real decision awaiting (or retrying) dispatch — the
                // answer path owns this checkpoint; never drop it (D-158
                // TR-4). The dispatch consumes the checkpoint on success.
                result.deferred++;
                return;
              }
              if (ask !== null && ask.status === 'open') {
                const outcome = await deps.askHooks.cancelAsk(anchor.ask_id);
                if (outcome === 'not_open') {
                  // An answer won the serializer race this instant — its
                  // dispatch proceeds; re-examine next tick.
                  result.deferred++;
                  return;
                }
              }
              // `handled` / missing row / just-cancelled — no live answer
              // path can start (`submitAnswer` no-ops past `open`).
            }
            // Re-check the row immediately before retiring the anchor: an
            // answer that completed between the anchor read and here has
            // consumed the checkpoint (delete precedes `markHandled`) — a
            // gone row means the run finished; expiring it would overwrite
            // a real outcome.
            if ((await deps.checkpointStore.get(checkpoint.checkpoint_id)) === null) {
              result.deferred++;
              return;
            }
            const gatedAction = await exactGatedAction(checkpoint);
            // A won dispatch claim is proof this is no longer an unanswered hold.
            // Its resumer owns convergence and expiry must not overwrite it.
            if (gatedAction?.status === 'dispatching'
              || (gatedAction !== null && isGatedActionTerminal(gatedAction.status))) {
              result.deferred++;
              return;
            }
            const recovery = await stageApprovalRecovery(deps, anchor, checkpoint, gatedAction, start);
            const terminalEntry = buildExpiryEntry(
              anchor,
              checkpoint,
              cfg.staleAfterDays as number,
              start,
              recovery,
            );
            await deps.auditLog.append(terminalEntry);
            await settleExpiredGatedAction(
              checkpoint,
              terminalEntry.errors![0]!,
              gatedAction,
            );
            await deps.checkpointStore.delete(checkpoint.checkpoint_id);
            recordRecipeExpiry(checkpoint.run_id, terminalEntry.errors![0]!);
            // D-402 slice C (§8.3) — a trial that expired at its hold: its saved test hears it ended.
            if (checkpoint.trial === true) browserTrials.endedAtHold(checkpoint.run_id);
            try {
              await deps.onExpired?.(terminalEntry, checkpoint);
            } catch {
              // The expiry is already durable. An advisory observer cannot turn it
              // back into a failed prune or resurrect the checkpoint.
            }
          } catch (e) {
            console.warn(
              `[checkpoint-retention] expiry failed for run ${checkpoint.run_id}: `
                + (e instanceof Error ? e.message : String(e)),
            );
            result.failed++;
          }
        });
      } catch (error) {
        console.warn(`[checkpoint-retention] decision failed for checkpoint ${listed.checkpoint_id}: `
          + (error instanceof Error ? error.message : String(error)));
        result.failed++;
      }
    }

    result.duration_ms = nowOf() - start;

    // One reserve-class summary activity per pass that did work — the
    // forensic ledger entry (mirrors `audit_retention_prune`).
    if (result.expired > 0 || result.garbage_collected > 0) {
      try {
        await deps.auditLog.logActivity({
          activity_id: '',
          timestamp: nowOf(),
          action: 'checkpoint_retention_prune',
          target: 'checkpoints',
          detail:
            `expired=${result.expired} garbage=${result.garbage_collected} `
              + `deferred=${result.deferred} failed=${result.failed} `
              + `inspected=${result.inspected}`,
        });
      } catch {
        // best-effort — the prune itself already happened.
      }
    }

    return result;
  };

  return {
    async run() {
      if (inflight) return inflight;
      inflight = runOnce().finally(() => {
        inflight = null;
      });
      return inflight;
    },

    async runSafe() {
      try {
        return await this.run();
      } catch (err) {
        try {
          await deps.auditLog.logActivity({
            activity_id: '',
            timestamp: nowOf(),
            action: 'checkpoint_retention_prune',
            target: 'checkpoints',
            detail: `error: ${err instanceof Error ? err.message : String(err)}`,
          });
        } catch { /* best-effort */ }
        return null;
      }
    },
  };
};
