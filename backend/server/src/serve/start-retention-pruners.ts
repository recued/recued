import type { RuntimeConfigStore } from '@recued/config';
import type { NotificationBlock } from '@recued/notification';
import type { AuditLogStore, CheckpointStore, CommitStore } from '@recued/storage';
import type { AuditRetention } from '../audit-retention.js';
import type { BackgroundServiceRegistry } from '../composition/bin/wire-background-services.js';
import { composeRetentionPruners } from '../composition/bin/wire-retention-pruners.js';
import type { S2SPreviewStore } from '../s2s-preview/store.js';
import type { CorrectionEventsStore } from '../storage/correction-events-store.js';
import type {
  ExecutionCaseLifecycle,
} from '../chat-execution-case-tools.js';
import type {
  ExecutionCaseArgumentStore,
} from '../storage/execution-case-argument-store.js';
import type {
  ExecutionCaseCompiler,
} from '../execution-case-compiler.js';
import type { SharedStore } from '../storage/shared-store.js';
import type { ChatInboundTokenStore } from '../storage/chat-inbound-token-store.js';
import type {
  ReceptionManageCredentialStore,
} from '../storage/reception-manage-credential-store.js';
import type {
  ReceptionLookupExpirySweepDeps,
} from '../reception-lookup-expiry-sweep.js';
import type { GatedActionStore } from '../gated-action-store.js';
import type { WebhookDeliveryStore } from '../storage/webhook-delivery-store.js';
import type { EngagementStore } from '../storage/engagement-store.js';
import type { RecuedPlanStore } from '@recued/storage';
import type { RecordsReceiptRetention } from '../records/delivery-receipt-retention.js';
import type { PreapprovalOccurrenceRetention } from '../storage/preapproval-occurrence-retention.js';
import type { CommitSecretsPass } from '../storage/commit-secrets-pass.js';

export interface StartRetentionPrunersOptions {
  readonly backgroundServices: BackgroundServiceRegistry;
  /** D-188 — the stale-approval sweep waits while the owner's pause holds. */
  readonly isPaused?: () => boolean;
  readonly runtimeConfig: RuntimeConfigStore;
  readonly auditRetention: AuditRetention | undefined;
  readonly s2sPreviewStore: S2SPreviewStore | undefined;
  readonly correctionEventsStore: CorrectionEventsStore | undefined;
  readonly mcpRecipeCallbackStore?:
    | Pick<SharedStore, 'list' | 'read' | 'compareAndSet'>
    | undefined;
  readonly mcpRecipeCallbackTokenStore?:
    | Pick<ChatInboundTokenStore, 'getTokenById' | 'drainAuthorityChanges'>
    | undefined;
  /** D-219 — the capture-only argument buffer's age sweep. */
  readonly executionCaseArgumentStore?:
    | Pick<ExecutionCaseArgumentStore, 'pruneOlderThan'>
    | undefined;
  /** D-219 — the source-corpus retention sweep. */
  readonly executionCaseSourcePruner?:
    | Pick<ExecutionCaseCompiler, 'pruneSourcesOlderThan'>
    | undefined;
  /** D-157 N.8 — the stale-checkpoint sweep's stores + the notification
   *  block's ask-state reads. Any absent piece degrades per
   *  `composeRetentionPruners` (missing store skips the registration;
   *  missing block skips prompt bookkeeping only). */
  readonly checkpointStore: CheckpointStore | undefined;
  readonly auditLog: AuditLogStore | undefined;
  readonly commitStore?: CommitStore | undefined;
  readonly gatedActionStore?: GatedActionStore | undefined;
  /** D-329 — an expired raw-op hold settles the AI app's action, and the chat's held write. */
  readonly mcpActionStore?: Pick<import('../mcp-action-store.js').McpActionStore, 'finish'> | undefined;
  readonly chatRunSettledSink?: ((settled: import('../preflight-resumer.js').PreflightRunSettled) => void) | undefined;
  /** 2026-12-25 — the asks a colleague's held calls wait on: one still open keeps its hold, however old. */
  readonly colleagueAsks?: Pick<import('../storage/owner-check-person-store.js').OwnerCheckPersonAskStore, 'waitingFor'> | undefined;
  /** D-410 ruling 23, step 23a — an expired approval ends its knot: its exit, and a held run's run-outcome event. */
  readonly runDecisions?: import('../knot-exits.js').KnotExitStore | undefined;
  readonly warehouseBus?: Pick<import('@recued/warehouse-events').WarehouseEventBus, 'emit'> | undefined;
  /** D-410 ruling 23, step 23b — the workflow an expired held run is a knot of, which its outcome names. */
  readonly workflows?: Pick<import('../storage/workflow-store.js').WorkflowStore, 'knotOf'> | undefined;
  /** D-410 ruling 23, step 23c — each workflow's state: an expired approval's knot, and the hourly sweep. */
  readonly workflowStates?: Pick<import('../workflow-states.js').WorkflowStates, 'knotEnded' | 'sweep'> | undefined;
  readonly executionCaseLifecycle: ExecutionCaseLifecycle | undefined;
  readonly notificationBlock:
    | Pick<
        NotificationBlock,
        'getAsk' | 'listUnresolvedAsks' | 'cancelAsk' | 'pruneHandledAsks' | 'notify'
      >
    | undefined;
  /** D-240 slice 4 — the reception credential store (stamp + the purge that
   *  D-210 shipped without a caller) and the record-completion reader the stamp
   *  needs. Absent ⇒ both passes skip, per `composeRetentionPruners`. */
  readonly receptionCredentialStore?: ReceptionManageCredentialStore | undefined;
  readonly receptionRecordCompletion?:
    | ReceptionLookupExpirySweepDeps['readCompletion']
    | undefined;
  /** D-201 — the webhook delivery store's hourly retention, which had no caller. Absent ⇒ no sweep. */
  readonly webhookDeliveryStore?: Pick<WebhookDeliveryStore, 'pruneBatch'> | undefined;
  /** The engagement ledger's compaction, which had no caller. Absent ⇒ no sweep. */
  readonly engagementLedger?: Pick<EngagementStore, 'compactInboundEventLedger'> | undefined;
  /** D-145 — each RecuedPlan kept for its own `retain_for_days`. Absent ⇒ no sweep. */
  readonly recuedPlanStore?: Pick<RecuedPlanStore, 'list' | 'delete'> | undefined;
  /** D-173 D10 — the cleanup of turned-away Reception requests, off until the owner sets its days. */
  readonly receptionInboxCleanup?: (() => Promise<unknown>) | undefined;
  /** D-403 — the Records outbox's delivery receipts after 30 days; never an event row. Absent ⇒ no pass. */
  readonly recordsReceipts?: Pick<RecordsReceiptRetention, 'pruneBatch'> | undefined;
  /** D-403 — the schedules' and triggers' occurrence ledgers. Absent ⇒ no pass. */
  readonly occurrenceLedgers?: Pick<PreapprovalOccurrenceRetention, 'pruneBatch'> | undefined;
  /** D-443 — the passwords and keys in the run log's older entries, once per server. Absent ⇒ no pass. */
  readonly commitSecrets?: CommitSecretsPass | undefined;
}

export const startRetentionPruners = (
  options: StartRetentionPrunersOptions,
): void => {
  composeRetentionPruners(options);
};
