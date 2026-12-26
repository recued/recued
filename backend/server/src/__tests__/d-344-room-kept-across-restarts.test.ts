/** 2026-12-20 — D-344 room to think, kept across restarts, through the server's REAL composition root.
 *
 *  What an endpoint was seen to need (`output_room`) and a window a refusal stated (`context_window_stated`) are
 *  stored on the source, as the other detected facts are, and hydrated at boot. Before, every restart re-learned room
 *  by losing (then re-asking) the first call that thought at length, and a learned window was gone until the next
 *  overflow. The halves are pinned in `packages/llm/.../thinking-room.test.ts` (the memory announces and hydrates);
 *  this composes the substrate for real, so a listener or a loader that dropped a field fails here. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  classifyProviderError,
  completeWithFallbacks,
  forgetEndpoint,
  knownContextWindow,
  onEndpointCapabilityLearned,
  outputAllowance,
  resetEndpointCapabilities,
  type LLMAdapter,
  type LLMSlot,
} from '@recued/llm';

import { composeLlmSubstrate } from '../composition/bin/wire-llm-substrate.js';
import { createLLMConfigManager } from '../llm-config.js';

let db: Database.Database;

beforeEach(() => {
  db = new Database(':memory:');
  resetEndpointCapabilities();
});
afterEach(() => {
  onEndpointCapabilityLearned(undefined);
  resetEndpointCapabilities();
});

const FLASH: LLMSlot = {
  provider: 'openai-compatible', model: 'deepseek-flash', api_key: 'k',
  base_url: 'https://deepseek.example/v1', speed: 'fast', supports_json: true,
};

const boot = () => {
  const substrate = composeLlmSubstrate({ db, keys: undefined, envLlmConfig: undefined });
  if (!substrate.llmManager) throw new Error('expected an LLM config manager');
  return substrate.llmManager;
};

/** A restart: a new process memory, the same database. */
const restart = () => {
  onEndpointCapabilityLearned(undefined);
  resetEndpointCapabilities();
  return boot();
};

const stored = () => createLLMConfigManager(db).getConfig();

/** One call through the real executor seam, with Recued's own plain cap. */
const call = (slot: LLMSlot, answer: () => Promise<unknown>) => completeWithFallbacks(
  { provider: 'openai-compatible', complete: answer } as unknown as LLMAdapter,
  slot, [{ role: 'user', content: 'U' }], { model: slot.model, max_tokens: 4000, timeout_ms: 1_000 }, 4000);

/** The endpoint states its window in a refusal, then a reply counts thinking. */
const learnBoth = async (slot: LLMSlot) => {
  await call(slot, async () => {
    throw classifyProviderError(400,
      'This model\'s maximum context length is 32768 tokens. However, you requested 40000 tokens', null);
  }).catch(() => undefined);
  await call(slot, async () => ({ text: 'ok',
    usage: { input_tokens: 4, output_tokens: 900, total_tokens: 904, reasoning_tokens: 880 } }));
};

describe('room to think, kept across restarts', () => {
  it('is stored on the slot that learned it, and restored on the next boot', async () => {
    const manager = boot();
    manager.setSlot1(FLASH);
    await learnBoth(FLASH);
    expect(stored().slot_1).toMatchObject({ output_room: 'room', context_window_stated: 32_768 });

    restart();
    // The first call after the restart has room, and the stated window is known.
    expect(outputAllowance('fast', FLASH)).toBe(16_000);
    expect(knownContextWindow(FLASH)).toBe(32_768);
  });

  it('is stored on the pool entry that learned it, and never taken from what the client sent', async () => {
    const manager = boot();
    manager.upsertPoolEntry({ ...FLASH, id: 'flash', type: 'api', enabled: true,
      output_room: 'window', context_window_stated: 999_999 } as never);
    expect(stored().free_pool?.[0]).not.toHaveProperty('output_room');
    expect(stored().free_pool?.[0]).not.toHaveProperty('context_window_stated');

    await learnBoth(FLASH);
    expect(stored().free_pool?.[0]).toMatchObject({ output_room: 'room', context_window_stated: 32_768 });

    restart();
    expect(outputAllowance('fast', FLASH)).toBe(16_000);
    expect(knownContextWindow(FLASH)).toBe(32_768);
  });

  it('dies with a save of the source, as the other detected facts do', async () => {
    const manager = boot();
    manager.setSlot1(FLASH);
    await learnBoth(FLASH);
    manager.setSlot1({ ...FLASH, model: 'deepseek-pro' });
    expect(stored().slot_1).not.toHaveProperty('output_room');
    expect(stored().slot_1).not.toHaveProperty('context_window_stated');
  });

  it('is forgotten by Test connection in storage too, so a restart cannot bring it back', async () => {
    const manager = boot();
    manager.setSlot1(FLASH);
    await learnBoth(FLASH);
    forgetEndpoint(FLASH);
    expect(stored().slot_1).not.toHaveProperty('output_room');
    expect(stored().slot_1).not.toHaveProperty('context_window_stated');

    restart();
    expect(outputAllowance('fast', FLASH)).toBe(4000);
    expect(knownContextWindow(FLASH)).toBeUndefined();
  });

  it('survives an unrelated learning after a boot that hydrated nothing', async () => {
    const manager = boot();
    manager.setSlot1(FLASH);
    await learnBoth(FLASH);

    // A boot that hydrated nothing (a locked store), then a system-role refusal on the same endpoint.
    resetEndpointCapabilities();
    await completeWithFallbacks({
      provider: 'openai-compatible',
      complete: async (_slot: LLMSlot, messages: Array<{ role: string }>) => {
        if (messages.some((m) => m.role === 'system')) {
          throw classifyProviderError(400, '{"error":{"message":"System role not supported"}}', null);
        }
        return { text: 'ok', usage: { input_tokens: 4, output_tokens: 1, total_tokens: 5 } };
      },
    } as unknown as LLMAdapter, FLASH, [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }], {
      model: FLASH.model, max_tokens: 8, timeout_ms: 1_000,
    });

    expect(stored().slot_1).toMatchObject({ system_role_ok: false, output_room: 'room', context_window_stated: 32_768 });
  });
});
