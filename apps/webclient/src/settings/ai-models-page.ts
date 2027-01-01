/** D-174 D14 — Settings -> AI / Models consolidated LLM config page.
 *
 * Frontend-only assembly over existing RPCs. The page wires the controls whose
 * server seams already exist and renders honest pending rows for controls whose
 * backend write path is not present in this checkout.
 */

import { AiChangeCancelled, appendScheduleImpact, createAiScheduleReview } from '../connections/ai-schedule-impact.js';
import { onTokenDayEnd, renderTokenUsage } from '../connections/ai-source-usage.js';
import { AI_ACCOUNT_FOCUS, createAiAccountUi, type AiSourceChoice } from '../connections/ai-accounts.js';
import { isFreePoolSource, totalRecord } from '@recued/contracts';
import { AI_MODELS_WORKSPACE_STYLES } from './ai-models-workspace-styles.js';
import { mountRecipeModelComparisonPanel, RECIPE_MODEL_COMPARISON_STYLES, type RecipeModelComparisonPorts } from './recipe-model-comparison-panel.js';
import { renderAiBudgetUsage } from './ai-budget-usage.js';
import type { ServerLlmSourceLastCall, ServerLlmUsageResponse } from '@recued/contracts';
import {
  resolveFreePoolDataUse, freePoolDataUseNotice, suggestFreePoolEntryId,
} from '@recued/contracts';
import {
  CHAT_CATALOG_DELIVERY_MODES,
  CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE,
  isChatCatalogDeliveryMode,
  isChatModelSourceId,
  type ChatCatalogDeliveryMode,
  type ChatModelSourceId,
  type HousekeepingConfigRow,
  type ServerConfigField,
  type ServerConfigValue,
  type ServerLlmCallerSystemPolicy,
  type ServerLlmMessageRole,
  type ServerLlmPrompt,
  type ServerLlmProbeResult,
  type ServerLlmPromptSurface,
} from '@recued/contracts';
import {
  formatClientDateTime,
  timeAgo,
  wireFocusTrap,
  type FocusTrapHandle,
} from '@recued/ui-shared';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import {
  buildChatModelDefaultModel,
  isChatModelDefaultSnapshotCurrent,
  reduceChatDefaultModelPrefChanged,
  type ChatModelDefaultRenderModel,
} from './chat-model-default.js';
import {
  buildChatBehaviourModel,
  type ChatBehaviourRenderModel,
} from './chat-behaviour.js';
import {
  buildChatModelSourceOptions,
} from '../chat/model-routing.js';
import {
  mountLlmResultCacheCard,
  type LlmResultCacheCardMount,
  type LlmResultCacheClearCaller,
  type LlmResultCacheStatsCaller,
} from './llm-result-cache-card-mount.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';
import { isAnyAiSourceConfigured } from './llm-availability.js';

export const AI_MODELS_PAGE_ATTR = 'data-recued-ai-models-page';
export const AI_MODELS_PAGE_STATE_ATTR = 'data-recued-ai-models-page-state';
export const AI_MODELS_CONTROL_ATTR = 'data-recued-ai-models-control';
export const AI_MODELS_PENDING_CONTROL_ATTR =
  'data-recued-ai-models-pending-control';
export const AI_MODELS_FAIL_LOUD_ATTR = 'data-recued-ai-models-fail-loud';
// D-174 R28 — a transient banner for a FAILED write action (save slot,
// add/remove/toggle pool entry, save budget). Distinct from FAIL_LOUD
// (an unmatched stored default) and the load-error list (read failures).
export const AI_MODELS_ACTION_ERROR_ATTR = 'data-recued-ai-models-action-error';
export const AI_MODELS_POOL_REMOVE_ATTR = 'data-recued-ai-models-pool-remove';
export const AI_MODELS_POOL_REMOVE_DIALOG_ATTR =
  'data-recued-ai-models-pool-remove-dialog';
export const AI_MODELS_POOL_REMOVE_CANCEL_ATTR =
  'data-recued-ai-models-pool-remove-cancel';
export const AI_MODELS_POOL_REMOVE_CONFIRM_ATTR =
  'data-recued-ai-models-pool-remove-confirm';
export const AI_MODELS_MODEL_PREF_BUTTON_ATTR =
  'data-recued-ai-models-model-pref';
/** Global chat behaviour — the rolling-brief toggle. SERVER-WIDE, which is
 *  why it lives in its own section rather than beside a slot. (The tool
 *  catalog is per-AI and lives on each slot's card: see `chat-behaviour.ts`.) */
export const AI_MODELS_ROLLING_BRIEF_ATTR =
  'data-recued-ai-models-rolling-brief';
/** D-323 — the owner's switch for chat's install offers (`on` / `off`). */
export const AI_MODELS_INSTALL_OFFERS_ATTR = 'data-recued-ai-models-install-offers';
/** D-174 R28 Slice A — the empty-state "add a source" jump button (Preference
 *  tab with zero configured sources → Providers). */
export const AI_MODELS_MODEL_PREF_EMPTY_JUMP_ATTR =
  'data-recued-ai-models-model-pref-empty-jump';
export const AI_MODELS_SLOT_SAVE_ATTR = 'data-recued-ai-models-slot-save';
export const AI_MODELS_SLOT_CLEAR_ATTR = 'data-recued-ai-models-slot-clear';
export const AI_MODELS_SLOT_CLEAR_DIALOG_ATTR =
  'data-recued-ai-models-slot-clear-dialog';
export const AI_MODELS_SLOT_CLEAR_CANCEL_ATTR =
  'data-recued-ai-models-slot-clear-cancel';
export const AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR =
  'data-recued-ai-models-slot-clear-confirm';
export const AI_MODELS_SLOT_FIELD_ATTR = 'data-recued-ai-models-slot-field';
/** An error under the button that caused it: a slot save (`<slot>:save`) or a
 *  Test that never reached the provider (`<result key>:test`). */
export const AI_MODELS_FORM_ERROR_ATTR = 'data-recued-ai-models-form-error';
/** Test connection — one real request against the slot, reported in the form.
 *  Nothing else in the save path leaves the process, so this is the only place
 *  a wrong key / model / base_url can be caught at the moment it is typed. */
export const AI_MODELS_SLOT_TEST_ATTR = 'data-recued-ai-models-slot-test';
export const AI_MODELS_SLOT_TEST_RESULT_ATTR =
  'data-recued-ai-models-slot-test-result';
/** D-262 § B7 — the transcription probe's heard/expected pair. Named so a test
 *  can assert the transcript REACHES the page: the server has always returned
 *  it and the renderer dropped it, which is invisible to any test that only
 *  checks the verdict. */
export const AI_MODELS_PROBE_TRANSCRIPT_ATTR =
  'data-recued-ai-models-probe-transcript';
/** The picture check's verdict line — `sees` / `blind` / `unknown`. Named for
 *  the same reason as the transcript: a verdict the server returns and the
 *  page drops is invisible to a test that only checks "ok". */
export const AI_MODELS_PROBE_PICTURES_ATTR =
  'data-recued-ai-models-probe-pictures';
export const AI_MODELS_EMBEDDINGS_FIELD_ATTR =
  'data-recued-ai-models-embeddings-field';
/** D-262 § B1 — the transcription slot's fields, plus its language input. */
export const AI_MODELS_TRANSCRIPTION_FIELD_ATTR =
  'data-recued-ai-models-transcription-field';
/** D-262 follow-on — today's spend, rendered beside the cap that governs it. */
export const AI_MODELS_USAGE_ATTR = 'data-recued-ai-models-usage';
/** How a source's last call ended, beside its spend. Value is the source id. */
export const AI_MODELS_LAST_CALL_ATTR = 'data-recued-ai-models-last-call';
/** Per-source model context-window input. Values are `slot_1`, `slot_2`,
 *  `free_pool:new` for the pool form adding an entry, or `free_pool:<id>`
 *  while it edits one. */
export const AI_MODELS_CONTEXT_WINDOW_INPUT_ATTR =
  'data-recued-ai-models-context-window-input';
export const AI_MODELS_POOL_TOGGLE_ATTR = 'data-recued-ai-models-pool-toggle';
export const AI_MODELS_POOL_ADD_ATTR = 'data-recued-ai-models-pool-add';
export const AI_MODELS_POOL_ADD_FIELD_ATTR =
  'data-recued-ai-models-pool-add-field';
/** A free-pool row's Edit (value: the entry's id). */
export const AI_MODELS_POOL_EDIT_ATTR = 'data-recued-ai-models-pool-edit';
/** The pool form's Save while it edits an entry (value: the entry's id). */
export const AI_MODELS_POOL_SAVE_ATTR = 'data-recued-ai-models-pool-save';
/** The pool form's Cancel while it edits an entry (value: the entry's id). */
export const AI_MODELS_POOL_CANCEL_EDIT_ATTR =
  'data-recued-ai-models-pool-cancel-edit';
export const AI_MODELS_BUDGET_SAVE_ATTR = 'data-recued-ai-models-budget-save';
export const AI_MODELS_BUDGET_INPUT_ATTR = 'data-recued-ai-models-budget-input';
export const AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR =
  'data-recued-ai-models-allow-byok-toggle';
export const AI_MODELS_PAUSE_BUTTON_ATTR = 'data-recued-ai-models-pause';
// Lever-2 per-slot (Phase 3) — the per-source chat-catalog delivery-mode
// `<select>`. Its value is the source id (`slot_1` / `slot_2` / `free_pool`)
// so a test / host can locate the control for a given source.
export const AI_MODELS_CATALOG_MODE_SELECT_ATTR =
  'data-recued-ai-models-catalog-mode';
// Internal sub-view tab strip — splits the dense page into Preference /
// Providers / Usage so each surface gets a focused view rather than one
// long scroll (mirrors the Housekeeping panel's tab strip). Tab state is
// mount-local; all panels stay in the DOM and CSS toggles visibility off
// `data-active`.
const AI_MODELS_SOURCE_ATTR = 'data-recued-ai-models-source';
export const AI_MODELS_TAB_ATTR = 'data-recued-ai-models-tab';
export const AI_MODELS_TAB_PANEL_ATTR = 'data-recued-ai-models-tab-panel';
export const AI_MODELS_PROMPT_SECTION_ATTR = 'data-recued-ai-models-prompt';
export const AI_MODELS_PROMPT_TEXT_ATTR = 'data-recued-ai-models-prompt-text';
export const AI_MODELS_PROMPT_SAVE_ATTR = 'data-recued-ai-models-prompt-save';
/** Client-only — drops the built-in into the editor as an UNSAVED draft. It is
 *  not the old server-side reset: `Load default` + `Save` is, because a save
 *  whose text equals the built-in sends `null` (see `saveLlmPrompt`). */
export const AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR =
  'data-recued-ai-models-prompt-load-default';
/** Answers "is this box showing what is saved?" — the question the old card
 *  left the owner to guess at. */
export const AI_MODELS_PROMPT_STATUS_ATTR =
  'data-recued-ai-models-prompt-status';
/** Rendered ONLY when the wire role is off its default. The picker is gone from
 *  the card (it is a provider-compatibility hatch, not an authoring choice), and
 *  a setting with no control is stuck unless its non-default state announces
 *  itself and offers the way back. */
export const AI_MODELS_PROMPT_TRANSPORT_ATTR =
  'data-recued-ai-models-prompt-transport';
export const AI_MODELS_PROMPT_TRANSPORT_RESET_ATTR =
  'data-recued-ai-models-prompt-transport-reset';
export const AI_MODELS_PROMPT_BADGE_ATTR = 'data-recued-ai-models-prompt-badge';
export const AI_MODELS_PROMPT_POLICY_ATTR = 'data-recued-ai-models-prompt-policy';
export const AI_MODELS_PROMPT_POLICY_HINT_ATTR = 'data-recued-ai-models-prompt-policy-hint';
export const AI_MODELS_PROMPT_ALWAYS_ATTR = 'data-recued-ai-models-prompt-always';
/** Intent-specific first-run path reached from Chat when no source is
 * configured. It deliberately omits the dense four-tab manager. */
export const AI_MODELS_CHAT_SETUP_ATTR = 'data-recued-ai-models-chat-setup';
export const AI_MODELS_CHAT_SETUP_PROVIDER_ATTR =
  'data-recued-ai-models-chat-setup-provider';
export const AI_MODELS_CHAT_SETUP_MODEL_ATTR =
  'data-recued-ai-models-chat-setup-model';
export const AI_MODELS_CHAT_SETUP_KEY_ATTR =
  'data-recued-ai-models-chat-setup-key';
export const AI_MODELS_CHAT_SETUP_BASE_URL_ATTR =
  'data-recued-ai-models-chat-setup-base-url';
export const AI_MODELS_CHAT_SETUP_SOURCE_ATTR =
  'data-recued-ai-models-chat-setup-source';
export const AI_MODELS_CHAT_SETUP_SUBMIT_ATTR =
  'data-recued-ai-models-chat-setup-submit';
export const AI_MODELS_CHAT_SETUP_STATUS_ATTR =
  'data-recued-ai-models-chat-setup-status';
export const AI_MODELS_CHAT_SETUP_ERROR_ATTR =
  'data-recued-ai-models-chat-setup-error';
export const AI_MODELS_CHAT_SETUP_RETRY_ATTR =
  'data-recued-ai-models-chat-setup-retry';
/** The quick setup's pointer to slot 1 and slot 2, for a provider it does not
 *  name or for two models. */
export const AI_MODELS_CHAT_SETUP_SLOTS_LINK_ATTR =
  'data-recued-ai-models-chat-setup-slots-link';
export const AI_MODELS_CHAT_SETUP_ADVANCED_ATTR =
  'data-recued-ai-models-chat-setup-advanced';

/** The AI / Models page's internal sub-views. */
/** ⚠ The tab ids are the SOURCE of the union, not a parallel list — so
 *  `totalRecord(AI_MODELS_TAB_IDS, …)` is total by construction. */
const AI_MODELS_TAB_IDS = ['preference', 'providers', 'prompts', 'usage'] as const;
type AiModelsTab = (typeof AI_MODELS_TAB_IDS)[number];
const AI_MODELS_TABS: ReadonlyArray<{ id: AiModelsTab; label: string }> = [
  { id: 'preference', label: 'Preference' },
  { id: 'providers', label: 'Providers' },
  { id: 'prompts', label: 'System prompts' },
  { id: 'usage', label: 'Usage & budget' },
];

const isAiModelsTab = (value: string | null): value is AiModelsTab =>
  AI_MODELS_TABS.some((tab) => tab.id === value);

type LlmConfigRecord = Record<string, unknown>;
type LlmSlotKey = 'slot_1' | 'slot_2';
type ClearableSlotKey = LlmSlotKey | 'embeddings_slot' | 'transcription_slot';
type LlmSlotRecord = Record<string, unknown>;
type FreePoolEntryRecord = Record<string, unknown>;

const MODEL_SOURCE_DISPLAY_NAME: Record<ChatModelSourceId, string> = {
  slot_1: 'Slot 1: fast',
  slot_2: 'Slot 2: better, slower thinking',
  free_pool: 'Free pool',
};

const CLEARABLE_SLOT_DISPLAY_NAME: Record<ClearableSlotKey, string> = {
  slot_1: MODEL_SOURCE_DISPLAY_NAME.slot_1,
  slot_2: MODEL_SOURCE_DISPLAY_NAME.slot_2,
  embeddings_slot: 'Embeddings slot',
  transcription_slot: 'Transcription slot',
};

interface ByokSlotDraft {
  provider: string;
  /** The provider's NAME ("Groq"); `provider` is the protocol. */
  providerName: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  budget: string;
  contextWindow: string;
  /** D-344 — the model's thinking: '' (the provider's default), 'off' or 'on'. */
  thinking: string;
}

interface FreePoolAddDraft {
  id: string;
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  contextWindow: string;
  /** D-344 — as on a slot's draft. */
  thinking: string;
}

interface EmbeddingsSlotDraft {
  provider: string;
  /** The provider's NAME; `provider` is the protocol, as on a chat slot. */
  providerName: string;
  model: string;
  baseUrl: string;
  apiKey: string;
}

interface PoolFocusTarget {
  attr:
    | typeof AI_MODELS_POOL_REMOVE_ATTR
    | typeof AI_MODELS_POOL_ADD_ATTR
    | typeof AI_MODELS_POOL_EDIT_ATTR;
  value: string;
}

export type AiModelsInitialView = 'manage' | 'chat-setup';

/** The PROTOCOL a BYOK slot speaks, stored in its `provider` field and kept by
 *  the server to the adapters it has (`@recued/llm` `LLMProvider`).
 *
 *  ⛔ Settings labelled this field "Provider" and took free text, so an owner
 *  who typed "groq" was refused at save with the adapter list, and there was
 *  nowhere to say which service a slot is. The protocol is a choice now, and
 *  the service's own name is `provider_name`. */
const SLOT_PROTOCOLS: ReadonlyArray<{ id: string; label: string; short: string }> = [
  { id: 'openai', label: 'OpenAI', short: 'OpenAI' },
  {
    id: 'openai-compatible',
    label: 'OpenAI-compatible (Groq, OpenRouter, Mistral, Ollama…)',
    short: 'OpenAI-compatible',
  },
  { id: 'anthropic', label: 'Anthropic', short: 'Anthropic' },
  { id: 'google', label: 'Google Gemini', short: 'Google Gemini' },
];

/** The protocols the embeddings and transcription slots can use. Anthropic
 *  makes neither an embedding model nor a transcription one, and its adapters
 *  for both refuse every call, so a slot saved as Anthropic could never
 *  answer. The OpenAI-compatible label names no services here: not every
 *  service in the chat list's examples offers these. */
const DEDICATED_SLOT_PROTOCOLS: ReadonlyArray<{ id: string; label: string; short: string }> = [
  { id: 'openai', label: 'OpenAI', short: 'OpenAI' },
  {
    id: 'openai-compatible',
    label: 'OpenAI-compatible (another service, or your own server)',
    short: 'OpenAI-compatible',
  },
  { id: 'google', label: 'Google Gemini', short: 'Google Gemini' },
];

const slotProtocolShortLabel = (id: string): string =>
  SLOT_PROTOCOLS.find((protocol) => protocol.id === id)?.short ?? id;

/** How a saved slot reads on its card: the owner's name for the service, then
 *  the protocol ("Groq (OpenAI-compatible)"), or the protocol alone. */
const savedSlotSource = (slot: LlmSlotRecord): string => {
  const protocol = asString(slot.provider);
  const name = asString(slot.provider_name);
  if (name.length > 0) return `${name} (${slotProtocolShortLabel(protocol)})`;
  return protocol.length > 0 ? slotProtocolShortLabel(protocol) : 'provider?';
};

/** Said when a blank key would not reach the endpoint: the saved key is bound
 *  to the protocol and base URL it was saved with, and is never sent to a new
 *  one (the server drops it on save, and declines it on test). */
export const SLOT_KEY_NOT_CARRIED_COPY =
  'You changed where this key goes, so enter it again. A saved key is never sent to a new address.';

/** A model on the owner's own machine (Ollama, LM Studio…) answers without a
 *  key, but the server stores a slot only with one: its `loadSlot` reads a
 *  slot with no key as not set up. Any word stands in, so both forms that
 *  take a key say so in the same words. The first-run form once demanded a
 *  key with no hint, so an owner with only a local model was stuck there. */
const LOCAL_MODEL_KEY_COPY =
  'A local model that needs none takes any word, such as "none".';

const CHAT_SETUP_KEY_KEPT_COPY =
  'The key is kept on your server. Recued never sends it back to this browser.';

const CHAT_SETUP_SUGGESTED_MODEL_HINT =
  'You can change this if your provider gave you a different name.';

type ChatSetupProvider =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'openai-compatible';

const CHAT_SETUP_PROVIDERS: ReadonlyArray<{
  id: ChatSetupProvider;
  label: string;
  /** ⚠ A model the owner has not changed is SAVED as typed, so a retired
   *  name here breaks every new owner who keeps it. Google answers a retired
   *  one with HTTP 404 ("no longer available to new users") before its
   *  announced shutdown date: `gemini-2.5-flash` did, checked live 2026-11-16.
   *  ⚠ A newer name is not safe by being newer: check it against the adapter
   *  that will call it. OpenAI shuts `gpt-4.1-mini`, suggested here until
   *  2026-12-30, down on 2027-01-14 and names `gpt-6-luna` to replace it, a
   *  reasoning model. By OpenAI's page (read 2026-12-30) it takes what the
   *  OpenAI adapter sends: Chat Completions, `max_completion_tokens`, "off" as
   *  `none`. It takes tools there only with thinking off, and the adapter
   *  sends none. Not run against OpenAI itself: there is no key here, so the
   *  one real call before saving (`checkNewChatSource`) is the check. */
  suggestedModel: string;
  keyPlaceholder: string;
  modelHint: string;
  keyHint: string;
}> = [
  {
    id: 'openai',
    label: 'OpenAI',
    suggestedModel: 'gpt-6-luna',
    keyPlaceholder: 'sk-…',
    modelHint: CHAT_SETUP_SUGGESTED_MODEL_HINT,
    keyHint: CHAT_SETUP_KEY_KEPT_COPY,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    suggestedModel: 'claude-sonnet-4-6',
    keyPlaceholder: 'sk-ant-…',
    modelHint: CHAT_SETUP_SUGGESTED_MODEL_HINT,
    keyHint: CHAT_SETUP_KEY_KEPT_COPY,
  },
  {
    id: 'google',
    label: 'Google',
    suggestedModel: 'gemini-3.8-flash',
    keyPlaceholder: 'API key',
    modelHint: CHAT_SETUP_SUGGESTED_MODEL_HINT,
    keyHint: CHAT_SETUP_KEY_KEPT_COPY,
  },
  {
    id: 'openai-compatible',
    // Named by what it covers: "an address that works like OpenAI's" read as
    // "not for me" to an owner on Groq or OpenRouter, which is exactly who it
    // is for. The same goes for an owner running a model on their own
    // machine, who looks for the app that runs it.
    label: 'Another provider or a local model (OpenAI-compatible: Groq, OpenRouter, Mistral, Ollama, LM Studio…)',
    suggestedModel: '',
    keyPlaceholder: 'API key',
    modelHint: 'Type the name exactly as your provider lists it. For a local model, use the name Ollama or LM Studio shows.',
    keyHint: `${LOCAL_MODEL_KEY_COPY} ${CHAT_SETUP_KEY_KEPT_COPY}`,
  },
];

const isChatSetupProvider = (value: string): value is ChatSetupProvider =>
  CHAT_SETUP_PROVIDERS.some((provider) => provider.id === value);

const isChatSetupEndpointUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
};

export type AiModelsPageState = 'loading' | 'ready' | 'error';

export type ChatDefaultModelPrefGetCaller = () => Promise<{
  source_id: ChatModelSourceId | null;
  updated_at: number;
}>;

export type ChatDefaultModelPrefSetCaller = (args: {
  source_id: ChatModelSourceId;
}) => Promise<{
  source_id: ChatModelSourceId;
  updated_at: number;
}>;

export type AiModelsLlmConfigGetCaller = () => Promise<{
  config: LlmConfigRecord;
  /** Absent on older servers, whose slot parser drops a field it does not
   *  know — so a name typed against one would be accepted and silently lost. */
  supports?: { slot_provider_name?: boolean; pool_entry_drafts?: boolean; ai_accounts?: boolean; schedule_impact?: boolean };
}>;

/** D-174 R28 — field-level write callers. Each edits ONE slot / pool
 *  entry server-side, so two surfaces editing different slots no longer
 *  clobber via the whole-config `setLLMConfig` blob (last-write-wins). */
export type AiModelsLlmSlotSetCaller = (args: {
  slot_key: LlmSlotKey;
  slot: LlmSlotRecord | null;
}) => Promise<{ ok: true }>;

/** D-174 R28 Slice C — write the dedicated embeddings slot. No `slot_key`
 *  (there is exactly one); a recipe/housekeeping source kept off the chat
 *  model-select surface. */
export type AiModelsEmbeddingsSlotSetCaller = (args: {
  slot: LlmSlotRecord | null;
}) => Promise<{ ok: true }>;

export type AiModelsFreePoolEntryUpsertCaller = (args: {
  entry: FreePoolEntryRecord;
}) => Promise<{ ok: true }>;

export type AiModelsFreePoolEntryRemoveCaller = (args: {
  id: string;
}) => Promise<{ ok: true; removed: boolean }>;

export type AiModelsFreePoolEntryEnabledCaller = (args: {
  id: string;
  enabled: boolean;
}) => Promise<{ ok: true; found: boolean }>;

/** Lever-2 per-slot (Phase 3) — set ONE LLM source's chat-catalog delivery
 *  mode (`full` | `index` | `lean-core`), or `null` to clear that source's
 *  override (falling back to the server's resolved default). Field-level
 *  read-modify-write server-side — never clobbers the other sources. */
export type AiModelsSetChatCatalogModeCaller = (args: {
  source_id: ChatModelSourceId;
  mode: ChatCatalogDeliveryMode | null;
}) => Promise<{ ok: true }>;

/** Read every surface's system prompt — the effective text + role AND the
 *  built-in default, so the editor can pre-fill with real text and offer a
 *  reset. */
export type AiModelsLlmPromptsGetCaller = () => Promise<{
  prompts: ReadonlyArray<ServerLlmPrompt>;
}>;

/** Test connection — send ONE real completion to a configured slot and report
 *  what came back. `slot` omitted probes what is saved; `slot` present probes
 *  the unsaved draft, which is the case that matters while you are typing.
 *
 *  ⚠ The draft carries the api_key ONLY when the owner just typed one — the
 *  stored key never reaches the client (redacted to `has_key`), so a blank key
 *  means "use the stored one" and the SERVER resolves it. */
export type AiModelsProbeTarget =
  | { kind: 'slot'; slot_key: ClearableSlotKey }
  | { kind: 'pool_entry'; entry_id: string };

export type AiModelsProbeSourceCaller = (args: {
  target: AiModelsProbeTarget;
  draft?: {
    ai_connection_id?: string;
    thinking?: 'on' | 'off';
    provider: string;
    model: string;
    api_key?: string;
    base_url?: string;
    supports_json?: boolean;
  } | null;
}) => Promise<ServerLlmProbeResult>;

/** Replace one surface's system prompt + wire role. `null` on either clears it
 *  — that IS the reset-to-default, and the server restores the built-in
 *  byte-for-byte by deleting the row. */
export type AiModelsLlmPromptSetCaller = (args: {
  surface: ServerLlmPromptSurface;
  role_instructions: string | null;
  role: ServerLlmMessageRole | null;
  caller_system_policy?: ServerLlmCallerSystemPolicy | null;
}) => Promise<{ ok: true }>;

export type AiModelsConfigSchemaGetCaller = () => Promise<{
  schema: ReadonlyArray<ServerConfigField>;
}>;

export type AiModelsConfigFieldSetCaller = (args: {
  key: string;
  value: ServerConfigValue;
}) => Promise<{ ok: true }>;

export type AiModelsHousekeepingConfigReadCaller =
  () => Promise<HousekeepingConfigRow>;

export type AiModelsHousekeepingConfigWriteCaller = (args: {
  preset: HousekeepingConfigRow['preset'];
  allow_byok_background?: boolean;
  pause_background_ai_until?: number | null;
}) => Promise<{ ok: true; effective: HousekeepingConfigRow }>;

export interface MountAiModelsPageOptions {
  host: HTMLElement;
  document?: Document;
  /** Full settings manager by default. `chat-setup` is the focused first-run
   * journey reached from Chat's no-model affordances. */
  initialView?: AiModelsInitialView;
  /** The tab the manager opens on, from `#settings/ai-models/<tab>`. Unknown
   *  values fall back to Preference. The quick setup links here with
   *  `providers`, where slot 1 and slot 2 are. */
  initialTab?: string | null;
  /** Called only after the slot write AND default-source write have both been
   * confirmed. The shell uses it to return to Chat with a starter draft. */
  onChatSetupComplete?: () => void;
  /** Optional exact Chat destination for setup entered from an existing
   * thread. When absent, first-run setup keeps its normal Chat/start exits. */
  chatSetupReturnHref?: string;
  runGetDefaultModelPref?: ChatDefaultModelPrefGetCaller;
  runSetDefaultModelPref?: ChatDefaultModelPrefSetCaller;
  runGetLLMConfig?: AiModelsLlmConfigGetCaller;
  runSetLLMSlot?: AiModelsLlmSlotSetCaller;
  runSetEmbeddingsSlot?: AiModelsEmbeddingsSlotSetCaller;
  runSetTranscriptionSlot?: AiModelsEmbeddingsSlotSetCaller;
  runSetTranscriptionLanguage?: (args: { language: string | null }) => Promise<unknown>;
  runSetTranscriptionDailyRequests?: (args: { limit: number | null }) => Promise<unknown>;
  /** D-262 follow-on — today's spend per source. Absent ⇒ no usage lines
   *  render at all, rather than zeros that would read as "nothing spent". */
  runGetLLMUsage?: () => Promise<ServerLlmUsageResponse>;
  runUpsertFreePoolEntry?: AiModelsFreePoolEntryUpsertCaller;
  runRemoveFreePoolEntry?: AiModelsFreePoolEntryRemoveCaller;
  runSetFreePoolEntryEnabled?: AiModelsFreePoolEntryEnabledCaller;
  runSetChatCatalogMode?: AiModelsSetChatCatalogModeCaller;
  /** Global chat behaviour — the server-scoped rolling-brief enable.
   *  ⛔ SERVER-SCOPED, not per-source: `runChatTurn` holds no peer identity,
   *  so this changes what EVERY chat turn carries, on every model, including
   *  turns that arrive with no paired client at all. Absent ⇒ the control
   *  renders as loading rather than inventing a value. */
  runGetRollingBrief?: () => Promise<{ enabled: boolean }>;
  runSetRollingBrief?: (args: { enabled: boolean }) => Promise<{ enabled: boolean }>;
  /** D-323 — whether chat offers a marketplace pack when nothing installed can
   *  do what the owner asked (ruling P7: on unless turned off). Absent, or a
   *  read that fails (a server from before D-323), ⇒ no control. */
  runGetInstallOffers?: () => Promise<{ enabled: boolean }>;
  runSetInstallOffers?: (args: { enabled: boolean }) => Promise<{ enabled: boolean }>;
  runProbeLlmSource?: AiModelsProbeSourceCaller;
  aiAccountsCaller?: import('@recued/contracts').AiAccountCaller;
  modelComparison?: RecipeModelComparisonPorts;
  runGetLlmPrompts?: AiModelsLlmPromptsGetCaller;
  runSetLlmPrompt?: AiModelsLlmPromptSetCaller;
  runGetConfigSchema?: AiModelsConfigSchemaGetCaller;
  runSetConfigField?: AiModelsConfigFieldSetCaller;
  runReadHousekeepingConfig?: AiModelsHousekeepingConfigReadCaller;
  runWriteHousekeepingConfig?: AiModelsHousekeepingConfigWriteCaller;
  runCacheStats?: LlmResultCacheStatsCaller;
  runCacheClear?: LlmResultCacheClearCaller;
  now?: () => number;
  subscribe?: BroadcastSubscriber['on'];
}

export interface AiModelsResolvedState {
  state: AiModelsPageState;
  modelPreference: ChatModelDefaultRenderModel;
  chatBehaviour: ChatBehaviourRenderModel;
  llmConfig: LlmConfigRecord | null;
  configSchema: ReadonlyArray<ServerConfigField>;
  housekeepingConfig: HousekeepingConfigRow | null;
  llmPrompts: ReadonlyArray<ServerLlmPrompt>;
  loadErrors: ReadonlyArray<string>;
  failLoud: string | null;
}

export interface AiModelsPageMount {
  getState(): AiModelsResolvedState;
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  /** True while any user-started AI configuration write is unresolved. */
  hasInFlightWork(): boolean;
  closeModelComparison(): void;
  /** Set the global default to a configured source (slot id or `'free_pool'`,
   *  from the resolved model's options). Persists the source's layer + § A.14
   *  slot hint. */
  setModelPreference(sourceId: ChatModelSourceId): Promise<void>;
  saveByokSlot(slotKey: LlmSlotKey, patch: {
    ai_connection_id?: string;
    provider: string;
    /** The provider's name. Present = set it (blank clears it); absent = leave
     *  the stored one alone, which is what a server too old to keep it needs. */
    provider_name?: string;
    model: string;
    api_key?: string;
    base_url?: string;
    speed?: 'fast' | 'quality' | 'thinking';
    supports_json?: boolean;
    /** Per-slot daily token budget. 0 (or omitted) = unlimited; a
     *  positive value caps the slot's daily consumption. */
    daily_budget_tokens?: number;
    /** Provider/model context-window capacity. Persisted only when supplied as
     *  a positive safe integer; omission preserves the current slot value. */
    context_window_tokens?: number;
    /** D-344 — the model's thinking: on or off, `null` for the provider's default; absent keeps it. */
    thinking?: 'on' | 'off' | null;
  }): Promise<void>;
  clearByokSlot(slotKey: LlmSlotKey): Promise<void>;
  /** D-174 R28 Slice C — save the dedicated embeddings slot (provider /
   *  model / key / base_url). Its `model` field is the embeddings model.
   *  A recipe/housekeeping source only — never a chat model-select option. */
  saveEmbeddingsSlot(patch: {
    provider: string;
    /** As on `saveByokSlot`: present sets it (blank clears it), absent leaves
     *  the stored one alone. */
    provider_name?: string;
    model: string;
    api_key?: string;
    base_url?: string;
  }): Promise<void>;
  clearEmbeddingsSlot(): Promise<void>;
  /** D-262 § B1 — the dedicated transcription source. Its `model` field is the
   *  TRANSCRIPTION model (`whisper-1`, `whisper-large-v3`, or a Gemini chat
   *  model, which transcribes itself). Never a chat model-select option. */
  saveTranscriptionSlot(patch: {
    provider: string;
    /** As on `saveByokSlot`: present sets it (blank clears it), absent leaves
     *  the stored one alone. */
    provider_name?: string;
    model: string;
    api_key?: string;
    base_url?: string;
  }): Promise<void>;
  clearTranscriptionSlot(): Promise<void>;
  /** D-262 § B6 — `null` clears back to auto-detect, which is the default and
   *  a meaningful state, not an unset one. */
  saveTranscriptionLanguage(language: string | null): Promise<void>;
  /** D-262 § B12.3 — daily cap in REQUESTS. `null` clears to unlimited. */
  saveTranscriptionDailyRequests(limit: number | null): Promise<void>;
  addFreePoolApiEntry(entry: {
    ai_connection_id?: string;
    daily_cap_tokens?: number;
    id: string;
    provider: string;
    model: string;
    api_key: string;
    base_url?: string;
    speed?: 'fast' | 'quality' | 'thinking';
    supports_json?: boolean;
    enabled?: boolean;
    /** Provider/model context-window capacity. Omitted unless supplied as a
     *  positive safe integer; there is no guessed provider default. */
    context_window_tokens?: number;
    /** D-344 — the model's thinking; absent is the provider's default. */
    thinking?: 'on' | 'off';
  }): Promise<void>;
  /** Replace one free-pool entry's protocol, model, address, key and size,
   *  keeping everything else it has (enabled, speed, caps). A blank or absent
   *  `api_key` keeps the saved key — which the server does only while the
   *  protocol and base URL are unchanged (`supports.pool_entry_drafts`). */
  saveFreePoolEntry(id: string, patch: {
    ai_connection_id?: string;
    daily_cap_tokens?: number;
    provider: string;
    model: string;
    api_key?: string;
    base_url?: string;
    context_window_tokens?: number;
    /** D-344 — the model's thinking: on or off, `null` for the provider's default; absent keeps it. */
    thinking?: 'on' | 'off' | null;
  }): Promise<void>;
  setFreePoolEntryEnabled(id: string, enabled: boolean): Promise<void>;
  /** D-174 R28 — remove a free-pool entry by id (the prior gap: pool was
   *  add + toggle only). */
  removeFreePoolEntry(id: string): Promise<void>;
  /** Lever-2 per-slot (Phase 3) — set a source's chat-catalog delivery mode,
   *  or `null` to clear the override (fall back to the server default). */
  setChatCatalogMode(
    source: ChatModelSourceId,
    mode: ChatCatalogDeliveryMode | null,
  ): Promise<void>;
  /** Write one surface's ROLE + INSTRUCTIONS (block 1) and — on the gateway —
   *  the caller-system policy. Block 1 only: Recued's core and feature text are
   *  composed around it and are not writable from here.
   *
   *  A blank box is read as a reset, AND SO IS ONE HOLDING THE BUILT-IN: both
   *  send `null`, because `null` is the only way the server expresses "default"
   *  and a byte-identical copy would badge as Customised and pin the text
   *  against future releases. The wire role rides through unchanged — the card
   *  has no editor for it, so a save must never re-assert one. */
  saveLlmPrompt(
    surface: ServerLlmPromptSurface,
    draft: PromptDraft,
  ): Promise<void>;
  /** Clear the override. The built-in comes back byte-for-byte — the server
   *  deletes the row, and absence IS the default. */
  resetLlmPrompt(surface: ServerLlmPromptSurface): Promise<void>;
  /** Put the wire role back to `system`, KEEPING the owner's instructions.
   *  The card's only remaining transport control, shown only when the role is
   *  already off-default — see {@link describeTransportRole}. */
  setPromptDeliveryRoleToDefault(
    surface: ServerLlmPromptSurface,
  ): Promise<void>;
  setBudget(tokens: number): Promise<void>;
  setAllowByokBackground(allow: boolean): Promise<void>;
  setPauseBackgroundAiUntil(until: number | null): Promise<void>;
  cacheCard(): LlmResultCacheCardMount | null;
  dispose(): void;
}

const CONTROL_COPY: Readonly<Record<string, { title: string; body: string }>> = {
  prompts: {
    title: 'System prompts',
    body: 'Your server cannot do this yet.',
  },
  byok: {
    title: 'Your own paid keys',
    body: 'A fast one and a slower, better one. Recued uses these when it needs your own paid key.',
  },
  free_pool: {
    title: 'Free pool',
    body: 'Free ones Recued tries first, before spending on your paid key.',
  },
  model_pref: {
    title: 'Model preference',
    body: 'What every chat uses, unless you change it for that chat.',
  },
  chat_behaviour: {
    title: 'Chat behaviour',
    body: 'This applies to every chat on this server, whichever AI it uses. That includes chats started from Slack, Telegram, or another app.',
  },
  embeddings: {
    title: 'Embeddings model',
    body: 'A separate AI just for working out which things are similar. Recipes and tidying-up use it. Chat never does. Most people use one that works like OpenAI’s, such as text-embedding-3-small, or run their own. Google’s works too. Anthropic does not make one.',
  },
  cache: {
    title: 'LLM result cache',
    body: 'Remembers answers so Recued does not pay for the same one twice.',
  },
  ai_policy: {
    title: 'How Recued may use AI',
    body: 'Whether Recued may spend your paid key on its own, and when to stop AI altogether.',
  },
  budget: {
    title: 'Daily spending limit',
    body: 'The most this server may use in a day.',
  },
} as const;

/** Lever-2 per-slot (Phase 3) — the catalog-mode `<select>` option labels
 *  (kept short; the full "what does this mean" copy lives in
 *  {@link CATALOG_MODE_LEGEND}). Keyed off the contracts enum so a new mode is a
 *  compile error here until it gets a label. */
const CATALOG_MODE_LABELS: Readonly<
  Record<ChatCatalogDeliveryMode, string>
> = {
  full: 'Full catalog',
  index: 'A short list',
  'lean-core': 'Only the basics, then search',
};

/** One-word mode names for inline sentences (the "Automatic" hint). */
const CATALOG_MODE_SHORT: Readonly<Record<ChatCatalogDeliveryMode, string>> = {
  full: 'Full',
  index: 'Index',
  'lean-core': 'Only the basics',
};

/** The plain-language "how to choose" explanation per mode, shown in the
 *  collapsible legend under the control. This is the answer to "what does each
 *  mode do and when do I want it". */
const CATALOG_MODE_LEGEND: Readonly<Record<ChatCatalogDeliveryMode, string>> = {
  full: 'Every tool is listed in full. Most reliable, but the longest message. Best with your own paid key, where the message is remembered and costs almost nothing after the first time.',
  index: 'Tools are listed by name only. The AI asks for the details when it needs them. Much cheaper, and it still picks the right tool. Best for the free ones, which do not remember anything.',
  'lean-core': 'Only the main tools are listed. The AI searches for Recipes itself. Cheapest of all, and it works best with a clever AI. For advanced users.',
};

/** Test connection — what each verdict means, in the owner's terms.
 *
 *  🔑 Each line names the FIELD TO LOOK AT, not the HTTP status. "401
 *  Unauthorized" is the provider's framing of the problem; "the API key" is the
 *  owner's. The raw provider text is still shown underneath — someone debugging
 *  a self-hosted endpoint needs it, and paraphrasing hides the one detail that
 *  identifies the problem. */
/** The picture check's verdict, in what it means for the owner. ⚠ Picture
 *  input is the one capability a model has to PROVE — the default is "cannot",
 *  and Test is the only thing that proves it — so the line says what follows
 *  from the verdict rather than leaving a bare fact to interpret. `null` when
 *  no picture check ran (embeddings, transcription, an older server). */
export const probePictureLine = (result: ServerLlmProbeResult): string | null => {
  if (result.sees_pictures === true) {
    return 'Sees pictures: it read the test picture, so Recued can send it pictures such as a camera snapshot.';
  }
  if (result.sees_pictures === false) {
    return result.picture_answer !== undefined
      ? `Cannot see pictures: shown a picture of a number, it answered "${result.picture_answer}". Recued will not send it pictures.`
      : `Cannot see pictures: it refused the test picture${
        result.picture_detail !== undefined ? ` (${result.picture_detail})` : ''
      }. Recued will not send it pictures.`;
  }
  if (result.picture_detail !== undefined) {
    return `Could not check whether it sees pictures, so nothing changed: ${result.picture_detail}`;
  }
  return null;
};

const PROBE_VERDICT: Readonly<Record<ServerLlmProbeResult['diagnosis'], string>> = {
  ok: 'Connected.',
  auth: 'That key was refused. Check it.',
  unreachable: 'Recued could not reach it. Check the address, and check it is switched on.',
  model_missing: 'It answered, but it does not have that AI. Check the name you typed.',
  rate_limited: 'The key works. They are just asking you to slow down. Try again in a moment.',
  // D-262 § B7 — ⛔ NOT a verdict about the slot. Nothing was sent, so nothing
  // was learned, and saying "connected" here would be a badge for a request
  // that never left the process.
  no_sample: 'This version has no sample sound to test with. Your settings may still be right.',
  provider_error: 'The key works. They are having trouble at their end. Nothing is wrong with your settings.',
  rejected: 'They said no. The reason is below.',
};

/** Per-surface framing for the System prompts tab. The copy's job is to say WHO
 *  reads each block — the gateway one is read by strangers, and that single fact
 *  is what changes how you write it. */
const PROMPT_SURFACE_COPY: Readonly<Record<ServerLlmPromptSurface, {
  title: string;
  body: string;
}>> = {
  chat: {
    title: 'Chat',
    body: 'Used by your own chat, and by Slack and Telegram. Tell the AI who it is and what to check before it answers — "you are a lawyer", "always look at the calendar first".',
  },
  llm_gateway: {
    title: 'The AI door',
    body: 'Read on every request that comes through your door, by whoever holds a key. Not by you. One set of words for the whole door. This is where you say what the door is for. Recued only decides who may come in. It never tells the AI what job it is doing.',
  },
};

/** The wire role is a TRANSPORT knob — it exists because some
 *  OpenAI-compatible endpoints (parts of the free pool, some reasoning models)
 *  reject a `system` role outright. It has NO picker on the card.
 *
 *  🔑 WHY IT LOST ITS `<select>`: its three options are spelled with the same
 *  three words as chat message roles, so a dropdown reading
 *  `system / user / assistant` beside a prompt box and a Save button says
 *  "choose which prompt you are writing" when it means "choose the envelope
 *  this one string ships in". The vocabulary lied about the job, and every
 *  richer presentation of it (tabs, one box per role) makes the misread
 *  stronger: there is ONE stored string per surface
 *  (`chat_role_instructions` / `llm_gateway_role_instructions`) delivered as
 *  ONE message (`chat-turn-executor.ts` / the gateway handler), never three.
 *
 *  ⚠ It is also under-designed WHERE IT SITS: the provider that rejects
 *  `system` is a property of the SLOT, but the role is stored per SURFACE — one
 *  chat surface can route to a slot that accepts `system` and a free-pool entry
 *  that does not, and a single surface-level value cannot be right for both. It
 *  belongs on the slot if it is ever re-exposed. */
const describeTransportRole = (role: ServerLlmMessageRole): string =>
  `Delivered to the model as a ${role} message, not a system message.`;

const CALLER_SYSTEM_POLICIES: ReadonlyArray<ServerLlmCallerSystemPolicy> = [
  'context',
  'append',
  'replace',
  'ignore',
];

const DEFAULT_CALLER_SYSTEM_POLICY: ServerLlmCallerSystemPolicy = 'context';

/** One surface's unsaved edits. `role_instructions` is BLOCK 1 — never the whole
 *  prompt; there is no client-side path to Recued's core or feature text. */
export interface PromptDraft {
  role_instructions: string;
  role: ServerLlmMessageRole;
  caller_system_policy: ServerLlmCallerSystemPolicy;
}

const CALLER_SYSTEM_POLICY_LABELS: Readonly<
  Record<ServerLlmCallerSystemPolicy, string>
> = {
  context: 'As background (normal)',
  append: 'Added to yours',
  replace: 'Used instead of yours',
  ignore: 'Thrown away',
};

/** What each policy actually does, in the owner's terms. The trade the owner is
 *  really making on `replace` is their BEHAVIOURAL guardrails inside capability
 *  they already granted — say that plainly rather than leaving them to find out. */
const CALLER_SYSTEM_POLICY_HINTS: Readonly<
  Record<ServerLlmCallerSystemPolicy, string>
> = {
  context: "What the customer wrote reaches the AI as background. If it clashes with yours, yours wins. Their app keeps working.",
  append: "What the customer wrote is added to yours as real instructions. They can change the tone and the job. They cannot remove your words.",
  replace: "What the customer wrote is used instead of yours. They steer the AI however they like, using only the tools you allowed. Your words no longer count.",
  ignore: "What the customer wrote is thrown away. The AI never sees it, so anything their app set up there stops working.",
};

const stringifyError = (err: unknown): string =>
  humanizeRpcError(err);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const asString = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const asBoolean = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

const asPositiveSafeInteger = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;

const parsePositiveSafeInteger = (value: string): number | undefined => {
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  return asPositiveSafeInteger(Number(trimmed));
};

const cloneConfig = (config: LlmConfigRecord | null): LlmConfigRecord => {
  const source = config ?? {};
  const next: LlmConfigRecord = { ...source };
  for (const key of ['slot_1', 'slot_2', 'embeddings_slot', 'transcription_slot'] as const) {
    const slot = asRecord(source[key]);
    if (slot) next[key] = { ...slot };
  }
  const pool = Array.isArray(source.free_pool) ? source.free_pool : [];
  next.free_pool = pool.map((entry) => {
    const record = asRecord(entry);
    return record ? { ...record } : entry;
  });
  // Lever-2 per-slot (Phase 3) — the per-source catalog-mode map is a flat
  // `{source: mode}` object; copy it so a local edit (setChatCatalogMode)
  // never mutates a shared snapshot returned by getState().
  const catalogModes = asRecord(source.catalog_modes);
  if (catalogModes) next.catalog_modes = { ...catalogModes };
  return next;
};

const getSlot = (
  config: LlmConfigRecord | null,
  key: LlmSlotKey,
): LlmSlotRecord | null => asRecord(config?.[key]);

/** D-174 R28 Slice C — read the dedicated embeddings slot (a separate
 *  config key from slot_1 / slot_2). */
const getEmbeddingsSlot = (
  config: LlmConfigRecord | null,
): LlmSlotRecord | null => asRecord(config?.embeddings_slot);

const getPoolEntries = (
  config: LlmConfigRecord | null,
): FreePoolEntryRecord[] =>
  (Array.isArray(config?.free_pool) ? config!.free_pool : [])
    .map((entry) => asRecord(entry))
    .filter((entry): entry is FreePoolEntryRecord => entry !== null);

/** Lever-2 per-slot (Phase 3) — read a source's EXPLICIT catalog-mode
 *  override from the persisted `catalog_modes` map. Absent / malformed → the
 *  source has no override (the `<select>` shows "Automatic"). */
const getCatalogMode = (
  config: LlmConfigRecord | null,
  source: ChatModelSourceId,
): ChatCatalogDeliveryMode | undefined => {
  const modes = asRecord(config?.catalog_modes);
  const value = modes?.[source];
  return isChatCatalogDeliveryMode(value) ? value : undefined;
};

const findConfigField = (
  schema: ReadonlyArray<ServerConfigField>,
  key: string,
): ServerConfigField | null => schema.find((field) => field.key === key) ?? null;

const computeFailLoud = (
  pref: ChatModelDefaultRenderModel,
): string | null => {
  if (pref.kind !== 'resolved') return null;
  // The options ARE the configured sources, so an unmatched stored default
  // means the saved source was removed / is unavailable. Fail loud + prompt
  // the user to pick one (rather than silently routing somewhere else).
  return pref.matched
    ? null
    : 'The AI you picked is not available. Choose one you have set up above.';
};

const removeChildren = (el: HTMLElement): void => {
  while (el.firstChild) el.removeChild(el.firstChild);
};

const appendText = (doc: Document, parent: HTMLElement, text: string): HTMLElement => {
  const span = doc.createElement('span');
  span.textContent = text;
  parent.appendChild(span);
  return span;
};

const appendHeading = (
  doc: Document,
  parent: HTMLElement,
  level: 'h3' | 'h4',
  text: string,
): HTMLElement => {
  const heading = doc.createElement(level);
  heading.textContent = text;
  parent.appendChild(heading);
  return heading;
};

const appendLayoutGroup = (doc: Document, parent: HTMLElement, className: string): HTMLElement => {
  const group = doc.createElement('div');
  group.className = className;
  parent.appendChild(group);
  return group;
};

const appendButton = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  onClick: () => void,
  attrs: ReadonlyArray<readonly [string, string]> = [],
): HTMLButtonElement => {
  const button = doc.createElement('button') as HTMLButtonElement;
  button.type = 'button';
  button.textContent = label;
  for (const [k, v] of attrs) button.setAttribute(k, v);
  button.addEventListener('click', onClick);
  parent.appendChild(button);
  return button;
};

const appendLink = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  href: string,
  attrs: ReadonlyArray<readonly [string, string]> = [],
): HTMLAnchorElement => {
  const link = doc.createElement('a') as HTMLAnchorElement;
  link.textContent = label;
  link.setAttribute('href', href);
  for (const [k, v] of attrs) link.setAttribute(k, v);
  parent.appendChild(link);
  return link;
};

const appendInput = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  value: string,
  attrs: ReadonlyArray<readonly [string, string]> = [],
): HTMLInputElement => {
  const wrap = doc.createElement('label');
  wrap.className = 'ai-models-field';
  appendText(doc, wrap, label);
  const input = doc.createElement('input') as HTMLInputElement;
  input.value = value;
  for (const [k, v] of attrs) input.setAttribute(k, v);
  wrap.appendChild(input);
  parent.appendChild(wrap);
  return input;
};

const appendSelect = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  value: string,
  options: ReadonlyArray<{ value: string; label: string }>,
  attrs: ReadonlyArray<readonly [string, string]> = [],
): HTMLSelectElement => {
  const wrap = doc.createElement('label');
  wrap.className = 'ai-models-field';
  appendText(doc, wrap, label);
  const select = doc.createElement('select') as HTMLSelectElement;
  for (const entry of options) {
    const option = doc.createElement('option') as HTMLOptionElement;
    option.value = entry.value;
    option.textContent = entry.label;
    select.appendChild(option);
  }
  for (const [k, v] of attrs) select.setAttribute(k, v);
  select.value = value;
  wrap.appendChild(select);
  parent.appendChild(wrap);
  return select;
};

/** The Protocol choice. A value that is not one of `protocols` — nothing
 *  chosen yet, or Anthropic saved on a slot that cannot use it — starts on a
 *  placeholder, so nothing is chosen for the owner. ⚠ The placeholder is
 *  also the select's VALUE then: a browser shows a select set to a value no
 *  option has as blank. */
const appendProtocolSelect = (
  doc: Document,
  parent: HTMLElement,
  protocols: ReadonlyArray<{ id: string; label: string }>,
  value: string,
  attrs: ReadonlyArray<readonly [string, string]>,
): HTMLSelectElement => {
  const known = protocols.some((protocol) => protocol.id === value);
  return appendSelect(
    doc,
    parent,
    'Protocol',
    known ? value : '',
    [
      ...(known ? [] : [{ value: '', label: 'Choose a protocol' }]),
      ...protocols.map((protocol) => ({ value: protocol.id, label: protocol.label })),
    ],
    attrs,
  );
};

/** D-344 — a model's Thinking choice, sent as its provider's switch on every call through it: the
 *  provider's default (none set), off or on. */
const THINKING_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Provider default' },
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' },
];
const thinkingOf = (record: LlmSlotRecord | null | undefined): string =>
  record?.thinking === 'on' || record?.thinking === 'off' ? record.thinking : '';
const thinkingChosen = (value: string): 'on' | 'off' | null => (value === 'on' || value === 'off' ? value : null);

/** What stops a BYOK slot's or a free-pool entry's draft from working, in the
 *  words the form shows, or null. Checked before Save and before Test so the
 *  answer lands under the button that asked, without a round trip. The server
 *  still decides; this says what it would say, earlier and next to the
 *  fields. */
const sourceDraftProblem = (
  saved: LlmSlotRecord | null | undefined,
  draft: { protocol: string; model: string; baseUrl: string; apiKey: string },
  protocols: ReadonlyArray<{ id: string }> = SLOT_PROTOCOLS,
): string | null => {
  if (!protocols.some((protocol) => protocol.id === draft.protocol)) {
    return 'Choose a protocol.';
  }
  if (draft.model.trim().length === 0) return 'Enter a model.';
  const baseUrl = draft.baseUrl.trim();
  // Where the key goes: the protocol and the base URL, as the server's key
  // guard reads them (`writeSlot` in the server's llm-config).
  const endpointUnchanged = saved !== null && saved !== undefined
    && draft.protocol === asString(saved.provider)
    && baseUrl === asString(saved.base_url);
  // Without an address OpenAI-compatible calls OpenAI, so a Groq key typed
  // here would go to OpenAI. A slot the server already holds that way keeps
  // working as it did; only a change to it is stopped.
  if (draft.protocol === 'openai-compatible' && baseUrl.length === 0 && !endpointUnchanged) {
    return 'OpenAI-compatible needs a base URL, such as https://api.groq.com/openai/v1.';
  }
  if (baseUrl.length > 0 && !isChatSetupEndpointUrl(baseUrl)) {
    return 'Enter the full base URL, starting with https:// (or http:// for a local model).';
  }
  if (draft.apiKey.trim().length > 0) return null;
  if (saved === null || saved === undefined || saved.has_key !== true) {
    return `Enter the API key. ${LOCAL_MODEL_KEY_COPY}`;
  }
  // ⛔ The saved key is bound to the protocol and base URL it was saved with.
  // A blank field keeps it only while both are unchanged; otherwise the server
  // drops it on save and declines it on test, and without this the owner saw
  // "no API key is stored" for a key they had just used.
  return endpointUnchanged ? null : SLOT_KEY_NOT_CARRIED_COPY;
};

/** A source's last call in the owner's words (`ServerLlmSourceLastCall`): when, and how it ended. A
 *  failure says what to do where the owner can do it, on this card. */
export const lastCallText = (last: ServerLlmSourceLastCall, now: number): string => {
  const when = `Last call ${timeAgo(last.at, now)}`;
  switch (last.result) {
    case 'answered':
      // The card names the model chosen; a provider that answered with another says which.
      return last.answered_by !== undefined ? `${when}: answered by ${last.answered_by}.` : `${when}: answered.`;
    case 'model_missing':
      return `${when}: the provider does not have this model. It may have been retired or renamed. Choose another model here.`;
    case 'output_limit':
      return `${when}: the model reached its output limit before it could answer. If this keeps happening, try another model here.`;
    case 'auth':
      return `${when}: the key was refused.`;
    case 'rate_limited':
      return `${when}: they asked Recued to slow down.`;
    case 'provider_error':
      return `${when}: they had trouble at their end.`;
    case 'unreachable':
      return `${when}: Recued could not reach it.`;
    case 'rejected':
      return `${when}: they refused the request.`;
  }
};

const markControl = (el: HTMLElement, id: string): void => {
  el.setAttribute(AI_MODELS_CONTROL_ATTR, id);
};

/** First-run setup asks the provider before it saves: Test connection on the typed draft, one real
 *  call with the typed key. Only a definite answer about a field stops it, shown at that field: a
 *  model the provider does not have (a typo, or one it retired) or a key it refuses. Anything else
 *  (no answer in time, a rate limit, their outage, another refusal, or no way to ask) saves as
 *  before: a slow local model is still a working one, and a chat that fails later says why.
 *
 *  ⚠ The suggested names here go stale on the provider's schedule, not Recued's
 *  (`gemini-2.5-flash` was refused to new users two weeks before its shutdown date). This is what
 *  catches that, without Recued keeping a list of models. */
const checkNewChatSource = async (
  probe: AiModelsProbeSourceCaller,
  provider: ChatSetupProvider,
  model: string,
  apiKey: string,
  baseUrl: string,
): Promise<{ field: 'model' | 'key'; message: string } | null> => {
  let result: ServerLlmProbeResult;
  try {
    result = await probe({
      target: { kind: 'slot', slot_key: 'slot_1' },
      draft: {
        provider,
        model,
        api_key: apiKey,
        // As the save sends it: an address only for "another provider".
        ...(provider === 'openai-compatible' ? { base_url: baseUrl } : {}),
      },
    });
  } catch {
    return null;
  }
  if (result.diagnosis === 'model_missing') {
    const name = provider === 'openai-compatible'
      ? 'The provider'
      : CHAT_SETUP_PROVIDERS.find((candidate) => candidate.id === provider)?.label ?? 'The provider';
    return {
      field: 'model',
      message: `${name} does not have a model called "${model}". It may have been retired or renamed, or the name may be mistyped.`,
    };
  }
  if (result.diagnosis === 'auth') return { field: 'key', message: PROBE_VERDICT.auth };
  return null;
};

export const mountAiModelsPage = (
  opts: MountAiModelsPageOptions,
): AiModelsPageMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountAiModelsPage: no document available — pass `opts.document` for non-browser environments',
    );
  }

  let disposed = false;
  const chatSetupMode = opts.initialView === 'chat-setup';
  let state: AiModelsPageState = 'loading';
  // Mount-local active sub-view (the Preference / Providers / Usage tab).
  const initialTab = opts.initialTab ?? null;
  let aiTab: AiModelsTab = isAiModelsTab(initialTab) ? initialTab : 'preference';
  // The raw global-default snapshot (a `source_id`); the rendered
  // `modelPreference` is DERIVED from it + the LLM config (the picker options
  // are the configured sources), recomputed whenever either changes.
  let modelPrefSnapshot:
    | { source_id: ChatModelSourceId | null; updated_at: number }
    | null = null;
  // Confirmed writes and broadcasts supersede earlier reads of their own
  // setting, without discarding independent reads in the same refresh.
  let modelPrefVersion = 0;
  let modelPrefUpdateOrder = 0;
  let modelPrefSnapshotOrder = 0;
  let modelPrefReadErrorOrder = 0;
  const acceptModelPrefSnapshot = (
    next: { source_id: ChatModelSourceId | null; updated_at: number },
    order: number,
  ): boolean => {
    if (!isChatModelDefaultSnapshotCurrent(modelPrefSnapshot, next)
      || (next.updated_at === modelPrefSnapshot?.updated_at && order < modelPrefSnapshotOrder)) return false;
    // For timestamps shared by several changes, use when the read/save was
    // requested or the broadcast observed. An earlier response cannot undo
    // a later observation. Never lower that order after a newer timestamp.
    modelPrefSnapshot = { ...next };
    modelPrefSnapshotOrder = Math.max(modelPrefSnapshotOrder, order);
    return true;
  };
  let llmConfig: LlmConfigRecord | null = null;
  let refreshVersion = 0;
  let llmConfigWriteVersion = 0;
  let configReadPending = false;
  /** Whether this server keeps a slot's `provider_name`. The field is shown
   *  only when it does: an older server would accept the name and lose it. */
  let slotProviderNameSupported = false;
  let accounts: ReturnType<typeof createAiAccountUi> | undefined;
  const scheduleReview = createAiScheduleReview(doc);
  let impactCaller: MountAiModelsPageOptions['aiAccountsCaller'];
  const reviewChange = async (target: import('@recued/contracts').AiScheduleTarget, title: string, message: string) => {
    if (!impactCaller) return;
    const version = llmConfigWriteVersion, refresh = refreshVersion;
    await scheduleReview.review(impactCaller, target, title, message);
    if (disposed) throw new AiChangeCancelled();
    if (version !== llmConfigWriteVersion || refresh !== refreshVersion) {
      throw new Error('The model settings changed. Review your choice and save again.');
    }
  };
  const changedCredential = (current: LlmSlotRecord, next: LlmSlotRecord) =>
    current.ai_connection_id !== next.ai_connection_id || !!asString(next.api_key).trim()
      || current.provider !== next.provider || asString(current.base_url) !== asString(next.base_url);
  const destination = (next: LlmSlotRecord) => next.ai_connection_id
    ? accounts?.label(next.ai_connection_id) ?? 'the selected account' : 'the new API key';
  const poolMembership = (row: FreePoolEntryRecord) =>
    row.ai_connection_id ? isFreePoolSource(row) ? 'both' as const : 'connected' as const : 'free' as const;
  const probeAccount = (target: AiModelsProbeTarget) => opts.runProbeLlmSource
    ? async (choice: AiSourceChoice) => {
        const result = await opts.runProbeLlmSource!({ target, draft: {
          provider: choice.provider, model: choice.model, ai_connection_id: choice.ai_connection_id,
          ...(choice.base_url ? { base_url: choice.base_url } : {}),
          ...(choice.thinking ? { thinking: choice.thinking } : {}),
        } });
        if (!result.ok) throw new Error(result.detail || 'The selected account could not run this model.');
        return ['Model connected.', probePictureLine(result)].filter(Boolean).join(' ');
      }
    : undefined;
  let modelPreference: ChatModelDefaultRenderModel = buildChatModelDefaultModel(
    modelPrefSnapshot,
    llmConfig,
  );
  const recomputeModelPreference = (): void => {
    modelPreference = buildChatModelDefaultModel(modelPrefSnapshot, llmConfig);
  };
  // Global chat behaviour, projected from the rolling-brief snapshot alone.
  let rollingBriefSnapshot: { enabled: boolean } | null = null;
  let rollingBriefVersion = 0;
  let chatBehaviour: ChatBehaviourRenderModel = buildChatBehaviourModel(
    rollingBriefSnapshot,
  );
  const recomputeChatBehaviour = (): void => {
    chatBehaviour = buildChatBehaviourModel(rollingBriefSnapshot);
  };
  /** D-323 — the install-offers switch, its own read: a server from before
   *  D-323 answers nothing here, and the control stays away. */
  let installOffersSnapshot: { enabled: boolean } | null = null;
  let installOffersVersion = 0;
  let installOffersPending = false;
  let configSchema: ServerConfigField[] = [];
  let housekeepingConfig: HousekeepingConfigRow | null = null;
  let llmPrompts: ServerLlmPrompt[] = [];
  /** In-flight edits, per surface, before Save. Kept out of `llmPrompts` (the
   *  server's truth) so a re-render never silently discards what the owner is
   *  mid-way through typing. */
  const promptDrafts = new Map<ServerLlmPromptSurface, PromptDraft>();
  const promptMutationPending = new Map<
    ServerLlmPromptSurface,
    'save' | 'reset' | 'transport'
  >();
  const byokSlotDrafts = new Map<LlmSlotKey, ByokSlotDraft>();
  // Test connection costs a real request against the owner's credential, so
  // it is single-flight per slot and never fires on its own.
  let slotProbePendingKey: string | null = null;
  const slotProbeResults = new Map<string, ServerLlmProbeResult>();
  const sourceProbeVersions = new Map<string, number>();
  const probeOutputElements = new Map<string, HTMLElement[]>();
  /** A Test that never reached the provider — the form was incomplete, or the
   *  rpc itself failed — keyed like `slotProbeResults` and shown under that
   *  Test button. It used to go to the page banner at the top, far from the
   *  button that caused it and styled as plain text. */
  const probeLocalErrors = new Map<string, string>();
  const invalidateSourceProbe = (key: string): void => {
    sourceProbeVersions.set(key, (sourceProbeVersions.get(key) ?? 0) + 1);
    slotProbeResults.delete(key);
    probeLocalErrors.delete(key);
    // Remove only the obsolete answer. Rebuilding the form on every input
    // would interrupt typing and native picker interaction.
    for (const element of probeOutputElements.get(key) ?? []) element.remove();
    probeOutputElements.delete(key);
  };
  const invalidateProbeAnswers = (): void => {
    const keys = new Set([...slotProbeResults.keys(), ...probeLocalErrors.keys()]);
    if (slotProbePendingKey !== null) keys.add(slotProbePendingKey);
    for (const key of keys) invalidateSourceProbe(key);
  };
  /** A slot save that failed, shown under that slot's buttons for the same
   *  reason. Keyed like `probeLocalErrors`. */
  const saveErrors = new Map<string, string>();
  /** A press on Save or Test answers for the card: the answer to the press
   *  before it goes. Kept, it sat above the new one — "needs a base URL" over
   *  a base URL the owner had just filled in. */
  const clearSourceAnswers = (key: string): void => {
    probeLocalErrors.delete(key);
    saveErrors.delete(key);
  };
  let embeddingsSlotDraft: EmbeddingsSlotDraft | null = null;
  let transcriptionSlotDraft: EmbeddingsSlotDraft | null = null;
  let transcriptionLanguageDraft: string | null = null;
  let transcriptionCapDraft: string | null = null;
  /** D-262 follow-on — `null` until the read lands or if it fails. ⛔ A failed
   *  read renders NOTHING rather than zeros: "0 tokens today" and "we could
   *  not ask" look identical on screen and mean opposite things. */
  let llmUsage: ServerLlmUsageResponse | null = null;
  let usageRead = 0, readingUsage = false, usageUnavailable = false;
  let cancelUsageReset: (() => void) | undefined;
  const readUsage = async (redraw: boolean) => {
    if (!opts.runGetLLMUsage) return;
    cancelUsageReset?.();
    const request = ++usageRead;
    readingUsage = true;
    usageUnavailable = false;
    try {
      const usage = await opts.runGetLLMUsage();
      if (request === usageRead && !disposed) {
        llmUsage = usage;
        cancelUsageReset = onTokenDayEnd(doc, usage.day, () => { void readUsage(true); });
      }
    } catch {
      // An older server may omit this read. Never substitute zeroes.
      if (request === usageRead && !disposed) { llmUsage = null; usageUnavailable = redraw; }
    } finally {
      if (request === usageRead && !disposed) {
        readingUsage = false;
        if (redraw) render();
      }
    }
  };
  const freePoolAddDraft: FreePoolAddDraft = {
    id: '',
    provider: 'openai-compatible',
    model: '',
    apiKey: '',
    baseUrl: '',
    contextWindow: '',
    thinking: '',
  };
  const resetFreePoolAddDraft = (): void => {
    Object.assign(freePoolAddDraft, {
      id: '',
      provider: 'openai-compatible',
      model: '',
      apiKey: '',
      baseUrl: '',
      contextWindow: '',
      thinking: '',
    });
  };
  const poolTogglePendingTargets = new Map<string, boolean>();
  /** The pool form's add or save is in flight. One form, so one flag. */
  let freePoolFormPending = false;
  // Keep the write's entry id even if a refresh changes or closes its form.
  let freePoolFormPendingId: string | null = null;
  /** Whether this server edits and tests pool drafts (see
   *  `supports.pool_entry_drafts`). An older one wrote a blank key AS the key,
   *  so Edit is not offered to it. */
  let poolDraftsSupported = false;
  /** The entry the pool form is editing, with a draft of its own: the add
   *  draft stays as it was, so Cancel brings back whatever was being added. */
  let freePoolEdit: { id: string; draft: FreePoolAddDraft } | null = null;
  /** Edit moves focus into the form it opened, once. */
  let freePoolEditNeedsFocus = false;
  /** The pool form's answers key (Save and Test), like a slot's key. */
  const POOL_FORM_KEY = 'free_pool:form';
  const invalidatePoolEntryProbe = (id: string): void => {
    invalidateSourceProbe(`pool:${id}`);
    if (freePoolEdit?.id === id) invalidateSourceProbe(POOL_FORM_KEY);
  };
  const newPoolEntryId = (
    draft: Pick<FreePoolAddDraft, 'id' | 'provider' | 'baseUrl'>,
    entries: ReadonlyArray<FreePoolEntryRecord>,
  ): string => {
    const typed = draft.id.trim();
    if (typed.length > 0) return typed;
    const address = draft.baseUrl.trim();
    return suggestFreePoolEntryId(
      { provider: draft.provider, ...(address.length > 0 ? { base_url: address } : {}) },
      new Set(entries.map((entry) => asString(entry.id)).filter((id) => id.length > 0)),
    );
  };
  let poolRemoveDialogId: string | null = null;
  let poolRemovePending = false;
  const poolEntryWritePending = (id: string): boolean =>
    freePoolFormPendingId === id
    || poolTogglePendingTargets.has(id)
    || (poolRemovePending && poolRemoveDialogId === id);
  let poolRemoveNeedsInitialFocus = false;
  let poolRemoveNeedsConfirmFocus = false;
  let poolFocusAfterRender: PoolFocusTarget | null = null;
  let poolRemoveFocusTrap: FocusTrapHandle | null = null;
  let renderedPoolRemovePanel: HTMLElement | null = null;
  let renderedPoolRemoveCancel: HTMLButtonElement | null = null;
  let renderedPoolRemoveConfirm: HTMLButtonElement | null = null;
  let slotClearDialogKey: ClearableSlotKey | null = null;
  let slotClearPendingKey: ClearableSlotKey | null = null;
  let slotClearNeedsInitialFocus = false;
  let slotClearNeedsConfirmFocus = false;
  let slotClearFocusAfterRender: ClearableSlotKey | null = null;
  let slotClearFocusTrap: FocusTrapHandle | null = null;
  let renderedSlotClearPanel: HTMLElement | null = null;
  let renderedSlotClearCancel: HTMLButtonElement | null = null;
  let renderedSlotClearConfirm: HTMLButtonElement | null = null;
  const focusRenderedPoolRemoveCancel = (): boolean => {
    const cancel = renderedPoolRemoveCancel as {
      focus?: (options?: FocusOptions) => void;
    } | null;
    if (cancel === null || typeof cancel.focus !== 'function') return false;
    cancel.focus({ preventScroll: true });
    return true;
  };
  const focusRenderedPoolRemoveConfirm = (): boolean => {
    const confirm = renderedPoolRemoveConfirm as {
      focus?: (options?: FocusOptions) => void;
    } | null;
    if (confirm === null || typeof confirm.focus !== 'function') return false;
    confirm.focus({ preventScroll: true });
    return true;
  };
  const focusRenderedSlotClearCancel = (): boolean => {
    const cancel = renderedSlotClearCancel as {
      focus?: (options?: FocusOptions) => void;
    } | null;
    if (cancel === null || typeof cancel.focus !== 'function') return false;
    cancel.focus({ preventScroll: true });
    return true;
  };
  const focusRenderedSlotClearConfirm = (): boolean => {
    const confirm = renderedSlotClearConfirm as {
      focus?: (options?: FocusOptions) => void;
    } | null;
    if (confirm === null || typeof confirm.focus !== 'function') return false;
    confirm.focus({ preventScroll: true });
    return true;
  };
  let budgetDraft: string | null = null;
  let budgetSavePending = false;
  let aiPolicyPendingAction: 'allow' | 'pause' | 'resume' | null = null;
  let catalogModePending: {
    source: ChatModelSourceId;
    mode: ChatCatalogDeliveryMode | null;
  } | null = null;
  let loadErrors: string[] = [];
  // D-174 R28 — last failed write action (cleared on the next success).
  // Most render-layer button handlers fire actions through `surface(...)`
  // so an unwired caller / rejected rpc shows as a banner instead of an
  // unhandled promise rejection.
  let actionError: string | null = null;
  let modelPreferencePendingId: ChatModelSourceId | null = null;
  let byokSlotSavePendingKey: LlmSlotKey | null = null;
  let embeddingsSlotSavePending = false;
  let transcriptionSlotSavePending = false;
  let chatSetupError: string | null = null;
  /** The provider's refusal of the new source when it was tested, shown at the field it is about
   *  (`checkNewChatSource`). */
  let chatSetupFieldError: { field: 'model' | 'key'; message: string } | null = null;
  /** True while that test runs, before anything is saved. */
  let chatSetupChecking = false;
  let chatSetupSubmitting = false;
  let chatSetupCompleted = false;
  let chatSetupExistingSourceId: ChatModelSourceId | null = null;
  let chatSetupFocusOwner: { attr: string; value: string } | null = null;
  let chatSetupReadRetryFocusOwner: HTMLElement | null = null;
  const chatSetupDraft: {
    provider: ChatSetupProvider;
    model: string;
    apiKey: string;
    baseUrl: string;
  } = {
    provider: 'openai',
    model: CHAT_SETUP_PROVIDERS[0]!.suggestedModel,
    apiKey: '',
    baseUrl: '',
  };
  let pendingLoad: Promise<void> = Promise.resolve();

  const captureChatSetupFocusOwner = (): {
    attr: string;
    value: string;
  } | null => {
    const active = (doc as Partial<Document>).activeElement as
      | HTMLElement
      | null
      | undefined;
    if (active === null || active === undefined) return null;
    for (const attr of [
      AI_MODELS_CHAT_SETUP_PROVIDER_ATTR,
      AI_MODELS_CHAT_SETUP_MODEL_ATTR,
      AI_MODELS_CHAT_SETUP_KEY_ATTR,
      AI_MODELS_CHAT_SETUP_BASE_URL_ATTR,
      AI_MODELS_CHAT_SETUP_SOURCE_ATTR,
      AI_MODELS_CHAT_SETUP_SUBMIT_ATTR,
    ]) {
      const value = active.getAttribute?.(attr);
      if (value !== null && value !== undefined) return { attr, value };
    }
    return null;
  };

  const restoreChatSetupFocus = (
    element: HTMLElement,
    attr: string,
  ): void => {
    if (
      chatSetupFocusOwner?.attr !== attr
      || chatSetupFocusOwner.value !== element.getAttribute(attr)
    ) return;
    element.focus?.({ preventScroll: true });
  };

  const focusChatSetupProgress = (element: HTMLElement): void => {
    if (chatSetupFocusOwner === null) return;
    element.focus?.({ preventScroll: true });
  };

  /** Run a write action, surfacing failures as the action-error banner
   *  (and clearing a stale banner on success). */
  const surface = (p: Promise<unknown>): void => {
    void p.then(
      () => {
        if (disposed || actionError === null) return;
        actionError = null;
        render();
      },
      (err) => {
        if (disposed) return;
        actionError = stringifyError(err);
        render();
      },
    );
  };

  const wrapper = doc.createElement('div');
  wrapper.setAttribute(AI_MODELS_PAGE_ATTR, '');
  wrapper.setAttribute(AI_MODELS_PAGE_STATE_ATTR, state);
  wrapper.className = 'ai-models-page';
  const dynamicHost = doc.createElement('div');
  wrapper.appendChild(dynamicHost);
  opts.host.appendChild(wrapper);

  let cacheCard: LlmResultCacheCardMount | null = null;
  // Hoisted so `render()` can re-parent the persistent cache-card host
  // into the Usage tab panel each render (re-parent, not recreate — the
  // sub-mount's subscription + state survive). Left detached here; render
  // places it.
  let cacheHost: HTMLElement | null = null;
  if (!chatSetupMode && opts.runCacheStats !== undefined) {
    cacheHost = doc.createElement('div');
    cacheHost.setAttribute(AI_MODELS_CONTROL_ATTR, 'cache');
    cacheCard = mountLlmResultCacheCard({
      host: cacheHost,
      runStats: opts.runCacheStats,
      ...(opts.runCacheClear !== undefined ? { runClear: opts.runCacheClear } : {}),
      ...(opts.now !== undefined ? { now: opts.now } : {}),
      ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
    });
  }

  const comparisonHost = !chatSetupMode && opts.modelComparison ? doc.createElement('section') : null;
  if (comparisonHost) markControl(comparisonHost, 'model_comparison');
  const comparison = comparisonHost && opts.modelComparison
    ? mountRecipeModelComparisonPanel(doc, comparisonHost, opts.modelComparison) : null;

  const hasAiModelsInFlightWork = (): boolean =>
    !disposed
    && (
      promptMutationPending.size > 0
      || poolTogglePendingTargets.size > 0
      || freePoolFormPending
      || poolRemovePending
      || slotClearPendingKey !== null
      || budgetSavePending
      || aiPolicyPendingAction !== null
      || catalogModePending !== null
      || modelPreferencePendingId !== null
      || rollingBriefPending
      || installOffersPending
      || byokSlotSavePendingKey !== null
      || embeddingsSlotSavePending
      || transcriptionSlotSavePending
      || chatSetupSubmitting
      || accounts?.busy() === true
      || comparison?.hasInFlightWork() === true
      || cacheCard?.hasInFlightWork() === true
    );

  const renderPending = (parent: HTMLElement, id: string): void => {
    const row = doc.createElement('div');
    row.className = 'ai-models-pending';
    row.setAttribute(AI_MODELS_PENDING_CONTROL_ATTR, id);
    appendHeading(doc, row, 'h4', CONTROL_COPY[id]?.title ?? id);
    appendText(doc, row, CONTROL_COPY[id]?.body ?? 'Your server cannot do this yet.');
    parent.appendChild(row);
  };

  const submitModelPreference = async (
    sourceId: ChatModelSourceId,
  ): Promise<void> => {
    if (disposed || modelPreferencePendingId !== null) return;
    modelPreferencePendingId = sourceId;
    actionError = null;
    render();
    try {
      await api.setModelPreference(sourceId);
      if (disposed) return;
      modelPreferencePendingId = null;
      render();
    } catch (err) {
      if (disposed) return;
      modelPreferencePendingId = null;
      actionError = stringifyError(err);
      render();
    }
  };

  const submitByokSlotSave = async (
    slotKey: LlmSlotKey,
    patch: Parameters<AiModelsPageMount['saveByokSlot']>[1],
  ): Promise<void> => {
    if (
      disposed
      || byokSlotSavePendingKey !== null
      || slotClearPendingKey !== null
    ) return;
    byokSlotSavePendingKey = slotKey;
    actionError = null;
    saveErrors.delete(slotKey);
    render();
    try {
      await api.saveByokSlot(slotKey, patch);
      if (disposed) return;
      byokSlotSavePendingKey = null;
      render();
    } catch (err) {
      if (disposed) return;
      byokSlotSavePendingKey = null;
      if (!(err instanceof AiChangeCancelled)) saveErrors.set(slotKey, stringifyError(err));
      render();
    }
  };

  const submitEmbeddingsSlotSave = async (
    patch: Parameters<AiModelsPageMount['saveEmbeddingsSlot']>[0],
  ): Promise<void> => {
    if (
      disposed
      || embeddingsSlotSavePending
      || slotClearPendingKey !== null
    ) return;
    embeddingsSlotSavePending = true;
    actionError = null;
    saveErrors.delete('embeddings_slot');
    render();
    try {
      await api.saveEmbeddingsSlot(patch);
      if (disposed) return;
      embeddingsSlotSavePending = false;
      render();
    } catch (err) {
      if (disposed) return;
      embeddingsSlotSavePending = false;
      // Under the card's buttons, as on a chat slot — not the page banner.
      saveErrors.set('embeddings_slot', stringifyError(err));
      render();
    }
  };

  const submitTranscriptionSlotSave = async (
    patch: Parameters<AiModelsPageMount['saveTranscriptionSlot']>[0],
  ): Promise<void> => {
    if (
      disposed
      || transcriptionSlotSavePending
      || slotClearPendingKey !== null
    ) return;
    transcriptionSlotSavePending = true;
    actionError = null;
    saveErrors.delete('transcription_slot');
    render();
    try {
      await api.saveTranscriptionSlot(patch);
      // ⚠ The siblings ride the SAME press. They are not fields on the slot,
      // but a person filling in one card should not have to find a second
      // button to make part of it take effect.
      if (transcriptionLanguageDraft !== null) {
        const trimmed = transcriptionLanguageDraft.trim();
        await api.saveTranscriptionLanguage(trimmed.length > 0 ? trimmed : null);
        transcriptionLanguageDraft = null;
      }
      if (transcriptionCapDraft !== null) {
        const trimmed = transcriptionCapDraft.trim();
        const parsed = trimmed.length > 0 ? Number(trimmed) : null;
        // ⛔ A non-numeric entry clears to unlimited rather than throwing: the
        // field is optional, and refusing the whole save because a cap was
        // mistyped would lose the slot edit the person actually came for.
        await api.saveTranscriptionDailyRequests(
          parsed !== null && Number.isFinite(parsed) && parsed > 0 ? parsed : null,
        );
        transcriptionCapDraft = null;
      }
      if (disposed) return;
      transcriptionSlotSavePending = false;
      render();
    } catch (err) {
      if (disposed) return;
      transcriptionSlotSavePending = false;
      // Under the card's buttons, as on a chat slot — not the page banner.
      saveErrors.set('transcription_slot', stringifyError(err));
      render();
    }
  };

  const submitBudgetSave = async (tokens: number): Promise<void> => {
    if (disposed || budgetSavePending) return;
    budgetSavePending = true;
    actionError = null;
    render();
    try {
      await api.setBudget(tokens);
      if (disposed) return;
      budgetSavePending = false;
      render();
    } catch (err) {
      if (disposed) return;
      budgetSavePending = false;
      actionError = stringifyError(err);
      render();
    }
  };

  const submitPromptMutation = async (
    surface: ServerLlmPromptSurface,
    kind: 'save' | 'reset' | 'transport',
    run: () => Promise<void>,
  ): Promise<void> => {
    if (disposed || promptMutationPending.has(surface)) return;
    promptMutationPending.set(surface, kind);
    actionError = null;
    render();
    try {
      await run();
      if (disposed) return;
      promptMutationPending.delete(surface);
      render();
    } catch (err) {
      if (disposed) return;
      promptMutationPending.delete(surface);
      actionError = stringifyError(err);
      render();
    }
  };

  const submitAiPolicyMutation = async (
    action: 'allow' | 'pause' | 'resume',
    run: () => Promise<void>,
  ): Promise<void> => {
    if (disposed || aiPolicyPendingAction !== null) return;
    aiPolicyPendingAction = action;
    actionError = null;
    render();
    try {
      await run();
      if (disposed) return;
      aiPolicyPendingAction = null;
      render();
    } catch (err) {
      if (disposed) return;
      aiPolicyPendingAction = null;
      actionError = stringifyError(err);
      render();
    }
  };

  const submitCatalogMode = async (
    source: ChatModelSourceId,
    mode: ChatCatalogDeliveryMode | null,
  ): Promise<void> => {
    if (disposed || catalogModePending !== null) return;
    catalogModePending = { source, mode };
    actionError = null;
    render();
    try {
      await api.setChatCatalogMode(source, mode);
      if (disposed) return;
      catalogModePending = null;
      render();
    } catch (err) {
      if (disposed) return;
      catalogModePending = null;
      actionError = stringifyError(err);
      render();
    }
  };

  /** D-323 — the install-offers switch, in the chat behaviour section. Its own
   *  read, so it shows whatever the rolling brief's read is doing.
   *  ⛔ D-405 slice 2 (ruling P3): it also holds chat's "Connect your mail" hints, so
   *  its words say so. Off, those stop too, and the owner must be able to read why. */
  const renderInstallOffers = (section: HTMLElement): void => {
    if (installOffersSnapshot === null) return;
    const on = installOffersSnapshot.enabled;
    appendText(
      doc,
      section,
      on
        ? ' When nothing you have installed can do what you ask, chat names packs from the marketplace that could.'
          + ' When you ask about mail, a calendar or files with none connected, it says where to connect one.'
          + ' You install and connect them yourself.'
        : ' Chat does not suggest packs from the marketplace, or where to connect mail, a calendar or files.',
    );
    const button = appendButton(
      doc,
      section,
      installOffersPending ? 'Saving…' : on ? 'Stop suggesting packs' : 'Suggest packs',
      () => {
        void submitInstallOffers(!on);
      },
      [
        [AI_MODELS_INSTALL_OFFERS_ATTR, on ? 'on' : 'off'],
        ['aria-pressed', on ? 'true' : 'false'],
      ],
    );
    if (installOffersPending) {
      button.setAttribute('aria-busy', 'true');
      button.setAttribute('aria-disabled', 'true');
    }
  };

  /** Global chat behaviour. ⛔ ITS OWN SECTION, NOT A PER-SLOT CONTROL. What it
   *  holds changes what EVERY turn carries on EVERY model, including turns with
   *  no paired client at all, so it must not sit beside one slot. ⛔ The
   *  reverse holds too: a per-AI setting (the tool catalog) must not sit HERE,
   *  under copy that says "whichever AI it uses". */
  const renderChatBehaviour = (parent: HTMLElement): void => {
    const section = doc.createElement('section');
    markControl(section, 'chat_behaviour');
    appendHeading(doc, section, 'h3', CONTROL_COPY.chat_behaviour.title);
    appendText(doc, section, CONTROL_COPY.chat_behaviour.body);

    if (chatBehaviour.kind === 'loading') {
      // ⛔ NOT a default-off render: the read may simply not have landed, and
      //   showing "off" for "unknown" misreports the server.
      appendText(doc, section, ' Loading chat behaviour.');
      renderInstallOffers(section);
      parent.appendChild(section);
      return;
    }

    const brief = chatBehaviour.rolling_brief;
    appendText(
      doc,
      section,
      brief
        ? ' Chat keeps a running note of your conversation. Without it, only the last few messages stay in view, so anything you said that no tool can look up would be lost.'
        : ' Chat keeps no running note. Anything you said that no tool can look up is lost once it scrolls past the last few messages.',
    );
    const briefButton = appendButton(
      doc,
      section,
      rollingBriefPending
        ? 'Saving…'
        : brief
          ? 'Stop keeping a running note'
          : 'Keep a running note',
      () => {
        void submitRollingBrief(!brief);
      },
      [
        [AI_MODELS_ROLLING_BRIEF_ATTR, brief ? 'on' : 'off'],
        ['aria-pressed', brief ? 'true' : 'false'],
      ],
    );
    if (rollingBriefPending) {
      briefButton.setAttribute('aria-busy', 'true');
      briefButton.setAttribute('aria-disabled', 'true');
    }
    renderInstallOffers(section);
    parent.appendChild(section);
  };

  const renderModelPreference = (parent: HTMLElement): void => {
    const section = doc.createElement('section');
    markControl(section, 'model_pref');
    appendHeading(doc, section, 'h3', CONTROL_COPY.model_pref.title);
    appendText(doc, section, CONTROL_COPY.model_pref.body);

    if (modelPreference.kind === 'loading') {
      appendText(doc, section, ' Loading current preference.');
    } else if (modelPreference.kind === 'empty') {
      // D-174 R28 Slice A defect fix — resolved-EMPTY (no configured source) is
      // NOT a transient load. Tell the user + jump to Providers (the Preference
      // tab is inert until a source exists there).
      appendText(
        doc,
        section,
        accounts ? ' Choose a model in Providers to get started.' : ' No AI set up yet. Add your own paid key, or a free one.',
      );
      appendButton(
        doc,
        section,
        'Add an AI',
        () => {
          setAiTab('providers');
        },
        [[AI_MODELS_MODEL_PREF_EMPTY_JUMP_ATTR, '']],
      );
    } else {
      const optionsWrap = doc.createElement('div');
      optionsWrap.className = 'ai-models-choice-row';
      for (const option of modelPreference.options) {
        const pendingThis = modelPreferencePendingId === option.id;
        const button = appendButton(
          doc,
          optionsWrap,
          pendingThis
            ? `Selecting ${option.label}…`
            : `${option.selected ? 'Selected: ' : ''}${option.label}`,
          () => {
            void submitModelPreference(option.id);
          },
          [
            [AI_MODELS_MODEL_PREF_BUTTON_ATTR, option.id],
            ['aria-pressed', option.selected ? 'true' : 'false'],
          ],
        );
        if (modelPreferencePendingId !== null) {
          button.setAttribute('aria-disabled', 'true');
        }
        if (pendingThis) button.setAttribute('aria-busy', 'true');
      }
      section.appendChild(optionsWrap);
    }

    const fail = computeFailLoud(modelPreference);
    if (fail !== null) {
      const alert = doc.createElement('div');
      alert.setAttribute(AI_MODELS_FAIL_LOUD_ATTR, '');
      alert.textContent = fail;
      section.appendChild(alert);
    }
    parent.appendChild(section);
  };

  // Lever-2 per-slot (Phase 3) — the per-source chat-catalog delivery-mode
  // control. Gated on `runSetChatCatalogMode`: with no setter wired the
  // control is omitted (the mode stays the server default). Renders an
  // instant-apply `<select>` whose selection is the source's EXPLICIT
  // override, or "Automatic" when unset. The Automatic hint states the SHIPPED
  // default (CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE — the same map the server
  // resolver reads, so the two can't drift); it says "uses", not "always",
  // because an operator CAN override it server-side (`=0` opt-out or an
  // env-global mode), which the webclient can't read.
  // ⛔ THE ONLY PLACE THE CATALOG MODE SHOWS. The server resolves it from the
  // AI a turn runs on, so it is per-source; a global summary under Chat
  // behaviour contradicted these selects and was removed (`chat-behaviour.ts`).
  const renderCatalogModeControl = (
    parent: HTMLElement,
    source: ChatModelSourceId,
  ): void => {
    if (!opts.runSetChatCatalogMode) return;
    const current = getCatalogMode(llmConfig, source);
    const wrap = doc.createElement('label');
    wrap.className = 'ai-models-field';
    appendText(doc, wrap, 'Chat tool catalog');
    const select = doc.createElement('select') as HTMLSelectElement;
    select.setAttribute(AI_MODELS_CATALOG_MODE_SELECT_ATTR, source);
    select.setAttribute(
      'aria-label',
      `${MODEL_SOURCE_DISPLAY_NAME[source]} chat tool catalog`,
    );
    const autoOption = doc.createElement('option') as HTMLOptionElement;
    autoOption.value = '';
    autoOption.textContent = 'Automatic (recommended)';
    select.appendChild(autoOption);
    for (const mode of CHAT_CATALOG_DELIVERY_MODES) {
      const option = doc.createElement('option') as HTMLOptionElement;
      option.value = mode;
      option.textContent = CATALOG_MODE_LABELS[mode];
      select.appendChild(option);
    }
    // Setting `.value` selects the matching <option> in a real browser (and
    // is a plain field in the test's fake DOM). An unset override → the
    // empty-valued Automatic option.
    const renderedValue = catalogModePending?.source === source
      ? catalogModePending.mode
      : current;
    select.value = renderedValue ?? '';
    if (catalogModePending !== null) {
      select.setAttribute('aria-disabled', 'true');
      if (catalogModePending.source === source) {
        select.setAttribute('aria-busy', 'true');
      }
    }
    select.addEventListener('change', () => {
      if (catalogModePending !== null) {
        const ownedValue = catalogModePending.source === source
          ? catalogModePending.mode
          : current;
        select.value = ownedValue ?? '';
        return;
      }
      // Empty value → clear the override (Automatic, `null`); a known mode
      // sets it. A stray non-mode value falls back to a clear, never a throw.
      const mode = isChatCatalogDeliveryMode(select.value) ? select.value : null;
      void submitCatalogMode(source, mode);
    });
    wrap.appendChild(select);
    parent.appendChild(wrap);
    // Per-source hint: what "Automatic" resolves to HERE (the shipped default),
    // so the recommended choice is legible without opening the legend.
    const autoMode = CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE[source];
    const sourceWord = source === 'free_pool' ? 'the free pool' : accounts ? 'this slot' : 'your own paid key';
    const hint = doc.createElement('span');
    hint.className = 'ai-models-hint';
    hint.textContent =
      `This takes effect at once. Automatic uses ${CATALOG_MODE_SHORT[autoMode]} for ${sourceWord}.`;
    parent.appendChild(hint);
    // A collapsed "how to choose" legend explaining each mode. Native
    // <details> — no JS, low visual noise closed, full copy on demand.
    const legend = doc.createElement('details');
    legend.className = 'ai-models-mode-legend';
    const summary = doc.createElement('summary');
    summary.textContent = 'What do these mean?';
    legend.appendChild(summary);
    const dl = doc.createElement('dl');
    for (const mode of CHAT_CATALOG_DELIVERY_MODES) {
      const dt = doc.createElement('dt');
      dt.textContent = CATALOG_MODE_LABELS[mode];
      dl.appendChild(dt);
      const dd = doc.createElement('dd');
      dd.textContent = CATALOG_MODE_LEGEND[mode];
      dl.appendChild(dd);
    }
    legend.appendChild(dl);
    parent.appendChild(legend);
  };

  /** An error under the control that caused it, styled as one. */
  const appendFormError = (parent: HTMLElement, key: string, text: string): HTMLElement => {
    const box = doc.createElement('div');
    box.className = 'ai-models-form-error';
    box.setAttribute(AI_MODELS_FORM_ERROR_ATTR, key);
    box.setAttribute('role', 'alert');
    box.textContent = text;
    parent.appendChild(box);
    return box;
  };

  const renderSlot = (parent: HTMLElement, slotKey: LlmSlotKey): void => {
    const slot = getSlot(llmConfig, slotKey);
    const savingThis = byokSlotSavePendingKey === slotKey;
    const clearingThis = slotClearPendingKey === slotKey;
    const budgetRaw = slot?.daily_budget_tokens;
    const draft = byokSlotDrafts.get(slotKey) ?? {
      provider: asString(slot?.provider),
      providerName: asString(slot?.provider_name),
      model: asString(slot?.model),
      baseUrl: asString(slot?.base_url),
      apiKey: '',
      budget:
        typeof budgetRaw === 'number' && budgetRaw > 0 ? String(budgetRaw) : '',
      contextWindow:
        asPositiveSafeInteger(slot?.context_window_tokens)?.toString() ?? '',
      thinking: thinkingOf(slot),
    };
    const fieldId = (field: string): string => `${slotKey}:${field}`;
    const title = MODEL_SOURCE_DISPLAY_NAME[slotKey];
    const card = doc.createElement('div');
    card.className = 'ai-models-slot';
    card.setAttribute(AI_MODELS_CONTROL_ATTR, slotKey);
    appendHeading(doc, card, 'h3', title);
    renderUsageLine(card, slotKey);
    if (slot || !accounts) {
      appendText(doc, card, slot
        ? ` ${savedSlotSource(slot)} / ${asString(slot.model) || 'model?'}`
        : ' Not set up.');
    }
    if (accounts?.renderSource(card, {
      key: slotKey, label: title, saved: slot,
      probe: probeAccount({ kind: 'slot', slot_key: slotKey }),
      save: (choice) => api.saveByokSlot(slotKey, choice),
      ...(slot ? { clear: () => {
        slotClearDialogKey = slotKey;
        slotClearNeedsInitialFocus = true;
        slotClearNeedsConfirmFocus = false;
        render();
      } } : {}),
    })) {
      if (slot) renderCatalogModeControl(card, slotKey);
      parent.appendChild(card);
      return;
    }
    // The provider's NAME is free text and display only; it is offered only
    // when this server keeps it (an older one would accept and drop it).
    const fieldGrid = appendLayoutGroup(doc, card, 'ai-models-fields');
    const providerName = slotProviderNameSupported
      ? appendInput(doc, fieldGrid, 'Provider', draft.providerName, [
        ['placeholder', 'Groq, OpenRouter, my Ollama…'],
        ['maxlength', '64'],
        [AI_MODELS_SLOT_FIELD_ATTR, fieldId('provider-name')],
        ['aria-label', `${title} provider name`],
      ])
      : null;
    // The PROTOCOL is a choice: it picks the adapter, so free text here was
    // refused at save for anything but the four ids the server speaks.
    const provider = appendProtocolSelect(doc, fieldGrid, SLOT_PROTOCOLS, draft.provider, [
      [AI_MODELS_SLOT_FIELD_ATTR, fieldId('provider')],
      ['aria-label', `${title} protocol`],
    ]);
    const model = appendInput(doc, fieldGrid, 'Model', draft.model, [
      [AI_MODELS_SLOT_FIELD_ATTR, fieldId('model')],
      ['aria-label', `${title} model`],
    ]);
    const baseUrl = appendInput(doc, fieldGrid, 'Base URL', draft.baseUrl, [
      ['placeholder', 'Needed for OpenAI-compatible'],
      [AI_MODELS_SLOT_FIELD_ATTR, fieldId('base-url')],
      ['aria-label', `${title} base URL`],
    ]);
    const apiKey = appendInput(
      doc,
      fieldGrid,
      'API key',
      draft.apiKey,
      [
        ['placeholder', slot?.has_key === true ? 'Leave empty to keep the key you have' : 'Required'],
        [AI_MODELS_SLOT_FIELD_ATTR, fieldId('api-key')],
        ['aria-label', `${title} API key`],
      ],
    );
    // The key never round-trips to the browser (the server redacts it to
    // `has_key`); mask the field so a typed-but-unsaved key isn't shoulder-
    // surfed, and leaving it blank preserves the stored key server-side.
    apiKey.type = 'password';
    // Per-slot daily token budget (D-079/D-094, reinstated). Blank / 0 =
    // unlimited; over budget, the slot stops matching until the next daily
    // reset (enforced in the LLM match layer).
    const budget = appendInput(
      doc,
      fieldGrid,
      'Daily token budget',
      draft.budget,
      [
        ['placeholder', 'Blank = unlimited'],
        ['inputmode', 'numeric'],
        [AI_MODELS_SLOT_FIELD_ATTR, fieldId('daily-budget')],
        ['aria-label', `${title} daily token budget`],
      ],
    );
    budget.type = 'number';
    const contextWindow = appendInput(
      doc,
      fieldGrid,
      'How much it can hold at once',
      draft.contextWindow,
      [
        [AI_MODELS_CONTEXT_WINDOW_INPUT_ATTR, slotKey],
        [AI_MODELS_SLOT_FIELD_ATTR, fieldId('context-window')],
        ['placeholder', 'e.g. 128000'],
        ['inputmode', 'numeric'],
        ['min', '1'],
        ['step', '1'],
        ['aria-label', `${title} context window (tokens)`],
      ],
    );
    contextWindow.type = 'number';
    // D-344 — the model's thinking, sent as its provider's switch on every call through it.
    const thinking = appendSelect(doc, fieldGrid, 'Thinking', draft.thinking, THINKING_OPTIONS, [
      [AI_MODELS_SLOT_FIELD_ATTR, fieldId('thinking')],
      ['aria-label', `${title} thinking`],
    ]);
    const syncDraft = (): void => {
      const previous = byokSlotDrafts.get(slotKey) ?? draft;
      const next = {
        provider: provider.value,
        providerName: providerName?.value ?? draft.providerName,
        model: model.value,
        baseUrl: baseUrl.value,
        apiKey: apiKey.value,
        budget: budget.value,
        contextWindow: contextWindow.value,
        thinking: thinking.value,
      };
      // Display names, budgets, and context limits are not probe inputs.
      if (next.provider !== previous.provider || next.model !== previous.model
        || next.baseUrl !== previous.baseUrl || next.apiKey !== previous.apiKey) {
        invalidateSourceProbe(slotKey);
      }
      byokSlotDrafts.set(slotKey, next);
    };
    for (const input of [
      ...(providerName !== null ? [providerName] : []),
      model,
      baseUrl,
      apiKey,
      budget,
      contextWindow,
    ]) {
      input.addEventListener('input', syncDraft);
      if (savingThis || clearingThis) input.readOnly = true;
    }
    provider.addEventListener('change', syncDraft);
    if (savingThis || clearingThis) provider.disabled = true;
    thinking.addEventListener('change', syncDraft);
    if (savingThis || clearingThis) thinking.disabled = true;
    const draftProblem = (): string | null => sourceDraftProblem(slot, {
      protocol: provider.value,
      model: model.value,
      baseUrl: baseUrl.value,
      apiKey: apiKey.value,
    });
    const actions = appendLayoutGroup(doc, card, 'ai-models-actions');
    const save = appendButton(
      doc,
      actions,
      savingThis ? 'Saving slot…' : 'Save slot',
      () => {
        if (byokSlotSavePendingKey !== null || slotClearPendingKey !== null) return;
        clearSourceAnswers(slotKey);
        const problem = draftProblem();
        if (problem !== null) {
          saveErrors.set(slotKey, problem);
          render();
          return;
        }
        const budgetNum = Number(budget.value);
        const contextWindowTokens = parsePositiveSafeInteger(contextWindow.value);
        void submitByokSlotSave(slotKey, {
          provider: provider.value,
          ...(providerName !== null ? { provider_name: providerName.value } : {}),
          model: model.value,
          ...(apiKey.value.trim().length > 0 ? { api_key: apiKey.value } : {}),
          base_url: baseUrl.value,
          daily_budget_tokens:
            budget.value.trim().length > 0 && Number.isFinite(budgetNum) && budgetNum > 0
              ? budgetNum
              : 0,
          ...(contextWindowTokens !== undefined
            ? { context_window_tokens: contextWindowTokens }
            : {}),
          thinking: thinkingChosen(thinking.value),
        });
      },
      [
        [AI_MODELS_SLOT_SAVE_ATTR, slotKey],
        ['aria-label', `Save ${title}`],
      ],
    );
    if (
      byokSlotSavePendingKey !== null
      || slotClearPendingKey !== null
    ) {
      save.setAttribute('aria-disabled', 'true');
    }
    if (savingThis) save.setAttribute('aria-busy', 'true');
    const clear = appendButton(
      doc,
      actions,
      'Clear slot',
      () => {
        if (
          byokSlotSavePendingKey !== null
          || slotClearPendingKey !== null
        ) return;
        actionError = null;
        slotClearDialogKey = slotKey;
        slotClearNeedsInitialFocus = true;
        slotClearNeedsConfirmFocus = false;
        render();
      },
      [
        [AI_MODELS_SLOT_CLEAR_ATTR, slotKey],
        ['aria-label', `Clear ${title}`],
      ],
    );
    if (
      byokSlotSavePendingKey !== null
      || slotClearPendingKey !== null
    ) {
      clear.setAttribute('aria-disabled', 'true');
    }
    renderProbeControls(
      actions,
      slotKey,
      title,
      { kind: 'slot', slot_key: slotKey },
      () => ({
        provider: provider.value,
        model: model.value,
        // Blank = "use the stored key". The client never HAD the stored key to
        // send, so the server resolves it — see the caller doc.
        ...(apiKey.value.length > 0 ? { api_key: apiKey.value } : {}),
        // Trimmed as Save trims it, so the server's key guard compares the
        // address the slot would be saved with.
        ...(baseUrl.value.trim().length > 0 ? { base_url: baseUrl.value.trim() } : {}),
      }),
      draftProblem,
    );
    // Under ALL the slot's buttons, where the owner is looking after a click —
    // not in the page banner at the top, which is where this used to go.
    const saveError = saveErrors.get(slotKey);
    if (saveError !== undefined) {
      appendFormError(card, `${slotKey}:save`, saveError);
    }
    // Instant-apply per-source catalog-mode control (distinct from the
    // Save-gated slot fields above), placed after the buttons so it reads
    // as its own control.
    renderCatalogModeControl(card, slotKey);
    parent.appendChild(card);
  };

  /** Run one probe and land its verdict in the card.
   *
   *  ⚠ Never throws to the caller. A failed connection is the RESULT the owner
   *  asked for — routing it to the page's `actionError` banner would file it
   *  next to "couldn't save your settings", which is a different kind of
   *  problem with a different fix. A transport failure (the rpc itself could
   *  not be made) is said under the Test button as well: the owner is looking
   *  there after the click, and the banner sat at the top of the section,
   *  unstyled, where it read as part of the page. */
  const submitSlotProbe = async (
    resultKey: string,
    target: AiModelsProbeTarget,
    draft?: {
      provider: string;
      model: string;
      api_key?: string;
      base_url?: string;
    },
  ): Promise<void> => {
    if (disposed || configReadPending || slotProbePendingKey !== null || !opts.runProbeLlmSource) return;
    const sourceVersion = sourceProbeVersions.get(resultKey) ?? 0;
    slotProbePendingKey = resultKey;
    actionError = null;
    slotProbeResults.delete(resultKey);
    probeLocalErrors.delete(resultKey);
    render();
    try {
      const result = await opts.runProbeLlmSource({
        target,
        // A pool row has no editable fields (add/remove, not edit), so it sends
        // no draft and the server probes exactly what is stored.
        ...(draft !== undefined ? { draft } : {}),
      });
      if (disposed || sourceVersion !== (sourceProbeVersions.get(resultKey) ?? 0)) return;
      slotProbeResults.set(resultKey, result);
    } catch (err) {
      if (disposed || sourceVersion !== (sourceProbeVersions.get(resultKey) ?? 0)) return;
      probeLocalErrors.set(resultKey, stringifyError(err));
    } finally {
      if (!disposed) {
        slotProbePendingKey = null;
        render();
      }
    }
  };

  const closeSlotClearDialog = (): void => {
    const slotKey = slotClearDialogKey;
    if (slotKey === null || slotClearPendingKey !== null) return;
    slotClearDialogKey = null;
    slotClearNeedsInitialFocus = false;
    slotClearNeedsConfirmFocus = false;
    slotClearFocusAfterRender = slotKey;
    render();
  };

  const submitSlotClear = async (): Promise<void> => {
    const slotKey = slotClearDialogKey;
    if (
      disposed
      || slotKey === null
      || slotClearPendingKey !== null
      || (slotKey === 'embeddings_slot'
        ? embeddingsSlotSavePending
        : slotKey === 'transcription_slot'
          ? transcriptionSlotSavePending
          : byokSlotSavePendingKey !== null)
    ) return;
    slotClearPendingKey = slotKey;
    actionError = null;
    render();
    try {
      if (slotKey === 'embeddings_slot') {
        await api.clearEmbeddingsSlot();
      } else if (slotKey === 'transcription_slot') {
        await api.clearTranscriptionSlot();
      } else {
        await api.clearByokSlot(slotKey);
      }
      if (disposed) return;
      slotClearPendingKey = null;
      slotClearDialogKey = null;
      slotClearNeedsInitialFocus = false;
      slotClearNeedsConfirmFocus = false;
      slotClearFocusAfterRender = slotKey;
      render();
    } catch (err) {
      if (disposed) return;
      slotClearPendingKey = null;
      actionError = stringifyError(err);
      slotClearNeedsConfirmFocus = true;
      render();
    }
  };

  const renderSlotClearDialog = (parent: HTMLElement): void => {
    const slotKey = slotClearDialogKey;
    if (slotKey === null) return;
    const clearingThis = slotClearPendingKey === slotKey;
    const slotLabel = CLEARABLE_SLOT_DISPLAY_NAME[slotKey];
    const titleId = `recued-ai-models-${slotKey}-clear-title`;
    const bodyId = `recued-ai-models-${slotKey}-clear-body`;

    const overlay = doc.createElement('div');
    overlay.className = 'ai-models-confirm-overlay';
    const panel = doc.createElement('div');
    panel.className = 'ai-models-confirm-dialog';
    panel.setAttribute(AI_MODELS_SLOT_CLEAR_DIALOG_ATTR, slotKey);
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', titleId);
    panel.setAttribute('aria-describedby', bodyId);
    panel.setAttribute('tabindex', '-1');
    if (clearingThis) panel.setAttribute('aria-busy', 'true');

    const title = appendHeading(doc, panel, 'h4', `Clear ${slotLabel}?`);
    title.setAttribute('id', titleId);
    const body = doc.createElement('p');
    body.setAttribute('id', bodyId);
    body.textContent = asRecord(llmConfig?.[slotKey])?.ai_connection_id
      ? 'This clears only this slot. Your account and the other models using it will stay connected.'
      : 'This deletes the settings and the key from this Recued server. '
      + 'You would have to type them in again.';
    panel.appendChild(body);
    if (actionError !== null) {
      const error = doc.createElement('p');
      error.className = 'ai-models-confirm-error';
      error.setAttribute('role', 'alert');
      error.textContent = actionError;
      panel.appendChild(error);
    }

    const actions = doc.createElement('div');
    actions.className = 'ai-models-confirm-actions';
    const cancel = appendButton(
      doc,
      actions,
      'Cancel',
      closeSlotClearDialog,
      [[AI_MODELS_SLOT_CLEAR_CANCEL_ATTR, slotKey]],
    );
    const confirm = appendButton(
      doc,
      actions,
      clearingThis ? 'Clearing slot…' : 'Clear slot',
      () => {
        void submitSlotClear();
      },
      [[AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR, slotKey]],
    );
    if (impactCaller && !clearingThis && (slotKey === 'slot_1' || slotKey === 'slot_2')) {
      appendScheduleImpact(impactCaller, { kind: 'slot', key: slotKey }, panel, confirm);
    }
    if (clearingThis) {
      cancel.setAttribute('aria-disabled', 'true');
      confirm.setAttribute('aria-disabled', 'true');
      confirm.setAttribute('aria-busy', 'true');
    }
    panel.appendChild(actions);
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || clearingThis) return;
      event.preventDefault();
      event.stopPropagation();
      closeSlotClearDialog();
    });
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeSlotClearDialog();
    });
    overlay.appendChild(panel);
    parent.appendChild(overlay);
    renderedSlotClearPanel = panel;
    renderedSlotClearCancel = cancel;
    renderedSlotClearConfirm = confirm;
  };

  // D-174 R28 Slice C — the dedicated embeddings slot card. Mirrors a BYOK
  // slot card (provider / model / key / base_url) but with NO daily-budget
  // or speed fields (embeddings has no tier ladder / budget cutoff), and it
  // routes to the embeddings-only setter. Lives in the Providers tab — it is
  // NOT a chat model-select option (embeddings is recipe/housekeeping-only).
  const renderEmbeddingsSlot = (parent: HTMLElement): void => {
    if (!opts.runGetLLMConfig || !opts.runSetEmbeddingsSlot) {
      const section = doc.createElement('section');
      markControl(section, 'embeddings');
      renderPending(section, 'embeddings');
      parent.appendChild(section);
      return;
    }
    const slot = getEmbeddingsSlot(llmConfig);
    const clearingThis = slotClearPendingKey === 'embeddings_slot';
    const draft = embeddingsSlotDraft ?? {
      provider: asString(slot?.provider),
      providerName: asString(slot?.provider_name),
      model: asString(slot?.model),
      baseUrl: asString(slot?.base_url),
      apiKey: '',
    };
    const card = doc.createElement('div');
    card.className = 'ai-models-slot';
    card.setAttribute(AI_MODELS_CONTROL_ATTR, 'embeddings_slot');
    appendHeading(doc, card, 'h3', 'Embeddings model');
    renderUsageLine(card, 'embeddings_slot');
    appendText(
      doc,
      card,
      slot
        ? ` ${savedSlotSource(slot)} / ${asString(slot.model) || 'model?'}`
        : ' Not set up.',
    );
    // Name and protocol, as on a chat slot. This field took free text the
    // server refused for anything but its four protocol ids, one of which
    // (Anthropic) has no embedding model.
    const fieldGrid = appendLayoutGroup(doc, card, 'ai-models-fields');
    const providerName = slotProviderNameSupported
      ? appendInput(doc, fieldGrid, 'Provider', draft.providerName, [
        ['placeholder', 'Mistral, my Ollama…'],
        ['maxlength', '64'],
        [AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'provider-name'],
        ['aria-label', 'Embeddings slot provider name'],
      ])
      : null;
    const provider = appendProtocolSelect(
      doc,
      fieldGrid,
      DEDICATED_SLOT_PROTOCOLS,
      draft.provider,
      [
        [AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'provider'],
        ['aria-label', 'Embeddings slot protocol'],
      ],
    );
    const model = appendInput(
      doc,
      fieldGrid,
      'Model',
      draft.model,
      [
        ['placeholder', 'e.g. text-embedding-3-small'],
        [AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'model'],
        ['aria-label', 'Embeddings slot model'],
      ],
    );
    const baseUrl = appendInput(doc, fieldGrid, 'Base URL', draft.baseUrl, [
      ['placeholder', 'Needed for OpenAI-compatible'],
      [AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'base-url'],
      ['aria-label', 'Embeddings slot base URL'],
    ]);
    const apiKey = appendInput(
      doc,
      fieldGrid,
      'API key',
      draft.apiKey,
      [
        ['placeholder', slot?.has_key === true ? 'Leave empty to keep the key you have' : 'Required'],
        [AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'api-key'],
        ['aria-label', 'Embeddings slot API key'],
      ],
    );
    // Same handling as the BYOK card: the key never round-trips (server
    // redacts to `has_key`), so mask it; leaving it blank keeps the stored key.
    apiKey.type = 'password';
    const syncDraft = (): void => {
      const previous = embeddingsSlotDraft ?? draft;
      const next = {
        provider: provider.value,
        providerName: providerName?.value ?? draft.providerName,
        model: model.value,
        baseUrl: baseUrl.value,
        apiKey: apiKey.value,
      };
      if (next.provider !== previous.provider || next.model !== previous.model
        || next.baseUrl !== previous.baseUrl || next.apiKey !== previous.apiKey) {
        invalidateSourceProbe('embeddings_slot');
      }
      embeddingsSlotDraft = next;
    };
    for (const input of [...(providerName !== null ? [providerName] : []), model, baseUrl, apiKey]) {
      input.addEventListener('input', syncDraft);
      if (embeddingsSlotSavePending || clearingThis) input.readOnly = true;
    }
    provider.addEventListener('change', syncDraft);
    if (embeddingsSlotSavePending || clearingThis) provider.disabled = true;
    const draftProblem = (): string | null => sourceDraftProblem(
      slot,
      {
        protocol: provider.value,
        model: model.value,
        baseUrl: baseUrl.value,
        apiKey: apiKey.value,
      },
      DEDICATED_SLOT_PROTOCOLS,
    );
    const actions = appendLayoutGroup(doc, card, 'ai-models-actions');
    const save = appendButton(
      doc,
      actions,
      embeddingsSlotSavePending ? 'Saving slot…' : 'Save slot',
      () => {
        if (embeddingsSlotSavePending || slotClearPendingKey !== null) return;
        clearSourceAnswers('embeddings_slot');
        const problem = draftProblem();
        if (problem !== null) {
          saveErrors.set('embeddings_slot', problem);
          render();
          return;
        }
        void submitEmbeddingsSlotSave({
          provider: provider.value,
          ...(providerName !== null ? { provider_name: providerName.value } : {}),
          model: model.value,
          ...(apiKey.value.trim().length > 0 ? { api_key: apiKey.value } : {}),
          base_url: baseUrl.value,
        });
      },
      [
        [AI_MODELS_SLOT_SAVE_ATTR, 'embeddings_slot'],
        ['aria-label', 'Save Embeddings slot'],
      ],
    );
    const clear = appendButton(
      doc,
      actions,
      'Clear slot',
      () => {
        if (embeddingsSlotSavePending || slotClearPendingKey !== null) return;
        actionError = null;
        slotClearDialogKey = 'embeddings_slot';
        slotClearNeedsInitialFocus = true;
        slotClearNeedsConfirmFocus = false;
        render();
      },
      [
        [AI_MODELS_SLOT_CLEAR_ATTR, 'embeddings_slot'],
        ['aria-label', 'Clear Embeddings slot'],
      ],
    );
    if (embeddingsSlotSavePending || slotClearPendingKey !== null) {
      save.setAttribute('aria-disabled', 'true');
      clear.setAttribute('aria-disabled', 'true');
    }
    if (embeddingsSlotSavePending) save.setAttribute('aria-busy', 'true');
    // ⚠ Same button, DIFFERENT probe on the far side: the server sends an
    // `embed` call through the embeddings registry, not a chat completion.
    // What comes back is the vector width, not the chat capability facts.
    renderProbeControls(
      actions,
      'embeddings_slot',
      'Embeddings slot',
      { kind: 'slot', slot_key: 'embeddings_slot' },
      () => ({
        provider: provider.value,
        model: model.value,
        ...(apiKey.value.trim().length > 0 ? { api_key: apiKey.value } : {}),
        // Trimmed as Save trims it, so the server's key guard compares the
        // address the slot would be saved with.
        ...(baseUrl.value.trim().length > 0 ? { base_url: baseUrl.value.trim() } : {}),
      }),
      draftProblem,
    );
    const saveError = saveErrors.get('embeddings_slot');
    if (saveError !== undefined) {
      appendFormError(card, 'embeddings_slot:save', saveError);
    }
    parent.appendChild(card);
  };

  /** D-262 § B1 — the transcription card. Mirrors the embeddings card because
   *  it IS the same shape: one dedicated source, its `model` field carrying the
   *  domain model, never a chat model-select option.
   *
   *  ⚠ `Base URL` is the load-bearing field here, not an advanced extra: it is
   *  what lets a server on a Pi point at a remote endpoint and a server with a
   *  GPU point at a local `whisper.cpp`. */
  const renderTranscriptionSlot = (parent: HTMLElement): void => {
    if (!opts.runGetLLMConfig || !opts.runSetTranscriptionSlot) return;
    const slot = asRecord(llmConfig?.transcription_slot);
    const clearingThis = slotClearPendingKey === 'transcription_slot';
    const draft = transcriptionSlotDraft ?? {
      provider: asString(slot?.provider),
      providerName: asString(slot?.provider_name),
      model: asString(slot?.model),
      baseUrl: asString(slot?.base_url),
      apiKey: '',
    };
    const card = doc.createElement('div');
    card.className = 'ai-models-slot';
    card.setAttribute(AI_MODELS_CONTROL_ATTR, 'transcription_slot');
    appendHeading(doc, card, 'h3', 'Voice transcription');
    renderUsageLine(card, 'transcription_slot');
    appendText(
      doc,
      card,
      slot
        ? ` ${savedSlotSource(slot)} / ${asString(slot.model) || 'model?'}`
        : ' Not set up. Voice notes need this. The microphone stays hidden until you set it.',
    );
    // D-262 § E2.1 — ⛔ SAY WHAT THE CHOICE SENDS, set up or not. The owner ruled
    // audio an accepted way for names to leave BECAUSE the owner chose voice, and
    // this card is where that choice is made (or, after the § B5 derivation,
    // inherited). The text pass that swaps known names for stand-ins cannot
    // touch a recording, so this provider hears everything said in one.
    appendText(
      doc,
      card,
      'Voice notes are sent to this provider as audio, so it hears every name and detail in '
        + 'them. Recued can hide names it knows in text, but not in a recording. To keep '
        + 'recordings on your machine, point this at a Whisper server running there.',
    ).className = 'ai-models-hint';
    // Name and protocol, as on a chat slot. This field took free text the
    // server refused for anything but its four protocol ids, one of which
    // (Anthropic) cannot transcribe.
    const fieldGrid = appendLayoutGroup(doc, card, 'ai-models-fields');
    const providerName = slotProviderNameSupported
      ? appendInput(doc, fieldGrid, 'Provider', draft.providerName, [
        ['placeholder', 'Groq, my own server…'],
        ['maxlength', '64'],
        [AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'provider-name'],
        ['aria-label', 'Transcription slot provider name'],
      ])
      : null;
    const provider = appendProtocolSelect(
      doc,
      fieldGrid,
      DEDICATED_SLOT_PROTOCOLS,
      draft.provider,
      [
        [AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'provider'],
        ['aria-label', 'Transcription slot protocol'],
      ],
    );
    const model = appendInput(doc, fieldGrid, 'Model', draft.model, [
      ['placeholder', 'e.g. gpt-transcribe, whisper-large-v3'],
      [AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'model'],
      ['aria-label', 'Transcription slot model'],
    ]);
    const baseUrl = appendInput(doc, fieldGrid, 'Base URL', draft.baseUrl, [
      ['placeholder', 'Your own, or someone else’s. Both work'],
      [AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'base-url'],
      ['aria-label', 'Transcription slot base URL'],
    ]);
    const apiKey = appendInput(doc, fieldGrid, 'API key', draft.apiKey, [
      ['placeholder', slot?.has_key === true ? 'Leave empty to keep the key you have' : 'Required'],
      [AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'api-key'],
      ['aria-label', 'Transcription slot API key'],
    ]);
    apiKey.type = 'password';
    // D-262 § B6 — ⛔ THE PLACEHOLDER SAYS WHAT EMPTY MEANS rather than filling
    // in a guess. Defaulting this from the browser locale would be a guess
    // wearing the costume of a default: a pinned language makes the provider
    // render speech INTO it, so a wrong value returns fluent nonsense instead
    // of an error, and it would fail exactly the multilingual owner it claims
    // to serve.
    const language = appendInput(
      doc,
      fieldGrid,
      'Spoken language',
      transcriptionLanguageDraft ?? asString(llmConfig?.transcription_language),
      [
        ['placeholder', 'Leave empty and Recued will work it out'],
        [AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'language'],
        ['aria-label', 'Transcription spoken language'],
      ],
    );
    // D-262 § B12.3 — the daily cap, in REQUESTS.
    //
    // ⛔ The label says "calls a day", not "minutes" or "tokens", because that
    // is what is counted. Providers bill by audio seconds, but the multipart
    // endpoints report a duration only in their verbose format and Gemini
    // reports none — a seconds cap would stop counting for one provider and
    // read as generous when it was blind. ⚠ Empty means unlimited, and the
    // placeholder says so rather than showing a number nobody chose.
    const cap = appendInput(
      doc,
      fieldGrid,
      'Most times a day it may be used',
      transcriptionCapDraft ?? (
        typeof llmConfig?.transcription_daily_requests === 'number'
          ? String(llmConfig.transcription_daily_requests)
          : ''
      ),
      [
        ['placeholder', 'Leave empty for no limit'],
        [AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'daily-requests'],
        ['aria-label', 'Transcription daily call limit'],
      ],
    );
    const syncDraft = (): void => {
      const previous = transcriptionSlotDraft ?? draft;
      const next = {
        provider: provider.value,
        providerName: providerName?.value ?? draft.providerName,
        model: model.value,
        baseUrl: baseUrl.value,
        apiKey: apiKey.value,
      };
      // These are the fields sent in a probe draft. Language and limit edits
      // take effect on Save and do not change a pending probe's input.
      if (next.provider !== previous.provider || next.model !== previous.model
        || next.baseUrl !== previous.baseUrl || next.apiKey !== previous.apiKey) {
        invalidateSourceProbe('transcription_slot');
      }
      transcriptionSlotDraft = next;
      transcriptionLanguageDraft = language.value;
      transcriptionCapDraft = cap.value;
    };
    for (const input of [
      ...(providerName !== null ? [providerName] : []),
      model,
      baseUrl,
      apiKey,
      language,
      cap,
    ]) {
      input.addEventListener('input', syncDraft);
      if (transcriptionSlotSavePending || clearingThis) input.readOnly = true;
    }
    provider.addEventListener('change', syncDraft);
    if (transcriptionSlotSavePending || clearingThis) provider.disabled = true;
    const draftProblem = (): string | null => sourceDraftProblem(
      slot,
      {
        protocol: provider.value,
        model: model.value,
        baseUrl: baseUrl.value,
        apiKey: apiKey.value,
      },
      DEDICATED_SLOT_PROTOCOLS,
    );
    const actions = appendLayoutGroup(doc, card, 'ai-models-actions');
    const save = appendButton(
      doc,
      actions,
      transcriptionSlotSavePending ? 'Saving slot…' : 'Save slot',
      () => {
        if (transcriptionSlotSavePending || slotClearPendingKey !== null) return;
        clearSourceAnswers('transcription_slot');
        const problem = draftProblem();
        if (problem !== null) {
          saveErrors.set('transcription_slot', problem);
          render();
          return;
        }
        void submitTranscriptionSlotSave({
          provider: provider.value,
          ...(providerName !== null ? { provider_name: providerName.value } : {}),
          model: model.value,
          ...(apiKey.value.trim().length > 0 ? { api_key: apiKey.value } : {}),
          base_url: baseUrl.value,
        });
      },
      [
        [AI_MODELS_SLOT_SAVE_ATTR, 'transcription_slot'],
        ['aria-label', 'Save Transcription slot'],
      ],
    );
    const clear = appendButton(
      doc,
      actions,
      'Clear slot',
      () => {
        if (transcriptionSlotSavePending || slotClearPendingKey !== null) return;
        actionError = null;
        slotClearDialogKey = 'transcription_slot';
        slotClearNeedsInitialFocus = true;
        slotClearNeedsConfirmFocus = false;
        render();
      },
      [
        [AI_MODELS_SLOT_CLEAR_ATTR, 'transcription_slot'],
        ['aria-label', 'Clear Transcription slot'],
      ],
    );
    if (transcriptionSlotSavePending || slotClearPendingKey !== null) {
      save.setAttribute('aria-disabled', 'true');
      clear.setAttribute('aria-disabled', 'true');
    }
    if (transcriptionSlotSavePending) save.setAttribute('aria-busy', 'true');
    // ⚠ Same button, a THIRD probe on the far side: the server transcribes a
    // bundled clip through the transcription registry. A chat completion sent
    // to a Whisper endpoint reports its 404 as a missing model — true, and
    // useless.
    renderProbeControls(
      actions,
      'transcription_slot',
      'Transcription slot',
      { kind: 'slot', slot_key: 'transcription_slot' },
      () => ({
        provider: provider.value,
        model: model.value,
        ...(apiKey.value.trim().length > 0 ? { api_key: apiKey.value } : {}),
        // Trimmed as Save trims it, so the server's key guard compares the
        // address the slot would be saved with.
        ...(baseUrl.value.trim().length > 0 ? { base_url: baseUrl.value.trim() } : {}),
      }),
      draftProblem,
    );
    const saveError = saveErrors.get('transcription_slot');
    if (saveError !== undefined) {
      appendFormError(card, 'transcription_slot:save', saveError);
    }
    parent.appendChild(card);
  };

  /** D-262 follow-on — one source's spend today, beside the cap that governs
   *  it.
   *
   *  🔑 BESIDE THE KNOB, NOT ON A SEPARATE PAGE. The number and the limit
   *  answer one question together — "have I got room" — and splitting them puts
   *  the feedback on a screen nobody visits while setting the value.
   *
   *  ⛔ UNITS ARE NEVER MERGED. Chat spends tokens, transcription spends calls;
   *  a single "usage" figure would be publishing a conversion nobody performed.
   *  ⚠ And a COOLDOWN is reported separately from being over budget: the
   *  provider said no versus the owner's own limit said no, which resolve
   *  differently — minutes versus midnight. */
  const renderUsageLine = (parent: HTMLElement, sourceId: string): void => {
    const row = llmUsage?.sources.find((entry) => entry.id === sourceId);
    const refreshUsage = (container: HTMLElement) => {
      const refresh = appendButton(doc, container, readingUsage ? 'Refreshing…' : 'Refresh', () => {
        if (readingUsage) return;
        refresh.disabled = true;
        refresh.textContent = 'Refreshing…';
        void readUsage(true);
      });
      refresh.className = 'rq-ai-refresh';
      refresh.setAttribute('aria-label', 'Refresh usage for ' + (row?.label ?? sourceId));
      refresh.disabled = readingUsage;
    };
    if (!row) {
      if (usageUnavailable && sourceId === 'slot_1') {
        appendText(doc, parent, 'Usage could not be refreshed.');
        refreshUsage(parent);
      }
      return;
    }
    const parts: string[] = [];
    const showMeter = row.kind === 'chat_slot' || row.kind === 'pool_entry';
    if (showMeter && row.tokens_today !== undefined) {
      const meter = renderTokenUsage(doc, parent, row.label, llmUsage!.day, row.tokens_today, row.limit, opts.now?.());
      meter.setAttribute(AI_MODELS_USAGE_ATTR, sourceId);
      refreshUsage(meter);
    } else if (row.tokens_today !== undefined) {
      parts.push(row.limit !== undefined
        ? `${row.tokens_today.toLocaleString()} of ${row.limit.toLocaleString()} tokens today`
        : `${row.tokens_today.toLocaleString()} tokens today`);
    }
    if (row.transcription_requests_today !== undefined) {
      parts.push(row.limit !== undefined
        ? `${row.transcription_requests_today} of ${row.limit} calls today`
        : `${row.transcription_requests_today} calls today`);
      const seconds = row.transcription_seconds_today ?? 0;
      // ⚠ "at least" is not hedging — the count is an UNDER-count by
      // construction, because only providers that report a duration
      // contribute. Presenting it as a measurement would be a number the
      // owner could not reconcile with their bill.
      if (seconds > 0) parts.push(`at least ${Math.round(seconds)}s of sound heard`);
    }
    if (row.over_limit && !showMeter) parts.push('you have hit the limit. It starts again at midnight UTC');
    if (row.in_cooldown) parts.push('they are asking you to slow down right now');
    if (parts.length > 0) {
      const line = doc.createElement('p');
      line.className = 'ai-models-usage';
      if (!showMeter) line.setAttribute(AI_MODELS_USAGE_ATTR, sourceId);
      line.textContent = ` ${parts.join(' · ')}`;
      parent.appendChild(line);
    }
    // ⛔ How its last call ended, which is the one place a BACKGROUND call's failure shows: a recipe's
    // AI step or an enrichment that met a retired model used to leave a run-log line and nothing
    // else (2026-11-16). The server sends it only while the source has the model the call was for.
    if (row.last_call !== undefined) {
      const last = doc.createElement('p');
      last.className = 'ai-models-usage';
      last.setAttribute(AI_MODELS_LAST_CALL_ATTR, sourceId);
      last.setAttribute('data-last-call-result', row.last_call.result);
      last.textContent = lastCallText(row.last_call, opts.now?.() ?? Date.now());
      parent.appendChild(last);
    }
  };

  const renderByok = (parent: HTMLElement, key: LlmSlotKey): void => {
    const section = doc.createElement('section');
    // The existing paid-models link opens the first chat slot.
    if (key === 'slot_1') markControl(section, 'byok');
    if (!opts.runGetLLMConfig || !opts.runSetLLMSlot) {
      renderPending(section, 'byok');
    } else {
      renderSlot(section, key);
    }
    parent.appendChild(section);
  };

  const closePoolRemoveDialog = (): void => {
    if (poolRemoveDialogId === null || poolRemovePending) return;
    const id = poolRemoveDialogId;
    poolRemoveDialogId = null;
    poolRemoveNeedsInitialFocus = false;
    poolRemoveNeedsConfirmFocus = false;
    poolFocusAfterRender = { attr: AI_MODELS_POOL_REMOVE_ATTR, value: id };
    render();
  };

  const openPoolRemoveDialog = (id: string): void => {
    if (disposed || poolRemovePending || poolEntryWritePending(id)) return;
    actionError = null;
    poolRemoveDialogId = id;
    poolRemoveNeedsInitialFocus = true;
    poolRemoveNeedsConfirmFocus = false;
    render();
  };

  const submitPoolRemove = async (id: string): Promise<void> => {
    if (
      disposed
      || poolRemovePending
      || poolRemoveDialogId !== id
      || poolEntryWritePending(id)
    ) return;
    poolRemovePending = true;
    poolRemoveNeedsConfirmFocus = false;
    actionError = null;
    render();
    try {
      await api.removeFreePoolEntry(id);
    } catch (err) {
      if (disposed || poolRemoveDialogId !== id) return;
      poolRemovePending = false;
      poolRemoveNeedsConfirmFocus = true;
      actionError = stringifyError(err);
      render();
    }
  };

  /** Test connection — the button plus its verdict, for any probeable source.
   *
   *  One helper for BYOK slots, the embeddings slot, and free-pool rows: they
   *  ask the same question and the answer has the same shape, so three copies
   *  would be three places for the "what does a failure look like" copy to
   *  drift. `readDraft` is absent for a pool row — those have no editable
   *  fields (add/remove, not edit), so there is nothing to probe but what is
   *  already stored.
   *
   *  ⚠ Single-flight across the WHOLE page, not per source: each probe is a
   *  real request against the owner's credential, and a row of Test buttons is
   *  an invitation to fire five at once. */
  const renderProbeControls = (
    parent: HTMLElement,
    resultKey: string,
    label: string,
    /** A function when the target is only known at the click: a new pool
     *  entry's name comes from fields the owner is still filling. */
    target: AiModelsProbeTarget | (() => AiModelsProbeTarget),
    readDraft?: () => {
      provider: string;
      model: string;
      api_key?: string;
      base_url?: string;
    },
    /** What would stop the draft working, checked before anything is sent. */
    validate?: () => string | null,
  ): void => {
    if (!opts.runProbeLlmSource) return;
    const outputElements: HTMLElement[] = [];
    probeOutputElements.set(resultKey, outputElements);
    const probing = slotProbePendingKey === resultKey;
    const test = appendButton(
      doc,
      parent,
      probing ? 'Testing…' : 'Test connection',
      () => {
        if (configReadPending || slotProbePendingKey !== null) return;
        clearSourceAnswers(resultKey);
        const problem = validate?.() ?? null;
        if (problem !== null) {
          probeLocalErrors.set(resultKey, problem);
          slotProbeResults.delete(resultKey);
          render();
          return;
        }
        void submitSlotProbe(
          resultKey,
          typeof target === 'function' ? target() : target,
          readDraft?.(),
        );
      },
      [
        [AI_MODELS_SLOT_TEST_ATTR, resultKey],
        ['aria-label', `Test the ${label} connection`],
      ],
    );
    if (configReadPending || slotProbePendingKey !== null) {
      test.setAttribute('aria-disabled', 'true');
      if (probing) test.setAttribute('aria-busy', 'true');
    }
    const localError = probeLocalErrors.get(resultKey);
    if (localError !== undefined) {
      outputElements.push(appendFormError(parent, `${resultKey}:test`, localError));
    }
    const probeResult = slotProbeResults.get(resultKey);
    if (probeResult === undefined) return;
    const box = doc.createElement('div');
    box.className = 'ai-models-probe';
    box.setAttribute(AI_MODELS_SLOT_TEST_RESULT_ATTR, resultKey);
    box.setAttribute('data-probe-ok', probeResult.ok ? 'true' : 'false');
    // Announced: the verdict arrives after an async round trip with no focus
    // change, so a screen-reader user would otherwise never learn it.
    box.setAttribute('role', 'status');
    const verdict = doc.createElement('p');
    verdict.className = 'ai-models-probe-verdict';
    verdict.textContent = PROBE_VERDICT[probeResult.diagnosis];
    box.appendChild(verdict);
    if (probeResult.ok) {
      // ⚠ Facts are reported ONLY on success — a failed probe learned nothing
      // about them, and a default shown as though it were observed is how a
      // "verified" badge starts lying.
      const facts = doc.createElement('p');
      facts.className = 'ai-models-probe-facts';
      const parts = [`answered in ${probeResult.elapsed_ms} ms`];
      if (probeResult.dimensions !== undefined) {
        parts.push(`${probeResult.dimensions}-dimension vectors`);
      }
      if (probeResult.supports_json === false) {
        // The owner DECLARED this and nothing has ever checked it.
        parts.push('This AI cannot answer in JSON, so Recued will read its plain text instead');
      }
      if (probeResult.accepts_system_role === false) {
        parts.push('This AI has no separate place for instructions, so Recued puts them in the first message');
      }
      facts.textContent = parts.join(' · ');
      box.appendChild(facts);

      const pictureLine = probePictureLine(probeResult);
      if (pictureLine !== null) {
        const pictures = doc.createElement('p');
        pictures.className = 'ai-models-probe-facts';
        pictures.setAttribute(
          AI_MODELS_PROBE_PICTURES_ATTR,
          probeResult.sees_pictures === true
            ? 'sees'
            : probeResult.sees_pictures === false ? 'blind' : 'unknown',
        );
        pictures.textContent = pictureLine;
        box.appendChild(pictures);
      }

      // ⛔⛔ D-262 § B7 — SHOW WHAT IT HEARD. The server returns `transcript`
      // for one stated reason: a `transcription_language` the owner did not
      // mean returns fluent NONSENSE rather than an error, and this is the only
      // surface that can reveal it. Rendering the verdict and the elapsed time
      // and dropping the transcript defeated the whole check — a probe that
      // says "ok, 900 ms" over a slot mis-set to Turkish looks exactly like one
      // that works.
      //
      // ⚠ Shown as a PAIR, never compared. Models, accents and punctuation
      // differ, so an equality check would fail on working slots — and the
      // owner cannot judge a language they do not read on its own, which is
      // precisely the failing case. Side by side, a mismatch is obvious
      // without reading either line.
      if (probeResult.transcript !== undefined) {
        const heard = doc.createElement('dl');
        heard.className = 'ai-models-probe-transcript';
        heard.setAttribute(AI_MODELS_PROBE_TRANSCRIPT_ATTR, 'true');
        const rows: [string, string][] = [];
        if (probeResult.expected_transcript !== undefined) {
          rows.push(['Clip says', probeResult.expected_transcript]);
        }
        rows.push(['Heard', probeResult.transcript]);
        rows.push([
          'Language',
          probeResult.probe_language !== undefined
            ? probeResult.probe_language
            // Absent is a real answer, not a missing one.
            : 'auto-detect',
        ]);
        for (const [label, value] of rows) {
          const dt = doc.createElement('dt');
          dt.textContent = label;
          const dd = doc.createElement('dd');
          dd.textContent = value;
          heard.appendChild(dt);
          heard.appendChild(dd);
        }
        box.appendChild(heard);
      }
    } else if (probeResult.detail !== undefined) {
      const detail = doc.createElement('pre');
      detail.className = 'ai-models-probe-detail';
      detail.textContent = probeResult.detail;
      box.appendChild(detail);
    }
    parent.appendChild(box);
    outputElements.push(box);
  };

  const renderPoolRemoveDialog = (parent: HTMLElement): void => {
    const id = poolRemoveDialogId;
    if (id === null) return;

    const overlay = doc.createElement('div');
    overlay.className = 'ai-models-confirm-overlay';
    const panel = doc.createElement('div');
    panel.className = 'ai-models-confirm-dialog';
    panel.setAttribute(AI_MODELS_POOL_REMOVE_DIALOG_ATTR, id);
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'recued-ai-models-remove-title');
    panel.setAttribute('aria-describedby', 'recued-ai-models-remove-body');
    panel.setAttribute('tabindex', '-1');
    if (poolRemovePending) panel.setAttribute('aria-busy', 'true');

    const title = appendHeading(
      doc,
      panel,
      'h4',
      getPoolEntries(llmConfig).some(entry => entry.id === id && entry.ai_connection_id)
        ? `Remove ${id} from the model pool?` : `Remove ${id} from the free pool?`,
    );
    title.setAttribute('id', 'recued-ai-models-remove-title');
    const body = doc.createElement('p');
    body.setAttribute('id', 'recued-ai-models-remove-body');
    body.textContent = getPoolEntries(llmConfig).some((entry) => entry.id === id && entry.ai_connection_id)
      ? 'This removes the pool entry. Your account and other models using it will stay connected.'
      : 'This deletes the entry and the key from this Recued server. '
      + 'You would have to add them again.';
    panel.appendChild(body);
    if (actionError !== null) {
      const error = doc.createElement('p');
      error.className = 'ai-models-confirm-error';
      error.setAttribute('role', 'alert');
      error.textContent = actionError;
      panel.appendChild(error);
    }

    const actions = doc.createElement('div');
    actions.className = 'ai-models-confirm-actions';
    const cancel = appendButton(
      doc,
      actions,
      'Cancel',
      () => {
        closePoolRemoveDialog();
      },
      [[AI_MODELS_POOL_REMOVE_CANCEL_ATTR, id]],
    );
    const confirm = appendButton(
      doc,
      actions,
      poolRemovePending ? 'Removing…' : 'Remove entry',
      () => {
        void submitPoolRemove(id);
      },
      [[AI_MODELS_POOL_REMOVE_CONFIRM_ATTR, id]],
    );
    if (impactCaller && !poolRemovePending) appendScheduleImpact(impactCaller, { kind: 'pool', id }, panel, confirm);
    if (poolRemovePending) {
      cancel.setAttribute('aria-disabled', 'true');
      confirm.setAttribute('aria-busy', 'true');
    }
    if (poolEntryWritePending(id)) confirm.setAttribute('aria-disabled', 'true');
    panel.appendChild(actions);
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || poolRemovePending) return;
      event.preventDefault();
      event.stopPropagation();
      closePoolRemoveDialog();
    });
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closePoolRemoveDialog();
    });
    overlay.appendChild(panel);
    parent.appendChild(overlay);
    renderedPoolRemovePanel = panel;
    renderedPoolRemoveCancel = cancel;
    renderedPoolRemoveConfirm = confirm;
  };

  const submitFreePoolToggle = async (
    id: string,
    enabled: boolean,
  ): Promise<void> => {
    if (disposed || poolEntryWritePending(id)) return;
    poolTogglePendingTargets.set(id, enabled);
    actionError = null;
    render();
    try {
      await api.setFreePoolEntryEnabled(id, enabled);
      if (disposed) return;
      poolTogglePendingTargets.delete(id);
      render();
    } catch (err) {
      if (disposed) return;
      poolTogglePendingTargets.delete(id);
      if (!(err instanceof AiChangeCancelled)) actionError = stringifyError(err);
      render();
    }
  };

  const submitFreePoolAdd = async (
    entry: Parameters<AiModelsPageMount['addFreePoolApiEntry']>[0] & { id: string },
  ): Promise<void> => {
    if (disposed || freePoolFormPending || poolEntryWritePending(entry.id)) return;
    freePoolFormPending = true;
    freePoolFormPendingId = entry.id;
    actionError = null;
    saveErrors.delete(POOL_FORM_KEY);
    render();
    try {
      await api.addFreePoolApiEntry(entry);
      if (disposed) return;
      freePoolFormPending = false;
      freePoolFormPendingId = null;
      // The form is empty again; a Test started during the write also
      // belongs to the draft that was added, not this fresh form.
      invalidateSourceProbe(POOL_FORM_KEY);
      render();
    } catch (err) {
      if (disposed) return;
      freePoolFormPending = false;
      freePoolFormPendingId = null;
      // Under the form's buttons, where the owner is looking.
      saveErrors.set(POOL_FORM_KEY, stringifyError(err));
      render();
    }
  };

  const submitFreePoolEdit = async (
    id: string,
    patch: Parameters<AiModelsPageMount['saveFreePoolEntry']>[1],
  ): Promise<void> => {
    if (disposed || freePoolFormPending || poolEntryWritePending(id)) return;
    freePoolFormPending = true;
    freePoolFormPendingId = id;
    actionError = null;
    saveErrors.delete(POOL_FORM_KEY);
    render();
    try {
      await api.saveFreePoolEntry(id, patch);
      if (disposed) return;
      freePoolFormPending = false;
      freePoolFormPendingId = null;
      freePoolEdit = null;
      invalidateSourceProbe(POOL_FORM_KEY);
      poolFocusAfterRender = { attr: AI_MODELS_POOL_EDIT_ATTR, value: id };
      render();
    } catch (err) {
      if (disposed) return;
      freePoolFormPending = false;
      freePoolFormPendingId = null;
      if (!(err instanceof AiChangeCancelled)) saveErrors.set(POOL_FORM_KEY, stringifyError(err));
      render();
    }
  };

  const openFreePoolEdit = (entry: FreePoolEntryRecord): void => {
    const id = asString(entry.id);
    if (freePoolFormPending || poolEntryWritePending(id)) return;
    accounts?.reset('pool:' + id);
    freePoolEdit = {
      id,
      draft: {
        id,
        provider: asString(entry.provider),
        model: asString(entry.model),
        apiKey: '',
        baseUrl: asString(entry.base_url),
        contextWindow: asPositiveSafeInteger(entry.context_window_tokens)?.toString() ?? '',
        thinking: thinkingOf(entry),
      },
    };
    clearSourceAnswers(POOL_FORM_KEY);
    invalidateSourceProbe(POOL_FORM_KEY);
    freePoolEditNeedsFocus = true;
    render();
  };

  const renderFreePool = (parent: HTMLElement): void => {
    const section = doc.createElement('section');
    markControl(section, 'free_pool');
    appendHeading(doc, section, 'h3', accounts ? 'Model pool' : CONTROL_COPY.free_pool.title);
    appendText(doc, section, accounts
      ? 'Automatic routing tries free models first. Free pool skips paid models. Choose Connected pool on a scheduled prompt or a goal to use only the accounts you add here.'
      : CONTROL_COPY.free_pool.body);
    if (!opts.runGetLLMConfig || !opts.runUpsertFreePoolEntry) {
      renderPending(section, 'free_pool');
      parent.appendChild(section);
      return;
    }
    // Pool-wide catalog-mode control (one `free_pool` source, not per-entry),
    // at the top of the live section.
    renderCatalogModeControl(section, 'free_pool');
    const entries = getPoolEntries(llmConfig);
    if (entries.length === 0) {
      appendText(doc, section, accounts ? ' No models in this pool yet.' : ' No free ones set up.');
    }
    // An entry being edited that has gone (removed elsewhere) ends the edit.
    if (freePoolEdit !== null && !entries.some((entry) => asString(entry.id) === freePoolEdit?.id)) {
      freePoolEdit = null;
    }
    for (const entry of entries) {
      const id = asString(entry.id);
      const togglePending = poolTogglePendingTargets.has(id);
      const entryWritePending = poolEntryWritePending(id);
      const pendingTarget = poolTogglePendingTargets.get(id);
      const enabling = entry.enabled === false;
      const row = doc.createElement('div');
      row.className = 'ai-models-pool-row';
      row.setAttribute(AI_MODELS_CONTROL_ATTR, `free_pool:${id}`);
      const protocol = asString(entry.provider);
      appendText(
        doc,
        row,
        `${id || 'entry'}: ${protocol.length > 0 ? slotProtocolShortLabel(protocol) : asString(entry.type)} / ${asString(entry.model) || asString(entry.tab)} (${entry.enabled === false ? 'disabled' : 'enabled'})`,
      );
      // D-262 follow-on — a pool entry's `daily_cap_tokens` is enforced by the
      // match resolver; until now nothing showed the number it enforced on.
      renderUsageLine(row, id);
      if (typeof entry.ai_connection_id === 'string') {
        appendText(doc, row, ' · ' + (accounts?.label(entry.ai_connection_id) ?? 'Disconnected account'));
      }
      // T3-AUD-1 — what this provider's FREE tier does with the owner's data,
      // stated where they choose it rather than left in a vendor's terms page
      // they never opened. Renders for a known provider AND for an unreviewed
      // one ("we have not checked" is information); silent only for a local
      // endpoint, where nothing leaves the machine and a warning would be the
      // noise that makes real warnings ignorable.
      const dataUse = !isFreePoolSource(entry) ? 'Uses your connected account’s plan or credits.' : freePoolDataUseNotice(
        resolveFreePoolDataUse({
          provider: asString(entry.provider),
          base_url: asString(entry.base_url),
        }),
      );
      if (dataUse !== undefined) {
        const note = doc.createElement('p');
        note.className = 'ai-models-pool-data-use';
        note.setAttribute(AI_MODELS_CONTROL_ATTR, `free_pool:${id}:data_use`);
        note.textContent = dataUse;
        row.appendChild(note);
      }
      if (id.length === 0) {
        // Only an older server sends one; a current one names it on read.
        // Without this line the row simply had no buttons, and said nothing.
        const note = doc.createElement('p');
        note.className = 'ai-models-pool-unnamed';
        note.textContent =
          'Saved without a name, so it cannot be changed here. '
          + 'After a server update it has one, and can be edited or removed.';
        row.appendChild(note);
      } else {
        const actions = appendLayoutGroup(doc, row, 'ai-models-actions');
        const editingThis = freePoolEdit?.id === id;
        const edit = poolDraftsSupported
          ? appendButton(
            doc,
            actions,
            editingThis ? 'Editing below' : 'Edit',
            () => openFreePoolEdit(entry),
            [
              [AI_MODELS_POOL_EDIT_ATTR, id],
              ['aria-label', `Edit free-pool entry ${id}`],
            ],
          )
          : null;
        const toggle = appendButton(
          doc,
          actions,
          togglePending
            ? pendingTarget === true ? 'Enabling…' : 'Disabling…'
            : enabling ? 'Enable' : 'Disable',
          () => {
            void submitFreePoolToggle(id, enabling);
          },
          [[AI_MODELS_POOL_TOGGLE_ATTR, id]],
        );
        toggle.setAttribute(
          'aria-label',
          `${enabling ? 'Enable' : 'Disable'} free-pool entry ${id}`,
        );
        const remove = appendButton(
          doc,
          actions,
          'Remove',
          () => {
            openPoolRemoveDialog(id);
          },
          [[AI_MODELS_POOL_REMOVE_ATTR, id]],
        );
        remove.setAttribute('aria-label', `Remove free-pool entry ${id}`);
        // No draft: this is the SAVED entry's Test. The form below tests a
        // draft, before it is added or saved.
        renderProbeControls(
          actions,
          `pool:${id}`,
          `free-pool entry ${id}`,
          { kind: 'pool_entry', entry_id: id },
        );
        if (togglePending) {
          toggle.setAttribute('aria-busy', 'true');
        }
        if (entryWritePending) {
          toggle.setAttribute('aria-disabled', 'true');
          remove.setAttribute('aria-disabled', 'true');
        }
        if (edit !== null && (entryWritePending || freePoolFormPending || editingThis)) {
          edit.setAttribute('aria-disabled', 'true');
        }
      }
      section.appendChild(row);
    }
    renderFreePoolForm(section, entries);
    parent.appendChild(section);
    renderPoolRemoveDialog(parent);
  };

  /** One form for adding an entry and for editing one. */
  const renderFreePoolForm = (
    section: HTMLElement,
    entries: ReadonlyArray<FreePoolEntryRecord>,
  ): void => {
    const editing = freePoolEdit;
    const draft = editing?.draft ?? freePoolAddDraft;
    const saved = editing === null
      ? undefined
      : entries.find((entry) => asString(entry.id) === editing.id);
    const takenIds = new Set(
      entries.map((entry) => asString(entry.id)).filter((id) => id.length > 0),
    );
    const labelOf = editing === null ? 'New free-pool entry' : `Free-pool entry ${editing.id}`;
    const form = doc.createElement('div');
    form.className = 'ai-models-add-pool';
    appendHeading(doc, form, 'h4', editing === null ? (accounts ? 'Add a pool model' : 'Add a free one') : `Edit ${editing.id}`);
    const poolKey = editing ? 'pool:' + editing.id : 'pool:add-new';
    if (accounts?.renderSource(form, {
      key: poolKey, label: labelOf, pool: true, saved,
      probe: probeAccount({ kind: 'pool_entry', entry_id: editing?.id ?? suggestFreePoolEntryId({ provider: 'openai' }, takenIds) }),
      save: async (choice) => {
        const { thinking, daily_budget_tokens, ...fields } = choice;
        if (editing) {
          await api.saveFreePoolEntry(editing.id, { ...fields, thinking, daily_cap_tokens: daily_budget_tokens });
          freePoolEdit = null;
          poolFocusAfterRender = { attr: AI_MODELS_POOL_EDIT_ATTR, value: editing.id };
        } else {
          await api.addFreePoolApiEntry({ ...fields, id: '', api_key: '', daily_cap_tokens: daily_budget_tokens,
            ...(thinking ? { thinking } : {}) });
        }
        accounts?.reset(poolKey);
      },
      ...(editing ? { cancel: () => {
        freePoolEdit = null;
        poolFocusAfterRender = { attr: AI_MODELS_POOL_EDIT_ATTR, value: editing.id };
        render();
      } } : {}),
    })) {
      section.appendChild(form);
      return;
    }
    const fieldGrid = appendLayoutGroup(doc, form, 'ai-models-fields');
    // The name is the entry's id, fixed once it is added: Edit, Disable and
    // Remove all address the entry by it.
    const name = editing === null
      ? appendInput(doc, fieldGrid, 'Name', draft.id, [
        [AI_MODELS_POOL_ADD_FIELD_ATTR, 'id'],
        ['aria-label', 'New free-pool entry name'],
        ['placeholder', 'Optional: named from the address, like groq'],
        ['maxlength', '64'],
      ])
      : null;
    const provider = appendProtocolSelect(doc, fieldGrid, SLOT_PROTOCOLS, draft.provider, [
      [AI_MODELS_POOL_ADD_FIELD_ATTR, 'provider'],
      ['aria-label', `${labelOf} protocol`],
    ]);
    const model = appendInput(doc, fieldGrid, 'Model', draft.model, [
      [AI_MODELS_POOL_ADD_FIELD_ATTR, 'model'],
      ['aria-label', `${labelOf} model`],
    ]);
    const key = appendInput(doc, fieldGrid, 'API key', draft.apiKey, [
      [AI_MODELS_POOL_ADD_FIELD_ATTR, 'api-key'],
      ['aria-label', `${labelOf} API key`],
      ['placeholder', editing === null ? 'Required' : 'Leave empty to keep the key you have'],
    ]);
    key.type = 'password';
    const baseUrl = appendInput(doc, fieldGrid, 'Base URL', draft.baseUrl, [
      [AI_MODELS_POOL_ADD_FIELD_ATTR, 'base-url'],
      ['aria-label', `${labelOf} base URL`],
      ['placeholder', 'Needed for OpenAI-compatible'],
    ]);
    const contextWindow = appendInput(
      doc,
      fieldGrid,
      'How much it can hold at once',
      draft.contextWindow,
      [
        [AI_MODELS_CONTEXT_WINDOW_INPUT_ATTR, editing === null ? 'free_pool:new' : `free_pool:${editing.id}`],
        [AI_MODELS_POOL_ADD_FIELD_ATTR, 'context-window'],
        ['placeholder', 'e.g. 128000'],
        ['inputmode', 'numeric'],
        ['min', '1'],
        ['step', '1'],
        [
          'aria-label',
          editing === null
            ? 'How much the new free one can hold at once'
            : `How much free-pool entry ${editing.id} can hold at once`,
        ],
      ],
    );
    contextWindow.type = 'number';
    // D-344 — the model's thinking, as on a slot.
    const thinking = appendSelect(doc, fieldGrid, 'Thinking', draft.thinking, THINKING_OPTIONS, [
      [AI_MODELS_POOL_ADD_FIELD_ATTR, 'thinking'],
      ['aria-label', editing === null ? 'Thinking of the new free one' : `Thinking of free-pool entry ${editing.id}`],
    ]);
    const syncDraft = (): void => {
      const next = {
        id: name?.value ?? draft.id,
        provider: provider.value,
        model: model.value,
        apiKey: key.value,
        baseUrl: baseUrl.value,
        contextWindow: contextWindow.value,
        thinking: thinking.value,
      };
      // The name addresses a new entry; the context limit is not a probe
      // input. Keep the input connected while removing an obsolete answer.
      if (next.id !== draft.id || next.provider !== draft.provider
        || next.model !== draft.model || next.apiKey !== draft.apiKey
        || next.baseUrl !== draft.baseUrl) invalidateSourceProbe(POOL_FORM_KEY);
      Object.assign(draft, next);
    };
    for (const input of [...(name !== null ? [name] : []), model, key, baseUrl, contextWindow]) {
      input.addEventListener('input', syncDraft);
      if (freePoolFormPending) input.readOnly = true;
    }
    provider.addEventListener('change', syncDraft);
    if (freePoolFormPending) provider.disabled = true;
    thinking.addEventListener('change', syncDraft);
    if (freePoolFormPending) thinking.disabled = true;
    // The id a new entry gets: the owner's, or one named from its address.
    const entryId = (): string => {
      if (editing !== null) return editing.id;
      return newPoolEntryId({ id: name?.value ?? '', provider: provider.value, baseUrl: baseUrl.value }, entries);
    };
    const formProblem = (): string | null => {
      if (editing === null) {
        const typed = (name?.value ?? '').trim();
        // An add is not an edit: the server replaces an entry with the same
        // id, key and all.
        if (typed.length > 0 && takenIds.has(typed)) {
          return `There is already an entry named ${typed}. Choose another name.`;
        }
      }
      return sourceDraftProblem(saved, {
        protocol: provider.value,
        model: model.value,
        baseUrl: baseUrl.value,
        apiKey: key.value,
      });
    };
    const actions = appendLayoutGroup(doc, form, 'ai-models-actions');
    const submit = appendButton(
      doc,
      actions,
      editing === null
        ? (freePoolFormPending ? 'Adding entry…' : 'Add API entry')
        : (freePoolFormPending ? 'Saving entry…' : 'Save entry'),
      () => {
        if (freePoolFormPending || poolEntryWritePending(entryId())) return;
        clearSourceAnswers(POOL_FORM_KEY);
        const problem = formProblem();
        if (problem !== null) {
          saveErrors.set(POOL_FORM_KEY, problem);
          render();
          return;
        }
        const contextWindowTokens = parsePositiveSafeInteger(contextWindow.value);
        const fields = {
          provider: provider.value,
          model: model.value,
          api_key: key.value,
          ...(baseUrl.value.trim().length > 0 ? { base_url: baseUrl.value } : {}),
          ...(contextWindowTokens !== undefined
            ? { context_window_tokens: contextWindowTokens }
            : {}),
        };
        const chosen = thinkingChosen(thinking.value);
        if (editing === null) {
          void submitFreePoolAdd({ id: entryId(), ...fields, ...(chosen !== null ? { thinking: chosen } : {}) });
        } else {
          void submitFreePoolEdit(editing.id, { ...fields, thinking: chosen });
        }
      },
      editing === null
        ? [
          [AI_MODELS_POOL_ADD_ATTR, ''],
          ['aria-label', 'Add free-pool API entry'],
        ]
        : [
          [AI_MODELS_POOL_SAVE_ATTR, editing.id],
          ['aria-label', `Save free-pool entry ${editing.id}`],
        ],
    );
    if (freePoolFormPending || (editing !== null && poolEntryWritePending(editing.id))) {
      submit.setAttribute('aria-disabled', 'true');
    }
    if (freePoolFormPending) submit.setAttribute('aria-busy', 'true');
    if (editing !== null) {
      const cancel = appendButton(
        doc,
        actions,
        'Cancel',
        () => {
          if (freePoolFormPending) return;
          freePoolEdit = null;
          clearSourceAnswers(POOL_FORM_KEY);
          invalidateSourceProbe(POOL_FORM_KEY);
          poolFocusAfterRender = { attr: AI_MODELS_POOL_EDIT_ATTR, value: editing.id };
          render();
        },
        [
          [AI_MODELS_POOL_CANCEL_EDIT_ATTR, editing.id],
          ['aria-label', `Stop editing free-pool entry ${editing.id}`],
        ],
      );
      if (freePoolFormPending) cancel.setAttribute('aria-disabled', 'true');
    }
    // Tests the form as it is, before it is added or saved. Only a server that
    // tests pool drafts is asked: an older one answered a new entry with "no
    // free-pool entry" whatever the draft said.
    if (poolDraftsSupported) {
      renderProbeControls(
        actions,
        POOL_FORM_KEY,
        editing === null ? 'new free-pool entry' : `free-pool entry ${editing.id}`,
        () => ({ kind: 'pool_entry', entry_id: entryId() }),
        () => ({
          provider: provider.value,
          model: model.value,
          ...(key.value.length > 0 ? { api_key: key.value } : {}),
          ...(baseUrl.value.trim().length > 0 ? { base_url: baseUrl.value.trim() } : {}),
        }),
        formProblem,
      );
    }
    const saveError = saveErrors.get(POOL_FORM_KEY);
    if (saveError !== undefined) appendFormError(form, `${POOL_FORM_KEY}:save`, saveError);
    section.appendChild(form);
  };

  const renderAiPolicy = (parent: HTMLElement): void => {
    const section = doc.createElement('section');
    markControl(section, 'ai_policy');
    appendHeading(doc, section, 'h3', CONTROL_COPY.ai_policy.title);
    appendText(doc, section, CONTROL_COPY.ai_policy.body);
    if (!opts.runReadHousekeepingConfig || !opts.runWriteHousekeepingConfig) {
      renderPending(section, 'ai_policy');
      parent.appendChild(section);
      return;
    }
    const allow = housekeepingConfig?.allow_byok_background === true;
    appendText(doc, section, ` Spending your paid key on its own: ${allow ? 'allowed' : 'free pool only'}.`);
    const allowButton = appendButton(
      doc,
      section,
      aiPolicyPendingAction === 'allow'
        ? 'Changing…'
        : allow ? 'Do not spend my key on its own' : 'May spend my key on its own',
      () => {
        void submitAiPolicyMutation(
          'allow',
          () => api.setAllowByokBackground(!allow),
        );
      },
      [[AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR, 'background']],
    );
    const pause = housekeepingConfig?.pause_background_ai_until ?? null;
    appendText(
      doc,
      section,
      pause === null
        ? ' AI is not paused.'
        : ` Pause-AI until ${formatClientDateTime(pause, { invalidText: 'unknown time' })}.`,
    );
    const pauseButton = appendButton(
      doc,
      section,
      aiPolicyPendingAction === 'pause' ? 'Pausing AI…' : 'Pause 1h',
      () => {
        void submitAiPolicyMutation(
          'pause',
          () => api.setPauseBackgroundAiUntil(
            (opts.now ?? Date.now)() + 60 * 60 * 1000,
          ),
        );
      },
      [[AI_MODELS_PAUSE_BUTTON_ATTR, '1h']],
    );
    const resumeButton = appendButton(
      doc,
      section,
      aiPolicyPendingAction === 'resume' ? 'Resuming AI…' : 'Resume AI',
      () => {
        void submitAiPolicyMutation(
          'resume',
          () => api.setPauseBackgroundAiUntil(null),
        );
      },
      [[AI_MODELS_PAUSE_BUTTON_ATTR, 'resume']],
    );
    if (aiPolicyPendingAction !== null) {
      allowButton.setAttribute('aria-disabled', 'true');
      pauseButton.setAttribute('aria-disabled', 'true');
      resumeButton.setAttribute('aria-disabled', 'true');
      const activeButton = aiPolicyPendingAction === 'allow'
        ? allowButton
        : aiPolicyPendingAction === 'pause'
          ? pauseButton
          : resumeButton;
      activeButton.setAttribute('aria-busy', 'true');
    }
    parent.appendChild(section);
  };

  /** The System prompts tab — one card per surface.
   *
   *  THE EDITABLE BOX IS BLOCK 1 ONLY: who the model is and what to weigh
   *  ("You are a dental assistant for Dr. Chen. Check the calendar before
   *  answering about appointments."). Recued's core text (the AIOutput wire
   *  contract) and its feature text (tool mechanics, the approvals posture, the
   *  gateway's contract-scoping lines) are composed AROUND it and are not
   *  reachable from here — so the card renders them READ-ONLY underneath. An
   *  owner should be able to SEE everything else the model is told: a fence you
   *  cannot read is indistinguishable from a fence that is not there.
   *
   *  ── The shape, and why it is this one ──────────────────────────────
   *  ONE textarea, `[ Save ] [ Load default ]`, and a status line. Nothing
   *  else sits between the box and its buttons, because everything that used
   *  to made the card read as "load a prompt, save it INTO something":
   *
   *  DD#1 — The wire-role `<select>` is GONE (see {@link describeTransportRole}).
   *  A picker offering `system / user / assistant` next to Save reads as a
   *  destination for the text; it is a provider-compatibility hatch. Saving now
   *  carries the STORED role through untouched, so hiding the control cannot
   *  change anyone's delivery. A role that is already off-default announces
   *  itself in one line and offers the way back — hidden must not mean stuck.
   *
   *  DD#2 — `Load default` is CLIENT-ONLY, and it replaces the old
   *  server-side "Reset to default". The reset is not lost: a save whose text
   *  equals the built-in sends `null` (`saveLlmPrompt`), which is how the
   *  server expresses default, so `Load default` + `Save` IS the reset — with
   *  the built-in visible in the box before it is committed. The old button
   *  wrote to the server on first click with nothing shown and no confirm.
   *
   *  DD#3 — The status line answers "is this what is saved?". The badge says
   *  Default/Customised, which is a property of the ROW; the owner's question
   *  is about the BOX, and the two diverge the moment they type. It is mutated
   *  in place on input rather than re-rendered — see DD#4.
   *
   *  DD#4 — Typing NEVER re-renders (pre-existing invariant, kept): the input
   *  listener writes the draft map and pokes `syncStatus`, both of which touch
   *  live nodes only. A `render()` here would rebuild the textarea and drop the
   *  caret mid-word. */
  const renderPrompts = (parent: HTMLElement): void => {
    if (!opts.runGetLlmPrompts || !opts.runSetLlmPrompt) {
      renderPending(parent, 'prompts');
      return;
    }
    for (const record of llmPrompts) {
      const pendingMutation = promptMutationPending.get(record.surface);
      const copy = PROMPT_SURFACE_COPY[record.surface];
      const draft = promptDrafts.get(record.surface) ?? {
        role_instructions: record.role_instructions,
        role: record.role,
        caller_system_policy:
          record.caller_system_policy ?? DEFAULT_CALLER_SYSTEM_POLICY,
      };
      const currentDraft = (): PromptDraft =>
        promptDrafts.get(record.surface) ?? draft;
      const updateDraft = (patch: Partial<PromptDraft>): PromptDraft => {
        const next = { ...currentDraft(), ...patch };
        promptDrafts.set(record.surface, next);
        return next;
      };
      const section = doc.createElement('section');
      section.className = 'ai-models-prompt';
      section.setAttribute(AI_MODELS_PROMPT_SECTION_ATTR, record.surface);
      const titleId = `recued-ai-models-prompt-${record.surface}-title`;
      section.setAttribute('aria-labelledby', titleId);

      const head = doc.createElement('div');
      head.className = 'ai-models-prompt-head';
      const title = appendHeading(doc, head, 'h3', copy.title);
      title.setAttribute('id', titleId);
      const badge = doc.createElement('span');
      badge.className = 'ai-models-prompt-badge';
      badge.setAttribute(
        AI_MODELS_PROMPT_BADGE_ATTR,
        record.is_default ? 'default' : 'custom',
      );
      badge.textContent = record.is_default ? 'Default' : 'Customised';
      head.appendChild(badge);
      section.appendChild(head);

      const body = doc.createElement('p');
      body.className = 'ai-models-prompt-body';
      body.textContent = copy.body;
      section.appendChild(body);

      const area = doc.createElement('textarea');
      area.className = 'ai-models-prompt-text';
      area.setAttribute(AI_MODELS_PROMPT_TEXT_ATTR, record.surface);
      area.setAttribute('aria-label', `${copy.title} system prompt`);
      area.rows = 8;
      area.spellcheck = false;
      area.value = draft.role_instructions;
      if (pendingMutation !== undefined) area.readOnly = true;
      section.appendChild(area);

      // DD#3 — about the BOX, not the row. The badge above reports whether the
      // SERVER holds an override; this reports whether what you are looking at
      // is that saved text, and the two part company on the first keystroke.
      const status = doc.createElement('p');
      status.className = 'ai-models-prompt-status';
      status.setAttribute(AI_MODELS_PROMPT_STATUS_ATTR, record.surface);
      const syncStatus = (): void => {
        const text = currentDraft().role_instructions;
        status.textContent = text !== record.role_instructions
          ? 'You have not saved yet. Save to make this happen.'
          : record.is_default
            ? 'This is the one Recued comes with. It is in use now.'
            : 'This is yours. It is in use now.';
      };
      syncStatus();
      section.appendChild(status);

      // DD#4 — mutate, never render: a rebuilt textarea loses the caret.
      area.addEventListener('input', () => {
        updateDraft({ role_instructions: area.value });
        syncStatus();
      });

      const controls = doc.createElement('div');
      controls.className = 'ai-models-prompt-controls';

      const save = appendButton(
        doc,
        controls,
        pendingMutation === 'save' ? 'Saving…' : 'Save',
        () => {
          const nextDraft = currentDraft();
          void submitPromptMutation(
            record.surface,
            'save',
            () => api.saveLlmPrompt(record.surface, nextDraft),
          );
        },
        [
          [AI_MODELS_PROMPT_SAVE_ATTR, record.surface],
          ['aria-label', `Save ${copy.title} system prompt`],
        ],
      );
      // DD#2 — puts the built-in in the box and stops. Nothing is written until
      // the owner reads it and presses Save, and Save then sends `null`, so the
      // row is genuinely deleted rather than overwritten with a copy.
      const loadDefault = appendButton(
        doc,
        controls,
        'Use the one Recued comes with',
        () => {
          if (promptMutationPending.has(record.surface)) return;
          updateDraft({ role_instructions: record.default_role_instructions });
          area.value = record.default_role_instructions;
          syncStatus();
        },
        [
          [AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR, record.surface],
          [
            'aria-label',
            `Load the built-in ${copy.title} system prompt into the editor`,
          ],
        ],
      );
      if (pendingMutation !== undefined) {
        save.setAttribute('aria-disabled', 'true');
        loadDefault.setAttribute('aria-disabled', 'true');
        if (pendingMutation === 'save') save.setAttribute('aria-busy', 'true');
      }
      section.appendChild(controls);

      // DD#1 — only when it is off-default, because only then is there anything
      // to tell or undo. A server that never touched it renders nothing here.
      if (record.role !== record.default_role) {
        const transport = doc.createElement('p');
        transport.className = 'ai-models-prompt-transport';
        transport.setAttribute(AI_MODELS_PROMPT_TRANSPORT_ATTR, record.surface);
        appendText(doc, transport, describeTransportRole(record.role));
        const revert = appendButton(
          doc,
          transport,
          pendingMutation === 'transport' ? 'Switching…' : 'Send it as instructions',
          () => {
            void submitPromptMutation(
              record.surface,
              'transport',
              () => api.setPromptDeliveryRoleToDefault(record.surface),
            );
          },
          [
            [AI_MODELS_PROMPT_TRANSPORT_RESET_ATTR, record.surface],
            [
              'aria-label',
              `Deliver the ${copy.title} system prompt as a system message`,
            ],
          ],
        );
        if (pendingMutation !== undefined) {
          revert.setAttribute('aria-disabled', 'true');
          if (pendingMutation === 'transport') {
            revert.setAttribute('aria-busy', 'true');
          }
        }
        section.appendChild(transport);
      }

      // llm_gateway only — what a CALLER's own system message may do. NOT a
      // transport knob and not part of the save form above: it decides whether
      // a stranger's text can sit beside the owner's instructions or replace
      // them outright. It keeps its own heading below the editor's buttons so
      // nothing reads as "save the prompt INTO this".
      if (record.caller_system_policy !== undefined) {
        const policySection = doc.createElement('div');
        policySection.className = 'ai-models-prompt-policy';
        appendHeading(doc, policySection, 'h4', "What the customer writes");
        const policyLabel = doc.createElement('label');
        policyLabel.className = 'ai-models-field';
        const policySelect = doc.createElement('select');
        policySelect.setAttribute(AI_MODELS_PROMPT_POLICY_ATTR, record.surface);
        policySelect.setAttribute(
          'aria-label',
          `${copy.title} customer system prompt policy`,
        );
        for (const policy of CALLER_SYSTEM_POLICIES) {
          const option = doc.createElement('option');
          option.value = policy;
          option.textContent = CALLER_SYSTEM_POLICY_LABELS[policy];
          policySelect.appendChild(option);
        }
        policySelect.value = draft.caller_system_policy;
        if (pendingMutation !== undefined) policySelect.disabled = true;
        policySelect.addEventListener('change', () => {
          const next = CALLER_SYSTEM_POLICIES.includes(
            policySelect.value as ServerLlmCallerSystemPolicy,
          )
            ? policySelect.value as ServerLlmCallerSystemPolicy
            : DEFAULT_CALLER_SYSTEM_POLICY;
          updateDraft({ caller_system_policy: next });
          policyHint.textContent = CALLER_SYSTEM_POLICY_HINTS[next];
        });
        policyLabel.appendChild(policySelect);
        const policyHint = doc.createElement('small');
        policyHint.setAttribute(AI_MODELS_PROMPT_POLICY_HINT_ATTR, record.surface);
        policyHint.textContent =
          CALLER_SYSTEM_POLICY_HINTS[draft.caller_system_policy];
        policyLabel.appendChild(policyHint);
        policySection.appendChild(policyLabel);
        section.appendChild(policySection);
      }

      // Everything the owner CANNOT edit, shown so they know it is there. This
      // is what makes the fence legible instead of merely present.
      const always = doc.createElement('details');
      always.className = 'ai-models-prompt-always';
      always.setAttribute(AI_MODELS_PROMPT_ALWAYS_ATTR, record.surface);
      always.setAttribute(
        'aria-label',
        `${copy.title} always-on prompt text`,
      );
      const summary = doc.createElement('summary');
      summary.textContent =
        'Recued always adds this. You cannot change it. It is how Recued works.';
      summary.setAttribute(
        'aria-label',
        `Show ${copy.title} always-on prompt text`,
      );
      always.appendChild(summary);
      const pre = doc.createElement('pre');
      pre.className = 'ai-models-prompt-always-text';
      pre.textContent = record.always_on_text.join('\n\n');
      always.appendChild(pre);
      section.appendChild(always);

      parent.appendChild(section);
    }
  };

  const renderBudget = (parent: HTMLElement): void => {
    const section = doc.createElement('section');
    markControl(section, 'budget');
    appendHeading(doc, section, 'h3', CONTROL_COPY.budget.title);
    appendText(doc, section, CONTROL_COPY.budget.body);
    const budget = findConfigField(configSchema, 'llm.budget');
    if (!budget || !opts.runGetConfigSchema || !opts.runSetConfigField) {
      renderPending(section, 'budget');
    } else {
      const input = appendInput(
        doc,
        section,
        'Daily tokens',
        // 0 is no limit, as an empty box is here and in every other limit on this page.
        budgetDraft ?? (Number(budget.value) > 0 ? String(budget.value) : ''),
        [['placeholder', 'Leave empty for no limit'], [AI_MODELS_BUDGET_INPUT_ATTR, 'llm.budget']],
      );
      input.type = 'number';
      input.addEventListener('input', () => {
        budgetDraft = input.value;
      });
      if (budgetSavePending) input.readOnly = true;
      const save = appendButton(
        doc,
        section,
        budgetSavePending ? 'Saving budget…' : 'Save budget',
        () => {
          void submitBudgetSave(Number(input.value));
        },
        [[AI_MODELS_BUDGET_SAVE_ATTR, 'llm.budget']],
      );
      if (budgetSavePending) {
        save.setAttribute('aria-disabled', 'true');
        save.setAttribute('aria-busy', 'true');
      }
    }
    parent.appendChild(section);
  };

  const clearSettingReadError = (prefix: string): void => {
    loadErrors = loadErrors.filter((error) => !error.startsWith(prefix));
    if (state === 'error' && loadErrors.length === 0) state = 'ready';
  };
  const clearModelPrefReadError = (order: number): void => {
    if (order < modelPrefReadErrorOrder) return;
    clearSettingReadError('model preference:');
    modelPrefReadErrorOrder = 0;
  };

  /** Persist a known source as Chat's global default. The setup journey calls
   * this immediately after creating slot_1, so it must not depend on a prior
   * preference read having succeeded. The public picker still applies its own
   * configured-option guard below. */
  const persistModelPreference = async (
    sourceId: ChatModelSourceId,
  ): Promise<void> => {
    if (!opts.runSetDefaultModelPref) {
      throw new Error(
        'AI / Models: chat.default_model_pref.set caller is not wired',
      );
    }
    const order = ++modelPrefUpdateOrder;
    const next = await opts.runSetDefaultModelPref({ source_id: sourceId });
    if (disposed) return;
    if (!isChatModelDefaultSnapshotCurrent(null, next)) {
      throw new Error('Invalid model preference timestamp.');
    }
    if (!acceptModelPrefSnapshot(next, order)) return;
    modelPrefVersion += 1;
    clearModelPrefReadError(order);
    recomputeModelPreference();
    render();
  };

  /** Global chat behaviour — write the rolling-brief enable.
   *
   *  ⚠ MIRRORS THE CONFIRMED SERVER RESULT, never the optimistic input: the
   *  server is the authority on the stored value, and echoing the request would
   *  show a toggle as flipped even if the write were coerced or rejected.
   *  Same discipline as `persistModelPreference` above. */
  let rollingBriefPending = false;
  /** ⚠ Single-flight + surfaces the failure. A toggle that silently swallowed a
   *  rejected write would leave the UI showing a state the server never took. */
  const submitRollingBrief = async (enabled: boolean): Promise<void> => {
    if (rollingBriefPending || !opts.runSetRollingBrief) return;
    rollingBriefPending = true;
    actionError = null;
    render();
    try {
      await persistRollingBrief(enabled);
    } catch (err) {
      actionError = stringifyError(err);
    } finally {
      if (!disposed) {
        rollingBriefPending = false;
        render();
      }
    }
  };

  /** D-323 — write the install-offers switch, mirroring the server's answer
   *  (the rolling brief's discipline, above). */
  const submitInstallOffers = async (enabled: boolean): Promise<void> => {
    if (installOffersPending || !opts.runSetInstallOffers) return;
    installOffersPending = true;
    actionError = null;
    render();
    try {
      const next = await opts.runSetInstallOffers({ enabled });
      if (!disposed) {
        installOffersVersion += 1;
        installOffersSnapshot = next;
      }
    } catch (err) {
      actionError = stringifyError(err);
    } finally {
      if (!disposed) {
        installOffersPending = false;
        render();
      }
    }
  };

  const persistRollingBrief = async (enabled: boolean): Promise<void> => {
    if (!opts.runSetRollingBrief) {
      throw new Error('AI / Models: chat.rolling_brief.set caller is not wired');
    }
    const next = await opts.runSetRollingBrief({ enabled });
    if (disposed) return;
    rollingBriefVersion += 1;
    clearSettingReadError('chat behaviour:');
    rollingBriefSnapshot = next;
    recomputeChatBehaviour();
    render();
  };

  const finishChatSetup = (): void => {
    if (disposed) return;
    chatSetupSubmitting = false;
    chatSetupCompleted = true;
    chatSetupError = null;
    chatSetupFieldError = null;
    chatSetupDraft.apiKey = '';
    render();
    opts.onChatSetupComplete?.();
    chatSetupFocusOwner = null;
  };

  const useExistingChatSource = async (
    sourceId: ChatModelSourceId,
  ): Promise<void> => {
    if (chatSetupSubmitting) return;
    chatSetupFocusOwner = captureChatSetupFocusOwner();
    chatSetupSubmitting = true;
    chatSetupError = null;
    render();
    try {
      await persistModelPreference(sourceId);
      finishChatSetup();
    } catch (err) {
      if (disposed) return;
      chatSetupSubmitting = false;
      chatSetupError = stringifyError(err);
      render();
    }
  };

  const saveNewChatSource = async (): Promise<void> => {
    if (chatSetupSubmitting) return;
    chatSetupFocusOwner = captureChatSetupFocusOwner();
    const provider = chatSetupDraft.provider;
    const model = chatSetupDraft.model.trim();
    const apiKey = chatSetupDraft.apiKey.trim();
    const baseUrl = chatSetupDraft.baseUrl.trim();
    if (model.length === 0) {
      chatSetupError = 'Type the name your provider gave you.';
      render();
      return;
    }
    if (apiKey.length === 0) {
      chatSetupError = provider === 'openai-compatible'
        ? `Type a key to connect this AI. ${LOCAL_MODEL_KEY_COPY}`
        : 'Type a key to connect this AI.';
      render();
      return;
    }
    if (provider === 'openai-compatible' && baseUrl.length === 0) {
      chatSetupError = 'Type the address for this AI.';
      render();
      return;
    }
    if (
      provider === 'openai-compatible'
      && !isChatSetupEndpointUrl(baseUrl)
    ) {
      chatSetupError =
        'Type the whole address. It starts with http:// or https://.';
      render();
      return;
    }

    chatSetupSubmitting = true;
    chatSetupError = null;
    chatSetupFieldError = null;
    // No await without a caller to test with: the save then starts in the same turn, as it always did.
    if (opts.runProbeLlmSource !== undefined) {
      chatSetupChecking = true;
      render();
      const refused = await checkNewChatSource(opts.runProbeLlmSource, provider, model, apiKey, baseUrl);
      if (disposed) return;
      chatSetupChecking = false;
      if (refused !== null) {
        chatSetupSubmitting = false;
        chatSetupFieldError = refused;
        chatSetupFocusOwner = {
          attr: refused.field === 'model' ? AI_MODELS_CHAT_SETUP_MODEL_ATTR : AI_MODELS_CHAT_SETUP_KEY_ATTR,
          value: '',
        };
        render();
        return;
      }
    }
    render();
    try {
      await api.saveByokSlot('slot_1', {
        provider,
        model,
        api_key: apiKey,
        // An explicit blank clears a stale custom endpoint. Omitting this
        // field would make saveByokSlot carry slot_1's previous base_url onto
        // a newly selected OpenAI/Anthropic/Google credential.
        base_url: provider === 'openai-compatible' ? baseUrl : '',
        speed: 'fast',
      });
      if (chatSetupFocusOwner !== null) {
        chatSetupFocusOwner = {
          attr: AI_MODELS_CHAT_SETUP_SUBMIT_ATTR,
          value: 'existing',
        };
      }
      // The field-level slot write updates the live manager. Pinning slot_1 as
      // the default is the second and final confirmed write before navigation.
      await persistModelPreference('slot_1');
      finishChatSetup();
    } catch (err) {
      if (disposed) return;
      chatSetupSubmitting = false;
      if (!(err instanceof AiChangeCancelled)) chatSetupError = stringifyError(err);
      render();
    }
  };

  const appendChatSetupExits = (
    parent: HTMLElement,
    includeStartChat: boolean,
  ): void => {
    const actions = doc.createElement('div');
    actions.className = 'ai-models-chat-setup-actions';
    if (includeStartChat) {
      const start = appendLink(
        doc,
        actions,
        'Start chatting',
        opts.chatSetupReturnHref ?? serializeShellRoute('chat', 'start'),
      );
      start.className = 'rx-btn rx-btn-primary';
    }
    const advanced = appendLink(
      doc,
      actions,
      'Advanced settings',
      serializeShellRoute('settings', 'ai-models'),
      [[AI_MODELS_CHAT_SETUP_ADVANCED_ATTR, '']],
    );
    advanced.className = 'rx-btn rx-btn-secondary';
    if (!includeStartChat) {
      const back = appendLink(
        doc,
        actions,
        'Back to Chat',
        opts.chatSetupReturnHref ?? serializeShellRoute('chat'),
      );
      back.className = 'ai-models-chat-setup-back';
    }
    parent.appendChild(actions);
  };

  const renderChatSetup = (parent: HTMLElement): void => {
    const section = doc.createElement('section');
    section.setAttribute(AI_MODELS_CHAT_SETUP_ATTR, '');
    section.className = 'ai-models-chat-setup';
    section.setAttribute('aria-labelledby', 'recued-chat-setup-title');

    const eyebrow = doc.createElement('p');
    eyebrow.className = 'ai-models-chat-setup-eyebrow';
    eyebrow.textContent = 'CHAT SETUP';
    section.appendChild(eyebrow);
    const setupHeading = appendHeading(
      doc,
      section,
      'h3',
      'Connect an AI to start chatting',
    );
    setupHeading.id = 'recued-chat-setup-title';
    const intro = doc.createElement('p');
    intro.className = 'ai-models-chat-setup-intro';
    intro.textContent = accounts
      ? 'Sign in or use an API key, then choose a model. You can change it later.'
      : 'Pick your provider, check the name of the AI, and add your key. You can change everything else later.';
    section.appendChild(intro);

    if (state === 'loading') {
      const status = doc.createElement('div');
      status.setAttribute(AI_MODELS_CHAT_SETUP_STATUS_ATTR, 'loading');
      status.setAttribute('role', 'status');
      status.setAttribute('tabindex', '-1');
      status.textContent = 'Checking how Chat is set up…';
      section.appendChild(status);
      parent.appendChild(section);
      return;
    }

    if (loadErrors.length > 0) {
      const alert = doc.createElement('div');
      alert.setAttribute(AI_MODELS_CHAT_SETUP_ERROR_ATTR, 'load');
      alert.setAttribute('role', 'alert');
      alert.textContent = `Recued could not read all your settings: ${loadErrors.join(' ')}`;
      section.appendChild(alert);
    }
    if (chatSetupError !== null) {
      const alert = doc.createElement('div');
      alert.setAttribute(AI_MODELS_CHAT_SETUP_ERROR_ATTR, 'save');
      alert.setAttribute('role', 'alert');
      alert.textContent = chatSetupError;
      section.appendChild(alert);
    }

    // Never treat an unread config as an empty config: saving slot_1 from that
    // assumption could overwrite a provider the owner cannot currently see.
    const configReadFailed = loadErrors.some(
      (error) => error.startsWith('LLM config:'),
    );
    if (opts.runGetLLMConfig === undefined || configReadFailed) {
      if (opts.runGetLLMConfig === undefined) {
        const alert = doc.createElement('div');
        alert.setAttribute(AI_MODELS_CHAT_SETUP_ERROR_ATTR, 'unavailable');
        alert.setAttribute('role', 'alert');
        alert.textContent =
          'This server cannot read how the AI is set up, so Recued will not change it.';
        section.appendChild(alert);
      } else {
        const retry = appendButton(
          doc,
          section,
          'Try again',
          () => {
            if (state === 'loading') return;
            chatSetupFocusOwner = null;
            chatSetupReadRetryFocusOwner = (doc as Partial<Document>).activeElement === retry ? retry : null;
            void api.refresh();
          },
          [[AI_MODELS_CHAT_SETUP_RETRY_ATTR, '']],
        );
        retry.className = 'rx-btn rx-btn-primary ai-models-chat-setup-submit';
      }
      appendChatSetupExits(section, false);
      parent.appendChild(section);
      return;
    }

    const hasConfiguredSource = isAnyAiSourceConfigured(llmConfig);
    const sources = buildChatModelSourceOptions(llmConfig ?? {});
    const selectedSourceId =
      modelPreference.kind === 'resolved' && modelPreference.matched
        ? modelPreference.source_id
        : null;
    const selectedSource = selectedSourceId === null
      ? null
      : sources.find((source) => source.id === selectedSourceId) ?? null;

    if (chatSetupCompleted || selectedSource !== null) {
      const ready = doc.createElement('div');
      ready.className = 'ai-models-chat-setup-ready';
      ready.setAttribute(AI_MODELS_CHAT_SETUP_STATUS_ATTR, 'ready');
      ready.setAttribute('role', 'status');
      ready.setAttribute('tabindex', '-1');
      appendHeading(doc, ready, 'h4', 'Chat has an AI');
      const detail = doc.createElement('p');
      detail.textContent = selectedSource === null
        ? 'New chats will use it.'
        : `${selectedSource.label} is selected for Chat.`;
      ready.appendChild(detail);
      section.appendChild(ready);
      appendChatSetupExits(section, true);
      parent.appendChild(section);
      focusChatSetupProgress(ready);
      return;
    }

    if (hasConfiguredSource && sources.length > 0 && chatSetupSubmitting) {
      const finishing = doc.createElement('div');
      finishing.setAttribute(AI_MODELS_CHAT_SETUP_STATUS_ATTR, 'saving');
      finishing.setAttribute('role', 'status');
      finishing.setAttribute('tabindex', '-1');
      finishing.textContent = 'Finishing off…';
      section.appendChild(finishing);
      parent.appendChild(section);
      focusChatSetupProgress(finishing);
      return;
    }

    if (hasConfiguredSource && sources.length > 0 && !chatSetupSubmitting) {
      appendHeading(doc, section, 'h4', 'Use one that is already connected');
      const copy = doc.createElement('p');
      copy.className = 'ai-models-chat-setup-helper';
      copy.textContent =
        'Your provider is connected. Chat still needs to know which AI to use.';
      section.appendChild(copy);
      if (
        chatSetupExistingSourceId === null
        || !sources.some((source) => source.id === chatSetupExistingSourceId)
      ) {
        chatSetupExistingSourceId = sources[0]!.id;
      }
      const sourceLabel = doc.createElement('label');
      sourceLabel.className = 'ai-models-field';
      appendText(doc, sourceLabel, 'Chat model');
      const sourceSelect = doc.createElement('select') as HTMLSelectElement;
      sourceSelect.setAttribute(AI_MODELS_CHAT_SETUP_SOURCE_ATTR, '');
      for (const source of sources) {
        const option = doc.createElement('option') as HTMLOptionElement;
        option.value = source.id;
        option.textContent = source.label;
        if (source.id === chatSetupExistingSourceId) {
          option.setAttribute('selected', '');
        }
        sourceSelect.appendChild(option);
      }
      sourceSelect.value = chatSetupExistingSourceId;
      sourceSelect.addEventListener('change', () => {
        if (isChatModelSourceId(sourceSelect.value)) {
          chatSetupExistingSourceId = sourceSelect.value;
        }
      });
      sourceLabel.appendChild(sourceSelect);
      section.appendChild(sourceLabel);
      const useButton = appendButton(
        doc,
        section,
        'Use this one and start chatting',
        () => {
          if (chatSetupExistingSourceId !== null) {
            void useExistingChatSource(chatSetupExistingSourceId);
          }
        },
        [[AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'existing']],
      );
      useButton.className = 'rx-btn rx-btn-primary ai-models-chat-setup-submit';
      if (!opts.runSetDefaultModelPref) useButton.disabled = true;
      appendChatSetupExits(section, false);
      parent.appendChild(section);
      restoreChatSetupFocus(sourceSelect, AI_MODELS_CHAT_SETUP_SOURCE_ATTR);
      restoreChatSetupFocus(useButton, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR);
      return;
    }

    if (accounts?.renderSource(section, {
      key: 'quick', label: 'Chat', quick: true,
      probe: probeAccount({ kind: 'slot', slot_key: 'slot_1' }),
      save: async (choice) => {
        chatSetupSubmitting = true;
        try {
          await api.saveByokSlot('slot_1', { ...choice, speed: 'fast' });
          if (disposed) return;
          await persistModelPreference('slot_1');
          finishChatSetup();
        } catch (error) {
          chatSetupSubmitting = false;
          if (!(error instanceof AiChangeCancelled)) chatSetupError = stringifyError(error);
          throw error;
        }
      },
    })) {
      appendChatSetupExits(section, false);
      parent.appendChild(section);
      return;
    }

    const providerLabel = doc.createElement('label');
    providerLabel.className = 'ai-models-field';
    appendText(doc, providerLabel, 'Provider');
    const providerSelect = doc.createElement('select') as HTMLSelectElement;
    providerSelect.setAttribute(AI_MODELS_CHAT_SETUP_PROVIDER_ATTR, '');
    for (const provider of CHAT_SETUP_PROVIDERS) {
      const option = doc.createElement('option') as HTMLOptionElement;
      option.value = provider.id;
      option.textContent = provider.label;
      if (provider.id === chatSetupDraft.provider) {
        option.setAttribute('selected', '');
      }
      providerSelect.appendChild(option);
    }
    providerSelect.value = chatSetupDraft.provider;
    providerSelect.disabled = chatSetupSubmitting;
    providerLabel.appendChild(providerSelect);
    section.appendChild(providerLabel);
    // The slots are where a provider gets a name, a protocol and a budget,
    // and where a second model goes. This form used to reach them only
    // through a generic "Advanced settings" that opened on another tab.
    const slotsPointer = doc.createElement('p');
    slotsPointer.className = 'ai-models-chat-setup-helper';
    appendText(doc, slotsPointer, 'Another provider, or two models? ');
    appendLink(
      doc,
      slotsPointer,
      'Set up slot 1 and slot 2',
      serializeShellRoute('settings', 'ai-models', 'providers'),
      [[AI_MODELS_CHAT_SETUP_SLOTS_LINK_ATTR, '']],
    );
    section.appendChild(slotsPointer);

    const chosenProvider = CHAT_SETUP_PROVIDERS.find(
      (candidate) => candidate.id === chatSetupDraft.provider,
    )!;
    const modelInput = appendInput(
      doc,
      section,
      'Model',
      chatSetupDraft.model,
      [
        [AI_MODELS_CHAT_SETUP_MODEL_ATTR, ''],
        ['autocomplete', 'off'],
        ['spellcheck', 'false'],
      ],
    );
    modelInput.addEventListener('input', () => {
      chatSetupDraft.model = modelInput.value;
    });
    if (chatSetupSubmitting) modelInput.readOnly = true;
    const modelHint = doc.createElement('span');
    modelHint.className = 'ai-models-chat-setup-helper';
    modelHint.textContent = chosenProvider.modelHint;
    section.appendChild(modelHint);
    /** The provider's refusal of this field when the setup was tested, under the field. */
    const appendFieldError = (field: 'model' | 'key', input: HTMLElement): void => {
      if (chatSetupFieldError?.field !== field) return;
      const alert = doc.createElement('div');
      alert.id = `recued-chat-setup-${field}-error`;
      alert.setAttribute(AI_MODELS_CHAT_SETUP_ERROR_ATTR, field);
      alert.setAttribute('role', 'alert');
      alert.textContent = chatSetupFieldError.message;
      section.appendChild(alert);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', alert.id);
    };
    appendFieldError('model', modelInput);

    const keyInput = appendInput(
      doc,
      section,
      'API key',
      chatSetupDraft.apiKey,
      [
        [AI_MODELS_CHAT_SETUP_KEY_ATTR, ''],
        ['autocomplete', 'off'],
      ],
    );
    keyInput.type = 'password';
    keyInput.addEventListener('input', () => {
      chatSetupDraft.apiKey = keyInput.value;
    });
    if (chatSetupSubmitting) keyInput.readOnly = true;
    const keyHint = doc.createElement('span');
    keyHint.className = 'ai-models-chat-setup-helper';
    keyHint.textContent = chosenProvider.keyHint;
    section.appendChild(keyHint);
    appendFieldError('key', keyInput);

    const baseUrlWrap = doc.createElement('div');
    baseUrlWrap.className = 'ai-models-chat-setup-custom';
    baseUrlWrap.setAttribute(
      'data-active',
      chatSetupDraft.provider === 'openai-compatible' ? 'true' : 'false',
    );
    const baseUrlInput = appendInput(
      doc,
      baseUrlWrap,
      'Base URL',
      chatSetupDraft.baseUrl,
      [
        [AI_MODELS_CHAT_SETUP_BASE_URL_ATTR, ''],
        ['placeholder', 'https://example.com/v1'],
        ['autocomplete', 'url'],
      ],
    );
    baseUrlInput.addEventListener('input', () => {
      chatSetupDraft.baseUrl = baseUrlInput.value;
    });
    if (chatSetupSubmitting) baseUrlInput.readOnly = true;
    section.appendChild(baseUrlWrap);

    const submitOnEnter = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter') return;
      if (event.isComposing) return;
      event.preventDefault();
      void saveNewChatSource();
    };
    modelInput.addEventListener('keydown', submitOnEnter);
    keyInput.addEventListener('keydown', submitOnEnter);
    baseUrlInput.addEventListener('keydown', submitOnEnter);

    providerSelect.addEventListener('change', () => {
      if (!isChatSetupProvider(providerSelect.value)) return;
      const previous = CHAT_SETUP_PROVIDERS.find(
        (provider) => provider.id === chatSetupDraft.provider,
      )!;
      const next = CHAT_SETUP_PROVIDERS.find(
        (provider) => provider.id === providerSelect.value,
      )!;
      const mayReplaceModel =
        chatSetupDraft.model.trim().length === 0
        || chatSetupDraft.model === previous.suggestedModel;
      // A masked credential is easy to overlook. Never carry one across a
      // provider change where it would be bound to a different API host.
      chatSetupDraft.apiKey = '';
      keyInput.value = '';
      chatSetupDraft.provider = next.id;
      if (mayReplaceModel) {
        chatSetupDraft.model = next.suggestedModel;
        modelInput.value = next.suggestedModel;
      }
      keyInput.setAttribute('placeholder', next.keyPlaceholder);
      // The form is not rebuilt on a provider change, so the hints follow it
      // here: a local model's "any word" must not reach an OpenAI owner.
      modelHint.textContent = next.modelHint;
      keyHint.textContent = next.keyHint;
      baseUrlWrap.setAttribute(
        'data-active',
        next.id === 'openai-compatible' ? 'true' : 'false',
      );
    });
    keyInput.setAttribute('placeholder', chosenProvider.keyPlaceholder);

    const save = appendButton(
      doc,
      section,
      chatSetupChecking
        ? 'Checking the AI…'
        : chatSetupSubmitting ? 'Saving setup…' : 'Save and start chatting',
      () => {
        void saveNewChatSource();
      },
      [[AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new']],
    );
    save.className = 'rx-btn rx-btn-primary ai-models-chat-setup-submit';
    save.disabled =
      !opts.runSetLLMSlot
      || !opts.runSetDefaultModelPref;
    if (chatSetupSubmitting) {
      save.setAttribute('aria-disabled', 'true');
      save.setAttribute('aria-busy', 'true');
    }
    if (!opts.runSetLLMSlot || !opts.runSetDefaultModelPref) {
      const unavailable = doc.createElement('p');
      unavailable.className = 'ai-models-chat-setup-helper';
      unavailable.textContent =
        'This server will not let Recued read the settings it needs to finish.';
      section.appendChild(unavailable);
    }
    appendChatSetupExits(section, false);
    parent.appendChild(section);
    restoreChatSetupFocus(providerSelect, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR);
    restoreChatSetupFocus(modelInput, AI_MODELS_CHAT_SETUP_MODEL_ATTR);
    restoreChatSetupFocus(keyInput, AI_MODELS_CHAT_SETUP_KEY_ATTR);
    restoreChatSetupFocus(baseUrlInput, AI_MODELS_CHAT_SETUP_BASE_URL_ATTR);
    restoreChatSetupFocus(save, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR);
  };

  /** Switch the internal sub-view without rebuilding its unsaved form DOM. */
  interface AiTabItem<Id extends string = AiModelsTab> {
    id: Id;
    btn: HTMLButtonElement;
    panel: HTMLElement;
  }
  let aiTabItems: AiTabItem[] = [];

  const ownedFocusAttrs = [
    AI_MODELS_SOURCE_ATTR,
    AI_ACCOUNT_FOCUS,
    AI_MODELS_PROMPT_TEXT_ATTR,
    AI_MODELS_PROMPT_POLICY_ATTR,
    AI_MODELS_PROMPT_SAVE_ATTR,
    AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR,
    AI_MODELS_PROMPT_TRANSPORT_RESET_ATTR,
    AI_MODELS_SLOT_FIELD_ATTR,
    AI_MODELS_EMBEDDINGS_FIELD_ATTR,
    AI_MODELS_TRANSCRIPTION_FIELD_ATTR,
    AI_MODELS_SLOT_SAVE_ATTR,
    AI_MODELS_SLOT_TEST_ATTR,
    AI_MODELS_SLOT_CLEAR_ATTR,
    AI_MODELS_SLOT_CLEAR_CANCEL_ATTR,
    AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR,
    AI_MODELS_POOL_ADD_FIELD_ATTR,
    AI_MODELS_POOL_ADD_ATTR,
    AI_MODELS_POOL_EDIT_ATTR,
    AI_MODELS_POOL_SAVE_ATTR,
    AI_MODELS_POOL_CANCEL_EDIT_ATTR,
    AI_MODELS_POOL_TOGGLE_ATTR,
    AI_MODELS_POOL_REMOVE_ATTR,
    AI_MODELS_POOL_REMOVE_CANCEL_ATTR,
    AI_MODELS_POOL_REMOVE_CONFIRM_ATTR,
    AI_MODELS_CATALOG_MODE_SELECT_ATTR,
    AI_MODELS_MODEL_PREF_BUTTON_ATTR,
    AI_MODELS_ROLLING_BRIEF_ATTR,
    AI_MODELS_INSTALL_OFFERS_ATTR,
    AI_MODELS_BUDGET_INPUT_ATTR,
    AI_MODELS_BUDGET_SAVE_ATTR,
    AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR,
    AI_MODELS_PAUSE_BUTTON_ATTR,
  ] as const;
  interface OwnedFocusSnapshot {
    attr: (typeof ownedFocusAttrs)[number];
    value: string;
    selection: {
      start: number;
      end: number;
      direction: 'forward' | 'backward' | 'none';
    } | null;
  }

  const captureOwnedFocus = (): OwnedFocusSnapshot | null => {
    const active = (doc as Partial<Document>).activeElement as
      | (HTMLElement & {
          selectionStart?: number | null;
          selectionEnd?: number | null;
          selectionDirection?: 'forward' | 'backward' | 'none' | null;
        })
      | null
      | undefined;
    if (active === undefined || active === null) return null;
    for (const attr of ownedFocusAttrs) {
      const value = active.getAttribute?.(attr);
      if (value === null || value === undefined) continue;
      const selection = typeof active.selectionStart === 'number'
        && typeof active.selectionEnd === 'number'
        ? {
            start: active.selectionStart,
            end: active.selectionEnd,
            direction: active.selectionDirection ?? 'none' as const,
          }
        : null;
      return { attr, value, selection };
    }
    return null;
  };

  const restoreOwnedFocus = (snapshot: OwnedFocusSnapshot | null): boolean => {
    if (snapshot === null || typeof dynamicHost.querySelectorAll !== 'function') {
      return false;
    }
    const candidates = dynamicHost.querySelectorAll(`[${snapshot.attr}]`);
    // Each global chat switch has one control. Its marker carries the current
    // on/off state, which can change in the reply without changing the owner.
    const chatSwitch = snapshot.attr === AI_MODELS_ROLLING_BRIEF_ATTR
      || snapshot.attr === AI_MODELS_INSTALL_OFFERS_ATTR;
    for (const candidate of Array.from(candidates)) {
      const element = candidate as HTMLElement & {
        setSelectionRange?: (
          start: number,
          end: number,
          direction?: 'forward' | 'backward' | 'none',
        ) => void;
      };
      if (!chatSwitch && element.getAttribute(snapshot.attr) !== snapshot.value) continue;
      if (snapshot.attr === AI_ACCOUNT_FOCUS && element.matches?.(':disabled')) continue;
      element.focus?.({ preventScroll: true });
      if (
        snapshot.selection !== null
        && typeof element.setSelectionRange === 'function'
      ) {
        const { start, end, direction } = snapshot.selection;
        element.setSelectionRange(start, end, direction);
      }
      return true;
    }
    return false;
  };

  const selectTab = <Id extends string>(items: AiTabItem<Id>[], tab: Id): void => {
    for (const item of items) {
      const active = item.id === tab;
      item.btn.setAttribute('aria-selected', String(active));
      item.btn.setAttribute('tabindex', active ? '0' : '-1');
      item.btn.setAttribute('data-active', String(active));
      item.panel.setAttribute('data-active', String(active));
    }
  };

  const addTab = <Id extends string>(
    strip: HTMLElement, items: AiTabItem<Id>[], id: Id, label: string,
    attr: string, activate: (id: Id) => void,
  ): AiTabItem<Id> => {
    const domId = `recued-ai-models-${id}`;
    const btn = appendButton(doc, strip, label, () => activate(id), [
      [attr, id], ['role', 'tab'], ['id', `${domId}-tab`], ['aria-controls', `${domId}-panel`],
    ]);
    const index = items.length;
    btn.addEventListener('keydown', (event) => {
      let next: number;
      switch (event.key) {
        case 'ArrowRight': next = (index + 1) % items.length; break;
        case 'ArrowLeft': next = (index + items.length - 1) % items.length; break;
        case 'Home': next = 0; break;
        case 'End': next = items.length - 1; break;
        default: return;
      }
      event.preventDefault();
      activate(items[next]!.id);
    });
    const panel = doc.createElement('div');
    panel.className = 'ai-models-tabpanel';
    panel.setAttribute('id', `${domId}-panel`);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `${domId}-tab`);
    const item = { id, btn, panel };
    items.push(item);
    return item;
  };

  type ProviderSource = ClearableSlotKey | 'free_pool';
  let providerSource: ProviderSource = 'slot_1';

  // Summaries describe the server snapshot, never unsaved credentials or a
  // claim that the selected model passed a connection test.
  const sourceSummary = (key: ProviderSource): string => {
    if (!opts.runGetLLMConfig || loadErrors.some(error => error.startsWith('LLM config:'))) return 'Unavailable';
    if (configReadPending || llmConfig === null) return 'Loading…';
    const formKey = key === 'free_pool' ? POOL_FORM_KEY : key;
    if (slotProbePendingKey === formKey || (key === 'free_pool' && slotProbePendingKey?.startsWith('pool:'))) {
      return 'Testing…';
    }
    if (saveErrors.has(formKey)) return 'Save failed';
    if (key === 'free_pool') {
      if (poolRemovePending || freePoolFormPending || poolTogglePendingTargets.size) return 'Updating…';
      const entries = getPoolEntries(llmConfig);
      if (!entries.length) return 'Empty';
      const enabled = entries.filter(entry => entry.enabled !== false).length;
      return `${enabled} of ${entries.length} enabled`;
    }
    if (slotClearPendingKey === key) return 'Clearing…';
    if (byokSlotSavePendingKey === key || (key === 'embeddings_slot' && embeddingsSlotSavePending)
      || (key === 'transcription_slot' && transcriptionSlotSavePending)) return 'Saving…';
    const slot = asRecord(llmConfig[key]);
    return slot ? asString(slot.model) || 'Model missing' : 'Not set up';
  };

  const renderProviders = (parent: HTMLElement): void => {
    const strip = doc.createElement('div');
    strip.className = 'ai-models-sources';
    strip.setAttribute('role', 'tablist');
    strip.setAttribute('aria-label', 'Models and services');
    parent.appendChild(strip);
    const items: AiTabItem<ProviderSource>[] = [];
    const activate = (key: ProviderSource): void => {
      providerSource = key;
      selectTab(items, key);
      const item = items.find(item => item.id === key)!;
      item.btn.focus?.();
      // Keep the switcher in view with the first field on short screens.
      // Only an explicit selection can scroll, never a background redraw.
      const field = item.panel.querySelector?.('input, select');
      if (field && field.getBoundingClientRect().bottom > doc.documentElement.clientHeight) {
        strip.scrollIntoView?.({ block: 'start', inline: 'nearest' });
      }
    };
    const editor = (key: ProviderSource, label: string): HTMLElement => {
      const { btn, panel } = addTab(strip, items, key, label, AI_MODELS_SOURCE_ATTR, activate);
      btn.className = 'ai-models-source';
      const summary = sourceSummary(key);
      const status = appendText(doc, btn, summary);
      status.setAttribute('title', summary);
      const statusId = `recued-ai-models-${key}-summary`;
      status.setAttribute('id', statusId);
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-describedby', statusId);
      parent.appendChild(panel);
      return panel;
    };
    renderByok(editor('slot_1', 'Slot 1 · Fast'), 'slot_1');
    if (opts.runGetLLMConfig && opts.runSetLLMSlot) {
      renderByok(editor('slot_2', 'Slot 2 · Quality'), 'slot_2');
    }
    renderFreePool(editor('free_pool', 'Model pool'));
    renderEmbeddingsSlot(editor('embeddings_slot', 'Embeddings'));
    if (opts.runGetLLMConfig && opts.runSetTranscriptionSlot) {
      renderTranscriptionSlot(editor('transcription_slot', 'Transcription'));
    }
    selectTab(items, providerSource);
    if (comparisonHost) parent.appendChild(comparisonHost);
    renderSlotClearDialog(parent);
  };

  const activateAiTab = (tab: AiModelsTab, focus = false): void => {
    if (tab !== 'providers') comparison?.close();
    aiTab = tab;
    selectTab(aiTabItems, tab);
    if (focus) {
      const btn = aiTabItems.find(item => item.id === tab)?.btn;
      btn?.focus?.({ preventScroll: true });
      if (tab === 'providers') {
        // Returning from Preference can leave the whole editor below the
        // fold. Keep the focused section tabs visible above the draft.
        btn?.parentElement?.scrollIntoView?.({ block: 'start', inline: 'nearest' });
      }
    }
  };

  const setAiTab = (tab: AiModelsTab): void => {
    if (disposed) return;
    activateAiTab(tab, true);
  };

  const render = (): void => {
    if (disposed) return;
    // A read follows its current retry/status owner. Moving elsewhere retires
    // that request for focus before this render replaces the old nodes.
    const readRetryOwned = chatSetupReadRetryFocusOwner !== null
      && (doc as Partial<Document>).activeElement === chatSetupReadRetryFocusOwner;
    if (!readRetryOwned) chatSetupReadRetryFocusOwner = null;
    const ownedFocus = captureOwnedFocus();
    probeOutputElements.clear();
    poolRemoveFocusTrap?.release();
    poolRemoveFocusTrap = null;
    renderedPoolRemovePanel = null;
    renderedPoolRemoveCancel = null;
    renderedPoolRemoveConfirm = null;
    slotClearFocusTrap?.release();
    slotClearFocusTrap = null;
    renderedSlotClearPanel = null;
    renderedSlotClearCancel = null;
    renderedSlotClearConfirm = null;
    const active = (doc as Partial<Document>).activeElement as
      HTMLElement | null | undefined;
    // The cache sub-mount keeps its DOM, but detaching its host below still
    // drops native focus. Restore the same child after re-parenting it.
    const cacheFocus = active != null && cacheHost?.contains?.(active) ? active : null;
    const comparisonFocus = active != null && comparisonHost?.contains?.(active) ? active : null;
    const focusedTab = active !== undefined && active !== null
      ? active.getAttribute?.(AI_MODELS_TAB_ATTR) ?? null
      : null;
    wrapper.setAttribute(AI_MODELS_PAGE_STATE_ATTR, state);
    removeChildren(dynamicHost);
    if (chatSetupMode) {
      renderChatSetup(dynamicHost);
      if (ownedFocus?.attr === AI_ACCOUNT_FOCUS) restoreOwnedFocus(ownedFocus);
      if (readRetryOwned) {
        const target = dynamicHost.querySelector?.<HTMLElement>(
          `[${AI_MODELS_CHAT_SETUP_STATUS_ATTR}="loading"], [${AI_MODELS_CHAT_SETUP_RETRY_ATTR}], `
          + `[${AI_ACCOUNT_FOCUS}], [${AI_MODELS_CHAT_SETUP_PROVIDER_ATTR}], [${AI_MODELS_CHAT_SETUP_SOURCE_ATTR}], `
          + `[${AI_MODELS_CHAT_SETUP_SUBMIT_ATTR}], [${AI_MODELS_CHAT_SETUP_STATUS_ATTR}="ready"]`,
        );
        target?.focus?.({ preventScroll: true });
        chatSetupReadRetryFocusOwner = state === 'loading' || target?.getAttribute(AI_MODELS_CHAT_SETUP_RETRY_ATTR) != null
          ? target ?? null : null;
      }
      return;
    }
    // The settings route already renders the section's "AI / Models"
    // heading (<h2>); the page no longer repeats it as an <h3> (the
    // duplicate-header review finding).
    if (state === 'loading') {
      appendText(doc, dynamicHost, 'Loading your AI settings.');
    }
    if (loadErrors.length > 0) {
      const list = doc.createElement('ul');
      for (const err of loadErrors) {
        const item = doc.createElement('li');
        item.textContent = err;
        list.appendChild(item);
      }
      dynamicHost.appendChild(list);
    }
    if (actionError !== null) {
      const alert = doc.createElement('div');
      alert.setAttribute(AI_MODELS_ACTION_ERROR_ATTR, '');
      alert.setAttribute('role', 'alert');
      alert.textContent = actionError;
      dynamicHost.appendChild(alert);
    }

    // ── Internal sub-view tab strip + one panel per tab ─────────────
    // All panels stay in the DOM; CSS hides the inactive ones off
    // `data-active`, so the page reads as a focused view instead of a
    // long scroll. Mirrors the Housekeeping panel's tab pattern.
    const tabStrip = doc.createElement('nav');
    tabStrip.className = 'ai-models-tabs';
    tabStrip.setAttribute('role', 'tablist');
    tabStrip.setAttribute('aria-label', 'AI / Models sections');
    tabStrip.setAttribute('aria-orientation', 'horizontal');
    aiTabItems = [];
    for (const tab of AI_MODELS_TABS) {
      const { btn, panel } = addTab(tabStrip, aiTabItems, tab.id, tab.label, AI_MODELS_TAB_ATTR, setAiTab);
      btn.className = 'ai-models-tab';
      panel.setAttribute(AI_MODELS_TAB_PANEL_ATTR, tab.id);
    }
    dynamicHost.appendChild(tabStrip);

    // ⛔ Built by LOOKUP against the declared tab list, not by accumulating
    // whatever the loop happened to produce. The map used to be
    // `{} as Record<AiModelsTab, HTMLElement>`, which asserted every tab had a
    // panel — a declared tab with no panel became `undefined` typed as an
    // element, and the failure would surface as a blank tab far from here.
    const panelById = new Map(aiTabItems.map((item) => [item.id, item.panel]));
    const panels = totalRecord(AI_MODELS_TAB_IDS, (id) => {
      const panel = panelById.get(id);
      if (panel === undefined) {
        throw new Error(`ai-models: no panel built for declared tab '${id}'`);
      }
      return panel;
    });
    for (const item of aiTabItems) dynamicHost.appendChild(item.panel);
    activateAiTab(aiTab);

    renderModelPreference(panels.preference);
    renderChatBehaviour(panels.preference);
    renderProviders(panels.providers);
    renderPrompts(panels.prompts);
    if (llmUsage) renderAiBudgetUsage(panels.usage, llmUsage);
    renderAiPolicy(panels.usage);
    renderBudget(panels.usage);
    // The LLM result cache card is a persistent sub-mount — re-parent its
    // host into the Usage panel each render (the sub-mount keeps working).
    if (cacheHost !== null) panels.usage.appendChild(cacheHost);
    if (renderedPoolRemovePanel !== null) {
      poolRemoveFocusTrap = wireFocusTrap({
        document: doc,
        getContainer: () => renderedPoolRemovePanel,
        initialFocus: false,
        restoreFocus: false,
      });
    }
    if (renderedSlotClearPanel !== null) {
      slotClearFocusTrap = wireFocusTrap({
        document: doc,
        getContainer: () => renderedSlotClearPanel,
        initialFocus: false,
        restoreFocus: false,
      });
    }
    let focusRestored = false;
    if (slotClearNeedsInitialFocus) {
      slotClearNeedsInitialFocus = false;
      focusRestored = focusRenderedSlotClearCancel();
    }
    if (!focusRestored && slotClearNeedsConfirmFocus) {
      slotClearNeedsConfirmFocus = false;
      focusRestored = focusRenderedSlotClearConfirm();
    }
    if (poolRemoveNeedsInitialFocus) {
      poolRemoveNeedsInitialFocus = false;
      focusRestored = focusRenderedPoolRemoveCancel();
    }
    if (!focusRestored && poolRemoveNeedsConfirmFocus) {
      poolRemoveNeedsConfirmFocus = false;
      focusRestored = focusRenderedPoolRemoveConfirm();
    }
    // Before the owned-focus restore: the Edit that was pressed is still on
    // the page, and would otherwise keep focus away from the form it opened.
    if (!focusRestored && freePoolEditNeedsFocus) {
      freePoolEditNeedsFocus = false;
      focusRestored = restoreOwnedFocus({
        attr: AI_MODELS_POOL_ADD_FIELD_ATTR,
        value: 'provider',
        selection: null,
      });
      if (!focusRestored && freePoolEdit) {
        focusRestored = restoreOwnedFocus({
          attr: AI_ACCOUNT_FOCUS, value: 'pool:' + freePoolEdit.id + '/authentication', selection: null,
        });
      }
    }
    if (!focusRestored) focusRestored = restoreOwnedFocus(ownedFocus);
    if (!focusRestored && comparisonFocus && aiTab === 'providers') {
      comparisonFocus.focus?.({ preventScroll: true });
      focusRestored = true;
    }
    if (!focusRestored && cacheFocus !== null && aiTab === 'usage') {
      cacheFocus.focus?.({ preventScroll: true });
      focusRestored = true;
    }
    const slotClearFocusKey = slotClearFocusAfterRender;
    slotClearFocusAfterRender = null;
    if (slotClearFocusKey !== null && !focusRestored) {
      focusRestored = restoreOwnedFocus({
        attr: AI_MODELS_SLOT_CLEAR_ATTR,
        value: slotClearFocusKey,
        selection: null,
      });
    }
    const poolFocus = poolFocusAfterRender;
    poolFocusAfterRender = null;
    if (poolFocus !== null && !focusRestored) {
      focusRestored = restoreOwnedFocus({ ...poolFocus, selection: null });
      if (!focusRestored && poolFocus.attr === AI_MODELS_POOL_REMOVE_ATTR) {
        focusRestored = restoreOwnedFocus({
          attr: AI_MODELS_POOL_ADD_ATTR,
          value: '',
          selection: null,
        });
      }
    }
    if (!focusRestored && isAiModelsTab(focusedTab)) {
      aiTabItems.find((item) => item.id === focusedTab)?.btn.focus?.({
        preventScroll: true,
      });
    }
  };

  /** Re-read the prompt state from the server. Called after every write —
   *  `is_default` and the effective prompt are both server-derived, so the
   *  client never guesses them. */
  const reloadLlmPrompts = async (): Promise<void> => {
    if (!opts.runGetLlmPrompts) return;
    const snapshot = await opts.runGetLlmPrompts();
    if (disposed) return;
    llmPrompts = [...snapshot.prompts];
    render();
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    const version = ++refreshVersion;
    const configWriteVersion = llmConfigWriteVersion;
    const modelPrefReadVersion = modelPrefVersion;
    const rollingBriefReadVersion = rollingBriefVersion;
    const installOffersReadVersion = installOffersVersion;
    const isCurrentRefresh = (): boolean => !disposed && version === refreshVersion;
    configReadPending = opts.runGetLLMConfig !== undefined;
    if (configReadPending) {
      // Reads redact stored keys to has_key, so even an unchanged-looking
      // snapshot cannot verify that a prior answer used the current key.
      // Keep drafts editable, but require an explicit Test after this read.
      // An actual in-flight provider request retains its single-flight lock.
      invalidateProbeAnswers();
    }
    state = 'loading';
    loadErrors = [];
    modelPrefReadErrorOrder = 0;
    render();
    const tasks: Array<Promise<void>> = [];
    if (!chatSetupMode && opts.runGetLlmPrompts) {
      tasks.push(
        opts.runGetLlmPrompts()
          .then((snapshot) => {
            if (!isCurrentRefresh()) return;
            llmPrompts = [...snapshot.prompts];
          })
          .catch((err) => {
            if (!isCurrentRefresh()) return;
            loadErrors.push(`system prompts: ${stringifyError(err)}`);
          }),
      );
    }
    if (opts.runGetDefaultModelPref) {
      const order = ++modelPrefUpdateOrder;
      // Reads requested after a pending save may answer later with newer
      // state or a current failure. Reads issued before the confirmed
      // change are superseded; timestamp/order checks still reject old data.
      const isCurrentModelPrefRead = (): boolean => isCurrentRefresh()
        && (modelPrefReadVersion === modelPrefVersion || order >= modelPrefSnapshotOrder);
      tasks.push(
        opts.runGetDefaultModelPref()
          .then((snapshot) => {
            if (!isCurrentModelPrefRead()) return;
            if (!isChatModelDefaultSnapshotCurrent(null, snapshot)) {
              throw new Error('Invalid model preference timestamp.');
            }
            acceptModelPrefSnapshot(snapshot, order);
          })
          .catch((err) => {
            if (!isCurrentModelPrefRead()) return;
            modelPrefReadErrorOrder = order;
            loadErrors.push(`model preference: ${stringifyError(err)}`);
          }),
      );
    }
    if (opts.runGetInstallOffers) {
      tasks.push(
        opts.runGetInstallOffers()
          .then((snapshot) => {
            if (!isCurrentRefresh() || installOffersReadVersion !== installOffersVersion) return;
            installOffersSnapshot = typeof snapshot?.enabled === 'boolean' ? snapshot : null;
          })
          // A server from before D-323 has no such setting: no control, and
          // nothing to report as an error.
          .catch(() => undefined),
      );
    }
    if (opts.runGetRollingBrief) {
      tasks.push(
        opts.runGetRollingBrief()
          .then((snapshot) => {
            if (!isCurrentRefresh() || rollingBriefReadVersion !== rollingBriefVersion) return;
            rollingBriefSnapshot = snapshot;
          })
          .catch((err) => {
            if (!isCurrentRefresh() || rollingBriefReadVersion !== rollingBriefVersion) return;
            // ⛔ A FAILED READ LEAVES THE SNAPSHOT NULL, so the projection stays
            //   'loading' and the control renders as unknown. Defaulting to
            //   `false` here would show the brief as OFF on a server where it is
            //   ON — the same "0 tokens vs we could not ask" confusion the usage
            //   read avoids one block below.
            loadErrors.push(`chat behaviour: ${stringifyError(err)}`);
          }),
      );
    }
    if (opts.runGetLLMConfig) {
      tasks.push(
        opts.runGetLLMConfig()
          .then((snapshot) => {
            if (!isCurrentRefresh() || configWriteVersion !== llmConfigWriteVersion) return;
            llmConfig = cloneConfig(snapshot.config);
            slotProviderNameSupported = snapshot.supports?.slot_provider_name === true;
            poolDraftsSupported = snapshot.supports?.pool_entry_drafts === true;
            impactCaller = snapshot.supports?.schedule_impact ? opts.aiAccountsCaller : undefined;
            if (snapshot.supports?.ai_accounts && opts.aiAccountsCaller) {
              // Slot and pool edits update the local config between account list reads.
              accounts ??= createAiAccountUi(doc, opts.aiAccountsCaller, render, id => [
                ...(['slot_1', 'slot_2'] as const).filter(key => getSlot(llmConfig, key)?.ai_connection_id === id),
                ...getPoolEntries(llmConfig).filter(entry => entry.ai_connection_id === id).map(entry => 'pool:' + entry.id),
              ]);
              return accounts.load();
            }
            accounts?.dispose();
            accounts = undefined;
          })
          .catch((err) => {
            if (!isCurrentRefresh() || configWriteVersion !== llmConfigWriteVersion) return;
            loadErrors.push(`LLM config: ${stringifyError(err)}`);
          }),
      );
    }
    if (opts.runGetLLMUsage) tasks.push(readUsage(false));
    if (!chatSetupMode && opts.runGetConfigSchema) {
      tasks.push(
        opts.runGetConfigSchema()
          .then((snapshot) => {
            if (!isCurrentRefresh()) return;
            configSchema = [...snapshot.schema];
          })
          .catch((err) => {
            if (!isCurrentRefresh()) return;
            loadErrors.push(`config schema: ${stringifyError(err)}`);
          }),
      );
    }
    if (!chatSetupMode && opts.runReadHousekeepingConfig) {
      tasks.push(
        opts.runReadHousekeepingConfig()
          .then((snapshot) => {
            if (!isCurrentRefresh()) return;
            housekeepingConfig = snapshot;
          })
          .catch((err) => {
            if (!isCurrentRefresh()) return;
            loadErrors.push(`How Recued may use AI: ${stringifyError(err)}`);
          }),
      );
    }
    await Promise.all(tasks);
    if (!isCurrentRefresh()) return;
    configReadPending = false;
    // Both the default snapshot + the LLM config have settled — derive the
    // picker model from BOTH (the options are the configured sources).
    recomputeModelPreference();
    // Global chat behaviour: the brief snapshot has landed (or failed) by here.
    recomputeChatBehaviour();
    state = loadErrors.length > 0 ? 'error' : 'ready';
    render();
  };

  // D-174 R28 — apply a just-written config locally AFTER the server
  // confirmed the field-level write. Re-derives the default picker since a
  // source may have appeared / disappeared, changing the selection match.
  // (Writes go through the field-level `runSetLLMSlot` / `runUpsert…` /
  // `runRemove…` callers; this only mirrors the confirmed result in the UI.)
  const commitLocal = (next: LlmConfigRecord): void => {
    // A read begun before this confirmed write must not restore its old
    // snapshot (or report its failure against the newly saved config).
    llmConfigWriteVersion += 1;
    // Re-read limits after a write, including a new credential on the same
    // source. An earlier usage request cannot restore the old budget.
    llmUsage = null;
    void readUsage(true);
    llmConfig = cloneConfig(next);
    recomputeModelPreference();
    render();
  };

  const api: AiModelsPageMount = {
    getState: () => ({
      state,
      modelPreference,
      chatBehaviour,
      llmConfig: llmConfig === null ? null : cloneConfig(llmConfig),
      configSchema: [...configSchema],
      housekeepingConfig,
      llmPrompts: [...llmPrompts],
      loadErrors: [...loadErrors],
      failLoud: computeFailLoud(modelPreference),
    }),
    refresh: () => {
      pendingLoad = refresh();
      return pendingLoad;
    },
    whenLoaded: () => pendingLoad,
    hasInFlightWork: hasAiModelsInFlightWork,
    closeModelComparison: () => comparison?.close(),
    setModelPreference: async (sourceId) => {
      // D-174 R28 Slice A — the picker and the rpc both speak `source_id`, so
      // we persist the chosen id directly (no layer/hint round-trip; the server
      // resolves source_id → {layer, model_hint} live). Guard against a stale id
      // (the source vanished between render + click).
      const known =
        modelPreference.kind === 'resolved'
        && modelPreference.options.some((o) => o.id === sourceId);
      if (!known) return;
      await persistModelPreference(sourceId);
    },
    saveByokSlot: async (slotKey, patch) => {
      if (!opts.runSetLLMSlot) {
        throw new Error('AI / Models: server.setLLMSlot caller is not wired');
      }
      invalidateSourceProbe(slotKey);
      const current = getSlot(llmConfig, slotKey) ?? {};
      // `current` is the REDACTED slot (carries `has_key`, never `api_key`).
      // Strip the wire-only fields so they don't ride back to the server.
      const carry = { ...current };
      delete carry.has_key;
      delete carry.api_key;
      delete carry.ai_connection_id;
      delete carry.ai_connection_status;
      const nextSlot: LlmSlotRecord = {
        ...carry,
        ...(patch.ai_connection_id ? { ai_connection_id: patch.ai_connection_id } : {}),
        provider: patch.provider.trim(),
        model: patch.model.trim(),
        // Blank => empty string: the server PRESERVES the existing key (the
        // secret never crossed the wire so we can't echo it). A typed value
        // sets the new key.
        api_key:
          patch.api_key !== undefined && patch.api_key.trim().length > 0
            ? patch.api_key
            : '',
        speed: patch.speed ?? (slotKey === 'slot_1' ? 'fast' : 'thinking'),
        supports_json: patch.supports_json ?? asBoolean(current.supports_json, true),
      };
      // `carry` brought the stored name along; a patch that names the field
      // decides it, so clearing the field in the form clears the name.
      if (patch.provider_name !== undefined) {
        const name = patch.provider_name.trim();
        if (name.length > 0) nextSlot.provider_name = name;
        else delete nextSlot.provider_name;
      }
      if (patch.base_url !== undefined) {
        if (patch.base_url.trim().length > 0) {
          nextSlot.base_url = patch.base_url.trim();
        } else {
          delete nextSlot.base_url;
        }
      }
      if (patch.daily_budget_tokens !== undefined) {
        // 0 / non-positive clears the cap (unlimited); a positive value sets it.
        if (patch.daily_budget_tokens > 0) {
          nextSlot.daily_budget_tokens = patch.daily_budget_tokens;
        } else {
          delete nextSlot.daily_budget_tokens;
        }
      }
      const contextWindowTokens = asPositiveSafeInteger(
        patch.context_window_tokens,
      );
      if (contextWindowTokens !== undefined) {
        nextSlot.context_window_tokens = contextWindowTokens;
      } else {
        const sameModelCapability =
          asString(current.provider) === nextSlot.provider
          && asString(current.model) === nextSlot.model
          && asString(current.base_url) === asString(nextSlot.base_url);
        if (!sameModelCapability) {
          // Context capacity belongs to the concrete provider/model/endpoint,
          // not the slot key. Never carry a large-model claim onto a changed
          // model; leaving it absent makes llm_gateway fail closed until the
          // new capability is entered.
          delete nextSlot.context_window_tokens;
        }
      }
      // D-344 — the model's thinking: a choice sets it, the provider's default clears it.
      if (patch.thinking !== undefined) {
        if (patch.thinking === null) delete nextSlot.thinking;
        else nextSlot.thinking = patch.thinking;
      }
      // Field-level write: only this slot crosses the wire, so a concurrent
      // edit to the OTHER slot can't clobber it (vs the old whole-blob save).
      if (impactCaller && getSlot(llmConfig, slotKey) && changedCredential(current, nextSlot)) {
        const label = slotKey === 'slot_1' ? 'Slot 1' : 'Slot 2';
        await reviewChange({ kind: 'slot', key: slotKey }, 'Change the account for ' + label + '?',
          'Future runs through this slot will use ' + destination(nextSlot) + ' and may spend its credits. Today’s token count stays with the slot.');
      }
      await opts.runSetLLMSlot({ slot_key: slotKey, slot: nextSlot });
      // Mirror the server's redacted shape locally: drop the api_key marker
      // and carry `has_key`, computed the same way the server resolves the
      // blank-preserve (key typed => set; blank + unchanged provider+base_url
      // => the stored key is preserved; otherwise it is dropped). Without
      // this the slot would flip to "keyless" after a metadata-only save.
      const keyProvided =
        patch.api_key !== undefined && patch.api_key.trim().length > 0;
      const sameContext =
        asString(current.provider) === nextSlot.provider
        && asString(current.base_url) === asString(nextSlot.base_url);
      const localHasKey = !patch.ai_connection_id && (keyProvided || (current.has_key === true && sameContext));
      const next = cloneConfig(llmConfig);
      if (localHasKey || patch.ai_connection_id) {
        const localSlot: LlmSlotRecord = { ...nextSlot };
        delete localSlot.api_key;
        localSlot.has_key = localHasKey;
        next[slotKey] = localSlot;
      } else {
        // A blank key with a CHANGED provider/base_url leaves the slot with no
        // key; the server requires one for EVERY slot (loadSlot drops a keyless
        // one, local or remote), so mirror that as unconfigured rather than
        // showing a slot the server just dropped.
        next[slotKey] = null;
      }
      byokSlotDrafts.delete(slotKey);
      commitLocal(next);
    },
    clearByokSlot: async (slotKey) => {
      if (!opts.runSetLLMSlot) {
        throw new Error('AI / Models: server.setLLMSlot caller is not wired');
      }
      invalidateSourceProbe(slotKey);
      await opts.runSetLLMSlot({ slot_key: slotKey, slot: null });
      accounts?.reset(slotKey);
      const next = cloneConfig(llmConfig);
      next[slotKey] = null;
      byokSlotDrafts.delete(slotKey);
      commitLocal(next);
    },
    saveEmbeddingsSlot: async (patch) => {
      if (!opts.runSetEmbeddingsSlot) {
        throw new Error('AI / Models: server.setEmbeddingsSlot caller is not wired');
      }
      invalidateSourceProbe('embeddings_slot');
      const current = getEmbeddingsSlot(llmConfig) ?? {};
      // `current` is the REDACTED slot (carries `has_key`, never `api_key`).
      const carry = { ...current };
      delete carry.has_key;
      delete carry.api_key;
      const nextSlot: LlmSlotRecord = {
        ...carry,
        provider: patch.provider.trim(),
        model: patch.model.trim(),
        // Blank => empty string: the server PRESERVES the existing key (the
        // secret never crossed the wire). A typed value sets the new key.
        api_key:
          patch.api_key !== undefined && patch.api_key.trim().length > 0
            ? patch.api_key
            : '',
      };
      // `carry` brought the stored name along; a patch that names the field
      // decides it, so clearing the field in the form clears the name.
      if (patch.provider_name !== undefined) {
        const name = patch.provider_name.trim();
        if (name.length > 0) nextSlot.provider_name = name;
        else delete nextSlot.provider_name;
      }
      if (patch.base_url !== undefined) {
        if (patch.base_url.trim().length > 0) {
          nextSlot.base_url = patch.base_url.trim();
        } else {
          delete nextSlot.base_url;
        }
      }
      await opts.runSetEmbeddingsSlot({ slot: nextSlot });
      // Mirror the server's redacted shape locally (same blank-preserve
      // resolution as saveByokSlot): key typed => set; blank + unchanged
      // provider+base_url => stored key preserved; otherwise dropped.
      const keyProvided =
        patch.api_key !== undefined && patch.api_key.trim().length > 0;
      const sameContext =
        asString(current.provider) === nextSlot.provider
        && asString(current.base_url) === asString(nextSlot.base_url);
      const localHasKey = keyProvided || (current.has_key === true && sameContext);
      const next = cloneConfig(llmConfig);
      if (localHasKey) {
        const localSlot: LlmSlotRecord = { ...nextSlot };
        delete localSlot.api_key;
        localSlot.has_key = true;
        next.embeddings_slot = localSlot;
      } else {
        // A blank key with a CHANGED provider/base_url leaves the slot keyless;
        // the server's loadSlot drops a keyless slot, so mirror it as cleared.
        next.embeddings_slot = null;
      }
      embeddingsSlotDraft = null;
      commitLocal(next);
    },
    saveTranscriptionSlot: async (patch) => {
      if (!opts.runSetTranscriptionSlot) {
        throw new Error('AI / Models: server.setTranscriptionSlot caller is not wired');
      }
      invalidateSourceProbe('transcription_slot');
      const current = asRecord(llmConfig?.transcription_slot) ?? {};
      const carry = { ...current };
      delete carry.has_key;
      delete carry.api_key;
      const nextSlot: LlmSlotRecord = {
        ...carry,
        provider: patch.provider.trim(),
        model: patch.model.trim(),
        // Blank ⇒ empty string: the server PRESERVES the stored key, which
        // never crossed the wire in the first place.
        api_key:
          patch.api_key !== undefined && patch.api_key.trim().length > 0
            ? patch.api_key
            : '',
      };
      // As on the embeddings slot: a patch that names the field decides it.
      if (patch.provider_name !== undefined) {
        const name = patch.provider_name.trim();
        if (name.length > 0) nextSlot.provider_name = name;
        else delete nextSlot.provider_name;
      }
      if (patch.base_url !== undefined) {
        if (patch.base_url.trim().length > 0) nextSlot.base_url = patch.base_url.trim();
        else delete nextSlot.base_url;
      }
      await opts.runSetTranscriptionSlot({ slot: nextSlot });
      const keyProvided =
        patch.api_key !== undefined && patch.api_key.trim().length > 0;
      const sameContext =
        asString(current.provider) === nextSlot.provider
        && asString(current.base_url) === asString(nextSlot.base_url);
      const localHasKey = keyProvided || (current.has_key === true && sameContext);
      const next = cloneConfig(llmConfig);
      if (localHasKey) {
        const localSlot: LlmSlotRecord = { ...nextSlot };
        delete localSlot.api_key;
        localSlot.has_key = true;
        next.transcription_slot = localSlot;
      } else {
        // A blank key with a CHANGED provider/base_url leaves it keyless, and
        // the server's `loadSlot` drops a keyless slot — so mirror it cleared
        // rather than showing a card the server does not have.
        next.transcription_slot = null;
      }
      transcriptionSlotDraft = null;
      commitLocal(next);
    },
    clearTranscriptionSlot: async () => {
      if (!opts.runSetTranscriptionSlot) {
        throw new Error('AI / Models: server.setTranscriptionSlot caller is not wired');
      }
      invalidateSourceProbe('transcription_slot');
      await opts.runSetTranscriptionSlot({ slot: null });
      const next = cloneConfig(llmConfig);
      next.transcription_slot = null;
      transcriptionSlotDraft = null;
      commitLocal(next);
    },
    saveTranscriptionDailyRequests: async (limit) => {
      if (!opts.runSetTranscriptionDailyRequests) {
        throw new Error('AI / Models: server.setTranscriptionDailyRequests caller is not wired');
      }
      await opts.runSetTranscriptionDailyRequests({ limit });
      const next = cloneConfig(llmConfig);
      if (limit === null || limit <= 0) delete next.transcription_daily_requests;
      else next.transcription_daily_requests = limit;
      commitLocal(next);
    },
    saveTranscriptionLanguage: async (language) => {
      if (!opts.runSetTranscriptionLanguage) {
        throw new Error('AI / Models: server.setTranscriptionLanguage caller is not wired');
      }
      await opts.runSetTranscriptionLanguage({ language });
      const next = cloneConfig(llmConfig);
      // ⛔ Absent, not empty-string: auto-detect is the ABSENCE of a pin, and an
      // empty string is a value the provider would try to honour.
      if (language === null) delete next.transcription_language;
      else next.transcription_language = language;
      commitLocal(next);
    },
    clearEmbeddingsSlot: async () => {
      if (!opts.runSetEmbeddingsSlot) {
        throw new Error('AI / Models: server.setEmbeddingsSlot caller is not wired');
      }
      invalidateSourceProbe('embeddings_slot');
      await opts.runSetEmbeddingsSlot({ slot: null });
      const next = cloneConfig(llmConfig);
      next.embeddings_slot = null;
      embeddingsSlotDraft = null;
      commitLocal(next);
    },
    addFreePoolApiEntry: async (entry) => {
      if (!opts.runUpsertFreePoolEntry) {
        throw new Error('AI / Models: server.upsertFreePoolEntry caller is not wired');
      }
      // ⛔ Never a blank id: nothing can change an entry saved with one.
      const typedId = entry.id.trim();
      const id = typedId.length > 0
        ? typedId
        : suggestFreePoolEntryId(
          {
            provider: entry.provider,
            ...(entry.base_url !== undefined ? { base_url: entry.base_url } : {}),
          },
          new Set(getPoolEntries(llmConfig).map((row) => asString(row.id))),
        );
      invalidatePoolEntryProbe(id);
      if (freePoolEdit === null) invalidateSourceProbe(POOL_FORM_KEY);
      const record: FreePoolEntryRecord = {
        id,
        type: 'api',
        provider: entry.provider,
        model: entry.model,
        api_key: entry.api_key,
        ...(entry.ai_connection_id ? { ai_connection_id: entry.ai_connection_id } : {}),
        ...(entry.daily_cap_tokens ? { daily_cap_tokens: entry.daily_cap_tokens } : {}),
        speed: entry.speed ?? 'fast',
        supports_json: entry.supports_json ?? true,
        enabled: entry.enabled ?? true,
        ...(entry.base_url !== undefined && entry.base_url.trim().length > 0
          ? { base_url: entry.base_url.trim() }
          : {}),
        ...(asPositiveSafeInteger(entry.context_window_tokens) !== undefined
          ? { context_window_tokens: entry.context_window_tokens }
          : {}),
        ...(entry.thinking !== undefined ? { thinking: entry.thinking } : {}),
      };
      await opts.runUpsertFreePoolEntry({ entry: record });
      invalidatePoolEntryProbe(id);
      if (freePoolEdit === null) invalidateSourceProbe(POOL_FORM_KEY);
      // Mirror the redacted server shape locally — drop the plaintext key and
      // carry `has_key`, so page state matches what a re-read returns and the
      // typed secret doesn't linger in the local config clone.
      const localEntry: FreePoolEntryRecord = { ...record, has_key: !entry.ai_connection_id };
      delete localEntry.api_key;
      const next = cloneConfig(llmConfig);
      const pool = getPoolEntries(next).filter((row) => asString(row.id) !== id);
      pool.push(localEntry);
      next.free_pool = pool;
      resetFreePoolAddDraft();
      commitLocal(next);
    },
    saveFreePoolEntry: async (id, patch) => {
      if (!opts.runUpsertFreePoolEntry) {
        throw new Error('AI / Models: server.upsertFreePoolEntry caller is not wired');
      }
      const current = getPoolEntries(llmConfig).find((row) => asString(row.id) === id);
      if (current === undefined) throw new Error(`There is no free-pool entry named ${id}.`);
      invalidatePoolEntryProbe(id);
      // The redacted row carries `has_key`, never `api_key`; neither goes back.
      const carry: FreePoolEntryRecord = { ...current };
      delete carry.has_key;
      delete carry.api_key;
      delete carry.ai_connection_id;
      delete carry.ai_connection_status;
      if (patch.daily_cap_tokens !== undefined) {
        if (patch.daily_cap_tokens > 0) carry.daily_cap_tokens = patch.daily_cap_tokens;
        else delete carry.daily_cap_tokens;
      }
      const record: FreePoolEntryRecord = {
        ...carry,
        ...(patch.ai_connection_id ? { ai_connection_id: patch.ai_connection_id } : {}),
        id,
        type: 'api',
        provider: patch.provider.trim(),
        model: patch.model.trim(),
        // Blank => '' => the server keeps the stored key (same endpoint only).
        api_key:
          patch.api_key !== undefined && patch.api_key.trim().length > 0
            ? patch.api_key
            : '',
        speed: asString(current.speed) || 'fast',
        supports_json: asBoolean(current.supports_json, true),
        enabled: current.enabled !== false,
      };
      if (patch.base_url !== undefined && patch.base_url.trim().length > 0) {
        record.base_url = patch.base_url.trim();
      } else {
        delete record.base_url;
      }
      const contextWindowTokens = asPositiveSafeInteger(patch.context_window_tokens);
      if (contextWindowTokens !== undefined) {
        record.context_window_tokens = contextWindowTokens;
      } else if (
        asString(current.provider) !== record.provider
        || asString(current.model) !== record.model
        || asString(current.base_url) !== asString(record.base_url)
      ) {
        // As a slot's: a size belongs to the model and endpoint it was given
        // for, and is not carried onto another.
        delete record.context_window_tokens;
      }
      // D-344 — the model's thinking: a choice sets it, the provider's default clears it.
      if (patch.thinking !== undefined) {
        if (patch.thinking === null) delete record.thinking;
        else record.thinking = patch.thinking;
      }
      if (impactCaller && record.enabled && (changedCredential(current, record) || poolMembership(current) !== poolMembership(record))) {
        await reviewChange({ kind: 'pool', id, next: poolMembership(record) }, 'Change the account for ' + id + '?',
          'Future pool runs may use ' + destination(record) + '. Changing this model can also change which pools can use it.');
      }
      await opts.runUpsertFreePoolEntry({ entry: record });
      invalidatePoolEntryProbe(id);
      const keyProvided = asString(record.api_key).length > 0;
      const sameContext = asString(current.provider) === record.provider
        && asString(current.base_url) === asString(record.base_url);
      const localEntry: FreePoolEntryRecord = {
        ...record,
        has_key: !patch.ai_connection_id && (keyProvided || (current.has_key === true && sameContext)),
      };
      delete localEntry.api_key;
      const next = cloneConfig(llmConfig);
      // In place: an edited entry keeps its row, as it keeps its place on the
      // server.
      next.free_pool = getPoolEntries(next).map((row) =>
        asString(row.id) === id ? localEntry : row,
      );
      commitLocal(next);
    },
    setFreePoolEntryEnabled: async (id, enabled) => {
      if (!opts.runSetFreePoolEntryEnabled) {
        throw new Error('AI / Models: server.setFreePoolEntryEnabled caller is not wired');
      }
      const current = getPoolEntries(llmConfig).find(row => row.id === id);
      if (impactCaller && current && current.enabled !== enabled) {
        await reviewChange({ kind: 'pool', id, ...(enabled ? { next: poolMembership(current) } : {}) },
          (enabled ? 'Enable ' : 'Disable ') + id + '?',
          enabled ? 'Scheduled prompts and goals set to the connected pool may start using this model.' : 'This model will no longer be available to scheduled prompts and goals.');
      }
      await opts.runSetFreePoolEntryEnabled({ id, enabled });
      const next = cloneConfig(llmConfig);
      next.free_pool = getPoolEntries(next).map((entry) =>
        asString(entry.id) === id ? { ...entry, enabled } : entry,
      );
      commitLocal(next);
    },
    removeFreePoolEntry: async (id) => {
      if (!opts.runRemoveFreePoolEntry) {
        throw new Error('AI / Models: server.removeFreePoolEntry caller is not wired');
      }
      invalidatePoolEntryProbe(id);
      await opts.runRemoveFreePoolEntry({ id });
      invalidatePoolEntryProbe(id);
      const currentPool = getPoolEntries(llmConfig);
      const removedIndex = currentPool.findIndex((entry) => asString(entry.id) === id);
      const remainingPool = currentPool.filter((entry) => asString(entry.id) !== id);
      // With an automatic name, removing a taken id can change the form's
      // target even though none of its input values changed.
      if (freePoolEdit === null
        && newPoolEntryId(freePoolAddDraft, currentPool) !== newPoolEntryId(freePoolAddDraft, remainingPool)) {
        invalidateSourceProbe(POOL_FORM_KEY);
      }
      if (poolRemoveDialogId === id) {
        const fallbackEntry = remainingPool.length > 0
          ? remainingPool[Math.min(Math.max(removedIndex, 0), remainingPool.length - 1)]
          : null;
        poolRemoveDialogId = null;
        poolRemovePending = false;
        poolRemoveNeedsInitialFocus = false;
        poolRemoveNeedsConfirmFocus = false;
        poolFocusAfterRender = fallbackEntry === null
          ? { attr: AI_MODELS_POOL_ADD_ATTR, value: '' }
          : {
              attr: AI_MODELS_POOL_REMOVE_ATTR,
              value: asString(fallbackEntry.id),
            };
      }
      const next = cloneConfig(llmConfig);
      next.free_pool = remainingPool;
      commitLocal(next);
    },
    setChatCatalogMode: async (source, mode) => {
      if (!opts.runSetChatCatalogMode) {
        throw new Error('AI / Models: server.setChatCatalogMode caller is not wired');
      }
      // Field-level write: only this source's mode crosses the wire, so a
      // concurrent edit to another source can't clobber it (the server does
      // a read-modify-write over the persisted `catalog_modes` map).
      await opts.runSetChatCatalogMode({ source_id: source, mode });
      // Mirror the server's map locally after it confirms: `null` clears the
      // source's override; a mode sets it. Drop the map entirely once empty
      // so getState() byte-matches an unconfigured re-read.
      const next = cloneConfig(llmConfig);
      const modes = { ...(asRecord(next.catalog_modes) ?? {}) };
      if (mode === null) {
        delete modes[source];
      } else {
        modes[source] = mode;
      }
      if (Object.keys(modes).length > 0) {
        next.catalog_modes = modes;
      } else {
        delete next.catalog_modes;
      }
      commitLocal(next);
    },
    saveLlmPrompt: async (surfaceId, draft) => {
      if (!opts.runSetLlmPrompt) {
        throw new Error('AI / Models: server.setLlmPrompt caller is not wired');
      }
      // A blank box means "reset", not "ship a model with no role at all" — the
      // server reads null and blank identically, and this keeps the local mirror
      // agreeing with it.
      //
      // 🔑 …AND SO DOES A BOX HOLDING THE BUILT-IN, which is what makes
      // `Load default` + `Save` a true reset rather than a copy. `null` is the
      // ONLY way the server expresses "default" (it deletes the row —
      // `config-schema.ts`, "absence is how the default is expressed"), so
      // storing byte-identical text instead would leave `is_default` false and
      // the badge reading "Customised" over text nobody customised. It would
      // also PIN that text: a later release changing the built-in would not
      // reach this server, silently, because the row still wins.
      const record = llmPrompts.find((p) => p.surface === surfaceId);
      const trimmed = draft.role_instructions.trim();
      const isBuiltIn = record !== undefined
        && trimmed === record.default_role_instructions.trim();
      const next = trimmed.length > 0 && !isBuiltIn ? trimmed : null;
      await opts.runSetLlmPrompt({
        surface: surfaceId,
        role_instructions: next,
        // ⚠ The wire role has no editor on the card, so a save must CARRY THE
        // STORED VALUE, never re-assert a client guess: `draft.role` is seeded
        // from the record and nothing mutates it. Sending the default here
        // would silently undo an owner whose provider rejects `system`.
        role: next === null ? null : (record?.role ?? draft.role),
        ...(surfaceId === 'llm_gateway'
          ? { caller_system_policy: draft.caller_system_policy }
          : {}),
      });
      // Re-read rather than mirror locally: `is_default` and the composed
      // preview are both server-derived (a cleared row falls back to the
      // built-in), and guessing either here is how the badge starts lying.
      promptDrafts.delete(surfaceId);
      await reloadLlmPrompts();
    },
    resetLlmPrompt: async (surfaceId) => {
      if (!opts.runSetLlmPrompt) {
        throw new Error('AI / Models: server.setLlmPrompt caller is not wired');
      }
      await opts.runSetLlmPrompt({
        surface: surfaceId,
        role_instructions: null,
        role: null,
        ...(surfaceId === 'llm_gateway' ? { caller_system_policy: null } : {}),
      });
      promptDrafts.delete(surfaceId);
      await reloadLlmPrompts();
    },
    setPromptDeliveryRoleToDefault: async (surfaceId) => {
      if (!opts.runSetLlmPrompt) {
        throw new Error('AI / Models: server.setLlmPrompt caller is not wired');
      }
      // ⚠ ROLE ONLY. `role_instructions: null` here would take the owner's text
      // with it — `null` is a delete on both fields independently, and this is
      // the escape hatch for a stuck transport role, not a reset of the prompt.
      // Re-send the text IN FORCE (the record, never the draft): the button is
      // beneath an editor that may hold unsaved edits, and a control labelled
      // "Deliver as system" must not commit them as a side effect.
      const record = llmPrompts.find((p) => p.surface === surfaceId);
      const inForce = record?.is_default === false
        ? record.role_instructions
        : null;
      await opts.runSetLlmPrompt({
        surface: surfaceId,
        role_instructions: inForce,
        role: null,
      });
      await reloadLlmPrompts();
    },
    setBudget: async (tokens) => {
      if (!opts.runSetConfigField) {
        throw new Error('AI / Models: server.setConfigField caller is not wired');
      }
      await opts.runSetConfigField({ key: 'llm.budget', value: tokens });
      configSchema = configSchema.map((field) =>
        field.key === 'llm.budget' ? { ...field, value: tokens } : field,
      );
      budgetDraft = null;
      render();
    },
    setAllowByokBackground: async (allow) => {
      if (!opts.runWriteHousekeepingConfig || housekeepingConfig === null) {
        throw new Error('AI / Models: housekeeping.config.write caller is not wired');
      }
      const result = await opts.runWriteHousekeepingConfig({
        preset: housekeepingConfig.preset,
        allow_byok_background: allow,
      });
      housekeepingConfig = result.effective;
      render();
    },
    setPauseBackgroundAiUntil: async (until) => {
      if (!opts.runWriteHousekeepingConfig || housekeepingConfig === null) {
        throw new Error('AI / Models: housekeeping.config.write caller is not wired');
      }
      const result = await opts.runWriteHousekeepingConfig({
        preset: housekeepingConfig.preset,
        pause_background_ai_until: until,
      });
      housekeepingConfig = result.effective;
      render();
    },
    cacheCard: () => cacheCard,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      chatSetupReadRetryFocusOwner = null;
      probeOutputElements.clear();
      sourceProbeVersions.clear();
      for (const unsubscribe of unsubscribers) unsubscribe();
      if (cacheCard !== null) cacheCard.dispose();
      cancelUsageReset?.();
      scheduleReview.dispose();
      accounts?.dispose();
      comparison?.dispose();
      poolRemoveFocusTrap?.release();
      poolRemoveFocusTrap = null;
      slotClearFocusTrap?.release();
      slotClearFocusTrap = null;
      wrapper.remove();
    },
  };

  const unsubscribers: Array<() => void> = [];
  if (
    opts.subscribe !== undefined
    && (
      opts.runGetDefaultModelPref !== undefined
      || opts.runSetDefaultModelPref !== undefined
    )
  ) {
    unsubscribers.push(
      opts.subscribe('chat.default_model_pref_changed', (event) => {
        const maybe = event as {
          kind?: unknown;
          source_id?: unknown;
          updated_at?: unknown;
        };
        if (
          disposed
          || maybe.kind !== 'chat.default_model_pref_changed'
          || typeof maybe.updated_at !== 'number'
        ) {
          return;
        }
        // D-174 R28 Slice A — the Settings picker keys on `source_id` (the
        // event's transient `{layer, model_hint}` snapshot is for the chat-
        // thread reducer, not here). An off-list / absent id reads as `null`
        // (no selection) via `isChatModelSourceId` inside the builder.
        const next = {
          source_id: isChatModelSourceId(maybe.source_id)
            ? maybe.source_id
            : null,
          updated_at: maybe.updated_at,
        };
        const order = ++modelPrefUpdateOrder;
        if (!acceptModelPrefSnapshot(next, order)) return;
        modelPrefVersion += 1;
        clearModelPrefReadError(order);
        modelPreference = reduceChatDefaultModelPrefChanged(
          modelPreference,
          next,
          llmConfig,
        );
        render();
      }),
    );
  }

  render();
  pendingLoad = refresh();
  return api;
};

export const AI_MODELS_PAGE_STYLES = `
[${AI_MODELS_PAGE_ATTR}] {
  display: grid;
  gap: 14px;
}
[${AI_MODELS_PAGE_ATTR}] [${AI_MODELS_CHAT_SETUP_ATTR}] {
  width: min(100%, 680px);
  box-sizing: border-box;
  padding: clamp(18px, 4vw, 30px);
  border-radius: 12px;
  background: var(--surface);
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-eyebrow {
  margin: 0 0 8px;
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.09em;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-intro {
  max-width: 58ch;
  margin: 0 0 18px;
  color: var(--fg-muted);
  line-height: 1.55;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-field {
  max-width: 520px;
  margin-top: 14px;
  font-weight: 600;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] input,
[${AI_MODELS_CHAT_SETUP_ATTR}] select {
  width: 100%;
  max-width: none;
  min-height: 42px;
  box-sizing: border-box;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-helper {
  display: block;
  max-width: 58ch;
  margin: 5px 0 0;
  color: var(--fg-muted);
  font-size: 12px;
  line-height: 1.45;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-custom[data-active="false"] {
  display: none;
}
[${AI_MODELS_CHAT_SETUP_STATUS_ATTR}="loading"],
[${AI_MODELS_CHAT_SETUP_STATUS_ATTR}="saving"] {
  padding: 16px 0;
  color: var(--fg-muted);
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-ready {
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--accent);
  border-radius: 9px;
  background: var(--surface-subtle);
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-ready p {
  margin: 0;
  color: var(--fg-muted);
}
[${AI_MODELS_CHAT_SETUP_ERROR_ATTR}] {
  max-width: 58ch;
  margin: 12px 0;
  padding: 10px 12px;
  border-left: 3px solid var(--danger);
  background: var(--surface-subtle);
  color: var(--fg);
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-submit.rx-btn {
  margin-top: 18px;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 18px;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-actions .rx-btn {
  margin: 0;
  text-decoration: none;
}
[${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-back {
  color: var(--fg-muted);
  font-size: 13px;
}
[${AI_MODELS_PAGE_ATTR}] section,
[${AI_MODELS_PAGE_ATTR}] .ai-models-slot,
[${AI_MODELS_PAGE_ATTR}] .ai-models-pool-row,
[${AI_MODELS_PAGE_ATTR}] .ai-models-pending {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
}
[${AI_MODELS_PAGE_ATTR}] h3,
[${AI_MODELS_PAGE_ATTR}] h4 {
  margin: 0 0 8px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-add-pool h4 {
  margin-top: 16px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-pool-unnamed {
  margin: 6px 0 0;
  color: var(--fg-muted);
  font-size: 13px;
}
[${AI_MODELS_PAGE_ATTR}] button {
  margin: 8px 8px 0 0;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: 16px;
  background: rgba(0, 0, 0, 0.52);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-confirm-dialog {
  width: min(100%, 440px);
  max-height: 90dvh;
  overflow-y: auto;
  box-sizing: border-box;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 18px;
  background: var(--surface);
  color: var(--fg);
  box-shadow: 0 18px 54px rgba(0, 0, 0, 0.28);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-confirm-dialog p {
  margin: 0;
  color: var(--fg-muted);
  line-height: 1.5;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-confirm-dialog .ai-models-confirm-error {
  margin-top: 12px;
  color: var(--danger);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-confirm-actions button {
  margin: 0;
}
[${AI_MODELS_POOL_REMOVE_CONFIRM_ATTR}],
[${AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR}] {
  border-color: var(--danger);
  background: var(--danger);
  color: var(--on-danger, #fff);
}
/* Test connection — a verdict the owner can act on, not a status code. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-probe {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-left-width: 3px;
  border-radius: 6px;
  background: var(--bg-elevated, transparent);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-probe[data-probe-ok='true'] {
  border-left-color: var(--accent);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-probe[data-probe-ok='false'] {
  border-left-color: var(--danger);
}
/* An error under the button that caused it, and the page banner: both were
   plain text, which read as a note rather than a failure. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-form-error,
[${AI_MODELS_PAGE_ATTR}] [${AI_MODELS_ACTION_ERROR_ATTR}] {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--danger);
  border-radius: 6px;
  color: var(--danger);
  font-size: 13px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-probe-verdict {
  margin: 0;
  font-size: 13px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-probe-facts {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--text-dim);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-probe-detail {
  margin: 8px 0 0;
  padding: 8px;
  border-radius: 4px;
  border: 1px dashed var(--border);
  color: var(--text-dim);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-x: auto;
}
/* System prompts — the textarea is the surface, so give it real room. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-badge {
  font-size: 11px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-dim);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-badge[${AI_MODELS_PROMPT_BADGE_ATTR}='custom'] {
  border-color: var(--accent);
  color: var(--accent);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-body {
  margin: 0 0 10px;
  color: var(--text-dim);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-text {
  display: block;
  width: 100%;
  box-sizing: border-box;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.5;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elevated, transparent);
  color: inherit;
  resize: vertical;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-always {
  margin-top: 12px;
  border-top: 1px solid var(--border);
  padding-top: 10px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-always > summary {
  cursor: pointer;
  color: var(--text-dim);
  font-size: 12px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-always-text {
  margin: 10px 0 0;
  padding: 10px;
  border-radius: 6px;
  border: 1px dashed var(--border);
  color: var(--text-dim);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-x: auto;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}
/* Sits between the box and its buttons — the one thing that belongs there,
   because it describes the box. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-status {
  margin: 6px 0 10px;
  font-size: 12px;
  color: var(--text-dim);
}
/* Off-default wire role. Not an error — a fact plus its undo. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-transport {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--text-dim);
}
/* The caller policy is its own decision, below the save row and fenced off it,
   so nothing reads as a destination for the prompt above. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-policy {
  margin-top: 14px;
  border-top: 1px solid var(--border);
  padding-top: 10px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-prompt-policy > h4 {
  margin: 0 0 6px;
  font-size: 13px;
}
/* Internal sub-view tab strip — Preference / Providers / System prompts / Usage. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 4px;
}
[${AI_MODELS_PAGE_ATTR}] button.ai-models-tab {
  box-sizing: border-box;
  min-height: 36px;
  margin: 0 0 -1px;
  appearance: none;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: var(--fg-muted);
  padding: 7px 10px;
  cursor: pointer;
}
[${AI_MODELS_PAGE_ATTR}] button.ai-models-tab:hover { color: var(--fg); }
[${AI_MODELS_PAGE_ATTR}] button.ai-models-tab[data-active="true"] {
  color: var(--fg);
  font-weight: 600;
  border-bottom-color: var(--accent);
}
[${AI_MODELS_PAGE_ATTR}] button.ai-models-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-tabpanel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-tabpanel[data-active="false"] { display: none; }
/* Model-preference picker reads as a real segmented control: the
   aria-pressed option carries the accent so the current source is
   obvious at a glance (review: the choices looked like three identical
   bare buttons). */
[${AI_MODELS_PAGE_ATTR}] .ai-models-choice-row {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-choice-row button {
  margin: 0;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-choice-row button[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-field {
  display: grid;
  gap: 4px;
  margin-top: 8px;
  font-size: 13px;
}
[${AI_MODELS_PAGE_ATTR}] input {
  max-width: 420px;
  padding: 6px 8px;
}
[${AI_MODELS_PAGE_ATTR}] select {
  max-width: 420px;
  padding: 6px 8px;
  font: inherit;
  font-size: 13px;
}
/* Lever-2 per-slot (Phase 3) — the catalog-mode control's helper line. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-hint {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--fg-muted);
}
/* Lever-2 per-slot (Phase 3) — the collapsible "how to choose" mode legend. */
[${AI_MODELS_PAGE_ATTR}] .ai-models-mode-legend {
  margin-top: 6px;
  font-size: 12px;
  color: var(--fg-muted);
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-mode-legend > summary {
  cursor: pointer;
  color: var(--fg);
  user-select: none;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-mode-legend dl {
  margin: 6px 0 0;
  display: grid;
  gap: 4px 10px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-mode-legend dt {
  font-weight: 600;
  color: var(--fg);
  margin-top: 4px;
}
[${AI_MODELS_PAGE_ATTR}] .ai-models-mode-legend dd {
  margin: 0;
  line-height: 1.45;
}
[${AI_MODELS_FAIL_LOUD_ATTR}] {
  margin-top: 10px;
  border-left: 3px solid var(--danger);
  padding: 8px 10px;
  font-weight: 600;
}
[${AI_MODELS_PENDING_CONTROL_ATTR}] {
  color: var(--fg-muted);
}
@media (max-width: 640px) {
  [${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-actions {
    align-items: stretch;
    flex-direction: column;
  }
  [${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-actions .rx-btn,
  [${AI_MODELS_CHAT_SETUP_ATTR}] .ai-models-chat-setup-back {
    justify-content: center;
    text-align: center;
    width: 100%;
  }
}
${AI_MODELS_WORKSPACE_STYLES}
${RECIPE_MODEL_COMPARISON_STYLES}
`;
