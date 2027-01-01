import { promptModelOptions, scheduledModelIssue } from '../../prompt-schedule-models.js';
import { createPromptSchedules, type ModelPrefFor, type PromptSchedules } from '../../prompt-schedules.js';
import { Agent } from 'undici';
import { createChatModelCallWatch } from '../../chat-model-call-watch.js';
import { startMessengerTyping } from './messenger-typing.js';
import { aiAutomationModelPref } from '../../ai-automation/ai-automation-service.js';
import { wrapRegistryWithAiAutomationTools } from '../../ai-automation/case-reply.js';
import { wrapRegistryWithGoalTools } from '../../goals/goal-tools.js';
import { createGoalTurns } from '../../goals/goal-turns.js';
// D-410 slice 6 — the case's lookup of its sender's own records, decided at the catalog gate.
import { runCaseLookup } from '../../ai-automation/case-lookup.js';
// D-410 part 5c, step 3a — a booking case's free times, decided at the catalog gate.
import { runCaseFreeTimes, type CaseFreeTimesDeps } from '../../ai-automation/case-free-times.js';
// D-410 part 5c, step 3b — a booking case's booking, decided by its automation's grid.
import { runCaseBook } from '../../ai-automation/case-book.js';
// D-410 slice 12g, its second part, its third step — a comment's case's own tools (ruling 35).
import { readCaseComment, runCaseCommentReply } from '../../ai-automation/case-comment.js';
import { AI_AUTOMATION_COMMENT_REPLY_TOOL, AI_AUTOMATION_COMMENT_TOOL } from '@recued/contracts';
import { AI_AUTOMATION_BOOK_TOOL, AI_AUTOMATION_FREE_TIMES_TOOL, AI_AUTOMATION_LOOKUP_TOOL, AI_AUTOMATION_NOTES_TOOL, AI_AUTOMATION_REPLY_TOOL, BODY_NUMBERS_RECIPE, BODY_NUMBERS_TURN_ON_UNDER, chatCalendarRefsOf, chatMailRefsOf, goalWakeOf, isChatSetupFeature, preapprovalCallerOf, type ChatSetupFeature } from '@recued/contracts';
import type { CalendarCollection } from '../../collections/calendar/calendar-collection.js';
import { runBrowsersOf } from '../../browser-step-check.js';
import { holdsStandingPreapproval } from '../../run-question.js';
import { triggerPreapprovalRecipeSha256 } from '../../trigger-preapproval-rpc.js';
import { withQueuedChatTurns } from '../../chat-turn-queue.js';
import { createProjectionVersionProbe } from '../../chat-projection-refresh.js';
import { createChatMessengerBridge } from '../../chat-messenger-bridge.js';
import { createChatNotices, conversationHoldsNotices, createNoticeConversationOpener } from '../../chat-notices.js';
import { createMessengerAccountResolver } from './messenger-account-identity.js';
import type { RemoteNoticeHook } from '@recued/notification';
/** D-137 — boot composer for the AI Chat substrate.
 *
 *  Wires the per-pair chat surface end-to-end:
 *    - SQLite-backed ChatStore + ChatConnectionMcpStore +
 *      ChatInboundTokenStore
 *    - First-party middleware registry + D-164 P4 prompt-cache
 *      registration (the registry is a substrate hook today — no
 *      consumer reads it; D-164 P4 builds on it)
 *    - SQLite-backed plan approvals + execution receipts
 *    - Tool-handler bundle (Tier 1 + Tier 2 dispatch over the
 *      `InternalToolRegistry`) with late-bound getters for every
 *      downstream store the chat surface dispatches against
 *    - Tier 3 source backed by a per-call filter that drops MCP
 *      annotations whose connection rows were removed (D-137 W2.3
 *      Codex P2 fold)
 *    - Direct `executeLLM` closure used as the chat-orchestrator's
 *      `executeAiCall` handle (D-164 P6.0 (b) — no framework seam).
 *      Aliasing-only on the PII path (D-191 retired the force-local
 *      availability masking; routing is slot_1/slot_2/free_pool, and a
 *      manual pick of a configured slot is fail-closed via `pinSlot`)
 *    - ChatOrchestrator + ChatRpcDeps
 *
 *  Late-bound late-resolution invariant: many of the stores referenced
 *  by chat tool dispatch (contact, collection-registry, enrichment,
 *  connection, mcp-visibility, executor-config, execute-handler-deps)
 *  bootstrap LATER in `bin.ts` than the chat surface does. Every late
 *  reference flows through a getter that resolves at dispatch time —
 *  the closures here MUST NOT capture the current value at compose
 *  time, only the getter. The orchestrator never fires a turn until
 *  every downstream store has wired, so undefined-getter paths are
 *  test-harness only (surface `execution_error` rather than
 *  crashing).
 */

import type Database from 'better-sqlite3';
import { createServerTimeZoneStore } from '../../storage/server-timezone-store.js';
import { parseQualifiedWorkEntityId, qualifyWorkEntityId, RECUED_BUILTIN_SOURCE_ID, resolveServerTimeZone, type WorkEntityKind } from '@recued/contracts';
import { createKeyAgreementLookup, type KeyAgreementLookup } from '../../key-agreement.js';
import { canonicalOpToolsForConnections } from '../../canonical-op-tool-catalog.js';
import { resolveConnectionVendor } from '../../storage/connection-store.js';
import { createOwnerDocumentSearch, type OwnerDocumentSearch } from '../../owner-document-search.js';
import { isDocumentSearchResultCurrent } from '../../document-search-tool.js';
import {
  LLMError,
  executeLLM,
  createDefaultTranscriptionRegistry,
} from '@recued/llm';
import { accountPoolForSchedule, resolveChatBriefTokenBudget, resolveChatInputTokenBudget } from '../../chat-context-budget.js';
import type { PreflightRunSettled } from '../../preflight-resumer.js';
import { buildPriorToolPointers } from '../../chat-orchestrator.js';
import { createChatRunSettledSink } from '../../chat-run-settled-sink.js';
import { createHeldRunWaiters, createRoundAnswers, settledHeldCallResult } from '../../held-run-waiters.js';
import { buildWaitedCallsContext, joinInFlightContexts } from '../../chat-waited-calls-context.js';
import {
  CHAT_MESSAGE_RECALL_ELIGIBILITY,
  deriveChatMessageRecallEligibility,
} from '../../storage/chat-store.js';
import { chatOffSystemPrompt, withClaudePrompt } from '../../chat-output-policy.js';
import type {
  AdapterRegistry as LLMAdapterRegistry,
  LLMConfig,
  LLMFinishReason,
  QuotaTracker,
  TranscribeDeps,
  TokenUsage,
} from '@recued/llm';
import type {
  ChatModelRoutingLayer,
  ChatModelSourceId,
  ConnectionMcpAnnotationState,
  InternalToolRegistry,
  WebChatTab,
} from '@recued/contracts';
import type { ExecutionSource, RecipeDefinition, ToolEntry } from '@recued/contracts';
import { isExecutionSource, opGrantEntry, recipeGrantEntry, primitiveGrantEntry,
  isGrantableKernelOp,
  isRegisteredKernelOp,
  isTier1ToolName,
  RAW_OP_TOOL_PREFIX,
} from '@recued/contracts';
import { deriveResolvedRecipeCapability } from '../../derive-recipe-capability.js';
import {
  composeRecipeIngredientKindResolver,
  composeRecipeOpKindsResolver,
  composeRecipeOpResolver,
} from '../../recipe-capability-wiring.js';
import {
  analyzeReceptionRecipeCost,
  recipeSwitchRefusal,
  RECEPTION_RECIPE_MAX_STEPS,
} from '../../reception-recipe-cost-policy.js';
import {
  KERNEL_OP_REGISTRY,
  CHAT_CATALOG_DELIVERY_MODES,
  isEnrichmentTopic,
  resolveEnrichmentTrustDefault,
  type EnrichmentTopic,
  type EnrichmentTrustState,
} from '@recued/contracts';
import { createMiddlewareRegistry } from '@recued/middleware';

import { createInternalToolRegistry } from '@recued/middleware/internal-tool-registry/index.js';
import { buildTier2Catalog, createOpKindLookup, formatTier2ToolName, hashRecipe, parseRecipe } from '@recued/recipes';
import { recipeFromBrowserFlow } from '../../browser-flow-recipe.js';
import { browserFlows as processBrowserFlows } from '../../bridges/browser-flow-record.js';
import { createKitchenDraftStore } from '../../kitchen-draft-store.js';
import { makeRequestRecipeDraft } from '../../request-recipe.js';
import { labelPlan } from '../../plan-labels.js';
import { createRunCarryOnStore, makeRunCarryOn } from '../../run-carry-on.js';
import { validateRecipeInline } from '../../recipe-save-handler.js';
import { registerFirstPartyMiddlewares } from '@recued/middleware-recued';
import { registerPromptCacheMiddleware } from '@recued/middleware-prompt-cache';
import { buildPackOpResolution } from '../../pack-inventory.js';
import { createContactPrefetchSearch } from '../../chat-prefetch-search.js';
import { createTrustStore } from '../../housekeeping/index.js';
import { wrapRegistryWithEnrichmentTopicTools } from '../../chat-enrichment-topic-tools.js';
import { wrapRegistryWithPause } from '../../registry-pause.js';
import { ChatServerPausedError } from '../../chat-turn-executor.js';
import { wrapChatRegistryForCatalogModes, type ToolsSearchTurnedOffEntry } from '../../chat-tools-search.js';
import type { MarketplaceCatalogue } from '../../install-offers/catalogue.js';
import { FIRST_CATALOGUE_WAIT_MS, createInstallOfferSource } from '../../install-offers/source.js';
import { createNeededPackOffers, wrapRegistryWithNeededPackOffers } from '../../install-offers/needed-packs.js';
import { createThingTypeQueries, typeIdsNamedLike, wrapRegistryWithThingSteps } from '../../next-steps/thing-steps.js';
import { promptSetupStep, REPLY_DESK_PACK } from '../../next-steps/prompt-steps.js';
import { searchedFeatureStep } from '../../next-steps/searched-features.js';
import { createCarriedHintKeys } from '../../next-steps/carried-hints.js';
import { createChatHintStore } from '../../storage/chat-hint-store.js';
import { createSetupFeatureFacts } from '../../next-steps/setup-features.js';

import { ASSET_TABLE } from '../../storage/work-entity-store.js';
import { listInstalledPacks } from '../../pack-inventory.js';
import { createRecallSearchBackend } from '../../chat-recall-search.js';
import { wrapRegistryWithRecallSearch } from '../../chat-recall-search-tool.js';
import { createPromptCacheGateDeps } from '../../chat-prompt-cache-gate.js';
import { createContactKnownValueIndexBuilder } from '../../chat-recall-index.js';
import {
  createSessionForwardedSenderIndex,
  type SessionForwardedSenderIndex,
} from '../../chat-forwarded-sender-index.js';
import type { ScopedGrantParseDeps } from '../../chat-scoped-grant-middleware.js';
import { composeSpanAnchor } from './wire-span-anchor.js';
import {
  composeExecutionCases,
  readExecutionCaseExperimentEnv,
  type ComposedExecutionCases,
} from './wire-execution-cases.js';
import type {
  ExecutionCaseLifecycle,
} from '../../chat-execution-case-tools.js';
import {
  eligiblePrecedentRowFlows,
  executionCaseLearnedEntry,
  selectOriginObservation,
} from '../../execution-case-precedent.js';
import {
  buildRecipeAuthoringVocabulary,
  firstSentence,
  draftRecipeForCase,
  recipeShapeExample,
  RECIPE_DRAFT_MANIFEST,
  RECIPE_DRAFT_FIELDS,
} from '../../execution-case-recipe-draft.js';
import { packActionsForDraft, parsePackDraft } from '../../recipe-draft-pack-actions.js';
import {
  aliasCasePromptForAuthoring,
} from '../../execution-case-draft-egress.js';
import {
  createChatPiiSlotOrderingSeeder,
} from '../../chat-pii-slot-ordering.js';
import { KERNEL_MANIFESTS } from '../../kernel-manifests.js';
import {
  createExecutionCaseAuthoredStore,
  recordAuthoredLink,
  resolveAuthoredState,
} from '../../storage/execution-case-authored-store.js';
import { createScopedGrantSuggestionStore } from '../../storage/scoped-grant-suggestion-store.js';
import { createConnectionCatalogBindingStore } from '../../storage/connection-catalog-binding-store.js';
import { createChatConnectionPackCoverage } from '../../chat-connection-pack-coverage.js';
import type { ContractStore } from '../../storage/contract-store.js';
import { createContractDefinitionStore } from '../../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../../storage/contract-grant-entry-store.js';
import { createContractStore } from '../../storage/contract-store.js';
import { backfillInboundTokenContracts } from '../../storage/inbound-token-contract-backfill.js';
import type { WorkEntityResolver } from '../../work-entity-resolver.js';
import type { WorkEntityEdgeStore } from '../../storage/work-entity-edge-store.js';
import type { WorkEntityTargetedReadDeps } from '../../work-entity-write-executor.js';
import type { WorkEntityCrudRpcDeps } from '../../work-entity-crud-handler.js';
import type { CalendarWriteDeps } from '../../chat-tool-handlers.js';
import { createGatedReadGrantResolver } from '../../read-grant-checker.js';
import {
  deriveBoundCrmMirrorSources,
  deriveBoundCrmConnections,
  syncedAtFromReconcileState,
  liveVendorRegistry,
  vendorNeutralWriteTargets,
} from '../../connection-convention-families.js';
import { createHousekeepingStateStore, type HousekeepingStateStore } from '../../housekeeping/state-store.js';
import { reconciliationTaskId } from '../../housekeeping/reconciliation/vendor-reconciler.js';
import { buildCanonicalPollDeps } from '../../watch/canonical-poll-deps.js';
import { catalogListing, runCanonicalWatchPoll } from '../../watch/canonical-poll.js';
import { deriveChannelSessionId, piiEgress } from '@recued/gateway';
import type { AuditLogStore, Collection } from '@recued/storage';
import type { AnnotationRpcDeps } from '../../annotation-handler.js';
import { createMailAttachmentReader } from '../../mail-attachment-evidence.js';
import { legacyAttachmentsAmbiguousIn } from '../../collections/mail/mail-attachment-source-id.js';
import {
  createChatStore,
  resolveDefaultModelSourceId,
  ensureChatSchema,
  type ChatStore,
} from '../../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../../storage/chat-plan-store.js';
import { readArrivalMeasureState } from '../../storage/arrival-measure-store.js';
import {
  createChatConnectionMcpStore,
  ensureChatConnectionMcpAnnotationSchema,
  type ChatConnectionMcpStore,
} from '../../storage/chat-connection-mcp-store.js';
import {
  createChatInboundTokenStore,
  ensureChatInboundTokenSchema,
  type ChatInboundTokenStore,
} from '../../storage/chat-inbound-token-store.js';
import {
  buildChatIndexContext,
  chatIndexSessionRowsEnabled,
  CHAT_INDEX_TOO_COMMON_CAP,
  CHAT_INDEX_PROBE_ARGS,
  chatIndexProbeTool,
} from '../../chat-index-context.js';
import {
  RECALL_SEARCH_TOOL_NAME,
  registerRecallTurnSource,
  registerVisibleInteractionItemIds,
} from '../../chat-recall-search-tool.js';
import type { ChatDispatchContext } from '../../chat-tool-handlers.js';
import { createPrivateAiCall, createSessionPrivateAiCall } from '../../private-ai-call.js';
import { LINK_TABLE } from '../../storage/annotation-store.js';
import { localAssetReadVersion } from '../../chat-asset-read-reuse.js';
import {
  broadcastEmitterFromBus,
  createChatOrchestrator,
  parseChatCatalogProjectionEnv,
  resolveCatalogProjectionForSource,
  type ChatOrchestrator,
  type ChatBroadcastEmitter,
  type ExecuteChatAiCall,
  type ChatAiCallOptions,
} from '../../chat-orchestrator.js';
import {
  createChatSessionBusyRegistry,
  withChatSessionBusy,
} from '../../chat-session-busy.js';
import {
  resolveLlmSystemPrompt,
  type LlmPromptSurface,
} from '../../llm-system-prompt.js';
import type { ChatRpcDeps } from '../../chat-handler.js';
import { RecordsNonOwnerExposureError, assertRecordsNonOwnerRecipeExposure } from '../../records/non-owner-exposure.js';
import { buildChatToolRegistryInputs, buildChatTier1Handlers, type ChatToolHandlerDeps } from '../../chat-tool-handlers.js';
import { createDocumentSearchIndex, type DocumentSearchIndex } from '../../storage/document-search-index.js';
import type { FileViewResolver } from '../../file-view-resolver.js';
import { DATA_FILE_RECEIVED_SLUG } from '../../collections/file/file-read-handler.js';
import { documentReadPlan } from '../../document-read-tool.js';
import { DOCUMENT_READER_OPS, isDocumentReader } from '../../document-read-recipe.js';
import { tokenUsageToReport } from '../../chat-token-usage.js';
import type { EventBus } from '../../events/bus.js';
import type { KeyManager } from '../../key-manager.js';
import type { ContactStore } from '../../storage/contact-store.js';
import type { MemoryEmbedder, UserMemoryStore } from '../../user-memory-store.js';
import type { ClaimRecordLookups } from '../../memory-claim.js';
import type { MemoryRedactionRecord } from '../../memory-rpc-handler.js';
import { describeMemoryNow } from '../../memory-revision.js';
import { createCorrectionEventsStore } from '../../storage/correction-events-store.js';
import { createLocalManifestStore } from '../../ingredient-authoring/local-manifest-store.js';
import { createMetaFieldPrivacyResolverFromLocalManifestStore } from '../../meta-field-privacy-resolver.js';
import {
  CANONICAL_PII_ENTITY_SCHEMAS,
  CANONICAL_PII_CATALOG_MANIFESTS,
  CANONICAL_PII_ENTITY_PRIVACY_TAGS,
} from '../../canonical-pii-schemas.js';
import type { EnrichmentStore } from '../../storage/enrichment-store.js';
import type { CrmRecordMirrorStore } from '../../storage/crm-record-mirror-store.js';
import type { ConnectionStoreSqlite } from '../../storage/connection-store.js';
import type { CollectionRegistry } from '../../collections/registry.js';
import type { RecipeStore } from '../../recipe-store.js';
import type { ServerExecutorConfig } from '../../server-executor.js';
import type { PairedInstancesStore } from '../../paired-instances-store.js';
import { chatMessageCheck } from '../../chat-message-gaps.js';
import type { ExecuteHandlerDeps } from '../../execute-handler.js';
import type { SharedStore } from '../../storage/shared-store.js';
import { handleExecute } from '../../execute-handler.js';
import { beginImport } from '../../imports/run-door.js';
import { cardIsOpen } from '../../chat-card.js';
import { createHeldChatWrites, createHoldTier1Write, createRunApprovedTier1Write, settleChatRun } from '../../chat-held-writes.js';
import { createClaimLinker } from '../../claim-link.js';
import { createWaitingSaveMarker } from '../../waiting-save-marks.js';
import { createClaimLinkLedger } from '../../storage/claim-link-ledger.js';
import { listWaitingTier1Calls, pausedCallRefusal } from '../../raw-op-dispatch.js';
import {
  createCarriedHeldResults,
  createHeldResultContinuations,
  createHeldRunReply,
  createWatchedRunSettlement,
  HELD_RESULT_QUEUE_FAMILY,
  watchHeldRunsIn,
  type HeldResultContinuation,
} from '../../chat-held-results.js';
import { createHeldResultTurnStore, createHeldRunWatchStore } from '../../storage/chat-held-result-store.js';
import { recipeToolActsInBrowser, recipeToolTitle } from '../../recipe-tool-name.js';
import { serverPackOperations } from '../../pack-operation-source.js';
import { recipeOnlyReads } from '../../recipe-only-reads.js';
import { useWriteRule } from '../../write-rules.js';
import { tier1KindGrantHoldAnswer, useTier1KindGrant } from '../../kind-grants.js';
import { recipeConnectionChoices } from '../../recipe-connection-choices.js';
import type { ScheduleHandlerDeps } from '../../schedule-handler.js';
import { createInstalledRecipeScheduler } from '../../schedule-installed-recipe.js';
import {
  buildMcpGrantCatalogLegacyEntries,
  buildRecipeOpCoverage,
  isMcpWireRegistryTool,
} from '../../mcp-server.js';
import { sweepMcpRecipeCallbackRetention } from '../../mcp-recipe-callback.js';
import { assetTypes } from '../../situations/asset-types.js';
import { createBrowserPassStore, type BrowserPassStore } from '../../storage/browser-pass-store.js';
import { listHeldBrowserTabs } from '../../bridges/dom-adapter.js';
import { readableNamedPages } from '../../chat-named-pages.js';
import { createScheduledPromptPreapprovalUse, scheduledPromptHoldAlwaysAllow } from '../../scheduled-prompt-preapproval.js';

/** D-405 slice 1 — the search a setup hint probes with: the model's own search of the owner's things. */
/** D-342 §70 (2026-12-12) — the connection an owner's turn's model call goes out on (`unbounded_wait`): no header or
 *  body timeout, so an answer that takes longer than Node's 300 s still comes; the turn's watch stops a call someone
 *  waits on (`chat-model-call-watch.ts`). Made on first use. */
let unboundedModelCalls: Agent | undefined;
const unboundedModelConnection = (): Agent => (unboundedModelCalls ??= new Agent({ headersTimeout: 0, bodyTimeout: 0 }));

const SETUP_HINT_SEARCH_TOOL = 'work.search';
/** D-405 slice 2 — the read a core feature's hint must be admitted to, as the chat index's probes are:
 *  a feature chat may not read is never said to have none connected (ruling P5). */
const SETUP_HINT_FEATURE_TOOLS: Readonly<Record<ChatSetupFeature, string>> = {
  mail: 'mail.search',
  calendar: 'calendar.search',
  file: 'file.search',
};
/** D-405 slice 2 — how far back a file the owner sent means "the file" is that one: the window the
 *  orchestrator reads for an earlier answer's step. */
const SETUP_HINT_FILE_MESSAGES = 200;

/** Direct + late-bound dependencies the chat composer needs. */
export interface ComposeChatOrchestratorDeps {
  db: Database.Database;
  resolveLinkedMailThreads?: import('../../chat-linked-mail.js').ResolveLinkedMailThreads;
  /** D-408 — late-bound: the mail stack is composed after Chat. */
  mailboxIncarnation?: import('../../chat-linked-mail.js').MailboxIncarnation;
  /** D-408 — whether a mailbox can take a copy of a draft: the line under a reply draft on Telegram or Slack names
   *  the mailbox only then. */
  mailboxTakesDrafts?: (slug: string) => boolean;
  /** D-188 — the master "Pause server" flag. While paused (a lockdown, the owner's ruling of
   *  2026-11-08) no chat turn starts, every tool call is refused, and a plan cannot be
   *  approved (`chat-handler.ts`). Absent ⇒ never paused. */
  isServerPaused?: () => boolean;
  keys: KeyManager | undefined;
  eventBus: EventBus;
  auditLog: AuditLogStore | undefined;
  serverInstanceId: string;
  recipeStore: RecipeStore;
  llmConfig: LLMConfig | undefined;
  /** D-174 R28 Slice A — per-use LIVE LLM-config getter (off
   *  `llmManager.getConfig()`), injected into the chat store so the persisted
   *  default `source_id` resolves to a concrete `{layer, model_hint}` against
   *  the current config at read time (a slot's speed/locality can change via
   *  field-level writes). Distinct from the boot-snapshot `llmConfig`. */
  getLlmConfig: () => LLMConfig | undefined;
  aiAccountLabel?: (id: string) => string | undefined;
  aiAccountStatus?: (id: string) => import('@recued/contracts').AiAccount['status'] | undefined;
  /** D-250 § D — the owner's daily token counter (`LLMConfigManager.addUsage`).
   *
   *  ⛔ CHAT NEVER REACHED IT, AND THAT MADE THE BUDGET A HALF-MEASURE. The
   *  daily budget is enforced by `isOverBudget`, which reads the counter that
   *  only the RECIPE executor fed — so `schedule_cutoff`, `warning` and
   *  `hard_limit` all governed automation while chat, typically the largest
   *  consumer, spent freely past every threshold. The turn's own usage was
   *  captured here all along and used only to build the transparency event.
   *
   *  ⚠ SEPARATE FROM the `chat_message_sent` audit row, which is the RECORD.
   *  This is the GATE. Both are fed from the same provider result and neither
   *  substitutes for the other. */
  addOwnerTokenUsage?: (tokens: number, kind?: ChatAiCallOptions['budget_kind']) => void;
  llmQuota: QuotaTracker;
  llmAdapterRegistry: LLMAdapterRegistry;
  emptyTabProbe: () => Promise<Set<WebChatTab>>;
  pairedInstances: PairedInstancesStore | undefined;
  annotationDeps?: AnnotationRpcDeps | undefined;
  /** Existing durable shared store used by the recipe-callback mailbox. */
  sharedStore?: Pick<SharedStore, 'list' | 'read' | 'compareAndSet'> | undefined;
  /** Late-bound late-resolution getters — see module doc. */
  getContactStore: () => ContactStore | undefined;
  getCollectionRegistry: () => CollectionRegistry | undefined;
  readMailBody?: (record: import('@recued/contracts').CollectionRecord) => Promise<string | null>;
  /** The unified local+remote file view `file.search`'s owner-wide scope reads.
   *  Late-bound because the D-192 meta store is assigned after this wire is
   *  built; absent ⇒ the tool falls back to the single-collection read, which is
   *  the pre-existing behaviour. */
  getFileViewResolver?: () => FileViewResolver | undefined;
  selectConnectedPdf?: ChatToolHandlerDeps['selectConnectedPdf'];
  getEnrichmentStore: () => EnrichmentStore | undefined;
  /** D-198 Slice 4 — the `user_memory` store the `memory.write` chat tool writes
   *  to + the widened `memory.search` unions. Late-bound like the other store
   *  getters; absent (db-less) → the write tool degrades + search stays
   *  audit-only. */
  getUserMemoryStore?: () => UserMemoryStore | undefined;
  /** D-198 Slice 4 — the redaction-marker store so `memory.search` omits
   *  "forgotten" rows from recall. Late-bound alongside the user_memory store. */
  getMemoryRedactionStore?: () => Collection<MemoryRedactionRecord> | undefined;
  /** D-336 slice E — the owner's lookups for a claim's linked ends: a held `memory.write`
   *  whose claim the owner changed on its card checks it by them when it runs. */
  getOwnerClaimRecords?: () => ClaimRecordLookups;
  /** RUNG 4 — the query embedder `memory.search` falls through to when NO
   *  lexical rung matched. Late-bound + optional: absent leaves rung 4 off and
   *  keeps the tool a zero-token SQL read. */
  getMemoryEmbedder?: () => MemoryEmbedder | undefined;
  /** D-190 (generic reconciler MS3) — the dedicated CRM record mirror that
   *  `deal.search` reads (the producer-independent base-row store MS2 writes).
   *  Late-bound like the other store getters; absent → deal.search returns empty. */
  getCrmRecordMirror?: () => CrmRecordMirrorStore | undefined;
  getConnectionStore: () => ConnectionStoreSqlite | undefined;
  getExecutorConfig: () => ServerExecutorConfig | undefined;
  getExecuteDeps: () => ExecuteHandlerDeps | undefined;
  /** D-193 amendment — the schedule store's deps, for chat's `recipe.schedule`.
   *  Late-bound (the maintenance composition builds the schedule store after the
   *  chat surface); `undefined` ⇒ the tool says scheduling is unavailable.
   *
   *  ⚠ REQUIRED, so a composition that forgets it fails to compile. Optional, a
   *  missing pass-through would leave the owner's chat saying "scheduling is
   *  unavailable" while every test that hands the tool its scheduler stays green.
   *  A profile with no scheduler says so: `() => undefined`. */
  getScheduleDeps: () => ScheduleHandlerDeps | undefined;
  /** D-410 slice 3 — the AI automation service, late-bound (it composes with the mail work, after the chat): an AI
   *  automation's case goes on after an ask with the model its dish chose. Absent ⇒ the session's own routing. */
  getAiAutomation?: () => import('../../ai-automation/ai-automation-service.js').AiAutomationService | undefined;
  /** D-177 N.11 rule 5 (5.c, slice C) — the contract store, for the
   *  scoped-grant parse hook's suggestion store + binding store. Late-bound
   *  (the contract store bootstraps after the chat surface in
   *  compose-app-context); absent or resolving undefined → the parse hook
   *  is a faithful no-op. */
  getSituationAccess?: () => import('../../situations/access.js').SituationAccess | undefined;
  /** D-343 slice 1 — the occasions made in Yours, for `work.update` of an occasion. */
  getOccasions?: () => import('../../chat-tool-handlers.js').ChatOccasions | undefined;
  getMailFacts?: () => import('../../situations/mail-fact-records.js').MailFactClose | undefined;
  getClosingRecords?: () => import('../../situations/closing-records.js').ClosingRecords | undefined;
  /** D-419 slice 2 — the owner's goals, for `goal.read` and `goal.start`. */
  getGoals?: () => import('../../goals/goal-tools.js').GoalsInChat | undefined;
  getContractStore?: () => ContractStore | undefined;
  /** D-323 — the server's copy of the marketplace catalogue. Present, chat's
   *  `tools.search` offers a pack to install when nothing installed matches;
   *  absent (tests, a CLI context), it offers nothing and makes no download. */
  installOfferCatalogue?: MarketplaceCatalogue;
  /** D-323 — the server's public web app address, for the links a Slack or
   *  Telegram answer's install offers end with. Absent: names only. */
  publicBaseUrl?: () => string | null;
  /** D-192 read resolution — `work.search` / `work.read` deps: the
   *  freshness-enabled work-entity resolver + the targeted-read spine
   *  (populated by the post-listener runtime). Late-bound like every
   *  other store getter; absent → the tools surface `execution_error` /
   *  local-only degradation. */
  getWorkEntityResolver?: () => WorkEntityResolver | undefined;
  getWorkEntityTargetedReadDeps?: () => WorkEntityTargetedReadDeps | undefined;
  /** Slice 1 — the LOCAL work-entity write deps behind the Tier-1
   *  `work.create` tool. Same late-bound shape as the read deps above. */
  getWorkEntityCrudDeps?: () => WorkEntityCrudRpcDeps | undefined;
  /** Slice 2 — the calendar write dispatchers. */
  getCalendarWriteDeps?: () => CalendarWriteDeps | undefined;
  /** D-192 P5 edges — backs `work.read`'s `include_related`. */
  getWorkEntityEdgeStore?: () => Pick<WorkEntityEdgeStore, 'listByOwner'> | undefined;
}

/** Told that a continuation's turn ended, in which conversation and as which chat (D-337). */
export type HeldResultTurnEndedListener =
  (ended: { readonly session_id: string; readonly source?: ExecutionSource }) => void;

/** Everything `bin.ts` retains on the module-scope `let`-bindings. */
export interface ChatOrchestratorBundle {
  /** D-137 — writes the RESULT half of a paired tool call when a held run
   *  settles, long after the turn that asked for it ended. Published into the
   *  execution refs bag at boot; see `publishRunSettledSink`. */
  readonly runSettledSink: (settled: PreflightRunSettled) => void;
  /** D-318 step 5 — be told of each settled run too, after chat's own sink has
   *  it: the email door writes the follow-up of a run its turn left waiting for
   *  an approval. Returns the way to stop. */
  readonly onRunSettled: (listener: (settled: PreflightRunSettled) => void) => () => void;
  /** D-337 — be told when a continuation's turn has ended: the email door sends its answer then,
   *  as it does after its own turns. Returns the way to stop. */
  readonly onHeldResultTurnEnded: (listener: HeldResultTurnEndedListener) => () => void;

  chatStore: ChatStore;
  /** D-338 — turns a notification to a linked messenger into a notice in that chat. Handed to the
   *  messenger channels, which are composed after the chat. */
  readonly chatNotices: RemoteNoticeHook;
  /** D-343 slice 4 (ruling 20) — opens a conversation in the app holding a notice, for Today's
   *  "Close the day". Handed to Yours, which is composed after the chat. */
  readonly openNoticeConversation: import('../../chat-notices.js').NoticeConversationOpener;
  connectionMcpStore: ChatConnectionMcpStore;
  inboundTokenStore: ChatInboundTokenStore;
  internalRegistry: InternalToolRegistry;
  /** D-336 slice O's open item — a Tier-1 call was held (the execute deps' `onTier1Held`): a
   *  later save of a fact marks the earlier held chat saves of it "Asked again". */
  onTier1Held: (call: { tool: string; args: Record<string, unknown>; run_id: string }) => Promise<void>;
  /** A held Tier-1 call, approved (the execute deps' `runApprovedTier1Write`): run under its
   *  proposal's reviewed change, so the owner can undo it from its card. */
  runApprovedTier1Write: NonNullable<ExecuteHandlerDeps['runApprovedTier1Write']>;
  ownerDocumentSearch: OwnerDocumentSearch;
  orchestrator: ChatOrchestrator;
  chatDeps: ChatRpcDeps;
  /** D-214 close/compile hook, retained for plan cancellation and the existing
   * D-157 approval-staleness sweep. */
  executionCaseLifecycle: ExecutionCaseLifecycle;
  executionCaseVerificationRecorder:
    ComposedExecutionCases['verificationRecorder'];
  /** D-219 slice 9c — the boot hand-off for the owner-facing offer. The
   *  notification block is composed AFTER the chat substrate, so the block's
   *  owner pushes it here rather than this composer pulling it. Until it is
   *  called, the offer is never raised and never retired. */
  publishExecutionCaseOfferNotifier:
    ComposedExecutionCases['publishExecutionCaseOfferNotifier'];
  /** D-219 — the capture-only argument buffer, surfaced so the retention
   *  pruner can bound it. ⛔ No read path consumes it. */
  executionCaseArgumentStore: ComposedExecutionCases['argumentStore'];
  /** D-219 — the source-corpus retention sweep, narrowed to the one method so
   *  this hand-off cannot compile, rebuild, or delete a root. */
  executionCaseSourcePruner:
    Pick<ComposedExecutionCases['compiler'], 'pruneSourcesOlderThan'>;
  /** D-177 N.11 rule 5 (5.d hot-path) — the per-session forwarded-sender
   *  candidate index; slice D threads `candidates()` into the gateway's
   *  scoped-grant match context. */
  forwardedSenderIndex: SessionForwardedSenderIndex;
  /** D-315 §4.3 — one model call through the chat's privacy layer, for work
   *  held to the chat's standard outside a chat turn (ruling 30): the whole
   *  packet aliased as a turn's is — a tool result against the whole
   *  warehouse's contacts — on a ledger of its own; no call when aliasing
   *  fails; the answer mapped back. The mail facts' AI pass and Draft with AI. */
  readonly privateAiCall: ExecuteChatAiCall;
  /** D-410 slice 4a — the same call on a copy of one chat session's aliases, for a pass over text that session's model
   *  wrote (an AI automation's reply, which comes back with the real values restored); undefined when the session has
   *  none in this process. */
  readonly privateAiCallForSession: (session_id: string) => ExecuteChatAiCall | undefined;
}

/** Compose the chat substrate. Synchronous — no I/O at compose time;
 *  every dispatch path resolves through the late-bound getters. */
/** D-402 slices F3 and H4 — the chat's "not asked yet" reads a caller's standing "Always" for a recipe as it
 *  is now, and for the browsers its run would act in: a chat's run names no dish, so it takes its recipe's
 *  main dish's settings (D-319). An "Always" granted for other browsers does not stand. The same rule the
 *  question applies (`holdsStandingPreapproval`). */
export const chatStandingPreapproval = (getExecuteDeps: () => Pick<ExecuteHandlerDeps, 'triggerPreapprovals' | 'dishStore'> | undefined) =>
  (recipe: RecipeDefinition, source: ExecutionSource, nested?: ReadonlyMap<string, string>): boolean => {
    const caller = preapprovalCallerOf(source);
    const executeDeps = getExecuteDeps();
    const store = executeDeps?.triggerPreapprovals;
    if (caller === undefined || store === undefined) return false;
    const main = executeDeps?.dishStore?.listByRecipe(recipe.recipe_id).find((dish) => dish.is_default);
    return holdsStandingPreapproval({ store, caller, recipe_id: recipe.recipe_id, recipe_sha256: triggerPreapprovalRecipeSha256(recipe),
      browsers: runBrowsersOf(recipe, main?.config_overlay ?? {}), ...(nested !== undefined ? { nested } : {}) });
  };

export const composeChatOrchestrator = (
  deps: ComposeChatOrchestratorDeps,
): ChatOrchestratorBundle => {
  const {
    db,
    keys,
    eventBus,
    auditLog,
    serverInstanceId,
    recipeStore,
    llmConfig,
    getLlmConfig,
    llmQuota,
    llmAdapterRegistry,
    emptyTabProbe,
    pairedInstances,
    sharedStore,
    getContactStore,
    getCollectionRegistry,
    getEnrichmentStore,
    getUserMemoryStore,
    getMemoryRedactionStore,
    getOwnerClaimRecords,
    getMemoryEmbedder,
    getCrmRecordMirror,
    getConnectionStore,
    getExecutorConfig,
    getExecuteDeps,
    getContractStore,
    getWorkEntityResolver,
    getWorkEntityTargetedReadDeps,
    getWorkEntityCrudDeps,
    getCalendarWriteDeps,
    getWorkEntityEdgeStore,
  } = deps;

  // D-160 P2 + D-164 P4 — first-party middleware registry.
  // `registerPromptCacheMiddleware` lands on top of the first-party
  // bundle so the prompt-cache `before-turn` hook is reachable when its
  // consumers wire.
  //
  // D-160 O-5 (light slice) — the registry is now a LIVE consumer: it is
  // threaded into the orchestrator (below), which invokes the two
  // source-wired middlewares — `correction-learning` (before-turn) +
  // `personal-recipes` (after-turn) — at its turn seams via
  // `chat-stream-middleware.ts`. The orchestrator still owns the AI call
  // directly (`executeAiCall`, D-164 P6.0 (b)) — it does NOT run the
  // D-160 `runStream` pipeline; the two hooks are invoked inline. The
  // other registered middlewares (scope-search /
  // confidence-shape / prompt-cache) stay registered-but-unfed — their
  // producers are the heavy O-5 follow-ons + the D-164 P6 catalog
  // consumer.
  const middlewareRegistry = createMiddlewareRegistry();
  registerFirstPartyMiddlewares(middlewareRegistry);
  // Prefetch entity resolution (internal design notes):
  // wire the contact-backed search so the before-turn hook resolves entities
  // the user named and contributes them as labeled "verify" context — saving
  // a tool-call turn. Contributes nothing when no contact matches (zero-harm).
  // The fast-query FTS&RAM index that will replace this whole-warehouse scan is a
  // prefetch concern (D-167 §1.A).
  //
  // D-164 § 3 — also wire the REAL gate deps (contact-attribute template
  // matcher + warehouse data-presence probe + body renderer) so the
  // deterministic short-circuit FIRES: a chat turn whose answer is already in
  // the warehouse ("what is <Name>'s email?") resolves with ZERO LLM calls.
  // Replaces the no-op `DEFAULT_GATE_DEPS` (which always passed through). The
  // probe reads the same per-pair contact store as the prefetch. The
  // connection + enrichment getters feed ONLY the has-email family's
  // CRM-coverage check (the deterministic "no" fires just when no CRM contact
  // source — enrolled connection or surviving platform mirror — could
  // contradict the local store). The contract-scan getter feeds the P10
  // read-permission seam (surface scope = the policy cell that would admit
  // the equivalent storage read; late-bound off executeDeps so the seeded /
  // store-edited `contract.policy_matrix.*` cells apply once wired).
  registerPromptCacheMiddleware(middlewareRegistry, createPromptCacheGateDeps(getContactStore, getCollectionRegistry, getConnectionStore, getEnrichmentStore, () => getExecuteDeps()?.contractScan), {
    search: createContactPrefetchSearch(getContactStore),
  });

  // Codex P1 fold (D-137 P1.2 review) — always wire the chat sub-DEK
  // key provider when KeyManager exists, regardless of state. Provider
  // returns null while uninitialized/locked, which causes
  // `requireChatKey` to throw rather than falling through to a base64-
  // plaintext encoding. Chat content is the most personal-context-
  // dense surface in the substrate; the spec's "encrypted at rest"
  // contract MUST hold whenever the encryption substrate exists.
  const chatKeyProvider = keys ? keys.keyProvider('chat') : undefined;
  ensureChatSchema(db);
  ensureChatConnectionMcpAnnotationSchema(db);
  ensureChatInboundTokenSchema(db);
  const chatStore = createChatStore(db, chatKeyProvider, getLlmConfig);
  // D-405 slice 3 — the hints under answers the owner said "Not now" to. Every place that offers one
  // asks `hintHidden` (the row and the model's sentence are left out together); the rpc keeps the list.
  const chatHintStore = createChatHintStore(db);
  const hintHidden = (key: string): boolean => {
    try {
      return chatHintStore.hides(key, Date.now());
    } catch {
      return false;
    }
  };
  const getSpanAnchorDeps = composeSpanAnchor({ db, chatKeyProvider });
  // Same durable store threads into the dispatch gate, approval RPCs, and
  // session snapshots. Construction never resumes work: a row left `running`
  // by a prior process is reconciled to recovery-only `unknown`.
  const planApprovalStoreShared = createSqliteChatPlanStore(
    db,
    chatKeyProvider,
  );
  // D-336 slice Q — what each contact add and save made, by its turn or its AI app, and the
  // link a save gets to the contact the same place added under the same name.
  const claimLinkLedger = createClaimLinkLedger(db);
  const claimLinker = createClaimLinker({
    ledger: () => claimLinkLedger,
    memory: () => getUserMemoryStore?.(),
    contacts: () => getContactStore(),
    ownerRecords: () => getOwnerClaimRecords?.() ?? {},
    redactions: () => getMemoryRedactionStore?.(),
    bus: () => eventBus,
    // A turn that carries the conversation on after an approval is the reply it continues.
    rootTurnOf: (turn_id) => heldResultTurnStore.rootTurnOf?.(turn_id),
  });
  // D-174 R28 Slice A — onboarding default (model source). When a provider IS
  // configured but the user has never chosen a chat-model default, seed it to
  // the FIRST configured source (`slot_1` → `slot_2` → `free_pool`) so chat
  // works out of the box. Slot-faithful (NOT local-first): locality no longer
  // picks the default — `'local'` is a display badge, and routing collapses
  // local/byok, so the first slot is honoured whether local or remote. Fires
  // ONLY when unset (`updated_at === 0`); an explicit user choice always wins,
  // and it stays changeable in Settings → AI/Models → Preference.
  if (llmConfig && chatStore.getDefaultModelSourceId().updated_at === 0) {
    const derivedDefaultSourceId: ChatModelSourceId | undefined =
      llmConfig.slot_1 !== undefined
        ? 'slot_1'
        : llmConfig.slot_2 !== undefined
          ? 'slot_2'
          : (llmConfig.free_pool ?? []).length > 0
            ? 'free_pool'
            : undefined;
    if (derivedDefaultSourceId) {
      chatStore.setDefaultModelSourceId(derivedDefaultSourceId);
    }
  }
  const connectionMcpStore = createChatConnectionMcpStore(db);
  // D-327 — a key bound to an agreement that is its key's whole authority reads
  // its checklist from that agreement's grant rows. Over the SAME `db` the token
  // table lives in (the stateless-wrapper reasoning the backfill below gives),
  // so the reads land in the same preapproval read tracking as the token row.
  let keyAgreementCache: KeyAgreementLookup | undefined;
  const keyAgreements = (): KeyAgreementLookup =>
    keyAgreementCache ??= (() => {
      const contractStore = createContractStore(db);
      return createKeyAgreementLookup({
        definitions: createContractDefinitionStore(contractStore),
        grants: createContractGrantEntryStore(contractStore),
      });
    })();
  let inboundTokenStore: ChatInboundTokenStore;
  inboundTokenStore = createChatInboundTokenStore(db, {
    resolveKeyChecklist: (contract_id) => keyAgreements().resolveKeyChecklist(contract_id),
    ...(sharedStore
      ? {
          onAuthorityChanged: (token_id: string) =>
            sweepMcpRecipeCallbackRetention({
              store: sharedStore,
              inboundTokenStore,
              token_id,
            }).then(() => undefined),
        }
      : {}),
  });

  // ⛔⛔ BOOT BACKFILL — give every UNBOUND inbound token a contract, and
  // TRANSFER its lifecycle onto that contract rather than minting an empty
  // carrier. Always-contracted issuance was forward-only, so tokens already in
  // the field carry none — and those are exactly the ones nothing is watching:
  // `shouldMeterUse` requires a MINTED contract, so for them the contract
  // enforces nothing at all.
  //
  // Kicked HERE because this is where the token table is guaranteed to exist
  // (`createChatInboundTokenStore` runs its schema guard). `createContractStore`
  // is a stateless db wrapper — the same reasoning the storage composer states
  // for building a fresh one — so there is no boot-ordering dependency.
  //
  // ⚠ Idempotent (only `contract_id IS NULL` rows) and best-effort per row: a
  // failed row stays unbound and the next boot retries it. Never throws — one
  // bad row must not block startup.
  try {
    const backfill = backfillInboundTokenContracts(
      db,
      createContractDefinitionStore(createContractStore(db)),
    );
    if (backfill.unbound > 0) {
      console.warn(
        `[mcp-token-backfill] contracted ${backfill.bound}/${backfill.unbound} unbound tokens`
        + ` (${backfill.revoked} carried a revocation, ${backfill.failed} failed — retried next boot)`,
      );
    }
  } catch {
    // Best-effort; the sweep already swallows per-row failures.
  }

  // D-160 O-5 (light slice) — read view over the per-pair correction
  // stream (D-145 PB14) for the `correction-learning` middleware's
  // before-turn hook. The store is a stateless prepared-statement wrapper
  // over `db` with an idempotent `CREATE TABLE IF NOT EXISTS` schema, so
  // constructing it here (rather than threading the single instance
  // `wire-per-pair-stores.ts` builds for retention pruning through three
  // boot-composition files) is read-equivalent — SQLite is the only
  // source of truth — and keeps this wiring local to the chat composer,
  // matching how the chat-owned stores above are built straight from `db`.
  const correctionEventsStore = createCorrectionEventsStore(db);

  // D-167 P5 S4 — the per-pair session alias-ledger store (RAM-only, never
  // persisted, never synced) the always-on `pii-protect` / `pii-restore`
  // bookend hooks allocate against.
  const sessionLedgerStore = piiEgress.createSessionLedgerStore();
  /** D-219 item 2b — per-case singleflight for recipe drafting. Server-side
   *  because the panel's guard only covers one mounted instance. */
  const draftsInFlight = new Set<string>();

  // D-167 activation — the runtime `MetaField.privacy` source that replaces
  // `noopFieldPrivacyResolver`. D-170 persists decomposed entity schemas in the
  // local manifest store; this resolver reads their `privacy`-tagged fields per
  // egress packet and turns them into the `FieldPrivacyResolver` the
  // `pii-protect` hook applies at the wire seam. Like `sessionLedgerStore` above, a
  // second read-only store over the same per-pair `db` is behavior-identical to
  // the one the D-170 install path builds — SQLite is the single source of
  // truth, the schema bootstrap is idempotent, and the resolver reads live per
  // packet — so constructing it locally keeps this wiring off the shared compose
  // seams. Per packet: a scope whose installed entity schema carries
  // `privacy`-tagged `MetaField`s (authorable via the D-170 entity-field table)
  // gets those fields aliased; a scope with none resolves to `[]`, the alias pass
  // short-circuits, and the egress flow round-trips byte-identical (the no-op the
  // noop resolver always held).
  const fieldPrivacyResolver = createMetaFieldPrivacyResolverFromLocalManifestStore(
    createLocalManifestStore(db),
    // D-167 default-on PII protection: union the shipped first-party canonical /
    // CRM privacy-tagged schemas so a chat catalog-op result (e.g. a HubSpot
    // contact read) is aliased on egress with zero install — the per-pair
    // `local_manifest` only adds the user's own authored compositions on top.
    CANONICAL_PII_ENTITY_SCHEMAS,
    // ...and the built-in CRM catalogs' operation-id index so the resolver
    // matches the fully-qualified `recued-core/<vendor>.contact.read` tool name
    // those connection catalogs surface (they aren't in `local_manifest`).
    CANONICAL_PII_CATALOG_MANIFESTS,
    // D-167 E.1/P2 — the operation-FREE entity-marker privacy tags. With the P2
    // producers now stamping `__entity` (the 3 chat projections + the prefetch
    // gather), wiring these live lets the resolver alias a contact/deal record
    // by its inline marker WHEREVER it re-embeds (the candidate envelope + every
    // confidence-shape slot + the prefetch block) from ONE declaration — the
    // per-envelope re-declaration the explicit `CONTACT_SEARCH`/`DEAL_SEARCH`
    // paths carry (those STAY in P2; the resolver dedups `(path, kind)` so no
    // double-alias — retired in P3). Closes bench task 41.
    CANONICAL_PII_ENTITY_PRIVACY_TAGS,
  );

  // Codex W2.3 review P2 fold — filter annotation projection against
  // live MCP connections. A persisted annotation row whose underlying
  // D-125 connection has been deleted (or was never `kind='mcp'`)
  // would otherwise surface phantom Tier 3 tools in the chat catalog
  // until the row is manually removed. The filter scopes BOTH the
  // catalog projection (tier3Source) AND the orchestrator's
  // transparency-stream disabled-set derivation (annotationProvider),
  // so the two stay consistent.
  //
  // Closure timing: `getConnectionStore` resolves at dispatch time —
  // when undefined (dbless harness / pre-init window) the filter falls
  // open and the raw annotation list passes through.
  const listLiveMcpAnnotations = (): ReadonlyArray<ConnectionMcpAnnotationState> => {
    const all = connectionMcpStore.listAnnotations();
    const store = getConnectionStore();
    if (!store) return all;
    return all.filter((ann) => store.get('mcp', ann.connection_name) !== null);
  };

  // M-CHAT-2 → D-177 P2b — the Tier 3 direct connection-adapter dispatch
  // that lived here (`dispatchTier3Outbound` + a chat-local mcp handler
  // pool) is deleted: `createChatTier3Dispatch` now routes outbound MCP
  // calls through the run-ingredient kernel recipe + `handleExecute`
  // (via `getExecuteRecipe` below), so the commit Gateway + policy
  // verdict + preflight ask apply like every other dispatch and the
  // engine's own `connection.mcp` handler pool serves the wire call.

  // S1 (CRM mirror freshness) — a lazily-memoized read view over the housekeeping
  // state table (the same SQLite the reconciler writes). Mirrors `readTrustState`
  // below: the chat surface composes BEFORE `composeHousekeepingStores` ensures the
  // schema (compose-app-context order), so the store must NOT prepare statements at
  // compose time — retry-while-undefined picks the table up once housekeeping boots;
  // an absent table / db ⇒ `synced_at: null` (the never-synced semantics).
  let chatReconcileStateStore: HousekeepingStateStore | undefined;
  const reconcileSyncedAt = (
    vendor: string,
    entity: string,
    connection_name: string,
  ): number | null => {
    if (!chatReconcileStateStore) {
      if (!deps.db) return null;
      try {
        chatReconcileStateStore = createHousekeepingStateStore(deps.db);
      } catch {
        return null; // pre-housekeeping-boot window — table not yet created.
      }
    }
    return syncedAtFromReconcileState(
      chatReconcileStateStore.get(reconciliationTaskId(vendor, entity, connection_name)),
    );
  };

  // D-137 Trio #A — Tier 1 handlers + Tier 2 source/manifest/dispatch.
  // Late-bound getters resolve at dispatch time so the registry
  // composes before collection / executor / executeDeps are built.
  // ⛔⛔ D-228 slice 3 — ONE coverage lookup, TWO consumers, built ONCE.
  // The chat CATALOG withdraws a covered Tier-3 name and the Tier-3 DISPATCH
  // refuses it, and those two must answer identically: a name the catalog still
  // advertises but the dispatch refuses is a broken tool, and the reverse is the
  // weaker gate reachable by anyone who remembers the name. Two independently
  // built closures would be free to drift, which is precisely how
  // § 234.4p.16d's deps slice went wrong one subsystem over.
  //
  // Late-bound off the same getters everything else here uses, so a pack
  // installed mid-session takes effect on the next turn.
  const connectionMcpPackCoverage = (
    connection_name: string,
  ): ReadonlySet<string> | undefined => {
    const contractStore = getContractStore?.();
    const manifests = getExecutorConfig()?.manifests;
    if (!contractStore || !manifests) return undefined;
    return createChatConnectionPackCoverage({
      bindingStore: createConnectionCatalogBindingStore(contractStore),
      getManifest: (slug) => manifests.get(slug),
    })(connection_name);
  };

  let promptSchedules: PromptSchedules | undefined;
  let documentSearchIndex: DocumentSearchIndex | undefined;
  let browserPasses: BrowserPassStore | undefined;
  const chatToolHandlerDeps: ChatToolHandlerDeps = {
    // D-335 slice AG — a Browser Toolkit read runs beside the round's other reads while the
    // conversation's "Don't ask about browser actions" is on: nothing in it can ask the owner then.
    // A store that cannot be read says off: the read then takes its turn, as with the switch off.
    ...(deps.db ? { browserRequestPassLive: (session_id: string) => {
      try {
        return (browserPasses ??= createBrowserPassStore(deps.db)).requestPass(`chat:${session_id}`, Date.now()) !== undefined;
      } catch {
        return false;
      }
    } } : {}),
    // D-402 slice F3 — the caller's standing "Always" for a recipe as it is now: such a recipe runs
    // without asking, so a round waiting for the owner does not hold it back.
    standingPreapproval: chatStandingPreapproval(getExecuteDeps),
    // D-402 slice F4 — "Stop allowing" from the owner's chat: the execute deps' one composition (late-bound).
    stopAllowing: (input) => getExecuteDeps()?.stopAllowing?.(input),
    // D-339 slice 12a — the owner's chats' switch for a Body's numbers, as the run's gate reads it.
    bodyNumbers: () => getExecuteDeps()?.bodyNumbers,
    aiAppContractOf: (name) => getExecuteDeps()?.aiAppContractOf?.(name),
    tellsOfSignInMail: (source) => getExecuteDeps()?.tellsOfSignInMail?.(source),
    getDocumentSearchIndex: () => documentSearchIndex ??= createDocumentSearchIndex(deps.db),
    ...(deps.selectConnectedPdf ? { selectConnectedPdf: deps.selectConnectedPdf } : {}),
    getPromptSchedules: () => promptSchedules,
    getContactStore,
    getCollectionRegistry,
    ...(deps.readMailBody ? { readMailBody: deps.readMailBody } : {}),
    mailAttachments: (record, slug) => {
      const registry = getCollectionRegistry();
      return registry
        ? createMailAttachmentReader(registry, deps.annotationDeps?.store, legacyAttachmentsAmbiguousIn(registry))(record, slug)
        : { attachments: [], warnings: ['Attachment storage is unavailable.'] };
    },
    documentPacks: () => getExecuteDeps()?.contractScan?.('installed_pack', []) ?? [],
    // ⛔ D-225 § 9.5.1 — THE CHAT RAW-OP SOURCE NEVER HAD ITS PACK SCAN. The
    // source shipped with the scan optional ("absent ⇒ no raw ops") and nothing
    // here passed it, so from 2026-07-30 no installed pack action reached the
    // owner's chat in ANY catalog mode, while D-228 and D-247 were written
    // assuming it did. Live: "take a snapshot of the camera" searched three
    // times and was told nothing could. The same inventory `documentPacks`
    // reads; the gate still decides per op (`isOpGranted`), and lean-core, the
    // default, lists none of them: they are found through `tools.search`.
    scanInstalledPacks: () => getExecuteDeps()?.contractScan?.('installed_pack', []) ?? [],
    // D-337 slice L — the owner's standing rulings, for a recipe read before it runs.
    getContractScan: () => getExecuteDeps()?.contractScan,
    neutralWriteTargets: (crmAlias, verb) => {
      const execute = getExecuteDeps();
      return execute === undefined ? undefined : vendorNeutralWriteTargets({
        connectionStore: execute.connectionStore,
        profiles: execute.connectionOperationProfiles,
        localManifestStore: execute.localManifestStore,
      }, crmAlias, verb);
    },
    // D-172 P2 — `file.search`'s DEFAULT (session) scope reads this session's
    // own message rows for their attachments. Without it the tool would have
    // only the owner-wide scope, which is the one we deliberately made
    // opt-in — so the seam being wired is what keeps the safe default usable.
    getChatStore: () => chatStore,
    // D-192 Fork B — the owner-wide file scope now spans enrolled remote
    // Sources, not just the CAS collection. See `getFileViewResolver`.
    ...(deps.getFileViewResolver ? { getFileViewResolver: deps.getFileViewResolver } : {}),
    getAuditLog: () => auditLog,
    // D-198 Slice 4 — memory.write target + memory.search union source + the
    // redaction store (recall omits forgotten rows) + the realtime bus so an AI
    // memory write live-refreshes paired Memory lenses.
    ...(getUserMemoryStore ? { getUserMemoryStore } : {}),
    ...(getMemoryRedactionStore ? { getMemoryRedactionStore } : {}),
    ...(getOwnerClaimRecords ? { getOwnerClaimRecords } : {}),
    // D-336 slice O — the saves still waiting for the owner, which a held save is told of.
    getWaitingCalls: (tool: string) => listWaitingTier1Calls(getExecuteDeps() ?? {}, tool),
    // D-336 slice Q — a save linked to the contact its turn, or its AI app, added.
    onRecordMade: claimLinker.recordMade,
    ...(getMemoryEmbedder ? { getMemoryEmbedder } : {}),
    getEventBus: () => eventBus,
    getEnrichmentStore,
    // D-190 (generic reconciler MS3) — the CRM record mirror deal.search reads.
    ...(getCrmRecordMirror ? { getCrmRecordMirror } : {}),
    getRecipeStore: () => recipeStore,
    getExecutorConfig: () => {
      const executorConfig = getExecutorConfig();
      if (!executorConfig) {
        throw new Error('executorConfig not yet wired');
      }
      return executorConfig;
    },
    getExecuteRecipe: () => {
      const executeDeps = getExecuteDeps();
      return executeDeps
        ? async (req, internal) => await beginImport(executeDeps, req, internal) ?? handleExecute(executeDeps, req, internal)
        : undefined;
    },
    // D-193 amendment — `recipe.schedule`: the same handler the Run dialog uses,
    // with the recipe-existence check and the missing-pack refusal.
    getInstalledRecipeScheduler: () => {
      const scheduleDeps = deps.getScheduleDeps();
      if (scheduleDeps === undefined) return undefined;
      const contractScan = getExecuteDeps()?.contractScan;
      const manifests = getExecutorConfig()?.manifests;
      return createInstalledRecipeScheduler({
        scheduleDeps,
        recipeStore,
        ...(contractScan !== undefined && manifests !== undefined
          ? {
              packs: {
                scanInstalledPacks: () => contractScan('installed_pack', []),
                getManifest: (slug: string) => manifests.get(slug) ?? null,
              },
            }
          : {}),
      });
    },
    // D-259 § 7.4.3 — the SAME registry instance the executor and the MCP
    // stop use. Late-bound for the same reason as the executor above: this
    // composes before the executor exists. A SECOND instance here would mean
    // the chat door could not see the runs the other doors registered.
    getInFlightRegistry: () => getExecuteDeps()?.inFlightRegistry,
    // D-437 — and an import the owner's chat, or an app, began.
    getImports: () => getExecuteDeps()?.imports,
    // D-320 §3.5 — per catalog listing, the slots each recipe offers a choice of
    // connection for (the recipe tools' `connections` argument). Late-bound like
    // its neighbours; with no stores yet, no recipe offers one.
    connectionChoices: () => {
      const ex = getExecuteDeps();
      const contractScan = ex?.contractScan;
      const profiles = ex?.connectionOperationProfiles;
      const manifests = getExecutorConfig()?.manifests;
      if (contractScan === undefined || profiles === undefined || manifests === undefined) return () => [];
      return recipeConnectionChoices({
        contractScan,
        manifests: { get: (slug) => manifests.get(slug) ?? null },
        enrolled: new Set(profiles.list().map(([name]) => name)),
        displayName: (name) => ex?.connectionStore?.get('api', name)?.display_name,
        ...(ex?.packManifestOf !== undefined ? { packManifestOf: ex.packManifestOf } : {}),
        // D-320 ruling 20 — a vendor-neutral recipe's family, as the run picks for it.
        profiles,
        localManifestStore: ex?.localManifestStore,
      });
    },
    // D-225 § 9.5.1 step 2b — the raw-op dispatch deps, late-bound for the same
    // reason `getExecuteRecipe` is: this composes before the executor exists.
    // `dispatchRawOp` takes a Pick of the execute deps, so this is the same
    // handle, narrowed by the callee rather than here.
    getRawOpDispatchDeps: () => getExecuteDeps(),
    // D-255 — the SAME builder `mcp-server` calls, so the owner's chat catalog and
    // a door's MCP catalog derive canonical tools from one source. The owner is the
    // `user_self` contract and a door is another contract id; a second producer
    // here would be an owner/door branch by another name. Late-bound for the same
    // reason its neighbours are — this composes before the execute deps exist.
    getCanonicalOpTools: () => {
      const ex = getExecuteDeps();
      return canonicalOpToolsForConnections(
        ex?.connectionStore,
        resolveConnectionVendor,
        ex?.connectionOperationProfiles,
      );
    },
    preflightExternalRecipeDispatch: (recipe) => {
      const recordsStore = getExecuteDeps()?.recordsStore;
      if (recordsStore === undefined) return;
      assertRecordsNonOwnerRecipeExposure(
        recipe,
        'mcp',
        {
          isOperationId: (operationId) => recordsStore.isInstalledOperationId(operationId),
          isCatalogOperation: (catalogSlug, operationKey) =>
            recordsStore.isInstalledCatalogOperation(catalogSlug, operationKey),
        },
      );
    },
    getConnectionMcpAnnotations: () => listLiveMcpAnnotations(),
    // D-228 slice 3 — the dispatch half of the swap (the catalog half is on the
    // orchestrator below, and it is the SAME closure).
    connectionMcpPackCoverage,
    // D-187 AMENDMENT — the chat `enrichment.search` mcp-wire reject resolves a topic's
    // `enrichment.<topic>` grant against the chat's bound contract, gated to standing
    // policy contracts. The resolver is a stateless wrapper over the SAME contract store,
    // constructed on demand.
    getReadGrantResolver: () => {
      const cs = getContractStore?.();
      return cs ? createGatedReadGrantResolver(cs) : undefined;
    },
    // D-190 — the per-source enable toggle (`getIsScopeSourceEnabled`) was dropped;
    // `deal.search` / `contact.search` fan out over the bound CRM connections, and a
    // bound connection is already the opt-in. No per-vendor prefs lookup to wire.
    //
    // The GENERIC source enumerator: the bound CRM connections × the LIVE merged
    // vendor registry (built-ins + installed-pack `crm_alias` entities), resolved at
    // dispatch so an enroll / install is reflected next turn. Replaces the old
    // hardcoded hubspot/salesforce deal source list.
    getBoundCrmMirrorSources: (crmAlias) =>
      deriveBoundCrmMirrorSources(
        crmAlias,
        getConnectionStore(),
        liveVendorRegistry(getExecuteDeps()?.localManifestStore),
      ),
    // S1 — per-connection mirror freshness (last successful reconcile wall-clock).
    getCrmConnectionFreshness: (crmAlias) =>
      deriveBoundCrmConnections(
        crmAlias,
        getConnectionStore(),
        liveVendorRegistry(getExecuteDeps()?.localManifestStore),
      ).map((c) => ({
        connection_name: c.connection_name,
        vendor: c.vendor,
        entity: c.entity,
        synced_at: reconcileSyncedAt(c.vendor, c.entity, c.connection_name),
      })),
    // S3 — live-fetch a connection's current set (the SAME gated + audited + projected
    // canonical poll the reconciler uses), for stale / narrow-miss escalation. Only an
    // `ok` AND `complete` poll is authoritative: an INCOMPLETE poll (pagination did not
    // prove a full walk — same `complete` gate S2 delete-detection uses) may return an
    // empty / partial map that is NOT the vendor's true current set. Returning it would
    // make the escalation drop mirror rows + report a server-fresh zero; instead treat
    // incomplete like unavailable (`null`) so the caller keeps the mirror (graceful).
    // D-192 CRM escalation parity — the handler's dispatch `origin` threads verbatim
    // onto the poll's gated invoke (honest audit attribution + per-actor tightening).
    getCrmLiveRecords: async ({ vendor, entity, connection_name, origin }) => {
      const executeDeps = getExecuteDeps();
      if (!executeDeps) return null;
      const outcome = await runCanonicalWatchPoll(
        buildCanonicalPollDeps(executeDeps, getConnectionStore()),
        { vendor, entity, connection_name, ...(origin !== undefined ? { origin } : {}) },
      );
      return outcome.ok && outcome.complete ? outcome.records : null;
    },
    // D-192 CRM escalation parity — the S3 admission seam's catalog binding:
    // the connection's operation profile names its catalogs, the executor config
    // resolves the installed manifest of the one that lists `entity` (the SAME resolution
    // `runCanonicalWatchPoll` performs; unresolvable here fails the poll's own
    // config guards identically).
    getCrmEscalationBinding: (connection_name, entity) => {
      const executeDeps = getExecuteDeps();
      const profile = executeDeps?.connectionOperationProfiles?.get(connection_name);
      if (!executeDeps || !profile) return null;
      const catalogSlug = catalogListing(profile, entity, executeDeps.executorConfig.manifests);
      if (catalogSlug === undefined || catalogSlug.length === 0) return null;
      const manifest = executeDeps.executorConfig.manifests.get(catalogSlug) ?? null;
      return manifest === null ? null : { catalogSlug, manifest };
    },
    // D-192 read resolution — work.search / work.read deps (pure
    // pass-through of the app-context late-bound refs).
    ...(getWorkEntityResolver ? { getWorkEntityResolver } : {}),
    ...(getWorkEntityTargetedReadDeps ? { getWorkEntityTargetedReadDeps } : {}),
    ...(deps.getSituationAccess ? { getSituationAccess: deps.getSituationAccess } : {}),
    // D-410 slice 4a — an AI automation's turn reads its case's own email past the sphere fence (late-bound: the
    // automation is composed after the chat).
    aiAutomationCaseHolds: (automation, ref) => deps.getAiAutomation?.()?.caseHolds(automation, ref) === true,
    // …and the earlier emails of its conversation that its sender already has.
    aiAutomationReadsEarlier: (attached, ref) => deps.getAiAutomation?.()?.readsEarlier(attached, ref) === true,
    ...(deps.getOccasions ? { getOccasions: deps.getOccasions } : {}),
    ...(deps.getMailFacts ? { getMailFacts: deps.getMailFacts } : {}),
    ...(deps.getClosingRecords ? { getClosingRecords: deps.getClosingRecords } : {}),
    ...(deps.getGoals ? { getGoals: deps.getGoals } : {}),
    goalReads: (goal, name) => deps.getGoals?.()?.tools.reads(goal, name) === true,
    ...(getWorkEntityCrudDeps ? { getWorkEntityCrudDeps } : {}),
    // D-325 — the asset types behind `work.type` and an asset's `work.create`.
    getAssetTypes: () => assetTypes(db),
    ...(getCalendarWriteDeps ? { getCalendarWriteDeps } : {}),
    ...(getWorkEntityEdgeStore ? { getWorkEntityEdgeStore } : {}),
    // D-188 + the D-192 admission seam — a caller-triggered vendor
    // escalation never traverses the op-admission gate on the invoke
    // spine, so BOTH escalation families (the work-entity read tools
    // AND the CRM S3 leg) consult the SAME gate directly (late-bound
    // off execute deps): `isFrozenByPause` for the master pause and
    // `isOpGranted` for the governing contract's op axis. Absent
    // pre-wire/dbless ⇒ owner-chat escalations run pause- +
    // grant-unenforced (the admission gate's own degradation posture)
    // and EXTERNAL escalations refuse outright (fail closed).
    getOpAdmissionGate: () => getExecuteDeps()?.opAdmissionGate,
    // D-320 audit — and the contract's connection axis, so a door scoped to some
    // connections cannot escalate a read through another (late-bound, as above).
    getContractOverlay: () => getExecuteDeps()?.contractOverlay,
  };
  const chatToolRegistryInputs = buildChatToolRegistryInputs(chatToolHandlerDeps);
  /** D-410 part 5c, step 3 — what a booking case's free times and its booking read through: the installed catalogs, the
   *  pack connections, the raw-op dispatch, and the owner's zone, each read per call. */
  const caseFreeTimesDeps = (): CaseFreeTimesDeps => ({
    availableAt: (id,at) => deps.getAiAutomation?.()?.bookingCase.availableAt?.(id,at) ?? true,
    currentBooking: id => deps.getAiAutomation?.()?.bookingCase.currentBooking?.(id),
    manifestOf: (slug) => getExecutorConfig()?.manifests.get(slug) ?? undefined,
    contractScan: () => getExecuteDeps()?.contractScan,
    enrolled: () => {
      const profiles = getExecuteDeps()?.connectionOperationProfiles;
      return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
    },
    rawOpDispatch: chatToolRegistryInputs.rawOpDispatch,
    timeZone: () => ownerTimeZone(),
  });
  let assetVersionProbe: ReturnType<typeof buildChatTier1Handlers>['work.read'] | undefined;

  // D-182 F2 — op-aware `requires_kinds`. Kernel closed-kind ops resolve inline in
  // `deriveRecipeRequiresKinds`; this resolver covers the rest: canonical →
  // `connection`, and a Tier-P op → its installed pack's decomposed catalog kind.
  // `resolveCatalogSlug` reads live install state lazily (both `contractScan` +
  // `manifests` are late-bound). It is only invoked for Tier-P ops (a minority of
  // recipes), so the per-call `buildPackOpResolution` scan stays bounded — memoizing
  // it behind an install/uninstall invalidation signal is a later optimization.
  const opKindLookup = createOpKindLookup({
    lookup: chatToolRegistryInputs.manifestLookup,
    resolveCatalogSlug: (packRef) => {
      const scan = getExecuteDeps()?.contractScan;
      const manifests = getExecutorConfig()?.manifests;
      if (!scan || !manifests) return null;
      const resolution = buildPackOpResolution(
        () => scan('installed_pack', []),
        (slug) => manifests.get(slug),
      );
      return resolution.get(packRef)?.catalog_slug ?? null;
    },
  });

  // ⛔⛔ D-247 D8 — THE OWNER'S TIER-2 CATALOG, PROJECTED WITHOUT THE
  // `chat_exposed` FILTER, AND THIS IS THE POINT OF THE DECISION.
  //
  // `buildTier2ToolEntry` drops a hidden recipe BEFORE any grant is consulted,
  // and a filter applied downstream can only NARROW what the projection produced.
  // So an owner who explicitly granted a hidden recipe got nothing back: the flag
  // was still the gate D-247 exists to demote to a seed. Projecting the full set
  // and letting the `recipe.*` grant decide is what makes the grant authoritative
  // rather than advisory.
  //
  // ⚠ null for anything NOT owner-governed, leaving the registry's own
  // (still flag-filtered) entries in place. Nothing here can see another
  // caller's switches: an app's list is the MCP door's (`recipesSwitchedOn`).
  //
  // ⚠ Shared by BOTH owner exposure surfaces — the main catalog and
  // `tools.search`. Wiring one and not the other is a grant that works in the
  // catalog and silently does not in search.
  const tier2OwnerCatalog = (
    source?: ExecutionSource,
  ): ReadonlyArray<ToolEntry> | null => {
    if (source === undefined) return null;
    const gate = getExecuteDeps()?.opAdmissionGate;
    if (gate === undefined || !gate.isOwnerGoverned(source)) return null;
    const reachable = chatToolRegistryInputs.tier2GrantFilter(source);
    return buildTier2Catalog(
      chatToolRegistryInputs.tier2Source.listRecipes(),
      chatToolRegistryInputs.manifestLookup,
      opKindLookup,
      true,
      // The owner's own catalog: it names each slot's connections (D-320 ruling
      // 12), and its "Send from" hint says a refusal names the mailboxes.
      true,
    ).filter((entry) => reachable(entry.name));
  };

  // D-346 follow-up (2026-11-08) — what is installed but switched off for the OWNER: the
  // recipes the same projection holds that their grant does not admit, and the pack actions
  // they switched off. `tools.search` names these with where each is turned on; any other
  // source gets none, because a contract's app learns nothing about what is installed.
  const BODY_NUMBERS_TOOL = formatTier2ToolName(BODY_NUMBERS_RECIPE.publisher_id, BODY_NUMBERS_RECIPE.recipe_id);
  const ownerTurnedOff = (source?: ExecutionSource): ReadonlyArray<ToolsSearchTurnedOffEntry> => {
    // D-419 slice 3 — nor a goal's own turn: nobody is there to turn one on.
    if (source === undefined || goalWakeOf(source) !== undefined) return [];
    const gate = getExecuteDeps()?.opAdmissionGate;
    if (gate === undefined || !gate.isOwnerGoverned(source)) return [];
    const reachable = chatToolRegistryInputs.tier2GrantFilter(source);
    // An automation of theirs runs by itself whether or not their Chat may call it, so the search says which it is.
    const runsByItself = deps.getGoals?.()?.facts.runsByItself();
    const recipes = buildTier2Catalog(
      chatToolRegistryInputs.tier2Source.listRecipes(),
      chatToolRegistryInputs.manifestLookup,
      opKindLookup,
      true,
      true,
    )
      .filter((entry) => !reachable(entry.name))
      // D-339 slice 12a — a Body's numbers' recipe is turned on by the switch on every Body page.
      .map((entry) => {
        const automation = runsByItself?.(entry.name.slice(entry.name.indexOf('/') + 1));
        return { entry, tab: 'Recipes' as const, ...(automation !== undefined ? { automation } : {}),
          ...(entry.name === BODY_NUMBERS_TOOL ? { turn_on_under: BODY_NUMBERS_TURN_ON_UNDER } : {}) };
      });
    const actions = (chatToolRegistryInputs.rawOpTurnedOffSource(source) as ReadonlyArray<ToolEntry>)
      .map((entry) => ({ entry, tab: 'Ops' as const }));
    return [...recipes, ...actions];
  };

  // Use the same live grant for the chat catalog, dispatch and index probes.
  // Recall is a chat wrapper with its own kernel op. Other chat plumbing, such
  // as tools.search, has no primitive grant.
  const tier1GrantFilter = (name: string, source?: ExecutionSource): boolean => {
    const gate = getExecuteDeps()?.opAdmissionGate;
    if (gate === undefined || source === undefined) return true;
    if (name === RECALL_SEARCH_TOOL_NAME) return gate.isOpGranted(source, opGrantEntry('core.recall.search'));
    return !isTier1ToolName(name) || gate.isOpGranted(source, primitiveGrantEntry(name));
  };
  const admitTier1 = (name: string, ctx: ChatDispatchContext): boolean =>
    tier1GrantFilter(name, ctx.execution_source);

  // D-188 — every built-in tool call is refused while the owner's pause holds (a lockdown):
  // a turn already running when the owner paused, and an AI app's calls over MCP, in the words
  // a paused held write already reads (`registry-pause.ts`).
  const withServerPause = (registry: InternalToolRegistry): InternalToolRegistry =>
    (deps.isServerPaused === undefined
      ? registry
      : wrapRegistryWithPause(registry, (name) => (deps.isServerPaused!() ? pausedCallRefusal(name) : undefined)));

  // D-410 slice 4a — the automation's own tools (`case.reply`) are answered by name here, under the server's pause and
  // every view of the registry, so a held reply resumes once the owner approves it; no list shows them.
  // D-419 slice 3 — and a goal's own tools, for the same reason: an email it wrote goes once the owner says yes.
  const internalRegistry = withServerPause(wrapRegistryWithGoalTools(wrapRegistryWithAiAutomationTools(createInternalToolRegistry({
    tier1Handlers: chatToolRegistryInputs.tier1Handlers,
    // D-329 — a write's own refusal, asked before the owner is: the chat's proposals and
    // the MCP door's holds both call `checkBeforeAsking`.
    tier1Checks: chatToolRegistryInputs.tier1Checks,
    tier1AskLabels: chatToolRegistryInputs.tier1AskLabels,
    // D-336 slice G — what a held write meets, told to the AI and shown on its card and ask.
    tier1AskNotices: chatToolRegistryInputs.tier1AskNotices,
    // ⛔⛔ D-228 slice 5 — the contract gates Tier-1 primitives on the INTERNAL
    // chat channel too, not only `mcp_wire`. `buildInternalDispatchCtx` always
    // sets `execution_source` (a `(chat, user_self)` source), and
    // `resolveGrantGoverningContractId` maps that to `OWNER_CONTRACT_ID` — so
    // the principal here is the OWNER and the gate reads the owner's own rows.
    //
    // 🔑 SAFE BY CONSTRUCTION, and only because the seeding landed first: the
    // owner's author-default is permissive AND the boot reconcile writes an
    // explicit `granted:true` row per primitive, so this changes nothing until
    // the owner REVOKES one in Settings → Contracts. That revoke is the whole
    // point — "permissive, tightenable" had no enforcement on this channel.
    //
    // ⚠ Late-bound off execute deps, matching `getOpAdmissionGate` above:
    // pre-wire / dbless boots have no gate, and there the callback admits
    // rather than dark-booting a chat turn that has no contract substrate to
    // consult in the first place.
    admitTier1,
    // ⛔ D-247 D9 — the DISPATCH re-check. Visibility is filtered beside the
    // registry (three surfaces, each holding the turn's source); this is what
    // stops a name the model already holds from an earlier turn surviving a
    // revoke. Same late-binding as `admitTier1` above, for the same reason.
    //
    // D-247 D8 — `hidden`: its author keeps it from AIs, so only a caller's own switch lets it run. The owner's is read
    // below. An app's is in the contract its call runs under, which names each recipe on for it (`mcpKeyTools`).
    admitTier2: (name, ctx, hidden) => {
      const offeredOrOn = !hidden || ctx.contract_snapshot?.allowed_tools.includes(name) === true;
      const gate = getExecuteDeps()?.opAdmissionGate;
      if (gate === undefined || ctx.execution_source === undefined) return offeredOrOn;
      // ⛔⛔ ASK "IS THIS THE OWNER" BEFORE "IS IT GRANTED". `isOwnerRecipeGranted`
      // answers `false` for a DOOR structurally — its recipe authority is its
      // inbound token, not the owner's contract — so skipping this check would
      // refuse every Tier-2 dispatch on every door, a total outage that reads
      // like a working gate.
      if (!gate.isOwnerGoverned(ctx.execution_source)) return offeredOrOn;
      const slash = name.indexOf('/');
      if (slash <= 0 || slash === name.length - 1) return offeredOrOn;
      // D-419 slice 3 — a goal's own turn: the recipes it was proven to only read with, and no other.
      const goal = goalWakeOf(ctx.execution_source);
      if (goal !== undefined) return deps.getGoals?.()?.tools.reads(goal, name) === true;
      return gate.isOwnerRecipeGranted(
        ctx.execution_source,
        recipeGrantEntry(name.slice(0, slash), name.slice(slash + 1)),
      );
    },
    tier2Source: chatToolRegistryInputs.tier2Source,
    manifestLookup: chatToolRegistryInputs.manifestLookup,
    opKindLookup,
    tier2Dispatch: chatToolRegistryInputs.tier2Dispatch,
    // ⛔ D-228 slice 4 — no `tier3Dispatch` / `tier3Source`. The tier-3 catalog
    // projects empty since `tool_overrides` was deleted; wiring a source into a
    // producer that returns `[]` would only suggest it still does something.
  }), {
    [AI_AUTOMATION_REPLY_TOOL]: async (args, ctx) => {
      const automation = deps.getAiAutomation?.();
      if (automation === undefined || ctx.execution_source === undefined) {
        return { ok: false, reason: 'connection_unavailable', detail: 'The AI automation is not running, so the reply was not sent.' };
      }
      // Slice 4a — what the owner changed on the ask: a text they rewrote is theirs, not the draft the pass read. And
      // the Chat it was made in, where a reply the owner's hold keeps from going is kept as a draft (ruling 15).
      return automation.sendReply({
        source: ctx.execution_source, args, ...(ctx.owner_edits !== undefined ? { owner_edits: ctx.owner_edits } : {}),
        ...(ctx.session_id !== undefined ? { session_id: ctx.session_id } : {}),
        // D-410 slice 10 — a reply its cell let go is marked automatic (§5).
        ...(ctx.ai_automation_unreviewed === true ? { unreviewed: true } : {}),
      });
    },
    // D-410 slice 6 — the case's lookup: the op its reach names, on its pack's connection, through the raw-op dispatch
    // under the turn's own source, so the catalog gate writes the query and keeps only the sender's records (§6).
    [AI_AUTOMATION_LOOKUP_TOOL]: async (args, ctx) => runCaseLookup({
      manifestOf: (slug) => getExecutorConfig()?.manifests.get(slug) ?? undefined,
      contractScan: () => getExecuteDeps()?.contractScan,
      enrolled: () => {
        const profiles = getExecuteDeps()?.connectionOperationProfiles;
        return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
      },
      rawOpDispatch: chatToolRegistryInputs.rawOpDispatch,
      // D-410 slice 7, part 2 — a lookup that ran is kept for its turn by its name: its reply is learned by it (ruling 26).
      noteRead: (lookup, at) => {
        if (at.execution_source === undefined) return;
        deps.getAiAutomation?.()?.noteLookupRead({
          source: at.execution_source, lookup, ...(at.turn_id !== undefined ? { turn_id: at.turn_id } : {}),
        });
      },
    }, args, ctx),
    // D-410 slice 7, part 2 — the owner's notes, which the case's turn reads by number (ruling 26).
    // D-410 part 5c, step 3a — a booking case's free times: its app's read, on the app's connection, through the raw-op
    // dispatch under the turn's own source, kept to the day's free start times in the owner's zone.
    [AI_AUTOMATION_FREE_TIMES_TOOL]: async (args, ctx) => runCaseFreeTimes(caseFreeTimesDeps(), args, ctx),
    // D-410 part 5c, step 3b — a booking case's booking, as its automation's grid decided it: the app's call, marked for
    // that call, through the raw-op dispatch under the turn's own source; what the app answered moves the case.
    [AI_AUTOMATION_BOOK_TOOL]: async (args, ctx) => {
      const automation = deps.getAiAutomation?.();
      if (automation === undefined || ctx.execution_source === undefined) {
        return { ok: false, reason: 'connection_unavailable', detail: 'The AI automation is not running, so nothing was booked.' };
      }
      const { timeZone: _zone, ...lookup } = caseFreeTimesDeps();
      return runCaseBook({ ...lookup, case: automation.bookingCase, step: automation.stepBooking }, args, ctx);
    },
    [AI_AUTOMATION_NOTES_TOOL]: async (args, ctx) => {
      const automation = deps.getAiAutomation?.();
      if (automation === undefined || ctx.execution_source === undefined) {
        return { ok: false, reason: 'connection_unavailable', detail: 'The AI automation is not running, so its notes were not read.' };
      }
      return automation.readNotes({ source: ctx.execution_source, args, ...(ctx.turn_id !== undefined ? { turn_id: ctx.turn_id } : {}) });
    },
    // D-410 slice 12g, its second part, its third step — a comment's case: its thread as Recued keeps it; its reply,
    // posted under it through YouTube's pack, on the case's connection, marked for the call its case decided, so the
    // pack's gate does not ask the owner twice (`case-comment.ts`; ruling 35).
    [AI_AUTOMATION_COMMENT_TOOL]: async (_args, ctx) => {
      const automation = deps.getAiAutomation?.();
      if (automation === undefined || ctx.execution_source === undefined) {
        return { ok: false, reason: 'connection_unavailable', detail: 'The AI automation is not running, so the thread was not read.' };
      }
      return readCaseComment(automation.commentCase, ctx.execution_source);
    },
    [AI_AUTOMATION_COMMENT_REPLY_TOOL]: async (args, ctx) => {
      const automation = deps.getAiAutomation?.();
      if (automation === undefined || ctx.execution_source === undefined) {
        return { ok: false, reason: 'connection_unavailable', detail: 'The AI automation is not running, so nothing was posted.' };
      }
      return runCaseCommentReply({
        manifestOf: (slug) => getExecutorConfig()?.manifests.get(slug) ?? undefined,
        rawOpDispatch: chatToolRegistryInputs.rawOpDispatch,
        case: automation.commentCase,
      }, args, ctx);
    },
  }), () => deps.getGoals?.()?.tools));

  // D-247 D8 — the same registry, finding a recipe by its name whether or not its author offers it to AIs: for those who
  // ask the switch themselves. The chat: what its owner switched on runs, and what they have off is refused as turned off,
  // with the offer to turn it on (`admitTier2`). And the check before a switch goes on (`preflightExternalToolGrant`).
  // Read as a list has it, the first was listed to the owner's AI and answered "no entry", and the second refused every
  // recipe its author keeps from AIs (until 2026-12-23).
  // ⛔ By name alone. What is listed stays the authors' choice, to which `tier2OwnerCatalog` adds the owner's.
  const anyRecipeRegistry: InternalToolRegistry = {
    ...internalRegistry,
    getByName: (name) => internalRegistry.getByName(name, { hidden: () => true }),
  };

  // D-164 per-topic enrichment entries — CHAT-ONLY registry view. The
  // orchestrator (catalog build + tool-loop dispatch + tier/concurrency
  // resolution) sees per-topic `enrichment.<topic>` entries in place of
  // the `enrichment.search` umbrella; the RAW `internalRegistry` keeps
  // serving every MCP surface (returned from this wire + threaded via
  // `chatBundle.internalRegistry`), where the umbrella + per-token
  // visibility gates are unchanged. Trust reads go through a local
  // read view over the same SQLite table the housekeeping substrate
  // writes (the store is stateless — both views converge per read).
  // LAZY per the file-header late-resolution invariant: the chat
  // surface composes BEFORE `composeHousekeepingStores` ensures the
  // `enrichment_trust` schema (compose-app-context.ts order), so the
  // store must not prepare its statements at compose time. Memoized on
  // first successful creation; until the table exists, reads fall back
  // to the registry default (exactly the absent-row semantics).
  let chatTrustStore: ReturnType<typeof createTrustStore> | undefined;
  const readTrustState = (topic: EnrichmentTopic): EnrichmentTrustState => {
    if (!chatTrustStore) {
      try {
        chatTrustStore = createTrustStore(deps.db);
      } catch {
        // Creation fails only while the `enrichment_trust` table is
        // absent (statement prepare) — the pre-housekeeping boot
        // window. Absent table ≡ no persisted rows, so the registry
        // default IS the correct read. NOT a blanket fail-open: a read
        // error after a successful prepare propagates, and the
        // wrapper's per-topic catch hides the topic fail-closed (codex
        // review fold — a blanket default could expose a topic whose
        // persisted row says 'off').
        return resolveEnrichmentTrustDefault(topic, false);
      }
    }
    // `read(topic, false)` is exact for the OFF check the wrapper
    // gates on: a persisted row returns as-is, and the synthesised
    // default's `isAiSurface` flag only picks between 'manual'/'auto'
    // (both visible) — 'off' can only come from a persisted row or a
    // registry-declared `default_trust_state` (flag-independent). Same
    // flag-unknown reasoning as `TrustStore.write`'s first-write path.
    return chatTrustStore.read(topic, false).trust_state;
  };
  // Lever-2 — the ENV-global catalog projection (the per-source fallback +
  // back-compat for existing `RECUED_CHAT_CATALOG_MODE` deployments).
  const catalogProjection = parseChatCatalogProjectionEnv(process.env);
  // Lever-2 per-slot — the smart auto-default. ON by default as of 2026-07-03:
  // the "proven-safe" gate cleared both qwen3.7-plus (discovery 92%) and a weak
  // reasoning model (gemma-4-31b-it, 3-pass: free_pool→index holds routing,
  // over-search guard intact, reports/leancore-discovery-weakmodel-FINDING.md).
  // Set the value to the literal `0` to opt out; ONLY `0` disables (any other
  // value, incl. unset, enables — the symmetric inversion of the prior
  // `=== '1'`). A per-source override in Settings → AI/Models still wins over
  // the smart default either way.
  //
  // ⛔ DO NOT RESTATE THE MAP HERE. READ IT:
  // `CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE` (contracts) is the only statement of
  // which mode each source gets, and it has now moved TWICE under a comment that
  // named a value — `full` for BYOK slots, then `index` for every source, and as
  // of this correction (2026-08-18) `lean-core` for every source. Each revision
  // fixed the words and left the same defect in place, because the defect is
  // restating a value that lives somewhere else.
  //
  // ⚠ A stale value here is expensive in a specific way: it makes the DEFAULT
  // look like the costly branch, so a reader goes hunting for a knob that is
  // already on. The previous revision wrote exactly that warning one paragraph
  // below a restated map, and the map went stale anyway.
  //
  // Measured against the live wire (2026-08-05, bench seed, 2,146 recipes, BYOK
  // slot_1) — catalog prefix, and the input tokens it costs. ⚠ These are the
  // costs OF EACH MODE, not a claim about which one ships; the shipping default
  // is whatever the map says today:
  //
  //     full        520,418 chars  110,210 tok
  //     index       232,733 chars   49,091 tok
  //     lean-core    20,211 chars    5,140 tok
  //
  // ⚠ Precedence (resolveCatalogModeForSource): explicit override → smart
  // default (known source) → env-global `RECUED_CHAT_CATALOG_MODE` → full. With
  // smart-defaults ON the per-source default takes precedence over an env-global
  // mode for a KNOWN source, so `RECUED_CHAT_CATALOG_MODE` alone is INERT on a
  // pinned turn — thinning further (or at all, for an unpinned turn) needs
  // `RECUED_CHAT_CATALOG_SMART_DEFAULTS=0` alongside it, or a per-source
  // override.
  const catalogSmartDefaults = process.env.RECUED_CHAT_CATALOG_SMART_DEFAULTS !== '0';
  // Per-turn projection resolver bound into the orchestrator: each turn's mode
  // comes from its LLM source, resolved LIVE against the persisted per-source
  // overrides (`getLlmConfig()?.catalog_modes` — Phase 2) so a mode saved in
  // Settings → AI/Models routes the NEXT turn without a restart (matches the
  // D-174 R28 per-use config read). Precedence (in resolveCatalogModeForSource):
  // explicit per-source override → smart default (known source + flag on) →
  // env-global → full.
  const catalogProjectionForSource = (source: ChatModelSourceId | undefined) =>
    resolveCatalogProjectionForSource(source, getLlmConfig()?.catalog_modes, {
      smartDefaults: catalogSmartDefaults,
      envGlobalMode: catalogProjection.mode,
      ...(catalogProjection.indexDescriptionMaxChars !== undefined
        ? { indexDescriptionMaxChars: catalogProjection.indexDescriptionMaxChars }
        : {}),
    });
  // Per-turn system-prompt resolver — the owner's Settings → AI/Models override
  // when they authored one, else the surface's built-in default. Read LIVE off
  // `getLlmConfig()` for exactly the reason the projection above is: a prompt
  // saved in Settings must route the next turn without a server restart.
  const resolveSystemPrompt = (
    surface: LlmPromptSurface,
    options?: { readonly systemToolsAllowed?: boolean },
  ) => resolveLlmSystemPrompt(surface, getLlmConfig(), options ?? {});
  // The chat registry view the orchestrator consumes: enrichment per-topic
  // tools, then the tools.search recall meta-tool. The wrapper is composed
  // OUTSIDE the enrichment wrapper; the RAW `internalRegistry` the MCP wire +
  // door catalog read is untouched → chat-only. It's applied ONCE at
  // construction and CANNOT be per-turn.
  //
  // Phase 2 — tools.search is enabled ALWAYS, because per-source modes are now
  // LIVE: a user can flip any source full→index/lean-core mid-session via
  // `catalog_modes`, and a construction-time enable snapshot (Phase 1's
  // env-global + smart-defaults set) would go STALE and strand a freshly-leaned
  // turn with a `tools.search` guidance + a thinned catalog but the tool
  // un-dispatchable (a three-way break). Passing the full set of POSSIBLE
  // delivery modes (any source may take any of them at runtime) makes
  // `anyCatalogModeUsesToolsSearch` always true → the tool stays DISPATCHABLE on
  // the chat path. Safe: a `full` turn still drops tools.search from
  // PRESENTATION (buildChatMainTurnTools keys on the per-turn projection.mode),
  // so a full turn stays byte-identical, and tools.search is read-only /
  // chat-only / never presented on full turns.
  // D-323 — what every install offer reads per call: the owner's switch, and
  // what is installed.
  const installOffersEnabled = (): boolean => chatStore.getInstallOffersEnabled?.() ?? true;
  // ⛔ BOTH NAMES. A Records pack's row is keyed by its generated `records-<hash>` id; its own slug
  // (`body-signals`, the catalogue's) is `authored_pack_slug`. Read by slug alone, an installed Records
  // pack read as not installed: live (2026-11-18), chat offered Body signals with it installed, and D-404's
  // "<pack> is installed." could never show for one.
  const installedPackSlugs = (): ReadonlySet<string> => {
    const contracts = deps.getContractStore?.();
    return new Set(contracts === undefined ? [] : listInstalledPacks(contracts)
      .flatMap((row) => (row.authored_pack_slug !== undefined ? [row.pack_slug, row.authored_pack_slug] : [row.pack_slug])));
  };
  // D-404 slice A — whether the owner has a thing, active or lent, of any of these types: "none"
  // is what a thing step under an answer is offered for.
  const { hasThingOfTypes } = createThingTypeQueries(db);
  // D-405 slices 2 and 4 — whether any mailbox, calendar or file source is connected: the one fact the
  // chat's hints and the Set up page (`chat.setup.features`) both read (`next-steps/setup-features.ts`).
  const setupFeatureConnected = createSetupFeatureFacts({ db, getConnectionStore });
  // D-405 slice 8 — the hint keys earlier answers of a call's conversation carried, read once a turn: the
  // steps and offers the model's own searches make leave them out, never twice in one conversation (P3).
  const carriedHintKeys = createCarriedHintKeys(chatStore);
  // D-410 slice 4b — the Reply Desk's offer for its hint ("Get Reply Desk"), made as a pack a call needed is offered:
  // the owner's switch, certified publishers, never one installed, "Not now".
  const replyDeskOffers = deps.installOfferCatalogue === undefined ? undefined : createNeededPackOffers({
    catalogue: deps.installOfferCatalogue,
    enabled: installOffersEnabled,
    installedPackSlugs,
    hidden: hintHidden,
  });
  // D-405 slices 2 and 6 — whether the feature has any connected, for a hint: said only on the owner's
  // own turn (the guard D-404's steps use), while their "Suggest packs" switch is on (D-323 P7, shared
  // by ruling P3), and when chat may read that feature. One gate for a feature the owner's words name
  // and one the model's own search found none of, so the two never differ.
  const featureConnectedForHint = (feature: ChatSetupFeature, ctx: ChatDispatchContext): boolean | null => {
    if (!installOffersEnabled() || !admitTier1(SETUP_HINT_FEATURE_TOOLS[feature], ctx)) return null;
    try {
      chatToolRegistryInputs.ownerCatalogGuard(ctx.execution_source);
    } catch {
      return null;
    }
    return setupFeatureConnected(feature);
  };
  // D-323 — the OUTERMOST wrapper but one, so every call the chat makes, whichever
  // wrapper answers it, offers the packs it came back needing. D-404's thing steps sit
  // outside it: they only follow an empty search of the owner's things.
  const baseChatRegistry = wrapRegistryWithThingSteps(wrapRegistryWithNeededPackOffers(wrapRegistryWithRecallSearch(
    wrapChatRegistryForCatalogModes(
      wrapRegistryWithEnrichmentTopicTools(anyRecipeRegistry, {
        listTopicsWithRows: () =>
          getEnrichmentStore()?.listTopicsWithRows() ?? null,
        resolveTrustState: (topic) =>
          isEnrichmentTopic(topic) ? readTrustState(topic) : 'off',
      }),
      CHAT_CATALOG_DELIVERY_MODES,
      chatToolRegistryInputs.tier2GrantFilter,
      tier2OwnerCatalog,
      chatToolRegistryInputs.ownerCatalogGuard,
      // The SAME raw-action source `buildCatalog` presents and the dispatch
      // resolves by name, so search answers the same grant question.
      chatToolRegistryInputs.rawOpSource as (source?: ExecutionSource) => ReadonlyArray<ToolEntry>,
      // D-323 — the marketplace offers on a no-match: the owner's switch, the
      // catalogue copy, and what is installed, read per search.
      deps.installOfferCatalogue === undefined
        ? undefined
        : createInstallOfferSource({
            catalogue: deps.installOfferCatalogue,
            enabled: installOffersEnabled,
            installedPackSlugs,
            hasRecipe: (recipe_id) => deps.recipeStore.get(recipe_id) !== null,
            hidden: hintHidden,
            // D-405 slice 8 — an offer an earlier answer of the conversation made is not made again.
            carried: carriedHintKeys,
          }),
      // D-346 follow-up — what the owner switched off, so search says "turn it on".
      ownerTurnedOff,
      (connection, source) => {
        const store = getContractStore?.();
        const overlay = getExecuteDeps()?.contractOverlay;
        if (!store || !getExecutorConfig()?.connectionStore?.get('mcp', connection)
          || (source !== undefined && overlay?.admitsConnection(source, connection) === false)) return new Set();
        return new Set(createConnectionCatalogBindingStore(store).catalogsForConnection(connection));
      },
    ),
    {
      backend: createRecallSearchBackend(chatStore),
      // The contract substrate boots after chat composition. Resolve the live
      // store at dispatch time; the definition wrapper is stateless.
      getContractDefinitionStore: () => {
        const store = getContractStore?.();
        return store ? createContractDefinitionStore(store) : undefined;
      },
      isRecallGranted: (source) =>
        !isExecutionSource(source) || tier1GrantFilter(RECALL_SEARCH_TOOL_NAME, source),
      // D-198 §13 — a past `memory.*` row recalled says where its notes stand now
      // (removed, or replaced and by what). Late-bound like the stores themselves.
      describeMemoryNow: async (ids) => {
        const store = getUserMemoryStore?.();
        return store === undefined
          ? new Map<string, string>()
          : describeMemoryNow(store, getMemoryRedactionStore?.(), ids);
      },
    },
  ), deps.installOfferCatalogue === undefined
    ? undefined
    : {
        // A run or a schedule refused for a pack not installed, or a document
        // with no reader pack: those packs, offered on the owner's own turns.
        offers: createNeededPackOffers({
          catalogue: deps.installOfferCatalogue,
          enabled: installOffersEnabled,
          installedPackSlugs,
          hidden: hintHidden,
        }),
        ownerCatalogGuard: chatToolRegistryInputs.ownerCatalogGuard,
      }), {
    // D-404 slice A — "No Passport in Yours yet" under an answer whose search of the owner's
    // things found none, on the owner's own turns.
    types: () => assetTypes(db).list(),
    hasThingOfTypes,
    ownerCatalogGuard: chatToolRegistryInputs.ownerCatalogGuard,
    // D-405 slice 3 — a step the owner said "Not now" to is left out, its sentence with it.
    hidden: hintHidden,
    // D-405 slice 8 — and one an earlier answer of the conversation carried, the same way.
    carried: carriedHintKeys,
    // D-404 step 4 — the owner's things of these types, and whether each has a reading yet: its
    // readings map holds one, or its reading history does.
    thingsOfTypes: (typeIds) => {
      if (typeIds.length === 0) return [];
      const rows = db.prepare(`SELECT id, name, json_extract(data_blob,'$.readings') AS readings FROM ${ASSET_TABLE}
        WHERE class_id IN (${typeIds.map(() => '?').join(',')}) AND status IN ('active','lent') AND deleted_at IS NULL
        ORDER BY updated_at DESC LIMIT 20`).all(...typeIds) as Array<{ id: string; name: string; readings: string | null }>;
      const history = db.prepare('SELECT 1 FROM asset_reading_history WHERE asset_id = ? LIMIT 1');
      const anyReading = (json: string | null): boolean => {
        try {
          const readings = json === null ? null : JSON.parse(json) as unknown;
          return readings !== null && typeof readings === 'object' && Object.values(readings).some((value) => value !== null);
        } catch { return false; }
      };
      return rows.map((row) => ({ id: row.id, name: row.name, has_readings: anyReading(row.readings) || history.get(row.id) !== undefined }));
    },
    // D-404 step 4 — the certified packs extending a pack (`body-signals-apple-health` extends
    // `body-signals`), from D-323's catalogue copy; one not installed only while the owner lets chat
    // suggest packs (D-323 P7).
    feedingPacks: async (packSlug) => {
      if (deps.installOfferCatalogue === undefined) return [];
      const catalogue = await deps.installOfferCatalogue.ready(FIRST_CATALOGUE_WAIT_MS);
      if (catalogue === null) return [];
      const installed = installedPackSlugs();
      const suggest = installOffersEnabled();
      return catalogue.packs
        .filter((pack) => pack.publisher_certified && pack.slug.startsWith(`${packSlug}-`) && (installed.has(pack.slug) || suggest))
        .map((pack) => ({ slug: pack.slug, name: pack.name, publisher: pack.publisher_id, installed: installed.has(pack.slug) }));
    },
    // D-404 slice D — the installed recipe a tools.search match names, `<publisher>/<recipe_id>`
    // (a recipe id may hold a slash, so each slash is tried as the boundary, as the Tier-2 lookup does).
    recipeForTool: (toolName) => {
      for (let at = toolName.indexOf('/'); at > 0; at = toolName.indexOf('/', at + 1)) {
        const recipe = recipeStore.get(toolName.slice(at + 1));
        if (recipe !== null && recipe !== undefined) return recipe;
      }
      return null;
    },
  });
  const d214Experiment = readExecutionCaseExperimentEnv();
  if (!getSpanAnchorDeps) {
    throw new Error('D-214 span-anchor composition is unavailable');
  }
  // D-219 — which cases the owner already authored a recipe from. ⛔ A separate
  // table because a case row is a PROJECTION; keyed on `case_key` because
  // `case_id` is version-scoped. Read the store's header before touching either.
  const authoredStore = createExecutionCaseAuthoredStore(db);
  const executionCases = composeExecutionCases({
    db,
    getContactStore,
    ...(chatKeyProvider ? { chatKeyProvider } : {}),
    registry: baseChatRegistry,
    packActionOf: chatToolRegistryInputs.packActionOf,
    getSpanAnchorDeps,
    timeZone: () => ownerTimeZone(),
    ...(d214Experiment ? { experiment: d214Experiment } : {}),
    ...(process.env.RECUED_D214_EXPERIMENT_SECRET
      ? {
          experimentSecret:
            process.env.RECUED_D214_EXPERIMENT_SECRET,
        }
      : {}),
    // D-219 slice 9c — the owner's switch for the "worth remembering?" ask.
    // Read LIVE per candidate turn off the paired-instance roster, so a toggle
    // in Settings applies to the next turn without a reconnect. Absent store
    // (db-less boot) ⇒ the option is omitted entirely and the ask stays ON,
    // which is the registry default: no roster is not an opt-out.
    ...(pairedInstances
      ? {
          getOfferPrefsRoster: () =>
            pairedInstances
              .listAllActive()
              .map((row) => pairedInstances.getPrefs(row.instance_id)),
        }
      : {}),
  });
  // D-188 — outermost too: the chat's wrappers answer some calls themselves (`registry-pause.ts`).
  const chatRegistry = withServerPause(executionCases.registry);

  const chatEvents = broadcastEmitterFromBus(eventBus);
  const broadcast: ChatBroadcastEmitter = { emit(event) {
    promptSchedules?.recordFailure(event);
    chatEvents.emit(event);
  } };
  const selfSignature = {
    server_kind: 'recued' as const,
    version: process.env.RECUED_VERSION ?? '0.0.0',
    instance_id: serverInstanceId,
  };

  // D-164 P6.3/P6.4 + D-137 W2.4 § A.14 — direct `executeLLM` closure
  // the chat-orchestrator calls via `executeAiCall`. Pre-binds
  // llmConfig / quota / registry / tabProbe so the orchestrator's
  // narrow seam doesn't thread them. P6.4 deleted the per-stage adapter
  // factories the closure used to feed; the orchestrator now composes the
  // AI packet inline per P6.0 (b). D-191 retired chat force-local (the
  // local-only availability mask) — routing is honest to
  // slot_1/slot_2/free_pool and aliasing is the sole PII protection.

  const executeChatAiCall: ExecuteChatAiCall = async (
    manifest,
    input,
    opts,
  ) => {
    // D-188 — the emergency stop: no model call leaves while the owner's pause holds. Every chat
    // model call comes through here, so a turn already running stops at its next one (it ends on
    // `ChatServerPausedError` in plain words); the background AI that shares it is held upstream.
    if (deps.isServerPaused?.() === true) throw new ChatServerPausedError();
    // D-174 R28 — resolve config PER-USE (a live db read; getLlmConfig falls
    // back to the boot snapshot internally) so a slot saved mid-session routes
    // correctly WITHOUT a restart, instead of the frozen boot `llmConfig`.
    const cfg = getLlmConfig();
    if (!cfg) {
      throw new LLMError('AI_LLM_UNAVAILABLE', 'no LLM config configured', {});
    }
    // D-137 Trio #E — capture the single per-call `TokenUsage`.
    // `executeLLM`'s zero-retry policy guarantees at most one
    // successful call per invocation.
    let captured: TokenUsage | undefined;
    let finishReason: LLMFinishReason | undefined;
    let destination: { provider: string; model_id: string } | undefined;
    const captureUsage = (u: TokenUsage) => {
      captured = u;
      // D-250 § D — the same provider result also advances the owner's daily
      // counter, so the budget finally sees chat. See `addOwnerTokenUsage`.
      deps.addOwnerTokenUsage?.(u.total_tokens, opts?.budget_kind);
    };
    // The privacy wrapper has already prepared this instruction text. Select
    // its variant inside @recued/llm, after the actual source is resolved.
    const basePrompt = input['llm.system_prompt'];
    const offPrompt = typeof basePrompt === 'string' ? chatOffSystemPrompt(basePrompt, opts?.browser_action_mode === true) : basePrompt;
    const effectiveInput = { ...withClaudePrompt(input),
      ...(offPrompt !== basePrompt ? { 'llm.system_prompt_when_thinking_off': offPrompt } : {}) };
    // 'any' operates exclusively on this narrowed pool. The normal 'free'
    // policy still excludes every plan-backed model on other requests.
    const connectedPool = opts?.budget_kind === 'scheduled_prompt' && opts.account_pool === true;
    const scopedInput = connectedPool
      ? { ...effectiveInput, 'llm.force_layer': 'any', 'llm.pin_slot': undefined }
      : effectiveInput;
    let matchedSlot: import('@recued/llm').LLMSlot | undefined;
    const body = await executeLLM(manifest, scopedInput, {
      config: connectedPool ? accountPoolForSchedule(cfg) : cfg,
      adapters: llmAdapterRegistry,
      quota: llmQuota,
      tabProbe: emptyTabProbe,
      webChatSupported: false,
      onTokenUsage: captureUsage,
      onMatchResolved: ({ winner }) => {
        // executeLLM resolves a new winner on each fallback. On success the
        // last match is the destination of this call, even without usage.
        const slot = winner.slot;
        matchedSlot = slot;
        destination = { provider: slot.provider_name?.trim() || slot.provider, model_id: slot.model };
      },
      onFinishReason: reason => { finishReason = reason; },
      ...(process.env.RECUED_CHAT_OUTPUT_DIAGNOSTICS === '1' ? {
        onOutputDiagnostics: diagnostics => console.info(`[chat] output diagnostics ${JSON.stringify({
          ingredient: manifest.slug, ...diagnostics,
        })}`),
      } : {}),
      // Opt-in only; absent leaves `resolveLLMTimeoutMs` at its no-timer default.
      ...(opts?.timeout_ms !== undefined ? { timeout_ms: opts.timeout_ms } : {}),
      // D-343 — a newer turn took this brief over: its request ends now.
      ...(opts?.signal !== undefined ? { signal: opts.signal } : {}),
      // D-342 §70 — an owner's turn waits for its answer however long.
      ...(opts?.unbounded_wait === true ? { dispatcher: unboundedModelConnection() } : {}),
    }).catch((error: unknown) => {
      if (opts?.budget_kind === 'scheduled_prompt' && error instanceof LLMError) {
        const issue = scheduledModelIssue(error, cfg, llmQuota, connectedPool, matchedSlot, deps.aiAccountStatus);
        if (issue) throw new LLMError(error.code, error.message, { ...error.details, scheduled_model_issue: issue }, error.retryable);
      }
      throw error;
    });
    return {
      body,
      ...(captured ? { usage: tokenUsageToReport(captured) } : {}),
      ...(destination ? { egress_model: {
        ...destination,
        ...(captured?.answered_model && captured.answered_model !== destination.model_id
          ? { answered_model_id: captured.answered_model } : {}),
      } } : {}),
      ...(finishReason !== undefined ? { finish_reason: finishReason } : {}),
    };
  };
  // D-167 (recall path) — the whole-warehouse contact index the egress aliases
  // a tool result against. Shared by the chat turn and `privateAiCall`.
  const contactKnownValueIndex = createContactKnownValueIndexBuilder(
    getContactStore,
    getCrmRecordMirror ?? (() => undefined),
    () => liveVendorRegistry(getExecuteDeps()?.localManifestStore),
  );
  const voiceTranscription = llmConfig
    ? {
        readFile: async (record_id: string) => {
          const dataFileRead = getExecutorConfig()?.kernelDispatchers?.dataFileRead;
          if (!dataFileRead) {
            throw new Error('messenger voice transcription file.read unavailable');
          }
          return dataFileRead({ record_id });
        },
        transcribeDeps: {
          // D-174 R28 — live config (boot fallback) so a slot saved mid-session
          // applies WITHOUT a restart. A getter, not a snapshot: the consumer
          // passes this object straight into `transcribe` (no spread), so it
          // re-resolves per voice message.
          get config() { return getLlmConfig() ?? llmConfig; },
          adapters: createDefaultTranscriptionRegistry(),
          quota: llmQuota,
        } satisfies TranscribeDeps,
      }
    : undefined;

  // D-177 N.11 rule 5 (5.d hot-path) — per-session forwarded-sender
  // candidate index. The orchestrator records user chat turns into it;
  // slice D threads `candidates()` into the gateway's scoped-grant match
  // context. In-memory by design — a restart degrades scoped grants to
  // asking (5.f).
  const forwardedSenderIndex = createSessionForwardedSenderIndex();

  // D-177 N.11 rule 5 (5.c, slice C) — the scoped-grant parse hook's deps,
  // resolved LATE per turn (the contract store + executor manifests
  // bootstrap after the chat surface). All three stores present → the hook
  // is live; any absent → faithful no-op. The store wrappers are stateless
  // over the contract-store handle, so per-call construction is cheap and
  // always reads the live rows.
  const getScopedGrantParseDeps = (): ScopedGrantParseDeps | undefined => {
    const contractStore = getContractStore?.();
    const executorConfig = getExecutorConfig();
    const connectionStore = getConnectionStore();
    if (!contractStore || !executorConfig || !connectionStore) return undefined;
    return {
      suggestionStore: createScopedGrantSuggestionStore(contractStore),
      listManifests: () => {
        const registry = executorConfig.manifests;
        return registry.slugs().flatMap((slug) => {
          const manifest = registry.get(slug);
          return manifest ? [manifest] : [];
        });
      },
      connectionStore,
      bindingStore: createConnectionCatalogBindingStore(contractStore),
      emit: (event) => {
        eventBus.emit(event as Parameters<EventBus['emit']>[0]);
      },
    };
  };

  // One registry, two readers: the orchestrator decorator below marks turns
  // as they run, and `chatDeps` reports the set on `chat.sessions.list`.
  const sessionBusy = createChatSessionBusyRegistry(broadcast);

  // D-269 step 1 — the server's own zone for the `current_date` anchor. Built
  // here off the same `db` the chat store uses rather than threaded from the
  // storage context, because this module is also the one a db-less harness
  // skips: no db, no store, no dep, unchanged behaviour.
  const serverTimeZoneStore = createServerTimeZoneStore(db);
  /** The owner's time zone: the server's setting, or the host clock's under `follows_host`. ⚠ Resolved PER CALL, not
   *  captured: under `follows_host` a laptop that flew overnight anchors on where it woke up. */
  const ownerTimeZone = (): string => resolveServerTimeZone(
    serverTimeZoneStore.read(),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  // D-337 — runs held in the owner's messenger and email chats, which keep no tool-call rows.
  const heldRunWatchStore = createHeldRunWatchStore(db);
  // D-337 — each continuation's turn: the email door owes its answer by it, and a chat's next
  // turns are not told again of a call it has carried on from.
  const heldResultTurnStore = createHeldResultTurnStore(db);
  // D-337 ruling 4, design (a) — an LLM gateway request waits for the owner's answer to a call it
  // holds; every settled run is told to it (`runSettledSink` below).
  const heldRunWaiters = createHeldRunWaiters();
  // D-337 §7.10 — bound once the queue exists: the orchestrator's next turns carry untold calls.
  let carryHeldResults: ReturnType<typeof createCarriedHeldResults> | undefined;

  const readChatProcedure: import('../../chat-procedure-context.js').ReadChatProcedure = (ref, now) =>
    getWorkEntityCrudDeps?.()?.store.noteProcedures.use(ref, now) ?? null;
  // D-342 §70 — one watch for the owner's model calls: the turns start them, the queue says who waits on them.
  const modelCallWatch = createChatModelCallWatch();
  // D-406 — an email the owner picked for a message: the stored email in its mailbox, with the sender, subject and date it
  // holds, or null when the mailbox or the email is gone (`chat.send` then refuses in words).
  const pickedMail: NonNullable<ChatRpcDeps['pickedMail']> = (ref) => {
    const record = getCollectionRegistry()?.get('mail', ref.slug)?.get(ref.record_id);
    if (record === null || record === undefined) return null;
    return chatMailRefsOf([{ slug: ref.slug, record_id: ref.record_id, from: record.hot_fields.from,
      subject: record.hot_fields.subject, received_at: record.received_at }])[0] ?? null;
  };
  const executionOrchestrator = withChatSessionBusy(createChatOrchestrator({
    chatStore,
    readChatProcedure,
    modelCallWatch,
    ...(deps.resolveLinkedMailThreads ? { resolveLinkedMailThreads: deps.resolveLinkedMailThreads } : {}),
    ...(deps.mailboxIncarnation ? { mailboxIncarnation: deps.mailboxIncarnation } : {}),
    recipeTitle: (recipe_ref) => recipeToolTitle(recipeStore, recipe_ref),
    checkMessage: chatMessageCheck(getExecuteDeps),
    // 2026-12-16 (D-342 §81) — a pursuit's or a milestone's change named as what it is in the turn's own line.
    titleLabels: chatToolRegistryInputs.titleLabels,
    recipeActsInBrowser: (recipe_ref) => recipeToolActsInBrowser(recipeStore, recipe_ref),
    // Read per call: a pack installed since boot counts.
    recipeOnlyReads: (recipe) => recipeOnlyReads(recipeStore, recipe, serverPackOperations(getExecuteDeps())),
    revalidateProjectionRead: createProjectionVersionProbe({
      query: chatToolRegistryInputs.tier1Handlers['situation.query']!,
      fieldVersion: async (request, ctx) => deps.getSituationAccess?.()?.fieldVersion(request, ctx.execution_source),
      admit: ctx => admitTier1('situation.query', ctx),
      now: Date.now,
    }),
    revalidateAssetRead: async (id, version, ctx) => {
      // Same canonical admission and handler as the existing index probes.
      // Only unqualified, default local owner-asset reads reach this seam.
      if (!admitTier1('work.read', ctx)) return false;
      // Keep the canonical before/after scope fence, verb and collection
      // grants, but remove the targeted-reader capability from this probe.
      // Even a changed/legacy source can never start a vendor operation here.
      const handler = assetVersionProbe ??= buildChatTier1Handlers({
        ...chatToolHandlerDeps, getWorkEntityTargetedReadDeps: () => undefined,
      })['work.read'];
      if (!handler) return false;
      try {
        const current = await handler({ kind: 'asset', id }, ctx);
        return localAssetReadVersion(id, current) === version;
      } catch { return false; }
    },
    currentAssetAttachment: (assetId, fileRef) => {
      // Lazy: minimal compositions may not have the link table. This check
      // selects source context only; the reader still enforces every grant.
      try {
        return db.prepare(`SELECT 1 FROM ${LINK_TABLE} WHERE from_collection='asset' AND from_id=? AND to_collection='file' AND to_id=? AND role='attachment' LIMIT 1`)
          .get(assetId, fileRef) !== undefined;
      } catch { return undefined; }
    },
    // ⚠ Resolved PER TURN, not captured. Under `follows_host` the answer is the
    // host clock, so a laptop that flew overnight anchors on where it woke up.
    serverTimeZone: ownerTimeZone,
    automationRequests: () => getExecuteDeps()?.automationRequests,
    // D-259 §7.4.2 — read the singleton registry at TURN time. The source is
    // host-minted; deriving the same channel-session key used at registration
    // keeps a concurrent chat/messenger turn scoped to its own live work.
    // D-213 pointer arm — env-gated inside `buildPriorToolPointers`, so leaving
    // it bound here costs nothing when the flag is unset. Resolves the contract
    // store LAZILY for the same reason the recall lane above does: the contract
    // substrate boots after chat composition.
    buildPriorToolPointers: async (
      source: ExecutionSource,
      session_id: string,
      turn_id: string | undefined,
    ) => {
      const store = getContractStore?.();
      if (!store) return undefined;
      return buildPriorToolPointers(
        chatStore,
        createContractDefinitionStore(store),
        source,
        session_id,
        turn_id,
      );
    },
    // D-335 slice X — the Browser Toolkit's main tools are listed while a Bridge is connected.
    browserBridgeConnected: () => (getExecutorConfig()?.bridgeDispatcherRef?.()?.connectedBridges?.() ?? 0) > 0,
    // D-335 slice AK — of the pages a request names, those its turn reads before the first round:
    // every one while the conversation's "Don't ask about browser actions" is on (opening asks
    // nothing then), else those a tab already shows. A store that cannot be read says off.
    namedPagesReadable: (session_id: string, addresses: readonly string[]) => readableNamedPages(addresses, {
      connectedBridges: () => getExecutorConfig()?.bridgeDispatcherRef?.()?.connectedBridges?.() ?? 0,
      requestPassLive: () => {
        if (!deps.db) return false;
        try {
          return (browserPasses ??= createBrowserPassStore(deps.db)).requestPass(`chat:${session_id}`, Date.now()) !== undefined;
        } catch {
          return false;
        }
      },
      listTabs: async () => {
        const config = getExecutorConfig();
        if (config?.manifests === undefined) return undefined;
        return listHeldBrowserTabs({ dispatcher: config.bridgeDispatcherRef?.(), manifests: config.manifests,
          target: '*://*/*', run_id: `named-pages:${session_id}`, step_id: 'named-pages' });
      },
    }),
    buildInFlightContext: (source: ExecutionSource, telling?: ReadonlySet<string>) => joinInFlightContexts(
      getExecuteDeps()?.inFlightRegistry?.promptContext(
        deriveChannelSessionId(source),
      ),
      // Calls that stopped to wait and have since settled (or still wait):
      // without this the model repeats its own "queued" after the run is done.
      // D-337 — not one a continuation has carried this chat on from: it was told then. Nor one this
      // turn carries (`telling`): it is in front of the model now.
      buildWaitedCallsContext(chatStore.toolCalls, source, (session_id) =>
        new Set([...heldResultTurnStore.delivered(session_id), ...(telling ?? [])])),
    ),
    // D-337 §7.10 — the calls no model was told of (their continuation's model did not answer): the
    // conversation's next turn carries them. Bound once the queue exists, below.
    carriedHeldResults: (session_id: string) => carryHeldResults?.(session_id) ?? Promise.resolve(undefined),
    // Pre-seed INDEX. Probes the ordinary Tier-1 read handlers for the owner's
    // own distinctive terms and reports only WHICH STORES answered — never a
    // row, a title or a count. Two gates apply and neither is re-implemented
    // here: `admitTier1` (shared with the registry, above) and each handler's
    // own collection read-fence. ⛔ The fence answers `ok:TRUE` with an EMPTY
    // `matches` (the Tier-1 anti-loop invariant), so what keeps a revoked store
    // out of the line is the empty array, NOT the `ok` flag — see `hasHit`.
    // ── PRE-SEED INDEX: ON by default, `RECUED_CHAT_INDEX=0` disables ────────
    // 🔑 WHAT THIS BUYS, IN ONE SENTENCE: the probability that the model stops
    // at the store it PREFERS before reaching the one that holds the answer.
    // Everything below follows from that, including the zeroes.
    //
    // Measured (internal benchmarks, arms interleaved inside each batch):
    //   · answer in a NEGLECTED store, decoy in the preferred one:
    //     8/8 vs 1/8 (p=0.0014) — and correctness tracks store-choice exactly:
    //     the single control run that searched mail is the one that answered.
    //     The other seven searched memory, got a REAL hit on the term, and
    //     stopped: "I don't have a record of the notice period" is a truthful
    //     report of an incomplete search.
    //   · 4-sub-question request: 80/92 needles vs 56/92 (p=0.000089); the
    //     mechanism is visible in the calls — 3.5 stores searched vs 2.4
    //   · answer in recall: 24/26 vs 17/26 (p=0.039)
    //   · answer in MEMORY: 100% vs 100% — ZERO gain, because `memory.search`
    //     ran 10/10 without the index and 11/11 with it. Nothing to fix where
    //     the model already looks. `memory` likewise scored 23/23 in BOTH arms
    //     of the multi-task shape.
    //
    // ⇒ the honest range is +0 to +87 points, NOT a uniform lift. A fixture that
    // puts the answer in memory measures nothing; that is a property of the
    // fixture, not of the index.
    //
    // ⛔⛔ THE HARM MODE IS STRUCTURAL AND RETURNS SILENTLY. An INCOMPLETE index
    // is worse than none: when it could not name `recall.search`, the model
    // called that store 0/10 where the no-index control reached it 16/23 — the
    // line SUPPRESSED a tool the model otherwise used, because naming a subset
    // makes the unnamed read as absent. It is complete today only because every
    // probeable store is probed. If a store is ever added to the catalog and not
    // to `CHAT_INDEX_STORES`, or one becomes unprobeable, that failure comes
    // back with nothing failing — see the `work.search` exclusion note there.
    //
    // The off-switch exists so that is one env var, not a redeploy.
    ...(process.env.RECUED_CHAT_INDEX !== '0' ? {
    buildIndexContext: (
      userMessage: string,
      ctx: ChatDispatchContext,
      visibleItemIds: readonly string[],
    ) =>
      buildChatIndexContext(userMessage, ctx, async (store, term, probeCtx) => {
        // A probe key may carry a per-call discriminator (`work.search:note`);
        // admission and handler lookup both need the bare tool name.
        const probeTool = chatIndexProbeTool(store);
        if (!admitTier1(probeTool, probeCtx)) {
          return { ok: false as const, reason: 'channel_denied' as const };
        }
        // ⛔ recall.search is NOT in `tier1Handlers` — it is grafted on by
        // `wrapRegistryWithRecallSearch`, so it dispatches through the registry.
        //
        // 🔑 THE FRESH `turn_state` MAP IS THE WHOLE POINT. Recall's two-call
        // budget lives INSIDE that Map (`getTurnState` creates the counter in
        // whatever scratch it receives), and the model's own dispatches use the
        // turn's `streamState`. Handing the probe its own Map gives it its own
        // `search_calls: 0`, so probing costs the model NOTHING — and a fresh
        // Map per probe means N terms do not exhaust one shared allowance.
        // ⚠ A null/absent turn_state does NOT work: the handler returns
        // `guidedEmpty()` without searching, so the probe would report "no hit"
        // for every term — a dead probe that reads exactly like an empty store.
        // ⛔ recall.search is NOT in `tier1Handlers` — it is grafted on by
        // `wrapRegistryWithRecallSearch`, so it dispatches through the registry.
        //
        // TWO things must BOTH be right, and each fails silently on its own:
        //
        // 1. A FRESH `turn_state` Map. Recall's two-call budget lives INSIDE
        //    that Map (`getTurnState` creates the counter in whatever scratch it
        //    receives) and the model's own dispatches use the turn's
        //    `streamState`. Its own Map = its own `search_calls: 0`, so probing
        //    costs the model NOTHING, and a fresh Map PER probe stops N terms
        //    exhausting one allowance.
        // 2. The TURN SOURCE registered into that Map. The handler resolves its
        //    corpus scope from `state.turn_source` and the code says
        //    "`state.turn_source`, NEVER `ctx.execution_source`" — an authority
        //    boundary it refuses to take from the dispatch ctx. An unregistered
        //    Map resolves the scope to null and returns `guidedEmpty()` WITHOUT
        //    SEARCHING. ⚠ Measured: with (1) alone every term came back
        //    `matches: []` + "No matching recall item was found" — indisting-
        //    uishable from an empty store, so the index silently dropped the one
        //    store that held the answer. This is the same source the orchestrator
        //    registers for the real turn, not a widened one.
        if (probeTool === RECALL_SEARCH_TOOL_NAME) {
          const scratch = new Map<string, unknown>();
          if (probeCtx.execution_source !== undefined) {
            registerRecallTurnSource(scratch, probeCtx.execution_source);
          }
          // 3. THE VISIBLE ROWS registered into that same Map. The fresh Map
          //    that makes the probe free also gives it an EMPTY
          //    `visible_item_ids`, so without this the lane's
          //    `excluded_item_ids` is empty and the probe hits the current
          //    user row plus all three tail rows for every term the owner just
          //    typed — the self-match noise the old `session_relation` filter
          //    existed to suppress, and the reason that filter could be
          //    deleted only together with this line. Seeding it here means the
          //    probe and the model's own dispatches exclude the SAME rows by
          //    the SAME rule, so an own-session turn that has aged out of the
          //    tail is reachable by exactly one of them: the index.
          //    ⚗ Gated with the filter it replaces — see
          //    `chatIndexSessionRowsEnabled`. Registering while the filter is
          //    still on would change CONTROL, not just the treatment.
          if (chatIndexSessionRowsEnabled()) {
            registerVisibleInteractionItemIds(scratch, visibleItemIds);
          }
          return baseChatRegistry.dispatch(
            RECALL_SEARCH_TOOL_NAME,
            { query: term, sources: ['interaction'] },
            { ...probeCtx, turn_state: scratch },
          );
        }
        const handler = chatToolRegistryInputs.tier1Handlers[probeTool];
        if (handler === undefined) return { ok: false, reason: 'not_implemented' };
        // cap + 1 so `hasHit` can tell "some matches" from "too many to mean
        // anything here" — the per-owner replacement for a static word list.
        return handler(
          {
            query: term,
            limit: CHAT_INDEX_TOO_COMMON_CAP + 1,
            // Per-store probe args — see `CHAT_INDEX_PROBE_ARGS`. Without this
            // `file.search` probes its SESSION scope and answers empty forever.
            ...(CHAT_INDEX_PROBE_ARGS[store] ?? {}),
          },
          probeCtx,
        );
      }),
    } : {}),
    // D-405 slice 1 — a setup hint from the owner's message itself: the search the model would run of
    // the owner's things, by the words that named a type, through this same registry, so D-404's wrapper
    // decides the step and the owner's switches hold. The same switch check the index probes apply
    // first; a turn state of its own, so the probe costs the model's search budget nothing.
    buildSetupHint: (message: string, ctx: ChatDispatchContext) => promptSetupStep(message, {
      types: () => assetTypes(db).list(),
      search: async (query) => (admitTier1(SETUP_HINT_SEARCH_TOOL, ctx)
        ? baseChatRegistry.dispatch(SETUP_HINT_SEARCH_TOOL, { kind: 'asset', query }, { ...ctx, turn_state: new Map<string, unknown>() })
        : null),
      // D-405 slice 2 — whether the feature the owner asked about has any connected (the gate above).
      featureConnected: (feature) => featureConnectedForHint(feature, ctx),
      conversationHasFiles: async () => ctx.session_id !== undefined
        && (await chatStore.listMessagePage(ctx.session_id, SETUP_HINT_FILE_MESSAGES)).messages
          .some((message) => (message.attachments?.length ?? 0) > 0),
      // D-405 slice 3 — a feature the owner said "Not now" to (a thing's or a pack's is left out by the search).
      hidden: hintHidden,
      // D-410 slice 4b — "Get Reply Desk", for a message about answering the owner's customers: on the owner's own
      // turn only, by the guard D-404's steps and D-323's offers use.
      ...(replyDeskOffers === undefined ? {} : {
        replyDeskOffer: async () => {
          try {
            chatToolRegistryInputs.ownerCatalogGuard(ctx.execution_source);
          } catch {
            return null;
          }
          return (await replyDeskOffers([REPLY_DESK_PACK]))[0] ?? null;
        },
      }),
    }),
    // D-405 slice 6 — a feature the model's own search found none of the owner's in: the same gate and
    // fact as the words' (above), "Not now" left out.
    buildSearchedFeatureHint: (features, ctx) => searchedFeatureStep(features, {
      featureConnected: (feature) => featureConnectedForHint(feature, ctx),
      hidden: hintHidden,
    }),
    // D-172 P2 — names the files the chat tail carries, resolved LIVE from the
    // file collection so a since-deleted file drops out of the marker instead
    // of being offered to the model as an id that resolves to nothing.
    resolveFileNames: (ids) => {
      const names = new Map<string, string>();
      const collection = getCollectionRegistry()?.get('file', DATA_FILE_RECEIVED_SLUG) as
        | { get(id: string): { hot_fields?: { filename?: unknown } } | null }
        | undefined;
      if (!collection) return names;
      for (const id of ids) {
        const filename = collection.get(id)?.hot_fields?.filename;
        if (typeof filename === 'string' && filename.length > 0) names.set(id, filename);
      }
      return names;
    },
    // D-417 (F3) — how each came, read as its name is: which of a message's files a turn looks up first.
    resolveFileOrigins: (ids) => {
      const origins = new Map<string, string>();
      const collection = getCollectionRegistry()?.get('file', DATA_FILE_RECEIVED_SLUG);
      for (const id of ids) {
        const record = collection?.get(id) ?? null;
        if (record !== null) origins.set(id, String(record.hot_fields.origin ?? 'unknown'));
      }
      return origins;
    },
    /** The learned-bounds half of context fitting.
     *
     *  ⛔⛔ WHY THIS EXISTS AT ALL. `input_token_budget` is the one input to
     *  every trim in `chat-turn-executor.ts`, and a census (2026-09-03) found
     *  its only source, `slot.context_window_tokens`, is OWNER-TYPED ONLY — no
     *  model table, no probe, no default — and that the ONLY code that ever
     *  supplied the budget was the llm_gateway handler. So on ordinary chat it
     *  was undefined, `promptFits` short-circuited to true, and the whole
     *  fitting path was inert: hence the tail-eviction loop's own comment
     *  ("Normal chat never enters this branch"), a 113,616-token request that
     *  went out and was accepted, and ZERO `ChatContextLength` occurrences in
     *  1,546 stored bench reports. The guard was correct and starved.
     *
     *  ⛔ THE MINIMUM OVER CANDIDATES IS NOT TIMIDITY, IT IS THE ONLY SOUND
     *  ANSWER HERE. `matchLLM` picks among candidates using `deps.rng` and live
     *  quota, so resolving "the" slot before the call is a DIFFERENT DRAW from
     *  the one the call makes — budgeting to a slot that then loses the draw
     *  trims the prompt to the wrong endpoint's limit. Only the smallest known
     *  window is safe for every draw. An endpoint with nothing learned
     *  contributes nothing, so a fresh install stays exactly as it is today. */
    resolveInputTokenBudget: (route) =>
      resolveChatInputTokenBudget(getLlmConfig(), route),
    // 2026-12-21 — what a fold's own call may read: the same window, at the lowest ratio, with no floor.
    resolveBriefTokenBudget: (route) => resolveChatBriefTokenBudget(getLlmConfig(), route),
    forwardedSenderIndex,
    heldRunWatches: watchHeldRunsIn(heldRunWatchStore),
    // D-348 — each request of the owner's chats, and the calls it held, for chains to learn from.
    chainEvidence: () => getExecuteDeps()?.chainEvidence,
    // D-348 slice 4 — and the rules the owner accepted for it.
    chainRules: () => getExecuteDeps()?.chainRules,
    settleHeldCall: async ({ run_id, held, until, signal }) => {
      const settled = await heldRunWaiters.wait(run_id, until, signal);
      return settled === undefined ? undefined : settledHeldCallResult(settled, held);
    },
    getScopedGrantParseDeps,
    getSpanAnchorDeps,
    getExecutionCaseLifecycle:
      executionCases.getExecutionCaseLifecycle,
    // D-219 slice 9c — resolves undefined until a notification block is
    // published, so the offer halves stay faithful no-ops on a db-less or
    // notification-less boot.
    getExecutionCaseOfferLifecycle:
      executionCases.getExecutionCaseOfferLifecycle,
    ...(executionCases.getExecutionCaseAugmentationDeps
      ? {
          getExecutionCaseAugmentationDeps:
            executionCases.getExecutionCaseAugmentationDeps,
        }
      : {}),
    // D-219 — the ordinary-path precedent surface, live with no env at all.
    // This is the line that makes the corpus readable on a normal self-host;
    // `composeExecutionCases` supplies it iff no experiment is configured.
    ...(executionCases.getExecutionCasePrecedentDeps
      ? {
          getExecutionCasePrecedentDeps:
            executionCases.getExecutionCasePrecedentDeps,
        }
      : {}),
    ...(executionCases.getExecutionCaseProposalCritic
      ? {
          getExecutionCaseProposalCritic:
            executionCases.getExecutionCaseProposalCritic,
        }
      : {}),
    registry: chatRegistry,
    // D-225 § 9.8.1 — raw catalog ops, DERIVED per turn from the caller's
    // contract. The source fails closed on an absent turn source, so a bare
    // harness gets no raw ops rather than an unfiltered catalog.
    // D-228 slice 3 — the catalog half of the swap. SAME closure the Tier-3
    // dispatch got above; see its definition for why that matters.
    connectionMcpPackCoverage,
    rawOpSource: chatToolRegistryInputs.rawOpSource,
    tier1GrantFilter,
    // D-247 D9 — the Tier-2 reachability predicate, shared by `tools.search`
    // and the dispatch re-check.
    tier2GrantFilter: chatToolRegistryInputs.tier2GrantFilter,
    ownerCatalogGuard: chatToolRegistryInputs.ownerCatalogGuard,
    // ⛔⛔ D-247 D8 — THE OWNER'S TIER-2 CATALOG IS PROJECTED WITHOUT THE
    // `chat_exposed` FILTER, AND THIS IS THE WHOLE POINT OF THE DECISION.
    //
    // `buildTier2ToolEntry` drops a hidden recipe BEFORE any grant is consulted,
    // and a filter applied downstream can only NARROW what the projection
    // produced. So an owner who explicitly granted a hidden recipe got nothing:
    // the flag was still the gate D-247 exists to demote. Projecting the full set
    // here and letting the `recipe.*` grant decide is what makes the grant
    // authoritative rather than advisory.
    //
    // ⚠ Returns null for anything NOT owner-governed, which leaves the
    // registry's own (still `chat_exposed`-filtered) entries in place: nothing
    // here can see another caller's switches.
    tier2OwnerCatalog,
    // The paired dispatch half. Raw ops stay outside InternalToolRegistry
    // because their visible set is contract-derived per turn; the orchestrator
    // resolves the same source row before routing here.
    rawOpDispatch: chatToolRegistryInputs.rawOpDispatch,
    // Lever-2 (2026-07-02) — prototype catalog-delivery knob. `full`
    // (default) is the launch baseline; `RECUED_CHAT_CATALOG_MODE=index`
    // leans Tier-2 entries to slug+description for on-demand `tools.search`
    // expansion. Resolved once above (turn-invariant → D-164 prefix-safe).
    catalogProjection,
    // Lever-2 per-slot — resolve the per-turn projection from the turn's LLM
    // source (free_pool → index under the smart-default flag; BYOK slots →
    // full). Overrides `catalogProjection` per turn; the fallback stays it.
    catalogProjectionForSource,
    // The owner's Settings → AI/Models system prompt for the surface, read LIVE
    // off `getLlmConfig()` (same per-use pattern as the projection above), so a
    // prompt saved in Settings drives the NEXT turn with no restart. Only the
    // `chat` surface is resolved through here — the gateway resolves its own in
    // the HTTP handler, where `system_tools_allowed` is authoritative.
    resolveSystemPrompt,
    // Where approval requests go now, read each turn: a Telegram or email chat's prompt names
    // its own channel as where to answer them while they go there. The notification block is
    // composed after the chat, so it is read through the execution deps.
    approvalChannels: async () => (await getExecuteDeps()?.approvalChannelsNow?.()) ?? [],
    // D-338 — a conversation linked to Telegram, Slack or Discord holds notices the model cannot
    // see; its prompt says so, wherever the owner types in it.
    noticesHere: (sid: string) => conversationHoldsNotices(db, sid),
    broadcast,
    ...(auditLog ? { auditLog } : {}),
    selfSignature,
    // D-137 W2.3 § A.10 — same pre-filtered annotation list the Tier 3
    // catalog projection uses (above) — keeps both surfaces consistent.
    annotationProvider: () => listLiveMcpAnnotations(),
    // D-164 P6.3/P6.4 — chat-orchestrator owns inline AI-packet
    // composition + calls `executeLLM` directly via this closure (per
    // P6.0 (b) — no framework `compose-main-turn` seam). Pre-bound
    // with `LLMConfig` / adapters / quota / tab probe + token-usage
    // capture.
    executeAiCall: executeChatAiCall,
    ...(voiceTranscription ? { voiceTranscription } : {}),
    planApprovalStore: planApprovalStoreShared,
    readPendingApprovalRows: (sessionId) => planApprovalStoreShared.readPendingEvidenceRows(sessionId),
    readCancelledApprovalRows: (sessionId) => planApprovalStoreShared.readCancelledEvidenceRows(sessionId),
    readCompletedHeldActionRows: (sessionId) => planApprovalStoreShared.readCompletedHeldEvidenceRows(sessionId),
    // 2026-12-11 (D-343 §10.47) — the turn whose request a continuation's chain began with, for its records.
    requestRootTurnOf: (turn_id) => heldResultTurnStore.rootTurnOf?.(turn_id),
    // 2026-12-06 (D-343 §10.42) — what came of the writes a turn held, said beside the message it acted on.
    readTurnPlans: (sessionId, turnId) => planApprovalStoreShared.listForTurn(sessionId, turnId),
    // D-329 — a Tier-1 write is held as a write raw op is: its checkpoint, the receipt, and
    // the ask every approval channel shows, under the run id its proposal was stored with.
    holdTier1Write: createHoldTier1Write(getExecuteDeps),
    // D-433 — all that a reply changes is one approval. `RECUED_CHAT_ONE_CARD=0` asks change by change, as before.
    changesOnOneCard: process.env.RECUED_CHAT_ONE_CARD !== '0',
    // D-343 — a work row's qualified id when it is Recued's own, so its change says it stays here.
    localWorkId: (kind, id) => {
      const store = getWorkEntityCrudDeps?.()?.store;
      if (store === undefined) return undefined;
      const row = kind === 'task' ? store.readTask(id) : kind === 'note' ? store.readNote(id) : kind === 'commitment' ? store.readCommitment(id)
        : kind === 'project' ? store.readProject(id) : kind === 'booking' ? store.readBooking(id) : null;
      if (row === null || row.source_id !== RECUED_BUILTIN_SOURCE_ID(kind as WorkEntityKind)) return undefined;
      return qualifyWorkEntityId({ kind: kind as WorkEntityKind, source_id: row.source_id, local_id: row.id });
    },
    // D-343 — a task's due date before a change, for its approval ("today → Sun 15 Nov, 17:00").
    taskDueBefore: (id) => {
      const store = getWorkEntityCrudDeps?.()?.store;
      if (store === undefined) return undefined;
      const qualified = parseQualifiedWorkEntityId(id);
      const local = qualified === null ? id : qualified.kind === 'task' && qualified.identity === 'local' ? qualified.record_id : undefined;
      const row = local === undefined ? null : store.readTask(local);
      return row === null ? undefined : row.due_at ?? null;
    },
    // D-329 §3.4 — a standing write rule the owner accepted stands in for that ask; else (D-177
    // N.15) the kind grant "Allow in this chat" the owner gave this conversation.
    useWriteRule: (source, tool, args) => useWriteRule(getExecuteDeps()?.writeRules, source, tool, args)
      ?? useTier1KindGrant(getExecuteDeps()?.sessionGrantResolver, source, tool, args),
    // D-341 — the pre-approval a held write's ask offers, which its card offers too; else (D-177
    // N.15) the kind grant the owner's own chat's ask offers ("Allow in this chat").
    holdAlwaysAllow: (source, tool, args) => scheduledPromptHoldAlwaysAllow(getExecuteDeps() ?? {}, source, tool, args)
      ?? tier1KindGrantHoldAnswer(getExecuteDeps()?.sessionGrantResolver, source, tool, args),
    // D-410 slice 1a — Pause AI, for the cell decision on a Tier-1 write inside an AI automation.
    aiAutomationPaused: (automation_id) => getExecuteDeps()?.aiAutomationPaused?.(automation_id),
    // D-410 slice 10, part 4 — and its Auto, read live from its dish as the pause is.
    aiAutomationAutoOn: (automation_id) => getExecuteDeps()?.aiAutomationAutoOn?.(automation_id),
    // D-410 slice 4a — a case the owner holds only looks and drafts (ruling 15), read live from the service.
    aiAutomationCaseHeld: (case_id) => deps.getAiAutomation?.()?.caseHeld(case_id),
    // D-410 slice 4a — each Tier-1 write a case's turn asks for, into its automation's log.
    aiAutomationActionLog: (entry) => {
      void deps.getAiAutomation?.()?.logAction(entry)
        .catch((error: unknown) => console.warn('[ai-automation] an action was not logged', error));
    },
    // 2026-12-25 — and what one that ran by itself came to, when it was not done.
    aiAutomationRan: (entry) => {
      void deps.getAiAutomation?.()?.ran(entry)
        .catch((error: unknown) => console.warn('[ai-automation] what an action came to was not logged', error));
    },
    // D-410 §15.5 (2026-12-17) — and each it is about to hold, noted before its ask goes, for a messenger's line.
    aiAutomationNoteHold: (entry) => { deps.getAiAutomation?.()?.noteHeldCall(entry); },
    // D-419 slice 3 — what a goal's turn may do, late-bound: the goals are composed after the Chat.
    goalTools: () => deps.getGoals?.()?.tools,
    // D-410 §6 — which earlier emails of its conversation a case's turn may open, and the one opened for it.
    aiAutomationReadsEarlier: (attached, ref) => deps.getAiAutomation?.()?.readsEarlier(attached, ref) === true,
    aiAutomationAnsweredEmail: (attached) => deps.getAiAutomation?.()?.answeredEmail(attached),
    // …or, in a reminder's turn, the reply it follows up.
    aiAutomationRepliedEmail: (source, attached) => deps.getAiAutomation?.()?.repliedEmail(source, attached),
    // D-410 §4.1 — what a case's turn is told and given as it begins, which may be long after it was queued.
    aiAutomationTurnBegins: async (input) => {
      const begun = await deps.getAiAutomation?.()?.turnBegins(input);
      // Its own email stays first: the reply answers the first attached.
      return begun === undefined ? undefined
        : { message: begun.message, mail_refs: [...input.attached.slice(0, 1), ...begun.earlier.flatMap((ref) => pickedMail(ref) ?? [])] };
    },
    // D-410 slice 4a — a case's call, filled in from the case before the gate (a reply's recipient and its email).
    aiAutomationPrepareCall: async (input) => deps.getAiAutomation?.()?.prepareCall({
      ...input,
      // D-410 part 5c, step 3b — a booking's time is read against its case's free times before anything is asked.
      freeTimesOf: (day) => runCaseFreeTimes(caseFreeTimesDeps(), { day }, {
        channel: 'internal_function_call', execution_source: input.source,
      }),
    }),
    // D-410 slice 7 — what the automation has learned of a call its case's turn makes (ruling 24), read live.
    aiAutomationLearning: (input) => deps.getAiAutomation?.()?.learningFor(input),
    // D-410 slice 10 — whether the automation is past one of its limits, read as its call would go (§4, §5).
    aiAutomationPastLimit: (input) => deps.getAiAutomation?.()?.pastLimit(input),
    // D-410 slice 10 — and keep what waits past them for the automation's batch, one ask an hour.
    aiAutomationKeepPastLimit: (automation_id, call) => deps.getAiAutomation?.()?.keepPastLimit(automation_id, call) ?? false,
    // D-410 slice 10 — and keep a call its Notify first cell lets go at its time as the automation's item (§4.1).
    aiAutomationKeepNotifyFirst: (decision, call) => deps.getAiAutomation?.()?.keepForItsTime(decision, call) ?? false,
    // D-410 slice 10, step 2d — and one timed for "Your day" or Close the day only while that message reaches the owner
    // beyond the app.
    aiAutomationMessageOn: async (timing) => await deps.getAiAutomation?.()?.messageOn(timing) ?? false,
    // D-410 slice 4b — an automation's name, for its asks ("Your AI automation “Front desk” wants to …").
    aiAutomationName: (automation_id) => deps.getAiAutomation?.()?.automationNameOf(automation_id),
    // D-341 slice B3 — and, for a scheduled prompt, the prompt's own standing pre-approval.
    useTriggerPreapproval: (source, tool, args) => {
      const executeDeps = getExecuteDeps();
      return createScheduledPromptPreapprovalUse({
        store: executeDeps?.triggerPreapprovals,
        ...(executeDeps?.auditLog !== undefined ? { auditLog: executeDeps.auditLog } : {}),
      })(source, tool, args);
    },
    getResourceReview: () => getExecuteDeps()?.executorConfig.resourceReview,
    validateLocalMutation: (source, tool) => {
      const authority = getExecuteDeps()?.approvalResumeAuthority?.resolve({
        execution_source: source, required_bearer_tool_names: [tool], require_live_owner_credential: true,
      });
      if (!authority?.admitted) throw new Error(authority?.detail ?? 'The original Chat write authority is unavailable.');
    },
    // D-160 O-5 (light slice) — the live middleware registry + the
    // existing per-pair source the orchestrator feeds to the
    // `correction-learning` (before-turn) and `personal-recipes`
    // (after-turn) hooks. `getContactStore` reuses the same late-bound
    // getter the tool-registry inputs consume (resolves at dispatch
    // time); the correction store is a local SQLite read view.
    ...(deps.getSituationAccess ? { getSituationAccess: deps.getSituationAccess } : {}),
    // D-343 (2026-11-15) — a closing marks what any conversation already recorded for its day.
    ...(deps.getClosingRecords ? { getClosingRecords: deps.getClosingRecords } : {}),
    middlewareRegistry,
    getCorrectionEventsStore: () => correctionEventsStore,
    getContactStore,
    // D-167 P5 S4 + activation — wire the always-on PII bookends + the
    // wire-seam egress enactment, now fed the LIVE `fieldPrivacyResolver`
    // (above) in place of `noopFieldPrivacyResolver`. The seam was already LIVE
    // (D-160 S2/S3 routes the turn through `runStream`); supplying a real
    // resolver lights it up — the alias pass fires the moment an installed
    // entity schema carries a `privacy`-tagged `MetaField`, and tags nothing
    // (every packet round-trips unchanged) until then.
    piiLedgerStore: sessionLedgerStore,
    fieldPrivacyResolver,
    // D-167 (recall path) — the recall-index builder the PII egress uses to alias a
    // `memory.*` result against the warehouse, closing the cross-session memory-recall
    // leak. Reuses the same late-bound `getContactStore` the prefetch search consumes;
    // built lazily + per-turn-memoized inside the egress plan. Tier 2 also feeds it the
    // CRM record mirror: a CRM contact produces NO `contacts` row (`ContactSource` has
    // no CRM member), so a person who lives only in your CRM was invisible to the
    // contact-derived index and their name / phone egressed raw out of a recalled
    // memory body. Optional — a server with no CRM connection degrades to contact-only.
    // The registry MUST be the LIVE merged one (same source as the CRM mirror-source
    // enumerator above): a pack-declared CRM (Zoho / Dynamics) lifts into a per-install
    // registry, never the frozen `CONNECTION_VENDOR_ENTITIES`, but the housekeeping
    // reconciler still writes its `crm_record_mirror` rows — so seeding off the static
    // array would leave those scopes unenumerated and egress those people raw.
    getContactKnownValueIndex: contactKnownValueIndex,
  }), sessionBusy);

  const privateAiCall = createPrivateAiCall({
    execute: executeChatAiCall,
    resolver: fieldPrivacyResolver,
    getContactKnownValueIndex: contactKnownValueIndex,
  });
  // D-410 slice 4a — on a copy of the live session ledger, read and never written (`createSessionPrivateAiCall`; the
  // drafting note below says why never the live one).
  const privateAiCallForSession = createSessionPrivateAiCall({
    execute: executeChatAiCall,
    resolver: fieldPrivacyResolver,
    getContactKnownValueIndex: contactKnownValueIndex,
    sessionLedgers: sessionLedgerStore,
  });

  const messengerBridge = createChatMessengerBridge({
    // D-342 §72 — "typing…" in a messenger conversation while the turn after an approval answers there.
    startTyping: startMessengerTyping,
    db, store: chatStore, getKey: chatKeyProvider, broadcast, signature: selfSignature,
    // D-188 — no reply leaves for a messenger while the owner's pause holds.
    ...(deps.isServerPaused !== undefined ? { isPaused: deps.isServerPaused } : {}),
    ...(deps.publicBaseUrl !== undefined ? { publicBaseUrl: deps.publicBaseUrl } : {}),
    ...(deps.mailboxTakesDrafts !== undefined ? { mailboxTakesDrafts: deps.mailboxTakesDrafts } : {}),
  });
  // D-433 — one question, asked by the turn that would tell of a line and by the list that shows the turn.
  const cardHasOpenLine = (session_id: string, card: string): Promise<boolean> =>
    cardIsOpen(planApprovalStoreShared, getExecuteDeps()?.gatedActionStore, session_id, card);
  // D-188 — no chat turn starts while the owner's pause holds (a lockdown); it waits for Resume.
  const orchestrator = withQueuedChatTurns(executionOrchestrator, { db, store: chatStore, getKey: chatKeyProvider, broadcast, messengerBridge, readChatProcedure,
    modelCallWatch, cardIsOpen: cardHasOpenLine,
    ...(deps.isServerPaused !== undefined ? { isPaused: deps.isServerPaused } : {}) });
  // D-338 — after the bridge, which owns the bindings a notice is matched against.
  const chatNotices = createChatNotices({
    db,
    chatStore,
    accountFor: createMessengerAccountResolver(),
    keyReady: () => {
      if (!chatKeyProvider) return true;
      try { return chatKeyProvider() !== null; } catch { return false; }
    },
    signature: selfSignature,
    broadcast,
  });
  const openNoticeConversation = createNoticeConversationOpener({ chatStore, signature: selfSignature, broadcast });

  // D-344 slice D — a schedule's model, read against the live configuration as the chat's default is.
  const modelPrefFor: ModelPrefFor = (source_id) => {
    const routing = resolveDefaultModelSourceId(getLlmConfig(), source_id);
    return { current: routing.layer, ...(routing.model_hint !== undefined ? { model_hint: routing.model_hint } : {}) };
  };
  promptSchedules = createPromptSchedules({ db, store: chatStore, queue: orchestrator.turnQueue!,
    instanceId: selfSignature.instance_id,
    runTurn: (input) => executionOrchestrator.runTurn(input), getKey: chatKeyProvider, broadcast,
    readPlans: (session, turn) => planApprovalStoreShared.listForTurn(session, turn),
    recipeTitle: (recipe_ref) => recipeToolTitle(recipeStore, recipe_ref),
    hasAccountPool: () => getLlmConfig()?.free_pool?.some(entry => entry.enabled && !!entry.ai_connection_id) === true,
    modelPrefFor,
    recordChange: (action, id, revision) => {
      void auditLog?.logActivity({ activity_id: '', timestamp: Date.now(), action: action === 'created' ? 'schedule_create' : action === 'remove' ? 'schedule_delete' : 'schedule_update',
        target: id, detail: JSON.stringify({ kind: 'prompt', change: action, revision }) }).catch(() => undefined);
    },
  });
  orchestrator.promptSchedules = promptSchedules;
  // D-419 slice 3 — the goals' own turns, each in its goal's Chat and in that Chat's line.
  orchestrator.goalTurns = createGoalTurns({
    queue: orchestrator.turnQueue!, runTurn: (input) => executionOrchestrator.runTurn(input), modelPrefFor, timeZone: ownerTimeZone,
    said: async (session_id, turn_id) => (await chatStore.listRecentConversational(session_id, 10))
      .find((message) => message.role === 'assistant' && message.turn_id === turn_id)?.content,
    log: (message, detail) => console.warn(`[goals] ${message}`, detail ?? ''),
  });

  // D-402 slices E4b, E4c — the chat kept for each run a hand-off stopped: opened by "Carry on in Chat",
  // and read by "Make a recipe" in that chat.
  const runCarryOnStore = createRunCarryOnStore(db);
  const chatDeps: ChatRpcDeps = {
    store: chatStore,
    scheduleModelOptions: () => {
      const config = getLlmConfig() ?? {};
      const saved = chatStore.getDefaultModelSourceId().source_id;
      const source = saved && resolveDefaultModelSourceId(config, saved).source_id;
      return promptModelOptions(config, llmQuota, source ?? 'automatic', deps.aiAccountLabel);
    },
    // D-410 slice 4b — the Chats that are AI automation cases, from the automation the listeners bind: until it is,
    // and on a server with none, no Chat is a case.
    aiCases: {
      of: (ids) => deps.getAiAutomation?.()?.chatCases(ids) ?? new Map(),
      automations: () => deps.getAiAutomation?.()?.caseAutomations() ?? [],
    },
    // D-405 slice 3 — "Not now" on a hint under an answer.
    hints: chatHintStore,
    // D-405 slice 4 — the Set up page: mail, a calendar, files, connected or not.
    setupFeatures: setupFeatureConnected,
    pickedMail,
    // D-406 (Q4) — a calendar event the owner picked: the stored event in its calendar, with its title and start,
    // or null when the calendar or the event is gone (`chat.send` then refuses in words).
    pickedCalendar: (ref) => {
      const collection = getCollectionRegistry()?.get('calendar', ref.slug) as Partial<CalendarCollection> | undefined;
      const row = collection?.table?.getByRecordId(ref.record_id) ?? null;
      if (row === null) return null;
      return chatCalendarRefsOf([{ slug: ref.slug, record_id: ref.record_id, title: row.hot.summary, start_at: row.hot.start_at }])[0] ?? null;
    },
    connectionMcpStore,
    // D-228 slice 4 — the picker's visibility predicate, off the SAME coverage
    // closure the chat catalog and the Tier-3 retirement use. A peer surfaces in
    // the scope switcher iff its tools are reachable as governed pack ops.
    connectionMcpCoveredToolCount: (name: string) =>
      connectionMcpPackCoverage(name)?.size ?? 0,
    orchestrator,
    broadcast,
    sessionBusy,
    ...(auditLog ? { auditLog } : {}),
    selfSignature,
    planApprovalStore: planApprovalStoreShared,
    ...(deps.isServerPaused !== undefined ? { isServerPaused: deps.isServerPaused } : {}),
    inboundTokenStore,
    keyAgreement: (contract_id) => keyAgreements().keyAgreement(contract_id),
    preflightExternalToolGrant: (toolName) => {
      // D-232 § 20.20 — a KERNEL OP is grantable by its op id, and until now it
      // was not: the registry holds Tier-1 natives, Tier-2 recipes and Tier-3
      // connection tools, so `core.data.calendar.list` fell through to "not
      // currently grantable" and there was NO name by which an owner could give
      // a door a calendar read at all.
      if (isRegisteredKernelOp(toolName)) {
        if (!isGrantableKernelOp(toolName)) {
          // Say WHY. "not currently grantable" reads as a bug for something the
          // owner can see in the op list; these are excluded on purpose and the
          // reason is short enough to give.
          throw new Error(
            `kernel op '${toolName}' is not grantable to a door: `
            + `${toolName.startsWith('core.ai.')
                ? 'a door is already an LLM, and the grant would spend the owner\'s inference budget'
                : toolName.startsWith('core.watch.')
                  ? 'a watcher is a trigger evaluator, not a callable read — pushes reach a door via recipe callbacks'
                  : 'it is how a recipe pushes to a door, not something a door calls'}`
            + ' (D-232 § 20.20).',
          );
        }
        return;
      }
      const entry = anyRecipeRegistry.getByName(toolName);
      if (entry === null) {
        throw new Error(`tool '${toolName}' is not currently grantable`);
      }
      if (entry.tier !== 2) return;
      const separator = toolName.indexOf('/');
      if (separator <= 0 || separator === toolName.length - 1) return;
      const recipe = recipeStore.get(toolName.slice(separator + 1));
      const recordsStore = getExecuteDeps()?.recordsStore;
      if (recipe === null) return;
      // ⛔⛔ THE COST BOUND, the same analysis a reception door runs at bind.
      // Its own header: *"Request buckets bound how often a visitor can submit;
      // they do not bound what one accepted submit spends."* A token had
      // NEITHER half — `concurrency_tier` caps simultaneous calls, nothing
      // capped what one call costs.
      //
      // ⚠ AI IS A REFUSAL HERE, not an opt-in as it is on a reception door.
      // `core.ai.*` kernel ops are ALREADY ungrantable to a door — *"a door is
      // already an LLM, and the grant would spend the owner's inference
      // budget"* — and a recipe carrying an `ai-*` step is that same spend
      // through a different door. Refusing closes an existing inconsistency
      // rather than inventing policy; a reception door can opt in because its
      // bind has a consent screen to opt in ON, and token issuance does not.
      // ⚠ The SAME resolvers the reception door bind composes, so a recipe
      // classified unbindable there is classified unbindable here. Absent deps
      // leave the analyzer to fail closed on an unresolvable dispatch kind.
      const costExecuteDeps = getExecuteDeps();
      const opKinds = costExecuteDeps === undefined
        ? undefined
        : composeRecipeOpKindsResolver(costExecuteDeps);
      const cost = analyzeReceptionRecipeCost(recipe, {
        ...(costExecuteDeps === undefined
          ? {}
          : { resolveIngredientKind: composeRecipeIngredientKindResolver(costExecuteDeps) }),
        ...(opKinds === undefined ? {} : { resolveOpKinds: opKinds }),
      });
      // ⛔ An action of a pack that is not installed HERE, YET is refused with the pack's own words: a live two-server drive
      // spent its whole run on the bare reason, for a recipe that is grantable once `federated-projects` is in. ⚠ The
      // refusal itself STANDS: an op we cannot classify is one we cannot prove is not AI.
      if (!cost.ok) throw new Error(recipeSwitchRefusal(recipe, cost.refusal));
      // ⛔⛔⛔ THE AI REFUSAL IS GONE, AND ITS DELETION IS THE RULING (owner,
      // 2026-08-22). It used to throw on any granted recipe carrying an `ai-*`
      // step. The owner's objection: **the grant IS the consent.** A token's
      // grants map names ONE RECIPE AT A TIME, by hand, for one peer — so
      // refusing it afterwards asks the same owner about the same recipe twice,
      // which is `RECORDS_ACTIONS`' rule quoted in this feature's own scope doc:
      // *"ONE USER INTENT SHOULD NOT COST TWO APPROVALS."*
      //
      // 🔑🔑 AND THE PRECEDENT I CITED FOR THE GATE SAYS THE OPPOSITE ON
      // INSPECTION. `receptionDoorExecutionPolicy` sets `allow_ai:
      // profile.uses_ai` — **DERIVED from the recipe, never ticked by anyone**.
      // A reception door's "consent screen" is the capability DIFF: the owner is
      // TOLD the door now runs AI, and binding it is the one decision. So the
      // matching behaviour for a token was never a second gate; it was disclosure
      // plus the grant. Read *"the owner must opt into it at bind"* as "the bind
      // is where they accept it", not as a toggle.
      //
      // ⛔ WHAT STILL FENCES THIS, so nobody re-adds the gate for lack of one:
      //   1. `core.ai.*` remains UNGRANTABLE DIRECTLY — every `ai`-domain kernel
      //      op is in `KERNEL_OP_GRANT_EXCLUSIONS`, so a peer cannot be handed
      //      raw inference. A NAMED RECIPE is the only route, which is exactly
      //      what makes "the owner granted this" true by construction;
      //   2. VOLUME is the contract's job, not this gate's — `expiry_at` /
      //      `max_uses` on the carrier, metered on the MCP path. That is the
      //      bound for a peer calling a granted recipe in a loop;
      //   3. every other cost refusal STANDS (step limit, `foreach` fan-out,
      //      unresolvable dispatch kind).
      //
      // ⚠ MEASURED, AND WORTH KEEPING EVEN THOUGH THE GATE WENT: nothing
      // downstream asks. `resolveTrustCeiling(peer mcp token) = 'read'`, and
      // `admitByOpRisk` returns ADMIT for a `read` op at a `read` ceiling (`write`
      // and `destructive` return `ask`); `core.ai.classify` is registered `read`
      // because it writes nothing. So a peer-dispatched AI step prompts NOBODY at
      // run time. That is not an argument for refusing the grant — it is the
      // reason the GRANT is where the owner decides, and the reason a future
      // change of mind belongs on `core.ai.*`'s RISK TIER, which is a ruling for
      // every caller rather than a clause here.
      if (recordsStore === undefined) return;
      try {
        assertRecordsNonOwnerRecipeExposure(
          recipe,
          'mcp',
          {
            isOperationId: (operationId) => recordsStore.isInstalledOperationId(operationId),
            isCatalogOperation: (catalogSlug, operationKey) =>
              recordsStore.isInstalledCatalogOperation(catalogSlug, operationKey),
          },
        );
      } catch (cause) {
        if (cause instanceof RecordsNonOwnerExposureError) throw new Error(recipeSwitchRefusal(recipe, 'made_for_the_owner'), { cause });
        throw cause;
      }
    },
    /** Door standing closure, MCP arm — what the owner's tick actually means.
     *
     *  ⛔⛔ THE SAME DERIVATION THE RECEPTION DOOR BIND USES
     *  (`deriveResolvedRecipeCapability` over `composeRecipeOpResolver`'s
     *  lowering), not a second walk of the recipe. A door and a token that
     *  disagreed about which ops a recipe runs would put standing authority on
     *  one list while the gate checked another — and the gate would silently
     *  win, in whichever direction happened to be wrong.
     *
     *  ⚠ NO TIER FILTER HERE, deliberately. `standingClosureAdmits` bounds to
     *  `STANDING_CLOSURE_RISK_TIERS` at dispatch; filtering here as well would
     *  be the same rule in two places, which is exactly how the bind fence and
     *  the gate came apart on the reception arm.
     *
     *  A recipe that fails capability derivation contributes NOTHING rather
     *  than throwing: the owner is issuing a token over several tools, and one
     *  unanalysable recipe should narrow the closure, not refuse the token. If
     *  that empties the closure entirely, the rpc refuses. */
    /** Always-contracted — the limits carrier every newly issued token binds
     *  to. Deliberately the SAME shape the Advanced panel mints
     *  (`scope: { channels: ['mcp'] }`), so a token minted here and one the
     *  panel re-mints when limits change are the same kind of row.
     *
     *  ⚠ NO `expiry_at` / `max_uses`: contracted is not bounded, and minting a
     *  silent default limit would cap tokens the owner never asked to cap. */
    mintTokenContract: ({ label, standingClosureOperationIds, limits }) => {
      const store = getContractStore?.();
      if (!store) {
        throw new Error('contract store is not ready — cannot issue a contracted token');
      }
      const doorPolicy = standingClosureOperationIds === undefined
        ? undefined
        : {
            // The cost bound, same numbers the reception door carries.
            max_steps: RECEPTION_RECIPE_MAX_STEPS,
            // ⚠ `false`, and it means "this contract records no AI opt-in" —
            // NOT "AI is refused". The token path has no runtime cost check to
            // read it, and the AI refusal was deleted above because the GRANT is
            // the consent. Deriving a truthful value here would be a field
            // nothing reads, which is how a claim outlives its backing.
            allow_ai: false,
            standing_closure: true,
          };
      return createContractDefinitionStore(store).mint({
        minted_by: 'operator',
        display_name: `MCP door — ${label}`,
        // ⛔ The closure rides on the CONTRACT: its ops in `scope`, its opt-in
        // in `door_execution_policy` — the same two fields the reception door
        // uses, read by the same overlay accessor at dispatch.
        scope: {
          channels: ['mcp'],
          ...(standingClosureOperationIds === undefined
            ? {}
            : { operation_ids: [...standingClosureOperationIds] }),
        },
        door_types: ['mcp'],
        // D-423 R3 — a new app starts with the line below an email that signs in.
        sign_in_mail: 'ask_first',
        ...(doorPolicy === undefined ? {} : { door_execution_policy: doorPolicy }),
        ...(limits?.max_uses === undefined ? {} : { max_uses: limits.max_uses }),
        ...(limits?.expiry_at === undefined ? {} : { expiry_at: limits.expiry_at }),
      }).contract_id;
    },
    /** Best-effort orphan cleanup when an issuance fails after minting. */
    revokeTokenContract: (contractId) => {
      const store = getContractStore?.();
      if (!store) return;
      createContractDefinitionStore(store).revoke(
        contractId,
        'issuance failed after the carrier was minted',
      );
    },
    deriveGrantedToolClosure: (grants) => {
      const out = new Set<string>();
      const executeDeps = getExecuteDeps();
      // ⚠ No execute deps ⇒ no op lowering ⇒ recipe closures resolve to
      // nothing. The rpc refuses an empty closure, so a pre-init server cannot
      // mint a token whose promise it could not compute.
      const resolveOp =
        executeDeps === undefined ? undefined : composeRecipeOpResolver(executeDeps);
      for (const [toolName, allowed] of Object.entries(grants)) {
        if (!allowed) continue;
        // A kernel op granted by its own op id (D-232 § 20.20) IS the op id.
        if (isRegisteredKernelOp(toolName) && isGrantableKernelOp(toolName)) {
          out.add(toolName);
          continue;
        }
        if (toolName.startsWith(RAW_OP_TOOL_PREFIX)) {
          const opId = toolName.slice(RAW_OP_TOOL_PREFIX.length);
          if (opId.length > 0) out.add(opId);
          continue;
        }
        const entry = anyRecipeRegistry.getByName(toolName);
        if (entry === null || entry.tier !== 2) continue;
        const separator = toolName.indexOf('/');
        if (separator <= 0 || separator === toolName.length - 1) continue;
        const recipe = recipeStore.get(toolName.slice(separator + 1));
        if (recipe === null) continue;
        try {
          const derived = deriveResolvedRecipeCapability(recipe, recipe, {
            ...(resolveOp === undefined ? {} : { resolveOp }),
          });
          if (!derived.ok) continue;
          for (const op of derived.capability.operation_ids) out.add(op);
        } catch {
          // An unanalysable recipe narrows the closure; it never widens it.
        }
      }
      return [...out].sort();
    },
    executionCaseFeedbackRecorder:
      executionCases.feedbackRecorder,
    executionCaseLifecycle: executionCases.lifecycle,
    executionSpanAnchorStore: getSpanAnchorDeps().store,
    deleteSessionExecutionCases: executionCases.deleteSession,
    // D-348 — and the chain evidence its requests left.
    deleteSessionChainEvidence: (session_id) => { getExecuteDeps()?.chainEvidence?.deleteSession(session_id); },
    // D-219 item 2 — the owner's view of their own corpus, and its unlearn.
    // Both go straight to the case store / compiler: there is no experiment
    // gate here and there must not be one. The owner may always see what was
    // learned from them, whatever a study happens to be running.
    executionCaseLearned: async () => {
      await executionCases.compiler.ensureCurrent();
      const rows = (await executionCases.caseStore.listAll())
        .filter((row) => row.superseded_by === undefined);
      // ⛔ ONE query for the whole list, keyed on `case_key` — see the store's
      // header for why not `case_id`. ⚠ `.map(executionCaseLearnedEntry)` would
      // pass the ARRAY INDEX as the second argument now that one exists; the
      // arrow is not stylistic.
      const authored = authoredStore.listForKeys(rows.map((row) => row.case_key));
      // ⛔ Resolve the stored hash against the recipe as it is NOW. Without this
      // the hash was write-only and the annotation could point at a recipe the
      // owner had deleted. Local reads, bounded by what the panel renders.
      const resolved = new Map(
        [...authored].map(([case_key, links]) => [case_key, links.map((link) => ({
          ...link,
          state: resolveAuthoredState(link, (recipe_id) => {
            const recipe = recipeStore.get(recipe_id);
            return recipe ? hashRecipe(recipe) : undefined;
          }),
        }))]),
      );
      return rows
        .map((row) => executionCaseLearnedEntry(row, resolved.get(row.case_key),
          (tool) => chatToolRegistryInputs.packActionOf(tool)?.title))
        .sort((left, right) => right.last_seen_at - left.last_seen_at);
    },
    // D-219 — the owner SAVED a recipe they drafted from a case. Recorded here
    // rather than inside `recipe.save`, which knows nothing about cases and
    // should not learn: a missing link costs an annotation, never a recipe.
    //
    // ⛔ The CLIENT SUPPLIES NO HASH AND NO KEY. It knows only `case_id`; this
    // resolves the durable `case_key` off the case row and hashes the stored
    // recipe itself, so a caller cannot assert that some arbitrary recipe came
    // from some arbitrary case.
    executionCaseAuthored: async (input) => recordAuthoredLink({
      loadCaseKey: async (case_id) =>
        (await executionCases.caseStore.get(case_id))?.case_key,
      loadRecipeHash: (recipe_id) => {
        const recipe = recipeStore.get(recipe_id);
        return recipe ? hashRecipe(recipe) : undefined;
      },
      store: authoredStore,
      now: () => Date.now(),
    }, input),
    // D-335 slice W4 — the browser flows the owner kept, beside the cases: listed with the sites
    // their steps were on, forgotten, and made into a recipe without a model (a draft for Kitchen).
    executionBrowserFlows: {
      list: async () => (await executionCases.browserFlowStore.list()).map((flow) => ({
        flow_id: flow.flow_id,
        kept_at: flow.kept_at,
        sites: [...new Set(flow.steps.map((step) => {
          try {
            return new URL(step.url).host;
          } catch {
            return step.url;
          }
        }))],
        steps: flow.steps,
      })),
      forget: async (flow_id) => executionCases.browserFlowStore.forget(flow_id),
      recipe: async (flow_id) => {
        const flow = await executionCases.browserFlowStore.get(flow_id);
        if (flow === undefined || flow.steps.length === 0) {
          return { ok: false, reason: 'unknown_flow', issues: ['There is no such browser flow: it may have been forgotten.'] };
        }
        const { recipe, issues } = recipeFromBrowserFlow(flow);
        // The same checks a recipe saved in Kitchen meets.
        const parsed = parseRecipe(recipe);
        if (!parsed.ok) {
          return { ok: false, reason: 'invalid_recipe', issues: [...issues, ...parsed.issues.map((issue) => issue.message)] };
        }
        const checked = validateRecipeInline(parsed.recipe);
        return checked.ok ? { ok: true, recipe: parsed.recipe, issues }
          : { ok: false, reason: 'invalid_recipe', issues: [...issues,
            ...checked.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.message)] };
      },
    },
    // D-402 slice A4 — "Make a recipe" on a request: its plan, from the process's recorder (the
    // execute handler and the DOM adapter record into it), kept in Kitchen as Recued's.
    executionRequestRecipe: makeRequestRecipeDraft({
      flows: processBrowserFlows,
      // D-402 slice E4c — in a chat that carries on a run a hand-off stopped, the way it took is added to
      // the run's recipe: the chat's run, and the recipe as installed.
      carryOn: (session_id) => runCarryOnStore.bySession(session_id),
      recipes: (recipe_id) => recipeStore.get(recipe_id) ?? undefined,
      // D-402 slice D2 — the owner's zone, for a typed day relative to the run's day.
      timeZone: () => getExecuteDeps()?.ownerTimeZone?.(),
      // D-402 slice H2 — the paired browsers, so a draft's browser settings hold their lasting ids.
      browsers: () => getExecutorConfig()?.bridgeDispatcherRef?.()?.listBrowsers?.(),
      // 2026-11-21 (task K, live) — the reader a document read uses for a stored file now: a read the chat
      //   answered from text a reader had kept ran none, so its own record cannot say which made that text.
      documentReader: (record_id) => {
        const file = getCollectionRegistry()?.get('file', DATA_FILE_RECEIVED_SLUG)?.get(record_id);
        if (!file) return undefined;
        const { converter } = documentReadPlan(chatToolHandlerDeps, file);
        return converter !== undefined && isDocumentReader(converter) ? `recued-core.${converter}.${DOCUMENT_READER_OPS[converter]}` : undefined;
      },
      // D-402 slice E2 (§6.3) — the owner's models, through the chat's privacy layer, label where the
      // request used judgement.
      labelPlan: (input) => labelPlan(privateAiCall, input),
      resolveRoot: (session_id, turn_id) => executionCases.compiler.resolveRootForClose(session_id, turn_id),
      kitchenDrafts: createKitchenDraftStore(db),
      // D-402 slices B2b, B4 — the request's last reply, whose values the recipe reads out, and the
      // owner's words in it, whose values were context.
      answerOf: async (session_id, inRequest) => {
        const messages = (await chatStore.listMessages(session_id))
          .filter((message) => message.turn_id !== undefined && inRequest(message.turn_id));
        const reply = messages.filter((message) => message.role === 'assistant').at(-1)?.content;
        const request = messages.filter((message) => message.role === 'user').map((message) => message.content).join('\n');
        return { ...(reply !== undefined ? { reply } : {}), ...(request !== '' ? { request } : {}) };
      },
    }),
    // D-404 slice B1 — of the steps under chat answers, the ones that landed: a pack installed, a
    // recipe installed, a thing of the type (any type of its name) in Yours, active or lent, or (D-405
    // slice 2) a mailbox, a calendar or a file source connected.
    nextStepsLanded: (steps) => {
      const packs = installedPackSlugs();
      const types = assetTypes(db).list();
      return steps.filter((step) => step.kind === 'pack' ? packs.has(step.id)
        : step.kind === 'recipe' ? recipeStore.get(step.id) !== null
          : step.kind === 'feature' ? isChatSetupFeature(step.id) && setupFeatureConnected(step.id) === true
            : hasThingOfTypes(typeIdsNamedLike(step.id, types)));
    },
    // D-402 slice E4b — "Carry on in Chat" from a run a hand-off stopped: the run's record, the
    // recipe's name, and the chat kept for the run.
    executionCarryOn: makeRunCarryOn({
      runs: { get: async (run_id) => (auditLog !== undefined ? auditLog.get(run_id) : null) },
      recipeName: (recipe_id) => {
        const name: unknown = recipeStore.get(recipe_id)?.metadata?.name;
        return typeof name === 'string' && name.trim() !== '' ? name.trim() : undefined;
      },
      store: runCarryOnStore,
      now: () => Date.now(),
    }),
    executionCaseForget: async (case_id) => {
      const result = await executionCases.compiler.forgetCase(case_id);
      return {
        removed: result.removed,
        cases_remaining: result.cases_remaining,
      };
    },
    // D-219 item 2b — the owner's model drafts a recipe from one case.
    // ⛔ Composed, never invoked from here: only the rpc reaches it, and only
    // an owner pressing a button reaches the rpc.
    //
    // ⚠ ONE DRAFT PER CASE AT A TIME, enforced HERE rather than in the panel.
    // The panel's own guard covers one mounted instance; a second tab, a
    // reconnect, or any paired rpc client can fire concurrently, and each call
    // is a slow one against the owner's quota. Concurrent drafts of the SAME
    // case can only produce the same answer twice.
    executionCaseDraftRecipe: async (input) => {
      const installedPacks = () => chatToolHandlerDeps.scanInstalledPacks?.() ?? [];
      const packManifest = (slug: string) => getExecutorConfig()?.manifests.get(slug) ?? null;
      if (draftsInFlight.has(input.case_id)) {
        return {
          ok: false as const,
          // ⛔ NOT `invalid_recipe`. Nothing was drafted and the model is
          // blameless — a second press landed while the first call is still
          // out. Saying so is the difference between "wait" and "rewrite your
          // instruction", and only one of them is true.
          reason: 'already_running' as const,
          issues: ['A draft for this turn is already being written. '
            + 'Wait for it to finish.'],
        };
      }
      draftsInFlight.add(input.case_id);
      try {
        // ⛔ RECORDED BEFORE THE CALL, not after. The owner is billed the moment
        // the model runs, so the provenance fact must exist even if the response
        // is unusable or the client vanishes mid-flight — otherwise a draft they
        // paid for cannot be annotated when they later save it.
        // ⚠ A draft that fails validation still counts: they paid, and the guard
        // is about "did this server draft for this case", not about the result.
        {
          const row = await executionCases.caseStore.get(input.case_id);
          if (row) authoredStore.recordDraftIssued(row.case_key, Date.now());
        }
        return await draftRecipeForCase(
      {
        // The owner's own model, on the same adapters + quota as everything
        // else. No config resolves ⇒ the call throws and the surface says so,
        // rather than silently drafting from nothing.
        generate: async (prompt) => {
          const cfg = getLlmConfig();
          if (!cfg) {
            throw new LLMError('AI_LLM_UNAVAILABLE', 'no LLM config', {});
          }
          return executeLLM(RECIPE_DRAFT_MANIFEST, {
            'llm.data': prompt,
            // Names the recipe's top-level keys in the system prompt, so the
            // model returns the recipe OBJECT rather than a string holding one.
            'llm.fields': [...RECIPE_DRAFT_FIELDS],
          }, {
            config: cfg,
            adapters: llmAdapterRegistry,
            quota: llmQuota,
            tabProbe: emptyTabProbe,
            webChatSupported: false,
            // D-250 § D — recipe drafting is a real provider call and was the
            // last chat-side path reporting nothing.
            onTokenUsage: (u) => { deps.addOwnerTokenUsage?.(u.total_tokens); },
          }).then((body) => {
            const content = (body as { content?: unknown })?.content;
            return typeof content === 'string' ? content : JSON.stringify(body);
          });
        },
        parse: (value) => parsePackDraft(value, { scanInstalledPacks: installedPacks, getManifest: packManifest }),
        loadEntry: async (case_id) => {
          const row = await executionCases.caseStore.get(case_id);
          return row ? executionCaseLearnedEntry(row) : undefined;
        },
        // ⚠ `session_id`'s first consumer — slice 5 recorded it (V14) and
        // nothing read it until now. The case itself does not carry one; its
        // OBSERVATIONS do, reached through the source reports.
        // ⛔ THE OBSERVATION MUST BE THE ONE THE OWNER IS LOOKING AT. An
        // earlier version took the lexically-first source report's OLDEST
        // observation, while the prompt renders the case's TOP-RANKED flow
        // (weight, then recency). Those disagree the moment a case has more
        // than one flow: the model would get flow B's tool sequence beside
        // flow A's request and example — a description of one turn stitched to
        // the evidence of another.
        //
        // The join is `flow_basis` + the tool sequence, and among matches the
        // NEWEST observation wins — the display orders by weight then recency,
        // so anything else stitches one turn's request to another's recipe.
        // ⚠ Not `exact_signature`, which would be exact: `ExecutionCaseFlow`
        // does not carry it (only the OBSERVATION's `flow_pattern` does), so
        // using it means adding a field to a sealed materialized shape and
        // bumping the compiler version. Two flows with the same basis AND the
        // same tool sequence but different recipes are still indistinguishable
        // here; that is the residual, and it is why this is narrowed rather
        // than called solved.
        loadOrigin: async (case_id) => {
          const row = await executionCases.caseStore.get(case_id);
          // ⛔ THE SAME FLOW THE OWNER SEES, off the shared ordering.
          const top = row ? eligiblePrecedentRowFlows(row)[0] : undefined;
          const observations = [];
          for (const reportId of
            executionCases.caseStore.sourceReportIds(case_id)) {
            const stored = await executionCases.reportStore.get(reportId);
            if (!stored) continue;
            observations.push(...await executionCases.caseStore
              .listObservationsForRoot(stored.report.root_request_id));
          }
          const chosen = selectOriginObservation(observations, top);
          return chosen === undefined ? undefined : {
            session_id: chosen.session_id,
            root_request: chosen.root_request,
            recipes: chosen.flow_pattern.recipe_refs.map((ref) => ({
              recipe_id: ref.recipe_id,
              recipe_hash: ref.recipe_hash,
            })),
          };
        },
        aliasRequest: (aliasInput) => aliasCasePromptForAuthoring(
          {
            candidates: chatStore.readAliasCandidates!,
            // ⛔ A DETACHED ledger store, never `sessionLedgerStore`. Drafting
            // is an offline read that can overlap a live turn, and the live
            // path stages/commits a ledger clone per request precisely so two
            // overlapping requests cannot allocate one alias to two people.
            // Allocating into the live ledger from outside that lease lets a
            // later commit erase this allocation or publish conflicting
            // numbering in a session the owner is reading. The ordering seed
            // still runs, so numbering is derived from the same durable rows.
            ledgers: piiEgress.createSessionLedgerStore(),
            seedSlotOrdering: createChatPiiSlotOrderingSeeder({
              store: chatStore,
            }),
          },
          aliasInput,
        ),
        // ⛔ Two gates, both load-bearing. The HASH: `recipeStore.get` resolves
        // by id, and a recipe the owner edited since is a different thing under
        // the same name — offering v2 as "what this flow ran" is false, and it
        // is a fresh egress surface for whatever they hard-coded into it. The
        // SHAPE projection: a stored recipe may carry literal argument values
        // and string defaults, and this path bypasses the egress boundary the
        // request beside it goes through.
        loadRecipeShape: (ref) => {
          const recipe = recipeStore.get(ref.recipe_id);
          if (!recipe || hashRecipe(recipe) !== ref.recipe_hash) return undefined;
          return recipeShapeExample(recipe);
        },
        vocabulary: () =>
          buildRecipeAuthoringVocabulary(KERNEL_MANIFESTS, KERNEL_OP_REGISTRY),
        packActions: ({ tools, ran, previousRecipe, instruction }) => packActionsForDraft({
          scanInstalledPacks: installedPacks,
          getManifest: packManifest,
          ...(chatToolHandlerDeps.getCanonicalOpTools ? { canonicalTools: chatToolHandlerDeps.getCanonicalOpTools } : {}),
        }, {
          tools,
          // A recipe changed since is not what the work ran.
          recipes: [
            ...ran.map((ref) => recipeStore.get(ref.recipe_id))
              .filter((recipe, at) => recipe !== null && hashRecipe(recipe) === ran[at]!.recipe_hash),
            previousRecipe as { steps?: unknown[] } | undefined,
          ],
          instruction,
        }, firstSentence),
      },
          {
            case_id: input.case_id,
            ownerPrompt: input.prompt,
            ...(input.previous_recipe !== undefined
              ? { previousRecipe: input.previous_recipe }
              : {}),
          },
        );
      } finally {
        draftsInFlight.delete(input.case_id);
      }
    },
    executionCaseDiagnostics: async () => ({
      active_experiment:
        executionCases.activeExperimentReport !== undefined,
      // D-348 §8 slice 0 — the dark measure's counts, once a pass has finished. Read here, never on screen.
      arrival_measure: readArrivalMeasureState(db),
      compiler: await executionCases.compiler.diagnostics(),
      // D-219 — what RETRIEVAL did this boot. `attached / ranked` is the rate
      // the relevance filter exists to hold down, and `single_term_cards` is
      // the residual it cannot: a filter that is language-bound has to be
      // observable per deployment, or an unlisted language degrades in silence.
      ...(executionCases.precedentObservation
        ? { precedent: executionCases.precedentObservation() }
        : {}),
      ...(executionCases.activeExperimentReport
        ? {
            experiment:
              await executionCases.activeExperimentReport(),
          }
        : {}),
    }),
    // D-167 P5 S4 — purge the session's RAM-only PII alias ledger on
    // `chat.session.delete` (spec §"Alias ledger"). Same store the
    // orchestrator's bookend hooks allocate against.
    dropSessionPiiLedger: (session_id) => {
      sessionLedgerStore.drop(session_id);
    },
    // D-171 slice 2c (+ slice-2c follow-on #1) — the Permissions → MCP door
    // per-tool grant checklist's catalog source: the tools an inbound MCP peer
    // using a door token can be granted + call. Read per-call so installs /
    // connection edits reshape the catalog live. Two groups, matching exactly
    // what a door token's `tools/list` advertises + the per-token gate
    // (`inboundTokenAuthorize`) enforces:
    //   1. The `InternalToolRegistry` Tier 1 + 2 surface, filtered to drop
    //      Tier 3 (`connection.mcp.*` peer passthroughs — Mary's OUTBOUND
    //      credentials; the inbound wire hides them from `tools/list` and
    //      `handleToolCall` rejects them, so a Tier 3 grant could never make
    //      the tool callable — Codex slice-2c review P2; no no-op grant).
    //   2. The legacy `recued_*` meta tools + `recued_ingredient_*`
    //      per-ingredient tools `handleToolsList` also advertises. Before the
    //      follow-on the catalog was registry-only, so these were
    //      advertised-but-un-grantable → the same gate denied them forever
    //      (safe default-deny, but a dead surface).
    //      `buildMcpGrantCatalogLegacyEntries` mirrors `handleToolsList`'s
    //      SERVER branch over the executor manifests. Door tokens reach the
    //      HTTP transport whose `baseMcpDeps` carries no `wsServer`, so their
    //      wire surfaces only server manifests (never extension-reported
    //      ingredients) — the projection matches that. Undefined executor
    //      config (pre-wire / dbless harness) ⇒ registry-only.
    catalogProvider: () => {
      // ⛔⛔ D-247 D8 — THE GRANT PICKER SHOWS HIDDEN RECIPES TOO, AND THIS IS THE
      // SAME DEFECT CODEX FOUND ON THE OWNER'S CATALOG, ONE SURFACE OVER.
      //
      // `internalRegistry.list()` projects Tier 2 through the `chat_exposed`
      // filter, so a hidden recipe never appeared here — and the owner could not
      // grant one to a DOOR even deliberately. `chat_exposed` is the AUTHOR's
      // default; it is a good default and a bad gate (D8), and that thesis does
      // not stop at the owner's own catalog.
      //
      // ⚠ THIS WIDENS NOTHING. It is the list the owner PICKS FROM when granting
      // an inbound token; every tool still defaults deny per-token, and a door
      // reaches a recipe only once the owner ticks it. Showing a choice is not
      // making it.
      // Tier 3 and the registry tools the wire hides (chat's `recipe.stop`, the owner's `recipe.stop_allowing` and
      // `recipe.schedule`) stay off the door (`isMcpWireRegistryTool`): the wire lists none of them, so a grant for
      // one would save a no-op.
      const registryEntries = [
        ...internalRegistry.list().filter((entry) => entry.tier !== 2 && isMcpWireRegistryTool(entry)),
        ...buildTier2Catalog(
          chatToolRegistryInputs.tier2Source.listRecipes(),
          chatToolRegistryInputs.manifestLookup,
          opKindLookup,
          true,
        ),
      ];
      const executorConfig = getExecutorConfig();
      // D-182 §8 — thread the installed-pack inventory scan so the grant catalog
      // ALSO offers grantable raw catalog ops (`recued_op_<opid>`), plus the
      // recipe op-coverage set so a raw WRITE a recipe covers is suppressed
      // (Inc B-writes). Read lazily (live install state); absent (pre-wire /
      // dbless) ⇒ legacy-only, no raw ops / no suppression.
      const executeDeps = getExecuteDeps();
      const contractScan = executeDeps?.contractScan;
      // §8 recipe-preferred suppression — pass the SAME pack resolution the
      // descriptors use so a write a recipe covers via a lowered `ingredient:`
      // step (not just an `op:` step) is mapped to its op id + suppressed.
      const recipeOpCoverage = executeDeps?.recipeStore
        ? buildRecipeOpCoverage(
            executeDeps.recipeStore,
            contractScan && executorConfig
              ? buildPackOpResolution(
                  () => contractScan('installed_pack', []),
                  (slug) => executorConfig.manifests.get(slug),
                )
              : undefined,
          )
        : undefined;
      const legacyEntries = executorConfig
        ? buildMcpGrantCatalogLegacyEntries(
            executorConfig.manifests,
            contractScan ? () => contractScan('installed_pack', []) : undefined,
            recipeOpCoverage,
          )
        : [];
      return [...registryEntries, ...legacyEntries];
    },
  };

  // Source-scoped late outcomes for previously held owner-chat calls; and the
  // email door's, through its listener (D-318 step 5).
  // D-337 — an answered approval continues its conversation, as an AI app's would: queued in
  // the conversation's own order, run on the base orchestrator (the queue's worker owns it).
  const heldResultTurnListeners = new Set<HeldResultTurnEndedListener>();
  // Recued's own line, in the turn that made the call or the continuation the server stopped in.
  const heldRunReply = createHeldRunReply({ chatStore, signature: selfSignature, broadcast });
  const heldResults = orchestrator.turnQueue !== undefined
    ? createHeldResultContinuations({
        queue: orchestrator.turnQueue,
        runTurn: (input) => executionOrchestrator.runTurn(input),
        // D-410 slice 3 — an AI automation's case goes on with the model its dish chose (§15.1).
        aiAutomationModelPref: (source) => {
          const model = deps.getAiAutomation?.()?.modelOf(source);
          return model === undefined ? undefined : aiAutomationModelPref(model);
        },
        turns: heldResultTurnStore,
        cardIsOpen: cardHasOpenLine,
        // D-337 §7.9 — a continuation the server stopped in after it began acting is not run again:
        // a messenger or email chat is told what became of each call, once.
        note: (note) => heldRunReply({
          run_id: `interrupted:${note.turn_id}`, session_id: note.session_id, turn_id: note.turn_id,
          tool_name: HELD_RESULT_QUEUE_FAMILY, called_at: 0,
        }, note.content, note.source),
        // D-342 §72 — the bot types in the conversation's messenger while the continuation answers there.
        typing: (session_id) => messengerBridge.typing(session_id),
        // The email door sends a continuation's answer as soon as its turn ends, as after its own.
        afterTurn: (ended) => {
          for (const listener of heldResultTurnListeners) {
            try { listener(ended); } catch (error) { console.error('[chat] continuation listener failed', error); }
          }
        },
      })
    : undefined;
  carryHeldResults = orchestrator.turnQueue !== undefined
    ? createCarriedHeldResults({ turns: heldResultTurnStore, queue: orchestrator.turnQueue })
    : undefined;
  const heldRunTitle = (tool_name: string): string | undefined => recipeToolTitle(recipeStore, tool_name);
  // The owner's 3a (2026-11-07) — a run whose answer the round that holds it took while it waited
  // (`heldRunWaiters`, told first): the round told the model its outcome, so no continuation tells it
  // again, and no fixed reply is written for it either (`createRoundAnswers`).
  const roundAnswers = createRoundAnswers(heldRunWaiters);
  const continueUnlessAnswered = heldResults !== undefined
    ? roundAnswers.continueUnless<HeldResultContinuation>(heldResults.continueWith)
    : undefined;
  const chatRunSettledSink = createChatRunSettledSink(chatStore, selfSignature, broadcast,
    continueUnlessAnswered !== undefined
      ? { continueWith: continueUnlessAnswered, toolTitle: heldRunTitle }
      : undefined);
  // D-337 — "all channels should behave the same": a run held in a messenger or email chat
  // carries that conversation on too, found by its watch.
  const watchedRunSettlement = heldResults !== undefined
    ? createWatchedRunSettlement({
        watches: heldRunWatchStore,
        continueWith: continueUnlessAnswered!,
        toolTitle: heldRunTitle,
        reply: heldRunReply,
      })
    : undefined;
  // D-329 — a chat's held Tier-1 write settles onto its card and replies in its chat; its
  // run has no tool call to close. D-337 — or its conversation continues instead.
  // D-336 slices O and S — a save, once held, marks the saves still waiting that it asks again
  // or contradicts.
  const markWaitingSaves = createWaitingSaveMarker({
    plans: planApprovalStoreShared, broadcast, ownerRecords: () => getOwnerClaimRecords?.() ?? {},
  });
  const settleRun = settleChatRun(createHeldChatWrites({
    plans: planApprovalStoreShared, chatStore, broadcast, signature: selfSignature,
    // 2026-12-06 — a declined write's times in the note, on the owner's clock.
    timeZone: ownerTimeZone,
    ...(continueUnlessAnswered !== undefined ? { continueConversation: continueUnlessAnswered } : {}),
    // D-410 slice 4a — what became of an AI automation's ask: its log, and its case's move on a no.
    observeSettlement: (settled) => {
      void deps.getAiAutomation?.()?.holdSettled({
        hold_run_id: settled.run_id, outcome: settled.outcome, args_hash: settled.plan.args_hash,
        // D-410 slice 10 — it went because nobody stopped it: logged as `went`, never as approved.
        ...(settled.unstopped === true ? { unstopped: true as const } : {}),
      }).catch((error: unknown) => console.warn('[ai-automation] a held write\'s outcome was not logged', error));
    },
  }), chatRunSettledSink, watchedRunSettlement);
  const runSettledListeners = new Set<(settled: PreflightRunSettled) => void>();
  const ownerDocumentSearch = createOwnerDocumentSearch({
    dispatch: async (args, ctx) => {
      // The owner page has no Chat session. Use the same admission predicate
      // and governed handler as registry dispatch, without inventing a chat.
      if (!admitTier1('document.search', ctx)) return { ok: false, reason: 'classification_blocked' };
      return chatToolRegistryInputs.tier1Handlers['document.search']!(args, ctx);
    },
    isCurrent: isDocumentSearchResultCurrent,
  });
  return {
    ownerDocumentSearch,
    chatStore,
    chatNotices,
    openNoticeConversation,
    runSettledSink: async (settled) => {
      ownerDocumentSearch.settled(settled);
      // The owner's 3a — a round waiting for this run takes its answer first, then the chat records the
      // settlement knowing whether one took it (`createRoundAnswers`).
      // D-337 — the chat settles first, the listeners after. A run whose conversation carries on
      // is recorded as continued (in its turn's admission) before the email door hears of it, so
      // the door never also writes its fixed follow-up for it (`follow-ups.ts`).
      try {
        await roundAnswers.settle(settled, () => settleRun(settled));
      } catch (error) {
        console.error('[chat] run settlement failed', error);
      } finally {
        for (const listener of runSettledListeners) {
          try { listener(settled); } catch (error) { console.error('[chat] run-settled listener failed', error); }
        }
      }
    },
    onRunSettled: (listener) => {
      runSettledListeners.add(listener);
      return () => { runSettledListeners.delete(listener); };
    },
    onHeldResultTurnEnded: (listener) => {
      heldResultTurnListeners.add(listener);
      return () => { heldResultTurnListeners.delete(listener); };
    },
    connectionMcpStore,
    inboundTokenStore,
    internalRegistry,
    onTier1Held: markWaitingSaves,
    runApprovedTier1Write: createRunApprovedTier1Write({
      plans: planApprovalStoreShared,
      getResourceReview: () => getExecuteDeps()?.executorConfig.resourceReview,
      broadcast,
    }),
    orchestrator,
    chatDeps,
    executionCaseLifecycle: executionCases.lifecycle,
    executionCaseVerificationRecorder: executionCases.verificationRecorder,
    publishExecutionCaseOfferNotifier:
      executionCases.publishExecutionCaseOfferNotifier,
    executionCaseArgumentStore: executionCases.argumentStore,
    executionCaseSourcePruner: executionCases.compiler,
    forwardedSenderIndex,
    privateAiCall,
    privateAiCallForSession,
  };
};
