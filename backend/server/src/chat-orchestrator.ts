import { answerOutputAttachments } from './chat-output-files.js';
import { meetingProposalTool, proposalTool, replyProposalTool } from './ai-automation/chat-proposal.js';
import { markMessengerOwnerVerified } from './messenger-owner-turn.js';
import { approvalChannelOf, approvalElsewhereMessage } from './run-result-agent-projection.js';
import {
  askAfterWaiting, checkableWhileWaiting, conversationCarriesOn, isOwnAppChatSource, isOwnMessengerSource, noteAnsweredInTurn,
  noteWaitingInTurn, notAskedYetMessage, OWNER_CHAT_HELD_WAIT_MS,
} from './chat-carries-on.js';
import { watchedModelCall, type ChatModelCallWatch } from './chat-model-call-watch.js';
import {
  beginRoundGather,
  closeRoundGather,
  deferToRound,
  gatherCallKey,
  cardTakes,
  deferToCard,
  gathersInRound,
  heldOnceAsked,
  heldRunOf,
  mayHaveCard,
  openCard,
  raiseCard,
  waitsOnCard,
  raiseRoundGather,
  readsOnceAsked,
  roundAccepts,
  roundGroupKey,
  takeRoundGather,
  tier1GatherOpKey,
  withHeldRun,
  type DeferredHold,
  type RoundMember,
} from './chat-gather.js';
import { CHAIN_REQUEST_STATE_KEY, noteChainHeldRun, noteChainUnheld, openChainRequest, useChainRuleForTier1 } from './chain-evidence.js';
import { calledRecipeOnlyReads, calledRecipeTitle } from './recipe-tool-name.js';
import { withResourceReview } from './resource-review.js';
import { reviewedLocalMutationKind } from './storage/ordinary-local-mutation-receipts.js';
import { addDays, ASSET_LOAN_KIND, assetDateAt, captureResourceReview, contractUnavailableSentence, mergeValueLabels, RpcError, type ApprovalValueLabels,
  type ResourceReview } from '@recued/contracts';
import { heldPeopleValueLabels } from './held-people-labels.js';
/** D-137 / D-164 P6.3 — Server-side chat orchestrator: single AI main
 *  turn + tool dispatch loop.
 *
 *  The orchestrator runs the chat agent loop **server-side** per the
 *  D-148 architecture (server is the engine; webclient + Bridge are
 *  display + HID with no model calls + no tool dispatch). For a single
 *  user turn:
 *
 *    1. Build the chat tail snapshot from prior conversational rows.
 *    2. Persist the user message to `chat_messages` (encrypted via
 *       `chat` sub-DEK).
 *    3. Project the catalog the AI sees:
 *         - Self-target: union of `InternalToolRegistry.list()`, Tier 2
 *           narrowed to what the turn's grant admits (D-247) — the
 *           per-kind Settings scope is retired (D-137 W2.2, 2026-10-04).
 *         (⛔ D-228 slice 5 — the peer-target arm is retired; `picker_target`
 *         can only be `'self'`.)
 *       The catalog passed to the AI is the post-capability-filter
 *       union — no intent-driven narrowing happens here. The prompt-
 *       cache middleware (D-164 P4) takes over catalog assembly via
 *       `TurnContext.state` in a later slice; for now the inline
 *       projection here is the seam.
 *    4. Compose the AI packet inline (per D-164 P6.0 (b) decision —
 *       chat-orchestrator owns inline composition, no framework seam):
 *         - synthetic kernel manifest (`CHAT_MAIN_TURN_INGREDIENT_SLUG`)
 *         - system prompt (AIOutput shape framing)
 *         - prompt body (available_tools + commitment_context + assembled
 *           content parts (`chat_tail` + `user_message`) + prior_tool_calls)
 *         - per-turn force_layer + model_hint derived from session +
 *           channel default `'fast'` (D-164 P6.2 / P6.3 channel default)
 *       Calls the injected `executeAiCall` (the `@recued/llm`
 *       `executeLLM` closure pre-bound in `wire-chat-orchestrator.ts`)
 *       directly.
 *    5. Validate the AI body via `validateAIOutput`. On the INITIAL
 *       call: failure / executor throw / no-executor → ship empty-
 *       assistant; emit `engine.budget_exceeded` only when an
 *       executor was wired (no-executor stays silent — substrate-
 *       reachable test-harness / pre-LLM-config boot path). On a
 *       MID-LOOP reinvoke: the loop preserves the LAST valid AI
 *       response as the assistant content (the planning blurb from
 *       the prior successful round) + emits
 *       `recued.multi_turn.round_completed` (`aborted`) +
 *       `engine.budget_exceeded` to surface the failure (D-137
 *       Trio #B abort semantics preserved).
 *    6. Drive the cooperative tool loop (D-137 Trio #B):
 *         - dispatch every `tool_call` via `dispatch.dispatchTool`
 *           (existing P1.2 seam — broadcast + audit + tier derivation
 *           per dispatch),
 *         - reinvoke the AI with the accumulated `prior_tool_calls`
 *           threaded into a fresh packet body,
 *         - cap by `CHAT_MAIN_TURN_TOOL_LOOP_CAP`; emit
 *           `recued.multi_turn.round_*` + `loop_terminated`
 *           transparency events on the chat broadcast bus,
 *         - stream the FINAL synthesised response as one
 *           `chat.token_streamed` delta.
 *    7. Persist the assistant message + `tool_calls` provenance +
 *       emit `chat.message_complete` + `recued.token_usage`.
 *
 *  Per § A.2 amendment (2026-05-11) — the chat agent is internal-
 *  channel per the MCP-as-Agent-Channel invariant. The orchestrator
 *  MUST dispatch via `InternalToolRegistry.dispatch()` with
 *  `channel: 'internal_function_call'` + session_id; it MUST NOT loop
 *  back through the MCP wire (which would conflate channels — firing
 *  the wire-only audit trigger on Mary's own queries; see the
 *  `project_mcp_channel_invariant.md` rationale + the channel-isolation
 *  ratchet for the load-bearing token list).
 *
 *  Per § Wire A — every per-turn event lands on the D-121 broadcast
 *  bus so paired clients render the live conversation without
 *  polling. Multi-client coherence: a turn that lands on Mary's laptop
 *  also surfaces on her phone PWA.
 *
 *  No new audit kinds — re-uses the closed `chat_session_created` /
 *  `chat_message_sent` / `chat_tool_call` set from D-137 P1.
 */

import { dateFormatIssue } from './date-argument-format.js';
import { chatFixesOf, chatHintKeyOfFix, installOffersOf, type ChatAnswerSource, type ChatCalendarRef, type ChatFix, type ChatMailRef, type ChatSetupFeature, type InstallOffer } from '@recued/contracts';
import {
  AI_AUTOMATION_TURN_TOOLS, aiAutomationOnlyToolEntriesFor, aiAutomationTurnAdmitsCall, isAiAutomationOnlyTool,
  type AiAutomationPreparedCall, type AiAutomationTurnSource,
} from '@recued/contracts';
import { CHAT_CARD_KEY, goalCallAsks, goalTurnSource, goalWakeOf, tier1CallTitle, type GoalSourceContext } from '@recued/contracts';
import { AI_AUTOMATION_ONLY_TOOL_REFUSED, AI_AUTOMATION_TOOL_REFUSED } from './ai-automation/turn-text.js';
import { isAiAutomationTurnCall, type AiAutomationRun } from './ai-automation/case-reply.js';
import type { GoalRead, GoalTools } from './goals/goal-tools.js';
import { GOAL_ASKED_DETAIL } from './goals/goal-turn-text.js';
import { goalOpeningCalls, type GoalOpening } from './goals/goal-openings.js';
import { goalTurnTools } from './goals/goal-turn-tools.js';
import { setupStepKeysOf, type PromptSetupStep } from './next-steps/prompt-steps.js';
import { featuresSearchedWithNone, isConversationFileSearch, type SearchedFeatureStep } from './next-steps/searched-features.js';
import { HINT_HISTORY_MESSAGES } from './next-steps/carried-hints.js';
import { answerSourceCitations } from './chat-source-citations.js';
import { answerOutsideApp } from './chat-answer-outside-app.js';
import { chatFixesFromToolResults, installOffersFromToolResults } from './install-offers/turn-offers.js';
import { bindMailWorkChatTools } from './mail-work-chat-plan.js';
import { resolveRecallCorpusScopeForSource } from './chat-recall-scope.js';
import { renderToolRow, toolNameFromRow } from './chat-tool-row.js';

export { renderToolRow, toolNameFromRow } from './chat-tool-row.js';
import type { ContractDefinitionStore } from './storage/contract-definition-store.js';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import {
  aggregateTokenUsageReports,
  type ChatBroadcastEventKind,
  type ChatDispatchChannel,
  type ChatDispatchContext,
  type ChatDispatchResult,
  type ChatPriorToolCall,
  type ChatSourceCitation,
  type ChatDataDiagnosisContext,
  type ChatMessage,
  type ChatModelHint,
  type ChatModelRoutingLayer,
  type ChatPlanExecutionReceipt,
  type ChatPlanProposal,
  type ChatPickerTarget,
  type ChatSession,
  type ChatTailMessage,
  type ChatToolCall,
  type ConnectionMcpAnnotationState,
  type ChatMessageAttachment,
  type ContractSnapshot,
  type ExecutionSource,
  type IngredientManifest,
  type InternalToolRegistry,
  type ModelTier,
  type NotificationChannelName,
  type RecuedServerSignature,
  type ServerEvent,
  type TransparencyEvent,
  type Tier1ToolName,
  type TokenUsageReport,
  type ToolEntry,
  type ToolTier,
  type ChatModelSourceId,
  type ChatCatalogDeliveryMode,
  CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE,
  isChatModelHint,
  isChatModelRoutingLayer,
  isChatModelSourceId,
  isTier1ToolName,
  executionSourceHasContract,
  executionSourceContractId,
  ownerApprovesCallsOf,
} from '@recued/contracts';
import { planApproval as planApprovalModule, piiEgress } from '@recued/gateway';
import {
  runWithExecutionCaseVerificationContext,
} from './execution-case-verification-context.js';
import {
  createMiddlewareRegistry,
  runStream,
  type ContentPromptPart,
  type EntityPromptPart,
  type MiddlewareRegistry,
  type TextPromptPart,
  type TurnContext,
  type TurnExecutor,
  type TurnOutput,
} from '@recued/middleware';
import {
  PERSONAL_RECIPES_MATCHES_STATE_KEY,
  type DispatchPersonalRecipesResult,
  type PersonalRecipeMatch,
} from '@recued/middleware-recued';
import type { Channel, ChannelInbound, SessionStateStore } from '@recued/chat';
import {
  estimateConservativeMessagesTokens,
  transcribe,
  type LLMFinishReason,
  type LLMMessageRole,
  type TranscribeDeps,
} from '@recued/llm';
import type {
  LlmPromptSurface,
  ResolvedLlmSystemPrompt,
} from './llm-system-prompt.js';
import type { AuditLogStore } from '@recued/storage';
import {
  CHAT_MESSAGE_RECALL_ELIGIBILITY,
  deriveChatMessageRecallEligibility,
  recallCandidatesFor, recallReads,
  ChatVaultLockedError,
  type ChatStore,
  type RetainedAliasCandidate,
  type ChatRecallCorpusSelector,
} from './storage/chat-store.js';
import type { EventBus } from './events/bus.js';
import {
  handleFileRead,
  type FileReadDeps,
  type FileReadResponse,
} from './collections/file/file-read-handler.js';
// D-262 § 1 — the STORED mime is what `file.search` and every other consumer
// sees; a client's `media_class` is advisory by its own module's rule.
import { mediaClassForMimeType } from './collections/file/inbound-file-collection.js';
// D-160 spec-O-5 — the chat turn MECHANICS (per-round AI call +
// cooperative tool loop + in-turn enforcement + rich emits) live in
// `runChatTurn`; the orchestrator drives it through the framework
// `runStream` loop and ENACTs the registered hooks' before/after-turn
// decisions off the shared `state` (Stage 3, N.9) + finalize.
import {
  ChatContextLengthError,
  ChatTurnUnansweredError,
  buildChatMainTurnManifest,
  chatTurnModelInput,
  runChatTurn,
  resolveChatTimeZone,
  isNonTerminalToolResult,
  type RunChatTurnPromptContent,
  type RunChatTurnResult,
  type ChatPriorToolPointers,
} from './chat-turn-executor.js';
import { PACK_LIST_WAIT_MS, letSearchesReadPacks } from './install-offers/pack-list.js';
import { CHAT_TURN_TIME_ZONE_STATE_KEY, dueValueLabels, withTurnDates, withTurnZone } from './chat-clock.js';
import { CITE_AHEAD_DAYS, closingItemDue, closingRecordsSince, closingStatementsOf, closingToolNames, createOpenClosings, dayRecordWaits,
  closingItemBefore, doneBeforeItsDay, isEveningNotice, keptClosingItems, todayGoesOn, withDueAhead, withRecorded,
  EVENING_ENDS_MS, EVENING_LOOKBACK, recordsADay, standingEveningOf, withStatementsMark,
  type ClosingDay, type ClosingItem, type ClosingQuote, type ClosingStatements, type StandingEvening } from './chat-closing-day.js';
import { createChatPiiSlotOrderingSeeder } from './chat-pii-slot-ordering.js';
import { markChatToolCallSaved, rememberChatToolCallFailure, withChatToolCallContext, resultForRow, toolCallSettlement } from './chat-tool-call-context.js';
import { withToolProgress } from './execution/tool-progress.js';
import {
  RECALL_SEARCH_TOOL_NAME,
  recallJoinedPieces,
  hasRegisteredRecallResult,
  registerRecallTurnSource,
  registerVisibleInteractionItemIds,
  registerVisibleRecallToolResult,
} from './chat-recall-search-tool.js';
import { chatCapacity, createServerChatChannel } from './chat-channel-factory.js';
// D-160 spec-O-5 Stage 3 — the turn concerns are REGISTERED HOOKS over the
// shared `state` (N.9): source-binding adapters wrap the real
// `standing-instructions` / `correction-learning` / `personal-recipes`
// D-160 middleware objects (see module doc). The orchestrator registers
// them into its per-turn stream registry; `runStream` drives them.
import {
  createChatStreamMiddlewares,
  CHAT_CATALOG_INPUTS_STATE_KEY,
  CHAT_CATALOG_RESULT_STATE_KEY,
  CHAT_TURN_AFTER_INPUTS_STATE_KEY,
  CORRECTION_LEARNING_MIDDLEWARE_ID,
  type ChatCatalogBuilder,
  type ChatCatalogEntries,
  type ChatCatalogInputs,
  type ChatScopeSearchInput,
  type ChatTurnAfterInputs,
} from './chat-stream-middleware.js';
import { TOOLS_SEARCH_TOOL_NAME } from './chat-tools-search-name.js';
import { fitCatalogModeToBudget } from './chat-context-budget.js';
import { SITUATION_PREFETCH_MIDDLEWARE_ID } from './situations/prefetch.js';
import { NAMED_PAGES_NOTE, namedPageAddresses } from './chat-named-pages.js';
import { aiAutomationMailNote, pickedCalendarNote, pickedCalendarReads, pickedFileNote, pickedFileReads, pickedMailNote, pickedMailReads, type AttachedFile, type PickedCalendarRead, type PickedMailRead } from './chat-picked-mail.js';
import { resolveChatProcedures, type ReadChatProcedure } from './chat-procedure-context.js';
import { messengerReplyDraftLine } from './chat-reply-draft-messenger-line.js';
import { chatMailRefsOf, CONNECTED_PDF_TURN_KEY, readConnectedPdfQuestion, type ConnectedPdfContext } from '@recued/contracts';
// D-410 slice 1a — the cell decision for a Tier-1 write inside an AI automation.
import {
  aiAutomationAskRows, aiAutomationOf, aiAutomationSourceRaisedTo, gridAdmission, tier1ToolTerms, type AdmissionDecision, type RiskTier,
} from '@recued/contracts';
import {
  captureMailReplyDraft, lastChatAnswerAt, linkedMailThroughBranches, LINKED_MAIL_LAST_ANSWER_STATE_KEY,
  LINKED_MAIL_THREADS_NOTE, LINKED_MAIL_THREADS_STATE_KEY, MAIL_REPLY_DRAFT_OFFER_STATE_KEY,
  type MailboxIncarnation, type ReadLinkedMailThreads, type ResolveLinkedMailThreads,
} from './chat-linked-mail.js';
import { chatModelChoiceOf, withChatModelChoice } from './chat-model-choice.js';
import { registerSituationPrefetchSourceCapture } from './situations/prefetch-source-citations.js';
import { PROMPT_CACHE_MIDDLEWARE_ID } from '@recued/middleware-prompt-cache';
// D-167 P5 S4 — the always-on PII bookend hooks + the wire-seam enactment.
// `pii-protect` (first `prompt`) / `pii-restore` (last `update`) bracket the
// source adapters; the executor closure WRAPS `executeAiCall` to alias every
// outbound packet + restore every returned body (N.9 ENACT).
import {
  createPiiEgressPlanForSession,
  maskedNamesOf,
  readPiiEgressPlan,
  readPiiRedactionSummary,
  readPiiRestoredText,
  wrapExecuteAiCallForPii,
  type PiiEgressHookDeps,
} from './chat-pii-egress.js';
import type { RecallResolver } from './chat-recall-index.js';
import {
  createRetainablePromptPartValidator,
  projectEntityPromptPartCandidates,
} from './chat-pii-source.js';
import { createCandidateContributor } from './chat-pii-candidate-contributor.js';
import type { SessionForwardedSenderIndex } from './chat-forwarded-sender-index.js';
import type { ScopedGrantParseDeps } from './chat-scoped-grant-middleware.js';
import {
  SPAN_ANCHOR_EXPLICIT_CONTINUATION_STATE_KEY,
  type SpanAnchorDeps,
} from './chat-span-anchor-middleware.js';
import type { SpanCarriedOn } from './storage/execution-span-anchor-store.js';
import {
  readExecutionCaseContext,
  type RequestAugmentationDeps,
} from './execution-case-retrieval.js';
import {
  type ExecutionCasePrecedentDeps,
} from './execution-case-precedent.js';
import type {
  ExecutionCaseLifecycle,
} from './chat-execution-case-tools.js';
import type {
  ExecutionCaseOfferLifecycle,
} from './execution-case-offer-lifecycle.js';
import type {
  ExecutionCaseProposalCritic,
} from './execution-case-critic.js';
import { parseStoredBrief, type RollingBrief } from './chat-rolling-brief.js';
import { boundRequestEvidence, requestEvidenceSince, requestExecutionEvidence, resolveRequestActionOutcomes,
  type ResolveActionOutcomes, pendingApprovalState, approvedActionState, type PendingApprovalRows, cancelledApprovalState,
  type CancelledApprovalRows, completedHeldActionState, type CompletedHeldActionRows, unconfirmedHeldActionState } from './chat-request-evidence.js';
import { chatNotesOf, saidOnOverDay, type ChatNotes } from './chat-day-notes.js';
import { APP_DAY_SESSION_ID, noticeQuoteText } from './chat-notices.js';
import { actedOnActions, parseStoredCarry, remadeActedOnActions, turnActedOn } from './chat-turn-carry.js';
import { gateAnswerOf, recordAnswerInBrief } from './chat-no-model-answers.js';
import { AFTER_OWNER_NO, OWNER_SAID_NO } from './owner-no-words.js';
import { heldPlanEditableArgs } from './chat-plan-edits.js';
import type { CurrentAssetAttachment } from './chat-asset-fresh-read.js';
import type { ContactStore } from './storage/contact-store.js';
import type { CorrectionEventsStore } from './storage/correction-events-store.js';

/** D-164 P6.3 — per-tool projection the main-turn packet carries. The
 *  schema stays opaque to the composer (consumers pre-resolve from the
 *  slug); the AI sees the slug + `args_schema` + optional
 *  `description`.
 *
 *  D-160 spec-O-5 Stage 1b — exported so `chat-turn-executor.ts`'s
 *  `composeChatMainTurnPromptParts` (which moved with the turn) can type
 *  the `available_tools` it receives. D-160 A.8 step 4 — the orchestrator
 *  PRODUCES this via the `buildCatalog` projection bound to the `catalog`
 *  before-turn hook; `chat-stream-middleware.ts` imports the type to shape
 *  the hook's `state` handoff.
 *
 *  Lever-2 (2026-07-02) — `args_schema` is OPTIONAL: the index-mode
 *  projection (`catalogProjection.mode === 'index'`) omits it for Tier-2
 *  recipe entries, rendering them as `{recipe_slug, description}` only.
 *  The model then pulls the full invocable definition on demand via the
 *  `tools.search` Tier-1 meta-tool. Full mode (the launch baseline) always
 *  sets it. */
export interface ChatMainTurnTool {
  readonly recipe_slug: string;
  readonly args_schema?: unknown;
  readonly description?: string;
}

const LLM_GATEWAY_FORBIDDEN_ARG_KEYS: ReadonlySet<string> = new Set([
  'vault',
  'context',
  'execution_context',
  'executioncontext',
  'credential',
  'credentials',
  'oauth',
  'secret',
  'secrets',
  'password',
  'passphrase',
  'api_key',
  'apikey',
  'client_secret',
  'clientsecret',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'authorization',
  'bearer_token',
  'bearertoken',
  'private_key',
  'privatekey',
]);

const LLM_GATEWAY_PROTOTYPE_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

const normalizedGatewayArgKey = (key: string): string =>
  key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const isGatewayForbiddenArgKey = (key: string): boolean => {
  const raw = key.trim().toLowerCase();
  const normalized = normalizedGatewayArgKey(key);
  return LLM_GATEWAY_PROTOTYPE_KEYS.has(raw)
    || LLM_GATEWAY_FORBIDDEN_ARG_KEYS.has(normalized);
};

const asSchemaRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const schemaDeclaresForbiddenGatewayCarrier = (
  schema: unknown,
  seen = new Set<unknown>(),
): boolean => {
  const record = asSchemaRecord(schema);
  if (!record || seen.has(record)) return false;
  seen.add(record);
  const properties = asSchemaRecord(record.properties);
  if (properties) {
    for (const [key, child] of Object.entries(properties)) {
      if (isGatewayForbiddenArgKey(key)) return true;
      if (schemaDeclaresForbiddenGatewayCarrier(child, seen)) return true;
    }
  }
  const items = record.items;
  return items !== undefined
    && schemaDeclaresForbiddenGatewayCarrier(items, seen);
};

const closedLlmGatewayArgSchema = (
  schema: unknown,
): Record<string, unknown> | null => {
  const record = asSchemaRecord(schema);
  if (!record || record.type !== 'object') return null;
  const properties = record.properties === undefined
    ? {}
    : asSchemaRecord(record.properties);
  if (!properties || schemaDeclaresForbiddenGatewayCarrier(record)) return null;
  const required = record.required;
  if (
    required !== undefined
    && (
      !Array.isArray(required)
      || required.some(
        (key) => typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(properties, key),
      )
    )
  ) return null;
  return {
    ...record,
    type: 'object',
    properties: { ...properties },
    additionalProperties: false,
  };
};

const forbiddenGatewayCarrierPath = (
  value: unknown,
  path = '$',
  seen = new Set<unknown>(),
): string | null => {
  if (value === null || typeof value !== 'object' || seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const nested = forbiddenGatewayCarrierPath(value[i], `${path}[${i}]`, seen);
      if (nested) return nested;
    }
    return null;
  }
  for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
    if (isGatewayForbiddenArgKey(key)) return `${path}.${key}`;
    const nested = forbiddenGatewayCarrierPath(nestedValue, `${path}.${key}`, seen);
    if (nested) return nested;
  }
  return null;
};

const validateGatewaySchemaValue = (
  schema: unknown,
  value: unknown,
  path: string,
): string | null => {
  const record = asSchemaRecord(schema);
  if (!record) return `${path} has an invalid argument schema`;
  if (Array.isArray(record.enum) && !record.enum.some((candidate) => Object.is(candidate, value))) {
    return `${path} must be one of the declared enum values`;
  }
  switch (record.type) {
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      return dateFormatIssue(record.format, value, path);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `${path} must be a finite number`;
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value)
        ? null
        : `${path} must be an integer`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} must be a boolean`;
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be an array`;
      if (record.items === undefined) return null;
      for (let i = 0; i < value.length; i += 1) {
        const issue = validateGatewaySchemaValue(record.items, value[i], `${path}[${i}]`);
        if (issue) return issue;
      }
      return null;
    }
    case 'object': {
      const object = asSchemaRecord(value);
      if (!object) return `${path} must be an object`;
      const properties = asSchemaRecord(record.properties) ?? {};
      const required = Array.isArray(record.required) ? record.required : [];
      for (const key of required) {
        if (typeof key === 'string' && !Object.prototype.hasOwnProperty.call(object, key)) {
          return `${path}.${key} is required`;
        }
      }
      for (const [key, child] of Object.entries(object)) {
        const childSchema = properties[key];
        if (childSchema === undefined) {
          if (record.additionalProperties === false) {
            return `${path}.${key} is not a declared argument`;
          }
          continue;
        }
        const issue = validateGatewaySchemaValue(childSchema, child, `${path}.${key}`);
        if (issue) return issue;
      }
      return null;
    }
    default:
      return `${path} uses an unsupported argument schema type`;
  }
};

const validateLlmGatewayToolArguments = (
  schema: unknown,
  value: unknown,
): { readonly ok: true } | { readonly ok: false; readonly detail: string } => {
  const closed = closedLlmGatewayArgSchema(schema);
  if (!closed) {
    return { ok: false, detail: 'llm_gateway tool schema is not a safe closed object schema' };
  }
  const carrier = forbiddenGatewayCarrierPath(value);
  if (carrier) {
    return {
      ok: false,
      detail: `${carrier} is a server-owned vault, context, or credential carrier`,
    };
  }
  const issue = validateGatewaySchemaValue(closed, value, 'args');
  return issue ? { ok: false, detail: issue } : { ok: true };
};

/** D-196 — the contract-safe subset of the shared chat registry. Tier 2
 * entries are pinned installed recipes whose dispatch path threads the
 * contracted source + fresh snapshot through `handleExecute`. Their argument
 * schema must also be projectable as a closed object with no server-owned
 * vault/context/credential carriers. */
export const isLlmGatewayContractSafeToolEntry = (entry: ToolEntry): boolean =>
  entry.tier === 2 && closedLlmGatewayArgSchema(entry.arg_schema) !== null;

/** D-337 follow-up 25 — a gateway call still waiting, as its model reads it: the gateway's own
 *  words in place of the owner's (`LlmGatewayTurnInput.held_message`), and no word of where else
 *  the owner can answer it (`approval_elsewhere`), which is the owner's business, not the user's. */
const withGatewayHeldMessage = (
  result: Extract<ChatDispatchResult, { ok: true }>,
  message: string,
): ChatDispatchResult => {
  const held = result.result;
  if (held === null || typeof held !== 'object' || Array.isArray(held)) return result;
  const { approval_elsewhere: _elsewhere, ...rest } = held as Record<string, unknown>;
  return { ...result, result: { ...rest, message } };
};

/** Lever-2 — the catalog delivery mode enum moved to `@recued/contracts`
 *  (`packages/contracts/src/chat.ts`) so `packages/llm` (the `LLMConfig` that
 *  persists per-source modes) and the webclient AI/Models page can reference
 *  it. Re-exported here so existing server importers (`chat-tools-search.ts`,
 *  `chat-turn-executor.ts`) resolve it unchanged. The server-only
 *  `ChatCatalogProjectionConfig` (with the index desc-cap) stays local. */
export type { ChatCatalogDeliveryMode };

/** Lever-2 — does this delivery mode THIN the catalog, and therefore inject
 *  the `tools.search` recall meta-tool AND emit its system-prompt guidance?
 *  True for every non-`full` mode (`index` leans Tier-2, `lean-core` drops
 *  it). The `tools.search` presentation gate (`buildChatMainTurnTools`) and the
 *  guidance composer (`chat-turn-executor.ts:composeChatMainTurnSystemPrompt`)
 *  MUST agree on this set: guidance that says "call tools.search" while the
 *  tool is absent would point the model at a tool it can't see, and a thinned
 *  catalog with no guidance would strand the model with recipes it can't
 *  discover. One predicate, both sites. */
export const catalogModeUsesToolsSearch = (mode: ChatCatalogDeliveryMode): boolean =>
  mode !== 'full';

/** Lever-2 per-slot — the smart auto-default catalog mode per LLM source
 *  (canonical definition in `@recued/contracts` so the webclient's "Automatic"
 *  hint reads the SAME map the resolver does). Applied when `opts.smartDefaults`
 *  is on (the wire defaults it ON as of 2026-07-03 — the "proven-safe" gate
 *  cleared; `RECUED_CHAT_CATALOG_SMART_DEFAULTS=0` opts out) and the turn's
 *  source is known; otherwise the resolver falls to the env-global mode /
 *  `full`. Re-exported for existing importers. */
export { CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE };

/** Lever-2 per-slot — resolve the catalog mode for a turn's LLM source.
 *  Precedence: explicit user per-source override → smart default (only for a
 *  KNOWN source, only when `smartDefaults` on) → env-global fallback → `'full'`.
 *  An undefined/unpinned source deliberately SKIPS the smart default (we can't
 *  predict at catalog-build time whether the matcher lands on a cache-harvesting
 *  BYOK slot or the pool, so the conservative choice never thins an
 *  unpredictable turn). Pure + exported for unit tests. */
export const resolveCatalogModeForSource = (
  source: ChatModelSourceId | undefined,
  perSource: Partial<Record<ChatModelSourceId, ChatCatalogDeliveryMode>> | undefined,
  opts: { smartDefaults: boolean; envGlobalMode?: ChatCatalogDeliveryMode },
): ChatCatalogDeliveryMode => {
  if (source !== undefined) {
    const override = perSource?.[source];
    if (override !== undefined) return override;
    if (opts.smartDefaults) return CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE[source];
  }
  return opts.envGlobalMode ?? 'full';
};

/** Lever-2 per-slot — true iff ANY of the given modes thins (so the wire's
 *  `tools.search` wrapper is enabled). The wrapper is applied ONCE at
 *  construction and cannot be per-turn; enabling it whenever any source could
 *  thin makes `tools.search` DISPATCHABLE on the chat path (a read-only,
 *  chat-only superset), while `buildChatMainTurnTools` drops it from
 *  PRESENTATION on `full` turns — so a full turn stays byte-identical and a
 *  live full→index override never yields a leaned catalog with an
 *  un-dispatchable tool. */
export const anyCatalogModeUsesToolsSearch = (
  modes: Iterable<ChatCatalogDeliveryMode>,
): boolean => {
  for (const mode of modes) if (catalogModeUsesToolsSearch(mode)) return true;
  return false;
};

/** Lever-2 per-slot — normalize the turn's routing (resolved LAYER + source_id)
 *  to the catalog source, MIRRORING the executor's slot-pin logic
 *  (`chat-turn-executor.ts`: `pinSlot = forceLayer === 'byok' && source_id ∈
 *  {slot_1,slot_2}`). A turn only routes to a BYOK slot when the resolved layer
 *  is `byok` AND the source_id is a slot; a `free_pool` layer routes to the pool
 *  regardless of a stale session slot pin, and a `byok` layer with a non-slot
 *  source_id routes byok-UNPINNED. Keying the catalog mode off a raw session
 *  `source_id` that DISAGREES with the turn's layer would thin (or fail to thin)
 *  the WRONG model — e.g. session `free_pool` + a `{current:'byok'}` override:
 *  the LLM routes BYOK unpinned but the raw source_id `free_pool` would thin to
 *  index. So: `free_pool` layer → `'free_pool'`; `byok` layer + slot → that
 *  slot; otherwise `undefined` (conservative → env/full, matching the
 *  unpredictable-source rule). */
export const resolveCatalogSource = (
  layer: ChatModelRoutingLayer | undefined,
  sourceId: ChatModelSourceId | undefined,
): ChatModelSourceId | undefined => {
  if (layer === 'free_pool') return 'free_pool';
  if (layer === 'byok' && (sourceId === 'slot_1' || sourceId === 'slot_2')) return sourceId;
  return undefined;
};

/** Lever-2 (2026-07-02) — the catalog projection knob. Read ONCE at
 *  orchestrator construction (never per-turn), so the projection it drives
 *  stays turn-invariant and safe inside the D-164 cacheable prefix. */
export interface ChatCatalogProjectionConfig {
  readonly mode: ChatCatalogDeliveryMode;
  /** Index mode only — cap Tier-2 descriptions at this many characters
   *  (word-safe, ellipsized). Undefined = full description. A fixed config
   *  value (turn-invariant → prefix-safe). The bench lane A/Bs full vs the
   *  ~120-char variant; this is the knob it toggles. */
  readonly indexDescriptionMaxChars?: number;
}

/** The default projection: the launch baseline (full arg_schema per
 *  entry). Callers that pass no `catalogProjection` dep get this. */
export const DEFAULT_CHAT_CATALOG_PROJECTION: ChatCatalogProjectionConfig = {
  mode: 'full',
};

/** Lever-2 — parse the prototype catalog-delivery knob from a process-env
 *  snapshot. `RECUED_CHAT_CATALOG_MODE=index` turns on the thin-index
 *  projection; `=lean-core` turns on the v2 core-only projection (drops the
 *  Tier-2 listing entirely); anything else (incl. absent) is the `'full'`
 *  baseline. `RECUED_CHAT_CATALOG_INDEX_DESC_MAX=<positive int>` (index mode
 *  ONLY — lean-core has no Tier-2 descriptions to cap) caps Tier-2
 *  descriptions; absent / non-positive / non-integer / unparseable → full
 *  descriptions. Parsed with `Number` (not `parseInt`), so malformed values
 *  like `12.5` / `12abc` / `1e309` are rejected whole rather than silently
 *  truncated to a partial cap. Pure over the passed snapshot so the wire file
 *  stays thin and the parse is unit-testable. */
export const parseChatCatalogProjectionEnv = (
  env: Record<string, string | undefined>,
): ChatCatalogProjectionConfig => {
  const mode = env.RECUED_CHAT_CATALOG_MODE;
  // lean-core drops Tier-2 wholesale → the desc cap is meaningless, ignored.
  if (mode === 'lean-core') return { mode: 'lean-core' };
  if (mode !== 'index') return DEFAULT_CHAT_CATALOG_PROJECTION;
  const rawMax = env.RECUED_CHAT_CATALOG_INDEX_DESC_MAX;
  const parsed = rawMax !== undefined ? Number(rawMax) : Number.NaN;
  return Number.isInteger(parsed) && parsed > 0
    ? { mode: 'index', indexDescriptionMaxChars: parsed }
    : { mode: 'index' };
};

/** Lever-2 per-slot — resolve the full per-turn projection for a turn's LLM
 *  source: the mode via {@link resolveCatalogModeForSource}, wrapped into a
 *  `ChatCatalogProjectionConfig` with the index desc-cap attached only for
 *  `index` (lean-core drops Tier-2 wholesale, full carries schemas — neither
 *  has descriptions to cap). The wire binds this as `catalogProjectionForSource`
 *  so the orchestrator resolves the projection per turn from the turn's fixed
 *  source (turn-invariant → D-164 prefix-safe). Pure + exported for tests. */
export const resolveCatalogProjectionForSource = (
  source: ChatModelSourceId | undefined,
  perSource: Partial<Record<ChatModelSourceId, ChatCatalogDeliveryMode>> | undefined,
  opts: {
    smartDefaults: boolean;
    envGlobalMode?: ChatCatalogDeliveryMode;
    indexDescriptionMaxChars?: number;
  },
): ChatCatalogProjectionConfig => {
  const mode = resolveCatalogModeForSource(source, perSource, opts);
  return mode === 'index' && opts.indexDescriptionMaxChars !== undefined
    ? { mode, indexDescriptionMaxChars: opts.indexDescriptionMaxChars }
    : { mode };
};

/** Lever-2 — word-safe truncation for the index-mode Tier-2 description.
 *  Caps at `maxChars`; if the cut lands mid-word it backs up to the last
 *  space (unless that would discard more than ~40% of the budget — then it
 *  hard-cuts a single long token), then appends a one-char ellipsis. A
 *  trailing lone high-surrogate (a non-BMP char split by the cut) is
 *  dropped so the prompt never carries a broken code point. Deterministic
 *  → safe inside the turn-invariant cacheable prefix. */
export const truncateForIndex = (text: string, maxChars: number): string => {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const hard = text.slice(0, maxChars);
  const lastSpace = hard.lastIndexOf(' ');
  let cut = lastSpace >= Math.floor(maxChars * 0.6) ? hard.slice(0, lastSpace) : hard;
  // Drop a dangling high-surrogate left by slicing through a surrogate pair.
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
};

/** Lever-2 — the index-mode Tier-2 projection: slug + (optionally
 *  truncated) description, NO `args_schema`. Empty descriptions stay
 *  omitted (matches full mode). */
const leanTier2Tool = (
  entry: ToolEntry,
  descriptionMaxChars: number | undefined,
): ChatMainTurnTool => {
  if (!entry.description) return { recipe_slug: entry.name };
  const description =
    descriptionMaxChars !== undefined
      ? truncateForIndex(entry.description, descriptionMaxChars)
      : entry.description;
  return { recipe_slug: entry.name, description };
};

/** D-164 P6.3 — pure projection of a catalog union to the AI-facing
 *  `available_tools` list. Tier-2 membership is decided BEFORE this, by the
 *  turn's grant (D-247 — `tier2OwnerCatalog` / `tier2GrantFilter` in
 *  `buildCatalog`); the per-kind scope that also gated it here is retired
 *  (D-137 W2.2, 2026-10-04). Granted Tier 1 entries keep their full schemas. Self vs
 *  peer-target catalogs flow through the same projection; peer catalogs
 *  surface every entry as
 *  Tier 3 from Mary's side per § A.1.1 (the peer-side projection has
 *  already classified internally).
 *
 *  Intent-driven topic narrowing + per-tier capacity caps + recently-
 *  used tie-break logic are NOT carried over at P6.3 — the prompt-cache
 *  catalog substrate (D-164 P3) is the salvage path for those
 *  semantics. */
const buildChatMainTurnTools = (
  catalog: ReadonlyArray<ToolEntry>,
  disabledTier3Names: ReadonlySet<string>,
  projection: ChatCatalogProjectionConfig,
): ReadonlyArray<ChatMainTurnTool> => {
  const out: ChatMainTurnTool[] = [];
  for (const entry of catalog) {
    if (entry.tier === 3 && disabledTier3Names.has(entry.name)) continue;
    // Lever-2 per-slot — the tools.search wrapper is enabled construction-wide
    // (enable-if-ANY-source-thins, since per-source modes are live), so it
    // appears in the registry on every chat turn. On a `full` turn present
    // nothing extra: drop it so the full-mode prefix stays BYTE-IDENTICAL to the
    // pre-lever-2 baseline. Thinning turns (index / lean-core) keep it — it's
    // their recall / discovery path — and its dispatch stays available in both.
    if (projection.mode === 'full' && entry.name === TOOLS_SEARCH_TOOL_NAME) continue;
    // Lever-2 lean-core (v2) mode DROPS every Tier-2 recipe entry — the
    // catalog carries only the granted core tools (Tier-1) + MCP peer
    // tools (Tier-3). Recipes are discovered on demand via `tools.search`,
    // whose recall corpus is the full exposed Tier-2 set (`inner.listByTier(2)`
    // in the wire wrapper) independent of THIS projection, so dropping them
    // here loses no discoverability — only the turn-invariant prefix cost.
    if (projection.mode === 'lean-core' && entry.tier === 2) continue;
    // Lever-2 index mode leans ONLY Tier-2 recipe entries: Tier-1 (kernel
    // lean-core) and Tier-3 (MCP peer) stay full because `tools.search`'s
    // recall pool is the Tier-2 set — a leaned Tier-1/Tier-3 entry could
    // never be re-expanded to recover its arg_schema.
    if (projection.mode === 'index' && entry.tier === 2) {
      out.push(leanTier2Tool(entry, projection.indexDescriptionMaxChars));
      continue;
    }
    out.push({
      recipe_slug: entry.name,
      args_schema: entry.arg_schema,
      ...(entry.description ? { description: entry.description } : {}),
    });
  }
  return out;
};

const FRAMEWORK_PROMPT_SOURCE = 'framework';

const buildChatContentPromptParts = (input: {
  readonly user_message: string;
  readonly chat_tail: ReadonlyArray<ChatTailMessage>;
}): readonly ContentPromptPart[] => [
  ...input.chat_tail.map((message) => ({
    source: FRAMEWORK_PROMPT_SOURCE,
    role: 'content' as const,
    content_kind: 'chat_tail' as const,
    speaker: message.role,
    text: message.content,
    ...(message.turn !== undefined ? { turn: message.turn } : {}),
  })),
  {
    source: FRAMEWORK_PROMPT_SOURCE,
    role: 'content',
    content_kind: 'user_message',
    speaker: 'user',
    text: input.user_message,
  },
];

const assembleChatPromptContent = (
  parts: readonly ContentPromptPart[],
): RunChatTurnPromptContent => {
  const chat_tail: ChatTailMessage[] = [];
  let user_message = '';
  for (const part of parts) {
    if (part.content_kind === 'user_message') {
      user_message = part.text;
      continue;
    }
    const role = part.speaker;
    if (role !== 'user' && role !== 'assistant') continue;
    chat_tail.push({
      role,
      content: part.text,
      ...(part.turn !== undefined ? { turn: part.turn } : {}),
    });
  }
  return { chat_tail, user_message };
};

/** D-137 P4 § A.7 — pure helper: split a `connection.mcp.<name>` picker
 *  target into its bare peer name. Returns `null` for the `'self'`
 *  sentinel + for any malformed string (the rpc layer's
 *  `ensureValidPickerTarget` upstream already rejects malformed targets;
 *  this defensive guard keeps the orchestrator reachable even on a test
 *  harness path that bypasses validation). Module-level (D-160 A.8 step 4)
 *  so the `buildCatalog` projection and the per-turn `dispatch_peer_name`
 *  derivation share one definition. Pure; no closure state. */

/** D-164 P6.3 — what the bound executor returns: the raw parsed body
 *  from `executeLLM` + an optional `TokenUsageReport` captured via the
 *  `onTokenUsage` callback the composer wires around the executor. */
export interface ChatAiCallResult {
  readonly body: unknown;
  readonly usage?: TokenUsageReport;
  /** The successful call's destination, observed during execution. */
  readonly egress_model?: {
    provider: string;
    model_id: string;
    answered_model_id?: string;
  };
  /** Provider-normalized stop reason. The gateway uses `length` to preserve a
   * truthful output-limit completion even when structured JSON was truncated. */
  readonly finish_reason?: LLMFinishReason;
}

interface CapturedChatModelInput {
  prompt: string;
  ts: number;
  model?: ChatAiCallResult['egress_model'];
}

/** D-164 P6.3 — the orchestrator's direct AI handle. The chat
 *  composer in `wire-chat-orchestrator.ts` pre-binds `executeLLM` (from
 *  `@recued/llm`) with `LLMConfig` / `AdapterRegistry` / `QuotaTracker`
 *  / `tabProbe` + token-usage capture. Per D-164 P6.0 (b) the orchestrator
 *  owns inline AI-packet composition + calls this closure directly — no
 *  framework seam. D-164 P4 (prompt-cache) registers a `before-turn` hook
 *  that may short-circuit AI dispatch entirely. */
/** Per-call knobs for a chat AI call.
 *
 *  ⚠ `timeout_ms` IS AN OPT-IN, AND THE DEFAULT STAYS NONE. `@recued/llm`'s
 *  timeout policy installs no timer unless a caller asks for one, because
 *  aborting mid-stream does not un-bill the tokens the provider already
 *  generated — on the MAIN turn that would burn the user's money AND lose the
 *  answer they asked for. Only a caller whose result is genuinely optional
 *  should pass this. See `packages/llm/src/timeout.ts`. */
export interface ChatAiCallOptions {
  /** Host-stamped origin for the provider's contribution to the owner's daily budget. */
  readonly budget_kind?: 'chat' | 'scheduled_prompt';
  /** Host-only selection made in the scheduled prompt editor. */
  readonly account_pool?: true;
  /** Host-selected browser-control phase; never serialized into evidence or tool arguments. */
  readonly browser_action_mode?: boolean;
  /** Per-call timeout, forwarded to `executeLLM`'s `timeout_ms` dep. */
  readonly timeout_ms?: number;
  /** Host-only authority recheck after privacy preparation, immediately before
   * the private background call reaches its provider. Never serialized. */
  readonly before_provider_call?: () => void;
  /** D-343 — the caller's cancel, forwarded to `executeLLM`: a newer turn took the brief over. */
  readonly signal?: AbortSignal;
  /** D-342 §70 — the call waits for its answer however long: no header or body timeout of Node's fetch
   *  (`chat-model-call-watch.ts`, which stops it instead when someone waits on it). */
  readonly unbounded_wait?: true;
}

export type ExecuteChatAiCall = (
  manifest: IngredientManifest,
  input: Record<string, unknown>,
  opts?: ChatAiCallOptions,
) => Promise<ChatAiCallResult>;

/** Minimal broadcast surface the orchestrator needs from the D-121
 *  event bus. Narrowed to a single `emit(event)` so harness tests can
 *  pass a synthetic in-memory bus without spinning the whole D-121
 *  fan-out apparatus. */
export interface ChatBroadcastEmitter {
  emit(event: BroadcastChatEvent): void;
}

/** D-172 A.9 / D-262 — the read + transcribe capability a voice-only turn needs.
 *
 *  ⚠ Named for the CAPABILITY, not the caller: both the messenger turn and the
 *  owner's own chat turn resolve a voice note through it. The dep FIELD matches
 *  (`voiceTranscription`) as of 2026-09-06 — it was `messengerVoiceTranscription`
 *  for one release, which named the FIRST CALLER rather than the thing, and read
 *  as "the webclient must have its own" to anyone scanning the deps. */
export interface VoiceTranscriptionDeps {
  getFileReadDeps?: () => FileReadDeps | undefined;
  readFile?: (
    record_id: string,
  ) => Promise<Pick<FileReadResponse, 'bytes_b64' | 'mime_type' | 'filename'>>;
  transcribeDeps: TranscribeDeps;
}

/** The closed-list chat event payloads (per `ChatBroadcastEventKind`
 *  in contracts) WITHOUT the bus-assigned `cursor` field. The bus
 *  stamps a monotonic cursor on its way out, so the orchestrator
 *  emits cursor-less variants. */
export type BroadcastChatEvent = Extract<ServerEvent, { kind: ChatBroadcastEventKind }> extends infer T
  ? T extends { cursor: number }
    ? Omit<T, 'cursor'>
    : never
  : never;

/** Bridge from `EventBus` (which stamps cursors itself) to the
 *  orchestrator's narrow emitter — drop in the bus's `emit` so the
 *  cursor field comes for free. Production wires through this; tests
 *  capture into an array. */
export const broadcastEmitterFromBus = (bus: EventBus): ChatBroadcastEmitter => ({
  emit: (event) => {
    bus.emit(event as Parameters<EventBus['emit']>[0]);
  },
});

/** D-405 slice 1 — how long a setup hint may take before the turn goes on without it. */
const SETUP_HINT_BUDGET_MS = 1_500;
/** D-405 slice 1 — how far back an earlier answer's step means none now (ruling P3): the window every
 *  place that makes a hint reads (`next-steps/carried-hints.ts`). */
const SETUP_HINT_HISTORY_MESSAGES = HINT_HISTORY_MESSAGES;
/** A setup hint, or null once the budget is spent. */
const setupHintWithin = async <Hint,>(hint: Promise<Hint | null>, ms: number): Promise<Hint | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([hint, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

export interface ChatOrchestratorDeps {
  checkMessage?: import('./chat-message-gaps.js').ChatMessageCheck;
  automationRequests?: () => import('./ai-automation/automation-requests.js').AutomationRequests | undefined;
  readChatProcedure?: ReadChatProcedure;
  /** Saved Mail links available to the owner's own Chat. */
  resolveLinkedMailThreads?: ResolveLinkedMailThreads;
  /** D-408 — a mailbox's current enrollment, carried by a reply draft proposed in any Chat. */
  mailboxIncarnation?: MailboxIncarnation;
  /** Optional, host-registered read of exact operation receipts. No permission or assignment verdict. */
  resolveActionOutcomes?: ResolveActionOutcomes;
  /** Current canonical attachment membership; no authority to read its bytes. */
  currentAssetAttachment?: CurrentAssetAttachment;
  /** Authorized local version probe; returns no new source values to Chat. */
  revalidateAssetRead?: (id: string, version: string, ctx: ChatDispatchContext) => Promise<boolean>;
  /** Exact scoped native version check; returns no source values to Chat. */
  revalidateProjectionRead?: (source: Extract<ChatSourceCitation, { kind: 'asset_projection' }>, ctx: ChatDispatchContext) => Promise<boolean>;
  /** Per-pair chat session/message store. */
  chatStore: ChatStore;
  /** An installed recipe's name, by the name Chat calls it (`<publisher>/<recipe_id>`, or the bare
   *  id): a call that runs one names it on its line (`ChatToolCall.recipe_name`). Absent ⇒ the line
   *  keeps the tool's name, as before. */
  recipeTitle?: (recipe_ref: string) => string | undefined;
  /** 2026-12-16 (D-342 §81) — a work call's record as its title names it (`buildChatToolRegistryInputs`' `titleLabels`). */
  titleLabels?: (tool: string, args: unknown) => ApprovalValueLabels | undefined;
  /** D-402 slice A4 — whether an installed recipe acts in a web page: a call of the owner's chat
   *  that ran one is marked (`ChatToolCall.browser`), so its answer offers "Make a recipe". */
  recipeActsInBrowser?: (recipe_ref: string) => boolean;
  /** 2026-12-24 — whether a recipe only reads, by its name or as a call carries it: a call of one that failed changed
   *  nothing, and is marked so (`only_read`). Absent ⇒ no recipe is. */
  recipeOnlyReads?: (recipe: string | object) => Promise<boolean>;
  /** D-269 step 1 — the server's own resolved IANA zone for the `current_date`
   *  anchor, used only when the calling surface supplied none (Slack, Telegram,
   *  anything sweep-initiated). A thunk because `follows_host` re-reads the host
   *  clock — a laptop that flew overnight anchors where it woke. Absent (db-less
   *  harness) ⇒ the pre-D-269 host reading. */
  serverTimeZone?: () => string | undefined;
  /** D-172 P2 — resolve attached `data.file` ids to their CURRENT filenames for
   *  the chat tail's attachment marker. Optional: absent (dbless / partial
   *  harness) means the marker is simply omitted, which is the correct
   *  degradation — a marker naming files it could not resolve would be the
   *  shape-without-values case the bench measured at ~5.5x fabrication odds. */
  resolveFileNames?: ChatFileNameResolver;
  /** D-417 (F3) — how each stored file came (`DataFileHotFields.origin`), by its id: which of a message's files a turn
   *  looks up before its first round (`pickedFileReads`). Absent: none is. */
  resolveFileOrigins?: (file_ids: readonly string[]) => ReadonlyMap<string, string>;
  /** The input-token ceiling to compose this turn under, or `undefined` for
   *  today's unbudgeted behaviour.
   *
   *  ⛔ INJECTED RATHER THAN COMPUTED HERE, because the answer depends on the
   *  LLM config and on what the endpoints have been observed to refuse — and
   *  `packages/llm` owns both. The orchestrator only knows the routing INTENT
   *  (layer / hint / source id), which is what it passes.
   *
   *  ⚠ Absent, or returning `undefined`, leaves `promptFits` vacuously true and
   *  every trim inert — the behaviour every install has today, because
   *  `slot.context_window_tokens` is owner-typed and almost never set. */
  resolveInputTokenBudget?: (route: {
    readonly account_pool?: true;
    readonly layer: ChatModelRoutingLayer;
    readonly hint?: ChatModelHint;
    readonly source_id?: ChatModelSourceId;
  }) => number | undefined;
  /** 2026-12-21 (the owner: "do step 1") — the budget a fold's own call is held to, for the same route
   *  (`resolveChatBriefTokenBudget`): the window counted at the lowest ratio, with no floor. Absent, a fold's capacity
   *  comes from the input budget, as before. */
  resolveBriefTokenBudget?: (route: {
    readonly account_pool?: true;
    readonly layer: ChatModelRoutingLayer;
    readonly hint?: ChatModelHint;
    readonly source_id?: ChatModelSourceId;
  }) => number | undefined;
  /** D-177 N.11 rule 5 (5.d hot-path) — the per-session forwarded-sender
   *  candidate index. The orchestrator RECORDS into it right after
   *  durably persisting a CHAT user turn (`contributor: 'user'`);
   *  messenger turns are deliberately not recorded until messenger's
   *  stamping audit (5.f). The gateway reads it via the slice-D seam.
   *  Optional — absent means scoped grants simply never match. */
  forwardedSenderIndex?: SessionForwardedSenderIndex;
  /** D-348 — the evidence chains are learned from: each request of the owner's chats and the
   *  calls it held. Read per turn (the store is composed with the storage). Absent ⇒ nothing is
   *  learned, the behaviour before. */
  chainEvidence?: () => import('./storage/chain-evidence-store.js').ChainEvidenceStore | undefined;
  /** D-348 slice 4 — the rules the owner accepted for a request they repeat: a chat write the
   *  turn's request has a live rule for runs without asking. Absent ⇒ none does. */
  chainRules?: () => import('./storage/chain-rule-store.js').ChainRuleStore | undefined;
  /** D-337 — told each run held in a conversation that keeps no tool-call rows (the owner's
   *  messenger and email chats), so its settlement carries that conversation on as a held call's
   *  row does in the app's chat (`watchHeldRunsIn`, which keeps only the owner's own). */
  heldRunWatches?: {
    watch(watch: {
      run_id: string; session_id: string; turn_id: string; tool_name: string;
      called_at: number; source: ExecutionSource;
    }): void;
  };
  /** D-337 ruling 4, design (a) — an LLM gateway call held for the owner's approval: what it
   *  returns once its run settles by `until`, as it would have returned had it not waited, or
   *  `undefined` when it does not (or the caller went away), and it stays held
   *  (`held-run-waiters.ts`). Absent ⇒ it returns held at once, as before. */
  settleHeldCall?: (call: {
    readonly run_id: string;
    readonly held: ChatDispatchResult;
    readonly until: number;
    readonly signal?: AbortSignal;
  }) => Promise<ChatDispatchResult | undefined>;
  /** D-177 N.11 rule 5 (5.c, slice C) — the scoped-grant parse hook's
   *  late-bound deps. Threaded into `createChatStreamMiddlewares`; absent
   *  (or resolving undefined per turn) → the hook is a faithful no-op. */
  getScopedGrantParseDeps?: () => ScopedGrantParseDeps | undefined;
  /** Pre-seed INDEX builder. Given the owner's message, returns one line naming
   *  — per distinctive term — WHICH STORES hold it (`pelham: mail.search,
   *  memory.search`). Store names ONLY: no titles, no counts, no content. The
   *  bench measured that naming the stores IS the whole effect (bare stores tie
   *  titles at 9/10 on the two-referent case vs 1/10 with no index), and that
   *  describing content is actively harmful — a summary variant produced a
   *  confident `12% discount` present in NO packet and contradicting the store.
   *  Optional: absent → no line, which is the pre-index behaviour exactly.
   *
   *  ⛔ `visibleItemIds` is REQUIRED, not a convenience: the probe registers it
   *  onto its own scratch Map so the recall lane excludes rows already in the
   *  prompt (D-213). Passing `[]` from a surface that HAS a tail re-admits every
   *  self-match and the index names `recall.search` for every word just typed. */
  buildIndexContext?: (
    userMessage: string,
    ctx: ChatDispatchContext,
    visibleItemIds: readonly string[],
  ) => Promise<string | undefined>;
  /** D-405 slice 1 — a setup hint from the owner's message itself (`next-steps/prompt-steps.ts`): the
   *  step joins the answer's row, and the model reads one line of it. Absent ⇒ none: D-404's steps come
   *  from the turn's own calls only, as before. */
  buildSetupHint?: (message: string, ctx: ChatDispatchContext) => Promise<PromptSetupStep | null>;
  /** D-405 slice 6 — the step for the first of these features the turn's own searches found none of the
   *  owner's in (`next-steps/searched-features.ts`): null when one is connected, the owner set it aside,
   *  or their switches keep it quiet. A row only; the model read the search. Absent ⇒ none. */
  buildSearchedFeatureHint?: (features: readonly ChatSetupFeature[], ctx: ChatDispatchContext) => Promise<SearchedFeatureStep | null>;
  /** D-259 §7.4.2 — bounded declaration-only state for work already live in
   * this turn's own channel session. It is dynamic tail context, never a tool
   * catalog or queue-management capability. */
  buildInFlightContext?: (source: ExecutionSource, telling?: ReadonlySet<string>) => string | undefined;
  /** D-337 §7.10 — the calls of this conversation no model was told of: their continuation's model
   *  did not answer. The turn opens holding them, and they are told once its model answers
   *  (`createCarriedHeldResults`). Absent ⇒ none are carried. */
  carriedHeldResults?: (session_id: string) => Promise<import('./chat-held-results.js').CarriedHeldResults | undefined>;
  /** D-335 slice X — whether a Browser Bridge is connected now, which lists the Browser Toolkit's
   *  main tools in full (`BROWSER_TOOLKIT_LISTED`). Absent ⇒ none is listed. */
  browserBridgeConnected?: () => boolean;
  /** D-335 slice AK — of the addresses a request names, those its turn reads before the first round
   *  without asking the owner (`readableNamedPages`). Absent ⇒ none is read. */
  namedPagesReadable?: (session_id: string, addresses: readonly string[]) => Promise<readonly string[]>;
  /** D-213 pointer arm. Bound at the composition root (it needs the chat store
   *  AND the contract definition store); absent everywhere it is not wired, so
   *  the control arm is the natural default. */
  buildPriorToolPointers?: (
    source: ExecutionSource,
    session_id: string,
    turn_id: string | undefined,
  ) => Promise<ChatPriorToolPointers | undefined>;
  /** D-214 §4.2 — late-bound durable root-request/span anchor deps. */
  getSpanAnchorDeps?: () => SpanAnchorDeps | undefined;
  /** D-214 §10.1/§10.4 — optional experiment-gated request augmentation. */
  getExecutionCaseAugmentationDeps?:
    () => RequestAugmentationDeps | undefined;
  /** D-219 — the ordinary-path shape-only precedent surface. Composed only when
   *  the two dep above/below are NOT: an experiment's control arm that received
   *  precedent from a second source is not a control arm. */
  getExecutionCasePrecedentDeps?:
    () => ExecutionCasePrecedentDeps | undefined;
  /** D-214 §4.3 — report closure and strong-signal finalization. */
  getExecutionCaseLifecycle?:
    () => ExecutionCaseLifecycle | undefined;
  /** D-219 slice 9c — the owner-facing offer's lifecycle (raise after the turn
   *  that earned it, retire at the owner's next request). Late-bound: the
   *  notification block it needs is composed after the chat substrate. */
  getExecutionCaseOfferLifecycle?:
    () => ExecutionCaseOfferLifecycle | undefined;
  /** D-214 §10.2 — optional pre-dispatch experiment service. */
  getExecutionCaseProposalCritic?:
    () => ExecutionCaseProposalCritic | undefined;
  /** Tool-dispatch surface (Tier 1+2+3 via direct function call). */
  registry: InternalToolRegistry;
  /** D-228 slice 3 — which of a connection's upstream MCP tools a governed pack
   *  op already reaches. The Tier-3 entries for those stand down, so one tool
   *  stops being reachable through two surfaces with two different gates.
   *
   *  ⛔ Absent ⇒ NO suppression, and that direction is chosen: a host with no
   *  binding store keeps the Tier-3 surface exactly as it was. The failure of a
   *  missing coverage lookup must be "the old surface is still there", never
   *  "the tool is reachable by nothing". */
  connectionMcpPackCoverage?: (connection_name: string) => ReadonlySet<string> | undefined;
  /** D-225 § 9.8.1 — the raw catalog-op source, DERIVED from the turn's
   *  contract. Optional: absent ⇒ no raw ops, which is the behaviour before
   *  § 9.5.1 and keeps every partial harness working. */
  rawOpSource?: (source?: ExecutionSource) => ReadonlyArray<{
    name: string;
    tier: 2;
    description: string;
    arg_schema: unknown;
    topic_tags: readonly string[];
    classification: 'read' | 'write' | 'unknown';
    concurrency_safe: boolean;
  }>;
  /** The Tier-1 grant check shared with dispatch, evaluated for the turn's source. */
  tier1GrantFilter?: (toolName: string, source?: ExecutionSource) => boolean;
  /** D-247 D9 — is a Tier-2 recipe REACHABLE for this turn's source? Kept beside
   *  the registry for the same reason `rawOpSource` is: recipe visibility became
   *  contract-derived when D-247 gave it a grant kind.
   *
   *  ⚠ Absent ⇒ unfiltered, which is today's behaviour and keeps every partial
   *  harness working. The FILTER decides fail-closed on an absent source, not
   *  this optionality. */
  tier2GrantFilter?: (source?: ExecutionSource) => (toolName: string) => boolean;
  /** D-247 D9 — refuse the owner catalog to a non-owner-governed source. The
   *  fail-CLOSED sibling of `tier2GrantFilter`, which deliberately returns
   *  `() => true` for a door. See `createChatOwnerCatalogGuard`. */
  ownerCatalogGuard?: (source?: ExecutionSource) => void;
  /** D-247 D8 — the OWNER's Tier-2 catalog, projected WITHOUT the `chat_exposed`
   *  filter and narrowed by the `recipe.*` grant instead.
   *
   *  ⛔ Returns `null` for anything not owner-governed, which leaves the
   *  registry's own filtered entries in place. Without this the grant could only
   *  narrow what `chat_exposed` already allowed, and an owner who granted a
   *  hidden recipe would get nothing — the flag would still be the gate. */
  tier2OwnerCatalog?: (source?: ExecutionSource) => ReadonlyArray<ToolEntry> | null;
  /** D-225 § 9.5.1 — dispatch for a raw catalog op emitted by
   *  `rawOpSource`. Kept beside (rather than inside) the ordinary registry
   *  because raw visibility is derived from the turn's contract. The raw
   *  dispatcher owns contract/catalog approval; the outer chat-plan gate must
   *  not add a second approval. */
  rawOpDispatch?: (
    toolName: string,
    args: unknown,
    ctx: ChatDispatchContext,
    /** D-419 slice 3 — for a goal's own turn: its goal keeps what it asks before its owner is asked (§5.11). */
    options?: { readonly askFirst?: import('./raw-op-dispatch.js').RawOpAskFirst },
  ) => Promise<ChatDispatchResult>;
  /** Lever-2 (2026-07-02) — catalog delivery mode + index-desc cap. Absent
   *  → `DEFAULT_CHAT_CATALOG_PROJECTION` (`{ mode: 'full' }`, the launch
   *  baseline: full arg_schema per entry in the cacheable prefix).
   *  Turn-invariant by construction (resolved once at orchestrator build,
   *  never per-turn) so it stays safe inside the D-164 cacheable prefix.
   *  The server wires it from `RECUED_CHAT_CATALOG_MODE` via
   *  `parseChatCatalogProjectionEnv` for the prototype; per-layer default
   *  wiring (free pool on / BYOK off) follows the bench A/B. */
  catalogProjection?: ChatCatalogProjectionConfig;
  /** Lever-2 per-slot — resolve the catalog projection from the TURN's LLM
   *  source (`resolveModelPref` result), so each source (`free_pool` /
   *  `slot_1` / `slot_2`) gets its own mode. Called once per turn in
   *  `buildTurnDriver` from the turn-fixed source, so the projection stays
   *  turn-invariant (D-164 prefix-safe). Absent → the static
   *  `catalogProjection` (above) is used for every turn (the pre-per-slot
   *  behavior). The wire binds this from the live `LLMConfig.catalog_modes`
   *  via `resolveCatalogProjectionForSource`. */
  catalogProjectionForSource?: (
    source: ChatModelSourceId | undefined,
  ) => ChatCatalogProjectionConfig;
  /** Resolve the SURFACE's system prompt + wire role — the owner's Settings →
   *  AI/Models override when they authored one, else that surface's built-in
   *  default. Bound by the wire as a closure over the live `getLlmConfig()`
   *  (exactly like `catalogProjectionForSource` above), so a prompt saved in
   *  Settings takes effect on the NEXT turn without a server restart.
   *
   *  `systemToolsAllowed` is read only on the gateway default path (it selects
   *  the conditional posture line). Absent dep → the built-in defaults, which
   *  is what every test / harness caller gets. */
  resolveSystemPrompt?: (
    surface: LlmPromptSurface,
    options?: { readonly systemToolsAllowed?: boolean },
  ) => ResolvedLlmSystemPrompt;
  /** The channels an approval request goes to now: each one whose approval is on in Settings →
   *  Notifications. Read each turn, so a Telegram or email conversation's system prompt names its
   *  own channel as where approvals are answered only while they go there
   *  (`RunChatTurnInputs.approvals_here`). Absent, or a read that fails ⇒ the bell alone. */
  approvalChannels?: () => Promise<readonly string[]>;
  /** D-338 — whether a conversation is linked to a messenger its notices go to (Telegram, Slack,
   *  Discord), so the model is told notices it cannot see are there. Absent ⇒ never. */
  noticesHere?: (session_id: string) => boolean;
  /** D-121 broadcast bus. */
  broadcast?: ChatBroadcastEmitter;
  /** Audit log — chat lifecycle codes (`chat_session_created`,
   *  `chat_message_sent`, `chat_tool_call`). Best-effort; failures
   *  never abort the turn. */
  auditLog?: AuditLogStore;
  /** Recued server signature snapshot, used in `picker_at_send` for
   *  Self-targeted turns. P1.3 wires per-peer signatures when picker
   *  is on a `connection.mcp.<name>` target. */
  selfSignature: RecuedServerSignature;
  /** Display name for `picker_at_send.display_name` on Self turns
   *  (e.g., "Mary's server"). Defaults to `'Self'`. */
  selfDisplayName?: string;
  /** D-164 P6.3 — direct AI handle. Per P6.0 (b) the chat orchestrator
   *  owns inline AI-packet composition + calls `@recued/llm`
   *  `executeLLM` directly via this closure. The composer in
   *  `wire-chat-orchestrator.ts` pre-binds `LLMConfig` / adapters /
   *  quota / tab probe + token-usage capture. Absent → the orchestrator
   *  persists an empty-
   *  assistant message (substrate stays reachable without an AI
   *  provider). When present, executor throws + validation failures
   *  map to `engine.budget_exceeded` transparency events + an empty-
   *  assistant message body. */
  executeAiCall?: ExecuteChatAiCall;
  /** D-137 W2.3 § A.1.1 + § A.10 — Mary's per-connection MCP tool
   *  annotation provider. Read on every turn start; the orchestrator
   *  derives the `disabled_tier3_names` set for the inline
   *  `buildChatMainTurnTools` projection from the annotation snapshot.
   *  Returning `null` (no rows written yet, dbless test harness)
   *  collapses to an empty annotation list — `buildChatMainTurnTools`
   *  then sees an empty disabled set and treats Tier 3 entries (also
   *  empty without a wired source) as a no-op.
   *
   *  This is the *transparency-side* projection of Mary's per-tool
   *  classifications: the Tier 3 *catalog* is gated at the
   *  `InternalToolRegistry` factory level (the `tier3Source` option,
   *  which is plumbed alongside this provider in `bin.ts`). Both
   *  consume the same annotation snapshot but for different
   *  downstream concerns:
   *
   *    - **Registry tier3Source** — projects the catalog (only
   *      enabled + classified tools surface as `ToolEntry`).
   *    - **Orchestrator annotationProvider** — derives the disabled
   *      set so the renderer's transparency drawer can show "X
   *      Tier 3 tools were cached but not visible (Mary hasn't
   *      classified / disabled them)" without re-reading the
   *      annotation store. */
  annotationProvider?: () => ReadonlyArray<ConnectionMcpAnnotationState> | null;
  /** D-137 P3 § A.11 — plan-approval registry. The orchestrator's
   *  `dispatchTool` checks the store BEFORE invoking the registry
   *  for write tools (`requiresPlanApproval(entry)`):
   *
   *    - SAME-TURN cancelled plan → returns `plan_cancelled` without
   *      dispatching (cancel is turn-scoped; later turns re-propose).
   *    - Consumable approval for `(session, tool, args_hash)` —
   *      turn-AGNOSTIC, single-use, TTL-bounded — → consumes it
   *      (`consumed_at` stamp + `chat_plan_consumed` audit) and
   *      dispatch proceeds normally.
   *    - Otherwise → mints a proposal (or re-emits the same turn's
   *      still-proposed one), emits `chat.plan_proposed`, returns
   *      `awaiting_approval` so the main-turn loop sees the pause +
   *      surfaces an approval card to Mary.
   *
   *  Rpc handlers (`chat.plan.approve` / `chat.plan.cancel`) flip the
   *  status + emit `chat.plan_resolved`. The next main-turn re-issue
   *  of the tool call (Mary's follow-up message) consumes the
   *  approval + proceeds — the user-driven re-issue path, kept over
   *  automatic resumption so the substrate stays
   *  orchestrator-loop-oblivious (re-run over resume).
   *
   *  Omitting the dep collapses write-gating to a no-op (tests +
   *  dbless harness path); the orchestrator dispatches every tool
   *  through the registry as before. */
  planApprovalStore?: planApprovalModule.PlanApprovalStore;
  /** Experimental read-only native snapshot. Not an approval or dispatch hook. */
  readPendingApprovalRows?: (session_id: string) => Promise<PendingApprovalRows>;
  /** D-343 (the owner's day, 2026-11-14) — a work row's id in its qualified form when the row is a
   *  local one on Recued's own Source, else undefined. A task changed by its bare id read "changes data
   *  outside Recued" on its approval: a bare id does not say which Source a row is on, so the call is
   *  given the qualified id where it begins, and its approval says what is true. */
  localWorkId?: (kind: string, id: string) => string | undefined;
  /** D-343 (the owner's day audit, 2026-11-15) — a task's due date before a held change, `null` for
   *  none, `undefined` when unknown (the id names no task here), so its approval reads "before → after". */
  taskDueBefore?: (id: string) => number | null | undefined;
  readCancelledApprovalRows?: (session_id: string) => Promise<CancelledApprovalRows>;
  readCompletedHeldActionRows?: (session_id: string) => Promise<CompletedHeldActionRows>;
  /** 2026-12-11 (D-343 §10.47) — the turn whose request a continuation's chain began with (`HeldResultTurnStore.rootTurnOf`),
   *  `undefined` for a turn that is no continuation: what a continuation's records, and a plan it proposed, count under. */
  requestRootTurnOf?: (turn_id: string) => string | undefined;
  /** 2026-12-06 (D-343 §10.42) — the plans one turn proposed, with their executions: what came of the writes a turn held
   *  for the owner's yes, which the main packet says beside the message that turn acted on. */
  readTurnPlans?: (session_id: string, turn_id: string) => Promise<ReadonlyArray<import('@recued/contracts').ChatPlanRecord>>;
  /** D-329 — hold a fresh Tier-1 write proposal behind the approval ask every channel
   *  shows (`holdTier1Call`), under the `run_id` its proposal was stored with. The card then
   *  answers that ask, and approving it anywhere runs the call at once, with no re-issue.
   *  `held: false` means nothing was written: the proposal drops the link and stays the plain
   *  card, whose approval the next re-issue spends. A throw keeps the link, so a hold that may
   *  exist is never also approvable as a plain card. Absent ⇒ the plain card. */
  holdTier1Write?: (call: {
    readonly tool: string;
    readonly args: Record<string, unknown>;
    readonly plan_id: string;
    readonly run_id: string;
    /** The conversation it came from: a messenger's source names none. */
    readonly session_id: string;
    readonly execution_source: ExecutionSource;
    readonly contract_snapshot?: ContractSnapshot;
    /** How the owner knows the records it names, for its ask (`ChatPlanProposal.value_labels`). */
    readonly value_labels?: import('@recued/contracts').ApprovalValueLabels;
    /** D-336 slice G — the notes in memory a held save meets, for its ask
     *  (`ChatPlanProposal.memory_conflicts`). */
    readonly memory_conflicts?: readonly import('@recued/contracts').MemorySaveConflict[];
    /** D-336 slice N's open item — the chat whose card can change it, named on its ask. */
    readonly change_in_chat?: string;
    /** D-336 slice Q — the turn the call was asked in, which a messenger's source does not name:
     *  the hold keeps it, so the resumed call pairs with what its turn added. */
    readonly turn_id?: string;
    /** 2026-12-24 — the time zone the turn was on, which the hold keeps: the approved run is on the same clock. */
    readonly time_zone?: string;
    /** D-177 §N.15.9 (1c-b) — keep the hold's ask for its round's one approval (`deferToRound`). */
    readonly defer_ask?: (hold: import('./chat-gather.js').DeferredHold) => boolean;
    /** D-410 slice 10 — held for its time (Notify first): `defer_ask` is its automation's keeper, and its checkpoint says
     *  so (`waiting_for: 'notify_first'`), so it goes unstopped only as its automation's item. */
    readonly waits_for_its_time?: true;
    /** D-410 slice 4a, part 2 — an AI automation's held call: the rows its host wrote of the call, which its ask lists
     *  in place of its arguments (`PreflightCheckpointContext.held_details`), and why it asks
     *  (`PreflightCheckpointContext.ai_automation_rows`). */
    readonly held_details?: readonly import('@recued/contracts').AiAutomationAskRow[];
    readonly ai_automation_rows?: readonly import('@recued/contracts').AiAutomationAskRow[];
    /** D-410 slice 4b — and its automation and its case's Chat, by name, for its ask
     *  (`PreflightCheckpointContext.ai_automation_names`). */
    readonly ai_automation_names?: { readonly automation?: string; readonly case_chat?: string };
  }) => Promise<
    | {
        readonly held: true;
        /** The channels its ask went to, once raised, so the model can say where else the
         *  owner answers it (`approvalElsewhereMessage`). */
        readonly approval_channels?: readonly string[];
        /** D-177 §N.15.9 (1c-b) — kept for its round's one approval: no ask is out yet. */
        readonly gathered?: true;
      }
    | { readonly held: false; readonly reason: string }
  >;
  /** D-329 §3.4 — spend one use of a live write rule that stands in for this Tier-1 write's
   *  ask (`useWriteRule`). Absent, or no rule ⇒ the write is held as above. */
  useWriteRule?: (
    source: ExecutionSource,
    tool: string,
    args: unknown,
  ) => { readonly rule_id: string; readonly uses_remaining: number } | undefined;
  /** D-341 slice B3 — spend one use of the scheduled prompt's own standing pre-approval that
   *  stands in for this Tier-1 write's ask: one its owner granted for this prompt's text, naming the
   *  write (as a write rule names it), within its cap per run. Asked after the write rules, under
   *  the same conditions. Absent, or none ⇒ the write is held as above. */
  useTriggerPreapproval?: (
    source: ExecutionSource,
    tool: string,
    args: unknown,
  ) => { readonly preapproval_id: string; readonly uses: number } | undefined;
  /** D-410 slice 1a — Pause AI (D-132), in words, while it holds every action of an AI automation (§5, §15.3);
   *  undefined while it does not. Read only for a Tier-1 write inside an AI automation. Absent ⇒ never paused. D-410
   *  slice 4a — given the automation (its dish), its own pause too (`ai_automation.paused`). */
  aiAutomationPaused?: (automation_id?: string) => string | undefined;
  /** D-410 slice 10, part 4 — whether an AI automation's Auto is on now, read live from its dish (§1.1): once the owner
   *  turns it off, a Tier-1 write of a turn that started with it on asks, as in rehearsal. Absent ⇒ as the turn's source
   *  says. */
  aiAutomationAutoOn?: (automation_id?: string) => boolean | undefined;
  /** D-410 slice 4a — the case a Tier-1 write inside an AI automation works, handed over to the owner, in words (ruling
   *  15); undefined while it is not. Read where the pause is: a look or a draft still runs, anything more is refused.
   *  Absent ⇒ never held. */
  aiAutomationCaseHeld?: (case_id: string) => string | undefined;
  /** D-410 slice 4a — the automation's log (§8, §15.5): each Tier-1 write a case's turn asks for, as the grid decided
   *  it: refused, run on its own, or held as an ask (with its hold's run, which its answer settles). An ask re-shown is
   *  that ask, and is not logged again. Absent ⇒ nothing is logged. */
  aiAutomationActionLog?: (entry: {
    readonly source: ExecutionSource;
    readonly session_id: string;
    readonly turn_id: string;
    readonly tool_name: string;
    readonly grid: import('@recued/contracts').GridDecision;
    readonly hold_run_id?: string;
    readonly args_hash: string;
    /** A reply's: what it settles (`aiAutomationReplySettles`). */
    readonly settles?: string;
  }) => void;
  /** 2026-12-25 — what a write its cell let run came to. The log says "Done on its own" from the moment it is let go, so
   *  one that did not go through is told here, and its entry says so. Absent ⇒ every one reads as done. */
  aiAutomationRan?: (entry: AiAutomationRun & { readonly result: ChatDispatchResult }) => void;
  /** D-410 §15.5 (the owner, 2026-12-17) — a write a case's turn is about to hold, as the grid decided it, told before
   *  its ask goes out: the log's entry follows the hold (`aiAutomationActionLog`), and the ask a messenger receives
   *  first reads its kind from this, so its line can say how many more of its kind wait. Absent ⇒ no such line on a
   *  just-held call's ask. */
  aiAutomationNoteHold?: (entry: {
    readonly source: ExecutionSource;
    readonly tool_name: string;
    readonly grid: import('@recued/contracts').GridDecision;
    readonly hold_run_id: string;
  }) => void;
  /** D-410 §6 — whether a turn working these emails also opens this earlier one of their conversation: one their sender
   *  already has. Absent ⇒ it opens only the emails it was handed. */
  aiAutomationReadsEarlier?: (
    attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
    ref: { readonly slug: string; readonly record_id: string },
  ) => boolean;
  /** …and the earlier email the turn's own answers, opened for it before its first round. Absent, or none: only its own. */
  aiAutomationAnsweredEmail?: (
    attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
  ) => { readonly slug: string; readonly record_id: string } | undefined;
  /** …or, in a reminder's turn, the reply it follows up, opened for it instead. Absent, or none: it is no reminder's. */
  aiAutomationRepliedEmail?: (
    source: ExecutionSource,
    attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
  ) => { readonly slug: string; readonly record_id: string } | undefined;
  /** D-410 §4.1 (2026-12-27) — a case's turn begins, perhaps long after it was queued behind the case's earlier one: what it
   *  is told, and the emails it is given, as the case has them then. Absent, undefined or failing: as it was queued. */
  aiAutomationTurnBegins?: (input: {
    readonly source: ExecutionSource;
    readonly message: string;
    readonly attached: readonly ChatMailRef[];
  }) => Promise<{ readonly message: string; readonly mail_refs: readonly ChatMailRef[] } | undefined>;
  /** D-410 slice 4a — an automation's call as its case fills it in, before the gate (§7; ruling 11): a reply's
   *  recipient and the email it answers are the case's, never the model's, and its terms are worked out from what
   *  Recued read. Undefined for a tool the case fills nothing in for; refused before anything is asked when the email
   *  has its answer or a reply already waits for it. Absent ⇒ an automation's own tools are refused. */
  aiAutomationPrepareCall?: (input: {
    readonly source: ExecutionSource;
    readonly tool_name: string;
    readonly args: unknown;
    readonly attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>;
  }) => Promise<AiAutomationPreparedCall | undefined>;
  /** D-419 slice 3 — what the owner's goals let their own turns do, and what each asks its owner. Late-bound: goals are
   *  composed after the chat. Absent, or undefined from it ⇒ a goal's turn may call nothing. */
  goalTools?: () => GoalTools | undefined;
  /** D-410 slice 7 — what the automation has learned of a call its case's turn makes, at the rank and term the gate
   *  decided (ruling 24): where its cell is Ask until learned, a call it learned goes on its own and any other asks,
   *  saying how far its learning is. Read for the Tier-1 writes whose asks the automation's log keeps. Absent, or none
   *  ⇒ nothing is learned, and Ask until learned asks. */
  aiAutomationLearning?: (input: {
    readonly source: ExecutionSource;
    readonly tool_name: string;
    readonly args: unknown;
    readonly action_rank: import('@recued/contracts').ActionRank;
    readonly term: import('@recued/contracts').OpTermId | null;
    /** Slice 7, part 2 — the turn it is made in: what that turn read keys a Reply's answer (ruling 26). */
    readonly turn_id?: string;
  }) => import('@recued/contracts').GridLearning | undefined;
  /** D-410 slice 10 — why a call its cell lets go waits for the owner instead: the automation is past one of its limits
   *  (`aiAutomationPastLimit`, §4, §5; ruling 11). Read synchronously as the call would go, from the log of what its
   *  cells let go. Absent, or undefined from it ⇒ it goes; a throw ⇒ it waits. */
  aiAutomationPastLimit?: (input: {
    readonly source: ExecutionSource;
    readonly tool_name: string;
    readonly decision: import('@recued/contracts').GridDecision;
  }) => string | undefined;
  /** D-410 slice 10 — keep a call held past its automation's limits for the automation's batch, its ask not raised
   *  (§4, §5): true when kept, false when it asks on its own, the first of its hour. Absent ⇒ each asks on its own. */
  aiAutomationKeepPastLimit?: (automation_id: string, call: import('./chat-gather.js').RoundMember) => boolean;
  /** D-410 slice 10 — keep a call its decision says waits for its time (`GridDecision.notify_first`, §4.1) as its
   *  automation's item: its notice goes to the owner, and it goes unless they stop it. True when kept; false ⇒ it asks
   *  at once. Absent ⇒ it asks. */
  aiAutomationKeepNotifyFirst?: (
    decision: import('@recued/contracts').GridDecision, call: import('./chat-gather.js').RoundMember,
  ) => boolean;
  /** D-410 slice 10, step 2d — whether a call timed for a message ("Your day", Close the day, §4.1) can wait for it now:
   *  the message goes, and reaches the owner beyond the app. Only then is it kept (`aiAutomationKeepNotifyFirst`). False, absent, or
   *  a throw ⇒ it asks as any ask does, gathered with its round's. */
  aiAutomationMessageOn?: (timing: import('@recued/contracts').NotifyFirstTiming) => Promise<boolean>;
  /** D-433 — the changes one reply makes to the owner's own records are asked for once, on one card, when the reply is
   *  finished (`cardTakes`). Absent: after each round, one approval for each kind. */
  changesOnOneCard?: boolean;
  /** D-410 slice 4b — an automation's name as its owner knows it (its dish's, or its recipe's), for its asks: "Your AI
   *  automation “Front desk” wants to …". Absent, or none ⇒ the ask says "Your AI automation". */
  aiAutomationName?: (automation_id: string) => string | undefined;
  /** D-341 — the trigger's standing pre-approval a held Tier-1 write's ask offers: its label
   *  ("Always allow for this scheduled prompt") and what it lets happen, in the ask's words. Kept
   *  on its proposal (`hold.always_allow`, `hold.always_allow_note`) so its card offers it too.
   *  Asked as the hold asks (`scheduledPromptHoldOffer`). Absent, or none ⇒ the card says yes once
   *  only. */
  holdAlwaysAllow?: (
    source: ExecutionSource,
    tool: string,
    args: unknown,
  ) => { readonly label: string; readonly note: string } | undefined;
  getResourceReview?: () => import('@recued/contracts').ResourceReviewHooks | undefined;
  validateLocalMutation?: (source: ExecutionSource, tool: string) => void;
  /** D-160 Stage 3 — the live first-party middleware registry (built in
   *  `wire-chat-orchestrator.ts`). The orchestrator builds the
   *  source-binding adapters (`chat-stream-middleware.ts`) from it +
   *  registers them into its per-turn stream registry; each adapter
   *  sources its real middleware from `registry.enabled()`, so the
   *  registry's per-middleware enabled-state gates whether it runs.
   *  Omitting the dep leaves the stream registry empty — the turn runs
   *  through `runStream` with no producers (the orchestrator owns the AI
   *  call regardless), exactly as before. */
  middlewareRegistry?: MiddlewareRegistry;
  getSituationAccess?: () => import('./situations/access.js').SituationAccess | undefined;
  /** D-342 §70 — watches the model calls of a turn the owner's own message started, which wait however long: one that
   *  runs 10 minutes while a newer message or a full queue waits on it is stopped. Absent ⇒ Node's limit, as before. */
  modelCallWatch?: ChatModelCallWatch;
  /** D-343 (2026-11-15) — the day's records already kept, from any conversation, so a closing marks
   *  them. Absent ⇒ a closing note lists the day's items alone. */
  getClosingRecords?: () => Pick<import('./situations/closing-records.js').ClosingRecords, 'recorded'> | undefined;
  /** D-160 Stage 3 — per-pair correction-event store: the source the
   *  `correction-learning` `before-turn` hook seeds from. Absent → that
   *  adapter no-ops. */
  getCorrectionEventsStore?: () => CorrectionEventsStore | undefined;
  /** D-160 Stage 3 — per-pair contact store: the source the
   *  `personal-recipes` `after-turn` hook seeds its per-contact lookup
   *  from. Absent → that adapter no-ops. */
  getContactStore?: () => ContactStore | undefined;
  /** D-172 A.9 / D-262 — a voice-only note IS the user's utterance, whether it
   *  arrived from a messenger or from the owner's own composer. When the
   *  optional file-read + audio-model deps are live, the orchestrator reads the
   *  just-ingested audio ref and transcribes it before appending the durable
   *  user row. Missing deps / read failures / transcription failures fall back
   *  to the P4 pending affordance. */
  voiceTranscription?: VoiceTranscriptionDeps;
  /** D-160 A.8 step 5 — per-turn scope-search fan-out producer: the
   *  `{ args, sources }` the registered `scope-search` `before-turn` hook
   *  seeds onto shared `state`, the dep that fires the scope-search →
   *  confidence-shape chain. This is the SEAM slot — left UNWIRED on the live
   *  chat path BY DESIGN, not merely "not yet landed" (investigated +
   *  confirmed 2026-06-02; D-160 O-5). The turn-level pipeline is a two-sided
   *  seam with both ends absent in single-stage: no pre-AI intent signal to
   *  derive the fan-out `args` from (a `before-turn` hook fires before the AI
   *  call + the whole tool loop; the Stage-1 classifier that would supply
   *  intent was deleted in D-164 P6.5/6.6) AND no consumer of the results
   *  (`confidence-shape:result` has no reader; `scope-search:result` only
   *  feeds the chain's own confidence-shape stage). The
   *  productive fan-out runs COMPLETE at TOOL-dispatch level in
   *  `chat-tool-handlers.ts` (`contact.search` / `deal.search`) — there the
   *  AI's tool args are the intent signal and the AI reading the envelope is
   *  the consumer. So absent this dep both hooks are faithful no-ops
   *  (behavior-preserving); lighting it up = the full D-137-chat refactor
   *  (turn-level pre-fetch + § A.5 confidence-pattern UX consumer + a new
   *  intent signal), a product decision, NOT a producer hand-off. The dep is
   *  kept as the proven plug-in point (the s5 e2e test pins that a wired
   *  producer fires the fan-out mid-turn). See `chat-stream-middleware.ts`'s
   *  file-header block for the full account. */
  getScopeSearchInput?: () => ChatScopeSearchInput | undefined;
  /** D-167 P5 S4 — the per-pair session alias-ledger store (one per chat
   *  substrate, RAM-only, never synced). When present, the always-on
   *  `pii-protect` / `pii-restore` bookend hooks are registered into the
   *  stream registry and the executor closure wraps `executeAiCall` to alias
   *  every outbound packet + restore every returned body. Absent → no PII
   *  bookends + the executor uses the raw `executeAiCall` (PII unwired). */
  piiLedgerStore?: piiEgress.SessionLedgerStore;
  /** D-412 slice 1 — which surfaces' model calls this orchestrator aliases (`PiiEgressHookDeps.ownsLlmEgress`).
   *  Absent → the D-163 default in `chat-pii-egress.ts`. A test turns a messenger turn's plan on through it. */
  piiOwnsLlmEgress?: PiiEgressHookDeps['ownsLlmEgress'];
  /** D-213 Track B — RAM-only flat candidates owned by the current session and
   * keyed by an X1-authorized historical session. */
  /** D-167 P5 S4 — resolves which packet fields carry a `MetaField.privacy`
   *  tag. Defaults to `noopFieldPrivacyResolver` (inert until D-165 supplies
   *  a runtime schema source). */
  fieldPrivacyResolver?: piiEgress.FieldPrivacyResolver;
  /** D-167 (recall path) — builds the contact recall RESOLVER the PII egress aliases
   *  a `memory.*` result against (closing the cross-session memory-recall leak).
   *  Threaded into the `pii-protect` hook deps; called lazily per recalling turn.
   *  Absent → recall aliasing off (the ledger-only scan still runs). */
  getContactKnownValueIndex?: () => RecallResolver | undefined;
  /** Override the clock — tests pin to fixed instants. */
  now?: () => number;
  /** Override turn-id minting — tests inject deterministic ids. */
  mintId?: () => string;
}

export interface ChatTurnInput {
  /** Host-only: the scheduler invokes the normal chat loop with system provenance. */
  scheduled_prompt?: import('@recued/contracts').ScheduledPromptOrigin;
  /** D-410 slice 3 — host-only: an AI automation's turn, under the source the host filled from the dish as it started
   *  the turn (§15.1). Never accepted from `chat.send` or a model's arguments. The turn starts without the Chat's
   *  history, its message is Recued's own (stored as a `system` row, never the owner's words, never a forwarded
   *  sender), its `mail_refs` are the case's email the host attached, and it runs only the automation's tools. */
  automation_source?: AiAutomationTurnSource;
  /** D-419 slice 3 — host-only: a goal's own turn, with the wake it works and what its owner lets it use, as the host read
   *  them when it started the turn (§5.8). Never accepted from `chat.send` or a model's arguments. Like an automation's
   *  turn it starts without the Chat's history, its message is Recued's own, and it runs only the tools its goal may use. */
  goal_turn?: GoalSourceContext;
  /** D-419 §5.13 — host-only, with `goal_turn`: what is read for it before its first round, after its record. */
  goal_opens?: readonly GoalOpening[];
  /** D-419 slice 3 — host-only: what the model reads in place of `message`, which the Chat keeps and shows its owner. A
   *  goal's turn is told how to work at length; its Chat says that it worked, and why. */
  model_message?: string;
  /** D-410 §12f. Host-only, consumed only under the hiring source. Never copied to a continuation. */
  hiring_procedure?: import('./ai-automation/hiring.js').HiringCall;
  /** D-337 — host-only: the calls this conversation was waiting on, now answered. The turn's
   *  `message` is Recued's record of the answer ("Approved: …"), stored as a `system` row,
   *  never as the owner's words; the model opens holding the calls and their outcomes. */
  held_results?: ReadonlyArray<ChatPriorToolCall>;
  /** D-410 ruling 22 — how many of `held_results` a colleague's answer ended, not the owner's: the turn's note says so. */
  held_colleague_answers?: number;
  /** D-410 slice 10 — how many of `held_results` went because nobody stopped them in their time (Notify first), with no
   *  one's answer: the turn's note says so. */
  held_unstopped_answers?: number;
  /** 2026-12-25 — host-only, with `held_results`: they answer calls of more than one request (the owner approved a few at
   *  once), so the learner counts what this turn does as part of none of them alone (`SpanCarriedOn`). */
  held_several_requests?: true;
  /** D-337 — host-only, with `held_results`: the owner's own messenger or email conversation's
   *  source, so the continuation runs as that conversation. Absent ⇒ the app's chat. */
  held_source?: Extract<ExecutionSource, { channel: 'messenger'; actor: 'user_self' }> | AiAutomationTurnSource;
  /** D-337 — host-only, with `held_results`: Recued's own line for each settled call ("The action
   *  that waited for your approval, "…", is done."), one a line. When the model does not answer,
   *  the turn's stored answer ends with it, so the owner still hears the outcome: a Telegram or an
   *  email chat never receives Recued's record of the answer. */
  held_fallback?: string;
  /** D-337 — host-only, with `held_results`: told once, at the turn's first tool call. An
   *  interrupted continuation that had begun acting is not run again (`chat-held-results.ts`). */
  held_acted?: () => void;
  /** D-337 slice M — host-only, with `held_results`: this turn tries again a continuation no model
   *  answered. It is quiet until its model answers or acts: its record is written then (before the
   *  first call's row), and a try whose model fails again before either writes and sends nothing
   *  (the owner had the outcome the first time); its calls stay untold, for the next try or the
   *  conversation's next turn. */
  held_retry?: true;
  /** Host-only queue ownership. Never accepted from an RPC payload. */
  queue_turn_id?: string;
  /** Host snapshot of routing at admission; authorization is still checked at execution. */
  model_routing_snapshot?: ChatSession['model_routing'];
  queue_generation?: string;
  /** Host-validated composer revision, consumed by the admission transaction. */
  saved_draft_revision?: string;
  complete_turn?: (() => void) | undefined;
  assert_active?: (() => void) | undefined;
  submission_id?: string;
  repeat?: boolean;
  reply_to_message_id?: string;
  session_id: string;
  message: string;
  /** D-172 P2 — `data.file` records the owner attached to THIS turn. Ids only;
   *  the bytes went up the binary upload socket and reading them back is the
   *  separately-gated `data-file-read`. Handled exactly as the messenger path
   *  handles `inbound.media`: persisted on the user row AND named on the
   *  model's copy of this turn, because `buildChatTail` runs before the append
   *  so the current message is never in the tail. */
  attachments?: readonly ChatMessageAttachment[];
  /** D-406 — the emails the owner picked for this message, checked by `chat.send` (each a stored email, with the
   *  sender, subject and date it read). Kept on the user row, and read before the turn's first round. */
  mail_refs?: readonly ChatMailRef[];
  /** D-406 (Q4) — the calendar events the owner picked, checked by `chat.send` the same way, read the same way. */
  calendar_refs?: readonly ChatCalendarRef[];
  picker_state: { current: ChatPickerTarget };
  /** Explicit same-session conversational lineage. The RPC shell validates
   * this prior turn and the D-214 middleware resolves it to a durable root;
   * neither the caller nor the model supplies a root request id. */
  continuation_of_turn_id?: string;
  /** A user-reviewed verify-before-retry turn for this consumed action.
   * It is correlation only; any write call still mints a fresh proposal. */
  retry_of_plan_id?: string;
  revision_of_plan_id?: string;
  /** Server-validated evidence grounding for a guided Data explanation.
   * Persisted on both turn rows; never dispatch or approval authority. */
  data_diagnosis?: ChatDataDiagnosisContext;
  /** The client asked for a turn that may only read (a Follow this work
   * investigation). Narrowing only: persisted with the queued turn, so a
   * retry or a restart keeps it. A diagnosis turn is read-only regardless. */
  read_only?: boolean;
  /** The owner's composer choice. Kept in the queue fingerprint and message history. */
  read_only_message?: true;
  mail_work?: import('@recued/contracts').MailWorkReadRequest;
  model_pref?: {
    current: ChatModelRoutingLayer;
    model_hint?: ChatModelHint;
    source_id?: ChatModelSourceId;
  };
  /** D-193 — the requesting user's IANA timezone from the surface
   *  (webclient reads `Intl…resolvedOptions().timeZone`). Threads to the
   *  chat prompt's current-time anchor so the model resolves wall-clock
   *  times ("remind me at 3pm") in the user's zone. Absent ⇒ server-local. */
  time_zone?: string;
  /** Ack-before-run seam — fires ONCE at the turn's COMMIT POINT
   *  (session resolved + chat tail read + the user message durably
   *  appended), before the model-bound body runs. The rpc layer
   *  (`handleSend`) resolves the `chat.send` ack here so a slow model
   *  can no longer surface as a misleading rpc timeout; everything
   *  that can reject a turn for CALLER reasons (unknown session, a
   *  locked vault failing the tail read) still throws BEFORE this
   *  fires and rejects the rpc as before. `runTurn`'s own returned
   *  promise keeps its resolve-at-completion contract (full
   *  `ChatTurnAck` incl. `total_usage`) — direct callers (tests, the
   *  messenger reuse) are unaffected; a caller that omits this gets
   *  exactly the old ack-after-run behavior. */
  on_accepted?: (ack: import('@recued/contracts').ChatTurnAcceptance) => void;
}

export interface ChatTurnAck {
  turn_id: string;
  /** D-137 Trio #E — per-turn aggregated token usage across the initial
   *  main turn + every main-turn re-invocation round in the tool loop.
   *  Pure sum via `aggregateTokenUsageReports`. Undefined on turns that
   *  never produced an AI usage report (no executor wired, or every
   *  call short-circuited before any provider call landed). Field is
   *  observability-only — the orchestrator never gates on it. */
  total_usage?: TokenUsageReport;
  /** D-337 — the model answered: its first call returned, and no provider failure ended the turn.
   *  Absent when the turn stored a failure in its place ("The AI provider failed before
   *  answering.", or since 2026-12-23 "The AI model returned an empty reply twice in a row."), which
   *  the queue still counts as completed. A continuation is told to the model only when it is present. */
  answered?: true;
}

/** D-196 — one stateless OpenAI-compatible customer turn over the shared chat
 * orchestrator. The surface adapter owns HTTP/history/model-route details;
 * the orchestrator owns the same structured-output validation, recovery, and
 * cooperative tool loop used by normal chat. */
export interface LlmGatewayTurnInput {
  readonly session_id: string;
  readonly user_id: string;
  readonly contract_id: string;
  readonly content: RunChatTurnPromptContent;
  /** Exact inbound-token grants, expressed in the chat registry's tool-name
   * namespace. The gateway currently admits only pinned Tier-2 recipes. Tier-1
   * owner-local handlers remain excluded until individually source/read-fenced;
   * Tier-3 peers are excluded because they spend owner outbound credentials. */
  readonly allowed_tool_names: ReadonlyArray<string>;
  /** Re-resolve token + contract authority immediately before each actual
   * top-level dispatch. Returning null is a live kill switch. */
  readonly resolve_contract_snapshot: (call: {
    readonly tool_name: string;
    readonly arg_values: unknown;
  }) => ContractSnapshot | null | Promise<ContractSnapshot | null>;
  readonly execute_ai_call: ExecuteChatAiCall;
  readonly model_layer: ChatModelRoutingLayer;
  readonly model_hint?: ChatModelHint;
  readonly model_source_id?: ChatModelSourceId;
  readonly input_token_budget?: number;
  readonly llm_gateway_tool_usage?: LlmGatewayToolUsageMeter;
  /** The gateway's system prompt + wire role, resolved by the HTTP handler
   *  (`resolveLlmSystemPrompt('llm_gateway', …)`) — the owner's override when
   *  authored, else the built-in gateway default (chat base + contract-scoping
   *  posture). Resolved there rather than here because the handler is the only
   *  place `system_tools_allowed` is authoritative: it RE-DERIVES the flag after
   *  the post-body reauthorization, and both gateway providers must agree on
   *  one prompt.
   *
   *  Absent → `runChatTurn`'s built-in chat prompt (the pre-existing behavior,
   *  and what direct harness callers get). */
  readonly system_prompt?: string;
  readonly system_role?: LLMMessageRole;
  /** D-337 ruling 4, design (a) — how long this request may wait, in all, for the owner's answers
   *  to calls it holds for approval (`ChatOrchestratorDeps.settleHeldCall`), and the signal that the
   *  caller went away. Absent ⇒ a held call returns at once, held, as before. */
  readonly held_wait?: { readonly ms: number; readonly signal?: AbortSignal };
  /** D-337 follow-up 24, design (b) — calls an earlier reply of this conversation left waiting,
   *  answered since, each with its outcome: the turn opens holding them, with `in_flight_context`
   *  saying why (`readCarriedHeldCalls`). */
  readonly held_results?: ReadonlyArray<ChatPriorToolCall>;
  readonly in_flight_context?: string;
  /** D-337 follow-up 24 — a call held for the owner's approval, told as soon as it is held and
   *  before any wait: the reference its record is found by (the MCP action's), or `undefined`. */
  readonly on_held?: (call: { readonly run_id: string; readonly tool_name: string }) => Promise<string | undefined>;
  /** What the model reads, in place of the held result's own words, for a call still waiting when
   *  the request's wait is over (`LLM_GATEWAY_HELD_MESSAGE`). Absent ⇒ the held result as it is. */
  readonly held_message?: string;
}

export interface LlmGatewayTurnResult {
  readonly turn_id: string;
  readonly assistant_content: string;
  readonly tool_calls?: ChatToolCall[];
  readonly usage?: TokenUsageReport;
  readonly post_effect_outcome?: LlmGatewayPostEffectOutcome;
  /** D-337 follow-up 24 — the references (`on_held`) of this turn's calls still waiting for the
   *  owner when it ended: they go on the reply. */
  readonly waiting_refs?: readonly string[];
}

export type LlmGatewayPostEffectStatus = 'completed' | 'partial' | 'in_doubt';

/** OpenAI-compatible responses carry this namespaced extension when provider
 * synthesis fails after at least one actual tool dispatch. It is explicitly
 * non-retryable: the caller can inspect/reconcile without duplicating effects. */
export interface LlmGatewayPostEffectOutcome {
  readonly status: LlmGatewayPostEffectStatus;
  readonly error_code:
    | 'context_length_exceeded'
    | 'llm_gateway_provider_failed'
    | 'llm_gateway_authority_changed'
    /** D-188 — the owner paused the server after the request's tools ran. */
    | 'server_paused';
  readonly message: string;
  readonly retryable: false;
  readonly dispatched_tool_calls: number;
}

/** Verified Messenger input. The production composer admits an encrypted command
 * before acknowledging ingress and reconstructs this host-only execution input
 * only after the shared worker owns its turn. */
export interface MessengerTurnInput {
  queue_turn_id?: string;
  assert_active?: (() => void) | undefined;
  complete_turn?: (() => void) | undefined;
  model_routing_snapshot?: ChatSession['model_routing'] | undefined;
  native_reply_to?: string;
  native_reply_vendor?: string;
  native_thread_id?: string;
  /** `mail_refs` (D-408 slice 7b): the email a quoted notice is about. */
  native_reply_context?: { message_id: string; role: string; text: string; mail_refs?: readonly ChatMailRef[] } | undefined;
  /** D-408 slice 7 — the message came from the connection's enrolled owner (D-238 `expected_sender`), so the turn
   *  may answer with a reply draft. Absent for anyone else in the conversation, and on a connection that bound no
   *  owner. */
  owner_verified?: true;
  /** 2026-12-27 (D-343 §10.68) — nobody but the owner can have written it: `owner_verified`, or, on a connection that names no
   *  owner, a chat nobody else writes in (`ownerTypesHere`). Only such a message may answer the evening's question unquoted. */
  from_owner?: true;
  /** The caller-built messenger `Channel` (over a BYO transport). The
   *  framework delivers the final assistant `message` over it (token /
   *  transparency / done events are dropped by the messenger surface). */
  channel: Channel;
  /** The session-state store the messenger channel was built with — the
   *  SAME instance chat uses, so the two surfaces are one conversation
   *  (N.5). The framework reads turn history from it; the channel records
   *  both turns into it. */
  sessionStore: SessionStateStore;
  /** The verified inbound the channel produced from `ingest` — carrying the
   *  surface, text, `from`, `(messenger × actor)` source, the I-7
   *  `dispatch_depth` hop token, and ts. */
  inbound: ChannelInbound;
  /** Optional model-routing override; absent → the shared session's routing
   *  (or `local` when no chat session exists for this conversation yet — a
   *  messenger turn never throws on a missing session, unlike chat). A
   *  messenger turn is always a Self turn (no peer picker). */
  model_pref?: {
    current: ChatModelRoutingLayer;
    model_hint?: ChatModelHint;
    source_id?: ChatModelSourceId;
  };
  /** D-318 step 4 — a line for the MODEL's copy of the message only, after the
   *  attachment marker; never stored, never shown. The email door uses it to
   *  point at mail the owner forwarded, which must be read as mail (through
   *  the mail tool and the privacy layer), not taken as the owner's words. */
  model_note?: string;
  /** D-318 step 6 — the turn's answer, given without the model: the message is
   *  stored and answered with this, and nothing runs. The email door answers a
   *  request it reached too late so (§4.8). */
  fixed_answer?: string;
}

/** D-153 P2.C — local-owner identifier baked into every chat
 *  `ExecutionSource`. Recued's single-user-server invariant (one server
 *  == one human identity, per `project_single_user_warehouse_invariant`)
 *  means the channel's `user_id` is a constant for stdio / WS clients
 *  paired to this server. Multi-tenant deployments would replace this
 *  with the authenticated principal; today the field is shape-required
 *  by `ExecutionSource['chat']` but has no per-call variance. Mirrors
 *  the `STDIO_MCP_*` constants in `mcp-server.ts`. */
const LOCAL_CHAT_USER_ID = 'local';

/** D-337 — the model's copy of a continuation turn's message, before Recued's record of the
 *  answer. Model-facing: see `chat-prompt-optimization-log.md`. */
export const HELD_RESULT_TURN_NOTE =
  '[The owner answered the approval this conversation was waiting on. The call and its outcome '
  + 'are in prior_tool_calls, as if it had just returned. Carry on with the work in progress from '
  + 'it: take the next step it needs, or tell the owner how it went if nothing is left. The owner '
  + 'sent no new message.]';

/** D-410 ruling 22 — the same, when a colleague's answer ended the wait (or no answer came, or the owner stopped
 *  waiting), not the owner's own: the line below it says how. Model-facing. */
export const HELD_RESULT_COLLEAGUE_TURN_NOTE =
  '[The wait for a colleague\'s approval this conversation was waiting on has ended: the line below says whose answer '
  + 'it was, or why there was none. The call and its outcome are in prior_tool_calls, as if it had just returned. '
  + 'Carry on with the work in progress from it: take the next step it needs, or tell the owner how it went if nothing '
  + 'is left. The owner sent no new message.]';

/** D-410 slice 10 — the same, when no one's answer ended the wait: the owner was told the call goes unless they stop it,
 *  nobody did, and it went when its time came (Notify first). Never "the owner answered": nobody approved it. The line
 *  below says so. Model-facing. */
export const HELD_RESULT_UNSTOPPED_TURN_NOTE =
  '[The call this conversation was holding went when its time came: the owner was told it would go unless they stopped '
  + 'it, and nobody stopped it, so it ran without anyone approving it. The call and its outcome are in prior_tool_calls, '
  + 'as if it had just returned. Carry on with the work in progress from it: take the next step it needs, or tell the '
  + 'owner how it went if nothing is left. The owner sent no new message.]';

/** D-410 ruling 22 — several calls, a colleague's answer among them: the lines below say whose each was. Model-facing.
 *  D-410 slice 10 — also when one of them went because nobody stopped it: "or their wait ended". */
export const HELD_RESULTS_COLLEAGUE_TURN_NOTE =
  '[Approvals this conversation was waiting on were answered, by the owner or by a colleague, or their wait ended: the '
  + 'lines below say how. The calls and their outcomes are in prior_tool_calls, as if they had just returned. Carry on '
  + 'with the work in progress from them: take the next steps they need, or tell the owner how they went, in one '
  + 'answer, if nothing is left. The owner sent no new message.]';

/** The same, when the owner answered several together and they carry the conversation on in one
 *  turn (`HELD_RESULT_GATHER_QUIET_MS`): one answer for them all, not one each. Model-facing. */
export const HELD_RESULTS_TURN_NOTE =
  '[The owner answered approvals this conversation was waiting on. The calls and their outcomes '
  + 'are in prior_tool_calls, as if they had just returned. Carry on with the work in progress from '
  + 'them: take the next steps they need, or tell the owner how they went, in one answer, if '
  + 'nothing is left. The owner sent no new message.]';

/** Added to the continuation's note when a held call it carries returned an error (2026-11-19, the owner's "do the
 *  still open items"). After a rename whose dispatch errored, the continuation read the event, saw the new title and
 *  called the rename a success in 2 of 16 runs, with the record of it in front of it. Model-facing. */
export const HELD_RESULT_UNCONFIRMED_SENTENCE =
  ' If the call returned an error, its effect is unconfirmed: a read shows the current state, not that this call took'
  + ' effect, so never say it succeeded.';
export const HELD_RESULTS_UNCONFIRMED_SENTENCE =
  ' If a call returned an error, its effect is unconfirmed: a read shows the current state, not that the call took'
  + ' effect, so never say it succeeded.';
const HELD_NOTE_TAIL = ' The owner sent no new message.]';
/** The continuation's note, with the sentence above when a held call it carries ended in an execution error: the
 *  case whose effect is not known, as the host's own "did not confirm completion" notice reads it. A refusal, an
 *  expiry or a call refused before it ran did not take effect, and gets the plain note. */
export const heldResultsTurnNote = (
  held: ReadonlyArray<ChatPriorToolCall>,
  /** D-410 ruling 22 — how many of them a colleague's answer ended, not the owner's. */
  colleagueAnswers = 0,
  /** D-410 slice 10 — how many of them went because nobody stopped them, with no one's answer. */
  unstoppedAnswers = 0,
): string => {
  const note = held.length > 1
    ? (colleagueAnswers > 0 || unstoppedAnswers > 0 ? HELD_RESULTS_COLLEAGUE_TURN_NOTE : HELD_RESULTS_TURN_NOTE)
    : colleagueAnswers > 0 ? HELD_RESULT_COLLEAGUE_TURN_NOTE
      : unstoppedAnswers > 0 ? HELD_RESULT_UNSTOPPED_TURN_NOTE : HELD_RESULT_TURN_NOTE;
  const errored = held.some(call => call.status === 'error' && call.reason === 'execution_error');
  return errored
    ? note.replace(HELD_NOTE_TAIL, (held.length > 1 ? HELD_RESULTS_UNCONFIRMED_SENTENCE : HELD_RESULT_UNCONFIRMED_SENTENCE) + HELD_NOTE_TAIL)
    : note;
};

/** D-337 §7.10 — the note of a turn that carries calls no model was told of: their continuation's
 *  model did not answer (it failed, or the server stopped in it). They open the turn's
 *  prior_tool_calls, with their outcomes. Rides `in_flight_context`. Model-facing: see
 *  `chat-prompt-optimization-log.md`. */
export const CARRIED_HELD_RESULTS_NOTE =
  'Calls this conversation waited on settled while no model could carry it on. They come first in '
  + 'prior_tool_calls with their outcomes, as if they had just returned: take them into account, '
  + 'and pick up any work in progress they were part of, as well as answering the message.';
/** D-433 §6 — the same, for changes answered line by line while another of their card still waits. */
export const CARRIED_CARD_LINES_NOTE = `${CARRIED_HELD_RESULTS_NOTE.replace('settled while no model could carry it on',
  'have settled since your last answer')} Others asked for with them may still wait for the owner.`;

/** D-337 slice W (2026-11-04) — what a conversation carrying on after an approval is told of the
 *  recipe tools its request was using, listed again in full (`carryRecipeTools`).
 *  ⚠ Model-facing string — see `chat-prompt-optimization-log.md`. */
export const CARRIED_TOOLS_NOTE =
  'The recipe tools this conversation was using before the approval are listed in "available_tools" again, '
  + 'with their arguments: call them directly, without searching for them again.';
/** The most recipe tools a continuation carries; a request that searched widely carries what it met
 *  first. */
export const CARRIED_TOOLS_LIMIT = 12;
/** How far back a continuation reads its conversation for the request it carries on: that request
 *  is the one just before it. */
const CARRY_SCAN_MESSAGES = 80;
/** D-335 slice X — the Browser Toolkit recipes a turn lists in full while a Browser Bridge is
 *  connected, so a request about a web page or a tab needs no `tools.search` round first (slice E
 *  measured it at 13 to 35 s a request): the one call that reads and acts across tabs, opening a
 *  page, reading one, its text, a question about it, and the tabs. Measure the actual provider
 *  packet for its size. Only the turn's grant-decided catalog participates, so an uninstalled toolkit lists nothing. */
export const BROWSER_TOOLKIT_LISTED = ['act-on-web-page', 'open-web-page', 'inspect-web-page', 'read-web-text',
  'read-web-table', 'read-web-element', 'ask-web-page', 'list-browser-tabs', 'list-browser-bridges',
  'read-video-frame-text', 'read-current-video-frame-text'] as const;
/** Whose toolkit recipes are listed: the pack's, and the owner's own copies saved in Kitchen. */
const BROWSER_TOOLKIT_PUBLISHERS = ['recued-core', 'kitchen'] as const;
/** D-335 slice X — what a turn that lists the toolkit is told. Slice AO (2026-11-07): and to end a batch with the
 *  read or ask of the page its steps lead to: one of C's two runs after AM typed its search in one call and asked the
 *  page it led to in another, a round more. Slice AI (2026-11-06): Act on web pages
 *  takes the address too, and a page the user gives the address of is called for straight away, open or
 *  not; after AG, 3 of 19 runs with no tab open listed the tabs first. ⚠ Model-facing string — see
 *  `chat-prompt-optimization-log.md`. */
export const BROWSER_TOOLKIT_LISTED_NOTE =
  'A Browser Bridge is connected, so the Browser Toolkit\'s main tools are listed in "available_tools" with their '
  + 'arguments: for a web page or a tab in the user\'s browser, call them directly, without searching for them. Act '
  + 'on web pages, Inspect, Read the text of and Ask a web page take a page\'s address in place of its handle, using '
  + 'the tab showing it or opening the page when none does: for a page the user gives the address of, in their browser '
  + 'or not, call the one for the task with that address first, not List browser tabs or Open a web page. One Act on '
  + 'web pages call can read and act on several tabs, each step naming its tab by its address. For tables use Read a table '
  + 'or Act table steps; they return structured rows without parsing page text. Table/click/check/table can share one batch '
  + 'on a known repeated layout, including Next at the same URL. Read part accepts an observed element ref. End it with a read or '
  + 'an ask of the page its steps lead to, such as a search and then its results, so the answer comes in that same call. '
  + 'With several browsers, use a page handle from List browser tabs or choose bridge_id from List browser bridges; '
  + 'handles keep all following actions in their owning browser. Ask the user which browser when their intent is unclear.';

/** D-345 slice D — the HTTP Toolkit recipes a turn lists in full when the request names a web address:
 *  the server reads a public address faster than a tab, and needs no Bridge. Only from the turn's own
 *  grant-decided catalog, so an uninstalled toolkit lists nothing. */
export const HTTP_TOOLKIT_LISTED = ['read-web-address', 'get-web-address', 'download-web-file'] as const;
/** D-345 slice D — what a turn that lists the HTTP Toolkit is told. ⚠ Model-facing string — see
 *  `chat-prompt-optimization-log.md`. */
export const HTTP_TOOLKIT_LISTED_NOTE =
  'This request names a web address, so the HTTP Toolkit is listed in "available_tools" with its arguments: Read a web '
  + 'address, Get a web address and Download a file from a web address fetch a public address from the server, faster '
  + 'than a tab and with no browser. They send nothing of the user\'s: for a page that needs the user signed in, or to '
  + 'act on a page, use the Browser Toolkit.';

/** D-337 slice W — the tools a request of this conversation called, and the recipes its
 *  `tools.search` calls returned, by name: the request `turn_id` names first, in the order it met
 *  them, then the conversation's other recent requests, newest first, since a continuation of a
 *  continuation carries on work its first request searched for. Read from the conversation's own
 *  rows (its last page): the calls its answers name, and the rows of what each call returned. */
export const toolsOfTurn = async (
  chatStore: Pick<ChatStore, 'listMessagePage'>,
  session_id: string,
  turn_id: string,
): Promise<string[]> => {
  const { messages } = await chatStore.listMessagePage(session_id, CARRY_SCAN_MESSAGES);
  const names: string[] = [];
  const add = (name: string | undefined) => {
    if (name !== undefined && name !== TOOLS_SEARCH_TOOL_NAME && !names.includes(name)) names.push(name);
  };
  const read = (message: ChatMessage) => {
    for (const call of message.tool_calls ?? []) add(call.tool_name);
    if (message.role !== 'tool') return;
    const name = toolNameFromRow(message.content);
    if (name !== TOOLS_SEARCH_TOOL_NAME) {
      add(name);
      return;
    }
    for (const found of message.content.matchAll(/"recipe_slug":"((?:[^"\\]|\\.)+)"/g)) add(JSON.parse(`"${found[1]!}"`) as string);
  };
  // Each request's rows in its own order; the requests themselves newest first, after `turn_id`.
  const byTurn = new Map<string, ChatMessage[]>();
  for (const message of messages) {
    if (message.turn_id === undefined) continue;
    byTurn.set(message.turn_id, [...(byTurn.get(message.turn_id) ?? []), message]);
  }
  const others = [...byTurn.keys()].filter((id) => id !== turn_id).reverse();
  for (const id of [turn_id, ...others]) for (const message of byTurn.get(id) ?? []) read(message);
  return names;
};

/** D-337 slice W — the turn's tools with the recipe tools `names` lists in full: in lean-core,
 *  added after the core tools; in index mode, in place of their one-line entries. Only from
 *  `entries`, the turn's own grant-decided catalog, so nothing is shown that its search would not
 *  find; at most {@link CARRIED_TOOLS_LIMIT}. Answers the tools, and how many it carried. */
export const carryRecipeTools = (
  tools: ReadonlyArray<ChatMainTurnTool>,
  entries: ReadonlyArray<ToolEntry>,
  names: readonly string[],
  allow: (entry: ToolEntry) => boolean = () => true,
  limit: number = CARRIED_TOOLS_LIMIT,
): { tools: ReadonlyArray<ChatMainTurnTool>; carried: number } => {
  const byName = new Map(entries.filter((entry) => entry.tier === 2 && allow(entry)).map((entry) => [entry.name, entry]));
  const listed = new Map(tools.map((tool) => [tool.recipe_slug, tool]));
  const full = names.flatMap((name) => {
    const entry = byName.get(name);
    if (entry === undefined || listed.get(name)?.args_schema !== undefined) return [];
    return [{ recipe_slug: entry.name, args_schema: entry.arg_schema,
      ...(entry.description ? { description: entry.description } : {}) } as ChatMainTurnTool];
  }).slice(0, limit);
  if (full.length === 0) return { tools, carried: 0 };
  const replacing = new Set(full.map((tool) => tool.recipe_slug));
  return { tools: [...tools.filter((tool) => !replacing.has(tool.recipe_slug)), ...full], carried: full.length };
};

/** The conversation's own channel when the owner's approval requests go there now: a Telegram,
 *  Slack or email chat of the owner's own (`approvalChannelOf`) whose channel has approvals on. */
const approvalsHereIn = async (
  source: ExecutionSource,
  approvalChannels: (() => Promise<readonly string[]>) | undefined,
): Promise<NotificationChannelName | undefined> => {
  const here = approvalChannelOf(source);
  if (here === undefined || approvalChannels === undefined) return undefined;
  try {
    return (await approvalChannels()).includes(here) ? here : undefined;
  } catch {
    return undefined;
  }
};

/** D-329 — what the model reads after a Tier-1 write is held: it went to the owner, it
 *  runs by itself once approved, and its outcome is posted in the chat. Before D-329 the
 *  approval waited for the conversation to ask again; a model told nothing new would still
 *  send it again, raising a second ask for a write the first one already ran. */
export const HELD_WRITE_AWAITING_DETAIL =
  'It was sent to the owner for approval and runs by itself once they approve it; '
  + 'the outcome is posted in this chat. Do not call it again.';

/** D-337 — the same, in a conversation that carries on once the approval is answered
 *  (`conversationCarriesOn`): the model gets the outcome then, as if the call had just returned.
 *  A step the user asked for after it waits too, one that would ask itself included, as
 *  `HELD_CARRIES_ON_MESSAGE` says. A chat under a contract keeps the words above, and its fixed
 *  reply. Model-facing: see `chat-prompt-optimization-log.md`. */
export const HELD_WRITE_CARRIES_ON_DETAIL =
  'It was sent to the owner for approval and runs by itself once they approve it. Once they '
  + 'answer, this conversation carries on by itself: you will get its outcome then, as if it had '
  + 'just returned. Until then, do not take a step that should only happen after it, or that '
  + 'needs its result, even one that would wait for approval too (it could then run first, or run '
  + 'although this one was declined); do not call it again; and do not ask them to tell you when '
  + 'it is done.';

/** D-410 slice 10 — the same, for a call its AI automation's Notify first cell holds for its time (§4.1): nobody is
 *  asked to approve it. The owner is told, and it goes by itself at its time unless they stop it; the automation's case
 *  carries on with its outcome either way. Never "approval": an item that goes was approved by no one (§3.6). */
export const HELD_FOR_ITS_TIME_DETAIL =
  'The owner is told about it first, and it runs by itself at its time unless they stop it. Once '
  + 'it runs or they stop it, this conversation carries on by itself: you will get its outcome then, '
  + 'as if it had just returned. Until then, do not take a step that should only happen after it, '
  + 'or that needs its result, even one that would wait for the owner too (it could then run first, '
  + 'or run although this one was stopped); do not call it again; and do not ask them to tell you '
  + 'when it is done.';

/** D-153 P2.C — build the channel-shaped `ExecutionSource` for a chat
 *  dispatch. Today the orchestrator's only chat surface is the local
 *  owner driving their own server (`actor: 'user_self'`); the
 *  `contracted_user` chat variant (and a self-restricted `user_self`
 *  carrying a `contract_id` — D-161 N.3) land when the full contracts
 *  substrate (open question #21) does. No `ContractSnapshot` is paired
 *  because this unrestricted `'user_self'` carries no `contract_id`
 *  (spec line 408: "user_self is the default for
 *  user / chat / messenger when the user is acting through their own
 *  client"). */
/** D-177 P5a (N.10) — `turn_id`, when supplied, rides the chat
 *  `ExecutionSource` onto every commit the dispatch writes, so the
 *  batched-approval origin unit can group same-turn holds
 *  (`deriveOriginUnit`: chat ⇒ `turn`). Optional — a source minted
 *  outside a turn boundary falls back to the `correlation_id` stand-in. */


/** Per-VALUE elision for the neutral pointer's call rendering.
 *
 *  ⛔⛔ A CHARACTER CAP ON THE WHOLE SIGNATURE DOES NOT WORK, and the first cut
 *  used one. Truncating `name({"to":…,"body":"<the note>"})` at N characters
 *  ships the FIRST N characters of the payload — the beginning of the composed
 *  body is exactly the part that identifies it, so the leak survives the cap.
 *  Measured live before this: the model reproduced a composed note verbatim
 *  WITHOUT calling recall, because the packet had handed it the text.
 *
 *  🔑 THE SPLIT IS SHORT VS LONG VALUES, which is the closest cheap proxy for
 *  READ VS EFFECT — the distinction that actually matters and that the tool
 *  surface does not expose. A read's argument is a query or an id: short, and
 *  naming it is the whole value of the pointer ("this was already looked up").
 *  An effect's argument IS the artifact: long, and reproducing it re-inlines
 *  what the pointer exists to avoid carrying. Replace this with the real
 *  classification if one ever lands. */
const NEUTRAL_ARG_VALUE_LIMIT = 40;

export const elideLongArgumentValues = (signature: string): string => {
  const open = signature.indexOf('(');
  if (open === -1 || !signature.endsWith(')')) return signature;
  const name = signature.slice(0, open);
  const raw = signature.slice(open + 1, -1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Unparseable args are dropped entirely rather than shown partially — a
    // fragment is the one thing this function exists to prevent.
    return name;
  }
  const prune = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return node.length > NEUTRAL_ARG_VALUE_LIMIT ? '…' : node;
    }
    if (Array.isArray(node)) return node.map(prune);
    if (node !== null && typeof node === 'object') {
      return Object.fromEntries(
        Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, prune(v)]),
      );
    }
    return node;
  };
  return `${name}(${JSON.stringify(prune(parsed))})`;
};

/** Env-gated (D-213 pointer arms). Unset = off, so the control arm is the
 *  default and arms differ by exactly this flag.
 *
 *  `'1'`       DIRECTIVE — names the route and tells the model to take it.
 *  `'neutral'` NEUTRAL   — states only that the calls happened, in the row's
 *                          own rendered shape with the RESULT elided. No verb,
 *                          no tool named, no instruction.
 *
 *  ⛔ THE TWO EXIST BECAUSE THE DIRECTIVE ONE AMPLIFIES IN BOTH DIRECTIONS.
 *  Measured: it recovers a composed artifact nothing else holds (332→333), and
 *  it also steers the model off a fresh read onto a stale snapshot, emailing a
 *  maintenance window that had already changed (338 arm B). The question the
 *  neutral wording asks is whether announcing EXISTENCE without prescribing a
 *  ROUTE keeps the first effect and drops the second -- or merely weakens both,
 *  which would be the more likely and less useful outcome. */
type ToolPointerMode = 'off' | 'directive' | 'neutral';
const toolPointerMode = (): ToolPointerMode => {
  const raw = process.env.RECUED_CHAT_TOOL_POINTERS;
  if (raw === '1') return 'directive';
  if (raw === 'neutral') return 'neutral';
  return 'off';
};

/** The `name(args)` half of a rendered tool row, result dropped.
 *
 *  ⚠ Scans for the paren that CLOSES the argument JSON rather than splitting on
 *  the first `): ` -- args routinely contain both parens and `": "`, and a
 *  naive split truncates mid-argument, which would put a HALF-QUOTED fragment
 *  of the caller's data into the packet. String state is tracked so a bracket
 *  inside a JSON string cannot move the depth. */
export const toolCallSignatureFromRow = (content: string): string => {
  const open = content.indexOf('(');
  if (open === -1) return content.split(':')[0]?.trim() ?? content;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = open; i < content.length; i += 1) {
    const ch = content[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return content.slice(0, i + 1);
    }
  }
  return content.slice(0, open);
};

/** The pointer block: which tools ran in the recallable window whose content is
 *  NOT in this packet. Names the ACT and the route, never the payload -- the
 *  payload is the thing recall exists to fetch, and inlining it here would make
 *  the pointer a second copy of the trim problem. */
export const buildPriorToolPointers = async (
  chatStore: ChatStore,
  definitions: ContractDefinitionStore,
  source: unknown,
  session_id: string,
  current_turn_id: string | undefined,
  now: () => number = Date.now,
): Promise<ChatPriorToolPointers | undefined> => {
  const mode = toolPointerMode();
  if (mode === 'off') return undefined;
  if (chatStore.listRecallableToolPointers === undefined) return undefined;
  try {
    // The SAME resolver the recall tool uses, so the corpus advertised here and
    // the corpus searchable there cannot drift apart.
    const scope = resolveRecallCorpusScopeForSource(source, definitions, now);
    if (scope === null) return undefined;
    const rows = await chatStore.listRecallableToolPointers({
      row_eligibility: scope.row_eligibility,
      recall_contract_id: scope.recall_contract_id,
      tool_session_id: session_id,
      exclude_turn_id: current_turn_id ?? null,
      limit: 8,
    });
    // ⛔⛔ THE HANDLE, NOT THE NAME, IS THE PROMISE. Measured while building
    // this: a search for `mail.search` returns ZERO rows, while `mail` and
    // `search` each return one -- the lexical index splits on the dot, so no
    // DOTTED tool name (which is nearly all of them) is findable as itself.
    // `renderToolRow` states the opposite in its own comment ("naming the tool
    // makes the row findable by the ACT"), and that promise is already broken
    // today, independent of this block. A pointer built on tool names would
    // therefore send the model to search a string that cannot match, and an
    // empty result reads to a model as "nothing is stored" -- the exact
    // opposite of what the pointer is for. So the pointer carries the row's
    // `item_id`, which `recall.search` accepts as an EXACT lookup, and the name
    // rides along only to say WHAT happened.
    const seen = new Set<string>();
    const calls: Array<{ tool: string; item_id: string }> = [];
    for (const r of rows) {
      const tool = toolNameFromRow(r.content);
      if (tool === undefined || seen.has(r.item_id)) continue;
      seen.add(r.item_id);
      calls.push({ tool, item_id: r.item_id });
    }
    if (calls.length === 0) return undefined;
    if (mode === 'neutral') {
      // The rows, elided. No note, no verb, no named route -- the same shape
      // the model already reads in `prior_tool_calls`, with the result gone.
      //
      // ⛔⛔ THE ARGUMENTS ARE CAPPED, AND THE FIRST CUT WITHOUT THIS CAP WAS A
      //   CONTENT LEAK, NOT A POINTER. For a READ the args are a query and
      //   naming them is the whole value ("search for X" tells the model what
      //   was already looked up). For an EFFECT THE ARGS ARE THE ARTIFACT: a
      //   send's `body` IS the composed note, so rendering the call verbatim
      //   re-inlines the exact payload the pointer exists to avoid carrying --
      //   a second copy of the trim problem, and one that ships whatever the
      //   args held (addresses, names, bodies) straight back into the packet.
      //   Measured on a live drive before the cap: the model reproduced a
      //   composed note WITHOUT calling recall at all, because the packet had
      //   handed it the text.
      // ⚠ A CHARACTER CAP IS A PROXY FOR THE DISTINCTION THAT MATTERS -- read
      //   vs effect -- which the tool surface does not currently expose. It is
      //   crude on purpose: a query survives, a composed body does not, and it
      //   cannot silently pass a large payload through. Replace it with the
      //   real classification if one ever lands.
      return {
        calls: rows.flatMap((r) => {
          const sig = elideLongArgumentValues(toolCallSignatureFromRow(r.content));
          if (sig.length === 0) return [];
          return [{ tool: `${sig}: …`, item_id: r.item_id }];
        }),
      };
    }
    return {
      note:
        'Earlier tool calls in this conversation. Their arguments and results '
        + 'are NOT in this packet. Fetch one with recall.search using its '
        + 'item_id before relying on what it contained.',
      calls,
    };
  } catch {
    // A pointer is an optimisation, never a precondition for the turn.
    return undefined;
  }
};

const buildChatExecutionSource = (
  session_id: string,
  turn_id?: string,
): ExecutionSource => ({
  channel: 'chat',
  actor: 'user_self',
  chat_session_id: session_id,
  user_id: LOCAL_CHAT_USER_ID,
  ...(turn_id !== undefined && turn_id.length > 0 ? { turn_id } : {}),
});

/** The reply to a file dropped with no words.
 *
 *  ⛔ THIS COSTS NO AI CALL, AND THAT IS THE DESIGN — not a limitation being
 *  worked around. A file arriving is not a question, so running a turn on it
 *  would spend a provider call to guess an intent the person has not stated
 *  yet, and someone dropping a receipt to file it away does not want an answer.
 *  So: store it, SAY SO, and ask. The next message carries the intent, and by
 *  then the file is already in the session — the row was appended with its
 *  attachments BEFORE this short-circuit, so the following turn's tail names it
 *  automatically. The model ends up with exactly `{file_refs, user_prompt}` on
 *  one call instead of two.
 *
 *  ⚠ "Attachment received." was the whole reply before, which is a dead end: it
 *  reports an event and invites nothing, so a person with something in mind has
 *  to guess that a follow-up would even be understood.
 *
 *  ⚠ Names come from the same live resolver the tail marker uses, but the
 *  REAL-FILENAMES-OR-NOTHING rule does NOT apply here: this string goes to a
 *  HUMAN, not to a model. A person reading "Stored 2 files" cannot hallucinate
 *  a filename from it; a model given the same shape would. Falling back to a
 *  count is therefore fine, and better than refusing to acknowledge the drop. */
/** D-172 P2 — the same words the messenger short-circuit uses, for the
 *  webclient. Shared deliberately: two surfaces phrasing "your file is stored,
 *  now tell me what to do" differently would read as two different features.
 *  ⚠ Human-facing, so a COUNT fallback is fine here — the real-filenames-or-
 *  nothing rule guards MODEL-facing copy, where a shape without values invites
 *  an invented name. */
export const wordlessDropAffordance = (
  attachments: readonly { file_id: string }[],
  names: ReadonlyMap<string, string>,
): string => {
  const named = attachments
    .map((a) => names.get(a.file_id))
    .filter((n): n is string => n !== undefined && n.length > 0);
  const subject = named.length === attachments.length && named.length > 0
    ? named.join(', ')
    : attachments.length === 1 ? 'your file' : `${attachments.length} files`;
  return `Stored ${subject}. What would you like me to do with ${
    attachments.length === 1 ? 'it' : 'them'}?`;
};

/** D-262 § B8 — a configured transcription source was reached and failed.
 *
 *  ⚠ It says the NOTE was kept, because that is the part the person can still
 *  act on, and it names transcription as what broke so they look at the
 *  transcription slot rather than at their microphone. It deliberately does not
 *  guess WHY: the provider's reason reaches the owner through Settings → Test,
 *  where the raw text is shown, and inventing a cause in a chat bubble would be
 *  worse than naming the step. */
export const voiceTranscriptionFailedAffordance = (
  attachments: readonly { file_id: string }[],
  names: ReadonlyMap<string, string>,
): string => {
  const named = attachments
    .map((a) => names.get(a.file_id))
    .filter((n): n is string => n !== undefined && n.length > 0);
  const subject = named.length === 1 ? named[0] : 'your voice note';
  return `I couldn't transcribe ${subject} — the transcription source didn't answer. `
    + 'The recording is saved. You can check it in Settings → AI / Models, or tell me what you wanted.';
};

const mediaOnlyAffordance = (
  media: NonNullable<ChannelInbound['media']>,
  names: ReadonlyMap<string, string>,
): string => {
  if (isVoiceOnlyMedia(media)) {
    return 'Voice message received. Transcription is not configured yet.';
  }
  return wordlessDropAffordance(media, names);
};

const isVoiceOnlyMedia = (media: NonNullable<ChannelInbound['media']>): boolean =>
  media.length === 1 && media[0]?.media_class === 'voice';

/** D-172 A.9 / D-262 § 2 — read ONE `data.file` record and transcribe it, or
 *  return null.
 *
 *  The single transcribe path for every surface that carries a voice note: the
 *  messenger turn (`ChannelInbound.media`) and the owner's own chat turn
 *  (`ChatTurnInput.attachments`) both land here. ⛔ A second read-transcribe
 *  chain written beside this one is how the two drift — and this one already
 *  carries the rule the second caller needs (any failure returns null, so the
 *  caller falls back to its existing wordless-drop affordance rather than
 *  inventing new failure copy).
 *
 *  ⛔ D-262 § 1 — VOICE-NESS IS DECIDED HERE, FROM THE STORED MIME. A caller's
 *  `media_class` is advisory (`composer-attachments.ts` says so in as many
 *  words: *"it must never become the value anything decides on"*), so it may
 *  narrow — keeping a 20 MB PDF from being read to discover it is not audio —
 *  but it may not decide. The record's own mime is what `file.search` returns
 *  and what this re-derives.
 *
 *  ⚠ On the messenger path the check is a no-op by construction: that mime was
 *  already server-detected through `looksLikeAudio` magic bytes at ingest, so
 *  re-deriving from the same field yields the same answer. It lives here so
 *  there is one place it can be got right. */
/** D-262 § B8 — the outcome, not just the text.
 *
 *  ⛔ "NOTHING IS SET UP" AND "WHAT YOU SET UP FAILED" ARE DIFFERENT SENTENCES.
 *  Until slice 3 both collapsed to `null` and both got the wordless-drop
 *  affordance, which was right while the fallback was a pool nobody configured.
 *  Once an owner has configured a transcription slot SPECIFICALLY so this would
 *  work, answering "Stored memo.webm. What would you like me to do with it?"
 *  talks about a file as though they had dropped one — when in fact they spoke
 *  and the thing they set up broke. */
type VoiceTranscriptionOutcome =
  | { kind: 'transcribed'; text: string }
  | { kind: 'no_source' }
  /** The stored mime says this is not audio, so the caller's `voice` claim was
   *  wrong. ⚠ NOT a failure: it is an ordinary file drop, and answering "I
   *  couldn't transcribe that" about a PDF would name the wrong problem. */
  | { kind: 'not_voice' }
  | { kind: 'failed' };

const transcribeVoiceOnlyFile = async (
  deps: VoiceTranscriptionDeps | undefined,
  record_id: string | undefined,
): Promise<VoiceTranscriptionOutcome> => {
  if (!deps || !record_id) return { kind: 'no_source' };

  try {
    const fileReadDeps = deps.getFileReadDeps?.();
    const file = fileReadDeps
      ? await handleFileRead(fileReadDeps, { record_id })
      : deps.readFile
        ? await deps.readFile(record_id)
        : null;
    if (!file) return { kind: 'failed' };
    // ⛔ § 1 — the STORED mime decides, never the caller's claim.
    if (mediaClassForMimeType(file.mime_type) !== 'voice') return { kind: 'not_voice' };
    const result = await transcribe(
      {
        audio: Buffer.from(file.bytes_b64, 'base64'),
        mime_type: file.mime_type,
        filename: file.filename,
      },
      deps.transcribeDeps,
    );
    return { kind: 'transcribed', text: result.text };
  } catch (e) {
    // ⚠ ONE code separates the two, and it is the code — never the message:
    // `AI_NO_TRANSCRIPTION_SOURCE` means no slot is configured, which is a
    // setup state rather than a breakage, and it is the only case where the
    // person has nothing to fix here.
    const code = (e as { code?: unknown } | null)?.code;
    return code === 'AI_NO_TRANSCRIPTION_SOURCE' ? { kind: 'no_source' } : { kind: 'failed' };
  }
};

const transcribeMessengerVoiceOnly = async (
  deps: VoiceTranscriptionDeps | undefined,
  media: NonNullable<ChannelInbound['media']>,
): Promise<string | null> => {
  if (!isVoiceOnlyMedia(media)) return null;
  const outcome = await transcribeVoiceOnlyFile(deps, media[0]?.file_id);
  // The messenger surface keeps its existing copy: a voice note can arrive
  // there with no slot configured (the webclient mic simply never renders), so
  // `mediaOnlyAffordance` already says the right thing for both outcomes.
  return outcome.kind === 'transcribed' ? outcome.text : null;
};

/** Internal-channel dispatch context builder. Strictly enforces the
 *  channel invariant: `internal_function_call` requires session_id +
 *  forbids mcp_token_id (asserted at the registry layer too).
 *
 *  D-153 P2.C — threads the turn's `ExecutionSource` onto the ctx so
 *  registry-routed Tier 1 `recipe.run` + Tier 2 dispatches arrive at
 *  the execute-handler with the per-cell policy gate primed. The source
 *  is the turn's REAL channel-minted identity when the caller threads
 *  one (the messenger turn passes its inbound's `(messenger ×
 *  user_self)` source, so messenger dispatches are gated under the
 *  MESSENGER cell + session-granted per Slack / Telegram thread —
 *  no longer disguised as chat); absent, the chat-shaped default
 *  stands (chat's own turns + the public `dispatch` seam's per-Tier-1
 *  callers). A contract-scoped shared-turn caller also threads its
 *  dispatch-time `ContractSnapshot`; owner chat/messenger omit it. */
const buildInternalDispatchCtx = (
  session_id: string,
  turn_id: string,
  execution_source?: ExecutionSource,
  contract_snapshot?: ContractSnapshot,
  dispatch_depth?: number,
  turn_state?: Map<string, unknown>,
  time_zone?: string,
): ChatDispatchContext => ({
  channel: 'internal_function_call' as ChatDispatchChannel,
  session_id,
  turn_id,
  ...(turn_state !== undefined ? { turn_state } : {}),
  ...(time_zone !== undefined ? { time_zone } : {}),
  // D-177 P5a — the chat turn rides the source (N.10 `turn_id` plumbing),
  // so every commit a Tier 1/2/3 dispatch writes carries its origin turn.
  // (The messenger variant carries no turn_id — its D-177 origin unit is
  // the run, per `deriveOriginUnit`'s N.10 table.)
  execution_source: execution_source ?? buildChatExecutionSource(session_id, turn_id),
  ...(contract_snapshot !== undefined ? { contract_snapshot } : {}),
  // D-160 P3 / I-7 — the turn's hop token rides beside the source so a
  // re-entrant messenger fire's tool dispatches run at their true depth.
  ...(dispatch_depth !== undefined ? { dispatch_depth } : {}),
});

/** D-196 llm_gateway-only customer usage seam. The HTTP gateway will inject one
 *  instance per admitted customer turn; owner chat, messenger, mcp_chat, and
 *  direct MCP omit it and therefore preserve their existing counting behavior.
 *
 *  This seam deliberately surrounds one top-level model-emitted tool dispatch,
 *  not registry/recipe internals. A seller-authored recipe may fan out to many
 *  ingredient calls while remaining one customer-visible `tool_call` unit. */
export interface LlmGatewayToolUsageCall {
  readonly session_id: string;
  readonly turn_id: string;
  readonly tool_name: string;
  readonly arg_values: unknown;
  readonly picker_target: ChatPickerTarget;
}

export type LlmGatewayToolUsageAdmission =
  | { readonly admitted: true }
  | {
      readonly admitted: false;
      readonly result: Extract<ChatDispatchResult, { ok: false }>;
    };

export interface LlmGatewayToolUsageMeter {
  /** Check the gateway customer's `tool_call` allowance immediately before
   *  actual local/peer dispatch. A denial returns a model-facing tool result
   *  and must not cross the dispatch boundary. */
  admit(
    call: LlmGatewayToolUsageCall,
  ): LlmGatewayToolUsageAdmission | Promise<LlmGatewayToolUsageAdmission>;
  /** Record exactly one successfully-dispatched top-level tool call. Rollup
   *  failures are observability failures and do not rewrite the tool result. */
  record(call: LlmGatewayToolUsageCall): void | Promise<void>;
  /** Cancel the admission reservation when actual dispatch fails or throws. */
  release(call: LlmGatewayToolUsageCall): void | Promise<void>;
}

/** P1.2 scaffold dispatch helper. Public so future per-Tier-1 wiring
 *  (P1.3) can call through one seam that handles broadcast emission +
 *  audit + provenance + result_ref bookkeeping.
 *
 *  **Codex P2 fold (D-137 P1.2 review).** `tier` is no longer a
 *  caller-supplied parameter — it is derived from `registry.getByName
 *  (tool_name).tier` so provenance + audit rows can never be mislabeled
 *  by future tool-loop glue. Unknown tools resolve to tier 2 (recipe-
 *  engine layer; the registry's `dispatch` returns `unknown_tool` for
 *  those). */
export interface OrchestratorDispatch {
  /** Dispatch a tool call within a turn, broadcasting the start /
   *  complete events + emitting an audit row. Returns the result for
   *  the orchestrator's tool-loop bookkeeping.
   *
   *  D-137 P4 § A.7 — `picker_target` discriminates the dispatch path:
   *    - `'self'`             → InternalToolRegistry (Tier 1/2/3 union).
   *    - (⛔ D-228 slice 5 — the `connection.mcp.<n>` route is retired
   *      via the named connection). The seam stays open: when no
   *      peer dispatcher is wired (current test harnesses), peer-
   *      target dispatches return `connection_unavailable`. */
  dispatchTool(args: {
    session_id: string;
    turn_id: string;
    /** Correlates a write proposal with an explicit verify-before-retry turn.
     * Never used as approval or dispatch authority. */
    retry_of_plan_id?: string;
    revision_of_plan_id?: string;
    /** Hard dispatch fence for explanation-only turns. Only tools explicitly
     * classified as reads may cross the registry/peer boundary. */
    read_only?: boolean;
    tool_name: string;
    arg_values: unknown;
    /** D-219 — which tool-loop ROUND emitted this call.
     *
     *  ⛔ THE ONE THING TIMESTAMPS CANNOT RECOVER. The compiler derives a
     *  flow's shape from audit rows ordered by timestamp, so two tools the
     *  model emitted TOGETHER in one round and two it emitted in sequence
     *  across two rounds are indistinguishable afterwards — both read as an
     *  ordered pair. Measured on a real llm run: the same prompt produced
     *  `mail.search+contact.search` in one round three times and
     *  `contact.search | mail.search` across two rounds once, and every one of
     *  those four turns compiled to the same kind of two-step chain.
     *
     *  That difference is the substance of what a procedure is worth learning
     *  FOR — a batched pair is one round-trip, a sequenced pair is two — so a
     *  card built without it cannot express the better shape even in principle.
     *  Absent ⇒ recorded as unknown, never guessed from proximity (§4.2 refuses
     *  structure inferred from timestamps, and this is that inference). */
    round_index?: number;
    /** D-419 — the results the model had in front of it when it wrote the message with this call: a goal's turn alone
     *  gives them. */
    results_seen?: readonly GoalRead[];
    picker_target: ChatPickerTarget;
    /** The turn's REAL channel-minted `ExecutionSource` — threaded by the
     *  turn driver so a messenger turn's dispatches are gated under the
     *  `(messenger × user_self)` cell (and session-granted per Slack /
     *  Telegram thread) rather than disguised as chat. Absent → the
     *  chat-shaped default (`buildChatExecutionSource`), preserving every
     *  pre-existing caller of this public seam. */
    execution_source?: ExecutionSource;
    /** Contract snapshot paired with a contract-bearing execution source.
     *  Gateway turns must thread both together; owner chat omits both. */
    contract_snapshot?: ContractSnapshot;
    /** D-196 gateway-only per-tool usage hook. Omitted by every other chat/MCP
     *  surface so sharing the turn engine cannot silently double-count them. */
    llm_gateway_tool_usage?: LlmGatewayToolUsageMeter;
    /** The turn's I-7 hop token (`ChannelInbound.dispatch_depth`),
     *  riding beside the source (D-160 P3) so the Gateway's
     *  `MAX_DISPATCH_DEPTH` ceiling bounds re-entrant messenger loops
     *  THROUGH tool dispatches. Absent → the execute path's depth-0
     *  default. */
    dispatch_depth?: number;
    /** Framework-owned process-local state for this cooperative turn. */
    turn_state?: Map<string, unknown>;
    /** The turn's clock zone (`ChatDispatchContext.time_zone`), set by the turn
     *  executor on every dispatch it makes. */
    time_zone?: string;
    get_retained_candidates?: () => readonly RetainedAliasCandidate[];
  }): Promise<ChatDispatchResult>;
}

/** ⛔⛔ D-228 slice 5 — `PeerDispatcher` REMOVED. It described the outbound half
 *  of the MCP scope-picker: list a peer's tools, dispatch one, read its probed
 *  signature. **It had ZERO implementors** — nothing in the tree ever
 *  constructed one — so every peer-scoped dispatch returned
 *  `connection_unavailable` in production. Specified, never built, and now
 *  unnecessary: a peer's tools are minted into a local pack and dispatch through
 *  the ordinary Self path as `recued_op_*` operations. */


export interface ChatOrchestrator {
  promptSchedules?: import('./prompt-schedules.js').PromptSchedules;
  messengerBridge?: import('./chat-messenger-bridge.js').ChatMessengerBridge;
  turnQueue?: import('./chat-turn-queue.js').ChatTurnQueue;
  /** D-419 slice 3 — the goals' own turns, each in its goal's Chat. */
  goalTurns?: import('./goals/goal-turns.js').GoalTurns;
  /** Start a turn — persists the user message, mints a turn_id, and
   *  emits a `chat.message_complete` placeholder once the turn loop
   *  completes (P1.2 ships an empty-assistant immediate ack; P1.3 fills
   *  in the main turn + the actual tool loop). */
  runTurn(input: ChatTurnInput): Promise<ChatTurnAck>;
  /** D-160 A.8 step 6 — run one `messenger` turn over the SAME
   *  `streamRegistry` (the s5 hooks) + the SAME `runChatTurn` mechanics as
   *  `runTurn`, via the framework `runStream` loop with a caller-injected
   *  messenger `Channel` (the BYO Slack/Telegram transport + webhook-inbound
   *  wiring is the deferred downstream consumer). The framework's
   *  post-`update` `out.message` delivers the final answer over the channel's
   *  transport. */
  runMessengerTurn(input: MessengerTurnInput): Promise<ChatTurnAck>;
  /** D-196 — stateless contracted-customer adapter over the SAME
   * `runChatTurn` mechanics as owner chat. It deliberately skips durable owner
   * history and owner-private middleware, projects a contract catalog, and
   * obtains a fresh snapshot for every tool dispatch. */
  runLlmGatewayTurn?(input: LlmGatewayTurnInput): Promise<LlmGatewayTurnResult>;
  /** D-160 N.5 — the ONE chat-history store both surfaces share. The
   *  orchestrator builds it once (the cache-only store over the durable
   *  ChatStore that warms `runStream`'s history reads); the messenger
   *  wiring builds its channel over THIS instance and passes it back
   *  through `MessengerTurnInput.sessionStore`, so chat and messenger
   *  are one conversation seen through two windows. */
  sessionStore: SessionStateStore;
  /** Expose the dispatch seam so per-Tier-1 wiring in P1.3 can
   *  invoke through the same audit + broadcast envelope. */
  dispatch: OrchestratorDispatch;
}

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
    // Audit failures are observability-only; never abort the turn.
  }
};

const safeBroadcast = (
  broadcast: ChatBroadcastEmitter | undefined,
  event: BroadcastChatEvent,
): void => {
  if (!broadcast) return;
  try {
    broadcast.emit(event);
  } catch {
    // Broadcast failures are observability-only; never abort the turn.
  }
};

/** Resolve the model-pref discriminator on a turn. Falls back to the
 *  bare comfort layer `'byok'` (D-191: "local" is no longer a routing
 *  layer); ignores garbage input. */
const resolveModelPref = (
  session: ChatSession | null,
  override?: { current: string },
): ChatModelRoutingLayer => {
  if (override && isChatModelRoutingLayer(override.current)) {
    return override.current;
  }
  if (session && isChatModelRoutingLayer(session.model_routing.current)) {
    return session.model_routing.current;
  }
  return 'byok';
};

/** § A.14 slot-aware chat routing — resolve the BYOK slot capability hint on
 *  a turn: a per-turn override wins, else the session's stored hint, else
 *  `undefined` (the turn uses its default tier). The hint selects WHICH BYOK
 *  slot resolves (D-191: routing is `slot_1`/`slot_2`/`free_pool` — there is
 *  no force-local layer). */
const resolveModelHint = (
  session: ChatSession | null,
  override?: { model_hint?: unknown },
): ChatModelHint | undefined => {
  if (override && isChatModelHint(override.model_hint)) {
    return override.model_hint;
  }
  if (session && isChatModelHint(session.model_routing.model_hint)) {
    return session.model_routing.model_hint;
  }
  return undefined;
};

/** D-191 Phase 6 — resolve the picked slot key on a turn: a per-turn override
 *  wins, else the session's stored `source_id`, else undefined. Only a valid
 *  `ChatModelSourceId`; the turn pins `slot_1`/`slot_2` at the matcher
 *  (`free_pool` / undefined → no pin, normal routing). */
const resolveModelSourceId = (
  session: ChatSession | null,
  override?: { source_id?: unknown },
): ChatModelSourceId | undefined => {
  if (override && isChatModelSourceId(override.source_id)) {
    return override.source_id;
  }
  if (session && isChatModelSourceId(session.model_routing.source_id)) {
    return session.model_routing.source_id;
  }
  return undefined;
};

/** Resolve the tier discriminator for a Self-picker tool dispatch.
 *  Tier 2 / Tier 3 enumeration lands in Wave 2; P1.2 maps all known
 *  Tier 1 names to tier 1 + everything else to tier 2 (recipe
 *  lookups) as a placeholder. P1.3 widens this against the registry's
 *  `getByName(name)?.tier` once Tier 2 + Tier 3 entries surface. */
const resolveTier = (
  registry: InternalToolRegistry,
  tool_name: string,
): 1 | 2 | 3 => {
  const entry = registry.getByName(tool_name);
  if (entry) {
    return entry.tier;
  }
  // Conservative fallback — names not in the registry surface a Tier 2
  // dispatch shape (the audit consumer treats unknown_tool below).
  return isTier1ToolName(tool_name as Tier1ToolName) ? 1 : 2;
};

/** D-137 P1.4 — Project recent chat history into the main-turn
 *  `chat_tail` shape. Tail length is the local `CHAT_TAIL_LIMIT` (=3);
 *  ⛔ it is **ROWS**, not pairs — `listRecentConversational(session_id, N)`
 *  takes N user/assistant ROWS, assistant replies included. This comment said
 *  "pairs" for a long time and was wrong; the difference decides whether a
 *  given turn is still in context, so it is worth being exact about.
 *  Tool/system rows are dropped (those carry provenance + state shifts, not
 *  conversational context).
 *
 *  Codex P1.4 review P2 fold — `ChatVaultLockedError` is a signal
 *  (the user's vault has been re-locked) NOT a transient storage
 *  error. Rethrow it so the orchestrator surface fails the turn
 *  cleanly instead of silently sending a degraded packet to the AI.
 *  Any other read failure (corrupt row, transient IO) still degrades
 *  to an empty tail — the substrate stays reachable on data-quality
 *  issues without losing the turn entirely. */
/** ⚗ BENCH-ONLY OVERRIDE, and the reason it exists is that "just carry more
 *  transcript" is the honest COMPETITOR to any retrieval-side fix here — but it
 *  was unmeasurable while this was a bare `const`, so the A/B could only compare
 *  the index against itself-with-a-filter and never against the alternative a
 *  reviewer would actually propose.
 *
 *  ⛔ NOT A PRODUCT KNOB. Read once at module load, clamped, and absent/invalid
 *  resolves to the shipped 3 — an arm sets it, nothing else does. Raising it in
 *  production is a per-turn token cost that grows with session length, which is
 *  precisely the quantity the third arm exists to price. */
const CHAT_TAIL_LIMIT = ((): number => {
  const raw = process.env.RECUED_CHAT_TAIL_LIMIT;
  if (raw === undefined) return 3;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n >= 1 && n <= 200 ? n : 3;
})();

interface BuiltChatTail {
  readonly messages: ReadonlyArray<ChatTailMessage>;
  /** Exact durable rows represented by `messages`, kept server-private. */
  readonly item_ids: readonly string[];
  /** 2026-11-21 — the newest row is an answer marked `reached_round_limit` (its turn stopped at its round limit). */
  readonly last_reached_round_limit?: true;
}

/** D-172 P2 — resolve attached `data.file` ids to their CURRENT filenames.
 *
 *  ⛔ RESOLVED LIVE, NEVER DENORMALIZED ONTO THE MESSAGE ROW. Storing the name
 *  beside the id at append time would be cheaper per turn and wrong in the one
 *  case that matters: a file the owner has since deleted would still be named
 *  in the tail, and the model would confidently offer to attach an id that
 *  resolves to nothing. Resolving live means a deleted file simply stops
 *  appearing — the model cannot name what is gone. */
export type ChatFileNameResolver = (
  file_ids: readonly string[],
) => ReadonlyMap<string, string>;

/** ⛔ REAL FILENAMES OR NOTHING. The substrate-bench measured that giving a
 *  model SHAPE WITHOUT VALUES multiplies fabrication odds ~5.5× — it fills the
 *  slot it can see. So a bare "[2 files attached]" marker would be worse than
 *  silence: it announces files and invites invented names. A file whose record
 *  does not resolve is therefore OMITTED from the marker rather than listed as
 *  a bare id.
 *
 *  The id rides alongside the name because naming is the whole point: the model
 *  can pass it straight to a recipe that takes files without a lookup round-trip.
 *  Reading the CONTENT still requires the Gateway-gated `data-file-read`. */
export const renderAttachmentMarker = (
  attachments: readonly { file_id: string }[],
  names: ReadonlyMap<string, string>,
): string => {
  const named = attachments
    .map((a) => ({ id: a.file_id, name: names.get(a.file_id) }))
    .filter((a): a is { id: string; name: string } => a.name !== undefined);
  if (named.length === 0) return '';
  const list = named.map((a) => `${a.name} (${a.id})`).join(', ');
  return `\n[files attached to this message: ${list}]\nAttachment references are complete stored file_ref values. Copy the entire value inside parentheses, including file:. These files are already stored.`;
};

/** D-417 (F3) — the stored files a message carries, each with how it came. */
const attachedFilesOf = (attachments: readonly { file_id: string }[],
  resolve: ChatOrchestratorDeps['resolveFileOrigins']): AttachedFile[] => {
  const origins = resolve?.(attachments.map(({ file_id }) => file_id));
  return attachments.flatMap(({ file_id }) => {
    const origin = origins?.get(file_id);
    return origin === undefined ? [] : [{ file_id, origin }];
  });
};

const resolvedAttachmentRefs = (attachments: readonly { file_id: string }[], names: ReadonlyMap<string, string>) =>
  attachments.flatMap(file => /^file:[0-9a-f]{32}$/.test(file.file_id) && names.has(file.file_id)
    ? [{ file_ref: file.file_id, filename: names.get(file.file_id)! }] : []);

/** D-338 — how much of a quoted message rides with the row that quoted it. */
export const TAIL_QUOTE_MAX_CHARS = 2_000;

/** D-338 — what each windowed row quoted, by the quoted message's id.
 *
 *  ⛔ A QUOTE LASTED ONE TURN. The stored row keeps a reference, not the text
 *  (`appendMessage` refuses to copy it into content), and the window renders the
 *  stored text — so the turn after a quoted reply saw the reply and its answer,
 *  never what was quoted. For a notice that was all of it: a notice is never in
 *  the window itself. Now a row's quote rides with it while the row is in the
 *  window and leaves with it, so the bound is the window: at most one quote per
 *  row, capped at {@link TAIL_QUOTE_MAX_CHARS}.
 *
 *  A quoted message already in the window is not repeated. A target that is gone
 *  (deleted, or a role no reader may quote) adds nothing. */
const tailQuotes = async (
  chatStore: ChatStore,
  session_id: string,
  selected: readonly ChatMessage[],
): Promise<ReadonlyMap<string, { role: ChatMessage['role']; text: string }>> => {
  const inWindow = new Set(selected.map((m) => m.id));
  const quotes = new Map<string, { role: ChatMessage['role']; text: string }>();
  for (const m of selected) {
    const reference = m.reply_to;
    if (!reference || !('message_id' in reference)) continue;
    const id = reference.message_id;
    if (inWindow.has(id) || quotes.has(id)) continue;
    let target: ChatMessage | undefined;
    try {
      const page = await chatStore.listMessagePage(session_id, 1, undefined, { around_message_id: id });
      target = page.messages.find((t) => t.id === id
        && (t.role === 'user' || t.role === 'assistant' || t.role === 'notice'));
    } catch (error) {
      // A sealed vault and a mis-wired store are the tail's to report; a quote
      // that cannot be read costs only itself, never the window it rides in.
      if (error instanceof ChatVaultLockedError || error instanceof TypeError) throw error;
      continue;
    }
    if (target === undefined) continue;
    const chars = Array.from(target.role === 'notice' ? noticeQuoteText(target) : target.content);
    quotes.set(id, {
      role: target.role,
      text: chars.length > TAIL_QUOTE_MAX_CHARS ? `${chars.slice(0, TAIL_QUOTE_MAX_CHARS).join('')}…` : chars.join(''),
    });
  }
  return quotes;
};

/** ⚠ EXPORTED FOR THE SEAM TEST, and that is not incidental. `renderAttachmentMarker`
 *  is a pure function with its own tests — and those tests pass whether or not
 *  anything CALLS it. A marker function nobody invokes is the same
 *  built-typed-tested-and-unreachable shape that has bitten this codebase
 *  repeatedly, so the join is covered here rather than assumed. */
export const buildChatTail = async (
  chatStore: ChatStore,
  session_id: string,
  resolveFileNames?: ChatFileNameResolver,
): Promise<BuiltChatTail> => {
  try {
    // Bounded read: the last CHAT_TAIL_LIMIT conversational rows, selected and
    // role-filtered in SQL. This used to be `listMessages` + a JS slice, which
    // read and DECRYPTED the whole session on every turn to use three rows —
    // so per-turn cost grew with conversation length (12.3ms at 2000 turns).
    //
    // ⚠ The role filter below is kept as defence in depth, NOT as the
    // guarantee: the SQL already restricts to user/assistant. It is here
    // because `ChatMessage.role` is the wide type and narrowing it with a cast
    // would silence exactly the check that would catch the query drifting.
    // Three rows — the filter costs nothing.
    const selected = (await chatStore.listRecentConversational(
      session_id,
      CHAT_TAIL_LIMIT,
    )).filter(
      (m): m is ChatMessage & { role: 'user' | 'assistant' } =>
        m.role === 'user' || m.role === 'assistant',
    );
    // D-172 P2 — name the files this window carries. Without it the model is
    // never told a dropped file exists at all: attachments are persisted on the
    // row and were dropped here, so the ONLY file that ever reached a model was
    // the voice-only transcript. ⚠ The tail is CHAT_TAIL_LIMIT rows, so this is
    // the recent window by construction — anything older is `file.search`'s job,
    // which is the same split on purpose.
    const attachedIds = [
      ...new Set(selected.flatMap((m) => (m.attachments ?? []).map((a) => a.file_id))),
    ];
    const names = attachedIds.length > 0 && resolveFileNames !== undefined
      ? resolveFileNames(attachedIds)
      : new Map<string, string>();
    const quotes = await tailQuotes(chatStore, session_id, selected);

    return {
      messages: selected.map((m) => {
        const marker = m.attachments && m.attachments.length > 0
          ? renderAttachmentMarker(m.attachments, names)
          : '';
        // Appended to the model's COPY of the turn only — `selected` is
        // mapped, never mutated, so nothing is written back to the stored
        // message and chat history still renders what the person typed.
        const content = marker.length > 0 ? `${m.content}${marker}` : m.content;
        const quote = m.reply_to && 'message_id' in m.reply_to ? quotes.get(m.reply_to.message_id) : undefined;
        return {
          role: m.role,
          // D-338 — a row that quoted something keeps it while the row is in the
          // window, in the shape the quoting turn itself sent.
          content: quote ? JSON.stringify({ reply_to: quote, message: content }) : content,
        };
      }),
      item_ids: selected.map((m) => m.id),
      ...(selected.at(-1)?.role === 'assistant' && selected.at(-1)?.reached_round_limit === true
        ? { last_reached_round_limit: true as const } : {}),
    };
  } catch (e) {
    if (e instanceof ChatVaultLockedError) {
      // Locked vault is a load-bearing user state, not a transient
      // read failure. Surface it to the orchestrator's runTurn caller
      // so the rpc handler can map to a clean 401/locked error envelope
      // rather than processing a turn against a vault the user has
      // since re-locked.
      throw e;
    }
    // ⛔ A PROGRAMMING ERROR MUST NOT DEGRADE TO "no recent context". The
    // degradation below is for DATA problems — a corrupt row, transient IO —
    // where losing the tail beats losing the turn. A `TypeError` here means the
    // store handed us something that is not the interface (a hand-rolled double
    // missing `listRecentConversational`, a mis-wired dep), and swallowing that
    // ships a chat where the model silently sees no history: every turn reads
    // like the first one, and nothing anywhere reports it.
    if (e instanceof TypeError) throw e;
    return { messages: [], item_ids: [] };
  }
};

export const createChatOrchestrator = (
  deps: ChatOrchestratorDeps,
): ChatOrchestrator => {
  const now = deps.now ?? Date.now;
  const mintId = deps.mintId ?? randomUUID;
  /** D-410 slice 3 — the emails each AI automation's turn was handed, by turn: the only mail it reads, with the earlier
   *  ones of their conversation (`aiAutomationTurnAdmitsCall`). Kept for the newest turns only; a turn not here reads none. */
  const aiAutomationAttached = new Map<string, ReadonlyArray<{ readonly slug: string; readonly record_id: string }>>();
  const noteAiAutomationAttached = (
    turn_id: string,
    refs: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
  ): void => {
    aiAutomationAttached.delete(turn_id);
    aiAutomationAttached.set(turn_id, refs.map(({ slug, record_id }) => ({ slug, record_id })));
    while (aiAutomationAttached.size > 512) aiAutomationAttached.delete(aiAutomationAttached.keys().next().value!);
  };
  const selfDisplayName = deps.selfDisplayName ?? 'Self';
  /** D-343 slice 3 — the items of the days a quoted Agenda is about, with their refs, read as the
   *  turn's own situation.query reads them. A private one is named as the Agenda names it. */
  /** D-343 — a `work.update`'s bare id as its qualified id when the row is Recued's own. */
  /** A held `work.update` of a task's due date: the date it had, for its approval. */
  const dueBeforeOf = (tool: string, args: unknown): number | null | undefined => {
    const call = args !== null && typeof args === 'object' ? args as { kind?: unknown; id?: unknown; due_at?: unknown; clear_due_at?: unknown } : undefined;
    if (tool !== 'work.update' || call?.kind !== 'task' || typeof call.id !== 'string' || (call.due_at === undefined && call.clear_due_at !== true)) return undefined;
    try { return deps.taskDueBefore?.(call.id); } catch { return undefined; }
  };
  const withLocalWorkId = (tool: string, args: unknown, qualify: ChatOrchestratorDeps['localWorkId']): unknown => {
    if (tool !== 'work.update' || qualify === undefined || args === null || typeof args !== 'object' || Array.isArray(args)) return args;
    const { kind, id } = args as { kind?: unknown; id?: unknown };
    if (typeof kind !== 'string' || typeof id !== 'string' || id.startsWith('we1:')) return args;
    let qualified: string | undefined;
    try { qualified = qualify(kind, id); } catch { qualified = undefined; }
    return qualified !== undefined ? { ...(args as Record<string, unknown>), id: qualified } : args;
  };
  /** D-343 (2026-11-14) — the closings each conversation is in the middle of. */
  const openClosings = createOpenClosings(now, async (session_id, quote) =>
    dayRecordWaits(await deps.planApprovalStore?.listPending(session_id) ?? [], quote.from),
  // 2026-12-02 — and whether its day is recorded, for the turns after a target close's record (`closingRecordedNote`).
  (quote) => (deps.getClosingRecords?.()?.recorded(quote.from, resolveChatTimeZone(undefined, deps.serverTimeZone?.())) ?? []).length > 0);
  /** 2026-12-27 (D-343 §10.68) — the evening's question that stands unanswered in a conversation notices go to, for a message
   *  the owner typed there (`standingEveningOf`). A chat that began after the question went out, by this very message, does not
   *  hold it (D-338 §17): "Your day" keeps every one that went out. */
  const standingEveningIn = (session_id: string, zone: string) => async (): Promise<StandingEvening | undefined> => {
    if (deps.noticesHere?.(session_id) !== true) return undefined;
    const noticesOf = async (id: string) => {
      const { messages } = await deps.chatStore.listMessagePage(id, EVENING_LOOKBACK);
      return { notices: messages.filter((row) => row.role === 'notice').map((row) => ({ text: noticeQuoteText(row), ts: row.ts })),
        began: messages.length < EVENING_LOOKBACK ? messages[0]?.ts : undefined };
    };
    const { notices, began } = await noticesOf(session_id);
    const asked = notices.length > 0 || began === undefined || session_id === APP_DAY_SESSION_ID ? notices
      : (await noticesOf(APP_DAY_SESSION_ID)).notices.filter(({ ts }) => ts <= began);
    return standingEveningOf(asked, assetDateAt(now() - EVENING_ENDS_MS, zone),
      (day, since) => (deps.getClosingRecords?.()?.recorded(day, zone) ?? []).some((record) => record.recorded_at >= since));
  };
  /** 2026-12-24 (D-347 §17) — a conversation's notes as a turn reads and saves them: in "Your day", by their day. */
  const notesOf = (session_id: string, turn: { readonly closing?: ClosingStatements | undefined; readonly time_zone?: string | null | undefined;
    readonly carries_on: boolean }): ChatNotes => {
    const time_zone = resolveChatTimeZone(turn.time_zone ?? undefined, deps.serverTimeZone?.());
    return chatNotesOf(deps.chatStore, session_id, { ...(turn.closing !== undefined ? { closing: turn.closing } : {}), carries_on: turn.carries_on,
      now: now(), time_zone, recorded: (day) => (deps.getClosingRecords?.()?.recorded(day, time_zone) ?? []).length > 0 });
  };
  /** D-343 (the owner, 2026-11-14) — each conversation's closing brief still being written after its
   *  reply went out (`after_reply`). The reply is sent first; the conversation's next turn, which
   *  reads that brief, waits for it, though the queue already counts the turn done. */
  const foldsInFlight = new Map<string, { readonly done: Promise<void>; readonly supersede: () => Promise<void> }>();
  const afterReply = (session_id: string, result: Pick<RunChatTurnResult, 'after_reply' | 'supersede_after_reply'>): void => {
    if (result.after_reply === undefined) return;
    const supersede = result.supersede_after_reply;
    const running: Promise<void> = result.after_reply().catch(() => { /* it never rejects; nothing to tell */ })
      .finally(() => { if (foldsInFlight.get(session_id)?.done === running) foldsInFlight.delete(session_id); });
    foldsInFlight.set(session_id, { done: running, supersede: supersede ?? (() => running) });
  };
  /** D-343 (the owner, 2026-11-14: "stop the quick follow-ups from waiting") — a turn starting while
   *  the last one's brief is written takes it over: the last turn's results ride in raw and this turn
   *  folds them with its own, so it does not wait ~30 s for the brief's model call. */
  const takeOverFold = async (session_id: string): Promise<void> => {
    const inflight = foldsInFlight.get(session_id);
    if (inflight !== undefined) await inflight.supersede().catch(() => inflight.done);
  };
  const closingItemsFor = (source: ExecutionSource, zone: string) => async (quote: ClosingQuote,
    /** 2026-12-13 (D-342 §77) — the items the close's first turn listed, for a note after it: kept, as they stand now. */
    kept?: readonly ClosingItem[]): Promise<ClosingItem[] | undefined> => {
    const access = deps.getSituationAccess?.();
    if (access === undefined) return undefined;
    const result = await access.read({ time: quote.from === quote.to ? quote.from : { first_day: quote.from, last_day: quote.to } }, source, undefined, zone);
    const seen = new Set<string>(); const items: ClosingItem[] = [];
    // D-340 slice 5 — a notice from a stream that includes private items named them: so does its note.
    const names = access.namesPrivateIn(quote.title);
    // The day an item is due or takes place, on the owner's clock.
    const dayOf = (item: { readonly when: { readonly value: { readonly from: number } | null }; readonly when_day?: string }): { due?: string } => {
      const from = item.when.value?.from; const due = item.when_day ?? (from !== undefined ? assetDateAt(from, zone) : undefined);
      return due !== undefined ? { due } : {};
    };
    const overdue: ClosingItem[] = [];
    for (const item of result.clusters.flatMap((cluster) => cluster.items)) {
      const key = JSON.stringify([item.ref.collection, item.ref.id, item.ref.field ?? null]);
      // 2026-12-21 (D-343 §10.52) — not what a reminder brought in ahead of its day: the notice leaves it off.
      // 2026-12-25 — nor a lent thing due back: its return is recorded on its own page, so the notice leaves it off too.
      if (item.kind === 'asset_state' || item.kind === ASSET_LOAN_KIND || seen.has(key) || !closingItemDue(item, quote, zone)) continue;
      // 2026-12-27 (D-343 §10.67) — nor, in the evening, ask about what was due before its day: the notice leaves that off
      //   too. A record may still cite it: a task among the open ones below, anything else beside them.
      if (isEveningNotice(quote) && closingItemBefore(item, quote, zone)) {
        if (item.ref.collection === 'task' || (!names && access.isPrivate(item))) continue;
        seen.add(key); overdue.push({ title: item.what.value ?? item.kind, ref: item.ref, ...dayOf(item) }); continue;
      }
      seen.add(key);
      items.push({ title: !names && access.isPrivate(item) ? 'Reminder in Yours' : item.what.value ?? item.kind, ref: item.ref });
    }
    // D-343 slice 4 — the evening notice also asks about the pursuits the owner marked for it, named
    // as it names them, so a record can cite one and one left out is asked about.
    // 2026-11-30 (the season drive) — each with its progress as it stands, and the owner's other pursuits
    // beside them, never asked about, for a record to cite (`cite_only`): one the chat had just made was
    // recorded with no item every evening, and "15 km!" was not seen as past 13.
    if (isEveningNotice(quote)) {
      const pursuits = access.closingPursuits?.(source, quote.from)
        ?? (access.eveningPursuits?.(source) ?? []).map(pursuit => ({ ...pursuit, evening: true, progress: undefined as string | undefined,
          past_date: undefined as string | undefined, has_target: undefined as true | undefined, early_target: undefined as true | undefined,
          milestone_of: undefined as { name: string; private: boolean } | undefined,
          date_asked: undefined as string | undefined, rhythm_asked: undefined as 'weekly' | 'slowly' | undefined,
          morning_step: undefined as string | undefined }));
      const cite: ClosingItem[] = [];
      for (const pursuit of pursuits) {
        const key = JSON.stringify([pursuit.ref.collection, pursuit.ref.id, null]);
        if (seen.has(key)) continue;
        seen.add(key);
        const hidden = pursuit.private && !names;
        // 2026-12-02 (the year time-lapse) — and the target date the evening asks how it went by, once it has come.
        const line: ClosingItem = { title: hidden ? 'Pursuit in Yours' : pursuit.title, ref: pursuit.ref,
          ...(!hidden && pursuit.progress !== undefined ? { progress: pursuit.progress } : {}),
          ...(pursuit.past_date !== undefined ? { past_date: pursuit.past_date } : {}),
          // 2026-12-02 — and whether it works toward a number (`attributes.target`).
          ...(pursuit.has_target ? { has_target: true as const } : {}),
          // 2026-12-20 (D-342 §92) — or a number its date is still to come for.
          ...(pursuit.early_target ? { early_target: true as const } : {}),
          // 2026-12-15 (D-342 §80) — and, for a milestone, its pursuit, a private one named as the close names it.
          ...(pursuit.milestone_of !== undefined
            ? { milestone_of: hidden || (pursuit.milestone_of.private && !names) ? 'Pursuit in Yours' : pursuit.milestone_of.name } : {}),
          // 2026-12-16 (D-342 §84 slice 4) — and the date the notice asked whether it still stands.
          ...(pursuit.date_asked !== undefined ? { date_asked: pursuit.date_asked } : {}),
          ...(pursuit.rhythm_asked !== undefined ? { rhythm_asked: pursuit.rhythm_asked } : {}),
          // 2026-12-22 (D-343 §10.54) — and the step this morning gave it, unless it is hidden.
          ...(!hidden && pursuit.morning_step !== undefined ? { morning_step: pursuit.morning_step } : {}) };
        (pursuit.evening ? items : cite).push(line);
      }
      if (cite.length > 0) Object.assign(items, { cite_only: cite });
      // 2026-12-07 (D-343 §10.43; the owner: "go ahead", to "Close the day ticks off only tasks on that day's list") — and
      //   the owner's open tasks that are not the day's (due another day, or with no date), never asked about either, for a
      //   record of one they did all the same to cite: its record as done ticks it off. The day's read lists only the tasks
      //   due that day and the overdue ones, so the §36 season drive's podcast, due on the Sunday and listened to on the
      //   Saturday, had no ref to cite. A task for a private pursuit only when the notice names private items: under
      //   another name, nothing they say would match it.
      const tasks: ClosingItem[] = [];
      for (const task of access.closingTasks?.(source, quote.from) ?? []) {
        const key = JSON.stringify([task.ref.collection, task.ref.id, null]);
        if (seen.has(key) || (task.private && !names)) continue;
        seen.add(key);
        tasks.push({ title: task.title, ref: task.ref, ...(task.due !== undefined ? { due: task.due } : {}) });
      }
      // 2026-12-24 (D-343 §10.61) — and the bills and other commitments due soon after the day, by their day among those
      //   tasks: a bill is mostly paid before it is due. Read as the day is, so what a record already stands for, what the
      //   owner may not read and what is private are left out the same way. A read that fails costs the close nothing.
      const ahead: ClosingItem[] = [];
      const first = addDays(quote.to, 1); const last = addDays(quote.to, CITE_AHEAD_DAYS);
      if (first !== null && last !== null) {
        const soon = await access.read({ time: { first_day: first, last_day: last } }, source, undefined, zone).catch(() => undefined);
        for (const item of soon?.clusters.flatMap((cluster) => cluster.items) ?? []) {
          const key = JSON.stringify([item.ref.collection, item.ref.id, item.ref.field ?? null]);
          if (!doneBeforeItsDay(item) || seen.has(key) || (!names && access.isPrivate(item))) continue;
          seen.add(key);
          ahead.push({ title: item.what.value ?? item.kind, ref: item.ref, ...dayOf(item) });
        }
      }
      const open = withDueAhead(tasks, [...overdue, ...ahead], quote.from);
      if (open.length > 0) Object.assign(items, { cite_tasks: open });
    }
    // 2026-12-13 (D-342 §77; the owner: "do #3") — a note after the close's first turn lists that turn's items, each as it
    //   stands now, and a pursuit of them ended since, marked so: the read above lists only those still worked toward.
    let listed: ClosingItem[] = items;
    if (kept !== undefined) {
      const day = kept as ClosingDay;
      const gone = [...new Set([...kept, ...(day.cite_only ?? []), ...(day.cite_tasks ?? [])]
        .filter((item) => item.ref.collection === 'asset' && item.ref.field === undefined && !seen.has(JSON.stringify([item.ref.collection, item.ref.id, null])))
        .map((item) => item.ref.id))];
      const endings = new Map((gone.length > 0 ? access.endedPursuits?.(source, gone) ?? [] : []).map((pursuit) => [pursuit.ref.id, pursuit.ended_as] as const));
      listed = keptClosingItems(kept, items, endings) as ClosingItem[];
    }
    // D-343 (2026-11-15) — what is already recorded for the day, from whichever conversation recorded
    // it, so a second close (Telegram, then the app) asks about none of it again. One day only.
    if (quote.from !== quote.to) return listed;
    let recorded: ReturnType<NonNullable<ReturnType<NonNullable<ChatOrchestratorDeps['getClosingRecords']>>>['recorded']> = [];
    try { recorded = deps.getClosingRecords?.()?.recorded(quote.from, zone) ?? []; } catch { recorded = []; }
    return recorded.length > 0 ? withRecorded(listed, recorded) as ClosingItem[] : listed;
  };

  // D-160 — the framework substrate the chat turn runs THROUGH.
  // The channel carries the generic streaming delta (the `TurnExecutor`
  // closure's `ctx.out.token` → sink → bus) + the framework's out-stream
  // projection; its bus is the orchestrator's own broadcast emitter (the
  // sink emits exactly that shape), so token deltas land on the same
  // D-121 bus as the rich direct emits. `deliverFinalMessage: false`
  // keeps `chat.message_complete` owned by the RICH finalize below (it
  // carries the full ChatMessage row that the channel — holding only the
  // assistant text mid-stream — cannot). The cache-only session store
  // warms `runStream`'s history read; durable rows stay owned by the
  // finalize. Built once; `preload` per turn rebuilds the per-session cache.
  const streamChannelBus = deps.broadcast ?? { emit: () => {} };
  const { channel: streamChannel, sessionStore: streamSessionStore } =
    createServerChatChannel({
      bus: streamChannelBus,
      chatStore: deps.chatStore,
      userId: LOCAL_CHAT_USER_ID,
      deliverFinalMessage: false,
    });

  // D-160 Stage 3 (N.9 / A.8 step 3) — the turn concerns are REGISTERED
  // HOOKS over the shared `state`: build the source-binding adapters from
  // the live first-party registry + the existing per-pair stores, and
  // register them so `runStream` drives them at each lifecycle hook
  // (`standing-instructions` Checkpoint 1 + `scope-search` + `correction-
  // learning` in the before-turn phase; `standing-instructions` Checkpoint 2
  // + `confidence-shape` + `personal-recipes` in the after-turn phase). Each
  // adapter honours the first-party registry's enabled-state + no-ops without
  // its source getter; `scope-search` / `confidence-shape` (A.8 step 5) are
  // bound but FAITHFUL NO-OPS on the live chat path BY DESIGN — the turn-level
  // `getScopeSearchInput` producer is a two-sided seam (no pre-AI intent
  // signal in single-stage + no consumer of the results; the productive
  // fan-out runs at TOOL level in `chat-tool-handlers.ts`). See the
  // `getScopeSearchInput` dep doc above + `chat-stream-middleware.ts`'s
  // file-header block. The source adapters are built only when a `middlewareRegistry`
  // is wired — absent it (the dbless test harness / pre-LLM-config boot
  // path) the registry carries only the always-built `catalog` hook (A.8
  // step 4, below) + any PII bookends; `runStream` still drives them.
  // D-167 P5 S4 — the always-on PII bookends' source bindings. Built whenever
  // a session alias-ledger store is wired, INDEPENDENT of the first-party
  // registry (the bookends are never gated on a per-middleware enabled-state).
  // Aliasing is UNCONDITIONAL — there is no egress posture to resolve (D-191
  // retired force-local routing; the per-turn picker is the routing control,
  // and the reversible alias travels with the data whichever way the turn
  // routes).
  const piiHookDeps: PiiEgressHookDeps | undefined = deps.piiLedgerStore
    ? {
        ledgerStore: deps.piiLedgerStore,
        ...(deps.piiOwnsLlmEgress ? { ownsLlmEgress: deps.piiOwnsLlmEgress } : {}),
        ...(deps.fieldPrivacyResolver
          ? { resolver: deps.fieldPrivacyResolver }
          : {}),
        ...(deps.getContactKnownValueIndex
          ? { getContactKnownValueIndex: deps.getContactKnownValueIndex }
          : {}),
        // D-213 §3.8 — the scoped-join contributor. No cache to wire: a joined
        // piece is bounded by construction, so the LRU/frontier substrate the
        // whole-session reharvest needed is gone.
        createCandidateContributor: (session_id: string) =>
          createCandidateContributor({
            owner_session_id: session_id,
            store: deps.chatStore,
            now,
          }),
        getRecallJoinedPieces: recallJoinedPieces,
        hasRegisteredRecall: hasRegisteredRecallResult,
        // D-167 — deterministic slot ordering. Wired off the SAME chat store,
        // independent of the candidate cache: the numbering must be stable on
        // every turn, not only on turns that recall.
        seedAliasSlotOrdering: createChatPiiSlotOrderingSeeder({
          store: deps.chatStore,
        }),
      }
    : undefined;

  // D-160 A.8 step 4 — the catalog projection the `catalog` before-turn
  // hook DECIDES. This is the FORMER inline before-turn catalog gather (the
  // post-capability-filter Tier 1/2/3 union → AI-facing `available_tools`),
  // lifted behind a closure the stream adapter calls so the catalog becomes
  // a registered hook (not an inline call). Pure over the per-pair deps
  // (`registry` / `annotationProvider`)
  // + the per-turn picker target; the hook writes the result to shared
  // `state`, the executor ENACTs it. The D-164 P3 6-section catalog
  // substrate is the salvage path that replaces this projection's internals
  // later — this slice establishes the wiring (catalog source depends on the
  // picker target per D-137 P4 § A.7: self → local Tier 1/2/3 union; peer →
  // the peer's already-classified projection, NO self fallback / local
  // gates).
  // Lever-2 — the static fallback projection (absent dep → launch baseline,
  // full arg_schema per entry). Per-slot: `resolveTurnProjection` resolves the
  // projection from the TURN's source (turn-fixed → still turn-invariant /
  // D-164 prefix-safe); the `catalog` before-turn hook receives it per turn.
  const catalogProjection = deps.catalogProjection ?? DEFAULT_CHAT_CATALOG_PROJECTION;
  const resolveTurnProjection = (
    source: ChatModelSourceId | undefined,
  ): ChatCatalogProjectionConfig =>
    deps.catalogProjectionForSource
      ? deps.catalogProjectionForSource(source)
      : catalogProjection;
  // D-225 § 9.8.1 — the turn's `source` arrives per CALL (this closure is bound
  // at orchestrator construction, where no turn exists yet), so the raw-op half
  // of the catalog can be derived from the caller's contract.
  /** The turn's grant-decided entries before any projection: the catalog's, and (D-337 slice W) the
   *  recipe tools a continuation carries are picked from them. */
  const catalogEntriesFor = (source: ExecutionSource | undefined): ToolEntry[] => {
    // ⛔ BEFORE ANY ENTRY IS READ. This surface serves ONE tenant — the owner —
    // and a contracted source arriving here is a routing error, not a request
    // for a narrower catalog. The `: registryEntries` fallthrough below is
    // UNFILTERED, so without this a door would receive the whole registry.
    // D-410 — except an AI automation's own turn: the owner's automation, no second tenant. It is offered its own
    // tools alone, picked from these, and its dispatch refuses every other (§7, §15.1). Only a reactive, system
    // source carries one (`aiAutomationOf`), which no door's is, and never one bound to a contract. The guard stays
    // the test of the owner's own turn where it is one (offers, steps, hints), which an automation's turn is not.
    // Refused here, every case turn failed before its model (found 2026-12-07; a composed test's turn swallowed it).
    // D-419 slice 3 — and except a goal's own turn, for the same reason: it is offered what its owner ticked, no more.
    const ownTurn = source !== undefined && (aiAutomationOf(source) !== undefined || goalWakeOf(source) !== undefined)
      && !executionSourceHasContract(source);
    if (!ownTurn) deps.ownerCatalogGuard?.(source);
    // ⛔ D-228 slice 5 — no peer branch: `picker_target` can only be `'self'`
    // now, so the catalog is always this server's own registry.
    // D-247 D9 — Tier-2 membership reads the owner's `recipe.*` grant. Filtered
    // HERE because `buildCatalog` already holds the turn's source, one line above
    // where `rawOpSource(source)` uses it for the same reason. ⛔ This is one of
    // THREE exposure surfaces (chat catalog / `tools.search` / the MCP door's
    // `tools/list`) and they fail independently.
    // D-247 — for an OWNER-governed turn the Tier-2 half is REPLACED by the
    // grant-decided projection (which sees hidden recipes too, so a grant can
    // widen past `chat_exposed`). For anything else the registry's own entries
    // stand, still filtered by the flag: no other caller's switches are read here.
    const ownerTier2 = deps.tier2OwnerCatalog?.(source) ?? null;
    const tier2Reachable = deps.tier2GrantFilter?.(source);
    const registryEntries = deps.registry.list().filter(
      (entry) => entry.tier !== 1 || deps.tier1GrantFilter?.(entry.name, source) !== false,
    );
    const catalogEntries = ownerTier2 !== null
      ? [...registryEntries.filter((e) => e.tier !== 2), ...ownerTier2]
      : tier2Reachable
        ? registryEntries.filter((e) => e.tier !== 2 || tier2Reachable(e.name))
        : registryEntries;
    // ⛔ D-137 W2.2 — no per-kind gate after this. It withheld every recipe
    // touching `connection` / `cli` / `dom` (481 of the 755 corpus recipes
    // marked for chat) behind a switch no screen offered. A chat is allowed what
    // its grant admits; risk tier + approval gate each call (owner, 2026-10-04).
    // ⛔⛔ D-228 slice 4 — THERE IS NO TIER-3 CATALOG ANY MORE. Its entries were
    // projected from `tool_overrides`, the chat presentation store D-225 named
    // as the standing defect; slice 3 stood them down per tool as packs covered
    // them, and this slice deletes the store. An enrolled MCP tool now reaches
    // chat exactly once — as a `recued_op_*` pack operation governed by the
    // contract — instead of twice through two different gates.
    // D-225 § 9.8.1 — raw catalog ops are DERIVED from the turn's contract
    // rather than assembled and filtered at dispatch.
    const rawOps = deps.rawOpSource ? deps.rawOpSource(source) : [];
    return [...catalogEntries, ...(rawOps as typeof catalogEntries)];
  };
  const buildCatalog: ChatCatalogBuilder = (_picker_target, projection, source, entries) => {
    // ⚠ The empty set is still THREADED rather than removed from
    // `buildChatMainTurnTools`: its parameter is a general "names to withhold"
    // seam, and emptying the only current producer is not a reason to delete a
    // seam the next one would have to re-add.
    const disabledTier3Names = new Set<string>();
    return buildChatMainTurnTools(entries?.(source) ?? catalogEntriesFor(source), disabledTier3Names, projection);
  };

  // The stream registry is now ALWAYS populated: the `catalog` hook (A.8
  // step 4) is built from the always-present `buildCatalog`, so — unlike the
  // pre-step-4 path that stayed empty without a `middlewareRegistry` / PII —
  // there is always at least one producer (the inline catalog gather it
  // replaces ran on every turn, so the hook must too). The `middlewareRegistry`
  // / `piiHookDeps` arms inside `createChatStreamMiddlewares` still gate the
  // source adapters / PII bookends; absent both, the registry carries the lone
  // catalog hook.
  const streamRegistry = createMiddlewareRegistry();
  for (const middleware of createChatStreamMiddlewares({
    ...(deps.getSituationAccess ? { getSituationAccess: deps.getSituationAccess } : {}),
    ...(deps.middlewareRegistry ? { registry: deps.middlewareRegistry } : {}),
    buildCatalog,
    ...(deps.getCorrectionEventsStore
      ? { getCorrectionEventsStore: deps.getCorrectionEventsStore }
      : {}),
    ...(deps.getContactStore ? { getContactStore: deps.getContactStore } : {}),
    ...(deps.getScopeSearchInput
      ? { getScopeSearchInput: deps.getScopeSearchInput }
      : {}),
    ...(deps.getScopedGrantParseDeps
      ? { getScopedGrantParseDeps: deps.getScopedGrantParseDeps }
      : {}),
    ...(deps.getSpanAnchorDeps
      ? { getSpanAnchorDeps: deps.getSpanAnchorDeps }
      : {}),
    ...(deps.getExecutionCaseAugmentationDeps
      ? {
          getExecutionCaseAugmentationDeps:
            deps.getExecutionCaseAugmentationDeps,
        }
      : {}),
    ...(deps.getExecutionCasePrecedentDeps
      ? {
          getExecutionCasePrecedentDeps:
            deps.getExecutionCasePrecedentDeps,
        }
      : {}),
    ...(deps.getExecutionCaseLifecycle
      ? { getExecutionCaseLifecycle: deps.getExecutionCaseLifecycle }
      : {}),
    ...(deps.getExecutionCaseOfferLifecycle
      ? {
          getExecutionCaseOfferLifecycle:
            deps.getExecutionCaseOfferLifecycle,
        }
      : {}),
    ...(piiHookDeps ? { pii: piiHookDeps } : {}),
    now,
  })) {
    streamRegistry.register(middleware);
  }

  /** D-137 P4 § A.7 — `picker_at_send` builder. Self turns carry the
   *  orchestrator's own signature; peer turns carry the peer's probed
   *  signature when the dispatcher knows it (falls back to Self so the
   *  message row always has a non-null shape — the absent-peer case
   *  surfaces as `connection_unavailable` at dispatch time, never as a
   *  malformed row). */
  const buildPickerAtSend = (_target: ChatPickerTarget): ChatMessage['picker_at_send'] => {
    // ⛔ D-228 slice 5 — ALWAYS THIS SERVER. The peer arm read the probed
    // signature off `PeerDispatcher`; peer scoping is retired and no peer target
    // can arrive.
    //
    // ⚠ THE FIELD STAYS, and that is deliberate: it is PERSISTED on every chat
    // message row, and rows written before this slice may name a peer. Dropping
    // it (or narrowing `ChatPickerTarget`) would make the store lie about
    // history it already holds. New rows simply always record self.
    return { display_name: selfDisplayName, signature: deps.selfSignature };
  };

  const persistPlanExecution = async (
    plan_id: string | undefined,
    execution: ChatPlanExecutionReceipt,
  ): Promise<ChatPlanExecutionReceipt | undefined> => {
    if (
      plan_id === undefined
      || deps.planApprovalStore?.recordExecution === undefined
    ) return;
    try {
      const persisted = await deps.planApprovalStore.recordExecution(
        plan_id,
        execution,
      );
      if (persisted === undefined) {
        console.error(
          `[chat] approval execution receipt refused for ${plan_id}`,
        );
      }
      return persisted;
    } catch (error) {
      console.error(
        `[chat] approval execution receipt persistence failed for ${plan_id}`,
        error,
      );
      // If terminal detail cannot be encrypted (for example the vault locked
      // during an external call), at least close the durable `running` claim
      // to conservative uncertainty. This fallback carries no sensitive body.
      if (execution.status !== 'unknown') {
        try {
          return await deps.planApprovalStore.recordExecution(plan_id, {
            status: 'unknown',
            turn_id: execution.turn_id,
          });
        } catch (fallbackError) {
          console.error(
            `[chat] approval execution recovery fallback failed for ${plan_id}`,
            fallbackError,
          );
        }
      }
    }
  };


  /** ⛔⛔ D-228 slice 5 — `dispatchToolToPeer` REMOVED with the MCP scope-picker.
   *
   *  It dispatched a `connection.mcp.<name>`-scoped tool through
   *  `PeerDispatcher` — an interface with ZERO implementors, so this path always
   *  returned `connection_unavailable` in production. Its whole reason for
   *  existing was the per-conversation peer scope switch, which is retired: a
   *  peer's tools are minted into a LOCAL pack and reach chat as ordinary
   *  `recued_op_*` operations governed by the contract, dispatched by the same
   *  Self path as everything else. */

  /** D-336 slice N's open item — the chat a held call's card is in, by its title. */
  const changeInChatOf = (session_id: string): { change_in_chat?: string } => {
    const title = deps.chatStore.getSession(session_id)?.title?.trim();
    return title !== undefined && title !== '' ? { change_in_chat: title } : {};
  };

  /** D-410 slice 4b — an AI automation's held call, by the names its ask says in every channel (§15.5, §17.1): the
   *  automation's, as its owner knows it, and its case's Chat, which the case's turn runs in. Display only: a name that
   *  cannot be read is left out, and never costs the hold. */
  const aiAutomationNamesFor = (
    automation_id: string, session_id: string,
  ): { ai_automation_names?: { readonly automation?: string; readonly case_chat?: string } } => {
    const read = (name: () => string | undefined): string | undefined => {
      try {
        const value = name()?.trim();
        return value !== undefined && value !== '' ? value : undefined;
      } catch {
        return undefined;
      }
    };
    const automation = read(() => deps.aiAutomationName?.(automation_id));
    const case_chat = read(() => deps.chatStore.getSession(session_id)?.title);
    return automation === undefined && case_chat === undefined ? {} : {
      ai_automation_names: {
        ...(automation !== undefined ? { automation } : {}),
        ...(case_chat !== undefined ? { case_chat } : {}),
      },
    };
  };

  // Undefined leaves legacy callers unchanged. Null means native assignment
  // binding is active but unavailable, so an old approval cannot supply it.
  const dispatchTool = async ({
    session_id,
    turn_id,
    retry_of_plan_id,
    revision_of_plan_id,
    read_only,
    tool_name,
    arg_values: model_arg_values,
    round_index,
    results_seen,
    picker_target,
    execution_source,
    contract_snapshot,
    llm_gateway_tool_usage,
    dispatch_depth,
    turn_state,
    time_zone,
    get_retained_candidates,
  }: Parameters<OrchestratorDispatch['dispatchTool']>[0]): Promise<ChatDispatchResult> => {
    // D-338 §13 — a zone the model left out is the turn's, before anything below reads the
    // call: its check, card, hash, hold and run all see one set of arguments.
    const zoned = withTurnDates(tool_name, withTurnZone(tool_name, model_arg_values, time_zone), time_zone);
    // D-410 slice 4a — reassigned once, below, when an automation's case fills in its call before the gate.
    let arg_values = withLocalWorkId(tool_name, zoned, deps.localWorkId);
    // D-219 — ONE builder for every `chat_tool_call` detail on this path.
    //
    // ⛔ There are three write sites (mcp-wire, peer, internal) and they were
    // three hand-copied object literals. A field added to one of them is a
    // field silently missing from the other two, and the compiler reads all
    // three as the same kind of row — the enumerating-copier shape this
    // codebase has been bitten by before. Routing them through one function
    // makes a new field impossible to drop at a site.
    const toolCallDetail = (
      fields: Record<string, unknown>,
    ): string => JSON.stringify({
      ...fields,
      // Absent when the caller did not supply one (a non-tool-loop dispatch —
      // messenger, MCP wire, a resumed run). Recorded as absent rather than
      // defaulted to 0, because "round 0" is a claim and "unknown" is the truth.
      ...(round_index !== undefined ? { round_index } : {}),
    });
    // D-137 P4 § A.7 — peer-target detection. Peer-routed dispatches
    // go through the outbound MCP wire; Self-routed go through the
    // local registry. The plan-approval gate runs BEFORE the routing
    // split so write-classified peer tools pause behind the same
    // plan-approval card as local writes (Codex P4 review P1 fold
    // #1 — the gate keys off classification, not channel, and must
    // apply uniformly to both paths).
    // ⛔ D-228 slice 5 — the peer arm of this resolution is gone. It read the
    // entry from `peerDispatcher.listToolEntries(peerName)` and fell back to
    // tier 3; no peer target can arrive now, so every dispatch resolves against
    // the local registry (plus the contract-derived raw ops).
    let rawOpEntry: ToolEntry | null = null;
    /** The emails an AI automation's turn works; none for any other turn. */
    const turnMail = aiAutomationOf(execution_source) !== undefined ? aiAutomationAttached.get(turn_id) ?? [] : [];
    const internalDispatchCtx: ChatDispatchContext = {
      ...buildInternalDispatchCtx(
        session_id,
        turn_id,
        execution_source,
        contract_snapshot,
        dispatch_depth,
        turn_state,
        time_zone,
      ),
      ...(turnMail.length > 0 ? { ai_automation_mail: turnMail } : {}),
    };
    const registryEntry = deps.registry.getByName(tool_name);
    if (registryEntry === null && deps.rawOpSource !== undefined) {
      rawOpEntry = (deps.rawOpSource(internalDispatchCtx.execution_source)
        .find((candidate) => candidate.name === tool_name) as ToolEntry | undefined)
        ?? null;
    }
    const entry: ToolEntry | null = registryEntry ?? rawOpEntry;
    let tier: ToolTier = resolveTier(deps.registry, tool_name);
    if (rawOpEntry !== null) tier = rawOpEntry.tier;

    // A revision is a proposal turn. Writes must use the Chat approval gate,
    // even when another entry point could run them under standing permission.
    if (revision_of_plan_id !== undefined && entry?.classification !== 'read'
      && (!entry || rawOpEntry || !deps.planApprovalStore || !planApprovalModule.requiresPlanApproval(entry))) {
      const result: ChatDispatchResult = { ok: false, reason: 'classification_blocked',
        detail: 'For this revision, use an action that can be proposed for approval in Chat.' };
      safeBroadcast(deps.broadcast, { kind: 'chat.tool_call_completed', session_id, turn_id, tool_name, tier,
        status: 'error', reason: result.reason, detail: result.detail! });
      return result;
    }

    // A guided Data diagnosis and a Follow this work investigation are
    // explanation-only turns. Enforce that at the final tool boundary, before
    // approval lookup/consumption: prompt wording alone cannot prevent a
    // model-emitted write from matching an unrelated still-valid approval for
    // the same arguments, and it cannot stop an `unknown` tool (`recipe.run`,
    // which holds only what its recipe's own gates hold) when mail being
    // read asks for it. Unknown classifications fail closed; only an
    // explicit `read` may run.
    if (read_only === true && entry?.classification !== 'read') {
      const result: ChatDispatchResult = {
        ok: false,
        reason: entry === null ? 'unknown_tool' : 'classification_blocked',
        detail:
          entry === null
            ? 'This read-only turn could not resolve this tool.'
            : 'This turn can only read; this tool was not executed. '
              + 'Suggest the action to the user instead.',
      };
      safeBroadcast(deps.broadcast, {
        kind: 'chat.tool_call_completed',
        session_id,
        turn_id,
        tool_name,
        tier,
        status: 'error',
        reason: result.reason,
        detail: result.detail!,
      });
      await safeLogActivity(
        deps.auditLog,
        'chat_tool_call',
        `${session_id}:${turn_id}:${tool_name}`,
        toolCallDetail({
          // ⛔ D-228 slice 5 — always the internal channel now; the `mcp_wire`
          // arm belonged to peer-scoped dispatch, which is retired.
          channel: 'internal_function_call' satisfies ChatDispatchChannel,
          tier,
          status: 'error',
          reason: result.reason,
          read_only: true,
        }),
      );
      return result;
    }

    // ⛔ D-410 slice 3 — an AI automation's turn runs only its own tools, and reads only the email its host attached
    // to the turn, with the earlier ones of its conversation that its sender already has (`aiAutomationTurnAdmitsCall`):
    // refused here, before any approval lookup, handler or gate, whoever asks for the call (the model, an opening read,
    // a continuation).
    if (aiAutomationOf(execution_source) !== undefined
      && !aiAutomationTurnAdmitsCall(tool_name, model_arg_values, turnMail, execution_source,
        (ref) => deps.aiAutomationReadsEarlier?.(turnMail, ref) === true)) {
      const result: ChatDispatchResult = {
        ok: false,
        reason: 'classification_blocked',
        detail: AI_AUTOMATION_TOOL_REFUSED,
      };
      safeBroadcast(deps.broadcast, {
        kind: 'chat.tool_call_completed', session_id, turn_id, tool_name, tier,
        status: 'error', reason: result.reason, detail: result.detail!,
      });
      await safeLogActivity(deps.auditLog, 'chat_tool_call', `${session_id}:${turn_id}:${tool_name}`, toolCallDetail({
        channel: 'internal_function_call' satisfies ChatDispatchChannel, tier, status: 'error', reason: result.reason,
        ai_automation: true,
      }));
      return result;
    }

    // ⛔ D-410 slice 4a — an automation's own tools (`case.reply`) run for an automation's own turn alone: no other
    // source is offered them, and one that names one anyway is refused here, as a tool it does not have. Then the case
    // fills in what it fixes (§7; ruling 11): a reply's recipient and the email it answers, overwriting anything the
    // model gave, and the terms the gate ranks it by. An email that has its answer, or whose reply already waits for
    // the owner, is refused here, before anything is asked (§3.3, Settles).
    let aiAutomationPrepared: Extract<AiAutomationPreparedCall, { ok: true }> | undefined;
    if (isAiAutomationOnlyTool(tool_name) || isAiAutomationTurnCall(execution_source)) {
      const prepared = !isAiAutomationTurnCall(execution_source)
        ? undefined
        : await deps.aiAutomationPrepareCall?.({
          source: execution_source!, tool_name, args: arg_values, attached: aiAutomationAttached.get(turn_id) ?? [],
        });
      const refusal: ChatDispatchResult | undefined = prepared?.ok === false
        ? { ok: false, reason: prepared.reason, detail: prepared.detail }
        : isAiAutomationOnlyTool(tool_name) && prepared === undefined
          ? { ok: false, reason: 'unknown_tool', detail: AI_AUTOMATION_ONLY_TOOL_REFUSED }
          : undefined;
      if (refusal !== undefined) {
        safeBroadcast(deps.broadcast, {
          kind: 'chat.tool_call_completed', session_id, turn_id, tool_name, tier,
          status: 'error', reason: refusal.reason, detail: refusal.detail!,
        });
        await safeLogActivity(deps.auditLog, 'chat_tool_call', `${session_id}:${turn_id}:${tool_name}`, toolCallDetail({
          channel: 'internal_function_call' satisfies ChatDispatchChannel, tier, status: 'error', reason: refusal.reason,
          ...(aiAutomationOf(execution_source) !== undefined ? { ai_automation: true } : {}),
        }));
        return refusal;
      }
      if (prepared?.ok === true) {
        aiAutomationPrepared = prepared;
        arg_values = prepared.args;
      }
    }

    // ⛔ D-419 slice 3 — a goal's turn runs only what its owner lets the goal use (§5.8), read from its source and from the
    // goal as it is now, and a goal's own tools run for its own turn alone. What the server settles in a call (an email's
    // mailbox and the id that lets it go only once) is settled here, before its owner is asked.
    const goalWake = goalWakeOf(execution_source);
    const goalPrepared = await deps.goalTools?.()?.prepare({ source: execution_source, tool: tool_name, args: arg_values,
      ...(results_seen !== undefined ? { seen: results_seen } : {}), masked: () => maskedNamesOf(turn_state) })
      ?? (goalWake === undefined ? undefined
        : { ok: false as const, reason: 'classification_blocked' as const, detail: 'This server keeps no goals. Nothing was done.' });
    /** Told to a goal's turn, which then goes on. */
    const refuseGoalCall = async (reason: import('@recued/contracts').ChatDispatchReason, detail: string): Promise<ChatDispatchResult> => {
      safeBroadcast(deps.broadcast, { kind: 'chat.tool_call_completed', session_id, turn_id, tool_name, tier, status: 'error', reason, detail });
      await safeLogActivity(deps.auditLog, 'chat_tool_call', `${session_id}:${turn_id}:${tool_name}`, toolCallDetail({
        channel: 'internal_function_call' satisfies ChatDispatchChannel, tier, status: 'error', reason,
        ...(goalWake !== undefined ? { goal: goalWake.goal_id } : {}),
      }));
      return { ok: false, reason, detail };
    };
    if (goalPrepared?.ok === false) return refuseGoalCall(goalPrepared.reason, goalPrepared.detail);
    if (goalPrepared?.args !== undefined) arg_values = goalPrepared.args;
    /** A pack action's hold is raised at the catalog gate, so the goal is told from there. */
    const goalAskFirst = goalWake === undefined ? undefined : {
      before: async ({ run_id, name, args }: { readonly run_id: string; readonly name: string; readonly args: Record<string, unknown> }) => {
        const kept = await deps.goalTools!()!.ask({ source: execution_source!, tool: tool_name, title: name, run_id, args });
        return kept.ok ? { ok: true as const, rows: kept.why } : kept;
      },
      unasked: (run_id: string) => { deps.goalTools?.()?.unasked(execution_source!, run_id); },
    };
    /** What stays with its owner is done without asking them: a result on the goal, a task, the turn's end, and a recipe
     *  proven to only read. */
    const staysWithOwner = goalWake !== undefined && entry !== null && !(goalPrepared?.ok === true && goalPrepared.asks === true)
      && ((goalPrepared?.ok === true && goalPrepared.reads === true) || !goalCallAsks(tool_name, entry.classification));

    // D-196 shared-turn hardening — a gateway meter is valid only on a
    // known, contract-bound customer-chat dispatch. Resolve this structural
    // authority before usage admission or actual tool work. With no meter,
    // owner chat/messenger retain their exact existing behavior.
    if (llm_gateway_tool_usage !== undefined) {
      if (entry === null) {
        return { ok: false, reason: 'unknown_tool' };
      }
      if (!isLlmGatewayContractSafeToolEntry(entry)) {
        return {
          ok: false,
          reason: 'classification_blocked',
          detail: 'llm_gateway dispatch is limited to contract-safe Tier 2 recipes',
        };
      }
      const sourceContractId = execution_source
        ? executionSourceContractId(execution_source)
        : undefined;
      if (
        execution_source?.channel !== 'chat'
        || execution_source.actor !== 'contracted_user'
        || sourceContractId === undefined
        || contract_snapshot === undefined
        || contract_snapshot.contract_id !== sourceContractId
      ) {
        return {
          ok: false,
          reason: 'classification_blocked',
          detail:
            'llm_gateway tool dispatch requires a matching contracted chat source and contract snapshot',
        };
      }
    }

    // Set only when this dispatch consumes an exact reviewed approval. The
    // link rides every post-gate lifecycle event so clients can update the
    // original plan card from execution truth rather than `chat.send` ack.
    let consumedPlanId: string | undefined;
    let consumedResourceReview: import("@recued/contracts").ResourceReview | undefined;
    // Set when a standing write rule the owner accepted stands in for the ask, or (D-341 B3) the
    // scheduled prompt's own pre-approval does.
    let ruledWrite = false;
    // D-410 slice 10 — set when, inside an AI automation, its cell let the call go: no person read it first (§5).
    let aiAutomationUnreviewed = false;
    // 2026-12-25 — that call, as its automation's log knows it, for what it comes to.
    let aiAutomationRun: AiAutomationRun | undefined;
    const ranFor = (result: ChatDispatchResult): void => {
      if (aiAutomationRun === undefined) return;
      try { deps.aiAutomationRan?.({ ...aiAutomationRun, result }); }
      catch (error) { console.warn(`[chat] what ${tool_name} came to was not logged for its AI automation`, error); }
    };
    // D-348 §7.8 — the request's rule that stood in, by id, for an undo of the write to end.
    let chainedRuleId: string | undefined;
    // D-329 — the channels a hold raised in this dispatch went to (`holdProposal`).
    let heldApprovalChannels: readonly string[] | undefined;
    // D-177 §N.15.9 (1c-b) — the hold was kept for its round's one approval (`holdProposal`).
    let heldKept = false;
    // D-410 slice 10 — kept by its automation for its time (Notify first): no ask is out, and none waits for a round.
    let heldForItsTime = false;
    let confirmedLocalExecution: Extract<ChatPlanExecutionReceipt, { status: 'completed' }> | undefined;
    const savePlanExecution = async (execution: ChatPlanExecutionReceipt) => {
      const saved = await persistPlanExecution(consumedPlanId, execution);
      if (saved?.status === 'completed' && saved.local_receipt) confirmedLocalExecution = saved;
      return saved;
    };
    /** D-329 — raise the hold a Tier-1 write proposal was stored with. Nothing written
     *  drops the link, so the plain card's re-issue applies; a throw keeps it, because a
     *  hold that may exist must never also be approvable as a plain card. */
    const holdProposal = async (
      proposal: ChatPlanProposal,
      run_id: string,
      /** D-177 §N.15.9 (1c-b) — keep its ask for the round's one approval of its kind. */
      keep?: (hold: DeferredHold) => boolean,
      /** D-410 slice 4a, part 2 — an AI automation's ask: what its host wrote of the call, and why it asks. */
      automationAsk?: {
        readonly held_details?: readonly import('@recued/contracts').AiAutomationAskRow[];
        readonly ai_automation_rows: readonly import('@recued/contracts').AiAutomationAskRow[];
        readonly ai_automation_names?: { readonly automation?: string; readonly case_chat?: string };
      },
      /** D-410 slice 10 — `keep` is its automation's keeper for a call held for its time (Notify first). */
      waitsForItsTime = false,
    ): Promise<ChatPlanProposal> => {
      let outcome: Awaited<ReturnType<NonNullable<ChatOrchestratorDeps['holdTier1Write']>>>;
      try {
        outcome = await deps.holdTier1Write!({
          tool: tool_name,
          args: arg_values as Record<string, unknown>,
          plan_id: proposal.plan_id,
          run_id,
          session_id,
          turn_id,
          ...(internalDispatchCtx.time_zone !== undefined ? { time_zone: internalDispatchCtx.time_zone } : {}),
          execution_source: internalDispatchCtx.execution_source!,
          ...(internalDispatchCtx.contract_snapshot !== undefined
            ? { contract_snapshot: internalDispatchCtx.contract_snapshot }
            : {}),
          ...(proposal.value_labels !== undefined ? { value_labels: proposal.value_labels } : {}),
          ...(proposal.memory_conflicts !== undefined ? { memory_conflicts: proposal.memory_conflicts } : {}),
          // D-336 slice N's open item — a call its card can change says where, in every
          // channel's ask: its chat, by name.
          ...(proposal.editable_args !== undefined ? changeInChatOf(session_id) : {}),
          ...(keep !== undefined ? { defer_ask: keep } : {}),
          ...(keep !== undefined && waitsForItsTime ? { waits_for_its_time: true as const } : {}),
          ...(automationAsk?.held_details !== undefined ? { held_details: automationAsk.held_details } : {}),
          ...(automationAsk !== undefined ? { ai_automation_rows: automationAsk.ai_automation_rows } : {}),
          ...(automationAsk?.ai_automation_names !== undefined ? { ai_automation_names: automationAsk.ai_automation_names } : {}),
        });
      } catch (error) {
        console.error(
          `[chat] holding ${tool_name} for plan ${proposal.plan_id} failed; its card waits for the ask`,
          error,
        );
        return proposal;
      }
      if (outcome.held) {
        heldApprovalChannels = outcome.approval_channels;
        heldKept = outcome.gathered === true;
        heldForItsTime = heldKept && waitsForItsTime;
        return proposal;
      }
      console.warn(
        `[chat] ${tool_name} was not held (${outcome.reason}); plan ${proposal.plan_id} is a plain card`,
      );
      try {
        const unlinked = await deps.planApprovalStore?.unlinkHold?.(proposal.plan_id, run_id);
        if (unlinked !== undefined && unlinked.hold === undefined) return unlinked;
      } catch (error) {
        console.error(`[chat] plan ${proposal.plan_id} kept a hold that was never raised`, error);
      }
      return proposal;
    };

    // D-137 P3 § A.11 — plan-approval gate. When a write tool is
    // dispatched, check the plan registry FIRST. Outcomes, in
    // precedence order:
    //   - SAME-TURN cancelled plan exists → return `plan_cancelled`
    //     without dispatching + without re-proposing (cancel is
    //     turn-scoped per the `plan_cancelled` contract: a later
    //     turn's re-issue mints a fresh proposal).
    //   - A consumable approval exists for `(session, tool, args)` —
    //     turn-AGNOSTIC, since approval lands after the proposing
    //     turn ended and the re-issue carries a new turn_id —
    //     → CONSUME it (single-use `consumed_at` stamp, TTL-bounded,
    //     args-hash-bound) + fall through to normal dispatch.
    //   - Otherwise → mint a proposal (or re-emit the same turn's
    //     still-proposed one), broadcast `chat.plan_proposed`,
    //     return `awaiting_approval`. Mary approves the card; the
    //     main-turn re-issues on her next message; the gate consumes
    //     the approval + dispatches.
    //
    // Tier 1 reads bypass the gate entirely (classification check
    // collapses `'read'` to false in `requiresPlanApproval`); the
    // gate only runs for write-classified entries OR `'unknown'`
    // entries that carry a write-class `risk_tier` /
    // `destructive_hint: true` hint.
    //
    // D-137 P4 Codex review P1 fold #1 — peer dispatches MUST run
    // through the same gate. Peer tools classified `'write'` (e.g.
    // Mary classified `bob.mail.send` as write in Settings) pause
    // behind the same approval card as Self writes; the gate keys
    // off `entry.classification`, not the channel.
    const retryOrigin =
      retry_of_plan_id !== undefined && deps.planApprovalStore !== undefined
        ? await deps.planApprovalStore.get(retry_of_plan_id)
        : undefined;
    const retryTargetsOriginalTool =
      retryOrigin !== undefined
      && retryOrigin.session_id === session_id
      && retryOrigin.tool === tool_name;
    const argsHash = planApprovalModule.computePlanArgsHash(arg_values);
    // Normally only write-classified tools can have an approval. Querying
    // before the classification gate also preserves a freshly-reviewed write
    // if the catalog later drifts to `read`: the approved payload still has to
    // be consumed and linked before dispatch.
    const needsFreshApproval = retry_of_plan_id !== undefined || revision_of_plan_id !== undefined;
    const approvedForCurrentDispatch =
      !needsFreshApproval
      && deps.planApprovalStore !== undefined
      && entry !== null
        ? await deps.planApprovalStore.findApprovedForDispatch(
            session_id,
            tool_name,
            argsHash,
            now(),
          )
        : undefined;
    if (
      deps.planApprovalStore
      && entry
      // Raw catalog ops already cross the catalog Gateway's durable approval
      // boundary. Running the generic chat-plan gate too would ask twice and,
      // worse, would ask before qualified-id SOURCE_MISMATCH validation. The
      // raw dispatcher validates the Source first, then owns the one approval.
      && rawOpEntry === null
      && !staysWithOwner
      && (
        planApprovalModule.requiresPlanApproval(entry)
        // Classification may drift after the uncertain execution. The exact
        // original tool must still stop for a fresh plan; a newly-labelled
        // "read" cannot turn verify-before-retry into an immediate resend.
        || retryTargetsOriginalTool
        || approvedForCurrentDispatch !== undefined
      )
    ) {
      // Codex P3 review P1 fold #2 — bind the gate lookup to the
      // exact dispatch args. Different args (the main-turn re-invokes
      // with a new recipient on the same tool) mint a fresh proposal
      // rather than silently inheriting the prior approval.
      const sameTurn = await deps.planApprovalStore.findLatest(
        session_id,
        turn_id,
        tool_name,
        argsHash,
      );
      if (sameTurn && sameTurn.status === 'cancelled') {
        // A newer version of the call, or no answer in time, ends a card too: those are not the owner's no.
        const refused = sameTurn.hold?.replaced_at === undefined && sameTurn.hold?.lapsed_at === undefined;
        const result: ChatDispatchResult = {
          ok: false,
          reason: 'plan_cancelled',
          // ⚠ Model-facing — see `chat-prompt-optimization-log.md`.
          detail: `plan_id=${sameTurn.plan_id}${refused ? `. ${OWNER_SAID_NO} ${AFTER_OWNER_NO}` : ''}`,
        };
        safeBroadcast(deps.broadcast, {
          kind: 'chat.tool_call_completed',
          session_id,
          turn_id,
          tool_name,
          tier,
          status: 'error',
          reason: result.reason,
          detail: result.detail!,
        });
        return result;
      }
      // A verify-before-retry or revision turn is ineligible for every
      // previously-approved grant, even an unrelated unconsumed card with the
      // same tool + args. Its first write attempt must stop at a brand-new
      // proposal so "fresh approval required" cannot race an older permission.
      const approved = approvedForCurrentDispatch;
      // D-329 — a Tier-1 write is held behind the ask every approval channel shows, so
      // approving it anywhere runs it, with nothing to send again.
      //
      // ⚠ THE OWNER'S OWN CHATS ONLY — the app's and a messenger's. A resume re-reads the
      // asker's authority (`approvalResumeAuthority`), which has no resolver for a chat
      // under a contract (a household member's, a self-restricted one): held, its write
      // would be refused once approved. Those keep the plain card, which their own next
      // message spends under their own turn's authority.
      const holdSource = internalDispatchCtx.execution_source;
      // D-410 slice 1a — inside an AI automation, the cell decides this write in place of every standing permission
      // (§15.2): Auto runs it with the cell as the yes, Not allowed refuses it, and any other cell holds it for the
      // owner. No write rule, pre-approval or learned rule is tried, and the card offers no "Always allow". The
      // chat's Tier-1 tools carry no owner "Always ask" of their own (this gate never read one); the owner's rulings
      // reach an automation's ops at the two gateways.
      // D-410 slice 10 — decided again, with why it waits, where the automation is past one of its limits (below).
      const decideTier1 = (pastLimit?: string): AdmissionDecision | undefined => holdSource !== undefined
        && aiAutomationOf(holdSource) !== undefined
        && entry.tier === 1 && planApprovalModule.requiresPlanApproval(entry)
        ? ((): AdmissionDecision | undefined => {
            const risk: RiskTier = entry.destructive_hint === true ? 'destructive'
              : entry.risk_tier === 'read' || entry.risk_tier === 'write' || entry.risk_tier === 'admin'
                || entry.risk_tier === 'destructive' ? entry.risk_tier : 'write';
            const paused = deps.aiAutomationPaused?.(aiAutomationOf(holdSource)?.automation_id);
            // D-410 slice 10, part 4 — and its Auto, as its dish holds it now: Turn off Auto holds the turn's next write.
            const autoOn = deps.aiAutomationAutoOn?.(aiAutomationOf(holdSource)?.automation_id);
            const heldCase = aiAutomationOf(holdSource)?.case_id;
            const caseHeld = heldCase !== undefined ? deps.aiAutomationCaseHeld?.(heldCase) : undefined;
            const callArgs = arg_values !== null && typeof arg_values === 'object' && !Array.isArray(arg_values)
              ? arg_values as Record<string, unknown> : undefined;
            // D-410 slice 4a — ranked by the kernel op the tool runs: a task only the owner sees creates inside Recued.
            // A case's reply is ranked by the terms its case worked out (Reply or Send, §3.3).
            const terms = aiAutomationPrepared?.terms ?? tier1ToolTerms(tool_name, callArgs);
            return gridAdmission({
              // D-410 part 5c, step 3b — at the rank its case raised it to, at least: a floor from a fact the case keeps (§2).
              source: aiAutomationPrepared?.incident_at_least !== undefined
                ? aiAutomationSourceRaisedTo(holdSource, aiAutomationPrepared.incident_at_least) : holdSource,
              op: tool_name, risk,
              ...(callArgs !== undefined ? { args: callArgs } : {}),
              ...(terms !== undefined ? { terms } : {}),
              // Slice 4a — and by what its draft promises, as the automation's own pass read it (§3.4, 8).
              ...(aiAutomationPrepared?.reading !== undefined ? { draft: aiAutomationPrepared.reading } : {}),
              // D-410 slice 10 — and asked every time where a send nobody reviews would never go (§5).
              ...(aiAutomationPrepared?.send_rule !== undefined ? { sendRule: aiAutomationPrepared.send_rule } : {}),
              // D-410 slice 7 — and by what the automation has learned of it (ruling 24): its log keeps these asks.
              ...(deps.aiAutomationLearning !== undefined ? {
                learning: (at: { readonly action: import('@recued/contracts').ActionRank; readonly term: import('@recued/contracts').OpTermId | null }) => {
                  try {
                    return deps.aiAutomationLearning!({
                      source: holdSource!, tool_name, args: callArgs, action_rank: at.action, term: at.term, turn_id,
                    });
                  } catch {
                    return undefined; // a learning that cannot be read is none: the call asks
                  }
                },
              } : {}),
              base: { verdict: 'ask', risk_tier: risk, detail: '', authorization_provenance: { pre_lift_approval: 'ask' } },
              ...(paused !== undefined ? { paused } : {}),
              ...(autoOn !== undefined ? { autoOn } : {}),
              ...(caseHeld !== undefined ? { held: caseHeld } : {}),
              ...(pastLimit !== undefined ? { pastLimit } : {}),
            });
          })()
        : undefined;
      let tier1Grid = decideTier1();
      // D-410 slice 4a — into the automation's log: a refusal or a run as decided, an ask once its hold is out.
      const logAutomationAction = (
        decided: AdmissionDecision,
        held: { readonly hold_run_id: string; readonly args_hash: string } | undefined,
      ): void => {
        if (decided.grid === undefined || holdSource === undefined || deps.aiAutomationActionLog === undefined) return;
        try {
          deps.aiAutomationActionLog({
            source: holdSource, session_id, turn_id, tool_name, grid: decided.grid,
            ...(held !== undefined
              ? held
              : { args_hash: planApprovalModule.computePlanArgsHash(arg_values) }),
            ...(aiAutomationPrepared !== undefined ? { settles: aiAutomationPrepared.settles } : {}),
          });
        } catch (error) {
          console.warn(`[chat] ${tool_name}'s decision was not logged for its AI automation`, error);
        }
      };
      if (tier1Grid !== undefined) {
        void safeLogActivity(deps.auditLog, 'ai_automation_grid', `${session_id}:${turn_id}:${tool_name}`,
          JSON.stringify({ grid: tier1Grid.grid, verdict: tier1Grid.verdict }));
        // Not allowed, or paused: refused even after an answer, since the cell or the pause is the owner's newer word.
        if (tier1Grid.verdict === 'deny') {
          logAutomationAction(tier1Grid, undefined);
          return { ok: false, reason: 'channel_denied', detail: tier1Grid.detail };
        }
      }
      const holdsTier1 = deps.holdTier1Write !== undefined
        && entry.tier === 1
        && planApprovalModule.requiresPlanApproval(entry)
        && arg_values !== null && typeof arg_values === 'object' && !Array.isArray(arg_values)
        && holdSource !== undefined
        && (tier1Grid !== undefined
          || (holdSource.actor === 'user_self'
          && (holdSource.channel === 'chat' || holdSource.channel === 'messenger')
          && executionSourceContractId(holdSource) === undefined)
          || (holdSource.channel === 'schedule' && holdSource.prompt_schedule !== undefined
            && holdSource.contract_id === undefined)
          || goalWake !== undefined);
      const sameTurnPending = sameTurn !== undefined && sameTurn.status === 'proposed';
      // D-329 — asked again in a later turn while its ask is still out, it is that ask: a
      // second one would reach every channel twice for one write.
      const pendingHeld = approved === undefined && !sameTurnPending && holdsTier1
        && !needsFreshApproval
        ? await deps.planApprovalStore.findPendingHeld?.(session_id, tool_name, argsHash)
        : undefined;
      // D-177 §N.15.9 (1c-b) — a held write its round repeats is kept with the round's others of
      // its kind (its "Allow in this chat" kind, `tier1GatherOpKey`) and asked once when the round
      // ends (Q7): while the round takes it, they do not hold it back (slice K).
      const tier1CallKey = gatherCallKey(tool_name, arg_values);
      // D-433 — or with everything else the reply changes, of any kind, on its card.
      const tier1Card = deps.changesOnOneCard === true && approved === undefined && holdsTier1 && !sameTurnPending
        && pendingHeld === undefined && !needsFreshApproval && tier1Grid === undefined && goalWake === undefined
        && cardTakes(turn_state, tool_name);
      const tier1Gather = !tier1Card && approved === undefined && holdsTier1 && !sameTurnPending && pendingHeld === undefined
        && !needsFreshApproval
        && gathersInRound(turn_state, holdSource, tool_name, arg_values)
        && roundAccepts(turn_state, tier1CallKey, tier1GatherOpKey(tool_name, arg_values));
      // D-329 §3.4 — a standing write rule the owner accepted stands in for the ask and
      // spends one use. Never while an ask for this very call is out: approving that one
      // later would run it a second time.
      // D-419 slice 3 — nothing standing stands in for a goal's (§5.8): it asks every time.
      const ruledBy = approved === undefined && !sameTurnPending && pendingHeld === undefined
        && holdsTier1 && !needsFreshApproval && tier1Grid === undefined && goalWake === undefined
        ? deps.useWriteRule?.(holdSource!, tool_name, arg_values)
        : undefined;
      // D-341 slice B3 — a scheduled prompt's own pre-approval, when no write rule stood in: under
      // the same conditions, so it is never spent beside an ask still out for this very call. It
      // audits its own use (`trigger_preapproval_used`).
      const preapprovedBy = ruledBy === undefined && approved === undefined && !sameTurnPending
        && pendingHeld === undefined && holdsTier1 && !needsFreshApproval && tier1Grid === undefined && goalWake === undefined
        ? deps.useTriggerPreapproval?.(holdSource!, tool_name, arg_values)
        : undefined;
      // D-348 slice 4 — the rule the owner accepted for this turn's request, when the write is on
      // it: under the same conditions, after the rules above. Only a turn of the owner's own chats
      // has a request (a scheduled prompt's and an AI app's have none).
      const chainedBy = ruledBy === undefined && preapprovedBy === undefined && approved === undefined
        && !sameTurnPending && pendingHeld === undefined && holdsTier1 && !needsFreshApproval
        && tier1Grid === undefined && goalWake === undefined
        ? useChainRuleForTier1(deps.chainRules?.(), turn_state, tool_name, arg_values, now())
        : undefined;
      // D-410 slice 10 — past one of its limits, what an automation's cell would let go waits for the owner (§4, §5;
      // ruling 11). Counted here, after the call's last wait, so the count and the log entry of a call it lets go are
      // one step: two of the automation's turns cannot both slip past a limit. A count that cannot be read holds it.
      // A call its Notify first cell would let go at its time counts as one it runs: it goes unless stopped. It is
      // counted once its item is kept, a step after this: two turns deciding at once may each keep one past a limit.
      if (approved === undefined && tier1Grid !== undefined && tier1Grid.grid !== undefined
        && (tier1Grid.verdict === 'admit' || tier1Grid.grid.notify_first !== undefined)
        && !needsFreshApproval && !sameTurnPending && pendingHeld === undefined) {
        let pastLimit: string | undefined;
        try {
          pastLimit = deps.aiAutomationPastLimit?.({ source: holdSource!, tool_name, decision: tier1Grid.grid });
        } catch (error) {
          console.warn(`[chat] ${tool_name}'s AI automation limits were not read; it waits for the owner`, error);
          pastLimit = 'its limits could not be read';
        }
        if (pastLimit !== undefined) {
          tier1Grid = decideTier1(pastLimit);
          if (tier1Grid !== undefined) {
            void safeLogActivity(deps.auditLog, 'ai_automation_grid', `${session_id}:${turn_id}:${tool_name}`,
              JSON.stringify({ grid: tier1Grid.grid, verdict: tier1Grid.verdict }));
            // Paused since it was first decided: refused, as above.
            if (tier1Grid.verdict === 'deny') {
              logAutomationAction(tier1Grid, undefined);
              return { ok: false, reason: 'channel_denied', detail: tier1Grid.detail };
            }
          }
        }
      }
      if (approved) {
        // Spend the approval AT the dispatch decision — before the
        // dispatch runs, so a failed dispatch consumes it too and
        // the retry re-proposes loudly rather than silently
        // re-running on a stale grant. One approve = one execution.
        const consumedAt = now();
        const consumed = await deps.planApprovalStore.consumeForDispatch(
          approved.plan_id,
          consumedAt,
          turn_id,
        );
        if (
          consumed === undefined
          || consumed.plan_id !== approved.plan_id
          || consumed.consumed_at === undefined
        ) {
          const result: ChatDispatchResult = {
            ok: false,
            reason: 'execution_error',
            detail:
              'The one-time approval could not be confirmed as used; '
              + 'no tool call was started.',
          };
          safeBroadcast(deps.broadcast, {
            kind: 'chat.tool_call_completed',
            session_id,
            turn_id,
            tool_name,
            tier,
            status: 'error',
            reason: result.reason,
            detail: result.detail!,
          });
          return result;
        }
        consumedPlanId = consumed.plan_id;
        consumedResourceReview = consumed.resource_review;
        void safeLogActivity(
          deps.auditLog,
          'chat_plan_consumed',
          `${session_id}:${turn_id}:${tool_name}`,
          JSON.stringify({
            plan_id: approved.plan_id,
            tier,
            // Cross-turn provenance: approved against THIS turn's
            // proposal or an earlier turn's — the audit row is how
            // an operator traces which card authorized the dispatch.
            approved_turn_id: approved.turn_id,
          }),
        );
        // Fall through to normal dispatch below.
      } else if (ruledBy !== undefined) {
        ruledWrite = true;
        void safeLogActivity(
          deps.auditLog,
          'write_rule_used',
          `${session_id}:${turn_id}:${tool_name}`,
          JSON.stringify({ rule_id: ruledBy.rule_id, uses_remaining: ruledBy.uses_remaining, tier }),
        );
        // Fall through to normal dispatch below, with no card: the rule is the yes.
      } else if (preapprovedBy !== undefined) {
        // The owner's pre-approval for this scheduled prompt is the yes, as a rule is.
        ruledWrite = true;
      } else if (tier1Grid?.verdict === 'admit' && !needsFreshApproval && !sameTurnPending
        && pendingHeld === undefined) {
        // D-410 slice 1a — inside an AI automation, an Auto cell is the yes: the owner's own grid let it go. Never
        // while an ask for this very call is out, as for a rule: approving that one later would run it twice.
        ruledWrite = true;
        aiAutomationUnreviewed = true;
        logAutomationAction(tier1Grid, undefined);
        aiAutomationRun = { source: holdSource!, turn_id, tool_name, args_hash: planApprovalModule.computePlanArgsHash(arg_values) };
      } else if (chainedBy !== undefined) {
        // The rule the owner accepted for this request is the yes.
        ruledWrite = true;
        chainedRuleId = chainedBy.rule_id;
        void safeLogActivity(
          deps.auditLog,
          'chain_rule_used',
          `${session_id}:${turn_id}:${tool_name}`,
          JSON.stringify({ rule_id: chainedBy.rule_id, uses_remaining: chainedBy.uses_remaining, tier }),
        );
      } else {
        // D-337 slice K — not asked while a call of this turn waits for the owner's answer: the
        // conversation carries on with that call's outcome, and the model makes this call then,
        // if it should still happen. A repeat of a call already asked (this turn's, or one still
        // out from an earlier turn) is that ask, and goes on below.
        const waitingFor = !sameTurnPending && pendingHeld === undefined && !tier1Gather && !tier1Card
          ? askAfterWaiting(internalDispatchCtx.execution_source, turn_state)
          : undefined;
        /** Not put to the owner, and nothing has run: the model reads why. */
        const refuse = (result: ChatDispatchResult): ChatDispatchResult => {
          safeBroadcast(deps.broadcast, {
            kind: 'chat.tool_call_completed',
            session_id,
            turn_id,
            tool_name,
            tier,
            status: 'error',
            reason: result.ok ? 'execution_error' : result.reason,
            detail: result.ok ? '' : result.detail ?? '',
          });
          return result;
        };
        // D-329 — a call its own arguments refuse is not put to the owner: they would
        // approve it and then read that it did not run. The model reads the refusal now
        // and can call again (an AI sent an asset's details as `body`, live 2026-10-25).
        // 2026-12-12 (D-342 §67; the owner: "go ahead") — nor told "Not asked … it comes
        // after" while another waits, when nothing waiting could change what its check reads: told
        // that, the chat promised a change its check refused once the owner answered the first.
        if (!sameTurnPending && pendingHeld === undefined
          && (waitingFor === undefined || checkableWhileWaiting(turn_state, tool_name, arg_values))) {
          const refused = await deps.registry.checkBeforeAsking?.(tool_name, arg_values, internalDispatchCtx);
          if (refused) return refuse(refused);
        }
        if (waitingFor !== undefined) {
          // D-177 §N.15.9 — and its round gathers nothing more: a later call of the round must not
          // be asked ahead of this one.
          closeRoundGather(turn_state);
          return refuse({ ok: false, reason: 'not_asked_yet', detail: notAskedYetMessage(waitingFor) });
        }
        // No consumable approval — pause behind a card. Re-emit the
        // same turn's still-proposed plan for reconnect /
        // multi-client coherence (a late-surfacing client still sees
        // the pending card without re-issuing the rpc); mint a FRESH
        // proposal otherwise — including when the same turn holds a
        // spent (consumed / TTL-expired) approval: that grant is
        // used up, so this dispatch is a new ask, not a re-emit.
        const reEmit = sameTurnPending ? sameTurn : pendingHeld;
        // D-419 slice 3 — a goal's write that nothing can hold for its owner is not done, nor left as a card that only a
        // message of theirs in the goal's Chat could run.
        if (goalWake !== undefined && !holdsTier1) return refuseGoalCall('capacity_gap', 'The user cannot be asked for this here. Give it to them as a task instead.');
        let heldNotices: import('@recued/contracts').HeldCallNotices | undefined;
        /** What a goal's ask says it is for, once the goal keeps it. */
        let goalAsk: { readonly run_id: string; readonly why: readonly import('@recued/contracts').AiAutomationAskRow[] } | undefined;
        let proposal =
          reEmit ??
          planApprovalModule.buildPlanProposal({
            session_id,
            turn_id,
            ...(retry_of_plan_id !== undefined
              ? { retry_of_plan_id }
              : {}),
            tool: tool_name,
            tier,
            classification:
              retryTargetsOriginalTool
                ? retryOrigin.classification
                : entry.classification,
            args: arg_values,
            mintId,
            now,
          });
        if (!reEmit) {
          let resourceReview: ResourceReview | undefined;
          try { resourceReview = deps.getResourceReview?.()?.capture(tool_name, arg_values as Record<string, unknown>); }
          catch (error) {
            // 2026-12-28 — a change that cannot be looked at before it is asked for says why. It read `execution_error` alone, so
            // the model sent it again as it was. ⚠ Model-facing — see `chat-prompt-optimization-log.md`.
            if (!(error instanceof RpcError)) throw error;
            return refuse({ ok: false, reason: 'invalid_args', detail: error.message });
          }
          if (resourceReview) proposal.resource_review = resourceReview;
          // D-329 — the records it names, by their names, for its card and its ask. A lookup
          // that fails leaves the ids: the names are for the owner's eyes, never a gate.
          let recordLabels: ApprovalValueLabels | undefined;
          try {
            recordLabels = await deps.registry.askValueLabels?.(tool_name, arg_values, internalDispatchCtx);
          } catch (error) {
            console.warn(`[chat] the names for ${tool_name}'s approval were not read`, error);
          }
          // D-336 (spec §41) — and the people it carries, by the contacts they are.
          const valueLabels = mergeValueLabels(mergeValueLabels(recordLabels, heldPeopleValueLabels([arg_values], deps.getContactStore?.())),
            // D-343 — a due date on the owner's clock, so a wrong day reads as one.
            dueValueLabels(tool_name, arg_values, time_zone, dueBeforeOf(tool_name, arg_values)));
          if (valueLabels !== undefined) proposal = { ...proposal, value_labels: valueLabels };
          // D-336 slice G — what it meets (a save's contradictions), for its card, its ask and
          // the model. Told, never a gate: a lookup that fails tells nothing.
          try {
            heldNotices = await deps.registry.askNotices?.(tool_name, arg_values, internalDispatchCtx);
            if (heldNotices?.memory_conflicts !== undefined && heldNotices.memory_conflicts.length > 0) {
              proposal = { ...proposal, memory_conflicts: heldNotices.memory_conflicts };
            }
          } catch (error) {
            console.warn(`[chat] what ${tool_name}'s approval meets was not read`, error);
          }
          // Stored WITH its hold, before the hold is raised: an ask may be out from
          // the moment it is, and a proposal without the link would also be approvable
          // as a plain card, so the write could run twice.
          if (holdsTier1) {
            // D-336 slice E — and with what the owner may change on its card while approving.
            const editable = heldPlanEditableArgs(tool_name);
            // D-341 — and the trigger's pre-approval its ask offers, which the card offers too.
            let alwaysAllow: { readonly label: string; readonly note: string } | undefined;
            try {
              // D-410 slice 1a — inside an AI automation nothing stands in, so nothing standing is offered.
              alwaysAllow = tier1Grid === undefined && goalWake === undefined ? deps.holdAlwaysAllow?.(holdSource!, tool_name, arg_values) : undefined;
            } catch {
              alwaysAllow = undefined; // the ask still offers it; the card says yes once
            }
            proposal = {
              ...proposal,
              hold: {
                run_id: mintId(),
                ...(alwaysAllow !== undefined ? { always_allow: alwaysAllow.label, always_allow_note: alwaysAllow.note } : {}),
              },
              ...(editable !== undefined ? { editable_args: editable } : {}),
            };
          }
          // D-419 slice 3 — kept with the goal under the run that will hold it, before its owner can answer; and not asked
          // at all when it goes around an approval that waits, or a "no" (§5.11).
          if (goalWake !== undefined && proposal.hold !== undefined) {
            const { run_id } = proposal.hold;
            const kept = await deps.goalTools!()!.ask({ source: holdSource!, tool: tool_name, args: arg_values as Record<string, unknown>,
              title: tier1CallTitle(tool_name, arg_values, proposal.value_labels) ?? 'Something for this goal', run_id });
            if (!kept.ok) return refuseGoalCall('classification_blocked', kept.detail);
            goalAsk = { run_id, why: kept.why };
          }
          await deps.planApprovalStore.put(proposal);
          void safeLogActivity(
            deps.auditLog,
            'chat_plan_proposed',
            `${session_id}:${turn_id}:${tool_name}`,
            JSON.stringify({
              plan_id: proposal.plan_id,
              tier,
              classification: proposal.classification,
              ...(proposal.retry_of_plan_id !== undefined
                ? { retry_of_plan_id: proposal.retry_of_plan_id }
                : {}),
              ...(proposal.hold !== undefined ? { hold_run_id: proposal.hold.run_id } : {}),
            }),
          );
          if (proposal.hold !== undefined) {
            const run_id = proposal.hold.run_id;
            // D-410 slice 4a, part 2 — an AI automation's ask says what its host knows of the call and why it asks
            // (§15.5): a reply's text whole, whom it goes to and its thread; the ranks, term and cell; what a no does.
            const automationAsk = tier1Grid?.grid !== undefined ? {
              ...(aiAutomationPrepared?.rows !== undefined ? { held_details: aiAutomationPrepared.rows } : {}),
              ai_automation_rows: aiAutomationAskRows(tier1Grid.grid, { inCase: aiAutomationOf(holdSource)?.case_id !== undefined }),
              // D-410 slice 4b — and whose call it is, and the case it is in, by name.
              ...aiAutomationNamesFor(tier1Grid.grid.automation_id, session_id),
            } : goalAsk !== undefined ? {
              ...(goalPrepared?.ok === true && goalPrepared.rows !== undefined ? { held_details: goalPrepared.rows } : {}), ai_automation_rows: goalAsk.why,
            } : undefined;
            // D-410 slice 10 — a call waiting past its automation's limits joins the automation's batch: one ask an
            // hour for them all, the first of its hour asking on its own (§4, §5).
            const pastLimitOf = tier1Grid?.grid?.past_limit === true ? tier1Grid.grid.automation_id : undefined;
            const keepPastLimit = deps.aiAutomationKeepPastLimit;
            // D-410 slice 10 — and one its Notify first cell lets go at its time is kept as its automation's item: its
            // notice goes to the owner, and it goes unless they stop it (§4.1). It has a time of its own, so it is never
            // gathered into its round's one approval. Not kept, it asks at once with its own ask. Step 2d — one timed
            // for "Your day" or Close the day is kept only while that message reaches the owner beyond the app; while it
            // does not, it asks as any ask does, gathered with its round's.
            const itsTime = tier1Grid?.grid;
            const timing = itsTime?.notify_first?.timing;
            const keepForItsTime = deps.aiAutomationKeepNotifyFirst;
            let keeps = timing === 'short_wait';
            if ((timing === 'your_day' || timing === 'close_the_day') && keepForItsTime !== undefined) {
              try {
                keeps = await deps.aiAutomationMessageOn?.(timing) === true;
              } catch {
                keeps = false;
              }
            }
            const forItsTime = keeps && itsTime !== undefined && keepForItsTime !== undefined
              ? (hold: DeferredHold) => keepForItsTime(itsTime, { ...hold, tool_name, call_key: tier1CallKey })
              : undefined;
            // D-410 §15.5 (2026-12-17) — told before its ask goes, which is before its log entry: a messenger's ask
            // reads its kind from this. A note that fails costs the line, never the hold.
            if (tier1Grid?.grid !== undefined && holdSource !== undefined && deps.aiAutomationNoteHold !== undefined) {
              try {
                deps.aiAutomationNoteHold({ source: holdSource, tool_name, grid: tier1Grid.grid, hold_run_id: run_id });
              } catch (error) {
                console.warn(`[chat] ${tool_name}'s hold was not noted for its AI automation`, error);
              }
            }
            proposal = await holdProposal(proposal, run_id, forItsTime ?? (tier1Gather
              ? (hold) => deferToRound(turn_state, { ...hold, tool_name, call_key: tier1CallKey, args: arg_values })
              : tier1Card ? (hold) => deferToCard(turn_state, { ...hold, tool_name, call_key: tier1CallKey, args: arg_values })
              : pastLimitOf !== undefined && keepPastLimit !== undefined
                ? (hold) => keepPastLimit(pastLimitOf, { ...hold, tool_name, call_key: tier1CallKey })
                : undefined), automationAsk, forItsTime !== undefined);
            // D-419 slice 3 — an ask that could not go out is none: the goal forgets it, and its card goes.
            if (goalAsk !== undefined && proposal.hold === undefined) {
              deps.goalTools?.()?.unasked(holdSource!, goalAsk.run_id);
              try { await deps.planApprovalStore.resolve?.(proposal.plan_id, 'cancelled', now()); } catch { /* its card expires by itself */ }
              return refuseGoalCall('capacity_gap', 'The user could not be asked just now. Try once more in a later turn.');
            }
            // D-410 slice 4a — an AI automation's ask, into its log once its hold is out: its answer settles it.
            if (tier1Grid !== undefined && proposal.hold?.run_id === run_id) {
              logAutomationAction(tier1Grid, { hold_run_id: run_id, args_hash: proposal.args_hash });
            }
            // D-177 §N.15.9 (1c-b) — kept for its round's one approval: its card joins the round's
            // group, so the round's cards are one card (`hold.group`).
            // D-433 — or, kept for the reply's one approval, a line of its card (`hold.card`).
            const round = heldKept && tier1Gather && !heldForItsTime ? roundGroupKey(turn_state) : undefined;
            const group = heldKept && tier1Card ? `${CHAT_CARD_KEY}${turn_id}` : round !== undefined ? `${turn_id}:${round}` : undefined;
            if (group !== undefined && proposal.hold !== undefined) {
              proposal = (await deps.planApprovalStore.setHoldGroup?.(proposal.plan_id, run_id, group)) ?? proposal;
            }
          }
        }
        safeBroadcast(deps.broadcast, {
          kind: 'chat.plan_proposed',
          session_id,
          // The proposal's own turn: a held ask re-shown from a later turn keeps
          // the card it already has.
          turn_id: proposal.turn_id,
          plan_id: proposal.plan_id,
          ...(proposal.retry_of_plan_id !== undefined
            ? { retry_of_plan_id: proposal.retry_of_plan_id }
            : {}),
          tool: tool_name,
          tier,
          ...(proposal.resource_review ? { resource_review: proposal.resource_review } : {}),
          args: proposal.args,
          args_hash: proposal.args_hash,
          created_at: proposal.created_at,
          ...(proposal.hold !== undefined ? { held: true as const, hold_run_id: proposal.hold.run_id } : {}),
          ...(proposal.value_labels !== undefined ? { value_labels: proposal.value_labels } : {}),
          ...(proposal.hold !== undefined && proposal.editable_args !== undefined
            ? { editable_args: proposal.editable_args }
            : {}),
          ...(proposal.memory_conflicts !== undefined ? { memory_conflicts: proposal.memory_conflicts } : {}),
          ...(proposal.hold?.always_allow !== undefined ? { always_allow: proposal.hold.always_allow } : {}),
          ...(proposal.hold?.always_allow_note !== undefined ? { always_allow_note: proposal.hold.always_allow_note } : {}),
          ...(proposal.hold?.group !== undefined ? { group: proposal.hold.group } : {}),
          ...(proposal.hold?.card !== undefined ? { card: proposal.hold.card } : {}),
        });
        // D-336 slice G — what the write meets, told beside "it was sent to the owner".
        const told = heldNotices?.agent !== undefined ? ` ${heldNotices.agent}` : '';
        // D-329 — where else the owner answers it, as a held run says: "the app" is a guess
        // in a Telegram chat whose approval came with buttons (live, 2026-11-01). The
        // conversation's own channel first, when the request goes there.
        const heldDetail = (channels: readonly string[]): string => {
          const elsewhere = approvalElsewhereMessage(channels, approvalChannelOf(internalDispatchCtx.execution_source));
          const where = elsewhere !== undefined ? ` ${elsewhere}` : '';
          // D-419 slice 3 — a goal's turn does not wait for its owner's answer, and the next one is told it (§5.6).
          if (goalWake !== undefined) return `${GOAL_ASKED_DETAIL}${told}`;
          return `plan_id=${proposal.plan_id}. ${conversationCarriesOn(internalDispatchCtx.execution_source)
            ? HELD_WRITE_CARRIES_ON_DETAIL : HELD_WRITE_AWAITING_DETAIL}${where}${told}`;
        };
        const result: ChatDispatchResult = {
          ok: false,
          reason: 'awaiting_approval',
          // D-410 slice 10 — kept for its time: nobody is asked, and it goes unless the owner stops it.
          detail: proposal.hold === undefined ? `plan_id=${proposal.plan_id}${told}`
            : heldForItsTime ? `plan_id=${proposal.plan_id}. ${HELD_FOR_ITS_TIME_DETAIL}${told}`
              : heldDetail(heldApprovalChannels ?? []),
          // Its line follows the card (`ChatToolCall.awaiting_plan_id`); the model reads `detail`.
          awaiting_plan_id: proposal.plan_id,
          ...(proposal.hold !== undefined && heldForItsTime ? { held_for_its_time: true as const } : {}),
        };
        // D-337 slice K — held, it waits for the owner's answer, and the turn's further asks wait on it.
        // D-177 §N.15.9 (1c-b) — one kept for its round's approval waits with it, from the round's end,
        // and is told then where that went (D-329), as a write asked on its own is told now.
        // D-348 — a call of the turn's request, held: learned with the owner's answer to it.
        if (proposal.hold !== undefined) noteChainHeldRun(deps.chainEvidence?.(), turn_state, proposal.hold.run_id, now());
        if (proposal.hold !== undefined && heldKept && tier1Gather && !heldForItsTime) {
          const run_id = proposal.hold.run_id;
          withHeldRun(result, run_id);
          readsOnceAsked(turn_state, run_id, (channels) => withHeldRun({ ...result, detail: heldDetail(channels) }, run_id));
        } else if (proposal.hold !== undefined && !(heldKept && tier1Card) && proposal.hold.card !== `${CHAT_CARD_KEY}${turn_id}`) {
          // 2026-12-12 (D-342 §67) — with its arguments: a further call's own check may run first.
          noteWaitingInTurn(turn_state, tool_name, proposal.hold.run_id, arg_values);
        }
        safeBroadcast(deps.broadcast, {
          kind: 'chat.tool_call_completed',
          session_id,
          turn_id,
          tool_name,
          tier,
          status: 'error',
          reason: result.reason,
          detail: result.detail!,
        });
        return result;
      }
    }

    // D-196 — usage admission owns the last pre-dispatch boundary, after
    // known-tool, contract-carrier, and plan-approval checks. The optional
    // injection is the scope fence: normal chat/messenger and direct MCP never
    // provide it, so they cannot be charged by this hook.
    const llmGatewayUsageCall: LlmGatewayToolUsageCall = {
      session_id,
      turn_id,
      tool_name,
      arg_values,
      picker_target,
    };
    if (llm_gateway_tool_usage !== undefined) {
      let admission: LlmGatewayToolUsageAdmission;
      try {
        admission = await llm_gateway_tool_usage.admit(llmGatewayUsageCall);
      } catch (e) {
        admission = {
          admitted: false,
          result: {
            ok: false,
            reason: 'capacity_gap',
            detail:
              `llm_gateway tool usage admission failed: ${
                e instanceof Error ? e.message : String(e)
              }`,
          },
        };
      }
      if (!admission.admitted) {
        await savePlanExecution({
          status: 'failed',
          turn_id,
          reason: admission.result.reason,
          ...(admission.result.detail !== undefined
            ? { detail: admission.result.detail }
            : {}),
        });
        safeBroadcast(deps.broadcast, {
          kind: 'chat.tool_call_completed',
          session_id,
          turn_id,
          tool_name,
          tier,
          status: 'error',
          reason: admission.result.reason,
          ...(admission.result.detail !== undefined
            ? { detail: admission.result.detail }
            : {}),
          ...(consumedPlanId !== undefined ? { plan_id: consumedPlanId } : {}),
          ...(confirmedLocalExecution ? { plan_execution: confirmedLocalExecution } : {}),
        });
        return admission.result;
      }
    }

    const recordLlmGatewayToolUsage = async (): Promise<void> => {
      if (llm_gateway_tool_usage === undefined) return;
      try {
        await llm_gateway_tool_usage.record(llmGatewayUsageCall);
      } catch (e) {
        console.warn(
          `[llm_gateway] seller customer tool_call rollup failed for ${tool_name}: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    };
    const releaseLlmGatewayToolUsage = async (): Promise<void> => {
      if (llm_gateway_tool_usage === undefined) return;
      try {
        await llm_gateway_tool_usage.release(llmGatewayUsageCall);
      } catch (e) {
        console.warn(
          `[llm_gateway] seller customer tool_call reservation release failed for ${tool_name}: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    };

    // ⛔ D-228 slice 5 — THE PEER-DISPATCH BRANCH IS GONE. It routed a
    // `connection.mcp.<name>` target through `dispatchToolToPeer` with its own
    // `channel: 'mcp_wire'` / `tier: 3` envelope. No such target can arrive any
    // more: `set_picker` refuses one, and the MCP scope-picker that produced them
    // is retired. Every dispatch is now a Self dispatch through the local
    // registry below.

    const source = internalDispatchCtx!.execution_source
      ?? buildChatExecutionSource(session_id, turn_id);
    // Persist before crossing the tool boundary. A failed start write refuses
    // dispatch; a reconnect must never lose a call that actually started.
    // D-419 slice 3 — a goal's own Chat keeps its turns' calls too: it is what each wake did, for its owner to read.
    const durableOwnerConversation = goalWake !== undefined || (source.channel === 'chat'
      && source.actor === 'user_self' && source.contract_id === undefined)
      || (source.channel === 'schedule' && source.prompt_schedule !== undefined
        && source.contract_id === undefined);
    const durableCalls = durableOwnerConversation
      && 'chat_session_id' in source && source.chat_session_id === session_id
      && deps.chatStore.getSession(session_id) !== null
      ? deps.chatStore.toolCalls : undefined;
    // None beside a row the owner's recall does not read: `appendMessage` refuses it, so a goal's turn that had read an
    // email or found a contact could make no call after it (D-419 slice 3, live 2026-12-22).
    const candidates = () => recallCandidatesFor(source, get_retained_candidates?.() ?? []);
    // The installed recipe the call names, on its line while it runs and on its record (Live control).
    const recipe_name = calledRecipeTitle(deps.recipeTitle, { tool_name, tier, args: arg_values });
    const callStartedAt = now();
    let callMessageId: string | undefined;
    try {
      callMessageId = durableCalls ? await durableCalls.start({
        id: `tool:${mintId()}`, session_id, turn_id, tool_name, role: 'tool',
        ...(recipe_name !== undefined ? { recipe_name } : {}),
        content: renderToolRow(tool_name, arg_values, undefined),
        target_server: picker_target, picker_at_send: buildPickerAtSend(picker_target),
        model_used: { provider: 'recued', model_id: 'tool-call' },
        execution_source: source, ts: callStartedAt,
        retained_alias_candidates: candidates(),
      }) : undefined;
    } catch (error) {
      // Its caller hears only that it failed.
      console.error(`[chat] ${tool_name} was not called: its record could not be written`, error);
      await releaseLlmGatewayToolUsage();
      await savePlanExecution({ status: 'failed', turn_id,
        reason: 'execution_error' });
      throw error;
    }
    // D-348 §7.8 — a write a standing permission lets through (a write rule, "Allow in this chat", a
    // pre-approval, a request's rule) runs under a review of its change, as a card's does, and keeps
    // its receipt on its call's row, so its line offers Undo. Only a change Recued can undo has one;
    // a review that cannot be taken leaves the write as it ran before.
    let ruledReview: ResourceReview | undefined;
    if (ruledWrite && consumedPlanId === undefined && rawOpEntry === null && callMessageId !== undefined) {
      try {
        const review = deps.getResourceReview?.()?.capture(tool_name, arg_values as Record<string, unknown>);
        if (review !== undefined && reviewedLocalMutationKind(review) !== null) ruledReview = review;
      } catch { ruledReview = undefined; }
      // And the request's rule that let it through, so an undo of its change ends that rule.
      if (ruledReview !== undefined && chainedRuleId !== undefined) {
        try { deps.chainRules?.()?.noteRuleCall(callMessageId, chainedRuleId, now()); } catch { /* the undo ends no rule */ }
      }
      // And the request it was made for, whichever permission let it through: its undo resets that.
      if (ruledReview !== undefined) noteChainUnheld(deps.chainEvidence?.(), turn_state, { ref: callMessageId, session_id, at: now() });
    }
    // What a failed call that only looks something up says of itself: it changed nothing, so its answer needs no notice, and
    // a scheduled prompt that went on and answered is finished. The turn cannot tell one of a pack or a recipe by its name.
    const onlyReadMark = async (): Promise<{ only_read?: true }> =>
      entry?.classification === 'read' || await calledRecipeOnlyReads(deps.recipeOnlyReads, { tool_name, tier, args: arg_values })
        ? { only_read: true } : {};
    const saveOutcome = async (outcome: ChatDispatchResult): Promise<void> => {
      if (!durableCalls || !callMessageId) return;
      // Keep the origin even if the result write fails, so turn-end can retry
      // the same row and settlement without dispatching the operation again.
      markChatToolCallSaved(outcome, callMessageId);
      if (outcome.run_id !== undefined) durableCalls.bind(callMessageId, outcome.run_id);
      if (isNonTerminalToolResult(outcome)) {
        // D-410 ruling 22 — a call held for a colleague keeps whose yes it waits for.
        durableCalls.hold(callMessageId, outcome.ok && outcome.run_held?.kind === 'colleague' ? outcome.run_held.colleague : undefined);
      } else {
        await deps.chatStore.appendMessage({
          id: `${callMessageId}:result`, session_id, turn_id, role: 'tool',
          pair_id: durableCalls.get(callMessageId)?.run_id ?? callMessageId,
          content: renderToolRow(tool_name, undefined, resultForRow(outcome)),
          target_server: picker_target, picker_at_send: buildPickerAtSend(picker_target),
          model_used: { provider: 'recued', model_id: 'tool-call' },
          // A row the owner's recall reads waits for its turn's end; any other (a goal's) has nothing to wait for.
          execution_source: source, ts: now(), source_lifecycle: recallReads(source) ? 'pending' : 'finalized',
          tool_call_settlements: [toolCallSettlement(callMessageId, outcome)],
        });
      }
      safeBroadcast(deps.broadcast, { kind: 'chat.session_changed', session_id,
        field: 'tool_call', value: durableCalls.get(callMessageId) });
    };
    const failedOutcomeWrite = (error: unknown): void => {
      console.error('[chat] tool result persistence failed', error);
      try {
        if (callMessageId && durableCalls) {
          durableCalls.interrupt(callMessageId);
          safeBroadcast(deps.broadcast, { kind: 'chat.session_changed', session_id,
            field: 'tool_call', value: durableCalls.get(callMessageId) });
        }
      } catch (writeError) { console.error('[chat] tool interruption persistence failed', writeError); }
    };

    safeBroadcast(deps.broadcast, {
      kind: 'chat.tool_call_started',
      session_id,
      turn_id,
      tool_name,
      tier,
      args: arg_values,
      ...(recipe_name !== undefined ? { recipe_name } : {}),
      ...(callMessageId ? { call_id: callMessageId } : {}),
      ...(consumedPlanId !== undefined ? { plan_id: consumedPlanId } : {}),
    });
    const startedAt = now();
    let result: ChatDispatchResult;
    try {
      result = await runWithExecutionCaseVerificationContext(
        { session_id, turn_id },
        () => withToolProgress(callMessageId && durableCalls ? (progress) => {
          if (!durableCalls.displayProgress(callMessageId!, progress, now())) return;
          safeBroadcast(deps.broadcast, { kind: 'chat.session_changed', session_id,
            field: 'tool_call', value: durableCalls.get(callMessageId!) });
        } : undefined, () => withChatToolCallContext({
          bind: (run_id, recipe_id) => {
            if (callMessageId) durableCalls?.bind(callMessageId, run_id, recipe_id);
          },
          progress: (run_id, at, stalled) => {
            if (!callMessageId || !durableCalls?.progress(callMessageId, run_id, at, stalled)) return false;
            safeBroadcast(deps.broadcast, { kind: 'chat.session_changed', session_id,
              field: 'tool_call', value: durableCalls.get(callMessageId) });
            return true;
          },
        }, () => rawOpEntry !== null
          ? deps.rawOpDispatch !== undefined
            ? deps.rawOpDispatch(tool_name, arg_values, internalDispatchCtx!, ...(goalAskFirst !== undefined ? [{ askFirst: goalAskFirst }] : []))
            : Promise.resolve({
                ok: false as const,
                reason: 'execution_error' as const,
                detail: 'raw op dispatch unavailable',
              })
          : withResourceReview(consumedResourceReview ?? ruledReview, () => {
              if (consumedPlanId) captureResourceReview(deps.getResourceReview?.(), tool_name,
                arg_values as Record<string, unknown>, consumedResourceReview, true);
              // D-325 — the owner's own yes, never a household member's under a contract:
              // an asset reading the call writes is then the owner's own sample.
              const ownerApproved = (consumedPlanId !== undefined || ruledWrite) && ownerApprovesCallsOf(source);
              // D-410 slice 10 — and an AI automation's call its cell let go says no person read it (§5).
              const dispatch = () => deps.registry.dispatch(tool_name, arg_values, {
                ...internalDispatchCtx!,
                ...(ownerApproved ? { owner_approved: true as const } : {}),
                ...(aiAutomationUnreviewed ? { ai_automation_unreviewed: true as const } : {}),
              });
              return consumedPlanId && consumedResourceReview && deps.planApprovalStore?.runLocalMutation
                ? deps.planApprovalStore.runLocalMutation(consumedPlanId, turn_id, source,
                    () => {
                      if (deps.validateLocalMutation) deps.validateLocalMutation(source, tool_name);
                      else if (executionSourceContractId(source) !== undefined) throw new Error('The original Chat write authority is unavailable.');
                    }, dispatch)
                : ruledReview !== undefined && callMessageId !== undefined && durableCalls !== undefined
                  ? durableCalls.runLocalMutation(callMessageId, source, ruledReview, dispatch)
                  : dispatch();
            }))),
      );
    } catch (e) {
      const failure: ChatDispatchResult = { ok: false, reason: 'execution_error',
        detail: e instanceof Error ? e.message : String(e), ...await onlyReadMark() };
      ranFor(failure);
      try { await saveOutcome(failure); }
      catch (error) { failedOutcomeWrite(error); }
      await releaseLlmGatewayToolUsage();
      if (consumedPlanId !== undefined) {
        await savePlanExecution({
          status: 'failed',
          turn_id,
          reason: 'execution_error',
          ...(consumedResourceReview && failure.detail !== undefined ? { detail: failure.detail } : {}),
        });
      }
      safeBroadcast(deps.broadcast, {
        kind: 'chat.tool_call_completed',
        session_id,
        turn_id,
        tool_name,
        tier,
        status: 'error',
        reason: 'execution_error',
        ...(consumedResourceReview && failure.detail !== undefined ? { detail: failure.detail } : {}),
        ...(consumedPlanId !== undefined ? { plan_id: consumedPlanId } : {}),
        ...(confirmedLocalExecution ? { plan_execution: confirmedLocalExecution } : {}),
      });
      // Only the cooperative loop needs the internal result envelope. Direct
      // dispatch callers keep the original thrown error and its type.
      throw callMessageId && get_retained_candidates !== undefined
        ? rememberChatToolCallFailure(e, failure) : e;
    }
    const durationMs = now() - startedAt;
    ranFor(result);
    if ((!result.ok || result.run_failed !== undefined) && !isNonTerminalToolResult(result)) result = { ...result, ...await onlyReadMark() };
    try { await saveOutcome(result); }
    catch (error) { failedOutcomeWrite(error); }
    // D-337 — a run held where no tool-call row is kept is watched instead, so it is found
    // again when it settles. Best effort: a watch not kept leaves the run settling as before.
    if (durableCalls === undefined && result.run_id !== undefined && isNonTerminalToolResult(result)) {
      try {
        deps.heldRunWatches?.watch({
          run_id: result.run_id, session_id, turn_id, tool_name, called_at: callStartedAt, source,
        });
      } catch (error) {
        console.warn(`[chat] held run ${result.run_id} was not watched`, error);
      }
    }
    registerVisibleRecallToolResult(turn_state, tool_name, result);
    // D-337 slice K — a run or pack action held for the owner's approval: the turn's further asks
    // wait on it.
    // D-177 §N.15.9 — a run kept for its round's gathered approval waits with that, from the round's
    // end. A call not asked closes its round's gather: nothing held after it joins.
    if (result.ok && result.run_held?.kind === 'approval' && result.run_held.gathered !== true) {
      noteWaitingInTurn(turn_state, tool_name, result.run_id);
    }
    // D-348 — a call of the turn's request, held (a gathered one too): learned with the owner's answer.
    if (result.ok && result.run_held?.kind === 'approval') noteChainHeldRun(deps.chainEvidence?.(), turn_state, result.run_id, now());
    // §7.8 — one that held nothing: a change a permission let it make without asking, undone, resets
    // the request all the same.
    // D-410 ruling 22 — a call held for a colleague's yes held something too, and teaches nothing: the owner did not answer.
    else if (result.run_id !== undefined && !(result.ok && result.run_held?.kind === 'colleague')) {
      noteChainUnheld(deps.chainEvidence?.(), turn_state, { ref: result.run_id, session_id, at: now() });
    }
    if (!result.ok && result.reason === 'not_asked_yet') closeRoundGather(turn_state);
    // Only a SELF dispatch can deep-link into this client's Logs host. Peer
    // results may carry a run id from the remote executor, but that id is not
    // addressable through the local Logs route and is deliberately ignored in
    // `dispatchToolToPeer`.
    const runAddress =
      result.run_id !== undefined ? { run_id: result.run_id } : {};
    // 2026-12-25 — the call's own record, which says how it ended: one held here logs `ok` now, whatever the owner's
    // answer will be. Read by the learner (`execution-case-compiler.ts`).
    const callAddress = callMessageId !== undefined ? { call_id: callMessageId } : {};
    if (result.ok) {
      // D-182 — a recipe run that FAILED (not held for approval) reads as an ERROR
      // row in the user's activity, even though the model-facing result stays
      // `ok: true` (the tuned anti-loop posture — the model still gets the full
      // errors[] via `return result` below to narrate). Without this, a failed cli
      // run showed a misleading "used X ✓".
      if (result.run_failed) {
        await savePlanExecution({
          status: 'failed',
          turn_id,
          reason: 'execution_error',
          detail: result.run_failed.detail,
          ...runAddress,
        });
        safeBroadcast(deps.broadcast, {
          kind: 'chat.tool_call_completed',
          session_id,
          turn_id,
          tool_name,
          tier,
          status: 'error',
          reason: 'execution_error',
          detail: result.run_failed.detail,
          ...runAddress,
          ...(consumedPlanId !== undefined ? { plan_id: consumedPlanId } : {}),
          ...(confirmedLocalExecution ? { plan_execution: confirmedLocalExecution } : {}),
        });
      } else {
        const result_ref = `${session_id}:${turn_id}:${tool_name}`;
        await savePlanExecution(result.run_held
          ? {
              status: 'held',
              turn_id,
              result_ref,
              hold_kind: result.run_held.kind,
              ...runAddress,
            }
          : {
              status: 'completed',
              turn_id,
              result_ref,
              ...runAddress,
            },
        );
        safeBroadcast(deps.broadcast, {
          kind: 'chat.tool_call_completed',
          session_id,
          turn_id,
          tool_name,
          tier,
          status: 'ok',
          result_ref,
          ...runAddress,
          ...(result.run_held ? { run_held: result.run_held.kind } : {}),
          ...(consumedPlanId !== undefined ? { plan_id: consumedPlanId } : {}),
          ...(confirmedLocalExecution ? { plan_execution: confirmedLocalExecution } : {}),
        });
      }
      await safeLogActivity(
        deps.auditLog,
        'chat_tool_call',
        `${session_id}:${turn_id}:${tool_name}`,
        toolCallDetail({
          channel: 'internal_function_call' satisfies ChatDispatchChannel,
          tier,
          status: result.run_failed ? 'error' : 'ok',
          duration_ms: durationMs,
          ...callAddress,
        }),
      );
      if (result.run_held || result.run_failed) await releaseLlmGatewayToolUsage();
      else await recordLlmGatewayToolUsage();
      return result;
    }
    const ownerDetail = result.app_error ?? result.detail;
    await savePlanExecution({
      status: 'failed',
      turn_id,
      reason: result.reason,
      ...(ownerDetail !== undefined ? { detail: ownerDetail } : {}),
      ...runAddress,
    });
    safeBroadcast(deps.broadcast, {
      kind: 'chat.tool_call_completed',
      session_id,
      turn_id,
      tool_name,
      tier,
      status: 'error',
      reason: result.reason,
      ...(ownerDetail ? { detail: ownerDetail } : {}),
      ...runAddress,
      ...(consumedPlanId !== undefined ? { plan_id: consumedPlanId } : {}),
      ...(confirmedLocalExecution ? { plan_execution: confirmedLocalExecution } : {}),
    });
    await safeLogActivity(
      deps.auditLog,
      'chat_tool_call',
      `${session_id}:${turn_id}:${tool_name}`,
      toolCallDetail({
        channel: 'internal_function_call' satisfies ChatDispatchChannel,
        tier,
        status: 'error',
        reason: result.reason,
        duration_ms: durationMs,
        ...callAddress,
      }),
    );
    await releaseLlmGatewayToolUsage();
    return result;
  };

  // D-160 A.8 step 6 — the channel-agnostic turn driver shared by the chat
  // `runTurn` and the messenger `runMessengerTurn` (N.9 inversion-of-control:
  // the framework owns the loop; the channel-specifics are injected). It
  // builds the per-turn shared `state` (seeded with the `catalog` hook's
  // inputs) + the `TurnExecutor` closure that READS the before-turn hooks'
  // decisions off the shared `state` + prompt draft, ENACTs the SI
  // Checkpoint 1 transparency + the PII egress plan, runs `runChatTurn` (the
  // surface-agnostic MECHANICS — per-round AI call + cooperative tool loop +
  // in-turn enforcement), stashes the after-turn inputs, and maps
  // `RunChatTurnResult` → the framework `TurnOutput`. BOTH surfaces run THIS
  // executor over the SAME constructor-built `streamRegistry` (the s5 hooks)
  // via `runStream` — that IS the step-6 reuse — differing only in the
  // injected `Channel` + inbound + finalize.
  //
  // The rich SI-transparency + `runChatTurn` tool-call / multi-turn events
  // route through the injected `emit`, so the messenger surface (whose
  // out-stream is a selective projection that renders neither — N.6) passes a
  // no-op while chat passes its D-121 bus emitter (the webclient renders the
  // live stream). The GENERIC final delta still flows through `ctx.out.token`
  // → the channel sink: chat streams it to the webclient, the messenger
  // channel drops `token` events and delivers only the final `message` via
  // its transport (the framework's post-`update` `out.message`).
  /** D-408 — the reply draft an answer names: kept when the turn read that email with `mail.read`; otherwise, when
   *  one of the turn's mail results returned that email (a `mail.search` match), it is read now through the turn's
   *  own dispatch (the owner's switches apply) and held to the same checks. An email the turn never found is never
   *  read for it: a read made after the answer is not held to the model's evidence rule, so this check is that rule
   *  here. A live model named the right email after only a `mail.search`, twice running
   *  (`d-408-telegram-save.mjs`, 2026-11-27), and the draft was lost: Telegram showed a bare reply with nothing
   *  saying it was one. */
  const replyDraftFor = async (
    readThreads: ReadLinkedMailThreads | undefined, output: import('@recued/contracts').AIOutput | undefined, answer: string,
    calls: ReadonlyArray<{ tool_name: string; args: unknown; result?: unknown }> | undefined,
    read: (ref: { slug: string; record_id: string }) => Promise<ChatDispatchResult>,
  ): Promise<import('@recued/contracts').ChatMailReplyDraft | undefined> => {
    const kept = await captureMailReplyDraft(readThreads, deps.mailboxIncarnation, output, answer, calls);
    const [target] = chatMailRefsOf([output?.mail_reply_draft]);
    if (kept !== undefined || !target) return kept;
    // A read the turn made and the checks refused stays refused: it is not read again.
    if ((calls ?? []).some(call => call.tool_name === 'mail.read' && typeof call.args === 'object' && call.args !== null
      && (call.args as { record_id?: unknown }).record_id === target.record_id)) return undefined;
    const named = (value: unknown, depth = 0): boolean => {
      if (depth > 8 || value === null || typeof value !== 'object') return false;
      if (Array.isArray(value)) return value.some(item => named(item, depth + 1));
      const row = value as Record<string, unknown>;
      return (row.record_id === target.record_id && (row.slug === target.slug || row.collection_slug === target.slug))
        || Object.values(row).some(item => named(item, depth + 1));
    };
    if (!(calls ?? []).some(call => call.tool_name.startsWith('mail.') && named(call.result))) return undefined;
    const ref = { slug: target.slug, record_id: target.record_id };
    const result = await read(ref).catch(() => undefined);
    return result === undefined ? undefined : captureMailReplyDraft(readThreads, deps.mailboxIncarnation, output, answer,
      [...(calls ?? []), { tool_name: 'mail.read', args: ref, result }]);
  };

  const buildTurnDriver = (params: {
    readonly assert_active?: (() => void) | undefined;
    readonly session_id: string;
    readonly turn_id: string;
    readonly continuation_of_turn_id?: string;
    /** D-348 — the owner's own words, for a turn they opened (not a continuation, not a scheduled
     *  prompt): the request the turn's held calls are learned under. */
    readonly owner_words?: string;
    readonly automation_reply?: string;
    /** Explicit reply or the immediately preceding answer. For read-only context only. */
    readonly automation_context?: string;
    readonly connected_pdf?: ConnectedPdfContext;
    /** 2026-11-21 — the answer before this turn's message stopped at its round limit (`BuiltChatTail`). */
    readonly previous_turn_reached_round_limit?: true;
    /** 2026-12-02 (D-342 §27 item 4) — a close's turn: its request records hold the requests received from here on
     *  (`closingRecordsSince`, `requestEvidenceSince`). */
    readonly records_since?: number;
    /** 2026-12-05 — a close's turn, or the turn after its record's yes: the waiting statements its record holds once made
     *  (`closingStatementsOf`, the turn's `closing_statements`). */
    readonly closing_statements?: ClosingStatements;
    readonly retry_of_plan_id?: string;
    /** Explanation-only policy enforced again at dispatch. */
    readonly read_only?: boolean;
    readonly revision_of_plan_id?: string;
    readonly mail_work?: import('@recued/contracts').MailWorkReadRequest;
    /** D-406 — the emails the owner picked for the turn's message, read before its first round. */
    readonly mail_refs?: readonly ChatMailRef[];
    /** D-408 slice 7 — a messenger turn from the connection's enrolled owner (`MessengerTurnInput.owner_verified`). */
    readonly messenger_owner?: true;
    /** D-406 (Q4) — the calendar events the owner picked for the turn's message, read before its first round. */
    readonly calendar_refs?: readonly ChatCalendarRef[];
    /** D-419 §5.13 — what is read for a goal's turn before its first round, after its record. */
    readonly goal_opens?: readonly GoalOpening[];
    /** D-337 — the answered calls the turn opens holding. */
    readonly held_results?: ReadonlyArray<ChatPriorToolCall>;
    /** With `held_results`: whether they answer calls of one request (`ChatTurnInput.held_several_requests`). */
    readonly carried_on?: SpanCarriedOn;
    /** D-337 — told once, before the turn's first tool call (`ChatTurnInput.held_acted`). */
    readonly on_first_dispatch?: () => void;
    /** D-337 slice M — awaited before each tool call: a quiet try again writes its record before
     *  the first call's row (`ChatTurnInput.held_retry`). */
    readonly before_dispatch?: () => Promise<void>;
    readonly picker_target: ChatPickerTarget;
    readonly dispatch_peer_name: string | null;
    /** The turn's REAL channel-minted `ExecutionSource` — chat's
     *  `buildChatExecutionSource` or the messenger inbound's
     *  `(messenger × user_self)` source. Threaded through `runChatTurn`
     *  onto every tool dispatch so the execute-handler's policy gate +
     *  session-grant machinery key the TRUE `(channel × actor)` cell. */
    readonly execution_source: ExecutionSource;
    /** Snapshot paired with a contract-bearing shared-turn source. */
    readonly contract_snapshot?: ContractSnapshot;
    /** Per-request gateway counter. Omitted by normal chat/messenger. */
    readonly llm_gateway_tool_usage?: LlmGatewayToolUsageMeter;
    /** The turn's I-7 hop token (`ChannelInbound.dispatch_depth`) —
     *  rides beside the source through the same dispatch chain (D-160
     *  P3), so a re-entrant messenger fire's tool dispatches carry
     *  their true dispatch-tree depth into the Gateway ceiling. */
    readonly dispatch_depth: number;
    readonly content_parts: readonly ContentPromptPart[];
    readonly attachment_refs?: readonly { file_ref: string; filename: string }[];
    /** D-417 (F3) — the stored files the turn's message carries, looked up before its first round unless the owner
     *  uploaded them (`pickedFileReads`). Absent for a recording whose words are the message. */
    readonly attached_files?: readonly AttachedFile[];
    /** D-213 — exact source rows already represented in the live prompt. */
    readonly visible_recall_item_ids?: readonly string[];
    readonly model_layer: ChatModelRoutingLayer;
    readonly model_hint?: ChatModelHint;
    /** D-191 Phase 6 — the picked slot key, threaded so the turn pins it. */
    readonly model_source_id?: ChatModelSourceId;
    /** D-193 — the requesting user's IANA timezone (surface-supplied);
     *  threads to `runChatTurn` → the current-time prompt anchor. */
    readonly time_zone?: string;
    readonly emit: (event: BroadcastChatEvent) => void;
  }): {
    streamState: Map<string, unknown>;
    turnExecutor: TurnExecutor;
    getCapturedResult: () => RunChatTurnResult | undefined;
    /** The turn's captured egress packets (aliased, per AI call) — read after
     *  the turn to persist as egress history against the assistant message. */
    getModelInputs: () => readonly CapturedChatModelInput[];
    getPlannerRounds: () => number;
    getRetainedCandidates: () => readonly RetainedAliasCandidate[];
    /** D-408 — one email read after the answer through this turn's dispatch (`replyDraftFor`). */
    readForReplyDraft: (ref: { slug: string; record_id: string }) => Promise<ChatDispatchResult>;
  } => {
    const { session_id, turn_id, picker_target, emit } = params;
    // The turn's grant-decided entries, read once for the turn. Its setup asked for them 4 or 5 times
    // (the catalog, its budget fit, the named pages, the toolkits it lists), and each was a full listing
    // of every recipe, twice over: measured 2026-11-08, 780 entries at 0.2 to 1.1 s a listing, the
    // largest share of a turn's work before its first model call. One snapshot for the turn's setup,
    // which read them once each before; for any other source the catalog reads as before.
    let turnEntries: ReadonlyArray<ToolEntry> | undefined;
    const entriesOfTurn = (): ReadonlyArray<ToolEntry> => (turnEntries ??= catalogEntriesFor(params.execution_source));
    const turnCatalogEntries: ChatCatalogEntries = (source) =>
      (source === params.execution_source ? entriesOfTurn() : undefined);
    // Resolved before the turn's first prompt, and passed to the turn as its
    // reader: the turn reads it again before each later prompt and fold
    // (`refreshInputTokenBudget`), so what an endpoint teaches while the turn
    // runs — the provider's count of its calls, an input it accepted — applies
    // within it (2026-11-20). Absent dep or an unknown window yields
    // `undefined` — today's behaviour exactly.
    const goalWake = goalWakeOf(params.execution_source);
    const accountPool = goalWake?.account_pool === true || (params.execution_source.channel === 'schedule'
      && params.execution_source.prompt_schedule?.account_pool === true);
    const budgetRoute = {
      ...(accountPool ? { account_pool: true as const } : {}),
      layer: params.model_layer,
      ...(params.model_hint !== undefined ? { hint: params.model_hint } : {}),
      ...(params.model_source_id !== undefined
        ? { source_id: params.model_source_id }
        : {}),
    };
    const resolveTurnInputTokenBudget = (): number | undefined => deps.resolveInputTokenBudget?.(budgetRoute);
    // 2026-12-21 — and the budget a fold's own call is held to, for the same route.
    const resolveTurnBriefTokenBudget = (): number | undefined => deps.resolveBriefTokenBudget?.(budgetRoute);
    const chatInputTokenBudget = resolveTurnInputTokenBudget();
    const streamState = new Map<string, unknown>();
    if (params.connected_pdf) streamState.set(CONNECTED_PDF_TURN_KEY, params.connected_pdf);
    // D-338 — the turn's clock for the before-turn hooks, from the inputs `runChatTurn`
    // resolves its own from: the situation lookup writes an item's time on it.
    streamState.set(CHAT_TURN_TIME_ZONE_STATE_KEY, resolveChatTimeZone(params.time_zone, deps.serverTimeZone?.()));
    // The owner's ordinary turn: their own chat, no contract, their own model, not a read-only,
    // mail-work, retried or continued turn. The Yours prefetch's capture and D-405's setup hint both
    // take exactly this turn, from this one definition.
    const ownerDirectTurn = params.execution_source.channel === 'chat' && params.execution_source.actor === 'user_self'
      && !executionSourceHasContract(params.execution_source) && picker_target === 'self'
      && !params.mail_work && !params.retry_of_plan_id && !params.revision_of_plan_id && !params.continuation_of_turn_id;
    const ownerOrdinaryTurn = ownerDirectTurn && !params.read_only;
    const prefetchSourceCapture = ownerOrdinaryTurn ? registerSituationPrefetchSourceCapture(streamState) : undefined;
    if (params.continuation_of_turn_id !== undefined) {
      streamState.set(SPAN_ANCHOR_EXPLICIT_CONTINUATION_STATE_KEY, {
        origin_turn_id: params.continuation_of_turn_id,
        ...(params.carried_on !== undefined ? { carried_on: params.carried_on } : {}),
      });
    }
    // D-348 — the request this turn is part of, for the calls it holds to be learned with: the
    // owner's words open one, a turn that continues another joins that one's.
    const chainRequest = openChainRequest(deps.chainEvidence?.(), {
      session_id,
      turn_id,
      source: params.execution_source,
      ...(params.continuation_of_turn_id !== undefined
        ? { continuation_of_turn_id: params.continuation_of_turn_id }
        : params.owner_words !== undefined ? { words: params.owner_words } : {}),
      at: now(),
    });
    if (chainRequest !== undefined) streamState.set(CHAIN_REQUEST_STATE_KEY, chainRequest);
    // D-213 — the interaction lane admits on THIS source, not on the dispatch
    // ctx's (which defaults an absent source to the owner). Registered by the
    // two turn surfaces only: chat passes its own, messenger passes its
    // inbound's, and anything that never opened a turn registers nothing.
    registerRecallTurnSource(streamState, params.execution_source);
    registerVisibleInteractionItemIds(
      streamState,
      params.visible_recall_item_ids ?? [],
    );
    // Lever-2 per-slot — resolve the catalog projection ONCE for this turn from
    // the turn's ACTUAL routing (layer + source_id), normalized via
    // `resolveCatalogSource` so the catalog thins the SAME model the executor
    // routes to (a layer override without a matching source pin must not thin
    // the wrong source). The SAME object feeds the catalog build (via the seed
    // below) and the system-prompt `catalog_mode` (below) → presentation +
    // guidance agree; turn-fixed routing → turn-invariant (D-164 prefix-safe).
    const catalogSource = resolveCatalogSource(
      params.model_layer,
      params.model_source_id,
    );
    const requestedProjection = resolveTurnProjection(catalogSource);
    // ⛔⛔ RUNG 0 — THE ONLY TRIM THAT CAN REACH THE CATALOG. Every rung in
    //   `chat-turn-executor.ts` runs BELOW it: `composePrompt()` passes
    //   `available_tools` through unchanged on all six recompositions, because
    //   it is the D-164 cacheable prefix. So when the catalog alone exceeds the
    //   budget, the ladder evicts the whole conversation, drops every tool
    //   result, and still cannot fit — measured at 6 tail rows down to 1 with
    //   the prompt still over. Deciding the MODE is the only lever that helps,
    //   and this is the one place that knows both the budget and the catalog.
    //
    // ⚠ Costs nothing when there is no budget: `fitCatalogModeToBudget`
    //   short-circuits before calling `measureCatalogTokens`, so an endpoint
    //   that has never refused anything never builds a catalog twice.
    const fittedMode = fitCatalogModeToBudget({
      mode: requestedProjection.mode,
      inputTokenBudget: chatInputTokenBudget,
      measureCatalogTokens: (mode) => estimateConservativeMessagesTokens([{
        role: 'user',
        content: JSON.stringify(
          // ⚠ `params.execution_source`, NOT `catalogSource`. Two different
          // axes share the word "source": `catalogSource` is the MODEL source
          // (which slot/pool the turn routes to, and so which projection
          // applies), while `buildCatalog`'s third argument is the
          // EXECUTION source, which decides Tier-2 grant filtering. Passing
          // the wrong one measures a catalog the turn would never be shown.
          buildCatalog(picker_target, { ...requestedProjection, mode }, params.execution_source, turnCatalogEntries),
        ),
      }]),
    });
    const perTurnProjection: ChatCatalogProjectionConfig =
      fittedMode === requestedProjection.mode
        ? requestedProjection
        : { ...requestedProjection, mode: fittedMode };
    // DECIDE inputs → seed `state` for the `catalog` before-turn hook (A.8
    // step 4): it reads the per-turn picker target off the shared `state`,
    // assembles `available_tools` via the bound `buildCatalog`, and writes
    // them back for the executor to ENACT (N.9). Seeded pre-`runStream` so
    // the before-turn `prompt` hook sees it (the framework treats this
    // caller-provided map identically to its default; pre-seeding keys a
    // hook reads is the caller's responsibility — `pipeline.ts` § `state`).
    streamState.set(CHAT_CATALOG_INPUTS_STATE_KEY, {
      picker_target,
      projection: perTurnProjection,
      entries: turnCatalogEntries,
    } satisfies ChatCatalogInputs);
    let capturedTurnResult: RunChatTurnResult | undefined;
    // Egress history (D-167 transparency): the aliased model-bound packets sent
    // this turn, one per AI call, collected by the PII wrapper's sink and
    // persisted against the assistant message after it's appended.
    const modelInputs: CapturedChatModelInput[] = [];
    let plannerRounds = 0;
    const retainedCandidates = new Map<string, RetainedAliasCandidate>();
    // ⛔ THE SAME PREFIX THE TURN-END WRITE USES, minted here because the
    // mid-turn write happens FIRST. If these ever diverge the dedup set still
    // suppresses the second write but under a DIFFERENT id, so the pointer's
    // handle would name a row that the turn-end loop then wrote again under
    // another name — two rows for one result, which is the one thing the
    // dedup exists to prevent.

    const turnExecutor: TurnExecutor = async (ctx): Promise<TurnOutput> => {
      params.assert_active?.();
      let answerStreamed = false;
      let dispatched = false;
      // ENACT (N.9): read the before-turn hooks' decisions. The
      // `correction-learning` hook contributed its flat "recent
      // corrections — …" summary to the prompt draft (filter to its
      // source so the SI hook's own pre-synthesis prompt contribution
      // never leaks into the turn's correction context — preserving the
      // prior gather, which captured ONLY correction-learning's parts);
      // the `standing-instructions` Checkpoint 1 hook wrote its
      // pre-synthesis result to `state`.
      const correctionContext = ctx.prompt
        .parts()
        .filter(
          (part): part is TextPromptPart =>
            (part.role === 'system' || part.role === 'context')
            && part.source === CORRECTION_LEARNING_MIDDLEWARE_ID,
        )
        .map((part) => part.text);
      const executionCaseContext = readExecutionCaseContext(ctx.state);
      // ⛔ D-219's precedent card is REMOVED from this surface; nothing writes
      // this state any more, so the read is deleted with it rather than left to
      // resolve `undefined` forever. A reader with no writer is the shape that
      // makes a deleted feature look merely dormant.
      // Evidence + what survives: `wire-execution-cases.ts`.
      const content = assembleChatPromptContent([
        ...params.content_parts,
        ...ctx.prompt.parts().filter((part): part is ContentPromptPart => part.role === 'content'),
      ]);
      // ENACT (N.9) the PII egress plan `pii-protect` DECIDED in the before-turn
      // phase. Read it HERE (hoisted ahead of its wire-seam use below) so the
      // prefetch gather can alias its entity payload against the turn's SHARED
      // session ledger — the same ledger the wire seam later uses for tool
      // results + content text, so one contact renders to one alias everywhere.
      // Built from the RAW message; the PII egress aliases `index_context` at the
      // single boundary (it is enumerated in `uniformContentScanDataFields`), so
      // a term the ledger knows renders as the SAME alias here and in
      // `user_message` — the model can still join them, and no raw name ships.
      // D-419 slice 3 — never for a goal's turn: the probe reads every store of the owner's, and the goal only what they
      // let it use. It starts from its record.
      const indexContext = deps.buildIndexContext && goalWake === undefined
        ? await deps.buildIndexContext(
            content.user_message,
            buildInternalDispatchCtx(
              params.session_id,
              params.turn_id,
              params.execution_source,
              params.contract_snapshot,
              params.dispatch_depth,
            ),
            // D-213 — the exact rows already in this packet (tail + current user
            // row). The probe hands these to the recall lane so it excludes them
            // at search time; everything OLDER in this session stays nameable.
            params.visible_recall_item_ids ?? [],
          ).catch(() => undefined)
        : undefined;
      // D-405 slice 1 — a setup hint from the owner's message itself (ruling P1), on their ordinary turn
      // only: its step joins the answer's row, and the model reads one line of it (P5). Never a step an
      // earlier answer of this conversation carried (P3), and within SETUP_HINT_BUDGET_MS: a hint is an
      // extra, and anything that fails or runs long leaves the turn as it was.
      // ⛔ The owner's own words, not the message the model is sent: that one ends with the attached
      // files' names ("passport-scan.pdf") and their note, which name a type or a feature the owner did not.
      const carriedBefore = async (key: string): Promise<boolean> => {
        const { messages } = await deps.chatStore.listMessagePage(session_id, SETUP_HINT_HISTORY_MESSAGES);
        return messages.some((message) => setupStepKeysOf(message).includes(key));
      };
      const setupHint = ownerOrdinaryTurn && deps.buildSetupHint !== undefined && params.owner_words !== undefined
        ? await setupHintWithin(deps.buildSetupHint(
          params.owner_words,
          buildInternalDispatchCtx(
            params.session_id,
            params.turn_id,
            params.execution_source,
            params.contract_snapshot,
            params.dispatch_depth,
          ),
        ), SETUP_HINT_BUDGET_MS).then(async (hint) => (hint === null || await carriedBefore(hint.key) ? null : hint)).catch(() => null)
        : null;
      // D-337 §7.10 — calls no model was told of (their continuation's model did not answer): this
      // turn carries them, first among its opening calls, and its note says why they are there.
      // D-419 slice 3 — a goal's turn is told what came of its asks by its record, and by nothing else.
      const carried = goalWake !== undefined ? undefined : await deps.carriedHeldResults?.(session_id).catch(() => undefined);
      // D-335 slice AK — the pages the owner's request names, read before its first round as
      // browser-use opens its task's address before its first step, when the read asks nothing
      // (`chat-named-pages.ts`): the turn reads them as calls of its own, and is told they are there.
      const namedPages: Array<{ tool_name: string; page: string }> = [];
      if (deps.namedPagesReadable !== undefined && deps.browserBridgeConnected?.() === true && picker_target === 'self'
        && params.execution_source.channel === 'chat' && !params.read_only && !params.mail_work && !params.retry_of_plan_id && !params.revision_of_plan_id
        && params.continuation_of_turn_id === undefined && params.held_results === undefined) {
        const addresses = namedPageAddresses(content.user_message);
        if (addresses.length > 0) {
          const names = new Set(entriesOfTurn().filter((entry) => entry.tier === 2).map((entry) => entry.name));
          const tool_name = BROWSER_TOOLKIT_PUBLISHERS.map((publisher) => `${publisher}/inspect-web-page`).find((name) => names.has(name));
          if (tool_name !== undefined) {
            const readable = await deps.namedPagesReadable(session_id, addresses).catch(() => []);
            for (const page of readable) namedPages.push({ tool_name, page });
          }
        }
      }
      // D-406 — the emails the owner picked for this message, read with mail.read before the first round as
      // calls of the turn's own (`chat-picked-mail.ts`), on the owner's own chat turn that opened with them.
      const ownMail: PickedMailRead[] = pickedMailReads({ ...params, picker_target });
      // D-410 §6 — a case's turn opens the email its own answers too, when it may read that one: "Tuesday is fine" says
      // nothing without what was offered, and left to open it, the AI answered without it in 1 turn of 4 (2026-12-25).
      // A reminder's turn opens the reply it follows up instead: written without it, it asked a client who had paid whether
      // they had (2026-12-26).
      const caseMail = aiAutomationOf(params.execution_source) !== undefined && ownMail.length > 0;
      const repliedMail = caseMail ? deps.aiAutomationRepliedEmail?.(params.execution_source, ownMail) : undefined;
      const besideMail = repliedMail ?? (caseMail ? deps.aiAutomationAnsweredEmail?.(ownMail) : undefined);
      const pickedMail: PickedMailRead[] = besideMail === undefined ? ownMail : [...ownMail, besideMail];
      // D-406 (Q4) — and the calendar events, each with calendar.search by its record id.
      const pickedEvents: PickedCalendarRead[] = pickedCalendarReads({ ...params, picker_target });
      // D-417 (F3) — and the files the message carries, each looked up with file.search by its id.
      const pickedFiles = pickedFileReads({ ...params, picker_target });
      // A branch reads the threads its original Chat links (`linkedMailThroughBranches`).
      const readLinkedMail = ownerDirectTurn && params.held_results === undefined && deps.resolveLinkedMailThreads
        ? await linkedMailThroughBranches(deps.resolveLinkedMailThreads,
          id => deps.chatStore.getSession(id)?.branch_origin?.session_id)(session_id, async () =>
          (await deps.chatStore.listMessages(session_id))
            .flatMap(message => message.role === 'user' ? message.mail_refs ?? [] : [])).catch(() => null)
        : null;
      if (readLinkedMail) {
        streamState.set(LINKED_MAIL_THREADS_STATE_KEY, readLinkedMail);
        // D-408 — mail after the Chat's last answer is what is new to it; the linked-thread search marks it.
        const lastAnswerAt = lastChatAnswerAt(await deps.chatStore.listRecentConversational(session_id, 20).catch(() => []));
        if (lastAnswerAt !== undefined) streamState.set(LINKED_MAIL_LAST_ANSWER_STATE_KEY, lastAnswerAt);
      }
      const inFlightContext = [
        goalWake !== undefined ? undefined : deps.buildInFlightContext?.(params.execution_source, carried?.run_ids),
        carried === undefined ? undefined : carried.of_a_card ? CARRIED_CARD_LINES_NOTE : CARRIED_HELD_RESULTS_NOTE,
        namedPages.length > 0 ? NAMED_PAGES_NOTE : undefined,
        pickedMail.length > 0
          ? (caseMail ? aiAutomationMailNote(ownMail.length, repliedMail !== undefined ? 'replied' : besideMail !== undefined ? 'answered' : undefined)
            : pickedMailNote(pickedMail.length))
          : undefined,
        pickedEvents.length > 0 ? pickedCalendarNote(pickedEvents.length) : undefined,
        pickedFiles.length > 0 ? pickedFileNote(pickedFiles.length, params.attached_files?.length ?? pickedFiles.length) : undefined,
        readLinkedMail ? LINKED_MAIL_THREADS_NOTE : undefined,
      ].filter((part): part is string => part !== undefined && part.length > 0).join('\n') || undefined;
      const openingHeld = [...(params.held_results ?? []), ...(carried?.calls ?? [])];
      const priorToolPointers = goalWake !== undefined ? undefined : await deps.buildPriorToolPointers?.(
        params.execution_source,
        params.session_id,
        params.turn_id,
      );
      const piiPlan = readPiiEgressPlan(ctx.state);
      // D-167 — collect the prompt-cache before-turn hook's STRUCTURED `entity`
      // parts (raw records + a `render`) but DON'T alias them here. They thread
      // through the executor wrapper into the SINGLE wire seam, where they alias
      // against the turn's shared session ledger alongside everything else — one
      // PII enforcement point, no eager second pass racing the seam over the
      // ledger. The wrapper drops them on an inactive / external-egress plan (it
      // returns the raw executor), so no unrequested raw warehouse PII egresses
      // and their raw records never enter the JSON packet. See `aliasChatAiInput`
      // + D-160.
      let prefetchEntityParts = ctx.prompt
        .parts()
        .filter(
          (part): part is EntityPromptPart =>
            part.role === 'entity'
            && (part.source === PROMPT_CACHE_MIDDLEWARE_ID || part.source === SITUATION_PREFETCH_MIDDLEWARE_ID),
        );
      if (prefetchSourceCapture) prefetchEntityParts = [...prefetchSourceCapture.retain(prefetchEntityParts)];
      // ENACT (N.9): the `catalog` before-turn hook DECIDED `available_tools`
      // off the seeded picker target. Fall back to an empty list defensively
      // — in practice the hook always runs (always wired + seeded), so this
      // equals the former inline `availableTools`.
      const catalogTools =
        (ctx.state.get(CHAT_CATALOG_RESULT_STATE_KEY) as
          | ReadonlyArray<ChatMainTurnTool>
          | undefined) ?? [];
      // Read-only turns present only explicitly-read tools. The dispatch
      // boundary below remains the authority; this narrower prompt catalog
      // prevents the model from wasting a round attempting a blocked action.
      let readOnlyToolNames: ReadonlySet<string> | null = null;
      if (params.read_only === true) {
        // ⛔ D-228 slice 5 — always the local registry; the peer catalog arm
        // went with the scope-picker.
        readOnlyToolNames = new Set(
          deps.registry.list()
            .filter((entry) => entry.classification === 'read')
            .map((entry) => entry.name),
        );
      }
      const directOwnerRecallSurface =
        ((params.execution_source.channel === 'chat' && params.execution_source.actor === 'user_self')
          || (params.execution_source.channel === 'schedule' && params.execution_source.prompt_schedule !== undefined))
        && !executionSourceHasContract(params.execution_source);
      // D-410 slice 3 — an AI automation's turn is offered its own tools alone (§7); its dispatch refuses the rest.
      // Slice 4a — with the tools only an automation has (`case.reply`), which no registry list shows: they are
      // offered here, to an automation's own turn, and only once its case can fill them in.
      const listed = (entry: ToolEntry): ChatMainTurnTool => ({
        recipe_slug: entry.name, args_schema: entry.arg_schema, ...(entry.description ? { description: entry.description } : {}),
      });
      const surfaceCatalogTools = goalWake !== undefined
        // D-419 slice 3 — a goal's turn is offered its own tools and what its owner let it use; its dispatch refuses the
        // rest (§5.8).
        ? goalTurnTools(goalWake, entriesOfTurn(), (tool) => deps.goalTools?.()?.reads(goalWake, tool) === true).map(listed)
        : aiAutomationOf(params.execution_source) !== undefined
        ? [
          ...catalogTools.filter((tool) => AI_AUTOMATION_TURN_TOOLS.has(tool.recipe_slug)
            && aiAutomationTurnAdmitsCall(tool.recipe_slug, {}, [], params.execution_source)),
          ...(isAiAutomationTurnCall(params.execution_source) && deps.aiAutomationPrepareCall !== undefined
            // D-410 slice 6 — the case's lookup only when its reach allows one, naming those alone (§6).
            ? aiAutomationOnlyToolEntriesFor(params.execution_source)
              .filter((entry) => !catalogTools.some((tool) => tool.recipe_slug === entry.name))
              .map(listed)
            : []),
        ]
        : directOwnerRecallSurface
          ? catalogTools
          : catalogTools.filter(
              (tool) => tool.recipe_slug !== RECALL_SEARCH_TOOL_NAME,
            );
      const initialReadOnlyToolNames = readOnlyToolNames;
      const listedTools =
        initialReadOnlyToolNames === null
          ? surfaceCatalogTools
          : surfaceCatalogTools.filter(
              (tool) => initialReadOnlyToolNames.has(tool.recipe_slug),
            );
      // ⛔ D-337 slice W — A CONVERSATION CARRYING ON AFTER AN APPROVAL STARTS WITH THE RECIPE TOOLS
      //   ITS REQUEST WAS USING. Lean-core lists no recipe, and a model may call only one a search of
      //   its own request returned, so each continuation searched for the Browser Toolkit again: 2
      //   or 3 `tools.search` rounds in every measured search run (D-335 slice E). The tools the
      //   request called, and the recipes its searches returned, are listed again in full, picked
      //   from this turn's own grant-decided catalog (`catalogEntriesFor`), so nothing is shown
      //   that its search would not find. A read-only turn carries only reads.
      let carriedTools = 0;
      let availableTools = listedTools;
      if (params.continuation_of_turn_id !== undefined && perTurnProjection.mode !== 'full') {
        try {
          const names = await toolsOfTurn(deps.chatStore, session_id, params.continuation_of_turn_id);
          const carry = carryRecipeTools(listedTools, entriesOfTurn(), names,
            (entry) => readOnlyToolNames === null || entry.classification === 'read');
          availableTools = carry.tools;
          carriedTools = carry.carried;
        } catch {
          // The tools are a convenience: a search finds them as before.
        }
      }
      // D-335 slice X — while a Browser Bridge is connected, the toolkit's main tools are listed in
      // full (`BROWSER_TOOLKIT_LISTED`): lean-core lists no recipe, and finding them cost every
      // browser request a round.
      let toolkitListed = 0;
      // D-410 slice 6 — never for an AI automation's turn, which reads only its reach and could run none of them (§6).
      if (perTurnProjection.mode !== 'full' && deps.browserBridgeConnected?.() === true
        && aiAutomationOf(params.execution_source) === undefined && goalWake === undefined) {
        try {
          const entries = entriesOfTurn();
          const names = entries.filter((entry) => entry.tier === 2 && BROWSER_TOOLKIT_LISTED.some((slug) =>
            BROWSER_TOOLKIT_PUBLISHERS.some((publisher) => entry.name === `${publisher}/${slug}`))).map((entry) => entry.name);
          const carry = carryRecipeTools(availableTools, entries, names,
            (entry) => readOnlyToolNames === null || entry.classification === 'read', BROWSER_TOOLKIT_LISTED.length);
          availableTools = carry.tools;
          toolkitListed = carry.carried;
        } catch {
          // As above: a search finds them as before.
        }
      }
      // D-345 slice D — a request that names a web address lists the HTTP Toolkit in full, Bridge or not.
      let httpToolkitListed = 0;
      if (perTurnProjection.mode !== 'full' && namedPageAddresses(content.user_message).length > 0
        && aiAutomationOf(params.execution_source) === undefined && goalWake === undefined) {
        try {
          const entries = entriesOfTurn();
          const names = entries.filter((entry) => entry.tier === 2 && HTTP_TOOLKIT_LISTED.some((slug) =>
            BROWSER_TOOLKIT_PUBLISHERS.some((publisher) => entry.name === `${publisher}/${slug}`))).map((entry) => entry.name);
          const carry = carryRecipeTools(availableTools, entries, names,
            (entry) => readOnlyToolNames === null || entry.classification === 'read', HTTP_TOOLKIT_LISTED.length);
          availableTools = carry.tools;
          httpToolkitListed = carry.carried;
        } catch {
          // As above: a search finds them as before.
        }
      }
      // 2026-11-30 (the season drive) — the streams' AI suggestions list only the reads a day's
      //   suggestions use (`SUGGESTIONS_RUN_TOOLS`): every morning sent all 54 core tools, 84k of the
      //   request's 94k characters (writes, schedules, sixteen CRM readers) for a run told to read the
      //   day and look up at most two things. Dispatch stays the authority, as for a read-only turn.
      const runTools = deps.getSituationAccess?.()?.runTools?.(params.execution_source);
      if (runTools !== undefined) availableTools = availableTools.filter((tool) => runTools.has(tool.recipe_slug));
      const oneMeeting = pickedEvents.length === 1 && params.calendar_refs?.length === 1 && !params.mail_refs?.length;
      const oneSentMail = pickedMail.length === 1 && params.mail_refs?.length === 1;
      const proposalOwner = ownerOrdinaryTurn && runTools === undefined
        && (oneMeeting || ((oneSentMail || !params.mail_refs?.length) && !params.calendar_refs?.length)) && !params.attachment_refs?.length
        && !params.held_results && params.owner_words && (deps.automationRequests?.()?.canPropose(oneMeeting ? 'meeting' : oneSentMail ? 'reply' : 'task')
          || (oneMeeting && deps.automationRequests?.()?.canPropose('protection')))
        && availableTools.some(tool => tool.recipe_slug === (oneMeeting ? 'calendar.search' : oneSentMail ? 'mail.read' : 'work.read')) ? params.owner_words : undefined;
      if (proposalOwner) availableTools = [...availableTools, oneMeeting ? meetingProposalTool : oneSentMail ? replyProposalTool
        : deps.automationRequests?.()?.taskProposalTool?.(proposalOwner) ?? proposalTool];

      // ENACT (N.9) the PII egress plan (read above): wrap `executeAiCall` so
      // every outbound packet is aliased (incl. the tool loop's per-reinvoke
      // `prior_tool_calls`, which carry fresh warehouse PII) and every returned
      // body restored before `runChatTurn` sees it — only the cloud LLM sees
      // aliases. An absent plan (PII unwired) or an inactive plan (external-
      // egress surface) leaves the raw executor untouched (behavior-preserving).
      // D-191 — aliasing is the sole PII protection; the wrap is aliasing-only
      // (no cloud-egress posture / force-local injection).
      const trackedExecuteAiCall: ExecuteChatAiCall | undefined =
        deps.executeAiCall === undefined
          ? undefined
          : async (manifest, aiInput, opts) => {
              plannerRounds += 1;
              // This is the transport-adjacent event: only advisory ids queued
              // by augmentation or critique for this exact next packet become
              // exposed. It is independent of whether PII capture is active.
              deps.getExecutionCaseLifecycle?.()?.markPlannerEgress(
                streamState,
                now(),
              );
              // The PII wrapper calls this closure with the final wire packet.
              // Bind only prepared Mail Work; summaries and ordinary Chat
              // retain their existing contracts and execution controls.
              const input = params.mail_work === undefined ? aiInput : { ...aiInput,
                'llm.output_schema': bindMailWorkChatTools(aiInput['llm.output_schema'], aiInput['llm.prompt']),
              };
              const source = params.execution_source;
              return deps.executeAiCall!(manifest, input, { ...opts,
                ...(accountPool ? { account_pool: true as const } : {}),
                // D-419 slice 3 — a goal's turns are counted with the scheduled prompts': what runs with nobody there.
                budget_kind: (source.channel === 'schedule' && source.prompt_schedule) || goalWakeOf(source) !== undefined ? 'scheduled_prompt' : 'chat',
              });
            };
      const executeAiCallForTurn =
        trackedExecuteAiCall !== undefined && piiPlan !== undefined
          ? wrapExecuteAiCallForPii(
              trackedExecuteAiCall,
              piiPlan,
              (prompt, model) => {
                modelInputs.push({ prompt, model, ts: now() });
                prefetchSourceCapture?.observe(prompt);
              },
              prefetchEntityParts,
              undefined,
              (candidates) => {
                for (const candidate of candidates) {
                  retainedCandidates.set(
                    `${candidate.kind}\u0000${candidate.value}`,
                    candidate,
                  );
                }
              },
            )
          : trackedExecuteAiCall;

      // The reader runs this turn under one running-note mode: a Settings change during the
      // turn takes effect on the next turn.
      const rollingBriefEnabledForTurn = deps.chatStore.getRollingBriefEnabled();
      // ⛔ The brief (the running note) only summarises, in its own call with no tools, at its fold
      //   points: the closing fold near 80% of the input budget (D-347), the mid-turn fold near
      //   overflow. The owner, 2026-11-18: "the brief is an independent session running on its own
      //   without owner's interaction, and it should only produce a summary without making any tool
      //   calls, and it should start at context bloated or almost … so that extra wait time only
      //   happens at that stage". So nothing reads the owner's request before a turn: Consolidated
      //   used to, with model calls before every turn whose reading could also make the turn
      //   read-only. A read-only turn is one its caller asked for.
      const turnReadOnly = params.read_only === true;

      // The OWNER surfaces (chat + messenger — `buildTurnDriver`'s only two
      // callers) resolve the `chat` prompt. Absent dep → the built-in default.
      // The gateway does NOT come through here; it resolves its own surface in
      // `runLlmGatewayTurn`, so an owner's chat persona can never reach an
      // external caller.
      const chatSystemPrompt = deps.resolveSystemPrompt?.('chat');
      // The owner's own Telegram or email conversation, when its approval requests go there: the
      // approvals posture says to answer them there, as a held call's message does.
      const approvalsHere = await approvalsHereIn(params.execution_source, deps.approvalChannels);
      // D-338 — a conversation with notices in it says so, wherever the owner types in it.
      let noticesHere = false;
      try { noticesHere = deps.noticesHere?.(session_id) === true; } catch { noticesHere = false; }

      // The owner's 3a — in their own app chat, a call held for their approval waits in its round a
      // while for their answer (`OWNER_CHAT_HELD_WAIT_MS`, for the turn's holds together).
      const ownerHeldWait = picker_target === 'self' && params.execution_source.channel === 'chat'
        && deps.settleHeldCall !== undefined;
      let ownerHeldWaitedMs = 0;
      // D-177 §N.15.9 — ask a round's kept holds (one approval per op), note them waiting, and, in the
      // owner's app chat, wait for them within the turn's minute, as a single held call waits (3a): each
      // answered in time reads on as it settled. Returns the round's results to read on with: each still
      // held told where its ask went, as a single held call's result is (D-329).
      const settleKept = async (
        members: ReadonlyArray<RoundMember>,
        dispatched: ReadonlyArray<ChatDispatchResult | undefined>,
      ): Promise<ReadonlyArray<ChatDispatchResult | undefined>> => {
        if (members.length === 0) return dispatched;
        const raised = await raiseRoundGather(members);
        for (const member of members) noteWaitingInTurn(streamState, member.tool_name, member.run_id, member.args);
        const results = dispatched.map((result) => {
          const run = heldRunOf(result);
          const member = run === undefined ? undefined : raised.find((kept) => kept.run_id === run);
          return member !== undefined && result !== undefined ? heldOnceAsked(member, result) : result;
        });
        if (!ownerHeldWait || raised.length === 0 || ownerHeldWaitedMs >= OWNER_CHAT_HELD_WAIT_MS) return results;
        const waitStarted = now();
        const until = waitStarted + (OWNER_CHAT_HELD_WAIT_MS - ownerHeldWaitedMs);
        const stopped = new AbortController();
        const watch = setInterval(() => {
          try { params.assert_active?.(); } catch { stopped.abort(); }
        }, 500);
        const settledByRun = new Map<string, ChatDispatchResult>();
        try {
          await Promise.all(raised.map(async (member) => {
            const held = results.find((result) => result?.ok === true && result.run_id === member.run_id);
            if (held === undefined) return;
            const settled = await deps.settleHeldCall!({
              run_id: member.run_id, held, until, signal: stopped.signal,
            }).catch(() => undefined);
            if (settled === undefined) return;
            settledByRun.set(member.run_id, settled);
            noteAnsweredInTurn(streamState, member.tool_name, member.run_id);
          }));
        } finally {
          clearInterval(watch);
          ownerHeldWaitedMs += Math.max(0, now() - waitStarted);
        }
        params.assert_active?.();
        return results.map((result) => (result?.ok === true && result.run_id !== undefined
          ? settledByRun.get(result.run_id) ?? result : result));
      };
      // D-408 — the owner's own turn may propose a reply draft in any Chat that can read mail, not only a linked one,
      // and (slice 7) so may the connection's enrolled owner writing on Telegram or Slack.
      const ownerOwnTurn = ownerDirectTurn || (params.messenger_owner === true && params.execution_source.channel === 'messenger'
        && params.retry_of_plan_id === undefined && params.revision_of_plan_id === undefined && params.continuation_of_turn_id === undefined);
      const offersMailReplyDraft = ownerOwnTurn && params.held_results === undefined
        && availableTools.some(tool => tool.recipe_slug === 'mail.read');
      if (offersMailReplyDraft) streamState.set(MAIL_REPLY_DRAFT_OFFER_STATE_KEY, true);
      // D-342 §70 — a turn the owner's own message started, in the app or a messenger, waits for its model's answer
      // however long; a background run keeps Node's limit, as no message of the owner's comes to stop it.
      const ownerWrote = isOwnAppChatSource(params.execution_source) || isOwnMessengerSource(params.execution_source);
      const modelCallWatch = ownerWrote ? deps.modelCallWatch : undefined;
      // D-419 §5.14 — a search of this turn that finds no pack by its words has the turn's model read what each pack does. A call
      // like the turn's own, on its model, with private names hidden and stopped with the turn, but without the contacts looked up
      // for its message. ⛔ Not in a scheduled conversation: it would read the list again at each run, with nobody there to add one.
      // ⛔ One limit for the whole read: `timeout_ms` starts again when an answer cut at its cap is asked for again, twice at most.
      if (trackedExecuteAiCall !== undefined && (ownerWrote || goalWake !== undefined)) {
        const small = piiPlan === undefined ? trackedExecuteAiCall : wrapExecuteAiCallForPii(trackedExecuteAiCall, piiPlan, (prompt, model) => { modelInputs.push({ prompt, model, ts: now() }); });
        const ask = modelCallWatch === undefined ? small : watchedModelCall(small, (started) => modelCallWatch.start(session_id, started));
        letSearchesReadPacks(streamState, async (instruction, words) => (await ask(buildChatMainTurnManifest(), {
          'llm.system_prompt': instruction, 'llm.system_role': deps.resolveSystemPrompt?.('chat')?.role ?? 'system', 'llm.prompt': JSON.stringify({ user_message: words }), 'llm.output_format': 'json', ...chatTurnModelInput(params),
        }, { signal: AbortSignal.timeout(PACK_LIST_WAIT_MS[goalWake === undefined ? 'chat' : 'goal']) })).body, params.owner_words ?? content.user_message);
      }
      // D-340 slice 4 — a managed run's own tool rounds (the streams' AI suggestions, ruling 9).
      const toolRoundCap = deps.getSituationAccess?.()?.toolRoundCap(params.execution_source);
      // 2026-11-30 (the owner: "add the wait to the morning suggestions too") — a run nobody is there to try
      // again waits out a short pause of its AI source, and says when the wait ends to what waits for it.
      const notePauseWait = deps.getSituationAccess?.()?.runPauseWait?.(params.execution_source);
      // 2026-12-12 (D-342 §68; the owner: "5 min for a call") — and says when each model call starts: a call writes no row
      //   until it answers, and what waits for the run counts one in progress.
      const noteModelCall = deps.getSituationAccess?.()?.runModelCall?.(params.execution_source);
      // 2026-12-24 (D-347 §17) — what it opens with and leaves: in "Your day", nothing of a day that is over.
      const notes = notesOf(session_id, { closing: params.closing_statements, time_zone: params.time_zone,
        carries_on: params.held_results !== undefined || params.continuation_of_turn_id !== undefined });
      // D-344 slice C — the turn's model reaches the model calls of the recipes it runs, preferred.
      const result = await withChatModelChoice(chatModelChoiceOf(params.model_layer, params.model_source_id), () => runChatTurn(
        {
          session_id,
          turn_id,
          ...(params.retry_of_plan_id !== undefined
            ? { retry_of_plan_id: params.retry_of_plan_id }
            : {}),
          ...(params.revision_of_plan_id !== undefined ? { revision_of_plan_id: params.revision_of_plan_id } : {}),
          picker_target,
          dispatch_peer_name: params.dispatch_peer_name,
          // D-343 (the owner, 2026-11-14) — the reply goes out before the turn's closing brief.
          defer_closing_fold: true,
          // 2026-12-05 — the statements a close's record holds, once the turn holds that record made.
          ...(params.closing_statements !== undefined ? { closing_statements: {
            ...(params.closing_statements.from !== undefined ? { from: params.closing_statements.from } : {}),
            // 2026-12-05 (the owner: "go ahead") — and a message the owner sent the close after its record was made.
            ...(params.closing_statements.recorded === true ? { recorded: true as const } : {}),
            // 2026-12-27 (D-343 §10.68) — and a message that may be about something else than the day.
            ...(params.closing_statements.typed === true ? { typed: true as const } : {}),
            // 2026-12-11 (D-343 §10.47) — and, for a close that ends its days, when they end.
            ...(params.closing_statements.said_until !== undefined ? { said_until: params.closing_statements.said_until } : {}),
            day_from: params.closing_statements.quote.from, day_to: params.closing_statements.quote.to } } : {}),
          ...(params.mail_work ? { mail_work: params.mail_work } : {}),
          ...(openingHeld.length > 0 ? { held_results: openingHeld } : {}),
          ...(params.held_results !== undefined ? { host_message: true as const } : {}),
          ...(namedPages.length > 0 ? { named_pages: namedPages } : {}),
          ...(pickedMail.length > 0 ? { picked_mail: pickedMail } : {}),
          ...(pickedEvents.length > 0 ? { picked_events: pickedEvents } : {}),
          ...(pickedFiles.length > 0 ? { picked_files: pickedFiles } : {}),
          ...(offersMailReplyDraft ? { mail_reply_draft_offer: true as const } : {}),
          ...(picker_target === 'self' && params.mail_work === undefined
            && params.execution_source.channel === 'chat' && params.execution_source.actor === 'user_self'
            && process.env.RECUED_BROWSER_TASK_COMPLETION === '1'
            && !executionSourceHasContract(params.execution_source) ? { browser_task_completion: true as const } : {}),
          ...(toolRoundCap !== undefined ? { tool_round_cap: toolRoundCap } : {}),
          // D-410 slice 3 — an AI automation's case carries nothing of the Chat it runs in either: not the owner's
          //   earlier statements, not the rolling brief (§15.1). Skipping the tail alone left both.
          // D-419 slice 3 — nor a goal's turn: it starts from the goal's record, which is its first call.
          // ⛔ Not the turn that looks something up for it, which is given its question and nothing of the goal's.
          ...(goalWake !== undefined && goalWake.looks_up !== true
            ? { opening_calls: goalOpeningCalls(params.goal_opens ?? [], (tool) => surfaceCatalogTools.some(({ recipe_slug }) => recipe_slug === tool)) } : {}),
          ...(aiAutomationOf(params.execution_source) !== undefined || goalWake !== undefined
            || deps.getSituationAccess?.()?.runStartsFresh?.(params.execution_source) === true ? { fresh_context: true as const } : {}),
          ...(notePauseWait !== undefined ? { waits_out_source_pause: true as const } : {}),
          ...(params.previous_turn_reached_round_limit ? { previous_turn_reached_round_limit: true as const } : {}),
          ...(directOwnerRecallSurface && picker_target === 'self' && !params.read_only
            && !params.mail_work && !params.retry_of_plan_id && !params.revision_of_plan_id && !params.continuation_of_turn_id
            ? { prefetch_selected_asset: true as const } : {}),
          execution_source: params.execution_source,
          ...(chatSystemPrompt !== undefined
            ? {
                system_prompt: chatSystemPrompt.prompt,
                system_role: chatSystemPrompt.role,
              }
            : {}),
          ...(approvalsHere !== undefined ? { approvals_here: approvalsHere } : {}),
          ...(noticesHere ? { notices_here: true } : {}),
          ...(params.contract_snapshot !== undefined
            ? { contract_snapshot: params.contract_snapshot }
            : {}),
          ...(params.llm_gateway_tool_usage !== undefined
            ? { llm_gateway_tool_usage: params.llm_gateway_tool_usage }
            : {}),
          dispatch_depth: params.dispatch_depth,
          available_tools: availableTools,
          content,
          ...(picker_target === 'self' && params.execution_source.actor === 'user_self'
            && !executionSourceHasContract(params.execution_source) && params.attachment_refs?.length
            ? { attachment_refs: params.attachment_refs } : {}),
          ...(picker_target === 'self' ? { source_citations: streamSessionStore.sourceCitations(session_id) } : {}),
          correction_context: correctionContext,
          ...(indexContext ? { index_context: indexContext } : {}),
          ...(priorToolPointers
            ? { prior_tool_pointers: priorToolPointers }
            : {}),
          ...(inFlightContext !== undefined || carriedTools > 0 || toolkitListed > 0 || httpToolkitListed > 0 || setupHint !== null
            ? { in_flight_context: [inFlightContext, carriedTools > 0 ? CARRIED_TOOLS_NOTE : undefined,
              toolkitListed > 0 ? BROWSER_TOOLKIT_LISTED_NOTE : undefined,
              httpToolkitListed > 0 ? HTTP_TOOLKIT_LISTED_NOTE : undefined,
              // D-405 slice 1 — the setup hint's one line (ruling P5).
              setupHint?.line]
              .filter((part): part is string => part !== undefined).join('\n') }
            : {}),
          ...(executionCaseContext
            ? { execution_case_context: executionCaseContext }
            : {}),

          // Lever-2 per-slot — the PER-TURN catalog delivery mode (resolved
          // from the turn's source) drives the system-prompt guidance. Same
          // `perTurnProjection` object that fed the catalog build → presentation
          // + guidance agree by construction. Thinning modes append their own
          // guidance; full leaves the baseline prompt byte-identical.
          // D-419 slice 3 — a goal's list is whole, or says itself how to look the rest up. D-410 — nor is there more to
          // find for an AI automation's turn: it has its own tools alone, and a search is refused (told of one until
          // 2026-12-25, it spent a round on it in 1 turn of 5).
          catalog_mode: goalWake !== undefined || aiAutomationOf(params.execution_source) !== undefined ? 'full' : perTurnProjection.mode,
          model_layer: params.model_layer,
          ...(params.model_hint ? { model_hint: params.model_hint } : {}),
          ...(params.model_source_id
            ? { model_source_id: params.model_source_id }
            : {}),
          ...(params.time_zone ? { time_zone: params.time_zone } : {}),
          // Resolved from the SAME routing intent the three fields above
          // carry, so the budget and the route can never describe different
          // endpoints. The gateway supplies its own budget on its own path
          // (it has a resolved slot); this is the chat + messenger half,
          // which does not.
          ...(chatInputTokenBudget !== undefined
            ? { input_token_budget: chatInputTokenBudget }
            : {}),
        },
        {
          ...(executeAiCallForTurn ? { executeAiCall: executeAiCallForTurn } : {}),
          registry: deps.registry,
          // D-419 slice 3 — its own tool ends a goal's turn, once what else its round called is done.
          ...(goalWake !== undefined ? { endedByTool: () => deps.goalTools?.()?.ended(params.execution_source) } : {}),
          ...(modelCallWatch !== undefined ? { watchModelCall: (started: number) => modelCallWatch.start(session_id, started) } : {}),
          ...(deps.recipeTitle ? { recipeTitle: deps.recipeTitle } : {}),
          ...(deps.checkMessage ? { checkMessage: deps.checkMessage } : {}),
          ...(deps.titleLabels ? { titleLabels: deps.titleLabels } : {}),
          ...(deps.changesOnOneCard === true && mayHaveCard(params.execution_source)
            ? { card: { open: (prompt: string) => openCard(streamState, prompt), waits: () => waitsOnCard(streamState) } } : {}),
          ...(deps.recipeActsInBrowser ? { recipeActsInBrowser: deps.recipeActsInBrowser } : {}),
          ...(params.assert_active ? { assertActive: params.assert_active } : {}),
          ...(notePauseWait !== undefined ? { onSourcePauseWait: (until: number) => notePauseWait(turn_id, until) } : {}),
          ...(noteModelCall !== undefined ? { onModelCall: (started: number) => noteModelCall(turn_id, started) } : {}),
          ...(directOwnerRecallSurface && deps.currentAssetAttachment ? { currentAssetAttachment: deps.currentAssetAttachment } : {}),
          ...(prefetchSourceCapture ? { currentProjectionSources: () => prefetchSourceCapture.sources() } : {}),
          ...(directOwnerRecallSurface && deps.revalidateProjectionRead ? {
            revalidateProjectionRead: async (source: Extract<ChatSourceCitation, { kind: 'asset_projection' }>, zone: string) => {
              params.assert_active?.();
              const unchanged = await deps.revalidateProjectionRead!(source, buildInternalDispatchCtx(
                session_id, turn_id, params.execution_source, params.contract_snapshot,
                params.dispatch_depth, streamState, zone));
              params.assert_active?.();
              return unchanged;
            },
          } : {}),
          ...(directOwnerRecallSurface && deps.revalidateAssetRead ? {
            revalidateAssetRead: async (id: string, version: string, zone: string) => {
              params.assert_active?.();
              const current = await deps.revalidateAssetRead!(id, version, buildInternalDispatchCtx(
                session_id, turn_id, params.execution_source, params.contract_snapshot,
                params.dispatch_depth, streamState, zone));
              params.assert_active?.();
              return current;
            },
          } : {}),
          // D-167 — the AUTHORITATIVE per-turn recall signal for the rolling
          // brief. Same function the PII egress is wired with, over the same
          // scratch, so the brief's skip and the egress's refusal cannot
          // disagree about whether this turn is recall-bearing.
          hasRegisteredRecall: () => hasRegisteredRecallResult(streamState),
          // The server setting is captured once per turn.
          rollingBriefEnabled: () => rollingBriefEnabledForTurn,
          // 2026-12-06 (D-343 §10.42) — what came of the writes a turn held, for its acted-on message.
          ...(deps.readTurnPlans ? { readTurnPlans: deps.readTurnPlans } : {}),
          // 2026-12-13 (D-342 §77) — and the request a continuation carries on, whose sent-back writes it may make.
          ...(deps.requestRootTurnOf ? { requestRootTurnOf: deps.requestRootTurnOf } : {}),
          // 2026-11-19 — the held writes whose outcome is not known, for the check before an identical one.
          ...(deps.readCompletedHeldActionRows ? {
            readUncertainHeldWrites: async (sid: string) => ((await deps.readCompletedHeldActionRows!(sid)).unconfirmed ?? [])
              .filter(({ execution }) => execution.status === 'unknown'
                || (execution.status === 'failed' && execution.reason === 'execution_error'))
              .map(({ plan }) => ({ tool: plan.tool, args: plan.args })),
          } : {}),
          // 2026-12-01 (the owner: "yes", to their enrolled Telegram account's messages counting as theirs for these
          //   records only) — and a messenger turn from the connection's enrolled owner, as its lookups (D-412 ruling 2).
          //   The turn's carry keeps no call still waiting (2026-11-30), so these records are how it knows what waits for
          //   the owner's answer. Its window reads the turns whose own message was the enrolled owner's
          //   (`messenger:owner_verified`); recall still reads none of them (D-213). Aliased, as the app's chat is.
          ...((directOwnerRecallSurface || (params.messenger_owner === true && params.execution_source.channel === 'messenger'))
            && picker_target === 'self' && deps.chatStore.readRequestEvidenceWindow ? {
            readRequestEvidence: async (sid: string, tid: string, earlierUserMessages: readonly string[]) => {
              if (sid !== params.session_id || tid !== params.turn_id) return undefined;
              const observedAt = now();
              let pendingRows: PendingApprovalRows | undefined;
              if (deps.readPendingApprovalRows) {
                try { pendingRows = await deps.readPendingApprovalRows(sid); } catch { /* unavailable, never an empty success */ }
              }
              let cancelledRows: CancelledApprovalRows | undefined;
              if (deps.readCancelledApprovalRows) {
                try { cancelledRows = await deps.readCancelledApprovalRows(sid); } catch { /* unavailable, never an empty success */ }
              }
              let completedRows: CompletedHeldActionRows | undefined;
              if (deps.readCompletedHeldActionRows) {
                try { completedRows = await deps.readCompletedHeldActionRows(sid); } catch { /* unavailable, never an empty success */ }
              }
              // 2026-12-11 (D-343 §10.47; the owner: "go ahead with the proposed approaches") — a turn that carries an
              //   answered write on counts as the turn whose request began its chain (`requestRootTurnOf`), however
              //   deep. One level, a continuation of a continuation had no owner message at either, so it read no
              //   records at all (4 of 15 and 5 of 17 continuations in the D-342 §36 season's two runs), and the
              //   evening's turn after the record's yes made Thursday's move again (replayed, Qwen: 8 of 8; with the
              //   chain's records, 0 of 8). Its plans count there too (`requestOf`, below).
              const requestOf = (turn: string): string => {
                try { return deps.requestRootTurnOf?.(turn) ?? turn; } catch { return turn; }
              };
              const origin = params.continuation_of_turn_id !== undefined ? requestOf(params.continuation_of_turn_id) : undefined;
              const anchors = [...new Set([
                ...(completedRows?.records ?? []).map(record => record.plan.turn_id),
                ...(completedRows?.unconfirmed ?? []).map(record => record.plan.turn_id),
                ...(pendingRows?.plans ?? []).map(plan => plan.turn_id),
                ...(pendingRows?.approved_plans ?? []).map(plan => plan.turn_id),
                ...(cancelledRows?.plans ?? []).map(plan => plan.turn_id),
                ...(origin !== undefined ? [origin] : [])].map(requestOf))];
              let window = await deps.chatStore.readRequestEvidenceWindow!(sid, tid, anchors);
              let evidence = requestExecutionEvidence(window.messages, sid, tid, deps.registry,
                earlierUserMessages, window.excluded_reply_turn_ids);
              // A continuation has no owner message of its own, so its window was empty (2026-11-19). It reads the
              // records of the request it continues, as of that request: the turn that reports a held write's outcome
              // has the host's record of the outcome. It had none, and that turn was where the model first called an
              // unconfirmed rename a success.
              if (!evidence && origin !== undefined) {
                window = await deps.chatStore.readRequestEvidenceWindow!(sid, origin, anchors);
                evidence = requestExecutionEvidence(window.messages, sid, origin, deps.registry,
                  earlierUserMessages, window.excluded_reply_turn_ids);
              }
              if (!evidence) return undefined;
              const resolved = await resolveRequestActionOutcomes(evidence, sid, deps.resolveActionOutcomes);
              const current = { ...resolved,
                ...(deps.readCompletedHeldActionRows ? {
                  completed_held_actions: completedHeldActionState(completedRows, sid, window.messages, deps.registry, observedAt, requestOf),
                  unconfirmed_held_actions: unconfirmedHeldActionState(completedRows, sid, window.messages, deps.registry, observedAt,
                    requestOf) } : {}),
                ...(deps.readPendingApprovalRows ? {
                  pending_approvals: pendingApprovalState(pendingRows, sid, window.messages, deps.registry, observedAt, requestOf),
                  approved_actions: approvedActionState(pendingRows, sid, window.messages, deps.registry, observedAt, requestOf) } : {}),
                ...(deps.readCancelledApprovalRows ? {
                  cancelled_approvals: cancelledApprovalState(cancelledRows, sid, window.messages, deps.registry, observedAt, requestOf) } : {}),
              };
              // 2026-12-02 (D-342 §27 item 4, the year time-lapse) — a close's records are its own days'.
              const scoped = params.records_since !== undefined ? requestEvidenceSince(current, params.records_since) : current;
              return boundRequestEvidence(scoped, window.incomplete || resolved.coverage?.incomplete === true);
            },
          } : {}),
          // D-269 — likewise read PER TURN, not captured: under `follows_host`
          // the answer is the host clock, which moves with the machine.
          ...(deps.serverTimeZone ? { serverTimeZone: deps.serverTimeZone } : {}),
          // ⛔⛔ THE BRIEF'S DURABLE HOME. Without this the carry lives in a
          //   module-level Map that does not survive a restart — and the feature
          //   now ships ON by default, so a supervisor respawn or an applied
          //   update would silently drop every `constraints` entry, which is the
          //   one class nothing can re-derive. The store encrypts under the chat
          //   sub-DEK and binds the blob to its session.
          //
          //   ⚠ READ VALIDATES, it does not trust: a row that no longer parses
          //   as a brief reads as NO brief, so the turn runs unbriefed rather
          //   than carrying a shape the merge cannot reason about.
          briefStore: {
            read: async (sid) => {
              const json = await notes.readSessionBrief(sid);
              if (json === null) return null;
              try { return parseStoredBrief(JSON.parse(json)); } catch { return null; }
            },
            write: async (sid, brief) => {
              await notes.writeSessionBrief(sid, JSON.stringify(brief));
            },
            clear: (sid) => { deps.chatStore.deleteSessionBrief(sid); },
            // 2026-12-24 (D-347 §18) — "Your day", whose note goes once its day is recorded (§17).
            ...(notes.overAt !== undefined ? { ends_with_its_day: true as const } : {}),
          },
          // D-347 — a turn's results kept raw for the next turns, beside the brief. A store that
          //   predates it has none, and its turns close with a fold as before.
          ...(notes.readSessionCarry && notes.writeSessionCarry && notes.deleteSessionCarry
            ? { carryStore: {
                read: async (sid: string): Promise<readonly ChatPriorToolCall[]> => {
                  const json = await notes.readSessionCarry!(sid);
                  if (json === null) return [];
                  try { return parseStoredCarry(JSON.parse(json)); } catch { return []; }
                },
                write: async (sid: string, calls: readonly ChatPriorToolCall[]): Promise<void> => {
                  await notes.writeSessionCarry!(sid, JSON.stringify(calls));
                },
                clear: (sid: string): void => { notes.deleteSessionCarry!(sid); },
              } }
            : {}),
          // D-347 follow-up 3 — the owner's waiting statements, rebuilt after a restart from when a fold
          //   last took them and the conversation's saved user messages (the last 200 rows; no copy kept).
          ...(deps.chatStore.readStatementsFoldedAt && deps.chatStore.markStatementsFolded
            ? { statementStore: {
                foldedAt: (sid: string): number | null => deps.chatStore.readStatementsFoldedAt!(sid),
                recordFold: (sid: string, at?: number): void => { deps.chatStore.markStatementsFolded!(sid, at); },
                // 2026-12-25 (D-347 §20; the owner: "fix") — what those turns answered, with what a turn that carried the
                //   request on (an approval answered, a run finished) added.
                repliesTo: async (sid: string, turn_ids: readonly string[]) => {
                  const replies = new Map<string, string>();
                  for (const m of (await deps.chatStore.listMessagePage(sid, 200)).messages) {
                    if (m.role !== 'assistant' || m.turn_id === undefined) continue;
                    let root: string | undefined;
                    try { root = deps.requestRootTurnOf?.(m.turn_id); } catch { root = undefined; }
                    for (const turn of new Set([m.turn_id, root])) {
                      if (turn !== undefined && turn_ids.includes(turn)) replies.set(turn, [replies.get(turn), m.content].filter(Boolean).join('\n\n'));
                    }
                  }
                  return replies;
                },
                // 2026-11-30 — a scheduled run's request is its saved prompt again, not something the owner said.
                // 2026-12-06 (the owner: "yes take it"; D-343 §10.41) — and whether its own turn acted on it, from the
                //   calls saved with that turn's answer, so a restart does not hand it back as pending.
                // 2026-12-06 (the owner: "give the "acted on" entry what was actually done"; D-343 §10.42) — and what
                //   that turn did for it, from the same calls (`actedOnActions`).
                savedUserMessages: async (sid: string) => {
                  const page = (await deps.chatStore.listMessagePage(sid, 200)).messages;
                  const classify = (tool_name: string) => deps.registry.getByName(tool_name)?.classification;
                  const timeZone = deps.serverTimeZone?.();
                  const actedOn = new Map<string, ReturnType<typeof actedOnActions>>();
                  const carriedOn: Array<{ readonly root: string; readonly turn_id: string; readonly calls: NonNullable<ChatMessage['tool_calls']> }> = [];
                  for (const m of page) {
                    if (m.role !== 'assistant' || m.turn_id === undefined) continue;
                    // 2026-12-13 (D-342 §77) — a turn carrying a request on: read after the requests' own turns, below.
                    let root: string | undefined;
                    try { root = deps.requestRootTurnOf?.(m.turn_id); } catch { root = undefined; }
                    if (root !== undefined && root !== m.turn_id) { carriedOn.push({ root, turn_id: m.turn_id, calls: m.tool_calls ?? [] }); continue; }
                    if (!turnActedOn(m.tool_calls ?? [], classify)) continue;
                    actedOn.set(m.turn_id, [...actedOn.get(m.turn_id) ?? [], ...actedOnActions(m.tool_calls ?? [], classify, timeZone)]);
                  }
                  // 2026-12-13 (D-342 §77) — the writes such a turn made that its request's own turn sent back are its
                  //   calls on that request's message now, in the order those turns ran (`remadeActedOnActions`).
                  for (const carried of carriedOn) {
                    const actions = actedOn.get(carried.root);
                    const remade = actions === undefined ? undefined : remadeActedOnActions(actions, carried.calls, classify, carried.turn_id, timeZone);
                    if (remade !== undefined) actedOn.set(carried.root, remade);
                  }
                  // 2026-12-24 (D-347 §18) — and whether the day it was said on is recorded since.
                  const dayOver = saidOnOverDay({ now: now(), time_zone: resolveChatTimeZone(params.time_zone ?? undefined, timeZone),
                    recorded: (day) => (deps.getClosingRecords?.()?.recorded(day, resolveChatTimeZone(params.time_zone ?? undefined, timeZone)) ?? []).length > 0 });
                  return page
                    .filter((m) => m.role === 'user' && m.execution_source?.channel !== 'schedule' && notes.overAt?.(m.ts) !== true)
                    .map((m) => {
                      const actions = m.turn_id !== undefined ? actedOn.get(m.turn_id) : undefined;
                      return { text: m.content, ts: m.ts, ...(m.turn_id !== undefined ? { turn_id: m.turn_id } : {}),
                        ...(dayOver(m.ts) ? { day_recorded: true as const } : {}),
                        ...(actions !== undefined ? { acted_on: true as const, actions } : {}) };
                    });
                },
              } }
            : {}),
          ...(directOwnerRecallSurface && deps.chatStore.readMailWorkEvidence
            && deps.chatStore.writeMailWorkEvidence && deps.chatStore.deleteMailWorkEvidence ? {
              mailWorkEvidenceStore: {
                read: (sid: string) => deps.chatStore.readMailWorkEvidence!(sid),
                write: (sid: string, json: string) => deps.chatStore.writeMailWorkEvidence!(sid, json, params.assert_active),
                clear: (sid: string) => {
                  params.assert_active?.();
                  deps.chatStore.deleteMailWorkEvidence!(sid);
                },
              },
            } : {}),
          ...(proposalOwner ? { automationOwnerWords: proposalOwner,
            ...(!oneSentMail && !oneMeeting && params.automation_context && {
              automationTaskSchedule: () => deps.automationRequests?.()?.taskScheduleSource(session_id,params.automation_context!),
              automationTaskChangeNotice: () => deps.automationRequests?.()?.taskChangeNotice(session_id,params.automation_context!),
              automationPendingList: () => deps.automationRequests?.()?.pendingList(session_id,params.automation_context!),
              automationTaskScope: timing => deps.automationRequests?.()?.pendingTaskScope(session_id,params.automation_context!,timing),
            }),
            ...(oneSentMail && params.automation_context && {
              automationReplyTime: () => deps.automationRequests?.()?.pendingReplyTime(session_id,params.automation_context!,params.mail_refs![0]!),
            }),
            ...(oneMeeting && params.automation_context && {
              automationMeetingDelay: () => deps.automationRequests?.()?.meetingDelay(session_id,params.automation_context!,params.calendar_refs![0]!),
            }),
            ...(params.automation_reply && {
              automationQuotedTask: () => deps.automationRequests?.()?.quotedTask(session_id,params.automation_reply!),
              automationQuotedReport: () => deps.automationRequests?.()?.quotedReport(session_id,params.automation_reply!),
            }),
            automationMayReview: scope => deps.automationRequests?.()?.mayReview(scope) ?? false,
            automationReport: (kind, words) => deps.automationRequests?.()?.reportNow(kind, words) ?? { text: 'The report is unavailable.' } } : {}),
          dispatchTool: async (call) => {
            params.assert_active?.();
            if (!dispatched) {
              dispatched = true;
              try { params.on_first_dispatch?.(); } catch { /* a record of it, never the call */ }
            }
            await params.before_dispatch?.();
            let result = await dispatchTool({
              ...call,
              ...(turnReadOnly ? { read_only: true } : {}),
              turn_state: streamState,
              get_retained_candidates: () => [...retainedCandidates.values()],
            });
            params.assert_active?.();
            // The owner's 3a (2026-11-07) — the owner: "go ahead with ... 3a". Held for their approval,
            // the call waits here for their answer, as an LLM gateway request's does (D-337 ruling 4):
            // answered in time, it returns what it would have returned, the model takes the next step
            // in this round, and no continuation turn tells it again. Otherwise it stays held, as before.
            // A turn stopped while it waits stops waiting.
            // D-177 §N.15.9 — a call kept for its round's gathered approval waits with it, at the round's end.
            if (ownerHeldWait && result.ok && result.run_held?.kind === 'approval' && result.run_held.gathered !== true
              && result.run_id !== undefined && ownerHeldWaitedMs < OWNER_CHAT_HELD_WAIT_MS) {
              const heldRunId = result.run_id;
              const waitStarted = now();
              const stopped = new AbortController();
              const watch = setInterval(() => {
                try { params.assert_active?.(); } catch { stopped.abort(); }
              }, 500);
              try {
                const settled = await deps.settleHeldCall!({
                  run_id: result.run_id, held: result,
                  until: waitStarted + (OWNER_CHAT_HELD_WAIT_MS - ownerHeldWaitedMs), signal: stopped.signal,
                }).catch(() => undefined);
                if (settled !== undefined) {
                  result = settled;
                  noteAnsweredInTurn(streamState, call.tool_name, heldRunId);
                }
              } finally {
                clearInterval(watch);
                ownerHeldWaitedMs += Math.max(0, now() - waitStarted);
              }
              params.assert_active?.();
            }
            return result;
          },
          // D-177 §N.15.9 — Q7, "After each round": a round that repeats a call keeps its held calls
          // of one op, and asks once for them when it ends. What an earlier round left is asked first.
          beforeRound: async ({ round_index, calls }) => {
            const left = beginRoundGather(streamState, round_index, calls);
            if (left.length > 0) await settleKept(left, []);
          },
          afterRound: async ({ results }) => settleKept(takeRoundGather(streamState), results),
          ...((params.execution_source.channel === 'chat' || (params.execution_source.channel === 'schedule' && params.execution_source.prompt_schedule !== undefined)) ? {
            onAnswerReady: async (text: string) => {
              params.assert_active?.();
              await ctx.out.token(ctx.turn_id, text);
              answerStreamed = true;
            },
          } : {}),
          ...(deps.getExecutionCaseProposalCritic
            ? {
                critiqueProposal: (calls) =>
                  deps.getExecutionCaseProposalCritic?.()?.critique({
                    session_id,
                    turn_id,
                    prompt: content.user_message,
                    calls,
                    state: streamState,
                    source: params.execution_source,
                  }) ?? Promise.resolve(null),
              }
            : {}),
          // Re-read AFTER a failure: a context refusal is how the endpoint's
          // window is learned, so this frequently returns the FIRST budget
          // that has ever existed for it. That is what lets the turn recover
          // in place instead of failing and recovering on the next message.
          resolveInputTokenBudget: resolveTurnInputTokenBudget,
          resolveBriefTokenBudget: resolveTurnBriefTokenBudget,
          // ⛔ See `wasValueIssuedToModel` in the executor. The prefetch block is
          //   injected at the egress seam, AFTER the grounding corpus is
          //   captured, so its identifiers are absent from that corpus in both
          //   forms — and the block tells the model to pass them as tool
          //   arguments. The ledger is the authority on what the substrate
          //   actually issued; answering from it keeps the raw records out of
          //   the packet, which is the property the seam exists to hold.
          ...(piiPlan !== undefined
            ? {
                wasValueIssuedToModel: (value: string): boolean => {
                  if (value.length === 0) return false;
                  for (const entry of piiPlan.ledger.byKindRealValue.values()) {
                    if (entry.real_value === value) return true;
                  }
                  return false;
                },
              }
            : {}),
          emit,
          now,
        },
      // D-177 §N.15.9 — a turn stopped mid-round leaves no kept hold unasked.
      // D-433 — and the reply's card goes out when the reply is finished, or stopped.
      )).finally(async () => {
        await raiseRoundGather(takeRoundGather(streamState)).catch(() => undefined);
        await raiseCard(streamState).catch(() => undefined);
      });
      // D-405 slice 6 — none from the owner's words: the model's own search of mail, a calendar or files
      // that found none of the owner's (`searched-features.ts`). The same rules as slice 1's (P3): never a
      // step an earlier answer carried, and one per answer, so not beside a step the turn's own calls
      // carry. Within the same budget; a hint is an extra.
      const searchedOpen = setupHint === null && ownerOrdinaryTurn && deps.buildSearchedFeatureHint !== undefined
        && !chatFixesFromToolResults(result.tool_results).some((fix) => chatHintKeyOfFix(fix) !== null);
      // A search of the conversation's own files counts while it holds no file the owner sent (slice 2's
      // rule), read only when the turn made one; unread, it does not count.
      const conversationHoldsFiles = searchedOpen && (result.tool_results ?? []).some(isConversationFileSearch)
        ? await deps.chatStore.listMessagePage(session_id, SETUP_HINT_HISTORY_MESSAGES)
          .then(({ messages }) => messages.some((message) => (message.attachments?.length ?? 0) > 0), () => true)
        : true;
      const searchedFeatures = searchedOpen ? featuresSearchedWithNone(result.tool_results, { conversationHoldsFiles }) : [];
      const searchedHint = searchedFeatures.length > 0
        ? await setupHintWithin(deps.buildSearchedFeatureHint!(searchedFeatures, buildInternalDispatchCtx(
          params.session_id,
          params.turn_id,
          params.execution_source,
          params.contract_snapshot,
          params.dispatch_depth,
        )), SETUP_HINT_BUDGET_MS).then(async (hint) => (hint === null || await carriedBefore(hint.key) ? null : hint)).catch(() => null)
        : null;
      const answerStep = setupHint ?? (searchedHint !== null ? { fixes: searchedHint.fixes, offers: [] } : null);
      capturedTurnResult = { ...result, ...(prefetchSourceCapture?.sources().length
        ? { prefetch_source_citations: prefetchSourceCapture.sources() } : {}),
        ...(answerStep !== null ? { setup_hint: { fixes: answerStep.fixes, offers: answerStep.offers } } : {}) };
      // The model read the calls this turn carried, and answered.
      if (carried !== undefined && result.final_ai_output !== undefined && result.tool_loop_failure === undefined) {
        carried.told();
      }

      // DECIDE → write `state`: stash the after-turn inputs the `update`
      // hooks consume — but ONLY when the turn produced an `AIOutput`. The
      // stash's PRESENCE is the gate the SI Checkpoint 2 + personal-recipes
      // adapters read; absent it (the conflict-halt / no-executor /
      // provider-failure paths) neither after-turn hook reads its store —
      // exactly the prior in-`else`-only after-turn placement.
      if (result.final_ai_output !== undefined) {
        ctx.state.set(CHAT_TURN_AFTER_INPUTS_STATE_KEY, {
          events: result.final_ai_output.events,
          tool_call_kinds: result.tool_calls?.map((tc) => tc.tool_name) ?? [],
        } satisfies ChatTurnAfterInputs);
      }

      // Emit through the framework unless onAnswerReady already streamed the
      // settled answer before its closing brief. This remains one delta via
      // ctx.out.token → channel sink → chat.token_streamed. Emit the fallback
      // only on a successful AI turn (`final_ai_output`
      // present) with non-empty content; the conflict / no-executor /
      // provider-failure paths emit no delta. `tool_calls` is NOT mapped
      // onto `TurnOutput.tool_calls` — the framework projects that into
      // channel-note transparency the chat turn does not emit; the rich
      // `chat.tool_call_*` events already emit directly above.
      // D-167 P5 S4 — `result.assistant_content` is already PII-restored: the
      // wrapped `executeAiCall` restores every returned body (response + args
      // + events) before `runChatTurn` assembles it, so this streamed delta —
      // like the persisted + broadcast message — carries real values. The
      // wrap seam is the single primary restore across all surfaces;
      // `pii-restore` re-verifies the durable text as the final backstop.
      if (!answerStreamed && result.final_ai_output !== undefined && result.assistant_content.length > 0) {
        await ctx.out.token(ctx.turn_id, result.assistant_content);
      }
      return {
        text: result.assistant_content,
        ...(result.usage !== undefined ? { tokens: result.usage.total_tokens } : {}),
      };
    };
    return {
      streamState,
      turnExecutor,
      getCapturedResult: () => capturedTurnResult,
      getModelInputs: () => modelInputs,
      getPlannerRounds: () => plannerRounds,
      getRetainedCandidates: () => [...retainedCandidates.values()],
      // D-408 — one email read after the answer, read-only, as a call of this turn would be (`replyDraftFor`).
      readForReplyDraft: (ref: { slug: string; record_id: string }) => dispatchTool({
        session_id: params.session_id, turn_id: params.turn_id, read_only: true, tool_name: 'mail.read', arg_values: ref,
        picker_target: params.picker_target, execution_source: params.execution_source,
        ...(params.dispatch_depth !== undefined ? { dispatch_depth: params.dispatch_depth } : {}),
        turn_state: streamState, get_retained_candidates: () => [...retainedCandidates.values()],
      }),
    };
  };

  const runTurnWithId = async (input: ChatTurnInput, turn_id: string): Promise<ChatTurnAck> => {
    input.assert_active?.();
    const liveSession = deps.chatStore.getSession(input.session_id);
    const session = liveSession && input.model_routing_snapshot
      ? { ...liveSession, model_routing: input.model_routing_snapshot } : liveSession;
    if (!session) {
      throw new Error(
        `chat-orchestrator: session ${input.session_id} not found (create a session first via chat.session.create)`,
      );
    }
    const executionSource: ExecutionSource = input.scheduled_prompt
      ? { channel: 'schedule', actor: 'system', schedule_id: input.scheduled_prompt.schedule_id,
          cron: input.scheduled_prompt.cron, prompt_schedule: input.scheduled_prompt,
          chat_session_id: input.session_id, turn_id }
      // D-337 — a continuation runs as the conversation it continues: a Telegram chat's goes on
      // as that Telegram chat, so a write it holds next is asked of it and its answer lands there.
      : input.held_results !== undefined && input.held_source !== undefined
        ? input.held_source
        // D-410 slice 3 — an AI automation's turn, as the host set it from the dish.
        : input.automation_source !== undefined && input.held_results === undefined
          ? input.automation_source
          // D-419 slice 3 — a goal's turn, as the host started it from the goal. It is never carried on after an ask: its
          // next turn starts from the record.
          : input.goal_turn !== undefined && input.held_results === undefined
            ? goalTurnSource(input.goal_turn, { chat_session_id: input.session_id, turn_id })
            : buildChatExecutionSource(input.session_id, turn_id);
    /** D-410 slice 3 — an AI automation's turn, or its continuation after an ask: never the owner's (§15.1). */
    const automationTurn = aiAutomationOf(executionSource) !== undefined;
    /** Recued started the turn and wrote its message, for an AI automation or (D-419 slice 3) for a goal: nothing in it is
     *  the owner's word, and it reads nothing of the Chat it runs in. */
    const hostTurn = automationTurn || goalWakeOf(executionSource) !== undefined;
    // D-410 §4.1 — the case may have moved while the turn waited for the one before it in this Chat.
    if (input.automation_source !== undefined && input.held_results === undefined && deps.aiAutomationTurnBegins !== undefined) {
      try {
        const begun = await deps.aiAutomationTurnBegins({
          source: input.automation_source, message: input.message, attached: input.mail_refs ?? [],
        });
        if (begun !== undefined) input = { ...input, ...begun };
      } catch (error) {
        console.warn('[chat] an AI automation\'s turn begins with what it was queued with', error instanceof Error ? error.name : '');
      }
    }
    // D-410 slice 4a — a continuation after an ask goes on working its turn's email, while this server holds it, so a
    // reply made there answers that email; after a restart it holds none, and its reply is refused, asking for a task.
    if (automationTurn) {
      noteAiAutomationAttached(turn_id, input.held_results === undefined
        ? input.mail_refs ?? []
        : aiAutomationAttached.get(input.continuation_of_turn_id ?? '') ?? []);
    }
    const picker_target = input.picker_state.current as ChatPickerTarget;
    const procedures = resolveChatProcedures(input.message, picker_target === 'self' && !hostTurn && !input.scheduled_prompt
      && executionSource.channel === 'chat' && executionSource.actor === 'user_self' && !executionSourceHasContract(executionSource),
      deps.readChatProcedure, now());
    const pickerAtSend = buildPickerAtSend(picker_target);
    const modelLayer = resolveModelPref(session, input.model_pref);
    const modelHint = resolveModelHint(session, input.model_pref);
    const modelSourceId = resolveModelSourceId(session, input.model_pref);
    const modelUsed = {
      provider:
        session.model_routing.provider
        ?? modelLayer,
      model_id: session.model_routing.model_id ?? 'unknown',
    };

    // 1a) Build the chat tail FIRST — the prompt content parts carry the
    //     prior conversation as `chat_tail` AND the current turn as
    //     `user_message`. If we appended the user row before reading the tail,
    //     the AI would see the current message twice (once as tail-last + once
    //     as user_message). Codex P1.4 review P2 fold — read tail before append.
    // 2026-11-30 (the season drive) — the streams' AI suggestions open with no tail: their conversation
    //   runs all season, and yesterday's answer in it ("Body signals show low recovery and short sleep")
    //   was taken for today's on a good morning (days 5 and 7). The executor drops the rest it would
    //   carry (`fresh_context`).
    // D-410 slice 3 — an AI automation's case starts without the Chat's history, the owner's own messages in it
    //   included (§15.1): it reads the case.
    const startsFresh = hostTurn || deps.getSituationAccess?.()?.runStartsFresh?.(executionSource) === true;
    const builtChatTail: BuiltChatTail = startsFresh ? { messages: [], item_ids: [] } : await buildChatTail(
      deps.chatStore,
      input.session_id,
      deps.resolveFileNames,
    );

    // D-262 § 2 — A VOICE NOTE IS THE UTTERANCE, on the owner's surface too.
    //
    // The messenger turn has done this since D-172 A.9. Until now a voice note
    // sent from the webclient fell into the wordless-drop branch below and was
    // answered with "Stored memo.m4a. What would you like me to do with it?" —
    // the right reply for a spreadsheet and the wrong one for something a
    // person SAID.
    //
    // ⛔ RUNS BEFORE THE APPEND, because the transcript IS the user row's
    // content. Appending `''` first and patching after would leave the durable
    // row, the broadcast and the (ts, message_id) recall cursor briefly
    // disagreeing about what was said — and the empty row is the one a
    // reconnect-replay would show.
    //
    // The client's `media_class` only narrows what is worth reading; § 1's
    // authority check lives in `transcribeVoiceOnlyFile`.
    let turnMessage = input.message;
    /** D-262 § B8 — set only when a configured source was reached and failed;
     *  never when none is configured, which is a setup state the person cannot
     *  act on from a chat reply. */
    let voiceTranscriptionFailed = false;
    let voiceTranscribed = false;
    if (
      turnMessage.trim().length === 0
      && input.attachments?.length === 1
      && input.attachments[0]?.media_class === 'voice'
    ) {
      const outcome = await transcribeVoiceOnlyFile(
        deps.voiceTranscription,
        input.attachments[0]?.file_id,
      );
      // ⚠ An EMPTY transcript is a failure, not an utterance — a silent
      // recording, or a decode that produced nothing. It falls through to the
      // wordless-drop branch below rather than spending a turn on a wordless
      // prompt.
      if (outcome.kind === 'transcribed' && outcome.text.trim().length > 0) {
        turnMessage = outcome.text;
        voiceTranscribed = true;
      } else if (outcome.kind === 'failed') {
        // D-262 § B8 — the owner configured a transcription slot so this would
        // work, and it did not. Saying so is the whole difference between a
        // reply about their FILE and a reply about what they SAID.
        voiceTranscriptionFailed = true;
      }
    }

    // 1b) Persist the user turn immediately so reconnect-replay sees
    //     it even if the orchestrator crashes mid-turn.
    const userMessageId = mintId();
    /** Held so a reply written in the SAME millisecond can order itself
     *  strictly after this row — see the wordless-drop short-circuit below. */
    const userTs = now();
    // D-337 slice M — a try again of a continuation no model answered is quiet until it answers or
    // acts: one whose model fails again before either leaves nothing in the conversation or the
    // owner's chat (`held_retry`). Its record is written once, at the first of them.
    const quietUntilAnswered = input.held_results !== undefined && input.held_retry === true;
    let userRow: Promise<ChatMessage> | undefined;
    const appendUserRow = (): Promise<ChatMessage> => (userRow ??= (async () => {
      const committed = await deps.chatStore.appendMessage({
        assert_active: input.assert_active,
        id: userMessageId,
        session_id: input.session_id,
        // D-337 — a continuation's row is Recued's record of the answer, not the owner's words.
        // D-410 slice 3 — and an AI automation's message is Recued's own, never the owner's words (§15.1).
        role: input.held_results || hostTurn ? 'system' : 'user',
        content: turnMessage,
        ...(input.reply_to_message_id ? { reply_to: { message_id: input.reply_to_message_id } } : {}),
        target_server: picker_target,
        picker_at_send: pickerAtSend,
        model_used: modelUsed,
        execution_source: executionSource,
        turn_id,
        ts: userTs,
        ...(input.read_only_message === true && input.read_only === true ? { read_only: true } : {}),
        ...(input.data_diagnosis
          ? { data_diagnosis: input.data_diagnosis }
          : {}),
        ...(input.attachments && input.attachments.length > 0
          ? { attachments: [...input.attachments] }
          : {}),
        ...(input.mail_refs !== undefined && input.mail_refs.length > 0 ? { mail_refs: [...input.mail_refs] } : {}),
        ...(input.calendar_refs !== undefined && input.calendar_refs.length > 0 ? { calendar_refs: [...input.calendar_refs] } : {}),
      });
      safeBroadcast(deps.broadcast, { kind: 'chat.session_changed', session_id: input.session_id,
        field: 'message', value: committed });
      void safeLogActivity(
        deps.auditLog,
        'chat_message_sent',
        `${input.session_id}:${userMessageId}`,
        JSON.stringify({
          role: 'user',
          target_server: picker_target,
          model_used: modelUsed,
          tool_call_count: 0,
        }),
      );
      return committed;
    })());
    if (!quietUntilAnswered) {
      const committedUser = await appendUserRow();
      if (committedUser.attachments?.length) input = { ...input, attachments: committedUser.attachments };
    }
    // D-177 5.d/5.f — feed the forwarded-sender index from the just-
    // persisted USER turn (chat channel only). Best-effort: a candidate
    // that fails to record only means a scoped grant degrades to asking.
    try {
      if (!input.scheduled_prompt && !input.held_results && !hostTurn) deps.forwardedSenderIndex?.recordUserTurn(
        input.session_id,
        turnMessage,
        now(),
      );
    } catch {
      /* degrade toward asking — never fail the committed turn */
    }

    // 1c) COMMIT POINT — the user message is durable; everything that
    //     rejects for caller reasons already threw above. Fire the
    //     ack-before-run seam so the rpc layer can resolve `chat.send`
    //     now; the model-bound body below streams its outcome over the
    //     broadcast bus (`message_complete` on success, the
    //     `engine.turn_failed` failure event from the rpc layer's
    //     completion watcher on a shell throw). A throwing callback
    //     must not kill the committed turn.
    try {
      input.on_accepted?.({ turn_id });
    } catch {
      /* observability-only seam — never fail the committed turn */
    }

    // D-172 P2 — a WORDLESS FILE DROP, mirroring the messenger short-circuit.
    //
    // ⛔ ZERO AI CALLS. A file arriving is not a question, so running a turn
    // would spend a provider call guessing an intent nobody has stated. Store
    // it, SAY SO, and ask. The person's next message carries the intent, and by
    // then the file is in the session — the user row above was appended WITH
    // its attachments, so the following turn's tail names it automatically and
    // the model gets `{file_refs, user_prompt}` on ONE call.
    //
    // ⚠ The reply is a real assistant ROW, not a transient banner: the webclient
    // renders the thread from stored messages, so a banner would vanish on the
    // next repaint and the person would be left with a file and no trace of
    // having been asked anything.
    if (
      turnMessage.trim().length === 0
      && input.attachments !== undefined
      && input.attachments.length > 0
    ) {
      const names = deps.resolveFileNames?.(
        input.attachments.map((a) => a.file_id),
      ) ?? new Map<string, string>();
      await deps.chatStore.appendMessage({
      assert_active: input.assert_active,
        id: mintId(),
        session_id: input.session_id,
        role: 'assistant',
      on_committed: input.complete_turn,
        content: voiceTranscriptionFailed
          ? voiceTranscriptionFailedAffordance(input.attachments, names)
          : wordlessDropAffordance(input.attachments, names),
        target_server: picker_target,
        picker_at_send: pickerAtSend,
        model_used: modelUsed,
        execution_source: executionSource,
        // D-338 — Recued's own words, no model: labelled "without AI".
        answered_without_model: {},
        turn_id,
        // ⛔ NOT `now()`. This short-circuit spends no provider call, so the ack
        // lands in the SAME millisecond as the user row it answers — and the
        // read is `ORDER BY ts ASC, message_id ASC` over a randomUUID id, so a
        // tie is a COIN FLIP. Half of all wordless drops rendered the answer
        // ABOVE the question. Strictly-after keeps `ts` genuinely ordered, so
        // the display query AND the (ts, message_id) recall cursor both stay
        // right — fixing it in the ORDER BY would have had to break that cursor.
        ts: Math.max(now(), userTs + 1),
      });
      return { turn_id };
    }

    // 2) The AI-facing catalog (the post-capability-filter Tier 1/2/3
    //    union → `available_tools`) is now assembled by the `catalog`
    //    before-turn HOOK (A.8 step 4), not inline here: the shell seeds
    //    the per-turn picker target onto the shared `state` (below), the
    //    hook DECIDES `available_tools` via the bound `buildCatalog`
    //    projection + writes it back, and the executor ENACTs it off
    //    `state` (N.9).
    //
    // ⛔ D-228 slice 5 — `dispatch_peer_name` is now ALWAYS null: peer scoping
    // is retired and `set_picker` refuses a peer target. Threaded rather than
    // removed because it is part of `runChatTurn`'s input shape, which several
    // callers construct.
    const dispatchPeerName = null;

    // 3) Run the turn THROUGH the framework `runStream` loop (Stage 3).
    //    The turn CONCERNS are now registered hooks over the shared
    //    `state`: the before-turn `prompt` hooks (`standing-instructions`
    //    Checkpoint 1 + `correction-learning`) run BEFORE this executor,
    //    DECIDING and writing `state` / contributing to the prompt draft;
    //    the after-turn `update` hooks (`standing-instructions`
    //    Checkpoint 2 + `personal-recipes`) run AFTER it. The MECHANICS
    //    (per-round AI call + cooperative tool loop + in-turn enforcement
    //    — SI tier-bounds clamp, conflict-halt short-circuit, tag_response
    //    append — + the RICH tool-call / multi-turn transparency emits)
    //    stay in `runChatTurn`, adapted onto a `TurnExecutor` closure that
    //    READS the before-turn hooks' decisions off the shared `state` +
    //    prompt draft, ENACTs the SI Checkpoint 1 transparency, and maps
    //    `RunChatTurnResult` → `TurnOutput`. The packet shape stays owned
    //    inline (inside `runChatTurn`); the rich events emit directly onto
    //    the D-121 bus via the injected null-safe `emit`. The shell passes
    //    its own per-turn `streamState` so it can ENACT the after-turn
    //    hooks' decisions on finalize (below).
    // Build the channel-agnostic turn driver (the shared executor core +
    // per-turn `state`). Chat passes its D-121 bus emitter so the rich
    // SI-transparency + tool-call events stream to the webclient; the SAME
    // driver backs `runMessengerTurn` over the SAME `streamRegistry`.
    // D-337 — a continuation's row is `system`, stored finalized: it has no pending source.
    // Automation turns also append a system row, and a goal's. There is no owner source to finalise.
    let userSourceClosed = input.held_results !== undefined || hostTurn;
    const failPendingUserSource = (): void => {
      if (userSourceClosed) return;
      userSourceClosed = true;
      try {
        deps.chatStore.failMessageSource?.(input.session_id, userMessageId);
      } catch {
        // Preserve the originating turn failure. The store relinquishes its
        // process-local claim in a finally block so a later harvest can retry
        // reconciliation if the durable transition itself failed.
      }
    };
    // ⛔ HOISTED ABOVE THE TURN, and it has to be. Tool rows are now written
    // MID-TURN under this prefix, and the mid-turn writer is a closure created
    // before the turn runs — leaving the mint at its old spot (after the turn)
    // put the const in its temporal dead zone for every one of those writes.
    // The write is wrapped in try/catch, so the failure mode was not a crash
    // but a silent "no handle on any marker": the feature off, tests green.
    let modelMessage = input.model_message ?? procedures?.modelMessage ?? turnMessage;
    if (input.reply_to_message_id) {
      try {
        const page = await deps.chatStore.listMessagePage(input.session_id, 1, undefined, { around_message_id: input.reply_to_message_id });
        const reference = page.messages.find((message) => message.id === input.reply_to_message_id
          && (message.role === 'user' || message.role === 'assistant' || message.role === 'notice'));
        if (!reference) throw new Error('The original reply target is no longer retained.');
        // D-338 — a quoted notice gives what the owner saw, its title included.
        const quoted = reference.role === 'notice' ? noticeQuoteText(reference) : reference.content;
        modelMessage = JSON.stringify({ reply_to: { message_id: reference.id, role: reference.role, text: quoted }, message: modelMessage });
      } catch (error) { failPendingUserSource(); throw error; }
    }
    // D-343 slice 3 — a reply to the owner's Agenda or evening notice carries how to close its day.
    const closingZone = resolveChatTimeZone(input.time_zone, deps.serverTimeZone?.());
    // D-343 (2026-12-02) — and the turn that carries on after the owner answered a write it held, as that close's own.
    const begun = await openClosings.begin(input.session_id, modelMessage, assetDateAt(now(), closingZone),
      closingItemsFor(executionSource, closingZone), input.held_results !== undefined,
      input.held_results?.some(recordsADay) === true, todayGoesOn(now(), closingZone, deps.getSituationAccess?.()?.closeDayAt?.()),
      // 2026-12-27 (D-343 §10.68) — what the owner typed may answer the evening's question; what Recued sends in for them never.
      executionSource.channel === 'chat' && input.data_diagnosis === undefined
        && input.retry_of_plan_id === undefined && input.revision_of_plan_id === undefined ? standingEveningIn(input.session_id, closingZone) : undefined);
    const { line: closingLine, closing: openClosing } = begun;
    // 2026-12-02 (D-342 §27 item 4) — a close reads its own days' records.
    const recordsSince = closingRecordsSince(begun, closingZone);
    // 2026-12-05 — and the waiting statements its record holds once made. 2026-12-11 (D-343 §10.47) — with when its days
    //   end, for a close that ends them.
    const closingStatements = closingStatementsOf(begun, { zone: closingZone, today: assetDateAt(now(), closingZone) });
    const assistantMessageId = mintId();
    const canReadConnectedPdf = picker_target === 'self' && !hostTurn && !input.scheduled_prompt
      && executionSource.channel === 'chat' && executionSource.actor === 'user_self' && !executionSourceHasContract(executionSource);
    let connectedPdf = canReadConnectedPdf ? readConnectedPdfQuestion(input.message)?.context : undefined;
    const pdfOrigin = input.continuation_of_turn_id;
    if (canReadConnectedPdf && !connectedPdf && pdfOrigin && input.held_results?.some(call => call.tool_name === 'document.read')) {
      // Approval continuations carry Recued's status line in the new message.
      // Recover the selection only from the original owner's saved question.
      const evidence = await deps.chatStore.readRequestEvidenceWindow?.(input.session_id, pdfOrigin, []).catch(() => undefined);
      const original = evidence?.messages.find(row => row.role === 'user' && row.turn_id === pdfOrigin);
      if (original) connectedPdf = readConnectedPdfQuestion(original.content)?.context;
    }
    let turnDriver: ReturnType<typeof buildTurnDriver>;
    try {
      turnDriver = buildTurnDriver({
        assert_active: input.assert_active,
        session_id: input.session_id,
        turn_id,
        ...(recordsSince !== undefined ? { records_since: recordsSince } : {}),
        ...(closingStatements !== undefined ? { closing_statements: closingStatements } : {}),
        ...(input.continuation_of_turn_id !== undefined
          ? { continuation_of_turn_id: input.continuation_of_turn_id }
          : {}),
        ...(input.revision_of_plan_id !== undefined ? { revision_of_plan_id: input.revision_of_plan_id } : {}),
        // D-348 — the owner's words, when the owner opened this turn (never an AI automation's, D-410 §15.1).
        ...(input.held_results === undefined && input.scheduled_prompt === undefined && !hostTurn
          ? { owner_words: procedures?.question ?? input.message,
            ...(input.reply_to_message_id && !procedures && {automation_reply:input.reply_to_message_id}),
            ...(!procedures && {
              automation_context:input.reply_to_message_id ?? (builtChatTail.messages.at(-1)?.role==='assistant'
                ? builtChatTail.item_ids.at(-1) : undefined),
            }) }
          : {}),
        ...(connectedPdf ? { connected_pdf: connectedPdf } : {}),
        ...(builtChatTail.last_reached_round_limit ? { previous_turn_reached_round_limit: true as const } : {}),
        ...(input.retry_of_plan_id !== undefined
          ? { retry_of_plan_id: input.retry_of_plan_id }
          : {}),
        ...(input.data_diagnosis !== undefined || input.read_only === true || input.mail_work !== undefined
          ? { read_only: true }
          : {}),
        ...(input.mail_work ? { mail_work: input.mail_work } : {}),
        ...(input.goal_turn !== undefined && input.goal_opens !== undefined ? { goal_opens: input.goal_opens } : {}),
        ...(input.mail_refs !== undefined && input.mail_refs.length > 0 ? { mail_refs: input.mail_refs } : {}),
        ...(input.calendar_refs !== undefined && input.calendar_refs.length > 0 ? { calendar_refs: input.calendar_refs } : {}),
        ...(input.held_results ? { held_results: input.held_results,
          carried_on: input.held_several_requests === true ? 'several' as const : 'one' as const } : {}),
        ...(input.held_results !== undefined && input.held_acted !== undefined ? { on_first_dispatch: input.held_acted } : {}),
        ...(quietUntilAnswered ? { before_dispatch: async () => { await appendUserRow(); } } : {}),
        picker_target,
        dispatch_peer_name: dispatchPeerName,
        // The same chat source the stream's inbound carries (below) — the
        // turn's dispatches and its policy-consulting hooks see one identity.
        execution_source: executionSource,
        // A webclient HID turn is a genuine top-level user action (the chat
        // channel has no egress→ingress re-trigger path) — depth 0, matching
        // the stream inbound below.
        dispatch_depth: 0,
        ...(input.attachments?.length ? { attachment_refs: resolvedAttachmentRefs(input.attachments,
          deps.resolveFileNames?.(input.attachments.map(file => file.file_id)) ?? new Map<string, string>()) } : {}),
        ...(input.attachments?.length && !voiceTranscribed
          ? { attached_files: attachedFilesOf(input.attachments, deps.resolveFileOrigins) } : {}),
        content_parts: buildChatContentPromptParts({
          // D-172 P2 — same reason as the messenger path: the tail is built
          // BEFORE this message is appended, so a file attached to THIS turn
          // is not in it. Without this the marker would fire one turn late.
          user_message: input.attachments && input.attachments.length > 0
            ? `${modelMessage}${renderAttachmentMarker(
              input.attachments,
              deps.resolveFileNames?.(input.attachments.map((a) => a.file_id))
                ?? new Map<string, string>(),
            )}${closingLine}`
            : input.scheduled_prompt
              ? `[Scheduled request: ${input.scheduled_prompt.schedule_id}, occurrence ${input.scheduled_prompt.occurrence_id}, saved revision ${input.scheduled_prompt.revision}. Execute the saved request below. This is an unattended turn; use normal approvals for writes.]\n${modelMessage}`
              : input.held_results
                ? `${heldResultsTurnNote(input.held_results, input.held_colleague_answers, input.held_unstopped_answers)}\n${modelMessage}${closingLine}`
                : `${modelMessage}${closingLine}`,
          chat_tail: builtChatTail.messages,
        }),
        visible_recall_item_ids: [
          ...builtChatTail.item_ids,
          userMessageId,
        ],
        model_layer: modelLayer,
        ...(modelHint ? { model_hint: modelHint } : {}),
        ...(modelSourceId ? { model_source_id: modelSourceId } : {}),
        ...(input.time_zone ? { time_zone: input.time_zone } : {}),
        emit: (event) => safeBroadcast(deps.broadcast, event),
      });
    } catch (error) {
      failPendingUserSource();
      throw error;
    }
    const {
      streamState,
      turnExecutor,
      getCapturedResult,
      getModelInputs,
      getPlannerRounds,
      getRetainedCandidates: retainedThisTurn,
      readForReplyDraft,
    } = turnDriver;
    // ⛔ Only a row the owner's recall can read carries the aliases kept from the turn: the store
    // refuses them on any other ("recall-ineligible source cannot carry candidates"). The tool rows
    // already asked (`candidates` in the dispatch); the answer did not, so a Telegram turn that kept
    // any lost its answer: found live 2026-11-15, a day closed late over Telegram, whose continuation
    // after the owner's approval failed twice and never replied.
    const getRetainedCandidates = (): readonly RetainedAliasCandidate[] => recallCandidatesFor(executionSource, retainedThisTurn());
    const finalizeUserSource = async (
      ctx: TurnContext,
      outcome: 'complete' | 'prompt_error',
    ): Promise<void> => {
      if (userSourceClosed) return;
      if (outcome === 'prompt_error') {
        failPendingUserSource();
        return;
      }
      userSourceClosed = true;
      try {
        const entityParts = ctx.prompt.parts().filter(
          (part): part is EntityPromptPart => part.role === 'entity',
        );
        const candidates = projectEntityPromptPartCandidates(
          entityParts,
          deps.fieldPrivacyResolver ?? piiEgress.noopFieldPrivacyResolver,
        );
        if (deps.chatStore.finalizeMessageSource === undefined) {
          throw new Error('source finalizer is not wired');
        }
        const finalized = await deps.chatStore.finalizeMessageSource({
          session_id: input.session_id,
          message_id: userMessageId,
          candidates,
        });
        if (!finalized) {
          throw new Error('pending source row was not finalizable');
        }
      } catch (error) {
        try {
          deps.chatStore.failMessageSource?.(input.session_id, userMessageId);
        } catch {
          // The content row is already durable. A later startup/first-harvest
          // reconciliation closes any still-pending source honestly.
        }
        console.error('[chat-orchestrator] D-213 source finalization failed', {
          session_id: input.session_id,
          message_id: userMessageId,
          error: error instanceof Error ? error.message : 'unknown',
        });
      }
    };

    // The channel records the triggering user message before the stream;
    // the shell already persisted it durably to the ChatStore (1b), and
    // `preload` here warms the cache-only session store so `runStream`'s
    // history read is consistent within the session.
    //
    // BEST-EFFORT: this preload MUST NOT fail the turn. The user row is
    // already committed (1b), so a throw here would strand it with no
    // assistant completion (and a retry would duplicate the user turn).
    // Most source-binding hooks read per-pair STORES + the shared `state`,
    // not the framework `history`, and the closure uses the shell's
    // already-gathered content parts — so the warm is inert for them. The ONE
    // history reader is the D-164 entity prefetch (`createPromptCacheSource` →
    // `contributePrefetch`); for it the warm matters, and the degrade-to-EMPTY
    // guarantee below keeps a FAILED warm a no-op (not a stale prior-turn read)
    // — `createChatStoreSessionStateStore` clears the session cache on a failed
    // `listMessages`. A locked vault at turn start was
    // already surfaced by `buildChatTail` BEFORE the user append (it
    // rethrows `ChatVaultLockedError`); the turn's real vault dependency
    // is the assistant append below, unchanged from the pre-flip path. On
    // any read failure, degrade to an unwarmed (empty) cache — exactly
    // what `runStream` would read without a preload at all.
    // D-410 slice 3 — an AI automation's turn warms nothing: it reads no Chat history (§15.1), and the history
    //   the framework reads stays the unwarmed, empty one.
    if (!hostTurn) {
      try {
        await streamSessionStore.preload(input.session_id);
      } catch {
        // Degrade to an unwarmed cache; never strand the committed turn.
      }
    }
    const inbound: ChannelInbound = {
      session_id: input.session_id,
      surface: 'chat',
      text: turnMessage,
      from: LOCAL_CHAT_USER_ID,
      source: executionSource,
      // A webclient HID turn is a genuine top-level user action — the
      // chat channel has no egress→ingress re-trigger path (D-160 P3).
      dispatch_depth: 0,
      ts: now(),
    };
    // Ruling 32. A hiring procedure goes through the usual tool preparation, grid and
    // approval path exactly once. No open-ended model turn, even after an approval.
    const hiringExecutor: TurnExecutor = async () => {
      const procedure = input.hiring_procedure;
      if (!procedure || input.held_results !== undefined) return { text: '' };
      const result = await dispatchTool({
        session_id: input.session_id, turn_id, execution_source: executionSource, picker_target: 'self',
        tool_name: procedure.tool_name, arg_values: procedure.args, round_index: 0, turn_state: streamState,
      });
      if (!result.ok && result.reason !== 'awaiting_approval') throw new Error('The hiring procedure needs the owner.');
      const action = procedure.tool_name === 'case.reply' ? 'Process reply' : 'Interview request';
      return { text: !result.ok && result.held_for_its_time ? `${action} scheduled.`
        : !result.ok || result.run_held ? `${action} awaiting approval.` : `${action} completed.` };
    };
    let streamSummary;
    try {
      streamSummary = await runStream({
        registry: streamRegistry,
        channel: streamChannel,
        sessionStore: streamSessionStore,
        inbound,
        runTurn: aiAutomationOf(executionSource)?.hiring === true ? hiringExecutor : turnExecutor,
        capacity: chatCapacity(),
        // The shell's own per-turn scratch — the registered hooks DECIDE
        // into it (the SI Checkpoint 1/2 results, the personal-recipe
        // matches), the executor reads the before-turn decisions out of it,
        // and the shell ENACTs the after-turn decisions off it on finalize
        // (below). Per-turn (never constructor-captured) so concurrent
        // turns never share scratch.
        state: streamState,
        validatePromptPart: createRetainablePromptPartValidator(),
        finalizePrompt: finalizeUserSource,
        // Pin the framework turn id to the shell's pre-minted id so every
        // event a turn emits — the rich direct emits AND the framework
        // out-stream delta — shares one `turn_id`.
        mintId: () => turn_id,
      });
    } catch (error) {
      failPendingUserSource();
      throw error;
    }

    // D-164 — the prompt-cache before-turn gate may resolve the turn
    // deterministically via `ctx.resolve` (the deterministic short-circuit),
    // skipping the LLM. On that path the executor never ran, so there is no
    // captured result; the framework surfaces the resolved answer as
    // `streamSummary.final_text`. On every normal turn `getCapturedResult()`
    // is defined and this is behaviour-preserving.
    const capturedResult = getCapturedResult();
    // D-343 (2026-11-14) — a closing that asked about what was left out carries on into the answer.
    // 2026-12-05 — with the mark its first turn took of the waiting statements (`closing_statements_from`).
    openClosings.end(input.session_id, withStatementsMark(openClosing, capturedResult?.closing_statements_from),
      closingToolNames(capturedResult?.tool_calls ?? []));
    // 2026-12-04 — a pursuit's update the turn sent back, kept for the close's next notes (`noteCalls`).
    openClosings.noteCalls(input.session_id, capturedResult?.tool_calls ?? []);
    openClosings.answered(input.session_id, closingLine, assistantMessageId);
    deps.getExecutionCaseLifecycle?.()?.recordPlannerRounds({
      session_id: input.session_id,
      turn_id,
      rounds: getPlannerRounds(),
    });
    const turnResult = capturedResult ?? { assistant_content: '' };
    // D-167 P5 S4 — prefer `pii-restore`'s verified-restored assistant text
    // for the durable + broadcast message (the zero-failure total-restore
    // guarantee enacted on the persisted surface). The wire seam already
    // restored the returned body, so this equals the turn's content on the
    // happy path; it falls back to the turn's own content when PII is unwired
    // / inactive (no `pii-restore` ran). On a gate short-circuit (no captured
    // result) the resolved `final_text` is the answer — no provider egress
    // ran, so it is the owner's own warehouse data going straight to the owner.
    const answerContent =
      readPiiRestoredText(streamState)
      ?? (capturedResult === undefined ? streamSummary.final_text : undefined)
      ?? turnResult.assistant_content;
    // D-338 — the deterministic gate answered: no model ran. The reply is labelled so, and its
    // answer goes into the brief, which no tool-free turn would otherwise update.
    const gateAnswer = capturedResult === undefined ? gateAnswerOf(streamState) : undefined;
    // D-337 — the model answered: its first call returned, and no provider failure ended the turn.
    const answered = turnResult.final_ai_output !== undefined && turnResult.tool_loop_failure === undefined
      && turnResult.unanswered !== true;
    // D-337 — a continuation its model did not answer still tells the owner what became of each
    // call, in Recued's words: in a Telegram or an email chat the failure was all they heard.
    // The fallback gives each call's outcome, then its one-line app notice. Keep the
    // outcome even when the turn already showed the notice above the provider failure.
    const fallback = input.held_results !== undefined && input.held_fallback !== undefined && !answered
      ? input.held_fallback.split('\n').filter(line => !turnResult.shown_app_errors?.has(line)).join('\n')
      : undefined;
    const assistantContent = fallback ? `${answerContent}\n\n${fallback}` : answerContent;
    const readLinkedMail = streamState.get(LINKED_MAIL_THREADS_STATE_KEY) as ReadLinkedMailThreads | undefined;
    const mailReplyDraft = answered && streamState.get(MAIL_REPLY_DRAFT_OFFER_STATE_KEY) === true ? await replyDraftFor(
      readLinkedMail, turnResult.final_ai_output, assistantContent, turnResult.tool_results, readForReplyDraft,
    ).catch(() => undefined) : undefined;
    const assistantToolCalls = turnResult.tool_calls;
    const assistantProvenance = turnResult.provenance;
    const totalUsage = turnResult.usage;
    // D-167 P5 S4 — the per-turn redaction summary the wire seam accumulated
    // across the tool loop's egress packets; stamped on the assistant audit
    // row below (omitted when nothing was redacted — the comfort / noop path).
    const piiRedactionSummary = readPiiRedactionSummary(
      readPiiEgressPlan(streamState),
    );

    // 4) ENACT the registered hooks' after-turn decisions (N.9): the
    //    `update` hooks wrote their results to the shared `streamState`
    //    during `runStream`; read them here to surface them. Each result
    //    is present iff its hook ran — which (via the after-turn-stash
    //    gate the executor wrote) is iff the turn produced an `AIOutput`
    //    AND its source + registry were wired + enabled — so the prior
    //    "after-turn gathers run iff `final_ai_output`, each a no-op
    //    without its registry / store" gating is preserved by construction.
    //
    // `personal-recipes` matches over the turn's `AIOutput.events[]`.
    // Surfaced on the assistant audit row below; firing them is a deferred
    // follow-on (no chat → recipe.invoke seam yet, and chat events rarely
    // carry `subject_contact_id` until contact-resolution is wired). `[]`
    // when the hook did not run / matched nothing.
    const personalRecipeMatches: readonly PersonalRecipeMatch[] =
      (streamState.get(PERSONAL_RECIPES_MATCHES_STATE_KEY) as
        | DispatchPersonalRecipesResult
        | undefined)?.matches ?? [];

    // D-137 Trio #E follow-on — emit the per-turn token aggregate as
    // a transparency event after the body / loop has resolved.
    // Summary-only redaction by default; the audit row carries the
    // same structured payload for the benchmark + future billing
    // surface. Emitted only when at least one provider call produced
    // usage (no event on no-adapter turns or pure-fallback paths).
    if (totalUsage !== undefined) {
      safeBroadcast(deps.broadcast, {
        kind: 'chat.transparency',
        session_id: input.session_id,
        turn_id,
        event: {
          kind: 'recued.token_usage',
          input_tokens: totalUsage.input_tokens,
          output_tokens: totalUsage.output_tokens,
          total_tokens: totalUsage.total_tokens,
          // ⚠ The count is what makes the totals READABLE. A consumer plotting
          // input_tokens per turn cannot otherwise tell a growing packet from a
          // turn that called the provider twice.
          ...(totalUsage.provider_calls !== undefined
            ? { provider_calls: totalUsage.provider_calls }
            : {}),
          ...(totalUsage.cache_read_input_tokens !== undefined
            ? { cache_read_input_tokens: totalUsage.cache_read_input_tokens }
            : {}),
          ...(totalUsage.cache_write_input_tokens !== undefined
            ? { cache_write_input_tokens: totalUsage.cache_write_input_tokens }
            : {}),
          ...(totalUsage.reasoning_tokens !== undefined
            ? { reasoning_tokens: totalUsage.reasoning_tokens }
            : {}),
        },
      });
    }


    // Owner calls and outcomes were saved at dispatch. Finalize their recall
    // candidates here, after the PII pass over prior_tool_calls. Other corpora
    // and older store adapters retain the existing turn-end writer, with the
    // same source/session boundaries and pre-alias candidate capture.
    if (turnResult.tool_results !== undefined) {
      for (const [index, entry] of turnResult.tool_results.entries()) {
        if (entry.message_id) {
          // Results are durable immediately, but become recallable only at
          // the original turn-end boundary, after the PII pass has collected
          // candidates for the tool payload. An interrupted turn's result
          // remains available to its owner in Chat, outside model recall.
          try {
            if (entry.result !== undefined) {
              const call = deps.chatStore.toolCalls?.get(entry.message_id);
              if (call && call.state !== 'succeeded' && call.state !== 'failed') {
                const outcome = entry.result as ChatDispatchResult;
                await deps.chatStore.appendMessage({
      assert_active: input.assert_active,
                  id: `${entry.message_id}:result`, session_id: input.session_id,
                  turn_id, role: 'tool', pair_id: call.run_id ?? entry.message_id,
                  content: renderToolRow(entry.tool_name, undefined, resultForRow(outcome)),
                  target_server: picker_target, picker_at_send: pickerAtSend,
                  model_used: modelUsed, execution_source: executionSource, ts: entry.ts,
                  retained_alias_candidates: getRetainedCandidates(),
                  tool_call_settlements: [toolCallSettlement(entry.message_id, outcome)],
                });
                safeBroadcast(deps.broadcast, { kind: 'chat.session_changed',
                  session_id: input.session_id, field: 'tool_call',
                  value: deps.chatStore.toolCalls?.get(entry.message_id) });
              } else {
                await deps.chatStore.finalizeMessageSource?.({
                  session_id: input.session_id, message_id: `${entry.message_id}:result`,
                  candidates: getRetainedCandidates(),
                });
              }
            }
          } catch (error) { console.error('[chat] tool recall finalization failed', error); }
          continue;
        }
        try {
          const outcome = entry.result as ChatDispatchResult | undefined;
          await deps.chatStore.appendMessage({
      assert_active: input.assert_active,
            id: `${assistantMessageId}:tool:${index}`,
            session_id: input.session_id,
            role: 'tool',
            content: renderToolRow(entry.tool_name, entry.args,
              outcome?.ok === false && outcome.app_error !== undefined ? resultForRow(outcome) : entry.result),
            // ⛔ Present only on a half that can be COMPLETED by another row.
            //   A synchronous call is one event and pairs with nothing; a
            //   `pair_id` on it would invite a sibling fetch that can never
            //   succeed.
            ...(entry.pair_id !== undefined ? { pair_id: entry.pair_id } : {}),
            target_server: picker_target,
            picker_at_send: pickerAtSend,
            model_used: modelUsed,
            execution_source: executionSource,
            turn_id,
            ts: entry.ts,
            retained_alias_candidates: getRetainedCandidates(),
          });
        } catch (err) {
          // ⚠ BEST-EFFORT, like the egress capture beside it. A tool row is
          // recall material, not the turn's outcome — failing the turn over one
          // would trade a working answer for a storage detail.
          console.error('[chat] tool-result row append failed', err);
        }
      }
    }
    // D-337 slice M — a try again that neither answered nor acted is quiet: nothing is written or
    // sent, and its calls stay untold. Otherwise its record is in (written as it acted), or goes in
    // now, before the answer.
    if (quietUntilAnswered) {
      if (!answered && userRow === undefined) return { turn_id };
      await appendUserRow();
    }
    // D-338 — a gate answer goes into the brief BEFORE the reply row: that row's commit completes the turn
    // (`on_committed`), and the conversation's next turn can start then. Written after it (2026-11-19), the next turn
    // could read the brief without the answer and its closing fold save over it; d-338-notices went red on it under
    // load, reading the brief the moment the turn completed.
    if (gateAnswer !== undefined) {
      try {
        await recordAnswerInBrief(notesOf(input.session_id, { closing: closingStatements, time_zone: input.time_zone,
          carries_on: input.held_results !== undefined || input.continuation_of_turn_id !== undefined }), input.session_id, assistantContent, turnMessage);
      }
      catch (error) { console.error('[chat] could not add an answer given without a model to the brief', error); }
    }
    const assistantMessage = await deps.chatStore.appendMessage({
      assert_active: input.assert_active,
      id: assistantMessageId,
      session_id: input.session_id,
      role: 'assistant',
      on_committed: input.complete_turn,
      content: assistantContent,
      target_server: picker_target,
      picker_at_send: pickerAtSend,
      model_used: modelUsed,
      execution_source: executionSource,
      turn_id,
      ts: now(),
      ...(assistantToolCalls ? { tool_calls: assistantToolCalls } : {}),
      ...(mailReplyDraft ? { mail_reply_draft: mailReplyDraft } : {}),
      retained_alias_candidates: getRetainedCandidates(),
      ...(assistantProvenance ? { provenance: assistantProvenance } : {}),
      attachments: answerOutputAttachments(picker_target, turnResult.final_ai_output, turnResult.tool_results),
      source_citations: answerSourceCitations(picker_target, turnResult.tool_results, streamSessionStore.sourceCitations(input.session_id), assistantContent, turnResult.prefetch_source_citations),
      ...(input.data_diagnosis
        ? { data_diagnosis: input.data_diagnosis }
        : {}),
      // D-323 — the marketplace offers the turn's last `tools.search` made,
      // shown under the answer as links to their install pages (ruling P3).
      ...((): { install_offers?: InstallOffer[] } => {
        // D-405 slice 1 — the setup hint's offer first, then the turn's own, once each.
        const offers = installOffersOf([...new Map([...(turnResult.setup_hint?.offers ?? []),
          ...installOffersFromToolResults(turnResult.tool_results)].map((offer) => [`${offer.kind}:${offer.slug}`, offer])).values()]);
        return offers.length > 0 ? { install_offers: offers } : {};
      })(),
      // D-346 follow-up (2026-11-08) — what the turn's calls could not do and how the owner
      // fixes it (a run's need, a switch of theirs), shown under the answer with a link or
      // "Turn it on". Only the owner's own calls carry any.
      ...((): { fixes?: ChatFix[] } => {
        // D-405 slice 1 — the setup hint's step first; `chatFixesOf` keeps each once.
        const fixes = chatFixesOf([...(turnResult.setup_hint?.fixes ?? []), ...chatFixesFromToolResults(turnResult.tool_results)]);
        return fixes.length > 0 ? { fixes } : {};
      })(),
      ...(gateAnswer !== undefined ? { answered_without_model: gateAnswer } : {}),
      // 2026-11-21 (the owner: "recued sees the limit, stop the model, show a continue") — Chat offers Continue under it.
      ...(turnResult.reached_round_limit === true ? { reached_round_limit: true as const } : {}),
    });
    // D-343 (the owner, 2026-11-14) — the reply is saved, and with it sent to a linked messenger:
    // now the turn's closing brief, which the conversation's next turn waits for.
    afterReply(input.session_id, turnResult);
    // Anchor any plan proposed by this turn to the durable assistant row before
    // broadcasting completion. Recovery may fail to link, but it must never
    // fail an otherwise-committed assistant message.
    if (deps.planApprovalStore?.linkTurnToMessage !== undefined) {
      try {
        await deps.planApprovalStore.linkTurnToMessage(
          input.session_id,
          turn_id,
          assistantMessageId,
        );
      } catch (error) {
        console.error(
          `[chat] approval card message linkage failed for ${input.session_id}:${turn_id}`,
          error,
        );
      }
    }
    if (turnResult.automation_eligible && (turnResult.automation_proposal || turnResult.tool_results?.length)) {
      try {
        await deps.automationRequests?.()?.fromAnswer(input.session_id, assistantMessageId,
          turnResult.automation_proposal, turnResult.tool_results ?? [], input.mail_refs, userMessageId, input.calendar_refs, input.reply_to_message_id);
      } catch {
        console.error('[chat] could not prepare an automation review');
      }
    }
    // Persist this turn's egress history (the aliased packets the PII wrapper
    // captured) against the assistant message. Best-effort: the message is
    // already durable, so a capture-store failure must never fail the turn.
    const modelInputs = getModelInputs();
    if (modelInputs.length > 0) {
      try {
        await deps.chatStore.appendEgress(
          input.session_id,
          assistantMessageId,
          modelInputs.map(({ prompt, model, ts }, call_index) => ({
            call_index,
            prompt,
            model_id: modelUsed.model_id,
            ...model,
            ts,
          })),
        );
      } catch (err) {
        console.error('[chat] egress-history capture failed', err);
      }
    }
    void safeLogActivity(
      deps.auditLog,
      'chat_message_sent',
      `${input.session_id}:${assistantMessageId}`,
      JSON.stringify({
        role: 'assistant',
        target_server: picker_target,
        model_used: modelUsed,
        tool_call_count: assistantToolCalls?.length ?? 0,
        provenance_count: assistantProvenance?.length ?? 0,
        // D-347 follow-up (2026-11-08) — why the turn's model call failed, when one did: the reason
        // its live notice gave and the error itself, one line with no key in it
        // (`failureDetailForRecord`). The saved answer says only that the provider failed.
        ...(turnResult.decoder_failure !== undefined ? { model_call_failed: turnResult.decoder_failure } : {}),
        // D-137 Trio #E follow-on — durable per-turn token usage. The
        // benchmark + future billing surface read this row to compute
        // per-turn cost (tokens × rates at report time). Counts only;
        // never user content; safe to persist on every assistant
        // message. Omitted when the turn produced no AI usage report.
        ...(totalUsage !== undefined ? { total_usage: totalUsage } : {}),
        // D-160 O-5 (light slice) — personal recipes this turn's
        // extraction events matched. Surfaces the match on the durable
        // audit row (D-120 Memory reads it); firing is a deferred
        // follow-on. Substrate-stable ids only (recipe_id / contact_id /
        // verbatim topic) — no raw user content. Omitted when none matched.
        ...(personalRecipeMatches.length > 0
          ? {
              personal_recipe_matches: personalRecipeMatches.map((m) => ({
                recipe_id: m.recipe_id,
                contact_id: m.contact_id,
                topic: m.topic,
              })),
            }
          : {}),
        // D-167 P5 S4 — per-turn PII redaction summary (count by kind across
        // the turn's egress packets). The ledger itself never reaches audit —
        // only this count summary does (spec §"Gateway"). Omitted when
        // nothing was redacted (comfort / noop-resolver path).
        ...(piiRedactionSummary !== undefined
          ? { redaction_summary: piiRedactionSummary }
          : {}),
      }),
    );

    safeBroadcast(deps.broadcast, {
      kind: 'chat.message_complete',
      session_id: input.session_id,
      turn_id,
      final: assistantMessage,
    });

    return {
      turn_id,
      ...(totalUsage !== undefined ? { total_usage: totalUsage } : {}),
      ...(answered ? { answered: true as const } : {}),
    };
  };

  const runTurn = async (input: ChatTurnInput): Promise<ChatTurnAck> => {
    const turn_id = input.queue_turn_id ?? mintId();
    // The last turn's closing brief, if it is still being written: this turn takes it over.
    await takeOverFold(input.session_id);
    try {
      const ack = await runTurnWithId(input, turn_id);
      // The reply is saved and sent; the call returns once the turn's closing brief is written.
      await foldsInFlight.get(input.session_id)?.done;
      return ack;
    }
    finally {
      // Any early result whose candidate pass never finished remains owner-
      // readable, but cannot enter recall or retain a dead finalizer claim.
      try { deps.chatStore.failToolCallSources?.(input.session_id, turn_id); }
      catch (error) { console.error('[chat] tool recall cleanup failed', error); }
    }
  };

  // D-160 A.8 step 6 (N.9) — run one `messenger` turn over the SAME
  // `streamRegistry` (the s5 hooks) + the SAME `runChatTurn` mechanics as
  // chat, via the framework `runStream` loop with the caller-injected
  // messenger `Channel`. This IS the step-6 "reuse": the channel-specifics
  // (Channel + inbound + finalize) are injected; the turn concerns + the
  // mechanics are shared. The messenger surface renders a selective
  // projection (N.6) — only the final assistant `message`, delivered over
  // its transport by the framework's post-`update` `out.message`; token
  // deltas + transparency notes are dropped by the messenger channel.
  //
  // D-265: Messenger retains both roles with original Messenger provenance and
  // shares live transcript/tool events with paired webclients. Native delivery
  // receives the already-committed final text. The Messenger policy cell and
  // its existing PII egress classification still govern model/tool dispatch.
  const runMessengerTurn = async (
    input: MessengerTurnInput,
  ): Promise<ChatTurnAck> => {
    input.assert_active?.();
    const { inbound } = input;
    const session_id = inbound.session_id;
    const turn_id = input.queue_turn_id ?? mintId();
    await takeOverFold(session_id);
    // A messenger turn is always a Self turn — the user is messaging their
    // own server over an external app; there is no peer-server picker. The
    // catalog hook builds the Self Tier 1/2/3 union.
    const picker_target: ChatPickerTarget = 'self';
    // Model routing rides the SHARED chat session when one exists (one
    // conversation, two windows); a conversation only ever touched over
    // messenger has no chat session, so default to `local`
    // (`resolveModelPref(null)`) and NEVER throw — unlike chat's `runTurn`, a
    // messenger turn must not require a pre-created session.
    const liveSession = deps.chatStore.getSession(session_id);
    const session = liveSession && input.model_routing_snapshot
      ? { ...liveSession, model_routing: input.model_routing_snapshot } : liveSession;
    const modelLayer = resolveModelPref(session, input.model_pref);
    const modelHint = resolveModelHint(session, input.model_pref);
    const modelSourceId = resolveModelSourceId(session, input.model_pref);
    const modelUsed = {
      provider:
        session?.model_routing.provider
        ?? modelLayer,
      model_id: session?.model_routing.model_id ?? 'unknown',
    };

    // One conversation: the turn reasons over the SAME durable tail chat
    // reads. Build the tail before appending the current messenger row so
    // the current user message does not appear twice in the AI packet.
    const builtChatTail = await buildChatTail(
      deps.chatStore,
      session_id,
      deps.resolveFileNames,
    );
    const pickerAtSend = buildPickerAtSend(picker_target);
    if (!session && input.assert_active) throw new Error('Conversation deleted.');
    if (!session) {
      deps.chatStore.createSession({
        id: session_id,
        now: inbound.ts,
        picker_state: { current: picker_target },
      });
    }
    input.assert_active?.();
    let userAttachments = inbound.media && (deps.chatStore.retainTurnAttachments?.(session_id, turn_id, inbound.media) ?? inbound.media);
    let userText = inbound.text;
    let effectiveInbound = userAttachments ? { ...inbound, media: userAttachments } : inbound;
    let voiceTranscribed = false;
    if (input.fixed_answer === undefined && userText.trim().length === 0 && userAttachments
      && isVoiceOnlyMedia(userAttachments)) {
      const transcript = await transcribeMessengerVoiceOnly(
        deps.voiceTranscription,
        userAttachments,
      );
      if (transcript !== null) {
        userText = transcript;
        effectiveInbound = { ...inbound, text: transcript };
        voiceTranscribed = true;
      }
    }

    const userMessageId = mintId();
    const committedUser = await deps.chatStore.appendMessage({
      assert_active: input.assert_active,
      id: userMessageId,
      session_id,
      role: 'user',
      content: userText,
      ...(input.native_reply_to ? { reply_to: {
        ...(input.native_reply_context ? { message_id: input.native_reply_context.message_id } : {}),
        vendor: input.native_reply_vendor ?? inbound.surface.replace(/^messenger-/, ''),
        native_message_id: input.native_reply_to,
      } } : {}),
      target_server: picker_target,
      picker_at_send: pickerAtSend,
      model_used: modelUsed,
      execution_source: inbound.source,
      // 2026-12-01 — the enrolled owner's own message: its turn counts for their request records (`readRequestEvidence`).
      ...(input.owner_verified === true ? { sender_verified: true as const } : {}),
      turn_id,
      ts: inbound.ts,
      ...(userAttachments && userAttachments.length > 0
        ? { attachments: userAttachments }
        : {}),
    });
    safeBroadcast(deps.broadcast, { kind: 'chat.session_changed', session_id, field: 'message', value: committedUser });
    if (committedUser.attachments?.length) {
      userAttachments = committedUser.attachments;
      effectiveInbound = { ...effectiveInbound, media: committedUser.attachments };
    }
    // Replace the cache with committed history before prompt middleware reads.
    await streamSessionStore.preload(session_id);
    // D-338 — `noModel` marks a reply Recued wrote without calling a model (a fixed reply, or the
    // gate's answer with the store it read), which the app labels "without AI".
    const persistAssistant = async (
      text: string,
      result?: ReturnType<typeof getCapturedResult>,
      noModel?: { from?: ChatAnswerSource },
      mailReplyDraft?: import('@recued/contracts').ChatMailReplyDraft,
      id = mintId(),
    ): Promise<ChatMessage> => {
      const message = await deps.chatStore.appendMessage({
        assert_active: input.assert_active, on_committed: input.complete_turn,
        id, session_id, role: 'assistant', content: text,
        target_server: picker_target, picker_at_send: pickerAtSend, model_used: modelUsed,
        execution_source: inbound.source, turn_id, ts: Math.max(now(), inbound.ts + 1),
        ...(result?.tool_calls ? { tool_calls: result.tool_calls } : {}),
        ...(result?.provenance ? { provenance: result.provenance } : {}),
        attachments: answerOutputAttachments(picker_target, result?.final_ai_output, result?.tool_results),
        source_citations: answerSourceCitations(picker_target, result?.tool_results, streamSessionStore.sourceCitations(session_id), text, result?.prefetch_source_citations),
        // D-323 — the offers the turn's calls came back with, as a web app
        // turn's answer carries them; the messenger bridge and the email door
        // send them as plain lines. (A messenger answer carried none until
        // D-318 step 5, so Slack and Telegram turns never showed them.)
        ...((): { install_offers?: InstallOffer[] } => {
          const offers = installOffersFromToolResults(result?.tool_results);
          return offers.length > 0 ? { install_offers: offers } : {};
        })(),
        ...(noModel !== undefined ? { answered_without_model: noModel } : {}),
        ...(mailReplyDraft ? { mail_reply_draft: mailReplyDraft } : {}),
      });
      await Promise.resolve(deps.planApprovalStore?.linkTurnToMessage?.(session_id, turn_id, message.id)).catch(() => {});
      safeBroadcast(deps.broadcast, { kind: 'chat.message_complete', session_id, turn_id, final: message });
      return message;
    };
    void safeLogActivity(
      deps.auditLog,
      'chat_message_sent',
      `${session_id}:${userMessageId}`,
      JSON.stringify({
        role: 'user',
        surface: inbound.surface,
        model_used: modelUsed,
        attachment_count: userAttachments?.length ?? 0,
      }),
    );

    // D-318 step 6 — answered as given: no model, nothing run.
    if (input.fixed_answer !== undefined) {
      await persistAssistant(input.fixed_answer, undefined, {});
      await input.channel.deliver({ kind: 'message', session_id, turn_id, text: input.fixed_answer });
      return { turn_id };
    }

    if (!voiceTranscribed && userText.trim().length === 0 && userAttachments && userAttachments.length > 0) {
      const text = mediaOnlyAffordance(userAttachments,
        deps.resolveFileNames?.(userAttachments.map((a) => a.file_id)) ?? new Map<string, string>());
      await persistAssistant(text, undefined, {});
      await input.channel.deliver({ kind: 'message', session_id, turn_id, text });
      return { turn_id };
    }

    const modelMessage = input.native_reply_to ? JSON.stringify({
      reply_to: input.native_reply_context ?? { native_message_id: input.native_reply_to, retained: false },
      message: userText,
    }) : userText;
    // D-343 slice 3 — a reply to the owner's Agenda or evening notice carries how to close its day.
    const closingZone = resolveChatTimeZone(undefined, deps.serverTimeZone?.());
    const begun = await openClosings.begin(session_id, modelMessage, assetDateAt(now(), closingZone),
      closingItemsFor(inbound.source, closingZone), false, true, todayGoesOn(now(), closingZone, deps.getSituationAccess?.()?.closeDayAt?.()),
      input.from_owner === true ? standingEveningIn(session_id, closingZone) : undefined);
    const { line: closingLine, closing: openClosing } = begun;
    // 2026-12-02 (D-342 §27 item 4) — a close reads its own days' records.
    const recordsSince = closingRecordsSince(begun, closingZone);
    const closingStatements = closingStatementsOf(begun, { zone: closingZone, today: assetDateAt(now(), closingZone) });
    // Native surfaces receive completed text; paired webclients also receive
    // the live tool/provenance events from this same executor.
    const {
      streamState,
      turnExecutor,
      getCapturedResult,
      getModelInputs,
      getPlannerRounds,
      readForReplyDraft,
    } = buildTurnDriver({
      assert_active: input.assert_active,
      session_id,
      turn_id,
      ...(recordsSince !== undefined ? { records_since: recordsSince } : {}),
      ...(closingStatements !== undefined ? { closing_statements: closingStatements } : {}),
      // D-348 — what the owner wrote (or said, transcribed): the request this turn's held calls are
      // learned under.
      owner_words: userText,
      picker_target,
      dispatch_peer_name: null,
      // The channel-minted `(messenger × user_self)` source — the turn's
      // tool dispatches are gated under the MESSENGER policy cell and
      // session-granted per Slack / Telegram thread
      // (`deriveChannelSessionId` → `messenger:<vendor>:<from>`), no
      // longer disguised as chat dispatches. The I-7 hop token rides
      // beside it: a re-entrant fire's dispatches carry the ingest depth,
      // so the Gateway loop ceiling bounds messenger→trigger→messenger
      // THROUGH tool dispatches (codex fold).
      execution_source: inbound.source,
      dispatch_depth: inbound.dispatch_depth,
      ...(input.owner_verified === true ? { messenger_owner: true as const } : {}),
      // D-408 slice 7b — the enrolled owner's reply to a notice about an email reads that email first, as a pick.
      ...(input.owner_verified === true && input.native_reply_context?.role === 'notice'
        && input.native_reply_context.mail_refs?.length ? { mail_refs: input.native_reply_context.mail_refs } : {}),
      ...(userAttachments?.length ? { attachment_refs: resolvedAttachmentRefs(userAttachments,
        deps.resolveFileNames?.(userAttachments.map(file => file.file_id)) ?? new Map<string, string>()) } : {}),
      ...(userAttachments?.length && !voiceTranscribed
        ? { attached_files: attachedFilesOf(userAttachments, deps.resolveFileOrigins) } : {}),
      content_parts: buildChatContentPromptParts({
        // ⛔⛔ THE MARKER MUST BE ON THE CURRENT TURN TOO, NOT ONLY THE TAIL.
        // `buildChatTail` runs BEFORE the user row is appended (deliberately —
        // otherwise the current message appears twice in the packet), so the
        // file the person JUST dropped is not in the tail. Marking only the
        // tail meant the motivating case — drop a PDF, say "send this to Bob"
        // — reached the model with no marker at all, and the file only became
        // visible one turn LATE. `file.search` would still have found it, but
        // the discovery guarantee was not being delivered where it matters.
        //
        // ⚠ Applied to the MODEL's copy only. `userText` is what was appended
        // to the store above, and it stays exactly what the person sent.
        user_message: `${userAttachments && userAttachments.length > 0
          ? `${modelMessage}${renderAttachmentMarker(
            userAttachments,
            deps.resolveFileNames?.(userAttachments.map((a) => a.file_id))
              ?? new Map<string, string>(),
          )}`
          : modelMessage}${input.model_note ?? ''}${closingLine}`,
        chat_tail: builtChatTail.messages,
      }),
      // ⛔ D-213 WAS CHAT-ONLY, AND THAT WAS A GAP, NOT A SCOPE DECISION. The
      // chat surface has passed these since D-213; messenger passed nothing, so
      // `state.visible_item_ids` was EMPTY here and the model's own
      // `recall.search` could return the very rows already in its packet. It
      // becomes load-bearing with the pre-seed index's visible-row exclusion:
      // an empty set there re-admits every self-match. Same projection as chat
      // — the tail was built before the user row was appended, so the current
      // row is added explicitly.
      visible_recall_item_ids: [
        ...builtChatTail.item_ids,
        userMessageId,
      ],
      model_layer: modelLayer,
      ...(modelHint ? { model_hint: modelHint } : {}),
      ...(modelSourceId ? { model_source_id: modelSourceId } : {}),
      emit: (event) => safeBroadcast(deps.broadcast, event),
    });
    // D-412 slice 3 — a message from the connection's enrolled owner: the lookups read this mark ("enrolled sender only
    //   for now"). Set before `runStream`, whose prompt hooks run them.
    if (input.owner_verified === true) markMessengerOwnerVerified(streamState);

    // Drive the turn through the framework loop over the INJECTED messenger
    // channel + the verified inbound (its `dispatch_depth` is the I-7 hop
    // token the channel stamped — the gateway bounds a
    // `messenger`→trigger→`messenger` loop on it, D-160 P3). The channel
    // inbound user row is now durable and the framework reads the preloaded
    // canonical transcript, independent of the transport cache.
    let finalText: string | undefined;
    const retainedChannel: Channel = { surface: input.channel.surface,
      onInbound: (handler) => input.channel.onInbound(handler),
      deliver: async (event) => { if (event.kind === 'message') finalText = event.text; },
    };
    await runStream({
      registry: streamRegistry,
      channel: retainedChannel,
      sessionStore: streamSessionStore,
      inbound: effectiveInbound,
      runTurn: turnExecutor,
      capacity: chatCapacity(),
      // Per-turn scratch (never constructor-captured) so concurrent turns
      // across surfaces never share state.
      state: streamState,
      validatePromptPart: createRetainablePromptPartValidator(),
      // Pin the framework turn id to the pre-minted id so the streamed delta
      // + the final message share one `turn_id`.
      mintId: () => turn_id,
    });

    deps.getExecutionCaseLifecycle?.()?.recordPlannerRounds({
      session_id,
      turn_id,
      rounds: getPlannerRounds(),
    });
    const captured = getCapturedResult();
    openClosings.end(session_id, withStatementsMark(openClosing, captured?.closing_statements_from),
      closingToolNames(captured?.tool_calls ?? []));
    // 2026-12-04 — a pursuit's update the turn sent back, kept for the close's next notes (`noteCalls`).
    openClosings.noteCalls(session_id, captured?.tool_calls ?? []);
    const answerId = mintId();
    openClosings.answered(session_id, closingLine, answerId);
    const turnResult = captured ?? { assistant_content: '' };
    // D-412 slice 1 — the reply the privacy layer settled on, as the app's turn takes it: on an aliased turn, the text
    //   `pii-restore` verified, every alias put back. It is what is saved, and so what the bridge sends to Telegram or
    //   the email door's inbox. Unaliased (a messenger turn today), it is the turn's own text, as before.
    const answerText = readPiiRestoredText(streamState) ?? finalText ?? turnResult.assistant_content;
    // D-338 — as the app's turn does: a gate answer is labelled and goes into the brief.
    const gateAnswer = captured === undefined ? gateAnswerOf(streamState) : undefined;
    // Into the brief before the reply row, whose commit completes the turn (see the app's turn above).
    if (gateAnswer !== undefined) {
      try { await recordAnswerInBrief(deps.chatStore, session_id, answerText, userText); }
      catch (error) { console.error('[chat] could not add an answer given without a model to the brief', error); }
    }
    // D-408 slice 7 — the enrolled owner's turn may answer with a reply draft, kept with the answer. The messenger
    // bridge adds the line saying where it is saved; a channel the bridge does not carry gets it here.
    const mailReplyDraft = streamState.get(MAIL_REPLY_DRAFT_OFFER_STATE_KEY) === true && captured !== undefined
      ? await replyDraftFor(undefined, captured.final_ai_output, answerText, captured.tool_results, readForReplyDraft)
        .catch(() => undefined) : undefined;
    const answer = await persistAssistant(answerText, turnResult, gateAnswer, mailReplyDraft, answerId);
    await input.channel.deliver({ kind: 'message', session_id, turn_id,
      // As the bridge sends it: a reply draft as it is, else its sources and the app's other links as words.
      text: mailReplyDraft ? answerText + messengerReplyDraftLine(mailReplyDraft, session_id, null) : answerOutsideApp(answerText) });
    // D-412 slice 1 — what the turn sent the model, kept against its answer as the app's turn keeps it (the "what we
    //   sent" view). The privacy wrapper captures it only on an aliased turn, so nothing is kept while a messenger turn
    //   is not aliased. Best-effort: the answer is already saved and sent.
    const modelInputs = getModelInputs();
    if (modelInputs.length > 0) {
      try {
        await deps.chatStore.appendEgress(session_id, answer.id, modelInputs.map(({ prompt, model, ts }, call_index) => ({
          call_index, prompt, model_id: modelUsed.model_id, ...model, ts })));
      } catch (err) {
        console.error('[chat] egress-history capture failed', err);
      }
    }
    // D-412 slice 1 — as the app's turn row: how many values of each kind the turn's model calls carried as aliases.
    const piiRedactionSummary = readPiiRedactionSummary(readPiiEgressPlan(streamState));
    // D-343 — the reply is out: now the turn's closing brief, which the next turn waits for.
    afterReply(session_id, turnResult);
    const totalUsage = turnResult.usage;
    // A minimal audit row keeps the messenger turn traceable (surface-tagged
    // so Memory / the benchmark tell the surfaces apart). Counts only; never
    // user content; the complete message is retained above.
    void safeLogActivity(
      deps.auditLog,
      'chat_message_sent',
      `${session_id}:${turn_id}`,
      JSON.stringify({
        role: 'assistant',
        surface: inbound.surface,
        model_used: modelUsed,
        tool_call_count: turnResult.tool_calls?.length ?? 0,
        ...(totalUsage !== undefined ? { total_usage: totalUsage } : {}),
        // As the app's turn row: why its model call failed, when one did.
        ...(turnResult.decoder_failure !== undefined ? { model_call_failed: turnResult.decoder_failure } : {}),
        ...(piiRedactionSummary !== undefined ? { redaction_summary: piiRedactionSummary } : {}),
      }),
    );
    // The reply went out above; the call returns once the turn's closing brief is written.
    await foldsInFlight.get(session_id)?.done;
    return {
      turn_id,
      ...(totalUsage !== undefined ? { total_usage: totalUsage } : {}),
    };
  };

  const runLlmGatewayTurn = async (
    input: LlmGatewayTurnInput,
  ): Promise<LlmGatewayTurnResult> => {
    const turn_id = mintId();
    const executionSource: Extract<
      ExecutionSource,
      { channel: 'chat'; actor: 'contracted_user' }
    > = {
      channel: 'chat',
      actor: 'contracted_user',
      chat_session_id: input.session_id,
      user_id: input.user_id,
      contract_id: input.contract_id,
      turn_id,
    };
    const allowedNames = new Set(input.allowed_tool_names);
    const contractCatalog = deps.registry
      .list()
      .filter(
        (entry) =>
          entry.name !== RECALL_SEARCH_TOOL_NAME
          && isLlmGatewayContractSafeToolEntry(entry)
          && allowedNames.has(entry.name),
      )
      .map((entry) => ({
        ...entry,
        // The generic Tier-2 catalog may come from an older/test source whose
        // object schema omitted the closure keyword. The gateway projection is
        // always closed, and dispatch validates against the same normalized
        // schema below.
        arg_schema: closedLlmGatewayArgSchema(entry.arg_schema)!,
      }));
    // Contract turns use the full projection over the already-small granted
    // catalog. In particular, `tools.search` is not an authority-expansion
    // path: full mode omits it, and no ungranted recipe can be discovered.
    const availableTools = buildChatMainTurnTools(
      contractCatalog,
      new Set<string>(),
      { mode: 'full' },
    );

    // Stateless gateway completions share chat's exact per-call PII alias /
    // restore seam, but not its durable owner session ledger. A request-local
    // store retains stable aliases across tool-loop rounds and is collected
    // with the completion, avoiding both owner-ledger crossover and leaks from
    // the gateway's one-shot session ids.
    const gatewayPiiPlan = piiHookDeps
      ? createPiiEgressPlanForSession(
          {
            ...piiHookDeps,
            ledgerStore: piiEgress.createSessionLedgerStore(),
          },
          input.session_id,
          'chat',
        )
      : undefined;
    const validateGatewayEgress = input.input_token_budget !== undefined
      ? (aiInput: Record<string, unknown>): void => {
          const system = aiInput['llm.system_prompt'];
          const prompt = aiInput['llm.prompt'];
          if (
            typeof system === 'string'
            && typeof prompt === 'string'
            && estimateConservativeMessagesTokens([
              { role: 'system', content: system },
              { role: 'user', content: prompt },
            ]) > input.input_token_budget!
          ) {
            throw new ChatContextLengthError();
          }
        }
      : undefined;
    const executeAiCall = gatewayPiiPlan
      ? wrapExecuteAiCallForPii(
          input.execute_ai_call,
          gatewayPiiPlan,
          undefined,
          undefined,
          validateGatewayEgress,
        )
      : input.execute_ai_call;
    let observedGatewayUsage: TokenUsageReport | undefined;
    const executeGatewayAiCall: ExecuteChatAiCall = async (manifest, aiInput, opts) => {
      const callResult = await executeAiCall(manifest, aiInput, opts);
      observedGatewayUsage = aggregateTokenUsageReports(
        observedGatewayUsage,
        callResult.usage,
      );
      return callResult;
    };

    let completedDispatches = 0;
    let partialDispatches = 0;
    let inDoubtDispatches = 0;
    let nonEffectDispatches = 0;
    // D-337 ruling 4, design (a) — the time this request has spent waiting for the owner.
    let heldWaitedMs = 0;
    // D-337 follow-up 24 — the references of this turn's calls still waiting when it ends.
    const waitingRefs: string[] = [];
    const dispatchedToolCalls = (): number =>
      completedDispatches + partialDispatches + inDoubtDispatches;
    const buildPostEffectOutcome = (
      error_code: LlmGatewayPostEffectOutcome['error_code'],
    ): LlmGatewayPostEffectOutcome | null => {
      const dispatched = dispatchedToolCalls();
      if (dispatched === 0) return null;
      const status: LlmGatewayPostEffectStatus = inDoubtDispatches > 0
        ? 'in_doubt'
        : partialDispatches > 0 || nonEffectDispatches > 0
          ? 'partial'
          : 'completed';
      const failure = error_code === 'context_length_exceeded'
        ? 'the remaining model context was exhausted'
        : error_code === 'llm_gateway_authority_changed'
          ? 'live gateway authority changed before final synthesis'
          : error_code === 'server_paused'
            ? 'the owner paused the server before final synthesis'
            : 'the model provider failed during final synthesis';
      const message = status === 'completed'
        ? `Tool work completed, but ${failure}. Do not retry automatically; the effect already ran.`
        : status === 'partial'
          ? `Some requested tool work did not complete before ${failure}. Do not retry automatically; inspect any affected state first.`
          : `Tool work may have taken effect before ${failure}. Do not retry automatically; reconcile the affected state first.`;
      return {
        status,
        error_code,
        message,
        retryable: false,
        dispatched_tool_calls: dispatched,
      };
    };

    let result: RunChatTurnResult;
    try {
      result = await runChatTurn(
        {
          session_id: input.session_id,
          turn_id,
          picker_target: 'self',
          dispatch_peer_name: null,
          execution_source: executionSource,
          // The GATEWAY's own prompt — never the owner's chat one. Handler-
          // resolved (it owns `system_tools_allowed`); absent only for direct
          // harness callers, who fall through to the built-in chat prompt.
          ...(input.system_prompt !== undefined
            ? { system_prompt: input.system_prompt }
            : {}),
          ...(input.system_role !== undefined
            ? { system_role: input.system_role }
            : {}),
          ...(input.llm_gateway_tool_usage !== undefined
            ? { llm_gateway_tool_usage: input.llm_gateway_tool_usage }
            : {}),
          // D-337 follow-up 24 — outcomes an earlier reply left waiting, and the note saying why.
          ...(input.held_results !== undefined && input.held_results.length > 0
            ? { held_results: input.held_results }
            : {}),
          ...(input.in_flight_context !== undefined
            ? { in_flight_context: input.in_flight_context }
            : {}),
          dispatch_depth: 0,
          available_tools: availableTools,
          content: input.content,
          correction_context: [],
          catalog_mode: 'full',
          model_layer: input.model_layer,
          ...(input.model_hint !== undefined
            ? { model_hint: input.model_hint }
            : {}),
          ...(input.model_source_id !== undefined
            ? { model_source_id: input.model_source_id }
            : {}),
          ...(input.input_token_budget !== undefined
            ? { input_token_budget: input.input_token_budget }
            : {}),
          // ⛔ STATED, NOT INFERRED. The branch this drives used to key off
          // `input_token_budget` being set, which identified the gateway only
          // because the gateway was the sole supplier. Chat supplies one now
          // (from learned bounds), so the gateway's typed-error contract has
          // to be declared here or chat silently inherits it.
          propagate_typed_errors: true,
        },
        {
          executeAiCall: executeGatewayAiCall,
          registry: deps.registry,
          ...(deps.recipeTitle ? { recipeTitle: deps.recipeTitle } : {}),
          ...(deps.titleLabels ? { titleLabels: deps.titleLabels } : {}),
          // ⛔⛔ THE GATEWAY DELIBERATELY DOES NOT PASS `rollingBriefEnabled`,
          //   AND THAT IS A SAFETY GATE, NOT AN OVERSIGHT. Folding requires the
          //   AUTHORITATIVE per-turn recall signal (`hasRegisteredRecall`), and
          //   this call site has no `streamState` in scope to build one from —
          //   see the dep's own doc. Without it the brief runs on the slice
          //   APPROXIMATION, which was measured to UNDER-trigger: over four
          //   forced-budget runs of bench 343 it produced SEVEN tool-loop aborts
          //   (`recall-bearing packet has invalid recall_context`), every one
          //   surfaced to the caller as `provider_failure`.
          //
          //   🔑 THIS ONLY BECAME REACHABLE WHEN THE DEFAULT FLIPPED. While the
          //   brief was off by default the gateway never folded, so the gap was
          //   latent; wiring the enable here alongside a default of ON would
          //   have turned a documented hazard live for every external-agent
          //   turn that both recalls and folds.
          //
          //   ⇒ Re-enable ONLY together with `hasRegisteredRecall`. The two
          //   deps travel as a pair; `chat-orchestrator-brief-recall-pairing`
          //   pins that so a future edit cannot add one without the other.
          dispatchTool: async (call) => {
            const entry = deps.registry.getByName(call.tool_name);
            if (
              entry === null
              || !isLlmGatewayContractSafeToolEntry(entry)
              || !allowedNames.has(call.tool_name)
            ) {
              nonEffectDispatches += 1;
              // D-346 follow-up (2026-11-08) — an app on the llm_gateway door reads only that
              // the tool is not available, not why (the owner's ruling).
              return {
                ok: false,
                reason: 'classification_blocked',
                detail: contractUnavailableSentence(`'${call.tool_name}'`),
              };
            }
            const argsValidation = validateLlmGatewayToolArguments(
              entry.arg_schema,
              call.arg_values,
            );
            if (!argsValidation.ok) {
              nonEffectDispatches += 1;
              return {
                ok: false,
                reason: 'invalid_args',
                detail: argsValidation.detail,
              };
            }
            let snapshot: ContractSnapshot | null;
            try {
              snapshot = await input.resolve_contract_snapshot({
                tool_name: call.tool_name,
                arg_values: call.arg_values,
              });
            } catch {
              snapshot = null;
            }
            if (snapshot === null || snapshot.contract_id !== input.contract_id) {
              nonEffectDispatches += 1;
              return {
                ok: false,
                reason: 'connection_unavailable',
                detail: 'llm_gateway token or contract is no longer active for this tool',
              };
            }
            try {
              let dispatchResult = await dispatchTool({
                ...call,
                execution_source: executionSource,
                contract_snapshot: snapshot,
                ...(input.llm_gateway_tool_usage !== undefined
                  ? { llm_gateway_tool_usage: input.llm_gateway_tool_usage }
                  : {}),
              });
              // D-337 ruling 4, design (a) — the owner: "that piece is held, until owner approves
              // then it passed back to the model of that session". The request is the session, so
              // a call held for their approval waits here, within the request's limit, and returns
              // what it would have returned: the model takes the next step from it. Past the
              // limit, or with the caller gone, it stays held, as before.
              const heldRunId = dispatchResult.ok && dispatchResult.run_held?.kind === 'approval'
                ? dispatchResult.run_id : undefined;
              // D-337 follow-up 24 — its reference, made before any wait: an answer given at any
              // moment, even while the request still waits, finds the record it settles.
              const heldRef = heldRunId !== undefined && input.on_held !== undefined
                ? await input.on_held({ run_id: heldRunId, tool_name: call.tool_name }).catch(() => undefined)
                : undefined;
              if (heldRunId !== undefined && input.held_wait !== undefined && deps.settleHeldCall !== undefined
                && heldWaitedMs < input.held_wait.ms) {
                const waitStarted = now();
                const settled = await deps.settleHeldCall({
                  run_id: heldRunId,
                  held: dispatchResult,
                  until: waitStarted + (input.held_wait.ms - heldWaitedMs),
                  ...(input.held_wait.signal !== undefined ? { signal: input.held_wait.signal } : {}),
                }).catch(() => undefined);
                heldWaitedMs += Math.max(0, now() - waitStarted);
                if (settled !== undefined) dispatchResult = settled;
              }
              // Still waiting once the request's wait is over: its reference goes on the reply, and the
              // model reads that it waits for the person who runs the service.
              if (dispatchResult.ok && dispatchResult.run_held?.kind === 'approval') {
                if (heldRef !== undefined) waitingRefs.push(heldRef);
                if (input.held_message !== undefined) {
                  dispatchResult = withGatewayHeldMessage(dispatchResult, input.held_message);
                }
              }
              if (dispatchResult.ok) {
                if (dispatchResult.run_held) nonEffectDispatches += 1;
                else if (dispatchResult.run_failed) partialDispatches += 1;
                else completedDispatches += 1;
              } else if (
                dispatchResult.reason === 'execution_error'
                || dispatchResult.reason === 'run_cancelled'
              ) {
                // A cancelled run may have been killed after its operation
                // started (or before a queued call started). The result does not
                // distinguish those cases, so a later synthesis failure must be
                // in-doubt rather than represented as safely pre-effect.
                inDoubtDispatches += 1;
              } else {
                nonEffectDispatches += 1;
              }
              return dispatchResult;
            } catch (error) {
              // The registry crossed its dispatch boundary but did not return an
              // outcome. Treat it as in-doubt; retrying could duplicate an effect.
              inDoubtDispatches += 1;
              throw error;
            }
          },
          emit: () => {},
          now,
        },
      );
    } catch (error) {
      const rawCode = error !== null && typeof error === 'object'
        ? (error as { code?: unknown }).code
        : undefined;
      // D-188 — the live check refuses with its own public code while the owner's pause holds.
      const publicCode = error !== null && typeof error === 'object'
        ? (error as { public_code?: unknown }).public_code
        : undefined;
      const errorCode: LlmGatewayPostEffectOutcome['error_code'] | null =
        error instanceof ChatContextLengthError || rawCode === 'AI_TOKEN_BUDGET_EXCEEDED'
          ? 'context_length_exceeded'
          : rawCode === 'llm_gateway_authority_changed'
            ? publicCode === 'server_paused' ? 'server_paused' : 'llm_gateway_authority_changed'
            : null;
      const outcome = errorCode ? buildPostEffectOutcome(errorCode) : null;
      if (outcome) {
        return {
          turn_id,
          assistant_content: outcome.message,
          ...(observedGatewayUsage !== undefined
            ? { usage: observedGatewayUsage }
            : {}),
          post_effect_outcome: outcome,
          ...(waitingRefs.length > 0 ? { waiting_refs: waitingRefs } : {}),
        };
      }
      throw error;
    }
    if (result.tool_loop_failure !== undefined) {
      const outcome = buildPostEffectOutcome('llm_gateway_provider_failed');
      if (outcome) {
        return {
          turn_id,
          assistant_content: outcome.message,
          ...(result.tool_calls !== undefined ? { tool_calls: result.tool_calls } : {}),
          ...(result.usage !== undefined ? { usage: result.usage } : {}),
          post_effect_outcome: outcome,
          ...(waitingRefs.length > 0 ? { waiting_refs: waitingRefs } : {}),
        };
      }
    }
    if (result.final_ai_output === undefined) {
      // D-337 follow-up 33 — with the cause, so the HTTP answer can say it.
      throw new ChatTurnUnansweredError(result.decoder_failure?.reason, result.decoder_failure?.retry_at);
    }
    return {
      turn_id,
      assistant_content: result.assistant_content,
      ...(result.tool_calls !== undefined ? { tool_calls: result.tool_calls } : {}),
      ...(result.usage !== undefined ? { usage: result.usage } : {}),
      ...(waitingRefs.length > 0 ? { waiting_refs: waitingRefs } : {}),
    };
  };

  return {
    runTurn,
    runMessengerTurn,
    runLlmGatewayTurn,
    sessionStore: streamSessionStore,
    dispatch: { dispatchTool },
  };
};
