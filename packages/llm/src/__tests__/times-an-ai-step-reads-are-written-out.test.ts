/** The times in what a workflow's AI step reads (`writeOutTimes`), and that the step's own rows keep theirs. */

import { describe, expect, it, vi } from 'vitest';

import type { IngredientManifest } from '@recued/contracts';

import { executeLLM } from '../executor.js';
import { createQuotaTracker } from '../quota.js';
import type { LLMAdapter, LLMConfig, LLMMessage } from '../types.js';
import { writeOutTimes } from '../written-times.js';

/** 31 December 2026, 14:05 UTC, and the midnight that day begins with. */
const AFTERNOON = 1798725900000;
const MIDNIGHT = 1798675200000;

describe('a moment that is a number', () => {
  it.each([
    ['Europe/Berlin', '2026-12-31T15:05:00+01:00'], ['America/Los_Angeles', '2026-12-31T06:05:00-08:00'],
    ['America/St_Johns', '2026-12-31T10:35:00-03:30'], ['Asia/Kolkata', '2026-12-31T19:35:00+05:30'], ['UTC', '2026-12-31T14:05:00+00:00'],
  ])('is written by the owner\'s clock: %s', (zone, written) => {
    expect(writeOutTimes({ sent_at: AFTERNOON, opened: AFTERNOON / 1000, seen: String(AFTERNOON) }, zone))
      .toEqual({ sent_at: written, opened: written, seen: written });
    expect(Date.parse(written)).toBe(AFTERNOON);
  });

  it('is its day where it is one, by any clock, and midnight UTC where the name says a time', () => {
    // A meeting in Los Angeles at 4 in the afternoon, or in Tokyo at 9 in the morning, is midnight UTC too.
    for (const zone of ['America/Los_Angeles', 'Asia/Tokyo']) {
      expect(writeOutTimes({ due_date: MIDNIGHT, dueOn: MIDNIGHT, due_by: MIDNIGHT, start_at: MIDNIGHT }, zone))
        .toEqual({ due_date: '2026-12-31', dueOn: '2026-12-31', due_by: '2026-12-31', start_at: '2026-12-31T00:00:00Z' });
    }
  });

  it.each(['created_at', 'dueAt', 'next_response_due_at', 'due_by', 'due_date_ms', 'activityDateTimeEpochMs', 'hs_lastmodifieddate', 'Modified_Time',
    'user_transaction_time', 'current_period_end', 'last_contacted', 'created_utc', 'thread_ts', 'claim_deadline', 'valid_until', 'timestamps'])(
    'is known by its name: %s', (name) => {
      expect(writeOutTimes({ [name]: AFTERNOON / 1000 }, 'UTC')).toEqual({ [name]: '2026-12-31T14:05:00+00:00' });
    });

  // A receipt's number, an amount in dong, a length in milliseconds: each can be as large as a count of seconds.
  it.each(['id', 'receipt_id', 'created_by', 'amount_due', 'balance_due', 'response_time', 'uptime', 'candidate', 'mandate', 'phone', 'format', 'seat'])(
    'is none where the name does not say so: %s', (name) => {
      expect(writeOutTimes({ [name]: AFTERNOON / 1000 }, 'UTC')).toEqual({ [name]: AFTERNOON / 1000 });
    });

  it('is none before 2001 or after 2099, nor with a part of a second', () => {
    const rows = { created_at: 0, updated_at: 40, end: 5_000_000_000_000, ts: '1734951000.123456', seen: 1798725900.5 };
    expect(writeOutTimes(rows, 'UTC')).toEqual(rows);
  });
});

it('in a text it is written out where data stands in it as JSON, and behind a name with a colon', () => {
  const data = { name: 'Roof', close_date: MIDNIGHT, created: AFTERNOON, id: AFTERNOON, log: JSON.stringify({ sent_at: AFTERNOON }) };
  expect(writeOutTimes(`Deal: ${JSON.stringify(data)}\nDue: ${MIDNIGHT}\nOrder: ${AFTERNOON}\nCall 1798725900 at 1798725900000.`, 'UTC')).toBe(
    `Deal: ${JSON.stringify({ ...data, close_date: '2026-12-31', created: '2026-12-31T14:05:00+00:00', log: JSON.stringify({ sent_at: '2026-12-31T14:05:00+00:00' }) })}`
    + `\nDue: 2026-12-31\nOrder: ${AFTERNOON}\nCall 1798725900 at 1798725900000.`);
});

const config: LLMConfig = { slot_1: { provider: 'openai', model: 'any', api_key: 'none', speed: 'fast', supports_json: true } };
const run = async (input: Record<string, unknown>, says: string, ownerClock: { time_zone: string } | undefined) => {
  const complete = vi.fn(async (_slot: unknown, _messages: LLMMessage[]) => ({ text: says, usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } }));
  const manifest = { slug: 'ai-classify', name: 'ai-classify', description: 'x', author: 'recued', kind: 'ai', category: 'ai', risk_tier: 'read', input: {}, output: {} } as IngredientManifest;
  const result = await executeLLM(manifest, input, { config, adapters: () => ({ provider: 'openai', complete }) as unknown as LLMAdapter, quota: createQuotaTracker(),
    tabProbe: async () => new Set(), ownerClock });
  return { result, read: JSON.stringify(complete.mock.calls[0]![1]) };
};

it('a list\'s rows go on with the numbers they had, and are told apart by theirs', async () => {
  const rows = [{ ts: AFTERNOON, due_at: AFTERNOON, text: 'Send the offer' }];
  const input = { 'llm.data': rows, 'llm.id_field': 'ts', 'llm.categories': ['open', 'done'] };
  const says = JSON.stringify([{ ts: AFTERNOON, category: 'open', confidence: 1, reasoning: 'Not sent.' }]);
  const { result, read } = await run(input, says, { time_zone: 'Europe/Berlin' });
  expect(read).toContain('2026-12-31T15:05:00+01:00');
  expect(read).toContain(String(AFTERNOON));
  expect(result).toEqual([{ ...rows[0], category: 'open', confidence: 1, reasoning: 'Not sent.' }]);
  // Without a clock (Chat, which writes its times itself) nothing is touched.
  expect((await run(input, says, undefined)).read).not.toContain('2026-12-31');
});
