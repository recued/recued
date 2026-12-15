/** D-342 §70 (2026-12-12) — a model call can go out on a connection its caller names (`dispatcher`): the chat sends
 *  an owner's turn's main call on one with no header or body timeout, as Node's fetch gives up after 300 s with no
 *  response (measured 301.5 s). The executor hands it to the adapter, and the adapter to `fetch`. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IngredientManifest, WebChatTab } from '@recued/contracts';
import { callProvider } from '../adapters/anthropic.js';
import { createOpenAIAdapter } from '../adapters/openai.js';
import { executeLLM } from '../executor.js';
import { createQuotaTracker } from '../quota.js';
import type { LLMAdapter, LLMCompletionOptions, LLMConfig } from '../types.js';

afterEach(() => { vi.unstubAllGlobals(); });

const manifest: IngredientManifest = { slug: 'ai-classify', name: 'Classify', description: 'Classifier', author: 'recued', kind: 'ai',
  category: 'ai', risk_tier: 'read', input: {}, output: {} };
const config: LLMConfig = { slot_1: { provider: 'openai', model: 'a', api_key: 'k' } };
const answer = { choices: [{ message: { content: '{"category":"a"}' }, finish_reason: 'stop' }] };
const connection = { name: 'a dispatcher' };

describe('D-342 §70 — the connection a model call goes out on', () => {
  it('callProvider hands fetch the connection it is given, and none when it is given none', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await callProvider('https://provider.test/v1/chat', {}, {}, null, undefined, connection);
    await callProvider('https://provider.test/v1/chat', {}, {}, null);
    const inits = fetch.mock.calls.map((call) => (call as unknown as [string, RequestInit & { dispatcher?: unknown }])[1]);
    expect(inits[0]?.dispatcher).toBe(connection);
    expect(inits[1] !== undefined && 'dispatcher' in inits[1]).toBe(false);
  });

  it('the executor gives the adapter the caller\'s connection, beside its signal', async () => {
    const seen: LLMCompletionOptions[] = [];
    const adapter: LLMAdapter = { provider: 'openai', complete: vi.fn(async (_slot, _messages, options: LLMCompletionOptions) => {
      seen.push(options);
      return { text: '{"category":"a"}', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, answered_model: 'a' } };
    }) };
    // What the classifier makes of the answer is not the point here: the request is.
    await executeLLM(manifest, { 'llm.data': 'hi', 'llm.categories': ['a'] },
      { config, adapters: () => adapter, quota: createQuotaTracker(), tabProbe: async () => new Set<WebChatTab>(), dispatcher: connection })
      .catch(() => undefined);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.dispatcher).toBe(connection);
  });

  it('the OpenAI adapter sends its request on it', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await createOpenAIAdapter().complete({ provider: 'openai', model: 'm', api_key: 'k' },
      [{ role: 'user', content: 'hi' }], { model: 'm', dispatcher: connection } as LLMCompletionOptions);
    expect((fetch.mock.calls[0] as unknown as [string, { dispatcher?: unknown }])[1].dispatcher).toBe(connection);
  });
});
