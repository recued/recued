/** What day it is, in the messages of a workflow's AI step (`OwnerClock.day`). A model that is not told guesses. */

import { expect, it, vi } from 'vitest';

import type { IngredientManifest } from '@recued/contracts';
import { buildKnownValueIndex, type PiiKnownValueSource } from '@recued/transforms';

import { executeLLM } from '../executor.js';
import { createQuotaTracker } from '../quota.js';
import type { LLMAdapter, LLMConfig, LLMMessage } from '../types.js';

const DAY = 'Friday 25 December 2026';
const TOLD = `Today is ${DAY}. Use it for what depends on it, such as what is late or how long ago something was, and otherwise do not mention it.`
  + ' A text from another day counts "today", "tomorrow" or "next week" from its own day.';
const config: LLMConfig = { slot_1: { provider: 'openai', model: 'any', api_key: 'none', speed: 'fast', supports_json: true } };
const known = (): PiiKnownValueSource => ({ nameOrgIndex: { index: buildKnownValueIndex([{ value: 'Ada Lindqvist', kind: 'name' }]) },
  resolveIdentifiers: () => [], isDegraded: () => false });

const sent = async (slug: string, input: Record<string, unknown>, says: string, today: string | undefined): Promise<LLMMessage[]> => {
  const complete = vi.fn(async (_slot: unknown, _messages: LLMMessage[]) => ({ text: says, usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } }));
  const manifest = { slug, name: slug, description: slug, author: 'recued', kind: 'ai', category: 'ai', risk_tier: 'read', input: {}, output: {} } as IngredientManifest;
  await executeLLM(manifest, input, { config, adapters: () => ({ provider: 'openai', complete }) as unknown as LLMAdapter, quota: createQuotaTracker(),
    tabProbe: async () => new Set(), piiKnownValues: known, piiShield: {}, ownerClock: today === undefined ? undefined : { day: today, time_zone: 'Europe/Berlin' } });
  return complete.mock.calls[0]![1];
};
const SUMMARY = JSON.stringify({ summary: 'One waits.', key_points: [] });

it('is the last thing the instructions say, so what stands before it is the same every day', async () => {
  const input = { 'llm.data': 'Ada Lindqvist waits since 4 December.' };
  const [told, ...rest] = await sent('ai-summarize', input, SUMMARY, DAY);
  const [untold, ...same] = await sent('ai-summarize', input, SUMMARY, undefined);
  expect(told!.role).toBe('system');
  expect(told!.content).toBe(`${untold!.content}\n\n${TOLD}`);
  // Behind what it is told about stand-ins, too.
  expect(untold!.content).toMatch(/Say nothing about the codes\.$/u);
  expect(rest).toEqual(same);
});

it('is the instructions, where a step\'s own prompt has none', async () => {
  expect(await sent('ai-prompt', { 'llm.prompt': 'Which are overdue?' }, 'None.', DAY)).toEqual([
    { role: 'system', content: TOLD }, { role: 'user', content: 'Which are overdue?' }]);
  expect(await sent('ai-prompt', { 'llm.prompt': 'Which are overdue?' }, 'None.', undefined)).toEqual([
    { role: 'user', content: 'Which are overdue?' }]);
});
