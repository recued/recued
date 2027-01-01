import { hostname } from 'node:os';

import { withheldValuesOf } from '../situations/values-on-request.js';
import { markPrivateSituationItems } from '../situations/model-projection.js';
import { withBodyNumbers } from '../body-numbers-setting.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createProjectOf } from '../work-row-of.js';
import type { BatchAskRecord, Commit, ExecutionSource } from '@recued/contracts';
import { WORKFLOW_QUIET_SETTING } from '@recued/contracts';
import type { PreflightRunSettled } from '../preflight-resumer.js';
import type { BatchApprovalCoordinator } from '../batch-approval.js';
import type { BridgeSink, Channel, NotificationBlock, RemoteChannel } from '@recued/notification';

import type { CollectionRegistry } from '../collections/registry.js';
import {
  composeExecuteDeps,
} from '../composition/bin/wire-execute-deps.js';
import { createSeededCatalogOperationProfileStore } from '../connection-operation-profile-boot.js';
import { heldCheckpointDetails } from '../ask-card-held-op-details.js';
import { createRecordNowReader } from '../changed-since-written.js';
import { calendarEventApprovalLabel, calendarEventNow } from '../held-calendar-labels.js';
import { calendarsRead } from '../situations/calendars-read.js';
import { resolveArgEditSchema } from '../preflight-arg-schema-resolver.js';
import { buildResolverDeps } from '../composition/bin/wire-reception-inbox-deps.js';
import { createFileRefDescriber, createFileViewResolverFromRegistry } from '../file-view-resolver.js';
import type { ConnectionOperationProfileStore } from '../connection-operation-profile.js';
import {
  createCliReachabilityResolver,
  createCliReachabilityStore,
} from '../storage/cli-reachability-store.js';
import { createGatedReadGrantResolver } from '../read-grant-checker.js';
import { withGuardedTaskMarkDone } from '../work-entity-crud-handler.js';
import {
  composeExecutorConfig,
} from '../composition/bin/wire-executor-config.js';
import { wireReminderDispatchers } from '../composition/bin/wire-reminders.js';
import { scopedCandidatesForChannelSession } from '../chat-forwarded-sender-index.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';
import {
  buildAskLandingAnswerLink,
  buildOwnerSurfaceLink,
} from '../ask-landing-answer-link.js';
import { buildMessengerRemoteChannels } from '../composition/bin/messenger-transport-leaves.js';
import { getMessengerNotificationRefresher } from '../composition/bin/wire-messenger-refresher.js';
import { composeEmailChannel } from '../composition/bin/wire-email-channel.js';
import { createOwnerEmailConnection, createOwnerNotificationConnection, ownerEmailConnectionProblem } from '../composition/bin/owner-email-connection.js';
import { createReminderMailReconciler } from '../reminders/mail-delivery-reconcile.js';
import { createMailSendClaimStore } from '../storage/mail-send-claim-store.js';
import { MAIL_SENDER_CHECK_FIELD, storedSenderCheck, type MailCollection } from '../collections/mail/mail-collection.js';
import { handleMailList } from '../collections/mail/enroll.js';
import { materializeMailBody } from '../mail-body-read-handler.js';
import { listMailFacts } from '../mail-facts/mail-fact-reads.js';
import { createOwnerCheckSourceReader } from '../owner-check-sources.js';
import { createStartingEmailReader } from '../starting-email.js';
import { aiAutomationCaseOfRun } from '../ai-automation/run-case.js';
import { createContactStopListStore } from '../storage/contact-stop-list-store.js';
import { createOwnerCheckAiConfirmer, OWNER_CHECK_AI_CONFIRM_MANIFEST } from '../owner-check-ai-confirm.js';
import { mailFactAiCallThrough, readMailFactAiEmail } from '../mail-facts/ai-pass.js';
import { isAiPaused, isByokAllowedForBackground } from '../housekeeping/trust-store.js';
import { createOwnerCheckPersonMailer } from '../owner-check-person-mail.js';
import { runOwnerCheckRecipe } from '../owner-check-recipe.js';
import { virusScanDepsOf } from '../file-virus-scan.js';
import { describeCommitOperation, type PreflightResumer, type TornSagaSweepResult } from '@recued/gateway';
import type { ServerPreflightResumer } from '../preflight-resumer.js';
import { runTornSagaSweep } from '../saga-server-wiring.js';
import { recipeToolTitle } from '../recipe-tool-name.js';
import { createSellerCustomerAccessLifecycle } from '../seller/customer-access-lifecycle.js';
import {
  runPermanentPassRepairAtBoot,
  type PermanentPassRepairBootResult,
} from '../seller/permanent-pass-repair.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createDataRepairLedger } from '../storage/data-repair-ledger.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { runOccasionTimesOnUtcRepairAtBoot, type OccasionTimesOnUtcBootResult } from '../situations/occasion-times-on-utc.js';
import { gateCallLedgers } from '../storage/automation-gate-ledger-store.js';
import {
  noticeWorkEntityTextDatesRepairAtBoot,
  type WorkEntityTextDatesNoticeResult,
} from '../work-entity-date-repair-notice.js';
import { createAfterUpdateStore, tellAfterUpdateAtBoot } from '../after-update/after-update.js';
import { readOwnerSetup } from '../after-update/owner-setup.js';
import {
  noticeAutoRunSwitchOnAtBoot,
  type AutoRunSwitchOnNoticeResult,
} from '../auto-run-switch-on-notice.js';
import {
  rearmAutoRunTimersAtBoot,
  type AutoRunTimerRearmResult,
} from '../auto-run-timer-rearm.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import type { ContractDefinitionStore } from '../storage/contract-definition-store.js';
import type { ContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import type { CliToolStatus } from '../cli-tool-status.js';
import type { ScheduleHandlerDeps } from '../schedule-handler.js';
import type { ConnectionLookup } from '../housekeeping/reconciliation/vendor-reconciler.js';
import type { ServerExecutorConfig } from '../server-executor.js';
import type { BridgeDispatcher } from '../bridges/dispatcher.js';
import { resolveLlmGatewayRoute } from '../ports/llm-gateway/handler.js';
import { deriveFormSubmissionPiiKeyFromSubDek } from '../ports/reception/form-pii.js';
import { createReceptionSealedVisitorEmailSeam } from '../ports/reception/projection/reception-sealed-visitor-email.js';
import { createFormResponsePromotion } from '../ports/reception/form-response-promotion.js';
import { resolveReceptionInboxFanoutModeFromStore } from '../ports/reception/handlers/trust-footer.js';
import { createPaidDocumentDirectCheckoutReviewAdmission } from '../paid-document-direct-checkout-review-admission.js';
import { emitFormResponseCreatedEvents } from '../form-response-events.js';
import { emitPaidOrderEvent } from '../seller/paid-order-events.js';
import { createScopedWebhookEventReader } from '../webhook-recipe-consumer.js';
import { createWorkflowStates } from '../workflow-states.js';
import {
  deriveBoundCrmMirrorSources,
  liveVendorRegistry,
} from '../connection-convention-families.js';
import type {
  AppContext,
  AppContextChatLateBoundGetters,
} from './compose-app-context.js';
import type {
  CollectionContext,
} from './compose-collection-context.js';
import type {
  StorageContext,
} from './compose-storage-context.js';

export interface ExecutionLateBoundRefs extends AppContextChatLateBoundGetters {
  publishCollectionRegistry: (registry: CollectionRegistry) => void;
  publishExecutorConfig: (config: ServerExecutorConfig) => void;
  publishExecuteDeps: (deps: ExecuteHandlerDeps) => void;
  /** D-193 amendment — chat's `recipe.schedule` is composed before
   *  maintenance constructs the real schedule store. This live ref is
   *  published immediately after maintenance composition so the chat tool
   *  can create schedules without boot-order inversion. (It once fed the
   *  `schedule-recipe` kernel step, retired 2026-10-05.) */
  publishScheduleDeps: (deps: ScheduleHandlerDeps | undefined) => void;
  getScheduleDeps: () => ScheduleHandlerDeps | undefined;
  /** D-169 P0 follow-on — published by the boot site once
   *  `createWebSocketUpgrade` returns and the live bridge dispatcher is
   *  available. The executor's `bridgeDispatcherRef` thunk reads through
   *  this ref so the DOM-runner adapter picks up the live dispatcher on
   *  every call. Stays undefined until publish — DOM ingredient calls
   *  before publish surface `ROLE_RESTRICTION`. */
  publishBridgeDispatcher: (dispatcher: BridgeDispatcher | undefined) => void;
  getBridgeDispatcher: () => BridgeDispatcher | undefined;
  /** D-137 — the chat side's "a run settled LATER" writer.
   *
   *  ⛔ LATE-BOUND FOR THE SAME REASON EVERY REF HERE IS: chat is composed in
   *  the app context and the preflight resumer in the execution context, and
   *  the second cannot name the first at construction time. Threading a
   *  callback through the four composition layers between them would work and
   *  would be four more places to forget it.
   *
   *  ⚠ Absent ⇒ late results simply are not recallable, which is the behaviour
   *  before this — so a boot that never publishes one degrades rather than
   *  breaks. */
  publishRunSettledSink: (sink: RunSettledSink | undefined) => void;
  getRunSettledSink: () => RunSettledSink | undefined;
}

/** D-137 — a held run reached a terminal outcome after the turn that asked for
 *  it had ended. */
export type RunSettledSink = (settled: PreflightRunSettled) => void;

export const createExecutionLateBoundRefs = (): ExecutionLateBoundRefs => {
  let collectionRegistryRef: CollectionRegistry | undefined;
  let executorConfigRef: ServerExecutorConfig | undefined;
  let executeDepsRef: ExecuteHandlerDeps | undefined;
  let scheduleDepsRef: ScheduleHandlerDeps | undefined;
  let bridgeDispatcherRef: BridgeDispatcher | undefined;
  let runSettledSinkRef: RunSettledSink | undefined;

  return {
    getCollectionRegistry: () => collectionRegistryRef,
    getExecutorConfig: () => executorConfigRef,
    getExecuteDeps: () => executeDepsRef,
    getScheduleDeps: () => scheduleDepsRef,
    getBridgeDispatcher: () => bridgeDispatcherRef,
    publishRunSettledSink: (sink) => { runSettledSinkRef = sink; },
    getRunSettledSink: () => runSettledSinkRef,
    publishCollectionRegistry: (registry) => {
      collectionRegistryRef = registry;
    },
    publishExecutorConfig: (config) => {
      executorConfigRef = config;
    },
    publishExecuteDeps: (deps) => {
      executeDepsRef = deps;
    },
    publishScheduleDeps: (deps) => {
      scheduleDepsRef = deps;
    },
    publishBridgeDispatcher: (dispatcher) => {
      bridgeDispatcherRef = dispatcher;
    },
  };
};

export interface ComposeExecutionContextOptions {
  /** D-410 ruling 23, step 23c — the server's settings, for the owner's quiet period before a workflow stalls. Absent:
   *  its default. */
  runtimeConfig?: Pick<import('@recued/config').RuntimeConfigStore, 'get'>;
  storage: Pick<
    StorageContext,
    | 'db'
    | 'manifests'
    | 'recipeStore'
    | 'recordsStore'
    | 'eventBus'
    | 'serverInstanceId'
    | 'auditLog'
    | 'commitStore'
    | 'localMutations'
    | 'checkpointStore'
    | 'mcpActionStore'
    | 'gatedActionStore'
    | 'goalStore'
    | 'writeRuleStore'
    | 'chainEvidenceStore'
    | 'chainRuleStore'
    | 'runRecordLedgerStore'
    | 'payoutLedgerStore'
    | 'opProofStore'
    | 'ownerCheckEvidenceStore'
    | 'ownerCheckTestStore'
    | 'ownerWordLedgerStore'
    | 'automationGateLedgerStore'
    | 'runDecisionStore'
    | 'workflowStore'
    | 'ownerCheckPersonAskStore'
    | 'browserPassStore'
    | 'triggerPreapprovalStore'
    | 'bodyNumbers'
    | 'settledRunResults'
    | 'fileStack'
    | 'workEntityStoreRef'
    // Accepted intake responses are promoted in the shared preflight-resume
    // funnel before any optional downstream reception workflow continues.
    | 'intakeFormSubmissionStoreRef'
    | 'formResponseStoreRef'
    // D-315 — mail facts, read by recipes through `mail-fact-get` / `-list`.
    | 'mailFactStoreRef'
    // D-182 §10 step 8 / R1 (Fix 2) — installed-manifest store so the run-path
    // R1 pre-pass binds pack-composition CRM/acct vendors (`liveVendorRegistry`).
    | 'localManifestStore'
    // Answer links, owner links and seller claims read the server's public
    // address here.
    | 'publicAddress'
    // D-210 Phase C — the `reception_page` singleton carries the owner's
    // global inbox device-fanout mode, read fresh at each preflight raise.
    | 'publicEndpointRegistryStoreRef'
  >;
  app: Pick<
    AppContext,
    | 'llmQuota'
    | 'cacheStore'
    | 'cacheBlobs'
    // D-192 remote byte-fetch — shared `remote` file-read bundle for the
    // recipe `data-file-read` + ai-* multimodal channels.
    | 'getRemoteFileReadDeps'
    | 'llmConfig'
    | 'resolveLlmConfig'
    | 'llmManager'
    | 'connectionStoreRef'
    | 'managedOAuth'
    | 'contractGrantStoreRef'
    | 'connectionCatalogBindingStoreRef'
    | 'contractStoreRef'
    | 'sellerStoreRef'
    | 'sellerOrderStoreRef'
    | 'sellerClaimStoreRef'
    | 'chatInboundTokenStoreRef'
    // D-338 — the messenger channels make a notify to a linked chat a notice in it.
    | 'chatNoticesRef'
    // D-410 slice 3 — the AI automation service behind `core.mail.hand-to-ai-automation`.
    | 'getAiAutomation'
    | 'clientTokensRef'
    | 'keys'
    | 'sharedStoreRef'
    // D-231 — the owner's curated knowledge behind {{data.memory.*}}.
    | 'userMemoryStore'
    | 'memoryRedactionStore'
    | 'contactStoreRef'
    | 'crmRecordMirrorStoreRef'
    // D-336 (spec §52) — an attachment on a held call's ask reads as its file.
    | 'fileMetaStoreRef'
    | 'fileSourceSyncStateRef'
    | 'annotationDeps'
    | 'annotationStoreRef'
    | 'enrichmentStoreRef'
    // D-239 — mail write-back delete cascade.
    | 'enrichmentCascadeRef'
    | 'housekeepingStateRef'
    | 'engagementRateControlStoreRef'
    // D-192 Slice 6c — the boot-singleton work-entity write executor ref, for the
    // create-plan approve dispatcher's `executeCreatePlan`.
    | 'workEntityWriteExecutorRef'
    // D-179 P4 — run-outcome events emit onto the trigger-source bus.
    | 'warehouseBus'
    // D-410 ruling 23, step 23c — a mail fact's thing, read for whether its workflow ended.
    | 'mailFactsRef'
    // D-177 N.11 rule 5 (slice D) — the chat forwarded-sender index for the
    // gateway's scoped-grant candidate lookup.
    | 'chatForwardedSenderIndexRef'
    // D-188 — the master pause flag feeds the op-admission gate's pause-deny.
    | 'serverState'
    | 'goalsRef'
    // D-219 slice 9c — the chat substrate's boot hand-off for the owner-facing
    // execution-case offer. Published here because this composer is where the
    // notification block first exists.
    | 'publishExecutionCaseOfferNotifier'
  > & Partial<Pick<
    AppContext,
    // D-410 ruling 18 — the chat's privacy layer, read when a check's AI confirmation is asked.
    | 'privateAiCall'
    | 'situationAccessRef'
    | 'internalRegistryRef'
    // D-336 slice O's open item — the chat bundle's "a Tier-1 call was held" step.
    | 'tier1HeldRef'
    | 'tier1ApprovedRunRef'
    | 'isVaultUnlocked'
    | 'webhookConsumerStoreRef'
    | 'webhookDeliveryStoreRef'
  >>;
  /** D-163 Slice B — Bridge OS-notification sink. Currently no production
   *  transport exists for sending `BridgeCommand`s for OS notifications
   *  outside D-148 P3 tests; a future slice wires this once the
   *  dispatcher reaches `ws-server`. Until then the Bridge channel's
   *  `deliverNotify` collapses to a silent no-op via the wire helper's
   *  built-in fallback. */
  bridgeSink?: BridgeSink;
  collection: Pick<
    CollectionContext,
    | 'watcherDispatcher'
    | 'collectionRegistry'
    | 'mailCheckerPins'
    | 'notificationDeps'
    | 'calendarStack'
    | 'channelDispatchers'
    | 'workEntityDispatchers'
    | 'situationStore'
    | 'scheduledSituations'
    | 'episodeRuntime'
    | 'querySituation'
    | 'serverTimeZone'
    | 'spheres'
    | 'assetReminders'
    | 'yours'
    | 'inboundFileCollection'
    | 'uploadStagingRegistry'
    | 'supervisionStack'
    // D-348 slice 1 — the app's Forward and its list of an email's files, as recipe reads.
    | 'mailStack'
  >;
  baseVault: Record<string, unknown>;
  lateBound: ExecutionLateBoundRefs;
  env?: Record<string, string | undefined>;
}

export interface ExecutionContext {
  /** D-410 ruling 19 — where the listeners publish the AI's advice on the owner's asks, once they compose it; the
   *  notification block reads it through a getter when an ask is raised or answered. */
  publishAskAdvisor?: (advisor: import('../owner-ask-advice.js').OwnerAskAdvisor | undefined) => void;
  /** D-410 §15.5 (2026-12-17) — where the listeners publish the line a messenger's ask carries (how many more of its
   *  kind wait in Approvals), once they compose the asks' kinds; the block reads it as an ask goes. */
  publishAskMessengerLine?: (line: ((ask_id: string) => Promise<string | undefined>) | undefined) => void;
  /** The line as the block reads it (`askMessengerLine`): the same function, so a composed test reads what a messenger
   *  is sent. */
  askMessengerLine?: (ask_id: string) => Promise<string | undefined>;
  situationAccess?: import('../situations/access.js').SituationAccess;
  executorConfig: ServerExecutorConfig;
  executeDeps: ExecuteHandlerDeps;
  notificationBlock: NotificationBlock | undefined;
  /** What a call is called for the owner, for the questions a restart raises (`describeCommitOperation`). */
  describeCommit?: (commit: Commit) => string | null;
  /** D-287 follow-on — one torn-saga disclosure pass for boot recovery.
   *  Absent when the stores it reads are not all present. */
  sagaSweep?: () => Promise<TornSagaSweepResult>;
  /** D-308 — the one-off repair of the passes D-306's defect left
   *  open-ended, for boot recovery. Absent when a store it writes, or the
   *  notifier it must tell the owner through, is not present. */
  permanentPassRepair?: () => Promise<PermanentPassRepairBootResult>;
  /** The owner's notice for the dates the work-entity store repaired as it
   *  opened. Absent without the notifier and audit log it reports through. */
  workEntityTextDatesNotice?: () => Promise<WorkEntityTextDatesNoticeResult>;
  /** D-407 slice 2 — the one-off move of the appointments kept on UTC to the owner's clock
   *  (`occasion-times-on-utc.ts`), with its notice. Absent without the notifier and audit log it tells the owner through. */
  occasionTimesOnUtcRepair?: () => Promise<OccasionTimesOnUtcBootResult>;
  /** D-319 — the one-time notice naming the recipes on a timer the update
   *  left switched off. Absent without the audit log it writes to or the dish
   *  store it reads; bound without a notifier, it waits and records nothing. */
  autoRunSwitchOnNotice?: () => Promise<AutoRunSwitchOnNoticeResult>;
  /** D-446 — tells the owner once what an update asks of them. Absent without the audit log or the dish store; without a
   *  notifier it waits. */
  afterUpdate?: () => Promise<number>;
  /** D-319 — the one-shot repair giving each recipe's auto-run timer back to
   *  the dish it ran as (`auto-run-timer-rearm.ts`). Bound whenever the notice
   *  is, which reads what it did; boot recovery runs it first. */
  autoRunTimerRearm?: () => AutoRunTimerRearmResult;
  /** Narrow LIVE batch-membership read — see `ExecuteDepsBundle.getBatch`. The
   *  `/ask` landing gates its detail rendering on the CURRENT member count. */
  getBatch:
    | ((batch_id: string) => Promise<Pick<BatchAskRecord,
      'state' | 'current_ask_id' | 'members' | 'answer_option'> | null>)
    | undefined;
  reconcileOpenBatch:
    | BatchApprovalCoordinator['reconcileOpenBatch']
    | undefined;
  /** D-210 Phase C — the DECORATED preflight resumer, surfaced so the Reception
   *  inbox can release a hold that carries no durable ask (notify-mode fanout,
   *  and the pre-existing raise-failed accident). Same instance every other
   *  approval surface uses — see `ExecuteDepsBundle.preflightResumer`. */
  preflightResumer: PreflightResumer | undefined;
  /** D-410 slice 10, part 2 — the go of a call held for its time that nobody stopped, for an automation's Notify first
   *  (`ExecuteDepsBundle.goUnstopped`). */
  goUnstopped: ServerPreflightResumer['goUnstopped'] | undefined;
  /** D-201 Slice 10W — the owner's try again of a held approved webhook run,
   *  for the webhook runner (`ExecuteDepsBundle.continueHeldRun`). */
  continueHeldRun: ServerPreflightResumer['continueHeldRun'] | undefined;
  /** D-201 Slice 10AB — settles a try again the process went during, for the
   *  webhook runner (`ExecuteDepsBundle.settleDiedTryAgain`). */
  settleDiedTryAgain: ServerPreflightResumer['settleDiedTryAgain'] | undefined;
  /** D-201 Slice 10AP — whether an answer's resume of a run is still under
   *  way, for the webhook reconcile (`ExecuteDepsBundle.isResumingRun`). */
  isResumingRun: ServerPreflightResumer['isResumingRun'] | undefined;
  /** D-207 slice 1c — the contract substrate the reception door is minted into, surfaced
   *  so the boot site can hand the SAME instances to the door bind. A second store over
   *  the same table would let the mint write grants the gate cannot see. */
  contractDefinitionStore: ContractDefinitionStore | undefined;
  grantEntryStore: ContractGrantEntryStore | undefined;
  /** D-321 — the tool readiness service the executor checks with, surfaced for
   *  `packs.tool_status` — see `ExecuteDepsBundle.cliToolStatus`. */
  cliToolStatus: CliToolStatus;
  /** D-192 CORE #6 seam 7 (Group D) — the `vendor → RemoteChannel` messenger
   *  registry (slack / telegram / …), built ONCE and surfaced for
   *  `composeInboundAnswerDispatcher`'s `parseInboundReply` seam. These are the
   *  SAME handles the notification block registered in its fan-out array, so the
   *  ask_id correlation map each channel keeps in-memory is the one the inbound
   *  callback maps back through (D-163 lock-step invariant). Empty when
   *  `app.connectionStoreRef` is absent (daemon-only / dbless harness) — no
   *  channels were constructed in that mode. Replaces the per-vendor
   *  `slackChannel` / `telegramChannel` fields. */
  messengerChannels: Record<string, RemoteChannel>;
  /** D-158 P2b — the email `Channel` surfaced for symmetry with the
   *  `messengerChannels` registry (email is a notification channel, not a chat
   *  transport, so it stays a discrete field). Undefined when there is no
   *  connection store (daemon-only / dbless harness) or no mail-rpc
   *  (no send-capable mail collection wired), otherwise the same handle
   *  the block registered. */
  emailChannel: Channel | undefined;
  serverDisplayName: string;
  /** D-165 follow-on — the live operation-profile store the gateway resolves
   *  against (seeded + grant-merged). `composeListeners` wires the
   *  `grant/revoke/listOperationGroup` rpcs to mutate THIS instance. Undefined
   *  when `app.connectionStoreRef` is absent (daemon-only / dbless harness). */
  connectionOperationProfileStore: ConnectionOperationProfileStore | undefined;
  /** D-170 gap #2 live-reconcile — (re)derive ONE connection's operation profile
   *  immediately by name. `composeListeners` threads it into the
   *  `ingredient.install` / `ingredient.uninstall` + `packs.install` /
   *  `packs.uninstall` deps so a composition install/uninstall takes effect at
   *  dispatch at once (not only on the next connect/boot). Backed by the SAME
   *  closure as `connectionOperationProfileStore`. Undefined when that store is. */
  reconcileConnectionProfile: ((connectionName: string) => void) | undefined;
}

const resolveServerDisplayName = (
  env: Record<string, string | undefined>,
): string => env.RECUED_SERVER_NAME ?? hostname() ?? 'recued';

export const composeExecutionContext = async (
  options: ComposeExecutionContextOptions,
): Promise<ExecutionContext> => {
  const {
    storage,
    app,
    collection,
    baseVault,
    lateBound,
    env = process.env,
  } = options;
  // Chat bootstraps before collection / executor / executeDeps. Publish
  // each live handle in boot order so the chat tool getters keep the
  // same late-bound behavior they had in serve-entry.
  lateBound.publishCollectionRegistry(collection.collectionRegistry);
  // 2026-12-25 — read as each call is made: what a commitment, a booking or a calendar event holds now
  // (`changed-since-written.ts`).
  const recordNow = createRecordNowReader(() => storage.workEntityStoreRef,
    (slug, source_id) => calendarEventNow(collection.collectionRegistry, slug, source_id), {
      shared: app.sharedStoreRef,
      records: storage.recordsStore,
      draft: (id, revision, meta) => lateBound.getExecuteDeps()?.mailDraftForApproval?.(id, revision, meta),
    });
  const factContext = storage.workEntityStoreRef && storage.db
    ? (await import('../situations/asset-fact-context.js')).createAssetFactContextReader({ work: storage.workEntityStoreRef,
        snapshot: read => storage.db!.transaction(read)(),
        writers: (await import('../situations/asset-fact-context.js')).assetContextWriters(storage.db,
          actor => storage.recipeStore.get(actor.replace(/^recipe:/u, ''))?.metadata.name ?? 'Observation writer'),
        ...(collection.spheres ? { referenceSphere: ref => collection.spheres!.resolve(ref).sphere } : {}) }) : undefined;
  const situationAccess = app.contractStoreRef && collection.querySituation
    ? (await import('../situations/access.js')).createSituationAccess({ contracts: app.contractStoreRef, query: collection.querySituation,
        ...(collection.spheres ? { spheres: collection.spheres } : {}),
        ...(factContext ? { factContext, fieldVersion: factContext.fieldVersion } : {}),
        ...(collection.episodeRuntime ? { memoryAllowed: cluster => collection.episodeRuntime!.memoryAllowed(cluster) } : {}),
        ...(collection.situationStore ? { measure: (name, value, labels) => { collection.situationStore!.measure(name, value, labels, Date.now()); } } : {}),
        // D-338 — a day a caller names is read on the server's clock unless the chat gives its turn's,
        // and a model is told which items the Agenda keeps private.
        ...(collection.serverTimeZone ? { timeZone: collection.serverTimeZone } : {}),
        // 2026-12-25 — and a read of a time says how current each connected calendar is, as `calendar.search` does.
        calendars: () => calendarsRead(collection.collectionRegistry.list().filter(row => row.platform === 'calendar'), Date.now()),
        // D-339 slice 6 — a Body set to "AI reads the numbers only when you allow it" shows a model's
        // general reads the names of its readings and states, never their values.
        // Slice 12a: and the owner's chats their switch for a Body's numbers.
        ...(storage.workEntityStoreRef ? { withheldValues: (assetId: string, source: ExecutionSource | undefined) =>
          withBodyNumbers(withheldValuesOf(storage.workEntityStoreRef!.readAsset(assetId)), storage.bodyNumbers, source) } : {}),
        ...(collection.scheduledSituations ? { isPrivate: item => collection.scheduledSituations!.isPrivateItem(item),
          // D-339 slice 6 — except to a stream's own suggestions while it includes private items.
          showsWithheldValues: source => collection.scheduledSituations!.showsWithheldValues(source),
          // D-342 §5 — and the Agenda suggestions' own run reads the owner's pursuits.
          readsPursuits: source => collection.scheduledSituations!.readsPursuits(source),
          // D-343 slice 4 — a reply to the evening notice lists the pursuits it asked about.
          eveningPursuits: () => collection.scheduledSituations!.eveningPursuits(),
          // 2026-12-27 (D-343 §10.67) — and until it asks, the day of the morning's notice goes on.
          closeDayAt: () => collection.scheduledSituations!.closeDayAt(),
          // 2026-11-30 — and every pursuit still worked toward, with its progress, for a record to cite.
          closingPursuits: (day) => collection.scheduledSituations!.closingPursuits(day),
          // 2026-12-07 (D-343 §10.43) — and the owner's open tasks that are not the day's, for a record of one done early.
          closingTasks: (day) => collection.scheduledSituations!.closingTasks(day),
          // 2026-12-13 (D-342 §77) — and how a pursuit a close listed ended, once it ends while the close is open.
          endedPursuits: (ids) => collection.scheduledSituations!.endedPursuits(ids),
          // D-340 slice 5 — and names the private items a quoted stream named.
          namesPrivateIn: title => collection.scheduledSituations!.namesPrivateIn(title),
          // D-340 slice 4 — and the suggestions' own run takes its own tool rounds.
          toolRoundCap: source => collection.scheduledSituations!.suggestionsToolRounds(source),
          // 2026-11-30 — and opens fresh, listing only the reads it uses.
          runStartsFresh: source => collection.scheduledSituations!.suggestionsStartFresh(source),
          runTools: source => collection.scheduledSituations!.suggestionsRunTools(source),
          // 2026-11-30 — and waits out a short pause of its AI source, the stream counting the wait.
          runPauseWait: source => collection.scheduledSituations!.suggestionsPauseWait(source),
          // 2026-12-12 (D-342 §68) — and says when each model call starts, the stream counting a call in progress.
          runModelCall: source => collection.scheduledSituations!.suggestionsModelCall(source) } : {}),
        isVaultUnlocked: app.isVaultUnlocked ?? (() => false) }) : undefined;
  if (app.situationAccessRef) app.situationAccessRef.current = situationAccess;
  if (situationAccess) collection.scheduledSituations?.bindAccess(situationAccess);
  collection.episodeRuntime?.bindMemory(app.userMemoryStore);

  // D-316 amendment — the chat's whole-warehouse known-value matcher, lent to a
  // recipe's own `content` PII tags: the same builder and the same three sources
  // the chat egress uses (`wire-chat-orchestrator`), the vendor registry LIVE so a
  // pack CRM's mirrored contacts are matched too. Each call reads the warehouse;
  // the PII functions call it only for a step that tags present content.
  const piiKnownValues = createContactKnownValueIndexBuilder(
    () => app.contactStoreRef,
    () => app.crmRecordMirrorStoreRef,
    () => liveVendorRegistry(storage.localManifestStore),
  );

  // D-234 § 234.3 — resolve at delivery time. A deep link opens the
  // webclient at `<base>/#…`, so it needs an address whose root lands there.
  const ownerSurfaceLink = (recipe_id: string): string | undefined =>
    buildOwnerSurfaceLink(storage.publicAddress.baseUrl('root'))?.(recipe_id);

  const executorConfig = await composeExecutorConfig({
    // D-407 slice 3 (I4) — a recipe's or an MCP app's read is a model's copy too: an item the Agenda keeps
    // private says so, as in the chat's.
    ...(situationAccess ? { situationQuery: async (input, source, reservation) => markPrivateSituationItems(
      await situationAccess.read(input, source, undefined, undefined, { reservation }), item => situationAccess.isPrivate(item)), situationAccess } : {}),
    piiKnownValues,
    // D-234 § 234.4 — the inbound peer door needs the notification block, which
    // is composed after this config. Same late-binding seam the container-pick
    // and saga wirings use. ⚠ `lateBound` already publishes this exact getter,
    // so there is no second ref and one place where execute deps become visible.
    getExecuteDeps: () => lateBound.getExecuteDeps(),
    getApprovalWorkflowExecuteDeps: () => lateBound.getExecuteDeps(),
    // D-216 — the same CAS byte reader the cli `input_materialize` path
    // uses, so a `connection.api` op declaring `bind.upload` can send a file.
    ...(collection.inboundFileCollection
      ? { readFileBytes: (id: string) => collection.inboundFileCollection!.readBytes(id) }
      : {}),
    // D-217 — the adapter owns a chunked upload's whole staging lifecycle:
    // stage before the walk, read one range per APPEND, dispose in a `finally`.
    // All three come from the SAME registry.
    //
    // ⛔ Staging is HERE, not in the engine, and that is a correctness
    // requirement. The engine used to stage and put the token on the dispatch
    // input; the action-identity hash covers that input, so a per-attempt token
    // meant a fresh `canonical_payload_hash` every run and no D-177 grant could
    // ever match an honest repeat. It failed CLOSED — re-asking every upload —
    // which is why nothing surfaced it. The wire names the file; this stages
    // it, below the commit boundary, for exactly the walk's duration.
    ...(collection.uploadStagingRegistry
      ? {
          readUploadChunk: (token: string, offset: number, length: number) =>
            collection.uploadStagingRegistry!.read(token, offset, length),
          uploadStaging: {
            stage: async (input: {
              file_ref: string;
              expect_sha256?: string;
              max_bytes: number;
            }) => {
              const staged = await collection.uploadStagingRegistry!.stage(input);
              return { token: staged.token, size_bytes: staged.size_bytes };
            },
            dispose: (token: string) => collection.uploadStagingRegistry!.dispose(token),
          },
        }
      : {}),
    manifests: storage.manifests,
    baseVault,
    llmQuota: app.llmQuota,
    cacheStore: app.cacheStore,
    cacheBlobs: app.cacheBlobs,
    serverInstanceId: storage.serverInstanceId,
    // D-417 slice 2 — `core.storage.file.describe` / `core.mail.file-compose` read one stored file through the view the
    // app and Chat read. Built per call: the file stores are assigned after this composer runs.
    storedFiles: () => ({
      views: createFileViewResolverFromRegistry(
        collection.collectionRegistry, app.fileMetaStoreRef, app.fileSourceSyncStateRef,
      ),
      rootId: (id: string) => collection.inboundFileCollection?.attachmentLifecycle?.rootId(id) ?? id,
    }),
    // D-417 — `core.storage.file.scan` runs the scan recipes installed here, through these very runs once they exist.
    virusScan: () => {
      const executeDeps = lateBound.getExecuteDeps();
      return executeDeps !== undefined && collection.inboundFileCollection !== undefined
        ? virusScanDepsOf(executeDeps, collection.inboundFileCollection) : undefined;
    },
    // D-348 slice 1 — `core.mail.forward-compose` / `core.mail.attachments-read` read an email as the app's
    // Forward and its attachment list do (`collection.mail.message.get` / `.attachments`), from the same deps.
    ...(collection.mailStack ? (() => {
      const mailStack = collection.mailStack;
      const getIncarnation = (slug: string): string | null => mailStack.instances.getIncarnation?.('mail', slug) ?? null;
      return {
        mailMessageReads: {
          message: {
            getCollection: (slug: string) => collection.collectionRegistry.get('mail', slug) as MailCollection | undefined,
            listMailInstances: () => handleMailList(mailStack.enrollDeps),
            getIncarnation,
            ...(app.cacheBlobs ? { blobs: app.cacheBlobs } : {}),
            isPaused: () => app.serverState?.isPaused() ?? false,
          },
          attachments: {
            registry: collection.collectionRegistry,
            ...(app.annotationStoreRef ? { annotations: app.annotationStoreRef } : {}),
            ...(app.cacheBlobs ? { blobs: app.cacheBlobs } : {}),
            getIncarnation,
          },
        },
      };
    })() : {}),
    watcherDispatcher: collection.watcherDispatcher,
    collectionRegistry: collection.collectionRegistry,
    // D-192 remote byte-fetch — the recipe `data-file-read` + ai-* multimodal
    // channels resolve a `file:remote:*` id through the shared bundle.
    getRemoteFileReadDeps: app.getRemoteFileReadDeps,
    sellerStore: app.sellerStoreRef,
    sellerOrderStore: app.sellerOrderStoreRef,
    contractStore: app.contractStoreRef,
    inboundTokenStore: app.chatInboundTokenStoreRef,
    sellerClaimStore: app.sellerClaimStoreRef,
    // ⚠ A HANDED-OUT address, never the probe-ranked one: a claim gives the
    // customer an MCP / gateway URL to keep (and the claim support keeps its
    // first answer for the life of the process). Kept from its first use; the
    // owner moves it on the Hostnames screen.
    getSellerPublicBaseUrl: () => {
      const publicBaseUrl = storage.publicAddress.handOut('customer_access').base_url;
      if (publicBaseUrl === null) {
        throw new Error('seller customer claim public base URL is unavailable');
      }
      return publicBaseUrl;
    },
    llmConfig: app.llmConfig,
    resolveLlmConfig: app.resolveLlmConfig,
    llmManager: app.llmManager,
    connectionStore: app.connectionStoreRef,
    ...(app.managedOAuth ? { managedOAuthFetch: app.managedOAuth.fetch } : {}),
    auditLog: storage.auditLog,
    keys: app.keys,
    connectionNotificationDeps: collection.notificationDeps,
    fileStack: storage.fileStack,
    calendarStack: collection.calendarStack,
    sharedStore: app.sharedStoreRef,
    formResponseStore: storage.formResponseStoreRef,
    mailFactStore: storage.mailFactStoreRef,
    // D-210 Phase C (§4b) — the resolved-pointer write-back on approve-resume.
    ...(storage.intakeFormSubmissionStoreRef
      ? { intakeFormSubmissionStore: storage.intakeFormSubmissionStoreRef }
      : {}),
    webhookEventReader: app.webhookConsumerStoreRef && app.webhookDeliveryStoreRef
      ? createScopedWebhookEventReader(
          app.webhookConsumerStoreRef,
          app.webhookDeliveryStoreRef,
        )
      : undefined,
    contactStore: app.contactStoreRef,
    businessContextWorkEntityStore: storage.workEntityStoreRef,
    businessContextCrmMirrorStore: app.crmRecordMirrorStoreRef,
    getBoundCrmSources: () => deriveBoundCrmMirrorSources(
      'deal',
      app.connectionStoreRef,
      liveVendorRegistry(storage.localManifestStore),
    ),
    annotationDeps: app.annotationDeps,
    db: storage.db,
    annotationStore: app.annotationStoreRef,
    enrichmentStore: app.enrichmentStoreRef,
    // D-239 — the mail write-back's delete path cascades through the same
    // engine `collection.deleteRecord` uses, so it needs the same ref
    // `compose-listeners` already hands that rpc.
    enrichmentCascade: app.enrichmentCascadeRef,
    // D-187 AMENDMENT — the per-(bound contract) read-grant resolver (wraps the real
    // contract store; no SQL at construction; gates to standing policy contracts) for the
    // recipe-channel enrichment-list + timeline-read dispatchers.
    readGrantResolver: app.contractStoreRef
      ? createGatedReadGrantResolver(app.contractStoreRef)
      : undefined,
    notificationChannelDispatchers: collection.channelDispatchers,
    // A recipe's notice is signed with its name, as the owner knows it (2026-12-24).
    notificationRecipeName: (recipe_id: string) => storage.recipeStore.get(recipe_id)?.metadata?.name,
    ownerSurfaceLink,
    housekeepingState: app.housekeepingStateRef,
    engagementRateControlStore: app.engagementRateControlStoreRef,
    // ⛔ THE KERNEL GETS THE GUARDED SET. `wire-executor-config` spreads this
    // straight into `KernelDispatchers`, so the `task-mark-done` ingredient —
    // every recipe that completes a task — used to hold the raw dispatcher:
    // no per-task lock, and `completed_at` re-stamped on a repeat.
    workEntityDispatchers: withGuardedTaskMarkDone(
      collection.workEntityDispatchers,
      storage.workEntityStoreRef,
    ),
    // D-324 — the owner's reminders (`core.reminder.*`), their own store.
    ...(storage.db ? { reminderDispatchers: wireReminderDispatchers({ db: storage.db }) } : {}),
    // D-173 P1-dispatch — the reception projection's local materialize deps.
    // The SAME per-pair work-entity store + contact path `composeListeners`
    // binds its inbox-side `projectReception` effect over (R2 INT-3), so the
    // gate-held catalog op (re-dispatched on approve-resume) materialises
    // through the identical Source-routed write path.
    receptionProjectionWorkEntityStore: storage.workEntityStoreRef,
    ...(storage.recordsStore ? { recordsStore: storage.recordsStore } : {}),
    receptionProjectionContactDeps: app.contactStoreRef
      ? { store: app.contactStoreRef }
      : undefined,
    // D-173 P4.3 — pair with `calendarStack` to build the intake-only local
    // calendar-event create seam.
    // D-210 A.8 slice 4b-ii — the merged store; a booking is a
    // `reception_form_submission` row with a slot.
    receptionProjectionBookingStore: storage.intakeFormSubmissionStoreRef,
    // D-210 — the canonical scheduling booking mint. Same sealed submission
    // store as the projection above, threaded separately because it also opens
    // the reservation's protected slot and visitor provenance.
    receptionBookingMintStore: storage.workEntityStoreRef,
    receptionEndpointRegistryStore: storage.publicEndpointRegistryStoreRef,
    // D-210 WS3 — the `contact` branch's sealed-email resolver. An intake
    // targeting a contact carries NO email in its held payload (the address
    // must not enter step state), so the projection resolves it here from the
    // submission id in its provenance. Built where the submission store and
    // the form-PII key already meet — the same pair the approve-time promotion
    // uses. Absent (no store / no KeyManager) ⇒ an intake→contact projection
    // fail-closes rather than writing an unkeyed identity.
    resolveSealedVisitorEmail:
      storage.intakeFormSubmissionStoreRef && app.keys
        ? createReceptionSealedVisitorEmailSeam({
            submissionStore: storage.intakeFormSubmissionStoreRef,
            getFormSubmissionPiiKey: () =>
              deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception')),
          })
        : undefined,
    // D-210 §7 — the booking-PII key source for the `notify-booking-visitor`
    // dispatcher's server-side open of the sealed visitor email. Same
    // derivation as `getFormSubmissionPiiKey` below (the reception sub-DEK);
    // `undefined` when the FileVault has no KeyManager, and the dispatcher
    // then stays unwired.
    // ⚠ D-210 A.8 slice 4b-ii — the FORM key, derived from the SAME reception
    // sub-DEK but under a different HKDF info label. A booking row is a
    // `reception_form_submission` row and its readers open with the form key;
    // handing the booking key here would decrypt nothing (`booking-blob.ts`).
    getFormSubmissionPiiKey: app.keys
      ? () => deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception'))
      : undefined,
    // D-169 P0 follow-on — late-bound bridge dispatcher accessor. The
    // executor builds before `createWebSocketUpgrade` returns; the boot
    // site publishes the live dispatcher onto `lateBound` post-WS-build.
    // Reads through the ref every call so the DOM-runner sees the live
    // handle without needing the executor to be rebuilt.
    getBridgeDispatcher: lateBound.getBridgeDispatcher,
    // D-410 slice 3 — the AI automation service, bound by the listeners once the mail work composes.
    getAiAutomation: () => app.getAiAutomation?.(),
  });
  lateBound.publishExecutorConfig(executorConfig);

  const serverDisplayName = resolveServerDisplayName(env);
  // D-192 CORE #6 seam 7 (Group D) — pre-build the `vendor → RemoteChannel`
  // messenger registry ONCE (slack / telegram / … from the messenger-vendor
  // registry + the transport/recipient leaves), and thread that ONE map to both
  // the notification block (fan-out array) and the inbound-answer dispatcher
  // (parseInboundReply), so `closeAsk` and `parseInboundReply` act on the same
  // instances (D-163 lock-step invariant). Each channel's `resolveCredential`
  // re-reads `keys.state()` per dispatch, so a mid-process unlock transparently
  // switches decode paths (see `composeRemoteChannel` for the rationale). Empty
  // when there is no connection store (daemon-only / dbless harness).
  // D-238 — HOISTED above the registry below. A `landing-page` channel composes
  // its OWN answer affordance at `deliverAsk` time (`withAnswerLink` skips it so
  // the URL is not appended twice), so the builder has to exist before the
  // channels do. It answers nothing while the server has no public address for
  // `/ask`, and the ask then carries the typed-reply hint alone.
  //
  // ⛔ Resolved PER ASK, no longer once at boot from `RECUED_PUBLIC_BASE_URL`:
  // a Pro server without the variable sent every ask without its link, and an
  // address that appears later (a certificate lands, a path is made Public)
  // was not used until a restart.
  const askAnswerLink = (ask_id: string, via?: string): string | undefined =>
    buildAskLandingAnswerLink(storage.publicAddress.baseUrl('ask'))?.(ask_id, via);

  const messengerChannels: Record<string, RemoteChannel> = app.connectionStoreRef
    ? buildMessengerRemoteChannels({
        connectionStore: app.connectionStoreRef,
        ...(app.keys ? { keys: app.keys } : {}),
        answerLink: askAnswerLink,
        // D-238 — the process-shared refresher (memoized per connection store),
        // so an expiring Graph credential is renewed before the send path reads
        // it. The SAME instance reaches the ingress supervisor, which is what
        // keeps single-flight covering both.
        refreshAuth: getMessengerNotificationRefresher({
          connectionStore: app.connectionStoreRef,
          ...(app.keys ? { keys: app.keys } : {}),
          onFailure: (failure) => {
            console.warn(
              `[messenger-refresh] ${failure.vendor}: ${failure.reason} — ${failure.detail}`,
            );
          },
        }),
        // D-158 amendment 2026-10-20 — a plain notify or ask goes through the
        // connection the owner chose for the channel, as email's does.
        ...(storage.db ? { plainConnection: (vendor: string) => createOwnerNotificationConnection(storage.db!, app.connectionStoreRef!, vendor) } : {}),
        // D-158 P3 — what each channel sent outlives a restart.
        ...(storage.db ? { db: storage.db } : {}),
        // D-338 — the chat is composed first, so its notice recorder is ready here.
        ...(app.chatNoticesRef ? { notices: app.chatNoticesRef } : {}),
      })
    : {};
  // D-158 P2b email-adapter slice — OUTBOUND server-wiring for the
  // `channels/email.ts` leaf. Unlike Slack/Telegram it is not a
  // transport-backed `RemoteChannel`; it reuses the SAME `mailRpc`
  // (`handleCollectionMailSend`) the D-127 `connection.notification.email`
  // subhandler already wired (`collection.notificationDeps.mailRpc`), so
  // there is no second mail-send closure. Requires both a connection store
  // (to resolve the `connection.notification.email` record) and a mail rpc
  // (a send-capable mail collection); absent either ⇒ undefined, and the
  // readiness probe keeps the email Settings row `not_ready`.
  const emailMailRpc = collection.notificationDeps?.mailRpc;
  // D-158 P2b-ii — the one-click `answerLink` rides ONLY on a publicly-
  // reachable server: with no public address for `/ask` it answers nothing,
  // and the ask stays text-only (answerable on `ui` + by reply). The
  // `/ask/<ask_id>` route serves the landing page (mounted in
  // `composeListeners`). (Hoisted above the messenger channel registry — see
  // there.)
  const emailChannel = app.connectionStoreRef && emailMailRpc
    ? composeEmailChannel({
        connectionStore: app.connectionStoreRef,
        mailRpc: emailMailRpc,
        mailboxAddress: slug => (collection.collectionRegistry.get('mail', slug) as MailCollection | undefined)?.accountEmail,
        ...(storage.db ? { ownerConnection: createOwnerEmailConnection(storage.db, app.connectionStoreRef), ownerConnectionProblem: ownerEmailConnectionProblem } : {}),
        ...(storage.db ? { reconcileEmailAttempt: createReminderMailReconciler({ claims: createMailSendClaimStore(storage.db),
          mailbox: slug => {
            const mailbox = collection.collectionRegistry.get('mail', slug);
            return mailbox && 'lookupSentByReconciliationId' in mailbox && typeof mailbox.lookupSentByReconciliationId === 'function'
              ? mailbox as MailCollection : undefined;
          },
        }) } : {}),
        answerLink: askAnswerLink,
        // D-158 P3 — which asks it emailed outlives a restart.
        ...(storage.db ? { db: storage.db } : {}),
      })
    : undefined;
  // D-165 — boot-seed the catalog operation-profile store for enrolled
  // catalog-vendor connections (HubSpot + Salesforce; read-tier auto-granted;
  // write+ stays OFF until an explicit group grant). D-165 follow-on: MERGE
  // durable operation-group grants so a granted write group survives the re-seed
  // a token-refresh upsert triggers. Hoisted out of the deps literal so the SAME instance is shared
  // between the gateway (executeDeps.connectionOperationProfiles) and the grant
  // rpcs (connectionDeps.operationGrants.profileStore, via the returned
  // context) — a grant must mutate the very profile the gateway resolves.
  const seededOperationProfiles = app.connectionStoreRef
    ? createSeededCatalogOperationProfileStore({
        connectionStore: app.connectionStoreRef,
        getManifest: (slug) => executorConfig.manifests.get(slug),
        ...(app.contractGrantStoreRef
          ? { contractGrantStore: app.contractGrantStoreRef }
          : {}),
        // D-170 gap #2 — seed local composition-catalog connections too (their
        // catalog resolves via the binding, not config.vendor).
        ...(app.connectionCatalogBindingStoreRef
          ? { connectionCatalogBindingStore: app.connectionCatalogBindingStoreRef }
          : {}),
      })
    : undefined;
  const connectionOperationProfileStore = seededOperationProfiles?.profileStore;
  // D-182 §7.2 — the per-contract cli reachability resolver, the AUTHORITATIVE
  // `cli` authorization source (increment 3). A `cli` catalog op authorizes
  // against a per-(principal × cli-ingredient × risk_tier) allowlist
  // (`contract.cli_reachability`, absent ⇒ denied), NOT a connection profile, so
  // a connection-less by-value cli pack never hits `no_connection_profile`.
  // Built from the SAME local `contract.*` store the `cli.reachability.*` grid
  // rpc writes, so a freshly-granted cell authorizes the next dispatch with no
  // reseed. Absent contract store (dbless) ⇒ undefined ⇒ cli ops fail closed
  // `cli_reachability_disabled` (reachability defaults OFF).
  const cliReachabilityResolver = app.contractStoreRef
    ? createCliReachabilityResolver(createCliReachabilityStore(app.contractStoreRef))
    : undefined;
  // D-170 gap #2 live-reconcile — the install/uninstall rpc deps drive this to
  // (re)derive a bound connection's profile the moment a composition installs /
  // uninstalls (the upsert observer alone fires only on a connection-row change, so
  // a connect-BEFORE-install would otherwise wait for the next reconnect/boot).
  const reconcileConnectionProfile = seededOperationProfiles?.reconcileConnectionProfile;
  // D-177 N.11 rule 5 (slice D) — narrowed const so the closure below
  // captures the index non-undefined (the conditional spread alone would
  // not narrow the `app` property access inside the lambda).
  const forwardedSenderIndex = app.chatForwardedSenderIndexRef;
  // D-196 R2 — approval resume must prove the CURRENT configured model route,
  // not the route that existed when the model first raised the held tool call.
  // Match the public LLM gateway's live-config preference and fail closed on a
  // locked/unreadable manager or unavailable slot/pool.
  const isLlmGatewayRouteReady = (): boolean => {
    let config = app.llmConfig;
    try {
      config = app.llmManager?.getConfig() ?? app.llmConfig;
    } catch {
      return false;
    }
    return config !== undefined
      && resolveLlmGatewayRoute(config, { quota: app.llmQuota }).ok;
  };
  // Canonical intake acceptance sits on the shared resumer rather than the
  // Inbox RPC: approvals from Inbox, the global queue, a batch, or boot
  // recovery all pass here. The hook is present whenever the audit anchor is
  // available. Missing stores / key material are carried as absent deps so an
  // actual intake approval fails closed, while unrelated approvals remain a
  // strict no-op.
  const beforePreflightResume = storage.auditLog
    ? createFormResponsePromotion({
        auditLog: storage.auditLog,
        ...(storage.gatedActionStore
          ? { gatedActionStore: storage.gatedActionStore }
          : {}),
        ...(storage.intakeFormSubmissionStoreRef
          ? { submissionStore: storage.intakeFormSubmissionStoreRef }
          : {}),
        ...(storage.formResponseStoreRef
          ? { formResponseStore: storage.formResponseStoreRef }
          : {}),
        onCreated: (response) => emitFormResponseCreatedEvents({
          realtimeBus: storage.eventBus,
          warehouseBus: app.warehouseBus,
        }, response),
        ...(app.keys
          ? {
              getFormSubmissionPiiKey: () =>
                deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception')),
            }
          : {}),
        ...(app.sharedStoreRef
          ? {
              admitPaidDirectCheckoutReview:
                createPaidDocumentDirectCheckoutReviewAdmission(app.sharedStoreRef),
            }
          : {}),
      })
    : undefined;
  // D-410 ruling 16, part 5 — a check's recipe runs through the deps it is part of, bound once they exist.
  let executeDepsForChecks: ExecuteHandlerDeps | undefined;
  // D-410 ruling 23, step 23c — each workflow's state, and what ends it: checked as a knot ends (the runs), as a record
  // changes inside a workflow or outside one (the warehouse bus, below), as the owner closes one, and by the hourly
  // sweep (`wire-retention-pruners.ts`).
  const mailFactsRef = app.mailFactsRef;
  const workflowStates = createWorkflowStates({
    workflows: storage.workflowStore,
    records: {
      ...(storage.workEntityStoreRef !== undefined ? { work: storage.workEntityStoreRef } : {}),
      ...(storage.recordsStore !== undefined ? { records: storage.recordsStore } : {}),
      ...(app.crmRecordMirrorStoreRef !== undefined ? { vendorMirror: app.crmRecordMirrorStoreRef } : {}),
      // Read through its ref: the mail facts publish it later. Unpublished, a thing is not known yet.
      ...(mailFactsRef !== undefined ? { mailFacts: { read: (thing_id: string) => {
        if (mailFactsRef.current === undefined) throw new Error('mail facts are not up yet');
        return mailFactsRef.current.read(thing_id);
      } } } : {}),
      ...(storage.mailFactStoreRef !== undefined ? { mailFactThings: storage.mailFactStoreRef } : {}),
    },
    auditLog: storage.auditLog,
    ...(options.runtimeConfig !== undefined
      ? { quietAfterHours: () => options.runtimeConfig!.get(WORKFLOW_QUIET_SETTING) as number } : {}),
  });
  app.warehouseBus?.subscribe('data.**', (event) => { void workflowStates.recordChanged(event); });
  // D-196 §4.7 — a paid order starts the recipe that gives what was bought.
  app.sellerOrderStoreRef?.onPaid((order) => emitPaidOrderEvent(app.warehouseBus, order));
  // D-410 ruling 19 — the AI's advice on the owner's asks, published by the listeners (`publishAskAdvisor`).
  let askAdvisorRef: import('../owner-ask-advice.js').OwnerAskAdvisor | undefined;
  // D-410 §15.5 (2026-12-17) — the line a messenger's ask carries, published by the listeners
  // (`publishAskMessengerLine`). Unpublished, no ask carries one.
  let askMessengerLineRef: ((ask_id: string) => Promise<string | undefined>) | undefined;
  const askMessengerLine = async (ask_id: string): Promise<string | undefined> => askMessengerLineRef?.(ask_id);
  const executeDepsBundle = composeExecuteDeps({
    getAskAdvisor: () => askAdvisorRef,
    ...(app.isVaultUnlocked ? { isVaultUnlocked: app.isVaultUnlocked } : {}),
    // D-137 — the late-bound chat sink for a run that settles after its turn.
    // Read through the refs bag, so it resolves whenever chat published it.
    getRunSettledSink: () => lateBound.getRunSettledSink(),
    // D-329 — the registry a held Tier-1 tool call resumes through.
    tier1Registry: () => app.internalRegistryRef,
    // D-336 slice O's open item — a held save marks the earlier saves of its fact still waiting.
    onTier1Held: async (call) => { await app.tier1HeldRef?.(call); },
    // A held Tier-1 call, approved, runs under its proposal's reviewed change (chat's, once built).
    runApprovedTier1Write: (call, dispatch) =>
      (app.tier1ApprovedRunRef !== undefined ? app.tier1ApprovedRunRef(call, dispatch) : dispatch()),
    // The page that started a held run reads its result from here once the
    // approval lets it finish (`execution.get`).
    settledRunResults: storage.settledRunResults,
    // D-210 A.8 slice 3d — the SAME builder the email channel got above: one
    // public-address decision, so a deployment can never end up with a link on
    // one surface and not the other.
    askAnswerLink,
    askMessengerLine,
    // D-234 § 234.3 — same resolver, same reason.
    ownerSurfaceLink,
    ownerAppAddress: () => storage.publicAddress.baseUrl('root'),
    recipeStore: storage.recipeStore,
    recordsStore: storage.recordsStore,
    readMailBody: (record) => (app.cacheBlobs ? materializeMailBody(record, app.cacheBlobs) : Promise.resolve(record.body_inline ?? null)),
    executorConfig,
    baseVault,
    serverInstanceId: storage.serverInstanceId,
    serverDisplayName,
    eventBus: storage.eventBus,
    // D-179 P4 — run-outcome trigger-source events emit onto the same
    // warehouse bus the event-trigger dispatcher subscribes.
    warehouseBus: app.warehouseBus,
    auditLog: storage.auditLog,
    sharedStore: app.sharedStoreRef,
    // D-231 — `{{data.memory.*}}`; undefined on db-less paths.
    userMemoryStore: app.userMemoryStore,
    // D-198 §10 — so a forgotten memory resolves absent to recipes too.
    memoryRedactionStore: app.memoryRedactionStore,
    db: storage.db,
    enrichmentStore: app.enrichmentStoreRef,
    commitStore: storage.commitStore,
    ...(storage.localMutations ? { localMutations: storage.localMutations } : {}),
    checkpointStore: storage.checkpointStore,
    mcpActionStore: storage.mcpActionStore,
    gatedActionStore: storage.gatedActionStore,
    writeRules: storage.writeRuleStore,
    chainEvidence: storage.chainEvidenceStore,
    chainRules: storage.chainRuleStore,
    // D-410 slice 2 — which records each run nobody watched made or changed.
    runRecordLedger: storage.runRecordLedgerStore,
    payoutLedger: storage.payoutLedgerStore,
    // D-410 slice 9, part 2 — each op's proof, which a lift on evidence holds on.
    opProofs: storage.opProofStore,
    // D-410 ruling 16 — the evidence the owner's own checks vouched with, each piece once.
    ownerCheckEvidence: storage.ownerCheckEvidenceStore,
    // D-410 ruling 16, part 3 — and their tests: only a tested check vouches.
    ownerCheckTests: storage.ownerCheckTestStore,
    // D-410 slice 9, piece 3 — and the actions that ran on the owner's word, kept from each call's audit. D-410 slice
    // 10 — and each AI automation's calls its checks refused or that ran on the owner's word, for its digest.
    ownerWordLedger: gateCallLedgers(storage.ownerWordLedgerStore, storage.automationGateLedgerStore),
    // D-410 ruling 22, step 3a — and who let each held action of a chain through.
    runDecisions: storage.runDecisionStore,
    // D-410 ruling 23, step 23b — and the workflows runs are knots of.
    workflows: storage.workflowStore,
    // D-410 ruling 23, step 23c — and their states.
    workflowStates,
    // A project an AI names by the long id it searched for is the one the forms hold by its own.
    ...(storage.workEntityStoreRef ? { projectOf: createProjectOf(createWorkEntityResolver(storage.workEntityStoreRef)) } : {}),
    // D-410 ruling 16, part 5c — and a colleague's yes: the asks a run waits on, and their answers, which the gate reads.
    ownerCheckPersonAsks: storage.ownerCheckPersonAskStore,
    // D-410 ruling 16, part 5c-2 — emailed to each colleague, from the mailbox the owner's own asks go out from.
    ...(emailMailRpc !== undefined && app.connectionStoreRef !== undefined && storage.db !== undefined
      ? ((mailer) => ({
        deliverOwnerCheckPersonAsk: mailer.deliver,
        // D-410 ruling 22, slice 1c — and reminded, when the owner asks, from the same mailbox.
        remindOwnerCheckPersonAsk: mailer.remind,
        // D-410 ruling 23, step 23f — and told, in its thread, when a newer version replaced one.
        tellOwnerCheckPersonReplaced: mailer.replaced,
      }))(createOwnerCheckPersonMailer({
        mailRpc: emailMailRpc,
        ownerConnection: createOwnerEmailConnection(storage.db, app.connectionStoreRef),
        problem: ownerEmailConnectionProblem,
        store: storage.ownerCheckPersonAskStore,
      })) : {}),
    // D-410 ruling 18 — the AI's second confirmation on a check that vouched: through the chat's privacy layer, read
    // when it is asked (the chat publishes it later); no answer is a no, so the call asks the owner.
    ownerCheckAiConfirm: createOwnerCheckAiConfirmer({
      readEmail: (ref) => (app.cacheBlobs === undefined ? Promise.resolve(null) : readMailFactAiEmail({
        blobs: app.cacheBlobs,
        mailboxes: () => collection.collectionRegistry.list().filter((entry): entry is MailCollection => entry.platform === 'mail'),
      })(ref)),
      call: (input, opts) => mailFactAiCallThrough(app.privateAiCall, OWNER_CHECK_AI_CONFIRM_MANIFEST)(input, opts),
      isPaused: () => (storage.db !== undefined && isAiPaused(storage.db, Date.now())) || (app.serverState?.isPaused() ?? false),
      byokAllowed: () => storage.db !== undefined && isByokAllowedForBackground(storage.db),
      now: () => Date.now(),
      log: (message, detail) => console.log(`[owner-check-ai] ${message}`, detail ?? ''),
    }),
    // D-410 ruling 16, part 2 — and their evidence that is not a pack's read: an email's mail fact, with its sender.
    // D-410 slice 12a, step 1 — the owner's stop list, which the gate reads for every message declared outreach.
    ...(storage.db !== undefined ? { outreachStopListed: ((list) => (email: string) => list.entryOf(email))(createContactStopListStore(storage.db)) } : {}),
    readOwnerCheckSource: createOwnerCheckSourceReader({
      ...(storage.mailFactStoreRef ? { findFacts: (type: string, identity: Readonly<Record<string, string>>) => {
        const facts = storage.mailFactStoreRef!;
        return listMailFacts(facts, { of: 'things', type: type as import('@recued/contracts').MailFactTypeId, identity, limit: 20 })
          .flatMap((thing) => ('thing_id' in thing && !('fact_id' in thing) ? facts.factsForThing(thing.thing_id) : []));
      } } : {}),
      // D-410 ruling 16, part 5 — and a recipe's output, run through these very deps once they exist.
      runRecipe: (input) => (executeDepsForChecks === undefined
        ? Promise.resolve({ unreadable: 'the server is still starting' })
        : runOwnerCheckRecipe(executeDepsForChecks, input)),
      readMail: (ref) => {
        const box = collection.collectionRegistry.get('mail', ref.slug) as MailCollection | undefined;
        const row = box?.get(ref.record_id) ?? null;
        if (box === undefined || row === null) return null;
        return {
          from: typeof row.hot_fields.from === 'string' ? row.hot_fields.from : '',
          sender_check: storedSenderCheck(row.hot_fields[MAIL_SENDER_CHECK_FIELD]),
          mailbox_address: box.accountEmail,
          automatic: row.hot_fields.reply_automation === 'v1:automatic',
        };
      },
    }),
    // D-428 §5.3 — the email a run goes back to, and whether its sender is confirmed.
    startingEmail: createStartingEmailReader({
      registry: collection.collectionRegistry,
      checkerPin: (address) => collection.mailCheckerPins?.get(address).state,
      caseEmail: (case_id) => app.getAiAutomation?.()?.caseEmail(case_id),
      caseOfRun: (run_id) => aiAutomationCaseOfRun(storage.runRecordLedgerStore, run_id),
      writesOf: (record) => storage.runRecordLedgerStore.forRecord(record),
    }),
    // D-410 slice 6 — the AI automation service, for a case's sender (bound by the listeners).
    getAiAutomation: () => app.getAiAutomation?.(),
    browserPasses: storage.browserPassStore,
    triggerPreapprovals: storage.triggerPreapprovalStore,
    // D-339 slice 12a — the owner's chats' "Allow" for a Body's numbers, at the catalog gate.
    bodyNumbers: storage.bodyNumbers,
    // D-402 slice F3d — an AI app's name, as the owner gave its key, for the question before its run.
    ...(app.chatInboundTokenStoreRef !== undefined && app.chatInboundTokenStoreRef !== null ? { aiAppNameOf: (contract_id: string) =>
      app.chatInboundTokenStoreRef!.listTokens().find((token) => token.contract_id === contract_id && token.revoked_at === null)?.label,
      aiAppContractOf: (name: string) => app.chatInboundTokenStoreRef!.listTokens().find((token) => token.revoked_at === null
        && token.label.trim().toLowerCase() === name.trim().toLowerCase())?.contract_id } : {}),
    annotationStore: app.annotationStoreRef,
    // D-182 §10 step 8 / R1 (Fix 2) — installed-manifest store so the run-path R1
    // pre-pass builds the merged convention-family vendor registry (built-ins +
    // pack-composition vendors), binding a connected `acct` / 3rd-party CRM vendor.
    localManifestStore: storage.localManifestStore,
    // D-177 N.11 rule 1 — contact store for the open-projection walk's
    // per-row stored-cleanliness gate (dotted-email record resolution).
    ...(app.contactStoreRef ? { contactStore: app.contactStoreRef } : {}),
    // D-336 (spec §50) — the CRM records a held call changes, by name on its approval.
    ...(app.crmRecordMirrorStoreRef ? { crmRecordMirror: app.crmRecordMirrorStoreRef } : {}),
    // D-336 (spec §52) — what a single held call changes, recorded with the hold so the ask
    // every channel receives says it: the card's own rows, over the installed catalogs.
    // The ask leaves Recued, so a secret-named field's value is hidden there.
    recordNow,
    heldCallDetails: (checkpoint, zone, source) => {
      const installed = buildResolverDeps(storage.localManifestStore);
      return heldCheckpointDetails({
        recordNow, manifest: (slug) => executorConfig.manifests.get(slug),
        resolveArgEditSchema: (id, args) => resolveArgEditSchema(id, args, installed),
        lookupRequestSchema: (id) => installed.lookupOperation(id)?.request_schema,
        rawOpOperationId: (catalogSlug, operation) =>
          executorConfig.manifests.get(catalogSlug)?.operations?.[operation]?.operation_id ?? operation,
        // An attachment reads as its file, as on the card. Built per call: the file stores are
        // assigned after this composer runs.
        describeFileRef: createFileRefDescriber(createFileViewResolverFromRegistry(
          collection.collectionRegistry,
          app.fileMetaStoreRef,
          app.fileSourceSyncStateRef,
        )),
      }, zone, checkpoint, { hideSecrets: true, source });
    },
    // D-336 (spec §52) — a recipe's held calendar change names its event as chat's does.
    calendarEventLabel: (slug, source_id, zone, patch) =>
      calendarEventApprovalLabel(collection.collectionRegistry, slug, source_id, zone, patch),
    // Document-toolkit — hand the inbound data.file collection to the cli
    // executor so an `output_capture` op (docling parse-in) lands its produced
    // file as a `tool_output` data.file and returns `result.file_ref`.
    ...(collection.inboundFileCollection
      ? { inboundFileCollection: collection.inboundFileCollection }
      : {}),
    // D-241 P4 — and the remote half of that same reader: a `file:remote:*` id
    // (a File Source mirror row) resolves its bytes through the per-vendor
    // resolver, so a synced Dropbox / Box / Notion / Drive document can be
    // materialized to a temp file and converted. Same bundle the `data-file-read`
    // ingredient already uses above — one remote reader, four channels.
    getRemoteFileReadDeps: app.getRemoteFileReadDeps,
    // D-106 follow-up — and a watched folder's file, read from the owner's disk.
    collectionRegistry: collection.collectionRegistry,
    // D-217 slice 2b-ii — the engine half of chunked-upload staging: stage a
    // file's plaintext once before the walk, dispose it after. The adapter half
    // (`readUploadChunk`, wired into the executor config above) reads the same
    // registry by token, so the chunk's bytes never cross the dispatch input.
    ...(collection.uploadStagingRegistry
      ? { uploadStagingRegistry: collection.uploadStagingRegistry }
      : {}),
    ...(collection.supervisionStack
      ? { startSupervisedDaemon: collection.supervisionStack.startFromInvocation }
      : {}),
    // D-188 — the master pause flag so the op-admission gate freezes every
    // governed dispatch (owner-AI + doors) while paused. Read live per
    // dispatch off the same server-state store the rpc + heartbeat consult.
    ...(app.serverState
      ? { isServerPaused: (): boolean => app.serverState!.isPaused() }
      : {}),
    // D-419 slice 3 — read live: the listeners compose the goals after this.
    goalWorks: (goal_id) => app.goalsRef?.current?.tools.works(goal_id),
    // D-202 task 4a — the persisted Switch A/B quality kill-switch reader, so the
    // gateway's ask-branch can skip a per-artifact review for a quality-delegated
    // `(recipe, op)`. Read live per dispatch off the same server-state store the
    // `server.getQualitySwitches` rpc + the #contracts toggle consult, so a pause
    // takes effect on the next ask. (Returns `QualityGateSwitchStatus`, structurally
    // a `QualityGateSwitches`.)
    ...(app.serverState
      ? { qualityGateSwitches: () => app.serverState!.getQualityGateSwitches() }
      : {}),
    getExecuteDeps: lateBound.getExecuteDeps,
    ...(beforePreflightResume ? { beforePreflightResume } : {}),
    // D-210 Phase C — the device-fanout thunk. A THUNK because the setting
    // is editable and this composes once at boot; absent store ⇒ omitted
    // ⇒ every hold raises the actionable ask (pre-Phase-C behaviour).
    ...(storage.publicEndpointRegistryStoreRef
      ? {
          resolveInboxFanoutMode: () =>
            resolveReceptionInboxFanoutModeFromStore(
              storage.publicEndpointRegistryStoreRef!,
            ),
        }
      : {}),
    // D-192 Slice 6c — the lazy write-executor accessor for the create-plan approve
    // dispatcher. The ref is populated post-listener; the thunk derefs at answer
    // time (long after boot), so the create-plan handler reaches the live executor.
    getWorkEntityWriteExecutor: () => app.workEntityWriteExecutorRef.current,
    // D-163 Slice B — `ChannelReadinessProbe` backings, plumbed
    // straight from the AppContext stores. `connectionStore` backs the
    // credential-backed `slack` / `telegram` / `email` probe paths;
    // `clientTokens` backs the pair-presence `bridge` probe. Both are
    // optional in the wire helper (absent ⇒ corresponding rows
    // `not_ready`), but the daemon path passes both whenever the
    // post-storage db is wired. `bridgeSink` is an explicit slot for a
    // future slice that wires the production OS-notification transport
    // — until then the wire helper substitutes a no-op fallback so the
    // Bridge channel still constructs for Settings rendering.
    ...(app.connectionStoreRef ? { connectionStore: app.connectionStoreRef } : {}),
    ...(app.clientTokensRef ? { clientTokens: app.clientTokensRef } : {}),
    ...(app.chatInboundTokenStoreRef
      ? {
          inboundTokenStore: app.chatInboundTokenStoreRef,
          isLlmGatewayRouteReady,
        }
      : {}),
    ...(options.bridgeSink ? { bridgeSink: options.bridgeSink } : {}),
    // D-192 CORE #6 seam 7 (Group D) — the vendor→RemoteChannel registry
    // (empty when no connection store) threaded through to the notification
    // block. `composeExecuteDeps` conditionally forwards it (empty object is
    // truthy, so a non-empty registry always propagates).
    messengerChannels,
    ...(emailChannel ? { emailChannel } : {}),
    // D-165 P1 — hand the seeded operation-profile store (built above) to the
    // gateway. Done at this layer (not inside composeExecuteDeps) so the deps
    // composer stays side-effect-free.
    ...(connectionOperationProfileStore
      ? { connectionOperationProfiles: connectionOperationProfileStore }
      : {}),
    // D-182 §7.2 — the cli reachability resolver (the AUTHORITATIVE cli
    // authorization source; built above from the contract store). Absent ⇒ cli
    // ops fail closed `cli_reachability_disabled` (reachability defaults OFF).
    ...(cliReachabilityResolver ? { cliReachabilityResolver } : {}),
    // D-166 Slice 4d.4 — hand the local-only `contract.*` store to the gateway's
    // override-tightening layer. The SAME handle the contract rpcs write override
    // rows through (4d.1 retained it on `app`), so a freshly-written override is
    // read live by the next dispatch. Absent (no db / daemon-lite) ⇒ no override
    // layer; the connection-keyed profile floor is authoritative.
    ...(app.contractStoreRef ? { contractStore: app.contractStoreRef } : {}),
    ...(situationAccess ? { situationAccess } : {}),
    // D-196 — seller-customer admission is re-checked for held raw MCP ops at
    // approval resume time, after expiry/grace/status may have changed.
    ...(app.sellerStoreRef ? { sellerCustomerAdmissionStore: app.sellerStoreRef } : {}),
    // D-320 audit — a waiting webhook run resumes under its door's successor.
    ...(app.webhookConsumerStoreRef ? { webhookConsumerStore: app.webhookConsumerStoreRef } : {}),
    // D-177 N.11 rule 5 (slice D) — the forwarded-sender candidate lookup,
    // closed over the chat bundle's per-session index (`chat:<session_id>`
    // mapped by `scopedCandidatesForChannelSession`; non-chat sessions
    // resolve empty). Absent index ⇒ scoped grants never match (fail closed).
    ...(forwardedSenderIndex
      ? {
          scopedSenderCandidates: (channel_session_id: string) =>
            scopedCandidatesForChannelSession(
              forwardedSenderIndex,
              channel_session_id,
            ),
        }
      : {}),
  });

  const executeDeps = executeDepsBundle.executeDeps;
  executeDepsForChecks = executeDeps;
  lateBound.publishExecuteDeps(executeDeps);

  // D-219 slice 9c — hand the chat substrate its notification surface. This is
  // the first moment both halves exist: the chat orchestrator (which owns the
  // turn boundary the offer is raised and retired on) is composed in the APP
  // context, and the notification block only here.
  //
  // ⛔ Before boot recovery, deliberately. `recoverPendingAsks` re-dispatches
  // answered-but-unhandled asks ONCE, so an offer the owner answered while the
  // server was down is recorded only if the handler is already registered —
  // publishing registers it.
  // D-410 ruling 23, step 23d — a newer version of a record withdraws the held run of the same automation for the
  // earlier one: its ask closed with why, then the run. Bound here, where the approvals are composed.
  if (executeDepsBundle.notificationBlock !== undefined && executeDepsBundle.withdrawHeldRun !== undefined
    && storage.checkpointStore !== undefined) {
    const block = executeDepsBundle.notificationBlock;
    const withdraw = executeDepsBundle.withdrawHeldRun;
    workflowStates.bindReplacement({
      getAsk: async (ask_id) => (await block.getAsk(ask_id)) ?? null,
      cancelAsk: (ask_id, options) => block.cancelAsk(ask_id, options),
      checkpoints: storage.checkpointStore,
      withdrawHeldRun: withdraw,
    });
  }
  if (executeDepsBundle.notificationBlock) {
    collection.assetReminders?.bind(executeDepsBundle.notificationBlock, { publicBaseUrl: () => storage.publicAddress.baseUrl('root') });
    collection.yours?.bind(executeDepsBundle.notificationBlock);
    collection.episodeRuntime?.bindNotifier(executeDepsBundle.notificationBlock);
    app.publishExecutionCaseOfferNotifier?.(
      executeDepsBundle.notificationBlock,
    );
  }

  return {
    publishAskAdvisor: (advisor) => { askAdvisorRef = advisor; },
    publishAskMessengerLine: (line) => { askMessengerLineRef = line; },
    askMessengerLine,
    executorConfig,
    executeDeps,
    ...(situationAccess ? { situationAccess } : {}),
    notificationBlock: executeDepsBundle.notificationBlock,
    getBatch: executeDepsBundle.getBatch,
    reconcileOpenBatch: executeDepsBundle.reconcileOpenBatch,
    describeCommit: (commit) => describeCommitOperation(commit, slug => executorConfig.manifests.get(slug) ?? undefined),
    // D-287 follow-on — the torn-saga boot sweep, PRE-BOUND HERE because this
    // is the one layer holding all five things it reads: the audit log (failed
    // anchors), the commit log, the annotation store (answered runs), the
    // notification block (open asks + the ask itself) and the manifest map.
    // Undefined when any is absent — a boot with no notifier had nowhere to
    // disclose, and a boot with no commit log has nothing to disclose about.
    ...(executeDepsBundle.notificationBlock && storage.auditLog && storage.commitStore
      && app.annotationStoreRef
      ? {
        sagaSweep: (() => {
          const block = executeDepsBundle.notificationBlock;
          const auditLog = storage.auditLog;
          const commitStore = storage.commitStore;
          const annotationStore = app.annotationStoreRef;
          return () => runTornSagaSweep({
            auditLog,
            commitStore,
            annotationStore,
            notifier: block,
            listOpenAsks: () => block.listOpenAsks(),
            // `?? undefined` — the map answers `null`, the seam takes `undefined`.
            getManifest: (slug) => executorConfig.manifests.get(slug) ?? undefined,
            recipeTitle: (recipe_id) => recipeToolTitle(storage.recipeStore, recipe_id),
            log: (message) => { console.warn(message); },
          });
        })(),
      }
      : {}),
    // D-308 — the one-off repair of the passes D-306's defect left
    // open-ended. Pre-bound here for the saga sweep's reason: this is the layer
    // holding the seller stores, the audit log and the notifier. ⛔ Undefined
    // without the notifier: a repair that changes customers' access must be
    // able to tell the owner, so it waits for a boot that can.
    ...(executeDepsBundle.notificationBlock && storage.auditLog && app.sellerStoreRef
      && app.contractStoreRef && app.chatInboundTokenStoreRef
      ? {
        permanentPassRepair: (() => {
          const notifier = executeDepsBundle.notificationBlock;
          const auditLog = storage.auditLog;
          const contractStore = app.contractStoreRef;
          // No claim payload: `extendCustomer` issues no token. The claim store
          // is passed as the reconciler passes it (`access-reconcile-deps.ts`).
          const lifecycle = createSellerCustomerAccessLifecycle({
            sellerStore: app.sellerStoreRef,
            contractStore,
            grantEntryStore: createContractGrantEntryStore(contractStore),
            inboundTokenStore: app.chatInboundTokenStoreRef,
            ...(app.sellerClaimStoreRef ? { sellerClaimStore: app.sellerClaimStoreRef } : {}),
            mintedBy: 'server:seller:d308-repair',
            transaction: (fn) => contractStore.transaction(fn),
          });
          return () => runPermanentPassRepairAtBoot({
            db: storage.db,
            ledger: createDataRepairLedger(storage.db),
            lifecycle,
            // DeepTutor's free enrollments leave a student record, not an order.
            records: storage.recordsStore,
            now: () => Date.now(),
            auditLog,
            notifier,
            // Runs before the listener: the server's last published answer.
            publicBaseUrl: storage.publicAddress.baseUrl('root'),
          });
        })(),
      }
      : {}),
    ...(executeDepsBundle.notificationBlock && storage.auditLog
      ? {
        workEntityTextDatesNotice: (() => {
          const notifier = executeDepsBundle.notificationBlock;
          const auditLog = storage.auditLog;
          return () => noticeWorkEntityTextDatesRepairAtBoot({
            ledger: createDataRepairLedger(storage.db),
            auditLog,
            notifier,
            now: () => Date.now(),
          });
        })(),
      }
      : {}),
    // D-407 slice 2 — the appointments a chat or an AI app kept on UTC, on the owner's clock again, once. ⛔ Bound only
    // with the notifier: a time that moves is told, so it waits for a boot that can.
    ...(executeDepsBundle.notificationBlock && storage.auditLog && collection.serverTimeZone
      ? {
        occasionTimesOnUtcRepair: (() => {
          const notifier = executeDepsBundle.notificationBlock;
          const auditLog = storage.auditLog;
          const timeZone = collection.serverTimeZone;
          return () => runOccasionTimesOnUtcRepairAtBoot({
            db: storage.db,
            ledger: createDataRepairLedger(storage.db),
            history: createProactiveHistoryStore(storage.db, createProactiveProposalStore(storage.db)),
            timeZone,
            auditLog,
            notifier,
            now: () => Date.now(),
          });
        })(),
      }
      : {}),
    // D-319 — each recipe's timer back on the dish it ran as, once. Needs no
    // notifier (it only writes timers); bound on the notice's dish store and
    // under a condition the notice's implies, so whenever the notice runs this
    // ran first and the notice can name what it switched on.
    ...(executeDeps.dishStore
      ? {
        autoRunTimerRearm: (() => {
          const dishStore = executeDeps.dishStore;
          return () => rearmAutoRunTimersAtBoot({
            db: storage.db,
            ledger: createDataRepairLedger(storage.db),
            recipeStore: storage.recipeStore,
            dishStore,
            now: () => Date.now(),
          });
        })(),
      }
      : {}),
    // D-319 — the recipes on a timer the update left switched off, told once.
    // ⛔ Bound WITHOUT waiting for the notifier, unlike the two above: the
    // notice owns that rule (no notifier ⇒ it records nothing), so a boot
    // with none cannot spend the one shot. The dish store is the one the
    // timer roster and Automation's rpcs read.
    ...(storage.auditLog && executeDeps.dishStore
      ? {
        autoRunSwitchOnNotice: (() => {
          const auditLog = storage.auditLog;
          const dishStore = executeDeps.dishStore;
          const notifier = executeDepsBundle.notificationBlock;
          return () => noticeAutoRunSwitchOnAtBoot({
            ledger: createDataRepairLedger(storage.db),
            recipeStore: storage.recipeStore,
            dishStore,
            auditLog,
            notifier,
            // Runs before the listener: the server's last published answer.
            publicBaseUrl: storage.publicAddress.baseUrl('root'),
            now: () => Date.now(),
          });
        })(),
      }
      : {}),
    // D-446 — what this version asks of an owner who has set something up. Bound without a notifier, as the notice above.
    ...(storage.auditLog && executeDeps.dishStore
      ? {
        afterUpdate: (() => {
          const auditLog = storage.auditLog;
          const dishStore = executeDeps.dishStore;
          const notifier = executeDepsBundle.notificationBlock;
          return () => tellAfterUpdateAtBoot({
            store: createAfterUpdateStore(storage.db),
            owner: () => readOwnerSetup({
              db: storage.db, recipeStore: storage.recipeStore, dishStore, goalStore: storage.goalStore,
              connectionStore: app.connectionStoreRef, contractStore: app.contractStoreRef, sellerStore: app.sellerStoreRef,
              mailFactStore: storage.mailFactStoreRef,
              llmConfig: () => app.llmManager?.getConfig() ?? app.llmConfig,
            }),
            auditLog,
            notifier,
            publicBaseUrl: storage.publicAddress.baseUrl('root'),
            now: () => Date.now(),
            warn: (line) => console.warn(line),
          });
        })(),
      }
      : {}),
    preflightResumer: executeDepsBundle.preflightResumer,
    goUnstopped: executeDepsBundle.goUnstopped,
    continueHeldRun: executeDepsBundle.continueHeldRun,
    settleDiedTryAgain: executeDepsBundle.settleDiedTryAgain,
    isResumingRun: executeDepsBundle.isResumingRun,
    // D-207 slice 1c — the contract substrate a reception door is minted into. Surfaced
    // from the SAME bundle the Gateway's verdict path was built from, so the mint's grant
    // rows and the gate's reads are the same instances (see `ExecuteDepsBundle`).
    contractDefinitionStore: executeDepsBundle.contractDefinitionStore,
    grantEntryStore: executeDepsBundle.grantEntryStore,
    cliToolStatus: executeDepsBundle.cliToolStatus,
    messengerChannels,
    emailChannel,
    serverDisplayName,
    // D-165 follow-on — the live operation-profile instance the gateway
    // resolves against. Exposed so `composeListeners` can wire the grant rpcs
    // to mutate THIS instance (grant → write→ask reachable on next dispatch).
    connectionOperationProfileStore,
    // D-170 gap #2 live-reconcile — exposed so `composeListeners` can thread it
    // into the install/uninstall deps (immediate profile (re)derive on a
    // composition install/uninstall, which leaves the connection row untouched).
    reconcileConnectionProfile,
  };
};
