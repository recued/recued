/** D-174 D14 — Settings -> AI / Models consolidated LLM config page. */

import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_CATALOG_DELIVERY_MODES,
  CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE,
} from '@recued/contracts';

import type {
  HousekeepingConfigRow,
  ServerConfigField,
  ServerLlmPrompt,
  ServerLlmProbeResult,
  ServerLlmSourceLastCall,
  ServerLlmUsageResponse,
} from '@recued/contracts';

import {
  AI_MODELS_ACTION_ERROR_ATTR,
  AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR,
  AI_MODELS_BUDGET_INPUT_ATTR,
  AI_MODELS_BUDGET_SAVE_ATTR,
  AI_MODELS_CATALOG_MODE_SELECT_ATTR,
  AI_MODELS_CHAT_SETUP_ADVANCED_ATTR,
  AI_MODELS_CHAT_SETUP_ATTR,
  AI_MODELS_CHAT_SETUP_BASE_URL_ATTR,
  AI_MODELS_CHAT_SETUP_ERROR_ATTR,
  AI_MODELS_CHAT_SETUP_KEY_ATTR,
  AI_MODELS_CHAT_SETUP_MODEL_ATTR,
  AI_MODELS_CHAT_SETUP_PROVIDER_ATTR,
  AI_MODELS_CHAT_SETUP_SLOTS_LINK_ATTR,
  AI_MODELS_CHAT_SETUP_SOURCE_ATTR,
  AI_MODELS_CHAT_SETUP_STATUS_ATTR,
  AI_MODELS_CHAT_SETUP_SUBMIT_ATTR,
  AI_MODELS_CONTEXT_WINDOW_INPUT_ATTR,
  AI_MODELS_CONTROL_ATTR,
  AI_MODELS_EMBEDDINGS_FIELD_ATTR,
  AI_MODELS_FAIL_LOUD_ATTR,
  AI_MODELS_FORM_ERROR_ATTR,
  AI_MODELS_MODEL_PREF_BUTTON_ATTR,
  AI_MODELS_PAUSE_BUTTON_ATTR,
  AI_MODELS_PENDING_CONTROL_ATTR,
  AI_MODELS_POOL_ADD_ATTR,
  AI_MODELS_POOL_ADD_FIELD_ATTR,
  AI_MODELS_POOL_CANCEL_EDIT_ATTR,
  AI_MODELS_POOL_EDIT_ATTR,
  AI_MODELS_POOL_SAVE_ATTR,
  AI_MODELS_POOL_REMOVE_CANCEL_ATTR,
  AI_MODELS_POOL_REMOVE_CONFIRM_ATTR,
  AI_MODELS_POOL_REMOVE_DIALOG_ATTR,
  AI_MODELS_POOL_REMOVE_ATTR,
  AI_MODELS_POOL_TOGGLE_ATTR,
  AI_MODELS_PROMPT_BADGE_ATTR,
  AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR,
  AI_MODELS_PROMPT_SAVE_ATTR,
  AI_MODELS_PROMPT_STATUS_ATTR,
  AI_MODELS_PROMPT_TRANSPORT_ATTR,
  AI_MODELS_PROMPT_TRANSPORT_RESET_ATTR,
  AI_MODELS_PROMPT_ALWAYS_ATTR,
  AI_MODELS_PROMPT_POLICY_ATTR,
  AI_MODELS_PROMPT_SECTION_ATTR,
  AI_MODELS_PROMPT_TEXT_ATTR,
  AI_MODELS_SLOT_FIELD_ATTR,
  AI_MODELS_SLOT_TEST_ATTR,
  AI_MODELS_SLOT_TEST_RESULT_ATTR,
  AI_MODELS_PROBE_TRANSCRIPT_ATTR,
  AI_MODELS_PROBE_PICTURES_ATTR,
  AI_MODELS_SLOT_CLEAR_ATTR,
  AI_MODELS_SLOT_CLEAR_CANCEL_ATTR,
  AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR,
  AI_MODELS_SLOT_CLEAR_DIALOG_ATTR,
  AI_MODELS_SLOT_SAVE_ATTR,
  AI_MODELS_TAB_ATTR,
  AI_MODELS_TAB_PANEL_ATTR,
  AI_MODELS_TRANSCRIPTION_FIELD_ATTR,
  AI_MODELS_PAGE_STYLES,
  AI_MODELS_INSTALL_OFFERS_ATTR,
  AI_MODELS_ROLLING_BRIEF_ATTR,
  SLOT_KEY_NOT_CARRIED_COPY,
  AI_MODELS_LAST_CALL_ATTR,
  lastCallText,
  mountAiModelsPage,
} from '../settings/ai-models-page.js';
import type { AiModelsEmbeddingsSlotSetCaller, AiModelsProbeSourceCaller } from '../settings/ai-models-page.js';

interface FakeElement {
  tagName: string;
  textContent: string;
  disabled: boolean;
  className: string;
  value: string;
  readOnly: boolean;
  innerHTML: string;
  type: string;
  placeholder: string;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(el: FakeElement): FakeElement;
  removeChild(el: FakeElement): FakeElement;
  readonly firstChild: FakeElement | null;
  remove(): void;
  addEventListener(name: string, fn: (ev: unknown) => void): void;
  removeEventListener(name: string, fn: (ev: unknown) => void): void;
  // As the DOM's: the Usage tab's budget card (ea4f571bff, `settings/ai-budget-usage.ts`) builds from its parent's
  // document and appends nodes and text.
  readonly ownerDocument: { createElement(tag: string): FakeElement };
  append(...nodes: Array<FakeElement | string>): void;
}

const makeFakeElement = (tagName: string): FakeElement => {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const attrs = new Map<string, string>();
  const children: FakeElement[] = [];
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    disabled: false,
    className: '',
    value: '',
    readOnly: false,
    innerHTML: '',
    type: '',
    placeholder: '',
    children,
    parent: null,
    attrs,
    listeners,
    setAttribute: (k, v) => {
      attrs.set(k, v);
      if (k === 'placeholder') el.placeholder = v;
    },
    removeAttribute: (k) => attrs.delete(k),
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    appendChild: (next) => {
      children.push(next);
      next.parent = el;
      return next;
    },
    removeChild: (target) => {
      const idx = children.indexOf(target);
      if (idx < 0) throw new Error('removeChild: not a child');
      children.splice(idx, 1);
      target.parent = null;
      return target;
    },
    get firstChild() {
      return children[0] ?? null;
    },
    get ownerDocument() {
      return FAKE_OWNER_DOCUMENT;
    },
    append: (...nodes) => {
      for (const node of nodes) {
        if (typeof node !== 'string') { el.appendChild(node); continue; }
        const text = makeFakeElement('#text');
        text.textContent = node;
        el.appendChild(text);
      }
    },
    remove: () => {
      if (el.parent) el.parent.removeChild(el);
    },
    addEventListener: (name, fn) => {
      const arr = listeners.get(name) ?? [];
      arr.push(fn);
      listeners.set(name, arr);
    },
    removeEventListener: (name, fn) => {
      const arr = listeners.get(name);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
  };
  return el;
};

const makeFakeDocument = () => ({
  createElement: (tag: string) => makeFakeElement(tag),
});
const FAKE_OWNER_DOCUMENT = makeFakeDocument();

const findByAttr = (root: FakeElement, attr: string): FakeElement | null => {
  if (root.hasAttribute(attr)) return root;
  for (const child of root.children) {
    const hit = findByAttr(child, attr);
    if (hit) return hit;
  }
  return null;
};

const findByAttrValue = (
  root: FakeElement,
  attr: string,
  value: string,
): FakeElement | null => {
  if (root.getAttribute(attr) === value) return root;
  for (const child of root.children) {
    const hit = findByAttrValue(child, attr, value);
    if (hit) return hit;
  }
  return null;
};

const findByTagText = (
  root: FakeElement,
  tagName: string,
  text: string,
): FakeElement | null => {
  if (root.tagName === tagName.toUpperCase() && root.textContent === text) {
    return root;
  }
  for (const child of root.children) {
    const hit = findByTagText(child, tagName, text);
    if (hit) return hit;
  }
  return null;
};

/** Fire the click listeners registered on the element matching attr=value. */
const clickByAttrValue = (root: FakeElement, attr: string, value: string): void => {
  const el = findByAttrValue(root, attr, value);
  if (!el) throw new Error(`no element with ${attr}="${value}"`);
  for (const fn of el.listeners.get('click') ?? []) fn({});
};

/** Set a <select>'s value + fire its change listeners (drives the DOM
 *  seam the way a user picking an option would). */
const changeSelect = (
  root: FakeElement,
  attr: string,
  value: string,
  next: string,
): void => {
  const el = findByAttrValue(root, attr, value);
  if (!el) throw new Error(`no <select> with ${attr}="${value}"`);
  el.value = next;
  for (const fn of el.listeners.get('change') ?? []) fn({});
};

/** Type into the input matching attr=value + fire its input listeners. */
const typeByAttrValue = (
  root: FakeElement,
  attr: string,
  value: string,
  text: string,
): void => {
  const el = findByAttrValue(root, attr, value);
  if (!el) throw new Error(`no input with ${attr}="${value}"`);
  el.value = text;
  for (const fn of el.listeners.get('input') ?? []) fn({});
};

const inputByAttr = (
  root: FakeElement,
  attr: string,
  value: string,
): void => {
  const el = findByAttr(root, attr);
  if (!el) throw new Error(`no input with ${attr}`);
  el.value = value;
  for (const fn of el.listeners.get('input') ?? []) fn({});
};

/** The free-pool rows' ids, in the order they render. */
const getPoolRowIds = (root: FakeElement): string[] => {
  const out: string[] = [];
  const walk = (el: FakeElement): void => {
    const control = el.getAttribute(AI_MODELS_CONTROL_ATTR);
    if (
      el.className === 'ai-models-pool-row'
      && control !== null
      && control.startsWith('free_pool:')
    ) out.push(control.slice('free_pool:'.length));
    for (const child of el.children) walk(child);
  };
  walk(root);
  return out;
};

/** True if any node in the tree has textContent containing `needle`. */
const hasText = (root: FakeElement, needle: string): boolean => {
  if (typeof root.textContent === 'string' && root.textContent.includes(needle)) return true;
  return root.children.some((c) => hasText(c, needle));
};

/** Let queued microtasks (the surface() catch + re-render) settle. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** First <input> whose `type` property matches (masked key fields). */
const findInputByType = (root: FakeElement, type: string): FakeElement | null => {
  if (root.tagName === 'INPUT' && root.type === type) return root;
  for (const child of root.children) {
    const hit = findInputByType(child, type);
    if (hit) return hit;
  }
  return null;
};

const CHAT_ROLE_DEFAULT = 'You are Recued. You speak in plain, calm prose.';
const CORE_TEXT = 'Emit AIOutput JSON only — never wrap in markdown.';
const APPROVALS_TEXT = "Approvals: … you can't bypass approvals.";
const GATEWAY_POSTURE =
  'You are responding through Recued llm_gateway for an external contract-bound caller.';

const llmPrompts = (
  override?: Partial<ServerLlmPrompt> & { surface: ServerLlmPrompt['surface'] },
): ServerLlmPrompt[] => [
  {
    surface: 'chat',
    role_instructions: CHAT_ROLE_DEFAULT,
    default_role_instructions: CHAT_ROLE_DEFAULT,
    always_on_text: [CORE_TEXT, APPROVALS_TEXT],
    composed_preview: `${CHAT_ROLE_DEFAULT}\n${CORE_TEXT}\n\n${APPROVALS_TEXT}`,
    role: 'system',
    default_role: 'system',
    is_default: true,
    ...(override?.surface === 'chat' ? override : {}),
  },
  {
    surface: 'llm_gateway',
    role_instructions: CHAT_ROLE_DEFAULT,
    default_role_instructions: CHAT_ROLE_DEFAULT,
    always_on_text: [CORE_TEXT, APPROVALS_TEXT, GATEWAY_POSTURE],
    composed_preview: `${CHAT_ROLE_DEFAULT}\n${CORE_TEXT}\n\n${GATEWAY_POSTURE}`,
    role: 'system',
    default_role: 'system',
    is_default: true,
    caller_system_policy: 'context',
    ...(override?.surface === 'llm_gateway' ? override : {}),
  },
];

const schema = (budget: number): ServerConfigField[] => [
  {
    section: 'LLM',
    key: 'llm.budget',
    label: 'Daily token budget',
    type: 'number',
    value: budget,
    min: 0,
    integer: true,
  },
];

const housekeeping = (
  overrides: Partial<HousekeepingConfigRow> = {},
): HousekeepingConfigRow => ({
  preset: 'balanced',
  cycle_budget_ms: 60_000,
  cycle_interval_minutes: 15,
  allow_byok_background: false,
  pause_background_ai_until: null,
  updated_at: 10,
  ...overrides,
});

// The server redacts api_key off the wire (D-174 R28 Slice B) — slots /
// pool entries carry `has_key` instead. The fixtures use that redacted shape.
const llmConfig = () => ({
  slot_1: {
    provider: 'openai-compatible',
    model: 'local-model',
    has_key: true,
    base_url: 'http://127.0.0.1:11434/v1',
    speed: 'fast',
    supports_json: true,
    context_window_tokens: 128_000,
    max_output_tokens: 8_192,
  },
  free_pool: [
    {
      id: 'groq',
      type: 'api',
      provider: 'openai-compatible',
      model: 'llama-free',
      has_key: true,
      speed: 'fast',
      supports_json: true,
      enabled: true,
    },
  ],
  free_pool_strategy: 'round_robin',
});

const mountFixture = (overrides: Partial<Parameters<typeof mountAiModelsPage>[0]> = {}) => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const subscriptions = new Map<string, Array<(event: unknown) => void>>();
  const opts = {
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    runGetDefaultModelPref: vi.fn(async () => ({ source_id: 'slot_1' as const, updated_at: 1 })),
    runSetDefaultModelPref: vi.fn(async (args: { source_id: string }) => ({
      source_id: args.source_id as 'slot_1' | 'slot_2' | 'free_pool',
      updated_at: 2,
    })),
    runGetLLMConfig: vi.fn(async () => ({ config: llmConfig() })),
    runSetLLMSlot: vi.fn(async () => ({ ok: true as const })),
    runSetEmbeddingsSlot: vi.fn(async () => ({ ok: true as const })),
    runUpsertFreePoolEntry: vi.fn(async () => ({ ok: true as const })),
    runRemoveFreePoolEntry: vi.fn(async () => ({ ok: true as const, removed: true })),
    runSetFreePoolEntryEnabled: vi.fn(async () => ({ ok: true as const, found: true })),
    runSetChatCatalogMode: vi.fn(async () => ({ ok: true as const })),
    runGetLlmPrompts: vi.fn(async () => ({ prompts: llmPrompts() })),
    runSetLlmPrompt: vi.fn(async () => ({ ok: true as const })),
    runGetConfigSchema: vi.fn(async () => ({ schema: schema(5000) })),
    runSetConfigField: vi.fn(async () => ({ ok: true as const })),
    runReadHousekeepingConfig: vi.fn(async () => housekeeping()),
    runWriteHousekeepingConfig: vi.fn(async (args) => ({
      ok: true as const,
      effective: housekeeping({
        allow_byok_background: args.allow_byok_background ?? false,
        pause_background_ai_until: args.pause_background_ai_until ?? null,
      }),
    })),
    runCacheStats: vi.fn(async () => ({
      total_entries: 1,
      total_hits: 2,
      per_topic: [],
      last_gc_at: null,
    })),
    runCacheClear: vi.fn(async () => ({ ok: true as const, rows_deleted: 1 })),
    now: () => 1_700_000_000_000,
    subscribe: vi.fn((kind: string, cb: (event: unknown) => void) => {
      const list = subscriptions.get(kind) ?? [];
      list.push(cb);
      subscriptions.set(kind, list);
      return () => {
        const current = subscriptions.get(kind) ?? [];
        subscriptions.set(kind, current.filter((entry) => entry !== cb));
      };
    }),
    ...overrides,
  };
  const mount = mountAiModelsPage(opts);
  return { host, mount, opts, subscriptions };
};

describe('AI / Models account sign-in', () => {
  it('asks for a billing project or customer profile before opening the selected OAuth flow', async () => {
    const start = vi.fn();
    const open = vi.fn(() => ({ close: vi.fn() }));
    const { host, mount, opts } = mountFixture({
      initialTab: 'providers',
      document: { ...makeFakeDocument(), defaultView: { open } } as unknown as Document,
      runGetLLMConfig: async () => ({ config: {}, supports: { ai_accounts: true } }),
      aiAccountsCaller: async args => {
        if (args.action === 'start') { start(args); return {}; }
        return { providers: [{ provider: 'gemini' }, { provider: 'claude', profiles: ['uprof_one', 'uprof_two'] },
          { provider: 'chutes', unavailable: 'Register on server' }], accounts: [] };
      },
    });
    await mount.whenLoaded();
    const click = async (text: string) => {
      const button = findByTagText(host, 'button', text);
      for (const fn of button!.listeners.get('click') ?? []) fn({});
      await flush();
    };
    const auth = 'Slot 1: fast authentication';
    changeSelect(host, 'aria-label', auth, 'gemini');
    await click('Connect Gemini API');
    expect(open).not.toHaveBeenCalled();
    typeByAttrValue(host, 'aria-label', 'Google Cloud project ID for sign-in', 'demo-project');
    await click('Connect Gemini API');
    expect(start).toHaveBeenLastCalledWith({ action: 'start', provider: 'gemini', project_id: 'demo-project' });
    changeSelect(host, 'aria-label', auth, 'claude');
    await click('Link your Claude organization');
    expect(open).toHaveBeenCalledTimes(1);
    changeSelect(host, 'aria-label', 'Claude customer profile', 'uprof_two');
    await click('Link your Claude organization');
    expect(start).toHaveBeenLastCalledWith({ action: 'start', provider: 'claude', profile_id: 'uprof_two' });
    changeSelect(host, 'aria-label', auth, 'chutes');
    expect(findByTagText(host, 'button', 'Connect Chutes')).toBeNull();
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('restores the saved provider by endpoint and cancels a device sign-in without touching the previous slot', async () => {
    const cancel = vi.fn();
    let finishList!: () => void;
    const list = new Promise<void>(resolve => { finishList = resolve; });
    const listing = vi.fn(() => list);
    const { host, mount, opts } = mountFixture({
      initialTab: 'providers',
      runGetLLMConfig: async () => ({ config: { slot_1: { provider: 'openai-compatible', model: 'small',
        base_url: 'https://api.poe.com/v1', ai_connection_id: 'poe-a', has_key: false } }, supports: { ai_accounts: true } }),
      aiAccountsCaller: async args => {
        if (args.action === 'list') await listing();
        if (args.action === 'start') return { attempt: 'attempt', user_code: 'ABC-123', poll_after_ms: 5000,
          authorize_url: 'https://huggingface.co/device' };
        if (args.action === 'cancel') { cancel(args); return {}; }
        return { providers: [{ provider: 'poe' }, { provider: 'huggingface' }],
          accounts: [{ id: 'poe-a', label: 'Poe', provider: 'poe', uses: ['slot_1'], status: 'connected' }] };
      },
    });
    await flush();
    expect(listing).toHaveBeenCalledOnce();
    expect(mount.hasInFlightWork()).toBe(false);
    finishList();
    await mount.whenLoaded();
    const auth = 'Slot 1: fast authentication';
    expect(findByAttrValue(host, 'aria-label', auth)?.value).toBe('poe');
    changeSelect(host, 'aria-label', auth, 'huggingface');
    const click = async (text: string) => {
      const button = findByTagText(host, 'button', text);
      expect(button?.disabled).toBe(false);
      for (const fn of button!.listeners.get('click') ?? []) fn({});
      await flush();
    };
    await click('Connect Hugging Face');
    expect(mount.hasInFlightWork()).toBe(true);
    expect(findByTagText(host, 'code', 'ABC-123')).not.toBeNull();
    await click('Cancel sign-in');
    expect(mount.hasInFlightWork()).toBe(false);
    expect(cancel).toHaveBeenCalledWith({ action: 'cancel', attempt: 'attempt' });
    expect(findByTagText(host, 'code', 'ABC-123')).toBeNull();
    changeSelect(host, 'aria-label', auth, 'poe');
    expect(findByAttrValue(host, 'aria-label', 'Slot 1: fast account')?.value).toBe('poe-a');
    expect(findByAttrValue(host, 'aria-label', 'Slot 1: fast model')?.value).toBe('small');
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('probes the selected account before saving, preserves separate slot choices, and clears the reference on a key save', async () => {
    const probe = vi.fn(async () => ({ ok: true, diagnosis: 'ok' as const, detail: 'ok', elapsed_ms: 5 }));
    const { host, mount, opts } = mountFixture({
      initialTab: 'providers',
      runGetLLMConfig: async () => ({ config: {}, supports: { ai_accounts: true, slot_provider_name: true } }),
      aiAccountsCaller: async args => {
        if (args.action === 'models') return { models: [{ id: 'small', name: 'Small' }, { id: 'large', name: 'Large' }] };
        return { accounts: [{ id: 'saved', label: 'Personal', provider: 'chatgpt', uses: [], status: 'connected' }] };
      },
      runProbeLlmSource: probe,
    });
    await mount.whenLoaded();
    const click = async (text: string) => {
      const button = findByTagText(host, 'button', text);
      expect(button?.disabled).toBe(false);
      for (const fn of button!.listeners.get('click') ?? []) fn({});
      await flush();
    };
    changeSelect(host, 'aria-label', 'Slot 1: fast authentication', 'chatgpt');
    changeSelect(host, 'aria-label', 'Slot 1: fast account', 'saved');
    await flush();
    changeSelect(host, 'aria-label', 'Slot 1: fast thinking', 'off');
    await click('Test connection');
    expect(probe).toHaveBeenCalledWith({ target: { kind: 'slot', slot_key: 'slot_1' },
      draft: { model: 'small', provider: 'openai', thinking: 'off', ai_connection_id: 'saved' } });
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    await click('Save slot');
    await mount.saveByokSlot('slot_2', { provider: 'openai', model: 'large', ai_connection_id: 'saved', thinking: 'on' });
    expect(mount.getState().llmConfig).toMatchObject({
      slot_1: { model: 'small', ai_connection_id: 'saved', thinking: 'off', has_key: false },
      slot_2: { model: 'large', ai_connection_id: 'saved', thinking: 'on', has_key: false },
    });
    await mount.saveByokSlot('slot_1', { provider: 'openai', model: 'small', api_key: 'typed' });
    expect(mount.getState().llmConfig?.slot_1).not.toHaveProperty('ai_connection_id');
    expect(mount.getState().llmConfig?.slot_2).toHaveProperty('ai_connection_id', 'saved');
    mount.dispose();
  });
});

describe('D-174 D14 — AI / Models initial load', () => {
  it('keeps internal tabs and model choices large enough for frequent touch use', () => {
    expect(AI_MODELS_PAGE_STYLES).toMatch(
      /button\.ai-models-tab\s*\{[^}]*min-height:\s*36px/s,
    );
    expect(AI_MODELS_PAGE_STYLES).toMatch(
      /\.ai-models-choice-row button\s*\{[^}]*min-height:\s*36px/s,
    );
  });

  it('reads the existing RPCs and renders pending stubs for missing backend seams', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    expect(opts.runGetDefaultModelPref).toHaveBeenCalledTimes(1);
    expect(opts.runGetLLMConfig).toHaveBeenCalledTimes(1);
    expect(opts.runGetConfigSchema).toHaveBeenCalledTimes(1);
    expect(opts.runReadHousekeepingConfig).toHaveBeenCalledTimes(1);
    expect(opts.runCacheStats).toHaveBeenCalledTimes(1);
    expect(mount.cacheCard()).not.toBeNull();
    // D-174 R28 Slice C — embeddings is now a real slot card (the setter is
    // wired), not a pending stub. R29 — the "Local-only AI" (`require_local`)
    // pending stub is DROPPED (there is no local-AI; the sources are
    // slot_1 / slot_2 / free_pool / embeddings only), so it renders nowhere.
    expect(findByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'embeddings_slot')).not.toBeNull();
    expect(findByAttrValue(host, AI_MODELS_PENDING_CONTROL_ATTR, 'embeddings')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_PENDING_CONTROL_ATTR, 'require_local')).toBeNull();
    expect(mount.getState().failLoud).toBeNull();
    mount.dispose();
  });

  it('names every provider field and action by its owning source', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    const named = (attr: string, value: string): string | null =>
      findByAttrValue(host, attr, value)?.getAttribute('aria-label') ?? null;

    expect(named(AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider'))
      .toBe('Slot 1: fast protocol');
    expect(named(AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:model'))
      .toBe('Slot 2: better, slower thinking model');
    expect(named(AI_MODELS_SLOT_SAVE_ATTR, 'slot_1'))
      .toBe('Save Slot 1: fast');
    expect(named(AI_MODELS_SLOT_CLEAR_ATTR, 'slot_2'))
      .toBe('Clear Slot 2: better, slower thinking');
    expect(named(AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'provider'))
      .toBe('Embeddings slot protocol');
    expect(named(AI_MODELS_SLOT_SAVE_ATTR, 'embeddings_slot'))
      .toBe('Save Embeddings slot');
    expect(named(AI_MODELS_SLOT_CLEAR_ATTR, 'embeddings_slot'))
      .toBe('Clear Embeddings slot');

    expect(named(AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_1'))
      .toBe('Slot 1: fast chat tool catalog');
    expect(named(AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_2'))
      .toBe('Slot 2: better, slower thinking chat tool catalog');
    expect(named(AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'free_pool'))
      .toBe('Free pool chat tool catalog');

    expect(named(AI_MODELS_POOL_TOGGLE_ATTR, 'groq'))
      .toBe('Disable free-pool entry groq');
    expect(named(AI_MODELS_POOL_REMOVE_ATTR, 'groq'))
      .toBe('Remove free-pool entry groq');
    expect(named(AI_MODELS_POOL_ADD_FIELD_ATTR, 'provider'))
      .toBe('New free-pool entry protocol');
    expect(named(AI_MODELS_POOL_ADD_ATTR, ''))
      .toBe('Add free-pool API entry');
    mount.dispose();
  });

  it('exposes one roving tab stop with linked tabpanels', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    const preference = findByAttrValue(host, AI_MODELS_TAB_ATTR, 'preference')!;
    const providers = findByAttrValue(host, AI_MODELS_TAB_ATTR, 'providers')!;
    const providersPanel = findByAttrValue(
      host,
      AI_MODELS_TAB_PANEL_ATTR,
      'providers',
    )!;
    expect(preference.getAttribute('tabindex')).toBe('0');
    expect(providers.getAttribute('tabindex')).toBe('-1');
    expect(providers.getAttribute('aria-controls')).toBe(
      providersPanel.getAttribute('id'),
    );
    expect(providersPanel.getAttribute('role')).toBe('tabpanel');
    expect(providersPanel.getAttribute('aria-labelledby')).toBe(
      providers.getAttribute('id'),
    );

    const preventDefault = vi.fn();
    for (const listener of preference.listeners.get('keydown') ?? []) {
      listener({ key: 'ArrowRight', preventDefault });
    }
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(preference.getAttribute('tabindex')).toBe('-1');
    expect(providers.getAttribute('aria-selected')).toBe('true');
    expect(providers.getAttribute('tabindex')).toBe('0');
    expect(providersPanel.getAttribute('data-active')).toBe('true');
    mount.dispose();
  });

  it('surfaces D-167 fail-loud when the current preference cannot resolve', async () => {
    const { host, mount } = mountFixture({
      // The stored default points at slot_2, but only slot_1 is configured →
      // the default can't resolve to a configured source → fail loud.
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: 'slot_2' as const,
        updated_at: 1,
      })),
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          slot_1: {
            provider: 'anthropic',
            model: 'claude',
            has_key: true,
            speed: 'quality',
          },
        },
      })),
    });
    await mount.whenLoaded();

    expect(mount.getState().failLoud).toMatch(/The AI you picked is not available/);
    expect(findByAttr(host, AI_MODELS_FAIL_LOUD_ATTR)).not.toBeNull();
    mount.dispose();
  });
});

/** ⛔ A background call that failed (a recipe's AI step, an enrichment) used to leave a run-log line
 *  and nothing else; a retired model could fail every unattended call for days unseen. Each AI card
 *  now says how its last call ended, beside its spend. */
describe('Each AI card says how its last call ended', () => {
  const NOW = 1_700_000_000_000;
  const usageWith = (lastCalls: Record<string, ServerLlmUsageResponse['sources'][number]['last_call']>) =>
    vi.fn(async (): Promise<ServerLlmUsageResponse> => ({
      day: '2023-11-14',
      sources: [
        { id: 'slot_1', kind: 'chat_slot', label: 'Slot 1: fast', model: 'local-model', tokens_today: 120,
          over_limit: false, in_cooldown: false, ...(lastCalls.slot_1 ? { last_call: lastCalls.slot_1 } : {}) },
        { id: 'groq', kind: 'pool_entry', label: 'Free pool: groq', model: 'llama-free', tokens_today: 0,
          over_limit: false, in_cooldown: false, ...(lastCalls.groq ? { last_call: lastCalls.groq } : {}) },
      ],
      server_tokens_today: 120,
    }));

  it('reads the new UTC day while open and stops refreshing when Settings closes', async () => {
    const before = await usageWith({})();
    const usage = vi.fn().mockResolvedValueOnce(before).mockResolvedValue({
      ...before, day: '2023-11-15', server_tokens_today: 0,
      sources: before.sources.map(row => ({ ...row, tokens_today: 0 })),
    });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2023-11-14T23:59:59Z'));
      const { host, mount } = mountFixture({
        document: { ...makeFakeDocument(), defaultView: { setTimeout, clearTimeout } } as unknown as Document,
        initialTab: 'providers', runGetLLMUsage: usage, now: () => Date.now(),
      });
      await mount.whenLoaded();
      expect(hasText(host, '120 tokens today')).toBe(true);
      await vi.advanceTimersByTimeAsync(1500);
      expect(usage).toHaveBeenCalledTimes(2);
      expect(hasText(host, '120 tokens today')).toBe(false);
      expect(hasText(host, '0 tokens today')).toBe(true);
      mount.dispose();
      await vi.advanceTimersByTimeAsync(86_400_000);
      expect(usage).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('keeps the saved token limit when an older usage read arrives and distinguishes no cap from a spent cap', async () => {
    const before = await usageWith({})();
    const after: ServerLlmUsageResponse = { ...before, sources: [
      { ...before.sources[0]!, limit: 100, limit_unit: 'tokens', over_limit: true },
      { ...before.sources[1]!, limit: 50, limit_unit: 'tokens' },
    ] };
    let release!: () => void;
    const late = new Promise<ServerLlmUsageResponse>(resolve => { release = () => resolve(before); });
    const usage = vi.fn().mockResolvedValueOnce(before).mockReturnValueOnce(late).mockResolvedValue(after);
    const { host, mount } = mountFixture({ initialTab: 'providers', runGetLLMUsage: usage, now: () => NOW });
    await mount.whenLoaded();
    expect(hasText(host, 'No daily token limit')).toBe(true);
    const refresh = findByTagText(host, 'button', 'Refresh')!;
    for (const fn of refresh.listeners.get('click') ?? []) fn({});
    await mount.saveByokSlot('slot_1', { provider: 'openai-compatible', model: 'local-model', daily_budget_tokens: 100 });
    await vi.waitFor(() => expect(hasText(host, 'Daily limit reached')).toBe(true));
    release(); await late;
    expect(hasText(host, '120 of 100 tokens today')).toBe(true);
    expect(hasText(host, '50 left')).toBe(true);
    expect(hasText(host, 'No daily token limit')).toBe(false);
    mount.dispose();
  });

  it('on a slot card and a free-pool row, in the owner\'s words, with when', async () => {
    const { host, mount } = mountFixture({
      initialTab: 'providers',
      runGetLLMUsage: usageWith({
        slot_1: { at: NOW - 2 * 3_600_000, result: 'model_missing' },
        groq: { at: NOW - 5 * 60_000, result: 'answered', answered_by: 'llama-free-v2' },
      }),
    });
    await mount.whenLoaded();
    const slotLine = findByAttrValue(host, AI_MODELS_LAST_CALL_ATTR, 'slot_1');
    expect(slotLine?.textContent).toBe('Last call 2h ago: the provider does not have this model. '
      + 'It may have been retired or renamed. Choose another model here.');
    expect(slotLine?.getAttribute('data-last-call-result')).toBe('model_missing');
    expect(findByAttrValue(host, AI_MODELS_LAST_CALL_ATTR, 'groq')?.textContent)
      .toBe('Last call 5m ago: answered by llama-free-v2.');
    mount.dispose();
  });

  it('says nothing for a source with no last call', async () => {
    const { host, mount } = mountFixture({ initialTab: 'providers', runGetLLMUsage: usageWith({}) });
    await mount.whenLoaded();
    expect(findByAttr(host, AI_MODELS_LAST_CALL_ATTR)).toBeNull();
    mount.dispose();
  });

  it('names each ending, and says where to act on the ones the owner can fix', () => {
    const at = NOW - 30_000;
    const text = (result: ServerLlmSourceLastCall['result']) => lastCallText({ at, result }, NOW);
    expect(text('answered')).toBe('Last call just now: answered.');
    expect(text('output_limit')).toBe('Last call just now: the model used its whole output allowance before it answered, '
      + 'most likely on thinking. If this keeps happening, turn its thinking off here.');
    expect(text('auth')).toBe('Last call just now: the key was refused.');
    expect(text('rate_limited')).toBe('Last call just now: they asked Recued to slow down.');
    expect(text('provider_error')).toBe('Last call just now: they had trouble at their end.');
    expect(text('unreachable')).toBe('Last call just now: Recued could not reach it.');
    expect(text('rejected')).toBe('Last call just now: they refused the request.');
  });
});

describe('Set up Chat — focused first-run journey', () => {
  it('loads only setup state, saves slot_1 + the default, then returns to Chat', async () => {
    const onChatSetupComplete = vi.fn();
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      onChatSetupComplete,
      chatSetupReturnHref: '#chat/session/chat%2Fone',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ATTR)).not.toBeNull();
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR)?.value).toBe('openai');
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR)?.value).toBe('gpt-4.1-mini');
    expect(findByAttr(host, AI_MODELS_TAB_ATTR)).toBeNull();
    expect(opts.runGetLlmPrompts).not.toHaveBeenCalled();
    expect(opts.runGetConfigSchema).not.toHaveBeenCalled();
    expect(opts.runReadHousekeepingConfig).not.toHaveBeenCalled();
    expect(opts.runCacheStats).not.toHaveBeenCalled();

    const advanced = findByAttr(host, AI_MODELS_CHAT_SETUP_ADVANCED_ATTR);
    expect(advanced?.getAttribute('href')).toBe('#settings/ai-models');
    expect(findByTagText(host, 'a', 'Back to Chat')?.getAttribute('href'))
      .toBe('#chat/session/chat%2Fone');
    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'sk-setup');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    await flush();

    expect(opts.runSetLLMSlot).toHaveBeenCalledWith({
      slot_key: 'slot_1',
      slot: expect.objectContaining({
        provider: 'openai',
        model: 'gpt-4.1-mini',
        api_key: 'sk-setup',
        speed: 'fast',
      }),
    });
    expect(opts.runSetDefaultModelPref).toHaveBeenCalledWith({
      source_id: 'slot_1',
    });
    expect(onChatSetupComplete).toHaveBeenCalledTimes(1);
    expect(
      findByAttrValue(host, AI_MODELS_CHAT_SETUP_STATUS_ATTR, 'ready'),
    ).not.toBeNull();
    expect(findByTagText(host, 'a', 'Start chatting')?.getAttribute('href'))
      .toBe('#chat/session/chat%2Fone');
    mount.dispose();
  });

  it('does not submit a model while its IME composition is active', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();

    inputByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR, '会話モデル');
    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'sk-ime-test');
    const model = findByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR)!;
    const composingPreventDefault = vi.fn();
    for (const listener of model.listeners.get('keydown') ?? []) {
      listener({
        key: 'Enter',
        isComposing: true,
        preventDefault: composingPreventDefault,
      });
    }
    expect(composingPreventDefault).not.toHaveBeenCalled();
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();

    const submitPreventDefault = vi.fn();
    for (const listener of model.listeners.get('keydown') ?? []) {
      listener({
        key: 'Enter',
        isComposing: false,
        preventDefault: submitPreventDefault,
      });
    }
    expect(submitPreventDefault).toHaveBeenCalledTimes(1);
    expect(opts.runSetLLMSlot).toHaveBeenCalledTimes(1);
    await flush();
    mount.dispose();
  });

  it('owns and serializes both writes in the new-source handoff', async () => {
    let resolveSlot!: (value: { ok: true }) => void;
    let resolvePreference!: (value: {
      source_id: 'slot_1';
      updated_at: number;
    }) => void;
    const runSetLLMSlot = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => {
        resolveSlot = resolve;
      }),
    );
    const runSetDefaultModelPref = vi.fn(
      () => new Promise<{
        source_id: 'slot_1';
        updated_at: number;
      }>((resolve) => {
        resolvePreference = resolve;
      }),
    );
    const onChatSetupComplete = vi.fn();
    const { host, mount } = mountFixture({
      initialView: 'chat-setup',
      onChatSetupComplete,
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
      runSetLLMSlot,
      runSetDefaultModelPref,
    });
    await mount.whenLoaded();
    expect(mount.hasInFlightWork()).toBe(false);

    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'sk-setup');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    expect(mount.hasInFlightWork()).toBe(true);

    const saving = findByAttrValue(
      host,
      AI_MODELS_CHAT_SETUP_SUBMIT_ATTR,
      'new',
    );
    expect(saving?.textContent).toBe('Saving setup…');
    expect(saving?.getAttribute('aria-disabled')).toBe('true');
    expect(saving?.getAttribute('aria-busy')).toBe('true');
    expect(saving?.disabled).toBe(false);
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR)?.disabled)
      .toBe(true);
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR)?.readOnly)
      .toBe(true);
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    expect(runSetLLMSlot).toHaveBeenCalledTimes(1);
    expect(runSetDefaultModelPref).not.toHaveBeenCalled();

    resolveSlot({ ok: true });
    await flush();
    const finishing = findByAttrValue(
      host,
      AI_MODELS_CHAT_SETUP_STATUS_ATTR,
      'saving',
    );
    expect(finishing?.textContent).toBe('Finishing off…');
    expect(finishing?.getAttribute('role')).toBe('status');
    expect(finishing?.getAttribute('tabindex')).toBe('-1');
    expect(runSetDefaultModelPref).toHaveBeenCalledTimes(1);
    expect(onChatSetupComplete).not.toHaveBeenCalled();
    expect(mount.hasInFlightWork()).toBe(true);

    resolvePreference({ source_id: 'slot_1', updated_at: 1 });
    await flush();
    expect(
      findByAttrValue(host, AI_MODELS_CHAT_SETUP_STATUS_ATTR, 'ready'),
    ).not.toBeNull();
    expect(runSetLLMSlot).toHaveBeenCalledTimes(1);
    expect(runSetDefaultModelPref).toHaveBeenCalledTimes(1);
    expect(onChatSetupComplete).toHaveBeenCalledTimes(1);
    expect(mount.hasInFlightWork()).toBe(false);
    mount.dispose();
  });

  it('keeps validation local and does not write an empty key', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)?.textContent)
      .toContain('a key');
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    expect(opts.runSetDefaultModelPref).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('requires and saves the address for another, OpenAI-compatible provider', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();

    changeSelect(
      host,
      AI_MODELS_CHAT_SETUP_PROVIDER_ATTR,
      '',
      'openai-compatible',
    );
    inputByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR, 'local-chat');
    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'local-key');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)?.textContent)
      .toContain('the address');
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();

    inputByAttr(
      host,
      AI_MODELS_CHAT_SETUP_BASE_URL_ATTR,
      'http://127.0.0.1:11434/v1',
    );
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    await flush();
    expect(opts.runSetLLMSlot).toHaveBeenCalledWith({
      slot_key: 'slot_1',
      slot: expect.objectContaining({
        provider: 'openai-compatible',
        model: 'local-chat',
        api_key: 'local-key',
        base_url: 'http://127.0.0.1:11434/v1',
      }),
    });
    mount.dispose();
  });

  it('names local models and tells only them that any word stands in for a key', async () => {
    // An owner with only Ollama or LM Studio found neither named on this list,
    // then was refused at Save for a key their model does not have.
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();
    const localKeyCopy = 'A local model that needs none takes any word, such as "none".';

    const compatible = findByAttr(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR)!
      .children.find((option) => option.value === 'openai-compatible');
    expect(compatible?.textContent).toContain('Ollama');
    expect(compatible?.textContent).toContain('LM Studio');

    // OpenAI takes a real key, so neither its hint nor its refusal offers a word.
    expect(hasText(host, localKeyCopy)).toBe(false);
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)?.textContent)
      .toBe('Type a key to connect this AI.');

    // The form is not rebuilt on a provider change; the hints follow it.
    changeSelect(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR, '', 'openai-compatible');
    expect(hasText(host, localKeyCopy)).toBe(true);
    expect(hasText(host, 'use the name Ollama or LM Studio shows')).toBe(true);
    changeSelect(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR, '', 'openai');
    expect(hasText(host, localKeyCopy)).toBe(false);
    expect(hasText(host, 'Ollama or LM Studio shows')).toBe(false);

    changeSelect(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR, '', 'openai-compatible');
    inputByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR, 'llama3.2');
    inputByAttr(
      host,
      AI_MODELS_CHAT_SETUP_BASE_URL_ATTR,
      'http://127.0.0.1:11434/v1',
    );
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)?.textContent)
      .toBe(`Type a key to connect this AI. ${localKeyCopy}`);
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();

    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'none');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    await flush();
    expect(opts.runSetLLMSlot).toHaveBeenCalledWith({
      slot_key: 'slot_1',
      slot: expect.objectContaining({
        provider: 'openai-compatible',
        model: 'llama3.2',
        api_key: 'none',
        base_url: 'http://127.0.0.1:11434/v1',
      }),
    });
    mount.dispose();
  });

  /** ⛔ The suggested names go stale on the provider's schedule: Google refused `gemini-2.5-flash` to
   *  new users two weeks before its shutdown date, and setup saved it untested, so the owner's first
   *  chat failed. Setup now asks the provider first, and a definite answer stops it at the field. */
  it('asks the provider before saving, and stops at the model field when it has no such model', async () => {
    let answer!: (result: ServerLlmProbeResult) => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { answer = resolve; }));
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({ source_id: null, updated_at: 0 })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
      runProbeLlmSource,
    });
    await mount.whenLoaded();

    changeSelect(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR, '', 'google');
    inputByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR, 'gemini-2.5-flash');
    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'AIza-test');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    expect(findByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new')?.textContent).toBe('Checking the AI…');
    expect(mount.hasInFlightWork()).toBe(true);
    expect(runProbeLlmSource).toHaveBeenCalledWith({
      target: { kind: 'slot', slot_key: 'slot_1' },
      draft: { provider: 'google', model: 'gemini-2.5-flash', api_key: 'AIza-test' },
    });

    answer({ ok: false, diagnosis: 'model_missing', detail: 'LLM error (404): no longer available', elapsed_ms: 40 });
    await flush();
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    expect(opts.runSetDefaultModelPref).not.toHaveBeenCalled();
    expect(findByAttrValue(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR, 'model')?.textContent).toBe(
      'Google does not have a model called "gemini-2.5-flash". It may have been retired or renamed, or the name may be mistyped.');
    const model = findByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR)!;
    expect(model.getAttribute('aria-invalid')).toBe('true');
    expect(model.readOnly).toBe(false);
    expect(findByAttrValue(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR, 'key')).toBeNull();
    expect(mount.hasInFlightWork()).toBe(false);

    // Another name, and the provider has it: saved as before.
    runProbeLlmSource.mockImplementationOnce(async (): Promise<ServerLlmProbeResult> => ({ ok: true, diagnosis: 'ok', elapsed_ms: 40 }));
    inputByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR, 'gemini-3.8-flash');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    await flush();
    expect(opts.runSetLLMSlot).toHaveBeenCalledWith({
      slot_key: 'slot_1',
      slot: expect.objectContaining({ provider: 'google', model: 'gemini-3.8-flash', api_key: 'AIza-test' }),
    });
    expect(opts.runSetDefaultModelPref).toHaveBeenCalledWith({ source_id: 'slot_1' });
    mount.dispose();
  });

  it('stops at the key field when the provider refuses the key', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({ source_id: null, updated_at: 0 })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
      runProbeLlmSource: vi.fn(async () => ({ ok: false, diagnosis: 'auth' as const, detail: 'LLM auth failed (401)', elapsed_ms: 40 })),
    });
    await mount.whenLoaded();
    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'sk-wrong');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    await flush();
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    expect(findByAttrValue(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR, 'key')?.textContent).toBe('That key was refused. Check it.');
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR)?.getAttribute('aria-invalid')).toBe('true');
    mount.dispose();
  });

  /** Only a definite answer about a field stops setup. A slow local model is still a working one,
   *  and a chat that fails later says why. */
  it.each([
    ['no answer in time', { ok: false, diagnosis: 'unreachable', detail: 'LLM call timed out after 20000ms', elapsed_ms: 20_000 }],
    ['a rate limit', { ok: false, diagnosis: 'rate_limited', detail: 'LLM rate limited (429)', elapsed_ms: 40 }],
    ['their outage', { ok: false, diagnosis: 'provider_error', detail: 'LLM server error (503)', elapsed_ms: 40 }],
    ['another refusal', { ok: false, diagnosis: 'rejected', detail: 'LLM error (400): max_tokens too small', elapsed_ms: 40 }],
    ['no way to ask', new Error('Test connection is not wired on this server')],
  ] as const)('saves anyway on %s', async (_name, outcome) => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({ source_id: null, updated_at: 0 })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
      runProbeLlmSource: vi.fn(async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome as ServerLlmProbeResult;
      }),
    });
    await mount.whenLoaded();
    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'sk-setup');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    await flush();
    expect(opts.runSetLLMSlot).toHaveBeenCalledTimes(1);
    expect(opts.runSetDefaultModelPref).toHaveBeenCalledWith({ source_id: 'slot_1' });
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)).toBeNull();
    mount.dispose();
  });

  it('rejects a malformed compatible Base URL before saving', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();

    changeSelect(
      host,
      AI_MODELS_CHAT_SETUP_PROVIDER_ATTR,
      '',
      'openai-compatible',
    );
    inputByAttr(host, AI_MODELS_CHAT_SETUP_MODEL_ATTR, 'local-chat');
    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'local-key');
    inputByAttr(
      host,
      AI_MODELS_CHAT_SETUP_BASE_URL_ATTR,
      'localhost:11434/v1',
    );
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');

    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)?.textContent)
      .toContain('http:// or https://');
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('clears the masked key when the provider changes', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();

    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'sk-openai');
    changeSelect(host, AI_MODELS_CHAT_SETUP_PROVIDER_ATTR, '', 'anthropic');
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR)?.value).toBe('');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');

    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)?.textContent)
      .toContain('a key');
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('clears a stale custom endpoint when saving a standard provider', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          slot_1: {
            provider: 'openai-compatible',
            model: 'old-model',
            base_url: 'https://old-endpoint.invalid/v1',
            has_key: false,
          },
        },
      })),
    });
    await mount.whenLoaded();

    inputByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR, 'sk-openai');
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'new');
    await flush();

    const written = vi.mocked(opts.runSetLLMSlot).mock.calls[0]![0].slot;
    expect(written).not.toHaveProperty('base_url');
    mount.dispose();
  });

  it('recognizes an already-selected source instead of asking for its key again', async () => {
    const { host, mount } = mountFixture({ initialView: 'chat-setup' });
    await mount.whenLoaded();

    expect(
      findByAttrValue(host, AI_MODELS_CHAT_SETUP_STATUS_ATTR, 'ready'),
    ).not.toBeNull();
    expect(hasText(host, 'Fast · openai-compatible')).toBe(true);
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR)).toBeNull();
    mount.dispose();
  });

  it('fails closed when the current LLM config cannot be read', async () => {
    const { host, mount, opts } = mountFixture({
      initialView: 'chat-setup',
      runGetLLMConfig: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_ERROR_ATTR)?.textContent)
      .toContain('Recued could not read');
    expect(hasText(host, 'Try again')).toBe(true);
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR)).toBeNull();
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('shows a stable finishing state while selecting an existing source', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onChatSetupComplete = vi.fn();
    const { host, mount } = mountFixture({
      initialView: 'chat-setup',
      onChatSetupComplete,
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: null,
        updated_at: 0,
      })),
      runSetDefaultModelPref: vi.fn(async ({ source_id }) => {
        await gate;
        return { source_id, updated_at: 1 };
      }),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_SOURCE_ATTR)).not.toBeNull();
    clickByAttrValue(host, AI_MODELS_CHAT_SETUP_SUBMIT_ATTR, 'existing');
    expect(
      findByAttrValue(host, AI_MODELS_CHAT_SETUP_STATUS_ATTR, 'saving'),
    ).not.toBeNull();
    expect(findByAttr(host, AI_MODELS_CHAT_SETUP_KEY_ATTR)).toBeNull();

    release();
    await flush();
    expect(onChatSetupComplete).toHaveBeenCalledTimes(1);
    mount.dispose();
  });
});

describe('D-174 D14 — AI / Models write-through controls', () => {
  it('keeps model preference selection focusable, busy, and single-flight', async () => {
    let resolvePreference!: (value: {
      source_id: 'slot_1' | 'slot_2' | 'free_pool';
      updated_at: number;
    }) => void;
    const runSetDefaultModelPref = vi.fn(
      () => new Promise<{
        source_id: 'slot_1' | 'slot_2' | 'free_pool';
        updated_at: number;
      }>((resolve) => {
        resolvePreference = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runSetDefaultModelPref });
    await mount.whenLoaded();
    expect(mount.hasInFlightWork()).toBe(false);

    clickByAttrValue(host, AI_MODELS_MODEL_PREF_BUTTON_ATTR, 'free_pool');
    const pending = findByAttrValue(
      host,
      AI_MODELS_MODEL_PREF_BUTTON_ATTR,
      'free_pool',
    );
    const sibling = findByAttrValue(
      host,
      AI_MODELS_MODEL_PREF_BUTTON_ATTR,
      'slot_1',
    );
    expect(pending?.textContent).toContain('Selecting ');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    expect(sibling?.getAttribute('aria-disabled')).toBe('true');
    expect(sibling?.getAttribute('aria-busy')).toBeNull();
    expect(mount.hasInFlightWork()).toBe(true);
    clickByAttrValue(host, AI_MODELS_MODEL_PREF_BUTTON_ATTR, 'free_pool');
    clickByAttrValue(host, AI_MODELS_MODEL_PREF_BUTTON_ATTR, 'slot_1');
    expect(runSetDefaultModelPref).toHaveBeenCalledTimes(1);

    resolvePreference({ source_id: 'free_pool', updated_at: 2 });
    await flush();
    const selected = findByAttrValue(
      host,
      AI_MODELS_MODEL_PREF_BUTTON_ATTR,
      'free_pool',
    );
    expect(selected?.textContent).toContain('Selected:');
    expect(selected?.getAttribute('aria-disabled')).toBeNull();
    expect(selected?.getAttribute('aria-busy')).toBeNull();
    expect(mount.hasInFlightWork()).toBe(false);
    mount.dispose();
  });

  it('keeps BYOK slot save focusable, busy, and single-flight', async () => {
    let resolveSave!: (value: { ok: true }) => void;
    const runSetLLMSlot = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => {
        resolveSave = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runSetLLMSlot });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    const pending = findByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    const sibling = findByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    const clear = findByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'slot_1');
    expect(pending?.textContent).toBe('Saving slot…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    expect(sibling?.getAttribute('aria-disabled')).toBe('true');
    expect(clear?.getAttribute('aria-disabled')).toBe('true');
    expect(findByAttrValue(
      host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_1:model',
    )?.readOnly).toBe(true);
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'slot_1');
    expect(runSetLLMSlot).toHaveBeenCalledTimes(1);

    resolveSave({ ok: true });
    await flush();
    const settled = findByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    expect(settled?.textContent).toBe('Save slot');
    expect(settled?.getAttribute('aria-disabled')).toBeNull();
    expect(settled?.getAttribute('aria-busy')).toBeNull();
    mount.dispose();
  });

  it('requires labelled confirmation before clearing a BYOK slot', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'slot_1');
    const dialog = findByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_DIALOG_ATTR,
      'slot_1',
    );
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).not.toBeNull();
    expect(dialog?.getAttribute('aria-describedby')).not.toBeNull();
    expect(hasText(dialog!, 'Clear Slot 1: fast?')).toBe(true);
    expect(hasText(dialog!, 'deletes the settings and the key')).toBe(true);
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();

    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_CANCEL_ATTR, 'slot_1');
    expect(findByAttr(host, AI_MODELS_SLOT_CLEAR_DIALOG_ATTR)).toBeNull();
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();

    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'slot_1');
    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR, 'slot_1');
    await flush();
    expect(opts.runSetLLMSlot).toHaveBeenCalledTimes(1);
    expect(opts.runSetLLMSlot).toHaveBeenLastCalledWith({
      slot_key: 'slot_1',
      slot: null,
    });
    expect(findByAttr(host, AI_MODELS_SLOT_CLEAR_DIALOG_ATTR)).toBeNull();
    mount.dispose();
  });

  it('keeps a confirmed BYOK slot clear owned and single-flight through failure', async () => {
    let rejectClear!: (reason: Error) => void;
    const runSetLLMSlot = vi.fn(
      () => new Promise<{ ok: true }>((_resolve, reject) => {
        rejectClear = reject;
      }),
    );
    const { host, mount } = mountFixture({ runSetLLMSlot });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'slot_1');
    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR, 'slot_1');
    const pendingDialog = findByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_DIALOG_ATTR,
      'slot_1',
    );
    const pendingConfirm = findByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR,
      'slot_1',
    );
    const pendingCancel = findByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_CANCEL_ATTR,
      'slot_1',
    );
    expect(pendingDialog?.getAttribute('aria-busy')).toBe('true');
    expect(pendingConfirm?.textContent).toBe('Clearing slot…');
    expect(pendingConfirm?.getAttribute('aria-disabled')).toBe('true');
    expect(pendingConfirm?.getAttribute('aria-busy')).toBe('true');
    expect(pendingConfirm?.disabled).toBe(false);
    expect(pendingCancel?.getAttribute('aria-disabled')).toBe('true');
    expect(pendingCancel?.disabled).toBe(false);
    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR, 'slot_1');
    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_CANCEL_ATTR, 'slot_1');
    expect(runSetLLMSlot).toHaveBeenCalledTimes(1);
    expect(findByAttr(host, AI_MODELS_SLOT_CLEAR_DIALOG_ATTR)).not.toBeNull();

    rejectClear(new Error('clear failed'));
    await flush();
    const retry = findByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR,
      'slot_1',
    );
    expect(findByAttr(host, AI_MODELS_SLOT_CLEAR_DIALOG_ATTR)).not.toBeNull();
    expect(hasText(host, 'clear failed')).toBe(true);
    expect(retry?.textContent).toBe('Clear slot');
    expect(retry?.getAttribute('aria-disabled')).toBeNull();
    expect(retry?.getAttribute('aria-busy')).toBeNull();
    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_CANCEL_ATTR, 'slot_1');
    expect(findByAttr(host, AI_MODELS_SLOT_CLEAR_DIALOG_ATTR)).toBeNull();
    mount.dispose();
  });

  it('routes embeddings Clear through the shared labelled confirmation', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'embeddings_slot');
    const dialog = findByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_DIALOG_ATTR,
      'embeddings_slot',
    );
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(hasText(dialog!, 'Clear Embeddings slot?')).toBe(true);
    expect(hasText(dialog!, 'deletes the settings and the key')).toBe(true);
    expect(opts.runSetEmbeddingsSlot).not.toHaveBeenCalled();

    clickByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_CANCEL_ATTR,
      'embeddings_slot',
    );
    expect(findByAttr(host, AI_MODELS_SLOT_CLEAR_DIALOG_ATTR)).toBeNull();
    expect(opts.runSetEmbeddingsSlot).not.toHaveBeenCalled();

    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'embeddings_slot');
    clickByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_CONFIRM_ATTR,
      'embeddings_slot',
    );
    await flush();
    expect(opts.runSetEmbeddingsSlot).toHaveBeenCalledTimes(1);
    expect(opts.runSetEmbeddingsSlot).toHaveBeenLastCalledWith({ slot: null });
    expect(findByAttr(host, AI_MODELS_SLOT_CLEAR_DIALOG_ATTR)).toBeNull();
    mount.dispose();
  });

  it('writes model preference and reflects the live broadcast', async () => {
    const { mount, opts, subscriptions } = mountFixture();
    await mount.whenLoaded();

    // The picker speaks source_id directly — the rpc persists the chosen id
    // (the server resolves source_id → {layer, model_hint} live).
    await mount.setModelPreference('slot_1');
    expect(opts.runSetDefaultModelPref).toHaveBeenCalledWith({ source_id: 'slot_1' });
    const writtenPref = mount.getState().modelPreference;
    expect(writtenPref.kind).toBe('resolved');
    if (writtenPref.kind === 'resolved') {
      expect(writtenPref.source_id).toBe('slot_1');
      expect(writtenPref.options.find((o) => o.selected)!.id).toBe('slot_1');
    }

    // The broadcast carries source_id (canonical) + a resolved {layer,model_hint}
    // snapshot; the Settings picker keys on source_id.
    subscriptions.get('chat.default_model_pref_changed')![0]!({
      kind: 'chat.default_model_pref_changed',
      source_id: 'free_pool',
      layer: 'free_pool',
      updated_at: 7,
    });
    const pref = mount.getState().modelPreference;
    expect(pref.kind).toBe('resolved');
    if (pref.kind === 'resolved') expect(pref.source_id).toBe('free_pool');
    mount.dispose();
  });

  it('writes BYOK slots + free-pool management through the field-level RPCs', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();

    await mount.saveByokSlot('slot_2', {
      provider: 'anthropic',
      model: 'claude-3',
      api_key: 'sk-ant',
      speed: 'thinking',
    });
    // Only slot_2 crosses the wire — slot_1 is NOT resent (the two-tab
    // clobber fix): the call carries just this slot, not the whole config.
    expect(opts.runSetLLMSlot).toHaveBeenLastCalledWith({
      slot_key: 'slot_2',
      slot: expect.objectContaining({
        provider: 'anthropic',
        model: 'claude-3',
        api_key: 'sk-ant',
        speed: 'thinking',
      }),
    });

    await mount.setFreePoolEntryEnabled('groq', false);
    expect(opts.runSetFreePoolEntryEnabled).toHaveBeenLastCalledWith({
      id: 'groq',
      enabled: false,
    });

    await mount.addFreePoolApiEntry({
      id: 'openrouter',
      provider: 'openai-compatible',
      model: 'free-model',
      api_key: 'or-key',
      base_url: 'https://openrouter.ai/api/v1',
    });
    expect(opts.runUpsertFreePoolEntry).toHaveBeenLastCalledWith({
      entry: expect.objectContaining({
        id: 'openrouter',
        type: 'api',
        enabled: true,
      }),
    });
    mount.dispose();
  });

  it('clears a slot via setLLMSlot with slot:null', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();
    await mount.clearByokSlot('slot_1');
    expect(opts.runSetLLMSlot).toHaveBeenLastCalledWith({ slot_key: 'slot_1', slot: null });
    mount.dispose();
  });

  it('preserves a sibling provider draft while a slot save rerenders', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    const siblingModel = findByAttrValue(
      host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_2:model',
    )!;
    siblingModel.value = 'draft-model-id';
    for (const listener of siblingModel.listeners.get('input') ?? []) listener({});

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    expect(findByAttrValue(
      host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_2:model',
    )?.value).toBe('draft-model-id');
    mount.dispose();
  });

  it('preserves an embeddings draft across a sibling provider action', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    changeSelect(host, AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'provider', 'openai-compatible');
    const values: ReadonlyArray<readonly [string, string]> = [
      ['model', 'text-embedding-demo'],
      ['api-key', 'embedding-secret'],
      ['base-url', 'https://embeddings.example.test/v1'],
    ];
    for (const [field, value] of values) {
      const input = findByAttrValue(
        host,
        AI_MODELS_EMBEDDINGS_FIELD_ATTR,
        field,
      )!;
      input.value = value;
      for (const listener of input.listeners.get('input') ?? []) listener({});
    }

    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    await flush();
    expect(findByAttrValue(
      host,
      AI_MODELS_EMBEDDINGS_FIELD_ATTR,
      'model',
    )?.value).toBe('text-embedding-demo');
    expect(findByAttrValue(
      host,
      AI_MODELS_EMBEDDINGS_FIELD_ATTR,
      'api-key',
    )?.value).toBe('embedding-secret');

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'embeddings_slot');
    await flush();
    expect(opts.runSetEmbeddingsSlot).toHaveBeenLastCalledWith({
      slot: expect.objectContaining({
        provider: 'openai-compatible',
        model: 'text-embedding-demo',
        api_key: 'embedding-secret',
        base_url: 'https://embeddings.example.test/v1',
      }),
    });
    expect(findByAttrValue(
      host,
      AI_MODELS_EMBEDDINGS_FIELD_ATTR,
      'api-key',
    )?.value).toBe('');
    mount.dispose();
  });

  it('keeps embeddings slot save focusable, busy, and single-flight', async () => {
    let resolveSave!: (value: { ok: true }) => void;
    const runSetEmbeddingsSlot = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => {
        resolveSave = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runSetEmbeddingsSlot });
    await mount.whenLoaded();

    // A complete draft: an incomplete one is answered without a request.
    changeSelect(host, AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'provider', 'openai');
    typeByAttrValue(host, AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'model', 'text-embedding-3-small');
    typeByAttrValue(host, AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'api-key', 'sk-embed');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'embeddings_slot');
    const pending = findByAttrValue(
      host,
      AI_MODELS_SLOT_SAVE_ATTR,
      'embeddings_slot',
    );
    const clear = findByAttrValue(
      host,
      AI_MODELS_SLOT_CLEAR_ATTR,
      'embeddings_slot',
    );
    expect(pending?.textContent).toBe('Saving slot…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    expect(clear?.getAttribute('aria-disabled')).toBe('true');
    expect(findByAttrValue(
      host,
      AI_MODELS_EMBEDDINGS_FIELD_ATTR,
      'model',
    )?.readOnly).toBe(true);
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'embeddings_slot');
    clickByAttrValue(host, AI_MODELS_SLOT_CLEAR_ATTR, 'embeddings_slot');
    expect(runSetEmbeddingsSlot).toHaveBeenCalledTimes(1);

    resolveSave({ ok: true });
    await flush();
    const settled = findByAttrValue(
      host,
      AI_MODELS_SLOT_SAVE_ATTR,
      'embeddings_slot',
    );
    expect(settled?.textContent).toBe('Save slot');
    expect(settled?.getAttribute('aria-disabled')).toBeNull();
    expect(settled?.getAttribute('aria-busy')).toBeNull();
    mount.dispose();
  });

  it('clears a persisted slot the address when the owner empties the field', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    // OpenAI-compatible needs an address (see the refusal test below), so the
    // owner who empties it is going back to OpenAI itself.
    changeSelect(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider', 'openai');
    const baseUrl = findByAttrValue(
      host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_1:base-url',
    )!;
    baseUrl.value = '';
    for (const listener of baseUrl.listeners.get('input') ?? []) listener({});
    const apiKey = findByAttrValue(
      host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_1:api-key',
    )!;
    apiKey.value = 'replacement-key';
    for (const listener of apiKey.listeners.get('input') ?? []) listener({});

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    const written = vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0].slot;
    expect(written).not.toHaveProperty('base_url');
    expect(written!.provider).toBe('openai');
    mount.dispose();
  });

  it('removes a free-pool entry via removeFreePoolEntry (the prior gap)', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();
    // The Remove button is rendered for the configured entry.
    expect(findByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq')).not.toBeNull();
    await mount.removeFreePoolEntry('groq');
    expect(opts.runRemoveFreePoolEntry).toHaveBeenLastCalledWith({ id: 'groq' });
    // Local state drops the entry after the server confirms.
    expect(mount.getState().llmConfig?.free_pool).toEqual([]);
    mount.dispose();
  });

  it('requires confirmation before removing a rendered free-pool entry', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_REMOVE_DIALOG_ATTR,
      'groq',
    )).not.toBeNull();
    expect(opts.runRemoveFreePoolEntry).not.toHaveBeenCalled();

    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_CANCEL_ATTR, 'groq');
    expect(findByAttr(host, AI_MODELS_POOL_REMOVE_DIALOG_ATTR)).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq'))
      .not.toBeNull();

    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_CONFIRM_ATTR, 'groq');
    await flush();
    expect(opts.runRemoveFreePoolEntry).toHaveBeenCalledTimes(1);
    expect(findByAttr(host, AI_MODELS_POOL_REMOVE_DIALOG_ATTR)).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq')).toBeNull();
    mount.dispose();
  });

  it('keeps pool removal focusable, busy, and single-flight', async () => {
    let resolveRemove!: (value: { ok: true; removed: true }) => void;
    const runRemoveFreePoolEntry = vi.fn(
      () => new Promise<{ ok: true; removed: true }>((resolve) => {
        resolveRemove = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runRemoveFreePoolEntry });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_CONFIRM_ATTR, 'groq');
    const dialog = findByAttrValue(
      host,
      AI_MODELS_POOL_REMOVE_DIALOG_ATTR,
      'groq',
    );
    const confirm = findByAttrValue(
      host,
      AI_MODELS_POOL_REMOVE_CONFIRM_ATTR,
      'groq',
    );
    const cancel = findByAttrValue(
      host,
      AI_MODELS_POOL_REMOVE_CANCEL_ATTR,
      'groq',
    );
    expect(dialog?.getAttribute('aria-busy')).toBe('true');
    expect(confirm?.textContent).toBe('Removing…');
    expect(confirm?.getAttribute('aria-disabled')).toBe('true');
    expect(confirm?.getAttribute('aria-busy')).toBe('true');
    expect(confirm?.disabled).toBe(false);
    expect(cancel?.getAttribute('aria-disabled')).toBe('true');
    expect(cancel?.disabled).toBe(false);
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_CONFIRM_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_CANCEL_ATTR, 'groq');
    expect(runRemoveFreePoolEntry).toHaveBeenCalledTimes(1);

    resolveRemove({ ok: true, removed: true });
    await flush();
    expect(findByAttr(host, AI_MODELS_POOL_REMOVE_DIALOG_ATTR)).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq')).toBeNull();
    mount.dispose();
  });

  it('keeps a failed pool removal confirmable for retry', async () => {
    const { host, mount, opts } = mountFixture({
      runRemoveFreePoolEntry: vi.fn(async () => {
        throw new Error('remove failed');
      }),
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_CONFIRM_ATTR, 'groq');
    await flush();

    expect(opts.runRemoveFreePoolEntry).toHaveBeenCalledTimes(1);
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).not.toBeNull();
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_REMOVE_DIALOG_ATTR,
      'groq',
    )).not.toBeNull();
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_REMOVE_CONFIRM_ATTR,
      'groq',
    )?.disabled).toBe(false);
    mount.dispose();
  });

  it('preserves the free-pool add draft across a sibling toggle', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    const id = findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'id',
    )!;
    const model = findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'model',
    )!;
    id.value = 'draft-entry';
    model.value = 'draft-model';
    for (const listener of id.listeners.get('input') ?? []) listener({});
    for (const listener of model.listeners.get('input') ?? []) listener({});

    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    await flush();
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'id',
    )?.value).toBe('draft-entry');
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'model',
    )?.value).toBe('draft-model');
    mount.dispose();
  });

  it('keeps each free-pool toggle focusable, busy, and single-flight', async () => {
    let resolveToggle!: (value: { ok: true; found: true }) => void;
    const runSetFreePoolEntryEnabled = vi.fn(
      () => new Promise<{ ok: true; found: true }>((resolve) => {
        resolveToggle = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runSetFreePoolEntryEnabled });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    const pending = findByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    const remove = findByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
    expect(pending?.textContent).toBe('Disabling…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    expect(remove?.getAttribute('aria-disabled')).toBe('true');
    expect(remove?.disabled).toBe(false);
    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
    expect(runSetFreePoolEntryEnabled).toHaveBeenCalledTimes(1);
    expect(findByAttr(host, AI_MODELS_POOL_REMOVE_DIALOG_ATTR)).toBeNull();

    resolveToggle({ ok: true, found: true });
    await flush();
    const settled = findByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    expect(settled?.textContent).toBe('Enable');
    expect(settled?.getAttribute('aria-disabled')).toBeNull();
    expect(settled?.getAttribute('aria-busy')).toBeNull();
    mount.dispose();
  });

  it('clears the free-pool add draft only after the write confirms', async () => {
    let resolveAdd!: (value: { ok: true }) => void;
    const runUpsertFreePoolEntry = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => {
        resolveAdd = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runUpsertFreePoolEntry });
    await mount.whenLoaded();

    const values: ReadonlyArray<readonly [string, string]> = [
      ['id', 'openrouter'],
      ['model', 'free-model'],
      ['api-key', 'secret'],
      // The default protocol is OpenAI-compatible, which needs its address.
      ['base-url', 'https://openrouter.ai/api/v1'],
    ];
    for (const [field, value] of values) {
      const input = findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field)!;
      input.value = value;
      for (const listener of input.listeners.get('input') ?? []) listener({});
    }
    clickByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    expect(runUpsertFreePoolEntry).toHaveBeenLastCalledWith({
      entry: expect.objectContaining({
        id: 'openrouter',
        model: 'free-model',
        api_key: 'secret',
      }),
    });
    const pending = findByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    expect(pending?.textContent).toBe('Adding entry…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'api-key',
    )?.value).toBe('secret');
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'api-key',
    )?.readOnly).toBe(true);
    clickByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    clickByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    expect(runUpsertFreePoolEntry).toHaveBeenCalledTimes(1);

    resolveAdd({ ok: true });
    await flush();
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'id',
    )?.value).toBe('');
    expect(findByAttrValue(
      host,
      AI_MODELS_POOL_ADD_FIELD_ATTR,
      'provider',
    )?.value).toBe('openai-compatible');
    mount.dispose();
  });

  it('surfaces a failed write under the slot buttons, not in the page banner (no unhandled rejection)', async () => {
    const { host, mount, opts } = mountFixture({
      runSetLLMSlot: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    await mount.whenLoaded();
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    changeSelect(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:provider', 'anthropic');
    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:model', 'retry-this-model');
    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:api-key', 'sk-ant-retry');
    // Click "Save slot" on slot_2 → the dedicated save owner catches the
    // rejected rpc and says so under the slot's own buttons, where the owner
    // is looking, without losing the retry draft.
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    await flush();
    expect(opts.runSetLLMSlot).toHaveBeenCalledTimes(1);
    const slot2Card = findByAttrValue(host, AI_MODELS_CONTROL_ATTR, 'slot_2')!;
    const error = findByAttrValue(slot2Card, AI_MODELS_FORM_ERROR_ATTR, 'slot_2:save');
    expect(error?.textContent).toContain('boom');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    expect(findByAttrValue(
      host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_2:model',
    )?.value).toBe('retry-this-model');
    expect(findByAttrValue(
      host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_2:provider',
    )?.value).toBe('anthropic');
    mount.dispose();
  });

  it('threads a per-slot daily_budget_tokens through setLLMSlot (and 0 clears it)', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();

    await mount.saveByokSlot('slot_2', {
      provider: 'anthropic',
      model: 'claude-3',
      api_key: 'sk-ant',
      speed: 'thinking',
      daily_budget_tokens: 50_000,
    });
    expect(opts.runSetLLMSlot).toHaveBeenLastCalledWith({
      slot_key: 'slot_2',
      slot: expect.objectContaining({ daily_budget_tokens: 50_000 }),
    });

    // 0 clears the cap — the persisted slot must NOT carry daily_budget_tokens.
    await mount.saveByokSlot('slot_2', {
      provider: 'anthropic',
      model: 'claude-3',
      api_key: 'sk-ant',
      speed: 'thinking',
      daily_budget_tokens: 0,
    });
    const lastCall = vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0] as {
      slot: Record<string, unknown>;
    };
    expect(lastCall.slot).not.toHaveProperty('daily_budget_tokens');
    mount.dispose();
  });

  it('renders a per-slot "Daily token budget" field in the BYOK slot cards', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();
    expect(hasText(host, 'Daily token budget')).toBe(true);
    mount.dispose();
  });

  it('renders and saves positive context-window limits for BYOK and free-pool API sources', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    const slotContext = findByAttrValue(
      host,
      AI_MODELS_CONTEXT_WINDOW_INPUT_ATTR,
      'slot_1',
    );
    expect(slotContext).not.toBeNull();
    expect(slotContext!.type).toBe('number');
    expect(slotContext!.value).toBe('128000');
    expect(slotContext!.getAttribute('min')).toBe('1');
    expect(slotContext!.getAttribute('step')).toBe('1');
    expect(findByAttrValue(
      host,
      AI_MODELS_CONTEXT_WINDOW_INPUT_ATTR,
      'free_pool:new',
    )?.value).toBe('');

    await mount.saveByokSlot('slot_1', {
      provider: 'openai-compatible',
      model: 'local-model',
      context_window_tokens: 200_000,
    });
    expect(opts.runSetLLMSlot).toHaveBeenLastCalledWith({
      slot_key: 'slot_1',
      slot: expect.objectContaining({ context_window_tokens: 200_000 }),
    });

    await mount.addFreePoolApiEntry({
      id: 'context-pool',
      provider: 'openai-compatible',
      model: 'large-context',
      api_key: 'secret',
      context_window_tokens: 32_768,
    });
    expect(opts.runUpsertFreePoolEntry).toHaveBeenLastCalledWith({
      entry: expect.objectContaining({ context_window_tokens: 32_768 }),
    });
    mount.dispose();
  });

  it('preserves context on unrelated saves but clears it when the concrete model changes', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    // Blank in the rendered field means "leave unchanged", not an invented
    // provider default or a destructive zero.
    const slotContext = findByAttrValue(
      host,
      AI_MODELS_CONTEXT_WINDOW_INPUT_ATTR,
      'slot_1',
    )!;
    slotContext.value = '';
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    let slotCall = vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0] as {
      slot: Record<string, unknown>;
    };
    expect(slotCall.slot.context_window_tokens).toBe(128_000);
    // The pre-existing output ceiling remains carried by the redacted/current
    // slot even though this UI does not add a second advanced control for it.
    expect(slotCall.slot.max_output_tokens).toBe(8_192);

    // A context claim belongs to the concrete provider/model/endpoint. An
    // invalid replacement while changing model must clear the old claim so the
    // gateway fails closed instead of assuming the new model has the old size.
    await mount.saveByokSlot('slot_1', {
      provider: 'openai-compatible',
      model: 'local-model-2',
      context_window_tokens: 12.5,
    });
    slotCall = vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0] as {
      slot: Record<string, unknown>;
    };
    expect(slotCall.slot).not.toHaveProperty('context_window_tokens');

    await mount.addFreePoolApiEntry({
      id: 'invalid-context',
      provider: 'openai-compatible',
      model: 'model',
      api_key: 'secret',
      context_window_tokens: 0,
    });
    const entryCall = vi.mocked(opts.runUpsertFreePoolEntry).mock.calls.at(-1)![0] as {
      entry: Record<string, unknown>;
    };
    expect(entryCall.entry).not.toHaveProperty('context_window_tokens');
    mount.dispose();
  });

  it('writes budget and AI policy controls through existing config RPCs', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();

    await mount.setBudget(10_000);
    expect(opts.runSetConfigField).toHaveBeenCalledWith({
      key: 'llm.budget',
      value: 10_000,
    });

    await mount.setAllowByokBackground(true);
    expect(opts.runWriteHousekeepingConfig).toHaveBeenLastCalledWith({
      preset: 'balanced',
      allow_byok_background: true,
    });

    await mount.setPauseBackgroundAiUntil(1_700_000_060_000);
    expect(opts.runWriteHousekeepingConfig).toHaveBeenLastCalledWith({
      preset: 'balanced',
      pause_background_ai_until: 1_700_000_060_000,
    });
    mount.dispose();
  });

  it('keeps shared AI policy writes focusable, busy, and single-flight', async () => {
    let resolveWrite!: (value: {
      ok: true;
      effective: HousekeepingConfigRow;
    }) => void;
    const runWriteHousekeepingConfig = vi.fn(
      () => new Promise<{
        ok: true;
        effective: HousekeepingConfigRow;
      }>((resolve) => {
        resolveWrite = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runWriteHousekeepingConfig });
    await mount.whenLoaded();

    clickByAttrValue(
      host,
      AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR,
      'background',
    );
    const allow = findByAttrValue(
      host,
      AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR,
      'background',
    );
    const pause = findByAttrValue(host, AI_MODELS_PAUSE_BUTTON_ATTR, '1h');
    const resume = findByAttrValue(
      host,
      AI_MODELS_PAUSE_BUTTON_ATTR,
      'resume',
    );
    expect(allow?.textContent).toBe('Changing…');
    expect(allow?.getAttribute('aria-disabled')).toBe('true');
    expect(allow?.getAttribute('aria-busy')).toBe('true');
    expect(allow?.disabled).toBe(false);
    expect(pause?.getAttribute('aria-disabled')).toBe('true');
    expect(resume?.getAttribute('aria-disabled')).toBe('true');
    clickByAttrValue(host, AI_MODELS_PAUSE_BUTTON_ATTR, '1h');
    clickByAttrValue(host, AI_MODELS_PAUSE_BUTTON_ATTR, 'resume');
    clickByAttrValue(
      host,
      AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR,
      'background',
    );
    expect(runWriteHousekeepingConfig).toHaveBeenCalledTimes(1);

    resolveWrite({
      ok: true,
      effective: housekeeping({ allow_byok_background: true }),
    });
    await flush();
    const settled = findByAttrValue(
      host,
      AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR,
      'background',
    );
    expect(settled?.textContent).toBe('Do not spend my key on its own');
    expect(settled?.getAttribute('aria-disabled')).toBeNull();
    expect(settled?.getAttribute('aria-busy')).toBeNull();
    expect(findByAttrValue(
      host,
      AI_MODELS_PAUSE_BUTTON_ATTR,
      '1h',
    )?.getAttribute('aria-disabled')).toBeNull();
    mount.dispose();
  });

  it('preserves an unsaved budget across a sibling policy write', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    const budget = findByAttrValue(
      host,
      AI_MODELS_BUDGET_INPUT_ATTR,
      'llm.budget',
    )!;
    budget.value = '1234';
    for (const listener of budget.listeners.get('input') ?? []) listener({});

    clickByAttrValue(host, AI_MODELS_ALLOW_BYOK_TOGGLE_ATTR, 'background');
    await flush();
    expect(findByAttrValue(
      host,
      AI_MODELS_BUDGET_INPUT_ATTR,
      'llm.budget',
    )?.value).toBe('1234');

    clickByAttrValue(host, AI_MODELS_BUDGET_SAVE_ATTR, 'llm.budget');
    await flush();
    expect(opts.runSetConfigField).toHaveBeenLastCalledWith({
      key: 'llm.budget',
      value: 1234,
    });
    expect(findByAttrValue(
      host,
      AI_MODELS_BUDGET_INPUT_ATTR,
      'llm.budget',
    )?.value).toBe('1234');
    mount.dispose();
  });

  it('no daily limit shows as an empty box that says so, and an emptied one saves no limit', async () => {
    const box = (host: ReturnType<typeof makeFakeElement>) => findByAttrValue(host, AI_MODELS_BUDGET_INPUT_ATTR, 'llm.budget')!;
    const none = mountFixture({ runGetConfigSchema: vi.fn(async () => ({ schema: schema(0) })) });
    await none.mount.whenLoaded();
    expect(box(none.host).value).toBe('');
    expect(box(none.host).placeholder).toBe('Leave empty for no limit');
    none.mount.dispose();

    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();
    expect(box(host).value).toBe('5000');
    box(host).value = '';
    for (const listener of box(host).listeners.get('input') ?? []) listener({});
    clickByAttrValue(host, AI_MODELS_BUDGET_SAVE_ATTR, 'llm.budget');
    await flush();
    expect(opts.runSetConfigField).toHaveBeenLastCalledWith({ key: 'llm.budget', value: 0 });
    mount.dispose();
  });

  it('keeps budget Save focusable, busy, and single-flight', async () => {
    let resolveSave!: (value: { ok: true }) => void;
    const runSetConfigField = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => {
        resolveSave = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runSetConfigField });
    await mount.whenLoaded();

    const budget = findByAttrValue(
      host,
      AI_MODELS_BUDGET_INPUT_ATTR,
      'llm.budget',
    )!;
    budget.value = '1234';
    for (const listener of budget.listeners.get('input') ?? []) listener({});
    clickByAttrValue(host, AI_MODELS_BUDGET_SAVE_ATTR, 'llm.budget');

    const pending = findByAttrValue(
      host,
      AI_MODELS_BUDGET_SAVE_ATTR,
      'llm.budget',
    );
    expect(pending?.textContent).toBe('Saving budget…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    expect(findByAttrValue(
      host,
      AI_MODELS_BUDGET_INPUT_ATTR,
      'llm.budget',
    )?.readOnly).toBe(true);
    clickByAttrValue(host, AI_MODELS_BUDGET_SAVE_ATTR, 'llm.budget');
    clickByAttrValue(host, AI_MODELS_BUDGET_SAVE_ATTR, 'llm.budget');
    expect(runSetConfigField).toHaveBeenCalledTimes(1);

    resolveSave({ ok: true });
    await flush();
    const settled = findByAttrValue(
      host,
      AI_MODELS_BUDGET_SAVE_ATTR,
      'llm.budget',
    );
    expect(settled?.textContent).toBe('Save budget');
    expect(settled?.getAttribute('aria-disabled')).toBeNull();
    expect(settled?.getAttribute('aria-busy')).toBeNull();
    expect(findByAttrValue(
      host,
      AI_MODELS_BUDGET_INPUT_ATTR,
      'llm.budget',
    )?.readOnly).toBe(false);
    expect(findByAttrValue(
      host,
      AI_MODELS_BUDGET_INPUT_ATTR,
      'llm.budget',
    )?.value).toBe('1234');
    mount.dispose();
  });
});

describe('D-174 R28 Slice B — api_key redaction', () => {
  it('renders a REMOTE (has_key) BYOK slot in the picker — redaction must not hide it', async () => {
    // Regression for the redaction defect: a remote slot has no local
    // base_url, so it only survives if the projection gates on `has_key`
    // (not the now-absent api_key).
    const { mount } = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          slot_1: { provider: 'openai', model: 'gpt-4o', has_key: true, speed: 'fast' },
        },
      })),
      runGetDefaultModelPref: vi.fn(async () => ({
        source_id: 'slot_1' as const,
        updated_at: 1,
      })),
    });
    await mount.whenLoaded();
    const pref = mount.getState().modelPreference;
    expect(pref.kind).toBe('resolved');
    if (pref.kind === 'resolved') {
      expect(pref.options.map((o) => o.id)).toContain('slot_1');
    }
    mount.dispose();
  });

  it('saveByokSlot with a blank key sends api_key:"" + keeps has_key locally', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();
    // slot_1 is configured (has_key) — edit the model with NO key field.
    await mount.saveByokSlot('slot_1', {
      provider: 'openai-compatible',
      model: 'local-model-2',
    });
    expect(opts.runSetLLMSlot).toHaveBeenLastCalledWith({
      slot_key: 'slot_1',
      slot: expect.objectContaining({ model: 'local-model-2', api_key: '' }),
    });
    // Provider + base_url unchanged → the server preserves the key, so the
    // local redacted state must keep has_key (not flip to "keyless").
    expect(mount.getState().llmConfig?.slot_1).toMatchObject({ has_key: true });
    expect(mount.getState().llmConfig?.slot_1).not.toHaveProperty('api_key');
    mount.dispose();
  });

  it('masks the a key input fields (type=password)', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();
    expect(findInputByType(host, 'password')).not.toBeNull();
    mount.dispose();
  });

  it('saveByokSlot blank key + CHANGED provider drops the slot locally (mirrors server)', async () => {
    const { mount, opts } = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config: { slot_1: { provider: 'openai', model: 'gpt-4o', has_key: true } },
      })),
    });
    await mount.whenLoaded();
    // Change provider, leave the key blank → the server drops the now-keyless
    // slot, so the local state must mirror it as unconfigured (not a phantom).
    await mount.saveByokSlot('slot_1', { provider: 'anthropic', model: 'claude' });
    expect(opts.runSetLLMSlot).toHaveBeenLastCalledWith({
      slot_key: 'slot_1',
      slot: expect.objectContaining({ provider: 'anthropic', api_key: '' }),
    });
    expect(mount.getState().llmConfig?.slot_1).toBeNull();
  });

  it('addFreePoolApiEntry keeps no plaintext key in local state (redacted mirror)', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();
    await mount.addFreePoolApiEntry({
      id: 'openrouter',
      provider: 'openai-compatible',
      model: 'm',
      api_key: 'or-secret',
    });
    // The secret IS sent to the server...
    expect(opts.runUpsertFreePoolEntry).toHaveBeenLastCalledWith({
      entry: expect.objectContaining({ id: 'openrouter', api_key: 'or-secret' }),
    });
    // ...but the local clone keeps only has_key, never the plaintext key.
    const pool = (mount.getState().llmConfig?.free_pool ?? []) as Array<Record<string, unknown>>;
    const added = pool.find((e) => e.id === 'openrouter');
    expect(added).toMatchObject({ id: 'openrouter', has_key: true });
    expect(added).not.toHaveProperty('api_key');
    mount.dispose();
  });
});

describe('D-174 R28 Slice C — embeddings slot card', () => {
  it('saveEmbeddingsSlot routes to the embeddings setter ({ slot }, no slot_key) and redacts the local key', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();
    await mount.saveEmbeddingsSlot({
      provider: 'openai',
      model: 'text-embedding-3-small',
      api_key: 'sk-embed',
    });
    expect(opts.runSetEmbeddingsSlot).toHaveBeenLastCalledWith({
      slot: expect.objectContaining({
        provider: 'openai',
        model: 'text-embedding-3-small',
        api_key: 'sk-embed',
      }),
    });
    // Routed to the embeddings setter, NOT the chat slot setter (owner
    // constraint: embeddings is never a chat model-select option).
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    // Local mirror keeps only has_key, never the plaintext key.
    expect(mount.getState().llmConfig?.embeddings_slot).toMatchObject({ has_key: true });
    expect(mount.getState().llmConfig?.embeddings_slot).not.toHaveProperty('api_key');
    mount.dispose();
  });

  it('saveEmbeddingsSlot with a blank key sends api_key:"" (server preserves the stored key)', async () => {
    const { mount, opts } = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          embeddings_slot: { provider: 'openai', model: 'text-embedding-3-small', has_key: true },
        },
      })),
    });
    await mount.whenLoaded();
    // Edit the model with NO key field, same provider → the server preserves.
    await mount.saveEmbeddingsSlot({ provider: 'openai', model: 'text-embedding-3-large' });
    expect(opts.runSetEmbeddingsSlot).toHaveBeenLastCalledWith({
      slot: expect.objectContaining({ model: 'text-embedding-3-large', api_key: '' }),
    });
    expect(mount.getState().llmConfig?.embeddings_slot).toMatchObject({ has_key: true });
    expect(mount.getState().llmConfig?.embeddings_slot).not.toHaveProperty('api_key');
    mount.dispose();
  });

  it('clears a persisted embeddings the address when the owner empties the field', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          embeddings_slot: {
            provider: 'openai-compatible',
            model: 'old-embedding-model',
            base_url: 'https://old-embeddings.example.test/v1',
            has_key: true,
          },
        },
      })),
    });
    await mount.whenLoaded();

    // OpenAI-compatible needs an address, as on a chat slot, so the owner who
    // empties it is going back to OpenAI itself.
    changeSelect(host, AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'provider', 'openai');
    const baseUrl = findByAttrValue(
      host,
      AI_MODELS_EMBEDDINGS_FIELD_ATTR,
      'base-url',
    )!;
    baseUrl.value = '';
    for (const listener of baseUrl.listeners.get('input') ?? []) listener({});
    const apiKey = findByAttrValue(
      host,
      AI_MODELS_EMBEDDINGS_FIELD_ATTR,
      'api-key',
    )!;
    apiKey.value = 'replacement-key';
    for (const listener of apiKey.listeners.get('input') ?? []) listener({});

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'embeddings_slot');
    await flush();
    const written = vi.mocked(opts.runSetEmbeddingsSlot).mock.calls.at(-1)![0].slot;
    expect(written).not.toHaveProperty('base_url');
    expect(written!.provider).toBe('openai');
    mount.dispose();
  });

  it('clearEmbeddingsSlot sends slot:null and clears local state', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();
    await mount.clearEmbeddingsSlot();
    expect(opts.runSetEmbeddingsSlot).toHaveBeenLastCalledWith({ slot: null });
    expect(mount.getState().llmConfig?.embeddings_slot).toBeNull();
    mount.dispose();
  });
});

describe('Lever-2 per-slot (Phase 3) — chat catalog mode', () => {
  // A config carrying a per-source override map (server returns it unredacted).
  const withCatalogModes = (
    modes: Record<string, string>,
  ): (() => Promise<{ config: Record<string, unknown> }>) =>
    vi.fn(async () => ({ config: { ...llmConfig(), catalog_modes: modes } }));

  it('keeps the shared catalog map focusable, busy, and single-flight', async () => {
    let resolveWrite!: (value: { ok: true }) => void;
    const runSetChatCatalogMode = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => {
        resolveWrite = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runSetChatCatalogMode });
    await mount.whenLoaded();

    changeSelect(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_1', 'index');
    const slotOne = findByAttrValue(
      host,
      AI_MODELS_CATALOG_MODE_SELECT_ATTR,
      'slot_1',
    );
    const slotTwo = findByAttrValue(
      host,
      AI_MODELS_CATALOG_MODE_SELECT_ATTR,
      'slot_2',
    );
    expect(slotOne?.value).toBe('index');
    expect(slotOne?.getAttribute('aria-disabled')).toBe('true');
    expect(slotOne?.getAttribute('aria-busy')).toBe('true');
    expect(slotOne?.disabled).toBe(false);
    expect(slotTwo?.getAttribute('aria-disabled')).toBe('true');
    changeSelect(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_1', 'full');
    changeSelect(
      host,
      AI_MODELS_CATALOG_MODE_SELECT_ATTR,
      'slot_2',
      'lean-core',
    );
    expect(findByAttrValue(
      host,
      AI_MODELS_CATALOG_MODE_SELECT_ATTR,
      'slot_1',
    )?.value).toBe('index');
    expect(findByAttrValue(
      host,
      AI_MODELS_CATALOG_MODE_SELECT_ATTR,
      'slot_2',
    )?.value).toBe('');
    expect(runSetChatCatalogMode).toHaveBeenCalledTimes(1);

    resolveWrite({ ok: true });
    await flush();
    const settled = findByAttrValue(
      host,
      AI_MODELS_CATALOG_MODE_SELECT_ATTR,
      'slot_1',
    );
    expect(settled?.value).toBe('index');
    expect(settled?.getAttribute('aria-disabled')).toBeNull();
    expect(settled?.getAttribute('aria-busy')).toBeNull();
    expect(mount.getState().llmConfig?.catalog_modes).toEqual({
      slot_1: 'index',
    });
    mount.dispose();
  });

  it('renders a catalog <select> per source with Automatic + the 3 modes, reflecting the current override', async () => {
    const { host, mount } = mountFixture({
      // slot_1 pinned to index; slot_2 + free_pool unset (Automatic).
      runGetLLMConfig: withCatalogModes({ slot_1: 'index' }),
    });
    await mount.whenLoaded();

    for (const source of ['slot_1', 'slot_2', 'free_pool'] as const) {
      const select = findByAttrValue(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, source);
      expect(select, `select for ${source}`).not.toBeNull();
      // Automatic ('') + full + index + lean-core.
      expect(select!.children.map((c) => c.value)).toEqual([
        '',
        'full',
        'index',
        'lean-core',
      ]);
    }
    // The explicit override drives the selected value; unset → Automatic ('').
    expect(findByAttrValue(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_1')!.value).toBe('index');
    expect(findByAttrValue(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_2')!.value).toBe('');
    expect(findByAttrValue(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'free_pool')!.value).toBe('');
    mount.dispose();
  });

  it('explains each mode in a legend so the choice is informed', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();
    // The "how to choose" legend + one distinguishing phrase per mode.
    expect(hasText(host, 'What do these mean?')).toBe(true);
    expect(hasText(host, 'Every tool is listed in full')).toBe(true); // full
    expect(hasText(host, 'Tools are listed by name only')).toBe(true); // index
    expect(hasText(host, 'searches for Recipes itself')).toBe(true); // lean-core
    mount.dispose();
  });

  it('the Automatic hint states the shipped default per source', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();
    // ⚠ THE HINT IS DERIVED FROM THE MAP, so this asserts AGREEMENT rather than
    // a literal. The previous version hard-coded "Index" (and said so in its
    // name), which failed on the 2026-08-05 flip to `lean-core` — a correct
    // change reddening a test that was only ever meant to prove the UI and the
    // server read ONE map.
    const shortLabel: Record<string, string> = {
      full: 'Full catalog', index: 'A short list', 'lean-core': 'Only the basics',
    };
    for (const [source, phrase] of [
      ['free_pool', 'the free pool'],
      ['slot_1', 'your own paid key'],
    ] as const) {
      const mode = CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE[source];
      expect(
        hasText(host, `Automatic uses ${shortLabel[mode]} for ${phrase}`),
        `${source} hint`,
      ).toBe(true);
    }
    // ...and it is not vacuous: a mode the map does NOT carry must be absent.
    const absent = CHAT_CATALOG_DELIVERY_MODES.find(
      (m) => m !== CHAT_CATALOG_SMART_DEFAULT_BY_SOURCE.slot_1,
    );
    expect(hasText(host, `Automatic uses ${shortLabel[absent!]} for a BYOK slot`))
      .toBe(false);
    mount.dispose();
  });

  it('setChatCatalogMode writes the field-level rpc + mirrors the mode locally', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();

    await mount.setChatCatalogMode('slot_2', 'lean-core');
    expect(opts.runSetChatCatalogMode).toHaveBeenLastCalledWith({
      source_id: 'slot_2',
      mode: 'lean-core',
    });
    expect(mount.getState().llmConfig?.catalog_modes).toEqual({ slot_2: 'lean-core' });
    mount.dispose();
  });

  it('setChatCatalogMode(null) clears an override and drops the map once empty', async () => {
    const { mount, opts } = mountFixture({
      runGetLLMConfig: withCatalogModes({ slot_1: 'index' }),
    });
    await mount.whenLoaded();

    await mount.setChatCatalogMode('slot_1', null);
    expect(opts.runSetChatCatalogMode).toHaveBeenLastCalledWith({
      source_id: 'slot_1',
      mode: null,
    });
    // The only override was cleared → the map is dropped entirely (byte-matches
    // an unconfigured re-read, where getLLMConfig omits catalog_modes).
    expect(mount.getState().llmConfig).not.toHaveProperty('catalog_modes');
    mount.dispose();
  });

  it('clearing one of several overrides keeps the rest', async () => {
    const { mount } = mountFixture({
      runGetLLMConfig: withCatalogModes({ slot_1: 'index', free_pool: 'lean-core' }),
    });
    await mount.whenLoaded();

    await mount.setChatCatalogMode('slot_1', null);
    expect(mount.getState().llmConfig?.catalog_modes).toEqual({ free_pool: 'lean-core' });
    mount.dispose();
  });

  it('SETTING a source merges into (does not clobber) the other overrides', async () => {
    // Distinct values per source so a wrong-key / replace-instead-of-merge bug
    // can't hide behind a shared value (the field-level write must merge).
    const { mount } = mountFixture({
      runGetLLMConfig: withCatalogModes({ slot_1: 'full', free_pool: 'lean-core' }),
    });
    await mount.whenLoaded();

    await mount.setChatCatalogMode('slot_2', 'index');
    expect(mount.getState().llmConfig?.catalog_modes).toEqual({
      slot_1: 'full',
      slot_2: 'index',
      free_pool: 'lean-core',
    });
    mount.dispose();
  });

  it('the DOM change handler drives the write end-to-end (through surface)', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    changeSelect(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'free_pool', 'index');
    await flush();
    expect(opts.runSetChatCatalogMode).toHaveBeenLastCalledWith({
      source_id: 'free_pool',
      mode: 'index',
    });
    // ...and the confirmed write is mirrored into local state (this assertion
    // fails if setChatCatalogMode stops mirroring — the rpc-args check alone
    // would not).
    expect(mount.getState().llmConfig?.catalog_modes).toEqual({ free_pool: 'index' });
    // A successful write leaves no action-error banner.
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    mount.dispose();
  });

  it('picking Automatic ("") from the DOM clears the override (mode:null)', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLLMConfig: withCatalogModes({ slot_1: 'index' }),
    });
    await mount.whenLoaded();

    changeSelect(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_1', '');
    await flush();
    expect(opts.runSetChatCatalogMode).toHaveBeenLastCalledWith({
      source_id: 'slot_1',
      mode: null,
    });
    // The DOM clear path also drops the (now-empty) map from local state.
    expect(mount.getState().llmConfig).not.toHaveProperty('catalog_modes');
    mount.dispose();
  });

  it('a failed catalog-mode write surfaces an action-error banner + leaves local state unchanged', async () => {
    const { host, mount } = mountFixture({
      runGetLLMConfig: withCatalogModes({ slot_1: 'index' }),
      runSetChatCatalogMode: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    await mount.whenLoaded();
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    changeSelect(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_1', 'full');
    await flush();
    const banner = findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR);
    expect(banner).not.toBeNull();
    expect(banner!.textContent.length).toBeGreaterThan(0);
    // The rpc threw BEFORE commitLocal, so the local override is untouched
    // (commit-after-confirm: a failed write never mutates local state).
    expect(mount.getState().llmConfig?.catalog_modes).toEqual({ slot_1: 'index' });
    mount.dispose();
  });

  it('omits the catalog control when runSetChatCatalogMode is not wired', async () => {
    const { host, mount } = mountFixture({ runSetChatCatalogMode: undefined });
    await mount.whenLoaded();
    for (const source of ['slot_1', 'slot_2', 'free_pool'] as const) {
      expect(findByAttrValue(host, AI_MODELS_CATALOG_MODE_SELECT_ATTR, source)).toBeNull();
    }
    // setChatCatalogMode still throws a clear "not wired" error if invoked.
    await expect(mount.setChatCatalogMode('slot_1', 'index')).rejects.toThrow(/not wired/);
    mount.dispose();
  });

  /** ⛔ THE TOOL CATALOG IS A PROPERTY OF THE AI A TURN RUNS ON (the server
   *  resolves it from the turn's own source), so the ONLY place it shows is
   *  that AI's card on Providers. Chat behaviour on Preference says it "applies
   *  to every chat on this server, whichever AI it uses"; a "Tool catalog:"
   *  line under that heading contradicted the per-AI selects and was removed
   *  (2026-11-16). */
  it('shows the tool catalog only on each AI\'s own card, never under Chat behaviour', async () => {
    const { host, mount } = mountFixture({
      runGetRollingBrief: vi.fn(async () => ({ enabled: true })),
      runGetLLMConfig: withCatalogModes({ free_pool: 'full' }),
    });
    await mount.whenLoaded();
    const behaviour = findByAttrValue(host, AI_MODELS_CONTROL_ATTR, 'chat_behaviour');
    expect(behaviour).not.toBeNull();
    // The section RESOLVED (its running-note switch is there), so the absence
    // below is about what it shows, not a section that never finished loading.
    expect(findByAttrValue(behaviour!, AI_MODELS_ROLLING_BRIEF_ATTR, 'on')).not.toBeNull();
    expect(hasText(behaviour!, 'catalog')).toBe(false);
    const preference = findByAttrValue(host, AI_MODELS_TAB_PANEL_ATTR, 'preference')!;
    expect(findByAttr(preference, AI_MODELS_CATALOG_MODE_SELECT_ATTR)).toBeNull();
    const providers = findByAttrValue(host, AI_MODELS_TAB_PANEL_ATTR, 'providers')!;
    expect(findByAttrValue(providers, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'slot_1')?.value).toBe('');
    expect(findByAttrValue(providers, AI_MODELS_CATALOG_MODE_SELECT_ATTR, 'free_pool')?.value).toBe('full');
    mount.dispose();
  });
});

/** Settings → AI/Models → System prompts.
 *
 *  THE EDITABLE BOX IS BLOCK 1 — the role + instructions. Recued's core text
 *  (the AIOutput wire contract) and feature text (the approvals posture, the
 *  gateway's contract-scoping lines) are composed around it and are rendered
 *  READ-ONLY beneath: an owner should be able to SEE everything else the model
 *  is told, because a fence you cannot read is indistinguishable from a fence
 *  that is not there. */
describe('System prompts — the box holds the role, not the whole prompt', () => {
  it('names each editor and action by its prompt surface', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    for (const [surface, title] of [
      ['chat', 'Chat'],
      ['llm_gateway', 'The AI door'],
    ] as const) {
      const section = findByAttrValue(
        host,
        AI_MODELS_PROMPT_SECTION_ATTR,
        surface,
      )!;
      const titleId = `recued-ai-models-prompt-${surface}-title`;
      expect(section.getAttribute('aria-labelledby')).toBe(titleId);
      expect(findByAttrValue(host, 'id', titleId)).not.toBeNull();
      expect(findByAttrValue(
        host,
        AI_MODELS_PROMPT_TEXT_ATTR,
        surface,
      )?.getAttribute('aria-label')).toBe(`${title} system prompt`);
      expect(findByAttrValue(
        host,
        AI_MODELS_PROMPT_SAVE_ATTR,
        surface,
      )?.getAttribute('aria-label')).toBe(`Save ${title} system prompt`);
      expect(findByAttrValue(
        host,
        AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR,
        surface,
      )?.getAttribute('aria-label'))
        .toBe(`Load the built-in ${title} system prompt into the editor`);
      expect(findByAttrValue(
        host,
        AI_MODELS_PROMPT_ALWAYS_ATTR,
        surface,
      )?.getAttribute('aria-label'))
        .toBe(`${title} always-on prompt text`);
    }
    expect(findByAttrValue(
      host,
      AI_MODELS_PROMPT_POLICY_ATTR,
      'llm_gateway',
    )?.getAttribute('aria-label'))
      .toBe('The AI door customer system prompt policy');
    mount.dispose();
  });

  it('pre-fills each surface with the role block in force', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    expect(findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')?.value)
      .toBe(CHAT_ROLE_DEFAULT);
    // ...and NOT the wire contract. That is not the owner's to write.
    expect(findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')?.value)
      .not.toContain('AIOutput');
    mount.dispose();
  });

  it('keeps the prompt controls mounted while an owner drafts', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')!;
    const status = findByAttrValue(host, AI_MODELS_PROMPT_STATUS_ATTR, 'chat')!;
    area.value = 'A two-keystroke draft';
    for (const listener of area.listeners.get('input') ?? []) listener({});
    // Element IDENTITY, not just value: a re-render here would rebuild the
    // textarea and drop the caret mid-word.
    expect(findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')).toBe(area);
    expect(findByAttrValue(host, AI_MODELS_PROMPT_STATUS_ATTR, 'chat'))
      .toBe(status);
    expect(findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')?.value)
      .toBe('A two-keystroke draft');

    const policy = findByAttrValue(host, AI_MODELS_PROMPT_POLICY_ATTR, 'llm_gateway')!;
    policy.value = 'append';
    for (const listener of policy.listeners.get('change') ?? []) listener({});
    expect(findByAttrValue(host, AI_MODELS_PROMPT_POLICY_ATTR, 'llm_gateway'))
      .toBe(policy);
    mount.dispose();
  });

  /** ⛔ THE WHOLE POINT OF THE CARD'S SHAPE. A `<select>` offering
   *  `system / user / assistant` beside a prompt box and a Save button reads as
   *  "choose which prompt you are writing" / "save the text INTO a role". There
   *  is ONE stored string per surface delivered as ONE message — three options
   *  in the save path describe a data shape the substrate does not have. */
  it('offers no wire-role picker — one string, one message, no destination', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    for (const surface of ['chat', 'llm_gateway'] as const) {
      const section = findByAttrValue(
        host,
        AI_MODELS_PROMPT_SECTION_ATTR,
        surface,
      )!;
      const selects: FakeElement[] = [];
      const walk = (node: FakeElement): void => {
        if (node.tagName === 'SELECT') selects.push(node);
        for (const child of node.children) walk(child);
      };
      walk(section);
      // The gateway keeps exactly one — the caller policy, which is a real
      // decision about a stranger's text, not a transport knob.
      const expected = surface === 'llm_gateway' ? 1 : 0;
      expect(selects.length).toBe(expected);
      for (const select of selects) {
        expect(select.getAttribute(AI_MODELS_PROMPT_POLICY_ATTR)).toBe(surface);
      }
    }
    mount.dispose();
  });

  it('says whether the box holds what is saved, and changes when it stops', async () => {
    const { host, mount } = mountFixture({
      runGetLlmPrompts: vi.fn(async () => ({
        prompts: llmPrompts({
          surface: 'llm_gateway',
          role_instructions: 'You are a dentist.',
          is_default: false,
        }),
      })),
    });
    await mount.whenLoaded();

    // The badge reports the ROW; this reports the BOX. They agree until a
    // keystroke, which is exactly when the owner needs to be told they differ.
    expect(findByAttrValue(host, AI_MODELS_PROMPT_STATUS_ATTR, 'chat')?.textContent)
      .toBe('This is the one Recued comes with. It is in use now.');
    expect(
      findByAttrValue(host, AI_MODELS_PROMPT_STATUS_ATTR, 'llm_gateway')?.textContent,
    ).toBe('This is yours. It is in use now.');

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')!;
    area.value = 'You are a lawyer.';
    for (const listener of area.listeners.get('input') ?? []) listener({});
    expect(findByAttrValue(host, AI_MODELS_PROMPT_STATUS_ATTR, 'chat')?.textContent)
      .toBe('You have not saved yet. Save to make this happen.');

    // …and back: typing the saved text again is not a change.
    area.value = CHAT_ROLE_DEFAULT;
    for (const listener of area.listeners.get('input') ?? []) listener({});
    expect(findByAttrValue(host, AI_MODELS_PROMPT_STATUS_ATTR, 'chat')?.textContent)
      .toBe('This is the one Recued comes with. It is in use now.');
    mount.dispose();
  });

  it('shows the always-on text the owner cannot edit', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    const always = findByAttrValue(host, AI_MODELS_PROMPT_ALWAYS_ATTR, 'llm_gateway');
    expect(always).not.toBeNull();
    expect(hasText(always!, CORE_TEXT)).toBe(true);
    expect(hasText(always!, GATEWAY_POSTURE)).toBe(true);
    mount.dispose();
  });

  it('offers the caller policy on the gateway only', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    expect(findByAttrValue(host, AI_MODELS_PROMPT_POLICY_ATTR, 'llm_gateway')?.value)
      .toBe('context');
    // A caller's system message only exists on the gateway — chat has no caller.
    expect(findByAttrValue(host, AI_MODELS_PROMPT_POLICY_ATTR, 'chat')).toBeNull();
    mount.dispose();
  });

  it('badges an authored role block as customised', async () => {
    const { host, mount } = mountFixture({
      runGetLlmPrompts: vi.fn(async () => ({
        prompts: llmPrompts({
          surface: 'llm_gateway',
          role_instructions: 'You are a dentist.',
          is_default: false,
        }),
      })),
    });
    await mount.whenLoaded();

    expect(findByAttrValue(host, AI_MODELS_PROMPT_BADGE_ATTR, 'custom')?.textContent)
      .toBe('Customised');
    mount.dispose();
  });
});

describe('System prompts — saving, the policy, and the reset that is a delete', () => {
  it('keeps each prompt mutation focusable, busy, and single-flight', async () => {
    let resolveSave!: (value: { ok: true }) => void;
    const runSetLlmPrompt = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => {
        resolveSave = resolve;
      }),
    );
    const { host, mount } = mountFixture({ runSetLlmPrompt });
    await mount.whenLoaded();

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')!;
    area.value = 'A durable owner-authored prompt.';
    for (const fn of area.listeners.get('input') ?? []) fn({});
    clickByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');

    const pending = findByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');
    const loadDefault = findByAttrValue(
      host,
      AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR,
      'chat',
    );
    expect(pending?.textContent).toBe('Saving…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    expect(loadDefault?.getAttribute('aria-disabled')).toBe('true');
    expect(loadDefault?.disabled).toBe(false);
    expect(findByAttrValue(
      host,
      AI_MODELS_PROMPT_TEXT_ATTR,
      'chat',
    )?.readOnly).toBe(true);
    clickByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');
    expect(runSetLlmPrompt).toHaveBeenCalledTimes(1);

    // `Load default` is client-only, so single-flight has to be enforced in the
    // handler — an `aria-disabled` button still fires its click listener, and
    // overwriting the box mid-save would strand the owner looking at text the
    // in-flight request is not carrying.
    clickByAttrValue(host, AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR, 'chat');
    expect(findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')?.value)
      .toBe('A durable owner-authored prompt.');

    resolveSave({ ok: true });
    await flush();
    const settled = findByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');
    expect(settled?.textContent).toBe('Save');
    expect(settled?.getAttribute('aria-disabled')).toBeNull();
    expect(settled?.getAttribute('aria-busy')).toBeNull();
    expect(findByAttrValue(
      host,
      AI_MODELS_PROMPT_TEXT_ATTR,
      'chat',
    )?.readOnly).toBe(false);
    expect(findByAttrValue(
      host,
      AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR,
      'chat',
    )?.getAttribute('aria-disabled')).toBeNull();
    mount.dispose();
  });

  it('sends block 1, the wire role, and the caller policy', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'llm_gateway')!;
    area.value = 'You are a dentist. Check the calendar before answering.';
    for (const fn of area.listeners.get('input') ?? []) fn({});
    changeSelect(host, AI_MODELS_PROMPT_POLICY_ATTR, 'llm_gateway', 'append');
    clickByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'llm_gateway');
    await flush();

    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'llm_gateway',
      role_instructions: 'You are a dentist. Check the calendar before answering.',
      role: 'system',
      caller_system_policy: 'append',
    });
    mount.dispose();
  });

  /** ⛔ The card has no role editor, so a save must CARRY the stored value.
   *  Re-asserting the default would silently undo an owner whose provider
   *  rejects `system` — a setting they can no longer see would revert on their
   *  next unrelated wording tweak, and nothing would say so. */
  it('carries a non-default wire role through a save untouched', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLlmPrompts: vi.fn(async () => ({
        prompts: llmPrompts({ surface: 'chat', role: 'user' }),
      })),
    });
    await mount.whenLoaded();

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')!;
    area.value = 'You are a lawyer.';
    for (const fn of area.listeners.get('input') ?? []) fn({});
    clickByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');
    await flush();

    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'chat',
      role_instructions: 'You are a lawyer.',
      role: 'user',
    });
    mount.dispose();
  });

  it('omits the caller policy on chat — there is no caller there', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')!;
    area.value = 'You are a lawyer.';
    for (const fn of area.listeners.get('input') ?? []) fn({});
    clickByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');
    await flush();

    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'chat',
      role_instructions: 'You are a lawyer.',
      role: 'system',
    });
    mount.dispose();
  });

  it('resets by sending null — the server deletes the row, absence IS the default', async () => {
    const { mount, opts } = mountFixture();
    await mount.whenLoaded();

    await mount.resetLlmPrompt('llm_gateway');

    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'llm_gateway',
      role_instructions: null,
      role: null,
      caller_system_policy: null,
    });
    mount.dispose();
  });

  /** `Load default` writes NOTHING. The old control hit the server on first
   *  click, with the built-in never shown and no confirm — so "let me see what
   *  I'd be going back to" cost you the thing you were going back FROM. */
  it('loads the built-in into the box without touching the server', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLlmPrompts: vi.fn(async () => ({
        prompts: llmPrompts({
          surface: 'chat',
          role_instructions: 'You are a dentist.',
          is_default: false,
        }),
      })),
    });
    await mount.whenLoaded();

    expect(findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')?.value)
      .toBe('You are a dentist.');
    clickByAttrValue(host, AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR, 'chat');

    expect(findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')?.value)
      .toBe(CHAT_ROLE_DEFAULT);
    expect(findByAttrValue(host, AI_MODELS_PROMPT_STATUS_ATTR, 'chat')?.textContent)
      .toBe('You have not saved yet. Save to make this happen.');
    // Still customised on the server: nothing has been written yet.
    expect(opts.runSetLlmPrompt).not.toHaveBeenCalled();
    expect(findByAttrValue(host, AI_MODELS_PROMPT_BADGE_ATTR, 'custom'))
      .not.toBeNull();
    mount.dispose();
  });

  /** 🔑 …and this is what makes `Load default` + `Save` the reset the button
   *  used to be. `null` is the ONLY way the server expresses default (it
   *  deletes the row); storing a byte-identical copy would badge as Customised
   *  and PIN the text — a later release changing the built-in would never reach
   *  this server, silently, because the row still wins. */
  it('saves a box holding the built-in as null, not as a copy of it', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLlmPrompts: vi.fn(async () => ({
        prompts: llmPrompts({
          surface: 'chat',
          role_instructions: 'You are a dentist.',
          role: 'user',
          is_default: false,
        }),
      })),
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_PROMPT_LOAD_DEFAULT_ATTR, 'chat');
    clickByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');
    await flush();

    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'chat',
      role_instructions: null,
      // A full reset takes the wire role with it — same as the old button.
      role: null,
    });
    mount.dispose();
  });

  /** ⛔ Hidden must not mean STUCK. The picker is gone, and `setSystemRole` has
   *  exactly one caller (`server.setLlmPrompt`) — no CLI, no config field — so
   *  a role left off-default with nothing on screen would be unreachable except
   *  by wiping the prompt it rides on. */
  it('announces an off-default wire role and offers the way back', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLlmPrompts: vi.fn(async () => ({
        prompts: llmPrompts({
          surface: 'chat',
          role_instructions: 'You are a dentist.',
          role: 'user',
          is_default: false,
        }),
      })),
    });
    await mount.whenLoaded();

    // Silent on every surface still at the default — this is a rare state.
    expect(findByAttrValue(host, AI_MODELS_PROMPT_TRANSPORT_ATTR, 'llm_gateway'))
      .toBeNull();
    const notice = findByAttrValue(host, AI_MODELS_PROMPT_TRANSPORT_ATTR, 'chat');
    expect(notice).not.toBeNull();
    expect(hasText(
      notice!,
      'Delivered to the model as a user message, not a system message.',
    )).toBe(true);

    clickByAttrValue(host, AI_MODELS_PROMPT_TRANSPORT_RESET_ATTR, 'chat');
    await flush();

    // ROLE ONLY. `role_instructions: null` here would take the owner's text
    // with it, and a control labelled "Deliver as system" must not do that.
    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'chat',
      role_instructions: 'You are a dentist.',
      role: null,
    });
    mount.dispose();
  });

  /** …and it must not commit UNSAVED edits sitting in the box above it. */
  it('reverts the role without saving the draft the owner is mid-way through', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLlmPrompts: vi.fn(async () => ({
        prompts: llmPrompts({
          surface: 'chat',
          role_instructions: 'You are a dentist.',
          role: 'assistant',
          is_default: false,
        }),
      })),
    });
    await mount.whenLoaded();

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')!;
    area.value = 'Half-typed thought I am not done with';
    for (const fn of area.listeners.get('input') ?? []) fn({});
    clickByAttrValue(host, AI_MODELS_PROMPT_TRANSPORT_RESET_ATTR, 'chat');
    await flush();

    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'chat',
      role_instructions: 'You are a dentist.',
      role: null,
    });
    mount.dispose();
  });

  it('reads a blank box as a reset, never as a role with no instructions', async () => {
    const { host, mount, opts } = mountFixture();
    await mount.whenLoaded();

    const area = findByAttrValue(host, AI_MODELS_PROMPT_TEXT_ATTR, 'chat')!;
    area.value = '   \n  ';
    for (const fn of area.listeners.get('input') ?? []) fn({});
    clickByAttrValue(host, AI_MODELS_PROMPT_SAVE_ATTR, 'chat');
    await flush();

    expect(opts.runSetLlmPrompt).toHaveBeenCalledWith({
      surface: 'chat',
      role_instructions: null,
      role: null,
    });
    mount.dispose();
  });

  it('spells out what replace actually costs the owner', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    changeSelect(host, AI_MODELS_PROMPT_POLICY_ATTR, 'llm_gateway', 'replace');

    // The trade is the owner's BEHAVIOURAL guardrails inside capability they
    // already granted. Say it, rather than leave them to discover it.
    const section = findByAttrValue(host, AI_MODELS_PROMPT_SECTION_ATTR, 'llm_gateway')!;
    expect(hasText(section, 'used instead of yours')).toBe(true);
    expect(hasText(section, 'Your words no longer count')).toBe(true);
    mount.dispose();
  });
});

/** Test connection — `server.setLLMSlot` is parse-and-persist, so nothing in
 *  the save path ever contacts the endpoint. A wrong key, a model that does not
 *  exist, or a typo'd base_url is accepted silently and surfaces hours later as
 *  a failed recipe, attributed to whatever happened to run. This is the button
 *  that asks. */
describe('Test connection', () => {
  const probeOk = {
    ok: true,
    diagnosis: 'ok' as const,
    accepts_system_role: true,
    supports_json: true,
    elapsed_ms: 240,
  };

  /** ⛔ Picture input is the one capability a model has to PROVE, and this
   *  verdict is the only place the owner learns whether it did. A page that
   *  dropped it would leave camera checks failing with nothing to explain why. */
  it.each([
    [{ sees_pictures: true, picture_answer: '4827' }, 'sees', 'Sees pictures'],
    [{ sees_pictures: false, picture_answer: 'I cannot see any picture.' }, 'blind',
      'it answered "I cannot see any picture."'],
    [{ sees_pictures: false, picture_detail: 'image input is not supported' }, 'blind',
      'it refused the test picture (image input is not supported)'],
    [{ picture_detail: 'LLM call timed out after 30000ms' }, 'unknown',
      'Could not check whether it sees pictures, so nothing changed'],
  ] as const)('shows the picture verdict (%#)', async (facts, state, text) => {
    const runProbeLlmSource = vi.fn(async () => ({ ...probeOk, ...facts }));
    const { host, mount } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();
    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'slot_1')!;
    const line = findByAttrValue(box, AI_MODELS_PROBE_PICTURES_ATTR, state);
    expect(line).toBeTruthy();
    expect(hasText(line!, text)).toBe(true);
    mount.dispose();
  });

  it('shows no picture line when no picture check ran', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();
    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'slot_1')!;
    for (const state of ['sees', 'blind', 'unknown']) {
      expect(findByAttrValue(box, AI_MODELS_PROBE_PICTURES_ATTR, state)).toBeFalsy();
    }
    mount.dispose();
  });

  it('probes the FORM values, not the saved slot', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();

    const model = findByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:model')!;
    model.value = 'gpt-4o-mini';
    for (const fn of model.listeners.get('input') ?? []) fn({});
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();

    // Mid-edit the owner is asking "will this work if I save it" — probing the
    // SAVED slot would answer a question nobody asked.
    expect(runProbeLlmSource).toHaveBeenCalledWith(expect.objectContaining({
      target: { kind: 'slot', slot_key: 'slot_1' },
      draft: expect.objectContaining({ model: 'gpt-4o-mini' }),
    }));
    mount.dispose();
  });

  /** ⚠ The stored key never reaches the client (redacted to `has_key`), so a
   *  blank field means "use the stored one" and only the SERVER can resolve it.
   *  Sending `api_key: ''` would read as "no credential". */
  it('omits the key entirely when the owner has not typed one', async () => {
    const runProbeLlmSource = vi.fn(
      async (_args: {
        target: { kind: string };
        draft?: Record<string, unknown> | null;
      }) => probeOk,
    );
    const { host, mount } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();

    const sent = runProbeLlmSource.mock.calls[0]![0];
    expect('api_key' in (sent.draft ?? {})).toBe(false);
    mount.dispose();
  });

  it('shows a failure as a verdict naming the field, not a status code', async () => {
    const { host, mount } = mountFixture({
      runProbeLlmSource: vi.fn(async () => ({
        ok: false,
        diagnosis: 'auth' as const,
        detail: 'LLM auth failed (401): {"error":"bad key"}',
        elapsed_ms: 120,
      })),
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();

    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'slot_1')!;
    expect(box.getAttribute('data-probe-ok')).toBe('false');
    // "401 Unauthorized" is the provider's framing; "the API key" is the
    // owner's, and it is the box they have to go and edit.
    expect(hasText(box, 'That key was refused. Check it.')).toBe(true);
    // …and the provider's own words survive underneath, for a self-hosted
    // endpoint where the raw text is the only thing that identifies the fault.
    expect(hasText(box, 'bad key')).toBe(true);
    mount.dispose();
  });

  /** ⛔ A failed probe learned NOTHING about capabilities. Rendering a default
   *  as though it were observed is how a "verified" badge starts lying. */
  it('claims no capability facts on a failed probe', async () => {
    const { host, mount } = mountFixture({
      runProbeLlmSource: vi.fn(async () => ({
        ok: false,
        diagnosis: 'unreachable' as const,
        detail: 'LLM call failed: fetch failed',
        elapsed_ms: 20_000,
      })),
    });
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();

    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'slot_1')!;
    expect(hasText(box, 'JSON mode')).toBe(false);
    expect(hasText(box, 'system-message')).toBe(false);
    mount.dispose();
  });

  it('reports the capability facts nothing else verifies', async () => {
    const { host, mount } = mountFixture({
      runProbeLlmSource: vi.fn(async () => ({
        ok: true,
        diagnosis: 'ok' as const,
        accepts_system_role: false,
        supports_json: false,
        elapsed_ms: 90,
      })),
    });
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();

    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'slot_1')!;
    // `supports_json` is owner-DECLARED and defaults on — this is the first
    // thing in the product that has ever checked it.
    expect(hasText(box, 'cannot answer in JSON')).toBe(true);
    expect(hasText(box, 'no separate place for instructions')).toBe(true);
    mount.dispose();
  });

  /** ⚠ Costs a real request against the owner's credential. */
  it('is single-flight and never fires on its own', async () => {
    let release!: () => void;
    const runProbeLlmSource = vi.fn(
      () => new Promise<typeof probeOk>((resolve) => {
        release = () => resolve(probeOk);
      }),
    );
    const { host, mount } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();
    // Nothing probes on load — the owner has to ask.
    expect(runProbeLlmSource).not.toHaveBeenCalled();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    const button = findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    expect(button?.textContent).toBe('Testing…');
    expect(button?.getAttribute('aria-busy')).toBe('true');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_2');
    expect(runProbeLlmSource).toHaveBeenCalledTimes(1);

    release();
    await flush();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1')?.textContent)
      .toBe('Test connection');
    mount.dispose();
  });

/** ⚠ TWO things the base fixture omits, and BOTH are required. The card is
   *  gated on `runSetTranscriptionSlot` being wired at all (`renderTranscriptionSlot`
   *  returns early without it), and the Test button needs a slot in the config to
   *  probe. Supplying only the config renders nothing and the failure reads as
   *  "no element" — which says nothing about which half is missing. */
  const transcriptionFixture = () => ({
    runGetLLMConfig: vi.fn(async () => ({
      config: {
        ...llmConfig(),
        transcription_slot: { provider: 'openai', model: 'whisper-1', has_key: true },
      },
    })),
    runSetTranscriptionSlot: vi.fn(async () => ({ ok: true as const })),
  });
  // ⛔⛔ REVIEW FINDING (2026-09-07). THE SERVER RETURNED THE TRANSCRIPT AND THE
  // PAGE DROPPED IT. § B7 added the field for one stated reason: a
  // `transcription_language` the owner did not mean returns fluent NONSENSE
  // rather than an error, and this is the only surface that can reveal it.
  // Rendering the verdict and the elapsed time and nothing else defeated the
  // whole check — "ok, 900 ms" over a slot mis-set to Turkish looks exactly
  // like one that works. Same "handled but never reaching the surface" shape as
  // a broadcast kind nobody subscribed to.
  it('⛔⛔ SHOWS what the transcription probe heard, beside what the clip says', async () => {
    const runProbeLlmSource = vi.fn(async () => ({
      ok: true,
      diagnosis: 'ok' as const,
      transcript: 'Bu bir transkript mikrofon testidir.',
      expected_transcript: 'This is a transcript microphone test.',
      probe_language: 'tr',
      elapsed_ms: 910,
    }));
    const { host, mount } = mountFixture({ runProbeLlmSource, ...transcriptionFixture() });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    await flush();

    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')!;
    // ⛔ The heard line has to REACH the page. Asserting only `ok` is what let
    // this ship: the verdict was right and the evidence was discarded.
    expect(hasText(box, 'Bu bir transkript mikrofon testidir.')).toBe(true);
    // ⚠ And the expected line beside it — the owner may not read Turkish, which
    // is exactly the case the field exists for. One line alone is unjudgeable.
    expect(hasText(box, 'This is a transcript microphone test.')).toBe(true);
    // The pin that caused it, so the mismatch is traceable to a setting.
    expect(hasText(box, 'tr')).toBe(true);
    mount.dispose();
  });

  it('⚠ says `auto-detect` rather than nothing when no language was pinned', async () => {
    // Absent is a real answer, not a missing one — and it is a DIFFERENT answer
    // from any particular language.
    const runProbeLlmSource = vi.fn(async () => ({
      ok: true,
      diagnosis: 'ok' as const,
      transcript: 'This is a transcript microphone test.',
      expected_transcript: 'This is a transcript microphone test.',
      elapsed_ms: 400,
    }));
    const { host, mount } = mountFixture({ runProbeLlmSource, ...transcriptionFixture() });
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    await flush();
    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')!;
    expect(hasText(box, 'auto-detect')).toBe(true);
    mount.dispose();
  });

  it('⛔ renders NO transcript block for a FAILED probe — it learned nothing', async () => {
    const runProbeLlmSource = vi.fn(async () => ({
      ok: false,
      diagnosis: 'auth' as const,
      detail: 'invalid api key',
      elapsed_ms: 30,
    }));
    const { host, mount } = mountFixture({ runProbeLlmSource, ...transcriptionFixture() });
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    await flush();
    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')!;
    expect(findByAttrValue(box, AI_MODELS_PROBE_TRANSCRIPT_ATTR, 'true')).toBeFalsy();
    mount.dispose();
  });

  /** ⚠ Same button, DIFFERENT probe on the far side — `embed`, not a chat
   *  completion. The fact that comes back is the vector width. */
  it('reports the vector width for the embeddings slot', async () => {
    const runProbeLlmSource = vi.fn(async () => ({
      ok: true,
      diagnosis: 'ok' as const,
      dimensions: 1536,
      elapsed_ms: 88,
    }));
    // A saved slot: Test on an empty form is answered without a request.
    const { host, mount } = mountFixture({
      runProbeLlmSource,
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          ...llmConfig(),
          embeddings_slot: { provider: 'openai', model: 'text-embedding-3-small', has_key: true },
        },
      })),
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'embeddings_slot');
    await flush();

    expect(runProbeLlmSource).toHaveBeenCalledWith(expect.objectContaining({
      target: { kind: 'slot', slot_key: 'embeddings_slot' },
    }));
    const box = findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'embeddings_slot')!;
    // A model quietly serving 768-d where the owner expected 1536-d is a
    // working connection that produces unusable neighbours.
    expect(hasText(box, '1536-dimension vectors')).toBe(true);
    // …and no chat capability claims, because neither question applies here.
    expect(hasText(box, 'JSON mode')).toBe(false);
    mount.dispose();
  });

  it('probes one pool entry by id, and sends no draft for it', async () => {
    const runProbeLlmSource = vi.fn(
      async (_args: { target: { kind: string }; draft?: unknown }) => probeOk,
    );
    const { host, mount } = mountFixture({
      runProbeLlmSource,
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          free_pool: [
            { id: 'groq-a', type: 'api', provider: 'openai-compatible', model: 'llama', enabled: true },
            { id: 'groq-b', type: 'api', provider: 'openai-compatible', model: 'llama', enabled: true },
          ],
        } as never,
      })),
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'pool:groq-b');
    await flush();

    const sent = runProbeLlmSource.mock.calls[0]![0];
    expect(sent.target).toEqual({ kind: 'pool_entry', entry_id: 'groq-b' });
    // A pool row has no editable fields, so there is nothing to draft — sending
    // one would invent form values the owner never typed.
    expect('draft' in sent).toBe(false);
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'pool:groq-b'))
      .not.toBeNull();
    // The sibling row's verdict slot stays empty.
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'pool:groq-a'))
      .toBeNull();
    mount.dispose();
  });
  it('T3-AUD-1 — a pool row DISCLOSES what that provider does with the owner data', async () => {
    // The composition check. The resolver's own unit tests prove the table is
    // right; only this proves an owner ever SEES it. The defect was never a
    // wrong claim — it was the total absence of one, on the surface where the
    // trade is actually taken.
    const { host, mount } = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          free_pool: [
            // Native Google: no base_url, so the provider id is the only handle.
            { id: 'gem', type: 'api', provider: 'google', model: 'gemini-flash', enabled: true },
            // A local endpoint: nothing leaves the machine.
            { id: 'ollama', type: 'api', provider: 'openai-compatible', model: 'qwen',
              base_url: 'http://localhost:11434/v1', enabled: true },
            // A provider whose terms nobody has read.
            { id: 'other', type: 'api', provider: 'openai-compatible', model: 'x',
              base_url: 'https://openrouter.ai/api/v1', enabled: true },
          ],
        } as never,
      })),
    });
    await mount.whenLoaded();

    const gem = findByAttrValue(host, AI_MODELS_CONTROL_ATTR, 'free_pool:gem:data_use');
    expect(gem).not.toBeNull();
    // The clause with legal teeth for a large part of the audience.
    expect(gem!.textContent).toContain('only PAID use');
    expect(gem!.textContent).toContain('trains on what you send');
    // Cited, so the owner can go and read it themselves.
    expect(gem!.textContent).toContain('https://ai.google.dev/gemini-api/terms');

    // ⛔ SILENT for a local endpoint. A warning here would be false, and noise
    // is what makes a real warning ignorable.
    expect(findByAttrValue(host, AI_MODELS_CONTROL_ATTR, 'free_pool:ollama:data_use'))
      .toBeNull();

    // …but NOT silent for an unread provider: "we have not checked" is
    // information, and saying nothing would read as approval.
    const other = findByAttrValue(host, AI_MODELS_CONTROL_ATTR, 'free_pool:other:data_use');
    expect(other).not.toBeNull();
    expect(other!.textContent).toContain('not reviewed');

    mount.dispose();
  });

  /** ⚠ Each probe is a real request against the owner's credential, and a
   *  column of Test buttons is an invitation to fire five at once. */
  it('is single-flight ACROSS sources, not just within one', async () => {
    let release!: () => void;
    const runProbeLlmSource = vi.fn(
      () => new Promise<typeof probeOk>((resolve) => { release = () => resolve(probeOk); }),
    );
    const { host, mount } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'embeddings_slot');
    expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'embeddings_slot')
      ?.getAttribute('aria-disabled')).toBe('true');

    release();
    await flush();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'embeddings_slot')
      ?.getAttribute('aria-disabled')).toBeNull();
    mount.dispose();
  });

  it('hides the button when the caller is not wired', async () => {
    const { host, mount } = mountFixture({ runProbeLlmSource: undefined });
    await mount.whenLoaded();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1')).toBeNull();
    mount.dispose();
  });
});

describe('BYOK and embeddings probe freshness', () => {
  const probeOk: ServerLlmProbeResult = {
    ok: true, diagnosis: 'ok', elapsed_ms: 120,
  };
  const fixture = (
    runProbeLlmSource: AiModelsProbeSourceCaller,
    overrides: Partial<Parameters<typeof mountAiModelsPage>[0]> = {},
  ) => mountFixture({
    runProbeLlmSource,
    runGetLLMConfig: vi.fn(async () => ({
      config: {
        ...llmConfig(),
        slot_2: { ...llmConfig().slot_1, model: 'other-chat-model' },
        embeddings_slot: { ...llmConfig().slot_1, model: 'embedding-model' },
      },
      supports: { slot_provider_name: true },
    })),
    ...overrides,
  });

  for (const key of ['slot_1', 'slot_2', 'embeddings_slot'] as const) {
    const attr = key === 'embeddings_slot' ? AI_MODELS_EMBEDDINGS_FIELD_ATTR : AI_MODELS_SLOT_FIELD_ATTR;
    const fieldId = (field: string): string => key === 'embeddings_slot' ? field : `${key}:${field}`;
    const expectNoAnswer = (host: FakeElement): void => {
      expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, key)).toBeNull();
      expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, `${key}:test`)).toBeNull();
    };

    describe(key, () => {
      it.each(['success', 'rejected', 'rpc-error'])('ignores a late %s after editing and reverting the model', async (outcome) => {
        let finish!: () => void;
        const runProbeLlmSource = vi.fn<AiModelsProbeSourceCaller>()
          .mockImplementationOnce(() => new Promise<ServerLlmProbeResult>((resolve, reject) => {
            finish = () => {
              if (outcome === 'rpc-error') reject(new Error('stale source transport error'));
              else resolve(outcome === 'success' ? probeOk : {
                ok: false, diagnosis: 'auth', detail: 'stale source rejection', elapsed_ms: 120,
              });
            };
          }))
          .mockResolvedValue(probeOk);
        const { host, mount, opts } = fixture(runProbeLlmSource);
        await mount.whenLoaded();
        const originalModel = findByAttrValue(host, attr, fieldId('model'))!.value;
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key);
        typeByAttrValue(host, attr, fieldId('model'), 'intervening-model');
        typeByAttrValue(host, attr, fieldId('model'), originalModel);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key === 'slot_1' ? 'embeddings_slot' : 'slot_1');
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        finish();
        await flush();
        expectNoAnswer(host);
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key)?.textContent).toBe('Test connection');
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key);
        await flush();
        expect(runProbeLlmSource).toHaveBeenCalledTimes(2);
        expect(runProbeLlmSource).toHaveBeenLastCalledWith(expect.objectContaining({
          target: { kind: 'slot', slot_key: key },
          draft: expect.objectContaining({ model: originalModel }),
        }));
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, key)).not.toBeNull();
        expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
        expect(opts.runSetEmbeddingsSlot).not.toHaveBeenCalled();
        mount.dispose();
      });

      it.each([
        { outcome: 'success', field: 'model', value: 'edited-model' },
        { outcome: 'success', field: 'provider', value: 'openai' },
        { outcome: 'success', field: 'base-url', value: 'https://changed.example.test/v1' },
        { outcome: 'success', field: 'api-key', value: 'changed-fixture-key' },
        { outcome: 'rejected', field: 'model', value: 'edited-model' },
        { outcome: 'rpc-error', field: 'model', value: 'edited-model' },
      ])('removes a completed $outcome after $field changes without replacing the input', async ({ outcome, field, value }) => {
        const runProbeLlmSource = vi.fn(async (): Promise<ServerLlmProbeResult> => {
          if (outcome === 'rpc-error') throw new Error('old source transport error');
          return outcome === 'success' ? probeOk : {
            ok: false, diagnosis: 'auth', detail: 'old source rejection', elapsed_ms: 120,
          };
        });
        const { host, mount } = fixture(runProbeLlmSource);
        await mount.whenLoaded();
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key);
        await flush();
        expect(findByAttrValue(host, outcome === 'rpc-error' ? AI_MODELS_FORM_ERROR_ATTR : AI_MODELS_SLOT_TEST_RESULT_ATTR,
          outcome === 'rpc-error' ? `${key}:test` : key)).not.toBeNull();
        const input = findByAttrValue(host, attr, fieldId(field));
        if (field === 'provider') changeSelect(host, attr, fieldId(field), value);
        else typeByAttrValue(host, attr, fieldId(field), value);
        expectNoAnswer(host);
        expect(findByAttrValue(host, attr, fieldId(field))).toBe(input);
        await mount.refresh();
        expectNoAnswer(host);
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        mount.dispose();
      });

      for (const action of ['save', 'clear'] as const) {
        it.each([false, true])(`discards a pending answer as ${action} starts even if the write fails (%s)`, async (failWrite) => {
          let finishProbe!: () => void;
          let finishWrite!: () => void;
          const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => {
            finishProbe = () => resolve(probeOk);
          }));
          const write = vi.fn(() => new Promise<{ ok: true }>((resolve, reject) => {
            finishWrite = () => failWrite ? reject(new Error('source write failed')) : resolve({ ok: true });
          }));
          const { host, mount } = fixture(runProbeLlmSource, {
            runSetLLMSlot: write,
            runSetEmbeddingsSlot: write,
          });
          await mount.whenLoaded();
          clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key);
          const patch = { provider: 'openai-compatible', model: 'saved-model', base_url: 'http://127.0.0.1:11434/v1' };
          const pending = key === 'embeddings_slot'
            ? action === 'save' ? mount.saveEmbeddingsSlot(patch) : mount.clearEmbeddingsSlot()
            : action === 'save' ? mount.saveByokSlot(key, patch) : mount.clearByokSlot(key);
          expect(write).toHaveBeenCalledTimes(1);
          finishProbe();
          await flush();
          expectNoAnswer(host);
          finishWrite();
          if (failWrite) await expect(pending).rejects.toThrow('source write failed');
          else await pending;
          expectNoAnswer(host);
          expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
          mount.dispose();
        });
      }

      it('keeps an answer for edits to display and limit fields excluded from the probe', async () => {
        let finish!: () => void;
        const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => {
          finish = () => resolve(probeOk);
        }));
        const { host, mount } = fixture(runProbeLlmSource);
        await mount.whenLoaded();
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key);
        typeByAttrValue(host, attr, fieldId('provider-name'), 'My renamed source');
        if (key !== 'embeddings_slot') {
          typeByAttrValue(host, attr, fieldId('daily-budget'), '2500');
          typeByAttrValue(host, attr, fieldId('context-window'), '64000');
        }
        finish();
        await flush();
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, key)).not.toBeNull();
        typeByAttrValue(host, attr, fieldId('provider-name'), 'Another display name');
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, key)).not.toBeNull();
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        mount.dispose();
      });

      it('keeps a pending answer when a different source changes and saves', async () => {
        let finish!: () => void;
        const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => {
          finish = () => resolve(probeOk);
        }));
        const { host, mount } = fixture(runProbeLlmSource);
        await mount.whenLoaded();
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, key);
        if (key === 'slot_1') {
          typeByAttrValue(host, AI_MODELS_EMBEDDINGS_FIELD_ATTR, 'model', 'sibling-embedding');
          await mount.saveEmbeddingsSlot({ provider: 'openai-compatible', model: 'sibling-embedding' });
        } else {
          typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:model', 'sibling-chat');
          await mount.saveByokSlot('slot_1', { provider: 'openai-compatible', model: 'sibling-chat' });
        }
        finish();
        await flush();
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, key)).not.toBeNull();
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        mount.dispose();
      });
    });
  }
});

describe('Transcription probe freshness', () => {
  const probeOk: ServerLlmProbeResult = {
    ok: true,
    diagnosis: 'ok',
    transcript: 'The tested transcript.',
    expected_transcript: 'The sample transcript.',
    probe_language: 'en',
    elapsed_ms: 120,
  };
  const fixture = (runProbeLlmSource: AiModelsProbeSourceCaller) => mountFixture({
    runProbeLlmSource,
    runGetLLMConfig: vi.fn(async () => ({ config: {
      ...llmConfig(),
      transcription_slot: { provider: 'openai', model: 'whisper-1', has_key: true },
      transcription_language: 'en',
    } })),
    runSetTranscriptionSlot: vi.fn(async () => ({ ok: true as const })),
  });

  it.each(['success', 'rejected', 'rpc-error'])('ignores a late %s after editing and reverting the model', async (outcome) => {
    let finish!: () => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve, reject) => {
      finish = () => {
        if (outcome === 'rpc-error') reject(new Error('stale transport error'));
        else resolve(outcome === 'success' ? probeOk : {
          ok: false, diagnosis: 'auth', detail: 'stale rejection', elapsed_ms: 120,
        });
      };
    }));
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    typeByAttrValue(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'model', 'whisper-edit');
    typeByAttrValue(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'model', 'whisper-1');
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot')?.textContent).toBe('Testing…');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
    finish();
    await flush();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, 'transcription_slot:test')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot')?.textContent).toBe('Test connection');
    mount.dispose();
  });

  it.each([
    { outcome: 'success', field: 'model', value: 'whisper-new' },
    { outcome: 'success', field: 'provider', value: 'openai-compatible' },
    { outcome: 'success', field: 'base-url', value: 'https://speech.example.test/v1' },
    { outcome: 'success', field: 'api-key', value: 'new-fixture-key' },
    { outcome: 'rpc-error', field: 'model', value: 'whisper-new' },
  ])('removes a completed $outcome when $field changes without replacing the control', async ({ outcome, field, value }) => {
    const runProbeLlmSource = vi.fn(async () => {
      if (outcome === 'rpc-error') throw new Error('old transport error');
      return probeOk;
    });
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    await flush();
    const input = findByAttrValue(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, field);
    if (field === 'provider') changeSelect(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, field, value);
    else typeByAttrValue(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, field, value);
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, 'transcription_slot:test')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, field)).toBe(input);
    await mount.refresh();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, 'transcription_slot:test')).toBeNull();
    expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
    mount.dispose();
  });

  it('keeps a completed answer when only unsaved language and limit fields change', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    await flush();
    typeByAttrValue(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'language', 'fr');
    typeByAttrValue(host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'daily-requests', '22');
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')).not.toBeNull();
    expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
    mount.dispose();
  });

  it.each(['save', 'clear'])('ignores a late answer after the slot %s', async (action) => {
    let finish!: () => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => {
      finish = () => resolve(probeOk);
    }));
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'transcription_slot');
    if (action === 'save') await mount.saveTranscriptionSlot({ provider: 'openai', model: 'whisper-1' });
    else await mount.clearTranscriptionSlot();
    finish();
    await flush();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'transcription_slot')).toBeNull();
    mount.dispose();
  });
});

/** A BYOK slot's PROTOCOL picks the adapter, from the four the server speaks;
 *  its NAME is the owner's word for the service. What would stop a draft
 *  working is said under the button that was pressed, before anything is sent,
 *  and a saved key is never sent to an address it was not saved for. */
describe('BYOK slots — protocol, provider name, and errors under the buttons', () => {
  const probeOk = {
    ok: true,
    diagnosis: 'ok' as const,
    accepts_system_role: true,
    supports_json: true,
    elapsed_ms: 240,
  };
  const namedSlot1 = () => ({
    ...llmConfig(),
    slot_1: { ...llmConfig().slot_1, provider_name: 'My Ollama' },
  });
  /** What a server that keeps `provider_name` answers. */
  const withNames = (config: Record<string, unknown>) =>
    vi.fn(async () => ({ config, supports: { slot_provider_name: true } }));
  const card = (host: FakeElement, slotKey: string): FakeElement =>
    findByAttrValue(host, AI_MODELS_CONTROL_ATTR, slotKey)!;
  const formError = (host: FakeElement, slotKey: string, button: 'save' | 'test'): string | null =>
    findByAttrValue(card(host, slotKey), AI_MODELS_FORM_ERROR_ATTR, `${slotKey}:${button}`)
      ?.textContent ?? null;

  it('offers the protocol as a choice of the four the server speaks', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    const saved = findByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider')!;
    expect(saved.tagName).toBe('SELECT');
    expect(saved.children.map((option) => option.value))
      .toEqual(['openai', 'openai-compatible', 'anthropic', 'google']);
    expect(saved.value).toBe('openai-compatible');
    // An empty slot starts on a placeholder: nothing is chosen for the owner.
    const empty = findByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:provider')!;
    expect(empty.children[0]?.value).toBe('');
    expect(empty.children[0]?.textContent).toBe('Choose a protocol');
    expect(empty.value).toBe('');
    mount.dispose();
  });

  /** ⚠ An older server's slot parser drops a field it does not know, without
   *  an error — so a name typed against it would look saved and be gone. */
  it('asks for the provider name only when the server keeps it', async () => {
    const older = mountFixture();
    await older.mount.whenLoaded();
    expect(findByAttrValue(older.host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider-name'))
      .toBeNull();
    clickByAttrValue(older.host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    expect(vi.mocked(older.opts.runSetLLMSlot).mock.calls.at(-1)![0].slot)
      .not.toHaveProperty('provider_name');
    older.mount.dispose();

    const current = mountFixture({ runGetLLMConfig: withNames(namedSlot1()) });
    await current.mount.whenLoaded();
    const name = findByAttrValue(
      current.host,
      AI_MODELS_SLOT_FIELD_ATTR,
      'slot_1:provider-name',
    )!;
    expect(name.value).toBe('My Ollama');
    expect(name.getAttribute('aria-label')).toBe('Slot 1: fast provider name');
    // The card names the service, then how it is spoken to.
    expect(hasText(card(current.host, 'slot_1'), 'My Ollama (OpenAI-compatible) / local-model'))
      .toBe(true);
    current.mount.dispose();
  });

  it('saves the name beside the protocol, keeps the key, and an emptied name clears it', async () => {
    const { host, mount, opts } = mountFixture({ runGetLLMConfig: withNames(namedSlot1()) });
    await mount.whenLoaded();

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider-name', '  Home Ollama  ');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    const named = vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0].slot!;
    expect(named.provider_name).toBe('Home Ollama');
    expect(named.provider).toBe('openai-compatible');
    // A name is not where the key goes: the blank field keeps the saved key
    // (the server reads '' as "keep"), and nothing asks for it again.
    expect(named.api_key).toBe('');
    expect(formError(host, 'slot_1', 'save')).toBeNull();

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider-name', '');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    expect(vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0].slot)
      .not.toHaveProperty('provider_name');
    mount.dispose();
  });

  it('says what is missing under the button that was pressed, and sends nothing', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount, opts } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    expect(formError(host, 'slot_2', 'save')).toBe('Choose a protocol.');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_2');
    expect(formError(host, 'slot_2', 'test')).toBe('Choose a protocol.');

    changeSelect(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:provider', 'openai-compatible');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    expect(formError(host, 'slot_2', 'save')).toBe('Enter a model.');

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:model', 'llama-3.3-70b-versatile');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    // Without an address OpenAI-compatible calls OpenAI — with a Groq key.
    expect(formError(host, 'slot_2', 'save'))
      .toBe('OpenAI-compatible needs a base URL, such as https://api.groq.com/openai/v1.');

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:base-url', 'api.groq.com/openai/v1');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    expect(formError(host, 'slot_2', 'save'))
      .toBe('Enter the full base URL, starting with https:// (or http:// for a local model).');

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:base-url', 'https://api.groq.com/openai/v1');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    expect(formError(host, 'slot_2', 'save')).toMatch(/^Enter the API key\./);

    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
    expect(runProbeLlmSource).not.toHaveBeenCalled();
    // Styled as an error and announced, and none of it in the page banner.
    const box = findByAttrValue(card(host, 'slot_2'), AI_MODELS_FORM_ERROR_ATTR, 'slot_2:save')!;
    expect(box.className).toBe('ai-models-form-error');
    expect(box.getAttribute('role')).toBe('alert');
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();

    // A complete draft saves, and the answer under the button goes with it.
    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_2:api-key', 'gsk-test');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_2');
    await flush();
    expect(opts.runSetLLMSlot).toHaveBeenCalledTimes(1);
    expect(vi.mocked(opts.runSetLLMSlot).mock.calls[0]![0].slot).toEqual(expect.objectContaining({
      provider: 'openai-compatible',
      model: 'llama-3.3-70b-versatile',
      base_url: 'https://api.groq.com/openai/v1',
      api_key: 'gsk-test',
    }));
    expect(formError(host, 'slot_2', 'save')).toBeNull();
    mount.dispose();
  });

  /** ⛔ The saved key is bound to the protocol and base URL it was saved with.
   *  The server drops it on a save that changes either and declines it on a
   *  test, so a blank key field there reached the owner as "No API key is
   *  stored" — for a key they had just used. */
  it('asks for the key again when the protocol or the address changes, and sends nothing', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount, opts } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();

    changeSelect(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider', 'openai');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    expect(formError(host, 'slot_1', 'test')).toBe(SLOT_KEY_NOT_CARRIED_COPY);
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    expect(formError(host, 'slot_1', 'save')).toBe(SLOT_KEY_NOT_CARRIED_COPY);

    // The same protocol at a different address: the same answer.
    changeSelect(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:provider', 'openai-compatible');
    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:base-url', 'https://api.groq.com/openai/v1');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    expect(formError(host, 'slot_1', 'test')).toBe(SLOT_KEY_NOT_CARRIED_COPY);
    expect(runProbeLlmSource).not.toHaveBeenCalled();
    expect(opts.runSetLLMSlot).not.toHaveBeenCalled();

    // The key for the new address clears the way, and the answer goes.
    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:api-key', 'gsk-new');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();
    expect(runProbeLlmSource).toHaveBeenCalledWith(expect.objectContaining({
      draft: {
        provider: 'openai-compatible',
        model: 'local-model',
        api_key: 'gsk-new',
        base_url: 'https://api.groq.com/openai/v1',
      },
    }));
    expect(formError(host, 'slot_1', 'test')).toBeNull();
    mount.dispose();
  });

  /** The owner's case: saved, then changed the model with the key left blank.
   *  That is not a new address, so the saved key is used — the server resolves
   *  it, since the browser never had it. */
  it('tests and saves a model change with the saved key', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount, opts } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:model', 'qwen3:8b');
    // Trailing space: Save trims the address, so Test sends it trimmed too
    // and the server's key guard sees the address the slot has.
    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:base-url', 'http://127.0.0.1:11434/v1 ');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();
    expect(runProbeLlmSource).toHaveBeenCalledWith(expect.objectContaining({
      draft: {
        provider: 'openai-compatible',
        model: 'qwen3:8b',
        base_url: 'http://127.0.0.1:11434/v1',
      },
    }));
    expect(formError(host, 'slot_1', 'test')).toBeNull();

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    expect(vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0].slot).toEqual(expect.objectContaining({
      provider: 'openai-compatible',
      model: 'qwen3:8b',
      api_key: '',
      base_url: 'http://127.0.0.1:11434/v1',
    }));
    mount.dispose();
  });

  /** A slot the server already holds as OpenAI-compatible with no address
   *  calls OpenAI, and has been. Refusing its next model change would strand a
   *  working slot; only a CHANGE to that shape is stopped. */
  it('keeps a saved OpenAI-compatible slot with no address working', async () => {
    const { host, mount, opts } = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config: {
          slot_1: { provider: 'openai-compatible', model: 'gpt-4o-mini', has_key: true },
        },
      })),
    });
    await mount.whenLoaded();

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:model', 'gpt-4.1-mini');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    await flush();
    expect(formError(host, 'slot_1', 'save')).toBeNull();
    expect(vi.mocked(opts.runSetLLMSlot).mock.calls.at(-1)![0].slot).toEqual(expect.objectContaining({
      provider: 'openai-compatible',
      model: 'gpt-4.1-mini',
    }));
    mount.dispose();
  });

  /** Seen in a real browser: "needs a base URL" stayed above the next
   *  answer after the owner had filled the base URL in. */
  it('shows the answer to the latest press only', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount } = mountFixture({ runProbeLlmSource });
    await mount.whenLoaded();

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:base-url', '');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    expect(formError(host, 'slot_1', 'test')).toMatch(/^OpenAI-compatible needs a base URL/);

    typeByAttrValue(host, AI_MODELS_SLOT_FIELD_ATTR, 'slot_1:base-url', 'https://api.groq.com/openai/v1');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, 'slot_1');
    expect(formError(host, 'slot_1', 'save')).toBe(SLOT_KEY_NOT_CARRIED_COPY);
    expect(formError(host, 'slot_1', 'test')).toBeNull();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    expect(formError(host, 'slot_1', 'test')).toBe(SLOT_KEY_NOT_CARRIED_COPY);
    expect(formError(host, 'slot_1', 'save')).toBeNull();
    expect(runProbeLlmSource).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('puts a Test that could not be sent under the Test button, not the page banner', async () => {
    const { host, mount } = mountFixture({
      runProbeLlmSource: vi.fn(async () => {
        throw new Error('connection to the server closed');
      }),
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();
    expect(formError(host, 'slot_1', 'test')).toContain('connection to the server closed');
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    mount.dispose();
  });

  it('styles an error under a button with the danger colour', () => {
    const rule = AI_MODELS_PAGE_STYLES.slice(AI_MODELS_PAGE_STYLES.indexOf('.ai-models-form-error'));
    expect(rule.slice(0, rule.indexOf('}'))).toContain('var(--danger');
  });
});

/** Reported 2026-09-29: on the embeddings and transcription slots "Provider"
 *  was still free text, which the server refuses for anything but its four
 *  protocol ids. The chat slots got a protocol choice and a name the day
 *  before; these two cards did not. */
describe('Embeddings and transcription slots — protocol, provider name, and errors under the buttons', () => {
  const SLOTS = [
    { key: 'embeddings_slot', attr: AI_MODELS_EMBEDDINGS_FIELD_ATTR, title: 'Embeddings slot' },
    { key: 'transcription_slot', attr: AI_MODELS_TRANSCRIPTION_FIELD_ATTR, title: 'Transcription slot' },
  ] as const;
  /** Both setters wired — the transcription card renders nothing without its
   *  own, and its Save also writes the spoken language and the daily limit —
   *  and, unless told otherwise, a server that keeps `provider_name`. */
  const mountSlots = (
    config: Record<string, unknown> = llmConfig(),
    { keepsNames = true, runProbeLlmSource }: {
      keepsNames?: boolean;
      runProbeLlmSource?: AiModelsProbeSourceCaller;
    } = {},
  ) => {
    const setters = {
      embeddings_slot: vi.fn<AiModelsEmbeddingsSlotSetCaller>(async () => ({ ok: true as const })),
      transcription_slot: vi.fn<AiModelsEmbeddingsSlotSetCaller>(async () => ({ ok: true as const })),
    };
    const fixture = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config,
        ...(keepsNames ? { supports: { slot_provider_name: true } } : {}),
      })),
      runSetEmbeddingsSlot: setters.embeddings_slot,
      runSetTranscriptionSlot: setters.transcription_slot,
      runSetTranscriptionLanguage: vi.fn(async () => ({ ok: true as const })),
      runSetTranscriptionDailyRequests: vi.fn(async () => ({ ok: true as const })),
      ...(runProbeLlmSource !== undefined ? { runProbeLlmSource } : {}),
    });
    return { ...fixture, setters };
  };
  const card = (host: FakeElement, key: string): FakeElement =>
    findByAttrValue(host, AI_MODELS_CONTROL_ATTR, key)!;
  const formError = (host: FakeElement, key: string, button: 'save' | 'test'): string | null =>
    findByAttrValue(card(host, key), AI_MODELS_FORM_ERROR_ATTR, `${key}:${button}`)
      ?.textContent ?? null;

  it.each(SLOTS)('$title offers only the protocols that can serve it', async (s) => {
    const { host, mount } = mountSlots();
    await mount.whenLoaded();

    const protocol = findByAttrValue(host, s.attr, 'provider')!;
    expect(protocol.tagName).toBe('SELECT');
    expect(protocol.getAttribute('aria-label')).toBe(`${s.title} protocol`);
    // Anthropic makes neither an embedding model nor a transcription one.
    expect(protocol.children.map((option) => option.value))
      .toEqual(['', 'openai', 'openai-compatible', 'google']);
    expect(protocol.children[0]?.textContent).toBe('Choose a protocol');
    expect(protocol.value).toBe('');
    mount.dispose();
  });

  // D-262 § E2.1 — audio is an accepted way for names to leave only because the
  // owner chose voice, so the card where that choice is made says what it sends.
  it.each([
    ['not set up', llmConfig()],
    ['set up', {
      ...llmConfig(),
      transcription_slot: { provider: 'openai', model: 'whisper-1', has_key: true },
    }],
  ] as const)('⛔ the transcription card says voice notes leave as audio (%s)', async (_label, config) => {
    const { host, mount } = mountSlots(config);
    await mount.whenLoaded();

    const note = 'Voice notes are sent to this provider as audio';
    expect(hasText(card(host, 'transcription_slot'), note)).toBe(true);
    expect(hasText(card(host, 'transcription_slot'), 'Recued can hide names it knows in text, but not in a recording.'))
      .toBe(true);
    // Only the card that takes recordings says it.
    expect(hasText(card(host, 'embeddings_slot'), note)).toBe(false);
    mount.dispose();
  });

  it.each(SLOTS)('$title saved as Anthropic starts on the placeholder and is not saved again', async (s) => {
    const { host, mount, setters } = mountSlots({
      ...llmConfig(),
      [s.key]: { provider: 'anthropic', model: 'claude-x', has_key: true },
    });
    await mount.whenLoaded();

    // ⚠ Not the saved value: a select set to a value no option has shows
    // blank in a browser.
    expect(findByAttrValue(host, s.attr, 'provider')!.value).toBe('');
    // What is saved still reads as saved.
    expect(hasText(card(host, s.key), 'Anthropic / claude-x')).toBe(true);
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    expect(formError(host, s.key, 'save')).toBe('Choose a protocol.');
    expect(setters[s.key]).not.toHaveBeenCalled();
    mount.dispose();
  });

  it.each(SLOTS)('$title says what is missing under the button that was pressed, and sends nothing', async (s) => {
    const runProbeLlmSource = vi.fn();
    const { host, mount, setters } = mountSlots(llmConfig(), { runProbeLlmSource });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    expect(formError(host, s.key, 'save')).toBe('Choose a protocol.');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, s.key);
    expect(formError(host, s.key, 'test')).toBe('Choose a protocol.');

    changeSelect(host, s.attr, 'provider', 'openai-compatible');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    expect(formError(host, s.key, 'save')).toBe('Enter a model.');

    typeByAttrValue(host, s.attr, 'model', 'some-model');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    expect(formError(host, s.key, 'save')).toMatch(/^OpenAI-compatible needs a base URL/);

    typeByAttrValue(host, s.attr, 'base-url', 'http://127.0.0.1:8080/v1');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    expect(formError(host, s.key, 'save')).toMatch(/^Enter the API key\./);

    expect(setters[s.key]).not.toHaveBeenCalled();
    expect(runProbeLlmSource).not.toHaveBeenCalled();
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();

    typeByAttrValue(host, s.attr, 'api-key', 'none');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    await flush();
    expect(setters[s.key].mock.calls.at(-1)![0].slot).toEqual(expect.objectContaining({
      provider: 'openai-compatible',
      model: 'some-model',
      base_url: 'http://127.0.0.1:8080/v1',
      api_key: 'none',
    }));
    expect(formError(host, s.key, 'save')).toBeNull();
    mount.dispose();
  });

  it.each(SLOTS)('$title keeps a name beside the protocol, and an emptied name clears it', async (s) => {
    const { host, mount, setters } = mountSlots({
      ...llmConfig(),
      [s.key]: {
        provider: 'openai-compatible',
        provider_name: 'Home server',
        model: 'local-model',
        base_url: 'http://127.0.0.1:8080/v1',
        has_key: true,
      },
    });
    await mount.whenLoaded();

    const name = findByAttrValue(host, s.attr, 'provider-name')!;
    expect(name.value).toBe('Home server');
    expect(name.getAttribute('aria-label')).toBe(`${s.title} provider name`);
    expect(hasText(card(host, s.key), 'Home server (OpenAI-compatible) / local-model')).toBe(true);

    typeByAttrValue(host, s.attr, 'provider-name', '  Office GPU  ');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    await flush();
    const named = setters[s.key].mock.calls.at(-1)![0].slot!;
    expect(named.provider_name).toBe('Office GPU');
    expect(named.provider).toBe('openai-compatible');
    // A name is not where the key goes: the blank field keeps the saved key.
    expect(named.api_key).toBe('');
    expect(formError(host, s.key, 'save')).toBeNull();

    typeByAttrValue(host, s.attr, 'provider-name', '');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    await flush();
    expect(setters[s.key].mock.calls.at(-1)![0].slot).not.toHaveProperty('provider_name');
    mount.dispose();
  });

  /** ⚠ An older server's slot parser drops a field it does not know, without
   *  an error — so a name typed against it would look saved and be gone. */
  it.each(SLOTS)('$title asks for the name only when the server keeps it', async (s) => {
    const { host, mount, setters } = mountSlots({
      ...llmConfig(),
      [s.key]: { provider: 'openai', model: 'some-model', has_key: true },
    }, { keepsNames: false });
    await mount.whenLoaded();

    expect(findByAttrValue(host, s.attr, 'provider-name')).toBeNull();
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    await flush();
    expect(setters[s.key].mock.calls.at(-1)![0].slot).not.toHaveProperty('provider_name');
    mount.dispose();
  });

  it.each(SLOTS)('$title puts a refused save under its buttons, not the page banner', async (s) => {
    const { host, mount, setters } = mountSlots({
      ...llmConfig(),
      [s.key]: { provider: 'openai', model: 'some-model', has_key: true },
    });
    await mount.whenLoaded();
    setters[s.key].mockRejectedValueOnce(new Error('the server is locked'));

    typeByAttrValue(host, s.attr, 'model', 'other-model');
    clickByAttrValue(host, AI_MODELS_SLOT_SAVE_ATTR, s.key);
    await flush();
    expect(formError(host, s.key, 'save')).toContain('the server is locked');
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    // The draft survives for the retry.
    expect(findByAttrValue(host, s.attr, 'model')!.value).toBe('other-model');
    mount.dispose();
  });
});

describe('Set up Chat — the way to slot 1 and slot 2', () => {
  /** The quick form names three providers. Anything else (Groq, OpenRouter,
   *  a local model, or two models) is set up in the slots, and this form used
   *  to reach them only through a generic "Advanced settings". */
  it('links a provider it does not name to the Providers tab', async () => {
    const { host, mount } = mountFixture({
      initialView: 'chat-setup',
      runGetDefaultModelPref: vi.fn(async () => ({ source_id: null, updated_at: 0 })),
      runGetLLMConfig: vi.fn(async () => ({ config: {} })),
    });
    await mount.whenLoaded();

    const link = findByAttr(host, AI_MODELS_CHAT_SETUP_SLOTS_LINK_ATTR)!;
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('#settings/ai-models/providers');
    expect(link.textContent).toBe('Set up slot 1 and slot 2');
    mount.dispose();
  });

  it('opens on the tab the address names, and on Preference for any other', async () => {
    const providers = mountFixture({ initialTab: 'providers' });
    await providers.mount.whenLoaded();
    expect(findByAttrValue(providers.host, AI_MODELS_TAB_ATTR, 'providers')
      ?.getAttribute('aria-selected')).toBe('true');
    providers.mount.dispose();

    const unknown = mountFixture({ initialTab: 'slots' });
    await unknown.mount.whenLoaded();
    expect(findByAttrValue(unknown.host, AI_MODELS_TAB_ATTR, 'preference')
      ?.getAttribute('aria-selected')).toBe('true');
    unknown.mount.dispose();
  });
});

/** The free pool: an entry the owner does not name is named from its address,
 *  every saved entry can be edited, disabled, removed and tested, and the form
 *  tests a draft before it is added or saved. */
describe('Free-pool probe freshness', () => {
  const formKey = 'free_pool:form';
  const probeOk: ServerLlmProbeResult = { ok: true, diagnosis: 'ok', elapsed_ms: 120 };
  const groq = {
    id: 'groq', type: 'api', provider: 'openai-compatible', model: 'llama-free',
    base_url: 'https://api.groq.com/openai/v1', has_key: true, enabled: true,
  };
  const mistral = {
    ...groq, id: 'mistral', model: 'mistral-small', base_url: 'https://api.mistral.ai/v1',
  };
  const fixture = (
    runProbeLlmSource: AiModelsProbeSourceCaller,
    overrides: Partial<Parameters<typeof mountAiModelsPage>[0]> = {},
  ) => mountFixture({
    runProbeLlmSource,
    runGetLLMConfig: vi.fn(async () => ({
      config: { ...llmConfig(), free_pool: [groq, mistral] },
      supports: { slot_provider_name: true, pool_entry_drafts: true },
    })),
    ...overrides,
  });
  const type = (host: FakeElement, field: string, value: string): void =>
    typeByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field, value);
  const setup = (host: FakeElement, mode: 'add' | 'edit'): void => {
    for (const [field, value] of Object.entries({
      id: 'new-source', model: 'new-model', 'api-key': 'pool-fixture-key',
      'base-url': 'https://new.example.test/v1',
    })) type(host, field, value);
    if (mode === 'edit') clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
  };
  const expectNoAnswer = (host: FakeElement, key = formKey): void => {
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, key)).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, `${key}:test`)).toBeNull();
  };

  for (const mode of ['add', 'edit'] as const) {
    describe(mode, () => {
      it.each(['success', 'rejected', 'rpc-error'])('ignores a late %s after editing and reverting the model', async (outcome) => {
        let finish!: () => void;
        const runProbeLlmSource = vi.fn<AiModelsProbeSourceCaller>()
          .mockImplementationOnce(() => new Promise((resolve, reject) => {
            finish = () => outcome === 'rpc-error' ? reject(new Error('old pool transport error'))
              : resolve(outcome === 'success' ? probeOk : { ok: false, diagnosis: 'auth', detail: 'old rejection', elapsed_ms: 120 });
          })).mockResolvedValue(probeOk);
        const { host, mount, opts } = fixture(runProbeLlmSource);
        await mount.whenLoaded();
        setup(host, mode);
        const originalModel = findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')!.value;
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
        type(host, 'model', 'intervening-model');
        type(host, 'model', originalModel);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'pool:mistral');
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        finish();
        await flush();
        expectNoAnswer(host);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
        await flush();
        expect(runProbeLlmSource).toHaveBeenLastCalledWith({
          target: { kind: 'pool_entry', entry_id: mode === 'add' ? 'new-source' : 'groq' },
          draft: expect.objectContaining({ model: originalModel }),
        });
        expect(runProbeLlmSource).toHaveBeenCalledTimes(2);
        expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
        mount.dispose();
      });

      it.each([
        { outcome: 'success', field: 'model', value: 'edited-model' },
        { outcome: 'success', field: 'provider', value: 'openai' },
        { outcome: 'success', field: 'base-url', value: 'https://changed.example.test/v1' },
        { outcome: 'success', field: 'api-key', value: 'changed-fixture-key' },
        ...(mode === 'add' ? [{ outcome: 'success', field: 'id', value: 'renamed-target' }] : []),
        { outcome: 'rejected', field: 'model', value: 'edited-model' },
        { outcome: 'rpc-error', field: 'model', value: 'edited-model' },
      ])('clears a completed $outcome after $field changes without replacing the control', async ({ outcome, field, value }) => {
        const runProbeLlmSource = vi.fn(async (): Promise<ServerLlmProbeResult> => {
          if (outcome === 'rpc-error') throw new Error('old pool transport error');
          return outcome === 'success' ? probeOk : { ok: false, diagnosis: 'auth', detail: 'old rejection', elapsed_ms: 120 };
        });
        const { host, mount } = fixture(runProbeLlmSource);
        await mount.whenLoaded();
        setup(host, mode);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
        await flush();
        expect(findByAttrValue(host, outcome === 'rpc-error' ? AI_MODELS_FORM_ERROR_ATTR : AI_MODELS_SLOT_TEST_RESULT_ATTR,
          outcome === 'rpc-error' ? `${formKey}:test` : formKey)).not.toBeNull();
        const original = findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field);
        if (field === 'provider') changeSelect(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field, value);
        else type(host, field, value);
        expectNoAnswer(host);
        expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field)).toBe(original);
        await mount.refresh();
        expectNoAnswer(host);
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        mount.dispose();
      });

      it.each([false, true])('discards an older answer as the write starts even if it fails (%s)', async (failWrite) => {
        let finishProbe!: () => void;
        let finishWrite!: () => void;
        const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finishProbe = () => resolve(probeOk); }));
        const write = vi.fn(() => new Promise<{ ok: true }>((resolve, reject) => {
          finishWrite = () => failWrite ? reject(new Error('pool write failed')) : resolve({ ok: true });
        }));
        const { host, mount } = fixture(runProbeLlmSource, { runUpsertFreePoolEntry: write });
        await mount.whenLoaded();
        setup(host, mode);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
        clickByAttrValue(host, mode === 'add' ? AI_MODELS_POOL_ADD_ATTR : AI_MODELS_POOL_SAVE_ATTR, mode === 'add' ? '' : 'groq');
        expect(write).toHaveBeenCalledTimes(1);
        finishProbe();
        await flush();
        expectNoAnswer(host);
        finishWrite();
        await flush();
        expectNoAnswer(host);
        if (failWrite) expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, `${formKey}:save`)?.textContent).toBe('pool write failed');
        mount.dispose();
      });

      it('discards a probe started during a successful write when the form resets', async () => {
        let finishProbe!: () => void;
        let finishWrite!: () => void;
        const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finishProbe = () => resolve(probeOk); }));
        const { host, mount } = fixture(runProbeLlmSource, {
          runUpsertFreePoolEntry: vi.fn(() => new Promise<{ ok: true }>((resolve) => { finishWrite = () => resolve({ ok: true }); })),
        });
        await mount.whenLoaded();
        setup(host, mode);
        clickByAttrValue(host, mode === 'add' ? AI_MODELS_POOL_ADD_ATTR : AI_MODELS_POOL_SAVE_ATTR, mode === 'add' ? '' : 'groq');
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        finishWrite();
        await flush();
        finishProbe();
        await flush();
        expectNoAnswer(host);
        expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.value).toBe(mode === 'add' ? '' : 'new-model');
        mount.dispose();
      });

      it('keeps a result when only the context limit changes', async () => {
        let finish!: () => void;
        const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finish = () => resolve(probeOk); }));
        const { host, mount } = fixture(runProbeLlmSource);
        await mount.whenLoaded();
        setup(host, mode);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
        type(host, 'context-window', '64000');
        finish();
        await flush();
        type(host, 'context-window', '128000');
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, formKey)).not.toBeNull();
        expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
        mount.dispose();
      });
    });
  }

  for (const transition of ['add-to-edit', 'edit-to-edit', 'cancel', 'edit-away-and-back'] as const) {
    it.each(['success', 'rejected', 'rpc-error'])(`drops a late %s across ${transition}`, async (outcome) => {
      let finish!: () => void;
      const runProbeLlmSource = vi.fn<AiModelsProbeSourceCaller>()
        .mockImplementationOnce(() => new Promise((resolve, reject) => {
          finish = () => outcome === 'rpc-error' ? reject(new Error('wrong form transport error'))
            : resolve(outcome === 'success' ? probeOk : { ok: false, diagnosis: 'auth', detail: 'wrong form rejection', elapsed_ms: 120 });
        })).mockResolvedValue(probeOk);
      const { host, mount, opts } = fixture(runProbeLlmSource);
      await mount.whenLoaded();
      setup(host, transition === 'add-to-edit' ? 'add' : 'edit');
      clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
      if (transition === 'cancel') clickByAttrValue(host, AI_MODELS_POOL_CANCEL_EDIT_ATTR, 'groq');
      else {
        clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, transition === 'add-to-edit' ? 'groq' : 'mistral');
        if (transition === 'edit-away-and-back') clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
      }
      const currentModel = findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')!.value;
      finish();
      await flush();
      expectNoAnswer(host);
      expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.value).toBe(currentModel);
      if (transition === 'cancel') expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'api-key')?.value).toBe('pool-fixture-key');
      clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
      await flush();
      expect(runProbeLlmSource).toHaveBeenCalledTimes(2);
      expect(runProbeLlmSource).toHaveBeenLastCalledWith(expect.objectContaining({
        target: { kind: 'pool_entry', entry_id: transition === 'cancel' ? 'new-source' : transition === 'edit-to-edit' ? 'mistral' : 'groq' },
      }));
      expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
      mount.dispose();
    });
  }

  it.each(['save', 'replace', 'remove-and-readd'])('drops a stored row reply across %s of that entry', async (action) => {
    let finish!: () => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finish = () => resolve(probeOk); }));
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'pool:groq');
    if (action === 'save') await mount.saveFreePoolEntry('groq', { provider: groq.provider, model: 'changed-model', base_url: groq.base_url });
    else {
      if (action === 'remove-and-readd') await mount.removeFreePoolEntry('groq');
      await mount.addFreePoolApiEntry({ id: 'groq', provider: groq.provider, model: 'replacement-model', base_url: groq.base_url, api_key: 'replacement-fixture-key' });
    }
    finish();
    await flush();
    expectNoAnswer(host, 'pool:groq');
    mount.dispose();
  });

  it('drops a stored row probe started during an update when that update confirms', async () => {
    let finishProbe!: () => void;
    let finishWrite!: () => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finishProbe = () => resolve(probeOk); }));
    const { host, mount } = fixture(runProbeLlmSource, {
      runUpsertFreePoolEntry: vi.fn(() => new Promise<{ ok: true }>((resolve) => { finishWrite = () => resolve({ ok: true }); })),
    });
    await mount.whenLoaded();
    const pending = mount.saveFreePoolEntry('groq', { provider: groq.provider, model: 'updated-model', base_url: groq.base_url });
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'pool:groq');
    finishWrite();
    await pending;
    finishProbe();
    await flush();
    expectNoAnswer(host, 'pool:groq');
    mount.dispose();
  });

  it('keeps a stored row answer for unsaved edits, Cancel, toggles, and a sibling save', async () => {
    let finish!: () => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finish = () => resolve(probeOk); }));
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'pool:groq');
    clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
    type(host, 'model', 'unsaved-model');
    clickByAttrValue(host, AI_MODELS_POOL_CANCEL_EDIT_ATTR, 'groq');
    await mount.setFreePoolEntryEnabled('groq', false);
    await mount.saveFreePoolEntry('mistral', { provider: mistral.provider, model: 'new-mistral', base_url: mistral.base_url });
    finish();
    await flush();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'pool:groq')).not.toBeNull();
    expect(runProbeLlmSource).toHaveBeenCalledTimes(1);
    mount.dispose();
  });

  it('keeps the edited form answer when another entry saves', async () => {
    let finish!: () => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finish = () => resolve(probeOk); }));
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    setup(host, 'edit');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
    await mount.saveFreePoolEntry('mistral', { provider: mistral.provider, model: 'new-mistral', base_url: mistral.base_url });
    finish();
    await flush();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, formKey)).not.toBeNull();
    mount.dispose();
  });

  it('drops an automatic-name probe when a removal changes the name the form will get', async () => {
    let finish!: () => void;
    const runProbeLlmSource = vi.fn(() => new Promise<ServerLlmProbeResult>((resolve) => { finish = () => resolve(probeOk); }));
    const { host, mount } = fixture(runProbeLlmSource);
    await mount.whenLoaded();
    setup(host, 'add');
    type(host, 'id', '');
    type(host, 'base-url', groq.base_url);
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, formKey);
    expect(runProbeLlmSource).toHaveBeenCalledWith(expect.objectContaining({ target: { kind: 'pool_entry', entry_id: 'groq-2' } }));
    await mount.removeFreePoolEntry('groq');
    finish();
    await flush();
    expectNoAnswer(host);
    mount.dispose();
  });
});

describe('Free pool — names, Edit, and Test before adding', () => {
  const probeOk = {
    ok: true,
    diagnosis: 'ok' as const,
    accepts_system_role: true,
    supports_json: true,
    elapsed_ms: 180,
  };
  const groq = {
    id: 'groq',
    type: 'api',
    provider: 'openai-compatible',
    model: 'llama-free',
    base_url: 'https://api.groq.com/openai/v1',
    has_key: true,
    speed: 'fast',
    supports_json: true,
    enabled: false,
    daily_cap_tokens: 50_000,
  };
  const mistral = {
    id: 'mistral',
    type: 'api',
    provider: 'openai-compatible',
    model: 'mistral-small',
    base_url: 'https://api.mistral.ai/v1',
    has_key: true,
    speed: 'fast',
    supports_json: true,
    enabled: true,
  };
  /** What a server that edits and tests pool drafts answers. */
  const currentServer = (pool: ReadonlyArray<Record<string, unknown>> = [groq, mistral]) =>
    vi.fn(async () => ({
      config: { ...llmConfig(), free_pool: pool },
      supports: { slot_provider_name: true, pool_entry_drafts: true },
    }));
  const type = (host: FakeElement, field: string, text: string): void =>
    typeByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field, text);
  const formError = (host: FakeElement, button: 'save' | 'test'): string | null =>
    findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, `free_pool:form:${button}`)?.textContent ?? null;
  const lastEntry = (opts: { runUpsertFreePoolEntry?: unknown }) =>
    (vi.mocked(opts.runUpsertFreePoolEntry as (args: { entry: Record<string, unknown> }) => unknown)
      .mock.calls.at(-1)![0]).entry;

  it('names an entry the owner leaves unnamed from its address, clear of the names taken', async () => {
    const { host, mount, opts } = mountFixture({ runGetLLMConfig: currentServer() });
    await mount.whenLoaded();

    type(host, 'base-url', 'https://api.groq.com/openai/v1');
    type(host, 'model', 'llama-3.1-8b-instant');
    type(host, 'api-key', 'gsk-second');
    clickByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    await flush();
    // "groq" is taken, so the second Groq key is groq-2 — not a blank id, and
    // not a silent replacement of the first.
    expect(lastEntry(opts)).toEqual(expect.objectContaining({
      id: 'groq-2',
      provider: 'openai-compatible',
      base_url: 'https://api.groq.com/openai/v1',
      api_key: 'gsk-second',
    }));
    expect(findByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq-2')).not.toBeNull();
    expect(findByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq-2')).not.toBeNull();
    mount.dispose();
  });

  /** The page's own add names a blank id too, whatever calls it: the form
   *  does, but a blank id must not reach the server from any caller. */
  it('never sends a blank id, whoever adds the entry', async () => {
    const { mount, opts } = mountFixture({ runGetLLMConfig: currentServer() });
    await mount.whenLoaded();
    await mount.addFreePoolApiEntry({
      id: '  ',
      provider: 'openai-compatible',
      model: 'mistral-large',
      api_key: 'mk',
      base_url: 'https://api.mistral.ai/v1',
    });
    expect(lastEntry(opts).id).toBe('mistral-2');
    mount.dispose();
  });

  it('refuses a name already taken, under the Add button, and sends nothing', async () => {
    const { host, mount, opts } = mountFixture({ runGetLLMConfig: currentServer() });
    await mount.whenLoaded();

    type(host, 'id', 'groq');
    type(host, 'base-url', 'https://api.groq.com/openai/v1');
    type(host, 'model', 'llama-3.1-8b-instant');
    type(host, 'api-key', 'gsk-second');
    clickByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    expect(formError(host, 'save')).toBe('There is already an entry named groq. Choose another name.');
    expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('says a failed add under the form, not in the page banner, and keeps the draft', async () => {
    const { host, mount } = mountFixture({
      runGetLLMConfig: currentServer(),
      runUpsertFreePoolEntry: vi.fn(async () => {
        throw new Error('pool write refused');
      }),
    });
    await mount.whenLoaded();

    type(host, 'id', 'openrouter');
    type(host, 'base-url', 'https://openrouter.ai/api/v1');
    type(host, 'model', 'free-model');
    type(host, 'api-key', 'or-key');
    clickByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    await flush();
    expect(formError(host, 'save')).toContain('pool write refused');
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'api-key')?.value).toBe('or-key');
    mount.dispose();
  });

  /** ⛔ An older server wrote a blank key AS the key: an Edit that left the
   *  key field empty would have left the entry keyless. */
  it('offers Edit only to a server that keeps the key on a blank-key save', async () => {
    const older = mountFixture();
    await older.mount.whenLoaded();
    expect(findByAttrValue(older.host, AI_MODELS_POOL_EDIT_ATTR, 'groq')).toBeNull();
    older.mount.dispose();

    const current = mountFixture({ runGetLLMConfig: currentServer() });
    await current.mount.whenLoaded();
    expect(findByAttrValue(current.host, AI_MODELS_POOL_EDIT_ATTR, 'groq')
      ?.getAttribute('aria-label')).toBe('Edit free-pool entry groq');
    current.mount.dispose();
  });

  it('edits an entry in place, keeping its key and everything the form does not show', async () => {
    const { host, mount, opts } = mountFixture({ runGetLLMConfig: currentServer() });
    await mount.whenLoaded();
    // Something half-added first: an edit must not cost it.
    type(host, 'model', 'half-added-model');

    clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
    // The entry's name is fixed; the form shows what it has, and no key.
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'id')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'provider')?.value)
      .toBe('openai-compatible');
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.value).toBe('llama-free');
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'base-url')?.value)
      .toBe('https://api.groq.com/openai/v1');
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'api-key')?.value).toBe('');

    type(host, 'model', 'llama-3.3-70b-versatile');
    clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
    await flush();
    const written = lastEntry(opts);
    expect(written).toEqual({
      id: 'groq',
      type: 'api',
      provider: 'openai-compatible',
      model: 'llama-3.3-70b-versatile',
      base_url: 'https://api.groq.com/openai/v1',
      // Blank: the server keeps the stored key, the endpoint being the same.
      api_key: '',
      speed: 'fast',
      supports_json: true,
      enabled: false,
      daily_cap_tokens: 50_000,
    });
    // The row keeps its place and shows the change; the add draft is back.
    const rows = getPoolRowIds(host);
    expect(rows).toEqual(['groq', 'mistral']);
    expect(hasText(findByAttrValue(host, AI_MODELS_CONTROL_ATTR, 'free_pool:groq')!, 'llama-3.3-70b-versatile'))
      .toBe(true);
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.value).toBe('half-added-model');
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '')).not.toBeNull();
    mount.dispose();
  });

  it('asks for the key again when an edit changes the address, and sends nothing', async () => {
    const { host, mount, opts } = mountFixture({ runGetLLMConfig: currentServer() });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
    type(host, 'base-url', 'https://openrouter.ai/api/v1');
    clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
    expect(formError(host, 'save')).toBe(SLOT_KEY_NOT_CARRIED_COPY);
    expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();

    type(host, 'api-key', 'or-key');
    clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
    await flush();
    expect(lastEntry(opts)).toEqual(expect.objectContaining({
      id: 'groq',
      base_url: 'https://openrouter.ai/api/v1',
      api_key: 'or-key',
    }));
    mount.dispose();
  });

  it('Cancel ends an edit without a write and brings the add draft back', async () => {
    const { host, mount, opts } = mountFixture({ runGetLLMConfig: currentServer() });
    await mount.whenLoaded();
    type(host, 'model', 'half-added-model');

    clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
    type(host, 'model', 'never-saved');
    clickByAttrValue(host, AI_MODELS_POOL_CANCEL_EDIT_ATTR, 'groq');
    expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
    expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.value).toBe('half-added-model');
    expect(findByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq')).toBeNull();
    mount.dispose();
  });

  it('tests a new entry before it is added, by the name it will get', async () => {
    const runProbeLlmSource = vi.fn(async () => probeOk);
    const { host, mount, opts } = mountFixture({
      runGetLLMConfig: currentServer(),
      runProbeLlmSource,
    });
    await mount.whenLoaded();

    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'free_pool:form');
    expect(formError(host, 'test')).toBe('Enter a model.');
    expect(runProbeLlmSource).not.toHaveBeenCalled();

    type(host, 'base-url', 'https://api.groq.com/openai/v1');
    type(host, 'model', 'llama-3.1-8b-instant');
    type(host, 'api-key', 'gsk-second');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'free_pool:form');
    await flush();
    expect(runProbeLlmSource).toHaveBeenCalledWith({
      target: { kind: 'pool_entry', entry_id: 'groq-2' },
      draft: {
        provider: 'openai-compatible',
        model: 'llama-3.1-8b-instant',
        api_key: 'gsk-second',
        base_url: 'https://api.groq.com/openai/v1',
      },
    });
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'free_pool:form')
      ?.getAttribute('data-probe-ok')).toBe('true');
    expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
    mount.dispose();
  });

  /** ⛔ An older server answers any unsaved entry "no free-pool entry",
   *  whatever the draft — a Test that could only ever fail. */
  it('offers no draft Test to a server that cannot run one, and keeps each row’s own', async () => {
    const { host, mount } = mountFixture({ runProbeLlmSource: vi.fn(async () => probeOk) });
    await mount.whenLoaded();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'free_pool:form')).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'pool:groq')).not.toBeNull();
    mount.dispose();
  });

  /** An older server still sends a blank id (a current one names it on
   *  read). The row used to have no buttons and say nothing. */
  it('says why an unnamed entry has no buttons', async () => {
    const { host, mount } = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({
        config: { ...llmConfig(), free_pool: [{ ...groq, id: '' }] },
      })),
    });
    await mount.whenLoaded();
    const row = findByAttrValue(host, AI_MODELS_CONTROL_ATTR, 'free_pool:')!;
    expect(hasText(row, 'Saved without a name, so it cannot be changed here.')).toBe(true);
    expect(findByAttr(row, AI_MODELS_POOL_REMOVE_ATTR)).toBeNull();
    mount.dispose();
  });
});

describe('Saved-config refresh probe freshness', () => {
  const probeOk: ServerLlmProbeResult = { ok: true, diagnosis: 'ok', elapsed_ms: 120 };
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const config = (): Record<string, unknown> => ({
    ...llmConfig(),
    embeddings_slot: { provider: 'openai', model: 'embedding-saved', has_key: true },
    transcription_slot: { provider: 'openai', model: 'whisper-saved', has_key: true },
    transcription_language: 'en',
    free_pool: [{
      id: 'groq', type: 'api', provider: 'openai-compatible', model: 'llama-free',
      base_url: 'https://api.groq.com/openai/v1', has_key: true, enabled: true,
    }],
  });
  const snapshot = (value: Record<string, unknown>) => ({
    config: structuredClone(value),
    supports: { slot_provider_name: true, pool_entry_drafts: true },
  });
  const fixture = (
    runProbeLlmSource: AiModelsProbeSourceCaller = vi.fn(async () => probeOk),
    overrides: Partial<Parameters<typeof mountAiModelsPage>[0]> = {},
  ) => {
    let saved = config();
    const reads: ReturnType<typeof deferred<ReturnType<typeof snapshot>>>[] = [];
    let initial = true;
    const runGetLLMConfig = vi.fn(() => {
      if (initial) { initial = false; return Promise.resolve(snapshot(saved)); }
      const read = deferred<ReturnType<typeof snapshot>>();
      reads.push(read);
      return read.promise;
    });
    return {
      ...mountFixture({
        runGetLLMConfig, runProbeLlmSource,
        runSetTranscriptionSlot: vi.fn(async () => ({ ok: true as const })),
        ...overrides,
      }),
      reads,
      setSaved: (next: Record<string, unknown>) => { saved = next; },
      resolveRead: (index = reads.length - 1) => reads[index]!.resolve(snapshot(saved)),
    };
  };
  const sources = [
    { key: 'slot_1', attr: AI_MODELS_SLOT_FIELD_ATTR, model: 'slot_1:model', mode: 'slot' },
    { key: 'embeddings_slot', attr: AI_MODELS_EMBEDDINGS_FIELD_ATTR, model: 'model', mode: 'slot' },
    { key: 'transcription_slot', attr: AI_MODELS_TRANSCRIPTION_FIELD_ATTR, model: 'model', mode: 'slot' },
    { key: 'pool:groq', attr: AI_MODELS_POOL_ADD_FIELD_ATTR, model: 'model', mode: 'row' },
    { key: 'free_pool:form', attr: AI_MODELS_POOL_ADD_FIELD_ATTR, model: 'model', mode: 'add' },
    { key: 'free_pool:form', attr: AI_MODELS_POOL_ADD_FIELD_ATTR, model: 'model', mode: 'edit' },
  ] as const;
  const setup = (host: FakeElement, source: typeof sources[number]) => {
    if (source.mode === 'add' || source.mode === 'edit' || source.mode === 'row') {
      for (const [field, value] of Object.entries({
        id: 'new-source', model: 'unsaved-pool-model', 'api-key': 'draft-fixture-key',
        'base-url': 'https://new.example.test/v1',
      })) typeByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field, value);
      if (source.mode === 'edit') clickByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
    }
  };
  const expectNoAnswer = (host: FakeElement, key: string) => {
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, key)).toBeNull();
    expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, `${key}:test`)).toBeNull();
  };
  const outcomes = ['success', 'rejected', 'rpc-error'] as const;
  const answer = (outcome: typeof outcomes[number]): ServerLlmProbeResult => outcome === 'rejected'
    ? { ok: false, diagnosis: 'auth', detail: 'Old key rejected.', elapsed_ms: 120 } : probeOk;

  for (const source of sources) {
    describe(`${source.key} ${source.mode}`, () => {
      it.each(outcomes)('clears a completed %s on an unchanged redacted read and preserves the draft', async (outcome) => {
        const probe = vi.fn<AiModelsProbeSourceCaller>().mockImplementationOnce(async () => {
          if (outcome === 'rpc-error') throw new Error('Old transport error.');
          return answer(outcome);
        }).mockResolvedValue(probeOk);
        const { host, mount, reads, resolveRead, opts } = fixture(probe);
        await mount.whenLoaded();
        setup(host, source);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key);
        await flush();
        expect(findByAttrValue(host, outcome === 'rpc-error' ? AI_MODELS_FORM_ERROR_ATTR : AI_MODELS_SLOT_TEST_RESULT_ATTR,
          outcome === 'rpc-error' ? `${source.key}:test` : source.key)).not.toBeNull();
        const draftValue = findByAttrValue(host, source.attr, source.model)!.value;
        const pending = mount.refresh();
        expectNoAnswer(host, source.key);
        expect(reads).toHaveLength(1);
        const test = findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key)!;
        expect(test.disabled).toBe(false);
        expect(test.getAttribute('aria-disabled')).toBe('true');
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key);
        expect(probe).toHaveBeenCalledTimes(1);
        expect(findByAttrValue(host, source.attr, source.model)!.value).toBe(draftValue);
        resolveRead();
        await pending;
        expectNoAnswer(host, source.key);
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key)!.getAttribute('aria-disabled')).toBeNull();
        expect(findByAttrValue(host, source.attr, source.model)!.value).toBe(draftValue);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key);
        await flush();
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, source.key)).not.toBeNull();
        expect(probe).toHaveBeenCalledTimes(2);
        expect(opts.runSetLLMSlot).not.toHaveBeenCalled();
        expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
        mount.dispose();
      });

      it.each(outcomes)('discards a pending %s without releasing the actual probe before it settles', async (outcome) => {
        const held = deferred<ServerLlmProbeResult>();
        const probe = vi.fn<AiModelsProbeSourceCaller>().mockReturnValueOnce(held.promise).mockResolvedValue(probeOk);
        const { host, mount, resolveRead, setSaved } = fixture(probe);
        await mount.whenLoaded();
        setup(host, source);
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key);
        const pending = mount.refresh();
        setSaved({ ...config(), slot_2: { provider: 'openai', model: 'external-model', has_key: true } });
        resolveRead();
        await pending;
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key)!.getAttribute('aria-busy')).toBe('true');
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_2');
        expect(probe).toHaveBeenCalledTimes(1);
        if (outcome === 'rpc-error') held.reject(new Error('Old transport error.'));
        else held.resolve(answer(outcome));
        await flush();
        expectNoAnswer(host, source.key);
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key)!.getAttribute('aria-disabled')).toBeNull();
        clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, source.key);
        await flush();
        expect(probe).toHaveBeenCalledTimes(2);
        expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, source.key)).not.toBeNull();
        mount.dispose();
      });
    });
  }

  it('keeps probes blocked after the provider reply until the saved-config read settles, including a failed read', async () => {
    const held = deferred<ServerLlmProbeResult>();
    const probe = vi.fn<AiModelsProbeSourceCaller>().mockReturnValueOnce(held.promise).mockResolvedValue(probeOk);
    const { host, mount, reads, resolveRead } = fixture(probe);
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    const pending = mount.refresh();
    held.resolve(probeOk);
    await flush();
    expectNoAnswer(host, 'slot_1');
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1')!.getAttribute('aria-disabled')).toBe('true');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    expect(probe).toHaveBeenCalledTimes(1);
    reads[0]!.reject(new Error('Read unavailable.'));
    await pending;
    expect(mount.getState().state).toBe('error');
    expectNoAnswer(host, 'slot_1');
    const retryRead = mount.refresh();
    resolveRead();
    await retryRead;
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();
    expect(probe).toHaveBeenCalledTimes(2);
    mount.dispose();
  });

  it.each(['success', 'error'])('ignores an older %s after a newer read succeeds', async (outcome) => {
    const { host, mount, reads, setSaved, resolveRead } = fixture();
    await mount.whenLoaded();
    const older = mount.refresh();
    const newer = mount.refresh();
    setSaved({ ...config(), slot_1: { provider: 'openai', model: 'newest-model', has_key: true } });
    resolveRead(1);
    await newer;
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    await flush();
    if (outcome === 'error') reads[0]!.reject(new Error('Older read unavailable.'));
    else reads[0]!.resolve(snapshot(config()));
    await older;
    expect(mount.getState().state).toBe('ready');
    expect(mount.getState().loadErrors).toEqual([]);
    expect(mount.getState().llmConfig?.slot_1).toMatchObject({ model: 'newest-model' });
    expect(findByAttrValue(host, AI_MODELS_SLOT_TEST_RESULT_ATTR, 'slot_1')).not.toBeNull();
    mount.dispose();
  });

  it('does not let an older successful read hide the latest read failure', async () => {
    const { mount, reads } = fixture();
    await mount.whenLoaded();
    const older = mount.refresh();
    const newer = mount.refresh();
    reads[1]!.reject(new Error('Latest read unavailable.'));
    await newer;
    reads[0]!.resolve(snapshot({ ...config(), slot_1: { provider: 'openai', model: 'obsolete', has_key: true } }));
    await older;
    expect(mount.getState().state).toBe('error');
    expect(mount.getState().loadErrors).toEqual(['LLM config: Latest read unavailable.']);
    expect(mount.getState().llmConfig?.slot_1).toMatchObject({ model: 'local-model' });
    mount.dispose();
  });

  it('keeps the newest read pending when an older read finishes first', async () => {
    const probe = vi.fn(async () => probeOk);
    const { host, mount, resolveRead } = fixture(probe);
    await mount.whenLoaded();
    const older = mount.refresh();
    const newer = mount.refresh();
    resolveRead(0);
    await older;
    expect(mount.getState().state).toBe('loading');
    clickByAttrValue(host, AI_MODELS_SLOT_TEST_ATTR, 'slot_1');
    expect(probe).not.toHaveBeenCalled();
    resolveRead(1);
    await newer;
    expect(mount.getState().state).toBe('ready');
    mount.dispose();
  });

  for (const source of ['slot_1', 'embeddings_slot', 'transcription_slot', 'pool:groq'] as const) {
    it(`does not overwrite a confirmed ${source} save with a read begun before it`, async () => {
      const { mount, resolveRead } = fixture(undefined, {
        runSetTranscriptionSlot: vi.fn(async () => ({ ok: true as const })),
      });
      await mount.whenLoaded();
      const pending = mount.refresh();
      const patch = { provider: 'openai', model: 'confirmed-model', api_key: 'fixture-key' };
      if (source === 'slot_1') await mount.saveByokSlot(source, patch);
      else if (source === 'embeddings_slot') await mount.saveEmbeddingsSlot(patch);
      else if (source === 'transcription_slot') await mount.saveTranscriptionSlot(patch);
      else await mount.saveFreePoolEntry('groq', patch);
      resolveRead();
      await pending;
      if (source === 'pool:groq') expect(mount.getState().llmConfig?.free_pool).toEqual([
        expect.objectContaining({ id: 'groq', model: 'confirmed-model', has_key: true }),
      ]);
      else expect(mount.getState().llmConfig?.[source]).toMatchObject({ model: 'confirmed-model', has_key: true });
      mount.dispose();
    });
  }

  it('ignores a config-read failure superseded by a confirmed save', async () => {
    const { mount, reads } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    await mount.saveByokSlot('slot_1', { provider: 'openai', model: 'confirmed-model', api_key: 'fixture-key' });
    reads[0]!.reject(new Error('Superseded read unavailable.'));
    await pending;
    expect(mount.getState().state).toBe('ready');
    expect(mount.getState().loadErrors).toEqual([]);
    expect(mount.getState().llmConfig?.slot_1).toMatchObject({ model: 'confirmed-model' });
    mount.dispose();
  });

  it('ignores an obsolete sibling read while the latest refresh is ready', async () => {
    const olderPrompt = deferred<{ prompts: ServerLlmPrompt[] }>();
    const readPrompts = vi.fn().mockResolvedValueOnce({ prompts: llmPrompts() })
      .mockReturnValueOnce(olderPrompt.promise).mockResolvedValue({ prompts: llmPrompts() });
    const { mount, resolveRead } = fixture(undefined, { runGetLlmPrompts: readPrompts });
    await mount.whenLoaded();
    const older = mount.refresh();
    const newer = mount.refresh();
    resolveRead(1);
    await newer;
    olderPrompt.reject(new Error('Obsolete prompts unavailable.'));
    resolveRead(0);
    await older;
    expect(mount.getState().state).toBe('ready');
    expect(mount.getState().loadErrors).toEqual([]);
    mount.dispose();
  });

  it('ignores late readers after disposal', async () => {
    const { mount, resolveRead, setSaved } = fixture();
    await mount.whenLoaded();
    const before = mount.getState().llmConfig;
    const pending = mount.refresh();
    mount.dispose();
    setSaved({ ...config(), slot_1: { provider: 'openai', model: 'after-disposal', has_key: true } });
    resolveRead();
    await pending;
    expect(mount.getState().llmConfig).toEqual(before);
  });
});

describe('AI settings refresh and confirmed changes', () => {
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const preference = (changed: boolean, updatedAt?: number) => ({
    source_id: changed ? 'free_pool' as const : 'slot_1' as const,
    updated_at: updatedAt ?? (changed ? 3 : 1),
  });
  const toggle = (changed: boolean) => ({ enabled: !changed });
  const queuedRead = <T>(initial: T) => {
    const reads: ReturnType<typeof deferred<T>>[] = [];
    const caller = vi.fn().mockResolvedValueOnce(initial).mockImplementation(() => {
      const next = deferred<T>();
      reads.push(next);
      return next.promise;
    });
    return { caller, reads };
  };
  const controls = [
    { key: 'model', attr: AI_MODELS_MODEL_PREF_BUTTON_ATTR, errorPrefix: 'model preference:' },
    { key: 'brief', attr: AI_MODELS_ROLLING_BRIEF_ATTR, errorPrefix: 'chat behaviour:' },
    { key: 'offers', attr: AI_MODELS_INSTALL_OFFERS_ATTR, errorPrefix: null },
  ] as const;
  type ControlKey = typeof controls[number]['key'];
  const fixture = (overrides: Partial<Parameters<typeof mountAiModelsPage>[0]> = {}) => {
    const model = queuedRead(preference(false));
    const brief = queuedRead(toggle(false));
    const offers = queuedRead(toggle(false));
    const writes = {
      model: deferred<ReturnType<typeof preference>>(),
      brief: deferred<ReturnType<typeof toggle>>(),
      offers: deferred<ReturnType<typeof toggle>>(),
    };
    const setters = {
      model: vi.fn(() => writes.model.promise),
      brief: vi.fn(() => writes.brief.promise),
      offers: vi.fn(() => writes.offers.promise),
    };
    const mounted = mountFixture({
      runGetDefaultModelPref: model.caller,
      runSetDefaultModelPref: setters.model,
      runGetRollingBrief: brief.caller,
      runSetRollingBrief: setters.brief,
      runGetInstallOffers: offers.caller,
      runSetInstallOffers: setters.offers,
      ...overrides,
    });
    return {
      ...mounted, setters,
      finishWrite: (key: ControlKey, changed = true, fail = false) => {
        if (fail) writes[key].reject(new Error('Setting write unavailable.'));
        else if (key === 'model') writes.model.resolve(preference(changed));
        else writes[key].resolve(toggle(changed));
      },
      finishReads: (changes: Partial<Record<ControlKey, boolean>> = {}, fail?: ControlKey | readonly ControlKey[], index = 0, modelUpdatedAt?: number) => {
        const failures = new Set(typeof fail === 'string' ? [fail] : fail ?? []);
        if (failures.has('model')) model.reads[index]!.reject(new Error('Setting read unavailable.'));
        else model.reads[index]!.resolve(preference(changes.model ?? false, modelUpdatedAt));
        for (const [key, read] of [['brief', brief], ['offers', offers]] as const) {
          if (failures.has(key)) read.reads[index]!.reject(new Error('Setting read unavailable.'));
          else read.reads[index]!.resolve(toggle(changes[key] ?? false));
        }
      },
    };
  };
  const button = (host: FakeElement, control: typeof controls[number]) => control.key === 'model'
    ? findByAttrValue(host, control.attr, 'free_pool')! : findByAttr(host, control.attr)!;
  const press = (host: FakeElement, control: typeof controls[number]) => {
    const value = control.key === 'model' ? 'free_pool' : button(host, control).getAttribute(control.attr)!;
    clickByAttrValue(host, control.attr, value);
  };
  const expectChanged = (host: FakeElement, control: typeof controls[number], changed: boolean) => {
    expect(button(host, control).getAttribute('aria-pressed'))
      .toBe(String(control.key === 'model' ? changed : !changed));
  };

  for (const control of controls) {
    it(`${control.key} ignores a late read success after its write confirms`, async () => {
      const { host, mount, setters, finishWrite, finishReads } = fixture();
      await mount.whenLoaded();
      const pending = mount.refresh();
      press(host, control);
      finishWrite(control.key);
      await flush();
      expectChanged(host, control, true);
      finishReads();
      await pending;
      expectChanged(host, control, true);
      expect(mount.getState().state).toBe('ready');
      expect(setters[control.key]).toHaveBeenCalledTimes(1);
      mount.dispose();
    });

    it(`${control.key} ignores a late read failure after its write confirms`, async () => {
      const { host, mount, finishWrite, finishReads } = fixture();
      await mount.whenLoaded();
      const pending = mount.refresh();
      press(host, control);
      finishWrite(control.key);
      await flush();
      finishReads({}, control.key);
      await pending;
      expectChanged(host, control, true);
      expect(mount.getState().state).toBe('ready');
      expect(mount.getState().loadErrors).toEqual([]);
      mount.dispose();
    });

    it(`${control.key} keeps the confirmed server value when the requested change was coerced`, async () => {
      const { host, mount, finishWrite, finishReads } = fixture();
      await mount.whenLoaded();
      const pending = mount.refresh();
      press(host, control);
      finishWrite(control.key, false);
      await flush();
      expectChanged(host, control, false);
      finishReads({ [control.key]: true });
      await pending;
      expectChanged(host, control, false);
      mount.dispose();
    });

    it(`${control.key} accepts a read begun after the write confirmed`, async () => {
      const { host, mount, finishWrite, finishReads } = fixture();
      await mount.whenLoaded();
      press(host, control);
      finishWrite(control.key);
      await flush();
      expectChanged(host, control, true);
      const pending = mount.refresh();
      finishReads({}, undefined, 0, 4);
      await pending;
      expectChanged(host, control, false);
      expect(mount.getState().state).toBe('ready');
      mount.dispose();
    });

    it(`${control.key} does not supersede a read when the write fails`, async () => {
      const { host, mount, finishWrite, finishReads } = fixture();
      await mount.whenLoaded();
      const pending = mount.refresh();
      press(host, control);
      finishWrite(control.key, true, true);
      await flush();
      expectChanged(host, control, false);
      finishReads({ [control.key]: true });
      await pending;
      expectChanged(host, control, true);
      expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)?.textContent).toBe('Setting write unavailable.');
      mount.dispose();
    });

    it(`${control.key} accepts a read while its write is still pending`, async () => {
      const { host, mount, finishWrite, finishReads } = fixture();
      await mount.whenLoaded();
      const pending = mount.refresh();
      press(host, control);
      finishReads({ [control.key]: true });
      await pending;
      expectChanged(host, control, true);
      expect(button(host, control).getAttribute('aria-busy')).toBe('true');
      finishWrite(control.key, true, true);
      await flush();
      expectChanged(host, control, true);
      expect(button(host, control).getAttribute('aria-busy')).toBeNull();
      expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)?.textContent).toBe('Setting write unavailable.');
      mount.dispose();
    });

    if (control.errorPrefix !== null) {
      it(`${control.key} clears an already displayed read error when a later write confirms`, async () => {
        const { host, mount, finishWrite, finishReads } = fixture();
        await mount.whenLoaded();
        const pending = mount.refresh();
        finishReads({}, control.key);
        await pending;
        expect(mount.getState().state).toBe('error');
        press(host, control);
        finishWrite(control.key);
        await flush();
        expectChanged(host, control, true);
        expect(mount.getState().loadErrors).toEqual([]);
        expect(mount.getState().state).toBe('ready');
        mount.dispose();
      });
    }
  }

  it('a confirmed default change preserves independent switch reads and unrelated errors', async () => {
    const readSchema = vi.fn().mockResolvedValueOnce({ schema: schema(5000) })
      .mockRejectedValue(new Error('Schema unavailable.'));
    const { host, mount, finishWrite, finishReads } = fixture({ runGetConfigSchema: readSchema });
    await mount.whenLoaded();
    const pending = mount.refresh();
    press(host, controls[0]);
    finishWrite('model');
    await flush();
    finishReads({ brief: true, offers: true });
    await pending;
    for (const control of controls) expectChanged(host, control, true);
    expect(mount.getState().loadErrors).toEqual(['config schema: Schema unavailable.']);
    expect(mount.getState().state).toBe('error');
    mount.dispose();
  });

  it.each(['success', 'failure'])('a model-preference broadcast supersedes an older read %s', async (outcome) => {
    const { host, mount, subscriptions, setters, finishReads } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    subscriptions.get('chat.default_model_pref_changed')![0]!({
      kind: 'chat.default_model_pref_changed', source_id: 'free_pool', updated_at: 7,
    });
    expectChanged(host, controls[0], true);
    finishReads({}, outcome === 'failure' ? 'model' : undefined);
    await pending;
    expectChanged(host, controls[0], true);
    expect(mount.getState().loadErrors).toEqual([]);
    expect(mount.getState().state).toBe('ready');
    expect(setters.model).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('a model-preference broadcast clears its earlier read error without hiding a different read failure', async () => {
    const { host, mount, subscriptions, finishReads } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    finishReads({}, ['model', 'brief']);
    await pending;
    expect(mount.getState().state).toBe('error');
    subscriptions.get('chat.default_model_pref_changed')![0]!({
      kind: 'chat.default_model_pref_changed', source_id: 'free_pool', updated_at: 7,
    });
    expectChanged(host, controls[0], true);
    expect(mount.getState().loadErrors).toEqual(['chat behaviour: Setting read unavailable.']);
    expect(mount.getState().state).toBe('error');
    mount.dispose();
  });

  it('a model-preference broadcast resolves a failed preference read', async () => {
    const { host, mount, subscriptions, finishReads } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    finishReads({}, 'model');
    await pending;
    subscriptions.get('chat.default_model_pref_changed')![0]!({
      kind: 'chat.default_model_pref_changed', source_id: 'free_pool', updated_at: 7,
    });
    expectChanged(host, controls[0], true);
    expect(mount.getState().loadErrors).toEqual([]);
    expect(mount.getState().state).toBe('ready');
    mount.dispose();
  });

  it('clears a preference read error while a sibling read still keeps the refresh pending', async () => {
    const heldSchema = deferred<{ schema: ServerConfigField[] }>();
    const readSchema = vi.fn().mockResolvedValueOnce({ schema: schema(5000) }).mockReturnValue(heldSchema.promise);
    const { host, mount, finishWrite, finishReads } = fixture({ runGetConfigSchema: readSchema });
    await mount.whenLoaded();
    const pending = mount.refresh();
    finishReads({}, 'model');
    await flush();
    expect(mount.getState().loadErrors).toEqual(['model preference: Setting read unavailable.']);
    press(host, controls[0]);
    finishWrite('model');
    await flush();
    expect(mount.getState().loadErrors).toEqual([]);
    expect(mount.getState().state).toBe('loading');
    heldSchema.resolve({ schema: schema(5000) });
    await pending;
    expectChanged(host, controls[0], true);
    expect(mount.getState().state).toBe('ready');
    mount.dispose();
  });
});

describe('Default model ordering', () => {
  type Preference = { source_id: 'slot_1' | 'slot_2' | 'free_pool' | null; updated_at: number };
  type SavedPreference = { source_id: NonNullable<Preference['source_id']>; updated_at: number };
  const pref = <S extends Preference['source_id']>(source_id: S, updated_at: number) => ({ source_id, updated_at });
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const configured = () => ({
    ...llmConfig(), slot_2: { provider: 'anthropic', model: 'thinking-model', has_key: true },
  });
  const fixture = (overrides: Partial<Parameters<typeof mountAiModelsPage>[0]> = {}) => {
    const reads: ReturnType<typeof deferred<Preference>>[] = [];
    const writes: ReturnType<typeof deferred<SavedPreference>>[] = [];
    const mounted = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({ config: configured() })),
      runGetDefaultModelPref: vi.fn().mockResolvedValueOnce(pref('slot_1', 10)).mockImplementation(() => {
        const next = deferred<Preference>(); reads.push(next); return next.promise;
      }),
      runSetDefaultModelPref: vi.fn(() => {
        const next = deferred<SavedPreference>(); writes.push(next); return next.promise;
      }),
      ...overrides,
    });
    return {
      ...mounted, reads, writes,
      broadcast: (source_id: string | null, updated_at: number) => mounted.subscriptions
        .get('chat.default_model_pref_changed')![0]!({ kind: 'chat.default_model_pref_changed', source_id, updated_at }),
    };
  };
  const expectPreference = (mount: ReturnType<typeof mountFixture>['mount'], source: Preference['source_id'], stamp: number) => {
    expect(mount.getState().modelPreference).toMatchObject({ kind: 'resolved', source_id: source, updated_at: stamp });
  };
  const choose = (host: FakeElement, source: string) => clickByAttrValue(host, AI_MODELS_MODEL_PREF_BUTTON_ATTR, source);

  it('ignores older broadcasts and retains the latest preference through a later refresh', async () => {
    const { mount, broadcast, reads } = fixture();
    await mount.whenLoaded();
    broadcast('slot_2', 20);
    broadcast('slot_1', 15);
    expectPreference(mount, 'slot_2', 20);
    const pending = mount.refresh();
    reads[0]!.resolve(pref('slot_1', 10));
    await pending;
    expectPreference(mount, 'slot_2', 20);
    mount.dispose();
  });

  it.each([
    { replyStamp: 15, expected: 'free_pool' as const, stamp: 20 },
    { replyStamp: 20, expected: 'free_pool' as const, stamp: 20 },
    { replyStamp: 30, expected: 'slot_2' as const, stamp: 30 },
  ])('orders a save reply at $replyStamp against an intervening broadcast at 20', async ({ replyStamp, expected, stamp }) => {
    const { host, mount, writes, broadcast, opts } = fixture();
    await mount.whenLoaded();
    choose(host, 'slot_2');
    expect(findByAttrValue(host, AI_MODELS_MODEL_PREF_BUTTON_ATTR, 'slot_2')!.getAttribute('aria-busy')).toBe('true');
    broadcast('free_pool', 20);
    writes[0]!.resolve(pref('slot_2', replyStamp));
    await flush();
    expectPreference(mount, expected, stamp);
    expect(findByAttrValue(host, AI_MODELS_MODEL_PREF_BUTTON_ATTR, 'slot_2')!.getAttribute('aria-busy')).toBeNull();
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
    expect(opts.runSetDefaultModelPref).toHaveBeenCalledTimes(1);
    mount.dispose();
  });

  it('allows a new explicit save in the same millisecond after an obsolete reply settles', async () => {
    const { host, mount, writes, broadcast } = fixture();
    await mount.whenLoaded();
    choose(host, 'slot_2');
    broadcast('free_pool', 20);
    writes[0]!.resolve(pref('slot_2', 20));
    await flush();
    expectPreference(mount, 'free_pool', 20);
    choose(host, 'slot_1');
    writes[1]!.resolve(pref('slot_1', 20));
    await flush();
    expectPreference(mount, 'slot_1', 20);
    mount.dispose();
  });

  it('a duplicate acknowledgement leaves a read begun after its broadcast valid', async () => {
    const { host, mount, writes, reads, broadcast } = fixture();
    await mount.whenLoaded();
    choose(host, 'slot_2');
    broadcast('slot_2', 20);
    const pending = mount.refresh();
    writes[0]!.resolve(pref('slot_2', 20));
    await flush();
    expect(findByAttrValue(host, AI_MODELS_MODEL_PREF_BUTTON_ATTR, 'slot_2')!.getAttribute('aria-busy')).toBeNull();
    reads[0]!.resolve(pref('free_pool', 21));
    await pending;
    expectPreference(mount, 'free_pool', 21);
    mount.dispose();
  });

  it('accepts a fresh read within the same millisecond as the latest broadcast', async () => {
    const { mount, reads, broadcast } = fixture();
    await mount.whenLoaded();
    broadcast('free_pool', 20);
    const pending = mount.refresh();
    reads[0]!.resolve(pref('slot_2', 20));
    await pending;
    expectPreference(mount, 'slot_2', 20);
    mount.dispose();
  });

  it('a read started before a save cannot block its same-millisecond confirmation', async () => {
    const { host, mount, reads, writes } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    choose(host, 'slot_2');
    reads[0]!.resolve(pref('slot_1', 10));
    await pending;
    writes[0]!.resolve(pref('slot_2', 10));
    await flush();
    expectPreference(mount, 'slot_2', 10);
    mount.dispose();
  });

  it('a read started after a save outranks its conflicting same-millisecond reply', async () => {
    const { host, mount, reads, writes } = fixture();
    await mount.whenLoaded();
    choose(host, 'slot_2');
    const pending = mount.refresh();
    reads[0]!.resolve(pref('free_pool', 20));
    await pending;
    writes[0]!.resolve(pref('slot_2', 20));
    await flush();
    expectPreference(mount, 'free_pool', 20);
    mount.dispose();
  });

  it('an ignored broadcast does not invalidate a newer pending read', async () => {
    const { mount, reads, broadcast } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    broadcast('slot_2', 5);
    reads[0]!.resolve(pref('free_pool', 20));
    await pending;
    expectPreference(mount, 'free_pool', 20);
    mount.dispose();
  });

  it.each([20, 30])('a read issued after a save still applies at timestamp %s when its reply arrives last', async (stamp) => {
    const { host, mount, reads, writes } = fixture();
    await mount.whenLoaded();
    choose(host, 'slot_2');
    const pending = mount.refresh();
    writes[0]!.resolve(pref('slot_2', 20));
    await flush();
    expectPreference(mount, 'slot_2', 20);
    reads[0]!.resolve(pref('free_pool', stamp));
    await pending;
    expectPreference(mount, 'free_pool', stamp);
    mount.dispose();
  });

  it.each(['read-first', 'save-first'])('a newer read failure survives an earlier save acknowledgement (%s)', async (arrival) => {
    const { host, mount, reads, writes } = fixture();
    await mount.whenLoaded();
    choose(host, 'slot_2');
    const pending = mount.refresh();
    if (arrival === 'save-first') {
      writes[0]!.resolve(pref('slot_2', 20));
      await flush();
    }
    reads[0]!.reject(new Error('Preference offline.'));
    await pending;
    if (arrival === 'read-first') {
      writes[0]!.resolve(pref('slot_2', 20));
      await flush();
    }
    expectPreference(mount, 'slot_2', 20);
    expect(mount.getState().loadErrors).toEqual(['model preference: Preference offline.']);
    expect(mount.getState().state).toBe('error');
    choose(host, 'slot_1');
    writes[1]!.resolve(pref('slot_1', 21));
    await flush();
    expectPreference(mount, 'slot_1', 21);
    expect(mount.getState().loadErrors).toEqual([]);
    expect(mount.getState().state).toBe('ready');
    mount.dispose();
  });

  it('an older broadcast cannot clear a current read error', async () => {
    const { mount, reads, broadcast } = fixture();
    await mount.whenLoaded();
    broadcast('free_pool', 20);
    const pending = mount.refresh();
    reads[0]!.reject(new Error('Preference offline.'));
    await pending;
    broadcast('slot_1', 15);
    expectPreference(mount, 'free_pool', 20);
    expect(mount.getState().state).toBe('error');
    expect(mount.getState().loadErrors).toEqual(['model preference: Preference offline.']);
    broadcast('slot_2', 21);
    expectPreference(mount, 'slot_2', 21);
    expect(mount.getState().loadErrors).toEqual([]);
    expect(mount.getState().state).toBe('ready');
    mount.dispose();
  });

  it.each([NaN, Infinity, -1])('an invalid broadcast timestamp (%s) cannot poison or invalidate a pending read', async (stamp) => {
    const { mount, reads, broadcast } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    broadcast('slot_2', stamp);
    expectPreference(mount, 'slot_1', 10);
    reads[0]!.resolve(pref('free_pool', 20));
    await pending;
    expectPreference(mount, 'free_pool', 20);
    mount.dispose();
  });

  it.each([NaN, Infinity, -1])('reports an invalid save timestamp (%s) without losing the last known preference', async (stamp) => {
    const { host, mount, writes, reads } = fixture();
    await mount.whenLoaded();
    choose(host, 'slot_2');
    writes[0]!.resolve(pref('slot_2', stamp));
    await flush();
    expectPreference(mount, 'slot_1', 10);
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)?.textContent).toBe('Invalid model preference timestamp.');
    const pending = mount.refresh();
    reads[0]!.resolve(pref('free_pool', 20));
    await pending;
    expectPreference(mount, 'free_pool', 20);
    mount.dispose();
  });

  it.each([NaN, Infinity, -1])('reports an invalid read timestamp (%s) and accepts a valid retry', async (stamp) => {
    const { mount, reads } = fixture();
    await mount.whenLoaded();
    const pending = mount.refresh();
    reads[0]!.resolve(pref('slot_2', stamp));
    await pending;
    expectPreference(mount, 'slot_1', 10);
    expect(mount.getState().loadErrors).toEqual(['model preference: Invalid model preference timestamp.']);
    expect(mount.getState().state).toBe('error');
    const retry = mount.refresh();
    reads[1]!.resolve(pref('free_pool', 20));
    await retry;
    expectPreference(mount, 'free_pool', 20);
    expect(mount.getState().state).toBe('ready');
    mount.dispose();
  });

  it('retains a broadcast received before config loads when a later read has an older timestamp', async () => {
    const heldPref = deferred<Preference>();
    const heldConfig = deferred<{ config: ReturnType<typeof configured> }>();
    const { mount, broadcast } = fixture({
      runGetDefaultModelPref: vi.fn(() => heldPref.promise),
      runGetLLMConfig: vi.fn(() => heldConfig.promise),
    });
    broadcast('slot_2', 20);
    const later = mount.refresh();
    heldPref.resolve(pref('slot_1', 10));
    await flush();
    heldConfig.resolve({ config: configured() });
    await later;
    expectPreference(mount, 'slot_2', 20);
    mount.dispose();
  });

  it('accepts the initial unset preference at timestamp zero', async () => {
    const { mount } = fixture({ runGetDefaultModelPref: vi.fn(async () => pref(null, 0)) });
    await mount.whenLoaded();
    expectPreference(mount, null, 0);
    mount.dispose();
  });
});

/** D-323 — the chat behaviour section's switches. These mount the page with
 *  the rolling-brief and install-offers callers supplied by the real route. */
describe('chat behaviour switches — the rolling brief and install offers', () => {
  it('shows both switches once their reads land, offers on by default', async () => {
    const { host, mount } = mountFixture({
      runGetRollingBrief: vi.fn(async () => ({ enabled: true })),
      runGetInstallOffers: vi.fn(async () => ({ enabled: true })),
    });
    await mount.whenLoaded();
    expect(findByAttrValue(host, AI_MODELS_ROLLING_BRIEF_ATTR, 'on')).not.toBeNull();
    expect(findByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, 'on')?.textContent).toBe('Stop suggesting packs');
  });

  it('says the switch also holds the hints to connect mail, a calendar or files (D-405 slice 2)', async () => {
    const runSetInstallOffers = vi.fn(async (args: { enabled: boolean }) => ({ enabled: args.enabled }));
    const { host, mount } = mountFixture({
      runGetRollingBrief: vi.fn(async () => ({ enabled: true })),
      runGetInstallOffers: vi.fn(async () => ({ enabled: true })),
      runSetInstallOffers,
    });
    await mount.whenLoaded();
    const parentOf = (root: FakeElement, target: FakeElement): FakeElement | null => {
      for (const child of root.children) {
        if (child === target) return root;
        const found = parentOf(child, target);
        if (found !== null) return found;
      }
      return null;
    };
    const words = (state: 'on' | 'off'): string => {
      const button = findByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, state)!;
      return parentOf(host, button)!.children.map((child) => child.textContent).join('');
    };
    expect(words('on')).toContain('When you ask about mail, a calendar or files with none connected, it says where to connect one.');
    clickByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, 'on');
    await vi.waitFor(() => expect(findByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, 'off')).not.toBeNull());
    expect(words('off')).toContain('Chat does not suggest packs from the marketplace, or where to connect mail, a calendar or files.');
  });

  it('turns offers off through the server, and shows what the server answered', async () => {
    const runSetInstallOffers = vi.fn(async (args: { enabled: boolean }) => ({ enabled: args.enabled }));
    const { host, mount } = mountFixture({
      runGetRollingBrief: vi.fn(async () => ({ enabled: true })),
      runGetInstallOffers: vi.fn(async () => ({ enabled: true })),
      runSetInstallOffers,
    });
    await mount.whenLoaded();
    clickByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, 'on');
    await vi.waitFor(() => expect(findByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, 'off')).not.toBeNull());
    expect(runSetInstallOffers).toHaveBeenCalledWith({ enabled: false });
    expect(findByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, 'off')?.textContent).toBe('Suggest packs');
  });

  it('shows no offers switch, and no error, for a server from before D-323', async () => {
    const { host, mount } = mountFixture({
      runGetRollingBrief: vi.fn(async () => ({ enabled: true })),
      runGetInstallOffers: vi.fn(async () => { throw new Error('unknown method chat.install_offers.get'); }),
    });
    await mount.whenLoaded();
    expect(findByAttr(host, AI_MODELS_INSTALL_OFFERS_ATTR)).toBeNull();
    expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)).toBeNull();
  });

  it('shows the offers switch even while the rolling brief has no answer', async () => {
    const { host, mount } = mountFixture({ runGetInstallOffers: vi.fn(async () => ({ enabled: false })) });
    await mount.whenLoaded();
    expect(findByAttrValue(host, AI_MODELS_INSTALL_OFFERS_ATTR, 'off')).not.toBeNull();
  });
});

describe('AI / Models pending settings navigation', () => {
  const hold = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };

  const startTranscriptionSave = async () => {
    const writes = [hold<{ ok: true }>(), hold<{ ok: true }>(), hold<{ ok: true }>()];
    const setters = writes.map((write) => vi.fn(() => write.promise));
    const fixture = mountFixture({
      runGetLLMConfig: vi.fn(async () => ({ config: {
        ...llmConfig(),
        transcription_slot: { provider: 'openai', model: 'whisper-saved', has_key: true },
        transcription_language: 'en',
      } })),
      runSetTranscriptionSlot: setters[0]!,
      runSetTranscriptionLanguage: setters[1]!,
      runSetTranscriptionDailyRequests: setters[2]!,
    });
    await fixture.mount.whenLoaded();
    expect(fixture.mount.hasInFlightWork()).toBe(false);
    typeByAttrValue(fixture.host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'model', 'whisper-draft');
    typeByAttrValue(fixture.host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'language', ' fr ');
    typeByAttrValue(fixture.host, AI_MODELS_TRANSCRIPTION_FIELD_ATTR, 'daily-requests', '12');
    clickByAttrValue(fixture.host, AI_MODELS_SLOT_SAVE_ATTR, 'transcription_slot');
    return { ...fixture, writes, setters };
  };

  it('keeps Transcription navigation protected through slot, language, and limit writes', async () => {
    const { mount, writes, setters } = await startTranscriptionSave();
    for (const [index, write] of writes.entries()) {
      expect(setters[index]).toHaveBeenCalledTimes(1);
      expect(mount.hasInFlightWork()).toBe(true);
      write.resolve({ ok: true });
      await flush();
      expect(mount.hasInFlightWork()).toBe(index < writes.length - 1);
    }
    expect(setters[1]).toHaveBeenCalledWith({ language: 'fr' });
    expect(setters[2]).toHaveBeenCalledWith({ limit: 12 });
    expect(mount.getState().llmConfig).toMatchObject({
      transcription_slot: { model: 'whisper-draft' },
      transcription_language: 'fr',
      transcription_daily_requests: 12,
    });
    mount.dispose();
  });

  for (const [index, phase] of ['slot', 'language', 'limit'].entries()) {
    it(`releases Transcription navigation after a ${phase} write fails`, async () => {
      const { host, mount, writes, setters } = await startTranscriptionSave();
      for (const write of writes.slice(0, index)) {
        write.resolve({ ok: true });
        await flush();
      }
      expect(setters[index]).toHaveBeenCalledTimes(1);
      expect(mount.hasInFlightWork()).toBe(true);
      writes[index]!.reject(new Error(`${phase} save unavailable`));
      await flush();
      expect(mount.hasInFlightWork()).toBe(false);
      expect(findByAttrValue(host, AI_MODELS_FORM_ERROR_ATTR, 'transcription_slot:save')?.textContent)
        .toBe(`${phase} save unavailable`);
      for (const setter of setters.slice(index + 1)) expect(setter).not.toHaveBeenCalled();
      mount.dispose();
    });
  }

  const switches = [
    { name: 'running note', attr: AI_MODELS_ROLLING_BRIEF_ATTR, setter: 'runSetRollingBrief' },
    { name: 'pack suggestions', attr: AI_MODELS_INSTALL_OFFERS_ATTR, setter: 'runSetInstallOffers' },
  ] as const;
  const readSwitches = {
    runGetRollingBrief: async () => ({ enabled: true }),
    runGetInstallOffers: async () => ({ enabled: true }),
  };

  for (const outcome of ['success', 'failure'] as const) {
    it.each(switches)(`protects $name navigation until its save settles with ${outcome}`, async (chatSwitch) => {
      const write = hold<{ enabled: boolean }>();
      const setter = vi.fn(() => write.promise);
      const { host, mount } = mountFixture({ ...readSwitches, [chatSwitch.setter]: setter });
      await mount.whenLoaded();
      expect(mount.hasInFlightWork()).toBe(false);
      clickByAttrValue(host, chatSwitch.attr, 'on');
      expect(setter).toHaveBeenCalledWith({ enabled: false });
      expect(mount.hasInFlightWork()).toBe(true);
      if (outcome === 'success') write.resolve({ enabled: false });
      else write.reject(new Error('switch save unavailable'));
      await flush();
      expect(mount.hasInFlightWork()).toBe(false);
      expect(findByAttrValue(host, chatSwitch.attr, outcome === 'success' ? 'off' : 'on'))
        .not.toBeNull();
      if (outcome === 'failure') {
        expect(findByAttr(host, AI_MODELS_ACTION_ERROR_ATTR)?.textContent).toBe('switch save unavailable');
      }
      mount.dispose();
    });
  }

  it.each([0, 1])('keeps navigation protected when overlapping switch %i completes first', async (first) => {
    const writes = [hold<{ enabled: boolean }>(), hold<{ enabled: boolean }>()];
    const { host, mount } = mountFixture({
      ...readSwitches,
      runSetRollingBrief: () => writes[0]!.promise,
      runSetInstallOffers: () => writes[1]!.promise,
    });
    await mount.whenLoaded();
    for (const chatSwitch of switches) clickByAttrValue(host, chatSwitch.attr, 'on');
    expect(mount.hasInFlightWork()).toBe(true);
    writes[first]!.resolve({ enabled: false });
    await flush();
    expect(mount.hasInFlightWork()).toBe(true);
    writes[1 - first]!.resolve({ enabled: false });
    await flush();
    expect(mount.hasInFlightWork()).toBe(false);
    mount.dispose();
  });

  it('releases navigation when a pending Transcription page is disposed', async () => {
    const { host, mount, writes } = await startTranscriptionSave();
    expect(mount.hasInFlightWork()).toBe(true);
    mount.dispose();
    expect(mount.hasInFlightWork()).toBe(false);
    for (const write of writes) write.resolve({ ok: true });
    await flush();
    expect(mount.hasInFlightWork()).toBe(false);
    expect(host.children).toHaveLength(0);
  });
});

describe('Free-pool entry write ownership', () => {
  const hold = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  type Options = Parameters<typeof mountAiModelsPage>[0];
  const poolFixture = (enabled = true, failure?: 'edit' | 'toggle') => {
    let rows: Array<Record<string, unknown>> = [
      { ...llmConfig().free_pool[0], base_url: 'https://pool.example.test/v1', enabled },
      { ...llmConfig().free_pool[0], id: 'mistral', base_url: 'https://sibling.example.test/v1' },
    ];
    const edits: ReturnType<typeof hold<{ ok: true }>>[] = [];
    const toggles: ReturnType<typeof hold<{ ok: true; found: true }>>[] = [];
    const removals: ReturnType<typeof hold<{ ok: true; removed: true }>>[] = [];
    const runUpsertFreePoolEntry = vi.fn<NonNullable<Options['runUpsertFreePoolEntry']>>((args) => {
      const write = hold<{ ok: true }>();
      edits.push(write);
      if (failure !== 'edit' || edits.length !== 1) {
        const { api_key: _key, ...entry } = args.entry;
        const saved = { ...entry, has_key: true };
        rows = rows.some((row) => row.id === entry.id)
          ? rows.map((row) => row.id === entry.id ? saved : row)
          : [...rows, saved];
      }
      return write.promise;
    });
    const runSetFreePoolEntryEnabled = vi.fn<NonNullable<Options['runSetFreePoolEntryEnabled']>>((args) => {
      const write = hold<{ ok: true; found: true }>();
      toggles.push(write);
      if (failure !== 'toggle' || toggles.length !== 1) {
        rows = rows.map((row) => row.id === args.id ? { ...row, enabled: args.enabled } : row);
      }
      return write.promise;
    });
    const runRemoveFreePoolEntry = vi.fn<NonNullable<Options['runRemoveFreePoolEntry']>>((args) => {
      const write = hold<{ ok: true; removed: true }>();
      removals.push(write);
      rows = rows.filter((row) => row.id !== args.id);
      return write.promise;
    });
    const fixture = mountFixture({
      runGetLLMConfig: async () => ({ config: { ...llmConfig(), free_pool: structuredClone(rows) }, supports: { pool_entry_drafts: true } }),
      runUpsertFreePoolEntry,
      runSetFreePoolEntryEnabled,
      runRemoveFreePoolEntry,
    });
    return { ...fixture, edits, toggles, removals, runUpsertFreePoolEntry, storedRows: () => structuredClone(rows) };
  };
  const openEdit = async (fixture: ReturnType<typeof poolFixture>) => {
    await fixture.mount.whenLoaded();
    clickByAttrValue(fixture.host, AI_MODELS_POOL_EDIT_ATTR, 'groq');
    typeByAttrValue(fixture.host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model', 'edited-model');
  };

  for (const enabled of [true, false]) {
    for (const outcome of ['success', 'failure'] as const) {
      it(`owns an edit before ${enabled ? 'disable' : 'enable'}, releasing it after ${outcome}`, async () => {
        const fixture = poolFixture(enabled, outcome === 'failure' ? 'edit' : undefined);
        const { host, mount, opts, edits, toggles } = fixture;
        await openEdit(fixture);
        clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
        const toggle = findByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq')!;
        expect(toggle.getAttribute('aria-disabled')).toBe('true');
        expect(toggle.getAttribute('aria-busy')).toBeNull();
        expect(toggle.disabled).toBe(false);
        clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
        clickByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
        expect(opts.runSetFreePoolEntryEnabled).not.toHaveBeenCalled();
        expect(findByAttr(host, AI_MODELS_POOL_REMOVE_DIALOG_ATTR)).toBeNull();
        expect(opts.runUpsertFreePoolEntry).toHaveBeenCalledTimes(1);
        if (outcome === 'failure') edits[0]!.reject(new Error('edit unavailable'));
        else edits[0]!.resolve({ ok: true });
        await flush();
        expect(findByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq')?.getAttribute('aria-disabled')).toBeNull();
        clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
        expect(opts.runSetFreePoolEntryEnabled).toHaveBeenCalledWith({ id: 'groq', enabled: !enabled });
        toggles[0]!.resolve({ ok: true, found: true });
        await flush();
        if (outcome === 'failure') {
          expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.value).toBe('edited-model');
          clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
          expect(fixture.runUpsertFreePoolEntry.mock.calls[1]?.[0].entry.enabled).toBe(!enabled);
          edits[1]!.resolve({ ok: true });
          await flush();
        }
        expect(mount.getState().llmConfig?.free_pool).toEqual(fixture.storedRows());
        await mount.refresh();
        expect(mount.getState().llmConfig?.free_pool).toEqual(fixture.storedRows());
        expect(mount.hasInFlightWork()).toBe(false);
        mount.dispose();
      });

      it(`owns ${enabled ? 'disable' : 'enable'} before an edit, preserving its draft after ${outcome}`, async () => {
        const fixture = poolFixture(enabled, outcome === 'failure' ? 'toggle' : undefined);
        const { host, mount, opts, edits, toggles } = fixture;
        await openEdit(fixture);
        clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
        const save = findByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq')!;
        expect(save.getAttribute('aria-disabled')).toBe('true');
        expect(save.getAttribute('aria-busy')).toBeNull();
        expect(save.disabled).toBe(false);
        expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.readOnly).toBe(false);
        typeByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model', 'continued-model');
        clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
        expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
        expect(findByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, 'model')?.value).toBe('continued-model');
        if (outcome === 'failure') toggles[0]!.reject(new Error('toggle unavailable'));
        else toggles[0]!.resolve({ ok: true, found: true });
        await flush();
        expect(findByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq')?.getAttribute('aria-disabled')).toBeNull();
        clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
        expect(opts.runUpsertFreePoolEntry).toHaveBeenCalledTimes(1);
        expect(fixture.runUpsertFreePoolEntry.mock.calls[0]?.[0].entry).toMatchObject({
          id: 'groq', model: 'continued-model', enabled: outcome === 'success' ? !enabled : enabled,
        });
        edits[0]!.resolve({ ok: true });
        await flush();
        expect(mount.getState().llmConfig?.free_pool).toEqual(fixture.storedRows());
        await mount.refresh();
        expect(mount.getState().llmConfig?.free_pool).toEqual(fixture.storedRows());
        expect(mount.hasInFlightWork()).toBe(false);
        mount.dispose();
      });
    }
  }

  it('lets a sibling entry toggle while an edit remains owned through refresh', async () => {
    const fixture = poolFixture();
    const { host, mount, opts, edits, toggles } = fixture;
    await openEdit(fixture);
    clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
    await mount.refresh();
    expect(findByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq')?.getAttribute('aria-disabled')).toBe('true');
    expect(findByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'mistral')?.getAttribute('aria-disabled')).toBeNull();
    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'mistral');
    expect(opts.runSetFreePoolEntryEnabled).toHaveBeenCalledExactlyOnceWith({ id: 'mistral', enabled: false });
    toggles[0]!.resolve({ ok: true, found: true });
    await flush();
    expect(mount.hasInFlightWork()).toBe(true);
    edits[0]!.resolve({ ok: true });
    await flush();
    expect(mount.getState().llmConfig?.free_pool).toEqual(fixture.storedRows());
    expect(mount.hasInFlightWork()).toBe(false);
    mount.dispose();
  });

  it('owns an added entry that appears in a refresh before its save reply', async () => {
    const fixture = poolFixture();
    const { host, mount, opts, edits, toggles } = fixture;
    await mount.whenLoaded();
    for (const [field, value] of [
      ['id', 'new-source'], ['model', 'new-model'], ['api-key', 'pool-fixture-key'],
      ['base-url', 'https://new.example.test/v1'],
    ]) typeByAttrValue(host, AI_MODELS_POOL_ADD_FIELD_ATTR, field!, value!);
    clickByAttrValue(host, AI_MODELS_POOL_ADD_ATTR, '');
    await mount.refresh();
    expect(findByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'new-source')?.getAttribute('aria-disabled')).toBe('true');
    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'new-source');
    expect(opts.runSetFreePoolEntryEnabled).not.toHaveBeenCalled();
    edits[0]!.resolve({ ok: true });
    await flush();
    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'new-source');
    expect(opts.runSetFreePoolEntryEnabled).toHaveBeenCalledExactlyOnceWith({ id: 'new-source', enabled: false });
    toggles[0]!.resolve({ ok: true, found: true });
    await flush();
    expect(mount.getState().llmConfig?.free_pool).toEqual(fixture.storedRows());
    mount.dispose();
  });

  it('keeps an edit and toggle from racing a confirmed removal of their entry', async () => {
    const fixture = poolFixture();
    const { host, mount, opts, removals } = fixture;
    await openEdit(fixture);
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_REMOVE_CONFIRM_ATTR, 'groq');
    expect(findByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq')?.getAttribute('aria-disabled')).toBe('true');
    clickByAttrValue(host, AI_MODELS_POOL_SAVE_ATTR, 'groq');
    clickByAttrValue(host, AI_MODELS_POOL_TOGGLE_ATTR, 'groq');
    expect(opts.runUpsertFreePoolEntry).not.toHaveBeenCalled();
    expect(opts.runSetFreePoolEntryEnabled).not.toHaveBeenCalled();
    removals[0]!.resolve({ ok: true, removed: true });
    await flush();
    expect(findByAttrValue(host, AI_MODELS_POOL_EDIT_ATTR, 'groq')).toBeNull();
    expect(mount.getState().llmConfig?.free_pool).toEqual(fixture.storedRows());
    expect(mount.hasInFlightWork()).toBe(false);
    mount.dispose();
  });
});

