// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-6-case-lookup-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';
import { AI_AUTOMATION_LOOKUP_WORDS } from '@recued/contracts';
import { createAiAutomationService } from '../ai-automation/ai-automation-service.js';
import { ORDERS, turn } from './fixtures/d410-case-lookup.js';

describe('D-410 slice 6, part 2 — the service, before the gate', () => {
  const service = (sender = 'Ana Ortiz <ANA@Example.com>') => createAiAutomationService({
    store: { details: async (case_id: string) => (case_id === 'case_1' ? { sender, slug: 'work', thread_id: null, variables: {} } : null) },
  } as never);

  it('checks a lookup against the turn\'s reach and passes its name and cursor alone; the gate writes the query', async () => {
    const prepare = (args: unknown, reach: object | null = { lookups: [ORDERS] }) => service().prepareCall({
      source: turn(reach ?? undefined), tool_name: 'case.lookup', args, attached: [] });
    expect(await prepare({ lookup: 'shopify_orders', query: 'email:bob@example.com' }))
      .toEqual({ ok: true, args: { lookup: 'shopify_orders' }, terms: [{ term: 'look_draft' }], settles: '' });
    expect(await prepare({ lookup: 'shopify_orders', cursor: 'c1' })).toMatchObject({ ok: true, args: { lookup: 'shopify_orders', cursor: 'c1' } });
    expect(await prepare({ lookup: 'shopify_orders' }, null)).toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_LOOKUP_WORDS.unknown });
    expect(await prepare({ lookup: 'shopify_orders', cursor: 'a b' })).toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_LOOKUP_WORDS.bad_cursor });
  });

  it('gives the gate the case\'s sender, bare, and nothing for a case it does not hold', async () => {
    expect(await service().senderOf('case_1')).toBe('ana@example.com');
    expect(await service().senderOf('case_2')).toBeUndefined();
  });

  it('D-428 §5.3 — names a case\'s newest email, and whether one in it failed its sender check; none for a comment\'s case', () => {
    const emails: Record<string, object> = { case_1: { slug: 'work', record_id: 'mail:2', at: 2 }, case_2: { slug: 'work', record_id: 'mail:3', at: 3 } };
    const held = createAiAutomationService({ store: {
      caseById: (case_id: string) => (case_id === 'gone' ? null : { case_id, forged: case_id === 'case_2' }),
      newestMessageOf: (case_id: string) => emails[case_id] ?? null,
    } } as never);
    expect(['case_1', 'case_2', 'of-a-comment', 'gone'].map((case_id) => held.caseEmail(case_id))).toEqual([
      { forged: false, email: { slug: 'work', record_id: 'mail:2' } }, { forged: true, email: { slug: 'work', record_id: 'mail:3' } }, undefined, undefined]);
  });
});
