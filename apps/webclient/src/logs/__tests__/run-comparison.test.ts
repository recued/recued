import type { RunAuditSummary, RunFeedRow, RunGatewayCallTraceEntry } from '@recued/contracts';
import { expect, it } from 'vitest';
import { compareGatewayOperations, compareRunWork, isEarlierSuccessfulRun, matchesComparisonBaseline } from '../run-comparison.js';

const call = (commit_id: string, tool: string, changes: Partial<RunGatewayCallTraceEntry> = {}): RunGatewayCallTraceEntry => ({
  commit_id, tool, ingredient: 'inventory', kind: 'action', verdict: 'succeeded', decision: 'allowed', dispatched_at: 10, ...changes,
});

it('distinguishes a drop to zero attempts, changed branches and AI usage even with identical call outcomes', () => {
  const run = (items: number, skipped: string[], stop: string | null, tokens: number) => ({
    run_yield: { steps_run: 6, steps_skipped: skipped.length, skipped_step_ids: skipped, items_total: items, items_failed: 0, stopped_at: stop },
    total_usage: { input_tokens: tokens - 100, output_tokens: 100, total_tokens: tokens, cache_read_input_tokens: 500 },
  });
  const earlier = run(40, ['notify'], null, 4200);
  const later = run(0, ['save'], 'no_stock', 18600);
  const { rows, summary } = compareRunWork(earlier, later);
  expect(summary).toContain('40');
  expect(rows).toEqual(expect.arrayContaining([
    { label: 'Items attempted', earlier: '40', later: '0' },
    { label: 'Recorded skipped steps', earlier: 'notify', later: 'save' },
    { label: 'Stopped early', earlier: 'No', later: 'At no_stock' },
    { label: 'AI tokens', earlier: (4200).toLocaleString(), later: (18600).toLocaleString() },
  ]));
  expect(compareRunWork(earlier, earlier).summary).toBeUndefined();
});

it('keeps missing or inconsistent tallies separate from measured zero and an explicit no stop', () => {
  const run_yield = { steps_run: 4, steps_skipped: 1, items_total: 0, items_failed: 0 };
  const older = { run_yield: { ...run_yield, items_total: 22 } };
  const invalid = { run_yield: { ...run_yield, items_failed: 3 } };
  expect(compareRunWork(older, invalid)).toEqual(compareRunWork(older, {}));
  expect(compareRunWork(older, invalid).summary).toBeUndefined();
  const { rows } = compareRunWork(older, { run_yield: { ...run_yield, stopped_at: null, skipped_step_ids: ['notify'] },
    total_usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } });
  expect(rows).toEqual(expect.arrayContaining([
    { label: 'Stopped early', earlier: undefined, later: 'No' },
    { label: 'Recorded skipped steps', earlier: undefined, later: 'notify' },
    { label: 'AI tokens', earlier: undefined, later: '0' },
  ]));
});

it('compares repeated operation outcomes while ignoring dispatch order and per-run call IDs', () => {
  const earlier = [call('a1', 'read'), call('a2', 'write'), call('a3', 'write'), call('a4', 'notify')];
  const later = [call('b1', 'write', { decision: 'blocked', verdict: 'failed' }), call('b2', 'read', { dispatched_at: 50 }), call('b3', 'write')];
  expect(compareGatewayOperations(earlier, later)).toEqual([
    { tool: 'notify', ingredient: 'inventory', kind: 'action', earlier: [{ decision: 'allowed', verdict: 'succeeded', count: 1 }], later: [] },
    { tool: 'write', ingredient: 'inventory', kind: 'action', earlier: [{ decision: 'allowed', verdict: 'succeeded', count: 2 }],
      later: [{ decision: 'allowed', verdict: 'succeeded', count: 1 }, { decision: 'blocked', verdict: 'failed', count: 1 }] },
  ]);
  expect(compareGatewayOperations(earlier, earlier.map((entry, index) => ({ ...entry, commit_id: `c${index}` })).reverse())).toEqual([]);
});

it('accepts a settled successful run from the same recipe and rejects stale or ineligible evidence', () => {
  const earlier: RunFeedRow = { run_id: 'earlier', recipe_id: 'inventory', name: 'Inventory', started_at: 10, finished_at: 20,
    duration_ms: 10, origin: { actor: 'system', label: 'system' }, status: 'succeeded', policy_result: 'allowed', links: [] };
  const later = { ...earlier, run_id: 'later', started_at: 30, finished_at: 40, status: 'failed' as const };
  const audit: RunAuditSummary = { ...earlier, recipe_hash: 'older-hash', trigger_source: 'schedule', instance_id: null, errors: [] };
  expect(isEarlierSuccessfulRun(earlier, later)).toBe(true);
  expect(matchesComparisonBaseline(earlier, audit, 'allowed', later)).toBe(true);
  expect(matchesComparisonBaseline(earlier, { ...audit, started_at: 11 }, 'allowed', later)).toBe(false);
  expect(matchesComparisonBaseline(earlier, { ...audit, recipe_id: 'different' }, 'allowed', later)).toBe(false);
  expect(matchesComparisonBaseline(earlier, audit, 'blocked', later)).toBe(false);
  expect(isEarlierSuccessfulRun({ ...earlier, started_at: 41, finished_at: 42 }, later)).toBe(false);
  expect(isEarlierSuccessfulRun({ ...earlier, run_yield: { steps_run: 1, steps_skipped: 0, items_total: 2, items_failed: 1 } }, later)).toBe(false);
});
