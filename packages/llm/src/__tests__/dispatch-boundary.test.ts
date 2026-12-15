/** D-261 — a host's last check before a model request leaves runs in `beforeDispatch`. It holds as
 *  the request is sent only while nothing waits between the two: one awaited turn there is room for
 *  the owner to change the account after the check, and the request would go out anyway.
 *
 *  Each adapter runs for real against a fake provider; a turn queued inside the hook must run after
 *  the request was sent. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IngredientManifest, WebChatTab } from '@recued/contracts';

import { createAnthropicAdapter } from '../adapters/anthropic.js';
import { createGoogleAdapter } from '../adapters/google.js';
import { createOpenAIAdapter } from '../adapters/openai.js';
import { executeLLM } from '../executor.js';
import { createQuotaTracker } from '../quota.js';
import type { LLMAdapter, LLMSlot } from '../types.js';

const manifest: IngredientManifest = { slug: 'ai-prompt', name: 'Prompt', description: '', author: 'recued', kind: 'ai',
  category: 'ai', risk_tier: 'read', input: {}, output: {} };
const noTabs = async (): Promise<Set<WebChatTab>> => new Set();

const providers: Array<[name: string, slot: LLMSlot, adapter: () => LLMAdapter, answer: unknown]> = [
  ['OpenAI', { provider: 'openai', model: 'm', api_key: 'k' }, () => createOpenAIAdapter(),
    { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }],
  ['Anthropic', { provider: 'anthropic', model: 'm', api_key: 'k' }, () => createAnthropicAdapter(),
    { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }],
  ['Gemini', { provider: 'google', model: 'm', api_key: 'k' }, () => createGoogleAdapter(),
    { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }],
];

describe('the dispatch hook is the last step before a model request is sent (D-261)', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it.each(providers)('%s: the request leaves before a turn queued in the hook runs', async (_name, slot, adapter, answer) => {
    const order: string[] = [];
    globalThis.fetch = vi.fn(async () => {
      order.push('sent');
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const result = await executeLLM(manifest, { 'llm.prompt': 'q' }, {
      config: { slot_1: slot }, adapters: adapter, quota: createQuotaTracker(), tabProbe: noTabs,
      beforeComplete: async () => { order.push('checked'); },
      beforeDispatch: () => {
        order.push('last check');
        queueMicrotask(() => order.push('a turn later'));
      },
    });
    expect(result).toBe('ok');
    expect(order).toEqual(['checked', 'last check', 'sent', 'a turn later']);
  });

  it('a refusal there sends nothing and spends none of the source\'s allowance', async () => {
    const [, slot, adapter] = providers[0]!;
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    const quota = createQuotaTracker();
    const registerRequest = vi.spyOn(quota, 'registerRequest');
    await expect(executeLLM(manifest, { 'llm.prompt': 'q' }, {
      config: { slot_1: slot }, adapters: adapter, quota, tabProbe: noTabs,
      beforeDispatch: () => { throw new Error('The account changed after its check.'); },
    })).rejects.toThrow('The account changed after its check.');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(registerRequest).not.toHaveBeenCalled();
  });
});
