/** Phase B + D-145 PB12 + D-145 PB14 + D-157 N.8 — retention pruner
 *  registrations.
 *
 *  Best-effort periodic pruners that the background-services registry owns
 *  once `cmdServe` calls this helper. The original four are documented below;
 *  later privacy stores register beside them through the same lifecycle:
 *    - `audit-prune` (Phase B) — age + size reclaim for the audit gate.
 *      Cadence configurable via `audit.prune_interval_s` (floored at
 *      60s, defaults 1h). Skipped when `auditRetention` is absent
 *      (db-less harness).
 *    - `s2s-preview-prune` (D-145 PB12 / Codex P2 fold 2026-05-10) —
 *      drops expired s2s preview-token rows. Fixed 1h cadence; the
 *      consume path already filters by expiry, so this is purely the
 *      privacy-contract delete-on-disk pass. Skipped when
 *      `s2sPreviewStore` is absent.
 *    - `correction-events-prune` (D-145 PB14) — drops correction-event
 *      rows older than the per-kind retention window. Fixed daily
 *      cadence — corrections accrue slowly. Skipped when
 *      `correctionEventsStore` is absent.
 *    - `checkpoint-stale-prune` (D-157 N.8) — the staleness guard for
 *      paused preflight approvals (`preflight.stale_after_days`, read
 *      live each pass; 0 disables) + garbage collection of orphaned /
 *      terminal / superseded checkpoint rows. Fixed 1h cadence — the
 *      checkpoint store holds a handful of rows, and the window is
 *      days-scale; the hourly tick mostly exists so a crash-residue
 *      row (which can carry `pii_ledgers`) is reclaimed promptly once
 *      past its grace. Skipped when `checkpointStore` / `auditLog` is
 *      absent.
 *
 *  Every pruner is best-effort: per-tick failures must not crash the
 *  server. The audit + checkpoint pruners have their own `runSafe()`
 *  wrappers; the other two get inline try/catch (mirroring
 *  pre-extraction shape).
 *
 *  `fireImmediate: true` on every registration so a restart sweeps
 *  immediately rather than waiting a full interval. The
 *  background-services registry handles `.unref()` + final
 *  `clearInterval` flow. */

import { endHeldCall, endHeldRun, type KnotExitStore } from '../../knot-exits.js';
import type { WarehouseEventBus } from '@recued/warehouse-events';
import type { WorkflowStore } from '../../storage/workflow-store.js';
import type { WorkflowStates } from '../../workflow-states.js';
import type { BackgroundServiceRegistry } from './wire-background-services.js';
import type { AuditRetention } from '../../audit-retention.js';
import {
  EXECUTION_CASE_ARGUMENT_RETENTION_MS,
  type ExecutionCaseArgumentStore,
} from '../../storage/execution-case-argument-store.js';
import {
  EXECUTION_CASE_SOURCE_RETENTION_MS,
} from '../../execution-case-core.js';
import type {
  ExecutionCaseCompiler,
} from '../../execution-case-compiler.js';
import { createCheckpointRetention } from '../../checkpoint-retention.js';
import type { CommitSecretsPass } from '../../storage/commit-secrets-pass.js';
import type { RuntimeConfigStore } from '@recued/config';
import { HANDLED_ASK_RETENTION_MS, type NotificationBlock } from '@recued/notification';
import type { AuditLogStore, CheckpointStore, CommitStore } from '@recued/storage';
import type { S2SPreviewStore } from '../../s2s-preview/store.js';
import type { CorrectionEventsStore } from '../../storage/correction-events-store.js';
import type {
  ExecutionCaseLifecycle,
} from '../../chat-execution-case-tools.js';
import {
  sweepMcpRecipeCallbackRetention,
} from '../../mcp-recipe-callback.js';
import type { OwnerCheckPersonAskStore } from '../../storage/owner-check-person-store.js';
import type { SharedStore } from '../../storage/shared-store.js';
import type { ChatInboundTokenStore } from '../../storage/chat-inbound-token-store.js';
import type {
  ReceptionManageCredentialStore,
} from '../../storage/reception-manage-credential-store.js';
import {
  runReceptionLookupExpirySweep,
  type ReceptionLookupExpirySweepDeps,
} from '../../reception-lookup-expiry-sweep.js';
import type { GatedActionStore } from '../../gated-action-store.js';
import type { McpActionStore } from '../../mcp-action-store.js';
import type { PreflightRunSettled } from '../../preflight-resumer.js';
import { expiredHoldSettlement, expiredRunSettlement } from '../../chat-held-writes.js';
import { startingEmailOf, type Checkpoint } from '@recued/contracts';
import type { WebhookDeliveryStore } from '../../storage/webhook-delivery-store.js';
import type { EngagementStore } from '../../storage/engagement-store.js';
import type { RecuedPlanStore } from '@recued/storage';
import type { RecordsReceiptRetention } from '../../records/delivery-receipt-retention.js';
import type { PreapprovalOccurrenceRetention } from '../../storage/preapproval-occurrence-retention.js';

export interface ComposeRetentionPrunersDeps {
  readonly backgroundServices: BackgroundServiceRegistry;
  /** D-188 — true while the owner's pause holds: the stale-approval sweep waits for Resume. It
   *  withdraws prompts from Slack and Telegram and tells the owner, and an approval cannot be
   *  approved during a pause, so expiring one then would end it without a chance (the
   *  emergency stop: nothing leaves). Absent ⇒ never paused. */
  readonly isPaused?: () => boolean;
  readonly runtimeConfig: RuntimeConfigStore;
  readonly auditRetention: AuditRetention | undefined;
  readonly s2sPreviewStore: S2SPreviewStore | undefined;
  readonly correctionEventsStore: CorrectionEventsStore | undefined;
  /** Recipe-callback TTL and terminal-token payload scrub. Both stores are
   * required; independent absence skips only this pruner. */
  readonly mcpRecipeCallbackStore?:
    | Pick<SharedStore, 'list' | 'read' | 'compareAndSet'>
    | undefined;
  readonly mcpRecipeCallbackTokenStore?:
    | Pick<ChatInboundTokenStore, 'getTokenById' | 'drainAuthorityChanges'>
    | undefined;
  /** D-219 — the capture-only tool-argument buffer. ⛔ Nothing READS it, which
   *  is exactly why it needs a pruner: an unread store of raw arguments with no
   *  age bound is an archive nobody decided to keep. Absent ⇒ no sweep (db-less
   *  harness), same posture as every other store here. */
  readonly executionCaseArgumentStore?:
    | Pick<ExecutionCaseArgumentStore, 'pruneOlderThan'>
    | undefined;
  /** D-219 — retention for the source corpus slice 9a made grow on ~87% of
   *  turns. Narrowed to the one method: this registration must not be able to
   *  compile, rebuild, or delete a root. Absent ⇒ no sweep (db-less harness). */
  readonly executionCaseSourcePruner?:
    | Pick<ExecutionCaseCompiler, 'pruneSourcesOlderThan'>
    | undefined;
  /** D-157 N.8 — the checkpoint sweep's stores. Both required for the
   *  registration (the sweep classifies rows against their run
   *  anchors); absent on the db-less harness. */
  readonly checkpointStore?: CheckpointStore | undefined;
  readonly auditLog?: AuditLogStore | undefined;
  readonly commitStore?: CommitStore | undefined;
  readonly gatedActionStore?: GatedActionStore | undefined;
  /** D-329 — an expired raw-op hold settles the AI app's action, and the chat's held write. */
  readonly mcpActionStore?: Pick<McpActionStore, 'finish'> | undefined;
  readonly chatRunSettledSink?: ((settled: PreflightRunSettled) => void) | undefined;
  /** 2026-12-25 — the asks a colleague's held calls wait on: one still open keeps its hold, however old. */
  readonly colleagueAsks?: Pick<OwnerCheckPersonAskStore, 'waitingFor'> | undefined;
  /** D-410 ruling 23, step 23a — an expired approval ends its knot: the exit, kept beside the knot's decisions. */
  readonly runDecisions?: KnotExitStore | undefined;
  /** D-410 ruling 23, step 23a — and an expired held run's run-outcome event, which nothing published. */
  readonly warehouseBus?: Pick<WarehouseEventBus, 'emit'> | undefined;
  /** D-410 ruling 23, step 23b — the workflow the expired run is a knot of, which its outcome names. */
  readonly workflows?: Pick<WorkflowStore, 'knotOf'> | undefined;
  /** D-410 ruling 23, step 23c — each workflow's state: an expired approval ends its knot, and an hourly sweep checks
   *  the workflows not ended (a record that ended outside them, a knot whose run never came back). */
  readonly workflowStates?: Pick<WorkflowStates, 'knotEnded' | 'sweep'> | undefined;
  /** D-214 closure observer for D-157 approval expiries. */
  readonly executionCaseLifecycle?: ExecutionCaseLifecycle | undefined;
  /** D-240 slice 4 — the reception credential store, for TWO passes:
   *
   *  1. ⛔⛔ ITS `purge` HAD NO CALLER AT ALL. D-210 Appendix B shipped the
   *     method and never registered it, so `reception_manage_credentials` has
   *     been append-only since — and D-240 slice 2's `ceiling_at` backstop,
   *     which I described as closing the deferred-credential leak, was resting
   *     on a collector that never ran. Wiring it here is the repair.
   *  2. The `until_resolved` stamp sweep.
   *
   *  Absent ⇒ neither runs (db-less harness), same posture as every store here. */
  readonly receptionCredentialStore?:
    | ReceptionManageCredentialStore
    | undefined;
  /** D-240 slice 4 — forward lookup from a deferred credential's record to its
   *  durable target's completion. Absent ⇒ the stamp sweep is skipped and
   *  deferred credentials live to their ceiling, which is the documented
   *  fail-safe rather than a leak. */
  readonly receptionRecordCompletion?:
    | ReceptionLookupExpirySweepDeps['readCompletion']
    | undefined;
  /** D-157 N.8 — the notification block's ask-state reads (the
   *  never-drop-a-decision check + the race-safe prompt close), plus
   *  `notify` for the expiry notice. Narrowed to exactly the methods the
   *  sweep consumes. Absent ⇒ the block was never constructed this process,
   *  so no inbound answer path exists and the sweep expires without prompt
   *  bookkeeping (and without the notice — nothing to deliver on).
   *
   *  ⚠ `notify` was added to this Pick deliberately, not by widening to the
   *  whole block: the sweep may TELL the owner an approval expired, and must
   *  never be able to `ask` them anything. The narrowing is the fence — a
   *  background sweep that could raise an ask could raise one nobody is
   *  present to answer, which is the exact loop this notice exists to report
   *  the end of. */
  readonly notificationBlock?:
    | Pick<
        NotificationBlock,
        'getAsk' | 'listUnresolvedAsks' | 'cancelAsk' | 'pruneHandledAsks' | 'notify'
      >
    | undefined;
  /** D-201 — the webhook delivery store's own retention: a payload after 7 days, a delivery and its
   *  events after 45 (their replay protection), a refused delivery's summary after 7, each only once
   *  nothing still needs it (pending, an open dead letter, a run waiting on its payload).
   *
   *  ⛔⛔ ITS `prune` HAD NO CALLER (found by D-403 slice 5, 2026-11-28). The windows the spec calls
   *  bounded held only when the owner pruned a webhook by hand in Settings or purged by date in Storage,
   *  so every delivery and payload was kept for good. The owner: *"hook up the webhook store's auto
   *  cleanup"*. Absent ⇒ no sweep (db-less harness), same posture as every store here. */
  readonly webhookDeliveryStore?: Pick<WebhookDeliveryStore, 'pruneBatch'> | undefined;
  /** The engagement store's inbound-event ledger (HubSpot / Salesforce engagement webhooks): the dedup
   *  rows past the 24-hour replay window, which only an in-window duplicate check reads.
   *
   *  ⛔⛔ ITS COMPACTION HAD NO CALLER: its comment said housekeeping called it, nothing did, so every
   *  event's row was kept for good. Wired 2026-11-28 (the owner: "do 1"). Absent ⇒ no sweep. */
  readonly engagementLedger?: Pick<EngagementStore, 'compactInboundEventLedger'> | undefined;
  /** D-145 — the RecuedPlan store: each plan, a signed record of one AI compose decision, says how long
   *  it is kept (`audit_policy.retain_for_days`, 90 by default), and nothing deleted one. The pass takes
   *  each plan once its own days are up (one cutoff for every plan is the wrong tool: the store's uncalled
   *  `clearOlderThan` did that, deleted 2026-11-29). Wired 2026-11-28 (the owner: "do 1"). Absent ⇒ no sweep. */
  readonly recuedPlanStore?: Pick<RecuedPlanStore, 'list' | 'delete'> | undefined;
  /** D-173 D10, built 2026-11-28 — the cleanup of turned-away Reception requests
   *  (`reception-inbox-cleanup.ts`). ⛔ OFF until the owner sets `reception.inbox.auto_cleanup_days`: a pass
   *  then reads the setting and does nothing. Absent ⇒ no pass (db-less harness). */
  readonly receptionInboxCleanup?: (() => Promise<unknown>) | undefined;
  /** D-403, 2026-11-28 — the Records outbox's delivery receipts of events that finished delivering more
   *  than 30 days ago (`records/delivery-receipt-retention.ts`). ⛔ Every event row stays: they are each
   *  record's change history and what the invoice book checks against. The owner chose "Receipts only".
   *  Absent ⇒ no pass (db-less harness). */
  readonly recordsReceipts?: Pick<RecordsReceiptRetention, 'pruneBatch'> | undefined;
  /** D-403, 2026-11-28 — the occurrence ledgers (`storage/preapproval-occurrence-retention.ts`): rows of a
   *  deleted or replaced schedule or trigger, a schedule's fires after 30 days, a trigger's events after 90,
   *  never a row an approval holds. The owner chose "Unread + 90-day window". Absent ⇒ no pass. */
  readonly occurrenceLedgers?: Pick<PreapprovalOccurrenceRetention, 'pruneBatch'> | undefined;
  /** D-443, 2026-12-31 — the passwords and keys in the run log's entries of before (`storage/commit-secrets-pass.ts`),
   *  once per server. Absent ⇒ no pass (db-less harness). */
  readonly commitSecrets?: CommitSecretsPass | undefined;
  /** Time source for `pruneExpired` / `pruneOlderThan`. Defaults to
   *  `Date.now`. Test seam. */
  readonly now?: () => number;
}

const HOUR_MS = 3_600_000;
const MIN_AUDIT_INTERVAL_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;

/** The webhook retention pass, a batch at a time: at most this many rows a table per transaction, and at
 *  most this many batches a tick. Measured 2026-11-28 on the server's own encrypted database with its 64 MB
 *  page cache, 100,000 deliveries: one pass held the server 2.5 s; in batches of 2,000 the longest hold was
 *  0.25 s (51 batches, so two ticks). Shutdown waits for a tick in flight, so a long backlog drains over a
 *  few hourly ticks rather than holding the stop. */
export const WEBHOOK_RETENTION_BATCH = 2_000;
export const WEBHOOK_RETENTION_BATCHES_PER_TICK = 25;

/** The engagement ledger's compaction, a batch at a time, like the webhook pass. */
export const ENGAGEMENT_LEDGER_COMPACT_BATCH = 5_000;
export const ENGAGEMENT_LEDGER_BATCHES_PER_TICK = 20;

/** D-403, 2026-11-28 — the Records receipts' and the occurrence ledgers' passes, a batch at a time with the
 *  event loop free between, as the webhook pass measured. */
export const LEDGER_RETENTION_BATCH = 2_000;
export const LEDGER_RETENTION_BATCHES_PER_TICK = 25;

/** D-443, 2026-12-31 — the run log's pass over its older entries: up to 5,000 of them an hour, a batch at a time. */
export const COMMIT_SECRETS_BATCH = 200;
export const COMMIT_SECRETS_BATCHES_PER_TICK = 25;

const yieldToLoop = (): Promise<void> => new Promise<void>((resolve) => { setImmediate(resolve); });

/** Default staleness window when the runtime-config read fails (the
 *  schema default for `preflight.stale_after_days`). */
const DEFAULT_STALE_AFTER_DAYS = 30;

/** Register the retention pruner intervals with `backgroundServices`.
 *  Each registration is gated independently — a missing store skips
 *  that pruner but doesn't block the others. */
export const composeRetentionPruners = (
  deps: ComposeRetentionPrunersDeps,
): void => {
  const nowOf = deps.now ?? Date.now;

  // Phase B audit retention cron. Defaults to hourly; reads the live
  // config value at registration time. Registered with the background-
  // services registry — `.unref()` + final `clearInterval` flow through
  // the shared helper.
  if (deps.auditRetention) {
    const retention = deps.auditRetention;
    const intervalMs = (() => {
      try {
        const seconds = deps.runtimeConfig.get('audit.prune_interval_s') as number;
        return Math.max(MIN_AUDIT_INTERVAL_MS, seconds * 1000);
      } catch {
        return HOUR_MS;
      }
    })();
    deps.backgroundServices.registerInterval({
      name: 'audit-prune',
      intervalMs,
      tick: async () => {
        try {
          await retention.runSafe();
        } catch {
          // `runSafe` is expected to contain its own errors; retain the
          // pruner's best-effort contract if an implementation regresses.
        }
      },
      fireImmediate: true,
    });
  }

  // D-145 PB12 Codex P2 fold (2026-05-10) — periodic pruner for the
  // s2s_preview_tokens table. Without this, expired packets persist
  // indefinitely on disk past their TTL — the consume path filters by
  // expiry but the bytes stay until the next compaction. The privacy
  // contract (substrate-level expiry) needs the on-disk row gone, not
  // just unreadable. Cadence matches the audit pruner default (1 hour)
  // since the s2s_preview store sees lower volume than the audit log;
  // the TTL clamp window starts at 1 minute so a 1-hour pruner cycle
  // gives an upper-bound persistence-past-TTL window of ≈ TTL + 1h.
  if (deps.s2sPreviewStore) {
    const store = deps.s2sPreviewStore;
    deps.backgroundServices.registerInterval({
      name: 's2s-preview-prune',
      intervalMs: HOUR_MS,
      tick: () => {
        try {
          store.pruneExpired(nowOf());
        } catch {
          // Best-effort — a prune failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // D-201 — the webhook delivery store's retention, which had no caller. Hourly, like the other privacy
  // stores, and at start-up so a server that ran without it catches up. A batch at a time, the event loop
  // free between them: see WEBHOOK_RETENTION_BATCH.
  if (deps.webhookDeliveryStore) {
    const store = deps.webhookDeliveryStore;
    deps.backgroundServices.registerInterval({
      name: 'webhook-delivery-retention',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          for (let batch = 0; batch < WEBHOOK_RETENTION_BATCHES_PER_TICK; batch += 1) {
            if (!store.pruneBatch(nowOf(), WEBHOOK_RETENTION_BATCH).more) break;
            await yieldToLoop();
          }
        } catch {
          // Best-effort — a retention failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // The engagement ledger's compaction, which had no caller: hourly and at start-up, a batch at a time.
  if (deps.engagementLedger) {
    const ledger = deps.engagementLedger;
    deps.backgroundServices.registerInterval({
      name: 'engagement-inbound-ledger-compact',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          for (let batch = 0; batch < ENGAGEMENT_LEDGER_BATCHES_PER_TICK; batch += 1) {
            if (ledger.compactInboundEventLedger(nowOf(), ENGAGEMENT_LEDGER_COMPACT_BATCH) < ENGAGEMENT_LEDGER_COMPACT_BATCH) break;
            await yieldToLoop();
          }
        } catch {
          // Best-effort — a compaction failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // D-410 ruling 23, step 23c — the workflows not ended, rechecked hourly: a record that reached a final state with no
  // event seen here (a Records row gone, a vendor's record reconciled while the server was down), a knot whose run
  // never came back. A knot's end and a record's event check theirs as they come.
  if (deps.workflowStates) {
    const states = deps.workflowStates;
    deps.backgroundServices.registerInterval({
      name: 'workflow-states',
      intervalMs: HOUR_MS,
      tick: async () => {
        if (deps.isPaused?.()) return;
        try {
          await states.sweep();
        } catch {
          // Best-effort — the next pass asks again.
        }
      },
    });
  }

  // D-173 D10 — turned-away Reception requests, once the owner has chosen the days. Hourly: off, a pass
  // reads one setting; on, it reads an index.
  if (deps.receptionInboxCleanup) {
    const cleanup = deps.receptionInboxCleanup;
    deps.backgroundServices.registerInterval({
      name: 'reception-inbox-cleanup',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          await cleanup();
        } catch {
          // Best-effort — a cleanup failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // D-403 (2026-11-28) — two ledgers nothing trimmed: the Records outbox's delivery receipts, and the
  // schedules' and triggers' occurrences. Hourly and at start-up, a batch at a time.
  if (deps.recordsReceipts) {
    const receipts = deps.recordsReceipts;
    deps.backgroundServices.registerInterval({
      name: 'records-receipt-retention',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          for (let batch = 0; batch < LEDGER_RETENTION_BATCHES_PER_TICK; batch += 1) {
            if (!receipts.pruneBatch(nowOf(), LEDGER_RETENTION_BATCH).more) break;
            await yieldToLoop();
          }
        } catch {
          // Best-effort — a retention failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }
  if (deps.occurrenceLedgers) {
    const ledgers = deps.occurrenceLedgers;
    deps.backgroundServices.registerInterval({
      name: 'occurrence-ledger-retention',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          for (let batch = 0; batch < LEDGER_RETENTION_BATCHES_PER_TICK; batch += 1) {
            if (!ledgers.pruneBatch(nowOf(), LEDGER_RETENTION_BATCH).more) break;
            await yieldToLoop();
          }
        } catch {
          // Best-effort — a retention failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  if (deps.commitSecrets) {
    const secrets = deps.commitSecrets;
    deps.backgroundServices.registerInterval({
      name: 'commit-secrets-pass',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          for (let batch = 0; batch < COMMIT_SECRETS_BATCHES_PER_TICK; batch += 1) {
            if (!secrets.hideBatch(nowOf(), COMMIT_SECRETS_BATCH).more) break;
            await yieldToLoop();
          }
        } catch {
          // Best-effort — the next hour goes on from where it stopped.
        }
      },
      fireImmediate: true,
    });
  }

  // D-145 — each RecuedPlan kept for its own `retain_for_days`. Daily: the windows are months.
  if (deps.recuedPlanStore) {
    const plans = deps.recuedPlanStore;
    deps.backgroundServices.registerInterval({
      name: 'recued-plan-retention',
      intervalMs: DAY_MS,
      tick: async () => {
        try {
          const now = nowOf();
          let deleted = 0;
          for (const plan of await plans.list({ order: 'asc' })) {
            const days = (plan.audit_policy as { retain_for_days?: unknown } | undefined)?.retain_for_days;
            // ⛔ A plan whose days cannot be read is kept: a wrong guess would delete an audit record.
            if (typeof days !== 'number' || !Number.isFinite(days) || days < 0) continue;
            if (plan.started_at + days * DAY_MS > now) continue;
            await plans.delete(plan.plan_id);
            deleted += 1;
            if (deleted % 200 === 0) await yieldToLoop();
          }
        } catch {
          // Best-effort — a retention failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // D-240 slice 4 — the reception credential passes.
  //
  // ⚠ ONE registration, TWO passes, in this order on purpose: STAMP first, then
  // PURGE. A credential whose record just resolved should have its shortened
  // expiry applied before the collector looks, so it can be reclaimed in the
  // same tick rather than waiting a full interval. Reversing them costs an hour
  // of retention on every resolved request, for nothing.
  if (deps.receptionCredentialStore) {
    const credentialStore = deps.receptionCredentialStore;
    const readCompletion = deps.receptionRecordCompletion;
    deps.backgroundServices.registerInterval({
      name: 'reception-credential-retention',
      intervalMs: HOUR_MS,
      tick: () => {
        try {
          // The stamp pass is skipped when no completion reader is wired —
          // deferred credentials then live to their ceiling, which is the
          // documented fail-safe rather than a leak.
          if (readCompletion !== undefined) {
            runReceptionLookupExpirySweep({ credentialStore, readCompletion, now: nowOf });
          }
          credentialStore.purge(nowOf());
        } catch {
          // Best-effort — a retention failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // Recipe callbacks carry only bounded pointers, but logical non-delivery is
  // not a retention policy. Scrub expired rows and rows whose token is now
  // missing, revoked, expired, rebound, or ungranted. Keep the CAS row as a
  // minimal revision fence so a concurrent enqueue cannot suffer delete/reuse
  // ABA; a future event on the same route advances and replaces that fence.
  if (deps.mcpRecipeCallbackStore && deps.mcpRecipeCallbackTokenStore) {
    const store = deps.mcpRecipeCallbackStore;
    const inboundTokenStore = deps.mcpRecipeCallbackTokenStore;
    deps.backgroundServices.registerInterval({
      name: 'mcp-recipe-callback-prune',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          await sweepMcpRecipeCallbackRetention({
            store,
            inboundTokenStore,
            now: nowOf,
          });
        } catch {
          // Best-effort; inactive callbacks remain authorization-inert and the
          // next immediate/hourly pass retries their payload scrub.
        }
      },
      fireImmediate: true,
    });
    deps.backgroundServices.register({
      name: 'mcp-recipe-callback-authority-drain',
      kind: 'emitter',
      stop: () => inboundTokenStore.drainAuthorityChanges(),
    });
  }

  // D-145 PB14 — periodic pruner for the correction_events table.
  // Removes rows older than CORRECTION_EVENT_RETENTION_MS (1 year)
  // except kinds in CORRECTION_EVENT_DURABLE_KINDS (contact_merged +
  // standing_instruction_added). Cadence is daily — corrections accrue
  // slowly and a 1-year retention window doesn't need tight sweeps.
  // Best-effort: pruner failures must not crash the server (mirrors
  // the audit + s2s_preview pruners).
  if (deps.correctionEventsStore) {
    const store = deps.correctionEventsStore;
    deps.backgroundServices.registerInterval({
      name: 'correction-events-prune',
      intervalMs: DAY_MS,
      tick: () => {
        try {
          store.pruneOlderThan(nowOf());
        } catch {
          // Best-effort — a prune failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // D-219 — the capture-only argument buffer's age sweep. Daily, like the
  // correction-events pruner: the window is 90 days and does not need tight
  // passes. ⚠ This window IS the horizon a future argument-consuming slice can
  // backfill from — shortening it shortens what that decision can ever see.
  if (deps.executionCaseArgumentStore) {
    const store = deps.executionCaseArgumentStore;
    deps.backgroundServices.registerInterval({
      name: 'execution-case-arguments-prune',
      intervalMs: DAY_MS,
      tick: () => {
        try {
          store.pruneOlderThan(
            nowOf() - EXECUTION_CASE_ARGUMENT_RETENTION_MS,
          );
        } catch {
          // Best-effort — a prune failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // D-219 — the execution-case SOURCE sweep: reports + observations that are
  // older than the window AND back no materialized case. Daily, and the last of
  // the pruners deliberately — it ends in a full corpus rebuild when it deletes
  // anything, so it should run against an already-swept database.
  //
  // ⛔ It never touches a report a case rests on; see `pruneSourcesOlderThan`.
  // Retention that eats what it is retaining is amnesia, not retention.
  if (deps.executionCaseSourcePruner) {
    const pruner = deps.executionCaseSourcePruner;
    deps.backgroundServices.registerInterval({
      name: 'execution-case-sources-prune',
      intervalMs: DAY_MS,
      tick: async () => {
        try {
          await pruner.pruneSourcesOlderThan(
            nowOf() - EXECUTION_CASE_SOURCE_RETENTION_MS,
          );
        } catch {
          // Best-effort — a prune failure must not crash the server.
        }
      },
      fireImmediate: true,
    });
  }

  // D-157 N.8 — the stale-checkpoint retention sweep. Window read live
  // each pass so a Settings change takes effect without restart; the
  // wire `0` collapses to `null` (guard off — garbage collection still
  // runs, mirroring how audit retention's age pass disables while its
  // size pass keeps protecting the quota).
  if (deps.checkpointStore && deps.auditLog) {
    const block = deps.notificationBlock;
    const retention = createCheckpointRetention({
      checkpointStore: deps.checkpointStore,
      auditLog: deps.auditLog,
      ...(block !== undefined && deps.commitStore !== undefined ? { commitStore: deps.commitStore } : {}),
      ...(deps.gatedActionStore !== undefined
        ? { gatedActionStore: deps.gatedActionStore }
        : {}),
      ...(deps.mcpActionStore !== undefined ? { mcpActionStore: deps.mcpActionStore } : {}),
      ...(deps.colleagueAsks !== undefined ? { colleagueAsks: deps.colleagueAsks } : {}),
      ...(deps.chatRunSettledSink !== undefined || deps.runDecisions !== undefined
        ? {
            onRawOpExpired: (checkpoint: Checkpoint) => {
              // D-410 ruling 23, step 23a — the held call's exit: nobody answered in time.
              endHeldCall(deps.runDecisions, {
                chain_id: checkpoint.run_id, ran: false, expired: true,
                execution_source: checkpoint.raw_op?.execution_source,
              });
              const settled = expiredHoldSettlement(checkpoint, nowOf());
              if (settled !== undefined) deps.chatRunSettledSink?.(settled);
            },
          }
        : {}),
      ...(block !== undefined
        ? {
            askHooks: {
              getAsk: (ask_id) => block.getAsk(ask_id),
              cancelAsk: (ask_id) => block.cancelAsk(ask_id),
              listUnresolvedAsks: () => block.listUnresolvedAsks(),
            },
          }
        : {}),
      now: nowOf,
      ...(deps.executionCaseLifecycle || deps.chatRunSettledSink !== undefined || deps.runDecisions !== undefined
        || deps.warehouseBus !== undefined
        ? {
            onExpired: async (entry, checkpoint) => {
              // D-410 ruling 23, step 23a — the expired approval ends the run where nothing published it: its
              // run-outcome event says so, `failed` with nobody having answered, and its exit is kept.
              endHeldRun({
                ...(deps.runDecisions !== undefined ? { runDecisions: deps.runDecisions } : {}),
                ...(deps.warehouseBus !== undefined ? { warehouseBus: deps.warehouseBus } : {}),
                ...(deps.workflows !== undefined ? { workflows: deps.workflows } : {}),
                ...(deps.workflowStates !== undefined ? { workflowStates: deps.workflowStates } : {}),
              }, {
                run_id: entry.run_id, recipe_id: entry.recipe_id, dish_id: entry.dish_id,
                reason: 'nobody_answered', ...(entry.run_mode !== undefined ? { run_mode: entry.run_mode } : {}),
                ...(entry.errors?.[0] !== undefined ? { error: (entry.errors[0] as { message: string }).message } : {}),
                ...startingEmailOf(checkpoint),
              });
              // D-337 slice R — the conversation that started a held recipe run hears that its
              // approval expired, as it hears a held write's (`onRawOpExpired` above).
              if (deps.chatRunSettledSink !== undefined) {
                const settled = expiredRunSettlement(entry, nowOf());
                if (settled !== undefined) deps.chatRunSettledSink(settled);
              }
              const source = entry.execution_source;
              if (
                deps.executionCaseLifecycle === undefined
                || source?.channel !== 'chat'
                || typeof source.chat_session_id !== 'string'
                || typeof source.turn_id !== 'string'
              ) return;
              await deps.executionCaseLifecycle.finalizeTurn({
                session_id: source.chat_session_id,
                turn_id: source.turn_id,
              });
            },
          }
        : {}),
      config: () => {
        let days: number;
        try {
          days = deps.runtimeConfig.get('preflight.stale_after_days') as number;
        } catch {
          days = DEFAULT_STALE_AFTER_DAYS;
        }
        return { staleAfterDays: days === 0 ? null : days };
      },
    });
    deps.backgroundServices.registerInterval({
      name: 'checkpoint-stale-prune',
      intervalMs: HOUR_MS,
      tick: async () => {
        if (deps.isPaused?.() === true) return;
        try {
          const result = await retention.runSafe();
          // ⛔ TELL THE OWNER THEIR APPROVAL EXPIRED. Until this line, the
          // staleness guard was the one place the substrate did work the owner
          // could not see: it cancels the ask (the close-broadcast WITHDRAWS the
          // prompt from every channel), retires the run `'failed'` with
          // `RECIPE_APPROVAL_TIMEOUT`, and deletes the checkpoint. So the card
          // simply VANISHED from the approvals list and the run silently did not
          // happen — recorded in the audit trail, surfaced nowhere. An expiry is
          // the one outcome the owner cannot infer from the absence, because the
          // absence is exactly what an answered ask looks like too.
          //
          // ⚠ ONE notification per PASS, never per row. A sweep that finds
          // fourteen expired holds must not fire fourteen times — that is the
          // shape that makes people mute a channel. The count carries it.
          //
          // The notice reports the expiry. Any fresh decision begins from Runs.
          //
          // Idempotent by construction: a pass expires only rows that crossed
          // the window since the last one and DELETES their checkpoints, so no
          // row can be counted by two passes. Best-effort — a delivery failure
          // must never fail the sweep that already succeeded.
          if (block !== undefined && result !== null && result.expired > 0) {
            const n = result.expired;
            const recoverable = result.recoverable_run_ids ?? [];
            const nextStep = recoverable.length > 0
              ? 'Open Logs to request approval again for an eligible saved step.'
              : 'Re-run the recipe, or ask the AI again, to try again, or raise the window in '
                + 'Settings → Recipes (Pending-approval staleness window).';
            try {
              await block.notify({
                title: `${n} approval${n === 1 ? '' : 's'} expired`,
                text:
                  `${n} pending approval${n === 1 ? '' : 's'} passed the staleness `
                  + `window and ${n === 1 ? 'was' : 'were'} withdrawn, so `
                  + `${n === 1 ? 'its run' : 'their runs'} did not complete. `
                  + nextStep,
                ...(recoverable.length === 1 ? { link_url: `#logs/${encodeURIComponent(recoverable[0]!)}` } : {}),
              });
            } catch {
              // Best-effort delivery; the expiry itself is already durable.
            }
          }
        } catch {
          // Best-effort retention must not reject the timer lifecycle.
        }
      },
      fireImmediate: true,
    });
  }

  // D-210 — the terminal-ask retention sweep. `ask-store.ts` has claimed
  // since D-158 P3 that the store is "small + bounded" and prunes terminal
  // rows on a retention window; there was no such prune and `handled` rows
  // accumulated forever.
  //
  // ⛔ SEQUENCED AFTER the answer-audit row, not before it. Until the block
  // wrote `approval_allow` / `approval_deny`, the ask row was the ONLY
  // record of what the owner was shown, which option they picked, which
  // channel they answered on, and when — no audit row referenced a
  // terminal ask at all. Pruning first would have destroyed that silently.
  // The two land together in this slice for exactly that reason.
  if (deps.notificationBlock) {
    const block = deps.notificationBlock;
    deps.backgroundServices.registerInterval({
      name: 'handled-ask-prune',
      intervalMs: HOUR_MS,
      tick: async () => {
        try {
          await block.pruneHandledAsks(nowOf() - HANDLED_ASK_RETENTION_MS);
        } catch {
          // Best-effort — a prune failure must not crash the server
          // (mirrors the sweeps above).
        }
      },
      fireImmediate: true,
    });
  }
};
