import type { MailFollowUp, MailFollowUpStart, MailFollowUpReschedule, MailFollowUpGet, MailFollowUpPage, MailFollowUpList, MailFollowUpReplyTarget, MailFollowUpReplyNotification } from '../mail-follow-up.js';
/** Extension ↔ recued-server rpc method registry.
 *
 *  Mirrors the method table in `backend/server/src/ws-server.ts`. When
 *  a new method is added on the server, append an entry here so
 *  callers get compile-time checking. When a method is renamed, change
 *  it here and the caller will fail to compile — forcing an update.
 *
 *  The types are intentionally minimal (request fields only the
 *  server cares about, response fields only the client uses). Richer
 *  domain shapes stay in their own modules (CacheEntry, Schedule, …)
 *  and are re-referenced here.
 */

import type { RpcMethodSpec } from './types.js';
import type {
  StorageKindsResponse,
  StoragePurgePreview,
  StoragePurgePreviewRequest,
  StoragePurgeRunRequest,
  StoragePurgeRunResult,
  StorageKeepFromRequest,
  StorageKeepFromResult,
} from '../owner-storage.js';
import type { WriteRuleRow, WriteRuleSuggestionRow } from '../write-approval-rule.js';
import type { BodyNumbersMode } from '../body-numbers.js';
import type { ChainRuleRow, ChainSuggestionRow } from '../chain-rule.js';
import type { StatedRecord, StoredOpProof } from '../op-proof.js';
import type {
  OwnerCheck, OwnerCheckInput, OwnerCheckPersonRemindOutcome, OwnerCheckPersonWait, OwnerCheckRecipeOption,
} from '../owner-checks.js';
import type { OwnerSettingsCount } from '../ai-automation-settings.js';
import type { OwnerAskAdviceView } from '../owner-ask-advice.js';
import type { OwnerCheckExample, StoredOwnerCheckTest } from '../owner-check-test.js';
import type { BrowserPassRow, BrowserPassSuggestionRow, BrowserRequestPass } from '../browser-pass.js';
import type { BrowserLoginRow, BrowserSecretPrompt } from '../browser-secret.js';
import type {
  TriggerPreapprovalChoice,
  TriggerPreapprovalGrantRequest,
  TriggerPreapprovalTrigger,
  TriggerPreapprovalView,
} from '../trigger-preapproval.js';
import type { ArchiveRemoteBackup, ArchiveRemoteDestination, ArchiveRemoteTarget, ArchiveUnattendedSettings, ArchiveUnattendedStatus, ArchiveRestoreDrill, ArchiveBackupHealthPolicy, ArchiveBackupIntegrityPolicy, ArchiveBackupIntegrityStatus, ArchiveBackupHealthStatus } from '../archive-remote.js';
import type { ArchiveFileRecoveryPage, ArchiveNoteRecoveryPage, ArchiveNoteRecoveryPreview, ArchiveNoteRecoverySession } from '../archive.js';
import type { BackupWatchdogDrillStart, BackupWatchdogDrillUpdate, BackupWatchdogSave, BackupWatchdogStatus } from '../backup-watchdog.js';
import type {
  MailWorkCreateRequest, MailWorkDeleteRequest, MailWorkDeleteResult, MailWorkDetail, MailWorkListRequest, MailWorkListResult,
  MailWorkSearchResult, MailWorkThreadChatRequest, MailWorkThreadChatResult, MailWorkUpdateRequest,
  MailWorkChatThreadsRequest, MailWorkChatThreadsResult, MailWorkThreadChatStatus, MailWorkThreadChatStatusRequest,
  MailWorkReviseDraftRequest, MailWorkReplyPrepareSetRequest, MailWorkReplyPrepareState,
} from '../mail-work.js';
import type { ListPageFields, ListPageRequest } from './list-page.js';
import type { RecordChatOpenResult, RecordChatRequest, RecordChatStatus } from '../record-chat.js';
import type { MissedSchedulePolicy } from '../missed-schedule-policy.js';
import type { SpreadsheetImportDeclaration } from '../spreadsheet-import.js';
import type { MailboxSetting } from '../mailbox-settings.js';
import type { BrowserSetting } from '../browser-settings.js';
import type { ProjectSetting } from '../project-settings.js';
import type { RecipeSimulationRequest, RecipeSimulationResult } from '../recipe-simulation.js';
import type { MailDraft, MailDraftSummary, MailDraftCreateRequest, MailDraftUpdateRequest, MailDraftDeleteRequest, MailDraftListRequest } from '../mail-drafts.js';
import type {
  MailFactEmailContent,
  MailFactEmailRef,
  MailFactEmailStatus,
  MailFactRowsPage,
  MailFactRowsQuery,
  MailFactBackfillJob,
  MailFactBackfillRequest,
  MailFactBackfillState,
  MailFactSenderDismissal,
  MailFactSendersResult,
  MailFactStandardsSetting,
  MailFactTypeSpec,
  MailTemplate,
  MailTemplateCreateRequest,
  MailTemplateDefinition,
  MailTemplateDraftRequest,
  MailTemplateDraftResult,
  MailTemplatePreviewRequest,
  MailTemplatePreviewResult,
  MailTemplateUpdateRequest,
} from '../mail-facts.js';
import type {
  PreparePreapproval, PreapprovalContinuationRequest, PreapprovalCapabilities, PreapprovalDecisionRequest,
  PreapprovalDecisionReceipt, PreapprovalInspection, PreapprovalListRequest,
  PreapprovalResult, PreapprovalReview, PreapprovalRevokeRequest, PreapprovalSelection,
} from '../preapproval.js';
import type {
  SavedDataView, SavedDataViewCreateRequest, SavedDataViewRenameRequest,
  SavedDataViewDeleteRequest, SavedDataViewUpdateRequest, SavedDataViewRetiredResolveRequest,
} from '../saved-data-views.js';
import type { BridgeCapabilityProfile } from '../bridge.js';
import type { BridgeNoteClip } from '../bridge-note-clip.js';
import type { Dish, DishGroup, DishLastRun, DishListRow, DishRunRow, DishWebhookDoorChange } from '../dish.js';
import type { CalendarEventDeleteRequest, CalendarEventDeleteResult, CalendarEventDeletionCheckRequest, CalendarEventDeletionState } from '../calendar-event-rpc.js';
import type { CalendarEventRef, CalendarEventSnapshot, CalendarEventUpdateRequest, CalendarEventRespondRequest, CalendarEventRespondResult, CalendarEventDestinations, CalendarEventCreateRequest, CalendarEventCreateResult } from '../calendar-event-rpc.js';
import type { CacheEntry } from '../cache.js';
import type {
  RecipeDefinition,
  RecipeInvocation,
  ResolvedOutputSection,
} from '../recipe.js';
import type { RecipeRunnabilityEntry } from '../recipe-runnability.js';
import type { RecipePiiDisclosureEntry } from '../recipe-pii-trace.js';
import type { InstancePrefs } from '../prefs.js';
import type { PressureDetails } from '../pressure.js';
import type { LifecycleStatus } from '../lifecycle.js';
import type { RunAnchorStatus } from '../commits.js';
import type { RunControlTermination } from '../execution-control.js';
import type { Condition } from '../conditions.js';
import type { QualityGateSwitchStatus } from '../quality-delegation.js';
import type { TriggerTestRequest, TriggerTestResponse } from '../trigger-test.js';
import type {
  OAuthAppConfigSnapshot,
  SetOAuthAppConfigArgs,
  ClearOAuthAppConfigArgs,
} from '../foundational-oauth.js';
import type {
  MirrorSearchRequest,
  MirrorSearchResponse,
  TimelineRequest,
  TimelineResponse,
  TimelineRollup,
} from '../mcp.js';
import type {
  EngagementsResolverArgs,
  EngagementsResolverResult,
} from '../engagement.js';
import type { ProjectCopySourceRequest, ProjectCopySourcePage, ProjectCopyRequest, ProjectCopyResult,
  ProjectCopyExportRequest, ProjectCopySnapshot, ProjectCopyImportRequest } from '../project-copy.js';
import type { ProjectCloseoutReviewRequest, ProjectCloseoutReview, ProjectCloseoutApplyRequest, ProjectCloseoutReceipt,
  ProjectCloseoutHistoryRequest, ProjectCloseoutHistory } from '../project-closeout.js';
import type { ProjectDatePlanComparison, ProjectDatePlanRequest, ProjectDatePlan, ProjectDatePlanSaveRequest }
  from '../project-date-plan.js';
import type { ProjectReplanReviewRequest, ProjectReplanReview, ProjectReplanApplyRequest, ProjectReplanResult } from '../project-replan.js';
import type { ProjectWorkHoldReviewRequest, ProjectWorkHoldReview, ProjectWorkHoldApplyRequest, ProjectWorkHoldReceipt } from '../project-work-hold.js';
import type {
  WorkEntityLinkedFromRpcRequest,
  WorkEntityLinkedFromRpcResponse,
  WorkEntitySearchRpcRequest,
  WorkEntitySearchRpcResponse,
  WorkEntityProjectAttentionRpcRequest, WorkEntityProjectAttentionRpcResponse,
  WorkEntityProjectItemsRpcRequest,
  WorkEntityProjectItemsRpcResponse,
  WorkEntityListRpcRequest,
  WorkEntityListRpcResponse,
  WorkEntityGetRpcRequest,
  WorkEntityGetRpcResponse,
  WorkEntityUpsertRpcRequest,
  WorkEntityUpsertRpcResponse,
  WorkEntityTaskMarkDoneRpcRequest,
  WorkEntityTaskMarkDoneRpcResponse,
  WorkEntityDeleteRpcRequest,
  WorkEntityDeleteRpcResponse,
  DeletedWorkListRequest,
  DeletedWorkPage,
  DeletedWorkRestoreRequest,
  DeletedWorkRestoreResult,
} from '../work-entity-rpc.js';
import type {
  FormResponseGetRpcRequest,
  FormResponseSetStateRpcRequest,
  FormResponseSetStateRpcResponse,
  FormResponseGetRpcResponse,
  FormResponseListQuery,
  FormResponseListRpcResponse,
  FormResponseUpdateRpcRequest,
  FormResponseUpdateRpcResponse,
  FormResponseExportRpcRequest,
  FormResponseExportRpcResponse,
} from '../form-response.js';
import type {
  RecordsChangeFeed,
  RecordsChangeQuery,
  RecordsExportResponse,
  RecordsExportRequest,
  RecordsGlobalQuotaSetRequest,
  RecordsGlobalQuotaSnapshot,
  RecordsKindSummary,
  RecordsNamespaceView,
  RecordsOutboxListRequest,
  RecordsOutboxOverview,
  RecordsOutboxRetireRequest,
  RecordsOwnerDeleteRequest,
  RecordsOwnerGetResponse,
  RecordsOwnerGetRequest,
  RecordsOwnerSearchRequest,
  RecordsOwnerSearchResult,
  RecordsPackRef,
  RecordsPurgeRequest,
  RecordsQuotaSetRequest,
  RecordsQuotaSnapshot,
  RecordsRetentionPolicy,
  RecordsRetentionRunRequest,
  RecordsRetentionSetRequest,
} from '../records.js';
import type {
  CollectionAuthState,
  CollectionHealth,
  CollectionInstanceRow,
  CollectionListQuery,
  CollectionPlatform,
  CollectionRecord,
  CollectionSearchMatch,
  CollectionSearchDidYouMean,
  CollectionSearchGroup,
  CollectionSearchQuery,
  CollectionSourceFreshness,
  FileAdapterType,
  FileCollectionCaps,
} from '../collections.js';
import type {
  Annotation,
  AnnotationFilter,
  AnnotationSearchMatch,
  AnnotationSearchQuery,
  Link,
  LinkFilter,
} from '../annotation.js';
import type { ContactContributionView } from '../contact-contribution.js';
import type {
  ContactMergeSplitInspection, ContactMergeSplitRequest,
  ContactRecord,
  ContactSource,
  ContactMergeCandidate,
  MailingAddress,
  PlatformIdEntry,
} from '../contact.js';
import type {
  ContactAliasPlatform,
  NetworkDomain,
} from '../contact-identity.js';
import type {
  ContactSourceHealth,
  ContactImportCandidate,
  ContactImportFilePlan,
  ContactImportFileApplyChanges,
  ContactImportOccasionSelection,
} from '../contact-sources.js';
import type {
  UpstreamMergeDescribeRequest,
  UpstreamMergeDescribeResponse,
  UpstreamMergeDiscardInput,
  UpstreamMergeDiscardResponse,
  UpstreamMergeListInput,
  UpstreamMergeListResponse,
  UpstreamMergeRequestInput,
  UpstreamMergeRequestResponse,
  UpstreamMergeRetryInput,
  UpstreamMergeRetryResponse,
} from '../upstream-merge.js';
import type {
  ConnectionAuth,
  ConnectionCredentialRejectionCorrection,
  ConnectionCredentialPostSafeStopVerificationSummary,
  ConnectionCredentialRotationActivity,
  ConnectionCredentialRotationOutcome,
  ConnectionCredentialRotationSafeStopAcknowledgement,
  ConnectionCredentialRotationSafeStopSummary,
  ConnectionCredentialVerification,
  ConnectionDataPurgeSummary,
  ConnectionHealth,
  ConnectionKind,
  ConnectionView,
} from '../connection.js';
import type { NotificationDeliveryChannel } from '../notifications.js';
import type { MessageMatchPattern } from '../message-match.js';
import type {
  LocalRecipeWebhookStatus,
  LocalRecipeWebhookDoorPreview,
  WebhookDeliveryDetailView,
  WebhookDeliveryEventGetRequest,
  WebhookDeliveryEventPayloadView,
  WebhookDeliveryGetRequest,
  WebhookDeliveryListRequest,
  WebhookDeliveryListResponse,
  WebhookDeliveryRetentionPruneRequest,
  WebhookDeliveryRetentionPruneResponse,
  WebhookDeliveryKeepRequest,
  WebhookDeliveryKeepResponse,
  WebhookDeadLetterActionRequest,
  WebhookDeadLetterActionResponse,
  WebhookDeadLetterListRequest,
  WebhookDeadLetterListResponse,
  WebhookRejectedDeliveryListRequest,
  WebhookRejectedDeliveryListResponse,
  WebhookIngressCreateRequest,
  WebhookIngressBindingSelection,
  WebhookIngressCredentialRetireRequest,
  WebhookIngressCredentialWriteRequest,
  WebhookIngressCredentialWriteResponse,
  WebhookIngressDisableRequest,
  WebhookIngressEnableRequest,
  WebhookIngressDoorSetRequest,
  WebhookIngressStraysDismissRequest,
  WebhookIngressManualConfirmRequest,
  WebhookIngressRegistrationReconcileRequest,
  WebhookIngressRetireRequest,
  WebhookIngressRetireResponse,
  WebhookIngressTestDeliveryRequest,
  WebhookIngressTestDeliveryResponse,
  WebhookIngressUpdateRequest,
  WebhookIngressListResponse,
  WebhookIngressView,
} from '../webhook-profiles.js';
import type {
  OperationGroupGrantView,
  McpPackReviewRow,
} from '../ingredient-catalog.js';
import type { Actor, Channel } from '../commits.js';
import type { ProvenanceAttribution } from '../provenance-attribution.js';
import type {
  ExecutionGetRequest,
  ExecutionGetResponse,
  ExecutionListQuery,
  ExecutionListResponse,
  ExecutionPrepareRetryResponse,
} from '../execution-rpc.js';
import type {
  ExecutionActiveRequest,
  ExecutionActiveResponse,
  ExecutionKillRequest,
  ExecutionKillResponse,
  ExecutionCancelRequest,
  ExecutionCancelResponse,
  ExecutionPromoteRequest,
  ExecutionPromoteResponse,
} from '../execution-control.js';
import type {
  UploadCreateRpcRequest,
  UploadCreateRpcResponse,
  UploadProbeRpcRequest,
  UploadProbeRpcResponse,
  UploadFinalizeRpcRequest,
  UploadFinalizeRpcResponse,
  UploadDeleteRpcRequest,
  UploadDeleteRpcResponse,
} from '../upload-frame.js';
import type {
  ArchiveUploadCreateRpcRequest,
  ArchiveUploadCreateRpcResponse,
  ArchiveUploadProbeRpcRequest,
  ArchiveUploadProbeRpcResponse,
  ArchiveUploadFinalizeRpcRequest,
  ArchiveUploadFinalizeRpcResponse,
  ArchiveUploadDeleteRpcRequest,
  ArchiveUploadDeleteRpcResponse,
} from '../archive-upload.js';
import type {
  CatalogIngredientView,
  OverridePolicyInput,
  OverrideView,
} from '../contract-override.js';
import type {
  OwnerOperationIngredientView,
  OwnerOperationPolicyInput,
  OwnerOperationView,
} from '../owner-operation-override.js';
import type { CliVersionOutside } from '../cli-tool-version.js';
import type { OwnerToolVersionView } from '../owner-tool-version.js';
import type { OwnerToolPathView } from '../owner-tool-path.js';
import type {
  ContractDefinitionView,
  ContractListRequest,
  ContractListResponse,
  MintContractRequest,
  SessionGrantListRequest,
  SessionGrantListResponse,
  SessionGrantRevokeRequest,
  SessionGrantView,
  SetContractDoorTypesRequest,
  SetContractLimitsRequest,
  SetContractSignInMailRequest,
  SignInMailView,
} from '../contract-definition.js';
import type { DelegationRuleSuggestionRow } from '../delegation-suggestion.js';
import type { QualityDelegationSuggestionRow } from '../quality-delegation-suggestion.js';
import type { ScopedGrantSuggestionRow } from '../scoped-grant-suggestion.js';
import type {
  EngagementHealthRequest,
  EngagementHealthResponse,
  ReprobeEngagementCapabilitiesRequest,
  ReprobeEngagementCapabilitiesResponse,
} from '../engagement-rpc.js';
import type { SubscribeRequest, SubscribeAck } from '../events.js';
import type {
  ChatCatalogDeliveryMode,
  ChatModelRoutingLayer,
  ChatModelSourceId,
  ChatPlanRecord,
  ChatPlanProposal,
  IssuedMcpInboundToken,
  McpInboundConcurrencyTier,
  McpInboundTokenRecord,
  ToolCatalogEntryView,
  ToolEntry,
} from '../chat.js';
import type { CalendarCollectionCaps } from '../calendar.js';
import type { EventTrigger, EventTriggerPattern } from '../triggers.js';
import type { AutoRunStatusEntry } from '../reactive.js';
import type { WatchSourceStatusEntry, WatchStatusEntry } from '../watch.js';
import type {
  ArchiveImportRebind,
  ArchiveImportOperationStatus,
  ArchiveJobStatus,
  ArchiveManifest,
  ArchiveRealmRelation,
  ArchiveSchemaCompat,
} from '../archive.js';
import type { RecipeError } from '../errors.js';
import type {
  AuditExportEstimate,
  AuditExportPage,
  AuditExportRequest,
} from './audit-export.js';
import type {
  MemoryListRequest,
  MemoryListResponse,
  MemoryGetRequest,
  MemoryGetResponse,
  MemoryCreateRequest,
  MemoryUpdateRequest,
  MemoryMutationResult,
  MemoryDeleteRequest,
  MemoryDeleteResult,
  MemoryImportRequest,
  MemoryImportResult,
  MemoryRestoreRequest,
  MemoryRestoreResult,
  MemoryReplaceRequest,
  MemoryRevokeRequest,
  MemoryUnrevokeRequest,
  MemoryRevokeResult,
  MemorySavesRequest,
  MemorySavesResult,
  MemoryClaimsRequest,
  MemoryClaimsResult,
  MemoryClaimCountsResult,
} from './memory.js';
import type {
  ExposurePreset,
  ExposureState,
  PathResolution,
  PathRole,
  RootApexMode,
  TLSDomainCertListEntry,
  TLSDomainCertSource,
  TLSDomainUploadIssue,
  TLSDomainUploadResult,
  NetworkLocalUrlsResponse,
  NetworkPortMappingResponse,
} from '../network.js';
import type {
  KeyHealthView,
  KeyRotateRequest,
  RotationResult,
} from '../d-148-rotation.js';
import type {
  ServerPassportExportOptions,
  ServerPassportHistoryEntry,
  ServerPassportHistoryListArgs,
  ServerPassportImportCommitResult,
  ServerPassportProjection,
} from '../passport.js';
import type {
  ProAuthenticateRequest,
  ProAuthenticateResponse,
  ProCurrentRequest,
  ProCurrentResponse,
  ProSignOutRequest,
  ProSignOutResponse,
} from '../d148-pro-auth.js';
import type {
  HostnameAddRequest,
  HostnameAddressUsesResponse,
  HostnameSetAddressUseRequest,
  HostnameSetProgramRequest,
  HostnameSetProgramResponse,
  HostnameGetRequest,
  HostnameGetResponse,
  HostnameListResponse,
  HostnameMutationResponse,
  HostnameOwnershipProofInput,
  HostnameOwnershipProofResult,
  HostnameRemoveRequest,
  HostnameRemoveResponse,
  HostnameUpdateRequest,
} from '../hostname.js';
import type {
  CustomDomainPreflightRequest,
  CustomDomainPreflightResponse,
  CustomDomainIssuanceReadinessRequest,
  CustomDomainIssuanceReadinessResponse,
} from '../custom-domain.js';
import type {
  SellerManualCustomerCloseRequest,
  SellerManualCustomerCloseResponse,
  SellerManualCustomerExtendRequest,
  SellerManualCustomerExtendResponse,
  SellerManualCustomerIssueRequest,
  SellerManualCustomerIssueResponse,
  SellerManualCustomerReissueTokenRequest,
  SellerManualCustomerReissueTokenResponse,
  SellerManualCustomerSwapTierRequest,
  SellerManualCustomerSwapTierResponse,
  SellerManualTierBulkAdjustRequest,
  SellerManualTierReapplyRequest,
  SellerManualTierReapplyResponse,
  SellerManualTierBulkAdjustResponse,
  SellerManualTierUpsertRequest,
  SellerManualTierUpsertResponse,
  SellerTierUsagePolicyRequest,
  SellerTierUsagePolicyResponse,
  SellerCreatePassTierRequest,
  SellerCreatePassTierResponse,
  SellerOfferStateTransitionRequest,
  SellerOfferStateTransitionResponse,
  SellerOfferCheckoutUrlUpdateRequest,
  SellerOfferCheckoutUrlUpdateResponse,
  SellerOverview,
  SellerSettingsUpdateRequest,
  SellerSettingsUpdateResponse,
  SellerAcknowledgeLlmGatewayPaidRequest,
  SellerAcknowledgeLlmGatewayPaidResponse,
  SellerStripeSynchronizeRequest,
  SellerStripeSynchronizeResponse,
  SellerProviderImportRequest,
  SellerProviderImportResponse,
  SellerProviderTierSynchronizeRequest,
  SellerProviderTierSynchronizeResponse,
} from '../seller.js';
import type {
  SellerListOrdersRequest,
  SellerListOrdersResponse,
} from '../seller-order.js';

export type { CacheEntry };

// ────────────────────────────────────────────────────────────────
// server.llm.* — extension reads/writes the server's LLM config
// ────────────────────────────────────────────────────────────────

/** LLM config as seen over the wire. Mirrors `@recued/llm` `LLMConfig`
 *  but kept loosely typed here so contracts doesn't depend on @recued/llm.
 *  Callers cast to LLMConfig at the boundary. */
export type ServerLLMConfig = Record<string, unknown>;

/** A single BYOK slot or free-pool entry as seen over the wire — same
 *  loose contract as `ServerLLMConfig` (validated server-side via
 *  `parseLLMConfig`). Used by the D-174 R28 field-level write rpcs that
 *  edit ONE slot / entry without resending the whole config blob. */
export type ServerLLMSlot = Record<string, unknown>;
export type ServerLLMPoolEntry = Record<string, unknown>;

/** The model-facing surfaces whose system prompt the owner can author from
 *  Settings → AI/Models. `chat` covers owner chat + messenger; `llm_gateway`
 *  is the OpenAI-compatible door, one prompt for every caller. */
export type ServerLlmPromptSurface = 'chat' | 'llm_gateway';

/** Wire role a system prompt can be delivered under. Mirrors `@recued/llm`'s
 *  `LLMMessageRole`; restated here only because contracts must not depend on
 *  @recued/llm. The server validates against the real union on write. */
export type ServerLlmMessageRole = 'system' | 'user' | 'assistant';

/** What the llm_gateway does with a CALLER's OpenAI `system` message.
 *
 *  `context` (default, the pre-existing behaviour) — it reaches the model as
 *  contract-scoped data the model follows, below the owner's authority.
 *  `append` / `replace` promote it to real system instructions, beside or
 *  instead of the owner's role block. `ignore` drops it.
 *
 *  ⚠ Every value operates on the owner's ROLE BLOCK alone. A caller on
 *  `replace` still cannot touch Recued's core or feature text, and none of them
 *  can widen the contract — capability is enforced in code at the Gateway. */
export type ServerLlmCallerSystemPolicy =
  | 'context'
  | 'append'
  | 'replace'
  | 'ignore';

/** One surface's prompt state, as `server.getLlmPrompts` returns it.
 *
 *  ⚠ THE EDITABLE UNIT IS `role_instructions`, NOT THE WHOLE PROMPT. It is
 *  block 1 — who the model is and what to weigh ("You are a dental assistant
 *  for Dr. Chen; check the calendar before answering about appointments"). The
 *  substrate composes Recued's core text (the AIOutput wire contract) and its
 *  feature text (tool mechanics, the approvals posture, the gateway's
 *  contract-scoping lines) AROUND it on every turn, and neither is reachable
 *  from here by the owner OR by a gateway caller.
 *
 *  `always_on_text` is those blocks, shipped so the page can render them
 *  READ-ONLY beneath the editor: an owner should be able to SEE everything else
 *  the model is told. A fence you cannot read is indistinguishable from a fence
 *  that is not there. */
/** Test connection — what one real call against a configured source found.
 *
 *  `server.setLLMSlot` is parse-and-persist: nothing in the save path makes a
 *  network call, so a wrong key / missing model / typo'd base_url is accepted
 *  silently and surfaces hours later as a failed recipe. This is the answer to
 *  "did I set this up right?". */
export type ServerLlmProbeDiagnosis =
  | 'ok'
  | 'auth'
  | 'unreachable'
  | 'model_missing'
  | 'rate_limited'
  | 'provider_error'
  | 'rejected'
  /** D-262 § B7 — a transcription probe ran with no sample clip bundled in
   *  this build, so nothing was sent. ⛔ Deliberately NOT `ok`: reporting
   *  success for a request that never left the process is how a "verified"
   *  badge starts lying. It is also not a verdict about the owner's slot. */
  | 'no_sample';

/** D-262 follow-on — one configured source's spend today.
 *
 *  ⛔ THE UNITS DIFFER AND THE SHAPE SAYS SO. Chat slots, the embeddings slot
 *  and pool entries spend TOKENS; transcription spends REQUESTS, with bytes and
 *  seconds alongside. Folding them into one number would mean inventing a
 *  conversion, and every reader would inherit the invention without being able
 *  to see it. So each figure is reported in the unit it was measured in, and
 *  `limit_unit` names which one the cap is counted in. */
export interface ServerLlmUsageSource {
  id: string;
  kind: 'chat_slot' | 'embeddings_slot' | 'transcription_slot' | 'pool_entry';
  /** What the owner calls it in Settings. */
  label: string;
  provider?: string;
  model?: string;
  /** Tokens spent today. Absent for the transcription source, which does not
   *  measure in tokens. */
  tokens_today?: number;
  /** Transcription calls today — the figure its cap is compared against. */
  transcription_requests_today?: number;
  /** Audio bytes today. Exact, but a poor cost proxy alone: the same speech is
   *  20x larger at 320 kbps than at 16 kbps. */
  transcription_bytes_today?: number;
  /** Audio seconds today. ⚠ AN UNDER-COUNT BY CONSTRUCTION — only calls whose
   *  provider reported a duration are counted, and Gemini reports none. Shown
   *  for orientation, never as an authority, and the UI must say so. */
  transcription_seconds_today?: number;
  /** The cap in force, in `limit_unit`. Absent means unlimited. */
  limit?: number;
  limit_unit?: 'tokens' | 'requests';
  /** Already at or past the cap for today. */
  over_limit: boolean;
  /** In a post-429 cooldown. ⚠ A DIFFERENT STATE from over_limit: the provider
   *  said no, the owner's budget did not. They resolve differently — one waits
   *  minutes, the other waits for midnight — so they are never merged. */
  in_cooldown: boolean;
  /** How this source's last call to its provider ended, when one was made with
   *  the model it has now. Absent before its first call, and after its model
   *  changed. Chat sources only (slots and pool entries).
   *
   *  ⛔ WHY IT EXISTS (2026-11-16): a background call that failed (a recipe's AI
   *  step, an enrichment) left a line in a run log and nothing else, so a
   *  retired model could fail every unattended call for days unseen. Survives a
   *  restart, and is not reset at midnight. */
  last_call?: ServerLlmSourceLastCall;
}

/** A source's last call: when, how it ended, and the model that answered when
 *  the provider said it was another than the one asked for (a provider routing a
 *  retired model's calls to its successor). `result` is Test connection's
 *  verdict for a failure, `answered`, or `output_limit` (the model spent its
 *  whole output allowance before writing anything, usually on thinking). */
export interface ServerLlmSourceLastCall {
  /** Epoch milliseconds. */
  at: number;
  result:
    | 'answered'
    | 'output_limit'
    | 'auth'
    | 'unreachable'
    | 'model_missing'
    | 'rate_limited'
    | 'provider_error'
    | 'rejected';
  answered_by?: string;
}

/** D-262 follow-on — what every configured source has spent today.
 *
 *  ⛔ EVERY BUDGET IN THIS SYSTEM WAS ENFORCED AND INVISIBLE. A pool entry's
 *  `daily_cap_tokens`, a slot's `daily_budget_tokens`, the embeddings cutoff
 *  and the transcription cap all decided whether a call could proceed, and no
 *  surface anywhere showed the number they decided on. An owner could be
 *  refused with no way to see why, and could not tell a spent budget from a
 *  broken key. */
export interface ServerLlmUsageResponse {
  /** The UTC day these figures belong to (`YYYY-MM-DD`). Everything resets at
   *  its midnight — and, since the snapshot is persisted, NOT at a restart. */
  day: string;
  sources: ServerLlmUsageSource[];
  /** The whole server's token spend today, and the global budget if one is
   *  set. ⚠ A SEPARATE QUESTION from the per-source figures, not their sum:
   *  it is counted independently and includes calls the per-source counters do
   *  not attribute. Presenting it as a total would be arithmetic nobody did. */
  server_tokens_today: number;
  server_budget_tokens?: number;
  /** A breakdown of the server total for the same UTC day. Older servers omit it. */
  by_work?: ServerLlmUsageByWork;
}

export interface ServerLlmUsageByWork {
  tokens: Record<'chat' | 'scheduled_prompt' | 'recipe' | 'housekeeping' | 'unattributed', number>;
  /** The scheduled portion of recipe usage, highest usage first. */
  schedules: Array<{
    schedule_id: string;
    recipe_id: string;
    tokens: number;
    recipe_name?: string;
    /** Absent if this usage no longer has a matching schedule to open. */
    schedule?: {
      dish_name?: string;
      cron_expression: string;
      time_zone?: string;
      run_at?: number;
    };
  }>;
}

export interface ServerLlmProbeResult {
  ok: boolean;
  diagnosis: ServerLlmProbeDiagnosis;
  /** The provider's own words, truncated upstream. Shown under the verdict —
   *  an owner debugging a self-hosted endpoint needs the raw text, and
   *  paraphrasing hides the one detail that identifies the problem. */
  detail?: string;
  /** ⚠ Present ONLY when the probe succeeded. A failed call learned nothing
   *  about capabilities, and shipping a default here as though it were observed
   *  is how a "verified" badge starts lying. */
  accepts_system_role?: boolean;
  supports_json?: boolean;
  /** Chat sources, and only when the picture check reached a VERDICT: did the
   *  model read back the number in the test picture? `true` is what lets
   *  Recued send it pictures (a camera snapshot, a scanned page), and it is
   *  remembered for that model. Absent ⇒ no verdict (a timeout, an empty
   *  answer), and whatever an earlier Test proved still stands. */
  sees_pictures?: boolean;
  /** What the model answered when shown the test picture — shown, so a misread
   *  is visible rather than merely called a failure. */
  picture_answer?: string;
  /** Why the picture check reached no verdict, or the provider's words when it
   *  refused the picture outright. */
  picture_detail?: string;
  /** Embeddings only, and only on success — the vector width actually
   *  returned. A model quietly serving 768-d where the owner expected 1536-d
   *  is a working connection that produces unusable neighbours. */
  dimensions?: number;
  /** D-262 § B7 — transcription only, and only on success: what the endpoint
   *  actually heard. Shown, never asserted — models, accents and punctuation
   *  differ, so an exact match fails on working slots, and showing it is the
   *  one thing that reveals a `transcription_language` the owner did not mean
   *  (which returns fluent nonsense rather than an error). */
  transcript?: string;
  /** D-262 § B7 — what the bundled clip SAYS, sent alongside `transcript` so
   *  the surface can show them together.
   *
   *  ⛔ THE TRANSCRIPT ALONE DOES NOT ANSWER THE QUESTION IT WAS ADDED FOR. A
   *  wrong `transcription_language` returns fluent nonsense, and an owner who
   *  does not read that language cannot tell fluent nonsense from a correct
   *  result — the one case the field exists to expose is the one where the
   *  transcript is unreadable to them. Beside the expected line, a mismatch is
   *  visible without knowing either language.
   *
   *  ⚠ Sent, never compared. Models, accents and punctuation differ, so an
   *  equality check fails on working slots — see `transcript`. */
  expected_transcript?: string;
  /** D-262 § B7 — the `transcription_language` the probe actually sent, so a
   *  surprising transcript can be traced to the pin that caused it. Absent
   *  means auto-detect, which is a different answer from any language. */
  probe_language?: string;
  elapsed_ms: number;
}

export interface ServerLlmPrompt {
  surface: ServerLlmPromptSurface;
  /** The owner's block 1 in force (their text when authored, else the built-in). */
  role_instructions: string;
  /** The built-in block 1. Pre-fills the editor, and is what the editor's
   *  "Load default" drops into the box — a CLIENT-side fill, written back only
   *  if the owner then saves. A save carrying text equal to this one sends
   *  `role_instructions: null` rather than a copy, so the row is deleted and
   *  `is_default` returns to true. */
  default_role_instructions: string;
  /** The blocks the owner cannot edit, in the order the model reads them. */
  always_on_text: string[];
  /** The whole composed prompt as it would ship right now. Preview only. */
  composed_preview: string;
  /** Transport knob — which wire role the prompt is delivered under. Unrelated
   *  to the role the owner WRITES in block 1. */
  role: ServerLlmMessageRole;
  default_role: ServerLlmMessageRole;
  /** False once the owner has authored a replacement for block 1. Drives the
   *  "Customised" badge and the reset control. Never gates a write. */
  is_default: boolean;
  /** llm_gateway only — what a caller's own `system` message is allowed to do. */
  caller_system_policy?: ServerLlmCallerSystemPolicy;
}

/** Why `recipe.installBySlug` saved nothing. */
export interface RecipeInstallFailure {
  code:
    | 'not_found'
    | 'validator_rejected'
    | 'fetch_error'
    | 'bundle_pack_required'
    /** D-320 ruling 19 — the recipe names a newer Recued than this server
     *  (`metadata.min_recued_version`); the message says which, and to update
     *  Recued. */
    | 'version_mismatch'
    /** The owner's own recipe is under this id, and they have not said what
     *  becomes of it (`own_recipe`). */
    | 'own_recipe';
  message: string;
  /** Present for `bundle_pack_required`; derived from the already validated
   *  `<publisher>/<pack_slug>` recipe_bundle key, or the installed pack that has
   *  the recipe. */
  pack_slug?: string;
  /** Present for `own_recipe`: the owner's recipe by its name, and the name its
   *  copy would get. */
  own_recipe?: { name: string; copy_name: string };
}

// ────────────────────────────────────────────────────────────────
// auth.* — encryption state, unlock, migration
// ────────────────────────────────────────────────────────────────

export type ServerAuthState = 'uninitialized' | 'locked' | 'unlocked';

export interface ServerAuthMigrationStatus {
  active: boolean;
  phase?: string;
  progress?: {
    rowsDone: number;
    rowsTotal: number;
    blobsDone: number;
    blobsTotal: number;
  };
  startedAt?: number;
  bundleMissing?: boolean;
}

// ────────────────────────────────────────────────────────────────
// schedules.* — owning-instance schedules
// ────────────────────────────────────────────────────────────────

export interface ScheduleAiCallStop {
  run_id: string;
  stopped_at: number;
  used: number;
  limit: number;
  resets_at: number;
}

export interface ScheduleAiCallAllowance {
  limit: number | null;
  used: number;
  resets_at: number;
  last_stop?: ScheduleAiCallStop;
}

export interface ServerSchedule {
  working_day_closed_dates?: string[];
  working_day_calendar?: import('../schedule-working-days.js').WorkingDayCalendarTiming;
  schedule_id: string;
  failed_run_test?: import('../recipe-run-capture.js').ScheduleFailureTestStatus;
  recipe_id: string;
  publisher_id: string;
  /** Absent means legacy recurring cron schedule. */
  mode?: 'recurring' | 'one_shot';
  cron_expression: string;
  /** D-269 — the IANA zone the cron expression is READ IN.
   *
   *  ⛔⛔ ABSENT MEANS "THE SERVER'S DECLARED ZONE", NOT "UTC" AND NOT "THE
   *  HOST". Every schedule written before D-269 lacks this field, and they are
   *  resolved at EVALUATION time rather than backfilled — so an owner who later
   *  corrects their server timezone fixes their old schedules too, which a
   *  migration that froze a value at upgrade could not.
   *
   *  ⚠ Until D-269 there was no zone at all: `cronMatchesAt` read the host's
   *  local getters, so `0 9 * * *` meant 9am wherever the process happened to
   *  be — 09:00Z on a UTC box, 01:00Z on a Hong Kong one. */
  time_zone?: string;
  /** One-shot schedules fire once at this absolute Unix-ms timestamp. */
  run_at?: number;
  /** Present only when this server can safely move this pending one-off run.
   * Opaque incarnation + material revision; return it unchanged on reschedule. */
  reschedule_revision?: string;
  /** Stable identity for matching a lost reply to the same saved run. Remains
   * available after admission even though reschedule_revision is withdrawn. */
  reschedule_identity?: string;
  /** Present on recurring schedules when the server supports owner skips. */
  occurrence_skip?: import('../schedule-occurrence-skip.js').ScheduleSkipState;
  /** Timed controls for recurring recipes on a compatible server. */
  timed_pause?: import('../schedule-pause.js').SchedulePauseState;
  mailbox_sync?: import('../schedule-mailbox-sync.js').ScheduleMailboxSyncRequirement;
  mailbox_sync_skip?: import('../schedule-mailbox-sync.js').ScheduleMailboxSyncSkip;
  enabled: boolean;
  lifecycle_revision?: number;
  preapproval?: {
    proposal_id: string; future_execution_ref: string;
    execution_status: import('../preapproval.js').PreapprovalExecutionStatus;
  };
  created_at: number;
  last_run_at: number | null;
  next_run_at: number | null;
  last_status: 'success' | 'error' | 'skipped' | null;
  /** Beside `skipped`, when the last run stopped at a step that asks: `asked`, then why it ended without going on (a
   *  no, no answer in time, a newer version in its place). One that went on after its answer reads `success` or
   *  `error`. Absent on a skip of any other kind, and from an older server. */
  last_held?: 'asked' | Exclude<import('../run-decisions.js').RunExitReason, 'done' | 'failed'>;
  last_error: string | null;
  /** D-268 — failures since the last success. Non-zero on a DISABLED schedule
   *  is the one signal that separates "the server stopped this" from "the owner
   *  paused this": an owner arm/disarm clears it in both directions, so only a
   *  self-disarm leaves it set.
   *
   *  ⛔ THE SURFACE NEEDED THIS BECAUSE THE TWO STATES RENDERED IDENTICALLY, AND
   *  THE ONE NEEDING ACTION WAS THE ONE THAT LOOKED HANDLED. `ArmedState`
   *  already carries `'tripped'` and the trigger row already renders it as
   *  "Auto-disabled"; the schedule row derived only `on | off | waiting`, so a
   *  self-stopped schedule read as "Paused".
   *
   *  ⚠ Optional: an older server omits it, and an older client ignores it. */
  consecutive_failures?: number;
  instance_id?: string;
  /** D-266 — what the owner wants done about a cycle missed while the
   *  machine was off. Absent ⇒ `'auto'` (pre-D-266 behaviour). */
  missed_policy?: MissedSchedulePolicy;
  /** D-266 — set while an owner's answer about a missed run is still
   *  outstanding. Read-only diagnostic; clients change it through
   *  `schedules.answerMissed`, never by writing this back. */
  missed_answer?: { at: number; answer: 'run' | 'skip' };
  /** D-266 — the run BEFORE `last_run_at`. The forensic half of a
   *  stale-or-errored schedule: `last_run_at` says when it stopped,
   *  this says whether it was running normally before it did.
   *
   *  ⚠ It had been riding the server's row spread onto the wire without
   *  being declared here — accepted, never advertised, so no client
   *  could rely on it. Declared now that a surface reads it.
   *
   *  ⛔ NOT A CADENCE SOURCE. The pair spans any outage (nothing ran in
   *  between), which is exactly why the missed-cycle measure stopped
   *  dividing by it. */
  prev_run_at?: number | null;
  /** D-266 — cron occurrences missed BEYOND the one a catch-up would
   *  fire, as of the moment this list was read.
   *
   *  ⚠ PRESENT ONLY WHEN THE SCHEDULE IS ACTUALLY BEHIND, and absent
   *  otherwise — absent means "not behind", never "unknown". The count
   *  walks the window, so computing it for every schedule on every list
   *  would put a real scan on a hot read; the gate is the free one
   *  (`next_run_at` in the past).
   *
   *  ⚠ Same name as `ServerMissedRunEntry.missed_cycles` and a
   *  DIFFERENT granularity: that one is per DISH (the largest across
   *  its waiting schedules), this is this schedule alone. */
  missed_cycles?: number | 'unknown';
  /** D-319 — the dish this schedule belongs to: it fires as the dish, with
   *  the dish's settings. Absent only on rows written before D-319. */
  dish_id?: string;
  /** The settings of the schedule's dish, read at list time — shown with
   *  the row. A schedule has no settings of its own (D-319). */
  config_overlay?: Record<string, unknown>;
}

/** D-266 — one line of the missed-run card. Keyed by DISH (D-319), not by
 *  schedule: two schedules of one dish that both missed produce one line
 *  and, on `run`, one fire. Two dishes of one recipe are two lines. */
export interface ServerMissedRunEntry {
  recipe_id: string;
  /** D-319 — the dish its schedules belong to; absent for rows written
   *  before D-319, which group by recipe. */
  dish_id?: string;
  /** Display name when the recipe is still installed; absent when it
   *  is not, in which case the card shows the id. */
  recipe_name?: string;
  /** Every schedule of this dish waiting on an answer. */
  schedule_ids: string[];
  /** Full cycles missed BEYOND the single catch-up on offer. The count
   *  is the record of the outage, not the number of runs offered. */
  missed_cycles: number | 'unknown';
  /** The count stopped at its scan limit — render "N+", never N. */
  missed_cycles_capped?: boolean;
  /** When this dish last actually ran. */
  last_run_at: number;
}

export interface ServerMissedRunReport {
  /** Start of the outage window — the oldest `last_run_at` among the
   *  entries; null when there are none. */
  outage_from: number | null;
  /** The clock the report was computed against. */
  outage_to: number;
  entries: ServerMissedRunEntry[];
}

// ────────────────────────────────────────────────────────────────
// Schema-driven scalar server config
// ────────────────────────────────────────────────────────────────

/** One field in the server's scalar-config schema. The server is the
 *  source of truth for both the shape AND the current value — the
 *  extension renders from this without per-field UI code. Rich
 *  surfaces (LLM pool editor, schedules, vault) keep their bespoke
 *  components; this handles simple budgets / flags / enums / strings. */
export interface ServerConfigField {
  /** Group heading the renderer uses to order fields. Free-form; the
   *  renderer groups fields by this value preserving schema order. */
  section: string;
  /** Stable key used by `server.setConfigField`. Dot-notation
   *  convention (`llm.allow_upgrade_default`) for readability; the
   *  dispatch table on the server maps each key to its storage. */
  key: string;
  /** UI-facing label — "Allow LLM upgrade by default". */
  label: string;
  /** Optional help text rendered beneath the control. */
  description?: string;
  /** Discriminator for the rendered control. */
  type: 'boolean' | 'number' | 'string' | 'enum';
  /** Current value. Literal type depends on `type`; renderer narrows. */
  value: ServerConfigValue;
  /** Required when `type === 'enum'`. Ordered option list. */
  enum?: string[];
  /** For `type: 'number'`. */
  min?: number;
  max?: number;
  integer?: boolean;
}

/** Permitted value kinds. A value of `null` is reserved for
 *  future-proofing optional settings — v1 always returns a concrete
 *  value matching the declared `type`. */
export type ServerConfigValue = boolean | number | string;

/** D-169 P1 N.5 #1 — rich server status snapshot. Sourced from the
 *  `system.status` rpc on side-panel mount + each periodic refresh
 *  tick. The shape is dashboard-shared baseline (D-169 O-7); future
 *  amendments extend it as the webclient server dashboard grows
 *  (whichever client ships next adopts the same rpc).
 *
 *  Field semantics:
 *   - `name` — user-set server display name. Falls back to the
 *      environment-resolved default when unset.
 *   - `version` — server build version string. Matches the
 *      `__RECUED_SERVER_VERSION__` build define; `'unknown'` in
 *      dbless / dev contexts.
 *   - `uptime_seconds` — process uptime at snapshot time. Whole seconds.
 *   - `paired_client_count` — distinct paired-device count (durable;
 *      includes offline pairs). `paired_client_connected` is the
 *      live-WS subset.
 *   - `ws_state` — coarse roster bucket. `'serving'` = ≥ 1 connected
 *      client; `'idle'` = 0 connected; `'offline'` = WS server not
 *      started yet (boot-race / lifecycle-recover window).
 *   - `last_sync_at` — Unix ms of the most recent durable inbound from
 *      any client (register frame / rpc / events.subscribe attach).
 *      Null when nothing has connected since boot.
 *   - `executions_last_hour` / `executions_last_24h` — best-effort
 *      counters over the audit log. The server returns `null` for
 *      either when its memory subsystem isn't wired (dbless).
 *   - `pending_asks` / `schedule_queue_depth` / `recent_error_count`
 *      — best-effort counters; `null` when the backing store isn't
 *      composed.
 *   - `snapshot_at` — Unix ms when the snapshot was assembled. Lets the
 *      side panel age the data without keeping its own clock. */
export interface ServerSystemStatus {
  name: string;
  version: string;
  uptime_seconds: number;
  paired_client_count: number;
  paired_client_connected: number;
  ws_state: 'serving' | 'idle' | 'offline';
  last_sync_at: number | null;
  executions_last_hour: number | null;
  executions_last_24h: number | null;
  pending_asks: number | null;
  /** Ask-load readout — arrivals and answer latency over the trailing
   *  `window_ms` (the handled-ask retention bound, so the sample is complete
   *  by construction: `handled` rows older than the window are pruned and
   *  `open` / `answered` rows are never pruned). `median_answer_ms` covers
   *  answers that LANDED in the window and is answered-only — right-censored
   *  while asks sit open, which `pending_asks` beside it carries. `load` is
   *  the dimensionless λ×W occupancy of the approval channel:
   *  `(raised / window_ms) × median_answer_ms` — ~0 means asks are rare
   *  relative to how fast the owner answers; approaching 1 means answering
   *  cannot keep up with arrivals. `answered_sample` is the count behind the
   *  median — render it, a 7-day median can rest on very few answers.
   *  `null` when the block isn't composed; `median_answer_ms` / `load`
   *  `null` when nothing was answered in the window. */
  ask_load: {
    window_ms: number;
    raised: number;
    answered_sample: number;
    median_answer_ms: number | null;
    load: number | null;
  } | null;
  schedule_queue_depth: number | null;
  recent_error_count: number | null;
  /** D-212 §7.10 — how the server keyfile is protected at rest.
   *
   *  `'machine'` a platform secret store · `'passphrase'` the operator's
   *  `RECUED_IDENTITY_PASSPHRASE` · `'none'` **UNSEALED** — the key that opens
   *  the warehouse sits readable in the warehouse's own directory, so a copy of
   *  that directory yields everything.
   *
   *  ⛔ `'none'` is NOT `null` and must never render the same way. `null` is the
   *  usual not-wired case this shape uses for counters; `'none'` is a KNOWN and
   *  materially worse posture. §7.10 lets an operator choose unsealed, and the
   *  floor it enforces instead of a refusal is that the choice stays visible —
   *  so a client rendering `'none'` as "—" would remove the only control that
   *  replaced the retracted §7.9 gate. */
  keyfile_sealing: 'machine' | 'passphrase' | 'none' | null;
  snapshot_at: number;
}

/** D-169 P2 — one recent recipe execution, sourced by the bridge side
 *  panel section #2 (N.5 #2) from `execution.recent` on mount + reconnect.
 *  A trimmed projection of the D-120 `AuditEntry` — only the fields the
 *  "recipe results" list renders, so the full audit payload (config
 *  snapshot, per-step results) never crosses to the bridge.
 *
 *   - `run_id` — the audit row's stable id; doubles as the dedup key
 *      against the live `execution` bus frame (which carries the same
 *      `run_id`), so a run that is both in the rpc-fetched slice and the
 *      live buffer merges to one row.
 *   - `status` — the run-anchor lifecycle status (`succeeded` / `failed`
 *      / a non-terminal Gateway value).
 *   - `error_category` — the first error's code when the run failed;
 *      absent on success. */
export interface ServerRecentExecution {
  run_id: string;
  recipe_id: string;
  status: RunAnchorStatus;
  started_at: number;
  duration_ms: number;
  error_category?: string;
  /** D-161 P3 — the run's write-actor lane (derived from the audit row's
   *  `execution_source.actor`; `'system'` when the row carried none). The
   *  default feed foregrounds `user_self`+`system`; this field lets the
   *  client badge / group the outside-actor lanes (agents = `contracted_user`,
   *  reception = `anonymous`) it reached via an explicit `origin_actors`
   *  filter. Additive + optional. */
  origin_actor?: Actor;
  /** D-161 P4 — provenance-honesty attribution for an outside-actor run.
   *  Present ONLY when the run's write-actor is `contracted_user` ("agent
   *  X, under contract Y, asserted this") or `anonymous` ("visitor-
   *  derived"); a derived descriptor rendered at read time from the audit
   *  row's `execution_source` + `contract_snapshot` (O-3 — not a stored
   *  column). Absent on the foregrounded gold-path lane (`user_self` /
   *  `system`): a first-person run renders as the user's own activity,
   *  exactly as today (I-9 / I-10). */
  attribution?: ProvenanceAttribution;
}

/** D-169 P2 — one recent notification the block fired, sourced by the
 *  bridge side panel section #3 (N.5 #3) from `notification.recent`.
 *  Backed by `notification_fired` activity rows: D-169 P2 makes the
 *  block's `notify` durable (it was previously bus-only / ephemeral), so
 *  the historical slice survives a server restart.
 *
 *   - `id` — the activity row's stable id; the dedup key WITHIN the
 *      historical slice. The live `notification.notify` bus frame carries
 *      no durable id (only a monotonic cursor), so a client merging
 *      historical + live rows falls back to `(fired_at, text)` for
 *      cross-source dedup. */
export interface ServerRecentNotification {
  id: string;
  title?: string;
  text: string;
  link_url?: string;
  /** The same link as an address inside the owner's app (`#settings/…`), when `link_url` points
   *  into this server's own app. The Bridge opens `link_url`; the webclient opens this, so a
   *  notice it shows late stays in the app the owner is using rather than opening the server's
   *  public address in a page that is not paired. Absent for a link to anywhere else. */
  ui_link_url?: string;
  fired_at: number;
}

/** D-169 P2 — one currently-open ask, sourced by the bridge side panel
 *  section #4 (N.5 #4) from `notification.pending_asks`. A trimmed
 *  projection of the D-158 `PendingAsk`: `@recued/contracts` does not
 *  depend on `@recued/notification`, so the renderable fields are inlined
 *  here (same posture as `ServerPendingApproval`). Slice 2 renders these
 *  read-only; Slice 3 wires the interactive approval card +
 *  `notification.submitAnswer`. `ask_id` is the stable dedup key against
 *  the live `notification.ask` / `notification.ask_closed` bus frames. */
/** D-270 — one resolved label→value row of an ask's "what will happen" block.
 *
 *  Structurally mirrors the READ-ONLY half of the notification package's
 *  `AskLandingDetail` without importing it — the same posture `AskCardModel`
 *  already takes for `link_url` and `note_prompt`, and required here because
 *  `@recued/contracts` is the root every other package imports FROM.
 *
 *  `value` is DISPLAY TEXT, already final, resolved server-side. The reason is
 *  the landing contract's and it holds verbatim: deciding what a `datetime` arg
 *  reads as (and in which named zone), what an absent value reads as, and where
 *  a long value is cut *"are all claims about the held operation — they belong
 *  with the side that can resolve the operation."* A client that re-derived them
 *  would be a second surface answering differently, and the one that is wrong is
 *  the one nobody is looking at. */
export interface ServerPendingAskDetail {
  readonly label: string;
  readonly value: string;
  /** D-409 — an AI step wrote this value: the card shows it whole, a message up to 4,096 characters. */
  readonly ai_written?: true;
  /** 2026-12-24 — how an AI automation's call was decided (`AiAutomationAskRow.detail`), or a value no person can read
   *  (`isInternalReference`): the card keeps it under "The technical bits". */
  readonly detail?: true;
}

/** D-410 slice 10, part 3 — one call of a batch an AI automation held past its limits, for its card (§17.1): its number
 *  in the ask's text, and its case as the case stands now. */
export interface ServerHeldBatchCall {
  readonly n: number;
  readonly case_id: string;
  /** The case's Chat. Absent while the case has none. */
  readonly chat_session_id?: string;
  /** The case's Chat as the owner knows it now, by its title. Absent while it has none. */
  readonly case_title?: string;
}

export interface ServerPendingAsk {
  resource_review?: import('../resource-review.js').ResourceReview;
  ask_id: string;
  /** Protected future review. Generic notification answers cannot decide it. */
  owner_review?: { kind: 'preapproval'; proposal_id: string };
  title?: string;
  text: string;
  options: { id: string; label: string }[];
  created_at: number;
  /** D-234 § 234.3 — "read the thing this is about", already absolute.
   *
   *  ⛔ THIS FIELD EXISTS BECAUSE THE PROJECTION IS AN ENUMERATING COPIER.
   *  `handlePendingAsks` rebuilds each ask as a literal, so a message field it
   *  does not NAME is dropped on the way to the in-app card — every messenger
   *  channel appends `link_url` and the `/ask` landing renders it, and the one
   *  surface that would have silently lacked it is the webclient. Mirrors
   *  `NotificationMessage.link_url`; absent when the raiser had no link. */
  link_url?: string;
  /** D-234 § 234.4e — this ask invites a written reason, and whether one is
   *  required. Absent ⇒ the card renders no note field.
   *
   *  ⛔ THE SAME ENUMERATING-COPIER TRAP AS `link_url` ABOVE, one field along.
   *  The server refuses a bare option on a `'required'` ask, so a projection
   *  that dropped this would give the webclient a card whose submit silently
   *  no-ops — the answer looks sent, the ask stays open, and nothing reports a
   *  fault. Naming it here is what makes the client able to collect it at all. */
  note_prompt?: 'optional' | 'required';
  /** D-335 slice Z — this ask is for a secret a browser step types: the card takes the value in a
   *  field of its own and gives it with `notification.giveSecret`, never as an answer or a note.
   *  Named here for the same reason as `note_prompt`: the projection copies only what it names. */
  secret_prompt?: BrowserSecretPrompt;
  /** D-423 P3b — where a number the held browser write types came from: the sentences its text says too, and each email by
   *  its mailbox and record, for the card to open it. Named here for the same reason as `note_prompt`. */
  typed_from?: import('../typed-from.js').TypedFrom;
  /** D-423 P3c — the sign-in code a yes types, read from its email (`typed_from.code_in`) as this list is made, for the
   *  owner's card to show. ⛔ Here alone: never in the ask's text, its stored payload, a chat app, a run or the audit. */
  email_code?: string;
  /** D-270 — the resolved "what will happen" rows, so the decision is made with
   *  the VALUES in view rather than from the prose alone. The `/ask` landing page
   *  has had this since D-210 A.8 3d-2b; the card rendered only prose, a
   *  collapsed body and the options, which made the surface the owner uses most
   *  the one with the least information.
   *
   *  ⛔ READ-ONLY BY SHAPE, NOT BY A FLAG. There is deliberately no `edit`
   *  member: the landing page's own resolver warns that *"an editable control the
   *  submit path cannot honour is the worst of both — the owner retimes the slot,
   *  approves, and the original value lands."* The card has no submit path for
   *  edits (owner ruling: the link owns editing), so the shape cannot express one
   *  and nobody can turn one on by passing a boolean.
   *
   *  ⛔ ALL-OR-NOTHING. Absent ⇒ the card renders exactly as it did before —
   *  prose, body, options, link — with no notice and no empty block. A PARTIAL
   *  block is a lie about completeness: the rows promise "what this approval
   *  commits to", and a reader who sees three of four values has no way to know a
   *  fourth exists. Absent sends them to the link; partial tells them they have
   *  already read it. (Fields that carry nothing share one `Not set` row and one
   *  `Empty` row that name each of them, so every field is still accounted for.)
   *
   *  ⚠ Bounded by the operation's pack-declared `editable_args` allowlist (D-170
   *  N.7), NOT by the raw held args — which is what makes it safe to resolve for
   *  a non-reception hold. A `RawOpCheckpoint`'s `op_args` are frozen AS
   *  DISPATCHED and the checkpoint's own note says args are retained
   *  un-redacted; only the reviewed allowlist is ever projected here. */
  details?: readonly ServerPendingAskDetail[];
  /** The held action's name as the owner knows it — `mail-send` is "Send an email",
   *  `recued-core/hubspot.deal.update` is "Update deal · HubSpot" — resolved by
   *  the server from the id the ask's text prints. The card's "Action" row shows
   *  it, and the id moves to the card's technical bits. Absent when the server
   *  has no name for the action (or predates this field). */
  action_name?: string;
  /** D-234 § 234.4f — the document the answerer reads before deciding.
   *
   *  ⛔ THIS RPC IS PAIR-AUTHENTICATED, WHICH IS WHY THE BODY MAY BE HERE AT
   *  ALL. It is the owner's own signed-in surface; the notification that travels
   *  to Slack / Telegram / email carries only `text`, and the bearer
   *  `/ask/<ask_id>` landing renders that same message. Same ask, two
   *  audiences — the question goes everywhere, the document does not. */
  body?: string;
  /** D-336 slice N — the card in Chat of a held chat write (D-329), while it waits: its
   *  conversation and plan. The web app links to it ("Change it in Chat" where that card can
   *  change the call before the yes, `changeable`; else "Review in Chat"), since this card
   *  stays read-only (D-270: the link owns editing). Absent for any other ask, and from a
   *  server before slice N. */
  chat_plan?: { session_id: string; plan_id: string; changeable?: boolean };
  /** The conversation a "Worth remembering?" ask is about (2026-12-25): the web app links to it, so the owner sees which
   *  answer it means. Absent for any other ask, and from a server before this. */
  chat_session_id?: string;
  /** D-410 ruling 19 — the AI's advice on this ask, for an action the owner switched it on for: still being read, its
   *  points and lean with what it read, or why it could not be read. Named here because the projection copies only
   *  what it names. Absent for any other ask, and from a server before this. */
  advice?: OwnerAskAdviceView;
  /** D-410 slice 4a, part 2 — an AI automation's held call, asked in one of its cases (§7, §15.5, §17.1): the case,
   *  and why the call asks as its ask says it in every channel. The card names the case, links its Chat and offers
   *  Take over (`ai_automation.case.take_over`), which withdraws every ask in the case and keeps each reply among
   *  them in its Chat as a draft. Named here because the projection copies only what it names. Absent for any other
   *  ask, for an approval of several (which lists no one call's reasons), and from a server before this.
   *  D-410 part 5b, step 4 — a lead's ask too (`lead`), which holds no call.
   *  D-410 slice 10 — and the notice of a call held for its time (`notify_first`), which holds it. */
  ai_automation?: {
    readonly case_id: string;
    /** The case's Chat. */
    readonly chat_session_id?: string;
    /** The owner holds the case already, as an escalation leaves it: what still waits in it can be withdrawn. */
    readonly handed_over?: true;
    /** D-410 part 5b, step 4 — a lead's ask (`AI_AUTOMATION_LEAD_ASK_KIND`): whether the case's sender is a lead, asked
     *  whoever answers them. Take over moves the case to the owner and leaves this ask, which waits for its own answer;
     *  with the case the owner's already, its card offers no Take over and says the case is theirs. */
    readonly lead?: true;
    /** Why the call asks: the case's rank, the action's term and rank, the grid's cell, whatever made the cell stricter
     *  or kept it asking in rehearsal, and what a Deny does. The rows the hold recorded, never derived again. Empty on
     *  a lead's ask, and on a notice (`notify_first`), which asks nothing. */
    readonly why: readonly ServerPendingAskDetail[];
    /** D-410 slice 4a, part 2's last step — its kind (automation, term, incident rank), so every ask of one kind can
     *  be approved at once (`ai_automation.asks.approve`). Absent in a case the owner holds, for an action ranked 5,
     *  and when the automation's log does not hold the call's decision. */
    readonly kind?: import('../ai-automation-grid.js').AiAutomationAskKind;
    /** D-410 slice 4b — the case's Chat as the owner knows it now, by its title: the card names the case and links its
     *  Chat (§15.5, §17.1). Absent while the case has no Chat, or its Chat no title. */
    readonly case_title?: string;
    /** D-410 slice 4b — the record the call acts on, which the card links to its page in Data (§17.1): a reply's, the
     *  email it answers. Written by the host when the call was made, never the model. Absent for a call that names
     *  none (a task, which makes its record only once approved). A kind the app does not know is shown as nothing. */
    readonly record?: { readonly kind: 'email'; readonly slug: string; readonly record_id: string }
      /** D-410 part 5d, step 4a — a send's ask on an order: the document it would send, read on its page in the app
       *  before the yes. */
      | { readonly kind: 'file'; readonly record_id: string };
    /** D-410 part 5d, step 4a — an order's ask (`AI_AUTOMATION_ORDER_ASK_KIND`), which holds no call; its case has no
     *  Chat. Its card offers no Take over: Not this one hands the case to the owner. */
    readonly order?: true;
    /** D-410 slice 10 — the notice of a call its automation holds for its time (`AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND`,
     *  §4.1, §15.5): the call goes at `goes_at` unless the owner stops it, so its card says when, never that it waits
     *  for an answer, and offers its own Stop and Stop all. `goes_at` is absent until its time is kept, which the
     *  notice's going out starts. A notice asks for no yes, so it has no reasons and no kind, and is never approved
     *  with the asks of a kind. An older app shows it as any ask, with Stop and Stop all. */
    readonly notify_first?: { readonly goes_at?: number };
  };
  /** D-410 slice 10, part 3 — a batch an AI automation held past its limits (`held_batch` on its ask, §17.1): each of
   *  its calls' cases, by the call's number in the ask's text, so its card links each to its Chat. Named here because
   *  the projection copies only what it names. A call whose hold or case is no longer there is left out. Absent for
   *  any other ask, and from a server before this. */
  held_batch?: { readonly calls: readonly ServerHeldBatchCall[] };
  /** D-419 §5.11 — the goals the automation whose step waits here serves, by their words. The answer stays the owner's,
   *  and the approval the automation's: a goal never answers one. */
  goals?: readonly { readonly goal_id: string; readonly words: string }[];
  /** D-188 — the owner paused the server, and this approval's held action is one the pause
   *  stops (an app's, a door's, the owner's AI's, an automation's), so it waits for Resume
   *  (the owner's ruling of 2026-11-08). `message` says so; `allowed_options` are the answers
   *  that still work (declining). The server refuses any other answer while paused, whatever
   *  the surface. Absent while the server runs, for the owner's own run by hand, and from a
   *  server before this. */
  paused?: { message: string; allowed_options: string[] };
}

/** One row from `pair.list`. Mirrors `PairedInstance` from the server
 *  plus the live `connected` bit joined in from the ws roster. */
export interface ServerPairedDevice {
  instance_id: string;
  display_name: string;
  /** Client surface this device paired as — drives the parenthesized
   *  kind label in the Devices roster (e.g. "Phone (Bridge)"). Mirrors
   *  the server's `ClientKind`; legacy rows with no recorded kind
   *  resolve to `'webclient'` at the store boundary. */
  kind: 'bridge' | 'webclient' | 'cli';
  /** Unix seconds — first successful register for this instance. */
  added_at: number;
  /** Unix seconds — set when `pair.revoke` ran. Null = currently paired. */
  revoked_at: number | null;
  /** Currently holding an open WebSocket to the server. */
  connected: boolean;
  /** Unix seconds of the live WS connection's connected_at. Present
   *  only when `connected: true`. */
  connected_at?: number;
  /** Unix seconds — when this device last connected or left, as far as the
   *  server saw. Absent until it first does. A browser that cleared its
   *  storage never comes back, so its date stops: how the owner tells a
   *  dead entry from a quiet one. */
  last_seen_at?: number;
}

// ────────────────────────────────────────────────────────────────
// The registry
// ────────────────────────────────────────────────────────────────

/** Each entry declares `{ request; response }`. Use `void` for no-arg
 *  methods so the typed `Conn` overload can omit the second argument. */
/** Execute response shape. Mirrors `ExecuteResponse` in the server —
 *  redeclared here so contracts doesn't depend on server internals. */
export interface RecipeRunFacts {
  /** Executed (non-skipped) recipe steps from the persisted run anchor. */
  steps_run: number;
  /** Attempted foreach items, summed across the persisted run anchor. */
  items_total: number;
  /** Provider calls represented by `total_tokens`. Absent when usage evidence
   *  was not persisted for the run. */
  provider_calls?: number;
  /** Provider-reported input + output tokens. Absent with `provider_calls`. */
  total_tokens?: number;
  /** Wall-clock duration recorded on the same persisted run anchor. */
  duration_ms: number;
  /** The step whose `stop_when` ended the run early, as a success. Absent when
   *  the run went to the end (or its anchor predates the field). */
  stopped_at?: string;
}

export interface ServerExecuteResponse {
  mail_follow_up?: import('../mail-follow-up-send.js').MailFollowUpSendIntent;
  /** Exact persisted audit anchor for this execution. Absent for unaudited runs. */
  run_id?: string;
  recipe_id: string;
  recipe_hash: string;
  success: boolean;
  output: {
    render: ResolvedOutputSection[];
    sidebar: ResolvedOutputSection[];
  };
  steps: {
    id: string; type: string; skipped: boolean; duration_ms: number; error: unknown;
    /** Channels a notification missed. Only the owner sees them. */
    failed_channels?: readonly import('../notifications.js').NotificationDeliveryChannel[];
    /** Per-item tally for a `foreach` step. A foreach is continue-on-error, so
     *  its failures never reach `error` / `errors[]` / `success` — this is the
     *  only place above the step output where "every item was refused" is
     *  distinguishable from "every item was written". */
    foreach?: { items: number; failed: number };
    /** On the step whose `stop_when` ended the run. */
    stopped?: true;
  }[];
  errors: unknown[];
  duration_ms: number;
  /** D-437 — the recipe imports: this began its import, or found it under way. What it reads is not in `output`. */
  import?: import('../imports.js').ImportView;
  /** A compact receipt projected from this response's exact persisted audit
   *  anchor. No receipt row or statistics store is created for this surface. */
  run_facts?: RecipeRunFacts;
  /** A step's `stop_when` ended the run early, as a success: the steps after it
   *  did not run. The steps up to it did, and their output is the answer. */
  stopped?: { step_id: string; condition: string | Condition };
  /** D-157 — run paused at the approval gate. Distinct from a terminal failure. */
  awaiting_approval?: boolean;
  /** D-display-mode P4 — did this run write an audit anchor, or was it exempt?
   *
   *  ⛔ WHY A CLIENT NEEDS TO KNOW. A screen left showing a board re-runs it on
   *  every change, which is free ONLY while `runIsAuditExemptRender` holds —
   *  and its hardest condition is that every dispatching step is provably a
   *  Records read. A board that grows ONE non-Records step (a vendor read, a
   *  notification, an `ai-*` call) loses the exemption for the whole run and
   *  starts writing an anchor every few seconds, with nothing in the recipe
   *  saying so. Surfacing the server's own answer lets a display REFUSE to
   *  auto-refresh rather than quietly fill the log.
   *
   *  ⛔⛔ A CLIENT MUST NEVER RE-DERIVE THIS. A second copy of the classifier
   *  drifts from the one the server actually applies, and the failure mode is a
   *  display that believes it is free while the anchors accumulate. This field
   *  IS the server's decision, not a hint to reconstruct it from.
   *
   *  ⚠ Absent on a server too old to send it. Treat `undefined` as "unknown",
   *  never as `true`: the fail-safe reading is that the run DID audit. */
  audit_exempt?: boolean;
  /** Durable operation-scoped receipt for the held gated step. Unlike run_id,
   * this remains the same operation if its ask is re-rendered; a later
   * approval segment in the same foreach step receives a new ref. */
  action_ref?: string;
  /** Run paused waiting on a peer response, not another owner decision. */
  awaiting_peer?: boolean;
  /** D-181 — owner-initiated run termination, distinct from recipe failure. */
  run_terminated?: RunControlTermination;
  /** D-182 §10 step 8 / R1 — pre-run warnings for `core.crm.*`/`core.acct.*`
   *  read/search ops whose convention provider was not connected: the op
   *  returned an empty result and the recipe ran on empty data (the recipe
   *  CONTINUES — downstream-safe), so `success` can be `true` while this
   *  discloses the degraded read to the owner. An unbound canonical WRITE fails
   *  closed pre-run (`connection_required`) instead. Present only when ≥1
   *  fired. */
  runnability_warnings?: string[];
  /** D-321 P2 / C2 — what a failed step needed and did not have (a program, or
   *  a connection to set up or reconnect), on the owner's own runs only. Never
   *  sent to a model. Present only when ≥1. */
  run_needs?: import('../run-needs.js').RunNeed[];
}

/** Migration progress snapshot. Mirrors `MigrationResult` from
 *  `backend/server/src/migration/migration-runner.ts`. */
export interface ServerMigrationResult {
  rowsMigrated: number;
  blobsMigrated: number;
  tookMs: number;
}

/** D-119 Phase 10 — server-side pending approval row. The server
 *  emits one of these for each unresolved approval it knows about:
 *  approvals it generated locally (cron / reactive / mcp) AND
 *  approvals proxied from a paired extension's run that the server
 *  is hosting. The shape mirrors `ApprovalPendingRecord` but trims
 *  fields the extension doesn't render (channel handles, etc.). */
export interface ServerPendingApproval {
  approval_id: string;
  recipe_id: string;
  step_id: string;
  ingredient_slug: string;
  /** Risk tier surfaced for the approval prompt — 'write' / 'admin'
   *  / 'destructive'. Mirrors the engine's tier field. */
  risk_tier: 'write' | 'admin' | 'destructive';
  /** Human-readable summary. */
  description: string;
  /** Resolved input payload — what gets sent to the ingredient if
   *  the user approves. */
  resolved_input: Record<string, unknown>;
  /** Epoch ms — server-generated timestamp for sort + age UI. */
  created_at: number;
  /** Epoch ms — when the approval auto-denies if not acted on. */
  timeout_at: number;
  /** Server-resolved instance id of whichever device originated the
   *  approval. Helps the extension show "from your phone" hints when
   *  showing approvals from another paired ext. */
  initiator_instance: string;
}

/** D-119 Phase 10 — first-write-wins resolution outcome. The server
 *  records the first resolution it saw per `approval_id`; subsequent
 *  resolves are no-ops and return `accepted: false` so the caller
 *  knows another device already acted. */
export interface ServerApprovalResolveResult {
  approval_id: string;
  /** True when this resolve was accepted (first writer). False when
   *  another device's resolve already won — caller should reconcile
   *  by re-fetching `approval.list`. */
  accepted: boolean;
  /** Populated when accepted=false — describes who won so the UI can
   *  render "decided on Work Laptop just now". */
  winner_instance?: string;
  winner_decision?: 'approve' | 'reject' | 'cancel';
}

/** D-119 Phase 10 — push event emitted to subscribed clients when
 *  the pending list changes (added or resolved). The subscription
 *  delivers these via the existing pair-WS push channel; clients
 *  refresh `approval.list` on receipt. */
export interface ServerApprovalSubscriptionEvent {
  /** Monotonically increasing per-server. Lets clients detect missed
   *  events (gap → re-fetch full list). */
  seq: number;
  /** Number of pending approvals at the moment the event was
   *  emitted. Drives the Attention counter. */
  pending_count: number;
}

/** D-119 Phase 5 — server-scope recipe list entry. Lighter than the
 *  extension's `InstalledRecipe` because the server doesn't track
 *  upstream-version / last-checked timestamps (those are extension-side
 *  marketplace concerns). The sidebar's server-scope rendering only
 *  needs the recipe definition + identity + provenance. */
/** A recipe as a LIST row: everything except the execution body.
 *
 *  ⛔ `steps` AND `prefetch_steps` ONLY. `metadata` (names), `trigger`
 *  (automation matching), `variables` (Dishes config + the run-modal),
 *  `output` (the reading-surface test) and `depends_on` (required packs) all
 *  have list-side readers and stay. The body is 66.9% of the corpus on its
 *  own, so this is nearly the whole win without touching a live reader.
 *
 *  ⚠ WHAT THE BODY USED TO ANSWER IS NOW PROJECTED, not dropped:
 *  `provably_read_only` and `required_connections` are computed server-side
 *  from the full definition. Anything else that needs a body fetches it with
 *  `recipe.get`, which returns {@link ServerRecipeFullEntry}. */
/** What `recipe.get` returns: a list entry with the execution body PUT BACK.
 *
 *  🔑 A DISTINCT TYPE, NOT THE LIST ROW. `recipe.get` exists so callers that
 *  need a body can stop reading one off the list; if it returned
 *  `ServerRecipeListEntry` the trim would strip the body from `get` as well
 *  and the rpc would answer nothing useful. The two shapes diverge on purpose:
 *  one row per recipe without a body, one body on request. */
export type ServerRecipeFullEntry =
  Omit<ServerRecipeListEntry, 'recipe'> & { recipe: RecipeDefinition };

export type RecipeListRecipeView =
  Omit<RecipeDefinition, 'steps' | 'prefetch_steps'>;


export interface ServerRecipeListEntry {
  recipe_id: string;
  publisher_id: string;
  /** Major version of the recipe as installed on the server. Bundled
   *  recipes carry the same `version` field as their definition. */
  version: number;
  /** Hash of the recipe-as-stored. Lets the extension detect drift
   *  between its local mirror and the server's copy. */
  recipe_hash: string;
  /** The recipe WITHOUT its execution body — see {@link RecipeListRecipeView}.
   *
   *  ⛔ IT USED TO BE THE WHOLE DEFINITION, on a stated trade: *"Bigger than
   *  necessary on first paint, but avoids a per-row `recipe.get` round-trip on
   *  scope switch."* That method did not exist, so the entire corpus rode every
   *  list call — **9,855,263 B, 96.0%** of a 10.26 MB response on a
   *  2,369-recipe realm, fetched **23 times** in one session, 236 MB of the
   *  271 MB crossing that socket.
   *
   *  ⚠ A REAL FAILURE, NOT JUST WASTE. A 10.26 MB frame takes seconds to
   *  drain; a 12.73 MB `chat.inbound_token.tool_catalog` landing on top of one
   *  exceeded the 16 MiB per-socket cap and the socket was terminated while
   *  the handler logged `ok=true`. Neither frame is over the cap alone.
   *  See internal design notes. */
  recipe: RecipeListRecipeView;
  /** Non-engine context inputs derived from the full definition. The Run
   * palette can rank page matches without fetching every recipe's body.
   * Omitted when empty, or by older servers. */
  run_context_targets?: readonly string[];
  /** The connections this recipe needs, derived from its `{{connection.*}}`
   *  refs. Projected because the walk reads step bodies this row no longer
   *  carries — a client re-deriving it from the trimmed view would silently
   *  UNDER-report, showing fewer connections than the recipe actually needs.
   *  `undefined` from a server that does not project it. */
  required_connections?: ReadonlyArray<{
    /** `null` when a `read_connection_*` permission declared the need and no
     *  typed `connection.<kind>.<name>` ref names the kind. ⚠ Not a string:
     *  the first cut of this projection stringified it and shipped `"null"`. */
    kind: ConnectionKind | null;
    name: string;
  }>;
  /** Can this recipe be PROVEN to only read? Computed server-side against the
   *  installed pack roster; `undefined` from a server that does not project it.
   *
   *  ⛔⛔ THE CLIENT MUST NOT RE-DERIVE THIS FROM A LIST ROW. The rule needs the
   *  step bodies and a resolvable op roster, and the webclient has neither on a
   *  list any more — `packs.list` stopped forwarding manifests, and this row's
   *  own `recipe` is on its way to losing `steps`. Both absences answer wrongly
   *  and in OPPOSITE directions: no manifests resolves nothing and fails CLOSED
   *  (a genuine view shown as an operation); no steps passes every check
   *  vacuously and fails OPEN (a recipe that deletes shown as a read-only
   *  view). The second is the dangerous one, and it is the silent one.
   *
   *  `isProvablyReadOnly` therefore takes a body that still has `steps`, so the
   *  compiler refuses a trimmed row, and this field is how a trimmed row
   *  carries the answer instead. */
  provably_read_only?: boolean;
  /** D-282 — does one run of this recipe SPEND the owner something
   *  (`recipeSpendsPerRun`, a `core.*` op like `core.ai.summarize`)? The cost
   *  half of the gate on a view that runs with nobody asking. Absent from a
   *  server that does not project it.
   *
   *  ⛔⛔ THE CLIENT COMPUTED THIS FROM THE LIST ROW, WHICH HAS NO STEPS. Since
   *  the body came off the list it could only ever answer "does not spend", so
   *  the cost gate was off. It stayed masked only because a lowered kernel step
   *  failed the effect half first; once that half reads lowered steps, an AI
   *  view would auto-run on every tab switch and every data burst. A client
   *  holding neither this field nor steps must answer "spends". */
  spends_per_run?: boolean;
  /** D-292 — the recipe's `metadata.spreadsheet_import` declaration, projected
   *  ONLY when it holds against the full body (`spreadsheetImportOf`); absent
   *  when the recipe declares none, when the declaration does not hold, and from
   *  a server that does not project it.
   *
   *  ⛔⛔ PROJECTED FOR THE SAME REASON AS `provably_read_only`, AND IT FAILED THE
   *  SAME WAY WITHOUT IT. The check that makes the guided import safe — its
   *  preview switch reaches the import's `dry_run`, or "Check" would import for
   *  real — reads the STEP BODIES this row no longer carries. A client running it
   *  on the trimmed row finds no switch and refuses every importer, so the flow
   *  was never offered: found by a live drive, invisible to every test that
   *  hand-built a row WITH steps. It fails closed (the plain run form still
   *  works), which is why it was silent. */
  spreadsheet_import?: SpreadsheetImportDeclaration;
  /** The notification channels the recipe's BODY names
   *  (`recipeNotificationChannels`) — the card's "→ slack" pills. Absent from a
   *  server that does not project it; the client then scans the row, which on
   *  such a server still carries the body.
   *
   *  ⛔ Projected for the same reason as the two fields above: channels are
   *  named in `steps`, and a card that scanned this trimmed row under-reported
   *  them on 165 of the 403 shipped recipes that name one. */
  notification_channels?: ReadonlyArray<string>;
  /** The `data.enrichment.*` refs the recipe's BODY reads, first four
   *  (`recipeConsumedEnrichments`) — the card's "reads …" pills. Same fallback
   *  as above. ⛔ Every one of the 46 shipped recipes that reads an enrichment
   *  does so only in `steps`, so scanned off this row the pill never appeared. */
  consumed_enrichments?: ReadonlyArray<string>;
  /** The settings that name one of the owner's mailboxes or calendars, read
   *  from where the BODY uses them (`recipeMailboxSettings`). The settings
   *  forms offer a list of the owner's mailboxes (or calendars) for each,
   *  where they offered a text box. Absent when the recipe has none, and from
   *  a server that does not project it: the forms keep the text box.
   *
   *  ⛔ Projected for the same reason as `provably_read_only`: what makes a
   *  setting a mailbox is the step it feeds, and this row carries no steps. */
  mailbox_settings?: ReadonlyArray<MailboxSetting>;
  /** D-402 slice H2 — the settings that name one of the owner's browsers (`recipeBrowserSettings`): the
   *  dish's settings offer the owner's paired browsers for each. Absent when the recipe has none. */
  browser_settings?: ReadonlyArray<BrowserSetting>;
  /** The settings that hold the id of one of the owner's projects, or a list of them, read from where the
   *  BODY uses them (`recipeProjectSettings`). The settings forms offer the owner's projects by title for
   *  each. Absent when the recipe has none, and from a server that does not project it: the forms keep the
   *  text box. */
  project_settings?: ReadonlyArray<ProjectSetting>;
  /** Provenance — bundled with the server binary, pushed by the paired
   *  extension, or sent inline through `execute`. */
  source: 'bundled' | 'pair-sync' | 'inline';
  /** Epoch ms — when the recipe was first stored on the server.
   *  Bundled recipes report the server's startup time; pair-synced
   *  recipes report install time; inline recipes report 0 since they
   *  aren't really "installed". */
  installed_at: number;
  /** D-321 W1 — the pack that installed it (`StoredRecipe.pack_slug`). A pack's
   *  page reads the recipes of the packs it uses through this, which their own
   *  manifests would otherwise have to be fetched for. Absent for a recipe no
   *  pack installed, a bundled one, and from a server that does not project it. */
  pack_slug?: string;
}

// ────────────────────────────────────────────────────────────────
// shared.* — kernel ingredient dispatch (D-103 Phase A)
// ────────────────────────────────────────────────────────────────

export interface SharedListEntry {
  key: string;
  value: unknown;
}

export interface SharedReadResult {
  found: boolean;
  key: string;
  value?: unknown;
  /** Store-owned CAS token. Null means a legacy LWW row. */
  cas_revision?: number | null;
}

export interface SharedCompareAndSetResult {
  ok: true;
  key: string;
  revision: number;
  created: boolean;
  bytes_written: number;
}

export interface SharedSearchMatch {
  key: string;
  value: unknown;
  rank: number;
}

// ────────────────────────────────────────────────────────────────
// server.* — bootstrap + status + kill switch (D-103 Phase A)
// ────────────────────────────────────────────────────────────────

/** Read-side bootstrap view. Mirrors `[bootstrap]` section of the
 *  server's TOML config file plus a restart-required hint when a
 *  stageBootstrap patch is pending.
 *
 *  `data_path`, `bind_host`, `mcp_port` and `log_path` were dropped with
 *  their settings on 2026-10-09 (`@recued/config` `bootstrap-keys.ts`); no
 *  client read this view. */
export interface ServerBootstrapView {
  bind_port: number;
  /** `webhook_port` until 2026-10-10 — the same switch under an honest name. */
  webhooks_enabled: boolean;
  /** True if a previously-staged patch is pending a restart. */
  pending_restart: boolean;
}

export interface ServerBootstrapStageResult {
  valid: boolean;
  /** Populated when `valid === false`. Field path → human message. */
  errors?: Record<string, string>;
  /** True when at least one of the patched fields requires a restart
   *  for the change to take effect. */
  restart_required: boolean;
}

export interface ServerStatus {
  version: string;
  /** Overall storage state — the most-constrained gate wins. `halted`
   *  iff the kill switch is active. Equal to `pressure_details.worst_state`
   *  (duplicated here for callers that want one field, not two). */
  storage_state: 'running' | 'pressure_managed' | 'writes_blocked' | 'halted';
  crash_halt_active: boolean;
  /** D-188 — the master "Pause server" circuit-breaker is engaged. A
   *  distinct axis from `crash_halt_active`: pause halts execution +
   *  doors (gate freeze + scheduler stop + webhook closure) but never
   *  halts storage writes, so `storage_state` is unaffected by pause. */
  paused: boolean;
  /** Per-surface breakdown + worst-state aggregate. Phase B: the shape
   *  mirrors the heartbeat-envelope `pressure_details` field so
   *  renderers consume one type across both inputs. */
  pressure_details: PressureDetails;
}

// ────────────────────────────────────────────────────────────────
// Pressure admin (Phase B)
// ────────────────────────────────────────────────────────────────

/** Response from `server.runPressureReclaim`. */
export interface ServerPressureReclaimResult {
  /** True when a reclaim actually ran. False when debounced (already
   *  ran within the cooldown window and `force` was not set) or
   *  coalesced into an in-flight reclaim whose result arrived first. */
  ran: boolean;
  /** Total bytes reclaimed across every pipeline step on this surface. */
  bytes_freed: number;
  /** Names of the pipeline steps that actually ran. Examples:
   *   `['cache_lru']` — cache surface reclaimed its L1 + L2.
   *   `['audit_age_prune','audit_size_prune']` — audit retention pruner.
   *   `['orphan_cas_sweep']` — shared_store / cache orphan sweep.
   *   `[]` — nothing ran (e.g. surface already at `running`). */
  steps_run: string[];
  /** Populated only when `ran === false`. Distinguishes "already ran"
   *  (`debounced`) from "joined an in-flight reclaim" (`coalesced`)
   *  from "unknown surface" (`no_such_surface`) from "surface not
   *  evictable" (`not_evictable`) or a cascade whose shutdown drain has
   *  already begun (`closed`). */
  reason_if_skipped?:
    | 'debounced'
    | 'coalesced'
    | 'no_such_surface'
    | 'not_evictable'
    | 'closed';
}

export type ServerRpcRegistry = {
  'local_undo.get': RpcMethodSpec<{ receipt_id: string }, import('../local-update-undo.js').LocalUpdateUndoResult | null>;
  'local_changes.prepare': RpcMethodSpec<import('../local-change-sets.js').LocalChangeSetPrepare, import('../local-change-sets.js').LocalChangeSetInspection>;
  'local_changes.get': RpcMethodSpec<{ change_set_id: string }, import('../local-change-sets.js').LocalChangeSetInspection>;
  'local_changes.list': RpcMethodSpec<import('../local-change-sets.js').LocalChangeSetList, { items: import('../local-change-sets.js').LocalChangeSetInspection[]; next_cursor: string | null }>;
  'local_changes.decide': RpcMethodSpec<import('../local-change-sets.js').LocalChangeSetDecision, import('../local-change-sets.js').LocalChangeSetInspection>;
  'local_changes.prepare_undo': RpcMethodSpec<import('../local-change-sets.js').LocalChangeSetUndoPrepare, import('../local-change-sets.js').LocalChangeSetInspection>;
  'local_changes.run_undo_status': RpcMethodSpec<{ run_id: string }, import('../local-change-sets.js').LocalChangeSetRunUndoStatus>;
  'local_changes.prepare_run_undo': RpcMethodSpec<import('../local-change-sets.js').LocalChangeSetRunUndoPrepare, import('../local-change-sets.js').LocalChangeSetInspection>;
  'local_undo.review': RpcMethodSpec<{ receipt_id: string }, import('../local-update-undo.js').LocalUpdateUndoReview>;
  'local_undo.decide': RpcMethodSpec<import('../local-update-undo.js').LocalUpdateUndoDecision, import('../local-update-undo.js').LocalUpdateUndoResult>;
  // D-261 owner control plane. Never exported through the MCP trampoline.
  'preapproval.capabilities': RpcMethodSpec<void, PreapprovalCapabilities>;
  'mail.drafts.create': RpcMethodSpec<MailDraftCreateRequest, MailDraft>;
  /** Paired composer draft generation on one explicitly selected model slot. */
  'mail.compose.draft': RpcMethodSpec<
    { model_slot: import('../mail-compose/index.js').MailComposeModelSlot; config: Record<string, unknown> },
    ServerExecuteResponse
  >;
  'mail.follow_up.get': RpcMethodSpec<{ mail_ref: import('../reminder.js').ReminderMailReference }, MailFollowUpGet>;
  'mail.follow_up.start': RpcMethodSpec<MailFollowUpStart, MailFollowUp>;
  'mail.follow_up.check': RpcMethodSpec<{ id: string }, MailFollowUp>;
  'mail.follow_up.cancel': RpcMethodSpec<{ id: string; expected_revision: number }, MailFollowUp>;
  'mail.follow_up.reschedule': RpcMethodSpec<MailFollowUpReschedule, MailFollowUp>;
  'mail.follow_up.replacement.create': RpcMethodSpec<import('../mail-follow-up.js').MailFollowUpReplacementCreate, MailFollowUp>;
  'mail.follow_up.delivery_report.get': RpcMethodSpec<{ id: string }, MailFollowUpReplyTarget>;
  'mail.follow_up.reply.get': RpcMethodSpec<{ id: string }, MailFollowUpReplyTarget>;
  'mail.follow_up.reply_notification.set': RpcMethodSpec<MailFollowUpReplyNotification, MailFollowUp>;
  'mail.follow_up.reply_preparation.set': RpcMethodSpec<import('../mail-follow-up.js').MailFollowUpReplyPreparation, MailFollowUp>;
  /** D-410 slice 12a — give a watch to its mailbox's AI automation to follow up, or take it back (ruling 29). */
  'mail.follow_up.automation.set': RpcMethodSpec<import('../mail-follow-up.js').MailFollowUpAutomationFollowUp, MailFollowUp>;
  'mail.follow_up.list': RpcMethodSpec<MailFollowUpList | undefined, MailFollowUpPage>;
  'mail.follow_up.send.capabilities': RpcMethodSpec<undefined, {
    available: boolean; scheduled?: boolean; waiting_for?: boolean;
    scheduled_replacement_task?: boolean; scheduled_follow_up_task?: boolean; scheduled_no_reply?: boolean;
  }>;
  'mail.follow_up.task.get': RpcMethodSpec<{ id: string }, import('../mail-follow-up-task.js').MailFollowUpTaskView>;
  'mail.follow_up.task.context': RpcMethodSpec<{ watch_id: string; draft_id: string }, import('../mail-follow-up-task.js').MailFollowUpTaskContext>;
  'mail.follow_up.task.set': RpcMethodSpec<import('../mail-follow-up-task.js').MailFollowUpTaskSet, MailFollowUp>;
  'mail.follow_up.task.create': RpcMethodSpec<import('../mail-follow-up-task.js').MailFollowUpTaskCreate, MailFollowUp>;
  'mail.follow_up.task.list': RpcMethodSpec<{ tasks: import('../mail-follow-up-task.js').MailFollowUpTaskRef[] }, import('../mail-follow-up-task.js').MailFollowUpTaskLinks>;
  'mail.follow_up.send.get': RpcMethodSpec<{ id: string }, import('../mail-follow-up-send.js').MailFollowUpSendIntent | null>;
  'mail.follow_up.send.cancel': RpcMethodSpec<{ id: string; expected_revision: number }, import('../mail-follow-up-send.js').MailFollowUpSendIntent>;
  'mail.work.list': RpcMethodSpec<MailWorkListRequest | undefined, MailWorkListResult>;
  'mail.work.thread_chat': RpcMethodSpec<MailWorkThreadChatRequest, MailWorkThreadChatResult>;
  /** D-408 — whether an email's thread has a Chat with history. Links nothing. */
  'mail.work.thread_chat_status': RpcMethodSpec<MailWorkThreadChatStatusRequest, MailWorkThreadChatStatus>;
  /** D-408 — the threads a Chat follows, with what is new since its last answer. */
  'mail.work.chat_threads': RpcMethodSpec<MailWorkChatThreadsRequest, MailWorkChatThreadsResult>;
  /** D-408 — hand a saved reply draft to its thread's Chat (linking one if needed), so an answer can revise it. */
  'mail.work.revise_draft': RpcMethodSpec<MailWorkReviseDraftRequest, MailWorkThreadChatResult>;
  /** D-408 slice 8 — prepare an answer when a new reply arrives in this Chat's linked email, or stop. */
  'mail.work.reply_prepare.set': RpcMethodSpec<MailWorkReplyPrepareSetRequest, MailWorkReplyPrepareState>;
  /** D-408 slice 3 — the lasting Chat of a contact, calendar event, project, booking or commitment, linked on first open. */
  'record_chat.open': RpcMethodSpec<RecordChatRequest, RecordChatOpenResult>;
  /** D-408 slice 3 — whether that record has a Chat with history. Links nothing. */
  'record_chat.status': RpcMethodSpec<RecordChatRequest, RecordChatStatus>;
  'mail.work.get': RpcMethodSpec<{ id: string }, MailWorkDetail>;
  'mail.work.create': RpcMethodSpec<MailWorkCreateRequest, MailWorkDetail>;
  'mail.work.update': RpcMethodSpec<MailWorkUpdateRequest, MailWorkDetail>;
  'mail.work.review': RpcMethodSpec<{ id: string; expected_revision: number }, MailWorkDetail>;
  'mail.work.search': RpcMethodSpec<{ query: string }, MailWorkSearchResult>;
  'mail.work.delete': RpcMethodSpec<MailWorkDeleteRequest, MailWorkDeleteResult>;
  'mail.drafts.get': RpcMethodSpec<{ draft_id: string }, MailDraft>;
  'mail.drafts.list': RpcMethodSpec<MailDraftListRequest, { drafts: MailDraftSummary[]; next_cursor: string | null }>;
  'mail.drafts.update': RpcMethodSpec<MailDraftUpdateRequest, MailDraft>;
  'mail.drafts.delete': RpcMethodSpec<MailDraftDeleteRequest, { deleted: true }>;
  'preapproval.prepare': RpcMethodSpec<PreparePreapproval, PreapprovalResult>;
  'preapproval.continue': RpcMethodSpec<PreapprovalContinuationRequest, PreapprovalResult>;
  'preapproval.reconcile': RpcMethodSpec<import('../preapproval.js').PreapprovalReconcileRequest, import('../preapproval.js').PreapprovalReconcileResult>;
  'preapproval.select': RpcMethodSpec<PreapprovalSelection, PreapprovalResult>;
  'preapproval.review': RpcMethodSpec<{ proposal_id: string }, PreapprovalReview>;
  'preapproval.decide': RpcMethodSpec<PreapprovalDecisionRequest, PreapprovalDecisionReceipt>;
  'preapproval.get': RpcMethodSpec<{ proposal_id: string }, PreapprovalInspection>;
  'preapproval.list': RpcMethodSpec<PreapprovalListRequest, { proposals: PreapprovalInspection[]; next_cursor: string | null }>;
  'preapproval.revoke': RpcMethodSpec<PreapprovalRevokeRequest, PreapprovalInspection>;
  'preapproval.undo_mail': RpcMethodSpec<{ proposal_id: string }, { draft_id: string }>;
  /** `retired` (D-300): pack views an update stopped shipping that the owner had set up,
   *  waiting for the owner. Absent from a server that predates it. */
  'data_views.list': RpcMethodSpec<void, { views: SavedDataView[]; retired?: SavedDataView[]; create_once?: true }>;
  'data_views.get': RpcMethodSpec<{ id: string }, { view: SavedDataView | null }>;
  'data_views.create': RpcMethodSpec<SavedDataViewCreateRequest, { view: SavedDataView }>;
  'data_views.create_once': RpcMethodSpec<import('../saved-data-views.js').SavedDataViewCreateOnceRequest, import('../saved-data-views.js').SavedDataViewCreation>;
  'data_views.creation.get': RpcMethodSpec<import('../saved-data-views.js').SavedDataViewCreateOnceRequest, { creation: import('../saved-data-views.js').SavedDataViewCreation | null }>;
  'data_views.update': RpcMethodSpec<SavedDataViewUpdateRequest, { view: SavedDataView }>;
  'data_views.rename': RpcMethodSpec<SavedDataViewRenameRequest, { view: SavedDataView }>;
  'data_views.delete': RpcMethodSpec<SavedDataViewDeleteRequest, { deleted: boolean }>;
  /** D-300 — resolve one retired pack view: set up a replacement the same way, keep it as
   *  the owner's own view, or dismiss it. `view` is what carries the setup now. */
  'data_views.retired.resolve': RpcMethodSpec<SavedDataViewRetiredResolveRequest, { view: SavedDataView | null }>;
  // ── D-315 mail facts: the owner's templates ─────────────────────
  //
  // A template decides what is read from the owner's mail (and, later, what an
  // AI pass is shown), so the family is paired-owner only and reserved out of
  // MCP (`mail_fact.` in MCP_RESERVED_RPC_PREFIXES). A definition the validator
  // refuses answers `bad_request` with `details.problems`. Facts themselves are
  // read through `core.mail.fact.get` / `.list`, under the mail grant.
  'mail_fact.template.list': RpcMethodSpec<{ type?: string } | undefined, { templates: MailTemplate[] }>;
  'mail_fact.template.get': RpcMethodSpec<{ template_id: string }, { template: MailTemplate | null }>;
  'mail_fact.template.create': RpcMethodSpec<MailTemplateCreateRequest, { template: MailTemplate }>;
  'mail_fact.template.update': RpcMethodSpec<MailTemplateUpdateRequest, { template: MailTemplate }>;
  /** Deletes the template only: facts already read stay with their email. A
   *  template a recipe brought is refused: it goes with the recipe (§5.2). */
  'mail_fact.template.delete': RpcMethodSpec<{ template_id: string }, { deleted: boolean }>;
  /** §5.2 — "Duplicate to edit": the owner's own copy of a template, never
   *  updated by a recipe. It reads that mail in the original's place (ruling
   *  31), and every recipe setting that held the original holds the copy. */
  'mail_fact.template.duplicate': RpcMethodSpec<{ template_id: string }, { template: MailTemplate }>;
  /** §5.2 — one of the owner's templates as a recipe's `starter`, for the
   *  author's side in Kitchen: what belongs to this server dropped (ids,
   *  health, times), and refused, naming where, if it holds anything of their
   *  mail — their own addresses, a sender they know, an address, a phone
   *  number or a long run of digits (`details.problems`). */
  'mail_fact.template.starter': RpcMethodSpec<{ template_id: string }, { starter: MailTemplateDefinition }>;
  /** The standards pass's per-type switches (ruling 10): every standards type,
   *  on unless the owner switched it off. A switch applies to new mail. */
  'mail_fact.standards.get': RpcMethodSpec<void | undefined, { standards: MailFactStandardsSetting[] }>;
  'mail_fact.standards.set': RpcMethodSpec<MailFactStandardsSetting, MailFactStandardsSetting>;
  /** Data → Received → Mail facts (§6.4): facts with their email, their thing
   *  and the runs their events started, a page of emails at a time. */
  'mail_fact.facts.list': RpcMethodSpec<MailFactRowsQuery | undefined, MailFactRowsPage>;
  /** The mail detail view's two actions (§6): whether the email gave facts,
   *  and whether it is a security notice, on which neither is offered (§9). */
  'mail_fact.email.get': RpcMethodSpec<MailFactEmailRef, MailFactEmailStatus>;
  /** The template editor (§6.1): an email's content, read again from its
   *  provider when it can be, its values to click. Refused on a security
   *  notice (§9). */
  'mail_fact.email.read': RpcMethodSpec<MailFactEmailRef, MailFactEmailContent>;
  /** Preview (§6.2): a template not yet saved, run over its source email and
   *  the newest stored emails that meet its conditions. Stores nothing. */
  'mail_fact.template.preview': RpcMethodSpec<MailTemplatePreviewRequest, MailTemplatePreviewResult>;
  /** Draft with AI (§6.1): one owner-started call on the email chosen, through
   *  the chat's privacy layer. It proposes rules; nothing is saved. */
  'mail_fact.template.draft': RpcMethodSpec<MailTemplateDraftRequest, MailTemplateDraftResult>;
  /** §4.5 — the kinds of email the owner made (the built-in ones are code).
   *  They live on this server only. */
  'mail_fact.type.list': RpcMethodSpec<void | undefined, { types: MailFactTypeSpec[] }>;
  /** Checked on its own and against every other kind's id and name. */
  'mail_fact.type.create': RpcMethodSpec<{ spec: MailFactTypeSpec }, { type: MailFactTypeSpec }>;
  /** Grows only: nothing its facts, templates or triggers name may go. */
  'mail_fact.type.update': RpcMethodSpec<{ spec: MailFactTypeSpec }, { type: MailFactTypeSpec }>;
  /** Refused while a template reads it; its facts and things go with it. */
  'mail_fact.type.delete': RpcMethodSpec<{ type_id: string }, { deleted: boolean }>;
  /** Senders without a template (§6.5): whose mail, over the last 30 days,
   *  no template and no standard read. */
  'mail_fact.senders.list': RpcMethodSpec<{ limit?: number } | undefined, MailFactSendersResult>;
  /** A dismissed sender stays dismissed until shown again. */
  'mail_fact.senders.dismiss': RpcMethodSpec<MailFactSenderDismissal, MailFactSenderDismissal>;
  /** Backfill (§6.3): a template's past mail, read by the same passes. One
   *  job at a time; a second answers `conflict`. */
  'mail_fact.backfill.start': RpcMethodSpec<MailFactBackfillRequest, MailFactBackfillJob>;
  'mail_fact.backfill.get': RpcMethodSpec<void | undefined, MailFactBackfillState>;
  'mail_fact.backfill.cancel': RpcMethodSpec<{ job_id: string }, MailFactBackfillJob>;
  // ── Cache ───────────────────────────────────────────────────────
  //
  // D-103 dropped `cache.invalidate`. TTL + LRU handle expiry; the prior
  // explicit-invalidation design attracted cross-peer security questions
  // that disappeared once instance_id left the cache key, without
  // providing a load-bearing freshness guarantee that TTL doesn't cover.
  'cache.get': RpcMethodSpec<{ key: string }, { entry: CacheEntry | null }>;
  'cache.put': RpcMethodSpec<{ entries: CacheEntry[] }, { accepted: number; skipped: number }>;
  'cache.since': RpcMethodSpec<
    { cursor: number; limit?: number },
    { entries: CacheEntry[]; next_cursor: number | null }
  >;

  // ── Prefs (pair-scoped instance preferences) ────────────────────
  //
  // The extension authors these; the server mirrors per-peer. Both
  // sides read the merged result via `applyPrefsPatch` so unknown
  // keys degrade forward-compatibly. Pair transport only (no cloud,
  // no Pro gate) — each paired extension has its own slot on the
  // server keyed by `instance_id`. See `packages/contracts/src/prefs.ts`
  // for the registry of known keys + defaults.
  'prefs.get': RpcMethodSpec<void, { prefs: InstancePrefs }>;
  'prefs.set': RpcMethodSpec<
    { patch: Partial<InstancePrefs> },
    { prefs: InstancePrefs }
  >;

  // ── Auth ────────────────────────────────────────────────────────
  //
  // Handler presence, not a nullable response, signals "configured".
  // A server without auth deps wired up omits the handler; the
  // dispatcher returns `not_configured` (501) for absent keys. Keep
  // responses non-nullable here so callers don't null-check.
  'auth.state': RpcMethodSpec<void, { state: ServerAuthState }>;
  'auth.init': RpcMethodSpec<
    { password: string },
    { state: ServerAuthState; recoveryKey: string }
  >;
  'auth.unlock': RpcMethodSpec<
    { password?: string; recoveryKey?: string },
    { state: ServerAuthState }
  >;
  'auth.lock': RpcMethodSpec<void, { state: ServerAuthState }>;
  'auth.rotatePassword': RpcMethodSpec<
    { oldPassword: string; newPassword: string },
    { ok: true }
  >;

  // ── Migration ───────────────────────────────────────────────────
  'auth.migrate.prepare': RpcMethodSpec<
    { password: string },
    { recoveryKey: string; bundle: string; verificationId: string; expiresInMs: number }
  >;
  'auth.migrate.commit': RpcMethodSpec<
    { verificationId: string; password: string },
    { state: ServerAuthState; migrated: ServerMigrationResult }
  >;
  'auth.migrate.status': RpcMethodSpec<void, ServerAuthMigrationStatus>;
  'auth.migrate.resume': RpcMethodSpec<
    { password: string; bundle?: string },
    { state: ServerAuthState; migrated: ServerMigrationResult }
  >;

  // ── Schedules ───────────────────────────────────────────────────
  'schedules.ai_calls.get': RpcMethodSpec<{ schedule_id: string }, ScheduleAiCallAllowance>;
  'schedules.ai_calls.set_limit': RpcMethodSpec<
    { schedule_id: string; limit: number | null; expected_limit: number | null },
    ScheduleAiCallAllowance
  >;
  'schedules.local_writes.review': RpcMethodSpec<{ schedule_id: string }, import('../local-automation.js').LocalAutomationReview>;
  'schedules.local_writes.authorize': RpcMethodSpec<{ schedule_id: string; review_id: string }, import('../local-automation.js').LocalAutomationReview>;
  'schedules.local_writes.revoke': RpcMethodSpec<{ schedule_id: string }, { revoked: true }>;
  'schedules.list': RpcMethodSpec<
    { recipe_id?: string }, {
      schedules: ServerSchedule[];
      mailbox_sync_available?: true;
      working_day_schedules_available?: true;
      /** This client can move a repeating schedule to other days or another time (`schedules.timing.preview`, then
       *  `schedules.update`). A server from before it ran a schedule as soon as it was moved. */
      timing_edit_available?: true;
      working_day_calendars?: import('../schedule-working-days.js').WorkingDayCalendar[];
    }
  >;
  'schedules.closure_calendars.review': RpcMethodSpec<
    import('../schedule-working-days.js').WorkingDayCalendarDraft,
    import('../schedule-working-days.js').WorkingDayCalendarReview
  >;
  'schedules.closure_calendars.save': RpcMethodSpec<
    import('../schedule-working-days.js').WorkingDayCalendarDraft & { review_id: string },
    { calendar: import('../schedule-working-days.js').WorkingDayCalendar }
  >;
  'schedules.working_days.preview': RpcMethodSpec<
    import('../schedule-working-days.js').ScheduleWorkingDayPreviewRequest,
    import('../schedule-working-days.js').ScheduleWorkingDayPreview
  >;
  /** A repeating schedule's next runs at other times, worked out as saving them would. */
  'schedules.timing.preview': RpcMethodSpec<
    { schedule_id: string; cron_expression: string }, import('../prompt-schedule.js').PromptSchedulePreview
  >;
  'schedules.create': RpcMethodSpec<
    {
      recipe_id: string;
      publisher_id?: string;
      mode?: 'recurring' | 'one_shot';
      cron_expression?: string;
      run_at?: number;
      enabled?: boolean;
      /** D-319 — the dish this schedule belongs to; it runs with the dish's
       *  settings. Absent ⇒ the recipe's main dish, made (on, with
       *  `config_overlay`) when the recipe has none. */
      dish_id?: string;
      working_day_closed_dates?: string[];
      working_day_calendar?: import('../schedule-working-days.js').WorkingDayCalendarSelection;
      /** D-266 — missed-schedule policy. Absent ⇒ `'auto'`. */
      missed_policy?: MissedSchedulePolicy;
      mailbox_sync?: import('../schedule-mailbox-sync.js').ScheduleMailboxSyncRequirement;
      /** D-319 — only for a schedule that makes its recipe's main dish (no
       *  `dish_id`, no dish yet): that dish's settings. Refused otherwise —
       *  settings belong to the dish. */
      config_overlay?: Record<string, unknown>;
      [k: string]: unknown;
    },
    /** `webhook_doors` — present when the schedule made its recipe's main
     *  dish and that moved a webhook door (D-209). */
    { schedule: ServerSchedule; webhook_doors?: DishWebhookDoorChange[] }
  >;
  'schedules.update': RpcMethodSpec<
    {
      schedule_id: string;
      cron_expression?: unknown;
      /** The times that `cron_expression` replaces. The change is refused if the schedule has others by then. */
      expected_cron_expression?: string;
      enabled?: unknown;
      /** Set explicit closures for a working-day schedule. An empty list clears them. */
      working_day_closed_dates?: string[];
      working_day_calendar?: import('../schedule-working-days.js').WorkingDayCalendarSelection | null;
      /** D-266 — change the missed-schedule policy in place. */
      missed_policy?: unknown;
      /** Clear the requirement with null. Omitting it leaves it as stored. */
      mailbox_sync?: import('../schedule-mailbox-sync.js').ScheduleMailboxSyncRequirement | null;
      /** D-319 — move the schedule to another dish of its recipe. */
      dish_id?: unknown;
    },
    { schedule: ServerSchedule }
  >;
  'schedules.reschedule': RpcMethodSpec<
    { schedule_id: string; run_at: number; expected_revision: string },
    { schedule: ServerSchedule }
  >;
  'schedules.skip.preview': RpcMethodSpec<
    { schedule_id: string },
    import('../schedule-occurrence-skip.js').ScheduleSkipPreview
  >;
  'schedules.skip.change': RpcMethodSpec<
    import('../schedule-occurrence-skip.js').ScheduleSkipChange,
    { schedule: ServerSchedule }
  >;
  'schedules.pause.preview': RpcMethodSpec<
    import('../schedule-pause.js').SchedulePausePreviewRequest, import('../schedule-pause.js').SchedulePausePreview
  >;
  'schedules.pause.change': RpcMethodSpec<
    import('../schedule-pause.js').SchedulePauseChange, { schedule: ServerSchedule }
  >;
  'schedules.delete': RpcMethodSpec<{ schedule_id: string }, { deleted: true }>;
  /** D-266 — the one-per-wake missed-run card, RECOMPUTED on every
   *  call. There is no stored ask behind this: the set of outstanding
   *  misses is fully re-derivable from `last_run_at` + the cron + the
   *  clock, so a durable row could only ever disagree with the world.
   *  Lists only schedules whose owner chose `missed_policy: 'ask'`
   *  and whose miss is stale enough to be worth a question. */
  'schedules.missed': RpcMethodSpec<void, ServerMissedRunReport>;
  /** D-266 — answer the card. `run` fires ONE catch-up per dish (D-319;
   *  the most recent cycle — a brief supersedes a brief) and records the
   *  dish's other waiting schedules as skipped; `skip` records them all
   *  skipped. `recipe_ids` answers every dish of those recipes, `dish_ids`
   *  those dishes; omitting both answers every entry, which is what the
   *  card's [Run them] / [Skip them] buttons send. */
  'schedules.answerMissed': RpcMethodSpec<
    { answer: 'run' | 'skip'; recipe_ids?: string[]; dish_ids?: string[] },
    { ran: string[]; skipped: string[] }
  >;

  // ── Dishes (D-179 P1 — execution instances) ─────────────────────
  /** List standing dishes, optionally filtered by recipe. Ephemeral
   *  (manual-run) dishes never appear — they are audit-row ids only.
   *
   *  D-215 slice 3 — `last_runs` maps `dish_id` → its newest run, for the
   *  list's last-outcome cell. Resolved in ONE audit scan for the whole
   *  page (`latestByDishes`), never per row. A dish that has never run is
   *  ABSENT from the map, not present with nulls. Omitted entirely when
   *  no audit store is wired, so a caller must treat "no map" and "not in
   *  the map" alike: unknown, render "never run". */
  'dishes.list': RpcMethodSpec<
    { recipe_id?: string; review?: import('../dish.js').DishReviewRequest; pack_status?: boolean },
    { dishes: DishListRow[]; first_setup_supported?: true; review?: import('../dish.js').DishReview; last_runs?: Record<string, DishLastRun>; automation_limits?: import('../automation-capability.js').AutomationDeskLimits }
  >;
  /** D-319 — switch a recipe on: a dish with these settings. The recipe's
   *  first dish is its main one. The triggers the recipe declares are made
   *  for it, and switched on with it (`enabled`, default true). */
  'dishes.create': RpcMethodSpec<
    {
      recipe_id: string;
      /** Only from a reviewed first setup in Packs. Refuses any existing dish,
       * changed recipe or changed installation defaults at the write. */
      first_for_hash?: string;
      publisher_id?: string;
      name?: string;
      config_overlay?: Record<string, unknown>;
      enabled?: boolean;
      group_id?: string;
      /** D-320 §3.4 — the dish's choice of connection, by slot; each must be on
       *  the pack's list for it (`connection_choice_invalid`). */
      connections?: Record<string, string>;
      /** D-410 slice 3 — the dish's AI automation (`DishAiAutomation`), only for a recipe that declares D-410
       *  support. Absent: a dish of such a recipe starts switched over, with no model chosen (ruling 15). */
      ai_automation?: unknown;
      [k: string]: unknown;
    },
    /** `webhook_doors` — present when the dish is the recipe's main one and
     *  its settings moved a webhook door (D-209). */
    { dish: Dish; webhook_doors?: DishWebhookDoorChange[] }
  >;
  /** D-319 — what a new dish of this recipe starts from beyond the recipe's
   *  own variable defaults: the template each `mail_template` setting holds
   *  after install (D-315 §5.2 — the recipe's own when it is on, else the
   *  owner's twin that kept it off). */
  'dishes.defaults': RpcMethodSpec<
    { recipe_id: string; first_for_hash?: string },
    { config_overlay: Record<string, unknown>; first_setup_supported?: true }
  >;
  /** D-319 — settings change in place, from the dish's next run; the
   *  triggers narrowed to a template setting follow it. `enabled` switches
   *  every trigger, schedule and timer of the dish — on re-arms any the
   *  server stopped. `main: true` makes it the recipe's main dish. */
  'dishes.update': RpcMethodSpec<
    {
      dish_id: string;
      expected_starts_revision?: string;
      /** A reviewed edit can require the current AI settings still to match its original. */
      expected_playbook?: import('../automation-live.js').VersionGuard;
      expected_ai_automation?: import('../ai-automation.js').DishAiAutomation;
      name?: unknown;
      config_overlay?: unknown;
      enabled?: unknown;
      main?: unknown;
      /** `null` detaches the dish from its group. */
      group_id?: unknown;
      /** D-320 §3.4 — the dish's choice of connection, by slot; replaces the
       *  one it had. `null` or `{}` clears it: the dish takes the default. */
      connections?: unknown;
      /** D-410 slice 3 — replaces the dish's AI automation: switched over or back (its settings kept), its grid,
       *  model, voice, knowledge set and lists. Refused for a recipe that does not declare D-410 support. */
      ai_automation?: unknown;
      /** D-410 ruling 23, step 23b — the entry of the workflow the dish is on its own: `record`, `occurrence`, or
       *  `null` to follow its trigger. */
      workflow_entry?: unknown;
    },
    /** `webhook_doors` — present when the change reached the recipe's MAIN
     *  dish settings (or made this dish main) and moved a webhook door. */
    { dish: Dish; webhook_doors?: DishWebhookDoorChange[] }
  >;
  /** D-402 slice H3c (ruling 14) — "Use this browser instead": every browser setting of the dish that
   *  holds `from` (its own value, else its group's, else the recipe's) is set to `to`, one of the browsers
   *  paired now; nothing else in its settings changes. `moved` names the settings, in key order. Refused
   *  when none holds `from`. */
  'dishes.use_browser': RpcMethodSpec<
    { dish_id: string; from: string; to: string },
    { dish: Dish; moved: string[] }
  >;
  /** D-319 — remove a dish: its triggers, schedules and run-to-run memory
   *  go with it. Removing the main dish makes the oldest remaining one
   *  main. */
  'dishes.delete': RpcMethodSpec<
    { dish_id: string; expected_starts_revision?: string },
    { deleted: true; webhook_doors?: DishWebhookDoorChange[] }
  >;
  /** D-215 slice 5 — one dish's run history, newest first, each run with
   *  the settings it ran with (D-319).
   *
   *  Keyed on `dish_id` ALONE and consulting no dish store, so it keeps
   *  answering for a REMOVED dish. An unknown id is an empty list, never an
   *  error — "this dish has no runs" and "this dish is gone" are both
   *  legitimate answers here and the caller distinguishes them by whether
   *  `dishes.list` still has the row. */
  'dishes.history': RpcMethodSpec<
    { dish_id: string; limit?: number },
    { runs: DishRunRow[] }
  >;
  /** D-432 — where the owner's other automations get in this one's way, said on its steps; or, before a change that
   *  switches one on or changes what it does, what the change would add (D-432 §6). */
  'dishes.conflicts': RpcMethodSpec<
    import('../automation-conflicts.js').DishConflictsRequest,
    import('../automation-conflicts.js').DishConflictsResponse
  >;

  // ── Dish groups (D-179 P3 — workflow containers) ─────────────────
  /** List dish groups with their member dish ids (derived join —
   *  membership lives on the dish row). */
  'dish_groups.list': RpcMethodSpec<
    Record<string, never>,
    { groups: { group: DishGroup; member_dish_ids: string[] }[]; editor_available?: true }
  >;
  'dish_groups.create': RpcMethodSpec<
    {
      name: string;
      config_overlay?: Record<string, unknown>;
      request_id?: string;
      [k: string]: unknown;
    },
    { group: DishGroup }
  >;
  'dish_groups.update': RpcMethodSpec<
    /** D-410 ruling 23, step 23b — `workflow_entry`: `record`, `occurrence`, or `null` to follow the trigger. */
    { group_id: string; name?: unknown; config_overlay?: unknown; workflow_entry?: unknown },
    { group: DishGroup }
  >;
  'dish_groups.editor.get': RpcMethodSpec<{ group_id: string }, import('../dish.js').DishGroupEditorState>;
  'dish_groups.editor.change': RpcMethodSpec<
    import('../dish.js').DishGroupEditorChangeRequest,
    import('../dish.js').DishGroupEditorState & { webhook_doors?: DishWebhookDoorChange[] }
  >;
  /** Delete a group. Member dishes are DETACHED (group_id cleared),
   *  never deleted — the group is a container, not an owner. */
  'dish_groups.delete': RpcMethodSpec<
    { group_id: string },
    { deleted: true; detached_dish_ids: string[] }
  >;

  // ── Auto-run (reactive-substrate slice 1) ───────────────────────
  /** Merged per-recipe auto-run status: the definitional
   *  `recipe.auto_run` roster joined with the user-intent settings
   *  store, the persisted circuit-breaker state, and the live
   *  scheduler roster. Closes the D-115-era gap where the only way to
   *  stop an auto-run recipe was uninstalling its pack — auto-run now
   *  presents the same `enabled` arm/disarm model as event-triggers
   *  and schedules. */
  'auto_run.list': RpcMethodSpec<void, { entries: AutoRunStatusEntry[] }>;
  /** D-319 — switch one dish's auto-run timer. `enabled: true` also clears
   *  a tripped circuit (re-arming a timer the breaker shut off is the same
   *  gesture as un-pausing it) and refreshes the roster so the change takes
   *  effect without restart. A dish's switch (`dishes.update`) writes its
   *  timer too; this is the timer alone.
   *
   *  Naming only a `recipe_id` acts on its MAIN dish, made (on, with
   *  `config_overlay`) when the recipe has none — how the palette's and the
   *  recipe page's Arm keep working. Settings sent for a recipe whose main
   *  dish holds others are refused: settings belong to the dish. A recipe
   *  without `auto_run`, or a dish of another recipe → `not_found`. */
  'auto_run.update': RpcMethodSpec<
    {
      /** Only for a named dish. A changed parent or timer refuses the switch and circuit reset. */
      expected_switch_revision?: string;
      dish_id?: string;
      recipe_id?: string;
      enabled?: boolean;
      config_overlay?: Record<string, unknown>;
    },
    /** `webhook_doors` — present when switching the recipe on made its main
     *  dish and that moved a webhook door (D-209). */
    { entry: AutoRunStatusEntry; webhook_doors?: DishWebhookDoorChange[] }
  >;

  // ── Watches (poll-manager / G6 — reactive-substrate slice 2) ─────
  /** Merged watch-key status: poll demand derived from enabled
   *  `data.connection.api.<vendor>.<entity>.…` trigger rows joined
   *  with the user pause toggle, the persisted poll/baseline state,
   *  the reconciler-deference check, and the live loop roster. The
   *  governance read for "which connection-entity pairs does the
   *  server poll on my behalf, how often, for which recipes".
   *
   *  WatchSource generalization (slice 3) — `sources` carries the PUSH
   *  half: every registered push source (webhook receiver, messenger
   *  inbound, reception arrivals) as a `WatchSourceStatusEntry` row, so
   *  the one governance list answers "what feeds my change bus" across
   *  both archetypes. Empty when no push-source providers registered. */
  'watch.list': RpcMethodSpec<
    void,
    { watches: WatchStatusEntry[]; sources: WatchSourceStatusEntry[] }
  >;
  /** Pause / resume one watch key. `enabled: true` also clears the
   *  consecutive-failure counter (re-arming an error-capped watch is
   *  the same user gesture as un-pausing it) and recomputes the loop
   *  roster so the change takes effect without restart. Unknown
   *  watch key → `not_found`. */
  'watch.update': RpcMethodSpec<
    { watch_key: string; enabled: boolean },
    { entry: WatchStatusEntry }
  >;
  /** Run one watch key's poll immediately (the Run-Now affordance —
   *  same gesture class as housekeeping's per-topic Run Now). Awaits
   *  the poll, then returns the refreshed entry so the caller renders
   *  the new `last_poll_at` / `last_status` without a re-list. Unknown
   *  watch key → `not_found`; a key with no armed loop (paused /
   *  deferred to a reconciler / connection gone) → `conflict` naming
   *  why. A poll already in flight is NOT an error — the call AWAITS
   *  it (that poll IS the requested run) and returns the entry it
   *  produced. */
  'watch.run_now': RpcMethodSpec<
    { watch_key: string },
    { entry: WatchStatusEntry }
  >;

  // ── Server LLM config (instance-scoped, independent of extension) ──
  /** Manage encrypted AI accounts shared by model slots and pool entries. */
  'collection.connection.aiAccount': RpcMethodSpec<
    import('../ai-connections.js').AiAccountRequest, import('../ai-connections.js').AiAccountResult
  >;
  /** Read the paired server's LLM config. Requires unlocked server. */
  'server.getLLMConfig': RpcMethodSpec<void, {
    config: ServerLLMConfig;
    /** Features a client can offer with this server's model configuration. */
    supports?: {
      /** `slot_1` / `slot_2` keep a free-text `provider_name` beside the
       *  protocol in `provider`. */
      slot_provider_name?: boolean;
      ai_accounts?: boolean;
      schedule_impact?: boolean;
      /** A free-pool entry can be edited and tested as a draft:
       *  `server.upsertFreePoolEntry` keeps the stored key when a draft leaves
       *  it blank (provider and base_url unchanged), and
       *  `server.probeLlmSource` tests a pool draft that is not saved yet.
       *  An older server wrote a blank key as the key, and answered a new
       *  entry's test with "no free-pool entry". */
      pool_entry_drafts?: boolean;
      /** The Mail composer can pin a draft to a configured slot. */
      mail_compose_model_slots?: boolean;
    };
  }>;
  /** Replace the paired server's LLM config atomically. Kept for bulk /
   *  import; per-edit surfaces use the field-level rpcs below so two
   *  surfaces editing different slots don't clobber (last-write-wins). */
  'server.setLLMConfig': RpcMethodSpec<{ config: ServerLLMConfig }, { ok: true }>;
  /** D-174 R28 — field-level write: replace ONE BYOK slot (or clear it
   *  with `null`), leaving the other slot + the free pool untouched. */
  'server.setLLMSlot': RpcMethodSpec<
    { slot_key: 'slot_1' | 'slot_2'; slot: ServerLLMSlot | null },
    { ok: true }
  >;
  /** D-174 R28 Slice C — field-level write: replace the dedicated
   *  embeddings slot (or clear it with `null`), leaving slot_1 / slot_2 +
   *  the free pool untouched. The embeddings slot is a recipe/housekeeping
   *  source only — never a chat model-select option, so it has no slot_key
   *  arg (there is exactly one). */
  'server.setEmbeddingsSlot': RpcMethodSpec<
    { slot: ServerLLMSlot | null },
    { ok: true }
  >;
  /** D-262 § B1 — field-level write: replace the dedicated transcription slot
   *  (or clear it with `null`). Same shape and same reasoning as the embeddings
   *  slot above — exactly one, never a chat model-select option, so no
   *  `slot_key` arg. Its `model` carries the TRANSCRIPTION model. */
  'server.setTranscriptionSlot': RpcMethodSpec<
    { slot: ServerLLMSlot | null },
    { ok: true }
  >;
  /** D-262 § B6 — the owner's spoken language (ISO-639-1). `null` clears back
   *  to auto-detect. ⛔ Auto-detect is a MEANINGFUL state and the default;
   *  nothing may default this from a locale, because a pinned language makes
   *  the provider render speech INTO it rather than merely hinting. */
  'server.setTranscriptionLanguage': RpcMethodSpec<
    { language: string | null },
    { ok: true }
  >;
  /** D-262 § B12.3 — the daily transcription cap, counted in REQUESTS.
   *
   *  ⛔ Requests rather than seconds or tokens, and the name says which: the
   *  multipart endpoints report a duration only in their verbose response
   *  format and Gemini reports none, so a seconds cap would silently stop
   *  counting for one provider and read as generous when it was blind.
   *  `null` clears to unlimited, matching `daily_budget_tokens`.
   *
   *  ⚠ Enforcement is PROCESS-LIFETIME. The `QuotaTracker` is built unseeded
   *  and nothing persists its snapshot, so this cap — like every existing
   *  `daily_budget_tokens` — resets when the server restarts. Persisting quota
   *  is its own decision and would change chat budgets too. */
  'server.setTranscriptionDailyRequests': RpcMethodSpec<
    { limit: number | null },
    { ok: true }
  >;
  /** D-262 follow-on — what each configured source has spent today, against
   *  the cap that applies to it. Read-only; owner-only (the whole `server.`
   *  prefix is local-UI). */
  'server.getLLMUsage': RpcMethodSpec<void, ServerLlmUsageResponse>;
  /** D-174 R28 — field-level write: add or replace ONE free-pool entry
   *  (matched by `id`), via server-side read-modify-write over the pool
   *  blob so concurrent single-entry edits don't clobber.
   *
   *  `id` must not be blank: Remove and Disable address an entry by it. A
   *  blank `api_key` keeps the stored key only for an existing entry whose
   *  provider and base_url are unchanged, and is refused otherwise — see
   *  `supports.pool_entry_drafts` on `server.getLLMConfig`. */
  'server.upsertFreePoolEntry': RpcMethodSpec<
    { entry: ServerLLMPoolEntry },
    { ok: true }
  >;
  /** D-174 R28 — field-level write: remove ONE free-pool entry by `id`.
   *  `removed` is false when no entry matched. */
  'server.removeFreePoolEntry': RpcMethodSpec<
    { id: string },
    { ok: true; removed: boolean }
  >;
  /** D-174 R28 — field-level write: enable/disable ONE free-pool entry
   *  by `id` WITHOUT resending its (redacted) api_key. `found` is false
   *  when no entry matched. */
  'server.setFreePoolEntryEnabled': RpcMethodSpec<
    { id: string; enabled: boolean },
    { ok: true; found: boolean }
  >;
  /** Lever-2 per-slot — field-level write: set ONE LLM source's chat catalog
   *  delivery mode (`full` | `index` | `lean-core`), or `null` to clear just
   *  that source's override (falling back to the smart default / env-global /
   *  `full`). Server-side read-modify-write over the persisted `catalog_modes`
   *  map so it never clobbers the other sources — the field-level counterpart to
   *  the whole-blob `setLLMConfig` (which also carries `catalog_modes` for
   *  import). The chat orchestrator reads the map LIVE, so a write routes the
   *  next turn without a restart. */
  'server.setChatCatalogMode': RpcMethodSpec<
    { source_id: ChatModelSourceId; mode: ChatCatalogDeliveryMode | null },
    { ok: true }
  >;

  // ── Owner-authored system prompts ──────────────────────────────
  /** Read every surface's prompt state — the effective prompt + role AND the
   *  built-in default, so the editor can pre-fill with real text and offer a
   *  reset. */
  'server.getLlmPrompts': RpcMethodSpec<void, { prompts: ServerLlmPrompt[] }>;
  /** Write one surface's ROLE + INSTRUCTIONS (block 1), its wire role, and —
   *  on the gateway — the caller-system-message policy.
   *
   *  `null` on any field CLEARS it: that is the reset-to-default, and it
   *  restores the built-in byte-for-byte (the stored row simply stops existing;
   *  absence IS how the default is expressed). Read live by the chat
   *  orchestrator + the gateway handler, so a save takes effect on the next
   *  turn without a restart.
   *
   *  ⚠ `role_instructions` is block 1 ONLY. Recued's core + feature text are
   *  composed around it and are not writable through this rpc, or any rpc. */
  // ── Test connection ────────────────────────────────────────────
  /** Send ONE minimal completion to a configured source and report what came
   *  back: credential valid, endpoint reachable, model present — and, when it
   *  succeeds, the two capability facts nothing else verifies
   *  (`supports_json` is owner-DECLARED and defaults on; the `system` wire role
   *  is detected at runtime but never surfaced).
   *
   *  `slot` omitted probes what is SAVED. `slot` present probes a DRAFT before
   *  the owner commits it — the server resolves a blank `api_key` against the
   *  stored one using the same rule as `server.setLLMSlot`, including its
   *  "changed provider/base_url drops the key" guard. Without that, testing an
   *  unsaved edit would quietly test the old endpoint with the new key.
   *
   *  ⚠ Costs a real request against the owner's credential, so it is
   *  button-driven only, never automatic on save, and its usage is metered like
   *  any other call. */
  'server.probeLlmSource': RpcMethodSpec<
    {
      /** WHAT to probe. The handler decides HOW: `embeddings_slot` is a
       *  different provider call (`embed`, its own adapter registry, no chat
       *  capability questions), not the chat probe pointed elsewhere. */
      target:
        | { kind: 'slot'; slot_key: 'slot_1' | 'slot_2' | 'embeddings_slot' | 'transcription_slot' }
        | { kind: 'pool_entry'; entry_id: string };
      /** Omit to probe what is SAVED; provide to probe an unsaved draft.
       *
       *  A pool row's own Test omits it. The pool's add / edit form sends one,
       *  and for an entry not saved yet (`entry_id` names none) the draft is
       *  the whole source, key included — on a server that says
       *  `supports.pool_entry_drafts`; an older one answers "no free-pool
       *  entry" whatever the draft says. */
      draft?: {
        provider: string;
        model: string;
        ai_connection_id?: string;
        thinking?: 'on' | 'off';
        api_key?: string;
        base_url?: string;
        supports_json?: boolean;
      } | null;
    },
    ServerLlmProbeResult
  >;
  'server.setLlmPrompt': RpcMethodSpec<
    {
      surface: ServerLlmPromptSurface;
      role_instructions: string | null;
      role: ServerLlmMessageRole | null;
      /** llm_gateway only; ignored on `chat`. */
      caller_system_policy?: ServerLlmCallerSystemPolicy | null;
    },
    { ok: true }
  >;

  // ── Schema-driven server config (scalar settings) ──────────────
  /** Fetch the paired server's scalar config as a flat schema list.
   *  Lets a generic schema-driven renderer handle the long tail of
   *  simple settings (budgets, flags, enums) without per-field UI code
   *  on the extension side. Rich surfaces (LLM pool editor, schedules)
   *  keep their bespoke components. */
  'server.getConfigSchema': RpcMethodSpec<void, { schema: ServerConfigField[] }>;
  /** Apply a single field update. The server looks up the key in the
   *  schema registry and dispatches to the right underlying store. */
  'server.setConfigField': RpcMethodSpec<
    { key: string; value: ServerConfigValue },
    { ok: true }
  >;

  /** D-196 S2 + D-200 Slice 6 — Settings -> Seller cockpit read model.
   *  Owner-only via the paired `server.*` channel; returns access-row metadata,
   *  readiness, aggregate counts, and core-owned outcome offers. Provider
   *  secrets and LLM slot credentials stay on their owning settings surfaces. */
  'server.seller.getOverview': RpcMethodSpec<void, SellerOverview>;
  /** D-207 order-is-the-lifecycle — owner-only list over `core.seller.order`
   *  rows, most-recent-first. The Settings → Seller Orders view groups the flat
   *  result by `sellerOrderBucket(phase)`; `truncated` flags the server clamp so
   *  the owner is never shown a silently capped list. Read-only: order lifecycle
   *  writes stay on the specialized order ops, never this rpc. */
  'server.seller.listOrders': RpcMethodSpec<
    SellerListOrdersRequest,
    SellerListOrdersResponse
  >;
  /** D-200 Slice 6e — owner-only, optimistic offer-state transition. Recipe
   *  operations remain ensure/get/list and cannot activate, pause, or archive. */
  'server.seller.transitionOfferState': RpcMethodSpec<
    SellerOfferStateTransitionRequest,
    SellerOfferStateTransitionResponse
  >;
  /** D-207 ruling (C) — owner-only, optimistic: set, change or remove the offer's
   *  pre-created hosted-checkout link. That link is the only way a public selling
   *  form can take payment, so it is set on the owner's own surface and never by a
   *  recipe (`core.seller.offer.ensure` does not accept it). */
  'server.seller.setOfferCheckoutUrl': RpcMethodSpec<
    SellerOfferCheckoutUrlUpdateRequest,
    SellerOfferCheckoutUrlUpdateResponse
  >;
  /** D-196 S2 — owner-authored seller settings update. Stores grace, sender,
   *  status-policy, and email-policy knobs, returning the refreshed overview. */
  'server.seller.updateSettings': RpcMethodSpec<
    SellerSettingsUpdateRequest,
    SellerSettingsUpdateResponse
  >;
  /** D-196 §4.9 / I-7 — the owner-only, one-time route-rights acknowledgment
   *  recorded at the monetization boundary. A PAID (seller-customer)
   *  `llm_gateway` chat turn fails closed until this is on record; free/standing
   *  turns and `/v1/models` discovery are never gated. The server stamps the
   *  timestamp + current terms version and returns the refreshed overview. */
  'server.seller.acknowledgeLlmGatewayPaid': RpcMethodSpec<
    SellerAcknowledgeLlmGatewayPaidRequest,
    SellerAcknowledgeLlmGatewayPaidResponse
  >;
  /** D-196 S2 — owner-authored manual tier creation/update. This intentionally
   *  does not accept a lifecycle source; the server stamps `manual` so provider
   *  sync jobs cannot be spoofed through the local UI RPC. */
  'server.seller.upsertManualTier': RpcMethodSpec<
    SellerManualTierUpsertRequest,
    SellerManualTierUpsertResponse
  >;
  /** D-250 § D — set a tier's usage policy, whatever minted the tier.
   *
   *  ⛔ THE ONLY PATH THAT REACHES A SYNCED TIER. `upsertManualTier` stamps
   *  `manual`, and the store's tier upsert refuses when a stored tier's source
   *  differs — so a Stripe-minted tier had no way to be limited at all, and an
   *  absent policy is UNLIMITED. Deliberately narrow: it touches the policy and
   *  nothing else, so identity stays owned by the sync. Validated server-side
   *  against every usage kind before it is written, because a malformed policy
   *  fails CLOSED and would lock out a paying customer. */
  'server.seller.setTierUsagePolicy': RpcMethodSpec<
    SellerTierUsagePolicyRequest,
    SellerTierUsagePolicyResponse
  >;
  /** D-196 1d Phase 2 — owner one-click pass-tier seed. Mints a zero-grant
   *  `customer_template` shell for the door and binds a fresh `manual` tier to
   *  it in one call (the three-axis pass: time / llm-limit / tool-limit), so the
   *  owner never hand-authors a template and pastes its id. Stamps `manual`
   *  server-side and refuses a lifecycle source / template id, same anti-spoof
   *  posture as `upsertManualTier`. The owner authors the template's grants in
   *  #contracts afterward (I-1). */
  'server.seller.createPassTier': RpcMethodSpec<
    SellerCreatePassTierRequest,
    SellerCreatePassTierResponse
  >;
  /** D-196 S2 — owner-authored manual customer issue/extend. The request is
   *  deliberately manual-only; provider subscription ids and lifecycle sources
   *  are not accepted through this local UI RPC. */
  'server.seller.issueManualCustomer': RpcMethodSpec<
    SellerManualCustomerIssueRequest,
    SellerManualCustomerIssueResponse
  >;
  /** D-196 S2 — owner-authored manual customer renewal/update without issuing
   *  another token. The server stamps `manual` and accepts either customer_id
   *  or source-qualified coordinates as the target. */
  'server.seller.extendManualCustomer': RpcMethodSpec<
    SellerManualCustomerExtendRequest,
    SellerManualCustomerExtendResponse
  >;
  /** D-196 S2 — owner-authored manual customer tier swap. Reuses the existing
   *  customer contract/token identity while restamping contract permissions
   *  from the selected manual tier template. */
  'server.seller.swapManualCustomerTier': RpcMethodSpec<
    SellerManualCustomerSwapTierRequest,
    SellerManualCustomerSwapTierResponse
  >;
  /** D-196 S2 — owner-authored manual customer closure. Revokes the customer
   *  contract and inbound token through the lifecycle substrate. */
  'server.seller.closeManualCustomer': RpcMethodSpec<
    SellerManualCustomerCloseRequest,
    SellerManualCustomerCloseResponse
  >;
  /** D-196 S2 — owner-authored manual customer token reissue. Preserves the
   *  customer contract/tier row and replaces the bound inbound token with a
   *  fresh bearer for claim redelivery or suspected leaks. */
  'server.seller.reissueManualCustomerToken': RpcMethodSpec<
    SellerManualCustomerReissueTokenRequest,
    SellerManualCustomerReissueTokenResponse
  >;
  /** D-196 S2 — owner-authored manual tier bulk-adjust. Restamps selected or
   *  all open manual customer contracts on the tier from the current tier
   *  template; closed customers are reported but not reopened. */
  'server.seller.bulkAdjustManualTierCustomers': RpcMethodSpec<
    SellerManualTierBulkAdjustRequest,
    SellerManualTierBulkAdjustResponse
  >;
  /** D-309 — re-apply a manual package to its customers: its permissions, its
   *  length, or both, to everyone still active, to everyone nobody changed by
   *  hand, or to the ones picked. `preview` writes nothing. */
  'server.seller.reapplyManualTier': RpcMethodSpec<
    SellerManualTierReapplyRequest,
    SellerManualTierReapplyResponse
  >;
  /** D-196 S4 — owner-clicked Stripe feature bootstrap. Reads the complete
   *  provider feature set through the gated Stripe catalog operation, creates
   *  missing zero-grant template/tier shells, and orphan-flags missing tiers. */
  'server.seller.synchronizeStripeEntitlements': RpcMethodSpec<
    SellerStripeSynchronizeRequest,
    SellerStripeSynchronizeResponse
  >;
  /** D-196 consolidation (2026-09-03) — the ONE owner-clicked tier seed for
   *  every provider: reads the provider's tier identities (Stripe entitlement
   *  features, Paddle / Lemon Squeezy products) through its bounded seller
   *  catalog's gated read, mints one zero-grant template/tier shell per
   *  identity, and orphan-flags tiers whose identity is gone.
   *  `synchronizeStripeEntitlements` above stays as the Stripe-only alias
   *  older webclients call. A NEW method rather than a `provider` field on
   *  that alias: an older server rejects an unknown method outright, where an
   *  ignored field would have minted Stripe tiers for a Paddle request. */
  'server.seller.importProviderTiers': RpcMethodSpec<
    SellerProviderImportRequest,
    SellerProviderImportResponse
  >;
  'server.seller.synchronizeProviderTiers': RpcMethodSpec<
    SellerProviderTierSynchronizeRequest,
    SellerProviderTierSynchronizeResponse
  >;

  /** D-169 P1 — rich server status snapshot, sourced by the bridge's
   *  side panel section #1 (N.5) on mount + periodic refresh. The
   *  webclient server dashboard adopts the same rpc when it ships
   *  (O-7). Per-pair only; namespace `system.` is in
   *  `MCP_RESERVED_RPC_PREFIXES` — MCP-channel agents don't need to
   *  read host status. */
  'system.status': RpcMethodSpec<void, { status: ServerSystemStatus }>;

  /** D-169 P2 — recent recipe executions for the bridge side panel
   *  section #2 (N.5 #2), fetched on mount + reconnect. A thin read over
   *  the D-120 audit log (`AuditLogStore.listRecent`), projected to
   *  `ServerRecentExecution`. `limit` is server-clamped. Local-UI /
   *  local-bridge only — omitted from `MCP_TOOL_CATALOG`, the same
   *  posture as `system.status` (host-activity reads don't cross to
   *  MCP-channel agents).
   *
   *  D-161 P3 — `origin_actors` selects the actor lane(s). Omitted →
   *  the feed foregrounds the gold-path lane (`user_self`+`system`,
   *  `TIMELINE_DEFAULT_ORIGIN_ACTORS`); pass `['contracted_user']` /
   *  `['anonymous']` to reach the agents / reception lanes. Outside-actor
   *  rows are filtered from the default view, never dropped (I-7). */
  'execution.recent': RpcMethodSpec<
    { limit?: number; origin_actors?: ReadonlyArray<Actor> },
    { executions: ServerRecentExecution[] }
  >;
  /** D-174 Runs/Audit feed for the webclient `#runs` route. Filterable
   *  and cursor-paginated over the audit log; projects rows without
   *  `config_snapshot` or raw source token ids. Local-UI / paired-client
   *  only, omitted from the MCP tool catalog. */
  'execution.list': RpcMethodSpec<
    ExecutionListQuery,
    ExecutionListResponse
  >;
  /** Paired-client search of run identifiers and recipe names. Never searches
   * inputs, outputs, configuration, error details, or source credentials. */
  'execution.search': RpcMethodSpec<import('../execution-rpc.js').ExecutionSearchRequest, import('../execution-rpc.js').ExecutionSearchResponse>;
  /** D-174 Runs/Audit detail for one `run_id`. Joins the audit row,
   *  provenance links, redacted checkpoint approvals, run errors, and
   *  the Tier-1 gateway honest-degrade marker. Local-UI / paired-client
   *  only, omitted from the MCP tool catalog. */
  'execution.get': RpcMethodSpec<
    ExecutionGetRequest,
    ExecutionGetResponse
  >;
  /** D-410 ruling 22, step 3a — who let a chain's held actions through, oldest first: a run's, or a held call's by its
   *  hold id. Local-UI / paired-client only. */
  'execution.decisions.get': RpcMethodSpec<{ run_id: string }, { decisions: import('../run-decisions.js').RunDecision[] }>;
  /** D-410 ruling 22, step 3c — Automation's Done: the chains that finished in the seven days before `before` (now
   *  when absent), newest first, each with who let its held actions through. Local-UI / paired-client only. */
  'execution.done.list': RpcMethodSpec<{ before?: number }, import('../run-decisions.js').DonePage>;
  /** D-410 ruling 23, step 23c — Needs you's stalled workflows, due now (§20.2), with the owner's quiet period.
   *  Local-UI / paired-client only. */
  'execution.workflows.stalled': RpcMethodSpec<
    Record<string, never>,
    { workflows: import('../workflows.js').StalledWorkflow[]; quiet_after_hours: number }
  >;
  /** D-410 ruling 23, step 23c — the owner's Close of a stalled workflow: it ends, and its record's next event opens it
   *  again. Refused (`conflict`) for one not stalled. Local-UI / paired-client only. */
  'execution.workflows.close': RpcMethodSpec<{ workflow_id: string }, { workflow: import('../workflows.js').Workflow }>;
  /** D-410 ruling 23, step 23d — replay a branch of a record's workflow from what it was given ("Use this version",
   *  §20.5): its automation runs again on its own event, a new branch of the same workflow, which replaces what waits
   *  at that step. Refused (`conflict`) for a workflow with no record, a branch with nothing kept, or a record gone.
   *  Local-UI / paired-client only. */
  'execution.workflows.replay': RpcMethodSpec<{ workflow_id: string; branch_id: string }, { run_id: string }>;
  /** D-410 ruling 23, step 23e — a workflow's own page: its record, state and branches, each knot with its exit, whether
   *  it is held and who decided. `null` for one not kept. Local-UI / paired-client only. */
  'execution.workflows.get': RpcMethodSpec<{ workflow_id: string }, { workflow: import('../workflows.js').WorkflowView | null }>;
  /** D-410 ruling 23, step 23e — the records' workflows not ended (moving, waiting, stalled), the newest first.
   *  Local-UI / paired-client only. */
  'execution.workflows.list': RpcMethodSpec<Record<string, never>, { workflows: import('../workflows.js').WorkflowSummary[] }>;
  /** Keep or release a finished run in the paired owner's audit history. */
  'execution.keep': RpcMethodSpec<import('../execution-rpc.js').ExecutionKeepRequest, import('../execution-rpc.js').ExecutionKeepResponse>;
  /** Paired owner only. Creates a fresh decision for an expired recipe hold. */
  'execution.approval.request_again': RpcMethodSpec<
    { run_id: string },
    { run_id: string; ask_id?: string }
  >;
  /** Reads compatible inputs from an owner run refused before execution. */
  'execution.retry.prepare': RpcMethodSpec<ExecutionGetRequest, ExecutionPrepareRetryResponse>;
  /** Owner-only durable receipt for one checkpointed gated operation. */
  'execution.action.get': RpcMethodSpec<
    import('../gated-action.js').GatedActionGetRequest,
    import('../gated-action.js').GatedActionGetResponse
  >;
  /** Owner-only recent receipt list plus stable approval-group aggregates. */
  'execution.action.list': RpcMethodSpec<
    import('../gated-action.js').GatedActionListRequest,
    import('../gated-action.js').GatedActionListResponse
  >;
  /** D-181 slice 4 — the live active-list snapshot (running runs + queued
   *  heavy calls + detached jobs + per-lane occupancy). Distinct from the
   *  D-174 `execution.list` audit feed: this reads the in-flight registry,
   *  not the audit log. Owner-only, session-scoped, reserved out of MCP
   *  (machine consumers don't drive execution control — D-181 §8/§13). */
  'execution.active': RpcMethodSpec<
    ExecutionActiveRequest,
    ExecutionActiveResponse
  >;
  /** Owner acknowledgement only. Never retries or resumes the recorded call. */
  'execution.tool_call.dismiss': RpcMethodSpec<
    { session_id: string; message_id: string },
    { dismissed: boolean }
  >;
  /** D-181 slice 4 — kill a *running* heavy op (SIGKILL a `service`
   *  subprocess / abandon an external-io await). The run terminates in the
   *  `killed` state. Owner-only; re-checks the bridge-approval gate
   *  server-side when the caller is a bridge (fail-closed). Reserved out of
   *  MCP. */
  'execution.kill': RpcMethodSpec<
    ExecutionKillRequest,
    ExecutionKillResponse
  >;
  /** D-181 slice 4 — cancel a *queued* heavy call before it dispatches
   *  (`cancelled_before_dispatch` — the single queue record, §7d). Owner-
   *  only; bridge-approval gated. Reserved out of MCP. */
  'execution.cancel': RpcMethodSpec<
    ExecutionCancelRequest,
    ExecutionCancelResponse
  >;
  /** D-181 slice 4 — promote a queued heavy call to its lane's head (ahead
   *  of a long-running blocker). Touches only the in-memory queue; no run
   *  trail. Owner-only; bridge-approval gated. Reserved out of MCP. */
  'execution.promote': RpcMethodSpec<
    ExecutionPromoteRequest,
    ExecutionPromoteResponse
  >;
  /** D-172 resumable uploads — webclient control plane (the chunk BYTES travel
   *  the dedicated binary `/ws/upload` socket, never rpc). `upload.create`
   *  opens a scratch session bound to (filename, declared_size) + returns the
   *  256-bit `upload_id` capability; the core's disk caps gate it. `scope_key`
   *  is resolved server-side from `ctx.token_instance_id` — never client-set.
   *  Owner-only; reserved out of MCP (`upload.` in MCP_RESERVED_RPC_PREFIXES). */
  'upload.create': RpcMethodSpec<UploadCreateRpcRequest, UploadCreateRpcResponse>;
  /** D-172 — resume probe: returns the persisted offset IFF (filename,
   *  declared_size[, fingerprint]) still match the session, else a fresh-create
   *  signal (`not_found` / `expired` / `file_mismatch`). */
  'upload.probe': RpcMethodSpec<UploadProbeRpcRequest, UploadProbeRpcResponse>;
  /** D-172 — finalize once `offset === declared_size`: streams the scratch into
   *  the CAS + ingests `data.file.received` (`origin: 'webclient_upload'`),
   *  returning the durable `record_id`. Idempotent on the content hash. */
  'upload.finalize': RpcMethodSpec<UploadFinalizeRpcRequest, UploadFinalizeRpcResponse>;
  /** D-172 — explicit cancel (best-effort reap of row + scratch); a crashed
   *  client falls back to the TTL sweeper. */
  'upload.delete': RpcMethodSpec<UploadDeleteRpcRequest, UploadDeleteRpcResponse>;
  /** D-169 P2 — recent fired notifications for the bridge side panel
   *  section #3 (N.5 #3). A thin read over the `notification_fired`
   *  activity rows (`AuditLogStore.listActivities`), projected to
   *  `ServerRecentNotification`. `limit` is server-clamped. Local-UI only
   *  by `MCP_TOOL_CATALOG` omission. */
  'notification.recent': RpcMethodSpec<
    { limit?: number },
    { notifications: ServerRecentNotification[] }
  >;
  /** D-169 P2 — currently-open asks for the bridge side panel section #4
   *  (N.5 #4). A thin read over the D-158 ask store
   *  (`AskStore.listByStatus('open')`), projected to `ServerPendingAsk`.
   *  Local-UI only by `MCP_TOOL_CATALOG` omission. */
  'notification.pending_asks': RpcMethodSpec<
    void,
    { asks: ServerPendingAsk[] }
  >;
  /** D-169 P2 Slice 3 — submit an answer to an open D-158 `ask` from a
   *  client's interactive approval card (the bridge side panel; the
   *  webclient in a Slice-3b follow-on). Funnels into the notification
   *  block's `submitAnswer` — first-answer-wins dedup across every surface
   *  (D-158 I-6). The answer is recorded `via: 'ui'` (the interactive
   *  inbound path; the first-class `bridge` channel is `notify-only`, with
   *  no inbound-reply path). The block's `submitAnswer` is a silent no-op
   *  on an unknown / already-answered ask or an option the ask never
   *  offered, so the rpc always resolves `{ ok: true }` (acknowledges
   *  receipt; the card converges via the `notification.ask_closed` bus
   *  frame + the next history re-fetch). Local-UI / local-bridge only —
   *  omitted from `MCP_TOOL_CATALOG`, the same posture as the sibling
   *  historical-view reads.
   *
   *  D-177 N.10 (2026-12-27) — `changed_nothing`: words for whoever answered, when the request had closed with no
   *  answer, as when a newer approval took its place while they pressed. Absent when the answer counted, when another
   *  one had come first, and from an older server. */
  'notification.submitAnswer': RpcMethodSpec<
    {
      ask_id: string;
      option_id: string;
      /** D-234 § 234.4e — the written reason, when the ask invited one
       *  (`PendingAsk.note_prompt`). DROPPED by the block for an ask that did
       *  not, and REQUIRED — the reply no-ops without it — when the prompt says
       *  `'required'`. Capped at `ASK_NOTE_MAX` on entry. */
      note?: string;
    },
    { ok: true; changed_nothing?: string }
  >;
  /** D-335 slice Z — the owner gives the secret a browser step waits for, from the card of its ask
   *  (`ServerPendingAsk.secret_prompt`). The value goes to the waiting step and on to the Browser
   *  Bridge in that step's command, and is kept nowhere else: not in the ask, the run, an audit row
   *  or a log. With `remember` (a password or a PIN only), it is also saved, sealed, for that field
   *  on that site. `given: false` when no step waits on the ask any longer (it stopped, or its five
   *  minutes ran out). Local-UI only, as `notification.submitAnswer` is: an AI never gives one. */
  'notification.giveSecret': RpcMethodSpec<
    { ask_id: string; value: string; remember?: boolean },
    { given: boolean }
  >;
  /** "Show hidden values" on an approval's card: its rows once more, a password or a key in them as it is. For this answer alone:
   *  no ask, run, audit row or log keeps it, and no message says it. Null when nothing can be shown of it any longer.
   *  Local-UI only, as `notification.giveSecret` is: an AI never asks for it. */
  'notification.askHiddenValues': RpcMethodSpec<{ ask_id: string }, { details: readonly ServerPendingAskDetail[] | null }>;

  // ── Paired-device fleet (for the "new device or replace" UX) ──
  /** List every device (ext instance) ever paired with this server for
   *  the caller's account. Rows include revoked history so the picker
   *  can show "retired" devices separately. `connected` is the live
   *  status from the in-RAM ws roster — durable + live joined here so
   *  the caller doesn't have to correlate two RPCs. */
  'pair.list': RpcMethodSpec<void, { devices: ServerPairedDevice[] }>;
  /** D-402 slice H2b — the owner's paired browsers, for a recipe's browser setting: each by its lasting
   *  id (the paired instance, which a credential rotation keeps), the name routing uses (the owner's,
   *  told apart from another of the same name), and whether it is connected. Empty for a caller the
   *  server cannot name as its owner. */
  'pair.browsers': RpcMethodSpec<void, { browsers: Array<{ browser_id: string; name: string; online: boolean }> }>;
  /** Revoke a device from the account. Closes any active ws with the
   *  `instance_revoked` code so the device can self-cleanup, and
   *  marks the durable row revoked so re-pair requires user action. */
  'pair.revoke': RpcMethodSpec<{ instance_id: string }, { ok: true }>;
  /** The owner's name for a device, replacing the browser-and-system label
   *  it paired with: two browsers of one kind otherwise read the same in
   *  Devices, and the wrong one gets revoked. Trimmed, 1–64 characters.
   *  Refused (`not_found`) for an unknown or revoked device. */
  'pair.rename': RpcMethodSpec<
    { instance_id: string; display_name: string },
    { ok: true; display_name: string }
  >;
  /** Enroll-or-verify the realm's recovery-key check. First call
   *  on a fresh server stores a check derived from `recoveryKey`;
   *  every subsequent call must supply the same key (server verifies
   *  by trying to decrypt the stored check + match the sentinel).
   *
   *  Outcomes:
   *    - `enrolled` — first time; the realm is now bound to this key.
   *    - `verified` — prior check existed, supplied key matched.
   *  Failures throw `RpcError` with code:
   *    - `invalid` — supplied string isn't a valid 24-word mnemonic
   *      (BIP39 checksum failed).
   *    - `mismatch` — prior check exists, supplied key didn't match.
   *
   *  The recovery key crosses the wire transiently; the server
   *  derives + stores a sealed check, never the key itself. */
  'pair.registerRecoveryKey': RpcMethodSpec<
    { recoveryKey: string },
    { outcome: 'enrolled' | 'verified' }
  >;

  // ── Bridge capability profile ───────────────────────────────────
  /** D-169 P0 — bridge re-pushes its `BridgeCapabilityProfile` to the
   *  server (closes TR-17). Slice 4's multi-bridge dispatcher pre-filters
   *  on each connected bridge's most-recent `granted_origins`; without a
   *  push on permission change, a bridge that just gained a Chrome host
   *  permission would stay ineligible until the user re-paired. The
   *  bridge invokes this on every (re)connect AND on every
   *  `chrome.permissions.onAdded` / `onRemoved` event, rebuilding the
   *  profile from `chrome.permissions.getAll()` so the canonical state
   *  carries (not deltas — Chrome can fire add+remove in close sequence
   *  during a grant replacement). Reserved for the bridge identity by
   *  construction: the server reads the caller's `client_token_id` from
   *  the authenticated WS context and stamps that as the registry key —
   *  the payload doesn't carry a target id, so a compromised MCP-channel
   *  agent (kept out by `bridge.` reserved-prefix gate) couldn't spoof
   *  another bridge's profile even if the rpc were exposed. */
  'bridge.capabilityProfile.push': RpcMethodSpec<
    { profile: BridgeCapabilityProfile },
    { ok: true }
  >;
  'bridge.noteClip.stage': RpcMethodSpec<BridgeNoteClip, { id: string }>;
  'bridge.noteClip.take': RpcMethodSpec<{ id: string }, { clip: BridgeNoteClip }>;

  // ── Recipe execution ────────────────────────────────────────────
  /** D-116 — Kitchen "Test trigger" pair-rpc. Runs a single trigger-
   *  phase step against live server-side state (warehouse routes
   *  mail / file / calendar) and returns the resolved
   *  `TriggerTestResult`. Dry-run only — the server writes to its
   *  `triggered_test` table, never the main audit log. Extension-only
   *  watchers (http / dom / recipe / time / webhook) evaluate locally
   *  and never route through this method. */
  'runtime.testTrigger': RpcMethodSpec<TriggerTestRequest, TriggerTestResponse>;

  /** D-119 Phase 5 — list installed recipes on the server. Backs the
   *  server-scope sidebar (`recipe.list`). Bundled + pair-sync recipes
   *  are returned together; the `source` field lets the UI distinguish
   *  if needed. Inline recipes are excluded — they aren't durably
   *  installed.
   *
   *  Paged on request (`./list-page.ts`): one row per installed recipe, so the
   *  whole-list frame grows with installs. A request without `limit` or
   *  `cursor` still gets every row in one answer. */
  'recipe.list': RpcMethodSpec<
    ListPageRequest | void,
    { recipes: ServerRecipeListEntry[] } & ListPageFields
  >;

  /** ONE recipe by id, in the same entry shape `recipe.list` returns — `null`
   *  when no such recipe is installed, or when it is a kernel recipe (those are
   *  invisible to every manage surface, so `get` hides them exactly as the list
   *  does).
   *
   *  ⛔ THE ROUND-TRIP `ServerRecipeListEntry.recipe` SAYS IT IS AVOIDING.
   *  That field's comment reads *"avoids a per-row `recipe.get` round-trip on
   *  scope switch"* — written against a method that did not exist, so instead
   *  the whole corpus rode every list call: measured at **9,855,263 B, 96.0%**
   *  of a 10.26 MB `recipe.list` on a 2,369-recipe realm, fetched 23 times in
   *  one session. A 12.73 MB `chat.inbound_token.tool_catalog` landing behind
   *  one of those frames exceeded the 16 MiB socket cap and the connection was
   *  terminated while the handler logged `ok=true`.
   *
   *  🔑 A PREREQUISITE, NOT THE FIX. The list body cannot come off until the
   *  two callers that need a whole definition read it from here instead: the
   *  Kitchen editor (`initialRecipe: entry.recipe`) and `pack-app-model`'s
   *  `recipe.output`. Same precedence as the list — stored beats bundled —
   *  because both doors share one entry builder rather than restating it.
   *
   *  ⚠ Local-UI only, deliberately absent from `MCP_TOOL_CATALOG`: a recipe
   *  body discloses connection and capability topology, the same reason
   *  `recipe.list` and `recipe.runnability` stay off the agent surface. */
  'recipe.get': RpcMethodSpec<
    {
      recipe_id: string;
      /** D-321 C2 (2026-12-24) — the settings a run form holds, to be told `steps_left_out` too. */
      config?: Record<string, unknown>;
    },
    {
      recipe: ServerRecipeFullEntry | null;
      /** With `config`: the ids of the steps a run with these settings leaves out, whatever it finds (the coding tools
       *  the owner did not choose). The run form names the programs of the rest. A server before 2026-12-24 sends none. */
      steps_left_out?: string[];
    }
  >;

  /** Run the installed Daily Ops starter with one explicit calendar and reviewed recipe identity. */
  'recipe.focus_blocks.preview': RpcMethodSpec<
    import('../focus-block-starter.js').FocusBlocksPreviewRequest, ServerExecuteResponse
  >;

  /** R2 build step 4c.1 — derived recipe runnability (recipe-identity doc
   *  §1.6). Recomputed-on-read (never persisted): for every known recipe,
   *  whether its declared capability dependencies are satisfied by the
   *  CURRENTLY bound providers — `runnable` / `degraded` (optional
   *  unprovided) / `blocked` (hard unprovided), with per-dependency detail
   *  (which providers cover it, which ops no provider grants). Backs the
   *  webclient recipes view's "born blocked — add a provider" disclosure +
   *  the bus-driven re-render (4c.4). The DISCLOSURE layer over the gate, not
   *  enforcement — the D-157 gate already fails closed on an ungranted op.
   *  Per-pair / local-UI only; `recipe.runnability` is NOT in
   *  `MCP_TOOL_CATALOG` (the same posture as `recipe.list`) — runnability
   *  discloses which capabilities have no bound provider, i.e. connection
   *  topology, which stays off the MCP-channel agent surface. Absent deps
   *  (dbless / no connection store) → `not_configured`. */
  'recipe.runnability': RpcMethodSpec<
    void,
    { recipes: RecipeRunnabilityEntry[] }
  >;

  /** § 7 surfacing slice — per-recipe PII posture (the Kitchen-side read).
   *  Recomputed-on-read over every known recipe with the server's canonical
   *  classifier: what the dispatch seam auto-protects at run time, what
   *  still needs the author's hand, plus standing validator findings.
   *  Entries with nothing to disclose are omitted — absence means clean.
   *  DISCLOSURE only — the § 7 dispatch seam does the actual rewriting at
   *  run time regardless of who reads this. Per-pair / local-UI only; NOT
   *  in `MCP_TOOL_CATALOG` (same posture as `recipe.runnability` — PII
   *  flow topology stays off the MCP-channel agent surface; agents get the
   *  posture for recipes THEY save via the `recued_saveRecipe` result). */
  'recipe.pii': RpcMethodSpec<
    void,
    { recipes: RecipePiiDisclosureEntry[] }
  >;

  /** Recipe-editor authoring seam — validate + persist an inline-authored
   *  recipe. Mirrors the MCP `recued_saveRecipe` tool: validates via
   *  `parseRecipe`, ACCEPTS op-step recipes (D-182 — the dispatch path lowers +
   *  runs them; only a definitively-unrunnable op-step is rejected, and an
   *  uncovered Tier-P `depends_on` surfaces as a non-blocking `op_warnings`),
   *  and persists via the recipe store with `source: 'inline'`. Owner-only /
   *  local-UI — NOT in `MCP_TOOL_CATALOG`
   *  (authoring writes stay off the MCP-channel agent surface; the `recipe.`
   *  reserved-prefix gate ratchet-enforces it). The `pii` field discloses the
   *  saved recipe's run-time PII posture (the SAME shape `recued_saveRecipe`
   *  returns — each disclosure line flattened to its rendered message),
   *  omitted when there is nothing to disclose. */
  'recipe.save': RpcMethodSpec<
    {
      recipe: RecipeDefinition;
      publisher_id?: string;
      /** Kitchen-only owner choices. Required exactly when the standalone
       * recipe declares webhook requirements; never read from recipe JSON. */
      webhook_bindings?: ReadonlyArray<WebhookIngressBindingSelection>;
      /** D-201 Slice 10I — the owner's answer to the save's question: `true`
       * keeps (or turns) its webhook on for the saved version, after the
       * same checks switching it on makes; absent or `false` leaves it off. A
       * save that keeps it on with the same webhook setup keeps its waiting
       * deliveries and dead letters. */
      webhook_on?: boolean;
      /** D-201 Slice 10M — with `webhook_on`: the `consent` of the question the
       * owner answered (`recipe.webhook.preview`). The save refuses
       * (`webhook_consent_stale`) when what it would allow differs from what
       * was shown, or the webhook was switched off since. */
      webhook_consent?: string;
    },
    {
      saved: true;
      recipe_id: string;
      version: number;
      name: string;
      /** What the save says of a recipe it kept: a reference that is empty on
       *  every run (the recipe check's `reference_reads_nothing`), and D-182's
       *  op-step advisories (a Tier-P op the recipe names but does not declare
       *  in `depends_on`). Present only when there is something to surface.
       *  Mirrors the `recued_saveRecipe` tool result. */
      op_warnings?: string[];
      /** Run-time PII posture — same projection `recued_saveRecipe` returns.
       *  Present only when the recipe has something to disclose. */
      pii?: {
        headline?: string;
        auto_protected?: string[];
        warnings?: string[];
        infos?: string[];
      };
      /** Present for a webhook-declaring recipe: off after the save unless
       * `webhook_on` kept it on. */
      webhook?: LocalRecipeWebhookStatus;
    }
  >;

  /** D-247 D14.1 — the owner's DELETE gesture. Owner-only / local-UI; off the
   *  MCP surface via the `recipe.` reserved prefix, so an authoring agent cannot
   *  remove the owner's recipes.
   *
   *  ⛔⛔ FOUR OUTCOMES, NEVER A BOOLEAN. `bundled` and `pack_owned` are both
   *  "not deleted" for reasons the caller must act on DIFFERENTLY, and
   *  `RecipeStore.delete` returns `result.changes > 0` — which for a bundled
   *  recipe is a silent `false` while the recipe keeps resolving from the
   *  bundle. "Returned false" reading as "fine, nothing to delete" is how this
   *  ships broken.
   *
   *  ⛔ `pack_owned` iff the row's `pack_slug` is set AND that pack is still
   *  INSTALLED. A `pack_slug` naming an uninstalled pack must DELETE: the
   *  refusal fails closed, and with no second path (you cannot uninstall a pack
   *  that is not installed) a wrong refusal strands the recipe permanently. The
   *  inventory is known to drift — `pack-inventory.ts` records the case. */
  'recipe.delete': RpcMethodSpec<
    { recipe_id: string },
    | { deleted: true }
    | { deleted: false; reason: 'not_found' }
    | { deleted: false; reason: 'bundled' }
    | { deleted: false; reason: 'pack_owned'; pack_slug: string }
  >;

  /** Recipe-editor authoring seam — validate an inline-authored recipe
   *  without persisting it. Runs the SAME `parseRecipe` walk as
   *  `recipe.save`; returns `ok` (no error-severity issues) plus every
   *  issue mapped to `{ path?, message, severity }`. Never throws — the
   *  editor renders the issue list inline as the author types. Owner-only /
   *  local-UI; off the MCP surface via the `recipe.` reserved prefix. */
  'recipe.validate': RpcMethodSpec<
    { recipe: RecipeDefinition },
    { ok: boolean; issues: Array<{ path?: string; message: string; severity: string }> }
  >;

  /** Owner Kitchen sample test. Executes only transforms and fixture outputs,
   * with no live service calls or persistence. The engine stays on the server. */
  'kitchen.draft.get': RpcMethodSpec<{ draft_id: string }, import('../kitchen-drafts.js').KitchenImportDraft>;
  'kitchen.draft.update': RpcMethodSpec<{ draft_id: string; expected_revision: number; source: string }, import('../kitchen-drafts.js').KitchenImportDraft>;
  /** D-332 — the owner discards an imported draft, checked against its revision. */
  'kitchen.draft.discard': RpcMethodSpec<{ draft_id: string; expected_revision: number }, import('../kitchen-drafts.js').KitchenDraftDiscardResult>;
  /** D-333 — Kitchen's In progress list: every origin's work, newest first, without source. */
  'kitchen.draft.list': RpcMethodSpec<void | import('../kitchen-drafts.js').KitchenWorkQuery, import('../kitchen-drafts.js').KitchenWorkItemList>;
  /** D-333 — the owner starts new work in Kitchen (a new recipe's first autosave). */
  'kitchen.draft.create': RpcMethodSpec<import('../kitchen-drafts.js').KitchenDraftCreateInput, import('../kitchen-drafts.js').KitchenImportDraft>;
  'recipe.simulate': RpcMethodSpec<RecipeSimulationRequest, RecipeSimulationResult>;
  /** Cancels only a test started on this same paired connection. */
  'recipe.simulate.cancel': RpcMethodSpec<{ simulation_id: string }, { cancelled: boolean }>;
  /** D-402 slice C — "Try it": the recipe as Kitchen holds it, unsaved, run once for real in the owner's
   *  browser, every change asked about first. Owner-only, from the paired webclient. */
  'recipe.try': RpcMethodSpec<import('../browser-trial.js').RecipeTryRequest,
    ServerExecuteResponse & { capture?: import('../recipe-run-capture.js').RecipeRunCaptureSummary }>;
  'recipe.capture.prepare': RpcMethodSpec<import('../recipe-run-capture.js').RecipeRunCaptureRequest, import('../recipe-run-capture.js').RecipeRunCaptureSummary>;
  'recipe.capture.run': RpcMethodSpec<{ capture_id: string }, import('../recipe-run-capture.js').RecipeRunCaptureResult>;
  'recipe.capture.list': RpcMethodSpec<{ recipe_id: string }, { captures: import('../recipe-run-capture.js').RecipeRunCaptureSummary[] }>;
  'recipe.capture.get': RpcMethodSpec<{ capture_id: string }, import('../recipe-run-capture.js').RecipeRunCaptureRead>;
  'recipe.capture.delete': RpcMethodSpec<{ capture_id: string }, { deleted: true }>;
  'recipe.capture.import': RpcMethodSpec<import('../recipe-run-capture.js').RecipeRunCaptureImport, import('../recipe-regression.js').RecipeRegressionRead>;
  'recipe.capture.scheduled.set': RpcMethodSpec<import('../recipe-run-capture.js').ScheduleFailureTestSetting, { enabled: boolean }>;
  'recipe.capture.scheduled.open': RpcMethodSpec<import('../recipe-run-capture.js').ScheduleFailureTestReview, import('../recipe-run-capture.js').RecipeRunCaptureRead>;
  'recipe.modelComparison.catalog': RpcMethodSpec<void, import('../recipe-model-comparison.js').RecipeModelComparisonCatalog>;
  'recipe.modelComparison.preview': RpcMethodSpec<import('../recipe-model-comparison.js').RecipeModelComparisonRequest, import('../recipe-model-comparison.js').RecipeModelComparisonReview>;
  'recipe.modelComparison.run': RpcMethodSpec<{ review_id: string }, import('../recipe-model-comparison.js').RecipeModelComparisonResult>;
  'recipe.regression.get': RpcMethodSpec<{ recipe_id: string; revision?: number }, import('../recipe-regression.js').RecipeRegressionRead>;
  'recipe.regression.save': RpcMethodSpec<import('../recipe-regression.js').RecipeRegressionSave, import('../recipe-regression.js').RecipeRegressionRead>;
  'recipe.regression.delete': RpcMethodSpec<import('../recipe-regression.js').RecipeRegressionDelete, import('../recipe-regression.js').RecipeRegressionRead>;
  'recipe.regression.run': RpcMethodSpec<import('../recipe-regression.js').RecipeRegressionRun, import('../recipe-regression.js').RecipeRegressionResult>;
  'recipe.regression.cancel': RpcMethodSpec<{ run_id: string }, { cancelled: boolean }>;
  'recipe.release.get': RpcMethodSpec<{ recipe_id: string }, import('../recipe-release.js').RecipeReleaseView>;
  'recipe.release.save': RpcMethodSpec<import('../recipe-release.js').RecipeReleaseSave, import('../recipe-release.js').RecipeReleaseMutation>;
  'recipe.release.restore': RpcMethodSpec<import('../recipe-release.js').RecipeReleaseRestore, import('../recipe-release.js').RecipeReleaseMutation>;
  'recipe.release.test': RpcMethodSpec<import('../recipe-release.js').RecipeReleaseTest, import('../recipe-release.js').RecipeReleaseTestResult>;
  'recipe.release.prepare': RpcMethodSpec<import('../recipe-release.js').RecipeReleasePrepare, import('../recipe-release.js').RecipeReleaseReview>;
  'recipe.release.activate': RpcMethodSpec<import('../recipe-release.js').RecipeReleaseActivate, import('../recipe-release.js').RecipeReleaseMutation>;

  /** Secret-free state for a standalone Kitchen recipe's selected webhook
   * ingresses. These methods remain off MCP through the reserved `recipe.`
   * namespace; an authoring agent cannot arm autonomous execution. */
  'recipe.webhook.status': RpcMethodSpec<
    { recipe_id: string },
    { webhook: LocalRecipeWebhookStatus }
  >;

  'recipe.webhook.arm': RpcMethodSpec<
    { recipe_id: string },
    { webhook: LocalRecipeWebhookStatus }
  >;

  'recipe.webhook.disarm': RpcMethodSpec<
    { recipe_id: string },
    { webhook: LocalRecipeWebhookStatus }
  >;

  /** D-201 Slice 10I — what saving this draft would let its webhook do, and
   * what more than the saved version can, before the owner answers the save's
   * "keep its webhook on?". `door` is null where no door is wired. */
  'recipe.webhook.preview': RpcMethodSpec<
    {
      recipe: RecipeDefinition;
      /** D-201 Slice 10M — the ways in the save would send, for what it does
       *  with the webhook's history. */
      webhook_bindings?: ReadonlyArray<WebhookIngressBindingSelection>;
      /** D-201 Slice 10Y (10V finding 22) — the publisher the save would name,
       *  when it names one: the history is asked of the triggers under it. */
      publisher_id?: string;
    },
    { door: LocalRecipeWebhookDoorPreview | null }
  >;

  /** Install seam 5c — install a standalone marketplace recipe BY SLUG (the
   *  terminal action behind `#recipes/install/<id>` after bundle routing). The server fetches the recipe
   *  from the apex install artifact `<domain>/recipes/<slug>.json` (the
   *  CDN-cached, KV-mirrored static file — not the raw DB worker), validates it,
   *  and persists it through `RecipeStore.save(..., 'pair-sync')` with the
   *  marketplace-authoritative `publisher_id` (NOT a client-supplied one — vault
   *  scope is keyed by publisher_id). Matches `recipe.save`'s validate-then-save
   *  shape (the same `parseRecipe` + op-step checks, the same roster-mutation
   *  hook fires) but is sourced from a marketplace fetch rather than inline
   *  authoring; like `recipe.save` it emits no broadcast and provisions no pack
   *  grants (a standalone recipe carries no pack `requires[]`).
   *
   *  Returns the outcome on the result body: a marketplace 404 / validation
   *  failure / fetch error surfaces as `ok: false` so the install dialog renders
   *  targeted copy. A recipe with `metadata.recipe_bundle` returns
   *  `bundle_pack_required` plus the declared pack slug: clients must open the
   *  existing pack detail/consent flow rather than bypassing its atomic install.
   *  A recipe an INSTALLED pack has is that pack's to change (D-247 D6). At this
   *  version or a later one it is installed: `ok: true`, and nothing is saved. A
   *  newer version, or another publisher's recipe of the same id, returns
   *  `bundle_pack_required` with that pack's slug, for the client to open it.
   *  One that would take the place of the owner's own recipe, which they wrote or
   *  changed under this id, returns `own_recipe` until they answer (D-182, amended
   *  2026-12-23): nothing is saved.
   *  Only arg-shape problems reach the rpc error channel as `bad_request`.
   *  Owner-only / local-UI — off the MCP surface via the `recipe.` reserved
   *  prefix. */
  'recipe.installBySlug': RpcMethodSpec<
    {
      slug: string;
      /** D-315 §5.2 — which template stays on where a starter reads the same
       *  mail as one already on. Absent ⇒ the recipe's. */
      mail_template_choices?: ReadonlyArray<import('../mail-facts.js').MailTemplateInstallChoice>;
      /** What becomes of the owner's own recipe under this id: `copy` first saves it
       *  as a recipe of its own, `replace` keeps none. Absent ⇒ the install is
       *  refused as `own_recipe`. Nothing where there is none of theirs. */
      own_recipe?: 'copy' | 'replace';
    },
    {
      result:
        | {
            ok: true;
            recipe_id: string;
            version: number;
            name: string;
            publisher_id: string;
            /** D-315 §5.2 — the templates the recipe brought: created, or
             *  re-applied on an update. Absent when it brings none. */
            mail_templates?: import('../mail-facts.js').MailTemplateInstallOutcome[];
            /** Run-time PII posture — same projection `recipe.save` returns.
             *  Present only when the recipe has something to disclose. */
            pii?: {
              headline?: string;
              auto_protected?: string[];
              warnings?: string[];
              infos?: string[];
            };
          }
        | { ok: false; failure: RecipeInstallFailure };
    }
  >;

  /** What `recipe.installBySlug` would refuse this recipe with, read as it reads
   *  it (D-182, amended 2026-12-23); no `failure` when it would go in. Nothing is
   *  saved, and no install counted. Discover brings in the packs a recipe needs
   *  before the recipe, and asks this first: neither the owner's Cancel nor a
   *  recipe that cannot go in leaves those packs behind. */
  'recipe.install_preview': RpcMethodSpec<{ slug: string }, { failure?: RecipeInstallFailure }>;

  /** D-119 Phase 10 — list every pending approval the server knows
   *  about. Includes server-originated (cron / reactive / mcp) +
   *  pair-proxied approvals. Empty list when nothing's pending. */
  'approval.list': RpcMethodSpec<
    void,
    { approvals: ServerPendingApproval[] }
  >;

  /** D-119 Phase 10 — first-write-wins resolve. The first call to
   *  resolve a given `approval_id` is accepted; subsequent calls
   *  return `accepted: false` with the winner's identity so the
   *  losing client can re-fetch + reconcile. Resolved approvals are
   *  removed from the next `approval.list` snapshot. */
  'approval.resolve': RpcMethodSpec<
    {
      approval_id: string;
      decision: 'approve' | 'reject' | 'cancel';
      /** Optional human note attached to the resolution. */
      note?: string;
    },
    ServerApprovalResolveResult
  >;

  /** D-119 Phase 10 — open the approval-changed push subscription.
   *  The server emits `ServerApprovalSubscriptionEvent` over the pair-
   *  WS push channel whenever the pending list changes. Subscribing
   *  is idempotent — calling twice is a no-op. The subscription
   *  closes when the WS disconnects. Returns the current snapshot so
   *  the caller doesn't need a second `approval.list` round-trip. */
  'approval.subscribe': RpcMethodSpec<
    void,
    {
      /** Initial pending snapshot at subscription time. */
      approvals: ServerPendingApproval[];
      /** Current `seq` counter — clients use this to detect gaps in
       *  later push events. */
      seq: number;
    }
  >;

  /** D-121 Phase 6 — open / refresh the realtime broadcast bus
   *  subscription. Server registers the requested kinds + replays
   *  any events with `cursor > cursor_since` from its ring buffer
   *  (push channel: `{ type: 'server_event', event }`). Closes
   *  automatically when the WS disconnects. Re-issuing this rpc
   *  replaces the previous filter — no separate unsubscribe. */
  'events.subscribe': RpcMethodSpec<SubscribeRequest, SubscribeAck>;

  /** D-148 § A.4.4 — seamless bearer rotation. Issues a fresh bearer +
   *  `token_id` for a targeted client_tokens row + invalidates the
   *  old row, then emits a `token.rotated` broadcast carrying the new
   *  plaintext bearer to every paired subscriber. The targeted client
   *  filters on `target_token_id === stored.token_id` (sibling
   *  clients ignore on mismatch); the matched client wraps + persists
   *  the new bearer locally + reconnects with it.
   *
   *  The bearer plaintext is delivered ONLY via the broadcast — never
   *  in the rpc response. The caller (Settings → Server → Clients →
   *  Rotate) reads `replaced_token_id` + `new_token_id` + `issued_at`
   *  for audit / display; the seamless re-auth path runs on the
   *  targeted client through the broadcast handler.
   *
   *  Failure modes (thrown as `RpcError`):
   *    - `not_found` (404) — no client_tokens row with `token_id`.
   *    - `conflict` (409) — row exists but `revoked_at` is set; can't
   *      rotate an already-revoked token. Caller should issue fresh
   *      via the pair flow.
   *
   *  Reserved for local-UI only — `token.` is in
   *  `MCP_RESERVED_RPC_PREFIXES`. External AI agents must never
   *  drive credential rotation; channel-isolation invariant. */
  'token.rotate': RpcMethodSpec<
    { token_id: string },
    { replaced_token_id: string; new_token_id: string; issued_at: number }
  >;

  /** D-148 § A.6.5 — operator-initiated TLS cert renewal. Delegates to
   *  the per-server `RotationEngine.renewTls(...)` which invokes the
   *  ACME helper (Pro tier) or local certbot/caddy hook (free tier),
   *  signs the resulting `cert_rotation_notice` with the current
   *  `server_identity_key`, and broadcasts the notice on the realtime
   *  bus so pinned clients pick up the next fingerprint over the
   *  overlap window. Default activation lead = 7d per spec § A.6.5;
   *  callers (test harnesses, "renew now" affordance) can shorten via
   *  `rotation_at_offset_ms`.
   *
   *  Surfaces the full `RotationResult` verbatim — the discriminated
   *  union carries `new_fingerprint` + `rotated_at` on success, or a
   *  closed-list `RotationErrorCode` (`key_not_loaded` /
   *  `rotation_in_progress` / `acme_helper_unavailable` /
   *  `subscription_required` / `storage_io_error`) on failure. UI
   *  consumers render the code with the matching remediation hint.
   *
   *  Reserved for local-UI only — `tls.` is in
   *  `MCP_RESERVED_RPC_PREFIXES`. External AI agents must never drive
   *  TLS cert rotation; channel-isolation invariant. */
  'tls.renew': RpcMethodSpec<
    { reason?: string; rotation_at_offset_ms?: number },
    RotationResult
  >;

  /** D-148 § A.6.5 + § A.9 — webclient passport-fetch verify path.
   *
   *  Mints a fresh `support_redacted` passport projection signed with
   *  the current `server_identity_key` and returns it inline. The
   *  webclient calls this rpc on every successful WS reconnect, threads
   *  the result through `verifyPassportCertAttestation`, and uses the
   *  outcome to seed / promote / no-op / re-pair its pinned
   *  `WebclientCertPinState`. Closes the gap between the rotation-notice
   *  handler (which stages a `next_fingerprint` but cannot observe a
   *  TLS cert directly through the browser's `WebSocket` API) and real
   *  promotion of the staged-next to current.
   *
   *  Distinct from a future `passport.export` rpc: this surface is the
   *  internal post-WS-connect health check + NEVER emits the
   *  `passport.exported` high-assurance audit row. The audit row's
   *  semantics is "user-initiated INTENT to export"; a passport-fetch
   *  is a routine cert-pin reconciliation, fires on every reconnect,
   *  and writing an audit row each time would flood the ledger. The
   *  passport projection itself is identical to the support_redacted
   *  shape user-export would mint, signed with the same key over the
   *  same canonical transcript — verifiers can't tell them apart.
   *
   *  Reserved for local-UI only — `passport.` is in
   *  `MCP_RESERVED_RPC_PREFIXES`. External AI agents must never fetch
   *  the passport: the projection carries identity-block fingerprints +
   *  LAN/handle/cert claims that compose part of the server's identity
   *  surface; an MCP-channel mint would let a compromised agent
   *  enumerate the verify substrate. Channel-isolation invariant. */
  'passport.fetch': RpcMethodSpec<
    void,
    { passport: ServerPassportProjection }
  >;

  /** LAN-URL kickstart — the server's locally-reachable URLs (loopback + LAN
   *  interface addresses + the live listen port) for the Settings → Hostnames
   *  "reachable on your network" hint. Reserved out of MCP (`network.`
   *  prefix): like the passport / hostname surfaces, a local-UI read an MCP
   *  agent has no need to make (enumerating the server's bind addresses). */
  'network.local_urls': RpcMethodSpec<
    void,
    NetworkLocalUrlsResponse
  >;

  /** D-273 — automatic port mapping: what the router supports and what we did.
   *  Local-UI only, like its sibling (`network.` is in
   *  `MCP_RESERVED_RPC_PREFIXES`) — ⛔ and that reservation matters more here
   *  than for the URL read: this reports whether a hole is open in the owner's
   *  firewall, which is not a fact an MCP-channel agent has any business
   *  enumerating. */
  'network.port_mapping': RpcMethodSpec<
    void,
    NetworkPortMappingResponse
  >;

  /** R26.4 Delta 2 (D-148 § A.9 P8) — user-initiated passport export.
   *  UNLIKE `passport.fetch` (internal cert-pin verify, support_redacted
   *  only, NO audit), this is the operator's deliberate export: it takes
   *  a `profile` (`support_redacted` / `enterprise_audit` /
   *  `migration_full`), signs the per-profile projection with
   *  `server_identity_key`, emits the `passport.exported` high-assurance
   *  audit row (records INTENT), and appends a row to the passport
   *  history cache. The webclient renders the signed JSON for the user
   *  to download / share. Reserved for local-UI only — `passport.` is in
   *  `MCP_RESERVED_RPC_PREFIXES` (a compromised MCP agent must never mint
   *  an identity-disclosing passport). `reason` is capped at
   *  `PASSPORT_REASON_MAX_BYTES`; an over-long reason / unknown profile
   *  fails `bad_request`. */
  'passport.export': RpcMethodSpec<
    ServerPassportExportOptions,
    { passport: ServerPassportProjection }
  >;
  /** R26.4 Delta 2 (D-148 § A.9 P8) — list prior passport exports,
   *  newest first, for the Settings → Backup & Recovery history view.
   *  Reads the denormalized history cache (fed by `passport.export`).
   *  Local-UI only (same `passport.` reservation). */
  'passport.history.list': RpcMethodSpec<
    ServerPassportHistoryListArgs,
    { rows: ServerPassportHistoryEntry[] }
  >;
  /** R26.4 Delta 5 (D-148 § A.9 import half) — commit the import of a
   *  `migration_full` passport on a NEW server (model A re-anchor, owner-
   *  ratified 2026-06-25). The server RE-VERIFIES the signature against the
   *  embedded public key (never trusts the client preview), refuses anything
   *  but `migration_full` / a self-import, and records the high-assurance
   *  `passport.imported` provenance row binding old identity → live identity.
   *  Returns the old → new linkage + whether the provisioner-owned handle
   *  re-anchor is still pending. Does NOT mutate the handle store / claim the
   *  handle cloud-side (the pro-convenience provisioner owns that). Reserved
   *  for local-UI only — `passport.` is in `MCP_RESERVED_RPC_PREFIXES` (a
   *  compromised MCP agent must never rewrite the server's identity-
   *  provenance ledger). */
  'passport.import': RpcMethodSpec<
    { passport: ServerPassportProjection },
    ServerPassportImportCommitResult
  >;

  /** R26.4 Delta 3 (D-148 § A.11 / § P7) — Key Health read. Returns the
   *  FULL `KeyHealthBundle` (incl. live `compromise_alert` from the
   *  compromise ledger) + a per-class `availability` map computed from
   *  which rotation hooks are wired on this realm. The Settings → Server
   *  → Key Health page reads this on mount + after every rotation to
   *  render per-class status + enable the reachable actions. Distinct
   *  from `passport.fetch` (support_redacted, status-only, no compromise
   *  flag). Reserved for local-UI only — `key.` is in
   *  `MCP_RESERVED_RPC_PREFIXES`. */
  'key.health': RpcMethodSpec<void, KeyHealthView>;

  /** R26.4 Delta 3 (D-148 § A.11 / § P7) — operator-initiated key
   *  rotation. Dispatches the requested op to the per-server
   *  `RotationEngine` (`server_identity_rotate` / `master_dek_rotate` /
   *  `publisher_identity_rotate` / `webhook_secret_rotate` /
   *  `mark_compromised`). `tls_renew` + `webclient_token_rotate` are
   *  EXCLUDED — they keep their dedicated `tls.renew` / `token.rotate`
   *  surfaces; routing them here would double the path.
   *
   *  Surfaces the full `RotationResult` verbatim — the union carries the
   *  per-op success detail (`new_fingerprint` / `repair_client_ids` /
   *  `reencrypted_blob_count` / `dependents` / `cascade_pending`) or a
   *  closed-list `RotationErrorCode`. On self-host the unwired ops return
   *  `key_not_loaded`; the `key.health` availability map tells the UI to
   *  grey those up front rather than surface the error on click.
   *
   *  `server_identity_rotate` revokes EVERY paired client (including the
   *  caller) — the webclient's `onReauthRequired` funnel wipes local
   *  state + remounts the pair form. Reserved for local-UI only — `key.`
   *  is in `MCP_RESERVED_RPC_PREFIXES`; a compromised AI agent must never
   *  rotate identity / mark a key compromised. Channel-isolation
   *  invariant. */
  'key.rotate': RpcMethodSpec<KeyRotateRequest, RotationResult>;

  /** D-148 § A.5.3 / § A.6.5 — Pro authentication rpc surface.
   *
   *  `pro.authenticate` persists the `pro_subscription_token` bearer
   *  in the per-pair pro-auth store + binds the ACME factory's
   *  `ProAuthResolver`. The token is minted externally (Stripe per
   *  § A.13 future; no cloud-side mint endpoint on the six-family
   *  list); the user pastes it into Settings → Pro.
   *
   *  `pro.signOut` clears the slot + reverts the resolver to `null`.
   *  Next renewal cycle fails as `pro_auth_unavailable` →
   *  `subscription_required` until the user re-authenticates.
   *
   *  `pro.current` reads the current slot for Settings → Pro to
   *  render. NEVER returns the bearer — only a `token_suffix` (last
   *  4 chars) + `authenticated_at`. Display only; verification at
   *  the cloud helper is the bearer round-trip.
   *
   *  Reserved for local-UI only — `pro.` is in
   *  `MCP_RESERVED_RPC_PREFIXES`. External AI agents must never
   *  mutate or read the subscription bearer; channel-isolation
   *  invariant. */
  'pro.authenticate': RpcMethodSpec<
    ProAuthenticateRequest,
    ProAuthenticateResponse
  >;
  'pro.signOut': RpcMethodSpec<ProSignOutRequest, ProSignOutResponse>;
  'pro.current': RpcMethodSpec<ProCurrentRequest, ProCurrentResponse>;

  /** Handled via the `execute` top-level method, not a namespace. */
  'execute': RpcMethodSpec<
    {
      recipe_id?: string;
      /** Keep the recipe version the Run form displayed. */
      expected_recipe_hash?: string;
      recipe?: unknown;
      /** Paired owner compose only; does not change send authority. */
      mail_follow_up?: import('../mail-follow-up-send.js').MailFollowUpSendRequest;
      /** Paired owner compose only: the saved draft this email is written from, which is marked as sent once the
       *  email has gone out. Send it only for a draft that carries `sent`; it changes nothing about the email. */
      mail_draft?: import('../mail-drafts.js').MailDraftSource;
      config?: Record<string, unknown>;
      /** D-222 host-derived output-filter provenance. */
      invocation?: RecipeInvocation;
      context?: Record<string, unknown>;
      vault?: Record<string, unknown>;
      trigger_source?: string;
      /** D-179 P1 — standing dish to run as (overlay + attribution). */
      dish_id?: string;
      /** D-320 §3.5 — this run's own choice of connection, by slot (the
       *  connection name a pack's catalog declares): `{ "hubspot": "<name>" }`.
       *  Wins over the dish's choice and the pack's default, for this run only;
       *  a slot the run does not use, or a connection not on the pack's list for
       *  it, refuses the run (`connection_choice_invalid`). */
      connections?: Record<string, string>;
      /** Expected API account revisions by connection name. A changed or removed
       * account refuses a page-prefilled run before provider dispatch. */
      connection_revisions?: Record<string, string>;
      [k: string]: unknown;
    },
    ServerExecuteResponse
  >;

  // ── Shared namespaces (D-103 Phase A) ───────────────────────────
  //
  // Ext-side kernel ingredient dispatches durable shared-store operations through the
  // seven `shared.*` methods below. `shared.*` keys route to the cache
  // tier, `data.shared.*` keys route to durable SQLite + content-addressed blobs.
  // Server routes internally by key prefix.
  'shared.write': RpcMethodSpec<
    { key: string; value: unknown; ttl?: number },
    { ok: true; key: string; bytes_written: number }
  >;
  'shared.compare-and-set': RpcMethodSpec<
    { key: string; expected_revision: number | null; value: unknown },
    SharedCompareAndSetResult
  >;
  'shared.read': RpcMethodSpec<
    { key: string },
    SharedReadResult
  >;
  'shared.list': RpcMethodSpec<
    { prefix: string },
    { entries: SharedListEntry[] }
  >;
  'shared.search': RpcMethodSpec<
    { scope: string; query: string },
    { matches: SharedSearchMatch[] }
  >;
  'shared.delete': RpcMethodSpec<
    { key: string },
    { ok: true; key: string }
  >;
  'shared.delete-prefix': RpcMethodSpec<
    { prefix: string },
    { ok: true; prefix: string; deleted: number }
  >;

  // ── Annotation + Link warehouse (D-119 Phase 13) ────────────────
  //
  // Two first-class collections recipes write back to source records
  // via the `annotation-create` / `link-create` kernel ops. Per-
  // record refs (`{{data.<col>.<id>.annotations.<key>}}` /
  // `links.<role>`) are populated by the engine's prefetch resolver
  // calling `annotation.forRecord` and `link.forRecord` on every
  // referenced record. Bulk ops back the Warehouse explorer.

  /** Write one annotation. The store stamps `_id`, `_collection`, and
   *  `authored_at` itself; callers supply user-meaningful fields plus
   *  the staleness stamps the engine pre-computes. Returns the stamped
   *  row so callers can chain on `_id`. */
  'annotation.write': RpcMethodSpec<
    {
      target_collection: string;
      target_id: string;
      key: string;
      value: unknown;
      authored_by_recipe_id: string;
      source_record_hash: string;
      recipe_hash: string;
      model_used?: string;
    },
    { annotation: Annotation }
  >;

  /** Bulk read with filter. All filter fields AND together; absent
   *  fields don't restrict. Used by `annotation-list`. */
  'annotation.list': RpcMethodSpec<
    AnnotationFilter,
    { annotations: Annotation[] }
  >;

  /** FTS5 search across annotation values. CAS-stored values (>64 KB)
   *  are not indexed — same documented limit as the shared store. */
  'annotation.search': RpcMethodSpec<
    AnnotationSearchQuery,
    { matches: AnnotationSearchMatch[] }
  >;

  /** Bulk delete by filter. Refuses an empty filter — guards against
   *  accidental table-wipe. */
  'annotation.delete': RpcMethodSpec<
    AnnotationFilter,
    { ok: true; deleted: number }
  >;

  /** Per-record convenience read for the engine's prefetch resolver.
   *  Returns the latest row per `(target_collection, target_id, key)`
   *  triple — populates `{{data.<col>.<id>.annotations.<key>}}`. */
  'annotation.forRecord': RpcMethodSpec<
    { collection: string; id: string },
    { annotations: Annotation[] }
  >;

  /** Write one link. Returns the stamped row. */
  'link.write': RpcMethodSpec<
    {
      from_collection: string;
      from_id: string;
      to_collection: string;
      to_id: string;
      role: string;
      authored_by_recipe_id: string;
    },
    { link: Link }
  >;

  /** Bulk read with filter. */
  'link.list': RpcMethodSpec<
    LinkFilter,
    { links: Link[] }
  >;

  /** Bulk delete by filter. Refuses an empty filter. */
  'link.delete': RpcMethodSpec<
    LinkFilter,
    { ok: true; deleted: number }
  >;

  /** Per-record convenience read for the engine's prefetch resolver.
   *  `direction: 'outbound'` returns links where the record is the
   *  `from` side; `'inbound'` returns links where the record is the
   *  `to` side. Populates `{{data.<col>.<id>.links.<role>}}` (outbound)
   *  and `{{data.<col>.<id>.inbound_links.<role>}}` (inbound). */
  'link.forRecord': RpcMethodSpec<
    { collection: string; id: string; direction: 'outbound' | 'inbound' },
    { links: Link[] }
  >;

  // ── Contact warehouse (D-121 Phase 1) ───────────────────────────
  //
  // `data.contact` is a derived collection — the mail / calendar
  // adapters auto-materialize rows from header / attendee data, so
  // recipes never need to write into it. The rpc surface here covers
  // the manual-entry path (UI) plus convenience reads for warehouse
  // explorer + chat scopes.

  /** Manual upsert. Accepts a user-supplied display name that
   *  overrides any adapter-derived name on subsequent reads. Source
   *  defaults to `'manual'` only when the row is freshly inserted —
   *  a manual edit on a previously-derived row preserves the original
   *  provenance discriminator.
   *
   *  D-145 PA8 follow-on widening: `phone` / `mailing_address` /
   *  `company` forward to the store's merge-substrate fields (already
   *  honored by `ContactStore.upsertManual`). `network_domain` writes
   *  the closed-list multi-value annotation (§ A.4.2) when supplied;
   *  callers omit to leave the existing assignment untouched. */
  'contact.upsert': RpcMethodSpec<
    {
      email: string;
      name?: string;
      last_interaction?: number;
      first_seen?: number;
      /** E.164-canonicalized (caller pre-canonicalizes). Drives D-138
       *  merge predicate. */
      phone?: string;
      /** Structured address; D-138 merge predicate consumes the
       *  `(zip, country)` derived blocking key. */
      mailing_address?: MailingAddress;
      /** Workplace name. Tags `company_source = 'manual'`. */
      company?: string;
      /** Current job title from manual entry/import. */
      title?: string;
      /** Birthday calendar date, including ISO yearless `--MM-DD`. `null` clears it. */
      birthday?: string | null;
      anniversary?: string | null;
      relationship?: import('../contact.js').ContactRelationship | null;
      privacy_marks?: import('../contact.js').ContactPrivacyMark[];
      /** Closed-list multi-value annotation. Empty array clears. */
      network_domain?: NetworkDomain[];
    },
    { contact: ContactRecord }
  >;

  /** D-336 slice H — the owner adds a contact from a name alone, where a relationship's
   *  "Link to a contact" found nobody (the Memory form, a held save's card). It is a
   *  mention-only contact, keyed on a placeholder until it has an address
   *  (`isMentionOnlyEmail`), and the owner's own: its name at their rank (`manual`), its
   *  row through their paired client. Never merged with another by name. `name` is
   *  trimmed, and refused when empty or longer than a relationship's part
   *  (`MEMORY_CLAIM_PART_MAX`). A method of its own, so an older server refuses it
   *  (`unknown_method`) and the picker says to update the server. */
  'contact.create_by_name': RpcMethodSpec<{ name: string }, { contact: ContactRecord }>;

  /** D-336 slice I — the owner gives a contact with no address its email, from the
   *  contact's Edit form. The store's promotion re-keys the contact
   *  (`promoteMentionOnlyToVerified`, the step a contact import and a contact book's sync
   *  take): it keeps its `contact_id`, so its notes, relationships and fields stay, and the
   *  placeholder it was keyed on stays its alias, so a reference that holds it still
   *  reaches the contact. The address is the owner's (`manual`). Refused: an address that
   *  is already another contact's, naming them (a merge, never a second contact for one
   *  address), and a contact that already has one, which cannot be changed this way. The
   *  same address again returns the contact as it is. A method of its own, so an older
   *  server refuses it (`unknown_method`) and the form says to update the server.
   *  D-336 slice P: the refusal of an address another contact has carries
   *  `details: { reason: 'address_taken', contact_email?, contact_name? }`, naming that
   *  contact, so the form can offer to merge the two (`contact.merge.pair`). */
  'contact.add_email': RpcMethodSpec<{ contact_id: string; email: string }, { contact: ContactRecord }>;

  /** D-336 slice R — the owner changes a contact's saved email, from the contact's Edit form.
   *  The new address becomes the one Recued uses: the contact is re-keyed onto it in place,
   *  keeping its `contact_id`, so its notes, relationships and fields stay. The old address
   *  stays its second address (an `email_alias`), so mail from it and every reference that
   *  holds it still find the contact (the owner: "Keep as second address"). Owner only (the
   *  owner: "You only"): no AI tool reaches it, and `contact.write` refuses to change a saved
   *  address. Refused: an address that is another contact's, with `contact.add_email`'s
   *  `details` (slice P's merge offer); a contact with no address, which `contact.add_email`
   *  gives one; a contact gone or merged away; anything but one address alone. The address it
   *  has, sent again, returns the contact as it is; one of its second addresses becomes its
   *  first. A method of its own, so an older server refuses it (`unknown_method`) and the form
   *  says to update the server. */
  'contact.change_email': RpcMethodSpec<{ contact_id: string; email: string }, { contact: ContactRecord }>;

  /** Paired-owner literal search across saved contact identifiers. */
  'contact.search.local': RpcMethodSpec<
    import('../contact-search.js').ContactSearchLocalRequest,
    import('../contact-search.js').ContactSearchLocalResponse
  >;
  'contact.recipient_groups.list': RpcMethodSpec<
    Record<string, never>, { groups: import('../contact-recipient-groups.js').ContactRecipientGroupSummary[] }
  >;
  'contact.recipient_groups.get': RpcMethodSpec<
    { id: string }, import('../contact-recipient-groups.js').ContactRecipientGroup
  >;
  'contact.recipient_groups.save': RpcMethodSpec<
    import('../contact-recipient-groups.js').ContactRecipientGroupSave,
    import('../contact-recipient-groups.js').ContactRecipientGroup
  >;
  'contact.recipient_groups.delete': RpcMethodSpec<
    import('../contact-recipient-groups.js').ContactRecipientGroupDelete, { deleted: boolean }
  >;
  /** List with optional filters. `name_contains` is case-insensitive
   *  substring; `source` filters by provenance discriminator; `since`
   *  bounds `last_interaction`; `phone_exact` matches the canonical
   *  phone column exactly. Ordered by `last_interaction DESC`. */
  'contact.list': RpcMethodSpec<
    {
      name_contains?: string;
      source?: ContactSource;
      since?: number;
      /** D-145 PA8 follow-on — exact match on the `phone` column. */
      phone_exact?: string;
      limit?: number;
      offset?: number;
      /** D-226 — ask each installed pack what it has to say about the contacts
       *  on THIS PAGE, in one batched read. Off by default: a list that does
       *  not render the columns must not pay for them. */
      with_rollups?: boolean;
    },
    {
      contacts: ContactRecord[];
      total: number;
      /** D-226 — per-contact, keyed on canonical email, present only when
       *  `with_rollups` was asked for. ⚠ A contact with an entry whose every
       *  rollup is zero is DIFFERENT from a contact with no entry: the first
       *  means the packs answered "nothing", the second that nobody asked. */
      rollups?: Record<string, TimelineRollup[]>;
    }
  >;

  /** D-145 PA8 follow-on — identifier → contact resolver. Accepts
   *  exactly one of `email` / `phone` / `alias` / `platform_id` and
   *  returns the canonical contact_id (when one match resolves), a
   *  confidence in [0, 1], and alternatives when the chat_alias branch
   *  could not collapse to a single candidate. Unblocks the
   *  counterparty-resolution path deferred from PA10 (extract-commitments
   *  -from-mail's `counterparty_email` → `counterparty_contact_id`). */
  'contact.resolve': RpcMethodSpec<
    {
      email?: string;
      phone?: string;
      alias?: string;
      platform_id?: { platform: ContactAliasPlatform; id: string };
    },
    {
      contact_id: string | null;
      confidence: number;
      alternatives: string[];
      /** Hydrated record for the unambiguous match (when contact_id is
       *  non-null). Lets the caller avoid a follow-up `contact.get`
       *  round-trip in the common case. */
      contact?: ContactRecord;
    }
  >;

  /** Fetch one contact or null. With `include_mail_automation`, for a paired client, each address's automated-email
   *  pause and, D-410 slice 12a, its place on the stop list. */
  'contact.get': RpcMethodSpec<
    { email: string; include_mail_automation?: true },
    { contact: ContactRecord | null; identifiers?: import('../contact.js').ContactAdditionalIdentifiers;
      mail_automation?: import('../contact.js').ContactMailAutomationAddress[];
      stop_list?: import('../contact.js').ContactStopListAddress[] }
  >;
  'contact.mail_automation.set': RpcMethodSpec<
    import('../contact.js').ContactMailAutomationSet,
    import('../contact.js').ContactMailAutomationAddress
  >;
  /** D-410 slice 12a, step 1 — the owner puts an address on the stop list, or takes it off (Purpose, §3.2): the only way
   *  one comes off it. A paired client only, and never an agent's (`MCP_RESERVED_RPC_PREFIXES`). */
  'contact.stop_list.set': RpcMethodSpec<
    import('../contact.js').ContactStopListSet,
    import('../contact.js').ContactStopListAddress
  >;

  /** D-205 merge-review item 3 — the PER-SOURCE value view.
   *
   *  Every contribution behind this contact's projected fields, each stamped with
   *  whether it WON its kind. `contact.get` returns only the winner (plus, since
   *  #2a, `projection_provenance` naming who it came from) — so the C-2a ladder was
   *  visible in its OUTCOME but never in its INPUT. Nobody could render *"Company —
   *  Acme Inc., from HubSpot (kept) · Acme Corp, from Google Contacts"*, which is the
   *  view that makes the ladder legible instead of magic.
   *
   *  Rows come from `listProjectionContributions` — the merge GROUP × BOTH
   *  contribution stores, i.e. exactly what the projection resolved over. NOT
   *  `listContactAttributes` (one contact, one store): that would silently drop the
   *  absorbed contact's rows on any merged survivor — and an absorbed row can be the
   *  one that WON — plus every phone row, since a phone is an alias, not an attribute.
   *
   *  ⛔ **The client must never re-rank these.** `winner` is stamped server-side by
   *  `resolveContribution`, the one conflict policy. A client-side ladder is exactly
   *  the bug merge-review item 1 fixed.
   *
   *  Empty array for an unknown contact — a contact with no contributions and a
   *  contact that does not exist are the same answer to "what is behind this record",
   *  and the caller already knows which it is from `contact.get`.
   *
   *  Owner surface, like the rest of the base `contact.*` family: registered-client
   *  gated on the bearer-authed WS channel, and DELIBERATELY NOT in
   *  `MCP_RESERVED_RPC_PREFIXES` — the rpc registry does not bridge to MCP at all
   *  (agents reach the graph through the Tier-1 tool surface, which carries its own
   *  `data.contact` collection-read fence). */
  'contact.contributions': RpcMethodSpec<
    { email: string },
    { contributions: ContactContributionView[] }
  >;

  /** Delete one contact. Cascades through annotation/link rows are
   *  the caller's concern — the spec doesn't auto-cascade because a
   *  user might want to keep the conversation history while pruning
   *  the contact card. */
  'contact.delete': RpcMethodSpec<
    { email: string },
    { ok: true; deleted: boolean }
  >;

  /** D-205 #2c — per-Source health for the contact Sources: the D-145
   *  `SourceRegistration` row joined to its `contact_source_sync_state`
   *  row. Read-only; the Sources strip on `#data/contact` is the sole
   *  consumer.
   *
   *  This is the FIRST reader of `last_cycle`. The runner has persisted
   *  twelve per-cycle counters since D-205 #1, and the only thing that
   *  ever read a contact Source's health was
   *  `source_freshness_degradation` — which selects exactly
   *  `(last_success_at, degraded)` and nothing else. So a leaf that
   *  failed every record on every cycle collapsed to one boolean with
   *  no way to see why. The counts (and `last_error_message`, which
   *  carries the runner's failure SAMPLES) are the diagnosis.
   *
   *  DELIBERATELY NOT in `MCP_RESERVED_RPC_PREFIXES` — matching the base
   *  `contact.*` + sibling `work_entity.source.list` treatment. The MCP
   *  catalog is a closed `recued_*` allowlist, so a `contact.source.*`
   *  name can never bridge onto it; reserving a read the base family
   *  does not reserve would be inconsistent noise. */
  'contact.source.list': RpcMethodSpec<
    void,
    { sources: ReadonlyArray<ContactSourceHealth> }
  >;

  // ── D-205 #5 — selective CRM promotion ──────────────────────────
  //
  // The answer to the cold-start cliff. A CRM is `hydrate_on_match`, so on an
  // empty contact graph it mints ZERO contacts: connect HubSpot with ten
  // thousand records and `#data/contact` stays empty, by design (a CRM is your
  // COMPANY's list — mostly strangers). Correct, and it reads as broken.
  //
  // The strangers are already on disk — the reconcilers mirror every CRM contact
  // into `crm_record_mirror` regardless — and the sync already COUNTS them
  // (`last_cycle.skipped`). So this is not an import; it is a picker over data
  // Recued already holds. The user reaches in and says "this one is mine."
  //
  // ⛔ Both are USER-AUTHORITATIVE and MCP-RESERVED. Promoting a stranger into
  // the personal contact graph is a judgement about who you know — the same class
  // of decision as a merge, and not one an agent may make on your behalf.
  'contact.import.candidates': RpcMethodSpec<
    {
      /** `CONNECTION_SOURCE_ID(vendor, connection_name, 'contact')`. */
      source_id: string;
      /** Case-insensitive substring over name / email / company. */
      query?: string;
      /** Page offset into the (deterministically ordered) stranger list. */
      offset?: number;
      limit?: number;
    },
    {
      candidates: ReadonlyArray<ContactImportCandidate>;
      /** Strangers matching the query — the page is a window onto this. */
      total: number;
      /** Every mirrored record for this Source, stranger or not. The pair
       *  `(total, mirrored)` is what makes the cliff legible: "10,000 records,
       *  9,988 of whom you have never corresponded with". */
      mirrored: number;
    }
  >;
  'contact.import.promote': RpcMethodSpec<
    {
      source_id: string;
      /** The mirror rows to pull in — `CrmRecordMirrorRow.target_id`. */
      target_ids: ReadonlyArray<string>;
    },
    {
      /** Contacts MINTED. */
      created: number;
      /** Records that turned out to already be someone Recued knows — a benign
       *  race (the sync matched them between the list and the promote), not an
       *  error. */
      already_known: number;
      /** Per-record refusals, verbatim. A record with no email cannot be promoted:
       *  the CRM mirror carries no phone-keyed identity to fall back on. */
      failures: ReadonlyArray<string>;
    }
  >;

  // ── D-205 #5c — the manual vCard / CSV import ───────────────────
  //
  // An upload is a BATCH `contact.upsert` — the owner speaking, in bulk. It is NOT
  // a Source (no connection, no sync, no delete diff), so everything it writes
  // lands at the `manual` rung with the singleton `CONTACT_SOURCE_ID_MANUAL`.
  // Contributions upsert on `(contact_id, kind, source_id)`, which is exactly what
  // makes export → edit in a spreadsheet → re-upload work as MODIFY.
  //
  // Apply re-parses the file and checks the reviewed matches for selective updates.
  'contact.import.file_preview': RpcMethodSpec<
    { text: string },
    ContactImportFilePlan
  >;
  'contact.import.file_apply': RpcMethodSpec<
    {
      text: string;
      /** Booleans support the original add-only or apply-all clients. */
      apply_changes: ContactImportFileApplyChanges;
      occasions?: ReadonlyArray<ContactImportOccasionSelection>;
    },
    {
      added: number;
      changed: number;
      occasions_saved?: number;
      /** Existing contacts left untouched (the user declined the changes), plus any
       *  entry whose phone matched more than one contact — never guessed. */
      skipped: number;
      failures: ReadonlyArray<string>;
    }
  >;

  // ── Contact merge substrate (D-138 P1) ──────────────────────────
  //
  // Six rpcs covering the cross-platform reconciliation flow. All
  // local-UI / user-action only — explicitly excluded from the MCP
  // tool catalog and from any recipe-invokable allow-list. Channel
  // isolation is structural: merge decisions are user-authoritative,
  // not automatable by recipes or external AI agents. The MCP catalog
  // ratchet (`@recued/contracts/__tests__/mcp-catalog-ratchet`)
  // asserts the namespace stays excluded; regressions trip CI.

  /** List candidates from the server-internal merge-queue. Defaults
   *  to `status: 'pending'` ordered by `detected_at` descending. */
  'contact.merge.list': RpcMethodSpec<
    { status?: 'pending' | 'merged' | 'rejected'; limit?: number; cursor?: string } | void,
    { candidates: ContactMergeCandidate[]; next_cursor?: string }
  >;

  /** Confirm a merge: survivor absorbs loser(s)' platform_ids; loser
   *  rows get `merged_into` set; annotations + links rewrite to the
   *  survivor at merge transaction time; D-136 `cascadeForIdentity-
   *  Change` fires. For multi-way clusters, pass every candidate id
   *  whose pair is part of the merge — the substrate dedupes the
   *  losers from the candidate-graph edges. */
  'contact.merge.confirm': RpcMethodSpec<
    { candidate_ids: string[]; survivor_email: string },
    { survivor: ContactRecord; losers: ContactRecord[] }
  >;

  /** D-336 slice P — merge two contacts the owner names: `other_email` into
   *  `survivor_email`, as a confirmed merge does. Used where an address the
   *  owner gives one contact is already the other's. The merge is recorded as
   *  an owner candidate (`detected_by: 'owner'`), so the merge history lists it
   *  and it can be separated again. A contact with no address cannot keep
   *  itself over one that has one: the merged contact keeps a real address.
   *  `name` — the name the merged contact keeps, the owner's pick where the two
   *  names differ (the owner, 2026-11-01: "ask which name"). A merge projects
   *  each field's strongest value, so a contact added from a name, at the
   *  owner's rank and newer, would rename the one kept; the pick is written as
   *  the owner's own (`manual`) when the merge would project another. Slice P's open item
   *  (the owner: "Every field that differs"): `phone`, `company`, `birthday` and
   *  `anniversary` likewise, each one of the two contacts' values (refused otherwise, before
   *  anything merges). */
  'contact.merge.pair': RpcMethodSpec<
    {
      survivor_email: string; other_email: string; name?: string;
      phone?: string; company?: string; birthday?: string; anniversary?: string;
    },
    { survivor: ContactRecord; losers: ContactRecord[] }
  >;

  /** Mark as different (permanent) — writes one rejection row per
   *  surfaced candidate edge. Multi-way: writes ONLY the rejection
   *  edges that were actually surfaced as candidate rows in the
   *  cluster, NOT the transitive O(N²) closure. */
  'contact.merge.reject': RpcMethodSpec<
    { candidate_ids: string[]; rejected_by?: string },
    { candidates: ContactMergeCandidate[]; rejection_rows_written: number }
  >;

  /** Inspect the current merged group, or confirm separate groups and
   *  their connected-record ownership in one read snapshot. */
  'contact.merge.split_preview': RpcMethodSpec<
    { merged_email: string; other_email?: string }, ContactMergeSplitInspection
  >;
  /** Separate a merged branch, redistribute selected provider links and
   *  durably reject every cross-group duplicate pair in one transaction.
   *  Existing notes and links remain with their current contact. */
  'contact.merge.split': RpcMethodSpec<ContactMergeSplitRequest, { canonicals: ContactRecord[] }>;

  /** Power-user — explicitly remove a rejection edge. Reachable only
   *  from Settings → Contacts → Rejected pairs UI; not auto-callable
   *  from any other surface. */
  'contact.merge.undo_rejection': RpcMethodSpec<
    { email_a: string; email_b: string },
    { contact_a: ContactRecord | null; contact_b: ContactRecord | null }
  >;

  /** A.10 upstream-re-merge resolution. User picks Re-merge (substrate
   *  removes the rejection + queues a fresh merge candidate against
   *  the survivor) or Treat-as-deletion (rejection stays; canonical
   *  row keeps its remaining platform_ids). */
  'contact.merge.resolve_remerge_prompt': RpcMethodSpec<
    { prompt_id: string; resolution: 'remerge' | 'treat_as_deletion' },
    { result: 'queued_merge_candidate' | 'deletion_acknowledged' }
  >;

  /** D-138 P3 — Settings → Contacts → "Scan now". Triggers an
   *  immediate run of the `contact-merge-candidate-scan` housekeeping
   *  task. `mode: 'full'` resets the cursor to 0 first so the scan
   *  walks every non-tombstone contact (covers the install-over-
   *  existing-graph case); `mode: 'delta'` runs from the existing
   *  cursor (equivalent to Settings → Server → Housekeeping → Run
   *  Now for the same task id). The rpc returns once the scan
   *  yields/completes; per-iteration progress streams over the bus
   *  via `kind: 'merge_scan_progress'` so the focus-page renderer
   *  hydrates without per-iteration round-trips. */
  'contact.merge.scan_now': RpcMethodSpec<
    { mode?: 'delta' | 'full' } | void,
    {
      mode: 'delta' | 'full';
      iterated: number;
      surfaced_count: number;
      yield_reason?: 'budget_exhausted' | 'no_work';
    }
  >;

  // ── D-138 P5 — upstream-merge outbox (destructive vendor merge) ─
  //
  // Five rpcs cover the A.7 modal preview + outbox state-machine
  // surface. Local-UI only — `upstream_merge.*` is in
  // `MCP_RESERVED_RPC_PREFIXES` so MCP agents can never trigger a
  // destructive vendor mutation.
  //
  //   - `upstream_merge.describe` — render the modal preview
  //   - `upstream_merge.request`  — second-click confirm fires this;
  //                                 server creates outbox row + drives
  //                                 the state machine
  //   - `upstream_merge.retry`    — user-driven retry on a failed row;
  //                                 creates a fresh outbox row
  //   - `upstream_merge.discard`  — dismiss a failed row from the banner
  //   - `upstream_merge.list`     — surface failed rows for the banner
  'upstream_merge.describe': RpcMethodSpec<
    UpstreamMergeDescribeRequest,
    UpstreamMergeDescribeResponse
  >;

  'upstream_merge.request': RpcMethodSpec<
    UpstreamMergeRequestInput,
    UpstreamMergeRequestResponse
  >;

  'upstream_merge.retry': RpcMethodSpec<
    UpstreamMergeRetryInput,
    UpstreamMergeRetryResponse
  >;

  'upstream_merge.discard': RpcMethodSpec<
    UpstreamMergeDiscardInput,
    UpstreamMergeDiscardResponse
  >;

  'upstream_merge.list': RpcMethodSpec<
    UpstreamMergeListInput | void,
    UpstreamMergeListResponse
  >;

  // ── Connection substrate (D-125 Phase 2.1) ──────────────────────
  //
  // Core rpcs that own the `connection.*` lifecycle: list / enroll /
  // metadata update / verified credential rotation / delete / probe. Server is
  // authoritative — the durable
  // SQLite row lives in `backend/server/src/storage/connection-store
  // .ts`; the ext mirrors via the pair sync wire. Pair sync rides on
  // `contract.connection_record.*` (sync_transport: 'pair' per D-166;
  // D-168 retired the legacy SYNC_OBJECTS cloud route).
  //
  // Read paths return `ConnectionView` — auth-excluded by
  // construction (the projection in `connectionViewFromRow` strips
  // it). Write paths take `ConnectionAuth` plaintext over the secure
  // pair channel; the handler hands it off to storage as opaque
  // ciphertext-shaped bytes. P2.2 wires the actual HKDF sub-DEK
  // (`hkdf("connection-namespace-v1")`) for at-rest + pair-wire
  // confidentiality (D-168 retired cloud sync); until then storage
  // holds an opaque encoding (JSON.stringify + base64) that's still
  // excluded from views.

  /** Enumerate enrolled connections. Optional `kind` filter narrows
   *  to one of the three subspaces (mcp / api / notification). Newest
   *  `updated_at` first — drives the Settings → Connections list. */
  'collection.connection.list': RpcMethodSpec<
    { kind?: ConnectionKind } | void,
    {
      connections: ConnectionView[];
      /** Omitted when empty or unsupported. Entries are ordered by causal
       * insertion, newest first, and remain bounded to current enrolled rows. */
      credential_rotation_safe_stops?: ConnectionCredentialRotationSafeStopSummary[];
      /** Present on current servers, including as an empty array. Unresolved
       * post-ack checks survive reloads/tabs; successful checks are omitted so
       * their all-clear receipt is never replayed. */
      credential_post_safe_stop_verifications?:
        ConnectionCredentialPostSafeStopVerificationSummary[];
    }
  >;

  /** Owner-triggered, read-only setup assistance for an API connection form.
   *  The request deliberately carries NO credentials or free-form connection
   *  values: only a cleaned public HTTPS URL, the selected auth discriminant,
   *  and the closed-list keys of fields currently visible in the form. The
   *  server supplies labels and descriptions from its own catalog before
   *  invoking the owner's AI.
   *
   *  The response is advisory. Nothing is enrolled, no field is applied, and
   *  no provider page is fetched or submitted by this method. */
  'collection.connection.suggestSetup': RpcMethodSpec<
    {
      target_url: string;
      auth_type: ConnectionAuth['type'];
      field_keys: string[];
    },
    {
      shared_context: {
        target_url: string;
        auth_type: ConnectionAuth['type'];
        field_keys: string[];
      };
      guide: {
        provider_name: string;
        overview: string;
        field_suggestions: Array<{
          field_key: string;
          suggested_value?: string;
          guidance: string;
          confidence: 'high' | 'medium' | 'low';
        }>;
        steps: Array<{
          title: string;
          instruction: string;
          field_keys: string[];
        }>;
        cautions: string[];
      };
    }
  >;

  /** Create or replace a connection. ON CONFLICT (kind, name) the row
   *  is replaced in place — `enroll` is idempotent at the rpc layer —
   *  unless `if_name_taken` says otherwise.
   *  `probe?` carries the honest pre-probe baseline (`unknown`) written
   *  with the row. A host promising "Save and probe" follows a successful
   *  enroll with `collection.connection.probe`; that separation keeps a
   *  failed reachability/auth check from rolling back enrollment. */
  'collection.connection.enroll': RpcMethodSpec<
    {
      name: string;
      kind: ConnectionKind;
      subtype?: string;
      display_name: string;
      publisher_id?: string;
      config: Record<string, unknown>;
      auth: ConnectionAuth;
      /** Reuse a saved issuer app; its secret stays on the server. */
      oauth_app_id?: string;
      oauth_app_issuer?: import('../foundational-oauth.js').OAuthAppIssuer;
      /** D-165 P3.path-picker — optional sub-resource scope (default
       *  `/` = whole account). Canonicalized server-side. Omitting it
       *  on a re-enroll preserves the existing scope rather than
       *  widening to `/` (fail-safe). Set at enrollment only; the
       *  update rpc deliberately can't change it (re-scope = new
       *  connection, spec § Sub-resource gating). */
      subresource_path?: string;
      /** granted-scopes — the vendor-granted OAuth scopes from the just-
       *  completed dance (the dialog claims them off `completeVendorOAuth`).
       *  Persisted non-secret so pack-readiness can check coverage. Omitted
       *  on a non-oauth enroll or a token-refresh re-enroll → the existing
       *  set is preserved (never wiped to "unknown"). */
      granted_scopes?: string[];
      /** What a new connection does when one of its kind already has the name.
       *  `'refuse'`: `conflict` with `details.name_taken`. The connect form asks
       *  for it, because its own list can be out of date. `'replace'`: the owner
       *  chose that, and nothing of the saved one is kept. Omitted, the saved one
       *  is updated and keeps what this call leaves out, as when a script renews
       *  its sign-in. An older server ignores it. */
      if_name_taken?: 'refuse' | 'replace';
    },
    {
      connection: ConnectionView;
      /** What a check found while it was saved. `unknown` when there was none. */
      probe?: ConnectionHealth;
      /** kind=mcp: its pack is made from the server's tools. `deferred` when that could not be done yet; `reason` then says
       *  why, for the owner. */
      generated_pack?: { status: 'minted' | 'skipped' | 'deferred'; reason?: string };
    }
  >;

  /** Patch non-credential metadata on an existing connection. Identity
   *  (`kind`, `name`) is immutable; credentials use the dedicated verified
   *  rotation rpc below. The handler bumps `updated_at` so sync delta scans
   *  pick up the change. */
  'collection.connection.update': RpcMethodSpec<
    {
      name: string;
      kind: ConnectionKind;
      /** Optional optimistic-concurrency revision from the latest list read. */
      expected_updated_at?: number;
      patch: {
        display_name?: string;
        config?: Record<string, unknown>;
      };
    },
    { connection: ConnectionView }
  >;

  /** Verify a complete replacement credential against the provider before
   *  atomically swapping it into an existing connection. A failed check never
   *  mutates the saved row.
   *  This is a distinct method (rather than an update flag) so an older server
   *  rejects the request before writing anything. */
  'collection.connection.rotateCredentials': RpcMethodSpec<
    {
      /** Browser-minted idempotency key. The server durably claims it before
       * provider I/O so a lost reply can be reconciled without replaying the
       * credential. */
      attempt_id: string;
      name: string;
      kind: ConnectionKind;
      /** Optional optimistic-concurrency revision from the editor's list row. */
      expected_updated_at?: number;
      patch: {
        display_name?: string;
        config?: Record<string, unknown>;
        auth: ConnectionAuth;
      };
      /** Fresh vendor-reported scopes from an OAuth re-authorization. Omitted
       *  for static credentials and manual rotations that do not rescope. */
      granted_scopes?: string[];
      /** Optional trigger edit captured by the same form. Included here so
       *  credentials and triggers cannot report contradictory save outcomes. */
      match_patterns?: MessageMatchPattern[];
    },
    {
      connection: ConnectionView;
      verification: ConnectionCredentialVerification;
    }
  >;

  /** Reconcile a rotation whose reply was lost to a reload or reconnect.
   * Returns only closed lifecycle metadata; neither the candidate nor the
   * previously saved credential is recoverable through this read. */
  'collection.connection.credentialRotationStatus': RpcMethodSpec<
    { attempt_id: string; name: string; kind: ConnectionKind },
    { outcome: ConnectionCredentialRotationOutcome }
  >;

  /** Determine whether this exact connection still has server-owned provider
   * verification in flight and project a still-current bounded safe stop. No
   * attempt id, credential, endpoint value, or provider prose is returned;
   * this read gates sibling takeover and server-authoritative admin handoff. */
  'collection.connection.credentialRotationActivity': RpcMethodSpec<
    { name: string; kind: ConnectionKind },
    { activity: ConnectionCredentialRotationActivity }
  >;

  /** Record an explicit provider/administrator-fix acknowledgement for the
   * exact still-current safe stop. The opaque token supplies the compare-and-
   * set boundary: a newer attempt or rejection yields `superseded` and is
   * never cleared by this stale action. */
  'collection.connection.acknowledgeCredentialRotationSafeStop': RpcMethodSpec<
    {
      name: string;
      kind: ConnectionKind;
      acknowledgement_token: string;
    },
    { acknowledgement: ConnectionCredentialRotationSafeStopAcknowledgement }
  >;

  /** D-192 M4c-UI — read a connection's declared messenger `match_patterns`
   *  (the message→commitment trigger list). A dedicated read because the field
   *  is stripped from `ConnectionView` (`CONNECTION_VIEW_RESERVED_FIELDS` —
   *  server-side funnel config, never recipe-referenceable), so the Settings
   *  pattern editor cannot pre-populate from the list view. Returns `[]` for a
   *  connection with no patterns. Settings-only. */
  'collection.connection.getMatchPatterns': RpcMethodSpec<
    { name: string; kind: ConnectionKind },
    { match_patterns: MessageMatchPattern[] }
  >;

  /** D-192 M4c-UI — set a connection's messenger `match_patterns`. MERGES into
   *  the stored `config_json` (preserving `channel_id` / inbound secrets / all
   *  other config), unlike the wholesale-replace `update`. Re-validates with the
   *  same rule the enroll/update guard uses; an empty array clears the triggers.
   *  Echoes the saved list. Settings-only. */
  'collection.connection.setMatchPatterns': RpcMethodSpec<
    { name: string; kind: ConnectionKind; match_patterns: MessageMatchPattern[] },
    { match_patterns: MessageMatchPattern[] }
  >;

  /** Drop a connection by composite key. `deleted: false` when no
   *  matching row existed — the rpc itself stays 200 OK so callers
   *  can debounce against optimistic deletions.
   *
   *  D-192 source-data-removal — `remove_mirror_data: true` (the opt-in
   *  "also remove the [N] records" checkbox, default off) additionally
   *  hard-deletes the connection's mirrored warehouse records + their
   *  live-derived data (annotations/links/enrichments/edges) via the
   *  per-Source purge; `purged` returns the per-facet counts. Audit /
   *  memory provenance is preserved regardless (spec § 3 "Never" tier). */
  'collection.connection.delete': RpcMethodSpec<
    { name: string; kind: ConnectionKind; remove_mirror_data?: boolean },
    // D-320 phase 3 (3b) — and any webhook door the delete moved.
    { deleted: boolean; purged?: ConnectionDataPurgeSummary; webhook_doors?: DishWebhookDoorChange[] }
  >;

  /** D-192 source-data-removal slice 3c — the "[N] records" preview for the
   *  removal-confirm dialog's "also remove the mirrored data" checkbox. The
   *  read-only COUNT twin of the `delete` purge: sums the primary mirror /
   *  work-entity records the connection owns PLUS its D-190 CRM
   *  platform-reference rows (per-connection `target_id` prefix cut) — the
   *  same quorum `remove_mirror_data: true` would delete, counted not removed.
   *  `count` is the primary-record total (the live-derived cascade —
   *  annotations / links / enrichments / edges — follows the records and is not
   *  surfaced in the label). Read-only, no gate; returns 0 for a non-api /
   *  missing / mirror-less connection. Settings-only. */
  'collection.connection.previewPurge': RpcMethodSpec<
    { name: string; kind: ConnectionKind },
    { count: number }
  >;

  /** D-165 follow-on — grant an operation GROUP on a connection (the
   *  user-facing surface that makes `write→ask` reachable: write/admin/
   *  destructive ops are never auto-granted at enrollment — Invariant 3 —
   *  so a recipe targeting `deal.create` / `contact.update` denies with
   *  `operation_not_granted` until its group is granted here). Persists to
   *  the durable per-connection grant store + re-derives the live operation
   *  profile (read-tier auto-grant ∪ granted groups) so the next gateway
   *  dispatch admits→ask. `group_id` must be a group the connection's catalog
   *  declares (`bad_request` otherwise). Returns the updated grant view. */
  'collection.connection.grantOperationGroup': RpcMethodSpec<
    { name: string; kind: ConnectionKind; group_id: string },
    OperationGroupGrantView
  >;

  /** D-165 follow-on — revoke a previously-granted operation group. Removes
   *  it from the durable grant store + re-derives the profile (the group's
   *  write ops fall back out of `allowed_operations`; read-tier ops stay,
   *  auto-granted). Revoking an ungranted group is a no-op. */
  'collection.connection.revokeOperationGroup': RpcMethodSpec<
    { name: string; kind: ConnectionKind; group_id: string },
    OperationGroupGrantView
  >;

  /** D-165 follow-on — read a connection's operation-group grant view: every
   *  group its catalog declares, each flagged `granted`, plus the resulting
   *  `allowed_operations`. The Settings → Connections grant UI renders from
   *  this. Pure read — no mutation. */
  'collection.connection.listOperationGroups': RpcMethodSpec<
    { name: string; kind: ConnectionKind },
    OperationGroupGrantView
  >;

  // ── D-201 Slices 1 / 5A / 5B2B — owner-only inbound webhooks ─────
  //
  // These methods configure an ingress and its encrypted credential versions.
  // Slice 5A adds manual vendor-confirmation and explicit enable/disable. The
  // entire `webhook.` namespace is MCP-reserved because both its
  // topology reads and credential/lifecycle writes are owner control-plane
  // operations. Slice 5B2B adds content-bounded delivery inspection plus
  // eligibility-only retention and guarded retirement controls.

  'webhook.ingress.list': RpcMethodSpec<
    { include_retired?: boolean } | void,
    WebhookIngressListResponse
  >;

  'webhook.ingress.get': RpcMethodSpec<
    { ingress_id: string },
    { ingress: WebhookIngressView | null }
  >;

  'webhook.ingress.create': RpcMethodSpec<
    WebhookIngressCreateRequest,
    { ingress: WebhookIngressView }
  >;

  'webhook.ingress.update': RpcMethodSpec<
    WebhookIngressUpdateRequest,
    { ingress: WebhookIngressView }
  >;

  'webhook.ingress.credentials.write': RpcMethodSpec<
    WebhookIngressCredentialWriteRequest,
    WebhookIngressCredentialWriteResponse
  >;

  'webhook.ingress.credentials.retire': RpcMethodSpec<
    WebhookIngressCredentialRetireRequest,
    { ingress: WebhookIngressView }
  >;

  'webhook.ingress.manual.confirm': RpcMethodSpec<
    WebhookIngressManualConfirmRequest,
    { ingress: WebhookIngressView }
  >;

  'webhook.ingress.registration.reconcile': RpcMethodSpec<
    WebhookIngressRegistrationReconcileRequest,
    { ingress: WebhookIngressView }
  >;

  'webhook.ingress.enable': RpcMethodSpec<
    WebhookIngressEnableRequest,
    /** D-201 Slice 10AC (10AA finding 19) — `webhook_doors`: the doors
     *  switching it on opened, and what each may now do (`DISH_WEBHOOK_DOOR_RPCS`
     *  announces them). Absent when none moved, and from a server before 10AC. */
    { ingress: WebhookIngressView; webhook_doors?: DishWebhookDoorChange[] }
  >;

  'webhook.ingress.disable': RpcMethodSpec<
    WebhookIngressDisableRequest,
    { ingress: WebhookIngressView }
  >;

  'webhook.delivery.expectation.set': RpcMethodSpec<
    import('../webhook-delivery-expectation.js').WebhookDeliveryExpectationSetRequest,
    { ingress: WebhookIngressView }
  >;

  /** D-201 Slice 10AF (the owner's rulings of 2026-11-20) — open or close one
   *  recipe's door on its webhook's card. `webhook_doors`: what an opened door
   *  may now do (`DISH_WEBHOOK_DOOR_RPCS` announces it); a close moves none
   *  the owner needs told. */
  'webhook.ingress.door.set': RpcMethodSpec<
    WebhookIngressDoorSetRequest,
    { ingress: WebhookIngressView; webhook_doors?: DishWebhookDoorChange[] }
  >;

  /** D-201 Slice 10AL (10AI finding 21) — the owner removed the endpoints
   *  Recued stopped trying to remove (`stray_endpoints_given_up`). */
  'webhook.ingress.strays.dismiss': RpcMethodSpec<
    WebhookIngressStraysDismissRequest,
    { ingress: WebhookIngressView }
  >;

  'webhook.ingress.test.deliver': RpcMethodSpec<
    WebhookIngressTestDeliveryRequest,
    WebhookIngressTestDeliveryResponse
  >;

  'webhook.ingress.retire': RpcMethodSpec<
    WebhookIngressRetireRequest,
    WebhookIngressRetireResponse
  >;

  'webhook.delivery.list': RpcMethodSpec<
    WebhookDeliveryListRequest,
    WebhookDeliveryListResponse
  >;

  'webhook.delivery.get': RpcMethodSpec<
    WebhookDeliveryGetRequest,
    { detail: WebhookDeliveryDetailView }
  >;

  'webhook.delivery.event.get': RpcMethodSpec<
    WebhookDeliveryEventGetRequest,
    { event: WebhookDeliveryEventPayloadView }
  >;

  'webhook.delivery.rejected.list': RpcMethodSpec<
    WebhookRejectedDeliveryListRequest,
    WebhookRejectedDeliveryListResponse
  >;

  'webhook.delivery.retention.prune': RpcMethodSpec<
    WebhookDeliveryRetentionPruneRequest,
    WebhookDeliveryRetentionPruneResponse
  >;

  /** D-201 (2026-11-28) — keep one delivery past retention ("Keep this message"), or stop keeping it.
   *  Owner only. */
  'webhook.delivery.keep': RpcMethodSpec<
    WebhookDeliveryKeepRequest,
    WebhookDeliveryKeepResponse
  >;

  /** D-201 Slice 10B — one ingress's unresolved dead letters, newest first,
   *  with the server's count against its review limit. Owner only. */
  'webhook.delivery.dead_letter.list': RpcMethodSpec<
    WebhookDeadLetterListRequest,
    WebhookDeadLetterListResponse
  >;

  /** D-201 Slice 10B — try a dead letter again under its original event,
   *  target and run ids; its authority is re-derived when it runs. Owner only. */
  'webhook.delivery.dead_letter.requeue': RpcMethodSpec<
    WebhookDeadLetterActionRequest,
    WebhookDeadLetterActionResponse
  >;

  /** D-201 Slice 10B — close a dead letter with the owner's reason: a reviewed
   *  end, never a deletion or a claim that a recipe ran. Owner only. */
  'webhook.delivery.dead_letter.resolve': RpcMethodSpec<
    WebhookDeadLetterActionRequest,
    WebhookDeadLetterActionResponse
  >;

  /** D-166 override-write path — author an actor-scoped tightening row at
   *  `(actor, ingredient_id, operation_id?)`. Every field (`denied`,
   *  `approval`, `max_risk_without_approval`, `timeout_ms`, `cache_ttl_ms`)
   *  composes through the existing tightening-only lattice; a net-looser write
   *  is rejected with `contract_write_loosens`.
   *
   *  D-211's owner replacement of pack `{risk, approval}` is deliberately NOT
   *  stored here; the actorless exact-operation `collection.operation.*`
   *  family below owns it. `actor` must be a known Actor kind;
   *  `ingredient_id` a catalog-form ingredient slug;
   *  `operation_id` (when present) a declared operation's fully-qualified id
   *  (`<slug>.<op>`) — omit it for an ingredient-wide override. The `policy`
   *  must set at least one stored field (use `deleteOverride` to clear).
   *  Settings-only (`collection.contract.*`
   *  is reserved out of the MCP catalog). Returns the written row. Reserved
   *  `not_configured` when no contract store / catalog is wired (db-less
   *  harness). */
  'collection.contract.upsertOverride': RpcMethodSpec<
    { actor: Actor; ingredient_id: string; operation_id?: string; policy: OverridePolicyInput },
    OverrideView
  >;

  /** D-166 override-write path — delete an actor-scoped tightening row,
   *  reverting that key to the connection-keyed grant floor. Deleting an absent
   *  override is a no-op (`deleted:false`). Does NOT re-validate
   *  the ingredient/operation against the catalog (an override for a
   *  since-uninstalled ingredient must still be removable). Settings-only. */
  'collection.contract.deleteOverride': RpcMethodSpec<
    { actor: Actor; ingredient_id: string; operation_id?: string },
    { deleted: boolean }
  >;

  /** D-166 override-write path — list authored override rows, optionally
   *  filtered to one `ingredient_id` (the inventory UI's per-ingredient view).
   *  `ingredient_id` is the SECOND key segment (not a scan prefix), so the filter
   *  is applied post-scan over the whole scope — fine at contract storage-scale
   *  (≤ ~175 rows). Pure read. Settings-only. */
  'collection.contract.listOverrides': RpcMethodSpec<
    { ingredient_id?: string } | void,
    { overrides: OverrideView[] }
  >;

  /** D-166 override-write path (Slice A2) — the override picker's catalog
   *  source: every catalog-form ingredient + its declared operations, projected
   *  from the manifest registry (NOT `contract.installed_ingredient`, which is
   *  empty until the D-165 P3 install planner). Drives the Settings → Advanced
   *  ingredient → operation selection; the returned `operation_id` is the
   *  fully-qualified `<slug>.<op>` the UI passes straight to `upsertOverride`.
   *  Pure read. Settings-only. */
  'collection.contract.listCatalogOperations': RpcMethodSpec<
    void,
    { ingredients: CatalogIngredientView[] }
  >;

  /** D-247 D13 + D11 — which ops ran ONLY because a granted recipe covered them,
   *  over one bounded window. ONE aggregate per RENDER, never per row: the grant
   *  matrix would otherwise ask this once per cell.
   *
   *  ⛔ `window_days` COMES BACK, and the copy must use it. `data.audit` is
   *  quota'd and evicts oldest-first, so a count of 0 means NOT IN THE RETAINED
   *  WINDOW — never "never used". `oldest_scanned_at` says how far back the
   *  ledger actually reaches; when it is newer than the window start, retention
   *  rather than inactivity bounded the answer.
   *
   *  ⚠ An op with no coverage-admitted run is ABSENT from `operations`, not
   *  present with a zero — a caller cannot accidentally render a confident zero
   *  for an op the ledger simply never mentioned.
   *
   *  D-327 — `contract_id` narrows `count` / `recipes` to the runs made under that
   *  agreement. `could` is not narrowed: which recipes the agreement allows is the
   *  caller's to apply, from the same grant rows its page shows. */
  'contract.recipeOpUsage': RpcMethodSpec<
    { window_days?: number; contract_id?: string },
    {
      operations: Array<{
        operation_id: string;
        /** D11's STATIC half — recipe ids whose bodies dispatch this op, derived
         *  from `buildRecipeOpDependencyIndex`. "Which recipes COULD reach it." */
        could: string[];
        /** D11's ACTUAL half — how many dispatches reached it ONLY because a
         *  recipe covered them, inside `window_days`. */
        count: number;
        /** The covering recipes for those dispatches, by wire name. */
        recipes: string[];
      }>;
      window_days: number;
      oldest_scanned_at: number | null;
      /** Recipes whose closure could not be derived, so their "could" is unknown
       *  rather than empty. ⛔ The copy must not render an absence here as
       *  "nothing uses this" — a templated dispatch is unknowable, not idle. */
      underivable: string[];
      /** What else a recipe needs before an app's contract can run it: the switches of the owner's data its own
       *  steps touch, by grant entry ("data.mail"). Allowing a recipe allows its steps, never that data. `always`:
       *  every run is refused without it; else only one that reaches the step, `when` saying for what if it is one
       *  use of it ("to attach files"). Only recipes that need one. Absent from a server that does not say. */
      needs?: Array<{ recipe_id: string; switches: Array<{ entry: string; always: boolean; when?: string }> }>;
    }
  >;

  /** D-211 — list every loaded pack operation, including the one slug-keyed
   * operation of simple-form ingredients, for the global owner-default editor. */
  'collection.operation.listOperations': RpcMethodSpec<
    void,
    { ingredients: OwnerOperationIngredientView[] }
  >;

  /** D-211 — replace the pack-authored risk and/or approval for one operation
   * globally. This owner action has no actor or contract-id dimension. */
  'collection.operation.upsertOwnerOverride': RpcMethodSpec<
    {
      ingredient_id: string;
      operation_id: string;
      policy: OwnerOperationPolicyInput;
    },
    OwnerOperationView
  >;

  /** D-211 — remove the global owner replacement and return to pack defaults. */
  'collection.operation.deleteOwnerOverride': RpcMethodSpec<
    { ingredient_id: string; operation_id: string },
    { deleted: boolean }
  >;

  /** D-211 — list global owner operation replacements, optionally by ingredient. */
  'collection.operation.listOwnerOverrides': RpcMethodSpec<
    { ingredient_id?: string } | void,
    { overrides: OwnerOperationView[] }
  >;

  /** D-410 slice 9, part 2 — test an op's declaration against one record (§3.4, 10): Recued reads it through the pack's
   *  own read on `connection`, and the owner says what they see for it at the vendor. Kept, proven or not, replacing
   *  the op's earlier test. */
  'collection.operation.proveTerms': RpcMethodSpec<
    { ingredient_id: string; operation_id: string; connection: string; record: StatedRecord },
    { proof: StoredOpProof }
  >;

  /** D-410 slice 9, part 2 — every tested op of an ingredient, for its pack's page. */
  'collection.operation.listProofs': RpcMethodSpec<{ ingredient_id: string }, { proofs: StoredOpProof[] }>;

  /** D-410 ruling 16 — one check of the owner's own for an op (§3.8): a source and its matches, or none, which turns
   *  the Recued checks it names off. One that replaces or turns off Recued's is written only past its warning
   *  (`owner_check_confirm`, `details.words`); `confirm: true` acknowledges it. */
  'collection.operation.upsertOwnerCheck': RpcMethodSpec<
    { ingredient_id: string; operation_id: string; check: OwnerCheckInput; confirm?: boolean },
    { check: OwnerCheck & { stale?: true } }
  >;

  /** D-410 ruling 16 — remove one of the owner's checks. */
  'collection.operation.deleteOwnerCheck': RpcMethodSpec<
    { ingredient_id: string; operation_id: string; check_id: string },
    { deleted: boolean }
  >;

  /** D-410 ruling 16 — an ingredient's checks of the owner's own, each marked stale when a pack update set aside what
   *  it replaces, and the rows that cannot be read as one. */
  'collection.operation.listOwnerChecks': RpcMethodSpec<
    { ingredient_id: string },
    { checks: Array<OwnerCheck & { stale?: true; test?: StoredOwnerCheckTest; tested?: true }>; unreadable: string[] }
  >;

  /** D-410 ruling 16, part 3 — test one of the owner's checks on a real example (§3.8; §3.4, 10): Recued reads the
   *  evidence for the example call itself, and tries every wrong call against it. Kept, proven or not, replacing the
   *  check's last test; only a proven test lets it vouch. `connection`: what the source reads on, when the check
   *  names none. Part 5c-3 — a colleague's yes takes no example: its test is a test ask emailed to each of them, kept
   *  waiting until their answers, each proven theirs as a real one is, decide it. */
  'collection.operation.testOwnerCheck': RpcMethodSpec<
    { ingredient_id: string; operation_id: string; check_id: string; example?: OwnerCheckExample; connection?: string },
    { test: StoredOwnerCheckTest }
  >;

  /** D-410 ruling 16, part 5 — the owner's own recipes a check may take its evidence from (installed or saved here),
   *  each proven as a check on it is when written: it only reads, asks no AI, and reads none of Recued's own stores. */
  'collection.operation.ownerCheckRecipes': RpcMethodSpec<Record<string, never>, { recipes: OwnerCheckRecipeOption[] }>;

  /** D-410 ruling 16, part 5c-3 — the runs waiting for a colleague's yes, oldest first. Approvals lists each with Cancel
   *  and no Approve: the owner answering in their place would be the owner's word, not the check. */
  'collection.operation.listPersonWaits': RpcMethodSpec<Record<string, never>, { waits: OwnerCheckPersonWait[] }>;

  /** D-410 ruling 16, part 5c-3 — stop waiting for a colleague's yes. The run goes on and the gate refuses the action,
   *  saying the owner stopped waiting; a late reply then answers nothing. `cancelled: false` when it no longer waits. */
  'collection.operation.cancelPersonWait': RpcMethodSpec<{ ask_id: string }, { cancelled: boolean }>;

  /** D-410 ruling 22, slice 1c — email a colleague's ask again, to each colleague it reached, at most once an hour
   *  (`OWNER_CHECK_PERSON_REMIND_AFTER_MS`) unless they wrote back since. It never answers for them: only their reply
   *  does. */
  'collection.operation.remindPersonWait': RpcMethodSpec<{ ask_id: string }, OwnerCheckPersonRemindOutcome>;

  /** D-410 slice 10, the digest's third step, its second part — how many of the owner's own settings stand apart from
   *  Recued's proposals (§8; §3.4, 9; §3.8), counted as the gate reads them now and as the digest says them, for the
   *  Packs page. Throws when a pack cannot be read: never a smaller count. */
  'collection.operation.countOwnerSettings': RpcMethodSpec<Record<string, never>, OwnerSettingsCount>;

  /** D-321 — the owner's choice, for one cli catalog's tool, of what a run does
   * when the installed version is outside the range the pack was tested with, or
   * cannot be read: refuse, or warn and run. Replaces the pack's declared
   * default. The server stamps the pack's current `version` block, so a pack
   * update that changes the range or the default makes the choice stale and
   * the pack's default applies again. */
  'collection.operation.upsertOwnerToolVersion': RpcMethodSpec<
    { ingredient_id: string; outside: CliVersionOutside },
    OwnerToolVersionView
  >;

  /** D-321 — remove the owner's choice for a tool; its pack's default applies. */
  'collection.operation.deleteOwnerToolVersion': RpcMethodSpec<
    { ingredient_id: string },
    { deleted: boolean }
  >;

  /** D-321 — where a cli catalog's program is, as the owner set it on the pack's
   * page: the server runs that file instead of looking on its PATH, with its
   * folder added at the end of that program's PATH. The file must be named like
   * the program and be one the server can run; never parameters
   * (`owner-tool-path.ts`). */
  'collection.operation.upsertOwnerToolPath': RpcMethodSpec<
    { ingredient_id: string; path: string },
    OwnerToolPathView
  >;

  /** D-321 — remove the location; the server looks on its PATH again. */
  'collection.operation.deleteOwnerToolPath': RpcMethodSpec<
    { ingredient_id: string },
    { deleted: boolean }
  >;

  /** D-166 contract_id lifecycle — mint a `contract.contract_definition.<id>`
   *  row (the gating piece: until a contract is minted, the use-resolution
   *  overlay over `.<contract_id>` rows is inert). The user supplies
   *  `display_name` + a `scope` (an empty/absent axis is a wildcard) and
   *  optionally `expiry_at` (epoch-ms) / `max_uses` (integer ≥ 1, seeds
   *  `uses_remaining`) / `approved_actions_template`. `minted_by` is stamped
   *  server-side from the authenticated client's display name (provenance);
   *  `contract_id` + `minted_at` are store-generated. The row is authoritative —
   *  mint / list / revoke are real over the contract store immediately. (The
   *  overlay resolver consults a definition by the dispatch's own `contract_id`,
   *  so a minted id governs — and revoke kills — a live dispatch only once the
   *  MCP-token ↔ minted-contract binding lands; that binding is the follow-on, not
   *  this surface.) Returns the minted row + its resolved `lifecycle_state`.
   *  Settings-only (`collection.contract.*` is reserved out of the MCP catalog —
   *  an agent must never mint itself a contract). Reserved `not_configured` when
   *  no contract store is wired (db-less harness). */
  'collection.contract.mintContract': RpcMethodSpec<
    MintContractRequest,
    ContractDefinitionView
  >;

  /** D-166 contract_id lifecycle — revoke a minted contract, stamping
   *  `revoked_at` + `revocation_reason` (→ the contract is inert at the next
   *  gateway dispatch). Idempotent: re-revoking preserves the FIRST revocation's
   *  provenance. `reason` is optional (defaults to a Settings marker). Rejects
   *  `not_found` when `contract_id` names no row. Returns the resulting row + its
   *  (now `revoked`) `lifecycle_state`. Settings-only. */
  'collection.contract.revokeContract': RpcMethodSpec<
    { contract_id: string; reason?: string },
    ContractDefinitionView
  >;

  /** D-187 §6 (step 7 follow-on) — REPLACE an existing contract's level-1
   *  `door_types` IN PLACE (no re-mint, so the `contract_id` + any bound MCP
   *  token survive — a re-mint would change the id and break the binding). The
   *  level-1 door-type axis 3c flips per door (the §3.0 "door on/off" switch).
   *  `door_types` is REQUIRED: `[]` clears the restriction (wildcard), a
   *  non-empty array restricts to those door types. Rejects `bad_request` on a
   *  bad door-type member / the reserved owner id, `not_found` when `contract_id`
   *  names no STANDING contract (a gate-consumed session / delegation grant is
   *  never a door — door types live only on standing contracts). Broadcasts
   *  `contract.contract_definition_changed` (op `update`) so every paired client's
   *  door surface re-lists. Returns the updated row + its `lifecycle_state`.
   *  Settings-only (`collection.contract.*` is reserved out of the MCP catalog). */
  'collection.contract.setReadSpheres': RpcMethodSpec<{ contract_id: string; read_spheres: import('../assets.js').Sphere[] | null }, ContractDefinitionView>;
  'collection.contract.setDoorTypes': RpcMethodSpec<
    SetContractDoorTypesRequest,
    ContractDefinitionView
  >;
  /** D-327 — replace a standing agreement's limits in place (see
   *  {@link SetContractLimitsRequest}). `not_found` for anything that is not an
   *  editable standing agreement; `bad_request` for a bad value, a period with
   *  no count, or an agreement that is already revoked. Broadcasts
   *  `contract.contract_definition_changed` (op `update`). Settings-only. */
  'collection.contract.setLimits': RpcMethodSpec<
    SetContractLimitsRequest,
    ContractDefinitionView
  >;

  /** D-423 — what a contract's page says about the emails that sign in (see
   *  {@link SignInMailView}): whether its app reads mail, about how many came
   *  lately, and what the app is told. `not_found` for anything that is not a
   *  standing contract. Settings-only. */
  'collection.contract.signInMail': RpcMethodSpec<
    { contract_id: string },
    SignInMailView
  >;
  /** What this contract's app called lately, the newest first, twenty at a
   *  time (see {@link ContractCallsView}). Also of a contract that is revoked or
   *  gone: what it did before stands in the audit. Settings-only. */
  'collection.contract.calls': RpcMethodSpec<
    { contract_id: string; before?: { at: number; id: string } },
    import('../contract-definition.js').ContractCallsView
  >;
  /** D-423 — what this contract's app is told below an email that brings a
   *  sign-in code or a password link (see {@link SetContractSignInMailRequest}).
   *  `not_found` for anything that is not a standing contract; `bad_request` for
   *  a value that is not a choice. Broadcasts `contract.contract_definition_changed`
   *  (op `update`). Settings-only. */
  'collection.contract.setSignInMail': RpcMethodSpec<
    SetContractSignInMailRequest,
    ContractDefinitionView
  >;

  /** D-166 contract_id lifecycle — list every minted contract, newest first
   *  (`minted_at` descending), each with its server-resolved `lifecycle_state`
   *  (`active` / `revoked` / `expired` / `exhausted`) so the Settings → Privacy →
   *  Contracts UI renders the status pill without a client clock. Pure read.
   *  Settings-only.
   *
   *  D-177 N.13 (P6c — the P6a codex LOW) — optional `grant_kind`
   *  discrimination: `'standing'` returns only standing contracts (rows
   *  carrying no gate-grant kind), `'session'` / `'delegation'` only that
   *  gate-grant family. Absent ⇒ every row (the pre-P6c contract — grant rows
   *  deliberately surface for visibility + revoke). Unknown future
   *  D-196 widens the filter vocabulary so Seller surfaces can ask for
   *  customer templates / instances explicitly. Unknown future `grant_kind`
   *  vocabulary on a JSON row appears ONLY in the unfiltered listing (fail
   *  closed — never misfiled under `'standing'`). `exclude_derived_doors` and
   *  `derived_doors_only` provide complementary paged partitions for ordinary
   *  authored contracts versus server-managed reception/webhook contracts. */
  'collection.contract.listContracts': RpcMethodSpec<
    ContractListRequest | void,
    ContractListResponse
  >;

  /** D-186 Slice C — the live-control "Active passes" list: every ACTIVE
   *  `grant_kind: 'session'` row, projected to a compact render shape
   *  (what it permits · mode · remaining TTL · budget), soonest-expiring
   *  first. `channel_session_id`, when present, narrows to one session (the
   *  future per-chat surface); absent ⇒ every active session grant owner-wide
   *  (the global Runs bubble). Only `active` rows surface — revoked / expired /
   *  exhausted drop off (the "auto-retire" the bubble shows). A session grant
   *  is never a bearer secret (N.3), so the view carries no payload/projection
   *  hashes. Owner-surface only, reserved out of MCP with the rest of
   *  `collection.contract.`. Pure read. */
  'collection.contract.session_grant.list': RpcMethodSpec<
    SessionGrantListRequest | void,
    SessionGrantListResponse
  >;

  /** D-186 Slice C — early-revoke ONE active session grant (the "Active
   *  passes" Revoke button): stamps `revoked_at` so the grant is inert at the
   *  next gate match (future matching ops re-ask). SESSION-SCOPED — rejects
   *  `not_found` when `contract_id` names no row OR names a non-session row (a
   *  standing contract / delegation rule is revoked from Settings → Privacy →
   *  Contracts via `revokeContract`, never here). Revoke is a TIGHTENING, so an
   *  in-flight already-admitted op is unaffected (that is `execution.kill`'s
   *  job). Returns the now-`revoked` view. Broadcasts
   *  `contract.contract_definition_changed` so every paired client's bubble
   *  re-lists. Owner-surface only, reserved out of MCP. */
  'collection.contract.session_grant.revoke': RpcMethodSpec<
    SessionGrantRevokeRequest,
    SessionGrantView
  >;

  /** D-177 N.13 (P6c) — list the staged-trust delegation-rule suggestions
   *  (every state; the "Suggested rules" panel filters/sections —
   *  most-recently-updated first, the suggestion store's order). Suggestions
   *  are NEVER serialized into model-visible context (N.9.1): this read is
   *  owner-surface only, reserved out of MCP with the rest of
   *  `collection.contract.`. Pure read. Reserved `not_configured` when no
   *  contract store is wired (db-less harness). */
  'collection.contract.listDelegationSuggestions': RpcMethodSpec<
    void,
    { suggestions: DelegationRuleSuggestionRow[] }
  >;

  /** D-177 N.13 (P6c) — accept an open delegation-rule suggestion: mint the
   *  `grant_kind: 'delegation'` rule FROM THE STORED SNAPSHOT (what the card
   *  showed — the `SessionGrantOffer` snapshot-at-raise posture; the mint
   *  re-validates the snapshot's tier ∈ `DELEGATION_RULE_RISK_TIERS` and
   *  refuses any session binding), flip the suggestion `state: 'accepted'`,
   *  audit reserve-class `delegation_rule_minted`, and broadcast
   *  `contract.contract_definition_changed` + the suggestion-resolved kind.
   *  `ttl_ms` / `max_uses` TIGHTEN the code-constant bounds
   *  (`DELEGATION_RULE_TTL_MS` 30 d / `DELEGATION_RULE_MAX_USES` 100) —
   *  values above the ceiling reject `bad_request` (a wider rule is
   *  unrepresentable). Idempotent across at-least-once retries: the rule's
   *  `approved_action_ref` anchors on the suggestion `key_hash`, so a retry
   *  returns the already-minted rule instead of minting a twin. Rejects
   *  `not_found` for an unknown key, `bad_request` for a dismissed key
   *  (dismissal is per-key permanent) or a snapshot that cannot mint.
   *  Owner-surface only, reserved out of MCP (an agent must never promote
   *  its own suggestion — N.9.7: only the human mints). */
  'collection.contract.acceptDelegationSuggestion': RpcMethodSpec<
    { key_hash: string; ttl_ms?: number; max_uses?: number },
    { rule: ContractDefinitionView; suggestion: DelegationRuleSuggestionRow }
  >;

  /** D-177 N.13 (P6c) — dismiss an open delegation-rule suggestion: per-key
   *  PERMANENT (the learner never re-opens a dismissed key; `recipe_hash` in
   *  the key re-arms naturally on recipe update via a fresh key). Idempotent
   *  on an already-dismissed key; rejects `not_found` for an unknown key and
   *  `bad_request` for an accepted one (the rule exists — revoke the RULE
   *  via `revokeContract` instead). Broadcasts the suggestion-resolved kind
   *  so every paired client's panel drops the card. Owner-surface only,
   *  reserved out of MCP. */
  'collection.contract.dismissDelegationSuggestion': RpcMethodSpec<
    { key_hash: string },
    { suggestion: DelegationRuleSuggestionRow }
  >;

  /** D-177 N.11 rule 5 (5.c, slice C) — list the utterance-derived
   *  scoped-grant proposals (every state; the card surface filters by state
   *  + session — most-recently-updated first). Proposals are NEVER
   *  serialized into model-visible context (N.9.1): owner-surface only,
   *  reserved out of MCP with the rest of `collection.contract.`. */
  'collection.contract.listScopedGrantSuggestions': RpcMethodSpec<
    void,
    { suggestions: ScopedGrantSuggestionRow[] }
  >;

  /** D-177 N.11 rule 5 (5.c, slice C) — accept an open scoped-grant
   *  proposal: mint the `grant_kind: 'session'` / `grant_mode: 'scoped'`
   *  grant FROM THE STORED SNAPSHOT (what the card showed), bound to the
   *  proposal's chat session + the resolved catalog op + ONE live-validated
   *  connection (single enrolled candidate auto-filled, multiple require
   *  `connection_name`, none ⇒ `bad_request` — unmintable, 5.c). `ttl_ms` /
   *  `max_uses` TIGHTEN the card's bounds (the snapshot TTL / the
   *  `SCOPED_GRANT_MAX_USES_DEFAULT` budget). Idempotent across
   *  at-least-once retries via the grant's `approved_action_ref` anchor.
   *  Returns the rule-7 sentence actually enforced. Owner-surface only,
   *  reserved out of MCP (the model can never accept its own proposal —
   *  N.9.7). */
  'collection.contract.acceptScopedGrantSuggestion': RpcMethodSpec<
    { key_hash: string; connection_name?: string; ttl_ms?: number; max_uses?: number },
    {
      grant: ContractDefinitionView;
      suggestion: ScopedGrantSuggestionRow;
      sentence: string;
    }
  >;

  /** D-177 N.11 rule 5 (5.c, slice C) — dismiss an open scoped-grant
   *  proposal: per-key permanent for the session (a re-utterance of the
   *  same request raises no new card). Idempotent on an already-dismissed
   *  key; `bad_request` for an accepted one (revoke the GRANT via
   *  `revokeContract` instead). Owner-surface only, reserved out of MCP. */
  'collection.contract.dismissScopedGrantSuggestion': RpcMethodSpec<
    { key_hash: string },
    { suggestion: ScopedGrantSuggestionRow }
  >;

  // ── D-202 — quality-delegation suggest→accept + governance ──────
  //
  // The second delegation axis's #contracts surface: the owner accepts/dismisses
  // (Slice 1) learner-surfaced quality-delegation suggestions and lists/revokes
  // the minted grants (coarse (recipe, op) governance, §5). Owner-surface only,
  // reserved out of MCP with the rest of `collection.contract.` (an agent must
  // never promote its own quality suggestion, §12.4).
  /** List every quality-delegation suggestion (all states; the panel sections).
   *  Owner-surface only. */
  'collection.contract.listQualityDelegationSuggestions': RpcMethodSpec<
    void,
    { suggestions: QualityDelegationSuggestionRow[] }
  >;
  /** Accept an open quality-delegation suggestion: mint the
   *  `grant_kind: 'quality_delegation'` grant FROM THE STORED SNAPSHOT (coarse
   *  (recipe, op) grain — no payload identity), flip the suggestion
   *  `state: 'accepted'`, audit reserve-class `quality_delegation_minted`, and
   *  broadcast `contract.contract_definition_changed`. A quality delegation is
   *  STANDING; the OPTIONAL `ttl_ms` self-expires with NO ceiling (the
   *  kill-switch reclaims, not a TTL). Idempotent across at-least-once retries
   *  via the grant's `approved_action_ref` anchor on the suggestion `key_hash`.
   *  Rejects `not_found` for an unknown key, `bad_request` for a dismissed key
   *  or a snapshot that cannot mint. Owner-surface only. */
  'collection.contract.acceptQualityDelegationSuggestion': RpcMethodSpec<
    { key_hash: string; ttl_ms?: number },
    { grant: ContractDefinitionView; suggestion: QualityDelegationSuggestionRow }
  >;
  /** Dismiss an open quality-delegation suggestion: per-key PERMANENT (a fresh
   *  `recipe_hash` re-arms a new key). Idempotent on an already-dismissed key;
   *  `bad_request` for an accepted one (revoke the GRANT via
   *  `revokeQualityDelegation` instead). Owner-surface only. */
  'collection.contract.dismissQualityDelegationSuggestion': RpcMethodSpec<
    { key_hash: string },
    { suggestion: QualityDelegationSuggestionRow }
  >;
  /** List the active quality delegations (the coarse (recipe, op) governance
   *  surface — every state; the panel renders the revoke pill). Owner-surface
   *  only. Pure read. */
  'collection.contract.listQualityDelegations': RpcMethodSpec<
    void,
    { contracts: ContractDefinitionView[] }
  >;
  /** Revoke one quality delegation (a tightening — matching sends return to
   *  quality review). Refuses `bad_request` if the id names a non-quality row.
   *  Broadcasts `contract.contract_definition_changed` (op `revoke`).
   *  Owner-surface only. */
  'collection.contract.revokeQualityDelegation': RpcMethodSpec<
    { contract_id: string; reason?: string },
    ContractDefinitionView
  >;

  /** D-329 §3.4 — the write rules an AI's approvals teach: the open suggestions (three
   *  approvals of one Tier-1 write on one kind of thing, asked by the owner's chats or by
   *  one AI app, on three occasions within 30 days, none refused). Owner surface only,
   *  reserved out of MCP with the rest of `collection.contract.`: an AI never sees, accepts
   *  or dismisses its own suggestion. Reserved `not_configured` with no store. */
  'collection.contract.listWriteRuleSuggestions': RpcMethodSpec<
    void,
    { suggestions: WriteRuleSuggestionRow[] }
  >;
  /** D-329 §3.4 — mint the rule an open suggestion names: for `ttl_ms` (at most 30 days) and
   *  `max_uses` (at most 100), the ceilings when absent; wider rejects `bad_request`. A retry
   *  returns the rule already minted. Audited reserve-class `write_rule_minted`. */
  'collection.contract.acceptWriteRuleSuggestion': RpcMethodSpec<
    { key_hash: string; ttl_ms?: number; max_uses?: number },
    { rule: WriteRuleRow; suggestion: WriteRuleSuggestionRow }
  >;
  /** D-329 §3.4 — never suggest this key again. `bad_request` when it is a live rule (revoke
   *  the rule instead). Audited `write_rule_dismissed`. */
  'collection.contract.dismissWriteRuleSuggestion': RpcMethodSpec<
    { key_hash: string },
    { key_hash: string }
  >;
  /** D-329 §3.4 — the live write rules, newest first. */
  'collection.contract.listWriteRules': RpcMethodSpec<
    void,
    { rules: WriteRuleRow[] }
  >;
  /** D-329 §3.4 — end a write rule now; its key never suggests again. Audited
   *  `write_rule_revoked`. */
  'collection.contract.revokeWriteRule': RpcMethodSpec<
    { rule_id: string },
    { rule: WriteRuleRow }
  >;
  /** D-348 — the chains the owner's approvals teach: the open suggestions (one request, in the
   *  owner's own words, whose held calls were approved as proposed and ran on three occasions in 30
   *  days, nothing spoiled since; a delete on five). Owner surface only, reserved out of MCP with
   *  the rest of `collection.contract.`. Reserved `not_configured` with no store. */
  'collection.contract.listChainSuggestions': RpcMethodSpec<
    void,
    { suggestions: ChainSuggestionRow[] }
  >;
  /** D-348 — mint the rule an open suggestion names: for `ttl_ms` (at most 30 days) and `max_uses`
   *  (at most 100), the ceilings when absent; wider rejects `bad_request`. Its deletes only when
   *  `deletes` is true (Q7). A live rule for the request is replaced. Audited `chain_rule_minted`. */
  'collection.contract.acceptChainSuggestion': RpcMethodSpec<
    { key_hash: string; deletes?: boolean; ttl_ms?: number; max_uses?: number },
    { rule: ChainRuleRow; suggestion: ChainSuggestionRow }
  >;
  /** D-348 — never suggest this request again (`part: 'all'`, the default), or never its deletes
   *  (`'deletes'`). `bad_request` for `all` while it has a live rule (end the rule instead).
   *  Audited `chain_rule_dismissed`. */
  'collection.contract.dismissChainSuggestion': RpcMethodSpec<
    { key_hash: string; part?: 'all' | 'deletes' },
    { key_hash: string; part: 'all' | 'deletes' }
  >;
  /** D-348 — the live chain rules, newest first. */
  'collection.contract.listChainRules': RpcMethodSpec<
    void,
    { rules: ChainRuleRow[] }
  >;
  /** D-348 — end a chain rule now; its request never suggests again. Audited
   *  `chain_rule_revoked`. */
  'collection.contract.revokeChainRule': RpcMethodSpec<
    { rule_id: string },
    { rule: ChainRuleRow }
  >;
  /** D-335 slice F — the live passes for Browser Toolkit writes, newest first: every "Always
   *  allow on <site>" pass, and each "for this session" pass until it ends. Owner surface only,
   *  reserved out of MCP with the rest of `collection.contract.`: an AI never sees, mints or ends
   *  a pass. Reserved `not_configured` with no store. */
  'collection.contract.listBrowserPasses': RpcMethodSpec<
    void,
    { passes: BrowserPassRow[] }
  >;
  /** D-335 slice F — end a pass now. Ending an "Always allow" pass ends its key's suggestions
   *  too; the ask still offers "Always allow". Audited `browser_pass_revoked`. */
  'collection.contract.revokeBrowserPass': RpcMethodSpec<
    { pass_id: string },
    { pass: BrowserPassRow }
  >;
  /** D-335 slice F — the open suggestions to always allow a key (three approvals of one recipe's
   *  writes on one site, asked by the owner's chats or by one AI app, on three occasions within
   *  30 days, none refused), each with the elements the approvals were for. */
  'collection.contract.listBrowserPassSuggestions': RpcMethodSpec<
    void,
    { suggestions: BrowserPassSuggestionRow[] }
  >;
  /** D-335 slice F — mint the "Always allow" pass an open suggestion names: no end, no use
   *  limit, as the ask's own "Always allow". A retry returns the pass already minted. Audited
   *  `browser_pass_minted`. */
  'collection.contract.acceptBrowserPassSuggestion': RpcMethodSpec<
    { key_hash: string },
    { pass: BrowserPassRow; suggestion: BrowserPassSuggestionRow }
  >;
  /** D-335 slice F — never suggest this key again (`bad_request` while it is an always pass:
   *  end the pass instead). Audited `browser_pass_dismissed`. */
  'collection.contract.dismissBrowserPassSuggestion': RpcMethodSpec<
    { key_hash: string },
    { key_hash: string }
  >;
  /** D-341 slice A — whether the switch beside Send is on in this chat conversation: its request
   *  approved ahead, while live (eight hours at most). Owner surface only, reserved out of MCP with the
   *  rest of `collection.contract.`: an AI never sees or sets one. */
  'collection.contract.getRequestPass': RpcMethodSpec<
    { session_id: string },
    { pass?: BrowserRequestPass }
  >;
  /** D-341 slice A — turn the switch on (a live one is kept, else one starts now) or off. While on,
   *  every Browser Toolkit write the conversation's chat makes runs without asking, on any site its
   *  tabs go; the owner's listed sites are still refused and a secret is still asked for. Audited
   *  `browser_request_pass_started` / `_ended`, and each write it lets through `browser_pass_used`. */
  'collection.contract.setRequestPass': RpcMethodSpec<
    { session_id: string; allow: boolean },
    { pass?: BrowserRequestPass }
  >;
  /** D-335 slice Z — the logins the owner chose to remember for browser steps, newest first: the
   *  site, the field and the kind of secret, never the secret. */
  'collection.contract.listBrowserLogins': RpcMethodSpec<
    void,
    { logins: BrowserLoginRow[] }
  >;
  /** D-335 slice Z — forget a remembered login: the next step that needs it asks again. Audited
   *  `browser_login_forgotten`; `not_found` for one not remembered. */
  'collection.contract.forgetBrowserLogin': RpcMethodSpec<
    /** D-402 slice H5 — the browser it was saved in, too: one browser's login is forgotten, not another's. */
    { browser: string; origin: string; field: string },
    { forgotten: true }
  >;
  /** D-341 slice B1 — let a webhook, a schedule or an event trigger run one recipe's named writes
   *  without asking: for the recipe's installed version (pinned here; any change ends it), once a run
   *  unless `max_per_run` says more (100 at most), until the owner ends it (ruling 10: no use cap, no
   *  end date). `bad_request` when a write is not one of the recipe's
   *  own steps' ops or the trigger does not start the recipe; `not_found` when the recipe is not
   *  installed. Never covers a `destructive` op or one held at `approval: 'always'`. Owner surface
   *  only, reserved out of MCP with the rest of `collection.contract.`. Audited
   *  `trigger_preapproval_granted`; each write it lets through `trigger_preapproval_used`. */
  'collection.contract.grantTriggerPreapproval': RpcMethodSpec<
    TriggerPreapprovalGrantRequest,
    { preapproval: TriggerPreapprovalView }
  >;
  /** D-341 slice B1 — every trigger pre-approval, newest first, each with its state (`live`,
   *  `ended`, `used_up`, `revoked`, `outdated` when the recipe changed or is gone) and its words. */
  'collection.contract.listTriggerPreapprovals': RpcMethodSpec<
    void,
    { preapprovals: TriggerPreapprovalView[] }
  >;
  /** D-341 slice B1 — end a trigger pre-approval now; its trigger's next write asks again. D-409 ruling 13: and the
   *  session grants and rules its automation's runs of the recipe carry ("Allow this session", a learned rule), so
   *  nothing lets them go without asking; the automation keeps running. Audited `trigger_preapproval_revoked`, with
   *  what else it ended; `not_found` for an unknown id. */
  'collection.contract.revokeTriggerPreapproval': RpcMethodSpec<
    { id: string },
    { preapproval: TriggerPreapprovalView }
  >;
  /** D-402 slice F4 (§7.9) — what the owner's chats and AI apps may do without asking: each standing
   *  pre-approval a caller holds for a recipe version, and a one-run one while its run lasts, newest
   *  first. Owner surface only, reserved out of MCP with the rest of `collection.contract.`. */
  'collection.contract.listCallerPreapprovals': RpcMethodSpec<
    void,
    { preapprovals: import('../trigger-preapproval.js').CallerPreapprovalView[] }
  >;
  /** D-402 slice F4 (ruling 12) — "Stop allowing": end, at once, every standing permission one caller
   *  (the owner's chats, or an AI app by its contract) holds for one recipe: its pre-approvals of every
   *  version, its site passes, its session grants and delegations pinned to the recipe, its write rules
   *  naming it. Never asks: it only removes. Audited `stop_allowing`. */
  'collection.contract.stopAllowing': RpcMethodSpec<
    { caller: import('../trigger-preapproval.js').PreapprovalCaller; recipe_id: string },
    { ended: import('../trigger-preapproval.js').StopAllowingResult }
  >;
  /** D-420 §10 (Q2) — the recipes turned on for a contract that would ask the owner before their first run, each with
   *  the question that run would ask, for the contract's page to ask ahead of it. Empty once nothing would ask;
   *  `not_found` for a contract that is not there, or has ended. */
  'collection.contract.approvalsAhead': RpcMethodSpec<
    { contract_id: string },
    import('../approval-ahead.js').ApprovalsAhead
  >;
  /** D-420 §10 (Q2) — "Always, for these recipes", given before anyone has run them: the standing pre-approval the
   *  question before a run gives, for each recipe as it was read (`review_id`). All of them or none: one that changed
   *  since, or was turned off, refuses the whole answer (`review_stale`). One already allowed stays as it is. A run
   *  already waiting for the same answer goes ahead. Audited `allowed_ahead`; "Stop allowing" ends each. */
  'collection.contract.allowAhead': RpcMethodSpec<
    { contract_id: string; recipes: ReadonlyArray<{ recipe_id: string; review_id: string }> },
    { allowed: string[] }
  >;
  /** D-341 slice B2b — what a trigger's page offers to grant: each recipe the trigger starts (a
   *  schedule's or an event trigger's one, every one a webhook runs), the writes its steps make in
   *  the owner's words and whether a pre-approval may name each (never a destructive one, or one
   *  that always asks), the steps that ask an AI (none of its writes can be pre-approved yet), and
   *  this trigger's pre-approvals for it. Owner surface only, like the rest of `collection.contract.`. */
  'collection.contract.triggerPreapprovalChoices': RpcMethodSpec<
    { trigger: TriggerPreapprovalTrigger },
    { recipes: TriggerPreapprovalChoice[] }
  >;

  // D-187 slice 5 — the per-contract policy-overlay rpc trio
  // (`upsertContractPolicy` / `deleteContractPolicy` / `listContractPolicies`)
  // was DELETED. Its sole job was authoring the per-door `scope_restrictions`
  // read-fence cell; that fence re-homed onto the unified `contract_grant`
  // store (collection-kind grants, authored via `contract.grant.write`), since
  // entity access is a per-CONTRACT Layer-2 concern, not a per-door one.

  /** D-152 hostname registry surface. Settings-only local-UI CRUD over
   *  the free multi-hostname store. Public projections never include
   *  cert blob ids, verification-token hashes, private key PEM, or cert
   *  key material. */
  'collection.hostname.list': RpcMethodSpec<
    void,
    HostnameListResponse
  >;

  /** Read one hostname projection by hostname. Missing rows return
   *  `{ hostname: null }`; malformed hostnames reject with
   *  `invalid_hostname`. */
  'collection.hostname.get': RpcMethodSpec<
    HostnameGetRequest,
    HostnameGetResponse
  >;

  /** Add a hostname row. The server stamps its own stable
   *  `server_identity_id`; callers cannot spoof ownership. */
  'collection.hostname.add': RpcMethodSpec<
    HostnameAddRequest,
    HostnameMutationResponse
  >;

  /** Patch an existing hostname row. Cert-source changes reset BYO
   *  ownership proof unless the caller supplies an explicit status. */
  'collection.hostname.update': RpcMethodSpec<
    HostnameUpdateRequest,
    HostnameMutationResponse
  >;

  /** Remove a hostname row. Idempotent from the UI perspective:
   *  returns whether a row was deleted. */
  'collection.hostname.remove': RpcMethodSpec<
    HostnameRemoveRequest,
    HostnameRemoveResponse
  >;

  /** Apply a cert / HTTP token / DNS TXT proof result to the row.
   *  Expected proof failures return `{ ok: false, code }` rather
   *  than throwing so the Settings flow can render inline guidance. */
  'collection.hostname.verifyOwnership': RpcMethodSpec<
    HostnameOwnershipProofInput,
    HostnameOwnershipProofResult
  >;

  /** D-235 P1 — read-only DNS preflight for a bring-your-own-domain
   *  hostname: does it route through the Pro DDNS name, is `_acme-challenge`
   *  delegated into the fleet's zone, and does CAA permit every CA the cloud
   *  may fail over to. Issues nothing and mutates nothing — the diagnostics
   *  ship ahead of the capability so P3's failures are legible. */
  'collection.hostname.preflight': RpcMethodSpec<
    CustomDomainPreflightRequest,
    CustomDomainPreflightResponse
  >;

  /** D-235 P2 — "would the fleet issue for this hostname right now, and if not,
   *  what must I do?". Composes § 3.2's four gates over a LIVE preflight and
   *  returns every blocker at once. ⛔ Local policy, not authority — the gate
   *  that binds is cloud-side (spec § 8.2); this exists so the server does not
   *  burn CA quota on orders the cloud will refuse. */
  'collection.hostname.issuanceReadiness': RpcMethodSpec<
    CustomDomainIssuanceReadinessRequest,
    CustomDomainIssuanceReadinessResponse
  >;

  /** The addresses this server hands out for things someone keeps — a
   *  webhook address, a Reception link, a customer's MCP / gateway address —
   *  who decided each, the names that can be picked, the best address for
   *  links right now, and how many webhooks a move of the webhooks address
   *  would affect. */
  'collection.hostname.addressUses': RpcMethodSpec<
    void,
    HostnameAddressUsesResponse
  >;

  /** Keep one name for a use, or go back to automatic (`hostname: null`).
   *  Only a name in `choices` is accepted. Returns the new state. */
  'collection.hostname.setAddressUse': RpcMethodSpec<
    HostnameSetAddressUseRequest,
    HostnameAddressUsesResponse
  >;

  /** D-425 — let a name open another program on this computer, given by its
   *  port, or Recued again (`port: null`). Recued keeps the certificate and
   *  the address of the name, and opens the public port when a name needs it:
   *  the answer says whether it is open, and if not, why. Refused with
   *  `port_is_recueds` for a port Recued itself uses. */
  'collection.hostname.setProgram': RpcMethodSpec<
    HostnameSetProgramRequest,
    HostnameSetProgramResponse
  >;

  /** Probe an existing connection and persist its fresh health snapshot.
   *  API connections run an authenticated HTTP reachability check; MCP
   *  connections initialize + enumerate tools over SSE, WebSocket, or stdio;
   *  notification connections run their vendor/config readiness check.
   *  Expected auth/reachability failures return `auth_failed` / `unreachable`
   *  as data rather than throwing. */
  'collection.connection.probe': RpcMethodSpec<
    {
      name: string;
      kind: ConnectionKind;
      /** Optional row revision from the Settings list. When supplied, the
       * paired server refuses to check a different row than the one the owner
       * is looking at. */
      expected_updated_at?: number;
    },
    {
      health: ConnectionHealth;
      /** Revision written with this exact health snapshot. Optional on the
       * wire so current clients can degrade safely against an older server. */
      connection_updated_at?: number;
      /** Closed-list, value-free correction returned only when the server
       * authoritatively classified the current saved credential as rejected. */
      credential_correction?: ConnectionCredentialRejectionCorrection;
    }
  >;

  /** D-225 Slice 2 — the pack-detail review screen's data source, and the
   *  middle of the owner's enrollment chain: `#connections → mcp → create →
   *  success` → THIS → adjust risk & approval → Save.
   *
   *  PROBES the server live and projects its `tools/list` into one review row
   *  per tool. Installs NOTHING — this is the form, not the commit.
   *
   *  ⛔ Every row's `stored` value is `write` / `ask`, whatever the server
   *  claims about itself. A tool NAME is not evidence of write-ness and neither
   *  is `annotations.readOnlyHint` (the party a risk tier constrains does not
   *  get to set it), so a hint renders as an attributed badge beside a
   *  suggestion the owner must click — never as the stored default. Save
   *  without reading therefore holds everything. */
  'collection.connection.mcpPackPreview': RpcMethodSpec<
    { name: string; kind: ConnectionKind },
    {
      pack_slug: string;
      connection: { kind: string; name: string };
      rows: McpPackReviewRow[];
      changes?: import('../mcp-pack-changes.js').McpPackChangeReview;
      /** D-294 — for a pack already installed, the Access it holds now and who may use
       *  it now: where a RE-review starts. Absent for a first review, which starts at the
       *  install defaults. The review used to start there every time and commit them as
       *  an explicit choice, withdrawing a share and narrowing the Access. */
      current_access?: import('../bulk-pack.js').InstallAccessTier;
      current_audience?: import('../bulk-pack.js').InstallAudienceSelection;
    }
  >;

  /** D-225 Slice 2 — the **Save** of the enrollment chain: install the pack
   *  generated from this connection's `tools/list`.
   *
   *  ⛔ Writes NO risk/approval rulings. Those go through
   *  `contract.ownerOperation.*`, which enforces the approval floor and refuses
   *  a risk downgrade without `confirm_risk_downgrade`. A commit path writing
   *  rulings itself would duplicate those gates or bypass them, and bypassing is
   *  how a third party's tools end up auto-running with nobody having confirmed
   *  it. The installed pack is inert — every op `write` + `ask`, every group
   *  `grant_default: off` — until the owner tunes it through that gated path.
   *
   *  ⛔ `reviewed_ops` is a TOCTOU guard. The owner reviewed ONE tool set and is
   *  authorizing THAT one; the server can change between preview and Save. An op
   *  id is a hash of `{name, input_schema}`, so comparing the freshly-probed set
   *  against what was reviewed IS "is this still what I showed you". A
   *  divergence refuses with `conflict` and asks for a re-review. */
  'collection.connection.mcpPackCommit': RpcMethodSpec<
    {
      name: string;
      kind: ConnectionKind;
      reviewed_ops: string[];
      /** D-228 slice 3 — the install-point grant selection, the SAME field an
       *  ordinary `packs.install` carries.
       *
       *  ⛔ Without it a generated MCP pack installed with `packs.install`'s
       *  absent-scope behaviour, whose contract is explicit: *"ABSENT ⇒ fail
       *  closed: grant ONLY the authored read / `approval: ask` defaults"*. So
       *  every MCP connection's writes were ungrantable at the one point the
       *  owner is actually looking at the tool list, and Tier-3 write access had
       *  no install-time consent step at all — it fell back to the per-tool
       *  presentation-store overrides, which is the D-225 defect this decision
       *  exists to remove.
       *
       *  ⚠ ABSENT STILL MEANS READ-ONLY. This adds the ability to grant at
       *  install; it does not change what happens when nothing is chosen. */
      install_scope?: import('../bulk-pack.js').InstallGrantSelection;
    },
    { pack_slug: string; operations: number }
  >;

  /** D-225 Slice 2 — the drift badge. Is this connection's generated pack still
   *  current with what the server publishes?
   *
   *  🔑 Runs with NO probe: the current side is `ConnectionHealth.tool_hashes`
   *  (persisted at the last probe) and the minted side derives from the
   *  installed pack's own bindings, so a connections list can render a badge per
   *  row without touching the network.
   *
   *  ⛔ `unknown` is a distinct status from `current`. A connection never probed
   *  since `tool_hashes` landed has no current side to compare, and reporting
   *  `current` would be a false all-clear on exactly the connections most likely
   *  to have drifted — the ones nobody has looked at.
   *
   *  ⚠ Counts, not names. Resolving a hash back to a tool needs a probe, which
   *  is `mcpPackPreview`'s job. The badge exists to prompt one decision —
   *  "something changed, re-review" — and that is all it should claim to know. */
  'collection.connection.mcpPackStatus': RpcMethodSpec<
    { name: string; kind: ConnectionKind },
    {
      pack_slug: string;
      status: 'no_pack' | 'unknown' | 'current' | 'drifted';
      added: number;
      removed: number;
      last_probed_at?: number;
      covered_by?: string[];
    }
  >;

  /** D-418 — the MCP servers in the settings of the AI apps on the computer this server runs on, or in the `files` the
   *  owner chose on another one. It reads them each time and keeps nothing. */
  'collection.connection.mcpImportList': RpcMethodSpec<
    import('../mcp-import.js').McpImportFrom,
    import('../mcp-import.js').McpImportList
  >;

  /** D-418 — connect one server from that list, with the key its app has. The key goes from the app's file to the
   *  encrypted connection; the caller never holds it, unless it chose the `files` itself. Checked before anything is saved: a server that refuses the key
   *  or does not answer leaves nothing behind, and the error says why in the owner's words. Asking again for a server
   *  that is connected returns it as it is. Returns the server's row of the list, now connected. */
  'collection.connection.mcpImportConnect': RpcMethodSpec<
    import('../mcp-import.js').McpImportConnect,
    import('../mcp-import.js').McpImportServer
  >;

  /** D-418 R4 — take a connected server out of one app's own settings file, so the app reaches it only through Recued.
   *  Recued first keeps what the settings had, key included, encrypted in its own database. Refused while the app could
   *  not do the same through Recued. Returns the list as it is after that. */
  'collection.connection.mcpImportTakeOut': RpcMethodSpec<
    import('../mcp-import.js').McpImportTakeOut,
    import('../mcp-import.js').McpImportList
  >;

  /** D-418 R4 — write a server that was taken out back into its app's settings, as it was. Changes no pack and no
   *  connection, and Recued keeps its copy: an app can lose a server again. Returns the list as it is after that. */
  'collection.connection.mcpImportPutBack': RpcMethodSpec<
    import('../mcp-import.js').McpTakenOutChoice,
    import('../mcp-import.js').McpImportList
  >;

  /** D-418 R4 — delete the copy Recued keeps of a server it took out. Returns the list as it is after that. */
  'collection.connection.mcpImportForget': RpcMethodSpec<
    import('../mcp-import.js').McpTakenOutChoice,
    import('../mcp-import.js').McpImportList
  >;

  /** D-129 P1.2 — vendor OAuth code-exchange. The enrollment dialog
   *  captures the auth `code` from the vendor's authorize redirect
   *  (P1.3 wires the in-app dance) and pushes it here with the user-
   *  supplied `client_id` + `client_secret` (BYO Developer Portal app
   *  per D-129 spec § A.1). The server exchanges the code for a refresh
   *  token via the vendor provider's `token_endpoint`, then introspects
   *  the freshly-minted access token against the vendor's access-token
   *  metadata endpoint to read the actually-granted scope set.
   *  Returns `{ refresh_token, granted_scopes }` to the caller — the
   *  dialog drops the refresh token into the `auth.refresh_token`
   *  form field and surfaces the granted-scope list as a confirmation
   *  hint before the user clicks Save (which fires
   *  `collection.connection.enroll` to persist).
   *
   *  No connection record is written here — the rpc is pure exchange.
   *  This keeps the OAuth dance composable with the existing enroll
   *  rpc and avoids a half-written row when the user backs out before
   *  Save.
   *
   *  Vendor lookup goes through the `CONNECTION_VENDOR_PROVIDERS`
   *  registry (`getVendorProvider(vendor)`); unknown vendors throw
   *  `bad_request`. Vendors whose `oauth.client_secret_required` is
   *  true (HubSpot) reject calls without `client_secret`. */
  'collection.connection.completeVendorOAuth': RpcMethodSpec<
    {
      vendor: string;
      code: string;
      redirect_uri: string;
      client_id: string;
      client_secret?: string;
      /** Reuse a saved issuer app; its secret stays on the server. */
      oauth_app_id?: string;
      oauth_app_issuer?: import('../foundational-oauth.js').OAuthAppIssuer;
      /** R26.2-for-vendors — form-supplied endpoints for a NON-REGISTRY vendor,
       *  mirroring `startVendorOAuth`. Ignored for a registered vendor, which
       *  always uses its registry config so these can never bypass its PKCE /
       *  secret gate / sandbox split.
       *
       *  They exist so a LOOPBACK self-serve flow can finish. `startVendorOAuth`
       *  requires a public HTTPS server URL (its signed state carries one and
       *  the cloud page forwards the code there), which a self-hosted server
       *  reached at `127.0.0.1` does not have — so that path is unreachable and
       *  the browser completes through this pure-exchange rpc instead, after the
       *  same-origin callback page hands it the code. */
      authorize_url?: string;
      token_endpoint?: string;
      /** D-130 P1 — sandbox-mode flag. When `true` and the vendor
       *  declares sandbox OAuth URLs (Salesforce), the code exchange
       *  POSTs to the sandbox token endpoint. Vendors without a
       *  sandbox split (HubSpot) ignore the flag. Defaults to
       *  `false` (production). */
      sandbox?: boolean;
      /** PKCE `code_verifier` (RFC 7636, 43-128 unreserved characters) for
       *  a loopback dance: the browser minted it, sent only its S256
       *  challenge in the authorize URL, and proves it here. Forwarded only
       *  to a registered vendor that uses PKCE; ignored for any other. */
      code_verifier?: string;
      /** The company the owner chose, which QuickBooks names beside the code (`realmId`) and in no later answer. A vendor
       *  whose API address is made of it (`realm_base`) is refused without one; ignored for any other. */
      realm_id?: string;
    },
    {
      refresh_token: string;
      granted_scopes: string[];
      /** D-130 P5 — Salesforce stamps the per-org runtime base URL
       *  (`https://mycompany.my.salesforce.com` or
       *  `https://mycompany--sandbox.sandbox.my.salesforce.com`) on
       *  every token + refresh response. The enrollment dialog drops
       *  this into `config.base_url` so subsequent REST + SOQL +
       *  CometD long-poll calls land at the right host. Vendors
       *  without an instance_url field (HubSpot) leave the property
       *  undefined; the dialog falls back to user-typed config. */
      instance_url?: string;
    }
  >;

  /** D-148 § A.12 / D-165 enroll-host #1 — vendor OAuth-start. The
   *  partner to `completeVendorOAuth`: the enrollment dialog calls this
   *  BEFORE redirecting the user to the vendor's consent screen. The
   *  server mints a signed, short-lived `state` token (Ed25519 over
   *  `{ server_url, flow_id, ts }` via `server_identity_key`), stashes
   *  the pending flow (vendor + BYO `client_id`/`client_secret` + chosen
   *  `redirect_uri` + sandbox) keyed by `flow_id`, and returns the
   *  authorize URL plus the server-identity public key.
   *
   *  The webclient opens `authorize_url` in a user-gesture popup and
   *  writes `server_identity_public_key_b64` into `app.recued.com`
   *  sessionStorage under `oauth_jwks_<flow_id>` so the § A.12 static
   *  callback page can verify the state signature before forwarding the
   *  code to `<server_url>/oauth/complete` (slice 2). Tokens never touch
   *  the cloud (I-18) — the exchange runs on the user-server.
   *
   *  `redirect_uri` MUST be one of
   *  `vendorOAuthRedirectChoices(server_url)` — either the cloud
   *  callback (`OAUTH_CLOUD_CALLBACK_URL`) or the user-server's own
   *  `/oauth/complete` — so the authorization code can only land on a
   *  Recued-completable endpoint. Unknown vendor → `bad_request`;
   *  `client_secret`-required vendors (HubSpot / Salesforce) reject
   *  calls without it; an unconfigured server public URL →
   *  `not_configured`. */
  'collection.connection.startVendorOAuth': RpcMethodSpec<
    {
      /** A registered vendor slug (HubSpot/Salesforce/…) OR a free label
       *  for a form-supplied generic connection. When `authorize_url` +
       *  `token_endpoint` are present the handler runs the FORM-SUPPLIED
       *  path (R14 — any BYO OAuth vendor) and `vendor` is only a label;
       *  otherwise it resolves the registry vendor. */
      vendor: string;
      client_id: string;
      client_secret?: string;
      /** Reuse a saved issuer app; its secret stays on the server. */
      oauth_app_id?: string;
      oauth_app_issuer?: import('../foundational-oauth.js').OAuthAppIssuer;
      /** The redirect URI the user registered with their BYO vendor
       *  OAuth app. Must match one of
       *  `vendorOAuthRedirectChoices(server_url)`. */
      redirect_uri: string;
      /** D-130 — sandbox-mode flag (Salesforce). Selects the sandbox
       *  authorize URL when the vendor declares one. */
      sandbox?: boolean;
      /** R14 — form-supplied OAuth config for a generic (non-registry)
       *  vendor. When `authorize_url` + `token_endpoint` are both present
       *  the handler synthesizes a provider from these instead of looking
       *  `vendor` up in the registry, so the in-app consent dance runs for
       *  any user-supplied vendor. `scopes` defaults to none. */
      authorize_url?: string;
      token_endpoint?: string;
      scopes?: ReadonlyArray<string>;
    },
    {
      /** Vendor consent URL with the signed `state` embedded. The
       *  webclient opens this in a user-gesture popup. */
      authorize_url: string;
      /** One-time flow id; also the sessionStorage key suffix
       *  (`oauth_jwks_<flow_id>`) + the `/oauth/complete` lookup key. */
      flow_id: string;
      /** SPKI-DER base64 server-identity public key. The webclient
       *  caches this in `app.recued.com` sessionStorage so the static
       *  callback page can verify the `state` signature. */
      server_identity_public_key_b64: string;
      /** D-165 slice 3 — owner-binding nonce (256-bit CSPRNG). Returned
       *  ONLY here, to the originating client; the dialog stashes it and
       *  presents it to `takeVendorOAuthResult` after the completion
       *  broadcast. The `{ flow_id }`-only broadcast reaches every paired
       *  client, so this secret is what stops any OTHER client from
       *  claiming the refresh token. Never appears on the bus or any other
       *  response. */
      claim_secret: string;
    }
  >;

  /** D-322 — owner-only broker profiles and verified OAuth sessions. Reserved from MCP. */
  'collection.connection.managedOAuth': RpcMethodSpec<
    import('../managed-oauth.js').ManagedOAuthRequest,
    import('../managed-oauth.js').ManagedOAuthResponse
  >;

  /** D-165 slice 3 — vendor OAuth result-claim. The owner-bound partner
   *  to `startVendorOAuth` + the `/oauth/complete` callback. Once the
   *  user-server completes the code exchange it stashes the credential in
   *  an in-memory, consume-once result store and fans a
   *  `connection.vendor_oauth_completed` broadcast carrying ONLY
   *  `flow_id` (the bus reaches every paired client of the same user, so
   *  the refresh token never rides it). The originating dialog claims the
   *  credential here by presenting the `claim_secret` the start rpc handed
   *  it: the store consumes + returns the credential on a constant-time
   *  secret match, else returns `{ result: null }` WITHOUT consuming (so a
   *  wrong/racing client that reacted to the same broadcast cannot starve
   *  the legitimate dialog). `null` also covers an absent / already-claimed
   *  / expired flow — the caller treats every `null` as "not mine / not
   *  ready" and falls back to its timeout. Off the MCP catalog via the
   *  reserved `collection.connection.` prefix. */
  'collection.connection.takeVendorOAuthResult': RpcMethodSpec<
    { flow_id: string; claim_secret: string },
    {
      result: {
        refresh_token: string;
        granted_scopes: string[];
        instance_url?: string;
      } | null;
    }
  >;

  /** D-139 P2 — per-entity engagement health surface. Drives Settings
   *  → Connections → HubSpot / Salesforce per-entity health row. The
   *  rpc looks up the connection, infers vendor from `config.vendor`,
   *  iterates the vendor's engagement entities, and projects one row
   *  per entity from the housekeeping_state cycle row + rate-control
   *  store + capability store (D-184 retired the separate runonce row).
   *  See spec § A.8 for the surface description. */
  'collection.connection.engagementHealth': RpcMethodSpec<
    EngagementHealthRequest,
    EngagementHealthResponse
  >;

  /** D-139 P2 — Salesforce-only capability re-probe. Re-runs
   *  `describeSObjects()` + per-channel CDC + PushTopic streamability
   *  probes (Pass-5 R5.10) + dual-schema VoiceCall vs CallHistory pick
   *  (Pass-5 R5.11); persists fresh capability rows; auto-creates
   *  PushTopics for newly-streamable objects via
   *  `pushtopic-soap.ts:ensureEngagementPushTopics`; returns the
   *  fresh capability list + `call_entity_changed` flag. Rejects
   *  HubSpot connections — HubSpot's "capability" surface is the
   *  existing `collection.connection.probe` rpc + the OAuth-scope
   *  set. See spec § A.8. */
  'collection.connection.reprobeEngagementCapabilities': RpcMethodSpec<
    ReprobeEngagementCapabilitiesRequest,
    ReprobeEngagementCapabilitiesResponse
  >;

  // ── Enrichment substrate (D-122 Phase 4.5) ──────────────────────
  //
  // Generic write + governed read into `data.enrichment.*`. Routed
  // through the `enrichment-upsert` + `enrichment-list` kernel
  // ingredients; the server-side store demuxes Shape A vs B per the
  // registry. Mail-get is a separate per-record warehouse read; both
  // surfaces ride the standard rpc envelope.
  'enrichment.upsert': RpcMethodSpec<
    {
      topic: string;
      scope?: 'mail' | 'contact' | 'calendar' | 'file';
      id: string;
      value: unknown;
      authored_by_recipe_id: string;
      source_record_hash?: string;
      recipe_hash?: string;
      /** D-136 P2 — replaces legacy `model_used`. Producer-supplied
       *  ingredient slug (`'ai-classify'`, `'ai-extract'`, …). */
      ingredient_slug?: string;
      /** D-136 P2 — resolved provider model id, populated by the
       *  ForceLayer resolver at producer call time once P3 lands. */
      model_id?: string;
      event_at?: number;
    },
    { _id: string; wrote: true }
  >;
  'enrichment.list': RpcMethodSpec<
    {
      topic: string;
      scope?: 'mail' | 'contact' | 'calendar' | 'file';
      target_id?: string;
      authored_by_recipe_id?: string;
      fresh_only?: boolean;
      limit?: number;
      offset?: number;
    },
    { entries: unknown[]; next_cursor: string | null }
  >;

  /** D-136 §A.11 P7 — quality-vote ingest. The vote consumer routes
   *  per `vote` kind:
   *    - `'wrong' | 'stale'` → enqueue `lifecycle_action_pending = 'recompute'`
   *      (or `'discard'` when the topic's lifecycle_policy disallows
   *      recompute — see store-side routing).
   *    - `'corrected'` → write user-pinned row via `mode: 'pinned'` +
   *      `authored_by` derived from `ENRICHMENT_PINNED_AUTHOR_PREFIX` +
   *      `vote_id`; subsequent recompute checks pin → no-op.
   *    - `'irrelevant'` → persist vote only; UI hides the row.
   *    - `'correct'` → reset `failure_attempt_count` on the row.
   *
   *  Source-vs-client validation matrix runs at the handler:
   *    - `'user_dismissal' | 'user_action'` — paired-client (D-121),
   *      read-tier permission.
   *    - `'explicit_correction'` — paired-client, write-tier;
   *      required for `vote: 'corrected'`.
   *    - `'agent_action'` — MCP-channel agent; handler stamps
   *      `agent_session_id` + `agent_sub_path` per §A.13.7 from the
   *      dispatch envelope. */
  'enrichment.vote.write': RpcMethodSpec<
    {
      topic: string;
      scope?: 'mail' | 'contact' | 'calendar' | 'file';
      target_id?: string;
      enrichment_row_id: string;
      vote: import('../enrichment-registry.js').EnrichmentVoteKind;
      source: import('../enrichment-registry.js').EnrichmentVoteSource;
      /** Required when `vote === 'corrected'`. JSON-serialisable
       *  pinned value the user / agent supplied. */
      corrected_value?: unknown;
      /** D-135 telemetry — recipe id of the dish recipe that
       *  surfaced the row to the voter. Optional. */
      context_recipe_id?: string;
      /** D-136 §A.13.7 — sub-agent identity preserved through swarm
       *  decomposition. Set by the MCP handler when `source ===
       *  'agent_action'`; ignored on user-source votes. */
      agent_session_id?: string;
      agent_sub_path?: string;
    },
    {
      vote_id: string;
      /** Lifecycle action enqueued / cleared on the target row.
       *    - `'recompute'` for `wrong` / `stale` on recompute-eligible
       *      topics.
       *    - `'discard'` for `wrong` / `stale` on TTL / one-shot
       *      topics where recompute is meaningless.
       *    - `'pin_written'` for `corrected` (a new pinned row was
       *      written; original stays).
       *    - `'failure_count_reset'` for `correct`.
       *    - `'noop'` for `irrelevant` (UI suppression only). */
      routing: 'recompute' | 'discard' | 'pin_written' | 'failure_count_reset' | 'noop';
      /** When `routing === 'pin_written'`, the new pinned row id.
       *  Otherwise null. */
      pinned_row_id: string | null;
    }
  >;
  /** D-136 §A.11 P7 — vote unwind. Removes the vote + (when the vote
   *  was `'corrected'`) tombstones the user-pinned row that was
   *  created. Lifecycle clear conditions per Q10 closure (manual_pinned
   *  cleared on explicit unpin or source-cascade-delete only — never
   *  on TTL / drift / producer upgrade). */
  'enrichment.vote.delete': RpcMethodSpec<
    { vote_id: string },
    { ok: true; pin_unwound: boolean }
  >;

  /** D-122 Phase 4.5 — generic outbound notification dispatcher.
   *  Channel slugs route to the existing remote-trigger config
   *  (Slack / Telegram / email — D-099) and the broadcast bus
   *  (in-app — D-121). Per-channel result flows back; recipes branch
   *  on `failed[]` for retry / fallback. Omitted `channels` means
   *  fan out to every supported notification channel.
   *  D-177 N.12 — STAYS a wire method (unlike `collection.mail.send`):
   *  authorization is the deliberate endpoint SETUP (the user enrolls +
   *  assigns + switches on each channel), and the call carries NO
   *  recipient — `text` goes to the switched-on channels whose
   *  destination is the enrolled config. It cannot be aimed at an
   *  arbitrary target, so it is not the per-call-recipient trust-bypass
   *  `collection.mail.send` was. */
  'notification.send': RpcMethodSpec<
    {
      channels?: ReadonlyArray<NotificationDeliveryChannel>;
      text: string;
      title?: string;
      /** Optional deep link surfaced as a tappable / clickable
       *  target alongside the notification body. Renamed from `url`
       *  to avoid collision with the engine-locked HTTP routing key
       *  (`url` is reserved for HTTP-ingredient attestation). */
      link_url?: string;
    },
    {
      delivered_to: Array<NotificationDeliveryChannel>;
      failed: Array<NotificationDeliveryChannel>;
    }
  >;

  /** D-122 Phase 4.5 — single-record warehouse read for mail. Sibling
   *  to the existing `collection.get` but exposes the canonical mail
   *  payload directly (calendar-get's symmetric shape) for foundational
   *  recipes that pipe `mail-watcher` triggers into a body that
   *  references `{{step.record.*}}`. */
  'mail.get': RpcMethodSpec<
    { slug: string; record_id: string },
    { record: unknown | null }
  >;

  // ── Housekeeping execution-mode (D-123 Phase 5) ─────────────────
  //
  // Settings → Server → Housekeeping panel reads + writes. The
  // scheduler instance itself stays server-internal (`backend/server/
  // src/housekeeping/`); these four rpcs are the only wire surface.
  //
  // - `config.read` — current preset + cycle budget + interval +
  //   optional custom-window. Returns `HOUSEKEEPING_DEFAULT_PRESET`
  //   defaults on a fresh DB (singleton row seeded lazily by the
  //   config store).
  // - `config.write` — apply a preset choice. Validates preset enum +
  //   `cycle_budget_ms` clamp + custom-only fields. Non-`custom`
  //   presets ignore caller-supplied budget / interval / window
  //   (overwritten by `HOUSEKEEPING_PRESET_DEFAULTS`).
  // - `status.read` — denormalized join of every registered task's
  //   meta + persisted state. `enrichment` field carries the per-
  //   record token estimate + source-collection size for `kind:
  //   'enrichment'` tasks; `kind: 'core'` tasks omit it.
  // - `task.run_now` — fire one synchronous cycle scoped to a single
  //   task. Bypasses idle-gating but honours the cycle budget; the
  //   `housekeeping_cycle` realtime event still fires after
  //   completion.
  'housekeeping.config.read': RpcMethodSpec<
    void,
    import('../housekeeping.js').HousekeepingConfigRow
  >;
  'housekeeping.config.write': RpcMethodSpec<
    {
      preset: import('../housekeeping.js').HousekeepingPreset;
      cycle_budget_ms?: number;
      cycle_interval_minutes?: number;
      custom_window_start_hour?: number;
      custom_window_end_hour?: number;
      // D-132 P4 — global AI control. Optional — caller-omitted fields
      // preserve the prior persisted values. Pass `null` on
      // `pause_background_ai_until` to clear the pause window.
      allow_byok_background?: boolean;
      pause_background_ai_until?: number | null;
    },
    { ok: true; effective: import('../housekeeping.js').HousekeepingConfigRow }
  >;
  'housekeeping.status.read': RpcMethodSpec<
    void,
    { tasks: ReadonlyArray<import('../housekeeping.js').HousekeepingTaskStatus> }
  >;
  // D-250 § D7 — the owner's OWN metrics. Read-only, no grant: it is the owner's
  // dashboard reading their own server. ⚠ Returns BOTH stores because they answer
  // different questions — the snapshot is recomputed and replaced, the artifacts advance
  // (§ Open 9a / amendment 17) — and a caller that conflated them would let a quiet week
  // erase a record.
  'metric.read': RpcMethodSpec<void, import('../metric-rpc.js').MetricReadOutput>;
  // D-250 § D4 — the publish grant. ⛔ SEPARATE METHODS FROM `metric.read` BY DESIGN:
  // § D4 splits computing (maintenance, no authorization) from PUBLISHING (a new outward
  // act carrying its own bounded, revocable grant). Folding a publish into the read
  // would let it ride the read's authorization, which is the exact thing that split
  // exists to prevent.
  'metric.publish': RpcMethodSpec<
    { tag: string; metric_id: string; season_id: string },
    { ok: true; publication: import('../metric-rpc.js').MetricPublicationEntry }
  >;
  // ⛔ REVOKE, NOT DELETE. Returns the row in its `withdrawing` state — § C4: the
  // withdrawal must persist as state the submit path checks, or tomorrow's batch
  // re-creates the row and the owner silently reappears on a board they left.
  'metric.unpublish': RpcMethodSpec<
    { tag: string },
    { ok: true; publication: import('../metric-rpc.js').MetricPublicationEntry | null }
  >;
  // D-250 § B3.3 — send the daily batch NOW. ⛔ AN EXPLICIT ACT, NOT A HOUSEKEEPING TASK:
  // § D4 gives housekeeping the `admin` ceiling for "the server's own maintenance", and
  // publishing an owner's activity to a public board is not that. § B3.4 then makes a
  // SCHEDULED submission hold unless the owner mints a delegation rule — so this method
  // is the manual path, and the automation rides that existing mechanism rather than a
  // new exemption.
  // ⛔ `skip_reason` IS PRESENT IFF `sent` IS FALSE. The bare boolean was a uniform
  // signal naming no guilty member — no identity, no handle, nothing granted, nothing
  // measured and a refused POST all read identically, so the surface could only say
  // "nothing happened". Three of those are a correctly-working server that has not opted
  // in; one is a fault. See `MetricSubmitSkipReason`.
  'metric.submit': RpcMethodSpec<
    void,
    { ok: true; sent: boolean;
      skip_reason?: import('../metric-rpc.js').MetricSubmitSkipReason;
      results: ReadonlyArray<{ kind: string; board_id: string;
        rank?: number; participants?: number; reason?: string }> }
  >;
  'housekeeping.task.run_now': RpcMethodSpec<
    { task_id: string },
    { ok: true; cycle_result: import('../housekeeping.js').HousekeepingCycleResult }
  >;
  // D-132 P4 — per-topic trust state + pool policy. Drives the
  // Settings → Server → Housekeeping detail-drawer trust radios + the
  // promotion-banner dismiss action.
  'housekeeping.trust.read': RpcMethodSpec<
    void,
    { rows: ReadonlyArray<import('../enrichment-trust.js').EnrichmentTrustRow> }
  >;
  'housekeeping.trust.write': RpcMethodSpec<
    {
      topic: string;
      trust_state?: import('../enrichment-trust.js').EnrichmentTrustState;
      pool_policy?: import('../enrichment-trust.js').EnrichmentPoolPolicy;
    },
    { ok: true; effective: import('../enrichment-trust.js').EnrichmentTrustRow }
  >;
  'housekeeping.trust.dismiss_promotion': RpcMethodSpec<
    { topic: string },
    { ok: true; effective: import('../enrichment-trust.js').EnrichmentTrustRow }
  >;

  /** D-285 — read the PERSISTED drift signals, one row per source topic.
   *
   *  ⛔ Why this exists: the `enrichment_drift_detected` broadcast was the
   *  ONLY way a client ever learned of drift, and a broadcast is a moment,
   *  not a state. Measured on a live paired browser: the banner renders when
   *  the producer fires with the panel open, and is GONE after a reload in
   *  the same tab seconds later — with the row still stored and the task's
   *  own last-run cell reading "5s ago". A verdict the owner's tokens paid
   *  for was visible to whoever happened to be looking at that second.
   *
   *  Returns the full stored signal (windows + distributions), which is what
   *  the drawer's drift section needs and what the narrow broadcast payload
   *  could never carry — `housekeeping-panel-mount` fed that section a
   *  hard-coded `{}` and said so in a comment naming this rpc's absence. */
  'housekeeping.drift.read': RpcMethodSpec<
    void,
    { rows: ReadonlyArray<import('../psi.js').ConfidenceDriftSignal> }
  >;

  /** D-285 follow-up — persist the owner's dismissal of a drift banner.
   *
   *  ⛔ WHY IT HAD TO EXIST. Before D-285 the banner was live-broadcast-only,
   *  so a dismissal lasted because nothing ever re-delivered the signal. D-285
   *  made the panel LOAD the stored row on every mount, and the dismissal was
   *  still `setState` — so the banner came back on every load, measured live:
   *  dismiss, reload, VISIBLE again. The read traded a verdict nobody saw for
   *  one nobody could get rid of.
   *
   *  The server half already existed: the producer reads the prior row's
   *  `dismissed_at` and carries it forward while severity is unchanged, so a
   *  dismissal is scoped to ONE computation by construction — re-arming on the
   *  next transition, which is the rule the banner documents. All that was
   *  missing was the owner being able to set it once. */
  'housekeeping.drift.dismiss': RpcMethodSpec<
    { source_topic: string },
    { ok: true; effective: import('../psi.js').ConfidenceDriftSignal }
  >;

  /** D-136 §A.12 P7 — topic-reset rpc. Two-step dry-run-then-confirm
   *  pattern: caller invokes once without `confirmation_token` to
   *  receive an impact summary + freshly-minted token; second call
   *  with that token applies the reset. Tokens are server-side state
   *  (in-memory `Map<token, ResetRequest>` with ~5min TTL) so request
   *  args are validated identically across both calls (replay-safe).
   *
   *  Behavior on confirm:
   *    1. Tombstones every non-pinned chain-head row matching
   *       `(topic, scope_filter?)` (sidecars dropped synchronously,
   *       value/meta NULLed, _id + event_at preserved per audit §10.2).
   *    2. Sets `lifecycle_action_pending = 'recompute'` on each
   *       tombstoned row so the next housekeeping cycle re-derives.
   *    3. When `reset_psi_baselines === true` (default for emits_confidence
   *       topics), drops `confidence_drift_signal` rows whose source-topic
   *       equals the reset target.
   *    4. Audit-logs the reset via `auditLog.logActivity` with
   *       `action: 'housekeeping.topic.reset'`.
   *
   *  Permission gate: paired-client (D-121) + write-tier. */
  'housekeeping.topic.reset': RpcMethodSpec<
    {
      topic: string;
      scope_filter?: 'mail' | 'contact' | 'calendar' | 'file';
      /** Default is `true` when the topic emits confidence (D-133) and
       *  `false` otherwise. PSI baselines lose meaning when the
       *  source-topic data has been wiped. */
      reset_psi_baselines?: boolean;
      /** When omitted → dry-run; the response carries a fresh token
       *  + impact summary. When provided → confirm; must match a
       *  prior dry-run for the same topic + scope_filter +
       *  reset_psi_baselines combination, within the TTL window
       *  (~5 minutes), unused since mint. */
      confirmation_token?: string;
    },
    {
      /** Dry-run path: `false`. Confirm path: `true`. */
      applied: boolean;
      /** Set on the dry-run path; null on the confirm path. Single-use
       *  + TTL-bound (server-side state). */
      confirmation_token: string | null;
      /** Wall-clock expiry (epoch ms) of the dry-run token. Null on
       *  confirm. */
      expires_at: number | null;
      /** Echo the request shape back so the UI can render the impact
       *  preview without holding state. */
      topic: string;
      scope_filter: 'mail' | 'contact' | 'calendar' | 'file' | null;
      reset_psi_baselines: boolean;
      /** Pre-flight numbers (dry-run + confirm both populate). */
      impact: {
        rows_to_tombstone: number;
        pinned_protected: number;
        psi_baselines_to_drop: number;
        estimated_recompute_tokens: number;
      };
      /** Confirm-path actuals; on dry-run all fields are zero. */
      applied_summary: {
        rows_tombstoned: number;
        rows_recompute_enqueued: number;
        psi_baselines_dropped: number;
        pinned_skipped: number;
      };
    }
  >;

  /** D-136 §A.13.1 P7.G — Settings UI capstone proxy over the existing
   *  `housekeeping.registry.describe` MCP handler. Mirrors the MCP
   *  output shape but bypasses the `mcp_exposed: 'private'` filter so
   *  the user sees every topic to toggle the override. The per-topic
   *  `mcp_exposed` field still reflects the effective policy (override
   *  > registry default) so the UI can paint the correct check state.
   *  Read-only, no auth gate beyond paired-client. */
  'housekeeping.registry.describe': RpcMethodSpec<
    void,
    import('../mcp.js').RegistryDescribeRpcOutput
  >;

  /** D-145 PA11 — LLM result cache summary stats for the Settings →
   *  Housekeeping per-pair "LLM result cache" card. Aggregates the
   *  per-pair `llm_result_cache` table into total entries / total
   *  hits / per-topic breakdown + surfaces the last `gcDanglingRefs`
   *  task completion timestamp via the housekeeping state store.
   *
   *  Per-topic buckets derive from each row's `result_path` via
   *  `parseEnrichmentPath`; rows that no longer parse bucket under
   *  `_malformed` so the GC surface stays observable from the UI
   *  without a console session.
   *
   *  Read-only, no auth gate beyond paired-client. Returns the
   *  `unsupported` error when `llmResultCache` isn't wired (e.g. the
   *  storage substrate is locked / not yet initialized). */
  'housekeeping.cache.stats': RpcMethodSpec<
    void,
    {
      total_entries: number;
      total_hits: number;
      per_topic: ReadonlyArray<{
        topic: string;
        entry_count: number;
        hit_count: number;
      }>;
      /** Wall-clock epoch ms of the last successful
       *  `llm-result-cache-gc` task completion. Null when the task has
       *  never run on this pair. */
      last_gc_at: number | null;
    }
  >;

  /** D-145 PA11 — Clear-cache action surfaced on the Settings →
   *  Housekeeping "LLM result cache" card. Drops every row in the
   *  per-pair `llm_result_cache` table; the UI's two-stage confirm
   *  pattern is the consent surface. Emits a `housekeeping_cache_clear`
   *  audit row stamped with the requesting paired-client's
   *  `instance_id` so the action is reconstructable post-hoc.
   *
   *  Permission gate: paired-client (D-121 `instance_id` required;
   *  unregistered connections rejected). Returns `unsupported` when
   *  `llmResultCache` isn't wired. */
  'housekeeping.cache.clear': RpcMethodSpec<
    void,
    {
      ok: true;
      /** Number of rows dropped by the clear. Zero when the cache was
       *  already empty (still `ok: true`; the action is idempotent). */
      rows_deleted: number;
    }
  >;

  /** D-136 §A.13.5 P7.G — read every per-topic MCP visibility user
   *  override the user has set. Settings UI calls once on the MCP
   *  panel mount; the response carries explicit overrides only (topics
   *  absent → registry default applies). The Settings UI joins this
   *  with `housekeeping.registry.describe` to render the per-topic
   *  toggle row.
   *
   *  Read-only, no permission gate. */
  'mcp.visibility.read': RpcMethodSpec<
    void,
    {
      overrides: ReadonlyArray<{
        topic: string;
        policy: 'public' | 'private';
        updated_at: number;
      }>;
    }
  >;

  /** D-136 §A.13.5 P7.G — write a single per-topic MCP visibility user
   *  override. Pass `policy: null` to clear the override (revert to
   *  registry default). Idempotent on repeated writes; bumps
   *  `updated_at` on every set.
   *
   *  Permission gate: paired-client (D-121 instance_id required;
   *  unregistered connections rejected). */
  'mcp.visibility.write': RpcMethodSpec<
    {
      topic: string;
      /** `null` = clear the override + fall back to registry default. */
      policy: 'public' | 'private' | null;
    },
    {
      ok: true;
      /** Effective policy after the write — override when set, registry
       *  default otherwise. UI uses this to confirm the new state without
       *  a follow-up read. */
      effective_policy: 'public' | 'private';
    }
  >;

  // ── Settings → Contract grants (grant-foundation slice 3) ───────
  //
  // The unified `(contract × grant)` matrix surface (D-187 amendment
  // `693b7d03`). Read/write a contract's grant ENTRIES — `<operation_id>`
  // (op admission) | `data.<collection>` (collection read) | `enrichment.<topic>`
  // (topic read), one consolidated namespace. The two D-174 R22 transpose UIs
  // read this: `read` = a contract's row, `read_by_entry` = an entry's column.
  // `contract.grant.*` is MCP-reserved (channel isolation) so a contracted agent
  // can never call `write` to widen its own grants — only the owner's paired
  // client configures grants.

  /** Paired-owner fixture rehearsal and reviewed automation configuration. */
  'automation.rehearsal.get': RpcMethodSpec<{ target: import('../automation-rehearsal.js').RehearsalTarget; draft_revision?: number }, import('../automation-rehearsal.js').RehearsalView>;
  'automation.rehearsal.save': RpcMethodSpec<import('../automation-rehearsal.js').RehearsalSave, import('../automation-rehearsal.js').RehearsalMutation>;
  'automation.rehearsal.test': RpcMethodSpec<import('../automation-rehearsal.js').RehearsalTest, import('../automation-rehearsal.js').RehearsalView & { comparison: import('../automation-rehearsal.js').RehearsalComparison }>;
  'automation.rehearsal.prepare': RpcMethodSpec<import('../automation-rehearsal.js').RehearsalPrepare, import('../automation-rehearsal.js').RehearsalReview>;
  'automation.rehearsal.activate': RpcMethodSpec<import('../automation-rehearsal.js').RehearsalActivate, import('../automation-rehearsal.js').RehearsalMutation>;
  'automation.rehearsal.delete': RpcMethodSpec<{ target: import('../automation-rehearsal.js').RehearsalTarget; expected_revision: number; request_id: string }, { revision: number }>;
  'automation.trace.search': RpcMethodSpec<{ trigger_id: string; query: string }, { deals: import('../automation-trace.js').AutomationTraceDeal[] }>;
  'automation.trace.start': RpcMethodSpec<import('../automation-trace.js').AutomationTraceStart, import('../automation-trace.js').AutomationTraceView>;
  'automation.trace.get': RpcMethodSpec<{ trigger_id: string }, import('../automation-trace.js').AutomationTraceView | null>;
  'automation.trace.clear': RpcMethodSpec<{ trigger_id: string; trace_id: string }, { cleared: true }>;
  'automation.deal_pauses.list': RpcMethodSpec<{ trigger_id: string }, import('../automation-deal-pause.js').AutomationDealPausesView>;
  'automation.deal_pauses.start': RpcMethodSpec<import('../automation-deal-pause.js').AutomationDealPauseStart, import('../automation-deal-pause.js').AutomationDealPausesView>;
  'automation.deal_pauses.resume': RpcMethodSpec<{ trigger_id: string; pause_id: string }, import('../automation-deal-pause.js').AutomationDealPausesView>;
  /** D-419 slice 1 — the owner's goals, the paired owner's only (`goals.` is MCP-reserved): each an outcome by a date that
   *  several of their automations serve (D-419 §5). `choices` is what the form offers: the numbers their
   *  recipes can give, and their automations. `try_number` reads one once. `save` keeps a new goal (`revision` null, the id
   *  made by the page) or a change to one; `start` reads its number and starts it, or starts one that ended again; `value`
   *  is the owner's number today, for one only they can give. `delete` removes it with its readings and its trail. */
  'goals.opportunities': RpcMethodSpec<{ view: 'automation' | 'today' }, import('../goals.js').GoalOpportunities>;
  'goals.list': RpcMethodSpec<Record<string, never>, { goals: import('../goals.js').GoalSummary[] }>;
  /** D-437 — the owner's long imports, the paired owner's only (`imports.` is MCP-reserved). Running its recipe begins one
   *  (`execute`). `act` pauses, resumes, begins again, asks the vendor now, cancels, or says yes to saving exactly what the
   *  review showed. */
  'imports.list': RpcMethodSpec<import('../imports.js').ImportListRequest, { imports: import('../imports.js').ImportView[] }>;
  'imports.act': RpcMethodSpec<import('../imports.js').ImportAct, { import: import('../imports.js').ImportView }>;
  'goals.get': RpcMethodSpec<{ goal_id: string }, { page: import('../goals.js').GoalPage }>;
  'goals.trail': RpcMethodSpec<{ goal_id: string; before: string }, { trail: import('../goals.js').GoalEntry[] }>;
  'goals.choices': RpcMethodSpec<Record<string, never>, import('../goals.js').GoalChoices>;
  'goals.try_number': RpcMethodSpec<{ number: import('../goals.js').GoalNumber; target_on: string }, { reading: import('../goals.js').GoalReading }>;
  'goals.save': RpcMethodSpec<{ goal_id: string; revision: number | null; draft: import('../goals.js').GoalDraft; value?: number },
    { goal: import('../goals.js').Goal }>;
  'goals.start': RpcMethodSpec<{ goal_id: string; revision: number; value?: number; count_from?: string }, { goal: import('../goals.js').Goal }>;
  'goals.end': RpcMethodSpec<{ goal_id: string; revision: number }, { goal: import('../goals.js').Goal }>;
  'goals.delete': RpcMethodSpec<{ goal_id: string }, { deleted: boolean }>;
  'goals.answer': RpcMethodSpec<{ goal_id: string; value: number }, { page: import('../goals.js').GoalPage }>;
  /** Slice 3 — Recued's own work on one: stopped and let go on, its answer to going on today past its AI turns, what its
   *  owner tells it, and a result of its that they delete. */
  'goals.pause': RpcMethodSpec<{ goal_id: string; revision: number; paused: boolean }, { goal: import('../goals.js').Goal }>;
  'goals.go_on': RpcMethodSpec<{ goal_id: string; yes: boolean }, { page: import('../goals.js').GoalPage }>;
  'goals.tell': RpcMethodSpec<{ goal_id: string; text: string }, { page: import('../goals.js').GoalPage }>;
  'goals.remove_result': RpcMethodSpec<{ goal_id: string; result_id: string }, { removed: boolean }>;
  /** Slice 4 — an automation that a goal's suggestion switched on, once the goal is over: it stays, or it is switched off
   *  (G6). `automation`: its key in the goal. */
  'goals.keep_automation': RpcMethodSpec<{ goal_id: string; automation: string; keep: boolean }, { page: import('../goals.js').GoalPage }>;
  /** D-348 §8 slice 2 — path 1's offers, the paired owner's only: the recipes the owner ran on the last three emails
   *  of one key with the same settings. `never` ends one for good (A5); `arm` makes its trigger, switched off, and
   *  saves a rehearsal of it against past facts for the owner to review. Neither switches anything on. */
  'automation.arrival_offers.expected_files': RpcMethodSpec<Record<string, never>, import('../arrival-offer.js').ExpectedFilesView>;
  'automation.arrival_offers.file_examples': RpcMethodSpec<import('../arrival-offer.js').ExpectedFilePage, {
    examples: import('../arrival-offer.js').ExpectedFileExample[];
    before?: { received_at: number; record_id: string };
  }>;
  'automation.arrival_offers.csv_columns': RpcMethodSpec<import('../arrival-offer.js').ExpectedCsvSource, import('../arrival-offer.js').ExpectedCsvPreview>;
  'automation.arrival_offers.accept_file': RpcMethodSpec<{ id: string; token: string }, import('../arrival-offer.js').ExpectedFileView>;
  'automation.arrival_offers.expect_file': RpcMethodSpec<import('../arrival-offer.js').ExpectedFileInput, import('../arrival-offer.js').ExpectedFileView>;
  'automation.arrival_offers.stop_expecting_file': RpcMethodSpec<{ id: string }, { removed: boolean }>;
  'automation.arrival_offers.list': RpcMethodSpec<Record<string, never>, { offers: import('../arrival-offer.js').ArrivalOffer[] }>;
  'automation.arrival_offers.never': RpcMethodSpec<{ offer_id: string }, { offer_id: string }>;
  'automation.arrival_offers.arm': RpcMethodSpec<{ offer_id: string; request_id: string }, import('../arrival-offer.js').ArrivalOfferArmed>;
  /** D-348 §8.8 slice 4c — path 2's suggestions, the paired owner's only: the would-be automation run on a new email of
   *  a key the owner handled the same way three times, its change held. `list` reads those waiting, or one email's;
   *  `answer` is the card's Do it (with `written`, the owner's change to what the AI wrote: Edit), Not this one, or Never
   *  for this kind. The held change runs only on Do it. */
  'automation.arrival_suggestions.list': RpcMethodSpec<{ email?: import('../mail-facts.js').MailFactEmailRef },
    { suggestions: import('../arrival-offer.js').ArrivalSuggestion[] }>;
  'automation.arrival_suggestions.answer': RpcMethodSpec<{ suggestion_id: string;
    answer: import('../arrival-offer.js').ArrivalSuggestionAnswer; written?: Record<string, string> },
    { suggestion_id: string; status: import('../arrival-offer.js').ArrivalSuggestionStatus }>;
  /** D-348 §8.8 slice 4d — Make it an automation, from a suggestion's card: its draft saved as the owner's recipe and a
   *  trigger on its key armed switched off, with a rehearsal of past emails saved on it in the owner's name. A second
   *  call, or one for another suggestion of the key, gets what the first made. */
  'automation.arrival_suggestions.automate': RpcMethodSpec<{ suggestion_id: string; request_id: string },
    import('../arrival-offer.js').ArrivalSuggestionAutomated>;
  /** D-410 slice 4a — an AI automation's case, as the paired owner reads it (§7, §17), and taking it over and handing it
   *  back (ruling 15). Null: no such case, or the Chat is not a case's. MCP-reserved (`ai_automation.`). */
  'ai_automation.case.get': RpcMethodSpec<import('../ai-automation-playbook.js').AiAutomationCaseRef, import('../ai-automation-playbook.js').AiAutomationCaseView | null>;
  'ai_automation.request.check': RpcMethodSpec<import('../automation-capability.js').AutomationCapabilityRequest, import('../automation-capability.js').AutomationCapability>;
  'ai_automation.request.rehearse': RpcMethodSpec<import('../automation-request.js').AutomationRehearsalInput, import('../automation-request.js').AutomationRehearsalResult>;
  'ai_automation.request.refine': RpcMethodSpec<import('../automation-request.js').AutomationRefinement, import('../automation-request.js').AutomationStart>;
  'ai_automation.request.preview': RpcMethodSpec<import('../automation-request.js').AutomationPreviewInput | import('../automation-request.js').AutomationSavedPreview, import('../automation-request.js').AutomationPreview>;
  'ai_automation.request.activate': RpcMethodSpec<import('../automation-request.js').AutomationRef, import('../automation-request.js').AutomationReceipt>;
  'ai_automation.request.github': RpcMethodSpec<import('../github-conversations.js').GithubCommand, import('../github-conversations.js').GithubView>;
  'ai_automation.request.growth': RpcMethodSpec<import('../automation-growth.js').GrowthCommand, import('../automation-growth.js').GrowthView>;
  'ai_automation.request.monitor': RpcMethodSpec<import('../automation-monitor.js').MonitorCommand, import('../automation-monitor.js').AutomationMonitor>;
  'ai_automation.request.reply': RpcMethodSpec<import('../automation-request.js').AutomationReplyChoice, import('../mail-follow-up.js').MailFollowUp>;
  'ai_automation.request.suggestions': RpcMethodSpec<import('../automation-request.js').AutomationSuggestionChoice, void>;
  'ai_automation.request.history': RpcMethodSpec<import('../automation-request.js').AutomationRef, import('../automation-request.js').AutomationHistoryEstimate>;
  'ai_automation.request.discard': RpcMethodSpec<import('../automation-request.js').AutomationRef, { discarded: true }>;
  'ai_automation.request.control': RpcMethodSpec<import('../automation-request.js').AutomationControl, import('../automation-request.js').AutomationWatch>;
  'ai_automation.request.status': RpcMethodSpec<void, import('../automation-request.js').AutomationStatus>;
  'ai_automation.case.take_over': RpcMethodSpec<{ case_id: string }, import('../ai-automation-playbook.js').AiAutomationTakeOverResult>;
  'ai_automation.case.hand_back': RpcMethodSpec<{ case_id: string }, import('../ai-automation-playbook.js').AiAutomationHandBackResult>;
  /** D-410 slice 12e, its fifth part — the owner says a tenant's request is done (ruling 32): it closes, and what waits
   *  for its contractor or its visit is withdrawn. Refused for any other case. The owner's alone. MCP-reserved
   *  (`ai_automation.`). */
  'ai_automation.case.visit_cancelled': RpcMethodSpec<{ case_id:string; revision:string },
    import('../ai-automation-tenant-request.js').AiAutomationTenantRequestDoneResult>;
  'ai_automation.case.done': RpcMethodSpec<{ case_id: string }, import('../ai-automation-tenant-request.js').AiAutomationTenantRequestDoneResult>;
  /** D-410 slice 4a, part 2's last step — approve every ask of one kind at once (§15.5): the asks the owner was shown,
   *  by id, at most `AI_AUTOMATION_ASKS_APPROVE_MAX`, all still of one kind. Refused while the server is paused. */
  'ai_automation.asks.approve': RpcMethodSpec<{ ask_ids: readonly string[] }, import('../ai-automation-playbook.js').AiAutomationAsksApproveResult>;
  /** D-410 slice 4b — an AI automation's log, newest first, a page at a time (§17.1): every entry of its cases' logs,
   *  each with its case and the case's Chat. The owner's alone, as its cases are. MCP-reserved (`ai_automation.`). */
  'ai_automation.cases.attention': RpcMethodSpec<import('../automation-live.js').AttentionRequest, import('../automation-live.js').AttentionPage>;
  'ai_automation.case.offer': RpcMethodSpec<import('../automation-live.js').OfferRequest, import('../automation-live.js').OfferReview>;
  'ai_automation.case.change_reminder': RpcMethodSpec<import('../automation-live.js').ChangeReminderRequest, import('../automation-live.js').ReminderTiming>;
  'ai_automation.playbooks.list': RpcMethodSpec<import('../automation-live.js').ShelfRequest, import('../automation-live.js').PlaybookShelf>;
  'ai_automation.playbooks.save': RpcMethodSpec<import('../automation-live.js').PlaybookSaveRequest, import('../automation-live.js').PlaybookShelf>;
  'ai_automation.playbook.versions': RpcMethodSpec<import('../automation-live.js').PlaybookRequest, import('../automation-live.js').PlaybookHistory>;
  'ai_automation.playbook.draft': RpcMethodSpec<import('../automation-live.js').RuleDraftRequest, import('../automation-live.js').PlaybookHistory>;
  'ai_automation.playbook.results': RpcMethodSpec<import('../automation-live.js').OutcomeRequest, import('../automation-live.js').OutcomeComparison>;
  'ai_automation.cases.live': RpcMethodSpec<import('../automation-live.js').LiveCasesRequest, import('../automation-live.js').LiveCasesPage>;
  'ai_automation.case.explain_mail': RpcMethodSpec<import('../automation-live.js').ExplainMailRequest, import('../automation-live.js').ExplainMailResult>;
  'ai_automation.case.alternatives': RpcMethodSpec<import('../automation-live.js').BookingAlternativesRequest, import('../automation-live.js').BookingAlternatives>;
  'ai_automation.cases.list': RpcMethodSpec<import('../ai-automation-playbook.js').AutomationCasesRequest, import('../ai-automation-playbook.js').AutomationCasesPage>;
  'ai_automation.case.history': RpcMethodSpec<import('../ai-automation-playbook.js').AutomationHistoryRequest, import('../ai-automation-playbook.js').AutomationHistoryPage | null>;
  'ai_automation.log.list': RpcMethodSpec<import('../ai-automation-playbook.js').AiAutomationLogRequest, import('../ai-automation-playbook.js').AiAutomationLogPage>;
  /** D-410 slice 4b — an AI automation's What it does (§17.3): every piece of it, each in a sentence the server words,
   *  with where it is set and whether it holds for every automation; a piece it cannot read says so. Reads, sets none.
   *  The owner's alone, as its log is. MCP-reserved (`ai_automation.`). */
  'ai_automation.what_it_does': RpcMethodSpec<import('../ai-automation-what-it-does.js').AiAutomationWhatItDoesRequest, import('../ai-automation-what-it-does.js').AiAutomationWhatItDoes>;
  /** D-410 slice 4b — the Set up page's line for each AI automation (§17.3): whether it is switched on, whether it is in
   *  rehearsal, and its gaps, each as its What it does says it. Reads, sets none. The owner's alone, as its What it does
   *  is. MCP-reserved (`ai_automation.`). */
  'ai_automation.setup': RpcMethodSpec<void, import('../ai-automation-what-it-does.js').AiAutomationSetup>;
  /** D-410 ruling 17, part 4c — what a change would let an AI automation's records start, before it goes (§6.1). The app
   *  sends the request it is about to send, by its rpc (`AI_AUTOMATION_RECORD_START_CHANGES`); Recued makes the change
   *  on a copy, as that rpc's handler makes it, and answers what it adds for each automation: a recipe its records
   *  would start, or one they start that would act without asking. A request its rpc refuses adds nothing. Reads, sets
   *  none. The owner's alone, as What it does is. MCP-reserved (`ai_automation.`). */
  'ai_automation.record_starts.preview': RpcMethodSpec<import('../ai-automation-record-starts.js').AiAutomationRecordStartsPreviewRequest, import('../ai-automation-record-starts.js').AiAutomationRecordStartsPreview>;
  /** D-410 ruling 25, part 5e — a sales automation's price source (§3.9). `try`: its recipe proven as a check's recipe
   *  is, run as the owner's own on an email's inputs (its sender, subject and text, and what its case has read; the
   *  owner's own over them), and its price held by checkpoint 1 to the sender and the automation's ceilings. Sets
   *  nothing. `set`: keep one once its try holds, stamped with its recipe as proven, or take the automation's away
   *  (`price_source: null`); the dish's one write for it. The owner's alone, as What it does is. Refused while paused:
   *  the recipe reads the owner's accounts. MCP-reserved (`ai_automation.`). */
  'ai_automation.price_source.try': RpcMethodSpec<import('../ai-automation-price.js').AiAutomationPriceTryRequest, import('../ai-automation-price.js').AiAutomationPriceTry>;
  'ai_automation.price_source.set': RpcMethodSpec<import('../ai-automation-price.js').AiAutomationPriceSetRequest, import('../ai-automation-price.js').AiAutomationPriceSet>;
  /** D-410 slice 7, part 3 — an AI automation's learned rules (§17.1; ruling 24): its live ones (`automation_id`), or
   *  every automation's for Contracts, each with what it lets go, where it holds, when it lapses and the asks that taught
   *  it. `end`: End rule, the owner ending one, whose approvals count again from then. The owner's alone, as its log is.
   *  MCP-reserved (`ai_automation.`). */
  'ai_automation.learned.list': RpcMethodSpec<import('../ai-automation-learning.js').AiAutomationLearnedRequest | void, import('../ai-automation-learning.js').AiAutomationLearnedList>;
  'ai_automation.action.wrong_call': RpcMethodSpec<import('../ai-automation-playbook.js').AiAutomationWrongCallRequest, import('../ai-automation-playbook.js').AiAutomationWrongCallResult>;
  'ai_automation.learned.end': RpcMethodSpec<import('../ai-automation-learning.js').AiAutomationLearnedEndRequest, import('../ai-automation-learning.js').AiAutomationLearnedEnd>;
  /** D-410 slice 9, the Automation page's half (ruling 27) — what each of Recued's presets would have done with the calls
   *  an automation's log keeps, for its grid's settings on its page (§1.1, §4). Reads, sets none. The owner's alone, as
   *  its log is. MCP-reserved (`ai_automation.`). */
  'ai_automation.rehearsal.presets': RpcMethodSpec<import('../ai-automation-settings.js').AiAutomationRehearsalPresetsRequest, import('../ai-automation-what-it-does.js').AiAutomationPresetCounts>;
  /** D-410 slice 9, part 3 (ruling 27) — what an automation knows and reads, for its settings: its notes by title (and
   *  the ones gone), the owner's other notes to add, and each lookup Recued declares with whether its app is installed
   *  (§6). Reads, sets none. The owner's alone. MCP-reserved (`ai_automation.`). */
  'ai_automation.knowledge.read': RpcMethodSpec<import('../ai-automation-settings.js').AiAutomationKnowledgeRequest | { for_setup: true }, import('../ai-automation-settings.js').AiAutomationKnowledgeRead>;
  /** D-410 slice 10, part 4 — what an automation's limits follow, for its settings (§4; ruling 11): its busiest hour and
   *  day of the last 30, from its log, from which its settings work out the limits it acts within, as its turn does.
   *  Reads, sets none. The owner's alone, as its log is. MCP-reserved (`ai_automation.`). */
  'ai_automation.limits.history': RpcMethodSpec<import('../ai-automation-settings.js').AiAutomationLimitsHistoryRequest, import('../ai-automation-settings.js').AiAutomationLimitsHistory>;
  /** D-410 slice 10, part 4 — the messages Notify first's cells wait for, for an automation's settings (§4.1): "Your
   *  day" and Close the day, each on or off, whether it reaches the owner beyond the app, its time and what else it
   *  brings; null for one this server cannot tell. Asked with nothing. Reads, sets none: a message is turned on by
   *  `yours.change`. The owner's alone. MCP-reserved (`ai_automation.`). */
  'ai_automation.notify_first.messages': RpcMethodSpec<void, import('../ai-automation-settings.js').AiAutomationDayMessages>;
  /** D-410 slice 10 — every call held for its time (Notify first) that still waits or is going, of every automation,
   *  for Today (§4.1, §17.1): what it does, its case, when it goes, and its notice, which Stop and Stop all answer.
   *  Asked with nothing. Reads, sets none. The owner's alone. MCP-reserved (`ai_automation.`). */
  'ai_automation.waiting.list': RpcMethodSpec<void, import('../ai-automation-playbook.js').AiAutomationWaitingList>;
  /** D-410 part 5c, step 4a — what a booking app can book, read live for an automation's page, where the owner chooses
   *  where its bookings go (§7.5): its event or appointment types, read as the owner's own call on the app's one
   *  connection. Reads, sets none. The owner's alone. MCP-reserved (`ai_automation.`). It reaches the app, so a paused
   *  server refuses it. */
  'ai_automation.template.suggest': RpcMethodSpec<import('../playbook-template.js').TemplateRequest, import('../playbook-template.js').TemplateSuggestion>;
  'ai_automation.booking.types': RpcMethodSpec<import('../ai-automation-booking.js').AiAutomationBookingChoicesRequest, import('../ai-automation-booking.js').AiAutomationBookingTypes>;
  /** D-410 slice 12b, its fourth part — the mailboxes an automation's invoice reminders may go from, for its setting
   *  (`reminds_invoices.from`): each it reads, held by the check a reminder makes before it goes, and the automation that
   *  reminds when it is another. Reads this server's own mailboxes and triggers, sets none. The owner's alone.
   *  MCP-reserved (`ai_automation.`). */
  'ai_automation.invoice_reminders.mailboxes': RpcMethodSpec<import('../ai-automation-invoice.js').AiAutomationReminderMailboxesRequest, import('../ai-automation-invoice.js').AiAutomationReminderMailboxes>;
  /** D-410 slice 12e, its fifth part — what an automation's tenants' setting offers, for its form: whether Rental Book is
   *  installed, the mailboxes its rent reminders may go from (each held by the check a reminder makes before it goes),
   *  and the automation that chases rent when it is another. Reads, sets none. The owner's alone. MCP-reserved
   *  (`ai_automation.`). */
  'ai_automation.tenant_requests.offers': RpcMethodSpec<import('../ai-automation-tenant-request.js').AiAutomationTenantRequestsOffersRequest, import('../ai-automation-tenant-request.js').AiAutomationTenantRequestsOffers>;
  /** D-410 slice 10, part 4 — Auto switched on (§1.1, §4; the owner, 2026-12-11). `review`: what switching it on would
   *  let an automation do (what its grid would have done in rehearsal, each cell that acts on its own, the rules it
   *  learned, its limits), with the digest the switch echoes; reads, sets none. `switch_on`: the owner's yes to that
   *  review, refused when it no longer holds. `turn_off`: Turn off Auto, every cell asking again and its learned rules
   *  ended. Only these set Auto: a save keeps it as it is. The owner's alone. MCP-reserved (`ai_automation.`). */
  'ai_automation.auto.review': RpcMethodSpec<import('../ai-automation-auto.js').AiAutomationAutoRequest, import('../ai-automation-auto.js').AiAutomationAutoReview>;
  'ai_automation.auto.switch_on': RpcMethodSpec<import('../ai-automation-auto.js').AiAutomationAutoSwitchOnRequest, import('../ai-automation-auto.js').AiAutomationAutoSwitchedOn>;
  'ai_automation.auto.turn_off': RpcMethodSpec<import('../ai-automation-auto.js').AiAutomationAutoTurnOffRequest, import('../ai-automation-auto.js').AiAutomationAutoTurnedOff>;

  /** Paired-owner admission examples and reviewed grant revisions. Never an execution permit. */
  'contract.regression.get': RpcMethodSpec<{ contract_id: string; draft_revision?: number }, import('../permission-regression.js').PermissionWorkbenchView>;
  'contract.regression.save': RpcMethodSpec<import('../permission-regression.js').PermissionSave, import('../permission-regression.js').PermissionMutation>;
  'contract.regression.restore': RpcMethodSpec<import('../permission-regression.js').PermissionRestore, import('../permission-regression.js').PermissionMutation>;
  'contract.regression.test': RpcMethodSpec<import('../permission-regression.js').PermissionTest,
    import('../permission-regression.js').PermissionWorkbenchView & { comparison: import('../permission-regression.js').PermissionComparison }>;
  'contract.regression.prepare': RpcMethodSpec<import('../permission-regression.js').PermissionPrepare, import('../permission-regression.js').PermissionReview>;
  'contract.regression.activate': RpcMethodSpec<import('../permission-regression.js').PermissionActivate, import('../permission-regression.js').PermissionMutation>;
  'contract.regression.delete': RpcMethodSpec<{ contract_id: string; expected_revision: number; request_id: string }, { revision: number }>;

  /** Read a contract's UNIFIED grant set (op + collection + topic entries) — the
   *  contract-detail "row". Returns the EXPLICIT stored rows only (entries absent →
   *  the author default applies at the gate); the UI joins with the registry for the
   *  effective view (mirrors `mcp.visibility.read` + `housekeeping.registry.describe`).
   *  Read-only, no permission gate. */
  'contract.grant.read': RpcMethodSpec<
    { contract_id: string },
    {
      grants: ReadonlyArray<{
        entry_key: string;
        granted: boolean;
        set_at: number;
      }>;
    }
  >;

  /** The TRANSPOSE read — which contracts hold a given grant entry (the topic/op-detail
   *  "column"). A whole-scope filtered scan (an owner-surface read, not a gate hot
   *  path). Read-only. */
  'contract.grant.read_by_entry': RpcMethodSpec<
    { entry_key: string },
    {
      contracts: ReadonlyArray<{
        contract_id: string;
        granted: boolean;
        set_at: number;
      }>;
    }
  >;

  /** Grant / revoke / clear one entry for a contract. `granted: true` grants,
   *  `false` records an explicit REVOKE (survives the boot reconcile), `null` clears
   *  the row (revert to the author default). Idempotent.
   *
   *  Permission gate: paired-client (D-121); `contract.grant.*` is MCP-reserved so a
   *  contracted agent can never widen its own grants. */
  'contract.grant.write': RpcMethodSpec<
    {
      contract_id: string;
      entry_key: string;
      /** `null` = clear the row (revert to the author default). */
      granted: boolean | null;
    },
    {
      ok: true;
      /** Stored state after the write — `true`/`false` when set, `null` when cleared.
       *  The effective (author-default-applied) value is a read/gate concern. */
      granted: boolean | null;
    }
  >;

  /** D-339 slice 12a — the owner's chats' switch for a Body's numbers (`body-numbers.ts`), shown on
   *  every Body page: Off · Ask · Allow, as it stands (`read`) and set (`write`, audited). Off and on
   *  are the owner's own switches for the read's recipe and action (Self (you) on the Contracts page);
   *  Allow is a standing permission for their chats alone, never for an AI app.
   *
   *  Permission gate: `write` needs a paired client (D-121); `contract.grant.*` is MCP-reserved, so no
   *  app can switch a read on. */
  'contract.grant.body_numbers.read': RpcMethodSpec<void, { chats: BodyNumbersMode }>;
  'contract.grant.body_numbers.write': RpcMethodSpec<{ chats: BodyNumbersMode }, { chats: BodyNumbersMode }>;

  // ── Settings → Notifications (D-163 Slice C) ────────────────────
  //
  // Settings → Notifications surface. The `@recued/notification` block
  // owns the underlying settings record + readiness probe; these three
  // rpcs are the thin wire surface for the webclient panel. Per spec
  // § N.6 the panel renders one row per channel (5 today: ui / bridge /
  // slack / telegram / email) with a capability badge + readiness state
  // + per-row install/connect CTA when `ready === false`.
  //
  // Per-pair only; the namespace is in `MCP_RESERVED_RPC_PREFIXES`
  // (channel-isolation) so MCP-channel agents cannot mutate user
  // notification policy. Gated on `notificationsDeps` presence so dbless
  // harnesses surface `not_configured`.
  //
  // The three result discriminators (`ui_fixed` / `not_ready` /
  // `too_long`) are expected user-flow branches, NOT error throws — the
  // Settings UI renders them inline (route to install CTA / re-prompt
  // for shorter phrase / etc.). The handler returns them as typed
  // shapes; only `bad_request` / `not_configured` reach the rpc error
  // channel.

  'notifications.browser_reminders.status': RpcMethodSpec<void, { enabled: boolean }>;
  'notifications.browser_reminders.key': RpcMethodSpec<void, { application_server_key: string }>;
  'notifications.browser_reminders.enable': RpcMethodSpec<import('../browser-reminders.js').BrowserReminderSubscription, { enabled: boolean }>;
  'notifications.browser_reminders.disable': RpcMethodSpec<void, { enabled: boolean }>;
  'notifications.browser_approvals.status': RpcMethodSpec<void, { enabled: boolean }>;
  'notifications.browser_approvals.key': RpcMethodSpec<void, { application_server_key: string }>;
  'notifications.browser_approvals.enable': RpcMethodSpec<import('../browser-reminders.js').BrowserReminderSubscription, { enabled: boolean }>;
  'notifications.browser_approvals.disable': RpcMethodSpec<void, { enabled: boolean }>;
  /** D-163 N.6 / A.5 — render model for the Settings → Notifications
   *  panel. One `NotificationChannelToggleView` per channel in fixed
   *  order (`ui` first, then `bridge`, then the credential-backed remote
   *  channels). The render model is computed at read time from the
   *  per-pair `NotificationSettings` record + the injected
   *  `ChannelReadinessProbe`. */
  'notifications.describe': RpcMethodSpec<
    void,
    {
      rows: ReadonlyArray<
        import('../notifications.js').NotificationChannelToggleView
      >;
      /** R31 — the current anti-phishing verification phrase (D-158
       *  P2b-ii), so the panel can render + edit it as a panel-level
       *  setting alongside the channel matrix. Absent when none is set. */
      verification_phrase?: string;
      /** D-325 §15.7 amendment — whether a reminder reaches the owner's phone: a
       *  destination other than the app and the Browser Bridge, Yours'
       *  `phone_ready` rule. Absent from an older server or when it can't be read. */
      reaches_phone?: boolean;
      /** D-325 §15.7 amendment — why each channel whose Notify switch is on
       *  carries no reminder, so Settings can say which and where to fix it.
       *  Present exactly when `reaches_phone` is. */
      reminder_issues?: ReadonlyArray<
        import('../notifications.js').ReminderDestinationIssue
      >;
    }
  >;

  /** D-163 N.5 — toggle one channel. `ui` is fixed-on (returns
   *  `ok: false, reason: 'ui_fixed'` — the panel marks the ui row
   *  non-interactive so reaching this branch is defense-in-depth).
   *  Enabling a togglable channel whose readiness backing is absent is
   *  refused with `ok: false, reason: 'not_ready'` so the panel can
   *  route to the install / connect CTA. Disabling is never readiness-
   *  gated. */
  'notifications.set_channel': RpcMethodSpec<
    {
      channel: import('../notifications.js').NotificationChannelName;
      /** R31 — an axis patch (was a single `enabled` boolean). Toggle the
       *  notification and / or approval axis; an absent field preserves
       *  its prior value. An approval patch on a notify-only channel is
       *  refused (`approval_unsupported`). */
      patch: Partial<import('../notifications.js').NotificationChannelModeRow>;
    },
    import('../notifications.js').NotificationSetChannelResult
  >;

  /** D-158 P2b-ii — set or clear the anti-phishing verification phrase
   *  rendered on the email ask landing page. A non-empty trimmed string
   *  sets it; `null` / empty / whitespace-only clears it. An over-length
   *  phrase is refused (`ok: false, reason: 'too_long', max`) so the
   *  Settings UI can cap its input. */
  'notifications.set_verification_phrase': RpcMethodSpec<
    { phrase: string | null },
    import('../notifications.js').NotificationSetVerificationPhraseResult
  >;

  /** D-169 P1 — per-bridge sub-row render model for the Settings →
   *  Notifications page. One row per paired bridge in pair-time order;
   *  returns `[]` when no bridges are paired (or the server isn't wired
   *  with a bridge roster probe). Independent of `notifications.describe`,
   *  which still returns the channel-level toggle (the channel-level
   *  bridge toggle plus the per-bridge sub-rows render together).
   *
   *  Per-pair only; reserved for local-UI (`notifications.` prefix is in
   *  `MCP_RESERVED_RPC_PREFIXES`). An MCP-channel agent must never read /
   *  write per-bridge mode flags (channel-isolation). */
  'notifications.describe_bridges': RpcMethodSpec<
    void,
    {
      rows: ReadonlyArray<import('../notifications.js').NotificationBridgeRow>;
    }
  >;

  /** D-169 P1 — toggle one mode flag (notification + / or approval) on
   *  one paired bridge. `bridge_id` is the durable
   *  `client_tokens.token_id`. An unknown id surfaces
   *  `ok: false, reason: 'bridge_unknown'` so the Settings UI refreshes
   *  its row list (likely an unpair just happened in another tab).
   *  Disabling is never gated; enabling is not readiness-gated past
   *  "bridge exists" (the bridge channel's overall readiness is the
   *  channel-level toggle's gate, D-163 N.5). */
  'notifications.set_bridge_mode': RpcMethodSpec<
    {
      bridge_id: string;
      /** Partial patch — absent fields preserve prior value. */
      patch: Partial<import('../notifications.js').NotificationBridgeModeRow>;
    },
    import('../notifications.js').NotificationSetBridgeModeResult
  >;

  /** D-169 P2 Slice 4 — the CALLER's OWN bridge mode flags, keyed on the
   *  authenticated `WsClient.client_token_id` (no arg — a client can only
   *  ask about itself; the server never trusts a client-supplied id).
   *  Returns `{ modes: null }` when the caller is not a recognised paired
   *  bridge (the webclient, or a token with no bridge row). The bridge
   *  side panel reads this on mount + each periodic refresh to gate its
   *  approval-card rendering on THIS bridge's approval mode (interactive
   *  when ON, read-only when OFF — the Slice 4 client-side gate). Per-pair,
   *  reserved local-UI (`notifications.` prefix is in
   *  `MCP_RESERVED_RPC_PREFIXES`) — an MCP-channel agent must never read a
   *  bridge's mode flags (channel-isolation); the server filters the
   *  roster to the caller's own row so no bridge ever sees another's
   *  modes. */
  'notifications.my_bridge_mode': RpcMethodSpec<
    void,
    {
      modes: import('../notifications.js').NotificationBridgeModeRow | null;
    }
  >;

  // ── Packs (D-145 PA10 follow-on) ────────────────────────────────
  //
  // Atomic bulk-pack install rpc. Accepts a raw `BulkPackManifest` +
  // the set of permissions the user explicitly approved in the Settings
  // → Packs install dialog. The handler parses + validates the manifest,
  // resolves each `recipes[]` entry against the per-pair `RecipeStore`
  // (memory override → SQLite → bundled), and hands the resolved input
  // to `installBulkPackOnServer` — the same engine path foundation
  // packs use at boot.
  //
  // Per-pair only; `packs.` is in `MCP_RESERVED_RPC_PREFIXES`
  // (channel-isolation). A pack install transaction commits recipes +
  // body-content MCP grants in one
  // atomic step — an MCP-channel mutator would let a compromised agent
  // land body-content grants the
  // user never approved, or upsert arbitrary recipes. The Settings UI
  // surfaces `manifest.requires` to the user; the rpc adds
  // `BULK_PACK_INSTALL_PERMISSION` to the granted set automatically
  // (the rpc invocation itself is the install-action consent signal,
  // matching the foundation-pack pre-install path).
  //
  // The handler gates on `packInstallDeps.recipeStore` presence so
  // dbless harnesses surface `not_configured`.
  //
  // The result is the engine's `BulkPackInstallResult` object — `ok: false`
  // paths (`permission_denied` / `version_mismatch` / `unresolved` /
  // `validator_rejected` / `unexpected`) return on the rpc result body,
  // not the error channel; the Settings UI renders each `failure.code`
  // with targeted copy. Only manifest-validator failures + arg-shape
  // problems reach the rpc error channel as `bad_request`.
  /** Owner reminder state for installed Pack permissions; never grants access. */
  'packs.reconnect_later': RpcMethodSpec<
    import('../pack-reconnect-worklist.js').PackReconnectRequest,
    import('../pack-reconnect-worklist.js').PackReconnectResponse
  >;
  /** D-145 PA10 follow-on — install a bulk pack from a raw manifest.
   *  `manifest` is the unparsed JSON the install dialog accepted; the
   *  handler runs `parseBulkPackManifest` against it (errors surface
   *  as `bad_request` with the first issue's path + message).
   *  `granted_permissions` is the closed-list set the user approved in
   *  the dialog — typically equal to `manifest.requires` (the engine
   *  rejects with `permission_denied` if a required entry is missing).
   *  Returns the engine's `BulkPackInstallResult` as the rpc result so
   *  the Settings UI can render targeted failure copy per
   *  `failure.code`. */
  /** D-247 D15 — what installing this manifest will make the AI able to reach.
   *
   *  ⛔ SERVER-RESOLVED. `chat_exposed` lives on the recipe BODY, which the
   *  manifest does not carry (measured: 0 of 2,310 refs across 340 shipped
   *  packs), and it resolves through the SAME function the install runs so the
   *  preview cannot name a different set from the one the install enables.
   *
   *  ⛔ `resolved: false` ⇒ the picker renders NOTHING. A count it cannot verify
   *  is assurance-shaped non-assurance; the install then proceeds under the
   *  existing pack-level consent, unchanged.
   *
   *  ⚠ Not a gate. It changes what the owner SEES, never what the install writes.
   *
   *  D-311 — `marketplace`: this manifest came from `packs.resolveBySlug` and will
   *  install through `packs.installBySlug`. The server then resolves its recipes
   *  and the packs it brings in from the marketplace, as that install will (and
   *  unmarked: a preview installs nothing). Without it, both come from the server's
   *  bundled packs only, which on a deployed server hold only the foundation packs.
   *  A server that predates D-311 ignores it and answers as before.
   *
   *  `slug` — the marketplace's own copy of a pack, read by the server (whatever copy
   *  it has itself), since that is what `packs.installBySlug` installs. The answer then
   *  carries that `manifest` and its `manifest_review_hash`, to send back as the
   *  install's `expected_manifest_hash`. Rejects `not_found` when the marketplace has
   *  no such pack or could not be read; a server that predates it rejects
   *  `bad_request`, as for any call without a manifest. */
  'packs.update.get': RpcMethodSpec<{ pack_slug: string }, import('../pack-update.js').PackUpdateView>;
  'packs.update.stage': RpcMethodSpec<import('../pack-update.js').PackUpdateStage, import('../pack-update.js').PackUpdateView>;
  'packs.update.test': RpcMethodSpec<import('../pack-update.js').PackUpdateTest, import('../pack-update.js').PackUpdateTestResult>;
  'packs.update.apply': RpcMethodSpec<import('../pack-update.js').PackUpdateApply, import('../pack-update.js').PackUpdateApplyResult>;
  'packs.update.release': RpcMethodSpec<import('../pack-update.js').PackUpdateRelease, import('../pack-update.js').PackUpdateView>;
  'packs.update.restore': RpcMethodSpec<import('../pack-update.js').PackRestoreStage, import('../pack-update.js').PackUpdateView>;
  'packs.install_preview': RpcMethodSpec<
    { manifest: unknown; marketplace?: boolean } | { slug: string },
    {
      resolved: boolean;
      /** The pack a `slug` named, and its review hash. */
      manifest?: import('../bulk-pack.js').BulkPackManifest;
      manifest_review_hash?: string;
      update_tests?: { managed: boolean; manifest_hash: string };
      vendor_permissions?: import('../pack-vendor-permissions.js').PackVendorPermissionReview;
      will_enable: Array<{
        publisher_id: string;
        recipe_id: string;
        name: string;
        /** D10's consent-copy class. `unknown` when the closure is underivable —
         *  a confident wrong label is worse than an honest blank. */
        grant_class: 'constraining' | 'read_adapter' | 'open_adapter' | 'unknown';
        top_risk: 'read' | 'write' | 'admin' | 'destructive' | null;
        operation_ids: string[];
        /** D-247 D15.1 — the owner's own switch for it as it stands, and whether this
         *  install leaves it so whatever level is picked (`recipeOnAfterInstall`).
         *  Absent from an older server, where the level decides nothing for a pack that
         *  comes with Recued: the dialog then lists the Recipes as it did before. */
        owner_switch?: import('../bulk-pack.js').OwnerRecipeSwitch;
      }>;
      /** Refs that resolved but install CLOSED (`chat_exposed` false). */
      hidden_count: number;
      /** What each recipe the pack brings is called, hidden ones included: `will_enable`
       *  names only those an AI may call, and a manifest knows a recipe by its slug alone.
       *  Absent from a server that cannot say. */
      recipe_names?: Array<{ slug: string; name: string }>;
      /** D-320 slice 2j (ruling 16) — the owner's connections every other installed
       *  pack of this pack's sign-in lists (one such pack at least), set up and
       *  accepted by its requirement: the install dialog offers them, ticked,
       *  beside "Will connect" (`packs.install`'s `also_connections`). Absent
       *  when there are none, and from a server without it. */
      shared_connections?: Array<{ connection_name: string; display_name: string }>;
      /** The connections this install sets up by itself, the pack's own and those of the
       *  packs it brings in: their service, at `address`, asks for no key, so there is
       *  nothing for the owner to do. Absent when there are none, and from a server that
       *  leaves each to the owner. */
      keyless_connections?: Array<{ pack_slug: string; address: string }>;
      /** D-295 — the webhooks the owner must choose for this install (the pack
       *  and the dependencies it will install). Absent from a server that
       *  cannot say; empty when none are needed. */
      webhook_plan?: import('../webhook-profiles.js').PackWebhookPlanEntry[];
      /** D-305 — permissions the packs this install brings in with it need beyond
       *  this pack's own `requires`, each with the names of the packs that need it.
       *  The install refuses when one is not granted, so the dialog offers them beside
       *  the pack's own. Computed by the install's own dependency walk, which skips a
       *  dependency that is already installed. Absent from a server that cannot say,
       *  or when the dependencies cannot be walked (the install then says why); empty
       *  when none are needed. */
      dependency_requires?: Array<{ permission: string; needed_by: string[] }>;
      /** D-310 — the packs this install brings in with it, by the install's own
       *  dependency walk (a pack already installed at the version needed is not
       *  here), so the dialog can list them and ask what each may do. A bundled
       *  pack was installed at its authored read defaults, whatever the owner chose
       *  for the pack that brought it: an add-on that writes into it was refused
       *  `operation_not_granted` on its first write.
       *
       *  ⛔ ITS PRESENCE IS WHAT ADVERTISES `packs.install` `dependency_install_scopes`.
       *  A server that predates D-310 sends neither and would ignore the choices, so
       *  a client asks for them only when this is present. Absent when the
       *  dependencies cannot be walked (the install then says why); empty when the
       *  install brings in none. */
      dependency_packs?: Array<{
        pack_slug: string;
        name: string;
        /** The packs of this install that declare it, by name. */
        needed_by: string[];
        /** Installed at an older version than one of them needs, so this install
         *  updates it. No Access choice is asked for it: D-310 leaves the update of
         *  an installed dependency as it was (see `dependencyAlreadySatisfied`). */
        updates?: true;
        /** The Access tiers its own install dialog offers (`installAccessOptions`),
         *  `read` first. Empty when it has nothing the choice grants. */
        access_options: import('../bulk-pack.js').InstallAccessTier[];
        /** The least tier that covers what the other packs of this install do with
         *  its operations, when that is more than Read, with the packs that do it.
         *  At Read only, those steps are refused `operation_not_granted`. */
        needs?: { access: 'write' | 'all'; by: string[] };
        /** D-310 REV 2 — the least tier its OWN workflows need from its own Access,
         *  when that is more than Read (`needs` covers only the other packs). */
        own_needs?: 'write' | 'all';
        /** D-247 D15.1 — the Recipes it offers to AIs, as `will_enable` has them: which of
         *  them the owner's own AI gets at the level this pack comes in at, and which of
         *  the installing pack's own that level turns on (`recipesOnAfterInstall`). Absent
         *  from an older server, and for a pack this install only updates: no level is
         *  picked for that one, so each switch stays at its own. */
        recipes?: Array<{
          recipe_id: string;
          top_risk: 'read' | 'write' | 'admin' | 'destructive' | null;
          owner_switch: import('../bulk-pack.js').OwnerRecipeSwitch;
        }>;
      }>;
      /** D-310 REV 2 — the least tier THIS pack's own workflows need from its own
       *  Access, when that is more than Read. At Read only the Access choice refuses
       *  them `operation_not_granted`, the owner's own runs included, so the dialog
       *  says so beside the picker. Advisory: absent from an older server, and
       *  nothing is sent back. */
      own_needs?: 'write' | 'all';
      /** The packs this install's recipes call that are not installed and that the
       *  install does not bring in (`pack_ref` is `<publisher>.<pack>`), with the
       *  names of the packs of this install whose recipes call them. The install
       *  refuses while one is missing, so the dialog offers each before the owner
       *  chooses anything, and holds Install.
       *
       *  Found the way the install finds them: the recipes' Tier-P operations
       *  against the installed packs, plus the packs this install brings in. Absent
       *  when that cannot be told (no inventory, or the dependency walk fails; the
       *  install then says why), and from an older server; empty when none. */
      missing_packs?: Array<{
        pack_ref: string;
        needed_by: string[];
        /** What the pack is called, where the server can tell: its own copy, else
         *  (on a `marketplace` preview) the marketplace's, fetched unmarked. Absent
         *  otherwise, and the dialog shows the slug. */
        name?: string;
      }>;
      /** D-311 § 5 — what the install would refuse with before writing anything:
       *  a pack it writes uses what this server's code lacks (`version_mismatch`,
       *  "… needs a newer version of Recued …"), or does not pass its checks
       *  (`validator_rejected`). The same check, on the same walk, as the install's
       *  own, so the dialog can say it and hold Install rather than fail after it.
       *  Absent when nothing would be refused, when it cannot be told, and from an
       *  older server. */
      install_refusal?: { code: 'version_mismatch' | 'validator_rejected'; message: string };
      /** D-201 Slice 10AF (10AE finding 17) — the recipes this update brings
       *  from another publisher whose webhook door was made before, each with
       *  the state its owner left it in: the dialog raises each one's switch,
       *  answered in `packs.install` `webhook_door_choices`. Absent when none,
       *  and from an older server. */
      webhook_publisher_changes?: import('../webhook-profiles.js').PackWebhookPublisherChange[];
      /** D-296 — automations the owner has ON that this update will switch
       *  off (a changed trigger that cannot be carried over). Absent when none. */
      triggers_switched_off?: Array<{ recipe_id: string; name: string; reason: 'changed' | 'removed' }>;
      /** D-299 — Reception forms and links this update stops taking submissions until
       *  the owner re-enables them: the recipe reads different answers or sells a different
       *  offer (`params_changed`), or its door would need more authority (`needs_owner`).
       *  Absent when none. */
      receptions_switched_off?: Array<{ endpoint_id: string; name: string; reason: 'params_changed' | 'needs_owner' }>;
      /** D-303 — settings the owner saved that this update stops using: the new
       *  version no longer declares them. The saved value is kept, and applies again
       *  if a later version brings the setting back. `recipe` is the recipe's name,
       *  `setting` the label the owner saved it under. Absent when none. */
      settings_no_longer_used?: Array<{ recipe_id: string; recipe: string; setting: string }>;
      /** D-315 §5.2 — the templates the pack's recipes bring, and where one
       *  reads the same mail as a template already on, which stays on. Absent
       *  when none. */
      mail_templates?: import('../mail-facts.js').MailTemplateInstallPreview[];
      /** D-315 §5.2 — for each recipe that starts on facts, where they would
       *  come from here. Absent when none does. */
      mail_fact_sources?: import('../mail-facts.js').MailFactSourcesPreview[];
    }
  >;

  'packs.install': RpcMethodSpec<
    {
      regression_review_id?: string;
      manifest: unknown;
      granted_permissions: ReadonlyArray<string>;
      /** D-182 §7.1 — the install grant dialog's selection (Access × Scope)
       *  for a composition the pack carries by value. Present ⇒ grant the
       *  selected access-tier operation groups on the composition's bound
       *  connection (PLUS its authored read/`approval: ask` defaults). ABSENT
       *  ⇒ fail closed: grant ONLY the authored read/`approval: ask` defaults
       *  (the silent derived read-tier auto-grant is removed). Recipe-only
       *  packs (no composition) ignore it. */
      install_scope?: import('../bulk-pack.js').InstallGrantSelection;
      /** D-194 2b — the connection the owner picked in the install dialog's
       *  connection section (an existing endpoint-match candidate, or a
       *  freshly-enrolled connection's name). Present ⇒ the composition's grant +
       *  catalog binding bind to THIS connection instead of the authored
       *  `auth.connection` literal (`reSourceGrantConnection`, step 3a). ABSENT ⇒
       *  the authored literal (back-compat) — connect is optional, so a pack
       *  installs unconnected and stays deny-until-granted until the owner
       *  connects later. Recipe-only packs (no composition) ignore it. */
      chosen_connection?: string;
      vendor_permission_consent?: import('../pack-vendor-permissions.js').PackVendorPermissionConsent;
      /** D-320 slice 2j (ruling 16) — the connections its sign-in shares that the
       *  owner left ticked (`packs.install_preview` `shared_connections`). A FIRST
       *  install puts them on the pack's list beside `chosen_connection`, which
       *  stays the default; an update keeps its list as it is. Only the ones still
       *  shared when it installs are added. Not forwarded to the packs it brings
       *  in: only a pack with a catalog of its own is offered any, and each that
       *  brings packs in signs in through a core pack (ruling 13). */
      also_connections?: ReadonlyArray<string>;
      /** D-201 Slice 4 — explicit owner ingress choices. `pack_slug` scopes
       * selections for transitive dependency installs; the manifest cannot
       * provide or override this array. */
      webhook_bindings?: ReadonlyArray<{
        pack_slug: string;
        binding: string;
        ingress_id: string;
      }>;
      /** D-221 — review anchor returned by packs.list for a Records update. */
      expected_manifest_hash?: string;
      /** D-310 — the owner's Access choice for each pack this install brings in
       *  with it (`packs.install_preview` `dependency_packs`), by its authored slug.
       *  A pack not named installs as before: its authored read defaults. Naming a
       *  pack the install does not bring in, or the pack being installed (its own
       *  choice is `install_scope`), is refused. */
      dependency_install_scopes?: ReadonlyArray<import('../bulk-pack.js').PackDependencyInstallScope>;
      /** D-315 §5.2 — the owner's answer to each `packs.install_preview`
       *  `mail_templates[].twin`: which template stays on. Absent ⇒ the recipe's. */
      mail_template_choices?: ReadonlyArray<import('../mail-facts.js').MailTemplateInstallChoice>;
      /** D-201 Slice 10AF — the owner's answer to each `packs.install_preview`
       *  `webhook_publisher_changes`: its door open or closed. Absent ⇒ the
       *  state the owner left it in. */
      webhook_door_choices?: ReadonlyArray<import('../webhook-profiles.js').PackWebhookDoorChoice>;
      /** The owner's own recipes, by id, they agreed a pack's recipe takes the
       *  place of. An install that would replace one not named here is refused,
       *  and names it (`failure.own_recipes`). Theirs is kept, and put back when
       *  the pack is removed. */
      replace_own_recipes?: ReadonlyArray<string>;
    },
    {
      result: import('../bulk-pack.js').BulkPackInstallResultLike;
    }
  >;

  /** Install seam 5c — install a marketplace pack BY SLUG. The server
   *  fetches the manifest from the apex install artifact
   *  `<domain>/packs/<slug>.json` (the CDN-cached, KV-mirrored static file — not
   *  the raw DB worker) and resolves each constituent recipe the same way (from
   *  `<domain>/recipes/<slug>.json`; the by-value `packs.install` resolves
   *  recipes bundled-on-disk only). Both entry points —
   *  the apex `#packs/<slug>` detail/consent handoff and in-app Discover flow —
   *  need this primitive; bundled / foundation packs keep using `packs.install`.
   *
   *  The marketplace-fetched manifest is authoritative (its `publisher` stamps
   *  every installed recipe's `publisher_id` → vault scope), which is why the
   *  marketplace recipe resolver is injected only on THIS path and never on the
   *  by-value path (where a user-supplied manifest's publisher is untrusted).
   *
   *  Returns the engine's `BulkPackInstallResult` on the result body exactly
   *  like `packs.install`; a marketplace 404 / fetch / validation / version
   *  problem surfaces as an `ok: false` failure (`unresolved` / `unexpected` /
   *  `validator_rejected` / `version_mismatch`) so the install dialog renders
   *  targeted copy. Only arg-shape problems reach the rpc error channel as
   *  `bad_request`. Same `packs.` reserved-prefix gate as `packs.install`. */
  'packs.installBySlug': RpcMethodSpec<
    {
      regression_review_id?: string;
      slug: string;
      granted_permissions: ReadonlyArray<string>;
      /** Install seam 5c — forwarded verbatim to `packs.install`'s grant
       *  handling. See `packs.install`'s `install_scope` doc. */
      install_scope?: import('../bulk-pack.js').InstallGrantSelection;
      /** D-194 2b — forwarded verbatim to `packs.install`. See `packs.install`'s
       *  `chosen_connection` doc. */
      chosen_connection?: string;
      vendor_permission_consent?: import('../pack-vendor-permissions.js').PackVendorPermissionConsent;
      /** D-320 slice 2j — forwarded to `packs.install`. See its `also_connections`. */
      also_connections?: ReadonlyArray<string>;
      /** D-201 Slice 4 — forwarded to the trusted by-value install path. */
      webhook_bindings?: ReadonlyArray<{
        pack_slug: string;
        binding: string;
        ingress_id: string;
      }>;
      /** D-211 audit — hash returned by `packs.resolveBySlug` for the exact
       * marketplace manifest the owner reviewed. Required for an update. */
      expected_manifest_hash?: string;
      /** D-310 — forwarded to `packs.install`. See its `dependency_install_scopes`. */
      dependency_install_scopes?: ReadonlyArray<import('../bulk-pack.js').PackDependencyInstallScope>;
      /** D-315 §5.2 — forwarded to `packs.install`. See its `mail_template_choices`. */
      mail_template_choices?: ReadonlyArray<import('../mail-facts.js').MailTemplateInstallChoice>;
      /** D-201 Slice 10AF — forwarded to `packs.install`. See its `webhook_door_choices`. */
      webhook_door_choices?: ReadonlyArray<import('../webhook-profiles.js').PackWebhookDoorChoice>;
      /** Forwarded to `packs.install`. See its `replace_own_recipes`. */
      replace_own_recipes?: ReadonlyArray<string>;
    },
    {
      result: import('../bulk-pack.js').BulkPackInstallResultLike;
    }
  >;

  /** Add-a-pack (2026-07-01) — manifest-only preview for the install consent
   *  dialog: fetch a marketplace pack's manifest by slug WITHOUT installing, so
   *  the webclient's "Add a pack" flow can render the same consent surface
   *  (recipes / permissions / body-grants / grant picker) it shows for bundled
   *  packs before the owner commits. On confirm the flow calls the trusted
   *  `packs.installBySlug`. Server-fetch (same fixed marketplace host as
   *  `installBySlug`) preserves the marketplace-authoritative trust model — the
   *  webclient never fetches or trusts the manifest itself. Same `packs.`
   *  reserved-prefix gate as the other pack rpcs. `manifest` is null on any
   *  failure (see `PacksResolveResult.failure`). A successful preview also
   *  returns `manifest_review_hash`, which the update path must echo. */
  'packs.resolveBySlug': RpcMethodSpec<
    { slug: string },
    import('../bulk-pack.js').PacksResolveResult
  >;

  /** D-145 PA10 follow-on — list bundled packs the server can offer for
   *  install + their installed state. Reads `community/packs/*.json`
   *  off disk, drops manifests that fail validation (so the panel never
   *  surfaces an un-installable row), and joins each with the per-pair
   *  `RecipeStore` to compute `installed` (true iff every entry in
   *  `manifest.recipes` has a stored recipe row at the manifest's
   *  pinned version whose `pack_slug` names this pack — vendor twin
   *  packs share recipe slugs, so only the twin that currently owns
   *  the binding reports installed). No args — the panel
   *  re-fetches after every install. Per-pair only; `packs.` is in
   *  `MCP_RESERVED_RPC_PREFIXES` so MCP-channel agents cannot enumerate
   *  the pack catalog (read-only enumeration is low-risk, but the
   *  uniform private-prefix discipline keeps the `packs.*` surface a
   *  Settings-UI-only namespace). The forwarded `manifest` lets the
   *  install dialog call `packs.install` without a second `packs.fetch`
   *  round-trip. */
  'packs.list': RpcMethodSpec<
    void,
    import('../bulk-pack.js').PacksListResult
  >;

  /** D-259 — installed packs this server's CURRENT validator would refuse.
   *
   *  🔑 THE DURABLE HALF OF A BOOT FINDING. The boot check also fires a
   *  best-effort `notify`, but a notification nobody was connected to receive
   *  is gone. This is the same finding as a STANDING CONDITION: re-derived on
   *  every call from the installed manifests, so it cannot go stale, cannot
   *  accumulate, and cannot be dismissed while still true. It is why the boot
   *  path does not need a durable ask (and why the restart-dedup an ask
   *  required could be deleted).
   *
   *  `exact_pack_identities` is false when a finding could not be joined to an
   *  installed pack — the caller may still show the row, but must not mint a
   *  `#packs/<slug>` detail link it cannot prove resolves. */
  'packs.unrunnable': RpcMethodSpec<
    void,
    import('../bulk-pack.js').PacksUnrunnableResult
  >;

  /** D-321 slice 3 — whether each installed pack's programs are ready on this
   *  server: on PATH, starting, and a version the pack was tested with, with the
   *  owner's Refuse/Warn choice and the install commands for this server's
   *  system. Re-derived per call (a version read is cached on the server); a
   *  tool whose pack declares no range is looked up on PATH, never run. One pack
   *  with `pack_slug`; `recheck` probes again ("Check again"). */
  'packs.tool_status': RpcMethodSpec<
    import('../packs-tool-status.js').PacksToolStatusRequest | void,
    import('../packs-tool-status.js').PacksToolStatusResult
  >;

  /** D-145 PA10 follow-on Slice B — uninstall a bundled pack. Drops every
   *  pack-installed Standing Instruction row whose id starts with
   *  `<pack_slug>:` via `siStore.uninstallPack`, then deletes each
   *  recipe the bundled manifest references from the per-pair
   *  `RecipeStore`. Recipes that pre-existed the install (or have
   *  already been removed by another tab / housekeeping) silently
   *  no-op via `store.delete`'s false return. Body-content grants are
   *  forward-compat — today's server bin does not wire the body-grants
   *  substrate, so the result always reports `removed.body_grants = []`.
   *
   *  Single-argument rpc by design: re-reads the bundled manifest from
   *  `community/packs/<pack_slug>.json` at uninstall time so the
   *  reference list of recipe_ids + SI prefix stays anchored to the
   *  server's view of "what this pack contains" rather than a stale
   *  client-cached manifest. Drift between the bundled manifest at
   *  install time vs uninstall time is a known v1 limitation (the
   *  recipe_ids enumeration leaves orphans when the bundled manifest
   *  changed shape post-install; SI rows are robust because
   *  `uninstallPack` drops by prefix regardless of current manifest
   *  shape).
   *
   *  Channel-isolation invariant: same `packs.` reserved-prefix gate as
   *  `packs.install` + `packs.list`. The D-138 ratchet test already
   *  asserts the prefix; adding `packs.uninstall` inherits the gate
   *  without a ratchet bump. */
  'packs.uninstall': RpcMethodSpec<
    {
      pack_slug: string;
      /** D-221 full-ref disambiguator. Required when same-slug Records packs
       * from multiple publishers are retained/installed. */
      publisher?: string;
      /** Records data lifecycle; omitted means retain/orphan. */
      records_disposition?: 'retain' | 'export' | 'purge';
      expected_records_state_generation?: number;
      /** Exact `<publisher>/<pack_slug>` phrase required for purge. */
      records_purge_confirmation?: string;
    },
    {
      result: import('../bulk-pack.js').BulkPackUninstallResultLike;
    }
  >;

  /** D-304 — what deleting a pack removes with its recipes, for the Delete
   *  confirmation: each recipe's schedules, the automations the owner set up on it
   *  (owner-made event triggers and auto-run), and how many recipes have saved
   *  settings. Read-only. Connections are not counted: they are not the recipes'. */
  'packs.uninstall_preview': RpcMethodSpec<
    { pack_slug: string },
    { schedules: number; automations: number; recipes_with_settings: number }
  >;
  /** Paired-owner, local-only dependency impact and one-shot removal. */
  'packs.removal.review': RpcMethodSpec<import('../pack-removal.js').PackRemovalReview,import('../pack-removal.js').PackRemovalPlan>;
  'packs.removal.apply': RpcMethodSpec<import('../pack-removal.js').PackRemovalApply,import('../pack-removal.js').PackRemovalApplyResult>;
  /** Owner-only, sealed local account-reference review and separately reviewed rollback. */
  'packs.connections.replace.inspect': RpcMethodSpec<import('../connection-replacement.js').ConnectionReplacementInspect, import('../connection-replacement.js').ConnectionReplacementInspection>;
  'packs.connections.replace.review': RpcMethodSpec<import('../connection-replacement.js').ConnectionReplacementReview, import('../connection-replacement.js').ConnectionReplacementPlan>;
  'packs.connections.replace.rollback': RpcMethodSpec<import('../connection-replacement.js').ConnectionReplacementRollback, import('../connection-replacement.js').ConnectionReplacementPlan>;
  'packs.connections.replace.apply': RpcMethodSpec<import('../connection-replacement.js').ConnectionReplacementApply, import('../connection-replacement.js').ConnectionReplacementResult>;
  'packs.repair.inspect': RpcMethodSpec<Record<string, never>,import('../pack-repair.js').PackRepairInspection>;
  'packs.repair.review': RpcMethodSpec<import('../pack-repair.js').PackRepairReview,import('../pack-repair.js').PackRepairPlan>;
  'packs.repair.apply': RpcMethodSpec<import('../pack-repair.js').PackRepairApply,import('../pack-repair.js').PackRepairApplyResult>;

  /** D-320 slice 2b — a pack's connections per slot, for the Access page's
   *  Connections block: its list (the connections its catalog is bound to), which
   *  one is the default, and the owner's other connections that could join.
   *  Read-only. */
  /** D-322 §24 — review and run one declared, read-only pack resource check. */
  'packs.connections.access': RpcMethodSpec<
    import('../pack-access.js').PackAccessRequest,
    import('../pack-access.js').PackAccessResponse
  >;
  'packs.connections.list': RpcMethodSpec<
    { pack_slug: string },
    import('../pack-connections.js').PackConnectionsView
  >;
  /** D-320 slice 2b — "Add another": the pack's catalogs for the slot are bound to
   *  the connection too, so its operations run there. Refused for a connection that
   *  is not one of the candidates `packs.connections.list` offers. When the slot
   *  had one connection and no stored default, that one is stored as the default
   *  first, so runs that used it keep using it. Returns the pack's new view, and
   *  (D-320 phase 3) any webhook door the change moved, as a dish rpc returns them. */
  'packs.connections.add': RpcMethodSpec<
    import('../pack-connections.js').PackConnectionChange,
    import('../pack-connections.js').PackConnectionsView & { webhook_doors?: DishWebhookDoorChange[] }
  >;
  /** D-320 slice 2b — "Remove": the connection leaves the slot's list, its
   *  binding and the pack's grants on it go. A default removed this way is not
   *  replaced: one connection left is the default by itself; with two or more the
   *  slot has none until the owner picks (spec §7). Returns the pack's new view, and
   *  any webhook door the change moved. */
  'packs.connections.remove': RpcMethodSpec<
    import('../pack-connections.js').PackConnectionChange,
    import('../pack-connections.js').PackConnectionsView & { webhook_doors?: DishWebhookDoorChange[] }
  >;
  /** D-320 slice 2b — "Make default": the connection a run uses when neither the
   *  run nor its dish chooses. Refused for a connection not on the slot's list.
   *  Returns the pack's new view, and any webhook door the change moved. */
  'packs.connections.set_default': RpcMethodSpec<
    import('../pack-connections.js').PackConnectionChange,
    import('../pack-connections.js').PackConnectionsView & { webhook_doors?: DishWebhookDoorChange[] }
  >;
  /** D-320 §3.4 / §4 — the slots a recipe signs in through, each with its list
   *  of connections and the default: what the dish form's and the run dialog's
   *  Connection lines offer, and which settings they stand in for. Owner-only by
   *  the `packs.` prefix: it names the owner's connections. */
  'packs.connections.recipe': RpcMethodSpec<
    { recipe_id: string },
    import('../pack-connections.js').RecipeConnectionsView
  >;
  /** D-320 slice 2g (ruling 16) — what taking a connection off packs' lists, or
   *  deleting it, does to their runs that name no account: for each pack holding
   *  it (or `pack_slug`'s), whether they move to another account, are left with no
   *  default, stop, or are unchanged. Worked out by the run's own rule. Read-only.
   *  `delete_kind`: the question is a Delete of that row, not taking the
   *  connection off a list (taken off, it stays set up, and a registered vendor's
   *  connection still serves its packs on no list). A same-name row of another
   *  kind keeps the name set up, and then nothing changes. */
  'packs.connections.removal': RpcMethodSpec<
    { connection_name: string; pack_slug?: string; delete_kind?: import('../connection.js').ConnectionKind },
    import('../pack-connections.js').ConnectionRemovalView
  >;
  /** D-320 slice 2h (ruling 16) — the Connections page's grids: each sign-in the
   *  installed packs hold a list for, its accounts, and a row per pack holding its
   *  own list (a family once, by its holder), each cell saying whether the
   *  account is its default, on its list, could join, or cannot serve it.
   *  Read-only. */
  'packs.connections.signins': RpcMethodSpec<
    Record<string, never> | undefined,
    import('../pack-connections.js').PackSignInsView
  >;
  /** D-320 slice 2h (ruling 16) — "Use with all", and a new account's "Which
   *  packs may use it?": one connection onto several packs' lists in one
   *  transaction, all or none (each target refused as `packs.connections.add`
   *  would refuse it). `make_default` also makes it each target's default.
   *  Returns the grids as they now are, and any webhook door the change moved. */
  'packs.connections.add_many': RpcMethodSpec<
    import('../pack-connections.js').PackConnectionAddMany,
    import('../pack-connections.js').PackSignInsView & { webhook_doors?: DishWebhookDoorChange[] }
  >;

  // ── D-170 — Ingredient-authoring install / uninstall ─────────────
  //
  // The install-integration core (N.14 / N.15 / N.16): the direct-manifest
  // install path. `ingredient.install` takes a `CompositionIngredient` body
  // (bare 1×1 / wide composition) or an app_pack carrying a `composition`
  // content by value; the server validates (decompose + reuse the D-165
  // validators), persists the decomposed catalog + entity-schema bodies to the
  // local manifest store, records `installed_pack` / `installed_ingredient`
  // inventory, and registers the catalog into the live manifest registry so the
  // gateway resolves its operations (N.16). `ingredient.uninstall` reverses it
  // refcount-aware, with an `ingredient_pins` dependency guard (N.14 — new, not
  // inherited from the refcount-only pack uninstall).
  //
  // Per-pair only; `ingredient.` is in `MCP_RESERVED_RPC_PREFIXES`
  // (channel-isolation). Authoring installs a callable capability — an
  // MCP-channel agent must never author / install / uninstall its own
  // capability surface (operations, risk, approval, audit, entity schemas).
  // Settings / Kitchen UI is the sole writer.
  /** D-170 — install a locally-authored composition (or app_pack carrying one)
   *  directly. Validate → decompose → persist bodies + inventory + register for
   *  gateway resolution. Returns a typed `IngredientInstallResult` on the result
   *  body (`ok: false` carries decompose-validate issues); only arg-shape
   *  problems reach the rpc error channel as `bad_request`. */
  'ingredient.install': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientInstallArgs,
    import('../ingredient-authoring-rpc.js').IngredientInstallResult
  >;

  /** D-170 — uninstall a locally-authored pack (refcount-aware) or standalone
   *  1×1 ingredient. The `ingredient_pins` guard blocks when an installed recipe
   *  still references a child being removed (override with `force: true`).
   *  Returns a typed `IngredientUninstallResult`; only arg-shape problems reach
   *  the rpc error channel as `bad_request`. */
  'ingredient.uninstall': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientUninstallArgs,
    import('../ingredient-authoring-rpc.js').IngredientUninstallResult
  >;

  /** D-333 — the installed copies made in Kitchen and the packs they copy, so the recipe
   *  editor can switch a recipe between them. Owner only, like every `ingredient.` method. */
  'ingredient.copies.list': RpcMethodSpec<
    void,
    import('../ingredient-authoring-rpc.js').IngredientPackCopiesResult
  >;

  // D-170 N.4 / N.15 / #2 — the authoring side that precedes install: a
  // per-pair draft store for in-progress compositions + test-before-save
  // preview/decompose.
  // `ingredient.draft.{save,list,get,delete}` persist a (possibly incomplete)
  // `CompositionIngredient`; `ingredient.preview` runs ONE operation through
  // the real gateway connection adapter — a `read` executes (bounded +
  // redacted), every mutation is shown as a redacted request plan and NEVER
  // executed (the safety invariant). Same `ingredient.` reserved-prefix
  // channel-isolation as install.
  /** D-170 — save (create or overwrite) an in-progress composition draft. */
  'ingredient.draft.save': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientDraftSaveArgs,
    import('../ingredient-authoring-rpc.js').IngredientDraftSaveResult
  >;

  /** D-170 — list draft summaries (no bodies). */
  'ingredient.draft.list': RpcMethodSpec<
    void,
    import('../ingredient-authoring-rpc.js').IngredientDraftListResult
  >;

  /** D-170 — fetch one draft (full body) by id. */
  'ingredient.draft.get': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientDraftGetArgs,
    import('../ingredient-authoring-rpc.js').IngredientDraftGetResult
  >;

  /** D-170 — delete a draft by id. */
  'ingredient.draft.delete': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientDraftDeleteArgs,
    import('../ingredient-authoring-rpc.js').IngredientDraftDeleteResult
  >;

  /** D-333 — open the draft of changes to a pack made in Kitchen, starting it from the source
   *  the pack was installed from. Owner only, like every `ingredient.` method. */
  'ingredient.draft.edit': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientDraftEditArgs,
    import('../ingredient-authoring-rpc.js').IngredientDraftEditResult
  >;

  /** D-170 #2 — validate + decompose one composition draft and return the
   *  compiled artifacts plus the review projection shown before install. */
  'ingredient.compose.decompose': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').CompositionDecomposeArgs,
    import('../ingredient-authoring-rpc.js').CompositionDecomposeResult
  >;

  /** D-170 #4 — validate + decompose one composition draft and persist the
   *  compiled local manifest body through the local manifest store. This is the
   *  local publish half only; marketplace `pack.publish` remains separate. */
  'ingredient.saveAsNew': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientSaveAsNewArgs,
    import('../ingredient-authoring-rpc.js').IngredientSaveAsNewResult
  >;

  /** D-170 — preview one operation of a draft through the real connection
   *  adapter (N.4 test-before-save). Reads execute; mutations never do. */
  'ingredient.preview': RpcMethodSpec<
    import('../ingredient-authoring-rpc.js').IngredientPreviewArgs,
    import('../ingredient-authoring-rpc.js').IngredientPreviewResult
  >;

  // ── Settings → Work Entities (D-145 PA11) ───────────────────────
  //
  /** Read every registered Source in one round-trip. READ-ONLY — this family
   *  has no writers left (D-187 Sources half): a Source is declared by a PACK
   *  (`work_entity_sources[]`), so install/uninstall is its lifecycle, and
   *  there is no per-Source toggle and no per-kind default to pin.
   *
   *  Live consumers: the Data route's Source view-filter dropdown and the
   *  Reception inbox panel. The Settings → Work Entities page it was written
   *  for is gone. */
  'work_entity.source.list': RpcMethodSpec<
    void,
    {
      sources: ReadonlyArray<import('../source-primitive.js').SourceRegistration>;
      task_repeat_available?: true;
      task_checklist_available?: true;
      task_time_available?: true;
      task_date_batch_available?: true;
      project_time_available?: true;
      project_date_plan_available?: true;
      project_time_budget_available?: true;
      task_pending_title_review_available?: true;
      task_calendar_blocks_available?: true;
      booking_calendar_conflicts_available?: true;
      deleted_work_available?: true;
      note_versions_available?: true;
      note_sharing_available?: true;
      note_task_tracking_available?: true;
      note_checklist_start_available?: true;
      note_markdown_import_available?: true;
      note_idempotent_create_available?: true;
      note_shared_append_available?: true;
      note_append_available?: true;
    }
  >;
  /* ⛔ `set_enabled` / `set_default` / `clear_default` were DELETED with the
   *  Settings → Work Entities page (D-187 Sources half). A Source is declared
   *  by a PACK, so its lifecycle is pack install/uninstall; reads always
   *  fan out and writes always carry an explicit source_id. `list` survives —
   *  the Data route and the Reception inbox both read it. */

  // ── Work-entity warehouse CRUD (D-174 #22 — Data route) ─────────
  //
  // Local-UI / paired-client entity CRUD over the four own-it kinds
  // (task / note / commitment / project) for the webclient Data
  // surface (D-174 D11). Mirrors the `contact.*` warehouse-CRUD family
  // exactly: registered-client gated (the WS-rpc channel is bearer-
  // authed; MCP-channel agents are on a separate server + reach work-
  // entity writes ONLY through the gateway-gated ingredient catalog),
  // and DELIBERATELY NOT in `MCP_RESERVED_RPC_PREFIXES` — matching the
  // base `contact.*` + sibling `work_entity.source.*` treatment, which
  // are likewise unreserved (the MCP catalog is a closed `recued_*`
  // allowlist; a `work_entity.*` method name can never enter it, so the
  // reserved-prefix ratchet is belt-and-suspenders the base families
  // don't need). Writes route through `createWorkEntityDispatchers` so
  // every upsert/delete fans `emitWorkEntityEvent` (reactive/trigger
  // semantics hold) — the SAME path the ingredient channel uses.
  /** D-174 #22 — list one own-it kind, polymorphic across its Sources
   *  (or scoped via `source_id`). Returns tagged records + a filter-
   *  matched total for pagination. */
  'work_entity.linked_from': RpcMethodSpec<WorkEntityLinkedFromRpcRequest, WorkEntityLinkedFromRpcResponse>;
  'work_entity.meeting_note.get': RpcMethodSpec<import('../calendar-meeting-note.js').CalendarMeetingNoteGetRequest, import('../calendar-meeting-note.js').CalendarMeetingNoteView>;
  'work_entity.meeting_note.change': RpcMethodSpec<import('../calendar-meeting-note.js').CalendarMeetingNoteChangeRequest, import('../calendar-meeting-note.js').CalendarMeetingNoteView>;
  'work_entity.search': RpcMethodSpec<WorkEntitySearchRpcRequest, WorkEntitySearchRpcResponse>;
  'work_entity.project.attention': RpcMethodSpec<WorkEntityProjectAttentionRpcRequest, WorkEntityProjectAttentionRpcResponse>;
  'work_entity.project.items': RpcMethodSpec<WorkEntityProjectItemsRpcRequest, WorkEntityProjectItemsRpcResponse>;
  'work_entity.project.copy.source': RpcMethodSpec<ProjectCopySourceRequest, ProjectCopySourcePage>;
  'work_entity.project.copy.create': RpcMethodSpec<ProjectCopyRequest, ProjectCopyResult>;
  'work_entity.project.copy.export': RpcMethodSpec<ProjectCopyExportRequest, ProjectCopySnapshot>;
  'work_entity.project.copy.import': RpcMethodSpec<ProjectCopyImportRequest, ProjectCopyResult>;
  'work_entity.project.closeout.review': RpcMethodSpec<ProjectCloseoutReviewRequest, ProjectCloseoutReview>;
  'work_entity.project.closeout.apply': RpcMethodSpec<ProjectCloseoutApplyRequest, ProjectCloseoutReceipt>;
  'work_entity.project.closeout.history': RpcMethodSpec<ProjectCloseoutHistoryRequest, ProjectCloseoutHistory>;
  'work_entity.project.replan.review': RpcMethodSpec<ProjectReplanReviewRequest, ProjectReplanReview>;
  'work_entity.project.replan.apply': RpcMethodSpec<ProjectReplanApplyRequest, ProjectReplanResult>;
  'work_entity.project.work_hold.review': RpcMethodSpec<ProjectWorkHoldReviewRequest, ProjectWorkHoldReview>;
  'work_entity.project.work_hold.apply': RpcMethodSpec<ProjectWorkHoldApplyRequest, ProjectWorkHoldReceipt>;
  'work_entity.project.date_plan.read': RpcMethodSpec<ProjectDatePlanRequest, ProjectDatePlanComparison>;
  'work_entity.project.date_plan.save': RpcMethodSpec<ProjectDatePlanSaveRequest, ProjectDatePlan>;
  'work_entity.project.conversations.list': RpcMethodSpec<
    import('../project-conversations.js').ProjectConversationsListRequest, import('../project-conversations.js').ProjectConversationsPage>;
  'work_entity.project.conversations.link': RpcMethodSpec<
    import('../project-conversations.js').ProjectConversationLinkRequest, { link_id: string }>;
  'work_entity.project.conversations.unlink': RpcMethodSpec<
    import('../project-conversations.js').ProjectConversationUnlinkRequest, { removed: boolean }>;
  'work_entity.project.files.list': RpcMethodSpec<
    import('../project-files.js').ProjectFilesListRequest, import('../project-files.js').ProjectFilesPage>;
  'work_entity.project.files.attach': RpcMethodSpec<
    import('../project-files.js').ProjectFileAttachRequest, import('../project-files.js').ProjectFileAttachment>;
  'work_entity.project.files.detach': RpcMethodSpec<import('../project-files.js').ProjectFileDetachRequest, { removed: boolean }>;
  'work_entity.note.files.list': RpcMethodSpec<
    import('../project-files.js').NoteFilesListRequest, import('../project-files.js').WorkEntityFilesPage>;
  'work_entity.note.files.attach': RpcMethodSpec<
    import('../project-files.js').NoteFileAttachRequest, import('../project-files.js').WorkEntityFileAttachment>;
  'work_entity.note.files.detach': RpcMethodSpec<import('../project-files.js').NoteFileDetachRequest, { removed: boolean }>;
  'work_entity.project.time.read': RpcMethodSpec<import('../task-time.js').ProjectTimeReadRequest, import('../task-time.js').ProjectTimeView>;
  'work_entity.project.time.estimate': RpcMethodSpec<import('../task-time.js').ProjectTimeEstimateRequest, import('../task-time.js').ProjectTimeEstimate>;
  'work_entity.list': RpcMethodSpec<
    WorkEntityListRpcRequest,
    WorkEntityListRpcResponse
  >;
  /** D-174 #22 — read one entity by `(kind, id)`; `null` when no
   *  live/stale row exists. */
  'work_entity.get': RpcMethodSpec<
    WorkEntityGetRpcRequest,
    WorkEntityGetRpcResponse
  >;
  'work_entity.note.share.review': RpcMethodSpec<import('../note-share.js').NoteShareReviewRequest, import('../note-share.js').NoteShareReview>;
  'work_entity.note.share.create': RpcMethodSpec<import('../note-share.js').NoteShareCreateRequest, import('../note-share.js').NoteShareCreated>;
  'work_entity.note.share.revoke': RpcMethodSpec<import('../note-share.js').NoteShareRevokeRequest, { revoked: true }>;
  'work_entity.note.versions.list': RpcMethodSpec<import('../note-versions.js').NoteVersionListRequest, import('../note-versions.js').NoteVersionList>;
  'work_entity.note.versions.preview': RpcMethodSpec<import('../note-versions.js').NoteVersionRequest, import('../note-versions.js').NoteVersionPreview>;
  'work_entity.note.versions.restore': RpcMethodSpec<import('../note-versions.js').NoteVersionRestoreRequest, import('../note-versions.js').NoteVersionRestoreResult>;
  'work_entity.note.procedures.read': RpcMethodSpec<import('../note-procedures.js').NoteProcedureReadRequest, import('../note-procedures.js').NoteProcedureReview>;
  'work_entity.note.procedures.list': RpcMethodSpec<import('../note-procedures.js').NoteProceduresListRequest, import('../note-procedures.js').NoteProceduresPage>;
  'work_entity.note.procedures.approve': RpcMethodSpec<import('../note-procedures.js').NoteProcedureApproveRequest, import('../note-procedures.js').NoteProcedureSummary>;
  'work_entity.note.procedures.acknowledgments.list': RpcMethodSpec<import('../note-procedures.js').NoteProcedureRef, import('../note-procedures.js').NoteProcedureAcknowledgments>;
  'work_entity.note.procedures.acknowledgments.send': RpcMethodSpec<import('../note-procedures.js').NoteProcedureAcknowledgmentSend, import('../note-procedures.js').NoteProcedureAcknowledgments>;
  'work_entity.note.append.review': RpcMethodSpec<import('../note-append.js').NoteAppendReviewRequest, import('../note-append.js').NoteAppendReview>;
  'work_entity.note.append.apply': RpcMethodSpec<import('../note-append.js').NoteAppendApplyRequest, import('../note-append.js').NoteAppendResult>;
  'work_entity.note.shared_append': RpcMethodSpec<
    { id: string; request_id: string; expected_revision: string; body: string },
    { id: string; request_id: string; state: 'appended' | 'note_changed' | 'note_unavailable' }
  >;
  'work_entity.note.task_tracking.review': RpcMethodSpec<
    import('../note-task-tracking.js').NoteTaskTrackingAddress, import('../note-task-tracking.js').NoteTaskTrackingReview
  >;
  'work_entity.note.task_tracking.apply': RpcMethodSpec<
    import('../note-task-tracking.js').NoteTaskTrackingApply, import('../note-task-tracking.js').NoteTaskTrackingResult
  >;
  'work_entity.note.task_tracking.start': RpcMethodSpec<
    import('../note-task-tracking.js').NoteChecklistStartRequest, import('../note-task-tracking.js').NoteTaskTrackingResult
  >;
  'work_entity.note.markdown_import.preview': RpcMethodSpec<import('../note-markdown-import.js').NoteMarkdownImportPreviewRequest, import('../note-markdown-import.js').NoteMarkdownImportPreview>;
  'work_entity.note.markdown_import.apply': RpcMethodSpec<import('../note-markdown-import.js').NoteMarkdownImportApplyRequest, import('../note-markdown-import.js').NoteMarkdownImportResult>;
  'work_entity.note.markdown_import.relink': RpcMethodSpec<import('../note-markdown-import.js').NoteMarkdownImportRelinkRequest, import('../note-markdown-import.js').NoteMarkdownImportPreview>;
  /** D-174 #22 — create (no `id`) or update (`id` present) one entity.
   *  Routes by `(kind, id-presence)` to the matching create/update
   *  dispatcher; the write emits the canonical warehouse event. */
  'work_entity.upsert': RpcMethodSpec<
    WorkEntityUpsertRpcRequest,
    WorkEntityUpsertRpcResponse
  >;
  /** Paired owner task completion through the existing mark-done dispatcher. */
  'work_entity.task.mark_done': RpcMethodSpec<
    WorkEntityTaskMarkDoneRpcRequest,
    WorkEntityTaskMarkDoneRpcResponse
  >;
  'work_entity.task.checklist.set_checked': RpcMethodSpec<
    import('../task-checklist.js').TaskChecklistSetCheckedRequest,
    import('../task-checklist.js').TaskChecklistSetCheckedResponse
  >;
  'work_entity.task.repeat.change': RpcMethodSpec<
    import('../task-repeat.js').TaskRepeatChangeRequest,
    import('../task-repeat.js').TaskRepeatChangeResult
  >;
  'work_entity.task.deadlines.review': RpcMethodSpec<
    import('../task-deadline-review.js').TaskDeadlineReviewRequest,
    import('../task-deadline-review.js').TaskDeadlineReview
  >;
  'work_entity.task.deadlines.apply': RpcMethodSpec<
    import('../task-deadline-review.js').TaskDeadlineApplyRequest,
    import('../task-deadline-review.js').TaskDeadlineApplyResult
  >;
  'work_entity.task.date_batch.write': RpcMethodSpec<
    import('../task-date-batch.js').TaskDateBatchWriteRequest, WorkEntityUpsertRpcResponse
  >;
  'work_entity.task.date_batch.review': RpcMethodSpec<
    import('../task-date-batch.js').TaskDateBatchReviewRequest, import('../task-date-batch.js').TaskDateBatchReview | null
  >;
  'work_entity.task.date_batch.undo': RpcMethodSpec<
    import('../task-date-batch.js').TaskDateBatchUndoRequest, import('../task-date-batch.js').TaskDateBatchUndoResult
  >;
  'work_entity.task.pending_title.review': RpcMethodSpec<import('../task-pending-title.js').TaskPendingTitleReviewRequest, import('../task-pending-title.js').TaskPendingTitleReview>;
  'work_entity.task.pending_title.use_source': RpcMethodSpec<import('../task-pending-title.js').TaskPendingTitleUseSourceRequest, WorkEntityUpsertRpcResponse>;
  /** An owner's elapsed work and reviewed entries for a Recued task. */
  'work_entity.task.time.read': RpcMethodSpec<import('../task-time.js').TaskTimeRef, import('../task-time.js').TaskTimeView>;
  'work_entity.task.time.pending': RpcMethodSpec<import('../task-time.js').TaskTimeReviewRequest, import('../task-time.js').TaskTimeReviewPage>;
  'work_entity.task.time.engagements': RpcMethodSpec<import('../task-time.js').TaskTimeEngagementRequest, import('../task-time.js').TaskTimeEngagementPage>;
  'work_entity.task.time.move_review': RpcMethodSpec<import('../task-time.js').TaskTimeMoveReviewRequest, import('../task-time.js').TaskTimeMoveReview>;
  'work_entity.task.time.split_review': RpcMethodSpec<import('../task-time.js').TaskTimeSplitReviewRequest, import('../task-time.js').TaskTimeSplitReview>;
  'work_entity.task.time.change': RpcMethodSpec<import('../task-time.js').TaskTimeChangeRequest, import('../task-time.js').TaskTimeView>;
  'work_entity.task.updates.add': RpcMethodSpec<import('../task-updates.js').TaskMailUpdateRequest, import('../task-updates.js').TaskMailUpdateResult>;
  'work_entity.task.handoff.read': RpcMethodSpec<{ task_id: string }, import('../task-handoff.js').TaskHandoffView>;
  'work_entity.task.handoff.create': RpcMethodSpec<import('../task-handoff.js').TaskHandoffCreateRequest, import('../task-handoff.js').TaskHandoffView>;
  'work_entity.task.handoff.revoke': RpcMethodSpec<{ task_id: string; handoff_id: string }, import('../task-handoff.js').TaskHandoffView>;
  'work_entity.task.handoff.batch.review': RpcMethodSpec<import('../task-handoff.js').TaskHandoffBatchReviewRequest, import('../task-handoff.js').TaskHandoffBatchReview>;
  'work_entity.task.handoff.batch.create': RpcMethodSpec<import('../task-handoff.js').TaskHandoffBatchCreateRequest, import('../task-handoff.js').TaskHandoffBatch>;
  'work_entity.task.handoff.batch.revoke': RpcMethodSpec<{ batch_id: string }, { revoked: boolean }>;
  'work_entity.task.duplicates.review': RpcMethodSpec<{ task_id: string }, import('../task-duplicates.js').TaskDuplicateReview | null>;
  'work_entity.task.duplicates.change': RpcMethodSpec<import('../task-duplicates.js').TaskDuplicateChangeRequest, import('../task-duplicates.js').TaskDuplicateReview | null>;
  /** D-325 — semantic closes from the owner's Today and entity surfaces. */
  'work_entity.commitment.fulfill': RpcMethodSpec<
    { id: string }, { entity: Extract<import('../work-entities.js').WorkEntity, { _kind: 'commitment' }> }
  >;
  'work_entity.commitment.cancel': RpcMethodSpec<
    { id: string }, { entity: Extract<import('../work-entities.js').WorkEntity, { _kind: 'commitment' }> }
  >;
  /** D-343 §10.64 (2026-12-24) — one closed by mistake, open again as it was. `days_corrected`: the days whose records said that
   *  it was done, and say skipped now. */
  'work_entity.commitment.reopen': RpcMethodSpec<
    { id: string }, { entity: Extract<import('../work-entities.js').WorkEntity, { _kind: 'commitment' }>; days_corrected?: readonly string[] }
  >;
  'work_entity.refund_credits.read': RpcMethodSpec<
    import('../refund-credits.js').RefundCreditsRead, import('../refund-credits.js').RefundCreditsView
  >;
  'work_entity.refund_credits.change': RpcMethodSpec<
    import('../refund-credits.js').RefundCreditsChange, import('../refund-credits.js').RefundCreditsView
  >;
  /** D-174 #22 — delete one entity by `(kind, id)`; default tombstone.
   *  Emits a `deleted` warehouse event through the dispatcher path. */
  'work_entity.delete': RpcMethodSpec<
    WorkEntityDeleteRpcRequest,
    WorkEntityDeleteRpcResponse
  >;
  'work_entity.deleted.list': RpcMethodSpec<DeletedWorkListRequest, DeletedWorkPage>;
  'work_entity.deleted.restore': RpcMethodSpec<DeletedWorkRestoreRequest, DeletedWorkRestoreResult>;

  // ── Accepted intake responses (owner Data browser) ─────────────
  // Immutable summary-list + full-detail reads over the canonical
  // `form_response` store.
  // The handler requires a registered paired client and the namespace is
  // reserved out of MCP: visitor-authored values can contain arbitrary PII.
  'form_response.list': RpcMethodSpec<
    FormResponseListQuery,
    FormResponseListRpcResponse
  >;
  'form_response.get': RpcMethodSpec<
    FormResponseGetRpcRequest,
    FormResponseGetRpcResponse
  >;
  // D-210 A.8 slice 2 — the lifecycle WRITE. Same reservation as its siblings:
  // owner pair-rpc only, out of MCP. A door that could move a visitor's state
  // could decline an applicant.
  'form_response.set_state': RpcMethodSpec<
    FormResponseSetStateRpcRequest,
    FormResponseSetStateRpcResponse
  >;
  'form_response.update': RpcMethodSpec<
    FormResponseUpdateRpcRequest,
    FormResponseUpdateRpcResponse
  >;
  'form_response.export': RpcMethodSpec<
    FormResponseExportRpcRequest,
    FormResponseExportRpcResponse
  >;
  'form_response.batch.list': RpcMethodSpec<void, { batches: import('../form-response-batch.js').FormResponseBatch[] }>;
  'form_response.batch.preview': RpcMethodSpec<import('../form-response-batch.js').FormResponseBatchSelection, import('../form-response-batch.js').FormResponseBatchPreview>;
  'form_response.batch.start': RpcMethodSpec<import('../form-response-batch.js').FormResponseBatchStart, import('../form-response-batch.js').FormResponseBatch>;
  'form_response.batch.retry': RpcMethodSpec<import('../form-response-batch.js').FormResponseBatchRetry, import('../form-response-batch.js').FormResponseBatch>;
  'form_response.batch.stop': RpcMethodSpec<{ batch_id: string }, import('../form-response-batch.js').FormResponseBatch>;

  // ── Pack-owned Records owner control plane (D-221) ──────────────
  // Registered-pair only and structurally excluded from MCP. This is the
  // sole read path used by #data; Records deliberately has no `data.*` REF.
  'records.namespace.list': RpcMethodSpec<
    void,
    { namespaces: RecordsNamespaceView[]; global_quota: RecordsGlobalQuotaSnapshot; recently_deleted?: true }
  >;
  'records.kind.list': RpcMethodSpec<{ owner: RecordsPackRef }, { kinds: RecordsKindSummary[] }>;
  'records.search': RpcMethodSpec<RecordsOwnerSearchRequest, RecordsOwnerSearchResult>;
  'records.get': RpcMethodSpec<RecordsOwnerGetRequest, RecordsOwnerGetResponse>;
  'records.field_edit.review': RpcMethodSpec<import('../records-field-edit.js').RecordsFieldEditReviewRequest, import('../records-field-edit.js').RecordsFieldEditReview>;
  'records.field_edit.apply': RpcMethodSpec<import('../records-field-edit.js').RecordsFieldEditApplyRequest, import('../records-field-edit.js').RecordsFieldEditResult>;
  'records.duplicates.list': RpcMethodSpec<import('../records-duplicates.js').RecordsDuplicateListRequest, import('../records-duplicates.js').RecordsDuplicateList>;
  'records.duplicates.review': RpcMethodSpec<import('../records-duplicates.js').RecordsDuplicateReviewRequest, import('../records-duplicates.js').RecordsDuplicateReview>;
  'records.duplicates.merge': RpcMethodSpec<import('../records-duplicates.js').RecordsDuplicateMergeRequest, import('../records-duplicates.js').RecordsDuplicateReceipt>;
  'records.duplicates.undo': RpcMethodSpec<import('../records-duplicates.js').RecordsDuplicateUndoRequest, import('../records-duplicates.js').RecordsDuplicateReceipt>;
  'records.recipe_batch.list': RpcMethodSpec<import('../records-recipe-batch.js').RecordsRecipeBatchListRequest, { batches: import('../records-recipe-batch.js').RecordsRecipeBatch[] }>;
  'records.recipe_batch.preview': RpcMethodSpec<import('../records-recipe-batch.js').RecordsRecipeBatchPreviewRequest, import('../records-recipe-batch.js').RecordsRecipeBatchPreview>;
  'records.recipe_batch.start': RpcMethodSpec<import('../records-recipe-batch.js').RecordsRecipeBatchStart, import('../records-recipe-batch.js').RecordsRecipeBatch>;
  'records.recipe_batch.retry': RpcMethodSpec<import('../records-recipe-batch.js').RecordsRecipeBatchRetry, import('../records-recipe-batch.js').RecordsRecipeBatch>;
  'records.recipe_batch.stop': RpcMethodSpec<{ batch_id: string }, import('../records-recipe-batch.js').RecordsRecipeBatch>;
  'records.expense_claims.overview': RpcMethodSpec<{ period: string }, import('../expense-claims.js').ExpenseClaimsOverview>;
  'records.expense_claims.read': RpcMethodSpec<{ id: string }, import('../expense-claims.js').ExpenseClaim>;
  'records.expense_claims.create': RpcMethodSpec<import('../expense-claims.js').ExpenseClaimCreate, import('../expense-claims.js').ExpenseClaim>;
  'records.expense_claims.change': RpcMethodSpec<import('../expense-claims.js').ExpenseClaimChange, import('../expense-claims.js').ExpenseClaim>;
  'records.invoice_hours.unbilled': RpcMethodSpec<{ through: string }, import('../invoice-hours-review.js').UnbilledHoursOverview>;
  'records.invoice_hours.engagements': RpcMethodSpec<{ cursor?: string }, import('../invoice-hours-review.js').InvoiceHoursEngagementPage>;
  'records.invoice_hours.review': RpcMethodSpec<import('../invoice-hours-review.js').InvoiceHoursReviewRequest, import('../invoice-hours-review.js').InvoiceHoursReview>;
  'records.invoice_hours.apply': RpcMethodSpec<import('../invoice-hours-review.js').InvoiceHoursApplyRequest, import('../invoice-hours-review.js').InvoiceHoursApplyResult>;
  'records.retainers.engagements': RpcMethodSpec<{ cursor?: string }, import('../billable-retainers.js').RetainerEngagementPage>;
  'records.retainers.review': RpcMethodSpec<import('../billable-retainers.js').RetainerMonthRequest, import('../billable-retainers.js').RetainerMonthReview>;
  'records.retainers.save': RpcMethodSpec<import('../billable-retainers.js').RetainerSaveRequest, import('../billable-retainers.js').RetainerMonthReview>;
  'records.retainers.close': RpcMethodSpec<import('../billable-retainers.js').RetainerCloseRequest, import('../billable-retainers.js').RetainerCloseReceipt>;
  'records.retainers.reminders': RpcMethodSpec<Record<string, never>, { reminders: import('../billable-retainers.js').RetainerReminder[] }>;
  'records.retainers.dismiss': RpcMethodSpec<import('../billable-retainers.js').RetainerMonthRequest, { dismissed: true }>;
  'records.import_undo.latest': RpcMethodSpec<{ owner: RecordsPackRef; run_id?: string }, import('../records-import-undo.js').RecordsImportUndoSummary | null>;
  'records.import_undo.review': RpcMethodSpec<import('../records-import-undo.js').RecordsImportUndoTarget & { offset?: number }, import('../records-import-undo.js').RecordsImportUndoReview>;
  'records.import_undo.apply': RpcMethodSpec<import('../records-import-undo.js').RecordsImportUndoTarget & { revision: string }, import('../records-import-undo.js').RecordsImportUndoSummary>;
  'records.decision_watch.accounts': RpcMethodSpec<
    { query: string }, { accounts: import('../customer-decision-watch.js').CustomerAccountChoice[] }
  >;
  'records.decision_watch.read': RpcMethodSpec<
    import('../customer-decision-watch.js').CustomerDecisionRef, import('../customer-decision-watch.js').CustomerDecisionWatchView
  >;
  'records.decision_watch.change': RpcMethodSpec<
    import('../customer-decision-watch.js').CustomerDecisionWatchChange, import('../customer-decision-watch.js').CustomerDecisionWatchView
  >;
  'records.decision_watch.reviews': RpcMethodSpec<
    void, { reviews: import('../customer-decision-watch.js').CustomerDecisionReview[] }
  >;
  'records.delete': RpcMethodSpec<
    RecordsOwnerDeleteRequest,
    { deleted: true; id: string; revision: number }
  >;
  'records.trash.move': RpcMethodSpec<import('../records-trash.js').RecordsTrashMoveRequest, import('../records-trash.js').RecordsTrashEntry>;
  'records.trash.list': RpcMethodSpec<import('../records-trash.js').RecordsTrashListRequest, import('../records-trash.js').RecordsTrashPage>;
  'records.trash.restore': RpcMethodSpec<import('../records-trash.js').RecordsTrashTarget, import('../records-trash.js').RecordsTrashRestored>;
  'records.trash.purge': RpcMethodSpec<import('../records-trash.js').RecordsTrashTarget, { removed: boolean }>;
  'records.quota.set': RpcMethodSpec<RecordsQuotaSetRequest, RecordsQuotaSnapshot>;
  'records.quota.set_global': RpcMethodSpec<
    RecordsGlobalQuotaSetRequest,
    RecordsGlobalQuotaSnapshot
  >;
  'records.retention.list': RpcMethodSpec<
    { owner: RecordsPackRef },
    { policies: Record<string, RecordsRetentionPolicy> }
  >;
  'records.retention.set': RpcMethodSpec<RecordsRetentionSetRequest, { ok: true }>;
  'records.retention.run': RpcMethodSpec<
    RecordsRetentionRunRequest,
    { deleted: number; blocked: string[] }
  >;
  'records.export': RpcMethodSpec<RecordsExportRequest, RecordsExportResponse>;
  /** D-403 — what takes space, by kind: counts, sizes and dates, never content. A paired client only. */
  'storage.kinds.read': RpcMethodSpec<Record<string, never>, StorageKindsResponse>;
  /** D-403 — how many of a kind's items are older than a date, and a token that binds a run to it. */
  'storage.purge.preview': RpcMethodSpec<StoragePurgePreviewRequest, StoragePurgePreview>;
  /** D-403 — delete them, as previewed: the same kind, cutoff and count, within the token's minute. */
  'storage.purge.run': RpcMethodSpec<StoragePurgeRunRequest, StoragePurgeRunResult>;
  /** D-403 — move a mailbox's or a calendar's start date back: its copies from then on are fetched
   *  again, as copies, never news. It restarts that collection's sync, so the pause refuses it. */
  'storage.copies.keep_from': RpcMethodSpec<StorageKeepFromRequest, StorageKeepFromResult>;
  'records.outbox.list': RpcMethodSpec<RecordsOutboxListRequest, RecordsOutboxOverview>;
  /** P2/F2 change review — a bounded keyset page of a pack's change history.
   *  ⛔ NOT `records.outbox.list`, which is the DELIVERY diagnostic (ordered by
   *  status priority, carries per-event delivery rows). This is chronological,
   *  cursored, and status-agnostic: a record changed whether or not its
   *  notification reached a subscriber. */
  'records.changes.list': RpcMethodSpec<RecordsChangeQuery, RecordsChangeFeed>;
  'records.related.list': RpcMethodSpec<import('../records-related.js').RecordsRelatedListRequest, import('../records-related.js').RecordsRelatedPage>;
  'records.related.link': RpcMethodSpec<import('../records-related.js').RecordsRelatedLinkRequest, { link_id: string }>;
  'records.related.unlink': RpcMethodSpec<import('../records-related.js').RecordsRelatedUnlinkRequest, { removed: boolean }>;
  'records.changes.history': RpcMethodSpec<import('../records.js').RecordsHistoryRequest, import('../records.js').RecordsHistoryPage>;
  'records.changes.review': RpcMethodSpec<import('../records.js').RecordsChangeReviewRequest, import('../records.js').RecordsChangeReview>;
  'records.outbox.retire': RpcMethodSpec<RecordsOutboxRetireRequest, { retired: boolean }>;
  'records.purge': RpcMethodSpec<RecordsPurgeRequest, { rows_deleted: number; events_deleted: number }>;
  'records.accounting.audit': RpcMethodSpec<
    { owner: RecordsPackRef },
    { coherent: boolean; expected_rows: number; expected_bytes: number; expected_outbox: number }
  >;
  'records.accounting.repair': RpcMethodSpec<
    { owner: RecordsPackRef },
    RecordsNamespaceView
  >;

  // ── data.timeline read pair-RPC (D-174 #22 — mirror-it drill-down) ─
  //
  // Third isolated channel for the `data.timeline()` primitive,
  // alongside the MCP tool (`recued_dataTimeline`) + the recipe kernel
  // (`timeline-read`): same SELECT, same storage, separate dispatcher;
  // no rpc-envelope / audit-hook collision (the channel-isolation
  // invariant `timeline-recipe-handler.ts` describes). Read-only. The
  // paired-client channel leaves `gateMcpPrivate` OFF — local-UI sees
  // private rows by construction (mirrors the recipe-channel paired-
  // client path); the MCP channel keeps its own gated handler so this
  // does NOT double-expose or weaken the MCP privacy gate. Reuses the
  // canonical `TimelineRequest` / `TimelineResponse` wire shapes.
  'data.timeline': RpcMethodSpec<TimelineRequest, TimelineResponse>;

  // ── data.file.read owner read pair-RPC (D-172 Half-A "open") — the
  //    webclient Files tab opens/downloads a `data.file` record's bytes.
  //    Content read is Gateway-gated ONLY for CONTRACTED channels (an AI
  //    exfiltrating bytes, D-172 I-4 / A.8); the OWNER reading their own file
  //    over the bearer-gated paired WS is not egress, so this mirrors the
  //    `data.timeline` owner-trusted pattern (registered-client boundary, no
  //    contract/egress gate). Reuses the backend `handleFileRead` verbatim.
  'data.file.read': RpcMethodSpec<
    import('../file-content-read.js').FileContentReadRequest,
    import('../file-content-read.js').FileContentReadResponse
  >;
  'data.file.attachments.preview': RpcMethodSpec<import('../file-lifecycle.js').FilePreviewRequest, import('../file-lifecycle.js').FilePreviewResult>;
  'data.file.attachments.convert': RpcMethodSpec<import('../file-lifecycle.js').FilePreviewConversionRequest, import('../file-lifecycle.js').FilePreviewConversionResult>;
  'data.file.attachments.ocr': RpcMethodSpec<import('../file-lifecycle.js').FilePdfOcrRequest, import('../file-lifecycle.js').FilePdfOcrResult>;
  'data.file.attachments.sources': RpcMethodSpec<undefined, { sources: import('../file-lifecycle.js').CloudFileSource[] }>;
  'data.file.attachments.remote.list': RpcMethodSpec<import('../file-lifecycle.js').CloudFileListRequest, import('../file-lifecycle.js').CloudFileListResult>;
  'data.file.attachments.remote.get': RpcMethodSpec<{ record_id: string }, import('../file-lifecycle.js').CloudFileSelection>;
  'data.file.attachments.import': RpcMethodSpec<import('../file-lifecycle.js').CloudFileImportRequest, import('../file-lifecycle.js').FileAttachmentSelection>;
  'data.file.attachments.cloud_update': RpcMethodSpec<import('../file-lifecycle.js').CloudFileUpdateRequest, import('../file-lifecycle.js').CloudFileUpdateResult>;
  'data.file.attachments.conversation': RpcMethodSpec<import('../file-lifecycle.js').ConversationFileListRequest, import('../file-lifecycle.js').ConversationFileListResult>;
  'data.file.attachments.list': RpcMethodSpec<import('../file-lifecycle.js').FileAttachmentListRequest, import('../file-lifecycle.js').FileAttachmentListResult>;
  'data.file.attachments.get': RpcMethodSpec<{ record_id: string }, import('../file-lifecycle.js').FileAttachmentSelection>;
  'data.file.usage': RpcMethodSpec<import('../file-lifecycle.js').FileUsageRequest, import('../file-lifecycle.js').FileLifecyclePreview>;
  'data.file.rename': RpcMethodSpec<import('../file-lifecycle.js').FileRenameRequest, import('../file-lifecycle.js').FileLifecyclePreview>;
  'data.file.mutate': RpcMethodSpec<import('../file-lifecycle.js').FileLifecycleMutation, import('../file-lifecycle.js').FileLifecyclePreview>;
  'data.file.versions.restore': RpcMethodSpec<import('../file-lifecycle.js').FileRestoreVersionRequest, import('../file-lifecycle.js').FileLifecyclePreview>;
  'data.file.versions.text': RpcMethodSpec<import('../file-lifecycle.js').FileVersionTextRequest, import('../file-lifecycle.js').FileVersionTextResult>;
  'data.file.download_links.list': RpcMethodSpec<{ record_id: string }, import('../file-download-link.js').FileDownloadLinkSummary[]>;
  'data.file.download_links.list_active': RpcMethodSpec<import('../file-download-link.js').FileDownloadLinkListActiveRequest, import('../file-download-link.js').FileDownloadLinkListActiveResult>;
  'data.file.download_links.create': RpcMethodSpec<import('../file-download-link.js').FileDownloadLinkCreateRequest, import('../file-download-link.js').FileDownloadLinkCreated>;
  'data.file.download_links.create_recipient': RpcMethodSpec<import('../file-download-link.js').FileDownloadRecipientLinkCreateRequest, import('../file-download-link.js').FileDownloadLinkCreated>;
  'data.file.download_links.revoke': RpcMethodSpec<import('../file-download-link.js').FileDownloadLinkRevokeRequest, { revoked: true }>;
  'data.file.download_links.create_set': RpcMethodSpec<import('../file-download-link.js').FileDownloadSetCreateRequest, import('../file-download-link.js').FileDownloadSetCreated>;
  'data.file.download_links.revoke_set': RpcMethodSpec<{ link_id: string }, { revoked: true }>;
  'data.file.recipe_batch.list': RpcMethodSpec<{ include_batch_id?: string }, { batches: import('../file-recipe-batch.js').FileRecipeBatch[] }>;
  'data.file.recipe_batch.preview': RpcMethodSpec<import('../file-recipe-batch.js').FileRecipeBatchSelection, import('../file-recipe-batch.js').FileRecipeBatchPreview>;
  'data.file.recipe_batch.start': RpcMethodSpec<import('../file-recipe-batch.js').FileRecipeBatchStart, import('../file-recipe-batch.js').FileRecipeBatch>;
  'data.file.recipe_batch.stop': RpcMethodSpec<{ batch_id: string }, import('../file-recipe-batch.js').FileRecipeBatch>;
  'data.file.download_links.replace_set_version': RpcMethodSpec<
    import('../file-download-link.js').FileDownloadSetReplaceVersionRequest, import('../file-download-link.js').FileDownloadSetSummary
  >;

  // ── data.mirror.search read pair-RPC (D-174 #22 — feeds the mirror
  //    drill-down's name→entity_id picker). Keyword-searches the local
  //    warehouse mirror collections (mail/calendar/file FTS; crm → empty,
  //    no local store) and returns `data.timeline`-ready entity_ids. The
  //    handler lives in the collection slice (it owns the collection
  //    registry it fans out over); the name stays in the `data.*` read
  //    vocabulary it shares with `data.timeline`. Read-only, pair-client. ─
  'data.mirror.search': RpcMethodSpec<MirrorSearchRequest, MirrorSearchResponse>;

  // ── data.contact.engagements read pair-RPC (D-139 P5) ───────────
  //
  // Contact-rooted engagement evidence resolver. Walks the survivor
  // chain + identity-expansion, joins live `data.mail` twins, and
  // returns the FULL `EngagementsResolverRow` shape (body_inline +
  // vendor_raw_timestamp included) to the owner's own paired clients /
  // recipes. External MCP agents reach the same evidence ONLY through
  // the separate `recued_contactEngagementsList` tool, which projects
  // through `projectEngagementRowForMCP` (body stripped by default). The
  // rpc prefix `data.contact.engagements.` is reserved out of the MCP
  // catalog (`MCP_RESERVED_RPC_PREFIXES`) — channel-isolation invariant.
  'data.contact.engagements.list': RpcMethodSpec<
    EngagementsResolverArgs,
    EngagementsResolverResult
  >;

  // ── Bootstrap + status + kill switch (D-103 Phase A) ────────────
  //
  // Bootstrap rpc surfaces the TOML `[bootstrap]` section to the
  // extension. stageBootstrap validates + stores a patch; the server
  // applies it on next restart. requestRestart is a hand-off —
  // supervisor (or the user running the daemon) performs the actual
  // restart.
  'server.getBootstrap': RpcMethodSpec<void, { config: ServerBootstrapView }>;
  'server.stageBootstrap': RpcMethodSpec<
    { patch: Partial<Omit<ServerBootstrapView, 'pending_restart'>> },
    ServerBootstrapStageResult
  >;
  'server.requestRestart': RpcMethodSpec<
    { reason: string },
    { accepted: boolean }
  >;
  'server.getStatus': RpcMethodSpec<void, ServerStatus>;

  // ── Master "Pause server" circuit-breaker (D-188) ───────────────
  //
  // A DISTINCT axis from the kill switch (which is the crash-loop
  // write-halt): pause denies door + owner-AI ops at the op-admission
  // gate + freezes autonomous execution (cron/auto-run/housekeeping/
  // reactive) + closes inbound webhooks, while staying paired-live so
  // the owner can inspect + resume. Owner-only — `server.*` rides the
  // bearer-gated WS and is never MCP-bridged (the catalog is an
  // allowlist), so a contracted agent can never pause/resume the server.
  /** Engage (`{ active: true }`) / release (`{ active: false }`) the
   *  master pause. Audited both ways; `active_since` is the rising-edge
   *  timestamp (null when resumed). */
  'server.setPaused': RpcMethodSpec<
    { active: boolean },
    { ok: true; active_since: number | null }
  >;
  /** Current master-pause state for the pill popover's initial render. */
  'server.getPauseState': RpcMethodSpec<
    void,
    { active: boolean; since?: number }
  >;

  // ── Quality-delegation kill-switch — Switch A/B (D-202 §4) ──────
  //
  // Owner-only (rides the same bearer-gated `server.*` WS, never
  // MCP-bridged, so a contracted agent can never touch it). A
  // GATE-OVERRIDE: pausing suppresses the quality (Switch B) — or, for
  // Switch A, the authorization AND quality — delegation at the gate
  // WITHOUT touching learner state, so it is instantly + losslessly
  // reversible (§12.12). Distinct from the D-188 master pause (which
  // freezes ALL autonomous execution); this only removes the delegation
  // shortcuts, returning affected sends to manual review.
  /** Engage / release one quality kill-switch (`which: 'all'` = Switch A,
   *  both axes → full manual approve; `which: 'quality'` = Switch B, the
   *  quality axis only → per-artifact review). Returns the full post-write
   *  two-switch status. Audited on a real transition. */
  'server.setQualitySwitch': RpcMethodSpec<
    { which: 'all' | 'quality'; active: boolean },
    QualityGateSwitchStatus
  >;
  /** Current two-switch status for the #contracts control's initial render. */
  'server.getQualitySwitches': RpcMethodSpec<void, QualityGateSwitchStatus>;

  /** D-127 wire-up — public OAuth client config probe. Returns the
   *  per-provider client_id this server is configured with so the
   *  extension can construct the authorize URL via `buildGmailOAuthUrl`
   *  / `buildGraphOAuthUrl` and hand it to
   *  `chrome.identity.launchWebAuthFlow`. The captured `code` then flows
   *  back through `collection.mail.enrollOAuth` /
   *  `collection.calendar.enrollOAuth`, which the server exchanges
   *  using its own client_secret (kept server-side).
   *
   *  `null` for a provider means no OAuth app is stored for its issuer on
   *  this server (`server.setOAuthAppConfig` — Connections → Mail /
   *  Calendar) — the extension surfaces a "configure your server first"
   *  hint instead of opening the OAuth popup. This used to also read a
   *  `RECUED_{GMAIL,GCAL,GRAPH}_CLIENT_ID` env fallback; those six vars
   *  were deleted 2026-07-28, so the encrypted store is the only source.
   *  Gmail + Gcal share the Google project's client but we expose them
   *  independently so a server can configure inbound-only (gcal but no
   *  gmail) without conflating the two. */
  'server.getOAuthClientConfig': RpcMethodSpec<
    void,
    {
      gmail: { client_id: string } | null;
      gcal: { client_id: string } | null;
      graph: { client_id: string } | null;
    }
  >;

  // ── BYO OAuth app credentials (UI-entered, per-issuer) ──────────
  //
  // Lets the owner enter their own Google / Microsoft OAuth app
  // client_id + client_secret in the UI instead of `RECUED_*` env vars
  // (stored encrypted server-side; env stays a fallback). `google`
  // covers gmail + gcal; `microsoft` covers graph mail + calendar. The
  // existing `getOAuthClientConfig` above keeps serving the per-provider
  // client_ids for the authorize flow (now store-backed).

  /** Per-issuer status for the setup UI. NEVER returns the client_secret
   *  (write-only) — only `has_secret` + `client_id` + `source`. */
  'server.getOAuthAppConfig': RpcMethodSpec<void, OAuthAppConfigSnapshot>;
  /** Named, write-only-secret app profiles. Legacy issuer settings remain the default profile. */
  'server.oauthApps': RpcMethodSpec<import('../foundational-oauth.js').OAuthAppsRequest, import('../foundational-oauth.js').OAuthAppsResponse>;

  /** Store (or overwrite) an issuer's BYO client_id + client_secret. The
   *  secret is encrypted at rest; a locked server rejects the write. */
  'server.setOAuthAppConfig': RpcMethodSpec<SetOAuthAppConfigArgs, { ok: true }>;

  /** Remove an issuer's stored config — the effective config reverts to
   *  the `RECUED_*` env var if one is set. */
  'server.clearOAuthAppConfig': RpcMethodSpec<ClearOAuthAppConfigArgs, { ok: true }>;

  // ── Pressure admin (Phase B) ────────────────────────────────────
  //
  // Two admin actions under the existing `server.*` cluster. Reads
  // piggyback on `server.getStatus` + heartbeat envelope.
  /** Force a reclaim attempt on a surface. Rate-limited (1 per surface
   *  per `cascade.debounce_window_s`); `force: true` bypasses the
   *  debounce but still respects in-flight coalescing. */
  'server.runPressureReclaim': RpcMethodSpec<
    { surface: string; force?: boolean },
    ServerPressureReclaimResult
  >;
  /** Resume a manually-halted gate. Kill-switch-driven halts (the
   *  crash-loop write-halt) are released via `server.resetCrashLoop`;
   *  this method covers the programmatic-halt case only. */
  'server.setPressureOverride': RpcMethodSpec<
    { surface: string; resume: boolean },
    { ok: true }
  >;

  // ── Lifecycle (D-105 Phase C) ──────────────────────────────────
  //
  // `server.requestRestart` (declared above) is rewired by Phase C to
  // trigger a real drain + supervisor handoff. The three methods
  // below are new: shutdown without restart, live state read, and
  // crash-loop reset. All four compose as one `makeLifecycleHandlers`
  // slice on the existing `composeHandlers` shape.
  /** Begin a graceful drain + exit. Intent=shutdown, so the supervisor
   *  won't respawn (exit 0). `drain_timeout_s` overrides the
   *  configured default for this call only. Idempotent — a second
   *  call while draining returns `{ accepted: false }`. */
  'server.requestShutdown': RpcMethodSpec<
    { reason: string; drain_timeout_s?: number },
    { accepted: boolean }
  >;
  /** Live snapshot of lifecycle state — state, uptime, counters, and
   *  drain progress if one is running. Cheap; reads in-memory state
   *  plus two server_state rows. Remains reachable during `booting`
   *  + `draining` via the dispatcher allowlist. */
  'server.getLifecycleState': RpcMethodSpec<void, LifecycleStatus>;
  /** Admin: clear crash-loop counters and release the kill switch iff
   *  its reason was `crash_loop`. No-op when there's nothing to
   *  clear; still returns `ok: true` with all cleared flags false. */
  'server.resetCrashLoop': RpcMethodSpec<
    void,
    {
      ok: true;
      cleared: {
        restart_count: boolean;
        last_crash: boolean;
        crash_halt: boolean;
      };
    }
  >;

  // ── Warehouse collections (D-106 Phase D) ──────────────────────
  //
  // Kernel ingredients (`email-list`, `email-search`, `email-get`,
  // `file-list`, `file-get`) dispatch to these rpc methods. Writes are
  // NOT exposed — `data.{email,file}.*` are read-only namespaces
  // populated by the server-side collection adapters. The writable
  // sibling is `data.shared.*` via `shared-write` (D-103 Phase A).
  /** List records from `(platform, slug)` with hot-field filters +
   *  `received_at` range + pagination. Returns empty `records` when
   *  the collection is registered but empty; `COLLECTION_NOT_FOUND`
   *  when no adapter matches. An email of a snoozed conversation carries
   *  when it comes back, for a paired webclient only; absent from an older server. */
  'collection.list': RpcMethodSpec<
    CollectionListQuery,
    { records: (CollectionRecord & { snoozed_until?: number })[]; source_freshness?: CollectionSourceFreshness }
  >;
  /** FTS5 search over `body_inline` for `(platform, slug)`. CAS-stored
   *  records are NOT indexed (documented limit; matches Phase A's
   *  `shared_store`). Rank ordering is FTS5 BM25 — lower is better. */
  'collection.search': RpcMethodSpec<
    CollectionSearchQuery,
    { matches: CollectionSearchMatch[] }
  >;
  /** UNIVERSAL SEARCH — one query fanned across every registered collection,
   *  returned GROUPED BY COLLECTION and never globally ranked.
   *
   *  ⛔ The absence of a unified order is the design, not an omission. FTS5
   *  `rank` is BM25 computed per index, so a mail rank and a file rank are
   *  scored against different corpora and are not comparable; interleaving them
   *  produces an order that looks authoritative and means nothing. Groups come
   *  back ordered by hit count then slug — deterministic, and not a relevance
   *  claim across stores.
   *
   *  A blank query returns no groups rather than erroring (this fires on
   *  keystrokes). `per_group` defaults to 5 and clamps at 25 — a finding
   *  surface, not a reading one. One store throwing is skipped, not fatal.
   *
   *  `did_you_mean` is present only when a typed word is in no searched store
   *  and a close word is in one (`CollectionSearchDidYouMean`).
   *
   *  `absent_words`: the typed words NO searched store holds. ⛔ A store that
   *  misses relaxes the query by dropping such a word and answers with the rest,
   *  so every group here matches only the OTHER words — "Castelanos invoice"
   *  lists every invoice. Unlabelled, those rows read as answers about the
   *  dropped word. Absent when nothing was dropped, or when a searched store
   *  could not check its words. */
  'collection.searchAll': RpcMethodSpec<
    { query: string; per_group?: number; platforms?: CollectionPlatform[] },
    { groups: CollectionSearchGroup[]; did_you_mean?: CollectionSearchDidYouMean; absent_words?: string[]; unavailable_sources?: Array<{ platform: CollectionPlatform; slug: string }> }
  >;
  /** Fetch one record by `record_id`. Returns `{ record: null }` when
   *  the record doesn't exist — `COLLECTION_NOT_FOUND` is reserved for
   *  the `(platform, slug)` pair being unknown. */
  'collection.get': RpcMethodSpec<
    { platform: CollectionPlatform; slug: string; record_id: string },
    { record: CollectionRecord | null }
  >;
  /** Admin: force a retention pass on `(platform, slug)` outside the
   *  normal cron tick. Runs the same age-based pruner as the cascade
   *  reclaim path, so mail/webhook prune by age and file rejects the
   *  call (`retention_days: 0` leaves nothing to prune). Returns the
   *  number of records removed and the total bytes reclaimed. */
  'collection.runRetention': RpcMethodSpec<
    { platform: CollectionPlatform; slug: string },
    { pruned: number; bytes_freed: number }
  >;
  /** List every collection registered on this server along with its
   *  live health snapshot. Cheap — reads the in-RAM registry + the
   *  per-adapter metrics maintained by each provider. Mirrors the
   *  heartbeat envelope's `collections[]` field so callers that
   *  missed a recent heartbeat can re-fetch on demand. */
  'collection.listEndpoints': RpcMethodSpec<
    void,
    { endpoints: CollectionHealth[] }
  >;
  /** OAuth enrollment bridge for Gmail / Graph mail collections.
   *  The extension captures the auth code from the provider's redirect
   *  (provider → chrome-extension://... or a hosted callback page),
   *  then pushes `{ provider, account_slug, code, redirect_uri }` to
   *  the server. The server exchanges the code for refresh + access
   *  tokens and persists them in `account.{provider}.{account_slug}.*`.
   *  This keeps the server off the public-URL path (per D-106 §OAuth)
   *  and reuses the existing extension OAuth popup flow. */
  'collection.mail.enrollOAuth': RpcMethodSpec<
    {
      provider: 'gmail' | 'graph';
      account_slug: string;
      code: string;
      redirect_uri: string;
      oauth_app_id?: string;
      oauth_client_id?: string;
      backfill_days?: number;
      /** D-413 slice 3 — where the mailbox's history starts (setup's year setting); a year when absent. */
      history_from?: import('../collections.js').MailHistoryStart;
    },
    { ok: true; account_key_prefix: string }
  >;
  /** D-322: borrow a saved managed API connection; no OAuth code or vendor token. */
  'collection.mail.enrollManagedOAuth': RpcMethodSpec<
    { provider: 'gmail' | 'graph'; account_slug: string; connection_name: string;
      send_enabled?: boolean; mutation_enabled?: boolean; backfill_days?: number;
      history_from?: import('../collections.js').MailHistoryStart },
    { slug: string; account_email: string; permission_state: 'unknown' | 'reported' }
  >;

  // D-177 N.12 — `collection.mail.send` is NOT a wire rpc method. Outbound
  // mail is a side-effecting action gated at the one enforcement boundary
  // (the gateway, per the contract's per-entity_action policy). The
  // `recued/mail-send` kernel ingredient is the gated entry point; the
  // server's `handleCollectionMailSend` is the gateway's INTERNAL executor
  // (called by the kernel `mailSend` dispatcher AFTER the gate decides),
  // never reachable over the wire. The typed send-input shape lives with
  // the handler + the `mail-compose` payload builder, not here. Removed
  // from `SERVER_RPC_METHODS` + `makeCollectionHandlers`; the d-177-n12
  // ratchet pins the absence.

  /** D-127 wire-up — IMAP+SMTP enrollment from `imap-form.ts` payload.
   *  Persists the row + stashes the IMAP password (and optional SMTP
   *  password) in the pair-local account store; composition root
   *  hydrates a live `data.mail.<slug>` mirror via `createImapProvider`
   *  on the next `startLive` tick. `send_capable: true` iff the form
   *  supplied an SMTP block. */
  'collection.mail.enrollImap': RpcMethodSpec<
    {
      name: string;
      host: string;
      port: number;
      secure: boolean;
      username: string;
      password: string;
      folders: string[];
      /** Also bring in the folder the server marks as Sent, whatever its name. Absent: only `folders`. */
      sent_mail?: boolean;
      smtp?: {
        host: string;
        port?: number;
        secure?: boolean;
        username?: string;
        password?: string;
        from?: string;
      };
      backfill_days?: number;
      /** D-413 slice 3 — where the mailbox's history starts (setup's year setting); a year when absent. */
      history_from?: import('../collections.js').MailHistoryStart;
      /** D-413 — both retired for mail (slice 5; ruling 7): an older caller may still send them, and they are left
       *  unread. A mailbox keeps its mail until its owner purges it, as far as the disk allows. */
      retention_days?: number;
      quota_bytes?: number;
    },
    { slug: string; send_capable: boolean }
  >;

  /** Send-only SMTP enrollment. Login is verified without sending an email. */
  'collection.mail.enrollSmtp': RpcMethodSpec<
    { name: string; host: string; port: number; secure: boolean; username: string;
      password: string; from: string; reply_to?: string },
    { slug: string; send_capable: true }
  >;

  /** Verify replacement login credentials before updating the existing mailbox. */
  'collection.mail.updateCredentials': RpcMethodSpec<
    { slug: string; password?: string; smtp_password?: string },
    { ok: true; restart_needed: boolean }
  >;

  /** D-127 wire-up — enumerate every enrolled `data.mail.<slug>`
   *  instance with `send_capable` + `account_email` surfaced for the
   *  picker / `data.mail.send_capable_instances` resolver. Cheap —
   *  reads from the instance store + the account store's
   *  granted-scope key. Drives the email connection enrollment
   *  dialog's `sender_mail_instance` picker. */
  'collection.mail.list': RpcMethodSpec<
    void,
    {
      instances: Array<
        CollectionInstanceRow & {
          send_capable: boolean;
          /** Protocol capabilities; existing access and proof checks still apply. */
          receive_capable?: boolean;
          sent_lookup_capable?: boolean;
          /** D-264 — can this mailbox hold a DRAFT? Independent of
           *  `send_capable` in both directions (IMAP-without-SMTP can APPEND;
           *  a `gmail.send`-only grant can send and not draft), so never read
           *  one as a proxy for the other. `false` when no collection is
           *  running for the slug. */
          draft_capable: boolean;
          account_email: string;
          /** Absent on older servers. Read access and initial import completion
           * are separate milestones; an empty mailbox can verify access. */
          sync_status?: import('../collections.js').MailSyncStatus;
          sync_watch?: import('../collections.js').MailboxSyncWatch;
          /** Opaque identity of this receive-capable mailbox. */
          receive_incarnation?: string;
          /** D-318 step 1 — the email chat door's chat mailbox. Present and
           *  `true` on that one row; its mail is the conversation, not the
           *  owner's mail — unless it is also one of the owner's own (one
           *  mailbox, §8.18), when only the conversation's emails are. */
          chat_mailbox?: true;
        }
      >;
    }
  >;

  /** D-127 wire-up — drop a `data.mail.<slug>` row + wipe the
   *  associated credentials. Compose root closes the live provider
   *  via `onDeleted`. */
  /** Owner's bounded message reader and send-capable reply handoff. */
  'collection.mail.message.attachments': RpcMethodSpec<import('../mail-compose/message.js').MailMessageAttachmentsRequest, import('../mail-compose/message.js').MailMessageAttachmentsSnapshot>;
  'collection.mail.message.attachment.version': RpcMethodSpec<import('../mail-compose/message.js').MailAttachmentVersionRequest, import('../mail-compose/message.js').MailAttachmentVersionResult>;
  'collection.mail.conversation.attachments': RpcMethodSpec<import('../mail-compose/message.js').MailConversationAttachmentsRequest, import('../mail-compose/message.js').MailConversationAttachmentsResult>;
  'collection.mail.message.get': RpcMethodSpec<
    import('../mail-compose/message.js').MailMessageRef | import('../mail-compose/message.js').MailReplyOriginalRequest,
    import('../mail-compose/message.js').MailMessageSnapshot
  >;
  /** Paired owner's explicit read, star or Inbox action, verified by the mailbox before reflection. */
  'collection.mail.message.updateState': RpcMethodSpec<import('../mail-compose/message.js').MailMessageStateChange, import('../mail-compose/message.js').MailMessageStateResult>;
  'collection.mail.labels.list': RpcMethodSpec<{ slug: string }, import('../mail-compose/message.js').MailLabelCatalog>;
  'collection.mail.message.updateLabels': RpcMethodSpec<import('../mail-compose/message.js').MailMessageLabelsChange, import('../mail-compose/message.js').MailMessageStateResult>;
  'collection.mail.message.move': RpcMethodSpec<import('../mail-compose/message.js').MailMessageMoveRequest, import('../mail-compose/message.js').MailMessageMoveResult>;
  'collection.mail.conversation.get': RpcMethodSpec<import('../mail-compose/message.js').MailConversationRequest, import('../mail-compose/message.js').MailConversationSnapshot>;
  'collection.mail.inbox.all': RpcMethodSpec<import('../mail-compose/inbox.js').MailAllInboxesRequest, import('../mail-compose/inbox.js').MailAllInboxesResult>;
  'collection.mail.inbox.list': RpcMethodSpec<import('../mail-compose/inbox.js').MailInboxListRequest, import('../mail-compose/inbox.js').MailInboxListResult>;
  'collection.mail.conversation.snooze': RpcMethodSpec<import('../mail-compose/inbox.js').MailSnoozeChangeRequest, import('../mail-compose/inbox.js').MailSnoozeState>;
  'collection.mail.delete': RpcMethodSpec<{ slug: string }, { ok: true }>;

  /** The owner's Re-sync on a mailbox: its live connection is rebuilt from the
   *  saved settings and its sync starts again, as after a server restart. The
   *  days since it last synced are listed again, Gmail and Outlook replay what
   *  changed since their cursor, and an IMAP folder reads every message's flags,
   *  which brings in what changed while a connection was down. Resolves once
   *  the mailbox has caught up (its listing and a first poll done, or a read
   *  failed), so the page that asked shows this read, or after 20 s with the
   *  listing running on. While the vault is locked the sync waits for the
   *  unlock, as at boot, and it resolves at once. */
  'collection.mail.resync': RpcMethodSpec<{ slug: string }, { ok: true }>;
  'collection.mail.sync_watch.set': RpcMethodSpec<import('../collections.js').MailboxSyncWatchSetRequest,
    import('../collections.js').MailboxSyncWatch>;
  /** D-413 slice 2 — pause a mailbox's first read, or resume it: it lists again and reads only what is still missing.
   *  Answers the read as the mailbox list shows it (`MailSyncStatus.first_read`), or `null` once it is done. */
  'collection.mail.first_read.set': RpcMethodSpec<import('../collections.js').MailFirstReadSetRequest,
    { first_read: import('../collections.js').MailFirstRead | null }>;
  /** D-413 slice 3 — move a mailbox's start further back (ruling 4: the same year setting, later): the mail between the
   *  new start and the old one is brought in, newest first, as old mail, never news. Refuses a later start: removing old
   *  copies is a purge, in Storage (D-403). Answers where the mailbox's mail now starts. */
  'collection.mail.history.set': RpcMethodSpec<import('../collections.js').MailHistorySetRequest,
    { history: import('../collections.js').MailHistory }>;
  /** 2026-12-24 — bring in the sent mail of a mailbox, over IMAP or at Outlook, that reads its inbox alone
   *  (`MailSyncStatus.sent_mail` is `'off'`): from where its history starts, as old mail, never news. One way, as its
   *  history is. */
  'collection.mail.sent_mail.add': RpcMethodSpec<{ slug: string }, { ok: true }>;

  /** D-318 step 1 — the email chat door's settings: which connected mailbox is
   *  the chat mailbox (one per server, or none). It must be able to send, since
   *  the door answers from it. Its mail makes no mail facts or contacts and
   *  starts no mail recipe — unless `owner_mailboxes` names it too (one
   *  mailbox, §8.18): then only the conversation's emails are left out, and
   *  `ask_prefix` cannot be `null`. Owner-only: `collection.mail.chat_door.` is
   *  an MCP reserved prefix. */
  'collection.mail.chat_door.get': RpcMethodSpec<void, import('../mail-chat-door.js').MailChatDoorSettings>;
  'collection.mail.chat_door.set': RpcMethodSpec<
    {
      /** The chat mailbox's slug, or `null` to clear it. */
      chat_mailbox?: string | null;
      /** D-318 step 4 — the `ask:` filter's prefix, or `null` to switch it off. */
      ask_prefix?: string | null;
      /** D-318 audit — the owner's own mailboxes (slugs), whose Sent record proves a request.
       *  Naming the chat mailbox too is one mailbox (§8.18). */
      owner_mailboxes?: readonly string[];
      /** D-318 step 6 — a request not reached within this many minutes (5 to
       *  1440) is answered with one line and not run. */
      stale_after_minutes?: number;
      /** D-318 step 6 — `true` resumes the door after the burst guard paused it. */
      resume?: true;
      /** D-318 step 8 — enrol an address Recued does not read (proof (b)):
       *  a fresh code, to be sent from that address to the chat mailbox. An
       *  address already listed gets a new code. */
      enroll?: string;
      /** D-318 step 8 — remove an enrolled address. */
      unenroll?: string;
    },
    import('../mail-chat-door.js').MailChatDoorSettings
  >;
  /** D-318 step 7 — the checks before switching the door on (§4.12), for the
   *  mailboxes given, else the ones named. Asks each of the owner's mailboxes
   *  for one Message-ID no message has, so it costs one lookup each. */
  'collection.mail.chat_door.check': RpcMethodSpec<
    { chat_mailbox?: string; owner_mailboxes?: readonly string[] } | void,
    import('../mail-chat-door.js').MailChatDoorCheckResult
  >;
  /** D-318 step 7 — the latest requests and how far each got, for the test
   *  round trip. Never a subject or a body. */
  'collection.mail.chat_door.recent': RpcMethodSpec<
    import('../mail-chat-door.js').MailChatDoorRecentArgs | void,
    import('../mail-chat-door.js').MailChatDoorRecentResult
  >;
  /** D-410 ruling 28 — each mailbox read over IMAP, and whether its server's checker is pinned: until it is, a pass in a
   *  stamp there proves nothing, and each AI automation's reply to its mail asks. Owner-only:
   *  `collection.mail.checker_pin.` is an MCP reserved prefix. */
  'collection.mail.checker_pin.get': RpcMethodSpec<
    void,
    { readonly mailboxes: readonly import('../mail-checker-pin.js').MailCheckerPinMailbox[] }
  >;
  /** D-410 ruling 28 — `start`: a fresh code, to be sent to the mailbox from another of the owner's addresses (what it
   *  had is replaced until the code's email pins it again); `forget`: its senders read `unknown` again. Exactly one. */
  'collection.mail.checker_pin.set': RpcMethodSpec<
    { readonly slug: string; readonly start?: true; readonly forget?: true },
    import('../mail-checker-pin.js').MailCheckerPinMailbox
  >;

  // ── Phase G (D-109) additions ───────────────────────────────────

  // D-120 Phase 7 — unified memory export (per-recipe / local-full /
  // server-full). Paired RPCs: `estimate` populates the dialog's live
  // count + size preview before the user commits; `page` streams the
  // export one page at a time. The first page carries the envelope;
  // subsequent pages omit it. Same wire format on extension and server
  // — only the storage adapter differs underneath. D-157 P0 deleted the
  // legacy `audit.*` read-rpc family (`audit.list` / `audit.get` /
  // `audit.export` / `audit.runs.*` / `audit.commits.by_*`), so this
  // pair is the whole `audit.*` rpc surface.
  'audit.export.estimate': RpcMethodSpec<
    AuditExportRequest,
    AuditExportEstimate
  >;
  'audit.export.page': RpcMethodSpec<
    AuditExportRequest,
    AuditExportPage
  >;

  // ── memory.* — owner-trusted management of the D-120 `data.memory.*`
  //    provenance timeline (D-198). Bearer-`user_self`, NO contract gate
  //    (the owner acting on their own paired server — mirrors `data.timeline`
  //    / `data.file.read`), still audited. `list` is the transparent,
  //    origin-filterable feed (built on `listByAudit(origin_actors)`);
  //    `create`/`update`/`delete` act on the caller's OWN `user_self` entries
  //    (engine/AI/contracted rows are view + redact/retain, origin immutable);
  //    `import` merges `user_self` by id + content-dedups "other". Export
  //    reuses `audit.export.*` above. Handlers land in Slice 1+; the wire
  //    entries are declared here so the whole surface type-checks up front. ─
  'memory.list': RpcMethodSpec<MemoryListRequest, MemoryListResponse>;
  'memory.get': RpcMethodSpec<MemoryGetRequest, MemoryGetResponse>;
  'memory.create': RpcMethodSpec<MemoryCreateRequest, MemoryMutationResult>;
  'memory.update': RpcMethodSpec<MemoryUpdateRequest, MemoryMutationResult>;
  'memory.delete': RpcMethodSpec<MemoryDeleteRequest, MemoryDeleteResult>;
  'memory.import': RpcMethodSpec<MemoryImportRequest, MemoryImportResult>;
  // D-198 §10 — the owner undoes an AGENT's forget (owner-trusted, like the rest).
  'memory.restore': RpcMethodSpec<MemoryRestoreRequest, MemoryRestoreResult>;
  // D-198 §12 — the owner replaces an AGENT's entry with their own version (a new
  // `user_self` row carrying `replaces`). Its own method so an older server
  // refuses it (`unknown_method`) instead of ignoring a field on `memory.create`.
  'memory.replace': RpcMethodSpec<MemoryReplaceRequest, MemoryMutationResult>;
  // D-198 §13 — the owner marks an AGENT's note wrong (revoke) and lifts it (unrevoke).
  'memory.revoke': RpcMethodSpec<MemoryRevokeRequest, MemoryRevokeResult>;
  'memory.unrevoke': RpcMethodSpec<MemoryUnrevokeRequest, MemoryRevokeResult>;
  // D-198 §13 — how many times an agent saved a note's claim, asked by the Delete confirm
  // before it offers Revoke. Its own method, so an older server refuses it.
  'memory.saves': RpcMethodSpec<MemorySavesRequest, MemorySavesResult>;
  // D-336 slice D — the notes whose claim names a contact or a thing, for its page's
  // Relationships section. Its own method, so an older server refuses it.
  'memory.claims': RpcMethodSpec<MemoryClaimsRequest, MemoryClaimsResult>;
  // D-336 slice K — what the relation list misses, for the Memory view: notes an AI saved
  // without a relationship, and the relations the owner wrote in their own words.
  'memory.claim_counts': RpcMethodSpec<void, MemoryClaimCountsResult>;

  // ── triggers.* — event-driven recipe dispatch (§Recipe triggers) ─
  'triggers.list': RpcMethodSpec<void, { triggers: EventTrigger[] }>;
  'triggers.create': RpcMethodSpec<
    {
      /** View flow only. Recheck the exact upstream run and the link graph before creating the rule. On a mail fact
       *  (D-444) there is no run to check: it is the automation in whose flow the start is drawn. */
      after_dish_id?: string;
      recipe_id: string;
      publisher_id: string;
      /** A bus pattern — or, instead, the authoring shorthand below. */
      pattern?: EventTriggerPattern;
      /** D-315 §5.1 — the shorthand a recipe's `event_triggers` use (e.g.
       *  `mail_fact`, which names no kind of email), with its `fields` and
       *  `where`; validated and compiled as the reconciler compiles a
       *  recipe's, to ONE pattern — checked here against every kind of email
       *  this server has. */
      on?: string;
      fields?: string[];
      where?: Record<string, string | number | boolean>;
      /** D-417 slice 3 — with `pattern` only: the event's own values the
       *  trigger is narrowed to, each compared exactly (`{ "record.origin":
       *  "mail_attachment" }`), as a recipe's own `filter` is. */
      filter?: Record<string, string | number | boolean>;
      /** D-427 §3.5 — the recipe's file setting the arriving file fills in, on the pattern of a file's arrival only. */
      fills?: string;
      /** D-319 — the dish this trigger belongs to; it runs with the dish's
       *  settings. Absent ⇒ the recipe's main dish, made (on, with
       *  `config_overlay`) when the recipe has none. */
      dish_id?: string;
      /** D-319 — only for a trigger that makes its recipe's main dish (no
       *  `dish_id`, no dish yet): that dish's settings. Refused otherwise —
       *  settings belong to the dish. */
      config_overlay?: Record<string, unknown>;
      watch_interval_ms?: number;
      enabled?: boolean;
    },
    /** `webhook_doors` — present when the trigger made its recipe's main
     *  dish and that moved a webhook door (D-209). */
    { trigger: EventTrigger; webhook_doors?: DishWebhookDoorChange[] }
  >;
  'triggers.update': RpcMethodSpec<
    {
      trigger_id: string;
      enabled?: boolean;
      pattern?: EventTriggerPattern;
      /** D-315 §5.1 — re-point with the shorthand; not on a recipe's row. */
      on?: string;
      fields?: string[];
      where?: Record<string, string | number | boolean>;
      /** D-319 — move the owner's trigger to another dish of its recipe. A
       *  recipe's own trigger belongs to the dish it was made for. */
      dish_id?: string;
      watch_interval_ms?: number | null;
      /** D-444 — on a mail fact: every automation in whose flow it is drawn, in place of those kept so far. */
      after_dish_ids?: string[];
    },
    { trigger: EventTrigger }
  >;
  'triggers.delete': RpcMethodSpec<
    { trigger_id: string },
    { ok: true }
  >;
  /** "Watch this element" — the Browser Bridge dom-watch affordance.
   *  Scaffolds a minimal LOCAL notify recipe from a `(url, selector)`
   *  target and saves it; the declarative event-trigger reconciler arms
   *  the dom watch on save (no explicit `triggers.create`). Idempotent —
   *  the recipe_id is a digest of the target, so `created: false` means a
   *  watch on the same element already existed. Owner-only via the
   *  `triggers.` MCP-reserved prefix. */
  'triggers.createElementWatch': RpcMethodSpec<
    {
      /** Chrome match pattern naming the tab/origin (whitespace-free). */
      url: string;
      /** CSS selector whose text is polled for change. */
      selector: string;
      /** Optional human label; falls back to a host-derived name. */
      label?: string;
    },
    { recipe_id: string; created: boolean }
  >;

  // ── collection.* — write-path extensions ───────────────────────
  /** Force a resync pass on `(platform, slug)` — re-reads the source
   *  and emits `record_created` / `record_updated` / `record_deleted`
   *  events to the warehouse bus. Idempotent; queued if one is in
   *  flight. */
  'collection.resync': RpcMethodSpec<
    { platform: CollectionPlatform; slug: string },
    { ok: true; queued_at: number }
  >;
  /** Delete one record from `(platform, slug)`. Raises
   *  `COLLECTION_RECORD_NOT_FOUND` when the row is absent. Audit-log
   *  entry: `collection_record_deleted` (reserve = false). */
  'collection.deleteRecord': RpcMethodSpec<
    {
      platform: CollectionPlatform;
      slug: string;
      record_id: string;
    },
    { ok: true }
  >;

  // ── collection.file.* — Phase 7 / D-110 enroll family ─────────
  //
  // Named file-adapter instances live in the collection_instances
  // table. Enrollment runs the adapter's probeCaps, writes the row,
  // and (in the caller's composition root) spins up the adapter on
  // the collection registry. Every operation takes a slug — the row
  // is keyed by (platform='file', slug).
  'collection.file.enroll': RpcMethodSpec<
    {
      slug: string;
      adapter_type: FileAdapterType;
      config: Record<string, unknown>;
    },
    {
      instance: CollectionInstanceRow;
      probe_result: FileCollectionCaps;
    }
  >;
  'collection.file.update': RpcMethodSpec<
    {
      slug: string;
      config_patch: Record<string, unknown>;
      reprobe?: boolean;
    },
    {
      instance: CollectionInstanceRow;
      re_probed: boolean;
    }
  >;
  'collection.file.folder_path.preview': RpcMethodSpec<
    import('../collections.js').FileFolderPathRequest,
    import('../collections.js').FileFolderPathPreview
  >;
  'collection.file.folder_path.apply': RpcMethodSpec<
    import('../collections.js').FileFolderPathApplyRequest,
    import('../collections.js').FileFolderPathResult
  >;
  'collection.file.delete': RpcMethodSpec<
    { slug: string },
    { ok: true }
  >;
  /** Force a re-probe on an existing instance, then restart its live adapter
   *  for one bounded rescan. Updates cached caps and auth_state in one shot. */
  'collection.file.resync': RpcMethodSpec<
    { slug: string },
    { ok: true; probe_result: FileCollectionCaps; auth_state: CollectionAuthState }
  >;
  /** Explicit paired-owner search; uses the normal document tool and reader gates. */
  'collection.file.document.search': RpcMethodSpec<import('../document-content-search.js').OwnerDocumentSearchRequest, import('../document-content-search.js').OwnerDocumentSearchReply>;
  'collection.file.document.result': RpcMethodSpec<{ request_id: string }, import('../document-content-search.js').OwnerDocumentSearchReply>;
  /** Cross-type enumeration of every instance on this server. Returns
   *  the caps + auth_state every caller needs for parseRecipe gating
   *  (the extension's install validator) + UI rendering (Options →
   *  Server → Collections). `type` filter narrows to one platform. */
  'collection.listInstances': RpcMethodSpec<
    { type?: CollectionPlatform },
    { instances: CollectionInstanceRow[] }
  >;

  // ── collection.calendar.* — D-117 enroll family ────────────────
  //
  // Named calendar instances ride on the same `collection_instances`
  // table as file/mail/webhook. Two enrollment flows split by
  // credential style: `enrollOAuth` (gcal/graph) and `enrollBasic`
  // (caldav). All operations are slug-scoped. The server's
  // composition root spins up a live `CalendarCollection` after a
  // successful enroll; the rpc handler does NOT manage adapter
  // lifecycle directly.
  'collection.calendar.enrollOAuth': RpcMethodSpec<
    {
      slug: string;
      adapter: 'gcal' | 'graph';
      oauth_code: string;
      oauth_redirect_uri: string;
      oauth_app_id?: string;
      oauth_client_id?: string;
      backfill_days?: number;
      expansion_future_days?: number;
      expansion_past_days?: number;
      retention_days?: number;
      quota_bytes?: number;
      poll_seconds?: number;
      calendar_filter?: string[];
    },
    { slug: string; caps: CalendarCollectionCaps }
  >;
  'collection.calendar.enrollManagedOAuth': RpcMethodSpec<
    { adapter: 'gcal' | 'graph'; slug: string; connection_name: string; write_enabled?: boolean },
    { slug: string; caps: CalendarCollectionCaps; permission_state: 'unknown' | 'reported' }
  >;
  /** Microsoft-only — adopt the calendar lane onto a `graph` grant the MAIL lane
   *  already holds, with no second consent.
   *
   *  🔑 Sound only because Microsoft's mail and calendar adapters are both named
   *  `graph`, so their tokens live under ONE `account.graph.<slug>.*` prefix and
   *  one grant genuinely serves both lanes. An OAuth code is single-use, so the
   *  mail enroll has already spent it; this path probes caps against the stored
   *  tokens and writes the calendar row.
   *
   *  ⛔ NOT a way to skip consent. It requires a mail instance at the SAME slug
   *  (proof a consent happened through the mail lane) AND a refresh token already
   *  at that prefix, and it verifies the grant actually carries the calendar scope
   *  by probing before writing a row. There is deliberately no `gcal` equivalent:
   *  Google's `gmail` / `gcal` prefixes differ, so nothing is shared to adopt. */
  'collection.calendar.attachGraphGrant': RpcMethodSpec<
    {
      /** Must match an existing `mail` instance's slug. */
      slug: string;
      backfill_days?: number;
      expansion_future_days?: number;
      expansion_past_days?: number;
      retention_days?: number;
      quota_bytes?: number;
      poll_seconds?: number;
      calendar_filter?: string[];
    },
    { slug: string; caps: CalendarCollectionCaps }
  >;
  /** CalDAV — basic / app-password. The password is handed over once at
   *  enrollment and stored server-side under `caldav.<slug>.password`
   *  (mirrors the IMAP account-store credential model); the config row
   *  never carries it. `calendar_home_url` is required by the adapter —
   *  `.well-known/caldav` autodiscovery is out of scope. */
  'collection.calendar.enrollBasic': RpcMethodSpec<
    {
      slug: string;
      server_url: string;
      username: string;
      password: string;
      calendar_home_url: string;
      scheduling_outbox_url?: string;
      calendar_filter?: string[];
      probe_rsvp?: boolean;
      backfill_days?: number;
      expansion_future_days?: number;
      expansion_past_days?: number;
      retention_days?: number;
      quota_bytes?: number;
      poll_seconds?: number;
      discover_timeout_ms?: number;
    },
    { slug: string; caps: CalendarCollectionCaps }
  >;
  /** Password-only CalDAV repair; keeps the account, selections and sync cursors. */
  'collection.calendar.updateCredentials': RpcMethodSpec<
    { slug: string; password: string },
    { ok: true; restart_needed: boolean }
  >;
  'collection.calendar.feed.preview': RpcMethodSpec<{ url: string }, import('../calendar-feed.js').CalendarFeedPreview>;
  'collection.calendar.feed.enroll': RpcMethodSpec<{ slug: string; url: string }, { slug: string; caps: CalendarCollectionCaps }>;
  /** Enumerate calendar instances on this server. */
  'collection.calendar.list': RpcMethodSpec<
    void,
    { instances: CollectionInstanceRow[]; feed_subscriptions_supported?: true }
  >;
  /** Paired owner details and version-bound edits of single local events. */
  'collection.calendar.event.get': RpcMethodSpec<CalendarEventRef, CalendarEventSnapshot>;
  'collection.calendar.event.needs_reply': RpcMethodSpec<import('../calendar-event-rpc.js').CalendarNeedsReplyRequest, import('../calendar-event-rpc.js').CalendarNeedsReplyResult>;
  'collection.calendar.event.time_block.review': RpcMethodSpec<import('../calendar-time-block.js').CalendarTimeBlockReviewRequest, import('../calendar-time-block.js').CalendarTimeBlockReview>;
  'collection.calendar.event.time_block.save': RpcMethodSpec<import('../calendar-time-block.js').CalendarTimeBlockSaveRequest, import('../calendar-time-block.js').CalendarTimeBlockSaveResult>;
  'collection.calendar.event.linked_time.list': RpcMethodSpec<import('../calendar-time-block.js').CalendarLinkedTimeListRequest, import('../calendar-time-block.js').CalendarLinkedTimePage>;
  'collection.calendar.event.linked_time.review': RpcMethodSpec<import('../calendar-time-block.js').CalendarLinkedTimeReviewRequest, import('../calendar-time-block.js').CalendarLinkedTimeReview>;
  'collection.calendar.event.linked_time.move': RpcMethodSpec<import('../calendar-time-block.js').CalendarLinkedTimeMoveRequest, import('../calendar-time-block.js').CalendarLinkedTimeMoveResult>;
  'collection.calendar.event.overlaps': RpcMethodSpec<import('../calendar-event-rpc.js').CalendarOverlapRequest, import('../calendar-event-rpc.js').CalendarOverlapResult>;
  'collection.calendar.event.availability': RpcMethodSpec<import('../calendar-event-rpc.js').CalendarOverlapRequest, import('../calendar-event-rpc.js').CalendarAvailabilityResult>;
  'collection.calendar.booking.conflicts': RpcMethodSpec<import('../calendar-event-rpc.js').CalendarBookingConflictsRequest, import('../calendar-event-rpc.js').CalendarBookingConflictsResult>;
  'collection.calendar.event.destinations': RpcMethodSpec<void, CalendarEventDestinations>;
  'collection.calendar.event.create': RpcMethodSpec<CalendarEventCreateRequest, CalendarEventCreateResult>;
  'collection.calendar.event.import.review': RpcMethodSpec<import('../calendar-import.js').CalendarImportReviewRequest, import('../calendar-import.js').CalendarImportReview>;
  'collection.calendar.event.import.apply': RpcMethodSpec<import('../calendar-import.js').CalendarImportApplyRequest, import('../calendar-import.js').CalendarImportResult>;
  'collection.calendar.event.update': RpcMethodSpec<CalendarEventUpdateRequest, CalendarEventSnapshot>;
  'collection.calendar.event.respond': RpcMethodSpec<CalendarEventRespondRequest, CalendarEventRespondResult>;
  'collection.calendar.event.delete': RpcMethodSpec<CalendarEventDeleteRequest, CalendarEventDeleteResult>;
  'collection.calendar.event.checkDeletion': RpcMethodSpec<CalendarEventDeletionCheckRequest, CalendarEventDeletionState>;
  'collection.calendar.event.series.change': RpcMethodSpec<
    import('../calendar-event-rpc.js').CalendarLocalSeriesChangeRequest,
    import('../calendar-event-rpc.js').CalendarLocalSeriesChangeResult
  >;
  /** Patch retention / quota / expansion / poll cadence. `reprobe:
   *  true` re-runs the cap probe + refreshes the cached caps. Does
   *  NOT re-auth (use `reauth` for that). */
  'collection.calendar.update': RpcMethodSpec<
    {
      slug: string;
      config_patch: Record<string, unknown>;
      reprobe?: boolean;
    },
    { instance: CollectionInstanceRow; re_probed: boolean }
  >;
  /** Drop the instance row + signal the composition root to stop the
   *  live adapter. Adapter-side cleanup (per-instance SQLite tables,
   *  CAS blobs referenced only by this instance) follows in
   *  composition root. */
  'collection.calendar.delete': RpcMethodSpec<
    { slug: string },
    { ok: true }
  >;
  /** The owner's Re-sync on a calendar: re-probe caps + flip `auth_state`,
   *  then rebuild its live connection and start its sync again, as after a
   *  server restart, so its window is read again. Probe failure does NOT
   *  throw — returns the existing caps + flips `auth_state` so the UI can
   *  render an "expired / degraded" pill without losing the cached
   *  capability shape. Resolves once the calendar has caught up (its window
   *  listed and polled once, or a read failed), or after 20 s with the listing
   *  running on; the `auth_state` it returns is the row's then. `last_synced_at`
   *  moves only when a sync succeeds. */
  'collection.calendar.resync': RpcMethodSpec<
    { slug: string },
    {
      ok: true;
      caps: CalendarCollectionCaps;
      auth_state: CollectionAuthState;
    }
  >;
  /** OAuth re-consent kickoff. Server returns `{ ok: true }` and the
   *  extension owns the authorize URL construction (mirroring
   *  `collection.mail.enrollOAuth`). CalDAV instances respond with
   *  `not_implemented` — caldav reauth = update the vault key. */
  'collection.calendar.reauth': RpcMethodSpec<
    { slug: string },
    { oauth_url: string } | { ok: true }
  >;

  // ── server.archive.* — rpc archive flow (closes D-108 #14) ─────
  /** Start an async archive export. Returns a `job_id` immediately;
   *  caller polls `server.archive.status` until `state !== 'running'`.
   *  `recoveryKey` is the user's 24-word mnemonic — it crosses the wire
   *  transiently (same posture as `pair.registerRecoveryKey`; never
   *  persisted) and the server derives the archive encryption key from
   *  it. The export is encrypted under this key, so the same key is
   *  required to import it later. `include_blobs` (default true) bundles
   *  CAS payloads; `include_passport` (default true) embeds a signed
   *  identity passport (`passport.json`) attesting the producing identity.
   *  Either defaults on — only an explicit `false` opts out. */
  'server.archive.export': RpcMethodSpec<
    { include_blobs?: boolean; include_passport?: boolean; recoveryKey: string; remote?: ArchiveRemoteTarget },
    { job_id: string }
  >;
  /** Owner-only storage choices and durable remote delivery history. */
  'server.archive.destinations': RpcMethodSpec<Record<string, never>, { destinations: ArchiveRemoteDestination[] }>;
  'server.archive.backups': RpcMethodSpec<Record<string, never>, { backups: ArchiveRemoteBackup[] }>;
  'server.archive.integrity.get': RpcMethodSpec<Record<string, never>, ArchiveBackupIntegrityStatus>;
  'server.archive.integrity.save': RpcMethodSpec<{ policy: ArchiveBackupIntegrityPolicy }, ArchiveBackupIntegrityStatus>;
  'server.archive.health.get': RpcMethodSpec<Record<string, never>, ArchiveBackupHealthStatus>;
  'server.archive.health.save': RpcMethodSpec<{ policy: ArchiveBackupHealthPolicy }, ArchiveBackupHealthStatus>;
  'server.archive.watchdog.drill.start': RpcMethodSpec<BackupWatchdogDrillStart, BackupWatchdogStatus>;
  'server.archive.watchdog.drill.update': RpcMethodSpec<BackupWatchdogDrillUpdate, BackupWatchdogStatus>;
  'server.archive.watchdog.get': RpcMethodSpec<Record<string, never>, BackupWatchdogStatus>;
  'server.archive.watchdog.save': RpcMethodSpec<BackupWatchdogSave, BackupWatchdogStatus>;
  'server.archive.drills': RpcMethodSpec<Record<string, never>, { drills: ArchiveRestoreDrill[] }>;
  'server.archive.drill.start': RpcMethodSpec<{ operation_id: string; backup_operation_id: string; recoveryKey: string }, ArchiveRestoreDrill>;
  'server.archive.drill.cancel': RpcMethodSpec<{ operation_id: string }, ArchiveRestoreDrill>;
  'server.archive.drill.cleanup': RpcMethodSpec<{ operation_id: string }, ArchiveRestoreDrill>;
  'server.archive.notes.open': RpcMethodSpec<{ path: string; recoveryKey: string; include_files?: true }, ArchiveNoteRecoverySession>;
  'server.archive.notes.search': RpcMethodSpec<{ session_id: string; query?: string; offset?: number }, ArchiveNoteRecoveryPage>;
  'server.archive.notes.preview': RpcMethodSpec<{ session_id: string; note_id: string }, ArchiveNoteRecoveryPreview>;
  'server.archive.notes.recover': RpcMethodSpec<{ session_id: string; note_id: string }, { note_id: string }>;
  'server.archive.notes.close': RpcMethodSpec<{ session_id: string }, { closed: true }>;
  'server.archive.files.search': RpcMethodSpec<{ session_id: string; query?: string; offset?: number }, ArchiveFileRecoveryPage>;
  'server.archive.files.recover': RpcMethodSpec<{ session_id: string; version_id: string }, { file_id: string }>;
  'server.archive.unattended.get': RpcMethodSpec<Record<string, never>, ArchiveUnattendedStatus>;
  'server.archive.unattended.save': RpcMethodSpec<{ settings: ArchiveUnattendedSettings; recoveryKey?: string }, ArchiveUnattendedStatus>;
  /** Reconcile an interrupted delivery; never export or upload another archive. */
  'server.archive.backup.check': RpcMethodSpec<{ operation_id: string }, ArchiveRemoteBackup>;
  /** Read and verify ciphertext into the existing restore staging area. No import. */
  'server.archive.backup.retrieve': RpcMethodSpec<{ operation_id: string }, { staged_name: string }>;
  /** Poll an in-flight or completed archive export. */
  'server.archive.status': RpcMethodSpec<
    { job_id: string },
    ArchiveJobStatus
  >;
  /** Import an archive on disk at `path`. Triggers drain +
   *  stage-beside-then-atomic-swap restore + restart. `dry_run: true`
   *  decrypts + reads the manifest without writing (also validates the
   *  recovery key + reports the `realm` relation before the destructive
   *  step). `force: true` skips the schema_version compatibility check
   *  (dangerous — only when recovering from a bad upgrade). `recoveryKey`
   *  is the user's 24-word mnemonic — it crosses the wire transiently
   *  (never persisted) and the server derives the archive decryption key
   *  from it; it must match the key the archive was exported under.
   *
   *  Q2 realm-ownership gate: the destructive swap must prove ownership of
   *  the CURRENT server's realm, not merely decrypt the archive. When the
   *  archive's key also matches this realm (`realm: 'same'`) that one key
   *  suffices. When it does not (`realm: 'cross'` — a foreign archive /
   *  different identity) the commit additionally requires `currentRealmKey`
   *  = THIS server's recovery key; absent/wrong → `archive_realm_mismatch`
   *  (403). `realm` is returned on dry_run so the ext can branch the UI. */
  'server.archive.import': RpcMethodSpec<
    {
      /** Fresh caller-reserved UUID, saved before sending. A lost reply is
       * resolved with import_status; retrying the destructive request is not
       * an outcome check. The response's identifier is authoritative. */
      operation_id?: string;
      path: string;
      recoveryKey: string;
      currentRealmKey?: string;
      force?: boolean;
      dry_run?: boolean;
    },
    {
      manifest: ArchiveManifest;
      /** Absent on previews and on older servers without durable receipts. */
      operation_id?: string;
      /** Acceptance time, retained for older clients. Actual completion is
       * reported only by import_status after the journal decides the swap. */
      restored_at: number | null;
      realm: ArchiveRealmRelation;
      /** M5 S2 — a committing restore mints a fresh bearer for the
       *  import-driving client (whose old bearer the db swap wipes) and
       *  returns it here so the client reconnects without re-pairing. Absent
       *  on dry_run + when no driving-client identity is resolvable. */
      rebind?: ArchiveImportRebind;
      /** M5 S3.0 — db-schema compatibility verdict, present on `dry_run` so the
       *  UI can warn (+ block confirm) BEFORE a destructive commit when the
       *  backup needs a newer server. The commit independently refuses an
       *  `archive_too_new` restore unless `force`. */
      schema_compat?: ArchiveSchemaCompat;
    }
  >;

  /** Paired-owner read of an exact import receipt, including before realm
   * enrollment. Never exposes paths, credentials or archive contents. */
  'server.archive.import_status': RpcMethodSpec<
    { operation_id: string },
    ArchiveImportOperationStatus
  >;

  // ── server.archive.upload.* — M4b.1 no-SSH migrate (upload → stage) ──
  /** Open a resumable archive-upload session bound to (filename,
   *  declared_size[, fingerprint]) + return the 256-bit `upload_id` capability;
   *  the shared chunk-core's disk caps gate it. `scope_key` is resolved
   *  server-side from `ctx.token_instance_id` — never client-set. The chunk
   *  BYTES ride the dedicated binary `/ws/archive-upload` socket, never rpc.
   *  Owner-only; off MCP by catalog omission (like the sibling archive rpc). */
  'server.archive.upload.create': RpcMethodSpec<
    ArchiveUploadCreateRpcRequest,
    ArchiveUploadCreateRpcResponse
  >;
  /** Resume probe: persisted offset IFF (filename, declared_size[, fingerprint])
   *  still match the session, else a fresh-create signal. */
  'server.archive.upload.probe': RpcMethodSpec<
    ArchiveUploadProbeRpcRequest,
    ArchiveUploadProbeRpcResponse
  >;
  /** Finalize once `offset === declared_size`: STAGES the assembled archive to
   *  `<data>/exports/` under a non-generated name (export GC + `/ws/download`
   *  both ignore it) and returns that `staged_name` for `server.archive.import`.
   *  No `data.file.received` ingest (unlike `upload.finalize`). Idempotent. */
  'server.archive.upload.finalize': RpcMethodSpec<
    ArchiveUploadFinalizeRpcRequest,
    ArchiveUploadFinalizeRpcResponse
  >;
  /** Explicit cancel (best-effort reap of row + scratch); a crashed client
   *  falls back to the shared TTL sweeper. */
  'server.archive.upload.delete': RpcMethodSpec<
    ArchiveUploadDeleteRpcRequest,
    ArchiveUploadDeleteRpcResponse
  >;

  // ── D-145 PB12 — S2S Preview consumer rpc ───────────────────────
  //
  // `s2s_preview.build` runs the substrate `buildRedactedPacket` —
  // strict-pick `fields_visible` per packet_kind, run the per-kind
  // boundary transformation (calendar→free_windows etc.), persist
  // under an opaque access token + clamped expiry, emit the
  // `redacted_packet.built` D-120 audit row. The handler is the
  // S2S Preview consumer surface — peer-MCP-future + D-149 reception
  // both consume the same substrate; the rpc is the local-callable
  // entry point that wraps the substrate call.
  's2s_preview.build': RpcMethodSpec<
    import('../redacted-packets.js').S2SPreviewBuildRequest,
    import('../redacted-packets.js').S2SPreviewBuildResponse
  >;
  // `s2s_preview.consume` validates the access token shape, looks up
  // the persisted packet, checks expiry, returns the packet, and
  // emits the `redacted_packet.accessed` D-120 audit row linking
  // back to the build row via `audit_target_id`.
  's2s_preview.consume': RpcMethodSpec<
    import('../redacted-packets.js').S2SPreviewConsumeRequest,
    import('../redacted-packets.js').S2SPreviewConsumeResponse
  >;

  // ── D-137 P1 — AI Chat (Wire A) ─────────────────────────────────
  //
  // Webclient ↔ server chat orchestration. The server-side chat
  // orchestrator (handler scaffold lands in the next D-137 P1 slice)
  // runs the agent loop; webclient is display + HID per D-148
  // architecture. Closed `CHAT_RPC_METHODS` list in `../chat.ts`
  // mirrors these keys; `SERVER_RPC_METHODS` array below is the
  // dispatcher's known-method list. The substrate-level registry
  // entry is what makes a future `chat.send` request reach a
  // registered handler — without it the WS dispatcher classifies the
  // method as `unknown_method` and the wire is unreachable.
  // Per-method shapes use `unknown` for the request body at P1 — the
  // handler-scaffold slice tightens to concrete request/response
  // shapes alongside the handler implementation.
  'chat.sessions.list': RpcMethodSpec<void | import('../chat.js').ChatSessionListRequest, import('../chat.js').ChatSessionListResult>;
  'chat.messages.search': RpcMethodSpec<
    import('../chat.js').ChatMessageSearchRequest,
    import('../chat.js').ChatMessageSearchResult
  >;
  'chat.session.get': RpcMethodSpec<import('../chat.js').ChatSessionGetRequest, unknown>;
  'chat.session.changes': RpcMethodSpec<import('../chat.js').ChatSessionChangesRequest, import('../chat.js').ChatSessionChangesResult>;
  'chat.session.create': RpcMethodSpec<{ title?: string; creation_id?: string }, { session_id: string }>;
  'chat.session.branch': RpcMethodSpec<import('../chat.js').ChatSessionBranchRequest, import('../chat.js').ChatSessionBranchResult>;
  'chat.session.rename': RpcMethodSpec<import('../chat.js').ChatSessionRenameRequest, import('../chat.js').ChatSessionRenameResult>;
  'chat.session.delete': RpcMethodSpec<{ session_id: string }, { ok: true }>;
  'chat.session.mark_seen': RpcMethodSpec<{ session_id: string }, { ok: true }>;
  'chat.session.export': RpcMethodSpec<{ session_id: string }, unknown>;
  'chat.egress.list': RpcMethodSpec<import('../chat.js').ChatEgressTarget, import('../chat.js').ChatEgressListResult>;
  'chat.egress.get': RpcMethodSpec<import('../chat.js').ChatEgressReadRequest, import('../chat.js').ChatEgressReadResult>;
  'chat.deliveries.list': RpcMethodSpec<import('../chat-delivery.js').ChatDeliveryListRequest, import('../chat-delivery.js').ChatDeliverySnapshot>;
  'chat.delivery.retry': RpcMethodSpec<{ session_id: string; delivery_id: string; submission_id: string; accept_unknown?: boolean }, { ok: true }>;
  'chat.delivery.skip': RpcMethodSpec<{ session_id: string; delivery_id: string; submission_id: string }, { ok: true }>;
  'chat.messenger.connect': RpcMethodSpec<{ session_id: string; vendor: string }, { session_id: string }>;
  'chat.messenger.status': RpcMethodSpec<import('../chat-delivery.js').ChatMessengerStatusRequest, import('../chat-delivery.js').ChatMessengerStatusResult>;
  'chat.schedule.event_follow_up': RpcMethodSpec<import('../prompt-schedule.js').CalendarFollowUpPromptRequest, import('../prompt-schedule.js').PromptSchedule | import('../prompt-schedule.js').PromptSchedule[]>;
  'chat.schedules.list': RpcMethodSpec<{ session_id?: string }, import('../prompt-schedule.js').PromptSchedule[]>;
  'chat.schedule.create': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleInput & { creation_id: string }, import('../prompt-schedule.js').PromptSchedule | null>;
  'chat.schedule.update': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleUpdate, import('../prompt-schedule.js').PromptSchedule | null>;
  'chat.schedule.pause': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleTarget, import('../prompt-schedule.js').PromptSchedule | null>;
  'chat.schedule.resume': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleTarget, import('../prompt-schedule.js').PromptSchedule | null>;
  'chat.schedule.remove': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleTarget, import('../prompt-schedule.js').PromptSchedule | null>;
  'chat.schedule.run_now': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleRunRequest, import('../chat-turn-queue.js').ChatTurnAcceptance>;
  'chat.schedule.preview': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleTiming, import('../prompt-schedule.js').PromptSchedulePreview>;
  'chat.schedule.skip_preview': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleSkipRequest, import('../prompt-schedule.js').PromptScheduleSkipPreview>;
  'chat.schedules.bulk.preview': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleBulkPreviewRequest, import('../prompt-schedule.js').PromptScheduleBulkPreview>;
  'chat.schedules.bulk.apply': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleBulkApplyRequest, import('../prompt-schedule.js').PromptScheduleBulkResult>;
  'chat.schedule.pause_preview': RpcMethodSpec<import('../prompt-schedule.js').PromptSchedulePauseRequest, import('../prompt-schedule.js').PromptSchedulePausePreview>;
  'chat.schedule.pause_until': RpcMethodSpec<import('../prompt-schedule.js').PromptSchedulePauseRequest, import('../prompt-schedule.js').PromptSchedulePauseResult>;
  'chat.schedule.runs.list': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleRunsRequest, import('../prompt-schedule.js').PromptScheduleRunsPage>;
  'chat.schedule.skip_next': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleSkipRequest, import('../prompt-schedule.js').PromptScheduleSkipResult>;
  'chat.schedule.undo_skip': RpcMethodSpec<import('../prompt-schedule.js').PromptScheduleUndoSkipRequest, import('../prompt-schedule.js').PromptScheduleSkipResult>;
  'chat.turns.list': RpcMethodSpec<{ session_id: string }, import('../chat-turn-queue.js').ChatTurnQueueSnapshot>;
  'chat.draft.get': RpcMethodSpec<import('../chat-saved-draft.js').ChatSavedDraftTarget, import('../chat-saved-draft.js').ChatSavedDraftSnapshot>;
  'chat.draft.save': RpcMethodSpec<import('../chat-saved-draft.js').ChatSavedDraftSave, import('../chat-saved-draft.js').ChatSavedDraftChange>;
  'chat.draft.discard': RpcMethodSpec<import('../chat-saved-draft.js').ChatSavedDraftDiscard, import('../chat-saved-draft.js').ChatSavedDraftChange>;
  'chat.turn.withdraw': RpcMethodSpec<{ session_id: string; turn_id: string }, import('../chat-turn-queue.js').ChatWithdrawnDraft>;
  'chat.turn.cancel': RpcMethodSpec<{ session_id: string; turn_id: string }, { ok: true }>;
  'chat.turn.retry': RpcMethodSpec<{ session_id: string; turn_id: string; submission_id: string }, import('../chat-turn-queue.js').ChatTurnAcceptance>;
  'chat.send': RpcMethodSpec<
    {
      session_id: string;
      message: string;
      submission_id?: string;
      queue_generation?: string;
      /** Consume this revision of an owner-saved composer draft when the turn is admitted. */
      saved_draft_revision?: string;
      repeat?: boolean;
      reply_to_message_id?: string;
      /** D-172 P2 — `data.file` records the owner attached to THIS turn,
       *  already uploaded and finalized (the webclient's resumable upload
       *  returns the `record_id`). Ids only: the bytes went up the binary
       *  `/ws/upload` socket, and reading them back is the separately-gated
       *  `data-file-read`. Absent on a plain text turn.
       *
       *  ⚠ Until this existed, MESSENGER was the only way a file could enter a
       *  chat session — `attachments` was set on exactly one code path. The
       *  model-facing half (the tail marker, `file.search`) was already built
       *  and simply had nothing to see from the webclient. */
      attachments?: Array<{ file_id: string; media_class: string; selection_revision?: string }>;
      /** D-406 — emails the owner picked for this message, by mailbox and record id, at most 3. Each must be a
       *  stored email, or the send is refused with words: never dropped, since the owner chose it. The turn
       *  reads each with `mail.read` before its first round. */
      mail_refs?: Array<{ slug: string; record_id: string }>;
      /** D-406 (Q4) — calendar events the owner picked for this message, by calendar (collection slug) and record
       *  id, at most 3. Each must be a stored event, or the send is refused with words. The turn reads each before
       *  its first round (`calendar.search` with `slug` and `record_id`). */
      calendar_refs?: Array<{ slug: string; record_id: string }>;
      picker_state: { current: string };
      model_pref?: { current: string; source_id?: string };
      /** D-193 — the requesting user's IANA timezone (the webclient reads
       *  `Intl…resolvedOptions().timeZone`). Threads to the chat prompt's
       *  current-time anchor so the model resolves "remind me at 3pm" in
       *  the user's zone, not the server's. Absent ⇒ server-local. */
      time_zone?: string;
      /** Correlation for an explicit verify-before-retry turn. The server
       * validates that this names a same-session consumed action with an
       * uncertain outcome; it is never approval authority. */
      retry_of_plan_id?: string;
      /** Same-session rejected proposal. Its revision turn needs fresh approval. */
      revision_of_plan_id?: string;
      /** Explicit conversational lineage to a prior same-session turn. The
       * server resolves the durable root; this id grants no authority. */
      continuation_of_turn_id?: string;
      /** Evidence-only grounding for a guided Data diagnosis. The server
       * validates the same-session consumed action and derives run
       * correlation before stamping it on the durable Chat turn. */
      data_diagnosis?: import('../chat.js').ChatDataDiagnosisRequest;
      /** Ask for a turn that may only read: only `read`-classified tools are
       * offered, and any other call is refused before dispatch. Narrowing
       * only — it can never widen what a turn may do. Sent by Follow this
       * work for its investigation request. ⚠ A server older than this field
       * ignores it (`chat.send` copies the fields it knows), so the turn runs
       * with the ordinary tool set there. */
      read_only?: boolean;
      /** Require current linked-mail reading before the first model answer.
       * Implies read_only; persists with queued turns and retries. */
      mail_work?: import('../mail-work.js').MailWorkReadRequest;
    },
    {
      turn_id: string;
      status?: import('../chat-turn-queue.js').ChatQueuedTurnStatus;
      disposition?: 'accepted' | 'duplicate' | 'replayed';
      /** Echo of the server-normalized durable grounding when this was a
       * guided diagnosis turn. Lets the accepting client paint the same
       * correlation state before the completed message arrives. */
      data_diagnosis?: import('../chat.js').ChatDataDiagnosisContext;
    }
  >;
  /** A separate method so an older server cannot accept the message without its restriction. */
  'chat.send_read_only': ServerRpcRegistry['chat.send'];
  'chat.send_revision': ServerRpcRegistry['chat.send'];
  /** Persist the owner's explicit closure of a completed safe-check answer.
   * The server validates the exact same-session assistant message and stamps
   * the timestamp; this mutation cannot approve or dispatch a tool. */
  'chat.data_diagnosis.resolve': RpcMethodSpec<
    {
      session_id: string;
      message_id: string;
      status: import('../chat.js').ChatDataDiagnosisResolutionStatus;
    },
    {
      resolution: import('../chat.js').ChatDataDiagnosisResolution;
    }
  >;
  /** Durable, owner-only snapshot for the bell and unified Approvals queue.
   * Pending shells whose exact encrypted payload cannot be recovered remain
   * present with `payload_available: false` so clients can disable approval
   * while retaining safe cancellation. */
  'chat.plans.pending.list': RpcMethodSpec<
    void,
    { plans: ReadonlyArray<ChatPlanRecord> }
  >;
  // D-137 P3 § A.11 — plan-approval rpc: approve / cancel a pending
  // write proposal. Returns the resolved `ChatPlanProposal` (status
  // flipped to `'approved'` / `'cancelled'` + `resolved_at` stamped)
  // so the caller can render the post-resolution card without waiting
  // for the `chat.plan_resolved` broadcast round-trip. `edited_args`
  // on approve is the owner's change, made while approving (§ A.11
  // "Mary confirms / edits / cancels"): only the plan's own
  // `editable_args` (D-336 slice E: a held `memory.write`'s `claim`,
  // a claim as the owner's memory forms write it, or `null` for
  // none, checked like a new save; and its `summary`, never empty,
  // since the 2026-10-31 audit). Anything else is refused.
  // `always_allow: true` (D-341) approves a held write with the
  // standing pre-approval its ask offers (`hold.always_allow`, "Always
  // allow for this scheduled prompt"): its trigger's later runs make
  // that write without asking. Refused where the ask offers none.
  // `card_plan_ids` (D-433) — the answer is for every line named, as the card
  // showed them: those of `plan_id`'s card still open, in the card's order.
  // Without it, a card's line is answered alone. Sent only for a plan with `hold.card`.
  'chat.plan.approve': RpcMethodSpec<
    { plan_id: string; edited_args?: Record<string, unknown>; always_allow?: boolean; card_plan_ids?: readonly string[] },
    { plan: ChatPlanProposal }
  >;
  'chat.plan.cancel': RpcMethodSpec<
    { plan_id: string; card_plan_ids?: readonly string[] },
    { plan: ChatPlanProposal }
  >;
  'chat.plan.request_revision': RpcMethodSpec<
    import('../chat.js').ChatPlanRevisionRequest,
    import('../chat.js').ChatPlanRevisionResult
  >;
  /** Explicit owner feedback on a completed execution span. The turn is a
   * correlation handle only; the server derives the root and every case key. */
  'chat.execution.feedback': RpcMethodSpec<
    {
      session_id: string;
      turn_id: string;
      kind: import('../execution-case.js').ExecutionCaseFeedbackKind;
      source_plan_id?: string;
    },
    { recorded: boolean }
  >;
  /** Retract one exact owner feedback fact and deterministically recompile the
   * affected closed span. The caller still names no case or feedback row. */
  'chat.execution.feedback.retract': RpcMethodSpec<
    {
      session_id: string;
      turn_id: string;
      kind: import('../execution-case.js').ExecutionCaseFeedbackKind;
      source_plan_id?: string;
    },
    { retracted: boolean }
  >;
  /** Owner-only D-214 compiler/experiment aggregates. Kept `unknown` at the
   * transport boundary because the report is versioned independently and is
   * not a model-facing contract. */
  'chat.execution.diagnostics': RpcMethodSpec<void, unknown>;
  /** D-219 item 2 — WHAT RECUED HAS LEARNED, as the owner sees it.
   *
   *  The arc's asset is a corpus built from what the owner said, and until this
   *  existed they could not see any of it: asked "was that right?", they
   *  answered, a model got a card, and they got nothing they could look at.
   *
   *  ⛔ `flows` is rendered by the SAME function that builds the model-bound
   *  card, so the page cannot drift from the thing it reports on. Owner-only /
   *  local-UI; off MCP through the `chat.execution.` reserved prefix, which is
   *  what keeps an agent from reading (or editing) the owner's precedent. */
  'chat.execution.learned': RpcMethodSpec<
    void,
    {
      cases: import('../execution-case.js').ExecutionCaseLearnedEntry[];
      /** D-335 slice W4 — the browser flows the owner kept from the "Worth remembering?" ask,
       *  newest first. Absent from a server before W. */
      browser_flows?: import('../execution-case.js').ExecutionBrowserFlowEntry[];
    }
  >;
  /** D-335 slice W4 — forget one kept browser flow, permanently. `removed: false` means no such
   *  flow, not an error. Owner-only / local-UI; off MCP through the `chat.execution.` prefix. */
  'chat.execution.browser_flow.forget': RpcMethodSpec<
    { flow_id: string },
    { removed: boolean }
  >;
  /** D-335 slice W4 — a kept browser flow as a recipe, built without a model: the page found among
   *  the open tabs or opened, then one Act on a web page sequence by the steps' selectors, each
   *  typed text a setting. ⛔ DRAFTS, NEVER SAVES: Kitchen opens it for the owner to save, as a
   *  case's draft. `issues` says what to look at first (a step with no selector, a secret to type).
   *  Owner-only / local-UI; off MCP through the `chat.execution.` prefix. */
  'chat.execution.browser_flow.recipe': RpcMethodSpec<
    { flow_id: string },
    {
      ok: boolean;
      recipe?: import('../recipe.js').RecipeDefinition;
      issues: string[];
      /** `unknown_flow` | `invalid_recipe`, absent when `ok`. */
      reason?: string;
    }
  >;
  /** D-402 slice A4 — "Make a recipe" on a request in the owner's chat: what the request did (every
   *  turn of it, D-402 §3.1), compiled into a draft and kept in Kitchen as Recued's (`recued:chat`,
   *  with its notes; slice A3). ⛔ DRAFTS, NEVER SAVES: the owner saves it in Kitchen. `nothing_kept`
   *  when the hour Recued holds a request's plan has passed; `no_actions` for a request whose plan
   *  holds nothing a recipe can repeat (it only listed tabs, say: D-402 slice B compiles reading
   *  too). Owner-only / local-UI; off MCP through the `chat.execution.` prefix.
   *
   *  Slice E4c — in a chat that carries on a run a hand-off stopped (`chat.execution.carry_on`), the
   *  way the chat took is added to that run's recipe as a branch, and the draft is changes to it:
   *  `recipe_id` names it, and Kitchen opens it there (`kitchen_path`). `changes_in_progress` when
   *  Kitchen already holds changes to it. When the way cannot be added, a note says why and the
   *  draft is a recipe of its own. */
  'chat.execution.request_recipe': RpcMethodSpec<
    { session_id: string; turn_id: string },
    | { ok: true; draft_id: string; kitchen_path: string; recipe_id?: string; issues: string[] }
    | { ok: false; reason: 'nothing_kept' | 'no_actions' | 'invalid_recipe' | 'changes_in_progress'; issues: string[] }
  >;
  /** D-402 slice E4b (§6.6) — "Carry on in Chat" from a run a hand-off stopped (`RECIPE_HAND_OFF`):
   *  the chat kept for that run, opened the first time, and the message its composer starts with, for
   *  the owner to send: what stopped the run, in the run's own words, and to go on from that page.
   *  ⛔ SENDS NOTHING: the owner reads the message, can say what to do, and sends it. A second call
   *  for the same run answers the same chat while it exists. `not_found` for a run Recued keeps no
   *  record of; `not_a_hand_off` for a run that did not stop at one. Owner-only / local-UI; off MCP
   *  through the `chat.execution.` prefix. */
  'chat.execution.carry_on': RpcMethodSpec<
    { run_id: string },
    | { ok: true; session_id: string; draft: string }
    | { ok: false; reason: 'not_found' | 'not_a_hand_off'; message: string }
  >;
  /** D-219 item 2 — unlearn one case, permanently.
   *
   *  ⛔ Deleting the materialized row would be a NO-OP THAT LOOKS LIKE A FIX: a
   *  case is a projection re-derived from its sources on the next compile, i.e.
   *  the next governed turn. The server removes the source reports and the
   *  owner verdicts recorded against their roots instead.
   *
   *  `removed: false` means no such case — not an error. `cases_remaining` is
   *  the post-rebuild count, so a caller can see when a shared source report
   *  took a second case with it. */
  'chat.execution.forget': RpcMethodSpec<
    { case_id: string },
    { removed: boolean; cases_remaining: number }
  >;
  /** D-219 item 2b — ask the owner's own model to draft a recipe from a case.
   *
   *  ⛔ **DRAFTS, NEVER SAVES.** The result is an unsaved `RecipeDefinition` the
   *  Kitchen opens for review; saving is `recipe.save` and the owner's decision.
   *  Validating a machine-written recipe is exactly the manual authoring path —
   *  there is no separate blessing for one.
   *
   *  ⛔ **MANUAL ONLY.** Nothing reaches this but an owner pressing a button:
   *  no turn, no schedule, no housekeeping cycle. It is a slow call against
   *  their model quota on their own recorded words, so it is theirs to
   *  initiate — `RECIPE_DRAFT_CONFIRMATION` is what the surface must show
   *  first.
   *
   *  ⚠ `request_aliased: false` means the owner's request could not be safely
   *  aliased and was therefore NOT sent — the draft was made from the tool
   *  shape and their instruction alone, and is likely thinner for it. Owner-only
   *  / local-UI; off MCP through the `chat.execution.` reserved prefix. */
  /** D-219 — record that the owner SAVED a recipe drafted from a case.
   *
   *  ⛔ **THE CALLER ASSERTS NEITHER THE KEY NOR THE HASH.** It supplies a
   *  `case_id`; the server resolves the durable `case_key` off the case row and
   *  hashes the stored recipe itself. Otherwise any paired client could claim an
   *  arbitrary recipe came from an arbitrary case.
   *
   *  ⚠ Written AFTER the save, best effort. `recorded: false` means the case or
   *  the recipe could not be found — a forgotten case, or a save under a
   *  different id — and is not an error: the recipe is what mattered, and the
   *  cost of losing this is an annotation. Owner-only / local-UI; off MCP
   *  through the `chat.execution.` reserved prefix. */
  'chat.execution.authored': RpcMethodSpec<
    { case_id: string; recipe_id: string },
    { recorded: boolean }
  >;
  'chat.execution.draft_recipe': RpcMethodSpec<
    { case_id: string; prompt?: string; previous_recipe?: unknown },
    {
      ok: boolean;
      recipe?: import('../recipe.js').RecipeDefinition;
      /** Validator findings — present on failure, and possibly on success. */
      issues: string[];
      /** `unknown_case` | `no_json` | `invalid_recipe`, absent when `ok`. */
      reason?: string;
      request_aliased?: boolean;
    }
  >;
  'chat.session.set_picker': RpcMethodSpec<
    { session_id: string; picker_state: { current: string } },
    { ok: true }
  >;
  'chat.session.set_model_pref': RpcMethodSpec<
    { session_id: string; model_pref: { current: string; source_id?: string } },
    { ok: true }
  >;

  // ── D-167 chat provider-threading — override lifecycle + global default ──
  //
  // `clear_model_pref` drops a session's explicit per-session override so
  // its effective layer reverts to the per-pair global default.
  // `chat.default_model_pref.get` / `.set` read + write the per-pair global
  // chat-model default as a `source_id` (`slot_1` | `slot_2` | `free_pool`) —
  // NOT per-session; applies to every non-overridden session, resolved to a
  // concrete `{layer, model_hint}` at read time against the live LLM config
  // (D-174 R28 Slice A). `.set` validates the source_id + persists + emits
  // `chat.default_model_pref_changed`. `.get` returns `null` when no default
  // is chosen yet (no provider configured). Per-pair only — no cross-cloud
  // sync (per § Must Hold; D-097 / D-168).
  'chat.session.clear_model_pref': RpcMethodSpec<
    { session_id: string },
    { ok: true }
  >;
  'chat.default_model_pref.get': RpcMethodSpec<
    void,
    { source_id: ChatModelSourceId | null; updated_at: number }
  >;
  'chat.default_model_pref.set': RpcMethodSpec<
    { source_id: string },
    { source_id: ChatModelSourceId; updated_at: number }
  >;

  // Server-scoped rolling-brief enable. ⛔ SERVER-SCOPED, NOT PER-PAIR:
  // `runChatTurn` is keyed on `session_id` and holds no peer identity — turns
  // arrive over MCP and the D-148 P9 inbound channels with no paired client at
  // all — so a per-pair knob has no defined value on exactly the turns where
  // carrying context matters most. The gateway path reads the SAME setting, so
  // an owner cannot turn it "off" and leave it running on the other surface.
  // Read per turn, so a flip applies from the next turn without a restart.
  // Default OFF. Per-pair storage only — no cross-cloud sync (D-097 / D-168).
  'chat.rolling_brief.get': RpcMethodSpec<void, { enabled: boolean }>;
  'chat.rolling_brief.set': RpcMethodSpec<{ enabled: boolean }, { enabled: boolean }>;

  // D-323 — whether chat offers a marketplace pack when nothing installed can
  // do what the owner asked. Server-scoped like the rolling brief, read at each
  // search; ON unless turned off (ruling P7). Off, no catalogue is downloaded.
  /** D-404 slice B1 — which steps under chat answers have landed: a pack or a recipe installed, or a
   *  thing of a type (any type of its name) in Yours. The row under the answer then offers "Ask
   *  again" (ruling P2). Read-only; answered from what the server holds. Owner-only / local-UI. */
  'chat.next_steps.state': RpcMethodSpec<
    { steps: ReadonlyArray<import('../chat-next-steps.js').ChatNextStepRef> },
    { landed: Array<import('../chat-next-steps.js').ChatNextStepRef> }
  >;
  'chat.install_offers.get': RpcMethodSpec<void, { enabled: boolean }>;
  'chat.install_offers.set': RpcMethodSpec<
    { enabled: boolean },
    { enabled: boolean }
  >;
  /** D-405 slice 3 — "Not now" on a hint under a chat answer (ruling P3): the hints set aside, which
   *  come back on their own after `CHAT_HINT_NOT_NOW_DAYS`; set one aside, with what the owner saw; and
   *  bring one back. Owner-only / local-UI: the server stops offering it, in the row and to the model. */
  'chat.hints.list': RpcMethodSpec<void, { not_now: Array<import('../chat-hints.js').ChatHintNotNow> }>;
  'chat.hints.not_now': RpcMethodSpec<{ key: string; label: string }, import('../chat-hints.js').ChatHintNotNow>;
  'chat.hints.restore': RpcMethodSpec<{ key: string }, { restored: boolean }>;
  /** D-405 slice 4 — the Set up page's mail, calendar and files: connected or not (null: the server
   *  cannot know), the same fact the chat's "Connect your mail" reads. Owner-only / local-UI, read-only. */
  'chat.setup.features': RpcMethodSpec<void, { features: Array<import('../chat-fixes.js').ChatSetupFeatureState> }>;

  /** What the assistant is CARRYING about one conversation, and a way to drop
   *  it. ⛔ The brief steers every later turn and was invisible: only the fold
   *  TRAIL reached the transparency stream, never its content. Reading it is
   *  possible only now that it is durable — a Map that dies with the process
   *  cannot be shown. ⚠ It is an INTERPRETATION (10% of constraint entries are
   *  exact substrings of a user message) asserting values at 98.4% accuracy, so
   *  a surface rendering it owes the reader that framing. `clear` is coarse by
   *  design — per-entry editing would leave a brief that is neither the model's
   *  interpretation nor the owner's words. */
  'chat.session.brief.get': RpcMethodSpec<
    { session_id: string },
    { brief: unknown | null }
  >;
  'chat.session.brief.clear': RpcMethodSpec<{ session_id: string }, { ok: true }>;

  // ⛔ `chat.tool_catalog.get` / `.set` (D-137 W2.2, the per-kind chat catalog
  // scope) are RETIRED (2026-10-04): a chat is allowed what its contract grants.
  // See `chat.ts` § D-137 W2.2.

  // ── D-137 W2.3 § A.1.1 + § A.10 — Mary's per-connection MCP tool
  //                                 annotation rpc ────────────
  //
  // Three methods cover the substrate cleanly: `list` for the Settings
  // → Connections summary view (one row per existing annotation),
  // `get` for a specific connection's annotation row (always returns
  // a shape — the empty default when no row exists yet), and `set`
  // which validates + persists + emits the
  // `chat.connection_mcp_annotation_changed` broadcast. Per-pair only
  // — no cross-cloud sync (per § Must Hold; D-097 / D-168).
  'chat.connection_mcp.list': RpcMethodSpec<
    void,
    {
      annotations: ReadonlyArray<{
        connection_name: string;
        topic_tags: ReadonlyArray<string>;
        /** D-228 slice 4 — RETIRED. Always `{}`; kept on the wire for one
         *  release so a cached older webclient renders "nothing classified"
         *  instead of crashing on an absent key. */
        tool_overrides?: Readonly<Record<string, {
          enabled: boolean;
          classification: 'read' | 'write' | 'unknown';
          custom_topic_tags?: ReadonlyArray<string>;
        }>>;
        updated_at: number;
      }>;
    }
  >;
  'chat.connection_mcp.get': RpcMethodSpec<
    { connection_name: string },
    {
      annotation: {
        connection_name: string;
        topic_tags: ReadonlyArray<string>;
        /** D-228 slice 4 — RETIRED. Always `{}`; kept on the wire for one
         *  release so a cached older webclient renders "nothing classified"
         *  instead of crashing on an absent key. */
        tool_overrides?: Readonly<Record<string, {
          enabled: boolean;
          classification: 'read' | 'write' | 'unknown';
          custom_topic_tags?: ReadonlyArray<string>;
        }>>;
        updated_at: number;
      };
    }
  >;
  'chat.connection_mcp.set': RpcMethodSpec<
    {
      connection_name: string;
      topic_tags?: ReadonlyArray<string>;
      tool_overrides?: Record<string, {
        enabled: boolean;
        classification: 'read' | 'write' | 'unknown';
        custom_topic_tags?: ReadonlyArray<string>;
      }>;
    },
    {
      annotation: {
        connection_name: string;
        topic_tags: ReadonlyArray<string>;
        /** D-228 slice 4 — RETIRED. Always `{}`; kept on the wire for one
         *  release so a cached older webclient renders "nothing classified"
         *  instead of crashing on an absent key. */
        tool_overrides?: Readonly<Record<string, {
          enabled: boolean;
          classification: 'read' | 'write' | 'unknown';
          custom_topic_tags?: ReadonlyArray<string>;
        }>>;
        updated_at: number;
      };
    }
  >;

  // ⛔ D-228 slice 5 — `chat.picker.entries` / `chat.picker.refresh` RETIRED with
  // the MCP scope-picker. Neither had a caller in `apps/`, and the surface they
  // fed was dead on BOTH ends: no client rendered it, and `PeerDispatcher` had
  // ZERO implementors, so selecting a peer would have produced an empty catalog.
  // A peer's tools now reach chat as ordinary `recued_op_*` pack operations
  // governed by the contract, so no catalog swap — and no picker — is needed.
  //
  // ⚠ `refresh` was also the ONLY writer of the annotation's `recued_signature`,
  // `tools_list_cache` and `chat_mode`. Those three are now writerless and unread;
  // removing them shrinks `chat.connection_mcp.*` to topic tags alone, which is
  // the natural next slice rather than a rider on this one.

  // ── D-137 P5 follow-on § A.9 — Inbound MCP token registry ──
  //
  // Bob's per-pair inbound token surface. The Settings → MCP Tokens
  // page consumes the full set; the verifier swap-in (replacing the v1
  // `RECUED_MCP_HTTP_TOKEN` env-var path with `verifyBearer`) lands
  // alongside in this slice. Reserved for local-UI only —
  // `chat.inbound_token.` is in `MCP_RESERVED_RPC_PREFIXES` so external
  // MCP agents can never invoke any of these (channel-isolation
  // invariant: a peer must not be able to issue itself a fresh max-
  // grants token, edit grants mid-call, or revoke other peers'
  // tokens).
  //
  // All six handlers persist through `SqliteMcpInboundTokenStore` +
  // emit `chat.inbound_token_changed` on the broadcast bus + emit
  // audit rows from the closed `chat_inbound_token_{issued,grants_-
  // updated,revoked}` set (issuance + revocation are reserve-class +
  // survive retention pruning per `RESERVE_ACTIONS`; grants edit is
  // user-class — settings-style permission breadcrumb).
  //
  // The rpcs accept the wire-untrusted issuance / edit args and route
  // them through `validateMcpInboundTokenInput` (closed 13-code list
  // — `MCP_INBOUND_TOKEN_VALIDATION_ISSUE_CODES`) so every shape error
  // surfaces as `bad_request` (400) with the joined codes; substrate
  // errors (peer_handle conflict per spec § A.9 "one token per peer
  // initially") raise `bad_request` (400) with the
  // `PEER_HANDLE_CONFLICT_PREFIX` message; `not_configured` (501) when
  // the store isn't wired (dbless harness).
  'chat.inbound_token.list': RpcMethodSpec<
    void,
    { tokens: ReadonlyArray<McpInboundTokenRecord> }
  >;
  'chat.inbound_token.get': RpcMethodSpec<
    { token_id: string },
    { token: McpInboundTokenRecord | null }
  >;
  'chat.inbound_token.issue': RpcMethodSpec<
    {
      label: string;
      peer_handle?: string;
      grants: Readonly<Record<string, boolean>>;
      concurrency_tier: McpInboundConcurrencyTier;
      /** ⛔ EXPIRY IS THE CONTRACT'S. The token used to carry `expires_at`
       *  (with `0` as a never-expires sentinel) alongside the contract's
       *  `expiry_at` — two lifetimes for one credential, and which one applied
       *  depended on whether a contract happened to exist. Every token is
       *  contracted now, so the lifetime is set once, here, on the contract the
       *  issuance mints. Required when `standing_closure` is set. */
      contract_limits?: { max_uses?: number; expiry_at?: number };
      /** The owner's standing-approval tick. The operation closure is DERIVED
       *  server-side from the granted Tier-2 recipes and minted onto the
       *  contract; the wire never carries an op list. */
      standing_closure?: boolean;
      chat_mode: {
        offered: boolean;
        session_cap?: { per_day: number; concurrent: number };
      } | null;
      /** D-166 P2 token↔contract binding — optional minted `contract_id` to bind
       *  this token to. Every MCP dispatch authenticated by the issued token then
       *  carries it as `ExecutionSource.contract_id`, so the active contract's
       *  overlay governs the call live AND revoking / expiring / exhausting the
       *  contract collapses the token's authorization to nothing (a live
       *  kill-switch). Opaque here — liveness resolves at dispatch, so an id naming
       *  no contract fails closed (denies) rather than being rejected at issuance.
       *  The validator raises `contract_id_invalid` on a non-string / empty / >256
       *  value. */
      contract_id?: string;
    },
    /** The full `IssuedMcpInboundToken` envelope — `record` carries
     *  every persisted field; `bearer_plaintext` is surfaced exactly
     *  once at issuance so Bob can copy it out-of-band before it falls
     *  out of memory. Every subsequent read of the row only returns
     *  the `bearer_hash`. */
    IssuedMcpInboundToken
  >;
  'chat.inbound_token.update_grants': RpcMethodSpec<
    {
      token_id: string;
      /** D-171 slice 2b — `grants` is OPTIONAL (preserve-on-absent). When
       *  present it replaces the whole per-tool grants map; when absent the
       *  token's grants are left untouched. This lets the Chat-row toggle edit
       *  `chat_mode` WITHOUT echoing a (possibly stale) grants snapshot that
       *  would silently roll back a concurrent per-tool edit — and lets slice
       *  2c's grant checklist edit grants without touching chat-mode. At least
       *  one of `grants` / `chat_mode` must be present. */
      grants?: Readonly<Record<string, boolean>>;
      /** D-171 slice 2b — OPTIONAL `chat_mode` (the Chat row's live toggle).
       *  The token value is unchanged — this edits the live token in place so
       *  connected clients keep working (decision 6). Tri-state:
       *    - **absent**  → preserve the token's current `chat_mode` (slice 2c's
       *      per-tool grant checklist edits grants WITHOUT touching chat-mode);
       *    - **`null`**  → clear chat-mode ("not offered");
       *    - **object**  → set `offered` + an optional `session_cap`.
       *  Validated server-side by `validateInboundTokenChatModeUpdate` (the
       *  shared closed-list chat_mode issue codes). */
      chat_mode?: {
        offered: boolean;
        session_cap?: { per_day: number; concurrent: number };
      } | null;
    },
    { token: McpInboundTokenRecord }
  >;
  // D-171 slice 3 — rebind an EXISTING token's `contract_id` in place (no
  // re-issue; the token value is unchanged so connected clients keep working,
  // decision 6). No page calls it since D-327: the retired door panel used it
  // to move its key onto a freshly minted limits contract, and an agreement's
  // limits are now edited in place (`collection.contract.setLimits`). It
  // refuses `null`, and refuses moving a key onto or off an agreement that is
  // its key's whole authority. The bound
  // contract's revoke / expiry / exhaustion is the live kill-switch (the MCP
  // transport resolves liveness per request → collapses the token's authorization
  // to nothing). Reserved local-UI only via the `chat.inbound_token.` prefix.
  'chat.inbound_token.update_contract': RpcMethodSpec<
    {
      token_id: string;
      /** The minted `contract_id` to bind, or `null` to unbind (remove the
       *  cap/expiry envelope). A non-empty string ≤256 chars; opaque here —
       *  liveness resolves at dispatch, so an id naming no contract fails
       *  closed (denies) rather than being rejected at rebind time. */
      contract_id: string | null;
    },
    { token: McpInboundTokenRecord }
  >;
  'chat.inbound_token.revoke': RpcMethodSpec<
    { token_id: string },
    /** `revoked` reflects whether this call mutated the row; idempotent
     *  re-revocation returns `false` + the prior `revoked_at`. The
     *  full record is included so the Settings page can re-render
     *  without a follow-up `get`. */
    { revoked: boolean; token: McpInboundTokenRecord }
  >;
  'chat.inbound_token.delete': RpcMethodSpec<
    { token_id: string },
    { deleted: boolean }
  >;
  // D-171 slice 2c — the live self tool catalog the Permissions → MCP door
  // per-tool grant checklist renders. A read over the orchestrator's
  // `InternalToolRegistry.list()` (Tier 1 + 2 + 3 self tools), surfaced as
  // the canonical `ToolEntry[]` so the webclient's `buildChatInboundTokenDetailModel`
  // can group it by ingredient kind + diff it against the token's grants. The
  // grant keys lower onto the same names the inbound MCP dispatch gate
  // authorises against (`isMcpInboundTokenToolAuthorized`). Reads through the
  // `chat.inbound_token.` reserved prefix → external MCP agents can never
  // enumerate the owner's full tool surface. `not_configured` (501) when the
  // catalog provider isn't wired (dbless harness) — same posture as the rest
  // of the family's store-unwired path.
  //
  // Paged on request (`./list-page.ts`). About 12 tools per installed pack, so
  // this is the largest install-proportional list: 12.71 MB at 1,051 packs
  // before `arg_schema` was projected out. A request without `limit` or
  // `cursor` still gets the whole catalog in one answer.
  'chat.inbound_token.tool_catalog': RpcMethodSpec<
    ListPageRequest | void,
    { catalog: ReadonlyArray<ToolCatalogEntryView> } & ListPageFields
  >;

  // ── D-148 W3.FU "exposure rpc" — Per-path Exposure state mutators ──
  //
  // The three wire entries that let the webclient page-shell drive the
  // server's `ExposureStateMachine` (substrate landed in W3.5 + W3.9 +
  // W3.10; signing wired in FU6). Every mutation runs the substrate's
  // closed-list validators (DDNS gate, `/ws` lockout phrase, public-MCP
  // acknowledgement) + emits a HIGH_ASSURANCE_AUDIT_KINDS row signed
  // with `server_identity_key` + broadcasts `exposure_changed` to every
  // paired client.
  //
  // The substrate `ExposureMutationResult` is a tagged union of
  // `{ ok: true; state }` and `{ ok: false; error: NetworkErrorCode; ... }`.
  // The wire response normalises the success branch to the post-state
  // (so the caller can rehydrate the Exposure surface without a
  // follow-up read); the error branch flows through `RpcError` so the
  // dispatcher returns the substrate's stable code + the `/ws` lockout
  // gate's `required_phrase` / `active_clients` hints land in
  // `RpcError.message` for the modal renderer to parse.
  //
  // Reserved for local-UI only — `exposure.*` is in
  // `MCP_RESERVED_RPC_PREFIXES` so the MCP-channel agents cannot drive
  // the toggle grid (channel-isolation invariant).
  'exposure.apply_preset': RpcMethodSpec<
    {
      preset: ExposurePreset;
      lockout_confirmation_phrase?: string;
      reason?: string;
    },
    {
      state: ExposureState;
      /** D-148 spec § A.6.6 — number of WS clients drained when this
       *  mutation landed `/ws` in `{ lan: false, public: false }`. 0
       *  when the mutation didn't trigger the lockout drain. Echoed
       *  from the server so the renderer doesn't have to count
       *  itself. */
      clients_disconnected: number;
    }
  >;
  'exposure.set_path_resolution': RpcMethodSpec<
    {
      path: PathRole;
      resolution: PathResolution;
      lockout_confirmation_phrase?: string;
      reason?: string;
    },
    {
      state: ExposureState;
      clients_disconnected: number;
    }
  >;
  'exposure.set_public_mcp_acknowledgement': RpcMethodSpec<
    {
      acknowledge: boolean;
      free_text_confirmation?: string;
      reason?: string;
    },
    {
      state: ExposureState;
      /** Always 0 on this path — public-MCP ack changes never project
       *  `/ws` off. Shape parity with the other two methods so the
       *  client can render the same `clients_disconnected` field
       *  uniformly. */
      clients_disconnected: number;
    }
  >;
  // R26.2 Delta 1 — the read counterpart to the three mutators. The
  // Settings → Server → Exposure grid hydrates its initial state from
  // this on cold load (there is no `state.snapshot` projection wired for
  // exposure, and the `exposure_changed` broadcast only fires on a
  // transition — boot `reapply()` is audit-only, so a freshly-loaded
  // panel would otherwise have nothing to render). Pure read: no audit
  // row, no broadcast. Local-UI only — covered by the `exposure.` prefix
  // in `MCP_RESERVED_RPC_PREFIXES`. Requires a paired caller for parity
  // with the mutators (the surface is operator-only).
  'exposure.get': RpcMethodSpec<
    void,
    {
      state: ExposureState;
      /** R26.2 Delta 2 — the server-global apex (`GET /`) serving mode,
       *  read alongside the grid so the Exposure panel hydrates both in one
       *  call. The picker gates `serve_reception`/`serve_webclient` against
       *  the grid's per-path public bits + the bundle availability. */
      apex_mode: RootApexMode;
      /** Whether the server has an address people outside can use (a
       *  configured `RECUED_PUBLIC_BASE_URL`, or a verified name with a
       *  certificate on the Hostnames screen): the grid refuses every Public
       *  choice while this is false. The answer the server's own gate uses.
       *  Absent from servers before 2026-10-10, whose gate always refused. */
      has_public_address?: boolean;
    }
  >;
  /** R26.2 Delta 2 — set the apex (`GET /`) serving mode. Cross-validated
   *  against the live exposure resolution: `serve_reception` requires
   *  `/reception` public (else `apex_reception_not_public`), `serve_webclient`
   *  requires the embedded bundle served (else `apex_webclient_unavailable`,
   *  pending Delta 3); an unknown mode is `apex_mode_unknown`. Hot — the root
   *  handler re-reads it per request, no restart. Local-UI only (the
   *  `exposure.` prefix is MCP-reserved). */
  'exposure.set_apex': RpcMethodSpec<
    { apex_mode: RootApexMode },
    { apex_mode: RootApexMode }
  >;

  // D-148 follow-up #4 — BYO cert upload rpc surface for the
  // Settings → Server → TLS Certificates page (W3.8). Wires the W3.6
  // `TLSDomainStore` substrate over the wire. Three methods, mirroring
  // the spec § A.6.3 interface — `upload` + `remove` + `list`. SNI
  // `lookup` stays internal to the public listener (per-handshake,
  // synchronous, never crosses the wire).
  //
  // Reserved for local-UI only — `tls_domain.*` is in
  // `MCP_RESERVED_RPC_PREFIXES`. External AI agents must never drive a
  // cert upload / replace / remove. Channel-isolation invariant.
  //
  // Errors: the upload path surfaces the W3.6 `TLSDomainUploadIssue`
  // closed list (`tls_san_mismatch` / `tls_key_pair_mismatch` /
  // `tls_chain_invalid` / `tls_cert_expired_at_upload`) via the
  // `NetworkErrorCode` taxonomy. `RpcError.details` carries the
  // structured issue array so the upload form can surface each
  // issue's inline copy without parsing the message.
  'tls_domain.upload': RpcMethodSpec<
    {
      domain: string;
      cert_pem: string;
      private_key_pem: string;
      chain_pem?: string;
      source: TLSDomainCertSource;
    },
    TLSDomainUploadResult
  >;
  'tls_domain.remove': RpcMethodSpec<
    { domain: string },
    {
      /** True iff a row was deleted. False when the domain didn't exist
       *  (the substrate is idempotent — delete-missing is a no-op).
       *  Surfaces in the UI so a "removed" toast doesn't fire on a
       *  stale row. */
      removed: boolean;
    }
  >;
  'tls_domain.list': RpcMethodSpec<
    Record<string, never>,
    {
      entries: ReadonlyArray<TLSDomainCertListEntry>;
    }
  >;

  // D-148 follow-up #5 — Pro auto-managed `<handle>.recued.net` unbind
  // rpc. Tears down the DDNS subdomain at the cloud helper + removes the
  // auto-managed cert from `SqliteTlsDomainStore` in one transaction.
  // Emits a high-assurance signed `pro_acme_unbound` audit row.
  //
  // Reserved for local-UI only — `pro_acme.` is in
  // `MCP_RESERVED_RPC_PREFIXES`. External AI agents must never drive a
  // handle release; the DDNS subdomain release IS a destructive
  // operator-only action that affects every paired client's
  // server-address pin.
  //
  // Errors: `pro_acme_not_found` (domain doesn't exist OR isn't
  // `pro_acme`-sourced — idempotent retries surface this on the second
  // call), `pro_acme_ddns_release_failed` (cloud-side release failed
  // transient — cert stays in place; user can retry).
  'pro_acme.unbind': RpcMethodSpec<
    { domain: string; reason?: string },
    {
      /** True iff a row was deleted. False when the second-call
       *  idempotent retry observed the row already absent (the first
       *  call completed the teardown). */
      released: boolean;
      /** Canonical lowercase + trimmed domain the substrate operated
       *  against (mirrors `tls_domain.remove`'s W3.6 P2 fold). */
      domain: string;
      /** Handle stem the cloud DDNS release was issued against —
       *  `alice.recued.net` → `alice`. Carried in the response so the
       *  renderer can refer to the released handle without re-parsing. */
      handle: string;
    }
  >;

  // ── reception.* — D-149 P3 § A.3 — Public Reception registry ────
  //
  // Reserved admin-only rpc methods over Reception's local stores
  // table. Substrate-side every mutation emits a D-120 high-assurance
  // signed audit row per § N.3 (mirrors `pro_acme.unbind`'s posture);
  // every read + mutation goes through the same `RECEPTION_RPC_METHODS`
  // closed list. Reserved for local-UI only — `reception.` is added to
  // `MCP_RESERVED_RPC_PREFIXES` so external AI agents cannot drive
  // endpoint creation / token rotation / emergency disable through the
  // MCP channel (mirrors `chat.inbound_token.` + `tls_domain.` posture).
  //
  // Channel isolation rationale: a public-facing reception endpoint
  // exposes the user's data to anonymous visitors; an MCP-channel
  // mutation would be catastrophic (e.g., a compromised AI agent could
  // create an endpoint exposing every commitment + then revoke the
  // user's review path). Reserved-prefix gate keeps the AI agent on
  // its assigned channel.
  'reception.endpoints.list': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointsListFilter | void,
    import('../reception-registry.js').ReceptionEndpointsListResult
  >;
  'reception.endpoint.preview_draft': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointPreviewInput,
    import('../reception-registry.js').ReceptionEndpointPreviewResult
  >;
  'reception.endpoint.create': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointCreateInput,
    import('../reception-registry.js').ReceptionEndpointCreateResult
  >;
  'reception.endpoint.rotate_token': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointRotateInput,
    import('../reception-registry.js').ReceptionEndpointRotateResult
  >;
  'reception.endpoint.enable': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointMutationInput,
    { ok: true }
  >;
  'reception.endpoint.disable': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointMutationInput,
    { ok: true }
  >;
  'reception.endpoint.revoke': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointRevokeInput,
    { ok: true }
  >;
  'reception.endpoint.extend': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointExtendInput,
    { ok: true }
  >;
  'reception.booking_cover.review': RpcMethodSpec<import('../booking-cover.js').BookingCoverScope, import('../booking-cover.js').BookingCoverReview>;
  'reception.booking_cover.apply': RpcMethodSpec<import('../booking-cover.js').BookingCoverApplyRequest, import('../booking-cover.js').BookingCoverApplyResult>;
  'reception.endpoint.set_calendar_check': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointSetCalendarCheckInput,
    { ok: true }
  >;
  'reception.endpoint.set_intake_details': RpcMethodSpec<import('../intake-details.js').IntakeDetailsSetting, { ok: true }>;
  'reception.endpoint.access_log': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEndpointAccessLogInput,
    import('../reception-registry.js').ReceptionEndpointAccessLogResult
  >;
  'reception.intake_recipe_pair.get': RpcMethodSpec<
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairGetInput,
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairGetResult
  >;
  'reception.intake_recipe_pair.bind': RpcMethodSpec<
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairBindInput,
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairBindResult
  >;
  'reception.intake_recipe_pair.configure': RpcMethodSpec<
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairConfigureInput,
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairConfigureResult
  >;
  'reception.intake_recipe_pair.clear': RpcMethodSpec<
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairClearInput,
    import('../reception-intake-recipe-pair.js').ReceptionIntakeRecipePairClearResult
  >;
  // D-210 step 2a — the reception RECORD's read surface. Redacted by construction: no
  // visitor values and no ciphertext to recover them from (D-149 § N.6 / D-173 I-3).
  'reception.record.list': RpcMethodSpec<
    import('../reception-record.js').ReceptionRecordListInput | void,
    import('../reception-record.js').ReceptionRecordListResult
  >;
  // D-149 § N.6 "Open submission detail" — ONE record, opened on the server for the paired
  // owner: what the visitor answered, in the form's own labels. Off MCP by the reserved prefix.
  'reception.record.open': RpcMethodSpec<
    import('../reception-record.js').ReceptionRecordOpenInput,
    import('../reception-record.js').ReceptionRecordOpenResult
  >;
  'reception.approval.targets': RpcMethodSpec<void, import('../approval-workflow.js').ApprovalWorkflowTargetsResult>;
  'reception.signoff.quotes': RpcMethodSpec<void, import('../quote-signoff.js').QuoteSignoffQuotesResult>;
  'reception.signoff.resume': RpcMethodSpec<import('../quote-signoff.js').QuoteSignoffCancelInput, import('../quote-signoff.js').QuoteSignoffResumeResult>;
  'reception.signoff.link.check': RpcMethodSpec<import('../quote-signoff.js').CustomerRequestLinkCheckInput, import('../quote-signoff.js').CustomerRequestLinkCheckResult>;
  'reception.signoff.completion.resume': RpcMethodSpec<import('../quote-completion.js').QuoteCompletionCancelInput, import('../quote-completion.js').QuoteCompletionResumeResult>;
  'reception.signoff.prepare': RpcMethodSpec<import('../quote-signoff.js').QuoteSignoffPrepareInput,
    import('../quote-signoff.js').QuoteSignoffPrepareResult>;
  'reception.signoff.prepare_addition': RpcMethodSpec<import('../quote-signoff.js').QuoteSignoffAdditionPrepareInput,
    import('../quote-signoff.js').QuoteSignoffPrepareResult>;
  'reception.signoff.publish': RpcMethodSpec<import('../quote-signoff.js').QuoteSignoffPublishInput,
    import('../quote-signoff.js').QuoteSignoffPublishResult>;
  'reception.signoff.list': RpcMethodSpec<import('../quote-signoff.js').QuoteSignoffListInput | void,
    import('../quote-signoff.js').QuoteSignoffListResult>;
  'reception.jobs.receivables': RpcMethodSpec<import('../customer-receivables-aging.js').CustomerReceivablesAgingInput | void,import('../customer-receivables-aging.js').CustomerReceivablesAging>;
  'reception.jobs.timeline': RpcMethodSpec<import('../customer-job-timeline.js').CustomerJobTimelineInput,import('../customer-job-timeline.js').CustomerJobTimeline>;
  'reception.jobs.closeout.get': RpcMethodSpec<import('../customer-job-closeout.js').CustomerJobCloseoutInput,import('../customer-job-closeout.js').CustomerJobCloseoutReport>;
  'reception.jobs.archive': RpcMethodSpec<import('../customer-job-closeout.js').CustomerJobArchiveInput,import('../customer-job-closeout.js').CustomerJobArchiveRecord>;
  'reception.jobs.restore': RpcMethodSpec<import('../customer-job-closeout.js').CustomerJobRestoreInput,import('../customer-job-closeout.js').CustomerJobArchiveRecord>;
  'reception.jobs.list': RpcMethodSpec<import('../customer-jobs.js').CustomerJobsListInput | void,
    import('../customer-jobs.js').CustomerJobsListResult>;
  'reception.jobs.project.start': RpcMethodSpec<import('../customer-jobs.js').CustomerJobProjectStartRequest, ProjectCopyResult>;
  'reception.intake_replies.list': RpcMethodSpec<import('../intake-reply-deadline.js').IntakeReplyListRequest, import('../intake-reply-deadline.js').IntakeReplyPage>;
  'reception.intake_replies.read': RpcMethodSpec<{ submission_id: string }, import('../intake-reply-deadline.js').IntakeReplySummary>;
  'reception.intake_replies.settings': RpcMethodSpec<{ endpoint_id: string }, import('../intake-reply-deadline.js').IntakeReplySettings>;
  'reception.intake_replies.change': RpcMethodSpec<import('../intake-reply-deadline.js').IntakeReplyChange, import('../intake-reply-deadline.js').IntakeReplyChangeResult>;
  'reception.jobs.purchase.list': RpcMethodSpec<import('../purchase-request.js').PurchaseRequestRead, import('../purchase-request.js').PurchaseRequestPage>;
  'reception.jobs.purchase.change': RpcMethodSpec<import('../purchase-request.js').PurchaseRequestChange, import('../purchase-request.js').PurchaseRequestChangeResult>;
  'reception.jobs.purchase.comparisons.list': RpcMethodSpec<import('../purchase-request.js').PurchaseComparisonRead, import('../purchase-request.js').PurchaseComparisonPage>;
  'reception.jobs.purchase.comparisons.change': RpcMethodSpec<import('../purchase-request.js').PurchaseComparisonChange, import('../purchase-request.js').PurchaseComparisonChangeResult>;
  'reception.jobs.balance.preview': RpcMethodSpec<import('../customer-jobs.js').CustomerJobBalanceRequest, import('../customer-jobs.js').CustomerJobBalancePreview>;
  'reception.jobs.balance.issue': RpcMethodSpec<import('../customer-jobs.js').CustomerJobBalanceIssue, import('../customer-jobs.js').CustomerJobBalanceIssued>;
  'reception.accounts.list': RpcMethodSpec<import('../customer-account-statements.js').CustomerAccountsListInput | void, import('../customer-account-statements.js').CustomerAccountsListResult>;
  'reception.accounts.get': RpcMethodSpec<import('../customer-account-statements.js').CustomerAccountInput, import('../customer-account-statements.js').CustomerAccount>;
  'reception.accounts.work': RpcMethodSpec<import('../customer-account-statements.js').CustomerAccountInput, import('../customer-account-work.js').CustomerAccountWork>;
  'reception.accounts.save': RpcMethodSpec<import('../customer-account-statements.js').CustomerAccountSaveInput, import('../customer-account-statements.js').CustomerAccount>;
  'reception.accounts.contact.get': RpcMethodSpec<import('../customer-account-statements.js').CustomerAccountInput,import('../customer-account-contact-defaults.js').CustomerAccountContactDefaultsRecord>;
  'reception.accounts.contact.set': RpcMethodSpec<import('../customer-account-contact-defaults.js').CustomerAccountContactDefaultsSetInput,import('../customer-account-contact-defaults.js').CustomerAccountContactDefaultsRecord>;
  'reception.accounts.statement': RpcMethodSpec<import('../customer-account-statements.js').CustomerAccountInput, import('../customer-account-statements.js').CustomerAccountStatement>;
  'reception.accounts.statement.draft': RpcMethodSpec<import('../customer-account-statements.js').CustomerAccountStatementDraftInput, import('../customer-account-statements.js').CustomerAccountStatementDraftResult>;
  'reception.accounts.payment.reminders.get': RpcMethodSpec<import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminderInput,import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminder>;
  'reception.accounts.payment.reminders.set': RpcMethodSpec<import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminderSetInput,import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminder>;
  'reception.accounts.payment.reminders.list': RpcMethodSpec<import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminderListInput,import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminderListResult>;
  'reception.accounts.payment.reminders.draft': RpcMethodSpec<import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminderDraftInput,import('../customer-account-payment-reminders.js').CustomerAccountPaymentReminderDraftResult>;
  'reception.accounts.payment.correction.prepare': RpcMethodSpec<import('../customer-account-payment-corrections.js').CustomerAccountPaymentCorrectionPrepareInput,import('../customer-account-payment-corrections.js').CustomerAccountPaymentCorrectionPreview>;
  'reception.accounts.payment.correction.history': RpcMethodSpec<import('../customer-account-payment-corrections.js').CustomerAccountPaymentCorrectionHistoryInput,import('../customer-account-payment-corrections.js').CustomerAccountPaymentCorrectionHistory>;
  'reception.accounts.payment.prepare': RpcMethodSpec<import('../customer-account-payments.js').CustomerAccountPaymentPrepareInput,import('../customer-account-payments.js').CustomerAccountPaymentPreview>;
  'reception.accounts.payment.history': RpcMethodSpec<import('../customer-account-payments.js').CustomerAccountPaymentHistoryInput,import('../customer-account-payments.js').CustomerAccountPaymentHistory>;
  'reception.accounts.payment.receipt': RpcMethodSpec<import('../customer-account-payments.js').CustomerAccountPaymentReceiptInput,import('../customer-account-payments.js').CustomerAccountPaymentReceipt>;
  'reception.accounts.payment.receipt.draft': RpcMethodSpec<import('../customer-account-payments.js').CustomerAccountPaymentReceiptDraftInput,import('../customer-account-payments.js').CustomerAccountPaymentReceiptDraftResult>;
  'reception.jobs.payment.statement': RpcMethodSpec<import('../customer-job-payment-statements.js').CustomerJobPaymentStatementInput, import('../customer-job-payment-statements.js').CustomerJobPaymentStatement>;
  'reception.jobs.payment.statement.draft': RpcMethodSpec<import('../customer-job-payment-statements.js').CustomerJobPaymentStatementDraftInput, import('../customer-job-payment-statements.js').CustomerJobPaymentStatementDraftResult>;

  'reception.signoff.cancel': RpcMethodSpec<import('../quote-signoff.js').QuoteSignoffCancelInput,
    import('../quote-signoff.js').QuoteSignoffSummary>;
  'reception.signoff.completion.prepare': RpcMethodSpec<import('../quote-completion.js').QuoteCompletionPrepareInput, import('../quote-completion.js').QuoteCompletionPrepareResult>;
  'reception.signoff.completion.publish': RpcMethodSpec<import('../quote-completion.js').QuoteCompletionPublishInput, import('../quote-completion.js').QuoteCompletionPublishResult>;
  'reception.signoff.completion.list': RpcMethodSpec<import('../quote-completion.js').QuoteCompletionListInput | void, import('../quote-completion.js').QuoteCompletionListResult>;
  'reception.signoff.completion.cancel': RpcMethodSpec<import('../quote-completion.js').QuoteCompletionCancelInput, import('../quote-completion.js').QuoteCompletionSummary>;
  'reception.signoff.payment.history': RpcMethodSpec<import('../customer-payment-receipts.js').CustomerPaymentHistoryInput, import('../customer-payment-receipts.js').CustomerPaymentHistory>;
  'reception.signoff.payment.receipt': RpcMethodSpec<import('../customer-payment-receipts.js').CustomerPaymentReceiptInput, import('../customer-payment-receipts.js').CustomerPaymentReceipt>;
  'reception.signoff.payment.receipt.draft': RpcMethodSpec<import('../customer-payment-receipts.js').CustomerPaymentReceiptDraftInput, import('../customer-payment-receipts.js').CustomerPaymentReceiptDraftResult>;
  'reception.signoff.invoice.credit.correction.prepare': RpcMethodSpec<import('../customer-credit-corrections.js').CustomerCreditCorrectionPrepareInput,import('../customer-credit-corrections.js').CustomerCreditCorrectionPreview>;
  'reception.signoff.invoice.credit.correction.history': RpcMethodSpec<import('../customer-credit-corrections.js').CustomerCreditCorrectionHistoryInput,import('../customer-credit-corrections.js').CustomerCreditCorrectionHistory>;
  'reception.signoff.refund.prepare': RpcMethodSpec<import('../customer-refunds.js').CustomerRefundPrepareInput,import('../customer-refunds.js').CustomerRefundPreview>;
  'reception.signoff.refund.correction.prepare': RpcMethodSpec<import('../customer-refund-corrections.js').CustomerRefundCorrectionPrepareInput,import('../customer-refund-corrections.js').CustomerRefundCorrectionPreview>;
  'reception.signoff.refund.correction.history': RpcMethodSpec<import('../customer-refund-corrections.js').CustomerRefundCorrectionHistoryInput,import('../customer-refund-corrections.js').CustomerRefundCorrectionHistory>;
  'reception.signoff.refund.history': RpcMethodSpec<import('../customer-refunds.js').CustomerRefundHistoryInput,import('../customer-refunds.js').CustomerRefundHistory>;
  'reception.signoff.refund.copy': RpcMethodSpec<import('../customer-refunds.js').CustomerRefundCopyInput,import('../customer-refunds.js').CustomerRefundDocument>;
  'reception.signoff.refund.receipt.draft': RpcMethodSpec<import('../customer-refunds.js').CustomerRefundDraftInput,import('../customer-refunds.js').CustomerRefundDraftResult>;
  'reception.signoff.invoice.credit.prepare': RpcMethodSpec<import('../customer-invoice-credits.js').CustomerInvoiceCreditPrepareInput,import('../customer-invoice-credits.js').CustomerInvoiceCreditPreview>;
  'reception.signoff.invoice.credit.history': RpcMethodSpec<import('../customer-invoice-credits.js').CustomerInvoiceCreditHistoryInput,import('../customer-invoice-credits.js').CustomerInvoiceCreditHistory>;
  'reception.signoff.invoice.credit.copy': RpcMethodSpec<import('../customer-invoice-credits.js').CustomerInvoiceCreditCopyInput,import('../customer-invoice-credits.js').CustomerInvoiceCreditCopy>;
  'reception.signoff.payment.correction.prepare': RpcMethodSpec<import('../customer-payment-corrections.js').CustomerPaymentCorrectionPrepareInput,import('../customer-payment-corrections.js').CustomerPaymentCorrectionPreview>;
  'reception.signoff.payment.correction.history': RpcMethodSpec<import('../customer-payment-corrections.js').CustomerPaymentCorrectionHistoryInput,import('../customer-payment-corrections.js').CustomerPaymentCorrectionHistory>;
  'reception.signoff.payment.reminders.get': RpcMethodSpec<import('../quote-payment-reminders.js').QuotePaymentReminderGetInput, import('../quote-payment-reminders.js').QuotePaymentReminder>;
  'reception.signoff.completion.reminders.get': RpcMethodSpec<import('../quote-completion-reminders.js').QuoteCompletionReminderGetInput, import('../quote-completion-reminders.js').QuoteCompletionReminder>;
  'reception.signoff.payment.reminders.set': RpcMethodSpec<import('../quote-payment-reminders.js').QuotePaymentReminderSetInput, import('../quote-payment-reminders.js').QuotePaymentReminder>;
  'reception.signoff.completion.reminders.set': RpcMethodSpec<import('../quote-completion-reminders.js').QuoteCompletionReminderSetInput, import('../quote-completion-reminders.js').QuoteCompletionReminder>;
  'reception.signoff.payment.reminders.list': RpcMethodSpec<import('../quote-payment-reminders.js').QuotePaymentReminderListInput | void, import('../quote-payment-reminders.js').QuotePaymentReminderListResult>;
  'reception.signoff.completion.reminders.list': RpcMethodSpec<import('../quote-completion-reminders.js').QuoteCompletionReminderListInput | void, import('../quote-completion-reminders.js').QuoteCompletionReminderListResult>;
  'reception.signoff.payment.reminders.draft': RpcMethodSpec<import('../quote-payment-reminders.js').QuotePaymentReminderDraftInput, import('../quote-payment-reminders.js').QuotePaymentReminderDraftResult>;
  'reception.signoff.completion.reminders.draft': RpcMethodSpec<import('../quote-completion-reminders.js').QuoteCompletionReminderDraftInput, import('../quote-completion-reminders.js').QuoteCompletionReminderDraftResult>;
  'reception.signoff.receipt': RpcMethodSpec<import('../quote-signoff.js').QuoteSignoffReceiptInput,
    import('../quote-signoff.js').QuoteSignoffReceipt>;
  'reception.signoff.reminders.get': RpcMethodSpec<import('../quote-signoff-reminders.js').QuoteSignoffReminderGetInput,
    import('../quote-signoff-reminders.js').QuoteSignoffReminder>;
  'reception.signoff.reminders.set': RpcMethodSpec<import('../quote-signoff-reminders.js').QuoteSignoffReminderSetInput,
    import('../quote-signoff-reminders.js').QuoteSignoffReminder>;
  'reception.signoff.reminders.list': RpcMethodSpec<import('../quote-signoff-reminders.js').QuoteSignoffReminderListInput | void,
    import('../quote-signoff-reminders.js').QuoteSignoffReminderListResult>;
  'reception.signoff.reminders.draft': RpcMethodSpec<import('../quote-signoff-reminders.js').QuoteSignoffReminderDraftInput,
    import('../quote-signoff-reminders.js').QuoteSignoffReminderDraftResult>;
  // D-210 Appendix B — mint an on-the-go reschedule link for one booking.
  'reception.manage.mint': RpcMethodSpec<
    import('../reception-manage.js').ReceptionManageMintInput,
    import('../reception-manage.js').ReceptionManageMintResult
  >;
  // D-240 § D11 — revoke ONE submitter's viewback link. Per-RECORD, because
  // `reception.endpoint.rotate_token` is per-ENDPOINT and would cut off every
  // submitter at once.
  'reception.lookup.revoke': RpcMethodSpec<
    import('../reception-lookup-revoke.js').ReceptionLookupRevokeInput,
    import('../reception-lookup-revoke.js').ReceptionLookupRevokeResult
  >;
  'reception.calendar_busy.state': RpcMethodSpec<void, import('../calendar-busy-share.js').CalendarBusyShareState>;
  'reception.calendar_busy.preview': RpcMethodSpec<import('../calendar-busy-share.js').CalendarBusyShareSelection, import('../calendar-busy-share.js').CalendarBusySharePreview>;
  'reception.calendar_busy.create': RpcMethodSpec<import('../calendar-busy-share.js').CalendarBusyShareCreate, import('../calendar-busy-share.js').CalendarBusyShareIssued>;
  'reception.calendar_busy.link': RpcMethodSpec<{ link_id: string }, import('../calendar-busy-share.js').CalendarBusyShareIssued>;
  'reception.calendar_busy.revoke': RpcMethodSpec<{ link_id: string }, { revoked: true }>;
  'reception.availability_poll.get': RpcMethodSpec<{ poll_id: string }, import('../availability-poll.js').AvailabilityPoll>;
  'reception.availability_poll.list': RpcMethodSpec<{ cursor?: string } | void, import('../availability-poll.js').AvailabilityPollList>;
  'reception.availability_poll.create': RpcMethodSpec<import('../availability-poll.js').AvailabilityPollCreateInput, import('../availability-poll.js').AvailabilityPoll>;
  'reception.availability_poll.link': RpcMethodSpec<{ poll_id: string; invite_id: string }, { share_url_once: string; link_version: number }>;
  'reception.availability_poll.close': RpcMethodSpec<{ poll_id: string }, import('../availability-poll.js').AvailabilityPoll>;
  'reception.availability_poll.choose': RpcMethodSpec<import('../availability-poll.js').AvailabilityPollChooseInput, import('../availability-poll.js').AvailabilityPollEventDraft>;
  'reception.availability_poll.draft': RpcMethodSpec<{ poll_id: string }, import('../availability-poll.js').AvailabilityPollEventDraft>;
  'reception.availability_poll.reschedule': RpcMethodSpec<import('../availability-poll.js').AvailabilityPollRescheduleInput, import('../availability-poll.js').AvailabilityPoll>;
  'reception.session_signup.events': RpcMethodSpec<{ slug?: string; offset?: number } | void, import('../session-signup.js').SessionSignupEvents>;
  'reception.session_signup.list': RpcMethodSpec<{ cursor?: string } | void, import('../session-signup.js').SessionSignupList>;
  'reception.session_signup.get': RpcMethodSpec<{ signup_id: string }, import('../session-signup.js').SessionSignupRoster>;
  'reception.session_signup.create': RpcMethodSpec<import('../session-signup.js').SessionSignupCreateInput, import('../session-signup.js').SessionSignupRoster>;
  'reception.session_signup.release': RpcMethodSpec<{ signup_id: string; reservation_id: string }, import('../session-signup.js').SessionSignupRoster>;
  'reception.session_signup.move': RpcMethodSpec<import('../session-signup.js').SessionSignupMoveInput, import('../session-signup.js').SessionSignupMoveResult>;
  'reception.session_signup.set_attendance': RpcMethodSpec<import('../session-signup.js').SessionSignupAttendanceInput, import('../session-signup.js').SessionSignupRoster>;
  'reception.session_signup.offer_next': RpcMethodSpec<{ signup_id: string; waitlist_id: string }, import('../session-signup.js').SessionSignupRoster>;
  'reception.session_signup.close': RpcMethodSpec<{ signup_id: string }, import('../session-signup.js').SessionSignupRoster>;
  'reception.session_signup.pages': RpcMethodSpec<import('../session-signup.js').SessionSignupPagesInput, import('../session-signup.js').SessionSignupPagesResult>;
  'reception.booking_waitlist.get': RpcMethodSpec<{ endpoint_id: string; date?: string }, import('../booking-waitlist.js').BookingWaitlistView>;
  'reception.booking_waitlist.set_enabled': RpcMethodSpec<{ endpoint_id: string; enabled: boolean }, { ok: true }>;
  'reception.booking_waitlist.offer': RpcMethodSpec<
    { endpoint_id: string; waitlist_id: string; start_at: number; duration_minutes: number },
    import('../booking-waitlist.js').BookingWaitlistOffer
  >;
  'reception.booking_waitlist.draft_email': RpcMethodSpec<
    { endpoint_id: string; waitlist_id: string; sender_mail_instance: string },
    import('../mail-drafts.js').MailDraftCreateRequest
  >;
  'reception.form_correction.list': RpcMethodSpec<import('../form-response-correction.js').FormCorrectionListRequest, import('../form-response-correction.js').FormCorrectionList>;
  'reception.document_upload.get': RpcMethodSpec<import('../document-upload-request.js').DocumentUploadTarget, import('../document-upload-request.js').DocumentUploadView>;
  'reception.document_upload.expiring': RpcMethodSpec<import('../document-upload-request.js').ExpiringDocumentsRequest, import('../document-upload-request.js').ExpiringDocumentsPage>;
  'reception.document_upload.change': RpcMethodSpec<import('../document-upload-request.js').DocumentUploadChange, import('../document-upload-request.js').DocumentUploadChangeResult>;
  'reception.file_version_request.get': RpcMethodSpec<{ record_id: string }, import('../file-lifecycle.js').FileVersionRequestView>;
  'reception.file_version_request.change': RpcMethodSpec<import('../file-lifecycle.js').FileVersionRequestChange, import('../file-lifecycle.js').FileVersionRequestResult>;
  'reception.document_checklist.get': RpcMethodSpec<import('../document-upload-request.js').DocumentChecklistRead, import('../document-upload-request.js').SharedDocumentChecklist>;
  'reception.document_checklist.change': RpcMethodSpec<import('../document-upload-request.js').DocumentChecklistChange, import('../document-upload-request.js').DocumentChecklistChangeResult>;
  'reception.document_checklist.monthly_get': RpcMethodSpec<import('../document-upload-request.js').MonthlyDocumentRead, import('../document-upload-request.js').MonthlyDocumentView>;
  'reception.document_checklist.monthly_change': RpcMethodSpec<import('../document-upload-request.js').MonthlyDocumentChange, import('../document-upload-request.js').MonthlyDocumentChangeResult>;
  'reception.form_correction.get': RpcMethodSpec<import('../form-response-correction.js').FormCorrectionAddress, import('../form-response-correction.js').FormCorrectionDetail>;
  'reception.form_correction.create': RpcMethodSpec<import('../form-response-correction.js').FormCorrectionCreateRequest, import('../form-response-correction.js').FormCorrectionDetail>;
  'reception.form_correction.apply': RpcMethodSpec<import('../form-response-correction.js').FormCorrectionApplyRequest, import('../form-response-correction.js').FormCorrectionApplyResult>;
  'reception.form_correction.cancel': RpcMethodSpec<import('../form-response-correction.js').FormCorrectionAddress, import('../form-response-correction.js').FormCorrectionSummary>;
  'reception.intake_details.list': RpcMethodSpec<import('../intake-details.js').IntakeDetailsListRequest, import('../intake-details.js').IntakeDetailsPage>;
  'reception.intake_details.get': RpcMethodSpec<import('../intake-details.js').IntakeDetailsAddress, { note: import('../intake-details.js').IntakeDetailsNote | null }>;
  'reception.intake_details.review': RpcMethodSpec<import('../intake-details.js').IntakeDetailsCursor, { reviewed: boolean }>;
  // D-426 § 5 — owner settings, under the same paired-only Reception prefix.
  'reception.program.list': RpcMethodSpec<
    Record<string, never>, import('../reception-program.js').ReceptionProgramListResult
  >;
  'reception.program.set': RpcMethodSpec<
    import('../reception-program.js').ReceptionProgramSetInput,
    import('../reception-program.js').ReceptionProgramSetResult
  >;
  'reception.program.remove': RpcMethodSpec<
    import('../reception-program.js').ReceptionProgramRemoveInput,
    import('../reception-program.js').ReceptionProgramRemoveResult
  >;
  'reception.staff.list': RpcMethodSpec<
    Record<string, never>, import('../staff-program.js').StaffProgramListResult
  >;
  'reception.staff.set': RpcMethodSpec<
    import('../staff-program.js').StaffProgramSetInput, import('../staff-program.js').StaffProgramSetResult
  >;
  'reception.staff.remove': RpcMethodSpec<
    import('../staff-program.js').StaffProgramRemoveInput, import('../staff-program.js').StaffProgramRemoveResult
  >;
  'reception.emergency_disable_all': RpcMethodSpec<
    import('../reception-registry.js').ReceptionEmergencyDisableAllInput | void,
    import('../reception-registry.js').ReceptionEmergencyDisableAllResult
  >;
  // D-149 P4 § A.5.1 — reception_page singleton config rpcs. Read +
  // upsert the per-server singleton config; reserved-prefix gate
  // (`reception.`) keeps these off the MCP channel like every other
  // reception rpc.
  'reception.page.get': RpcMethodSpec<
    void,
    import('../reception-page-config.js').ReceptionPageGetResult
  >;
  'reception.page.upsert': RpcMethodSpec<
    import('../reception-page-config.js').ReceptionPageUpsertInput,
    import('../reception-page-config.js').ReceptionPageUpsertResult
  >;
  // D-149 P12 § A.20.5 — Abuse Inbox rpc trio. Aggregates recent
  // operational-access-log rows into abuse-signal clusters + manages
  // the per-server IP block list the path-listener enforces. Reserved
  // for local-UI only — `reception.` is in `MCP_RESERVED_RPC_PREFIXES`.
  'reception.abuse_inbox.list': RpcMethodSpec<
    import('../reception-registry.js').ReceptionAbuseInboxListInput | void,
    import('../reception-registry.js').ReceptionAbuseInboxListResult
  >;
  'reception.abuse_inbox.ban_ip': RpcMethodSpec<
    import('../reception-registry.js').ReceptionAbuseInboxBanIpInput,
    import('../reception-registry.js').ReceptionAbuseInboxBanIpResult
  >;
  'reception.abuse_inbox.unban_ip': RpcMethodSpec<
    import('../reception-registry.js').ReceptionAbuseInboxUnbanIpInput,
    import('../reception-registry.js').ReceptionAbuseInboxUnbanIpResult
  >;
  // D-149 follow-on § A.10 — Templates browser wire. Reads the
  // Foundation-pack `intake_form` template manifests from the installed
  // `recued-core/personal-organizer-foundation` pack so Settings →
  // Reception → Templates projects server-supplied pack content per
  // D-148 § A.4. Reserved-prefix-gated like every other reception rpc.
  'reception.template.list': RpcMethodSpec<
    void,
    import('../reception-registry.js').ReceptionTemplateListResult
  >;
  'reception.compose.propose': RpcMethodSpec<
    import('../reception-registry.js').ReceptionComposeProposeInput,
    import('../reception-registry.js').ReceptionComposeProposeResult
  >;
  // D-173 N.2 — Reception Inbox rpc trio (the review-then-approve inbox
  // over held `approval_required` operations). Admin-only — `reception.`
  // is in `MCP_RESERVED_RPC_PREFIXES`, so an MCP-channel / anonymous-
  // reception caller can never list held visitor requests or drive the
  // boundary-crossing materialize. `approve` is the ONLY writer of
  // `checkpoint.arg_overrides` (the N.5 security boundary). The local
  // `ReceptionInboxRpcRegistry` fragment in `reception-inbox.ts` is the
  // typed source these three mirror.
  'reception.inbox.list': RpcMethodSpec<
    import('../reception-inbox.js').ReceptionInboxListInput | undefined,
    import('../reception-inbox.js').ReceptionInboxListResult
  >;
  'reception.inbox.approve': RpcMethodSpec<
    import('../reception-inbox.js').ReceptionInboxApproveInput,
    import('../reception-inbox.js').ReceptionInboxApproveResult
  >;
  'reception.inbox.reject': RpcMethodSpec<
    import('../reception-inbox.js').ReceptionInboxRejectInput,
    import('../reception-inbox.js').ReceptionInboxRejectResult
  >;
  // 2026-11-28 (D-173 D10) — keep one turned-away request past the cleanup, and export them all. Owner only.
  'reception.inbox.keep': RpcMethodSpec<
    import('../reception-inbox.js').ReceptionInboxKeepInput,
    import('../reception-inbox.js').ReceptionInboxKeepResult
  >;
  'reception.inbox.export': RpcMethodSpec<
    Record<string, never> | undefined,
    import('../reception-inbox.js').ReceptionInboxExportResult
  >;
  // 2026-11-28 — remove one turned-away request (its file in Data → Files goes only through Data → Files).
  'reception.inbox.remove': RpcMethodSpec<
    import('../reception-inbox.js').ReceptionInboxRemoveInput,
    import('../reception-inbox.js').ReceptionInboxRemoveResult
  >;

  // ── recued.com account binding (D-175 P5) ───────────────────────
  //
  // The pair-RPC surface for the account ↔ server binding protocol.
  // The webclient relays the Worker-minted binding token over the pair
  // channel (`account.bind`); the server exchanges it with the auth
  // Worker, stores the returned server-scoped credential as identity-
  // root material, and reports state through `account.bindingStatus`.
  // Reserved local-UI only — `account.` is in `MCP_RESERVED_RPC_PREFIXES`
  // (an MCP-channel agent must never relay a binding token, tear down a
  // binding, or read account ownership). Absent deps → every method
  // returns `not_configured` (db-less harness, or a boot before the
  // signing identity is wired).
  /** Receive the relayed binding token, exchange it with the auth
   *  Worker, and store the returned server-scoped credential. A bind
   *  from a DIFFERENT account than the current owner returns `conflict`
   *  unless `confirm_rebind` is set (D-175 D10 — no silent rebind). */
  'account.bind': RpcMethodSpec<
    import('../account-binding.js').AccountBindRelayRequest,
    import('../account-binding.js').AccountBindResult
  >;
  /** Clear the server's account binding (drops the stored credential).
   *  Idempotent — returns `not_bound` when nothing was bound. */
  'account.unbind': RpcMethodSpec<
    void,
    import('../account-binding.js').AccountUnbindResult
  >;
  /** Secret-free current binding state for the webclient / dashboard.
   *  NEVER returns the stored credential. */
  'account.bindingStatus': RpcMethodSpec<
    void,
    import('../account-binding.js').AccountBindingStatusResponse
  >;

  // ── Pro convenience status (D-175 P8) ───────────────────────────
  //
  // Secret-free read of the server's Pro provisioning posture — per
  // convenience item (`<handle>.recued.net` DDNS · ACME cert ·
  // reserved handle) the state derived from the account binding + the
  // Pro entitlement resolved OFF the binding credential + a reachability
  // proof. The webclient's Settings → Account "Pro convenience bundle"
  // reads it over the pair channel. Reserved local-UI only —
  // `pro_convenience.` is in `MCP_RESERVED_RPC_PREFIXES` (an MCP-channel
  // agent must never enumerate the Pro provisioning posture). NEVER
  // carries `server_scoped_credential` or the entitlement claim token.
  // Absent deps → `not_configured` (db-less harness, or a boot before the
  // signing identity is wired).
  'pro_convenience.status': RpcMethodSpec<
    void,
    import('../pro-convenience.js').ProConvenienceStatusResponse
  >;

  // ── R27 delta-B — user-initiated DDNS pause/resume ──────────────
  //
  // Owner-only local-UI; `ddns.` is in `MCP_RESERVED_RPC_PREFIXES` (an
  // MCP-channel agent must never pause a user's DDNS publication).
  // `setEnabled` flips the server-local publish flag (gates the update
  // poller) AND signs the cloud `/v1/ddns/pause` verb (the real record
  // pull/restore); `status` reads the local flag. Pause does NOT touch the
  // Pro subscription. Absent deps → `not_configured` (db-less harness, or a
  // boot before the signing identity is wired).
  'ddns.status': RpcMethodSpec<
    void,
    import('../network.js').DdnsEnabledStatus
  >;
  'ddns.setEnabled': RpcMethodSpec<
    import('../network.js').DdnsSetEnabledRequest,
    import('../network.js').DdnsEnabledStatus
  >;

  // ── Supervision (cli-daemon keep-alive) ─────────────────────────
  //
  // Owner-only local-UI; `supervision.` is in `MCP_RESERVED_RPC_PREFIXES`
  // (an MCP-channel agent must never enrol / flip / start / stop a
  // long-running supervised daemon — cloudflared tunnel, ollama serve).
  // `set` enrols/flips/starts/stops one pack daemon op; `list` / `status`
  // read live state. Absent deps → `not_configured` (db-less harness, or a
  // boot before the collection context is composed).
  'supervision.set': RpcMethodSpec<
    import('../supervision.js').SupervisionSetRequest,
    import('../supervision.js').SupervisionDaemonRow | null
  >;
  'supervision.list': RpcMethodSpec<
    void,
    import('../supervision.js').SupervisionListResponse
  >;
  'supervision.status': RpcMethodSpec<
    import('../supervision.js').SupervisionStatusRequest,
    import('../supervision.js').SupervisionDaemonRow | null
  >;

  // ── Release & Update substrate (D-178) ──────────────────────────
  //
  // Owner-only, reserved out of MCP (`update.` in
  // `MCP_RESERVED_RPC_PREFIXES`): a compromised AI agent must never
  // be able to enumerate the update posture nor (later slices) drive
  // an apply / rollback. `update.check` fetches the signed manifest,
  // verifies its minisign signature (I-2), and resolves it against
  // this install LOCALLY (I-1/I-7/I-10). Absent deps / no trusted key
  // → `status: 'not-configured'`.

  /** Fetch + verify + locally resolve the release manifest for this
   *  install. Read-only — never mutates beyond persisting the
   *  anti-replay floor + rollout salt. */
  'update.check': RpcMethodSpec<
    void,
    import('../release-update.js').ReleaseCheckResponse
  >;

  /** Read the effective apply policy (env / user-override / channel default). */
  'update.mode': RpcMethodSpec<
    void,
    import('../release-update.js').UpdateModeStatus
  >;

  /** Set the user apply-policy override. Rejected (`env_locked`) when
   *  `RECUED_SELF_UPDATE` pins the mode. */
  'update.set_mode': RpcMethodSpec<
    { mode: import('../release-update.js').UpdateMode },
    import('../release-update.js').UpdateModeStatus
  >;

  /** Stage + restart into the resolved release (two-phase apply; the
   *  commit lands on the next healthy boot). Owner action — fetches +
   *  verifies (I-2) the SAME signed manifest `update.check` does, then
   *  downloads / verifies / swaps the platform artifact. A major bump
   *  is refused (`major-blocked`, I-4); a delegated channel (docker /
   *  source) returns `not-applicable`. `force` skips the auto-eligible
   *  gate for an owner-initiated apply of an in-cohort non-major.
   *
   *  ⛔ THE ANSWER IS ASYNCHRONOUS AND CARRIES ITS OWN NAME. It returns
   *  `applying` immediately (the artifact is ~144 MB) with the
   *  `operation_id` that identifies this run, RESERVED before the work
   *  starts — so a caller that goes away can still ask
   *  `update.operation_status` what became of it. The id used to arrive
   *  only on the terminal `update.progress` event, i.e. only to a caller
   *  still listening, which is precisely the one that did not need it.
   *
   *  ⚠ `expected_release_identity` BINDS the caller's consent to the
   *  release it reviewed; see `UpdateApplyArgs` for why every field is
   *  optional and what an older peer on either end does with them. */
  'update.apply': RpcMethodSpec<
    import('../release-update.js').UpdateApplyArgs | void,
    import('../release-update.js').UpdateApplyResponse
  >;

  /** Roll back the current release to `recued.old` (+ restore the
   *  pre-migration snapshot when one applies) and restart. Owner action,
   *  never consults the manifest (I-10); refused while an apply is in
   *  flight (I-6) or when there is nothing to roll back to. */
  'update.rollback': RpcMethodSpec<
    import('../release-update.js').UpdateRollbackArgs | void,
    import('../release-update.js').UpdateRollbackResponse
  >;

  /** Resolve one opaque receipt returned by an accepted apply/rollback.
   * Read-only and owner-only; returns no version, ledger row, or raw error.
   * `include_closed: true` opts a closure-aware client into the
   * `closed_unresolved` status. Older clients omit it and continue to receive
   * `unknown`, so they cannot mistake a newer closure state for success. */
  'update.operation_status': RpcMethodSpec<
    { operation_id: string; include_closed?: boolean },
    import('../release-update.js').UpdateOperationStatusResponse
  >;

  /** Durably close a permanently unresolvable receipt without asserting that
   * its update/rollback succeeded. The server re-resolves the exact receipt,
   * refuses while any update is in flight, and records the closure in its
   * out-of-database update ledger. Owner-reviewed and owner-only. */
  'update.operation_close': RpcMethodSpec<
    {
      operation_id: string;
      expected_operation: 'update' | 'rollback';
    },
    import('../release-update.js').UpdateOperationClosureResponse
  >;

  /** D-446 — what this owner should look at after an update. */
  'update.points': RpcMethodSpec<void, import('../after-update.js').AfterUpdateList>;

  /** D-446 — the owner has done one of them, or takes that back. Answers with the list as it is then. */
  'update.point_done': RpcMethodSpec<{ id: string; done: boolean }, import('../after-update.js').AfterUpdateList>;

  // ── cli reachability grid (D-182 §7.2) ──────────────────────────
  //
  // Owner-only, reserved out of MCP (`cli.reachability.` in
  // `MCP_RESERVED_RPC_PREFIXES`): a `cli` op authorizes against a
  // per-(principal × cli-ingredient × risk_tier) reachability allowlist
  // (absent ⇒ denied, fail-closed), NOT a connection profile. This family
  // AUTHORS that allowlist (the "Local tools" grid); a compromised AI agent
  // must never grant itself reachability to a local binary, revoke a cell a
  // recipe depends on, nor enumerate the grid. Absent deps (db-less harness)
  // → `not_configured`.

  /** Every reachability row — the grid's data read (a cheap store scan). */
  'cli.reachability.list': RpcMethodSpec<
    void,
    import('../cli-reachability-rpc.js').CliReachabilityListResponse
  >;

  /** The installed cli-tool universe — the surface's tool rows + per-op toggles
   *  (a cheap derive over the installed manifest snapshot, no store scan).
   *  The "Local tools" surface joins this with `cli.reachability.list` (granted
   *  rows) + `collection.contract.listContracts` (the contract rows). */
  'cli.reachability.universe': RpcMethodSpec<
    void,
    import('../cli-reachability-rpc.js').CliReachabilityUniverseResponse
  >;

  /** Grant (or revoke) one op for a principal (default owner `user_self`):
   *  `allowed: true` admits a recipe run under that principal to reach the cli
   *  ingredient's op; `allowed: false` drops the row (back to the fail-closed
   *  default). Audited. */
  'cli.reachability.set': RpcMethodSpec<
    import('../cli-reachability-rpc.js').CliReachabilitySetRequest,
    import('../cli-reachability-rpc.js').CliReachabilitySetResponse
  >;

  /** D-269 step 1 — the server's own timezone: `fixed` (declared, stays put) or
   *  `follows_host` (the machine travels with the owner). Read by every
   *  wall-clock surface when no live client supplies a zone, and the reason the
   *  chat packet's `current_date` is right for Slack / Telegram / sweep-initiated
   *  turns instead of only for the webclient.
   *
   *  ⚠ `get` returns the stored setting PLUS `resolved_zone` and `host_zone`,
   *  because a client cannot compute either — under `follows_host` the resolved
   *  value IS the server's host reading, and a browser asking `Intl` would get
   *  its OWN zone and think it had the answer. */
  'server.timezone.get': RpcMethodSpec<
    { preview_zone?: string },
    import('../server-timezone.js').ServerTimeZoneGetResponse
  >;
  'server.timezone.set': RpcMethodSpec<
    import('../server-timezone.js').ServerTimeZoneSetRequest,
    import('../server-timezone.js').ServerTimeZoneSetResponse
  >;

  /** D-269 step 2 — the per-kind notification policy: whether the owner is told
   *  about an anchored kind, and how far ahead. `offset_ms` replaces
   *  `WORK_ENTITY_DUE_SOON_WINDOW_MS` as the due-status sweep's input.
   *  ⚠ `get` always returns ALL anchored kinds, stored or defaulted. */
  'notification.kind_policy.get': RpcMethodSpec<
    Record<string, never>,
    import('../notification-kind-policy.js').NotificationKindPolicyGetResponse
  >;
  'notification.kind_policy.set': RpcMethodSpec<
    import('../notification-kind-policy.js').NotificationKindPolicySetRequest,
    import('../notification-kind-policy.js').NotificationKindPolicySetResponse
  >;

  /** D-269 step 3 — the one quiet-hours window. ⚠ `get` carries `can_arm` and
   *  `resolved_zone` because a client can compute neither: the window is wall
   *  clock in the SERVER's zone, and under `follows_host` that zone is the
   *  server's own host reading. */
  'notification.quiet_hours.get': RpcMethodSpec<
    Record<string, never>,
    import('../quiet-hours.js').QuietHoursGetResponse
  >;
  'notification.quiet_hours.set': RpcMethodSpec<
    import('../quiet-hours.js').QuietHoursSetRequest,
    import('../quiet-hours.js').QuietHoursSetResponse
  >;

  /** D-324 — the owner's reminders, for the Data → Reminders list: the ones still
   *  to ring, a waiting one's new words or time, a waiting one withdrawn. The same
   *  answers as the `core.reminder.*` ops. Owner-only: `reminder.` is an MCP
   *  reserved prefix. */
  'yours.delivery': RpcMethodSpec<void, import('../situation.js').SituationDeliveryStatus>;
  /** D-325 §15.7 amendment (2026-11-02, later) — the Agenda's settings and receipts, read apart
   *  from the Digest's. An older server answers `unknown_method`, and the Agenda card leaves. */
  'yours.agenda': RpcMethodSpec<void, import('../situation.js').SituationAgendaStatus>;
  /** D-325 §15.7 — "last time" for Settings → Privacy → Learning, without a snapshot's refreshes. */
  'yours.learning': RpcMethodSpec<void, import('../yours.js').YoursLearningStatus>;
  /** D-325 §15.7 amendment — the to-do lists a Home Assistant connection offers, read
   *  live from it, so Settings offers them by name. Owner-only. */
  'yours.household_lists': RpcMethodSpec<{ connection_name: string; connection_enrolled_at: number },
    { lists: import('../yours.js').HouseholdHomeAssistantList[] }>;
  'yours.today': RpcMethodSpec<{ now: number; before: number }, import('../situation.js').ProactiveToday>;
  'yours.read': RpcMethodSpec<import('../yours.js').YoursReadRequest, import('../yours.js').YoursSnapshot>;
  'yours.inventory.choices': RpcMethodSpec<import('../asset-inventory.js').AssetInventoryChoiceQuery, import('../asset-inventory.js').AssetInventoryChoices>;
  'yours.inventory.list': RpcMethodSpec<{ offset?: number }, import('../asset-inventory.js').AssetInventoryPage>;
  'yours.inventory.read': RpcMethodSpec<{ id: string }, import('../asset-inventory.js').AssetInventoryCount>;
  'yours.inventory.start': RpcMethodSpec<import('../asset-inventory.js').AssetInventoryStart, import('../asset-inventory.js').AssetInventoryCount>;
  'yours.inventory.mark': RpcMethodSpec<import('../asset-inventory.js').AssetInventoryMark, import('../asset-inventory.js').AssetInventoryCount>;
  'yours.inventory.finish': RpcMethodSpec<import('../asset-inventory.js').AssetInventoryFinish, import('../asset-inventory.js').AssetInventoryCount>;
  'yours.context': RpcMethodSpec<import('../asset-fact-context.js').AssetFactContextRequest, import('../asset-fact-context.js').AssetFactContext>;
  'yours.asset.edit.review': RpcMethodSpec<import('../yours.js').YoursAssetEditRequest, import('../yours.js').YoursAssetEditResult>,
  'yours.asset.replace.review': RpcMethodSpec<import('../asset-replacement.js').AssetReplacementReviewRequest, import('../asset-replacement.js').AssetReplacementReview>;
  'yours.asset.service.review': RpcMethodSpec<import('../yours.js').YoursAssetServiceCorrectionInput, import('../yours.js').YoursAssetServiceCorrectionReview>;
  'yours.asset.service.appointments': RpcMethodSpec<{ query: string }, import('../yours.js').YoursServiceAppointmentChoices>;
  'yours.asset.lending_block.review': RpcMethodSpec<import('../yours.js').YoursAssetLendingBlockReviewRequest, import('../yours.js').YoursAssetLendingBlockReview>;
  'yours.asset.lending_pause.review': RpcMethodSpec<import('../yours.js').YoursAssetLendingPauseReviewRequest, import('../yours.js').YoursAssetLendingPauseReview>;
  'yours.asset.kit_reservation.review': RpcMethodSpec<import('../yours.js').YoursKitReservationReviewRequest, import('../yours.js').YoursKitReservationReview>;
  'yours.asset.loan_transfer.review': RpcMethodSpec<import('../yours.js').YoursAssetLoanTransferReviewRequest, import('../yours.js').YoursAssetLoanTransferReview>;
  'yours.asset.readings.history': RpcMethodSpec<import('../asset-reading-history.js').AssetReadingHistoryRequest, import('../asset-reading-history.js').AssetReadingHistoryPage>;
  'yours.asset.readings.review': RpcMethodSpec<import('../asset-reading-history.js').AssetReadingCorrectionReviewRequest, import('../asset-reading-history.js').AssetReadingCorrectionReview>;
  'yours.writer.read': RpcMethodSpec<import('../asset-writer-setup.js').AssetWriterSetupReadRequest, import('../asset-writer-setup.js').AssetWriterSetupRead>;
  'yours.writer.preview': RpcMethodSpec<import('../asset-writer-setup.js').AssetWriterSelection, import('../asset-writer-setup.js').AssetWriterReview>;
  'yours.writer.change': RpcMethodSpec<import('../asset-writer-setup.js').AssetWriterSetupChange, import('../asset-writer-setup.js').AssetWriterSetupStatus>;
  'yours.sphere': RpcMethodSpec<{ ref: import('../situation.js').SituationRef }, import('../yours.js').YoursSpherePlacement>;
  'yours.spheres': RpcMethodSpec<{ refs: import('../situation.js').SituationRef[] }, { placements: Array<import('../yours.js').YoursSpherePlacement & { ref: import('../situation.js').SituationRef }> }>;
  'yours.change': RpcMethodSpec<import('../yours.js').YoursCommand, import('../yours.js').YoursCommandResult>;
  'reminder.create': RpcMethodSpec<
    import('../reminder.js').ReminderCreateRequest,
    import('../reminder.js').ReminderCreateResult
  >;
  'reminder.create_for_event': RpcMethodSpec<
    import('../reminder.js').ReminderEventCreateRequest,
    import('../reminder.js').ReminderCreateResult
  >;
  'reminder.create_if_task_open': RpcMethodSpec<
    import('../reminder.js').ReminderCreateRequest,
    import('../reminder.js').ReminderCreateResult
  >;
  'reminder.create_for_task_deadline': RpcMethodSpec<
    import('../reminder.js').ReminderTaskDeadlineCreateRequest,
    import('../reminder.js').ReminderCreateResult
  >;
  'reminder.list': RpcMethodSpec<
    import('../reminder.js').ReminderListRequest,
    import('../reminder.js').ReminderListResult
  >;
  'reminder.get': RpcMethodSpec<
    { reminder_id: string },
    import('../reminder.js').ReminderGetResult
  >;
  'reminder.follow_up.create': RpcMethodSpec<
    import('../reminder.js').ReminderFollowUpCreateRequest,
    import('../reminder.js').ReminderFollowUpCreateResult
  >;
  'reminder.task_ready.get': RpcMethodSpec<
    import('../task-ready-reminder.js').TaskReadyReminderGetRequest,
    import('../task-ready-reminder.js').TaskReadyReminderStatus
  >;
  'reminder.task_ready.set': RpcMethodSpec<
    import('../task-ready-reminder.js').TaskReadyReminderSetRequest,
    import('../task-ready-reminder.js').TaskReadyReminderStatus
  >;
  'reminder.update': RpcMethodSpec<
    { reminder_id: string; text?: string; at?: number; lead_minutes?: number },
    import('../reminder.js').ReminderUpdateResult
  >;
  'reminder.triage.preview': RpcMethodSpec<import('../reminder-triage.js').ReminderTriagePreviewRequest, import('../reminder-triage.js').ReminderTriagePreview>;
  'reminder.triage.apply': RpcMethodSpec<import('../reminder-triage.js').ReminderTriageApplyRequest, import('../reminder-triage.js').ReminderTriageResult>;
  'reminder.cancel': RpcMethodSpec<
    { reminder_id: string },
    import('../reminder.js').ReminderCancelResult
  >;
};

/** D-148 follow-up #4 — structured details payload on
 *  `tls_domain.upload` errors. Round-trips through
 *  `RpcError.details` so the upload form renders inline per-issue copy
 *  without parsing the message. */
export interface TlsDomainUploadErrorDetails {
  issues: ReadonlyArray<TLSDomainUploadIssue>;
}

/** Runtime-accessible list of every method declared in
 *  `ServerRpcRegistry`. Used by the server-side dispatcher to
 *  disambiguate `unknown_method` (name not in this list) from
 *  `not_configured` (name listed but handler absent at this server).
 *
 *  The `satisfies` clause checks at compile time that this tuple
 *  covers every key in `ServerRpcRegistry`; add a key there and the
 *  compiler requires it here too. */
export const SERVER_RPC_METHODS = [
  'local_undo.get',
  'local_changes.prepare',
  'local_changes.get',
  'local_changes.list',
  'local_changes.decide',
  'local_changes.prepare_undo',
  'local_changes.run_undo_status',
  'local_changes.prepare_run_undo',
  'local_undo.review',
  'local_undo.decide',
  'preapproval.capabilities',
  'mail.drafts.create',
  'mail.compose.draft',
  'mail.follow_up.get', 'mail.follow_up.start', 'mail.follow_up.check', 'mail.follow_up.cancel', 'mail.follow_up.reschedule', 'mail.follow_up.list',
  'mail.follow_up.send.capabilities', 'mail.follow_up.send.get', 'mail.follow_up.send.cancel',
  'mail.follow_up.task.get', 'mail.follow_up.task.set', 'mail.follow_up.task.list', 'mail.follow_up.task.create', 'mail.follow_up.task.context',
  'mail.follow_up.reply.get', 'mail.follow_up.delivery_report.get', 'mail.follow_up.replacement.create', 'mail.follow_up.reply_notification.set', 'mail.follow_up.reply_preparation.set',
  'mail.follow_up.automation.set',
  'mail.work.list',
  'mail.work.thread_chat',
  'mail.work.thread_chat_status',
  'mail.work.chat_threads',
  'mail.work.revise_draft',
  'mail.work.reply_prepare.set',
  'record_chat.open',
  'record_chat.status',
  'mail.work.get',
  'mail.work.create',
  'mail.work.update',
  'mail.work.review',
  'mail.work.search',
  'mail.work.delete',
  'mail.drafts.get',
  'mail.drafts.list',
  'mail.drafts.update',
  'mail.drafts.delete',
  'preapproval.prepare',
  'preapproval.continue',
  'preapproval.reconcile',
  'preapproval.select',
  'preapproval.review',
  'preapproval.decide',
  'preapproval.get',
  'preapproval.list',
  'preapproval.revoke',
  'preapproval.undo_mail',
  'data_views.list',
  'data_views.get',
  'data_views.create',
  'data_views.create_once',
  'data_views.creation.get',
  'data_views.update',
  'data_views.rename',
  'data_views.delete',
  // D-300 — resolve a pack view an update replaced.
  'data_views.retired.resolve',
  // D-315 — the owner's mail templates.
  'mail_fact.template.list',
  'mail_fact.template.get',
  'mail_fact.template.create',
  'mail_fact.template.update',
  'mail_fact.template.delete',
  'mail_fact.template.duplicate',
  'mail_fact.template.starter',
  'mail_fact.standards.get',
  'mail_fact.standards.set',
  'mail_fact.facts.list',
  'mail_fact.email.get',
  'mail_fact.email.read',
  'mail_fact.template.preview',
  'mail_fact.template.draft',
  'mail_fact.type.list',
  'mail_fact.type.create',
  'mail_fact.type.update',
  'mail_fact.type.delete',
  'mail_fact.senders.list',
  'mail_fact.senders.dismiss',
  'mail_fact.backfill.start',
  'mail_fact.backfill.get',
  'mail_fact.backfill.cancel',
  'cache.get',
  'cache.put',
  'cache.since',
  'prefs.get',
  'prefs.set',
  'auth.state',
  'auth.init',
  'auth.unlock',
  'auth.lock',
  'auth.rotatePassword',
  'auth.migrate.prepare',
  'auth.migrate.commit',
  'auth.migrate.status',
  'auth.migrate.resume',
  'schedules.list',
  'schedules.ai_calls.get', 'schedules.ai_calls.set_limit',
  'schedules.local_writes.review', 'schedules.local_writes.authorize', 'schedules.local_writes.revoke',
  'schedules.create',
  'schedules.update',
  'schedules.reschedule',
  'schedules.skip.preview',
  'schedules.working_days.preview',
  'schedules.timing.preview',
  'schedules.closure_calendars.review',
  'schedules.closure_calendars.save',
  'schedules.skip.change',
  'schedules.pause.preview',
  'schedules.pause.change',
  'schedules.delete',
  'schedules.missed',
  'schedules.answerMissed',
  'dishes.list',
  'dishes.create',
  'dishes.update',
  'dishes.use_browser',
  'dishes.delete',
  'dishes.conflicts',
  'dishes.history',
  'dishes.defaults',
  'dish_groups.list',
  'dish_groups.create',
  'dish_groups.update',
  'dish_groups.editor.get',
  'dish_groups.editor.change',
  'dish_groups.delete',
  'auto_run.list',
  'auto_run.update',
  'watch.list',
  'watch.update',
  'watch.run_now',
  'collection.connection.aiAccount',
  'server.getLLMConfig',
  'server.setLLMConfig',
  'server.setLLMSlot',
  'server.setEmbeddingsSlot',
  'server.setTranscriptionSlot',
  'server.setTranscriptionLanguage',
  'server.setTranscriptionDailyRequests',
  'server.getLLMUsage',
  'server.upsertFreePoolEntry',
  'server.removeFreePoolEntry',
  'server.setFreePoolEntryEnabled',
  'server.setChatCatalogMode',
  'server.getLlmPrompts',
  'server.setLlmPrompt',
  'server.probeLlmSource',
  'server.getConfigSchema',
  'server.setConfigField',
  'server.seller.getOverview',
  'server.seller.listOrders',
  'server.seller.transitionOfferState',
  'server.seller.setOfferCheckoutUrl',
  'server.seller.updateSettings',
  'server.seller.acknowledgeLlmGatewayPaid',
  'server.seller.upsertManualTier',
  'server.seller.setTierUsagePolicy',
  'server.seller.createPassTier',
  'server.seller.issueManualCustomer',
  'server.seller.extendManualCustomer',
  'server.seller.swapManualCustomerTier',
  'server.seller.closeManualCustomer',
  'server.seller.reissueManualCustomerToken',
  'server.seller.bulkAdjustManualTierCustomers',
  'server.seller.reapplyManualTier',
  'server.seller.synchronizeStripeEntitlements',
  'server.seller.synchronizeProviderTiers',
  'server.seller.importProviderTiers',
  'pair.list',
  'pair.browsers',
  'pair.revoke',
  'pair.rename',
  'pair.registerRecoveryKey',
  // D-169 P0 — bridge capability profile push (closes TR-17). Reserved
  // for local-bridge clients via the `bridge.` MCP_RESERVED_RPC_PREFIXES
  // gate; channel-isolation invariant intact.
  'bridge.capabilityProfile.push',
  'bridge.noteClip.stage',
  'bridge.noteClip.take',
  'recipe.list',
  // The by-id companion. Local-UI only, same posture as `recipe.list` — not in
  // MCP_TOOL_CATALOG.
  'recipe.get',
  'recipe.focus_blocks.preview',
  // R2 build step 4c.1 — derived recipe runnability read surface. Per-pair /
  // local-UI only; NOT in MCP_TOOL_CATALOG (same posture as `recipe.list` —
  // runnability discloses connection/capability topology, which stays off the
  // MCP-channel agent surface).
  'recipe.runnability',
  // § 7 surfacing slice — per-recipe PII posture read surface. Same local-UI
  // posture as `recipe.runnability` (PII flow topology stays off the
  // MCP-channel agent surface).
  'recipe.pii',
  // Recipe-editor authoring seam — validate + persist an inline-authored
  // recipe (mirrors the MCP `recued_saveRecipe` tool). Owner-only / local-UI;
  // NOT in MCP_TOOL_CATALOG (authoring writes stay off the MCP-channel agent
  // surface, ratchet-enforced by the `recipe.` reserved prefix).
  'recipe.save',
  'recipe.delete',
  'recipe.validate',
  'kitchen.draft.get',
  'kitchen.draft.update',
  'kitchen.draft.discard',
  'kitchen.draft.list',
  'kitchen.draft.create',
  'recipe.simulate',
  'recipe.simulate.cancel',
  'recipe.try',
  'recipe.capture.prepare',
  'recipe.capture.run',
  'recipe.capture.list',
  'recipe.capture.get',
  'recipe.capture.delete',
  'recipe.capture.import',
  'recipe.capture.scheduled.set',
  'recipe.capture.scheduled.open',
  'recipe.modelComparison.catalog',
  'recipe.modelComparison.preview',
  'recipe.modelComparison.run',
  'recipe.regression.get',
  'recipe.regression.save',
  'recipe.regression.delete',
  'recipe.regression.run',
  'recipe.regression.cancel',
  'recipe.release.get',
  'recipe.release.save',
  'recipe.release.restore',
  'recipe.release.test',
  'recipe.release.prepare',
  'recipe.release.activate',
  'recipe.webhook.status',
  'recipe.webhook.arm',
  'recipe.webhook.disarm',
  'recipe.webhook.preview',
  // Install seam 5c — standalone recipe install BY SLUG. The apex
  // `#recipes/install/<id>` flow resolves bundled rows to pack detail first;
  // this method rejects any bypass. Same `recipe.` reserved-prefix posture as
  // `recipe.save` (off the MCP-channel agent surface).
  'recipe.installBySlug',
  'recipe.install_preview',
  'approval.list',
  'approval.resolve',
  'approval.subscribe',
  'events.subscribe',
  'token.rotate',
  'tls.renew',
  // LAN-URL kickstart — `network.local_urls` (loopback + LAN reachable URLs);
  // local-UI only (`network.` is in `MCP_RESERVED_RPC_PREFIXES`).
  'network.local_urls',
  // D-273 — automatic port mapping status. Same `network.` reservation.
  'network.port_mapping',
  // D-148 § A.6.5 + § A.9 — webclient passport-fetch verify path;
  // reserved for local-UI only (`passport.` is in
  // `MCP_RESERVED_RPC_PREFIXES`).
  'passport.fetch',
  // R26.4 Delta 2 — user-initiated passport export + history list.
  // Same `passport.` reservation (local-UI only).
  'passport.export',
  'passport.history.list',
  // R26.4 Delta 5 — passport import commit (new-server migration). Same
  // `passport.` reservation (local-UI only; identity-provenance write).
  'passport.import',
  // R26.4 Delta 3 — Key Health read + operator-initiated key rotation;
  // reserved for local-UI only (`key.` is in `MCP_RESERVED_RPC_PREFIXES`).
  'key.health',
  'key.rotate',
  // D-148 § A.5.3 / § A.6.5 — Pro auth rpc surface; reserved for
  // local-UI only (`pro.` is in `MCP_RESERVED_RPC_PREFIXES`).
  'pro.authenticate',
  'pro.signOut',
  'pro.current',
  'execute',
  'runtime.testTrigger',
  'shared.write',
  'shared.compare-and-set',
  'shared.read',
  'shared.list',
  'shared.search',
  'shared.delete',
  'shared.delete-prefix',
  // D-119 Phase 13 — annotation + link warehouse rpc.
  'annotation.write',
  'annotation.list',
  'annotation.search',
  'annotation.delete',
  'annotation.forRecord',
  'link.write',
  'link.list',
  'link.delete',
  'link.forRecord',
  // D-121 Phase 1 — contact warehouse rpc.
  'contact.upsert',
  'contact.create_by_name',
  'contact.add_email',
  'contact.change_email',
  'contact.list',
  'contact.search.local',
  'contact.recipient_groups.list',
  'contact.recipient_groups.get',
  'contact.recipient_groups.save',
  'contact.recipient_groups.delete',
  'contact.get',
  'contact.mail_automation.set',
  // D-410 slice 12a, step 1 — the owner puts an address on the stop list or takes it off.
  'contact.stop_list.set',
  'contact.delete',
  // D-145 PA8 follow-on — identifier-keyed resolver (any of email /
  // phone / alias / platform_id → canonical contact_id).
  'contact.resolve',
  // D-205 #2c — per-Source health (the Sources strip on `#data/contact`).
  // The first reader of the runner's twelve per-cycle counters.
  'contact.source.list',
  // D-205 — the per-source value view.
  //
  // 🔴 THIS LINE'S ABSENCE MADE THE SERVER UNBOOTABLE. `3d04a7098` wired the
  // handler and declared the `RpcMethodSpec` above (34 lines of it) but never
  // added the name HERE — and `ws-server.ts:1928` is a boot-time THROW: every
  // wired method must be in `SERVER_RPC_METHOD_SET`, which is built from THIS
  // array. So HEAD refused to start, and the `serve-*` / `bin-router` suites
  // had been red ever since.
  //
  // ⚠ The real defect is structural and still here: the spec interface above
  // and this array are TWO HAND-MAINTAINED COPIES of one closed list, and a
  // subset TYPECHECKS — the type side compiled perfectly while the runtime side
  // was missing an entry, which is the only reason this shipped. The array
  // should be DERIVED from the interface's keys, not restated. Until it is,
  // adding an rpc means editing both, and forgetting one BRICKS THE SERVER
  // rather than failing at the point of use.
  'contact.contributions',
  // D-205 #5 — selective CRM promotion (the cold-start escape hatch).
  // ⛔ MCP-RESERVED: pulling a stranger into the personal contact graph is a
  // judgement about who you know — the same class of decision as a merge.
  'contact.import.candidates',
  'contact.import.promote',
  // D-205 #5c — the manual vCard / CSV import (a batch `contact.upsert`).
  'contact.import.file_preview',
  'contact.import.file_apply',
  // D-138 Phase 1 — contact merge substrate rpc (local-UI only;
  // namespace excluded from MCP catalog by ratchet — see
  // `packages/contracts/src/mcp-tool-catalog.ts`).
  'contact.merge.list',
  'contact.merge.confirm',
  'contact.merge.pair',
  'contact.merge.reject',
  'contact.merge.split',
  'contact.merge.split_preview',
  'contact.merge.undo_rejection',
  'contact.merge.resolve_remerge_prompt',
  // D-138 P3 — Settings → Contacts → Scan now (housekeeping run-now
  // wrapper that lets the contact-substrate-aware UI dial full vs
  // delta scan).
  'contact.merge.scan_now',
  // D-138 P5 — upstream-merge outbox (destructive vendor merge);
  // namespace excluded from MCP catalog by ratchet.
  'upstream_merge.describe',
  'upstream_merge.request',
  'upstream_merge.retry',
  'upstream_merge.discard',
  'upstream_merge.list',
  // D-125 Phase 2.1 — connection substrate rpc.
  'collection.connection.list',
  // ⛔ D-225 slice 2 declared these THREE in the interface above and wired all
  // three handlers, but never added them HERE — so `SERVER_RPC_METHOD_SET` did
  // not contain them and `ws-server` refused to start: "handler wired for
  // 'collection.connection.mcpPackPreview' which is not in SERVER_RPC_METHOD_SET".
  // HEAD did not boot. The D-225 rpc suite passes 21/21 because it exercises the
  // handler in isolation and never boots a server, so nothing caught it.
  //
  // ⚠ THIS IS THE SECOND TIME, and the comment below already predicted it: the
  // interface and this array are two hand-maintained copies of one closed list,
  // a SUBSET TYPECHECKS, and the type side compiles while the runtime side is
  // short an entry. Deriving this array from the interface's keys is the actual
  // fix; until then every new method is one forgotten line from an unbootable
  // server.
  'collection.connection.mcpPackPreview',
  'collection.connection.mcpPackStatus',
  'collection.connection.mcpPackCommit',
  'collection.connection.mcpImportList',
  'collection.connection.mcpImportConnect',
  'collection.connection.mcpImportTakeOut',
  'collection.connection.mcpImportPutBack',
  'collection.connection.mcpImportForget',
  'collection.connection.suggestSetup',
  'collection.connection.enroll',
  'collection.connection.update',
  'collection.connection.rotateCredentials',
  'collection.connection.credentialRotationStatus',
  'collection.connection.credentialRotationActivity',
  'collection.connection.acknowledgeCredentialRotationSafeStop',
  'collection.connection.delete',
  // D-192 source-data-removal — the read-only "[N] records" removal-preview count.
  'collection.connection.previewPurge',
  'collection.connection.probe',
  // D-192 M4c-UI — messenger match-pattern (trigger) read + merge-write.
  'collection.connection.getMatchPatterns',
  'collection.connection.setMatchPatterns',
  // D-165 follow-on — operation-group grant management (write→ask reachability).
  'collection.connection.grantOperationGroup',
  'collection.connection.revokeOperationGroup',
  'collection.connection.listOperationGroups',
  // D-201 Slices 1 / 5A — owner-only ingress lifecycle + write-only credentials.
  'webhook.ingress.list',
  'webhook.ingress.get',
  'webhook.ingress.create',
  'webhook.ingress.update',
  'webhook.ingress.credentials.write',
  'webhook.ingress.credentials.retire',
  'webhook.ingress.manual.confirm',
  'webhook.ingress.registration.reconcile',
  'webhook.ingress.enable',
  'webhook.ingress.disable',
  'webhook.delivery.expectation.set',
  'webhook.ingress.door.set',
  'webhook.ingress.strays.dismiss',
  'webhook.ingress.test.deliver',
  'webhook.ingress.retire',
  // D-201 Slice 5B2B1 — owner-only accepted delivery inspection.
  'webhook.delivery.list',
  'webhook.delivery.get',
  'webhook.delivery.event.get',
  // D-201 Slice 5B2B2A — content-free rejected-delivery summaries.
  'webhook.delivery.rejected.list',
  // D-201 Slice 5B2B2B1 — owner-triggered, eligibility-respecting retention.
  'webhook.delivery.retention.prune',
  // D-201 (2026-11-28) — the owner keeps one delivery past retention.
  'webhook.delivery.keep',
  // D-201 Slice 10B — owner review of dead letters: inspect, try again, close.
  'webhook.delivery.dead_letter.list',
  'webhook.delivery.dead_letter.requeue',
  'webhook.delivery.dead_letter.resolve',
  // D-166 override-write path — `contract.override.*` authoring (Settings-only;
  // reserved out of the MCP catalog via `collection.contract.` prefix).
  'collection.contract.upsertOverride',
  'collection.contract.deleteOverride',
  'collection.contract.listOverrides',
  'collection.contract.listCatalogOperations',
  'contract.recipeOpUsage',
  // D-211 global owner operation-default replacements (local owner only).
  'collection.operation.listOperations',
  'collection.operation.upsertOwnerOverride',
  'collection.operation.deleteOwnerOverride',
  'collection.operation.listOwnerOverrides',
  // D-410 slice 9, part 2 — an op's proof (same reserved prefix: local owner only, never MCP).
  'collection.operation.proveTerms',
  'collection.operation.listProofs',
  // D-410 ruling 16 — the owner's own checks (same reserved prefix).
  'collection.operation.upsertOwnerCheck',
  'collection.operation.deleteOwnerCheck',
  'collection.operation.listOwnerChecks',
  'collection.operation.testOwnerCheck',
  'collection.operation.ownerCheckRecipes',
  // D-410 ruling 16, part 5c-3 — the runs waiting for a colleague's yes, and stopping one (same reserved prefix).
  'collection.operation.listPersonWaits',
  'collection.operation.cancelPersonWait',
  // D-410 ruling 22, slice 1c — reminding a colleague (same reserved prefix).
  'collection.operation.remindPersonWait',
  // D-410 slice 10 — how many of the owner's own settings stand apart from Recued's proposals (same reserved prefix).
  'collection.operation.countOwnerSettings',
  // D-321 the owner's per-tool choice outside a pack's tested versions (same
  // reserved prefix — local owner only, never MCP).
  'collection.operation.upsertOwnerToolVersion',
  'collection.operation.deleteOwnerToolVersion',
  // D-321 where the owner set a cli pack's program (same reserved prefix).
  'collection.operation.upsertOwnerToolPath',
  'collection.operation.deleteOwnerToolPath',
  // D-166 contract_id lifecycle — mint / revoke / list contract_definition rows
  // (Settings → Privacy → Contracts; same reserved prefix). D-187 §6 step 7 —
  // setDoorTypes edits the level-1 door types in place (same reserved prefix).
  'collection.contract.mintContract',
  'collection.contract.revokeContract',
  'collection.contract.setDoorTypes',
  'collection.contract.setReadSpheres',
  // D-423 — the line below an email that signs in (same reserved prefix).
  'collection.contract.setSignInMail',
  'collection.contract.signInMail',
  'collection.contract.calls',
  // D-327 — an agreement's limits, edited in place (same reserved prefix).
  'collection.contract.setLimits',
  'collection.contract.listContracts',
  // D-186 Slice C — live-control "Active passes" list + early-revoke (same
  // reserved prefix — owner-only, never MCP; a grant is never agent-visible).
  'collection.contract.session_grant.list',
  'collection.contract.session_grant.revoke',
  // D-187 slice 5 — the per-contract policy-overlay producer trio was deleted
  // (the read-fence re-homed onto `contract_grant` collection rows).
  // D-177 N.13 (P6c) — staged-trust suggestion surface: list + accept-mint +
  // permanent dismiss (same reserved prefix — owner-only, never MCP; N.9.1/N.9.7).
  'collection.contract.listDelegationSuggestions',
  'collection.contract.acceptDelegationSuggestion',
  'collection.contract.dismissDelegationSuggestion',
  'collection.contract.listQualityDelegationSuggestions',
  'collection.contract.acceptQualityDelegationSuggestion',
  'collection.contract.dismissQualityDelegationSuggestion',
  'collection.contract.listQualityDelegations',
  'collection.contract.revokeQualityDelegation',
  // D-329 §3.4 — the write rules an AI's approvals teach (same reserved prefix: owner-only).
  'collection.contract.listWriteRuleSuggestions',
  'collection.contract.acceptWriteRuleSuggestion',
  'collection.contract.dismissWriteRuleSuggestion',
  'collection.contract.listWriteRules',
  'collection.contract.revokeWriteRule',
  // D-348 — the chains the owner's approvals teach (same reserved prefix: owner-only).
  'collection.contract.listChainSuggestions',
  'collection.contract.acceptChainSuggestion',
  'collection.contract.dismissChainSuggestion',
  'collection.contract.listChainRules',
  'collection.contract.revokeChainRule',
  // D-335 slice F — passes for Browser Toolkit writes (same reserved prefix: owner-only).
  'collection.contract.listBrowserPasses',
  'collection.contract.revokeBrowserPass',
  'collection.contract.listBrowserPassSuggestions',
  'collection.contract.acceptBrowserPassSuggestion',
  'collection.contract.dismissBrowserPassSuggestion',
  // D-335 slice Z — the logins remembered for browser steps (same reserved prefix: owner-only).
  'collection.contract.listBrowserLogins',
  'collection.contract.forgetBrowserLogin',
  // D-341 slice A — the switch beside Send, a request approved ahead (same reserved prefix: owner-only).
  'collection.contract.getRequestPass',
  'collection.contract.setRequestPass',
  // D-341 slice B1 — triggers' standing pre-approvals (same reserved prefix: owner-only).
  'collection.contract.grantTriggerPreapproval',
  'collection.contract.listTriggerPreapprovals',
  'collection.contract.revokeTriggerPreapproval',
  // D-402 slice F4 — what callers may do without asking, and "Stop allowing" (same reserved prefix).
  'collection.contract.listCallerPreapprovals',
  'collection.contract.stopAllowing',
  'collection.contract.approvalsAhead',
  'collection.contract.allowAhead',
  'collection.contract.triggerPreapprovalChoices',
  // D-177 N.11 rule 5 (5.c, slice C) — scoped-grant proposal surface (same
  // reserved prefix — owner-only, never MCP).
  'collection.contract.listScopedGrantSuggestions',
  'collection.contract.acceptScopedGrantSuggestion',
  'collection.contract.dismissScopedGrantSuggestion',
  // D-152 — Settings-only multi-hostname registry surface.
  'collection.hostname.list',
  'collection.hostname.get',
  'collection.hostname.add',
  'collection.hostname.update',
  'collection.hostname.remove',
  'collection.hostname.verifyOwnership',
  // D-235 P1 — bring-your-own-domain DNS preflight.
  'collection.hostname.preflight',
  // D-235 P2 — the composed issuance gate.
  'collection.hostname.issuanceReadiness',
  // The addresses handed out for things someone keeps, and the owner's picks.
  'collection.hostname.addressUses',
  'collection.hostname.setAddressUse',
  // D-425 — what opens under a name.
  'collection.hostname.setProgram',
  // D-129 Phase 1.2 — vendor OAuth code-exchange.
  'collection.connection.completeVendorOAuth',
  // D-148 § A.12 / D-165 enroll-host #1 — vendor OAuth-start.
  'collection.connection.startVendorOAuth',
  'collection.connection.managedOAuth',
  // D-165 slice 3 — owner-bound vendor OAuth result-claim.
  'collection.connection.takeVendorOAuthResult',
  // D-139 P2 — Connection-page UX rpc surfaces.
  'collection.connection.engagementHealth',
  'collection.connection.reprobeEngagementCapabilities',
  // D-122 Phase 4.5 — enrichment substrate rpc.
  'enrichment.upsert',
  'enrichment.list',
  // D-136 §A.11 P7 — quality-vote ingest + unwind.
  'enrichment.vote.write',
  'enrichment.vote.delete',
  'notification.send',
  'mail.get',
  // D-123 Phase 5 — housekeeping execution-mode rpc.
  'housekeeping.config.read',
  'housekeeping.config.write',
  'housekeeping.status.read',
  // D-250 § D7 — the owner's own metrics, read-only.
  'metric.read',
  'metric.publish',
  'metric.unpublish',
  'metric.submit',
  'housekeeping.task.run_now',
  // D-132 P4 — per-topic trust state + pool policy + promotion control.
  'housekeeping.trust.read',
  'housekeeping.trust.write',
  'housekeeping.trust.dismiss_promotion',
  // D-285 — the persisted drift signals. The broadcast is a moment; this is
  // the state behind it, so a client that was not connected when the cycle
  // fired can still see the verdict.
  'housekeeping.drift.read',
  // D-285 follow-up — the owner's dismissal, persisted so it survives a reload.
  'housekeeping.drift.dismiss',
  // D-136 §A.12 P7 — topic-reset rpc (dry-run then confirm).
  'housekeeping.topic.reset',
  // D-136 §A.13.1 P7.G — Settings UI capstone: WS surface for the
  // enrichment registry catalog so the per-topic detail drawer can
  // render coverage_quality + drift + private-topic state without
  // re-implementing the MCP-side handler.
  'housekeeping.registry.describe',
  // D-145 PA11 — LLM result cache stats + Clear-cache action. Drives
  // the "LLM result cache" summary card on Settings → Housekeeping.
  'housekeeping.cache.stats',
  'housekeeping.cache.clear',
  // D-136 §A.13.5 P7.G — per-pair MCP visibility user override CRUD.
  'mcp.visibility.read',
  'mcp.visibility.write',
  // Grant-foundation slice 3 (D-187 amendment) — the unified (contract × grant)
  // matrix CRUD. `contract.grant.` is MCP-reserved (channel isolation).
  'automation.rehearsal.get', 'automation.rehearsal.save', 'automation.rehearsal.test',
  'automation.rehearsal.prepare', 'automation.rehearsal.activate', 'automation.rehearsal.delete',
  'automation.trace.search', 'automation.trace.start', 'automation.trace.get', 'automation.trace.clear',
  'automation.deal_pauses.list', 'automation.deal_pauses.start', 'automation.deal_pauses.resume',
  // D-437 — the owner's long imports. `imports.` is MCP-reserved.
  'imports.list', 'imports.act',
  // D-419 slice 1 — the owner's goals. `goals.` is MCP-reserved.
  'goals.list', 'goals.opportunities', 'goals.get', 'goals.trail', 'goals.choices', 'goals.try_number', 'goals.save', 'goals.start', 'goals.end',
  'goals.delete', 'goals.answer', 'goals.pause', 'goals.go_on', 'goals.tell', 'goals.remove_result', 'goals.keep_automation',
  // D-348 §8 slice 2 — path 1's offers. `automation.arrival_offers.` is MCP-reserved.
  'automation.arrival_offers.expected_files', 'automation.arrival_offers.file_examples',
  'automation.arrival_offers.csv_columns', 'automation.arrival_offers.accept_file',
  'automation.arrival_offers.expect_file', 'automation.arrival_offers.stop_expecting_file',
  'automation.arrival_offers.list', 'automation.arrival_offers.never', 'automation.arrival_offers.arm',
  // D-348 §8.8 slice 4c — path 2's suggestions. `automation.arrival_suggestions.` is MCP-reserved.
  'automation.arrival_suggestions.list', 'automation.arrival_suggestions.answer', 'automation.arrival_suggestions.automate',
  // D-410 slice 4a — an AI automation's case: read, take over, hand back. `ai_automation.` is MCP-reserved.
  'ai_automation.case.get', 'ai_automation.case.take_over', 'ai_automation.case.hand_back',
  'ai_automation.request.check', 'ai_automation.request.preview', 'ai_automation.request.refine', 'ai_automation.request.rehearse', 'ai_automation.request.activate',
  'ai_automation.request.reply', 'ai_automation.request.monitor', 'ai_automation.request.growth', 'ai_automation.request.github',
  'ai_automation.request.suggestions', 'ai_automation.request.history',
  'ai_automation.request.discard', 'ai_automation.request.control', 'ai_automation.request.status',
  // D-410 slice 12e, its fifth part — a tenant's request the owner says is done.
  'ai_automation.case.visit_cancelled',
  'ai_automation.case.done',
  // D-410 slice 4a, part 2's last step — every ask of one kind, approved at once.
  'ai_automation.asks.approve',
  // D-410 slice 4b — an AI automation's log, a page at a time.
  'ai_automation.cases.list', 'ai_automation.case.history',
  'ai_automation.cases.live', 'ai_automation.case.explain_mail', 'ai_automation.case.alternatives',
  'ai_automation.playbook.results',
  'ai_automation.playbooks.list', 'ai_automation.playbooks.save', 'ai_automation.playbook.versions', 'ai_automation.playbook.draft',
  'ai_automation.case.change_reminder',
  'ai_automation.cases.attention', 'ai_automation.case.offer',
  'ai_automation.log.list',
  // D-410 slice 4b — an AI automation's What it does, and each AI automation's line on the Set up page.
  'ai_automation.what_it_does', 'ai_automation.setup',
  // D-410 ruling 17, part 4c — what a change would let an AI automation's records start, before it goes.
  'ai_automation.record_starts.preview',
  // D-410 ruling 25, part 5e — a sales automation's price source: tried on an email, and kept once its try holds.
  'ai_automation.price_source.try', 'ai_automation.price_source.set',
  // D-410 slice 7, part 3 — an AI automation's learned rules, and End rule.
  'ai_automation.learned.list', 'ai_automation.learned.end', 'ai_automation.action.wrong_call',
  // D-410 slice 9, the Automation page's half — what each preset would have done, for an automation's grid.
  'ai_automation.rehearsal.presets',
  // D-410 slice 9, part 3 — what an automation knows and reads, for its settings.
  'ai_automation.knowledge.read',
  // D-410 slice 10 — every call held for its time, for Today.
  'ai_automation.waiting.list',
  // D-410 part 5c, step 4a — what a booking app can book, for where an automation's bookings go.
  'ai_automation.booking.types', 'ai_automation.template.suggest',
  // D-410 slice 10, part 4 — Auto switched on: its review, its switch, and Turn off Auto.
  'ai_automation.auto.review', 'ai_automation.auto.switch_on', 'ai_automation.auto.turn_off',
  // …and what an automation's limits follow, for its settings.
  'ai_automation.limits.history',
  // …and the messages its Notify first cells wait for.
  'ai_automation.notify_first.messages',
  // D-410 slice 12b, its fourth part — the mailboxes an automation's invoice reminders may go from.
  'ai_automation.invoice_reminders.mailboxes',
  // D-410 slice 12e, its fifth part — what an automation's tenants' setting offers: Rental Book, and rent's mailboxes.
  'ai_automation.tenant_requests.offers',
  'contract.regression.get', 'contract.regression.save', 'contract.regression.restore', 'contract.regression.test',
  'contract.regression.prepare', 'contract.regression.activate', 'contract.regression.delete',
  'contract.grant.read',
  'contract.grant.read_by_entry',
  'contract.grant.write',
  // D-339 slice 12a — the owner's chats' Body numbers switch.
  'contract.grant.body_numbers.read',
  'contract.grant.body_numbers.write',
  // D-163 Slice C — Settings → Notifications surface.
  // Per-pair only; namespace excluded from MCP catalog by ratchet
  // (`notifications.` in MCP_RESERVED_RPC_PREFIXES).
  'notifications.browser_reminders.status',
  'notifications.browser_reminders.key',
  'notifications.browser_reminders.enable',
  'notifications.browser_reminders.disable',
  'notifications.browser_approvals.status',
  'notifications.browser_approvals.key',
  'notifications.browser_approvals.enable',
  'notifications.browser_approvals.disable',
  'notifications.describe',
  'notifications.set_channel',
  'notifications.set_verification_phrase',
  // D-169 P1 — per-bridge sub-row surface for Settings → Notifications.
  // Shares the `notifications.` reserved-prefix ratchet so MCP-channel
  // agents cannot read / write the per-bridge mode flags.
  'notifications.describe_bridges',
  'notifications.set_bridge_mode',
  // D-169 P2 Slice 4 — caller's own bridge mode (self-scoped, ctx-keyed).
  // Shares the `notifications.` reserved-prefix ratchet (MCP-channel
  // agents cannot read per-bridge mode flags). The bridge side panel
  // calls this to gate its approval-card rendering on its own approval
  // mode.
  'notifications.my_bridge_mode',
  // D-169 P1 — rich server status snapshot. Bridge side-panel section
  // #1 (N.5) reads on mount + each periodic refresh; webclient server
  // dashboard adopts the same rpc when it ships (O-7). Reserved local-
  // UI / local-bridge via `system.` prefix in
  // MCP_RESERVED_RPC_PREFIXES.
  'system.status',
  // D-169 P2 — bridge side-panel historical-view reads (N.5 #2/#3/#4),
  // fetched on side-panel mount + bridge reconnect (cursorless re-fetch,
  // spec § A.5 / DL-6). Thin reads over the D-120 audit log + D-158 ask
  // store; local-UI only (omitted from MCP_TOOL_CATALOG, same posture as
  // `system.status`).
  'execution.recent',
  // D-174 Runs/Audit read seam for the webclient `#runs` route.
  'execution.list',
  'execution.search',
  'execution.get',
  // D-410 ruling 22, step 3a — who let a chain's held actions through.
  'execution.decisions.get',
  'execution.done.list',
  // D-410 ruling 23, step 23c — Needs you's stalled workflows, and Close.
  'execution.workflows.stalled',
  'execution.workflows.close',
  'execution.workflows.replay',
  'execution.workflows.get',
  'execution.workflows.list',
  'execution.keep',
  'execution.approval.request_again',
  'execution.retry.prepare',
  'execution.action.get',
  'execution.action.list',
  // D-181 slice 4 — long-op live-control surface (active-list read + the
  // three queue/kill mutators). Owner-only; reserved out of MCP via the
  // `execution.` prefix in MCP_RESERVED_RPC_PREFIXES.
  'execution.active',
  'execution.tool_call.dismiss',
  'execution.kill',
  'execution.cancel',
  'execution.promote',
  // D-172 resumable uploads — webclient control plane (binary chunks ride the
  // dedicated `/ws/upload` socket, not rpc).
  'upload.create',
  'upload.probe',
  'upload.finalize',
  'upload.delete',
  'notification.recent',
  'notification.pending_asks',
  // D-169 P2 Slice 3 — bridge approval-card submit funnel into the
  // notification block (`submitAnswer`, first-answer-wins dedup). Local-UI
  // only (omitted from MCP_TOOL_CATALOG, same posture as the reads above).
  'notification.submitAnswer',
  // D-335 slice Z — the secret a browser step waits for, given from its ask's card. Local-UI only.
  'notification.giveSecret',
  'notification.askHiddenValues',
  // D-145 PA10 follow-on — Settings → Packs install rpc.
  // Per-pair only; namespace excluded from MCP catalog by ratchet
  // (`packs.` in MCP_RESERVED_RPC_PREFIXES) so MCP-channel agents
  // cannot ship attacker-controlled SI rules / body grants / recipes.
  'packs.install',
  'packs.update.get',
  'packs.update.stage',
  'packs.update.test',
  'packs.update.apply',
  'packs.update.release',
  'packs.update.restore',
  'packs.install_preview',
  'packs.reconnect_later',
  // Install seam 5c — pack install BY SLUG from the marketplace (the apex
  // `#packs/<slug>` detail/consent handoff + in-app Discover). Same `packs.`
  // reserved-prefix gate as `packs.install`.
  'packs.installBySlug',
  // Add-a-pack (a3efa387) — manifest-only preview for the paste-a-slug flow.
  // MUST be listed here so the ws-server boot guard accepts its wired handler
  // (`SERVER_RPC_METHOD_SET` derives from this array); same `packs.`
  // reserved-prefix gate keeps it off the MCP catalog.
  'packs.resolveBySlug',
  'packs.list',
  'packs.unrunnable',
  // D-321 slice 3 — whether each installed pack's programs are ready.
  'packs.tool_status',
  'packs.uninstall',
  'packs.uninstall_preview',
  'packs.removal.review',
  'packs.removal.apply',
  'packs.connections.replace.inspect',
  'packs.connections.replace.review',
  'packs.connections.replace.rollback',
  'packs.connections.replace.apply',
  'packs.repair.inspect',
  'packs.repair.review',
  'packs.repair.apply',
  'packs.connections.access',
  'packs.connections.list',
  'packs.connections.add',
  'packs.connections.remove',
  'packs.connections.set_default',
  'packs.connections.recipe',
  'packs.connections.removal',
  'packs.connections.signins',
  'packs.connections.add_many',
  // D-170 — ingredient-authoring install / uninstall. Per-pair only;
  // `ingredient.` in MCP_RESERVED_RPC_PREFIXES so MCP-channel agents
  // cannot author / install / uninstall their own capability surface.
  'ingredient.install',
  'ingredient.uninstall',
  'ingredient.copies.list',
  // D-170 N.4 / N.15 / #2 — authoring-side draft store +
  // test-before-save preview/decompose.
  // Same `ingredient.` reserved-prefix posture (MCP agents cannot author /
  // preview their own capability surface).
  'ingredient.draft.save',
  'ingredient.draft.list',
  'ingredient.draft.get',
  'ingredient.draft.delete',
  'ingredient.draft.edit',
  'ingredient.compose.decompose',
  'ingredient.saveAsNew',
  'ingredient.preview',
  // D-145 PA11 — Settings → Work Entities Source management.
  'work_entity.source.list',
  // D-174 #22 — work-entity warehouse CRUD + timeline read (Data route).
  'work_entity.linked_from',
  'work_entity.meeting_note.get',
  'work_entity.meeting_note.change',
  'work_entity.search',
  'work_entity.project.attention',
  'work_entity.project.items',
  'work_entity.project.copy.source',
  'work_entity.project.copy.create',
  'work_entity.project.copy.export',
  'work_entity.project.copy.import',
  'work_entity.project.closeout.review',
  'work_entity.project.closeout.apply',
  'work_entity.project.closeout.history',
  'work_entity.project.replan.review',
  'work_entity.project.replan.apply',
  'work_entity.project.work_hold.review',
  'work_entity.project.work_hold.apply',
  'work_entity.project.date_plan.read',
  'work_entity.project.date_plan.save',
  'work_entity.project.conversations.list',
  'work_entity.project.conversations.link',
  'work_entity.project.conversations.unlink',
  'work_entity.project.files.list',
  'work_entity.project.files.attach',
  'work_entity.project.files.detach',
  'work_entity.note.files.list',
  'work_entity.note.files.attach',
  'work_entity.note.files.detach',
  'work_entity.project.time.read',
  'work_entity.project.time.estimate',
  'work_entity.list',
  'work_entity.get',
  'work_entity.note.share.review',
  'work_entity.note.share.create',
  'work_entity.note.share.revoke',
  'work_entity.note.versions.list',
  'work_entity.note.versions.preview',
  'work_entity.note.versions.restore',
  'work_entity.note.procedures.read',
  'work_entity.note.procedures.list',
  'work_entity.note.procedures.approve',
  'work_entity.note.procedures.acknowledgments.list',
  'work_entity.note.procedures.acknowledgments.send',
  'work_entity.note.append.review',
  'work_entity.note.append.apply',
  'work_entity.note.shared_append',
  'work_entity.note.task_tracking.review',
  'work_entity.note.task_tracking.apply',
  'work_entity.note.task_tracking.start',
  'work_entity.note.markdown_import.preview',
  'work_entity.note.markdown_import.apply',
  'work_entity.note.markdown_import.relink',
  'work_entity.upsert',
  'work_entity.task.mark_done',
  'work_entity.task.checklist.set_checked',
  'work_entity.task.repeat.change',
  'work_entity.task.deadlines.review',
  'work_entity.task.deadlines.apply',
  'work_entity.task.date_batch.write',
  'work_entity.task.date_batch.review',
  'work_entity.task.date_batch.undo',
  'work_entity.task.pending_title.review',
  'work_entity.task.pending_title.use_source',
  'work_entity.task.time.read',
  'work_entity.task.time.pending',
  'work_entity.task.time.engagements',
  'work_entity.task.time.move_review',
  'work_entity.task.time.split_review',
  'work_entity.task.time.change',
  'work_entity.task.updates.add',
  'work_entity.task.handoff.read',
  'work_entity.task.handoff.create',
  'work_entity.task.handoff.revoke',
  'work_entity.task.handoff.batch.review',
  'work_entity.task.handoff.batch.create',
  'work_entity.task.handoff.batch.revoke',
  'work_entity.task.duplicates.review',
  'work_entity.task.duplicates.change',
  'work_entity.commitment.fulfill',
  'work_entity.commitment.cancel',
  'work_entity.commitment.reopen',
  'work_entity.refund_credits.read',
  'work_entity.refund_credits.change',
  'work_entity.delete',
  'work_entity.deleted.list',
  'work_entity.deleted.restore',
  // Accepted visitor intake responses — owner Data browser only.
  'form_response.list',
  'form_response.get',
  'form_response.set_state',
  'form_response.update',
  'form_response.export',
  'form_response.batch.list',
  'form_response.batch.preview',
  'form_response.batch.start',
  'form_response.batch.retry',
  'form_response.batch.stop',
  // D-221 — owner-only pack Records explorer and lifecycle controls.
  'records.namespace.list',
  'records.kind.list',
  'records.search',
  'records.get',
  'records.field_edit.review',
  'records.field_edit.apply',
  'records.duplicates.list',
  'records.duplicates.review',
  'records.duplicates.merge',
  'records.duplicates.undo',
  'records.recipe_batch.list',
  'records.recipe_batch.preview',
  'records.recipe_batch.start',
  'records.recipe_batch.retry',
  'records.recipe_batch.stop',
  'records.expense_claims.overview', 'records.expense_claims.read', 'records.expense_claims.create', 'records.expense_claims.change',
  'records.invoice_hours.unbilled',
  'records.invoice_hours.engagements',
  'records.invoice_hours.review',
  'records.invoice_hours.apply',
  'records.retainers.engagements',
  'records.retainers.review',
  'records.retainers.save',
  'records.retainers.close',
  'records.retainers.reminders',
  'records.retainers.dismiss',
  'records.import_undo.latest',
  'records.import_undo.review',
  'records.import_undo.apply',
  'records.decision_watch.accounts',
  'records.decision_watch.read',
  'records.decision_watch.change',
  'records.decision_watch.reviews',
  'records.delete',
  'records.trash.move',
  'records.trash.list',
  'records.trash.restore',
  'records.trash.purge',
  'records.quota.set',
  'records.quota.set_global',
  'records.retention.list',
  'records.retention.set',
  'records.retention.run',
  'records.export',
  'storage.kinds.read',
  'storage.purge.preview',
  'storage.purge.run',
  'storage.copies.keep_from',
  'records.outbox.list',
  'records.changes.list',
  'records.related.list',
  'records.related.link',
  'records.related.unlink',
  'records.changes.history',
  'records.changes.review',
  'records.outbox.retire',
  'records.purge',
  'records.accounting.audit',
  'records.accounting.repair',
  'data.timeline',
  'data.file.read',
  'data.file.attachments.preview',
  'data.file.attachments.convert',
  'data.file.attachments.ocr',
  'data.file.attachments.sources',
  'data.file.attachments.remote.list',
  'data.file.attachments.remote.get',
  'data.file.attachments.import',
  'data.file.attachments.cloud_update',
  'data.file.attachments.conversation',
  'data.file.attachments.list',
  'data.file.attachments.get',
  'data.file.usage',
  'data.file.rename',
  'data.file.mutate',
  'data.file.versions.restore',
  'data.file.versions.text',
  'data.file.download_links.list',
  'data.file.download_links.list_active',
  'data.file.download_links.create',
  'data.file.download_links.create_recipient',
  'data.file.download_links.revoke',
  'data.file.download_links.create_set',
  'data.file.download_links.revoke_set',
  'data.file.download_links.replace_set_version',
  'data.file.recipe_batch.list',
  'data.file.recipe_batch.preview',
  'data.file.recipe_batch.start',
  'data.file.recipe_batch.stop',
  'data.mirror.search',
  'data.contact.engagements.list',
  'server.getBootstrap',
  'server.stageBootstrap',
  'server.requestRestart',
  'server.getStatus',
  'server.setPaused',
  'server.getPauseState',
  'server.setQualitySwitch',
  'server.getQualitySwitches',
  'server.getOAuthClientConfig',
  'server.getOAuthAppConfig',
  'server.oauthApps',
  'server.setOAuthAppConfig',
  'server.clearOAuthAppConfig',
  'server.runPressureReclaim',
  'server.setPressureOverride',
  'server.requestShutdown',
  'server.getLifecycleState',
  'server.resetCrashLoop',
  'collection.list',
  'collection.search',
  'collection.searchAll',
  'collection.get',
  'collection.runRetention',
  'collection.listEndpoints',
  'collection.mail.enrollOAuth',
  'collection.mail.enrollManagedOAuth',
  // D-177 N.12 — `collection.mail.send` is DELIBERATELY ABSENT from the
  // wire method set: outbound mail is a side-effecting action, and every
  // action is gated at the ONE enforcement boundary (the gateway, via the
  // contract's per-entity_action policy). The `recued/mail-send` kernel
  // ingredient is the gated entry point (the outbound-send escalation in
  // `preflight-gate.ts` lifts it to `ask`); the server-side
  // `handleCollectionMailSend` is the gateway's INTERNAL executor, called
  // directly by the kernel `mailSend` dispatcher AFTER the gate decides —
  // never reachable as a wire rpc (no paired client, no MCP). Re-adding it
  // here would re-open a trust-bypass; the d-177-n12 ratchet test fails if
  // it ever returns to the wire surface or the MCP catalog.
  // D-127 wire-up — IMAP enroll + listing for picker resolution
  'collection.mail.enrollImap',
  'collection.mail.enrollSmtp',
  'collection.mail.updateCredentials',
  'collection.mail.list',
  'collection.mail.message.get',
  'collection.mail.message.attachments',
  'collection.mail.message.attachment.version',
  'collection.mail.message.updateState',
  'collection.mail.message.move',
  'collection.mail.labels.list',
  'collection.mail.message.updateLabels',
  'collection.mail.conversation.get',
  'collection.mail.inbox.all',
  'collection.mail.inbox.list',
  'collection.mail.conversation.snooze',
  'collection.mail.conversation.attachments',
  'collection.mail.delete',
  'collection.mail.resync',
  'collection.mail.sync_watch.set',
  'collection.mail.first_read.set',
  'collection.mail.history.set',
  'collection.mail.sent_mail.add',
  'collection.mail.chat_door.get',
  'collection.mail.chat_door.set',
  'collection.mail.chat_door.check',
  'collection.mail.chat_door.recent',
  'collection.mail.checker_pin.get',
  'collection.mail.checker_pin.set',
  // D-120 Phase 7 — unified memory export pair. D-157 P0 deleted the
  // legacy `audit.*` read-rpc family, leaving these two.
  'audit.export.estimate',
  'audit.export.page',
  // D-198 — owner-trusted memory management over the D-120 data.memory.*
  // store. Handlers wired in Slice 1+; declared here so the surface is
  // complete. In-array-without-handler is boot-safe: ws-server's wire check
  // rejects only a WIRED method missing from the set, never the reverse
  // (db-less harnesses rely on that direction).
  'memory.list',
  'memory.get',
  'memory.create',
  'memory.update',
  'memory.delete',
  'memory.import',
  'memory.restore',
  'memory.replace',
  'memory.revoke',
  'memory.unrevoke',
  'memory.saves',
  'memory.claims',
  'memory.claim_counts',
  'triggers.list',
  'triggers.create',
  'triggers.update',
  'triggers.delete',
  'triggers.createElementWatch',
  'collection.resync',
  'collection.deleteRecord',
  // Phase 7 (D-110) — file-adapter enroll family + cross-type list.
  'collection.file.enroll',
  'collection.file.update',
  'collection.file.folder_path.preview',
  'collection.file.folder_path.apply',
  'collection.file.delete',
  'collection.file.resync',
  'collection.file.document.search',
  'collection.file.document.result',
  'collection.listInstances',
  // D-117 Phase 7 — calendar enroll family.
  'collection.calendar.enrollOAuth',
  'collection.calendar.enrollManagedOAuth',
  // ⚠ Adding a method to the `ServerRpcRegistry` TYPE above is not enough — this
  // runtime list is a second, independent source of truth, and `ws-server.ts`
  // THROWS at wire time for a handler whose method is missing here. A type-only
  // addition therefore typechecks clean, passes every handler unit test, and
  // then refuses to boot the server.
  'collection.calendar.attachGraphGrant',
  'collection.calendar.enrollBasic',
  'collection.calendar.feed.preview',
  'collection.calendar.feed.enroll',
  'collection.calendar.updateCredentials',
  'collection.calendar.list',
  'collection.calendar.event.get',
  'collection.calendar.event.needs_reply',
  'collection.calendar.event.time_block.review',
  'collection.calendar.event.time_block.save',
  'collection.calendar.event.linked_time.list',
  'collection.calendar.event.linked_time.review',
  'collection.calendar.event.linked_time.move',
  'collection.calendar.event.overlaps',
  'collection.calendar.event.availability',
  'collection.calendar.booking.conflicts',
  'collection.calendar.event.destinations',
  'collection.calendar.event.create',
  'collection.calendar.event.import.review',
  'collection.calendar.event.import.apply',
  'collection.calendar.event.update',
  'collection.calendar.event.respond',
  'collection.calendar.event.delete',
  'collection.calendar.event.checkDeletion',
  'collection.calendar.event.series.change',
  'collection.calendar.update',
  'collection.calendar.delete',
  'collection.calendar.resync',
  'collection.calendar.reauth',
  'server.archive.export',
  'server.archive.destinations',
  'server.archive.backups',
  'server.archive.integrity.get',
  'server.archive.integrity.save',
  'server.archive.health.get',
  'server.archive.health.save',
  'server.archive.watchdog.drill.start',
  'server.archive.watchdog.drill.update',
  'server.archive.watchdog.get',
  'server.archive.watchdog.save',
  'server.archive.drills',
  'server.archive.drill.start',
  'server.archive.drill.cancel',
  'server.archive.drill.cleanup',
  'server.archive.notes.open',
  'server.archive.notes.search',
  'server.archive.notes.preview',
  'server.archive.notes.recover',
  'server.archive.notes.close',
  'server.archive.files.search',
  'server.archive.files.recover',
  'server.archive.unattended.get',
  'server.archive.unattended.save',
  'server.archive.backup.check',
  'server.archive.backup.retrieve',
  'server.archive.status',
  'server.archive.import',
  'server.archive.import_status',
  // M4b.1 — archive upload control plane (chunk bytes ride the dedicated binary
  // `/ws/archive-upload` socket, not rpc). Owner-only; off MCP by omission.
  'server.archive.upload.create',
  'server.archive.upload.probe',
  'server.archive.upload.finalize',
  'server.archive.upload.delete',
  // D-145 PB12 — S2S Preview consumer rpc. `s2s_preview.build`
  // strict-picks raw input through the per-kind `fields_visible`
  // closed list + per-kind transformation, persists the packet
  // under an opaque access token, emits `redacted_packet.built`
  // audit. `s2s_preview.consume` validates the token, checks
  // expiry, returns the persisted packet, emits
  // `redacted_packet.accessed` audit.
  's2s_preview.build',
  's2s_preview.consume',
  // D-137 P1 — AI Chat (Wire A). Ten methods; mirrors the closed
  // `CHAT_RPC_METHODS` list in `../chat.ts`. Substrate-level
  // registration; the per-method handlers land in the next P1 slice
  // (`backend/server/src/chat-handler.ts`). The contracts-side
  // ratchet (`__tests__/d-137-phase-1-chat.test.ts`) asserts the
  // closed list shape; a ratchet in this file asserts the dispatcher's
  // known-method set carries every chat method.
  'chat.sessions.list',
  'chat.messages.search',
  'chat.session.get',
  'chat.session.changes',
  'chat.session.mark_seen',
  'chat.session.create',
  'chat.session.branch',
  'chat.session.rename',
  'chat.session.delete',
  'chat.session.export',
  'chat.egress.list',
  'chat.egress.get',
  'chat.deliveries.list', 'chat.delivery.retry', 'chat.delivery.skip', 'chat.messenger.connect',
  'chat.messenger.status',
  'chat.schedule.event_follow_up',
  'chat.schedules.list',
  'chat.schedule.create',
  'chat.schedule.update',
  'chat.schedule.pause',
  'chat.schedule.resume',
  'chat.schedule.remove',
  'chat.schedule.run_now',
  'chat.schedule.preview',
  'chat.schedule.skip_preview',
  'chat.schedules.bulk.preview',
  'chat.schedules.bulk.apply',
  'chat.schedule.pause_preview',
  'chat.schedule.pause_until',
  'chat.schedule.runs.list',
  'chat.schedule.skip_next',
  'chat.schedule.undo_skip',
  'chat.turns.list',
  'chat.draft.get',
  'chat.draft.save',
  'chat.draft.discard',
  'chat.turn.withdraw',
  'chat.turn.cancel',
  'chat.turn.retry',
  'chat.send',
  'chat.send_read_only',
  'chat.send_revision',
  'chat.data_diagnosis.resolve',
  'chat.plans.pending.list',
  'chat.plan.approve',
  'chat.plan.cancel',
  'chat.plan.request_revision',
  'chat.execution.feedback',
  'chat.execution.feedback.retract',
  'chat.execution.diagnostics',
  // D-219 item 2 — the owner-facing corpus view + its unlearn.
  'chat.execution.learned',
  'chat.execution.forget',
  'chat.execution.draft_recipe',
  'chat.execution.authored',
  // D-335 slice W4 — a kept browser flow's forget, and its recipe.
  'chat.execution.browser_flow.forget',
  'chat.execution.browser_flow.recipe',
  // D-402 slice A4 — "Make a recipe" on a request in the chat.
  'chat.execution.request_recipe',
  // D-402 slice E4b — "Carry on in Chat" from a run a hand-off stopped.
  'chat.execution.carry_on',
  'chat.session.set_picker',
  'chat.session.set_model_pref',
  // D-167 chat provider-threading — override lifecycle + global default.
  'chat.session.clear_model_pref',
  'chat.default_model_pref.get',
  'chat.default_model_pref.set',
  'chat.rolling_brief.get',
  'chat.rolling_brief.set',
  'chat.install_offers.get',
  'chat.install_offers.set',
  // D-404 slice B1 — which steps under chat answers have landed.
  'chat.next_steps.state',
  // D-405 slice 3 — "Not now" on a hint under a chat answer.
  'chat.hints.list',
  'chat.hints.not_now',
  'chat.hints.restore',
  // D-405 slice 4 — the Set up page's mail, calendar and files.
  'chat.setup.features',
  'chat.session.brief.get',
  'chat.session.brief.clear',
  // D-137 W2.3 § A.1.1 + § A.10 — Mary's per-connection MCP tool
  // annotation. Three methods; substrate ships persisted-annotation
  // CRUD + broadcast + audit. The MCP probe wiring (which populates
  // `tools_list_cache` automatically) lands in a later slice; until
  // then the rpc accepts caller-supplied descriptors so Settings UI +
  // tests can populate the substrate.
  'chat.connection_mcp.list',
  'chat.connection_mcp.get',
  'chat.connection_mcp.set',
  // D-137 P5 follow-on § A.9 — Inbound MCP token registry. Six
  // methods; reserved for local-UI only (`chat.inbound_token.` is in
  // `MCP_RESERVED_RPC_PREFIXES`). The verifier swap-in at the MCP
  // HTTP port handler shares the same `SqliteMcpInboundTokenStore`
  // these handlers persist through.
  'chat.inbound_token.list',
  'chat.inbound_token.get',
  'chat.inbound_token.issue',
  'chat.inbound_token.update_grants',
  // D-171 slice 3 — rebind the bound `contract_id` in place (lazy cap/expiry).
  'chat.inbound_token.update_contract',
  'chat.inbound_token.revoke',
  'chat.inbound_token.delete',
  // D-171 slice 2c — the grant checklist's live self tool catalog (read-only;
  // local-UI only via the `chat.inbound_token.` reserved prefix).
  'chat.inbound_token.tool_catalog',
  // D-148 W3.FU — Per-path Exposure state mutators (local-UI only;
  // namespace excluded from MCP catalog by ratchet — see
  // `packages/contracts/src/mcp-tool-catalog.ts`).
  'exposure.apply_preset',
  'exposure.set_path_resolution',
  'exposure.set_public_mcp_acknowledgement',
  // R26.2 Delta 1 — exposure read (cold-load hydration for the grid).
  'exposure.get',
  // R26.2 Delta 2 — apex (`GET /`) serving-mode setter.
  'exposure.set_apex',
  // D-148 follow-up #4 — BYO cert upload rpc surface for the
  // Settings → Server → TLS Certificates page (W3.8). Reserved for
  // local-UI only — `tls_domain.*` is in `MCP_RESERVED_RPC_PREFIXES`.
  'tls_domain.upload',
  'tls_domain.remove',
  'tls_domain.list',
  // D-148 follow-up #5 — Pro auto-managed `<handle>.recued.net`
  // unbind rpc. Reserved for local-UI only — `pro_acme.` is in
  // `MCP_RESERVED_RPC_PREFIXES`.
  'pro_acme.unbind',
  // D-149 P3 § A.3 — Public Reception registry rpc surface;
  // reserved for local-UI only — `reception.` is in
  // `MCP_RESERVED_RPC_PREFIXES`. The closed list mirrors
  // `RECEPTION_RPC_METHODS` (a P3 ratchet test asserts both lists
  // agree).
  'reception.endpoints.list',
  'reception.endpoint.preview_draft',
  'reception.endpoint.create',
  'reception.document_upload.get',
  'reception.document_upload.expiring',
  'reception.document_upload.change',
  'reception.file_version_request.get',
  'reception.file_version_request.change',
  'reception.document_checklist.get',
  'reception.document_checklist.change',
  'reception.document_checklist.monthly_get',
  'reception.document_checklist.monthly_change',
  'reception.endpoint.rotate_token',
  'reception.endpoint.enable',
  'reception.endpoint.disable',
  'reception.endpoint.revoke',
  'reception.endpoint.extend',
  'reception.endpoint.set_calendar_check',
  'reception.booking_cover.review',
  'reception.booking_cover.apply',
  'reception.endpoint.set_intake_details',
  'reception.endpoint.access_log',
  // D-200 Slice 6g.3 — paired-client intake-form/recipe authoring.
  'reception.intake_recipe_pair.get',
  'reception.intake_recipe_pair.bind',
  'reception.intake_recipe_pair.configure',
  'reception.intake_recipe_pair.clear',
  // D-210 step 2a — the record read surface. Admin-only like every `reception.` method; the
  // reserved prefix keeps it off MCP.
  'reception.record.list',
  'reception.record.open',
  'reception.signoff.quotes',
  'reception.signoff.resume',
  'reception.signoff.link.check',
  'reception.signoff.completion.resume',
  'reception.signoff.prepare',
  'reception.signoff.prepare_addition',
  'reception.signoff.publish',
  'reception.signoff.list',
  'reception.jobs.receivables',
  'reception.jobs.timeline',
  'reception.jobs.closeout.get',
  'reception.jobs.archive',
  'reception.jobs.restore',
  'reception.jobs.list',
  'reception.jobs.project.start',
  'reception.intake_replies.list',
  'reception.intake_replies.read',
  'reception.intake_replies.settings',
  'reception.intake_replies.change',
  'reception.jobs.purchase.list',
  'reception.jobs.purchase.change',
  'reception.jobs.purchase.comparisons.list',
  'reception.jobs.purchase.comparisons.change',
  'reception.jobs.balance.preview',
  'reception.jobs.balance.issue',
  'reception.accounts.list',
  'reception.accounts.get',
  'reception.accounts.work',
  'reception.accounts.save',
  'reception.accounts.contact.get',
  'reception.accounts.contact.set',
  'reception.accounts.statement',
  'reception.accounts.statement.draft',
  'reception.accounts.payment.reminders.get',
  'reception.accounts.payment.reminders.set',
  'reception.accounts.payment.reminders.list',
  'reception.accounts.payment.reminders.draft',
  'reception.accounts.payment.correction.prepare',
  'reception.accounts.payment.correction.history',
  'reception.accounts.payment.prepare',
  'reception.accounts.payment.history',
  'reception.accounts.payment.receipt',
  'reception.accounts.payment.receipt.draft',
  'reception.jobs.payment.statement',
  'reception.jobs.payment.statement.draft',

  'reception.signoff.cancel',
  'reception.signoff.receipt',
  'reception.signoff.completion.prepare',
  'reception.signoff.completion.publish',
  'reception.signoff.completion.list',
  'reception.signoff.completion.cancel',
  'reception.signoff.payment.history',
  'reception.signoff.payment.receipt',
  'reception.signoff.payment.receipt.draft',
  'reception.signoff.invoice.credit.prepare',
  'reception.signoff.invoice.credit.history',
  'reception.signoff.invoice.credit.copy',
  'reception.signoff.invoice.credit.correction.prepare',
  'reception.signoff.invoice.credit.correction.history',
  'reception.signoff.refund.prepare',
  'reception.signoff.refund.correction.prepare',
  'reception.signoff.refund.correction.history',
  'reception.signoff.refund.history',
  'reception.signoff.refund.copy',
  'reception.signoff.refund.receipt.draft',
  'reception.signoff.payment.correction.prepare',
  'reception.signoff.payment.correction.history',
  'reception.signoff.payment.reminders.get',
  'reception.signoff.completion.reminders.get',
  'reception.signoff.payment.reminders.set',
  'reception.signoff.completion.reminders.set',
  'reception.signoff.payment.reminders.list',
  'reception.signoff.completion.reminders.list',
  'reception.signoff.payment.reminders.draft',
  'reception.signoff.completion.reminders.draft',
  'reception.signoff.reminders.get',
  'reception.signoff.reminders.set',
  'reception.signoff.reminders.list',
  'reception.signoff.reminders.draft',
  // D-210 Appendix B — mint an on-the-go reschedule link. Admin-only; reserved prefix.
  'reception.manage.mint',
  'reception.lookup.revoke',
  // D-200 Slice 6g.14 — exact-submission recovery remains owner-local.
  'reception.calendar_busy.state',
  'reception.calendar_busy.preview',
  'reception.calendar_busy.create',
  'reception.calendar_busy.link',
  'reception.calendar_busy.revoke',
  'reception.availability_poll.get',
  'reception.availability_poll.list',
  'reception.availability_poll.create',
  'reception.availability_poll.link',
  'reception.availability_poll.close',
  'reception.availability_poll.choose',
  'reception.availability_poll.draft',
  'reception.availability_poll.reschedule',
  'reception.session_signup.events',
  'reception.session_signup.list',
  'reception.session_signup.get',
  'reception.session_signup.create',
  'reception.session_signup.release',
  'reception.session_signup.move',
  'reception.session_signup.set_attendance',
  'reception.session_signup.offer_next',
  'reception.session_signup.close',
  'reception.session_signup.pages',
  'reception.booking_waitlist.get',
  'reception.booking_waitlist.set_enabled',
  'reception.booking_waitlist.offer',
  'reception.booking_waitlist.draft_email',
  'reception.form_correction.list',
  'reception.form_correction.get',
  'reception.form_correction.create',
  'reception.form_correction.apply',
  'reception.form_correction.cancel',
  'reception.intake_details.list',
  'reception.intake_details.get',
  'reception.intake_details.review',
  'reception.program.list',
  'reception.program.set',
  'reception.program.remove',
  'reception.staff.list',
  'reception.staff.set',
  'reception.staff.remove',
  'reception.emergency_disable_all',
  // D-149 P4 § A.5.1 — singleton config rpcs (admin-only; `reception.`
  // reserved prefix keeps them off MCP).
  'reception.page.get',
  'reception.page.upsert',
  // D-149 P12 § A.20.5 — Abuse Inbox rpc trio (admin-only; `reception.`
  // reserved prefix keeps them off MCP).
  'reception.abuse_inbox.list',
  'reception.abuse_inbox.ban_ip',
  'reception.abuse_inbox.unban_ip',
  // D-149 follow-on § A.10 — Templates browser wire (admin-only; `reception.`
  // reserved prefix keeps it off MCP).
  'reception.template.list',
  'reception.approval.targets',
  // D-151 P2 — intent-first Compose proposal (admin-only; server-side AI
  // through `executeRecuedRequest`, never webclient-side engine code).
  'reception.compose.propose',
  // D-173 N.2 — Reception Inbox rpc trio (admin-only; `reception.` reserved
  // prefix keeps them off MCP). Routes the review-then-approve inbox;
  // `approve` is the sole `checkpoint.arg_overrides` writer (N.5 boundary).
  'reception.inbox.list',
  'reception.inbox.approve',
  'reception.inbox.reject',
  // 2026-11-28 (D-173 D10) — keep a turned-away request; export them; remove one.
  'reception.inbox.keep',
  'reception.inbox.export',
  'reception.inbox.remove',
  // D-175 P5 — recued.com account binding pair-RPC. Reserved local-UI
  // only — `account.` is in `MCP_RESERVED_RPC_PREFIXES` (the MCP ratchet
  // asserts the prefix stays reserved).
  'account.bind',
  'account.unbind',
  'account.bindingStatus',
  // D-175 P8 — Pro convenience status. Reserved local-UI only —
  // `pro_convenience.` is in `MCP_RESERVED_RPC_PREFIXES` (the MCP ratchet
  // asserts the prefix stays reserved).
  'pro_convenience.status',
  // R27 delta-B — user-initiated DDNS pause/resume. Reserved local-UI /
  // owner only — `ddns.` is in `MCP_RESERVED_RPC_PREFIXES` (the MCP ratchet
  // asserts the prefix stays reserved).
  'ddns.status',
  'ddns.setEnabled',
  // Supervision (cli-daemon keep-alive) rpc. Reserved local-UI / owner only —
  // `supervision.` is in `MCP_RESERVED_RPC_PREFIXES` (the MCP ratchet asserts
  // the prefix stays reserved).
  'supervision.set',
  'supervision.list',
  'supervision.status',
  // D-178 — release/update rpc. Reserved local-UI / owner only —
  // `update.` is in `MCP_RESERVED_RPC_PREFIXES` (the MCP ratchet asserts
  // the prefix stays reserved).
  'update.check',
  'update.mode',
  'update.set_mode',
  'update.apply',
  'update.rollback',
  'update.operation_status',
  'update.operation_close',
  'update.points',
  'update.point_done',
  // D-182 §7.2 — cli reachability grid rpc. Reserved local-UI / owner only —
  // `cli.reachability.` is in `MCP_RESERVED_RPC_PREFIXES` (the MCP ratchet
  // asserts the prefix stays reserved).
  'cli.reachability.list',
  'cli.reachability.universe',
  'cli.reachability.set',
  // D-269 step 1 — server timezone (mode + declared zone).
  'server.timezone.get',
  'server.timezone.set',
  // D-269 step 2 — per-kind notification policy.
  'notification.kind_policy.get',
  'notification.kind_policy.set',
  // D-269 step 3 — the one quiet-hours window.
  'notification.quiet_hours.get',
  'notification.quiet_hours.set',
  // D-324 — the owner's reminders, for the Data → Reminders list.
  'yours.delivery',
  'yours.agenda',
  'yours.learning',
  'yours.household_lists',
  'yours.today',
  'yours.read',
  'yours.inventory.choices',
  'yours.inventory.list',
  'yours.inventory.read',
  'yours.inventory.start',
  'yours.inventory.mark',
  'yours.inventory.finish',
  'yours.context',
  'yours.asset.edit.review',
  'yours.asset.replace.review',
  'yours.asset.service.review',
  'yours.asset.service.appointments',
  'yours.asset.lending_block.review',
  'yours.asset.lending_pause.review',
  'yours.asset.kit_reservation.review',
  'yours.asset.loan_transfer.review',
  'yours.asset.readings.history',
  'yours.asset.readings.review',
  'yours.writer.read',
  'yours.writer.preview',
  'yours.writer.change',
  'yours.sphere',
  'yours.spheres',
  'yours.change',
  'reminder.create',
  'reminder.create_for_event',
  'reminder.create_if_task_open',
  'reminder.create_for_task_deadline',
  'reminder.list',
  'reminder.get',
  'reminder.follow_up.create',
  'reminder.task_ready.get',
  'reminder.task_ready.set',
  'reminder.update',
  'reminder.cancel',
  'reminder.triage.preview',
  'reminder.triage.apply',
] as const satisfies readonly (keyof ServerRpcRegistry)[];

/** The same list as a Set for O(1) lookup. */
export const SERVER_RPC_METHOD_SET: ReadonlySet<string> = new Set(SERVER_RPC_METHODS);
