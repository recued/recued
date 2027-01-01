/** D-137 P1.2 — rpc handlers for `chat.*` (Wire A).
 *
 *  Ten methods per the closed `ChatRpcMethod` list:
 *    - `chat.sessions.list` / `chat.session.get` / `chat.session.create`
 *      / `chat.session.delete` / `chat.session.export`
 *    - `chat.send` — fires the orchestrator's `runTurn` and returns
 *      the `turn_id` ack at the turn's COMMIT POINT (ack-before-run:
 *      the user message is durable, the model-bound body still runs);
 *      events stream back via the D-121 broadcast bus (orchestrator
 *      emits per § Wire A; a post-accept shell failure surfaces as
 *      `engine.turn_failed` transparency from the completion watcher)
 *    - `chat.plan.approve` / `chat.plan.cancel` — resolve the shared durable
 *      reviewed-action record and broadcast the terminal plan state
 *    - `chat.session.set_picker` / `chat.session.set_model_pref` —
 *      session-state writes; emit `chat.session_changed` on success
 *
 *  Per § Wire A — handlers run **server-side**. Webclient is display +
 *  HID; the orchestrator's loop runs in-process here.
 *
 *  Per D-137 contract tightening — sessions, messages, and reviewed-action
 *  recovery records persist in the core chat tables (per-pair only; no
 *  cross-cloud sync per D-097 / D-168).
 *  The handler does NOT decrypt content on the chat.sessions.list path
 *  (would defeat the encrypted-at-rest invariant); list returns the
 *  per-session summary shape from `ChatSessionSummary` only.
 *
 *  No new error codes — re-uses `not_found` (404), `bad_request` (400),
 *  `not_configured` (501; reserved by the dispatcher for unwired
 *  methods; plan approval uses it when its store is unwired).
 */

import { randomUUID } from 'node:crypto';
import { parseMailWorkReadRequest } from './mail-work-fresh-read.js';
import { parseStoredBrief } from './chat-rolling-brief.js';
import { parseMailWorkEvidence } from './mail-work-evidence.js';
import { parseChatSearchCursor, searchChatHistory } from './chat-history-search.js';
import { aiCaseListFeatures, parseSessionListRequest, readChatSessionPage, withAiCases } from './chat-session-list.js';
import { parseChatDeliveryListRequest } from './chat-delivery-read.js';
import { conversationChangesPage, parseConversationChangesCursor } from './chat-conversation-changes.js';
import { createListPager, readListPageRequest, type ListPager } from './list-pager.js';
import type { ChatHintStore } from './storage/chat-hint-store.js';
import {
  CHAT_SETUP_FEATURES,
  type ChatSetupFeature,
  type ChatSetupFeatureState,
  CHAT_HINT_LABEL_MAX,
  CHAT_HINT_NOT_NOW_MS,
  CHAT_HINTS_NOT_NOW_LIMIT,
  isChatHintKey,
  type ChatHintNotNow,
  chatNextStepKey,
  chatNextStepRefsOf,
  type ChatNextStepRef,
  CHAT_MODEL_ROUTING_LAYER_SET,
  CHAT_MODEL_SOURCE_ID_SET,
  CHAT_SESSION_CHANGED_FIELD_SET,
  CONNECTION_MCP_ANNOTATION_VALIDATION_ISSUE_CODES,
  MCP_INBOUND_TOKEN_VALIDATION_ISSUE_CODES,
  RpcError,
  buildDefaultConnectionMcpAnnotation,
  isChatDataDiagnosisIntent,
  isChatDataDiagnosisRelationship,
  isChatDataDiagnosisResolutionStatus,
  isChatMessageRole,
  isExecutionCaseFeedbackKind,
  isChatModelHint,
  isChatModelSourceId,
  isMcpInboundTokenActive,
  isReservedOwnerContractId,
  isReservedPublicContractId,
  validateConnectionMcpAnnotationInput,
  validateInboundTokenChatModeUpdate,
  validateMcpInboundTokenInput,
  type ChatEgressInputSummary,
  type ChatEgressListResult,
  type ChatEgressReadResult,
  type ChatSessionChangesResult,
  type ChatTurnAcceptance,
  type ChatMessengerReceiveState,
  CHAT_MESSENGER_STATUS_BATCH,
  type ChatMessengerStatusRequest,
  type ChatMessengerStatusResult,
  type ChatDataDiagnosisContext,
  type ChatDataDiagnosisRequest,
  type ChatDataDiagnosisResolution,
  type ChatMessage,
  type ChatModelHint,
  type ChatModelRoutingLayer,
  type ChatModelSourceId,
  type ChatPickerTarget,
  type ChatPlanProposal,
  type ChatPlanRevisionResult,
  CHAT_PLAN_REVISION_NOTE_MAX,
  type ChatPlanRecord,
  type ChatSession,
  type ChatSessionBranchRequest,
  type ChatSessionBranchResult,
  type ChatSessionChangedField,
  CHAT_HISTORY_WINDOW_MAX,
  CHAT_HISTORY_WINDOW,
  CHAT_SESSION_TITLE_MAX_LENGTH,
  type ChatSessionRenameRequest,
  type ChatSessionRenameResult,
  type ChatHistoryCursor,
  type ChatSessionGetRequest,
  type ChatSessionSummary,
  type ChatSessionAiAutomation,
  type ChatSessionAiCase,
  type ChatSessionListRequest,
  type ChatSessionListResult,
  type ConnectionMcpAnnotationState,
  type ExecutionCaseLearnedEntry,
  type ExecutionBrowserFlowEntry,
  type RecipeDefinition,
  type HandlerSlice,
  type IssuedMcpInboundToken,
  type McpInboundTokenRecord,
  type RecuedServerSignature,
  type ServerRpcRegistry,
  type ToolCatalogEntryView,
  type ToolEntry,
} from '@recued/contracts';
import { chatCalendarRefInputsOf, chatMailRefInputsOf, type ChatCalendarRef, type ChatCalendarRefInput, type ChatMailRef, type ChatMailRefInput } from '@recued/contracts';
import type {
  CaseRecipeDraftOutcome,
} from './execution-case-recipe-draft.js';
import { planApproval as planApprovalModule } from '@recued/gateway';
import type { AuditLogStore } from '@recued/storage';
import { readHeldPlanEdit, type HeldPlanEdit } from './chat-plan-edits.js';
import type { ClaimRecordLookups } from './memory-claim.js';
import type { WsClient } from './ws-server.js';
import type { ChatBroadcastEmitter } from './chat-orchestrator.js';
import type { ChatOrchestrator } from './chat-orchestrator.js';
import type { ChatSessionBusyRegistry } from './chat-session-busy.js';
import { ChatVaultLockedError, type ChatStore } from './storage/chat-store.js';
import type { ChatConnectionMcpStore } from './storage/chat-connection-mcp-store.js';
import type { ChatInboundTokenStore } from './storage/chat-inbound-token-store.js';
import { PEER_HANDLE_CONFLICT_PREFIX } from './storage/chat-inbound-token-store.js';
import { PAUSED_APPROVAL_CODE, PAUSED_PLAN_REFUSAL } from './pause-approval.js';
import type {
  ExecutionCaseFeedbackRecorder,
  ExecutionCaseFeedbackTarget,
} from './execution-case-feedback.js';
import type {
  ExecutionCaseLifecycle,
} from './chat-execution-case-tools.js';
import type {
  ExecutionSpanAnchorStore,
} from './storage/execution-span-anchor-store.js';
import type { RunCarryOnResult, RunCarryOnSessions } from './run-carry-on.js';
import type { ChatSavedDraftContent } from '@recued/contracts';

/** D-410 slice 4b — the Chats that are AI automation cases, as the Chat list reads them. */
export interface ChatAiCases {
  /** Each case's Chat, with its automation and whether the owner holds it: every case's, or those among the ids. */
  readonly of: (chat_session_ids?: readonly string[]) => ReadonlyMap<string, ChatSessionAiCase>;
  /** The automations with cases, by name, for the list's filter. */
  readonly automations: () => readonly ChatSessionAiAutomation[];
}

export interface ChatRpcDeps {
  /** Local routing preview. Account labels are restricted to the paired owner UI. */
  scheduleModelOptions?: () => import('@recued/contracts').PromptModelOptions;
  store: ChatStore;
  /** D-404 slice B1 — of these steps under chat answers, the ones that have landed (installed, or a
   *  thing of the type in Yours). Absent: `chat.next_steps.state` answers `not_configured`. */
  nextStepsLanded?: (steps: ReadonlyArray<ChatNextStepRef>) => ChatNextStepRef[];
  /** D-405 slice 3 — the hints the owner said "Not now" to. Absent: `chat.hints.*` answer `not_configured`. */
  hints?: ChatHintStore;
  /** D-405 slice 4 — whether any mailbox, calendar or file source is connected (null: cannot be known),
   *  the fact the chat's hints read. Absent: `chat.setup.features` answers `not_configured`. */
  setupFeatures?: (feature: ChatSetupFeature) => boolean | null;
  /** D-406 — an email the owner picked for a message, as the message keeps it: the sender, subject and date
   *  read from the stored email, or null when its mailbox or the email is not there. Absent: `chat.send`
   *  refuses a message that names one. */
  pickedMail?: (ref: ChatMailRefInput) => ChatMailRef | null;
  /** D-406 (Q4) — a calendar event the owner picked for a message, as the message keeps it: the title and start
   *  read from the stored event, or null when its calendar or the event is not there. Absent: `chat.send` refuses
   *  a message that names one. */
  pickedCalendar?: (ref: ChatCalendarRefInput) => ChatCalendarRef | null;
  /** Late-bound to the actual receive supervisor; never inferred from sends. */
  messengerReceiveStatus?: (vendor: string) => ChatMessengerReceiveState;
  /** D-410 slice 4b — the Chats that are AI automation cases, for the list's marks and its case filters. Absent: no AI
   *  automation is composed here, so no Chat is a case, and a case filter keeps none. */
  aiCases?: ChatAiCases;
  /** D-137 W2.3 § A.1.1 + § A.10 — Mary's per-connection MCP tool
   *  annotation store. When absent, the `chat.connection_mcp.*` rpcs
   *  throw `not_configured` (501) rather than fall back to a default. */
  connectionMcpStore?: ChatConnectionMcpStore;
  /** D-228 slice 4 — how many of a peer's tools are reachable as governed pack
   *  operations. The picker's visibility predicate: it used to count tools the
   *  owner had classified in `tool_overrides`, which no longer exists, so a peer
   *  with working tools would otherwise vanish from the scope switcher.
   *
   *  ⚠ Absent ⇒ zero ⇒ no peer surfaces, which is the pre-existing
   *  "nothing classified yet" posture rather than a new failure mode. */
  connectionMcpCoveredToolCount?: (connection_name: string) => number;
  /** D-137 P3 § A.11 — Mary's plan-approval registry. Same store the
   *  orchestrator's `dispatchTool` gate consults;
   *  the rpc handlers flip status on approve / cancel + emit the
   *  resolution broadcast. Optional — when undefined the approve /
   *  cancel rpcs surface `not_configured` (501) the same way the
   *  W2.2 / W2.3 stores do when their backing stores aren't wired. */
  planApprovalStore?: planApprovalModule.PlanApprovalStore;
  /** D-188 — the master "Pause server" flag. While paused, a plan cannot be approved: its
   *  writes run as the owner's AI, which the pause stops (the owner's ruling of 2026-11-08,
   *  `pause-approval.ts`). Cancelling still works. Absent ⇒ never paused. */
  isServerPaused?: () => boolean;
  /** D-329 — answer the ask of a held write's hold (`ChatPlanProposal.hold`), as any approval
   *  channel answers it: found by the hold's run, so a boot re-raise keeps the card answering
   *  it. `closed` — it was answered somewhere else first; `no_ask` — none is out (not raised
   *  yet, or gone). Late-bound to the notification block; absent ⇒ a held card cannot be
   *  answered here. */
  answerHeldPlanAsk?: (
    run_id: string,
    /** D-341 / D-177 N.15 — `allow_offered`: approve with the second answer the ask offers
     *  (`hold.always_allow`): the trigger's standing pre-approval, or this chat's kind grant;
     *  `ignored` when the open ask offers none. */
    option: 'approve' | 'allow_offered' | 'deny',
    /** D-336 slice E — run once the ask is found open, just before it is answered with a yes
     *  (`approve` or `allow_offered`): the owner's change to the call, written where the
     *  resume reads it. A throw answers nothing. */
    beforeApprove?: () => Promise<void>,
    /** D-177 §N.15.9 (1c-b) — whether the yes carries a change, and who is told the holds a
     *  round's one approval answered (`HeldPlanAnswerOptions`). */
    opts?: import('./chat-held-writes.js').HeldPlanAnswerOptions,
  ) => Promise<import('@recued/notification').SubmitAnswerOutcome | 'no_ask' | 'expired'>;
  /** D-336 slice E — apply the owner's change to a held proposal (`chat.plan.approve`'s
   *  `edited_args`): onto its hold's checkpoint, which the resume runs, and into the
   *  proposal's arguments, which the card shows. Throws `conflict` when the hold was already
   *  answered. Absent ⇒ a change is refused (`not_configured`), never ignored. With no
   *  change (audit 2026-11-01), it sets the hold back to what the card shows, if they differ. */
  editHeldPlan?: (plan: ChatPlanProposal, edit?: HeldPlanEdit) => Promise<ChatPlanProposal>;
  /** D-336 slice E — the owner's lookups for a claim's linked ends, checking the claim they
   *  changed on a card (`ownerClaimRecords`). */
  claimRecords?: ClaimRecordLookups;
  /** D-137 P5 follow-on § A.9 — Bob's per-pair inbound MCP token
   *  store. The six `chat.inbound_token.*` rpcs persist through this
   *  store; the verifier swap-in at the MCP HTTP port handler also
   *  consults the same instance via `verifyBearer`. Optional — when
   *  undefined every `chat.inbound_token.*` rpc surfaces
   *  `not_configured` (501) and door bearers are simply REJECTED.
   *  ⚠ There is no env fallback: this used to say the transport "falls
   *  back to the v1 `RECUED_MCP_HTTP_TOKEN` env-var path", which stopped
   *  being true when that path was retired — `wire-mcp-http-transport.ts`
   *  now 401s old env values, so an absent store means no door access at
   *  all, not degraded access. */
  inboundTokenStore?: ChatInboundTokenStore;
  /** D-214 owner-only typed completion-feedback lifecycle. */
  executionCaseFeedbackRecorder?: ExecutionCaseFeedbackRecorder;
  /** D-214 terminal plan resolutions can close a previously deferred span. */
  executionCaseLifecycle?: ExecutionCaseLifecycle;
  /** D-214 explicit conversational-continuation validator. The caller names a
   * same-session prior turn; the server resolves the root internally. */
  executionSpanAnchorStore?: ExecutionSpanAnchorStore;
  /** D-214 privacy cascade. Session deletion removes every derived span/case
   * source before the authoritative chat rows disappear. */
  deleteSessionExecutionCases?: (session_id: string) => Promise<number>;
  /** D-348 — the conversation's requests and the calls they held, kept for chains to learn from:
   *  they go with it. */
  deleteSessionChainEvidence?: (session_id: string) => void;
  /** D-214 owner-only aggregate diagnostics. The producer returns no raw
   * intervention or model-facing records. */
  executionCaseDiagnostics?: () => Promise<unknown>;
  /** D-219 item 2 — what Recued has learned, projected for the owner through
   *  the SAME renderer the model-bound card uses. */
  executionCaseLearned?: () => Promise<ExecutionCaseLearnedEntry[]>;
  /** D-335 slice W4 — the browser flows the owner kept: listed beside the cases, forgotten, and made
   *  into a recipe without a model. Absent ⇒ Learning lists cases alone. */
  executionBrowserFlows?: {
    list(): Promise<ExecutionBrowserFlowEntry[]>;
    forget(flow_id: string): Promise<boolean>;
    recipe(flow_id: string): Promise<{ ok: boolean; recipe?: RecipeDefinition; issues: string[]; reason?: string }>;
  };
  /** D-402 slice A4 — "Make a recipe" on a request in the chat: its plan compiled into a draft kept
   *  in Kitchen as Recued's. Absent ⇒ the rpc answers `not_configured`. */
  executionRequestRecipe?: (input: { session_id: string; turn_id: string }) => Promise<
    | { ok: true; draft_id: string; kitchen_path: string; recipe_id?: string; issues: string[] }
    | { ok: false; reason: 'nothing_kept' | 'no_actions' | 'invalid_recipe' | 'changes_in_progress'; issues: string[] }
  >;
  /** D-402 slice E4b — "Carry on in Chat" from a run a hand-off stopped: the chat kept for the run
   *  and the message its composer starts with (`run-carry-on.ts`). The handler supplies the chat
   *  side, so a chat is opened the way `chat.session.create` opens one. Absent ⇒ `not_configured`. */
  executionCarryOn?: (run_id: string, sessions: RunCarryOnSessions) => Promise<RunCarryOnResult>;
  /** D-219 item 2 — unlearn one case: its source reports and the owner verdicts
   *  recorded against their roots, then a rebuild. */
  executionCaseForget?: (
    case_id: string,
  ) => Promise<{ removed: boolean; cases_remaining: number }>;
  /** D-219 — record that the owner saved a recipe drafted from a case. The
   *  server resolves the durable key and hashes the recipe; the caller asserts
   *  neither. */
  executionCaseAuthored?: (input: {
    case_id: string;
    recipe_id: string;
  }) => Promise<{ recorded: boolean }>;
  /** D-219 item 2b — draft a recipe from a case with the owner's own model.
   *  ⛔ Drafts, never saves: the Kitchen is where a person decides. */
  executionCaseDraftRecipe?: (input: {
    /** D-219 — the draft being refined. Shape-stripped before it reaches the
     *  model; never trusted as a recipe. */
    previous_recipe?: unknown;
    case_id: string;
    prompt: string;
  }) => Promise<CaseRecipeDraftOutcome>;
  /** D-171 slice 2c — the live self tool catalog source backing
   *  `chat.inbound_token.tool_catalog`. Wired at composition as a thin
   *  closure over the chat orchestrator's `InternalToolRegistry.list()` so
   *  the Permissions → MCP door grant checklist can render the live catalog
   *  + diff it against a token's grants. Read per-call (the registry is
   *  late-bound — installs / connection edits reshape the catalog without a
   *  restart). The provider MUST surface only the inbound-MCP-*grantable*
   *  surface — Tier 1 + 2; Tier 3 (`connection.mcp.*` passthroughs) are
   *  rejected on the inbound wire (`mcp-server.ts`), so the wiring filters
   *  them out (a Tier 3 grant could never make the tool callable). Optional —
   *  when undefined the rpc surfaces `not_configured` (501), the same posture
   *  as the stores above. */
  catalogProvider?: () => ReadonlyArray<ToolEntry>;
  /** D-221 §3.3.3 — preflight one newly allowed external MCP tool before
   * token issuance/grant replacement commits. Production resolves Tier 2
   * recipe tools against the live Records operation inventory.
   *
   */
  preflightExternalToolGrant?: (toolName: string) => void;
  /** D-327 — the agreement a key is issued for or bound to, when that agreement
   *  is its key's WHOLE authority (`key_authority: 'contract'`), with whether it
   *  can still admit anything; `null` for every other contract, whose keys keep
   *  their own checklist. Absent ⇒ no contract is treated as one (tests, and a
   *  dbless embedder). */
  keyAgreement?: (contract_id: string) => { readonly live: boolean } | null;
  /** Door standing closure, MCP arm — derive the operation closure a token's
   *  granted tools would run, so the owner's tick becomes a bounded list of op
   *  ids rather than an open promise.
   *
   *  ⛔ THE ONLY WAY A CLOSURE IS EVER PRODUCED. The wire carries a boolean;
   *  this computes what it means. Absent ⇒ `standing_closure: true` is REFUSED
   *  (not silently downgraded to off): a token issued as "won't ask" that then
   *  asks every time is a broken promise the owner acted on, and a harness
   *  missing this dep must not be able to mint one.
   *
   *  Production wires the SAME capability derivation the reception door bind
   *  uses, so a door and a token can never disagree about what a recipe does. */
  deriveGrantedToolClosure?: (
    grants: Readonly<Record<string, boolean>>,
  ) => ReadonlyArray<string>;
  /** Mint the limits-carrier contract a newly issued token binds to, returning
   *  its `contract_id`.
   *
   *  ⛔ ALWAYS-CONTRACTED. A token used to be UNBOUND by default: a contract
   *  was minted lazily by the Advanced panel only when the owner switched on a
   *  cap or an expiry, and unbound again when they switched the last one off —
   *  *"a contract exists ONLY while a limit is on"*. That left the common token
   *  with no contract at all, and the wire papering over it by synthesising
   *  `contract_id = mcp_token_id`: an id that names no row, indistinguishable
   *  downstream from a real one. Every token now carries a real contract from
   *  issuance, so lifetime, scope and revocation have exactly one home.
   *
   *  ⚠ CONTRACTED IS NOT BOUNDED. The carrier is minted with no `expiry_at` and
   *  no `max_uses` — absent means unbounded — so this does NOT make a token
   *  limited on its own — a token issued WITHOUT the standing tick carries no
   *  limits, because the owner is the bound when every write asks. What this
   *  removes is the id that pointed at nothing. */
  mintTokenContract?: (input: {
    label: string;
    /** The owner-confirmed closure, minted onto `scope.operation_ids` with
     *  `door_execution_policy.standing_closure`. */
    standingClosureOperationIds?: ReadonlyArray<string>;
    /** `expiry_at` / `max_uses` for the carrier. */
    limits?: { readonly max_uses?: number; readonly expiry_at?: number };
  }) => string;
  /** Revoke a carrier this issuance minted, when the issuance then fails.
   *  Absent ⇒ the orphan is left (best-effort cleanup, never a hard dependency
   *  — the issuance error is what the caller needs to see). */
  revokeTokenContract?: (contractId: string) => void;
  orchestrator: ChatOrchestrator;
  broadcast?: ChatBroadcastEmitter;
  /** Which sessions are running a turn. Optional so a partial harness (and a
   *  server built before this existed) simply omits `busy_session_ids` from
   *  the list result rather than reporting a confident, wrong empty set. */
  sessionBusy?: ChatSessionBusyRegistry;
  auditLog?: AuditLogStore;
  /** Recued server signature for `picker_at_send` defaults at session
   *  creation. Mirrors the orchestrator's `selfSignature` so a session
   *  created via rpc shares the same identity surface its turns run
   *  under. */
  selfSignature: RecuedServerSignature;
  /** Display name for `selfSignature` rendering. Defaults to `'Self'`. */
  selfDisplayName?: string;
  /** Inject a clock for tests. */
  now?: () => number;
  /** Inject id minting for tests. */
  mintId?: () => string;
  /** D-167 P5 S4 — purge the session's PII alias ledger on delete (spec
   *  §"Alias ledger" — a fresh ledger on resume is the safer privacy
   *  default). A decoupled callback over the orchestrator's RAM-only
   *  `SessionLedgerStore.drop`; absent / no-op when PII is unwired. */
  dropSessionPiiLedger?: (session_id: string) => void;
}

type ChatMethods =
  | 'chat.sessions.list'
  | 'chat.messages.search'
  | 'chat.session.get'
  | 'chat.session.changes'
  | 'chat.session.create'
  | 'chat.session.branch'
  | 'chat.session.rename'
  | 'chat.session.delete'
  | 'chat.session.mark_seen'
  | 'chat.session.export'
  | 'chat.egress.list'
  | 'chat.egress.get'
  | 'chat.deliveries.list'
  | 'chat.delivery.retry'
  | 'chat.delivery.skip'
  | 'chat.messenger.connect'
  | 'chat.messenger.status'
  | 'chat.schedule.event_follow_up'
  | 'chat.schedules.list'
  | 'chat.schedule.create'
  | 'chat.schedule.update'
  | 'chat.schedule.pause'
  | 'chat.schedule.resume'
  | 'chat.schedule.remove'
  | 'chat.schedule.run_now'
  | 'chat.schedule.preview'
  | 'chat.schedule.skip_preview'
  | 'chat.schedules.bulk.preview'
  | 'chat.schedules.bulk.apply'
  | 'chat.schedule.pause_preview'
  | 'chat.schedule.pause_until'
  | 'chat.schedule.runs.list'
  | 'chat.schedule.skip_next'
  | 'chat.schedule.undo_skip'
  | 'chat.turns.list'
  | 'chat.draft.get'
  | 'chat.draft.save'
  | 'chat.draft.discard'
  | 'chat.turn.withdraw'
  | 'chat.turn.cancel'
  | 'chat.turn.retry'
  | 'chat.send'
  | 'chat.send_read_only'
  | 'chat.send_revision'
  | 'chat.data_diagnosis.resolve'
  | 'chat.plans.pending.list'
  | 'chat.plan.approve'
  | 'chat.plan.cancel'
  | 'chat.plan.request_revision'
  | 'chat.execution.feedback'
  | 'chat.execution.feedback.retract'
  | 'chat.execution.diagnostics'
  | 'chat.execution.learned'
  | 'chat.execution.forget'
  | 'chat.execution.draft_recipe'
  | 'chat.execution.authored'
  | 'chat.execution.browser_flow.forget'
  | 'chat.execution.browser_flow.recipe'
  | 'chat.execution.request_recipe'
  | 'chat.execution.carry_on'
  | 'chat.session.set_picker'
  | 'chat.session.set_model_pref'
  | 'chat.session.clear_model_pref'
  | 'chat.default_model_pref.get'
  | 'chat.default_model_pref.set'
  | 'chat.rolling_brief.get'
  | 'chat.rolling_brief.set'
  | 'chat.install_offers.get'
  | 'chat.install_offers.set'
  | 'chat.next_steps.state'
  | 'chat.hints.list'
  | 'chat.hints.not_now'
  | 'chat.hints.restore'
  | 'chat.setup.features'
  | 'chat.session.brief.get'
  | 'chat.session.brief.clear'
  | 'chat.connection_mcp.list'
  | 'chat.connection_mcp.get'
  | 'chat.connection_mcp.set'
  | 'chat.inbound_token.list'
  | 'chat.inbound_token.get'
  | 'chat.inbound_token.issue'
  | 'chat.inbound_token.update_grants'
  | 'chat.inbound_token.update_contract'
  | 'chat.inbound_token.revoke'
  | 'chat.inbound_token.delete'
  | 'chat.inbound_token.tool_catalog';

const safeLogActivity = async (
  auditLog: AuditLogStore | undefined,
  action: Parameters<AuditLogStore['logActivity']>[0]['action'],
  target: string,
  detail?: string,
): Promise<void> => {
  if (!auditLog) return;
  try {
    await auditLog.logActivity({
      activity_id: '',
      timestamp: Date.now(),
      action,
      target,
      ...(detail ? { detail } : {}),
    });
  } catch {
    // best-effort — never abort the rpc on audit failure
  }
};

const safeBroadcast = (
  broadcast: ChatBroadcastEmitter | undefined,
  field: ChatSessionChangedField,
  session_id: string,
  value: unknown,
): void => {
  if (!broadcast) return;
  if (!CHAT_SESSION_CHANGED_FIELD_SET.has(field)) return;
  try {
    broadcast.emit({
      kind: 'chat.session_changed',
      session_id,
      field,
      value,
    });
  } catch {
    // observability-only; never abort the rpc on emit failure
  }
};

const ensureSession = (deps: ChatRpcDeps, session_id: string): ChatSession => {
  const session = deps.store.getSession(session_id);
  if (!session) {
    throw new RpcError(
      'not_found',
      `chat: session ${session_id} not found`,
      404,
    );
  }
  return session;
};

const ensureNonEmptyString = (
  method: string,
  field: string,
  value: unknown,
): string => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RpcError(
      'bad_request',
      `${method}: ${field} is required`,
      400,
    );
  }
  return value;
};

/** § A.14 slot-aware chat routing — validate an OPTIONAL `model_hint`
 *  (the BYOK slot capability hint). Absent/null → `undefined` (the turn
 *  uses its default tier); a present-but-off-list value is a hard
 *  `bad_request` (never silently dropped). */
const ensureOptionalModelHint = (
  method: string,
  value: unknown,
): ChatModelHint | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isChatModelHint(value)) {
    throw new RpcError(
      'bad_request',
      `${method}: model_hint must be one of fast | quality | thinking`,
      400,
    );
  }
  return value;
};

/** Codex P2 fold (D-137 P1.2 review) — args type guard. Most handlers
 *  cast `args` as a structured shape and dereference fields without
 *  validating that `args` is an object first; missing / null / non-
 *  object payloads (callers sending garbage args) would produce
 *  uncoded `TypeError` → 500 `internal` instead of the expected
 *  `bad_request` 400 taxonomy. Match the connection-handler pattern. */
const ensureRecordArgs = (
  method: string,
  args: unknown,
): Record<string, unknown> => {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new RpcError(
      'bad_request',
      `${method}: args must be an object`,
      400,
    );
  }
  return args as Record<string, unknown>;
};

/** Codex P2 fold (D-137 P1.2 review) — picker target prefix validator.
 *  Per § A.7 + § A.8 the picker target is either the literal `'self'`
 *  sentinel OR a `connection.mcp.<name>` identifier. Prefix-only gate;
 *  shape correctness check. Full existence validation against the
 *  annotation store (D-137 P4 § A.7.1 — peer must carry a probed
 *  Recued signature + project ≥1 visible tool) lives in
 *  `ensurePeerPickerTargetIsLive` below, which is called by handlers
 *  that mutate session state (`set_picker`, `send`). */
const ensureValidPickerTarget = (
  method: string,
  target: string,
): string => {
  if (target === 'self') return target;
  if (target.startsWith('connection.mcp.') && target.length > 'connection.mcp.'.length) {
    return target;
  }
  throw new RpcError(
    'bad_request',
    `${method}: picker_state.current must be 'self' or 'connection.mcp.<name>'`,
    400,
  );
};

/** D-137 P4 § A.7.1 — strict picker-target validator. Peer targets
 *  MUST correspond to a live `PickerEntry` (annotation row exists +
 *  carries `recued_signature` + projects ≥1 visible tool). Without
 *  this gate, `set_picker` would accept any well-shaped string and
 *  the orchestrator would later dispatch at a peer that doesn't exist
 *  / hasn't been probed / is a generic MCP without Recued metadata.
 *
 *  The annotation-store dep is optional — when absent (dbless test
 *  harness OR pre-store boot) the strict gate degrades to the prefix
 *  check from `ensureValidPickerTarget`. Production wiring always
 *  passes the store; the degraded path is a substrate-stays-reachable
 *  fallback, not a security hole. */
const ensurePeerPickerTargetIsLive = (
  method: string,
  target: string,
  _deps: ChatRpcDeps,
): void => {
  if (target === 'self') return;
  // ⛔ D-228 slice 5 — NO PEER TARGET IS VALID ANY MORE, so this refuses outright
  // instead of consulting a projection that no longer exists. It used to ask
  // `isValidPickerTarget` whether the peer had a live picker entry; the MCP
  // scope-picker is retired (dead on both ends, and its routing purpose is
  // subsumed — a peer's tools are minted into a local pack and reach chat as
  // ordinary `recued_op_*` operations governed by the contract).
  //
  // ⚠ STRICTLY TIGHTER, and deliberately still a REFUSAL rather than a silent
  // coercion to `'self'`: a caller asking to scope a conversation at a peer is
  // asking for something this server no longer does, and answering "fine, I
  // pointed you at yourself" would be a different conversation than the one
  // they asked for.
  throw new RpcError(
    'bad_request',
    `${method}: picker target '${target}' is not available — per-conversation peer `
    + 'scoping was retired. An enrolled MCP connection\'s tools are minted into a '
    + 'pack and are already callable from this conversation as pack operations.',
    400,
  );
};

export const handleSessionsList = (
  deps: ChatRpcDeps,
  args?: ChatSessionListRequest,
): ChatSessionListResult => {
  // Both the WebSocket server and the webclient encode an omitted payload as
  // {}. It remains the legacy full-list call; only nonempty requests opt in.
  const emptyArgs = args && typeof args === 'object' && !Array.isArray(args) && Object.keys(args).length === 0;
  const sendFeatures = deps.orchestrator.turnQueue ? { read_only_send_available: true as const } : {};
  if (args !== undefined && !emptyArgs) {
    const request = parseSessionListRequest(args);
    if (deps.store.listSessionsPage) return { ...readChatSessionPage(deps, request), ...sendFeatures };
  }
  let sessions = deps.store.listSessions();
  const bridge = deps.orchestrator.messengerBridge;
  let messengerStatus: { messenger_status_available?: boolean } = {};
  if (bridge) {
    try {
      const statuses = bridge.sessionStatuses(sessions.map(session => session.id), deps.messengerReceiveStatus);
      sessions = sessions.map(session => {
        const messenger = statuses.get(session.id);
        return messenger ? { ...session, messenger } : session;
      });
      messengerStatus = { messenger_status_available: true };
    } catch { messengerStatus = { messenger_status_available: false }; }
  }
  // ⛔ PRESENT-BUT-EMPTY AND ABSENT MEAN DIFFERENT THINGS, and the client
  // depends on the difference. `[]` is the complete answer "nothing is running
  // a turn"; the field missing entirely is "this server cannot tell you",
  // which is what an older one says by saying nothing. Collapsing them would
  // put the client back to inferring, which is the whole reason this exists.
  return {
    // D-410 slice 4b — every case's Chat marked, as message search filters this whole list.
    sessions: withAiCases(deps, sessions), ...messengerStatus, ...sendFeatures,
    ...(deps.sessionBusy ? { busy_session_ids: deps.sessionBusy.busySessionIds() } : {}),
    history_filters_available: true, messenger_status_refresh_available: true, ...aiCaseListFeatures(deps),
  };
};

export const handleMessengerStatus = (deps: ChatRpcDeps, args: ChatMessengerStatusRequest): ChatMessengerStatusResult => {
  const safe = ensureRecordArgs('chat.messenger.status', args);
  if (!Array.isArray(safe.session_ids) || safe.session_ids.length > CHAT_MESSENGER_STATUS_BATCH
    || safe.session_ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 2048)) {
    throw new RpcError('bad_request', `Provide up to ${CHAT_MESSENGER_STATUS_BATCH} conversation IDs.`, 400);
  }
  const ids = [...new Set(safe.session_ids as string[])];
  const bridge = deps.orchestrator.messengerBridge;
  if (!bridge) return { sessions: [], messenger_status_available: false };
  try {
    const statuses = bridge.sessionStatuses(ids, deps.messengerReceiveStatus, { requestedOnly: true });
    return { sessions: ids.map(id => ({ id, ...(statuses.has(id) ? { messenger: statuses.get(id)! } : {}) })), messenger_status_available: true };
  } catch { return { sessions: [], messenger_status_available: false }; }
};

export const handleMessagesSearch = (deps: ChatRpcDeps, args: unknown) =>
  searchChatHistory(deps.store, args, undefined, () => handleSessionsList(deps));

export const handleSessionGet = async (
  deps: ChatRpcDeps,
  args: ChatSessionGetRequest,
): Promise<
  ChatSession & {
    messages: ChatMessage[];
    plans: ReadonlyArray<ChatPlanRecord>;
    /** Present ONLY when a window was applied. Absent means the caller was
     *  handed the whole conversation — see the return below. */
    has_more?: boolean;
    /** Where an older page resumes. Present only alongside `has_more`. */
    oldest_cursor?: ChatHistoryCursor;
    has_more_after?: boolean;
    newest_cursor?: ChatHistoryCursor;
    quoted_replies_available?: boolean;
    branching_available?: true;
    question_revision_available?: true;
  }
> => {
  const safe = ensureRecordArgs('chat.session.get', args);
  const session_id = ensureNonEmptyString(
    'chat.session.get',
    'session_id',
    safe.session_id,
  );
  const session = ensureSession(deps, session_id);
  if (safe.mark_seen !== undefined && typeof safe.mark_seen !== 'boolean') {
    throw new RpcError('bad_request', 'chat.session.get: mark_seen must be boolean', 400);
  }
  // ⛔ ABSENT `limit` MUST STILL MEAN "EVERYTHING", and that is a compatibility
  // rule rather than a default worth debating. A webclient older than this
  // slice sends no limit and has no "load earlier" control; if the server
  // windowed by default, that client would show a silently truncated history
  // with no way to reach the rest and nothing on screen admitting it. The
  // caller opts IN to a window, and only a caller that can page should.
  const around = safe.around_message_id === undefined ? undefined
    : ensureNonEmptyString('chat.session.get', 'around_message_id', safe.around_message_id);
  if ((around?.length ?? 0) > 512
    || [safe.before, safe.after, around].filter((value) => value !== undefined).length > 1) {
    throw new RpcError('bad_request', 'chat.session.get: invalid window position', 400);
  }
  const after = safe.after === undefined ? undefined : parseChatSearchCursor(safe.after);
  const requestedLimit = safe.limit === undefined
    ? around !== undefined || after !== undefined ? CHAT_HISTORY_WINDOW : undefined
    : safe.limit;
  const limit = requestedLimit === undefined
    ? null
    : Math.max(
        1,
        Math.min(
          CHAT_HISTORY_WINDOW_MAX,
          Math.floor(ensureFiniteNumber('chat.session.get', 'limit', requestedLimit)),
        ),
      );
  const before = parseHistoryCursor(safe.before);
  const page = limit === null
    ? null
    : await deps.store.listMessagePage(session_id, limit, before ?? undefined, {
        ...(after ? { after } : {}),
        ...(around !== undefined ? { around_message_id: around } : {}),
      });
  const messages = page === null
    ? await deps.store.listMessages(session_id)
    : page.messages;
  const plans =
    deps.planApprovalStore?.listForSession === undefined
      ? []
      : await deps.planApprovalStore.listForSession(session_id);
  // An ordinary open acknowledges the tail without an extra round trip.
  // Inspecting an older message/page or refreshing in the background does not
  // establish that the owner saw a newer reply. Legacy complete reads retain
  // their acknowledgement behavior.
  if (safe.mark_seen !== false && around === undefined && before === null && after === undefined) {
    deps.store.markSessionSeen?.(session_id);
  }
  // ⛔ `has_more` is reported ONLY when a window was actually applied. An old
  // server omits it because it knows nothing about it, and a new server
  // omits it when the caller asked for everything — and in BOTH cases the
  // caller was handed the whole conversation, so its absence means "complete"
  // rather than "unknown". That is the opposite of `busy_session_ids`, where
  // absence means the server cannot answer, and the difference is worth
  // stating: here the un-windowed read IS the complete answer.
  const capabilities = {
    quoted_replies_available: true,
    ...(deps.store.branchSession && deps.store.canBranchFromSession?.(session)
      ? { branching_available: true as const, question_revision_available: true as const } : {}),
  };
  return page === null
    ? { ...session, messages, plans, ...capabilities }
    : {
        ...session,
        messages,
        plans,
        ...capabilities,
        has_more: page.has_more,
        ...(page.oldest ? { oldest_cursor: page.oldest } : {}),
        ...(page.has_more_after !== undefined ? { has_more_after: page.has_more_after } : {}),
        ...(page.newest ? { newest_cursor: page.newest } : {}),
      };
};

/** ⛔ A cursor is only usable if BOTH halves survive the wire. A caller that
 *  sends half of one is not paging from somewhere earlier, it is paging from
 *  somewhere undefined — so this returns null and the read falls back to the
 *  newest page rather than silently ordering against `undefined`. */
const ensureFiniteNumber = (
  method: string,
  field: string,
  value: unknown,
): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RpcError('bad_request', `${method}: ${field} must be a number`, 400);
  }
  return value;
};

const parseHistoryCursor = (value: unknown): ChatHistoryCursor | null => {
  if (value === null || value === undefined || typeof value !== 'object') {
    return null;
  }
  const ts = (value as { ts?: unknown }).ts;
  const message_id = (value as { message_id?: unknown }).message_id;
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return null;
  if (typeof message_id !== 'string' || message_id.length === 0) return null;
  return { ts, message_id };
};

/** Route-independent approval-inbox recovery. Unlike `chat.session.get`, this
 * reads only still-proposed plan records across sessions: no message history,
 * no execution resume, and no approval consumption. Unavailable encrypted
 * payloads remain visible as non-executable shells so the owner can safely
 * cancel them. */
/** Record that the owner has looked at this session.
 *
 *  ⚠ Exists ALONGSIDE the stamp on `chat.session.get` rather than instead of
 *  it, because the two answer different moments. Opening covers "I came here";
 *  this covers "I am still here and it just moved" — a turn settling in the
 *  session on screen bumps its message count, and without this the owner would
 *  walk away from a chat they watched answer and find it marked unread. */
export const handleSessionMarkSeen = (
  deps: ChatRpcDeps,
  args: { session_id: string },
): { ok: true } => {
  const safe = ensureRecordArgs('chat.session.mark_seen', args);
  const session_id = ensureNonEmptyString(
    'chat.session.mark_seen',
    'session_id',
    safe.session_id,
  );
  ensureSession(deps, session_id);
  deps.store.markSessionSeen?.(session_id);
  return { ok: true };
};

export const handlePlansPendingList = async (
  deps: ChatRpcDeps,
): Promise<{ plans: ReadonlyArray<ChatPlanRecord> }> => {
  if (deps.planApprovalStore?.listPendingRecords === undefined) {
    throw new RpcError(
      'not_configured',
      'Durable Chat approval recovery is unavailable.',
      501,
    );
  }
  return {
    plans: await deps.planApprovalStore.listPendingRecords(),
  };
};

const canReadModelInputs = (client?: WsClient): boolean =>
  client?.client_kind === 'webclient' && Boolean(client.client_token_id && (client.token_instance_id ?? client.instance_id));

const handleSessionChanges = async (deps: ChatRpcDeps, args: unknown): Promise<ChatSessionChangesResult> => {
  const method = 'chat.session.changes';
  const safe = ensureRecordArgs(method, args);
  const sessionId = ensureNonEmptyString(method, 'session_id', safe.session_id);
  const before = parseConversationChangesCursor(safe.before);
  ensureSession(deps, sessionId);
  const plans = deps.planApprovalStore;
  const calls = deps.store.toolCalls;
  if (!plans?.listForSession || !calls) {
    throw new RpcError('not_configured', 'Conversation changes are unavailable on this server.', 501);
  }
  const history = await plans.listForSession(sessionId);
  return conversationChangesPage(sessionId, history, calls.listConfirmedLocalChanges(sessionId), before);
};

const requireModelInputsOwner = (client?: WsClient): void => {
  if (!canReadModelInputs(client)) {
    throw new RpcError('unauthorized', 'Open model inputs in your paired webclient.', 403);
  }
};

const egressTarget = (deps: ChatRpcDeps, method: string, args: unknown) => {
  const safe = ensureRecordArgs(method, args);
  const session_id = ensureNonEmptyString(method, 'session_id', safe.session_id);
  const message_id = ensureNonEmptyString(method, 'message_id', safe.message_id);
  ensureSession(deps, session_id);
  return { session_id, message_id, safe };
};

const handleEgressList = (deps: ChatRpcDeps, args: unknown): ChatEgressListResult => {
  const { session_id, message_id } = egressTarget(deps, 'chat.egress.list', args);
  return { calls: deps.store.listEgress(session_id, message_id) };
};

const egressInputSummary = (capture: string): ChatEgressInputSummary | undefined => {
  try {
    const prompt = JSON.parse(capture)?.['llm.prompt'];
    if (typeof prompt !== 'string') return undefined;
    const body = JSON.parse(prompt);
    if (!body || typeof body.user_message !== 'string') return undefined;
    return {
      earlier_messages: Array.isArray(body.chat_tail) ? body.chat_tail.length : 0,
      tool_entries: Array.isArray(body.prior_tool_calls) ? body.prior_tool_calls.length : 0,
      recalled_entries: Array.isArray(body.recall_context) ? body.recall_context.length : 0,
      prefetched_entries: Array.isArray(body.prefetch_context) ? body.prefetch_context.length : 0,
    };
  } catch {
    return undefined;
  }
};

/** A selected capture is served in text pages so a large tool result or media
 * reference cannot take over the chat RPC socket or the browser's layout. */
const EGRESS_TEXT_PAGE = 64 * 1024;

const egressIndex = (raw: unknown): number => {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) {
    throw new RpcError('bad_request', 'Invalid model input position.', 400);
  }
  return raw;
};

export const handleEgressGet = async (deps: ChatRpcDeps, args: unknown): Promise<ChatEgressReadResult> => {
  const { session_id, message_id, safe } = egressTarget(deps, 'chat.egress.get', args);
  if (safe.call_index === undefined && safe.offset === undefined) {
    return { packets: await deps.store.getEgress(session_id, message_id) };
  }
  const callIndex = egressIndex(safe.call_index);
  const offset = safe.offset === undefined ? 0 : egressIndex(safe.offset);
  const [packet] = await deps.store.getEgress(session_id, message_id, callIndex);
  if (!packet) return { packets: [] };
  if (offset > packet.prompt.length) throw new RpcError('bad_request', 'Invalid model input position.', 400);
  let end = Math.min(offset + EGRESS_TEXT_PAGE, packet.prompt.length);
  const last = packet.prompt.charCodeAt(end - 1);
  if (end < packet.prompt.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
  const summary = offset === 0 ? egressInputSummary(packet.prompt) : undefined;
  return {
    packets: [{ ...packet, prompt: packet.prompt.slice(offset, end) }],
    ...(summary ? { summary } : {}),
    ...(end < packet.prompt.length ? { next_offset: end } : {}),
  };
};

export const handleSessionCreate = async (
  deps: ChatRpcDeps,
  args: { title?: string; creation_id?: string } | void,
): Promise<{ session_id: string }> => {
  const now = deps.now ?? Date.now;
  const mintId = deps.mintId ?? randomUUID;
  // void args is the sidebar-create-no-title path; otherwise validate
  // shape per the Codex P2 fold + extract title.
  const safe = args === undefined ? {} : ensureRecordArgs('chat.session.create', args);
  const creation = safe.creation_id;
  if (creation !== undefined && (typeof creation !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(creation))) {
    throw new RpcError('bad_request', 'Invalid conversation creation ID.', 400);
  }
  const session_id = typeof creation === 'string' ? creation : mintId();
  if (typeof creation === 'string' && deps.store.getSession(session_id)) return { session_id };

  const title =
    typeof safe.title === 'string' && safe.title.trim().length > 0
      ? safe.title
      : undefined;
  deps.store.createSession({
    id: session_id,
    ...(title ? { title } : {}),
    now: now(),
  });
  await safeLogActivity(
    deps.auditLog,
    'chat_session_created',
    session_id,
    JSON.stringify({
      ...(title ? { title } : {}),
      picker: 'self',
      // New sessions inherit the per-pair global chat-model default
      // (D-167 chat provider-threading); log the effective layer.
      model_layer: deps.store.getDefaultModelPref().layer,
      model_layer_inherited: true,
    }),
  );
  return { session_id };
};

export const handleSessionBranch = async (
  deps: ChatRpcDeps,
  args: ChatSessionBranchRequest,
): Promise<ChatSessionBranchResult> => {
  const method = 'chat.session.branch';
  const safe = ensureRecordArgs(method, args);
  const session_id = ensureNonEmptyString(method, 'session_id', safe.session_id);
  const message_id = ensureNonEmptyString(method, 'message_id', safe.message_id);
  const { creation_id, kind } = safe;
  if (session_id.length > 512 || message_id.length > 512 || typeof creation_id !== 'string'
    || (kind !== undefined && kind !== 'question')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(creation_id)) {
    throw new RpcError('bad_request', 'Invalid chat message or branch creation ID.', 400);
  }
  if (!deps.store.branchSession) throw new RpcError('not_configured', 'Chat branching is unavailable.', 501);
  try {
    const origin = { session_id, message_id, ...(kind === 'question' ? { kind } as const : {}) };
    const { created, ...branch } = await deps.store.branchSession({ ...origin, creation_id }, deps.now?.());
    if (created) {
      await safeLogActivity(deps.auditLog, 'chat_session_created', branch.session_id, JSON.stringify({ branched_from: origin }));
    }
    return branch;
  } catch (error) {
    if (error instanceof ChatVaultLockedError) {
      throw new RpcError('vault_locked', 'Unlock the server vault to branch this chat.', 409);
    }
    throw error;
  }
};

export const handleSessionRename = async (
  deps: ChatRpcDeps,
  args: ChatSessionRenameRequest,
): Promise<ChatSessionRenameResult> => {
  const safe = ensureRecordArgs('chat.session.rename', args);
  const session_id = ensureNonEmptyString('chat.session.rename', 'session_id', safe.session_id);
  const title = ensureNonEmptyString('chat.session.rename', 'title', safe.title).trim();
  if (!title || title.length > CHAT_SESSION_TITLE_MAX_LENGTH || /[\u0000-\u001f\u007f-\u009f]/u.test(title)) {
    throw new RpcError('bad_request', `Use a chat name on one line, up to ${CHAT_SESSION_TITLE_MAX_LENGTH} characters.`, 400);
  }
  if (safe.expected_title !== null && typeof safe.expected_title !== 'string') {
    throw new RpcError('bad_request', 'The previous chat name is required.', 400);
  }
  const session = ensureSession(deps, session_id);
  // A lost reply can be retried without another write or broadcast.
  if (session.title === title) return { session_id, title };
  if ((session.title ?? null) !== safe.expected_title) {
    throw new RpcError('conflict', 'This chat was renamed elsewhere. Cancel and open Rename again to use its current name.', 409);
  }
  // No await between reading the expected name and writing it. Naming is
  // metadata: it changes neither recency, messages nor unread state.
  if (!deps.store.setTitle(session_id, title)) throw new RpcError('not_found', 'This chat is no longer available.', 404);
  safeBroadcast(deps.broadcast, 'title', session_id, title);
  await safeLogActivity(deps.auditLog, 'chat_session_renamed', session_id);
  return { session_id, title };
};

/** What one conversation's delete needs of the chat deps. */
export type ChatSessionDeleteDeps = Pick<ChatRpcDeps, 'store' | 'orchestrator' | 'deleteSessionExecutionCases'
  | 'deleteSessionChainEvidence' | 'dropSessionPiiLedger' | 'auditLog'>;

/** The owner's delete of one conversation, as `chat.session.delete` runs it: its schedule and queued
 *  turns, its execution cases and chain evidence, the row (its messages, their prompts and every row
 *  bound to it cascade with it), and its PII alias ledger. False when it was already gone. D-403's
 *  purge of conversations runs the same delete for each one it takes, with `audit: false`: the purge
 *  records itself once, not once a conversation. */
export const deleteChatSession = async (
  deps: ChatSessionDeleteDeps,
  session_id: string,
  opts: { audit?: boolean } = {},
): Promise<boolean> => {
  const audit = opts.audit !== false;
  const messageCount = audit ? (await deps.store.listMessages(session_id)).length : 0;
  await deps.orchestrator.promptSchedules?.beforeDeleteSession(session_id);
  await deps.deleteSessionExecutionCases?.(session_id);
  deps.deleteSessionChainEvidence?.(session_id);
  if (!deps.store.deleteSession(session_id)) return false;
  // D-167 P5 S4 — purge the session's PII alias ledger (RAM-only). The
  // session's encrypted rows are gone; its alias mapping must not linger.
  deps.dropSessionPiiLedger?.(session_id);
  if (audit) {
    await safeLogActivity(
      deps.auditLog,
      'chat_session_deleted',
      session_id,
      JSON.stringify({ message_count_deleted: messageCount }),
    );
  }
  return true;
};

export const handleSessionDelete = async (
  deps: ChatRpcDeps,
  args: { session_id: string },
): Promise<{ ok: true }> => {
  const safe = ensureRecordArgs('chat.session.delete', args);
  const session_id = ensureNonEmptyString(
    'chat.session.delete',
    'session_id',
    safe.session_id,
  );
  ensureSession(deps, session_id);
  if (!await deleteChatSession(deps, session_id)) {
    // Race: session vanished between ensureSession + delete; surface
    // as 404 so the caller knows the post-state.
    throw new RpcError('not_found', `chat: session ${session_id} not found`, 404);
  }
  return { ok: true };
};

export interface ChatExportBundle {
  session: ChatSession;
  messages: ChatMessage[];
  format: 'json';
  exported_at: number;
  recued_signature: RecuedServerSignature;
}

export const handleSessionExport = async (
  deps: ChatRpcDeps,
  args: { session_id: string },
): Promise<ChatExportBundle> => {
  const safe = ensureRecordArgs('chat.session.export', args);
  const session_id = ensureNonEmptyString(
    'chat.session.export',
    'session_id',
    safe.session_id,
  );
  const session = ensureSession(deps, session_id);
  const messages = await deps.store.listMessages(session_id);
  const now = deps.now ?? Date.now;
  await safeLogActivity(
    deps.auditLog,
    'chat_export',
    session_id,
    JSON.stringify({ message_count: messages.length, format: 'json' }),
  );
  // Quick filter — drop tool / system roles for export sanity; renderer
  // surfaces them in-app but export is conversation-centric.
  void messages.find((m) => !isChatMessageRole(m.role));
  return {
    session,
    messages,
    format: 'json',
    exported_at: now(),
    recued_signature: deps.selfSignature,
  };
};

const requireDraftWebclient = (client: WsClient | undefined): void => {
  if (!client?.instance_id || client.client_kind !== 'webclient') {
    throw new RpcError('unauthorized', 'Saved Chat drafts require a paired webclient.', 401);
  }
};

const draftRevisionOf = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
    throw new RpcError('bad_request', 'Invalid saved draft revision.', 400);
  }
  return value;
};

const savedDraftContentOf = (method: string, input: unknown): ChatSavedDraftContent => {
  const { text, record_context, reply_to_message_id, read_only, revision_of_plan_id } = ensureRecordArgs(method, input);
  if (typeof text !== 'string'
    || (read_only !== undefined && typeof read_only !== 'boolean')
    || (revision_of_plan_id !== undefined && (typeof revision_of_plan_id !== 'string' || !revision_of_plan_id.trim() || revision_of_plan_id.length > 512))
    || (record_context !== undefined && (typeof record_context !== 'string' || !record_context || record_context.length > 70_000))
    || (reply_to_message_id !== undefined && (typeof reply_to_message_id !== 'string'
      || !reply_to_message_id.trim() || reply_to_message_id.length > 512))
    || (!text.trim() && record_context === undefined && reply_to_message_id === undefined)) {
    throw new RpcError('bad_request', 'A draft needs text, selected records, or a reply target.', 400);
  }
  const content = { text, ...(record_context !== undefined ? { record_context } : {}),
    ...(revision_of_plan_id !== undefined ? { revision_of_plan_id } : {}),
    ...(reply_to_message_id !== undefined ? { reply_to_message_id } : {}),
    ...(read_only !== undefined ? { read_only } : {}) };
  if (Buffer.byteLength(JSON.stringify(content), 'utf8') > 1024 * 1024) {
    throw new RpcError('bad_request', 'This Chat draft is too large to save.', 400);
  }
  return content;
};

const savedDraftRequest = (deps: ChatRpcDeps, method: string, args: unknown, client: WsClient | undefined) => {
  requireDraftWebclient(client);
  const store = deps.store.savedDrafts;
  if (!store || !deps.orchestrator.turnQueue) throw new RpcError('not_configured', 'Saved Chat drafts are unavailable.', 501);
  const safe = ensureRecordArgs(method, args);
  const sessionId = ensureNonEmptyString(method, 'session_id', safe.session_id);
  if (sessionId.length > 512) throw new RpcError('bad_request', 'Invalid conversation ID.', 400);
  ensureSession(deps, sessionId);
  return { store, sessionId, safe };
};

export const handleSend = async (
  deps: ChatRpcDeps,
  args: {
    session_id: string;
    message: string;
    /** Finalized file references, matching the existing chat.send RPC shape. */
    attachments?: Array<{ file_id: string; media_class: string; selection_revision?: string }>;
    submission_id?: string;
    queue_generation?: string;
    saved_draft_revision?: string;
    repeat?: boolean;
    reply_to_message_id?: string;
    picker_state: { current: string };
    model_pref?: { current: string; model_hint?: string; source_id?: string };
    /** D-193 — requesting user's IANA timezone (webclient-supplied). */
    time_zone?: string;
    /** Optional lineage from the webclient's explicit verify-before-retry
     * handoff. The server validates the named action before accepting it. */
    retry_of_plan_id?: string;
    revision_of_plan_id?: string;
    /** Optional explicit continuation of a prior same-session turn. This is a
     * conversational edge only; it carries no dispatch or approval authority. */
    continuation_of_turn_id?: string;
    /** Evidence-only grounding for a guided Data explanation or safe check. */
    data_diagnosis?: ChatDataDiagnosisRequest;
    /** The client asks for a turn that may only read. Narrowing only. */
    read_only?: boolean;
    mail_work?: import('@recued/contracts').MailWorkReadRequest;
    /** D-406 — emails the owner picked for this message (`chat-mail-refs.ts`). */
    mail_refs?: unknown;
    /** D-406 (Q4) — calendar events the owner picked for this message (`chat-calendar-refs.ts`). */
    calendar_refs?: unknown;
  },
  readOnlyMessage = false,
): Promise<ChatTurnAcceptance & {
  turn_id: string;
  data_diagnosis?: ChatDataDiagnosisContext;
}> => {
  const safe = ensureRecordArgs('chat.send', args);
  const session_id = ensureNonEmptyString(
    'chat.send',
    'session_id',
    safe.session_id,
  );
  ensureSession(deps, session_id);
  const submission_id = safe.submission_id === undefined ? undefined
    : ensureNonEmptyString('chat.send', 'submission_id', safe.submission_id);
  if ((submission_id?.length ?? 0) > 128 || (safe.repeat !== undefined && typeof safe.repeat !== 'boolean')
    || (safe.read_only !== undefined && typeof safe.read_only !== 'boolean')) {
    throw new RpcError('bad_request', 'Invalid conversation submission.', 400);
  }
  if (readOnlyMessage && !deps.orchestrator.turnQueue) {
    throw new RpcError('not_configured', 'Read-only sending is unavailable.', 501);
  }
  const draftRevision = safe.saved_draft_revision === undefined ? undefined : draftRevisionOf(safe.saved_draft_revision);
  if (draftRevision !== undefined) {
    if (!submission_id) throw new RpcError('bad_request', 'A saved draft send needs a submission ID.', 400);
    if (!deps.store.savedDrafts || !deps.orchestrator.turnQueue) {
      throw new RpcError('not_configured', 'Saved Chat drafts are unavailable.', 501);
    }
    const draft = await deps.store.savedDrafts.get(session_id);
    if (draft?.revision === draftRevision && draft.read_only === true && !readOnlyMessage && safe.read_only !== false) {
      throw new RpcError('bad_request', 'Use a current webclient to send this read-only draft.', 400);
    }
    if (draft?.revision === draftRevision && draft.revision_of_plan_id && safe.revision_of_plan_id !== draft.revision_of_plan_id) {
      throw new RpcError('bad_request', 'Open the saved correction in a current webclient to send it for revision.', 400);
    }
  }
  const mail_work = safe.mail_work === undefined ? undefined : parseMailWorkReadRequest(safe.mail_work);
  const queue_generation = safe.queue_generation === undefined ? undefined
    : ensureNonEmptyString('chat.send', 'queue_generation', safe.queue_generation);
  if ((queue_generation?.length ?? 0) > 128) throw new RpcError('bad_request', 'Invalid conversation generation.', 400);
  const reply_to_message_id = safe.reply_to_message_id === undefined ? undefined
    : ensureNonEmptyString('chat.send', 'reply_to_message_id', safe.reply_to_message_id);
  if (reply_to_message_id !== undefined) {
    if (reply_to_message_id.length > 512) throw new RpcError('bad_request', 'Invalid reply target.', 400);
  }
  // The durable queue checks new targets atomically after receipt replay and
  // deduplication. A lost acknowledgement remains recoverable after retention.
  if (reply_to_message_id !== undefined && !deps.orchestrator.turnQueue) {
    const target = await deps.store.listMessagePage(session_id, 1, undefined, { around_message_id: reply_to_message_id });
    if (!target.messages.some((message) => message.id === reply_to_message_id
      && (message.role === 'user' || message.role === 'assistant' || message.role === 'notice'))) {
      throw new RpcError('not_found', 'The reply target is no longer available in this conversation. Clear the reply or choose another message.', 404);
    }
  }
  // D-172 P2 — a turn may be a wordless FILE DROP, mirroring messenger. The
  // message is still required to be a string, and still required to be
  // non-empty when nothing is attached: an empty turn with no file is a
  // no-op the model would be paid to answer.
  const rawMessage = typeof safe.message === 'string' ? safe.message : '';
  // D-172 P2 — attachments the owner added to this turn. Ids only; the bytes
  // went up the binary upload socket and were finalized before this call.
  // ⛔ VALIDATED, NOT TRUSTED: this is untrusted wire input, and a malformed
  // entry that reached the store would produce a message row whose attachment
  // cannot be named — the exact "announces a file it cannot describe" shape the
  // marker refuses. A bad entry is DROPPED rather than rejecting the turn: the
  // person's message is the thing that matters, and failing their whole send
  // over a mangled ref would be the worse trade.
  // A guarded library selection is stricter: never silently drop its version
  // check or the file the owner explicitly chose.
  const attachments = Array.isArray(safe.attachments)
    ? safe.attachments.flatMap((raw) => {
      if (raw === null || typeof raw !== 'object') return [];
      const file_id = (raw as { file_id?: unknown }).file_id;
      const media_class = (raw as { media_class?: unknown }).media_class;
      const selection_revision = (raw as { selection_revision?: unknown }).selection_revision;
      if (selection_revision !== undefined && (typeof selection_revision !== 'string' || !/^[0-9a-f]{64}$/.test(selection_revision)
        || typeof file_id !== 'string' || !/^file:[0-9a-f]{32}$/.test(file_id))) {
        throw new RpcError('bad_request', 'Invalid file selection. Remove it and choose it again.', 400);
      }
      if (typeof file_id !== 'string' || file_id.length === 0) return [];
      return [{
        file_id,
        ...(selection_revision !== undefined ? { selection_revision } : {}),
        media_class: typeof media_class === 'string' && media_class.length > 0
          ? media_class
          : 'other',
      }];
    })
    : [];

  // D-406 — the emails the owner picked: each a stored email, or the send is refused in words. Never dropped:
  // the owner chose each one, as a guarded file selection is never dropped.
  const picked = chatMailRefInputsOf(safe.mail_refs);
  if ('error' in picked) throw new RpcError('bad_request', picked.error, 400);
  if (picked.refs.length > 0 && deps.pickedMail === undefined) {
    throw new RpcError('unavailable', 'This server cannot read a picked email. Paste its text into the message instead.', 503);
  }
  const mail_refs = picked.refs.map((ref) => {
    const found = deps.pickedMail!(ref);
    if (found === null) throw new RpcError('not_found', 'A picked email is no longer in its mailbox. Remove it and pick it again.', 404);
    return found;
  });

  // D-406 (Q4) — the calendar events the owner picked, the same way.
  const pickedEvents = chatCalendarRefInputsOf(safe.calendar_refs);
  if ('error' in pickedEvents) throw new RpcError('bad_request', pickedEvents.error, 400);
  if (pickedEvents.refs.length > 0 && deps.pickedCalendar === undefined) {
    throw new RpcError('unavailable', 'This server cannot read a picked calendar event. Describe it in the message instead.', 503);
  }
  const calendar_refs = pickedEvents.refs.map((ref) => {
    const found = deps.pickedCalendar!(ref);
    if (found === null) throw new RpcError('not_found', 'A picked event is no longer in its calendar. Remove it and pick it again.', 404);
    return found;
  });

  const message = attachments.length > 0 || mail_refs.length > 0 || calendar_refs.length > 0
    ? rawMessage
    : ensureNonEmptyString('chat.send', 'message', safe.message);

  const pickerArg = safe.picker_state;
  if (
    !pickerArg
    || typeof pickerArg !== 'object'
    || typeof (pickerArg as { current?: unknown }).current !== 'string'
    || ((pickerArg as { current: string }).current.length === 0)
  ) {
    throw new RpcError(
      'bad_request',
      'chat.send: picker_state.current is required',
      400,
    );
  }
  const pickerCurrent = ensureValidPickerTarget(
    'chat.send',
    (pickerArg as { current: string }).current,
  );
  // D-137 P4 § A.7.1 — strict per-pair gate: peer targets MUST be live
  // picker entries. Substrate-level invariant — without this the
  // orchestrator would later dispatch at an unprobed peer.
  ensurePeerPickerTargetIsLive('chat.send', pickerCurrent, deps);
  let modelPref:
    | {
        current: ChatModelRoutingLayer;
        model_hint?: ChatModelHint;
        source_id?: ChatModelSourceId;
      }
    | undefined;
  const modelArg = safe.model_pref;
  if (modelArg !== undefined && modelArg !== null) {
    if (
      typeof modelArg !== 'object'
      || typeof (modelArg as { current?: unknown }).current !== 'string'
      || !CHAT_MODEL_ROUTING_LAYER_SET.has(
        (modelArg as { current: string }).current as ChatModelRoutingLayer,
      )
    ) {
      throw new RpcError(
        'bad_request',
        `chat.send: model_pref.current must be one of local | free_pool | byok`,
        400,
      );
    }
    const sendHint = ensureOptionalModelHint(
      'chat.send',
      (modelArg as { model_hint?: unknown }).model_hint,
    );
    // D-191 Phase 6 — an OPTIONAL per-turn exact-slot pick, same shape and
    // leniency as `chat.session.set_model_pref` (missing / malformed → no
    // pin, the turn falls back to `model_hint` routing). Previously chat.send
    // dropped this field entirely, so a wire client could override the LAYER
    // per turn but never correct a session-inherited slot pin — the
    // orchestrator's field-wise resolution then mixed the turn's layer with
    // the session's pin (see the layer-consistency clause at the executor's
    // pin site for the unsatisfiable `free_pool`×slot case this minted).
    const sendSourceIdRaw = (modelArg as { source_id?: unknown }).source_id;
    const sendSourceId = isChatModelSourceId(sendSourceIdRaw)
      ? sendSourceIdRaw
      : undefined;
    modelPref = {
      current: (modelArg as { current: string }).current as ChatModelRoutingLayer,
      ...(sendHint ? { model_hint: sendHint } : {}),
      ...(sendSourceId ? { source_id: sendSourceId } : {}),
    };
  }
  // D-193 — the requesting user's IANA timezone (webclient supplies it via
  // `Intl…resolvedOptions().timeZone`). Untrusted; a bad value degrades to
  // server-local in `formatChatCurrentDate`, so accept any non-empty string.
  const timeZoneArg = safe.time_zone;
  const time_zone =
    typeof timeZoneArg === 'string' && timeZoneArg.trim().length > 0
      ? timeZoneArg.trim()
      : undefined;
  let continuation_of_turn_id: string | undefined;
  if (safe.continuation_of_turn_id !== undefined) {
    continuation_of_turn_id = ensureNonEmptyString(
      'chat.send',
      'continuation_of_turn_id',
      safe.continuation_of_turn_id,
    );
    const origin = deps.executionSpanAnchorStore?.getAnchor(
      session_id,
      continuation_of_turn_id,
    );
    if (!origin) {
      throw new RpcError(
        deps.executionSpanAnchorStore ? 'bad_request' : 'not_configured',
        deps.executionSpanAnchorStore
          ? 'chat.send: continuation_of_turn_id must name an anchored prior turn in this session'
          : 'chat.send: conversational continuation history is unavailable',
        deps.executionSpanAnchorStore ? 400 : 501,
      );
    }
  }
  if (
    safe.retry_of_plan_id !== undefined
    && safe.data_diagnosis !== undefined
  ) {
    throw new RpcError(
      'bad_request',
      'chat.send: data diagnosis cannot also request a retry',
      400,
    );
  }
  const readOnly = readOnlyMessage || safe.read_only === true || mail_work !== undefined;
  const revisionOf = safe.revision_of_plan_id === undefined ? undefined
    : ensureNonEmptyString('chat.send', 'revision_of_plan_id', safe.revision_of_plan_id);
  if (revisionOf !== undefined) {
    const plans = deps.planApprovalStore;
    if (!plans?.listForSession) throw new RpcError('not_configured', 'Chat revision history is unavailable.', 501);
    const origin = (await plans.listForSession(session_id)).find(record => record.plan.plan_id === revisionOf);
    if (safe.retry_of_plan_id !== undefined || safe.data_diagnosis !== undefined || mail_work !== undefined
      || !origin?.revision_note || origin.plan.status !== 'cancelled' || !origin.payload_available) {
      throw new RpcError('bad_request', 'Open the rejected proposal in this Chat to send its correction.', 400);
    }
  }
  // A retry exists to run a write again; a read-only turn could never run it.
  if (safe.retry_of_plan_id !== undefined && readOnly) {
    throw new RpcError(
      'bad_request',
      'chat.send: a read-only turn cannot also request a retry',
      400,
    );
  }
  let retry_of_plan_id: string | undefined;
  if (safe.retry_of_plan_id !== undefined) {
    retry_of_plan_id = ensureNonEmptyString(
      'chat.send',
      'retry_of_plan_id',
      safe.retry_of_plan_id,
    );
    if (deps.planApprovalStore?.listForSession === undefined) {
      throw new RpcError(
        'not_configured',
        'chat.send: verify-before-retry history is unavailable',
        501,
      );
    }
    const records = await deps.planApprovalStore.listForSession(session_id);
    const origin = records.find(
      (record) => record.plan.plan_id === retry_of_plan_id,
    );
    const retryableFailure =
      origin?.execution?.status === 'failed'
      && origin.execution.reason !== 'run_cancelled';
    if (
      origin === undefined
      || origin.plan.status !== 'approved'
      || origin.plan.consumed_at === undefined
      || origin.payload_available !== true
      || (origin.execution?.status !== 'unknown' && !retryableFailure)
    ) {
      throw new RpcError(
        'bad_request',
        'chat.send: retry_of_plan_id must name a recoverable uncertain '
          + 'action in this session',
        400,
      );
    }
  }
  let data_diagnosis: ChatDataDiagnosisContext | undefined;
  if (safe.data_diagnosis !== undefined) {
    const diagnosisArg = safe.data_diagnosis;
    if (
      diagnosisArg === null
      || typeof diagnosisArg !== 'object'
      || Array.isArray(diagnosisArg)
    ) {
      throw new RpcError(
        'bad_request',
        'chat.send: data_diagnosis must be an object',
        400,
      );
    }
    const diagnosis = diagnosisArg as Record<string, unknown>;
    const plan_id = ensureNonEmptyString(
      'chat.send',
      'data_diagnosis.plan_id',
      diagnosis.plan_id,
    );
    const run_id = ensureNonEmptyString(
      'chat.send',
      'data_diagnosis.run_id',
      diagnosis.run_id,
    );
    if (
      diagnosis.intent !== undefined
      && !isChatDataDiagnosisIntent(diagnosis.intent)
    ) {
      throw new RpcError(
        'bad_request',
        'chat.send: data_diagnosis.intent must be explanation or safe_check',
        400,
      );
    }
    if (
      diagnosis.relationship !== undefined
      && !isChatDataDiagnosisRelationship(diagnosis.relationship)
    ) {
      throw new RpcError(
        'bad_request',
        'chat.send: data_diagnosis.relationship must be one of '
          + 'action | involved | derived',
        400,
      );
    }
    if (deps.planApprovalStore?.listForSession === undefined) {
      throw new RpcError(
        'not_configured',
        'chat.send: data diagnosis history is unavailable',
        501,
      );
    }
    const records = await deps.planApprovalStore.listForSession(session_id);
    const origin = records.find((record) => record.plan.plan_id === plan_id);
    if (
      origin === undefined
      || origin.plan.status !== 'approved'
      || origin.plan.consumed_at === undefined
      || origin.execution === undefined
    ) {
      throw new RpcError(
        'bad_request',
        'chat.send: data_diagnosis.plan_id must name a consumed action '
          + 'with execution history in this session',
        400,
      );
    }
    const receiptRunId =
      'run_id' in origin.execution
      && typeof origin.execution.run_id === 'string'
      && origin.execution.run_id.length > 0
        ? origin.execution.run_id
        : undefined;
    if (receiptRunId !== undefined && receiptRunId !== run_id) {
      throw new RpcError(
        'bad_request',
        'chat.send: data_diagnosis.run_id does not match the action receipt',
        400,
      );
    }
    data_diagnosis = {
      kind: 'data_verification',
      plan_id,
      run_id,
      intent: isChatDataDiagnosisIntent(diagnosis.intent)
        ? diagnosis.intent
        : 'explanation',
      run_correlation:
        receiptRunId === run_id ? 'matched' : 'unverified',
      ...(isChatDataDiagnosisRelationship(diagnosis.relationship)
        ? { relationship: diagnosis.relationship }
        : {}),
    };
  }
  // Ack-before-run — resolve the rpc at the turn's COMMIT POINT (the
  // user message durably appended; `on_accepted` fires) instead of at
  // turn completion, so a legitimately-slow model can no longer
  // surface as a misleading `rpc chat.send timeout`. Caller-reason
  // failures (unknown session, a locked vault failing the chat-tail
  // read) still throw BEFORE the seam fires and reject the rpc exactly
  // as before. The detached completion promise is WATCHED, never
  // dropped: a post-accept shell throw can't reject the resolved rpc,
  // so it surfaces as the failure-class `engine.turn_failed`
  // transparency event (the PB7 failure paint renders it under the
  // turn; § B.15 user-must-see) + the error detail in the server log
  // (the event payload is deliberately bare — error text can carry
  // user content). An orchestrator that never fires the seam (a
  // stub / fake in tests) degenerates to the old ack-after-run shape.
  return new Promise<ChatTurnAcceptance & {
    turn_id: string;
    data_diagnosis?: ChatDataDiagnosisContext;
  }>((resolve, reject) => {
    let acceptedTurnId: string | null = null;
    deps.orchestrator
      .runTurn({
        ...(submission_id ? { submission_id } : {}),
        ...(queue_generation ? { queue_generation } : {}),
        ...(draftRevision ? { saved_draft_revision: draftRevision } : {}),
        ...(safe.repeat === true ? { repeat: true } : {}),
        ...(reply_to_message_id ? { reply_to_message_id } : {}),
        session_id,
        message,
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(mail_refs.length > 0 ? { mail_refs } : {}),
        ...(calendar_refs.length > 0 ? { calendar_refs } : {}),
        picker_state: {
          current: pickerCurrent as ChatPickerTarget,
        },
        ...(modelPref ? { model_pref: modelPref } : {}),
        ...(time_zone ? { time_zone } : {}),
        ...(continuation_of_turn_id
          ? { continuation_of_turn_id }
          : {}),
        ...(retry_of_plan_id ? { retry_of_plan_id } : {}),
        ...(revisionOf !== undefined ? { revision_of_plan_id: revisionOf } : {}),
        ...(data_diagnosis ? { data_diagnosis } : {}),
        ...(readOnly ? { read_only: true } : {}),
        ...(readOnlyMessage ? { read_only_message: true } : {}),
        ...(mail_work ? { mail_work } : {}),
        on_accepted: (ack) => {
          acceptedTurnId = ack.turn_id;
          resolve({
            ...ack,
            turn_id: ack.turn_id,
            ...(data_diagnosis ? { data_diagnosis } : {}),
          });
        },
      })
      .then((full) => {
        if (acceptedTurnId === null) {
          resolve({
            turn_id: full.turn_id,
            ...(data_diagnosis ? { data_diagnosis } : {}),
          });
        }
      })
      .catch((err) => {
        if (acceptedTurnId === null) {
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        console.error('[chat] turn failed after accept', err);
        if (deps.broadcast) {
          try {
            deps.broadcast.emit({
              kind: 'chat.transparency',
              session_id,
              turn_id: acceptedTurnId,
              event: { kind: 'engine.turn_failed' },
            });
          } catch {
            // Broadcast failures are observability-only.
          }
        }
      });
  });
};

/** Persist the owner's explicit closure of one completed safe-check answer.
 * The exact assistant row and durable safe-check intent are required; model
 * prose alone can never manufacture a resolution target. Re-selecting the
 * current status is idempotent and preserves its original timestamp. */
export const handleDataDiagnosisResolve = async (
  deps: ChatRpcDeps,
  args: {
    session_id: string;
    message_id: string;
    status: string;
  },
): Promise<{ resolution: ChatDataDiagnosisResolution }> => {
  const safe = ensureRecordArgs('chat.data_diagnosis.resolve', args);
  const session_id = ensureNonEmptyString(
    'chat.data_diagnosis.resolve',
    'session_id',
    safe.session_id,
  );
  const message_id = ensureNonEmptyString(
    'chat.data_diagnosis.resolve',
    'message_id',
    safe.message_id,
  );
  if (!isChatDataDiagnosisResolutionStatus(safe.status)) {
    throw new RpcError(
      'bad_request',
      'chat.data_diagnosis.resolve: status must be resolved, '
        + 'still_uncertain, or needs_new_action',
      400,
    );
  }
  ensureSession(deps, session_id);
  const messages = await deps.store.listMessages(session_id);
  const message = messages.find((candidate) => candidate.id === message_id);
  if (message === undefined) {
    throw new RpcError(
      'not_found',
      `chat.data_diagnosis.resolve: message ${message_id} not found`,
      404,
    );
  }
  if (
    message.role !== 'assistant'
    || message.data_diagnosis?.intent !== 'safe_check'
  ) {
    throw new RpcError(
      'bad_request',
      'chat.data_diagnosis.resolve: message must be a completed safe-check answer',
      400,
    );
  }
  const previousResolution = message.data_diagnosis_resolution;
  if (deps.store.setDataDiagnosisResolution === undefined) {
    if (previousResolution?.status === safe.status) {
      return { resolution: previousResolution };
    }
    throw new RpcError(
      'not_configured',
      'Durable safe-check closure is unavailable.',
      501,
    );
  }
  const priorResolvedAt =
    previousResolution?.resolved_at ?? -1;
  const resolution: ChatDataDiagnosisResolution = {
    status: safe.status,
    // Preserve last-writer ordering even when two owner choices land in the
    // same clock millisecond. Clients can safely ignore a delayed older event.
    resolved_at: Math.max(
      (deps.now ?? Date.now)(),
      priorResolvedAt + 1,
    ),
  };
  const updated = await deps.store.setDataDiagnosisResolution(
    session_id,
    message_id,
    resolution,
  );
  if (updated === null) {
    throw new RpcError(
      'not_found',
      `chat.data_diagnosis.resolve: message ${message_id} not found`,
      404,
    );
  }
  const persistedResolution = updated.data_diagnosis_resolution;
  if (persistedResolution === undefined) {
    throw new RpcError(
      'internal_error',
      'chat.data_diagnosis.resolve: closure was not persisted',
      500,
    );
  }
  const changed =
    previousResolution?.status !== persistedResolution.status
    || previousResolution.resolved_at !== persistedResolution.resolved_at;
  if (changed) {
    try {
      deps.broadcast?.emit({
        kind: 'chat.data_diagnosis_resolved',
        session_id,
        message_id,
        resolution: persistedResolution,
      });
    } catch {
      // Broadcast is best-effort; reload hydration reads the durable closure.
    }
  }
  return { resolution: persistedResolution };
};

/** D-329 — the proposal, when it is a held write still waiting for its answer. A cancel
 *  that cannot read the plan (its payload locked or unreadable) falls through to the plain
 *  cancel, which needs no payload. */
const heldPlan = async (
  deps: ChatRpcDeps,
  plan_id: string,
  next_status: 'approved' | 'cancelled',
): Promise<ChatPlanProposal | undefined> => {
  let plan: ChatPlanProposal | undefined;
  try {
    plan = await deps.planApprovalStore!.get(plan_id);
  } catch (error) {
    if (next_status === 'approved') throw error;
    return undefined;
  }
  return plan?.hold !== undefined && plan.status === 'proposed' ? plan : undefined;
};

/** D-329 — approve or cancel a held write from its card: the card's buttons answer the ask
 *  every approval channel shows. Approving runs the write now, through its hold's resume; the
 *  plan is then resolved here too (the settlement may not have landed), and a decision made
 *  elsewhere first is reported as it stands.
 *
 *  ⛔ A CANCEL WHOSE ASK WAS ALREADY APPROVED IS NOT A CANCEL. The write ran, or is running,
 *  on that approval, so the plan keeps its state; marking it cancelled would say the opposite
 *  of what happened.
 *
 *  D-336 slice E — `edit`, the owner's change made while approving, is written once the ask
 *  is found open and before it is answered, so the write runs it (`chat-plan-edits.ts`).
 *
 *  D-341 — `alwaysAllow` approves with the second answer the ask offers (`hold.always_allow`): a
 *  scheduled run's standing pre-approval ("Always allow for this scheduled prompt"), or (D-177
 *  N.15) the owner's own chat's kind grant ("Allow in this chat"). The resume grants
 *  it, then runs the write. */
const resolveHeldPlanRpc = async (
  deps: ChatRpcDeps,
  method: 'chat.plan.approve' | 'chat.plan.cancel',
  next_status: 'approved' | 'cancelled',
  plan: ChatPlanProposal,
  edit?: HeldPlanEdit,
  alwaysAllow = false,
): Promise<{ plan: ChatPlanProposal }> => {
  const store = deps.planApprovalStore!;
  if (deps.answerHeldPlanAsk === undefined) {
    throw new RpcError(
      'not_configured',
      `${method}: approvals are not wired, so plan_id '${plan.plan_id}' cannot be answered here`,
      501,
    );
  }
  const editHeldPlan = deps.editHeldPlan;
  if (edit !== undefined && editHeldPlan === undefined) {
    throw new RpcError(
      'not_configured',
      `${method}: changes made while approving are not wired, so plan_id '${plan.plan_id}' was not answered`,
      501,
    );
  }
  const always = alwaysAllow && next_status === 'approved';
  // D-177 §N.15.9 (1c-b) — the holds a round's one approval answered with this one.
  const together: string[] = [];
  const answer = await deps.answerHeldPlanAsk(
    plan.hold!.run_id,
    next_status === 'approved' ? always ? 'allow_offered' : 'approve' : 'deny',
    // Every yes from the card, with a change or not: the hold must run what the card shows.
    editHeldPlan === undefined ? undefined : async () => { await editHeldPlan(plan, edit); },
    { ...(edit !== undefined ? { edited: true } : {}), together: (runs) => { together.push(...runs); } },
  );
  if (answer === 'ignored') {
    // The card's own label for its second answer: "Always allow for this scheduled prompt", or
    // (D-177 N.15) "Allow in this chat".
    throw new RpcError('bad_request', always
      ? `${method}: the approval for plan_id '${plan.plan_id}' no longer offers "${plan.hold?.always_allow ?? 'that answer'}"; say yes once instead`
      : `${method}: the approval for plan_id '${plan.plan_id}' refused this answer`, 400);
  }
  if (answer === 'expired') {
    // The hold expired unanswered and the card was never told: it lapses now, with nothing
    // run, whichever button was pressed.
    const lapsed = await store.lapseHold?.(plan.plan_id, plan.hold!.run_id, (deps.now ?? Date.now)());
    if (lapsed === undefined) {
      throw new RpcError('not_found', `${method}: plan_id '${plan.plan_id}' was removed mid-resolve`, 404);
    }
    try {
      deps.broadcast?.emit({ kind: 'chat.plan_resolved', session_id: lapsed.session_id,
        turn_id: lapsed.turn_id, plan: lapsed });
    } catch {
      // Broadcast failures are observability-only.
    }
    return { plan: lapsed };
  }
  if (answer === 'no_ask' && next_status === 'approved') {
    // Not raised yet: a boot raises a lost one.
    throw new RpcError(
      'conflict',
      `${method}: the approval for plan_id '${plan.plan_id}' is not ready yet; try again in a moment`,
      409,
    );
  }
  if (answer === 'closed') {
    return { plan: (await store.get(plan.plan_id)) ?? plan };
  }
  // Answered here, or (a cancel) no ask is out: this decision is the plan's.
  const now = deps.now ?? Date.now;
  const resolved = await store.resolve(plan.plan_id, next_status, now());
  if (resolved === undefined) {
    throw new RpcError('not_found', `${method}: plan_id '${plan.plan_id}' was removed mid-resolve`, 404);
  }
  if (resolved.status === next_status) {
    void safeLogActivity(
      deps.auditLog,
      next_status === 'approved' ? 'chat_plan_approved' : 'chat_plan_cancelled',
      `${resolved.session_id}:${resolved.turn_id}:${resolved.tool}`,
      JSON.stringify({ plan_id: resolved.plan_id, tier: resolved.tier, classification: resolved.classification,
        hold_run_id: plan.hold!.run_id,
        ...(edit !== undefined && next_status === 'approved' ? { edited: Object.keys(edit.overrides) } : {}),
        ...(always ? { always_allow: true } : {}) }),
    );
    try {
      deps.broadcast?.emit({ kind: 'chat.plan_resolved', session_id: resolved.session_id,
        turn_id: resolved.turn_id, plan: resolved });
    } catch {
      // Broadcast failures are observability-only.
    }
    if (next_status === 'cancelled' && deps.executionCaseLifecycle) {
      try {
        await deps.executionCaseLifecycle.finalizeTurn({ session_id: resolved.session_id, turn_id: resolved.turn_id });
      } catch {
        // Learning is advisory, as on a plain card's cancel.
      }
    }
  }
  // D-177 §N.15.9 (1c-b) — a round's one approval answered every hold it kept: each one's plan is
  // the owner's answer too, as if its own card had been answered.
  for (const run_id of together) {
    if (run_id === plan.hold!.run_id) continue;
    const other = await store.findByHoldRun?.(run_id);
    if (other === undefined || other.status !== 'proposed' || other.hold?.run_id !== run_id) continue;
    const answeredWith = await store.resolve(other.plan_id, next_status, now());
    if (answeredWith?.status !== next_status) continue;
    void safeLogActivity(
      deps.auditLog,
      next_status === 'approved' ? 'chat_plan_approved' : 'chat_plan_cancelled',
      `${answeredWith.session_id}:${answeredWith.turn_id}:${answeredWith.tool}`,
      JSON.stringify({ plan_id: answeredWith.plan_id, tier: answeredWith.tier, classification: answeredWith.classification,
        hold_run_id: run_id, answered_with: plan.plan_id, ...(always ? { always_allow: true } : {}) }),
    );
    try {
      deps.broadcast?.emit({ kind: 'chat.plan_resolved', session_id: answeredWith.session_id,
        turn_id: answeredWith.turn_id, plan: answeredWith });
    } catch {
      // Broadcast failures are observability-only.
    }
  }
  return { plan: resolved };
};

/** D-433 — "Yes to all" and "No to all" on a card: each line named and still open gets its own answer, in the card's order.
 *  ⛔ Only a line named, which is one the app had drawn. One that cannot be answered stops no other. */
const resolveCardRpc = async (
  deps: ChatRpcDeps,
  method: 'chat.plan.approve' | 'chat.plan.cancel',
  next_status: 'approved' | 'cancelled',
  plan_id: string,
  named: unknown,
  alwaysAllow: boolean,
): Promise<{ plan: ChatPlanProposal }> => {
  const store = deps.planApprovalStore!;
  const plan = await store.get(plan_id);
  if (!Array.isArray(named) || plan?.hold?.card === undefined) {
    throw new RpcError('bad_request', `${method}: card_plan_ids names the lines of a card, and plan_id '${plan_id}' is on none`, 400);
  }
  let failed: unknown;
  // "Allow in this chat" goes with the first line still open, as on the shared approval. ⛔ Not given: no yes for the others.
  let always = alwaysAllow;
  for (const line of await store.listCard?.(plan.session_id, plan.hold.card) ?? []) {
    if (!named.includes(line.plan_id)) continue;
    try {
      const held = await heldPlan(deps, line.plan_id, next_status);
      if (held !== undefined) await resolveHeldPlanRpc(deps, method, next_status, held, undefined, always);
      if (held !== undefined) always = false;
    } catch (error) {
      if (always) throw error;
      failed ??= error;
    }
  }
  if (failed !== undefined) throw failed;
  return { plan: await store.get(plan_id) ?? plan };
};

/** D-341 — `chat.plan.approve`'s `always_allow`: absent or `false` is a plain yes. */
const readAlwaysAllow = (method: string, value: unknown): boolean => {
  if (value === undefined || value === false) return false;
  if (value === true) return true;
  throw new RpcError('bad_request', `${method}: always_allow must be true or false`, 400);
};

/** D-137 P3 § A.11 — shared resolve helper. Validates the rpc args,
 *  looks up the plan, flips status, broadcasts + audits, returns the
 *  resolved plan to the caller. The approve / cancel handlers share
 *  every step except the target status; factoring keeps the per-rpc
 *  body to one line + one explicit status arg. */
const resolvePlanRpc = async (
  deps: ChatRpcDeps,
  method: 'chat.plan.approve' | 'chat.plan.cancel',
  next_status: 'approved' | 'cancelled',
  args: unknown,
): Promise<{ plan: ChatPlanProposal }> => {
  if (!deps.planApprovalStore) {
    throw new RpcError(
      'not_configured',
      `${method}: plan-approval store is not wired (dbless / pre-init)`,
      501,
    );
  }
  const safe = ensureRecordArgs(method, args);
  const plan_id = ensureNonEmptyString(method, 'plan_id', safe.plan_id);
  // D-341 — a yes with the standing pre-approval its ask offers. A plan whose ask offers none
  // refuses it rather than approve once, which the owner did not choose.
  const alwaysAllow = next_status === 'approved' && readAlwaysAllow(method, safe.always_allow);
  if (safe.card_plan_ids !== undefined) return resolveCardRpc(deps, method, next_status, plan_id, safe.card_plan_ids, alwaysAllow);
  // D-329 — a held write's card answers its hold's ask; the settlement does the rest.
  const held = await heldPlan(deps, plan_id, next_status);
  // D-336 slice E — the owner's change, made while approving: checked before anything is
  // answered. A plan that takes none refuses one rather than run what it first showed.
  const edited = next_status === 'approved' ? safe.edited_args : undefined;
  if (held !== undefined) {
    if (alwaysAllow && held.hold!.always_allow === undefined) {
      throw new RpcError('bad_request', `${method}: plan_id '${plan_id}' offers no standing pre-approval`, 400);
    }
    const edit = readHeldPlanEdit(held, edited, deps.claimRecords ?? {});
    return resolveHeldPlanRpc(deps, method, next_status, held, edit, alwaysAllow);
  }
  // Approval must recover the exact reviewed payload before any state change.
  // Cancellation is the safe exception: the durable store may cancel a
  // proposed shell even when corrupt ciphertext made its details unreadable.
  if (next_status === 'approved') {
    // D-188 — not while paused: the plan's writes run as the owner's AI, which the pause stops,
    // so approving could only end in their refusal. It waits for Resume; cancelling still works.
    if (deps.isServerPaused?.() === true) {
      throw new RpcError(PAUSED_APPROVAL_CODE, PAUSED_PLAN_REFUSAL, 409);
    }
    const existing = await deps.planApprovalStore.get(plan_id);
    if (!existing) {
      throw new RpcError(
        'not_found',
        `${method}: plan_id '${plan_id}' not found`,
        404,
      );
    }
    if (existing.status !== 'proposed') {
      throw new RpcError(
        'bad_request',
        `${method}: plan_id '${plan_id}' is already resolved (status=${existing.status})`,
        400,
      );
    }
    if (edited !== undefined && (edited === null || typeof edited !== 'object' || Object.keys(edited).length > 0)) {
      throw new RpcError('bad_request', `${method}: plan_id '${plan_id}' takes no change while approving`, 400);
    }
    if (alwaysAllow) {
      throw new RpcError('bad_request', `${method}: plan_id '${plan_id}' offers no standing pre-approval`, 400);
    }
  }
  const now = deps.now ?? Date.now;
  const resolved = await deps.planApprovalStore.resolve(
    plan_id,
    next_status,
    now(),
  );
  if (!resolved) {
    // The plan was removed or its exact reviewed payload became unavailable
    // before approval. Surface a closed 404 rather than mutating blindly.
    throw new RpcError(
      'not_found',
      `${method}: plan_id '${plan_id}' was removed mid-resolve`,
      404,
    );
  }
  if (resolved.status !== next_status) {
    throw new RpcError(
      'bad_request',
      `${method}: plan_id '${plan_id}' is already resolved (status=${resolved.status})`,
      400,
    );
  }
  await announcePlanResolution(deps, resolved, next_status);
  return { plan: resolved };
};

const announcePlanResolution = async (
  deps: ChatRpcDeps, resolved: ChatPlanProposal, next_status: 'approved' | 'cancelled',
): Promise<void> => {
  // Audit + broadcast. Audit failures are best-effort; broadcast
  // failures are best-effort. Neither aborts the rpc — the rpc itself
  // succeeded.
  void safeLogActivity(
    deps.auditLog,
    next_status === 'approved' ? 'chat_plan_approved' : 'chat_plan_cancelled',
    `${resolved.session_id}:${resolved.turn_id}:${resolved.tool}`,
    JSON.stringify({
      plan_id: resolved.plan_id,
      tier: resolved.tier,
      classification: resolved.classification,
    }),
  );
  if (deps.broadcast) {
    try {
      deps.broadcast.emit({
        kind: 'chat.plan_resolved',
        session_id: resolved.session_id,
        turn_id: resolved.turn_id,
        plan: resolved,
      });
    } catch {
      // Broadcast failures are observability-only.
    }
  }
  if (next_status === 'cancelled' && deps.executionCaseLifecycle) {
    try {
      await deps.executionCaseLifecycle.finalizeTurn({
        session_id: resolved.session_id,
        turn_id: resolved.turn_id,
      });
    } catch {
      // Learning is advisory. The cancellation is already durable and must not
      // be rolled back or surfaced as failed because compilation was unavailable.
    }
  }
};

export const handlePlanRequestRevision = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<ChatPlanRevisionResult> => {
  const method = 'chat.plan.request_revision';
  const input = ensureRecordArgs(method, args);
  const plan_id = ensureNonEmptyString(method, 'plan_id', input.plan_id);
  const session_id = ensureNonEmptyString(method, 'session_id', input.session_id);
  const args_hash = ensureNonEmptyString(method, 'args_hash', input.args_hash);
  const correction = typeof input.correction === 'string' ? input.correction.trim() : '';
  if (!correction || correction.length > CHAT_PLAN_REVISION_NOTE_MAX) {
    throw new RpcError('bad_request', `Enter a correction of up to ${CHAT_PLAN_REVISION_NOTE_MAX} characters.`, 400);
  }
  const store = deps.planApprovalStore;
  if (!store?.requestRevision) throw new RpcError('not_configured', 'Chat revisions are unavailable on this server.', 501);
  try {
    const { result, changed } = await store.requestRevision({ plan_id, session_id, args_hash, correction }, (deps.now ?? Date.now)());
    if (changed && result.outcome === 'requested') await announcePlanResolution(deps, result.record.plan, 'cancelled');
    return result;
  } catch (error) {
    if (error instanceof ChatVaultLockedError) throw new RpcError('vault_locked', 'Unlock the server vault to save the correction.', 409);
    throw error;
  }
};

export const handlePlanApprove = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ plan: ChatPlanProposal }> =>
  resolvePlanRpc(deps, 'chat.plan.approve', 'approved', args);

export const handlePlanCancel = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ plan: ChatPlanProposal }> =>
  resolvePlanRpc(deps, 'chat.plan.cancel', 'cancelled', args);

const executionCaseFeedbackTarget = (
  deps: ChatRpcDeps,
  args: unknown,
  method: 'chat.execution.feedback' | 'chat.execution.feedback.retract',
): ExecutionCaseFeedbackTarget => {
  const safe = ensureRecordArgs(method, args);
  const allowed = new Set([
    'session_id',
    'turn_id',
    'kind',
    'source_plan_id',
  ]);
  if (Object.keys(safe).some((key) => !allowed.has(key))) {
    throw new RpcError(
      'bad_request',
      `${method}: unexpected field`,
      400,
    );
  }
  const session_id = ensureNonEmptyString(
    method,
    'session_id',
    safe.session_id,
  );
  ensureSession(deps, session_id);
  const turn_id = ensureNonEmptyString(method, 'turn_id', safe.turn_id);
  if (!isExecutionCaseFeedbackKind(safe.kind)) {
    throw new RpcError(
      'bad_request',
      `${method}: kind must be accepted, corrected, rejected, or undone`,
      400,
    );
  }
  const source_plan_id = safe.source_plan_id === undefined
    ? undefined
    : ensureNonEmptyString(
        method,
        'source_plan_id',
        safe.source_plan_id,
      );
  return {
    session_id,
    turn_id,
    kind: safe.kind,
    ...(source_plan_id ? { source_plan_id } : {}),
  };
};

const throwExecutionCaseFeedbackTargetError = (
  method: 'chat.execution.feedback' | 'chat.execution.feedback.retract',
  result: {
    ok: false;
    reason: 'span_not_found' | 'plan_not_in_span';
  },
): never => {
  throw new RpcError(
    result.reason === 'span_not_found' ? 'not_found' : 'bad_request',
    result.reason === 'span_not_found'
      ? `${method}: turn is not anchored to this session`
      : `${method}: source_plan_id is not part of the resolved span`,
    result.reason === 'span_not_found' ? 404 : 400,
  );
};

export const handleExecutionCaseFeedback = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ recorded: boolean }> => {
  const method = 'chat.execution.feedback';
  if (!deps.executionCaseFeedbackRecorder) {
    throw new RpcError(
      'not_configured',
      `${method}: execution-case feedback is not wired`,
      501,
    );
  }
  const result = await deps.executionCaseFeedbackRecorder.record(
    executionCaseFeedbackTarget(deps, args, method),
  );
  if (result.ok) return { recorded: result.recorded };
  return throwExecutionCaseFeedbackTargetError(method, result);
};

export const handleExecutionCaseFeedbackRetract = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ retracted: boolean }> => {
  const method = 'chat.execution.feedback.retract';
  if (!deps.executionCaseFeedbackRecorder) {
    throw new RpcError(
      'not_configured',
      `${method}: execution-case feedback is not wired`,
      501,
    );
  }
  const result = await deps.executionCaseFeedbackRecorder.retract(
    executionCaseFeedbackTarget(deps, args, method),
  );
  if (result.ok) return { retracted: result.retracted };
  return throwExecutionCaseFeedbackTargetError(method, result);
};

export const handleExecutionCaseDiagnostics = async (
  deps: ChatRpcDeps,
): Promise<unknown> => {
  const method = 'chat.execution.diagnostics';
  if (!deps.executionCaseDiagnostics) {
    throw new RpcError(
      'not_configured',
      `${method}: execution-case diagnostics are not wired`,
      501,
    );
  }
  return deps.executionCaseDiagnostics();
};

export const handleExecutionCaseLearned = async (
  deps: ChatRpcDeps,
): Promise<{ cases: ExecutionCaseLearnedEntry[]; browser_flows?: ExecutionBrowserFlowEntry[] }> => {
  const method = 'chat.execution.learned';
  if (!deps.executionCaseLearned) {
    throw new RpcError(
      'not_configured',
      `${method}: execution cases are not wired`,
      501,
    );
  }
  return {
    cases: await deps.executionCaseLearned(),
    // D-335 slice W4 — the browser flows the owner kept, beside the cases.
    ...(deps.executionBrowserFlows ? { browser_flows: await deps.executionBrowserFlows.list() } : {}),
  };
};

/** D-335 slice W4 — the flow id an owner-only browser flow rpc names. */
const browserFlowId = (method: string, args: unknown): string => {
  const safe = ensureRecordArgs(method, args);
  const flowId = safe.flow_id;
  if (typeof flowId !== 'string' || flowId.trim().length === 0) {
    throw new RpcError('bad_request', `${method}: flow_id is required`, 400);
  }
  return flowId;
};

export const handleExecutionBrowserFlowForget = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ removed: boolean }> => {
  const method = 'chat.execution.browser_flow.forget';
  if (!deps.executionBrowserFlows) {
    throw new RpcError('not_configured', `${method}: browser flows are not wired`, 501);
  }
  // An unknown id is `removed: false`, as a case's forget answers.
  return { removed: await deps.executionBrowserFlows.forget(browserFlowId(method, args)) };
};

export const handleExecutionBrowserFlowRecipe = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ ok: boolean; recipe?: RecipeDefinition; issues: string[]; reason?: string }> => {
  const method = 'chat.execution.browser_flow.recipe';
  if (!deps.executionBrowserFlows) {
    throw new RpcError('not_configured', `${method}: browser flows are not wired`, 501);
  }
  return deps.executionBrowserFlows.recipe(browserFlowId(method, args));
};

/** D-402 slice A4 — "Make a recipe" on a request in the owner's chat: the turn names the request, and
 *  every turn of it is compiled (an action held for approval ran in a turn of its own). */
export const handleExecutionRequestRecipe = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<
  | { ok: true; draft_id: string; kitchen_path: string; recipe_id?: string; issues: string[] }
  | { ok: false; reason: 'nothing_kept' | 'no_actions' | 'invalid_recipe' | 'changes_in_progress'; issues: string[] }
> => {
  const method = 'chat.execution.request_recipe';
  if (!deps.executionRequestRecipe) {
    throw new RpcError('not_configured', `${method}: making a recipe of a request is not wired`, 501);
  }
  const safe = ensureRecordArgs(method, args);
  const { session_id, turn_id } = safe;
  if (typeof session_id !== 'string' || session_id.trim().length === 0
    || typeof turn_id !== 'string' || turn_id.trim().length === 0) {
    throw new RpcError('bad_request', `${method}: session_id and turn_id are required`, 400);
  }
  return deps.executionRequestRecipe({ session_id, turn_id });
};

/** D-402 slice E4b — "Carry on in Chat" from a run a hand-off stopped. ⛔ Sends nothing: the answer
 *  is a chat and the message its composer starts with, which the owner sends. */
export const handleExecutionCarryOn = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<RunCarryOnResult> => {
  const method = 'chat.execution.carry_on';
  if (!deps.executionCarryOn) {
    throw new RpcError('not_configured', `${method}: carrying on a run in the chat is not wired`, 501);
  }
  const safe = ensureRecordArgs(method, args);
  const { run_id } = safe;
  if (typeof run_id !== 'string' || run_id.trim().length === 0 || run_id.length > 200) {
    throw new RpcError('bad_request', `${method}: run_id is required`, 400);
  }
  return deps.executionCarryOn(run_id, {
    exists: (session_id) => Boolean(deps.store.getSession(session_id)),
    create: async (title) => (await handleSessionCreate(deps, { title })).session_id,
  });
};

export const handleExecutionCaseForget = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ removed: boolean; cases_remaining: number }> => {
  const method = 'chat.execution.forget';
  if (!deps.executionCaseForget) {
    throw new RpcError(
      'not_configured',
      `${method}: execution cases are not wired`,
      501,
    );
  }
  const safe = ensureRecordArgs(method, args);
  const caseId = safe.case_id;
  if (typeof caseId !== 'string' || caseId.trim().length === 0) {
    throw new RpcError('bad_request', `${method}: case_id is required`, 400);
  }
  // ⚠ An unknown id resolves to `removed: false` rather than an error. The
  // owner may be forgetting a case a concurrent turn already superseded, and a
  // failure there would read as "forgetting is broken" for an outcome that is
  // exactly what they asked for.
  return deps.executionCaseForget(caseId);
};

export const handleExecutionCaseAuthored = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ recorded: boolean }> => {
  const method = 'chat.execution.authored';
  if (!deps.executionCaseAuthored) {
    throw new RpcError(
      'not_configured',
      `${method}: execution cases are not wired`,
      501,
    );
  }
  const safe = ensureRecordArgs(method, args);
  const caseId = safe.case_id;
  const recipeId = safe.recipe_id;
  if (typeof caseId !== 'string' || caseId.trim().length === 0) {
    throw new RpcError('bad_request', `${method}: case_id is required`, 400);
  }
  if (typeof recipeId !== 'string' || recipeId.trim().length === 0) {
    throw new RpcError('bad_request', `${method}: recipe_id is required`, 400);
  }
  return deps.executionCaseAuthored({ case_id: caseId, recipe_id: recipeId });
};

export const handleExecutionCaseDraftRecipe = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{
  ok: boolean;
  recipe?: RecipeDefinition;
  issues: string[];
  reason?: string;
  request_aliased?: boolean;
}> => {
  const method = 'chat.execution.draft_recipe';
  if (!deps.executionCaseDraftRecipe) {
    throw new RpcError(
      'not_configured',
      `${method}: recipe drafting is not wired`,
      501,
    );
  }
  const safe = ensureRecordArgs(method, args);
  const caseId = safe.case_id;
  if (typeof caseId !== 'string' || caseId.trim().length === 0) {
    throw new RpcError('bad_request', `${method}: case_id is required`, 400);
  }
  const prompt = typeof safe.prompt === 'string' ? safe.prompt : '';
  // ⛔ REFINEMENT, and it is only ever a HINT to the model. Whatever arrives
  // here is shape-stripped and re-validated downstream exactly like a first
  // pass, so a caller cannot smuggle a recipe into existence through it — it
  // shortens the model's work, it does not bypass anything.
  const previousRecipe = safe.previous_recipe;
  const result = await deps.executionCaseDraftRecipe({
    case_id: caseId,
    prompt,
    ...(previousRecipe !== undefined && previousRecipe !== null
      ? { previous_recipe: previousRecipe }
      : {}),
  });
  // ⚠ A model that wrote something unusable is not an rpc FAILURE — the owner
  // asked for a draft, and the validator's findings are a better answer than a
  // thrown error with nothing to look at. Only an unwired surface throws.
  return result.ok
    ? {
        ok: true,
        recipe: result.recipe,
        issues: result.issues,
        request_aliased: result.request_aliased,
      }
    : { ok: false, issues: result.issues, reason: result.reason };
};

export const handleSetPicker = (
  deps: ChatRpcDeps,
  args: { session_id: string; picker_state: { current: string } },
): { ok: true } => {
  const safe = ensureRecordArgs('chat.session.set_picker', args);
  const session_id = ensureNonEmptyString(
    'chat.session.set_picker',
    'session_id',
    safe.session_id,
  );
  ensureSession(deps, session_id);
  const pickerArg = safe.picker_state;
  if (
    !pickerArg
    || typeof pickerArg !== 'object'
    || typeof (pickerArg as { current?: unknown }).current !== 'string'
    || ((pickerArg as { current: string }).current.length === 0)
  ) {
    throw new RpcError(
      'bad_request',
      'chat.session.set_picker: picker_state.current is required',
      400,
    );
  }
  const target = ensureValidPickerTarget(
    'chat.session.set_picker',
    (pickerArg as { current: string }).current,
  );
  // D-137 P4 § A.7.1 — strict per-pair gate.
  ensurePeerPickerTargetIsLive('chat.session.set_picker', target, deps);
  deps.store.setPicker(session_id, target as ChatPickerTarget);
  safeBroadcast(deps.broadcast, 'picker', session_id, { current: target });
  return { ok: true };
};

export const handleSetModelPref = (
  deps: ChatRpcDeps,
  args: {
    session_id: string;
    model_pref: { current: string; model_hint?: unknown; source_id?: unknown };
  },
): { ok: true } => {
  const safe = ensureRecordArgs('chat.session.set_model_pref', args);
  const session_id = ensureNonEmptyString(
    'chat.session.set_model_pref',
    'session_id',
    safe.session_id,
  );
  ensureSession(deps, session_id);
  const modelArg = safe.model_pref;
  if (
    !modelArg
    || typeof modelArg !== 'object'
    || typeof (modelArg as { current?: unknown }).current !== 'string'
    || !CHAT_MODEL_ROUTING_LAYER_SET.has(
      (modelArg as { current: string }).current as ChatModelRoutingLayer,
    )
  ) {
    throw new RpcError(
      'bad_request',
      'chat.session.set_model_pref: model_pref.current must be one of free_pool | byok',
      400,
    );
  }
  const currentLayer = (modelArg as { current: string }).current as ChatModelRoutingLayer;
  const modelHint = ensureOptionalModelHint(
    'chat.session.set_model_pref',
    (modelArg as { model_hint?: unknown }).model_hint,
  );
  // D-191 Phase 6 — the EXACT picked slot. Persisted so the turn PINS it at the
  // matcher (fail-closed, INV3). Validated to a `ChatModelSourceId`; a missing /
  // malformed value → no pin (the turn falls back to `model_hint` routing).
  const sourceIdRaw = (modelArg as { source_id?: unknown }).source_id;
  const sourceId = isChatModelSourceId(sourceIdRaw) ? sourceIdRaw : undefined;
  deps.store.setModelPref(session_id, {
    current: currentLayer,
    ...(modelHint ? { model_hint: modelHint } : {}),
    ...(sourceId ? { source_id: sourceId } : {}),
  });
  // `overridden: true` — set_model_pref establishes an explicit per-session
  // override (it now wins over the per-pair global default until cleared).
  safeBroadcast(deps.broadcast, 'model_pref', session_id, {
    current: currentLayer,
    ...(modelHint ? { model_hint: modelHint } : {}),
    ...(sourceId ? { source_id: sourceId } : {}),
    overridden: true,
  });
  return { ok: true };
};

/** D-167 chat provider-threading — drop a session's explicit model-pref
 *  override; the session reverts to inheriting the per-pair global default.
 *  Broadcasts the resulting EFFECTIVE (inherited) layer so clients re-render
 *  the header badge without an rpc round-trip. */
export const handleClearModelPref = (
  deps: ChatRpcDeps,
  args: { session_id: string },
): { ok: true } => {
  const safe = ensureRecordArgs('chat.session.clear_model_pref', args);
  const session_id = ensureNonEmptyString(
    'chat.session.clear_model_pref',
    'session_id',
    safe.session_id,
  );
  ensureSession(deps, session_id);
  deps.store.clearModelPref(session_id);
  const effective = deps.store.getDefaultModelPref();
  safeBroadcast(deps.broadcast, 'model_pref', session_id, {
    current: effective.layer,
    ...(effective.model_hint ? { model_hint: effective.model_hint } : {}),
    overridden: false,
  });
  return { ok: true };
};

/** D-167 / D-174 R28 Slice A — read the per-pair global chat-model default as
 *  the RAW persisted `source_id` (the slot-faithful form the Settings picker
 *  selects by exact id). `null` when no default is chosen yet. The resolved
 *  `{layer, model_hint}` inheritance view lives at `store.getDefaultModelPref`. */
export const handleGetDefaultModelPref = (
  deps: ChatRpcDeps,
): { source_id: ChatModelSourceId | null; updated_at: number } =>
  deps.store.getDefaultModelSourceId();

/** D-167 / D-174 R28 Slice A — write the per-pair global chat-model default as
 *  a `source_id` (`slot_1` | `slot_2` | `free_pool`). Applies to every non-
 *  overridden session (resolved to `{layer, model_hint}` at read time) and
 *  emits `chat.default_model_pref_changed` carrying the new source_id PLUS a
 *  resolved-at-emit `{layer, model_hint}` snapshot (read live, reflecting the
 *  just-persisted source_id) so paired clients refresh Settings + patch every
 *  inherited session's badge. Per-pair only (D-097/D-168). */
export const handleSetDefaultModelPref = (
  deps: ChatRpcDeps,
  args: { source_id: string },
): { source_id: ChatModelSourceId; updated_at: number } => {
  const safe = ensureRecordArgs('chat.default_model_pref.set', args);
  if (
    typeof safe.source_id !== 'string'
    || !isChatModelSourceId(safe.source_id)
  ) {
    throw new RpcError(
      'bad_request',
      'chat.default_model_pref.set: source_id must be one of slot_1 | slot_2 | free_pool',
      400,
    );
  }
  const persisted = deps.store.setDefaultModelSourceId(safe.source_id);
  if (deps.broadcast) {
    // Resolve the just-persisted source_id against the LIVE config for the
    // transient `{layer, model_hint}` snapshot (source_id stays the source of
    // truth; turn-time routing re-resolves live, never off this snapshot).
    const resolved = deps.store.getDefaultModelPref();
    try {
      deps.broadcast.emit({
        kind: 'chat.default_model_pref_changed',
        source_id: persisted.source_id,
        layer: resolved.layer,
        ...(resolved.model_hint ? { model_hint: resolved.model_hint } : {}),
        updated_at: persisted.updated_at,
      });
    } catch {
      // observability-only; never abort the rpc on emit failure
    }
  }
  void safeLogActivity(
    deps.auditLog,
    'chat_default_model_pref_set',
    'chat_default_model_pref',
    JSON.stringify({ source_id: persisted.source_id }),
  );
  return persisted;
};

/** D-323 — read the owner's switch for chat's install offers. A store without
 *  it (an older double) reads ON, as the ruling's default. */
export const handleGetInstallOffers = (
  deps: ChatRpcDeps,
): { enabled: boolean } => ({ enabled: deps.store.getInstallOffersEnabled?.() ?? true });

/** D-404 slice B1 — which of the steps under chat answers have landed: a pack or a recipe installed,
 *  a thing of a type in Yours. The row under the answer then offers "Ask again" (ruling P2). Each step
 *  is checked with the shared reader; the answer names only steps that were asked about. */
export const handleNextStepsState = (
  deps: ChatRpcDeps,
  args: unknown,
): { landed: ChatNextStepRef[] } => {
  const method = 'chat.next_steps.state';
  if (!deps.nextStepsLanded) {
    throw new RpcError('not_configured', `${method}: the steps under an answer are not wired`, 501);
  }
  const safe = ensureRecordArgs(method, args);
  if (!Array.isArray(safe.steps)) throw new RpcError('bad_request', `${method}: steps must be a list`, 400);
  const asked = chatNextStepRefsOf(safe.steps);
  const keys = new Set(asked.map(chatNextStepKey));
  return { landed: chatNextStepRefsOf(asked.length === 0 ? [] : deps.nextStepsLanded(asked)).filter((ref) => keys.has(chatNextStepKey(ref))) };
};

/** D-405 slice 3 — the hint store, or `not_configured` for a server not wired for it. */
const hintStoreOf = (deps: ChatRpcDeps, method: string): ChatHintStore => {
  if (!deps.hints) throw new RpcError('not_configured', `${method}: hints under an answer are not wired`, 501);
  return deps.hints;
};

/** D-405 slice 3 — the hints the owner said "Not now" to that have not come back yet, the latest first. */
export const handleHintsList = (deps: ChatRpcDeps): { not_now: ChatHintNotNow[] } =>
  ({ not_now: hintStoreOf(deps, 'chat.hints.list').list((deps.now ?? Date.now)(), CHAT_HINTS_NOT_NOW_LIMIT) });

/** D-405 slice 3 — "Not now" on a hint under an answer (ruling P3): the server stops offering it, in
 *  the row and to the model, for `CHAT_HINT_NOT_NOW_DAYS`. `label` is what the owner saw, so a list of
 *  hidden hints can name it. Again on one already set aside: it holds from now. */
export const handleHintNotNow = (deps: ChatRpcDeps, args: unknown): ChatHintNotNow => {
  const method = 'chat.hints.not_now';
  const store = hintStoreOf(deps, method);
  const safe = ensureRecordArgs(method, args);
  if (!isChatHintKey(safe.key)) throw new RpcError('bad_request', `${method}: key is not a hint's`, 400);
  const label = typeof safe.label === 'string' ? safe.label.trim().slice(0, CHAT_HINT_LABEL_MAX) : '';
  if (label.length === 0) throw new RpcError('bad_request', `${method}: label must say what the owner saw`, 400);
  const at = (deps.now ?? Date.now)();
  const hidden: ChatHintNotNow = { key: safe.key, label, until: at + CHAT_HINT_NOT_NOW_MS };
  store.notNow({ ...hidden, at });
  void safeLogActivity(deps.auditLog, 'chat_hint_not_now', 'chat_hint', JSON.stringify({ key: hidden.key, until: hidden.until }));
  return hidden;
};

/** D-405 slice 3 — bring a hint back now. */
export const handleHintRestore = (deps: ChatRpcDeps, args: unknown): { restored: boolean } => {
  const method = 'chat.hints.restore';
  const store = hintStoreOf(deps, method);
  const safe = ensureRecordArgs(method, args);
  if (!isChatHintKey(safe.key)) throw new RpcError('bad_request', `${method}: key is not a hint's`, 400);
  const restored = store.restore(safe.key);
  if (restored) void safeLogActivity(deps.auditLog, 'chat_hint_restored', 'chat_hint', JSON.stringify({ key: safe.key }));
  return { restored };
};

/** D-405 slice 4 — the Set up page's mail, calendar and files: each connected or not, as the chat's
 *  "Connect your mail" reads it. One the server cannot read is null for that feature, never "none". */
export const handleSetupFeatures = (deps: ChatRpcDeps): { features: ChatSetupFeatureState[] } => {
  const connected = deps.setupFeatures;
  if (connected === undefined) throw new RpcError('not_configured', 'chat.setup.features: the Set up page is not wired', 501);
  return {
    features: CHAT_SETUP_FEATURES.map((feature) => {
      try {
        return { feature, connected: connected(feature) };
      } catch {
        return { feature, connected: null };
      }
    }),
  };
};

/** D-323 — turn chat's install offers on or off for this server. Read at each
 *  search, so it applies from the next one; off, no catalogue is downloaded. */
export const handleSetInstallOffers = (
  deps: ChatRpcDeps,
  args: { enabled: unknown },
): { enabled: boolean } => {
  const safe = ensureRecordArgs('chat.install_offers.set', args);
  if (typeof safe.enabled !== 'boolean') {
    throw new RpcError('bad_request', 'chat.install_offers.set: enabled must be a boolean', 400);
  }
  if (deps.store.setInstallOffersEnabled === undefined) {
    throw new RpcError('bad_request', 'chat.install_offers.set: this server cannot store the setting', 400);
  }
  const enabled = deps.store.setInstallOffersEnabled(safe.enabled);
  void safeLogActivity(deps.auditLog, 'chat_install_offers_set', 'chat_install_offers', JSON.stringify({ enabled }));
  return { enabled };
};

/** Read the server-scoped rolling-brief enable. */
export const handleGetRollingBrief = (
  deps: ChatRpcDeps,
): { enabled: boolean } => ({ enabled: deps.store.getRollingBriefEnabled() });

/** Turn the rolling brief on or off for this server.
 *
 *  ⛔ SERVER-SCOPED, NOT PER-PAIR. `runChatTurn` is keyed on `session_id` and
 *  holds no peer identity — turns arrive over MCP and the D-148 P9 inbound
 *  channels with no paired client at all — so there is no per-pair value to
 *  resolve on exactly the turns where carrying context matters most. The
 *  gateway path reads the SAME setting for the same reason.
 *
 *  ⚠ NO BROADCAST, DELIBERATELY. `chat.default_model_pref.set` emits one
 *  because paired clients repaint a badge on every inherited session; this has
 *  no live UI consumer yet, and a broadcast kind no client NAMES is dead on the
 *  wire (a handler for `chat.data_diagnosis_resolved` sat unsubscribed for 2½
 *  weeks). Add the kind to the client subscription lists in the same change
 *  that adds the Settings control, not before.
 *
 *  ⚠ The read is per-turn, so a flip here applies from the NEXT turn on every
 *  session — it does not retroactively brief sessions already in flight, and it
 *  does not require a restart. */
export const handleSetRollingBrief = (
  deps: ChatRpcDeps,
  args: { enabled: unknown },
): { enabled: boolean } => {
  const safe = ensureRecordArgs('chat.rolling_brief.set', args);
  if (typeof safe.enabled !== 'boolean') {
    throw new RpcError(
      'bad_request',
      'chat.rolling_brief.set: enabled must be a boolean',
      400,
    );
  }
  // A `strategy` a client still sends is ignored: Consolidated was retired 2026-11-19 and there is one style.
  const enabled = deps.store.setRollingBriefEnabled(safe.enabled);
  const next = handleGetRollingBrief(deps);
  void safeLogActivity(
    deps.auditLog,
    'chat_rolling_brief_set',
    'chat_rolling_brief',
    JSON.stringify({ enabled }),
  );
  return next;
};

/** Read what the assistant is CARRYING about one conversation.
 *
 *  ⛔⛔ THE BRIEF STEERS EVERY LATER TURN AND THE OWNER COULD NOT SEE IT. Only
 *  the fold TRAIL reaches the transparency stream (`decisions: [...]`) — that
 *  folds happened, never what they kept. `memory.write` entries already meet
 *  this bar ("transparently attributed to the AI and visible + reversible in
 *  the Memory view") and the brief holds strictly more influential content: it
 *  is in the packet of every subsequent turn.
 *
 *  🔑 ONLY POSSIBLE NOW THAT IT IS DURABLE. A module-level Map that dies with
 *  the process cannot be shown to anyone; a row can.
 *
 *  ⚠ THE AI BRIEF IS AN INTERPRETATION, and the surface must say so. Exact
 *  mail-work observations are returned separately in `source_evidence`.
 *  Measured over 386 constraint entries: 10% are exact substrings of a user
 *  message, 66% near-copies, 25% reworded. And it asserts values at 98.4%
 *  accuracy — roughly 1 in 60 carried values is wrong, propagated faithfully
 *  into every later turn. Displaying it without that framing would lend a wrong
 *  value the credibility of being shown. */
export const handleGetSessionBrief = async (
  deps: ChatRpcDeps,
  args: { session_id: string },
): Promise<{ brief: unknown | null; }> => {
  const safe = ensureRecordArgs('chat.session.brief.get', args);
  if (typeof safe.session_id !== 'string' || safe.session_id.length === 0) {
    throw new RpcError('bad_request', 'chat.session.brief.get: session_id is required', 400);
  }
  const json = await deps.store.readSessionBrief(safe.session_id);
  // ⛔ VALIDATE BEFORE IT LEAVES THE SERVER. A row that no longer parses as a
  //   brief reads as ABSENT rather than shipping an unknown shape to a client
  //   that would have to guess at it.
  let brief = null;
  try { brief = json === null ? null : parseStoredBrief(JSON.parse(json)); } catch { /* unreadable AI note */ }
  const sourceJson = await deps.store.readMailWorkEvidence?.(safe.session_id);
  const sourceEvidence = sourceJson ? parseMailWorkEvidence(sourceJson) : null;
  // Display and Clear cover both kinds of carry, including turns with no fold.
  return { brief: sourceEvidence ? { ...brief, source_evidence: sourceEvidence } : brief };
};

/** Drop what the assistant is carrying for one conversation.
 *
 *  🔑 THE "REVERSIBLE" HALF, AND IT IS COARSE ON PURPOSE. Clearing loses the
 *  whole carry, not one wrong entry — but the alternative to a coarse control
 *  is no control, and the facts a cleared brief held are still in the
 *  transcript, which `recall.search` reads. An owner who spots a stale figure
 *  can drop the carry and let the next fold rebuild it from the source.
 *
 *  ⚠ Per-entry editing is deliberately NOT here: a brief the owner has hand-
 *  edited is no longer the model's interpretation OR the owner's words, and
 *  nothing downstream would know which entries to trust. */
export const handleClearSessionBrief = (
  deps: ChatRpcDeps,
  args: { session_id: string },
): { ok: true } => {
  const safe = ensureRecordArgs('chat.session.brief.clear', args);
  if (typeof safe.session_id !== 'string' || safe.session_id.length === 0) {
    throw new RpcError('bad_request', 'chat.session.brief.clear: session_id is required', 400);
  }
  deps.store.deleteSessionBrief(safe.session_id);
  deps.store.deleteMailWorkEvidence?.(safe.session_id);
  void safeLogActivity(
    deps.auditLog, 'chat_session_brief_cleared', 'chat_session_brief',
    JSON.stringify({ session_id: safe.session_id }),
  );
  return { ok: true };
};

/** D-137 W2.3 § A.10 — list every persisted MCP-connection annotation.
 *  Used by Settings → Connections summary + by the chat orchestrator's
 *  Tier 3 catalog projection (orchestrator typically calls the store
 *  directly, but the rpc surface exists for webclient parity). */
export const handleConnectionMcpList = (
  deps: ChatRpcDeps,
): { annotations: ReadonlyArray<ConnectionMcpAnnotationState> } => {
  if (!deps.connectionMcpStore) {
    throw new RpcError(
      'not_configured',
      'chat.connection_mcp.list: annotation store is not wired (dbless / pre-init)',
      501,
    );
  }
  return { annotations: deps.connectionMcpStore.listAnnotations() };
};

/** D-137 W2.3 § A.10 — read one connection's annotation. Returns the
 *  empty default when no row exists yet (the Settings page surfaces
 *  the "no tools classified yet" copy until Mary saves her first batch). */
export const handleConnectionMcpGet = (
  deps: ChatRpcDeps,
  args: { connection_name: string },
): { annotation: ConnectionMcpAnnotationState } => {
  if (!deps.connectionMcpStore) {
    throw new RpcError(
      'not_configured',
      'chat.connection_mcp.get: annotation store is not wired (dbless / pre-init)',
      501,
    );
  }
  const safe = ensureRecordArgs('chat.connection_mcp.get', args);
  const connection_name = safe.connection_name;
  if (typeof connection_name !== 'string' || connection_name.length === 0) {
    throw new RpcError(
      'bad_request',
      'chat.connection_mcp.get: connection_name must be a non-empty string',
      400,
    );
  }
  return {
    annotation: deps.connectionMcpStore.getAnnotation(connection_name),
  };
};

/** D-137 W2.3 § A.10 — persist a per-connection annotation. Validates
 *  the full shape via `validateConnectionMcpAnnotationInput` (closed
 *  issue codes). On success: persists, emits the
 *  `chat.connection_mcp_annotation_changed` broadcast (every call,
 *  including no-op overwrites — the bus is the multi-client coherence
 *  path), emits the audit row. */
export const handleConnectionMcpSet = (
  deps: ChatRpcDeps,
  args: unknown,
): { annotation: ConnectionMcpAnnotationState } => {
  if (!deps.connectionMcpStore) {
    throw new RpcError(
      'not_configured',
      'chat.connection_mcp.set: annotation store is not wired (dbless / pre-init)',
      501,
    );
  }
  ensureRecordArgs('chat.connection_mcp.set', args);
  const validation = validateConnectionMcpAnnotationInput(args);
  if (!validation.ok) {
    const codes = validation.issues.map((i) => i.code).join(', ');
    const details = validation.issues.map((i) => i.detail).join('; ');
    // Read CONNECTION_MCP_ANNOTATION_VALIDATION_ISSUE_CODES so the
    // import stays load-bearing during lint passes — callers that
    // prefer matching against the registry have a stable import.
    void CONNECTION_MCP_ANNOTATION_VALIDATION_ISSUE_CODES;
    throw new RpcError(
      'bad_request',
      `chat.connection_mcp.set: ${codes} (${details})`,
      400,
    );
  }
  const now = deps.now ?? Date.now;
  const persisted = deps.connectionMcpStore.setAnnotation({
    value: validation.value,
    now: now(),
  });
  if (deps.broadcast) {
    try {
      deps.broadcast.emit({
        kind: 'chat.connection_mcp_annotation_changed',
        connection_name: persisted.connection_name,
        annotation: persisted,
      });
    } catch {
      // observability-only; never abort the rpc on emit failure
    }
  }
  // Summary stats only — body of tool descriptions / classifications
  // stays out of the audit log (matches the spec's per-event privacy
  // posture; the audit feed renders "Mary classified 3 tools" without
  // leaking the descriptions themselves).
  // ⚠ D-228 slices 4 + 6 — the per-tool counts went with `tool_overrides`, and
  // `cached_tool_count` with `tools_list_cache`. What remains is the whole of
  // what this rpc still carries: the owner's connection-level topic chips. A
  // tool's risk tier is not set here, and its descriptors are not cached here.
  void safeLogActivity(
    deps.auditLog,
    'chat_connection_mcp_annotation_set',
    persisted.connection_name,
    JSON.stringify({ topic_tag_count: persisted.topic_tags.length }),
  );
  // Defensive narrowing — the store always returns a fully-shaped
  // annotation, but the type check keeps the contract surface honest.
  void (persisted satisfies ConnectionMcpAnnotationState);
  // Reference the default-builder so the contracts import stays
  // load-bearing for future handlers that surface the empty shape.
  void buildDefaultConnectionMcpAnnotation;
  return { annotation: persisted };
};

/** ⛔⛔ D-228 slice 5 — THE MCP SCOPE-PICKER HANDLERS ARE RETIRED.
 *
 *  `projectPickerEntries` / `handlePickerEntries` / `handlePickerRefresh` served
 *  a per-conversation scope switch (`Self` / `Bob (data)`) that swapped the chat
 *  catalog wholesale to a peer's tools. It was dead on BOTH ends — no client in
 *  `apps/` consumed `chat.picker.entries` or the broadcast, and `PeerDispatcher`
 *  had ZERO implementors — and its purpose is subsumed: since auto-mint a peer's
 *  tools are minted into a LOCAL pack and reach chat as ordinary `recued_op_*`
 *  operations governed by the contract.
 *
 *  ⚠ `handlePickerRefresh` was the only writer of the annotation's
 *  `recued_signature` / `tools_list_cache` / `chat_mode`. Those are now
 *  writerless and unread — see the note on the retired rpc specs.
 */

/** D-137 P5 follow-on § A.9 — `chat.inbound_token.list`. Returns
 *  every persisted token row in `created_at DESC` order; the Settings
 *  → MCP Tokens table renders newest-first.
 *
 *  Read-only; no broadcast or audit emission (the renderer-side query
 *  isn't a change event). When the store isn't wired (dbless harness)
 *  surfaces `not_configured` (501) — same posture as the W2.2 / W2.3
 *  / P4 stores. */
export const handleInboundTokenList = (
  deps: ChatRpcDeps,
): { tokens: ReadonlyArray<McpInboundTokenRecord> } => {
  if (!deps.inboundTokenStore) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.list: inbound-token store is not wired (dbless / pre-init)',
      501,
    );
  }
  return { tokens: deps.inboundTokenStore.listTokens() };
};

/** D-137 P5 follow-on § A.9 — `chat.inbound_token.get`. Returns the
 *  token row by `token_id` or `null` when absent (the renderer paints
 *  a "token not found / removed" empty state on `null`). */
export const handleInboundTokenGet = (
  deps: ChatRpcDeps,
  args: unknown,
): { token: McpInboundTokenRecord | null } => {
  if (!deps.inboundTokenStore) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.get: inbound-token store is not wired (dbless / pre-init)',
      501,
    );
  }
  const safe = ensureRecordArgs('chat.inbound_token.get', args);
  const token_id = ensureNonEmptyString(
    'chat.inbound_token.get',
    'token_id',
    safe.token_id,
  );
  return { token: deps.inboundTokenStore.getTokenById(token_id) };
};

/** D-137 P5 follow-on § A.9 — `chat.inbound_token.issue`. Mints a
 *  fresh token + persists + emits the issuance audit row + fans the
 *  `chat.inbound_token_changed` broadcast (`op: 'issue'`). Returns the
 *  full `IssuedMcpInboundToken` envelope — the only rpc that ever
 *  surfaces the bearer plaintext. The plaintext is returned exactly
 *  once; subsequent reads of the row never re-emit it.
 *
 *  Validation flows through `validateMcpInboundTokenInput` (closed
 *  13-code list — `MCP_INBOUND_TOKEN_VALIDATION_ISSUE_CODES`) so every
 *  shape error surfaces as `bad_request` (400) with the joined codes.
 *  Substrate errors (peer_handle conflict per spec § A.9 "one token
 *  per peer initially") raise `bad_request` (400) with the
 *  `PEER_HANDLE_CONFLICT_PREFIX` message. */
export const handleInboundTokenIssue = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<IssuedMcpInboundToken> => {
  if (!deps.inboundTokenStore) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.issue: inbound-token store is not wired (dbless / pre-init)',
      501,
    );
  }
  ensureRecordArgs('chat.inbound_token.issue', args);
  const validation = validateMcpInboundTokenInput(args);
  if (!validation.ok) {
    const codes = validation.issues.map((i) => i.code).join(', ');
    const details = validation.issues.map((i) => i.detail).join('; ');
    // Read MCP_INBOUND_TOKEN_VALIDATION_ISSUE_CODES so the import
    // stays load-bearing during lint passes — callers that prefer
    // matching against the registry have a stable import.
    void MCP_INBOUND_TOKEN_VALIDATION_ISSUE_CODES;
    throw new RpcError(
      'bad_request',
      `chat.inbound_token.issue: ${codes} (${details})`,
      400,
    );
  }
  // ── D-327 — one agreement, one key, one gate ───────────────────────
  // A key for an agreement that is its key's whole authority carries nothing of
  // its own: its tools are the agreement's grants, its lifetime and limits the
  // agreement's. Refuse every field that would put a second answer on the key,
  // rather than store it and ignore it — an ignored grant reads as a granted one
  // to whoever set it.
  const keyAgreementId = validation.value.contract_id;
  const keyAgreement = keyAgreementId === undefined
    ? null
    : deps.keyAgreement?.(keyAgreementId) ?? null;
  if (keyAgreementId !== undefined && keyAgreement !== null) {
    const refuse = (why: string): never => {
      throw new RpcError('bad_request', `chat.inbound_token.issue: ${why}`, 400);
    };
    if (!keyAgreement.live) {
      refuse(`contract '${keyAgreementId}' is not active, so it cannot have a key`);
    }
    if (Object.values(validation.value.grants).some((allowed) => allowed)) {
      refuse(
        `contract '${keyAgreementId}' gives its key its permissions — grant tools on the `
          + 'contract (Actions, Records, Recipes), not on the key',
      );
    }
    if (validation.value.chat_mode !== null) {
      refuse(`a key for contract '${keyAgreementId}' takes no chat setting of its own`);
    }
    if (validation.value.contract_limits !== undefined) {
      refuse(`limits for contract '${keyAgreementId}' live on the contract, not on its key`);
    }
    // ⚠ Check-then-insert with no await between them, so no other issuance can
    // land in the gap on this single-threaded store.
    const nowMs = (deps.now ?? Date.now)();
    if (deps.inboundTokenStore.listTokens().some((token) =>
      token.contract_id === keyAgreementId && isMcpInboundTokenActive(token, nowMs))) {
      refuse(
        `contract '${keyAgreementId}' already has a key — one contract has one key, `
          + 'so turn the old one off first',
      );
    }
  }
  for (const [toolName, allowed] of Object.entries(validation.value.grants)) {
    if (!allowed) continue;
    try {
      deps.preflightExternalToolGrant?.(toolName);
    } catch (error) {
      throw new RpcError(
        'bad_request',
        `chat.inbound_token.issue: ${error instanceof Error ? error.message : String(error)}`,
        400,
      );
    }
  }
  // ── Door standing closure, MCP arm ──────────────────────────────────
  // Derive BEFORE minting, and refuse rather than degrade. The closure is
  // minted ONTO THE CONTRACT (scope + door policy), never stored on the token:
  // lifecycle and limitation are the contract's job, the token authenticates.
  let standingClosure: ReadonlyArray<string> | undefined;
  if (validation.value.standing_closure === true) {
    // ⛔ THE LIMIT IS ISSUED WITH THE TICK. A contract cannot be edited after
    // mint — changing a limit re-mints — so a closure minted onto an unbounded
    // contract could never acquire a bound afterwards without losing the
    // closure. One mint carries the closure, the limit and the door policy.
    if (validation.value.contract_limits === undefined) {
      throw new RpcError(
        'bad_request',
        'chat.inbound_token.issue: standing_closure requires contract_limits (max_uses and/or expiry_at) — a token that stops asking is issued with its limit, because the contract carrying the closure cannot be given one later',
        400,
      );
    }
    if (validation.value.contract_id !== undefined) {
      throw new RpcError(
        'bad_request',
        'chat.inbound_token.issue: standing_closure mints its own contract, so contract_id must be omitted — an existing contract cannot be given a closure (no patch rpc; changing a contract re-mints it)',
        400,
      );
    }
    if (!deps.deriveGrantedToolClosure) {
      throw new RpcError(
        'not_configured',
        'chat.inbound_token.issue: standing_closure requires the capability derivation, which is not wired — refusing rather than issuing a token that would ask every time',
        501,
      );
    }
    standingClosure = deps.deriveGrantedToolClosure(validation.value.grants);
    if (standingClosure.length === 0) {
      throw new RpcError(
        'bad_request',
        'chat.inbound_token.issue: standing_closure was requested but the granted tools resolve to no operation closure — grant the recipe this token should run without asking',
        400,
      );
    }
  }
  const now = deps.now ?? Date.now;
  // ⛔ ALWAYS-CONTRACTED — mint the carrier when the caller named none, and
  // REFUSE rather than fall back to an unbound token if the minter is unwired.
  // Falling back is what the synthetic `contract_id` did for two years.
  let boundContractId = validation.value.contract_id;
  // D-248 Amendment 3 (T14 follow-on) — NEITHER RESERVED SENTINEL MAY BE BOUND AT
  // ISSUE EITHER, and this is the SECOND bind path, not the first.
  //
  // ⛔⛔ THE D-187 FENCE ONLY EVER COVERED `update_contract`. `issue` takes a
  // caller-supplied `contract_id` too — the validator checks SHAPE ONLY ("a non-empty
  // string up to 256 characters") — so the owner sentinel was bindable here all along,
  // and fencing only the rebind path would have left the same door open one rpc over.
  // Found by sweeping every writer rather than by reading the one the comment named.
  //
  // ⚠ Only the CALLER-supplied value needs checking: a minted carrier comes from
  // `newId()`, which the store's own factory fences.
  if (boundContractId !== undefined) {
    if (isReservedOwnerContractId(boundContractId)) {
      throw new RpcError(
        'bad_request',
        `chat.inbound_token.issue: contract_id '${boundContractId}' is the reserved owner contract and cannot be bound to a door token`,
        400,
      );
    }
    if (isReservedPublicContractId(boundContractId)) {
      throw new RpcError(
        'bad_request',
        `chat.inbound_token.issue: contract_id '${boundContractId}' is the reserved public-anonymous floor, derived at the gate for an anonymous dispatch — it is not a contract and cannot be bound to a door token`,
        400,
      );
    }
  }
  if (boundContractId === undefined) {
    if (!deps.mintTokenContract) {
      throw new RpcError(
        'not_configured',
        'chat.inbound_token.issue: the contract minter is not wired, and a token is never issued unbound — every token carries a contract so its lifetime and revocation have one home',
        501,
      );
    }
    boundContractId = deps.mintTokenContract({
      label: validation.value.label,
      ...(standingClosure === undefined
        ? {}
        : { standingClosureOperationIds: standingClosure }),
      ...(validation.value.contract_limits === undefined
        ? {}
        : { limits: validation.value.contract_limits }),
    });
  }
  const valueWithContract: typeof validation.value = {
    ...validation.value,
    contract_id: boundContractId,
  };
  // ⚠ Track whether WE minted the carrier: only a contract this call created is
  // ours to clean up. A caller-supplied `contract_id` must survive a failed
  // issuance untouched.
  const mintedHere = validation.value.contract_id === undefined;
  let issued: IssuedMcpInboundToken;
  try {
    issued = deps.inboundTokenStore.issueToken({
      value: valueWithContract,
      now: now(),
    });
  } catch (err) {
    // ⛔ THE CARRIER IS MINTED BEFORE THE TOKEN, so a failed issuance (a
    // peer_handle conflict, a storage error) leaves a LIVE contract bound to
    // nothing. Each retry would leave another. Best-effort revoke — the same
    // orphan cleanup the Advanced panel already does when its rebind fails,
    // and for the same reason.
    if (mintedHere && boundContractId !== undefined) {
      try {
        deps.revokeTokenContract?.(boundContractId);
      } catch {
        // Cleanup only; the issuance error below is what the caller needs.
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith(PEER_HANDLE_CONFLICT_PREFIX)) {
      // Spec § A.9 "Multiple tokens per peer: not supported initially.
      // One token per peer relationship." — friendly 400 instead of a
      // 500 / SQLite UNIQUE constraint violation surfacing through the
      // wire taxonomy. The store's pre-flight check produces this
      // prefix; the partial unique index guards against TOCTOU.
      throw new RpcError(
        'bad_request',
        `chat.inbound_token.issue: ${message} — revoke the prior token first`,
        400,
      );
    }
    throw err;
  }
  // Fan to paired clients first (small payload — record sans bearer);
  // then audit; then return so any in-flight hook failure doesn't
  // delay the rpc response.
  if (deps.broadcast) {
    try {
      deps.broadcast.emit({
        kind: 'chat.inbound_token_changed',
        op: 'issue',
        token_id: issued.record.token_id,
        record: issued.record,
      });
    } catch {
      // observability-only; never abort the rpc on emit failure
    }
  }
  // Summary stats only — bearer plaintext + bearer_hash NEVER enter
  // audit detail. The audit feed renders "Bob issued token <label> to
  // <peer_handle> — N tools granted, expires <date>" without leaking
  // the credential. Reserve-class via `RESERVE_ACTIONS` membership;
  // survives retention pruning.
  let grants_total = 0;
  let grants_allowed_count = 0;
  for (const v of Object.values(issued.record.grants)) {
    grants_total += 1;
    if (v) grants_allowed_count += 1;
  }
  void safeLogActivity(
    deps.auditLog,
    'chat_inbound_token_issued',
    issued.record.token_id,
    JSON.stringify({
      label: issued.record.label,
      ...(issued.record.peer_handle !== undefined
        ? { peer_handle: issued.record.peer_handle }
        : {}),
      concurrency_tier: issued.record.concurrency_tier,
      grants_total,
      grants_allowed_count,
      chat_mode_offered:
        issued.record.chat_mode !== null && issued.record.chat_mode.offered,
    }),
  );
  return issued;
};

/** D-137 P5 follow-on § A.9 — `chat.inbound_token.update_grants`.
 *  Re-writes the per-tool grants map on an existing row + stamps a
 *  fresh `updated_at`. Computes added / removed counts by diffing the
 *  prior + new grants so the audit row carries useful summary stats
 *  ("Bob granted 2 / revoked 1 tool on Mary's token") without leaking
 *  individual tool names.
 *
 *  D-171 slice 2b — `chat_mode` is an OPTIONAL field here (the Chat
 *  row's live toggle). Present (object or `null`) → the token's
 *  chat-mode is rewritten in place; absent → preserved (the per-tool
 *  grant checklist edits grants only). The token's secret value never
 *  changes, so connected clients keep working across the edit
 *  (decision 6). It is validated by `validateInboundTokenChatModeUpdate`
 *  (the shared closed-list chat_mode codes).
 *
 *  Validation pipeline: `args` must be a record with a `token_id` +
 *  `grants` map of `{ [tool]: boolean }`. Per-key / per-value shape is
 *  enforced inline (no need for the full issuance validator since the
 *  other fields don't change). 404 when the token doesn't exist. */
export const handleInboundTokenUpdateGrants = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ token: McpInboundTokenRecord }> => {
  if (!deps.inboundTokenStore) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.update_grants: inbound-token store is not wired (dbless / pre-init)',
      501,
    );
  }
  const safe = ensureRecordArgs('chat.inbound_token.update_grants', args);
  const token_id = ensureNonEmptyString(
    'chat.inbound_token.update_grants',
    'token_id',
    safe.token_id,
  );
  // D-171 slice 2b — `grants` is OPTIONAL (preserve-on-absent). The Chat-row
  // toggle edits chat_mode WITHOUT echoing a (possibly stale) grants snapshot
  // that would silently roll back a concurrent per-tool edit. `undefined` ⇒
  // absent ⇒ preserve; present ⇒ validate + replace the whole map.
  const rawGrants = safe.grants;
  let grants: Record<string, boolean> | undefined;
  if (rawGrants !== undefined) {
    if (
      rawGrants === null
      || typeof rawGrants !== 'object'
      || Array.isArray(rawGrants)
    ) {
      throw new RpcError(
        'bad_request',
        'chat.inbound_token.update_grants: grants must be an object keyed on tool names',
        400,
      );
    }
    const next: Record<string, boolean> = Object.create(null);
    for (const [k, v] of Object.entries(rawGrants as Record<string, unknown>)) {
      if (typeof k !== 'string' || k.length === 0) {
        throw new RpcError(
          'bad_request',
          'chat.inbound_token.update_grants: grants keys must be non-empty strings',
          400,
        );
      }
      if (typeof v !== 'boolean') {
        throw new RpcError(
          'bad_request',
          `chat.inbound_token.update_grants: grants[${k}] must be a boolean`,
          400,
        );
      }
      next[k] = v;
    }
    grants = next;
  }
  // D-171 slice 2b — the OPTIONAL Chat-row toggle. Absent ⇒ preserve;
  // present (object / null) ⇒ rewrite. Reuses the shared chat_mode
  // codes; surface a 400 with the joined codes like the issue handler.
  const chatModeResult = validateInboundTokenChatModeUpdate(safe);
  if (!chatModeResult.ok) {
    const codes = chatModeResult.issues.map((i) => i.code).join(', ');
    const details = chatModeResult.issues.map((i) => i.detail).join('; ');
    throw new RpcError(
      'bad_request',
      `chat.inbound_token.update_grants: ${codes} (${details})`,
      400,
    );
  }
  // At least one editable field must be present — a bare `{ token_id }` is a
  // caller bug, not a meaningful no-op.
  if (grants === undefined && !chatModeResult.present) {
    throw new RpcError(
      'bad_request',
      'chat.inbound_token.update_grants: must include grants and/or chat_mode',
      400,
    );
  }
  // Read prior so the audit summary can include added / removed
  // counts. If the row doesn't exist surface 404 BEFORE the write so
  // the renderer doesn't paint a stale success state.
  const prior = deps.inboundTokenStore.getTokenById(token_id);
  if (!prior) {
    throw new RpcError(
      'not_found',
      `chat.inbound_token.update_grants: token_id '${token_id}' not found`,
      404,
    );
  }
  // D-327 — this key's tools ARE its agreement's grants; the record above
  // already reads them from there. A write here would land in a column nothing
  // reads for this key.
  if (prior.contract_id !== undefined && deps.keyAgreement?.(prior.contract_id) != null) {
    throw new RpcError(
      'bad_request',
      `chat.inbound_token.update_grants: token '${token_id}' takes its permissions from contract `
        + `'${prior.contract_id}' — change them on the contract (Actions, Records, Recipes)`,
      400,
    );
  }
  if (grants !== undefined) {
    for (const [toolName, allowed] of Object.entries(grants)) {
      if (!allowed) continue;
      try {
        deps.preflightExternalToolGrant?.(toolName);
      } catch (error) {
        throw new RpcError(
          'bad_request',
          `chat.inbound_token.update_grants: ${error instanceof Error ? error.message : String(error)}`,
          400,
        );
      }
    }
  }
  const now = deps.now ?? Date.now;
  const updated = deps.inboundTokenStore.updateTokenGrants({
    token_id,
    // Thread each field ONLY when present (preserve-on-absent for both).
    ...(grants !== undefined ? { grants } : {}),
    ...(chatModeResult.present ? { chat_mode: chatModeResult.chat_mode } : {}),
    now: now(),
  });
  if (!updated) {
    // Race: row vanished between getTokenById + updateTokenGrants.
    // Surface as 404 so the caller knows the post-state.
    throw new RpcError(
      'not_found',
      `chat.inbound_token.update_grants: token_id '${token_id}' not found`,
      404,
    );
  }
  await deps.inboundTokenStore.drainAuthorityChanges();
  if (deps.broadcast) {
    try {
      deps.broadcast.emit({
        kind: 'chat.inbound_token_changed',
        op: 'update_grants',
        token_id: updated.token_id,
        record: updated,
      });
    } catch {
      // observability-only
    }
  }
  // Diff prior vs updated grants for the audit summary.
  let grants_added_count = 0;
  let grants_removed_count = 0;
  for (const [k, v] of Object.entries(updated.grants)) {
    const was = prior.grants[k] === true;
    if (v === true && !was) grants_added_count += 1;
    if (v !== true && was) grants_removed_count += 1;
  }
  // Catch the case where a key dropped from the new map entirely (the
  // updateTokenGrants call replaces the map; missing keys imply
  // implicit-deny per the substrate's authorisation predicate). Each
  // disappearance from prior counts as a removal.
  for (const [k, v] of Object.entries(prior.grants)) {
    if (v === true && !(k in updated.grants)) grants_removed_count += 1;
  }
  let grants_total = 0;
  let grants_allowed_count = 0;
  for (const v of Object.values(updated.grants)) {
    grants_total += 1;
    if (v) grants_allowed_count += 1;
  }
  void safeLogActivity(
    deps.auditLog,
    'chat_inbound_token_grants_updated',
    updated.token_id,
    JSON.stringify({
      grants_total,
      grants_allowed_count,
      grants_added_count,
      grants_removed_count,
      // D-171 slice 2b — which fields this call edited (grants is now optional),
      // and is chat-mode now offered? Summary flags only; no session_cap leaks.
      grants_edited: grants !== undefined,
      chat_mode_edited: chatModeResult.present,
      chat_mode_offered:
        updated.chat_mode !== null && updated.chat_mode.offered,
    }),
  );
  return { token: updated };
};

/** D-171 slice 3 — `chat.inbound_token.update_contract`. Rebinds an
 *  EXISTING token's bound `contract_id` IN PLACE (no re-issue). Its caller was
 *  the retired door panel's limits editor, which minted a new contract per
 *  limit change and moved the key onto it; no page calls it since D-327, where
 *  an agreement's limits are edited in place (`collection.contract.setLimits`)
 *  and a key belongs to its agreement. The token's bearer value is unchanged, so
 *  connected clients keep working across the rebind (decision 6) — the
 *  only column that moves is the bound contract, so the next MCP dispatch
 *  resolves liveness against the new (or no) contract.
 *
 *  `contract_id` is REQUIRED: a non-empty string ≤256 (bind) or `null`
 *  ⛔ `null` is REFUSED — a token is always contracted. Opaque here — liveness
 *  resolves at dispatch (the MCP transport's
 *  per-request `isContractLive`), so binding an id that names no contract
 *  fails closed (denies) rather than being rejected at rebind time. 404 when
 *  the token doesn't exist. */
export const handleInboundTokenUpdateContract = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ token: McpInboundTokenRecord }> => {
  if (!deps.inboundTokenStore) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.update_contract: inbound-token store is not wired (dbless / pre-init)',
      501,
    );
  }
  const safe = ensureRecordArgs('chat.inbound_token.update_contract', args);
  const token_id = ensureNonEmptyString(
    'chat.inbound_token.update_contract',
    'token_id',
    safe.token_id,
  );
  // `contract_id` is required. A missing key is a caller bug — the rpc's whole
  // purpose is to set the binding.
  if (!Object.prototype.hasOwnProperty.call(safe, 'contract_id')) {
    throw new RpcError(
      'bad_request',
      'chat.inbound_token.update_contract: contract_id is required (a non-empty string naming the contract to bind)',
      400,
    );
  }
  // ⛔⛔ UNBINDING IS GONE. `null` used to mean "clear the binding", and the
  // Advanced panel sent it whenever the owner switched the last limit off —
  // which left a live token with no contract, only a synthetic `contract_id`
  // naming no row. Turning limits off must REBIND to an unbounded carrier, not
  // strip the contract: the limits are the contract's fields, not its reason to
  // exist. ⚠ Refused here rather than silently coerced, because a caller that
  // still sends `null` believes it is clearing something.
  if (safe.contract_id === null) {
    throw new RpcError(
      'bad_request',
      'chat.inbound_token.update_contract: a token is always contracted — to remove its limits, bind it to a contract minted without expiry_at / max_uses rather than unbinding',
      400,
    );
  }
  const rawContractId = safe.contract_id;
  // ⚠ NOT nullable. The `null` branch is gone with unbinding — the guard above
  // rejects it, so a branch here would be unreachable code advertising a
  // capability that no longer exists. (Codex flagged the earlier version: the
  // docs said null unbinds, the parser kept a null branch, and the guard
  // refused it — three statements, two of them false.)
  let contract_id: string;
  if (
    typeof rawContractId === 'string'
    && rawContractId.length > 0
    && rawContractId.length <= 256
  ) {
    // D-187 AMENDMENT 3b — a door / standing contract may NEVER bind the reserved OWNER
    // sentinel: the owner contract is DERIVED from an owner-AI source at the gate
    // (`resolveGrantGoverningContractId`), never bound to a token. Binding it would let a
    // door claim `OWNER_CONTRACT_ID` and inherit the owner's permissive grant rows —
    // defense in depth alongside the gate-level fence (`gateStandingContractId` never
    // treats a bound id as the always-live owner).
    if (isReservedOwnerContractId(rawContractId)) {
      throw new RpcError(
        'bad_request',
        `chat.inbound_token.update_contract: contract_id '${rawContractId}' is the reserved owner contract and cannot be bound to a door token`,
        400,
      );
    }
    // D-248 Amendment 3 — the PUBLIC sentinel's twin fence, which `contract-definition.ts`
    // claimed ("the fence is kept symmetric with the owner's so the two can never drift")
    // but which had ZERO call sites while the owner's had five. Binding it is not a
    // privilege escalation today — the sentinel has no `contract_definition` row, so the
    // bind falls through `gateGrantGoverningContractId` to the token's own snapshot
    // `allowed_tools` + per-tool checklist exactly as any unknown id would. It is refused
    // because the failure it produces is a SILENT, CONFUSING fallback rather than an
    // answer, and because the sentinel must never become bindable later, when the grant
    // table behind it stops being empty.
    if (isReservedPublicContractId(rawContractId)) {
      throw new RpcError(
        'bad_request',
        `chat.inbound_token.update_contract: contract_id '${rawContractId}' is the reserved public-anonymous floor, derived at the gate for an anonymous dispatch — it is not a contract and cannot be bound to a door token`,
        400,
      );
    }
    contract_id = rawContractId;
  } else {
    throw new RpcError(
      'bad_request',
      'chat.inbound_token.update_contract: contract_id must be a non-empty string up to 256 characters naming the contract to bind',
      400,
    );
  }
  // Read prior so a non-existent token surfaces 404 BEFORE the write (the
  // renderer doesn't paint a stale success state).
  const prior = deps.inboundTokenStore.getTokenById(token_id);
  if (!prior) {
    throw new RpcError(
      'not_found',
      `chat.inbound_token.update_contract: token_id '${token_id}' not found`,
      404,
    );
  }
  // D-327 — an agreement's key is made for it by `issue` and belongs to it.
  // Moving a key onto such an agreement would hand it a second key (or a key
  // carrying an old checklist the agreement no longer reads); moving one off
  // would carry the agreement's key somewhere its page does not show.
  for (const id of [contract_id, prior.contract_id]) {
    if (id !== undefined && deps.keyAgreement?.(id) != null) {
      throw new RpcError(
        'bad_request',
        `chat.inbound_token.update_contract: contract '${id}' keeps its own key — `
          + 'create a key on the contract instead of moving one',
        400,
      );
    }
  }
  const now = deps.now ?? Date.now;
  const updated = deps.inboundTokenStore.updateTokenContract({
    token_id,
    contract_id,
    now: now(),
  });
  if (!updated) {
    // Race: row vanished between getTokenById + updateTokenContract.
    throw new RpcError(
      'not_found',
      `chat.inbound_token.update_contract: token_id '${token_id}' not found`,
      404,
    );
  }
  await deps.inboundTokenStore.drainAuthorityChanges();
  if (deps.broadcast) {
    try {
      deps.broadcast.emit({
        kind: 'chat.inbound_token_changed',
        op: 'update_contract',
        token_id: updated.token_id,
        record: updated,
      });
    } catch {
      // observability-only
    }
  }
  // Summary flags only — `bound` records whether a cap/expiry envelope is now in
  // force; the opaque contract_id is non-secret. No bearer / grant leakage.
  void safeLogActivity(
    deps.auditLog,
    'chat_inbound_token_contract_updated',
    updated.token_id,
    JSON.stringify({
      bound: contract_id !== null,
      ...(contract_id !== null ? { contract_id } : {}),
    }),
  );
  return { token: updated };
};

/** D-137 P5 follow-on § A.9 — `chat.inbound_token.revoke`. Stamps
 *  `revoked_at` on the row so the verifier rejects future calls under
 *  this bearer. Idempotent — re-revoking returns `revoked: false` +
 *  the prior `revoked_at`. The audit row only fires on the FIRST
 *  revoke (matches the partial-unique-index releasing on revoke per
 *  the spec § A.9 "one token per peer" + "Revoking releases the
 *  slot"). 404 when the token never existed. */
export const handleInboundTokenRevoke = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ revoked: boolean; token: McpInboundTokenRecord }> => {
  if (!deps.inboundTokenStore) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.revoke: inbound-token store is not wired (dbless / pre-init)',
      501,
    );
  }
  const safe = ensureRecordArgs('chat.inbound_token.revoke', args);
  const token_id = ensureNonEmptyString(
    'chat.inbound_token.revoke',
    'token_id',
    safe.token_id,
  );
  const prior = deps.inboundTokenStore.getTokenById(token_id);
  if (!prior) {
    throw new RpcError(
      'not_found',
      `chat.inbound_token.revoke: token_id '${token_id}' not found`,
      404,
    );
  }
  const now = deps.now ?? Date.now;
  const revoked = deps.inboundTokenStore.revokeToken({ token_id, now: now() });
  // Re-read so the response carries the post-revoke `revoked_at` /
  // `updated_at`. Idempotent revoke leaves the row unchanged.
  const post = deps.inboundTokenStore.getTokenById(token_id);
  if (!post) {
    // Race: row vanished between revokeToken + getTokenById. Surface
    // as 404 so the caller knows the post-state.
    throw new RpcError(
      'not_found',
      `chat.inbound_token.revoke: token_id '${token_id}' not found`,
      404,
    );
  }
  await deps.inboundTokenStore.drainAuthorityChanges();
  if (revoked && deps.broadcast) {
    // Only fan the broadcast on a state change. Idempotent re-revoke
    // doesn't shift any client-rendered state, so no event.
    try {
      deps.broadcast.emit({
        kind: 'chat.inbound_token_changed',
        op: 'revoke',
        token_id: post.token_id,
        record: post,
      });
    } catch {
      // observability-only
    }
  }
  if (revoked) {
    void safeLogActivity(
      deps.auditLog,
      'chat_inbound_token_revoked',
      post.token_id,
      JSON.stringify({
        label: post.label,
        ...(post.peer_handle !== undefined
          ? { peer_handle: post.peer_handle }
          : {}),
        revoked_at: post.revoked_at,
      }),
    );
  }
  return { revoked, token: post };
};

/** D-137 P5 follow-on § A.9 — `chat.inbound_token.delete`. Hard-
 *  deletes the row. The Settings UI path treats this as a housekeeping
 *  affordance (the preferred path for live tokens is
 *  `chat.inbound_token.revoke` since it preserves the audit
 *  breadcrumb); typical use is clearing test tokens / cleaning up
 *  long-revoked tokens.
 *
 *  No issuance / revocation audit row is emitted on delete (the row is
 *  gone — there's no token to keep auditing about); the prior
 *  `chat_inbound_token_issued` + `chat_inbound_token_revoked` rows
 *  retain the forensic ledger. The broadcast carries `record: null`
 *  since the row no longer exists. */
export const handleInboundTokenDelete = async (
  deps: ChatRpcDeps,
  args: unknown,
): Promise<{ deleted: boolean }> => {
  if (!deps.inboundTokenStore) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.delete: inbound-token store is not wired (dbless / pre-init)',
      501,
    );
  }
  const safe = ensureRecordArgs('chat.inbound_token.delete', args);
  const token_id = ensureNonEmptyString(
    'chat.inbound_token.delete',
    'token_id',
    safe.token_id,
  );
  const deleted = deps.inboundTokenStore.deleteToken(token_id);
  // Sweep even when the token row was already absent: a prior crash can leave
  // an inert mailbox fence after the hard-delete committed.
  await deps.inboundTokenStore.drainAuthorityChanges();
  if (deleted && deps.broadcast) {
    try {
      deps.broadcast.emit({
        kind: 'chat.inbound_token_changed',
        op: 'delete',
        token_id,
        record: null,
      });
    } catch {
      // observability-only
    }
  }
  return { deleted };
};

/** One per server. A tool's `name` is what grants key on, so it is also what
 *  the page fingerprint follows. */
const createToolCatalogPager = (): ListPager<ToolCatalogEntryView> =>
  createListPager<ToolCatalogEntryView>({
    method: 'chat.inbound_token.tool_catalog',
    identity: (tool) => tool.name,
  });

/** D-171 slice 2c — `chat.inbound_token.tool_catalog`. Returns the live
 *  self tool catalog the Permissions → MCP door per-tool grant checklist
 *  renders, as `ToolCatalogEntryView[]` — every `ToolEntry` field except
 *  `arg_schema`, which is 44-54% of the response and which this checklist
 *  never reads (see the type's note; the registry keeps it for the LLM). A read over the orchestrator's
 *  `InternalToolRegistry.list()` (Tier 1 + 2 + 3 self tools) via the
 *  injected `catalogProvider`; the webclient groups it by ingredient kind
 *  + diffs it against a token's grants. Read per-call so installs /
 *  connection edits reshape the catalog without a restart. 501 when the
 *  provider isn't wired (dbless harness) — mirrors the store-unwired path
 *  on the rest of the family. Read-only; reserved local-UI only via the
 *  `chat.inbound_token.` prefix in `MCP_RESERVED_RPC_PREFIXES`.
 *
 *  Paged when `args` carries `limit` or `cursor` (see `list-pager.ts`). A
 *  request with neither gets the whole catalog, unchanged. The default
 *  `pager` keeps no memo between calls, so a direct caller still gets correct
 *  pages; `makeChatHandlers` passes one shared pager so a read's later pages
 *  come from the catalog its first page built. */
export const handleInboundTokenToolCatalog = (
  deps: ChatRpcDeps,
  args?: unknown,
  pager: ListPager<ToolCatalogEntryView> = createToolCatalogPager(),
): { catalog: ReadonlyArray<ToolCatalogEntryView>; next_cursor?: string | null; total?: number } => {
  const provider = deps.catalogProvider;
  if (!provider) {
    throw new RpcError(
      'not_configured',
      'chat.inbound_token.tool_catalog: tool-catalog provider is not wired (dbless / pre-init)',
      501,
    );
  }
  // ⛔ PROJECT, DO NOT MUTATE. `catalogProvider` IS the orchestrator's live
  // `InternalToolRegistry.list()`, and the same entries are what the LLM is
  // told it can call — there `arg_schema` is the whole point. Dropping the
  // field here is a view for the grant checklist, which never reads it; a
  // delete on the source would take the shape out of every tool call.
  const project = (): ToolCatalogEntryView[] =>
    provider().map(({ arg_schema: _schema, ...rest }) => rest);
  const request = readListPageRequest('chat.inbound_token.tool_catalog', args);
  if (request === null) return { catalog: project() };
  const page = pager.page(request, project);
  return { catalog: page.items, next_cursor: page.next_cursor, total: page.total };
};

export const handleChatDelivery = async (deps: ChatRpcDeps, action: 'list' | 'retry' | 'skip' | 'connect', args: unknown):
  Promise<import('@recued/contracts').ChatDeliverySnapshot | { ok: true } | { session_id: string }> => {
  const safe = ensureRecordArgs('chat.delivery', args);
  const session = ensureNonEmptyString('chat.delivery', 'session_id', safe.session_id);
  ensureSession(deps, session);
  const bridge = deps.orchestrator.messengerBridge;
  if (!bridge) throw new RpcError('not_configured', 'Messenger delivery is unavailable.', 501);
  if (action === 'list') return bridge.snapshot(session, parseChatDeliveryListRequest(session, safe));
  if (action === 'connect') {
    const vendor = ensureNonEmptyString('chat.messenger.connect', 'vendor', safe.vendor);
    return { session_id: await bridge.connect(session, vendor) };
  }
  const delivery = ensureNonEmptyString('chat.delivery', 'delivery_id', safe.delivery_id);
  const submission = ensureNonEmptyString('chat.delivery', 'submission_id', safe.submission_id);
  if (submission.length > 128 || (safe.accept_unknown !== undefined && typeof safe.accept_unknown !== 'boolean')) {
    throw new RpcError('bad_request', 'Invalid delivery retry request.', 400);
  }
  bridge.act(session, delivery, submission, action, safe.accept_unknown === true); bridge.kick();
  return { ok: true };
};

export const handleChatQueue = async (
  deps: ChatRpcDeps, action: 'list' | 'cancel' | 'retry' | 'withdraw', args: unknown,
): Promise<import('@recued/contracts').ChatWithdrawnDraft | import('@recued/contracts').ChatTurnQueueSnapshot | ChatTurnAcceptance | { ok: true }> => {
  const safe = ensureRecordArgs('chat.turn', args);
  const session = ensureNonEmptyString('chat.turn', 'session_id', safe.session_id);
  ensureSession(deps, session);
  const queue = deps.orchestrator.turnQueue;
  if (!queue) throw new RpcError('not_configured', 'Conversation queue is unavailable.', 501);
  if (action === 'list') return queue.snapshot(session);
  const turn = ensureNonEmptyString('chat.turn', 'turn_id', safe.turn_id);
  if (action === 'withdraw') return queue.withdraw(session, turn);
  if (action === 'cancel') { await queue.cancel(session, turn); return { ok: true }; }
  const submission = ensureNonEmptyString('chat.turn', 'submission_id', safe.submission_id);
  if (submission.length > 128) throw new RpcError('bad_request', 'Invalid submission ID.', 400);
  return queue.retry(session, turn, submission);
};


export function handlePromptSchedule(deps: ChatRpcDeps, action: 'list', args: unknown): Promise<import('@recued/contracts').PromptSchedule[]>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'pause_preview', args: unknown): Promise<import('@recued/contracts').PromptSchedulePausePreview>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'pause_until', args: unknown): Promise<import('@recued/contracts').PromptSchedulePauseResult>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'runs', args: unknown): Promise<import('@recued/contracts').PromptScheduleRunsPage>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'run_now', args: unknown): Promise<import('@recued/contracts').ChatTurnAcceptance>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'preview', args: unknown): Promise<import('@recued/contracts').PromptSchedulePreview>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'skip_preview', args: unknown): Promise<import('@recued/contracts').PromptScheduleSkipPreview>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'skip_next' | 'undo_skip', args: unknown): Promise<import('@recued/contracts').PromptScheduleSkipResult>;
export function handlePromptSchedule(deps: ChatRpcDeps, action: 'create' | 'update' | 'pause' | 'resume' | 'remove', args: unknown): Promise<import('@recued/contracts').PromptSchedule | null>;
export async function handlePromptSchedule(deps: ChatRpcDeps,
  action: 'list' | 'create' | 'update' | 'pause' | 'resume' | 'remove' | 'run_now' | 'preview' | 'skip_preview' | 'skip_next' | 'undo_skip' | 'runs' | 'pause_preview' | 'pause_until', args: unknown,
): Promise<import('@recued/contracts').PromptSchedule[] | import('@recued/contracts').PromptSchedule | import('@recued/contracts').ChatTurnAcceptance | import('@recued/contracts').PromptSchedulePreview | import('@recued/contracts').PromptScheduleSkipPreview | import('@recued/contracts').PromptScheduleSkipResult | import('@recued/contracts').PromptScheduleRunsPage | import('@recued/contracts').PromptSchedulePausePreview | import('@recued/contracts').PromptSchedulePauseResult | null> {
  const service = deps.orchestrator.promptSchedules;
  if (!service) throw new RpcError('not_configured', 'Scheduled prompts are unavailable.', 501);
  const safe = ensureRecordArgs('chat.schedule', args);
  if (action === 'list') {
    const session = safe.session_id === undefined ? undefined : ensureNonEmptyString('chat.schedule', 'session_id', safe.session_id);
    return service.list(session);
  }
  if (action === 'create') return service.create(safe, ensureNonEmptyString('chat.schedule.create', 'creation_id', safe.creation_id));
  if (action === 'pause_preview') return service.previewPause(safe);
  if (action === 'pause_until') return service.pauseUntil(safe);
  if (action === 'runs') return service.runs(safe);
  if (action === 'update') return service.update(safe);
  if (action === 'run_now') return service.runNow(safe);
  if (action === 'preview') return service.preview(safe);
  if (action === 'skip_preview') return service.previewSkip(safe);
  if (action === 'skip_next' || action === 'undo_skip') return service.changeSkip(action, safe);
  return service.control(action, safe);
}

export const makeChatHandlers = (
  deps: ChatRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, ChatMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  const toolCatalogPager = createToolCatalogPager();
  return {
    methods: [
      'chat.sessions.list',
      'chat.messages.search',
      'chat.session.get',
      'chat.session.changes',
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
      'chat.execution.learned',
      'chat.execution.forget',
      'chat.execution.draft_recipe',
      'chat.execution.authored',
      'chat.execution.browser_flow.forget',
      'chat.execution.browser_flow.recipe',
      'chat.execution.request_recipe',
      'chat.execution.carry_on',
      'chat.session.set_picker',
      'chat.session.set_model_pref',
      'chat.session.clear_model_pref',
      'chat.default_model_pref.get',
      'chat.default_model_pref.set',
      'chat.rolling_brief.get',
      'chat.rolling_brief.set',
      'chat.install_offers.get',
      'chat.install_offers.set',
      'chat.next_steps.state',
      'chat.hints.list',
      'chat.hints.not_now',
      'chat.hints.restore',
      'chat.setup.features',
      'chat.session.brief.get',
      'chat.session.brief.clear',
      'chat.connection_mcp.list',
      'chat.connection_mcp.get',
      'chat.connection_mcp.set',
      'chat.inbound_token.list',
      'chat.inbound_token.get',
      'chat.inbound_token.issue',
      'chat.inbound_token.update_grants',
      'chat.inbound_token.update_contract',
      'chat.inbound_token.revoke',
      'chat.inbound_token.delete',
      'chat.inbound_token.tool_catalog',
    ],
    handlers: {
      'chat.schedule.event_follow_up': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Calendar follow-up prompts require a paired client.', 401);
        const service = deps.orchestrator.promptSchedules;
        if (!service) throw new RpcError('not_configured', 'Scheduled prompts are unavailable.', 501);
        return service.forEvent(args);
      },
      'chat.schedules.list': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'list', args);
      },
      'chat.schedule.create': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'create', args);
      },
      'chat.schedule.update': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'update', args);
      },
      'chat.schedule.pause': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'pause', args);
      },
      'chat.schedule.resume': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'resume', args);
      },
      'chat.schedule.remove': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'remove', args);
      },
      'chat.schedule.run_now': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'run_now', args);
      },
      'chat.schedules.bulk.preview': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Bulk prompt controls require a paired client.', 401);
        const service = deps.orchestrator.promptSchedules;
        if (!service) throw new RpcError('not_configured', 'Scheduled prompts are unavailable.', 501);
        return service.bulk.preview(args);
      },
      'chat.schedules.bulk.apply': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Bulk prompt controls require a paired client.', 401);
        const service = deps.orchestrator.promptSchedules;
        if (!service) throw new RpcError('not_configured', 'Scheduled prompts are unavailable.', 501);
        return service.bulk.apply(args, client.instance_id);
      },
      'chat.schedule.pause_preview': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Timed pauses require a paired client.', 401);
        return handlePromptSchedule(deps, 'pause_preview', args);
      },
      'chat.schedule.pause_until': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Timed pauses require a paired client.', 401);
        return handlePromptSchedule(deps, 'pause_until', args);
      },
      'chat.schedule.runs.list': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompt history requires a paired client.', 401);
        return handlePromptSchedule(deps, 'runs', args);
      },
      'chat.schedule.skip_preview': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'skip_preview', args);
      },
      'chat.schedule.skip_next': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'skip_next', args);
      },
      'chat.schedule.undo_skip': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Scheduled prompts require a paired client.', 401);
        return handlePromptSchedule(deps, 'undo_skip', args);
      },
      'chat.schedule.preview': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Schedule previews require a paired client.', 401);
        const result = await handlePromptSchedule(deps, 'preview', args);
        if (!canReadModelInputs(client) || !deps.scheduleModelOptions) return result;
        try { return { ...result, model_options: deps.scheduleModelOptions() }; }
        catch { return result; } // A missing model snapshot must not block a timing preview.
      },
      'chat.sessions.list': async args => handleSessionsList(deps, args as ChatSessionListRequest | undefined),
      'chat.messages.search': async (args, client) => {
        if (!client?.instance_id) {
          throw new RpcError('unauthorized', 'Message search requires a paired client', 401);
        }
        return handleMessagesSearch(deps, args);
      },
      'chat.session.mark_seen': async (args: unknown) =>
        handleSessionMarkSeen(deps, args as { session_id: string }),
      'chat.session.get': async (args, client) => {
        const session = await handleSessionGet(deps, args);
        return canReadModelInputs(client) ? { ...session, model_inputs_available: true,
          ...(deps.planApprovalStore?.listForSession && deps.store.toolCalls ? { changes_available: true } : {}) } : session;
      },
      'chat.session.changes': async (args, client) => {
        if (!canReadModelInputs(client)) {
          throw new RpcError('unauthorized', 'Open conversation changes in your paired webclient.', 403);
        }
        return handleSessionChanges(deps, args);
      },
      'chat.session.create': async (args) =>
        handleSessionCreate(deps, args as { title?: string } | void),
      'chat.session.branch': async (args, client) => {
        if (!client?.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Branching a chat requires a paired webclient.', 401);
        }
        return handleSessionBranch(deps, args);
      },
      'chat.session.rename': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Renaming a chat requires a paired client.', 401);
        return handleSessionRename(deps, args);
      },
      'chat.session.delete': async (args) =>
        handleSessionDelete(deps, args as { session_id: string }),
      'chat.session.export': async (args) =>
        handleSessionExport(deps, args as { session_id: string }),
      'chat.egress.list': async (args, client) => {
        requireModelInputsOwner(client);
        return handleEgressList(deps, args);
      },
      'chat.egress.get': async (args, client) => {
        requireModelInputsOwner(client);
        return handleEgressGet(deps, args);
      },
      'chat.deliveries.list': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Delivery status requires a paired client.', 401);
        return handleChatDelivery(deps, 'list', args) as Promise<import('@recued/contracts').ChatDeliverySnapshot>;
      },
      'chat.delivery.retry': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Delivery retry requires a paired client.', 401);
        return handleChatDelivery(deps, 'retry', args) as Promise<{ ok: true }>;
      },
      'chat.delivery.skip': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Skipping a delivery requires a paired client.', 401);
        return handleChatDelivery(deps, 'skip', args) as Promise<{ ok: true }>;
      },
      'chat.messenger.connect': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Linking Messenger requires a paired client.', 401);
        return handleChatDelivery(deps, 'connect', args) as Promise<{ session_id: string }>;
      },
      'chat.messenger.status': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Messenger status requires a paired client.', 401);
        return handleMessengerStatus(deps, args);
      },
      'chat.turns.list': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Conversation queue requires a paired client.', 401);
        return handleChatQueue(deps, 'list', args) as Promise<import('@recued/contracts').ChatTurnQueueSnapshot>;
      },
      'chat.draft.get': async (args, client) => {
        const { store, sessionId } = savedDraftRequest(deps, 'chat.draft.get', args, client);
        return { draft: await store.get(sessionId) };
      },
      'chat.draft.save': async (args, client) => {
        const method = 'chat.draft.save';
        const { store, sessionId, safe } = savedDraftRequest(deps, method, args, client);
        const expected = safe.expected_revision === null ? null : draftRevisionOf(safe.expected_revision);
        const content = savedDraftContentOf(method, safe.content);
        if (expected !== null && content.read_only === undefined) {
          const previous = await store.get(sessionId);
          if (previous?.revision === expected && previous.read_only === true) content.read_only = true;
        }
        const result = await store.save(sessionId, expected, content, deps.now?.());
        if (result.status === 'applied') safeBroadcast(deps.broadcast, 'composer_draft', sessionId, true);
        return result;
      },
      'chat.draft.discard': async (args, client) => {
        const { store, sessionId, safe } = savedDraftRequest(deps, 'chat.draft.discard', args, client);
        const result = await store.discard(sessionId, draftRevisionOf(safe.expected_revision));
        if (result.status === 'applied') safeBroadcast(deps.broadcast, 'composer_draft', sessionId, true);
        return result;
      },
      'chat.turn.withdraw': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Withdrawal requires a paired client.', 401);
        return handleChatQueue(deps, 'withdraw', args) as Promise<import('@recued/contracts').ChatWithdrawnDraft>;
      },
      'chat.turn.cancel': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Conversation queue requires a paired client.', 401);
        return handleChatQueue(deps, 'cancel', args) as Promise<{ ok: true }>;
      },
      'chat.turn.retry': async (args, client) => {
        if (!client?.instance_id) throw new RpcError('unauthorized', 'Conversation queue requires a paired client.', 401);
        return handleChatQueue(deps, 'retry', args) as Promise<ChatTurnAcceptance>;
      },
      'chat.send': async (args, client) => {
        if (args?.saved_draft_revision !== undefined) requireDraftWebclient(client);
        return handleSend(deps, args as Parameters<typeof handleSend>[1]);
      },
      'chat.send_read_only': async (args, client) => {
        if (!client?.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Read-only sending requires a paired webclient.', 401);
        }
        return handleSend(deps, args as Parameters<typeof handleSend>[1], true);
      },
      'chat.send_revision': async (args, client) => {
        requireDraftWebclient(client);
        ensureNonEmptyString('chat.send_revision', 'revision_of_plan_id', args?.revision_of_plan_id);
        return handleSend(deps, args as Parameters<typeof handleSend>[1], args?.read_only === true);
      },
      'chat.data_diagnosis.resolve': async (args) =>
        handleDataDiagnosisResolve(
          deps,
          args as Parameters<typeof handleDataDiagnosisResolve>[1],
        ),
      'chat.plans.pending.list': async () =>
        handlePlansPendingList(deps),
      'chat.plan.approve': async (args) => handlePlanApprove(deps, args),
      'chat.plan.cancel': async (args) => handlePlanCancel(deps, args),
      'chat.plan.request_revision': async (args, client) => {
        if (!client.instance_id) throw new RpcError('unauthorized', 'A paired client is required to request a Chat revision.', 401);
        return handlePlanRequestRevision(deps, args);
      },
      'chat.execution.feedback': async (args) =>
        handleExecutionCaseFeedback(deps, args),
      'chat.execution.feedback.retract': async (args) =>
        handleExecutionCaseFeedbackRetract(deps, args),
      'chat.execution.diagnostics': async () =>
        handleExecutionCaseDiagnostics(deps),
      'chat.execution.learned': async () =>
        handleExecutionCaseLearned(deps),
      'chat.execution.forget': async (args) =>
        handleExecutionCaseForget(deps, args),
      'chat.execution.draft_recipe': async (args) =>
        handleExecutionCaseDraftRecipe(deps, args),
      'chat.execution.authored': async (args) =>
        handleExecutionCaseAuthored(deps, args),
      'chat.execution.browser_flow.forget': async (args) =>
        handleExecutionBrowserFlowForget(deps, args),
      'chat.execution.browser_flow.recipe': async (args) =>
        handleExecutionBrowserFlowRecipe(deps, args),
      'chat.execution.request_recipe': async (args) =>
        handleExecutionRequestRecipe(deps, args),
      'chat.execution.carry_on': async (args) =>
        handleExecutionCarryOn(deps, args),
      'chat.session.set_picker': async (args) =>
        handleSetPicker(
          deps,
          args as { session_id: string; picker_state: { current: string } },
        ),
      'chat.session.set_model_pref': async (args) =>
        handleSetModelPref(
          deps,
          args as { session_id: string; model_pref: { current: string } },
        ),
      'chat.session.clear_model_pref': async (args) =>
        handleClearModelPref(deps, args as { session_id: string }),
      'chat.default_model_pref.get': async () =>
        handleGetDefaultModelPref(deps),
      'chat.rolling_brief.get': async () => handleGetRollingBrief(deps),
      'chat.rolling_brief.set': async (args: unknown) =>
        handleSetRollingBrief(deps, args as { enabled: unknown }),
      'chat.install_offers.get': async () => handleGetInstallOffers(deps),
      'chat.install_offers.set': async (args: unknown) =>
        handleSetInstallOffers(deps, args as { enabled: unknown }),
      'chat.next_steps.state': async (args: unknown) => handleNextStepsState(deps, args),
      'chat.hints.list': async () => handleHintsList(deps),
      'chat.hints.not_now': async (args: unknown) => handleHintNotNow(deps, args),
      'chat.hints.restore': async (args: unknown) => handleHintRestore(deps, args),
      'chat.setup.features': async () => handleSetupFeatures(deps),
      'chat.session.brief.get': async (args: unknown) =>
        handleGetSessionBrief(deps, args as { session_id: string }),
      'chat.session.brief.clear': async (args: unknown) =>
        handleClearSessionBrief(deps, args as { session_id: string }),
      'chat.default_model_pref.set': async (args) =>
        handleSetDefaultModelPref(deps, args as { source_id: string }),
      'chat.connection_mcp.list': async () => handleConnectionMcpList(deps),
      'chat.connection_mcp.get': async (args) =>
        handleConnectionMcpGet(
          deps,
          args as { connection_name: string },
        ),
      'chat.connection_mcp.set': async (args) =>
        handleConnectionMcpSet(deps, args),
      'chat.inbound_token.list': async () => handleInboundTokenList(deps),
      'chat.inbound_token.get': async (args) =>
        handleInboundTokenGet(deps, args),
      'chat.inbound_token.issue': async (args) =>
        handleInboundTokenIssue(deps, args),
      'chat.inbound_token.update_grants': async (args) =>
        handleInboundTokenUpdateGrants(deps, args),
      'chat.inbound_token.update_contract': async (args) =>
        handleInboundTokenUpdateContract(deps, args),
      'chat.inbound_token.revoke': async (args) =>
        handleInboundTokenRevoke(deps, args),
      'chat.inbound_token.delete': async (args) =>
        handleInboundTokenDelete(deps, args),
      'chat.inbound_token.tool_catalog': async (args) =>
        handleInboundTokenToolCatalog(deps, args, toolCatalogPager),
    },
  };
};
