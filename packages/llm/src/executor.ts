import { isAIBatchMode, isBatchCapableAISlug, isCoreSlug, isLlmRetryTime, LLM_NON_PAYLOAD_KEYS, normalizePiiFields } from '@recued/contracts';
import type {
  AIBatchEntry,
  IngredientManifest,
  LLMRequirements,
  ModelHint,
  PiiFieldTag,
  WebChatTab,
} from '@recued/contracts';
import { openAiReasoningBudget } from './reasoning-budget.js';
import {
  createLedger,
  hideInCall,
  restoreArgsAndKeysWithAuthority,
  withoutMadeUpStandIns,
  type Ledger,
  type PiiKnownValueSource,
  type PiiOwnWords,
} from '@recued/transforms';
import type {
  AdapterRegistry,
  AvailabilitySnapshot,
  ContentPart,
  CoordinationStrategy,
  LLMAdapter,
  LLMCompletionOptions,
  LLMCompletionResult,
  LLMConfig,
  LLMFinishReason,
  LLMMessage,
  LLMSlot,
  Match,
  Modalities,
  TokenUsage,
  TokenUsageAttribution,
  UnavailableModel,
} from './types.js';
import { hasModalityDemand, LLMError, markOutputLimit, requiredModalities, stoppedAtOutputLimit } from './types.js';
import { answeredByAnotherModel, failedCallResult, type SourceCallResult } from './call-outcome.js';
import { computeMaxTokens, outputAllowance, resolveThinking, THINKING_OUTPUT_ALLOWANCE, windowRoom } from './router.js';
import { inspectLLMOutput, type LLMOutputDiagnostics } from './output-diagnostics.js';
import { buildContractedPrompt, buildUncontractedPrompt, isContractedSlug, tellOfStandIns, tellTheDay } from './prompts.js';
import { writeOutTimes } from './written-times.js';
import {
  parseContractedBatch,
  parseContractedOutput,
  joinAnswerParts,
  parseJSONArray,
  parseJSONObject,
} from './parse.js';
import {
  demoteSystemMessages,
  hasSystemMessage,
  isContextOverflowRejection,
  isJsonModeRejection,
  isThinkingSwitchRejection,
  jsonModeUnsupported,
  jsonSchemaUnsupported,
  noteContextAccepted,
  noteContextRefused,
  noteTokenRatio,
  noteJsonModeUnsupported,
  noteJsonSchemaUnsupported,
  noteSystemRoleUnsupported,
  noteThinkingSwitchUnsupported,
  isSystemRoleRejection,
  isModelMissingRejection,
  isUnsupportedParameterRejection,
  isOutputCapRejection,
  isRateLimitRejection,
  noteRoomNeeded,
  noteRoomRefused,
  noteThinkingStepRefused,
  noteWindowRoomNeeded,
  noteWindowRoomRefused,
  roomFor,
  windowRoomFor,
  thinkingStep,
  systemRoleUnsupported,
  thinkingSwitchUnsupported,
} from './endpoint-capabilities.js';
import { estimateConservativeMessagesTokens } from './context-budget.js';
import { resolveLLMTimeoutMs } from './timeout.js';
import { buildAvailability, describeLLMAvailability } from './availability.js';
import { matchLLM, type ForceLayer, type PinnedSlot, type PreferredSource } from './match.js';
import type { QuotaTracker } from './quota.js';

/** §5 publish-policy egress neutralization: web-search is forced OFF for EVERY
 *  publishable `core-*` AI slug (not just `core-ai-prompt`). A published recipe may
 *  carry only `core-*` ingredient steps, and §5 routes web egress for published
 *  recipes ONLY through gated pack ops (e.g. `web.search`) — never an ungated AI-step
 *  search. So an arbitrary published prompt (or any contracted core- call) can
 *  transform already-gated data but cannot open a new egress path. The kernel BARE
 *  slugs (`ai-prompt`, …), used only by trusted bundled recipes, keep search. */
const wantsWebSearch = (
  manifest: IngredientManifest,
  input: Record<string, unknown>,
): boolean => input['llm.allow_search'] === true && !isCoreSlug(manifest.slug);

/** Per-call hook by which the runtime supplies recipe-level context the
 *  LLM layer would otherwise have no way to know. Return null to fall back
 *  to defaults (allow_upgrade from user global, forceLayer 'any'). */
export interface MatchContextHook {
  (manifest: IngredientManifest, input: Record<string, unknown>): {
    allowUpgrade?: boolean;
    forceLayer?: ForceLayer;
    /** D-191 Phase 6 — exact-slot pin (a manual chat pick of a configured
     *  slot). Restricts the match to this slot only; fail-closed. */
    pinSlot?: PinnedSlot;
    /** D-344 slice C — the model the owner's chat runs on, preferred, never pinned. */
    prefer?: PreferredSource;
  } | null;
}

/** Debug event emitted by the executor on every successful match. Runtimes
 *  can subscribe to populate audit logs or a "why this LLM?" UI. */
export interface LLMMatchResolved {
  type: 'llm_match_resolved';
  snapshot: AvailabilitySnapshot;
  winner: Match;
  reject_set: string[];
  allow_downgrade: boolean;
  allow_upgrade: boolean;
  force_layer: ForceLayer;
  /** D-191 Phase 6 — the pinned slot when the match was slot-pinned. */
  pin_slot?: PinnedSlot;
}

export interface LLMProviderInvocation {
  match: Match;
  messages: LLMMessage[];
  options: LLMCompletionOptions;
  /** The day the messages say it is (`OwnerClock.day`). */
  today?: string | undefined;
}

/** What a workflow's AI step is told of time. */
export interface OwnerClock {
  /** The day it is for the owner, as "Friday, 25 December 2026" (`tellTheDay`). Absent for a kept sample of another day. */
  readonly day?: string | undefined;
  /** The zone the times in the step's data are written out in (`writeOutTimes`). */
  readonly time_zone: string;
}

/** Dependencies the caller must supply. Kept narrow so tests can inject fakes. */
export interface LLMExecutorDeps {
  /** User's LLM configuration (slot_1 + optional slot_2 + optional free_pool). */
  config: LLMConfig;
  /** Adapter registry keyed by adapter key. Typically `createDefaultRegistry()`. */
  adapters: AdapterRegistry;
  /** Quota tracker for the free pool. Required; use `createQuotaTracker()` if
   *  no pool is configured (it becomes a no-op for slot-only flows). */
  quota: QuotaTracker;
  /** Retired web-chat compatibility seam. The availability builder ignores it. */
  tabProbe: () => Promise<Set<WebChatTab>>;
  /** Retired web-chat compatibility seam. */
  webChatSupported?: boolean;
  /** Pre-built availability snapshot. When set, the executor skips
   *  `buildAvailability` (and thus the tabProbe). Runtimes that want
   *  every AI step in a single recipe run to see the same LLM list
   *  compute availability once at recipe start and pass it here. */
  preBuiltAvailability?: AvailabilitySnapshot;
  /** Reports whether a slot is over its scheduled-cutoff budget threshold.
   *  Used by the `under_budget_only` offer flag. Return null when no budget. */
  budgetStatus?: (slotKey: 'slot_1' | 'slot_2') => { over_cutoff: boolean } | null;
  /** Coordination strategy applied within a tie-group. Default 'round_robin'. */
  strategy?: CoordinationStrategy;
  /** Random-number generator for the `weighted` strategy. Defaults to
   *  `Math.random`. Injectable so integration tests can drive the
   *  weighted free-pool pick deterministically. */
  rng?: () => number;
  /** Recipe-level offers + allow_upgrade for this call. */
  matchContext?: MatchContextHook;
  /** Per-call timeout in milliseconds. */
  timeout_ms?: number;
  /** D-343 — the caller's cancel: the provider request ends at once, and no other provider is tried. */
  signal?: AbortSignal;
  /** D-342 §70 — the connection the provider request goes out on (`LLMCompletionOptions.dispatcher`). */
  dispatcher?: unknown;
  /** Callback to report token usage after each LLM call. */
  onTokenUsage?: (usage: TokenUsage) => void;
  /** Provider-normalized stop reason for each successful completion. */
  onFinishReason?: (reason: LLMFinishReason | undefined) => void;
  /** Optional count-only observer, before parsing, including truncated output.
   * A diagnostic failure never changes or repeats a paid completion. */
  onOutputDiagnostics?: (diagnostics: LLMOutputDiagnostics & {
    thinking_requested: 'on' | 'off' | 'default';
    prompt_variant: LLMPromptVariant;
    output_tokens: number;
  }) => void | Promise<void>;
  /** Host-only check immediately before EACH actual provider attempt, including
   * protocol fallbacks. A refusal propagates without provider-error wrapping. */
  beforeComplete?: (request: LLMProviderInvocation) => Promise<void>;
  /** Synchronous admission at the dispatch boundary, after any async check. Nothing awaits between
   *  it and the provider call, so a host check made in it still holds as the request is sent (D-261). */
  beforeDispatch?: () => void;
  /** Optional observer for the match resolution. Fires once per successful
   *  call (and once per retry-walk attempt). */
  onMatchResolved?: (evt: LLMMatchResolved) => void;
  /** D-316 amendment — the host's whole-warehouse known-value matcher (the
   *  chat's), run over every `content`-tagged `llm.pii_fields` value before the
   *  call. A getter, called only when the step tags present content; absent on
   *  hosts with no warehouse. */
  piiKnownValues?: () => PiiKnownValueSource | undefined;
  /** A workflow's AI step: hide the people in everything it is given (`PiiCallShield`). */
  piiShield?: PiiCallShield | undefined;
  /** A workflow's AI step: the owner's day and clock. Absent for a call that says and writes them itself. */
  ownerClock?: OwnerClock | undefined;
}

/** What makes `prepareLLMInput` hide the people the host knows in EVERY text of the call, and not only in the fields the
 *  step declares. The host gives it for a workflow's AI step, while the owner's "hide people from the AI" is on. ⛔ Not for
 *  a call that hides on its own, as Chat's do: its stand-ins are its session's. */
export interface PiiCallShield {
  /** The ledger of this one call: a copy of the run's (`PiiLedgerStore.fork`), or a fresh one. */
  readonly ledger?: (() => Ledger) | undefined;
  /** What the workflow says itself, apart from what its steps read. */
  readonly own?: PiiOwnWords | undefined;
}

/** Execute a single LLM ingredient call.
 *
 *  Flow:
 *   1. Derive `requires` from ingredient manifest (`llm.requires` or legacy keys).
 *   2. Derive `offers` + `allowUpgrade` via `matchContext` hook, fall back to
 *      user defaults (per-hint from config.default_offers).
 *   3. Build availability snapshot (pool quota + tabs + slot budgets).
 *   4. Resolve a Match. On `retryable: true` errors from the adapter, re-match
 *      with the failed source rejected. Hard cap at 3 walks.
 *   5. Single adapter.complete path — no transport branching.
 *   6. Report one TokenUsage per successful call.
 *
 *  Zero-retry policy (unchanged from pre-v1): one SUCCESSFUL call = one billing
 *  event. Parse/validation failures surface; cascade re-matches only happen
 *  BEFORE any completion tokens have been consumed (auth-fail, quota-exhausted,
 *  tab-closed-before-response). */

/** Call the adapter, degrading native JSON mode gracefully. On a json-mode
 *  rejection (see `isJsonModeRejection`) from a json-mode attempt, retry ONCE
 *  without json mode — the consolidated post-hoc parser then handles the
 *  (possibly fenced) output. The rejection happens at the request boundary
 *  before any completion tokens are billed, so this preserves the zero-retry
 *  policy. Any other error (and a non-json call) re-throws unchanged. */
const completeWithJsonFallback = async (
  adapter: LLMAdapter,
  slot: LLMSlot,
  messages: LLMMessage[],
  options: LLMCompletionOptions,
): Promise<LLMCompletionResult> => {
  // ⚠ REMEMBER THE ANSWER. This fallback shipped without a memory, so a slot
  // whose `supports_json` declaration was wrong re-paid the rejected
  // round-trip on EVERY call, forever — and since every contracted ai-*
  // function asks for JSON, that is nearly every call the server makes. The
  // rejection is free in tokens but not in latency.
  const effective = describeInitialLLMProviderRequest(slot, messages, options).options;
  try {
    return await adapter.complete(slot, messages, effective);
  } catch (e) {
    // D-344 — an endpoint that refuses the thinking switch: once without it, and remembered.
    // Keep a verified reasoning budget: never retry by dropping thinking and its bound.
    if (effective.thinking !== undefined && isThinkingSwitchRejection(e) && !openAiReasoningBudget(slot, effective)) {
      // Preserve the provider's alternative ways to express the owner's setting.
      // A bounded request cannot fall back to unbounded thinking.
      if (!isUnsupportedParameterRejection(e) && noteThinkingStepRefused(slot, effective.thinking)) {
        return completeWithJsonFallback(adapter, slot, messages, options);
      }
      noteThinkingSwitchUnsupported(slot);
      return completeWithJsonFallback(adapter, slot, messages, withoutThinking(effective));
    }
    if (effective.json && effective.json_schema && isJsonModeRejection(e)) {
      // Protocol rejection only, before any answer was generated. A schema
      // rejected by this endpoint must not poison ordinary JSON support.
      noteJsonSchemaUnsupported(slot, effective.json_schema);
      return completeWithJsonFallback(adapter, slot, messages, { ...effective, json_schema: undefined });
    }
    if (effective.json && isJsonModeRejection(e)) {
      noteJsonModeUnsupported(slot);
      return adapter.complete(slot, messages, { ...options, json: false, json_schema: undefined });
    }
    throw e;
  }
};

/** The single call seam for every adapter invocation the executor makes, with
 *  BOTH request-boundary degradations composed: native JSON mode, and the
 *  `system` wire role.
 *
 *  Send `system` always. If this endpoint has already refused it in this
 *  process, fold it into the user turn up front; otherwise discover it from the
 *  refusal and retry once. See `system-role-fallback.ts` for why this is
 *  detected rather than configured, and why the memory is not persisted.
 *
 *  ⚠ Billing: both degradations are 400s at the REQUEST boundary, so a call
 *  that trips both still bills ZERO completion tokens before the attempt that
 *  succeeds — the zero-retry policy ("one SUCCESSFUL call = one billing event")
 *  is about generated tokens, and none are generated by a rejected request.
 *
 *  ⚠ The retry is gated on the prompt ACTUALLY carrying a system message. The
 *  gateway forwards caller-supplied system messages, so without that gate a
 *  caller could put the trigger phrase in their own prompt text and make an
 *  unrelated bad request look like a role refusal. */
export const completeWithFallbacks = async (
  adapter: LLMAdapter,
  slot: LLMSlot,
  messages: LLMMessage[],
  options: LLMCompletionOptions,
  /** The plain cap (`computeMaxTokens`), for a caller that sends Recued's own cap (`outputAllowance`): a call that
   *  stops at its cap is asked once more with more room, and a larger cap the endpoint refuses is asked again with
   *  less. Test connection sends none, and is never asked again. */
  plainCap?: number,
): Promise<LLMCompletionResult> => {
  // ⛔⛔ THE CONTEXT WINDOW IS LEARNED HERE, AND ONLY HERE, BECAUSE THIS IS THE
  //   ONE PLACE THAT KNOWS WHICH ENDPOINT WAS ASKED. A context refusal is built
  //   NON-retryable (`classifyProviderError`), so it does not cascade and it
  //   surfaces out of `executeLLM` with no `usage` attached — meaning the
  //   caller cannot tell which slot was tried, and an attempt to learn the
  //   bound above this line either duplicates routing or learns nothing at all.
  //   Down here the slot is simply in hand, on both outcomes.
  //
  // ⛔ BOTH NUMBERS COME FROM THE ESTIMATOR, NOT FROM `usage`. The temptation
  //   is to take the floor from `result.usage.input_tokens` — it is right there
  //   and it is exact. It is also a DIFFERENT MEASURE from the ceiling
  //   (a refused call reports no usage, so that one can only be estimated), and
  //   mixing them makes the floor/ceiling guard compare two scales. Worse, the
  //   consumer — `promptFits` in `chat-turn-executor.ts` — asks
  //   `estimateConservativeMessagesTokens(...) <= budget`, so a budget derived
  //   from provider counts is measured against estimator counts on every check.
  //   Keeping one unit end to end makes the loop self-consistent and lets the
  //   estimator's conservatism cancel out on both sides.
  const attempted = estimateConservativeMessagesTokens(messages);
  // 2026-12-20 — what this prompt leaves in the endpoint's known window (`windowRoom`), for a caller that sends Recued's
  //   own cap. An endpoint whose room was not enough either is sent it, when it is more (§ Room to think).
  const leftInWindow = plainCap === undefined ? undefined : windowRoom(slot, attempted);
  const first = leftInWindow !== undefined && windowRoomFor(slot) && leftInWindow > options.max_tokens
    ? { ...options, max_tokens: leftInWindow } : options;
  // The cap the answer was asked with: `first`'s, or less once the endpoint refused it (`completeWithRoomFallback`).
  const sent = { cap: first.max_tokens };
  try {
    const result = await completeWithRoomFallback(adapter, slot, messages, first, options.max_tokens, plainCap, sent);
    // 2026-12-21 — with the provider's count of it, so a budget floors only on an input that left the reply its room.
    noteContextAccepted(slot, attempted, result.usage?.input_tokens);
    // 2026-11-20 — and how our estimate of this prompt compares with the provider's count of it (`noteTokenRatio`).
    noteTokenRatio(slot, attempted, result.usage?.input_tokens);
    // 2026-12-19 — a model that thought inside its cap gets room from its next call (`endpoint-capabilities` § Room to think).
    if ((result.usage?.reasoning_tokens ?? 0) > 0) noteRoomNeeded(slot);
    // 2026-12-19 — and a reply cut short at its cap is asked once more with more room: 2026-12-20, any reply, not only one
    //   that counted thinking, and one cut at room asked again with what its known window leaves (`withMoreRoomOnce`).
    if (result.finish_reason === 'length') {
      const again = await withMoreRoomOnce(adapter, slot, messages, options, plainCap, sent.cap, leftInWindow, result.usage);
      if (again === undefined) return result;
      if ('usage' in again) return again;
      const last = await withThinkingOffOnce(adapter, slot, messages, options, plainCap, again.spent);
      return last !== undefined && 'usage' in last ? last : { ...result, usage: last?.spent ?? again.spent };
    }
    return result;
  } catch (e) {
    if (isContextOverflowRejection(e)) noteContextRefused(slot, attempted, e);
    // A cap spent with no answer at all was spent thinking: room from now on, and (2026-12-19) for this call once more.
    if (stoppedAtOutputLimit(e)) {
      noteRoomNeeded(slot);
      const spent = e.details?.usage as TokenUsage | undefined;
      const again = await withMoreRoomOnce(adapter, slot, messages, options, plainCap, sent.cap, leftInWindow, spent);
      if (again !== undefined && 'usage' in again) return again;
      const last = await withThinkingOffOnce(adapter, slot, messages, options, plainCap, again?.spent ?? spent);
      if (last !== undefined && 'usage' in last) return last;
      const all = last?.spent ?? again?.spent;
      if (all !== undefined) throw markOutputLimit(e, 'length', all);
    }
    throw e;
  }
};

/** 2026-12-19 (D-344 room to think; the owner's "if it is not working properly, meaning we have an implementation gap")
 *  — a call that stopped at its cap, asked once more with the next room up, and only once (2026-12-25: then, with still
 *  no answer, once with thinking off, `withThinkingOffOnce`):
 *   · sent with the plain cap: room (`THINKING_OUTPUT_ALLOWANCE`), and room from the endpoint's next call. Without it,
 *     the first call after a start that thinks at length lost its answer: case 1's check-in 26, the morning's first
 *     reply a tool call that showed no thinking, then its answer cut at 4,000 by 3,570 tokens of it, and the owner's
 *     suggestions said "The model reached its output limit before it could finish a valid response." 2026-12-20: ANY
 *     reply stopped there, not only one that counted thinking. A provider that reports no thinking count, or a model
 *     that writes its thinking into its answer, was cut and never asked again. The cost is a longer wait when the cut
 *     came from a model repeating itself: it repeats up to room.
 *   · sent with room: what the prompt leaves in the endpoint's known window (`windowRoom`), and the window's room from
 *     its next call (2026-12-20). The need is noted even when the window is not known yet, so a window typed or stated
 *     later is used at once; nothing is asked when it is not known, or leaves no more.
 *   · sent with the window's room: nothing larger.
 *  What both calls spent is counted (`spent`, or the answer's `usage`). Undefined, nothing asked: Test connection (no
 *  `plainCap`), an endpoint that refuses the larger cap, a slot whose ceiling leaves none larger. */
const withMoreRoomOnce = async (
  adapter: LLMAdapter,
  slot: LLMSlot,
  messages: LLMMessage[],
  options: LLMCompletionOptions,
  plainCap: number | undefined,
  sentCap: number,
  leftInWindow: number | undefined,
  spent: TokenUsage | undefined,
): Promise<LLMCompletionResult | { spent: TokenUsage } | undefined> => {
  if (plainCap === undefined) return undefined;
  if (sentCap <= plainCap) {
    noteRoomNeeded(slot);
    if (!roomFor(slot)) return undefined;
    const roomy = Math.max(sentCap, THINKING_OUTPUT_ALLOWANCE);
    const room = slot.max_output_tokens == null ? roomy : Math.min(roomy, slot.max_output_tokens);
    // A slot whose own ceiling is the plain cap has none larger.
    if (room <= sentCap) return undefined;
    return askOnceMore(adapter, slot, messages, options, room, spent, (e) => {
      if (!isOutputCapRejection(e)) return false;
      noteRoomRefused(slot);
      return true;
    });
  }
  noteWindowRoomNeeded(slot);
  if (leftInWindow === undefined || leftInWindow <= sentCap || !windowRoomFor(slot)) return undefined;
  return askOnceMore(adapter, slot, messages, options, leftInWindow, spent, (e) => {
    if (!isOutputCapRejection(e) && !isRateLimitRejection(e)) return false;
    noteWindowRoomRefused(slot);
    return true;
  });
};

/** 2026-12-25 (D-344 room to think) — a call that spent its cap on thinking with no answer, and more room did not help
 *  or could not be given: asked a last time with thinking off, at the plain cap, which was sized for an answer. Case 1's
 *  check-in 222: deepseek-flash settled what to suggest and went on thinking, 4,000 tokens and then 16,000, and the
 *  morning had no suggestions; the first such morning in 222. An answer without thinking is worth more than none, also
 *  to an owner who set thinking on: their setting stands for every other call. Not for Test connection (no `plainCap`),
 *  a call sent with thinking off already, or an endpoint that refuses the switch. */
const withThinkingOffOnce = async (
  adapter: LLMAdapter,
  slot: LLMSlot,
  messages: LLMMessage[],
  options: LLMCompletionOptions,
  plainCap: number | undefined,
  spent: TokenUsage | undefined,
): Promise<LLMCompletionResult | { spent: TokenUsage } | undefined> =>
  plainCap === undefined || options.thinking === false || thinkingSwitchUnsupported(slot) ? undefined
    : askOnceMore(adapter, slot, messages, { ...options, thinking: false }, plainCap, spent, () => false);

/** One more ask with `cap`. A refusal `refused` names (the larger cap's, noted by it) leaves the first reply standing;
 *  spent again with no answer, both are counted and the first call's failure stands; cancelled by its caller while
 *  asked again, the cancel, not the first reply, is the answer. */
const askOnceMore = async (
  adapter: LLMAdapter,
  slot: LLMSlot,
  messages: LLMMessage[],
  options: LLMCompletionOptions,
  cap: number,
  spent: TokenUsage | undefined,
  refused: (e: unknown) => boolean,
): Promise<LLMCompletionResult | { spent: TokenUsage } | undefined> => {
  const plus = (more: TokenUsage | undefined): TokenUsage | undefined => spent === undefined ? more
    : more === undefined ? spent : addTokenUsage(spent, more);
  try {
    const result = await completeWithFallbacksInner(adapter, slot, messages, { ...options, max_tokens: cap });
    return { ...result, usage: plus(result.usage) ?? result.usage };
  } catch (retried) {
    if (options.signal?.aborted === true) throw retried;
    if (refused(retried)) return undefined;
    if (stoppedAtOutputLimit(retried)) { const both = plus(retried.details?.usage as TokenUsage | undefined); return both ? { spent: both } : undefined; }
    return undefined;
  }
};

/** Two calls' usage as one: the counts added, the rest the later call's. */
const addTokenUsage = (first: TokenUsage, later: TokenUsage): TokenUsage => {
  const sum = (a: number | undefined, b: number | undefined): number | undefined => a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  const optional = (key: 'cache_read_input_tokens' | 'cache_write_input_tokens' | 'reasoning_tokens') => {
    const value = sum(first[key], later[key]); return value === undefined ? {} : { [key]: value };
  };
  return { ...later, input_tokens: first.input_tokens + later.input_tokens, output_tokens: first.output_tokens + later.output_tokens,
    total_tokens: first.total_tokens + later.total_tokens, ...optional('cache_read_input_tokens'), ...optional('cache_write_input_tokens'),
    ...optional('reasoning_tokens') };
};

/** A larger cap the endpoint refuses (`isOutputCapRejection`) is refused before any answer, so nothing was generated or
 *  billed: asked once more with less, and not offered again. 2026-12-20 — the window's room, refused or rate limited
 *  (`isRateLimitRejection`: a provider that counts the cap against a per-minute limit), steps to room (`roomCap`), and
 *  room to the plain cap. Below the context window's learning, so a window refused for the cap's sake is not taken for
 *  the prompt's. `sent.cap` follows the cap the answer was asked with. */
const completeWithRoomFallback = async (
  adapter: LLMAdapter,
  slot: LLMSlot,
  messages: LLMMessage[],
  options: LLMCompletionOptions,
  roomCap: number,
  plainCap: number | undefined,
  sent: { cap: number },
): Promise<LLMCompletionResult> => {
  try {
    return await completeWithFallbacksInner(adapter, slot, messages, options);
  } catch (e) {
    if (plainCap === undefined || options.max_tokens <= plainCap) throw e;
    if (options.max_tokens > roomCap) {
      if (!isOutputCapRejection(e) && !isRateLimitRejection(e)) throw e;
      noteWindowRoomRefused(slot);
      sent.cap = roomCap;
      return completeWithRoomFallback(adapter, slot, messages, { ...options, max_tokens: roomCap }, roomCap, plainCap, sent);
    }
    if (!isOutputCapRejection(e)) throw e;
    noteRoomRefused(slot);
    sent.cap = plainCap;
    return completeWithFallbacksInner(adapter, slot, messages, { ...options, max_tokens: plainCap });
  }
};

const completeWithFallbacksInner = async (
  adapter: LLMAdapter,
  slot: LLMSlot,
  messages: LLMMessage[],
  options: LLMCompletionOptions,
): Promise<LLMCompletionResult> => {
  const initial = describeInitialLLMProviderRequest(slot, messages, options);
  if (initial.messages !== messages) return completeWithJsonFallback(adapter, slot, initial.messages, initial.options);
  if (!hasSystemMessage(messages)) {
    return completeWithJsonFallback(adapter, slot, messages, options);
  }
  try {
    return await completeWithJsonFallback(adapter, slot, messages, options);
  } catch (e) {
    if (!isSystemRoleRejection(e)) throw e;
    noteSystemRoleUnsupported(slot);
    return completeWithJsonFallback(
      adapter,
      slot,
      demoteSystemMessages(messages),
      options,
    );
  }
};

/** The first provider attempt after applying already learned protocol support.
 * Shared with review; new fallback behavior still needs a new exact match. */
export const describeInitialLLMProviderRequest = (slot: LLMSlot, messages: LLMMessage[], options: LLMCompletionOptions) => {
  const known = options.thinking !== undefined && thinkingSwitchUnsupported(slot) ? withoutThinking(options)
    : withThinkingStep(slot, options);
  return {
    messages: hasSystemMessage(messages) && systemRoleUnsupported(slot) ? demoteSystemMessages(messages) : messages,
    options: known.json && jsonModeUnsupported(slot) ? { ...known, json: false, json_schema: undefined }
      : known.json_schema && (!known.json || jsonSchemaUnsupported(slot, known.json_schema))
        ? { ...known, json_schema: undefined } : known,
  };
};

/** D-344 — a call's options without the thinking switch: the provider's default. */
const withoutThinking = (options: LLMCompletionOptions): LLMCompletionOptions => {
  const { thinking: _switch, thinking_step: _step, ...rest } = options;
  return rest;
};

/** D-344 — the setting sent the first way this endpoint has not refused (`thinkingStepCount`).
 *  Named only once past the first, the adapters' default, so a reviewed request (whose description
 *  includes these options) reads as it always did until an endpoint has refused one. */
const withThinkingStep = (slot: LLMSlot, options: LLMCompletionOptions): LLMCompletionOptions => {
  if (options.thinking === undefined) return options;
  const step = thinkingStep(slot, options.thinking);
  return step === 0 ? options : { ...options, thinking_step: step };
};

/** The actual input normalization and privacy pass. Preparation calls this
 * without resolving bytes or invoking a provider. */
/** `piiKnownValues` — the host's known-value matcher for `content`-tagged
 *  `llm.pii_fields` values, and with `piiShield` for every text. Every builder of a model request passes the same
 *  ones: a reviewed run's request must equal the one it was reviewed as. */
export const prepareLLMInput = (
  manifest: IngredientManifest,
  input: Record<string, unknown>,
  piiKnownValues?: () => PiiKnownValueSource | undefined,
  piiShield?: PiiCallShield,
  ownerClock?: OwnerClock,
) => {
  // D-162 — a batch-capable ai-* call is in batch mode when `llm.data` is
  // an array and `llm.id_field` is a non-empty string. `ai-compare` is
  // excluded (I-6 — no single `llm.data`); an `ai-compare` batch opt-in is
  // left for `comparePrompt` to reject, never silently short-circuited. An
  // empty `llm.data` array has nothing to classify — short-circuit to `[]`
  // with zero model calls, ahead of match resolution + prompt construction
  // (A.7 / N.3 / I-3).
  const batchMode = isBatchCapableAISlug(manifest.slug) && isAIBatchMode(input);

  // D-167 P6 — single-step ai-* PII. Validate the declaration BEFORE the
  // empty-batch short-circuit and any egress so an unsupported configuration
  // or a malformed declaration can never silently ship raw PII to the model.
  const piiFieldsRaw = input['llm.pii_fields'];
  const piiActive = piiFieldsRaw !== undefined && piiFieldsRaw !== null;
  let piiFields: PiiFieldTag[] = [];
  if (piiActive) {
    // P6.0 — single-step PII is defined ONLY for the contracted functions whose
    // model-bound payload IS `llm.data` (exactly the batch-capable set).
    // `ai-compare` (llm.data_a / llm.data_b) and `ai-prompt` (llm.prompt /
    // llm.data_block) — and any other slug — route their real payload through
    // other keys, so aliasing `llm.data` alone would leave that payload raw.
    // Fail closed rather than create that illusion of protection.
    if (!isBatchCapableAISlug(manifest.slug)) {
      throw new LLMError(
        'AI_OUTPUT_INVALID',
        `${manifest.slug}: llm.pii_fields is only supported on contracted ai-* functions that take a single llm.data; `
        + 'this slug routes its model payload through other keys — alias upstream with the pii-protect transform',
        { slug: manifest.slug },
      );
    }
    // Normalize + fail closed on a malformed declaration now, ahead of the
    // empty-batch short-circuit, so empty + batch + a malformed declaration
    // still fails closed (the declaration is the fail-closed boundary —
    // matching pii-protect, P4 slice 1).
    piiFields = normalizePiiFields(piiFieldsRaw);
  }

  // D-172 P5 / A.10 — validate + parse the optional TOP-LEVEL multimodal
  // content parts BEFORE any egress so a malformed declaration fails closed
  // (never silently drops media — I-6). The top-level `llm.content_parts`
  // attaches to the single user turn and is SINGLE-MODE only: in batch mode it
  // has no element to bind to, so reject it rather than guess. Per-element
  // batch media rides a reserved per-element `content_parts` field instead
  // (extracted below).
  let contentParts = parseInputContentParts(input);
  if (contentParts.length > 0 && batchMode) {
    throw new LLMError(
      'AI_OUTPUT_INVALID',
      `${manifest.slug}: top-level llm.content_parts is single-mode only — in batch mode attach media per element via each llm.data[i].${BATCH_ELEMENT_MEDIA_KEY}`,
      { slug: manifest.slug },
    );
  }

  // D-162 A.7 — an empty `llm.data` batch has nothing to classify; short-circuit
  // to `[]` ahead of per-element media extraction, match resolution, and prompt
  // construction (zero model calls).
  if (batchMode && (input['llm.data'] as unknown[]).length === 0) {
    return { input, batchMode, contentParts, batchElementMedia: [], requireModalities: undefined,
      empty: true, rows: [] as unknown[], shows: false, finishPii: <T>(result: T): T => result };
  }

  // D-172 follow-on — per-element batch media. Each `llm.data[i]` MAY carry its
  // OWN media on a reserved `content_parts: ContentPart[]` field. Extract + strip
  // it from every element HERE, before the PII alias pass and the prompt build,
  // so:
  //   - the base64 bytes never reach `aliasFieldsBatch` (media is not
  //     PII-aliased — D5) nor the JSON text the model reads,
  //   - the per-element TEXT fields still alias normally (the alias→restore
  //     round-trip is untouched — only the reserved media key is removed),
  //   - the carry-through merge emits clean rows (no base64 echoed back).
  // A present-but-malformed per-element declaration fails closed (I-6). The
  // bytes must arrive ALREADY RESOLVED — the executor never fetches a
  // `file_ref`; the producer / server-executor resolves each element's media to
  // ContentParts and writes this key (a SEPARATE backend follow-on).
  let batchElementMedia: BatchElementMedia[] = [];
  if (batchMode) {
    const extracted = extractBatchElementMedia(input['llm.data'] as unknown[]);
    batchElementMedia = extracted.media;
    if (extracted.changed) {
      input = { ...input, 'llm.data': extracted.cleanedData };
    }
  }
  // No Recued media-count ceiling (D-172 §A.5 / Resolved Q5): the constraint is
  // the PROVIDER's input window, not a Recued constant, and the resolved
  // provider isn't known until after match. An oversized batch surfaces as the
  // provider's own error (exactly like single-mode media); per-provider window
  // sizing (downscale / chunk) is the deferred backend follow-on.

  // The modality demand (image/audio/document) the turn carries; undefined for
  // a text-only call (incl. content_parts that are ALL text — those behave
  // exactly like the text path, never raising the modality warn). Single mode
  // reads the top-level parts; batch mode reads the UNION across every element's
  // media. Threaded into match so a media turn routes to a modality-capable
  // model (N.8) and surfaces the warn when none is (Q4).
  const mediaParts = batchMode
    ? batchElementMedia.flatMap((e) => e.parts)
    : contentParts;
  const requireModalities = requireModalitiesFromParts(mediaParts);

  // Hide the people before anything leaves, by one ledger for the call; `finishPii` puts back in the answer what this call
  // hid. With `piiShield`, in every text the model reads (`hideInCall`: why, and what stays); without it, in the fields of
  // `llm.data` the step declares. A field declared but absent passes through (recipes read fields outside the ingredient
  // contract); a malformed declaration already threw above. If the known values cannot be read, this throws and no model is
  // called.
  //
  // A batch's rows are told apart by the hidden id, and each answer joins the row as the step gave it (`mergeBatchResult`).
  // Two ids that differ only by what a kind normalizes (a trailing `/`, spaces in a phone number) can share one stand-in:
  // the N.2 duplicate-id check then refuses the batch, so an id that is nobody's name or address is the better one.
  const rows = batchMode ? input['llm.data'] as readonly unknown[] : [];
  if (ownerClock !== undefined) {
    const id = input['llm.id_field'];
    input = Object.fromEntries(Object.entries(input).map(([key, value]) =>
      [key, LLM_NON_PAYLOAD_KEYS.has(key) ? value : writeOutTimes(value, ownerClock.time_zone, typeof id === 'string' ? id : undefined)]));
  }
  let finishPii = <T>(result: T): T => result;
  let shows = false;
  if (piiShield !== undefined || piiFields.length > 0) {
    // A text file by handle arrives as a part, and goes to the model as text.
    const written = (parts: readonly ContentPart[]): string[] => parts.flatMap((part) => (part.type === 'text' ? [part.text] : []));
    const rewritten = (parts: readonly ContentPart[], [...texts]: readonly string[]): ContentPart[] =>
      parts.map((part) => (part.type === 'text' ? { ...part, text: texts.shift() ?? '' } : part));
    const idField = input['llm.id_field'];
    const { texts: read, authority, shows: shown } = hideInCall(
      piiShield?.ledger?.() ?? { ...createLedger('llm:single-step'), keeps_spelling: true },
      {
        ...Object.fromEntries(Object.entries(input).filter(([key]) => !LLM_NON_PAYLOAD_KEYS.has(key))),
        parts: written(contentParts),
        media: batchElementMedia.map((element) => written(element.parts)),
      },
      {
        everywhere: piiShield !== undefined,
        knownValues: piiKnownValues,
        ...(piiFields.length > 0 ? { tagged: { key: 'llm.data', fields: piiFields, batch: batchMode } } : {}),
        ...(typeof idField === 'string' ? { idField } : {}),
        own: piiShield?.own,
      },
    );
    const { parts, media, ...texts } = read;
    input = { ...input, ...texts };
    contentParts = rewritten(contentParts, parts as string[]);
    batchElementMedia = batchElementMedia.map((element, i) => ({ ...element, parts: rewritten(element.parts, (media as string[][])[i] ?? []) }));
    // A call that hides on its own tells of its stand-ins itself.
    shows = shown && piiShield !== undefined;
    const told = shows;
    if (told || authority.ledger.byKindBaseAlias.size > 0) {
      finishPii = (result) => restoreArgsAndKeysWithAuthority(authority, told ? withoutMadeUpStandIns(result, read) : result);
    }
  }

  return { input, batchMode, contentParts, batchElementMedia, requireModalities, empty: false, rows, shows, finishPii };
};

/** The system prompts a caller may hand over beside its own, for a source that needs another: one that thinks off, and a
 *  Claude, which declines a prompt that asks for its reasoning (2026-12-25, `chatClaudeSystemPrompt`). */
const PROMPT_VARIANT_KEYS = {
  thinking_off: 'llm.system_prompt_when_thinking_off',
  claude: 'llm.system_prompt_for_claude',
} as const;
export type LLMPromptVariant = 'base' | keyof typeof PROMPT_VARIANT_KEYS;

/** A Claude, whoever serves it and by which of its names: `claude-opus-5-6`, `anthropic/claude-sonnet-5.6`,
 *  `us.anthropic.claude-…`, a proxy's `sonnet-4-5`. What stands before the last slash is a folder, not the model. An
 *  endpoint that speaks Anthropic's protocol counts as one whatever its model is called: a Claude taken for another model
 *  declines the request, another model taken for a Claude only has no room for its working. */
const isClaude = (slot: Pick<LLMSlot, 'provider' | 'model'>): boolean => slot.provider === 'anthropic'
  || /claude|\b(?:opus|sonnet|haiku|fable)\b/iu.test(slot.model.slice(slot.model.lastIndexOf('/') + 1));

const promptVariantFor = (input: Readonly<Record<string, unknown>>, thinking: boolean | undefined, slot: LLMSlot): LLMPromptVariant =>
  thinking === false && input[PROMPT_VARIANT_KEYS.thinking_off] !== undefined ? 'thinking_off'
    : input[PROMPT_VARIANT_KEYS.claude] !== undefined && isClaude(slot) ? 'claude' : 'base';

/** Shared prompt and options builder used by both execution and review. */
export const buildLLMCompletionRequest = (manifest: IngredientManifest,
  prepared: ReturnType<typeof prepareLLMInput>, match: Match, timeout_ms?: number, today?: string,
): { contracted: boolean; messages: LLMMessage[]; options: LLMCompletionOptions } => {
  const { input, contentParts, batchMode, batchElementMedia } = prepared;
  const thinking = resolveThinking(match.resolved_hint, match.slot);
  const reasoningBudget = input['llm.reasoning_token_budget'];
  if (reasoningBudget !== undefined && (!Number.isSafeInteger(reasoningBudget) || Number(reasoningBudget) <= 0)) {
    throw new LLMError('AI_OUTPUT_INVALID', 'llm.reasoning_token_budget must be a positive safe integer');
  }
  for (const key of Object.values(PROMPT_VARIANT_KEYS)) {
    if (input[key] !== undefined && typeof input[key] !== 'string') throw new LLMError('AI_OUTPUT_INVALID', `${key} must be a string`);
  }
  // Select after routing, including pool/slot fallback. Protocol retries reuse
  // this prompt even if a provider does not support its native thinking switch.
  const variant = promptVariantFor(input, thinking, match.slot);
  const promptInput = variant === 'base' ? input : { ...input, 'llm.system_prompt': input[PROMPT_VARIANT_KEYS[variant]] };

  const contracted = isContractedSlug(manifest.slug);
  const schema = input['llm.output_schema'];
  if (schema !== undefined && (contracted || batchMode || input['llm.output_format'] !== 'json'
    || schema === null || typeof schema !== 'object' || Array.isArray(schema)
    || (schema as Record<string, unknown>).type !== 'object' || JSON.stringify(schema).length > 100_000)) {
    throw new LLMError('AI_OUTPUT_INVALID', 'llm.output_schema requires an uncontracted JSON object call and a bounded object schema');
  }
  const messages: LLMMessage[] = tellTheDay(tellOfStandIns(contracted
    ? buildContractedPrompt(manifest.slug, input)
    : buildUncontractedPrompt(promptInput), prepared.shows), today);
  if (schema !== undefined && !messages.some(message => /json/iu.test(message.content))) {
    // JSON-object fallback has the same provider requirement as native object
    // mode. Add the protocol instruction before multimodal content is attached.
    messages.unshift({ role: 'system', content: 'Return one complete JSON object in the requested shape.' });
  }

  // D-172 P5 — fold the single-mode multimodal parts onto the user turn
  // (the prompt builder produced the instruction text; the media rides
  // alongside it). No-op in batch mode (top-level parts are rejected above).
  attachContentParts(messages, contentParts);
  // D-172 follow-on — fold per-element batch media onto the user turn, each
  // block labeled by its record id so the model returns per-element results
  // keyed to `llm.id_field`. Reads ids from the aliased + media-stripped
  // `llm.data` so a PII-tagged id_field's marker matches the prompt's
  // records (and restores with the result).
  if (batchMode && batchElementMedia.length > 0) {
    attachBatchElementMedia(
      messages,
      input['llm.data'] as readonly unknown[],
      input['llm.id_field'] as string,
      batchElementMedia,
    );
  }

  // Native JSON mode — every contracted ai-* function returns JSON, and an
  // uncontracted call opts in via `llm.output_format:'json'`. Only sent when
  // the resolved slot DECLARES `supports_json` (so it never reaches a
  // text-only slot); a slot whose endpoint rejects the param
  // despite the declaration degrades via completeWithJsonFallback below.
  const wantsJson =
    contracted || input['llm.output_format'] === 'json';
  const options: LLMCompletionOptions = {
    model: match.slot.model,
    // 2026-12-19 — with room to think for an endpoint seen thinking (`outputAllowance`).
    max_tokens: outputAllowance(match.resolved_hint, match.slot),
    // D-344 — the owner's setting for the model, else reasoning for the `thinking` tier, else none.
    ...(thinking !== undefined ? { thinking } : {}),
    ...(reasoningBudget !== undefined ? { reasoning_token_budget: reasoningBudget as number } : {}),
    search: wantsWebSearch(manifest, input) && match.slot.supports_search === true,
    timeout_ms: resolveLLMTimeoutMs(timeout_ms),
    json: wantsJson && match.slot.supports_json === true,
    ...(schema !== undefined && match.slot.supports_json === true
      ? { json_schema: schema as Record<string, unknown> } : {}),
    // A batch contract answers with a JSON ARRAY — see `json_shape`.
    ...(batchMode ? { json_shape: 'array' as const } : {}),
  };

  return { contracted, messages, options };
};

export const describeLLMMatch = (manifest: IngredientManifest, input: Record<string, unknown>,
  deps: Pick<LLMExecutorDeps, 'config' | 'matchContext' | 'strategy'>) => {
  const requires = deriveRequires(manifest, input);
  const ctx = deps.matchContext?.(manifest, input) ?? null;
  const stepForceLayer = input['llm.force_layer'] as ForceLayer | undefined;
  const forceLayer: ForceLayer = stepForceLayer ?? ctx?.forceLayer ?? 'any';
  // D-191 Phase 6 — exact-slot pin: a step-level `llm.pin_slot` (set by a manual
  // chat pick) wins, else the match-context hook's pin. A malformed value falls
  // through to undefined (normal routing) rather than pinning to a bad slot.
  const stepPinSlot = input['llm.pin_slot'];
  const pinSlot: PinnedSlot | undefined =
    stepPinSlot === 'slot_1' || stepPinSlot === 'slot_2'
      ? stepPinSlot
      : ctx?.pinSlot;
  const allowUpgrade = ctx?.allowUpgrade ?? deps.config.allow_upgrade_default ?? false;
  const strategy: CoordinationStrategy = deps.strategy
    ?? deps.config.free_pool_strategy
    ?? 'round_robin';
  const prefer = ctx?.prefer;

  return { requires, forceLayer, pinSlot, allowUpgrade, strategy, ...(prefer !== undefined ? { prefer } : {}) };
};

export const executeLLM = async (
  manifest: IngredientManifest,
  input: Record<string, unknown>,
  deps: LLMExecutorDeps,
): Promise<unknown> => {
  const prepared = prepareLLMInput(manifest, input, deps.piiKnownValues, deps.piiShield, deps.ownerClock);
  if (prepared.empty) return [];
  input = prepared.input;
  const { batchMode, requireModalities, rows, finishPii } = prepared;

  const { requires, forceLayer, pinSlot, allowUpgrade, strategy, prefer } = describeLLMMatch(manifest, input, deps);

  const availabilityDeps = {
    config: deps.config,
    quota: deps.quota,
    tabProbe: deps.tabProbe,
    budgetStatus: deps.budgetStatus,
    webChatSupported: deps.webChatSupported,
  };
  const availability = deps.preBuiltAvailability ?? await buildAvailability(availabilityDeps);
  const matchRequest = {
    requires, allowUpgrade, forceLayer,
    ...(pinSlot ? { pinSlot } : {}),
    ...(prefer ? { prefer } : {}),
    ...(requireModalities ? { requireModalities } : {}),
  };
  const withRetryTime = (failure: LLMError): LLMError => {
    // A caller-owned snapshot may impose availability policy we cannot refresh.
    if (deps.preBuiltAvailability) return failure;
    try {
      // Read-only: no adapter, request registration, match event, cursor write
      // or injected RNG consumption. A ready source means no wait is required.
      matchLLM(matchRequest, { config: deps.config, availability: describeLLMAvailability(availabilityDeps),
        quota: deps.quota, strategy, rng: () => 0 });
    } catch (error) {
      if (error instanceof LLMError && isLlmRetryTime(error.details?.retry_at)) {
        return new LLMError(failure.code, failure.message,
          { ...(failure.details ?? {}), retry_at: error.details.retry_at }, failure.retryable);
      }
    }
    return failure;
  };

  const rejectSet = new Set<string>();
  const MAX_WALKS = 3;
  let lastError: LLMError | null = null;

  for (let walk = 0; walk < MAX_WALKS; walk++) {
    let match: Match;
    try {
      match = matchLLM(
        matchRequest,
        { config: deps.config, availability, quota: deps.quota, strategy, rejectSet, rng: deps.rng },
      );
    } catch (e) {
      // D-172 P5 / N.8 / Q4 — a media turn that finds no modality-capable
      // source surfaces the WARN (typed error), never a silent drop / reroute.
      // Only convert on the FIRST walk (empty rejectSet) — a later-walk
      // no-match means the capable model(s) were rate-limited/exhausted by the
      // cascade, which is the truer AI_LLM_UNAVAILABLE story.
      if (
        requireModalities
        && rejectSet.size === 0
        && e instanceof LLMError
        && e.code === 'AI_LLM_UNAVAILABLE'
        // A capable source in cooldown is temporarily blocked, not missing
        // the modality. Preserve the matcher's recovery information.
        && !(Array.isArray(e.details?.cooldown_sources) && e.details.cooldown_sources.length > 0)
      ) {
        throw new LLMError(
          'AI_MODALITY_UNSUPPORTED',
          modalityWarnMessage(requireModalities),
          { slug: manifest.slug, requireModalities },
          false,
        );
      }
      // F7a (s13 spot-run) — a no-match on a LATER walk (rejectSet non-empty)
      // means the cascade exhausted because the candidate source(s) FAILED
      // mid-call. The bare "No LLM source matches requirements (speed: quality)"
      // HIDES that — the user saw it for a transient provider 500 and read it
      // as a config problem. Lead with the real provider failure (`lastError`,
      // preserving its code so 429/retry_after detail survives) and append the
      // no-fallback context. Terminal: the cascade is done. (`rejectSet.size`
      // is 0 only on the first walk, where `e` is the genuine no-config story
      // and there is no provider error to surface — fall through.)
      if (rejectSet.size > 0 && lastError) {
        const noMatch = e instanceof Error ? e.message : String(e);
        throw withRetryTime(new LLMError(
          lastError.code,
          `${lastError.message} — and no fallback LLM source matched after the failed source was excluded (${noMatch})`,
          { ...(lastError.details ?? {}), fallback_unavailable: noMatch, exhausted_sources: rejectSet.size },
          false,
        ));
      }
      throw e;
    }

    deps.onMatchResolved?.({
      type: 'llm_match_resolved',
      snapshot: availability,
      // F7b (s13 spot-run) — the match event is a "why this LLM?" debug
      // surface a consumer may log; `winner.slot.api_key` (and a pool entry's
      // key) must never ride it. Redact at the EMIT boundary so the live
      // `match` used for the call below keeps its real key. The `snapshot`
      // is already secret-free (`free_pool` carries only `{ id, status }`).
      winner: redactMatchSecrets(match),
      reject_set: Array.from(rejectSet),
      allow_downgrade: requires.allow_downgrade === true,
      allow_upgrade: allowUpgrade,
      force_layer: forceLayer,
      ...(pinSlot ? { pin_slot: pinSlot } : {}),
    });

    try {
      const adapter = deps.adapters(match.adapterKey);
      if (deps.signal?.aborted === true) throw new LLMError('AI_TIMEOUT', 'LLM call was cancelled');
      const { contracted, messages, options } = buildLLMCompletionRequest(manifest, prepared, match, deps.timeout_ms, deps.ownerClock?.day);
      if (deps.signal !== undefined) options.signal = deps.signal;
      if (deps.dispatcher !== undefined) options.dispatcher = deps.dispatcher;

      // A refusal at dispatch admission spends no source allowance. Keep the
      // existing reservation point for callers without a dispatch hook.
      let registered = deps.beforeDispatch === undefined;
      if (registered) deps.quota.registerRequest(matchSourceId(match));
      let reachedProvider = false;
      const guarded: LLMAdapter = { ...adapter,
        complete: async (slot, requestMessages, requestOptions) => {
          reachedProvider = false;
          if (deps.beforeComplete) {
            await deps.beforeComplete({ match: { ...match, slot }, messages: requestMessages, options: requestOptions, today: deps.ownerClock?.day });
          }
          // ⛔ No await from here to the provider call: the host's last checks run in `beforeDispatch`.
          deps.beforeDispatch?.();
          if (!registered) {
            deps.quota.registerRequest(matchSourceId(match));
            registered = true;
          }
          reachedProvider = true;
          return adapter.complete(slot, requestMessages, requestOptions);
        },
      };
      /** Count a call's tokens against the owner's day and its source's daily budget. */
      const meter = (usage: TokenUsage): void => {
        const attribution = attributionFor(match);
        deps.onTokenUsage?.({
          ...usage,
          attribution,
          // Back-compat: populate slot_key when the match was a slot.
          slot_key: attribution.kind === 'slot' ? attribution.slot_key : undefined,
        });
        // Recorded under the slot key or the pool entry's id, so per-source daily budgets
        // (D-079/D-094) read it through `quota.tokensToday` in `buildAvailability`.
        deps.quota.recordUsage(matchSourceId(match), usage.total_tokens);
      };
      /** Keep how this source's call ended, for Settings to show beside it (`SourceCallOutcome`).
       *  Not for a call that never reached the provider, nor one its caller cancelled. */
      const noteCall = (result: SourceCallResult, answered?: string): void => {
        if (!reachedProvider || deps.signal?.aborted === true) return;
        deps.quota.recordCallOutcome?.(matchSourceId(match), {
          at: Date.now(),
          model: options.model,
          result,
          ...(answered !== undefined && answeredByAnotherModel(options.model, answered) ? { answered_by: answered } : {}),
        });
      };
      let result: LLMCompletionResult;
      try {
        result = await completeWithFallbacks(guarded, match.slot, messages, options, computeMaxTokens(match.resolved_hint, match.slot));
      } catch (e) {
        // ⚠ A reply that stopped at its limit before any answer was still generated, and billed, as
        // an answer is: counted like one. Before (2026-11-16), it counted nowhere.
        if (stoppedAtOutputLimit(e) && e.details?.usage !== undefined) meter(e.details.usage as TokenUsage);
        noteCall(failedCallResult(e));
        throw e;
      }
      noteCall('answered', result.usage.answered_model);
      const raw = result.text;
      deps.onFinishReason?.(result.finish_reason);
      if (deps.onOutputDiagnostics) {
        try {
          const diagnostic = { ...inspectLLMOutput(raw, result.finish_reason),
            thinking_requested: options.thinking === false ? 'off' as const : options.thinking === true ? 'on' as const : 'default' as const,
            prompt_variant: promptVariantFor(input, options.thinking, match.slot),
            output_tokens: result.usage.output_tokens };
          void Promise.resolve(deps.onOutputDiagnostics(diagnostic)).catch(() => undefined);
        } catch { /* Diagnostics cannot fail an otherwise usable completion. */ }
      }

      meter(result.usage);
      // Advance the round-robin cursor after a successful call. Cursor
      // keying mirrors the match-time group key so subsequent calls rotate
      // through tied candidates. `free:<tier>` covers pool API wins; `byok:<tier>` covers slot wins.
      const cursorKey = match.source.kind === 'slot'
        ? `byok:${match.resolved_hint}`
        : `free:${match.resolved_hint}`;
      deps.quota.advanceCursor(cursorKey);

      // Provider adapters normalize explicit safety/refusal stops to
      // `content_filter`. Account for the completed call above, then surface a
      // stable typed refusal before contracted parsing can mislabel an absent
      // response body as malformed output. This is terminal for this call and
      // deliberately does not cascade to another provider: silently shopping a
      // refused request across models would weaken the provider's safety stop.
      if (result.finish_reason === 'content_filter') {
        throw new LLMError(
          'AI_MODEL_REFUSED',
          `${manifest.slug} was refused by the selected model`,
          { slug: manifest.slug, finish_reason: result.finish_reason },
        );
      }

      if (contracted) {
        if (batchMode) {
          // D-162 A.4 — batch result: parse the JSON array + carry-through
          // merge against `llm.data`. A null is mapped to the same terminal
          // AI_OUTPUT_INVALID path single mode uses (N.6); the retry model
          // is unchanged.
          const merged = mergeBatchResult(manifest.slug, input, raw, rows, finishPii);
          if (merged) return merged;
          throw new LLMError(
            'AI_OUTPUT_INVALID',
            `${manifest.slug} batch output validation failed — provider returned an invalid or incomplete JSON array for the contracted schema`,
            { slug: manifest.slug, sample: raw.slice(0, 200) },
          );
        }
        const parsed = parseContractedOutput(manifest.slug, raw);
        if (parsed) return finishPii(parsed);
        throw new LLMError(
          'AI_OUTPUT_INVALID',
          `${manifest.slug} output validation failed — provider returned invalid JSON for the contracted schema`,
          { slug: manifest.slug, sample: raw.slice(0, 200) },
        );
      }

      if (input['llm.output_format'] === 'json') {
        try {
          return finishPii(JSON.parse(raw));
        } catch {
          // Provider ignored the JSON-only instruction and wrapped the JSON in
          // a markdown ```json fence (or added surrounding prose) — common with
          // reasoning/coding models (e.g. DashScope's qwen3.7). Reuse the
          // contracted path's fence-tolerant extraction before giving up. Try a
          // top-level ARRAY first (a model that emits a bare list of tool calls
          // — `coerceAIOutput` wraps it downstream): `parseJSONArray` is strict
          // (it returns null for an object, whose `{` precedes any `[`), so an
          // object never matches it; without this order the object scanner would
          // greedily grab a fenced array's first element. Then fall to an object
          // (the chat AIOutput + ai-prompt json common case).
          const arr = parseJSONArray(raw);
          if (arr) return finishPii(arr);
          const obj = parseJSONObject(raw);
          if (obj) return finishPii(joinAnswerParts(raw, obj));
          return finishPii(raw);
        }
      }
      return finishPii(raw);
    } catch (e) {
      // D-343 — cancelled by its caller: no other provider, and no source marked as limited.
      if (deps.signal?.aborted === true) throw e;
      if (e instanceof LLMError && e.retryable) {
        const sourceId = matchSourceId(match);
        rejectSet.add(sourceId);
        // Persist the cooldown beyond this call so subsequent LLM calls
        // also skip the rate-limited source until Retry-After expires
        // (or the default 60s, matching the RPM window). Without this,
        // call N+1 would happily try the just-429'd source again and
        // burn a round-trip to learn it's still rate-limited.
        const retryAfterMs = typeof e.details?.retry_after_ms === 'number'
          ? e.details.retry_after_ms
          : undefined;
        deps.quota.markRateLimited(sourceId, retryAfterMs);
        lastError = e;
        continue;
      }
      throw withUnavailableModel(e, match);
    }
  }

  throw withRetryTime(lastError ?? new LLMError(
    'AI_LLM_UNAVAILABLE',
    `Cascade exhausted after ${MAX_WALKS} walks`,
    { walks: MAX_WALKS },
  ));
};

/** F7b (s13 spot-run) — strip BYOK + free-pool secrets from a `Match` before
 *  it rides the `onMatchResolved` debug event. The live match the executor
 *  fires the call with is untouched; only this emit-boundary copy is
 *  redacted, so a consumer that logs / renders the "why this LLM?" payload
 *  can never surface the key. Two key-bearing fields: `slot.api_key`
 *  (always) and, for a pool win, `source.entry.api_key`. Shallow clones —
 *  the rest of the Match is shared by reference (read-only at the consumer). */
const REDACTED_KEY = '[redacted]';
const redactMatchSecrets = (match: Match): Match => {
  const slot = match.slot.api_key
    ? { ...match.slot, api_key: REDACTED_KEY }
    : match.slot;
  const source =
    match.source.kind === 'pool' && match.source.entry.api_key
      ? { ...match.source, entry: { ...match.source.entry, api_key: REDACTED_KEY } }
      : match.source;
  return { ...match, slot, source };
};

/** D-162 A.4 — the batch carry-through merge. Parses the model's JSON-array
 *  response (`parseContractedBatch`), then walks `llm.data` in input order
 *  (I-7 — the model's response order is untrusted), looks each input
 *  element's result fields up by its `id_field` value, and emits
 *  `{ …element, …result fields }`. Result fields win on a name collision
 *  (N.4); `id_field` itself is carried from the input element (N.2 forbids
 *  it from naming a result field).
 *
 *  `rows` are the elements as the step gave them, `input['llm.data']` as the
 *  model read them: only the model's fields have stand-ins to put back
 *  (`finishPii`), so a row comes out exactly as it went in.
 *
 *  Returns null — the caller maps it to `AI_OUTPUT_INVALID` — on any N.6
 *  failure: a parser-side reject (`parseContractedBatch` — bad array, bad
 *  entry, duplicate id), a model entry missing for an input id, or a model
 *  id absent from `llm.data`.
 *
 *  Called only on the `batchMode` path, so `llm.id_field` is a non-empty
 *  string and `llm.data` an array of objects (the N.2 prompt-build checks
 *  already passed) — the casts are sound. */
const mergeBatchResult = (
  slug: string,
  input: Record<string, unknown>,
  raw: string,
  rows: readonly unknown[],
  finishPii: <T>(result: T) => T,
): AIBatchEntry[] | null => {
  const idField = input['llm.id_field'] as string;
  const data = input['llm.data'] as Record<string, unknown>[];
  const byId = parseContractedBatch(slug, raw, idField);
  if (!byId) return null;
  const merged: AIBatchEntry[] = [];
  for (const [i, element] of data.entries()) {
    const resultFields = byId.get(element[idField]);
    if (resultFields === undefined) return null; // N.6 — no model entry for this input id
    merged.push({ ...(rows[i] as Record<string, unknown>), ...finishPii(resultFields) });
  }
  // N.6 — a model id absent from `llm.data`. Input ids are unique (N.2,
  // enforced at prompt-build); once every input element has resolved above,
  // a larger map means the model returned extra entries.
  if (byId.size !== data.length) return null;
  return merged;
};

/** D-136 P3 — pre-call probe. Runs `executeLLM`'s match-resolution
 *  pipeline and returns the would-be `'<provider>:<model>'` identity
 *  WITHOUT firing the underlying adapter call. Producer wrappers that
 *  fold the resolved model id into their dedup key (`runAIProducer`)
 *  call this BEFORE the dedup probe so cross-pool changes
 *  (free-pool ↔ BYOK) invalidate cached rows authored by a different
 *  model — without it, the dedup probe matches on the static
 *  producer-version hash composed with `model_id: ''` and reuses
 *  cross-model rows.
 *
 *  Returns the empty string when no match resolves (e.g. no AI path
 *  configured at all). Callers fall back to the static hash and let
 *  the actual `executeLLM` call throw `AI_LLM_UNAVAILABLE` — the
 *  probe is best-effort, not a hard guarantee.
 *
 *  No round-robin cursor advancement, no rate-limit accounting, no
 *  reject-set side effects. The probe re-runs cleanly; the actual
 *  `executeLLM` call does its own match resolution and may pick a
 *  different candidate when availability shifts between probe and
 *  call (rare; producers handle by writing the actual resolved
 *  model_id on the row). */
export const resolveLLMModelId = async (
  manifest: IngredientManifest,
  input: Record<string, unknown>,
  deps: Pick<
    LLMExecutorDeps,
    | 'config'
    | 'quota'
    | 'tabProbe'
    | 'webChatSupported'
    | 'preBuiltAvailability'
    | 'budgetStatus'
    | 'strategy'
    | 'rng'
    | 'matchContext'
  >,
): Promise<string> => {
  try {
    const requires = deriveRequires(manifest, input);
    const ctx = deps.matchContext?.(manifest, input) ?? null;
    const stepForceLayer = input['llm.force_layer'] as ForceLayer | undefined;
    const forceLayer: ForceLayer = stepForceLayer ?? ctx?.forceLayer ?? 'any';
    // D-191 Phase 6 — mirror the real call's exact-slot pin so the probe routes
    // to the SAME pinned slot (else the dedup key would never match).
    const stepPinSlot = input['llm.pin_slot'];
    const pinSlot: PinnedSlot | undefined =
      stepPinSlot === 'slot_1' || stepPinSlot === 'slot_2'
        ? stepPinSlot
        : ctx?.pinSlot;
    const allowUpgrade = ctx?.allowUpgrade ?? deps.config.allow_upgrade_default ?? false;
    const strategy: CoordinationStrategy = deps.strategy
      ?? deps.config.free_pool_strategy
      ?? 'round_robin';

    const availability = deps.preBuiltAvailability ?? await buildAvailability({
      config: deps.config,
      quota: deps.quota,
      tabProbe: deps.tabProbe,
      budgetStatus: deps.budgetStatus,
      webChatSupported: deps.webChatSupported,
    });

    // D-172 — mirror the real call's modality demand (top-level or per-element
    // batch media) so the probe routes to the SAME model. Without it a media
    // call would probe a text-only model while the real call routes to a
    // vision/audio one, and the producer dedup key would never match (avoidable
    // LLM calls every run). A malformed media declaration throws here → the
    // outer catch returns '' (best-effort; the real call re-derives + throws).
    const requireModalities = requireModalitiesFromParts(gatherMediaParts(manifest.slug, input));

    const match = matchLLM(
      {
        requires, allowUpgrade, forceLayer,
        ...(pinSlot ? { pinSlot } : {}),
        // D-344 slice C — the same preference the real call has.
        ...(ctx?.prefer ? { prefer: ctx.prefer } : {}),
        ...(requireModalities ? { requireModalities } : {}),
      },
      {
        config: deps.config,
        availability,
        quota: deps.quota,
        strategy,
        rejectSet: new Set<string>(),
        rng: deps.rng,
      },
    );
    return `${match.slot.provider}:${match.slot.model}`;
  } catch {
    return '';
  }
};

/** Identifier used for reject-set membership and quota attribution. Slots use
 *  the slot key; pool entries use their id. */
const matchSourceId = (match: Match): string => {
  switch (match.source.kind) {
    case 'slot': return match.source.slot_key;
    case 'pool': return match.source.entry.id;
  }
};

const attributionFor = (match: Match): TokenUsageAttribution => {
  switch (match.source.kind) {
    case 'slot': return { kind: 'slot', slot_key: match.source.slot_key };
    case 'pool': return { kind: 'pool', entry_id: match.source.entry.id };
  }
};

/** A model its provider does not have: the failure says which, and where the owner set it
 *  (`UnavailableModel`), since nothing above this call knows which source was tried. Not retried
 *  elsewhere: the owner chose this model, and another one answering in its place would hide that
 *  their choice no longer works. */
const withUnavailableModel = (e: unknown, match: Match): unknown => {
  if (!(e instanceof LLMError) || !isModelMissingRejection(e)) return e;
  let host: string | undefined;
  try {
    if (match.slot.base_url) host = new URL(match.slot.base_url).hostname;
  } catch { /* an address that does not parse has no host to show */ }
  const model_unavailable: UnavailableModel = {
    model: match.slot.model,
    provider: match.slot.provider,
    ...(match.slot.provider_name ? { provider_name: match.slot.provider_name } : {}),
    ...(host ? { host } : {}),
    source: attributionFor(match),
  };
  return new LLMError(e.code, e.message, { ...e.details, model_unavailable }, e.retryable);
};

/** Pull ingredient requirements from the manifest or derive from legacy keys.
 *
 *  Legacy derivation: contracted ingredients (`ai-classify` / `ai-score` /
 *  `ai-extract` / `ai-sentiment` / `ai-compare`) need structured output, so
 *  `output_format: 'json'` is implied. For legacy ingredients the derived
 *  requirements include `allow_downgrade: true` — this preserves the silent
 *  slot-fallback behavior of the original resolveSlot (e.g. a quality-hint
 *  call on a user with only slot_1 used slot_1 silently). New ingredients
 *  should set `allow_downgrade` explicitly in `llm.requires`. */
export const deriveRequires = (
  manifest: IngredientManifest,
  input: Record<string, unknown>,
): LLMRequirements => {
  const fromManifest = manifest.input?.['llm.requires'];
  if (isLLMRequirements(fromManifest)) {
    // Input-level allow_downgrade override, if present
    const inputAd = input['llm.allow_downgrade'];
    if (typeof inputAd === 'boolean') {
      return { ...fromManifest, allow_downgrade: inputAd };
    }
    return fromManifest;
  }

  const speed = resolveHint(input, manifest);
  const outputFormat = resolveOutputFormat(manifest.slug, input);
  const needsSearch = wantsWebSearch(manifest, input);
  const inputAd = input['llm.allow_downgrade'];
  const allowDowngrade = typeof inputAd === 'boolean' ? inputAd : true; // legacy default
  return {
    speed,
    output_format: outputFormat,
    needs_search: needsSearch,
    allow_downgrade: allowDowngrade,
  };
};

const isLLMRequirements = (v: unknown): v is LLMRequirements => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return isModelHint(r.speed);
};

const resolveOutputFormat = (
  slug: string,
  input: Record<string, unknown>,
): 'text' | 'json' => {
  if (isContractedSlug(slug)) return 'json';
  const fromInput = input['llm.output_format'];
  if (fromInput === 'json' || fromInput === 'text') return fromInput;
  return 'text';
};

const resolveHint = (
  input: Record<string, unknown>,
  manifest: IngredientManifest,
): ModelHint => {
  const fromInput = input['llm.model_hint'];
  if (isModelHint(fromInput)) return fromInput;
  const fromManifest = manifest.input?.['llm.model_hint'];
  if (isModelHint(fromManifest)) return fromManifest;
  return 'quality';
};

const isModelHint = (v: unknown): v is ModelHint =>
  v === 'fast' || v === 'quality' || v === 'thinking';

/** D-172 P5 — the N.8 warn message naming the unsupported modalities.
 *
 *  ⛔ A PICTURE NAMES THE WAY OUT, BECAUSE THE PRODUCT HAS ONE. Picture input
 *  is proven by Test connection (`endpoint-capabilities` § Picture input), and
 *  until that existed "choose a model that supports it" sent the owner — and a
 *  chat model relaying the failure — looking for a setting no screen had. Audio
 *  and documents still have no such check, so they keep the plain sentence. */
export const modalityWarnMessage = (req: Modalities): string => {
  const kinds = (['image', 'audio', 'document'] as const).filter((k) => req[k]).join('/');
  if (req.image === true && req.audio !== true && req.document !== true) {
    return 'None of your AI models has shown it can see pictures. '
      + 'In Settings → AI / Models, press Test connection on a model that can: '
      + 'Recued shows it a test picture and remembers that it can see.';
  }
  return `The configured LLM does not support ${kinds} input. `
    + 'Choose a model that supports it, or remove the file.';
};

/** D-172 P5 — validate + parse the top-level `llm.content_parts` into a typed
 *  `ContentPart[]`. Absent → []. Throws `AI_OUTPUT_INVALID` on a malformed
 *  declaration (fail closed; never silently drop media — I-6). */
const parseInputContentParts = (input: Record<string, unknown>): ContentPart[] => {
  const raw = input['llm.content_parts'];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new LLMError('AI_OUTPUT_INVALID', 'llm.content_parts must be an array of content parts');
  }
  return raw.map((p, i) => validateContentPart(p, `llm.content_parts[${i}]`));
};

/** D-172 P5 — validate one provider-neutral content part. `where` names the
 *  declaration site (`llm.content_parts[i]` for single mode,
 *  `llm.data[i].content_parts[j]` for per-element batch media) so the
 *  fail-closed error points at the exact bad part. */
const validateContentPart = (p: unknown, where: string): ContentPart => {
  if (!p || typeof p !== 'object') {
    throw new LLMError('AI_OUTPUT_INVALID', `${where} must be an object`);
  }
  const part = p as Record<string, unknown>;
  if (part.type === 'text') {
    if (typeof part.text !== 'string') {
      throw new LLMError('AI_OUTPUT_INVALID', `${where}.text must be a string`);
    }
    return { type: 'text', text: part.text };
  }
  if (part.type === 'image' || part.type === 'audio' || part.type === 'document') {
    const src = part.source as Record<string, unknown> | undefined;
    if (
      !src
      || (src.kind !== 'base64' && src.kind !== 'url')
      || typeof src.media_type !== 'string'
      || typeof src.data !== 'string'
    ) {
      throw new LLMError(
        'AI_OUTPUT_INVALID',
        `${where} requires source { kind: 'base64'|'url', media_type, data }`,
      );
    }
    return { type: part.type, source: { kind: src.kind, media_type: src.media_type, data: src.data } };
  }
  throw new LLMError('AI_OUTPUT_INVALID', `${where} has an unknown type`);
};

/** D-172 follow-on — the reserved per-element media key. Each `llm.data[i]` of
 *  a contracted ai-* batch MAY carry its own media on this field; the executor
 *  strips it from the element (so it never reaches the JSON text, the PII alias
 *  pass, or the carry-through merge) and interleaves it into the batched user
 *  turn labeled by id. The producer / server-executor that resolves a
 *  per-element `file_ref` into ContentParts writes THIS key (a SEPARATE backend
 *  follow-on); exported so that wiring names one constant rather than a string
 *  literal. A real data field of the same name is treated as media and must be
 *  a valid MEDIA `ContentPart[]` — image/audio/document only, no `text` parts
 *  (those would bypass PII aliasing; see `parseElementContentParts`) — so a
 *  recipe author must rename a colliding field. */
export const BATCH_ELEMENT_MEDIA_KEY = 'content_parts';

/** D-172 follow-on — one batch element's resolved media, paired with its index
 *  into the (order-preserved) `llm.data` array. */
interface BatchElementMedia {
  index: number;
  parts: ContentPart[];
}

/** D-172 follow-on — pull the reserved per-element media key off every batch
 *  element. Returns the media (by index, in `llm.data` input order) + a cleaned
 *  `llm.data` with the key removed from each element + whether anything was
 *  removed (skip the swap when not). Fails closed (`AI_OUTPUT_INVALID`) on a
 *  present-but-malformed declaration (I-6 — never silently drop media).
 *
 *  Non-object / id-less elements are passed through untouched: the N.2
 *  `assertBatchInput` check at prompt-build is the single owner of those
 *  rejects, so this never duplicates (or diverges from) its error. */
const extractBatchElementMedia = (
  data: readonly unknown[],
): { media: BatchElementMedia[]; cleanedData: unknown[]; changed: boolean } => {
  const media: BatchElementMedia[] = [];
  const cleanedData: unknown[] = [];
  let changed = false;
  for (let i = 0; i < data.length; i++) {
    const element = data[i];
    if (element === null || typeof element !== 'object' || Array.isArray(element)) {
      cleanedData.push(element); // N.2 assertBatchInput rejects this at prompt-build
      continue;
    }
    const record = element as Record<string, unknown>;
    if (!(BATCH_ELEMENT_MEDIA_KEY in record)) {
      cleanedData.push(record);
      continue;
    }
    const parts = parseElementContentParts(record[BATCH_ELEMENT_MEDIA_KEY], i);
    const { [BATCH_ELEMENT_MEDIA_KEY]: _omit, ...rest } = record;
    cleanedData.push(rest);
    changed = true;
    if (parts.length > 0) media.push({ index: i, parts });
  }
  return { media, cleanedData, changed };
};

/** D-172 follow-on — validate one element's reserved media field into a typed
 *  `ContentPart[]`. Absent/null → []. Reuses the single-mode `validateContentPart`
 *  per part so the shape validation is identical; throws `AI_OUTPUT_INVALID` on a
 *  malformed declaration (fail closed — I-6).
 *
 *  Per-element media is MEDIA ONLY — `text` parts are rejected. A text part is
 *  provider-visible text; if it were allowed it would egress UNALIASED (the key
 *  is stripped before the PII alias pass — D5 keeps media BYTES out of aliasing),
 *  silently bypassing `llm.pii_fields` for that text. Per-record text belongs in
 *  the element's own fields, which ride the JSON `Records:` block and alias
 *  normally. Rejecting text here keeps the alias→restore round-trip airtight. */
const parseElementContentParts = (raw: unknown, elementIndex: number): ContentPart[] => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new LLMError(
      'AI_OUTPUT_INVALID',
      `llm.data[${elementIndex}].${BATCH_ELEMENT_MEDIA_KEY} must be an array of content parts`,
      { index: elementIndex },
    );
  }
  return raw.map((p, j) => {
    const where = `llm.data[${elementIndex}].${BATCH_ELEMENT_MEDIA_KEY}[${j}]`;
    const part = validateContentPart(p, where);
    if (part.type === 'text') {
      throw new LLMError(
        'AI_OUTPUT_INVALID',
        `${where} must be media (image/audio/document) — put per-record text in the record's own fields so llm.pii_fields can alias it`,
        { index: elementIndex },
      );
    }
    return part;
  });
};

/** D-172 — gather the media `ContentPart`s a call carries for modality routing:
 *  the top-level `llm.content_parts` (single mode) or the UNION across every
 *  element's reserved `content_parts` (batch mode). Shared by `executeLLM` and
 *  the `resolveLLMModelId` dedup probe so both route to the same model for a
 *  media call (otherwise the probe — which would otherwise ignore media — could
 *  resolve a text-only model while the real call routes to a vision/audio one,
 *  and the producer dedup key would never match). Throws on a malformed
 *  declaration (I-6); the best-effort probe wraps the call in its try/catch.
 *  Does NOT mutate input — `executeLLM` strips the key separately. */
const gatherMediaParts = (
  slug: string,
  input: Record<string, unknown>,
): ContentPart[] => {
  const batch = isBatchCapableAISlug(slug) && isAIBatchMode(input);
  if (!batch) return parseInputContentParts(input);
  const data = input['llm.data'] as unknown[];
  const parts: ContentPart[] = [];
  for (let i = 0; i < data.length; i++) {
    const element = data[i];
    if (element === null || typeof element !== 'object' || Array.isArray(element)) continue;
    const record = element as Record<string, unknown>;
    if (!(BATCH_ELEMENT_MEDIA_KEY in record)) continue;
    parts.push(...parseElementContentParts(record[BATCH_ELEMENT_MEDIA_KEY], i));
  }
  return parts;
};

/** D-172 — the modality demand a media part list imposes, or undefined for a
 *  text-only call (incl. an all-text part list — it never raises the warn). The
 *  single derivation both the executor and the dedup probe use so their routing
 *  matches. */
const requireModalitiesFromParts = (parts: readonly ContentPart[]): Modalities | undefined => {
  if (parts.length === 0) return undefined;
  const demand = requiredModalities(parts);
  return hasModalityDemand(demand) ? demand : undefined;
};

/** D-172 follow-on — interleave per-element batch media onto the user turn. The
 *  prompt builder already listed every element's TEXT fields as JSON; this adds
 *  a labeled media block per element that declared media, keyed by its
 *  `idField` value (read from the aliased + cleaned `llm.data` so a PII-tagged
 *  id matches the prompt). Reuses `attachContentParts` to fold onto the last
 *  user message (its existing string content becomes a leading text part). */
const attachBatchElementMedia = (
  messages: LLMMessage[],
  data: readonly unknown[],
  idField: string,
  elementMedia: readonly BatchElementMedia[],
): void => {
  if (elementMedia.length === 0) return;
  const parts: ContentPart[] = [{
    type: 'text',
    text:
      '\n\nAttached media for the records above follows — one labeled block per '
      + `record that has media, keyed by its "${idField}". Apply each record's `
      + "media when producing that record's result.",
  }];
  for (const { index, parts: media } of elementMedia) {
    const id = (data[index] as Record<string, unknown>)[idField];
    parts.push({ type: 'text', text: `\n\nMedia for ${idField}=${JSON.stringify(id)}:` });
    parts.push(...media);
  }
  attachContentParts(messages, parts);
};

/** D-172 P5 — fold media parts onto the last user message. The user
 *  message's existing string `content` becomes a leading text part so the
 *  model sees the instruction text alongside the media; `content` itself is
 *  left intact (additive — non-multimodal consumers still read it). When
 *  there is no user message, one is appended. */
const attachContentParts = (messages: LLMMessage[], parts: ContentPart[]): void => {
  if (parts.length === 0) return;
  let target: LLMMessage | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'user') {
      target = messages[i];
      break;
    }
  }
  if (!target) {
    target = { role: 'user', content: '' };
    messages.push(target);
  }
  // D-164 — when the turn ALREADY carries `content_parts` (e.g. the prompt-cache
  // prefix/suffix split, whose first block holds a `cache_breakpoint`), append
  // the media AFTER those blocks so the breakpoint survives. Otherwise the
  // existing string `content` becomes the leading text part (the D-172 default).
  // Rebuilding from `content` unconditionally would erase a cache split (today a
  // no-op — chat main-turns carry no media — but correct for a future multimodal
  // chat turn).
  const lead: ContentPart[] =
    target.content_parts && target.content_parts.length > 0
      ? [...target.content_parts]
      : target.content
        ? [{ type: 'text', text: target.content }]
        : [];
  target.content_parts = [...lead, ...parts];
};
