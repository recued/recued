import { createHash, randomUUID } from 'node:crypto';
import { AppChangeError } from './app-change-error.js';
import {
  FTS_STOPWORDS,
  absentFromAll,
  boundedEditDistance,
  mergeSpellingChecks,
  spellingMaxDistance,
  type FtsWordCheck,
} from '@recued/fts';

import { createReadScope, SPHERE_READ_REFUSAL } from './situations/read-scope.js';
import { bodyNumbersAllowsRead, bodyNumbersFor } from './body-numbers-setting.js';
import { situationPersonName } from './situations/model-projection.js';
import type { MailFactClose, MailFactCloseTo } from './situations/mail-fact-records.js';
import {
  AssetTypeError,
  assetTypeAttributeNames,
  assetTypeAttributesText,
  assetTypeExtraAttributes,
  assetTypeIssueText,
  pursuitOneGoText,
  pursuitRelativeTimeText,
  pursuitTargetText,
  assetTypeIssues,
  assetTypeNeedsHolder,
  describeAssetType,
  listAssetTypes,
  unknownAssetTypeText,
  type AssetTypes,
  type AssetTypeWords,
} from './situations/asset-types.js';
import { pursuitBestNotBeaten, pursuitReachedTargetKept, pursuitReachedTargetRedated } from './situations/pursuit-pace.js';
import { calendarChatUpdateInput } from './collections/calendar/chat-update-input.js';
import { withResourceReview } from './resource-review.js';
import type { CalendarDispatcherDeps, CalendarUpdateCheck } from './collections/calendar/calendar-dispatcher.js';
import type { CalendarClash, CalendarClashRequest } from './collections/calendar/event-overlaps.js';
import type { OwnerRepeatingEvents } from './collections/calendar/event-create-handler.js';
import type { OwnerSeriesAlerts } from './collections/calendar/local-weekly-series.js';
import { eventWhenWords } from './chat-rolling-brief.js';
/** D-137 Trio #A — Chat tool handler wiring.
 *
 *  Bridges the `InternalToolRegistry` to the server's live warehouse
 *  stores + recipe executor. Until this slice landed, every chat
 *  dispatch resolved `not_implemented` and the orchestrator's tool
 *  loop ran but executed nothing — the main turn emitted `tool_calls`,
 *  the registry rejected each one, and the agent saw stub failures
 *  back through `chat.tool_call_completed` broadcast events.
 *
 *  Per-Tier-1 primitive (TIER1_TOOL_DESCRIPTORS):
 *    - `contact.search`    → `ContactStore.list / get`
 *    - `mail.search`       → `CollectionRegistry` fan-out (mail platform)
 *    - `calendar.search`   → `CollectionRegistry` fan-out (calendar platform)
 *    - `memory.search`     → `UserMemoryStore.search` — the memory POOL
 *      ONLY. It does NOT read the audit log; `getAuditLog` is wired but
 *      never called from this file (see `createMemorySearchHandler`).
 *    - `enrichment.search` → `EnrichmentStore.list`
 *    - `recipe.run`        → `handleExecute` (same path manual / scheduled
 *      runs take; trigger_source: 'chat')
 *
 *  Per Tier-2 dispatch: `<publisher>/<recipe_id>` tool name → resolve
 *  via `RecipeStore.get(recipe_id)` → `handleExecute` with the same
 *  trigger_source. Tier 2 catalog enumeration uses
 *  `RecipeStore.listStored()` + the executor's manifest registry for
 *  `IngredientKindLookup` (so Mary's per-kind catalog scope toggle
 *  gates correctly).
 *
 *  Late-bound refs: every dep is supplied through a getter closure so
 *  `bin.ts` can compose the registry before all stores are wired
 *  (`enrichmentStoreRef`, the enrichment-visibility resolver, the final
 *  `executeDeps` shape — all built AFTER the chat orchestrator). At dispatch time
 *  (per chat turn) every getter resolves to the live ref. Getters
 *  returning undefined surface `execution_error` with a diagnostic
 *  detail rather than crashing — keeps the dbless test harness path
 *  identical to the legacy `not_implemented` behaviour. */

import {
  approvalEventTime,
  ASSET_DOCUMENT_DETAILS_ATTRIBUTE,
  ASSET_SEARCH_TERMS,
  AssetValidationError,
  parseAssetSearchTerms,
  parseQualifiedWorkEntityId,
  RECUED_BUILTIN_SOURCE_ID,
  isWorkEntityKind,
  WORK_ENTITY_KIND_SET,
  calendarDayMs,
  COMMITMENT_DIRECTION_SET,
  isAssetDate,
  zonedWallClockToEpochMs,
  type ApprovalValueLabels,
  type HeldCallNotices,
  type MemorySaveConflict,
  ASSET_SOURCE_RANKS,
  type Asset,
  type AssetContributionKind,
  type AssetPatch,
  type AssetReading,
  assetConditionHolds,
  assetDateAt,
  type AssetCondition,
  type Booking,
  type BookingLifecycleState,
  BOOKING_TITLE_MAX,
  type Commitment,
  type Occasion,
  type OccasionInput,
  occasionIsPrivate,
  occasionNextDate,
  occasionWaitingForNext,
  OCCASION_TIME,
  isOccasionTimeZone,
  isOccasionAlertMinutes,
  type SituationPlace,
  type AssetRule,
  type WorkEntity,
  type WorkEntityKind,
  isReadableCollection,
  OP_ENTITY_COLLECTION,
  TIER1_CLASSIFICATIONS,
  TIER1_TOOL_ENTITY,
  CONNECTION_MCP_READ_SLUG,
  CONNECTION_MCP_WRITE_SLUG,
  isCliIngredient,
  isContactAliasPlatform,
  isEnrichmentTopic,
  formatTier3ToolName,
  canonicalCrmField,
  PII_ENTITY_MARKER_KEY,
  // D-206 — the declared relationships on a crm_alias. The deal ref resolver reads
  // THIS rather than hardcoding `'contact_id'`.
  crmRefFields,
  composePlatformRecordTargetId,
  cronZoneFor,
  executionSourceContractId,
  ownerApprovesCallsOf,
  isOwnersOwnCall,
  neededSwitchRefusalSentence,
  readRefusalSentence,
  topicGrantEntry,
  // D-237 P1 — the per-instance freshness verdict the AI-facing collection
  // reads now carry, alongside the CRM trio's `crm_freshness`.
  collectionSourceFreshnessFanOut,
  type CollectionHealth,
  type CollectionRecord,
  type CollectionSourceFreshnessEntry,
  type ExecutionSource,
  type ChatConfidenceEnvelope,
  type ChatContactCandidate,
  type ChatContactRecord,
  type ChatDealCandidate,
  type ChatAccountCandidate,
  type CrmConnectionFreshness,
  type ChatDispatchContext,
  type ChatPlanMade,
  type ChatDispatchResult,
  type ConnectionMcpAnnotationState,
  type ContactAliasPlatform,
  type ContactContributionSource,
  type ContactRecord,
  type CrmAlias,
  type DishWebhookDoorChange,
  type EnrichmentScope,
  type EnrichmentTopic,
  type IngredientManifest,
  type ReadableCollection,
  type RecipeDefinition,
  type RecipeError,
  RpcError,
  calendarAlertArg, calendarAlertReminders, calendarAlertWords, calendarEventAlerts, calendarLaterDatesWords, CALENDAR_CREATE_REPEAT_ARGS, calendarCreateRepeat, calendarEventOnFirstDate, calendarRepeatedCall, calendarRepeatSpans, type CalendarEventRepeat,
  LOCAL_CALENDAR_WEEKLY_LIMIT, SAME_TIME_LABELS,
  UNDECLARED_CONFIG_ARGUMENT,
  type ScopeSearchResult,
  type ScopeSearchSourceId,
  type ScopeSearchCandidate,
  recipeGrantEntry,
  truncateUtf8,
  MEMORY_RELATION_GROUPS,
  MEMORY_RELATIONS,
  memoryClaimKey,
  type MemoryClaim,
  type MemoryRelationRow,
  readOwnerOperationOverride,
  type ScanFn,
  ACCT_ALIAS_VALUES,
  CRM_ALIAS_VALUES,
  preapprovalCallerOf,
  RUN_LET_THROUGH_STOPPABLE,
  stopAllowingSummary,
  PROJECT_HIERARCHY_MAX_DEPTH,
  PURSUIT_CLASS_ID,
  PURSUIT_ENDINGS,
  pursuitIsMilestone,
  PURSUIT_CHAT_RHYTHMS,
  PURSUIT_HOW_OFTEN_WORDS,
  pursuitChatHowOften,
  pursuitRhythmSettings,
  PURSUIT_OFF,
  type PursuitEnding,
  type PursuitNoun,
  type PursuitChatHowOften,
  pursuitHowOften,
  isPursuitDays,
  PURSUIT_DAYS,
  PURSUIT_DAY_WORDS,
  pursuitDays,
  pursuitDaysWords,
  type PursuitDay,
  type ToolEntry,
} from '@recued/contracts';
import { recordMade } from './claim-link.js';
import {
  confidenceShape,
  runScopeSearchFanout,
  type ScopeSearchSource,
} from '@recued/middleware-recued';
import {
  type Tier1Handler,
  type Tier2Handler,
  type Tier2Source,
  type Tier3Handler,
} from '@recued/middleware/internal-tool-registry/index.js';
import type { Tier2ConnectionSlot, Tier2RecipeEntry, IngredientKindLookup } from '@recued/recipes';
import type {
  AuditEntry,
  AuditLogStore,
  Collection as StorageCollection,
} from '@recued/storage';
import { recipeDateArgumentIssue } from './date-argument-format.js';
import { AssetFieldHeldError, dueTextMs, unambiguousDateMs } from './storage/work-entity-store.js';
import type { AssetAiWrite } from './work-entity-ingredients.js';
import { isMentionOnlyEmail, type ContactStore } from './storage/contact-store.js';
import type { EnrichmentStore } from './storage/enrichment-store.js';
import type { CrmRecordMirrorStore, MirrorListOptions } from './storage/crm-record-mirror-store.js';
import type { CollectionRegistry } from './collections/registry.js';
import { deriveChannelSessionId } from '@recued/gateway';
import type { InFlightRegistry } from './execution/in-flight-registry.js';
import { DATA_FILE_RECEIVED_SLUG } from './collections/file/file-read-handler.js';
import { scoreFileNeedle, type FileViewResolver, type DataFileView } from './file-view-resolver.js';
import { isWatchedFolderCollection } from './collections/file/watched-folder-collection.js';
import { isMirroredCollection } from './collections/mirrored-collection.js';
import { mediaClassForMimeType } from './collections/file/inbound-file-collection.js';
import { mailAttachmentEmailIn } from './collections/mail/mail-attachment-source-id.js';
import { mailFieldsForAi } from './collections/mail/provider.js';
import type { Collection } from './collections/types.js';
import type {
  CalendarCollection,
} from './collections/calendar/calendar-collection.js';
import type { RecipeStore } from './recipe-store.js';
import { recipeTool, recipeToolNamed, type RecipeTool } from './recipe-tools.js';
import {
  approvalChannelOf,
  approvalElsewhereMessage,
  projectRunResultForAgent,
  runCancellationMessage,
} from './run-result-agent-projection.js';
import {
  askAfterWaiting, conversationCarriesOn, HELD_CARRIES_ON_MESSAGE, HELD_FOR_COLLEAGUE_CARRIES_ON_MESSAGE,
  notAskedYetMessage, noteWaitingInTurn,
} from './chat-carries-on.js';
import {
  deferToRound,
  gatherCallKey,
  gatherOpKey,
  gathersInRound,
  keptForRound,
  readsOnceAsked,
  roundAccepts,
  type DeferredHold,
} from './chat-gather.js';
import { chainRequestKeyOf, chainRequestOf } from './chain-evidence.js';
import { RUN_INGREDIENT_RECIPE } from './run-ingredient-recipe.js';
import { frequentLanguages, mailLanguages } from './mail-languages.js';
import { createMailReadHandler } from './mail-read-tool.js';
import { LINKED_MAIL_LAST_ANSWER_STATE_KEY, LINKED_MAIL_THREADS_STATE_KEY, type ReadLinkedMailThreads } from './chat-linked-mail.js';
import { checkContactWrite, contactAskLabels, createContactWriteHandler } from './contact-write-tool.js';
import { checkEpisodeRecord, createEpisodeRecordHandler, createItemUpdateHandler, episodeRecordAsk, itemChangeLabels } from './episode-record-tool.js';
import { checkGoalStart, checkGoalTell, createGoalReadHandler, createGoalStartHandler, createGoalTellHandler, goalAskLabels, goalTellLabels } from './goals/goal-chat-tools.js';
import { GOAL_ASKED_DETAIL } from './goals/goal-turn-text.js';
import { crmChangeRefusal, crmContactChangeCheck } from './named-in-part.js';
import { calendarEvidenceFor, EVENT_AS_LINK, mailEvidenceFor, mailSourceGuidance, opensRecuedAddresses } from './chat-source-citations.js';
import { signInMailNote } from './mail-sign-in-line.js';
import { mailboxAddressOf } from './mail-senders.js';
import { resolveRecipeId } from './recipe-tool-name.js';
import { createDocumentReadHandler } from './document-read-tool.js';
import { createDocumentSearchHandler } from './document-search-tool.js';
import type { MailAttachmentReader } from './mail-attachment-evidence.js';

import type { ServerExecutorConfig } from './server-executor.js';
import {
  executeResponseAuditRunId,
  executeResponseStandingDishId,
} from './types.js';
import type { ExecuteRequest, ExecuteResponse } from './types.js';
import {
  AUTHOR_DEFAULT_READ_GRANT_CHECKER,
  collectionReadFencedHint,
  ownerSwitchFix,
  type GatedReadGrantResolver,
} from './read-grant-checker.js';
import {
  applySourceLiveEscalation,
  type SourceLiveEscalationUnit,
} from './source-mirror/live-escalation.js';
import {
  runWorkEntityReadTool,
  runWorkEntitySearchTool,
  type WorkEntityReadToolsDeps,
} from './work-entity-read-tools.js';
import {
  admitSourceCatalogEscalation,
  escalationOrigin,
  type EscalationOrigin,
} from './escalation-admission.js';
import type { OpAdmissionGate } from './op-admission-gate.js';
import type { ContractOverlayResolver } from './policy-contract-overlay.js';
import { createStoreBackedMemoryWriteAdapter } from './memory-write-adapter.js';
import {
  aboutEndKeys,
  claimContactEmails,
  claimOfCall,
  claimsContradict,
  conflictSummary,
  findClaimConflicts,
  lineageOf,
  ownerClaim,
  parseClaimArg,
  resolveClaimArg,
  rowsAbout,
  type ClaimConflicts,
  type ClaimRecordLookups,
  type ClaimRecords,
} from './memory-claim.js';
import { authoringContractId } from './grant-governing-contract.js';
import {
  checkForgetOwnEntry,
  checkOwnEntry,
  coversClaim,
  currentVersionOf,
  forgetOwnEntry,
  forgottenIds,
  forgottenIn,
  liveReplacementOf,
  matchRevokedClaim,
  memoryRowAuthor,
  noteClaimWords,
  ownersVersionOf,
  revokesIn,
  unrevokeAgentNote,
  withRevisionLock,
} from './memory-revision.js';
import { emitMemoryUser } from './events/emit-sites.js';
import type { MemoryRedactionRecord } from './memory-rpc-handler.js';
import type { EventBus } from './events/bus.js';
import type {
  MemoryEmbedder,
  MemorySearchResult,
  UserMemoryRow,
  UserMemorySession,
  UserMemoryStore,
} from './user-memory-store.js';
import type { WorkEntityResolver } from './work-entity-resolver.js';
import type { WorkEntityEdgeStore } from './storage/work-entity-edge-store.js';
import type { WorkEntityTargetedReadDeps } from './work-entity-write-executor.js';
import { commitmentSourceConfirmsClose, guardTaskMarkDone, handleWorkEntityUpsert, withCommitmentMutation } from './work-entity-crud-handler.js';
import { workRowOf } from './work-row-of.js';
import { AssetReminderOpenError, CommitmentLifecycleError, ReminderStaysClosedError, RenewalDateRequiredError } from './work-entity-ingredients.js';
import {
  DEFAULT_LOCAL_CALENDAR_ID,
  DEFAULT_LOCAL_CALENDAR_SLUG,
} from './collections/calendar/local-provider.js';
import type { WorkEntityCrudRpcDeps } from './work-entity-crud-handler.js';
// D-225 § 9.5.1 — the raw catalog-op projection, shared with the inbound door.
import {
  OP_TOOL_PREFIX,
  buildRawOpToolDescriptors,
  buildRecipeOpCoverage,
  installedPackAction,
  rawOpToolEntriesFrom,
  visibleRawOps,
  type RawOpToolEntry,
  type RawOpToolDescriptor,
} from './raw-op-tool-catalog.js';
import {
  runCanonicalSearchFanout,
  type CanonicalOpToolDescriptor,
} from './canonical-op-tool-catalog.js';
import { buildCanonicalOpRecipe, CANONICAL_OP_CONNECTION_VAR, deriveTier2ArgSchema } from '@recued/recipes';
import { aiAutomationOf, CANONICAL_OP_TOOL_PREFIX, goalUsesOperation, goalWakeOf, isGoalTurnSource } from '@recued/contracts';
import { pursuitAmountIn } from '@recued/contracts';
// D-410 slice 1c — a call refused at the record it settles, as a fix under the owner's answer.
import { isOpTermRefusal, parseOpId, type ChatFix, type RunNeed } from '@recued/contracts';
import {
  dispatchRawOp,
  isShownConnections,
  type RawOpDispatchDeps,
  type RawOpDispatchOutcome,
  type WaitingTier1Call,
} from './raw-op-dispatch.js';
import { packConnectionChoices, type PackConnectionChoices } from './pack-connection-choices.js';
import { buildPackOpResolution, type InstalledPackScan } from './pack-inventory.js';
import { classifyRecipeAsks, type RecipeAskLookups } from './recipe-asks-owner.js';
import { nestedAskingVersions } from './run-question.js';
import { missingPacksOfRefusal } from './install-offers/needed-packs.js';
import { promptScheduleForChat } from './prompt-schedule-outcome.js';
import { scheduleAskLabels } from './schedule-ask-labels.js';
import type { InstalledRecipeScheduleInput, InstalledRecipeScheduler } from './schedule-installed-recipe.js';
import { formatIsoWithOffset } from './collections/calendar/iso-offset.js';
import { calendarAddressOf } from './collections/calendar/provider.js';
import { CALENDAR_BODY_MAX_CHARS, type CalendarOutsideDates } from './collections/calendar/calendar-table.js';
import { parseInstantWithOffset } from '@recued/transforms';
import { eventWhenOnTurnClock, withWeekdays } from './chat-clock.js';
import { isServersOwnCalendar, SERVER_CALENDAR_ONLY_NOTE } from './situations/calendars-read.js';
import { emptiesRow } from './approval-empties.js';
import { createRecordNowReader } from './changed-since-written.js';
import { calendarEventApprovalLabel, calendarEventNow, sameTimeLines, type SameTimeEvent } from './held-calendar-labels.js';

/** Executor closure shape. `chat-tool-handlers` calls this rather than
 *  importing `handleExecute` directly so tests can substitute a fake
 *  without standing up the full execute-deps cone. bin.ts binds the
 *  production executor to `(req) => handleExecute(executeDeps, req)`
 *  after `executeDeps` finalises. */
export type ChatRecipeExecutor = (
  request: ExecuteRequest,
  /** Host-set only, never from the request: the tool a caller with its own key called the
   *  recipe by (`InternalExecuteOverrides.entry_tool_name`), as the MCP door passes it, a
   *  chat door's look at each record change the run makes (`record_change_check`, spec §53), and
   *  the owner's chat's round keeping a hold's ask for its gathered approval (`defer_ask`, D-177
   *  §N.15.9). */
  internal?: {
    readonly entry_tool_name?: string;
    readonly record_change_check?: (call: {
      readonly operation_id: string;
      readonly record_id: string;
    }) => Promise<string | undefined>;
    readonly defer_ask?: (hold: DeferredHold) => boolean;
    /** D-348 slice 5 — the key of the request the turn is part of (`chainRequestKeyOf`). */
    readonly chain_request_key?: string;
    /** D-419 slice 3 — a goal's own turn reads the records as they are now, whatever a step's cache kept. */
    readonly fresh_reads?: true;
  },
) => Promise<ExecuteResponse>;

/** Late-bound dep providers. Each getter resolves at dispatch time so
 *  stores wired after the chat orchestrator (enrichment, the enrichment-
 *  visibility resolver, the executor composite) are picked up live. */
export interface ChatToolHandlerDeps {
  /** Re-read the exact connected PDF selection and connection lineage. */
  selectConnectedPdf?: (recordId: string) => import('@recued/contracts').CloudFileSelection | undefined;
  /** D-335 slice AG — whether the conversation's "Don't ask about browser actions" is on: then a
   *  Browser Toolkit read that opens its page asks nothing, and runs beside the round's other reads.
   *  Absent ⇒ such a read takes its turn among the round's calls that may ask. */
  browserRequestPassLive?: (session_id: string) => boolean;
  /** D-402 slice F3 (§7.4) — whether the caller holds a standing "Always" for this recipe as it is
   *  now (its version): then no step a pre-approval can stand in for asks. Absent ⇒ none is held. */
  /** D-402 ruling 17 — `nested`: the recipes the run starts whose steps would ask, at their versions now. */
  standingPreapproval?: (recipe: RecipeDefinition, source: ExecutionSource, nested?: ReadonlyMap<string, string>) => boolean;
  /** D-402 slice F4 (§7.9) — "Stop allowing": end every standing permission a caller holds for a recipe
   *  (`stop-allowing.ts`, the execute deps' one composition). Absent, or `undefined` back (the execute
   *  deps not wired yet) ⇒ `recipe.stop_allowing` reports it unavailable. */
  stopAllowing?: (input: { readonly caller: import('@recued/contracts').PreapprovalCaller; readonly recipe_id: string;
    readonly by: 'owner_chat' }) => import('@recued/contracts').StopAllowingResult | undefined;
  /** An AI app's contract, by the name the owner gave its key (any case). */
  aiAppContractOf?: (name: string) => string | undefined;
  /** D-423 — whether the app behind a call is told below an email that it brings a sign-in code or a
   *  password link. Absent ⇒ no email says so. */
  tellsOfSignInMail?: import('./mail-sign-in-line.js').TellsOfSignInMail;
  readMailBody?: (record: import('@recued/contracts').CollectionRecord) => Promise<string | null>;
  mailAttachments?: MailAttachmentReader;
  documentPacks?: InstalledPackScan;
  getDocumentSearchIndex?: () => import('./storage/document-search-index.js').DocumentSearchIndex | undefined;
  /** D-259 § 7.4.3 — the live in-flight registry, for `recipe.stop`. Late-bound
   *  like the executor: `bin.ts` composes the handler table before the
   *  registry exists. Absent ⇒ `recipe.stop` reports the registry unavailable
   *  rather than silently reporting nothing to stop. */
  getInFlightRegistry?: () => InFlightRegistry | undefined;
  /** D-320 §3.5 — for one catalog listing, the slots each recipe signs in through
   *  where the owner has a choice of connection (`recipe-connection-choices.ts`).
   *  Called once per listing, so the stores are read once. Absent ⇒ no recipe
   *  tool takes a `connections` argument. */
  connectionChoices?: () => (recipe: RecipeDefinition) => ReadonlyArray<Tier2ConnectionSlot>;
  /** D-339 slice 12a — the owner's chats' switch for a Body's numbers, which a held Body's note tells
   *  them (`work.read`). Late-bound; absent ⇒ the note says the read asks. */
  bodyNumbers?: () => Pick<import('./body-numbers-setting.js').BodyNumbersSetting, 'forChats'> | undefined;
  /** D-237 P1 — injectable clock for the source-freshness verdicts the
   *  collection reads now carry. Absent ⇒ `Date.now`, matching every D-236 call
   *  site. Present so a test can pin an age rather than infer one from wall
   *  clock, which is how a staleness assertion becomes a flake. */
  now?: () => number;
  getSituationAccess?: () => import('./situations/access.js').SituationAccess | undefined;
  /** D-410 slice 4a — whether an AI automation's case holds this email: one of the messages handed to it. Its turn
   *  reads that email past the sphere fence, which refuses every other read of its source; absent, it reads none.
   *  Late-bound: the automation is composed after the chat. */
  aiAutomationCaseHolds?: (
    automation: { readonly automation_id: string; readonly case_id: string },
    ref: { readonly slug: string; readonly record_id: string },
  ) => boolean;
  /** D-410 §6 — whether a turn working these emails also reads this earlier one of their conversation: one their sender
   *  already has. The same answer admits the read at the dispatch and points the AI at the email. Absent: none. */
  aiAutomationReadsEarlier?: (
    attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
    ref: { readonly slug: string; readonly record_id: string },
  ) => boolean;
  /** D-343 slice 1 — the occasions made in Yours, for `work.update` of an occasion. Late-bound:
   *  Yours is composed after the chat. */
  getOccasions?: () => ChatOccasions | undefined;
  /** D-343 slice 1 (ruling 15) — the mail facts, for `work.update` of one, which makes the
   *  record it closes through. Late-bound: the mail facts are composed after the chat. */
  getMailFacts?: () => MailFactClose | undefined;
  /** D-343 slice 2 — the owner's closing records, for `episode.record`. Late-bound: the episode
   *  store is composed after the chat. */
  getClosingRecords?: () => import('./situations/closing-records.js').ClosingRecords | undefined;
  /** D-419 slice 2 — the owner's goals, for `goal.read` and `goal.start`. Late-bound: goals are composed after the chat. */
  getGoals?: () => import('./goals/goal-chat-tools.js').GoalsForChat | undefined;
  /** D-419 slice 3 — whether a goal's turn may read with a recipe, by the tool it is called as. Absent ⇒ with none. */
  goalReads?: (goal: import('@recued/contracts').GoalSourceContext, toolName: string) => boolean;
  getContactStore: () => ContactStore | undefined;
  getCollectionRegistry: () => CollectionRegistry | undefined;
  /** The unified local+remote file view. ⛔ WITHOUT IT `file.search` SEES ONE
   *  COLLECTION AND NO REMOTE SOURCE AT ALL — it read
   *  `registry.get('file', 'received')` directly, alone among the search tools
   *  (`mail` and `calendar` both fan out across their platform), and D-192
   *  remote files live in `file_meta_ref`, which is not a collection, so no
   *  amount of fan-out would have reached them either.
   *
   *  Late-bound and optional: a dbless / partial harness has no meta store, and
   *  absent ⇒ the handler falls back to the single-collection read rather than
   *  failing. That fallback is the PRE-EXISTING behaviour, so a missing wire
   *  costs remote reach and never correctness. */
  getFileViewResolver?: () => FileViewResolver | undefined;
  /** D-172 P2 — the session's own message rows, for `file.search`'s default
   *  (and safe) scope. Optional because a dbless / partial harness has no chat
   *  store; absent ⇒ session scope returns EMPTY with a stated reason rather
   *  than silently falling through to the whole file store. */
  getChatStore?: () => {
    listMessages(session_id: string): Promise<ReadonlyArray<{
      attachments?: ReadonlyArray<{ file_id: string }>;
      /** D-336 slice U — read by `contact.write` for whether the user named a contact in part. */
      role?: string;
      content?: string;
    }>>;
  } | undefined;
  /** ⛔ WIRED BUT UNCALLED — DELIBERATE. DO NOT TIDY THIS AWAY.
   *
   *  No handler in this file reads it (verified 2026-08-24: no call site and no
   *  destructured form, tree-wide). It went unused in `1e8552e3b` (D-198), which
   *  deleted `memory.search`'s audit half and left the seam behind.
   *
   *  ⛔⛔ CORRECTED 2026-08-24 — AN EARLIER VERSION OF THIS NOTE CALLED THE MISSING
   *  AUDIT CHAT TOOL A "GAP" AND ARGUED THIS DEP SHOULD BE KEPT TO BUILD ONE.
   *  That is backwards. Owner ruling, same day: **audit is OUT of chat because it
   *  is NOISE on that surface** — its removal from `memory.search` in `1e8552e3b`
   *  was the design working, not decay. And `data.timeline()` is NOT missing: it
   *  is alive on TWO surfaces (`mcp/timeline.ts` and `timeline-rpc-handler.ts`,
   *  D-174 #22) and spans strictly more than recall does — mail, calendar,
   *  enrichment, memory, annotation and link, entity-scoped — where
   *  `recall.search` is interaction + memory, query-scoped. The consumers that
   *  want a chronological feed HAVE one; chat is deliberately not among them.
   *
   *  ⇒ SO THE "A SPEND TOOL WILL NEED THIS HOOK" ARGUMENT IS RETIRED. D-250
   *  (`d94d8e444`) did add `AuditEntry.total_usage`, and nothing reads it back
   *  (chat reports only the CURRENT turn's usage on `ChatTurnAck`), but that is
   *  not a reason to keep a CHAT-tool dep: reading run spend belongs on the
   *  surfaces that already own run history, not here. Whoever next audits this
   *  file should decide keep-or-remove on the cost below, NOT on a future chat
   *  tool — there is no such tool planned.
   *
   *  ⚠ Bench task 75 was narrowed for this reason: it asked chat "what actions
   *  has Recued taken", the model correctly declined, and the task scored that
   *  honesty as a routing miss. The prompt was asking the chat surface for
   *  something that is deliberately not its job.
   *
   *  ⚠ "Uncalled" is not "safe to delete", and the two were conflated once
   *  already. It is supplied by the composition root
   *  (`wire-chat-orchestrator.ts`) and stubbed in 19 test files, so removing and
   *  later restoring it costs strictly more than leaving it. */
  getAuditLog: () => AuditLogStore | undefined;
  /** D-198 Slice 4 — the owner-authored + AI/customer-written `user_memory`
   *  store. `memory.write` writes here (stamped `contracted_user`) and
   *  `memory.search` reads it. Absent (db-less harness / pre-wire) →
   *  `memory.write` reports `execution_error` and `memory.search` returns an
   *  EMPTY result marked `unavailable`.
   *
   *  ⛔⛔ CORRECTED 2026-08-24 — THIS COMMENT DESCRIBED A REMOVED FEATURE, and it
   *  cost a reader real time. It said the "widened `memory.search` unions it with
   *  the audit log" and "falls back to the audit-only read". Neither is true:
   *  `createMemorySearchHandler` reads ONLY this store and returns
   *  `emptyMemoryResult(..., 'unavailable')` without it, and the handler's own
   *  comment is the current one — "The pool is now the ONLY half". The audit
   *  union was removed and the comment was not.
   *
   *  🔑 WHY A STALE COMMENT HERE IS EXPENSIVE, not cosmetic. This tool's
   *  DESCRIPTION is model-facing and says outright "It does NOT hold run
   *  history (what a recipe did)" — which is CORRECT. A reader who trusts this
   *  comment over the handler concludes the description is the thing that is
   *  wrong, and the obvious "fix" is to advertise run history to the model. That
   *  would make `memory.search` claim a capability it does not implement, so the
   *  model would route run-history questions here and get an empty pool back.
   *  ⇒ The description and the handler agree. This comment was the outlier. */
  getUserMemoryStore?: () => UserMemoryStore | undefined;
  /** D-336 slice E — the owner's lookups for a claim's linked ends (`ownerClaimRecords`): a
   *  held `memory.write` whose claim the owner changed on its card checks that claim by them,
   *  as the owner's own forms do. */
  getOwnerClaimRecords?: () => ClaimRecordLookups;
  /** D-336 slice O — the held calls of a Tier-1 tool still waiting for the owner, any
   *  caller's, oldest first (`listWaitingTier1Calls`): a held save is told of the saves of
   *  the same fact waiting beside it. Absent ⇒ none are compared, as before. */
  getWaitingCalls?: (tool: string) => Promise<readonly WaitingTier1Call[]>;
  /** D-336 slice Q — what a write made (a contact `contact.write` added, a note `memory.write`
   *  saved), told as it runs, with where its call came from: the server links a save to the
   *  contact its turn, or its AI app, added under the same name (`createClaimLinker`). Absent ⇒
   *  nothing is linked. */
  onRecordMade?: (made: ChatPlanMade, ctx: ChatDispatchContext) => Promise<void>;
  /** D-198 Slice 4 — the redaction-marker store, so `memory.search` HONORS the
   *  "forget this" overlay: a redacted (forgotten) row is omitted from recall
   *  (§5), never handed back to the model. Threaded alongside the user_memory
   *  store (both db-gated); absent → recall can't consult it (unreachable in a
   *  db-backed server where the user_memory store also exists). */
  getMemoryRedactionStore?: () => StorageCollection<MemoryRedactionRecord> | undefined;
  /** RUNG 4 — turns the QUERY into a vector so `memory.search` can fall through
   *  to meaning when no rung of the lexical ladder matched.
   *
   *  ⚠ THIS IS THE ONLY LLM CALL IN THE TOOL, which is why it is late-bound and
   *  optional rather than a required dep: absent ⇒ rung 4 is simply off, and
   *  `memory.search` stays the zero-token, provider-free SQL read it is today.
   *  It fires only after rungs 1–3 return nothing (~3% of queries on the pilot
   *  corpus), so the common path never pays for it. */
  getMemoryEmbedder?: () => MemoryEmbedder | undefined;
  /** D-198 Slice 4 — the realtime bus, so a `memory.write` fans a `memory`
   *  event and paired Memory lenses live-refresh (mirrors the owner-direct
   *  `memory.create` rpc, spec §7.7). Absent → the write still persists; the
   *  feed just refreshes on next navigation instead of live. */
  getEventBus?: () => EventBus | undefined;
  getEnrichmentStore: () => EnrichmentStore | undefined;
  getRecipeStore: () => RecipeStore;
  getExecutorConfig: () => ServerExecutorConfig;
  /** D-225 § 9.5.1 — the installed-pack inventory scan. Supplied ⇒ the chat
   *  catalog ALSO offers raw catalog ops (`recued_op_<opid>`), the SAME source
   *  the inbound door has had since D-182 §8.
   *
   *  ⛔ This absence is the entire reason declared pack ops had no chat
   *  presence. Nothing about the projection was door-specific — chat has its own
   *  catalog and simply never received the source. Absent here ⇒ no raw ops,
   *  which is today's behaviour and keeps every dbless / partial harness working
   *  unchanged. */
  scanInstalledPacks?: InstalledPackScan;
  /** D-337 slice L — the contract rows the owner's standing rulings live in
   *  (`readOwnerOperationOverride`), so a recipe read before it runs, while a call of its turn
   *  waits, sees a step the owner set to ask every time. Absent ⇒ no ruling is read: such a
   *  recipe still asks when it reaches that step, as before. */
  getContractScan?: () => ScanFn | undefined;
  /** D-337 slice O — the vendor operations a vendor-neutral CRM write can run on, one per catalog
   *  of the owner's CRM connections (`vendorNeutralWriteTargets`), so that recipe read sees each
   *  one's own setting. Absent ⇒ such a write counts as asking, as before. */
  neutralWriteTargets?: (crmAlias: string, verb: string) =>
    ReadonlyArray<{ readonly catalog_slug: string; readonly operation: string }> | undefined;
  /** D-225 § 9.5.1 step 2b — the raw-op dispatch deps, late-bound like
   *  `getExecuteRecipe` (they compose after the executor). Supplied ⇒ a chat
   *  caller can INVOKE the `recued_op_*` tools `createChatRawOpSource` offers.
   *
   *  ⚠ Source and dispatch are separate deps ON PURPOSE. A host that offered
   *  the tools without wiring the dispatch would advertise calls it cannot
   *  make; the registry builder below refuses that pairing rather than letting
   *  the model discover it at call time. */
  getRawOpDispatchDeps?: () => RawOpDispatchDeps | undefined;
  /** Recipe executor closure. Bound late by bin.ts (resolves the
   *  composed `executeDeps` at call time). When undefined the
   *  `recipe.run` + Tier 2 handlers surface `execution_error`. */
  getExecuteRecipe: () => ChatRecipeExecutor | undefined;
  /** D-193 amendment — chat's `recipe.schedule`: the scheduler over the
   *  server's schedule store (`schedule-installed-recipe.ts`). Late-bound: the
   *  store composes after the chat substrate. Undefined ⇒ the tool says
   *  scheduling is unavailable. */
  getPromptSchedules?: () => import('./prompt-schedules.js').PromptSchedules | undefined;
  getInstalledRecipeScheduler?: () => InstalledRecipeScheduler | undefined;
  /** D-255 — the canonical op tools reachable for this server's bound
   *  connections, already filtered by each connection's operation profile.
   *
   *  🔑 A THUNK, because the OWNER'S CATALOG AND A DOOR'S MUST COME FROM ONE
   *  BUILDER. The owner is the `user_self` contract and a door is another
   *  contract id; both resolve through the same grant, so a second producer here
   *  would be an owner/door branch wearing a different name. The composition root
   *  supplies `canonicalOpToolsForConnections(...)`, the same call `mcp-server`
   *  makes. Absent ⇒ no canonical tools in chat, which is the dbless posture. */
  getCanonicalOpTools?: () => ReadonlyArray<CanonicalOpToolDescriptor>;
  /** D-221 §3.3.3 defense-in-depth for an external MCP invocation. Grant
   * preflight owns the exposure-time refusal; this live check closes stale
   * grants, recipe upgrades, and the generic `recipe.run` umbrella. */
  preflightExternalRecipeDispatch?: (recipe: RecipeDefinition) => void;
  /** D-137/M-CHAT-2 — live Tier 3 annotation snapshot used by
   *  `createChatTier3Dispatch` to resolve `<connection>.<tool>` back
   *  to the upstream MCP tool name + Mary's current classification
   *  before dispatch. Optional for tests / dbless harnesses; absent
   *  means Tier 3 dispatch fails closed with `unknown_tool`. */
  getConnectionMcpAnnotations?: () => ReadonlyArray<ConnectionMcpAnnotationState> | undefined;
  /** D-228 slice 3 — which upstream MCP tools a governed pack op already
   *  reaches, for the connection named. The SAME lookup the chat catalog
   *  consults, so a name the catalog withdrew cannot be dispatched anyway.
   *
   *  ⛔ Absent ⇒ no suppression, matching the catalog's own absent branch. The
   *  two must agree on that default or a tool would be advertised and refused. */
  connectionMcpPackCoverage?: (connection_name: string) => ReadonlySet<string> | undefined;
  /** D-187 AMENDMENT — per-contract read-grant resolver. Threaded into the
   *  channel-aware gate for `enrichment.search` so Settings → MCP grant toggles take
   *  effect against external-agent dispatches the way they do for the
   *  `recued_enrichmentRead` / `enrichment-list` recipe reads. Optional — dbless harness
   *  skips. When absent, the gate falls back to the author-default checker (registry
   *  `mcp_exposed`). */
  getReadGrantResolver?: () => GatedReadGrantResolver | undefined;
  /** D-190 — the bound CRM mirror sources for a `crm_alias` (`deal`/`contact`/
   *  `account`), derived from the user's bound connections × the live vendor
   *  registry (`deriveBoundCrmMirrorSources`). The GENERIC replacement for the old
   *  hardcoded hubspot/salesforce source list — any bound CRM vendor (built-in or
   *  pack-declared) participates. Resolved at dispatch so a connection enroll /
   *  pack install is reflected on the next turn. Absent (db-less harness) → the
   *  fan-out has no mirror sources. */
  getBoundCrmMirrorSources?: (
    crmAlias: CrmAlias,
  ) => ReadonlyArray<{ source_id: string; scope: EnrichmentScope }>;
  /** S1 (CRM mirror freshness) — per-connection `synced_at` for a `crm_alias`,
   *  read from each bound connection's reconcile state (`last_run_at`, gated on a
   *  non-error last run). `deal.search` / `contact.search` attach the list to their
   *  result as `crm_freshness` so the AI can caveat / escalate stale mirror data
   *  (the mirror is eventually-consistent, not live). Absent (db-less harness /
   *  pre-housekeeping boot) → the handlers attach an empty list. */
  getCrmConnectionFreshness?: (
    crmAlias: CrmAlias,
  ) => ReadonlyArray<CrmConnectionFreshness>;
  /** S3 — live-fetch a connection's CURRENT record set from the vendor (the match-all
   *  canonical `<entity>.search` the reconciler's poll uses), for escalation when the
   *  mirror is stale or a narrow lookup missed. Returns the projected canonical
   *  records keyed by native id, or null on a failed / unavailable / un-granted poll
   *  (the handler then keeps the mirror result for that connection). Absent (db-less /
   *  no executor) → no escalation, mirror-only.
   *
   *  `origin` (D-192 CRM escalation parity) — the dispatch ctx's caller identity,
   *  threaded VERBATIM onto the poll's gated invoke (honest audit attribution + the
   *  catalog gateway's per-actor `contract.override` tightening — never the lying
   *  background `system` posture for a caller-triggered fetch). */
  getCrmLiveRecords?: (input: {
    vendor: string;
    entity: string;
    connection_name: string;
    origin?: EscalationOrigin;
  }) => Promise<Map<string, Record<string, unknown>> | null>;
  /** D-192 CRM escalation parity — resolve a bound connection's catalog binding
   *  (operation profile `catalog_slug` → installed manifest) so the S3 admission
   *  seam can judge the BACKING catalog tool + the `${entity}.search` op before
   *  any live fetch. Null = unresolvable (not enrolled / no binding / manifest
   *  missing — the poll's own config guards would refuse the same key). Absent
   *  (db-less harness) ⇒ admission runs binding-less: owner chat attempts (the
   *  poll's config guards own the failure), an external dispatch is refused
   *  fail-closed (admission that cannot run never admits). */
  getCrmEscalationBinding?: (
    connection_name: string,
  ) => { catalogSlug: string; manifest: IngredientManifest } | null;
  /** D-190 (generic reconciler MS3) — the dedicated CRM record mirror
   *  (`crm_record_mirror`) that `deal.search` reads. The reconciler + webhook
   *  funnels write one row per CRM record UNCONDITIONALLY (MS2), so reading the
   *  mirror — not the producer-gated enrichment store — surfaces EVERY deal, not
   *  just AI-enriched ones. Optional — absent (db-less harness / pre-wire) → the
   *  per-vendor deal sources return empty, same degradation as an absent
   *  `getBoundCrmMirrorSources`. */
  getCrmRecordMirror?: () => CrmRecordMirrorStore | undefined;
  /** D-192 read resolution — the freshness-enabled work-entity resolver
   *  `work.search` / `work.read` read (rich meta + `sourceFreshness`
   *  verdicts). Optional — absent (db-less harness) → both tools
   *  surface `execution_error`. */
  getWorkEntityResolver?: () => WorkEntityResolver | undefined;
  /** D-192 read resolution — the targeted-read spine (gateway fetch
   *  deps + the SAME declaration resolver the sync/write wires use).
   *  Late-populated by the post-listener runtime; absent → remote
   *  escalation degrades to the honest local answer. */
  getWorkEntityTargetedReadDeps?: () => WorkEntityTargetedReadDeps | undefined;
  /** D-192 P5 edges — backs `work.read`'s `include_related`. Same collection
   *  and therefore same grants as the owner row (see the dep's note in
   *  `work-entity-read-tools.ts`); absent → the flag discloses that the store
   *  is unwired rather than reporting an empty relationship set. */
  getWorkEntityEdgeStore?: () => Pick<WorkEntityEdgeStore, 'listByOwner'> | undefined;
  /** The LOCAL work-entity write path for the Tier-1 `work.create` tool — the
   *  same `WorkEntityCrudRpcDeps` the `work_entity.upsert` rpc uses, so a chat
   *  create and an owner's own click land through ONE dispatcher (warehouse
   *  events, enrichment cascade and audit all fan identically). Late-bound: the
   *  deps are assembled in `compose-listeners` once the store AND the
   *  bus-wired dispatchers exist. Absent ⇒ the tool reports `execution_error`
   *  rather than silently doing nothing. */
  getWorkEntityCrudDeps?: () => WorkEntityCrudRpcDeps | undefined;
  /** D-325 (2026-10-24) — the asset types `work.type` describes and `work.create`
   *  names (`asset-types.ts`). Absent ⇒ both report `execution_error`. */
  getAssetTypes?: () => AssetTypes | undefined;
  /** Slice 2 — the calendar write dispatchers behind `calendar.create` /
   *  `calendar.update` (`calendarStack.kernelDispatchers.*`). The SAME
   *  verified-then-reflected pair the reception booking seam and the
   *  `calendar-create` recipe step use, so a chat mutation, a booking and a
   *  recipe all land through one provider call + one warehouse mirror. */
  getCalendarWriteDeps?: () => CalendarWriteDeps | undefined;
  /** D-188 + the D-192 admission seam — the op-admission gate
   *  (`isFrozenByPause` + `isOpGranted`) for caller-triggered vendor
   *  escalations, which never traverse the op-admission gate on the
   *  invoke spine. Consulted by BOTH escalation families: the
   *  work-entity targeted reads (`work.search`/`work.read`) and the
   *  CRM S3 live escalation (`contact.search`/`deal.search`/
   *  `account.search`). Absent (dbless) ⇒ pause + op grants unenforced
   *  for owner chat; EXTERNAL escalation refused outright (fail closed
   *  — a door's admission cannot run without the gate). */
  getOpAdmissionGate?: () =>
    | Pick<OpAdmissionGate, 'isFrozenByPause' | 'isOpGranted' | 'isOwnerRecipeGranted' | 'isOwnerGoverned'>
    | undefined;
  /** D-320 audit — the governing contract's connection axis for the same escalations
   *  (late-bound off execute deps, like the gate): a contract that lists connections
   *  bounds the connection an escalated read signs in through. Absent (dbless) ⇒ that
   *  connection is not fenced, as at raw-op dispatch. */
  getContractOverlay?: () => Pick<ContractOverlayResolver, 'admitsConnection'> | undefined;
}

/** Hard ceilings to bound the per-call payload landing in the chat
 *  agent's main-turn prompt + the `chat.tool_call_completed` broadcast.
 *  Each list / search defaults to `DEFAULT_LIMIT` when args omit one;
 *  user-supplied values clamp to `MAX_LIMIT`. */
const DEFAULT_LIMIT = 20;

/** Body preview length on the LIST path (filters / date-range reads, which have
 *  no FTS snippet to stand in for content). Long enough to carry a short reply
 *  in full; short enough that listing a thread does not dump every message. */
const LIST_PREVIEW_CHARS = 400;
const MAX_LIMIT = 100;

const clampLimit = (raw: unknown): number => {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_LIMIT;
  const n = Math.floor(raw);
  if (n <= 0) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
};

const asObject = (raw: unknown): Record<string, unknown> | null => {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
};

const invalidArgs = (detail: string): ChatDispatchResult => ({
  ok: false,
  reason: 'invalid_args',
  detail,
});

const executionError = (detail: string): ChatDispatchResult => ({
  ok: false,
  reason: 'execution_error',
  detail,
});

/** Wrap a recipe.run result for the chat tool-loop.
 *
 *  Three outcomes, three shapes:
 *    - **owner-cancelled** (D-181 § 9 — `run_terminated` set: an
 *      `execution.kill` mid-flight or an `execution.cancel` of a queued call)
 *      → `{ ok: false, reason: 'run_cancelled', detail }`. NOT `ok: true`: a
 *      deliberate user cancellation is not a usable result, and the `detail`
 *      (the model-facing `runCancellationMessage`) echoes WHICH tool ran
 *      (`toolLabel`, never the args) + the do-NOT-retry / resolve-with-user
 *      posture, so the agent stops re-issuing the call and turns to the user.
 *    - **held for approval** → `{ ok: true, result: awaiting_approval shape }`
 *      via `projectRunResultForAgent` (no bare `success: false`, which a model
 *      reads as a silent failure → re-sends → loops).
 *    - **otherwise** (success / ordinary failure) → `{ ok: true, result }`
 *      passes through `projectRunResultForAgent` unchanged.
 *
 *  `toolLabel` is the tool the agent actually invoked (Tier 1 / 2 recipe id,
 *  Tier 3 `<connection>.<tool>`); it defaults to the run's `recipe_id`. The
 *  awaiting-approval projection still backs the MCP runRecipe paths; the
 *  cancellation `ok: false` shape is the chat-dispatch surface (the MCP wire
 *  returns its own result envelope). */
/** D-182 — the concise user-facing error line for a failed run (the activity row).
 *  The first error's message (the cli `not found` line / the step failure), never
 *  its `details` (no secrets — same content the Runs detail + the model see). */
const runFailureDetail = (result: ExecuteResponse): string => {
  const first = result.errors?.[0];
  const msg =
    first !== null && typeof first === 'object' && 'message' in first
      ? (first as { message?: unknown }).message
      : undefined;
  return typeof msg === 'string' && msg.length > 0 ? msg : 'the run did not complete';
};

/** D-402 slice F5 (§7.9) — the recipe whose standing permission for the owner's chats let some of this
 *  run's writes through without asking (an "Always", a site pass, a grant or a rule): its line in the
 *  chat offers "Stop allowing" for it. Read off the run's own record of what let each write through
 *  (`let_through`), never off its words. Not for "Yes, this time" alone, which ended with the run, nor
 *  for an AI app's run, which is stopped from the app's pages. */
export const stopAllowingOfRun = (result: ExecuteResponse): { stop_allowing_recipe_id?: string } => {
  const through = result.let_through;
  return through?.caller?.kind === 'owner_chat'
    && through.writes.some((write) => write.count > 0 && RUN_LET_THROUGH_STOPPABLE.has(write.by))
    ? { stop_allowing_recipe_id: result.recipe_id } : {};
};

export const wrapRecipeRunResult = (
  result: ExecuteResponse,
  toolLabel?: string,
  /** The conversation the run was asked from (`ctx.execution_source`): a held run's approval
   *  is said to be answered there when it goes there ({@link approvalChannelOf}). */
  conversation?: unknown,
): ChatDispatchResult => {
  // Host-owned metadata: never infer this from `result_ref`, recipe ids, or
  // model-visible output. It exists only when the execute handler confirmed
  // that the exact audit anchor was durably written.
  const run_id = executeResponseAuditRunId(result);
  const dish_id = executeResponseStandingDishId(result);
  const missed = new Set(result.steps?.flatMap((step) => step.failed_channels ?? []));
  const runAddress = {
    ...(missed.size > 0 ? { failed_channels: [...missed] } : {}),
    ...(run_id !== undefined ? { run_id } : {}),
    ...(dish_id !== undefined ? { dish_id } : {}),
    // A run that wrote and then held, failed or was cancelled may have written under it too.
    ...stopAllowingOfRun(result),
  };
  if (result.run_terminated !== undefined) {
    return {
      ok: false,
      reason: 'run_cancelled',
      detail: runCancellationMessage(result.run_terminated, toolLabel ?? result.recipe_id),
      ...runAddress,
    };
  }
  const projected = projectRunResultForAgent(result, { conversation });
  if (result.awaiting_approval === true) {
    return {
      ok: true,
      result: projected,
      run_held: { kind: 'approval' },
      ...runAddress,
    };
  }
  if (result.container_pick_required !== undefined) {
    return {
      ok: true,
      result: projected,
      run_held: { kind: 'container_pick' },
      ...runAddress,
    };
  }
  if (result.create_plan_required !== undefined) {
    return {
      ok: true,
      result: projected,
      run_held: { kind: 'create_plan' },
      ...runAddress,
    };
  }
  // D-410 ruling 22, slice 1d — a run held for a colleague's yes: held, never failed, and only the colleague answers it.
  if (result.awaiting_peer === true && result.waiting_for_colleague !== undefined) {
    const colleague = result.waiting_for_colleague;
    return {
      ok: true,
      result: {
        ...(projected as unknown as Record<string, unknown>),
        status: 'awaiting_colleague',
        message: heldForColleagueChatMessage(colleague.name),
        ...(colleague.until !== undefined ? { waits_until: new Date(colleague.until).toISOString() } : {}),
        ...(conversationCarriesOn(conversation) ? { after_approval: HELD_FOR_COLLEAGUE_CARRIES_ON_MESSAGE } : {}),
      },
      run_held: { kind: 'colleague', colleague: colleague.name },
      ...runAddress,
    };
  }
  // D-182 — a genuinely FAILED run (returned errors, NOT held for approval) carries
  // a user-facing failure line the chat broadcast renders as an ERROR activity row.
  // The model-facing result stays `ok: true` (the projected shape) — the tuned
  // anti-loop posture is intact; the model still gets the full errors[] to narrate.
  // All held third states returned above, so only a genuine completed failure
  // reaches this activity-row signal.
  // D-346 follow-up — what the run needed, offered under the owner's answer ("Reconnect …", "Turn it on"). Only the
  // owner's own runs carry it, and the model never reads it. ⛔ A run that went through too: a loop goes on past an item
  // that failed, and a switched-off program that failed every item was offered nothing (2026-12-24); a record an item was
  // refused at among them (D-410 slice 1c, §17.1).
  const needs = result.run_needs !== undefined && result.run_needs.length > 0
    ? { fixes: result.run_needs.map((need) => ({ kind: 'run_need' as const, need })) } : {};
  if (result.success === false) {
    return {
      ok: true,
      result: projected,
      run_failed: { detail: runFailureDetail(result) },
      ...runAddress,
      ...needs,
    };
  }
  return { ok: true, result: projected, ...runAddress, ...needs };
};

const errMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** D-410 slice 1c — the records a vendor-neutral call's run was refused at, as fixes under the owner's chat answer
 *  (§17.1). A recipe's run offers every need it has (`wrapRecipeRunResult`). */
const recordFixesOf = (needs: readonly RunNeed[] | undefined): ChatFix[] =>
  (needs ?? []).filter((need) => need.kind === 'record').map((need) => ({ kind: 'run_need' as const, need }));

/** D-410 slice 1c — a direct call refused at the record it settles (§3.4, 11 and 12; §17.2 1). The model reads its
 *  cause and fix as the call's error, as before; the owner also gets the record under the answer, as a run's need,
 *  with its pack for a vendor's record. A link to the record, never a way to make the call anyway. */
const refusedAtRecord = (err: unknown, opId: string): ChatDispatchResult | null => {
  const refusal = (err as { op_term_refusal?: unknown } | null)?.op_term_refusal;
  if (!isOpTermRefusal(refusal)) return null;
  // A Records record names its pack by its own slug; a Records pack's op is also offered under its generated
  // `records-<hash>` id, which no page knows.
  const parsed = parseOpId(opId);
  const pack_slug = refusal.record.in_records?.pack_slug ?? (parsed?.tier === 'pack' ? parsed.pack : undefined);
  const need: RunNeed = { kind: 'record', step_id: opId, refusal, ...(pack_slug !== undefined ? { pack_slug } : {}) };
  return { ok: false, reason: 'execution_error', detail: errMessage(err), fixes: [{ kind: 'run_need', need }] };
};

/** A run or a schedule that threw. D-323 — a `pack_not_installed` refusal keeps
 *  its packs as data beside its sentence, so chat can offer them under its
 *  answer (`install-offers/needed-packs.ts`). */
const refusalOf = (error: unknown): ChatDispatchResult => {
  const missing_packs = missingPacksOfRefusal(error);
  return missing_packs.length > 0
    ? { ok: false, reason: 'execution_error', detail: errMessage(error), missing_packs }
    : executionError(errMessage(error));
};

/** The execution boundary has already rejected these input keys before running
 *  recipe steps. Give a chat caller the public argument names, including when
 *  index mode showed only the recipe summary. Overlay errors need owner repair. */
const recipeWireArgumentRefusal = (error: unknown, recipe: RecipeDefinition): ChatDispatchResult | undefined => {
  if (!(error instanceof RpcError) || error.code !== UNDECLARED_CONFIG_ARGUMENT) return undefined;
  const { undeclared, declared } = error.details ?? {};
  if (!Array.isArray(undeclared) || !undeclared.length || !Array.isArray(declared)
    || !undeclared.every(issue => issue?.origin === 'wire' && typeof issue.key === 'string')) return undefined;
  const schema = deriveTier2ArgSchema(recipe);
  const allowed = Object.keys(asObject(schema.properties) ?? {}).filter(key => declared.includes(key));
  const describe = (keys: readonly string[]) => keys.map(key => JSON.stringify(key)).join(', ');
  const rejected = describe(undeclared.map(issue => issue.key));
  const accepted = allowed.length ? `This recipe accepts ${describe(allowed)}. ` : 'This recipe has no caller-supplied configuration keys. ';
  const requiredNames = schema.required;
  const required = Array.isArray(requiredNames) ? allowed.filter(key => requiredNames.includes(key)) : [];
  return invalidArgs(`The recipe refused ${rejected} before running any steps. `
    + accepted + (required.length ? `Required arguments are ${describe(required)}. ` : '')
    + 'Use the exact argument names or look up the recipe with tools.search for its argument schema.');
};

/** D-137 P2 § A.4 Codex P2 fold — clamp merged fan-out candidates to
 *  the per-call ceiling. Each source threads the user-supplied `limit`
 *  in isolation, so a 3-source fan-out with `limit: 10` can return up
 *  to 30 candidates. The chat agent's main-turn prompt + broadcast
 *  payload assume the documented `MAX_LIMIT` ceiling holds at the
 *  envelope level; truncating after the merge enforces it.
 *
 *  Sequential fan-out order is preserved (local first, then platform
 *  mirrors); the truncation drops trailing platform-source rows when
 *  the cap binds. `partial` / `partial_failures` carry through
 *  unchanged — degradation state isn't a function of how much was
 *  returned. */
const clampScopeSearchResult = <T>(
  result: import('@recued/contracts').ScopeSearchResult<T>,
  limit: number,
): import('@recued/contracts').ScopeSearchResult<T> => {
  if (result.candidates.length <= limit) return result;
  const truncated = result.candidates.slice(0, limit);
  return result.partial
    ? {
        candidates: truncated,
        partial: true,
        ...(result.partial_failures
          ? { partial_failures: result.partial_failures }
          : {}),
      }
    : { candidates: truncated };
};

/** D-137 P3 § A.5 — wrap a clamped fan-out result with a confidence-
 *  shape envelope so the chat agent loop drives disambiguation UX off
 *  the candidate distribution instead of a tunable confidence knob.
 *
 *  Reuses the per-source `score` field carried through fan-out (P2
 *  preserved it on `ScopeSearchCandidate<T>`). Per-record recency
 *  resolver is supplied per tool — `contact.search` keys off
 *  `recent_activity_at`; `deal.search` keys off `close_date`.
 *
 *  Pure. The wrapped envelope contains the same `candidates` /
 *  `partial` / `partial_failures` triplet plus a `shape` discriminator;
 *  the agent's main-turn prompt reads `shape.pattern` to select the
 *  per-pattern response template. */
const augmentWithConfidenceShape = <T>(
  result: ScopeSearchResult<T>,
  recencyKey?: (item: T) => number,
): ScopeSearchResult<T> & { envelope: ChatConfidenceEnvelope<T> } => {
  const scored: ReadonlyArray<confidenceShape.ScoredCandidate<T>> =
    result.candidates.map((c: ScopeSearchCandidate<T>) =>
      typeof c.score === 'number'
        ? { record: c.record, score: c.score }
        : { record: c.record },
    );
  const shape = confidenceShape.classifyConfidenceShape(scored, {
    ...(recencyKey ? { recencyKey } : {}),
  });
  // Closed-list pattern → ChatConfidenceShape projection. The internal
  // `ConfidenceShape<T>` and contract `ChatConfidenceShape<T>` agree on
  // every field; the projection is a structural copy so the contract
  // surface doesn't depend on the engine package's types directly.
  const projected: ChatConfidenceEnvelope<T>['shape'] =
    shape.pattern === 1
      ? {
          pattern: 1,
          top: shape.top,
          alternatives: shape.alternatives,
          measures: shape.measures,
        }
      : shape.pattern === 2
        ? {
            pattern: 2,
            top: shape.top,
            close: shape.close,
            alternatives: shape.alternatives,
            measures: shape.measures,
          }
        : shape.pattern === 3
          ? {
              pattern: 3,
              candidates: shape.candidates,
              measures: shape.measures,
            }
          : { pattern: 4, measures: shape.measures };
  return { ...result, envelope: { shape: projected } };
};

const recencyKeyForContact = (c: ChatContactCandidate): number =>
  typeof c.recent_activity_at === 'number' && Number.isFinite(c.recent_activity_at)
    ? c.recent_activity_at
    : 0;

const recencyKeyForDeal = (c: ChatDealCandidate): number =>
  typeof c.close_date === 'number' && Number.isFinite(c.close_date)
    ? c.close_date
    : 0;

// Accounts carry no uniform recency field across vendors (no close_date /
// activity timestamp on the canonical projection), so the confidence-shape
// tie-break ranks by score alone — a constant 0 is the honest signal.
const recencyKeyForAccount = (_c: ChatAccountCandidate): number => 0;

/** D-137 Trio #D Codex P1 fold — derive ExecuteRequest's
 *  `trigger_source` from the dispatch channel. MCP-wire dispatches
 *  trip the engine's `gate_mcp_private` chain (`execute-handler.ts`
 *  L236: `isMcpTriggeredRecipe = request.trigger_source === 'mcp'`),
 *  which threads through `createEnrichmentReader` + the kernel
 *  `enrichment-list` ingredient + timeline filtering. Internal-channel
 *  dispatches stay `'chat'` so audit attribution + Memory's "Recent
 *  activity" feed shape stay unchanged for Mary's own chat usage. */
const channelTriggerSource = (
  ctx: ChatDispatchContext,
): 'mcp' | 'chat' =>
  ctx.channel === 'mcp_wire' ? 'mcp' : 'chat';

/** D-187 AMENDMENT — read-grant reject helper. Mirrors the recipe-channel
 *  `enrichment-list` gate so an external MCP agent invoking `enrichment.search` honours
 *  the same per-topic `enrichment.<topic>` grant. D-187 AMENDMENT 3b — resolves the
 *  grant against the dispatch's GOVERNING contract via {@link GatedReadGrantResolver.resolveForSource}:
 *  the owner's own chat / messenger agent → the OWNER contract (permissive by default,
 *  honouring an explicit topic revoke — the D-153 admit-all `user_self` skip for AI
 *  channels is GONE), an external MCP-wire agent → its door contract, a contract-free
 *  dispatch → the author-default; per-(contract, topic), folding the former scope-fence +
 *  `mcp_exposed` visibility. Returns `null` when allowed, or a `bad_request`-shaped
 *  `ChatDispatchResult` when rejected. The owner's revoke of a topic now reaches their
 *  own AI's reads — behavior-preserving at zero revokes (the owner is permissive). */
const mcpPrivateRejection = (
  ctx: ChatDispatchContext,
  topic: string,
  readGrantResolver: GatedReadGrantResolver | undefined,
): ChatDispatchResult | null => {
  if (!isEnrichmentTopic(topic)) return null;
  const checker = ctx.execution_source
    ? (readGrantResolver?.resolveForSource(ctx.execution_source)
      ?? AUTHOR_DEFAULT_READ_GRANT_CHECKER)
    : AUTHOR_DEFAULT_READ_GRANT_CHECKER;
  if (checker.isTopicReadGranted(topic as EnrichmentTopic)) {
    return null;
  }
  return {
    ok: false,
    reason: 'classification_blocked',
    detail: readRefusalSentence(`Reading the topic '${topic}'`, topicGrantEntry(topic as EnrichmentTopic), isOwnersOwnCall(ctx.execution_source)),
  };
};

/** D-205 #3 — the RAW-COLLECTION read fence for the Tier-1 scope-search plane.
 *
 *  The sibling of {@link mcpPrivateRejection} (which fences enrichment TOPICS) over the
 *  other half of the same `(contract × grant)` matrix: the `data.<collection>` grant rows
 *  the D-187 read-grant checker resolves. Same governing-contract resolution — owner →
 *  permissive, a door → its bound contract's row, contract-free → author-default.
 *
 *  🔑 **Why this exists.** The native MCP read tools (`recued_dataTimeline`,
 *  `recued_contactEngagementsList`) honour these rows, and so does the recipe plane (the
 *  same grants derive `scope_restrictions`, which `evaluateScopeRestrictions` enforces at
 *  the preflight gate). The Tier-1 tools did NOT: `isCollectionReadGranted` had zero call
 *  sites in this file, so a door whose owner had REVOKED `contact` in the grants panel
 *  still read the entire contact graph through `contact.search`. Two fences on one door,
 *  and the one the owner can see did not compose with the one that ran — a revoke that
 *  did not revoke. The default posture is UNCHANGED (owner ruling, 2026-07-12: the raw
 *  collections stay author-default ADMIT — it is the owner's call which contract gets the
 *  spine, not ours to predict). This makes that call ENFORCEABLE, nothing more:
 *  behavior-preserving at zero revokes.
 *
 *  ⚠ Callers pass a `CanonicalCollectionName`; a collection outside `READABLE_COLLECTIONS`
 *  is out of this fence's jurisdiction (`memory` / enrichment topics / sidecars keep their
 *  own gates — see `read-collection-grant.ts`). */
export const isCollectionReadGrantedForDispatch = (
  deps: Pick<ChatToolHandlerDeps, 'getReadGrantResolver'>,
  ctx: ChatDispatchContext,
  collection: ReadableCollection,
): boolean => {
  const checker = ctx.execution_source
    ? (deps.getReadGrantResolver?.()?.resolveForSource(ctx.execution_source)
      ?? AUTHOR_DEFAULT_READ_GRANT_CHECKER)
    : AUTHOR_DEFAULT_READ_GRANT_CHECKER;
  return checker.isCollectionReadGranted(collection);
};

// ────────────────────────────────────────────────────────────────
// contact.search — D-137 P2 fan-out across local + HubSpot + Salesforce
// ────────────────────────────────────────────────────────────────

/** D-137 P2 § A.4 — per-tool source args. Both contact / deal fan-outs
 *  share this shape; per-source projections do their own field-name
 *  mapping at the meta layer.
 *
 *  D-145 PA8 follow-on extends the contact fan-out with `phone` and
 *  `alias` identifier args. The platform-mirror sources don't (yet)
 *  carry the same merge-predicate fields as the local warehouse, so
 *  they ignore phone/alias and silently return empty for those
 *  identifier kinds — the local source carries the load. */
interface ScopeSearchArgs {
  query?: string;
  email?: string;
  /** D-167 B3 — org-scoped contact search (case-insensitive `company`
   *  substring). The chat dispatch boundary routes an aliased `pii.Org`
   *  here from `query`; a raw org name the model passes directly also
   *  lands here. Local source only — platform mirrors don't carry a
   *  normalized company column yet (they return empty, like phone/alias). */
  company?: string;
  /** D-145 PA8 follow-on — exact-match E.164-canonical phone lookup. */
  phone?: string;
  /** D-145 PA8 follow-on — alias-pattern lookup. When `platform` is
   *  supplied the substrate uses the `platform_id` branch (cross-
   *  contact globally unique); when omitted, the substrate uses the
   *  `chat_alias` branch (per-contact dedup; may surface alternatives). */
  alias?: string;
  platform?: ContactAliasPlatform;
  /** D-190 deal.search union slice — canonical deal filters applied uniformly
   *  over the cross-vendor materialized mirror union (every vendor projects these
   *  identically, so the AI vocabulary is vendor-neutral). `close_state` is
   *  enum-validated at the handler; `close_since`/`close_until` bound the deal
   *  close date (unix-ms, inclusive). Deal fan-out only — the contact sources
   *  ignore them. */
  close_state?: string;
  close_since?: number;
  close_until?: number;
  /** D-190 account.search — exact case-insensitive website-domain lookup, the
   *  CRM account's strong identifier. Account fan-out only (deal / contact
   *  sources ignore it). */
  domain?: string;
  /** **D-206 — the REVERSE relationship lookup: this CONTACT's deals.** An email of one
   *  of the user's OWN contacts. Deal fan-out only.
   *
   *  The other end of the contract step 2 reads forward: a deal DECLARES `contact_id →
   *  ref{contact}`, so *"which deals point at this person?"* is the same declaration read
   *  backward — resolved through the durable identity link, filtered on the declared field,
   *  and answered with a COMPLETE total. Nothing is stored to make it work.
   *
   *  🔴 Reading it needs the `data.contact` grant (it resolves a core contact); a fenced
   *  door gets a NAMED partial_failure, never an empty list that reads as "no deals". */
  contact?: string;
  limit: number;
}

const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/** D-167 E.2 — stamp a chat-egress candidate with its inline `__entity`
 *  privacy marker so the entity-keyed resolver tags this record's PII
 *  (`email`/`name`/`target_id` for a contact; `owner` for a deal) wherever it
 *  re-embeds — the `candidates[].record` envelope AND every confidence-shape
 *  slot (the same record by ref) — from ONE bare entity declaration
 *  (`CANONICAL_PII_ENTITY_PRIVACY_TAGS`), and the model-bound seam strips the
 *  marker before egress. The marker is a runtime-only field read by FIELD NAME
 *  (`PII_ENTITY_MARKER_KEY`) by the resolver + strip, so it does not widen the
 *  candidate's typed contract. Mutates + returns the freshly-built candidate. */
const markEntity = <T extends ChatContactCandidate | ChatContactRecord | ChatDealCandidate | ChatAccountCandidate>(
  candidate: T,
  entity_id: 'contact' | 'deal' | 'account',
): T => {
  (candidate as unknown as Record<string, unknown>)[PII_ENTITY_MARKER_KEY] = entity_id;
  return candidate;
};

/** D-137 P2 — project local `ContactRecord` into the unified
 *  `ChatContactCandidate` shape. Preserves the email / name /
 *  lifecycle / recency fields the agent reasons over; richer local-
 *  only fields (`platform_ids`, `network_domain`, …) stay accessible
 *  through `data.contact.<email>` follow-up reads. */
const projectLocalContact = (
  row: Record<string, unknown>,
): ChatContactCandidate => {
  const email = typeof row['email'] === 'string' ? row['email'] : null;
  const candidate: ChatContactCandidate = {
    email,
    target_id: email ?? (typeof row['_id'] === 'string' ? row['_id'] : ''),
  };
  if (isString(row['name'])) candidate.name = row['name'];
  if (isString(row['identity_status'])) candidate.lifecycle_stage = row['identity_status'];
  if (isNumber(row['last_interaction'])) candidate.recent_activity_at = row['last_interaction'];
  if (isString(row['phone'])) candidate.phone = row['phone'];
  if (isString(row['company'])) candidate.company = row['company'];
  return markEntity(candidate, 'contact');
};

/** D-137 P2 — project a platform-reference enrichment meta snapshot
 *  into the unified `ChatContactCandidate` shape. HubSpot + Salesforce
 *  meta fields converge on `email` / `name` / `lifecycle_stage` /
 *  `recent_activity_at` per `CONNECTION_VENDOR_ENTITIES`; the projection
 *  reads those keys defensively (meta is open-vocabulary). */
const projectPlatformContact = (
  target_id: string,
  meta: Record<string, unknown>,
): ChatContactCandidate => {
  const email = isString(meta['email']) ? meta['email'] : null;
  const candidate: ChatContactCandidate = { email, target_id };
  if (isString(meta['name'])) candidate.name = meta['name'];
  if (isString(meta['lifecycle_stage'])) candidate.lifecycle_stage = meta['lifecycle_stage'];
  if (isNumber(meta['recent_activity_at'])) candidate.recent_activity_at = meta['recent_activity_at'];
  // The canonical keys every contact reconciler writes (`CRM_RECALL_SEED_FIELDS`).
  if (isString(meta['phone'])) candidate.phone = meta['phone'];
  if (isString(meta['company'])) candidate.company = meta['company'];
  return markEntity(candidate, 'contact');
};

/** D-137 P3 § A.5 Codex P1 fold #3 — synthesise a per-candidate
 *  confidence score from the source's filter shape. Without scores,
 *  every result passes through the classifier as Pattern 3 (refuse +
 *  show), which makes even a single exact-email lookup look
 *  ambiguous to the agent. Two filter intents drive the score
 *  ladder:
 *
 *    - `'exact'` (caller filtered by `email`) — primary key lookup;
 *      the source returned the row that exactly matches the
 *      requested identifier. Score `1.0` → top is high → Pattern 1
 *      (silent execute) when there's a single match, Pattern 2 when
 *      multiple sources independently returned the same identifier.
 *    - `'fuzzy'` (caller filtered by `query` substring) — substring
 *      match doesn't carry intent strength. Score `0.75` (above
 *      `CONFIDENCE_DOMINANT_SCORE` so single-result fuzzy still
 *      collapses to Pattern 1 — "I think you mean Peter"; multi-
 *      result fuzzy with identical scores collapses to Pattern 2 —
 *      "I'm guessing Peter A; other Peters: B, C").
 *    - `'list'` (no filter — bare listing) — score `0.6` (below
 *      `CONFIDENCE_DOMINANT_SCORE`; surfaces as Pattern 3 — refuse
 *      + show — which is the correct UX for "what contacts do I
 *      have?" intent).
 *
 *  The numeric values stay synced with `confidence-shape/classify.ts`
 *  threshold constants by inspection; future telemetry-driven
 *  retuning may calibrate per-source signals more precisely. */
const SOURCE_SCORE_EXACT = 1.0;
const SOURCE_SCORE_FUZZY = 0.75;
const SOURCE_SCORE_LIST = 0.6;

type ContactLookupKind = 'exact' | 'fuzzy' | 'list';
const lookupKindForArgs = (args: ScopeSearchArgs): ContactLookupKind => {
  // Identifier lookups (email / phone / platform_id alias) are exact
  // primary-key hits; plain chat alias + free-text query are fuzzy;
  // bare listing scores below the dominant threshold per § A.5.
  if (args.email || args.phone || args.domain || (args.alias && args.platform)) return 'exact';
  if (args.alias || args.query || args.company) return 'fuzzy';
  return 'list';
};
const scoreForLookupKind = (kind: ContactLookupKind): number =>
  kind === 'exact'
    ? SOURCE_SCORE_EXACT
    : kind === 'fuzzy'
      ? SOURCE_SCORE_FUZZY
      : SOURCE_SCORE_LIST;

/** D-137 P2 § A.4 — local source for contact fan-out. Reuses the P1
 *  query path (`ContactStore.list` / `.get`) but projects results into
 *  the unified candidate shape. Always enabled (the `'local'` source
 *  is never toggleable per `INSTANCE_PREFS` design — gating it would
 *  surface an empty tool). Throws propagate to the runner as
 *  `partial_failures` so a corrupt warehouse doesn't crash the fan-out. */
const buildLocalContactSource = (
  deps: ChatToolHandlerDeps,
  ctx: ChatDispatchContext,
): ScopeSearchSource<ScopeSearchArgs, ChatContactCandidate> => ({
  id: 'local',
  query: async (args) => {
    // D-205 #3 — the `data.contact` read fence on the CORE graph. Fences the LOCAL
    // source only: the vendor MIRROR + the outbound live escalation are a different
    // authorization axis (the connection's own grant — `admitSourceCatalogEscalation`
    // already judges the escalation per connection), and collapsing the two would deny
    // a door its granted CRM lens because it lacks the core-graph grant.
    //
    // THROWS rather than skipping. The fan-out turns a throw into a NAMED
    // `partial_failure` (+ `partial: true`); `isEnabled: false` would skip SILENTLY. A
    // protection decision has to be visible — an unexplained empty reads as "this person
    // does not exist", a false negative the model will report to the user as fact. And it
    // must never become `ok:false`: the Tier-1 ANTI-LOOP invariant (see
    // `createMemorySearchHandler`) is that an ungranted read is a guided EMPTY, because an
    // errored read sends a reasoning model into a retry-to-timeout loop.
    if (!isCollectionReadGrantedForDispatch(deps, ctx, 'contact')) {
      throw new Error(readRefusalSentence('Reading contacts', 'data.contact', isOwnersOwnCall(ctx.execution_source)));
    }
    const store = deps.getContactStore();
    if (!store) throw new Error('contact store unavailable');
    const score = scoreForLookupKind(lookupKindForArgs(args));
    if (args.email) {
      const row = store.get(args.email);
      if (!row) return [];
      return [{
        record: projectLocalContact(row as unknown as Record<string, unknown>),
        score,
      }];
    }
    if (args.phone) {
      const result = store.findByPhone(args.phone);
      if (result.contact) {
        return [{
          record: projectLocalContact(result.contact as unknown as Record<string, unknown>),
          score,
        }];
      }
      // Multiple non-tombstoned contacts share the phone (transitional
      // pre-D-138-merge state) — surface as fuzzy-scored alternatives
      // so the orchestrator doesn't collapse the ambiguous result to
      // Pattern 1 silent-execute.
      const altScore = SOURCE_SCORE_FUZZY;
      return result.alternatives
        .slice(0, args.limit)
        .map((alt) => ({
          record: projectLocalContact(alt as unknown as Record<string, unknown>),
          score: altScore,
        }));
    }
    if (args.alias) {
      const result = store.findByAlias({
        alias_pattern: args.alias,
        ...(args.platform !== undefined ? { platform: args.platform } : {}),
      });
      // Single resolved match → one candidate at the lookup-kind score.
      if (result.contact) {
        return [{
          record: projectLocalContact(result.contact as unknown as Record<string, unknown>),
          score,
        }];
      }
      // Ambiguous chat_alias → surface alternatives so the agent can
      // present a disambiguation prompt. Drop the score to the fuzzy
      // tier — the orchestrator's confidence-shape dispatch reads each
      // candidate's score; an exact-tier marker on ambiguous results
      // would mis-classify multi-candidate output as Pattern 1.
      const altScore = SOURCE_SCORE_FUZZY;
      return result.alternatives
        .slice(0, args.limit)
        .map((alt) => ({
          record: projectLocalContact(alt as unknown as Record<string, unknown>),
          score: altScore,
        }));
    }
    // D-167 B3 — org-scoped contact search. The chat boundary routes an aliased
    // `pii.Org` here from `query`; a raw org name lands here directly. Exclusive
    // branch (like name/email/phone) — when both `query` and `company` are set
    // the boundary has already cleared the one it moved, so only one fires.
    if (args.company) {
      const rows = store.list({ company_contains: args.company, limit: args.limit });
      return rows.map((r) => ({
        record: projectLocalContact(r as unknown as Record<string, unknown>),
        score,
      }));
    }
    const rows = store.list({
      ...(args.query ? { name_contains: args.query } : {}),
      limit: args.limit,
    });
    return rows.map((r) => ({
      record: projectLocalContact(r as unknown as Record<string, unknown>),
      score,
    }));
  },
});

/** D-137 P2 § A.4 — platform-mirror contact source factory. D-190 — GENERIC over
 *  vendor (`source_id` = any bound CRM vendor, `scope` its `connection.api.<vendor>
 *  .contact` mirror scope) AND reads the dedicated CRM record mirror (the generic
 *  reconciler MS3 repoint), NOT the producer-gated enrichment store — so EVERY
 *  contact surfaces, not just AI-enriched ones. Skips silently when the mirror
 *  isn't wired (dbless harness / pre-wire). Errors from the store surface as
 *  `partial_failure` entries via the runner. */
const buildPlatformContactSource = (
  deps: ChatToolHandlerDeps,
  source_id: string,
  scope: EnrichmentScope,
): ScopeSearchSource<ScopeSearchArgs, ChatContactCandidate> => ({
  id: source_id,
  query: async (args) => {
    const store = deps.getCrmRecordMirror?.();
    if (!store) return [];
    // Platform mirrors carry email + name on the meta snapshot today;
    // phone / alias aren't reconciled across vendors yet (D-128 platform-
    // reference substrate doesn't materialize a normalized phone column).
    // When the caller asks by phone / alias only, the right answer from
    // the platform source is "no match"; returning the full list would
    // be noise. The local source handles phone / alias on its own.
    if (!args.email && !args.query) return [];
    const score = scoreForLookupKind(lookupKindForArgs(args));
    const rows = store.list(scope, {
      ...(args.query ? { name_contains: args.query } : {}),
      ...(args.email ? { email_exact: args.email } : {}),
      limit: args.limit,
    });
    return rows.map((r) => ({
      record: projectPlatformContact(
        r.target_id,
        r.meta as unknown as Record<string, unknown>,
      ),
      score,
    }));
  },
});

/** How many contacts each candidate lookup of the name spelling check reads,
 *  and how many close names the hint offers. */
const CONTACT_SPELLING_CANDIDATES = 300;
const CONTACT_SPELLING_NAMES = 3;

/** The names on file a name lookup that found no one comes close to.
 *
 *  ⛔ FULL NAMES, NEVER A WORD OF ONE. The chat's privacy layer swaps the names
 *  on file for placeholders in everything the model reads, matching WHOLE names;
 *  a surname lifted out of one could slip through as the real word. A full name
 *  is swapped like any other, and a placeholder the model then searches with is
 *  turned back into the name before the search runs (`restoreChatAiResult`).
 *
 *  ⛔ ASKED OF THE SAME SOURCES, NEVER THE LIVE CRM. Absence is "this word alone
 *  finds no one" in the local graph and the bound CRM mirrors — the fan-out's
 *  own sources, behind their own read fences — and candidates are those sources'
 *  answers for the word's first and last three letters (a name lookup is a
 *  substring match). The live escalation is a vendor call made on the owner's
 *  credentials; a spelling hint must not spend one.
 *
 *  ⛔ FAILS CLOSED: a source that failed (fenced, unreachable) may hold the name,
 *  so a partial read anywhere means no hint. */
const contactNameRespellings = async (
  query: string,
  sources: ReadonlyArray<ScopeSearchSource<ScopeSearchArgs, ChatContactCandidate>>,
): Promise<{ typed: string[]; names: string[] } | undefined> => {
  const lookup = (needle: string, limit: number) => runScopeSearchFanout({ query: needle, limit }, sources);
  const typed: string[] = [];
  const close = new Map<string, { name: string; distance: number }>();
  // A name's words, split as the names on file are below ("O'Brian", "Smith-Jnes");
  // a part holding a digit or an "@" is a number or an address, not a name.
  const words = query.split(/\s+/u)
    .filter((part) => !/[\p{N}@]/u.test(part))
    .flatMap((part) => part.split(/[^\p{L}\p{M}]+/u));
  const seen = new Set<string>();
  for (const word of words) {
    const term = word.toLowerCase();
    const max = spellingMaxDistance([...term].length);
    if (max === 0 || seen.has(term) || FTS_STOPWORDS.has(term)) continue;
    seen.add(term);
    const alone = await lookup(term, 1);
    if (alone.partial === true) return undefined;
    if (alone.candidates.length > 0) continue;
    typed.push(word);
    for (const needle of new Set([term.slice(0, 3), term.slice(-3)])) {
      const near = await lookup(needle, CONTACT_SPELLING_CANDIDATES);
      if (near.partial === true) return undefined;
      for (const candidate of near.candidates) {
        const name = candidate.record.name?.trim();
        if (name === undefined || name.length === 0) continue;
        let distance = max + 1;
        for (const token of name.split(/[^\p{L}\p{M}]+/u)) {
          if (token.length > 0) distance = Math.min(distance, boundedEditDistance(term, token.toLowerCase(), max));
        }
        // 0 would mean the name holds the word, which the lookup just denied.
        if (distance === 0 || distance > max) continue;
        const key = name.toLowerCase();
        const prior = close.get(key);
        if (prior === undefined || distance < prior.distance) close.set(key, { name, distance });
      }
    }
  }
  if (typed.length === 0 || close.size === 0) return undefined;
  const names = [...close.values()]
    .sort((a, b) => (a.distance - b.distance) || a.name.localeCompare(b.name))
    .slice(0, CONTACT_SPELLING_NAMES)
    .map((c) => c.name);
  return { typed, names };
};

/** ⚠ Model-facing. A name on file reaches the model as a placeholder
 *  (`pii.PersonN`), so it cannot judge the spelling itself: the hint says the
 *  search already did, and names the reading the answer begins with. Measured:
 *  "If that is who the owner meant" left that judgement to a model that could not
 *  make it, and it asked the owner to respell instead. Several close names are
 *  the owner's to choose between. */
const contactSpellingHint = (r: { typed: string[]; names: string[] }): string => {
  const quoted = (xs: readonly string[]): string => xs.length < 2
    ? `"${xs[0] ?? ''}"`
    : `${xs.slice(0, -1).map((x) => `"${x}"`).join(', ')} or "${xs.at(-1) ?? ''}"`;
  const typed = quoted(r.typed);
  const names = r.names.map((n) => `"${n}"`);
  const judged = 'Names can reach you as placeholders, so do not judge the spelling yourself: this search '
    + 'already compared them.';
  if (names.length === 1) {
    return `No contact's name holds ${typed}, but one contact's name is a close spelling of it: ${names[0]}. `
      + `${judged} Search again with the query ${names[0]}, then answer from that contact, beginning by `
      + `telling the owner you read ${typed} as ${names[0]}: it may be a different person.`;
  }
  return `No contact's name holds ${typed}, but these contacts' names are close spellings of it: `
    + `${names.join(', ')}. ${judged} Ask the owner which of them they meant, naming each.`;
};

const createContactSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const limit = clampLimit(args.limit);
    const email = typeof args.email === 'string' && args.email.length ? args.email : undefined;
    const query = typeof args.query === 'string' && args.query.length ? args.query : undefined;
    const phone = typeof args.phone === 'string' && args.phone.length ? args.phone : undefined;
    // D-167 B3 — org-scoped contact search (the chat boundary routes an aliased
    // `pii.Org` here; a raw org name lands here directly). MUST be threaded into
    // the fan-out args or the local source's company branch is unreachable.
    const company = typeof args.company === 'string' && args.company.length ? args.company : undefined;
    const alias = typeof args.alias === 'string' && args.alias.length ? args.alias : undefined;
    const rawPlatform = typeof args.platform === 'string' ? args.platform : undefined;
    if (rawPlatform !== undefined && !isContactAliasPlatform(rawPlatform)) {
      return invalidArgs(`platform '${rawPlatform}' is not a supported contact alias platform`);
    }
    const platform: ContactAliasPlatform | undefined = rawPlatform;
    const fanoutArgs: ScopeSearchArgs = {
      limit,
      ...(email ? { email } : {}),
      ...(query ? { query } : {}),
      ...(phone ? { phone } : {}),
      ...(company ? { company } : {}),
      ...(alias ? { alias } : {}),
      ...(platform ? { platform } : {}),
    };
    // D-190 — GENERIC cross-vendor fan-out (parity with deal.search): the local
    // `data.contact` source + one mirror source per BOUND CRM connection whose
    // vendor declares a `crm_alias: 'contact'` entity (built-in hb/sf OR a
    // pack-declared CRM), enumerated at dispatch from the live vendor registry — no
    // hardcoded vendor list. A user with no bound CRM still gets the local source.
    // D-419 slice 3 — ⛔ none of it for a goal's own turn: its owner let it read their contacts, and a CRM is an app they
    // tick by itself, whose own actions it then has.
    const contactsAlone = goalWakeOf(ctx.execution_source) !== undefined;
    const platformSources = (contactsAlone ? [] : deps.getBoundCrmMirrorSources?.('contact') ?? []).map((s) =>
      buildPlatformContactSource(deps, s.source_id, s.scope),
    );
    const sources: ReadonlyArray<
      ScopeSearchSource<ScopeSearchArgs, ChatContactCandidate>
    > = [buildLocalContactSource(deps, ctx), ...platformSources];
    try {
      const result = await runScopeSearchFanout(fanoutArgs, sources);
      // S3 — live-escalate stale / narrow-miss CRM connections (the local data.contact
      // source's email-keyed candidates are never matched by a connection prefix, so
      // they're preserved). narrow = a name/email lookup (what the mirror filters on).
      const freshness = contactsAlone ? [] : deps.getCrmConnectionFreshness?.('contact') ?? [];
      const escalated = await applyCrmLiveEscalation(deps, ctx, result, freshness, {
        narrowLookup: query !== undefined || email !== undefined,
        now: Date.now(),
        score: scoreForLookupKind(lookupKindForArgs(fanoutArgs)),
        project: projectPlatformContact,
        matches: (m) => matchesContact(m, { query, email }),
      });
      const clamped = clampScopeSearchResult({ ...result, candidates: escalated.candidates }, limit);
      const augmented = augmentWithConfidenceShape(clamped, recencyKeyForContact);
      // A NAME lookup that found no one, anywhere, with every source answering:
      // the closest names on file (`contactNameRespellings`).
      const respelled = query !== undefined && email === undefined && phone === undefined
        && company === undefined && alias === undefined
        && clamped.candidates.length === 0 && result.partial !== true
        ? await contactNameRespellings(query, sources)
        : undefined;
      return {
        ok: true,
        result: {
          ...augmented,
          crm_freshness: escalated.crm_freshness,
          ...(respelled !== undefined ? { hint: contactSpellingHint(respelled) } : {}),
        },
      };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// contact.read — one address-book contact's full record
// ────────────────────────────────────────────────────────────────

/** The provenance map's key (a contribution KIND) → the `ChatContactRecord` field it
 *  fills. Two differ (`org` → company, `address` → mailing_address), which is why
 *  it is a table (`CONTACT_MATCH_FIELD_CONTRIBUTION_KIND` records the same lesson).
 *  `photo` is never read by an agent. */
const CONTACT_READ_SOURCE_FIELDS: Readonly<Record<string, keyof ChatContactRecord>> = {
  name: 'name', org: 'company', title: 'title', address: 'mailing_address', birthday: 'birthday', phone: 'phone',
};

/** ⚠ Model-facing — each provenance rung in words, so a guessed company reads as a
 *  guess. */
const CONTACT_SOURCE_WORDS: Readonly<Record<ContactContributionSource, string>> = {
  manual: 'typed by the owner',
  user_confirmed: 'confirmed by the owner',
  vendor_meta: 'a CRM',
  contact_book: "the owner's contact book",
  derived: 'mail or calendar',
  ai_inferred: 'an AI guess',
  domain_inferred: 'a guess from the email domain',
};

const isoFromMs = (ms: unknown): string | undefined =>
  isNumber(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;

/** One address-book contact as an agent reads it: `contact.get`'s record, less
 *  what `ChatContactRecord` says an agent must not see. */
const projectContactRecord = (row: ContactRecord): ChatContactRecord => {
  const record: ChatContactRecord = {
    target_id: row.email,
    email: isMentionOnlyEmail(row.email) ? null : row.email,
  };
  if (isString(row.name)) record.name = row.name;
  if (isString(row.phone)) record.phone = row.phone;
  if (isString(row.company)) record.company = row.company;
  if (isString(row.title)) record.title = row.title;
  if (isString(row.birthday)) record.birthday = row.birthday;
  if (isString(row.anniversary)) record.anniversary = row.anniversary;
  if (row.relationship !== undefined) record.relationship = row.relationship;
  if (row.mailing_address !== undefined) record.mailing_address = row.mailing_address;
  if (row.privacy_marks !== undefined && row.privacy_marks.length > 0) record.privacy_marks = row.privacy_marks;
  if (isString(row.identity_status)) record.lifecycle_stage = row.identity_status;
  const firstSeen = isoFromMs(row.first_seen);
  if (firstSeen !== undefined) record.first_seen_at = firstSeen;
  const lastInteraction = isoFromMs(row.last_interaction);
  if (lastInteraction !== undefined) record.last_interaction_at = lastInteraction;
  if (isNumber(row.interaction_count)) record.interaction_count = row.interaction_count;
  const sources: Record<string, string> = {};
  for (const [kind, field] of Object.entries(CONTACT_READ_SOURCE_FIELDS)) {
    const source = row.projection_provenance?.[kind]?.source;
    // Only for a value the record shows: the source of an absent value explains nothing.
    if (source !== undefined && record[field] !== undefined) sources[field] = CONTACT_SOURCE_WORDS[source] ?? source;
  }
  if (Object.keys(sources).length > 0) record.sources = sources;
  return markEntity(record, 'contact');
};

/** ⚠ Model-facing — what the catalog description leaves out to stay small, said only
 *  when this record has it. */
const contactReadNotes = (record: ChatContactRecord): string | undefined => {
  const notes: string[] = [];
  if (record.privacy_marks !== undefined) {
    const marks = record.privacy_marks.map((mark) => mark.replace('_', ' ')).join(' and ');
    notes.push(`The owner marked this contact ${marks}: do not suggest reaching out unless the owner asks.`);
  }
  if (record.birthday?.startsWith('--') === true || record.anniversary?.startsWith('--') === true) {
    notes.push('A date written --MM-DD has no known year.');
  }
  return notes.length > 0 ? notes.join(' ') : undefined;
};

/** ⚠ Model-facing. */
const CONTACT_READ_NOT_FOUND = 'No contact in the owner\'s address book has this target_id. A CRM '
  + 'record\'s target_id (it starts with the CRM\'s name) is not in the address book: its details come '
  + 'from that CRM\'s own tools. Otherwise pass the `target_id` of a contact.search candidate.';

/** ⛔ The ADDRESS BOOK ONLY, so the table's `data.contact` fence covers all of it: a
 *  CRM record is never read here, and never resolved to the owner's contact through
 *  its link (D-205 keeps that edge moot by never projecting it). */
const createContactReadHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const targetId = typeof args.target_id === 'string' ? args.target_id.trim() : '';
    if (targetId.length === 0) return invalidArgs('target_id is required');
    // A read that could not run is not one that found nothing (`withExplicitEmpty`).
    const failed = (reason: string): ChatDispatchResult => ({
      ok: true,
      result: { contacts: [], partial: true, partial_failures: [{ source: 'local', reason }] },
    });
    const store = deps.getContactStore();
    if (!store) return failed('contact store unavailable');
    try {
      // An email reads the survivor of any merge; anything else may be a contact id,
      // which `contact.get` reads too.
      let row: ContactRecord | null;
      if (targetId.includes('@')) {
        let canonical = targetId;
        try { canonical = store.resolveCanonicalEmail(targetId).canonical_email; } catch { /* a broken chain: read the row itself */ }
        row = store.get(canonical);
      } else {
        row = store.getByContactIdResolved(targetId);
      }
      if (row === null) return { ok: true, result: { contacts: [], hint: CONTACT_READ_NOT_FOUND } };
      const record = projectContactRecord(row);
      const notes = contactReadNotes(record);
      return { ok: true, result: { contacts: [record], ...(notes !== undefined ? { hint: notes } : {}) } };
    } catch (e) {
      return failed(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// mail.search — generic Collection fan-out
// ────────────────────────────────────────────────────────────────

/** ⚠ `collectionReadFenced` LIVED HERE AND IS GONE. It built the fenced result for the
 *  three handlers that each called the fence by hand; `wrapCollectionFence` now does it
 *  at the table, from the tool's own `entity` + `FENCED_EMPTY_CONTAINER`, so nothing
 *  called this any more. TypeScript does not flag an unused module const, so it sat
 *  green — the same shape as the fence it replaced. `collectionReadFencedHint` survives
 *  and is the live copy. */

/** D-INDEX — did a fan-out FILL its quota, i.e. is the caller seeing a SLICE?
 *
 *  ⛔⛔ SILENCE ABOUT TRUNCATION IS WORSE THAN THE TRUNCATION. A model handed 20
 *  of 1,616 matches with no marker reports a complete-looking answer from a
 *  slice it has no reason to doubt — and it cannot know to narrow the query,
 *  because nothing told it there was anything to narrow. "Nothing here" and "I
 *  could not see everything" look identical to the consumer.
 *
 *  ⚠ `recall.search` has carried this vocabulary from the start (`partial`,
 *  `more_matches`, `exhausted`); the collection surfaces sliced silently. This
 *  brings them into line rather than inventing a new idea.
 *
 *  Approximate BY DESIGN: a store that returned exactly its quota probably has
 *  more, and one that returned fewer certainly does not. Counting the true total
 *  would mean a second unbounded query per store per turn — the cost the limit
 *  exists to avoid. False "there may be more" is cheap; false "that is all" is
 *  the failure being fixed. */
const filledQuota = (returned: number, quota: number): boolean => returned >= quota;

/** What a mail or calendar search did with words no record holds, and the
 *  closest word on file for each — the hint a `mail.search` / `calendar.search`
 *  result carries.
 *
 *  ⛔⛔ THESE SEARCHES RARELY COME BACK EMPTY, WHICH IS WHY THEY NEED THIS MORE
 *  THAN `work.search` DOES. On a miss a store retries over only the words its
 *  index holds (`relaxToPresentPrefixTokens`), so "Castelanos invoice" quietly
 *  becomes "invoice" and returns every invoice, from every sender, looking like
 *  an answer. No row says the name was dropped; this does, and names the
 *  spelling on file when one is close enough (`checkQuerySpelling`). Without a
 *  close word it still says the rows are not about the dropped word — an invoice
 *  from a stranger must not be answered with someone else's.
 *
 *  🔑 SAFE TO SUGGEST FROM THESE INDEXES. A caller reaches the handler only past
 *  the collection read fence (`wrapCollectionFence`) and never sphere-limited
 *  (`wrapSphereFence` refuses those outright), and the handler reads every row of
 *  every store it searches, so a word in their index is one this caller could
 *  have searched for itself.
 *
 *  ⛔ FAILS CLOSED. A store that cannot check its words, or throws trying, ends
 *  it: it may hold the word, and "no email holds X" would then be false.
 *
 *  ⚠ No rows and nothing close: undefined, so the explicit empty says it
 *  (`withExplicitEmpty`). ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const collectionSearchSpellingHint = (
  stores: ReadonlyArray<Pick<Collection, 'checkSpelling'>>,
  query: string,
  noun: { one: string; many: string },
  returnedRows: boolean,
): string | undefined => {
  const checks: FtsWordCheck[][] = [];
  for (const store of stores) {
    if (store.checkSpelling === undefined) return undefined;
    try {
      checks.push(store.checkSpelling(query));
    } catch {
      return undefined;
    }
  }
  const absent = absentFromAll(checks);
  if (absent.length === 0) return undefined;
  const corrections = mergeSpellingChecks(checks);
  if (!returnedRows && corrections.length === 0) return undefined;
  const quoted = (words: readonly string[]): string => words.length < 2
    ? `"${words[0] ?? ''}"`
    : `${words.slice(0, -1).map((w) => `"${w}"`).join(', ')} or "${words.at(-1) ?? ''}"`;
  const parts = [returnedRows
    ? `No ${noun.one} holds ${quoted(absent)}, so the results below match only the other words in the query.`
    : `No ${noun.one} holds ${quoted(absent)}.`];
  // A word with nothing close is still missing beside one that has it: "car insurance renewal" was read as "renewed" alone.
  const missing = absent.filter((word) => !corrections.some(({ typed }) => typed === word));
  if (returnedRows && missing.length > 0) {
    parts.push(`Do not answer as if they were about ${quoted(missing)}.`);
  }
  for (const c of corrections) {
    parts.push(`"${c.word}" is in ${c.records} ${c.records === 1 ? noun.one : noun.many}.`);
  }
  const [only] = corrections;
  if (corrections.length === 1 && only !== undefined) {
    parts.push(`If that is who or what the owner meant, search again for "${only.word}", and begin `
      + `your answer by telling the owner you read "${only.typed}" as "${only.word}": it may be a `
      + 'different name.');
  } else if (corrections.length > 1) {
    parts.push('If those are who or what the owner meant, search again with them, and begin your '
      + 'answer by telling the owner how you read their words: they may be different names.');
  }
  return parts.join(' ');
};

/** Only for searches that support OR. Read the samples on a miss, never on the retry that joins translations by OR.
 *  Name a single language as a fact alone, so an English mailbox costs nobody a second search. */
const searchLanguageHint = (query: string, rows: 'emails' | 'calendar events', sample: () => string[]): { language_hint?: string } => {
  const joined = /(?<![\p{L}\p{N}_])OR(?![\p{L}\p{N}_])/u.test(query.replace(/"[^"]*"/gu, ' '));
  if (joined) return {};
  let languages: string[];
  try { languages = sample(); } catch { return {}; } // Optional advice must not lose the search results.
  if (languages.length === 0) return {};
  if (languages.length === 1) return { language_hint: `As far as can be told, the newest ${rows} here are in ${languages[0]}.` };
  return { language_hint: `Search matches words, and the newest ${rows} here are in ${languages.slice(0, -1).join(', ')} and ${languages.at(-1)}. `
    + 'Before you say there is none, search once more with the word for it in each of these languages, joined by OR; a star after the stem of a word finds its other endings. '
    + 'Names and numbers stay as they are.' };
};

/** Each mailbox a `mail.search` result covers, by the `collection_slug` its
 *  matches carry, with the address it signed in as and its provider.
 *
 *  ⛔ A slug is whatever the mailbox was connected under, and the owner says "my
 *  Outlook" or an address: with slugs alone the model can only guess which
 *  mailbox they mean (owner, 2026-10-18: the model should see the address too,
 *  because the name does not always match how the owner refers to a mailbox). */
const mailboxAddresses = (collections: readonly Collection[]) =>
  collections.map((c) => ({ collection_slug: c.slug, ...mailboxAddressOf(c) }));

/** D-423 — the line below an email that brings a sign-in code or a password link, for the caller it is meant for. */
type MailLine = (row: { readonly hot_fields?: Readonly<Record<string, unknown>> }, text: unknown) => { note?: string };

const mailListMatch = (
  slug: string, record: Pick<CollectionRecord, 'record_id' | 'hot_fields' | 'received_at' | 'body_inline'>,
  ctx: Pick<ChatDispatchContext, 'channel' | 'time_zone'>, line: MailLine,
) => ({
  collection_slug: slug,
  record_id: record.record_id,
  hot_fields: mailFieldsForAi(record.hot_fields),
  received_at: record.received_at,
  ...mailEvidenceFor(ctx.channel, slug, record.record_id, record.received_at, ctx.time_zone),
  ...(typeof record.body_inline === 'string' && record.body_inline.length > 0
    ? { preview: record.body_inline.slice(0, LIST_PREVIEW_CHARS) }
    : {}),
  ...line(record, record.body_inline),
});

/** How to name one of the emails a search found to the user, said once beside them. */
const namingFoundMail = (found: readonly unknown[], channel: ChatDispatchContext['channel']): { citation_hint?: string } => {
  const citation_hint = found.length > 0 ? mailSourceGuidance.found(channel) : undefined;
  return citation_hint === undefined ? {} : { citation_hint };
};

const createMailSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    // D-205 #3 — the `data.mail` read fence, BEFORE the registry is touched. Same hole
    // `contact.search` had, and `mail` is the more sensitive collection.
    const registry = deps.getCollectionRegistry();
    if (!registry) return executionError('collection registry unavailable');
    // Each searched mailbox's verdict. An SMTP-only account is searched (its sent
    // copies) but mirrors no mailbox, so it has none (`isMirroredCollection`).
    const mailFreshness = (searched: readonly Collection[]) =>
      collectionSourceFreshnessFanOut(searched.filter(isMirroredCollection), (deps.now ?? Date.now)());
    const line: MailLine = (row, text) => signInMailNote(deps.tellsOfSignInMail, ctx?.execution_source, row.hot_fields?.subject, text,
      row.hot_fields?.from);
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const limit = clampLimit(args.limit);
    if (args.linked_thread !== undefined) {
      if (args.linked_thread !== true || Object.keys(args).some(key => key !== 'linked_thread' && key !== 'limit')) {
        return invalidArgs('Use linked_thread: true with an optional limit.');
      }
      const resolve = ctx.turn_state?.get(LINKED_MAIL_THREADS_STATE_KEY) as ReadLinkedMailThreads | undefined;
      const threads = ctx.channel === 'internal_function_call' && ctx.execution_source?.channel === 'chat'
        && isOwnersOwnCall(ctx.execution_source) ? await resolve?.() : undefined;
      if (!isCollectionReadGrantedForDispatch(deps, ctx, 'mail')) {
        return { ok: true, result: { matches: [], hint: collectionReadFencedHint('mail', isOwnersOwnCall(ctx.execution_source)) },
          ...ownerSwitchFix('data.mail', ctx.execution_source) };
      }
      const searched = new Set<Collection>();
      const matches = (threads ?? []).flatMap(thread => {
        const mailbox = registry.get('mail', thread.slug);
        if (!mailbox) return [];
        searched.add(mailbox);
        const seed = thread.thread_id === null ? mailbox.get(thread.seed_record_id) : null;
        const records = thread.thread_id === null ? (seed ? [seed] : []) : mailbox.list({
          platform: 'mail', slug: thread.slug, filters: { thread_id: thread.thread_id }, limit: limit + 1,
        });
        return records.map(record => mailListMatch(thread.slug, record, ctx, line));
      }).sort((a, b) => b.received_at - a.received_at || a.record_id.localeCompare(b.record_id));
      const collections = [...searched];
      // D-408 — mail received after this Chat's last answer is what is new to it.
      const lastAnswerAt = ctx.turn_state?.get(LINKED_MAIL_LAST_ANSWER_STATE_KEY);
      const since = typeof lastAnswerAt === 'number' ? lastAnswerAt : undefined;
      const listed = matches.slice(0, limit).map(match => since !== undefined && match.received_at > since
        ? { ...match, new_since_last_answer: true } : match);
      return { ok: true, result: {
        matches: listed,
        ...(since !== undefined ? { new_since_last_answer_count: matches.filter(match => match.received_at > since).length } : {}),
        more_matches: matches.length > limit,
        collections: collections.map(mailbox => mailbox.slug),
        mailbox_addresses: mailboxAddresses(collections),
        source_freshness: mailFreshness(collections),
        ...(collections.length === 0 ? { status: 'unavailable', hint: 'This Chat’s linked mail is unavailable.' } : {}),
        ...namingFoundMail(listed, ctx.channel),
      } };
    }
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    const since = typeof args.since === 'number' ? args.since : undefined;
    const until = typeof args.until === 'number' ? args.until : undefined;
    const filters =
      args.filters && typeof args.filters === 'object' && !Array.isArray(args.filters)
        ? (args.filters as Record<string, unknown>)
        : undefined;
    // `near_id` + `next`/`prev`: step outward from a matched message.
    const nearId = typeof args.near_id === 'string' && args.near_id.length
      ? args.near_id : undefined;
    const nextN = typeof args.next === 'number' && args.next > 0
      ? Math.min(10, Math.floor(args.next)) : 0;
    const prevN = typeof args.prev === 'number' && args.prev > 0
      ? Math.min(10, Math.floor(args.prev)) : 0;
    // One mailbox, when named. Record ids are only unique within a mailbox.
    const slug = typeof args.slug === 'string' && args.slug.length ? args.slug : undefined;
    const enrolled = registry.list().filter((c) => c.platform === 'mail');
    if (enrolled.length === 0) {
      // D-237 P1 — no mailbox is enrolled. `collections: []` is the fact, and
      // `source_freshness: []` must not be read as "the sources are fine": the
      // two empties answer different questions and the descriptor says so.
      return { ok: true, result: { matches: [], collections: [], source_freshness: [] } };
    }
    const collections = slug === undefined ? enrolled : enrolled.filter((c) => c.slug === slug);
    if (collections.length === 0) {
      // Named, not emptied: `collections: []` would claim no mailbox is enrolled.
      return {
        ok: true,
        result: {
          matches: [],
          more_matches: false,
          collections: enrolled.map((c) => c.slug),
          mailbox_addresses: mailboxAddresses(enrolled),
          mailbox_not_found: slug,
          note: `No enrolled mailbox has slug ${JSON.stringify(slug)}. Use a collection_slug returned by an earlier search.`,
          source_freshness: mailFreshness(enrolled),
        },
      };
    }
    try {
      // FTS5 path when the agent supplied a free-text query. Hot-field
      // path otherwise — `since` / `until` / `filters` still surface
      // even when query is empty. Per-collection limit divides the
      // budget so a single mailbox can't starve the others.
      const perCollectionLimit = Math.max(
        1,
        Math.ceil(limit / collections.length),
      );
      const aggregated: Array<Record<string, unknown>> = [];
      // Set when any store returned a full quota — see `filledQuota`.
      let moreAvailable = false;
      if (nearId !== undefined && (nextN > 0 || prevN > 0)) {
        // ── RELATIVE NAVIGATION ────────────────────────────────────────────
        // Walk outward from a message that DID match. A conversational answer
        // repeats none of the question's vocabulary, so no query reaches it —
        // only stepping to the next message can. DIRECTION is what makes it
        // cheap: the reply is AFTER, the context BEFORE, so the caller asks for
        // one side instead of paying for a whole thread.
        // ⛔⛔ AN UNRESOLVABLE ANCHOR MUST NOT ANSWER WITH AN EMPTY PAGE.
        // `neighbours()` returns [] both for "the anchor exists and has no
        // neighbour on that side" and for "no such record", so without this
        // check the two are ONE observation and the caller cannot tell a real
        // edge from an id it made up. Measured, that is not hypothetical: a
        // live model composed six `near_id` values it had never read
        // (`mail:pobm0001pob` …, pattern-matched off the corpus's id scheme)
        // and every one came back `ok: true, matches: []` — refusing by
        // SUCCEEDING, which reads as "the thread ends here" and is the one
        // answer that invites no correction.
        //
        // Stays `ok: true`: a Tier-1 read reports absence in the BODY, never by
        // failing, because `ok` is the anti-loop signal and an `ok: false` here
        // re-opens the agent retry loop over a caller error that retrying
        // cannot fix.
        const anchored = collections.filter((c) => {
          try {
            return c.get(nearId) !== null;
          } catch {
            return false;
          }
        });
        if (anchored.length === 0) {
          return {
            ok: true,
            result: {
              matches: [],
              more_matches: false,
              collections: collections.map((c) => c.slug),
              mailbox_addresses: mailboxAddresses(collections),
              anchor_not_found: nearId,
              note:
                `No message with record_id ${JSON.stringify(nearId)} exists in `
                + `${slug === undefined ? 'the enrolled mailboxes' : `mailbox ${JSON.stringify(slug)}`}, so there is nothing to step from. `
                + `Pass a record_id returned by an earlier search — ids cannot `
                + `be constructed or guessed.`,
              source_freshness: mailFreshness(collections),
            },
          };
        }
        // Two mailboxes can hold different messages under one record_id (an
        // IMAP `uid@folder` repeats across accounts). Walking both would mix
        // two conversations, so an unscoped anchor must be unique.
        if (anchored.length > 1) {
          return {
            ok: true,
            result: {
              matches: [],
              more_matches: false,
              collections: collections.map((c) => c.slug),
              mailbox_addresses: mailboxAddresses(collections),
              anchor_ambiguous: nearId,
              mailboxes: anchored.map((c) => c.slug),
              note:
                `record_id ${JSON.stringify(nearId)} exists in more than one mailbox, so its `
                + `neighbours would mix different messages. Pass slug with near_id: the `
                + `collection_slug of the result you are stepping from.`,
              source_freshness: mailFreshness(collections),
            },
          };
        }
        for (const c of anchored) {
          const near = (c as unknown as {
            neighbours?: (q: { anchor_id: string; next?: number; prev?: number }) => Array<{
              record_id: string; hot_fields: Record<string, unknown>;
              body_inline?: string; received_at: number;
            }>;
          }).neighbours;
          if (typeof near !== 'function') continue;
          // One direction at a time, asking for one message more than wanted:
          // only a message beyond the page means more context remains there.
          const side = (q: { next: number } | { prev: number }, wanted: number) => {
            if (wanted <= 0) return [];
            const rows = near.call(c, { anchor_id: nearId, ...q });
            if (rows.length > wanted) moreAvailable = true;
            return rows.slice(0, wanted);
          };
          const neighbours = [...side({ next: nextN + 1 }, nextN), ...side({ prev: prevN + 1 }, prevN)];
          for (const r of neighbours) {
            aggregated.push(mailListMatch(c.slug, r, ctx, line));
          }
        }
        return {
          ok: true,
          result: {
            matches: aggregated.slice(0, limit),
            more_matches: moreAvailable || aggregated.length > limit,
            collections: collections.map((c) => c.slug),
            mailbox_addresses: mailboxAddresses(collections),
            source_freshness: mailFreshness(collections),
            ...namingFoundMail(aggregated, ctx.channel),
          },
        };
      }
      for (const c of collections) {
        if (query) {
          const matches = c.search({
            platform: c.platform,
            slug: c.slug,
            query,
            ...(since !== undefined ? { since } : {}),
            ...(until !== undefined ? { until } : {}),
            limit: perCollectionLimit,
          });
          if (filledQuota(matches.length, perCollectionLimit)) moreAvailable = true;
          for (const m of matches) {
            aggregated.push({
              collection_slug: c.slug,
              record_id: m.record_id,
              hot_fields: mailFieldsForAi(m.hot_fields),
              // ⛔ The DATE must reach the model. Search returns RELEVANCE order,
              // so without this a retrieved conversation cannot be re-sorted and
              // the reader cannot tell a refusal from the acceptance that
              // followed it. The list path carried this all along.
              ...(typeof m.received_at === 'number' ? { received_at: m.received_at } : {}),
              ...mailEvidenceFor(ctx.channel, c.slug, m.record_id, m.received_at, ctx.time_zone),
              rank: m.rank,
              // ⛔⛔ THE BODY MUST SURVIVE THIS PROJECTION, and it is the reason
              // the row is worth anything. `snippet` is a window centred on the
              // match terms; hydrated `body` is the record. Dropped here, the
              // model is back to computing from a fragment — bench 276 reached
              // the right mail 11/11 and answered 0/11 that way, because the
              // window stopped one token before the rates the sum needed. There
              // is also a `mail.read` for exact/full reads, but retaining this
              // text avoids forcing another tool call for each search match.
              ...(typeof m.body === 'string' ? { body: m.body } : {}),
              ...line(m, m.body),
              ...(m.body_truncated ? { body_truncated: true } : {}),
              // ⛔ The label MUST survive this projection. Dropped here, the row
              // reaches the model indistinguishable from a full match and the
              // whole disclose-don't-decide argument for surfacing it collapses.
              ...(m.partial_match ? { partial_match: true } : {}),
              ...(m.thread_context ? { thread_context: true } : {}),
            });
          }
        } else {
          const rows = c.list({
            platform: c.platform,
            slug: c.slug,
            ...(filters ? { filters } : {}),
            ...(since !== undefined ? { since } : {}),
            ...(until !== undefined ? { until } : {}),
            limit: perCollectionLimit,
          });
          if (filledQuota(rows.length, perCollectionLimit)) moreAvailable = true;
          for (const r of rows) {
            aggregated.push({
              collection_slug: c.slug,
              record_id: r.record_id,
              hot_fields: mailFieldsForAi(r.hot_fields),
              received_at: r.received_at,
              ...mailEvidenceFor(ctx.channel, c.slug, r.record_id, r.received_at, ctx.time_zone),
              // ⛔⛔ THE LIST PATH RETURNED NO BODY, WHICH MADE THREAD-FOLLOWING
              // USELESS. Measured: told how to follow a conversation, the model
              // did it correctly — `query: null, filters: { thread_id }` — and
              // got back subjects and metadata with no text, then reported "the
              // messages are truncated and I can't see the settled figure". One
              // run fell back to the PROPOSAL (90 days) as if it were the
              // outcome. The search path has always carried a `snippet`; this
              // path carried nothing, so the answer was unreadable by
              // construction.
              //
              // Bounded, not full-fidelity: enough to read a short reply like
              // "no lets be fair and change it to 60 days", which is exactly the
              // shape a conversational answer takes.
              ...(typeof r.body_inline === 'string' && r.body_inline.length > 0
                ? { preview: r.body_inline.slice(0, LIST_PREVIEW_CHARS) }
                : {}),
              ...line(r, r.body_inline),
            });
          }
        }
      }
      // Clamp aggregated to the requested limit — fan-out can return
      // up to `perCollectionLimit * N_collections`, which slightly
      // overshoots the user's limit. Truncate deterministically (rank
      // for FTS path stays the natural FTS5 BM25 order; hot-field path
      // keeps registration order across collections).
      const truncated = aggregated.slice(0, limit);
      // Fan-out overshoot is itself evidence of more.
      if (aggregated.length > limit) moreAvailable = true;
      // Words no mailbox holds — never for a search narrowed to one mailbox,
      // whose missing word may be in another.
      const hint = query && slug === undefined
        ? collectionSearchSpellingHint(collections, query, { one: 'email', many: 'emails' }, truncated.length > 0)
        : undefined;
      // Until 2026-12-26 a search with words ignored its dates. Now that they hold, dates an AI worked out wrong must not
      // read as "there is no such email". Only on a miss, one row of each mailbox.
      const outside = query && truncated.length === 0 && (since !== undefined || until !== undefined)
        ? collections.flatMap(c => c.search({ platform: c.platform, slug: c.slug, query, limit: 1 })
          .flatMap(m => mailEvidenceFor(ctx.channel, c.slug, m.record_id, m.received_at, ctx.time_zone).received_at_iso ?? []))
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
        : undefined;
      const dateHint = outside === undefined ? undefined
        : `No match within these dates. Emails match outside them, the best one from ${withWeekdays(outside.slice(0, 10))}. The dates may be wrong.`;
      // 2026-12-26 — every word is in some email, and none has them all: until then only the mark `partial_match` said it.
      // ⛔ Read from every row found, not from the page: a full match cut off by the limit makes the sentence false.
      const someWords = query && /\S\s+\S/u.test(query) && slug === undefined && hint === undefined && aggregated.some((m) => m.partial_match === true)
        && aggregated.every((m) => m.partial_match === true || m.thread_context === true)
        ? `No email${since !== undefined || until !== undefined ? ' within these dates' : ''} holds all of these words; each result holds only some. ${HOLDS_SOME_WORDS}`
        : undefined;
      // D-237 P1 — the verdict rides out with the records it qualifies, exactly
      // as D-236 made it ride `collection.list`. An empty `matches` here is an
      // ABSENCE, and an absence is only a fact once you know the source was
      // current when it was read.
      return {
        ok: true,
        result: {
          matches: truncated,
          more_matches: moreAvailable,
          collections: collections.map((c) => c.slug),
          mailbox_addresses: mailboxAddresses(collections),
          source_freshness: mailFreshness(collections),
          ...namingFoundMail(truncated, ctx.channel),
          ...(dateHint || hint || someWords ? { hint: [dateHint, hint, someWords].filter(Boolean).join(' ') } : {}),
          ...(query && (truncated.length === 0 || hint !== undefined) ? searchLanguageHint(query, 'emails', () => mailLanguages(collections)) : {}),
        },
      };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// calendar.search — per-instance CalendarCollectionTable fan-out
// ────────────────────────────────────────────────────────────────

/** D-117 — CalendarCollection's `Collection.list / search / get` are
 *  intentional no-ops (per its docstring); real events live behind
 *  the dedicated `CalendarCollectionTable`. The collection exposes the
 *  table on a `table` property. Codex review P2 fold (2026-05-12). */
const isCalendarCollection = (c: Collection): c is CalendarCollection =>
  'table' in c && (c as Partial<CalendarCollection>).table !== undefined;

/** D-336 (spec §56) — an event named by the `record_id` calendar.search shows first
 *  (`cal:<hash>`), where `calendar.update` takes its `source_id`: that id names one event on
 *  one calendar, so it is taken as that event, on its own calendar. Live, the model passed it as
 *  `source_id` in each of two runs (§54, §56), refused each time as not found, and once told the
 *  user the event was still waiting for approval. Undefined for any other id. */
const calendarEventOfRecordId = (
  deps: Pick<ChatToolHandlerDeps, 'getCollectionRegistry'>,
  id: string,
): { slug: string; source_id: string } | undefined => {
  if (!id.startsWith('cal:')) return undefined;
  for (const c of deps.getCollectionRegistry()?.list().filter(isCalendarCollection) ?? []) {
    const row = c.table.getByRecordId(id);
    if (row !== null) return { slug: c.slug, source_id: row.source_id };
  }
  return undefined;
};

/** D-407 Q8 — an event its own calendar marks private says so beside its fields, as a situation item
 *  does (`private: true`, `model-projection.ts`): a model writing for the owner's notifications calls
 *  it only "a reminder in Yours". */
const privateMark = (marked: true | undefined): { private?: true } => marked === true ? { private: true } : {};
/** 2026-12-24 — the alerts set on an event, said as `calendar.create` takes one; an event with none set on it says nothing of it. */
const alertsSaid = (event: Parameters<typeof calendarEventAlerts>[0]): { alert_minutes_before?: readonly number[] | 'none' } => {
  const alerts = calendarEventAlerts(event);
  return alerts === undefined ? {} : { alert_minutes_before: alerts.length > 0 ? alerts : 'none' };
};

// Bound the work over all calendars together. Each sample reads up to 160 title and 360 description characters.
const CALENDAR_LANGUAGE_SAMPLES = 48;

const createCalendarSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    // D-407 slice 5 — private as its calendar marks it, or as the occasion that holds it is.
    const links = opensRecuedAddresses(ctx.channel) && aiAutomationOf(ctx.execution_source) === undefined;
    const evidence = (slug: string, record: string) => links ? calendarEvidenceFor(slug, record) : {};
    const occasions = deps.getOccasions?.();
    const markOf = (slug: string, source_id: string, marked: true | undefined): { private?: true } =>
      privateMark(marked === true || occasions?.eventPrivate?.(slug, source_id) === true ? true : undefined);
    // D-205 #3 — the `data.calendar` read fence, BEFORE the registry is touched.
    const registry = deps.getCollectionRegistry();
    if (!registry) return executionError('collection registry unavailable');
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const limit = clampLimit(args.limit);
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    // Calendar-specific window: agent passes `start_since` / `start_until`
    // (event-time bounds — what the user typically wants when asking
    // about meetings). We accept `since` / `until` as friendly aliases
    // mirroring `mail.search` for the AI's mental model.
    const startSince =
      typeof args.start_since === 'number'
        ? args.start_since
        : typeof args.since === 'number'
          ? args.since
          : undefined;
    const startUntil =
      typeof args.start_until === 'number'
        ? args.start_until
        : typeof args.until === 'number'
          ? args.until
          : undefined;
    const calendarId =
      typeof args.calendar_id === 'string' ? args.calendar_id : undefined;
    const collections = registry
      .list()
      .filter((c) => c.platform === 'calendar')
      .filter(isCalendarCollection);
    if (collections.length === 0) {
      // D-237 P1 — see `mail.search`: no calendar enrolled is a different fact
      // from an enrolled calendar that is behind.
      return { ok: true, result: { matches: [], collections: [], source_freshness: [] } };
    }
    // 2026-12-24 — "remind me before each class" is often so already.
    const usualMinutes = deps.getCalendarWriteDeps?.()?.usualAlertMinutes?.();
    const usualAlert = usualMinutes == null ? {} : { usual_alert_minutes_before: usualMinutes };
    // D-406 (Q4) — one event exactly, by the `record_id` a result or the owner's pick names: the read a picked event
    // gets before the first round, and the one a referenced event ("Ask about this event", "Add records") always
    // needed (a title search could find a namesake). Absence is said in the body, never by failing (see `near_id`).
    const recordId = typeof args.record_id === 'string' && args.record_id.length > 0 ? args.record_id : undefined;
    if (recordId !== undefined) {
      const slug = typeof args.slug === 'string' && args.slug.length > 0 ? args.slug : undefined;
      const scoped = slug === undefined ? collections : collections.filter((c) => c.slug === slug);
      const found = scoped.flatMap((c) => {
        const row = c.table.getByRecordId(recordId);
        return row === null ? [] : [{ c, row }];
      });
      const common = {
        ...usualAlert,
        collections: collections.map((c) => c.slug),
        calendar_addresses: collections.map((c) => ({ collection_slug: c.slug, ...calendarAddressOf(c) })),
        source_freshness: collectionSourceFreshnessFanOut(collections, (deps.now ?? Date.now)()),
      };
      if (found.length !== 1) {
        return { ok: true, result: { matches: [], more_matches: false, ...common,
          ...(found.length === 0
            ? { record_not_found: recordId, note: `No event with record_id ${JSON.stringify(recordId)} is stored in ${slug === undefined ? 'the connected calendars' : `calendar ${JSON.stringify(slug)}`}. Pass a record_id and collection_slug from an earlier result or the owner's pick; ids cannot be guessed.` }
            : { record_ambiguous: recordId, calendars: found.map(({ c }) => c.slug), note: `record_id ${JSON.stringify(recordId)} is in more than one calendar. Pass slug: the collection_slug of the event meant.` }) } };
      }
      const { c, row } = found[0]!;
      const when = eventWhenOnTurnClock(row.hot, ctx.time_zone);
      const raw = row.body_inline ?? '';
      const body = raw.length > 0
        ? { body: raw.slice(0, CALENDAR_BODY_MAX_CHARS), ...(raw.length > CALENDAR_BODY_MAX_CHARS ? { body_truncated: true } : {}) }
        : row.blob_hash !== null ? { body_truncated: true } : {};
      return { ok: true, result: { matches: [{ collection_slug: c.slug, record_id: row.record_id, source_id: row.source_id, ...evidence(c.slug, row.record_id),
        hot_fields: row.hot, ...markOf(c.slug, row.source_id, row.event.marked_private), ...alertsSaid(row.event), ...(when !== undefined ? { when } : {}), received_at: row.received_at, ...body }],
        more_matches: false, ...common, ...(links ? { citation_hint: EVENT_AS_LINK } : {}) } };
    }
    try {
      const perCollectionLimit = Math.max(
        1,
        Math.ceil(limit / collections.length),
      );
      const aggregated: Array<Record<string, unknown>> = [];
      const scope = {
        ...(startSince !== undefined ? { start_since: startSince } : {}),
        ...(startUntil !== undefined ? { start_until: startUntil } : {}),
        ...(calendarId ? { calendar_id: calendarId } : {}),
      };
      const misses: Array<() => CalendarOutsideDates | undefined> = [];
      let moreAvailable = false;
      for (const c of collections) {
        if (query) {
          const request = { query, limit: perCollectionLimit, ...scope };
          const page = Object.keys(scope).length ? c.table.searchPage(request) : undefined;
          const calMatches = page?.matches ?? c.table.search(request);
          if (page?.more ?? filledQuota(calMatches.length, perCollectionLimit)) moreAvailable = true;
          if (page?.outsideDates) misses.push(page.outsideDates);
          for (const m of calMatches) {
            const when = eventWhenOnTurnClock(m.hot, ctx.time_zone);
            aggregated.push({
              collection_slug: c.slug,
              record_id: m.record_id,
              // D-336 (spec §56) — the id `calendar.update` takes. Its description says to pass
              // what this search returned, and this search never returned it.
              source_id: m.source_id,
              ...evidence(c.slug, m.record_id),
              hot_fields: m.hot,
              ...markOf(c.slug, m.source_id, m.marked_private),
              ...alertsSaid(m),
              ...(when !== undefined ? { when } : {}),
              rank: m.rank,
              // Calendar's own description, hydrated from the row.
              ...(typeof m.body === 'string' ? { body: m.body } : {}),
              ...(m.body_truncated ? { body_truncated: true } : {}),
            });
          }
        } else {
          // listSnapshots vs list: snapshots carry both the canonical
          // `record_id` needed by collection.get and the provider-native
          // `source_id` without a second round-trip. Slightly heavier
          // (deserializes JSON payload) but the per-collection cap bounds
          // the cost.
          const rows = c.table.listSnapshots({ ...scope, limit: perCollectionLimit });
          for (const r of rows) {
            const when = eventWhenOnTurnClock(r.hot, ctx.time_zone);
            aggregated.push({
              collection_slug: c.slug,
              // Exact Data/collection.get address. `source_id` is provider
              // native and cannot round-trip through the generic explorer.
              record_id: r.record_id,
              // D-336 (spec §56) — and the id a write takes, which this said it carried.
              source_id: r.source_id,
              ...evidence(c.slug, r.record_id),
              hot_fields: r.hot,
              ...markOf(c.slug, r.source_id, r.event.marked_private),
              ...alertsSaid(r.event),
              ...(when !== undefined ? { when } : {}),
              received_at: r.received_at,
            });
          }
        }
      }
      const truncated = aggregated.slice(0, limit);
      // Fan-out overshoot is itself evidence of more.
      if (aggregated.length > limit) moreAvailable = true;
      const hint = query
        ? collectionSearchSpellingHint(
          collections, query, { one: 'calendar event', many: 'calendar events' }, truncated.length > 0,
        )
        : undefined;
      let dateHint: string | undefined;
      if (!truncated.length && misses.length) {
        let count = 0;
        let nearest: CalendarOutsideDates | undefined;
        for (const outside of misses) {
          const found = outside();
          if (!found) continue;
          count += found.count;
          if (!nearest || found.distance < nearest.distance) nearest = found;
        }
        if (nearest) {
          const when = eventWhenOnTurnClock(nearest, ctx.time_zone ?? 'UTC');
          dateHint = `No match within these dates. ${count} ${count === 1 ? 'event matches' : 'events match'} outside them.`
            + (when ? ` The nearest is ${when}.` : '') + ' The dates may be wrong.';
        }
      }
      const eventLanguages = () => {
        const scoped = (args.slug ? collections.filter(c => c.slug === args.slug) : collections).slice(0, CALENDAR_LANGUAGE_SAMPLES);
        if (!scoped.length) return [];
        const limit = Math.floor(CALENDAR_LANGUAGE_SAMPLES / scoped.length);
        return frequentLanguages(scoped.flatMap(c => c.table.languageSamples({
          calendar_id: calendarId, start_since: startSince, start_until: startUntil, limit,
        })));
      };
      // D-405 slice 6 — only the calendar every server makes for itself was read: none of the owner's is
      // connected, so an empty answer says nothing about their day. Said in the result the model reads,
      // whatever the answer then carries: a fact about this search, never a link.
      const serverCalendarOnly = collections.every(isServersOwnCalendar);
      // D-237 P1 — calendar reads its own `CalendarCollectionTable` rather than
      // the `collection.list` path, exactly as `calendar-dispatcher.ts` does, so
      // the verdict is DERIVED here from the same `health()` rather than
      // approximated or omitted.
      return {
        ok: true,
        result: {
          matches: truncated,
          ...(links && truncated.length > 0 ? { citation_hint: EVENT_AS_LINK } : {}),
          more_matches: moreAvailable,
          ...usualAlert,
          collections: collections.map((c) => c.slug),
          // Which account each calendar is, by the `collection_slug` its matches
          // carry: the owner says "my Google calendar" or an address, never the
          // slug it was connected under.
          calendar_addresses: collections.map((c) => ({ collection_slug: c.slug, ...calendarAddressOf(c) })),
          source_freshness: collectionSourceFreshnessFanOut(
            collections,
            (deps.now ?? Date.now)(),
          ),
          ...(dateHint || hint ? { hint: [dateHint, hint].filter(Boolean).join(' ') } : {}),
          ...(query && (truncated.length === 0 || hint !== undefined)
            ? searchLanguageHint(query, 'calendar events', eventLanguages) : {}),
          ...(serverCalendarOnly ? { note: SERVER_CALENDAR_ONLY_NOTE } : {}),
        },
      };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// memory.search
// ────────────────────────────────────────────────────────────────

/** D-137 Trio #D follow-on — MCP-wire-safe projection of an audit
 *  entry. Mirrors `data.timeline()`'s memory-source projection
 *  (`mcp/timeline.ts:246-263`) so the two MCP read paths surface the
 *  same shape for the same row.
 *
 *  Drops these fields when crossing the MCP wire:
 *    - `config_snapshot` — user-set recipe variables. Pre-vault BYOK
 *      onboarding can route API keys / tokens through `config.*`
 *      before they migrate to `vault.*`; even when no credential
 *      slips through, business-private thresholds + filter strings
 *      (e.g. `customer_email_filter: "vip@*.com"`) are not the
 *      external agent's business.
 *    - `errors[].{message,details,timestamp}` — `RecipeError.details`
 *      is free-form `Record<string, unknown>` and routinely carries
 *      filesystem paths, internal step refs, vendor response
 *      fragments; the closed `code + severity + retryable + source`
 *      enum is the load-bearing portion for agent-side diagnosis.
 *
 *  Kept verbatim: stable identifying + outcome fields
 *  (`run_id` / `recipe_id` / `recipe_hash` / `started_at` /
 *  `finished_at` / `duration_ms` / `commit_status`), provenance metadata
 *  (`trigger_url` / `trigger_source` / `instance_id` / `process_id` /
 *  `run_mode` / `event_at`), short post-run summary (`output_string`,
 *  size-capped at `AUDIT_OUTPUT_STRING_MAX`), backfill rollup
 *  (`backfill`), recipe-shape pointer (`recipe_insight_id` —
 *  surrogate FK into `recipe_insights`, no payload). */
type MCPSafeRecipeError = Pick<
  RecipeError,
  'error_id' | 'code' | 'severity' | 'retryable' | 'source'
>;

/** Allow-list of `AuditEntry` keys safe to surface across the MCP
 *  trust boundary. Mirrors `data.timeline()`'s memory-source projection
 *  pattern (`mcp/timeline.ts:246-263`) — explicit enumeration, no
 *  rest-spread — so any new `AuditEntry` field stays out of the MCP
 *  surface until it's added here by name.
 *
 *  Intentionally excluded:
 *    - `config_snapshot` — user-set recipe variables (BYOK keys, etc.).
 *    - `reserve` / `budget_ms` — internal retention + tuning telemetry.
 *    - D-153 commit-substrate internals: `commit_kind`,
 *      `channel_session_id`, `cognition_session_id`, `correlation_id`,
 *      `idempotency_key`, `predecessor_commit_id`, `contract_snapshot`.
 *      Session ids are replay vectors + cross-session correlation
 *      surface; contract_snapshot exposes resolved tool allow-lists,
 *      rate limits, and scope_restrictions that the agent has no
 *      business reading back through `memory.search`. */
type MCPPassThroughKey =
  | 'run_id'
  | 'recipe_id'
  | 'recipe_hash'
  | 'started_at'
  | 'finished_at'
  | 'duration_ms'
  | 'commit_status'
  | 'trigger_url'
  | 'trigger_source'
  | 'instance_id'
  | 'process_id'
  | 'output_string'
  | 'recipe_insight_id'
  | 'event_at'
  | 'run_mode'
  | 'backfill';

type MCPSafeAuditEntry = Pick<AuditEntry, MCPPassThroughKey> & {
  errors: ReadonlyArray<MCPSafeRecipeError>;
};

const projectRecipeErrorForMcp = (e: RecipeError): MCPSafeRecipeError => ({
  error_id: e.error_id,
  code: e.code,
  severity: e.severity,
  retryable: e.retryable,
  source: e.source,
});

export const projectAuditEntryForMcp = (
  entry: AuditEntry,
): MCPSafeAuditEntry => ({
  run_id: entry.run_id,
  recipe_id: entry.recipe_id,
  recipe_hash: entry.recipe_hash,
  started_at: entry.started_at,
  finished_at: entry.finished_at,
  duration_ms: entry.duration_ms,
  commit_status: entry.commit_status,
  trigger_url: entry.trigger_url,
  trigger_source: entry.trigger_source,
  instance_id: entry.instance_id,
  ...(entry.process_id !== undefined ? { process_id: entry.process_id } : {}),
  ...(entry.output_string !== undefined
    ? { output_string: entry.output_string }
    : {}),
  ...(entry.recipe_insight_id !== undefined
    ? { recipe_insight_id: entry.recipe_insight_id }
    : {}),
  ...(entry.event_at !== undefined ? { event_at: entry.event_at } : {}),
  ...(entry.run_mode !== undefined ? { run_mode: entry.run_mode } : {}),
  ...(entry.backfill !== undefined ? { backfill: entry.backfill } : {}),
  errors: (entry.errors ?? []).map(projectRecipeErrorForMcp),
});

/** D-198 §3 — the `core.memory.read` grant op governing the shared-read half of
 *  memory.search (the `user_memory` pool union). */
export const MEMORY_READ_OP_ID = 'core.memory.read';

/** D-198 §3 — admit the `user_memory` union portion of a memory.search. The
 *  audit portion stays owner-trusted (unchanged); the pool's durable memories
 *  are shared by the `core.memory.read` grant — permissive for the owner,
 *  fail-closed for a door until the seller grants the tier. Absent gate / absent
 *  source ⇒ excluded (fail closed; the audit rows still flow, so no regression).
 *  Per-topic `scope_restrictions` (build-plan §D) ride the grant itself; v1
 *  gates the whole pool read per §3's separate-server-per-product curation. */
export type AiToolGrantGate = Pick<OpAdmissionGate, 'isOpGranted' | 'isOwnerGoverned'>;
/** A scheduled prompt retains system provenance while using current owner
 * grants. Ordinary recipe and housekeeping system sources stay excluded.
 * D-410 slice 3 — so does an AI automation's turn, the owner's dish: its dispatch runs only the tools on
 * `AI_AUTOMATION_TURN_TOOLS` and the case's own attached email (`aiAutomationTurnAdmitsCall`), refused before any
 * handler, so a tool that reads the owner's data never reaches this check for it.
 * ⛔ The turn is the owner's by provenance: the host builds it from the dish, with no contract
 * (`aiAutomationTurnSource`). Never ask the gate: `isOwnerGoverned` is false for every reactive system source, contract
 * or none (the owner's is derived for chat and scheduled prompts only, and a spelled owner sentinel is fenced). Asked,
 * as it was until 2026-12-02 (slice 4a), it refused the turn's only write, `work.create`, at its own check, before
 * the owner was asked; its unit test had stubbed the gate to say yes. A turn under any contract is not the owner's. */
export const isAiToolPrincipal = (gate: AiToolGrantGate, source: ExecutionSource): boolean =>
  source.actor === 'user_self' || source.actor === 'contracted_user'
  || source.channel === 'schedule' && source.prompt_schedule !== undefined && gate.isOwnerGoverned(source)
  || aiAutomationOf(source) !== undefined && executionSourceContractId(source) === undefined
  // D-419 slice 3 — and a goal's own turn, held to its goal's list before any handler runs (`goal-tools.ts`).
  || goalWakeOf(source) !== undefined;

/** D-346 follow-up (2026-11-08) — an AI tool's write refused because a switch it needs
 *  (`entryKey`) is off for its caller. The owner's own call reads which switch and where to
 *  turn it on; any other contract's call reads only that the tool is not available (the
 *  owner's ruling). Before, both read "<tool> is not granted to this contract (write
 *  rejected)", which named no switch to the owner and the reason to every app. */
export const neededSwitchOff = (
  tool: string,
  entryKey: string,
  source: ExecutionSource | undefined,
): ChatDispatchResult => ({
  ok: false,
  reason: 'classification_blocked',
  detail: neededSwitchRefusalSentence(`'${tool}'`, entryKey, isOwnersOwnCall(source)),
  // The owner's own chat offers to turn it on under the answer ("Turn it on").
  ...ownerSwitchFix(entryKey, source),
});


const admitMemoryRead = (
  gate: AiToolGrantGate | undefined,
  source: ExecutionSource | undefined,
): boolean =>
  gate !== undefined
  && source !== undefined
  && isAiToolPrincipal(gate, source)
  && gate.isOpGranted(source, MEMORY_READ_OP_ID);

/** Bodies inlined per `memory.search` call. The budget is SERVER-side and is
 *  deliberately NOT an arg: a model handed a `max_bytes` knob can set it high
 *  enough to bomb its own context. ~16 KB ≈ 4k tokens — comfortably several
 *  ordinary memories, never a 64 KB monster. */
const MEMORY_SEARCH_BUDGET_BYTES = 16 * 1024;

/** Cap on the `memory_id` fetch-one body. A pool body can exceed 64 KB (the CAS
 *  half), so the "call again with the id for the full text" escape hatch needs
 *  its OWN ceiling or it becomes the context bomb the budget exists to prevent. */
const MEMORY_FETCH_ONE_CAP_BYTES = 64 * 1024;

/** Server-fixed page size. Replaces the old `limit` arg for the same reason the
 *  budget is server-side — `limit: 100` × bodies is a footgun. The model pages
 *  with the opaque `cursor` instead: an affordance it can only FOLLOW. */
const MEMORY_SEARCH_PAGE_SIZE = 20;

/** Over-fetch factor for the ranked path — redaction + time filters run AFTER
 *  the match, so ask FTS5 for more than one page to avoid a short page. */
const MEMORY_SEARCH_OVERFETCH = 4;

interface MemorySearchCursor { o: number }

const encodeMemoryCursor = (offset: number): string =>
  Buffer.from(JSON.stringify({ o: offset } satisfies MemorySearchCursor), 'utf8').toString('base64');

/** Fail-OPEN to offset 0 on a malformed cursor — a thrown `invalid_args` here
 *  would re-open the agent retry loop (see the 2026-06-09 `enrichment.search`
 *  entry in internal design notes). */
const decodeMemoryCursor = (raw: unknown): number => {
  if (typeof raw !== 'string' || raw.length === 0) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as MemorySearchCursor;
    return Number.isInteger(parsed.o) && parsed.o >= 0 ? parsed.o : 0;
  } catch {
    return 0;
  }
};

/** A memory projected for recall. `body` is present when it fit the call's byte
 *  budget; otherwise `body_preview` + `truncated: true` + `size_bytes` tell the
 *  agent there is more and `memory_id` is how to get it. */
interface MemorySearchEntry {
  memory_id: string;
  origin_actor: UserMemoryRow['origin_actor'];
  kind: string;
  summary?: string;
  body?: string;
  body_preview?: string;
  size_bytes: number;
  truncated: boolean;
  ts: number;
  event_at?: number;
  /** D-198 §10 — present on an entry YOU saved: the ones you may replace
   *  (`memory.write` `replaces`) or forget (`memory.forget`). */
  by_you?: true;
  /** D-198 §10 — on a by-id fetch of an entry a newer version replaced: that
   *  version's id. Recall pages never carry replaced entries. */
  replaced_by?: string;
}

const projectMemoryEntry = (
  r: UserMemoryRow,
  body: string | undefined,
  truncated: boolean,
  author?: string,
): MemorySearchEntry => ({
  memory_id: r.memory_id,
  origin_actor: r.origin_actor,
  kind: r.kind,
  ...(r.summary !== undefined ? { summary: r.summary } : {}),
  ...(body !== undefined ? { body } : {}),
  ...(body === undefined && r.body_preview !== undefined ? { body_preview: r.body_preview } : {}),
  size_bytes: r.size_bytes,
  truncated,
  ts: r.ts,
  ...(r.event_at !== undefined ? { event_at: r.event_at } : {}),
  ...(author !== undefined && memoryRowAuthor(r) === author ? { by_you: true as const } : {}),
});

/** Effective (bistemporal) time — real-world `event_at` when the row carries one,
 *  else ingestion `ts`. The axis `since`/`until` filter on (D-120 P7.5). */
const effectiveTime = (r: UserMemoryRow): number => r.event_at ?? r.ts;

/** How far the FIRST result outscores the SECOND, in `[0, 1]`.
 *
 *  The question a recall caller actually has is not "how many results are
 *  there" but "is the top one THE one" — and that is a property of the score
 *  DISTRIBUTION, not a constant. Near 1: the leader dominates, act on it. Near
 *  0: the top two are interchangeable and picking one silently is a guess
 *  wearing an answer's clothes. Mirrors `ChatConfidenceMeasures.top_margin`,
 *  which `contact` / `deal` / `account.search` already carry.
 *
 *  ⚠ RELATIVE, not absolute, because bm25 is unbounded and corpus-dependent —
 *  a raw gap of "0.4" means nothing on its own, while "the leader scored 40%
 *  above the runner-up" is the same statement at any corpus size.
 *
 *  ⚠ `rank` IS A COST: FTS5 returns bm25 as a negative number, most-negative
 *  first. Flipped to a score here; a non-positive leader (or an unranked
 *  substring-harness hit) yields `null` rather than a fabricated number. */
const topMargin = (ranks: ReadonlyArray<number | null>): number | null => {
  if (ranks.length < 2) return null;
  const [first, second] = ranks;
  if (first === null || first === undefined || second === null || second === undefined) {
    return null;
  }
  const lead = -first;
  const runnerUp = -second;
  if (!(lead > 0)) return null;
  const margin = (lead - runnerUp) / lead;
  if (!Number.isFinite(margin)) return null;
  return Math.round(Math.min(1, Math.max(0, margin)) * 1000) / 1000;
};

/** D-198 §13 — at most this many revoked notes a query is told about. */
const MEMORY_SEARCH_REJECTED_MAX = 3;

/** Every non-result exit is a GUIDED EMPTY, never an error. An `ok:false` from a
 *  recall tool makes the agent retry-to-timeout (the loop the 2026-06-09
 *  `enrichment.search` fix closed, which cited memory.search's own never-error
 *  fallback as the precedent). Keep it that way. */
const emptyMemoryResult = (
  hint: string,
  coverage?: 'unavailable',
) => ({
  ok: true as const,
  result: {
    memories: [] as MemorySearchEntry[],
    budget: { limit_bytes: MEMORY_SEARCH_BUDGET_BYTES, used_bytes: 0, truncated_count: 0 },
    ...(coverage !== undefined ? { coverage } : {}),
    hint,
  },
});

/** `memory.search` — RECALL over the D-198 knowledge pool.
 *
 *  ⚠ The AUDIT half is GONE (was: `auditLog.listRecent(limit)` ∪ the pool).
 *  Two independent reasons, both load-bearing:
 *    1. SECURITY — it read the audit log with NO grant check at all, while the
 *       MCP door path gates the very same data behind `core.audit.read`
 *       (`mcp-server.ts`, "Run history reveals the owner's automation activity").
 *       Same data, two doors, one gated: a bypassed gate, not a missing one.
 *    2. QUALITY — audit is the highest-VOLUME / lowest-VALUE feed (every cron run
 *       writes a row) and it arrived by RECENCY, never having matched anything.
 *       In a fixed body budget it crowds out the curated knowledge that IS the
 *       answer. Run history is Runs / `#logs` (D-198 §4 keeps them distinct);
 *       recall is knowledge. If audit ever needs a chat surface it is its own
 *       owner-only, query-matched `runs.search` — gated by the op that exists.
 *
 *  Result = one ranked list, bodies filled GREEDILY in rank order until the
 *  16 KB budget is spent (skip-what-doesn't-fit, so a fat rank-1 cannot starve
 *  every smaller hit below it), degrading to `body_preview` + `size_bytes` +
 *  `truncated`. `memory_id` re-fetches ONE entry in full.
 *
 *  ANTI-LOOP INVARIANT: every non-result exit is a guided EMPTY (`ok:true`,
 *  `memories: []`, `hint`), never `ok:false`. A missing arg, a junk query, an
 *  ungranted read, an unknown id — none may error. See the 2026-06-09
 *  `enrichment.search` entry in internal design notes, which
 *  cites THIS tool's never-error fallback as the precedent it copied. */
/** D-172 P2 — `file.search`: file IDENTITY, session-scoped by default.
 *
 *  ⛔⛔ THE DEFAULT IS THE CONTAINMENT. Scope is an argument, so it is the
 *  MODEL that chooses it — and the model is often reading text a stranger
 *  wrote (an inbound email it was asked to summarize). If omitting the
 *  argument meant "everything", a prompt-injected instruction would reach the
 *  owner's whole file store just by saying nothing, and the model could name
 *  a file the owner never put in front of it. So `session` is what you get for
 *  free and `'all'` has to be asked for out loud, where it shows up in the
 *  tool trace.
 *
 *  🔑 The reason to prefer narrow is not primarily security, it is PRECISION,
 *  and the asymmetry is what settles it: failing to find a file costs one turn
 *  ("no, the other one"); attaching the WRONG file to an outbound email cannot
 *  be taken back. Bias toward returning too few.
 *
 *  ⚠ IDENTITY ONLY — no bytes, ever. Content egress stays on the Gateway-gated
 *  `data-file-read`, which is a separate admission and writes its own
 *  `file_content_read` audit row. Naming a file is free; reading one is an
 *  observable act. That split is what lets "attach this" cost nothing while
 *  "what does this say" stays gated. */
const FILE_SEARCH_DEFAULT_LIMIT = 20;
const FILE_SEARCH_MAX_LIMIT = 100;

interface ChatFileRow {
  file_id: string;
  filename: string;
  /** The file's path within its tree — a LOCAL relative path, or the vendor
   *  tree path mirrored into `FileMetaProjection.path` for a D-192 remote
   *  source. Projected because it is now matchable: a hit the model cannot see
   *  the reason for is one it will describe wrongly. Omitted when absent. */
  path?: string;
  media_class: string;
  size_bytes: number;
  origin: string;
  scan_status: string;
  received_at: number;
  /** Present only for a D-192 mirrored file (`remote`) or a file in a folder
   *  Recued watches on the owner's machine (`local`): the model should be able
   *  to tell a file the owner HOLDS from one a vendor holds on their behalf, and
   *  both from one sitting in her own folder. */
  posture?: 'remote' | 'local';
  provider?: string;
  /** `local` only: the watched folder (its name) the file is in. */
  folder?: string;
}

const projectChatFileRow = (record: {
  record_id: string;
  received_at?: number;
  size_bytes?: number;
  hot_fields: Record<string, unknown>;
}): ChatFileRow => {
  const hot = record.hot_fields;
  const str = (v: unknown, fallback: string): string =>
    typeof v === 'string' && v.length > 0 ? v : fallback;
  return {
    file_id: record.record_id,
    filename: str(hot.filename, record.record_id),
    ...(typeof hot.path === 'string' && hot.path.length > 0 ? { path: hot.path } : {}),
    media_class: str(hot.media_class, 'other'),
    size_bytes: typeof hot.size === 'number'
      ? hot.size
      : typeof record.size_bytes === 'number' ? record.size_bytes : 0,
    origin: str(hot.origin, 'unknown'),
    // ⚠ NOT defaulted to 'clean'. An absent scan status is UNKNOWN, and a
    // reader deciding whether to send a file outward must not be told
    // "checked" about a file nobody checked.
    scan_status: str(hot.scan_status, 'unscanned'),
    received_at: typeof record.received_at === 'number' ? record.received_at : 0,
  };
};

/** A unified view as the chat row. ⚠ `origin` / `scan_status` / `media_class`
 *  have NO remote analogue, so a mirrored file reports `unknown` / `unscanned` /
 *  `other` rather than borrowing a CAS row's defaults — a reader deciding
 *  whether to send a file outward must not be told "checked" about a file
 *  nobody checked. `provider` is carried so the model can say WHERE the file
 *  lives, which is the difference between "you have it" and "Dropbox has it". */
const projectFileView = (v: DataFileView): ChatFileRow => ({
  file_id: v.record_id,
  filename: v.filename,
  ...(v.path !== undefined && v.path.length > 0 ? { path: v.path } : {}),
  media_class: v.media_class
    ?? (v.posture === 'local' && v.mime_type !== undefined ? mediaClassForMimeType(v.mime_type) : 'other'),
  size_bytes: v.size ?? 0,
  // A watched folder's file is the owner's own, from her own disk.
  origin: v.origin ?? (v.posture === 'local' ? 'watched_folder' : 'unknown'),
  scan_status: v.scan_status ?? 'unscanned',
  received_at: v.event_at ?? 0,
  ...(v.posture === 'remote' || v.posture === 'local' ? { posture: v.posture } : {}),
  ...(v.provider !== undefined ? { provider: v.provider } : {}),
  ...(v.folder !== undefined ? { folder: v.folder } : {}),
});

/** How many files each candidate lookup of the file spelling check reads. */
const FILE_SPELLING_CANDIDATES = 300;

/** The words of a file's name and folder path as written. `CastellanosLease`
 *  splits too: file names are often written that way. */
const fileNameWords = (filename: string, path: string): string[] =>
  `${filename}\n${path}`.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((word) => word.length > 0);

/** A query term no file name or folder holds, the closest word one does, and
 *  how many files hold that word (a floor when `capped`). */
type FileRespelling = { typed: string; word: string; files: number; capped: boolean };

/** "Did you mean" for a file search, from the words of the file names and
 *  folders the same search reaches.
 *
 *  ⛔ NOT THE CONTENT INDEX. `file.search` matches a term as a substring of a
 *  file's NAME and PATH (`scoreFileNeedle`), never its text. So "absent" is
 *  asked of the search itself (the term alone finds nothing), and a suggestion
 *  is a word in a name or folder it can return. The content index would call
 *  `Castellanos_lease.pdf` absent whenever its text was not indexed, and would
 *  offer words from inside files that the search cannot find by them.
 *
 *  ⚠ CANDIDATES COME FROM TWO SEARCHES, on the term's first three letters and on
 *  its last three: the names and folders holding either, up to
 *  `FILE_SPELLING_CANDIDATES` files each. A typo at both ends finds none — the
 *  stated cost of not reading every file name the owner has, which for a
 *  mirrored drive can be tens of thousands. A watched folder's index matches
 *  word STARTS, so there only the first-letters search reaches. */
const fileSearchRespellings = (
  rawQuery: string,
  search: {
    present: (term: string) => boolean;
    candidates: (term: string) => ReadonlyArray<{ filename: string; path?: string }>;
    count: (word: string) => { files: number; capped: boolean };
  },
): FileRespelling[] => {
  const out: FileRespelling[] = [];
  const seen = new Set<string>();
  for (const part of rawQuery.split(/\s+/u)) {
    const typed = part.replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
    const term = typed.toLowerCase();
    if (term.length === 0 || seen.has(term)) continue;
    seen.add(term);
    const length = [...term].length;
    const max = spellingMaxDistance(length);
    // Words only: a number, a stopword, or a token with punctuation inside it is
    // not a misspelling of anything.
    if (max === 0 || !/^[\p{L}\p{M}]+$/u.test(term) || FTS_STOPWORDS.has(term)) continue;
    if (search.present(term)) continue;
    const byWord = new Map<string, { word: string; distance: number; files: Set<string> }>();
    for (const file of search.candidates(term)) {
      const fileKey = `${file.filename}\n${file.path ?? ''}`;
      for (const word of new Set(fileNameWords(file.filename, file.path ?? ''))) {
        const key = word.toLowerCase();
        if (!/^[\p{L}\p{M}]+$/u.test(key) || Math.abs([...key].length - length) > max) continue;
        const distance = boundedEditDistance(term, key, max);
        // The term itself is no correction — and on file means `present` erred.
        if (distance === 0 || distance > max) continue;
        const entry = byWord.get(key) ?? { word, distance, files: new Set<string>() };
        // A capitalised spelling wins, as it does for the indexed stores.
        if (!/\p{Lu}/u.test(entry.word) && /\p{Lu}/u.test(word)) entry.word = word;
        entry.files.add(fileKey);
        byWord.set(key, entry);
      }
    }
    const [best] = [...byWord.values()].sort((a, b) => (a.distance - b.distance)
      || (b.files.size - a.files.size) || a.word.localeCompare(b.word));
    if (best !== undefined) out.push({ typed, word: best.word, ...search.count(best.word) });
  }
  return out;
};

/** ⚠ Model-facing — the wording of the indexed stores' hint, naming files. */
const fileSpellingHint = (respelled: ReadonlyArray<FileRespelling>): string => {
  const facts = respelled.map((r) => `No file name or folder holds "${r.typed}", but "${r.word}" `
    + `is in ${r.capped ? 'at least ' : ''}${r.files} file${r.files === 1 ? '' : 's'}.`);
  const [only] = respelled;
  const retry = respelled.length === 1 && only !== undefined
    ? `If that is who or what the owner meant, search again for "${only.word}", and begin your `
      + `answer by telling the owner you read "${only.typed}" as "${only.word}": it may be a `
      + 'different name.'
    : 'If those are who or what the owner meant, search again with them, and begin your answer by '
      + 'telling the owner how you read their words: they may be different names.';
  return `${facts.join(' ')} ${retry}`;
};

const createFileSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');

    const registry = deps.getCollectionRegistry();
    // D-237 P1 — `health` is widened into the structural cast so this handler
    // can reach the same verdict the collection reads carry. ⚠ Typed
    // non-optional deliberately: if the object somehow has no `health`, the
    // call throws INSIDE `collectionSourceFreshnessOf`'s try and yields the
    // never-synced/stale verdict — which is the direction this fact must always
    // fail, and is why no extra guard is written here.
    const collection = registry?.get('file', DATA_FILE_RECEIVED_SLUG) as
      | {
          get(id: string): unknown;
          list?: (limit?: number) => unknown[];
          health: () => CollectionHealth;
        }
      | undefined;
    if (!collection) {
      return {
        ok: true,
        result: {
          files: [],
          source_freshness: [],
          hint: 'the file store is not available on this server',
        },
      };
    }
    /** The verdict for each store this read reached. `withFolders` when the
     *  answer may hold a watched folder's files: those rows are as current as
     *  that folder's index, so each folder answers for its own (`folder` on a
     *  row joins `collection_slug`). */
    const fileSourceFreshness = (withFolders = false): CollectionSourceFreshnessEntry[] =>
      collectionSourceFreshnessFanOut(
        [
          { slug: DATA_FILE_RECEIVED_SLUG, health: collection.health },
          ...(withFolders
            ? (registry?.list() ?? []).filter(isWatchedFolderCollection)
              .map((c) => ({ slug: c.slug, health: () => c.health() }))
            : []),
        ],
        (deps.now ?? Date.now)(),
      );

    // D-417 (F3) — one file exactly, by the `file_id` a result or an attachment names: the lookup a file sent with a
    // message gets before the first round. It widens nothing: whoever passes an id already holds it. An email's
    // attachment names its email too, for `mail.read`, to a caller who may read mail. Absence is said in the body.
    const fileId = typeof args.file_id === 'string' && args.file_id.length > 0 ? args.file_id : undefined;
    if (fileId !== undefined) {
      const held = collection.get(fileId) as (Parameters<typeof projectChatFileRow>[0] & { source_id?: unknown }) | null;
      const view = held === null ? deps.getFileViewResolver?.()?.getFileView(fileId) ?? null : null;
      const mime = held === null ? view?.mime_type : held.hot_fields.mime_type;
      const email = registry !== undefined && held?.hot_fields.origin === 'mail_attachment' && typeof held.source_id === 'string'
        && isCollectionReadGrantedForDispatch(deps, ctx, 'mail') ? mailAttachmentEmailIn(registry)(held.source_id) : undefined;
      const row = held !== null ? projectChatFileRow(held) : view !== null ? projectFileView(view) : null;
      const common = { more_matches: false, source_freshness: fileSourceFreshness(view?.posture === 'local') };
      return { ok: true, result: row === null
        ? { files: [], ...common, file_not_found: fileId,
          hint: `No file with file_id ${JSON.stringify(fileId)} is stored: it may have been deleted. Pass a file_id from a result or an attachment.` }
        : { files: [{ ...row, ...(typeof mime === 'string' && mime.length > 0 ? { mime_type: mime } : {}),
          ...(email !== undefined && email.slug !== null ? { email } : {}) }],
          ...common } };
    }

    const rawScope = typeof args.scope === 'string' ? args.scope : 'session';
    // An unrecognized scope falls back to the NARROW one. A typo must never be
    // the thing that widens a search whose whole point is being narrow.
    const scope: 'session' | 'all' = rawScope === 'all' ? 'all' : 'session';
    const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    // As typed, for a spelling hint to echo: the lower-cased form above is a
    // string the model did not write.
    const typedQuery = typeof args.query === 'string' ? args.query.trim() : '';
    const limit = Math.min(
      typeof args.limit === 'number' && Number.isFinite(args.limit) && args.limit > 0
        ? Math.floor(args.limit)
        : FILE_SEARCH_DEFAULT_LIMIT,
      FILE_SEARCH_MAX_LIMIT,
    );

    let rows: ChatFileRow[] = [];
    // Set when the unified resolver answered: it has already matched AND ranked,
    // so the local filter/sort below must not run over its output.
    let resolved = false;
    /** How many files matched SOME of a multi-term query that matched none in
     *  full — the cause behind an empty page. 0 when not applicable. */
    let partialTermMatches = 0;
    // The owner-wide resolver, when this search went through it.
    let resolver: FileViewResolver | undefined;
    if (scope === 'session') {
      const store = deps.getChatStore?.();
      if (!store || ctx.session_id === undefined) {
        return {
          ok: true,
          result: {
            files: [],
            scope,
            source_freshness: fileSourceFreshness(),
            hint: 'no conversation files are readable here — this turn has no session context',
          },
        };
      }
      const messages = await store.listMessages(ctx.session_id);
      const seen = new Set<string>();
      for (const message of messages) {
        for (const att of message.attachments ?? []) {
          if (seen.has(att.file_id)) continue;
          seen.add(att.file_id);
          const record = collection.get(att.file_id) as Parameters<typeof projectChatFileRow>[0] | null;
          // A referenced file whose record is gone is SKIPPED, not surfaced as
          // a bare id — an entry the model cannot describe is one it will
          // describe wrongly.
          if (record) rows.push(projectChatFileRow(record));
        }
      }
    } else {
      // ── OWNER-WIDE SCOPE ────────────────────────────────────────────────
      // ⛔ ROUTED THROUGH THE UNIFIED RESOLVER WHEN THERE IS A NEEDLE. Reading
      // the collection directly is what made every DECLARED REMOTE SOURCE
      // invisible to chat: `searchFileViews` merges the CAS space with
      // `file_meta_ref` across every enrolled Source and applies the same
      // tiered `scoreFileNeedle`, so local and remote answer one question.
      //
      // ⚠ A BLANK QUERY STAYS LOCAL, and that is a property of the substrate
      // rather than a shortcut: `searchAll` is cross-scope but needle-driven
      // (blank ⇒ `[]`, because the picker fires per keystroke), and the mirror
      // has no cross-scope LIST. So "list everything" enumerates the CAS space
      // only — stated in the tool description rather than left to be discovered.
      resolver = deps.getFileViewResolver?.();
      if (resolver && query.length > 0) {
        const cap = Math.min(FILE_SEARCH_MAX_LIMIT, Math.max(limit, 1));
        rows = resolver.searchFileViews(query, cap).map(projectFileView);
        resolved = true;
        // ⛔ THE CAUSE MUST BE COMPUTED HERE TOO, AND THE FIRST CUT PUT IT ONLY
        // ON THE FALLBACK PATH — where production never goes for this scope.
        // My own test caught it: the matrix wires a resolver, so the disclosure
        // silently never fired on the one path that matters. A branch that
        // exists only where the code does not run is worse than no branch.
        const qTerms = query.split(/\s+/).filter((t) => t.length > 0);
        if (rows.length === 0 && qTerms.length > 1) {
          const seenIds = new Set<string>();
          for (const t of qTerms) {
            for (const v of resolver.searchFileViews(t, cap)) seenIds.add(v.record_id);
          }
          partialTermMatches = seenIds.size;
        }
      } else {
        const listed = collection.list?.(FILE_SEARCH_MAX_LIMIT) ?? [];
        rows = (listed as Parameters<typeof projectChatFileRow>[0][]).map(projectChatFileRow);
      }
    }

    // What a query was matched against when no resolver answered: the
    // conversation's files, or the listed received files.
    const universe = rows;
    const terms = query.split(/\s+/).filter((t) => t.length > 0);
    // ⚠ `resolved` ⇒ the resolver ALREADY applied `scoreFileNeedle` and ranked.
    // Re-filtering here would be the same rule run twice, and re-sorting would
    // discard its merge order across the two postures.
    if (query.length > 0 && !resolved) {
      // ⛔ FILENAME ALONE LOSES THE FOLDER, AND THE FOLDER IS OFTEN THE SUBJECT.
      // A file at `Clients/Sandhurst/2026/terms.pdf` is ABOUT Sandhurst and says
      // so nowhere in its leaf name, so a filename-only match answered nothing
      // for the one term a person would actually search. `path` is already in
      // `hot_fields` for local files, and is mirrored from
      // `FileMetaProjection.path` — the vendor tree path — for a D-192 remote
      // source, so this costs no new storage and no new read.
      // ⛔⛔ AND THE WHOLE QUERY WAS MATCHED AS ONE LITERAL SUBSTRING, so any
      // multi-word query missed almost everything. Measured — the index named
      // `file.search` for `sandhurst`, `renewal` AND `notice` separately, the
      // model then asked for "Sandhurst renewal notice" as a phrase, and got
      // ZERO against a file named `renewal-notice-83-days.pdf` under
      // `Clients/Sandhurst/2026/`. Every term was present; the phrase was not.
      // The index is what made this visible: it asserted the store held the
      // words, and the tool could not retrieve them.
      //
      // Now every TERM must appear somewhere in name+path — the same
      // all-terms-must-match rule the FTS stores get from FTS5's implicit AND.
      // A single-term query behaves exactly as before.
      // ⛔ CALL THE RULE, DO NOT RE-IMPLEMENT IT — `scoreFileNeedle` is the one
      // definition, and this file having its own copy is how the two drifted
      // apart in the first place (filename-only here, path-only there).
      //
      // 🔑 SCORED, NOT FILTERED: a VERBATIM hit outranks an every-term hit, and
      // the sort below puts it first. Flattening the two would hand back
      // `Sandhurst/invoice-10823.pdf` and `renewal-notice.pdf` as equals for the
      // query "renewal notice" and let recency alone decide — which is the same
      // relevance-then-recency ordering the FTS stores get, thrown away.
      const scored = new Map<string, 0 | 1 | 2>();
      const before = rows;
      rows = rows.filter((r) => {
        const score = scoreFileNeedle(r.filename, r.path ?? '', query);
        if (score > 0) scored.set(r.file_id, score);
        return score > 0;
      });
      // ⛔⛔ AN EMPTY ANSWER MUST NAME ITS CAUSE. Measured against a live model,
      // 7 runs out of 7: the index line said `renewal: file.search; sandhurst:
      // file.search` — two entries, two DIFFERENT files — the model asked
      // `file.search("Sandhurst renewal")`, matched nothing (correctly: no one
      // file is both), and reported "no Sandhurst renewal document" WITHOUT
      // ever surfacing the two files that were plainly relevant. Not one run
      // invented the intersection, which was the risk worth checking; every run
      // hid the parts.
      //
      // ⚠ THIS IS A DISCLOSURE, NOT PARTIAL RESULTS. It reports a COUNT of
      // rows matching some-but-not-all terms and returns none of them. Handing
      // the weak rows over is the `RECUED_PARTIAL_SLOTS` widening, which was
      // measured on the FTS stores to have a structural ceiling and ships OFF —
      // a partial row presented as a hit is worse than a stated absence. A
      // stated absence with its CAUSE is better than either.
      if (rows.length === 0 && terms.length > 1) {
        partialTermMatches = before.filter((r) => {
          const hay = `${r.filename}\n${r.path ?? ''}`.toLowerCase();
          return terms.some((t) => hay.includes(t));
        }).length;
      }
      rows.sort((a, b) => (scored.get(b.file_id) ?? 0) - (scored.get(a.file_id) ?? 0)
        || b.received_at - a.received_at);
    }
    // ⚠ ONLY when there is no query. A ranked list must not be re-sorted by
    // recency alone — that is exactly the eviction the recency FLOOR exists to
    // bound on the FTS stores, and doing it here would silently discard the
    // phrase-vs-terms distinction the scorer just drew.
    if (query.length === 0 && !resolved) rows.sort((a, b) => b.received_at - a.received_at);
    const truncated = rows.length > limit;
    rows = rows.slice(0, limit);
    // An empty page whose term no file name or folder holds: the closest word
    // one does, from the same search (`fileSearchRespellings`).
    const owner = resolved ? resolver : undefined;
    const respelled = rows.length === 0 && query.length > 0
      ? fileSearchRespellings(typedQuery, owner !== undefined
        ? {
          present: (term) => owner.searchFileViews(term, 1).length > 0,
          candidates: (term) => [
            ...owner.searchFileViews(term.slice(0, 3), FILE_SPELLING_CANDIDATES),
            ...owner.searchFileViews(term.slice(-3), FILE_SPELLING_CANDIDATES),
          ],
          count: (word) => {
            const files = owner.searchFileViews(word, FILE_SEARCH_MAX_LIMIT).length;
            return { files, capped: files >= FILE_SEARCH_MAX_LIMIT };
          },
        }
        : {
          present: (term) => universe.some((r) => scoreFileNeedle(r.filename, r.path ?? '', term) > 0),
          candidates: () => universe,
          count: (word) => ({
            files: universe.filter((r) => scoreFileNeedle(r.filename, r.path ?? '', word) > 0).length,
            capped: false,
          }),
        })
      : [];
    const partialTermsReason = partialTermMatches > 0
      ? `No file matches ALL of ${JSON.stringify(query)}, but `
        + `${partialTermMatches} file(s) match some of those words. `
        + `Search a single distinctive word to see them — do not report `
        + `that the owner has nothing on this.`
      : undefined;
    const noMatchReason = [
      ...(respelled.length > 0 ? [fileSpellingHint(respelled)] : []),
      ...(partialTermsReason !== undefined ? [partialTermsReason] : []),
    ].join(' ');

    // D-237 P1 — session scope reads the conversation's attachments THROUGH the
    // file collection (`collection.get`), and a referenced file whose record has
    // not landed yet is SKIPPED by design a few lines up. So a lagging file
    // source silently shortens this list, and the verdict qualifies both scopes.
    return {
      ok: true,
      result: {
        files: rows,
        // Same disclosure as mail/calendar: a full page is evidence the caller
        // is seeing a SLICE. Silence here would let the model report a
        // complete-looking answer from a partial one.
        more_matches: filledQuota(rows.length, limit),
        scope,
        source_freshness: fileSourceFreshness(resolved),
        ...(truncated ? { truncated: true } : {}),
        // ⛔ THE CAUSE OF AN EMPTY PAGE, when there is one to give. See the note
        // where this is computed: a multi-term query that matches nothing in
        // full, while files match some of the words, is the shape that made a
        // model report a flat absence 7 runs out of 7 and never mention the
        // relevant files. A COUNT, never the rows.
        ...(partialTermMatches > 0 ? { partial_term_matches: partialTermMatches } : {}),
        // A term no file name or folder holds comes first: it is the more
        // specific cause, and the one a retry with different words cannot fix.
        ...(noMatchReason.length > 0 ? { no_match_reason: noMatchReason } : {}),
        // The scope is stated back on EVERY result, not just when widened. A
        // model that forgot which set it searched will otherwise report an
        // absence it never actually established.
        hint: scope === 'session'
          ? 'These are the files of THIS conversation only. If the user means a file from elsewhere, ask them before widening.'
          : 'This searched EVERY file the owner holds, including uploads from strangers via the owner\'s public form. Check `origin` and `scan_status` before putting any of these into something that leaves the owner\'s machine.',
      },
    };
  };

const createMemorySearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');

    // The pool is now the ONLY half, so this grant gates the WHOLE tool (it used
    // to gate just the pool union while audit flowed free). Owner-permissive; a
    // door needs the seller's explicit `core.memory.read` (owner-default-only).
    if (!admitMemoryRead(deps.getOpAdmissionGate?.(), ctx.execution_source)) {
      return emptyMemoryResult('reading the memory pool is not granted for this caller');
    }

    const store = deps.getUserMemoryStore?.();
    if (!store) {
      return emptyMemoryResult(
        'memory pool unavailable on this server',
        'unavailable',
      );
    }

    try {
      // D-198 §5 — HONOR the redaction overlay: a "forgotten" row is OMITTED
      // from recall entirely (unlike the transparent feed, which shows a
      // content-cleared tombstone). This is the surface that reaches a granted
      // door, so it must never hand back forgotten content.
      const marks = (await deps.getMemoryRedactionStore?.()?.list()) ?? [];
      const redacted = forgottenIn(marks);
      // D-198 §13 — the owner's REVOKES among them: never served as facts, but a query
      // that reaches one is told the owner marked it wrong (`rejected`), so the agent
      // does not assert it again from somewhere else. One read with `redacted`, so a
      // revoke landing between two reads can never put a note in both lists.
      const revokes = revokesIn(marks);
      const rejectionOf = (r: UserMemoryRow) => {
        const claim = r.summary ?? r.body_preview;
        return {
          memory_id: r.memory_id,
          ...(claim !== undefined ? { summary: claim } : {}),
          revoked_at: revokes.get(r.memory_id)!.revoked_at,
          note: 'The owner marked this wrong. Do not state it as true, and ask them before saving it again.',
        };
      };
      // D-198 §10 — the caller's own entries are marked `by_you`, the ones it may
      // replace or forget.
      const author = ctx.execution_source
        ? authoringContractId(ctx.execution_source)
        : undefined;

      // ── memory_id → fetch ONE in full (the escape hatch for a `truncated` hit)
      const memoryId =
        typeof args.memory_id === 'string' && args.memory_id.length > 0
          ? args.memory_id
          : undefined;
      if (memoryId !== undefined) {
        const revokedRow = revokes.has(memoryId) ? await store.getRow(memoryId) : null;
        if (revokedRow !== null) {
          return {
            ok: true,
            result: {
              memories: [],
              rejected: [rejectionOf(revokedRow)],
              budget: { limit_bytes: MEMORY_FETCH_ONE_CAP_BYTES, used_bytes: 0, truncated_count: 0 },
              hint: `the owner marked '${memoryId}' wrong — see rejected`,
            },
          };
        }
        if (redacted.has(memoryId)) return emptyMemoryResult('that memory was forgotten');
        const resolved = await store.get(memoryId);
        if (resolved === null) return emptyMemoryResult(`no memory with id '${memoryId}'`);
        const full = resolved.body;
        const overCap =
          full !== undefined && Buffer.byteLength(full, 'utf8') > MEMORY_FETCH_ONE_CAP_BYTES;
        // ⛔ `slice` COUNTS UTF-16 UNITS, THE CAP COUNTS BYTES. A CJK body came
        //   back at 3x `limit_bytes` — and `used_bytes` below measured the real
        //   size, so the result openly reported itself over its own budget.
        const body = overCap ? truncateUtf8(full!, MEMORY_FETCH_ONE_CAP_BYTES) : full;
        const current = await currentVersionOf(store, redacted, memoryId);
        const entry: MemorySearchEntry = {
          ...projectMemoryEntry(resolved.row, body, overCap, author),
          ...(current !== memoryId ? { replaced_by: current } : {}),
        };
        return {
          ok: true,
          result: {
            memories: [entry],
            budget: {
              limit_bytes: MEMORY_FETCH_ONE_CAP_BYTES,
              used_bytes: body === undefined ? 0 : Buffer.byteLength(body, 'utf8'),
              truncated_count: overCap ? 1 : 0,
            },
          },
        };
      }

      // ── query → FTS5 rank; no query → most recent (the ANTI-LOOP fallback:
      //    a bare `memory.search` must still answer, never error).
      const query =
        typeof args.query === 'string' && args.query.trim().length > 0
          ? args.query.trim()
          : undefined;
      const since = typeof args.since === 'number' ? args.since : undefined;
      const until = typeof args.until === 'number' ? args.until : undefined;
      const offset = decodeMemoryCursor(args.cursor);

      const inRange = (r: UserMemoryRow): boolean =>
        (since === undefined || effectiveTime(r) >= since) && (until === undefined || effectiveTime(r) <= until);

      // D-336 slice C — `about`: what is saved about a person or a thing, found by the
      // notes' claims, in whatever words or language they were saved, either way round.
      // A note saved with no claim is found by `query` only, so when no current note in
      // range names them in its claim and a query came too, the words answer. Decided on
      // the notes the page could hold: a replaced or removed one still names them in the
      // claim index, and once left the words of its correction unread (audit 2026-10-31).
      let aboutRows: UserMemoryRow[] | undefined;
      /** The claimed notes `about` reached, none current in range, when the words answer. */
      let aboutStale: UserMemoryRow[] | undefined;
      if (args.about !== undefined && args.about !== null) {
        const ends = await aboutEndKeys(args.about, claimRecords(deps, ctx));
        if (!ends.ok) return emptyMemoryResult(`nothing was looked up: ${ends.message}`);
        const rows = await rowsAbout(store, ends.value);
        let answers = query === undefined;
        for (const r of rows) {
          if (answers) break;
          answers = !redacted.has(r.memory_id) && inRange(r) && !(await liveReplacementOf(store, redacted, r.memory_id));
        }
        if (answers) aboutRows = rows;
        else aboutStale = rows;
      }
      const aboutNone = `no claim on a current note${since !== undefined || until !== undefined ? ' in that time' : ''} names`;

      let ordered: UserMemoryRow[];
      // Which relaxation rung answered + each hit's bm25 rank. Both absent on
      // the no-query path — "the 20 most recent" is a listing, not a match, so
      // reporting match quality about it would be a fabricated signal. `claim`
      // when `about` answered: the notes' claims name what was asked about.
      let matchKind: MemorySearchResult['match'] | 'claim';
      /** Why rung 4 did not run, when it did not. Shapes the empty's hint so
       *  "no semantic neighbour" and "semantic recall was never possible" stay
       *  distinguishable to the agent. */
      let semanticSkipped:
        | 'no_embedder' | 'not_embedded' | 'cohort_mismatch' | 'embed_failed'
        | undefined;
      const rankById = new Map<string, number | null>();
      if (aboutRows !== undefined) {
        // Unranked, so newest first, the order the feed reads in.
        ordered = [...aboutRows].sort((a, b) => effectiveTime(b) - effectiveTime(a));
        if (aboutRows.length > 0) matchKind = 'claim';
      } else if (query !== undefined) {
        // Fetch PAST the requested offset so `next_cursor` stays truthful when
        // the agent pages deep (a fixed over-fetch would silently cap paging).
        const overFetch = offset + MEMORY_SEARCH_PAGE_SIZE * MEMORY_SEARCH_OVERFETCH;
        const found = await store.search(query, overFetch);
        matchKind = found.match;
        let hits = found.hits;

        // ── RUNG 4 — semantic, and ONLY when the lexical ladder found nothing.
        //
        // Conditional for a reason that is not thrift: `memory.search` is pure
        // SQL today — zero token cost, no provider dependency, instant — and
        // embedding the query puts an LLM call in the chat read path. Gating it
        // on total lexical failure keeps that cost off the ~97% of queries the
        // ladder already answers (measured 29/30 on the pilot corpus) and means
        // NO query that works today changes at all.
        //
        // The case it exists for shares no token with its answer, so no amount
        // of relaxation reaches it: "How do I turn on 2FA?" against an entry
        // saying "two-factor authentication" matches at rung 1, 2 and 3 alike —
        // which is to say, not at all.
        if (hits.length === 0) {
          const embedder = deps.getMemoryEmbedder?.();
          const coverage = store.vectorCoverage();
          if (embedder === undefined || coverage.model === undefined) {
            // ⛔ NOT "nothing matches" — semantic recall never RAN. An
            // unembedded pool and a pool with no neighbour produce identical
            // zero rows, and conflating them is the absence-reads-as-an-answer
            // failure. Which one is true rides out on the hint.
            semanticSkipped = embedder === undefined ? 'no_embedder' : 'not_embedded';
          } else {
            try {
              const probe = await embedder(query);
              // Cohort guard: a query embedded by a different model than the
              // pool is not comparable, and comparing anyway returns confident
              // nonsense. Skip rather than mislead.
              if (probe.model === coverage.model) {
                hits = store.semanticSearch(probe, overFetch);
                if (hits.length > 0) matchKind = 'semantic';
              } else {
                semanticSkipped = 'cohort_mismatch';
              }
            } catch {
              // No embeddings path, quota, timeout. Rung 4 is an ENHANCEMENT
              // over an already-empty answer, so a failure degrades to that
              // empty — never to an error the agent would retry.
              semanticSkipped = 'embed_failed';
            }
          }
        }
        for (const hit of hits) rankById.set(hit.memory_id, hit.rank);
        // Rows only — NEVER `store.get` here. `get` resolves the body (a CAS blob
        // read for every > 64 KB memory) and `list` scans the whole pool loading
        // every inline body; we need bodies for at most ONE page AFTER the budget
        // decides. Point-get the ranked ids, preserving rank order.
        // ⛔ `hits`, NOT `found.hits` — rung 4 REPLACES the (empty) lexical hits,
        // and reading the original array here silently discarded every semantic
        // result while still reporting `match: 'semantic'`. Each half was right;
        // the join was the defect, and only the seam test saw it.
        const rows = await Promise.all(hits.map((h) => store.getRow(h.memory_id)));
        ordered = rows.filter((r): r is UserMemoryRow => r !== null); // rank order preserved
      } else {
        ordered = (await store.list()).sort((a, b) => effectiveTime(b) - effectiveTime(a));
      }

      // D-198 §10 — a REPLACED entry is not current, so no page carries it (the
      // owner's feed still shows it). A replacement that is itself forgotten no
      // longer counts: forgetting the newer version brings the older one back.
      // The listing already holds every row; a ranked page asks per hit.
      const replaced = new Set<string>();
      // The listing holds every row; a ranked page or a claim recall asks per row.
      if (query === undefined && aboutRows === undefined) {
        for (const r of ordered) {
          if (r.replaces !== undefined && !redacted.has(r.memory_id)) replaced.add(r.replaces);
        }
      } else {
        for (const r of ordered) {
          if (await liveReplacementOf(store, redacted, r.memory_id)) replaced.add(r.memory_id);
        }
      }
      const filtered = ordered.filter(
        (r) => !redacted.has(r.memory_id) && !replaced.has(r.memory_id) && inRange(r),
      );

      const page = filtered.slice(offset, offset + MEMORY_SEARCH_PAGE_SIZE);
      // D-198 §13 — only a QUERY's matches (a listing has no rung), and only the first
      // page's: a listing is the pool, and a rejection is an answer to what was asked.
      // Only at the exact or relaxed rung, as for a save (`matchRevokedClaim`): a loose
      // match merely shares a word, and a meaning match has no measured threshold. The
      // search reads each word as it is spelled, so a revoked note is also asked by the
      // claim words, which read every naming word in `SAME_CLAIM_WORDS` as "called": the
      // query's, two at least, all in the note. One per revoke: the versions it covers
      // would each repeat it. D-336 slice C: a claim recall (`about`) reaches a revoked
      // note whose claim names what was asked about, in any words or language.
      const rejected: Array<ReturnType<typeof rejectionOf>> = [];
      if (offset === 0 && (query !== undefined || aboutRows !== undefined)) {
        const reached = aboutRows !== undefined || matchKind === 'exact' || matchKind === 'relaxed'
          ? ordered.filter((r) => revokes.has(r.memory_id))
          : [];
        if (aboutRows === undefined && query !== undefined) {
          // The words answer, and a revoked note about them is still an answer to `about`.
          for (const r of aboutStale ?? []) if (revokes.has(r.memory_id)) reached.push(r);
          for (const memory_id of revokes.keys()) {
            const row = await store.getRow(memory_id);
            if (row !== null && coversClaim(query, noteClaimWords(row))) reached.push(row);
          }
        }
        const heads = new Set<string>();
        for (const r of reached) {
          const revoke = revokes.get(r.memory_id)!;
          if (heads.has(revoke.head) || !inRange(r)) continue;
          heads.add(revoke.head);
          rejected.push(rejectionOf(r));
          if (rejected.length === MEMORY_SEARCH_REJECTED_MAX) break;
        }
      }
      if (page.length === 0 && rejected.length > 0) {
        return {
          ok: true,
          result: {
            memories: [],
            rejected,
            budget: { limit_bytes: MEMORY_SEARCH_BUDGET_BYTES, used_bytes: 0, truncated_count: 0 },
            hint: aboutRows !== undefined || (aboutStale ?? []).some((r) => revokes.has(r.memory_id) && inRange(r))
              ? 'nothing current is saved about them, but the owner marked a memory about them wrong — see rejected'
              : `nothing current matches '${query}', but the owner marked a matching memory wrong — see rejected`,
          },
        };
      }
      if (page.length === 0) {
        if (aboutRows !== undefined) {
          return emptyMemoryResult(
            `${aboutNone} them. A note saved without a claim is found only by its words, so search with \`query\` too before concluding nothing is saved`,
          );
        }
        if (query === undefined) {
          return emptyMemoryResult('no memories saved yet — write one with memory.write');
        }
        // ⛔ SAY WHICH EMPTY THIS IS. "No entry matches" is a fact about the
        // pool; "semantic recall could not run" is a fact about the SERVER, and
        // an agent that reads the second as the first will tell Mary her
        // knowledge is not there when it may simply not be embedded.
        return emptyMemoryResult(
          semanticSkipped === undefined
            ? `nothing in the memory pool matches '${query}' — including by meaning`
            : semanticSkipped === 'not_embedded'
              // ⛔ NO "Mary can enable it in Settings" — there is no such
              // control yet (see `embedBacklog`'s caller gap). Naming an
              // affordance that does not exist sends her looking for it and
              // makes the tool the liar.
              ? `no entry contains those words, and meaning-based recall could not be`
                + ` tried: this pool has not been embedded. An entry phrased`
                + ` differently would not be found, so do not conclude the knowledge`
                + ` is absent.`
              : `no entry contains those words. Meaning-based recall is unavailable on`
                + ` this server, so an entry phrased differently would not be found.`
                + ` Do not conclude the knowledge is absent.`,
        );
      }

      // ── Budgeted greedy body fill. Walk in RANK order and inline each body
      //    while it fits; a body that does NOT fit is SKIPPED (not a stop) so a
      //    single fat entry can't starve every smaller hit ranked below it.
      let used = 0;
      let truncatedCount = 0;
      const memories: MemorySearchEntry[] = [];
      for (const row of page) {
        const fits = row.size_bytes > 0 && used + row.size_bytes <= MEMORY_SEARCH_BUDGET_BYTES;
        if (fits) {
          const resolved = await store.get(row.memory_id);
          const body = resolved?.body;
          if (body !== undefined) {
            used += row.size_bytes;
            memories.push(projectMemoryEntry(row, body, false, author));
            continue;
          }
        }
        // Didn't fit (or has no body / the blob vanished) → preview + the id.
        if (row.size_bytes > 0) truncatedCount += 1;
        memories.push(projectMemoryEntry(row, undefined, row.size_bytes > 0, author));
      }

      const hasMore = filtered.length > offset + page.length;
      // Computed over the PAGE, after redaction + time filters — the set the
      // agent is actually looking at. Computing it in the store would describe
      // a ranking that a redacted top hit may have already invalidated.
      const margin = topMargin(page.map((r) => rankById.get(r.memory_id) ?? null));
      return {
        ok: true,
        result: {
          memories,
          budget: {
            limit_bytes: MEMORY_SEARCH_BUDGET_BYTES,
            used_bytes: used,
            truncated_count: truncatedCount,
          },
          ...(matchKind !== undefined ? { match: matchKind } : {}),
          ...(margin !== null ? { top_margin: margin } : {}),
          ...(aboutStale !== undefined ? { hint: `${aboutNone} what you passed in \`about\`; these matched your query by its words` } : {}),
          ...(hasMore ? { next_cursor: encodeMemoryCursor(offset + page.length) } : {}),
          ...(rejected.length > 0 ? { rejected } : {}),
        },
      };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// memory.relations — D-336 the relations a saved fact can name
// ────────────────────────────────────────────────────────────────

/** How a claim is written, on each group's answer: what a model needs when it picks a
 *  relation and fills its ends. ⚠ The last sentence keeps `memory.write`'s rule on what
 *  to save in force: a lasting preference or habit is worth saving, one for this
 *  conversation alone is not (owner, 2026-10-31), and a figure that moves is saved only
 *  as the event that set it. */
export const MEMORY_RELATIONS_HOW =
  'Pass it as memory.write\'s `claim` beside the summary: {"subject", "relation", "object"}, read as a sentence, subject first. '
  + 'Write it the way the user gave the fact, never turned round: "Mia is Dana\'s daughter" is Mia, daughter of, Dana; '
  + '"Dana is Mia\'s mother" is Dana, mother of, Mia. A possessive reads as of: "Dana\'s daughter is called Mia" is Mia, '
  + 'daughter of, Dana. Keep the relation the fact states (daughter of, not child of); `general` is for a fact that says no more. '
  + 'An end is a name or a short phrase as the user said it. A person end can also be "owner" for the user ("my daughter Mia": '
  + 'Mia, daughter of, owner) or {"contact": target_id} for someone found with contact.search, and a thing end {"asset": id} '
  + 'for a thing found with work.search. Someone who is not a contact yet can be added with contact.write, which the user '
  + 'approves first; until then, write their name. The relations are English whatever language the user speaks; the summary stays in '
  + 'their words. One claim a note: for a chain ("Lena is my cousin\'s boyfriend\'s mother"), claim its first step, Lena, '
  + 'mother of, my cousin\'s boyfriend. When no relation fits, save without a claim. What to save is still memory.write\'s '
  + 'rule: a lasting preference or habit is worth saving ("Dana is vegetarian": Dana, avoids, meat), one for this '
  + 'conversation alone is not, and a price, a rate or a deadline is saved only as the event that set it.';

const projectRelationRow = (row: MemoryRelationRow) => ({
  relations: row.relations,
  ...(row.general !== undefined ? { general: row.general } : {}),
  subject: row.subject,
  object: row.object,
  example: `"${row.example.said}": ${row.example.subject}, ${row.example.relation}, ${row.example.object}`,
  ...(row.note !== undefined ? { note: row.note } : {}),
});

/** D-336 — `memory.relations`, in `work.type`'s shape: the list a saved fact's claim is
 *  written from, fetched when a fact about a person or a thing is saved, so the catalog
 *  carries the tool and not the list. Chat and the MCP wire carry this one tool. Gated
 *  by the memory write's op: the list is read for saving. */
const createMemoryRelationsHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = raw === undefined || raw === null ? {} : asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    if (!admitMemoryWrite(deps.getOpAdmissionGate?.(), ctx.execution_source)) {
      return neededSwitchOff('memory.relations', MEMORY_WRITE_OP_ID, ctx.execution_source);
    }
    const groups = MEMORY_RELATION_GROUPS.map((g) => g.group);
    if (args.group === undefined || args.group === null) {
      return {
        ok: true,
        result: {
          groups: MEMORY_RELATION_GROUPS.map((g) => ({ group: g.group, covers: g.covers })),
          // D-336 slice F — the guide sends a date to the contact write (§3.1, §3.7).
          note: 'Pass one `group` for its relations, how to write them and an example of each. A birthday or an '
            + "anniversary is not saved to memory: write it on the person's contact with contact.write.",
        },
      };
    }
    const group = typeof args.group === 'string' ? args.group.trim().toLowerCase() : '';
    const rows = MEMORY_RELATIONS.filter((row) => row.group === group);
    if (rows.length === 0) {
      return invalidArgs(`memory.relations: \`group\` is one of ${groups.join(', ')}; omit it to list them`);
    }
    return { ok: true, result: { group, relations: rows.map(projectRelationRow), how: MEMORY_RELATIONS_HOW } };
  };

/** D-336 — the records a claim's linked ends name, read as the caller itself could
 *  read them: a contact only where it may read contacts and is not held to spheres
 *  (the fence `contact.read` meets), a thing the user owns through `work.read`'s own
 *  checks. A record it may not read is refused with the reason, never looked up. */
const claimRecords = (deps: ChatToolHandlerDeps, ctx: ChatDispatchContext): ClaimRecords => ({
  contact: async (target) => {
    const cannot = `${readRefusalSentence('Reading contacts', 'data.contact', isOwnersOwnCall(ctx.execution_source))} `
      + "So the claim cannot link one; write the person's name instead.";
    if (!isCollectionReadGrantedForDispatch(deps, ctx, 'contact')) return { refused: cannot };
    const access = deps.getSituationAccess?.();
    if (access) {
      try {
        if (createReadScope(access, ctx.execution_source).limited) return { refused: cannot };
      } catch {
        return { refused: cannot };
      }
    }
    const store = deps.getContactStore();
    if (!store) return null;
    let row: ContactRecord | null;
    if (target.includes('@')) {
      let canonical = target;
      try { canonical = store.resolveCanonicalEmail(target).canonical_email; } catch { /* a broken chain: read the row itself */ }
      row = store.get(canonical);
    } else {
      row = store.getByContactIdResolved(target);
    }
    if (row === null || row.contact_id === undefined) return null;
    const name = row.name?.trim();
    return { contact_id: row.contact_id, name: name !== undefined && name !== '' ? name : row.email, email: row.email };
  },
  asset: async (id) => {
    const read = await runWorkEntityReadTool(workEntityReadToolsDeps(deps), { kind: 'asset', id }, ctx);
    if (!read.ok) return { refused: read.detail ?? 'that thing could not be read' };
    const result = read.result as { found?: unknown; refused?: unknown; hint?: unknown; entity?: { id?: unknown; name?: unknown } | null };
    if (result.refused === true) {
      return { refused: typeof result.hint === 'string' ? result.hint : 'that thing could not be read' };
    }
    if (result.found !== true || typeof result.entity?.id !== 'string') {
      return typeof result.hint === 'string' ? { refused: result.hint } : null;
    }
    const name = typeof result.entity.name === 'string' ? result.entity.name.trim() : '';
    return { asset_id: result.entity.id, name: name !== '' ? name : 'a thing you own' };
  },
});

/** D-336 — how the owner knows the records a held `memory.write`'s claim links: a
 *  contact by its name, a thing they own by its name. Recorded on the ask and the
 *  card (`value_labels`, under `claim`), never shown to the AI; the card shows the
 *  claim as one line (`tier1CallDetails`). */
export const memoryAskLabels = async (
  deps: ChatToolHandlerDeps,
  raw: unknown,
  ctx: ChatDispatchContext,
): Promise<ApprovalValueLabels | undefined> => {
  const claim = asObject(asObject(raw)?.claim);
  const about = aboutLabels(deps, raw);
  const saved = await savedFactLabels(deps, raw);
  const facts = about === undefined ? saved : { ...saved, provenance_entity_ids: about };
  if (!claim) return facts;
  const records = claimRecords(deps, ctx);
  const names: Record<string, string> = {};
  for (const end of [claim.subject, claim.object]) {
    const linked = asObject(end);
    if (!linked) continue;
    if (typeof linked.contact === 'string') {
      const found = await records.contact(linked.contact.trim());
      if (found !== null && !('refused' in found)) names[linked.contact] = found.name;
    } else if (typeof linked.asset === 'string') {
      const found = await records.asset(linked.asset.trim());
      if (found !== null && !('refused' in found)) names[linked.asset] = found.name;
    }
  }
  return Object.keys(names).length > 0 ? { ...facts, claim: names } : facts;
};
/** 2026-12-27 — what a fact to save is about, by name: "sunday is a good day for it" was put to the owner with "Provenance entity
 *  ids: asset-idempotent-7965…", which was the pursuit "Write my book". One nothing here knows stays as it was sent. */
const ABOUT_KINDS = ['asset', 'project', 'task', 'commitment', 'booking'] as const satisfies readonly WorkEntityKind[];
const aboutLabels = (deps: ChatToolHandlerDeps, raw: unknown): Record<string, string> | undefined => {
  const ids = asObject(raw)?.provenance_entity_ids; const crud = deps.getWorkEntityCrudDeps?.();
  const names = (Array.isArray(ids) ? ids : []).flatMap((id): Array<[string, string]> => {
    if (typeof id !== 'string' || id.trim() === '') return [];
    const name = id.includes('@') ? deps.getContactStore()?.get(id)?.name?.trim()
      : crud === undefined ? undefined : ABOUT_KINDS.map((kind) => workRowName(crud, kind, id)).find((found) => found !== undefined);
    return name === undefined || name === '' ? [] : [[id, name]];
  });
  return names.length > 0 ? Object.fromEntries(names) : undefined;
};
/** 2026-12-23 — the saved facts a call names, each by its words: an approval to forget one read "Memory id: 5f3c1a2b-…", so nobody
 *  could tell which it was. */
export const savedFactLabels = async (deps: ChatToolHandlerDeps, raw: unknown): Promise<ApprovalValueLabels | undefined> => {
  const args = asObject(raw); const store = deps.getUserMemoryStore?.();
  const labels: Record<string, Record<string, string>> = {};
  for (const key of ['memory_id', 'replaces', 'despite_revoked']) {
    const id = args?.[key];
    if (store === undefined || typeof id !== 'string' || id.trim() === '') continue;
    const row = await store.getRow(id.trim());
    if (row !== null) labels[key] = { [id]: conflictSummary(row) };
  }
  return Object.keys(labels).length > 0 ? labels : undefined;
};

// ────────────────────────────────────────────────────────────────
// D-336 slice G — the notes a save meets: contradictions, and others on the same thing
// ────────────────────────────────────────────────────────────────

/** The most notes of each kind a save is told of. */
const MEMORY_CONFLICTS_SHOWN = 3;

/** D-336 slice G (§3.9) — what the AI is told of the notes a save meets, in words it can
 *  act on. Never a refusal: either note may be the correction. The AI's own earlier note is
 *  corrected by forgetting it (`memory.forget`), held for the owner beside the save.
 *  ⛔ NOT a second save with `replaces`, which §3.9 first said: live (bench task 417) the AI
 *  did just that while the first save still waited, both were approved, and memory held the
 *  new fact twice. A replacement cannot combine with a save already waiting; a forget does,
 *  whatever the owner approves. Where the note is the owner's, D-198's precedence holds:
 *  theirs wins, and the AI asks. Slice J: the same fact saved already asks nothing of the
 *  AI but to tell the user, which combines with whatever the owner answers; while the save
 *  waits (`held`), the owner can say no to it. ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const memoryConflictNote = (
  conflicts: ClaimConflicts,
  author: string | undefined,
  held = false,
): string | undefined => {
  const told: string[] = [];
  const mine = (row: UserMemoryRow): boolean => author !== undefined && memoryRowAuthor(row) === author;
  for (const row of conflicts.contradicts.slice(0, MEMORY_CONFLICTS_SHOWN)) {
    const said = `"${conflictSummary(row)}" ('${row.memory_id}')`;
    told.push(mine(row)
      ? `It contradicts ${said}, which you saved. If this corrects it, forget that one with memory.forget.`
      : row.origin_actor === 'user_self'
        ? `It contradicts the user's own note ${said}. Their note wins: tell them, and ask which is right; they can change it in the Memory view.`
        : `It contradicts ${said}, which another agent saved and you cannot change. Tell the user; they can change it in the Memory view.`);
  }
  const same = conflicts.same.slice(0, MEMORY_CONFLICTS_SHOWN)
    .map((row) => `"${conflictSummary(row)}" ('${row.memory_id}')`).join(' and ');
  if (same !== '') {
    told.push(held
      ? `Memory already holds this fact, as ${same}. Tell the user it is saved already: they can say no to this save.`
      : `Memory already held this fact, as ${same}. Tell the user it was saved already.`);
  }
  for (const row of conflicts.also.slice(0, MEMORY_CONFLICTS_SHOWN)) {
    const said = `"${conflictSummary(row)}" ('${row.memory_id}')`;
    told.push(mine(row)
      ? `Memory also holds ${said}, which you saved, with the same relation. If this replaces it, forget that one with memory.forget; if both are true, nothing more is needed.`
      : `Memory also holds ${said} with the same relation. If it is out of date, tell the user they can change it in the Memory view.`);
  }
  return told.length > 0 ? told.join(' ') : undefined;
};

/** The notes a save meets, as its card and its ask list them (`MemorySaveConflict`). */
const memoryConflictList = (conflicts: ClaimConflicts): MemorySaveConflict[] => [
  ...conflicts.contradicts.slice(0, MEMORY_CONFLICTS_SHOWN)
    .map((row) => ({ kind: 'contradicts' as const, memory_id: row.memory_id, summary: conflictSummary(row) })),
  ...conflicts.same.slice(0, MEMORY_CONFLICTS_SHOWN)
    .map((row) => ({ kind: 'saved_already' as const, memory_id: row.memory_id, summary: conflictSummary(row) })),
  ...conflicts.also.slice(0, MEMORY_CONFLICTS_SHOWN)
    .map((row) => ({ kind: 'also_in_memory' as const, memory_id: row.memory_id, summary: conflictSummary(row) })),
];

/** The notes a save of `claim` would meet, from the store as it stands: the note it
 *  replaces and that note's earlier versions are not compared (§3.9). */
const memoryConflictsOf = async (
  deps: ChatToolHandlerDeps,
  store: UserMemoryStore,
  claim: MemoryClaim,
  replaces: string | undefined,
): Promise<ClaimConflicts> => findClaimConflicts(
  store,
  await forgottenIds(deps.getMemoryRedactionStore?.()),
  claim,
  replaces === undefined ? new Set() : await lineageOf(store, replaces),
);

/** D-336 slice G — what a held `memory.write` meets, told when it is held
 *  (`InternalToolRegistry.askNotices`): the owner's card and ask list the notes, and the AI
 *  reads them beside "it was sent to the owner". The AI is told only what it could read
 *  itself: a caller without the memory read gets no note quoted. The claim is the call's, as
 *  its check reads it; one it would refuse meets nothing. */
export const memoryAskNotices = async (
  deps: ChatToolHandlerDeps,
  raw: unknown,
  ctx: ChatDispatchContext,
): Promise<HeldCallNotices | undefined> => {
  const store = deps.getUserMemoryStore?.();
  const args = asObject(raw);
  if (!store || !args || args.claim === undefined || args.claim === null) return undefined;
  const parsed = parseClaimArg(args.claim);
  if (!parsed.ok) return undefined;
  const resolved = await resolveClaimArg(parsed.value, claimRecords(deps, ctx));
  if (!resolved.ok) return undefined;
  const replaces = typeof args.replaces === 'string' && args.replaces.trim() !== '' ? args.replaces.trim() : undefined;
  const conflicts = await memoryConflictsOf(deps, store, resolved.value.claim, replaces);
  const author = ctx.execution_source ? authoringContractId(ctx.execution_source) : undefined;
  const waiting = await waitingSavesOf(deps, resolved.value.claim, author);
  const listed: MemorySaveConflict[] = [
    ...memoryConflictList(conflicts),
    ...waiting.same.slice(0, MEMORY_CONFLICTS_SHOWN).map((twin) => ({ kind: 'asked_already' as const, summary: twin.summary })),
    ...waiting.contradicts.slice(0, MEMORY_CONFLICTS_SHOWN)
      .map((other) => ({ kind: 'contradicts_asked' as const, summary: other.summary })),
  ];
  if (listed.length === 0) return undefined;
  const told = [
    admitMemoryRead(deps.getOpAdmissionGate?.(), ctx.execution_source) ? memoryConflictNote(conflicts, author, true) : undefined,
    askedAlreadyNote(waiting.same.filter((twin) => twin.mine)),
    contradictsAskedNote(waiting.contradicts.filter((other) => other.mine)),
  ].filter((note): note is string => note !== undefined);
  const agent = told.length > 0 ? told.join(' ') : undefined;
  return { ...(agent !== undefined ? { agent } : {}), memory_conflicts: listed };
};

/** A save still waiting for the owner, by its summary; `mine` when the caller asked it. */
interface WaitingSave {
  readonly summary: string;
  readonly mine: boolean;
}

/** D-336 slice O — the saves of the same claim asked before this one and still waiting for
 *  the owner (`same`), oldest first, each by its summary. Any caller's, for the owner's card
 *  and ask; `mine` marks the caller's own (its contract, or the owner's own chats), the only
 *  ones its AI is told of: another app's waiting call is not this one's to read. A waiting
 *  save's claim is read as it will run, by the owner's lookups. One that cannot be read
 *  compares nothing. Slice S: and those this claim contradicts (`contradicts`), by the rule a
 *  note in memory is contradicted (`claimsContradict`). */
const waitingSavesOf = async (
  deps: ChatToolHandlerDeps,
  claim: MemoryClaim,
  author: string | undefined,
): Promise<{ readonly same: WaitingSave[]; readonly contradicts: WaitingSave[] }> => {
  const same: WaitingSave[] = [];
  const contradicts: WaitingSave[] = [];
  let waiting: readonly WaitingTier1Call[];
  try {
    waiting = await deps.getWaitingCalls?.('memory.write') ?? [];
  } catch {
    return { same, contradicts };
  }
  const records = deps.getOwnerClaimRecords?.() ?? {};
  const key = memoryClaimKey(claim);
  for (const call of waiting) {
    const summary = typeof call.args.summary === 'string' ? call.args.summary.trim() : '';
    const theirs = summary === '' ? undefined : claimOfCall(call.args.claim, records);
    if (theirs === undefined) continue;
    const found = memoryClaimKey(theirs) === key ? same : claimsContradict(claim, theirs) ? contradicts : undefined;
    found?.push({ summary, mine: author !== undefined && authoringContractId(call.execution_source) === author });
  }
  return { same, contradicts };
};

/** D-336 slice O — what the AI is told of its own saves of the same fact still waiting. As for
 *  a fact saved already (slice J), it is asked only to tell the user, which combines with
 *  whatever the owner answers either save. ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const askedAlreadyNote = (mine: ReadonlyArray<{ readonly summary: string }>): string | undefined => {
  const said = mine.slice(0, MEMORY_CONFLICTS_SHOWN).map((twin) => `"${twin.summary}"`).join(' and ');
  return said === ''
    ? undefined
    : `You asked to save this fact already, as ${said}, still waiting for the owner. `
      + 'Tell the user it was asked already: they can say no to this one.';
};

/** D-336 slice S — what the AI is told of its own saves still waiting that this one
 *  contradicts. Neither is a note yet, so there is nothing to forget: as for the owner's own
 *  note, it asks the user which is right, and the owner says no to the other. ⚠ Model-facing —
 *  `chat-prompt-optimization-log.md`. */
const contradictsAskedNote = (mine: ReadonlyArray<{ readonly summary: string }>): string | undefined => {
  const said = mine.slice(0, MEMORY_CONFLICTS_SHOWN).map((other) => `"${other.summary}"`).join(' and ');
  return said === ''
    ? undefined
    : `It contradicts ${said}, which you asked to save, still waiting for the owner. `
      + 'Tell the user, and ask which is right: they can say no to the wrong one.';
};

// ────────────────────────────────────────────────────────────────
// memory.write — D-198 Slice 4 collective-memory write (contracted_user)
// ────────────────────────────────────────────────────────────────

/** D-198 §3 — the `core.memory.write` grant op the contract governs. */
export const MEMORY_WRITE_OP_ID = 'core.memory.write';

/** Gate a memory write on the governing contract's `core.memory.write` grant
 *  (mirrors `admitVendorWrite`): only `user_self` (owner chat — permissive by
 *  default) and `contracted_user` (a door the seller granted) may write; the
 *  gate fails closed when absent. The store always stamps `contracted_user` (§3
 *  origin-honesty — the AI writes under a contract; the owner's own direct
 *  webclient writes are the only `user_self` rows). */
const admitMemoryWrite = (
  gate: AiToolGrantGate | undefined,
  source: ExecutionSource | undefined,
): boolean =>
  gate !== undefined
  && source !== undefined
  && isAiToolPrincipal(gate, source)
  && gate.isOpGranted(source, MEMORY_WRITE_OP_ID);

/** D-198 Slice 4 — the live `memory.write` path (Fork 2 = A). "Remember this" in
 *  owner chat + (when a seller grants a tier) autonomous customer contributions,
 *  both writing `contracted_user` rows into the ONE pool via the store-backed
 *  adapter. Grant-gated (`core.memory.write`) — the enforcement boundary, NOT
 *  plan-approval (the tool is `classification: 'unknown'` so it bypasses P3;
 *  §3 soft writes). Reversible via the Memory lens redact. */
const createMemoryWriteHandler =
  (deps: ChatToolHandlerDeps, check = false): Tier1Handler =>
  async (raw, ctx) => {
    const store = deps.getUserMemoryStore?.();
    if (!store) return executionError('memory store unavailable');
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');

    const summary = typeof args.summary === 'string' ? args.summary.trim() : '';
    if (summary.length === 0) {
      return invalidArgs('memory.write requires a non-empty summary');
    }
    // D-198 §10 — `replaces`: the id of an entry YOU saved that this one corrects.
    const replaces =
      typeof args.replaces === 'string' && args.replaces.trim().length > 0
        ? args.replaces.trim()
        : undefined;
    // D-198 §13 — `despite_revoked`: the id of a note the owner REVOKED, passed only to
    // save its claim again on purpose. Such a call always reaches the owner's approval:
    // no standing write rule stands in for it (`useWriteRule`).
    const despiteRevoked =
      typeof args.despite_revoked === 'string' && args.despite_revoked.trim().length > 0
        ? args.despite_revoked.trim()
        : undefined;
    if (replaces !== undefined && despiteRevoked !== undefined) {
      return invalidArgs('pass replaces or despite_revoked, not both');
    }
    // D-336 — the summary decomposed (`claim`): its relation must be listed and its ends
    // the kinds the relation names. Checked before the owner is asked (D-329), like the
    // rest of the call; refused, the agent can save again without it.
    // Slice E — a claim the owner changed on the card while approving is theirs instead: a
    // claim as their own forms write it, by their rules, a relation of their own words
    // allowed (§3.11). Only the resume says so (`owner_edits`), never the call.
    const ownersClaim = ctx.owner_edits?.includes('claim') === true;
    const claimArg = ownersClaim || args.claim === undefined || args.claim === null ? undefined : parseClaimArg(args.claim);
    if (claimArg !== undefined && !claimArg.ok) return invalidArgs(claimArg.message);

    // Grant gate — the enforcement boundary (§3). Owner chat resolves to the
    // permissive owner contract; a door needs `core.memory.write` (default-off).
    // Fail closed → `classification_blocked` when ungranted / no source / no gate.
    if (!admitMemoryWrite(deps.getOpAdmissionGate?.(), ctx.execution_source)) {
      return neededSwitchOff('memory.write', MEMORY_WRITE_OP_ID, ctx.execution_source);
    }

    // Session provenance rides from the dispatch ctx; origin is stamped
    // `contracted_user` by the adapter (never from the request — origin-honesty).
    const session: UserMemorySession = {};
    if (ctx.session_id !== undefined) session.channel_session_id = ctx.session_id;
    const contractId = ctx.execution_source
      ? executionSourceContractId(ctx.execution_source)
      : undefined;
    if (contractId !== undefined) session.contract_id = contractId;
    const hasSession = session.channel_session_id !== undefined || session.contract_id !== undefined;
    // D-198 §10 — the author contract, stamped on every row so a later replace or
    // forget can prove the entry is the caller's own.
    const author = ctx.execution_source ? authoringContractId(ctx.execution_source) : undefined;

    // D-336 — a claim's linked ends, read as this caller could read them; a contact it
    // names also links the note to that contact, as `provenance_entity_ids` does.
    let claim: MemoryClaim | undefined;
    let claimLinks: readonly string[] = [];
    if (claimArg !== undefined) {
      const resolved = await resolveClaimArg(claimArg.value, claimRecords(deps, ctx));
      if (!resolved.ok) return invalidArgs(resolved.message);
      claim = resolved.value.claim;
      claimLinks = resolved.value.links;
    } else if (ownersClaim && args.claim !== undefined && args.claim !== null) {
      // Checked again now, as a new save is: a contact or thing removed since is refused.
      const records = deps.getOwnerClaimRecords?.() ?? {};
      const checked = ownerClaim(args.claim, records);
      if (!checked.ok) return invalidArgs(checked.message);
      claim = checked.value;
      claimLinks = claimContactEmails(checked.value, records);
    }

    const body =
      typeof args.body === 'string' && args.body.length > 0 ? args.body : undefined;
    const provenance = [...new Set([
      ...(Array.isArray(args.provenance_entity_ids)
        ? args.provenance_entity_ids.filter(
            (x): x is string => typeof x === 'string' && x.length > 0,
          )
        : []),
      ...claimLinks,
    ])];
    const write = (replacing: string | undefined) =>
      createStoreBackedMemoryWriteAdapter({
        store,
        origin_actor: 'contracted_user',
        ...(hasSession ? { session } : {}),
        ...(author !== undefined ? { author_contract_id: author } : {}),
        ...(replacing !== undefined ? { replaces: replacing } : {}),
        ...(claim !== undefined ? { claim } : {}),
      }).write({
        kind: 'chat_memory',
        summary,
        reason_code: 'chat_write',
        ...(body !== undefined ? { payload: body } : {}),
        ...(provenance.length > 0 ? { provenance_entity_ids: provenance } : {}),
      });

    /** Why `target` cannot be replaced (D-198 §10), or `undefined` when it can. */
    const replaceRefusal = async (target: string): Promise<string | undefined> => {
      const forgotten = await forgottenIds(deps.getMemoryRedactionStore?.());
      const owned = await checkOwnEntry(store, forgotten, target, author);
      if (!owned.ok) {
        if (owned.refusal !== 'forgotten') {
          return `${owned.message}. Leave it as it is; if it looks wrong, tell the user`;
        }
        // D-198 §13 — a delete and a revoke sit under the same overlay as a forget; name
        // each for what it is. A delete is neutral; a revoke is the owner saying "wrong".
        const mark = await deps.getMemoryRedactionStore?.()?.get(target);
        if (mark?.revoked === true) {
          return `the owner marked '${target}' wrong, so there is nothing to replace; `
            + 'if you have the correct version, save it as a new memory';
        }
        return `${mark?.deleted === true ? `'${target}' was deleted by the owner` : owned.message}, so there is nothing to replace; save a new memory instead`;
      }
      const current = await currentVersionOf(store, forgotten, target);
      if (current === target) return undefined;
      // D-198 §12 — the owner put their own version in its place. Pointing the agent
      // at that entry would only earn a second refusal (`not_an_agent_entry`).
      return (await store.getRow(current))?.origin_actor === 'user_self'
        ? `the owner replaced '${target}' with their own version ('${current}'). Leave it as it is; if it looks wrong, tell the user`
        : `'${target}' was already replaced by '${current}'; pass '${current}' as replaces instead`;
    };
    /** D-198 §13 — why this save may not go ahead over the owner's revoke, or
     *  `undefined` when it may. A save naming `despite_revoked` must name a note that IS
     *  revoked; any other save is matched against the revoked notes. Where the owner
     *  also wrote their own version, that version is their word, as for a replace
     *  (§12): no save goes over it, approved or not. */
    const revokeRefusal = async (): Promise<string | undefined> => {
      const redactions = deps.getMemoryRedactionStore?.();
      const ownersVersion = async (revoked: string) =>
        ownersVersionOf(
          store,
          await forgottenIds(redactions),
          (await redactions?.get(revoked))?.revoke_of ?? revoked,
        );
      if (despiteRevoked !== undefined) {
        if ((await redactions?.get(despiteRevoked))?.revoked !== true) {
          return `'${despiteRevoked}' is not a memory the owner revoked; pass despite_revoked only with the id a refused save named`;
        }
        const owners = await ownersVersion(despiteRevoked);
        return owners === undefined
          ? undefined
          : `the owner replaced '${despiteRevoked}' with their own version ('${owners}'). Leave it as it is; if it looks wrong, tell the user`;
      }
      // D-336 slice B — an equal claim key matches too, in any wording or language.
      const hit = await matchRevokedClaim(
        store,
        redactions,
        body === undefined ? summary : `${summary} ${body}`,
        claim === undefined ? undefined : memoryClaimKey(claim),
      );
      if (hit === undefined) return undefined;
      const on = new Date(hit.revoked_at).toISOString().slice(0, 10);
      const owners = await ownersVersion(hit.memory_id);
      return owners !== undefined
        ? `the owner marked a memory like this wrong on ${on}: "${hit.summary}" ('${hit.memory_id}'), and wrote their `
          + `own version ('${owners}'). Don't save it; if it looks wrong, tell the user`
        : `the owner marked a memory like this wrong on ${on}: `
          + `"${hit.summary}" ('${hit.memory_id}'). Don't save it. If you have good reason to think it is true now `
          + `(the user just told you so), call memory.write again with despite_revoked: '${hit.memory_id}'; the owner `
          + 'will be asked to approve it, and approving it ends their revoke';
    };
    // D-329 — a check makes the write's own checks, `replaces` and the owner's revokes
    // included, and stops before it writes.
    if (check) {
      const refused = (replaces === undefined ? undefined : await replaceRefusal(replaces))
        ?? await revokeRefusal();
      return refused === undefined ? WOULD_RUN : invalidArgs(refused);
    }
    // D-336 slice G — the notes this save meets (§3.9), told with its result and never a
    // refusal; quoted only to a caller that could read them itself.
    const conflicts = claim === undefined ? undefined : await memoryConflictsOf(deps, store, claim, replaces);
    const note = conflicts === undefined || !admitMemoryRead(deps.getOpAdmissionGate?.(), ctx.execution_source)
      ? undefined
      : memoryConflictNote(conflicts, author);
    const told: Record<string, unknown> = conflicts === undefined || note === undefined ? {} : {
      ...(conflicts.contradicts.length > 0
        ? { contradicts: conflicts.contradicts.slice(0, MEMORY_CONFLICTS_SHOWN).map((row) => ({ memory_id: row.memory_id, summary: conflictSummary(row) })) }
        : {}),
      ...(conflicts.same.length > 0
        ? { saved_already: conflicts.same.slice(0, MEMORY_CONFLICTS_SHOWN).map((row) => ({ memory_id: row.memory_id, summary: conflictSummary(row) })) }
        : {}),
      ...(conflicts.also.length > 0
        ? { also_in_memory: conflicts.also.slice(0, MEMORY_CONFLICTS_SHOWN).map((row) => ({ memory_id: row.memory_id, summary: conflictSummary(row) })) }
        : {}),
      note,
    };
    try {
      if (despiteRevoked !== undefined) {
        // D-198 §13 — saved again on purpose, and (being `write`) approved by the owner:
        // the new note takes the revoked one's place and the revoke closes.
        const redactions = deps.getMemoryRedactionStore?.();
        const outcome = await withRevisionLock(store, async () => {
          const refused = await revokeRefusal();
          if (refused !== undefined || redactions === undefined) {
            return { ok: false as const, refused: refused ?? 'memory store unavailable' };
          }
          const head = (await redactions.get(despiteRevoked))?.revoke_of ?? despiteRevoked;
          const result = await write(head);
          await unrevokeAgentNote(redactions, despiteRevoked);
          return { ok: true as const, result };
        });
        if (!outcome.ok) return invalidArgs(outcome.refused);
        emitMemoryUser(deps.getEventBus?.(), outcome.result.memory_id);
        await recordMade(deps, { kind: 'memory', memory_id: outcome.result.memory_id }, ctx);
        return { ok: true, result: { ...outcome.result, revoke_closed: despiteRevoked, ...told } };
      }
      if (replaces === undefined) {
        const refused = await revokeRefusal();
        if (refused !== undefined) return invalidArgs(refused);
        const result = await write(undefined);
        // Fan a `memory` refresh so paired Memory lenses live-update (§7.7).
        emitMemoryUser(deps.getEventBus?.(), result.memory_id);
        await recordMade(deps, { kind: 'memory', memory_id: result.memory_id }, ctx);
        return { ok: true, result: { ...result, ...told } };
      }
      // D-198 §10 — check then write under the store's revision lock, so two
      // writes batched into one turn cannot both replace the same entry.
      const outcome = await withRevisionLock(store, async () => {
        const refused = (await replaceRefusal(replaces)) ?? await revokeRefusal();
        if (refused !== undefined) return { ok: false as const, refused };
        return { ok: true as const, result: await write(replaces) };
      });
      if (!outcome.ok) return invalidArgs(outcome.refused);
      emitMemoryUser(deps.getEventBus?.(), outcome.result.memory_id);
      await recordMade(deps, { kind: 'memory', memory_id: outcome.result.memory_id }, ctx);
      return { ok: true, result: { ...outcome.result, replaces, ...told } };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

/** The longest `memory.forget` reason kept for the owner to read. */
const MEMORY_FORGET_REASON_MAX = 200;

/** D-198 §10 — `memory.forget`: an agent forgets an entry it saved, and the
 *  earlier versions that entry replaced. Gated by `core.memory.write`, like the
 *  write it reverses. Recorded on the redaction overlay with the forgetting
 *  contract, so the owner sees who forgot what and can restore it — which is
 *  why it stays `unknown` (no plan approval) like `memory.write`. */
const createMemoryForgetHandler =
  (deps: ChatToolHandlerDeps, check = false): Tier1Handler =>
  async (raw, ctx) => {
    const store = deps.getUserMemoryStore?.();
    const redactions = deps.getMemoryRedactionStore?.();
    if (!store || !redactions) return executionError('memory store unavailable');
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const memoryId = typeof args.memory_id === 'string' ? args.memory_id.trim() : '';
    if (memoryId.length === 0) {
      return invalidArgs('memory.forget requires the memory_id of an entry you saved');
    }
    const stated = typeof args.reason === 'string' ? args.reason.trim() : '';
    const reason = stated.length > 0 ? stated.slice(0, MEMORY_FORGET_REASON_MAX) : undefined;

    if (!admitMemoryWrite(deps.getOpAdmissionGate?.(), ctx.execution_source)) {
      return neededSwitchOff('memory.forget', MEMORY_WRITE_OP_ID, ctx.execution_source);
    }
    const author = ctx.execution_source ? authoringContractId(ctx.execution_source) : undefined;
    const refused = (message: string): ChatDispatchResult =>
      invalidArgs(`${message}. Leave it as it is; if it should go, tell the user`);
    // D-329 — a check makes the forget's own checks and stops before it marks anything.
    if (check) {
      const checked = await checkForgetOwnEntry({ store, redactions, memory_id: memoryId, author });
      return checked.ok ? WOULD_RUN : refused(checked.message);
    }
    try {
      const outcome = await withRevisionLock(store, () => forgetOwnEntry({
        store,
        redactions,
        memory_id: memoryId,
        author,
        ...(reason !== undefined ? { reason } : {}),
        now: (deps.now ?? Date.now)(),
      }));
      if (!outcome.ok) return refused(outcome.message);
      if (outcome.result.versions > 0) emitMemoryUser(deps.getEventBus?.(), memoryId);
      return { ok: true, result: outcome.result };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// deal.search — D-137 P2 fan-out across HubSpot deals + Salesforce
// opportunities + future local `data.enrichment.deal.*` shape
// ────────────────────────────────────────────────────────────────

/** D-190 deal.search union slice — the json paths of the shared canonical deal
 *  filter fields in the materialized mirror `meta`. The supported v1 vocabulary is
 *  the universally-projected, vendor-neutral subset: `close_state` (every vendor
 *  materializes the derived tri-state) + the `close_date` window. (stage / owner are
 *  deferred — their VALUES are vendor-specific ids, so a cross-vendor filter on them
 *  is semantically vendor-scoped; amount likewise deferred.) */
const DEAL_CLOSE_STATE_META_PATH = '$.close_state';
const DEAL_CLOSE_DATE_META_PATH = '$.key_dates.close_date';

/** The accepted `close_state` values, single-sourced from the canonical CRM schema
 *  (D-190 Slice 2/3 — `'open' | 'won' | 'lost'`) so the handler's enum guard can't
 *  drift from the standard. */
const DEAL_CLOSE_STATES: ReadonlySet<string> = new Set(
  canonicalCrmField('deal', 'close_state')?.enum_values ?? [],
);

/** D-137 P2 — project a vendor deal meta snapshot into the unified
 *  `ChatDealCandidate` shape. Reads defensively against the open-
 *  vocabulary meta — vendors declare the canonical field set in
 *  `CONNECTION_VENDOR_ENTITIES` but partial / pre-refresh rows may
 *  omit fields. */
/** Read the nested numeric `key_dates.close_date` off a projected deal meta (the vendor
 *  entity declarations nest it under `key_dates`, mirrored in SQL as the
 *  `$.key_dates.close_date` json path). Used by both projection + live re-filter. */
const readDealCloseDate = (meta: Record<string, unknown>): number | undefined => {
  const keyDates = meta['key_dates'];
  if (keyDates && typeof keyDates === 'object' && !Array.isArray(keyDates)) {
    const close = (keyDates as Record<string, unknown>)['close_date'];
    if (isNumber(close)) return close;
  }
  return undefined;
};

/** D-206 — resolve a deal's DECLARED contact relationship.
 *
 *  🔑 **Declaration-driven, never hardcoded.** The field to read comes from
 *  `crmRefFields('deal')` — the canonical schema's own `ref` declarations — so a
 *  relationship added there lights up here with no change to this function. That is the
 *  whole point of declaring it rather than writing a resolver per vendor.
 *
 *  🔑 **And it stores NOTHING.** The deal's `contact_id` is the vendor's RAW record id;
 *  `contact_platform_link` already maps `(vendor, raw id) → the core contact`, durably and
 *  merge-safely. Two facts we already had, joined at read time. No edge is written.
 *
 *  🔴 **THE FENCE — and this is the first thing in the tree that actually crosses the two
 *  planes.** `deal` is NOT in `READABLE_COLLECTIONS`: the CRM plane runs on the
 *  connection's own authorization axis. But `contact` IS, and resolving a CRM record to
 *  *"your contact Bob"* reads the core contact graph. That is precisely the gate-crossing
 *  edge D-205 §3 was written for — the one that was MOOT until now only because nothing
 *  in the tree actually joined the planes.
 *
 *  So the core hop is gated on the `data.contact` grant, and the rule is D-205 §3's,
 *  verbatim: **`crm = yes, core = no` ⇒ the CRM record renders AS ITSELF** (its own
 *  `contact_id`), never as one of the user's people. **Do not resolve the link.**
 *
 *  ⚠ A refusal is FLAGGED, never silent (`contact_core_fenced`). An unexplained missing
 *  `contact` would be indistinguishable from *"this deal's contact is not one of your
 *  people"* — a claim about the user's DATA, which the model would state as fact. */
const resolveDealContactRef = (
  deps: ChatToolHandlerDeps,
  ctx: ChatDispatchContext,
  vendor: string,
  meta: Record<string, unknown>,
): Pick<ChatDealCandidate, 'contact_id' | 'contact' | 'contact_core_fenced'> => {
  // The DECLARATION decides which field carries the relationship — not this code.
  const ref = crmRefFields('deal').find((r) => r.entity === 'contact');
  if (ref === undefined) return {};
  const raw = meta[ref.field];
  // A vendor that does not model deal→contact as a property (HubSpot, Salesforce) simply
  // does not project the field. Absence is not a failure — it is that vendor saying it
  // has no property route, and the association route is a different substrate entirely.
  const vendorId = isString(raw) ? raw : isNumber(raw) ? String(raw) : undefined;
  if (vendorId === undefined || vendorId.length === 0) return {};

  // The vendor's own id is CRM-plane data on the CRM's own axis — always returned.
  const out: Pick<ChatDealCandidate, 'contact_id' | 'contact' | 'contact_core_fenced'> = {
    contact_id: vendorId,
  };

  // 🔴 The plane crossing. Refuse it, visibly, without the core-graph grant.
  if (!isCollectionReadGrantedForDispatch(deps, ctx, 'contact')) {
    out.contact_core_fenced = true;
    return out;
  }

  const store = deps.getContactStore();
  if (!store) return out;
  // The identity link — already durable, already written, already merge-safe.
  const email = store.lookupPlatformLink(vendor, vendorId);
  if (email === null) return out; // We LOOKED and there is no link. Not fenced — genuinely absent.
  const linked = store.get(email);
  if (!linked?.contact_id) return out;
  // ⚠ Through the merge chain to the TERMINAL survivor: the linked address may be a
  // tombstone, and the model must be handed the LIVE person, not a merged-away one. This
  // is exactly why identity is a durable link and not a read-time email join.
  const live = store.getByContactIdResolved(linked.contact_id);
  if (!live) return out;
  // `projectLocalContact` stamps the `contact` PII entity marker, so the nested record's
  // email / name are aliased by the D-167 egress walk like any other contact.
  out.contact = projectLocalContact(live as unknown as Record<string, unknown>);
  return out;
};

const projectPlatformDeal = (
  target_id: string,
  meta: Record<string, unknown>,
  refs: Pick<ChatDealCandidate, 'contact_id' | 'contact' | 'contact_core_fenced'> = {},
): ChatDealCandidate => {
  const name = isString(meta['name']) ? meta['name'] : target_id;
  const candidate: ChatDealCandidate = { name, target_id };
  if (isString(meta['stage'])) candidate.stage = meta['stage'];
  if (isNumber(meta['amount'])) candidate.amount = meta['amount'];
  if (isString(meta['owner'])) candidate.owner = meta['owner'];
  const close = readDealCloseDate(meta);
  if (close !== undefined) candidate.close_date = close;
  if (isString(meta['close_state'])) candidate.close_state = meta['close_state'];
  // D-206 — the declared relationship, resolved (and fenced) by the caller.
  if (refs.contact_id !== undefined) candidate.contact_id = refs.contact_id;
  if (refs.contact !== undefined) candidate.contact = refs.contact;
  if (refs.contact_core_fenced === true) candidate.contact_core_fenced = true;
  return markEntity(candidate, 'deal');
};

/** The filters of a deal search as the mirror takes them, for the whole list and for one contact's deals.
 *
 *  D-190 union slice — push the canonical filters into the SAME mirror SQL.
 *  On the materialized mirror close_state is a plain stored key, so the
 *  live-API derived-field asymmetry doesn't apply here; LIMIT applies
 *  post-filter so the per-source result honours both filter + cap. */
const dealMirrorFilters = (args: ScopeSearchArgs): MirrorListOptions => ({
  ...(args.query ? { name_contains: args.query } : {}),
  ...(args.close_state
    ? { meta_equals: [{ path: DEAL_CLOSE_STATE_META_PATH, value: args.close_state }] }
    : {}),
  ...(args.close_since !== undefined || args.close_until !== undefined
    ? {
        meta_ranges: [
          {
            path: DEAL_CLOSE_DATE_META_PATH,
            ...(args.close_since !== undefined ? { min: args.close_since } : {}),
            ...(args.close_until !== undefined ? { max: args.close_until } : {}),
          },
        ],
      }
    : {}),
  limit: args.limit,
});

/** One contact's deals, as `deal.search { contact }` found them: which record that person is in each CRM, and how many
 *  deals name it there. A CRM read live is held to the same person, and counted from what was read. */
interface DealsOfContact { ids: Map<string, { scope: EnrichmentScope; ref: { field: string; value: string } }>; total: number }

/** D-137 P2 § A.4 — platform-mirror deal source factory. D-190 — GENERIC over
 *  vendor: `source_id` is any bound CRM vendor and `scope` its mirror scope
 *  (`connection.api.<vendor>.<entity>` — HubSpot deal, Salesforce opportunity,
 *  Pipedrive deal, a pack-declared CRM's entity, …). Every vendor projects through
 *  the same `projectPlatformDeal` shape because the canonical `crm_alias:'deal'`
 *  projection (D-130 P7 / D-190) unifies them at the consumer layer. */
const buildPlatformDealSource = (
  deps: ChatToolHandlerDeps,
  // D-206 — the dispatch ctx, needed for the `data.contact` fence on the ref's CORE hop.
  // The source is the ONLY place that knows its vendor, and the fence needs both.
  ctx: ChatDispatchContext,
  source_id: string,
  scope: EnrichmentScope,
  // D-206 — the COMPLETE match count, accumulated across vendors for the reverse lookup.
  // The fan-out has no channel for a per-source total, and the total is the whole reason
  // the reverse door exists: a page without it is a truncated set that reads as the set.
  ofContact?: DealsOfContact,
): ScopeSearchSource<ScopeSearchArgs, ChatDealCandidate> => ({
  id: source_id,
  query: async (args) => {
    // D-190 (generic reconciler MS3) — read the dedicated CRM record mirror, NOT
    // the producer-gated enrichment store. The reconciler + funnels write a mirror
    // row per CRM record unconditionally (MS2), so this surfaces EVERY deal — not
    // just AI-enriched ones (the pre-MS3 `listScopeMeta WHERE meta IS NOT NULL`
    // read hid un-enriched deals). `list`'s filter opts + `{scope,target_id,meta}`
    // row shape are identical to the old `listScopeMeta`, so the union-slice
    // close_state / close-date push-down below carries over verbatim.
    const store = deps.getCrmRecordMirror?.();
    if (!store) return [];

    // ── D-206 — the REVERSE lookup: this CONTACT's deals ──────────────────────────
    if (args.contact !== undefined && args.contact.length > 0) {
      // 🔴 The plane crossing, same as the forward resolver: resolving an email to one of
      // the user's own contacts READS the core graph. THROWS rather than returning [] — the
      // fan-out turns a throw into a NAMED `partial_failure`, while an empty list would be
      // indistinguishable from "this person has no deals": a claim about the user's DATA
      // that the model states as fact. Same invariant as `contact.search`'s local source.
      if (!isCollectionReadGrantedForDispatch(deps, ctx, 'contact')) {
        throw new Error(`${readRefusalSentence('Reading contacts', 'data.contact', isOwnersOwnCall(ctx.execution_source))} `
          + 'So deals cannot be resolved for a contact.');
      }
      const contacts = deps.getContactStore();
      if (!contacts) throw new Error('contact store unavailable');
      const row = contacts.get(args.contact);
      // Through the merge chain — the caller may name a merged-away address, and the deals
      // hang off the LIVE person's vendor links.
      const live = row?.contact_id ? contacts.getByContactIdResolved(row.contact_id) : null;
      // Which of THIS vendor's records is that person? No link ⇒ this CRM does not know
      // them, and contributes nothing. (A genuine zero, not a truncation.)
      const platformId = live?.platform_ids?.find((p) => p.vendor === source_id)?.platform_id;
      if (platformId === undefined) return [];
      // The DECLARATION says which field to filter on — never hardcoded.
      const ref = crmRefFields('deal').find((r) => r.entity === 'contact');
      if (ref === undefined) return [];
      const person = { field: ref.field, value: platformId };
      const { rows, total } = store.listByRef(scope, { ...person, ...dealMirrorFilters(args) });
      ofContact?.ids.set(source_id, { scope, ref: person });
      if (ofContact) ofContact.total += total; // the COMPLETE count, across vendors
      const refScore = scoreForLookupKind('exact');
      return rows.map((r) => {
        const meta = r.meta as unknown as Record<string, unknown>;
        return {
          record: projectPlatformDeal(
            r.target_id,
            meta,
            resolveDealContactRef(deps, ctx, source_id, meta),
          ),
          score: refScore,
        };
      });
    }

    // Codex P3 review P1 fold #3 — synthesise per-candidate score
    // so the confidence-shape classifier sees real signal. Deal
    // search has no exact-id arg today (vendor target_ids are
    // rarely typed by Mary); `query` is fuzzy substring against
    // deal name. Bare listing collapses to LIST score → Pattern 3
    // refuse + show.
    const score = scoreForLookupKind(lookupKindForArgs(args));
    const rows = store.list(scope, dealMirrorFilters(args));
    return rows.map((r) => {
      const meta = r.meta as unknown as Record<string, unknown>;
      // D-206 — `source_id` IS the vendor for a CRM mirror source.
      return {
        record: projectPlatformDeal(
          r.target_id,
          meta,
          resolveDealContactRef(deps, ctx, source_id, meta),
        ),
        score,
      };
    });
  },
});

// ────────────────────────────────────────────────────────────────
// S3 — live escalation for stale / narrow-miss CRM connections
// ────────────────────────────────────────────────────────────────

/** Stale = no successful sync, OR older than 2× the (vendor-default) reconcile
 *  cadence. Per-connection cadence overrides are future work; the generic tier runs
 *  the 6h default, so 2× = 12h. */
const CRM_STALE_THRESHOLD_MS = 2 * 6 * 60 * 60 * 1000;

/** Local re-filter of a LIVE-fetched deal — matches against the RAW projected `meta`
 *  (NOT the candidate) so it mirrors `buildPlatformDealSource`'s mirror SQL EXACTLY:
 *  `LOWER(json_extract(meta,'$.name')) LIKE '%q%'` (no `target_id` fallback — a record
 *  with no `name` can't match, just as `json_extract` → NULL drops the row), close_state
 *  equality, and the `$.key_dates.close_date` numeric window. Matching the candidate
 *  instead would (a) let `projectPlatformDeal`'s name→`target_id` fallback match the
 *  composed id where the mirror would not. */
const matchesDeal = (
  meta: Record<string, unknown>,
  args: { query?: string; close_state?: string; close_since?: number; close_until?: number },
): boolean => {
  const name = meta['name'];
  if (args.query !== undefined
    && !(isString(name) && name.toLowerCase().includes(args.query.toLowerCase()))) return false;
  if (args.close_state !== undefined && meta['close_state'] !== args.close_state) return false;
  const close = readDealCloseDate(meta);
  if (args.close_since !== undefined && !(close !== undefined && close >= args.close_since)) return false;
  if (args.close_until !== undefined && !(close !== undefined && close <= args.close_until)) return false;
  return true;
};

/** Local re-filter of a LIVE-fetched contact — matches against the RAW projected `meta`
 *  so it mirrors `buildPlatformContactSource`'s mirror SQL EXACTLY: `email_exact` is
 *  `LOWER(json_extract(meta,'$.email')) = LOWER(?)` (CASE-INSENSITIVE — a raw `===` would
 *  reject `Jordan@…` vs `jordan@…` where the mirror matches) and `name_contains` is a
 *  case-insensitive LIKE on `$.name`. The platform contact source ONLY participates in
 *  identifier lookups (returns [] when neither email nor query is present), so the live
 *  leg keeps that gate — else a stale connection on a phone/company-only search would
 *  over-return EVERY contact. */
const matchesContact = (
  meta: Record<string, unknown>,
  args: { query?: string; email?: string },
): boolean => {
  if (args.query === undefined && args.email === undefined) return false;
  const email = meta['email'];
  if (args.email !== undefined
    && !(isString(email) && email.toLowerCase() === args.email.toLowerCase())) return false;
  const name = meta['name'];
  if (args.query !== undefined
    && !(isString(name) && name.toLowerCase().includes(args.query.toLowerCase()))) return false;
  return true;
};

/** S3 — escalate per bound connection to a LIVE vendor fetch when its mirror is STALE
 *  (`synced_at` null / older than 2× cadence) or a NARROW lookup MISSED (a narrow
 *  query/email is present but no mirror candidate came from that connection). For each
 *  escalated connection whose live fetch succeeds, its mirror candidates are REPLACED
 *  by freshly-fetched + locally-filtered live ones, and its `crm_freshness` flips to
 *  `filter_applied:'server'` + `synced_at:now`. A failed / unavailable live fetch keeps
 *  the mirror (graceful) as `'local'`. COLD (zero-row) connections are covered by STALE
 *  — a just-bound / never-reconciled connection has `synced_at:null`. The merge drop is
 *  gated on the PLATFORM source id (`source === vendor`) so a LOCAL `data.contact`
 *  candidate — whose `target_id` is the email and could COINCIDENTALLY start with a CRM
 *  prefix — is never dropped.
 *
 *  D-192 read resolution — the escalate/replace/restamp core is the neutral
 *  `applySourceLiveEscalation` (`source-mirror/live-escalation.ts`); this adapter
 *  keeps everything CRM: the 2×-cadence staleness verdict, the platform target-id
 *  prefix semantics (narrow-miss matches prefix only — the drop additionally gates
 *  on the source id), and the live fetch + `matches` re-filter + projection.
 *
 *  THE ADMISSION SEAM (D-192 CRM escalation parity — the work-entity seam's
 *  sibling): each ESCALATING unit runs the shared per-dispatch catalog-op
 *  admission (`admitSourceCatalogEscalation` → `admitCatalogOpForSource`:
 *  the snapshot's `allowed_tools` + `scope_restrictions` + op-risk probe, the
 *  D-188 pause freeze, `isOpGranted` on the declared `${entity}.search` op)
 *  BEFORE its live fetch — inside `fetchLive`, so only units the freshness
 *  trigger actually escalates are judged, and a refusal keeps the zero-invoke
 *  property. Channel posture lives in `escalation-admission.ts` (one home
 *  with the work-entity seam): an mcp_wire dispatch without source/snapshot/
 *  gate — or whose contract lacks the BACKING catalog tool — never reaches
 *  the vendor; owner chat gates on pause + an owner-contract op revoke.
 *  DELIBERATE asymmetry vs the work-entity seam (enumerated per the
 *  asymmetric-guards rule): a refusal here is SILENT-graceful — the unit
 *  keeps its mirror rows and `filter_applied: 'local'` + `synced_at` stay
 *  honest — because CRM escalation is freshness-driven, never
 *  model-requested (no named refusal copy to relay, no retry-loop to
 *  prevent; pre-seam vendor failures already degraded identically). An
 *  unresolvable catalog binding refuses external dispatches fail-closed and
 *  lets owner chat attempt (the poll's own config guards refuse the same
 *  key with family wording). Admitted fetches thread the dispatch origin
 *  verbatim (honest audit + per-actor `contract.override` tightening at the
 *  gateway — never the lying background `system` posture). */
const applyCrmLiveEscalation = async <
  T extends ChatDealCandidate | ChatContactCandidate | ChatAccountCandidate,
>(
  deps: ChatToolHandlerDeps,
  ctx: ChatDispatchContext,
  base: ScopeSearchResult<T>,
  freshness: ReadonlyArray<CrmConnectionFreshness>,
  opts: {
    narrowLookup: boolean;
    now: number;
    score: number;
    project: (target_id: string, meta: Record<string, unknown>) => T;
    /** Re-filter predicate over the RAW live `meta` (mirrors the mirror SQL exactly —
     *  see `matchesDeal` / `matchesContact`). Runs BEFORE projection. */
    matches: (meta: Record<string, unknown>, vendor: string) => boolean;
  },
): Promise<{ candidates: ScopeSearchCandidate<T>[]; crm_freshness: CrmConnectionFreshness[] }> => {
  const liveFetch = deps.getCrmLiveRecords;

  if (!liveFetch || freshness.length === 0) {
    // No live path → everything stays local.
    return {
      candidates: [...base.candidates],
      crm_freshness: freshness.map((f) => ({ ...f, filter_applied: 'local' as const })),
    };
  }

  const external = ctx.channel === 'mcp_wire';
  const origin = escalationOrigin(ctx);
  const admitUnit = (f: CrmConnectionFreshness): boolean => {
    const binding = deps.getCrmEscalationBinding?.(f.connection_name) ?? null;
    if (binding === null) return !external; // see the module note: fail-closed for doors
    const overlay = deps.getContractOverlay?.();
    return admitSourceCatalogEscalation(deps.getOpAdmissionGate?.(), ctx, {
      catalogSlug: binding.catalogSlug,
      manifest: binding.manifest,
      operation: `${f.entity}.search`,
      connectionName: f.connection_name,
    }, overlay === undefined ? undefined : (source, name) => overlay.admitsConnection(source, name)).admitted;
  };

  const units = freshness.map((f): SourceLiveEscalationUnit<ScopeSearchCandidate<T>> => {
    const prefix = `${f.vendor}_${f.entity}_${f.connection_name}_`;
    return {
      key: f.connection_name,
      stale: f.synced_at === null || opts.now - f.synced_at > CRM_STALE_THRESHOLD_MS,
      presentInBase: base.candidates.some((c) => c.record.target_id.startsWith(prefix)),
      owns: (c) => c.source === f.vendor && c.record.target_id.startsWith(prefix),
      fetchLive: async () => {
        // Admission before ANY vendor invoke (zero-invoke on refusal);
        // a refusal keeps the mirror exactly like a failed fetch.
        if (!admitUnit(f)) return null;
        const records = await liveFetch({
          vendor: f.vendor,
          entity: f.entity,
          connection_name: f.connection_name,
          origin,
        });
        if (records === null) return null; // failed / un-granted / unavailable → keep mirror
        const live: ScopeSearchCandidate<T>[] = [];
        for (const [nativeId, meta] of records) {
          if (!opts.matches(meta, f.vendor)) continue;
          const target_id = composePlatformRecordTargetId(f.vendor, f.entity, f.connection_name, nativeId);
          live.push({ source: f.vendor, record: opts.project(target_id, meta), score: opts.score });
        }
        return live;
      },
    };
  });

  const { candidates, escalated } = await applySourceLiveEscalation(
    base.candidates,
    units,
    { narrowLookup: opts.narrowLookup },
  );

  const crm_freshness = freshness.map((f) =>
    escalated.has(f.connection_name)
      ? { ...f, synced_at: opts.now, filter_applied: 'server' as const }
      : { ...f, filter_applied: 'local' as const });

  return { candidates, crm_freshness };
};

const createDealSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const limit = clampLimit(args.limit);
    const query = typeof args.query === 'string' ? args.query : undefined;
    // D-190 union slice — canonical deal filters (applied over the cross-vendor
    // mirror union). close_state is enum-validated up front so a bogus value fails
    // with the allowed list (substrate-support) rather than silently matching nothing.
    const close_state = typeof args.close_state === 'string' ? args.close_state : undefined;
    if (close_state !== undefined && !DEAL_CLOSE_STATES.has(close_state)) {
      return invalidArgs(
        `close_state must be one of: ${[...DEAL_CLOSE_STATES].join(', ')}`,
      );
    }
    const close_since = isNumber(args.close_since) ? args.close_since : undefined;
    const close_until = isNumber(args.close_until) ? args.close_until : undefined;
    // D-206 — the reverse relationship lookup: this CONTACT's deals.
    const contact = typeof args.contact === 'string' && args.contact.length > 0
      ? args.contact
      : undefined;
    const fanoutArgs: ScopeSearchArgs = {
      limit,
      ...(query ? { query } : {}),
      ...(contact ? { contact } : {}),
      ...(close_state ? { close_state } : {}),
      ...(close_since !== undefined ? { close_since } : {}),
      ...(close_until !== undefined ? { close_until } : {}),
    };
    // D-206 — the COMPLETE match count for the reverse lookup, summed across vendors.
    // ⚠ Reported ONLY on that path, and that is deliberate: it is the only query this tool
    // can back a completeness claim for. A free-text / stage query reads through `list()`,
    // which is hard-capped at 200 — so a `total` there would be a NUMBER WE CANNOT STAND
    // BEHIND, and the model would state it as fact. Absent means "not computed", never zero.
    const ofContact: DealsOfContact = { ids: new Map(), total: 0 };
    // D-190 — GENERIC cross-vendor fan-out: enumerate the user's BOUND CRM
    // connections (built-in or pack-declared `crm_alias:'deal'`) × the live vendor
    // registry, one mirror source per vendor scope — no hardcoded vendor list. A
    // user with no bound CRM gets zero sources (an empty result), and a pack CRM
    // joins the moment its connection is enrolled + its records mirror. (No `local`
    // source: `data.enrichment.deal.*` is a derived-entity layer, not a raw mirror;
    // the per-vendor mirror scopes ARE the `data.crm.deal.*` lens for chat.)
    const sources: ReadonlyArray<
      ScopeSearchSource<ScopeSearchArgs, ChatDealCandidate>
    > = (deps.getBoundCrmMirrorSources?.('deal') ?? []).map((s) =>
      buildPlatformDealSource(deps, ctx, s.source_id, s.scope, ofContact),
    );
    try {
      const result = await runScopeSearchFanout(fanoutArgs, sources);
      // S3 — live-escalate stale / narrow-miss connections (cold is covered by stale).
      // S1's per-connection freshness drives the decision; the result gains
      // `crm_freshness` (with `filter_applied` + a refreshed `synced_at` for live ones).
      const freshness = deps.getCrmConnectionFreshness?.('deal') ?? [];
      const escalated = await applyCrmLiveEscalation(deps, ctx, result, freshness, {
        narrowLookup: query !== undefined,
        now: Date.now(),
        score: scoreForLookupKind(lookupKindForArgs(fanoutArgs)),
        project: projectPlatformDeal,
        // Until 2026-12-26 a CRM read live (its copy older than two rounds) gave everybody's deals for one contact.
        matches: (m, vendor) => {
          const ref = ofContact.ids.get(vendor)?.ref;
          return (contact === undefined || (ref !== undefined && String(m[ref.field] ?? '') === ref.value))
            && matchesDeal(m, { query, close_state, close_since, close_until });
        },
      });
      // A connection read live counts what was read, in place of what its copy holds.
      for (const f of escalated.crm_freshness) {
        const person = f.filter_applied === 'server' ? ofContact.ids.get(f.vendor) : undefined;
        if (person === undefined) continue;
        const target_prefix = `${f.vendor}_${f.entity}_${f.connection_name}_`;
        const copied = deps.getCrmRecordMirror?.()?.listByRef(person.scope, { ...person.ref, ...dealMirrorFilters(fanoutArgs), target_prefix, limit: 1 }).total ?? 0;
        ofContact.total += escalated.candidates.filter((c) => c.source === f.vendor && c.record.target_id.startsWith(target_prefix)).length - copied;
      }
      const clamped = clampScopeSearchResult({ ...result, candidates: escalated.candidates }, limit);
      const augmented = augmentWithConfidenceShape(clamped, recencyKeyForDeal);
      return {
        ok: true,
        result: {
          ...augmented,
          crm_freshness: escalated.crm_freshness,
          // D-206 — the COMPLETE number of deals referencing this contact, across every
          // bound CRM. `candidates` is a bounded PAGE; this is the true size, so a
          // truncated page can never be mistaken for the whole set.
          ...(contact !== undefined ? { total: ofContact.total } : {}),
        },
      };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// account.search — D-190 fan-out across HubSpot companies + Salesforce
// accounts + Pipedrive organizations (every `crm_alias:'account'` entity)
// ────────────────────────────────────────────────────────────────

/** D-190 — project a platform-reference account meta snapshot into the unified
 *  `ChatAccountCandidate`. HubSpot company / Salesforce account / Pipedrive
 *  organization converge on `name` / `domain` / `industry` / `owner` /
 *  `num_employees` / `annual_revenue` per `CONNECTION_VENDOR_ENTITIES`; reads
 *  defensively (meta is open-vocabulary). Name falls back to `target_id` for
 *  display only — `matchesAccount` never searches the fallback. */
const projectPlatformAccount = (
  target_id: string,
  meta: Record<string, unknown>,
): ChatAccountCandidate => {
  const name = isString(meta['name']) ? meta['name'] : target_id;
  const candidate: ChatAccountCandidate = { name, target_id };
  if (isString(meta['domain'])) candidate.domain = meta['domain'];
  if (isString(meta['industry'])) candidate.industry = meta['industry'];
  if (isString(meta['owner'])) candidate.owner = meta['owner'];
  if (isNumber(meta['num_employees'])) candidate.num_employees = meta['num_employees'];
  if (isNumber(meta['annual_revenue'])) candidate.annual_revenue = meta['annual_revenue'];
  return markEntity(candidate, 'account');
};

/** D-190 — platform-mirror account source factory. GENERIC over vendor
 *  (`source_id` = any bound CRM vendor declaring a `crm_alias:'account'` entity;
 *  `scope` its `connection.api.<vendor>.<entity>` mirror scope). Reads the
 *  dedicated CRM record mirror so EVERY account surfaces, not just AI-enriched
 *  ones. Unlike contact, accounts are NOT identifier-gated — a bare account.search
 *  lists accounts (like deal.search); `query` (name substring) + `domain` (exact,
 *  case-insensitive) push down into the SAME mirror SQL. */
const buildPlatformAccountSource = (
  deps: ChatToolHandlerDeps,
  source_id: string,
  scope: EnrichmentScope,
): ScopeSearchSource<ScopeSearchArgs, ChatAccountCandidate> => ({
  id: source_id,
  query: async (args) => {
    const store = deps.getCrmRecordMirror?.();
    if (!store) return [];
    const score = scoreForLookupKind(lookupKindForArgs(args));
    const rows = store.list(scope, {
      ...(args.query ? { name_contains: args.query } : {}),
      ...(args.domain ? { domain_exact: args.domain } : {}),
      limit: args.limit,
    });
    return rows.map((r) => ({
      record: projectPlatformAccount(
        r.target_id,
        r.meta as unknown as Record<string, unknown>,
      ),
      score,
    }));
  },
});

/** Local re-filter of a LIVE-fetched account — matches the RAW projected `meta`
 *  (mirrors `buildPlatformAccountSource`'s mirror SQL EXACTLY): name substring
 *  (case-insensitive, NO `target_id` fallback) + `domain` exact (case-insensitive
 *  `LOWER(...)=LOWER(...)`). No identifier gate — a no-filter account search lists
 *  everything, so empty args match `true` (parity with `matchesDeal`). */
const matchesAccount = (
  meta: Record<string, unknown>,
  args: { query?: string; domain?: string },
): boolean => {
  const name = meta['name'];
  if (args.query !== undefined
    && !(isString(name) && name.toLowerCase().includes(args.query.toLowerCase()))) return false;
  const domain = meta['domain'];
  if (args.domain !== undefined
    && !(isString(domain) && domain.toLowerCase() === args.domain.toLowerCase())) return false;
  return true;
};

const createAccountSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const limit = clampLimit(args.limit);
    const query = typeof args.query === 'string' && args.query.length ? args.query : undefined;
    const domain = typeof args.domain === 'string' && args.domain.length ? args.domain : undefined;
    const fanoutArgs: ScopeSearchArgs = {
      limit,
      ...(query ? { query } : {}),
      ...(domain ? { domain } : {}),
    };
    // GENERIC cross-vendor fan-out (parity with deal.search): one mirror source
    // per BOUND CRM connection whose vendor declares a `crm_alias:'account'`
    // entity (built-in hb/sf/pd OR a pack-declared CRM), enumerated from the live
    // vendor registry — no hardcoded vendor list. No `local` source: there's no
    // `data.account` warehouse (the per-vendor mirror scopes ARE the account lens).
    const sources: ReadonlyArray<
      ScopeSearchSource<ScopeSearchArgs, ChatAccountCandidate>
    > = (deps.getBoundCrmMirrorSources?.('account') ?? []).map((s) =>
      buildPlatformAccountSource(deps, s.source_id, s.scope),
    );
    try {
      const result = await runScopeSearchFanout(fanoutArgs, sources);
      // S3 — live-escalate stale / narrow-miss connections (cold covered by stale).
      const freshness = deps.getCrmConnectionFreshness?.('account') ?? [];
      const escalated = await applyCrmLiveEscalation(deps, ctx, result, freshness, {
        narrowLookup: query !== undefined || domain !== undefined,
        now: Date.now(),
        score: scoreForLookupKind(lookupKindForArgs(fanoutArgs)),
        project: projectPlatformAccount,
        matches: (m) => matchesAccount(m, { query, domain }),
      });
      const clamped = clampScopeSearchResult({ ...result, candidates: escalated.candidates }, limit);
      const augmented = augmentWithConfidenceShape(clamped, recencyKeyForAccount);
      return { ok: true, result: { ...augmented, crm_freshness: escalated.crm_freshness } };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// enrichment.search
// ────────────────────────────────────────────────────────────────

const createEnrichmentSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const store = deps.getEnrichmentStore();
    if (!store) return executionError('enrichment store unavailable');
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const topic = typeof args.topic === 'string' ? args.topic : undefined;
    if (!topic) {
      // Substrate-support — a MISSING `topic` returns a GUIDED EMPTY result
      // (ok:true), NOT `invalid_args`. enrichment.search keys its read on a
      // topic, but answering a topic-less call with an error makes a tool-
      // looping agent RETRY blindly until the turn times out — observed live:
      // a capable model (qwen3.7-plus) loops on an abstract "what enrichment
      // do you have?" query; an inferior / local model fares worse (the
      // mission targets "any reasoning AI, incl. local"). Mirrors
      // memory.search, which never errors on a missing optional arg, and the
      // `wrapRecipeRunResult` precedent above (a failure shape "a model reads
      // as a silent failure → re-sends → loops"). The agent gets a usable
      // empty result + a hint to supply a topic (or fall through to a raw-
      // record search) and answers in one more turn. An UNKNOWN topic already
      // returns [] (the store's `list` guards with `isEnrichmentTopic`), so a
      // guessed topic doesn't loop either. See internal benchmarks
      // tasks/76-routing-enrichment-live.json.
      return {
        ok: true,
        result: {
          enrichments: [],
          hint:
            'enrichment.search needs a specific `topic` (a pre-computed-fact name, ' +
            'e.g. deal_health_score or engagement_velocity) — none was supplied, so ' +
            'nothing was searched. Re-call with a topic, ask the user which pre-computed ' +
            'fact they want, or use contact/mail/calendar/deal.search for raw records.',
        },
      };
    }
    // D-137 Trio #D Codex P1 fold — when dispatched over the MCP wire
    // (external AI agent), reject reads on topics declared
    // `mcp_exposed: 'private'` (registry default or per-pair user
    // override). Mirrors the legacy `enrichment-list` ingredient's
    // gate at `enrichment-handler.ts:175-187` so the read envelope is
    // identical across both MCP entry paths. Internal-channel
    // dispatches (Mary's own chat agent) skip the gate — user-
    // permissive by construction.
    const mcpRejection = mcpPrivateRejection(
      ctx,
      topic,
      deps.getReadGrantResolver?.(),
    );
    if (mcpRejection) return mcpRejection;
    const limit = clampLimit(args.limit);
    const scope =
      typeof args.scope === 'string' ? (args.scope as never) : undefined;
    const targetId =
      typeof args.target_id === 'string' ? args.target_id : undefined;
    try {
      const rows = store.list({
        topic,
        ...(scope ? { scope } : {}),
        ...(targetId ? { target_id: targetId } : {}),
        limit,
      });
      return { ok: true, result: { enrichments: rows } };
    } catch (e) {
      return executionError(errMessage(e));
    }
  };

// ────────────────────────────────────────────────────────────────
// recipe.run + Tier 2 dispatch (shared executor path)
// ────────────────────────────────────────────────────────────────

/** Validate + project a Tier-1 / Tier-2 args bundle into the shape
 *  `handleExecute` expects. `recipe_id_override` lets the Tier 2 path
 *  inject the slug parsed out of `<publisher>/<recipe_id>` rather than
 *  trust the AI to re-state it in args (the main turn already knows
 *  the tool name; making it re-state the slug invites drift).
 *
 *  Codex review P1 fold (2026-05-12) — when `recipeIdOverride` is set
 *  (Tier 2 path), `args.recipe` (inline definition) is dropped. The
 *  registered Tier 2 tool name pins ONE installed recipe whose
 *  manifest already passed the kind-gate + filter-tools selection;
 *  allowing the AI to substitute an inline definition would let it
 *  execute arbitrary recipes under the umbrella of a kind-gated tool
 *  name (`handleExecute` resolves inline `recipe` BEFORE `recipe_id`).
 *  The Tier 1 `recipe.run` path keeps both — that surface is the
 *  AI's escape hatch for ad-hoc recipes per § A.11.
 *
 *  D-153 P2.C — takes the dispatch `ctx` directly (not just
 *  `trigger_source`) so the producer-resolved `execution_source` +
 *  `contract_snapshot` thread onto the `ExecuteRequest`. The
 *  execute-handler's policy gate fires whenever `ctx.execution_source`
 *  is set AND `execution_source.channel` is in any of the gated sets
 *  (`POLICY_GATED_SYSTEM_CHANNELS`, `POLICY_GATED_USER_CHANNELS`,
 *  `POLICY_GATED_CONTRACT_CHANNELS`). Two producers thread the ctx
 *  through `buildExecuteRequest` today: the chat orchestrator's
 *  `buildInternalDispatchCtx` (chat user_self, no `contract_snapshot`)
 *  and the mcp wire's `handleToolCall` (mcp contracted_user, both
 *  fields). Producers that haven't been wired yet leave both undefined,
 *  and the request flows through without gating. `trigger_source`
 *  derives from `ctx.channel` via `channelTriggerSource(ctx)`. */
const buildExecuteRequest = (
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  recipeIdOverride?: string,
  /** D-320 §3.5 — a Tier-2 call's flat args are the recipe's settings, so its
   *  `connections` (the run's choice of connection) is lifted out of them, unless
   *  the recipe declares a setting of that name: then it is that setting. */
  liftConnections = true,
): ExecuteRequest | string => {
  const recipeId =
    recipeIdOverride ??
    (typeof args.recipe_id === 'string' ? args.recipe_id : undefined);
  const inlineRecipe = recipeIdOverride === undefined ? args.recipe : undefined;
  if (!recipeId && !inlineRecipe) {
    return 'recipe_id or recipe is required';
  }
  if (
    recipeIdOverride !== undefined
    && (
      Object.prototype.hasOwnProperty.call(args, 'vault')
      || Object.prototype.hasOwnProperty.call(args, 'context')
    )
  ) {
    return 'Tier 2 recipe args cannot supply server-owned vault or execution context';
  }
  // 2026-11-22 (the owner: "go ahead") — and `recipe.run` takes no vault either. Its schema offered one as "per-run
  //   credential overrides", but the vault is server-owned, as Tier 2 says above, and credentials are the owner's
  //   connections: a model that took the offer put the owner's keys in its own arguments, which no shipped ingredient
  //   reads, and the run then lost what a caller's vault switches off (`request.vault === undefined` in execute).
  if (Object.prototype.hasOwnProperty.call(args, 'vault')) {
    return 'recipe.run takes no vault: the vault is server-owned, and credentials are the owner\'s connections, never arguments';
  }
  // Tier 2 (`recipeIdOverride` set) vs Tier 1 (`recipe.run`) read config
  // DIFFERENTLY, because their arg schemas differ. `deriveTier2ArgSchema`
  // (chat-catalog.ts) projects a Tier-2 recipe's `variables` as a FLAT arg
  // schema, so the model passes config values at the TOP LEVEL
  // (`{ to, body, … }`) — those args ARE the recipe config. The Tier-1
  // `recipe.run` umbrella instead documents the nested `{ recipe_id, config }`
  // envelope. Reading `args.config` on the Tier-2 path drops EVERY
  // model-supplied arg, running the recipe with empty config — a required
  // variable then resolves empty (e.g. a gated `mail-send` whose `to` is the
  // model's composed recipient executes, post-approval, with no recipient and
  // fails). So: Tier 2 → the flat args ARE the config; Tier 1 → the nested
  // `args.config` envelope.
  const tier2Connections = recipeIdOverride !== undefined
    && liftConnections
    && Object.prototype.hasOwnProperty.call(args, 'connections');
  const config =
    recipeIdOverride !== undefined
      ? (tier2Connections
          ? Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'connections'))
          : args)
      : args.config && typeof args.config === 'object' && !Array.isArray(args.config)
        ? (args.config as Record<string, unknown>)
        : undefined;
  // Checked in `handleExecute` (`readConnectionChoices`), which refuses a malformed
  // one in words the model can act on.
  const connections = recipeIdOverride !== undefined
    ? (tier2Connections ? args.connections : undefined)
    : args.connections;
  const context =
    args.context && typeof args.context === 'object' && !Array.isArray(args.context)
      ? (args.context as Record<string, unknown>)
      : undefined;
  return {
    ...(recipeId ? { recipe_id: recipeId } : {}),
    ...(inlineRecipe ? { recipe: inlineRecipe } : {}),
    ...(config ? { config } : {}),
    ...(context ? { context } : {}),
    ...(connections !== undefined ? { connections: connections as Record<string, string> } : {}),
    trigger_source: channelTriggerSource(ctx),
    ...(ctx.execution_source ? { execution_source: ctx.execution_source } : {}),
    ...(ctx.contract_snapshot ? { contract_snapshot: ctx.contract_snapshot } : {}),
    // The I-7 hop token rides beside the source (D-160 P3): a messenger
    // turn's recipe dispatch runs at the turn's ingest depth, so the
    // Gateway's loop ceiling sees re-entrant fires truthfully.
    ...(ctx.dispatch_depth !== undefined ? { dispatch_depth: ctx.dispatch_depth } : {}),
  };
};

/** D-337 slice L — a recipe that may ask the owner partway through is not run while a call of its
 *  turn waits for their answer (`recipeMayAsk`): `not_asked_yet`, as slice K answers a write or a
 *  pack action, and the model runs it once the conversation carries on. `null` ⇒ run it. */
const recipeNotAskedYet = (
  deps: ChatToolHandlerDeps,
  recipe: RecipeDefinition,
  ctx: ChatDispatchContext,
): ChatDispatchResult | null => {
  const waitingFor = askAfterWaiting(ctx.execution_source, ctx.turn_state);
  if (waitingFor === undefined || ctx.execution_source === undefined) return null;
  return recipeWouldAsk(deps, recipe, ctx.execution_source)
    ? { ok: false, reason: 'not_asked_yet', detail: notAskedYetMessage(waitingFor) }
    : null;
};

/** D-402 slice F3 (§7.4) — whether a recipe, run as `source`, would ask the owner: a step that asks
 *  every time, or one a pre-approval could stand in for with no standing "Always" held for this
 *  version. One the caller's "Always" covers runs without asking, so it is not held back. */
const recipeWouldAsk = (deps: ChatToolHandlerDeps, recipe: RecipeDefinition, source: ExecutionSource): boolean => {
  const lookups = recipeAskLookups(deps);
  const asks = classifyRecipeAsks(recipe, source, lookups);
  if (asks.some((ask) => ask.verdict === 'still')) return true;
  if (!asks.some((ask) => ask.verdict === 'ahead')) return false;
  // Ruling 17 — the "Always" must name the recipes it runs too, at their versions now, as the question reads it.
  return deps.standingPreapproval?.(recipe, source, nestedAskingVersions(asks, recipe, lookups.recipeOf)) !== true;
};

/** D-348 slice 5 — the key of the request the turn is part of, for a run it starts to carry. */
const chainRequestOption = (ctx: ChatDispatchContext): { chain_request_key?: string } => {
  const key = chainRequestKeyOf(ctx.turn_state);
  return key !== undefined ? { chain_request_key: key } : {};
};

/** D-348 slice 5 — and for a pack action it calls directly, with the call's name in the audit, as a
 *  chat write's (`<session>:<turn>:<tool>`). */
const chainRequestOfTurn = (
  ctx: ChatDispatchContext,
  toolName: string,
): { chainRequest?: { key_hash: string; request_id: string; audit_target: string } } => {
  const request = chainRequestOf(ctx.turn_state);
  return request !== undefined
    ? { chainRequest: { ...request, audit_target: `${ctx.session_id ?? ''}:${ctx.turn_id ?? ''}:${toolName}` } }
    : {};
};

/** D-177 §N.15.9 — a recipe call its round gathers (Q7): it runs past slice L while its round still
 *  takes its kind, and its hold, if it holds, is kept for the round's end (`defer_ask`). `undefined`
 *  when its round does not gather it. */
const roundGatherFor = (
  ctx: ChatDispatchContext,
  toolName: string,
  args: unknown,
): { readonly defer_ask: (hold: DeferredHold) => boolean } | undefined => {
  if (!gathersInRound(ctx.turn_state, ctx.execution_source, toolName, args)) return undefined;
  const call_key = gatherCallKey(toolName, args);
  if (!roundAccepts(ctx.turn_state, call_key)) return undefined;
  return { defer_ask: (hold) => deferToRound(ctx.turn_state, { ...hold, tool_name: toolName, call_key }) };
};

/** D-177 §N.15.9 — a run its round kept for its gathered approval says so (`run_held.gathered`):
 *  its ask goes out with the round's, so the round neither waits on it alone nor notes it twice.
 *  `onceAsked`: its result once the round's ask is out, told where the ask went, as the result of
 *  a call asked on its own is (D-329); the round's end reads it (`heldOnceAsked`). */
const markGathered = (
  result: ChatDispatchResult,
  ctx: ChatDispatchContext,
  onceAsked?: (approval_channels: readonly string[]) => ChatDispatchResult,
): ChatDispatchResult => {
  if (!(result.ok && result.run_held?.kind === 'approval' && keptForRound(ctx.turn_state, result.run_id))) return result;
  const gathered = (held: ChatDispatchResult): ChatDispatchResult =>
    held.ok && held.run_held?.kind === 'approval' ? { ...held, run_held: { kind: 'approval', gathered: true } } : held;
  if (onceAsked !== undefined && result.run_id !== undefined) {
    readsOnceAsked(ctx.turn_state, result.run_id, (approval_channels) => gathered(onceAsked(approval_channels)));
  }
  return gathered(result);
};

/** D-329 — a held run's chat result once its ask's channels are known, as `wrapRecipeRunResult`
 *  forms it when the run raised its own ask: the run's address kept, which the response carries
 *  out of sight and a copy of it drops. */
const heldRunOnceAsked = (wrapped: ChatDispatchResult, response: ExecuteResponse, conversation: unknown) =>
  (approval_channels: readonly string[]): ChatDispatchResult => {
    const told = wrapRecipeRunResult({ ...response, approval_channels: [...approval_channels] }, undefined, conversation);
    return told.ok && wrapped.ok ? { ...wrapped, result: told.result } : wrapped;
  };

/** What `recipeMayAsk` reads a recipe's steps against: their manifests, the packs' operations, the
 *  owner's rulings on them, and the vendor-neutral writes' targets. */
const recipeAskLookups = (deps: ChatToolHandlerDeps): RecipeAskLookups => {
  const getManifest = (slug: string) => deps.getExecutorConfig().manifests.get(slug);
  const packs = deps.scanInstalledPacks;
  const contracts = deps.getContractScan?.();
  return {
    getManifest,
    packOps: () => (packs !== undefined ? buildPackOpResolution(packs, getManifest) : new Map()),
    ...(contracts !== undefined
      ? { ownerRuling: (ingredient_id: string, operation_id: string) =>
          readOwnerOperationOverride({ scan: contracts, ingredient_id, operation_id }) }
      : {}),
    ...(deps.neutralWriteTargets !== undefined ? { neutralWriteTargets: deps.neutralWriteTargets } : {}),
    // D-402 slice F1 — a recipe one of its operations runs (D-232), read as its own steps.
    recipeOf: (recipe_id: string) => deps.getRecipeStore().get(recipe_id),
    // D-339 slice 12a — a Body's numbers, which the owner's chats on "Allow" read without asking.
    heldReadAllowed: (source: ExecutionSource, slug: string, operation_id: string) =>
      bodyNumbersAllowsRead(deps.bodyNumbers?.(), source, slug, operation_id),
  };
};

const createRecipeRunHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const execute = deps.getExecuteRecipe();
    if (!execute) return executionError('recipe executor unavailable');
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    // D-137 Trio #D Codex P1 fold — propagate channel to the execute
    // request so the engine's `gate_mcp_private` chain (enrichment
    // reads + timeline filter + redacted-blob path) gates correctly
    // when an external agent invokes `recipe.run` on an arbitrary
    // user recipe.
    //
    // D-153 P2.C — `buildExecuteRequest` now takes `ctx` directly so
    // it can also thread the mcp-wire-resolved `execution_source` +
    // `contract_snapshot` onto the request; the execute-handler's
    // policy gate fires when both are present.
    const req = buildExecuteRequest(args, ctx);
    if (typeof req === 'string') return invalidArgs(req);
    // Resolve `<publisher>/<recipe_id>` → bare recipe_id when the
    // store knows the bare form. Leaves inline `recipe` requests
    // alone (no recipe_id to resolve).
    if (req.recipe_id) {
      req.recipe_id = resolveRecipeId(req.recipe_id, deps.getRecipeStore());
    }
    if (ctx.channel === 'mcp_wire' && deps.preflightExternalRecipeDispatch) {
      const exposedRecipe = (req.recipe as RecipeDefinition | undefined)
        ?? (req.recipe_id ? deps.getRecipeStore().get(req.recipe_id) : null);
      if (exposedRecipe) {
        try {
          deps.preflightExternalRecipeDispatch(exposedRecipe);
        } catch (error) {
          return executionError(errMessage(error));
        }
      }
    }
    // D-337 slice L — not run while a call of this turn waits, when it may ask the owner, unless
    // its round gathers it (D-177 §N.15.9).
    const runRecipe = (req.recipe as RecipeDefinition | undefined)
      ?? (req.recipe_id ? deps.getRecipeStore().get(req.recipe_id) : null);
    const gather = roundGatherFor(ctx, 'recipe.run', args);
    if (runRecipe) {
      const notAsked = gather === undefined ? recipeNotAskedYet(deps, runRecipe, ctx) : null;
      if (notAsked !== null) return notAsked;
      // D-336 (spec §48–§49) — a CRM change given an id that is not a CRM record's, or a CRM
      // contact the user named only in part, is refused first.
      const refused = await crmChangeRefusal(deps, runRecipe, req, ctx, 'recipe.run');
      if (refused !== undefined) return refused;
    }
    try {
      // D-336 (spec §53) — and a contact the run finds itself is asked about at its change.
      const result = await execute(req, {
        record_change_check: crmContactChangeCheck(deps, ctx, 'recipe.run'),
        ...(gather !== undefined ? { defer_ask: gather.defer_ask } : {}),
        // D-348 slice 5 — the request this turn is part of, for the rule the owner accepted for it.
        ...chainRequestOption(ctx),
      });
      const wrapped = wrapRecipeRunResult(result, undefined, ctx.execution_source);
      return markGathered(wrapped, ctx, heldRunOnceAsked(wrapped, result, ctx.execution_source));
    } catch (e) {
      return refusalOf(e);
    }
  };

/** Parse a Tier 2 tool name (`<publisher>/<recipe_id>`) into its
 *  components. Returns null when the shape doesn't match — the
 *  dispatcher uses this null to bail out with `unknown_tool` style
 *  failure (mapped to invalid_args here since the registry already
 *  resolved it as a Tier 2 entry; arriving with a malformed name
 *  indicates a contract violation upstream, not an unknown tool). */
const parseTier2ToolName = (
  toolName: string,
): { publisher_id: string; recipe_id: string } | null => {
  const slash = toolName.indexOf('/');
  if (slash <= 0 || slash === toolName.length - 1) return null;
  return {
    publisher_id: toolName.slice(0, slash),
    recipe_id: toolName.slice(slash + 1),
  };
};

const dispatchTier2Once =
  (deps: ChatToolHandlerDeps): Tier2Handler =>
  async (toolName, raw, ctx) => {
    const parsed = parseTier2ToolName(toolName);
    if (!parsed) {
      return invalidArgs(
        `malformed Tier 2 tool name "${toolName}" — expected "<publisher>/<recipe_id>"`,
      );
    }
    const execute = deps.getExecuteRecipe();
    if (!execute) return executionError('recipe executor unavailable');
    const args = asObject(raw) ?? {};
    // Validate the recipe is actually installed (registry already
    // enumerated it; this catches uninstall-mid-turn races).
    const recipeStore = deps.getRecipeStore();
    const recipe = recipeStore.get(parsed.recipe_id);
    if (!recipe) {
      return executionError(
        `recipe "${parsed.recipe_id}" not found in store`,
      );
    }
    if (ctx.channel === 'mcp_wire' && deps.preflightExternalRecipeDispatch) {
      try {
        deps.preflightExternalRecipeDispatch(recipe);
      } catch (error) {
        return executionError(errMessage(error));
      }
    }
    // A date setting gets a date. The arg schema advertises `format: date` /
    // `date-time`, and until this only the contracted gateway checked it — the
    // owner's own chat handed the recipe whatever the model wrote.
    const dateIssue = recipeDateArgumentIssue(recipe, args);
    if (dateIssue !== null) return invalidArgs(dateIssue);
    // D-337 slice L — not run while a call of this turn waits, when it may ask the owner, unless
    // its round gathers it (D-177 §N.15.9).
    const gather = roundGatherFor(ctx, toolName, args);
    const notAsked = gather === undefined ? recipeNotAskedYet(deps, recipe, ctx) : null;
    if (notAsked !== null) return notAsked;
    // D-137 Trio #D Codex P1 fold — channel-aware trigger_source so
    // Tier 2 recipes invoked over MCP wire trip the same engine gates
    // as legacy `recued_runRecipe` would (the legacy path explicitly
    // sets `trigger_source: 'mcp'` at the `recued_runRecipe` switch
    // case — see `mcp-server.ts:617`).
    //
    // D-153 P2.C — `buildExecuteRequest` reads `execution_source` +
    // `contract_snapshot` straight off `ctx` so Tier 2 dispatches
    // reach the execute-handler's policy gate the same way Tier 1
    // `recipe.run` does.
    const req = buildExecuteRequest(
      args,
      ctx,
      parsed.recipe_id,
      !Object.prototype.hasOwnProperty.call(recipe.variables ?? {}, 'connections'),
    );
    if (typeof req === 'string') return invalidArgs(req);
    // D-336 (spec §48–§49) — a CRM change given an id that is not a CRM record's, or a CRM
    // contact the user named only in part, is refused first.
    const refused = await crmChangeRefusal(deps, recipe, req, ctx, toolName);
    if (refused !== undefined) return refused;
    try {
      // The tool the recipe was called by: a key's grant names it, and a run checks that the grant
      // it ran under still holds before each local write and when it resumes after an approval.
      // ⛔ Without it a contracted run (the LLM gateway's) was checked against `<metadata.author>/
      // <recipe_id>`, never the `kitchen/<recipe_id>` its key grants: a Kitchen-saved recipe's
      // calendar or other local write was refused (found driving D-337 ruling 4 live, 2026-11-02).
      const result = await execute(req, {
        entry_tool_name: toolName,
        // D-336 (spec §53) — and a contact the run finds itself is asked about at its change.
        record_change_check: crmContactChangeCheck(deps, ctx, toolName),
        ...(gather !== undefined ? { defer_ask: gather.defer_ask } : {}),
        ...chainRequestOption(ctx),
        // D-419 slice 3 — what a goal decides rests on what is so now, not on a read some minutes old.
        ...(goalWakeOf(ctx.execution_source) !== undefined ? { fresh_reads: true as const } : {}),
      });
      const wrapped = wrapRecipeRunResult(result, undefined, ctx.execution_source);
      return markGathered(wrapped, ctx, heldRunOnceAsked(wrapped, result, ctx.execution_source));
    } catch (e) {
      return (ctx.channel === 'internal_function_call' ? recipeWireArgumentRefusal(e, recipe) : undefined) ?? refusalOf(e);
    }
  };

/** D-335 slice AG — a Tier-2 call. One whose recipe runs beside the other calls of its round
 *  (`concurrency_safe`) and may ask the owner takes its turn among the round's calls that may: one
 *  at a time, and a call held for approval is noted as waiting before the next one in line looks,
 *  so that one is not asked (D-337), as when the round ran in order. */
export const createChatTier2Dispatch = (deps: ChatToolHandlerDeps): Tier2Handler => {
  const dispatchOnce = dispatchTier2Once(deps);
  return async (toolName, raw, ctx) => {
    const release = await askTurnFor(deps, toolName, raw, ctx);
    if (release === undefined) return dispatchOnce(toolName, raw, ctx);
    try {
      const result = await dispatchOnce(toolName, raw, ctx);
      // Once per held run (the turn notes it too); a run kept for its round's end waits with the
      // round's approval instead (D-177 §N.15.9).
      if (result.ok && result.run_held?.kind === 'approval' && result.run_held.gathered !== true) {
        noteWaitingInTurn(ctx.turn_state, toolName, result.run_id);
      }
      return result;
    } finally {
      release();
    }
  };
};

/** D-335 slice AG — the turns of a round's calls that may ask the owner, in its `turn_state`. */
const ASK_TURN = 'd335.ask_turn';
/** D-335 slice AG — the Browser Toolkit's ops a read recipe may run: its page opened first when no tab
 *  shows its address (slice AF), the only one of them that asks. */
const BROWSER_READ_OPS: ReadonlySet<string> = new Set(['core.dom.tabs', 'core.dom.open', 'core.dom.inspect', 'core.dom.wait',
  'core.dom.table', 'core.dom.screenshot', 'core.dom.scroll', 'core.ai.extract']);

/** D-335 slice AG — the call's turn among its round's calls that may ask, waited for: release it once
 *  the call is answered. Undefined when it takes none: a recipe that runs in order anyway, one that
 *  cannot ask, and a Browser Toolkit read that opens nothing (its page a handle) or asks nothing
 *  (the conversation's "Don't ask about browser actions" on). */
const askTurnFor = async (deps: ChatToolHandlerDeps, toolName: string, raw: unknown, ctx: ChatDispatchContext)
  : Promise<(() => void) | undefined> => {
  const parsed = parseTier2ToolName(toolName);
  const state = ctx.turn_state;
  if (parsed === null || state === undefined || ctx.execution_source === undefined) return undefined;
  const recipe = deps.getRecipeStore().get(parsed.recipe_id);
  if (recipe?.metadata?.concurrency_safe !== true) return undefined;
  if (!recipeWouldAsk(deps, recipe, ctx.execution_source)) return undefined;
  const ops = recipe.steps.flatMap((step) => (typeof (step as { op?: unknown }).op === 'string' ? [(step as { op: string }).op] : []));
  if (ops.length > 0 && ops.every((op) => BROWSER_READ_OPS.has(op))) {
    const page = asObject(raw)?.page;
    if (typeof page !== 'string' || !page.includes('://')) return undefined;
    if (ctx.session_id !== undefined && deps.browserRequestPassLive?.(ctx.session_id) === true) return undefined;
  }
  const before = (state.get(ASK_TURN) as Promise<void> | undefined) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  state.set(ASK_TURN, before.then(() => mine));
  await before;
  return release;
};

// ────────────────────────────────────────────────────────────────
// Tier 3 dispatch (`<connection_name>.<mcp_tool_name>`)
// ────────────────────────────────────────────────────────────────

/** ⛔⛔ D-228 slice 4 — THE TIER-3 DISPATCH IS GONE, and its absence is the
 *  point.
 *
 *  It resolved `<connection>.<tool>` against `tool_overrides` — the chat
 *  PRESENTATION store — and dispatched through the `connection-mcp-*` kernel
 *  slugs at whatever tier the owner had typed there. D-225 named that surface as
 *  the standing defect: one enrolled MCP tool was reachable from chat twice,
 *  through two different gates, so the owner's single decision about it was
 *  enforced by whichever one the model happened to pick.
 *
 *  🔑 The replacement was already live before this deletion: the tool's
 *  generated pack operation, in the catalog as `recued_op_*`, governed by the
 *  contract and dispatched by `createChatRawOpDispatch`. Slice 3 stood Tier-3
 *  down per tool as packs covered them; this removes what was left.
 *
 *  ⚠ `Tier3Handler` still exists in the registry's vocabulary and this file no
 *  longer supplies one. That is deliberate — see `buildChatToolRegistryInputs`. */

// ────────────────────────────────────────────────────────────────
// work.search / work.read — D-192 read-resolution consumers. Thin
// adapters over the neutral core (`work-entity-read-tools.ts`). Read
// authority is the contract: `core.work-entity.read` (owner-on /
// door-off) ∧ the `data.<kind>` collection grant, both applied here.
// The former per-channel exposure axis (`mcp_wire` → `mcp_exposed`-
// filtered, owner chat → ungated) is GONE with the flag itself
// (D-187 Sources half); both channels resolve the same two grants.
// ────────────────────────────────────────────────────────────────

/** The `core.work-entity.read` grant op governing the Tier-1 work READ tools. */
export const WORK_ENTITY_READ_OP_ID = 'core.work-entity.read';

/** Admit a `work.search` / `work.read` dispatch on the governing contract's
 *  `core.work-entity.read` grant. A verbatim sibling of `admitMemoryRead` —
 *  same actors, same fail-closed posture, same owner-permissive resolution:
 *  owner chat arrives `(chat, user_self)` with NO `contract_id`, so the op
 *  author-default admits it; a door arrives `(mcp, contracted_user)` with one
 *  and needs the explicit grant (`OWNER_DEFAULT_ONLY_GRANT_ENTRIES`).
 *
 *  Fails closed on an absent gate or source. ⚠ That is SAFE for owner chat only
 *  because `buildInternalDispatchCtx` always populates `execution_source`
 *  (falling back to `buildChatExecutionSource` → `user_self`) — the
 *  `ChatDispatchContext.execution_source` doc's "undefined on
 *  internal_function_call today" is STALE. If that fallback is ever removed,
 *  owner chat silently loses its work reads through this predicate. */
const admitWorkEntityRead = (
  gate: AiToolGrantGate | undefined,
  source: ExecutionSource | undefined,
): boolean =>
  gate !== undefined
  && source !== undefined
  && isAiToolPrincipal(gate, source)
  && gate.isOpGranted(source, WORK_ENTITY_READ_OP_ID);

/** The per-kind create op the `work.create` tool gates on. Keyed by kind rather
 *  than one umbrella op so the grant the owner sees in Contracts is the same
 *  vocabulary the kernel and the recipes already use
 *  (`core.work-entity.task.create`), and so granting "may add notes" to a door
 *  never also grants "may add commitments". */
export const WORK_ENTITY_CREATE_OP_ID: Readonly<Record<WorkCreateKind, string>> = {
  task: 'core.work-entity.task.create',
  note: 'core.work-entity.note.create',
  commitment: 'core.work-entity.commitment.create',
  project: 'core.work-entity.project.create',
};
/** D-325 — `work.create` of an `asset` (2026-10-24), `work.type`, which describes a
 *  type for that create, and `work.update` of one (2026-10-25). An asset is kept apart
 *  from `WorkCreateKind` because it takes its own arguments, on its own path in both
 *  tools (`createAssetFromChat`, `updateAssetFromChat`). */
export const ASSET_CREATE_OP_ID = 'core.work-entity.asset.create';
export const ASSET_UPDATE_OP_ID = 'core.work-entity.asset.update';

/** Mirrors {@link admitWorkEntityRead} on the write side — same shape, same
 *  fail-closed posture, different op. The tool is `classification: 'unknown'`
 *  (it bypasses P3 plan-approval by design, see the note in `chat.ts`), so THIS
 *  is the enforcement boundary and nothing else stands behind it. */
const admitWorkEntityCreate = (
  gate: AiToolGrantGate | undefined,
  source: ExecutionSource | undefined,
  kind: WorkCreateKind | 'asset',
): boolean =>
  gate !== undefined
  && source !== undefined
  && isAiToolPrincipal(gate, source)
  && gate.isOpGranted(source, workEntityCreateOp(kind));

/** The switch adding a `kind` needs. */
const workEntityCreateOp = (kind: WorkCreateKind | 'asset'): string =>
  kind === 'asset' ? ASSET_CREATE_OP_ID : WORK_ENTITY_CREATE_OP_ID[kind];

/** The narrow slice of `KernelDispatchers` the two calendar write tools need.
 *  Declared here rather than importing the whole dispatcher bag so the chat
 *  layer states exactly what it reaches for. */
export interface CalendarWriteDeps {
  readonly calendarCreate: (input: {
    slug: string;
    calendar_id: string;
    event: Record<string, unknown>;
  }) => Promise<{ source_id: string; ical_uid: string }>;
  readonly calendarUpdate: (input: {
    slug: string;
    source_id: string;
    patch: Record<string, unknown>;
  }) => Promise<{ source_id: string; deleted?: true }>;
  /** D-329 — what each write checks before it calls the calendar, asked before the owner
   *  is: it throws that write's own refusal. Absent ⇒ the arguments' checks alone. */
  readonly checkCalendarCreate?: (input: { slug: string }) => void;
  readonly checkCalendarUpdate?: (input: {
    slug: string;
    source_id: string;
    patch: Record<string, unknown>;
  }) => void | CalendarUpdateCheck;
  /** D-336 (spec §48) — the calendar on an account a create naming none goes on: its main
   *  one, or its only writable one; throws the refusal. Absent ⇒ the local calendar's. */
  readonly defaultCalendar?: (input: { slug: string }) => Promise<string>;
  /** 2026-12-23 — a repeating event, saved as the owner's New event form saves one. Absent ⇒ it is refused. */
  readonly repeating?: OwnerRepeatingEvents;
  /** 2026-12-23 — what is on the calendars, or booked, at given times. Absent ⇒ an approval says nothing of it. */
  readonly clashes?: (input: CalendarClashRequest) => readonly CalendarClash[];
  /** 2026-12-24 — the alert of a repeating event of Recued's own calendar on a date and every later one. Absent ⇒ it is refused. */
  readonly seriesAlerts?: OwnerSeriesAlerts;
  /** 2026-12-24 — Recued's alert before every event with a time (`CalendarDispatcherDeps.usualAlertMinutes`). */
  readonly usualAlertMinutes?: CalendarDispatcherDeps['usualAlertMinutes'];
}

export const WORK_ENTITY_UPDATE_OP_ID: Readonly<Record<WorkCreateKind, string>> = {
  task: 'core.work-entity.task.update',
  note: 'core.work-entity.note.update',
  commitment: 'core.work-entity.commitment.update',
  project: 'core.work-entity.project.update',
};

/** ⛔ `done` HAS ITS OWN OP AND ITS OWN DISPATCHER, and that is a substrate
 *  decision this tool must respect rather than paper over. `work-entities.ts`
 *  states it: *"`state` never auto-flips `done`: `done` stays the single
 *  completion bit (mark-done dispatcher + `completed` reactive events)"*.
 *  `handleWorkEntityUpsert` does not carry a `done` field AT ALL — routing a
 *  completion through it would silently drop the claim. */
export const TASK_MARK_DONE_OP_ID = 'core.work-entity.task.mark-done';
export const COMMITMENT_FULFILL_OP_ID = 'core.work-entity.commitment.fulfill';
export const COMMITMENT_CANCEL_OP_ID = 'core.work-entity.commitment.cancel';

/** D-343 slice 1 — a commitment kept (`done: true`, `done_on` for a day before today) or
 *  cancelled (`state: "cancelled"`) from the chat, on its own as a task is ticked off. A due
 *  item stands for a commitment, so this closes it too. The owner's approved close is their
 *  own completion, as their Done in Today is: a due item's clock then runs from the day it
 *  was done, where a close nobody vouches for asks the owner for that day. */
const closeCommitmentFromChat = async (
  deps: ChatToolHandlerDeps,
  crud: WorkEntityCrudRpcDeps,
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  id: string,
  check: boolean,
): Promise<ChatDispatchResult> => {
  const other = Object.keys(args).filter((name) => !['kind', 'id', 'done', 'done_on', 'state'].includes(name) && args[name] !== undefined);
  if (other.length > 0) {
    return invalidArgs(`work.update: send a commitment's close on its own, without ${other.map((name) => `\`${name}\``).join(', ')}: closing it and changing it are separate changes`);
  }
  const cancels = args.state !== undefined;
  if (cancels && (typeof args.state !== 'string' || args.state.trim() !== 'cancelled')) {
    return invalidArgs('work.update: a commitment\'s only `state` is `cancelled`, for one no longer needed; `done: true` marks it kept');
  }
  if (args.done !== undefined && typeof args.done !== 'boolean') {
    return invalidArgs('work.update: `done` is `true` for a commitment that was kept, or `false` to open a closed one again');
  }
  if (cancels && args.done !== undefined) return invalidArgs('work.update: send `done: true` or `state: "cancelled"`, not both');
  if (args.done_on !== undefined && args.done !== true) return invalidArgs('work.update: `done_on` goes with `done: true`');
  if (args.done === false) return reopenCommitmentFromChat(deps, crud, ctx, id, check);
  const now = deps.now?.() ?? Date.now();
  const at = args.done_on === undefined ? now
    : typeof args.done_on === 'string' && args.done_on.trim().length === 10 ? assetReadingTime(args.done_on, now, ctx.time_zone) : null;
  if (at === null) return invalidArgs('work.update: `done_on` is the day it was done, as YYYY-MM-DD, and not after today');
  const to = cancels ? 'cancelled' : 'fulfilled';
  const commitmentOp = to === 'fulfilled' ? COMMITMENT_FULFILL_OP_ID : COMMITMENT_CANCEL_OP_ID;
  if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, commitmentOp)) {
    return neededSwitchOff('work.update', commitmentOp, ctx.execution_source);
  }
  let current: Commitment;
  try { current = crud.dispatchers.commitmentById(id); } catch (e) { return invalidArgs(`work.update: ${e instanceof Error ? e.message : String(e)}`); }
  const closed: ChatDispatchResult = { ok: true, result: { updated: true, kind: 'commitment', id, ...(to === 'fulfilled' ? { done: true } : { cancelled: true }) } };
  // A card approved after the same close landed (Today's Done, or another card) has nothing left
  // to do, and succeeds, as the app's close does. Asked about first, it is refused below.
  if (!check && current.lifecycle_state === to) return closed;
  const refused = (e: unknown): ChatDispatchResult | null => {
    if (e instanceof RenewalDateRequiredError && e.renewal) {
      // Its new date closes it. The chat may enter one only an AI set; the owner's is theirs.
      // ⚠ Said as `assetHeldText` says it: only the owner's own chat is told "the user set it".
      const setBy = crud.store.readAsset(e.renewal.asset_id)?.field_sources[`dates.${e.renewal.field}`]?.kind;
      // An AI write the owner approves is theirs (D-343 ruling 16), so their own chat may enter it.
      const aiMay = ownersCall(ctx) || setBy === undefined || ASSET_SOURCE_RANKS[setBy] <= ASSET_SOURCE_RANKS.extracted;
      const toOwner = ctx.execution_source === undefined || ctx.execution_source.actor === 'user_self';
      const named = `${e.renewal.asset_name}'s \`${e.renewal.field}\``;
      return invalidArgs(`work.update: “${current.statement}” closes once its new date is entered: `
        + (aiMay ? `change \`${e.renewal.field}\` on ${e.renewal.asset_name} (kind \`asset\`, id \`${e.renewal.asset_id}\`) with work.update`
          : toOwner ? `the user set ${named} themselves, so tell them to enter the new date under Yours → Due`
            : `the owner set ${named} themselves, so tell the user the owner enters the new date under Yours → Due`));
    }
    if (e instanceof CommitmentLifecycleError) {
      const said = e.from === 'fulfilled' ? 'is already kept' : e.from === 'cancelled' ? 'was cancelled'
        : e.from === 'expired' ? 'lapsed on its date and stays closed' : `cannot be ${to === 'fulfilled' ? 'kept' : 'cancelled'} now`;
      return invalidArgs(`work.update: “${current.statement}” ${said}`);
    }
    return null;
  };
  try { crud.dispatchers.commitmentCloseCheck({ commitment: current, to }); } catch (e) {
    const words = refused(e); if (words) return words; throw e;
  }
  // D-343 slice 1 — a condition's reminder is kept by clearing the condition, which records it on
  // the thing and closes the reminder kept. Live, the model kept "Replace alarm battery" and left
  // the alarm saying its battery was low. Only the owner's own chat records the condition.
  const condition = to === 'fulfilled' && ownersCall(ctx) ? crud.dispatchers.commitmentCondition(current) : null;
  if (condition) {
    return invalidArgs(`work.update: “${current.statement}” closes once \`${condition.field}\` is clear: send work.update with kind \`asset\`, `
      + `id \`${condition.asset_id}\` and conditions {"${condition.field}": "clear"}, which records it on ${condition.asset_name} and keeps the reminder`);
  }
  if (current.pending_write) return invalidArgs(`work.update: a change to “${current.statement}” is waiting for its source to confirm it`);
  if (!commitmentSourceConfirmsClose(crud.store, current)) {
    return invalidArgs(`work.update: “${current.statement}” comes from a source that closes it there, not here`);
  }
  if (check) return WOULD_RUN;
  const ownersOwn = ownerApproved(ctx);
  try {
    await withCommitmentMutation(crud.store, current.id, async () => {
      // Re-read in the lock: a close from Today may have landed while this queued.
      if (crud.store.readCommitment(current.id)?.lifecycle_state === to) return;
      if (to === 'cancelled') await crud.dispatchers.commitmentCancel({ id: current.id, cancelled_at: at });
      else await (ownersOwn ? crud.dispatchers.ownerCommitmentFulfill : crud.dispatchers.commitmentFulfill)({ id: current.id, fulfilled_at: at });
    });
  } catch (e) {
    const words = refused(e); if (words) return words;
    return executionError(`work.update failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return closed;
};

/** 2026-12-24 (D-343 §10.63; the owner: "can the wrong be corrected if user tells model after the wrong") — a commitment closed
 *  by mistake, open again as it was (`done: false`), a thing's reminder with its thing's date put back: one yes, where a wrong
 *  "paid" stayed closed for good. On the owner's own yes only, under the switch that closes one. A reminder its thing has
 *  moved on from is refused before they are asked, saying what brings it back.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const reopenCommitmentFromChat = async (deps: ChatToolHandlerDeps, crud: WorkEntityCrudRpcDeps, ctx: ChatDispatchContext, id: string, check: boolean): Promise<ChatDispatchResult> => {
  if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, COMMITMENT_FULFILL_OP_ID)) {
    return neededSwitchOff('work.update', COMMITMENT_FULFILL_OP_ID, ctx.execution_source);
  }
  let current: Commitment;
  try { current = crud.dispatchers.commitmentById(id); } catch (e) { return invalidArgs(`work.update: ${e instanceof Error ? e.message : String(e)}`); }
  const name = `“${current.statement}”`;
  const opened: ChatDispatchResult = { ok: true, result: { updated: true, kind: 'commitment', id, done: false } };
  if (current.lifecycle_state === 'pending') return check ? invalidArgs(`work.update: ${name} is still open, so nothing would change`) : opened;
  if (check ? !ownersCall(ctx) : !ownerApproved(ctx)) {
    return invalidArgs(`work.update: only the user opens a closed commitment again, with their own yes, and this conversation's approvals are its own`);
  }
  if (!commitmentSourceConfirmsClose(crud.store, current) || current.source_id !== RECUED_BUILTIN_SOURCE_ID('commitment')) {
    return invalidArgs(`work.update: ${name} comes from a source that opens it again there, not here`);
  }
  const refused = (e: unknown): ChatDispatchResult | null => {
    if (!(e instanceof CommitmentLifecycleError)) return null;
    if (!(e instanceof ReminderStaysClosedError)) return invalidArgs(`work.update: ${name} ${e.from === 'expired' ? 'lapsed on its date and stays closed' : 'cannot be opened again now'}`);
    if (e.why === 'lapsed') return invalidArgs(`work.update: ${name} was only for its day, which has passed, so it stays closed`);
    const { asset_name = '', asset_id, field, kind, on } = e.thing ?? {};
    if (e.why === 'gone') return invalidArgs(`work.update: ${name} was a reminder of ${asset_name === '' ? 'something' : `${asset_name}, which is`} no longer in use, so it stays closed`);
    if (e.why === 'off') return invalidArgs(`work.update: ${name} was a reminder of ${asset_name} that is now off, so it stays closed; the user turns it on in Yours`);
    const change = kind === 'condition' ? `conditions {"${field!}": "present"}` : on !== undefined ? `dates {"${field!}": "${on}"}` : undefined;
    return invalidArgs(`work.update: the ${field === undefined ? 'date' : `\`${field}\``} of ${asset_name} has changed since ${name} was closed, so it stays closed`
      + (change === undefined ? '' : `. If that change was wrong, take it back and its reminder returns: send work.update with kind \`asset\`, id \`${asset_id!}\` and ${change}`));
  };
  try {
    if (check) { crud.dispatchers.commitmentReopenCheck(current); return WOULD_RUN; }
    await withCommitmentMutation(crud.store, current.id, async () => {
      // Re-read in the lock, as the close does.
      if (crud.store.readCommitment(current.id)?.lifecycle_state !== 'pending') await crud.dispatchers.ownerCommitmentReopen({ id: current.id });
    });
  } catch (e) {
    const words = refused(e); if (words) return words;
    return executionError(`work.update failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return opened;
};

export const BOOKING_UPDATE_OP_ID = 'core.work-entity.booking.update';
/** How a booking went, or that it is on: what the chat may set. `pending` is a pack's or the
 *  owner's own step before a booking is confirmed, and the chat never goes back to it. */
const BOOKING_CHAT_STATES: readonly BookingLifecycleState[] = ['completed', 'no_show', 'cancelled', 'confirmed'];
/** A booking's time as the model names it: an ISO 8601 date-time with its offset, one instant.
 *  A day, epoch ms, or a time with no offset names none. */
const bookingTime = (value: unknown): number | null =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(value.trim()) ? unambiguousDateMs(value) : null;

/** D-343 slice 1 (ruling 14) — the chat changes a booking as the owner's booking dialog does:
 *  how it went (`state`), its time (`starts_at`, then `ends_at` or its kept length) or its
 *  title. Nothing here tells a booking's visitor, as the dialog does not; a booking made from
 *  the reception page has one, so its result says they were not told and how to tell them: the
 *  reception pack's "Tell a booking's visitor about a change", whose send asks the owner. */
const updateBookingFromChat = async (
  deps: ChatToolHandlerDeps,
  crud: WorkEntityCrudRpcDeps,
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  check: boolean,
): Promise<ChatDispatchResult> => {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (id.length === 0) return invalidArgs('work.update requires the id of the row to change');
  const other = Object.keys(args).filter((name) => !['kind', 'id', 'state', 'starts_at', 'ends_at', 'title'].includes(name) && args[name] !== undefined);
  if (other.length > 0) {
    return invalidArgs(`work.update: a booking takes \`state\`, \`starts_at\`, \`ends_at\` and \`title\`, not ${other.map((name) => `\`${name}\``).join(', ')}`
      + (other.includes('done') ? '; how it went is its `state`, `completed` or `no_show`' : ''));
  }
  const patch: { lifecycle_state?: BookingLifecycleState; slot_start_at?: number; slot_end_at?: number; title?: string } = {};
  const fields: string[] = [];
  if (args.state !== undefined) {
    const state = typeof args.state === 'string' ? args.state.trim() : '';
    if (!(BOOKING_CHAT_STATES as readonly string[]).includes(state)) {
      return invalidArgs("work.update: a booking's `state` is `completed`, `no_show`, `cancelled` or `confirmed`");
    }
    patch.lifecycle_state = state as BookingLifecycleState;
    fields.push('state');
  }
  if (args.title !== undefined) {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (title.length === 0 || title.length > BOOKING_TITLE_MAX) {
      return invalidArgs(`work.update: a booking's \`title\` is what was booked, at most ${BOOKING_TITLE_MAX} characters`);
    }
    patch.title = title;
    fields.push('title');
  }
  if (args.ends_at !== undefined && args.starts_at === undefined) return invalidArgs('work.update: send `ends_at` with `starts_at`, its new start');
  let booking: Booking;
  try { booking = crud.dispatchers.bookingById(id); } catch (e) { return invalidArgs(`work.update: ${e instanceof Error ? e.message : String(e)}`); }
  if (args.starts_at !== undefined) {
    const start = bookingTime(args.starts_at);
    if (start === null) return invalidArgs('work.update: `starts_at` is a time with its offset, such as 2026-11-12T10:00+01:00');
    let end: number | null;
    if (args.ends_at !== undefined) {
      end = bookingTime(args.ends_at);
      if (end === null) return invalidArgs('work.update: `ends_at` is a time with its offset, such as 2026-11-12T11:00+01:00');
      fields.push('starts_at', 'ends_at');
    } else if (booking.slot_start_at !== undefined && booking.slot_end_at !== undefined) {
      end = start + (booking.slot_end_at - booking.slot_start_at);
      fields.push('starts_at');
    } else {
      return invalidArgs(`work.update: “${booking.title}” has no time yet, so send \`ends_at\` with \`starts_at\``);
    }
    if (end <= start) return invalidArgs('work.update: `ends_at` is after `starts_at`');
    patch.slot_start_at = start;
    patch.slot_end_at = end;
  }
  if (fields.length === 0) return invalidArgs("work.update: send a booking's new `state`, `starts_at` or `title`");
  if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, BOOKING_UPDATE_OP_ID)) {
    return neededSwitchOff('work.update', BOOKING_UPDATE_OP_ID, ctx.execution_source);
  }
  const changes = (patch.lifecycle_state !== undefined && patch.lifecycle_state !== booking.lifecycle_state)
    || (patch.title !== undefined && patch.title !== booking.title)
    || (patch.slot_start_at !== undefined && (patch.slot_start_at !== booking.slot_start_at || patch.slot_end_at !== booking.slot_end_at));
  if (!changes) return invalidArgs(`work.update: “${booking.title}” already says that, so nothing would change`);
  if (check) return WOULD_RUN;
  try {
    await crud.dispatchers.bookingUpdate({ id: booking.id, ...patch });
  } catch (e) {
    return executionError(`work.update failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const visitorNotTold = booking.reception_record_id !== undefined
    && (patch.slot_start_at !== undefined || (patch.lifecycle_state === 'cancelled' && booking.lifecycle_state !== 'cancelled'));
  return { ok: true, result: { updated: true, kind: 'booking', id, fields,
    ...(visitorNotTold ? { note: 'Its visitor booked it through the user\'s reception page and has not been told. Say so, and ask '
      + 'the user whether to tell them. If they want to, call "tools.search" for "tell a booking\'s visitor about a change" and run '
      + 'it with this booking\'s id and a short message for the visitor; it asks the user before it sends.' } : {}) } };
};

/** D-343 slice 1 — the occasions made in Yours, as the chat changes them: read, and saved as Yours'
 *  "Save occasion" saves them (`yours.command`), which pins one a contact or calendar made and
 *  moves its clocks. */
export interface ChatOccasions {
  read(id: string): Occasion | null;
  save(input: OccasionInput, owner: ExecutionSource): Promise<unknown>;
  /** D-407 slice 1 — every occasion, for `work.search`. Absent ⇒ the chat finds none that way. */
  list?(): Occasion[];
  /** D-407 slice 1 — a place by the name the user said, as Yours keeps one (`where`). */
  place?(name: string): SituationPlace;
  /** D-407 slice 4 — the calendar occasions put their events in, chosen once by the owner; null when none is. Absent:
   *  this server writes no occasion's event. */
  calendar?(): { name: string } | null;
  /** D-407 slice 5 (§4.2) — the event an occasion holds is private as its occasion is: one it adopted (a clinic's
   *  invite) carries no marking of Recued's, and `calendar.search` named it to the model unmarked. */
  eventPrivate?(slug: string, source_id: string): boolean;
}
/** No contract can grant this yet, so only the owner's own chat, messenger or schedule (no
 *  governing contract) changes an occasion, and an AI app is refused. */
export const OCCASION_UPDATE_OP_ID = 'core.situation.occasion-update';
const OCCASION_TITLE_MAX = 500;

/** D-343 slice 1 (ruling 14) — the chat changes an occasion made in Yours: its title, its date
 *  (`on`: a yearly one keeps that month and day every year, a one-time one moves to it) or
 *  whether it reminds (`muted`). A safety, legal or travel clock is not stopped from the chat:
 *  Yours asks a second time before it stops one. Its reminders' tasks are closed as
 *  commitments, which the agenda names (`represents`). */
const updateOccasionFromChat = async (
  deps: ChatToolHandlerDeps,
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  check: boolean,
): Promise<ChatDispatchResult> => {
  const occasions = deps.getOccasions?.();
  if (!occasions) return executionError('work.update: occasions are unavailable');
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (id.length === 0) return invalidArgs('work.update requires the id of the row to change');
  const other = Object.keys(args).filter((name) => !['kind', 'id', 'title', 'on', 'time', 'alert_minutes_before', 'in_calendar', 'muted', 'private', 'where', 'add_steps', 'no_next'].includes(name) && args[name] !== undefined);
  if (other.length > 0) {
    return invalidArgs(`work.update: an occasion takes \`title\`, \`on\`, \`time\`, \`alert_minutes_before\`, \`in_calendar\`, \`muted\`, \`private\`, \`where\`, \`add_steps\` and \`no_next\`, not ${other.map((name) => `\`${name}\``).join(', ')}`);
  }
  if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, OCCASION_UPDATE_OP_ID)) {
    return neededSwitchOff('work.update', OCCASION_UPDATE_OP_ID, ctx.execution_source);
  }
  const occasion = occasions.read(id);
  if (!occasion) return invalidArgs(`work.update: there is no occasion \`${id}\`; situation.query names each with its id`);
  const { created_at: _created, updated_at: _updated, ...current } = occasion;
  const next: OccasionInput = { ...current };
  const fields: string[] = [];
  if (args.title !== undefined) {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (title.length === 0 || title.length > OCCASION_TITLE_MAX) {
      return invalidArgs(`work.update: an occasion's \`title\` is its name, at most ${OCCASION_TITLE_MAX} characters`);
    }
    next.title = title;
    fields.push('title');
  }
  if (args.on !== undefined) {
    if (typeof args.on !== 'string' || !isAssetDate(args.on)) return invalidArgs('work.update: `on` is a date as YYYY-MM-DD');
    if (occasion.source_next_on === undefined) next.month_day = args.on.slice(5);
    else {
      const today = assetDateAt(deps.now?.() ?? Date.now(), ctx.time_zone ?? 'UTC');
      if (args.on < today) return invalidArgs(`work.update: “${occasion.title}” ${occasion.after_each === true ? 'takes its next one' : 'happens once'}, so \`on\` is today or later`);
      next.source_next_on = args.on;
      // D-407 slice 2 — the next one of one that comes back whenever the last one says, as "When is the next one?" sets it.
      if (occasion.after_each === true) next.month_day = args.on.slice(5);
    }
    fields.push('on');
  }
  if (args.muted !== undefined) {
    if (typeof args.muted !== 'boolean') return invalidArgs('work.update: `muted` is `true` or `false`');
    if (args.muted && occasion.rules.some((rule) => rule.enabled && rule.consequence === 'floor')) {
      return invalidArgs(`work.update: “${occasion.title}” keeps a safety, legal or travel reminder, which only the user stops, in Yours`);
    }
    next.muted = args.muted;
    fields.push('muted');
  }
  // D-407 slice 2 (Q2) — its time of day, on its own zone, else the turn's.
  if (args.time !== undefined) {
    if (typeof args.time !== 'string' || !OCCASION_TIME.test(args.time)) return invalidArgs('work.update: an occasion\'s `time` is HH:mm, such as "10:30"');
    // ⛔ 2026-12-24 — a time whose zone nobody gave goes without one, and the save puts it on the owner's (`occasion-edits.ts`).
    const zone = occasion.time_zone ?? ctx.time_zone;
    next.time = args.time;
    if (zone !== undefined) next.time_zone = zone;
    fields.push('time');
  }
  // D-407 slice 4 — In my calendar, or Recued only.
  if (args.in_calendar !== undefined) {
    if (typeof args.in_calendar !== 'boolean') return invalidArgs('work.update: `in_calendar` is `true` or `false`');
    if (args.in_calendar && !occasions.calendar?.()) return invalidArgs('work.update: no calendar is chosen for occasions yet: the user chooses one in Yours');
    if (args.in_calendar && occasion.source) return invalidArgs(`work.update: “${occasion.title}” is dated by its source, so it has no event of its own`);
    next.in_calendar = args.in_calendar;
    fields.push('in_calendar');
  }
  // D-407 — its alert before that time; `null` takes it away.
  if (args.alert_minutes_before !== undefined) {
    if (args.alert_minutes_before === null) delete next.alert_minutes;
    else if (!isOccasionAlertMinutes(args.alert_minutes_before)) return invalidArgs('work.update: `alert_minutes_before` is whole minutes from 0 to 1440, or `null`');
    else if (next.time === undefined) return invalidArgs(`work.update: “${occasion.title}” has no \`time\` yet: send one with the alert`);
    else next.alert_minutes = args.alert_minutes_before;
    fields.push('alert_minutes_before');
  }
  // D-407 slice 2 — "No next one": it stops asking, and stays a one-time occasion that has happened.
  if (args.no_next !== undefined) {
    if (args.no_next !== true) return invalidArgs('work.update: `no_next` is `true`, when the user says there is no next one');
    if (occasion.after_each !== true) return invalidArgs(`work.update: “${occasion.title}” does not ask for its next one`);
    if (args.on !== undefined) return invalidArgs('work.update: `no_next` ends it, so it takes no `on`');
    delete next.after_each;
    fields.push('no_next');
  }
  // D-407 slice 1 — whether it is private, where it is, and steps before it.
  if (args.private !== undefined) {
    if (typeof args.private !== 'boolean') return invalidArgs('work.update: `private` is `true` or `false`');
    next.private = args.private;
    fields.push('private');
  }
  if (args.where !== undefined) {
    const where = typeof args.where === 'string' ? args.where.trim() : '';
    if (where.length === 0 || where.length > OCCASION_TITLE_MAX) return invalidArgs('work.update: an occasion\'s `where` is the place, as the user said it');
    if (!occasions.place) return executionError('work.update: places are unavailable');
    next.where = occasions.place(where);
    fields.push('where');
  }
  if (args.add_steps !== undefined) {
    const steps = occasionSteps(args.add_steps, 'add_steps');
    if (typeof steps === 'string') return invalidArgs(`work.update: ${steps}`);
    next.rules = [...occasion.rules, ...steps];
    fields.push('add_steps');
  }
  if (fields.length === 0) return invalidArgs("work.update: send an occasion's new `title`, `on`, `muted`, `private`, `where` or `add_steps`");
  if (next.title === occasion.title && next.month_day === occasion.month_day && next.source_next_on === occasion.source_next_on
    && next.muted === occasion.muted && occasionIsPrivate(next) === occasionIsPrivate(occasion) && next.private === occasion.private
    && JSON.stringify(next.where) === JSON.stringify(occasion.where) && next.rules.length === occasion.rules.length && next.after_each === occasion.after_each
    && next.time === occasion.time && next.alert_minutes === occasion.alert_minutes && next.in_calendar === occasion.in_calendar) {
    return invalidArgs(`work.update: “${occasion.title}” already says that, so nothing would change`);
  }
  if (check) return WOULD_RUN;
  try {
    await occasions.save(next, ctx.execution_source!);
  } catch (e) {
    return executionError(`work.update failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { ok: true, result: { updated: true, kind: 'occasion', id, fields } };
};

/** D-407 slice 1 — the chat's new occasion. No contract grants it yet, so only the owner's own chat, messenger or
 *  schedule adds one, as `OCCASION_UPDATE_OP_ID` changes one, and an AI app is refused. */
export const OCCASION_CREATE_OP_ID = 'core.situation.occasion-create';
/** The fields `work.create` takes for an occasion alone. */
const OCCASION_CREATE_FIELDS = ['on', 'repeat', 'people', 'where', 'private', 'steps', 'remind_days_before', 'time', 'time_zone', 'alert_minutes_before', 'in_calendar'] as const;
const OCCASION_LIST_MAX = 20;
const OCCASION_DAYS_MAX = 366;

/** A step before an occasion, as Yours' "Add habit" keeps one: a task that many days before its date, closed by the
 *  day it is due (`strict_expire`, as an occasion's task must). */
const occasionStepRule = (title: string, days: number): AssetRule => ({
  id: `habit_${randomUUID().replaceAll('-', '')}`, title, enabled: true, muted: false, pinned: true, consequence: 'routine',
  expiry_policy: 'strict_expire', when: { kind: 'expiry', field: 'next_on', ...(days > 0 ? { offset: { amount: days, unit: 'days' as const } } : {}) },
  reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [], on_day: true },
});
/** The occasion's own reminder: before it as asked, else a week before as Yours' default, and on the day. */
const occasionDateRule = (title: string, before: readonly number[] | undefined): AssetRule => ({
  id: 'date', title, enabled: true, muted: false, pinned: false, consequence: 'routine', expiry_policy: 'strict_expire',
  when: { kind: 'expiry', field: 'next_on' }, reaction: { notify: true, occurrence: 'notice', emit: false },
  schedule: { before: before === undefined ? [{ amount: 1, unit: 'weeks' }] : before.map((days) => ({ amount: days, unit: 'days' as const })), on_day: true },
});
/** Steps as their rules, or why they are refused. */
const occasionSteps = (raw: unknown, name: string): AssetRule[] | string => {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > OCCASION_LIST_MAX) return `\`${name}\` is a list of up to ${String(OCCASION_LIST_MAX)} steps: [{"title": "Blood test", "days_before": 7}]`;
  const rules: AssetRule[] = [];
  for (const step of raw) {
    const title = isPlainObject(step) && typeof step.title === 'string' ? step.title.trim() : '';
    const days = isPlainObject(step) ? step.days_before : undefined;
    if (title.length === 0 || title.length > OCCASION_TITLE_MAX || typeof days !== 'number' || !Number.isInteger(days) || days < 0 || days > OCCASION_DAYS_MAX) {
      return `each of \`${name}\` has a \`title\` and \`days_before\`, a whole number of days from 0 to ${String(OCCASION_DAYS_MAX)}`;
    }
    rules.push(occasionStepRule(title, days));
  }
  return rules;
};
/** The people a new occasion names, as contact ids: an email a contact has, else that email; a name one contact
 *  has; a name none has, added as a name-only contact (D-336, Q6) once the owner approves. Two with that name, or
 *  a blank, is refused, saying why. In a check, nothing is added. */
const occasionPeople = (deps: ChatToolHandlerDeps, raw: unknown, source: ExecutionSource | undefined, check: boolean): string[] | string => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > OCCASION_LIST_MAX || raw.some((person) => typeof person !== 'string' || person.trim().length === 0 || person.length > 320)) {
    return `\`people\` is a list of up to ${String(OCCASION_LIST_MAX)} emails or names`;
  }
  const store = deps.getContactStore();
  const ids: string[] = [];
  for (const person of (raw as string[]).map((value) => value.trim())) {
    if (person.includes('@')) {
      const contact = store?.get(person.toLowerCase());
      ids.push(contact?.contact_id ?? contact?.email ?? person.toLowerCase());
      continue;
    }
    const named = (store?.list({ name_contains: person, limit: 50 }) ?? []).filter((contact) => contact.name?.trim().toLowerCase() === person.toLowerCase());
    if (named.length > 1) return `two contacts are named “${person}”: pass the email \`contact.search\` gives for the one meant`;
    if (named.length === 1) { ids.push(named[0]!.contact_id ?? named[0]!.email); continue; }
    if (check) { ids.push(person); continue; }
    if (!store) return 'contacts are unavailable, so a person is named by an email `contact.search` found';
    const made = store.createMentionOnlyContact({ name: person }, deps.now?.() ?? Date.now(), { origin_actor: source?.actor ?? 'user_self' });
    ids.push(made.contact_id ?? made.email);
  }
  return [...new Set(ids)];
};

/** D-407 slice 1 (§5.1, Q1) — the chat adds an occasion: its date and how it comes back, who and where, whether it
 *  is private (a health one is, the description says, and the card shows it), its reminders and the steps before
 *  it. Saved as Yours' "Save occasion" saves one, as the owner's own (D-343 ruling 16). */
const createOccasionFromChat = async (
  deps: ChatToolHandlerDeps,
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  check: boolean,
): Promise<ChatDispatchResult> => {
  const occasions = deps.getOccasions?.();
  if (!occasions) return executionError('work.create: occasions are unavailable');
  const allowed = new Set<string>(['kind', 'title', ...OCCASION_CREATE_FIELDS]);
  const other = Object.keys(args).filter((name) => !allowed.has(name) && args[name] !== undefined);
  // D-407 slice 1 — measured live: the model kept a time or a note in `body` and then lost the turn to the retry.
  if (other.includes('body')) {
    return invalidArgs('work.create: an occasion keeps no `body`: put a time of day in `time` ("17:00"), and say anything else in your answer');
  }
  if (other.length > 0) {
    return invalidArgs(`work.create: an occasion takes \`title\`, \`on\`, \`repeat\`, \`time\`, \`time_zone\`, \`alert_minutes_before\`, \`in_calendar\`, \`people\`, \`where\`, \`private\`, \`steps\` and \`remind_days_before\`, not ${other.map((name) => `\`${name}\``).join(', ')}`);
  }
  const title = typeof args.title === 'string' ? args.title.trim() : '';
  if (title.length === 0 || title.length > OCCASION_TITLE_MAX) return invalidArgs(`work.create: an occasion's \`title\` is its name, at most ${String(OCCASION_TITLE_MAX)} characters`);
  if (typeof args.on !== 'string' || !isAssetDate(args.on)) return invalidArgs("work.create: an occasion's `on` is its date, YYYY-MM-DD");
  const on = args.on;
  const repeat = args.repeat ?? 'once';
  if (repeat !== 'yearly' && repeat !== 'once' && repeat !== 'after_each') return invalidArgs('work.create: an occasion\'s `repeat` is `yearly`, `once` or `after_each`');
  if (repeat !== 'yearly' && on < assetDateAt(deps.now?.() ?? Date.now(), ctx.time_zone ?? 'UTC')) {
    return invalidArgs(`work.create: “${title}” ${repeat === 'once' ? 'happens once' : 'is the next one'}, so \`on\` is today or later`);
  }
  if (args.private !== undefined && typeof args.private !== 'boolean') return invalidArgs('work.create: `private` is `true` or `false`');
  const where = args.where === undefined ? undefined : typeof args.where === 'string' ? args.where.trim() : '';
  if (where !== undefined && (where.length === 0 || where.length > OCCASION_TITLE_MAX)) return invalidArgs('work.create: an occasion\'s `where` is the place, as the user said it');
  const steps = args.steps === undefined ? [] : occasionSteps(args.steps, 'steps');
  if (typeof steps === 'string') return invalidArgs(`work.create: ${steps}`);
  const before = args.remind_days_before;
  if (before !== undefined && (!Array.isArray(before) || before.length === 0 || before.length > 5
    || before.some((days) => typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > OCCASION_DAYS_MAX))) {
    return invalidArgs(`work.create: \`remind_days_before\` is a list of up to 5 whole numbers of days, 1 to ${String(OCCASION_DAYS_MAX)}`);
  }
  // D-407 slice 2 (Q2) — its time of day, on the turn's clock unless the call names the appointment's own zone. ⛔ 2026-12-24
  // — given neither (an AI app's), it goes without one and the save puts it on the owner's: it was kept on UTC.
  if (args.time !== undefined && (typeof args.time !== 'string' || !OCCASION_TIME.test(args.time))) return invalidArgs('work.create: an occasion\'s `time` is HH:mm, such as "10:30"');
  if (args.time_zone !== undefined && args.time === undefined) return invalidArgs('work.create: `time_zone` goes with a `time`');
  const timeZone = args.time_zone ?? ctx.time_zone;
  if (args.time !== undefined && timeZone !== undefined && !isOccasionTimeZone(timeZone)) return invalidArgs('work.create: `time_zone` is an IANA zone, such as "America/Chicago"');
  // D-407 — its alert before that time, sent by the occasion itself.
  if (args.alert_minutes_before !== undefined && !isOccasionAlertMinutes(args.alert_minutes_before)) {
    return invalidArgs('work.create: `alert_minutes_before` is whole minutes from 0 to 1440, such as 120 for "2 hours before"');
  }
  if (args.alert_minutes_before !== undefined && args.time === undefined) return invalidArgs('work.create: `alert_minutes_before` goes with a `time`');
  // D-407 slice 4 (Q4) — In my calendar: ticked to start once the owner chose a calendar, unless the user says Recued only.
  if (args.in_calendar !== undefined && typeof args.in_calendar !== 'boolean') return invalidArgs('work.create: `in_calendar` is `true` or `false`');
  const calendar = occasions.calendar?.() ?? null;
  if (args.in_calendar === true && calendar === null) {
    return invalidArgs('work.create: no calendar is chosen for occasions yet: the user chooses one in Yours. Leave `in_calendar` out to keep it in Recued only');
  }
  const people = occasionPeople(deps, args.people, ctx.execution_source, true);
  if (typeof people === 'string') return invalidArgs(`work.create: ${people}`);
  if (where !== undefined && !occasions.place) return executionError('work.create: places are unavailable');
  if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, OCCASION_CREATE_OP_ID)) {
    return neededSwitchOff('work.create', OCCASION_CREATE_OP_ID, ctx.execution_source);
  }
  if (check) return WOULD_RUN;
  const ids = occasionPeople(deps, args.people, ctx.execution_source, false);
  if (typeof ids === 'string') return invalidArgs(`work.create: ${ids}`);
  const input: OccasionInput = {
    title, month_day: on.slice(5), ...(repeat !== 'yearly' ? { source_next_on: on } : {}), ...(repeat === 'after_each' ? { after_each: true as const } : {}), people: ids,
    ...(where !== undefined ? { where: occasions.place!(where) } : {}), ...(typeof args.private === 'boolean' ? { private: args.private } : {}),
    ...(typeof args.time === 'string' ? { time: args.time, ...(timeZone !== undefined ? { time_zone: timeZone as string } : {}) } : {}),
    ...(isOccasionAlertMinutes(args.alert_minutes_before) ? { alert_minutes: args.alert_minutes_before } : {}),
    ...(calendar !== null ? { in_calendar: args.in_calendar !== false } : {}),
    muted: false, rules: [occasionDateRule(title, before as number[] | undefined), ...steps],
  };
  let saved: unknown;
  try {
    saved = await occasions.save(input, ctx.execution_source!);
  } catch (e) {
    return executionError(`work.create failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const id = isPlainObject(saved) && typeof saved.id === 'string' ? saved.id : undefined;
  return { ok: true, result: { created: true, kind: 'occasion', ...(id !== undefined ? { id } : {}), title, on, repeat,
    ...(typeof args.time === 'string' ? { time: args.time } : {}), private: occasionIsPrivate(input), steps: steps.length } };
};

/** D-407 slice 1 (A3) — an occasion as `work.search` and `work.read` give it: what changing it needs. Its people
 *  and place are left out: `situation.query` gives them, aliased as everywhere else. `private: true` marks one the
 *  owner's notifications call only "a reminder in Yours". */
const occasionForChat = (occasion: Occasion, today: string): Record<string, unknown> => {
  const steps = occasion.rules.filter((rule) => rule.reaction.occurrence === 'action').map((rule) => ({ title: rule.title,
    days_before: rule.when.kind === 'expiry' && rule.when.offset ? rule.when.offset.amount * (rule.when.offset.unit === 'weeks' ? 7 : rule.when.offset.unit === 'months' ? 30 : 1) : 0 }));
  return { kind: 'occasion', id: occasion.id, title: occasion.title, next_on: occasionNextDate(occasion, today),
    repeat: occasion.after_each === true ? 'after_each' : occasion.source_next_on !== undefined && !occasion.source ? 'once' : 'yearly',
    ...(occasionWaitingForNext(occasion, today) !== undefined ? { waiting_for_next: true, last_on: occasion.source_next_on } : {}),
    ...(occasion.time !== undefined ? { time: occasion.time } : {}),
    ...(occasion.alert_minutes !== undefined ? { alert_minutes_before: occasion.alert_minutes } : {}),
    ...(occasion.in_calendar === true ? { in_calendar: true } : {}),
    ...(occasionIsPrivate(occasion) ? { private: true } : {}), ...(occasion.muted ? { muted: true } : {}), ...(steps.length > 0 ? { steps } : {}) };
};
const searchOccasionsFromChat = (deps: ChatToolHandlerDeps, args: Record<string, unknown>, ctx: ChatDispatchContext): ChatDispatchResult => {
  const occasions = deps.getOccasions?.();
  if (!occasions?.list) return executionError('work.search: occasions are unavailable');
  const today = assetDateAt(deps.now?.() ?? Date.now(), ctx.time_zone ?? 'UTC');
  const words = (typeof args.query === 'string' ? args.query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [] : []);
  const limit = typeof args.limit === 'number' && Number.isInteger(args.limit) && args.limit > 0 ? Math.min(args.limit, 50) : 20;
  const scored = occasions.list().map((occasion) => {
    const text = occasion.title.toLowerCase();
    return { occasion, score: words.filter((word) => text.includes(word)).length };
  }).filter((row) => words.length === 0 || row.score > 0)
    .sort((a, b) => b.score - a.score || (occasionNextDate(a.occasion, today) ?? '9999').localeCompare(occasionNextDate(b.occasion, today) ?? '9999'));
  return { ok: true, result: { matches: scored.slice(0, limit).map((row) => occasionForChat(row.occasion, today)), more_matches: scored.length > limit } };
};
const readOccasionFromChat = (deps: ChatToolHandlerDeps, args: Record<string, unknown>, ctx: ChatDispatchContext): ChatDispatchResult => {
  const occasions = deps.getOccasions?.();
  if (!occasions) return executionError('work.read: occasions are unavailable');
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  const occasion = id.length > 0 ? occasions.read(id) : null;
  if (!occasion) return invalidArgs(`work.read: there is no occasion \`${id}\`; work.search with kind \`occasion\` gives each with its id`);
  return { ok: true, result: { entity: occasionForChat(occasion, assetDateAt(deps.now?.() ?? Date.now(), ctx.time_zone ?? 'UTC')) } };
};

export const BOOKING_CREATE_OP_ID = 'core.work-entity.booking.create';
/** The ops a mail fact's record is made and closed under: a bill's commitment, a reservation's
 *  booking (made closed), any other fact's task. */
const mailFactCloseOps = (type: string, to: MailFactCloseTo): readonly string[] =>
  type === 'bill' ? [WORK_ENTITY_CREATE_OP_ID.commitment, to === 'cancelled' ? COMMITMENT_CANCEL_OP_ID : COMMITMENT_FULFILL_OP_ID]
    : type === 'reservation' ? [BOOKING_CREATE_OP_ID] : [WORK_ENTITY_CREATE_OP_ID.task, TASK_MARK_DONE_OP_ID];
const MAIL_FACT_CLOSES: Readonly<Record<string, string>> = {
  bill: '`done: true` once it is paid, or `state: "cancelled"` once nothing is owed',
  reservation: '`done: true` once it took place, or `state` `cancelled` or `no_show`',
};

/** D-343 slice 1 (ruling 15) — the chat closes a mail fact the user says is over ("I paid the
 *  City Water bill") by making the record the agenda shows it through, already closed. Only mail
 *  closes the fact itself, so a fact with a record changes through that record, and one its
 *  email closed stays closed. */
const closeMailFactFromChat = async (
  deps: ChatToolHandlerDeps,
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  check: boolean,
): Promise<ChatDispatchResult> => {
  const facts = deps.getMailFacts?.();
  if (!facts) return executionError('work.update: mail facts are unavailable');
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (id.length === 0) return invalidArgs('work.update requires the id of the row to change');
  const other = Object.keys(args).filter((name) => !['kind', 'id', 'done', 'done_on', 'state'].includes(name) && args[name] !== undefined);
  if (other.length > 0) {
    return invalidArgs(`work.update: a mail fact takes \`done\` or \`state\`, not ${other.map((name) => `\`${name}\``).join(', ')}`);
  }
  const fact = facts.read(id);
  if (!fact) return invalidArgs(`work.update: there is no mail fact \`${id}\`; situation.query names each with its id`);
  if (fact.record) {
    return invalidArgs(`work.update: “${fact.title}” is kept as the ${fact.record.kind} “${fact.record.title}”: change that, `
      + `with kind \`${fact.record.kind}\` and id \`${fact.record.id}\``);
  }
  if (fact.closed) return invalidArgs(`work.update: an email already closed “${fact.title}”`);
  if (fact.closes.length === 0) return invalidArgs(`work.update: “${fact.title}” is a request the user mailed their server, which carries it out`);
  const closes = `“${fact.title}” closes with ${MAIL_FACT_CLOSES[fact.type] ?? '`done: true`'}`;
  const state = typeof args.state === 'string' ? args.state.trim() : args.state;
  if (args.done !== undefined && args.done !== true) return invalidArgs(`work.update: ${closes}`);
  if (state !== undefined && args.done !== undefined) return invalidArgs('work.update: send `done: true` or `state`, not both');
  const to = state === undefined ? 'done' : state;
  if ((state === undefined && args.done !== true) || !fact.closes.includes(to as MailFactCloseTo)) return invalidArgs(`work.update: ${closes}`);
  if (args.done_on !== undefined && (to !== 'done' || fact.type === 'reservation')) {
    return invalidArgs(fact.type === 'reservation' ? 'work.update: a reservation took place at its own time, so it takes no `done_on`'
      : 'work.update: `done_on` goes with `done: true`');
  }
  const now = deps.now?.() ?? Date.now();
  const at = args.done_on === undefined ? now
    : typeof args.done_on === 'string' && args.done_on.trim().length === 10 ? assetReadingTime(args.done_on, now, ctx.time_zone) : null;
  if (at === null) return invalidArgs('work.update: `done_on` is the day it was done, as YYYY-MM-DD, and not after today');
  // The first switch closing it needs that is off is the one named.
  const offOp = mailFactCloseOps(fact.type, to as MailFactCloseTo)
    .find((op) => !admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, op));
  if (offOp !== undefined) return neededSwitchOff('work.update', offOp, ctx.execution_source);
  if (check) return WOULD_RUN;
  try {
    const record = await facts.close({ thing_id: id, to: to as MailFactCloseTo, at, ...(ctx.time_zone !== undefined ? { time_zone: ctx.time_zone } : {}) });
    return { ok: true, result: { updated: true, kind: 'mail_fact', id, fields: [state === undefined ? 'done' : 'state'],
      record: { kind: record.kind, id: record.id } } };
  } catch (e) {
    return executionError(`work.update failed: ${e instanceof Error ? e.message : String(e)}`);
  }
};

/** 2026-12-25 — what puts a task, a note or a commitment under a project (`project_id`), in the words of its own record. A project's
 *  page lists all three, and the app could link each, but no argument of the chat's tools named a project: asked to keep three
 *  promises under "Summer fair", the AI said they "can't be linked to a project". A task stands under one project. A note or a
 *  commitment can stand under several, so a change (`row`) adds this one to them. */
const projectsOf = (row: WorkEntity | null): readonly string[] => (row?._kind === 'note' ? row.related_project_ids
  : row?._kind === 'commitment' ? row.blocks_project_ids
    : (row?._kind === 'task' || row?._kind === 'project') && row.parent_project_id != null ? [row.parent_project_id] : []);
const underProject = (
  crud: WorkEntityCrudRpcDeps, tool: 'work.create' | 'work.update', kind: WorkCreateKind, id: unknown, row: WorkEntity | null = null,
): { readonly field: string; readonly value: string | readonly string[] | true } | { readonly refused: string } => {
  const project = typeof id === 'string' && id.trim() !== '' ? workRowOf(crud.resolver, 'project', id.trim()) : null;
  if (project === null) return { refused: `${tool}: no project has this \`project_id\`: find it with \`work.search\` (kind \`project\`) and pass its id unchanged` };
  const held = projectsOf(row);
  if (held.includes(project.id)) return { refused: `${tool}: this ${kind} is under that project already, so there is nothing to change` };
  if (kind === 'project') {
    // The store refuses a ring and a fourth level (`checkProjectHierarchyDepth`), after the owner has said yes.
    const above: string[] = [];
    for (let at: string | undefined = project.id; at !== undefined && above.length < PROJECT_HIERARCHY_MAX_DEPTH; ) {
      if (at === row?.id) return { refused: `${tool}: a project cannot go under ${at === project.id ? 'itself' : 'one that is under it'}` };
      above.push(at);
      at = projectsOf(workRowOf(crud.resolver, 'project', at))[0];
    }
    if (above.length >= PROJECT_HIERARCHY_MAX_DEPTH) return { refused: `${tool}: projects go ${PROJECT_HIERARCHY_MAX_DEPTH} deep, and that one is at the bottom already` };
  }
  return kind === 'task' || kind === 'project' ? { field: 'parent_project_id', value: project.id }
    : { field: kind === 'note' ? 'related_project_ids' : 'blocks_project_ids', value: [...held, project.id] };
};
/** 2026-12-25 — an item off a project it is under (`off_project_id`), alone or as it goes under another. It could be put under one and
 *  not taken off again, and a project could not go under a project. */
const offProject = (
  crud: WorkEntityCrudRpcDeps, kind: WorkCreateKind, id: unknown, row: WorkEntity | null, under: ReturnType<typeof underProject> | undefined,
): ReturnType<typeof underProject> => {
  if (under !== undefined && 'refused' in under) return under;
  const project = typeof id === 'string' && id.trim() !== '' ? workRowOf(crud.resolver, 'project', id.trim()) : null;
  const held = projectsOf(row);
  if (project === null || !held.includes(project.id)) return { refused: `work.update: this ${kind} is not under the project \`off_project_id\` names${
    held.length === 0 ? ', nor under any other' : ': `work.read` says which it is under'}` };
  if (kind === 'task' || kind === 'project') {
    return under !== undefined ? { refused: `work.update: send \`project_id\` alone: a ${kind} moves there from the project it was in` }
      : { field: 'clear_parent_project', value: true };
  }
  const after = under?.value;
  return { field: kind === 'note' ? 'related_project_ids' : 'blocks_project_ids',
    value: (Array.isArray(after) ? after as readonly string[] : held).filter((other) => other !== project.id) };
};
/** Slice 3 — `work.update`. Two paths behind one tool, because the model should
 *  not have to know which verb the substrate files a change under.
 *
 *  ⛔ A MIXED CALL IS REFUSED rather than split into two dispatches. `done` and a
 *  field edit are different ops with different grants; running both would mean
 *  two gates, two writes, and a half-applied change when the second fails —
 *  reported to the owner as one confirmed action. Doing one thing per call keeps
 *  the approval card honest about what it approved. */
export const createWorkUpdateHandler =
  (deps: ChatToolHandlerDeps, check = false): Tier1Handler =>
  async (raw, ctx) => {
    let args = asObject(raw);
    // An occasion is kept in Yours, and a mail fact is the mail's, not in the work graph.
    if (args?.kind === 'occasion') return updateOccasionFromChat(deps, args, ctx, check);
    if (args?.kind === 'mail_fact') return closeMailFactFromChat(deps, args, ctx, check);
    const crud = deps.getWorkEntityCrudDeps?.();
    if (!crud) return executionError('work-entity write path unavailable');
    if (!args) return invalidArgs('args must be an object');

    const kind = args.kind;
    if (kind === 'asset') return updateAssetFromChat(deps, args, ctx, check);
    if (kind === 'booking') return updateBookingFromChat(deps, crud, args, ctx, check);
    // A qualified id (as `work.search` returns it, or as the dispatch qualifies a row on
    // Recued's own Source) names the local row the kernel CRUD writes. ⛔ Found live
    // (2026-11-15): `work_entity.upsert` reads its id raw, so an approved change of a
    // qualified task id failed "not found" after the owner said yes.
    // A booking resolves its own. The result names the id as the model sent it.
    const sentId = typeof args.id === 'string' ? args.id.trim() : '';
    if (typeof args.id === 'string' && isWorkEntityKind(kind)) {
      const local = workRowOf(crud.resolver, kind, args.id.trim())?.id;
      if (local !== undefined) args = { ...args, id: local };
    }
    if (!isWorkCreateKind(kind)) {
      return invalidArgs(
        `work.update requires kind to be one of ${[...WORK_CREATE_KINDS, 'asset', 'booking', 'occasion', 'mail_fact'].join(' / ')}`,
      );
    }
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    if (id.length === 0) {
      return invalidArgs('work.update requires the id of the row to change');
    }
    for (const name of ['dates', 'readings', 'attributes', 'place', 'belongs_to'] as const) {
      if (args[name] !== undefined) return invalidArgs(`work.update: \`${name}\` applies to an asset only`);
    }
    for (const name of ['starts_at', 'ends_at'] as const) {
      if (args[name] !== undefined) return invalidArgs(`work.update: \`${name}\` applies to a booking only`);
    }
    for (const name of ['on', 'muted', 'no_next', 'time', 'alert_minutes_before', 'in_calendar'] as const) {
      if (args[name] !== undefined) return invalidArgs(`work.update: \`${name}\` applies to an occasion only`);
    }
    // D-343 slice 1 — a commitment is kept or cancelled on its own, as a task is ticked off.
    if (kind === 'commitment' && (args.done !== undefined || args.done_on !== undefined || args.state !== undefined)) {
      return closeCommitmentFromChat(deps, crud, args, ctx, id, check);
    }
    if (args.done_on !== undefined) return invalidArgs('work.update: `done_on` applies to a commitment only');

    // ⛔ EVERY FIELD GOES WHERE ITS KIND KEEPS IT, OR IS REFUSED. A dispatcher
    // ignores a field it does not have, and this tool reported each such field as
    // changed: a project's `body` (it keeps a `description`), a commitment's
    // `title` (its words are its `statement`), a date on the wrong kind, a note's
    // or a commitment's `state`. Nothing changed; the model was told it had.
    // `patch` is in the dispatcher's words, `changed` in the tool's.
    const patch: Record<string, unknown> = {};
    const changed: string[] = [];
    const put = (argName: string, field: string, value: unknown): void => {
      patch[field] = value;
      changed.push(argName);
    };
    const noPlace = (field: string, hint = ''): ChatDispatchResult =>
      invalidArgs(`work.update: a ${kind} has no \`${field}\`${hint}`);
    const wrongDate = (field: string, owner: WorkCreateKind): ChatDispatchResult =>
      wrongKindDate('work.update', field, owner, kind);

    if (typeof args.title === 'string' && args.title.trim().length > 0) {
      put('title', kind === 'commitment' ? 'statement' : 'title', args.title.trim());
    }
    if (typeof args.body === 'string') {
      if (kind === 'commitment') return noPlace('body', ' — what was promised is its `title`');
      put('body', kind === 'project' ? 'description' : 'body', args.body);
    }
    if (typeof args.state === 'string' && args.state.trim().length > 0) {
      if (kind === 'note') return noPlace('state');
      put('state', 'state', args.state.trim());
    }
    if (typeof args.due_at === 'number' && Number.isFinite(args.due_at)) {
      if (kind !== 'task') return wrongDate('due_at', 'task');
      put('due_at', 'due_at', args.due_at);
    } else if (args.due_at !== undefined && args.due_at !== null) {
      return invalidArgs('work.update: `due_at` is the day "YYYY-MM-DD", or the day and time on the user\'s clock "YYYY-MM-DDTHH:mm"');
    }
    if (args.clear_due_at === true) {
      if (kind !== 'task') return wrongDate('clear_due_at', 'task');
      if (patch.due_at !== undefined) {
        return invalidArgs('work.update: send a new `due_at` or `clear_due_at`, not both');
      }
      // A task's `null` means "not given", so its removal is a flag.
      put('clear_due_at', 'clear_due_at', true);
    }
    // 2026-12-06 (D-342 §35, §37) — the pursuits a task is a step toward, or none.
    const pursuitList = pursuitIdsArg(args);
    if (pursuitList !== undefined || args.clear_pursuits === true) {
      if (kind !== 'task') return noPlace(pursuitList !== undefined ? 'pursuit_ids' : 'clear_pursuits', ': only a task is a step toward a pursuit');
      if (pursuitList !== undefined && args.clear_pursuits === true) return invalidArgs('work.update: send `pursuit_ids` or `clear_pursuits`, not both');
      if (args.clear_pursuits === true) put('clear_pursuits', 'clear_pursuits', true);
      else if (pursuitList !== null) put('pursuit_ids', 'pursuit_ids', pursuitList);
      else return invalidArgs('work.update: `pursuit_ids` lists the ids of pursuits');
    }
    if (args.project_id !== undefined || args.off_project_id !== undefined) {
      const row = workRowOf(crud.resolver, kind, id);
      const under = args.project_id !== undefined ? underProject(crud, 'work.update', kind, args.project_id, row) : undefined;
      const moved = args.off_project_id !== undefined ? offProject(crud, kind, args.off_project_id, row, under) : under!;
      if ('refused' in moved) return invalidArgs(moved.refused);
      put(args.project_id !== undefined ? 'project_id' : 'off_project_id', moved.field, moved.value);
    }
    // A project's target is a DAY, so it is asked for as one — no time for the
    // model to invent, no zone to guess — and stored as its UTC midnight, the
    // due-day convention. A project's `null` removes it.
    if (args.target_completion_at !== undefined) {
      if (kind !== 'project') return wrongDate('target_completion_at', 'project');
      const day = typeof args.target_completion_at === 'string'
        ? calendarDayMs(args.target_completion_at.trim())
        : null;
      if (day === null) {
        return invalidArgs('work.update: `target_completion_at` must be a date as YYYY-MM-DD');
      }
      put('target_completion_at', 'target_completion_at', day);
    }
    if (args.clear_target_completion_at === true) {
      if (kind !== 'project') return wrongDate('clear_target_completion_at', 'project');
      if (patch.target_completion_at !== undefined) {
        return invalidArgs(
          'work.update: send a new `target_completion_at` or `clear_target_completion_at`, not both',
        );
      }
      put('clear_target_completion_at', 'target_completion_at', null);
    }
    // A promise is for a day ("by Friday") or, now and then, an exact time — so
    // either, but never a time without its zone, which names no instant.
    if (args.promised_for_at !== undefined) {
      if (kind !== 'commitment') return wrongDate('promised_for_at', 'commitment');
      const when = typeof args.promised_for_at === 'string'
        ? dueTextMs(args.promised_for_at)
        : null;
      if (when === null) {
        return invalidArgs(
          'work.update: `promised_for_at` must be a date as YYYY-MM-DD, or a time with its offset',
        );
      }
      put('promised_for_at', 'promised_for_at', when);
    }
    if (args.clear_promised_for_at === true) {
      if (kind !== 'commitment') return wrongDate('clear_promised_for_at', 'commitment');
      if (patch.promised_for_at !== undefined) {
        return invalidArgs('work.update: send a new `promised_for_at` or `clear_promised_for_at`, not both');
      }
      // A commitment's `null` removes its date.
      put('clear_promised_for_at', 'promised_for_at', null);
    }
    const marksDone = typeof args.done === 'boolean';

    if (marksDone && kind !== 'task') {
      return invalidArgs('work.update: `done` applies to a task or a commitment');
    }
    if (marksDone && changed.length > 0) {
      return invalidArgs(
        'work.update: send `done` on its own — a completion and a field edit are separate changes',
      );
    }
    // Same reasoning as `calendar.update`: an empty change would pass the
    // owner's approval card, dispatch, alter nothing and report success.
    if (!marksDone && changed.length === 0) {
      return invalidArgs(
        'work.update: send at least one field to change (done / title / body / state / due_at / clear_due_at / project_id / off_project_id / pursuit_ids / clear_pursuits / '
          + 'target_completion_at / clear_target_completion_at / promised_for_at / clear_promised_for_at)',
      );
    }

    const opId = marksDone ? TASK_MARK_DONE_OP_ID : WORK_ENTITY_UPDATE_OP_ID[kind];
    if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, opId)) {
      return neededSwitchOff('work.update', opId, ctx.execution_source);
    }

    if (check) return WOULD_RUN;
    try {
      if (marksDone) {
        if (!(crud.dispatchers as { taskMarkDone?: unknown }).taskMarkDone) {
          return executionError('work.update: mark-done dispatcher unavailable');
        }
        // ⛔ THROUGH THE GUARD, NOT THE RAW DISPATCHER. Holding
        // `dispatchers.taskMarkDone` directly skips the per-task lock the
        // webclient's Today toggle takes, and re-stamps `completed_at` when the
        // owner says "mark it done" on a task that already is.
        await guardTaskMarkDone(crud, { id, done: args.done as boolean });
        return { ok: true, result: { updated: true, kind, id: sentId, done: args.done as boolean } };
      }
      await handleWorkEntityUpsert(
        crud,
        { kind, id, ...patch } as unknown as Parameters<typeof handleWorkEntityUpsert>[1],
        ctx.execution_source,
      );
      return {
        ok: true,
        result: { updated: true, kind, id: sentId, fields: changed },
      };
    } catch (e) {
      return executionError(
        `work.update failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  };

/** The answer a check gets for a `work.create` or `work.update` call that would run. */
const WOULD_RUN: ChatDispatchResult = Object.freeze({ ok: true, result: { would_run: true } });

/** D-329 — a held write's own check, asked before the owner is: its handler in its check
 *  mode, which makes every check the write makes and stops just before it writes. `null`
 *  when it would run. */
const checkedBy = (
  handler: (deps: ChatToolHandlerDeps, check: boolean) => Tier1Handler,
  deps: ChatToolHandlerDeps,
) => async (raw: unknown, ctx: ChatDispatchContext): Promise<ChatDispatchResult | null> => {
  const checked = await handler(deps, true)(raw, ctx);
  return checked === WOULD_RUN ? null : checked;
};

/** Whether a `work.update` call would run: every check it makes, and nothing written. */
export const workUpdateWouldRun = async (deps: ChatToolHandlerDeps, raw: unknown, ctx: ChatDispatchContext): Promise<boolean> =>
  await createWorkUpdateHandler(deps, true)(raw, ctx) === WOULD_RUN;
/** D-329 — what a `work.update` call would be refused for, asked before the owner is
 *  asked to approve it: the handler's own checks, stopped just before the write (for an
 *  asset, its dispatcher's checks too, then rolled back). `null` when it would run. */
export const checkWorkUpdate = async (
  deps: ChatToolHandlerDeps,
  raw: unknown,
  ctx: ChatDispatchContext,
): Promise<ChatDispatchResult | null> => {
  const checked = await createWorkUpdateHandler(deps, true)(raw, ctx);
  return checked === WOULD_RUN ? null : checked;
};

export const CALENDAR_CREATE_OP_ID = 'core.data.calendar.create';
export const CALENDAR_UPDATE_OP_ID = 'core.data.calendar.update';

/** The shared op-grant gate for every `classification: 'write'` Tier-1 tool —
 *  both calendar writes and `work.update`.
 *
 *  ⚠ RENAMED FROM `admitCalendarWrite` IN SLICE 3. It was calendar-specific for
 *  exactly one slice, and the second caller made the name a lie: a predicate
 *  named for its first caller invites the next one to write a near-identical
 *  twin rather than reuse it.
 *
 *  ⚠ NOTE what it defends and what it does NOT: `work.create` is
 *  `classification: 'unknown'`, so its grant is the ONLY gate. These tools are
 *  `'write'`, so the owner also sees a plan-approval card — two gates, not one.
 *  The grant still runs FIRST, so an ungranted door never gets to propose. */
const admitWriteOp = (
  gate: AiToolGrantGate | undefined,
  source: ExecutionSource | undefined,
  opId: string,
): boolean =>
  gate !== undefined
  && source !== undefined
  && isAiToolPrincipal(gate, source)
  && gate.isOpGranted(source, opId);

/** 2026-12-23 — what the chat is told once a repeating event is saved. An event by date ("the 15th") is on changing
 *  weekdays, so its later dates cannot be moved together. ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const repeatLocalNote = (repeat: CalendarEventRepeat): string =>
  'Each date is now an event of its own: `calendar.search` finds them, and `calendar.update` changes or cancels one date at a time. '
  + (repeat.frequency === 'monthly' && 'day' in repeat.on[0]!
    ? 'To end all the later ones, the user opens a date in Data → Calendar and chooses "End series from here". To move them all, they end it and add it again.'
    : 'To move or end all the later ones, the user opens a date in Data → Calendar and chooses "Reschedule this and following" or "End series from here".');
const REPEAT_REMOTE_NOTE = 'It is one repeating event on that calendar. Recued shows its dates after the next sync, so `calendar.search` may not find them yet.';
const errorText = (e: unknown): string => e instanceof Error ? e.message : String(e);
/** A repeating event that began longer ago than this is a year read wrong: asked in December for "the week of 4 January",
 *  the first Agnes run sent last January's, and an approval with 138 dates in it does not make that easy to see. */
const REPEAT_PAST_DAYS = 183;
/** Why a repeating event was not saved, or may have been. */
const repeatRefusal = (e: unknown, check: boolean): ChatDispatchResult => {
  const code = e instanceof RpcError ? e.code : undefined;
  if (code === 'outcome_unknown') {
    return executionError('The calendar did not confirm the repeating event, so it may be there already. Do NOT send it again: ask the user to look at that calendar first.');
  }
  const detail = `Nothing was added. ${errorText(e)}${code === 'forbidden'
    ? ' Recued can repeat an event on its local calendar and on a Google one: ask the user which they want.' : ''}`;
  return check || code === 'invalid_args' ? invalidArgs(detail) : executionError(detail);
};

/** Slice 2 — `calendar.create`. Defaults to the LOCAL calendar, which the boot
 *  wiring auto-creates and which declares `create_event: 'yes'` with
 *  `auth: 'none'`, so this works on a machine that has never seen an account. */
const createCalendarCreateHandler =
  (deps: ChatToolHandlerDeps, check = false): Tier1Handler =>
  async (raw, ctx) => {
    const cal = deps.getCalendarWriteDeps?.();
    if (!cal) return executionError('calendar write path unavailable');
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');

    const summary = typeof args.summary === 'string' ? args.summary.trim() : '';
    if (summary.length === 0) return invalidArgs('calendar.create requires a summary');
    // 2026-12-23 — a repeat in a field of another calendar's API was dropped without a word, and the event saved once.
    const unread = Object.keys(args).find((key) => /^(r_?rule|recur|repeat|freq)/iu.test(key)
      && !(CALENDAR_CREATE_REPEAT_ARGS as readonly string[]).includes(key));
    if (unread !== undefined) {
      return invalidArgs(`Nothing was added: calendar.create does not read \`${unread}\`. An event every week names its weekdays in \`repeat_weekly_on\`, and one every month its days in \`repeat_monthly_on\`.`);
    }
    // The dispatch reads the times on the turn's clock and fills its zone (`withTurnDates`); a call that comes with
    // neither is refused rather than read as UTC.
    const timezone = typeof args.timezone === 'string' ? args.timezone.trim() : '';
    if (timezone.length === 0) {
      return invalidArgs('calendar.create requires an IANA timezone (do not assume UTC)');
    }
    if (!isOccasionTimeZone(timezone)) {
      return invalidArgs(`Nothing was added: "${timezone}" is not a timezone Recued knows. Leave \`timezone\` out for the user's own clock, or name an IANA zone such as "America/New_York".`);
    }
    const start = typeof args.start_at === 'number' ? args.start_at : NaN;
    const end = typeof args.end_at === 'number' ? args.end_at : NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return invalidArgs('Nothing was added: `start_at` and `end_at` must each be a day and time that exists, written "YYYY-MM-DDTHH:mm" with no '
        + 'offset, or for an all-day event the day alone, "YYYY-MM-DD".');
    }
    // ⛔ Refused here rather than at the provider. An inverted window is not a
    // provider-shaped error — it is a misread instruction, and the model can fix
    // it if told plainly. Some providers would accept it and render nothing.
    if (end <= start) {
      return invalidArgs('calendar.create: end_at must be after start_at');
    }

    if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, CALENDAR_CREATE_OP_ID)) {
      return neededSwitchOff('calendar.create', CALENDAR_CREATE_OP_ID, ctx.execution_source);
    }

    const slug = typeof args.calendar_id === 'string' && args.calendar_id.trim().length > 0
      ? args.calendar_id.trim()
      : DEFAULT_LOCAL_CALENDAR_SLUG;
    const is_all_day = args.is_all_day === true;
    const words = (key: 'description' | 'location'): string => typeof args[key] === 'string' ? args[key] : '';
    let alert: number | null | undefined;
    try { alert = calendarAlertArg(args.alert_minutes_before); } catch (e) { return invalidArgs(`Nothing was added. ${errorText(e)}`); }

    let repeat: CalendarEventRepeat | undefined;
    try { repeat = calendarCreateRepeat(args); } catch (e) {
      return invalidArgs(`Nothing was added. ${errorText(e)} Weekdays are written "mon" to "sun", days of the month "15", "last day", "first monday" or "last friday", `
        + 'and `repeat_until` as "YYYY-MM-DD".');
    }
    if (repeat !== undefined) {
      if (cal.repeating === undefined) return executionError('Nothing was added: repeating events are unavailable on this server.');
      if (slug === DEFAULT_LOCAL_CALENDAR_SLUG && repeat.until_date === undefined) {
        return invalidArgs('Nothing was added: on the local calendar a repeating event needs the last day it can be on. Ask the user when it ends, then send it as `repeat_until`.');
      }
      try {
        const event = { timezone, is_all_day, ...calendarEventOnFirstDate({ start_at: start, end_at: end, timezone, is_all_day }, repeat) };
        const said = calendarRepeatedCall({ ...args, ...event });
        const today = assetDateAt(deps.now?.() ?? Date.now(), timezone);
        if (said !== undefined && Date.parse(today) - Date.parse(said.dates.first) > REPEAT_PAST_DAYS * 86_400_000) {
          return invalidArgs(`Nothing was added: its first date is ${said.dates.first}, more than half a year ago, and today is ${today}. `
            + 'Check the year. If it did begin then, send it from today on.');
        }
        const draft = { slug, summary, description: words('description'), location: words('location'), ...event, repeat,
          ...(alert !== undefined ? { alert_minutes: alert } : {}) };
        if (check) {
          await cal.repeating.check(draft);
          return WOULD_RUN;
        }
        const also = await calendarAlsoThen(deps, 'calendar.create', args, ctx);
        const { first_source_id } = await cal.repeating.create(draft);
        return { ok: true, result: {
          created: true, calendar: slug, ...(first_source_id !== undefined ? { source_id: first_source_id } : {}), ...also,
          ...(said !== undefined ? { repeats: said.words, first_date: said.dates.first, last_date: said.dates.last ?? null,
            ...(said.dates.count !== undefined ? { dates: said.dates.count } : {}) } : {}),
          ...alertSet(alert, is_all_day),
          note: first_source_id !== undefined ? repeatLocalNote(repeat) : REPEAT_REMOTE_NOTE,
        } };
      } catch (e) { return repeatRefusal(e, check); }
    }
    // D-329 — a check makes the write's own checks, its calendar's included, and stops
    // before it calls the calendar. D-336 (spec §48) — which calendar on the account it goes
    // on is one of them: an account with several and no main one is refused before the owner
    // is asked, not after.
    if (check) {
      try {
        cal.checkCalendarCreate?.({ slug });
        await cal.defaultCalendar?.({ slug });
      } catch (e) { return invalidArgs(`calendar.create: ${e instanceof Error ? e.message : String(e)}`); }
      return WOULD_RUN;
    }
    try {
      const calendarId = cal.defaultCalendar ? await cal.defaultCalendar({ slug }) : DEFAULT_LOCAL_CALENDAR_ID;
      const also = await calendarAlsoThen(deps, 'calendar.create', args, ctx);
      const { source_id } = await cal.calendarCreate({
        slug,
        calendar_id: calendarId,
        event: {
          calendar_id: calendarId,
          summary,
          ...(words('description') !== '' ? { description: words('description') } : {}),
          ...(words('location') !== '' ? { location: words('location') } : {}),
          start_at: start,
          end_at: end,
          timezone,
          is_all_day,
          status: 'confirmed',
          ...(alert !== undefined ? { reminders: calendarAlertReminders(alert) } : {}),
        },
      });
      return { ok: true, result: { created: true, source_id, calendar: slug, ...alertSet(alert, is_all_day), ...also } };
    } catch (e) {
      return executionError(
        `calendar.create failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  };

/** 2026-12-24 — the alert a write set, in words, for its result. ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const alertSet = (minutes: number | null | undefined, isAllDay: boolean): { readonly alert?: string } =>
  minutes === undefined ? {} : { alert: minutes === null ? 'none' : calendarAlertWords(minutes, isAllDay) };
/** Recued's usual alert in words: "15 minutes before every event with a time". ⚠ Model-facing. */
const usualAlertSaid = (minutes: number): string =>
  minutes === 0 ? 'at the start of every event with a time' : `${calendarAlertWords(minutes)} every event with a time`;

/** A `calendar.update` call's event and what it changes. D-336 (spec §56) — the search's `record_id` names the event, and its
 *  calendar. Throws the refusal of a call that names no event or no change. */
const calendarUpdateCall = (deps: Pick<ChatToolHandlerDeps, 'getCollectionRegistry'>, args: Record<string, unknown>) => {
  const call = calendarChatUpdateInput(args);
  return { ...call, ...calendarEventOfRecordId(deps, call.source_id) };
};

/** The most dates of a repeat that are looked at: every day for two years. */
const SAME_TIME_DATES = 7 * LOCAL_CALENDAR_WEEKLY_LIMIT;
/** 2026-12-23 — the times a calendar call would take, on its event's clock, and of how many dates they are (`undefined` for a
 *  repeat with no end). None for an all-day event, for one called off, and for a change that moves nothing. */
const calendarTimesTaken = (
  deps: ChatToolHandlerDeps, tool: 'calendar.create' | 'calendar.update', args: Record<string, unknown>, zone: string | undefined,
): (CalendarClashRequest & { readonly of: number | undefined; readonly zone: string }) | undefined => {
  if (tool === 'calendar.update') {
    const { slug, source_id, patch } = calendarUpdateCall(deps, args);
    if (patch.status === 'cancelled') return undefined;
    const checked = deps.getCalendarWriteDeps?.()?.checkCalendarUpdate?.({ slug, source_id, patch });
    if (!checked || checked.event.is_all_day === true) return undefined;
    const { event, changes } = checked;
    // A title or a place takes no time. An event called off that is on again does.
    if (!changes.some((key) => key === 'start_at' || key === 'end_at') && !(changes.includes('status') && event.status === 'cancelled')) return undefined;
    const at = (key: 'start_at' | 'end_at'): number => typeof patch[key] === 'number' ? patch[key] : event[key];
    return { dates: [{ start_at: at('start_at'), end_at: at('end_at') }], exclude: { slug, source_id }, of: 1,
      zone: zone ?? (typeof patch.timezone === 'string' ? patch.timezone : event.timezone ?? 'UTC') };
  }
  const { start_at, end_at, timezone } = args;
  if (args.is_all_day === true || typeof start_at !== 'number' || typeof end_at !== 'number' || typeof timezone !== 'string') return undefined;
  const repeat = calendarCreateRepeat(args);
  if (repeat === undefined) return { dates: [{ start_at, end_at }], of: 1, zone: timezone.trim() };
  const given = { start_at, end_at, timezone, is_all_day: false };
  const dates = calendarRepeatSpans(repeat, { ...given, ...calendarEventOnFirstDate(given, repeat) }, SAME_TIME_DATES);
  return { dates, of: repeat.until_date === undefined || dates.length >= SAME_TIME_DATES ? undefined : dates.length, zone: timezone.trim() };
};

/** 2026-12-23 — what is at the same time as the event a calendar call would add or move, in words: for the owner's approval, and
 *  for the AI, which is told only what it could read itself. ⛔ Asked for football every Tuesday at 11:00, Chat put it over the
 *  History class on all 12 dates, and neither the approval nor the reply said a word. An event of the owner's own is told of, never
 *  refused: which of the two they go to is theirs to choose. A private one is not named, since an approval also goes out by message. `waiting`
 *  adds the new events that still wait for the owner, so two classes in one timetable at the same time show as well. */
const calendarSameTime = async (
  deps: ChatToolHandlerDeps, tool: 'calendar.create' | 'calendar.update', raw: unknown, ctx: ChatDispatchContext, waiting: boolean,
): Promise<{ readonly owner: string[]; readonly agent: string[] }> => {
  const none = { owner: [], agent: [] };
  try {
    const args = asObject(raw);
    const taken = args === null ? undefined : calendarTimesTaken(deps, tool, args, ctx.time_zone);
    if (taken === undefined) return none;
    const { of, zone, ...request } = taken;
    const occasions = deps.getOccasions?.();
    const saved: SameTimeEvent[] = (deps.getCalendarWriteDeps?.()?.clashes?.(request) ?? []).map(({ summary, slug, source_id, marked_private, ...at }) => ({ ...at,
      name: marked_private === true || slug !== undefined && source_id !== undefined && occasions?.eventPrivate?.(slug, source_id) === true
        ? 'A private event' : summary }));
    const author = ctx.execution_source ? authoringContractId(ctx.execution_source) : undefined;
    const asked = (waiting ? await deps.getWaitingCalls?.('calendar.create') ?? [] : []).flatMap((call) => {
      const mine = author !== undefined && authoringContractId(call.execution_source) === author;
      let theirs: ReturnType<typeof calendarTimesTaken>;
      try { theirs = calendarTimesTaken(deps, 'calendar.create', call.args, undefined); } catch { return []; }
      return (theirs?.dates ?? []).flatMap(({ start_at, end_at }) => {
        const on = request.dates.flatMap((date, index) => start_at < date.end_at && end_at > date.start_at ? [index] : []);
        return on.length === 0 ? [] : [{ mine, event: { name: String(call.args.summary).trim(), start_at, end_at, on, waiting: true as const } }];
      });
    });
    const readable = isCollectionReadGrantedForDispatch(deps, ctx, 'calendar') ? saved : [];
    return { owner: sameTimeLines([...saved, ...asked.map(({ event }) => event)], of, zone, 'also waiting for your yes'),
      agent: sameTimeLines([...readable, ...asked.filter(({ mine }) => mine).map(({ event }) => event)], of, zone, 'also waiting for approval') };
  } catch (error) {
    // Told, never a gate: a lookup that fails tells nothing.
    console.warn(`[chat] what is at the same time as ${tool}'s event was not read: ${error instanceof Error ? error.message : String(error)}`);
    return none;
  }
};
/** The same for a write's result, read before it saves: a call the owner was not asked about ("Allow in this chat") shows them no
 *  approval, so the reply is where they hear of it. ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const calendarAlsoThen = async (
  deps: ChatToolHandlerDeps, tool: 'calendar.create' | 'calendar.update', args: unknown, ctx: ChatDispatchContext,
): Promise<{ readonly also_at_that_time?: string[] }> => {
  const { agent } = await calendarSameTime(deps, tool, args, ctx, false);
  return agent.length > 0 ? { also_at_that_time: agent } : {};
};
/** ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const calendarSameTimeNotices = async (
  deps: ChatToolHandlerDeps, tool: 'calendar.create' | 'calendar.update', args: unknown, ctx: ChatDispatchContext,
): Promise<HeldCallNotices | undefined> => {
  const { agent } = await calendarSameTime(deps, tool, args, ctx, true);
  return agent.length === 0 ? undefined
    : { agent: `At the same time there is already: ${agent.join(' · ')}. The approval says so too. Tell the user.` };
};

/** Slice 2 — `calendar.update`. PATCH semantics: only the fields sent change. */
const createCalendarUpdateHandler =
  (deps: ChatToolHandlerDeps, check = false): Tier1Handler =>
  async (raw, ctx) => {
    const cal = deps.getCalendarWriteDeps?.();
    if (!cal) return executionError('calendar write path unavailable');
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');

    let call: ReturnType<typeof calendarUpdateCall>;
    try { call = calendarUpdateCall(deps, args); }
    catch (error) { return invalidArgs(error instanceof Error ? error.message : String(error)); }
    const { slug, source_id: sourceId, patch } = call;

    if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, CALENDAR_UPDATE_OP_ID)) {
      return neededSwitchOff('calendar.update', CALENDAR_UPDATE_OP_ID, ctx.execution_source);
    }

    // D-329 — a check makes the write's own checks, its calendar's included: the event is
    // there, and the change leaves it ending after it starts.
    // 2026-12-07 (the owner: "go ahead with A") — and an update the event already has is refused, before the owner is asked
    //   and before a run calls the calendar (`calendarUpdateChanges`). A run whose check throws leaves the refusal to the
    //   calendar's own call, as before.
    let checked: void | CalendarUpdateCheck;
    try { checked = cal.checkCalendarUpdate?.({ slug, source_id: sourceId, patch }); }
    catch (e) {
      // Every later date, or none: the calendar's own call below changes the one date.
      if (check || args.all_later_dates === true) return invalidArgs(`calendar.update: ${e instanceof Error ? e.message : String(e)}`);
      checked = undefined;
    }
    if (args.all_later_dates === true && Object.keys(patch).some((key) => key !== 'alert_minutes')) {
      return invalidArgs('Nothing was changed: `all_later_dates` is for `alert_minutes_before` alone. Any other change is made one date at a time, '
        + 'or by the user in Data → Calendar, where a repeating event can be moved or ended from a date on.');
    }
    const alert = patch.alert_minutes as number | null | undefined, usual = cal.usualAlertMinutes?.({ slug, source_id: sourceId });
    // An event that happens once is its only date.
    const later = args.all_later_dates === true && checked?.event.is_recurring === true;
    const refused = checked && alert !== undefined ? calendarAlertRefusal(cal, call, checked, alert, later, (deps.now ?? Date.now)()) : undefined;
    if (refused !== undefined) return invalidArgs(refused);
    if (checked && !later && checked.changes.length === 0) return invalidArgs(calendarAlreadySo(checked.event, patch, ctx.time_zone));
    if (check) {
      const asked = alert === undefined || Object.keys(patch).length > 1 ? undefined : await alertAskedAlready(deps, cal, call, alert, ctx);
      return asked === undefined ? WOULD_RUN : invalidArgs(asked);
    }
    try {
      const said = alertSet(alert, checked?.event.is_all_day === true);
      if (later) {
        // ⛔ Outside the one-event review the owner's yes is held to: this writes every date, each at the version it has now.
        const dates = await withResourceReview(undefined, () => cal.seriesAlerts!.set({ slug, source_id: sourceId }, alert!));
        return { ok: true, result: { updated: true, source_id: sourceId, calendar: slug, fields: Object.keys(patch), ...said, dates } };
      }
      const also = await calendarAlsoThen(deps, 'calendar.update', args, ctx);
      const { source_id, deleted } = await cal.calendarUpdate({ slug, source_id: sourceId, patch });
      return {
        ok: true,
        // D-336 (spec §56) — an Outlook event cancelled is deleted: say so, so the model does not
        // look for it again. ⚠ Model-facing.
        result: deleted === true
          ? {
            cancelled: true, deleted: true, source_id, calendar: slug,
            note: 'Outlook keeps no cancelled events, so it was deleted. If the user organized it, '
              + 'Outlook sends its guests a cancellation.',
          }
          : { updated: true, source_id, calendar: slug, fields: Object.keys(patch), ...said,
            ...(alert != null && usual != null && checked?.alert.sent_by === 'calendar' && checked.event.is_all_day !== true
              ? { note: `That calendar sends this alert. Recued also alerts the user ${usualAlertSaid(usual)}.` } : {}), ...also },
      };
    } catch (e) {
      return executionError(
        `calendar.update failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  };

/** 2026-12-07 (the owner: "go ahead with A") — why an update the event already has is refused, before the owner is asked.
 *  In the §36 season the strength session moved to Friday at 16:00 on Thursday, by an evening's close, was moved there
 *  again on three later evenings: each time a new approval card for nothing. Told only "the event already says that, so
 *  nothing would change", the turn that had repeated it moved Friday's session to Saturday instead 2 of 8 times, reading
 *  the old request's "today … tomorrow" from the day it was in (replayed, Qwen); named and timed, the same 2 of 8; told
 *  the move asked for is already made, and not to move another event in its place unless the user asks for that now,
 *  1 of 24 (as captured, with no refusal, 2 of 24 moved it to Saturday and 16 of 24 made the same move again). A private
 *  event is not named. ⚠ Model-facing — see `chat-prompt-optimization-log.md`. */
const calendarAlreadySo = (event: CalendarUpdateCheck['event'], patch: Record<string, unknown>, timeZone: string | undefined): string => {
  const moved = patch.start_at !== undefined || patch.end_at !== undefined;
  const title = event.marked_private !== true && typeof event.summary === 'string' && event.summary.trim() !== ''
    ? `“${event.summary.trim()}”` : 'The event';
  const change = moved ? 'move' : 'change';
  return `calendar.update: ${title} already ${moved ? eventWhenWords(event, timeZone) : 'says that'}, as you sent: the ${change} asked `
    + `for is already made, so nothing would change. Do not ${change} another event in its place unless the user asks for that now.`;
};

/** 2026-12-24 — why an alert asked for is not set, `later` being on this date and every later one: another calendar sends it, the event has
 *  begun, or each date has it, Recued's usual one being that very alert too. Undefined when it would be. ⚠ Model-facing — see
 *  `chat-prompt-optimization-log.md`. */
const calendarAlertRefusal = (
  cal: CalendarWriteDeps, { slug, source_id, patch }: ReturnType<typeof calendarUpdateCall>, { event, alert, changes }: CalendarUpdateCheck,
  minutes: number | null, later: boolean, now: number,
): string | undefined => {
  const usual = cal.usualAlertMinutes?.({ slug, source_id });
  if (later && (alert.sent_by === 'calendar' || cal.seriesAlerts === undefined)) {
    return 'Nothing was changed: this event\'s own calendar sends its alerts, so the user sets one for all its dates there. You can set one date\'s without `all_later_dates`.'
      + (usual == null ? '' : ` Recued itself already alerts the user ${usualAlertSaid(usual)}, these dates included: tell them so.`);
  }
  let set: ReadonlyArray<readonly number[] | undefined> = [alert.set];
  try { if (later) set = cal.seriesAlerts!.dates({ slug, source_id }).alerts; } catch (e) { return `Nothing was changed. ${errorText(e)}`; }
  if (minutes !== null && (patch.start_at as number | undefined ?? event.start_at) <= now) {
    return 'Nothing was changed: that event has begun, so no alert can come before it. For a repeating event, use its next date.';
  }
  // Moved or renamed as well, there is a change to make.
  if (changes.some((key) => key !== 'reminders')) return undefined;
  if (set.every((own) => own !== undefined && own.join() === (minutes ?? []).toString())) {
    return `calendar.update: nothing would change. ${minutes === null ? 'No alert is set there already' : `That alert is set there already: ${calendarAlertWords(minutes, event.is_all_day === true)}`}. Tell the user so.`;
  }
  return alert.sent_by === 'recued' && event.is_all_day !== true && minutes !== null && minutes === usual && set.every((own) => own === undefined)
    ? `calendar.update: nothing needs to change. Recued already alerts the user ${usualAlertSaid(minutes)}, ${set.length > 1 ? 'these dates' : 'this one'} included. Tell the user so.`
    : undefined;
};

/** 2026-12-24 — why an alert is not asked for twice: the AI's own change of every later date, still waiting for the owner, sets it on this
 *  date as well. ⛔ A class on Wednesdays and Saturdays is one event. Asked for an alert before each lesson, DeepSeek held a change for
 *  each weekday (4 of 4), and the second failed once the first had run. ⚠ Model-facing — see `chat-prompt-optimization-log.md`. */
const alertAskedAlready = async (
  deps: ChatToolHandlerDeps, cal: CalendarWriteDeps, { slug, source_id }: ReturnType<typeof calendarUpdateCall>, minutes: number | null, ctx: ChatDispatchContext,
): Promise<string | undefined> => {
  const author = ctx.execution_source ? authoringContractId(ctx.execution_source) : undefined;
  let waiting: readonly WaitingTier1Call[];
  try { waiting = await deps.getWaitingCalls?.('calendar.update') ?? []; } catch { return undefined; }
  for (const { args, execution_source } of waiting) {
    if (args.all_later_dates !== true || author === undefined || authoringContractId(execution_source) !== author) continue;
    try {
      const theirs = calendarUpdateCall(deps, args);
      // Its own call is no other one: that is asked again as any call is.
      if (theirs.slug !== slug || theirs.source_id === source_id || theirs.patch.alert_minutes !== minutes) continue;
      const { source_ids, count, days } = cal.seriesAlerts!.dates(theirs);
      if (source_ids.includes(source_id)) {
        return `Nothing more to ask: this date is of the same repeating event as the change that waits for the user's yes, which sets this alert on all ${String(count)} dates`
          + `${days.length > 0 ? `, on ${pursuitDaysWords(days)}` : ''}. Send no other change for it.`;
      }
    } catch { /* A waiting call that no longer names an event says nothing of this one. */ }
  }
  return undefined;
};

const WORK_CREATE_KINDS = ['task', 'note', 'commitment', 'project'] as const;
type WorkCreateKind = (typeof WORK_CREATE_KINDS)[number];

/** Each kind's one date — named when a date is sent to the wrong kind. */
const WORK_DATE_FIELD: Readonly<Record<WorkCreateKind, string | undefined>> = {
  task: 'due_at', project: 'target_completion_at', commitment: 'promised_for_at', note: undefined,
};
const wrongKindDate = (tool: string, field: string, owner: WorkCreateKind, kind: WorkCreateKind) =>
  invalidArgs(
    `${tool}: \`${field}\` applies to a ${owner} only`
    + (WORK_DATE_FIELD[kind] !== undefined
      ? ` — a ${kind}'s date is \`${WORK_DATE_FIELD[kind]}\``
      : ` — a ${kind} has no date`),
  );
/** A canonical email — the key a contact is kept under. A name is not one. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

const isWorkCreateKind = (v: unknown): v is WorkCreateKind =>
  typeof v === 'string' && (WORK_CREATE_KINDS as readonly string[]).includes(v);

/** Slice 1 — the local zero-config write. Creates one `task` / `note` /
 *  `commitment` / `project` in the owner's own work graph through the SAME
 *  `handleWorkEntityUpsert` the webclient's own Create button uses, so there is
 *  one validation path, one dispatcher and one audit story rather than a chat
 *  shortcut beside them.
 *
 *  ⛔ `execution_source` is passed as the `callerSource` that handler documents
 *  as "SERVER-DERIVED … never caller-supplied". A chat turn's source IS
 *  server-derived (the orchestrator builds it from the authenticated channel),
 *  which is exactly the contract that argument wants. It is NOT read from the
 *  model's arguments, and the handler strips any forged `origin_execution_source`
 *  off the wire regardless. */
const createWorkCreateHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => workCreate(deps, raw, ctx);

/** D-329 — what a `work.create` call would be refused for, asked before the owner is asked
 *  to approve it (the registry's `checkBeforeAsking`): the handler's own checks, stopped
 *  just before the write, so the check and the run cannot disagree. `null` when it would
 *  run. ⛔ Found live (2026-10-25): an AI sent an asset's details as `body`, the owner
 *  approved, and only then did the create refuse `body`. */
export const checkWorkCreate = async (
  deps: ChatToolHandlerDeps,
  raw: unknown,
  ctx: ChatDispatchContext,
): Promise<ChatDispatchResult | null> => {
  const checked = await workCreate(deps, raw, ctx, true);
  return checked === WOULD_RUN ? null : checked;
};

const workCreate = async (
  deps: ChatToolHandlerDeps,
  raw: unknown,
  ctx: ChatDispatchContext,
  check = false,
): Promise<ChatDispatchResult> => {
  const crud = deps.getWorkEntityCrudDeps?.();
  if (!crud) return executionError('work-entity write path unavailable');
  const args = asObject(raw);
  if (!args) return invalidArgs('args must be an object');

  const kind = args.kind;
  if (kind === 'asset') return createAssetFromChat(deps, args, ctx, check);
  // D-407 slice 1 — an occasion is no work row: Yours keeps it.
  if (kind === 'occasion') return createOccasionFromChat(deps, args, ctx, check);
  if (!isWorkCreateKind(kind)) {
    return invalidArgs(
      `work.create requires kind to be one of ${[...WORK_CREATE_KINDS, 'asset', 'occasion'].join(' / ')}`,
    );
  }
  for (const name of OCCASION_CREATE_FIELDS) {
    if (args[name] !== undefined) return invalidArgs(`work.create: \`${name}\` applies to an occasion only`);
  }
  for (const name of ['type', 'dates', 'readings', 'holder_email', 'attributes', 'place', 'belongs_to'] as const) {
    if (args[name] !== undefined) return invalidArgs(`work.create: \`${name}\` applies to an asset only`);
  }

  const title = typeof args.title === 'string' ? args.title.trim() : '';
  const body = typeof args.body === 'string' ? args.body.trim() : '';
  // A note IS its body; everything else is identified by its title. Refusing
  // here rather than at the dispatcher keeps the model's error specific to the
  // field it actually omitted.
  if (kind === 'note' ? body.length === 0 : title.length === 0) {
    return invalidArgs(
      kind === 'note'
        ? 'work.create requires a non-empty body for a note'
        : `work.create requires a non-empty title for a ${kind}`,
    );
  }

  if (!admitWorkEntityCreate(deps.getOpAdmissionGate?.(), ctx.execution_source, kind)) {
    return neededSwitchOff('work.create', workEntityCreateOp(kind), ctx.execution_source);
  }

  // ⛔ EVERY FIELD GOES WHERE ITS KIND KEEPS IT, OR IS REFUSED — as in
  // `work.update`. A create dispatcher ignores what it does not have: a
  // project's `body` and date were dropped behind `created: true`, and a
  // commitment could not be created at all (no direction, no derivation, its
  // words not in `statement`). `input` is in the dispatcher's words, `fields`
  // in the tool's.
  const input: Record<string, unknown> = { kind };
  const fields: string[] = [];
  const put = (argName: string, field: string, value: unknown): void => {
    input[field] = value;
    fields.push(argName);
  };
  if (title.length > 0) put('title', kind === 'commitment' ? 'statement' : 'title', title);
  if (body.length > 0) {
    if (kind === 'commitment') {
      return invalidArgs('work.create: a commitment has no `body` — what was promised is its `title`');
    }
    put('body', kind === 'project' ? 'description' : 'body', body);
  }
  if (typeof args.due_at === 'number' && Number.isFinite(args.due_at)) {
    if (kind !== 'task') return wrongKindDate('work.create', 'due_at', 'task', kind);
    put('due_at', 'due_at', args.due_at);
  } else if (args.due_at !== undefined && args.due_at !== null) {
    return invalidArgs('work.create: `due_at` is the day "YYYY-MM-DD", or the day and time on the user\'s clock "YYYY-MM-DDTHH:mm"');
  }
  // 2026-12-06 (D-342 §35, §37) — the pursuits a task is a step toward.
  const pursuitList = pursuitIdsArg(args);
  if (pursuitList !== undefined) {
    if (kind !== 'task') return invalidArgs(`work.create: a ${kind} has no \`pursuit_ids\`: only a task is a step toward a pursuit`);
    if (pursuitList === null) return invalidArgs('work.create: `pursuit_ids` lists the ids of pursuits');
    put('pursuit_ids', 'pursuit_ids', pursuitList);
  }
  if (args.project_id !== undefined) {
    const under = underProject(crud, 'work.create', kind, args.project_id);
    if ('refused' in under) return invalidArgs(under.refused);
    put('project_id', under.field, under.value);
  }
  // A project's target is a DAY — asked for as one, stored as its UTC midnight.
  if (args.target_completion_at !== undefined) {
    if (kind !== 'project') return wrongKindDate('work.create', 'target_completion_at', 'project', kind);
    const day = typeof args.target_completion_at === 'string'
      ? calendarDayMs(args.target_completion_at.trim())
      : null;
    if (day === null) {
      return invalidArgs('work.create: `target_completion_at` must be a date as YYYY-MM-DD');
    }
    put('target_completion_at', 'target_completion_at', day);
  }
  // A promise is for a day or an exact time — never a time without its zone.
  if (args.promised_for_at !== undefined) {
    if (kind !== 'commitment') return wrongKindDate('work.create', 'promised_for_at', 'commitment', kind);
    const when = typeof args.promised_for_at === 'string' ? dueTextMs(args.promised_for_at) : null;
    if (when === null) {
      return invalidArgs(
        'work.create: `promised_for_at` must be a date as YYYY-MM-DD, or a time with its offset',
      );
    }
    put('promised_for_at', 'promised_for_at', when);
  }
  if (args.counterparty_email !== undefined) {
    if (kind !== 'commitment') {
      return invalidArgs('work.create: `counterparty_email` applies to a commitment only');
    }
    const email = typeof args.counterparty_email === 'string'
      ? args.counterparty_email.trim().toLowerCase()
      : '';
    if (!EMAIL_SHAPE.test(email)) {
      return invalidArgs('work.create: `counterparty_email` must be an email address — never a name');
    }
    put('counterparty_email', 'counterparty_contact_id', email);
  }
  if (args.direction !== undefined && kind !== 'commitment') {
    return invalidArgs('work.create: `direction` applies to a commitment only');
  }
  if (kind === 'commitment') {
    // A commitment is WHO promised WHAT. `direction` has no default: a guess
    // would file the user's own promise as one owed to them, or the reverse.
    if (typeof args.direction !== 'string' || !COMMITMENT_DIRECTION_SET.has(args.direction as never)) {
      return invalidArgs(
        'work.create requires `direction` for a commitment: `outbound` (the user promised it), '
          + '`inbound` (someone promised it to the user) or `internal`',
      );
    }
    put('direction', 'direction', args.direction);
    // The user said so: every commitment made here is theirs to have declared.
    input.derivation = 'user_declared';
  }

  if (check) return WOULD_RUN;
  try {
    const res = await handleWorkEntityUpsert(
      crud,
      input as unknown as Parameters<typeof handleWorkEntityUpsert>[1],
      ctx.execution_source,
    );
    const entity = res.entity as { id?: string; _kind?: string } | undefined;
    return {
      ok: true,
      result: {
        created: true,
        kind,
        ...(entity?.id !== undefined ? { id: entity.id } : {}),
        fields,
      },
    };
  } catch (e) {
    return executionError(
      `work.create failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
};

const CHAT_ASSET_TYPE_WORDS: AssetTypeWords = {
  holder: '`holder_email`, the email address of the person it belongs to', describe: 'work.type',
};
const ASSET_CREATE_ARGS: ReadonlySet<string> = new Set(['kind', 'type', 'title', 'dates', 'readings', 'holder_email', 'attributes', 'place', 'belongs_to', 'body', 'how_often',
  'days', 'evening', 'private', 'milestone', 'milestone_ideas']);
const ASSET_UPDATE_ARGS: ReadonlySet<string> = new Set(['kind', 'id', 'title', 'body', 'dates', 'readings', 'conditions', 'attributes', 'place', 'belongs_to', 'ended_as', 'how_often',
  'days', 'evening', 'private', 'milestone', 'milestone_ideas', 'end_pause', 'returned']);
/** How a pursuit's ending reads to the owner, as Yours names it (D-342 ruling 8). */
const PURSUIT_ENDING_WORDS: Readonly<Record<PursuitEnding, string>> = { reached: 'Reached', let_go: 'Let go' };
const isPursuitEnding = (value: unknown): value is PursuitEnding => (PURSUIT_ENDINGS as readonly unknown[]).includes(value);
/** 2026-12-01 (the owner: "can pursuits be created via chat? if it can then the how often should be able to change,
 *  otherwise if webclient is the only way to create a pursuit, then how often will stay at webclient") — a pursuit's
 *  How often as Yours names its choices. The chat proposes a pursuit (D-342 slice 4), so it sets How often too: when it
 *  creates one, and after, on the owner's own yes (`aiWriteSource`), as it ends one. */
// 2026-12-08 (D-342 §50; the owner: "go with the chat slice") — and Off (§47), which the chat sets too, on the owner's yes.
const isPursuitHowOften = (value: unknown): value is PursuitChatHowOften =>
  typeof value === 'string' && Object.hasOwn(PURSUIT_CHAT_RHYTHMS, value);
/** Why a call may not set a pursuit's How often, if it may not: a value that is not a choice, or a call the owner does not
 *  answer themselves (a chat under a contract, whose approvals are its own). A check asks whose call it is; a run, whether
 *  the owner said yes. */
const howOftenRefusal = (tool: string, value: unknown, ctx: ChatDispatchContext, check: boolean): string | undefined => {
  if (!isPursuitHowOften(value)) return `${tool}: \`how_often\` is \`slowly\`, \`weekly\`, \`daily\`, \`monthly\` or \`off\``;
  if (check ? !ownersCall(ctx) : !ownerApproved(ctx)) {
    return `${tool}: only the user sets how often a pursuit comes up, with their own yes, and this conversation's approvals are its own. `
      + 'Leave `how_often` out, and tell the user they can set How often on the pursuit in Yours';
  }
  return undefined;
};
/** 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of
 *  weekend or every x day?") — why a call may not set a pursuit's Days of week (`settings.days`), if it may not: a value
 *  that is not one or more days of the week, none twice, or a call the owner does not answer themselves, as How often. */
const daysRefusal = (tool: string, value: unknown, ctx: ChatDispatchContext, check: boolean): string | undefined => {
  if (!isPursuitDays(value)) {
    return `${tool}: \`days\` is a list of one or more days of the week, none twice, each ${PURSUIT_DAYS.map((day) => `\`${day}\``).join(', ')}, `
      + 'such as ["sat","sun"]';
  }
  if (check ? !ownersCall(ctx) : !ownerApproved(ctx)) {
    return `${tool}: only the user sets which days a pursuit comes up on, with their own yes, and this conversation's approvals are its own. `
      + 'Leave `days` out, and tell the user they can set Days of week on the pursuit in Yours';
  }
  return undefined;
};
/** A pursuit's Days of week as it is saved: Monday first, and none (`undefined`) for all seven, which is every day. */
const savedDays = (days: readonly PursuitDay[]): PursuitDay[] | undefined =>
  PURSUIT_DAYS.length === new Set(days).size ? undefined : PURSUIT_DAYS.filter((day) => days.includes(day));
/** 2026-12-02 (the owner: "go ahead with all those still open items") — a pursuit's two switches as Yours names them,
 *  Ask me in the evening (`settings.evening`) and Private (`settings.sensitive`), which the chat sets as it sets How often:
 *  when it creates one, and after, on the owner's own yes. */
// 2026-12-06 (D-342 §39) — and Milestone (`settings.milestone`): a dated checkpoint on the path of the pursuit it is part of.
const PURSUIT_SWITCHES = { evening: { setting: 'evening', words: 'Ask me in the evening' }, private: { setting: 'sensitive', words: 'Private' },
  milestone: { setting: 'milestone', words: 'Milestone' },
  // 2026-12-08 (D-342 §50) — and Milestone ideas (§47), on when unset.
  milestone_ideas: { setting: 'milestone_ideas', words: 'Milestone ideas', on_by_default: true } } as const;
type PursuitSwitch = keyof typeof PURSUIT_SWITCHES;
/** How the owner's card shows each value. */
const PURSUIT_SWITCH_WORDS: Readonly<Record<PursuitSwitch, Readonly<Record<'true' | 'false', string>>>> = {
  evening: { true: 'Ask me in the evening', false: 'Not asked in the evening' }, private: { true: 'Private', false: 'Not private' },
  milestone: { true: 'A milestone: a date on the path', false: 'Not a milestone' },
  milestone_ideas: { true: 'Milestone ideas', false: 'No milestone ideas' },
};
const pursuitSwitchRefusal = (tool: string, name: PursuitSwitch, value: unknown, ctx: ChatDispatchContext, check: boolean): string | undefined => {
  if (typeof value !== 'boolean') return `${tool}: \`${name}\` is \`true\` or \`false\``;
  if (check ? !ownersCall(ctx) : !ownerApproved(ctx)) {
    return `${tool}: only the user sets ${PURSUIT_SWITCHES[name].words} on a pursuit, with their own yes, and this conversation's approvals are its own. `
      + `Leave \`${name}\` out, and tell the user they can set ${PURSUIT_SWITCHES[name].words} on the pursuit in Yours`;
  }
  return undefined;
};
/** What ends with a pursuit: the parts its retirement walks (`retireAsset`), each live one whose retirement
 *  is `part`, and their own. */
/** 2026-12-06 (D-342 §37) — the pursuits a task call names: `pursuit_ids`, or a lone `pursuit_id` as one; `undefined` for
 *  none named, `null` for a list that is no list of ids. */
const pursuitIdsArg = (args: Record<string, unknown>): string[] | null | undefined => {
  const raw = args.pursuit_ids ?? (args.pursuit_id ?? undefined);
  if (raw === undefined || raw === null) return undefined;
  const list = (Array.isArray(raw) ? raw : [raw]).map((id) => (typeof id === 'string' ? id.trim() : ''));
  return list.length > 0 && list.every((id) => id.length > 0) ? list : null;
};
const partsEndingWith = (store: Pick<WorkEntityCrudRpcDeps['store'], 'listAssetChildren'>, asset: Asset): Asset[] => {
  const parts: Asset[] = []; const seen = new Set([asset.id]);
  const walk = (id: string): void => {
    for (const child of store.listAssetChildren(id)) {
      if (seen.has(child.id) || child.deleted_at != null || !['active', 'lent'].includes(child.status) || child.retirement !== 'part') continue;
      seen.add(child.id); parts.push(child); walk(child.id);
    }
  };
  walk(asset.id);
  return parts;
};
/** How much of what the user said about a thing the AI may keep on it. */
const ASSET_ATTRIBUTES_MAX = 20;
const ASSET_ATTRIBUTE_TEXT_MAX = 500;
const ASSET_NAME_MAX = 200;
const ASSET_NOTE_MAX = 2000;
const ASSET_PLACE_MAX = 200;
/** The longest unit `validateAsset` takes. */
const ASSET_UNIT_MAX = 80;

/** An asset argument refused, in its tool's words; the handler answers `invalidArgs`. */
class AssetArgRefusal extends Error {}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const listedNames = (names: readonly string[]): string => {
  const shown = names.map((name) => `\`${name}\``);
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
};
/** Where an AI's facts about an asset came from: its chat, or the AI app's token. */
/** The ref an AI's asset write keeps as its source (`field_sources`): its conversation's, or its app's. */
export const aiAssetSourceRef = (ctx: ChatDispatchContext): string =>
  ctx.channel === 'mcp_wire' ? `mcp:${ctx.mcp_token_id ?? 'agent'}` : `chat:${ctx.session_id ?? 'turn'}`;

/** An attribute's name as Yours keeps one: lower-case words joined by underscores, so
 *  "Frame size" is `frame_size`. ⛔ The Yours form refuses any other name on save, so one
 *  an AI wrote another way would stop the owner saving the thing's details. */
const assetAttributeName = (tool: string, given: string): string => {
  const name = given.trim().toLowerCase().replace(/[\s-]+/gu, '_');
  if (!/^[a-z][a-z0-9_]{0,63}$/u.test(name)) {
    throw new AssetArgRefusal(`${tool}: name each attribute in lower-case letters, digits and underscores, starting with a letter, such as \`frame_size\``);
  }
  if (name === ASSET_DOCUMENT_DETAILS_ATTRIBUTE) throw new AssetArgRefusal(`${tool}: \`${name}\` belongs to a document attached in Yours`);
  return name;
};
/** What the user said about a thing, by name, kept where Yours keeps the owner's own
 *  details: plain values, plus the bounded keyword list. On an update, `null`
 *  removes one. Keyword edits replace this asset's additions, never type defaults. */
const assetAttributesArg = (tool: string, raw: unknown, removable: boolean): Record<string, string | number | boolean | string[] | null> => {
  const attributes: Record<string, string | number | boolean | string[] | null> = {};
  if (raw === undefined) return attributes;
  if (!isPlainObject(raw)) throw new AssetArgRefusal(`${tool}: \`attributes\` must be an object of named details, such as {"brand": "Trek"}`);
  const entries = Object.entries(raw);
  if (entries.length > ASSET_ATTRIBUTES_MAX) throw new AssetArgRefusal(`${tool}: send at most ${ASSET_ATTRIBUTES_MAX} attributes at a time`);
  for (const [given, value] of entries) {
    const name = assetAttributeName(tool, given);
    if (Object.hasOwn(attributes, name)) throw new AssetArgRefusal(`${tool}: \`attributes\` names \`${name}\` twice`);
    if (name === ASSET_SEARCH_TERMS) {
      try { const terms = parseAssetSearchTerms(value); attributes[name] = terms.length ? terms : null; }
      catch (error) { throw new AssetArgRefusal(`${tool}: \`attributes.${ASSET_SEARCH_TERMS}\`: ${(error as Error).message}`); }
    }
    else if (typeof value === 'string' && value.trim().length > 0 && [...value.trim()].length <= ASSET_ATTRIBUTE_TEXT_MAX) attributes[name] = value.trim();
    else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) attributes[name] = value;
    else if (value === null && removable) attributes[name] = null;
    else {
      throw new AssetArgRefusal(`${tool}: \`attributes.${name}\` must be text of at most ${ASSET_ATTRIBUTE_TEXT_MAX} characters, a number or true/false${removable ? ', or null to remove it' : ''}`);
    }
  }
  return attributes;
};
/** A note about the thing, kept as `attributes.note`. */
const assetNoteArg = (tool: string, raw: unknown, attributes: Record<string, unknown>): string | undefined => {
  const note = typeof raw === 'string' ? raw.trim() : raw;
  if (note === undefined) return undefined;
  if (typeof note !== 'string' || note.length === 0 || [...note].length > ASSET_NOTE_MAX) {
    throw new AssetArgRefusal(`${tool}: \`body\` is a note about the asset, of at most ${ASSET_NOTE_MAX} characters`);
  }
  if (Object.hasOwn(attributes, 'note')) throw new AssetArgRefusal(`${tool}: give an asset its note once, as \`body\` or as \`attributes.note\``);
  return note;
};
const assetPlaceArg = (tool: string, raw: unknown): string | undefined => {
  const place = typeof raw === 'string' ? raw.trim() : raw;
  if (place !== undefined && (typeof place !== 'string' || place.length === 0 || [...place].length > ASSET_PLACE_MAX)) {
    throw new AssetArgRefusal(`${tool}: \`place\` says where it is kept, such as "the garage", in at most ${ASSET_PLACE_MAX} characters`);
  }
  return place;
};
/** What a thing is part of or covers (`belongs_to`): another live asset, by its id as
 *  `work.search` returned it or a local one. The thing then shares that one's place, and
 *  follows it when it is sold or retired: a part is retired with it, and a policy is
 *  given a reminder to cancel or transfer (`retireAsset`). */
const assetParentArg = (tool: string, raw: unknown, assetById: (id: string) => Asset, self?: string): string | undefined => {
  if (raw === undefined) return undefined;
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (id.length === 0) throw new AssetArgRefusal(`${tool}: \`belongs_to\` is the id of another thing they own, as \`work.search\` returned it`);
  let parent: Asset;
  try {
    parent = assetById(id);
  } catch (e) {
    throw new AssetArgRefusal(`${tool}: \`belongs_to\` names no thing they own (${e instanceof Error ? e.message : String(e)}). Find it with \`work.search\``);
  }
  if (parent.id === self) throw new AssetArgRefusal(`${tool}: a thing cannot belong to itself`);
  return parent.id;
};
/** The unit a reading is recorded in, as the Yours reading form holds the owner to it:
 *  its last reading's, else the one its reminders read it in. `null` when those
 *  reminders disagree; `undefined` when any unit will do. */
const assetReadingUnit = (field: string, last: AssetReading | null | undefined, rules: readonly AssetRule[]): string | null | undefined => {
  if (last) return last.unit;
  const units = [...new Set(rules.flatMap((rule) => rule.when.kind === 'objective' && rule.when.field === field ? [rule.when.unit] : []))];
  return units.length > 1 ? null : units[0];
};
/** When a reading was observed, as epoch ms: a time the AI gave with its offset; a day,
 *  at its noon in the turn's zone (UTC on the MCP wire, which has none), or now while
 *  that noon is still to come; or now. `null` for a time that has not happened yet. */
const assetReadingTime = (raw: unknown, now: number, timeZone: string | undefined): number | null => {
  if (raw === undefined) return now;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 10 && calendarDayMs(text) !== null) {
    const start = zonedWallClockToEpochMs(`${text}T00:00`, timeZone ?? 'UTC');
    const noon = zonedWallClockToEpochMs(`${text}T12:00`, timeZone ?? 'UTC');
    return start === null || noon === null || start > now ? null : Math.min(noon, now);
  }
  const at = unambiguousDateMs(text);
  return at !== null && at <= now ? at : null;
};
/** 2026-12-19 — a time, a distance or a weight (`pursuit-target`): a number without its unit is not read in one of
 *  these, as 5 could be km or mi. */
const measuredUnit = (unit: string): boolean => ['s', 'm', 'kg'].some((base) => pursuitAmountIn(1, unit, base) !== undefined);
/** 2026-12-19 — the unit on file spelled another way: singular or plural ("unit" for "units"), or another name of a
 *  time, a distance or a weight of the same size ("kms" for "km"). Letters' case is kept: MW is not mW. */
const sameUnit = (given: string, kept: string): boolean =>
  given === `${kept}s` || kept === `${given}s` || given === `${kept}es` || kept === `${given}es`
  || (measuredUnit(kept) && pursuitAmountIn(1, given, kept) === 1);
/** Readings the user gave, each recorded as the Yours form records the owner's: a number
 *  in the unit its field is read in, at the time it was observed. */
const assetReadingsArg = (
  tool: string,
  raw: Record<string, unknown>,
  unitOf: (field: string) => string | null | undefined,
  now: number,
  timeZone: string | undefined,
): Record<string, AssetReading> => {
  const readings: Record<string, AssetReading> = {};
  for (const [field, given] of Object.entries(raw)) {
    const named = `\`readings.${field}\``;
    const kept = unitOf(field);
    // 2026-12-19 — the call that goes, in the unit on file when there is one.
    const shape = `{"value": <the number>, "unit": "${typeof kept === 'string' ? kept : '<its unit>'}"}`;
    if (!isPlainObject(given) || Object.keys(given).some((key) => !['value', 'unit', 'as_of'].includes(key))) {
      throw new AssetArgRefusal(`${tool}: ${named} is ${shape}, with \`as_of\` unless it was read just now`);
    }
    const value = given.value;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new AssetArgRefusal(`${tool}: ${named}.value is the number read; leave out a reading the user did not give`);
    }
    let unit = typeof given.unit === 'string' ? given.unit.trim() : '';
    // 2026-12-19 (the owner: "if it is not working properly, meaning we have an implementation gap to look into,
    //   considering other user may use weaker model as slot1") — a count left without its unit is in the one on file
    //   ("units", "books"): nothing else counts it. A time, a distance or a weight is still asked for, naming the unit.
    if (unit.length === 0 && typeof kept === 'string' && !measuredUnit(kept)) unit = kept;
    if (unit.length === 0 || [...unit].length > ASSET_UNIT_MAX) {
      throw new AssetArgRefusal(typeof kept === 'string'
        ? `${tool}: ${named}.unit is missing; \`${field}\` is read in \`${kept}\`: send ${shape}, converting a number the user gave in another unit`
        : `${tool}: ${named}.unit says what it is read in, such as "km"`);
    }
    if (typeof kept === 'string' && unit !== kept && sameUnit(unit, kept)) unit = kept;
    if (kept === null) {
      throw new AssetArgRefusal(`${tool}: the reminders on \`${field}\` read it in different units, so the user fixes them in Yours before a reading is recorded`);
    }
    if (kept !== undefined && unit !== kept) {
      throw new AssetArgRefusal(`${tool}: \`${field}\` is read in \`${kept}\`, not \`${unit}\`. Convert the reading, or ask the user`);
    }
    const as_of = assetReadingTime(given.as_of, now, timeZone);
    if (as_of === null) {
      throw new AssetArgRefusal(`${tool}: ${named}.as_of is when it was read, as YYYY-MM-DD or a time with its offset, and not later than now`);
    }
    readings[field] = { value, unit, as_of, evidence: [] };
  }
  return readings;
};
/** What an asset keeps in a group, against the names a call sent. Its observations are the
 *  conditions the tools name. */
const assetFieldsText = (tool: string, asset: Asset, group: 'dates' | 'readings' | 'observations', extra: readonly string[]): string => {
  const kept = Object.keys(asset[group]);
  const words = group === 'observations' ? 'conditions' : group;
  return `${tool}: \`${asset.name}\` keeps ${kept.length > 0 ? `the ${words} ${listedNames(kept)}` : `no ${words}`}, not ${listedNames(extra)}. The user can add the field in Yours`;
};
/** Who holds fields an AI may not change, as one clause about them. `owner` names the owner
 *  as the AI knows them: "the user" to the owner, "the owner" to anyone else. */
const assetHeldClause = (kind: AssetContributionKind, shown: string, many: boolean, owner: string): string => {
  switch (kind) {
    case 'owner': return `${owner} set ${shown} themselves`;
    case 'confirmed_document': return `${shown} ${many ? 'come' : 'comes'} from a document ${owner} confirmed`;
    case 'observation': return `a device or recipe reports ${shown}`;
    default: return `${shown} ${many ? 'rank' : 'ranks'} above an AI`;
  }
};
const assetHeldName = (path: string): string => path === 'name' ? 'its name' : path === 'anchors' ? 'where it is kept'
  : path === 'belongs_to' ? 'what it belongs to' : path === 'attributes.note' ? 'its note' : `\`${path.slice(path.indexOf('.') + 1)}\``;
const andList = (items: readonly string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
/** ⛔ A write the owner does not approve (D-343 ruling 16): an AI fills an empty field or
 *  replaces what an AI wrote. Where the owner set the value, or a document they confirmed or a
 *  device did, it is refused, before the owner is asked. A write they approve is theirs and is
 *  never held, so this is said to a household member's chat, a session the owner restricted,
 *  and a write a contract runs without asking. Search keywords are editable retrieval
 *  metadata, under the owner's later ruling, not ranked facts. The reason is in plain clauses
 *  with an instruction to pass it on: live, a parenthesised "(the user entered it)" was
 *  dropped from 2 of 2 answers, which told the owner only to use Yours.
 *  ⚠ The AI is told to say it, so it must be true of whoever it is talking to: a household
 *  member did not set the owner's values and has no Yours, and an AI app's user may not be
 *  the owner either. Only the owner's own chat is told "the user set it". */
const assetHeldText = (tool: string, held: AssetFieldHeldError['held'], ctx: ChatDispatchContext): string => {
  const toOwner = ctx.execution_source === undefined || ctx.execution_source.actor === 'user_self';
  const owner = toOwner ? 'the user' : 'the owner';
  const clauses = [...new Set(held.map((entry) => entry.kind))].map((kind) => {
    const names = held.filter((entry) => entry.kind === kind).map((entry) => assetHeldName(entry.path));
    return assetHeldClause(kind, andList(names), names.length > 1, owner);
  });
  const them = held.length > 1 ? 'them' : 'it';
  return `${tool}: ${andList(clauses)}, so an AI may not change ${them}. `
    + `Tell the user why, and that ${toOwner ? 'they' : 'the owner'} can change ${them} in Yours. Leave ${them} out to change the rest`;
};
/** D-343 ruling 16 — a date a thing's open reminder reads is recorded by keeping the reminder,
 *  which the chat may do (`createReminderDateGuard`). The reminder leads, by id: live, a refusal
 *  that began "Tell the user … in Yours" was passed on 6 of 6 times though the model had kept the
 *  reminder. Only the owner's approved close records the date; another's leaves it to them. */
const assetReminderOpenText = (tool: string, error: AssetReminderOpenError, ctx: ChatDispatchContext): string => {
  const { commitment_id, statement, field } = error.reminder;
  const records = ownersCall(ctx);
  return `${tool}: “${statement}” is open, and keeping it ${records ? `records \`${field}\`` : 'records the date once the owner confirms it'}: `
    + `send work.update with kind \`commitment\`, id \`${commitment_id}\` and \`done: true\`${records ? ', with `done_on` for the day it was done' : ''}. `
    + `If it was not done and the date is only wrong, tell the user ${records ? 'they' : 'the owner'} can correct it in Yours. `
    + `Leave \`${field}\` out to change the rest`;
};
/** Whether the owner answers this call's ask (`ownerApprovesCallsOf`): an AI app's, or one from
 *  their own chat, messenger or scheduled prompt. Never a chat under a contract. */
export const ownersCall = (ctx: ChatDispatchContext): boolean => ctx.execution_source !== undefined && ownerApprovesCallsOf(ctx.execution_source);
/** Whether the owner approved this run: an ask they answered, or a standing rule they accepted. */
export const ownerApproved = (ctx: ChatDispatchContext): boolean => ctx.owner_approved === true && ownersCall(ctx);
/** How an AI's asset write is ranked (`AssetAiWrite`). A check runs as its write will once
 *  approved, and whose approval that is depends on where the call came from: in a chat under
 *  a contract, the write stays the AI's (D-343 ruling 16). */
const assetAiWrite = (ctx: ChatDispatchContext, check: boolean): AssetAiWrite => check
  ? { check: true, owner_approved: ownersCall(ctx) }
  : { owner_approved: ownerApproved(ctx) };
/** An asset write's refusal in its tool's words, or `null` for a failure of another kind. */
const assetWriteRefusal = (tool: string, error: unknown, ctx: ChatDispatchContext): ChatDispatchResult | null => {
  if (error instanceof AssetArgRefusal) return invalidArgs(error.message);
  if (error instanceof AssetFieldHeldError) return invalidArgs(assetHeldText(tool, error.held, ctx));
  if (error instanceof AssetReminderOpenError) return invalidArgs(assetReminderOpenText(tool, error, ctx));
  if (error instanceof AssetTypeError) return invalidArgs(`${tool}: ${assetTypeIssueText(error.type, error.issues, CHAT_ASSET_TYPE_WORDS)}`);
  if (error instanceof AssetValidationError) return invalidArgs(`${tool}: ${error.message}`);
  return null;
};

// D-342 §109. Say what the saved pursuit will do, including the default, without adding
// a field to the owner's request. An ended pursuit no longer comes up.
const pursuitFrequencyResult = (asset: Asset) =>
  asset.class_id === PURSUIT_CLASS_ID && (asset.status === 'active' || asset.status === 'lent')
    ? { how_often: pursuitChatHowOften(asset.settings) } : {};

/** D-325 (2026-10-24) — `work.create` of an `asset`, at the AI's own rank
 *  (`extracted`): the user said it and the model wrote it down. It goes through
 *  the create every extracted writer uses, which keeps a typed asset to its type's
 *  fields and starts its type's own reminders. The checks here only answer first,
 *  in this tool's words (`holder_email`, `work.type`). Its readings, once the owner
 *  approves the create, are their own samples (`AssetAiWrite`). */
const createAssetFromChat = async (
  deps: ChatToolHandlerDeps,
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  check = false,
): Promise<ChatDispatchResult> => {
  const crud = deps.getWorkEntityCrudDeps?.();
  if (!crud) return executionError('work-entity write path unavailable');
  const other = Object.keys(args).filter((name) => !ASSET_CREATE_ARGS.has(name) && args[name] !== undefined);
  if (other.length > 0) {
    return invalidArgs(
      `work.create: an asset takes \`type\`, \`title\`, \`dates\`, \`readings\`, \`holder_email\`, \`attributes\`, \`place\`, \`belongs_to\`, \`body\` and, for a pursuit, \`how_often\`, \`days\`, \`evening\`, \`private\` and \`milestone_ideas\`, not ${other.map((name) => `\`${name}\``).join(', ')}.${ownerSettingsHint(other)}`,
    );
  }
  const title = typeof args.title === 'string' ? args.title.trim() : '';
  if (title.length === 0) {
    return invalidArgs('work.create requires a non-empty title for an asset: its name, such as "Maya\'s passport"');
  }
  if (!admitWorkEntityCreate(deps.getOpAdmissionGate?.(), ctx.execution_source, 'asset')) {
    return neededSwitchOff('work.create', ASSET_CREATE_OP_ID, ctx.execution_source);
  }
  const types = deps.getAssetTypes?.();
  if (!types) return executionError('asset types unavailable');
  const typeId = typeof args.type === 'string' ? args.type.trim() : args.type;
  if (typeId !== undefined && (typeof typeId !== 'string' || typeId.length === 0)) {
    return invalidArgs('work.create: `type` must be an asset type such as `passport`; work.type lists them');
  }
  const type = typeId === undefined ? null : types.get(typeId);
  if (typeId !== undefined && !type) {
    return invalidArgs(`work.create: ${unknownAssetTypeText(typeId, types, 'work.type')}`);
  }
  // 2026-12-01 — a pursuit it creates comes up as often as the user asked, on their own yes (`howOftenRefusal`).
  if (args.how_often !== undefined) {
    if (type?.id !== PURSUIT_CLASS_ID) return invalidArgs('work.create: `how_often` is for a pursuit, with `type` `pursuit`');
    const refused = howOftenRefusal('work.create', args.how_often, ctx, check);
    if (refused !== undefined) return invalidArgs(refused);
  }
  const howOften = isPursuitHowOften(args.how_often) ? args.how_often : undefined;
  // 2026-12-05 — and on the days of the week the user asked for, on their own yes (`daysRefusal`); all seven is every day,
  //   saved as none.
  if (args.days !== undefined) {
    if (type?.id !== PURSUIT_CLASS_ID) return invalidArgs('work.create: `days` is for a pursuit, with `type` `pursuit`');
    const refused = daysRefusal('work.create', args.days, ctx, check);
    if (refused !== undefined) return invalidArgs(refused);
  }
  const days = isPursuitDays(args.days) ? savedDays(args.days) : undefined;
  // 2026-12-02 — and Ask me in the evening and Private, as the user asked, on their own yes (`pursuitSwitchRefusal`).
  const switches: Record<string, boolean> = {};
  for (const name of Object.keys(PURSUIT_SWITCHES) as PursuitSwitch[]) {
    if (args[name] === undefined) continue;
    if (type?.id !== PURSUIT_CLASS_ID) return invalidArgs(`work.create: \`${name}\` is for a pursuit, with \`type\` \`pursuit\``);
    const refused = pursuitSwitchRefusal('work.create', name, args[name], ctx, check);
    if (refused !== undefined) return invalidArgs(refused);
    switches[PURSUIT_SWITCHES[name].setting] = args[name] as boolean;
  }
  const settings = { ...(howOften !== undefined ? pursuitRhythmSettings(PURSUIT_CHAT_RHYTHMS[howOften]) : {}), ...(days !== undefined ? { days } : {}), ...switches };
  const dates: Record<string, string> = {};
  if (args.dates !== undefined) {
    if (args.dates === null || typeof args.dates !== 'object' || Array.isArray(args.dates)) {
      return invalidArgs('work.create: `dates` must be an object of dates as YYYY-MM-DD');
    }
    for (const [field, value] of Object.entries(args.dates)) {
      if (!isAssetDate(value)) return invalidArgs(`work.create: \`dates.${field}\` must be a date as YYYY-MM-DD`);
      dates[field] = value;
    }
  }
  if (args.readings !== undefined && !isPlainObject(args.readings)) {
    return invalidArgs('work.create: `readings` must be an object of readings by name, such as {"odometer": {"value": 12400, "unit": "km"}}');
  }
  const givenReadings = (args.readings ?? {}) as Record<string, unknown>;
  if (!type && Object.keys(dates).length + Object.keys(givenReadings).length > 0) {
    return invalidArgs('work.create: an asset with no type keeps no dates or readings. Pass its `type`; work.type lists them.');
  }
  let holder: string | undefined;
  if (args.holder_email !== undefined) {
    const email = typeof args.holder_email === 'string' ? args.holder_email.trim().toLowerCase() : '';
    if (!EMAIL_SHAPE.test(email)) {
      return invalidArgs('work.create: `holder_email` must be an email address — never a name');
    }
    // The holder is kept as the Yours picker keeps it: the contact's id, or the
    // email of someone not in contacts.
    holder = deps.getContactStore()?.get(email)?.contact_id ?? email;
  }
  try {
    // What the user said about it goes where Yours keeps the owner's own details: named
    // values in `attributes`, a note as `attributes.note`, and where it is kept as a place.
    // ⛔ With nowhere to put them, the AI sent them as `body` in 3 of 3 live runs (2026-10-25).
    const attributes = assetAttributesArg('work.create', args.attributes, false);
    const note = assetNoteArg('work.create', args.body, attributes);
    if (note !== undefined) attributes.note = note;
    const place = assetPlaceArg('work.create', args.place);
    const parent = assetParentArg('work.create', args.belongs_to, (id) => crud.dispatchers.assetById(id));
    let readings: Record<string, AssetReading> = {};
    if (type) {
      const issues = assetTypeIssues(type, {
        dates,
        readings: Object.fromEntries(Object.keys(givenReadings).map((field) => [field, null])),
        attributes,
        ...(holder !== undefined ? { holder_contact: holder } : {}),
      });
      if (issues) return invalidArgs(`work.create: ${assetTypeIssueText(type, issues, CHAT_ASSET_TYPE_WORDS)}`);
      // 2026-12-02 — a pursuit's target is a number and what it counts, in the unit of the progress it is given.
      const progress = givenReadings.progress;
      const target = pursuitTargetText(type.id, attributes, isPlainObject(progress) && typeof progress.unit === 'string' ? progress.unit : undefined);
      if (target) return invalidArgs(`work.create: ${target}`);
      // 2026-12-22 (D-342 §87) — a target done in one go ("21.1 km, without stopping"), as a best.
      const oneGo = pursuitOneGoText(type.id, attributes);
      if (oneGo) return invalidArgs(`work.create: ${oneGo}`);
      // 2026-12-12 (D-342 §65) — no time relative to today in its name or words: they are read on later days.
      const relative = pursuitRelativeTimeText(type.id, title, attributes, assetDateAt(deps.now?.() ?? Date.now(), ctx.time_zone ?? 'UTC'));
      if (relative) return invalidArgs(`work.create: ${relative}`);
      readings = assetReadingsArg('work.create', givenReadings, (field) => assetReadingUnit(field, undefined, type.rules),
        deps.now?.() ?? Date.now(), ctx.time_zone);
    }
    const fields = ['title', ...(type ? ['type'] : []), ...(Object.keys(dates).length > 0 ? ['dates'] : []),
      ...(Object.keys(readings).length > 0 ? ['readings'] : []), ...(holder !== undefined ? ['holder_email'] : []),
      ...(args.attributes !== undefined ? ['attributes'] : []), ...(note !== undefined ? ['body'] : []), ...(place !== undefined ? ['place'] : []),
      ...(parent !== undefined ? ['belongs_to'] : []), ...(howOften !== undefined ? ['how_often'] : []), ...(days !== undefined ? ['days'] : []),
      ...(Object.keys(PURSUIT_SWITCHES) as PursuitSwitch[]).filter((name) => typeof args[name] === 'boolean')];
    const { asset } = await crud.dispatchers.assetCreate({
      name: title,
      ...(type ? { class_id: type.id } : {}),
      ...(Object.keys(dates).length > 0 ? { dates } : {}),
      ...(Object.keys(readings).length > 0 ? { readings } : {}),
      ...(holder !== undefined ? { holder_contact: holder } : {}),
      ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
      ...(place !== undefined ? { anchors: [{ kind: 'place' as const, name: place }] } : {}),
      ...(parent !== undefined ? { belongs_to: parent } : {}),
      ...(Object.keys(settings).length > 0 ? { settings } : {}),
      source: { kind: 'extracted', ref: aiAssetSourceRef(ctx) },
      ...(ctx.execution_source ? { origin_execution_source: ctx.execution_source } : {}),
    }, assetAiWrite(ctx, check));
    if (check) return WOULD_RUN;
    const on = asset.rules.filter((rule) => rule.enabled && !rule.muted && rule.reaction.notify);
    const waiting = [...new Set(on.flatMap((rule) =>
      (rule.when.kind === 'expiry' || rule.when.kind === 'interval') && asset.dates[rule.when.field] == null
        ? [rule.when.field] : []))];
    return {
      ok: true,
      result: {
        created: true,
        kind: 'asset',
        id: asset.id,
        ...(type ? { type: type.id } : {}),
        ...pursuitFrequencyResult(asset),
        fields,
        reminders: on.map((rule) => rule.title),
        // A clock with no date yet sends nothing until the date is entered.
        ...(waiting.length > 0 ? { reminders_wait_for: waiting } : {}),
      },
    };
  } catch (e) {
    return assetWriteRefusal('work.create', e, ctx)
      ?? executionError(`work.create failed: ${e instanceof Error ? e.message : String(e)}`);
  }
};

/** D-325 (2026-10-25) — `work.update` of an `asset`: what the user says about a thing they
 *  own, written as `work.create` writes a new one. Its readings, once the owner approves
 *  the write, are their own samples; the rest keeps the AI's rank, so it fills an empty
 *  field or replaces what an AI wrote, and is refused where the owner set the value
 *  (`assetHeldText`). The dispatcher's strict write makes that refusal, so a check
 *  makes it before the owner is asked. */
/** 2026-11-30 (D-342 §24, the owner: "yea build how often, it is a better way for user to see what to expect from
 *  model") — a refusal of a name that looks like one of a pursuit's settings names the arguments that set them.
 *  2026-12-01 — `how_often`, which the chat sets on the owner's yes (`howOftenRefusal`): a wrong name for it ("frequency")
 *  is pointed at the right one. 2026-12-02 (the owner: "go ahead with all those still open items") — and `evening` and
 *  `private` (`pursuitSwitchRefusal`), which were Yours's alone and are set the same way now. */
const OWNER_SETTING_NAME = /setting|often|frequen|evening|private|sensitive|remind|week|idea|milestone/iu;
const ownerSettingsHint = (names: readonly string[]): string => (names.some((name) => OWNER_SETTING_NAME.test(name))
  ? ' A pursuit\'s How often is `how_often`, its Days of week `days` (such as ["sat","sun"]), its Ask me in the evening `evening` (`true` or `false`), '
    + 'its Private `private` (`true` or `false`), and its Milestone ideas `milestone_ideas` (`true` or `false`).'
  : '');
/** 2026-12-25 — a thing the owner lent out came back. Only its own page could record it: told "Ben brought the drill back", the
 *  chat had no way, and Today went on saying "Due back from Ben". Recorded as that page does (`YoursService.lentThings`), alone, so
 *  what the owner approves is the return and nothing else, and on their own yes, as the page's button is theirs. A kit's parts are
 *  checked one by one as it comes back, which its page does. */
const returnLentThingFromChat = async (
  crud: WorkEntityCrudRpcDeps, args: Record<string, unknown>, ctx: ChatDispatchContext, id: string, prior: Asset, check: boolean,
): Promise<ChatDispatchResult> => {
  if (args.returned !== true) return invalidArgs('work.update: `returned` is `true`, for a thing the user lent out that is back with them');
  if (Object.keys(args).some((name) => !['kind', 'id', 'returned'].includes(name) && args[name] !== undefined)) {
    return invalidArgs('work.update: send `returned` alone; make any other change to it after that');
  }
  if (!crud.lentThings) return executionError('work.update: this server keeps no loans');
  try {
    const lent = crud.lentThings.out(prior);
    if (lent === undefined) return invalidArgs(`work.update: \`${prior.name}\` is not lent out, so there is no return to record`);
    if (lent.kit !== undefined) return invalidArgs(`work.update: \`${prior.name}\` went out as part of \`${lent.kit}\`, which has the loan: `
      + 'its return is recorded there');
    if (lent.parts) return invalidArgs(`work.update: \`${prior.name}\` has parts, and its return is recorded with a check that each is back. `
      + 'Only its page does that: tell the user to open it in Yours and choose Record return');
    if (check ? !ownersCall(ctx) : !ownerApproved(ctx)) {
      return invalidArgs('work.update: only the user records a return, with their own yes, and this conversation\'s approvals are its own. '
        + 'Tell the user they can record it on its page in Yours');
    }
    if (check) return WOULD_RUN;
    const by = ctx.execution_source;
    await crud.lentThings.returned(prior.id, lent.loan_id, { channel: 'user', actor: 'user_self',
      user_id: by !== undefined && 'user_id' in by && typeof by.user_id === 'string' ? by.user_id : 'local', client_token_id: 'chat' });
    return { ok: true, result: { updated: true, kind: 'asset', id, name: prior.name, fields: ['returned'],
      ...(lent.borrower !== null ? { back_from: lent.borrower } : {}) } };
  } catch (e) {
    return executionError(`work.update failed: ${e instanceof Error ? e.message : String(e)}`);
  }
};
const updateAssetFromChat = async (
  deps: ChatToolHandlerDeps,
  args: Record<string, unknown>,
  ctx: ChatDispatchContext,
  check = false,
): Promise<ChatDispatchResult> => {
  const crud = deps.getWorkEntityCrudDeps?.();
  if (!crud) return executionError('work-entity write path unavailable');
  const other = Object.keys(args).filter((name) => !ASSET_UPDATE_ARGS.has(name) && args[name] !== undefined);
  if (other.length > 0) {
    return invalidArgs(
      `work.update: an asset takes \`title\`, \`body\`, \`dates\`, \`readings\`, \`conditions\`, \`attributes\`, \`place\`, \`belongs_to\` and, for a pursuit, \`ended_as\`, \`how_often\`, \`days\`, \`evening\`, \`private\`, \`milestone_ideas\` and \`end_pause\`, not ${other.map((name) => `\`${name}\``).join(', ')}.${ownerSettingsHint(other)}`,
    );
  }
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (id.length === 0) return invalidArgs('work.update requires the id of the row to change');
  if (!admitWriteOp(deps.getOpAdmissionGate?.(), ctx.execution_source, ASSET_UPDATE_OP_ID)) {
    return neededSwitchOff('work.update', ASSET_UPDATE_OP_ID, ctx.execution_source);
  }
  let prior: Asset;
  try {
    prior = crud.dispatchers.assetToUpdate(id);
  } catch (e) {
    return invalidArgs(`work.update: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (args.returned !== undefined) return returnLentThingFromChat(crud, args, ctx, id, prior, check);
  try {
    const patch: AssetPatch = {};
    const fields: string[] = [];
    if (args.title !== undefined) {
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      if (title.length === 0 || [...title].length > ASSET_NAME_MAX) {
        throw new AssetArgRefusal(`work.update: \`title\` is the asset's new name, of at most ${ASSET_NAME_MAX} characters`);
      }
      patch.name = title;
      fields.push('title');
    }
    const attributes = assetAttributesArg('work.update', args.attributes, true);
    const missing = Object.entries(attributes).filter(([name, value]) => value === null && prior.attributes[name] == null).map(([name]) => name);
    if (missing.length > 0) throw new AssetArgRefusal(`work.update: \`${prior.name}\` has no attribute ${listedNames(missing)} to remove`);
    if (Object.keys(attributes).length > 0) fields.push('attributes');
    const note = assetNoteArg('work.update', args.body, attributes);
    if (note !== undefined) {
      attributes.note = note;
      fields.push('body');
    }
    // D-342 — a type that names its attributes (a pursuit) keeps the user's words under them, as
    // a create of one does; one the thing already has stays its own.
    const unnamed = assetTypeExtraAttributes(prior.class_id, attributes, (name) => prior.attributes[name] != null);
    if (unnamed.length > 0) {
      throw new AssetArgRefusal(`work.update: ${assetTypeAttributesText(prior.class_id!, unnamed)}${prior.class_id === PURSUIT_CLASS_ID ? ownerSettingsHint(unnamed) : ''}`);
    }
    // 2026-12-02 — a pursuit's target is a number and what it counts, in its progress's unit (a new one's, if this sends one).
    const newProgress = isPlainObject(args.readings) ? args.readings.progress : undefined;
    const target = pursuitTargetText(prior.class_id, attributes,
      isPlainObject(newProgress) && typeof newProgress.unit === 'string' ? newProgress.unit : prior.readings.progress?.unit);
    if (target) throw new AssetArgRefusal(`work.update: ${target}`);
    // 2026-12-22 (D-342 §87) — a target done in one go, as a best, read with the target or kind on file it leaves.
    const oneGo = pursuitOneGoText(prior.class_id, attributes, prior.attributes);
    if (oneGo) throw new AssetArgRefusal(`work.update: ${oneGo}`);
    // 2026-12-12 (D-342 §65) — nor in the name or the words a change writes.
    const relative = pursuitRelativeTimeText(prior.class_id, args.title, attributes, assetDateAt(deps.now?.() ?? Date.now(), ctx.time_zone ?? 'UTC'));
    if (relative) throw new AssetArgRefusal(`work.update: ${relative}`);
    // 2026-12-11 (D-342 §56 slice 4, decision 3) — a best's progress changes only when beaten, in its way: a slower time or a
    //   lighter lift is the day's record, not its progress. Read with the change's own target and kind.
    if (prior.class_id === PURSUIT_CLASS_ID && isPlainObject(newProgress) && typeof newProgress.value === 'number' && typeof newProgress.unit === 'string') {
      const notBeaten = pursuitBestNotBeaten({ ...prior, attributes: { ...prior.attributes, ...attributes } },
        { value: newProgress.value, unit: newProgress.unit }, crud.store.assetReadingHistory(prior.id, 'progress', 10_000));
      if (notBeaten) throw new AssetArgRefusal(`work.update: ${notBeaten}`);
    }
    // 2026-12-12 (D-342 §61) — a reached target stays on file while they keep on with it: a change that takes it or its kind
    //   off is refused, a new target replaces it. Read with the progress this change sends. 2026-12-20 (§90) — nor does it
    //   take a new date without the new target the date is for.
    if (prior.class_id === PURSUIT_CLASS_ID) {
      const next = isPlainObject(newProgress) && typeof newProgress.value === 'number' && typeof newProgress.unit === 'string'
        ? { value: newProgress.value, unit: newProgress.unit, as_of: prior.readings.progress?.as_of ?? 0, evidence: [] } as AssetReading : undefined;
      const history = () => crud.store.assetReadingHistory(prior.id, 'progress', 10_000);
      const kept = pursuitReachedTargetKept(prior, attributes, history, next)
        ?? pursuitReachedTargetRedated(prior, attributes, isPlainObject(args.dates) ? args.dates.target_on : undefined, history, next);
      if (kept) throw new AssetArgRefusal(`work.update: ${kept}`);
    }
    if (Object.keys(attributes).length > 0) patch.attributes = attributes;
    const place = assetPlaceArg('work.update', args.place);
    if (place !== undefined) {
      // Only its place moves; an identifier or an instrument stays.
      patch.anchors = [...prior.anchors.filter((anchor) => anchor.kind !== 'place'), { kind: 'place', name: place }];
      fields.push('place');
    }
    const parent = assetParentArg('work.update', args.belongs_to, (parentId) => crud.dispatchers.assetById(parentId), prior.id);
    if (parent !== undefined) {
      patch.belongs_to = parent;
      fields.push('belongs_to');
    }
    if (args.dates !== undefined) {
      if (!isPlainObject(args.dates)) throw new AssetArgRefusal('work.update: `dates` must be an object of dates as YYYY-MM-DD');
      const extra = Object.keys(args.dates).filter((field) => !Object.hasOwn(prior.dates, field));
      if (extra.length > 0) throw new AssetArgRefusal(assetFieldsText('work.update', prior, 'dates', extra));
      const dates: Record<string, string> = {};
      for (const [field, value] of Object.entries(args.dates)) {
        if (!isAssetDate(value)) throw new AssetArgRefusal(`work.update: \`dates.${field}\` must be a date as YYYY-MM-DD`);
        dates[field] = value;
      }
      if (Object.keys(dates).length > 0) {
        patch.dates = dates;
        fields.push('dates');
      }
    }
    if (args.readings !== undefined) {
      if (!isPlainObject(args.readings)) {
        throw new AssetArgRefusal('work.update: `readings` must be an object of readings by name, such as {"odometer": {"value": 12400, "unit": "km"}}');
      }
      const extra = Object.keys(args.readings).filter((field) => !Object.hasOwn(prior.readings, field));
      if (extra.length > 0) throw new AssetArgRefusal(assetFieldsText('work.update', prior, 'readings', extra));
      const readings = assetReadingsArg('work.update', args.readings,
        (field) => assetReadingUnit(field, prior.readings[field], prior.rules), deps.now?.() ?? Date.now(), ctx.time_zone);
      if (Object.keys(readings).length > 0) {
        patch.readings = readings;
        fields.push('readings');
      }
    }
    // D-343 slice 1 — a condition the user says is over ("I replaced the battery") or back,
    // recorded as Yours' "Update condition" records it. A clear one ends the reminder it raised,
    // kept. A device or recipe that reports it is paused by the entry, as by the owner's own.
    const paused: string[] = [];
    if (args.conditions !== undefined) {
      if (!isPlainObject(args.conditions)) {
        throw new AssetArgRefusal('work.update: `conditions` names each condition with `clear` or `present`, such as {"battery_low": "clear"}');
      }
      const extra = Object.keys(args.conditions).filter((field) => !Object.hasOwn(prior.observations, field));
      if (extra.length > 0) throw new AssetArgRefusal(assetFieldsText('work.update', prior, 'observations', extra));
      const at = deps.now?.() ?? Date.now();
      const observations: Record<string, AssetCondition> = {};
      for (const [field, value] of Object.entries(args.conditions)) {
        if (value !== 'clear' && value !== 'present') throw new AssetArgRefusal(`work.update: \`conditions.${field}\` is \`clear\` or \`present\``);
        if (assetConditionHolds(prior.observations[field], at) === (value === 'present')) {
          throw new AssetArgRefusal(`work.update: \`${prior.name}\`'s \`${field}\` is already ${value}`);
        }
        observations[field] = { active: value === 'present', certainty: 'confirmed', as_of: at, evidence: [], source: '' };
        if (prior.field_sources[`observations.${field}`]?.kind === 'observation') paused.push(field);
      }
      patch.observations = observations;
      fields.push('conditions');
    }
    // 2026-12-01 (the owner: "can pursuits be created via chat? if it can then the how often should be able to change") —
    //   How often, set as Yours sets it, on the owner's own yes (`howOftenRefusal`). Never to what it already is: the
    //   owner would be asked to approve a change that changes nothing.
    if (args.how_often !== undefined) {
      if (prior.class_id !== PURSUIT_CLASS_ID) throw new AssetArgRefusal(`work.update: \`how_often\` is for a pursuit, and \`${prior.name}\` is not one`);
      const refused = howOftenRefusal('work.update', args.how_often, ctx, check);
      if (refused !== undefined) throw new AssetArgRefusal(refused);
      const howOften = args.how_often as PursuitChatHowOften;
      const same = pursuitChatHowOften(prior.settings) === howOften;
      // D-342 §109 — sent again beside its days ("Tuesdays and Thursdays" of one that comes up every day), it is no change
      // of its own: the days are.
      if (same && args.days === undefined) {
        throw new AssetArgRefusal(`work.update: \`${prior.name}\` ${howOften === PURSUIT_OFF ? 'is already Off'
          : `already comes up ${howOften}`}`);
      }
      if (!same) {
        patch.settings = pursuitRhythmSettings(PURSUIT_CHAT_RHYTHMS[howOften]);
        fields.push('how_often');
      }
    }
    // 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat?") — the days of the week it
    //   comes up on, set as Yours sets them, on the owner's own yes (`daysRefusal`). All seven is every day, saved as none;
    //   never to what they already are.
    if (args.days !== undefined) {
      if (prior.class_id !== PURSUIT_CLASS_ID) throw new AssetArgRefusal(`work.update: \`days\` is for a pursuit, and \`${prior.name}\` is not one`);
      const refused = daysRefusal('work.update', args.days, ctx, check);
      if (refused !== undefined) throw new AssetArgRefusal(refused);
      const days = savedDays(args.days as readonly PursuitDay[]);
      const before = pursuitDays(prior.settings);
      const same = pursuitDaysWords(before) === pursuitDaysWords(days ?? PURSUIT_DAYS);
      // D-342 §109 — sent again beside a new `how_often` ("ask on both days"), they are no change of their own: that is.
      if (same && !fields.includes('how_often')) {
        throw new AssetArgRefusal(`work.update: \`${prior.name}\` already comes up ${days === undefined ? 'every day' : `on ${pursuitDaysWords(before)}`}`);
      }
      if (!same) {
        patch.settings = { ...patch.settings, days: days ?? null };
        fields.push('days');
      }
    }
    // 2026-12-02 (the owner: "go ahead with all those still open items") — Ask me in the evening and Private, set as
    //   Yours sets them, on the owner's own yes (`pursuitSwitchRefusal`). Never to what it already is.
    for (const name of Object.keys(PURSUIT_SWITCHES) as PursuitSwitch[]) {
      if (args[name] === undefined) continue;
      if (prior.class_id !== PURSUIT_CLASS_ID) throw new AssetArgRefusal(`work.update: \`${name}\` is for a pursuit, and \`${prior.name}\` is not one`);
      const refused = pursuitSwitchRefusal('work.update', name, args[name], ctx, check);
      if (refused !== undefined) throw new AssetArgRefusal(refused);
      const { setting, words } = PURSUIT_SWITCHES[name];
      // One on when unset (Milestone ideas) is on unless it is false.
      const now = 'on_by_default' in PURSUIT_SWITCHES[name] ? prior.settings[setting] !== false : prior.settings[setting] === true;
      if (now === args[name]) {
        throw new AssetArgRefusal(`work.update: \`${prior.name}\` already has ${words} ${args[name] ? 'on' : 'off'}`);
      }
      patch.settings = { ...patch.settings, [setting]: args[name] as boolean };
      fields.push(name);
    }
    // 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — a pause ended before its day, on the owner's own yes, as
    //   Yours ends it: lifted now (`settings.pause_lifted_at`). Live, asked to bring a paused Spanish back, the chat had no
    //   way: it said it would (2 of 4) with the pause still on, or recorded a session never done (2 of 4), which replaced
    //   the no. Only a paused pursuit; one that is Off comes back by its How often.
    if (args.end_pause !== undefined) {
      if (prior.class_id !== PURSUIT_CLASS_ID) throw new AssetArgRefusal(`work.update: \`end_pause\` is for a pursuit, and \`${prior.name}\` is not one`);
      if (args.end_pause !== true) throw new AssetArgRefusal('work.update: `end_pause` is `true`, to bring a paused pursuit back now');
      if (check ? !ownersCall(ctx) : !ownerApproved(ctx)) {
        throw new AssetArgRefusal('work.update: only the user ends a pause, with their own yes, and this conversation\'s approvals are its own. '
          + 'Leave `end_pause` out, and tell the user they can end it on the pursuit in Yours');
      }
      if (deps.getClosingRecords?.()?.pausedUntil(prior.id) === undefined) {
        throw new AssetArgRefusal(`work.update: \`${prior.name}\` is not paused${pursuitHowOften(prior.settings) === PURSUIT_OFF
          ? ': its How often is Off, and `how_often` brings it back' : ''}`);
      }
      patch.settings = { ...patch.settings, pause_lifted_at: deps.now?.() ?? Date.now() };
      fields.push('end_pause');
    }
    // 2026-11-30 (the owner: "allow the pursuit to be ended on owner's request in chat too") — ended as Yours ends one
    //   (D-342 ruling 8): retired, keeping Reached or Let go; its parts end with it. Alone, so what the owner approves is
    //   the ending and nothing else, and only with the owner's own yes: an ending is theirs (D-343 ruling 16's one
    //   exception, `aiWriteSource`), so a conversation whose approvals are its own cannot make one.
    let endedWith: Asset[] = [];
    let milestoneOf: { name: string; goesOn: boolean } | undefined;
    if (args.ended_as !== undefined) {
      if (prior.class_id !== PURSUIT_CLASS_ID) throw new AssetArgRefusal(`work.update: \`ended_as\` ends a pursuit, and \`${prior.name}\` is not one`);
      if (!isPursuitEnding(args.ended_as)) throw new AssetArgRefusal('work.update: `ended_as` is `reached` or `let_go`');
      if (prior.status !== 'active' && prior.status !== 'lent') throw new AssetArgRefusal(`work.update: \`${prior.name}\` has already ended`);
      if (fields.length > 0) throw new AssetArgRefusal('work.update: send `ended_as` alone; make any other change to the pursuit first');
      if (check ? !ownersCall(ctx) : !ownerApproved(ctx)) {
        throw new AssetArgRefusal('work.update: only the user ends a pursuit, with their own yes, and this conversation\'s approvals are its own. '
          + 'Tell the user they can end it in Yours (Let go or Reached)');
      }
      endedWith = partsEndingWith(crud.store, prior);
      // 2026-12-15 (D-342 §80; the owner: "go with #1") — a milestone's ending names the pursuit it is a milestone of, as
      //   the close names one, and says that pursuit goes on: told only the milestone's name, the turn after the owner's yes
      //   said "closed your pursuit" and offered to set up a new one for the evenings at the piano (the pursuits demo).
      if (pursuitIsMilestone(prior) && prior.belongs_to !== undefined) {
        try {
          const of = crud.dispatchers.assetById(prior.belongs_to);
          milestoneOf = { name: of.settings.sensitive === true ? 'Pursuit in Yours' : of.name, goesOn: of.status === 'active' || of.status === 'lent' };
        } catch { milestoneOf = undefined; }
      }
      patch.status = 'retired';
      patch.attributes = { ended_as: args.ended_as };
      fields.push('ended_as');
    }
    // Same reasoning as the other kinds: an empty change would be put to the owner,
    // change nothing and report success.
    if (fields.length === 0) {
      throw new AssetArgRefusal('work.update: send at least one change to the asset (title / body / dates / readings / conditions / attributes / place / belongs_to / how_often / days / evening / private / milestone_ideas / end_pause)');
    }
    const { asset } = await crud.dispatchers.assetUpdate({
      ...patch,
      id: prior.id,
      source: { kind: 'extracted', ref: aiAssetSourceRef(ctx) },
      ...(ctx.execution_source ? { origin_execution_source: ctx.execution_source } : {}),
    }, assetAiWrite(ctx, check));
    if (check) {
      return JSON.stringify(asset) === JSON.stringify(prior)
        ? invalidArgs(`work.update: \`${prior.name}\` already says that, so nothing would change`)
        : WOULD_RUN;
    }
    // 2026-12-07 (D-343 §10.44; the owner: "go ahead", to "The reply after an ending can name the wrong pursuit") — an ending
    //   names the pursuit it ended: once ended, it leaves the pursuits a turn lists, and the turn after the owner's yes, whose
    //   only trace of it was this result's id, said ""Learn piano" has been marked as reached" when Spanish was (the year on
    //   D-343 §10.40, 1 of 7 endings). A private one as a close names it, as `episode.record`'s `counts_toward` does.
    return { ok: true, result: { updated: true, kind: 'asset', id,
      ...pursuitFrequencyResult(asset),
      ...(args.ended_as !== undefined ? { name: prior.settings.sensitive === true ? 'Pursuit in Yours' : prior.name } : {}),
      fields, ...(paused.length > 0 ? { note: `A device or recipe reported `
      + `${listedNames(paused)}. The user's entry now stands, and pauses it until they allow its automatic updates in Yours. Say so.` } : {}),
      ...(endedWith.length > 0 ? { ended_with_it: endedWith.map((part) => part.name) } : {}),
      ...(milestoneOf !== undefined ? { milestone_of: milestoneOf.name, ...(milestoneOf.goesOn && paused.length === 0
        ? { note: `A milestone of ${milestoneOf.name}, which goes on: only the milestone ended.` } : {}) } : {}) } };
  } catch (e) {
    return assetWriteRefusal('work.update', e, ctx)
      ?? executionError(`work.update failed: ${e instanceof Error ? e.message : String(e)}`);
  }
};

/** The field each kind of work row is known by. */
const WORK_ROW_NAME_FIELD: Readonly<Record<WorkEntityKind, string>> = {
  task: 'title', note: 'title', project: 'title', booking: 'title', commitment: 'statement', asset: 'name',
};
/** A time on the owner's clock, for an approval. An AI app over MCP sends no clock: then on the server's own, which it names. */
const askTimeWords = (time: Parameters<typeof approvalEventTime>[0], zone: string | undefined): string | undefined => {
  const clock = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, at = approvalEventTime(time, clock);
  return at === undefined || zone !== undefined ? at : `${at} (${clock})`;
};
/** The name the owner knows a work row by, from the id a tool holds (local, or as
 *  `work.search` returned it), or `undefined` when it names none. */
const workRowName = (crud: NonNullable<ReturnType<NonNullable<ChatToolHandlerDeps['getWorkEntityCrudDeps']>>>,
  kind: WorkEntityKind, id: string, zone?: string): string | undefined => {
  try {
    const qualified = parseQualifiedWorkEntityId(id);
    const row = qualified === null ? crud.resolver.readEntity(kind, id)
      : qualified.kind !== kind ? null
        : qualified.identity === 'source'
          ? crud.resolver.readEntityBySourceIdentity(kind, qualified.source_id, qualified.record_id)
          : crud.resolver.readEntity(kind, qualified.record_id);
    const name = row === null ? undefined : (row as unknown as Record<string, unknown>)[WORK_ROW_NAME_FIELD[kind]];
    if (typeof name !== 'string' || name.trim().length === 0) return undefined;
    // 2026-12-23 — a booking's title is its service, so two haircuts to cancel were two lines alike: with its time.
    const { slot_start_at: start_at, slot_end_at: end_at } = row as unknown as { slot_start_at?: number; slot_end_at?: number };
    const at = kind === 'booking' ? askTimeWords({ start_at, end_at }, zone) : undefined;
    return at === undefined ? name.trim() : `${name.trim()}, ${at}`;
  } catch {
    return undefined;
  }
};
/** 2026-12-16 (D-342 §81; the pursuits demo's fifth year) — what the asset a work call changes is to the owner, when it is a
 *  pursuit or a milestone, as the name its `kind` is given (`{ kind: { asset: 'Milestone' } }`), so its title says
 *  "Mark a milestone reached" where it said "Change a thing you own": the call names only the record's id. Read off the
 *  record, for the ask's labels and for the chat's own line about the call (`titleLabels`); a lookup that fails names
 *  nothing, and the title falls back to the call's arguments. */
export const workTitleLabels = (deps: ChatToolHandlerDeps, raw: unknown): ApprovalValueLabels | undefined => {
  const args = asObject(raw);
  if (args?.kind !== 'asset' || typeof args.id !== 'string') return undefined;
  const crud = deps.getWorkEntityCrudDeps?.();
  if (!crud) return undefined;
  try {
    const asset = crud.dispatchers.assetToUpdate(args.id);
    if (asset.class_id !== PURSUIT_CLASS_ID) return undefined;
    const noun: PursuitNoun = pursuitIsMilestone(asset) ? 'Milestone' : 'Pursuit';
    return { kind: { asset: noun } };
  } catch {
    return undefined;
  }
};
/** D-329 — how the owner knows the rows a held `work.create` or `work.update` names: its
 *  `id`, and an asset's `belongs_to`, by their own names. Recorded on the ask and the card
 *  (`value_labels`), never shown to the AI. ⛔ Found live (2026-10-25): an asset's reading
 *  was put to the owner as "id: we1:asset:recued.asset:local:e1a798e8…", so with two cars
 *  they could not tell which one they were approving. */
export const workAskLabels = async (deps: ChatToolHandlerDeps, raw: unknown, zone?: string): Promise<ApprovalValueLabels | undefined> => {
  const args = asObject(raw);
  if (args?.kind === 'occasion') {
    const labels: Record<string, Record<string, string>> = {};
    // D-407 slice 1 (Q6) — a new occasion's people: a contact by name, and a name no contact has as new.
    if (args.id === undefined && Array.isArray(args.people)) {
      const store = deps.getContactStore();
      const people: Record<string, string> = {};
      for (const person of args.people.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)) {
        const said = person.trim();
        const found = said.includes('@') ? store?.get(said.toLowerCase())
          : (store?.list({ name_contains: said, limit: 50 }) ?? []).find((contact) => contact.name?.trim().toLowerCase() === said.toLowerCase());
        people[person] = found ? (found.name ?? found.email) : said.includes('@') ? said : `${said} (new contact)`;
      }
      if (Object.keys(people).length > 0) labels.people = people;
    }
    // D-343 slice 1 — an occasion by its title.
    if (typeof args.id === 'string') {
      const title = deps.getOccasions?.()?.read(args.id)?.title;
      if (title !== undefined) labels.id = { [args.id]: title };
    }
    // D-407 slice 4 (§4.1) — the calendar its own event goes in, which the AI never knows: the card says it, the left-out
    // case too (`occasionCalendarWords`).
    const calendar = deps.getOccasions?.()?.calendar?.() ?? null;
    if (calendar !== null) labels.in_calendar = { true: `Its event goes in ${calendar.name}` };
    return Object.keys(labels).length > 0 ? labels : undefined;
  }
  // D-343 slice 1 — a mail fact by its title ("Bill: City Water").
  if (args?.kind === 'mail_fact' && typeof args.id === 'string') {
    const title = deps.getMailFacts?.()?.read(args.id)?.title;
    return title === undefined ? undefined : { id: { [args.id]: title } };
  }
  const crud = deps.getWorkEntityCrudDeps?.();
  if (!crud || !args) return undefined;
  const labels: Record<string, Record<string, string>> = {};
  const label = (key: string, kind: unknown): void => {
    const value = args[key];
    if (typeof value !== 'string' || typeof kind !== 'string' || !WORK_ENTITY_KIND_SET.has(kind as WorkEntityKind)) return;
    const name = workRowName(crud, kind as WorkEntityKind, value, zone);
    if (name !== undefined) labels[key] = { [value]: name };
  };
  label('id', args.kind);
  // 2026-12-23 — the pursuits a task counts toward by their names, which read as their ids, and a moved booking's or a promise's
  //   time on the owner's clock, which read as the AI wrote it ("2027-01-15T10:00:00+01:00").
  const pursuits = (Array.isArray(args.pursuit_ids) ? args.pursuit_ids : []).flatMap((id): Array<[string, string]> => {
    const name = typeof id === 'string' ? workRowName(crud, 'asset', id) : undefined;
    return name === undefined ? [] : [[id as string, name]];
  });
  if (pursuits.length > 0) labels.pursuit_ids = Object.fromEntries(pursuits);
  for (const key of ['starts_at', 'ends_at', 'promised_for_at']) {
    const value = args[key]; const at = typeof value === 'string' && value.includes('T') ? Date.parse(value) : NaN;
    const said = Number.isNaN(at) ? undefined : askTimeWords({ start_at: at, end_at: at }, zone);
    if (said !== undefined) labels[key] = { [value as string]: said };
  }
  // 2026-12-16 (D-342 §81) — a pursuit or a milestone named as what it is, for its title and its card.
  Object.assign(labels, workTitleLabels(deps, args));
  if (args.kind === 'asset') label('belongs_to', 'asset');
  label('project_id', 'project');
  label('off_project_id', 'project');
  // 2026-12-01 — a pursuit's How often in Yours's words ("How often: Weekly").
  if (args.kind === 'asset' && isPursuitHowOften(args.how_often)) labels.how_often = { [args.how_often]: PURSUIT_HOW_OFTEN_WORDS[args.how_often] };
  // 2026-12-05 — its Days of week, each day as Yours names it ("Sat", "Sun").
  if (args.kind === 'asset' && isPursuitDays(args.days)) labels.days = Object.fromEntries(args.days.map((day) => [day, PURSUIT_DAY_WORDS[day]]));
  // 2026-12-02 — and its Ask me in the evening and Private, as Yours says them.
  for (const name of Object.keys(PURSUIT_SWITCHES) as PursuitSwitch[]) {
    const value = args[name];
    if (args.kind === 'asset' && typeof value === 'boolean') labels[name] = { [String(value)]: PURSUIT_SWITCH_WORDS[name][value ? 'true' : 'false'] };
  }
  // 2026-12-11 (D-342 §52) — and a pause ended now.
  if (args.kind === 'asset' && args.end_pause === true) labels.end_pause = { true: 'End the pause: back now' };
  // 2026-12-25 — whom a lent thing came back from, which the call does not name.
  if (args.kind === 'asset' && args.returned === true && typeof args.id === 'string') {
    try {
      const borrower = crud.lentThings?.out(crud.dispatchers.assetToUpdate(args.id))?.borrower;
      if (borrower != null) labels.returned = { true: borrower };
    } catch { /* the title says it is back; the write refuses a row it cannot find */ }
  }
  // 2026-11-30 — a pursuit's ending in Yours's words, with the parts that end with it: Yours asks first when it has any.
  if (args.kind === 'asset' && isPursuitEnding(args.ended_as)) {
    let parts: Asset[] = [];
    try {
      if (typeof args.id === 'string') parts = partsEndingWith(crud.store, crud.dispatchers.assetToUpdate(args.id));
    } catch { /* the ending's words alone; the write refuses a row it cannot find */ }
    const named = parts.length > 3 ? `${parts.slice(0, 3).map((part) => part.name).join(', ')} and ${parts.length - 3} more` : parts.map((part) => part.name).join(', ');
    labels.ended_as = { [args.ended_as]: PURSUIT_ENDING_WORDS[args.ended_as]
      + (parts.length > 0 ? ` (${named} ${parts.length === 1 ? 'is part of it and ends' : 'are part of it and end'} with it)` : '') };
  }
  return Object.keys(labels).length > 0 ? labels : undefined;
};
/** 2026-12-23 — what is at the same time as an event to be added or moved, as its approval's own row (`SAME_TIME_ROW`). */
const calendarSameTimeLabels = async (
  deps: ChatToolHandlerDeps, tool: 'calendar.create' | 'calendar.update', args: unknown, ctx: ChatDispatchContext,
): Promise<ApprovalValueLabels | undefined> => {
  const { owner } = await calendarSameTime(deps, tool, args, ctx, true);
  return owner.length === 0 ? undefined : { [SAME_TIME_LABELS]: Object.fromEntries(owner.map((line, index) => [String(index), line])) };
};
/** A changed place, before and after. */
const calendarPlaceLabels = (deps: ChatToolHandlerDeps, args: Record<string, unknown>): ApprovalValueLabels | undefined => {
  if (typeof args.location !== 'string') return undefined;
  try {
    const before = deps.getCalendarWriteDeps?.()?.checkCalendarUpdate?.(calendarUpdateCall(deps, args))?.event.location?.trim() || 'no place';
    return { location: { [args.location]: `${before} → ${args.location.trim() || 'no place'}` } };
  } catch { return undefined; }
};
/** 2026-12-24 — what the call alone does not say of an alert: an all-day event's in its own words, and which dates "all later ones" are. */
const calendarAlertLabels = (deps: ChatToolHandlerDeps, args: Record<string, unknown>): ApprovalValueLabels | undefined => {
  try {
    const { slug, source_id, patch } = calendarUpdateCall(deps, args), cal = deps.getCalendarWriteDeps?.();
    const event = typeof patch.alert_minutes === 'number' || args.all_later_dates === true ? cal?.checkCalendarUpdate?.({ slug, source_id, patch })?.event : undefined;
    if (event === undefined) return undefined;
    const words = (): string => {
      if (event.is_recurring !== true) return 'This date: it does not repeat';
      const { count, days } = cal!.seriesAlerts!.dates({ slug, source_id });
      return calendarLaterDatesWords(count, days);
    };
    return {
      ...(typeof patch.alert_minutes === 'number' && event.is_all_day === true
        ? { alert_minutes_before: { [String(args.alert_minutes_before)]: calendarAlertWords(patch.alert_minutes, true) } } : {}),
      ...(args.all_later_dates === true ? { all_later_dates: { true: words() } } : {}),
    };
  } catch { return undefined; }
};
/** D-429 §3.2 — the Chat plan card reads a proposal's saved labels, even after a restart. Give it
 *  the same line as its hold, without putting display text in the arguments the owner approves. */
const chatEmpties = (deps: ChatToolHandlerDeps, slug: string, raw: unknown, zone?: string): ApprovalValueLabels | undefined => {
  const args = asObject(raw);
  if (!args) return undefined;
  const recordNow = createRecordNowReader(() => deps.getWorkEntityCrudDeps?.()?.store,
    (calendar, id) => calendarEventNow(deps.getCollectionRegistry(), calendar, id));
  const [row] = emptiesRow({ slug, args, fields: [], zone: zone ?? 'UTC', recordNow });
  return row && { empties: { fields: row.value } };
};

/** D-329 — how the owner knows the event a held `calendar.update` changes: its title and
 *  when it is, on the turn's clock (the MCP wire has none, so there on the event's own).
 *  D-336 (spec §48) — and, on a Google event with guests, that Google emails them: the change
 *  asks it to, as the owner's own edit does. 2026-12-23 — a changed place reads "Lab B → Lab D", as a changed due date
 *  does, and a new time says what else is on the calendars then (`calendarSameTime`). */
export const calendarAskLabels = async (
  deps: ChatToolHandlerDeps,
  raw: unknown,
  ctx: ChatDispatchContext,
): Promise<ApprovalValueLabels | undefined> => {
  const args = asObject(raw);
  const id = typeof args?.source_id === 'string' ? args.source_id : undefined;
  if (args === null || id === undefined) return undefined;
  // D-336 (spec §56) — named by the search's `record_id`, it is that event, on its own calendar.
  const named = calendarEventOfRecordId(deps, id);
  const slug = named?.slug
    ?? (typeof args.calendar_id === 'string' && args.calendar_id.trim() ? args.calendar_id.trim() : DEFAULT_LOCAL_CALENDAR_SLUG);
  // The same label a recipe's held change of the event has (spec §52).
  let patch: Record<string, unknown> | undefined;
  try { ({ patch } = calendarUpdateCall(deps, args)); } catch { /* a call that is refused is named all the same */ }
  const label = calendarEventApprovalLabel(deps.getCollectionRegistry(), slug, named?.source_id ?? id, ctx.time_zone, patch);
  const labels = {
    ...(label !== undefined ? { source_id: { [id]: label } } : {}),
    ...chatEmpties(deps, 'calendar.update', { ...args, source_id: named?.source_id ?? id, calendar_id: slug }, ctx.time_zone),
    ...calendarPlaceLabels(deps, args),
    ...calendarAlertLabels(deps, args),
    ...await calendarSameTimeLabels(deps, 'calendar.update', args, ctx),
  };
  return Object.keys(labels).length > 0 ? labels : undefined;
};

/** D-325 (2026-10-24) — `work.type`: what a type of thing the owner keeps holds,
 *  so an AI can create one from nothing (the owner: "hint.tool for the create job
 *  so AI knows what shape the passport obj is"). Chat and the MCP wire carry this
 *  one tool and its one description. `kind` keeps the call generic; only assets
 *  have types today. Gated by the asset create's op: a type is described for
 *  creating one. */
const createWorkTypeHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    if (args.kind !== 'asset') {
      return invalidArgs(
        'work.type describes `asset` types only; the fields of a task, note, commitment or project are in work.create',
      );
    }
    if (!admitWorkEntityCreate(deps.getOpAdmissionGate?.(), ctx.execution_source, 'asset')) {
      return neededSwitchOff('work.type', ASSET_CREATE_OP_ID, ctx.execution_source);
    }
    const types = deps.getAssetTypes?.();
    if (!types) return executionError('asset types unavailable');
    if (args.type === undefined) {
      return {
        ok: true,
        result: {
          kind: 'asset',
          types: listAssetTypes(types.list()),
          note: 'Pass one `type` for its reminders. A thing no type fits is added with no type, and keeps no dates.',
        },
      };
    }
    const id = typeof args.type === 'string' ? args.type.trim() : '';
    if (id.length === 0) {
      return invalidArgs('work.type: `type` is an asset type such as `passport`; omit it to list every type');
    }
    const type = types.get(id);
    if (!type) return invalidArgs(`work.type: ${unknownAssetTypeText(id, types, 'work.type with no `type`')}`);
    const shape = describeAssetType(type);
    return {
      ok: true,
      result: {
        kind: 'asset',
        ...shape,
        // D-342 slice 4 — a type that names attributes (a pursuit) keeps the user's words under them,
        // with any time in them as the date it means (ruling 10): they are read on later days.
        // 2026-12-12 (D-342 §58; the owner: "go ahead") — and a type with a horizon (a pursuit) is told what a date the user
        //   gave is: a deadline its last day, a time with no day none. Told only to leave out a date the user did not give, the
        //   live chat gave "a half marathon in spring 2027" a day 1 of 3 (2 of 3 in slice 3) and "the B2 Spanish exam in June
        //   2027" 2027-06-01 3 of 3. Replayed on those create rounds, 6 answers an arm: a day 3 of 6 and 6 of 6 before, 0 and 1
        //   of 6 with this; "by Christmas" and "on 11 April" kept 6 of 6 either way, "this year" 31 December 6 of 6 (4 of 6
        //   before). Without its quoted examples it read "in June" as a deadline, 2027-06-30 (3 of 6 with a day).
        note: `Add one with work.create: kind "asset", type "${type.id}", its title${assetTypeNeedsHolder(type) ? ', holder_email' : ''} and dates under these names as YYYY-MM-DD${shape.attributes ? ', and attributes under these names, in the user\'s words' : ''}. Leave out a date the user did not give${shape.attributes !== undefined && Object.hasOwn(shape.attributes, 'horizon') ? ': a deadline ("by Christmas", "this year") is its last day; a time with no day ("in spring 2027", "in June") stays in `horizon` alone' : ''}.${shape.attributes ? ' Write any time in the title or attributes as the date it means, with its year, never "next year" or "this morning": they are read on later days.' : ''}`,
      },
    };
  };

/** The work-entity read tools' deps, from the chat tools' own (exported for the wiring pin,
 *  `escalation-contract-overlay-wiring.test.ts`). */
export const workEntityReadToolsDeps = (deps: ChatToolHandlerDeps): WorkEntityReadToolsDeps => ({
  ...(deps.bodyNumbers ? { bodyNumbersFor: (ctx: ChatDispatchContext) => bodyNumbersFor(deps.bodyNumbers!(), ctx.execution_source) } : {}),
  ...(deps.getSituationAccess ? { getReadScope: (ctx: ChatDispatchContext) => {
    const access = deps.getSituationAccess!(); return access ? createReadScope(access, ctx.execution_source) : undefined;
  } } : {}),
  // D-205 #3 — inject the PREDICATE, not the resolver: the gate logic stays in one place
  // and `work-entity-read-tools.ts` grows no grant-store dependency. `kind` IS the
  // collection (`task`/`note`/`commitment`/`project` are all `READABLE_COLLECTIONS`).
  isCollectionReadGranted: (collection, ctx) =>
    isCollectionReadGrantedForDispatch(deps, ctx, collection),
  // The `core.work-entity.read` verb-op — the CAPABILITY axis, same predicate-not-gate
  // injection. Mirrors `admitMemoryRead`'s wiring for `memory.search`.
  isVerbOpGranted: (ctx) =>
    admitWorkEntityRead(deps.getOpAdmissionGate?.(), ctx.execution_source),
  getResolver: () => deps.getWorkEntityResolver?.(),
  getTargetedReadDeps: () => deps.getWorkEntityTargetedReadDeps?.(),
  getOpAdmissionGate: () => deps.getOpAdmissionGate?.(),
  getContractOverlay: () => deps.getContractOverlay?.(),
  getEdgeStore: () => deps.getWorkEntityEdgeStore?.(),
  personName: id => situationPersonName(deps.getContactStore?.())(id),
});

const createWorkSearchHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    // D-407 slice 1 (A3) — an occasion is found as the rest are, and changed with the id this gives.
    const args = asObject(raw);
    if (args?.kind === 'occasion') return searchOccasionsFromChat(deps, args, ctx);
    return runWorkEntitySearchTool(workEntityReadToolsDeps(deps), raw, ctx);
  };

/** D-342 — a typed thing's read names each attribute its type keeps, an unset one as null, as its
 *  dates and readings are: an update calls no `work.type`, and changes what it read. */
const withTypeAttributes = (read: ChatDispatchResult): ChatDispatchResult => {
  if (!read.ok || !isPlainObject(read.result) || !isPlainObject(read.result.entity)) return read;
  const entity = read.result.entity;
  const attributes = isPlainObject(entity.attributes) ? entity.attributes : {};
  const unset = entity.kind === 'asset' && typeof entity.class_id === 'string'
    ? assetTypeAttributeNames(entity.class_id).filter((name) => attributes[name] == null) : [];
  if (unset.length === 0) return read;
  return { ...read, result: { ...read.result,
    entity: { ...entity, attributes: { ...attributes, ...Object.fromEntries(unset.map((name) => [name, null])) } } } };
};
const createWorkReadHandler =
  (deps: ChatToolHandlerDeps): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (args?.kind === 'occasion') return readOccasionFromChat(deps, args, ctx);
    return withTypeAttributes(await runWorkEntityReadTool(workEntityReadToolsDeps(deps), raw, ctx));
  };

// ────────────────────────────────────────────────────────────────
// Tier 2 source + manifest lookup
// ────────────────────────────────────────────────────────────────

export const createChatTier2Source = (deps: ChatToolHandlerDeps): Tier2Source => {
  // Enumerate every known recipe (SQLite + bundled) and project into
  // `Tier2RecipeEntry`. Bundled recipes aren't in `listStored()`, so
  // walk `ids()` and pull each via `get()` for the parsed
  // `RecipeDefinition`; publisher_id comes from the stored row when
  // present (SQLite path) and falls back to `metadata.author` for
  // bundled-only entries. Kernel recipes (`metadata.author ===
  // 'recued'`) get filtered out — they're runtime-bundled
  // implementation detail per `RESERVED_HANDLES` and never surface
  // in the marketplace / chat catalog. The downstream
  // `isRecipeChatExposed` filter still applies (`chat_exposed:
  // false` opt-out), so a kernel recipe missed here would still drop
  // at catalog-build time.
  // ⛔ ONE ENTRY, TWO READERS. The listing and the lookup by name build each recipe's entry here, so a
  //   tool found by name is the one the catalog lists (D-347 slice C follow-up, 2026-11-08). Which recipe
  //   is a tool, and its name, is `recipe-tools.ts`, which a key's own recipes are looked up by too.
  const entryOf = (
    found: RecipeTool,
    connectionSlotsOf: ((recipe: RecipeDefinition) => ReadonlyArray<Tier2ConnectionSlot>) | undefined,
  ): Tier2RecipeEntry => {
    const slots = connectionSlotsOf?.(found.recipe) ?? [];
    return { ...found, ...(slots.length > 0 ? { connection_slots: slots } : {}) };
  };
  return {
    listRecipes(): ReadonlyArray<Tier2RecipeEntry> {
      const store = deps.getRecipeStore();
      const entries: Tier2RecipeEntry[] = [];
      // D-320 §3.5 — read once per listing; see `ChatToolHandlerDeps.connectionChoices`.
      const connectionSlotsOf = deps.connectionChoices?.();
      for (const id of store.ids()) {
        const found = recipeTool(store, id);
        if (found) entries.push(entryOf(found, connectionSlotsOf));
      }
      return entries;
    },
    recipeNamed(name: string): Tier2RecipeEntry | null {
      const found = recipeToolNamed(deps.getRecipeStore(), name);
      return found === null ? null : entryOf(found, deps.connectionChoices?.());
    },
  };
};

export const createChatManifestLookup =
  (deps: ChatToolHandlerDeps): IngredientKindLookup =>
  (slug) => {
    const manifest = deps.getExecutorConfig().manifests.get(slug);
    if (!manifest) return null;
    // D-182 — a decomposed cli toolkit catalog is stamped `kind: 'connection'`
    // (decomposer.ts `catalogIngredient`); its cli-ness lives in the
    // `cli_invocation` connector runtime. Surface it as the `cli` kind so the
    // Tier-2 catalog gate's "Local tools" toggle governs whisper/docling/etc.,
    // not "Outbound connections". Mirrors `createManifestKindLookup`.
    if (isCliIngredient(manifest)) return 'cli';
    return manifest.kind ?? null;
  };

// ────────────────────────────────────────────────────────────────
// Tier 1 handler bundle factory
// ────────────────────────────────────────────────────────────────

/** ⛔⛔ SAY "NOTHING FOUND" IN WORDS, on every read that returns nothing.
 *
 *  Audited across ~1700 live empty dispatch results, and the signal was
 *  inconsistent three ways. `memory.search` says it plainly
 *  (`hint: "no memories saved yet — write one with memory.write"`).
 *  `contact` / `deal` / `account.search` bury it in
 *  `envelope.shape.measures.candidate_count: 0`. `mail.search` and
 *  `calendar.search` return a BARE `{ matches: [], collections: ["bench-mail"] }`
 *  — and `memory.search` has a second path returning `{ entries: [] }` with no
 *  hint at all. Same fact, four presentations, one of them wordless.
 *
 *  This file already knew: the D-205 fenced-read hint exists because
 *  "`{ matches: [] }` is indistinguishable from an empty mailbox". That
 *  reasoning was applied to the FENCE and never to the ordinary empty.
 *
 *  🔑 WHY IT MATTERS HERE: a model that does not register "there is nothing"
 *  supplies the value itself. Task 123 fabricated `pat@example.com` immediately
 *  after `deal.search` returned `candidates: []`. The grounding gate now refuses
 *  such a call at dispatch, but a refusal is a late, lossy correction — saying
 *  the truth plainly is the cheap one, and the two are complementary rather than
 *  alternatives.
 *
 *  ⚠ ADDITIVE ONLY. The existing container stays exactly as it was — callers and
 *  the D-214 flow compiler read `matches` / `candidates` / `entries`, and a
 *  changed envelope would break them. This adds a `hint` where none exists and
 *  NEVER overwrites one: `memory.search`'s "nothing matches 'pilotnote213'" is
 *  more specific than anything generic, and the fenced-read hint says something
 *  categorically different ("you are not allowed to read this", not "this is
 *  empty") — overwriting that would re-open the exact hole D-205 closed.
 *
 *  ⚠ Model-facing string — see `chat-prompt-optimization-log.md`. */
const EMPTY_RESULT_CONTAINERS = [
  // ⚠ `files` was ABSENT until the collection fence needed it, so `file.search`'s
  // empty result never got the explicit-empty sentence every other reader got — the
  // same enumeration-missed-one shape as the fence itself. An unlisted container does
  // not fail; it just stays quiet, which is the failure mode this list exists to fix.
  'matches', 'candidates', 'entries', 'memories', 'enrichments', 'rows', 'items', 'files',
] as const;

/** 2026-12-26 — the rest of that sentence for the owner's emails, where the words searched for are in none. Asked "When is
 *  my dentist appointment?", Chat found no dentist, searched for "appointment", and gave the hairdresser's email as the
 *  answer; asked "Is my gym membership cancelled?" it said yes, from the film club's email. Of 57 answers to such
 *  questions fourteen were wrong or half wrong, nine of them a plain "Yes"; with these words seven of 90, three a "Yes".
 *  ⚠ THE FIRST SENTENCE IS NOT DECORATION. Without it the AI took the rest as "do not look further": where the right email
 *  says the thing in other words it found 9 of 25, with both sentences 64 of 94 (`chat-prompt-optimization-log.md`). */
const NOT_THE_ANSWER_YET = 'is not the answer just because it is the only one. If it does not say that it is what was asked about, begin your '
  + "reply with what you did not find, then name that email, its sender's address and what it leaves open.";
const FOUND_IN_OTHER_WORDS = `The email may use other words: search for those as well. But one found that way ${NOT_THE_ANSWER_YET}`;
/** The same where each word is in some email and none holds them all: "tax refund" gave a shirt shop's refund, marked
 *  `partial_match` and nothing more, and the answer was "Yes". */
const HOLDS_SOME_WORDS = `One of them ${NOT_THE_ANSWER_YET}`;
/** ⛔ Only a search by words can be made again in others: one by sender or by date found what there is. */
const searchedMailByWords = (tool: string, args: unknown): boolean => {
  const query = tool === 'mail.search' ? asObject(args)?.query : undefined;
  return typeof query === 'string' && query.trim() !== '';
};

export const withExplicitEmpty = (
  tool: string,
  result: unknown,
  args?: unknown,
): unknown => {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) return result;
  const row = result as Record<string, unknown>;
  // ⛔ Never clobber a hint that is already there — it is always more specific,
  // and the fenced-read one means something else entirely.
  if (typeof row['hint'] === 'string' && row['hint'].length > 0) return result;
  // ⛔⛔ A PARTIAL READ IS NOT AN EMPTY ONE, and conflating them is the D-205
  // hazard wearing new clothes. `contact.search` returns
  // `{ candidates: [], partial: true, partial_failures: [{ source: 'local',
  // reason: '…' }] }` when a source could not be reached — the search did not
  // find nothing, it could not finish. Telling the owner "there are no matching
  // records" because their contact store was down is a confident false
  // statement, which is worse than the bare empty this function exists to fix.
  // Caught by probing the real handler, not by review.
  //
  // ⛔⛔ BUT IT GETS ITS OWN WORDS, because silence here INVERTED the signalling:
  // the first cut made a benign empty explicit and left the DANGEROUS case mute,
  // so `{ candidates: [], partial: true }` said less than `{ candidates: [] }`.
  // That is precisely the 2026-06-08 failure this codebase already paid for —
  // a held run returned `{"status":"ok","result":{"success":false,"steps":[],
  // "errors":[]}}` and a reasoning model read the flag-plus-empty-arrays as a
  // silent failure and looped until the turn timed out. A boolean beside an
  // empty collection is not a sentence, and the model supplies the sentence.
  //
  // ⚠ Fires whether or not the containers are empty: a partial read WITH rows
  // is just as misleading ("here are your 3 contacts" when ten exist).
  const failures = Array.isArray(row['partial_failures']) ? row['partial_failures'] : [];
  if (row['partial'] === true || failures.length > 0) {
    return {
      ...row,
      hint: `${tool} did NOT finish — `
        + `${failures.length > 0 ? `${failures.length} source(s) failed` : 'a source was unreachable'}`
        + '. Records may exist that are not shown here, so do not conclude there'
        + ' are none and do not supply a value from memory. Say the lookup was'
        + ' incomplete, or retry.',
    };
  }
  const containers = EMPTY_RESULT_CONTAINERS.filter((key) => Array.isArray(row[key]));
  // ⚠ No container ⇒ not a list-shaped read (a `.get`, a write receipt). Saying
  // "found nothing" about those would be a lie, not a clarification.
  if (containers.length === 0) return result;
  if (!containers.every((key) => (row[key] as unknown[]).length === 0)) return result;
  return {
    ...row,
    hint: `${tool} found nothing — there are no matching records. `
      + 'Do not supply a value it would have returned; say so, or ask.'
      + (searchedMailByWords(tool, args) ? ` ${FOUND_IN_OTHER_WORDS}` : ''),
  };
};

/** ⛔⛔ THE COLLECTION READ FENCE, APPLIED AT THE TABLE — derived from the tool's own
 *  `entity`, never hand-written per handler.
 *
 *  ⛔ THIS EXISTS BECAUSE THE HAND-WRITTEN VERSION MISSED ONE AND NOTHING FAILED.
 *  `contact` / `mail` / `calendar` each called the fence inside their handler;
 *  `file.search` never did, so an owner who revoked `data.file` still got their files
 *  back — driven, not theorised. The mail handler's own comment already recorded the
 *  pattern ("Same hole `contact.search` had"), which is the tell: a fence retrofitted
 *  reader-by-reader is a fence the next reader forgets. Same reasoning as
 *  `wrapEmptyResults` directly below — "applied at the TABLE, not inside each handler."
 *
 *  ⛔ IT FENCES THE TOOL'S OWN COLLECTION ONLY. The two other `contact` checks in this
 *  file are PLANE CROSSINGS — `deal.search` resolving a CRM record's contact reads the
 *  core graph — and belong where they are: they gate a sub-read inside a tool whose own
 *  entity is `crm`. Hoisting those here would fence the whole tool on a grant that only
 *  governs part of its answer.
 *
 *  ⚠ `work.*` IS DELIBERATELY OUT. Its collection is the work-entity KIND, which varies
 *  per call (`task` / `note` / `commitment` / …), so the check has to see the args —
 *  `work-entity-read-tools.ts` keeps it for that reason, through the same predicate. */
/** ⛔⛔ TOOLS WHOSE ANSWER SPANS PLANES, SO THE FENCE MUST STAY PER-SOURCE.
 *  `contact.search` fans out across the local graph AND the CRM mirrors. Its local
 *  source already fences — by THROWING, so the fan-out converts it into a NAMED
 *  `partial_failure` and the vendor candidates still come back. Fencing the whole tool
 *  at the table would replace a partial answer with an empty one and drop the CRM half
 *  on a grant that never governed it.
 *
 *  ⚠ THIS IS A HAND-WRITTEN EXCEPTION TO A DERIVED RULE, WHICH IS USUALLY THE BUG
 *  REPORT RATHER THAN THE FIX. The property it stands in for is "this tool reads
 *  exactly one collection", and nothing declares that today. The principled version is
 *  a per-tool marker on `Tier1ToolDescriptor` (single-source vs fan-out); until that
 *  exists, one named entry with its reason is honest and a silent regression is not. */
const FAN_OUT_TOOLS: ReadonlySet<string> = new Set(['contact.search']);

/** The array field each table-fenced tool answers in. A fenced read must return the
 *  tool's OWN empty container beside the hint — a caller that reads `files` and gets a
 *  bare `{hint}` sees an absent key, which is a third state neither "denied" nor
 *  "empty". The hand-written fence returned a mail-shaped `{matches, collections}` for
 *  every collection, so a fenced `calendar.search` answered in a field its own schema
 *  does not describe.
 *
 *  ⛔ Every tool `wrapCollectionFence` wraps MUST appear here — asserted by test, since
 *  a missing entry produces exactly the bare `{hint}` described above and nothing
 *  throws. */
export const FENCED_EMPTY_CONTAINER: Readonly<Record<string, string>> = {
  'contact.read': 'contacts',
  'mail.search': 'matches',
  'mail.read': 'messages',
  'document.read': 'documents',
  'document.search': 'matches',
  'calendar.search': 'matches',
  'file.search': 'files',
};

export const wrapCollectionFence = (
  handlers: Record<string, Tier1Handler>,
  deps: ChatToolHandlerDeps,
): Record<string, Tier1Handler> =>
  Object.fromEntries(Object.entries(handlers).map(([tool, handler]) => {
    // Collection read grants fence reads. Writes reach their own operation
    // grant checks and must never be turned into successful empty reads.
    if (TIER1_CLASSIFICATIONS[tool as keyof typeof TIER1_CLASSIFICATIONS] !== 'read') return [tool, handler];
    const entity = TIER1_TOOL_ENTITY[tool as keyof typeof TIER1_TOOL_ENTITY];
    const collection = entity === undefined || entity === 'work' || FAN_OUT_TOOLS.has(tool)
      ? undefined
      : OP_ENTITY_COLLECTION[entity];
    if (collection === undefined || !isReadableCollection(collection)) return [tool, handler];
    return [
      tool,
      (async (raw, ctx) => {
        if (!isCollectionReadGrantedForDispatch(deps, ctx, collection)) {
          // The tool's OWN empty shape + the fence hint — not a borrowed one. The
          // hand-written version returned a mail-shaped `{matches, collections}` for
          // contact and calendar too, so a fenced `contact.search` answered in a field
          // its caller does not read.
          const container = FENCED_EMPTY_CONTAINER[tool];
          return {
            ok: true,
            result: {
              ...(container !== undefined ? { [container]: [] as unknown[] } : {}),
              hint: collectionReadFencedHint(collection, isOwnersOwnCall(ctx.execution_source)),
            },
            ...ownerSwitchFix(`data.${collection}`, ctx.execution_source),
          };
        }
        return handler(raw, ctx);
      }) satisfies Tier1Handler,
    ];
  }));

/** D-259 § 7.4.3 — the chat/messenger half of the stop.
 *
 *  ⛔ WHY THIS EXISTS AT ALL: `recipe.run` is a Tier-1 tool and, until this
 *  landed, there was no Tier-1 stop. So when the owner said "forget that, do X
 *  instead", the model started X while the old run KEPT GOING — "instead"
 *  silently became "as well", against their real accounts. The duplicate gate
 *  does not catch it: that collapses an IDENTICAL recipe+args twin, and a steer
 *  is by definition to something else.
 *
 *  🔑 ONE MECHANISM, ANOTHER DOOR. This does not re-implement the arity rule —
 *  it calls the SAME `stopOwnRun` the MCP tool calls, scoped by the SAME
 *  `deriveChannelSessionId`. Re-implementing "one match stops, more than one
 *  refuses" per channel is how the two ends drift.
 *
 *  Authority is derived, never supplied: the wire carries INTENT (a recipe id)
 *  and the server resolves ownership from the stored source. */
const createRecipeStopHandler =
  (deps: ChatToolHandlerDeps, check = false): Tier1Handler =>
  async (raw, ctx) => {
    const registry = deps.getInFlightRegistry?.();
    if (!registry) return executionError('execution registry unavailable');
    if (!ctx.execution_source) {
      // No source ⇒ no ownership can be established. Fail closed rather than
      // fall back to a broader scope.
      return executionError('no execution source on this turn');
    }
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const runId = typeof args.run_id === 'string' ? args.run_id.trim() : '';
    const recipeId = typeof args.recipe_id === 'string' ? args.recipe_id.trim() : '';
    if ((runId === '') === (recipeId === '')) {
      return invalidArgs('pass exactly one of recipe_id or run_id');
    }
    // D-329 — a check stops here. A run that is not there is told after the yes, as
    // `not_found`, which is an answer rather than a refusal.
    if (check) return WOULD_RUN;
    const result = registry.stopOwnRun(
      deriveChannelSessionId(ctx.execution_source),
      runId !== '' ? { run_id: runId } : { recipe_id: recipeId },
    );
    // ⚠ `not_yours` is collapsed to `not_found` on the wire (§ 7.4.4): a model
    // that can tell them apart can probe for the owner's run ids. The registry
    // keeps both, and the audit row records which.
    const projected = result.status === 'not_yours'
      ? { status: 'not_found' as const }
      : result;
    return { ok: true, result: projected };
  };

/** D-402 slice F4 (§7.9, ruling 12) — the owner's chat takes an "Always" back: every standing permission
 *  the owner's chats, or the AI app the owner names, hold for a recipe, ended at once. The owner's own
 *  chat only: refused from a household member's, a customer's or any contracted chat. Never held: a
 *  revoke only removes. Says what it ended, for the model to tell the owner. */
const createRecipeStopAllowingHandler = (deps: ChatToolHandlerDeps): Tier1Handler => async (raw, ctx) => {
  const source = ctx.execution_source;
  if (source === undefined) return executionError('no execution source on this turn');
  if (preapprovalCallerOf(source)?.kind !== 'owner_chat') {
    return { ok: false, reason: 'channel_denied', detail: 'Only the user\'s own chat can stop allowing a recipe.' };
  }
  const args = asObject(raw);
  if (!args) return invalidArgs('args must be an object');
  const ref = typeof args.recipe_id === 'string' ? args.recipe_id.trim() : '';
  if (ref === '') return invalidArgs('recipe_id is required');
  const recipe_id = ref.includes('/') ? ref.slice(ref.lastIndexOf('/') + 1) : ref;
  const app = typeof args.app === 'string' ? args.app.trim() : '';
  let caller: import('@recued/contracts').PreapprovalCaller = { kind: 'owner_chat' };
  if (app !== '') {
    const contract_id = deps.aiAppContractOf?.(app);
    if (contract_id === undefined) return { ok: true, result: { status: 'not_found', said: `No AI app is called “${app}”, so nothing was ended.` } };
    caller = { kind: 'ai_app', contract_id };
  }
  const ended = deps.stopAllowing?.({ caller, recipe_id, by: 'owner_chat' });
  if (ended === undefined) return executionError('stopping what a recipe may do without asking is unavailable here');
  const summary = stopAllowingSummary(ended);
  const who = app !== '' ? app : 'your chats';
  return { ok: true, result: { status: summary !== '' ? 'stopped' : 'none', ended,
    said: summary !== '' ? `Ended ${summary}: ${who} now ask before each action of this recipe that asks.`
      : `Nothing let ${who} run this recipe without asking, so nothing was ended.` } };
};

// ────────────────────────────────────────────────────────────────
// recipe.schedule — D-193 amendment: chat's own way to schedule
// ────────────────────────────────────────────────────────────────

/** The grant op `recipe.schedule` is governed by (a native op: no recipe step
 *  can schedule another recipe, 2026-10-05). */
export const SCHEDULE_RECIPE_OP_ID = 'core.schedule.recipe';

/** Why `recipe.schedule` is refused for this dispatch, or `undefined` when it is
 *  admitted. Only the owner's chat and messenger turns may schedule, governed by the
 *  owner's contract while it holds `core.schedule.recipe` (granted unless the owner
 *  revoked it).
 *
 *  ⛔ 2026-12-05 — the owner retired 2026-10-05's "cli: allows", which let the owner's
 *  own local MCP client schedule too. Its route was the MCP source with no token (the
 *  stdio sentinel), and since D-411 slice 5 no door makes one: every MCP caller carries
 *  a token and is an AI app, and an AI app cannot schedule recipes. The wire no longer
 *  offers the tool (`MCP_WIRE_HIDDEN_REGISTRY_TOOLS`). An MCP source that reaches this
 *  anyway is refused below with every other door: no MCP source is owner-governed
 *  (`resolveGrantGoverningContractId` reads only chat and messenger as the owner's).
 *
 *  ⛔ Every other source is refused, whatever it holds. A schedule arms the
 *  OWNER's automation: its runs fire later on the system channel, which no
 *  contract governs, and run whatever recipe it names. A door's recipe authority
 *  is its inbound token, which this gate cannot read (`isOwnerRecipeGranted`
 *  answers for the owner only, by design), so a door that scheduled would reach
 *  past its token. That includes every remote MCP token, bound or not. The op's
 *  grant is NOT what keeps doors out, and it is not owner-default-only: D-261's
 *  pre-approval reads it too, for a door's one-shot that runs under the door's
 *  own retained authority once the owner approves
 *  (`preapproval-origin-authority.ts`).
 *
 *  Fail closed when no gate or source is wired. */
const recipeScheduleRefusal = (
  gate: Pick<OpAdmissionGate, 'isOpGranted' | 'isOwnerGoverned'> | undefined,
  source: ExecutionSource | undefined,
): string | undefined => {
  if (gate === undefined || source === undefined) {
    return 'recipe.schedule is not available here (nothing was scheduled)';
  }
  // D-419 slice 3 — nor a goal's own turn, which runs under the owner's contract: that is its ceiling, not its hand.
  if (source.channel === 'schedule' || goalWakeOf(source) !== undefined || !gate.isOwnerGoverned(source)) {
    return "recipe.schedule is only for the owner's own chat (nothing was scheduled)";
  }
  if (!gate.isOpGranted(source, SCHEDULE_RECIPE_OP_ID)) {
    return neededSwitchRefusalSentence("'recipe.schedule'", SCHEDULE_RECIPE_OP_ID, isOwnersOwnCall(source));
  }
  return undefined;
};

/** One entry of a door's diff, in words: a connection by name, a tool or an
 *  action by its id (as the webclient's notice words it). */
const doorEntryLabel = (entry: string): string => {
  if (entry.startsWith('connection:')) return `the ${entry.slice('connection:'.length)} connection`;
  if (entry.startsWith('ingredient:')) return entry.slice('ingredient:'.length);
  return entry;
};

/** What scheduling did to the recipe's webhook, for the model to pass on.
 *
 *  A schedule belongs to the recipe's main dish, made (with no settings) when
 *  it has none, and the recipe's webhook follows that dish (D-209). So the
 *  first schedule of a webhook recipe can move its door. The webclient tells
 *  the owner with a sticky notice on `schedules.create`; a chat result never
 *  reaches that, so the model is told to say it. A widening has to be named
 *  (D-207 §5.1g). An unchanged door is not news, so it is not here. */
const webhookDoorNote = (changes: readonly DishWebhookDoorChange[] | undefined): string | undefined => {
  const sentences: string[] = [];
  for (const change of changes ?? []) {
    const name = change.recipe_name?.trim() || change.recipe_id;
    const list = (entries: readonly string[] | undefined): string => (entries ?? []).map(doorEntryLabel).join(', ');
    switch (change.state) {
      case 'opened': {
        const added = list(change.added);
        const removed = list(change.removed);
        if (!change.was_open) {
          sentences.push(`${name}'s webhook is now on: messages coming in run with its main settings`
            + (added === '' ? '.' : ` and may use ${added}.`));
        } else {
          sentences.push(`${name}'s webhook changed what messages coming in may use`
            + (added === '' ? '' : `; now: ${added}`)
            + (removed === '' ? '' : `; no longer: ${removed}`) + '.');
        }
        break;
      }
      case 'closed': {
        const why = change.reason_code === 'no_account'
          ? ' until its settings choose a connection'
          : change.reason_code === 'refused' && change.reason !== undefined && change.reason.trim() !== ''
            ? ` (${change.reason.trim().replace(/\.$/, '')})`
            : ' for now; saving its settings again retries';
        sentences.push(`${name}'s webhook is ${change.was_open ? 'now ' : ''}off: messages coming in are refused${why}.`);
        break;
      }
      case 'kept_revoked':
        sentences.push(`${name}'s webhook stays off: its access was turned off, and scheduling does not turn it back on.`);
        break;
      default:
        break;
    }
  }
  return sentences.length === 0 ? undefined : `Tell the user: ${sentences.join(' ')}`;
};

/** D-193 amendment (2026-10-05) — schedule an installed recipe from chat.
 *
 *  It replaced the D-193 "Schedule recipe" RECIPE, whose `core.schedule.recipe`
 *  step was the only one that could schedule another recipe. The owner ruled no
 *  recipe step may; chat schedules here, granted by its contract. The same
 *  handler the Run dialog and Automation use makes the row
 *  (`schedule-installed-recipe.ts`), so its refusals are theirs: a recipe that is
 *  not installed, a pack it needs that is missing, a cron below the floor. */
const createRecipeScheduleHandler =
  (deps: ChatToolHandlerDeps, check = false): Tier1Handler =>
  async (raw, ctx) => {
    const args = asObject(raw);
    if (!args) return invalidArgs('args must be an object');
    const refusal = recipeScheduleRefusal(deps.getOpAdmissionGate?.(), ctx.execution_source);
    if (refusal !== undefined) return { ok: false, reason: 'classification_blocked', detail: refusal };
    const schedule = deps.getInstalledRecipeScheduler?.();
    if (!schedule) return executionError('scheduling is unavailable on this server');

    const rawId = typeof args.recipe_id === 'string' ? args.recipe_id.trim() : '';
    if (rawId === '') return invalidArgs('recipe.schedule needs recipe_id, as <publisher>/<slug>');
    if (args.mode !== 'one_shot' && args.mode !== 'recurring') {
      return invalidArgs('mode must be "one_shot" or "recurring"');
    }
    const mode = args.mode;
    let run_at: number | undefined;
    let cron_expression: string | undefined;
    if (mode === 'one_shot') {
      run_at = parseInstantWithOffset(args.run_at) ?? undefined;
      if (run_at === undefined) {
        return invalidArgs(
          'one_shot needs run_at: an ISO 8601 date-time WITH a timezone offset, e.g. 2026-07-04T15:00:00-07:00',
        );
      }
    } else {
      cron_expression = typeof args.cron_expression === 'string' ? args.cron_expression.trim() : '';
      if (cron_expression === '') {
        return invalidArgs('recurring needs cron_expression: five fields, e.g. "0 8 * * 1" for Mondays at 8:00');
      }
    }
    if (args.dish_id !== undefined && (typeof args.dish_id !== 'string' || args.dish_id.trim() === '')) {
      return invalidArgs('dish_id, when given, must be a dish id; normally omit it');
    }
    if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
      return invalidArgs('enabled, when given, must be true or false; normally omit it');
    }

    const store = deps.getRecipeStore();
    const recipe_id = resolveRecipeId(rawId, store);
    // The recipe's own publisher, as the Run dialog sends it. (The retired step
    // sent none, so its schedules all read `local`.)
    const publisher_id = store.getStored(recipe_id)?.publisher_id
      ?? store.get(recipe_id)?.metadata?.author
      ?? 'local';
    const input: InstalledRecipeScheduleInput = {
      recipe_id,
      publisher_id,
      mode,
      ...(run_at !== undefined ? { run_at } : {}),
      ...(cron_expression !== undefined ? { cron_expression } : {}),
      ...(typeof args.dish_id === 'string' ? { dish_id: args.dish_id.trim() } : {}),
      ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
    };
    try {
      // D-329 — a check makes the schedule's own checks and stops before it arms anything
      // or makes a dish.
      if (check) {
        schedule(input, { check: true });
        return WOULD_RUN;
      }
      const { schedule: made, webhook_doors } = schedule(input);
      const note = webhookDoorNote(webhook_doors);
      // The next run in the zone the schedule runs in (its own, else the host's,
      // as the scheduler reads it), with that zone's offset. "…T08:00:00-07:00"
      // reads as the time the user asked for; UTC would leave the model a
      // conversion to get wrong in what it tells them.
      const zone = cronZoneFor(made, Intl.DateTimeFormat().resolvedOptions().timeZone);
      return {
        ok: true,
        result: {
          status: 'scheduled',
          schedule_id: made.schedule_id,
          recipe_id: `${publisher_id}/${recipe_id}`,
          mode,
          ...(made.next_run_at !== null ? { next_run_at: formatIsoWithOffset(made.next_run_at, zone) } : {}),
          enabled: made.enabled,
          ...(note !== undefined ? { note } : {}),
        },
      };
    } catch (error) {
      // The handler's refusals are written for a person: "Recipe 'x' not found",
      // the missing packs by name, an invalid cron.
      return refusalOf(error);
    }
  };


const createPromptScheduleHandler = (deps: ChatToolHandlerDeps,
  action: 'run_prompt' | 'list' | 'update' | 'pause' | 'resume' | 'remove', check = false): Tier1Handler => async (raw, ctx) => {
  const args = asObject(raw);
  if (!args) return invalidArgs('args must be an object');
  const source = ctx.execution_source, gate = deps.getOpAdmissionGate?.();
  // Only the owner's own chat and messenger turns, under the Scheduled prompts grant. ⛔ 2026-12-05 — the owner's
  // local MCP client could too, by the MCP source with no token (the stdio sentinel). No door has made that source
  // since D-411 slice 5: every MCP caller carries a token and is an AI app, so the route was refused to every caller,
  // and it went as `recipe.schedule`'s did (`recipeScheduleRefusal`). The MCP wire no longer lists these tools
  // (`MCP_WIRE_HIDDEN_REGISTRY_TOOLS`).
  const ownerChat = source && (source.channel === 'chat' || source.channel === 'messenger') && source.actor === 'user_self';
  if (!source || !gate || !ownerChat || !gate.isOwnerGoverned(source) || !gate.isOpGranted(source, 'core.schedule.prompt')) {
    return { ok: false, reason: 'classification_blocked', detail: 'Scheduled prompts require your own chat and the Scheduled prompts grant.' };
  }
  const service = deps.getPromptSchedules?.();
  if (!service) return executionError('Scheduled prompts are unavailable.');
  try {
    if (action === 'list') return { ok: true, result: (await service.list(args.all === true ? undefined : ctx.session_id)).map(promptScheduleForChat) };
    let result;
    if (action === 'run_prompt') {
      // D-338 §13 — a chat's call arrives with its turn's zone (`withTurnZone`, before the
      // hold), and its approved run keeps it; a call that still has none is told to name one.
      if (typeof args.time_zone !== 'string' || args.time_zone.trim() === '') {
        return invalidArgs('time_zone is required: an IANA zone such as America/New_York.');
      }
      // One schedule per call, however often it runs (its check, its approval): keyed by its
      // turn and its arguments. ⛔ 2026-12-05 — `creation_id`, which an MCP client sent in
      // place of a turn, went with that client's route.
      if (!ctx.turn_id) return executionError('Nothing was scheduled: the call came without its conversation turn.');
      result = await service.create(args, createHash('sha256').update(`tool:${ctx.turn_id}:${JSON.stringify(args)}`).digest('hex'), check);
    } else if (action === 'update') result = await service.update(args, check);
    else result = await service.control(action, args, check);
    return check ? WOULD_RUN : { ok: true, result: result ? { ...promptScheduleForChat(result),
      conversation_href: `#chat/session/${encodeURIComponent(result.session_id)}` } : { removed: true, schedule_id: args.schedule_id } };
  } catch (error) { return refusalOf(error); }
};

const scheduleNames = (deps: ChatToolHandlerDeps) => (args: unknown, ctx: ChatDispatchContext) => scheduleAskLabels(deps, args, ctx.time_zone);

export const buildChatTier1Handlers = (
  deps: ChatToolHandlerDeps,
): Record<string, Tier1Handler> => wrapSphereFence(wrapCollectionFence(wrapEmptyResults({
  'contact.search': createContactSearchHandler(deps),
  'contact.read': createContactReadHandler(deps),
  'contact.write': createContactWriteHandler(deps),
  'mail.search': createMailSearchHandler(deps),
  'mail.read': createMailReadHandler(deps),
  'document.read': createDocumentReadHandler(deps),
  'document.search': createDocumentSearchHandler(deps),
  'calendar.search': createCalendarSearchHandler(deps),
  'memory.search': createMemorySearchHandler(deps),
  'memory.relations': createMemoryRelationsHandler(deps),
  'memory.write': createMemoryWriteHandler(deps),
  'memory.forget': createMemoryForgetHandler(deps),
  'enrichment.search': createEnrichmentSearchHandler(deps),
  'deal.search': createDealSearchHandler(deps),
  'account.search': createAccountSearchHandler(deps),
  'situation.query': async (raw, ctx) => {
    const access = deps.getSituationAccess?.();
    if (!access) return executionError('Situation query unavailable');
    // D-343 (2026-11-14) — `close: true`: the user wants to close this day. Taken off before the
    // query, which knows no such key.
    // 2026-12-19 (the Pursuits demo, deepseek-flash: `{"time": "2027-03-06", "close": false}` and, with `close: true`, a
    //   range from and to one day were each refused, a round lost, and the refusal left the morning's finished
    //   suggestions out of "Your day") — `close: false` closes nothing, and a range of one day is that day.
    const given = raw !== null && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'close')
      ? raw as Record<string, unknown> : null;
    const { close, ...rest } = given ?? { close: undefined };
    const closing = given !== null && close !== false;
    const oneDay = (time: unknown): unknown => {
      if (time === null || typeof time !== 'object' || Array.isArray(time)) return time;
      const { first_day, last_day, ...other } = time as Record<string, unknown>;
      return typeof first_day === 'string' && first_day === last_day && Object.keys(other).length === 0 ? first_day : time;
    };
    // 2026-12-25 — and "today" is its date, which the day's records are kept by.
    const dated = (time: unknown): unknown => typeof time === 'string' ? access.dayOf(time, ctx.time_zone) : time;
    const query = closing ? { ...rest, time: dated(oneDay(rest.time)) } : rest;
    if (closing && (close !== true || typeof query.time !== 'string')) {
      return invalidArgs('situation.query: `close: true` goes with one day as `time`, "YYYY-MM-DD"');
    }
    try {
      const { situationModelProjection } = await import('./situations/model-projection.js');
      const { situationSourceCitations } = await import('./chat-situation-source-citations.js');
      // D-338 — a day the model names is read on the turn's clock, which `current_date` is in.
      const whole = await access.read(given !== null ? query : raw, ctx.execution_source, undefined, ctx.time_zone);
      // 2026-12-25 — a close asks about the items of a day the owner has lived: what the read covered is not its question,
      //   and it has the pursuits it asks about, and how one whose date has come went, by its own list.
      const { day: _day, looked_at: _lookedAt, calendars: _calendars, note: _note, target_days: _targetDays, ...items } = whole;
      const { closingItemBefore, closingItemDue, closingToolSteps } = await import('./chat-closing-day.js');
      // 2026-12-27 (D-343 §10.67) — nor is what is due another day: asked about with the day's own, the passport due the day
      //   before came up at every close they typed (20 of 20), as one of "two things from today". Listed apart, for a record
      //   of one they did all the same to cite.
      const closed = { title: '', from: query.time as string, to: query.time as string }; const zone = ctx.time_zone ?? 'UTC';
      const apart = closing ? whole.clusters.flatMap((cluster) => cluster.items)
        .filter((item) => !closingItemDue(item, closed, zone) || closingItemBefore(item, closed, zone)) : [];
      const native = !closing ? whole : apart.length === 0 ? items : { ...items, clusters: items.clusters
        .map((cluster) => ({ ...cluster, items: cluster.items.filter((item) => !apart.includes(item)) }))
        .filter((cluster) => cluster.items.length > 0 || cluster.omitted > 0) };
      // D-338 — each item says when it happens on that clock (`when_text`), as `calendar.search`
      // does (given only epoch ms, a model put meetings an hour early), and which ones the owner's
      // notifications call only "a reminder in Yours".
      const read = { ok: true as const, ...situationSourceCitations(native, situationModelProjection(native, situationPersonName(deps.getContactStore?.()),
        { zone: ctx.time_zone, isPrivate: access.isPrivate }), ctx.channel) };
      if (!closing || ctx.execution_source === undefined) return read;
      const pursuits = (access.eveningPursuits?.(ctx.execution_source) ?? [])
        .map((pursuit) => ({ title: pursuit.private ? 'Pursuit in Yours' : pursuit.title, ref: pursuit.ref }));
      const result = read.result !== null && typeof read.result === 'object' ? read.result as Record<string, unknown> : {};
      // D-343 (2026-11-15) — what is already recorded for the day, from any conversation.
      let recorded: ReturnType<NonNullable<ReturnType<NonNullable<ChatToolHandlerDeps['getClosingRecords']>>>['recorded']> = [];
      try { recorded = deps.getClosingRecords?.()?.recorded(query.time as string, ctx.time_zone) ?? []; } catch { recorded = []; }
      const already_recorded = recorded.map((record) => ({ title: record.title, outcome: record.outcome, ...(record.ref ? { ref: record.ref } : {}) }));
      return { ...read, result: { ...result, ...(pursuits.length > 0 ? { pursuits } : {}),
        ...(already_recorded.length > 0 ? { already_recorded } : {}),
        ...(apart.length > 0 ? { not_asked_about: apart.map((item) => ({ title: item.what.value ?? item.kind, ref: item.ref,
          ...(item.when_day !== undefined ? { due: item.when_day } : {}), ...(access.isPrivate(item) ? { private: true } : {}) })) } : {}),
        how_to_close: closingToolSteps(query.time as string, already_recorded.length > 0,
          apart.length > 0 ? { pursuits: pursuits.length > 0 } : undefined) } };
    } catch (error) {
      const { SituationAccessError } = await import('./situations/access.js');
      if (error instanceof SituationAccessError) return { ok: true, result: { refused: true, hint: error.message } };
      return invalidArgs(error instanceof Error ? error.message : 'Invalid situation query');
    }
  },
  'work.search': createWorkSearchHandler(deps),
  'work.read': createWorkReadHandler(deps),
  'work.type': createWorkTypeHandler(deps),
  'work.create': createWorkCreateHandler(deps),
  'calendar.create': createCalendarCreateHandler(deps),
  'calendar.update': createCalendarUpdateHandler(deps),
  'work.update': createItemUpdateHandler(deps),
  'episode.record': createEpisodeRecordHandler(deps),
  'goal.read': createGoalReadHandler(deps),
  'goal.start': createGoalStartHandler(deps),
  'goal.tell': createGoalTellHandler(deps),
  'file.search': createFileSearchHandler(deps),
  'recipe.run': createRecipeRunHandler(deps),
  'recipe.stop': createRecipeStopHandler(deps),
  'recipe.stop_allowing': createRecipeStopAllowingHandler(deps),
  'recipe.schedule': createRecipeScheduleHandler(deps),
  'schedule.run_prompt': createPromptScheduleHandler(deps, 'run_prompt'),
  'schedule.list': createPromptScheduleHandler(deps, 'list'),
  'schedule.update': createPromptScheduleHandler(deps, 'update'),
  'schedule.pause': createPromptScheduleHandler(deps, 'pause'),
  'schedule.resume': createPromptScheduleHandler(deps, 'resume'),
  'schedule.remove': createPromptScheduleHandler(deps, 'remove'),
}), deps), deps);

/** No source-specific native reader can silently ignore an item boundary.
 * Work reads filter before counting; situation reads have their own adapter. */
const wrapSphereFence = (handlers: Record<string, Tier1Handler>, deps: ChatToolHandlerDeps): Record<string, Tier1Handler> =>
  Object.fromEntries(Object.entries(handlers).map(([tool, handler]) => [tool, (async (raw, ctx) => {
    const access = deps.getSituationAccess?.();
    const signature = (): string | undefined => {
      if (!access) return undefined;
      const scope = createReadScope(access, ctx.execution_source);
      return JSON.stringify([scope.context.owner, scope.context.all_spheres, scope.context.spheres,
        scope.context.grants.isVerbOpGranted('core.work-entity.read'),
        ['asset', 'task', 'note', 'commitment', 'project', 'booking'].map(kind => scope.context.grants.isCollectionReadGranted(kind))]);
    };
    let before: string | undefined;
    if (tool === 'work.search' || tool === 'work.read') {
      try { before = signature(); }
      catch (error) { return { ok: true, result: { refused: true, hint: error instanceof Error ? error.message : 'These records are not available for this contract.' } }; }
    }
    // D-410 slice 4a — an AI automation's turn reads its case's own email, by its exact mailbox and id: its dispatch
    // admits only an email attached to the turn (`aiAutomationTurnAdmitsCall`), and its case must hold it. So it reads
    // an earlier one of that email's conversation, which its sender already has. Every other read of its source is
    // refused below, since it reads nothing else of the owner's (§6, §15.1).
    const automation = tool === 'mail.read' ? aiAutomationOf(ctx.execution_source) : undefined;
    const case_id = automation?.case_id;
    const holds = (ref: { readonly slug: string; readonly record_id: string }): boolean => automation !== undefined && case_id !== undefined
      && deps.aiAutomationCaseHolds?.({ automation_id: automation.automation_id, case_id }, ref) === true;
    const caseOwnEmail = automation !== undefined && raw !== null && typeof raw === 'object'
      && typeof (raw as { slug?: unknown }).slug === 'string' && typeof (raw as { record_id?: unknown }).record_id === 'string'
      && (holds(raw as { slug: string; record_id: string })
        || deps.aiAutomationReadsEarlier?.((ctx.ai_automation_mail ?? []).filter(holds), raw as { slug: string; record_id: string }) === true);
    if (!caseOwnEmail && ['contact.search', 'contact.read', 'mail.search', 'mail.read', 'document.read', 'document.search', 'calendar.search', 'memory.search', 'enrichment.search', 'deal.search', 'account.search', 'file.search'].includes(tool)) {
      if (access) {
        try { if (createReadScope(access, ctx.execution_source).limited) return { ok: true, result: { refused: true, hint: SPHERE_READ_REFUSAL } }; }
        catch (error) { return { ok: true, result: { refused: true, hint: error instanceof Error ? error.message : 'These records are not available for this contract.' } }; }
      }
    }
    const result = await handler(raw, ctx);
    if (before !== undefined) {
      try { if (before !== signature()) return { ok: true, result: { refused: true, hint: 'Permissions changed during this read. Refresh before relying on it.' } }; }
      catch { return { ok: true, result: { refused: true, hint: 'This contract no longer permits this read.' } }; }
    }
    return result;
  }) satisfies Tier1Handler]));

/** ⛔ Applied at the TABLE, not inside each handler. Eight readers each
 *  remembering to describe their own empty is eight chances to drift, and the
 *  audit above is what that drift looks like after a year. */
export const wrapEmptyResults = (
  handlers: Record<string, Tier1Handler>,
): Record<string, Tier1Handler> =>
  Object.fromEntries(Object.entries(handlers).map(([tool, handler]) => [
    tool,
    (async (raw, ctx) => {
      const out = await handler(raw, ctx);
      // Content search owns its coverage and refusal wording. A generic empty
      // sentence would turn unreadable/unindexed documents into a false negative.
      return out.ok && tool !== 'document.search' ? { ...out, result: withExplicitEmpty(tool, out.result, raw) } : out;
    }) satisfies Tier1Handler,
  ]));

/** Convenience export — bin.ts passes this entire bundle to
 *  `createInternalToolRegistry({ tier1Handlers, tier2Source,
 *  manifestLookup, tier2Dispatch, tier3Dispatch })`. The registry's
 *  per-name override table only applies known Tier 1 names; the unused
 *  channel-isolation guard + `getByName` shape stay verbatim. */
/** D-225 § 9.5.1 — the chat catalog's raw catalog-op source.
 *
 *  The callable definitions come from the shared `rawOpToolEntries` projection.
 *  Chat also reads the installed MCP binding when it looks up a native tool name.
 *
 *  🔑 Emitting an entry is VISIBILITY, not authority. What a chat caller may
 *  actually invoke is still the contract's per-op grant, and whether a given
 *  call holds is still the op's risk/approval — the two axes of § 9.7. Chat
 *  arrives as `user_self`, so the owner's author-default admits; a door arrives
 *  with a contract id and needs its grant.
 *
 *  A raw WRITE a pack's recipe makes is left out here as at the door
 *  (`buildRecipeOpCoverage`); one the owner's own recipe makes is not. */
/** D-247 D9 — is this Tier-2 catalog entry REACHABLE for `source`?
 *
 *  ⛔⛔ KEPT BESIDE THE REGISTRY, NOT THREADED THROUGH IT, and that is doctrine
 *  rather than convenience: `chat-orchestrator.ts` states it for the raw ops —
 *  *"Kept beside (rather than inside) the ordinary registry because raw
 *  visibility is derived from the turn's contract"* — and a recipe's visibility
 *  became contract-derived the moment D-247 gave it a grant. `InternalToolRegistry`
 *  and its three wrappers stay unchanged; touching them is the sign this drifted
 *  back to threading a source through `list` / `listByTier` / `getByName`.
 *
 *  ⛔ THREE EXPOSURE SURFACES CONSUME THIS AND THEY FAIL INDEPENDENTLY: the chat
 *  catalog (`buildCatalog`), the `tools.search` handler (which returns Tier-2
 *  matches straight to the model), and the MCP door's `tools/list`. Each has a
 *  source in hand; a filter wired into one of them is a hole in the other two.
 *  Dispatch re-checks separately (`admitTier2`), because a name the model already
 *  holds from an earlier turn survives a revoke otherwise.
 *
 *  ⚠ THE KEY IS DERIVED FROM THE TOOL NAME, not from a store read, and the two
 *  must agree. A Tier-2 entry's name is `<publisher>/<recipe_id>` where the
 *  publisher came from `stored.publisher_id ?? metadata.author` — the SAME
 *  resolution `recipeGrantKeyFor` performs. Deriving from the name keeps this off
 *  the per-turn hot path (no SQLite read per entry per turn); the equivalence is
 *  pinned by test, because a key formed two ways is a grant that writes to one
 *  address and reads from another. */
export const createChatTier2GrantFilter = (
  deps: ChatToolHandlerDeps,
): ((source?: ExecutionSource) => (toolName: string) => boolean) => (source) => {
  const gate = deps.getOpAdmissionGate?.();
  // ⚠ No gate wired ⇒ UNFILTERED, which is today's behaviour and keeps every
  // dbless / partial harness working. Deliberate, and pinned by test so it stays
  // a decision someone reads rather than a hole. Mirrors `createChatRawOpSource`.
  if (!gate) return () => true;
  // ⛔ An ABSENT source DENIES, for the same reason the raw-op source fails
  // closed: `isOwnerRecipeGranted` answers `false` for anything ungoverned, so a
  // synthesised source would look identical to a working one while admitting on
  // a different question.
  if (!source) return () => false;
  // ⛔⛔ A DOOR IS NOT OURS TO GATE, AND CONFUSING THAT WITH "NO GRANT" HIDES
  // EVERY TIER-2 RECIPE ON EVERY DOOR. A door's recipe authority is its INBOUND
  // TOKEN (`inboundTokenAuthorize` → `allowed_tools`, D-232 § 20.19), already
  // enforced on that path; the `recipe.*` axis is owner-scoped (D7). Asking
  // `isOwnerRecipeGranted` without this check reads a door's structural `false`
  // as a revoke and takes the whole catalog down on a surface that was working.
  if (!gate.isOwnerGoverned(source)) return () => true;
  return (toolName: string) => {
    const slash = toolName.indexOf('/');
    // Not a `<publisher>/<recipe_id>` name ⇒ not a Tier-2 recipe ⇒ not ours to
    // gate. An ingredient slug never contains `/`, which is what makes this safe.
    if (slash <= 0 || slash === toolName.length - 1) return true;
    // D-419 slice 3 — a goal's own turn: the recipes it was proven to only read with, which its owner's AI may run too.
    const goal = goalWakeOf(source);
    if (goal !== undefined) return deps.goalReads?.(goal, toolName) === true;
    return gate.isOwnerRecipeGranted(
      source,
      recipeGrantEntry(toolName.slice(0, slash), toolName.slice(slash + 1)),
    );
  };
};

/** D-247 D9 — refuse to serve the OWNER'S catalog to a source that is not the
 *  owner. The fail-CLOSED sibling of {@link createChatTier2GrantFilter}.
 *
 *  ⛔⛔ THE FILTER BESIDE THIS ONE DELIBERATELY RETURNS `() => true` FOR A DOOR,
 *  and that is correct on the path it was written for: a door's recipe
 *  authority is its inbound token, and the llm_gateway turn never calls
 *  `buildCatalog` at all — it builds its own catalog from `allowed_tool_names`
 *  and omits `tools.search` entirely. So today a door cannot reach these two
 *  surfaces, and the `() => true` branch is unreached.
 *
 *  ⛔ WHICH MEANS THE ISOLATION IS STRUCTURAL, NOT ENFORCED — safe by ROUTING.
 *  The day a contracted source reaches the ordinary chat path (an `mcp.chat`
 *  driven by a non-`user_self` caller is exactly that change), both surfaces
 *  hand over the owner's ENTIRE installed catalog — names, descriptions and arg
 *  schemas — because `allowed_tools` gates dispatch on that path, not listing.
 *  Nothing would be dispatchable and nothing would fail; the owner's whole
 *  workflow inventory would simply be readable.
 *
 *  🔑 SO THIS IS A REFUSAL, NOT A FILTER. Adding filtering here would duplicate
 *  the inbound token's job and invite the two to disagree. Refusing says the
 *  truth: these surfaces serve one tenant, and a second one arriving is a
 *  routing error, not a narrower catalog.
 *
 *  ⚠ It fires ONLY on an AFFIRMATIVELY non-owner-governed source. No gate
 *  wired, or no source, proceeds exactly as today — so this cannot break a
 *  dbless / partial harness, and it is a no-op on every path that works now.
 *  ⚠ The precedent for throwing rather than returning an empty catalog is
 *  `assertRecallCorpusSelector`: at an authority boundary a silent empty result
 *  reads as "nothing is installed", which is a worse answer than a failure.
 *
 *  ⚠ THIS CLASS HAS FAILED HERE BEFORE. `tools.search` accepted and threaded
 *  `tier2GrantFilter` but never READ it until 2026-08-20 — "the grant worked in
 *  the catalog and silently did not in search". Three surfaces, one question,
 *  and they fail independently. */
export const createChatOwnerCatalogGuard = (
  deps: ChatToolHandlerDeps,
): ((source?: ExecutionSource) => void) => (source) => {
  const gate = deps.getOpAdmissionGate?.();
  if (!gate || !source) return;
  if (gate.isOwnerGoverned(source)) return;
  throw new Error(
    'chat catalog: the owner tool catalog is not servable to a contracted source',
  );
};

/** D-428 § 5.3 (7) — each pack's connections, read from the stores that its call reads (`dispatchRawOp`), so the list and the
 *  call cannot disagree. Undefined on a host that runs no such call. */
const chatPackConnections = (deps: ChatToolHandlerDeps): PackConnectionChoices | undefined => {
  const from = deps.getRawOpDispatchDeps?.();
  return from === undefined ? undefined : packConnectionChoices(from);
};

export const createChatRawOpSource = (
  deps: ChatToolHandlerDeps,
): ((source?: ExecutionSource) => RawOpToolEntry[]) => (source) => {
  // D-419 slice 3 — a goal's own turn sees the actions of the packs its owner let it use, and no others: none that picks
  // its vendor in the run either, since the owner ticked no such thing. A write an installed recipe makes stays hidden
  // here as it is for a chat: the recipe carries its checks, and a goal runs only those that read, so it gives that to its
  // owner.
  const goal = goalWakeOf(source);
  // ⛔ COMPUTED BEFORE THE PACK-SCAN EARLY EXIT. Canonical tools do not come from
  // an installed pack, so a server with no packs scanned must still offer them —
  // the first cut sat below `if (!scan) return []` and contributed nothing on
  // exactly the setup that has connections but no Tier-P packs.
  const canonical = goal !== undefined ? [] : rawOpToolEntriesFrom(
    (deps.getCanonicalOpTools?.() ?? []) as unknown as readonly RawOpToolDescriptor[],
  );
  const scan = deps.scanInstalledPacks;
  if (!scan) return canonical;
  const getManifest = (slug: string) => deps.getExecutorConfig().manifests.get(slug);
  // D-247 open item 2 — §8 RECIPE-PREFERRED SUPPRESSION, same as the door.
  // ⛔ This call passed two args while the MCP door passed three, so a raw WRITE
  // an installed recipe already covers stayed VISIBLE to chat while the grant
  // catalog beside it (`wire-chat-orchestrator`, which has always passed
  // coverage) had already suppressed it — one doctrine answered two ways on one
  // surface. Under D2 it is not load-bearing (op rows default OFF, so the raw
  // tool is gated anyway); it is wired because a second answer is how the first
  // one stops being true.
  //
  // 🔑 The pack resolution must be the SAME one the descriptors use, or an
  // `ingredient:`-authored write maps to no op id and silently fails to suppress.
  //
  // ⚠ `getRecipeStore` is DECLARED required, but `wire-reception-substrate.ts:466`
  // supplies it through a conditional spread, so a real composition can omit it
  // and the compiler cannot see that. Absent ⇒ no coverage, which is this
  // module's documented safe direction (over-exposure, never hiding a write) and
  // leaves the raw op gated by its own grant regardless.
  const recipeStore = deps.getRecipeStore?.();
  const coverage = recipeStore
    ? buildRecipeOpCoverage(recipeStore, buildPackOpResolution(scan, getManifest))
    : undefined;
  const gate = deps.getOpAdmissionGate?.();
  // D-428 § 5.3 (7) — the owner's own chats are shown the names of the connections (D-320, ruling 12), and only where a pack
  // has several; never a goal's own turn, nor an AI automation's.
  const shown = source !== undefined && isShownConnections(gate, source);
  const universe = buildRawOpToolDescriptors(scan, getManifest, coverage, undefined, shown ? chatPackConnections(deps) : undefined)
    .filter((descriptor) => goal === undefined || goalUsesOperation(goal, descriptor.opId));
  // ⚠ No gate wired ⇒ unfiltered, which is today's behaviour and keeps every
  // dbless / partial harness working. Deliberate, and pinned by test so it stays
  // a decision someone reads rather than a hole.
  // D-255 — canonical entries ride the SAME source hook, so chat-orchestrator's
  // single `rawOpSource` lookup finds them and routes them to the single
  // `rawOpDispatch`. ⛔ They carry NO per-op contract grant of their own: a
  // canonical op dispatches its RESOLVED vendor op, which the gate judges inside
  // the run, and its visibility was already decided by the connection's operation
  // profile in the builder.
  if (!gate) return [...rawOpToolEntriesFrom(universe, { includeMcpBinding: true }), ...canonical];
  // ⛔ An ABSENT source DENIES. `TurnContext.source` is optional ("only for bare
  // test harnesses"), so a missing one is reachable — and `isOpGranted` returns
  // TRUE when no contract governs, so passing a synthesised or undefined source
  // would make the filter admit everything while looking identical to a working
  // one. Fail closed instead: no source, no derived catalog.
  if (!source) return [];
  return [
    ...rawOpToolEntriesFrom(visibleRawOps(universe, (grantId) => gate.isOpGranted(source, grantId)), { includeMcpBinding: true }),
    ...canonical,
  ];
};

/** D-428 §5.3 — what a pack's action is, by the name a finished job called it, for the learner (D-219). The chat's
 *  registry knows none of them, so one such call left the whole job unjudged and "Worth remembering?" never came. It
 *  ran, so what Chat lists now (a grant, a recipe that carries the write) is not asked; one whose pack or connection is
 *  gone is `null`, and a case that needs it goes stale. */
export const createChatPackActionLookup = (
  deps: Pick<ChatToolHandlerDeps, 'scanInstalledPacks' | 'getExecutorConfig' | 'getCanonicalOpTools'>,
): ((tool_name: string) => ToolEntry & { title: string } | null) => (tool_name) => {
  if (tool_name.startsWith(CANONICAL_OP_TOOL_PREFIX)) {
    const offered = (deps.getCanonicalOpTools?.() ?? []).find((one) => one.wireName === tool_name);
    return offered === undefined ? null
      : { ...rawOpToolEntriesFrom([offered as unknown as RawOpToolDescriptor])[0]!, title: offered.title };
  }
  return deps.scanInstalledPacks === undefined ? null
    : installedPackAction(deps.scanInstalledPacks, (slug) => deps.getExecutorConfig().manifests.get(slug), tool_name);
};

/** D-346 follow-up (2026-11-08) — the pack actions installed but switched off for the OWNER
 *  (Self (you) → Ops on the Contracts page), so `tools.search` can say so instead of "nothing
 *  installed does it". The owner deserves to know everything; a contract's app learns nothing
 *  about what is installed, so any other source gets none. A pack action is on for the owner
 *  unless they switched it off (`ownerOnlyAdjustedAuthorDefault`), so this is what they turned
 *  off, not every action they never turned on. */
export const createChatRawOpTurnedOffSource = (
  deps: ChatToolHandlerDeps,
): ((source?: ExecutionSource) => RawOpToolEntry[]) => (source) => {
  const scan = deps.scanInstalledPacks;
  const gate = deps.getOpAdmissionGate?.();
  if (!scan || !gate || !source || !gate.isOwnerGoverned(source)) return [];
  // D-419 slice 3 — nobody reads it in a goal's own turn, which could do nothing about it.
  if (goalWakeOf(source) !== undefined) return [];
  const getManifest = (slug: string) => deps.getExecutorConfig().manifests.get(slug);
  const recipeStore = deps.getRecipeStore?.();
  const coverage = recipeStore
    ? buildRecipeOpCoverage(recipeStore, buildPackOpResolution(scan, getManifest))
    : undefined;
  const universe = buildRawOpToolDescriptors(scan, getManifest, coverage, undefined, chatPackConnections(deps));
  return rawOpToolEntriesFrom(universe.filter((descriptor) => !gate.isOpGranted(source, descriptor.grantId)), { includeMcpBinding: true });
};

/** D-225 § 9.5.1 step 2b — invoke a raw catalog op from chat.
 *
 *  Mirrors `createChatTier2Dispatch`: resolve, dispatch, project. The dispatch
 *  itself is `dispatchRawOp`, unchanged and unwrapped — the SAME function the
 *  inbound door calls. Chat supplies its own `execution_source` (owner chat
 *  arrives `(chat, user_self)`), so the admission resolves to the owner
 *  author-default rather than a door's grant, and the op's risk/approval is the
 *  global row either way (§ 9.7).
 *
 *  🔑 **ONE ASK.** A `held` outcome projects to the same `awaiting_approval`
 *  shape Tier 1/2/3 already surface — chat does not add a second consent step of
 *  its own. Two asks for one action trains click-through, and the engine's
 *  preflight gate is already the single boundary ("no second enforcement path").
 *
 *  ⚠ `held` and `ask` are NOT errors. A held write is the expected, successful
 *  outcome of asking for one; returning an error envelope would tell a weak
 *  model to retry, which is exactly the loop the door's own handler avoids. */
/** D-255 — dispatch a CANONICAL op from chat. Routed inside the raw-op dispatch
 *  below, so one hook serves both and chat-orchestrator needs no branch.
 *
 *  ⛔ THE SAME TRANSIENT-RECIPE PATH THE DOOR USES. A canonical op-step expands to
 *  a vendor dispatch PLUS the projection that makes the result canonical, so the
 *  unit of execution is a recipe; R2 resolves it against the named connection
 *  INSIDE the run, and the gate judges the RESOLVED vendor op. Chat supplies
 *  `(chat, user_self)` and a door supplies its own contract — the same code, a
 *  different contract id, which is the whole point of not branching here. */
const dispatchChatCanonicalOp = async (
  deps: ChatToolHandlerDeps,
  toolName: string,
  args: unknown,
  ctx: ChatDispatchContext,
): Promise<ChatDispatchResult> => {
  // ⛔ VALIDATE BEFORE REACHING FOR THE EXECUTOR. A bad alias or a missing
  // connection is the caller's error and must say so; surfacing "executor
  // unavailable" first would blame the server for the caller's typo.
  const opId = toolName.slice(CANONICAL_OP_TOOL_PREFIX.length);
  const dot = opId.indexOf('.');
  if (dot <= 0) {
    return { ok: false, reason: 'execution_error', detail: `unknown canonical op '${toolName}'` };
  }
  const a = (args ?? {}) as Record<string, unknown>;
  const verb = opId.slice(dot + 1);
  const connection = a.connection;
  const named = typeof connection === 'string' && connection.length > 0;
  // ⛔⛔ FAN-OUT IS `search`-ONLY. Omitting the connection on a write would write to
  // EVERY connected CRM, and `read` takes an id that belongs to exactly one
  // connection (D-254). `search` alone has no id and no side effect, so
  // "look everywhere unless told otherwise" is safe and is what a caller means.
  if (!named && verb !== 'search') {
    return {
      ok: false,
      reason: 'execution_error',
      detail: `'${toolName}' requires a 'connection' argument naming the enrolled connection.`,
    };
  }
  const built = buildCanonicalOpRecipe({
    alias: opId.slice(0, dot),
    verb: opId.slice(dot + 1),
    ...(a.args !== undefined ? { args: a.args as Record<string, unknown> } : {}),
  });
  if (!built.ok) return { ok: false, reason: 'execution_error', detail: built.reason };
  // D-336 (spec §48–§49) — a CRM change given an id that is not a CRM record's, or a CRM
  // contact the user named only in part, is refused first. The record's id is the call's own
  // argument, so the run's settings are not needed to read it.
  const refused = await crmChangeRefusal(deps, built.recipe, {}, ctx, toolName);
  if (refused !== undefined) return refused;
  // D-337 slice K — not asked while a call of this turn waits, when it would ask, as a recipe the
  // chat runs is not (slice L), unless its round gathers it (D-177 §N.15.9). Read as the
  // vendor-neutral op it runs (`core.crm.*`, `core.acct.*`), so a write waits and a read never.
  // ⛔ This path checked nothing until 2026-11-10: harmless while the chat's writes ran unasked,
  // live once they asked (§N.15.7), when a second ask could be answered first.
  const gather = roundGatherFor(ctx, toolName, args);
  const alias = opId.slice(0, dot);
  const family = (CRM_ALIAS_VALUES as readonly string[]).includes(alias) ? 'crm'
    : (ACCT_ALIAS_VALUES as readonly string[]).includes(alias) ? 'acct' : undefined;
  if (gather === undefined && family !== undefined) {
    const notAsked = recipeNotAskedYet(deps, {
      ...built.recipe,
      steps: [{ id: 'result', op: `core.${family}.${alias}.${verb}` }],
    } as unknown as RecipeDefinition, ctx);
    if (notAsked !== null) return notAsked;
  }

  const execute = deps.getExecuteRecipe?.();
  if (!execute) {
    return { ok: false, reason: 'execution_error', detail: 'recipe executor unavailable' };
  }
  const runOne = (conn: string): Promise<unknown> => execute({
    recipe: built.recipe,
    config: { [CANONICAL_OP_CONNECTION_VAR]: conn },
    trigger_source: 'chat',
    ...(ctx.execution_source !== undefined ? { execution_source: ctx.execution_source } : {}),
  } as unknown as ExecuteRequest, { ...(gather !== undefined ? { defer_ask: gather.defer_ask } : {}), ...chainRequestOption(ctx) });

  if (named) {
    const response = (await runOne(connection as string)) as ExecuteResponse;
    // The run's address, and its hold, beside what the model reads (unchanged):
    // a write held for the owner's approval is then known by its run — the
    // owner's chat records its late result, and the email door its follow-up
    // (D-318 audit). A recipe run's dispatch carries the same (`wrapRecipeRunResult`).
    const run_id = executeResponseAuditRunId(response);
    const records = recordFixesOf(response.run_needs);
    const held: ChatDispatchResult = {
      ok: true,
      result: response as unknown as Record<string, unknown>,
      ...(response.awaiting_approval === true ? { run_held: { kind: 'approval' as const } } : {}),
      ...(run_id !== undefined ? { run_id } : {}),
      // D-410 slice 1c — a call its record refused: the record, under the owner's answer (§17.1).
      ...(records.length > 0 ? { fixes: records } : {}),
    };
    return markGathered(held, ctx, (approval_channels) => ({
      ...held, result: { ...response, approval_channels: [...approval_channels] } as unknown as Record<string, unknown>,
    }));
  }
  // Unnamed `search` — every connection the DESCRIPTOR offers, which is already the
  // profile-granted set, so the fan-out can never reach a connection the catalog
  // would not have advertised.
  const serving = (deps.getCanonicalOpTools?.() ?? [])
    .find((d) => d.opId === opId)?.connections ?? [];
  if (serving.length === 0) {
    return {
      ok: false,
      reason: 'execution_error',
      detail: `no connection serves '${opId}' — name one, or enrol a connection that does.`,
    };
  }
  const fanout = await runCanonicalSearchFanout(serving, runOne);
  return { ok: true, result: fanout as unknown as Record<string, unknown> };
};

export const createChatRawOpDispatch = (
  deps: ChatToolHandlerDeps,
): ChatRawOpDispatch => async (toolName, args, ctx, options) => {
  // D-255 — one hook, two derived families. Routed by prefix here rather than by a
  // second hook in chat-orchestrator, so the catalog lookup, the dispatch seam and
  // the audit path stay single.
  if (toolName.startsWith(CANONICAL_OP_TOOL_PREFIX)) {
    return dispatchChatCanonicalOp(deps, toolName, args, ctx);
  }
  const getDispatchDeps = deps.getRawOpDispatchDeps;
  if (!getDispatchDeps) return executionError('raw op dispatch unavailable');
  const dispatchDeps = getDispatchDeps();
  if (!dispatchDeps) return executionError('raw op dispatch unavailable');
  if (!toolName.startsWith(OP_TOOL_PREFIX)) {
    return invalidArgs(`not a raw catalog op: ${toolName}`);
  }
  const opArgs = asObject(args);
  if (opArgs === null) return invalidArgs('raw catalog-op arguments must be an object');
  const opId = toolName.slice(OP_TOOL_PREFIX.length);
  // ⛔ REFUSE RATHER THAN DISPATCH WITHOUT A SOURCE. `executionSource` is a
  // REQUIRED field of `RawOpDispatchRequest`, but `ctx.execution_source` is
  // optional — and this call used to spread it in conditionally under a
  // whole-object `as`, which silenced the missing-field check. A source-less
  // request reaches `admitRawOp`, whose gates no-op for contract-free sources
  // by design ("no governing contract ⇒ the gate is a no-op"; "Contract-free
  // sources bypass" `isFrozenByPause`), and then dereferences
  // `executionSource.channel`. Neither outcome is one to reach by accident.
  if (!ctx.execution_source) {
    return executionError('cannot dispatch operation: no execution source on this turn');
  }
  // D-177 §N.15.9 — a call its round repeats holds beside the round's others of its op, and is asked
  // with them when the round ends.
  const gathering = gathersInRound(ctx.turn_state, ctx.execution_source, toolName, args);
  const callKey = gatherCallKey(toolName, args);
  try {
    const outcome = await dispatchRawOp(dispatchDeps, {
      opId,
      args: opArgs,
      executionSource: ctx.execution_source,
      ...(ctx.contract_snapshot ? { contractSnapshot: ctx.contract_snapshot } : {}),
      // D-337 slice K — not asked while a call of this turn waits for the owner, unless its round
      // gathers it.
      askAfter: (op_key) => gathering && op_key !== undefined && roundAccepts(ctx.turn_state, callKey, op_key)
        ? undefined : askAfterWaiting(ctx.execution_source, ctx.turn_state),
      ...(gathering ? {
        deferAsk: (hold: DeferredHold) => deferToRound(ctx.turn_state, { ...hold, tool_name: toolName, call_key: callKey }),
      } : {}),
      // D-348 slice 5 — the request this turn is part of, for the rule the owner accepted for it.
      ...chainRequestOfTurn(ctx, toolName),
      // D-410 part 5c, step 3b — a case's booking call's mark, from the case's own tool alone.
      ...(options?.stepOptions !== undefined ? { stepOptions: options.stepOptions } : {}),
      // D-419 slice 3 — a goal's call is kept on its goal before its owner is asked.
      ...(options?.askFirst !== undefined ? { askFirst: options.askFirst } : {}),
    });
    // D-329 — kept for its round's approval, it is told where that went once it is out.
    if (outcome.kind === 'held' && outcome.gathered === true) {
      readsOnceAsked(ctx.turn_state, outcome.run_id, (approval_channels) =>
        projectRawOpOutcome({ ...outcome, approval_channels }, ctx.execution_source));
    }
    return projectRawOpOutcome(outcome, ctx.execution_source);
  } catch (e) {
    if (e instanceof AppChangeError) return { ok: false, reason: 'execution_error', detail: e.message, app_error: e.outcome.app_error };
    return refusedAtRecord(e, opId) ?? executionError(errMessage(e));
  }
};

/** D-225 § 9.5.1 — project a `dispatchRawOp` outcome into a chat tool result.
 *
 *  🔑 Extracted as a PURE function rather than injecting a fake dispatcher. The
 *  behaviour worth pinning here is the PROJECTION — what the agent is told about
 *  a held run — not that a stub was called. A test-only dependency seam would
 *  have added a hole to production shape to observe something that was never
 *  about the dependency.
 *
 *  ⛔ `held` and `ask` are SUCCESSES, not errors. A held write is the expected
 *  outcome of asking for one; an error envelope tells a weak model to retry,
 *  which is the loop the door's own handler is careful to avoid. The held
 *  message therefore carries do-NOT-resend + tell-the-user.
 *
 *  🔑 ONE ASK: `held` projects to the same `awaiting_approval` shape Tier 1/2/3
 *  already surface, so chat adds no second consent of its own. */
export const projectRawOpOutcome = (
  outcome: RawOpDispatchOutcome,
  /** The conversation the operation was asked from, as for a held run. */
  conversation?: unknown,
): ChatDispatchResult => {
  switch (outcome.kind) {
    case 'result':
      return { ok: true, result: outcome.result };
    case 'held': {
      // D-410 ruling 22 — held for a colleague's yes: the owner has nothing to approve, and only the colleague answers.
      if (outcome.colleague !== undefined) {
        return {
          ok: true,
          run_held: { kind: 'colleague', colleague: outcome.colleague.name },
          run_id: outcome.run_id,
          result: {
            status: 'awaiting_colleague',
            op: outcome.op_id,
            message: heldForColleagueChatMessage(outcome.colleague.name),
            ...(outcome.colleague.until !== undefined ? { waits_until: new Date(outcome.colleague.until).toISOString() } : {}),
            ...(outcome.colleague.undelivered !== undefined ? { email: HELD_FOR_COLLEAGUE_NOT_EMAILED } : {}),
            ...(conversationCarriesOn(conversation) ? { after_approval: HELD_FOR_COLLEAGUE_CARRIES_ON_MESSAGE } : {}),
          },
        };
      }
      // D-419 slice 3 — a goal's turn goes on without the answer, and has nobody to tell of it.
      if (isGoalTurnSource(conversation)) {
        return { ok: true, run_held: { kind: 'approval' }, run_id: outcome.run_id,
          result: { status: 'awaiting_approval', awaiting_approval: true, op: outcome.op_id, message: GOAL_ASKED_DETAIL } };
      }
      // D-329 — where else the owner answers it, as a held run says: the conversation's own
      // channel first, when the request goes there.
      const elsewhere = approvalElsewhereMessage(outcome.approval_channels ?? [], approvalChannelOf(conversation));
      return {
        ok: true,
        run_held: outcome.gathered === true ? { kind: 'approval', gathered: true } : { kind: 'approval' },
        run_id: outcome.run_id,
        result: {
          status: 'awaiting_approval',
          awaiting_approval: true,
          op: outcome.op_id,
          message: HELD_FOR_APPROVAL_CHAT_MESSAGE,
          ...(elsewhere !== undefined ? { approval_elsewhere: elsewhere } : {}),
          // D-337 — the conversation carries on with the outcome, as a held run's says.
          ...(conversationCarriesOn(conversation) ? { after_approval: HELD_CARRIES_ON_MESSAGE } : {}),
        },
      };
    }
    case 'ask':
      return {
        ok: true,
        result: { status: 'requires_approval', op: outcome.op_id, message: outcome.message },
      };
    case 'refused':
      return {
        ok: false,
        reason: outcome.blocked === true ? 'classification_blocked' : outcome.code !== undefined ? 'invalid_args' : 'execution_error',
        detail: outcome.message,
      };
    // D-337 slice K — not asked: nothing was held, so nothing waits on it.
    case 'not_asked':
      return { ok: false, reason: 'not_asked_yet', detail: notAskedYetMessage(outcome.waiting) };
  }
};

/** What a chat raw-op dispatch returns. Structural, matching the shape the
 *  other chat dispatches use. */
export type ChatRawOpDispatch = (
  toolName: string,
  args: unknown,
  ctx: ChatDispatchContext,
  /** D-410 part 5c, step 3b — set by a case's booking tool alone: the options its call runs with
   *  (`aiAutomationCaseBookingOptions`). The model's own calls never carry any. */
  options?: {
    readonly stepOptions?: import('@recued/contracts').StepOptions;
    /** D-419 slice 3 — set by the host for a goal's own turn: told before the call is held for its owner. */
    readonly askFirst?: import('./raw-op-dispatch.js').RawOpAskFirst;
  },
) => Promise<ChatDispatchResult>;

/** The held-run message. Expected-outcome framing + do-NOT-resend + tell-the-
 *  user, so a weak/local model never loops on an approval it cannot resolve. */
const HELD_FOR_APPROVAL_CHAT_MESSAGE =
  'This operation is held for the owner\'s approval. Do NOT resend it — tell the '
  + 'user it is waiting for them to approve.';

/** D-410 ruling 22 — the held-for-a-colleague message: only the colleague answers, so the model neither resends it nor
 *  asks the owner to approve it. ⚠ Model-facing string — see `chat-prompt-optimization-log.md`. */
export const heldForColleagueChatMessage = (name: string): string =>
  `This operation is held until a colleague approves it: the owner's check "${name}" asked them by email. Do NOT `
  + 'resend it, and do not ask the user to approve it: only that colleague can. Tell the user it is waiting for '
  + `"${name}".`;

/** D-410 ruling 22 — beside it when the colleague's email could not go yet. ⚠ Model-facing string. */
export const HELD_FOR_COLLEAGUE_NOT_EMAILED = 'The email to the colleague could not be sent yet; Recued tries again each minute.';

export const buildChatToolRegistryInputs = (deps: ChatToolHandlerDeps) => ({
  tier1Handlers: buildChatTier1Handlers(deps),
  // 2026-12-16 (D-342 §81) — what a work call's record is, for the chat's own line about it ("Waiting for your approval:
  //   Mark a milestone reached."), as its card names it. Display only: the call is what runs.
  titleLabels: (tool: string, args: unknown): ApprovalValueLabels | undefined =>
    tool === 'work.update' || tool === 'work.create' ? workTitleLabels(deps, args) : undefined,
  // D-329 — a write's own refusal, asked before the owner is (`checkBeforeAsking`).
  tier1Checks: {
    'work.create': (args: unknown, ctx: ChatDispatchContext) => checkWorkCreate(deps, args, ctx),
    'work.update': (args: unknown, ctx: ChatDispatchContext) => checkWorkUpdate(deps, args, ctx),
    'calendar.create': checkedBy(createCalendarCreateHandler, deps),
    'calendar.update': checkedBy(createCalendarUpdateHandler, deps),
    'memory.write': checkedBy(createMemoryWriteHandler, deps),
    'memory.forget': checkedBy(createMemoryForgetHandler, deps),
    'contact.write': (args: unknown, ctx: ChatDispatchContext) => checkContactWrite(deps, args, ctx),
    // 2026-11-30 — and a record that says nothing of a pursuit its evening asked about.
    'episode.record': (args: unknown, ctx: ChatDispatchContext) => checkEpisodeRecord(deps, args, ctx),
    // D-419 slice 2 — a goal with no number to go by, a day that has passed or an automation that is not there.
    'goal.start': (args: unknown, ctx: ChatDispatchContext) => checkGoalStart(deps, args, ctx),
    'goal.tell': (args: unknown, ctx: ChatDispatchContext) => checkGoalTell(deps, args, ctx),
    'recipe.stop': checkedBy(createRecipeStopHandler, deps),
    'recipe.schedule': checkedBy(createRecipeScheduleHandler, deps),
    'schedule.run_prompt': checkedBy((d, check) => createPromptScheduleHandler(d, 'run_prompt', check), deps),
    'schedule.update': checkedBy((d, check) => createPromptScheduleHandler(d, 'update', check), deps),
    'schedule.pause': checkedBy((d, check) => createPromptScheduleHandler(d, 'pause', check), deps),
    'schedule.resume': checkedBy((d, check) => createPromptScheduleHandler(d, 'resume', check), deps),
    'schedule.remove': checkedBy((d, check) => createPromptScheduleHandler(d, 'remove', check), deps),
  },
  tier1AskLabels: {
    'memory.write': (args: unknown, ctx: ChatDispatchContext) => memoryAskLabels(deps, args, ctx),
    'memory.forget': (args: unknown) => savedFactLabels(deps, args),
    'contact.write': (args: unknown, ctx: ChatDispatchContext) => contactAskLabels(deps, args, ctx),
    'work.create': (args: unknown, ctx: ChatDispatchContext) => workAskLabels(deps, args, ctx.time_zone),
    // 2026-12-24 (D-343 §10.63) — and what a close closes, or opens again, as the chat may be told it later.
    'work.update': async (args: unknown, ctx: ChatDispatchContext) => {
      const labels = { ...await workAskLabels(deps, args, ctx.time_zone), ...itemChangeLabels(deps, args, ctx),
        ...chatEmpties(deps, 'work.update', args, ctx.time_zone) };
      return Object.keys(labels).length > 0 ? labels : undefined;
    },
    // D-343 — the tasks a day's record ticks off, by their own names, for its ask.
    'episode.record': async (args: unknown, ctx: ChatDispatchContext) => {
      const store = deps.getWorkEntityCrudDeps?.()?.store;
      const records = args !== null && typeof args === 'object' ? (args as { records?: unknown }).records : undefined;
      const named: Record<string, string> = {};
      for (const record of Array.isArray(records) ? records : []) {
        const item = (record as { item?: { collection?: unknown; id?: unknown } } | null)?.item;
        if (store === undefined || item?.collection !== 'task' || typeof item.id !== 'string') continue;
        const title = store.readTask(item.id)?.title;
        if (typeof title === 'string' && title.trim() !== '') named[item.id] = title;
      }
      // D-343 (2026-11-15) — what the day already holds, from any conversation, so a second close
      // of one day (Telegram, then the app) says so before the owner approves it.
      const call = args !== null && typeof args === 'object' ? args as { day?: unknown; time_zone?: unknown } : {};
      // A record of an item this call records again is replaced by it, so it is not "already" there
      // beside it (the 2026-11-15 drive: "Done: Read 20 pages" and "Already recorded: read 20 pages of my book").
      const cited = new Set((Array.isArray(records) ? records : []).flatMap((record) => {
        const item = (record as { item?: { collection?: unknown; id?: unknown } } | null)?.item;
        return typeof item?.collection === 'string' && typeof item.id === 'string' ? [`${item.collection}\u0000${item.id}`] : [];
      }));
      let ask: Awaited<ReturnType<typeof episodeRecordAsk>>;
      try { ask = await episodeRecordAsk(deps, args, ctx); } catch { ask = undefined; }
      // 2026-12-25 (D-343 §10.66) — nor is one this call takes off the day ("Removes").
      const removes = Object.fromEntries((ask?.takes_off ?? []).map((record) => [record.id, record.name]));
      let earlier: Record<string, string> = {};
      try {
        const kept = typeof call.day === 'string'
          ? deps.getClosingRecords?.()?.recorded(call.day, typeof call.time_zone === 'string' ? call.time_zone : undefined) ?? [] : [];
        earlier = Object.fromEntries(kept.filter((record) => !Object.hasOwn(removes, record.id)
          && (record.ref === undefined || !cited.has(`${record.ref.collection}\u0000${record.ref.id}`)))
          .map((record, n) => [String(n), `${record.title}${record.outcome === 'skipped' ? ' (skipped)' : ''}`]));
      } catch { earlier = {}; }
      // 2026-11-30 — the pursuits the day counts toward, linked by name too ("Counts toward"), and those its evening asked
      // about that it has no record of (its `left_out`, "Left out"): the owner sees both before saying yes.
      // 2026-12-24 (D-343 §10.61) — and the bills, bookings and other commitments its yes closes, with its tasks ("Ticks off").
      //   §10.63 — and what it opens again, a done the day kept that they take back ("Opens again").
      const toward = Object.fromEntries((ask?.counts_toward ?? []).map((pursuit) => [pursuit.id, pursuit.name]));
      // 2026-12-26 — and those it only skips something of ("Pursuit"): nothing counts toward them that day.
      const skipsOf = Object.fromEntries((ask?.skips_of ?? []).map((pursuit) => [pursuit.id, pursuit.name]));
      const pauses = Object.fromEntries((ask?.pauses ?? []).map((pursuit) => [pursuit.id, pursuit.name]));
      const leftOut = Object.fromEntries((ask?.left_out ?? []).map((pursuit) => [pursuit.id, pursuit.name]));
      const closes = Object.fromEntries((ask?.closes ?? []).map((item) => [item.id, item.name]));
      const reopens = Object.fromEntries((ask?.reopens ?? []).map((item) => [item.id, item.name]));
      const labels = { ...(Object.keys(named).length > 0 ? { item: named } : {}), ...(Object.keys(earlier).length > 0 ? { recorded_before: earlier } : {}),
        ...(Object.keys(toward).length > 0 ? { counts_toward: toward } : {}), ...(Object.keys(skipsOf).length > 0 ? { skips_of: skipsOf } : {}),
        ...(Object.keys(pauses).length > 0 ? { pauses } : {}), ...(Object.keys(leftOut).length > 0 ? { left_out: leftOut } : {}),
        ...(Object.keys(closes).length > 0 ? { closes } : {}), ...(Object.keys(reopens).length > 0 ? { reopens } : {}),
        ...(Object.keys(removes).length > 0 ? { takes_off: removes } : {}) };
      return Object.keys(labels).length > 0 ? labels : undefined;
    },
    'calendar.create': (args: unknown, ctx: ChatDispatchContext) => calendarSameTimeLabels(deps, 'calendar.create', args, ctx),
    'calendar.update': (args: unknown, ctx: ChatDispatchContext) => calendarAskLabels(deps, args, ctx),
    // D-419 slice 2 — its number as Recued read it, its automations by name, and which of their steps still ask.
    'goal.start': (args: unknown, ctx: ChatDispatchContext) => goalAskLabels(deps, args, ctx),
    'goal.tell': (args: unknown, ctx: ChatDispatchContext) => goalTellLabels(deps, args, ctx),
    // 2026-12-23 — a schedule by the name of what it runs, and when that is, in words.
    'recipe.stop': scheduleNames(deps),
    'recipe.schedule': scheduleNames(deps),
    'schedule.run_prompt': scheduleNames(deps),
    'schedule.update': scheduleNames(deps),
    'schedule.pause': scheduleNames(deps),
    'schedule.resume': scheduleNames(deps),
    'schedule.remove': scheduleNames(deps),
  },
  // D-336 slice G — what a held write meets, told when it is held.
  tier1AskNotices: {
    'memory.write': (args: unknown, ctx: ChatDispatchContext) => memoryAskNotices(deps, args, ctx),
    // 2026-12-23 — and what is on the calendar already at the time an event would take.
    'calendar.create': (args: unknown, ctx: ChatDispatchContext) => calendarSameTimeNotices(deps, 'calendar.create', args, ctx),
    'calendar.update': (args: unknown, ctx: ChatDispatchContext) => calendarSameTimeNotices(deps, 'calendar.update', args, ctx),
  },
  tier2Source: createChatTier2Source(deps),
  manifestLookup: createChatManifestLookup(deps),
  tier2Dispatch: createChatTier2Dispatch(deps),
  // ⛔ D-228 slice 4 — NO `tier3Dispatch`. The registry's parameter is optional
  // and the catalog now emits no tier-3 entry, so a dispatch could only ever be
  // reached by a name nothing advertised. Supplying a handler that refuses
  // everything would be a second, silent gate; supplying none says the surface
  // does not exist, which is the truth.
  rawOpSource: createChatRawOpSource(deps),
  // D-346 follow-up — what the owner switched off, for `tools.search` to name.
  rawOpTurnedOffSource: createChatRawOpTurnedOffSource(deps),
  // D-428 §5.3 — what a pack's action is, for the learner's reading of a finished job.
  packActionOf: createChatPackActionLookup(deps),
  // D-247 D9 — shared by all three Tier-2 exposure surfaces.
  tier2GrantFilter: createChatTier2GrantFilter(deps),
  ownerCatalogGuard: createChatOwnerCatalogGuard(deps),
  rawOpDispatch: createChatRawOpDispatch(deps),
});

/** Re-export for callers that want to construct the ctx for
 *  out-of-orchestrator dispatches (tests, future MCP wire wrapping).
 *  No new contract — this just narrows the import surface. */
export type { ChatDispatchContext, ChatDispatchResult };
