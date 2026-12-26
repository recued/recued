/** D-164 amendment 7 (owner, 2026-11-24: "cache prefix is good to check but it should be global spec, not
 *  browser specific"): the check on the FINAL ADAPTER REQUEST. Each round of a chat turn runs through the
 *  production composition root (`composeChatOrchestrator`: the PII egress wrapper, the per-call wiring,
 *  `executeLLM` and its protocol fallbacks) and the REAL provider adapters, down to the body each one hands
 *  `fetch`. The model is a stub at `fetch`; nothing between the chat and the wire is.
 *
 *  A request must repeat the request before it, byte for byte, through that request's last cache boundary:
 *  within a turn its rolling breakpoint (after its last prior call), across turns the catalog. They are
 *  compared in each provider's own cache order, its instructions and then its user turn, never as raw JSON:
 *  Anthropic serializes `messages` before `system`, Gemini `contents` before `system_instruction`, and
 *  OpenAI puts `response_format` ahead of `messages`. A break is named by where the two requests part: the
 *  instructions, or the packet field that holds the first differing byte.
 *
 *  ⛔ KNOWN_BREAKS lists the breaks the check allows. It may only shrink: a break it does not list fails, and
 *  so does a listed one that no longer happens (fixed: delete it). A change that adds a break fixes it; an
 *  entry is added only for a break that predates the check's reach, with its measured cost. Its two first
 *  entries were fixed the day the check was written (2026-12-19): recall results now follow the history, and
 *  the thinking-off browser guidance followed the user turn instead of joining the instructions. The browser
 *  fields rebuilt each round (recovery, table inputs, source ledger) followed them the same day, once the
 *  composer-level rounds below could fill them; what those rounds still find is listed. The guidance went
 *  back to the instructions the same evening, its break listed again: at the end of the request it changed what
 *  the model did (AR64, bench `0500f931`), which a cache check cannot see.
 *
 *  Not covered: the ChatGPT account adapter; the CSV and file fields, which only real results fill (the
 *  browser ones are composed below from real-shaped calls, without the wiring; `browser_source_ledger`
 *  needs a captured page context and is not filled); PII aliasing of a known contact (no contact store
 *  here). The browser scenarios above reach what a browser call's NAME decides. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatPriorToolCall } from '@recued/contracts';
import { createDefaultRegistry, createQuotaTracker, type AdapterRegistry, type LLMConfig, type LLMMessage } from '@recued/llm';

import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { BROWSER_NEXT_ACTION_GUIDANCE, CHAT_THINKING_OFF_GUIDANCE } from '../chat-output-policy.js';
import { composeChatMainTurnPromptParts } from '../chat-turn-executor.js';
import { composeChatOrchestrator, type ComposeChatOrchestratorDeps } from '../composition/bin/wire-chat-orchestrator.js';
import type { EventBus } from '../events/bus.js';

const PROVIDERS = ['anthropic', 'openai', 'openai-compatible', 'google'] as const;
type Provider = (typeof PROVIDERS)[number];
type Step = { readonly tool: string; readonly args: Record<string, unknown> } | string;
interface Scenario {
  readonly name: string;
  readonly thinking?: 'on' | 'off';
  /** The first request that follows a browser call on a thinking-off route: from it on, the instructions end
   *  with the browser guidance. */
  readonly browser_guidance_from?: number;
  readonly turns: ReadonlyArray<{ readonly message: string; readonly plan: readonly Step[] }>;
}

const SCENARIOS: readonly Scenario[] = [
  { name: 'reads across families', turns: [
    { message: 'Find the invoice from Dana Whitfield and what I noted about it.', plan: [
      { tool: 'mail.search', args: { query: 'invoice Dana Whitfield' } },
      { tool: 'contact.search', args: { query: 'Dana Whitfield' } },
      { tool: 'calendar.search', args: { query: 'invoice review' } },
      { tool: 'memory.search', args: { query: 'invoice' } },
      { tool: 'recall.search', args: { query: 'invoice' } },
      { tool: 'deal.search', args: { query: 'Whitfield' } },
      'Nothing found.'] },
    { message: 'And the one from March?', plan: [
      { tool: 'mail.search', args: { query: 'invoice March' } },
      { tool: 'work.search', args: { query: 'invoice' } },
      { tool: 'document.search', args: { query: 'invoice March' } },
      'Nothing from March either.'] },
  ] },
  { name: 'browser on a thinking-off route', thinking: 'off', browser_guidance_from: 1, turns: [
    { message: 'What does example.com say its price is?', plan: [
      { tool: 'recued-core/act-on-web-page', args: { url: 'https://example.com', goal: 'Read the price' } },
      { tool: 'recued-core/read-web-text', args: { url: 'https://example.com/pricing' } },
      { tool: 'mail.search', args: { query: 'example.com price' } },
      'No price found.'] },
  ] },
  { name: 'browser on a thinking-on route', thinking: 'on', turns: [
    { message: 'What does example.com say its price is?', plan: [
      { tool: 'recued-core/act-on-web-page', args: { url: 'https://example.com', goal: 'Read the price' } },
      { tool: 'recued-core/read-web-text', args: { url: 'https://example.com/pricing' } },
      'No price found.'] },
  ] },
];

/** Breaks the check allows. Each entry: the scenario, `rounds` or `turns`, where the requests part (as
 *  `breakBetween` names it) and why it is allowed. */
const KNOWN_BREAKS: ReadonlyArray<{ readonly scenario: string; readonly between: 'rounds' | 'turns'; readonly where: string; readonly why: string }> = [
  { scenario: 'a page read, then a batch that moves its tab', between: 'rounds', where: 'history: an earlier call changed',
    why: 'Staleness labels (`projectBrowserReadContext`): once a later call acts on a view\'s tab, the call holding the view is '
      + 'relabelled in place (`current_for_controls: false`, `invalidated_by_call`, a note). Retained browser bench requests: the labels '
      + 'alone re-sent 3.0% of the cacheable prompt on the 11-20..11-22 runs, 1.1% on the 12-11 ones. Moving them out of the calls changes '
      + 'what the model reads beside each view: not measured, not decided.' },
  { scenario: 'browser on a thinking-off route', between: 'rounds', where: 'system',
    why: 'chatThinkingOffPrompt appends BROWSER_NEXT_ACTION_GUIDANCE to the instructions once the turn holds a browser call '
      + '(browserActionContext), so the round after the first browser call repeats nothing: the instructions precede the catalog. '
      + 'At the end of the request instead (736460d789, 2026-12-19) the model opened a long list with `table`, which truncates '
      + 'it: deepseek-flash 9 of 10 runs against 1 of 10, qwen3.7-plus AR64 0 of 8 (bench 0500f931). Once per turn, kept.' },
];

const SLOTS: Record<Provider, Record<string, unknown>> = {
  anthropic: { provider: 'anthropic', model: 'claude-test', api_key: 'k' },
  openai: { provider: 'openai', model: 'gpt-test', api_key: 'k' },
  'openai-compatible': { provider: 'openai-compatible', model: 'qwen-test', api_key: 'k', base_url: 'https://llm.example.com/v1' },
  google: { provider: 'google', model: 'gemini-test', api_key: 'k' },
};

const reply = (provider: Provider, text: string): unknown => provider === 'anthropic'
  ? { content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }
  : provider === 'google'
    ? { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }
    : { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };

interface Request { readonly system: string; readonly user: string }
interface Sent extends Request {
  readonly turn: number;
  /** Offsets in `user` where the chat placed a cache boundary (its `content_parts` marks). */
  readonly boundaries: readonly number[];
  /** Blocks the adapter itself marked (`cache_control`; Anthropic only). */
  readonly marked: number;
  /** The chat's own parts were found and join to the body's user text. */
  readonly built: boolean;
}

const blocksOf = (content: unknown): Array<{ text: string; marked: boolean }> => typeof content === 'string'
  ? [{ text: content, marked: false }]
  : (content as Array<Record<string, unknown>>).map((b) => ({ text: String(b.text ?? ''), marked: b.cache_control !== undefined }));

/** A provider's request in the order it caches it: the instructions, then the user turn's blocks. */
const linearize = (provider: Provider, body: Record<string, unknown>): { system: string; blocks: Array<{ text: string; marked: boolean }> } => {
  if (provider === 'anthropic') {
    const user = (body.messages as Array<{ role: string; content: unknown }>).filter((m) => m.role === 'user');
    return { system: typeof body.system === 'string' ? body.system : blocksOf(body.system ?? []).map((b) => b.text).join(''),
      blocks: user.flatMap((m) => blocksOf(m.content)) };
  }
  if (provider === 'google') {
    const instruction = (body.system_instruction ?? body.systemInstruction) as { parts?: Array<{ text?: string }> } | undefined;
    const contents = body.contents as Array<{ role: string; parts: Array<{ text?: string }> }>;
    return { system: (instruction?.parts ?? []).map((p) => p.text ?? '').join(''),
      blocks: contents.filter((c) => c.role === 'user').flatMap((c) => c.parts.map((p) => ({ text: p.text ?? '', marked: false }))) };
  }
  const messages = body.messages as Array<{ role: string; content: unknown }>;
  const instructions = (m: { role: string }): boolean => m.role === 'system' || m.role === 'developer';
  return { system: messages.filter(instructions).map((m) => blocksOf(m.content).map((b) => b.text).join('')).join('\n\n'),
    blocks: messages.filter((m) => !instructions(m)).flatMap((m) => blocksOf(m.content)) };
};

/** Each top-level field of the packet JSON: from its key's opening quote to the byte before the next key. */
const fieldSpans = (json: string): Array<{ key: string; start: number; end: number }> => {
  const spans: Array<{ key: string; start: number; end: number }> = [];
  let depth = 0; let inString = false; let escaped = false;
  for (let i = 0; i < json.length; i += 1) {
    const c = json[i];
    if (inString) {
      if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      if (depth === 1 && (json[i - 1] === '{' || json[i - 1] === ',')) {
        if (spans.length > 0) spans[spans.length - 1]!.end = i - 1;
        spans.push({ key: json.slice(i + 1, json.indexOf('"', i + 1)), start: i, end: json.length - 1 });
      }
      inString = true;
      continue;
    }
    if (c === '{' || c === '[') depth += 1; else if (c === '}' || c === ']') depth -= 1;
  }
  return spans;
};

const fieldAt = (json: string, at: number): string =>
  fieldSpans(json).find((s) => s.start <= at && at <= s.end)?.key ?? '(outside the packet)';

/** Where a packet's rolling cache boundary falls: after its last retained call, where `prior_tool_calls` closes. */
const historyEnd = (json: string): number => {
  const span = fieldSpans(json).find((s) => s.key === 'prior_tool_calls');
  return span === undefined ? -1 : json.lastIndexOf(']', span.end);
};

/** Where `next` stops repeating `prev` through `through` (a cache boundary in `prev.user`); null when it does not. */
const breakBetween = (prev: Request, next: Request, through: number): { where: string; detail: string } | null => {
  if (next.system !== prev.system) {
    let i = 0; while (i < prev.system.length && prev.system[i] === next.system[i]) i += 1;
    return { where: 'system', detail: `the instructions part at ${i} of ${prev.system.length}: now ${JSON.stringify(next.system.slice(i, i + 80))}` };
  }
  const written = prev.user.slice(0, through);
  if (next.user.startsWith(written)) return null;
  let i = 0; while (i < written.length && written[i] === next.user[i]) i += 1;
  const was = fieldAt(prev.user, i); const now = fieldAt(next.user, i);
  return { where: was === 'prior_tool_calls' && now === 'prior_tool_calls' ? 'history: an earlier call changed' : `packet: ${was} → ${now}`,
    detail: `at ${i} of the ${through} written: was ${JSON.stringify(prev.user.slice(i, i + 60))}, now ${JSON.stringify(next.user.slice(i, i + 60))}` };
};

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const runScenario = async (provider: Provider, scenario: Scenario): Promise<Sent[]> => {
  const plans = scenario.turns.map((t) => [...t.plan]);
  const sent: Sent[] = [];
  const built: LLMMessage[][] = [];
  let turn = 0;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const raw = String(init?.body);
    const body = JSON.parse(raw) as Record<string, unknown>;
    let out: unknown = { response: 'ok', events: [], tool_calls: [] };
    if (raw.includes('available_tools')) {
      const { system, blocks } = linearize(provider, body);
      const user = blocks.map((b) => b.text).join('');
      const parts = built.map((messages) => messages.find((m) => m.role === 'user')?.content_parts ?? [])
        .find((p) => p.map((x) => (x.type === 'text' ? x.text : '')).join('') === user);
      const boundaries: number[] = [];
      let at = 0;
      for (const p of parts ?? []) {
        if (p.type !== 'text') continue;
        at += p.text.length;
        if (p.cache_breakpoint === true) boundaries.push(at);
      }
      sent.push({ turn, system, user, boundaries, marked: blocks.filter((b) => b.marked).length, built: parts !== undefined });
      const step = plans[turn]!.shift();
      out = step === undefined ? { response: 'Done.', events: [], tool_calls: [] }
        : typeof step === 'string' ? { response: step, events: [], tool_calls: [] }
          : { response: '', events: [], tool_calls: [step] };
    }
    return new Response(JSON.stringify(reply(provider, JSON.stringify(out))), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;

  const adapters = createDefaultRegistry();
  // Records what each adapter is handed and passes it on unchanged.
  const registry: AdapterRegistry = (key) => {
    const adapter = adapters(key);
    return { ...adapter, complete: (slot, messages, options) => { built.push(structuredClone(messages)); return adapter.complete(slot, messages, options); } };
  };
  const llmConfig = { slot_1: { ...SLOTS[provider], speed: 'fast', supports_json: true,
    ...(scenario.thinking !== undefined ? { thinking: scenario.thinking } : {}) } } as LLMConfig;
  const eventBus = { cursor: vi.fn(() => 0), subscribe: vi.fn(), unsubscribe: vi.fn(),
    emit: vi.fn((event: unknown) => ({ ...(event as Record<string, unknown>), cursor: 1 })),
    replay: vi.fn(() => []), subscriberCount: vi.fn(() => 0) } as unknown as EventBus;
  const db = new Database(':memory:');
  try {
    const bundle = composeChatOrchestrator({ db, keys: undefined, eventBus, auditLog: undefined, serverInstanceId: 'server-test',
      recipeStore: { ids: vi.fn(() => []), get: vi.fn(() => null), getStored: vi.fn(() => null), listStored: vi.fn(() => []) },
      llmConfig, getLlmConfig: () => llmConfig, llmQuota: createQuotaTracker(), llmAdapterRegistry: registry,
      emptyTabProbe: async () => new Set(), pairedInstances: undefined,
      getContactStore: () => undefined, getCollectionRegistry: () => undefined, getEnrichmentStore: () => undefined,
      getConnectionStore: () => undefined, getExecutorConfig: () => undefined, getExecuteDeps: () => undefined, getScheduleDeps: () => undefined,
    } as unknown as ComposeChatOrchestratorDeps);
    bundle.chatStore.createSession({ id: 'sess', now: 1 });
    for (const [index, t] of scenario.turns.entries()) {
      turn = index;
      await bundle.orchestrator.runTurn({ session_id: 'sess', message: t.message, picker_state: { current: 'self' } } as never);
    }
  } finally {
    db.close();
  }
  return sent;
};

describe.each(PROVIDERS)('the request %s is sent, round after round', (provider) => {
  it('repeats each request through its last cache boundary, but for the known breaks', async () => {
    const observed = new Map<string, string>();
    for (const scenario of SCENARIOS) {
      const sent = await runScenario(provider, scenario);
      // Not vacuous: every planned round was sent, each body's user turn is the chat's own parts joined, round 1
      // holds the catalog boundary alone and every later round of a turn adds its rolling one.
      expect(sent.map((s) => s.turn)).toEqual(scenario.turns.flatMap((t, i) => t.plan.map(() => i)));
      expect(sent.every((s) => s.built)).toBe(true);
      expect(sent[0]!.boundaries).toHaveLength(1);
      const catalogEnd = sent[0]!.boundaries[0]!;
      expect(catalogEnd).toBeGreaterThan(10_000);
      for (const [n, s] of sent.entries()) {
        expect(s.boundaries[0]).toBe(catalogEnd);
        if (n > 0 && sent[n - 1]!.turn === s.turn) {
          expect(s.boundaries).toHaveLength(2);
          // The composer-level rounds below place the boundary where the chat does.
          expect(s.boundaries[1]).toBe(historyEnd(s.user));
        }
        expect(s.marked).toBe(provider === 'anthropic' ? s.boundaries.length : 0);
        expect(s.system.includes(CHAT_THINKING_OFF_GUIDANCE)).toBe(scenario.thinking === 'off');
        // A Claude declines a request that asks for its whole working; the others work better with it (chat-output-policy).
        expect(s.system.includes('work the answer out here FIRST')).toBe(scenario.thinking !== 'off' && provider !== 'anthropic');
        // The browser guidance joins the thinking-off instructions from the first request after a browser call,
        // and never the user turn, where it changed what the model did (KNOWN_BREAKS).
        const guided = scenario.browser_guidance_from !== undefined && n >= scenario.browser_guidance_from;
        expect(s.system.includes(BROWSER_NEXT_ACTION_GUIDANCE)).toBe(guided);
        expect(s.user).not.toContain(BROWSER_NEXT_ACTION_GUIDANCE);
      }
      for (const [i, t] of scenario.turns.entries()) {
        const last = sent.filter((s) => s.turn === i).at(-1)!;
        for (const step of t.plan) if (typeof step !== 'string') expect(last.user).toContain(`"${step.tool}"`);
      }
      for (let n = 0; n + 1 < sent.length; n += 1) {
        const prev = sent[n]!; const next = sent[n + 1]!;
        const between = prev.turn === next.turn ? 'rounds' : 'turns';
        const found = breakBetween(prev, next, between === 'rounds' ? prev.boundaries.at(-1)! : catalogEnd);
        if (found) observed.set(`${scenario.name} · ${between} · ${found.where}`, `requests ${n}→${n + 1}, ${found.detail}`);
      }
    }
    expectOnlyKnownBreaks(observed, SCENARIOS.map((s) => s.name));
  }, 60_000);
});

const expectOnlyKnownBreaks = (observed: ReadonlyMap<string, string>, scenarios: readonly string[]): void => {
  const known = new Set(KNOWN_BREAKS.filter((b) => scenarios.includes(b.scenario)).map((b) => `${b.scenario} · ${b.between} · ${b.where}`));
  expect([...observed].filter(([key]) => !known.has(key)).map(([key, detail]) => `${key}: ${detail}`), 'a break KNOWN_BREAKS does not list').toEqual([]);
  expect([...known].filter((key) => !observed.has(key)), 'a listed break that no longer happens: delete it from KNOWN_BREAKS').toEqual([]);
};

/** The browser fields only real page results fill. The composition root above has no Bridge, so these rounds are
 *  real-shaped calls (the fixtures of the `browser-agent-evidence` and `browser-read-context` tests) put through
 *  the composer one more call at a time; each packet must repeat the one before it through the end of its last
 *  call. `field` names a packet field the rounds fill and change, so a round set cannot pass vacuously. */
interface BrowserRounds {
  readonly name: string;
  readonly message: string;
  readonly field?: string;
  readonly options?: Partial<Parameters<typeof composeChatMainTurnPromptParts>[0]>;
  readonly calls: readonly ChatPriorToolCall[];
}

const ACT = 'recued-core/act-on-web-page';
const article = { page: '7:DOC1', url: 'https://example.org/article', title: '.name Grandfathered',
  outline: `${'1 | Article detail.\n'.repeat(100)}2 | [.name Grandfathered](e1)`, truncated: false,
  field_evidence: { scope: 'page', items: [{ tag: 'a', ref: 'e1', fields: { text: { value: '.name Grandfathered', source: 'textContent' } } }],
    complete: true, note: 'Literal fields from the page' } };
const inspected = (data: unknown, time: number): ChatPriorToolCall => ({ tool_name: 'recued-core/inspect-web-page', tier: 2,
  args: { page: article.url, find: '', block: '', from: 0 }, status: 'ok', started_at: time, completed_at: time + 1,
  result: { recipe_id: 'inspect-web-page', run_id: `run-${time}`, success: true, errors: [],
    steps: [{ step_id: 'inspect', status: 'completed', output: data }], output: { render: [{ type: 'json', label: 'Page', data }] } } });
const acted = (data: unknown) => ({ recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data }] } });

const tableCapture = (indices: readonly number[]): ChatPriorToolCall => {
  const tabs = indices.map((index) => {
    const page = `bridge:owner:${index}:ITEM`; const url = `https://example.test/detail/${index}`;
    const html = '<main><table id="fees"><thead><tr><th>Name</th><th>Total</th></tr></thead>'
      + `<tbody><tr><td>Item ${index}</td><td>${index}</td></tr></tbody></table></main>`;
    return { page, url, reads: [{ step: 1, address_index: index, outline: '# Fees',
      read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, truncated: false, complete: true, settled: true },
      table_data: { page, url, data_ref: `data:00000000-0000-0000-0000-00000000000${index}`, rows: [[`Item ${index}`, String(index)]],
        data_columns: [{ field: 'Name' }, { field: 'Total' }], data_source_complete: true },
      extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true }) }] };
  });
  return { tool_name: ACT, tier: 2, args: { steps: [{ do: 'read', urls: tabs.map((t) => t.url) }] }, status: 'ok',
    started_at: 1, completed_at: 2, result: { ...acted({ done: 1, page: tabs.at(-1)?.page, tabs }), errors: [] } };
};

const repairRounds = (): ChatPriorToolCall[] => {
  const source = 'data:00000000-0000-0000-0000-000000000011';
  const raw = { transform: 'map', id: 'observed', expression: { State: '{{item.Raw}}' } };
  const narrow = { transform: 'map', id: 'preview', expression: { Label: '{{item.State}}' } };
  const map = { transform: 'map', expression: "{{item.State === 'ready' ? 'current' : 'closed'}}" };
  const repair = { do: 'data', source, pipeline: [raw, narrow, { ...map, array: '$observed' }] };
  const failed: ChatPriorToolCall = { ...inspected(article, 1), tool_name: ACT, args: { steps: [{ do: 'data', source, pipeline: [raw, narrow, map] }] },
    result: { recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' },
      details: { data_failure: { operation: 3, transform: 'map', source_ref: source, stage: 'execution', problem: 'undefined',
        input_kind: 'array', input_fields: [{ name: 'Label', types: ['string'] }], fields_complete: true, parameters: [],
        parameters_complete: false, schema_step: { do: 'data', describe: ['map'] },
        projection_input: { previous: '$preview', missing_fields: ['State'], matches: ['$observed'], array: '$observed' },
        repair_step: repair } } }] } };
  const repaired: ChatPriorToolCall = { ...inspected(article, 3), tool_name: ACT,
    args: { steps: [{ ...repair, pipeline: [raw, { ...narrow, array: '$observed' }, repair.pipeline[2]!] }] },
    result: acted({ done: 1, of: 1, data: [{ step: 1, data_ref: 'data:00000000-0000-0000-0000-000000000012', kind: 'array',
      value: ['current'], source_complete: true }] }) };
  return [failed, repaired];
};

const retiredRounds = (): ChatPriorToolCall[] => {
  const first = 'bridge:A:7:LIST1'; const second = 'bridge:A:7:LIST2';
  const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, complete: true, truncated: false };
  const batch: ChatPriorToolCall = { ...inspected({}, 5), tool_name: ACT,
    args: { page: first, steps: [{ do: 'collect', items: '.card', fields: { title: '.title' }, next: { text: 'Next' }, max_pages: 2 },
      { do: 'data', pipeline: [{ transform: 'count' }] }] },
    result: acted({ page: second, tabs: [{ page: second, reads: [
      { step: 1, collection: { pages: [{ page: first, url: article.url, items: 2 }, { page: second, url: `${article.url}?page=2`, items: 1 }],
        data_ref: 'data:7664a948-ec66-4ea6-972d-39009d286722', records_omitted: true } },
      { step: 2, data: { value: 3 } }] }] }) };
  return [inspected({ ...article, page: first, read_state: state }, 1), inspected({ ...article, page: 'bridge:B:7:LIST1', read_state: state }, 3), batch];
};

const BROWSER_ROUNDS: readonly BrowserRounds[] = [
  { name: 'table captures, then more of them', message: 'Compare all the listed totals.', field: 'browser_table_inputs',
    calls: [tableCapture([1, 2]), tableCapture([3, 4]), tableCapture([5, 6])] },
  { name: 'a refused data step, then its repair', message: 'Use the current rows to finish the form.', field: 'browser_recovery',
    options: { deduplicate_browser_reads: true }, calls: repairRounds() },
  { name: 'a page read, then a batch that moves its tab', message: 'Count the matching cards.',
    options: { native_browser_page_key: 'collector-regression-test' }, calls: retiredRounds() },
];

describe('the browser fields only real page results fill, composed round by round', () => {
  it('repeats each packet through the end of its last call, but for the known breaks', () => {
    const observed = new Map<string, string>();
    for (const r of BROWSER_ROUNDS) {
      const packets = r.calls.map((_, k) => composeChatMainTurnPromptParts({ available_tools: [{ recipe_slug: ACT }],
        content: { chat_tail: [], user_message: r.message }, prior_tool_calls: r.calls.slice(0, k + 1), ...r.options }).body);
      if (r.field !== undefined) {
        const values = packets.map((p) => JSON.stringify((JSON.parse(p) as Record<string, unknown>)[r.field!]));
        expect(values.some((v, k) => k > 0 && v !== undefined && values[k - 1] !== undefined && v !== values[k - 1]),
          `${r.name}: ${r.field} is filled in two rounds and changes between them`).toBe(true);
      }
      for (let k = 0; k + 1 < packets.length; k += 1) {
        const found = breakBetween({ system: '', user: packets[k]! }, { system: '', user: packets[k + 1]! }, historyEnd(packets[k]!));
        if (found) observed.set(`${r.name} · rounds · ${found.where}`, `rounds ${k + 1}→${k + 2}, ${found.detail}`);
      }
    }
    expectOnlyKnownBreaks(observed, BROWSER_ROUNDS.map((r) => r.name));
  });
});

describe('the break locator', () => {
  const packet = (calls: unknown[], extra: Record<string, unknown> = {}): string =>
    JSON.stringify({ available_tools: [{ recipe_slug: 'mail.search' }], user_message: 'hi', ...extra, prior_tool_calls: calls, tool_round_budget: 3 });
  const first = { tool_name: 'mail.search', status: 'ok', result: { n: 1 } };
  const prev: Request = { system: 'S', user: packet([first]) };
  // The rolling boundary sits after the last call, before the array closes.
  const through = prev.user.indexOf('}]', prev.user.indexOf('"prior_tool_calls"')) + 1;

  it('passes a round that appends a call after the boundary and changes what follows it', () => {
    expect(breakBetween(prev, { system: 'S', user: packet([first, { tool_name: 'work.search' }]).replace('"tool_round_budget":3', '"tool_round_budget":2') }, through)).toBeNull();
  });
  it('names the instructions when they change', () => {
    expect(breakBetween(prev, { system: 'S\n\nnew guidance', user: prev.user }, through)?.where).toBe('system');
  });
  it('names a field placed ahead of the history', () => {
    expect(breakBetween(prev, { system: 'S', user: packet([first], { recall_context: [] }) }, through)?.where).toBe('packet: prior_tool_calls → recall_context');
  });
  it('names an earlier call rewritten', () => {
    expect(breakBetween(prev, { system: 'S', user: packet([{ ...first, result: { n: 2 } }]) }, through)?.where).toBe('history: an earlier call changed');
  });
});
