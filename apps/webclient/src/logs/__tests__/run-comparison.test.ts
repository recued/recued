import type { RunAuditSummary, RunFeedRow, RunGatewayCallTraceEntry } from '@recued/contracts';
import { expect, it } from 'vitest';
import { compareGatewayOperations, isEarlierSuccessfulRun, matchesComparisonBaseline } from '../run-comparison.js';

const call = (commit_id: string, tool: string, changes: Partial<RunGatewayCallTraceEntry> = {}): RunGatewayCallTraceEntry => ({
  commit_id, tool, ingredient: 'inventory', kind: 'action', verdict: 'succeeded', decision: 'allowed', dispatched_at: 10, ...changes,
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
