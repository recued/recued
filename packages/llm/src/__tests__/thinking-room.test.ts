/** 2026-12-19 — room to think (`endpoint-capabilities` § Room to think). DeepSeek and OpenAI count a model's thinking
 *  inside `max_tokens`, and Recued's cap was sized for an answer: deepseek-flash, which thinks by default, spent all of
 *  it before it answered on 2 mornings in 12. An endpoint seen thinking gets THINKING_OUTPUT_ALLOWANCE from its next
 *  call; an endpoint that refuses the larger cap gets the plain one again, once and for good. 2026-12-19 — and the call
 *  its thinking cut short at the plain cap is asked once more with room (case 1's check-in 26: was not retried, and the
 *  first morning after a start lost its suggestions). 2026-12-20 — any reply cut at the plain cap, thinking counted or
 *  not; the window's room for an endpoint whose room fell short too, when its window is known; and what an endpoint
 *  needed, and a window a refusal stated, kept across restarts. 2026-12-25 — and a last ask with thinking off, when more
 *  room was spent thinking too (case 1's check-in 222). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IngredientManifest, WebChatTab } from '@recued/contracts';
import { completeWithFallbacks, executeLLM } from '../executor.js';
import { endpointFingerprint, forgetEndpoint, hydrateEndpointCapabilities, learnedContextWindow, noteContextRefused,
  noteRoomNeeded, noteThinkingSwitchUnsupported, noteTokenRatio, onEndpointCapabilityLearned, resetEndpointCapabilities,
  snapshotEndpointCapabilities,
} from '../endpoint-capabilities.js';
import type { EndpointCapabilityNote } from '../endpoint-capabilities.js';
import { estimateConservativeMessagesTokens } from '../context-budget.js';
import { createQuotaTracker } from '../quota.js';
import {
  outputAllowance, THINKING_OUTPUT_ALLOWANCE, WINDOW_ROOM_CEILING, WINDOW_ROOM_MARGIN, windowRoom,
} from '../router.js';
import { LLMError, markOutputLimit } from '../types.js';
import type { LLMAdapter, LLMConfig, LLMMessage, LLMSlot, TokenUsage } from '../types.js';

beforeEach(() => { resetEndpointCapabilities(); metered.length = 0; });

const manifest: IngredientManifest = { slug: 'ai-rewrite', name: 'Rewrite', description: 'Rewrite', author: 'recued',
  kind: 'ai', category: 'ai', risk_tier: 'read', input: {}, output: {} };
const flash: LLMSlot = { provider: 'openai', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', api_key: 'sk-1' };
const config: LLMConfig = { slot_1: flash, slot_2: { provider: 'openai', base_url: 'https://api.example.com/v1', model: 'other', api_key: 'sk-2' } };
const usage = (reasoning?: number): TokenUsage => ({ input_tokens: 10, output_tokens: 40, total_tokens: 50,
  ...(reasoning !== undefined ? { reasoning_tokens: reasoning } : {}) });
/** A reply its cap cut short: the answer's start, and its usage. */
interface Cut { cut: TokenUsage }
/** Answers in turn: a usage is a reply, a `Cut` a reply stopped at its cap, an error is thrown. */
const adapterOf = (steps: Array<TokenUsage | Cut | Error>) => {
  let i = 0;
  const complete = vi.fn(async () => {
    const step = steps[i++];
    if (step === undefined) throw new Error(`no step ${i}`);
    if (step instanceof Error) throw step;
    if ('cut' in step) return { text: '{"rewritten": "x', usage: step.cut, finish_reason: 'length' as const };
    return { text: '{"rewritten": "x"}', usage: step };
  });
  return { adapter: { provider: 'openai', complete } as unknown as LLMAdapter,
    caps: () => complete.mock.calls.map((call) => (call as unknown[])[2] as { max_tokens: number }).map((o) => o.max_tokens),
    thinking: () => complete.mock.calls.map((call) => ((call as unknown[])[2] as { thinking?: boolean }).thinking),
    messages: (i: number) => (complete.mock.calls[i] as unknown[])[1] as LLMMessage[] };
};
const metered: TokenUsage[] = [];
const run = (adapter: LLMAdapter, hint: 'fast' | 'quality' = 'fast', with_: LLMConfig = config) => executeLLM(manifest,
  { 'llm.data': 'x', 'llm.style': 'formal', 'llm.model_hint': hint },
  { config: with_, adapters: () => adapter, quota: createQuotaTracker(), tabProbe: async (): Promise<Set<WebChatTab>> => new Set(),
    onTokenUsage: (each) => { metered.push(each); } });
const noAnswer = (reasoning: number): unknown => markOutputLimit(
  new LLMError('AI_RESPONSE_PARSE_FAILED', 'OpenAI response had no answer: the model spent its whole output limit reasoning'),
  'length', usage(reasoning));

describe('room to think', () => {
  it('an endpoint seen thinking gets room from its next call, and no other endpoint does', async () => {
    const { adapter, caps } = adapterOf([usage(), usage(900), usage(), usage()]);
    await run(adapter); await run(adapter); await run(adapter);
    await run(adapter, 'quality');
    // Plain until a reply counted thinking; room after it. The quality slot's model was never seen thinking.
    expect(caps()).toEqual([4000, 4000, THINKING_OUTPUT_ALLOWANCE, 8000]);
  });

  // 2026-12-19 — was: that call failed, unretried, and only the next had room.
  it('a cap spent thinking with no answer is asked once more with room, which answers, and the next has room', async () => {
    const { adapter, caps } = adapterOf([noAnswer(4000) as Error, usage(1200), usage()]);
    await expect(run(adapter)).resolves.toBeDefined();
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE]);
    // Both calls counted, as one: the spent one's 50 and the answer's.
    expect(metered[0]).toMatchObject({ input_tokens: 20, output_tokens: 80, total_tokens: 100, reasoning_tokens: 5200 });
    await run(adapter);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, THINKING_OUTPUT_ALLOWANCE]);
  });

  it('a reply its thinking cut short at the plain cap is asked once more with room (case 1, check-in 26)', async () => {
    // The morning's first reply a tool call with no thinking counted; its answer cut at 4,000 by 3,570 tokens of thinking.
    const { adapter, caps } = adapterOf([usage(0), { cut: usage(3570) }, usage(2500)]);
    await run(adapter);
    await expect(run(adapter)).resolves.toBeDefined();
    expect(caps()).toEqual([4000, 4000, THINKING_OUTPUT_ALLOWANCE]);
    expect(metered[1]).toMatchObject({ total_tokens: 100, reasoning_tokens: 6070 });
  });

  // 2026-12-20 — was: a reply cut with no thinking counted was not asked again, and its endpoint kept the plain cap.
  it('any reply cut at the plain cap is asked once more with room, thinking counted or not, and has room from then on', async () => {
    const { adapter, caps } = adapterOf([{ cut: usage() }, usage(), usage()]);
    await expect(run(adapter)).resolves.toBeDefined();
    await run(adapter);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, THINKING_OUTPUT_ALLOWANCE]);
  });

  it('a reply cut with room is not asked again while its window is not known', async () => {
    const { adapter, caps } = adapterOf([usage(900), { cut: usage(16_000) }]);
    await run(adapter);
    await expect(run(adapter)).rejects.toBeDefined();
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE]);
  });

  it('Test connection\'s reply, cut at its one token with no thinking counted, is not asked again and teaches nothing', async () => {
    const { adapter, caps } = adapterOf([{ cut: usage() }]);
    const result = await completeWithFallbacks(adapter, flash, [{ role: 'user', content: 'x' }], { model: flash.model, max_tokens: 1,
      timeout_ms: 30_000 });
    expect(result.finish_reason).toBe('length');
    expect(caps()).toEqual([1]);
    expect(outputAllowance('fast', flash)).toBe(4000);
  });

  const refused = () => new LLMError('AI_LLM_UNAVAILABLE', 'LLM request failed (400): Range of max_tokens should be [1, 8192]', { status: 400 });

  // 2026-12-25 — was: the second ask was the last, and an endpoint that refuses room lost every call its thinking spent.
  it('room the endpoint refuses on that second ask: asked with thinking off, and the plain cap from then on', async () => {
    const { adapter, caps, thinking } = adapterOf([noAnswer(4000) as Error, refused(), usage(), usage()]);
    await expect(run(adapter)).resolves.toBeDefined();
    await run(adapter);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, 4000, 4000]);
    expect(thinking()).toEqual([undefined, undefined, false, undefined]);
  });

  it('spent again with no answer: asked a last time with thinking off, at the plain cap (case 1, check-in 222)', async () => {
    const { adapter, caps, thinking } = adapterOf([noAnswer(4000) as Error, noAnswer(16_000) as Error, usage(0), usage()]);
    await expect(run(adapter)).resolves.toBeDefined();
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, 4000]);
    expect(thinking()).toEqual([undefined, undefined, false]);
    // All three counted, as one.
    expect(metered[0]).toMatchObject({ total_tokens: 150, reasoning_tokens: 20_000 });
    // Only that call: the next one thinks as it did, with room.
    await run(adapter);
    expect(caps().at(-1)).toBe(THINKING_OUTPUT_ALLOWANCE);
    expect(thinking().at(-1)).toBeUndefined();
  });

  it('an answer begun, then more room spent with none: the last ask answers, and failing it the first reply stands', async () => {
    const answered = adapterOf([{ cut: usage(3570) }, noAnswer(16_000) as Error, usage(0)]);
    await expect(run(answered.adapter)).resolves.toBeDefined();
    expect(answered.thinking()).toEqual([undefined, undefined, false]);
    resetEndpointCapabilities();
    const down = new LLMError('AI_LLM_UNAVAILABLE', 'LLM request failed (503)', { status: 503 });
    const cut = await completeWithFallbacks(adapterOf([{ cut: usage(3570) }, noAnswer(16_000) as Error, down]).adapter, flash,
      [{ role: 'user', content: 'x' }], { model: flash.model, max_tokens: 4000, timeout_ms: 30_000 }, 4000);
    expect(cut).toMatchObject({ finish_reason: 'length', usage: { total_tokens: 100, reasoning_tokens: 19_570 } });
  });

  it('no answer from all three: the first failure stands, every call counted', async () => {
    const { adapter, caps } = adapterOf([noAnswer(4000) as Error, noAnswer(16_000) as Error, noAnswer(4000) as Error]);
    await expect(run(adapter)).rejects.toMatchObject({ code: 'AI_RESPONSE_PARSE_FAILED',
      details: { finish_reason: 'length', usage: { total_tokens: 150, reasoning_tokens: 24_000 } } });
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, 4000]);
  });

  it('with room already and no window known, the last ask is the second one', async () => {
    const { adapter, caps, thinking } = adapterOf([usage(900), noAnswer(16_000) as Error, usage(0)]);
    await run(adapter);
    await expect(run(adapter)).resolves.toBeDefined();
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, 4000]);
    expect(thinking()).toEqual([undefined, undefined, false]);
  });

  // 2026-12-25 — the adapter's words for a spent cap name "reasoning", and were read as the endpoint refusing the switch:
  //   the call went again without it, and the owner's setting was dropped until a restart.
  it('a cap spent thinking is not a refusal of the switch: the owner\'s On goes on being sent', async () => {
    const on: LLMConfig = { ...config, slot_1: { ...flash, thinking: 'on' } };
    const { adapter, caps, thinking } = adapterOf([noAnswer(4000) as Error, usage(1200), usage()]);
    await run(adapter, 'fast', on); await run(adapter, 'fast', on);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, THINKING_OUTPUT_ALLOWANCE]);
    expect(thinking()).toEqual([true, true, true]);
  });

  it('thinking set off by the owner, or an endpoint that refuses the switch: no last ask', async () => {
    const off = adapterOf([noAnswer(4000) as Error, noAnswer(16_000) as Error]);
    await expect(run(off.adapter, 'fast', { ...config, slot_1: { ...flash, thinking: 'off' } })).rejects.toBeDefined();
    expect(off.thinking()).toEqual([false, false]);
    resetEndpointCapabilities(); noteThinkingSwitchUnsupported(flash);
    const none = adapterOf([noAnswer(4000) as Error, noAnswer(16_000) as Error]);
    await expect(run(none.adapter)).rejects.toMatchObject({ details: { usage: { total_tokens: 100 } } });
    expect(none.thinking()).toEqual([undefined, undefined]);
  });

  it('a call its caller cancels while it is asked again rejects with the cancel, not the reply cut short', async () => {
    const controller = new AbortController();
    const cancelled = new LLMError('AI_TIMEOUT', 'LLM call was cancelled');
    let i = 0;
    const complete = vi.fn(async () => {
      i += 1;
      if (i === 1) return { text: '{"rewritten": "x', usage: usage(3000), finish_reason: 'length' as const };
      controller.abort();
      throw cancelled;
    });
    await expect(completeWithFallbacks({ provider: 'openai', complete } as unknown as LLMAdapter, flash,
      [{ role: 'user', content: 'x' }], { model: flash.model, max_tokens: 4000, timeout_ms: 30_000, signal: controller.signal }, 4000))
      .rejects.toBe(cancelled);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('Test connection, which sends no plain cap, is never asked again', async () => {
    const { adapter, caps } = adapterOf([{ cut: usage(3000) }]);
    const result = await completeWithFallbacks(adapter, flash, [{ role: 'user', content: 'x' }], { model: flash.model, max_tokens: 1,
      timeout_ms: 30_000 });
    expect(result.finish_reason).toBe('length');
    expect(caps()).toEqual([1]);
  });

  it('a larger cap the endpoint refuses is asked once more with the plain one, and not offered again', async () => {
    const refused = new LLMError('AI_LLM_UNAVAILABLE', 'LLM request failed (400): Range of max_tokens should be [1, 8192]', { status: 400 });
    const { adapter, caps } = adapterOf([usage(700), refused, usage(), usage()]);
    await run(adapter); await run(adapter); await run(adapter);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, 4000, 4000]);
  });

  it('a window refused for the room\'s sake is not learned as the prompt\'s', async () => {
    const overflow = new LLMError('AI_TOKEN_BUDGET_EXCEEDED',
      'LLM input too large (400): This model\'s maximum context length is 32768 tokens. However, you requested 44000 tokens', { status: 400 });
    const { adapter, caps } = adapterOf([usage(700), overflow, usage()]);
    await run(adapter); await run(adapter);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, 4000]);
    expect(learnedContextWindow(flash)).toBeUndefined();
  });

  it('the same refusal of a call sent without room is not retried', async () => {
    const refused = new LLMError('AI_LLM_UNAVAILABLE', 'LLM request failed (400): max_tokens is too large', { status: 400 });
    const { adapter, caps } = adapterOf([refused]);
    await expect(run(adapter)).rejects.toBe(refused);
    expect(caps()).toEqual([4000]);
  });

  it('never above the slot\'s own ceiling, and forgotten by Test connection', () => {
    noteRoomNeeded(flash);
    expect(outputAllowance('fast', flash)).toBe(THINKING_OUTPUT_ALLOWANCE);
    expect(outputAllowance('quality', flash)).toBe(THINKING_OUTPUT_ALLOWANCE);
    const ceiling = { ...flash, max_output_tokens: 10_000 };
    expect(outputAllowance('fast', ceiling)).toBe(10_000);
    forgetEndpoint(flash);
    expect(outputAllowance('fast', flash)).toBe(4000);
  });
});

/** 2026-12-20 (the owner: "since there's a window now, we can give it its best or appropriate when known?") — an
 *  endpoint whose room fell short too is sent what the prompt leaves in its known window, up to the ceiling and the
 *  model's own maximum; refused or rate limited, room again. */
describe('the window\'s room', () => {
  // A window the owner typed. The prompt executeLLM builds here is a few hundred tokens.
  const windowed: LLMConfig = { ...config, slot_1: { ...flash, context_window_tokens: 30_000 } };
  const leftFor = (messages: LLMMessage[]): number => 30_000 - estimateConservativeMessagesTokens(messages) - WINDOW_ROOM_MARGIN;

  it('a reply cut at room is asked once more with what the prompt leaves in its window, and the next call is sent it', async () => {
    const { adapter, caps, messages } = adapterOf([usage(900), { cut: usage(16_000) }, usage(9000), usage()]);
    await run(adapter, 'fast', windowed);
    await expect(run(adapter, 'fast', windowed)).resolves.toBeDefined();
    await run(adapter, 'fast', windowed);
    const left = leftFor(messages(1));
    expect(left).toBeGreaterThan(THINKING_OUTPUT_ALLOWANCE);
    expect(left).toBeLessThan(WINDOW_ROOM_CEILING);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, left, leftFor(messages(3))]);
    // The cut call and the one asked again, counted as one.
    expect(metered[1]).toMatchObject({ total_tokens: 100, reasoning_tokens: 25_000 });
  });

  it('a window known only after the room fell short sizes the very next call', async () => {
    const { adapter, caps, messages } = adapterOf([usage(900), { cut: usage(16_000) }, usage()]);
    await run(adapter);
    await expect(run(adapter)).rejects.toBeDefined();
    await run(adapter, 'fast', windowed);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, leftFor(messages(2))]);
  });

  it('only an endpoint whose room fell short: one that only ever needed room keeps it, window or not', async () => {
    const { adapter, caps } = adapterOf([usage(900), usage(900), usage()]);
    await run(adapter, 'fast', windowed); await run(adapter, 'fast', windowed); await run(adapter, 'quality', windowed);
    expect(caps()).toEqual([4000, THINKING_OUTPUT_ALLOWANCE, 8000]);
  });

  it('never above the ceiling or the model\'s own maximum, and none without a known window', () => {
    expect(windowRoom({ ...flash, context_window_tokens: 1_000_000 }, 5_000)).toBe(WINDOW_ROOM_CEILING);
    expect(windowRoom({ ...flash, context_window_tokens: 1_000_000, max_output_tokens: 20_000 }, 5_000)).toBe(20_000);
    expect(windowRoom({ ...flash, context_window_tokens: 30_000 }, 5_000)).toBe(30_000 - 5_000 - WINDOW_ROOM_MARGIN);
    expect(windowRoom(flash, 5_000)).toBeUndefined();
  });

  it('counts the prompt in the provider\'s tokens once the endpoint\'s ratio is known', () => {
    const slot = { ...flash, context_window_tokens: 30_000 };
    // Our estimate has counted two tokens for each of the provider's, three times.
    for (let i = 0; i < 3; i += 1) noteTokenRatio(slot, 2_000, 1_000);
    expect(windowRoom(slot, 10_000)).toBe(30_000 - 5_000 - WINDOW_ROOM_MARGIN);
  });

  it('a window-sized cap refused on the second ask leaves the first reply standing, and room from then on', async () => {
    const refused = new LLMError('AI_LLM_UNAVAILABLE', 'LLM request failed (400): max_tokens is too large', { status: 400 });
    const { adapter, caps } = adapterOf([usage(900), { cut: usage(16_000) }, refused, usage()]);
    await run(adapter, 'fast', windowed);
    await expect(run(adapter, 'fast', windowed)).rejects.toBeDefined();
    await run(adapter, 'fast', windowed);
    expect(caps().slice(3)).toEqual([THINKING_OUTPUT_ALLOWANCE]);
  });

  it('a window-sized call rate limited is asked at once with room, and the window\'s room is not offered again', async () => {
    // A provider that counts the cap against its per-minute limit refuses one too large for it as a 429.
    const limited = new LLMError('AI_LLM_UNAVAILABLE',
      'LLM rate limited (429): Request too large for model on tokens per min (TPM): Limit 30000, Requested 41000', { status: 429 }, true);
    hydrateEndpointCapabilities([{ fingerprint: endpointFingerprint(flash), output_room: 'window' }]);
    const { adapter, caps, messages } = adapterOf([limited, usage(), usage()]);
    await run(adapter, 'fast', windowed);
    await run(adapter, 'fast', windowed);
    expect(caps()).toEqual([leftFor(messages(0)), THINKING_OUTPUT_ALLOWANCE, THINKING_OUTPUT_ALLOWANCE]);
  });

  it('a rate limit of a call sent with room alone is not taken for a refusal of it', async () => {
    const limited = new LLMError('AI_LLM_UNAVAILABLE', 'LLM rate limited (429): slow down', { status: 429 }, true);
    hydrateEndpointCapabilities([{ fingerprint: endpointFingerprint(flash), output_room: 'room' }]);
    const { adapter, caps } = adapterOf([limited]);
    await expect(run(adapter, 'fast', { slot_1: flash })).rejects.toBeDefined();
    expect(caps()).toEqual([THINKING_OUTPUT_ALLOWANCE]);
    expect(outputAllowance('fast', flash)).toBe(THINKING_OUTPUT_ALLOWANCE);
  });
});

/** 2026-12-20 — what an endpoint was seen to need, and a window a refusal stated, are kept across restarts: before,
 *  every start re-learned room by losing (then re-asking) the first call that thought at length. */
describe('kept across restarts', () => {
  afterEach(() => { onEndpointCapabilityLearned(undefined); });
  const FP = endpointFingerprint(flash);

  it('announces the room an endpoint needed once, and again only when it grows', async () => {
    const notes: EndpointCapabilityNote[] = [];
    onEndpointCapabilityLearned((note) => { notes.push(note); });
    const windowed: LLMConfig = { ...config, slot_1: { ...flash, context_window_tokens: 30_000 } };
    const { adapter } = adapterOf([usage(900), usage(800), { cut: usage(16_000) }, usage()]);
    await run(adapter, 'fast', windowed); await run(adapter, 'fast', windowed); await run(adapter, 'fast', windowed);
    expect(notes).toEqual([{ fingerprint: FP, output_room: 'room' }, { fingerprint: FP, output_room: 'window' }]);
  });

  it('announces a window a refusal stated, and not one inferred from our own estimate of the prompt', () => {
    const notes: EndpointCapabilityNote[] = [];
    onEndpointCapabilityLearned((note) => { notes.push(note); });
    noteContextRefused(flash, 40_000,
      new LLMError('AI_TOKEN_BUDGET_EXCEEDED', 'LLM input too large (400): maximum context length is 32768 tokens', { status: 400 }));
    const other: LLMSlot = { ...flash, model: 'other' };
    noteContextRefused(other, 40_000, new LLMError('AI_TOKEN_BUDGET_EXCEEDED', 'LLM input too large (413): too big', { status: 413 }));
    expect(learnedContextWindow(other)).toBe(40_000);
    expect(notes).toEqual([{ fingerprint: FP, context_window: 32_768 }]);
  });

  it('restores both: the first call after a restart has the room it needed, sized by the stated window', async () => {
    hydrateEndpointCapabilities([{ fingerprint: FP, output_room: 'window', context_window: 30_000 }]);
    expect(learnedContextWindow(flash)).toBe(30_000);
    const { adapter, caps, messages } = adapterOf([usage()]);
    await run(adapter);
    expect(caps()).toEqual([30_000 - estimateConservativeMessagesTokens(messages(0)) - WINDOW_ROOM_MARGIN]);
  });

  it('restores room alone, which the first call after a restart is sent', async () => {
    hydrateEndpointCapabilities([{ fingerprint: FP, output_room: 'room' }]);
    const { adapter, caps } = adapterOf([usage()]);
    await run(adapter);
    expect(caps()).toEqual([THINKING_OUTPUT_ALLOWANCE]);
  });

  it('snapshots them; Test connection forgets them, and the forgetting is announced as false', () => {
    hydrateEndpointCapabilities([{ fingerprint: FP, output_room: 'window', context_window: 30_000 }]);
    expect(snapshotEndpointCapabilities()).toEqual([{ fingerprint: FP, output_room: 'window', context_window: 30_000 }]);
    const notes: EndpointCapabilityNote[] = [];
    onEndpointCapabilityLearned((note) => { notes.push(note); });
    forgetEndpoint(flash);
    expect(notes).toEqual([{ fingerprint: FP, output_room: false, context_window: false }]);
    expect(snapshotEndpointCapabilities()).toEqual([]);
    expect(outputAllowance('fast', flash)).toBe(4000);
  });

  it('hydrates nothing from a note that says nothing about room or a window', () => {
    hydrateEndpointCapabilities([{ fingerprint: FP, output_room: false, context_window: false }]);
    expect(snapshotEndpointCapabilities()).toEqual([]);
  });
});
