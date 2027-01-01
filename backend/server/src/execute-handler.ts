import { heldActionName } from './ask-card-action-name.js';
import { createRunLetThrough } from './run-let-through.js';
import { bodyNumbersAllowsRead, bodyNumbersHeldReads } from './body-numbers-setting.js';
import { PAUSED_RUN_CODE, PAUSED_RUN_DETAIL, PAUSED_RUN_REFUSAL } from './pause-approval.js';
import { automationThatStarted, waitedRunHasEnded } from './automation-failure-reporter.js';
import { connectionIdentity, connectionRevisionGuard } from './connection-revision.js';
import { approvalRecoveryTarget, isOwnerRecipeSource } from './approval-recovery-target.js';
import { canonicalJsonString } from '@recued/recipes';
import {
  HIDDEN_NOTE_REFUSAL, holdsHiddenNote,
  ERROR_MESSAGES,
  MESSAGE_GAP_LIFT_REASON, collectRefs, projectResolvedArgs, evaluateScopeRestrictions, grantRefusalSentence, isApprovalWarning, isOwnersOwnCall, KITCHEN_DRAFT_FROM_JOB_SLUG, mergeValueLabels, neededSwitchRefusalSentence,
  browserCodePassKey, callerPreapprovalCovers, readBrowserFailure, TYPED_FROM_MAX, type ApprovalValueLabels, type BrowserPassJob, type BrowserPassKey, type BrowserPassRow, type BrowserPassOffer,
} from '@recued/contracts';
import { createReadScope, assertKernelReadScope, SPHERE_READ_REFUSAL } from './situations/read-scope.js';
/** Recipe execution handler for the headless server.
 *
 *  POST /execute accepts a recipe (by id or inline) + context, runs
 *  the engine's executeRecipe, and returns the ExecutionResult.
 *
 *  This is the core of recued-server: headless recipe execution
 *  without a browser. HTTP + MCP + LLM ingredients work; DOM + Chat
 *  ingredients will fail with INGREDIENT_ADAPTER_ALL_FAILED.
 */

import { currentPreapprovalIo } from './preapproval-io-context.js';
import { bindChatToolCallRun, observeResumedChatToolCall } from './chat-tool-call-context.js';
import { reportToolProgress } from './execution/tool-progress.js';
import { createHash, randomUUID } from 'node:crypto';
import { connectionBaseUrlFromConfig } from './connection-base-url.js';
import { createRecordOutputSources } from './record-output-source.js';
import { recordOutputSourceCache } from './record-output-source-cache.js';
import { connectionVendorOf } from './work-entity-source-boot.js';
import { createRecordsReadStepClassifier } from './audit-exempt-records-read.js';
import { leftOutBy } from './recipe-list-handler.js';
import { ownerSwitchesOffInRun, recordsOperationAnswer } from './records/reachability.js';
import { PEER_RECEIVE_ASK_TOOL } from './peer-receive-ask-recipe.js';
import { createPeerAnswerStore } from './storage/peer-answer-store.js';
import type {
  PeerAskDeliveryPlan,
  PeerAskOutboxRow,
  PeerAskOutboxStageRow,
} from './storage/peer-ask-outbox-store.js';
import {
  buildPackOperationIndex, focusBlockStarterSettings, FOCUS_BLOCK_PACK, FOCUS_BLOCK_PUBLISHER,
  FOCUS_BLOCK_RECIPE_ID, isBookingWaitlistOfferMailReference, isProvablyReadOnly, mailDraftRecipeConfig, normalizeMailSend,
  parseMailDraftContent, parseMailDraftSource, recipeSpendsPerRun, SEND_COMPOSED_MAIL_RECIPE_ID,
} from '@recued/contracts';
import {
  recoverPeerAskDelivery,
  type PeerAskDeliveryOutcome,
} from './peer-ask-delivery-recovery.js';
import { RUN_INGREDIENT_RECIPE } from './run-ingredient-recipe.js';
import {
  executeRecipe,
  catalogOperationUsesDetachedCli,
  deriveRunMode,
  assignOwnSafe,
  extendHeldRecipes,
  leaveOutBlankSettings,
  loopAskedBeforeAnyItemRan,
  resolveStepArgs,
  seedHeldRecipes,
  settleSteps,
  snapshotContextRecipe,
  type CatalogGrantCall,
  type ExchangeFirePayload,
  type CatalogGrantMintCall,
  type CatalogSessionGrantHooks,
  type CliInvocationExecutor,
  type ExecutionContext,
  type ExecutionResult,
  type IngredientExecutor,
  type OperationRefusal,
  type SharedResolvers,
} from '@recued/engine';
import { localMutationHash } from './storage/ordinary-local-mutation-receipts.js';
import {
  wrapWithCommitGateway,
  PreflightDeniedError,
  deriveChannelSessionId,
  createCorrelationTracker,
  raiseOnAsk,
  raisePreflightAsk,
  raisePreflightNotify,
  detectTornSaga,
  raiseSagaAsk,
  raisePickAsk,
  isInDoubtError,
  type BrowserPassHooks,
  type BrowserTargetHooks,
  type CommitRunIdentity,
  type PreflightAskContext,
  type PreflightNotifier,
  type SagaNotifier,
  type PickCandidate,
  type PickNotifier,
  type SessionGrantGateCall,
  type SessionGrantMintGateCall,
} from '@recued/gateway';
import { isReceptionOriginSource } from './reception-inbox-handler.js';
import type { ReceptionInboxFanoutMode } from '@recued/contracts';
import type { ChainRuleHooks } from '@recued/contracts';
import {
  chainRuleAskOfferFor, createChainRuleAdmission, createRecipeChainRuleAdmission, noteRecipeChainHeldRun, teachesChains,
} from './chain-evidence.js';
import type {
  AdmissionDecision,
  ChunkedUploadAuditInfo,
  ContextConnections,
  GatedActionSettlementMode,
  HeldBrowserTarget,
  LaneGovernor,
  OpDurationClassifier,
  QualityDelegationMatchContext,
  QualityGateSwitches,
} from '@recued/contracts';
import { derivePolicy } from '@recued/cache';
import type { SellerCustomerAccessAdmissionStore } from './seller/customer-access-admission.js';
import {
  DIRECT_MCP_TOOL_CALL_BASE_RESERVATION_KEY,
  type CustomerSurfaceUsageSession,
} from './seller/customer-surface-usage.js';
import type {
  Channel,
  Checkpoint,
  ContainerPickDetail,
  CreatePlanDetail,
  Dish,
  EmittedLink,
  ExchangeAcknowledgement,
  PiiLedgerStoreSnapshot,
  RecipeDefinition,
  RecipeError,
  RecipeStep,
  RecordsExecutionBinding,
  RunDegradation,
  RunUntestedTool,
  ScanFn,
  ScopedSenderCandidate,
} from '@recued/contracts';
import { stepType } from '@recued/contracts';
// D-410 slice 1a — the cell decision for a call inside an AI automation.
import { aiAutomationOf, briefShortArgs, gridAdmission } from '@recued/contracts';
import type { ReplayedStep } from '@recued/engine';
import { createPiiLedgerStore, type PiiLedgerStore } from '@recued/transforms';
import {
  importShortfallOf,
  captureResourceReview,
  packWriteStaysInRecued,
  preapprovalCallerOf,
  browserPassKeyHash,
  writeRulePrincipalOf,
  type OperationApproval,
  scheduledPromptRunOf,
  triggeredRunOf,
  type TriggeredRun,
  type PreapprovalBrowsers,
  type TriggerPreapprovalHooks,
  entityFieldsFromMetaFields,
  entityFieldsFromRecordsSnapshot,
  isContainerPickDetail,
  isCreatePlanDetail,
  collectOperationAuthorityPaths,
  admitByOpRiskWithoutQualityLifts,
  CONNECTION_DIRECT_SLUG,
  CONTRACTED_DEFAULT_TRUST_CEILING,
  operationPathTemplate,
  computeOpenProjection,
  installContextCaller,
  deriveHeavyOpErrorCategory,
  deriveRunTermination,
  executionSourceContractId,
  executionSourceHasContract,
  OWNER_CONTRACT_ID,
  isDoorDispatchSource,
  isGatedActionTerminal,
  isTerminalCommitStatus,
  type Commit,
  isAIBatchMode,
  isBatchCapableAISlug,
  isCanonicalOpStep,
  isCatalogForm,
  isOwnerDefaultOnlyEntry,
  isOpenProjectionRefusal,
  isBrowserActionSlug,
  reviewedEachTime,
  stripCorePrefix,
  isOutboundSendSlug,
  isRecordsExecutionBinding,
  kernelOpForBackingSlug,
  eventOfRun,
  eventPickedByOf,
  eventStartedRun,
  ownerAutomation,
  startingEmailOf,
  unconfirmedSenderOf,
  type StartingEmail,
  type UnconfirmedSender,
  ownerRunByHand,
  chainRecipeStartOf,
  // D-410 slice 2 — the ledger of what a run nobody watched made or changed.
  ledgerRunKindOf,
  type LedgerStamp,
  type LedgerRecordRef,
  opProofStands,
  ownerCheckTestStands,
  originProvenanceFromOptionalSource,
  runAttentionForTriggerSource,
  resolveDeep,
  type NamespaceStores,
  resolveSessionGrantOffer,
  readOwnerOperationOverride,
  resolveValue,
  RpcError,
  DRAFT_COMPOSED_MAIL_RECIPE_ID,
  isMailComposeModelSlot,
  FILTER_CONFIG_KEY_NOT_ALLOWED,
  FILTER_INVOCATION_FORBIDDEN,
  FILTER_INVOCATION_STALE,
  RISK_TIER_RANK,
  SESSION_GRANT_RISK_TIERS,
  UNDECLARED_CONFIG_ARGUMENT,
  undeclaredConfigArgumentMessage,
  undeclaredConfigArguments,
  retiredVariablesOf,
  retiredConnectionsOf,
  withoutRetiredConfig,
  carriedFromRetired,
  readProjectSettings,
  readTypedListSettings,
  recipeOutputSections,
  WIRE_AUTHORITY_ARG_PATHS,
  type HandlerSlice,
  type MailComposeModelSlot,
  type RiskTier,
  type ServerExecuteResponse,
  type ServerRpcRegistry,
  type UndeclaredConfigArgumentDetails,
} from '@recued/contracts';
import {
  // D-237 P2 — folds the engine's own step logs into the run anchor's yield.
  deriveRunYield,
  runIsAuditExemptRender,
  ephemeralDishId,
  isEphemeralDishId,
  isSolicitedReply,
  parsePeerExchangeAck,
  peerAdmissionIdentity,
  resolveExchangeAdmission,
  MCP_PEER_ADMISSION_CONFIG_KEY,
  GENERATED_PACK_PUBLISHER,
} from '@recued/contracts';
import { resolveOwnerSurfaceUrl } from './ask-landing-answer-link.js';
import { raisePeerAdmissionAsk } from './peer-admission-ask.js';
import type { PeerAdmissionStore } from './storage/peer-admission-store.js';
import type { RecordsStore } from './records/index.js';
import { heldImportLabels, saveImport } from './imports/import-yes.js';
import { composeRecordsOperationExecutor } from './records/import-csv-ref.js';
import { readRootProjections, toTimelineRollup } from './records/root-projection.js';
import { emitRunOutcome, originTriggerIdFromContext } from './run-outcome-events.js';
import { endRun } from './knot-exits.js';
import { workflowOfRun } from './workflow-knots.js';
import { deriveSagaPlans } from './saga-plans.js';
import type { DishStore } from './dish-store.js';
import type { DishContextStore } from './dish-context-store.js';
import { httpWatcherRunOutcome, settleHttpWatcherRun } from './watchers/http-watcher-memory.js';
import type { InFlightRegistry } from './execution/in-flight-registry.js';
import { reclaimRunScratchUnlessResumable } from './execution/run-scratch.js';
import { readPausedRecord, resumedRunUsage } from './execution/paused-run-carry.js';
import { mergeRunUntestedTools, untestedToolsOf } from './execution/run-untested-tools.js';
import { mergeManifestStepInput } from '@recued/ingredients';
import { actionIdentityBasis } from './action-identity-basis.js';
import {
  applyKernelOpRunnability,
  CanonicalOpResolutionError,
  canonicalRecipeDefinition,
  carryRetiredConnections,
  catalogSignInReader,
  contextConnectionsOf,
  flattenRecipe,
  hashRecipe,
  describeMissingUnattended,
  lowerOpStepRecipe,
  mailSenderSettings,
  missingUnattendedSettings,
  serializeFlattenedInsight,
  vendorNeutralSettings,
  withSlotSettings,
  type PackOpResolution,
} from '@recued/recipes';
import { heldSenderValueLabels, mailSenderAudienceOf, settleMailSenders, type SendCapableMailbox } from './mail-senders.js';
import { documentReminderSaid, heldDocumentReminderLabels } from './document-reminders.js';
import { heldPeopleValueLabels } from './held-people-labels.js';
import { heldRecordArgument, heldRecordValueLabels, heldCommitmentLabels, heldSharedRecordLabels } from './held-record-labels.js';
import { heldCalendarValueLabels } from './held-calendar-labels.js';
import { browserBatchReadsOnly, browserBatchUploads, describeHeldBrowserTarget, HELD_BROWSER_DESCRIBE_TIMEOUT_MS,
  heldBrowserTargetRefusal, heldBrowserValueLabels } from './bridges/dom-adapter.js';
import type { HeldBrowserRead } from './bridges/held-browser-reads.js';
import { listedBrowserCall } from './held-browser-approval.js';
import { browserUploadPlan, useBrowserUpload } from './browser-upload-passes.js';
import { browserBatchAdmissions } from './bridges/browser-batch-admission.js';
import { allowCodesFrom, browserPassOfferFor, browserPassSiteFor, standingBrowserPass, useBrowserPass, useBrowserRequestPass } from './browser-passes.js';
import { appReader, processPagesRead } from './bridges/pages-read.js';
import type { StandingCodes } from './bridges/browser-secrets.js';
import { typedFromOf, type FindTypedOrigin, type TypedOrigin } from './mail-typed-source.js';
import { CODE_ON_ITS_WAY_MS, codeStepOf, offeredFrom, type EmailedCodes, type FoundCode } from './mail-code-offer.js';
import { browserStepNeeds, browserStepRefusal, questionBrowsers, runBrowsersOf } from './browser-step-check.js';
import { gatewayKindGrantOffer } from './kind-grants.js';
import { gatherOpKey } from './chat-gather.js';
import {
  createNeutralWriteOf, heldCallOpLabel, recipeAiDecidedWrites, recipeAiWrittenArgs, recipeEventPickedArgs,
  recipeOwnerOnlyWrites, recipeStepOps,
  triggerPreapprovalOfferFor,
} from './trigger-preapproval-ops.js';
import { createScheduledPromptBrowserUse, scheduledPromptBrowserOffer } from './scheduled-prompt-preapproval.js';
import { browserTrials } from './bridges/browser-trials.js';
import { askOverMessageGap, heldGapWarnings, mailingGaps, messageGapReason, recipeMessageReader } from './message-gaps.js';
import { askOverChangedValue, isKeptRecordWrite, type ReadRecordNow } from './changed-since-written.js';
import { createCallerPreapprovalAdmission, createTriggerPreapprovalAdmission } from './trigger-preapproval-admission.js';
import {
  endRunPreapprovals, nestedRunRefusal, nestedRunRefusalError, planRunQuestion, raiseRunQuestionAsk, runQuestionGatherKey, runQuestionStartOf,
  type RunQuestionPlanInput,
} from './run-question.js';
import {
  buildAuditEntry,
  newRunId,
  type AuditEntry,
  type AuditLogStore,
  type CheckpointStore,
  type Collection,
  type CommitStore,
} from '@recued/storage';
import {
  executeResponseAuditRunId,
  stampExecuteResponseAuditRun,
  stampExecuteResponseStandingDish,
} from './types.js';
import { recipeRunFactsFromAuditEntry } from './recipe-run-facts.js';
import { browserForeachApprovalCover, foreachApprovalCover } from './foreach-approval-items.js';
import type { McpActionStore } from './mcp-action-store.js';
import type { ApprovalRestartContinuationStore } from './storage/approval-restart-continuation-store.js';
import {
  gatedActionHandoffFromResult,
  type FinishGatedActionInput,
  type GatedActionStore,
} from './gated-action-store.js';
import type {
  ApprovedRunFailure,
  ApprovedRunRestartStop,
  ExecuteRequest,
  ExecuteResponse,
  InternalExecuteOverrides,
} from './types.js';
import {
  gateRecipeAgainstPolicy,
  grantingRecipeEntry,
  grantNamesRecipe,
  recipeCoversOp,
  type RecipeCoverage,
  renderPolicyGateDenialSummary,
  type PolicyGateDenial,
} from './policy-gate.js';
import { READ_FILE_OP, recipeDataSwitches } from './recipe-data-switches.js';
import { applyAutoPiiForExecution } from './auto-pii-apply.js';
import { browserFlows as processBrowserFlows, recipeActsInBrowser } from './bridges/browser-flow-record.js';
import { browserJobs as processBrowserJobs, browserJobSession } from './bridges/browser-job-registry.js';
import {
  describeBreakingIngredientPin,
  findBreakingIngredientPins,
} from './pre-run-version-check.js';
// D-157 Part C — held-action idempotency. Collapse a re-sent identical
// action onto an existing live hold (no second checkpoint + ask + pending
// write) so an agent loop that resends a held action is harmless.
import {
  awaitInflightHold,
  buildHeldActionAuthority,
  buildHeldConfigSnapshot,
  buildHeldResponseForRecipe,
  buildHeldTwinResponse,
  claimInflightHold,
  computeHeldActionKey,
  findLiveHeldTwin,
  isHeldDedupEligibleSource,
  type HeldActionIdentity,
  type InflightHoldClaim,
} from './held-action-idempotency.js';
// D-172 P2 (review F2) — the secondary op gated when a `mail-send` carries
// attachments. The per-call admission probe evaluates this slug against the
// same policy cell as the mail-send dispatch, so reading file content out of
// the warehouse via an attachment is policy-gated identically to a first-class
// `data-file-read` ingredient dispatch.
import { DATA_FILE_READ_INGREDIENT_SLUG } from './collections/file/file-read-handler.js';
import { getOrCreateRecipeInsight } from './memory-schema.js';
import { insertLinks } from './memory-links.js';
import type { EventBus } from './events/bus.js';
import {
  emitExecution,
  emitMemoryAudit,
  emitMemoryInsight,
  emitMemoryLink,
} from './events/emit-sites.js';
import type { RecipeStore } from './recipe-store.js';
import { BUNDLED_FOUNDATION_RECIPES } from './bundled-foundation.generated.js';
import type { FileReadFn, ServerExecutorConfig } from './server-executor.js';
import { createBoundExecutor, createGatewayAuditEmitter, createNamespaceStores, createServerExecutor, extractFileRecordId, mergeVault } from './server-executor.js';
import { currentRunAbortContext, withRunAbortContext, withoutRunAbortContext } from './execution/run-abort-context.js';
import { broughtByStep, signInMailPassedOn, type SignInMailFound } from './mail-sign-in-line.js';
import { LLMError } from '@recued/llm';
import { createStepEffect } from './step-effect.js';
import { createCliInvocationExecutor } from './cli-invocation-executor.js';
import type { ConnectionOperationProfileStore } from './connection-operation-profile.js';
import { servingConnectionsFor } from './canonical-search-fanout.js';
import { listPositions } from './list-positions.js';
import { markRecordFollowers, recordRoutedConnection, settingsFromRecordIds } from './record-connection-settle.js';
import { chosenSlots, resolveCanonicalRecipeForDispatch } from './dispatch-canonical-resolve.js';
import type { WebhookResumeDoorResolver } from './webhook-resume-door.js';
import { mergeRecipeConfigLayers } from './recipe-effective-config.js';
import { refuseImport } from './unattended-settings-gate.js';
import { runBearerToolNames } from './recipe-resume-authority.js';
import { assertRunTargets } from './targeting-guard.js';
import {
  buildPickAskInputForSlot,
  canonicalSlotVariables,
  concreteSlotCandidates,
  derivePickCandidates,
  unboundConcreteConnectionSlots,
  type ConcreteConnectionSlot,
} from './pick-candidates.js';
import { bindingsForCatalogs, catalogBindingsOf } from './storage/connection-catalog-binding-store.js';
import { personAskWaitsUntil } from './storage/owner-check-person-store.js';
import { carriersOf } from './pack-connection-choices.js';
import { effectiveSlotDefault } from './pack-connection-outcomes.js';
import {
  bundledPackManifestOf,
  catalogSlotsFrom,
  installedPackOf,
  requirementVendor,
  signInLabel,
  type PackManifestOf,
} from './pack-connection-slots.js';
import {
  applyConnectionChoices,
  assertChoicesHeld,
  assertChoicesPlaced,
  assertListedConnectionsSetUp,
  chooseForVendorNeutral,
  connectionSteps,
  inheritableConnections,
  readConnectionChoices,
  runConnectionSlots,
  settledConnections,
  type ConnectionUsed,
  type RunConnectionSlot,
} from './run-connection-choice.js';
import { failedItemErrors, runNeedsOf } from './run-needs.js';
import { PROGRAM_NOT_INSTALLED, missingProgramsMessage, missingProgramsOf } from './run-missing-programs.js';
import type { ProgramPresence } from './cli-program-presence.js';
import {
  raiseContainerPickAsk,
  type ContainerPickAskInput,
  type ContainerPickNotifier,
} from './work-entity-container-pick.js';
import {
  raiseCreatePlanAsk,
  type CreatePlanAskInput,
  type CreatePlanNotifier,
} from './work-entity-create-plan.js';
import { buildPackOpResolution, missingPackDependencies } from './pack-inventory.js';
import { deriveGrantedRecipeCoverage } from './recipe-grant-coverage.js';
import { recipeGrantKeyFor } from './recipe-grant-identity.js';
import type { ConnectionStoreSqlite } from './storage/connection-store.js';
import {
  deriveBoundConventionFamilies,
  liveCatalogVendors,
  liveVendorRegistry,
} from './connection-convention-families.js';
import { beginImport } from './imports/run-door.js';
import type { LocalManifestStore } from './ingredient-authoring/local-manifest-store.js';
import type { OpAdmissionGate } from './op-admission-gate.js';
import { canCreateNewContainerForActor } from './work-entity-write-executor.js';
import type { ContractOverlayResolver } from './policy-contract-overlay.js';
import type { QualityGateResolver } from './quality-gate-resolver.js';
import type { SessionGrantResolver } from './session-grant-resolver.js';
import type { BatchApprovalCoordinator } from './batch-approval.js';
import type { ApprovalResumeAuthorityResolver } from './approval-resume-authority.js';
import {
  buildCommitRunIdentity,
  cacheAwareGatewayInner,
  observeCacheStatus,
} from './commit-gateway-wiring.js';
import type { SharedStore } from './storage/shared-store.js';
import type { UserMemoryStore } from './user-memory-store.js';
import type { MemoryRedactionRecord } from './memory-rpc-handler.js';
import { createDataMemoryLookup } from './data-memory-lookup.js';
import type { AnnotationStore } from './storage/annotation-store.js';
import type { ContactStore } from './storage/contact-store.js';
import type { CrmRecordMirrorStore } from './storage/crm-record-mirror-store.js';
import type { EnrichmentStore } from './storage/enrichment-store.js';
import { createEnrichmentReader } from './storage/enrichment-resolver.js';
import { withContractDispatchReservation } from './contract-dispatch-reservation.js';
import { contractGivesTheSame } from './contract-snapshot-version.js';
import { createStoredRowOriginResolver } from './stored-root-origin.js';
import type { WsClient } from './ws-server.js';
import { createSingleOperationAdmission, type SingleOperationAdmissionDeps } from './single-operation-admission.js';

/** D-153 P2.C — closed set of system-actor channels whose dispatch
 *  path runs through the Engine-boundary policy gate. The first slice
 *  wired `schedule` (scheduler.ts producer); the second wired
 *  `reactive` (auto-run-scheduler.ts producer). All entries here are
 *  `actor: 'system'` channels — no `ContractSnapshot` required because
 *  system actors don't operate under a contract (spec line 391: "no
 *  human or agent presence at dispatch time"). Adding a new
 *  system-actor channel here is one set-entry plus a channel-shaped
 *  `ExecutionSource` at the producer site. */
const POLICY_GATED_SYSTEM_CHANNELS: ReadonlySet<Channel> = new Set([
  'schedule',
  'reactive',
]);

/** D-177 P5b (N.11, codex HIGH fold) — the channels on which `context.event`
 *  is a TRUSTED system-stamped trigger payload (clean origin in the
 *  open-projection walk). These are the server-driven FIRE channels: the
 *  warehouse-bus reactive dispatcher (`triggers/dispatcher.ts`), the
 *  scheduler, the webhook receiver, and idle housekeeping all build the run's
 *  `context.event` from server state, never from model/caller input. Every
 *  other channel (chat / mcp / user / messenger / reception) populates the
 *  same `request.context` from the CALLER — so a `context.event` root there
 *  is model-controlled and must NOT be classed clean (it refuses open and
 *  falls back to the full-payload-pinned exact grant). Today's v1 only seeds
 *  the `('chat','user_self')` offer cell, so open is chat-minted only; this
 *  set makes the gate correct ahead of the non-chat-seed follow-on (N.6). */
const TRUSTED_EVENT_CONTEXT_CHANNELS: ReadonlySet<Channel> = new Set([
  'reactive',
  'schedule',
  'webhook',
  'housekeeping',
]);

const CLI_INVOCATION_EXECUTOR = createCliInvocationExecutor();

// D-182 §8 step 7 — exported so the recipe-less raw-op dispatch
// (`raw-op-dispatch.ts`) resolves a connection's REST base URL identically to
// the recipe catalog-gate path (single source of truth — no divergence).
// D-192 H4 — moved to `./connection-base-url.js` so the Source-sync deps
// composers can resolve the per-connection base URL without a runtime import of
// this large module. Re-exported here for the existing `raw-op-dispatch` importer.
export { connectionBaseUrlFromConfig };

/** D-153 P2.C — closed set of user-actor channels whose dispatch path
 *  runs through the Engine-boundary policy gate under `actor:
 *  'user_self'` (a self-restricted `user_self` — one carrying a
 *  `contract_id`, D-161 N.3 — flows through the same gate, narrowed by
 *  its contract).
 *
 *  Per-cell baselines in `packages/contracts/src/policy-matrix.ts`:
 *    - `(user, user_self)` (line 332): `ALL_KINDS × ALL_RISK_TIERS` —
 *      the user driving their own client. Most permissive cell;
 *      approval only on `destructive` (approval is a separate substrate
 *      check via `requiresApproval`, not the admission gate here).
 *      Adding `'user'` here is observational gating that mostly threads
 *      the source through to the policy gate — the only behavioral
 *      change is the gate's fail-closed posture on missing manifests
 *      (a recipe referencing an unknown ingredient now hard-fails with
 *      `RECIPE_POLICY_DENIED` instead of failing inside `executeRecipe`).
 *      Audit-row persistence of `execution_source` landed separately
 *      in D-145 engine-wiring slice 2 (`AuditEntry.execution_source`).
 *    - `(chat, user_self)` (line 354): admits `read | write | admin`
 *      and hard-denies `destructive` (chat sentences shouldn't be able
 *      to nuke things; Settings → Destructive UI is the only authorised
 *      path).
 *    - `(messenger, user_self)` deliberately mirrors `(chat, user_self)`
 *      ("user sending themselves a command via Slack / Telegram",
 *      policy-matrix.ts) — same admitted tiers, so the flip from the
 *      chat-shaped disguise to the real source changed WHICH cell gates
 *      a messenger dispatch (a store-edited messenger lockdown now
 *      applies), not what the baseline admits.
 *
 *  Like the system set, no `ContractSnapshot` is required — `user_self`
 *  doesn't operate under a contract (spec line 408). The gate runs
 *  against the baseline `(channel × actor)` cell only.
 *
 *  Fifth P2.C slice wired `chat` (chat-orchestrator.ts producer →
 *  registry → chat-tool-handlers' `buildExecuteRequest`); sixth slice
 *  wires `user` (rpc-handler producer below — `makeExecuteHandlers`
 *  resolves the channel-shaped source from the connected `WsClient`).
 *  The messenger execution-source threading slice wires `messenger`:
 *  the D-160 messenger turn driver threads the channel-minted
 *  `(messenger × user_self)` inbound source through `runChatTurn` →
 *  `dispatchTool` → `buildInternalDispatchCtx`, so its Tier 1/2
 *  dispatches arrive here as themselves — previously they rode the
 *  chat-shaped internal ctx and were gated (and session-granted) as
 *  chat. A messenger source that is NOT in this set would skip the
 *  gate entirely (audited-but-ungated — the D-177 P2b failure shape),
 *  which is why the set membership lands in the SAME change as the
 *  producer flip. `(messenger, contracted_user)` stays fail-closed
 *  (FAIL_CLOSED_CELL; no producer mints it today). */
const POLICY_GATED_USER_CHANNELS: ReadonlySet<Channel> = new Set([
  'chat',
  'user',
  'messenger',
]);

/** D-153 P2.C — local-owner fallback identifier for the rpc-driven
 *  `user` ExecutionSource. Recued's `project_single_user_warehouse_-
 *  invariant` (one server == one human identity) means the connected
 *  client's `user_id` is a constant when the client hasn't reported
 *  one via `register`. Multi-tenant deployments would replace this
 *  with the authenticated principal. Mirrors the `LOCAL_CHAT_USER_ID`
 *  + `STDIO_MCP_*` constants in the chat orchestrator + mcp-server. */
const LOCAL_RPC_USER_ID = 'local';

/** D-153 P2.C — fallback `client_token_id` for legacy WS connections.
 *  D-148 § A.2.1 populates `WsClient.client_token_id` from the
 *  structured `<token_id>.<bearer>` upgrade path; pre-A.2.1 raw-bearer
 *  connections leave it undefined. Falls through to `instance_id`
 *  (always present post-register) before this constant — `'unregistered'`
 *  marks the rare pre-register dispatch state for audit traceability. */
const UNREGISTERED_CLIENT_TOKEN_ID = 'unregistered';

/** D-153 P2.C — build the channel-shaped `ExecutionSource` for an
 *  rpc-driven `user` dispatch (the `execute` rpc method below).
 *  Mirrors the chat orchestrator's `buildChatExecutionSource` for the
 *  rpc surface: `actor: 'user_self'` (the local owner driving their
 *  own client). No `ContractSnapshot` is paired because this
 *  unrestricted `'user_self'` carries no `contract_id` (a self-
 *  restricted `user_self` would — D-161 N.4; that path lands with the
 *  full contracts substrate, open question #21). Source identifiers
 *  fall through gracefully so unregistered / legacy clients still
 *  produce an inspectable source. */
export const buildRpcUserExecutionSource = (
  client: Pick<WsClient, 'user_id' | 'client_token_id' | 'instance_id'>,
): import('@recued/contracts').ExecutionSource => ({
  channel: 'user',
  actor: 'user_self',
  user_id: client.user_id ?? LOCAL_RPC_USER_ID,
  client_token_id:
    client.client_token_id ?? client.instance_id ?? UNREGISTERED_CLIENT_TOKEN_ID,
});

/** D-153 P2.C — closed set of contract-bearing channels whose
 *  dispatch path runs through the Engine-boundary policy gate. Each
 *  channel here MUST carry a `ContractSnapshot` on the
 *  `ExecuteRequest` (spec line 429: "every commit with a
 *  contract-scoped actor MUST carry a `contract_snapshot` field");
 *  the producer resolves the snapshot before dispatch.
 *
 *  `mcp` covers all four mcp wire dispatch sites: legacy
 *  `recued_runRecipe` + `recued_ingredient_*` (mcp-server.ts producers,
 *  third P2.C slice), plus registry-routed Tier 1 `recipe.run` + Tier 2
 *  `<publisher>/<recipe_id>` (mcp-server.ts wire boundary → chat-tool-
 *  handlers' `buildExecuteRequest`, fourth P2.C slice). All four paths
 *  share one `(channel: 'mcp', actor: 'contracted_user')` cell.
 *
 *  `reception` covers both D-207 door runners — `reception-recipe-runner.ts`
 *  (the paired submit/drain dispatch) and `reception-manage-runner.ts` (the
 *  on-the-go reschedule). Both already resolved a `ContractSnapshot` and
 *  passed it on the `ExecuteRequest`; only this set entry was missing, so
 *  `evaluateAdmission` resolved to `undefined` and the ONLY call site of
 *  `evaluatePreflightAdmission` — i.e. the D-207 `allowed_tools` allowlist AND
 *  the D-209 trust ceiling — never ran for a paired reception recipe's plain
 *  `{ingredient: …}` steps. Catalog / `op:` steps were unaffected (they gate
 *  unconditionally via `runCatalogOperation`), which is why the core packs
 *  held and the hole stayed invisible: an owner-authored recipe calling a
 *  kernel slug (`mail-send`, `shared-write`, `contact-upsert`) dispatched
 *  ungated, on an anonymous visitor's request. Found by the D-210 code audit
 *  2026-07-20 (finding 1) and proven A/B — the same ungranted `write` step was
 *  refused on `mcp` and executed silently on `reception`.
 *
 *  ⛔ THE DEFERRAL BELOW IS WHAT MADE THIS A BYPASS RATHER THAN A TODO. This
 *  comment used to name `reception` among the channels that "wire in follow-on
 *  slices" — and D-207, D-209 and D-210 were each designed, ratified and built
 *  on the assumption that follow-on had landed. A documented deferral reads as
 *  *handled* to everyone downstream. Any channel named below is UNGATED TODAY;
 *  treat the list as open findings, not as documentation.
 *
 *  `webhook` (D-209 #1 W3) is the SECOND door found in the same state, by
 *  tracing the reception fix's own "who else?" question. `webhook-recipe-runner.ts`
 *  already resolved a `ContractSnapshot` (`buildWebhookContractSnapshot`) and
 *  passed it to `handleExecute`, under a comment asserting that "a contract-bearing
 *  source with no snapshot THROWS at the policy/preflight gates" — behaviour that
 *  never ran, because the channel was in no set. A vendor's POST could therefore
 *  drive a plain `{ingredient: …}` step outside the door's `allowed_tools`, and a
 *  REVOKED door denied nothing. Proven A/B before the fix: the same ungranted
 *  `write` returned `success: true` with the step dispatched.
 *
 *  ⚠ Safe to turn on for a channel whose snapshot is CONDITIONAL: the runner
 *  builds one only when the source carries a `contract_id`, and
 *  `evaluatePreflightAdmission` throws only when `executionSourceHasContract`.
 *  A door-less source (unstamped trigger row) therefore cannot be broken by the
 *  gate switching on — and since the gate did not run AT ALL before, adding a
 *  channel here is neutral-or-stricter by construction, never looser.
 *
 *  `chat` / `messenger` / `user` are deliberately absent from THIS set because
 *  `POLICY_GATED_USER_CHANNELS` gates them. A source on any of those channels
 *  that carries a contract id is still required to carry a matching snapshot:
 *  `executionSourceHasContract` forwards it to `evaluatePreflightAdmission`,
 *  which throws when it is absent. Keep producer identity and channel-set
 *  membership aligned in the same change so a newly introduced channel cannot
 *  become audited-but-ungated.
 *
 *  ⏭ `bridge` needs nothing: it has NO producer minting a `bridge`-channel
 *  `ExecutionSource`. `housekeeping` is handled by its own source-less branch
 *  below and deliberately passes no `execution_source` at all. Those two were
 *  checked when `webhook` was, so this list is now believed complete for
 *  channels that actually produce contract-bearing dispatches. */
const POLICY_GATED_CONTRACT_CHANNELS: ReadonlySet<Channel> = new Set([
  'mcp',
  'reception',
  'webhook',
]);

/** D-172 P2 (review F2 finding A) — true iff a `mail-send` `attachments` input
 *  carries something, mirroring EXACTLY what `normalizeMailSend`
 *  (`packages/contracts/src/mail-compose/normalize.ts`) forwards to
 *  `MailCollection.send`: it wraps ANY single value into a list, a string and a
 *  file object alike, and drops only an absent value or an empty list. So the F2
 *  secondary `data-file-read` probe fires for everything else; a test on
 *  `Array.isArray` or on strings alone would let the other form read file bytes
 *  ungated. What an element is gets no check here: a malformed one is refused
 *  downstream, so counting it is the fail-closed side.
 *
 *  ⛔ The probe sees a step's RAW input, so a reference arrives as text. Exactly
 *  one kind may count as empty: a reference to one of the run's own settings
 *  (`{{config.x}}`), which are fixed before the first step, so what it holds here
 *  is what the send reads. A step's output, a loop's item or a mixed template can
 *  still turn into a file after this probe, so each counts as one.
 *  `send-composed-mail` hands over `{{config.attachments}}` on every run, and an
 *  email with nothing attached was refused behind every contract that does not
 *  open files (2026-12-22). */
const RUN_SETTING_REF = /^\{\{\s*config\.[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/;
const hasMailSendAttachment = (attachments: unknown, stores: NamespaceStores): boolean => {
  const carried = typeof attachments === 'string' && RUN_SETTING_REF.test(attachments)
    ? (resolveDeep({ value: attachments }, stores) as { value: unknown }).value
    : attachments;
  return carried !== undefined && carried !== null && carried !== ''
    && !(Array.isArray(carried) && carried.length === 0);
};

/** How the owner knows the values held calls carry (D-336 §40–§52): the mailbox a send goes from by its address, the
 *  people by the contacts they are, the calendar event a change is of, the CRM records by the names Recued keeps of
 *  them, the client and the documents a reminder is about. `call` is the one whose event, record or connection they are
 *  read by. One rule for a held call's approval and for the question before a run (D-402 ruling 19), which shows the same
 *  call before anything ran. */
const heldCallValueLabels = (
  deps: Pick<ExecuteHandlerDeps, 'listSendCapableMailboxes' | 'contactStore' | 'calendarEventLabel' | 'ownerTimeZone'
    | 'crmRecordMirror' | 'localManifestStore' | 'connectionStore' | 'executorConfig' | 'getDocumentReminders' | 'imports'>,
  calls: readonly unknown[],
  call: { readonly slug?: string; readonly input?: unknown; readonly operation_id?: string; readonly connection_name?: string },
  source: ExecuteRequest['execution_source'],
): ApprovalValueLabels | undefined => heldImportLabels(deps.imports, calls, source) ?? mergeValueLabels(
  mergeValueLabels(
    mergeValueLabels(
      heldSenderValueLabels(calls, deps.listSendCapableMailboxes),
      heldPeopleValueLabels(calls, deps.contactStore),
    ),
    // §52 — and the calendar event it changes, saying when Google emails its guests.
    heldCalendarValueLabels(
      call.slug,
      call.input,
      deps.calendarEventLabel === undefined ? undefined
        : (slug, source_id, patch) => deps.calendarEventLabel!(slug, source_id, deps.ownerTimeZone?.(), patch),
    ),
  ),
  mergeValueLabels(mergeValueLabels(heldDocumentReminderLabels(call.slug, calls, deps.getDocumentReminders), heldSharedRecordLabels(call.slug, calls) ?? heldCommitmentLabels(call.slug)), heldRecordValueLabels(calls, {
    mirror: deps.crmRecordMirror,
    registry: liveVendorRegistry(deps.localManifestStore),
  }, heldRecordArgument(
    // The gate records the operation by its key or by its declared id.
    call.operation_id === undefined
      ? undefined
      : Object.entries((call.slug === undefined ? undefined : deps.executorConfig.manifests.get(call.slug))?.operations ?? {})
        .find(([key, spec]) => key === call.operation_id || spec.operation_id === call.operation_id)?.[1]?.record_id_arg,
    call.connection_name,
    deps.connectionStore,
  ))),
);

type RunObservabilityWrite =
  | 'audit_append'
  | 'audit_degraded_marker'
  | 'provenance_links';

const serializeLogError = (error: unknown): Record<string, unknown> => {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  return { message: String(error) };
};

const recordRunDegradation = (
  degraded: RunDegradation[],
  reason: RunDegradation,
): RunDegradation[] => {
  if (!degraded.includes(reason)) degraded.push(reason);
  return [...degraded];
};

const logRunObservabilityWriteFailure = (opts: {
  run_id: string;
  failed_write: RunObservabilityWrite;
  degraded: RunDegradation;
  all_degraded: readonly RunDegradation[];
  error: unknown;
}): void => {
  console.error('[execute-handler] run observability write failed', {
    run_id: opts.run_id,
    failed_write: opts.failed_write,
    degraded: opts.degraded,
    all_degraded: [...opts.all_degraded],
    error: serializeLogError(opts.error),
  });
};

/** Ordinary gated-action projection updates remain best-effort. The operation
 * this invocation resumed is settled through the verified helper below because
 * its answered checkpoint cannot retire with a nonterminal receipt. */
const updateGatedActionReceipt = async (
  store: GatedActionStore | undefined,
  actionRef: string | undefined,
  operation: (store: GatedActionStore, actionRef: string) => Promise<unknown>,
): Promise<void> => {
  if (store === undefined || actionRef === undefined) return;
  try {
    await operation(store, actionRef);
  } catch (error) {
    console.warn(
      `[execute-handler] gated action update failed for action_ref=${actionRef}: `
        + (error instanceof Error ? error.message : String(error)),
    );
  }
};

/** Terminal settlement for the operation this invocation resumed is part of
 * the durable answer transaction. A storage adapter may throw after commit,
 * so verify the readback before deciding the checkpoint may retire. */
const finishResumedGatedActionReceipt = async (
  store: GatedActionStore | undefined,
  actionRef: string | undefined,
  input: FinishGatedActionInput,
): Promise<void> => {
  if (store === undefined || actionRef === undefined) return;
  let settled;
  try {
    settled = await store.finish(actionRef, input);
  } catch (error) {
    try {
      settled = await store.get(actionRef);
    } catch {
      throw error;
    }
    if (settled === null || !isGatedActionTerminal(settled.status)) throw error;
  }
  if (settled === null) {
    throw new Error(`resumed gated action receipt disappeared: ${actionRef}`);
  }
  if (!isGatedActionTerminal(settled.status)) {
    throw new Error(`resumed gated action receipt did not settle: ${actionRef}`);
  }
};

/** How many of the approved items did what, one of them said as one. */
const approvedItems = (count: number, how: 'done' | 'failed' | 'passed_on'): string => {
  const [one, many] = { done: ['is done', 'are done'], failed: ['failed', 'failed'],
    passed_on: ['was passed on and finishes on its own', 'were passed on and finish on their own'] }[how];
  return count === 1 ? `The approved item ${one}.` : `All ${count} approved items ${many}.`;
};
/** The same where the answer for some of them (`doubt`) got lost. */
const approvedItemsInDoubt = (done: number, doubt: number, total: number): string =>
  `Recued cannot tell whether ${total === 1 ? 'the approved item' : `${doubt} of ${total} approved items`} went through. ${
    done === 0 ? '' : `${done} ${done === 1 ? 'is' : 'are'} done. `}Check Logs before you try again.`;

const settleCompletedGatedStep = async (
  store: GatedActionStore | undefined,
  actionRef: string | undefined,
  step: ExecutionResult['steps'][number],
  chunkedUploads: readonly ChunkedUploadAuditInfo[] = [],
  foreachSegment?: { start_index: number; end_index?: number },
): Promise<void> => {
  if (store === undefined || actionRef === undefined) return;
  let receiptStep = step;
  if (step.foreach !== undefined && foreachSegment !== undefined) {
    const entries = Array.isArray(step.result) ? step.result : undefined;
    const endIndex = foreachSegment.end_index ?? entries?.length;
    const validRange = entries !== undefined
      && Number.isInteger(foreachSegment.start_index)
      && foreachSegment.start_index >= 0
      && endIndex !== undefined
      && Number.isInteger(endIndex)
      && endIndex >= foreachSegment.start_index
      && endIndex <= entries.length;
    if (!validRange || endIndex === undefined || entries === undefined) {
      await finishResumedGatedActionReceipt(store, actionRef, {
        status: 'in_doubt',
        status_message: 'Recued cannot tell which of the items went through. Check Logs before you try again.',
        result: step.result,
        observed: { items: 0, succeeded: 0, failed: 0 },
      });
      return;
    }
    const segmentEntries = entries.slice(foreachSegment.start_index, endIndex);
    receiptStep = {
      ...step,
      result: segmentEntries,
      foreach: {
        items: segmentEntries.length,
        failed: segmentEntries.filter((entry) => entry !== null
          && typeof entry === 'object'
          && !Array.isArray(entry)
          && (entry as { ok?: unknown }).ok === false).length,
      },
    };
  }
  const input = await (async (): Promise<FinishGatedActionInput> => {
    if (receiptStep.skipped) {
      return {
        status: 'cancelled',
        status_message: 'It was skipped, so nothing was done.',
        result: receiptStep.result,
        observed: { items: 0, succeeded: 0, failed: 0 },
      };
    }
    const record = await store.get(actionRef);
    if (record?.approved_bound !== undefined || chunkedUploads.length > 0) {
      const resultEntries = receiptStep.foreach !== undefined
        && Array.isArray(receiptStep.result)
        ? receiptStep.result
        : undefined;
      const iterationError = resultEntries?.find((entry) => entry !== null
        && typeof entry === 'object'
        && !Array.isArray(entry)
        && (entry as { ok?: unknown }).ok === false) as
          | { error?: unknown }
          | undefined;
      const effectiveError = receiptStep.error ?? iterationError?.error;
      const result = {
        ...(effectiveError !== null && effectiveError !== undefined
          ? { error: effectiveError }
          : {}),
        result: receiptStep.result,
        chunked_upload: chunkedUploads.length === 1
          ? chunkedUploads[0]
          : chunkedUploads,
      };
      // An approval carrying an egress bound is a chunked act. Its result can
      // be output-mapped (or provider-controlled), so absence of the adapter's
      // host-measured telemetry can never be interpreted as one successful
      // call. Absence cannot distinguish a true pre-dispatch refusal from an
      // adapter failure after egress, so even an error remains in doubt.
      if (chunkedUploads.length === 0) {
        return {
          status: 'in_doubt',
          status_message: 'Recued cannot tell whether the upload went through. Check Logs before you try again.',
          result,
          observed: { items: 0, succeeded: 0, failed: 0 },
        };
      }
      // One non-foreach ingredient dispatch produces exactly one connection
      // audit emission. More than one would make it impossible to prove which
      // act the approval bought, so retain every safe count but stop in doubt.
      const validCount = (value: unknown): value is number =>
        Number.isInteger(value) && (value as number) >= 0;
      const partitionsValid = chunkedUploads.every((entry) =>
        validCount(entry.requests)
        && validCount(entry.requests_succeeded)
        && validCount(entry.requests_failed)
        && entry.requests_succeeded + entry.requests_failed === entry.requests);
      const requests = partitionsValid
        ? chunkedUploads.reduce((total, entry) => total + entry.requests, 0)
        : 0;
      const succeeded = partitionsValid
        ? chunkedUploads.reduce((total, entry) => total + entry.requests_succeeded!, 0)
        : 0;
      const failed = partitionsValid
        ? chunkedUploads.reduce((total, entry) => total + entry.requests_failed!, 0)
        : 0;
      const exceedsApproval = record?.approved_bound !== undefined
        && requests > record.approved_bound.requests;
      const segmentCardinalityValid = receiptStep.foreach === undefined
        || receiptStep.foreach.items === 1;
      if (!partitionsValid
        || chunkedUploads.length !== 1
        || exceedsApproval
        || !segmentCardinalityValid) {
        return {
          status: 'in_doubt',
          status_message: 'The upload did not go the way it was approved, and Recued cannot tell how far it came. Check Logs before you try again.',
          result,
          observed: { items: requests, succeeded: 0, failed: 0 },
        };
      }
      const telemetry = chunkedUploads[0]!;
      if (requests === 0) {
        return telemetry.outcome === 'failed' && effectiveError !== null
          && effectiveError !== undefined
          ? {
              status: 'failed',
              status_message: 'The upload failed before anything was sent.',
              result,
              observed: { items: 0, succeeded: 0, failed: 0 },
            }
          : {
              status: 'in_doubt',
              status_message: 'Recued cannot tell whether the upload went through. Check Logs before you try again.',
              result,
              observed: { items: 0, succeeded: 0, failed: 0 },
            };
      }
      if ((telemetry.outcome === 'failed' || telemetry.outcome === 'processing_failed')
        && (effectiveError === null || effectiveError === undefined)) {
        return {
          status: 'in_doubt',
          status_message: 'Recued cannot tell whether the upload went through. Check Logs before you try again.',
          result,
          observed: { items: requests, succeeded: 0, failed: 0 },
        };
      }
      if (telemetry.outcome === 'committed') {
        return {
          status: 'succeeded',
          status_message: 'The upload is complete.',
          result,
          // A committed act is successful as a whole even if a non-essential
          // status poll failed along the way. Preserve that request in the
          // exact partition while the receipt state remains authoritative.
          observed: { items: requests, succeeded, failed },
        };
      }
      if (telemetry.outcome === 'committed_unconfirmed') {
        return {
          status: 'succeeded',
          status_message: 'The upload is complete. Whether it has been processed there is not known yet.',
          result,
          observed: { items: requests, succeeded, failed },
        };
      }
      if (telemetry.outcome === 'processing_failed') {
        return {
          status: 'partial',
          status_message: 'The upload arrived, but it could not be processed there.',
          result,
          observed: { items: requests, succeeded, failed },
        };
      }
      if (effectiveError !== null
        && typeof effectiveError === 'object'
        && !Array.isArray(effectiveError)
        && (effectiveError as { code?: unknown }).code === 'ACTION_DELIVERY_UNCERTAIN') {
        return {
          status: 'in_doubt',
          status_message: 'Recued cannot tell whether the upload was finished. Check there before you try again.',
          result,
          // The uncertain commit request is intentionally left unclassified.
          observed: { items: requests, succeeded, failed: 0 },
        };
      }
      return {
        status: succeeded > 0 ? 'partial' : 'failed',
        status_message: succeeded > 0
          ? 'The upload broke off part way. Nothing was saved there.'
          : 'The upload failed before anything arrived.',
        result,
        observed: { items: requests, succeeded, failed },
      };
    }
    if (receiptStep.error !== null) {
      return {
        status: 'failed',
        status_message: receiptStep.error.message ?? 'It failed, and no reason was given.',
        result: { error: receiptStep.error, result: receiptStep.result },
        // An answer that got lost is not known to have failed: the owner's notice goes by this (`projectGatedActionApprovalGroup`).
        observed: { items: 1, succeeded: 0, failed: isInDoubtError(receiptStep.error) ? 0 : 1 },
      };
    }
    const settlementMode = record?.settlement_mode ?? 'returned_result';
    if (receiptStep.foreach !== undefined) {
      const sourceItems = Math.max(0, Math.floor(receiptStep.foreach.items));
      // `foreach.items` is source cardinality. Per-item `skip_when` entries
      // crossed no provider boundary, so they remain in the exact aggregate
      // result but do not inflate the receipt's provider-attempt counts.
      const resultEntries = Array.isArray(receiptStep.result) ? receiptStep.result : undefined;
      const skipped = resultEntries?.filter((entry) => entry !== null
        && typeof entry === 'object'
        && !Array.isArray(entry)
        && (entry as { skipped?: unknown }).skipped === true).length ?? 0;
      const items = Math.max(0, sourceItems - Math.min(sourceItems, skipped));
      const failed = Math.min(
        items,
        Math.max(0, Math.floor(receiptStep.foreach.failed)),
      );
      const observed = {
        items,
        succeeded: items - failed,
        failed,
      };
      if (settlementMode === 'durable_handoff') {
        // No accepted iteration means there is no asynchronous continuation
        // to prove. Preserve the ordinary foreach outcome for empty/all-failed
        // batches instead of inventing a handoff for the aggregate receipt.
        if (observed.succeeded === 0) {
          const status = observed.failed === 0 ? 'succeeded' : 'failed';
          return {
            status,
            status_message: status === 'succeeded'
              ? 'There was nothing left to do.'
              : approvedItems(observed.items, 'failed'),
            result: receiptStep.result,
            observed,
          };
        }
        if (resultEntries === undefined) {
          return {
            status: 'in_doubt',
            status_message: 'Recued cannot tell which of the items were passed on. Check Logs before you try again.',
            result: receiptStep.result,
            observed: { items, succeeded: 0, failed, dispatched: 0 },
          };
        }
        const attempted = resultEntries.filter((entry) => !(entry !== null
          && typeof entry === 'object'
          && !Array.isArray(entry)
          && (entry as { skipped?: unknown }).skipped === true));
        const successful = attempted.filter((entry): entry is {
          ok: true;
          result: unknown;
        } => entry !== null
          && typeof entry === 'object'
          && !Array.isArray(entry)
          && (entry as { ok?: unknown }).ok === true);
        const handoffs = successful.map((entry) =>
          gatedActionHandoffFromResult(entry.result, actionRef, settlementMode));
        const dispatched = Math.min(
          observed.succeeded,
          handoffs.filter((handoff) => handoff !== undefined).length,
        );
        if (
          attempted.length !== items
          || successful.length !== observed.succeeded
          || dispatched !== observed.succeeded
        ) {
          return {
            status: 'in_doubt',
            status_message: 'Recued cannot tell whether every item was passed on. Check Logs before you try again.',
            result: receiptStep.result,
            observed: { items, succeeded: 0, failed, dispatched },
          };
        }
        return {
          status: failed === 0 ? 'dispatched' : 'partial',
          status_message: failed === 0
            ? approvedItems(items, 'passed_on')
            : `${dispatched} of ${items} approved items were passed on; ${failed} failed.`,
          result: receiptStep.result,
          observed: { items, succeeded: 0, failed, dispatched },
          handoff: dispatched === 1
            ? handoffs[0]!
            : { kind: 'deferred_execution', ref: actionRef },
        };
      }
      // Said in the words alone: a start of the server reads the status, and would ask for a loop in doubt once more.
      const doubt = resultEntries?.filter((entry) => isInDoubtError((entry as { error?: unknown } | null)?.error)).length ?? 0;
      const status = observed.failed === 0
        ? 'succeeded'
        : observed.succeeded === 0
          ? 'failed'
          : 'partial';
      return {
        status,
        status_message: status === 'succeeded'
          ? approvedItems(observed.items, 'done')
          : doubt > 0 ? approvedItemsInDoubt(observed.succeeded, doubt, observed.items)
          : status === 'failed'
            ? approvedItems(observed.items, 'failed')
            : `${observed.succeeded} of ${observed.items} approved items ${observed.succeeded === 1 ? 'is' : 'are'} done. The rest failed.`,
        // Retain the exact approval segment, bounded by the store. For the
        // ordinary one-ask batch this is the whole remaining foreach; a later
        // same-step ask or per-item chunk bound supplies a narrower slice.
        result: receiptStep.result,
        observed: { ...observed, failed: observed.failed - doubt },
      };
    }
    const handoff = gatedActionHandoffFromResult(receiptStep.result, actionRef, settlementMode);
    if (settlementMode === 'durable_handoff' && handoff === undefined) {
      return {
        status: 'in_doubt',
        status_message: 'Recued cannot tell whether it was passed on. Check Logs before you try again.',
        result: receiptStep.result,
        observed: { items: 1, succeeded: 0, failed: 0 },
      };
    }
    return handoff === undefined
      ? {
          status: 'succeeded',
          status_message: 'It went through.',
          result: receiptStep.result,
          observed: { items: 1, succeeded: 1, failed: 0 },
        }
      : {
          status: 'dispatched',
          status_message: 'It was passed on and finishes on its own.',
          result: receiptStep.result,
          observed: { items: 1, succeeded: 0, failed: 0, dispatched: 1 },
          handoff,
        };
  })();
  await finishResumedGatedActionReceipt(store, actionRef, input);
};

/** D-201 Slice 10R — how far one step got, as the engine reported it, in a
 *  resumed run the server's own stop may end. */
export interface RestartStepProgress {
  readonly id: string;
  started: boolean;
  finished: boolean;
  skipped: boolean;
  failed: boolean;
  /** Why it failed. */
  error?: ExecutionResult['steps'][number]['error'];
}

/** D-201 Slices 10N and 10R — where the server's own stop left a resumed run,
 *  from the steps the engine reported from the approved one on. The owner's
 *  calls (2026-11-19): the next start finishes the run without asking again,
 *  from the first step that had not started, with what each finished step
 *  returned standing in for it. Pure: `settleRestartStop` writes from it.
 *
 *  - `unsent`: the approved step never started, so nothing it approves was sent.
 *  - `approved_in_doubt`: it started and did not come back as a value can stand
 *    in for: under way at the stop, failed, chunked uploads, or a resume bound
 *    to an egress budget, a resource review or a loop's progress. D-201 Slice
 *    10BH (the owner's call, 2026-11-21) — a `foreach` that finished is kept as
 *    any step that came back is: its value holds each item's result, which its
 *    receipt is settled from. It was always in doubt, so its try again sent
 *    every item again and ran each later step again.
 *  - `returned`: it came back, and every step after it that started had either
 *    finished, kept as it came out to stand in for its step, or is a transform
 *    or guard under way, which sends nothing and simply runs again.
 *  - `later_in_doubt`: it came back, but a later step that can send something
 *    (anything but a transform or guard) was under way at the stop, failed, or
 *    left no value. 10Q finding 1: the 10N form looked at the approved step
 *    alone, so the next start ran every later step again, and a create that ran
 *    unasked after it was made twice. D-201 Slice 10W (10V finding 1) — with
 *    each later step that finished before it (`later`), so the owner's try again
 *    goes on from the step in doubt, those standing in.
 *
 *  D-201 Slice 10W (10V finding 13) — a step the run was REPLAYING (`replayed`)
 *  sends nothing, so a stop during its replay leaves it as known as before: its
 *  kept value stands, never "under way". A wait before a replay (the shared
 *  prefetch) read as a live call, and a run that could be finished went in doubt.
 *  And every step it replays is kept again, reached or not: 10R kept only the
 *  steps this run reported, so a stop after the approved step's replay and
 *  before the next replay kept none of the later ones, and the next start sent
 *  them again. */
export type RestartStopClassification =
  | { readonly kind: 'unsent' }
  /** D-201 Slice 10BC (10AY finding 2) — `went_past`: a step after the
   *  approved one started, so a try again that asks for the approved step again
   *  runs again each later step that went through. A loop, a chunked upload or
   *  a bound resume is in doubt here however far the run got: 10AV's row named
   *  it as a plain step in doubt, and Settings said only it could run twice. */
  | {
    readonly kind: 'approved_in_doubt';
    readonly went_past?: true;
    /** D-201 Slice 10BP (the 10BM audit's note) — the step came back before the
     *  stop, though Recued cannot keep what it did, and nothing after it started
     *  (`went_past` says the rest). Its words say it returned: they said it was
     *  running. */
    readonly returned?: true;
  }
  | {
    readonly kind: 'returned';
    readonly value: unknown;
    readonly skipped: boolean;
    readonly later: readonly ReplayedStep[];
  }
  | {
    readonly kind: 'later_in_doubt';
    readonly value: unknown;
    readonly skipped: boolean;
    readonly step_id: string;
    /** The later steps that finished before it, as they came out. */
    readonly later: readonly ReplayedStep[];
  };

export const classifyRestartStop = (input: {
  approvedStepId: string;
  /** The executed recipe's steps, for each step's kind. */
  steps: readonly RecipeStep[];
  /** In the order they started, from the approved step on. */
  progress: readonly RestartStepProgress[];
  stepValues: Readonly<Record<string, unknown>>;
  /** Chunked uploads the approved step made. */
  approvedUploads: number;
  /** No egress bound, resource review or foreach progress on the resume. */
  plain: boolean;
  /** D-201 Slice 10W (10V finding 13) — what this run replays rather than
   *  runs: the approved step's kept value and the later steps kept with it. */
  replayed?: {
    readonly approved?: { readonly value: unknown; readonly skipped?: true };
    readonly steps?: readonly ReplayedStep[];
  };
}): RestartStopClassification => {
  const [approved, ...after] = input.progress;
  if (approved === undefined) return { kind: 'unsent' };
  const definition = (id: string): RecipeStep | undefined => input.steps.find((step) => step.id === id);
  const approvedReplay = approved.id === input.approvedStepId ? input.replayed?.approved : undefined;
  const replayedLater = (id: string): ReplayedStep | undefined =>
    input.replayed?.steps?.find((step) => step.step_id === id);
  let value: unknown;
  let skipped: boolean;
  if (approvedReplay !== undefined) {
    // Replayed: what it returned is known, however far its replay got.
    value = approvedReplay.value;
    // D-201 Slice 10BO (10BM finding 7) — skipped, as the stop that kept it
    // read it. A replay read as one that ran, and every row past it said so.
    skipped = approvedReplay.skipped === true;
  } else if (approved.id !== input.approvedStepId || !approved.started || !approved.finished || approved.failed
    || !input.plain || input.approvedUploads > 0
    || !Object.hasOwn(input.stepValues, approved.id)) {
    const returned = approved.id === input.approvedStepId && approved.started && approved.finished && !approved.failed;
    return {
      kind: 'approved_in_doubt',
      ...(after.length > 0 ? { went_past: true as const } : returned ? { returned: true as const } : {}),
    };
  } else {
    value = approved.skipped ? null : input.stepValues[approved.id];
    skipped = approved.skipped;
  }
  // What it replays stands as kept, ahead of what this run did after it.
  const later: ReplayedStep[] = [...(input.replayed?.steps ?? [])];
  for (const step of after) {
    // Replayed (whether its replay finished or was under way): kept above.
    if (replayedLater(step.id) !== undefined) continue;
    if (step.finished && !step.failed && (step.skipped || Object.hasOwn(input.stepValues, step.id))) {
      const stepValue = input.stepValues[step.id];
      later.push(step.skipped || stepValue === undefined
        ? { step_id: step.id, skipped: step.skipped }
        : { step_id: step.id, skipped: false, value: stepValue });
      continue;
    }
    // Under way at the stop, failed, or with no value to stand in. A transform
    // or a guard sends nothing, so it runs again; and nothing after it started.
    const kind = definition(step.id) === undefined
      ? undefined
      : stepType(definition(step.id) as unknown as Record<string, unknown>);
    if (kind === 'transform' || kind === 'guard') break;
    return { kind: 'later_in_doubt', value, skipped, step_id: step.id, later };
  }
  return { kind: 'returned', value, skipped, later };
};

/** D-201 Slice 10BH — the approved step is a loop (`foreach`). */
export const isApprovedLoop = (steps: readonly RecipeStep[], approvedStepId: string): boolean => {
  const loop = (steps.find((step) => step.id === approvedStepId) as { foreach?: unknown } | undefined)?.foreach;
  return loop !== undefined && loop !== null;
};

/** D-201 Slice 10BH — a kept loop's step log, as the engine leaves one: its
 *  value is each item's result (`{ ok, … }`), and its receipt is settled item
 *  by item from them, as on the normal road. */
const keptLoopStepLog = (id: string, value: unknown): ExecutionResult['steps'][number] => {
  const entries = Array.isArray(value) ? value : [];
  return {
    id,
    type: 'ingredient',
    skipped: false,
    result: value,
    error: null,
    duration_ms: 0,
    foreach: {
      items: entries.length,
      failed: entries.filter((entry) => !(entry !== null && typeof entry === 'object'
        && (entry as { ok?: unknown }).ok === true)).length,
    },
  } as ExecutionResult['steps'][number];
};

/** The log of a step that ended before a stop, as the engine leaves one. */
const endedStepLog = (
  step: RestartStepProgress, values: Readonly<Record<string, unknown>>, loop: boolean,
): ExecutionResult['steps'][number] => (loop && !step.skipped && !step.failed
  ? keptLoopStepLog(step.id, values[step.id])
  : {
    id: step.id, type: 'ingredient', skipped: step.skipped, result: step.skipped || step.failed ? null : values[step.id],
    error: step.error ?? null, duration_ms: 0,
  } as ExecutionResult['steps'][number]);

/** A run the owner stopped waits for the answer of the approved action that was on its way: ten seconds at most, and no longer
 *  than the server stays up. `ended`: the engine is through with it. */
const waitForStoppedAction = async (ended: Promise<void>, goingDown: () => boolean): Promise<void> => {
  const answered = ended.then(() => true), until = performance.now() + 10_000;
  while (performance.now() < until && !goingDown()) {
    if (await Promise.race([answered, new Promise<false>((resolve) => { setTimeout(resolve, 50, false); })])) return;
  }
};

/** D-181 § 7c — the receipt of an approved action whose run was stopped, or ran out of time, while it was on its way. That
 *  calls nothing back, so it says what Recued recorded of the action's calls (`calls`): one for each item, as a change is never
 *  sent twice. None that left ⇒ cancelled. `items`: how many a loop's approval was for. */
export const stoppedActionReceipt = (
  calls: readonly Pick<Commit, 'status'>[], items: number | undefined, result: FinishGatedActionInput['result'],
): FinishGatedActionInput => {
  const many = items !== undefined && items > 1;
  const total = many ? items : 1;
  const ended = (how: Commit['status'], most: number): number => Math.min(most, calls.filter(({ status }) => status === how).length);
  const done = ended('succeeded', total);
  const receipt = (status: FinishGatedActionInput['status'], status_message: string): FinishGatedActionInput => ({
    status, status_message, result, observed: { items: total, succeeded: done, failed: ended('failed', total - done) },
  });
  const doubt = calls.filter(({ status }) => status === 'in_doubt' || !isTerminalCommitStatus(status)).length;
  if (doubt > 0) {
    return receipt('in_doubt', many ? `The run was stopped before it finished. ${approvedItemsInDoubt(done, doubt, total)}`
      : 'The run was stopped while this was on its way, and Recued cannot tell whether it went through. Check Logs before you try again.');
  }
  if (done === 0) return receipt('cancelled', 'It was cancelled in Recued before it finished.');
  if (!many) return receipt('succeeded', 'It went through. The run was stopped before it finished.');
  return done === total ? receipt('succeeded', approvedItems(total, 'done'))
    : receipt('partial', `${done} of ${total} approved items ${done === 1 ? 'is' : 'are'} done. The run was stopped before it finished.`);
};

/** D-201 Slice 10W (10V finding 14) — what the stop's classification reads off
 *  the run beside its progress, pinned on its own: a resume bound to an egress
 *  budget, a resource review or a loop's progress is never plain; only the
 *  approved step's chunked uploads count; and what the run replays. The review
 *  replaced the handler's `plain` with `true` and its uploads with 0 and every
 *  test stayed green. */
export const restartClassificationContext = (input: {
  readonly approvedStepId: string;
  readonly resumeFrom: InternalExecuteOverrides['resume_from'];
  readonly chunkedUploadsByStep: ReadonlyMap<string, readonly unknown[]>;
}): {
  approvedUploads: number;
  plain: boolean;
  replayed: NonNullable<Parameters<typeof classifyRestartStop>[0]['replayed']>;
} => ({
  approvedUploads: (input.chunkedUploadsByStep.get(input.approvedStepId) ?? []).length,
  // D-201 Slice 10BH — a loop asked for from its first item, nothing of it run
  // before the ask, is the whole loop: plain, and kept once it finished. A gate
  // raised in a loop always carries its progress, so every loop read as bound.
  // One resumed mid-way stays in doubt: its value holds items an earlier
  // segment settled. D-201 Slice 10BN (10BM finding 3) — items before the ask
  // that its own filter skipped ran nothing: as the engine reads it.
  plain: input.resumeFrom?.egress_bound === undefined
    && input.resumeFrom?.resource_review === undefined
    && (input.resumeFrom?.foreach_progress === undefined
      || loopAskedBeforeAnyItemRan(input.resumeFrom.foreach_progress)),
  replayed: {
    ...(input.resumeFrom?.replayed_result !== undefined
      ? {
        approved: {
          value: input.resumeFrom.replayed_result.value,
          // D-201 Slice 10BO (10BM finding 7).
          ...(input.resumeFrom.replayed_result.skipped === true ? { skipped: true as const } : {}),
        },
      }
      : {}),
    ...(input.resumeFrom?.replayed_steps !== undefined ? { steps: input.resumeFrom.replayed_steps } : {}),
  },
});

/** D-201 Slice 10AV (10AS findings 7 and 9) — what a resumed run would leave
 *  were the server to die as `stepId` starts, read as a stop there is
 *  (`classifyRestartStop`): the approved step in doubt, or, once it came back,
 *  the starting step, what finished before it standing in. A step that sends
 *  nothing (a transform, a guard) is named too, so the row moves past the one
 *  before it. Undefined for a step the run replays (it sends nothing, and the
 *  row it replays from stands) and for a replayed approved step (nothing is in
 *  doubt yet). */
export const stepUnderWay = (input: {
  readonly approvedStepId: string;
  readonly stepId: string;
  readonly steps: readonly RecipeStep[];
  readonly progress: readonly RestartStepProgress[];
  readonly stepValues: Readonly<Record<string, unknown>>;
  readonly resumeFrom: InternalExecuteOverrides['resume_from'];
  readonly chunkedUploadsByStep: ReadonlyMap<string, readonly unknown[]>;
  readonly piiLedgers: () => PiiLedgerStoreSnapshot | undefined;
}): Extract<ApprovedRunRestartStop, { kind: 'in_doubt' }> | undefined => {
  if (input.resumeFrom?.replayed_steps?.some((step) => step.step_id === input.stepId) === true) return undefined;
  const classification = classifyRestartStop({
    approvedStepId: input.approvedStepId,
    steps: input.steps,
    progress: input.progress,
    stepValues: input.stepValues,
    ...restartClassificationContext({
      approvedStepId: input.approvedStepId,
      resumeFrom: input.resumeFrom,
      chunkedUploadsByStep: input.chunkedUploadsByStep,
    }),
  });
  if (classification.kind === 'unsent') return undefined;
  // D-201 Slice 10BC (10AY finding 2) — past an approved step Recued cannot
  // keep: held at it, the steps after it to run again.
  if (classification.kind === 'approved_in_doubt') {
    return { kind: 'in_doubt', ...(classification.went_past === true ? { later_run_again: true as const } : {}) };
  }
  // The approved step replayed, nothing after it started: nothing in doubt.
  if (input.stepId === input.approvedStepId) return undefined;
  const pii = input.piiLedgers();
  return {
    kind: 'in_doubt',
    // The step a stop here would name: this one, or an earlier one that failed
    // and that the run went on past. A transform or a guard starting reads as
    // returned, the steps before it in `later`: it is named, so the row moves
    // past the step before it.
    step_id: classification.kind === 'later_in_doubt' ? classification.step_id : input.stepId,
    value: classification.value,
    later: classification.later,
    ...(pii !== undefined ? { pii_ledgers: pii } : {}),
    // D-201 Slice 10BH — a kept loop, so the start settles its receipt item by item.
    ...(isApprovedLoop(input.steps, input.approvedStepId) ? { approved_foreach: true as const } : {}),
    // D-201 Slice 10BJ (10BF finding 9) — skipped, so the start settles it so.
    ...(classification.skipped ? { approved_skipped: true as const } : {}),
  };
};

/** D-201 Slice 10AB (10AA finding 2) — a held try again that failed rather
 *  than stopped, read as a stop is: the step it failed at, the approved step's
 *  value, and each step that finished before it. A step that finished but
 *  failed the run (its `fail_on`), or a transform that failed, is named by the
 *  run's error. Undefined when the approved step itself is not known to have
 *  come back, which a try again that replays it cannot reach. */
export const failureAfterApproval = (
  classification: RestartStopClassification,
  errors: readonly RecipeError[],
  approvedStepId: string,
  piiLedgers?: PiiLedgerStoreSnapshot,
  /** D-201 Slice 10BH — the approved step is a loop. */
  approvedForeach = false,
): ApprovedRunFailure | undefined => {
  if (classification.kind !== 'returned' && classification.kind !== 'later_in_doubt') return undefined;
  const named = errors.find((error) => typeof error.source?.step_id === 'string'
    && error.source.step_id !== approvedStepId)?.source?.step_id ?? undefined;
  const stepId = classification.kind === 'later_in_doubt' ? classification.step_id : named;
  // What finished before it stands in; it, and what comes after it, runs again.
  const cut = stepId === undefined ? -1 : classification.later.findIndex((step) => step.step_id === stepId);
  return {
    ...(stepId !== undefined ? { step_id: stepId } : {}),
    value: classification.value,
    later: cut === -1 ? [...classification.later] : classification.later.slice(0, cut),
    ...(piiLedgers !== undefined ? { pii_ledgers: piiLedgers } : {}),
    ...(approvedForeach ? { approved_foreach: true as const } : {}),
    // D-201 Slice 10BJ (10BF finding 9).
    ...(classification.skipped ? { approved_skipped: true as const } : {}),
  };
};

const RESTART_APPROVED_IN_DOUBT_MESSAGE = 'The server restarted while the approved action was running, so Recued '
  + 'cannot tell whether it went through. Check before trying it again.';
/** D-201 Slice 10BC (10AY findings 2 and 11) — the run went past an approved
 *  step whose outcome Recued cannot keep: a loop resumed past its first item
 *  (one that finished is kept since 10BH), a chunked upload, a resume bound to
 *  an egress budget or a resource review, or a hand-off its receipt cannot
 *  prove. D-201 Slice 10BI (10BF findings 4 and 5) — the run's record only,
 *  and only when its caller holds the run for the owner's try again; the
 *  receipt, a run held by nothing and a hand-off say otherwise (below). */
export const RESTART_APPROVED_NOT_KEPT_MESSAGE = 'The server restarted after the run went past the approved '
  + 'action, but Recued cannot keep what that action did, so it cannot tell whether it went through. Trying it '
  + 'again asks you for it again, and the steps after it that ran run again too. Check before trying it again.';
/** D-201 Slice 10BI (10BF finding 4) — the receipt's words for that stop, on
 *  any run: what a try again does is the run's record's and Settings' to say,
 *  for only a run its caller holds has one that asks again. The receipt
 *  promised it to chat and MCP runs too. */
export const RESTART_APPROVED_NOT_KEPT_RECEIPT_MESSAGE = 'The server restarted after the run went past the approved '
  + 'action, but Recued cannot keep what that action did, so it cannot tell whether it went through. Check '
  + 'before trying it again.';
/** D-201 Slice 10BI (10BF finding 4) — the run's record and its caller's action
 *  for that stop when nothing holds the run for a try again: a chat or MCP run,
 *  or a webhook run none of whose rows could be kept. Its next run runs each of
 *  its steps again. */
export const RESTART_APPROVED_NOT_KEPT_UNHELD_MESSAGE = 'The server restarted after the run went past the approved '
  + 'action, but Recued cannot keep what that action did, so it cannot tell whether it went through. Running '
  + 'it again runs each of its steps again, that action too. Check before running it again.';
/** D-201 Slice 10BP (the 10BM audit's note) — the approved step came back, but
 *  Recued cannot keep what it did (a loop resumed past its first item, a chunked
 *  upload, a resume bound to an egress budget or a resource review), and the
 *  server restarted before any step after it started. Its receipt, its record and
 *  its caller's action said the operation was running. */
export const restartApprovedReturnedNotKeptMessage = (to: 'receipt' | 'held' | 'unheld'): string =>
  'The server restarted after the approved action returned, but Recued cannot keep what that action did, so it '
  + 'cannot tell whether it went through. '
  + (to === 'held'
    ? 'Trying it again asks you for it again. Check before trying it again.'
    : to === 'unheld'
      ? 'Running it again runs each of its steps again, that action too. Check before running it again.'
      : 'Check before trying it again.');
/** D-201 Slice 10BI (10BF finding 5) — a stop after the approved step returned,
 *  having handed its work on with no hand-off its receipt can check: what the
 *  run did is kept, and only the hand-off is unproven. It said Recued could not
 *  keep what the operation did, or that the operation was running. */
export const restartHandoffUnprovenMessage = (held: boolean, wentPast: boolean): string =>
  'The server restarted after the approved action returned, but Recued cannot prove it went through: it handed '
  + 'its work on, and returned no hand-off Recued can check. '
  + (held
    ? `Trying it again asks you for it again${wentPast ? ', and the steps after it that ran run again too' : ''}. `
      + 'Check before trying it again.'
    : 'Running it again runs each of its steps again, that action too. Check before running it again.');
/** D-201 Slice 10R — a later step, not the approved one, was under way. */
export const RESTART_LATER_STEP_IN_DOUBT_MESSAGE = 'The approved action went through, but the server restarted '
  + 'while a later step was running, so Recued cannot tell whether that step went through. Check before trying it '
  + 'again.';
/** D-201 Slice 10BH — as above, the approved step a kept loop: each of its
 *  items came back with its own result, which may be a failure, so it is said
 *  to have run, not gone through. Its receipt says which items went through. */
/** D-201 Slice 10BZ (10BX finding 5) — as above, the approved step skipped
 *  before the stop (at the answer): its receipt reads cancelled, and the
 *  record said it went through. */
export const RESTART_LATER_STEP_AFTER_SKIP_IN_DOUBT_MESSAGE = 'The approved action was skipped, but the server '
  + 'restarted while a later step was running, so Recued cannot tell whether that step went through. Check before '
  + 'trying it again.';
export const RESTART_LATER_STEP_AFTER_LOOP_IN_DOUBT_MESSAGE = 'The approved action ran for each of its items, as '
  + 'its receipt says, but the server restarted while a later step was running, so Recued cannot tell whether that '
  + 'step went through. Check before trying it again.';

/** D-201 Slice 10AV (10AS finding 9) — the approved step's receipt settled
 *  from the value a held row kept, as a stop that found the step returned
 *  settles it (`settleRestartStop`). Read at the start after a death, before
 *  receipts still dispatching are frozen in doubt: the row was written only
 *  once the step came back. Whether it now reads as having gone through. */
export const settleApprovedStepFromKeptValue = async (
  store: GatedActionStore,
  actionRef: string,
  stepId: string,
  value: unknown,
  /** D-201 Slice 10BH — a kept loop: settled item by item. */
  approvedForeach = false,
  /** D-201 Slice 10BJ (10BF finding 9) — skipped: settled as the live stop
   *  settles a skipped step. It settled as one that ran. */
  approvedSkipped = false,
): Promise<boolean> => {
  await settleCompletedGatedStep(store, actionRef, approvedForeach && !approvedSkipped ? keptLoopStepLog(stepId, value) : {
    id: stepId,
    type: 'ingredient',
    skipped: approvedSkipped,
    result: approvedSkipped ? null : value,
    error: null,
    duration_ms: 0,
  } as ExecutionResult['steps'][number]);
  const settled = await store.get(actionRef);
  return settled?.status === 'succeeded' || settled?.status === 'dispatched'
    // D-201 Slice 10BH — a kept loop's items, some or all failed, are as known.
    || (approvedForeach && (settled?.status === 'partial' || settled?.status === 'failed'))
    // D-201 Slice 10BJ (10BF finding 9) — as the live stop reads a skipped step.
    || (approvedSkipped && settled?.status === 'cancelled');
};

/** D-201 Slices 10N and 10R — what a stop leaves in the approved step's receipt,
 *  and what the resumer is told. The receipt is settled from the step's value
 *  once it came back, as a finished step's is; under way, it reads in doubt.
 *  `actionRef` is absent on the run that finishes a kept one: the first stop
 *  settled its receipt. */
const settleRestartStop = async (input: {
  store: GatedActionStore | undefined;
  actionRef: string | undefined;
  approvedStepId: string;
  classification: RestartStopClassification;
  /** The run's alias ledgers at the stop, kept with what the steps left. */
  piiLedgers: PiiLedgerStoreSnapshot | undefined;
  /** D-201 Slice 10BH — the approved step is a loop. */
  approvedForeach?: boolean;
}): Promise<ApprovedRunRestartStop> => {
  const stop = input.classification;
  if (stop.kind === 'unsent') return { kind: 'unsent' };
  if (stop.kind === 'approved_in_doubt') {
    if (input.actionRef !== undefined) {
      await finishResumedGatedActionReceipt(input.store, input.actionRef, {
        status: 'in_doubt',
        // D-201 Slice 10BI (10BF finding 4) — no try again promised here.
        // D-201 Slice 10BP (the 10BM audit's note) — one that came back, said so.
        status_message: stop.went_past === true ? RESTART_APPROVED_NOT_KEPT_RECEIPT_MESSAGE
          : stop.returned === true ? restartApprovedReturnedNotKeptMessage('receipt')
          : RESTART_APPROVED_IN_DOUBT_MESSAGE,
        result: { reason: 'stopped_by_restart' },
        observed: { items: 1, succeeded: 0, failed: 0 },
      });
    }
    // D-201 Slice 10BC (10AY finding 2) — past it: the steps after it run again.
    return {
      kind: 'in_doubt',
      ...(stop.went_past === true ? { later_run_again: true as const } : {}),
      ...(stop.returned === true ? { returned_not_kept: true as const } : {}),
    };
  }
  if (input.actionRef !== undefined) {
    // D-201 Slice 10BH — a kept loop, item by item.
    await settleCompletedGatedStep(input.store, input.actionRef, input.approvedForeach === true && !stop.skipped
      ? keptLoopStepLog(input.approvedStepId, stop.value)
      : {
        id: input.approvedStepId,
        type: 'ingredient',
        skipped: stop.skipped,
        result: stop.skipped ? null : stop.value,
        error: null,
        duration_ms: 0,
      } as ExecutionResult['steps'][number]);
    const settled = await input.store?.get(input.actionRef);
    if (!(settled?.status === 'succeeded' || settled?.status === 'dispatched'
      || (settled?.status === 'cancelled' && stop.skipped)
      // D-201 Slice 10BH — a kept loop whose items some or all failed: known.
      || (input.approvedForeach === true && (settled?.status === 'partial' || settled?.status === 'failed')))) {
      // Settled otherwise (an asynchronous hand-off it cannot prove): the
      // receipt says what is known, and the run is left for the owner.
      // D-201 Slice 10BC (10AY finding 11) — held at the approved step, and
      // when the run went past it, the steps after it that ran run again too.
      // D-201 Slice 10BI (10BF finding 5) — a hand-off it cannot check, said so.
      return {
        kind: 'in_doubt',
        ...(stop.kind === 'later_in_doubt' || stop.later.length > 0 ? { later_run_again: true as const } : {}),
        ...(settled?.status === 'in_doubt' && settled.settlement_mode === 'durable_handoff'
          ? { handoff_unproven: true as const }
          : {}),
      };
    }
  }
  // D-201 Slice 10W (10V finding 1) — with what went through before it, so the
  // owner's try again goes on from the step in doubt, those standing in.
  if (stop.kind === 'later_in_doubt') {
    return {
      kind: 'in_doubt',
      step_id: stop.step_id,
      value: stop.value,
      later: stop.later,
      ...(input.piiLedgers !== undefined ? { pii_ledgers: input.piiLedgers } : {}),
      ...(input.approvedForeach === true ? { approved_foreach: true as const } : {}),
      // D-201 Slice 10BJ (10BF finding 9) — so the start reads it as this does.
      ...(stop.skipped ? { approved_skipped: true as const } : {}),
    };
  }
  return {
    kind: 'returned',
    value: stop.value,
    later: stop.later,
    ...(input.piiLedgers !== undefined ? { pii_ledgers: input.piiLedgers } : {}),
    // D-201 Slice 10BO (10BM finding 7) — so the run kept for the next start
    // replays it as skipped, as `later_in_doubt` carries it above.
    ...(stop.skipped ? { approved_skipped: true as const } : {}),
  };
};

/** D-145 engine-wiring (D-153 P1) — process-lived correlation tracker.
 *  One instance per server process: the ~1-min intent-burst heuristic
 *  has to observe successive `handleExecute` calls to group them, so
 *  the tracker cannot be per-request. Keyed by `channel_session_id`.
 *  Exposed on `_testing` for suite reset. See `createCorrelationTracker`. */
const correlationTracker = createCorrelationTracker();

/** D-145 engine-wiring (D-153 P1 + slice 2) — the commit-substrate
 *  fields the engine derives once per run and stamps on every
 *  audit/commit row the run writes (the success path + the
 *  policy-gate-denial path). `cognition_session_id` is absent by
 *  construction — cognition is pluggable + DEFAULT DISABLED, so a
 *  recipe run opens no cognition window. Slice 2 adds the full
 *  `execution_source` alongside its derived `channel_session_id`:
 *  run-level by construction (one dispatch origin per run), so it is
 *  coherent on the coarse recipe-run row. `commit_kind` is NOT here —
 *  it is per-tool-call and stays undefined on the recipe-run row until
 *  the Gateway dispatch-outbox writes real per-call commits (a later
 *  slice); see D-153 open question #23. */
type CommitSubstrateFields = {
  channel_session_id?: string;
  correlation_id?: string;
  contract_snapshot?: import('@recued/contracts').ContractSnapshot;
  execution_source?: import('@recued/contracts').ExecutionSource;
};

export interface ExecuteHandlerDeps {
  /** D-427 §3.5 — told what an import left out of its file, in a run a trigger started. `filename`: the event's. One that did
   *  not go through to its end may yet turn the automation off. */
  onImportShortfall?: (trigger_id: string, filename: unknown, shortfall: import('@recued/contracts').ImportShortfall, went_through: boolean) => void;
  /** D-268 amendment 4 — how a run ended that had waited for the owner's yes or for a peer, told to the automation that
   *  started it, by its kind: that one only saw it wait. One object for these deps and every copy of them, since what
   *  carries a run on for a peer has a copy older than the schedulers. */
  waitedRunEnded?: Partial<Record<import('./automation-failure-reporter.js').AutomationUnitKind,
    (id: string, result: ExecuteResponse, request: ExecuteRequest) => void | Promise<void>>>;
  /** D-437 — begins the import of a recipe that is one (`beginImport`), and what an app or the chat asks of one of theirs.
   *  One object, like `waitedRunEnded`: it is filled only once the server listens, and some of these deps' copies are older. */
  imports?: Partial<Pick<import('./imports/import-service.js').Imports, 'start' | 'one' | 'stopOwn' | 'yes' | 'page'>>;
  /** D-419 §5.13 — told what a run of a dish showed that ended well: for the goals it is an automation of. Never of a pass over
   *  old records, nor of its owner only looking at a page. One object, like `waitedRunEnded`. */
  runShown?: { goals?: (dish_id: string, sections: ExecuteResponse['output']['render'], at: number) => void };
  automationRequests?: import('./ai-automation/automation-requests.js').AutomationRequests;
  scheduleAiCalls?: import('./storage/schedule-ai-calls.js').ScheduleAiCalls;
  scheduleMailboxSync?: import('./schedule-mailbox-sync.js').ScheduleMailboxSyncReader;
  scheduleFailureTests?: Pick<import('./storage/schedule-failure-tests.js').ScheduleFailureTests, 'begin'>;
  situationAccess?: import('./situations/access.js').SituationAccess;
  /** D-423 — whether the app behind a run is told that an email in its answer brings a sign-in code or a
   *  password link. Absent ⇒ no answer says so. */
  tellsOfSignInMail?: import('./mail-sign-in-line.js').TellsOfSignInMail;
  preapprovalRuntime?: ReturnType<typeof import('./preapproval-execution.js').createPreapprovalExecutionRuntime>;
  preapprovalDriver?: import('./preapproval-driver.js').PreapprovalDriver;
  preapprovalEnds?: ReturnType<typeof import('./preapproval-ends.js').createPreapprovalEnds>;
  refreshReviewedScheduleWake?: () => void;
  mailDraft?: import('@recued/ingredients').KernelDispatchers['mailDraft'];
  mailDraftForApproval?: import('./mail-draft-service.js').MailDraftService['contentForUpdate'];
  /** D-261 § 1.5 — marks the saved draft an email was written from as sent. */
  mailDraftSends?: import('./mail-draft-sends.js').MailDraftSends;
  kitchenDraftImport?: import('@recued/ingredients').KernelDispatchers['kitchenDraftImport'];
  /** D-402 slice A5 — an AI app's draft request. */
  kitchenDraftFromJob?: import('@recued/ingredients').KernelDispatchers['kitchenDraftFromJob'];
  kitchenDraft?: import('@recued/ingredients').KernelDispatchers['kitchenDraft'];
  /** D-264 — `core.mail.draft.save-to-mailbox`. Optional: a server with no mail stack
   *  wired leaves it absent and the kernel case says so. */
  mailDraftSaveToMailbox?: import('@recued/ingredients').KernelDispatchers['mailDraftSaveToMailbox'];
  preapprovalRequest?: (request: import('@recued/contracts').PreparePreapproval,
    meta: import('@recued/contracts').StepMeta | undefined) => Promise<import('@recued/contracts').PreapprovalResult>;
  recipeStore: RecipeStore;
  /** Durable continuation state for MCP calls paused at an out-of-band
   * approval gate. The execution engine never reads this store; the MCP wire
   * creates the action and the host resumer settles it after re-instantiation. */
  mcpActionStore?: McpActionStore;
  /** Durable owner projection per checkpointed gated step. This is distinct
   * from the MCP invocation-level continuation above. */
  gatedActionStore?: GatedActionStore;
  /** D-201 Slice 10N — an approved run the server's own stop ended after its
   *  approved step returned, kept for the next start to finish without sending
   *  the operation again. Read and written by the host resumer only. Absent ⇒
   *  such a stop is reported as before (the run is not continued). */
  approvalRestartContinuations?: ApprovalRestartContinuationStore;
  /** D-329 §3.4 — the write rules an AI's approvals teach: the resumer keeps each answer to
   *  a held Tier-1 write, and the chat's and the MCP door's gates spend a live rule's use
   *  instead of asking. Absent ⇒ every held write asks. */
  writeRules?: import('./storage/write-rule-store.js').WriteRuleStore;
  /** D-348 — the evidence chains are learned from: the resumer keeps each answer to a held call of
   *  a request of the owner's chats, and its outcome. Absent ⇒ nothing is learned. */
  chainEvidence?: import('./storage/chain-evidence-store.js').ChainEvidenceStore;
  /** D-348 slice 2 — what the evidence teaches: each request key's suggestion and the rules the
   *  owner accepted. Absent ⇒ nothing is suggested. */
  chainRules?: import('./storage/chain-rule-store.js').ChainRuleStore;
  /** D-410 slice 2 — which records each run nobody watched made or changed (spec §8, §15.6). Absent: nothing is kept. */
  runRecordLedger?: import('./storage/run-record-ledger-store.js').RunRecordLedgerStore;
  /** D-410 slice 8 — Recued's own ledger of payouts (spec §3.6): each Pay out and Refund the gate lets through, read
   *  back, and one record paid once. Absent: nothing is kept, and no record is checked against it. */
  payoutLedger?: import('@recued/contracts').PayoutLedgerHooks;
  /** D-410 slice 9, part 2 — each op's proof (§3.4, 10): whether it stands is what a lift on evidence holds on. Absent:
   *  no op is proven, so a lift holds only on the owner's word. */
  opProofs?: Pick<import('./storage/op-proof-store.js').OpProofStore, 'get'>;
  /** D-410 ruling 16 — the evidence the owner's own checks vouched with (spec §3.8), so each piece vouches once.
   *  Absent: a check that vouches once refuses, since it cannot keep its word. */
  ownerCheckEvidence?: import('@recued/contracts').OwnerCheckEvidenceHooks;
  /** D-410 ruling 16, part 2 — the owner's own checks' evidence that is not a pack's read (a mail fact). Absent: such a
   *  check refuses. */
  readOwnerCheckSource?: import('@recued/contracts').OwnerCheckSourceReader;
  /** D-428 §5.3 — the email a run goes back to. Absent: no run is known to go back to one, and every standing yes counts. */
  startingEmail?: import('./starting-email.js').StartingEmailReader;
  /** D-410 slice 12a, step 1 — the owner's stop list, for the gate (`ExecutionContext.outreachStopListed`). */
  outreachStopListed?: (email: string) => import('@recued/contracts').ContactStopListEntry | undefined;
  /** D-410 ruling 18 — the AI's second confirmation on a check that vouched, for a call the owner's lift would open.
   *  Absent: no answer, so such a check's lift stays closed and the call asks the owner. */
  ownerCheckAiConfirm?: import('@recued/contracts').OwnerCheckAiConfirm;
  /** D-410 ruling 16, part 3 — each of the owner's own checks' test: whether one stands is whether the check vouches.
   *  Absent: no check is tested, so what they let through runs on the owner's word. */
  ownerCheckTests?: Pick<import('./storage/owner-check-test-store.js').OwnerCheckTestStore, 'get'>;
  /** D-410 slice 9, piece 3 — the ledger of actions that ran on the owner's word, kept from each call's audit. D-410 slice
   *  10 — and each AI automation's, for its digest (`gateCallLedgers`): each is told the call's whole row. */
  ownerWordLedger?: { observe(event: import('@recued/contracts').GatewayCallAudit): void };
  /** D-410 ruling 22, step 3a — who let each held action of a chain through, kept as it is decided: the gate's calls
   *  (`observe`) and the owner's and colleagues' answers (`record`); read by `execution.decisions.get`. */
  runDecisions?: Pick<import('./storage/run-decision-store.js').RunDecisionStore,
    'observe' | 'record' | 'forChain' | 'recordExit'>;
  /** D-410 ruling 23, step 23b — the workflows runs are knots of: a run started on an event joins one as its id is made
   *  (`workflow-knots.ts`, from the trigger and Records watcher wiring), and its outcome names it. Absent: each run's
   *  outcome names a workflow of its own. */
  workflows?: import('./storage/workflow-store.js').WorkflowStore;
  /** The owner's project an id names: its own id, or the long one an AI has from `work.search` (`createProjectOf`). Absent: a
   *  setting that holds a project is used as it was given. */
  projectOf?: (id: string) => Pick<import('@recued/contracts').Project, 'id' | 'title' | 'source_id'> | undefined;
  /** D-410 ruling 23, step 23c — each workflow's state: a run's end ends its knot and checks its workflow (moving,
   *  waiting, ended or stalled). Absent: no state is kept. */
  workflowStates?: import('./workflow-states.js').WorkflowStates;
  /** D-410 ruling 16, part 5c — the asks a check whose evidence is a colleague's yes makes, and their answers. The gate
   *  reads them (`ownerCheckPersons`); a run it holds for one records its ask here and waits `awaiting_peer`. Absent:
   *  such a check refuses, since nobody can be asked. */
  ownerCheckPersonAsks?: Pick<import('./storage/owner-check-person-store.js').OwnerCheckPersonAskStore,
    'answerFor' | 'hold' | 'cancelForCheckpoint'>
    // D-410 ruling 23, step 23f — a hold a newer version replaced closes naming it (§20.4).
    & Partial<Pick<import('./storage/owner-check-person-store.js').OwnerCheckPersonAskStore, 'replaceForCheckpoint'>>;
  /** D-410 ruling 16, part 5c-2 — email a colleague's ask, once the hold it is for is durable
   *  (`owner-check-person-mail.ts`). Absent: it is not emailed from here (the sweep still tries). */
  deliverOwnerCheckPersonAsk?: (ask_id: string) => Promise<{ readonly sent: number; readonly failed?: string }>;
  /** D-410 ruling 22, slice 1c — the owner's reminder of one (`owner-check-person-mail.ts`, `remind`), beside the email
   *  that sends it, for Approvals' Remind. Absent: a reminder is refused, as no mailbox could send it. */
  remindOwnerCheckPersonAsk?: (ask_id: string) => Promise<import('@recued/contracts').OwnerCheckPersonRemindOutcome>;
  /** D-410 ruling 23, step 23f — tell each colleague a replaced hold's ask was emailed to that it was replaced, in its
   *  thread; with `reply`, the colleague whose reply came after it, once (`owner-check-person-mail.ts`, `replaced`).
   *  Absent: nobody is told. */
  tellOwnerCheckPersonReplaced?: (ask_id: string, reply?: { readonly to: string; readonly in_reply_to?: string })
    => Promise<{ readonly sent: number; readonly failed?: string }>;
  /** D-410 ruling 22 — the chat's sink for a held call that settles after its turn (D-137), late-bound, as chat composes
   *  after these deps: a call of the owner's own conversation that a colleague's answer continued is told to it here. */
  getRunSettledSink?: () => ((settled: import('./preflight-resumer.js').PreflightRunSettled) => void) | undefined;
  /** D-348 — the clock chains are learned on (the resumer's `recordChainOutcome`) and spent on (the
   *  gates' rule), so a rule is judged in the time its evidence was. Absent ⇒ `Date.now`; a test
   *  sets it. */
  now?: () => number;
  /** D-335 slice F — passes for Browser Toolkit writes (who × recipe × site): the commit
   *  gateway lets a live one stand in for a browser write's ask, a held browser write offers
   *  one on its site, and the resumer mints the answer's and keeps every answer. Absent ⇒
   *  every browser write asks, offering allow once and deny. */
  browserPasses?: import('./storage/browser-pass-store.js').BrowserPassStore;
  /** D-423 P3b — where what a browser write types came from, an email of the last hour or a page the same reader has read
   *  (`createTypedOrigin`): its question says so, and a pass on its site covers no sign-in code that has just come. */
  typedOrigin?: FindTypedOrigin;
  /** D-423 P3c — the sign-in codes that come by email (`createEmailedCodes`): the question for a held sequence with a step
   *  that needs one shows it, and its yes types it. The same one the steps' own question goes by (`browser-secrets.ts`). */
  emailedCodes?: EmailedCodes;
  /** D-402 slice F3d — an AI app's name, as the owner gave it its key, by the contract its runs carry:
   *  the question before a run says who asks. Absent, or none known: "Your AI app". */
  aiAppNameOf?: (contract_id: string) => string | undefined;
  /** D-402 slice F4 — an AI app's contract, by the name the owner gave its key (any case): what the
   *  owner's chat names when it stops allowing that app. */
  aiAppContractOf?: (name: string) => string | undefined;
  /** D-402 slice F4 (§7.9) — "Stop allowing" over the stores each permission lives in
   *  (`stop-allowing.ts`), composed once beside the contract-definition store. The owner's chat tool
   *  and an AI app's own op (`recued_stopAllowing`) call it. Absent ⇒ both report it unavailable. */
  stopAllowing?: (input: { readonly caller: import('@recued/contracts').PreapprovalCaller; readonly recipe_id: string;
    readonly by: import('./stop-allowing.js').StopAllowingBy }) => import('@recued/contracts').StopAllowingResult;
  /** D-341 slice B1 — triggers' standing pre-approvals (trigger × recipe version × writes): the
   *  commit gateway lets one stand in for the ask of a write a schedule, an event trigger or a
   *  webhook started, spending a use. Absent ⇒ those writes ask. */
  triggerPreapprovals?: import('./storage/trigger-preapproval-store.js').TriggerPreapprovalStore;
  /** D-339 slice 12a — the owner's chats' switch for a Body's numbers: on Allow, the catalog gate lets
   *  their chats' read of a Body's numbers (held at `always`) through without asking. Absent ⇒ it asks. */
  bodyNumbers?: Pick<import('./body-numbers-setting.js').BodyNumbersSetting, 'forChats'>;
  /** D-341 slice B2 — grants what a held write's "Always allow for this …" offered, when the owner
   *  answers it (`preflight-resumer.ts`). Late-bound in `compose-listeners.ts`, where the stores a
   *  trigger is checked against exist. Absent ⇒ that answer is a plain approve. */
  triggerPreapprovalGranter?: Pick<import('./trigger-preapproval-rpc.js').TriggerPreapprovalGranter, 'grantOffer'>;
  /** How long a hold waits for the Bridge to describe a browser write's element before its ask goes
   *  out saying it could not (`HELD_BROWSER_DESCRIBE_TIMEOUT_MS` when absent). A harness that runs real
   *  Chrome beside a whole suite gives it longer: the bound is the owner's wait, not the check's. */
  heldBrowserDescribeTimeoutMs?: number;
  /** D-335 slice W2 — where a run's browser steps are filed under the owner's chat turn that ran
   *  it; the process's own by default (the DOM adapter records into the same one). */
  browserFlows?: import('./bridges/browser-flow-record.js').BrowserFlowRecorder;
  /** D-402 slice A2 — the jobs AI apps started, which their runs are bound to; the process's own by
   *  default (the MCP server's `recued_startJob` starts them in the same one). */
  browserJobs?: import('./bridges/browser-job-registry.js').BrowserJobRegistry;
  /** D-221 — namespaced Records storage and execution authority. Optional for
   * old/dbless harnesses; a Records catalog call fails closed when absent. */
  recordsStore?: RecordsStore;
  executorConfig: ServerExecutorConfig;
  /** D-181 Slice 2 — the server's singleton two-lane long-op governor. When
   *  provided, the engine acquires a `local-heavy` / `external-io` slot before
   *  each heavy ingredient call (fast-path / ai calls bypass). Omitted ⇒ the
   *  engine's no-op governor ⇒ unbounded heavy concurrency (pre-D-181 behaviour). */
  laneGovernor?: LaneGovernor;
  /** D-181 §10 — the duration-threshold classifier. Threaded onto the engine ctx
   *  so `resolveCallClass` demotes a proven-fast (< 5s) op off the lane and
   *  `invokeGoverned` records each successful call's duration. Omitted ⇒ no
   *  demotion (kind-only classification — pre-§10 behaviour). */
  opDurationClassifier?: OpDurationClassifier;
  /** D-181 slice 4 — the server's in-flight execution registry. When provided
   *  (alongside an `execution_source`), the handler registers the run on start
   *  so it appears on the live active-list (`execution.active`), passes a
   *  per-run abort signal into the engine so the owner can kill it, and reads
   *  the registry's termination marker to stamp the audit anchor `killed` /
   *  flag a `cancelled_before_dispatch`. Omitted ⇒ no live-control surface. */
  inFlightRegistry?: InFlightRegistry;
  /** True once the server has begun stopping (the drain onwards). A NEW run is
   *  refused then: the restart stops whatever is still running after a short
   *  grace, so a run admitted now would only be killed with it, and every one
   *  started was another thing a drain step waited on (2026-10-26). Late-bound by
   *  `composeListeners`, where the lifecycle exists. Absent ⇒ never draining. */
  isDraining?: () => boolean;
  /** D-188 — the master "Pause server" flag. While it is on, no new run starts, whatever
   *  starts it: the pause is the emergency stop (the owner's rulings of 2026-11-08). A run by
   *  hand reads the owner's words; any other caller "not run", as for a drain.
   *  Late-bound by `composeListeners`. Absent ⇒ never paused. */
  isServerPaused?: () => boolean;
  /** D-410 slice 1a — Pause AI (D-132), in words, while it holds every action of an AI automation at the gate
   *  (§5, §15.3); undefined while it does not. Read only for a call inside an AI automation. The server pause stays a
   *  refusal of its own (`isServerPaused`). Absent ⇒ never paused. D-410 slice 4a — given the automation (its dish),
   *  its own pause too (`ai_automation.paused`, §15.3), read live: a turn that started before it, or a conversation
   *  carried on after an ask, stops at its next action. */
  aiAutomationPaused?: (automation_id?: string) => string | undefined;
  /** D-410 slice 10, part 4 — whether an AI automation's Auto is on now, read live from its dish like its pause (§1.1):
   *  once the owner turns it off, a turn that started with it on asks at its next action, as in rehearsal. A dish gone,
   *  or switched back to today's rules, is off. Absent ⇒ as the run's source says. */
  aiAutomationAutoOn?: (automation_id?: string) => boolean | undefined;
  /** D-410 slice 4a — the case a call inside an AI automation works, handed over to the owner, in words (ruling 15);
   *  undefined while it is not. Read at each gate where the pause is: a look or a draft still runs, anything more is
   *  refused. Absent ⇒ never held. */
  aiAutomationCaseHeld?: (case_id: string) => string | undefined;
  /** A public reply waiting at the pack must still belong to the case's channel. */
  mayResumeCommentReply?: (source: import('@recued/contracts').ExecutionSource, connection: string, args: Record<string, unknown>) => Promise<boolean>;
  /** D-410 slice 6 — an AI automation case's sender, bare, from where the automation's store keeps it sealed: what the
   *  catalog gate points a lookup of the sender's own records at (§6). Absent: no lookup is read. */
  aiAutomationBookingAllowed?: (source: import('@recued/contracts').ExecutionSource, at: number) => boolean;
  aiAutomationCaseSender?: (case_id: string) => Promise<string | undefined>;
  /** D-410 slice 11 — the case whose record started a run that is no case's turn, and its sender while it passed the
   *  sender check: the run's calls for a person are held to that sender (ruling 17; §3.4, 11). Absent: none is. */
  aiAutomationRunCase?: (run_id: string) => Promise<{ readonly case_id: string; readonly sender?: string } | undefined>;
  /** D-410 slice 11 — a call held to a case's sender, refused because its record is not the sender's: the case moves on
   *  the no (ruling 12). Absent: the refusal alone. */
  aiAutomationCaseRefused?: (case_id: string, refusal: import('@recued/contracts').OpTermRefusal) => void;
  /** Guided Yours sources pin the reviewed recipe, settings and API account on
   * manual and scheduled runs alike. Unmanaged dishes pass through unchanged. */
  prepareAssetWriterRun?: (request: ExecuteRequest) => ExecuteRequest;
  /** D-181 slice 4 — the cli-invocation executor to run `kind: service`
   *  catalog subprocess ops with. When provided (the boot path passes one wired
   *  to the in-flight registry, so a running subprocess registers its SIGKILL
   *  handle), it replaces the module-default executor. Omitted (tests) ⇒ the
   *  registry-unaware module singleton — no external kill handle. */
  cliInvocationExecutor?: CliInvocationExecutor;
  /** D-321 — the programs this run started under Warn at a version their pack
   *  was not tested with, as the executor reported them; taken (and forgotten)
   *  when the run's record is written, so its Logs detail can say so. Omitted ⇒
   *  the record carries none. */
  takeUntestedTools?: (runId: string) => RunUntestedTool[];
  /** SMB-finance slice 3 — server-side CAS-ingest sink for a `response_capture`
   *  REST download (storage-gdrive `file.download`). Threaded onto the engine
   *  ctx so the catalog gateway can land the captured body and return a
   *  `file_ref`. Omitted ⇒ a `response_capture` op fails closed
   *  (`no_file_ingestor`). */
  ingestFileDownload?: ExecutionContext['ingestFileDownload'];
  /** D-217 slice 2b-ii — chunked-upload staging (stage once / dispose once).
   *  Threaded onto the engine ctx so the catalog gateway's chunk walk can put
   *  a staging TOKEN on each APPEND's wire input instead of the bytes. Omitted
   *  ⇒ a chunked upload fails closed before the first request. */
  describeUploadSource?: ExecutionContext['describeUploadSource'];
  /** D-201 Slice 6B3 — server-only operation-bound callback resolver. The
   *  catalog gateway invokes it only for an operation carrying the trusted
   *  logical-binding declaration; absent means those operations fail closed. */
  operationBoundWebhook?: ExecutionContext['operationBoundWebhook'];
  /** Base vault (from env vars + vault file). Per-request vault
   *  overrides are merged on top. */
  baseVault: Record<string, unknown>;
  /** Server's own instance_id for audit attribution. */
  instanceId?: string;
  /** Server's display name — surfaces as `context.server.name` so
   *  recipes can render it. Optional; falls back to `'recued'`. */
  serverName?: string;
  /** The owner's IANA zone — surfaces as `context.server.time_zone`, read
   *  per run (the owner may change it), and is the clock of every date step
   *  that names none. Absent: those use the server process's clock. */
  ownerTimeZone?: () => string;
  /** Audit log store. When provided, every execution appends a
   *  redacted audit entry (same format as the extension). */
  auditLog?: AuditLogStore;
  /** Durable `data.shared.*` store (D-103 Phase A). When provided,
   *  recipes referencing `{{data.shared.X}}` pre-fetch through here
   *  via the engine's shared-prefetch resolver. */
  sharedStore?: SharedStore;
  /** D-231 — backs `{{data.memory.<memory_id>}}`: the OWNER'S CURATED
   *  KNOWLEDGE (`user_memory`), not the audit log. Absent ⇒ the namespace
   *  falls through to undefined, the same posture as an unwired
   *  `sharedStore`. */
  userMemoryStore?: UserMemoryStore;
  /** D-198 §10 — the memory redaction overlay. A forgotten entry (the owner's
   *  redaction or an agent's `memory.forget`) resolves ABSENT through
   *  `data.memory.<id>`, as it is absent from recall. Absent ⇒ nothing to honour
   *  (db-less paths). */
  memoryRedactionStore?: Collection<MemoryRedactionRecord>;
  /** D-179 P1 — standing-dish store. When provided, a request carrying
   *  `dish_id` resolves the dish and merges its `config_overlay` OVER
   *  install config before dispatch (dish → install → defaults).
   *  Absent ⇒ `dish_id` requests fail closed (`not_configured`). */
  dishStore?: DishStore;
  /** D-179 P3 — dish-group overlay inheritance. When the bound dish
   *  carries `group_id`, the group's shared `config_overlay` merges
   *  UNDER the dish's own (dish → group → install → defaults). A
   *  dangling `group_id` (manual DB edit — delete detaches) degrades
   *  to no group layer. */
  dishGroupStore?: Pick<import('./dish-group-store.js').DishGroupStore, 'get'>;
  /** D-179 P1 — per-dish `context.recipe.*` continuity snapshots.
   *  Read before dispatch / written at run end for STANDING dishes
   *  only; ephemeral (manual, no `dish_id`) runs carry no continuity. */
  dishContextStore?: DishContextStore;
  /** D-172 P2 follow-up — annotation/link read store for recipe-mode
   *  inline refs such as `{{data.contact.<email>.links.attachment}}`.
   *  Optional so dbless, scheduler-only, and test compositions keep the
   *  prefetcher's existing no-op behavior when no resolver host exists. */
  annotationStore?: AnnotationStore;
  /** D-177 N.11 rule 1 — contact store for the open-projection walk's
   *  per-row stored-cleanliness gate (`createStoredRowOriginResolver`).
   *  Optional: absent ⇒ contact-record roots stay `'stored'` (tainted →
   *  pinned), the pre-follow-on behavior. */
  contactStore?: ContactStore;
  /** D-336 (spec §50) — the CRM records a held call changes, named on its approval by the
   *  copy Recued keeps of them (`heldRecordValueLabels`). Absent ⇒ they show by their ids. */
  crmRecordMirror?: Pick<CrmRecordMirrorStore, 'listForConnection'>;
  /** D-336 (spec §52) — what a single held call changes, as its approval card shows it (its
   *  operation's declared fields, named, secrets hidden), recorded with the hold so the ask
   *  every channel receives says it. Absent ⇒ the ask names the action only, as before. */
  heldCallDetails?: (
    checkpoint: Checkpoint,
    zone: string | undefined,
    source?: import('@recued/contracts').ExecutionSource,
  ) => ReadonlyArray<{ readonly label: string; readonly value: string }> | null;
  /** 2026-12-25 — the commitment, booking or event a call would update, as it is now and as its automation last wrote it: a write
   *  over a value changed since asks every time (`changed-since-written.ts`). Absent ⇒ it asks as any write does. */
  recordNow?: ReadRecordNow;
  /** D-336 (spec §52) — the event a held `calendar-update` or `calendar-delete` step changes,
   *  as its approval names it: its title and when, and on a Google event with guests, that
   *  Google emails them (`calendarEventApprovalLabel`). Absent ⇒ its id reads as passed. */
  calendarEventLabel?: (slug: string, source_id: string, zone: string | undefined, patch: unknown) => string | undefined;
  /** D-120 Phase 3 — raw SQLite handle for `recipe_insights` lookup
   *  + `links` writes. When omitted, link emission is skipped (test
   *  / no-DB modes). When present, the handler resolves the
   *  recipe's surrogate insight id pre-execution, buffers
   *  `EmittedLink`s through the engine's `linkSink`, and bulk-
   *  inserts them post-audit-append against the same `run_id`. */
  db?: import('better-sqlite3').Database;
  localMutations?: import('./ordinary-local-mutations.js').OrdinaryLocalMutations;
  /** D-121 Phase 6 — realtime broadcast bus. When provided the
   *  handler stamps execution lifecycle (`start` / `complete` /
   *  `error`) + memory (`audit` / `insight` / `link`) events for
   *  subscribed clients. Bus emits are best-effort and never abort
   *  the run; absent → no realtime events emit (engine + audit log
   *  still work). */
  eventBus?: EventBus;
  /** D-179 P4 — warehouse event bus, emit side only. When provided
   *  the handler emits `run.<recipe_id>.<dish_id>.<completed|failed>`
   *  run-outcome events at terminal outcome (see
   *  `run-outcome-events.ts` for the suppression list: backfill
   *  runs, trigger skips, durable pauses). Absent → no outcome
   *  events; run behavior unchanged. */
  warehouseBus?: Pick<import('@recued/warehouse-events').WarehouseEventBus, 'emit'>;
  /** D-125 P6.2 — warehouse-resident enrichment store. When provided
   *  the engine wires `readEnrichmentRow` into every transform
   *  context so `enrichment-or-fetch` can short-circuit through the
   *  cache before falling through to a fetch. Absent → the transform
   *  returns `source: 'no_runtime'` and recipes flow to fallback. */
  enrichmentStore?: EnrichmentStore;
  /** D-165 P0 — per-connection operation-profile store (LOCAL-ONLY).
   *  When provided, catalog-form ingredient calls resolve their grants +
   *  risk/approval overrides through here at dispatch
   *  (`connectionProfileResolver`). Absent → catalog-form calls fail
   *  closed (`no_connection_profile` deny; operations default OFF). The
   *  P1 OAuth pilot seeds it; the full `contract.*` substrate is P2+. */
  connectionOperationProfiles?: ConnectionOperationProfileStore;
  /** D-182 §7.2 — the engine's `cliReachabilityResolver` (pre-built in the boot
   *  composer from the local `contract.*` store). The AUTHORITATIVE `cli`
   *  authorization source (increment 3): a `cli` catalog op authorizes against
   *  this per-(principal × cli-ingredient × risk_tier) allowlist, NOT a
   *  connection profile, so a connection-less by-value cli pack never reaches
   *  `no_connection_profile`. Absent (dbless / unit) ⇒ every cli op fails closed
   *  `cli_reachability_disabled` (reachability defaults OFF — Invariant 3).
   *  Forwarded straight onto the engine ctx. */
  cliReachabilityResolver?: ExecutionContext['cliReachabilityResolver'];
  /** D-182 §8 door-cli authorization path — the cli ingredient slugs a given
   *  reachability PRINCIPAL (a door's `contract_id`, or the owner) has an
   *  `allowed: true` §7.2 grant for, at ANY risk tier. Consumed ONLY by the MCP
   *  snapshot builder (`buildMcpContractSnapshot`); the engine never reads it.
   *
   *  Why it exists: a `cli` ingredient is §8-fenced from raw door exposure, so it
   *  is ungrantable as a `recued_ingredient_<slug>` MCP tool and never enters a
   *  door's per-token grants → never enters `allowed_tools`. A recipe a door
   *  TRIGGERS may still run the binary internally, but the policy gate denies it
   *  `tool_not_in_contract` before the catalog-gateway's per-risk-tier
   *  reachability resolver ever runs. The snapshot unions the principal's granted
   *  cli slugs into `allowed_tools` so a granted door clears the policy gate; the
   *  resolver then enforces the EXACT op risk tier (stricter — a coarse slug-level
   *  admit here can only get the step to the gateway, never past it). The raw
   *  direct call stays refused by the unconditional dispatch backstop. Built in
   *  the boot composer from the SAME `contract.*` store the resolver + grid rpc
   *  use, so the three views can never diverge. Absent (dbless / unit) ⇒ no union
   *  (the unbound owner already admits every slug). */
  cliReachableSlugsForPrincipal?: (principal: string) => ReadonlyArray<string>;
  /** D-165 P3.path-picker (Slice 3b) — the connection-RECORD store, read at
   *  dispatch for a catalog operation's `subresource_path` (the permission
   *  boundary the gateway's `path_scope` enforcement checks the call's target
   *  against, via the engine's `connectionSubresourcePathResolver`). Distinct
   *  from `connectionOperationProfiles`, which carries grant state —
   *  `subresource_path` is a connection-record attribute, so it is resolved off
   *  this store at call time (always fresh). Absent (dbless / unit) ⇒ no
   *  resolver wired ⇒ `checkPathScope` treats every connection as whole-account
   *  (`/`), i.e. path scope is inert until the store is present. */
  connectionStore?: ConnectionStoreSqlite;
  /** D-166 Slice 4d.4 — `contract.*` scan callback (a thin adapter over the
   *  local-only `ContractStore.scan`, built by the composer via
   *  `createContractScanFn`). Threaded onto the engine ctx as `contractScan`,
   *  where the catalog gateway uses it + the run's `actor` to TIGHTEN a catalog
   *  operation's resolution with the user's `contract.override` rows (restrict
   *  only — deny / escalate approval). Absent ⇒ no override layer; the
   *  connection-keyed profile floor stands unchanged (dbless / unit paths). */
  contractScan?: ScanFn;
  /** D-320 — a pack's manifest, read for the slot a catalog signs in to when its
   *  bindings recorded none (a pack installed before slice 2b;
   *  `pack-connection-slots.ts`). Absent ⇒ the shipped packs' manifests. */
  packManifestOf?: PackManifestOf;
  /** D-346 A — whether a cli catalog's program is on this server, read as its
   *  launch reads it and never run (`cli-program-presence.ts`). A run with a step
   *  that always runs and launches a program that is gone is refused before any
   *  step runs (`program_not_installed`). Absent ⇒ no check up front, and each
   *  step reports its own program, as before (db-less and unit paths). */
  programPresence?: ProgramPresence;
  /** D-321 — where the owner set a cli catalog's program (the raw row value), as
   *  its launch reads it. An approval in advance is for that file. Absent ⇒ every
   *  program is the one on the PATH. */
  readOwnerToolPath?: (ingredientId: string) => unknown;
  /** D-166 contract_definition — the contract-overlay use-resolution resolver
   *  (`createContractOverlayResolver`, built from the same local-only contract
   *  store as `contractScan`). The static `gateRecipeAgainstPolicy` pre-run walk +
   *  the per-call preflight probe gate the `(channel × actor × contract)`
   *  `.<contract_id>` overlay on `isContractActive(now)` + `contractScopeMatches`,
   *  and the gateway's actual-proceed point `recordUse`s an active in-scope contract
   *  once per boundary-crossing dispatch (the `recordDispatchUse` seam). Absent ⇒ no
   *  overlay layer (baseline+snapshot decision stands — additive, exactly as before
   *  a contract is minted). */
  contractOverlay?: ContractOverlayResolver;
  /** D-196 seller-customer admission store. Fresh MCP dispatch composes this at
   *  the HTTP transport; execute deps also carry it so approval-resumed raw MCP
   *  ops re-check customer expiry/grace/status before dispatching a held write. */
  sellerCustomerAdmissionStore?: SellerCustomerAccessAdmissionStore;
  /** D-196 direct-MCP request-local usage session. Only the authenticated MCP
   * transport injects it. The commit Gateway claims the idempotent base unit
   * and customer-controlled D-162 extras at the post-approval proceed point;
   * other execution surfaces omit it and cannot inherit direct-MCP accounting. */
  customerUsage?: CustomerSurfaceUsageSession;
  /** D-196 R2 — approval-time snapshots are evidence, never act-time
   * authority. The preflight resumer invokes this immediately before an
   * approved recipe/raw-op can dispatch, replacing the persisted snapshot with
   * one derived from the current bearer, Seller lifecycle/tier, contract,
   * grants, route, and read fence. Production composition wires it whenever a
   * bearer store exists; a bearer-backed resume with no resolver fails closed. */
  approvalResumeAuthority?: ApprovalResumeAuthorityResolver;
  /** D-329 — the Tier-1 tool registry a held tool call (`Checkpoint.raw_op.tier1_tool`)
   *  resumes through. A getter: chat builds the registry after these deps. Absent ⇒ such a
   *  resume fails closed, never runs. */
  tier1Registry?: () => import('@recued/contracts').InternalToolRegistry | undefined;
  /** A held Tier-1 call, approved: runs `dispatch` as a write approved on its card runs, with
   *  its reviewed change and a receipt under its proposal, so the owner can undo it
   *  (`createRunApprovedTier1Write`). `validate` rechecks, inside the write's own transaction,
   *  that the call is still allowed. Absent, or a call that changes nothing Recued can undo:
   *  `dispatch` alone. A getter's work: chat builds the proposals after these deps. */
  runApprovedTier1Write?: (call: {
    readonly run_id: string;
    readonly tool: string;
    readonly args: Record<string, unknown>;
    readonly source: import('@recued/contracts').ExecutionSource;
    readonly validate: () => void;
    /** D-410 slice 10 — it goes because nobody stopped it in its time (Notify first), not on an approval. */
    readonly unstopped?: true;
  }, dispatch: () => Promise<import('@recued/contracts').ChatDispatchResult>) => Promise<import('@recued/contracts').ChatDispatchResult>;
  /** D-320 audit — the door a webhook run waiting for approval resumes under when a
   *  re-derive replaced the one it started under (`webhook-resume-door.ts`). Absent ⇒
   *  it resumes under its own, and is refused if that door was revoked. */
  webhookResumeDoor?: WebhookResumeDoorResolver;
  /** D-187 AMENDMENT 3b — the op-admission gate over the unified grant store. The
   *  per-call admit path queries it AFTER the policy decision: a dispatched op the
   *  governing contract holds an explicit `op` REVOKE for is denied (`op_not_granted`),
   *  even when the policy cell + snapshot would admit. This is how the OWNER's own AI
   *  (`(chat | messenger, user_self)` → the owner contract) is gated and how a standing
   *  contract's `scope.operation_ids` folds into `op` grant entries. Absent ⇒ no op gate
   *  (additive — the baseline+snapshot+overlay decision stands). */
  opAdmissionGate?: OpAdmissionGate;
  localAutomation?: import('./scheduled-local-authority.js').ScheduledLocalAuthority;
  /** D-177 P2 — the session-grant resolver (`createSessionGrantResolver`,
   *  built from the same local-only contract store). The commit Gateway's
   *  ask-branch matches a paused-worthy dispatch against live
   *  `grant_kind: 'session'` rows for the run's `channel_session_id` (N.4 —
   *  consume, don't merge: the policy verdict is untouched, deny is never
   *  grant-overridden) and consumes one use at the actual-proceed point. The
   *  handler completes the Gateway's per-call envelope with the run's recipe
   *  identity (`recipe_id` + `hashRecipe`). Absent ⇒ no lookup; every `ask`
   *  holds exactly as pre-D-177 (additive — inert until a grant exists). */
  sessionGrantResolver?: SessionGrantResolver;
  /** D-202 task 4a — the QUALITY-delegation resolver (`createQualityGateResolver`,
   *  over the same local-only contract store + the persisted Switch A/B state).
   *  The commit Gateway's ask-branch, AFTER the authorization session-grant lookup
   *  misses, matches the paused-worthy dispatch against live
   *  `grant_kind: 'quality_delegation'` rows for the run's `(recipe, op)` and, when
   *  one matches (un-paused + whole-document), composes the three-conjunct gate to
   *  skip the per-artifact review — captured authorization stays checked every send
   *  (§12.1). The handler completes the Gateway's per-call envelope with the run's
   *  recipe identity (`recipe_id` + `hashRecipe`, reusing the session-grant memo).
   *  Absent ⇒ no quality check; every `ask` holds exactly as pre-D-202 (additive —
   *  inert until the owner mints a quality delegation). */
  qualityGateResolver?: QualityGateResolver;
  /** D-177 N.11 rule 5 (slice D) — the per-channel-session forwarded-sender
   *  candidate lookup (the 5.d hot-path index, built by the chat
   *  orchestrator as user turns are contributed — `chat-forwarded-sender-
   *  index.ts`). The handler's grant hooks pair it with the gateway-extracted
   *  `destination_emails` on both the match context AND the proceed-point
   *  consume call, so the `'scoped'` arm's containment is evaluated — and
   *  store-re-verified (5.a) — against the live index. Keyed by the FULL
   *  `channel_session_id` (`chat:<session_id>`); non-chat sessions resolve
   *  empty (v1 channel scope, 5.f). Absent ⇒ no candidates ⇒ a scoped grant
   *  never matches (fail closed — exactly the pre-slice-D posture). */
  scopedSenderCandidates?: (
    channel_session_id: string,
  ) => ReadonlyArray<ScopedSenderCandidate>;
  /** D-177 P5a (N.10) — the batch-approval coordinator. A freshly-
   *  checkpointed commit-gateway hold registers here: same-origin-unit
   *  holds JOIN one re-rendered batch ask instead of minting a second;
   *  the first hold creates the row + the v1 ask (P3-compatible). The
   *  coordinator owns the ask raise for registered holds (the returned
   *  ask_id pairs the anchor). Absent ⇒ every hold raises today's
   *  per-hold ask (additive — dbless / harness modes unchanged). */
  batchApprovals?: BatchApprovalCoordinator;
  /** D-145 engine-wiring slice 3b.1 — the D-153 commit store. Threaded
   *  INERT: the Gateway dispatch-outbox (slice 3b.3) is the sole writer,
   *  so this handler neither reads nor writes through the handle today.
   *  Plumbed now so 3b.3 is a wiring-only change. Absent ⇒ no commit log
   *  (no-db / harness modes), exactly as today. */
  commitStore?: CommitStore;
  mailFollowUpSend?: import('./mail-follow-up-send-service.js').MailFollowUpSendService;
  /** D-157 P1 slice 3 — the preflight checkpoint store. The handler
   *  writes a `Checkpoint` here when the engine returns
   *  `result.awaiting_approval` — the host mints `checkpoint_id` (this
   *  layer owns id-minting + the `run_id`), builds the row from the
   *  engine's `step_state` snapshot, and persists. Absent ⇒ a paused
   *  run is reported in the response but is not durably resumable; the
   *  gateway preflight flow (slice 4) treats a missing checkpoint as
   *  abort-on-approval. */
  checkpointStore?: CheckpointStore;
  /** D-234 § 234.4 return leg — the asker's open-conversation record. Written
   *  as a peer ask goes out, read (and closed) when its answer comes back.
   *
   *  ⛔ IT IS THE ONLY THING THAT MAKES AN INBOUND ANSWER CHECKABLE. Without a
   *  row, `receiveAnswer` cannot tell a solicited reply from a peer pushing an
   *  outcome at a run we never held — and it carries the OFFERED option set
   *  `parsePeerAnswer` refuses against. Absent (dbless) ⇒ questions still go out
   *  and their answers are refused as unsolicited: the hold stays, which is the
   *  same place an undelivered ask already leaves it. */
  peerAskOutbox?: import('./storage/peer-ask-outbox-store.js').PeerAskOutboxStore;
  /** D-157 P1 slice 4 — the D-158 notification block, threaded as the
   *  narrow `PreflightNotifier` seam. When wired AND the engine paused
   *  on a preflight gate, the handler calls `raisePreflightAsk(...)`
   *  with kind `gateway.preflight`, persists the returned `ask_id` on
   *  the audit anchor alongside `checkpoint_id`, and the matching
   *  `on_answer` handler (registered at boot via
   *  `registerPreflightHandler`) re-instantiates or denies the run.
   *
   *  Absent ⇒ the audit row still carries `commit_status:
   *  'awaiting_approval'` + the `checkpoint_id`, but no
   *  `notification.ask` is raised — the paused run sits durable on
   *  disk + the user has no surface to act on it. This is the
   *  graceful-degradation posture matching D-157 P0's in-doubt leaf
   *  (which also defers the server-side notification-block
   *  construction to a downstream slice). */
  preflightNotifier?: PreflightNotifier;
  /** The channels an approval ask went to (its `fanout_channels`), read once a
   *  hold has raised its ask. The response names them (`approval_channels`), so
   *  an agent can tell the owner where else to answer: a reply to the approval
   *  email, as well as the bell in the app. Absent, or a read that fails ⇒ the
   *  response names none, as before. */
  approvalAskChannels?: (ask_id: string) => Promise<readonly string[] | undefined>;
  /** D-336 slice O's open item — told once a Tier-1 call is held (`holdTier1Call`), chat's or an
   *  AI app's: a later save of a fact marks the earlier saves of it still waiting ("Asked
   *  again"). Late-bound from the chat bundle. Absent ⇒ nothing is told. */
  onTier1Held?: (call: { tool: string; args: Record<string, unknown>; run_id: string }) => Promise<void>;
  /** The channels an approval ask would go to now: each whose approval is on in Settings →
   *  Notifications, as the block's fan-out reads it. Not read here: the chat reads it through
   *  these deps, so a Telegram or email conversation's system prompt names its own channel as
   *  where approvals are answered only while they go there (D-329). */
  approvalChannelsNow?: () => Promise<readonly string[]>;
  /** Reception's live address/key/offer validator, wired after composition.
   * Protected reminder mail refuses dispatch while this seam is unavailable. */
  getQuoteSignoffReminderService?: () => import('./quote-signoff-reminder-service.js').QuoteSignoffReminderService;
  getPurchaseRequests?: () => import('./purchase-requests.js').PurchaseRequests;
  /** 2026-12-24 — reminders about missing documents, each with an upload link of its own (`document-reminders.ts`). Set
   *  once Reception is composed; until then the step refuses. */
  getDocumentReminders?: () => import('./document-reminders.js').DocumentReminders;
  getIntakeReplyDeadlines?: () => import('./intake-reply-deadlines.js').IntakeReplyDeadlines;
  getCustomerJobPaymentStatementService?: () => import('./customer-job-payment-statement-service.js').CustomerJobPaymentStatementService;
  getCustomerAccountStatementService?: () => import('./customer-account-statement-service.js').CustomerAccountStatementService;
    getCustomerAccountPaymentService?: () => import('./customer-account-payment-service.js').CustomerAccountPaymentService;
    getCustomerAccountPaymentCorrectionService?: () => import('./customer-account-payment-correction-service.js').CustomerAccountPaymentCorrectionService;
  getCustomerRefundService?: () => import('./customer-refund-service.js').CustomerRefundService;
  getCustomerInvoiceCreditService?: () => import('./customer-invoice-credit-service.js').CustomerInvoiceCreditService;
  getCustomerPaymentCorrectionService?: () => import('./customer-payment-correction-service.js').CustomerPaymentCorrectionService;
  getCustomerPaymentReceiptService?: () => import('./customer-payment-receipt-service.js').CustomerPaymentReceiptService;
  getQuotePaymentReminderService?: () => import('./quote-payment-reminder-service.js').QuotePaymentReminderService;
  getCustomerAccountPaymentReminderService?: () => import('./customer-account-payment-reminder-service.js').CustomerAccountPaymentReminderService;
  getQuoteCompletionReminderService?: () => import('./quote-completion-reminder-service.js').QuoteCompletionReminderService;
  getBookingWaitlist?: () => import('./reception-booking-waitlist.js').ReceptionBookingWaitlist;
  /** D-157 A.1 step 1, runtime half — the same block, threaded as the
   *  in-doubt notifier and handed to the commit Gateway.
   *
   *  Until this was wired, `raiseInDoubtForSweptCommits` at boot was the only
   *  producer of in-doubt asks, and it reads `sweepPendingToInDoubt()` — which
   *  returns NON-TERMINAL rows only. A dispatch that settled terminal
   *  `in_doubt` at runtime was never asked about, while the torn-saga ask told
   *  the owner they would be. Absent ⇒ that older behaviour: the commit is
   *  durably `in_doubt` and visible in the log, with no ask. */
  inDoubtNotifier?: import('@recued/gateway').InDoubtNotifier;
  /** D-234 § 234.1 — where an answered admission ask is recorded and claimed.
   *
   *  ⛔ ABSENT DENIES, not admits. Without the store an `ask` ceiling has nowhere
   *  to read a decision from, so it can only refuse — which is the safe
   *  direction: an unwired host must not silently downgrade "ask me" to "let them
   *  in". Nearly every deployment leaves it wired; the dbless harnesses do not. */
  peerAdmissionStore?: PeerAdmissionStore;
  /** D-234 § 234.3 — resolve a recipe's `metadata.owner_surface` to an absolute
   *  webclient link. ⚠ Answers nothing while the server has no public address,
   *  exactly like `askAnswerLink` — an ask then carries no link rather than a
   *  dead one. */
  ownerSurfaceLink?: (recipe_id: string) => string | undefined;
  /** D-210 Phase C — the owner's inbox device-fanout mode, read fresh at
   *  each raise off the `reception_page` singleton config.
   *
   *  A THUNK, not a value: the setting is editable at any time and this
   *  dep is composed once at boot, so a captured value would pin whatever
   *  was stored the moment the server started and quietly ignore every
   *  later change.
   *
   *  Absent ⇒ every hold raises the actionable ask, byte-identical to
   *  pre-Phase-C. Consulted ONLY for reception-origin holds — see the
   *  scope fence at the raise site. */
  resolveInboxFanoutMode?: () => ReceptionInboxFanoutMode;
  /** R2 step 6 (write-saga) — the D-158 notification block, threaded
   *  as the narrow `SagaNotifier` seam. When wired AND a run
   *  terminal-fails AFTER ≥1 catalog write landed (derived from the
   *  run's commits — `detectTornSaga`), the handler raises ONE
   *  `notification.ask` (kind `gateway.saga`) disclosing the torn
   *  state, with an `undo` option iff a compensation derived. Raise is
   *  best-effort AFTER the audit anchor write: a failure leaves the
   *  torn state visible in the commit log but unsurfaced (same
   *  degradation posture as `preflightNotifier`; a boot sweep for
   *  unsurfaced torn runs is a noted follow-on). Absent ⇒ no saga
   *  detection runs at all. */
  sagaNotifier?: SagaNotifier;
  /** Doc §4 close-out (>1-provider pick) — the D-158 notification
   *  block, threaded as the narrow `PickNotifier` seam. When wired AND
   *  an interactive run arrives with an UNBOUND connection slot that
   *  more than one enrolled connection can serve, the handler raises
   *  ONE `notification.ask` (kind `gateway.pick`) offering the
   *  candidates; the answer dispatches a FRESH gated run with the
   *  binding merged into `config` (re-run, never resume — doc §1.3).
   *  The original request still fails with the typed
   *  `connection_pick_required` error either way, so an AI caller can
   *  simply re-run with `config.<var>` itself. Absent ⇒ no ask is
   *  raised (the typed error alone carries the candidates). Auto-bind
   *  of a SINGLE capable candidate and the headless pinned-target
   *  block do NOT depend on this seam. */
  pickNotifier?: PickNotifier;
  /** The mailboxes that can send right now, each by name, address and
   *  provider (`sendCapableMailboxes`). Read once per owner or door run that
   *  sends mail from a "Send from" setting (`mailSenderSettings`), to fill an
   *  empty one or refuse it (an owner's refusal naming these). Absent ⇒ no run
   *  is filled or refused for it, as before. */
  listSendCapableMailboxes?: () => readonly SendCapableMailbox[];
  /** D-429 §3.2 — including mailboxes that can only receive. */
  ownerMailboxAddresses?: () => readonly string[];
  /** D-192 Slice 6b — the D-158 notification block, threaded as the narrow
   *  `ContainerPickNotifier` seam. When wired AND a work-entity create in the run
   *  failed on an AMBIGUOUS vendor container (Linear `team`, an Asana
   *  `workspace`), the handler raises ONE `notification.ask` (kind
   *  `work_entity.container_pick`) offering the containers; the answer persists
   *  the pick as the Source's default and dispatches a FRESH run that re-does the
   *  create (re-run, never resume). The response carries `container_pick_required`
   *  (with the `ask_id` when raised) either way, so a caller can render its own
   *  picker. Absent ⇒ no ask is raised (the step error carries the choice set).
   *  Gated to owner/interactive runs without vault/context (same eligibility as
   *  the connection pick — a persisted request carrying either can't be replayed). */
  containerPickNotifier?: ContainerPickNotifier;
  /** D-192 Slice 6c — the D-158 notification block, threaded as the narrow
   *  `CreatePlanNotifier` seam. When wired AND a work-entity create in the run
   *  DECIDED to create a named vendor container that doesn't exist yet (an Asana
   *  `project` whose `create_op` is granted), the handler raises ONE create-plan
   *  `notification.ask` (kind `work_entity.create_plan`) enumerating the container
   *  create(s) + the pending write; on approval the answer creates the container(s)
   *  and dispatches a FRESH run that re-does the write off the stored selection
   *  (on deny nothing is created). The response carries `create_plan_required` (with
   *  the `ask_id` when raised) either way. Same owner/interactive-without-vault/
   *  context eligibility as the container pick. */
  createPlanNotifier?: CreatePlanNotifier;
  /** D-182 §10 step 8 / R1 (Fix 2) — installed-manifest store, the source of
   *  pack-composition CRM/acct vendors' decomposed entity schemas. The R1
   *  pre-pass builds its convention-family registry from `liveVendorRegistry`
   *  over this store (built-ins + 3rd-party packs), so a connected `acct` vendor
   *  (QuickBooks/Xero ship as pack-composition vendors, NOT built-ins) or a
   *  3rd-party CRM pack vendor actually binds its family. Absent (dbless / unit)
   *  → built-in HubSpot/Salesforce registry only (the fail-safe — today's
   *  behaviour). Same handle the disclosure half reads, so run + disclosure can't
   *  drift. */
  localManifestStore?: Pick<LocalManifestStore, 'listManifests' | 'getEntitySchemas'>;
}

interface CustomerUsageCallerRootKeys {
  readonly config: ReadonlySet<string>;
  readonly context: ReadonlySet<string>;
  readonly vault: ReadonlySet<string>;
}

/** Follow the established D-177 provenance walk through `step.*`, transform,
 * foreach/item, and AI producer edges, but without materializing/pinning live
 * values. Reusing `computeOpenProjection` here made customer control depend on
 * that approval structure's byte/node ceilings: a large caller array could
 * make the projection refuse and be misclassified as seller-owned. This walk
 * needs only static lineage. IO-produced arrays remain an explicit boundary. */
const customerControlsD162Batch = (input: {
  readonly recipe: RecipeDefinition;
  readonly mergedArgs: Record<string, unknown>;
  readonly callerRootKeys: CustomerUsageCallerRootKeys;
  readonly stepId?: string;
  readonly getIngredientKind: (slug: string) => string | undefined;
  readonly getIngredientManifestInput: (
    slug: string,
  ) => Record<string, unknown> | undefined;
}): boolean => {
  const unresolvedData = input.mergedArgs['llm.data'];

  const steps = [
    ...(input.recipe.steps ?? []),
    ...(input.recipe.prefetch_steps ?? []),
    ...(input.recipe.trigger_steps ?? []),
  ];
  const stepIndex = new Map<string, Record<string, unknown>>();
  for (const candidate of steps) {
    if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) {
      continue;
    }
    const step = candidate as Record<string, unknown>;
    if (typeof step.id === 'string' && !stepIndex.has(step.id)) {
      stepIndex.set(step.id, step);
    }
  }
  const controlFields = new Set([
    'id', 'transform', 'guard', 'ingredient', 'op', 'skip_when', 'fail_on',
    'cache', 'foreach', 'output', 'optional', 'ingredient_version',
    'timeout_ms', 'on_timeout', 'prompt', 'pii_fields', 'connection',
  ]);
  const seenObjects = new Set<object>();

  const walkValue = (
    value: unknown,
    stepContext: Record<string, unknown> | undefined,
    visitedSteps: ReadonlySet<string>,
  ): boolean => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
        const ref = match[1]!.trim();
        const dot = ref.indexOf('.');
        const namespace = dot < 0 ? ref : ref.slice(0, dot);
        const path = dot < 0 ? '' : ref.slice(dot + 1).replace(/:[a-z_]+$/, '');
        if (
          namespace === 'config'
          || namespace === 'context'
          || namespace === 'vault'
        ) {
          const callerKeys = input.callerRootKeys[namespace];
          if (path.length === 0) return callerKeys.size > 0;
          const key = path.split('.')[0] ?? '';
          if (callerKeys.has(key)) return true;
          continue;
        }
        if (namespace === 'step' || namespace === 'trigger') {
          const producerId = path.split('.')[0] ?? '';
          if (producerId.length === 0 || visitedSteps.has(producerId)) continue;
          const producer = stepIndex.get(producerId);
          if (
            producer !== undefined
            && walkProducingStep(
              producer,
              new Set([...visitedSteps, producerId]),
            )
          ) {
            return true;
          }
          continue;
        }
        if (namespace === 'item' && stepContext !== undefined) {
          const source = stepContext.foreach ?? (
            typeof stepContext.transform === 'string'
              ? stepContext.input
              : undefined
          );
          if (source !== undefined && walkValue(source, stepContext, visitedSteps)) {
            return true;
          }
        }
      }
      return false;
    }
    if (value === null || typeof value !== 'object' || seenObjects.has(value)) {
      return false;
    }
    seenObjects.add(value);
    if (Array.isArray(value)) {
      return value.some((entry) => walkValue(entry, stepContext, visitedSteps));
    }
    return Object.values(value as Record<string, unknown>)
      .some((entry) => walkValue(entry, stepContext, visitedSteps));
  };

  const walkProducingStep = (
    step: Record<string, unknown>,
    visitedSteps: ReadonlySet<string>,
  ): boolean => {
    // Engine foreach wraps the producer result in one entry per source item;
    // that cardinality remains caller-controlled even when each individual
    // entry crosses an IO boundary.
    if (
      step.foreach !== undefined
      && walkValue(step.foreach, step, visitedSteps)
    ) {
      return true;
    }
    // Catalog and ordinary IO outputs are seller/external data boundaries;
    // their internal request args do not turn a returned array into a
    // customer-supplied batch payload.
    if (typeof step.op === 'string') return false;
    if (typeof step.ingredient === 'string') {
      if (input.getIngredientKind(step.ingredient) !== 'ai') return false;
      const authoredInput = step.input;
      if (typeof authoredInput === 'string') {
        return walkValue(authoredInput, step, visitedSteps);
      }
      const stepInput =
        authoredInput !== null
        && typeof authoredInput === 'object'
        && !Array.isArray(authoredInput)
          ? authoredInput as Record<string, unknown>
          : {};
      const merged = mergeManifestStepInput(
        input.getIngredientManifestInput(step.ingredient),
        stepInput,
        { trustedSurfaceDispatch: false },
      );
      return walkValue(merged, step, visitedSteps);
    }
    if (typeof step.transform === 'string' || typeof step.guard === 'string') {
      for (const [key, value] of Object.entries(step)) {
        if (controlFields.has(key)) continue;
        if (walkValue(value, step, visitedSteps)) return true;
      }
      return false;
    }
    return false;
  };

  const gatedStep = input.stepId !== undefined
    ? stepIndex.get(input.stepId)
    : undefined;
  return walkValue(unresolvedData, gatedStep, new Set<string>());
};

const customerControlledD162ExtraUnits = (input: {
  readonly slug: string;
  readonly resolvedInput: Record<string, unknown>;
  readonly customerControlled: boolean;
}): number => {
  if (!isBatchCapableAISlug(input.slug) || !isAIBatchMode(input.resolvedInput)) return 0;
  if (!input.customerControlled) return 0;
  return Math.max((input.resolvedInput['llm.data'] as unknown[]).length - 1, 0);
};

/** D-222 § 6.3 — "the unrestricted local owner": the audience a resolved filter
 *  descriptor may reach AT ALL.
 *
 *  ⛔ ONE COPY, TWO CALLERS — and they were already drifting. The audience
 *  projection below tested `actor` plus contract-in-source; filter ADMISSION
 *  tested those AND `contract_snapshot`. So a `user_self` caller carrying a
 *  snapshot was refused the submit and still handed the block's declarations and
 *  effective values: half of one rule enforced on each side, which is how a fence
 *  ends up guarding one surface and forgotten on the other.
 *
 *  Admission narrows FURTHER, by channel (`'user'`), and that stays at its call
 *  site on purpose: it is a fact about the SUBMIT path, not about the audience. An
 *  owner on another channel may legitimately receive the declarative block and
 *  simply have nothing to submit it with. */
const isUnrestrictedLocalOwner = (
  source: ExecuteRequest['execution_source'],
  contractSnapshot: ExecuteRequest['contract_snapshot'],
): boolean =>
  source !== undefined
  && source.actor === 'user_self'
  && !executionSourceHasContract(source)
  && contractSnapshot === undefined;

/** D-222 audience projection. Resolved filter metadata can contain effective
 *  owner config, so a contracted/agent/system caller receives no filter block
 *  at all. An unrestricted owner caller may receive the declarative block even
 *  on a non-interactive channel; only the `user` channel can submit it. */
const outputForExecutionSource = (
  output: ExecuteResponse['output'],
  source: ExecuteRequest['execution_source'],
  contractSnapshot: ExecuteRequest['contract_snapshot'],
): ExecuteResponse['output'] => {
  if (isUnrestrictedLocalOwner(source, contractSnapshot)) return output;
  return {
    render: output.render.filter((section) => section.type !== 'filter')
      .map(({ record_source: _source, ...section }) => section),
    sidebar: output.sidebar.filter((section) => section.type !== 'filter')
      .map(({ record_source: _source, ...section }) => section),
  };
};

/** D-232 § 30 — DIG THE PEER'S RECEIPT OUT OF THE CARRIER RUN'S OWN RESULT.
 *
 *  ⛔⛔ THE FACT WAS ALWAYS HERE. A fire's carrier is a synchronous `tools/call`,
 *  so the peer answers in the same breath they are asked — and when their reply
 *  could not leave their server, that answer says so. Nothing read it. Every
 *  classifier between the wire and this function keys on `isError` / a JSON-RPC
 *  error envelope, and a Recued receiver reporting its own failure sets neither:
 *  the agent projection is deliberately never an error, so a weak model does not
 *  read it as one and loop. Correct for an LLM, invisible to a machine. The
 *  verdict arrived, was dropped, and § 23 then reported `awaiting` forever.
 *
 *  🔑 WHY THE RENDER BLOCK, WHICH LOOKS LIKE THE WRONG DOOR. It is the only one
 *  open. `ExecuteResponse.steps[]` is an enumerating copier that drops `result`
 *  on purpose ("it can be megabytes"), so the step's own output does not survive
 *  the response boundary. `RUN_INGREDIENT_RECIPE` declares
 *  `output.render = [{ summary, source: 'step.call' }]`, and `resolveOutputRender`
 *  resolves `{{step.call}}` VERBATIM into `.data` — so the carrier's render block
 *  is the peer's envelope, unmodified. ⚠ That coupling is real: change the kernel
 *  carrier's `output` and this goes quiet rather than loud, which is why the
 *  drive asserts the parsed verdict end-to-end rather than this function alone.
 *
 *  The envelope is `connection.mcp`'s § 4.2 shape — `{ status, result, headers }`
 *  where `result` is the peer's `CallToolResult`, whose `structuredContent` is
 *  what `text()` published. Every hop is checked; a shape that is not an exchange
 *  response yields `undefined`, which is the overwhelmingly common case. */
const peerAckFromCarrierOutput = (
  output: ExecuteResponse['output'] | undefined,
): ExchangeAcknowledgement | undefined => {
  for (const section of output?.render ?? []) {
    const envelope = (section as { data?: unknown }).data;
    if (envelope === null || typeof envelope !== 'object') continue;
    const toolResult = (envelope as { result?: unknown }).result;
    if (toolResult === null || typeof toolResult !== 'object') continue;
    const structured = (toolResult as { structuredContent?: unknown }).structuredContent;
    if (structured === null || typeof structured !== 'object') continue;
    // ⛔ PEER-SUPPLIED FROM HERE DOWN. `parsePeerExchangeAck` re-validates every
    // field against the closed vocabulary and caps the free text — the posture
    // `declaredFailKind` already takes inside the classifier, for the same
    // reason: this arrived off a wire, from a server we do not control.
    const ack = parsePeerExchangeAck(
      (structured as { exchange_ack?: unknown }).exchange_ack,
    );
    if (ack !== undefined) return ack;
  }
  return undefined;
};

type PeerAskDeliveryVerdict =
  | { readonly kind: 'accepted'; readonly ask_id: string }
  | { readonly kind: 'refused'; readonly refusal: string; readonly reason: string }
  | { readonly kind: 'unrecognised' };

const peerAskDeliveryObject = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;

const parsePeerAskDeliveryJson = (value: unknown): Record<string, unknown> | undefined => {
  if (typeof value !== 'string') return undefined;
  try {
    return peerAskDeliveryObject(JSON.parse(value));
  } catch {
    return undefined;
  }
};

/** Read the receiving server's explicit acceptance. Transport success alone
 * is not enough: the peer may have refused the label or failed before its
 * owner ask became durable. Every hop stays closed under malformed data. */
const readPeerAskDeliveryVerdict = (value: unknown): PeerAskDeliveryVerdict => {
  const envelope = peerAskDeliveryObject(value);
  if (envelope === undefined) return { kind: 'unrecognised' };

  let candidate: Record<string, unknown> | undefined;
  if (Object.hasOwn(envelope, 'status')) {
    if (envelope.status !== 'ok') return { kind: 'unrecognised' };
    const toolResult = peerAskDeliveryObject(envelope.result);
    if (toolResult === undefined || toolResult.isError === true) {
      return { kind: 'unrecognised' };
    }
    candidate = peerAskDeliveryObject(toolResult.structuredContent);
    if (candidate === undefined && Array.isArray(toolResult.content)) {
      for (const part of toolResult.content) {
        const row = peerAskDeliveryObject(part);
        if (row?.type !== 'text') continue;
        candidate = parsePeerAskDeliveryJson(row.text);
        if (candidate !== undefined) break;
      }
    }
  } else if (Object.hasOwn(envelope, 'structuredContent')
    || Object.hasOwn(envelope, 'content')) {
    candidate = peerAskDeliveryObject(envelope.structuredContent);
    if (candidate === undefined && Array.isArray(envelope.content)) {
      for (const part of envelope.content) {
        const row = peerAskDeliveryObject(part);
        if (row?.type !== 'text') continue;
        candidate = parsePeerAskDeliveryJson(row.text);
        if (candidate !== undefined) break;
      }
    }
  } else {
    candidate = envelope;
  }

  if (candidate?.accepted === true
    && typeof candidate.ask_id === 'string'
    && candidate.ask_id.length > 0) {
    return { kind: 'accepted', ask_id: candidate.ask_id };
  }
  if (candidate?.accepted === false
    && typeof candidate.refusal === 'string'
    && candidate.refusal.length > 0
    && typeof candidate.reason === 'string'
    && candidate.reason.length > 0) {
    return {
      kind: 'refused',
      refusal: candidate.refusal,
      reason: candidate.reason,
    };
  }
  return { kind: 'unrecognised' };
};

const peerAskDeliveryVerdictFromCarrier = (
  output: ExecuteResponse['output'] | undefined,
): PeerAskDeliveryVerdict => {
  for (const section of output?.render ?? []) {
    const verdict = readPeerAskDeliveryVerdict(
      (section as { data?: unknown }).data,
    );
    if (verdict.kind !== 'unrecognised') return verdict;
  }
  return { kind: 'unrecognised' };
};

const peerAskDeliveryOutcome = (
  exchangeRef: string,
  verdict: PeerAskDeliveryVerdict,
): PeerAskDeliveryOutcome => {
  if (verdict.kind === 'accepted') {
    return {
      kind: 'dispatched',
      status_message: 'The question was sent to the other server.',
      result: {
        exchange_ref: exchangeRef,
        peer_ask_id: verdict.ask_id,
        status: 'dispatched',
      },
    };
  }
  if (verdict.kind === 'refused') {
    return {
      kind: 'failed',
      status_message: `The other server did not take the question: ${verdict.reason}`,
      result: {
        exchange_ref: exchangeRef,
        status: 'failed',
        refusal: verdict.refusal,
        reason: verdict.reason,
      },
    };
  }
  return {
    kind: 'in_doubt',
    status_message: 'The question was sent, but the other server did not confirm that it has it.',
    result: {
      exchange_ref: exchangeRef,
      status: 'in_doubt',
      reason: 'peer_acceptance_unverified',
    },
  };
};

/** D-232 § 20.17 — WHICH CONNECTION REACHES THE PEER THAT JUST CALLED US.
 *
 *  ⛔ THE RETURN PATH IS NOT IN THE MESSAGE, AND MUST NOT BE. A peer naming the
 *  connection its answer leaves on would be choosing the owner's outbound route.
 *  It is a property of the RELATIONSHIP, so it lives on the connection record
 *  that IS the relationship — `config_json.peer_contract_id`, the contract this
 *  server issued to that peer.
 *
 *  ⛔⛔ AND AN ABSENT CONNECTION IS NOT AN ERROR — IT IS THE LOCAL ROUTE. That is
 *  the gateway's own local/remote discriminator, so a receiver that cannot
 *  resolve its caller's connection does not fail: it answers ITSELF, running the
 *  peer's landing recipe on this server, and reports success. Which is why this
 *  resolves from `context.caller.contract_id` — the one peer identifier a caller
 *  cannot forge (host-derived, stripped-if-supplied) — rather than from anything
 *  the message carries.
 *
 *  🔑 It also makes N PEERS work. `chosen_connection` at install binds ONE
 *  connection to the catalog; a receiver serving N peers needs the answer routed
 *  per CALLER, which only a per-contract binding can do.
 *
 *  Ambiguity refuses: two connections claiming one peer contract is a
 *  misconfiguration, and picking either would route an answer by install order. */
/** D-232 § 29 — exported for the pre-send handshake. Bob answers "can I reply to
 *  you?" by running exactly this resolution against HIS OWN connections for the
 *  contract the caller presents. Same function, so his yes/no cannot disagree
 *  with what the fire will actually do a moment later. */
export const peerConnectionForContract = (
  deps: ExecuteHandlerDeps,
  contract_id: string | undefined,
): string | undefined => {
  if (contract_id === undefined || contract_id === '' || deps.connectionStore === undefined) {
    return undefined;
  }
  let found: string | undefined;
  for (const row of deps.connectionStore.list({ kind: 'mcp' })) {
    let bound: unknown;
    try {
      bound = (JSON.parse(row.config_json ?? '{}') as Record<string, unknown>).peer_contract_id;
    } catch {
      continue;
    }
    if (bound !== contract_id) continue;
    if (found !== undefined) return undefined;
    found = row.name;
  }
  return found;
};

/** D-232 § 20.9 — WHICH exchange this run belongs to, from the two places a run
 *  can learn it. This is the whole basis of "what happened to it": a ref nobody
 *  records is a handle addressing nothing.
 *
 *  1. `internal.exchange_ref` — the host filed this run under an exchange. Only
 *     the fire does that, for the dispatch that carries the answer.
 *  2. `config.exchange_ref` — the run RECEIVED one. ⚠ Not a naming convention
 *     the packs happen to share: `exchangeFireArgs` ALWAYS emits the ref under
 *     exactly this key, so reading it back is the symmetric half of what the
 *     engine writes. A peer that answers with a different key is answering a
 *     different protocol.
 *
 *  A third source — the ref a FIRING run resolved — is added at the terminal
 *  audit site, where the run result exists (`result.exchange_ack.ref`).
 *
 *  Caller-supplied by construction in case 2, and that is fine: it files the
 *  peer's own call under the ref the peer named, which is what correlating an
 *  exchange means. It confers no authority — the query is a read. */
const requestExchangeRef = (
  internal: InternalExecuteOverrides,
  config: Record<string, unknown> | undefined,
): string | undefined => {
  if (typeof internal.exchange_ref === 'string' && internal.exchange_ref.length > 0) {
    return internal.exchange_ref;
  }
  const fromConfig = config?.exchange_ref;
  return typeof fromConfig === 'string' && fromConfig.length > 0 ? fromConfig : undefined;
};

/** D-232 § 20.6 — the op an exchange fires through, resolved from the
 *  `deliver_to` the exchange named.
 *
 *  ⛔⛔ THE NAME CAN COME FROM DATA — SO EVERY NARROWING HERE IS LOAD-BEARING.
 *  An answering recipe delivers to the tool the PEER named (`callback_op`
 *  round-trips: A supplies it → B holds it → B presents it back at A's door), so
 *  at fire time it can be peer-supplied input. The owner-ratified
 *  posture is that **the grant is the gate**: a peer may name any op the owner
 *  granted and no other. This function is what turns "a string from a peer" into
 *  that posture rather than into a send:
 *
 *   1. it must match an INSTALLED catalog's declared binding — a tool nobody
 *      installed an operation for is unreachable, so the peer's vocabulary is
 *      exactly the owner's install set;
 *   2. the binding must be `mcp`. A peer must not be able to steer an answer
 *      into a REST call on an unrelated vendor by naming that op's tool;
 *   3. ⛔ AMBIGUITY REFUSES. Two installed catalogs binding one tool name is a
 *      collision, and picking either would make WHICH op runs depend on install
 *      order. Fail closed and say both.
 *
 *  The dispatch itself then crosses the ordinary catalog gate under the caller's
 *  contract, which is where admission actually happens — this only decides what
 *  is being asked about. */
interface ExchangeFireTarget {
  readonly slug: string;
  readonly operation_key: string;
}

const resolveExchangeFireTarget = (
  manifests: ExecuteHandlerDeps['executorConfig']['manifests'],
  deliver_to: string | undefined,
): ExchangeFireTarget => {
  if (deliver_to === undefined || deliver_to.length === 0) {
    throw new Error(
      'Exchange output named no deliver_to, so there is nowhere to send it. '
      + 'Declare `output.exchange.deliver_to` (or carry the peer\'s through config).',
    );
  }
  const matches: (ExchangeFireTarget & { readonly generated: boolean })[] = [];
  for (const slug of manifests.slugs()) {
    const manifest = manifests.get(slug);
    const executes = manifest?.surfaces?.api?.executes;
    if (executes === undefined) continue;
    for (const [operation_key, binding] of Object.entries(executes)) {
      if (binding.kind === 'mcp' && binding.tool === deliver_to) {
        matches.push({
          slug,
          operation_key,
          // ⚠ EXACT equality on the reserved handle, never a `recued*` prefix —
          // the same caution `isKernelManifest` / `publisherMayDeclare` carry,
          // and for the same reason: a prefix match here would let any publisher
          // named `recued-…` claim to be machine-derived.
          generated: manifest?.author === GENERATED_PACK_PUBLISHER,
        });
      }
    }
  }
  if (matches.length === 0) {
    throw new Error(
      `Exchange deliver_to '${deliver_to}' matches no installed operation binding; `
      + 'nothing was sent. Install the pack that declares it.',
    );
  }
  // ⛔⛔ AN AUTHORED BINDING OUTRANKS A MACHINE-DERIVED ONE, AND WITHOUT THIS
  // RULE TWO SHIPPED FEATURES CANNOT BOTH BE INSTALLED. D-225 auto-mint gives
  // every enrolled mcp connection a GENERATED pack mirroring the peer's
  // `tools/list`; a peer relationship also installs the pack that DECLARES the
  // delivery ops (`peer-exchange-out`). Both then bind the same tool name to the
  // same connection, both would dispatch identically — and this guard refused
  // the pair, so every exchange between two Recued servers died at the fire with
  // "refusing rather than choosing one". Neither feature is wrong; the collision
  // is structural and arrives the moment a peer is enrolled.
  //
  // 🔑 THIS IS NOT THE THING THE GUARD WAS PROTECTING AGAINST. Its fear is
  // stated exactly: *"picking either would make WHICH op runs depend on install
  // order"*. Provenance is not install order — it is a stable property of the
  // manifest, identical on every server, and it does not change when the owner
  // reinstalls. A generated pack is what the machine mirrored from a peer's own
  // advertisement; an authored one is what a human declared. Preferring the
  // declaration is the same rule the connection layer already applies elsewhere:
  // preserve what the owner typed, drop what the machine cached.
  //
  // ⚠ AND IT NARROWS NOTHING ELSE. Two AUTHORED bindings still refuse (that is
  // the collision the guard was written for), two GENERATED ones still refuse
  // (two peer connections advertising one tool name — install order really would
  // decide), and the `kind === 'mcp'` narrowing above is untouched. Admission is
  // still the catalog gate's job under the caller's contract; this only decides
  // which op is being asked about.
  const authored = matches.filter((m) => !m.generated);
  const candidates = authored.length > 0 ? authored : matches;
  if (candidates.length > 1) {
    throw new Error(
      `Exchange deliver_to '${deliver_to}' is bound by ${String(candidates.length)} installed `
      + `operations (${candidates.map((m) => `${m.slug}.${m.operation_key}`).join(', ')}); `
      + 'refusing rather than choosing one.',
    );
  }
  return { slug: candidates[0]!.slug, operation_key: candidates[0]!.operation_key };
};

const canonicalPeerDeliveryJson = (value: unknown): string => {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(canonicalPeerDeliveryJson).join(',')}]`;
  }
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalPeerDeliveryJson(child)}`)
    .join(',')}}`;
};

const peerDeliveryFingerprint = (value: unknown): string => createHash('sha256')
  .update(canonicalPeerDeliveryJson(value))
  .digest('hex');

/** Bind a pending send to the enrolled relationship, not just its editable
 * connection name. Credentials and health live outside config_json and do not
 * alter this fingerprint. Every config mutation is conservatively identity-
 * relevant (endpoint, transport, peer contract, stdio process, or a future
 * routing field); parsing + canonical key order avoids false drift from a JSON
 * rewrite while recovery refuses rather than guess which fields matter. */
const peerRecipientFingerprint = (
  deps: ExecuteHandlerDeps,
  connection: string,
): string => {
  const row = deps.connectionStore?.get('mcp', connection);
  if (row === undefined || row === null) {
    throw new Error(`peer connection '${connection}' is not durably enrolled`);
  }
  let config: unknown;
  try {
    config = JSON.parse(row.config_json);
  } catch {
    throw new Error(`peer connection '${connection}' has malformed durable config`);
  }
  return peerDeliveryFingerprint({
    kind: row.kind,
    name: row.name,
    subtype: row.subtype ?? null,
    publisher_id: row.publisher_id ?? null,
    config,
  });
};

const peerCarrierBindingFingerprint = (
  deps: ExecuteHandlerDeps,
  target: ExchangeFireTarget,
): string => {
  const binding = deps.executorConfig.manifests.get(target.slug)
    ?.surfaces?.api?.executes?.[target.operation_key];
  if (binding?.kind !== 'mcp') {
    throw new Error(
      `peer carrier '${target.slug}.${target.operation_key}' is no longer an mcp binding`,
    );
  }
  return peerDeliveryFingerprint(binding);
};

const buildPeerAskDeliveryPlan = (
  deps: ExecuteHandlerDeps,
  spec: import('@recued/contracts').PeerAskSpec,
): PeerAskDeliveryPlan => {
  const recipient_fingerprint = peerRecipientFingerprint(deps, spec.connection);
  if (spec.via === 'direct') return { spec, recipient_fingerprint };
  const target = resolveExchangeFireTarget(
    deps.executorConfig.manifests,
    spec.deliver_to ?? PEER_RECEIVE_ASK_TOOL,
  );
  return {
    spec,
    recipient_fingerprint,
    carrier: {
      ...target,
      binding_fingerprint: peerCarrierBindingFingerprint(deps, target),
    },
  };
};

/** One transport attempt for an already-activated journal row. It consumes no
 * live recipe args: wire text/options, frozen carrier and original authority
 * all come from durable state. Journal transition/receipt settlement belongs
 * to `recoverPeerAskDelivery`, so a power cut at any await leaves this exact
 * attempt retryable under the receiver's exchange_ref dedup. */
export const attemptPeerAskDelivery = async (
  deps: ExecuteHandlerDeps,
  row: PeerAskOutboxRow,
  anchor: AuditEntry,
): Promise<PeerAskDeliveryOutcome> => {
  const plan = row.delivery;
  if (plan === undefined) {
    return {
      kind: 'in_doubt',
      status_message: 'Recued could not read the question it had kept, so nothing was sent.',
      result: {
        exchange_ref: row.exchange_ref,
        status: 'in_doubt',
        reason: 'peer_delivery_plan_unreadable',
      },
    };
  }
  const spec = plan.spec;
  try {
    const currentRecipient = peerRecipientFingerprint(deps, spec.connection);
    if (currentRecipient !== plan.recipient_fingerprint) {
      return {
        kind: 'in_doubt',
        status_message: 'The connection to the other server has changed since the yes, so the question was not sent.',
        result: {
          exchange_ref: row.exchange_ref,
          status: 'in_doubt',
          reason: 'peer_recipient_binding_changed',
        },
      };
    }

    const wireArgs: Record<string, unknown> = {
      exchange_ref: row.exchange_ref,
      label: spec.label,
      question: spec.question,
      options: spec.options,
      ...(spec.deadline_at !== undefined ? { deadline_at: spec.deadline_at } : {}),
      on_timeout: spec.on_timeout,
      ...(spec.note_prompt !== undefined ? { note_prompt: spec.note_prompt } : {}),
      ...(spec.body !== undefined ? { body: spec.body } : {}),
    };

    if (spec.via === 'direct') {
      const direct = await createServerExecutor(deps.executorConfig)(
        CONNECTION_DIRECT_SLUG,
        {
          connection_kind: 'mcp',
          connection: spec.connection,
          tool: PEER_RECEIVE_ASK_TOOL,
          args: wireArgs,
        },
      );
      return peerAskDeliveryOutcome(
        row.exchange_ref,
        readPeerAskDeliveryVerdict(direct),
      );
    }

    const carrier = plan.carrier;
    if (carrier === undefined
      || peerCarrierBindingFingerprint(deps, carrier) !== carrier.binding_fingerprint) {
      return {
        kind: 'in_doubt',
        status_message: 'What carries questions to the other server has changed since the yes, so the question was not sent.',
        result: {
          exchange_ref: row.exchange_ref,
          status: 'in_doubt',
          reason: 'peer_carrier_binding_changed',
        },
      };
    }
    const carrierRun = await handleExecute(deps, {
      recipe: RUN_INGREDIENT_RECIPE as unknown as Record<string, unknown>,
      config: {
        ingredient_slug: carrier.slug,
        input: {
          operation: carrier.operation_key,
          args: wireArgs,
          connection: spec.connection,
        },
      },
      ...(anchor.execution_source !== undefined
        ? { execution_source: anchor.execution_source }
        : {}),
      ...(anchor.contract_snapshot !== undefined
        ? { contract_snapshot: anchor.contract_snapshot }
        : {}),
    } as never) as {
      success?: boolean;
      output?: ExecuteResponse['output'];
    };
    const verdict = carrierRun.success === true
      ? peerAskDeliveryVerdictFromCarrier(carrierRun.output)
      : { kind: 'unrecognised' } as const;
    return peerAskDeliveryOutcome(row.exchange_ref, verdict);
  } catch (error) {
    console.warn(
      `[peer-ask] delivery failed for ref '${row.exchange_ref}' on connection `
      + `'${spec.connection}': `
      + (error instanceof Error ? error.message : String(error))
      + ' — the durable plan remains retryable.',
    );
    return {
      kind: 'in_doubt',
      status_message: 'The question may have been sent. Recued cannot tell whether the other server has it.',
      result: {
        exchange_ref: row.exchange_ref,
        status: 'in_doubt',
        reason: 'peer_delivery_threw',
      },
    };
  }
};

/** D-232 § 20.6 — what actually goes on the wire.
 *
 *  ⛔ THE DERIVED FIELDS ARE SPREAD LAST, and the order is the rule. `data` is
 *  authored; `outcome` is read off the RUN. Spreading `data` over the top would
 *  let a recipe declare `data: { outcome: 'succeeded' }` and tell a peer its
 *  failed run went fine — the exact thing `buildExchangeFirePayload`'s "an author
 *  cannot declare their own failure a success" exists to prevent, undone one
 *  layer down. */
const exchangeFireArgs = (payload: ExchangeFirePayload): Record<string, unknown> => ({
  ...(payload.data ?? {}),
  exchange_ref: payload.ref,
  outcome: payload.outcome,
  ...(payload.errors !== undefined ? { errors: payload.errors } : {}),
  // ⛔ D-232 § 21 — AN ENUMERATING COPIER, and the third field added to it. A
  // classification the engine derives and this function forgets is a
  // classification the peer never sees, with no type error to say so (the
  // return is `Record<string, unknown>`). `exchange_ref` was lost this exact
  // way in the audit-entry builder earlier in D-232.
  ...(payload.kind !== undefined ? { kind: payload.kind } : {}),
  ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
});

/** D-232 — one line of WHY a nested local run failed, for the calling step's
 *  error. The callee's errors are the only account of what went wrong on the
 *  other side of the invoke, and they are otherwise thrown away: the caller
 *  sees a failed step, and the callee's own audit row is a different run.
 *
 *  Shape-tolerant on purpose — the caller must still fail loudly when the
 *  errors array holds something unexpected, so an unreadable entry yields a
 *  weaker message rather than a second failure on top of the first. */
const nestedRunFailureDetail = (errors: readonly unknown[]): string => {
  const messages = errors
    .map((e) => (e !== null && typeof e === 'object'
      ? (e as { message?: unknown }).message
      : e))
    .filter((m): m is string => typeof m === 'string' && m.length > 0);
  return messages.length > 0
    ? messages.join('; ')
    : `${String(errors.length)} error(s), none readable`;
};

const boundLiveText = (value: string, max: number): string =>
  value.replace(/\s+/g, ' ').trim().length <= max
    ? value.replace(/\s+/g, ' ').trim()
    : `${value.replace(/\s+/g, ' ').trim().slice(0, Math.max(0, max - 1))}…`;

/** D-259 §7.4 — the only recipe facts admitted to live agent context. This
 * walks the already-lowered recipe and installed declarations; it never reads
 * resolved args, config, context, vault, step results, or subprocess output. */
const liveRunDeclaration = (
  recipe: RecipeDefinition,
  manifests: ExecuteHandlerDeps['executorConfig']['manifests'],
): { intent: string; risk?: RiskTier; effect: string } => {
  const effects = new Set<string>();
  let risk: RiskTier | undefined;
  for (const raw of [
    ...(recipe.trigger_steps ?? []),
    ...(recipe.prefetch_steps ?? []),
    ...(recipe.steps ?? []),
  ]) {
    const step = raw as unknown as {
      ingredient?: unknown;
      ingredient_version?: unknown;
      input?: unknown;
    };
    if (typeof step.ingredient !== 'string' || step.ingredient.length === 0) continue;
    const requestedVersion = Number.isSafeInteger(step.ingredient_version)
      ? step.ingredient_version as number
      : undefined;
    const manifest = manifests.get(step.ingredient, requestedVersion);
    const input = step.input !== null && typeof step.input === 'object'
      ? step.input as Record<string, unknown>
      : undefined;
    const operation = typeof input?.operation === 'string' ? input.operation : undefined;
    const declaredRisk = operation !== undefined
      ? manifest?.operations?.[operation]?.risk_tier ?? manifest?.risk_tier
      : manifest?.risk_tier;
    if (
      declaredRisk !== undefined
      && (risk === undefined || RISK_TIER_RANK[declaredRisk] > RISK_TIER_RANK[risk])
    ) {
      risk = declaredRisk;
    }
    effects.add(operation === undefined ? step.ingredient : `${step.ingredient}.${operation}`);
  }
  const effectList = [...effects];
  const shown = effectList.slice(0, 3).join(', ');
  const remainder = effectList.length - 3;
  return {
    intent: boundLiveText(recipe.metadata.name || recipe.recipe_id, 120),
    ...(risk !== undefined ? { risk } : {}),
    effect: boundLiveText(
      effectList.length === 0
        ? 'local transforms only'
        : `${shown}${remainder > 0 ? `, +${remainder} more` : ''}`,
      180,
    ),
  };
};

/** How Live control names a live run (`ActiveExecutionEntry.recipe_name`, `recipe_inline`,
 *  `step_name`). An installed recipe by its name, read only off one loaded by id: a recipe passed in
 *  with the run carries its caller's id and name, and either may be an installed recipe's. Each step
 *  by its action, as its approval names it (`heldActionName`).
 *  The kernel `run-ingredient` recipe (every MCP ingredient tool, the chat's own actions, the peer
 *  carrier) is no recipe the owner knows: its run is named by the one action it runs, read off its
 *  config ("Send an email"), and only an action without a name stays a one-off. */
/** An ingredient's action by its name, as its approval names it ("Send an email"), or undefined. */
const namedAction = (
  manifests: ExecuteHandlerDeps['executorConfig']['manifests'],
  slug: string,
  operation: string | undefined,
): string | undefined => {
  const getManifest = (s: string) => manifests.get(s);
  try {
    return (operation !== undefined
      ? heldActionName(`${slug}.${operation}`, getManifest) ?? heldActionName(operation, getManifest)
      : undefined) ?? heldActionName(slug, getManifest);
  } catch { return undefined; }
};

const liveRunNames = (
  recipe: RecipeDefinition,
  inline: boolean,
  manifests: ExecuteHandlerDeps['executorConfig']['manifests'],
  config?: Record<string, unknown>,
): { recipe_name?: string; recipe_inline?: true; step_names?: Record<string, string> } => {
  const actionName = (slug: string, operation: string | undefined) => namedAction(manifests, slug, operation);
  if (recipe.recipe_id === RUN_INGREDIENT_RECIPE.recipe_id) {
    const slug = typeof config?.ingredient_slug === 'string' ? config.ingredient_slug : '';
    const input = config?.input !== null && typeof config?.input === 'object'
      ? config.input as Record<string, unknown>
      : undefined;
    const action = slug.length > 0
      ? actionName(slug, typeof input?.operation === 'string' ? input.operation : undefined)
      : undefined;
    const named = action === undefined ? '' : boundLiveText(action, 120);
    if (named.length > 0) return { recipe_name: named };
  }
  const step_names: Record<string, string> = {};
  for (const raw of [
    ...(recipe.trigger_steps ?? []),
    ...(recipe.prefetch_steps ?? []),
    ...(recipe.steps ?? []),
  ]) {
    const step = raw as unknown as { id?: unknown; ingredient?: unknown; input?: unknown };
    if (typeof step.id !== 'string' || typeof step.ingredient !== 'string' || step.ingredient.length === 0) continue;
    const input = step.input !== null && typeof step.input === 'object'
      ? step.input as Record<string, unknown>
      : undefined;
    const operation = typeof input?.operation === 'string' ? input.operation : undefined;
    const name = actionName(step.ingredient, operation);
    if (name !== undefined) step_names[step.id] = boundLiveText(name, 80);
  }
  const named = inline ? '' : boundLiveText(typeof recipe.metadata?.name === 'string' ? recipe.metadata.name : '', 120);
  return {
    ...(named.length > 0 ? { recipe_name: named } : {}),
    ...(inline ? { recipe_inline: true as const } : {}),
    ...(Object.keys(step_names).length > 0 ? { step_names } : {}),
  };
};

const attachedRunningResponse = async (
  outcome: Promise<import('./execution/in-flight-registry.js').RunningTwinOutcome>,
): Promise<ExecuteResponse> => {
  const settled = await outcome;
  if (settled.status === 'completed') return settled.response as ExecuteResponse;
  throw settled.error;
};

interface AbortAwareExecutionOutcome {
  result: ExecutionResult;
  /** Settles only after the abandoned engine has finished unwinding its active
   * transport. The caller-facing response does not await it; host-owned leases
   * and scratch do. This promise never rejects. */
  drain?: Promise<void>;
}

/** D-181 §7c / D-259 §7.4 — abandon the caller's await without pretending
 * the upstream transport was cancelled. The engine keeps draining against its
 * aborted signal, so it can terminalize the late per-call commit and release a
 * real lane only when the transport settles. */
const awaitExecutionOrOwnerAbort = async (
  execution: Promise<ExecutionResult>,
  signal: AbortSignal,
  killedResult: () => ExecutionResult,
  beforeAbandon: () => Promise<void> = () => Promise.resolve(),
): Promise<AbortAwareExecutionOutcome> => {
  type Winner =
    | { kind: 'result'; result: ExecutionResult }
    | { kind: 'error'; error: unknown }
    | { kind: 'aborted' };

  let onAbort: (() => void) | undefined;
  const aborted = new Promise<Winner>((resolve) => {
    onAbort = () => {
      // Finite subprocesses own a real process tree and their close/error
      // cleanup remains awaited. External/AI-only runs resolve this gate
      // immediately and preserve true abandon-await semantics.
      void beforeAbandon().then(
        () => resolve({ kind: 'aborted' }),
        () => resolve({ kind: 'aborted' }),
      );
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  const settled: Promise<Winner> = execution.then(
    (result) => ({ kind: 'result', result }),
    (error) => ({ kind: 'error', error }),
  );

  try {
    const winner = await Promise.race([settled, aborted]);
    if (winner.kind === 'result') return { result: winner.result };
    if (winner.kind === 'error') throw winner.error;
    return {
      result: killedResult(),
      drain: settled.then(() => undefined),
    };
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort);
  }
};

/** Handle recipe execution. Pure handler — takes parsed request,
 *  returns the ExecuteResponse on success or throws `RpcError` for
 *  request-shape problems (missing recipe, recipe_id not found).
 *  Runtime execution errors are carried inside the response's
 *  `success: false` + `errors: [...]` fields, not thrown.
 *  Starts an independent run; explicit local/exchange invocations below retain
 *  their parent's cancellation through the private entry instead. */
/** D-402 slice F5 — an admission's hooks, telling `onAdmit` of each write they let through. `shut` (D-428 §5.3): where
 *  the yes behind them does not count, so they let none through. */
const countedAdmission = <H extends { admit: (call: never) => string | null }>(
  hooks: H, onAdmit: () => void, shut: () => boolean = () => false,
): H => ({
  ...hooks,
  admit: ((call: never) => {
    const id = shut() ? null : hooks.admit(call);
    if (id !== null) onAdmit();
    return id;
  }) as H['admit'],
});

/** D-428 §5.3 — the email a run goes back to, as it was handed one, else by the event that started it. ⛔ Only the
 *  host's own source says that an event did, never the context. */
const emailOfEvent = (
  deps: ExecuteHandlerDeps, request: ExecuteRequest, internal: InternalExecuteOverrides,
): StartingEmail | undefined => internal.starting_email
  ?? (eventStartedRun(request.execution_source) ? deps.startingEmail?.ofEvent(request.context) : undefined);

export const handleExecute = (
  deps: ExecuteHandlerDeps, request: ExecuteRequest, internal: InternalExecuteOverrides = {},
): Promise<ExecuteResponse> => {
  // ⛔ A FRESH RUN IS REFUSED WHILE THE SERVER STOPS; a resume is not. Refused
  // before anything is registered or audited, so the caller can keep its item
  // for the next boot (`draining` is the same code RPC and MCP answer with). A
  // resume continues an approval already answered: refusing it mid-claim could
  // strand the claim, and the drain stops it with the rest if it runs long.
  if (internal.resume_from === undefined && deps.isDraining?.() === true) {
    return Promise.reject(new RpcError('draining', 'The server is restarting; try again in a moment.', 503));
  }
  // D-402 slice C — a trial of a draft asks about every change itself: no reviewed run or automatic
  // qualification stands in for it. `recipe.try` never sets either, so this guards the invariant.
  if (internal.trial === true && (internal.preapproval_run !== undefined || internal.preapproval_candidate !== undefined)) {
    return Promise.reject(new RpcError('trial_preapproval',
      'A trial of a draft asks about every change itself: it cannot run under a pre-approval.', 409));
  }
  // D-188 — no run starts while the server is paused, whatever starts it (the emergency stop,
  // the owner's ruling of 2026-11-08), refused like a drain: before anything is registered or
  // audited, so a schedule, a trigger or a queue reads "not run" and keeps its work for after
  // Resume (`isRunRefusedForNow`). Their services stop with the pause; this holds when one is
  // re-armed meanwhile, and for everything else. A resume is not refused here: one follows an
  // approval, and approving waits for Resume.
  if (internal.resume_from === undefined && deps.isServerPaused?.() === true) {
    return Promise.reject(new RpcError(PAUSED_RUN_CODE,
      request.trigger_source === 'manual' ? PAUSED_RUN_REFUSAL : PAUSED_RUN_DETAIL, 409));
  }
  // D-410 slice 1a — an AI automation reads Pause AI when it starts, too (§15.3): a run inside one does not start while
  // Pause AI holds it, refused as the server pause refuses a run, so what started it keeps the work for after. Its
  // gates read the pause again before each action they decide; a read crosses no gate, so this is what stops one.
  const startingAutomation = aiAutomationOf(request.execution_source);
  if (internal.resume_from === undefined && startingAutomation !== undefined) {
    const held = deps.aiAutomationPaused?.(startingAutomation.automation_id);
    if (held !== undefined) {
      return Promise.reject(new RpcError(PAUSED_RUN_CODE,
        `${held.charAt(0).toUpperCase()}${held.slice(1)}, so this AI automation did nothing (ai_automation_paused).`, 409));
    }
  }
  // D-402 slice C — a trial of a draft: while it executes, its browser steps ask the owner at each
  // change (`bridges/browser-trials.ts`). Marked from the minted id, so a resume, which comes back here
  // with the trial flag from its checkpoint, is marked again under the same run.
  if (internal.trial === true) {
    let minted: string | undefined;
    const reported = internal.onRunMinted;
    const marked: InternalExecuteOverrides = { ...internal, onRunMinted: (run_id) => {
      minted = run_id;
      browserTrials.begin(run_id);
      reported?.(run_id);
    } };
    return withoutRunAbortContext(() => handleExecuteInRunContext(deps, request, marked))
      .finally(() => { if (minted !== undefined) browserTrials.end(minted); });
  }
  const run = withoutRunAbortContext(() => handleExecuteInRunContext(deps, request, internal));
  if (internal.resume_from === undefined) return run;
  return run.then(async (result) => {
    // Never thrown on: what carried the run on would take it for one that broke off, and might run it again.
    try {
      // One approved in advance goes on in the name of whoever asked for it: its plan knows what started it.
      const reviewed = internal.preapproval_run ?? internal.preapproval_candidate;
      const automation = !waitedRunHasEnded(result) ? undefined
        : reviewed !== undefined ? deps.preapprovalRuntime?.automationOf(reviewed) : automationThatStarted(request);
      if (automation !== undefined) await deps.waitedRunEnded?.[automation.kind]?.(automation.id, result, request);
    } catch (error) {
      console.warn('[d-268] could not record how a run that had waited ended', error);
    }
    return result;
  });
};

const handleExecuteInRunContext = (
  deps: ExecuteHandlerDeps, request: ExecuteRequest, internal: InternalExecuteOverrides = {},
): Promise<ExecuteResponse> => {
  if (internal.run_id === undefined && internal.resume_from === undefined && deps.prepareAssetWriterRun) {
    try { request = deps.prepareAssetWriterRun(request); } catch (error) { return Promise.reject(error); }
  }
  if (internal.preapproval_candidate !== undefined) {
    if (internal.preapproval_run !== undefined || !deps.preapprovalRuntime) {
      throw new RpcError('preapproval_stale', 'The automatic qualification runtime is unavailable or already claimed.', 409);
    }
    return deps.preapprovalRuntime.executeCandidate(internal.preapproval_candidate,
      () => handleExecuteInner(deps, request, internal));
  }
  if (internal.preapproval_run !== undefined) {
    if (!deps.preapprovalRuntime) throw new RpcError('preapproval_unsupported', 'The reviewed execution runtime is unavailable.', 503);
    return deps.preapprovalRuntime.execute(internal.preapproval_run, () => handleExecuteInner(deps, request, internal),
      (parent, checkpoint) => resumeReviewedParent(deps, parent, checkpoint));
  }
  return handleExecuteInner(deps, request, internal);
};

/** A child has already completed. Only the private ready-checkpoint claim may
 * construct this continuation; no new approval marker is issued to the parent. */
export const resumeReviewedParent = async (deps: ExecuteHandlerDeps,
  parent: Awaited<ReturnType<NonNullable<ExecuteHandlerDeps['preapprovalRuntime']>['claim']>>,
  checkpoint: Checkpoint): Promise<ExecuteResponse> => {
  const anchor = await deps.auditLog?.get(parent.run_id);
  if (!anchor || anchor.checkpoint_id !== checkpoint.checkpoint_id || anchor.commit_status !== 'awaiting_approval') {
    throw new RpcError('preapproval_stale', 'The parent continuation has no matching audit anchor.', 409);
  }
  const authority = deps.preapprovalRuntime!.resolveOrigin(parent.handle);
  return handleExecute(deps, { recipe_id: parent.snapshot.recipe_id, config: parent.config,
    execution_source: parent.plan.origin.source, contract_snapshot: authority.contract_snapshot,
    ...(anchor.context_snapshot ? { context: { ...anchor.context_snapshot } } : {}),
    ...(anchor.connection_revisions ? { connection_revisions: { ...anchor.connection_revisions } } : {}),
    ...(anchor.trigger_source ? { trigger_source: anchor.trigger_source } : {}),
    dispatch_depth: parent.snapshot.invocation_path.filter(segment => segment.kind === 'recipe').length - 1,
  }, { preapproval_run: parent.handle, run_id: parent.run_id,
    ...(checkpoint.entry_tool_name ? { entry_tool_name: checkpoint.entry_tool_name } : {}),
    held_recipes: new Set(parent.snapshot.invocation_path.filter(segment => segment.kind === 'recipe').map(segment => segment.recipe_id)),
    resume_from: { gated_step_id: checkpoint.gated_step_id!, step_state: checkpoint.step_state,
      ...(checkpoint.resource_review ? { resource_review: checkpoint.resource_review } : {}),
      ...(checkpoint.execution_phase ? { execution_phase: checkpoint.execution_phase } : {}),
      ...(checkpoint.trigger_state ? { trigger_state: checkpoint.trigger_state } : {}),
      ...(checkpoint.prefetch_completed ? { prefetch_completed: checkpoint.prefetch_completed } : {}),
      ...(checkpoint.foreach_progress ? { foreach_progress: checkpoint.foreach_progress } : {}),
      ...(checkpoint.list_reads ? { list_reads: checkpoint.list_reads } : {}),
      ...(checkpoint.pii_ledgers ? { pii_ledgers: checkpoint.pii_ledgers } : {}) },
    ...startingEmailOf(checkpoint),
  });
};

const handleExecuteInner = async (
  deps: ExecuteHandlerDeps,
  request: ExecuteRequest,
  /** D-157 server-wiring — internal-only overrides. Only
   *  `PreflightResumer.resumeRun` passes a non-empty object here; wire-
   *  facing dispatchers omit the argument. The fields live OFF
   *  `ExecuteRequest` so they cannot be smuggled through a wire builder
   *  that accidentally spreads incoming args — `run_id` collisions
   *  could otherwise overwrite an unrelated run's audit anchor. */
  internal: InternalExecuteOverrides = {},
): Promise<ExecuteResponse> => {
  const parentRun = currentRunAbortContext();
  const checkConnectionRevisions = connectionRevisionGuard(request.connection_revisions,
    name => deps.connectionStore?.get('api', name),
    name => deps.connectionStore?.getAuthSourceId?.('api', name));
  checkConnectionRevisions?.();

  // `context.caller` is host-owned and therefore has ZERO caller-input
  // semantics. Strip it before *any* request consumer—not only before namespace
  // construction—so a discarded value cannot affect targeting, customer-usage
  // lineage, held-action dedup/ask eligibility, trigger attribution, or the
  // paused anchor's replay snapshot. Collapse an empty remainder to `undefined`
  // so `{ caller: <forgery> }` is byte-for-byte equivalent to no context for
  // those consumers. Reassign locally; the caller's request object stays intact.
  if (request.context !== undefined) {
    const sanitizedContext = { ...request.context };
    delete sanitizedContext.caller;
    // D-437 — and so is where a part of an import begins.
    delete sanitizedContext.import;
    request = {
      ...request,
      context: Object.keys(sanitizedContext).length > 0
        ? sanitizedContext
        : undefined,
    };
  }

  // D-402 slice A1 — the caller's own arguments, before any dish or install setting is merged in:
  // what the plan records for the call (the overlays below build a new request, not change this).
  const planArgs: Record<string, unknown> = request.config ?? {};
  // Capture WIRE ownership before dish/install overlays mutate `request.config`.
  // An inline recipe supplied by a direct MCP customer is itself caller-owned;
  // a stored recipe's batch multiplicity is caller-owned only where its ref
  // graph reaches one of these caller-supplied config/context/vault roots.
  let customerUsageCallerRootKeys: CustomerUsageCallerRootKeys = {
    config: new Set(Object.keys(request.config ?? {})),
    context: new Set(Object.keys(request.context ?? {})),
    vault: new Set(Object.keys(request.vault ?? {})),
  };
  const customerUsageInlineRecipe = request.recipe !== undefined;
  // Resolve recipe: inline > by id
  let recipe: RecipeDefinition | null = null;
  let authoredRecipeHash = '';
  let authoredRecipeSha256 = '';
  let operationBoundWebhookConsumer: ExecutionContext['operationBoundWebhookConsumer'];
  let storedRecipeCallerPack: string | undefined;
  /** D-402 slice F3 — the pack an installed recipe came with (null: the owner's own). */
  let storedRecipePack: string | null | undefined;

  if (request.recipe) {
    recipe = request.recipe as RecipeDefinition;
    if (!recipe.recipe_id || !recipe.steps) {
      throw new RpcError('bad_request', 'Inline recipe must have recipe_id and steps', 400);
    }
  } else if (request.recipe_id) {
    recipe = deps.recipeStore.get(request.recipe_id);
    if (!recipe) {
      throw new RpcError('recipe_not_found', `Recipe '${request.recipe_id}' not found`, 404);
    }
    // D-201 Slice 6B3 audit fold — operation-bound callback authority follows
    // durable store provenance, never the author-controlled recipe body. A
    // missing/throwing metadata lookup leaves only this feature unavailable;
    // ordinary stored and bundled recipes continue through the normal path.
    try {
      const stored = typeof deps.recipeStore.getStored === 'function'
        ? deps.recipeStore.getStored(request.recipe_id)
        : null;
      if (stored) {
        storedRecipePack = stored.pack_slug;
        storedRecipeCallerPack = stored.pack_slug ?? `local:${stored.recipe_id}`;
        operationBoundWebhookConsumer = stored.pack_slug === null
          ? { kind: 'local_recipe', id: stored.recipe_id }
          : { kind: 'pack_install', id: stored.pack_slug };
      }
    } catch {
      operationBoundWebhookConsumer = undefined;
    }
  } else {
    throw new RpcError('bad_request', 'Either recipe_id or recipe is required', 400);
  }
  if (internal.preapproval_run !== undefined && deps.preapprovalRuntime) {
    recipe = deps.preapprovalRuntime.continuationRecipe(internal.preapproval_run, recipe.recipe_id) ?? recipe;
  }

  internal.verifyRecipe?.(recipe);

  if (request.expected_recipe_hash !== undefined && (request.recipe !== undefined
    || request.expected_recipe_hash !== hashRecipe(recipe))) {
    throw new RpcError('recipe_changed', 'The installed recipe changed. Open the recipe to review its current inputs.', 409);
  }

  // D-222 Slice 3 — a filter submit is narrower than an ordinary owner run.
  // Re-resolve the immutable authored block before ANY overlay or dispatch
  // lowering can affect the request. The caller supplies only its stored hash
  // + section index; fields, hidden definitions, and the allowlist all come
  // from the recipe store.
  // ⛔ CANONICAL FORM, NOT THE AS-SUBMITTED ONE. `recipe` here may still spell
  // its output with the legacy `output.sidebar` alias; `parseRecipe` rewrites
  // that to `output.render` IN PLACE later in the run, on this very object,
  // because the store hands out the reference rather than a copy. Hashing the
  // pre-normalization spelling wrote a `recipe_source_hash` no resume could ever
  // reproduce — the checkpoint guard then read the normalized store recipe,
  // saw a different hash, and refused with "the installed recipe changed while
  // this approval was pending" on a recipe nobody had touched. Both sides must
  // hash the same canonical DEFINITION; only the reader's side was ever able to.
  authoredRecipeHash = hashRecipe(canonicalRecipeDefinition(recipe));
  authoredRecipeSha256 = createHash('sha256').update(canonicalJsonString(canonicalRecipeDefinition(recipe))).digest('hex');
  // D-341 slice B1 — the version as authored, before anything rewrites the recipe for the run:
  // a trigger's pre-approval is matched against the ops its own steps call (`recipeStepOps`).
  const authoredRecipe = recipe;
  if (request.invocation !== undefined) {
    const invocation = request.invocation !== null
      && typeof request.invocation === 'object'
      && !Array.isArray(request.invocation)
      ? request.invocation as unknown as Record<string, unknown>
      : null;
    const source = request.execution_source;
    // The audience half is the SHARED predicate (see `isUnrestrictedLocalOwner`);
    // the `'user'` channel is the extra requirement the SUBMIT path adds, because
    // only that surface renders an interactive filter to submit from.
    if (
      source === undefined
      || source.channel !== 'user'
      || !isUnrestrictedLocalOwner(source, request.contract_snapshot)
    ) {
      throw new RpcError(
        FILTER_INVOCATION_FORBIDDEN,
        'An output filter can be submitted only by the unrestricted local owner.',
        403,
      );
    }
    if (request.recipe !== undefined) {
      throw new RpcError(
        FILTER_INVOCATION_FORBIDDEN,
        'An inline recipe has no stored immutable output section; install it before submitting its filter.',
        403,
      );
    }
    // THREE interactive kinds share this gate, deliberately rather than by
    // copy: an editable `table` submits its rows and a selectable one submits
    // its chosen ids the same way a `filter` submits its values, and the proof
    // is identical — the config came from a section the INSTALLED recipe
    // declares, at a section index whose hash still matches. Duplicating the
    // block is how one of them silently stops checking something the others
    // gained, and D-282 B6 added the third by widening this rather than by
    // writing a fourth copy of the same four checks.
    const kind = invocation?.kind;
    const isTableEdit = kind === 'output.table_edit';
    const isTableSelect = kind === 'output.table_select';
    if (
      invocation === null
      || (kind !== 'output.filter' && !isTableEdit && !isTableSelect)
      || typeof invocation.recipe_hash !== 'string'
      || !Number.isInteger(invocation.section_index)
      || (invocation.section_index as number) < 0
      || invocation.recipe_hash !== authoredRecipeHash
    ) {
      throw new RpcError(
        FILTER_INVOCATION_STALE,
        'This filter view no longer matches the installed recipe. Refresh the result and try again.',
        409,
      );
    }
    const section = recipeOutputSections(recipe)[invocation.section_index as number];
    // ⛔ An editable grid admits the variable it declared `into` plus the ones
    // it declared `hidden` — read off the INSTALLED section, never from the
    // caller. A grid whose section carries no `edit` admits nothing at all, so a
    // section that lost its `edit` between render and submit cannot be submitted
    // to. Widening `hidden` in the recipe therefore widens the boundary only
    // after an install, which is the whole point of reading it from here.
    let allowed: Set<string>;
    if (isTableEdit) {
      if (section === undefined || section.type !== 'table' || section.edit === undefined) {
        throw new RpcError(
          FILTER_INVOCATION_STALE,
          'This editable table no longer exists at the rendered section index. Refresh the result and try again.',
          409,
        );
      }
      allowed = new Set([section.edit.into, ...(section.edit.hidden ?? [])]);
    } else if (isTableSelect) {
      // ⛔ Read off the INSTALLED section, exactly as the grid's is. A section
      // that LOST its `select` between render and submit admits nothing at all,
      // so a bulk action cannot outlive the authoring that offered it — which
      // matters more here than for a grid, because what a selection submits is
      // a set of records something is about to be done TO.
      if (section === undefined || section.type !== 'table' || section.select === undefined) {
        throw new RpcError(
          FILTER_INVOCATION_STALE,
          'This selectable table no longer exists at the rendered section index. Refresh the result and try again.',
          409,
        );
      }
      allowed = new Set([section.select.into, ...(section.select.hidden ?? [])]);
    } else {
      if (section === undefined || section.type !== 'filter') {
        throw new RpcError(
          FILTER_INVOCATION_STALE,
          'This filter block no longer exists at the rendered section index. Refresh the result and try again.',
          409,
        );
      }
      allowed = new Set([...section.fields, ...section.hidden]);
    }
    const rejected = Object.keys(request.config ?? {}).filter((key) => !allowed.has(key));
    if (rejected.length > 0) {
      throw new RpcError(
        FILTER_CONFIG_KEY_NOT_ALLOWED,
        `This filter block does not allow config ${rejected.length === 1 ? 'key' : 'keys'}: ${rejected.join(', ')}.`,
        400,
        undefined,
        {
          rejected: rejected.sort(),
          allowed: [...allowed].sort(),
          section_index: invocation.section_index,
        },
      );
    }
  }

  // Entity-targeting guard (design § 8) — a caller-initiated run of a
  // TARGETED recipe (one that reads a specific record the caller must
  // supply) with no target blocks here, before any binding/gating work:
  // without this it runs on nothing ({{context.entity_id}} resolves
  // undefined). Machine trigger_sources are exempt inside the guard.
  // Preflight RESUMES skip it: the original dispatch already passed, and
  // `buildResumeInputs` rebuilds config from the anchor but does NOT
  // persist caller context — re-guarding would block the approved resume
  // of a context-targeted run.
  if (internal.resume_from === undefined) assertRunTargets(recipe, request);
  if (internal.resume_from === undefined && holdsHiddenNote(request.config)) throw new RpcError('BAD_INPUT', HIDDEN_NOTE_REFUSAL, 400);

  // D-179 P1 / D-319 — standing-dish resolution. A `dish_id` on the request
  // binds the run to a persisted dish: its settings merge UNDER the values
  // given for this run (group ‹ dish ‹ run) BEFORE the dispatch-resolve /
  // held-action identity / audit snapshot all read `request.config`, so
  // every downstream consumer — including the D-177 action-identity hash
  // basis — sees the post-overlay values, and the audit anchor records the
  // settings this run used (a dish's are edited in place).
  // No `dish_id` ⇒ ephemeral dish: an id is derived from the run id for
  // audit attribution only (minted below, next to `run_id`).
  // RESUME runs (`internal.run_id` set — the preflight resumer re-enters
  // under the paused anchor) bind the dish for attribution + continuity
  // ONLY: the anchor's `config_snapshot` already carries the approved
  // post-overlay values, so re-merging a possibly-edited overlay would
  // dispatch values the user never approved. Lookup is best-effort on
  // resume — a dish deleted/disabled mid-pause must not wedge an
  // approved resume (the run degrades to ephemeral attribution).
  let boundDish: Dish | null = null;
  // D-320 §3.4 — the dish's choice of connection and its name, for the run below:
  // the bound dish's, else (a run that names no dish) the main dish's.
  let dishConnections: { readonly choices: Record<string, string>; readonly label: string } | undefined;
  if (request.dish_id !== undefined) {
    if (typeof request.dish_id !== 'string' || request.dish_id.length === 0) {
      throw new RpcError('bad_request', 'dish_id must be a non-empty string', 400);
    }
    const isResume = internal.run_id !== undefined;
    if (!deps.dishStore) {
      if (!isResume) {
        throw new RpcError('not_configured', 'dish dispatch requires a DB-backed server', 501);
      }
    } else {
      const dish = deps.dishStore.get(request.dish_id);
      if (!dish) {
        if (!isResume) {
          throw new RpcError('not_found', `Dish '${request.dish_id}' not found`, 404);
        }
      } else if (dish.recipe_id !== recipe.recipe_id) {
        if (!isResume) {
          throw new RpcError(
            'bad_request',
            `Dish '${dish.dish_id}' instantiates recipe '${dish.recipe_id}', not '${recipe.recipe_id}'`,
            400,
          );
        }
      } else if (!dish.enabled && !isResume
        && runAttentionForTriggerSource(request.trigger_source) === 'unattended') {
        // D-319 — the switch governs what runs ON ITS OWN. A run by hand (the
        // owner, chat, MCP) may run as a dish that is off; a trigger, schedule
        // or timer of a dish switched off may not — their fire-time gates skip
        // first, and this is the backstop.
        throw new RpcError('dish_disabled', `Dish '${dish.dish_id}' is switched off`, 409);
      } else {
        boundDish = dish;
        if (dish.connections !== undefined) {
          dishConnections = { choices: dish.connections, label: dish.name !== '' ? dish.name : dish.dish_id };
        }
        if (!isResume) {
          // D-179 P3 — the group's settings merge under the dish's own.
          const groupOverlay = dish.group_id !== undefined
            ? deps.dishGroupStore?.get(dish.group_id)?.config_overlay ?? {}
            : {};
          if (Object.keys(groupOverlay).length > 0 || Object.keys(dish.config_overlay).length > 0) {
            // D-319 — the values given for this run win: a run by hand as a
            // dish may change a value for that run alone.
            request = {
              ...request,
              config: mergeRecipeConfigLayers({ requested: request.config,
                bound_dish: { config_overlay: dish.config_overlay, group_overlay: groupOverlay } }),
            };
          }
        }
      }
    }
  } else if (deps.dishStore && internal.run_id === undefined) {
    // D-179 / D-319 — a DISHLESS run (chat, MCP, a door, a recipe calling
    // another, a run by hand that picked no dish) takes the settings of the
    // recipe's MAIN dish (`is_default`) as a BASE UNDER its own values
    // (defaults < main dish < request.config). It does not run AS the main
    // dish: attribution stays ephemeral, and the main dish's switch does not
    // gate it.
    const installDish = deps.dishStore
      .listByRecipe(recipe.recipe_id)
      .find((d) => d.is_default);
    if (installDish?.connections !== undefined) {
      dishConnections = {
        choices: installDish.connections,
        label: installDish.name !== '' ? installDish.name : installDish.dish_id,
      };
    }
    if (installDish && Object.keys(installDish.config_overlay).length > 0) {
      request = {
        ...request,
        config: mergeRecipeConfigLayers({ requested: request.config, install: installDish.config_overlay }),
      };
    }
  }

  // The owner's run sends from the only mailbox that can (owner, 2026-10-10:
  // with one, Chat should not have to ask which), and so does a run through a
  // door (owner, 2026-11-03: an AI app's send over MCP was held, approved, and
  // only then failed for want of a mailbox its caller had no way to know). An
  // empty "Send from" is settled HERE, after the dish's settings and before
  // anything reads the config: filled when exactly one mailbox can send,
  // refused otherwise (`mail-senders.ts`), the owner's refusal naming the
  // mailboxes and a door's naming none. So the approval names the mailbox, the
  // anchor records it, and a resume sends from it. A door's send asks by
  // default (its contract's ceiling holds a write; the owner may raise it), and
  // with a second mailbox it is refused, never guessed. An automation's run is
  // unchanged: a headless sender that floated to whichever one mailbox existed
  // would move when a second connects, the connection pick's rule. A resumed
  // run (`internal.run_id`) carries its approved config, so it is not settled
  // again.
  const senderAudience = mailSenderAudienceOf(request.execution_source);
  if (
    internal.run_id === undefined
    && senderAudience !== undefined
    && deps.listSendCapableMailboxes !== undefined
  ) {
    const senderSettings = mailSenderSettings(recipe);
    if (senderSettings.size > 0) {
      const config = request.config ?? {};
      const settled = settleMailSenders(recipe, config, senderSettings, deps.listSendCapableMailboxes(), senderAudience);
      if (settled !== config) request = { ...request, config: settled };
    }
  }

  // D-319 amendment (owner, 2026-10-11): "scheduled runs should require the
  // necessary fields for any recipes to run properly". A run that starts on its
  // own (a schedule, a trigger, the auto-run timer, a webhook) has nobody to ask,
  // and nothing above fills anything for it, so it is refused before its first
  // step when its settings leave empty one the recipe needs
  // (`missingUnattendedSettings`), naming them. Before, it ran with the setting
  // undefined and failed wherever the recipe first needed it — a send, after
  // drafting. A run by hand is unchanged; a resumed run carries the settings it
  // was approved with.
  if (internal.run_id === undefined && runAttentionForTriggerSource(request.trigger_source) === 'unattended') {
    refuseImport(recipe);
    const missing = missingUnattendedSettings(recipe, request.config ?? {});
    if (missing.length > 0) {
      const dishName = boundDish !== null ? (boundDish.name !== '' ? boundDish.name : boundDish.dish_id) : undefined;
      const recipeName = recipe.metadata?.name ?? recipe.recipe_id;
      throw new RpcError(
        'dish_settings_missing',
        `"${recipeName}" runs on its own here, so it needs ${describeMissingUnattended(missing)} filled in. `
          + `Fill ${missing.length === 1 ? 'it' : 'them'} in the settings of ${dishName !== undefined ? `"${dishName}"` : 'its main dish'}.`,
        409,
        undefined,
        { missing: missing.map((setting) => setting.key), ...(boundDish !== null ? { dish_id: boundDish.dish_id } : {}) },
      );
    }
  }

  // R2 dispatch (internal design notes
  // §3) — a canonical op-step (e.g. `deal.search`) resolves to a concrete vendor binding
  // AT DISPATCH, from the connection the run supplies (its `type:'connection'` variable in
  // `config`), reusing the install-time resolver. This relocates the R1 install-bake to run
  // time so one canonical recipe stays portable instead of being copied per vendor. The
  // engine has no op→ingredient path, so an unresolved op-step must never reach it:
  // FAIL-CLOSED — a recipe with no canonical op-step passes through untouched; one that
  // can't bind (no connection variable / no bound catalog) is rejected here with the
  // precise reason. Inline + persisted recipes flow through the same resolve.
  //
  // Pick-resolution layer (doc §4 close-out) on the ONE actionable failure shape — an
  // UNBOUND slot variable. Candidates = enrolled profiles whose stamped catalog can serve
  // every canonical op the slot declares (tier-1 op-set check; the full resolve below
  // stays the enforcement). Then, per the run's `execution_source`:
  //   - interactive (actor `user_self` / `contracted_user`), 1 candidate → AUTO-BIND it
  //     and resolve again (§1.3 — "the single-target case is N=1"). Authorization-neutral
  //     by construction: the request keeps its ORIGINAL `execution_source` (+ contract
  //     snapshot), so the policy/contract gates run exactly as if the caller had supplied
  //     the binding itself — which it always could (config is caller-writable).
  //   - `user_self`, >1 candidate → raise ONE `gateway.pick` ask (when the notifier is
  //     wired and the request carries no vault/context overrides, which an ask payload
  //     cannot faithfully persist) and throw the typed `connection_pick_required` with
  //     the candidate names — the answer dispatches a FRESH gated run with the binding
  //     merged (re-run, never resume), and the caller can equally re-run with
  //     `config.<var>` itself.
  //   - `contracted_user`, >1 candidate → the typed `connection_pick_required` WITHOUT
  //     candidates and WITHOUT an ask (codex HIGH fold). The ask + the re-run dispatch
  //     under the owner's `user_self` authority — a contract-restricted agent must never
  //     convert "I lack a binding" into an owner-authority run via the owner's routine
  //     disambiguation click (confused deputy), and enrolled connection names are
  //     owner-surface information, not pre-gate disclosure to a contracted caller. The
  //     agent asks ITS principal in-channel and re-runs with `config.<var>`.
  //   - system / anonymous / unattributed: NEVER ask, NEVER auto-bind — throw the typed
  //     `connection_target_unpinned` (the v3 spec §9 pinned-target rule:
  //     targeted-without-a-target → block). A headless binding that floated to whichever
  //     single candidate existed would silently retarget when a second connection
  //     enrolls; pinning keeps automation deterministic over time.
  // A multi-slot recipe converges iteratively — each auto-bind pass or answered ask binds
  // ONE variable; the loop is bounded by the recipe's slot count (`boundVars` guard).
  //
  // D-182 §10 step 8 / R1 — kernel canonical runnability, BEFORE the dispatch /
  // pick-resolution loop. This is the COARSE "is the convention's family bound at
  // all" gate; it composes with — never replaces — the precise per-op pick layer
  // below (a bound family still goes through candidate derivation / auto-bind /
  // pick). When NO vendor in the op's family is bound, the verb-split decides:
  //   - read / search  → the op-step is rewritten to an empty result (the recipe
  //     CONTINUES — downstream-safe) + a pre-run warning surfaced to the owner;
  //   - create / update / delete → fail closed pre-run (a write must never
  //     silently no-op a side effect because no provider is bound).
  // Keyed on the `core.crm.*`/`core.acct.*` form only (`kernelOpRunnability`
  // returns null for a bare `deal.search` / Tier-P op), so the legacy bare-form
  // dispatch + the pick-resolution seal below are untouched. INERT unless the
  // recipe carries a canonical-convention op-step whose family is unbound.
  let runnabilityWarnings: string[] = [];
  {
    const r1 = applyKernelOpRunnability(
      recipe,
      deriveBoundConventionFamilies(
        deps.connectionStore,
        // The LIVE merged registry (built-ins + installed pack-composition vendors)
        // so a connected `acct` vendor (QuickBooks/Xero) or a 3rd-party CRM pack
        // vendor binds its family. Absent store → built-ins only (the fail-safe).
        liveVendorRegistry(deps.localManifestStore),
      ),
    );
    if (!r1.ok) {
      throw new RpcError(
        'connection_required',
        `Recipe '${recipe.recipe_id}' cannot run — ${r1.blocked
          .map((b) => `${b.op}: ${b.warning}`)
          .join(' ')}`,
        400,
        undefined,
        { blocked_ops: r1.blocked.map((b) => b.op) },
      );
    }
    recipe = r1.recipe;
    if (r1.warnings.length > 0) runnabilityWarnings = r1.warnings.map((w) => w.warning);
  }
  // D-320 §3.5 — the run's own choice of connection, by slot; for a recipe that
  // another calls, the caller's settled one (`internal.inherited_connections`).
  // A resumed run carries the values its paused record holds, so nothing is
  // applied to it again. See `run-connection-choice.ts`.
  const connectionChoices = internal.run_id !== undefined
    ? undefined
    : internal.inherited_connections !== undefined
      ? { ...internal.inherited_connections }
      : readConnectionChoices(request.connections);
  const inheritedChoices = internal.inherited_connections !== undefined;
  // D-320 §3.4 — the dish's choice, under the run's: a slot the run (or the run
  // that called it) chooses for is left to that. Not on a resumed run either.
  // D-320 phase 3 (3b) — a webhook or public-form run carries its main dish's choice
  // itself (`internal.dish_connections`): its `run_id` skips the main dish above.
  const dishChoiceSource = internal.resume_from === undefined && internal.dish_connections !== undefined
    ? internal.dish_connections
    : internal.run_id !== undefined ? undefined : dishConnections;
  const dishChoices = ((): Record<string, string> | undefined => {
    if (dishChoiceSource === undefined) return undefined;
    const rest = Object.fromEntries(Object.entries(dishChoiceSource.choices)
      .filter(([slot]) => connectionChoices?.[slot] === undefined));
    return Object.keys(rest).length > 0 ? rest : undefined;
  })();
  const dishChoiceLabel = dishChoiceSource?.label;
  // A refusal names the list to the owner only (ruling 12).
  const connectionChoiceOwner = request.execution_source?.actor === 'user_self';
  const connectionDisplayName = (name: string): string | undefined =>
    deps.connectionStore?.get('api', name)?.display_name;
  // D-321 P2 — a pack's name, and the vendor its requirement names with what to
  // call the sign-in (as the Access tab names it): where the owner sets one up.
  const packNameOf = (pack_slug: string): string | undefined => {
    const name = (deps.packManifestOf ?? bundledPackManifestOf)(pack_slug)?.name;
    return typeof name === 'string' && name.trim() !== '' ? name : undefined;
  };
  const slotSignIn = (pack_slug: string, slot: string): { vendor?: string; label: string } => {
    const vendor = requirementVendor((deps.packManifestOf ?? bundledPackManifestOf)(pack_slug));
    const name = packNameOf(pack_slug);
    return {
      ...(vendor !== undefined ? { vendor } : {}),
      label: signInLabel(vendor, slot, name !== undefined ? [name] : []),
    };
  };
  // D-320 phase 3 (3d) — each vendor-neutral family's setting, for
  // `context.connections` below (the steps are lowered by then).
  let vendorNeutralFamilies: Readonly<Record<string, string>> = {};
  // D-320 ruling 20 — and the connections each setting's fanned-out searches read.
  let fannedOut: Readonly<Record<string, readonly string[]>> = {};
  // D-320 ruling 20g — the steps that follow their record's connection at the call,
  // and each such call that went through (its catalog and connection), for the
  // run's record of the connections it used.
  let recordFollowers: ReadonlySet<string> = new Set();
  const followedCalls: Array<{ catalog: string; connection_name: string }> = [];
  // The run's record of its connections, with each one a followed call used added
  // under its catalog's slot, as a settled step's is named (`catalogSlotsFrom`).
  const withFollowedCalls = (
    used: readonly ConnectionUsed[],
    calls: ReadonlyArray<{ catalog: string; connection_name: string }>,
  ): ConnectionUsed[] => {
    if (calls.length === 0 || deps.contractScan === undefined) return [...used];
    const catalogs = [...new Set(calls.map((call) => call.catalog))];
    const slotOf = catalogSlotsFrom(
      bindingsForCatalogs(deps.contractScan, catalogs),
      catalogs,
      deps.packManifestOf ?? bundledPackManifestOf,
      runPackOps,
    );
    const out = [...used];
    const seen = new Set(out.map((entry) => `${entry.slot}\u0000${entry.connection_name}`));
    for (const { catalog, connection_name } of calls) {
      const slot = slotOf.get(catalog) ?? catalog;
      if (seen.has(`${slot}\u0000${connection_name}`)) continue;
      seen.add(`${slot}\u0000${connection_name}`);
      out.push({ slot, connection_name });
    }
    return out.sort((a, b) =>
      a.slot === b.slot ? a.connection_name.localeCompare(b.connection_name) : a.slot.localeCompare(b.slot));
  };
  // The installed packs' catalogs, for the slots read once the steps resolve.
  let runPackOps: PackOpResolution | undefined;
  {
    const profiles = deps.connectionOperationProfiles;
    // D-320 ruling 20e — each catalog's vendor and the registry canonical fields map
    // through, the installed compositions included, so an accounting connection
    // (QuickBooks, Xero) serves the `acct` family as a CRM's serves `crm`.
    const catalogVendors = liveCatalogVendors(deps.localManifestStore);
    let effectiveConfig: Record<string, unknown> = request.config ?? {};
    let autoBound = false;
    const boundVars = new Set<string>();
    // D-182 Slice 4 — the Tier-P `pack_ref → catalog` map a recipe's
    // `<publisher>.<pack>.<op>` op-steps lower against at dispatch (and the pick
    // walk), built once from the installed-pack inventory (`contractScan`) + the
    // live manifest registry. Absent contract scan (db-less / unit) ⇒ undefined ⇒
    // the empty-map fallback (a kernel-only recipe still lowers; a Tier-P op fails
    // closed). INERT on the current corpus (no two-tier op ids until the rewrite).
    //
    // By design the map is the WHOLE installed-pack universe, NOT filtered by the
    // run recipe's `depends_on`: `depends_on` is an INSTALL/AUTHORING-time
    // declared-dependency-cover concern (the §9 Compose validator), not a runtime
    // gate — at dispatch a Tier-P op resolves iff its pack is installed, and the
    // Gateway still enforces grants/reachability per op. So an inline (chat-/door-
    // authored, never-installed) recipe whose op names an installed pack lowers
    // even with no `depends_on` — equivalent to the caller having declared it; the
    // authorization boundary is unchanged.
    const packOpResolution =
      deps.contractScan !== undefined
        ? buildPackOpResolution(
            () => deps.contractScan!('installed_pack', []),
            (slug) => deps.executorConfig.manifests.get(slug),
          )
        : undefined;
    runPackOps = packOpResolution;
    // D-320 phase 3 (3a) — a step that names no connection signs in through its
    // slot: the run's copy of the recipe gives it the setting for that slot
    // (`slot-settings.ts`), so everything below treats it as a step whose setting
    // is empty: the choices, the pick layer, the pack's default and the record.
    const slotSettings = withSlotSettings(recipe, {
      ...(packOpResolution !== undefined ? { packs: packOpResolution } : {}),
      signInOf: catalogSignInReader({
        ...(deps.contractScan !== undefined ? { bindingsOf: catalogBindingsOf(deps.contractScan) } : {}),
        ...(packOpResolution !== undefined ? { packs: packOpResolution } : {}),
        packManifestOf: deps.packManifestOf ?? bundledPackManifestOf,
      }),
    });
    recipe = slotSettings.recipe;
    vendorNeutralFamilies = vendorNeutralSettings(recipe);
    // D-320 phase 3 (3c, ruling 18) — a value still given under a connection
    // setting's old name (`metadata.retired_connections`), by a dish saved before or
    // an AI client holding an old tool list, is its slot's setting's value. One the
    // caller gave stays the caller's own, so a dish's choice still yields to it.
    {
      const carry = carryRetiredConnections(recipe, effectiveConfig, slotSettings.bySlot);
      if (carry.config !== effectiveConfig) {
        effectiveConfig = { ...carry.config };
        request = { ...request, config: effectiveConfig };
        const fromCaller = Object.entries(carry.carried)
          .filter(([old]) => customerUsageCallerRootKeys.config.has(old))
          .map(([, setting]) => setting);
        if (fromCaller.length > 0) {
          customerUsageCallerRootKeys = {
            ...customerUsageCallerRootKeys,
            config: new Set([...customerUsageCallerRootKeys.config, ...fromCaller]),
          };
        }
      }
    }
    // D-320 §3.5 — apply the choice BEFORE dispatch resolves the steps, so every
    // later reader sees it: the resolve, the pick layer and the ask it raises
    // (whose answer re-runs with this config), the default fill, the snapshots.
    // Each chosen connection is written into the settings its slot's steps read,
    // over the dish's value. Checked once more once the steps are resolved.
    // D-320 §3.4 — the dish's own choice goes first, under the run's.
    if (connectionChoices !== undefined || dishChoices !== undefined) {
      if (deps.contractScan === undefined || profiles === undefined) {
        throw new RpcError(
          'not_configured',
          "Choosing a run's connection needs a server that keeps its packs' connections.",
          501,
        );
      }
      // A pack-named op-step (`<publisher>.<pack>.<op>`) names its catalog, so it
      // is lowered here to read it; a vendor-neutral one (`core.crm.*`) names none
      // until a connection is given, and is bound below by what it can serve.
      let lowered: RecipeDefinition | undefined;
      try {
        lowered = lowerOpStepRecipe(recipe, packOpResolution ?? new Map());
      } catch (e) {
        if (!(e instanceof CanonicalOpResolutionError)) throw e;
        lowered = undefined; // the resolve below reports it
      }
      const steps = lowered !== undefined ? connectionSteps(lowered) : [];
      const catalogs = [...new Set(steps.map((step) => step.catalog))];
      const bindings = bindingsForCatalogs(deps.contractScan, catalogs);
      const slots = runConnectionSlots(
        steps,
        catalogSlotsFrom(bindings, catalogs, deps.packManifestOf ?? bundledPackManifestOf, packOpResolution),
      );
      const enrolled = new Set(profiles.list().map(([name]) => name));
      const forRecipe = recipe;
      const vendorNeutral = canonicalSlotVariables(recipe, packOpResolution);
      const candidatesFor = (variable: string): string[] => derivePickCandidates(forRecipe, variable, {
        profiles,
        manifests: deps.executorConfig.manifests,
        packs: packOpResolution,
        vendors: catalogVendors,
      }).candidates.map((candidate) => candidate.connection_name);
      const choose = (
        choices: Readonly<Record<string, string>>,
        config: Record<string, unknown>,
        dish: string | undefined,
      ) => {
        const bySlot = applyConnectionChoices({
          recipe_id: forRecipe.recipe_id,
          slots,
          choices,
          inherited: dish === undefined && inheritedChoices,
          config,
          callerKeys: customerUsageCallerRootKeys.config,
          bindings,
          enrolled,
          owner: connectionChoiceOwner,
          displayName: connectionDisplayName,
          ...(dish !== undefined ? { dish } : {}),
        });
        const byVendor = chooseForVendorNeutral({
          recipe_id: forRecipe.recipe_id,
          variables: vendorNeutral,
          choices: Object.fromEntries(
            Object.entries(choices).filter(([slot]) => !bySlot.applied.includes(slot)),
          ),
          config: bySlot.config,
          callerKeys: customerUsageCallerRootKeys.config,
          candidatesFor,
          ...(dish !== undefined ? { yieldToCaller: true } : {}),
        });
        return { config: byVendor.config, applied: [...bySlot.applied, ...byVendor.applied] };
      };
      let config = effectiveConfig;
      let applied = false;
      if (dishChoices !== undefined) {
        const byDish = choose(dishChoices, config, dishChoiceLabel);
        config = byDish.config;
        applied = byDish.applied.length > 0;
      }
      if (connectionChoices !== undefined) {
        const byRun = choose(connectionChoices, config, undefined);
        // A choice nothing could take is refused here, before the pick layer asks
        // about it or a dish's value stands in for it.
        assertChoicesPlaced({
          recipe_id: recipe.recipe_id,
          choices: connectionChoices,
          inherited: inheritedChoices,
          placed: byRun.applied,
          slots,
          ...(vendorNeutral.length > 0
            ? { vendorNeutralCandidates: [...new Set(vendorNeutral.flatMap(candidatesFor))].sort() }
            : {}),
          owner: connectionChoiceOwner,
          displayName: connectionDisplayName,
        });
        config = byRun.config;
        applied = applied || byRun.applied.length > 0;
      }
      if (applied) {
        effectiveConfig = config;
        autoBound = true;
      }
    }
    // D-320 ruling 20 — the settings someone chose: the caller's own values, the
    // dish's, and the run's or the dish's connection choices. Taken once, here,
    // before anything fills a setting the run settles itself.
    const chosenSettings = chosenSlots(effectiveConfig);
    // D-320 ruling 20 — a vendor-neutral search whose setting nobody chose reads
    // every connection that can serve it and that this run may use (a contract
    // covers only its own), but for a vendor whose slot a choice gave a connection,
    // only that one. The pick loop below binds settings and resolves again, and a
    // search must not stop fanning out because another step's setting was bound.
    const fanout = profiles === undefined ? undefined : {
      servingConnections: servingConnectionsFor({
        profiles,
        manifests: deps.executorConfig.manifests,
        vendors: catalogVendors,
        ...(request.execution_source !== undefined && deps.contractOverlay !== undefined
          ? { admits: (name: string) => deps.contractOverlay!.admitsConnection(request.execution_source!, name) }
          : {}),
        slotChoices: { ...(dishChoices ?? {}), ...(connectionChoices ?? {}) },
        ...(deps.contractScan !== undefined
          ? {
              slotOfCatalog: (catalog: string) => catalogSlotsFrom(
                bindingsForCatalogs(deps.contractScan!, [catalog]),
                [catalog],
                deps.packManifestOf ?? bundledPackManifestOf,
                packOpResolution,
              ).get(catalog) ?? catalog,
            }
          : {}),
      }),
      explicit: chosenSettings,
    };
    // D-320 ruling 20d — a step on one record runs on the connection its record's id
    // names, when nobody chose its setting and the id is known before the run
    // (`record-connection-settle.ts`). Before the pack's default and the pick layer,
    // which then find the setting given. A chosen setting is left alone, and the
    // gateway refuses a record from another connection (D-254 cell B).
    {
      const byRecord = settingsFromRecordIds(
        recipe,
        { config: effectiveConfig, context: request.context, explicit: chosenSettings },
        {
          manifests: deps.executorConfig.manifests,
          packs: packOpResolution,
          isSetUp: (name) => profiles?.get(name) != null,
        },
      );
      if (Object.keys(byRecord).length > 0) {
        effectiveConfig = { ...effectiveConfig, ...byRecord };
        autoBound = true;
      }
    }
    let dispatchResolve = resolveCanonicalRecipeForDispatch(recipe, {
      profiles: profiles ?? { get: () => null },
      manifests: deps.executorConfig.manifests,
      config: effectiveConfig,
      packs: packOpResolution,
      vendors: catalogVendors,
      fanout,
    });
    /** One unbound connection slot → bind it, ask, or refuse (doc §4 close-out).
     *  Shared by canonical op-steps and concrete catalog steps, so both follow
     *  one rule. Returns the connection to bind, or null when no enrolled
     *  connection can serve the slot (the caller keeps its own failure). */
    const settleUnboundSlot = async (
      forRecipe: RecipeDefinition,
      variable: string,
      candidates: readonly PickCandidate[],
      operations: readonly string[],
    ): Promise<string | null> => {
      const src = request.execution_source;
      const ownerRun = src !== undefined && src.actor === 'user_self';
      const contractedRun = src !== undefined && src.actor === 'contracted_user';

      if (!ownerRun && !contractedRun && candidates.length > 0) {
        // Enrolled connection names are owner-surface information — a
        // webhook / reception error can flow to an EXTERNAL caller, so
        // no non-owner path ever lists them (codex HIGH fold, widened).
        const channel = src !== undefined ? `'${src.channel}' channel` : 'unattributed';
        throw new RpcError(
          'connection_target_unpinned',
          `Recipe '${forRecipe.recipe_id}' needs a connection for '${variable}', and this run has no one to ask which (${channel}). Choose a default connection on its pack's Access tab, or a connection for the dish it runs.`,
          400,
          undefined,
          { variable },
        );
      }
      if ((ownerRun || contractedRun) && candidates.length === 1) {
        // Authorization-neutral: the request keeps its ORIGINAL
        // execution_source (+ contract snapshot), so the policy/contract
        // gates run exactly as if the caller had supplied the binding —
        // which it always could (config is caller-writable).
        return candidates[0]!.connection_name;
      }
      if (contractedRun && candidates.length > 1) {
        // Codex HIGH fold — no ask, no candidate names for a contracted
        // caller: the ask's answer dispatches under the OWNER's authority,
        // so a contract-restricted agent must never convert "I lack a
        // binding" into an owner-authority run via the owner's routine
        // disambiguation click (confused deputy). The agent asks ITS
        // principal in-channel and re-runs with the binding.
        throw new RpcError(
          'connection_pick_required',
          `Recipe '${forRecipe.recipe_id}' needs a connection for '${variable}' and more than one enrolled connection can serve it. Ask the user which connection to use, then re-run with config.${variable} set to its name.`,
          400,
          undefined,
          { variable },
        );
      }
      if (ownerRun && candidates.length > 1) {
        const candidateNames = candidates.map((c) => c.connection_name);
        let askId: string | undefined;
        if (
          deps.pickNotifier !== undefined
          && request.vault === undefined
          && request.context === undefined
        ) {
          try {
            const askInput = buildPickAskInputForSlot({
              recipe: forRecipe,
              byId: request.recipe === undefined,
              variable,
              config: effectiveConfig,
              candidates,
              operations,
            });
            askId = (await raisePickAsk(deps.pickNotifier, askInput)).ask_id;
          } catch (e) {
            // Best-effort raise — the typed error below still carries the
            // candidates, so the caller can re-run with a binding.
            console.warn(
              `[pick] failed to raise pick ask for '${variable}': `
                + (e instanceof Error ? e.message : String(e)),
            );
          }
        }
        throw new RpcError(
          'connection_pick_required',
          `Recipe '${forRecipe.recipe_id}' needs a connection for '${variable}' and ${candidates.length} can serve it: ${candidateNames.join(', ')}. Re-run with config.${variable} set to one of them${askId !== undefined ? ', or answer the pick request that was just raised' : ''}.`,
          400,
          undefined,
          {
            variable,
            candidates: candidateNames,
            ...(askId !== undefined ? { ask_id: askId } : {}),
          },
        );
      }
      return null;
    };
    // D-320 ruling 20g — settings left to their records (see the loop).
    const recordRouted = new Map<string, string>();
    while (
      !dispatchResolve.ok
      && dispatchResolve.unbound_slot !== undefined
      && profiles !== undefined
    ) {
      const { variable } = dispatchResolve.unbound_slot;
      if (boundVars.has(variable)) break; // defensive: never loop on one slot
      const { candidates, operations } = derivePickCandidates(recipe, variable, {
        profiles,
        manifests: deps.executorConfig.manifests,
        packs: packOpResolution,
        vendors: catalogVendors,
      });
      // D-320 ruling 20g — steps that act only on records whose `target_id` the run
      // produces mid-run need no connection of their own: each call takes its
      // record's. Where the run would ask which or refuse, it leaves the setting to
      // them instead (one connection of one's own still binds, as before).
      const actor = request.execution_source?.actor;
      const routedBy = recordRoutedConnection(recipe, variable, candidates, packOpResolution);
      if (routedBy !== undefined
        && !((actor === 'user_self' || actor === 'contracted_user') && candidates.length === 1)) {
        recordRouted.set(variable, routedBy);
        boundVars.add(variable);
        dispatchResolve = resolveCanonicalRecipeForDispatch(recipe, {
          profiles,
          manifests: deps.executorConfig.manifests,
          config: effectiveConfig,
          packs: packOpResolution,
          vendors: catalogVendors,
          recordRouted,
          fanout,
        });
        continue;
      }
      const bound = await settleUnboundSlot(recipe, variable, candidates, operations);
      if (bound === null) break; // 0 candidates — the generic resolve failure below owns the message
      boundVars.add(variable);
      autoBound = true;
      effectiveConfig = { ...effectiveConfig, [variable]: bound };
      dispatchResolve = resolveCanonicalRecipeForDispatch(recipe, {
        profiles,
        manifests: deps.executorConfig.manifests,
        config: effectiveConfig,
        packs: packOpResolution,
        vendors: catalogVendors,
        recordRouted,
        fanout,
      });
    }
    if (!dispatchResolve.ok) {
      // A recipe naming a pack that is not installed is the COMMON reason this
      // resolve fails, and it is the one with an action attached: install the
      // pack. Surfacing it as the generic `bad_request` below buries the answer
      // in prose a surface cannot act on — the pack slug ends up inside a
      // sentence, so an install offer would have to parse an error message to
      // find what to install.
      //
      // Typed instead, with the packs as DATA. `missing_packs` is the same list
      // the uninstall disclosure and the scheduler gate compute
      // (`missingPackDependencies`), so all three name the same packs — a user
      // told "install officecli" here must not be told something else there.
      //
      // ⚠ ALL of them, not the first. The lowering throws on whichever op-step
      // it reaches first, so its message names one pack; a caller who installs
      // that and re-runs would then be told about the next. `depends_on` has the
      // complete list up front, which is what makes a single offer possible.
      const missingPacks = packOpResolution !== undefined
        ? missingPackDependencies(recipe, packOpResolution)
        : [];
      if (missingPacks.length > 0) {
        throw new RpcError(
          'pack_not_installed',
          `Recipe '${recipe.recipe_id}' needs ${missingPacks.length === 1 ? 'a pack' : 'packs'} that ${missingPacks.length === 1 ? 'is' : 'are'} not installed: ${missingPacks.join(', ')}. Install ${missingPacks.length === 1 ? 'it' : 'them'} and run again.`,
          400,
          undefined,
          { missing_packs: missingPacks },
        );
      }
      throw new RpcError(
        'bad_request',
        dispatchResolve.whole
          ? `This recipe can't run: ${dispatchResolve.reason}`
          : `Recipe contains a canonical op-step (e.g. "deal.search") that could not be resolved at dispatch: ${dispatchResolve.reason}. Install it into a CRM-conformant pack, or supply its connection at run.`,
        400,
      );
    }
    recipe = dispatchResolve.recipe;
    // D-320 ruling 20 — each leg of a fanned-out search signs in through a setting
    // the run's copy declares with its connection as the default, which is where the
    // run reads it from (a pre-approved run also has it in the config it reviewed).
    fannedOut = dispatchResolve.fanned_out ?? {};
    // D-320 phase 1 — a pack holds its connections. An empty setting takes the
    // one connection the packs owning the step's catalogs are bound to, BEFORE
    // the pick layer: with the pack's answer in hand, a run neither asks, nor is
    // refused, nor binds a connection that is merely capable (maybe another
    // account). A value the dish or the run gives still wins: only an unbound
    // slot reaches here.
    // - Every run gets it, headless included (spec §3.3, "background runs always
    //   get an answer"). The pinned-target rule refused headless runs because a
    //   floating binding would move when a second connection enrolled; this one
    //   does not float. Enrolling or user-granting a connection adds none to a
    //   pack's list; only installing or updating a pack changes it.
    // - The list is the pack's BINDINGS (`connectionsBoundToCatalogs`), which every
    //   install with a connection writes. Grants only for packs declaring grant
    //   defaults, so they left the Wise suite and most families with no list.
    // - Two or more on the list: the packs' STORED DEFAULT decides (D-320 slice 2b,
    //   `pack_connection_default`), when every pack holding these catalogs names the
    //   same connection and it serves every catalog the slot fetches from. Anything
    //   else is no answer, and the pick layer asks, as before.
    // - Only an enrolled connection counts (one with an operation profile). A pack
    //   installed with no chosen connection is bound to the authored literal,
    //   which may name nothing.
    // - Authorization-neutral, like the pick layer's own bind: the request keeps
    //   its execution_source, and the gateway checks the grants as it always does.
    //   A step the pack is not granted for is refused there, with the reason.
    // The rule a door follows too (`settleDoorConnections`) and the Access tab's
    // Default badge shows (`effectiveSlotDefault`). A pack signing in through
    // another pack's connections reads its HOLDER's default (ruling 9).
    const packConnectionFor = (slot: ConcreteConnectionSlot): string | undefined => {
      if (deps.contractScan === undefined || profiles === undefined) return undefined;
      return effectiveSlotDefault(
        deps.contractScan,
        slot.catalogs,
        bindingsForCatalogs(deps.contractScan, slot.catalogs),
        carriersOf(profiles.list(), ...slot.catalogs),
      );
    };
    // The same rule for CONCRETE steps: a catalog fetch whose connection is
    // `{{config.<var>}}` with that setting empty (an install-resolved canonical
    // op, or any vendor catalog recipe). With no capable connection enrolled,
    // nothing changes and the gateway reports it as before.
    if (profiles !== undefined) {
      for (const slot of unboundConcreteConnectionSlots(recipe, effectiveConfig)) {
        if (boundVars.has(slot.variable)) continue;
        const bound = packConnectionFor(slot) ?? await settleUnboundSlot(
          recipe,
          slot.variable,
          concreteSlotCandidates(slot, profiles),
          slot.operations,
        );
        if (bound === null) continue;
        boundVars.add(slot.variable);
        autoBound = true;
        effectiveConfig = { ...effectiveConfig, [slot.variable]: bound };
      }
    }
    // D-320 ruling 20g — each record step whose setting nobody chose follows its
    // record's connection at the call, as the engine reads the mark.
    {
      const followers = markRecordFollowers(recipe, chosenSettings, { manifests: deps.executorConfig.manifests });
      recipe = followers.recipe;
      recordFollowers = followers.marked;
    }
    if (autoBound) {
      // The engine re-resolves each op-step's `{{config.<var>}}` at execute,
      // and the held-action identity + audit snapshots read `request.config`
      // — every downstream consumer must see the auto-bound binding.
      request = { ...request, config: effectiveConfig };
    }
  }

  // D-320 §3.5 — with the steps resolved: every chosen slot must be one the run
  // signs in through (a vendor-neutral op-step's slot is known only now), and the
  // connection each slot settled on goes on the run's record and to a recipe this
  // run calls (`localRecipeInvoker`).
  let connectionsUsed: ConnectionUsed[] = [];
  // D-321 P2 / C2 — the run's slots and the bindings read for them, kept for what a
  // failed step needed (`run_needs`, below).
  let runSlots: readonly RunConnectionSlot[] = [];
  let runBindings: ReturnType<typeof bindingsForCatalogs> = [];
  {
    const steps = connectionSteps(recipe);
    const catalogs = [...new Set(steps.map((step) => step.catalog))];
    const bindings = deps.contractScan !== undefined && catalogs.length > 0
      ? bindingsForCatalogs(deps.contractScan, catalogs)
      : [];
    const slots = runConnectionSlots(
      steps,
      catalogSlotsFrom(bindings, catalogs, deps.packManifestOf ?? bundledPackManifestOf, runPackOps),
    );
    runSlots = slots;
    runBindings = bindings;
    // Read only for a run with a choice to check: a run with none never asks.
    const enrolled = (): Set<string> =>
      new Set((deps.connectionOperationProfiles?.list() ?? []).map(([name]) => name));
    if (connectionChoices !== undefined) {
      assertChoicesHeld({
        recipe_id: recipe.recipe_id,
        slots,
        choices: connectionChoices,
        inherited: inheritedChoices,
        families: vendorNeutralFamilies,
        config: request.config ?? {},
        variables: recipe.variables,
        bindings,
        enrolled: enrolled(),
        owner: connectionChoiceOwner,
        displayName: connectionDisplayName,
      });
    }
    // D-320 §3.4 — the dish's choice holds too, except where the run's own values
    // gave the setting (they win) or the run no longer uses its slot.
    if (dishChoices !== undefined) {
      const config = request.config ?? {};
      assertChoicesHeld({
        recipe_id: recipe.recipe_id,
        slots,
        choices: dishChoices,
        inherited: false,
        families: vendorNeutralFamilies,
        dish: dishChoiceLabel ?? '',
        exempt: new Set([...customerUsageCallerRootKeys.config].filter((key) => {
          const value = config[key];
          return typeof value === 'string' && value.trim() !== '';
        })),
        config,
        variables: recipe.variables,
        bindings,
        enrolled: enrolled(),
        owner: connectionChoiceOwner,
        displayName: connectionDisplayName,
      });
    }
    if (deps.contractScan !== undefined) {
      connectionsUsed = settledConnections(slots, request.config ?? {}, recipe.variables);
      internal.import_part?.settled({ connections: connectionsUsed, config: request.config ?? {} });
      assertListedConnectionsSetUp({
        recipe_id: recipe.recipe_id,
        slots,
        used: connectionsUsed,
        bindings,
        enrolled: (slot) => carriersOf(deps.connectionOperationProfiles?.list() ?? [], ...slot.catalogs),
        isTaken: (name) => (deps.connectionStore?.get('api', name) ?? null) !== null,
        owner: connectionChoiceOwner,
        // D-321 P2 — where the owner's refusal says to set one up.
        signInOf: slotSignIn,
      });
    }
  }

  // D-346 A — a step that always runs and launches a program the server cannot
  // find would stop the run there, after every step before it ran. Refused here
  // instead, before any step (prefetch included), whoever started the run: each
  // program and its pack go as data (`missing_programs`, the shape a step that
  // stopped on its program has) beside a sentence a model or a log can read.
  if (deps.programPresence !== undefined) {
    const missingPrograms = missingProgramsOf({
      recipe,
      autoRunTick: request.trigger_source === 'auto_run',
      manifestOf: (catalog) => deps.executorConfig.manifests.get(catalog),
      isPresent: deps.programPresence,
      packOfCatalog: (catalog) => installedPackOf(runPackOps, catalog),
      packNameOf,
    });
    if (missingPrograms.length > 0) {
      throw new RpcError(
        PROGRAM_NOT_INSTALLED,
        missingProgramsMessage(recipe.metadata?.name ?? recipe.recipe_id, missingPrograms),
        400,
        undefined,
        { missing_programs: missingPrograms },
      );
    }
  }

  // § 7 auto-PII — alias classified PII before model egress (llm.pii_fields
  // injection + pii-protect/pii-restore bracket synthesis, verification-
  // gated; see auto-pii-apply.ts). Sits AFTER the dispatch-resolve (the
  // trace classifies the concrete vendor steps that will actually run) and
  // BEFORE every downstream reader of the step list — held-action identity,
  // provenance insight, session-grant hash, open-projection walk, and the
  // engine all see the one protected shape. Deterministic, so resumes and
  // re-sends hash identically.
  recipe = applyAutoPiiForExecution(recipe);

  // Build vault: base (file + env) + request overrides
  const vault = mergeVault(deps.baseVault, {}, request.vault);
  // D-302 — a value still saved for a variable the recipe RETIRED is dropped
  // here, before the boundary below would refuse it, and on `request` itself so
  // every later reader (snapshots, held-action identity) sees the same config.
  // See `withoutRetiredConfig`. D-303 — so is one an update DROPPED without saying
  // so (`recipeStore.retiredVariables`). Never a name the recipe declares now: a
  // variable a later version brings back gets its saved value back.
  const declaredNow = recipe.variables ?? {};
  // D-320 phase 3 — and an old connection setting's name (`retired_connections`),
  // once its value has gone to its slot's setting above.
  const retired = [
    ...retiredVariablesOf(recipe),
    ...Object.keys(retiredConnectionsOf(recipe)),
    ...(deps.recipeStore.retiredVariables?.(recipe.recipe_id) ?? []),
  ]
    .filter((name) => !Object.prototype.hasOwnProperty.call(declaredNow, name));
  if (retired.length > 0 && request.config !== undefined) {
    // A retired value may still say what its replacement must be
    // (`metadata.retired_carries`): read it before it is dropped. The owner's
    // own value for the replacement always wins.
    const carried = carriedFromRetired(recipe, request.config, retired);
    request = { ...request, config: { ...withoutRetiredConfig(request.config, retired), ...carried } };
  }
  // A list setting saved by the settings form is the text typed into it
  // ("slack, email"), since the form has no list control. Read it as the list
  // it spells before anything below sees it: the snapshot, the held-action
  // identity, the engine and every later `request.config` reader. A blank one
  // is dropped, so its default applies.
  if (request.config !== undefined) {
    const read = readTypedListSettings(recipe.variables, request.config);
    if (read !== request.config) request = { ...request, config: read };
  }
  // An AI names a project by the long id `work.search` gave it. It is read as the
  // project's own, which the forms save and the project's records carry.
  const { projectOf } = deps;
  if (request.config !== undefined && projectOf !== undefined) {
    const read = readProjectSettings(recipe, request.config, (id) => projectOf(id)?.id);
    if (read !== request.config) request = { ...request, config: read };
  }
  const config = request.config ?? {};

  // ── D-222 Slice A — declaration-bounded config ──────────────────────
  // `variables` is the argument boundary, and until this check existed it was
  // a claim about a DIFFERENT check: `undeclared_variable_ref` walks the recipe
  // document at install and proves an authored `{{config.X}}` points at a
  // declaration. It says nothing about the keys a CALLER supplies. So an
  // undeclared key rode into the namespace store, resolved for nobody, and the
  // run reported success having silently ignored the caller's intent.
  //
  // Placed HERE, at the point `config` is derived, for two reasons: every
  // contributor has already merged into `request.config` by now (wire, then the
  // dish/group/install overlays above), so one check covers all of them; and it
  // is ~100 lines ahead of `createNamespaceStores`, so a rejected key cannot
  // reach `config.*` even transiently.
  //
  // Origin comes from the wire key set captured before those overlays merged
  // (`customerUsageCallerRootKeys.config`): a mistyped argument and a stale
  // stored overlay present identically and need different fixes.
  //
  // ⛔ EXEMPT ON RESUME, for the reason the dish binding above already gives:
  // a resume's config is the anchor's `config_snapshot` — values the owner
  // ALREADY APPROVED — not input a caller is supplying now. Re-checking replayed
  // state against a declaration that may have changed during the pause would
  // wedge an approved run permanently: edit the recipe to drop a variable while
  // an approval sits pending, and the resume could never complete. That is the
  // same hazard line ~1130 guards ("must not wedge an approved resume") and the
  // same reason `assertRunTargets` is skipped on resume above. § 6.1 lists the
  // covered contributors — request config, install-dish, group, schedule/trigger,
  // webhook, failure-handler — and a replayed snapshot is deliberately not one:
  // it was already checked when the original run started.
  const undeclaredConfig = internal.resume_from === undefined
    ? undeclaredConfigArguments(
        recipe.variables,
        config,
        customerUsageCallerRootKeys.config,
      )
    : [];
  if (undeclaredConfig.length > 0) {
    throw new RpcError(
      UNDECLARED_CONFIG_ARGUMENT,
      undeclaredConfigArgumentMessage(undeclaredConfig),
      400,
      undefined,
      {
        undeclared: undeclaredConfig,
        declared: Object.keys(recipe.variables ?? {}).sort(),
      } satisfies UndeclaredConfigArgumentDetails,
    );
  }

  let mailComposeModelSlot: MailComposeModelSlot | undefined;
  if (recipe.recipe_id === DRAFT_COMPOSED_MAIL_RECIPE_ID && config.model_slot !== undefined && config.model_slot !== 'automatic') {
    const source = request.execution_source;
    if (source?.channel !== 'user' || !isUnrestrictedLocalOwner(source, request.contract_snapshot)
      || internal.preapproval_run || internal.preapproval_candidate) {
      throw new RpcError('permission_denied', 'Selecting a draft model requires the local owner.', 403);
    }
    if (!isMailComposeModelSlot(config.model_slot)) throw new RpcError('bad_request', 'Choose a configured model slot.', 400);
    const bundled = BUNDLED_FOUNDATION_RECIPES[DRAFT_COMPOSED_MAIL_RECIPE_ID];
    // Foundation installs store the lowered kernel operations.
    const plan = (definition: RecipeDefinition) => canonicalJsonString(lowerOpStepRecipe(canonicalRecipeDefinition(definition), new Map()));
    if (plan(authoredRecipe) !== plan(bundled)) {
      throw new RpcError('recipe_changed', 'The built-in draft recipe changed. Choose Automatic or restore the bundled recipe.', 409);
    }
    // Config is retained with an approval checkpoint. Keep the same slot
    // when that run resumes and resolve its credentials at model dispatch.
    mailComposeModelSlot = config.model_slot;
  }

  // ── D-157 Part C — held-action idempotency ──────────────────────────
  // Before doing any work, collapse a re-sent identical action onto an
  // existing LIVE hold. Parts A/B tell an agent a held action is queued
  // and NOT to resend; this makes a resend HARMLESS for a weaker / local
  // model that resends anyway — no second checkpoint + approval ask +
  // pending write, just the same `awaiting_approval` third-state echoed
  // back. Four guards keep the collapse safe (see held-action-idempotency
  // .ts for the full rationale):
  //   - `internal.run_id === undefined` — skip every internal re-entrant
  //     dispatch that reuses a run_id: the RESUME path (which re-enters
  //     under the paused run's own still-`awaiting_approval` anchor and
  //     would otherwise collapse onto itself) AND the reception-workflow
  //     dispatcher (a fresh `reactive` fire per event).
  //   - channel ∈ {chat, owner-messenger, mcp} — only the agent-resend
  //     surfaces where intent rides in `config`; Messenger's session key also
  //     includes vendor + sender. Its unshipped contracted-user lane stays
  //     excluded because its full contract snapshot is outside this identity
  //     (the keyed policy tuple covers channel + actor + contract id). System
  //     / event channels keep a stable session id
  //     across distinct fires whose input lives in `context.event.payload`
  //     (outside the key) → would false-collapse.
  //   - no caller-supplied `context` / `vault` — per-intent inputs the
  //     identity does not cover (the engine-injected `context.server` is
  //     added later, so a config-only resend still dedups).
  //   - `auditLog` + `checkpointStore` wired — a hold can't exist without
  //     a durable checkpoint store.
  // Runs BEFORE store/provenance/lifecycle setup so a collapse leaves no
  // phantom run. Best-effort: a lookup failure proceeds with a normal run.
  // Spec: D-157; internal design notes
  // (2026-06-08).
  // The dedup identity, computed ONCE when eligible (undefined otherwise) so
  // the entry-time check AND the concurrent-TOCTOU claim at the hold-creation
  // point key on the exact same facets.
  // D-437 — a part of an import is no such call: it looks like the one before it, and has to read on from there.
  const runningActionIdentity: HeldActionIdentity | undefined =
    internal.run_id === undefined
    && internal.import_part === undefined
    && request.context === undefined
    && request.vault === undefined
    && request.execution_source !== undefined
    && isHeldDedupEligibleSource(request.execution_source)
      ? {
          channel_session_id: deriveChannelSessionId(request.execution_source),
          authority: buildHeldActionAuthority(request.execution_source),
          recipe_id: recipe.recipe_id,
          recipe_hash: hashRecipe(recipe),
          config_snapshot: buildHeldConfigSnapshot(
            recipe.variables as Record<string, unknown> | undefined,
            config,
          ),
        }
      : undefined;
  // `?? undefined` — a `null` key (identity not canonicalizable under the
  // D-177 N.7 hash, e.g. a non-finite config value) degrades to "no in-flight
  // dedup", the same best-effort posture as a twin-lookup failure.
  const runningActionKey =
    runningActionIdentity !== undefined
      ? computeHeldActionKey(runningActionIdentity) ?? undefined
      : undefined;
  const heldActionIdentity =
    deps.auditLog !== undefined && deps.checkpointStore !== undefined
      ? runningActionIdentity
      : undefined;
  const heldActionKey = heldActionIdentity !== undefined ? runningActionKey : undefined;
  // Set when this run becomes the LEADER of an in-flight hold-creation (the
  // concurrent backstop in the awaiting block). `settle`d in the outer try's
  // `finally` with `status: 'durable'` iff the awaiting anchor was written (see
  // `heldActionDurable`), else `status: 'failed'` — releasing any follower.
  let heldClaim: InflightHoldClaim | undefined;
  let heldActionDurable = false;

  // Sequential running resend: attach before minting a second lifecycle/audit
  // identity. A concurrent miss is closed atomically at the dispatch boundary.
  if (runningActionKey !== undefined && deps.inFlightRegistry !== undefined) {
    const twin = deps.inFlightRegistry.runningTwin(runningActionKey);
    if (twin !== null) return attachedRunningResponse(twin.outcome);
  }

  // Entry-time collapse — a SEQUENTIAL resend onto a durable live hold.
  if (heldActionIdentity !== undefined) {
    try {
      const twin = await findLiveHeldTwin(
        { auditLog: deps.auditLog!, checkpointStore: deps.checkpointStore! },
        heldActionIdentity,
      );
      if (twin !== null) {
        return buildHeldTwinResponse(twin);
      }
    } catch (e) {
      console.warn(
        `[execute-handler] held-action idempotency lookup failed for recipe `
          + `${recipe.recipe_id}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  // Server-hosted runs are by definition "on the server" — set
  // `context.server` so recipes that gate `data-*` steps via
  // `{{context.server.available}}` see the right shape. Caller-set
  // value wins (extension WS-relayed runs may want to forward their
  // own snapshot rather than the server self-reporting).
  const baseContext = (request.context ?? {}) as Record<string, unknown>;
  // D-221 prerequisite — `context.caller` is an authority-bearing projection,
  // not another caller-extensible context value. Entry normalization above has
  // already stripped it from every pre-run consumer; copy + delete again at the
  // resolver boundary as defense in depth, then re-add the root solely from the
  // authenticated execution source. A source-less run gets no caller root; a
  // forged request value is never preserved as a fallback or replay snapshot.
  const context: Record<string, unknown> = { ...baseContext };
  delete context.caller;
  // D-437 §4.2 — `context.import`: only an import's own run has one.
  delete context.import;
  if (internal.import_part !== undefined) context.import = Object.freeze({ position: internal.import_part.position });
  // D-320 phase 3 (3a) — `context.connections`: the connection the run settled on
  // for each slot, for a recipe that reads it as a value (a closure watcher keeps
  // only the records its own account wrote). The server's fact, as
  // `context.caller` is: a caller's own `connections` is dropped, never read.
  delete context.connections;
  // D-320 phase 3 (3d) — and each vendor-neutral family (`crm`, `acct`) under its
  // own name: a vendor-neutral recipe cannot know the vendor's slot, so
  // `{{context.connections.crm}}` gives the connection its `core.crm.*` steps
  // used. Not inherited by a called recipe: that takes slots only
  // (`inheritableConnections` below).
  const settledBySlot: ContextConnections = contextConnectionsOf(
    inheritableConnections(connectionsUsed),
    vendorNeutralFamilies,
    request.config ?? {},
    fannedOut,
  );
  if (Object.keys(settledBySlot).length > 0) context.connections = Object.freeze(settledBySlot);
  // The owner's zone is the SERVER's fact, so it is added to whatever
  // `context.server` the run carries — a caller's snapshot of reachability
  // wins, but it cannot know the zone.
  const ownerTimeZone = deps.ownerTimeZone?.();
  if (!Object.prototype.hasOwnProperty.call(context, 'server')) {
    context.server = {
      available: true,
      name: deps.serverName ?? 'recued',
      ...(ownerTimeZone !== undefined ? { time_zone: ownerTimeZone } : {}),
    };
  } else if (
    ownerTimeZone !== undefined
    && typeof context.server === 'object' && context.server !== null && !Array.isArray(context.server)
    && (context.server as { time_zone?: unknown }).time_zone === undefined
  ) {
    context.server = { ...(context.server as Record<string, unknown>), time_zone: ownerTimeZone };
  }
  // Seal the property itself as well as the projection: exact `{{context}}`
  // refs preserve the parent object's identity, so freezing only the nested
  // value would still allow a consumer to replace `context.caller`. A
  // source-less run receives a non-enumerable undefined reservation, which is
  // recipe-visible as absent but cannot be filled mid-run.
  installContextCaller(context, request.execution_source);

  // Build namespace stores
  const initialReadScope = deps.situationAccess && createReadScope(deps.situationAccess, request.execution_source);
  const sphereLimited = initialReadScope?.limited ?? false;
  const contractRead = initialReadScope !== undefined && !initialReadScope.context.owner;
  const assertNamespaceScope = (): void => {
    if (deps.situationAccess && createReadScope(deps.situationAccess, request.execution_source).limited) throw new RpcError('permission_denied', SPHERE_READ_REFUSAL, 403);
  };
  if (sphereLimited && collectRefs(recipe).some(ref => ref.ns === 'data')) {
    throw new RpcError('permission_denied', 'This contract has restricted spheres. Raw data references cannot enforce that boundary; read through situation.query or a scoped work reader instead.', 403);
  }
  const stores = createNamespaceStores(vault, config, context);
  /** D-402 slice B4 — a call's input as the gateway sees it (review, admission, hash), vault refs left
   *  for the adapter. An Act call's data steps keep `{{item.*}}` outside a foreach, for Act's own data
   *  engine, exactly as its dispatch does (`server-executor.ts`): resolved here they would be nothing,
   *  and Act would refuse the step before it ran. */
  const gatewayResolve = (slug: string) => (merged: Record<string, unknown>) => resolveDeep(merged, stores,
    { deferVault: true, ...(slug === 'dom-act' ? { deferItem: stores.item === undefined, deferBrowserRowConditional: true } : {}) }) as Record<string, unknown>;

  // D-157 server-wiring — seed `stores.step` from the resume payload
  // BEFORE the engine takes the run. The engine's resume mode
  // (`ctx.resumeFrom.gated_step_id`) trusts `stores.step` to already
  // hold every output minted before the gate; `internal.resume_from`
  // is the channel through which `PreflightResumer.resumeRun` plumbs
  // the consumed checkpoint's `step_state`. Seed via `assignOwnSafe`
  // so the checkpoint's keys go through the same prototype-pollution
  // reject list the engine's step-runner uses
  // (`__proto__`/`constructor`/`prototype` — see
  // `packages/engine/src/store-safety.ts`); even a corrupted on-disk
  // checkpoint can never inject prototype pollution into the live
  // namespace store.
  if (internal.resume_from) {
    assignOwnSafe(
      stores.step as Record<string, unknown>,
      internal.resume_from.step_state,
    );
  }

  // D-172 P5 / N.8 activation (I-4) — the bound ingredient executor is built
  // LOWER DOWN (just before `engineExecutor`), AFTER the per-request
  // `data-file-read` admission gate (`evaluateAdmission`) is constructed, so
  // the ai-* multimodal overload's Gateway-gated `fileRead` can be injected
  // onto its LLM adapter. Nothing between here and that build consumes the
  // executor (the L2 step-cache + resolver blocks below read
  // `deps.executorConfig` directly), and the static policy-walk early-return
  // above (`handlePolicyGateDenial`) now skips building a discarded executor.

  // L2 step cache wiring — same CacheStore as L1, distinct key namespace.
  // Pre-load policies + manifest versions for every sequential-step
  // ingredient so the resolvers can stay sync. Manifest version folds
  // into step sourceHashes so v1 → v2 upgrades retire stale entries.
  let stepCache: Parameters<typeof executeRecipe>[0]['stepCache'];
  // A selected draft model must reach the adapter, where the exact slot is bound.
  if (!contractRead && !mailComposeModelSlot && deps.executorConfig.cacheStore
    && internal.preapproval_run === undefined && internal.preapproval_candidate === undefined) {
    const policyBySlug = new Map<string, { cacheable: boolean; ttl_seconds: number; category?: string }>();
    const versionBySlug = new Map<string, string | number>();
    const seqIngredientSlugs = new Set<string>();
    for (const step of recipe.steps ?? []) {
      const s = step as { ingredient?: string };
      if (typeof s.ingredient === 'string' && !s.ingredient.includes('{{')) {
        seqIngredientSlugs.add(s.ingredient);
      }
    }
    for (const slug of seqIngredientSlugs) {
      const manifest = deps.executorConfig.manifests.get(slug);
      if (!manifest) continue;
      // D-165 P0 — never L2-cache catalog-form ingredients. The step-cache
      // policy is derived from the wrapper's static `category` + `risk_tier`,
      // which is explicitly NOT the policy source for catalog-form (effective
      // risk is per-operation; Invariant 1). Caching here would replay a
      // first run's result before `runStep` reaches the catalog gateway,
      // skipping the grant/preflight/audit the gateway owns (Invariant 5).
      // Omitting the slug leaves `ingredientPolicy(slug)` null → uncached →
      // every catalog call routes through the gateway. (Codex review HIGH#3.)
      // Legacy connection wrappers also resolve their account at dispatch.
      // Their reads must reach L1, where the host binds the account revision.
      if (isCatalogForm(manifest) || manifest.kind === 'connection') continue;
      // Owner-default-only kernel reads must cross the per-dispatch op + scope
      // gates on EVERY run. An L2 hit replays before the commit Gateway, so
      // caching one would let an authorized run warm sensitive output for a
      // later actor whose op or collection grant has since been revoked. Derive
      // the exclusion from the shared grant policy instead of maintaining a
      // second slug list: today this covers accepted FormResponses and raw
      // webhook reads, and automatically follows future owner-only kernel ops.
      const kernelOpId = kernelOpForBackingSlug(slug);
      if (kernelOpId !== undefined && isOwnerDefaultOnlyEntry(kernelOpId)) {
        policyBySlug.set(slug, {
          cacheable: false,
          ttl_seconds: 0,
          category: manifest.category,
        });
        continue;
      }
      // D-172 P5 / N.8 (codex P1 cache-bypass fold) — never L2-cache a
      // batch-capable ai-* step. Its `llm.data` can be a `data.file` ref whose
      // content bytes the LLM adapter reads under the `data-file-read` gate
      // (`resolveAiFileRef`), and the result is otherwise cacheable (category
      // 'ai', risk 'read'). The L2 stepCache short-circuits BEFORE the commit
      // gateway — a hit replays without re-admission (`replayCachedEntry`,
      // engine `execute.ts`) — so a cached file-derived ai result would be
      // served to a LATER actor admitted for the ai-* tool but DENIED
      // `data-file-read`, bypassing the gate. The gateway-boundary probe
      // (`evaluateAdmission`, below) closes the L1/peer path (it runs INSIDE
      // the gateway, after admission); this closes L2. The L1 ingredient cache
      // still serves repeated identical ai-* calls for an ADMITTED actor.
      // Static-slug exclusion (the only L2 lever) — a dynamic `llm.data` file
      // ref can't be seen here, so all batch-capable ai-* drop L2.
      if (isBatchCapableAISlug(slug)) {
        policyBySlug.set(slug, { cacheable: false, ttl_seconds: 0, category: manifest.category });
        continue;
      }
      // A DOM read is never replayed (D-335): the policy says so by its kind.
      const p = derivePolicy(manifest.category, manifest.risk_tier, (recipe as { ttl?: number }).ttl ?? 0, manifest.kind);
      policyBySlug.set(slug, {
        cacheable: p.enabled,
        ttl_seconds: p.ttl_seconds,
        category: manifest.category,
      });
      if (manifest.version != null) versionBySlug.set(slug, manifest.version);
    }
    stepCache = {
      store: deps.executorConfig.cacheStore,
      ingredientPolicy: (slug: string) => policyBySlug.get(slug) ?? null,
      getIngredientVersion: (slug: string) => versionBySlug.get(slug) ?? null,
    };
  }

  // D-103 Phase A + D-172 P2 follow-up: pre-fetch resolvers for
  // durable `data.shared.*` refs and per-record annotation/link refs.
  // The cache-tier `shared.*` namespace stays local to the ext; server-
  // only runs read the durable tier via the SharedStore below.
  const sharedStore = deps.sharedStore;
  const annotationStore = deps.annotationStore;
  // D-177 N.11 rule 1 — per-row stored-cleanliness lookup for the
  // open-projection walks below (commit-gateway + catalog-gate
  // closures). Reads rows LIVE on each call; built once per run.
  // Undefined when neither store is wired — the walk then classes every
  // `data.*` root `'stored'` (tainted → pinned), the fail-closed
  // pre-follow-on behavior.
  const resolveStoredRowOrigin =
    deps.contactStore || annotationStore
      ? createStoredRowOriginResolver({
          ...(deps.contactStore ? { contactStore: deps.contactStore } : {}),
          ...(annotationStore ? { annotationStore } : {}),
        })
      : undefined;
  const userMemoryStore = deps.userMemoryStore;
  const sharedResolvers: SharedResolvers | undefined =
    sharedStore || annotationStore || deps.recordsStore || userMemoryStore
    ? {
        ...(userMemoryStore
          ? {
              // D-231 — `data.memory.<memory_id>[.field]`, read-only; a forgotten
              // entry resolves absent (D-198 §10). See `data-memory-lookup.ts`.
              dataMemory: {
                lookup: createDataMemoryLookup(
                  userMemoryStore,
                  deps.memoryRedactionStore,
                  assertNamespaceScope,
                ),
              },
            }
          : {}),
        ...(sharedStore
          ? {
              dataShared: {
                lookup: async (key: string) => {
                  assertNamespaceScope();
                  const row = await sharedStore.read(key);
                  assertNamespaceScope();
                  return row?.value ?? null;
                },
              },
            }
          : {}),
        ...(annotationStore
          ? {
              annotationsForRecord: async (collection: string, id: string) => {
                assertNamespaceScope(); const rows = await annotationStore.annotationsForRecord(collection, id); assertNamespaceScope(); return rows;
              },
              linksForRecord: async (
                collection: string,
                id: string,
                direction: 'outbound' | 'inbound',
              ) => {
                assertNamespaceScope(); const rows = await (direction === 'outbound'
                  ? annotationStore.outboundLinks(collection, id) : annotationStore.inboundLinks(collection, id)); assertNamespaceScope(); return rows;
              },
            }
          : {}),
        ...(deps.recordsStore
          ? {
              // D-226 — `{{data.contact.<email>.rollups.<pack>.<output>}}`.
              // Computed from each pack's LIVE rows at read time; nothing is
              // stored, so there is nothing to invalidate. Only `contact` is a
              // declared root today, and a non-root collection answers with an
              // empty group rather than a resolver error — the ref is simply
              // not one this surface serves.
              rollupsForRecord: async (collection: string, id: string) => {
                assertNamespaceScope(); return collection === 'contact'
                  // D-336 slice R — under every address the contact answers to.
                  ? readRootProjections(deps.recordsStore!, 'contact', id,
                    deps.contactStore === undefined ? undefined : (email) => deps.contactStore!.addressSet(email)).map(toTimelineRollup)
                  : [];
              },
            }
          : {}),
      }
    : undefined;

  // D-145 engine-wiring slice 3b.3 — mint the run id up front,
  // unconditionally. It is the audit row's `run_id`, and — when the
  // run dispatches commits — the Gateway's `request_id` (the
  // recipe-run-grouping FK every commit carries; D-153 §
  // Execution-request anchor). The Gateway writes commits *during* the
  // run, so the id must exist before `executeRecipe` starts. Minting
  // it at dispatch time rather than run-finish (the old `newRunId`
  // call inside `buildAuditEntry`) changes no ordering — audit reads
  // sort by `started_at`, never by the `run_id` string.
  //
  // D-157 server-wiring — `internal.run_id` overrides the minted id so
  // `PreflightResumer.resumeRun` resumes under the paused anchor's
  // `run_id`. The resume's terminal audit row then transitions the
  // existing anchor in place (the audit collection's `INSERT OR REPLACE`
  // write resolves the same key), preserving the run-anchor identity
  // end-to-end. The override sits on the internal-only `internal` arg —
  // never on the public `ExecuteRequest` — so a wire-facing dispatcher
  // cannot smuggle a `run_id` that collides with an existing anchor.
  const run_id = internal.run_id ?? newRunId();
  // D-315 §6.4 — the event-trigger runtime links the fire to this run.
  try { internal.onRunMinted?.(run_id); } catch { /* observability only */ }
  // D-335 slice W2 — the owner's chat turn this run belongs to, so the browser steps it does are
  // filed under it; a run resumed once the owner approved it binds again, to the same turn.
  const runSource = request.execution_source;
  const flowRecorder = deps.browserFlows ?? processBrowserFlows;
  // D-402 (2026-11-23) — the AI app's job this run is part of: its browser writes may run under a pass "until this job
  //   ends", and a held one offers it. Read once, here, as the run is bound to it.
  let browserJob: BrowserPassJob | undefined;
  if (runSource?.channel === 'chat' && runSource.actor === 'user_self' && runSource.turn_id !== undefined) {
    flowRecorder.bindRun(run_id, { session_id: runSource.chat_session_id, turn_id: runSource.turn_id });
  } else if (runSource?.channel === 'mcp' && !(recipe.recipe_id === RUN_INGREDIENT_RECIPE.recipe_id
    && planArgs.ingredient_slug === KITCHEN_DRAFT_FROM_JOB_SLUG)) {
    // D-402 slice A2 — an AI app's run, bound to the job the app started, while one is going.
    // Slice A5: never its draft request, which asks about the job and is no part of it.
    const job = (deps.browserJobs ?? processBrowserJobs).activeJob({ mcp_token_id: runSource.mcp_token_id,
      agent_id: runSource.agent_id });
    if (job !== undefined) {
      flowRecorder.bindRun(run_id, { session_id: browserJobSession(job.job_id), turn_id: job.job_id });
      browserJob = { channel_session_id: browserJobSession(job.job_id), expires_at: job.expires_at };
    }
  }
  // D-423 P3b — whose reading the pages this run reads are, for the question a later write of the same reader asks.
  const pagesReader: { readonly id: string; readonly kind: 'app' | 'chat' | 'run' } = runSource?.channel === 'mcp'
    ? { id: appReader(runSource.contract_id), kind: 'app' }
    : runSource?.channel === 'chat' ? { id: `chat:${runSource.chat_session_id}`, kind: 'chat' }
      : runSource?.channel === 'messenger' ? { id: `messenger:${runSource.vendor}:${runSource.from}`, kind: 'chat' }
        : { id: `run:${run_id}`, kind: 'run' };
  processPagesRead.readAs(run_id, pagesReader.id);
  // D-402 slice A1 — the call the request's plan records (nothing for a run bound to no request).
  flowRecorder.startCall(run_id, { recipe_id: recipe.recipe_id, args: planArgs, browser: recipeActsInBrowser(recipe),
    ...(recipe.recipe_id === 'read-video-frame-text' || recipe.recipe_id === 'read-current-video-frame-text'
      ? { recipe_sha256: authoredRecipeSha256 } : {}),
    // D-402 slice B3 — the ops it runs: which reader read a document.
    ops: (recipe.steps ?? []).flatMap((step) => (typeof (step as { op?: unknown }).op === 'string' ? [(step as { op: string }).op] : [])) });
  // D-179 P1 — the run's dish attribution. A standing dish keeps its
  // long-life id; a dishless (manual / legacy-dispatch) run derives an
  // ephemeral id from the run id — attribution-only, never persisted.
  const dish_id = boundDish?.dish_id ?? ephemeralDishId(run_id);

  // D-179 P4 — the dispatching trigger id (when trigger-dispatched),
  // stamped onto the run-outcome event so the dispatcher's direct
  // self-loop guard can refuse to re-fire the originating trigger.
  const origin_trigger_id = originTriggerIdFromContext(request.context);

  // D-120 Phase 3 — provenance link emission setup.
  //
  // The engine streams `EmittedLink`s through `linkSink`; the
  // post-audit insert pins them to the run's audit row. Two correlated
  // identifiers gate it, both resolved BEFORE execution starts:
  //
  //   1. `recipe_insight_id` — surrogate FK from `recipe_insights`,
  //      resolved lazily here (via `recipe_hash` from `hashRecipe`)
  //      for inline recipes that bypass `recipeStore.save`.
  //   2. `pre_run_id`        — the link table's `memory_id`. Exactly
  //      `run_id`, surfaced only when provenance is on so `linkSink`
  //      stays unwired (and `lifecycle_run_id` keeps its `inflight:`
  //      fallback) otherwise.
  //
  // Both default to undefined when DB / provenance / opt-out gates
  // them off; `linkSink` then stays unwired and no links land.
  // Idempotent: a recipe with `provenance: false` skips the insight
  // resolution too — no point paying for a row we'll never reference.
  const provenance_enabled =
    deps.db !== undefined && recipe.provenance !== false;
  const recipe_hash_for_links = provenance_enabled ? hashRecipe(recipe) : undefined;
  const recipe_insight_id = provenance_enabled
    ? ensureRecipeInsightId(deps.db!, recipe, recipe_hash_for_links!)
    : undefined;
  const pre_run_id = provenance_enabled && recipe_insight_id !== undefined
    ? run_id
    : undefined;
  const link_buffer: EmittedLink[] = [];
  const linkSink = pre_run_id !== undefined
    ? (link: EmittedLink) => {
        link_buffer.push(link);
      }
    : undefined;

  // D-121 Phase 6 — emit lifecycle `start` once we know the run id.
  // Provenance-disabled runs leave `pre_run_id` undefined; emit a
  // fallback `recipe.recipe_id`-rooted id so the lifecycle event still
  // threads back to the same recipe. `complete` / `error` fire
  // post-execute; cursor order preserves start → complete pairing.
  const lifecycle_run_id = pre_run_id ?? `inflight:${recipe.recipe_id}:${Date.now().toString(36)}`;
  let lifecycleStarted = false;
  const ensureLifecycleStarted = (): void => {
    if (lifecycleStarted) return;
    emitExecution(deps.eventBus, {
      recipe_id: recipe.recipe_id,
      run_id: lifecycle_run_id,
      op: 'start',
    });
    lifecycleStarted = true;
  };
  // A contract-bearing MCP dispatch yields during preflight before it reaches
  // the atomic running-twin claim. If two exact twins enter together, emitting
  // here would create a second `start` for the follower even though that call
  // later attaches and never owns a run. Defer only for dedup-eligible calls;
  // the winning claim emits below, while a policy denial emits immediately
  // before its paired terminal event.
  if (runningActionKey === undefined || deps.inFlightRegistry === undefined) {
    ensureLifecycleStarted();
  }

  // D-153 P2.C — pre-execution policy gate at the Engine dispatch
  // boundary. Three channel sets gate today:
  //  - `POLICY_GATED_SYSTEM_CHANNELS` (schedule + reactive): no
  //    contract snapshot needed; coarse `allowed_kinds ×
  //    allowed_risk_tiers` cell admits.
  //  - `POLICY_GATED_USER_CHANNELS` (chat + user + messenger): the
  //    coarse cell always applies. Unrestricted `user_self` needs no
  //    snapshot; any source carrying a contract id must also supply the
  //    producer-resolved snapshot, whose `allowed_tools` tightens the
  //    decision. The (chat, user_self) cell further hard-denies
  //    `destructive`, while user allows it only with approval.
  //  - `POLICY_GATED_CONTRACT_CHANNELS` (mcp + reception + webhook):
  //    ensures those door/contract-capable producers enter the gate.
  //    Whenever the source carries a contract id, its snapshot is
  //    authoritative via the per-tool allowlist ("the contract IS the gate").
  // Other channels still rely on per-channel handlers or are
  // unrestricted at the recipe-runner layer. When the gate denies any
  // ingredient step, the recipe never enters `executeRecipe`: we emit
  // lifecycle `error`, append a failed audit row capturing the denial
  // summary, and return a failure response so the upstream dispatcher
  // (scheduler / auto-run scheduler / chat-orchestrator / mcp-server /
  // rpc execute / API caller) surfaces the deny like any other recipe
  // error.
  const executionSource = request.execution_source;
  if (deps.preapprovalRuntime) await deps.preapprovalRuntime.assertEntry(run_id, internal.preapproval_run, internal.preapproval_candidate);
  const bindReviewed = (handle: object) => {
    if (!deps.preapprovalRuntime || !executionSource || !deps.commitStore) {
      throw new RpcError('preapproval_unsupported', 'The reviewed execution gateway is unavailable.', 503);
    }
    return deps.preapprovalRuntime.forExecution(handle, { run_id, recipe, source: executionSource, stores,
      ...(deps.contractOverlay ? { contractOverlay: deps.contractOverlay } : {}),
      // Lazy: the ordinary committed executor is assembled below before any
      // recipe operation runs. Required reads traverse that same admission,
      // metering and adapter path, with their own claimed receipt.
      dispatchRequiredChild: (...args) => engineExecutor(...args),
    });
  };
  let reviewed = internal.preapproval_run === undefined ? undefined : bindReviewed(internal.preapproval_run);
  if (internal.preapproval_candidate !== undefined) {
    if (!deps.preapprovalRuntime || !executionSource || !deps.commitStore) {
      throw new RpcError('preapproval_unsupported', 'The automatic qualification gateway is unavailable.', 503);
    }
    deps.preapprovalRuntime.assertCandidateEntry(internal.preapproval_candidate, { run_id, recipe, source: executionSource, stores });
  }

  // D-145 engine-wiring (D-153 P1 + slice 2) — commit-substrate
  // identity. Derive the run's three-tier session IDs from the typed
  // `ExecutionSource` ONCE here, then stamp the result on every
  // audit/commit row this run writes — the success path below + the
  // policy-gate-denial path. `channel_session_id` is the channel's own
  // boundary; `correlation_id` groups dispatches in that boundary into
  // ~1-min intent bursts (the unit save-as-Recipe operates on).
  // Populating them feeds the P1.B `json_extract` tier indexes that
  // back the `AuditLogStore.listBy*` queries, empty since P1. Slice 2
  // additionally persists the full `execution_source` itself —
  // run-level (one dispatch origin per run), so `actor` + the
  // channel-specific identifying fields stay recoverable. `commit_kind`
  // is deliberately NOT stamped: it is per-tool-call and stays
  // undefined on the recipe-run row until the Gateway dispatch-outbox
  // writes real per-call commits (D-153 open question
  // #23). Absent `execution_source` (dispatch paths whose P2.C slice
  // has not landed) leaves the fields undefined — legacy rows, which
  // the P1.B queries already tolerate. The correlation tracker is hit
  // exactly once per `handleExecute` so one dispatch advances one
  // intent-burst slot regardless of which audit path writes the row.
  const commitFields: CommitSubstrateFields = {};
  // D-145 engine-wiring slice 3b.3 — the commit Gateway's per-run
  // identity. Built from the SAME derived session IDs `commitFields`
  // carries, so a run's commits and its audit row agree. Stays
  // undefined when the dispatch carried no typed `ExecutionSource` (a
  // P2.C slice that has not landed) — the Gateway then degrades to a
  // no-op pass-through and the run writes no commits.
  let runIdentity: CommitRunIdentity | undefined;
  // ── D-232 § 20.19 — DOES THIS RUN'S RECIPE RIDE A GRANT? ──
  // Resolved ONCE at run scope and handed to all three enforcement layers,
  // because they must answer identically: the static pre-run walk, the per-call
  // preflight probe, and any nested run the host dispatches on this run's
  // behalf. An answer that differed between them would admit a step at one
  // layer and refuse it at the next, which is how a grant becomes
  // non-deterministic. `internal.granted_recipe_steps` is the inheritance arm
  // (host-set only — see its doc on `ExecuteInternal`).
  const grantedByRecipe =
    internal.granted_by_recipe
    ?? grantingRecipeEntry(
      recipe.recipe_id,
      executionSource !== undefined && executionSourceHasContract(executionSource)
        ? request.contract_snapshot
        : undefined,
      // D-247 D5 — the OWNER's arm. A door's recipe grant rides its inbound token
      // into `allowed_tools` (scanned above and UNCHANGED); the owner contract
      // carries no snapshot, so this reads the `recipe.*` row instead. The gate
      // resolves the governing contract and answers `false` for anything that is
      // not the owner, so this cannot widen a door.
      () => {
        if (executionSource === undefined) return undefined;
        const key = recipeGrantKeyFor(deps.recipeStore, recipe.recipe_id, recipe);
        return deps.opAdmissionGate?.isOwnerRecipeGranted(executionSource, key) === true
          ? key
          : undefined;
      },
    );
  const grantedRecipeSteps = grantedByRecipe !== undefined;
  // ── D-409 — THE WRITES AN AI DECIDES, in a run the owner starts by hand ──
  // Resolved ONCE at run scope, as the grant above is, and handed to every per-call gate (the commit
  // gateway's probe, its fallback twin below, the catalog gateway through the engine context), so they answer
  // the same. Only the owner's own run: every other caller's ceiling is already the AI's or lower.
  const aiDecidedWrites: ReadonlySet<string> = executionSource !== undefined && ownerRunByHand(executionSource)
    ? recipeAiDecidedWrites(recipe, {
      manifestOf: (slug) => deps.executorConfig.manifests.get(slug),
      ...(runPackOps !== undefined ? { packs: runPackOps } : {}),
    })
    : new Set<string>();
  // D-409 ruling 8 — the same split for the owner's automation: a write only the owner sees, whose record no AI
  // step picks, runs without asking there (the gate checks the caller again before it raises anything). D-348 A10,
  // D-416 — in a run an event started, nor the words of what started it, nor what a step read from it: a write whose
  // record they pick asks.
  const runEvent = eventOfRun(executionSource, request.context);
  // D-428 §5.3 — the email this run goes back to. ⛔ Read as the run starts and kept, across a pause and by the runs it
  // starts: one of its steps may move the email, which has another id then. A record's is read when a write asks for it: its
  // entry in the ledger comes just after the event that started this run.
  let foundEmail = emailOfEvent(deps, request, internal);
  const startingEmail = (): StartingEmail | undefined => foundEmail
    ??= eventStartedRun(executionSource) ? deps.startingEmail?.ofRecord(run_id, request.context) : undefined;
  /** Why no standing yes of the owner's lets a write of this run through: a trigger's "Always allow", a learned rule, an
   *  "Allow this session", a quality delegation. Each write that asks is asked about. An answer given to this run itself
   *  counts (`consume`, `claimBatchMember`), and so does the owner's own ruling on an action (D-211). */
  const unconfirmedSender = (): UnconfirmedSender | undefined => unconfirmedSenderOf(startingEmail());
  const keptStartingEmail = () => startingEmailOf({ starting_email: startingEmail() });
  const ownerOnlyWrites: ReadonlySet<string> = executionSource !== undefined && ownerAutomation(executionSource)
    ? recipeOwnerOnlyWrites(recipe, {
      manifestOf: (slug) => deps.executorConfig.manifests.get(slug),
      ...(runPackOps !== undefined ? { packs: runPackOps } : {}),
    }, runEvent !== undefined ? { event: runEvent } : undefined)
    : new Set<string>();
  // ⛔⛔ D-247 + D-232 § 20.19 — INHERITED COVERAGE IS NOT RE-DERIVABLE FROM THIS
  // RUN'S BODY, AND RE-DERIVING IT BREAKS THE EXCHANGE CARRIER.
  //
  // `internal.granted_by_recipe` is set ONLY by the host, and only from a
  // coverage it already resolved for the PARENT run. The carrier it sets it on is
  // `recued/run-ingredient`, whose single step is
  // `ingredient: '{{config.ingredient_slug}}'` — templated, so
  // `deriveRecipeCapability` refuses it as `dynamic_dispatch` and the closure
  // comes back EMPTY. Asking "is this op in the carrier's closure" therefore
  // answers no for every op, and a granted recipe's exchange delivery would be
  // refused at the per-call gate the moment its op was directly revoked.
  //
  // ⇒ Inherited coverage admits this run's steps wholesale, which is exactly
  // what `coversStepsOverride === true` already does at the static walk — the
  // three layers must answer identically, and this is the answer the other two
  // give. The scope is bounded by who may set the field, not by a closure: the
  // fence on `ExecuteInternal.granted_by_recipe` is that only the host populates
  // it, never anything on the request.
  //
  // ⛔ A RUN THAT WAITED FOR ITS OWNER CARRIES A NAME BACK TOO, AND IT IS ITS OWN
  // (`preflight-resumer`, from the run's row). Read as a parent's, a yes to one run
  // allowed every action its contract keeps off: an app's email took a file with it
  // while "Read a received file" was off, which the same run refused when it had
  // nobody to ask (found 2026-12-22). A recipe allows its own steps, before a wait
  // and after it.
  const coverageIsInherited = internal.granted_by_recipe !== undefined
    && !grantNamesRecipe(internal.granted_by_recipe, recipe.recipe_id);
  // ── D-247 D5 — THE COVERAGE, RESOLVED FROM THE LIVE BODY AND MEMOISED ──
  //
  // Lazy because the per-turn cost only lands when a grant EXISTS and an op is
  // about to be denied; eager derivation would tax every run for a branch most
  // never take.
  //
  // ⛔⛔ THE OP IDS MUST BE DERIVED THE SAME WAY THE GATE DERIVES THEM, OR THE
  // COVERAGE UNDER-COVERS AND THE RECIPE HALF-RUNS — the exact failure D-247
  // exists to remove, reintroduced by the mechanism meant to bound it.
  // `deriveRecipeCapability` records an ingredient step's canonical op ONLY when
  // an `OpResolver` maps it, so a KERNEL simple-form step (`ingredient:
  // 'mail-send'`, no `operation`) contributes its SLUG and no op id — while the
  // gate below derives `core.mail.send` from that same slug via
  // `kernelOpForBackingSlug`. The union closes that gap on the coverage side by
  // running the gate's own deriver over the closure's ingredient slugs.
  //
  // ⚠ A REFUSAL YIELDS EMPTY COVERAGE, WHICH IS FAIL-CLOSED AND NOT A REGRESSION:
  // the run falls back to its own op grants, i.e. exactly today's behaviour. A
  // recipe whose dispatch target is templated (`dynamic_dispatch` —
  // `run-ingredient` is the canonical case) genuinely cannot cover anything
  // honestly, and that is the refusal that matters most.
  let coverageMemo: { readonly v: RecipeCoverage | undefined } | undefined;
  const resolveRecipeCoverage = (): RecipeCoverage | undefined => {
    if (coverageMemo !== undefined) return coverageMemo.v;
    const v = deriveGrantedRecipeCoverage(recipe, request.config,
      slug => deps.executorConfig.manifests.get(slug));
    coverageMemo = { v };
    return v;
  };
  if (executionSource !== undefined) {
    const channel_session_id = deriveChannelSessionId(executionSource);
    const correlation_id = correlationTracker.assign(
      channel_session_id,
      Date.now(),
    );
    commitFields.channel_session_id = channel_session_id;
    commitFields.correlation_id = correlation_id;
    // Slice 2 — persist the full typed source, not just its derived
    // `channel_session_id`. Run-level: one dispatch origin per run.
    commitFields.execution_source = executionSource;
    runIdentity = buildCommitRunIdentity({
      request_id: run_id,
      source: executionSource,
      channel_session_id,
      correlation_id,
      // D-161 N.4 — stamp the snapshot only when the source carries a
      // contract_id (a snapshot on a contract-free commit is incoherent —
      // present iff contract_id is set).
      ...(executionSourceHasContract(executionSource)
        && request.contract_snapshot !== undefined
        ? { contract_snapshot: request.contract_snapshot }
        : {}),
      // D-160 P3 — thread the I-7 loop-bound hop token. Undefined on
      // the pre-O-5 dispatch paths (the channels are not yet wired to
      // `handleExecute`) → `buildCommitRunIdentity` defaults it to `0`,
      // a top-level run.
      dispatch_depth: request.dispatch_depth,
      // R2 step 6 — a saga compensation run links the commit it undoes
      // onto every commit it dispatches. Internal-only channel; absent
      // on every normal run.
      ...(internal.predecessor_commit_id !== undefined
        ? { predecessor_commit_id: internal.predecessor_commit_id }
        : {}),
    });
  }
  // Contract-bearing commits carry the dispatch-time `ContractSnapshot`
  // (spec line 429) so audit + save-as-Recipe stay interpretable after
  // the contract is revoked / version-bumped. The producer resolves it
  // (mcp today); pass it straight through when present. D-161 N.4 — a
  // snapshot belongs on a commit iff its source carries a contract_id, so
  // a snapshot supplied for a contract-free source is dropped; the legacy
  // no-typed-source passthrough is preserved (it writes no commits).
  if (
    request.contract_snapshot !== undefined
    && (executionSource === undefined || executionSourceHasContract(executionSource))
  ) {
    commitFields.contract_snapshot = request.contract_snapshot;
  }

  // ── D-067 — pre-run ingredient compatibility check ──────────────────
  //
  // Reject a recipe whose pinned `ingredient_version` is below the installed
  // manifest's `min_version` BEFORE the executor is built, so no step runs and
  // no API call or token is spent. Until now D-067 was declared in the
  // decisions log but never implemented: the only version check lived in the
  // STEP RUNNER and fired mid-run, after earlier steps had already executed —
  // exactly the partial-execution failure the decision claimed to remove.
  //
  // Placed OUTSIDE the policy-gate block below on purpose: that walk only runs
  // for gated channels, while an incompatible pin is wrong on every dispatch
  // path — cron, reactive, housekeeping, chat, MCP alike.
  //
  // Same in-memory manifest store the policy gate consults one block down; the
  // whole check is a step walk plus a sync map read per unique slug.
  const breakingPins = findBreakingIngredientPins(
    recipe,
    (slug) => deps.executorConfig.manifests.get(slug) ?? undefined,
  );
  if (breakingPins.length > 0) {
    const first = breakingPins[0]!;
    return {
      success: false,
      output: { render: [], sidebar: [] },
      steps: [],
      errors: [{
        error_id: `ingredient-version-${Date.now().toString(36)}-${recipe.recipe_id}`,
        // Declared in the closed error vocabulary since D-0xx and never emitted
        // until now — this check is its first producer.
        code: 'INGREDIENT_VERSION_MISMATCH' as const,
        // Every break, not just the first: an author fixing a stale recipe
        // wants the whole list rather than one re-run per broken step.
        message: breakingPins.map(describeBreakingIngredientPin).join(' '),
        severity: 'error' as const,
        source: {
          recipe_id: recipe.recipe_id,
          step_id: first.step_id,
          ingredient_slug: first.ingredient,
        },
        details: { breaking_pins: breakingPins },
        timestamp: new Date().toISOString(),
        // Re-running changes nothing — the recipe or the install has to move.
        retryable: false,
      }],
      duration_ms: 0,
      recipe_id: recipe.recipe_id,
      recipe_hash: hashRecipe(recipe),
    };
  }

  /** Data the caller's contract leaves off that some step may need: the question before the run says so. */
  let switchesOff: readonly string[] = [];
  if (executionSource !== undefined) {
    const isSystemGated = POLICY_GATED_SYSTEM_CHANNELS.has(executionSource.channel);
    const isUserGated = POLICY_GATED_USER_CHANNELS.has(executionSource.channel);
    const isContractGated = POLICY_GATED_CONTRACT_CHANNELS.has(executionSource.channel);
    if (isSystemGated || isUserGated || isContractGated) {
      // D-153 P2.C — pre-execution config-ref resolver. Kernel recipes
      // (notably `run-ingredient`, dispatched by every MCP per-
      // ingredient tool) pin the real ingredient via `config.X` rather
      // than hard-coding it in the recipe. At gate time both the
      // template + the substituted config value are known, so the
      // resolver hands the gate the real slug to evaluate against
      // `allowed_tools` / coarse `allowed_kinds × allowed_risk_tiers`.
      const resolveConfigRef = (template: string): string | undefined => {
        const match = /^\{\{\s*config\.([^}\s]+)\s*\}\}$/.exec(template);
        if (!match) return undefined;
        const value = (request.config as Record<string, unknown> | undefined)?.[match[1]!];
        return typeof value === 'string' ? value : undefined;
      };
      // D-187 slice 5 — the static walk's APPROVAL is op-risk × stage-trust
      // (`admitByOpRisk`, slice 4); the retired `policy_matrix` baseline + per-step
      // `.<contract_id>` overlay cell no longer feed the decision, so the `scan` /
      // overlay-cell resolver args are gone (slice 4 left them unconsumed; slice 5
      // removes the plumbing). The authoritative ACCESS gate (op-admission, Layer 1)
      // fires per-call at the gateway, not in this pre-run walk.
      // ── D-234 § 234.1 — THE RECEIVER'S CEILING, asked before anything runs ──
      //
      // ⛔⛔ THE RECEIVER HAD NO VOICE. Until this, B's only outcomes were "the
      // recipe runs" or "the contract denies at the door". There was no *"I got
      // this and I decline"* as a POLICY — so an unwilling receiver produced
      // either the silence § 19.4 calls the worst outcome for a correspondent,
      // or a contract denial the asker reads as a misconfiguration of their own
      // end. This is the missing third answer, and it is DELIVERED.
      //
      // 🔑 IT ROUTES THROUGH `handlePolicyGateDenial` RATHER THAN REFUSING ON ITS
      // OWN, and that is the whole reason it composes: that path already files a
      // denied run under its exchange ref (its own doc — "a DENIED run belongs to
      // its exchange as much as a successful one: from the far side a refusal and
      // a lost letter look identical, and only the ref can tell them apart"), and
      // it emits `RECIPE_POLICY_DENIED` — which § 21's `POLICY_CODES` already
      // classifies `policy`. So the asker is told *they refused you, do not
      // retry*, in the vocabulary that exists, with no new error code and no
      // second refusal shape to keep in step with the first.
      //
      // ⚠ CONTRACT-BEARING CALLERS ONLY. A ceiling is a statement about a PEER;
      // applying it to the owner's own runs would let a connection's config
      // refuse the owner their own recipe.
      // D-234 § 234.1 — ONE denial shape for every admission refusal (declared
      // `refuse`, an owner's decline, an un-keyable payload, and a pending ask).
      // ⚠ Four call sites, one builder: a second spelling of this would drift,
      // and the code it carries is what tells the asker "a human decided" rather
      // than "something broke".
      const admissionDenial = (detail: string): PolicyGateDenial => ({
        step_id: '',
        ingredient: recipe.recipe_id,
        // ⛔ NOT `tool_not_in_contract` — the tool IS in the contract and the peer
        // IS admitted and granted; a wrong code sends whoever diagnoses this to
        // inspect a contract that turns out to be correct.
        decision: { verdict: 'deny', code: 'peer_admission_refused', detail },
        phase: 'sequential',
      });
      const peerAdmissionDenial = await (async (): Promise<PolicyGateDenial | undefined> => {
        if (!executionSourceHasContract(executionSource)) return undefined;
        // ⛔⛔ THE KERNEL CARRIER IS NEVER SUBJECT TO THE CEILING, AND A WILDCARD
        // FOUND THIS THE FIRST TIME IT RAN. `run-ingredient` is what a fire
        // dispatches THROUGH, and it inherits the peer's execution source — so a
        // peer-wide `'*': 'refuse'` matched the carrier and refused the OWNER'S
        // OWN ANSWER, one hop after the ceiling had explicitly admitted the
        // recipe that was answering. Worse, the failure surfaces at the asker as
        // a refusal the owner never made.
        //
        // § 20.19 already states the line this crosses: the carrier "IS the
        // declaring recipe's op-step, wearing a recipe's costume", and recipes
        // are the grantable unit while ops inside one are not. A ceiling is an
        // opinion about a RECIPE an owner installed; nobody has an opinion about
        // kernel plumbing. Compared against the carrier's own definition rather
        // than a repeated literal, so this cannot drift from what actually
        // carries a fire.
        if (recipe.recipe_id === RUN_INGREDIENT_RECIPE.recipe_id) return undefined;
        const contractId = executionSourceContractId(executionSource);
        if (contractId === undefined) return undefined;
        const connectionName = peerConnectionForContract(deps, contractId);
        if (!connectionName) return undefined;
        const record = deps.connectionStore?.get('mcp', connectionName);
        if (!record) return undefined;
        let declared: unknown;
        try {
          declared = (JSON.parse(record.config_json ?? '{}') as Record<string, unknown>)[
            MCP_PEER_ADMISSION_CONFIG_KEY
          ];
        } catch {
          // ⚠ A connection whose config will not parse says nothing about
          // willingness. Falling through to the default is the same posture the
          // resolver takes for an absent key — this gate must not become the
          // place a malformed record starts refusing peers.
          return undefined;
        }
        const admission = resolveExchangeAdmission(declared, recipe.recipe_id);
        if (admission === 'auto_accept') return undefined;
        // ── D-234 § 234.1 — `ask`: has the owner already answered for THIS
        //    message? ────────────────────────────────────────────────────────
        //
        // ⛔⛔ NOTHING IS RE-DISPATCHED WHEN AN ASK IS ANSWERED, because you can
        // re-dispatch a REQUEST but not an IDENTITY: a peer's authority comes
        // from their live token presentation, and running their request later as
        // the OWNER would be escalation. So the decision is recorded and claimed
        // HERE, on a call the peer made themselves — authority is always live.
        //
        // ⚠ The identity is the message's CONTENT (contract + recipe + canonical
        // payload), hashed host-side. Keying on `exchange_ref` would be
        // forgeable: it is caller-supplied so it can round-trip, so a peer could
        // get message A approved and send B under A's ref.
        // ── D-234 § 234.2 — is this a REPLY WE ASKED FOR? ────────────────────
        //
        // ⛔ ORDER MATTERS AND `refuse` HAS ALREADY WON ABOVE. A durable "never
        // run this for this peer" means never, even for an answer we solicited;
        // correlation only relaxes the ASK.
        //
        // 🔑 THE PEER'S REF IS A LOOKUP KEY, NOT A CREDENTIAL — authority comes
        // from OUR OWN ROWS, so a ref we never opened finds nothing and falls
        // through to the ask. And correlation ADMITS but never AUTHORIZES: the
        // reply still runs under their contract, which still fences what the
        // landing recipe may do.
        if (admission === 'ask' && deps.auditLog !== undefined) {
          const inboundRef = (request.config as Record<string, unknown> | undefined)
            ?.exchange_ref;
          if (typeof inboundRef === 'string' && inboundRef !== '') {
            try {
              const rows = await deps.auditLog.listByExchangeRef(inboundRef, 200);
              if (isSolicitedReply(
                rows.map((r) => ({
                  recipe_id: r.recipe_id,
                  ...(r.contract_snapshot?.contract_id !== undefined
                    ? { contract_id: r.contract_snapshot.contract_id }
                    : {}),
                  ...(r.exchange_callback_op !== undefined
                    ? { callback_op: r.exchange_callback_op }
                    : {}),
                  ...(r.exchange_expected_contract_id !== undefined
                    ? { expected_contract_id: r.exchange_expected_contract_id }
                    : {}),
                })),
                { recipe_id: recipe.recipe_id, caller_contract_id: contractId },
              )) return undefined;
            } catch (e) {
              // ⚠ A failed lookup is NOT an admission. Falling through to the ask
              // is the safe direction: the owner is asked about something they
              // may well have solicited, which is a nuisance; admitting on a
              // failed read would be a peer walking past the gate because our
              // own store hiccuped.
              console.warn(
                '[peer-admission] correlation lookup failed: '
                + (e instanceof Error ? e.message : String(e)),
              );
            }
          }
        }
        if (admission === 'ask') {
          let identity: string;
          try {
            identity = peerAdmissionIdentity({
              contract_id: contractId,
              recipe_id: recipe.recipe_id,
              config: (request.config ?? {}) as Record<string, unknown>,
            });
          } catch {
            // ⛔ FAIL CLOSED, per `canonicalArgHash`'s own contract: a payload
            // whose identity cannot be computed must never MATCH a decision — a
            // collapsed hash would let one peer's approval admit another's
            // message. Refuse rather than ask, because an ask we cannot key
            // could never be answered for this message either.
            return admissionDenial(
              `'${recipe.recipe_id}' carries arguments whose identity cannot be computed, `
              + 'so it cannot be put to the owner. Refusing rather than guessing.',
            );
          }
          const claimed = deps.peerAdmissionStore?.claim(identity);
          if (claimed?.decision === 'accepted') return undefined;
          if (claimed?.decision === 'declined') {
            return admissionDenial(
              `the owner declined this request from the peer bound to connection `
              + `'${connectionName}'. This is a decision, not a fault.`,
            );
          }
          // No decision yet — raise once and refuse THIS attempt. ⚠ Best-effort:
          // a raise that fails must not become an accept, so the denial stands
          // either way and the peer simply asks again later.
          if (deps.preflightNotifier !== undefined && deps.peerAdmissionStore !== undefined) {
            if (deps.peerAdmissionStore.reserveAsk(identity)) {
              void raisePeerAdmissionAsk(deps.preflightNotifier, {
                admission_identity: identity,
                recipe_id: recipe.recipe_id,
                contract_id: contractId,
                connection_name: connectionName,
              // § 234.3 — the RECIPE names where its output is read; the HOST
              // turns that into an absolute link, because the public base URL is
              // a boot fact and `context.server.name` is only a display label.
              //
              // ⛔ THREE WAYS TO HAVE NO LINK, AND A LINK IS EMITTED ONLY WHEN
              // NONE OF THEM HOLD: the recipe named no surface, this server has
              // no public base URL, or the named recipe IS NOT INSTALLED HERE.
              // The third is the one worth code: the name travels in the SENDER's
              // recipe and is resolved on the RECEIVER, so it can name something
              // this server has never had. A dead link in the only notification
              // the owner gets reads as "nothing here" and as "couldn't find it"
              // at the same time — no link at all is the honest version.
                ...((): { owner_surface_url?: string } => {
                  const url = resolveOwnerSurfaceUrl(
                    recipe.metadata?.owner_surface,
                    (id) => deps.recipeStore.get(id) !== null,
                    deps.ownerSurfaceLink,
                  );
                  return url !== undefined ? { owner_surface_url: url } : {};
                })(),
              }).catch((e: unknown) => {
                deps.peerAdmissionStore?.releaseAsk(identity);
                console.warn(
                  `[peer-admission] raise failed for '${recipe.recipe_id}': `
                  + (e instanceof Error ? e.message : String(e)),
                );
              });
            }
          }
          return admissionDenial(
            `'${recipe.recipe_id}' needs the owner's decision before this server will `
            + 'run it for the peer bound to connection '
            + `'${connectionName}'. They have been asked. This is not a fault and not a `
            + 'retryable outage — ask again once they have answered.',
          );
        }
        return admissionDenial(
          `this server declines to run '${recipe.recipe_id}' for the peer bound to `
          + `connection '${connectionName}'. The owner set `
          + `\`${MCP_PEER_ADMISSION_CONFIG_KEY}\` to 'refuse' for it. This is a `
          + 'decision, not a fault — do not retry.',
        );
      })();
      if (peerAdmissionDenial !== undefined) {
        ensureLifecycleStarted();
        return await handlePolicyGateDenial({
          deps,
          recipe,
          request,
          internal,
          denials: [peerAdmissionDenial],
          lifecycle_run_id,
          run_id,
          dish_id,
          recipe_insight_id,
          commitFields,
        });
      }
      const gateResult = gateRecipeAgainstPolicy(
        recipe,
        executionSource,
        (slug) => deps.executorConfig.manifests.get(slug) ?? undefined,
        // Snapshot is mandatory for any source carrying a contract_id — the gate
        // throws when contract-bearing + absent (D-161 N.4: a `contracted_user`
        // OR a self-restricted `user_self`). A contract-free source ignores it;
        // passing `undefined` matches the system / unrestricted-user_self path.
        executionSourceHasContract(executionSource) ? request.contract_snapshot : undefined,
        resolveConfigRef,
        grantedRecipeSteps,
      );
      if (!gateResult.admit) {
        ensureLifecycleStarted();
        return await handlePolicyGateDenial({
          deps,
          recipe,
          request,
          internal,
          denials: gateResult.denials,
          lifecycle_run_id,
          run_id,
          dish_id,
          recipe_insight_id,
          commitFields,
        });
      }
      // The data a step touches has a switch of its own in the contract ("Your mail"), and so has reading the files an
      // email carries, both checked when the step runs. That was after the owner had been asked about the whole run and
      // said yes. A step every run takes is checked here too, by the same rules, before step 1: the owner's own runs
      // have no such data, and their own switch for the files. Not on a resume: a step already taken is not taken again.
      const switchDecision = (entry: string): AdmissionDecision => entry !== READ_FILE_OP
        ? evaluateScopeRestrictions(request.contract_snapshot?.scope_restrictions ?? [], entry)
        : deps.opAdmissionGate?.isOpGranted(executionSource, entry) === false
          ? { verdict: 'deny', code: 'op_not_granted', detail: grantRefusalSentence(`'${entry}'`, isOwnersOwnCall(executionSource), 'Ops') }
          : { verdict: 'admit' };
      const settled = { config: buildHeldConfigSnapshot(recipe.variables as Record<string, unknown> | undefined, request.config ?? {}) };
      const off = internal.resume_from !== undefined ? [] : recipeDataSwitches(recipe, (slug) => deps.executorConfig.manifests.get(slug),
        (attachments) => hasMailSendAttachment(attachments, settled as unknown as NamespaceStores))
        .flatMap(({ entry, certain, step_id, ingredient, phase }) => {
          const decision = switchDecision(entry);
          return decision.verdict === 'deny' ? [{ entry, certain, denial: { step_id, ingredient, phase, decision } }] : [];
        });
      // One only some runs reach is still asked about: the question says the switch is off (`switches_off`).
      switchesOff = [...new Set(off.map(({ entry }) => entry))];
      const refusedData = off.filter(({ certain }) => certain);
      if (refusedData.length > 0) {
        ensureLifecycleStarted();
        return await handlePolicyGateDenial({
          deps,
          recipe,
          request,
          internal,
          denials: refusedData.map(({ denial }) => denial),
          data_switches: [...new Set(refusedData.map(({ entry }) => entry))],
          lifecycle_run_id,
          run_id,
          dish_id,
          recipe_insight_id,
          commitFields,
        });
      }
    }
  }

  // D-136 P7.E §A.13.5 — when the recipe was triggered via MCP, gate
  // every enrichment read on the topic's `mcp_exposed` policy. The
  // engine's `readEnrichmentRow` (`enrichment-or-fetch` transform path)
  // wraps via `createEnrichmentReader(..., { gate_mcp_private: true })`;
  // the kernel `enrichment-list` ingredient path picks up the same
  // gate via the threaded `trigger_source` in StepMeta (kernel.ts ➜
  // bin.ts ➜ handleEnrichmentList).
  const isMcpTriggeredRecipe = request.trigger_source === 'mcp';

  // ⛔⛔ FILES THIS RUN CAPTURED ITSELF. A `response_capture` op (Home
  // Assistant's `camera.snapshot`) lands the vendor's bytes as a `data.file` and
  // hands the run its `file_ref`; handing that ref to an `ai-*` step reads the
  // bytes back. D-172 I-4 gates every such read on `data-file-read`, so a
  // caller holding an `ai-*` grant cannot exfiltrate the OWNER's files by
  // passing `{ file_ref }` — and that gate stays whole for every other file.
  // But a picture this run just took is not the owner's existing data: the op
  // that took it already passed this run's gate, exactly the reasoning that
  // lets a run-scoped `temp` ref resolve ungated (D-185 §3.2). Requiring the
  // general grant here left a webhook door — which grants only the ops its
  // recipe names — unable to look at the picture it had just been allowed to
  // take, and granting the door `data-file-read` instead would have let any AI
  // step in a pushed run read ANY file, including one a crafted delivery
  // points at. So the run remembers what IT captured (filled only by the
  // capture path below, never by a caller), and the read of exactly those
  // files rides the `ai-*` admission. ⚠ Per process run: a run resumed after
  // a hold starts with an empty set, so a file captured before the hold needs
  // the grant — fail-closed, never open.
  const capturedFilesThisRun = new Set<string>();

  // The per-call admission's inputs, one object for both of its readers: the gateway's
  // probe at dispatch (`evaluateAdmission`, below) and the catalog gateway's check before
  // it asks the owner (`operationRefusal`, below), so the two cannot disagree.
  const singleOperationAdmissionDeps = (): Omit<SingleOperationAdmissionDeps, 'onRecipeCoverage'> => ({
    source: executionSource!,
    manifest: slug => deps.executorConfig.manifests.get(slug),
    contract_snapshot: request.contract_snapshot,
    contractScan: deps.contractScan,
    opAdmissionGate: deps.opAdmissionGate,
    contractOverlay: deps.contractOverlay,
    granted_recipe_steps: grantedRecipeSteps,
    recipeCoversOp: opId => coverageIsInherited
      || recipeCoversOp(recipe.recipe_id, opId, resolveRecipeCoverage()),
    ...(internal.trial === true ? { trial: true as const } : {}),
  });

  // The gateway's batch preview stops at 4 KiB and the fallback executor has none.
  // Keep a loop's resolved message until the hold, for the check of its cover.
  const loopMessages = new Map<string, Record<string, unknown>>();
  const messages = recipeMessageReader(recipe, {
    manifestOf: (slug) => deps.executorConfig.manifests.get(slug), ...(runPackOps ? { packs: runPackOps } : {}),
  }, executionSource, stores, deps.ownerMailboxAddresses ?? (() => deps.listSendCapableMailboxes?.().map((box) => box.address) ?? []));

  // D-157 P1 slice 4 — per-call admission probe. Closes over the run's
  // typed `ExecutionSource` + the manifest registry so the gateway can
  // evaluate `(channel × actor × contract_id)` for the *real* ingredient
  // slug at dispatch time (vs. the static pre-run walk that fires once
  // upstream). Returns `null` when the slug is unknown — the gateway
  // treats null as admit (the dispatch will hit the executor's own
  // missing-manifest path, which is the right surface for that error).
  // The closure is constructed only when the static walk has already
  // run for this source (the same `POLICY_GATED_*` channel sets) so
  // per-call probing stays in lockstep with the static gate.
  const evaluateAdmission:
    | ((
        slug: string,
        input: Record<string, unknown>,
        operationId?: string,
        stepId?: string,
      ) => AdmissionDecision | null)
    | undefined =
    executionSource !== undefined
      && (POLICY_GATED_SYSTEM_CHANNELS.has(executionSource.channel)
        || POLICY_GATED_USER_CHANNELS.has(executionSource.channel)
        || POLICY_GATED_CONTRACT_CHANNELS.has(executionSource.channel))
        ? (() => {
            // Per-slug admission probe — the single primitive both the
            // dispatched tool AND a SECONDARY op (D-172 P2 `data-file-read`,
            // below) run through, so a mail-send carrying attachments is gated
            // on the SAME `(channel × actor × contract_id)` policy the
            // `data-file-read` ingredient dispatch would be. Returns null when
            // the slug is unknown (the gateway treats null as admit — the
            // dispatch hits the executor's own missing-manifest surface).
            const admitByPolicy = createSingleOperationAdmission({
              ...singleOperationAdmissionDeps(),
              onRecipeCoverage: overlayOpId => {
                if (!deps.auditLog) return;
                void deps.auditLog.logActivity({
                  activity_id: `rca_${String(overlayOpId)}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                  timestamp: Date.now(), action: 'recipe_coverage_admission', target: String(overlayOpId),
                  // D-327 — the agreement the run was made under, so the Contracts
                  // page counts one agreement's runs rather than everyone's. A source
                  // with no contract of its own reaches coverage only through the
                  // owner arm of `grantingRecipeEntry`, so it is the owner's.
                  detail: JSON.stringify({ granting_recipe: grantedByRecipe,
                    recipe_id: recipe.recipe_id, run_id: lifecycle_run_id,
                    contract_id: (executionSource && executionSourceContractId(executionSource))
                      ?? OWNER_CONTRACT_ID }),
                }).catch(() => {});
              },
            });
            // 2026-12-25 — and a write over a value changed since the automation last wrote it asks every time.
            const admitOne: typeof admitByPolicy = (slug, input, ...rest) => {
              const decision = admitByPolicy(slug, input, ...rest);
              if (deps.recordNow === undefined || !isKeptRecordWrite(slug)) return decision;
              // ⛔ Resolved: a step's values are still references here (`{{step.news.monetary_value}}`).
              const args = gatewayResolve(slug)(input);
              return askOverChangedValue(decision, deps.recordNow(slug, args));
            };
            const probe = (
              slug: string,
              input: Record<string, unknown>,
              // Grant-foundation slice 2a/2b — forwarded to `admitOne` for the
              // PRIMARY dispatch. The secondary `data-file-read` probes below
              // pass no surface op key, but `admitOne` now derives the kernel op
              // id from the slug (slice 2b), so they gate as
              // `core.storage.data-file-read` on the op axis — exactly the
              // D-172 I-4 intent (the inner file read is independently
              // op-scopable, not silently op-exempt).
              operationId?: string,
              // D-409 — the step dispatching, so a write an AI step decided takes the AI's ceiling.
              stepId?: string,
            ): AdmissionDecision | null => {
              if (deps.situationAccess) {
                try {
                  assertKernelReadScope(deps.situationAccess, slug, executionSource);
                  const scoped = createReadScope(deps.situationAccess, executionSource).limited;
                  const manifest = deps.executorConfig.manifests.get(slug);
                  if (scoped && manifest && ['connection', 'records'].includes(manifest.kind ?? '')) {
                    return { verdict: 'deny', code: 'tool_not_in_contract', detail: SPHERE_READ_REFUSAL };
                  }
                } catch (error) { return { verdict: 'deny', code: 'tool_not_in_contract', detail: error instanceof Error ? error.message : SPHERE_READ_REFUSAL }; }
              }
              // D-172 P2 (review F2) — a `mail-send` carrying `attachments`
              // reads `data.file` content bytes out of the warehouse INSIDE
              // `MailCollection.send` (via the otherwise-ungated
              // `handleFileRead`). That inner read MUST be policy-gated for THIS
              // call's `(channel × actor × contract_id)` scope, exactly as a
              // first-class `data-file-read` ingredient dispatch would be —
              // otherwise an actor granted `mail-send` but DENIED
              // `data-file-read` could exfiltrate arbitrary file bytes by
              // attaching them (D-172 I-4 / A.8: file content leaves the
              // warehouse ONLY through the policy-gated, audited file.read).
              // We compose the gate at the boundary: the mail-send dispatch is
              // admissible only if `data-file-read` is ALSO admissible. A
              // `data-file-read` DENY short-circuits and is returned, so the
              // gateway raises `PreflightDeniedError` BEFORE the inner dispatch
              // ever reaches `MailCollection.send` → `provider.send` is never
              // called (fail-closed). A non-deny `data-file-read` verdict
              // (`'ask'` — unreachable for the `read` tier today, but treated
              // conservatively) likewise blocks the read by surfacing through
              // the send's own decision; only an explicit `data-file-read`
              // ADMIT lets the send fall through to its own admission.
              //
              // Review F2 finding A — the attachment-presence test MUST mirror
              // EXACTLY what the kernel `mail-send` case treats as attachment-
              // bearing. That is `normalizeMailSend`
              // (packages/contracts/src/mail-compose/normalize.ts), which wraps a
              // SINGLE value into an array (`attachments: 'file:abc'` →
              // `['file:abc']`) and forwards it to `MailCollection.send` →
              // `handleFileRead`. A test keyed on `Array.isArray(...)` alone would
              // let a STRING attachment skip this probe and read file bytes
              // ungated. So: a non-empty STRING or a non-empty ARRAY both count as
              // attachment-bearing here.
              //
              // ⚠ THIS COMMENT NAMED `coerceStringArray` UNTIL 2026-09-20, AND THAT
              // FUNCTION HAS NEVER TOUCHED ATTACHMENTS — it coerces `mail-move`'s
              // label arrays and nothing else. The conclusion was right and the
              // cited mechanism was wrong, which is the shape that survives review:
              // an auditor checking the claim opens a function that does not do it.
              //
              // ⛔ AND THE ELEMENT TYPE STILL MUST NOT BE CHECKED HERE. Since
              // D-172's attachment union an element may be a run-scoped
              // `TempFileRef` rather than a record id; over-matching to "non-empty"
              // keeps such a send inside this probe, which is the fail-closed side.
              if (
                isOutboundSendSlug(slug)
                && slug === 'mail-send'
                && hasMailSendAttachment(input.attachments, stores)
              ) {
                const fileReadDecision = admitOne(
                  DATA_FILE_READ_INGREDIENT_SLUG,
                  // The secondary op's own input shape — a single `record_id`
                  // read. `deriveDispatchScope` ignores the input for a
                  // `storage`-kind op (`data-file-read` resolves to the fixed
                  // `data.file` scope — review F2.B special-case), so the per-ref
                  // record_id is immaterial to the policy cell — one probe covers
                  // every ref, since they all target the same `data-file-read`
                  // scope under the same cell. The gate is the SAME
                  // `evaluatePreflightAdmission` the `data-file-read` ingredient
                  // dispatch runs through: the contract's per-tool `allowed_tools`
                  // (and any `data.file` `scope_restrictions`) decide it.
                  { record_id: '' },
                );
                // Review F2 finding C — a `null` `data-file-read` decision means
                // the `data-file-read` MANIFEST is absent from the registry. We
                // must NOT fall through to the mail-send admission on null: the
                // inbound file collection + `fileReadDeps` register off
                // `cacheBlobs`, INDEPENDENT of manifest loading (and the manifest
                // loader silently skips missing / malformed bundled JSON). So a
                // packaging / registry drift can leave `data.file` READABLE while
                // the gate's secondary probe goes blind — re-opening the F2 hole.
                // Fail CLOSED: if we cannot evaluate the file-read policy, we must
                // not let the attachment read happen. Synthesize a `deny` (reusing
                // the `tool_not_in_contract` code `admitOne` returns when a tool is
                // not grantable) so the gateway raises `PreflightDeniedError`
                // before `MailCollection.send`. On a genuinely file-substrate-less
                // build the send would fail at `MailCollection.send` with
                // `MAIL_SEND_ATTACHMENT_UNRESOLVABLE` anyway (no file-read deps
                // wired) — denying earlier at the gate is the same outcome,
                // fail-closed.
                // The secondary `data-file-read` probe is a HARD precondition for
                // an attachment-bearing mail-send: it must ADMIT outright. Three
                // non-admit verdicts, handled distinctly so each keeps its precise
                // fail-closed cause:
                //
                // Review F2.C — `null` = the `data-file-read` MANIFEST is absent
                // (packaging/registry drift: the file collection + fileReadDeps
                // register off `cacheBlobs`, INDEPENDENT of manifest loading, and
                // the loader silently skips malformed bundles). We can't evaluate
                // the policy, so we must not read → synthesized deny.
                if (fileReadDecision === null) {
                  return {
                    verdict: 'deny',
                    code: 'tool_not_in_contract',
                    detail:
                      `mail-send carries attachments but the '${DATA_FILE_READ_INGREDIENT_SLUG}' ` +
                      `policy could not be evaluated (manifest absent) — refusing the file read fail-closed (D-172 review F2.C)`,
                  };
                }
                // Review F2 (3rd pass, resume-path ask-leak) — an `ask` must NOT
                // be returned verbatim. The gateway would treat it as an ask for
                // the OUTER `mail-send` slug, PAUSE the run, and on resume the
                // mail-send approval grant (`stepMeta.preflight_admitted`, target
                // slug `mail-send`) would satisfy it — a mail-send approval
                // DOUBLING as the `data-file-read` approval, never producing an
                // explicit data-file-read admit. `ask` IS reachable: a contract
                // with `approval_required: ['read']` makes `data-file-read`
                // (risk_tier `read`) ask. Convert it to a synthesized deny so no
                // pausable mail-send ask is ever created — a read that needs
                // approval must be granted to `data-file-read` directly, not ridden
                // on the mail-send approval.
                if (fileReadDecision.verdict === 'ask' && !currentPreapprovalIo()?.coversMailAttachmentAsks(input)) {
                  return {
                    verdict: 'deny',
                    code: 'tool_not_in_contract',
                    detail:
                      `mail-send carries attachments but '${DATA_FILE_READ_INGREDIENT_SLUG}' did not admit ` +
                      `(verdict: ask — requires approval) — refusing the file read fail-closed; grant ` +
                      `'${DATA_FILE_READ_INGREDIENT_SLUG}' directly rather than approving it via the mail-send ` +
                      `grant (D-172 review F2 resume-path ask-leak)`,
                  };
                }
                // A genuine `deny` is SAFE returned verbatim: a deny is TERMINAL
                // (the gateway raises `PreflightDeniedError`, no pause/resume), so
                // there is no conflation risk — and verbatim preserves the SPECIFIC
                // cause (allowlist `tool_not_in_contract` or scope
                // `scope_not_in_restrictions` on `data.file`) for the audit/error.
                if (fileReadDecision.verdict === 'deny') {
                  return fileReadDecision;
                }
              }
              // D-172 P5 / N.8 (codex P1 cache-bypass fold) — the SECOND
              // secondary `data-file-read` op: an `ai-*` call whose `llm.data`
              // resolves to a `data.file` ref. The LLM adapter reads its content
              // bytes (`resolveAiFileRef`) and the ai result is CACHEABLE
              // (category 'ai', risk 'read'), so a later actor admitted for the
              // ai-* tool but DENIED `data-file-read` could be served the prior
              // authorized run's file-derived result from the L1 ingredient
              // cache / peer query WITHOUT reaching the in-adapter gate. Gate it
              // HERE — the gateway boundary runs BEFORE the L1 cache + peer query
              // (it is the OUTERMOST executor wrapper), so a deny short-circuits
              // before any cached file-derived content is served, exactly as the
              // mail-send attachment case above. (The L2 stepCache, which
              // short-circuits before the gateway, is closed by the ai-* L2
              // exclusion in the stepCache wiring.)
              //
              // The gateway passes RAW input (refs resolve in the dispatch
              // layer), so a dynamic `llm.data: '{{step.f}}'` is a template
              // STRING here. Resolve BOTH `llm.data` AND `llm.content_parts`
              // against the run stores (the SAME `resolveDeep` the adapter's
              // resolver uses) and gate on the RESOLVED values, because
              // `resolveAiFileRef` decides whether to read the file off the
              // RESOLVED input:
              //   - a dynamic `llm.data` ref → resolve before the file-ref test,
              //     else dynamic refs (the common authoring shape) slip the gate;
              //   - `content_parts` must be tested RESOLVED too — a ref that
              //     resolves to `undefined` (e.g. `{{context.missing}}`) is
              //     PRESENT raw but absent to the adapter, which then reads the
              //     file. Skipping the gate on the raw-present-but-resolved-absent
              //     `content_parts` would let a denied actor be served a cached
              //     file-derived ai result (same resolved cache key) — the codex
              //     P1 review-2 bypass. So skip ONLY when the RESOLVED
              //     `content_parts` is non-undefined (the adapter then skips the
              //     read → no file content → no probe needed).
              // A non-file `llm.data` (text) resolves to a non-file value →
              // `extractFileRecordId` null → no probe → the ai-* call is admitted
              // on its own merits (a narrow actor's text ai-* is never blocked).
              if (isBatchCapableAISlug(slug)) {
                const resolvedAi = resolveDeep(
                  { d: input['llm.data'], cp: input['llm.content_parts'] },
                  stores,
                ) as { d: unknown; cp: unknown };
                const aiFileRecordId = resolvedAi.cp === undefined
                  ? extractFileRecordId(resolvedAi.d)
                  : null;
                if (aiFileRecordId !== null && !capturedFilesThisRun.has(aiFileRecordId)) {
                  // A file this run captured itself rides the `ai-*` admission
                  // (`capturedFilesThisRun`); every other file is probed.
                  // The same fixed `data.file` scope as the mail-send case
                  // (`deriveDispatchScope` ignores the record_id for `data-file-read`,
                  // review F2.B), so one probe covers the ref.
                  const fileRefDecision = admitOne(DATA_FILE_READ_INGREDIENT_SLUG, { record_id: '' });
                  // Fail-closed handling identical to the mail-send case: `null`
                  // (manifest absent), `'ask'` (grant `data-file-read` directly,
                  // never ride the ai-* grant), and `'deny'` all block the read.
                  if (fileRefDecision === null) {
                    return {
                      verdict: 'deny',
                      code: 'tool_not_in_contract',
                      detail:
                        `ai-* '${slug}' reads a 'data.file' ref but the '${DATA_FILE_READ_INGREDIENT_SLUG}' `
                        + `policy could not be evaluated (manifest absent) — refusing the file read fail-closed `
                        + `(D-172 review F2.C / P1 cache-bypass fold)`,
                    };
                  }
                  if (fileRefDecision.verdict === 'ask' && !currentPreapprovalIo()?.coversAiFileAsk(input, extractFileRecordId(resolvedAi.d)!)) {
                    return {
                      verdict: 'deny',
                      code: 'tool_not_in_contract',
                      detail:
                        `ai-* '${slug}' reads a 'data.file' ref but '${DATA_FILE_READ_INGREDIENT_SLUG}' did not `
                        + `admit (verdict: ask — requires approval) — refusing fail-closed; grant `
                        + `'${DATA_FILE_READ_INGREDIENT_SLUG}' directly rather than via the ai-* grant `
                        + `(D-172 P1 cache-bypass fold)`,
                    };
                  }
                  if (fileRefDecision.verdict === 'deny') {
                    return fileRefDecision;
                  }
                }
              }
              // D-166 — the use-counter decrement that used to live here (gated on
              // the `'admit'` verdict) moved to the gateway's actual-proceed point
              // via `recordDispatchUse` (built below). The probe never observed the
              // approval-resume path: a paused dispatch re-enters with the SAME
              // `'ask'` verdict and is admitted by the engine's resume grant
              // (`stepMeta.preflight_admitted`) INSIDE the gateway, so the
              // `'admit'`-gated record never fired for it — an undercount. The
              // proceed point IS reached on a resumed-and-approved dispatch, so
              // recording there counts every boundary-crossing dispatch exactly once
              // (success, failure, or in_doubt — spec :253) and never on the static
              // pre-run walk (this probe is the per-dispatch boundary, spec :251; the
              // walk is per-run).
              return admitOne(slug, input, operationId, stepId === undefined ? undefined : {
                ...(aiDecidedWrites.has(stepId) ? { ai_decided: true } : {}),
                ...(ownerOnlyWrites.has(stepId) ? { owner_only: true } : {}),
              });
            };
            // D-410 slice 1a — inside an AI automation, the cell decides every call this probe admits or holds, in
            // place of the trust ceiling, every standing permission and the learner (§15.2): a refusal stands, and an
            // ask carries a lift reason no stand-in passes. Outside every AI automation nothing changes. A catalog
            // surface dispatch (`operationId`) was decided by the catalog gateway's own cell, so it is not graded
            // again here as the read it crosses this gate as.
            return (slug: string, input: Record<string, unknown>, operationId?: string, stepId?: string): AdmissionDecision | null => {
              const decision = probe(slug, input, operationId, stepId);
              if (decision === null || operationId !== undefined) return decision;
              if (aiAutomationOf(executionSource) === undefined) {
                if (decision.verdict === 'deny') return decision;
                const read = messages(slug, stepId);
                if (!read) return decision;
                // Keep the same defaults and omissions as the gateway's preview for a loop's self-check.
                const manifest = deps.executorConfig.manifests.get(slug);
                const args = manifest ? actionIdentityBasis(manifest, input, gatewayResolve(slug), { surfaceDispatch: false })
                  : gatewayResolve(slug)(input);
                if (stepId && stores.item !== undefined) loopMessages.set(stepId, args);
                return read(args).length ? askOverMessageGap(decision) : decision;
              }
              // The rank reads the op's own tier, or the owner's when it is stricter: an owner's raise tightens, a
              // lowering never loosens. The owner moves the rank itself through its own field (D-410 slice 1b).
              const declared = deps.executorConfig.manifests.get(slug)?.risk_tier ?? 'write';
              const risk = decision.verdict === 'ask'
                && (RISK_TIER_RANK[decision.risk_tier] ?? 0) > (RISK_TIER_RANK[declared] ?? 0) ? decision.risk_tier : declared;
              const paused = deps.aiAutomationPaused?.(aiAutomationOf(executionSource)?.automation_id);
              // D-410 slice 10, part 4 — and its Auto, as its dish holds it now.
              const autoOn = deps.aiAutomationAutoOn?.(aiAutomationOf(executionSource)?.automation_id);
              // D-410 slice 4a — and the case, which the owner may hold (ruling 15).
              const heldCase = aiAutomationOf(executionSource)?.case_id;
              const caseHeld = heldCase !== undefined ? deps.aiAutomationCaseHeld?.(heldCase) : undefined;
              // D-410 slice 1b — the owner's own rank for this kernel op: D-211's row, keyed by its slug (§3.4, 9).
              const ownerRank = deps.contractScan === undefined ? undefined
                : readOwnerOperationOverride({ scan: deps.contractScan, ingredient_id: slug, operation_id: slug })?.rank;
              // D-410 slice 11 — the call as it will run. The gateway hands a kernel op its step's input unresolved (what a
              // commit keeps), and a case's decision covers a call by its values: the order it moves, the address it
              // sends to. Read as given, `{{step.order_key}}` matched no order, and D-200's own run asked again for each
              // write after the owner's Make it (found by slice 11's paid document, driven live). So the cell reads it
              // resolved over the run's live stores, as the gateway hashes it; one that does not resolve stays as given,
              // which only asks more.
              const args = ((): Record<string, unknown> => {
                try {
                  return gatewayResolve(slug)(input);
                } catch {
                  return input;
                }
              })();
              return gridAdmission({
                source: executionSource, op: slug, risk, args, base: decision,
                ...(ownerRank !== undefined ? { ownerRank } : {}),
                ...(paused !== undefined ? { paused } : {}),
                ...(autoOn !== undefined ? { autoOn } : {}),
                ...(caseHeld !== undefined ? { held: caseHeld } : {}),
              }) ?? decision;
            };
          })()
        : executionSource === undefined
          && request.trigger_source === 'housekeeping'
          ? (slug: string): AdmissionDecision | null => {
              const manifest = deps.executorConfig.manifests.get(slug);
              // Catalog-form dispatch performs its operation-specific lookup in
              // catalog-gateway. Preserve every pre-D-211 source-less simple
              // dispatch unless a global exact-operation ruling exists.
              if (!manifest || isCatalogForm(manifest)) return null;
              const ownerOverride = readOwnerOperationOverride({
                scan: deps.contractScan,
                ingredient_id: slug,
                operation_id: slug,
              });
              if (ownerOverride === undefined) return null;
              return admitByOpRiskWithoutQualityLifts({
                slug,
                risk_tier: manifest.risk_tier,
                ceiling: CONTRACTED_DEFAULT_TRUST_CEILING,
                owner_override: ownerOverride,
                offer_owner_override: true,
              });
            }
          : undefined;

  // D-346 follow-up (2026-11-08) — the refusal the probe above would give a catalog action
  // its caller may not use, for the catalog gateway to give BEFORE it asks the owner. The
  // probe runs only as the action dispatches, after the owner said yes, so an action
  // switched off for its caller was held for their approval and then refused. Only the
  // grant: a refusal that reads the dispatch's own input (a connection, a path) stays with
  // the probe or the gateway's own checks. A second admission, without the coverage log, so
  // a covered step is logged once, at dispatch. Defined exactly when the probe's gated
  // branch is (a source on a policy-gated channel).
  // D-188 / the owner's ruling of 2026-11-08 — and a paused server: nothing new is asked
  // during a pause, so a caller the pause stops is refused before the ask, in the words
  // the commit gateway would give it at dispatch (`PreflightDeniedError`'s own message).
  const operationRefusal: ((slug: string, operation_key: string) => OperationRefusal | undefined) | undefined =
    evaluateAdmission !== undefined && executionSource !== undefined
      ? ((admit) => (slug: string, operation_key: string): OperationRefusal | undefined => {
          const decision = admit(slug, {}, operation_key);
          if (decision?.verdict !== 'deny') return undefined;
          if (decision.code === 'op_not_granted') return { code: 'op_not_granted', message: decision.detail };
          if (decision.code === 'server_paused') {
            return { code: 'server_paused', message: new PreflightDeniedError(slug, decision.code, decision.detail).message };
          }
          return undefined;
        })(createSingleOperationAdmission(singleOperationAdmissionDeps()))
      : undefined;

  // D-196 — reserve a deferred direct-MCP base +1 at the REAL post-approval
  // proceed point (idempotent with an outer reservation). If the dispatch is a
  // D-162 batch whose multiplicity came from caller-owned wire input — including
  // through a transform/AI/foreach step graph — reserve N-1 more before any effect. The
  // request-local session commits only when the enclosing MCP call completes,
  // so a later run failure/cancellation releases all N.
  const customerUsageForDispatch = deps.customerUsage;
  const reserveDispatchUsage: NonNullable<
    Parameters<typeof wrapWithCommitGateway>[1]['reserveDispatchUsage']
  > | undefined =
    customerUsageForDispatch !== undefined
    && executionSource?.channel === 'mcp'
      ? (slug, unresolvedInput, surfaceOperationKey, stepId): void => {
          const reserveBase = (): void => {
            const admission = customerUsageForDispatch.reserveOnce(
              DIRECT_MCP_TOOL_CALL_BASE_RESERVATION_KEY,
              {
                tool_name: 'direct-mcp-business',
                usage_kind: 'tool_call',
                units: 1,
              },
            );
            if (!admission.admitted) {
              throw new RpcError(
                'usage_limit_exceeded',
                admission.message,
                429,
              );
            }
          };
          if (!isBatchCapableAISlug(slug)) {
            reserveBase();
            return;
          }
          const manifest = deps.executorConfig.manifests.get(slug);
          if (!manifest) {
            reserveBase();
            return;
          }
          const merged = mergeManifestStepInput(manifest.input, unresolvedInput, {
            trustedSurfaceDispatch: surfaceOperationKey !== undefined,
          });
          const customerControlled =
            customerUsageInlineRecipe
            || customerControlsD162Batch({
              recipe,
              mergedArgs: merged,
              callerRootKeys: customerUsageCallerRootKeys,
              ...(stepId !== undefined ? { stepId } : {}),
              getIngredientKind: (s) =>
                deps.executorConfig.manifests.get(s)?.kind,
              getIngredientManifestInput: (s) =>
                deps.executorConfig.manifests.get(s)?.input,
            });
          // Seller-authored literal/IO fan-out is one outer call. Avoid even
          // resolving its values (which can include vault refs) when no caller
          // authority can affect multiplicity.
          if (!customerControlled) {
            reserveBase();
            return;
          }
          const resolved = resolveDeep(merged, stores) as Record<string, unknown>;
          if (
            isAIBatchMode(resolved)
            && (resolved['llm.data'] as unknown[]).length === 0
          ) {
            const marked = customerUsageForDispatch.markZeroUnitReservation(
              DIRECT_MCP_TOOL_CALL_BASE_RESERVATION_KEY,
            );
            if (!marked.admitted) {
              throw new RpcError(
                'usage_limit_exceeded',
                marked.message,
                429,
              );
            }
            return;
          }
          reserveBase();
          const extraUnits = customerControlledD162ExtraUnits({
            slug,
            resolvedInput: resolved,
            customerControlled,
          });
          if (extraUnits === 0) return;
          const admission = customerUsageForDispatch.reserve({
            tool_name: `batch.call:${slug}`,
            usage_kind: 'tool_call',
            units: extraUnits,
          });
          if (!admission.admitted) {
            throw new RpcError(
              'usage_limit_exceeded',
              admission.message,
              429,
            );
          }
        }
      : undefined;

  // D-166 — record one contract use at the gateway's actual-proceed point
  // (the relocation of the decrement OFF the per-call probe above). The
  // closure re-resolves the active, in-scope `.<contract_id>` overlay per
  // slug — a cheap synchronous `contract_definition` store get — and
  // decrements the matched contract's `uses_remaining`. The gateway fires
  // it once per dispatch that crosses the boundary (success, failure, OR
  // in_doubt), so an approval-resumed dispatch (verdict still `'ask'`,
  // admitted via the resume grant) is now counted — closing the undercount
  // the probe-time record left open. Gated to the same (executionSource ×
  // POLICY_GATED channel) set as `evaluateAdmission`, plus an overlay
  // resolver to record against; absent ⇒ nothing to record (additive,
  // exactly as before a contract is minted). `executionSource` +
  // `overlayForUse` are `const`s narrowed by the ternary condition, so the
  // closure captures them non-undefined without `!`.
  const overlayForUse = deps.contractOverlay;
  const recordDispatchUse: ((slug: string) => void | object) | undefined =
    executionSource !== undefined
    && overlayForUse !== undefined
    && (POLICY_GATED_SYSTEM_CHANNELS.has(executionSource.channel)
      || POLICY_GATED_USER_CHANNELS.has(executionSource.channel)
      || POLICY_GATED_CONTRACT_CHANNELS.has(executionSource.channel))
      ? (slug: string): void | object => {
          const reviewedTake = deps.preapprovalRuntime?.recordDispatchUse(executionSource, slug, overlayForUse);
          if (reviewedTake) return reviewedTake === true ? undefined : reviewedTake;
          // Meter the contract's use iff the overlay reports this dispatch meterable.
          // No op id is threaded: the metering op axis RETIRED (home #2 —
          // `contract_grant` owns op admission), so the scope match gates on
          // channel×actor×ingredient, not op; the former slice-2a op-id mirror is
          // moot. An op-PRESENT out-of-scope op never reaches here (the op gate
          // denies it before the proceed point). An op-ABSENT dispatch by an
          // op-scoped contract DOES meter — a fail-safe over-count, spec `:253`
          // "every dispatch decrements". (The gateway still passes an `operationId`
          // arg per the seam type; it is ignored.)
          //
          // ⚠ THE LEGACY ARM IS NOT DEAD CODE — every hand-built overlay double
          //   lands here, and a bare optional call would have made all of them
          //   silently meter NOTHING.
          if (overlayForUse.takeDispatchUse === undefined) {
            if (overlayForUse.shouldMeterUse(executionSource, slug)) {
              overlayForUse.recordUse(executionSource);
            }
            return;
          }
          // ⛔⛔ THE POSITION DOES NOT MOVE — ONLY THE CLAMP BECOMES A REFUSAL.
          //
          // This lane was already reservation-before-yield: `commit-gateway.ts`
          // calls this "before crossing the boundary, synchronously ahead of the
          // `inner` dispatch … so it never widens the bounded-contract use race".
          // What it could not do was REFUSE: `recordUse` clamps at 0, and
          // `shouldMeterUse` above it matches SCOPE only and never reads
          // `uses_remaining`. So a spent contract kept dispatching and kept
          // reporting 0, and only the raw-op lane's wider window made it visible.
          //
          // 🔑 BECAUSE THE DECREMENT STAYS PUT, EXHAUSTION TIMING IS UNCHANGED, and
          // D-261 F18 is not newly reachable here: taking the last unit already
          // made the contract `exhausted` at exactly this instant under
          // `recordUse`. That is why this needs no `withContractDispatchReservation`
          // wrap, unlike the raw-op lane where the take moved earlier.
          const take = overlayForUse.takeDispatchUse(executionSource, slug);
          if (take.kind === 'refused') {
            // Denying by THROW is this call site's established contract: the
            // seller reservation immediately above it does the same thing
            // ("A denial throws and prevents dispatch"), from the same position,
            // before any pending row or effect.
            throw new RpcError(
              'contract_use_exhausted',
              'This contract\'s use limit is spent: it was revoked, has expired, or has no '
                + 'remaining uses.',
              429,
            );
          }
          // ⛔ THE CHARGE STANDS, EXACTLY AS `recordUse` LEFT IT. This lane has
          //   never refunded at the proceed point — a `writePending` failure below
          //   over-counts by one and says so in its own comment — so settling as
          //   "crossed" preserves the documented accounting rather than quietly
          //   changing a second thing while fixing the first. Giving that unit
          //   back is a separate, deliberate change: the gateway would have to
          //   report the failure back to this seam, which it does not today.
          overlayForUse.settleDispatchUse?.(take, true);
          return take.kind === 'taken' ? take.token : undefined;
        }
      : undefined;

  // D-177 P2 — the Gateway's session-grant seam (N.4). The Gateway hands its
  // per-call envelope fields (slug / trusted op key / resolved connection /
  // risk tier / P1b hashes / run identity); this closure completes the match
  // context with the run's RECIPE identity — `bound_recipe` pins BOTH halves,
  // so a re-authored recipe (different content hash) fails the match and
  // holds for a fresh approval. `hashRecipe` is deterministic, so it is
  // memoized once per run (every dispatch shares it; computed lazily on the
  // first ask-branch lookup — admit/deny verdicts never pay it). Wired only
  // when a resolver is present (`sessionGrantResolverForRun` is the narrowed
  // const the closures capture, mirroring `overlayForUse` above); absent ⇒
  // the Gateway dep is omitted and every `ask` holds exactly as pre-D-177.
  // D-402 slice F5 (§7.10) — what let each of this run's writes through without asking: recorded where
  // each gate's host lets one through, carried on the response (`let_through`). It only counts.
  const letThrough = createRunLetThrough(() => (runIdentity !== undefined ? preapprovalCallerOf(runIdentity.source) : undefined));
  // D-423 P3a — for an app that is told of it: what the emails this run reads bring, one list with the recipes it
  // starts, whose answers it passes on. Read off the steps' results at the end (`broughtByStep`).
  const toldOfSignInMail = deps.tellsOfSignInMail?.(request.execution_source);
  const broughtByMail = parentRun?.sign_in_mail ?? (toldOfSignInMail !== undefined ? [] : undefined);
  const sessionGrantResolverForRun = deps.sessionGrantResolver;
  // D-202 task 4a — the narrowed quality-delegation resolver the gateway
  // closure captures (mirroring `sessionGrantResolverForRun`); absent ⇒ the
  // Gateway's quality dep is omitted and every `ask` holds exactly as pre-D-202.
  const qualityGateResolverForRun = deps.qualityGateResolver;
  let runRecipeHashMemo: string | undefined;
  // D-177 P3 — at-most-one-grant-per-approval: an ordinary `foreach` gated step
  // re-dispatches per iteration, each carrying the same resume markers, and
  // the one upstream approval mints exactly one grant — the FIRST iteration's
  // envelope (the only coherent `'exact'`-mode choice; multi-item coverage is
  // P5a's batch mode). Per-run closure state, so a fresh run never inherits it.
  let sessionGrantMinted = false;
  const sessionGrantDecision = internal.resume_from?.session_grant_decision;
  // D-177 P5a — per-run claim memo: an ordinary `foreach` gated step re-dispatches
  // per iteration, each carrying the SAME `preflight_batch_claim` marker;
  // one member covers the whole gated step (exactly as one approval does
  // today), so the first iteration claims durably and the rest ride it. A
  // chunk-bounded resume clears the marker after its current item.
  // Per-run closure state — a fresh run (or an agent replay, which is a
  // separate run) never inherits the memo and must claim for itself.
  const claimedBatchMembers = new Set<string>();
  // D-177 N.11 rule 5 (slice D) — the per-session forwarded-sender candidate
  // lookup, paired with the gateway-extracted `destination_emails` on the
  // match context AND the consume call (containment checked at match,
  // RE-VERIFIED at the store — 5.a). Attached only when the dispatch carries
  // destinations (a destination-less envelope can never scoped-match, so the
  // lookup is skipped); a throwing lookup degrades to no candidates (the
  // scoped arm fails closed to ask).
  const scopedCandidatesFor = (
    channel_session_id: string | undefined,
  ): ReadonlyArray<ScopedSenderCandidate> | undefined => {
    if (deps.scopedSenderCandidates === undefined) return undefined;
    if (channel_session_id === undefined) return undefined;
    try {
      return deps.scopedSenderCandidates(channel_session_id);
    } catch {
      return undefined;
    }
  };
  // D-177 N.14 — the door-binding supply: a DOOR dispatch carries its governing
  // contract id into every grant match / mint / consume, where the matcher's
  // asymmetric door clauses bind on it (a bound grant requires equality; a door
  // ctx never matches an unbound grant). Owner / contract-free runs supply
  // nothing — existing user_self grants match byte-identically.
  //
  // N.14.6 — the door families are the reception visitor (`anonymous`) and the
  // DELEGATED mcp bearer. The mcp arm cannot be read off the actor: the channel
  // forces the owner's own stdio client to `contracted_user` + a `contract_id`
  // too, so `isDoorDispatchSource` consults the token. Classify with the SHARED
  // predicate, never by hand here.
  const doorRunSource = runIdentity?.source;
  const doorSourceContractId =
    doorRunSource !== undefined && isDoorDispatchSource(doorRunSource)
      ? executionSourceContractId(doorRunSource)
      : undefined;
  // The owner-vs-door discriminator itself, threaded to the matcher's door
  // clause. Supplied on EVERY mcp dispatch (owner included): absence means
  // "delegated" there, so omitting it would strip the owner's own client of its
  // grants — loudly, which is the failure direction we chose.
  const doorRunMcpTokenId =
    doorRunSource !== undefined && doorRunSource.channel === 'mcp'
      ? doorRunSource.mcp_token_id
      : undefined;
  const sessionGrants:
    | {
        match: (call: SessionGrantGateCall) => string | null;
        consume: (
          contract_id: string,
          call?: {
            canonical_payload_hash?: string;
            pinned_projection_hash?: string;
            destination_emails?: ReadonlyArray<string>;
            operation_id?: string;
          },
        ) => boolean;
        claimBatchMember: (
          contract_id: string,
          member_id: string,
          call: { arg_shape_hash: string; canonical_payload_hash: string },
        ) => boolean;
        mint: (call: SessionGrantMintGateCall) => void;
      }
    | undefined =
    sessionGrantResolverForRun !== undefined
      ? {
          match: (call: SessionGrantGateCall): string | null => {
            if (unconfirmedSender() !== undefined) return null;
            // Slice D — pair the gateway-extracted destinations with the live
            // per-session sender candidate index (the 5.d containment inputs).
            const candidates =
              call.destination_emails !== undefined
                ? scopedCandidatesFor(call.channel_session_id)
                : undefined;
            return sessionGrantResolverForRun.match({
              ...call,
              ...(candidates !== undefined
                ? { scoped_sender_candidates: candidates }
                : {}),
              // N.14 — the door binding (host-supplied off the run's own
              // source; the gateway call never carries it).
              ...(doorSourceContractId !== undefined
                ? { source_contract_id: doorSourceContractId }
                : {}),
              // N.14.6 — the owner-vs-door discriminator the door clause reads.
              // Supplied for the OWNER's mcp client too: absence classifies as a
              // door, so an omission here would refuse the owner's own grants.
              ...(doorRunMcpTokenId !== undefined
                ? { mcp_token_id: doorRunMcpTokenId }
                : {}),
              recipe_id: recipe.recipe_id,
              recipe_hash: (runRecipeHashMemo ??= hashRecipe(recipe)),
              // D-177 N.15 — an inline recipe carries the AI's own call.
              ...(request.recipe !== undefined ? { recipe_inline: true } : {}),
            });
          },
          consume: (
            contract_id: string,
            call?: {
              canonical_payload_hash?: string;
              pinned_projection_hash?: string;
              destination_emails?: ReadonlyArray<string>;
              operation_id?: string;
            },
          ): boolean => {
            // Slice D — the store's scoped arm RE-VERIFIES containment at the
            // proceed point (5.a), so the consume call carries the SAME pair:
            // the matched destinations + a FRESH candidate read (the index
            // only grows within a turn, so the match-time candidates remain).
            const candidates =
              call?.destination_emails !== undefined
                ? scopedCandidatesFor(runIdentity?.channel_session_id)
                : undefined;
            // N.14 — the store re-verifies the door binding at the spend
            // (same pairing rule as the scoped candidates above).
            const withDoor =
              doorSourceContractId !== undefined
                ? { ...(call ?? {}), source_contract_id: doorSourceContractId }
                : call;
            const spent = sessionGrantResolverForRun.consume(
              contract_id,
              withDoor !== undefined && candidates !== undefined
                ? { ...withDoor, scoped_sender_candidates: candidates }
                : withDoor,
            );
            if (spent) letThrough.record('grant');
            return spent;
          },
          claimBatchMember: (
            contract_id: string,
            member_id: string,
            call: { arg_shape_hash: string; canonical_payload_hash: string },
          ): boolean => {
            // The memo deliberately keys on (grant, member) WITHOUT the
            // hashes: a `foreach` gated step's later iterations resolve
            // DIFFERENT per-item args, and one member covers the whole
            // gated step exactly as one approval does today — only the
            // FIRST claim (the dispatch the ask enumerated) is
            // hash-verified; the loop rides the same approval.
            const memo = [contract_id, member_id].join(' ');
            if (claimedBatchMembers.has(memo)) { letThrough.record('grant'); return true; }
            const claimed = sessionGrantResolverForRun.claimBatchMember(
              contract_id,
              member_id,
              {
                ...call,
                // N.14.6 — the door binding, host-supplied off the run's own
                // source exactly as `match` / `consume` above. The claim is a
                // SPEND (it burns a member + decrements the budget), so the
                // store re-verifies the binding here too.
                ...(doorSourceContractId !== undefined
                  ? { source_contract_id: doorSourceContractId }
                  : {}),
              },
            );
            if (claimed) { claimedBatchMembers.add(memo); letThrough.record('grant'); }
            return claimed;
          },
          mint: (call: SessionGrantMintGateCall): void => {
            if (sessionGrantMinted) return;
            sessionGrantMinted = true;
            sessionGrantResolverForRun.mint({
              ...call,
              // N.14 — a door hold's mint binds the grant to its door.
              ...(doorSourceContractId !== undefined
                ? { source_contract_id: doorSourceContractId }
                : {}),
              recipe_id: recipe.recipe_id,
              recipe_hash: (runRecipeHashMemo ??= hashRecipe(recipe)),
              ...(sessionGrantDecision !== undefined ? {
                approved_action_ref: sessionGrantDecision.approval_ref,
                decision_version: sessionGrantDecision.version,
              } : {}),
            });
          },
        }
      : undefined;

  // D-202 task 4a — the Gateway's QUALITY-delegation seam. The Gateway hands the
  // coarse `(recipe, op)` envelope (slug + trusted op key); this closure completes
  // it with the run's RECIPE identity — `bound_recipe` pins BOTH halves, so a
  // template edit (different content hash) stops matching and the draft re-surfaces
  // for review (the v1 whole-template reset). Shares the deterministic
  // `runRecipeHashMemo` with the session-grant closure (computed lazily on the first
  // ask-branch lookup). `getSwitches` reads the persisted Switch A/B state live so a
  // kill-switch flip takes effect on the next ask. Wired only when a resolver is
  // present; absent ⇒ the Gateway dep is omitted and every `ask` holds as pre-D-202.
  const qualityDelegations:
    | {
        match: (
          call: Omit<QualityDelegationMatchContext, 'recipe_id' | 'recipe_hash'>,
        ) => boolean;
        getSwitches: () => QualityGateSwitches;
      }
    | undefined =
    qualityGateResolverForRun !== undefined
      ? {
          match: (
            call: Omit<QualityDelegationMatchContext, 'recipe_id' | 'recipe_hash'>,
          ): boolean => {
            if (unconfirmedSender() !== undefined) return false;
            const delegated = qualityGateResolverForRun.match({
              ...call,
              recipe_id: recipe.recipe_id,
              recipe_hash: (runRecipeHashMemo ??= hashRecipe(recipe)),
            });
            if (delegated) letThrough.record('grant');
            return delegated;
          },
          getSwitches: (): QualityGateSwitches =>
            qualityGateResolverForRun.switches(),
        }
      : undefined;

  // D-335 slice F — the Gateway's pass seam for held browser writes. Who is the run's caller,
  // the recipe is the run's, and the site is the page's origin as the Bridge reads it now (for
  // opening, the address's). A read that finds no pass is kept for the hold that follows, so
  // its ask names the element without asking the Bridge twice (`heldBrowserTargetRead`).
  let lastBrowserTargetRead:
    | { readonly memo: string; readonly read: Promise<HeldBrowserTarget | undefined> }
    | undefined;
  const browserTargetMemo = (slug: string | undefined, input: unknown): string => {
    const call = input !== null && typeof input === 'object' ? input as Record<string, unknown> : {};
    // Slice J — a sequence's steps name its elements.
    return JSON.stringify([slug ?? null, call.page ?? null, call.ref ?? null, call.selector ?? null, call.steps ?? null]);
  };
  const describeBrowserTarget = (
    slug: string | undefined,
    input: unknown,
    step_id: string,
    listRead?: HeldBrowserRead,
  ): Promise<HeldBrowserTarget | undefined> => describeHeldBrowserTarget({
    dispatcher: deps.executorConfig.bridgeDispatcherRef?.(),
    ...(listRead ? { listRead } : {}),
    manifests: { get: (manifestSlug) => deps.executorConfig.manifests.get(manifestSlug) ?? null },
    slug,
    input,
    run_id,
    step_id,
    ...(deps.heldBrowserDescribeTimeoutMs !== undefined ? { timeoutMs: deps.heldBrowserDescribeTimeoutMs } : {}),
    // D-335 slice AQ — so the ask names the file an upload step puts into a page.
    ...(deps.executorConfig.browserFiles !== undefined ? { files: deps.executorConfig.browserFiles } : {}),
  });
  const heldBrowserTargetRead = (
    slug: string | undefined,
    input: unknown,
    step_id: string,
    listRead?: HeldBrowserRead,
  ): Promise<HeldBrowserTarget | undefined> => {
    const memo = browserTargetMemo(slug, input);
    const kept = lastBrowserTargetRead?.memo === memo ? lastBrowserTargetRead.read : undefined;
    lastBrowserTargetRead = undefined;
    return kept ?? describeBrowserTarget(slug, input, step_id, listRead);
  };
  // D-341 slice A — how many of this run's browser writes the conversation's "Don't ask about
  // browser actions" let through: named in the run's answer, which the model reads.
  let requestPassWrites = 0;
  // D-341 slice B5 (ruling 11) — a scheduled prompt's pre-approval of its browser actions, spent a
  // use at a time where the switch is.
  const useScheduledPromptBrowser = createScheduledPromptBrowserUse({
    store: deps.triggerPreapprovals,
    ...(deps.auditLog !== undefined ? { auditLog: deps.auditLog } : {}),
  });
  // D-402 slice H4 (§7.6, §8 item 7) — the browsers this run's settings name, by setting: what a caller's
  // pre-approval holds each site's writes to, and what the question records with its answer. A browser
  // setting changed under "Always" is not covered, so the run asks again.
  const runBrowsers: PreapprovalBrowsers = runBrowsersOf(recipe, request.config ?? {});
  /** D-402 slice H4c — each browser step's browser, by step: what the question's check of a site pass reads. */
  const stepBrowsers = new Map(browserStepNeeds(recipe, request.config ?? {}).map((need) => [need.step_id, need.browser_id]));
  /** D-402 slice H4c (§4.2 item 8) — the browser a write runs in, for a recipe that names its browsers:
   *  its step's `bridge_id`, when that is one of the run's browser settings. A site pass records it, so a
   *  pass granted in one browser lets no other through. A caller's own choice of browser (a Browser
   *  Toolkit call's) is no setting of the run, so its passes are as they were. */
  const browserOfCall = (input: unknown): { browser?: string; browser_name?: string } => {
    const id = input !== null && typeof input === 'object' ? (input as { bridge_id?: unknown }).bridge_id : undefined;
    if (typeof id !== 'string' || !Object.values(runBrowsers).includes(id)) return {};
    // D-402 slice H4d — and its name, as the owner gave it: the ask says its answers are for it alone.
    const name = deps.executorConfig.bridgeDispatcherRef?.()?.listBrowsers?.().find((browser) => browser.browser_id === id)?.name;
    return { browser: id, ...(name !== undefined ? { browser_name: name } : {}) };
  };
  /** D-423 P3b — where what this browser write types came from. */
  const typedOriginOf = async (slug: string, input: unknown, target: HeldBrowserTarget | undefined): Promise<TypedOrigin | undefined> =>
    deps.typedOrigin?.({ slug, input, ...(target !== undefined ? { target } : {}), pages: processPagesRead.of(pagesReader.id), reader: pagesReader.kind });
  /** D-423 P3c — the owner's standing yes to a sender's sign-in codes on a site, for a step that names a code and holds none.
   *  None for a run no pass can name: a schedule's, an event's. */
  const signInCodesOf = (site: string, input: unknown): StandingCodes | undefined => {
    const session = runIdentity?.channel_session_id;
    const offer = deps.browserPasses === undefined ? undefined
      : browserPassOfferFor({ source: runIdentity?.source, recipe_id: recipe.recipe_id, site, channel_session_id: session, ...browserOfCall(input) });
    return offer === undefined ? undefined : {
      use: (sender) => useBrowserPass(deps.browserPasses, browserCodePassKey(offer.key, sender), session) !== undefined,
      allow: (sender, answer) => allowCodesFrom(deps.browserPasses, offer, sender, answer),
    };
  };
  const recordPassUse = (pass: BrowserPassRow, codeFrom?: string) => {
    // D-402 — the app's pass until this job ends says so: it stands only while the job does.
    letThrough.record(pass.kind === 'session' && pass.channel_session_id?.startsWith('job:') === true ? 'job_pass' : 'site_pass');
    if (deps.auditLog !== undefined) {
      const at = Date.now();
      void deps.auditLog.logActivity({
        activity_id: `browser_pass_used_${run_id}_${at}_${Math.random().toString(36).slice(2, 8)}`,
        timestamp: at,
        action: 'browser_pass_used',
        target: pass.pass_id,
        detail: JSON.stringify({
          run_id, recipe_id: recipe.recipe_id, site: pass.key.site, kind: pass.kind,
          principal: pass.key.principal.kind,
          ...(pass.key.upload ? { upload: pass.key.upload.kind } : {}),
          ...(codeFrom !== undefined ? { sign_in_codes_from: codeFrom } : {}),
        }),
      }).catch(() => {});
    }
  };
  const activeUploadJob = (): BrowserPassJob | undefined => {
    if (!browserJob || runSource?.channel !== 'mcp') return undefined;
    const current = (deps.browserJobs ?? processBrowserJobs).activeJob({ mcp_token_id: runSource.mcp_token_id,
      agent_id: runSource.agent_id });
    return current && browserJobSession(current.job_id) === browserJob.channel_session_id ? browserJob : undefined;
  };
  const planUpload = (input: unknown, site: BrowserPassOffer | undefined) =>
    browserUploadPlan(input, site, deps.executorConfig.browserFiles, record_id =>
      runSource?.channel === 'mcp' && evaluateAdmission?.(DATA_FILE_READ_INGREDIENT_SLUG, { record_id })?.verdict === 'admit');
  const browserPasses: BrowserPassHooks | undefined =
    deps.browserPasses !== undefined && runIdentity !== undefined
      ? {
          admit: async ({ slug, input }): ReturnType<BrowserPassHooks['admit']> => {
            const identity = runIdentity!;
            // D-335 slice X — a batch that only reads, scrolls, waits and points changes nothing and asks
            // nothing. Since 2026-11-23 it may open the tabs it reads too (the owner: "make all reads & open
            // as normal read permission"): opening a page is a read, so any tab is recorded as its to open.
            if (stripCorePrefix(slug) === 'dom-act' && await browserBatchReadsOnly({
              dispatcher: deps.executorConfig.bridgeDispatcherRef?.(),
              manifests: { get: (manifestSlug) => deps.executorConfig.manifests.get(manifestSlug) ?? null },
              input,
              run_id,
              ...(deps.heldBrowserDescribeTimeoutMs !== undefined ? { timeoutMs: deps.heldBrowserDescribeTimeoutMs } : {}),
            })) {
              browserBatchAdmissions.record(run_id, input, { open: 'any' });
              return true;
            }
            // D-430. Run before all general browser shortcuts, including the
            // chat switch. No match must leave the transfer on the review path.
            if (stripCorePrefix(slug) === 'dom-act' && browserBatchUploads(input)) {
              const read = describeBrowserTarget(slug, input, 'browser-pass');
              lastBrowserTargetRead = { memo: browserTargetMemo(slug, input), read };
              const target = await read;
              const job = activeUploadJob();
              const site = browserPassOfferFor({
                source: identity.source, recipe_id: recipe.recipe_id, channel_session_id: identity.channel_session_id,
                site: browserPassSiteFor(slug, input, target && 'origin' in target ? target : undefined),
                ...browserOfCall(input), ...(job ? { job } : {}),
              });
              const refresh = () => planUpload(input, site);
              const plan = refresh();
              const allowed = plan && useBrowserUpload(deps.browserPasses, plan, refresh, () => activeUploadJob()?.channel_session_id);
              if (!allowed) return 'ask';
              lastBrowserTargetRead = undefined;
              recordPassUse(allowed.pass);
              return allowed.permit;
            }
            // D-341 slice B5 (ruling 11) — a scheduled prompt's own pre-approval of its browser
            // actions: every Browser Toolkit write of its runs, on any site, as the chat's switch lets
            // them through, standing for the prompt's text. The Bridge still refuses the owner's
            // listed sites, and a secret is still asked for at its step.
            if (useScheduledPromptBrowser(identity.source) !== undefined) {
              if (stripCorePrefix(slug) === 'dom-act') browserBatchAdmissions.record(run_id, input, { open: 'any' });
              letThrough.record('trigger');
              return true;
            }
            // D-341 slice A — a request approved ahead: the owner's chat, with its switch on, lets every
            // browser write through, on any site its tabs go. The Bridge still refuses the owner's
            // listed sites, and a secret is still asked for at its step.
            const request = useBrowserRequestPass(deps.browserPasses, identity.source, identity.channel_session_id);
            if (request !== undefined) {
              requestPassWrites += 1;
              letThrough.record('switch');
              if (stripCorePrefix(slug) === 'dom-act') browserBatchAdmissions.record(run_id, input, { open: 'any' });
              if (deps.auditLog !== undefined) {
                const at = Date.now();
                void deps.auditLog.logActivity({
                  activity_id: `browser_pass_used_${run_id}_${at}_${Math.random().toString(36).slice(2, 8)}`,
                  timestamp: at,
                  action: 'browser_pass_used',
                  target: request.channel_session_id,
                  detail: JSON.stringify({ run_id, recipe_id: recipe.recipe_id, kind: 'request', principal: 'owner_chat',
                    started_at: request.started_at, uses: request.uses }),
                }).catch(() => {});
              }
              return true;
            }
            let target: HeldBrowserTarget | undefined;
            if (slug !== 'dom-open') {
              const read = describeBrowserTarget(slug, input, 'browser-pass');
              lastBrowserTargetRead = { memo: browserTargetMemo(slug, input), read };
              target = await read;
            }
            const offer = browserPassOfferFor({
              source: identity.source,
              recipe_id: recipe.recipe_id,
              site: browserPassSiteFor(slug, input, target !== undefined && 'origin' in target ? target : undefined),
              channel_session_id: identity.channel_session_id,
              ...browserOfCall(input),
            });
            // D-423 P3b — a sign-in code that has just come asks here too: a pass for the site, or the owner's yes to a run of
            // a chat's or an app's, was given before it came. Only a pass for its sender's codes covers it. What the owner set
            // up to run unattended goes on as it did. A look-up that fails leaves the ask standing.
            const mustAsk = preapprovalCaller !== undefined ? 'ask' : false;
            const codeAsks = (typed: TypedOrigin | undefined): boolean => typed?.sign_in_code === true && (offer === undefined || typed.code_from === undefined
              || standingBrowserPass(deps.browserPasses, browserCodePassKey(offer.key, typed.code_from), identity.channel_session_id) === undefined);
            let typed: TypedOrigin | undefined;
            try { typed = await typedOriginOf(slug, input, target); } catch { return mustAsk; }
            if (codeAsks(typed)) return mustAsk;
            // Nor does either cover a code a sequence picks up on its way (`browser-batch-admission.ts`).
            const beforeTyping = deps.typedOrigin === undefined ? {} : { asksBeforeTyping: async (text: string, step: number) => {
              const element = target !== undefined && 'steps' in target ? target.steps?.[step - 1] : undefined;
              const hidden = element !== undefined && 'protected' in element && element.protected;
              return codeAsks(await typedOriginOf('dom-write', { value: text },
                target !== undefined && 'title' in target ? { ...target, protected: hidden } : target));
            } };
            // Read only if the caller's yes lets it through, next.
            if (mustAsk === 'ask' && stripCorePrefix(slug) === 'dom-act') browserBatchAdmissions.record(run_id, input, { open: 'any', ...beforeTyping });
            if (offer === undefined) return false;
            // D-402 (2026-11-23) — then an AI app's pass "until this job ends", while this run is in that job.
            const sitePass = useBrowserPass(deps.browserPasses, offer.key, identity.channel_session_id)
              ?? (browserJob !== undefined && offer.key.principal.kind === 'ai_app'
                ? useBrowserPass(deps.browserPasses, offer.key, browserJob.channel_session_id) : undefined);
            // D-423 P3b — the pass for the code covers typing it. What else a sequence does needs the site's.
            const codePass = typed?.sign_in_code === true && (sitePass !== undefined || stripCorePrefix(slug) === 'dom-write')
              ? useBrowserPass(deps.browserPasses, browserCodePassKey(offer.key, typed.code_from!), identity.channel_session_id) : undefined;
            const pass = sitePass ?? codePass;
            if (pass === undefined) return false;
            lastBrowserTargetRead = undefined;
            // Slice X — a batch the pass let through may open a tab on the pass's site only.
            if (stripCorePrefix(slug) === 'dom-act') browserBatchAdmissions.record(run_id, input, { open: new Set([offer.key.site]), ...beforeTyping });
            recordPassUse(pass, codePass !== undefined ? typed?.code_from : undefined);
            return true;
          },
        }
      : undefined;

  // D-341 slice B1 — a trigger's standing pre-approval: the run a schedule, an event trigger, a
  // webhook, an armed auto-run (B1b) or a reception form (B4) started makes the writes the owner
  // named for this recipe version without asking. The key is the run's, never the call's: the
  // trigger from the authenticated source, the version from the run, the op from the recipe's own
  // step, which the engine names. The same host answers the commit gateway (a single-op
  // ingredient) and the catalog gate (a catalog op).
  const triggeredRun = runIdentity !== undefined ? triggeredRunOf(runIdentity.source) : undefined;
  // D-341 slice B6 (ruling 12) — a recipe a scheduled prompt's AI started, pre-approved recipe by
  // recipe: its installed version and the prompt's, never an inline recipe, a connection the AI chose
  // or a vault it gave. Counted per occurrence of the prompt, however many runs it starts.
  const promptRun = triggeredRun === undefined && runIdentity !== undefined && request.recipe === undefined
    && request.vault === undefined && !callerChoseConnection(request, authoredRecipe)
    ? scheduledPromptRunOf(runIdentity.source) : undefined;
  const preapprovedRun: TriggeredRun | undefined = triggeredRun
    ?? (promptRun !== undefined ? { trigger: promptRun.trigger, prompt_sha256: promptRun.prompt_sha256 } : undefined);
  // D-341 slice B7 (ruling 14) — what a CRM's catalog op serves, for a vendor-neutral write's call.
  const neutralWriteOf = createNeutralWriteOf({
    manifestOf: (slug) => deps.executorConfig.manifests.get(slug),
    ...(deps.localManifestStore !== undefined ? { localManifestStore: deps.localManifestStore } : {}),
  });
  // Named on the first write the run holds, once the run's packs are known (`runPackOps`).
  const preapprovedStepOps = () => recipeStepOps(authoredRecipe, {
    manifestOf: (slug) => deps.executorConfig.manifests.get(slug),
    ...(runPackOps !== undefined ? { packs: runPackOps } : {}),
  });
  // D-402 slice F2 (§7.6) — else the pre-approvals the run's caller holds: the owner's chats or an AI
  // app, for this recipe version, this run's own first. By the run's caller, version and id.
  const preapprovalCaller = preapprovedRun === undefined && runIdentity !== undefined
    ? preapprovalCallerOf(runIdentity.source) : undefined;
  /** D-423 P3b — the yes that lets this run's writes through: to this run, or to its recipe for good. For the words of a
   *  question that asks all the same. */
  const callerYes = (): 'run' | 'recipe' | undefined => {
    if (preapprovalCaller === undefined || deps.triggerPreapprovals === undefined) return undefined;
    const own = { recipe_id: authoredRecipe.recipe_id, recipe_sha256: authoredRecipeSha256 }, outer = internal.outer_caller_run;
    const row = deps.triggerPreapprovals.listCallers().find((one) =>
      callerPreapprovalCovers(one, { caller: preapprovalCaller, ...own, run_id, browsers: runBrowsers })
      || (outer !== undefined && callerPreapprovalCovers(one, { caller: preapprovalCaller, ...outer, nested: own })));
    return row === undefined ? undefined : row.run_id !== undefined ? 'run' : 'recipe';
  };
  const triggerPreapprovals: TriggerPreapprovalHooks | undefined =
    deps.triggerPreapprovals !== undefined && preapprovedRun !== undefined
      ? countedAdmission(createTriggerPreapprovalAdmission({
          store: deps.triggerPreapprovals, run: preapprovedRun, recipe_id: authoredRecipe.recipe_id,
          recipe_sha256: authoredRecipeSha256, run_id: promptRun?.run_id ?? run_id,
          stepOps: preapprovedStepOps,
          neutralWriteOf,
          ...(deps.auditLog !== undefined ? { auditLog: deps.auditLog } : {}),
        }), () => letThrough.record('trigger'), () => unconfirmedSender() !== undefined)
      : deps.triggerPreapprovals !== undefined && preapprovalCaller !== undefined
        ? createCallerPreapprovalAdmission({
            store: deps.triggerPreapprovals, caller: preapprovalCaller, recipe_id: authoredRecipe.recipe_id,
            recipe_sha256: authoredRecipeSha256, run_id, browsers: runBrowsers,
            stepOps: preapprovedStepOps,
            neutralWriteOf,
            ...(deps.auditLog !== undefined ? { auditLog: deps.auditLog } : {}),
            onUse: ({ this_run }) => letThrough.record(this_run ? 'this_run' : 'always'),
            // D-402 ruling 17 — a run another recipe's run started: covered by the outermost run's answer too.
            ...(internal.outer_caller_run !== undefined ? { outer: internal.outer_caller_run } : {}),
          })
        : undefined;

  // D-348 slice 5 — the rule the owner accepted for the request the chat turn that started this run
  // is part of: a held call on it goes ahead without asking, at either gate. A run resumed after an
  // approval carries no request (its options are the resumer's), and asks.
  // D-409 slice 3 — a run the owner started by hand, or one of the owner's automation, learns under its recipe and
  // how it was started (`chainRecipeStartOf`), so its rule is the recipe's: a held call goes ahead without asking
  // only when every address it names is on it. A resumed run is the same run, and carries the same.
  const chainRecipe = request.execution_source !== undefined ? chainRecipeStartOf(request.execution_source) : undefined;
  const chainRules: ChainRuleHooks | undefined =
    deps.chainRules !== undefined && internal.chain_request_key !== undefined
      && request.execution_source !== undefined && teachesChains(request.execution_source)
      ? countedAdmission(createChainRuleAdmission({
          rules: deps.chainRules, key_hash: internal.chain_request_key, run_id,
          recipe_id: recipe.recipe_id, recipe_source_hash: authoredRecipeHash,
          ...(deps.auditLog !== undefined ? { auditLog: deps.auditLog } : {}),
          ...(deps.now !== undefined ? { now: deps.now } : {}),
        }), () => letThrough.record('rule'))
      : deps.chainRules !== undefined && chainRecipe !== undefined
        ? countedAdmission(createRecipeChainRuleAdmission({
            rules: deps.chainRules, recipe: { recipe_id: recipe.recipe_id, started: chainRecipe }, run_id,
            recipe_source_hash: authoredRecipeHash,
            ...(deps.auditLog !== undefined ? { auditLog: deps.auditLog } : {}),
            ...(deps.now !== undefined ? { now: deps.now } : {}),
          }), () => letThrough.record('rule'), () => unconfirmedSender() !== undefined)
        : undefined;

  // D-410 slice 2 — in a run nobody watches, which records each call made or changed, with the run and what started it
  // (spec §8, §15.6). The gate stamps only such a run's calls; the store keeps each entry while its record exists.
  const ledgerRunKind = ledgerRunKindOf(request.execution_source);
  const recordLedger = deps.runRecordLedger !== undefined && ledgerRunKind !== undefined
    ? (stamps: readonly LedgerStamp[]): void => {
        const started = request.execution_source as { dish_id?: unknown; trigger_id?: unknown; schedule_id?: unknown };
        const text = (value: unknown): string | undefined => (typeof value === 'string' && value.length > 0 ? value : undefined);
        const dish_id = text(request.dish_id) ?? text(started.dish_id);
        const trigger_id = text(started.trigger_id), schedule_id = text(started.schedule_id);
        deps.runRecordLedger!.stamp(stamps, {
          run_id, run_kind: ledgerRunKind, recipe_id: recipe.recipe_id, at: (deps.now ?? Date.now)(),
          ...(dish_id !== undefined ? { dish_id } : {}),
          ...(trigger_id !== undefined ? { trigger_id } : {}),
          ...(schedule_id !== undefined ? { schedule_id } : {}),
          ...((doubt) => (doubt !== undefined ? { starting_email: doubt } : {}))(unconfirmedSender()),
        });
      }
    : undefined;

  // D-339 slice 12a — a read held at `always` the owner lets this run's caller make without asking:
  // their chats' "Allow" for a Body's numbers. Audited once a run, as the first read it lets through.
  let bodyNumbersReadAudited = false;
  const heldReads = deps.bodyNumbers !== undefined
    ? bodyNumbersHeldReads({
        setting: deps.bodyNumbers,
        source: request.execution_source,
        onAdmit: (operation_id) => {
          if (bodyNumbersReadAudited || deps.auditLog === undefined) return;
          bodyNumbersReadAudited = true;
          const at = Date.now();
          void deps.auditLog.logActivity({
            activity_id: `body_numbers_read_allowed_${run_id}_${at}`,
            timestamp: at,
            action: 'body_numbers_read_allowed',
            target: operation_id,
            detail: JSON.stringify({ run_id, recipe_id: recipe.recipe_id, principal: 'owner_chat' }),
          }).catch(() => {});
        },
      })
    : undefined;

  // 2026-11-04 — a held browser write whose page or element the Bridge says has gone fails
  // instead of being asked: the approval could only end in the same error. The read is the one
  // the ask would show: a pass check's read of this same call is reused, and one made here is
  // kept for the hold that follows (`heldBrowserTargetRead`).
  const browserTargets: BrowserTargetHooks = {
    refusal: async ({ slug, input }): Promise<Error | undefined> => {
      const memo = browserTargetMemo(slug, input);
      let read = lastBrowserTargetRead?.memo === memo ? lastBrowserTargetRead.read : undefined;
      if (read === undefined) {
        read = describeBrowserTarget(slug, input, 'browser-target');
        lastBrowserTargetRead = { memo, read };
      }
      const refusal = heldBrowserTargetRefusal(slug, await read, input);
      if (refusal !== undefined) lastBrowserTargetRead = undefined;
      return refusal;
    },
  };

  // D-177 catalog-gate session-grant loop — the catalog gate's match / consume
  // / mint seam (engine `CatalogSessionGrantHooks`). A catalog operation holds
  // at the ENGINE catalog gate (before the commit Gateway, whose read-tier
  // catalog dispatch never reaches its own grant seam), so this is a SEPARATE
  // wiring of the same `sessionGrantResolverForRun`. The catalog gate owns only
  // the per-op envelope (slug / operation_id / connection / tier / hashes); this
  // closure adds the run-level context it lacks — channel / actor / session off
  // `runIdentity`, and the recipe identity — exactly as the commit-gateway
  // closure does for its own gate. All three modes run here: exact, batch
  // (`claimBatchMember` shares the per-run claim memo with the commit-gateway
  // closure — one member covers the whole gated step incl. every `foreach`
  // iteration), and open (`resolveOpenProjection` — the catalog variant of the
  // commit gateway's walk closure, gated on the OP's `authority_args` opt-in).
  // Shares the per-run `sessionGrantMinted` dedup with the commit-gateway
  // closure (one approval ⇒ one grant; the two gates never both mint for one
  // gated step). Wired only when both a resolver and run identity are present.
  const catalogSessionGrants: CatalogSessionGrantHooks | undefined =
    sessionGrantResolverForRun !== undefined && runIdentity !== undefined
      ? {
          match: (call: CatalogGrantCall): string | null => {
            if (unconfirmedSender() !== undefined) return null;
            // Slice D — same pairing as the commit-gateway closure: the
            // catalog gate extracted the destinations; the host supplies the
            // live per-session sender candidate index (5.d).
            const candidates =
              call.destination_emails !== undefined
                ? scopedCandidatesFor(runIdentity.channel_session_id)
                : undefined;
            return sessionGrantResolverForRun.match({
              channel: runIdentity.source.channel,
              actor: runIdentity.source.actor,
              channel_session_id: runIdentity.channel_session_id,
              // N.14 — the door binding (off the run's own source).
              ...(doorSourceContractId !== undefined
                ? { source_contract_id: doorSourceContractId }
                : {}),
              // N.14.6 — the owner-vs-door discriminator the door clause reads.
              // Supplied for the OWNER's mcp client too: absence classifies as a
              // door, so an omission here would refuse the owner's own grants.
              ...(doorRunMcpTokenId !== undefined
                ? { mcp_token_id: doorRunMcpTokenId }
                : {}),
              ingredient_slug: call.ingredient_slug,
              operation_id: call.operation_id,
              ...(call.connection_name !== undefined
                ? { connection_name: call.connection_name }
                : {}),
              recipe_id: recipe.recipe_id,
              recipe_hash: (runRecipeHashMemo ??= hashRecipe(recipe)),
              // D-177 N.15 — an inline recipe carries the AI's own call.
              ...(request.recipe !== undefined ? { recipe_inline: true } : {}),
              risk_tier: call.risk_tier,
              pre_lift_approval: call.pre_lift_approval,
              arg_shape_hash: call.arg_shape_hash,
              canonical_payload_hash: call.canonical_payload_hash,
              ...(call.open_pinned_projection_hash !== undefined
                ? {
                    open_pinned_projection_hash:
                      call.open_pinned_projection_hash,
                  }
                : {}),
              ...(call.destination_emails !== undefined
                ? { destination_emails: call.destination_emails }
                : {}),
              ...(candidates !== undefined
                ? { scoped_sender_candidates: candidates }
                : {}),
            });
          },
          consume: (
            contract_id: string,
            call?: {
              canonical_payload_hash: string;
              pinned_projection_hash?: string;
              destination_emails?: ReadonlyArray<string>;
              operation_id?: string;
            },
          ): boolean => {
            // Slice D — same store-side containment re-verify pairing as the
            // commit-gateway consume closure above (5.a).
            const candidates =
              call?.destination_emails !== undefined
                ? scopedCandidatesFor(runIdentity.channel_session_id)
                : undefined;
            // N.14 — same door-binding re-verify pairing as the
            // commit-gateway consume closure above.
            const withDoor =
              doorSourceContractId !== undefined
                ? { ...(call ?? {}), source_contract_id: doorSourceContractId }
                : call;
            const spent = sessionGrantResolverForRun.consume(
              contract_id,
              withDoor !== undefined && candidates !== undefined
                ? { ...withDoor, scoped_sender_candidates: candidates }
                : withDoor,
            );
            if (spent) letThrough.record('grant');
            return spent;
          },
          claimBatchMember: (
            contract_id: string,
            member_id: string,
            call: { arg_shape_hash: string; canonical_payload_hash: string },
          ): boolean => {
            // Same memo + semantics as the commit-gateway closure above — the
            // SHARED per-run set, so whichever gate holds the gated step, one
            // member covers it (a `foreach` catalog step's later iterations
            // ride the first claim exactly as one approval covers the loop).
            const memo = [contract_id, member_id].join(' ');
            if (claimedBatchMembers.has(memo)) { letThrough.record('grant'); return true; }
            const claimed = sessionGrantResolverForRun.claimBatchMember(
              contract_id,
              member_id,
              {
                ...call,
                // N.14.6 — the door binding, host-supplied off the run's own
                // source exactly as `match` / `consume` above. The claim is a
                // SPEND (it burns a member + decrements the budget), so the
                // store re-verifies the binding here too.
                ...(doorSourceContractId !== undefined
                  ? { source_contract_id: doorSourceContractId }
                  : {}),
              },
            );
            if (claimed) { claimedBatchMembers.add(memo); letThrough.record('grant'); }
            return claimed;
          },
          // D-177 catalog open mode (N.11) — the catalog variant of the
          // commit gateway's `resolveOpenProjection` closure. Gated on the
          // OP row's `authority_args` OPT-IN (an undeclared op never
          // offers/matches/mints open — fail closed; presence is the
          // curator's completeness attestation, mirroring the simple-form
          // manifest field). The walk reads the op's args AS DISPATCHED —
          // the same skeleton the catalog hash basis projects, refs
          // unresolved — and pins root values through the SAME live stores +
          // `deferVault` resolution. The authority set is
          // `collectOperationAuthorityPaths` (wire baseline ∪ path_scope
          // tokens ∪ affects_target editable args ∪ the op's declaration) —
          // the very set `hash_exclude_args` may never target (N.2: one
          // authority set, two consumers). Refusals return undefined — the
          // gate treats the dispatch as open-infeasible and everything stays
          // exact.
          resolveOpenProjection: (call) => {
            const manifest = deps.executorConfig.manifests.get(
              call.ingredient_slug,
            );
            const op = manifest?.operations?.[call.operation_id];
            if (!op || op.authority_args === undefined) return undefined;
            const result = computeOpenProjection({
              action: op.operation_id ?? call.operation_id,
              mergedArgs: call.args,
              // D-177 N.2 — include the binding's path-template target ids so an
              // open grant must pin/classify them too (one authority set, two
              // consumers — must match the publish validator's set).
              authorityPaths: collectOperationAuthorityPaths(
                op,
                operationPathTemplate(manifest, call.operation_id),
              ),
              steps: [
                ...(recipe.steps ?? []),
                ...(recipe.prefetch_steps ?? []),
                ...(recipe.trigger_steps ?? []),
              ],
              ...(call.gated_step_id !== undefined
                ? { gatedStepId: call.gated_step_id }
                : {}),
              // Same channel gate as the commit-gateway closure (codex HIGH
              // fold there): `context.event` is clean only where the
              // warehouse-bus dispatcher stamps it.
              eventContextTrusted:
                executionSource !== undefined
                && TRUSTED_EVENT_CONTEXT_CHANNELS.has(executionSource.channel),
              // D-177 N.14 — `context.reception_submission.*` /
              // `context.reception_order.*` are the reception RUNNER's
              // server-populated door payload ONLY on a reception-channel
              // run; everywhere else the same keys would be caller-populated
              // (the identical laundering hole the event flag above guards)
              // and refuse exactly as before.
              doorSubmissionTrusted:
                executionSource !== undefined
                && executionSource.channel === 'reception',
              resolveRootValue: (ref) =>
                resolveValue(ref, stores, { deferVault: true }),
              resolveArgValue: (value) =>
                resolveDeep(value, stores, { deferVault: true }),
              getIngredientKind: (s) =>
                deps.executorConfig.manifests.get(s)?.kind,
              // D-177 N.11 rule 1 — per-row stored-cleanliness lookup
              // (same closure as the commit-gateway walk below).
              ...(resolveStoredRowOrigin ? { resolveStoredRowOrigin } : {}),
            });
            return isOpenProjectionRefusal(result) ? undefined : result;
          },
          mint: (call: CatalogGrantMintCall): void => {
            if (sessionGrantMinted) return;
            sessionGrantMinted = true;
            sessionGrantResolverForRun.mint({
              channel: runIdentity.source.channel,
              actor: runIdentity.source.actor,
              channel_session_id: runIdentity.channel_session_id,
              // N.14 — a door hold's mint binds the grant to its door.
              ...(doorSourceContractId !== undefined
                ? { source_contract_id: doorSourceContractId }
                : {}),
              ingredient_slug: call.ingredient_slug,
              operation_id: call.operation_id,
              ...(call.connection_name !== undefined
                ? { connection_name: call.connection_name }
                : {}),
              recipe_id: recipe.recipe_id,
              recipe_hash: (runRecipeHashMemo ??= hashRecipe(recipe)),
              risk_tier: call.risk_tier,
              pre_lift_approval: call.pre_lift_approval,
              arg_shape_hash: call.arg_shape_hash,
              canonical_payload_hash: call.canonical_payload_hash,
              ttl_ms: call.ttl_ms,
              max_uses: call.max_uses,
              approved_action_ref: sessionGrantDecision?.approval_ref ?? runIdentity.request_id,
              ...(sessionGrantDecision !== undefined ? { decision_version: sessionGrantDecision.version } : {}),
              // D-177 catalog open mode — the projection trio recomputed by
              // the gate from the resume dispatch's own walk (absent on an
              // exact mint; the resolver refuses an open mint without them —
              // fail closed).
              ...(call.grant_mode !== undefined
                ? { grant_mode: call.grant_mode }
                : {}),
              ...(call.pinned_projection_hash !== undefined
                ? { pinned_projection_hash: call.pinned_projection_hash }
                : {}),
              ...(call.open_projection !== undefined
                ? { open_projection: call.open_projection }
                : {}),
            });
          },
        }
      : undefined;

  // D-172 P5 / N.8 activation (I-4) — the per-request Gateway-gated `fileRead`
  // for the ai-* multimodal overload. The overload resolves a `data.file` ref
  // in an `ai-*` `llm.data` to its content bytes INSIDE the LLM adapter
  // (`resolveAiFileRef`), which runs PAST the gateway that already admitted
  // the OUTER `ai-*` dispatch. That inner byte read MUST be policy-gated for
  // THIS run's `(channel × actor × contract_id)`, exactly as a first-class
  // `data-file-read` ingredient dispatch is — otherwise an actor granted an
  // `ai-*` tool but DENIED `data-file-read` could exfiltrate arbitrary file
  // bytes by passing `{ file_ref }` as `llm.data` (D-172 I-4 / A.8: file
  // content leaves the warehouse ONLY through the gated, audited file.read).
  //
  // So compose the SAME secondary `data-file-read` admission the F2
  // mail-send-attachment path runs (`evaluateAdmission` → `admitOne`) in
  // FRONT of the byte read, and read through the SAME `handleFileRead` the
  // `data-file-read` kernel ingredient dispatches (the `dataFileRead`
  // dispatcher, wired off `cacheBlobs` + the file registry + auditLog, so the
  // read is audited `file_content_read` identically). Never the raw CAS.
  //
  // Wired ONLY when BOTH a per-request admission gate is live (a POLICY_GATED
  // channel ⇒ `evaluateAdmission` defined) AND the raw file-read dispatcher is
  // present (`cacheBlobs` wired). Either absent ⇒ `fileRead` stays unset ⇒ the
  // overload is INERT (a `{ file_ref }` `llm.data` is stringified as before —
  // no bytes read, no regression). Fail-closed: on a gated channel a non-admit
  // verdict THROWS (no bytes); on an ungated channel there is no admission
  // decision to honour, so we do not read at all (the explicit `data-file-read`
  // ingredient stays available).
  const rawFileRead = deps.executorConfig.kernelDispatchers?.dataFileRead;
  let gatedFileRead: FileReadFn | undefined;
  if (evaluateAdmission !== undefined && rawFileRead !== undefined) {
    // Capture as `const`s narrowed by the `if` guard so the closure holds
    // them non-undefined without `!` (mirrors `overlayForUse` above).
    const admitFileRead = evaluateAdmission;
    const readFileBytes = rawFileRead;
    gatedFileRead = async (record_id: string) => {
      // Reuse the run's admission gate — NOT a reimplementation of the policy.
      // `evaluateAdmission` delegates to `admitOne` for a non-mail-send slug,
      // so this is precisely the `data-file-read` ingredient's own admission
      // for this `(channel × actor × contract_id)`. `deriveDispatchScope`
      // fixes `data-file-read` to the `data.file` scope regardless of
      // `record_id` (review F2.B), so one probe covers the ref.
      // A picture this run captured itself is read on the `ai-*` admission
      // that already passed (`capturedFilesThisRun`) — the same rule as the
      // gateway probe above, or the two would disagree about one file.
      const decision = capturedFilesThisRun.has(record_id)
        ? { verdict: 'admit' as const }
        : admitFileRead(DATA_FILE_READ_INGREDIENT_SLUG, { record_id });
      // Fail-closed on EVERY non-admit verdict (mirrors F2's three cases):
      //  - `null`  → the `data-file-read` manifest is absent (packaging /
      //    registry drift; the file collection registers off `cacheBlobs`
      //    INDEPENDENT of manifest loading) → policy unevaluable → deny.
      //  - `'ask'` → a read needing approval must be granted to
      //    `data-file-read` directly, never ridden on the `ai-*` grant.
      //  - `'deny'` → terminal.
      // No bytes leave the warehouse ungated.
      if (decision === null || decision.verdict !== 'admit') {
        const verdict = decision === null ? 'unevaluable (manifest absent)' : decision.verdict;
        throw new Error(
          `AI_FILE_READ_DENIED: reading 'data.file' record '${record_id}' into an ai-* step is not `
            + `admissible for this run (channel × actor × contract) — `
            + `'${DATA_FILE_READ_INGREDIENT_SLUG}' verdict: ${verdict}. Grant `
            + `'${DATA_FILE_READ_INGREDIENT_SLUG}' to use file refs in ai-* steps (D-172 I-4 — file content `
            + `leaves the warehouse only through the gated, audited file.read).`,
        );
      }
      const file = await readFileBytes({ record_id });
      return {
        bytes_b64: file.bytes_b64,
        mime_type: file.mime_type,
        filename: file.filename,
      };
    };
  }

  // Create executor with ref resolution bound to these stores. Passing
  // recipeContext enables the cache wrapper when a cacheStore is configured.
  // D-145 engine-wiring slice 3b.3 — `observeCacheStatus` is wired into the
  // L1 ingredient cache's `onStatus` so the commit Gateway can flag an
  // L1-served call `cached`. Inert when no cacheStore is configured.
  // D-172 P5 / N.8 — `fileRead` injected (per-request) onto the LLM adapter
  // only when the gate above produced one; absent ⇒ overload inert.
  // D-217 — retain the adapter's run-local, host-measured account of a
  // multi-request upload. Provider output may be mapped away or shaped to look
  // like telemetry, so only this connection-adapter seam may settle the
  // receipt's request counts. The map is request-local and step-keyed; another
  // run cannot contribute an emission.
  const chunkedUploadsByStep = new Map<string, ChunkedUploadAuditInfo[]>();
  const inheritedConnectionObserver = deps.executorConfig.observeConnectionAudit;
  const observeConnectionAudit: NonNullable<ServerExecutorConfig['observeConnectionAudit']> =
    (emission) => {
      if (
        emission.recipe_id === recipe.recipe_id
        && typeof emission.step_id === 'string'
        && emission.step_id.length > 0
        && emission.chunked_upload !== undefined
      ) {
        const current = chunkedUploadsByStep.get(emission.step_id) ?? [];
        current.push(structuredClone(emission.chunked_upload));
        chunkedUploadsByStep.set(emission.step_id, current);
      }
      inheritedConnectionObserver?.(emission);
    };
  const canShowRecordSources = isUnrestrictedLocalOwner(request.execution_source, request.contract_snapshot)
    && recipeOutputSections(recipe).some(section => section.type === 'record_fields');
  let recordSourceCache: ReturnType<typeof recordOutputSourceCache> | undefined;
  if (canShowRecordSources && deps.executorConfig.cacheStore
    && !reviewed && !internal.preapproval_candidate && !contractRead) {
    try { recordSourceCache = recordOutputSourceCache(deps.executorConfig.cacheStore, deps.db); }
    catch { /* Source evidence is optional; cached values remain manual. */ }
  }
  const recordOutputSources = canShowRecordSources ? createRecordOutputSources({
    recipe,
    manifest: (catalog, version) => deps.executorConfig.manifests.get(catalog, version),
    schemas: (catalog, version) => deps.localManifestStore?.getEntitySchemas(catalog, version) ?? [],
    ...(recordSourceCache ? { cacheEvidence: recordSourceCache } : {}),
    connectionIdentity: name => {
      const row = deps.connectionStore?.get('api', name);
      return connectionIdentity(row, deps.connectionStore?.getAuthSourceId?.('api', name));
    },
    connectionVendor: name => {
      const row = deps.connectionStore?.get('api', name);
      return row ? connectionVendorOf(row) : null;
    },
  }) : undefined;
  // Parent cancellation reaches every child engine, including queued lanes and
  // finite CLI calls. Keep the owner's controller separate for abandon-await.
  const killController = new AbortController();
  const ownerSignal = parentRun?.owner_signal
    ? AbortSignal.any([killController.signal, parentRun.owner_signal])
    : killController.signal;
  const scheduledSource = executionSource?.channel === 'schedule' ? executionSource : undefined;
  const budgetSchedule = parentRun?.budget_schedule ?? (!parentRun && scheduledSource?.schedule_id && scheduledSource.source_recipe
    ? { schedule_id: scheduledSource.schedule_id, recipe_id: scheduledSource.source_recipe }
    : undefined);
  const reserveScheduleCall = !parentRun && scheduledSource?.schedule_id && scheduledSource.source_recipe
    ? deps.scheduleAiCalls?.bind(scheduledSource.schedule_id, scheduledSource.source_recipe)
    : undefined;
  const scheduleStop = reserveScheduleCall ? new AbortController() : undefined;
  const runSignals = [ownerSignal];
  if (parentRun?.signal) runSignals.push(parentRun.signal);
  if (scheduleStop) runSignals.push(scheduleStop.signal);
  const runAbortSignal = runSignals.length === 1 ? ownerSignal : AbortSignal.any(runSignals);
  const aiCallOutcome: { stop?: RecipeError } = {};
  const beforeAiDispatch: import('./execution/run-abort-context.js').RunAbortContext['before_ai_dispatch'] =
    parentRun?.before_ai_dispatch ?? (reserveScheduleCall && scheduleStop ? source => {
      const stop = reserveScheduleCall(run_id);
      if (!stop) return;
      const code = 'AI_SCHEDULE_CALL_LIMIT_REACHED';
      const message = `Daily AI call limit reached (${stop.used} used, limit ${stop.limit}). Resets at ${new Date(stop.resets_at).toISOString()}.`;
      aiCallOutcome.stop = {
        error_id: `${run_id}:schedule_ai_calls`, code, severity: 'error', message,
        source: { recipe_id: source.recipe_id ?? recipe.recipe_id, step_id: source.step_id ?? null,
          ingredient_slug: source.ingredient_slug },
        details: { ...stop, schedule_id: scheduledSource?.schedule_id },
        timestamp: new Date(stop.stopped_at).toISOString(), retryable: false,
      };
      // The host stops even an AI step marked continue_on_error. Keep this
      // signal outside the owner-kill controller so the run has its own reason.
      const error = new LLMError(code, message, aiCallOutcome.stop.details);
      scheduleStop.abort(error);
      throw error;
    } : undefined);
  // The engine adds this invocation's budget before entering its host scope.
  // Retain that signal for admission and late callbacks, even outside ALS.
  let effectiveRunAbortSignal = runAbortSignal;
  // The MCP sessions this run opens end with it (`releaseRunResources`): the
  // handler below is built for this run alone, and nothing else closes them.
  const runSessions = new AbortController();
  // 2026-12-25 — the run's stand-ins, in a store the handler owns: the executor below is built for this run alone, and its
  // AI adapter hides each call with a copy of them. A resumed run goes on with those its pause kept.
  const runLedgers = createPiiLedgerStore(internal.resume_from?.pii_ledgers);
  const ingredientExecutor = createBoundExecutor(
    {
      ...deps.executorConfig,
      piiLedgerStore: runLedgers,
      ...(reviewed || internal.preapproval_candidate || contractRead || mailComposeModelSlot ? { cacheStore: undefined } : {}),
      observeConnectionAudit,
      ...(gatedFileRead ? { fileRead: gatedFileRead } : {}),
      ...(deps.executorConfig?.connectionMcp
        ? { connectionMcp: { ...deps.executorConfig.connectionMcp, lifetime: runSessions.signal } }
        : {}),
    },
    stores,
    {
      recipe_id: recipe.recipe_id,
      recipe_ttl: (recipe as unknown as { ttl?: number }).ttl ?? 0,
      ...(mailComposeModelSlot ? { mailComposeModelSlot } : {}),
    },
    observeCacheStatus,
    recordOutputSources?.resultEvidence,
    checkConnectionRevisions,
    runAbortSignal,
  );

  // D-145 engine-wiring slice 3b.3 — wrap the ingredient executor with
  // the D-153 commit Gateway. Live only when BOTH a typed
  // `ExecutionSource` (→ `runIdentity`) and a `commitStore` are present:
  // the Gateway needs `source` to stamp and a store to write to. Absent
  // either, the engine runs the unwrapped executor exactly as pre-3b.3
  // — the documented graceful-degradation path. The Gateway is the
  // OUTERMOST executor wrapper: it sits outside the L1 ingredient cache
  // (composed inside `createBoundExecutor`), so an L1-served call still
  // produces a commit, flagged `cached` via the cache-aware inner. The
  // L2 step cache (engine-internal) short-circuits before the executor
  // — its hits produce no commit; see `commit-gateway-wiring.ts`.
  //
  // D-157 P1 slice 4 — `evaluateAdmission` is passed alongside so the
  // commit Gateway raises `PreflightRequiredSignal` per call on an
  // `'ask'` verdict BEFORE writing any pending commit (an ask pauses
  // the dispatch — nothing to record).
  //
  // D-166 — `recordDispatchUse` is passed so the gateway decrements the
  // matched contract's use counter at the actual-proceed point (once per
  // boundary-crossing dispatch), counting the approval-resume path the
  // per-call probe could not see.
  const commitGatewayActive =
    runIdentity !== undefined && deps.commitStore !== undefined;
  /** A direct-MCP customer meter must still see the real ingredient boundary
   * when the commit substrate is intentionally absent/degraded. The full
   * Gateway owns the post-approval hook when active; this narrow fallback is
   * used only otherwise, immediately before the underlying dispatch, so D-162
   * multiplicity cannot silently collapse back to the outer +1. */
  const usageAwareFallbackExecutor: IngredientExecutor =
    reserveDispatchUsage !== undefined && !commitGatewayActive
      ? async (slug, input, output, stepOptions, stepMeta) => {
          const usageInput = stepMeta?.surface_dispatch === true
            && stepMeta.surface_dispatch_authority_input !== undefined
            ? stepMeta.surface_dispatch_authority_input as Record<string, unknown>
            : input;
          reserveDispatchUsage(
            slug,
            usageInput,
            stepMeta?.surface_dispatch === true
              ? stepMeta.surface_operation_key
              : undefined,
            stepMeta?.step_id,
          );
          return ingredientExecutor(slug, input, output, stepOptions, stepMeta);
        }
      : ingredientExecutor;

  /** The per-call policy boundary does not depend on commit persistence. The
   * full Gateway owns it when commit wiring is live; this narrow twin keeps an
   * ask/deny authoritative when the commit store or typed source is absent —
   * notably source-less housekeeping consulting a `system` override. */
  const admissionAwareFallbackExecutor: IngredientExecutor =
    !commitGatewayActive
      ? async (slug, input, output, stepOptions, stepMeta) => {
          const authorityInput = stepMeta?.surface_dispatch === true
            && stepMeta.surface_dispatch_authority_input !== undefined
            ? stepMeta.surface_dispatch_authority_input as Record<string, unknown>
            : input;
          const decision = evaluateAdmission?.(
            slug,
            authorityInput,
            stepMeta?.surface_dispatch === true
              ? stepMeta.surface_operation_key
              : undefined,
            stepMeta?.step_id,
          );
          if (decision?.verdict === 'deny') {
            throw new PreflightDeniedError(slug, decision.code, decision.detail);
          }
          const hooks = deps.executorConfig.resourceReview;
          const surfaceDispatch = stepMeta?.surface_dispatch === true;
          const manifest = deps.executorConfig.manifests.get(slug);
          const review = !surfaceDispatch && (stepMeta?.resource_review || decision?.verdict === 'ask')
            ? captureResourceReview(hooks, slug, hooks && manifest ? actionIdentityBasis(manifest, input,
              gatewayResolve(slug),
              { surfaceDispatch }) ?? input : input,
              stepMeta?.resource_review, stepMeta?.preflight_admitted === true) : undefined;
          if (decision?.verdict === 'ask') {
            const resumeApproved =
              stepMeta?.preflight_admitted === true
              && stepMeta.preflight_approved_target?.ingredient_slug === slug;
            // 2026-11-04 — as the full Gateway does: a browser write whose page or element
            // has gone fails now rather than being asked.
            if (!resumeApproved && isBrowserActionSlug(slug)) {
              const resolved = manifest ? actionIdentityBasis(manifest, authorityInput,
                gatewayResolve(slug),
                { surfaceDispatch }) : undefined;
              const refusal = await browserTargets.refusal({ slug, input: resolved ?? authorityInput })
                .catch(() => undefined);
              if (refusal !== undefined) throw refusal;
            }
            if (!resumeApproved) raiseOnAsk(decision, { slug, ...(review ? { resource_review: review } : {}) });
          }
          const dispatch = () => usageAwareFallbackExecutor(slug, input, output, stepOptions, stepMeta);
          return hooks ? hooks.run(review, dispatch) : dispatch();
        }
      : usageAwareFallbackExecutor;

  // The recipe a local write is checked against: a stored recipe's run, its stored copy, so one
  // changed or removed meanwhile refuses the write; an inline run (the chat's own recipe, a resumed
  // snapshot), the recipe it runs, whatever the store holds under its id.
  // ⛔ CANONICAL FORM, as the authored hash above: an inline run's `recipe` is rewritten in place
  // (`output.sidebar`→`render`) once the engine parses it, so hashing it as handed in refused every
  // local write of an inline recipe spelled the legacy way with "the original recipe changed".
  const storedLocalRecipe = request.recipe === undefined ? deps.recipeStore.get(recipe.recipe_id) : null;
  const localRecipeNow = (): RecipeDefinition | null => storedLocalRecipe ? deps.recipeStore.get(recipe.recipe_id) : recipe;
  const localSourceRecipeHash = hashRecipe(canonicalRecipeDefinition(storedLocalRecipe ?? recipe));
  const localRunIdentity = runIdentity ? structuredClone(runIdentity) : undefined;
  const localManifestHashes = new WeakMap<object, string>();
  const resumedLocalStep = recipe.steps.find(step => step.id === internal.resume_from?.gated_step_id);
  const singleLocalStep = resumedLocalStep && !('foreach' in resumedLocalStep && resumedLocalStep.foreach != null)
    && ('ingredient' in resumedLocalStep || 'call' in resumedLocalStep) ? resumedLocalStep.id : undefined;
  const ordinaryLocalMutations = deps.localMutations && localRunIdentity && deps.commitStore
    ? deps.localMutations.forRun({ identity: localRunIdentity, store: deps.commitStore,
        ...(internal.gated_action_ref ? { action_ref: internal.gated_action_ref } : {}),
        ...(internal.resume_from?.gated_step_id ? { action_step_id: internal.resume_from.gated_step_id } : {}),
        ...(singleLocalStep ? { single_action_step_id: singleLocalStep } : {}),
        validate(call) {
          if (effectiveRunAbortSignal.aborted) throw new RpcError('run_killed', 'The run stopped before its local write.', 409);
          const current = localRecipeNow();
          if (!current || hashRecipe(canonicalRecipeDefinition(current)) !== localSourceRecipeHash) {
            throw new RpcError('resource_conflict', 'The original recipe changed before its local write.', 409);
          }
          const manifest = deps.executorConfig.manifests.get(call.slug);
          const manifestHash = localMutationHash(manifest);
          const original = localManifestHashes.get(call);
          if (original !== undefined && original !== manifestHash) throw new RpcError('resource_conflict', 'The operation changed before its local write.', 409);
          localManifestHashes.set(call, manifestHash);
          if (deps.approvalResumeAuthority) {
            const qualified = recipe.metadata?.author ? recipe.metadata.author + '/' + recipe.recipe_id : undefined;
            const names = runBearerToolNames(executionSource, { granted_by: grantedByRecipe, entry_tool_name: internal.entry_tool_name, qualified });
            const authority = deps.approvalResumeAuthority.resolve({ execution_source: structuredClone(localRunIdentity.source),
              required_bearer_tool_names: names, require_live_owner_credential: true });
            if (!authority.admitted) throw new RpcError('forbidden', authority.detail, 403);
            if (localMutationHash(authority.execution_source) !== localMutationHash(localRunIdentity.source)) {
              throw new RpcError('forbidden', 'The original execution authority changed.', 403);
            }
            if (localRunIdentity.contract_snapshot && authority.contract_snapshot
              && !contractGivesTheSame(localRunIdentity.contract_snapshot, authority.contract_snapshot)) {
              throw new RpcError('forbidden', 'The original contract permissions changed.', 403);
            }
          } else if (executionSourceHasContract(localRunIdentity.source)) {
            throw new RpcError('forbidden', 'The original local-write authority is unavailable.', 403);
          }
          const decision = evaluateAdmission?.(call.slug, call.input,
            typeof call.input.operation === 'string' ? call.input.operation : undefined);
          if (decision?.verdict === 'deny') throw new PreflightDeniedError(call.slug, decision.code, decision.detail);
        } }) : undefined;

  const runResourceReview = deps.executorConfig.resourceReview ? {
    ...deps.executorConfig.resourceReview,
    localAutomation: deps.localAutomation?.forRun({ source: executionSource, recipe_hash: authoredRecipeSha256,
      dish_id: boundDish?.dish_id, connections: settledBySlot, run_id,
      validate(slug, input) {
        if (effectiveRunAbortSignal.aborted) throw new RpcError('run_killed', 'The run stopped before its local write.', 409);
        const decision = evaluateAdmission?.(slug, input, typeof input.operation === 'string' ? input.operation : undefined);
        if (decision?.verdict === 'deny') throw new PreflightDeniedError(slug, decision.code, decision.detail);
        if (decision?.verdict === 'ask' && (decision.risk_tier !== 'write' || decision.authorization_provenance.lift_reason
          || decision.authorization_provenance.pre_lift_approval === 'always')) {
          throw new RpcError('local_automation_unavailable', 'This operation now requires a new individual review.', 409);
        }
      } }),
  } : undefined;
  const engineExecutor: IngredientExecutor =
    commitGatewayActive
      ? wrapWithCommitGateway(cacheAwareGatewayInner(ingredientExecutor), {
          ...(runResourceReview ? { resourceReview: runResourceReview } : {}),
          ...(ordinaryLocalMutations ? { localMutations: ordinaryLocalMutations } : {}),
          commitStore: deps.commitStore!,
          ...(deps.inDoubtNotifier ? { inDoubtNotifier: deps.inDoubtNotifier } : {}),
          // Names the operation in the in-doubt ask instead of the catalog slug.
          getManifest: (slug) => deps.executorConfig.manifests.get(slug) ?? undefined,
          ...(reviewed || internal.preapproval_candidate ? { reviewedDispatch: {
            resolve: async (call) => reviewed?.reviewedDispatch.resolve(call) ?? null,
          } } : {}),
          identity: runIdentity,
          get runAbortSignal() { return effectiveRunAbortSignal; },
          getIngredientCategory: (slug) =>
            deps.executorConfig.manifests.get(slug)?.category,
          // D-177 P1b — action-identity hash basis (N.2): the SAME
          // manifest-defaults + step-input merge the dispatch layer performs
          // (`mergeManifestStepInput` — a connection wrapper's
          // `connection: '{{config.x}}'` picker lives in MANIFEST defaults,
          // so the bare step input alone would under-pin the target), then
          // resolved against the run's LIVE stores exactly as the dispatch
          // layer will resolve it (`createBoundExecutor` closes its
          // `resolveRefs` over the same `stores`), except `{{vault.*}}` refs
          // stay intact — the secret-free placeholder. Unknown slug → the
          // dispatch is about to fail INGREDIENT_NOT_FOUND anyway; return
          // undefined so no identity is stamped. The Gateway projects +
          // hashes; this closure only merges + resolves.
          //
          // ⛔ And shaped as the adapter RECEIVES it: a kernel slot drops the
          // placeholders the step did not supply, so the hash names the action
          // that runs (`action-identity-basis.ts`).
          resolveArgsForHash: (slug, input, { surfaceDispatch }) => {
            const manifest = deps.executorConfig.manifests.get(slug);
            if (!manifest) return undefined;
            return actionIdentityBasis(
              manifest,
              input,
              gatewayResolve(slug),
              { surfaceDispatch },
            );
          },
          // D-177 P1b — op-declared volatile exclusions (N.2). A catalog
          // surface dispatch resolves the OP row's declaration via the
          // threaded short key; a plain dispatch reads the simple-form
          // manifest's. No cross-fallback — each form has exactly one
          // declaration site.
          getHashExcludeArgs: (slug, surfaceOperationKey) => {
            const manifest = deps.executorConfig.manifests.get(slug);
            if (!manifest) return undefined;
            return surfaceOperationKey !== undefined
              ? manifest.operations?.[surfaceOperationKey]?.hash_exclude_args
              : manifest.hash_exclude_args;
          },
          // D-177 N.11 rule 5 (slice D) — the scoped-grant destination
          // extraction's authority set. CATALOG OPS ONLY (5.b — a scoped
          // grant binds an `<entity>.<action>` op; the matcher requires a
          // trusted `operation_id`, which the commit gateway only sets off a
          // surface key), so a plain simple-form dispatch returns undefined
          // and the scoped arm stays fail-closed for it.
          getScopedAuthorityPaths: (slug, surfaceOperationKey) => {
            if (surfaceOperationKey === undefined) return undefined;
            const manifest = deps.executorConfig.manifests.get(slug);
            const op = manifest?.operations?.[surfaceOperationKey];
            return op !== undefined
              ? collectOperationAuthorityPaths(
                  op,
                  operationPathTemplate(manifest, surfaceOperationKey),
                )
              : undefined;
          },
          // D-177 P5b (N.11) — the open-projection walk. Gated on the
          // manifest's `authority_args` OPT-IN (an undeclared manifest
          // never offers/matches/mints `'open'` — fail closed: an
          // unguarded destination arg could otherwise be re-aimed through
          // open's payload freedom). The walk reads the SAME merged
          // unresolved input the hash basis resolves
          // (`mergeManifestStepInput` — manifest-default refs like
          // mail-post's `connection: '{{config.email}}'` classify) and
          // pins root values through the SAME live stores + `deferVault`
          // resolution, so a pinned value and the dispatched value can
          // never diverge. Refusals (unclassifiable root, dynamic key, IO
          // step output, size cap) return undefined — the Gateway treats
          // the dispatch as open-infeasible and everything stays exact.
          resolveOpenProjection: (slug, input, { surfaceDispatch, stepId }) => {
            const manifest = deps.executorConfig.manifests.get(slug);
            if (!manifest || manifest.authority_args === undefined) {
              return undefined;
            }
            const merged = mergeManifestStepInput(manifest.input, input, {
              trustedSurfaceDispatch: surfaceDispatch,
            });
            const result = computeOpenProjection({
              action: slug,
              mergedArgs: merged,
              authorityPaths: [
                ...WIRE_AUTHORITY_ARG_PATHS,
                ...manifest.authority_args,
              ],
              steps: [
                ...(recipe.steps ?? []),
                ...(recipe.prefetch_steps ?? []),
                ...(recipe.trigger_steps ?? []),
              ],
              ...(stepId !== undefined ? { gatedStepId: stepId } : {}),
              // codex HIGH fold — `context.event` is a TRUSTED system event
              // (clean) only on the warehouse-bus event-fire channels, where
              // the dispatcher stamps it (`triggers/dispatcher.ts`); on
              // chat / mcp / user / messenger / reception the same
              // `request.context` is caller-populated, so a model could
              // smuggle `context.event.payload.to` as a "clean varying"
              // root. Gate the clean classification on the channel — absent
              // source ⇒ untrusted (fail closed; the walk refuses a
              // `context.event` root → exact, which pins the full payload).
              eventContextTrusted:
                executionSource !== undefined
                && TRUSTED_EVENT_CONTEXT_CHANNELS.has(executionSource.channel),
              // D-177 N.14 — `context.reception_submission.*` /
              // `context.reception_order.*` are the reception RUNNER's
              // server-populated door payload ONLY on a reception-channel
              // run; everywhere else the same keys would be caller-populated
              // (the identical laundering hole the event flag above guards)
              // and refuse exactly as before.
              doorSubmissionTrusted:
                executionSource !== undefined
                && executionSource.channel === 'reception',
              resolveRootValue: (ref) =>
                resolveValue(ref, stores, { deferVault: true }),
              resolveArgValue: (value) =>
                resolveDeep(value, stores, { deferVault: true }),
              getIngredientKind: (s) =>
                deps.executorConfig.manifests.get(s)?.kind,
              // D-177 N.11 rule 1 — per-row stored-cleanliness lookup:
              // a `data.*` root resolving to a row the human authored
              // through their own paired client (`isUserCleanStoredRow`)
              // classifies `stored_user` (clean → varies); every other
              // stored root stays pinned. Live row reads — the per-fire
              // re-walk re-checks the facets at every match.
              ...(resolveStoredRowOrigin ? { resolveStoredRowOrigin } : {}),
            });
            return isOpenProjectionRefusal(result) ? undefined : result;
          },
          ...(evaluateAdmission ? { evaluateAdmission } : {}),
          ...(reserveDispatchUsage ? { reserveDispatchUsage } : {}),
          ...(recordDispatchUse ? { recordDispatchUse } : {}),
          ...(sessionGrants ? { sessionGrants } : {}),
          ...(qualityDelegations ? { qualityDelegations } : {}),
          ...(browserPasses ? { browserPasses } : {}),
          ...(triggerPreapprovals ? { triggerPreapprovals } : {}),
          ...(chainRules ? { chainRules } : {}),
          browserTargets,
        })
      : admissionAwareFallbackExecutor;

  // D-179 P1 — per-dish `context.recipe.*` continuity. Standing dishes
  // load their prior-run snapshot so `{{context.recipe.<step_id>}}`
  // resolves against THIS dish's last run (ten dishes of one recipe
  // never cross-contaminate). Ephemeral runs carry no continuity.
  const contextRecipeSnapshot =
    boundDish !== null && deps.dishContextStore !== undefined
      ? deps.dishContextStore.get(boundDish.dish_id)
      : null;

  // Cached reads bypass ingredient admission. Recheck the MCP door and resolve
  // its grants at each read; a dead definition must never become author-default
  // authority. This read has no dispatch reservation of its own.
  const enrichmentStore = deps.enrichmentStore;
  const enrichmentContractId = isMcpTriggeredRecipe && executionSource !== undefined
    ? executionSourceContractId(executionSource) : undefined;
  // Unbound MCP calls carry their token id as a synthetic contract id. This
  // is the existing read-governance distinction, not an owner trust ceiling.
  // Once a real binding is observed, deleting it must not make it unbound.
  const unboundEnrichmentSource = executionSource?.channel === 'mcp'
    && enrichmentContractId === executionSource.mcp_token_id
    && deps.contractOverlay?.hasContractDefinition?.(enrichmentContractId) === false;
  const readEnrichmentRow = enrichmentStore === undefined ? undefined
    : (...args: Parameters<ReturnType<typeof createEnrichmentReader>>) => {
        const readGrantChecker = withContractDispatchReservation(undefined, () => {
          if (!isMcpTriggeredRecipe || executionSource === undefined) return undefined;
          const overlay = deps.contractOverlay;
          // Older embeddings without a live resolver retain their existing
          // read policy. Production overlays always supply the live check.
          if (enrichmentContractId !== undefined && !unboundEnrichmentSource
            && overlay?.isContractLive !== undefined && !overlay.isContractLive(enrichmentContractId)) return null;
          return overlay?.resolveReadGrantChecker?.(executionSource);
        });
        if (readGrantChecker === null) return null;
        return createEnrichmentReader(enrichmentStore, {
          gate_mcp_private: isMcpTriggeredRecipe,
          ...(readGrantChecker ? { readGrantChecker } : {}),
        })(...args);
      };

  // D-221 §10.6 — acquire namespace-stamped leases before the engine can run
  // any step. A first-dispatch hook is too late: a foreign pack may read this
  // namespace and then perform an external side effect before touching it
  // again. Catalog manifests are already fully resolved at this boundary.
  const recordsLeaseBindings = new Map<string, RecordsExecutionBinding>();
  for (const rawStep of [
    ...(recipe.steps ?? []),
    ...(recipe.prefetch_steps ?? []),
    ...(recipe.trigger_steps ?? []),
  ]) {
    const step = rawStep as unknown as Record<string, unknown>;
    if (typeof step.ingredient !== 'string' || step.ingredient.length === 0) continue;
    const requestedVersion = Number.isSafeInteger(step.ingredient_version)
      ? step.ingredient_version as number
      : undefined;
    const manifest = deps.executorConfig.manifests.get(step.ingredient, requestedVersion);
    const rawBindings = Object.values(manifest?.surfaces?.records?.executes ?? {});
    if (rawBindings.length === 0) continue;
    const bindings = rawBindings.filter(isRecordsExecutionBinding);
    if (bindings.length !== rawBindings.length) {
      throw new RpcError(
        'execution_error',
        `Records catalog '${step.ingredient}' contains an unstamped execution binding.`,
        500,
      );
    }
    for (const binding of bindings) {
      const key = JSON.stringify([binding.owner.publisher, binding.owner.pack_slug]);
      const prior = recordsLeaseBindings.get(key);
      if (prior !== undefined && prior.pack_version !== binding.pack_version) {
        throw new RpcError('execution_error', 'one recipe resolved conflicting Records versions', 500);
      }
      recordsLeaseBindings.set(key, binding);
    }
  }
  let recordsExecutionLease: ReturnType<RecordsStore['acquireExecutionLease']> | undefined;
  // ⛔ A run that goes on after its answer writes as the watcher its change started, like the run that asked: unmarked, its
  // own change started the same recipe again, and that asked again. The event is only where to look; whose the run is comes
  // from the receipt the queue wrote for it.
  const givenEvent = (request.context as { event?: { event_id?: unknown } } | undefined)?.event?.event_id;
  const recordsEvent = internal.records_event ?? (internal.resume_from !== undefined && typeof givenEvent === 'string'
    ? deps.recordsStore?.watcherRunMark(givenEvent, run_id) : undefined);
  let drainingExecution: Promise<void> | undefined;

  // D-181 slice 4 — register the run on the in-flight active-list (when a
  // registry + execution_source are wired) and mint its kill signal. The
  // owner's `execution.kill` aborts this controller (rejecting the run's queued
  // heavy calls) + SIGKILLs any running subprocess; the registry then carries a
  // `killed` termination marker the anchor build reads below. Unattended vs
  // attended origin mirrors the slice-3 stall monitor (trigger-source derived).
  const registerLiveRun = deps.inFlightRegistry !== undefined && executionSource !== undefined;
  let liveRunRegistered = false;
  let runningTwinLeader = false;
  let runningTwinSettled = false;
  // D-185 Slice 2 — a DURABLE pause (a preflight `ask` that wrote a checkpoint)
  // resumes later as a fresh process invocation under the SAME `run_id`, so the
  // run's `storage:'temp'` files must SURVIVE the pause (a paused-then-resumed
  // run is ONE run). Set only when a checkpoint persisted (below); the run-end
  // `finally` then skips the temp sweep on a resumable pause and lets the
  // terminal invocation reclaim the scratch root.
  let resumablePause = false;
  // D-201 Slice 10R (10Q finding 2) — the server's own stop ended this resumed
  // run, and the resumer keeps it for the next start (`unsent` / `returned`),
  // which continues it under the same `run_id`, as after a pause: its temp
  // files and its "Yes, this time" pre-approvals stay with it. A keep that
  // then fails releases them in the resumer. A separate flag, not
  // `resumablePause`, whose other readers mean a checkpoint this run wrote.
  let keptForNextStart = false;
  // D-201 Slice 10R — `runLedgers`, for a run a restart may keep (below).
  let restartLedger: PiiLedgerStore | undefined;
  let resumedChatCall: ReturnType<typeof observeResumedChatToolCall>;
  try {
  if (registerLiveRun && runningActionKey !== undefined) {
    const claim = deps.inFlightRegistry!.claimRunningTwin(runningActionKey, run_id);
    if (!claim.leader) return attachedRunningResponse(claim.outcome);
    runningTwinLeader = true;
    ensureLifecycleStarted();
  }
  if (registerLiveRun) {
    const sessionId = deriveChannelSessionId(executionSource);
    const declaration = liveRunDeclaration(recipe, deps.executorConfig.manifests);
    const originalProgress = bindChatToolCallRun(run_id, recipe.recipe_id);
    if (internal.resume_from !== undefined) {
      resumedChatCall = observeResumedChatToolCall(deps.db, executionSource, run_id);
    }
    const onProgress = resumedChatCall ? (at: number, stalled: boolean) => {
      const changed = resumedChatCall!.progress(at, stalled);
      if (changed) emitExecution(deps.eventBus, { recipe_id: recipe.recipe_id, run_id, op: 'progress' });
      return originalProgress?.(at, stalled) || changed;
    } : originalProgress;
    deps.inFlightRegistry!.registerRun({
      run_id,
      ...(parentRun?.run_id && parentRun.run_id !== run_id ? { parent_run_id: parentRun.run_id } : {}),
      recipe_id: recipe.recipe_id,
      ...(boundDish?.dish_id !== undefined ? { dish_id: boundDish.dish_id } : {}),
      ...liveRunNames(recipe, request.recipe !== undefined, deps.executorConfig.manifests, request.config),
      ...declaration,
      source: executionSource!,
      origin: runAttentionForTriggerSource(request.trigger_source),
      ...(sessionId ? { session_id: sessionId } : {}),
      started_at: Date.now(),
      ...(request.backfill?.due_at !== undefined ? { due_at: request.backfill.due_at } : {}),
      abort: () => killController.abort(),
      ...(onProgress ? { onProgress } : {}),
    });
    liveRunRegistered = true;
  }

  // R2 step 6 — the checkpoint's `recipe_snapshot` (below) must hash-match
  // this run's audit anchor `recipe_hash` so the resumer can prove the paused
  // recipe was not tampered with. The anchor is stamped from `result.recipe_hash`
  // = `hashRecipe(recipe)` at ENGINE ENTRY (pre-execution). The engine then
  // mutates `recipe` IN PLACE (`parseRecipe`'s D-195 `output.sidebar`→`render`
  // alias normalization runs under `strict: true`), so by pause time the live
  // `recipe` object no longer hashes to the anchor. Snapshot a deep copy taken
  // HERE — the exact state the engine is about to hash — so
  // `hashRecipe(recipe_snapshot) === result.recipe_hash`. Only inline runs
  // (`request.recipe !== undefined`) persist a snapshot, so only they clone.
  const preEngineRecipeSnapshot =
    request.recipe !== undefined ? structuredClone(recipe) : undefined;
  const preEngineRecipeHash = hashRecipe(preEngineRecipeSnapshot ?? recipe);
  // D-232 — the cycle guard's ancestor set, SEEDED WITH THIS RUN'S RECIPE.
  // Without the seed the guard is a sender-only guard that silently admits
  // `A → A`, and nothing downstream can tell the two apart (see
  // `seedHeldRecipes`' own comment — this is the one place a run starts). A
  // nested run arrives with the stack the gateway already widened; extending it
  // again is a no-op that keeps the property true by construction rather than
  // by the caller having remembered.
  //
  // ⛔ THE EXCHANGE FIRE NEEDS THIS TOO, which is why it is a local rather than
  // an inline expression. A fire with no connection routes LOCAL, so a recipe
  // that fires at itself would re-run, fire again, and never stop — the same
  // loop the invoker's stack closes, arriving by the other door.
  const heldRecipes = internal.held_recipes === undefined
    ? seedHeldRecipes(recipe.recipe_id)
    : extendHeldRecipes(internal.held_recipes, recipe.recipe_id);
  // Acquire only after every potentially-throwing pre-engine setup step. From
  // this point the encompassing finally owns the lease, so a registry/clone
  // failure cannot strand an invisible blocker until process restart.
  if (recordsLeaseBindings.size > 0) {
    if (!deps.recordsStore) {
      throw new RpcError('execution_error', 'Records runtime is unavailable for this recipe.', 503);
    }
    recordsExecutionLease = deps.recordsStore.acquireExecutionLease({
      lease_id: run_id,
      recipe_id: recipe.recipe_id,
      caller_pack: storedRecipeCallerPack ?? `inline:${recipe.recipe_id}`,
      targets: [...recordsLeaseBindings.values()].map((binding) => ({ binding })),
    });
  }
    const executionStartedAt = Date.now();
    await internal.beforeRunStart?.(run_id);
    // D-402 slice H3 (§4.2 item 3) — each browser the recipe names, checked before step 1 by routing's
    // own rule: here, so the question below is never raised for a run that cannot start, and its answer,
    // which starts the run afresh through this path, checks them again. A run resumed part-way is past
    // step 1. See `browser-step-check.ts`.
    const browserProblems = internal.resume_from === undefined
      ? deps.executorConfig.bridgeDispatcherRef?.()?.checkBrowsers?.(browserStepNeeds(recipe, request.config ?? {})) ?? []
      : [];
    // D-402 slice F3 (§7.4) — the question before a run: a fresh run the owner's chat or an AI app
    // started, of an installed recipe whose steps would ask where an approval ahead can stand in,
    // with nothing covering them yet, is held before its first step. The engine does not run: the
    // host's ordinary approval hold is written, marked with the question (`run_question`), and the
    // answer starts the run afresh under this `run_id`.
    const runQuestionInput: RunQuestionPlanInput | undefined = browserProblems.length === 0 && deps.triggerPreapprovals !== undefined
      && runIdentity !== undefined
      ? {
        recipe, recipe_sha256: authoredRecipeSha256, caller: preapprovalCallerOf(runIdentity.source),
        // D-402 slice H4a — its browsers, and what it does in each, by the owner's names for them, when it uses several.
        ...questionBrowsers(recipe, request.config ?? {}, () => deps.executorConfig.bridgeDispatcherRef?.()?.listBrowsers?.() ?? []),
        installed: request.recipe === undefined && request.recipe_id !== undefined, pack_slug: storedRecipePack,
        not_fresh: internal.run_question !== undefined || internal.resume_from !== undefined || reviewed !== undefined
          || internal.preapproval_candidate !== undefined || internal.trial === true || internal.held_recipes !== undefined
          || internal.after_auto_run_qualification !== undefined,
        source: runIdentity.source,
        lookups: {
          getManifest: (slug) => deps.executorConfig.manifests.get(slug),
          packOps: () => runPackOps ?? new Map(),
          ...(deps.contractScan !== undefined ? { ownerRuling: (ingredient_id: string, operation_id: string) =>
            readOwnerOperationOverride({ scan: deps.contractScan!, ingredient_id, operation_id }) } : {}),
          recipeOf: (id) => deps.recipeStore.get(id),
          // D-339 slice 12a — the owner's chats on "Allow" read a Body's numbers without asking.
          ...(deps.bodyNumbers !== undefined ? { heldReadAllowed: (source: import('@recued/contracts').ExecutionSource, slug: string, operation_id: string) =>
            bodyNumbersAllowsRead(deps.bodyNumbers, source, slug, operation_id) } : {}),
        },
        opDeps: { manifestOf: (slug) => deps.executorConfig.manifests.get(slug), ...(runPackOps !== undefined ? { packs: runPackOps } : {}) },
        store: deps.triggerPreapprovals,
        browserSwitchOn: deps.browserPasses !== undefined
          && deps.browserPasses.requestPass(runIdentity.channel_session_id, Date.now()) !== undefined,
        // Ruling 19 — what a yes lets go ahead, where it can be read before the run: a call whose every value is the
        // recipe's own, one of this run's settings, or from a step that only works on them, resolved as the gateway
        // resolves it, in the rows its own approval would show (names, hidden secrets and all). ⛔ The settings as the
        // held run's record keeps them (`config_snapshot`), which the run an answer starts takes: the engine fills in the
        // recipe's defaults as it starts, so read from this run's own a default recipient was missing from the question
        // and then written to.
        settled: (() => {
          const before = { ...stores, config: buildHeldConfigSnapshot(recipe.variables as Record<string, unknown> | undefined, config) } as NamespaceStores;
          const settled = settleSteps(recipe, before);
          const known = { ...before, step: settled.values } as NamespaceStores;
          return { ...settled, resolve: (value: unknown) => (resolveDeep({ value }, known, { deferVault: true }) as { value: unknown }).value,
            argsOf: (slug: string, args: Record<string, unknown>, ofPack: boolean) => (ofPack
              ? resolveStepArgs(args, known, recipe, { deferVault: true })
              : resolveDeep(leaveOutBlankSettings(slug, args, known, recipe), known, { deferVault: true })) as Record<string, unknown> };
        })(),
        switchesOff,
        asksAtSend: (call) => !!messages(call.slug, call.step_id)?.(call.args).length,
        sayStep: (slug, args) => documentReminderSaid(slug, args, deps.getDocumentReminders),
        ...(deps.heldCallDetails !== undefined ? { callRows: (call) => {
          try {
            const value_labels = heldCallValueLabels(deps, [call.args], { ...call, input: call.args }, runIdentity.source);
            return deps.heldCallDetails!({
              checkpoint_id: '', run_id, recipe_id: recipe.recipe_id, gated_step_id: call.step_id, created_at: 0,
              step_state: { [call.step_id]: { input: call.args } },
              approved_target: { ingredient_slug: call.slug, ...(call.operation_id !== undefined ? { operation_id: call.operation_id } : {}),
                ...(call.connection_name !== undefined ? { connection_name: call.connection_name } : {}) },
              ...(value_labels !== undefined ? { preflight_context: { value_labels } } : {}),
            }, deps.ownerTimeZone?.(), runIdentity.source);
          } catch (err) {
            // Display only: the question is asked all the same, naming the action alone.
            console.warn(`[execute-handler] a call the question covers is unreadable for run ${run_id}: ${err instanceof Error ? err.message : String(err)}`);
            return null;
          }
        } } : {}),
        ...(() => {
          const caller = preapprovalCallerOf(runIdentity.source);
          const name = caller?.kind === 'ai_app' ? deps.aiAppNameOf?.(caller.contract_id) : undefined;
          return name !== undefined && name.trim() !== '' ? { appName: name.trim() } : {};
        })(),
        // F3b — what the owner already granted that would let a step through: a site pass for a browser
        // step's site, or a session grant ("Allow in this chat") naming its op. Read, never spent. A grant
        // that pins a call's arguments cannot be matched before the run, so it does not count here.
        coveredBy: (ask, where) => {
          const identity = runIdentity!;
          if (ask.slug === undefined) return false;
          if (isBrowserActionSlug(ask.slug) && where.site !== undefined && deps.browserPasses !== undefined) {
            const principal = writeRulePrincipalOf(identity.source);
            if (principal !== undefined) {
              // D-402 slice H4c — and the browser the step runs in, for a recipe that names its browsers.
              const browser = ask.recipe_id === recipe.recipe_id ? stepBrowsers.get(ask.step_id) : undefined;
              const key = browserPassKeyHash({ principal, recipe: recipe.recipe_id, site: where.site,
                ...(browser !== undefined ? { browser } : {}) });
              // D-402 (2026-11-23) — an AI app's pass "until this job ends" covers the runs in its job.
              if (deps.browserPasses.listPasses(Date.now()).some((pass) => browserPassKeyHash(pass.key) === key
                && (pass.kind === 'always' || pass.channel_session_id === identity.channel_session_id
                  || (browserJob !== undefined && principal.kind === 'ai_app'
                    && pass.channel_session_id === browserJob.channel_session_id)))) return true;
            }
          }
          if (deps.sessionGrantResolver === undefined || ask.risk_tier === undefined || ask.pre_lift_approval === undefined) return false;
          return deps.sessionGrantResolver.match({
            channel: identity.source.channel, actor: identity.source.actor, channel_session_id: identity.channel_session_id,
            ingredient_slug: ask.slug, ...(ask.operation_id !== undefined ? { operation_id: ask.operation_id } : {}),
            risk_tier: ask.risk_tier as RiskTier, pre_lift_approval: ask.pre_lift_approval as OperationApproval,
            // No call yet, so no arguments: a grant that pins them (exact, open) cannot match here.
            arg_shape_hash: '', canonical_payload_hash: '',
            recipe_id: recipe.recipe_id, recipe_hash: (runRecipeHashMemo ??= hashRecipe(recipe)),
            ...(doorSourceContractId !== undefined ? { source_contract_id: doorSourceContractId } : {}),
            ...(doorRunMcpTokenId !== undefined ? { mcp_token_id: doorRunMcpTokenId } : {}),
          }) !== null;
        },
      }
      : undefined;
    // D-402 ruling 17 — a recipe it runs (D-232) that would stop to ask cannot: refused before step 1,
    // naming what would have stopped, and never asked about. Else the question, which covers the recipes
    // it runs too.
    const nestedRefusal = runQuestionInput !== undefined ? nestedRunRefusal(runQuestionInput) : undefined;
    const runQuestion = runQuestionInput !== undefined && nestedRefusal === undefined ? planRunQuestion(runQuestionInput) : undefined;
    const runQuestionStart = runQuestion !== undefined ? runQuestionStartOf(recipe) : undefined;
    // D-201 Slices 10N and 10R — how far each step from the approved one on got,
    // as the engine reports it, for a resumed run the server's own stop may end
    // (`onStoppedByRestart`): the approved step's own run, and the run that
    // finishes a kept one. Sequential steps run one at a time, so a finish
    // belongs to the last step that started.
    const sinceApproval: RestartStepProgress[] = [];
    const approvedStepId = internal.onStoppedByRestart !== undefined
      && (internal.resume_from?.execution_phase ?? 'sequential') === 'sequential'
      ? internal.resume_from?.gated_step_id
      : undefined;
    // D-201 Slice 10R — a stop keeps such a run's alias ledgers with the values
    // the steps left: a replayed value may carry an alias minted after the
    // checkpoint.
    restartLedger = internal.onStoppedByRestart !== undefined && internal.resume_from !== undefined
      ? runLedgers : undefined;
    const execution = browserProblems.length > 0
      ? Promise.resolve({
        recipe_id: recipe.recipe_id, recipe_hash: preEngineRecipeHash, success: false,
        output: { render: [], sidebar: [] }, steps: [], errors: [browserStepRefusal(recipe, browserProblems)],
        duration_ms: 0, validation_issues: [],
      } as Awaited<ReturnType<typeof executeRecipe>>)
      : nestedRefusal !== undefined
      ? Promise.resolve({
        recipe_id: recipe.recipe_id, recipe_hash: preEngineRecipeHash, success: false,
        output: { render: [], sidebar: [] }, steps: [], errors: [nestedRunRefusalError(recipe, nestedRefusal)],
        duration_ms: 0, validation_issues: [],
      } as Awaited<ReturnType<typeof executeRecipe>>)
      : runQuestion !== undefined && runQuestionStart !== undefined
      ? Promise.resolve({
        recipe_id: recipe.recipe_id, recipe_hash: preEngineRecipeHash, success: false,
        output: { render: [], sidebar: [] }, steps: [], errors: [], duration_ms: 0, validation_issues: [],
        awaiting_approval: { gated_step_id: runQuestionStart.gated_step_id, execution_phase: runQuestionStart.execution_phase,
          ...(runQuestionStart.execution_phase === 'prefetch' ? { prefetch_completed: [] } : {}),
          step_state: {}, reason: 'run_question' },
      } as Awaited<ReturnType<typeof executeRecipe>>)
      : executeRecipe({
      ...(internal.regression_capture ? { onTestCaptureInput: internal.regression_capture.input } : {}),
      ...(internal.entry_tool_name !== undefined ? { entry_tool_name: internal.entry_tool_name } : {}),
      // D-336 (spec §53) — a chat door's look at each record change the run makes.
      ...(internal.record_change_check !== undefined ? { recordChangeCheck: internal.record_change_check } : {}),
      ...(grantedByRecipe !== undefined ? { governing_recipe_grant: grantedByRecipe } : {}),
      recipe,
      ...(reviewed ? { reviewedExecution: reviewed.reviewedExecution, preapprovalAddressing: reviewed.preapprovalAddressing } : {}),
      ...(internal.preapproval_candidate || internal.after_auto_run_qualification ? {
        afterTriggerQualification: async () => {
          if (internal.preapproval_candidate !== undefined) {
            const claimed = await deps.preapprovalRuntime!.qualifyAutoRun(internal.preapproval_candidate,
              { run_id, recipe, source: executionSource!, stores });
            // Checkpoint writers and the Commit gateway now share this exact
            // run; no earlier ordinary poll call is retrospectively approved.
            internal.preapproval_run = claimed.handle;
            reviewed = bindReviewed(claimed.handle);
            return { reviewedExecution: reviewed.reviewedExecution, preapprovalAddressing: reviewed.preapprovalAddressing };
          }
          internal.after_auto_run_qualification?.();
        },
      } : {}),
      outputRecipeHash: authoredRecipeHash,
      recipeDefinitionSha256: authoredRecipeSha256,
      stores,
      ...(contextRecipeSnapshot !== null ? { contextRecipeSnapshot } : {}),
      ingredientExecutor: engineExecutor,
      withRunAbortSignal: (signal, run, extendBudget) => {
        effectiveRunAbortSignal = signal ?? runAbortSignal;
        return withRunAbortContext({ run_id, signal, owner_signal: ownerSignal,
          budget_schedule: budgetSchedule,
          unattended_mail: executionSource?.channel === 'schedule' || executionSource?.channel === 'reactive'
            || executionSource?.channel === 'housekeeping' || runAttentionForTriggerSource(request.trigger_source) === 'unattended',
          before_ai_dispatch: beforeAiDispatch,
          sign_in_mail: broughtByMail,
          sign_in_codes: signInCodesOf,
          // The approved target is withheld when the step was edited meanwhile: that yes was to something else.
          ...(internal.resume_from?.approved_target !== undefined ? { approved_step: internal.resume_from.gated_step_id } : {}),
          ...(extendBudget !== undefined ? { extend_budget: extendBudget } : {}) }, run);
      },
      cliInvocationExecutor: deps.cliInvocationExecutor ?? CLI_INVOCATION_EXECUTOR,
      ...(deps.ingestFileDownload
        ? {
            // The ONLY writer of `capturedFilesThisRun`: the capture path itself.
            ingestFileDownload: async (input: Parameters<NonNullable<ExecuteHandlerDeps['ingestFileDownload']>>[0]) => {
              const landed = await deps.ingestFileDownload!(input);
              capturedFilesThisRun.add(landed.record_id);
              return landed;
            },
          }
        : {}),
      ...(deps.describeUploadSource ? { describeUploadSource: deps.describeUploadSource } : {}),
      ...(deps.operationBoundWebhook
        ? { operationBoundWebhook: deps.operationBoundWebhook }
        : {}),
      ...(operationBoundWebhookConsumer
        ? { operationBoundWebhookConsumer }
        : {}),
      strict: true,
      ...(deps.db !== undefined ? { listPositions: listPositions(deps.db) } : {}),
      // D-181 slice 4 — the run id + kill signal for the live active-list /
      // governor. `run_id` labels each gated call's registry entry; the abort
      // signal rejects the run's queued calls when the owner kills it.
      run_id,
      ...(registerLiveRun || parentRun?.signal || scheduleStop ? { runAbortSignal } : {}),
      // D-259 §7.4.2 — engine phase transitions are host-observed
      // liveness. Store only a contract + timestamp for the next concurrent
      // turn; individual CLI heartbeat/file-growth signals replace this with
      // their more specific contract inside the CLI executor.
      onProgress: (event) => {
        if (approvedStepId !== undefined && 'step_id' in event) {
          if (event.type === 'sequential_step_started'
            && (sinceApproval.length > 0 || event.step_id === approvedStepId)) {
            sinceApproval.push({ id: event.step_id, started: true, finished: false, skipped: false, failed: false });
            // D-201 Slice 10AV (10AS findings 7 and 9) — the row first: what a
            // death here would leave, before the step's work begins.
            if (internal.onStepUnderWay !== undefined) {
              const underWay = stepUnderWay({
                approvedStepId,
                stepId: event.step_id,
                steps: recipe.steps,
                progress: sinceApproval,
                stepValues: stores.step as Record<string, unknown>,
                resumeFrom: internal.resume_from,
                chunkedUploadsByStep,
                piiLedgers: () => restartLedger?.serialize(),
              });
              if (underWay !== undefined) {
                try {
                  internal.onStepUnderWay(underWay);
                } catch {
                  // The resumer's own record of where the run is; a death after
                  // it leaves the row an earlier step left (its limit).
                }
              }
            }
          } else if (event.type === 'sequential_step_finished') {
            const running = sinceApproval[sinceApproval.length - 1];
            if (running !== undefined && running.id === event.step_id && !running.finished) {
              running.finished = true;
              running.skipped = event.skipped;
              running.failed = event.error !== null;
              running.error = event.error;
            }
          }
        }
        if (registerLiveRun) deps.inFlightRegistry!.reportProgress(run_id, 'provider-event');
        if (event.type === 'prefetch_arrived' || event.type === 'sequential_step_finished') {
          reportToolProgress({ kind: 'steps',
            current: event.index + (event.type === 'sequential_step_finished' ? 1 : 0),
            total: event.total });
        }
      },
      // D-181 Slice 2 — bound heavy calls inline through the two-lane governor.
      ...(deps.laneGovernor ? { laneGovernor: deps.laneGovernor } : {}),
      // D-181 §10 — the duration-threshold classifier (default-gated fast-lane demotion).
      ...(deps.opDurationClassifier ? { opDurationClassifier: deps.opDurationClassifier } : {}),
      manifestGetter: (slug, requestedVersion) =>
        deps.executorConfig.manifests.get(slug, requestedVersion),
      // D-335 slice G — a page step runs through a connected Browser Bridge;
      // with none, the engine refuses the run before any step.
      browserBridge: (deps.executorConfig.bridgeDispatcherRef?.()?.connectedBridges?.() ?? 0) > 0,
      // A `record_fields` output block names an entity kind, never a catalog
      // slug (an install-internal an author has no business knowing), so the
      // lookup scans installed packs for the one declaring it. Deliberately
      // NOT derived from `manifestGetter` above: supplying that getter arms the
      // D-165 catalog gateway, which would make a field's LABEL depend on
      // whether the recipe holds an operation grant.
      //
      // TWO declaration paths, because decomposition splits one authored cell
      // by ingredient kind: a storage (Records) ingredient lands in the catalog
      // manifest's `surfaces.records.schema.entities`, an http one in the local
      // manifest store's `entity_schemas[].meta_fields` under scope
      // `connection.api.<vendor>.<entity>`. Records is checked first only
      // because it needs no store — neither is privileged, and the 221 http
      // ingredients that declare entities outnumber the 11 storage ones 20:1.
      //
      // First declaration wins. Two installed packs claiming one entity kind is
      // a namespace collision the install coordinator refuses; arbitrating it
      // here would paper over that refusal.
      entityFields: (entity) => {
        for (const slug of deps.executorConfig.manifests.slugs()) {
          const snapshot = deps.executorConfig.manifests
            .get(slug)?.surfaces?.records?.schema?.entities?.[entity];
          if (snapshot !== undefined) return entityFieldsFromRecordsSnapshot(snapshot);
        }
        const store = deps.localManifestStore;
        if (store === undefined) return null;
        // The scope's LAST segment is the entity id (`connection.api.calcom.
        // booking_attendee`). Matching on the whole suffix rather than
        // `endsWith(entity)` keeps `attendee` from matching `booking_attendee`.
        for (const slug of store.listManifests().map((m) => m.slug)) {
          for (const schema of store.getEntitySchemas(slug)) {
            if (schema.scope.slice(schema.scope.lastIndexOf('.') + 1) !== entity) continue;
            const fields = entityFieldsFromMetaFields(schema.meta_fields ?? []);
            if (fields.length > 0) return fields;
          }
        }
        return null;
      },
      ...(recordOutputSources ? { recordOutputSource: recordOutputSources.source } : {}),
      stepCache,
      // Read fresh before a write (engine `step-seed.ts`): in a recipe that
      // writes, reads of the owner's own records skip both cache tiers.
      stepEffect: createStepEffect((slug) => deps.executorConfig.manifests.get(slug)),
      // D-410 ruling 16, part 5 — a check's evidence run reads everything fresh.
      ...(internal.fresh_reads === true ? { allReadsFresh: true as const } : {}),
      sharedResolvers,
      ...(linkSink ? { linkSink } : {}),
      ...(readEnrichmentRow ? { readEnrichmentRow } : {}),
      // D-316 amendment — a `pii-protect` step's `content` tags get the same
      // known-value match the AI adapter gives `llm.pii_fields`: the run's ONE
      // matcher (`run-known-values.ts`), shared with the adapter by `run_id` and
      // released in `releaseRunResources`.
      ...(deps.executorConfig.piiKnownValuesRuns
        ? { piiKnownValues: deps.executorConfig.piiKnownValuesRuns.forRun(run_id) }
        : deps.executorConfig.piiKnownValues
          ? { piiKnownValues: deps.executorConfig.piiKnownValues }
          : {}),
      // D-165 P0 — catalog-form gateway hooks. `connectionProfileResolver`
      // resolves the local per-connection operation profile (grants +
      // overrides); `onGatewayCall` emits the per-call `connection_gateway`
      // audit row (Invariant 5). Both optional — absent profile store ⇒
      // catalog calls fail closed; absent auditLog ⇒ no gateway audit.
      ...(deps.connectionOperationProfiles
        ? {
            connectionProfileResolver: (connection_name: string) =>
              deps.connectionOperationProfiles!.get(connection_name),
          }
        : {}),
      // D-182 §7.2 — forward the pre-built cli reachability resolver (the
      // AUTHORITATIVE cli authorization source; the boot composer wires it from
      // the local `contract.*` store). Absent ⇒ cli catalog ops fail closed
      // `cli_reachability_disabled` (reachability defaults OFF).
      ...(deps.cliReachabilityResolver
        ? { cliReachabilityResolver: deps.cliReachabilityResolver }
        : {}),
      // D-221 — Records is connectionless, but it is not policyless. These
      // hooks are consumed by the catalog gateway only after the same ordinary
      // op-admission / grant / approval path used by provider operations. The
      // first hook is an activation-stamp preflight; `RecordsStore.execute`
      // repeats the full binding comparison inside its transaction.
      ...(deps.recordsStore
        ? {
            recordsReachabilityResolver: (
              principal,
              ingredientId,
              operationId,
              binding,
            ) => recordsOperationAnswer({ records: deps.recordsStore!,
              manifest: slug => deps.executorConfig.manifests.get(slug), scan: deps.contractScan },
            principal, ingredientId, operationId, binding),
            // D-221 — the `csv_ref` dereference, composed HERE and nowhere else.
            // This closure runs AFTER the catalog gateway has admitted the op
            // (grant, approval, reachability, principal) and BEFORE the store,
            // which is the only position where a ref can be read without either
            // re-gating an already-approved intent or handing the records store
            // a file reader. Every non-`import` call passes through untouched.
            // `source_sha256` is folded onto the result because the audit row
            // cannot carry it on this path — the gateway hashed the ref's
            // run-scoped `path`, which names nothing once the run ends.
            // D-437 §5 — a batch that names an import in place of its records
            // is the yes to that import, admitted like any batch by then.
            recordsOperationExecutor: composeRecordsOperationExecutor(
              (call) => saveImport(deps.imports, call, request.execution_source) ?? deps.recordsStore!.execute(call),
              run_id,
            ),
            ...(recordsExecutionLease || recordsEvent
              ? { recordsMutationContext: {
                  ...(recordsExecutionLease
                    ? { execution_lease_id: recordsExecutionLease.lease_id }
                    : {}),
                  ...(recordsEvent ?? {}),
                } }
              : {}),
          }
        : {}),
      // ── D-232 — recipe → recipe, in process ─────────────────────────────
      // An `mcp` binding with NO connection names a recipe on THIS server; the
      // gateway routes (connection ⇒ the peer's server, no connection ⇒ here)
      // and these two hooks are the local arm. Both are consumed only after the
      // ordinary catalog policy / approval path admits, exactly like Records.
      //
      // D-232 — the cycle guard's ancestor set (hoisted to `heldRecipes` above
      // because the exchange fire point needs the same stack).
      heldRecipes,
      // ⛔ THE NESTED RUN INHERITS THE CALLER'S AUTHORITY, NEVER A FRESH ONE.
      // `execution_source` + `contract_snapshot` pass through UNCHANGED, so B
      // runs under exactly the contract that authorized A. Minting a source
      // here — or simply dropping the snapshot, which is the version that
      // compiles — would let a recipe launder its way out of its own gate by
      // adding one hop, and the run would look identical from the outside.
      // That is why the drive test asserts on the contract B's audit row
      // carries, not on B having run.
      // D-261 continuations re-resolve this same C and bearer for the child's
      // independently pinned recipe grant. The root-only narrowed snapshot
      // cannot represent that grant; neither C nor the execution source changes.
      //
      // NOT inherited, deliberately: `config` is the op's args (the callee
      // declares its own variables), `context` is dropped (page / client state
      // belongs to the run that collected it, and `context.caller` is
      // host-owned anyway), and the nested run mints its OWN `run_id` — its own
      // audit anchor, checkpoint and provenance rather than overwriting the
      // caller's.
      localRecipeInvoker: async (call) => {
        const reviewedChild = internal.preapproval_run === undefined ? undefined
          : await deps.preapprovalRuntime!.nested(internal.preapproval_run, call);
        const nested = await handleExecuteInRunContext(
          deps,
          {
            recipe_id: call.recipe_id,
            config: reviewedChild?.config ?? call.args,
            ...(request.connection_revisions ? { connection_revisions: request.connection_revisions } : {}),
            ...(request.execution_source !== undefined
              ? { execution_source: request.execution_source }
              : {}),
            ...(reviewedChild ? deps.preapprovalRuntime!.resolveOrigin(reviewedChild.handle)
              : request.contract_snapshot !== undefined ? { contract_snapshot: request.contract_snapshot } : {}),
            ...(typeof request.trigger_source === 'string'
              ? { trigger_source: request.trigger_source }
              : {}),
            // D-160 I-7 — a nested run IS a hop. Without this every level
            // reports depth 0 and the commit Gateway's `MAX_DISPATCH_DEPTH`
            // ceiling never sees the tree it exists to bound.
            dispatch_depth: (request.dispatch_depth ?? 0) + 1,
          },
          { held_recipes: call.held_recipes,
            // D-320 §3.5 — the called run takes this run's connection for each
            // slot they share, so one run's steps stay on one account.
            ...((inherited) => (Object.keys(inherited).length > 0 ? { inherited_connections: inherited } : {}))(
              inheritableConnections(connectionsUsed),
            ),
            ...(reviewedChild ? { preapproval_run: reviewedChild.handle, run_id: reviewedChild.run_id } : {}),
            ...(internal.entry_tool_name !== undefined ? { entry_tool_name: internal.entry_tool_name } : {}),
            // D-402 ruling 17 — the outermost run, whose caller's answer covers the inner recipe's writes at
            // the versions its question saw: this run's own when it is the outermost, else passed on unchanged.
            ...((outer) => (outer !== undefined ? { outer_caller_run: outer } : {}))(internal.outer_caller_run
              ?? (preapprovalCaller !== undefined ? { recipe_id: authoredRecipe.recipe_id, recipe_sha256: authoredRecipeSha256, run_id,
                ...(Object.keys(runBrowsers).length > 0 ? { browsers: runBrowsers } : {}) } : undefined)),
            ...keptStartingEmail(),
          },
        );
        if (reviewedChild) deps.preapprovalRuntime!.nestedReturned(internal.preapproval_run!, reviewedChild.handle, nested);
        // ⛔ A NESTED RUN THAT FAILED MUST FAIL THE CALLING STEP. The gateway
        // refuses the two shapes that read as results without being ones — a
        // pause, and `success:false` with no errors — but an ordinary failure
        // is a well-formed object that would otherwise flow onward as this
        // step's value AND audit as a successful dispatch. The remote arm
        // classifies a peer's tool error as a step failure (`mcp_tool_error`);
        // the local arm must not be more forgiving than the wire.
        //
        // ⚠ Scoped to failures that CARRY errors, so the empty-errors and
        // paused shapes still reach `assertNestedRunCompleted` at the gateway.
        // Throwing on everything here would leave that guard unreachable —
        // which is this feature's recurring failure, not a tidier version of it.
        if (
          nested.success !== true
          && nested.awaiting_approval === undefined
          && nested.errors.length > 0
        ) {
          throw new Error(
            `Local recipe '${call.recipe_id}' failed: ${nestedRunFailureDetail(nested.errors)}`,
          );
        }
        return nested;
      },
      // D-232 — WHICH local recipes may be invoked. ABSENT DENIES (Invariant 3),
      // so wiring it here is the server's opt-in, and what it asserts is
      // deliberately narrow: the binding must name a recipe that actually
      // exists on this server. A binding naming nothing must not synthesize an
      // operation profile out of its own declaration.
      //
      // ⚠ WHAT THIS DOES NOT DECIDE, said plainly because the name invites the
      // assumption. A connection-less op resolves no connection profile, so the
      // install's per-connection operation-GROUP selection is not consulted on
      // this path — the same structural gap `cli` and `records` each close with
      // an allowlist of their own (`cli_reachability`; the pack-group scan
      // above). The local-recipe kind has no owner-facing allowlist yet, so
      // what stands between a caller and a nested run is: the pack is installed
      // at all, the BINDING (never caller args) names the target, the op's risk
      // floor, and the cycle guard. Narrowing this to an owner-chosen allowlist
      // is the open policy question — D-232 § 19.5.
      localRecipeReachabilityResolver: (target_recipe_id) =>
        deps.recipeStore.get(target_recipe_id) !== null,
      // ── D-232 § 19 — the post-run fire point's host half ─────────────────
      // A recipe RETURNS (`output.render`) or it FIRES (`output.exchange`). The
      // engine derives the payload from the finished RUN; this puts it on the
      // wire, and there is exactly one interesting decision in it.
      //
      // ⛔⛔ THE FIRE IS ITS OWN RUN, and that is the whole answer to "the run is
      // already over, so where does an `ask` hold?". Dispatching inline would
      // leave a gated send with nowhere to pause: the fire would fail, the owner
      // would see a red run, and the peer would get SILENCE — which § 19.4 calls
      // the worst outcome for a correspondent. Re-entering `handleExecute`
      // instead (the same move the local invoker makes) buys the whole pause
      // machinery for free: the send crosses the ordinary catalog gate, an `ask`
      // writes a durable checkpoint + card against THIS dispatch, and the
      // owner's approval delivers the answer later. Nothing is swallowed and
      // nothing goes out unasked.
      //
      // The carrier is the `run-ingredient` kernel recipe — the existing "run
      // one operation, with audit / vault / approval / commit applying normally"
      // primitive, already the engine of every per-ingredient MCP tool. Nothing
      // is synthesized for the exchange.
      exchangeFireHandler: async (payload) => {
        const target = resolveExchangeFireTarget(
          deps.executorConfig.manifests,
          // ⛔ `deliver_to`, NOT `callback_op`. They are the same string only
          // when you are the one ANSWERING; on the asking side, resolving from
          // `callback_op` would dispatch the request through the REPLY
          // operation — the right peer, the wrong direction.
          payload.deliver_to,
        );
        const declaredConnection = payload.connection;
        const connection = declaredConnection !== undefined && declaredConnection !== ''
          ? declaredConnection
          : peerConnectionForContract(
              deps,
              request.execution_source !== undefined
                ? executionSourceContractId(request.execution_source)
                : undefined,
            );
        const expectedContractId = (() => {
          if (!connection || deps.connectionStore === undefined) return undefined;
          try {
            const row = deps.connectionStore.get('mcp', connection);
            if (row === null) return undefined;
            const config = JSON.parse(row.config_json ?? '{}') as Record<string, unknown>;
            return typeof config.peer_contract_id === 'string' && config.peer_contract_id !== ''
              ? config.peer_contract_id
              : undefined;
          } catch {
            return undefined;
          }
        })();
        const fired = await handleExecuteInRunContext(
          deps,
          {
            recipe: RUN_INGREDIENT_RECIPE as unknown as Record<string, unknown>,
            config: {
              ingredient_slug: target.slug,
              input: {
                operation: target.operation_key,
                args: exchangeFireArgs(payload),
                // `run-ingredient`'s step declares no `connection`, so the name
                // rides in the input — `resolveCatalogConnection` reads
                // `s.connection ?? input.connection`. ABSENT routes local, the
                // same discriminator the gateway uses for any mcp binding.
                // § 20.17 — the declared connection, else the one bound to the
                // caller's contract. An answering recipe cannot name its
                // caller's connection (install pins one; the message carries
                // none), and leaving it empty routes LOCAL — answering itself.
                ...((): Record<string, string> => {
                  // ⛔ `??` IS THE WRONG OPERATOR HERE AND IT COST A LOOP.
                  // `payload.connection` comes from `{{config.peer_connection}}`,
                  // and an unset config var resolves to '' — not undefined. `??`
                  // passes '' through, the fallback never runs, and `connection ?
                  // {...} : {}` then drops it: the answer routes LOCAL and the
                  // server ANSWERS ITSELF. The two-server drive showed exactly
                  // that — bob's reply landed on bob, under alice's ref, marked
                  // `succeeded`. An empty declared connection means "I have none
                  // to declare", which is the case § 20.17 exists to serve.
                  // ⛔⛔ D-232 § 28 — FAIL LOUD RATHER THAN ANSWER OURSELVES.
                  // The recipe declared that this answer must LEAVE the server,
                  // and no connection resolved. Falling through to the local
                  // route would file the run under the PEER's ref, deliver it
                  // here, and report `succeeded` — the peer waiting forever for
                  // a letter posted into our own hallway. Seen exactly that way.
                  // ⚠ The check is entirely local: the alternative is asking the
                  // peer which contract they present, which probes another
                  // server before it has agreed to anything. Each side binds its
                  // own connection; the side that got it wrong is the side that
                  // finds out.
                  if (!connection && payload.require_connection === true) {
                    throw new Error(
                      `Exchange ref '${payload.ref}' must be delivered to a peer, but no `
                      + 'installed mcp connection is bound to the contract of the caller it is '
                      + `answering (${String(executionSourceContractId(request.execution_source ?? {} as never) ?? 'none')}). `
                      + 'Set `config.peer_contract_id` on the connection that reaches them to the '
                      + 'contract THEY present when they call you. Refusing rather than delivering '
                      + 'this answer to ourselves.',
                    );
                  }
                  return connection ? { connection } : {};
                })(),
              },
            },
            // Same actor + contract as the run that declared the exchange, for
            // the same reason the local invoker inherits them: an answer sent
            // under a fresh identity is an answer that escaped its own gate.
            ...(request.execution_source !== undefined
              ? { execution_source: request.execution_source }
              : {}),
            ...(request.contract_snapshot !== undefined
              ? { contract_snapshot: request.contract_snapshot }
              : {}),
            ...(typeof request.trigger_source === 'string'
              ? { trigger_source: request.trigger_source }
              : {}),
            dispatch_depth: (request.dispatch_depth ?? 0) + 1,
          },
          // The fire's own run IS the answer's crossing, so it is the run whose
          // outcome "did it reach the peer" asks about. Filing it under the ref
          // is what makes that question answerable later.
          {
            held_recipes: heldRecipes,
            exchange_ref: payload.ref,
            // ── § 20.19, THE INHERITANCE ARM — AND WHY ONLY HERE ──
            //
            // The carrier is `recued/run-ingredient`, a KERNEL recipe: bundled
            // in the binary, invisible in the marketplace, never in
            // `installRegistry`, and therefore an identity NO door can ever be
            // granted. It exists to carry one op dispatch. So it IS the
            // declaring recipe's op-step, wearing a recipe's costume for the
            // sake of having a run to hold a gated `ask` — and refusing it a
            // grant its declaring run holds refuses that run's own step.
            //
            // ⛔ THE LINE, STATED SO THE NEXT HOP DOESN'T CROSS IT: this does
            // NOT go on `localRecipeInvoker` below. That callee is a real
            // Tier-2 recipe with its own grantable name — a door that should
            // reach it can be granted it. Recipes are the grantable unit; ops
            // inside one are not. Inheriting into something the owner COULD
            // have granted separately would convert "granting a recipe grants
            // what it does" into "granting a recipe grants everything it can
            // reach", which is a different and much larger promise.
            ...(grantedByRecipe !== undefined
              ? { granted_by_recipe: grantedByRecipe }
              : {}),
            ...keptStartingEmail(),
          },
        );
        // ⛔ A HOLD IS NOT A FAILURE HERE — it is the design. The answer is
        // durably queued behind the owner's card and will go out on approval, so
        // failing the declaring run would report "did not answer" about a run
        // that will. (A pause the host could NOT make durable is downgraded to a
        // real error by `handleExecute` itself and lands in the branch below.)
        // ⛔ NOTHING TO REPORT ON EITHER STOPPED PATH, AND SAYING SO EXPLICITLY.
        // A hold has not reached the peer yet (no response exists to read a
        // verdict from), and a failed carrier throws below into the `accepted:
        // false` receipt — where a peer verdict would be claiming knowledge of a
        // conversation that never happened.
        if (fired.awaiting_approval === true) {
          return expectedContractId !== undefined
            ? { expected_contract_id: expectedContractId }
            : {};
        }
        if (fired.success !== true) {
          // ⛔⛔ CARRY THE CODE, OR THE CLASSIFICATION DIES HERE. This wraps the
          // nested run's errors in a plain `Error`, and a plain Error has no
          // code — so § 21's classifier saw nothing and called an UNREACHABLE
          // peer a generic `error`, which is the one kind that never retries.
          // The receipt then told the caller "not retrying" about the single
          // case § 24 exists to retry. Exactly the collapse the gateway's
          // `NETWORK_ERROR` had one hop earlier: a distinction thrown away
          // upstream cannot be recovered downstream.
          throw Object.assign(new Error(
            `dispatching '${target.slug}.${target.operation_key}': `
            + nestedRunFailureDetail(fired.errors),
          ), ((): { code?: string } => {
            const code = (fired.errors ?? [])
              .map((e) => (e as { code?: unknown }).code)
              .find((c): c is string => typeof c === 'string');
            return code !== undefined ? { code } : {};
          })());
        }
        // D-232 § 30 — THE LETTER WENT, AND THE PEER TOLD US SOMETHING ABOUT
        // THEIRS. Handing it back is the whole fix: the engine attaches it to
        // the run beside our own `accepted: true` receipt (both true, about
        // different questions), the anchor persists it under the ref, and § 23
        // can finally say "the peer cannot reply" instead of `awaiting`.
        //
        // ⚠ `undefined` when the peer sent no receipt — every non-Recued
        // correspondent, and every ordinary successful answer. It is never
        // synthesized: an absent verdict must not read as a good one.
        const peer_ack = peerAckFromCarrierOutput(fired.output);
        return {
          ...(peer_ack !== undefined ? { peer_ack } : {}),
          ...(expectedContractId !== undefined
            ? { expected_contract_id: expectedContractId }
            : {}),
        };
      },
      // D-165 P3.path-picker (Slice 3b) — resolve a connection's stored
      // `subresource_path` so the catalog gateway can enforce an operation's
      // `path_scope`. Reads the connection RECORD (not the grant profile);
      // `'api'` is the catalog dispatch kind (the gateway dispatches catalog
      // ops over the api surface). Absent store ⇒ resolver unwired ⇒ the gate
      // treats every connection as whole-account (`/`).
      // D-320 audit — the governing contract's list of connections, so a call on one
      // it does not list is refused before any approval is asked for it.
      ...(deps.contractOverlay !== undefined && executionSource !== undefined
        ? {
            admitsConnection: (connection_name: string) =>
              deps.contractOverlay!.admitsConnection(executionSource, connection_name),
          }
        : {}),
      // D-346 follow-up — an action switched off for its caller, refused before the ask.
      ...(operationRefusal !== undefined ? { operationRefusal } : {}),
      // D-410 slice 1a — Pause AI, for the catalog gateway's cell decision inside an AI automation.
      ...(deps.aiAutomationPaused !== undefined ? { aiAutomationPaused: deps.aiAutomationPaused } : {}),
      // D-410 slice 10, part 4 — and its Auto, read live, for the same cell decision.
      ...(deps.aiAutomationAutoOn !== undefined ? { aiAutomationAutoOn: deps.aiAutomationAutoOn } : {}),
      // D-410 slice 4a — a case the owner holds, for the same cell decision (ruling 15).
      ...(deps.aiAutomationCaseHeld !== undefined ? { aiAutomationCaseHeld: deps.aiAutomationCaseHeld } : {}),
      // D-410 slice 6 — the case's sender, for a lookup inside an AI automation.
      ...(deps.aiAutomationBookingAllowed && { aiAutomationBookingAllowed: deps.aiAutomationBookingAllowed }),
      ...(deps.aiAutomationCaseSender !== undefined ? { aiAutomationCaseSender: deps.aiAutomationCaseSender } : {}),
      // D-410 slice 11 — and the case whose record started this run, which its calls for a person are held to; and the
      // case told when one is refused for it.
      ...(deps.aiAutomationRunCase !== undefined ? { aiAutomationRunCase: deps.aiAutomationRunCase } : {}),
      ...(deps.aiAutomationCaseRefused !== undefined ? { aiAutomationCaseRefused: deps.aiAutomationCaseRefused } : {}),
      ...(deps.connectionStore
        ? {
            connectionSubresourcePathResolver: (connection_name: string) =>
              deps.connectionStore!.get('api', connection_name)?.subresource_path,
            connectionBaseUrlResolver: (connection_name: string) =>
              connectionBaseUrlFromConfig(
                deps.connectionStore!.get('api', connection_name)?.config_json,
              ),
          }
        : {}),
      ...((emit) => (emit !== undefined || recordFollowers.size > 0 || recordOutputSources !== undefined
        ? {
            onGatewayCall: (event: Parameters<NonNullable<typeof emit>>[0]) => {
              recordOutputSources?.observe(event);
              // D-320 ruling 20g — a call a record step made: on the run's record.
              if (event.outcome === 'success' && event.step_id !== undefined && recordFollowers.has(event.step_id)) {
                followedCalls.push({ catalog: event.ingredient_id, connection_name: event.connection_name });
              }
              emit?.(event);
            },
          }
        : {}))(deps.auditLog ? createGatewayAuditEmitter(deps.auditLog, Date.now, deps.ownerWordLedger, deps.runDecisions) : undefined),
      // D-177 catalog-gate session-grant loop — the catalog gate's grant seam
      // (absent ⇒ every catalog `ask` holds exactly as pre-loop).
      ...(catalogSessionGrants ? { catalogSessionGrants } : {}),
      // D-341 slice B1 — a trigger's standing pre-approval, at the catalog gate (the commit
      // gateway gets the same host for a single-op ingredient).
      ...(triggerPreapprovals ? { triggerPreapprovals } : {}),
      // D-348 slice 5 — and the rule for the request a chat run was made for.
      ...(chainRules ? { chainRules } : {}),
      // D-410 slice 2 — and, in a run nobody watches, the ledger of what each call made or changed.
      ...(recordLedger ? { recordLedger } : {}),
      // D-410 slice 8 — and Recued's own ledger of payouts, whoever runs it.
      ...(deps.payoutLedger ? { payoutLedger: deps.payoutLedger } : {}),
      // D-410 slice 9 — and whether a run nobody watched made or changed a record, which the owner's lift reads (§3.6).
      ...(deps.runRecordLedger
        ? { recordFromUnwatchedRun: (record: LedgerRecordRef) => deps.runRecordLedger!.forRecord(record, 1).length > 0 } : {}),
      // D-410 slice 9, part 2 — and whether an op's proof stands, which a lift on evidence holds on.
      ...(deps.opProofs ? { opProven: (ingredient_id: string, operation_id: string, terms_hash: string) =>
        opProofStands(deps.opProofs!.get(ingredient_id, operation_id), terms_hash) } : {}),
      // D-410 ruling 16 — and the evidence the owner's own checks vouched with, each piece once.
      ...(deps.ownerCheckEvidence ? { ownerCheckEvidence: deps.ownerCheckEvidence } : {}),
      ...(deps.readOwnerCheckSource ? { readOwnerCheckSource: deps.readOwnerCheckSource } : {}),
      ...(deps.outreachStopListed ? { outreachStopListed: deps.outreachStopListed } : {}),
      // D-410 ruling 18 — and the AI's second confirmation on a check that vouched.
      ...(deps.ownerCheckAiConfirm ? { ownerCheckAiConfirm: deps.ownerCheckAiConfirm } : {}),
      // D-410 ruling 16, part 5c — a colleague's answers, read by the gate. Only a run's: the chat's raw op has none,
      // so a check that asks a colleague refuses there (`raw-op-dispatch.ts` leaves it out).
      ...(deps.ownerCheckPersonAsks ? { ownerCheckPersons: {
        answer: (input: Parameters<NonNullable<ExecuteHandlerDeps['ownerCheckPersonAsks']>['answerFor']>[0]) =>
          deps.ownerCheckPersonAsks!.answerFor(input),
      } } : {}),
      ...(deps.ownerCheckTests ? { ownerCheckTested: (ingredient_id: string, operation_id: string, check_id: string,
        definition_hash: string) => ownerCheckTestStands(deps.ownerCheckTests!.get(ingredient_id, operation_id, check_id),
        definition_hash) } : {}),
      // D-339 slice 12a — and the owner's chats' "Allow" for a Body's numbers.
      ...(heldReads ? { heldReads } : {}),
      ...(typeof request.trigger_source === 'string'
        ? { trigger_source: request.trigger_source }
        : {}),
      // D-166 Slice 4d.3 — thread the execution actor onto the engine ctx so
      // the catalog gateway resolves the `contract.override` scope's required
      // `actor` segment at dispatch (consumed by the override-tightening layer
      // wired via `contractScan` below). Conditional-spread so an absent
      // `execution_source` (legacy dispatch paths) leaves `ctx.actor` unset —
      // the override scope then matches no row and the connection-keyed profile
      // floor stands unchanged.
      ...(executionSource?.actor ? { actor: executionSource.actor } : {}),
      // D-192 6c.2c — thread the create-plan re-run admission (internal-only, set by
      // the create-plan re-run wiring) onto the ctx: the id of the step whose create
      // the confirm approved. `buildStepMeta` admits that step's vendor create past
      // its `'ask'` gate; every other step gates unchanged. Absent on every wire /
      // chat / MCP / recipe run.
      ...(typeof internal.work_entity_write_preadmitted_step_id === 'string'
        && internal.work_entity_write_preadmitted_step_id.length > 0
        ? { work_entity_write_preadmitted_step_id: internal.work_entity_write_preadmitted_step_id }
        : {}),
      // D-182 §6/§10 step 7 — thread the FULL execution source + the run's
      // correlation id onto the engine ctx so the catalog gateway can stamp the
      // op-level audit identity (`execution_source` + `origin_unit_id` via
      // `deriveOriginUnit(source, { run_id, correlation_id })`) onto every
      // `GatewayCallAudit`. `actor` / `contract_id` above stay (their existing
      // policy consumers); these add the channel + per-channel ids the audit +
      // origin-unit derivation need. `correlation_id` rides off `commitFields`
      // (set alongside `execution_source` on the same source-present path).
      // Conditional-spread so a source-less dispatch leaves the audit fields
      // unstamped (legacy direct rpc / dbless tests) — never breaking dispatch.
      ...(executionSource !== undefined ? { execution_source: executionSource } : {}),
      // D-409 — the steps whose write an AI decided, for the catalog gateway's ceiling.
      ...(aiDecidedWrites.size > 0 ? { ai_decided_write_steps: aiDecidedWrites } : {}),
      // D-209 #1 — thread the resolved contract snapshot onto the ctx so the
      // catalog gateway's per-op ceiling is PER-DOOR (the snapshot's authored
      // `max_risk_without_approval`), not the flat contracted default. Absent
      // snapshot ⇒ `resolveTrustCeiling` keeps its flat defaults.
      ...(request.contract_snapshot !== undefined
        ? { contract_snapshot: request.contract_snapshot }
        : {}),
      ...(commitFields.correlation_id !== undefined
        ? { correlation_id: commitFields.correlation_id }
        : {}),
      // D-161 P1 — thread the run's contract_id (when contracted) onto
      // the engine ctx alongside `actor`, so kernel write-handlers
      // (`enrichment-upsert` / `annotation-create` / `link-create`) can stamp
      // the `origin_contract_id` half of the origin facet (N.4). Absent
      // for unrestricted / system / no-source runs.
      ...(executionSource !== undefined
        && executionSourceContractId(executionSource) !== undefined
        ? { contract_id: executionSourceContractId(executionSource)! }
        : {}),
      // D-166 Slice 4d.4 — the `contract.*` scan callback. Paired with `actor`
      // above, the catalog gateway composes the user's `contract.override` rows
      // for the dispatched (actor, ingredient, operation) and TIGHTENS the
      // connection-keyed profile-floor resolution (restrict only). Absent (no
      // contract store wired — dbless / unit paths) ⇒ override layer skipped.
      ...(runResourceReview ? { resourceReview: runResourceReview } : {}),
      ...(ordinaryLocalMutations ? { localMutations: ordinaryLocalMutations } : {}),
      ...(deps.contractScan ? { contractScan: deps.contractScan } : {}),
      // D-402 slice C — a trial of a draft: every catalog write asks.
      ...(internal.trial === true ? { trial: true as const } : {}),
      // D-157 server-wiring — switch the engine into resume mode when
      // the resumer threaded `resume_from` through `internal`. The
      // engine skips every trigger / prefetch step (their outputs
      // already live on the seeded `stores.step`) and starts the
      // sequential loop at `gated_step_id`; the gated dispatch carries
      // the `StepMeta.preflight_admitted` resume-grant marker that
      // admits the call past the gateway probe.
      ...(internal.resume_from
        ? {
            resumeFrom: {
              ...(internal.resume_from.resource_review ? { resource_review: internal.resume_from.resource_review } : {}),
              ...(internal.resume_from.approval_recovery ? { approval_recovery: true as const } : {}),
              gated_step_id: internal.resume_from.gated_step_id,
              ...(internal.resume_from.execution_phase ? { execution_phase: internal.resume_from.execution_phase } : {}),
              ...(internal.resume_from.trigger_state ? { trigger_state: internal.resume_from.trigger_state } : {}),
              ...(internal.resume_from.prefetch_completed ? { prefetch_completed: internal.resume_from.prefetch_completed } : {}),
              ...(internal.resume_from.foreach_progress !== undefined
                ? { foreach_progress: internal.resume_from.foreach_progress }
                : {}),
              ...(internal.resume_from.egress_bound !== undefined
                ? { egress_bound: internal.resume_from.egress_bound }
                : {}),
              // D-165 follow-on (op-identity binding) — carry the approved
              // identity onto the resumed gated step so the catalog gate
              // re-verifies it before honoring `preflight_admitted`.
              ...(internal.resume_from.approved_target !== undefined
                ? { approved_target: internal.resume_from.approved_target }
                : {}),
              // D-173 N.5 — carry the consumed checkpoint's editable-args
              // overrides onto the resumed gated step. The engine shallow-
              // merges them over the gated step's authored args before
              // dispatch (gated step only). This `internal` channel is the
              // boundary: `internal.resume_from` is populated EXCLUSIVELY by
              // `PreflightResumer.resumeRun` off the consumed checkpoint
              // (`buildResumeInputs` reads `checkpoint.arg_overrides`), and
              // the `internal` parameter is off `ExecuteRequest` so no wire
              // dispatcher can smuggle overrides through it (N.5 MUST).
              ...(internal.resume_from.arg_overrides !== undefined
                ? { arg_overrides: internal.resume_from.arg_overrides }
                : {}),
              // D-201 Slice 10N — the step's value from before a restart
              // stopped the run: it stands in for the call. Same boundary:
              // only the resumer sets it, from its own record of that stop.
              ...(internal.resume_from.replayed_result !== undefined
                ? { replayed_result: internal.resume_from.replayed_result }
                : {}),
              // D-201 Slice 10R — and the steps after it that had finished
              // before that stop, each standing in for its step, so the run
              // goes on from the first that had not. Same boundary.
              ...(internal.resume_from.replayed_steps !== undefined
                ? { replayed_steps: internal.resume_from.replayed_steps }
                : {}),
              // D-177 P3 — carry the `allow_session` answer's mint
              // instruction onto the resumed gated step. Same boundary as
              // the siblings: `internal.resume_from` is populated EXCLUSIVELY
              // by `PreflightResumer.resumeRun` off the answer context, and
              // `internal` is off `ExecuteRequest` — no wire dispatcher can
              // mint itself a grant through it (N.5).
              ...(internal.resume_from.session_grant !== undefined
                ? { session_grant: internal.resume_from.session_grant }
                : {}),
              // D-177 P5a — carry the batched approve's member-claim
              // instruction onto the resumed gated step. Same boundary as
              // the siblings: only the batch answer flow populates it
              // (via the resumer), and `internal` is off `ExecuteRequest`
              // — no wire dispatcher can claim itself a member (N.10).
              ...(internal.resume_from.batch_claim !== undefined
                ? { batch_claim: internal.resume_from.batch_claim }
                : {}),
              // § 7 follow-on — the consumed checkpoint's pii-ledger
              // snapshot; `runLedgers` is hydrated from it (above) so
              // post-gate restores return real values.
              ...(internal.resume_from.list_reads ? { list_reads: internal.resume_from.list_reads } : {}),
              ...(internal.resume_from.pii_ledgers !== undefined
                ? { pii_ledgers: internal.resume_from.pii_ledgers }
                : {}),
            },
          }
        : {}),
      // Owned here: the engine leaves a store it did not mint for its host to dispose.
      piiLedgerStore: runLedgers,
    });
    const stoppedResult = (): ExecutionResult => ({
      // Keep the engine's input hash, which may differ from the authored hash after lowering.
      recipe_id: recipe.recipe_id, recipe_hash: preEngineRecipeHash, success: false,
      output: { render: [], sidebar: [] }, steps: [], errors: [],
      duration_ms: Date.now() - executionStartedAt, validation_issues: [],
    });
    let executionOutcome: AbortAwareExecutionOutcome;
    try {
      executionOutcome = registerLiveRun
        ? await awaitExecutionOrOwnerAbort(
            execution, killController.signal, stoppedResult,
            () => deps.inFlightRegistry!.waitForSubprocessDrain?.(run_id) ?? Promise.resolve(),
          )
        : { result: await execution };
    } catch (error) {
      // Stopped in a loop or beside other steps, the engine throws where it hands back a result elsewhere. The run is
      // recorded all the same; what stopped it (a Stop, a parent's time limit, a schedule's daily AI limit) is told below.
      if ((error as { code?: unknown } | null)?.code !== 'run_killed' || !runAbortSignal.aborted) throw error;
      executionOutcome = { result: stoppedResult(), drain: Promise.resolve() };
    }
    let result = executionOutcome.result;
    if (aiCallOutcome.stop && !ownerSignal.aborted) {
      result = {
        ...result,
        success: false,
        awaiting_approval: undefined,
        awaiting_peer: undefined,
        output: { render: [], sidebar: [] },
        errors: [
          aiCallOutcome.stop,
          ...result.errors.filter(error => error.code !== 'AI_SCHEDULE_CALL_LIMIT_REACHED' && error.code !== 'run_killed'),
        ],
      };
    }
    // Retain the ancestor's budget failure when unwinding a child call.
    // An owner stop has its own terminal below.
    if (parentRun?.signal?.aborted && !parentRun.owner_signal?.aborted) {
      const reason: unknown = parentRun.signal.reason;
      const aiLimit = reason instanceof LLMError && reason.code === 'AI_SCHEDULE_CALL_LIMIT_REACHED'
        ? reason : undefined;
      result = {
        ...result,
        success: false,
        awaiting_approval: undefined,
        awaiting_peer: undefined,
        output: { render: [], sidebar: [] },
        errors: [{
          error_id: `${run_id}:parent_budget`,
          code: aiLimit ? 'AI_SCHEDULE_CALL_LIMIT_REACHED' : 'RECIPE_BUDGET_EXCEEDED',
          severity: 'error',
          message: aiLimit?.message ?? 'The parent recipe exceeded its time budget and stopped this run.',
          source: { recipe_id: recipe.recipe_id, step_id: null, ingredient_slug: null },
          details: aiLimit?.details ?? {},
          timestamp: new Date().toISOString(),
          retryable: false,
        }],
      };
    }
    try { internal.regression_capture?.result(result); }
    catch { /* Capture failures cannot reinterpret a completed live execution. */ }
    // D-410 slice 11 — the steps its host asked to read (`step_results`), as the run ended.
    try {
      const wanted = internal.step_results;
      if (wanted !== undefined) {
        wanted.sink(result.steps.filter((log) => wanted.ids.includes(log.id))
          .map((log) => ({ id: log.id, skipped: log.skipped, result: log.result })));
      }
    } catch { /* Reading a run cannot reinterpret it. */ }
    drainingExecution = executionOutcome.drain;
    // D-181 § 7c — a run that was stopped, or ran out of time, names no step. The receipt of what the owner approved then
    // closes with what that step returned, if it is known to have ended, else with what its calls did. A Stop waits for their
    // answers ("stopping"); out of time, the engine has. The server's own stop has its own rule (`stoppedByOwnServer`).
    const brokenOff = internal.gated_action_ref !== undefined && internal.resume_from !== undefined
      && (executionOutcome.drain !== undefined || result.errors[0]?.code === 'RECIPE_BUDGET_EXCEEDED');
    const approvedValue = (stores.step as Record<string, unknown>)[internal.resume_from?.gated_step_id ?? ''];
    const cutOff = (ended: unknown): boolean => (ended as { error?: { code?: unknown } | null } | null)?.error?.code === 'run_killed';
    const approvedEnded = brokenOff && sinceApproval[0]?.finished && ![sinceApproval[0], approvedValue].flat().some(cutOff)
      ? sinceApproval[0] : undefined;
    const approvedOnItsWay = brokenOff && approvedEnded === undefined && deps.isDraining?.() !== true;
    if (approvedOnItsWay && executionOutcome.drain !== undefined) {
      await waitForStoppedAction(executionOutcome.drain, () => deps.isDraining?.() === true);
    }
    // D-181 slice 4 / D-259 §7.4 — the instant the engine returns OR the
    // caller-facing await is abandoned, consume the run's KILL
    // marker (the only marker `registerLiveRun` now records — `cancel()` no longer
    // writes a run-level marker, §7c) and retire the run from the live active-list
    // — BEFORE any post-engine await (checkpoint persistence / ask raise). This
    // runs synchronously after the selected outcome, so no concurrent
    // `execution.kill` can interleave to mis-stamp an already-finished or paused
    // run. On abandon, the engine may still be draining a non-cancellable
    // transport; it can no longer advance the recipe, and its late commit says
    // what it did (§7c). `completeRun` is idempotent (the `finally` repeats it on the
    // throw path); a kill arriving after this point finds the run retired.
    const consumedTermination = registerLiveRun
      ? deps.inFlightRegistry!.takeTermination(run_id)
      : undefined;
    if (liveRunRegistered) deps.inFlightRegistry!.completeRun(run_id);
    // D-181 §7c — derive the run's owner-control termination from the authoritative
    // signals: the registry's `killed` marker or an ancestor's owner signal
    // (deliberate kill — always honored,
    // even on a run that finished before the abort was observed), OR a genuine
    // failure carrying the engine's `slot_cancelled` step-error marker (a queued
    // call's cancel that actually failed the run). A swallowed cancel leaves no
    // such error, so a run that succeeds / pauses / fails for an unrelated reason
    // is never mislabelled cancelled. Drives `error_category` / `commit_status` /
    // the agent's `run_terminated`.
    const runTermination = deriveRunTermination({
      killed: consumedTermination === 'killed' || parentRun?.owner_signal?.aborted === true,
      success: result.success,
      errors: result.errors,
    });
    // Settle the operation that THIS invocation resumed from its own step log,
    // never from the recipe's overall response. A later step—or a later
    // target/bound segment in this foreach—may immediately raise another ask;
    // that is a different action receipt.
    let resumedPeerActionPending = false;
    let gatedActionSegmentPredecessorRef: string | undefined;
    // D-201 Slice 10N — set when the server's own stop ended this resumed run.
    let restartStop: ApprovedRunRestartStop | undefined;
    let pendingForeachSegmentSettlement: {
      action_ref: string;
      step: ExecutionResult['steps'][number];
      start_index: number;
      end_index: number;
    } | undefined;
    // D-201 Slices 10N and 10R — the server's own stop, not the owner's Stop:
    // the drain abandoned the engine of a resumed run the resumer may keep.
    const stoppedByOwnServer = runTermination === 'killed' && approvedStepId !== undefined
      && executionOutcome.drain !== undefined && !approvedOnItsWay && deps.isDraining?.() === true;
    const classifyThisStop = (): RestartStopClassification => classifyRestartStop({
      approvedStepId: approvedStepId!,
      steps: recipe.steps,
      progress: sinceApproval,
      stepValues: stores.step as Record<string, unknown>,
      ...restartClassificationContext({
        approvedStepId: approvedStepId!,
        resumeFrom: internal.resume_from,
        chunkedUploadsByStep,
      }),
    });
    if (internal.gated_action_ref !== undefined && internal.resume_from !== undefined) {
      const approvedId = internal.resume_from.gated_step_id;
      const approvedCalls = brokenOff && approvedEnded === undefined
        ? (await deps.commitStore?.listByRun(run_id) ?? []).filter((call) => call.sent_by?.step_id === approvedId && call.dispatched_at >= executionStartedAt) : [];
      const resumedStep = result.steps.find(
        (step) => step.id === approvedId,
      ) ?? (approvedEnded !== undefined && !stoppedByOwnServer
        ? endedStepLog(approvedEnded, stores.step as Record<string, unknown>, isApprovedLoop(recipe.steps, approvedId)) : undefined);
      if (resumedStep !== undefined) {
        const resumedUploads = chunkedUploadsByStep.get(resumedStep.id) ?? [];
        const boundedForeachStart = internal.resume_from.foreach_progress?.next_index;
        const boundedForeach = resumedStep.foreach !== undefined
          && boundedForeachStart !== undefined
          && (internal.resume_from.egress_bound !== undefined || internal.resume_from.foreach_progress?.single_message === true);
        await settleCompletedGatedStep(
          deps.gatedActionStore,
          internal.gated_action_ref,
          resumedStep,
          boundedForeach ? resumedUploads.slice(0, 1) : resumedUploads,
          boundedForeachStart !== undefined && resumedStep.foreach !== undefined
            ? {
                start_index: boundedForeachStart,
                ...(boundedForeach
                  ? { end_index: boundedForeachStart + 1 }
                  : {}),
              }
            : undefined,
        );
      } else if (runTermination !== undefined || approvedCalls.length > 0) {
        // D-201 Slice 10N — not the owner's Stop: the server's own stop, which
        // abandoned the engine. What the engine reported says how far the
        // approved step got, and the resumer is told before the record.
        if (stoppedByOwnServer) {
          restartStop = await settleRestartStop({
            store: deps.gatedActionStore,
            actionRef: internal.gated_action_ref,
            approvedStepId: approvedStepId!,
            classification: classifyThisStop(),
            piiLedgers: restartLedger?.serialize(),
            approvedForeach: isApprovedLoop(recipe.steps, approvedStepId!),
          });
        } else {
          const { foreach_progress: loop, egress_bound, resource_review } = internal.resume_from;
          await finishResumedGatedActionReceipt(
            deps.gatedActionStore,
            internal.gated_action_ref,
            stoppedActionReceipt(
              approvedCalls,
              // Where each item is asked for by itself, the yes was for one.
              loop === undefined || (egress_bound ?? resource_review) !== undefined || loop.single_message === true || internal.trial === true
                ? undefined : loop.source_length - loop.next_index,
              runTermination !== undefined ? { run_terminated: runTermination } : { errors: result.errors },
            ),
          );
        }
      } else if (
        result.awaiting_peer?.gated_step_id === internal.resume_from.gated_step_id
        && result.awaiting_peer.person === undefined
      ) {
        // `core.peer.ask` is terminal for THIS approval once its exchange is
        // handed off. The peer's eventual reply continues under exchange_ref.
        resumedPeerActionPending = true;
      } else if (
        result.awaiting_peer?.gated_step_id === internal.resume_from.gated_step_id
      ) {
        // D-410 ruling 16, part 5c — the call the owner approved now waits for a colleague's yes (a check they added
        // while it waited for them). It did not run, and nothing hands it off: their answer continues the run
        // unapproved, and the gate asks the owner again where the op asks. This approval is spent.
        await finishResumedGatedActionReceipt(
          deps.gatedActionStore,
          internal.gated_action_ref,
          {
            status: 'cancelled',
            status_message: 'It now waits for a colleague\'s yes first, and asks you again after their answer.',
            result: { waiting_for: 'colleague' },
            observed: { items: 1, succeeded: 0, failed: 0 },
          },
        );
      } else if (
        result.awaiting_approval?.gated_step_id === internal.resume_from.gated_step_id
      ) {
        const previous = internal.resume_from.foreach_progress;
        const next = result.awaiting_approval.foreach_progress;
        const progressed = previous !== undefined
          && next !== undefined
          && previous.step_id === internal.resume_from.gated_step_id
          && next.step_id === previous.step_id
          && next.source_length === previous.source_length
          && next.source_hash === previous.source_hash
          && next.next_index > previous.next_index
          && next.next_index === next.results.length;
        if (progressed && previous !== undefined && next !== undefined) {
          pendingForeachSegmentSettlement = {
            action_ref: internal.gated_action_ref,
            step: {
              id: next.step_id,
              type: 'ingredient',
              skipped: false,
              result: next.results,
              error: null,
              duration_ms: 0,
              foreach: {
                items: next.results.length,
                failed: next.results.filter((entry) => !entry.ok).length,
              },
            },
            start_index: previous.next_index,
            end_index: internal.resume_from.egress_bound !== undefined || previous.single_message
              ? previous.next_index + 1
              : next.next_index,
          };
          gatedActionSegmentPredecessorRef = internal.gated_action_ref;
        }
        // No progress means the same act re-held before dispatch (for example
        // a failed grant claim). It renews the current receipt. Once at least
        // one item completed, the next ask is a distinct operation segment;
        // its predecessor settles only after the new checkpoint/receipt exist.
      } else {
        await finishResumedGatedActionReceipt(
          deps.gatedActionStore,
          internal.gated_action_ref,
          {
            status: 'in_doubt',
            status_message: 'Recued cannot tell how it ended. Check Logs before you try again.',
            result: { errors: result.errors },
            observed: { items: 1, succeeded: 0, failed: 0 },
          },
        );
      }
    }
    // D-201 Slice 10R — the run that finishes a kept one has no receipt of its
    // own (the first stop settled it), so a second stop is read here, and kept
    // again with what this run did too.
    if (restartStop === undefined && internal.gated_action_ref === undefined && stoppedByOwnServer) {
      restartStop = await settleRestartStop({
        store: undefined,
        actionRef: undefined,
        approvedStepId: approvedStepId!,
        classification: classifyThisStop(),
        piiLedgers: restartLedger?.serialize(),
        approvedForeach: isApprovedLoop(recipe.steps, approvedStepId!),
      });
    }
    if (restartStop !== undefined) {
      keptForNextStart = restartStop.kind === 'unsent' || restartStop.kind === 'returned';
      // D-201 Slice 10BI (10BF finding 4) — the row first, then the record as it
      // stands: only a run its caller holds is told its try again asks again.
      let heldForTryAgain = false;
      try {
        // D-201 Slice 10AB (10AA finding 12) — a run its caller holds for the
        // owner's try again keeps what it made, as one the next start finishes.
        if (internal.onStoppedByRestart?.(restartStop) === true && restartStop.kind === 'in_doubt') {
          keptForNextStart = true;
          heldForTryAgain = true;
        }
      } catch {
        // The resumer's own record of the stop; the run's stays as written below.
      }
      if (restartStop.kind === 'in_doubt') {
        // The record says why: a restart, not the owner's Stop, and which step
        // it caught under way.
        const laterStep = restartStop.step_id;
        result = {
          ...result,
          errors: [...result.errors, {
            error_id: `${run_id}:stopped_by_restart`,
            code: 'ACTION_DELIVERY_UNCERTAIN',
            severity: 'fatal',
            // D-201 Slice 10BC (10AY finding 2) — past an approved step Recued
            // cannot keep, it says the steps after it run again too.
            message: laterStep !== undefined
              // D-201 Slice 10BZ (10BX finding 5) — past one skipped at the answer.
              ? restartStop.approved_skipped === true
                ? RESTART_LATER_STEP_AFTER_SKIP_IN_DOUBT_MESSAGE
                // D-201 Slice 10BH — past a kept loop, whose items may have failed.
                : restartStop.approved_foreach === true
                  ? RESTART_LATER_STEP_AFTER_LOOP_IN_DOUBT_MESSAGE
                  : RESTART_LATER_STEP_IN_DOUBT_MESSAGE
              // D-201 Slice 10BI (10BF findings 4 and 5) — as what holds the
              // run, and a hand-off said as one.
              : restartStop.handoff_unproven === true
                ? restartHandoffUnprovenMessage(heldForTryAgain, restartStop.later_run_again === true)
                : restartStop.later_run_again === true
                  ? heldForTryAgain ? RESTART_APPROVED_NOT_KEPT_MESSAGE : RESTART_APPROVED_NOT_KEPT_UNHELD_MESSAGE
                  // D-201 Slice 10BP (the 10BM audit's note) — it came back.
                  : restartStop.returned_not_kept === true
                    ? restartApprovedReturnedNotKeptMessage(heldForTryAgain ? 'held' : 'unheld')
                    : RESTART_APPROVED_IN_DOUBT_MESSAGE,
            source: { recipe_id: recipe.recipe_id, step_id: laterStep ?? approvedStepId ?? null, ingredient_slug: null },
            details: {
              reason: 'stopped_by_restart',
              ...(laterStep !== undefined && approvedStepId !== undefined ? { approved_step_id: approvedStepId } : {}),
            },
            timestamp: new Date().toISOString(),
            retryable: false,
          }],
        };
      }
    }
    // D-201 Slice 10AB (10AA finding 2) — the owner's try again of a held run
    // failed at a later step: not stopped (a stop of any kind sets
    // `runTermination`, the server's own included), and not waiting on anyone.
    // Read as a stop is, so its caller holds it again from the step it failed
    // at, what went through standing in. Before, the held row was dropped and
    // the delivery's retry ran the recipe from its first step, its approved
    // step again.
    if (approvedStepId !== undefined
      && internal.onFailedAfterApproval !== undefined
      && !result.success && runTermination === undefined
      && result.awaiting_approval === undefined && result.awaiting_peer === undefined) {
      // D-201 Slice 10AK (10AI finding 12) — the approved step itself failed,
      // or its outcome is in doubt: nothing past it to hold from, so it is held
      // as it stood, its temp files and pre-approvals kept. It reported
      // nothing, and they went as at any run's end.
      const failure: ApprovedRunFailure = failureAfterApproval(
        classifyThisStop(),
        result.errors,
        approvedStepId,
        restartLedger?.serialize(),
        isApprovedLoop(recipe.steps, approvedStepId),
      ) ?? { unasked: true, value: undefined, later: [] };
      try {
        if (internal.onFailedAfterApproval(failure) === true) keptForNextStart = true;
      } catch {
        // The resumer's own record of the failure; the run's stays as written below.
      }
    }
    const resultDegraded: RunDegradation[] = [...(result.degraded ?? [])];
    const markResultDegraded = (reason: RunDegradation): RunDegradation[] => {
      const degraded = recordRunDegradation(resultDegraded, reason);
      result.degraded = degraded;
      return degraded;
    };

    // D-192 Slice 6b — a work-entity create in this run failed on an AMBIGUOUS
    // vendor container (the engine coded the halting step `CONTAINER_PICK_REQUIRED`
    // and preserved the choice set onto `details.container_pick`). Surface a
    // terminal `container_pick_required` (like `awaiting_approval` — `success`
    // stays `false`, the create didn't happen, but this is NOT a silent failure),
    // and — for an owner/interactive run without vault/context — raise the D-158
    // pick ask so the user chooses; the answer persists the pick + re-runs the
    // create off the stored selection. A contracted (external MCP) run gets the
    // choice set WITHOUT the owner ask: its answer would dispatch under OWNER
    // authority, so — the same confused-deputy guard the connection pick applies
    // — the agent instead asks its principal and re-runs. Mutually exclusive with
    // `awaiting_approval` (a paused run halts before the create, empty errors).
    // Scans `result.errors` (top-level halting errors — execute.ts pushes a
    // sequential step's error + breaks). A create INSIDE a `foreach` is NOT
    // surfaced (runForeach embeds per-iteration errors in its result array and
    // reports the parent step error as null) — an accepted limitation: the
    // realistic chat path is a single create, and a container pick is a one-time
    // per-Source setup (once stored, later creates auto-resolve). See handover.
    let containerPickRequired:
      | (ContainerPickDetail & { ask_id?: string; can_create_new_container?: boolean })
      | undefined;
    {
      const cpErr = result.errors.find((e) =>
        isContainerPickDetail((e as RecipeError).details?.container_pick),
      );
      if (cpErr !== undefined) {
        const detail = (cpErr as RecipeError).details.container_pick as ContainerPickDetail;
        const src = request.execution_source;
        const ownerRun = src !== undefined && src.actor === 'user_self';
        let cpAskId: string | undefined;
        if (
          deps.containerPickNotifier !== undefined
          && ownerRun
          && request.vault === undefined
          && request.context === undefined
        ) {
          try {
            // `pick_id = run_id` (this failed run's id) → the re-run's
            // deterministic id `container-pick-<run_id>`; a re-dispatch of the
            // same failed run converges on one re-run, distinct create attempts
            // (distinct run ids) get distinct picks.
            const askInput: ContainerPickAskInput = {
              pick_id: run_id,
              ...(request.recipe === undefined
                ? { recipe_id: recipe.recipe_id }
                : { recipe }),
              recipe_label: recipe.recipe_id,
              config: request.config ?? {},
              source_id: detail.source_id,
              dependency_ref: detail.dependency_ref,
              kind: detail.kind,
              options: detail.options,
            };
            cpAskId = (await raiseContainerPickAsk(deps.containerPickNotifier, askInput)).ask_id;
          } catch (e) {
            // Best-effort raise — the response still carries the choice set, so a
            // caller can render its own picker / re-issue with the container.
            console.warn(
              `[container-pick] failed to raise pick ask for '${detail.dependency_ref}': `
                + (e instanceof Error ? e.message : String(e)),
            );
          }
        }
        // S4 — the actor-aware "may this contract create a NEW container in one step?"
        // branch (the op-admission gate + acting source live on this handler). Shared
        // predicate (used by its own tests, so the branch is never a drifting replica):
        // requires BOTH the container create op AND the TARGET write op granted — the
        // fast-track admits the whole plan, so an accurate "you may create a new one"
        // must check both, or it over-promises a create that then falls to not_granted
        // (e.g. a granted container create but a REVOKED task write). No op id / no gate
        // / no source ⇒ false (pick-only, fail-closed).
        const canCreateNewContainer = canCreateNewContainerForActor(
          deps.opAdmissionGate,
          src,
          detail,
        );
        containerPickRequired = {
          ...detail,
          ...(cpAskId !== undefined ? { ask_id: cpAskId } : {}),
          can_create_new_container: canCreateNewContainer,
        };
      }
    }

    // D-192 Slice 6c — a work-entity create in this run DECIDED to create a named
    // vendor container that doesn't exist yet (the engine coded the halting step
    // `CREATE_PLAN_REQUIRED` and preserved the plan onto `details.create_plan`).
    // Surface a terminal `create_plan_required` (like `container_pick_required` —
    // `success` stays `false`, the write didn't happen, but this is NOT a silent
    // failure), and — for an owner/interactive run without vault/context — raise ONE
    // create-plan confirm; the approved answer creates the container(s) + re-runs
    // the write off the stored selection (on deny nothing is created). A contracted
    // (external MCP) run gets the plan WITHOUT the owner ask (its answer would
    // dispatch under OWNER authority — the confused-deputy guard the container pick
    // applies). Same `result.errors` scan + single-create scope as the container
    // pick.
    let createPlanRequired: (CreatePlanDetail & { ask_id?: string }) | undefined;
    {
      const cpErr = result.errors.find((e) =>
        isCreatePlanDetail((e as RecipeError).details?.create_plan),
      );
      if (cpErr !== undefined) {
        const detail = (cpErr as RecipeError).details.create_plan as CreatePlanDetail;
        const src = request.execution_source;
        const ownerRun = src !== undefined && src.actor === 'user_self';
        let cpAskId: string | undefined;
        if (
          deps.createPlanNotifier !== undefined
          && ownerRun
          && request.vault === undefined
          && request.context === undefined
        ) {
          try {
            // `plan_id = run_id` (this failed run's id) → the re-run's deterministic
            // id `create-plan-<run_id>`; a re-dispatch of the same failed run
            // converges on one re-run, distinct create attempts get distinct plans.
            // D-192 6c.2c — the step that raised the plan is the write the confirm
            // approves; carry its id so the approved re-run admits ONLY that step's
            // vendor create (never another `ask`-create in the replayed recipe).
            const raisingStepId = (cpErr as RecipeError).source?.step_id;
            const askInput: CreatePlanAskInput = {
              plan_id: run_id,
              ...(request.recipe === undefined
                ? { recipe_id: recipe.recipe_id }
                : { recipe }),
              config: request.config ?? {},
              source_id: detail.source_id,
              kind: detail.kind,
              plans: detail.plans,
              target_summary: detail.target_summary,
              ...(typeof raisingStepId === 'string' && raisingStepId.length > 0
                ? { raising_step_id: raisingStepId }
                : {}),
            };
            cpAskId = (await raiseCreatePlanAsk(deps.createPlanNotifier, askInput)).ask_id;
          } catch (e) {
            // Best-effort raise — the response still carries the plan, so a caller
            // can render its own confirm / re-issue.
            console.warn(
              `[create-plan] failed to raise create-plan ask for source '${detail.source_id}': `
                + (e instanceof Error ? e.message : String(e)),
            );
          }
        }
        createPlanRequired = {
          ...detail,
          ...(cpAskId !== undefined ? { ask_id: cpAskId } : {}),
        };
      }
    }

    // D-157 P1 slice 3 — persist the preflight checkpoint when the
    // engine paused on a policy `ask`. The engine returns
    // `result.awaiting_approval = { gated_step_id, step_state }` with
    // `success: false` + empty `errors`; we mint `checkpoint_id` here
    // (the host owns id-minting + holds `run_id`) and write a
    // `Checkpoint` row.
    //
    // D-157 P1 slice 4 — once the checkpoint is durable, raise the
    // `notification.ask` (kind `gateway.preflight`) so the user can
    // approve / deny. `raisePreflightAsk` returns `{ ask_id }` which
    // we pair with `checkpoint_id` on the audit anchor (N.4); a boot
    // sweep can then confirm a paused run's ask is still pending in
    // D-158. The audit row's `commit_status` widens to
    // `'awaiting_approval'` for a paused run only when the
    // checkpoint write succeeded — codex BLOCKER fold: an
    // `awaiting_approval` anchor without a `checkpoint_id` would
    // violate A.2's "checkpoint persistence precedes the awaiting
    // anchor" invariant (a boot sweep pairing an awaiting anchor with
    // its checkpoint via `CheckpointStore.get` would find nothing →
    // unresumable ghost). When the checkpoint store is absent OR the
    // write fails, the run is downgraded to a terminal
    // `'failed'` audit row carrying a `CHECKPOINT_WRITE_FAILED` error
    // — the user must re-run from scratch.
    //
    // The `ask` raise is best-effort only *after* both the checkpoint and its
    // awaiting audit anchor are durable: a failure leaves the row with
    // `checkpoint_id` but no
    // `ask_id`; the boot sweep re-raises the ask off the orphaned
    // checkpoint (D-157 § A.3 — the anchor's checkpoint_id is the
    // sweep's anchor for that re-raise). The notifier itself is
    // optional — absent ⇒ the pause is durable but unsurfaced,
    // matching the in-doubt P0 posture (server-side wiring lives in
    // the deferred D-157 server-wiring slice).
    let checkpointId: string | undefined;
    let askId: string | undefined;
    let heldActionReceiptRef: string | undefined;
    let heldApprovalRef: string | undefined;
    let heldActionSettlementMode: GatedActionSettlementMode | undefined;
    let pauseFailureError: RecipeError | undefined;
    // A known peer-delivery refusal may replace the awaiting anchor inside the
    // journal worker. If that terminalization cannot be verified, propagate so
    // the answered approval remains retryable and the journal is not hidden.
    let peerDeliveryTerminalizationError: unknown;
    // Delivery is forbidden until the peer hold's own anchor is durable. If
    // that first append fails, retire the unsent peer checkpoint and propagate
    // so the original answered approval/checkpoint remains the retry source.
    let peerHoldPersistenceError: unknown;
    let raisePreflightAskAfterAnchor: (() => Promise<void>) | undefined;
    /** D-234 § 234.4 — deferred delivery, for the SAME reason its sibling above
     *  is deferred: the durable anchor is the boundary, and nothing may leave
     *  this server before it exists. */
    let deliverPeerAskAfterAnchor: (() => Promise<PeerAskDeliveryOutcome>) | undefined;
    /** Exact pre-anchor delivery journal row. It is staged (not answerable) at
     * this point and activated only by `recoverPeerAskDelivery` after the
     * awaiting-peer anchor is durably readable. */
    let stagedPeerAsk: PeerAskOutboxRow | undefined;
    /** D-410 ruling 16, part 5c-2 — the colleague's ask a person hold recorded before its anchor, emailed after it. */
    let heldPersonAskId: string | undefined;
    // D-410 ruling 22, slice 1d — and whose yes it is, for the run's caller.
    let heldPersonWait: { readonly name: string; readonly until?: number } | undefined;
    // Owner termination wins over an engine pause observed in the same turn.
    // A killed run is terminal: it must not leave a resumable checkpoint or
    // surface both `run_terminated` and `awaiting_approval` to callers.
    if (result.awaiting_approval && runTermination === undefined) {
      let awaitingApproval = result.awaiting_approval;
      const gated_step_id = awaitingApproval.gated_step_id;
      const heldManifest = awaitingApproval.ingredient_slug === undefined
        ? null
        : deps.executorConfig.manifests.get(awaitingApproval.ingredient_slug);
      heldActionSettlementMode = heldManifest !== null
        && heldManifest !== undefined
        && awaitingApproval.operation_id !== undefined
        && catalogOperationUsesDetachedCli(heldManifest, awaitingApproval.operation_id)
        ? 'durable_handoff'
        : 'returned_result';
      // ── D-157 Part C — concurrent TOCTOU backstop ────────────────────
      // The entry check collapses a SEQUENTIAL resend; this collapses a
      // CONCURRENT one — two parallel identical sends both passed the entry
      // check before either's hold was durable (reachable only via parallel
      // identical MCP requests; chat's `recipe.run` is `concurrency_safe:false`
      // → sequential, so the entry check already covers it). Three steps, in a
      // loop so a follower whose leader FAILED re-attempts:
      //   (a) a concurrent leader is creating this hold → AWAIT its outcome:
      //       `status: 'durable'` ⇒ collapse, `status: 'failed'` ⇒ the hold was
      //       not created ⇒ re-loop. Awaiting (not collapsing on bare presence) is what
      //       prevents a false "queued" when the leader fails to persist.
      //   (b) no in-flight leader → a durable twin may have appeared during
      //       this run's engine pass (a leader that finished + released) ⇒
      //       collapse.
      //   (c) atomically claim leadership (sync, no `await` since (b)); a
      //       concurrent claim during (b) loses ⇒ re-loop. The leader settles
      //       its claim in the outer `finally`.
      if (heldActionIdentity !== undefined && heldActionKey !== undefined) {
        let collapse = false;
        let collapsedRunId: string | undefined;
        // Bounded by the in-flight set: each iteration either collapses,
        // becomes the leader, or awaits a distinct leader's settle.
        // eslint-disable-next-line no-constant-condition
        while (true) {
          const leader = awaitInflightHold(heldActionKey); // (a)
          if (leader !== null) {
            const outcome = await leader;
            if (outcome.status === 'durable') {
              collapsedRunId = outcome.run_id;
              collapse = true;
              break;
            }
            continue; // leader failed — re-attempt
          }
          let twin = null;
          try {
            twin = await findLiveHeldTwin( // (b)
              { auditLog: deps.auditLog!, checkpointStore: deps.checkpointStore! },
              heldActionIdentity,
            );
          } catch {
            // Best-effort: a lookup failure proceeds to the atomic claim.
          }
          if (twin !== null) {
            collapsedRunId = twin.run_id;
            collapse = true;
            break;
          }
          const claim = claimInflightHold(heldActionKey); // (c)
          if (claim === null) continue; // lost the claim race — re-attempt
          heldClaim = claim; // we lead this hold-creation; settle in `finally`
          break;
        }
        if (collapse) {
          const collapsedReceipt = collapsedRunId === undefined
            ? null
            : await deps.gatedActionStore?.getBySubject(
                collapsedRunId,
                gated_step_id,
              ) ?? null;
          const response = stampExecuteResponseAuditRun({
            ...buildHeldResponseForRecipe(recipe.recipe_id, result.recipe_hash),
            ...(collapsedReceipt !== null
              ? { action_ref: collapsedReceipt.action_ref }
              : {}),
          }, collapsedRunId);
          if (runningTwinLeader) {
            deps.inFlightRegistry!.settleRunningTwin(run_id, {
              status: 'completed',
              response,
            });
            runningTwinSettled = true;
          }
          return response;
        }
      }
      if (internal.import_part !== undefined) {
        pauseFailureError = buildPauseFailureError(recipe.recipe_id, gated_step_id, 'IMPORT_READ_ASKS', ERROR_MESSAGES.IMPORT_READ_ASKS);
      } else if (!deps.auditLog) {
        // The checkpoint alone is not a resumable run: approval-time
        // idempotency and targeting are anchored in the awaiting audit row.
        // Do not create or surface a hold when that anchor has nowhere to land.
        pauseFailureError = buildPauseFailureError(
          recipe.recipe_id,
          gated_step_id,
          'CHECKPOINT_WRITE_FAILED',
          'preflight gate fired but no audit log is wired — the approval anchor cannot be persisted; re-run after configuring durable storage',
        );
      } else if (!deps.checkpointStore) {
        // No store ⇒ no durable resume substrate; downgrade to a
        // terminal failure. The user re-runs from scratch.
        pauseFailureError = buildPauseFailureError(
          recipe.recipe_id,
          gated_step_id,
          'CHECKPOINT_STORE_UNAVAILABLE',
          'preflight gate fired but no checkpoint store is wired — run cannot be paused durably; re-run after configuring durable storage',
        );
      } else {
        try {
          // A held `foreach` step: ONE approval covers every remaining item that
          // targets the same operation and account, so the ask must say how many
          // and list them — it used to show only the item it paused on.
          // D-402 slice C — not in a trial of a draft, where each item asks for itself.
          const read = messages(awaitingApproval.ingredient_slug, gated_step_id);
          const progress = awaitingApproval.foreach_progress;
          const mailing = read && progress ? mailingGaps(read) : undefined;
          const resolvedMessage = mailing && loopMessages.get(gated_step_id);
          // The preview has a size limit. The gate also saw the whole input, for the self-check only.
          const preview = awaitingApproval.args_preview ?? (resolvedMessage && projectResolvedArgs(resolvedMessage));
          const browserSlug = awaitingApproval.tool_slug && isBrowserActionSlug(awaitingApproval.tool_slug)
            ? stripCorePrefix(awaitingApproval.tool_slug) : undefined;
          const coverInput = internal.trial !== true && awaitingApproval.resource_review === undefined && progress !== undefined
            ? {
                recipe,
                gated_step_id,
                ...(awaitingApproval.execution_phase !== undefined
                  ? { execution_phase: awaitingApproval.execution_phase }
                  : {}),
                progress,
                ...(mailing ? { inspect: mailing.inspect } : {}),
                held: {
                  ...(preview !== undefined ? { args_preview: preview } : {}),
                  ...(awaitingApproval.args_brief !== undefined ? { args_brief: awaitingApproval.args_brief } : {}),
                  ...(awaitingApproval.connection_name !== undefined
                    ? { connection_name: awaitingApproval.connection_name }
                    : {}),
                  ...(awaitingApproval.operation_id !== undefined
                    ? { operation_id: awaitingApproval.operation_id }
                    : {}),
                  ...(awaitingApproval.egress_bound !== undefined
                    ? { egress_bound: awaitingApproval.egress_bound }
                    : {}),
                },
                stores,
                manifest: (slug: string) => deps.executorConfig.manifests.get(slug) ?? undefined,
              }
            : undefined;
          const foreachCover = !coverInput ? undefined : browserSlug === undefined ? foreachApprovalCover(coverInput)
            : await browserForeachApprovalCover(coverInput, {
                sequence: browserSlug === 'dom-act',
                timeoutMs: deps.heldBrowserDescribeTimeoutMs ?? HELD_BROWSER_DESCRIBE_TIMEOUT_MS,
                read: (args, send) => heldBrowserTargetRead(browserSlug, args, gated_step_id, send),
              });
          // The mailbox a held send goes from reads as its address on the
          // approval, not as the name the call passes it by.
          const heldStep = awaitingApproval.step_state[gated_step_id];
          const heldCall = heldStep !== null && typeof heldStep === 'object'
            ? heldStep as { input?: unknown; args?: unknown }
            : {};
          // D-429 §3.2 — even a complete first message must ask every time if a later one
          // has a gap. Only a complete inspection can authorize the remaining messages.
          const singleMessage = !!(read && progress && !foreachCover && progress.source_length > progress.next_index + 1);
          // An approval for one item of a loop says what it does, as one outside a loop: the only item, the last one left, one
          // that asks for itself. ⛔ In the steps proper only: before them no cover is counted, and a yes may run more than this one.
          const foreachCall = foreachCover === undefined && awaitingApproval.execution_phase === undefined
            ? awaitingApproval.foreach_call : undefined;
          const heldInput = foreachCall ?? heldCall.input;
          const messageArgs = (heldInput ?? heldCall.args ?? awaitingApproval.args_preview ?? {}) as Record<string, unknown>;
          const mailingWarning = foreachCover ? mailing?.warning() : undefined;
          const messageGaps = read && !foreachCover ? read(messageArgs) : [];
          const unfinished = mailingWarning !== undefined || messageGaps.length > 0;
          if (unfinished && !reviewedEachTime(awaitingApproval.authorization_provenance?.lift_reason)) {
            awaitingApproval = { ...awaitingApproval, reason: messageGapReason, authorization_provenance: {
              pre_lift_approval: awaitingApproval.authorization_provenance?.pre_lift_approval ?? 'never', lift_reason: MESSAGE_GAP_LIFT_REASON,
            } };
          }
          const heldCalls = [
            heldInput,
            heldCall.args,
            awaitingApproval.args_preview,
            ...(foreachCover?.items ?? []).map((item) => item.args_preview ?? briefShortArgs(item.args_brief ?? [])),
          ];
          // D-336 (spec §40–§41) — and the people it carries, by the contacts they are; §50,
          // and the CRM records it changes, by the names Recued keeps of them.
          const valueLabels = heldCallValueLabels(deps, heldCalls, {
            slug: awaitingApproval.ingredient_slug, input: heldInput,
            operation_id: awaitingApproval.operation_id, connection_name: awaitingApproval.connection_name,
          }, request.execution_source);
          // D-335 slice B — a held browser write or click names its element the
          // way the page shows it, read live from the Bridge. Bounded: the ask
          // waits for it (`HELD_BROWSER_DESCRIBE_TIMEOUT_MS`), and says so when
          // the Bridge does not answer.
          const browserTarget = foreachCover === undefined
            ? await heldBrowserTargetRead(awaitingApproval.tool_slug, heldInput, gated_step_id)
              ?? (browserSlug === 'dom-write' ? { site: '', unread: 'the field could not be read' } : undefined)
            : undefined;
          // D-335 slice F — what this hold's site answers would mint: who asked, the recipe
          // and the site as just read (the page's origin, or the address an open names).
          // Asked only where a pass could stand in for it: a single call (no loop)
          // whose ask the owner's policy leaves waivable, below destructive, as the gateway
          // checks before it admits one.
          const siteOffer = deps.browserPasses !== undefined
            && progress === undefined
            && awaitingApproval.tool_slug !== undefined
            && isBrowserActionSlug(awaitingApproval.tool_slug)
            && awaitingApproval.risk_tier !== 'destructive'
            && (
              awaitingApproval.authorization_provenance?.pre_lift_approval === 'never'
              || awaitingApproval.authorization_provenance?.pre_lift_approval === 'ask'
            )
            ? browserPassOfferFor({
                source: executionSource,
                recipe_id: recipe.recipe_id,
                site: browserPassSiteFor(
                  awaitingApproval.tool_slug,
                  heldCall.input,
                  browserTarget !== undefined && 'origin' in browserTarget ? browserTarget : undefined,
                ),
                channel_session_id: runIdentity?.channel_session_id,
                ...browserOfCall(heldCall.input),
                ...(browserJob !== undefined ? { job: browserJob } : {}),
              })
            : undefined;
          // D-423 P3b — where a number it types came from. For a sign-in code that has just come, the one standing answer is
          // for its sender's codes here; none when Recued cannot confirm the sender, or the code was read off a page.
          const typedOrigin = browserTarget === undefined || awaitingApproval.tool_slug === undefined ? undefined
            : await typedOriginOf(awaitingApproval.tool_slug, heldInput, browserTarget).catch((err: unknown) => {
              console.warn(`[execute-handler] where the text of run ${run_id} came from could not be looked up: `
                + (err instanceof Error ? err.message : String(err)));
              return undefined;
            });
          const passStands = (key: BrowserPassKey): boolean =>
            standingBrowserPass(deps.browserPasses, key, runIdentity?.channel_session_id) !== undefined
            || (browserJob !== undefined && standingBrowserPass(deps.browserPasses, key, browserJob.channel_session_id) !== undefined);
          const codeKey = siteOffer !== undefined && typedOrigin?.code_from !== undefined
            ? browserCodePassKey(siteOffer.key, typedOrigin.code_from) : undefined;
          const codeAsks = typedOrigin?.sign_in_code === true && !(codeKey !== undefined && passStands(codeKey));
          const uploading = browserSlug === 'dom-act' && browserBatchUploads(heldInput);
          const browserPassOffer = uploading
            ? !codeAsks && !reviewedEachTime(awaitingApproval.authorization_provenance?.lift_reason)
              && awaitingApproval.resource_review === undefined ? planUpload(heldInput, siteOffer)?.offer : undefined
            : !codeAsks || siteOffer === undefined ? siteOffer
              : codeKey !== undefined ? { ...siteOffer, key: codeKey } : undefined;
          const typedSaid = typedOrigin === undefined ? undefined
            : typedFromOf(typedOrigin, { asks: codeAsks, allowed: !codeAsks ? undefined : siteOffer !== undefined && passStands(siteOffer.key) ? 'site' : callerYes() });
          // D-423 P3c — and the sign-in code one of its steps names and does not hold: when its email has come, the question
          // shows it, and the yes types it there, with no question of its own. An item of a loop asks for its code itself.
          const codeSite = browserTarget !== undefined && 'origin' in browserTarget ? browserTarget.origin : undefined;
          const codeStep = codeSite === undefined || deps.emailedCodes === undefined ? undefined : codeStepOf(awaitingApproval.tool_slug, heldCall.input);
          const codeOffer = codeStep === undefined ? undefined
            : (await deps.emailedCodes!.find(codeSite!, { ms: CODE_ON_ITS_WAY_MS }).catch((): FoundCode => ({}))).offer;
          if (codeStep !== undefined) deps.emailedCodes!.cover(run_id, codeSite!, codeOffer);
          const offeredSaid = codeOffer === undefined ? undefined : offeredFrom(codeOffer, codeStep);
          const typedFrom = offeredSaid === undefined ? typedSaid
            : { ...typedSaid, ...offeredSaid, sources: [...offeredSaid.sources, ...typedSaid?.sources ?? []].slice(0, TYPED_FROM_MAX) };
          // D-341 slice B2 — what this hold's "Always allow for this webhook / schedule / trigger /
          // form" would grant: the run's trigger, this recipe version and the op its step calls.
          // Offered only where a pre-approval could admit the write, as the gates check.
          // B6 — a prompt-started run's browser action is left to B5's offer below.
          // D-428 §5.3 — nor in a run whose email's sender nothing confirms: a yes that stands would not count there, so
          // none is offered, and the ask says why (`starting_email`).
          const senderInDoubt = unconfirmedSender() !== undefined;
          // D-430. A trigger can never spend a pre-approval on a file transfer.
          const triggerPreapprovalOffer = deps.triggerPreapprovals !== undefined && !senderInDoubt && !uploading
            && !(promptRun !== undefined && awaitingApproval.tool_slug !== undefined
              && isBrowserActionSlug(awaitingApproval.tool_slug))
            ? triggerPreapprovalOfferFor({
                run: preapprovedRun, recipe: authoredRecipe, recipe_sha256: authoredRecipeSha256,
                held: {
                  gated_step_id,
                  ...(awaitingApproval.ingredient_slug ?? awaitingApproval.tool_slug) !== undefined
                    ? { slug: (awaitingApproval.ingredient_slug ?? awaitingApproval.tool_slug)! } : {},
                  ...(awaitingApproval.operation_id !== undefined ? { operation_id: awaitingApproval.operation_id } : {}),
                  ...(awaitingApproval.risk_tier !== undefined ? { risk_tier: awaitingApproval.risk_tier } : {}),
                  ...(awaitingApproval.authorization_provenance !== undefined
                    ? { provenance: awaitingApproval.authorization_provenance } : {}),
                  single: foreachCover === undefined,
                },
                deps: {
                  manifestOf: (slug) => deps.executorConfig.manifests.get(slug),
                  ...(runPackOps !== undefined ? { packs: runPackOps } : {}),
                  neutralWriteOf,
                },
              })
            : undefined;
          // D-341 slice B5 (ruling 11) — a scheduled prompt's held browser action offers its prompt's
          // own pre-approval of them, where an answer could grant one: one call (no foreach cover)
          // whose ask the owner's policy leaves waivable, below destructive, with no review lift, and
          // never one putting the owner's files into a page (separate upload permission, D-430).
          const heldOffer = triggerPreapprovalOffer ?? (
            deps.triggerPreapprovals !== undefined && deps.triggerPreapprovalGranter !== undefined
            && foreachCover === undefined
            && awaitingApproval.tool_slug !== undefined
            && isBrowserActionSlug(awaitingApproval.tool_slug)
            && awaitingApproval.risk_tier !== 'destructive'
            && awaitingApproval.authorization_provenance?.lift_reason === undefined
            && (
              awaitingApproval.authorization_provenance?.pre_lift_approval === 'never'
              || awaitingApproval.authorization_provenance?.pre_lift_approval === 'ask'
            )
            && !uploading
              ? scheduledPromptBrowserOffer(executionSource) : undefined);
          // D-177 N.15 (§N.15.6 1b) — what this hold's "Allow in this chat" would grant: the op as its
          // gate names it, on its connection, for the rest of this conversation; a stored recipe that
          // made the call at its version, an inline one (the AI's own call) none. Not where a site
          // pass or a pre-approval answers instead.
          const kindGrantOffer = deps.sessionGrantResolver !== undefined
            && !uploading
            && browserPassOffer === undefined
            && !codeAsks
            && heldOffer === undefined
            ? gatewayKindGrantOffer({
                source: executionSource,
                channel_session_id: runIdentity?.channel_session_id,
                ingredient_slug: awaitingApproval.ingredient_slug,
                ...(awaitingApproval.operation_id !== undefined ? { operation_id: awaitingApproval.operation_id } : {}),
                ...(awaitingApproval.connection_name !== undefined ? { connection_name: awaitingApproval.connection_name } : {}),
                risk_tier: awaitingApproval.risk_tier,
                provenance: awaitingApproval.authorization_provenance,
                single: foreachCover === undefined,
                resource_review: awaitingApproval.resource_review !== undefined,
                ...(request.recipe === undefined
                  ? { recipe: { recipe_id: recipe.recipe_id, recipe_hash: (runRecipeHashMemo ??= hashRecipe(recipe)) } }
                  : {}),
                name: awaitingApproval.ingredient_slug === undefined ? undefined : heldCallOpLabel({
                  slug: awaitingApproval.ingredient_slug,
                  ...(awaitingApproval.operation_id !== undefined ? { operation_id: awaitingApproval.operation_id } : {}),
                }, (slug) => deps.executorConfig.manifests.get(slug)),
              })
            : undefined;
          const browserLabels = heldBrowserValueLabels(browserTarget, heldInput);
          const heldValueLabels = browserLabels === undefined ? valueLabels
            : valueLabels === undefined ? browserLabels : { ...valueLabels, ...browserLabels };
          // D-410 ruling 23, step 23d — the held run of the same automation for an earlier version of the record, which
          // this run's start replaced: its ask says so.
          const replacesEarlier = deps.workflowStates !== undefined ? await deps.workflowStates.replacedBy(run_id) : undefined;
          const preflightContext = {
            ...(foreachCover !== undefined ? { foreach_cover: foreachCover } : {}),
            ...(messageGaps.length ? { message_gaps: [messageGaps] } : {}),
            ...(foreachCall !== undefined ? { foreach_call: foreachCall } : {}),
            ...(replacesEarlier !== undefined ? { replaces: replacesEarlier } : {}),
            ...(awaitingApproval.tool_slug !== undefined
              ? { tool_slug: awaitingApproval.tool_slug }
              : {}),
            ...(awaitingApproval.connection_name !== undefined
              ? { connection_name: awaitingApproval.connection_name }
              : {}),
            ...(awaitingApproval.risk_tier !== undefined
              ? { risk_tier: awaitingApproval.risk_tier }
              : {}),
            ...(awaitingApproval.reason !== undefined
              ? { reason: awaitingApproval.reason }
              : {}),
            // D-161 Part B (display) — name the STARTER when this run came in
            // through a door, so the ask stops reading identically whether the
            // owner typed it or a stranger posted a public form.
            //
            // ⛔ CLASSIFIED WITH THE SHARED PREDICATE, never a local
            // `actor === 'anonymous' || actor === 'contracted_user'` arm. The
            // channel forces the owner's OWN stdio MCP client to
            // `contracted_user`, and only `isDoorDispatchSource` consults the
            // token that tells the two apart — a hand-rolled twin would tell
            // the owner their own desktop session was "an outside AI".
            // ⚠ It does not classify an `llm_gateway` door (its own note says
            // so); that stays one arm to fix rather than two to disagree.
            ...(executionSource !== undefined
              && isDoorDispatchSource(executionSource)
              ? { origin_actor: executionSource.actor }
              : {}),
            // The approval is titled by the recipe's own title, as the owner
            // knows it, never by its operation's internal name. The kernel
            // run-ingredient recipe (an MCP ingredient tool, the chat's own
            // actions) is no recipe the owner knows, and "Approve: Run
            // Ingredient" told them nothing: its hold is titled by the action
            // it holds ("Approve: Send an email"), and by its operation when
            // it has no name.
            ...((): { recipe_title?: string } => {
              if (recipe.recipe_id === RUN_INGREDIENT_RECIPE.recipe_id) {
                const slug = awaitingApproval.ingredient_slug ?? awaitingApproval.tool_slug;
                const action = slug === undefined
                  ? undefined
                  : namedAction(deps.executorConfig.manifests, slug, awaitingApproval.operation_id);
                return action !== undefined ? { recipe_title: action } : {};
              }
              return typeof recipe.metadata?.name === 'string' && recipe.metadata.name.trim() !== ''
                ? { recipe_title: recipe.metadata.name.trim() }
                : {};
            })(),
            // A pack's own records stay on this server (Invoice Book's payment): its ask says so.
            ...(awaitingApproval.ingredient_slug !== undefined && packWriteStaysInRecued(
              deps.executorConfig.manifests.get(awaitingApproval.ingredient_slug), awaitingApproval.operation_id)
              ? { stays_in_recued: true as const } : {}),
            ...(heldValueLabels !== undefined ? { value_labels: heldValueLabels } : {}),
            ...(browserTarget !== undefined ? { browser_target: browserTarget } : {}),
            ...(typedFrom !== undefined ? { typed_from: typedFrom } : {}),
            ...(browserPassOffer !== undefined ? { browser_pass: browserPassOffer } : {}),
            ...(heldOffer !== undefined ? { trigger_preapproval: heldOffer } : {}),
            ...(kindGrantOffer !== undefined ? { kind_grant: kindGrantOffer } : {}),
            // D-409 slice 2 — the held call's arguments an AI step's output reaches: its ask says its AI decides
            // what it writes, and its card shows each of them, whatever the operation marks reviewable. Not the
            // kernel run-ingredient recipe, whose arguments are its caller's (a door's ask names who started it).
            ...((): { ai_written_args?: readonly string[] } => {
              const gated = awaitingApproval.gated_step_id;
              if (typeof gated !== 'string' || recipe.recipe_id === RUN_INGREDIENT_RECIPE.recipe_id) return {};
              try {
                const written = recipeAiWrittenArgs(recipe, {
                  manifestOf: (slug) => deps.executorConfig.manifests.get(slug),
                  ...(runPackOps !== undefined ? { packs: runPackOps } : {}),
                }, gated);
                const held = heldInput ?? heldCall.args;
                const keys = written.all && held !== null && typeof held === 'object' && !Array.isArray(held)
                  ? Object.keys(held)
                  : written.keys;
                return keys.length > 0 ? { ai_written_args: keys } : {};
              } catch {
                return {};
              }
            })(),
            // D-348 A10, D-416 — in a run an event started, a write only the owner sees that asks because the words
            // of what started it pick its record: its ask says so, naming what started it, and its card shows the
            // values they picked.
            ...((): {
              email_picked_args?: readonly string[];
              event_picked_by?: ReturnType<typeof eventPickedByOf>;
            } => {
              const gated = awaitingApproval.gated_step_id;
              if (typeof gated !== 'string' || runEvent === undefined) return {};
              try {
                const picked = recipeEventPickedArgs(recipe, {
                  manifestOf: (slug) => deps.executorConfig.manifests.get(slug),
                  ...(runPackOps !== undefined ? { packs: runPackOps } : {}),
                }, gated, runEvent);
                const held = heldInput ?? heldCall.args;
                const keys = picked.all && held !== null && typeof held === 'object' && !Array.isArray(held)
                  ? Object.keys(held)
                  : picked.keys;
                return keys.length > 0 ? { email_picked_args: keys, event_picked_by: eventPickedByOf(runEvent) } : {};
              } catch {
                return {};
              }
            })(),
            ...(awaitingApproval.egress_bound !== undefined
              ? { egress_bound: awaitingApproval.egress_bound }
              : {}),
            gated_action_settlement_mode: heldActionSettlementMode,
            ...(awaitingApproval.owner_override_offer !== undefined
              ? { owner_override_offer: awaitingApproval.owner_override_offer }
              : {}),
            ...(awaitingApproval.approval_clamped_from !== undefined
              ? { approval_clamped_from: awaitingApproval.approval_clamped_from }
              : {}),
            ...(awaitingApproval.authorization_provenance !== undefined
              ? {
                  authorization_provenance:
                    awaitingApproval.authorization_provenance,
                }
              : {}),
          };
          const heldCheckpoint: Checkpoint = {
            ...(awaitingApproval.resource_review ? { resource_review: awaitingApproval.resource_review } : {}),
            checkpoint_id: randomUUID(),
            run_id,
            ...(internal.entry_tool_name !== undefined ? { entry_tool_name: internal.entry_tool_name } : {}),
            ...(internal.trial === true ? { trial: true as const } : {}),
            recipe_id: recipe.recipe_id,
            recipe_source_hash: authoredRecipeHash,
            gated_step_id,
            // D-402 slice F3 — held before step 1, to ask the question: never a resume of this step.
            ...(runQuestion !== undefined && runQuestionStart !== undefined ? { run_question: runQuestion } : {}),
            ...(awaitingApproval.preapproval_nested_wait ? { preapproval_nested_wait: awaitingApproval.preapproval_nested_wait } : {}),
            // D-165 follow-on (op-identity binding) — capture the resolved
            // identity the user is approving so resume re-verifies the call
            // before honoring it. The catalog gate surfaces the full triple;
            // a simple-form gate only `ingredient_slug` (absent fields stay
            // off the object). Empty `{}` for a legacy bare pause → the
            // catalog gate re-asks on resume (fail closed).
            approved_target: {
              ...(awaitingApproval.ingredient_slug !== undefined
                ? { ingredient_slug: awaitingApproval.ingredient_slug }
                : {}),
              ...(awaitingApproval.operation_id !== undefined
                ? { operation_id: awaitingApproval.operation_id }
                : {}),
              ...(awaitingApproval.connection_name !== undefined
                ? { connection_name: awaitingApproval.connection_name }
                : {}),
            },
            ...(Object.keys(preflightContext).length > 0
              ? { preflight_context: preflightContext }
              : {}),
            step_state: awaitingApproval.step_state,
            ...(awaitingApproval.execution_phase === 'trigger' && internal.auto_run_qualification
              ? { auto_run_qualification: internal.auto_run_qualification } : {}),
            ...(awaitingApproval.execution_phase ? { execution_phase: awaitingApproval.execution_phase } : {}),
            ...(awaitingApproval.trigger_state ? { trigger_state: awaitingApproval.trigger_state } : {}),
            ...(awaitingApproval.prefetch_completed ? { prefetch_completed: awaitingApproval.prefetch_completed } : {}),
            ...(awaitingApproval.foreach_progress !== undefined
              ? { foreach_progress: singleMessage ? { ...awaitingApproval.foreach_progress, single_message: true as const }
                : awaitingApproval.foreach_progress }
              : {}),
            ...(gatedActionSegmentPredecessorRef !== undefined
              ? {
                  gated_action_predecessor_ref:
                    gatedActionSegmentPredecessorRef,
                }
              : {}),
            // D-201 Slice 10AB (10AA finding 13) — the owner's try again asks
            // for its approved step again: its earlier run was in doubt.
            ...(internal.asked_again_in_doubt === true
              && gated_step_id === internal.resume_from?.gated_step_id
              ? { asked_again_in_doubt: true as const }
              : {}),
            // D-202 Slice 1b — persist the quality-relevance marker so the
            // answer-path resumer can record the owner's reject-driven quality
            // signal (approve → `quality_good`, reject → `quality_bad`) for this
            // `(recipe, op)`. Set only on a `quality_not_delegated` ask; absent
            // on every non-quality pause ⇒ no signal (behaviour-preserving).
            ...(awaitingApproval.quality_relevant !== undefined
              ? { quality_relevant: awaitingApproval.quality_relevant }
              : {}),
            // § 7 follow-on — persist the run's serialized pii ledgers so a
            // fresh-process resume can hydrate its store and restore
            // aliases (absent for the ~all runs that never aliased).
            ...(awaitingApproval.list_reads ? { list_reads: awaitingApproval.list_reads } : {}),
            ...keptStartingEmail(),
            ...(awaitingApproval.pii_ledgers !== undefined
              ? { pii_ledgers: awaitingApproval.pii_ledgers }
              : {}),
            // R2 step 6 — an INLINE run's recipe is nowhere the resumer
            // could load it from (the R2 transient dispatch is never
            // persisted; a derived saga-compensation recipe likewise), so
            // the checkpoint carries the resolved recipe the engine ran.
            // The resumer hash-verifies it against this anchor's
            // `recipe_hash` before re-instantiating (fail closed on
            // tamper). Use the PRE-ENGINE deep copy (`preEngineRecipeSnapshot`),
            // not the live `recipe`: the engine mutated the live object in
            // place (`output.sidebar`→`render`) after the anchor hash was
            // stamped, so the live object would no longer match. Store-
            // resident runs stay snapshot-free.
            ...(preEngineRecipeSnapshot !== undefined
              ? { recipe_snapshot: preEngineRecipeSnapshot as unknown as Record<string, unknown> }
              : {}),
            // R2 step 6 — a paused saga COMPENSATION run keeps its
            // compensating link durable across the pause: the resumer
            // threads it back so the resumed dispatch's commit still
            // stamps `predecessor_commit_id`.
            ...(internal.predecessor_commit_id !== undefined
              ? { predecessor_commit_id: internal.predecessor_commit_id }
              : {}),
            created_at: Date.now(),
          };
          // D-336 (spec §52) — what a single held call changes, as its approval card will show
          // it, recorded with the hold so the ask every channel receives says it too. Display
          // only: a failure to read it holds the run all the same, saying the action alone.
          let heldDetails: ReturnType<NonNullable<ExecuteHandlerDeps['heldCallDetails']>> | undefined;
          try {
            // The question before a run holds no call: what it covers is on the question itself (D-402 ruling 19). A loop's
            // calls are listed from its cover, and its card reads their rows there.
            heldDetails = heldCheckpoint.run_question !== undefined ? undefined
              : deps.heldCallDetails?.(heldCheckpoint, deps.ownerTimeZone?.(), executionSource);
            // D-429 §3.2 — keep the loop's existing list and add its warnings above it.
            if (foreachCover !== undefined) heldDetails = heldDetails?.filter(isApprovalWarning);
          } catch (err) {
            console.warn(`[execute-handler] held call details unreadable for run ${run_id}: ${err instanceof Error ? err.message : String(err)}`);
          }
          if (mailingWarning) heldDetails = [mailingWarning, ...(heldDetails ?? [])];
          else if (unfinished && !heldDetails?.length) heldDetails = heldGapWarnings(heldCheckpoint, messageArgs);
          const detailed: Checkpoint = heldDetails !== undefined && heldDetails !== null && heldDetails.length > 0
            ? { ...heldCheckpoint, preflight_context: { ...heldCheckpoint.preflight_context, held_details: heldDetails } }
            : heldCheckpoint;
          // D-409 ruling 16 — once the learner has its three for exactly this call, its ask offers "Always allow (30
          // days / 100 uses)" beside Approve: a run the owner started, or the owner's automation, only.
          const chainRuleOffer = senderInDoubt ? undefined : chainRuleAskOfferFor(deps.chainRules,
            chainRecipe !== undefined ? { recipe_id: recipe.recipe_id, started: chainRecipe } : undefined,
            heldCheckpoint, (deps.now ?? Date.now)());
          const checkpoint: Checkpoint = chainRuleOffer !== undefined
            ? { ...detailed, preflight_context: { ...detailed.preflight_context, chain_rule_offer: chainRuleOffer } }
            : detailed;
          if (request.recipe === undefined && isOwnerRecipeSource(executionSource)
            && (checkpoint.execution_phase ?? 'sequential') === 'sequential' && checkpoint.foreach_progress === undefined) {
            try {
              const target = approvalRecoveryTarget(deps, checkpoint.approved_target);
              if (target) checkpoint.approval_recovery_fingerprint = target.fingerprint;
            } catch {
              // Recovery is optional. A failed profile read must leave the original hold usable.
            }
          }
          if (internal.preapproval_run !== undefined) await deps.preapprovalRuntime!.writeCheckpoint(internal.preapproval_run, checkpoint);
          else if (internal.preapproval_candidate !== undefined) await deps.preapprovalRuntime!.writeCandidateCheckpoint(internal.preapproval_candidate, checkpoint);
          else await deps.checkpointStore.write(checkpoint);
          checkpointId = checkpoint.checkpoint_id;
          // D-185 Slice 2 — the run is durably paused and WILL resume under this
          // same `run_id`; keep its temp scratch alive across the pause.
          resumablePause = true;
          if (deps.preflightNotifier && !awaitingApproval.preapproval_nested_wait) {
            const preflightNotifier = deps.preflightNotifier;
            // Do not create an actionable ask until the awaiting audit anchor
            // exists. Approval without that anchor is a destructive no-op: the
            // resumer skips it and consumes the checkpoint.
            raisePreflightAskAfterAnchor = async () => {
              try {
                if (deps.gatedActionStore !== undefined
                  && heldActionReceiptRef === undefined) {
                  // Receipt-backed deployments expose the durable operation
                  // identity before any owner decision surface. The checkpoint
                  // and anchor remain ask-less so boot recovery can create the
                  // receipt first and only then raise or batch the ask.
                  console.warn(
                    `[execute-handler] gated action receipt is unavailable for run ${run_id}; leaving the durable hold ask-less for boot recovery`,
                  );
                  return;
                }
                // D-402 slice F3 — the question before a run is its own ask: never gathered into the
                // round's held calls, batched, or put as one held call's approval.
                if (checkpoint.run_question !== undefined) {
                  // Ruling 13 — a chat round that runs this recipe more than once asks once, at its end,
                  // for every run of it it held (`chat-gather.ts`), the hold recording that ask as below.
                  if (internal.defer_ask !== undefined && internal.defer_ask({
                    run_id,
                    op_key: runQuestionGatherKey(checkpoint),
                    notifier: preflightNotifier,
                    checkpoint,
                    context: { recipe_id: recipe.recipe_id, gated_step_id },
                    item: { summary: checkpoint.run_question.question.recipe_name },
                    link: async (ask_id) => {
                      if (heldActionReceiptRef !== undefined) {
                        await updateGatedActionReceipt(deps.gatedActionStore, heldActionReceiptRef,
                          (actions, ref) => actions.linkApproval(ref, heldApprovalRef ?? ref, ask_id));
                      }
                      const anchor = await deps.auditLog?.get(run_id);
                      if (anchor !== null && anchor !== undefined) await deps.auditLog!.append({ ...anchor, ask_id });
                    },
                    ...(deps.approvalAskChannels !== undefined ? { askChannels: deps.approvalAskChannels } : {}),
                  })) return;
                  askId = (await raiseRunQuestionAsk(preflightNotifier, checkpoint)).ask_id;
                  return;
                }
                // D-157 server-wiring — the engine surfaces the gateway-
                // attached `(tool_slug, risk_tier, reason)` trio on
                // `awaiting_approval`; forward each field that's present
                // so the ask body renders the structured reason. Absent
                // fields fall back to the bare "Approve a boundary-
                // crossing call?" wording (legacy raise sites).
                //
                // D-177 P3 (N.5) — resolve the session-grant offer for this
                // hold. The pure half (`resolveSessionGrantOffer`) gates on
                // the owner cell's defaults — P4: read off the baseline
                // `contract.policy_matrix` row via `deps.contractScan` (the
                // in-code seed answers when no scan/row, e.g. the dbless
                // harness) — and the hold's tier (read/write/admin, D7). The
                // host-owned clauses here:
                //  - a wired resolver + run identity — without them the resume
                //    dispatch could neither mint nor a future dispatch match,
                //    so offering would promise nothing.
                // D-177 catalog-gate loop — the offer fires for a CATALOG hold
                // (`operation_id` SET on the signal) too: the catalog gate has
                // its own match + mint seam (`catalogSessionGrants`, wired off
                // the SAME resolver + run identity), so a grant minted off a
                // catalog hold absorbs the next catalog ask at that gate. The
                // open-projection upgrade below applies to catalog holds as
                // well since the batch/open slice: the catalog gate runs its
                // own walk (gated on the OP's `authority_args` opt-in) and
                // attaches the preview to its raise — an op without the opt-in
                // carries no preview and its offer stays EXACT. The run is
                // resumable through the normal checkpoint path by construction
                // here (this branch only runs after a durable checkpoint
                // write). Absent offer ⇒ the binary ask.
                // This control can start a child with its own approval hold.
                // Keep its decision individual: batch answer settlement holds
                // the coordinator mutex, which child registration also needs.
                const individualWorkflowReview = awaitingApproval.authorization_provenance?.lift_reason === 'review_approval_workflow'
                  || awaitingApproval.authorization_provenance?.lift_reason === 'review_customer_payment';
                // D-335 slice F — a browser write that offers a pass on its site offers no
                // D-177 grant: an exact grant pins the page handle and the ref, which change
                // on every read, so it never covered a second write.
                // A review the owner gives each time (a proposal, a quote, a workflow, a payment) offers
                // no "Allow this session": the gate would mint and match nothing for it.
                const resolvedOffer =
                  deps.sessionGrantResolver !== undefined
                  && !uploading
                  && !senderInDoubt
                  && awaitingApproval.resource_review === undefined
                  && !individualWorkflowReview
                  && !reviewedEachTime(awaitingApproval.authorization_provenance?.lift_reason)
                  && browserPassOffer === undefined
                  && runIdentity !== undefined
                  && executionSource !== undefined
                    ? resolveSessionGrantOffer({
                        channel: executionSource.channel,
                        actor: executionSource.actor,
                        risk_tier: awaitingApproval.risk_tier,
                        pre_lift_approval:
                          awaitingApproval.authorization_provenance
                            ?.pre_lift_approval,
                      })
                    : undefined;
                // D-177 P5b (N.11) — upgrade the offer to `grant_mode: 'open'`
                // exactly when the held dispatch's open-projection walk
                // succeeded (the signal carried the preview — feasibility
                // proven on this very dispatch by the same closure the mint
                // and every future match recompute through). A refused walk
                // leaves the offer exact — byte-identical P3. The mode rides
                // the ask payload → answer → resume marker, so the mint
                // executes precisely what the rendered sentence described
                // (rule 7).
                const openPreview = awaitingApproval.open_projection_preview;
                const sessionGrantOffer =
                  resolvedOffer !== undefined
                    ? {
                        ...resolvedOffer,
                        ...(openPreview !== undefined
                          ? { grant_mode: 'open' as const }
                          : {}),
                      }
                    : undefined;
                // D-177 P5a (N.10) — register the hold with the batch
                // coordinator: a same-origin-unit hold JOINs the open batch
                // ask (one re-rendered ask, version bump) instead of minting
                // a second; the first hold of a unit creates the row + the
                // v1 ask (P3-compatible — same options + offer, plus the
                // batch identity + one-item rendering). Scope mirrors the
                // P3 offer: BOTH gates' holds — commit-gateway holds AND,
                // since the batch/open slice, catalog holds (`operation_id`
                // SET; the catalog gate's raise attaches the hashes/preview
                // and its proceed point claims the resumed member) — with
                // run identity present, the P1b hashes present (a
                // non-canonicalizable payload is never a batch member), and
                // a session-grantable tier (the eventual batch grant must
                // be mintable — D7). The coordinator keys the origin unit ×
                // ingredient × operation × connection, so catalog and
                // simple-form holds never share an ask. Anything else, or a
                // coordinator fallback (cap overflow / store failure /
                // close race), raises today's per-hold ask — strictly
                // additive.
                // ── D-210 Phase C — the device-fanout branch ──────────
                // The owner's `inbox_fanout_mode` picks which surface this
                // hold reaches them on. `'notify'` fires a passive
                // heads-up; `'approval'` (the default) raises the durable
                // actionable ask. ONE surface per item, never both.
                //
                // ⛔ SCOPE FENCE (owner ruling): reception-origin holds
                // ONLY. The predicate is the inbox's own visibility filter,
                // not a second derivation — a hold the branch calls
                // reception but the inbox will not list is a hold the owner
                // is notified about and then cannot find. An MCP / chat /
                // agent write is never affected: a Reception page setting
                // must not quietly stop the AI agent's approval cards.
                //
                // ⛔ AND IT SITS ABOVE THE BATCH REGISTRATION, deliberately
                // (owner ruling). Batching is an ASK-side optimization —
                // it exists to ask ONCE for many holds, and its durable
                // row, member claims and payload-version guard all exist to
                // route an ANSWER. With no ask there is nothing to batch.
                // Branching only at the `raisePreflightAsk` line below
                // would let `registerHold` win first, so notify mode would
                // silently do nothing on the main path and the owner would
                // still get an actionable card.
                const notifyOnly =
                  deps.resolveInboxFanoutMode !== undefined
                  && isReceptionOriginSource(executionSource)
                  && deps.resolveInboxFanoutMode() === 'notify';
                if (notifyOnly) {
                  await raisePreflightNotify(preflightNotifier, {
                    checkpoint,
                    context: {
                      recipe_id: recipe.recipe_id,
                      gated_step_id,
                      ...(awaitingApproval.tool_slug !== undefined
                        ? { tool_slug: awaitingApproval.tool_slug }
                        : {}),
                      ...(awaitingApproval.connection_name !== undefined
                        ? { connection_name: awaitingApproval.connection_name }
                        : {}),
                      ...(awaitingApproval.risk_tier !== undefined
                        ? { risk_tier: awaitingApproval.risk_tier }
                        : {}),
                      ...(awaitingApproval.reason !== undefined
                        ? { reason: awaitingApproval.reason }
                        : {}),
                      ...(awaitingApproval.owner_override_offer !== undefined
                        ? { owner_override_offer: awaitingApproval.owner_override_offer }
                        : {}),
                      ...(awaitingApproval.approval_clamped_from !== undefined
                        ? { approval_clamped_from: awaitingApproval.approval_clamped_from }
                        : {}),
                      ...(awaitingApproval.authorization_provenance !== undefined
                        ? {
                            authorization_provenance:
                              awaitingApproval.authorization_provenance,
                          }
                        : {}),
                    },
                  });
                  // `askId` stays undefined — the anchor is deliberately
                  // ask-less, which is exactly what the inbox's no-ask
                  // release path keys on.
                  return;
                }
                // The hold's own ask, as raised below when no batch takes it.
                const holdAskContext: PreflightAskContext = {
                  recipe_id: recipe.recipe_id,
                  gated_step_id,
                  ...(awaitingApproval.tool_slug !== undefined
                    ? { tool_slug: awaitingApproval.tool_slug }
                    : {}),
                  ...(awaitingApproval.connection_name !== undefined
                    ? { connection_name: awaitingApproval.connection_name }
                    : {}),
                  ...(awaitingApproval.risk_tier !== undefined
                    ? { risk_tier: awaitingApproval.risk_tier }
                    : {}),
                  ...(awaitingApproval.reason !== undefined
                    ? { reason: awaitingApproval.reason }
                    : {}),
                  ...(awaitingApproval.owner_override_offer !== undefined
                    ? { owner_override_offer: awaitingApproval.owner_override_offer }
                    : {}),
                  ...(awaitingApproval.approval_clamped_from !== undefined
                    ? { approval_clamped_from: awaitingApproval.approval_clamped_from }
                    : {}),
                  ...(awaitingApproval.authorization_provenance !== undefined
                    ? {
                        authorization_provenance:
                          awaitingApproval.authorization_provenance,
                      }
                    : {}),
                  ...(sessionGrantOffer !== undefined
                    ? { session_grant: sessionGrantOffer }
                    : {}),
                  // D-177 P5b — the ask body's pinned/varies lines (rendered
                  // only when the offer carries grant_mode 'open').
                  ...(openPreview !== undefined
                    ? { open_projection_preview: openPreview }
                    : {}),
                  ...(foreachCover !== undefined ? { foreach_cover: foreachCover } : {}),
                };
                // A browser call may join others. Start from the complete call here, before
                // the gate's short preview could put protected typing into a list.
                const browserItem = browserSlug && !foreachCover && (internal.defer_ask || deps.batchApprovals)
                  ? listedBrowserCall(awaitingApproval.args_preview ?? projectResolvedArgs(messageArgs), browserTarget) : undefined;
                // D-177 §N.15.9 — a call the owner's chat round repeats keeps its ask for the round's
                // end, to be asked once with the round's other held calls of its op (Q7, "After each
                // round"). Never a foreach cover (it lists its own items), a request count to review,
                // or a review given each time. One the round does not take asks as before, below.
                // D-423 P3b — nor one whose number came from somewhere: only a question of its own says where.
                if (
                  internal.defer_ask !== undefined
                  && foreachCover === undefined
                  && typedFrom === undefined
                  && awaitingApproval.resource_review === undefined
                  && !individualWorkflowReview
                  && awaitingApproval.ingredient_slug !== undefined
                  && internal.defer_ask({
                    run_id,
                    op_key: gatherOpKey({
                      ingredient_slug: awaitingApproval.ingredient_slug,
                      ...(awaitingApproval.operation_id !== undefined ? { operation_id: awaitingApproval.operation_id } : {}),
                      ...(awaitingApproval.connection_name !== undefined ? { connection_name: awaitingApproval.connection_name } : {}),
                      recipe_id: recipe.recipe_id,
                    }),
                    notifier: preflightNotifier,
                    checkpoint,
                    context: holdAskContext,
                    item: browserItem ?? {
                      summary: awaitingApproval.tool_slug ?? awaitingApproval.ingredient_slug,
                      ...(awaitingApproval.args_preview !== undefined ? { args_preview: awaitingApproval.args_preview } : {}),
                      ...(awaitingApproval.args_brief !== undefined ? { args_brief: awaitingApproval.args_brief } : {}),
                    },
                    // As this hold's own raise records it (below, and on its publish): on the
                    // receipt, then on the run's anchor as it stands.
                    link: async (ask_id) => {
                      if (heldActionReceiptRef !== undefined) {
                        await updateGatedActionReceipt(deps.gatedActionStore, heldActionReceiptRef,
                          (actions, ref) => actions.linkApproval(ref, heldApprovalRef ?? ref, ask_id));
                      }
                      const anchor = await deps.auditLog?.get(run_id);
                      if (anchor !== null && anchor !== undefined) await deps.auditLog!.append({ ...anchor, ask_id });
                    },
                    // D-329 — where it went, read as below once this hold's own ask is raised.
                    ...(deps.approvalAskChannels !== undefined ? { askChannels: deps.approvalAskChannels } : {}),
                  })
                ) {
                  return;
                }
                let batchAskId: string | undefined;
                if (
                  deps.batchApprovals !== undefined
                  && !individualWorkflowReview
                  // A batch member is ONE call; a hold that covers a foreach's
                  // remaining items raises its own ask, which lists them all.
                  && foreachCover === undefined
                  // D-335 slice F — a browser write that offers a pass asks on its own, so
                  // its ask can offer the pass (a batch ask offers no site answers).
                  && browserPassOffer === undefined
                  && typedFrom === undefined
                  // D-341 slice B2 — so does a hold that offers its trigger's standing
                  // pre-approval: a batch ask offers no "Always allow for this …", so a kernel
                  // write a trigger's run held (which batches) would never be offered it.
                  // Found live on an auto-run's task (B1b); a Records write never batched.
                  && heldOffer === undefined
                  // D-177 N.15 — and one that offers "Allow in this chat", which a batch ask does
                  // not offer either (gathering a turn's holds into one ask is §N.15.6 ruling 4).
                  && kindGrantOffer === undefined
                  // D-409 ruling 16 — and one that offers "Always allow (30 days / 100 uses)", which a batch ask
                  // does not offer either: a run the owner started by hand held its send in a batch of one, and the
                  // learned rule never showed (found live, slice 5).
                  && chainRuleOffer === undefined
                  // D-428 §5.3 — and one that says who sent its email is not confirmed, which a batch ask does not.
                  && !senderInDoubt
                  // Slice J — a sequence asks on its own too: its ask lists each step as the
                  // page shows it, hiding what goes into a password field, and a batch ask
                  // would list its raw steps instead.
                  && (awaitingApproval.tool_slug === undefined || stripCorePrefix(awaitingApproval.tool_slug) !== 'dom-act')
                  && runIdentity !== undefined
                  && executionSource !== undefined
                  && awaitingApproval.resource_review === undefined
                  && awaitingApproval.ingredient_slug !== undefined
                  && awaitingApproval.arg_shape_hash !== undefined
                  && awaitingApproval.canonical_payload_hash !== undefined
                  && awaitingApproval.risk_tier !== undefined
                  && awaitingApproval.authorization_provenance !== undefined
                  && (
                    awaitingApproval.authorization_provenance.pre_lift_approval === 'never'
                    || awaitingApproval.authorization_provenance.pre_lift_approval === 'ask'
                  )
                  && (SESSION_GRANT_RISK_TIERS as readonly string[]).includes(
                    awaitingApproval.risk_tier,
                  )
                ) {
                  const registered = await deps.batchApprovals.registerHold({
                    source: executionSource,
                    run_id,
                    ...(heldActionReceiptRef !== undefined
                      ? { action_ref: heldActionReceiptRef }
                      : {}),
                    correlation_id: runIdentity.correlation_id,
                    channel_session_id: runIdentity.channel_session_id,
                    ingredient_slug: awaitingApproval.ingredient_slug,
                    // Catalog hold — the op key joins the batch key (origin
                    // unit × ingredient × OPERATION × connection, N.10) and
                    // the eventual batch grant's scope.
                    ...(awaitingApproval.operation_id !== undefined
                      ? { operation_id: awaitingApproval.operation_id }
                      : {}),
                    ...(awaitingApproval.connection_name !== undefined
                      ? {
                          connection_name:
                            awaitingApproval.connection_name,
                        }
                      : {}),
                    // Membership in SESSION_GRANT_RISK_TIERS ⊆ RiskTier was
                    // just checked — the narrowing is sound.
                    risk_tier: awaitingApproval.risk_tier as RiskTier,
                    authorization_provenance:
                      awaitingApproval.authorization_provenance,
                    recipe_id: recipe.recipe_id,
                    recipe_hash: result.recipe_hash,
                    arg_shape_hash: awaitingApproval.arg_shape_hash,
                    canonical_payload_hash:
                      awaitingApproval.canonical_payload_hash,
                    ...(browserItem ?? {
                      ...(awaitingApproval.args_preview !== undefined ? { args_preview: awaitingApproval.args_preview } : {}),
                      ...(awaitingApproval.args_brief !== undefined ? { args_brief: awaitingApproval.args_brief } : {}),
                    }),
                    checkpoint,
                    ask_context: {
                      ...(awaitingApproval.tool_slug !== undefined
                        ? { tool_slug: awaitingApproval.tool_slug }
                        : {}),
                      // ⚠ NO `connection_name` HERE, DELIBERATELY. It used to be
                      // spread in with the note "the ask renders it, so it has to
                      // reach the context" — but `ask_context` does not declare
                      // the field, and `raiseBatchAsk` sources it OFF THE ROW by
                      // design ("the row is the authority for what the whole
                      // approval lands on", batch-approval.ts). The write reached
                      // nobody; only the SPREAD kept the compiler quiet about a
                      // field the type does not have. The ask still renders the
                      // connection — by the row route.
                      ...(awaitingApproval.risk_tier !== undefined
                        ? { risk_tier: awaitingApproval.risk_tier }
                        : {}),
                      ...(awaitingApproval.reason !== undefined
                        ? { reason: awaitingApproval.reason }
                        : {}),
                      ...(awaitingApproval.owner_override_offer !== undefined
                        ? { owner_override_offer: awaitingApproval.owner_override_offer }
                        : {}),
                      ...(awaitingApproval.approval_clamped_from !== undefined
                        ? { approval_clamped_from: awaitingApproval.approval_clamped_from }
                        : {}),
                      ...(awaitingApproval.authorization_provenance !== undefined
                        ? {
                            authorization_provenance:
                              awaitingApproval.authorization_provenance,
                          }
                        : {}),
                      // D-177 P5b — rendering context for the v1 (single-
                      // member) ask's open-grant block; the coordinator
                      // drops it alongside the offer on multi-member
                      // re-renders.
                      ...(openPreview !== undefined
                        ? { open_projection_preview: openPreview }
                        : {}),
                    },
                    ...(sessionGrantOffer !== undefined
                      ? { session_grant_offer: sessionGrantOffer }
                      : {}),
                  });
                  if (registered.kind === 'registered') {
                    batchAskId = registered.ask_id;
                    heldApprovalRef = registered.approval_ref;
                  }
                }
                if (batchAskId !== undefined) {
                  askId = batchAskId;
                } else {
                  const { ask_id } = await raisePreflightAsk(
                    preflightNotifier,
                    { checkpoint, context: holdAskContext },
                  );
                  askId = ask_id;
                }
              } catch (e) {
                // Ask raise failed — the checkpoint + anchor are durable, so
                // the boot sweep can re-raise. Log + leave `ask_id` undefined.
                console.warn(
                  `[execute-handler] preflight notification.ask raise failed for run ${run_id}: `
                    + (e instanceof Error ? e.message : String(e)),
                );
              }
            };
          }
        } catch (e) {
          // Checkpoint write failed — no durable resume substrate
          // → downgrade to terminal failure.
          console.warn(
            `[execute-handler] preflight checkpoint write failed for run ${run_id}: `
              + (e instanceof Error ? e.message : String(e)),
          );
          pauseFailureError = buildPauseFailureError(
            recipe.recipe_id,
            gated_step_id,
            'CHECKPOINT_WRITE_FAILED',
            `preflight gate fired but checkpoint write failed (${
              e instanceof Error ? e.message : String(e)
            }) — run cannot be resumed; re-run from scratch`,
          );
        }
      }
    }

    // ── D-234 § 234.4 — THE PEER PAUSE ──────────────────────────────────
    //
    // The twin of the block above, and deliberately its own branch rather than a
    // widened condition. Everything inside that one goes on to raise or pair a
    // LOCAL ask; a peer hold has none to raise, so folding them would mean
    // threading "except when it is a peer" through the whole approval flow.
    //
    // ⚠ SAME INVARIANT AS D-157's: the anchor may only carry the held status when
    // the checkpoint is durable. An `awaiting_peer` row with no `checkpoint_id`
    // is an unresumable ghost — the boot sweep pairs anchor to checkpoint and
    // would find nothing, and (since slice 2) the retention scan would leave it
    // forever because it looks held. Absent store or failed write ⇒ terminal
    // `failed` with a CHECKPOINT_* error and the user re-runs.
    //
    // ⛔ NOTHING IS DELIVERED FROM HERE. Persisting the hold and SENDING the
    // question to the peer are separate concerns, and this one must be durable
    // first: a question delivered before the hold exists is a conversation whose
    // answer has nowhere to land.
    if (result.awaiting_peer && runTermination === undefined && !result.awaiting_approval) {
      const awaitingPeer = result.awaiting_peer;
      if (!deps.auditLog) {
        pauseFailureError = buildPauseFailureError(
          recipe.recipe_id,
          awaitingPeer.gated_step_id,
          'CHECKPOINT_WRITE_FAILED',
          'a peer ask paused the run but no audit log is wired — the hold anchor '
            + 'cannot be persisted; re-run after configuring durable storage',
        );
      } else if (!deps.checkpointStore) {
        pauseFailureError = buildPauseFailureError(
          recipe.recipe_id,
          awaitingPeer.gated_step_id,
          'CHECKPOINT_STORE_UNAVAILABLE',
          'a peer ask paused the run but no checkpoint store is wired — the run '
            + 'cannot be paused durably; re-run after configuring durable storage',
        );
      } else {
        try {
          const peerCheckpoint = {
            checkpoint_id: randomUUID(),
            run_id,
            ...(internal.entry_tool_name !== undefined ? { entry_tool_name: internal.entry_tool_name } : {}),
            ...(internal.trial === true ? { trial: true as const } : {}),
            recipe_id: recipe.recipe_id,
            recipe_source_hash: authoredRecipeHash,
            gated_step_id: awaitingPeer.gated_step_id,
            step_state: awaitingPeer.step_state,
            // This question already passed this owner's exact gated attempt.
            // Its peer answer resumes that same operation to read the durable
            // reply; losing the target would ask the owner to send it again.
            ...(resumedPeerActionPending && internal.resume_from?.approved_target !== undefined
              ? { approved_target: structuredClone(internal.resume_from.approved_target) } : {}),
            ...(awaitingPeer.execution_phase === 'trigger' && internal.auto_run_qualification
              ? { auto_run_qualification: internal.auto_run_qualification } : {}),
            ...(awaitingPeer.execution_phase ? { execution_phase: awaitingPeer.execution_phase } : {}),
            ...(awaitingPeer.trigger_state ? { trigger_state: awaitingPeer.trigger_state } : {}),
            ...(awaitingPeer.prefetch_completed ? { prefetch_completed: awaitingPeer.prefetch_completed } : {}),
            ...(awaitingPeer.foreach_progress !== undefined
              ? { foreach_progress: awaitingPeer.foreach_progress }
              : {}),
            ...(awaitingPeer.list_reads ? { list_reads: awaitingPeer.list_reads } : {}),
            ...keptStartingEmail(),
            ...(awaitingPeer.pii_ledgers !== undefined
              ? { pii_ledgers: awaitingPeer.pii_ledgers }
              : {}),
            // ⚠ Same reason the approval branch snapshots it: an INLINE run's
            // recipe is nowhere the resumer could load it from.
            ...(preEngineRecipeSnapshot !== undefined
              ? { recipe_snapshot: preEngineRecipeSnapshot as unknown as Record<string, unknown> }
              : {}),
            created_at: Date.now(),
          };
          if (internal.preapproval_run !== undefined) await deps.preapprovalRuntime!.writeCheckpoint(internal.preapproval_run, peerCheckpoint);
          else if (internal.preapproval_candidate !== undefined) await deps.preapprovalRuntime!.writeCandidateCheckpoint(internal.preapproval_candidate, peerCheckpoint);
          else await deps.checkpointStore.write(peerCheckpoint as never);
          checkpointId = peerCheckpoint.checkpoint_id;

          // D-410 ruling 16, part 5c — A CALL HELD FOR A COLLEAGUE'S YES: the same hold, with no conversation and no
          // delivery plan. Its ask is recorded now, BEFORE the anchor, as a peer question's plan is staged: it is the
          // durable state their answer lands on, and an anchor without it would be a hold nobody can answer. (Asking
          // them is 5c-2's, after the anchor, as a question leaves only once its hold is durable.)
          const peerAsk = awaitingPeer.person === undefined ? awaitingPeer : undefined;
          if (awaitingPeer.person !== undefined) {
            if (deps.ownerCheckPersonAsks === undefined) {
              throw new Error('a check waits for a colleague\'s yes, but this server keeps no record of their answers');
            }
            // D-410 ruling 23, step 23f — an earlier version's hold at this step that this run's branch replaced: the
            // colleague's email says this request replaces it, as the owner's ask does.
            const replacesEarlier = deps.workflowStates !== undefined ? await deps.workflowStates.replacedBy(run_id) : undefined;
            const personAsk = deps.ownerCheckPersonAsks.hold({
              ...awaitingPeer.person,
              run_id,
              gated_step_id: awaitingPeer.gated_step_id,
              checkpoint_id: peerCheckpoint.checkpoint_id,
              ...(replacesEarlier !== undefined ? { replaces_at: replacesEarlier.at } : {}),
            });
            heldPersonAskId = personAsk.ask_id;
            const until = personAskWaitsUntil(personAsk);
            heldPersonWait = { name: personAsk.name, ...(until !== undefined ? { until } : {}) };
          }

          // ── DELIVERY, DEFERRED ────────────────────────────────────────
          //
          // ⛔⛔ THIS RAN INLINE HERE AND THE LIVE DRIVE PROVED IT NEVER LANDED.
          // Alice's carrier was raised and approved, and bob logged no inbound
          // call while alice logged no failure — the carrier was held and never
          // re-fired. The cause is the ORDER, not the call: dispatching a nested
          // `handleExecute` from inside the pause block runs it while the OUTER
          // run is still being finalized, BEFORE its own `awaiting_peer` anchor
          // exists. A § 232 exchange fire dispatches its carrier at the END of a
          // run, which is why those land and this did not.
          //
          // ⇒ Deferred to after the anchor write, exactly like
          // `raisePreflightAskAfterAnchor` — whose comment already states the
          // rule this violated: "the durable anchor is the authorization
          // boundary. Only now may an actionable ask be created."
          //
          // ⚠ Still best-effort: the hold is durable either way, and a failed
          // delivery leaves a run legitimately waiting on a conversation the peer
          // has not seen — recoverable by re-delivering, where a discarded hold
          // is not.
          // ── DURABLE DELIVERY PLAN, BEFORE THE ANCHOR ──────────────────
          // Staging performs no I/O and does not make the exchange answerable.
          // Its only job is to close both power-cut windows around the
          // post-anchor closure: once this write lands, boot can reconstruct
          // the exact bytes, recipient and carrier the owner approved.
          const outbox = deps.peerAskOutbox;
          if (peerAsk === undefined) {
            // A colleague's ask: recorded above, with nothing to deliver from here.
          } else if (outbox !== undefined) {
            const stage: PeerAskOutboxStageRow = {
              exchange_ref: peerAsk.exchange_ref,
              run_id,
              gated_step_id: peerAsk.gated_step_id,
              checkpoint_id: peerCheckpoint.checkpoint_id,
              ...(resumedPeerActionPending && internal.gated_action_ref !== undefined
                ? { action_ref: internal.gated_action_ref }
                : {}),
              connection: peerAsk.spec.connection,
              label: peerAsk.spec.label,
              offered: peerAsk.spec.options.map((option) => option.id),
              ...(peerAsk.spec.deadline_at !== undefined
                ? { deadline_at: peerAsk.spec.deadline_at }
                : {}),
              created_at: Date.now(),
              delivery: buildPeerAskDeliveryPlan(deps, peerAsk.spec),
            };
            try {
              outbox.stage(stage);
            } catch (error) {
              // A SQLite adapter may commit then lose its acknowledgement; the
              // exact durable row below is the postcondition, not the return.
              console.warn(
                `[peer-ask] delivery-plan stage reported an error for '${stage.exchange_ref}': `
                + (error instanceof Error ? error.message : String(error)),
              );
            }
            const persisted = outbox.getDelivery(stage.exchange_ref);
            const same = persisted !== null
              && persisted.delivery !== undefined
              && persisted.run_id === stage.run_id
              && persisted.gated_step_id === stage.gated_step_id
              && persisted.checkpoint_id === stage.checkpoint_id
              && persisted.action_ref === stage.action_ref
              && persisted.connection === stage.connection
              && persisted.label === stage.label
              && persisted.deadline_at === stage.deadline_at
              && JSON.stringify(persisted.offered) === JSON.stringify(stage.offered)
              && JSON.stringify(persisted.delivery) === JSON.stringify(stage.delivery);
            if (!same) {
              throw new Error(
                `peer delivery plan '${stage.exchange_ref}' conflicts with durable outbox state`,
              );
            }
            stagedPeerAsk = persisted;
            // Bind only AFTER the resend plan exists. A crash before staging
            // leaves the original approval checkpoint authoritative; a crash
            // after staging is explicitly recoverable/retirable from this row.
            if (resumedPeerActionPending
              && internal.gated_action_ref !== undefined
              && deps.gatedActionStore !== undefined) {
              const rebound = await deps.gatedActionStore.bindDispatchCheckpoint(
                internal.gated_action_ref,
                peerCheckpoint.checkpoint_id,
              );
              if (rebound === null
                || rebound.status !== 'dispatching'
                || rebound.current_checkpoint_id !== peerCheckpoint.checkpoint_id) {
                throw new Error('approved peer action could not bind its peer checkpoint');
              }
            }
            deliverPeerAskAfterAnchor = async () => {
              console.warn(
                `[peer-ask] recovering ref '${persisted.exchange_ref}' to `
                + `'${persisted.connection}' via ${persisted.delivery!.spec.via}`,
              );
              const recovered = await recoverPeerAskDelivery(persisted, {
                canPublishReviewedCheckpoint: checkpoint => deps.preapprovalRuntime?.canPublishCheckpoint(checkpoint.checkpoint_id) ?? false,
                outbox,
                auditLog: deps.auditLog!,
                checkpoints: deps.checkpointStore!,
                ...(deps.db !== undefined
                  ? { answers: createPeerAnswerStore(deps.db) }
                  : {}),
                ...(deps.gatedActionStore !== undefined
                  ? { gatedActions: deps.gatedActionStore }
                  : {}),
                deliver: (row, anchor) => attemptPeerAskDelivery(deps, row, anchor),
              });
              if (recovered.kind === 'delivered' || recovered.kind === 'refused'
                || recovered.kind === 'deferred') return recovered.outcome;
              return {
                kind: 'in_doubt',
                status_message: 'The question waits to be sent to the other server.',
                result: {
                  exchange_ref: persisted.exchange_ref,
                  status: 'in_doubt',
                  reason: 'peer_delivery_queued',
                },
              };
            };
          } else {
            // No journal means no recoverable answer route. Downgrade BEFORE
            // writing an awaiting-peer anchor: otherwise a power cut between
            // that anchor and a post-anchor failure rewrite would create an
            // immortal hold which boot has no row with which to repair it.
            const at = Date.now();
            const outcome = {
              exchange_ref: peerAsk.exchange_ref,
              status: 'failed',
              reason: 'peer_outbox_unavailable',
            } as const;
            pauseFailureError = {
              error_id: `peer-delivery-${at.toString(36)}-${run_id}`,
              code: 'INGREDIENT_ADAPTER_ALL_FAILED',
              message:
                'The question was not sent: Recued could not keep it, so an answer would have been lost.',
              severity: 'fatal',
              source: {
                recipe_id: recipe.recipe_id,
                step_id: awaitingPeer.gated_step_id,
                ingredient_slug: 'peer-ask',
              },
              details: outcome,
              timestamp: new Date(at).toISOString(),
              retryable: false,
            };
            await finishResumedGatedActionReceipt(
              deps.gatedActionStore,
              internal.gated_action_ref,
              {
                status: 'failed',
                status_message: pauseFailureError.message,
                result: outcome,
                observed: { items: 1, succeeded: 0, failed: 1 },
              },
            );
            resumedPeerActionPending = false;
            const unsendableCheckpointId = checkpointId;
            checkpointId = undefined;
            if (unsendableCheckpointId !== undefined) {
              try {
                await deps.checkpointStore.delete(unsendableCheckpointId);
              } catch (error) {
                console.warn(
                  `[peer-ask] failed to delete unsendable checkpoint ${unsendableCheckpointId}: `
                    + (error instanceof Error ? error.message : String(error)),
                );
              }
            }
          }
        } catch (e) {
          const strandedCheckpointId = checkpointId;
          checkpointId = undefined;
          if (stagedPeerAsk !== undefined) {
            try { deps.peerAskOutbox?.close(stagedPeerAsk.exchange_ref); } catch { /* boot retires */ }
            stagedPeerAsk = undefined;
          }
          if (strandedCheckpointId !== undefined) {
            if (awaitingPeer.person !== undefined) {
              try { deps.ownerCheckPersonAsks?.cancelForCheckpoint(strandedCheckpointId); } catch { /* it expires */ }
            }
            try { await deps.checkpointStore.delete(strandedCheckpointId); } catch { /* retention */ }
          }
          pauseFailureError = buildPauseFailureError(
            recipe.recipe_id,
            awaitingPeer.gated_step_id,
            'CHECKPOINT_WRITE_FAILED',
            (awaitingPeer.person !== undefined
              ? 'a check paused the run for a colleague\'s yes but the hold could not be persisted: '
              : 'a peer ask paused the run but its checkpoint could not be persisted: ')
              + (e instanceof Error ? e.message : String(e)),
          );
        }
      }
    }


    // D-179 P1 — persist the standing dish's `context.recipe.*`
    // snapshot for the NEXT run. Non-reactive runs snapshot every run
    // (D-120 Phase 4.5); reactive (`auto_run`) snapshots belong at
    // process-retire boundaries, which the auto-run scheduler owns —
    // skipped here so per-tick writes don't thrash. Best-effort: a
    // failed write degrades to last-successful-snapshot semantics.
    // ⛔ Only a run that SUCCEEDED, as the engine's own hook has it
    // (`executeRecipe`): a failed run's notes say how far it meant to
    // get, and the next run would start after work it never did.
    if (
      boundDish !== null
      && deps.dishContextStore !== undefined
      && result.success
      && !result.trigger_skipped
      && !result.awaiting_approval
      // D-234 § 234.4 — a peer hold is a paused run for the same reason an approval hold
      // is, so it must not write a NEXT-RUN snapshot out of a run that has not reached its
      // end. Its `step` store holds only the work done BEFORE the gate; persisting that as
      // continuity state would hand the next run of this dish a half-finished picture, and
      // the resume — which reaches this same line with the run complete — overwrites it
      // anyway. Left out, `!result.awaiting_approval` beside it read as though it covered
      // "paused" when it covered one WAY of being paused.
      && !result.awaiting_peer
      && request.trigger_source !== 'auto_run'
    ) {
      try {
        const { snapshot } = snapshotContextRecipe(recipe, stores);
        deps.dishContextStore.set(boundDish.dish_id, snapshot);
      } catch (e) {
        console.warn(
          `[execute-handler] dish continuity snapshot failed for ${boundDish.dish_id}: `
            + (e instanceof Error ? e.message : String(e)),
        );
      }
    }

    // Append the run-level audit entry — the execution-request
    // envelope (recipe id/hash, config, status, errors, session IDs).
    // Per-step / per-tool-call detail is the D-153 commit log's
    // concern; D-145 slice 3b.4 retired `AuditEntry.steps[]`.
    //
    // D-115 silent-skip: when the reactive trigger gate short-circuited
    // the run, we skip audit — "skipped" ticks are not logged. The
    // scheduler still updates its counter via markFinished('skipped');
    // audit surface only carries fires + failures.
    //
    // D-181 slice 4 — `runTermination` was consumed synchronously right after
    // the engine returned (above). `'killed'` overrides the engine's `failed` so
    // the anchor distinguishes a deliberate kill from a self-failure;
    // `'cancelled_before_dispatch'` leaves the anchor `failed` (the rejected
    // acquire failed the gated step) — its display category is a slice-5 concern.
    // D-181 §12 — derive the long-op display category from the structured
    // signals available right here: the in-flight registry's control-
    // termination marker (`killed` / `cancelled_before_dispatch`, consumed
    // above) + any run error's preserved stall telemetry (`details.heavy_op`).
    // Self-gating: undefined on succeeded / awaiting / ordinary-failure runs.
    const heavyOpErrorCategory = deriveHeavyOpErrorCategory({
      ...(runTermination ? { termination: runTermination } : {}),
      errors: pauseFailureError ? [pauseFailureError] : result.errors,
    });
    // ⛔⛔ ONE EXPRESSION, TWO CONSUMERS. The status the row records and the status
    // the exemption reasons about must be the same value — two copies is how a run
    // gets exempted as `succeeded` while its row says `failed`.
    const anchorCommitStatus = restartStop?.kind === 'in_doubt'
      ? 'in_doubt'
      : runTermination === 'killed'
      ? 'killed'
      : result.awaiting_approval
        ? (checkpointId !== undefined ? 'awaiting_approval' : 'failed')
        : result.awaiting_peer
          ? (checkpointId !== undefined ? 'awaiting_peer' : 'failed')
          : result.success ? 'succeeded' : 'failed';
    // The page a `once_per_change` page watcher reported in this run becomes
    // the one it compares against only if the run completed. A failed or
    // skipped run leaves the change to the next check; a held run is settled
    // by its resume, under this run id (`watchers/http-watcher-memory.ts`).
    if (deps.db !== undefined) {
      try {
        settleHttpWatcherRun(deps.db, run_id,
          httpWatcherRunOutcome(anchorCommitStatus, result.trigger_skipped === true));
      } catch (e) {
        console.warn(
          `[execute-handler] page watcher memory not settled for run ${run_id}: `
            + (e instanceof Error ? e.message : String(e)),
        );
      }
    }
    // The owner reading their own data on their own client, having provably
    // dispatched nothing, earns no anchor. Fails toward auditing on every axis —
    // see `audit-exemption.ts`, whose `false` branches ARE the safety.
    // ⚠ Deliberately NOT applied to the policy-deny anchor further down: a refusal
    // is precisely the control-plane event the trail exists for.
    const auditExemptRender = internal.retainRunAudit !== true && runIsAuditExemptRender({
      source: executionSource,
      trigger_source: request.trigger_source,
      commit_status: anchorCommitStatus,
      errors: pauseFailureError ? [pauseFailureError] : result.errors,
      steps: result.steps,
      // A dispatching step is exempt ONLY when it is a Records op the authoring
      // validator already proved is a read — see `audit-exempt-records-read.ts`
      // for why "Records" and "manifest tier" both carry weight.
      stepIsProvablyReadOnly: createRecordsReadStepClassifier({
        recipe,
        getManifest: (slug) => deps.executorConfig?.manifests?.get(slug) ?? undefined,
      }),
    });
    // D-250 § D — claim this run's accumulated provider usage.
    // ⛔ TAKEN UNCONDITIONALLY, OUTSIDE THE ANCHOR GUARD. `take` is what frees
    // the sink's entry, so doing it inside the `if` would leak one entry for
    // every run that writes no anchor (`trigger_skipped`, audit-exempt render)
    // until the cap evicted it. The value is simply unused on those paths —
    // which is correct: a run with no anchor has nowhere to record a cost.
    const runTotalUsage = deps.executorConfig?.runTokenUsage?.take(run_id);
    // D-321 — the programs this run started under Warn at an untested version,
    // claimed here for the same reason: `take` frees the hand-off's entry.
    const runUntestedTools = deps.takeUntestedTools?.(run_id) ?? [];
    let auditAnchorWritten = false;
    // D-437 §4.9 — a part of an import that came, or that the vendor put off, is the import's to tell: one entry for all.
    const importPartTold = internal.import_part !== undefined && (anchorCommitStatus === 'succeeded'
      || (result.errors.length > 0 && result.errors.every((error) => error.code === 'API_RATE_LIMITED')));
    if (deps.auditLog && !result.trigger_skipped && !auditExemptRender && !importPartTold) {
      try {
        // A resumed run's record replaces its paused one, which holds what the
        // run did before it paused: the programs it started (D-321) and what it
        // spent (D-250). (`internal.run_id` is also set for a run whose id was
        // minted before it started; that run has no record yet, so the read
        // finds nothing.)
        const paused = internal.run_id === undefined
          ? undefined
          : await readPausedRecord(deps.auditLog, run_id);
        const untestedTools = paused === undefined
          ? runUntestedTools
          : mergeRunUntestedTools(untestedToolsOf(paused), runUntestedTools);
        const totalUsage = resumedRunUsage(paused, runTotalUsage);
        let entry = buildAuditEntry({
          recipe_id: result.recipe_id,
          recipe_hash: result.recipe_hash,
          // D-153 P1 — engine boundary maps the synchronous
          // ExecutionResult.success boolean onto the new CommitStatus
          // enum. The non-terminal + cancelled / in_doubt values come
          // from the Gateway dispatch outbox (later P1 substrate).
          //
          // D-157 P1 slice 4 — a paused run carries
          // `'awaiting_approval'` (the run-anchor widening, N.4) so
          // the audit row reflects the engine's pause distinct from
          // a failure — BUT only when the checkpoint write succeeded
          // (codex BLOCKER fold). A paused run whose checkpoint
          // store is absent or whose checkpoint write failed
          // downgrades to a terminal `'failed'` audit row carrying
          // the `CHECKPOINT_*` error — the row never carries
          // `'awaiting_approval'` without a `checkpoint_id`. The
          // `checkpoint_id` below pins the anchor to its resumable state.
          // `ask_id` is added in a follow-up rewrite only after the base anchor
          // succeeds; a checkpoint-only awaiting anchor is intentional and the
          // boot sweep reconciles its missing ask (A.3).
          //
          // D-234 § 234.4 — `awaiting_peer` follows the SAME rule and for the
          // same reason: held only when the checkpoint is durable, `failed`
          // otherwise. An `awaiting_peer` anchor without a `checkpoint_id` is
          // worse than D-157's ghost, because slice 2 taught the retention scan
          // that a held anchor is not garbage — it would sit there forever,
          // unresumable and never reclaimed.
          commit_status: anchorCommitStatus,
          duration_ms: result.duration_ms,
          errors: pauseFailureError ? [pauseFailureError] : result.errors,
          // D-237 P2 — what the run PRODUCED, folded onto the anchor row that is
          // already being written right here. Derived from `result.steps`, which
          // the engine already returns and which already carries each step's
          // `foreach: { items, failed }` tally — so this costs no extra store
          // read, no new row, and nothing on the per-item path.
          // ⛔ Emitted unconditionally, INCLUDING when every count is zero: a run
          // that did nothing is precisely the run this field exists to make
          // visible, and a falsy-guard here would restore the ambiguity.
          run_yield: deriveRunYield(result.steps),
          // D-250 § D — what the run SPENT, folded from the per-call reports the
          // AI adapter produced during THIS run and claimed here, on the anchor
          // already being written. `take` removes the entry, so the sink holds
          // only runs still in flight. A resumed run adds what its paused record
          // holds: the sink was emptied when that record was written.
          // ⛔ ABSENT WHEN THE RUN MADE NO PROVIDER CALL, deliberately — the
          // opposite of `run_yield` directly above, whose zero IS its signal.
          // See `AuditEntry.total_usage`; do not "tidy" these two into one rule.
          ...(totalUsage !== undefined ? { total_usage: totalUsage } : {}),
          // D-320 §3.5 — the connection each slot settled on, and (ruling 20g) each
          // one a record step's call followed its record to.
          ...((used) => (used.length > 0 ? { connections_used: used } : {}))(
            withFollowedCalls(connectionsUsed, followedCalls),
          ),
          // D-321 — programs this run started under Warn at an untested version.
          ...(untestedTools.length > 0 ? { untested_tools: untestedTools } : {}),
          // D-157 server-wiring (codex BLOCKER 3 fold) — capture the
          // EFFECTIVE config the engine resolved `{{config.*}}` refs
          // against, not just the recipe's variable defaults. The
          // paused-anchor resumer reads this row's `config_snapshot`
          // and re-plays the resumed call against it, so the gated
          // step resolves the same `{{config.*}}` values it had when
          // the gate fired. Previous shape (defaults-only) would let
          // a resume dispatch the wrong side effect when the user
          // passed any `request.config` overrides at the original run.
          // D-157 Part C — build the snapshot via the SAME helper the
          // held-action idempotency guard uses for its identity, so the two
          // are provably equal (a re-sent held action's guard-computed
          // identity must match THIS anchor's `config_snapshot` or the dedup
          // silently never fires). The values are unchanged from the prior raw
          // `{...recipe.variables, ...config}`: by audit time the engine has
          // populated `config` (a by-reference store) with each variable's
          // resolved default, so both forms yield resolved values + overrides
          // — but routing through `buildHeldConfigSnapshot` keeps the match
          // independent of that mutation side-effect.
          config_snapshot: buildHeldConfigSnapshot(
            recipe.variables as Record<string, unknown> | undefined,
            config,
          ),
          // Targeting guard follow-on (design § 8 / codex HIGH fold) —
          // a PAUSED run persists its caller context so the resumer
          // replays it: a gated step resolving `{{context.entity_id}}`
          // (or `{{context.event...}}`) must dispatch against the
          // approved values, not undefined. Paused anchors only —
          // terminal rows never carry caller context (page text etc.).
          ...((result.awaiting_approval || result.awaiting_peer)
            && checkpointId !== undefined
            && request.context !== undefined
            && Object.keys(request.context).length > 0
            ? { context_snapshot: request.context }
            : {}),
          ...((result.awaiting_approval || result.awaiting_peer) && checkpointId !== undefined
            && request.connection_revisions !== undefined
            ? { connection_revisions: request.connection_revisions } : {}),
          trigger_url: typeof context.url === 'string' ? context.url as string : null,
          trigger_source: request.trigger_source ?? null,
          instance_id: request.instance_id ?? deps.instanceId ?? null,
          // D-120 Phase 3 / D-145 slice 3b.3 — the run id is minted up
          // front (see `run_id` above) and always passed: it keys the
          // audit row, is the provenance link table's `memory_id`, and
          // is the Gateway commits' `request_id` — all three must
          // agree, so `buildAuditEntry` no longer mints its own.
          run_id,
          // D-179 P1 — dish attribution ("which of my 10 repos
          // failed"). Standing dish id, or the run-derived ephemeral id.
          dish_id,
          // D-120 Phase 2 — surrogate FK pointer onto recipe_insights.
          // Populated alongside the run when DB-backed; absent on
          // ext-routed runs where the field is server-only.
          ...(recipe_insight_id !== undefined ? { recipe_insight_id } : {}),
          ...(request.backfill ? { backfill: request.backfill } : {}),
          ...(request.process_id ? { process_id: request.process_id } : {}),
          // D-120 Phase 7.5 — bistemporal stamping. Declarative
          // `recipe.run_mode` wins over trigger-source inference;
          // see `deriveRunMode` for the closed mapping. Stamped on
          // every audit entry so `data.timeline()` event-axis ordering
          // can distinguish backfill (use event_at) from live activity
          // (today is fine).
          run_mode: deriveRunMode(recipe.run_mode, request.trigger_source),
          // D-232 § 20.9 — file this run under its exchange. Three sources, and
          // the run's OWN fire wins: a run that answered knows the ref it
          // answered under better than anything handed to it.
          ...((() => {
            const ref = result.exchange_ack?.ref
              ?? requestExchangeRef(internal, request.config);
            return ref !== undefined && ref !== '' ? { exchange_ref: ref } : {};
          })()),
          // D-232 § 30 — the peer's verdict, on the same row as the ref it
          // belongs to. ⛔ THIS IS THE ONLY DURABLE COPY: the verdict is stated
          // once, synchronously, and the response it rode in on is gone the
          // moment this run returns. Unwritten here, § 23 has nothing to read
          // and answers `awaiting` for a conversation that has already ended.
          //
          // ⚠ THE ROW IS THE DECLARING RUN'S, NOT THE CARRIER'S, WHICH IS THE
          // OPPOSITE OF WHERE INTUITION PUTS IT (measured, not assumed — see the
          // § 30 durability test). The carrier crossed the wire, but the fire
          // point runs inside the DECLARING run and the carrier's anchor is
          // already closed by then; a second write to it would be the two-phase
          // confirm § 20.12 deleted. Both rows are under the ref, and § 23 folds
          // over all of them, so nothing depends on which one remembers.
          ...(result.exchange_peer_ack !== undefined
            ? { exchange_peer_ack: result.exchange_peer_ack }
            : {}),
          // D-234 § 234.2 — where THIS run said the conversation would be
          // answered. Stamped on the run that OPENED the exchange so the reply
          // that eventually arrives can be admitted against what we actually
          // asked for, rather than against the ref alone — which says "this
          // conversation exists", not "and this is where I said to answer".
          ...(result.exchange_ack?.callback_op
            ? { exchange_callback_op: result.exchange_ack.callback_op }
            : {}),
          ...(result.exchange_expected_contract_id
            ? { exchange_expected_contract_id: result.exchange_expected_contract_id }
            : {}),
          // § 20.19 — record WHICH grant this run's steps rode, so the
          // approval-resume authority can re-check it after a pause.
          ...(grantedByRecipe !== undefined
            ? { granted_by_recipe: grantedByRecipe }
            : {}),
          // D-145 engine-wiring (D-153 P1 + slice 2) — commit-substrate
          // session IDs + `execution_source` + contract snapshot.
          // Derived once above; stamped here so the P1.B
          // `AuditLogStore.listBy*` tier queries see this run. Empty
          // object when `execution_source` was absent.
          ...commitFields,
          // D-157 P1 slice 4 — every `'awaiting_approval'` anchor carries the
          // already-durable checkpoint pointer. `ask_id` is optional on the
          // base append and arrives only after the post-anchor ask succeeds;
          // the boot sweep reconciles a checkpoint-only anchor.
          ...(checkpointId !== undefined ? { checkpoint_id: checkpointId } : {}),
          ...(askId !== undefined ? { ask_id: askId } : {}),
          // D-181 §12 — long-op display category (failed / killed runs only).
          ...(heavyOpErrorCategory !== undefined
            ? { error_category: heavyOpErrorCategory }
            : {}),
        });
        await deps.auditLog.append(entry);
        auditAnchorWritten = true;
        if (
          entry.commit_status === 'awaiting_approval'
          && checkpointId !== undefined
          && result.awaiting_approval !== undefined
          && result.awaiting_approval.preapproval_nested_wait === undefined
          && deps.gatedActionStore !== undefined
        ) {
          try {
            const held = await deps.gatedActionStore.createHeld({
              ...(result.awaiting_approval.resource_review ? { resource_review: result.awaiting_approval.resource_review } : {}),
              run_id,
              recipe_id: recipe.recipe_id,
              gated_step_id: result.awaiting_approval.gated_step_id,
              checkpoint_id: checkpointId,
              ...(gatedActionSegmentPredecessorRef !== undefined
                ? {
                    predecessor_action_ref:
                      gatedActionSegmentPredecessorRef,
                  }
                : {}),
              ...(result.awaiting_approval.ingredient_slug !== undefined
                ? { ingredient_slug: result.awaiting_approval.ingredient_slug }
                : {}),
              ...(result.awaiting_approval.operation_id !== undefined
                ? { operation_id: result.awaiting_approval.operation_id }
                : {}),
              ...(result.awaiting_approval.connection_name !== undefined
                ? { connection_name: result.awaiting_approval.connection_name }
                : {}),
              ...(result.awaiting_approval.egress_bound !== undefined
                ? { approved_bound: result.awaiting_approval.egress_bound }
                : {}),
              ...(heldActionSettlementMode !== undefined
                ? { settlement_mode: heldActionSettlementMode }
                : {}),
            });
            heldActionReceiptRef = held.action_ref;
          } catch (error) {
            console.warn(
              `[execute-handler] failed to create gated action receipt for run ${run_id}: `
                + (error instanceof Error ? error.message : String(error)),
            );
          }
          if (
            heldActionReceiptRef !== undefined
            && pendingForeachSegmentSettlement !== undefined
          ) {
            // Load-bearing ordering: the next segment is now durable, so the
            // preceding receipt can close without risking a crash that loses
            // both the completed result and the newly pending operation. A
            // failed settlement stops ask delivery; boot recovery will mark an
            // interrupted predecessor in doubt before surfacing this hold.
            try {
              await settleCompletedGatedStep(
                deps.gatedActionStore,
                pendingForeachSegmentSettlement.action_ref,
                pendingForeachSegmentSettlement.step,
                internal.resume_from?.egress_bound !== undefined
                  ? (chunkedUploadsByStep.get(
                      pendingForeachSegmentSettlement.step.id,
                    ) ?? []).slice(0, 1)
                  : chunkedUploadsByStep.get(
                      pendingForeachSegmentSettlement.step.id,
                    ) ?? [],
                {
                  start_index: pendingForeachSegmentSettlement.start_index,
                  end_index: pendingForeachSegmentSettlement.end_index,
                },
              );
            } catch (error) {
              // Preserve liveness when exact projection failed but the receipt
              // store recovered: close the previous segment conservatively,
              // then the already-durable next hold may still be surfaced. If
              // this fallback also cannot verify a terminal row, it throws and
              // the ask remains hidden for boot recovery.
              await finishResumedGatedActionReceipt(
                deps.gatedActionStore,
                pendingForeachSegmentSettlement.action_ref,
                {
                  status: 'in_doubt',
                  status_message: 'The items before this one are finished, but Recued could not record how they ended. Check Logs before you try again.',
                  result: {
                    reason: 'foreach_segment_settlement_failed',
                    error: error instanceof Error ? error.message : String(error),
                  },
                  observed: { items: 1, succeeded: 0, failed: 0 },
                },
              );
            }
            pendingForeachSegmentSettlement = undefined;
          }
        }
        // D-157 Part C — the awaiting anchor is now durable, so
        // `findLiveHeldTwin` will see it: a concurrent follower of this
        // leader can safely collapse. (Settled `status: 'durable'` in the outer
        // `finally`; any earlier-exit path leaves this false → `status: 'failed'`,
        // so the follower re-attempts rather than reporting a phantom hold.)
        // D-234 § 234.4 — the peer hold's own post-anchor step. Same boundary,
        // same reason: the question may only leave once the hold that will catch
        // its answer is durable.
        if (entry.commit_status === 'awaiting_peer') {
          const publish = async () => {
            // D-410 ruling 16, part 5c-2 — a colleague's ask, recorded before the anchor, is emailed only now that the
            // hold its answer continues is durable. Best effort: the sweep tries again what this could not send.
            if (result.awaiting_peer?.person !== undefined) {
              if (heldPersonAskId !== undefined && deps.deliverOwnerCheckPersonAsk !== undefined) {
                try { await deps.deliverOwnerCheckPersonAsk(heldPersonAskId); } catch (error) {
                  console.warn(`[owner-check-person] emailing ask ${heldPersonAskId} failed; the sweep tries again: `
                    + (error instanceof Error ? error.message : String(error)));
                }
              }
              return;
            }
            // The peer conversation the resumed approval handed its call to, when it did.
            const handoffRef = result.awaiting_peer?.exchange_ref;
            const delivery = await deliverPeerAskAfterAnchor?.() ?? {
              kind: 'in_doubt' as const,
              status_message: 'The question is kept, but it could not be sent yet.',
              result: {
                exchange_ref: result.awaiting_peer?.exchange_ref ?? '',
                status: 'in_doubt',
                reason: 'peer_delivery_not_available',
              },
          };
          if (stagedPeerAsk !== undefined) {
            // The journal worker owns receipt settlement. In particular an
            // unconfirmed transport remains dispatching + retryable instead of
            // being frozen `in_doubt` while the exact send plan still exists.
            resumedPeerActionPending = false;
            if (delivery.kind === 'failed') {
              const terminal = await deps.auditLog!.get(entry.run_id);
              if (terminal?.commit_status !== 'failed') {
                throw new Error('peer refusal did not retain its terminal run anchor');
              }
              entry = terminal;
              pauseFailureError = terminal.errors?.[0];
              checkpointId = undefined;
            }
          } else if (resumedPeerActionPending && handoffRef !== undefined) {
            await updateGatedActionReceipt(
              deps.gatedActionStore,
              internal.gated_action_ref,
              (actions, ref) => actions.finish(ref, {
                status: delivery.kind,
                status_message: delivery.status_message,
                result: delivery.result,
                observed: {
                  items: 1,
                  succeeded: 0,
                  failed: delivery.kind === 'failed' ? 1 : 0,
                  ...(delivery.kind === 'dispatched' ? { dispatched: 1 } : {}),
                },
                ...(delivery.kind === 'dispatched'
                  ? {
                      handoff: {
                        kind: 'peer_exchange' as const,
                        ref: handoffRef,
                      },
                    }
                  : {}),
              }),
            );
            resumedPeerActionPending = false;
          }
          };
          if (internal.preapproval_run && checkpointId) await deps.preapprovalRuntime!.publishCheckpoint(internal.preapproval_run, checkpointId, publish);
          else await publish();
        }
        if (entry.commit_status === 'awaiting_approval') {
          heldActionDurable = true;
          const publish = async () => {
            // The durable anchor is the authorization boundary. Only now may an
            // actionable ask (or batch membership) be created. Persist the ask
            // pointer as a follow-up best-effort rewrite; if that rewrite fails,
            // the already-durable checkpoint + anchor remain safely resumable and
            // the boot sweep can reconcile the missing pointer.
            await raisePreflightAskAfterAnchor?.();
            if (heldActionReceiptRef !== undefined && askId !== undefined) {
              await updateGatedActionReceipt(
                deps.gatedActionStore,
                heldActionReceiptRef,
                (actions, ref) => actions.linkApproval(
                  ref,
                  heldApprovalRef ?? ref,
                  askId,
                ),
              );
            }
            if (askId !== undefined) {
              const entryWithAsk = { ...entry, ask_id: askId };
              try {
                await deps.auditLog!.append(entryWithAsk);
                entry = entryWithAsk;
              } catch (askPointerError) {
                const degraded = markResultDegraded('audit_unwritten');
                logRunObservabilityWriteFailure({
                  run_id,
                  failed_write: 'audit_append',
                  degraded: 'audit_unwritten',
                  all_degraded: degraded,
                  error: askPointerError,
                });
              }
            }
          };
          if (!result.awaiting_approval?.preapproval_nested_wait) {
            if (internal.preapproval_run && checkpointId) await deps.preapprovalRuntime!.publishCheckpoint(internal.preapproval_run, checkpointId, publish);
            else await publish();
          }
        }
        // D-121 Phase 6 — memory event for the audit row.
        emitMemoryAudit(deps.eventBus, entry.run_id);
        // The recipe_insight is created the first time we see this
        // recipe-shape hash; emit even on subsequent runs (small,
        // cheap signal — the UI can dedupe on the surrogate id).
        if (recipe_insight_id !== undefined) {
          emitMemoryInsight(deps.eventBus, String(recipe_insight_id));
        }

        // D-120 Phase 3 — persist the buffered link emissions onto
        // the same audit row's `run_id`. Skipped silently when
        // disabled (no DB, opt-out, or empty buffer); the run-time
        // gates above already returned an undefined `linkSink` so
        // `link_buffer` stays empty in that case.
        if (
          deps.db !== undefined &&
          pre_run_id !== undefined &&
          recipe_insight_id !== undefined &&
          link_buffer.length > 0
        ) {
          try {
            const inserted = insertLinks(
              deps.db,
              {
                memory_id: pre_run_id,
                recipe_insight_id,
                // D-161 P1 — propagate this run's origin onto every
                // emitted link (I-6). A recipe run dispatched by an MCP
                // agent / Reception carries that actor; sync / housekeeping
                // / legacy no-source runs resolve to SYSTEM_ORIGIN.
                origin: originProvenanceFromOptionalSource(executionSource),
              },
              link_buffer,
            );
            // D-121 Phase 6 — single memory.link event covers the bulk
            // insert; ID is the audit row's run_id (= memory_id) so
            // viewers can fetch all links for that run on demand.
            if (inserted > 0) emitMemoryLink(deps.eventBus, pre_run_id);
          } catch (e) {
            const degraded = markResultDegraded('provenance_incomplete');
            logRunObservabilityWriteFailure({
              run_id,
              failed_write: 'provenance_links',
              degraded: 'provenance_incomplete',
              all_degraded: degraded,
              error: e,
            });
            try {
              await deps.auditLog.append({ ...entry, degraded });
              emitMemoryAudit(deps.eventBus, entry.run_id);
            } catch (markerError) {
              logRunObservabilityWriteFailure({
                run_id,
                failed_write: 'audit_degraded_marker',
                degraded: 'provenance_incomplete',
                all_degraded: degraded,
                error: markerError,
              });
            }
          }
        }
      } catch (e) {
        const degraded = markResultDegraded('audit_unwritten');
        logRunObservabilityWriteFailure({
          run_id,
          failed_write: 'audit_append',
          degraded: 'audit_unwritten',
          all_degraded: degraded,
          error: e,
        });
        if (result.awaiting_peer !== undefined
          && stagedPeerAsk !== undefined
          && auditAnchorWritten) {
          // Delivery/refusal recovery owns this still-durable journal. Do not
          // let the generic tail freeze its dispatching receipt in_doubt; make
          // the caller retry while boot/periodic recovery retains the same plan.
          resumedPeerActionPending = false;
          peerDeliveryTerminalizationError = e;
        }
        if (
          result.awaiting_approval !== undefined
          && checkpointId !== undefined
          && !auditAnchorWritten
        ) {
          // A checkpoint without its awaiting anchor is not a valid hold. The
          // ask has deliberately not been raised yet, so rollback is confined
          // to the checkpoint and the caller receives a terminal failure.
          const orphanedCheckpointId = checkpointId;
          checkpointId = undefined;
          askId = undefined;
          resumablePause = false;
          heldActionDurable = false;
          pauseFailureError = buildPauseFailureError(
            recipe.recipe_id,
            result.awaiting_approval.gated_step_id,
            'CHECKPOINT_WRITE_FAILED',
            `preflight gate fired but its awaiting audit anchor could not be persisted (${
              e instanceof Error ? e.message : String(e)
            }) — run cannot be resumed; re-run from scratch`,
          );
          try {
            await deps.checkpointStore?.delete(orphanedCheckpointId);
          } catch (cleanupError) {
            console.warn(
              `[execute-handler] failed to delete checkpoint ${orphanedCheckpointId} after awaiting anchor write failure: `
                + (cleanupError instanceof Error ? cleanupError.message : String(cleanupError)),
            );
          }
        }
        if (
          result.awaiting_peer !== undefined
          && checkpointId !== undefined
          && !auditAnchorWritten
        ) {
          const unsentCheckpointId = checkpointId;
          checkpointId = undefined;
          peerHoldPersistenceError = e;
          // D-410 ruling 16, part 5c — and a colleague's ask recorded for it: no hold, nothing for them to answer.
          if (result.awaiting_peer.person !== undefined) {
            try { deps.ownerCheckPersonAsks?.cancelForCheckpoint(unsentCheckpointId); } catch { /* it expires */ }
          }
          try {
            await deps.checkpointStore?.delete(unsentCheckpointId);
          } catch (cleanupError) {
            console.warn(
              `[peer-ask] failed to delete unsent checkpoint ${unsentCheckpointId} after awaiting-peer anchor write failure: `
                + (cleanupError instanceof Error ? cleanupError.message : String(cleanupError)),
            );
          }
        }
      }
    }

    if (peerHoldPersistenceError !== undefined) {
      throw peerHoldPersistenceError;
    }
    if (peerDeliveryTerminalizationError !== undefined) {
      throw peerDeliveryTerminalizationError;
    }
    // D-121 Phase 6 — execution `complete` (or `error` when the
    // result captured engine errors). Skipped runs (trigger gate
    // short-circuit) emit nothing — same convention as audit log.
    //
    // D-157 P1 slice 4 — a successfully paused run (checkpoint
    // wrote) is neither complete nor a genuine error; the run-anchor
    // `'awaiting_approval'` audit row is the authoritative status
    // surface (emitted via the `memory.audit` event below). Sending
    // an `'error'` event here would render in paired clients as
    // "your recipe failed" — misleading. The execution-lifecycle op
    // union stays its closed `start | progress | complete | error`
    // set; widening it to carry `'awaiting_approval'` is the
    // downstream notification-block server-wiring slice's concern.
    //
    // A paused run that DOWNGRADED to terminal failure (no
    // checkpoint store, or checkpoint write failed —
    // `pauseFailureError !== undefined`) emits `'error'` like any
    // other terminal failure.
    // D-234 § 234.4 — AND A PEER HOLD IS DURABLY PAUSED TOO. It was not in this
    // expression, so every consequence below fired on a run that was alive and
    // checkpointed: paired clients got `op: 'error'` ("your recipe failed"), the
    // warehouse bus got `outcome: 'failed'` — a run-outcome TRIGGER, so recipes
    // watching for failure fired on a hold — the torn-saga detector ran, and the
    // response carried a bare `success: false` with empty errors and no marker at
    // all. The run anchor said `awaiting_peer` the whole time, so the audit row
    // and the event bus disagreed about the same run.
    //
    // ⚠ WHY NO TEST CAUGHT IT: `d-234-peer-hold-anchor.test.ts` proves the anchor
    // rule by MIRRORING the host's status expression rather than driving it (it
    // says so), so the sweep `commits.ts` warned `awaiting_peer` would oblige —
    // *"adding it obliges a sweep of every `awaiting_approval` consumer; that is
    // the intended cost"* — reached the anchor and stopped one expression short.
    //
    // ⛔ THE MARKER STAYS DISCRIMINATED WHILE THE PREDICATE MERGES, and that split
    // is the whole point. "Is the run held?" is one question (this predicate);
    // "held for whose answer?" is a different one the caller must still be able to
    // ask, because the owner cannot resolve a peer hold. Computing both from one
    // expression is what stops them drifting into disagreement.
    //
    // ⚠ APPROVAL WINS WHEN BOTH ARE SET — the same precedence the anchor takes
    // (`d-234-peer-hold-anchor`: *"the approval branch is the one with a local ask
    // to pair, so resolving to the peer status would strand that ask"*). The peer
    // pause block at § 234.4 above is itself skipped when `awaiting_approval` is
    // set, so only the approval checkpoint exists in that case.
    if (resumedPeerActionPending) {
      await updateGatedActionReceipt(
        deps.gatedActionStore,
        internal.gated_action_ref,
        (actions, ref) => actions.finish(ref, {
          status: 'in_doubt',
          status_message: 'Recued cannot tell whether the question reached the other server. Check Logs before you try again.',
          result: {
            status: 'in_doubt',
            ...(pauseFailureError !== undefined ? { error: pauseFailureError } : {}),
          },
          observed: { items: 1, succeeded: 0, failed: 0 },
        }),
      );
      resumedPeerActionPending = false;
    }
    // D-201 Slice 10AG (10AE findings 4 and 10) — a held try again that paused
    // at a gate whose ask could not be written (`CHECKPOINT_WRITE_FAILED`)
    // failed there: held again from that gate, what went through standing in,
    // or, its approved step not yet run, as it stood. The report above fires
    // only for a run that did not pause, so the held row stood as it was: the
    // next try again ran those steps twice, and the run's temp files and
    // pre-approvals went.
    if (approvedStepId !== undefined
      && internal.onFailedAfterApproval !== undefined
      && runTermination === undefined
      && pauseFailureError !== undefined
      && (result.awaiting_approval !== undefined || result.awaiting_peer !== undefined)) {
      const failure: ApprovedRunFailure = failureAfterApproval(
        classifyThisStop(),
        [pauseFailureError],
        approvedStepId,
        restartLedger?.serialize(),
        isApprovedLoop(recipe.steps, approvedStepId),
      ) ?? { unasked: true, value: undefined, later: [] };
      try {
        if (internal.onFailedAfterApproval(failure) === true) keptForNextStart = true;
      } catch {
        // The resumer's own record of the failure; the run's stays as written below.
      }
    }
    const durablePauseMarker: { awaiting_approval: true } | { awaiting_peer: true } | undefined =
      runTermination !== undefined || pauseFailureError !== undefined
        ? undefined
        : result.awaiting_approval !== undefined
          ? { awaiting_approval: true }
          : result.awaiting_peer !== undefined
            ? { awaiting_peer: true }
            : undefined;
    const isDurablyPaused = durablePauseMarker !== undefined;
    if (isDurablyPaused) resumedChatCall?.hold();
    // D-427 §3.5 — where the import ran, so an approval before or after it makes no difference.
    if (origin_trigger_id !== undefined) {
      const shortfall = result.steps.map((step) => importShortfallOf(step.result)).find((left_out) => left_out !== undefined);
      const event = request.context?.event as { payload?: { record?: { filename?: unknown } } } | undefined;
      if (shortfall !== undefined) deps.onImportShortfall?.(origin_trigger_id, event?.payload?.record?.filename, shortfall, result.success);
    }
    // D-409 slice 3 — a run the owner started, or the owner's automation ran, held for the owner's approval: its
    // answer and outcome teach its recipe's rule (`noteRecipeChainHeldRun`).
    if (durablePauseMarker !== undefined && 'awaiting_approval' in durablePauseMarker && chainRecipe !== undefined) {
      noteRecipeChainHeldRun(deps.chainEvidence, {
        run_id, recipe: { recipe_id: recipe.recipe_id, started: chainRecipe }, name: recipe.metadata?.name ?? recipe.recipe_id,
        at: (deps.now ?? Date.now)(),
      });
    }
    if (!result.trigger_skipped && !isDurablyPaused) {
      const terminalSuccess = result.success && !pauseFailureError;
      // D-410 ruling 23, step 23a — the run's exit, and why: kept when something of the owner's decided it, and carried
      // by its run-outcome event below.
      const exitError = pauseFailureError ?? result.errors[0];
      const exitReason = endRun(deps.runDecisions, {
        run_id, recipe_id: recipe.recipe_id, dish_id, ran: terminalSuccess,
        failedStepId: terminalSuccess ? null : exitError?.source?.step_id ?? null,
      });
      // D-410 ruling 23, step 23c — and its knot's end, before its outcome starts the next: its workflow is checked.
      void deps.workflowStates?.knotEnded(run_id, exitReason);
      emitExecution(deps.eventBus, {
        recipe_id: recipe.recipe_id,
        run_id: lifecycle_run_id,
        op: terminalSuccess ? 'complete' : 'error',
        // The SAME value the anchor decision used, so a listener can never
        // disagree with what was actually recorded.
        audit_exempt: auditExemptRender,
      });
      // D-419 §5.13 — a schedule's late run (`request.backfill`) is its automation's run like any other; one of a pass over old
      // records is not, and nor is an import's.
      if (terminalSuccess && !auditExemptRender && typeof dish_id === 'string'
        && recipe.run_mode !== 'backfill' && (request.trigger_source !== 'backfill' || request.backfill !== undefined)) {
        deps.runShown?.goals?.(dish_id, result.output.render, Date.now());
      }
      // D-179 P4 — run-outcome trigger source. Backfill runs are
      // suppressed (D-120 precedent — cursor loops must not fan out
      // per-iteration handler fires); the origin trigger id rides the
      // payload so the dispatcher can break direct self-loops.
      if (deriveRunMode(recipe.run_mode, request.trigger_source) !== 'backfill') {
        const firstError = pauseFailureError ?? result.errors[0];
        // The minted `run_id` (the paused anchor's on resumes), NOT
        // `lifecycle_run_id` — the latter degrades to a synthetic
        // `inflight:…` id when provenance is off / db absent, which
        // handlers couldn't join back to the audit row (codex fold).
        emitRunOutcome(deps.warehouseBus, {
          recipe_id: recipe.recipe_id,
          dish_id,
          run_id,
          outcome: terminalSuccess ? 'completed' : 'failed',
          at: Date.now(),
          duration_ms: result.duration_ms,
          ...(terminalSuccess || !firstError ? {} : { error: firstError.message }),
          ...(origin_trigger_id !== undefined ? { origin_trigger_id } : {}),
          reason: exitReason,
          // D-410 ruling 23, step 23b — the workflow it is a knot of, which the knot it starts joins.
          workflow: workflowOfRun(deps.workflows, run_id),
          ...keptStartingEmail(),
        });
      }
    }

    // R2 step 6 (write-saga) — torn-saga detection + disclosure. A run
    // that terminal-failed (the 'error' branch above — NOT a durable
    // pause, which is a waiting state, and NOT a trigger skip) is
    // checked against its own commit log: did any catalog WRITE land
    // before it died? If so the run is a torn cross-system saga
    // ("B created, A-delete failed") and the user gets ONE
    // `notification.ask` (kind `gateway.saga`) disclosing the landed
    // writes, with an `undo` option for each write whose inverse the
    // catalog itself declares (`deriveCompensation` — create→delete
    // only; never inferred). The undo dispatches LATER, on the user's
    // answer, as a fresh gated run — nothing here acts on the world.
    //
    // Requires the commit substrate (runIdentity + commitStore — no
    // commits, nothing to detect against) and the notifier. Best-effort
    // AFTER the audit anchor write: a detection/raise failure leaves
    // the torn state visible in the commit log but unsurfaced (logged;
    // a boot re-sweep for unsurfaced torn runs is a noted follow-on).
    // A resumed run re-enters under the SAME run_id (the paused
    // anchor's), so pause→approve→resume→fail still sees every commit
    // of the whole logical run here.
    //
    // One-ask-per-torn-run holds by reachability, not by a durable
    // suppression row: a logical run reaches this hook a second time
    // only by re-entering `handleExecute` under the same `run_id`, and
    // both internal channels guard that — `PreflightResumer.decide`
    // skips terminal anchors (an answer replay after the failure never
    // re-runs), and the saga dispatcher's at-entry anchor check skips
    // any existing compensation run. A wire caller cannot name a
    // `run_id` at all (`InternalExecuteOverrides`). If a future host
    // path re-dispatches terminal run ids, add an asked-run suppression
    // here rather than relaxing those guards.
    if (
      !result.trigger_skipped
      && !isDurablyPaused
      && !(result.success && pauseFailureError === undefined)
      && deps.sagaNotifier !== undefined
      && deps.commitStore !== undefined
      && runIdentity !== undefined
    ) {
      try {
        const commits = await deps.commitStore.listByRun(run_id);
        const saga = detectTornSaga({
          run_id,
          recipe_id: recipe.recipe_id,
          recipe_title: recipe.metadata?.name?.trim() || undefined,
          commits,
          getManifest: (slug) =>
            deps.executorConfig.manifests.get(slug) ?? undefined,
        });
        if (saga !== null) {
          // ⛔ SHARED WITH THE BOOT SWEEP (`saga-plans.ts`), not inlined. The
          // rule for which landed writes may derive an undo now has a second
          // caller, and two copies of it drift into offering an undo one site
          // would refuse.
          const plans = deriveSagaPlans(saga, (slug) =>
            deps.executorConfig.manifests.get(slug) ?? undefined);
          await raiseSagaAsk(deps.sagaNotifier, saga, plans);
        }
      } catch (e) {
        console.warn(
          `[execute-handler] torn-saga detection/raise failed for run ${run_id}: `
            + (e instanceof Error ? e.message : String(e)),
        );
      }
    }

    // ⛔ "APPROVE IT FROM THE BELL" TO AN OWNER WHO ASKED BY EMAIL. The held
    // message names the app only, and an email chat answered "You can review
    // and approve it from the bell icon at the top of the Recued app" while the
    // approval email sat in the owner's inbox (live, 2026-10-18). Where the ask
    // went is the ask's own record, read once it is raised. Best effort: a
    // failed read names nowhere else.
    let approvalChannels: readonly string[] | undefined;
    if (durablePauseMarker !== undefined && 'awaiting_approval' in durablePauseMarker
      && askId !== undefined && deps.approvalAskChannels !== undefined) {
      try {
        approvalChannels = await deps.approvalAskChannels(askId);
      } catch {
        approvalChannels = undefined;
      }
    }

    // D-321 P2 / C2 — what a failed step needed and did not have: a program, or a
    // connection to set up or reconnect. The owner's own runs only, as the
    // connection names in it are theirs (ruling 12); the agent projection drops it.
    // D-346 follow-up (2026-11-08) — and the owner's own unattended runs (a schedule or an
    // auto-run under no contract), whose failure notice says how to fix it
    // (`automation-failure-reporter.ts`). Never a webhook's or a contract's run: their
    // caller is not the owner.
    const ownerAutomation = executionSource !== undefined
      && (executionSource.channel === 'schedule' || executionSource.channel === 'reactive')
      && executionSourceContractId(executionSource) === undefined;
    // D-410 slice 1c — the items a `foreach` refused at their record reach no error, and the run still succeeds: each
    // is a need too, with its record (§8, §17.1).
    const refusedItems = deriveRunYield(result.steps).refusals ?? [];
    // 2026-12-24 — and so do the items a loop could not run: a program switched off for the owner failed every one of
    // them, and the run said it completed.
    const itemErrors = failedItemErrors(result.steps);
    const runNeeds = (connectionChoiceOwner || ownerAutomation)
      && (result.errors.length > 0 || refusedItems.length > 0 || itemErrors.length > 0)
      ? runNeedsOf({
        errors: result.errors,
        ...(itemErrors.length > 0 ? { itemErrors } : {}),
        ...(refusedItems.length > 0 ? { refusals: refusedItems } : {}),
        recipe,
        slots: runSlots,
        used: withFollowedCalls(connectionsUsed, followedCalls),
        bindings: runBindings,
        packOfCatalog: (catalog) => installedPackOf(runPackOps, catalog),
        signInOf: slotSignIn,
        packNameOf,
        ...(deps.recordsStore !== undefined
          ? { switchedOffToo: (ingredient_id: string, operation_id: string) => ownerSwitchesOffInRun(
              { records: deps.recordsStore!, manifest: (slug) => deps.executorConfig.manifests.get(slug),
                ...(deps.contractScan !== undefined ? { scan: deps.contractScan } : {}) },
              recipe, new Set(leftOutBy(recipe, request.config ?? {})), ingredient_id, operation_id) }
          : {}),
        // D-402 slice H3c — "Use this browser instead", on the dish whose settings the run used.
        browsers: {
          ...(() => {
            const dish_id = boundDish?.dish_id ?? deps.dishStore?.listByRecipe(recipe.recipe_id).find((dish) => dish.is_default)?.dish_id;
            return dish_id !== undefined ? { dish_id } : {};
          })(),
          named: new Set(browserStepNeeds(recipe, request.config ?? {}).map((need) => need.browser_id)),
          connected: () => (deps.executorConfig.bridgeDispatcherRef?.()?.listBrowsers?.() ?? [])
            .filter((browser) => browser.online).map(({ browser_id, name }) => ({ browser_id, name })),
        },
      })
      : [];

    if (result.success && pauseFailureError === undefined && result.measures !== undefined) internal.on_measures?.(result.measures);
    if (result.success && pauseFailureError === undefined && result.import_part !== undefined) {
      internal.import_part?.sink(result.import_part);
    }
    let signInMail: SignInMailFound | undefined;
    if (broughtByMail !== undefined) {
      try {
        const ingredientOf = new Map(recipe.steps.map((step) => [step.id, (step as { ingredient?: string }).ingredient]));
        for (const [id, value] of Object.entries(stores.step as Record<string, unknown>)) {
          broughtByMail.push(...broughtByStep(ingredientOf.get(id), value));
        }
        signInMail = signInMailPassedOn(broughtByMail, result.output);
      } catch { /* A line beside an answer never fails the run that gave it. */ }
    }
    const response = stampExecuteResponseStandingDish(stampExecuteResponseAuditRun({
      recipe_id: result.recipe_id,
      recipe_hash: result.recipe_hash,
      // D-157 P1 slice 4 — a pause-downgrade surfaces `success: false`
      // with the substituted error; the engine's `success: false` on
      // a durable pause is faithful (the run didn't complete) and
      // the response leaves it at that.
      success: result.success && pauseFailureError === undefined,
      // D-display-mode P4 — the server's own answer, so a display never has to
      // re-derive it. Computed above and used to skip the anchor; reporting the
      // SAME value keeps the two from ever disagreeing.
      audit_exempt: auditExemptRender,
      output: outputForExecutionSource(
        result.output,
        request.execution_source,
        request.contract_snapshot,
      ),
      // ⚠ An ENUMERATING copier: a field added to `StepLog` reaches no client
      // until it is listed HERE. `result` is omitted on purpose (it can be
      // megabytes); everything else a surface needs must be named.
      steps: result.steps.map((s) => ({
        id: s.id,
        type: s.type,
        skipped: s.skipped,
        duration_ms: s.duration_ms,
        error: s.error,
        ...(s.foreach === undefined ? {} : { foreach: s.foreach }),
        ...((connectionChoiceOwner || ownerAutomation) && s.failed_channels?.length ? { failed_channels: s.failed_channels } : {}),
        ...(s.stopped === true ? { stopped: true as const } : {}),
      })),
      errors: pauseFailureError ? [pauseFailureError] : result.errors,
      duration_ms: result.duration_ms,
      ...(result.degraded && result.degraded.length > 0 ? { degraded: result.degraded } : {}),
      ...(result.trigger_skipped ? { trigger_skipped: true } : {}),
      ...(result.stopped !== undefined ? { stopped: result.stopped } : {}),
      ...(result.next_run_at !== undefined ? { next_run_at: result.next_run_at } : {}),
      // D-157 — surface the durable pause as a first-class marker so callers
      // (esp. the chat tool-loop) can tell the model the action is queued for
      // approval, not silently failed. Only when the pause is durable (the
      // checkpoint was written); a downgraded pause stays a terminal failure.
      // D-234 § 234.4 — and WHICH hold it is, from the one expression that
      // decided the run was paused at all, so the flag and the predicate cannot
      // disagree about the same run.
      ...(durablePauseMarker ?? {}),
      // D-410 ruling 22, slice 1d — a colleague's yes it waits for: the chat says whose, never that it failed.
      ...(durablePauseMarker !== undefined && 'awaiting_peer' in durablePauseMarker && heldPersonWait !== undefined
        ? { waiting_for_colleague: heldPersonWait } : {}),
      ...(result.awaiting_approval !== undefined
        && durablePauseMarker !== undefined
        && heldActionReceiptRef !== undefined
        ? { action_ref: heldActionReceiptRef }
        : {}),
      ...(approvalChannels !== undefined && approvalChannels.length > 0
        ? { approval_channels: [...approvalChannels] }
        : {}),
      // D-232 § 19.3 — the exchange receipt, and NOTE WHERE IT IS: inside the
      // enumerating copier the comment above warns about. The engine derived
      // this so no recipe could forget it; naming it here is what stops the
      // HOST forgetting it on the recipe's behalf, which is exactly what
      // happened between the fire point shipping and this line existing.
      ...(result.exchange_ack !== undefined ? { exchange_ack: result.exchange_ack } : {}),
      // D-341 slice A — what the conversation's switch let through without asking.
      ...(requestPassWrites > 0 ? { request_pass_writes: requestPassWrites } : {}),
      // D-402 slice F5 (§7.10) — every write that ran without asking, by what let it through.
      ...((): { let_through?: import('@recued/contracts').RunLetThrough } => { const record = letThrough.result(); return record !== undefined ? { let_through: record } : {}; })(),
      // D-423 P3a — a code or a link that an email brought into this run is in this answer.
      ...(signInMail !== undefined ? { sign_in_mail: { kind: signInMail.kind, asks_with: toldOfSignInMail?.asksWith?.(signInMail.from) } } : {}),
      // D-232 § 30 — the PEER's verdict, named here for the reason the line
      // above documents: this is the enumerating copier, and a field it does not
      // list reaches no client. The asker's own tool result is the one place a
      // caller learns their correspondent cannot reply without going to look.
      ...(result.exchange_peer_ack !== undefined
        ? { exchange_peer_ack: result.exchange_peer_ack }
        : {}),
      // D-192 Slice 6b — surface an ambiguous-container create as a first-class
      // marker (the D-158 pick ask was raised; the create re-runs off the pick)
      // so the chat tool-loop tells the model the create is queued behind a
      // choice instead of retrying the bare `success: false`. Carries the choice
      // set (+ `ask_id` when raised) for a UI's own picker.
      ...(containerPickRequired ? { container_pick_required: containerPickRequired } : {}),
      // D-192 Slice 6c — the create-plan confirm marker (one ask enumerating the
      // container create(s) + the pending write; on approval both run).
      ...(createPlanRequired ? { create_plan_required: createPlanRequired } : {}),
      // D-181 § 9 — surface an OWNER-initiated termination (kill / cancel-in-
      // queue, consumed above as `runTermination`) so the agent-facing
      // projection renders a "the user cancelled this" tool result instead of
      // mistaking the resulting `success: false` for a retryable failure.
      // Unset on success / pause / ordinary failure.
      ...(runTermination ? { run_terminated: runTermination } : {}),
      // D-182 §10 step 8 / R1 — pre-run warnings for canonical reads that
      // returned an empty result because their convention's provider is not
      // connected (the recipe ran on empty data). Present only when ≥1 fired.
      ...(runnabilityWarnings.length > 0 ? { runnability_warnings: runnabilityWarnings } : {}),
      ...(runNeeds.length > 0 ? { run_needs: runNeeds } : {}),
    }, auditAnchorWritten ? run_id : undefined), boundDish?.dish_id);
    if (runningTwinLeader) {
      deps.inFlightRegistry!.settleRunningTwin(run_id, {
        status: 'completed',
        response,
      });
      runningTwinSettled = true;
    }
    // D-402 slice A1 — how the call ended, and its steps' results, for the request's plan. The
    // response leaves `result` out (it can be megabytes); the plan keeps it, bounded.
    try {
      const error = response.errors[0] as ExecutionResult['errors'][number] | undefined;
      const failed = error?.code;
      const browserFailure = error?.source?.ingredient_slug === 'dom-act'
        ? readBrowserFailure({ code: failed, browser_failure: { slug: 'dom-act', details: error.details } }) : undefined;
      flowRecorder.finishCall(run_id, {
        outcome: response.success ? 'done' : durablePauseMarker !== undefined ? 'held' : 'failed',
        ...(typeof failed === 'string' ? { error_code: failed } : {}),
        ...(browserFailure?.slug === 'dom-act' ? { browser_failure: browserFailure.details } : {}),
        steps: result.steps.map((step) => ({ id: step.id, result: step.result })),
      });
    } catch { /* the plan is a record; it never fails a run */ }
    return response;
  } catch (e) {
    if (runningTwinLeader && !runningTwinSettled) {
      deps.inFlightRegistry!.settleRunningTwin(run_id, { status: 'failed', error: e });
      runningTwinSettled = true;
    }
    try {
      const code = (e as { code?: unknown } | null)?.code;
      flowRecorder.finishCall(run_id, { outcome: 'failed', ...(typeof code === 'string' ? { error_code: code } : {}) });
    } catch { /* the plan is a record; it never fails a run */ }
    // Preserve already-coded errors (shouldn't happen from the engine,
    // but keeps the abstraction honest if a deeper layer ever throws one).
    emitExecution(deps.eventBus, {
      recipe_id: recipe.recipe_id,
      run_id: lifecycle_run_id,
      op: 'error',
    });
    if (e instanceof RpcError) throw e;
    throw new RpcError(
      'execution_error',
      e instanceof Error ? e.message : String(e),
      500,
    );
  } finally {
    // The late-result sink closes terminal calls. Until its result is saved,
    // an abandoned resume must remain visible as unconfirmed, never "held".
    resumedChatCall?.interrupt();
    if (runningTwinLeader && !runningTwinSettled) {
      deps.inFlightRegistry!.settleRunningTwin(run_id, {
        status: 'failed',
        error: new Error('execution ended before producing a response'),
      });
      runningTwinSettled = true;
    }
    // D-157 Part C — settle this run's in-flight hold claim (if it led one),
    // releasing any concurrent follower awaiting the outcome. `status:
    // 'durable'` iff the awaiting anchor was written (so the follower
    // collapses); otherwise `status: 'failed'` — the hold did NOT
    // materialise (checkpoint-store error, an early-exit, or a throw), so the
    // follower re-attempts rather than reporting a phantom hold. A no-op when
    // this run never led (the common, uncontended path). `settle` is
    // idempotent + always removes the registry slot.
    heldClaim?.settle(
      heldActionDurable
        ? { status: 'durable', run_id }
        : { status: 'failed' },
    );
    // D-181 slice 4 — drop this run from the live active-list (idempotent;
    // also clears any unconsumed termination marker). The run's heavy-call
    // slots already released on settle via the governor's `finally`.
    if (registerLiveRun) deps.inFlightRegistry!.completeRun(run_id);
    const releaseRunResources = (): void => {
      // Its stdio children, websockets and SSE streams. Also on a resumable
      // pause: the resumed run builds a handler, and opens sessions, of its own.
      runSessions.abort();
      recordsExecutionLease?.release();
      // D-316 amendment — drop the run's known-value matcher (~7 MB at 10k
      // contacts). Also on a resumable pause: the resumed run builds a fresh one,
      // which then sees the contacts added while it waited.
      deps.executorConfig?.piiKnownValuesRuns?.release(run_id);
      // D-185 Slice 2 — reclaim this run's `storage:'temp'` cli output at the
      // TERMINAL run end (success, throw, killed, or pause-downgraded-to-failure).
      // Every `temp` ref the run produced lives under `runScratchRoot(run_id)`;
      // removing it enforces "a temp ref must not outlive its run" (§3.4). SKIPPED
      // on a resumable pause: that run continues under the same `run_id` in a later
      // invocation, which performs the terminal sweep. Best-effort + idempotent +
      // a no-op when the run produced no temp output (the root never existed).
      reclaimRunScratchUnlessResumable(run_id, resumablePause || keptForNextStart);
      // D-402 slice F4 — "Yes, this time" ends with its run: at the run's terminal end (never a resumable
      // pause, whose resume is still this run) its own pre-approvals end, so none outlives it.
      // D-201 Slice 10R — nor a run the next start finishes, which is still this run.
      if (!resumablePause && !keptForNextStart) endRunPreapprovals(deps.triggerPreapprovals, run_id);
      // The alias store this run ran on, once the engine is done with it (its
      // ledgers, if the run is kept, were serialized at the stop).
      runLedgers.dispose();
    };
    if (drainingExecution !== undefined) {
      // The caller-facing killed result intentionally stopped awaiting an
      // external/AI transport. Keep execution leases and scratch alive until
      // the engine has observed that late settlement and halted at its abort
      // boundary; releasing them now would let late catalog adaptation write
      // through resources the run already reclaimed. Clear any usage reported
      // after the killed anchor claimed the first snapshot as well.
      void drainingExecution.then(() => {
        try {
          releaseRunResources();
        } finally {
          deps.executorConfig?.runTokenUsage?.take(run_id);
          deps.takeUntestedTools?.(run_id);
        }
      }).catch(() => undefined);
    } else {
      releaseRunResources();
    }
  }
};

/** D-157 P1 slice 4 — build a `RecipeError` for a paused run that
 *  downgraded to terminal failure because the durable resume substrate
 *  isn't available (no `checkpointStore` / audit log wired, the checkpoint
 *  write failed, or the awaiting audit anchor could not be persisted). The
 *  audit row's `commit_status` stays `'failed'` rather
 *  than `'awaiting_approval'` so the anchor invariant
 *  ("`awaiting_approval` rows MUST carry `checkpoint_id`") holds.
 *  Surfaced like any other recipe error so the upstream dispatcher
 *  + UI render a normal failure message; the user re-runs from
 *  scratch.
 *
 *  Spec: D-157 § A.2 / N.3 / I-4 (codex BLOCKER fold —
 *  the anchor MUST link its checkpoint when awaiting). */
const buildPauseFailureError = (
  recipe_id: string,
  step_id: string,
  code: 'CHECKPOINT_STORE_UNAVAILABLE' | 'CHECKPOINT_WRITE_FAILED' | 'IMPORT_READ_ASKS',
  detail: string,
): RecipeError => ({
  error_id: `preflight-${Date.now().toString(36)}-${recipe_id}`,
  code,
  message: detail,
  severity: 'fatal',
  source: {
    recipe_id,
    step_id,
    ingredient_slug: null,
  },
  details: {},
  timestamp: new Date().toISOString(),
  retryable: false,
});

/** D-153 P2.C — assemble the failure-path response when the
 *  pre-execution policy gate denies any ingredient step. Mirrors the
 *  normal failure path: emits lifecycle `error`, appends an audit row
 *  with `commit_status: 'failed'` carrying the deny summary, and
 *  returns a structured ExecuteResponse the upstream dispatcher
 *  (scheduler / API caller) surfaces like any other recipe error.
 *
 *  Audit best-effort: a failed audit append never throws — provenance
 *  emission stays best-effort because the gate already refused
 *  dispatch (no external side-effect happened). */
const handlePolicyGateDenial = async (args: {
  /** D-232 § 20.9 — the run's internal overrides, for the exchange ref a
   *  host-dispatched run carries. A DENIED run belongs to its exchange as much
   *  as a successful one: from the far side a refusal and a lost letter look
   *  identical, and only the ref can tell them apart. */
  internal?: InternalExecuteOverrides;
  deps: ExecuteHandlerDeps;
  recipe: RecipeDefinition;
  request: ExecuteRequest;
  denials: ReadonlyArray<PolicyGateDenial>;
  /** The switches of the owner's data the contract leaves off, when they are why (`recipeDataSwitches`). */
  data_switches?: readonly string[];
  lifecycle_run_id: string;
  /** D-145 engine-wiring slice 3b.3 — the run id minted up front by
   *  `handleExecute`, always defined. Keys the denial audit row. (A
   *  denied dispatch writes no commits — the gate refused before
   *  `executeRecipe` — so the Gateway is not involved here; the run id
   *  is needed only for the audit row.) */
  run_id: string;
  /** D-179 P1 — dish attribution for the denial row (standing dish id
   *  or the run-derived ephemeral id, same as the success path). */
  dish_id: string;
  recipe_insight_id: number | undefined;
  /** D-145 engine-wiring (D-153 P1) — commit-substrate identity
   *  derived by `handleExecute`. A denied dispatch is a confirmed
   *  `failed` commit and carries the same session IDs as a normal
   *  run, so the channel-session tier-query surfaces the denial too. */
  commitFields: CommitSubstrateFields;
}): Promise<ExecuteResponse> => {
  const {
    deps,
    recipe,
    request,
    denials,
    lifecycle_run_id,
    run_id,
    dish_id,
    recipe_insight_id,
    commitFields,
  } = args;
  // Data the contract leaves off: the owner's own call reads which switch to turn on; any other contract's, only that
  // the recipe is not available to it (the owner, 2026-11-08). `details.needs` names the switches for Logs.
  const summary = args.data_switches === undefined ? renderPolicyGateDenialSummary(denials)
    : neededSwitchRefusalSentence(`"${recipe.metadata?.name ?? recipe.recipe_id}"`, args.data_switches[0]!,
      isOwnersOwnCall(request.execution_source));
  const recipe_hash = hashRecipe(recipe);
  const first = denials[0];
  const policyDenyError = {
    error_id: `policy-${Date.now().toString(36)}-${recipe.recipe_id}`,
    code: 'RECIPE_POLICY_DENIED' as const,
    message: summary,
    severity: 'fatal' as const,
    source: {
      recipe_id: recipe.recipe_id,
      step_id: first ? first.step_id : null,
      ingredient_slug: first ? first.ingredient : null,
    },
    details: { denials, ...(args.data_switches !== undefined ? { needs: args.data_switches } : {}) },
    timestamp: new Date().toISOString(),
    retryable: false,
  };

  emitExecution(deps.eventBus, {
    recipe_id: recipe.recipe_id,
    run_id: lifecycle_run_id,
    op: 'error',
  });

  // D-179 P4 — a policy-denied dispatch is a terminal failure too: a
  // pipeline's failure handler should hear about it (the gate refused
  // before the engine ran; commit_status 'failed' below agrees).
  if (deriveRunMode(recipe.run_mode, request.trigger_source) !== 'backfill') {
    const origin_trigger_id = originTriggerIdFromContext(request.context);
    // Audit-joinable `run_id`, not `lifecycle_run_id` — see the
    // terminal-site emit (codex fold).
    emitRunOutcome(deps.warehouseBus, {
      recipe_id: recipe.recipe_id,
      dish_id,
      run_id,
      outcome: 'failed',
      at: Date.now(),
      error: summary,
      ...(origin_trigger_id !== undefined ? { origin_trigger_id } : {}),
      // D-410 ruling 23, step 23a — the contract's policy, before any held action: no decision of the owner's.
      reason: 'failed',
      workflow: workflowOfRun(deps.workflows, run_id),
      ...startingEmailOf({ starting_email: emailOfEvent(deps, request, args.internal ?? {}) }),
    });
  }
  // D-410 ruling 23, step 23c — refused before it ran, its knot ended all the same.
  void deps.workflowStates?.knotEnded(run_id, 'failed');

  let auditAnchorWritten = false;
  if (deps.auditLog) {
    try {
      const entry = buildAuditEntry({
        recipe_id: recipe.recipe_id,
        recipe_hash,
        // D-153 P1 mapping — denied dispatch is a confirmed failure
        // (no external side-effect happened; the gate refused before
        // the engine ran). `'failed'` is the right CommitStatus.
        commit_status: 'failed',
        duration_ms: 0,
        errors: [policyDenyError],
        // D-157 server-wiring (codex BLOCKER 3 fold) — see the matching
        // edit on the success path. Capture effective config, not just
        // recipe defaults, so transparency-surface reads see the same
        // values the gate evaluated against.
        config_snapshot: {
          ...(recipe.variables ?? {}),
          ...(request.config ?? {}),
        },
        trigger_url: null,
        trigger_source: request.trigger_source ?? null,
        instance_id: request.instance_id ?? deps.instanceId ?? null,
        run_id,
        dish_id,
        ...(recipe_insight_id !== undefined ? { recipe_insight_id } : {}),
        ...(request.backfill ? { backfill: request.backfill } : {}),
        ...(request.process_id ? { process_id: request.process_id } : {}),
        run_mode: deriveRunMode(recipe.run_mode, request.trigger_source),
        // D-232 § 20.9 — a DENIED run is part of the exchange too, and it is
        // the one a peer most needs explained: from the far side, a refusal and
        // a lost letter are indistinguishable. No `result` exists here, so only
        // the two request-side sources apply.
        ...((() => {
          const ref = requestExchangeRef(args.internal ?? {}, request.config);
          return ref !== undefined ? { exchange_ref: ref } : {};
        })()),
        // D-145 engine-wiring (D-153 P1 + slice 2) — same
        // commit-substrate session IDs + `execution_source` as a
        // normal run, so the channel-session tier-query surfaces the
        // denial alongside successful commits.
        ...commitFields,
      });
      await deps.auditLog.append(entry);
      auditAnchorWritten = true;
      emitMemoryAudit(deps.eventBus, entry.run_id);
    } catch {
      // Audit best-effort — never break the deny-response path.
    }
  }

  return stampExecuteResponseStandingDish(stampExecuteResponseAuditRun({
    recipe_id: recipe.recipe_id,
    recipe_hash,
    success: false,
    output: { render: [], sidebar: [] },
    steps: [],
    errors: [policyDenyError],
    duration_ms: 0,
  }, auditAnchorWritten ? run_id : undefined),
  isEphemeralDishId(dish_id) ? undefined : dish_id);
};

/** D-341 slice B6 — whether the caller chose a connection for the run: a choice by slot, or a value
 *  for one of the recipe's connection settings. A scheduled prompt's AI that chose one names a run
 *  no pre-approval covers. */
const callerChoseConnection = (request: ExecuteRequest, recipe: RecipeDefinition): boolean =>
  Object.keys(request.connections ?? {}).length > 0
  || Object.entries(request.config ?? {}).some(([name, value]) => typeof value === 'string' && value.trim() !== ''
    && (recipe.variables?.[name] as { type?: unknown } | undefined)?.type === 'connection');

/** D-120 Phase 3 — resolve the surrogate `recipe_insights.id` for the
 *  recipe about to execute. Three paths:
 *
 *    1. Row exists from a prior install (`recipeStore.save`) or
 *       boot-time backfill — return its id.
 *    2. Row missing AND flatten produces a payload within the size
 *       cap — insert via `getOrCreateRecipeInsight` and return the
 *       new id. This covers inline POST /execute that bypasses the
 *       install path; the substrate stays consistent (every run
 *       has an insight FK).
 *    3. Row missing AND flatten exceeds the cap (pathological
 *       recipe shape) — return undefined; the caller skips link
 *       emission for the run.
 *
 *  Failure-tolerant: any thrown error degrades to undefined. Link
 *  emission is best-effort substrate, never load-bearing on the
 *  recipe run itself. */
const ensureRecipeInsightId = (
  db: import('better-sqlite3').Database,
  recipe: RecipeDefinition,
  recipe_hash: string,
): number | undefined => {
  try {
    const row = db
      .prepare(`SELECT id FROM recipe_insights WHERE hash = ?`)
      .get(recipe_hash) as { id: number } | undefined;
    if (row) return row.id;
    const flattened = flattenRecipe(recipe);
    const { json, over_cap } = serializeFlattenedInsight(flattened);
    if (over_cap) return undefined;
    return getOrCreateRecipeInsight(db, {
      hash: recipe_hash,
      slug: recipe.recipe_id,
      version: recipe.version,
      flattened: json,
    });
  } catch {
    return undefined;
  }
};

// ────────────────────────────────────────────────────────────────
// Handler slice — composeHandlers factory
// ────────────────────────────────────────────────────────────────

export type ExecuteMethods = 'execute' | 'recipe.focus_blocks.preview' | 'mail.compose.draft';

/** D-153 P2.C — build the `ExecuteRequest` for an rpc `execute` call.
 *  Pure shape construction over (rpc args, connected client) so tests
 *  can verify the channel-shaped `execution_source` threading without
 *  spinning the full `handleExecute` pipeline. The rpc handler below
 *  is the sole production caller. */
const buildRpcExecuteRequest = (
  args: Record<string, unknown>,
  client: WsClient,
): ExecuteRequest => ({
  recipe_id: args.recipe_id as string | undefined,
  expected_recipe_hash: args.expected_recipe_hash as string | undefined,
  recipe: args.recipe,
  config: args.config as Record<string, unknown> | undefined,
  invocation: args.invocation as ExecuteRequest['invocation'],
  context: args.context as Record<string, unknown> | undefined,
  vault: args.vault as Record<string, unknown> | undefined,
  // D-179 P1 — standing-dish dispatch over the rpc wire (overlay merge
  // + audit attribution resolve inside handleExecute).
  dish_id: args.dish_id as string | undefined,
  // D-320 §3.5 — the run's own choice of connection, by slot; checked inside
  // `handleExecute` (`readConnectionChoices`).
  ...(args.connections !== undefined ? { connections: args.connections as Record<string, string> } : {}),
  ...(args.connection_revisions !== undefined
    ? { connection_revisions: args.connection_revisions as Record<string, string> } : {}),
  trigger_source: (args.trigger_source as string | undefined) ?? 'extension_ws',
  instance_id: client.instance_id ?? undefined,
  // D-153 P2.C — channel-shaped `ExecutionSource` resolved at the rpc
  // wire boundary. Threads onto the `ExecuteRequest` so the pre-execute
  // policy gate (`POLICY_GATED_USER_CHANNELS` ➜ `(user, user_self)`
  // cell) evaluates against the baseline coarse `(allowed_kinds ×
  // allowed_risk_tiers)` cell. No `ContractSnapshot` because the rpc
  // surface today is the local owner driving their own client.
  execution_source: buildRpcUserExecutionSource(client),
});

const withRecipeRunFacts = async (
  response: ExecuteResponse,
  auditLog: Pick<AuditLogStore, 'get'> | undefined,
): Promise<ServerExecuteResponse> => {
  const runId = executeResponseAuditRunId(response);
  if (runId === undefined) return response;
  const receipt: ServerExecuteResponse = { ...response, run_id: runId };
  if (auditLog === undefined) return receipt;
  try {
    const entry = await auditLog.get(runId);
    if (entry === null) return receipt;
    const runFacts = recipeRunFactsFromAuditEntry(entry);
    return runFacts === undefined ? receipt : { ...receipt, run_facts: runFacts };
  } catch {
    return receipt;
  }
};

/** The websocket-only execute wrapper may enrich the public response because
 *  it can resolve the server-private, non-enumerable audit pointer. Agent and
 *  internal execution results stay unchanged. A receipt read is observability:
 *  it must never turn a completed recipe into a failed RPC. */
export const handleRpcExecute = async (
  deps: ExecuteHandlerDeps,
  args: Record<string, unknown>,
  client: WsClient,
  internal: InternalExecuteOverrides = {},
): Promise<ServerExecuteResponse> => {
  const request = buildRpcExecuteRequest(args, client);
  if (request.recipe_id === SEND_COMPOSED_MAIL_RECIPE_ID
    && client.instance_id && client.client_kind === 'webclient' && isBookingWaitlistOfferMailReference(request.config?.reconciliation_id)) {
    const waitlist = deps.getBookingWaitlist?.();
    if (!waitlist) throw new RpcError('booking_offer_email_refused', 'Appointment offer validation is unavailable. Try again from the waitlist.', 503);
    await waitlist.guardSend(normalizeMailSend(request.config));
  }
  const response = await handleExecute(deps, request, internal);
  return withRecipeRunFacts(response, deps.auditLog);
};

export const makeExecuteHandlers = (
  deps: ExecuteHandlerDeps | undefined,
  followUps?: import('./mail-follow-up-rpc-handler.js').MailFollowUpRpcDeps,
): HandlerSlice<ServerRpcRegistry, ExecuteMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  return {
    methods: ['execute', 'recipe.focus_blocks.preview', 'mail.compose.draft'],
    handlers: {
      'recipe.focus_blocks.preview': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        }
        const slug = args?.calendar_slug;
        if (typeof slug !== 'string' || !slug.trim() || slug !== slug.trim() || typeof args.recipe_hash !== 'string') {
          throw new RpcError('bad_request', 'Choose one connected calendar for the preview.', 400);
        }
        const stored = deps.recipeStore.getStored(FOCUS_BLOCK_RECIPE_ID);
        if (stored?.pack_slug !== FOCUS_BLOCK_PACK || stored.publisher_id !== FOCUS_BLOCK_PUBLISHER) {
          throw new RpcError('recipe_not_found', 'Install Focus block proposer from Daily Ops to run the preview.', 404);
        }
        return handleRpcExecute(deps, {
          recipe_id: FOCUS_BLOCK_RECIPE_ID, config: focusBlockStarterSettings(slug), trigger_source: 'manual',
        }, client, { verifyRecipe: recipe => {
          const roster = buildPackOperationIndex([]);
          const changed = () => new RpcError('recipe_changed', 'The installed workflow changed. Refresh the starter before running it again.', 409);
          if (hashRecipe(recipe) !== args.recipe_hash || recipe.auto_run || recipe.event_triggers?.length
            || recipe.prefetch_steps?.length || recipe.trigger_steps?.length
            || !isProvablyReadOnly(recipe, roster) || recipeSpendsPerRun(recipe, roster)) throw changed();
          const reads = lowerOpStepRecipe(recipe, new Map()).steps.filter(step => 'ingredient' in step);
          const read = reads[0];
          const input = read && 'input' in read ? read.input : null;
          if (reads.length !== 1 || !read || !('ingredient' in read) || read.ingredient !== 'calendar-list'
            || !input || typeof input !== 'object' || !('slug' in input) || input.slug !== '{{config.calendar_slug}}') throw changed();
        } });
      },
      'mail.compose.draft': async (args, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
        }
        if (!isMailComposeModelSlot(args?.model_slot) || !args.config || typeof args.config !== 'object' || Array.isArray(args.config)) {
          throw new RpcError('bad_request', 'Choose a configured model slot and supply the draft details.', 400);
        }
        return handleRpcExecute(deps, {
          recipe_id: DRAFT_COMPOSED_MAIL_RECIPE_ID,
          config: { ...args.config, model_slot: args.model_slot },
          trigger_source: 'manual',
        }, client);
      },
      'execute': async ({ mail_draft, ...args }, client) => {
        if (mail_draft !== undefined && (!client.instance_id || client.client_kind !== 'webclient' || args.recipe_id !== SEND_COMPOSED_MAIL_RECIPE_ID)) {
          throw new RpcError('bad_request', 'Only an email from the composer can name its saved draft.', 400);
        }
        const draft = mail_draft === undefined ? undefined : parseMailDraftSource(mail_draft);
        const bindDraft = (runId: string): void => { if (draft) deps.mailDraftSends?.starting(runId, draft); };
        if (args.mail_follow_up === undefined) {
          // D-437 — ⛔ only here: a run that Kitchen records or tries reads the first part, as any run does.
          const begun = await beginImport(deps, buildRpcExecuteRequest(args, client));
          return begun !== undefined ? withRecipeRunFacts(begun, deps.auditLog)
            : handleRpcExecute(deps, args, client, draft ? { beforeRunStart: bindDraft } : {});
        }
        if (!followUps?.send) throw new RpcError('not_configured', 'Reply watches from the composer are unavailable on this server.', 503);
        const token = followUps.authorize(client);
        const result = await followUps.send.execute(args, token, () => { followUps.authorize(client); }, beforeRunStart => {
          const { mail_follow_up: _preference, ...request } = args;
          return handleRpcExecute(deps, { ...request, config: mailDraftRecipeConfig(parseMailDraftContent(request.config)) }, client,
            { beforeRunStart: async runId => { await beforeRunStart(runId); bindDraft(runId); } });
        });
        followUps.authorize(client); return result;
      },
    },
  };
};

/** D-153 P2.C — test-only surface exposing the rpc-side
 *  `ExecutionSource` builder + the full `ExecuteRequest` constructor
 *  used by `makeExecuteHandlers`. Production code resolves through
 *  the handler factory; tests verify both helpers in isolation
 *  without depending on the WS or `handleExecute` plumbing. */
export const _testing = {
  buildRpcUserExecutionSource,
  buildRpcExecuteRequest,
  recipeRunFactsFromAuditEntry,
  withRecipeRunFacts,
  customerControlsD162Batch,
  customerControlledD162ExtraUnits,
  readPeerAskDeliveryVerdict,
  peerAskDeliveryVerdictFromCarrier,
  peerAskDeliveryOutcome,
  settleCompletedGatedStep,
  /** D-145 engine-wiring (D-153 P1) — the process-lived correlation
   *  tracker. Suites that drive `handleExecute` repeatedly call
   *  `.reset()` in `beforeEach` so intent-burst grouping doesn't
   *  bleed across tests. */
  correlationTracker,
};
