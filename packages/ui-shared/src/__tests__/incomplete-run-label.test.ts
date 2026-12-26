/** What a run that went to its end but not with all of its items is called (`incomplete-run-label.ts`). */

import { describe, expect, it } from 'vitest';
import type { RunNeed, ServerExecuteResponse } from '@recued/contracts';

import { incompleteRunLabel } from '../incomplete-run-label.js';

const NEED: RunNeed = { kind: 'switch', step_id: 'task', ingredient_id: 'opencode', operation_id: 'opencode.task', went_on: true };

const run = (
  loops: ReadonlyArray<readonly [items: number, failed: number]>,
  over: Partial<Pick<ServerExecuteResponse, 'success' | 'run_needs'>> = {},
) => ({
  success: true,
  steps: [
    { id: 'read', type: 'connector', skipped: false, duration_ms: 1, error: null },
    ...loops.map(([items, failed], index) => ({
      id: `loop-${index}`, type: 'connector', skipped: false, duration_ms: 1, error: null, foreach: { items, failed },
    })),
  ],
  ...over,
});

describe('incompleteRunLabel', () => {
  it('every item failed: said so, whether or not the server knows what they needed', () => {
    expect(incompleteRunLabel(run([[2, 2]]))).toBe('All items failed');
    expect(incompleteRunLabel(run([[2, 2], [3, 3]], { run_needs: [NEED] }))).toBe('All items failed');
  });

  it('some failed, and the server names what one of them needed: a partial result', () => {
    expect(incompleteRunLabel(run([[5, 0], [2, 2]], { run_needs: [NEED] }))).toBe('Partial result');
  });

  it('⛔ some failed and nothing names a need: complete, since a failed item can be an answer the recipe plans for', () => {
    // "Check certificates": one that is not good for 30 more days is an item that failed.
    expect(incompleteRunLabel(run([[5, 2], [2, 0]]))).toBeNull();
    expect(incompleteRunLabel(run([[5, 2]], { run_needs: [] }))).toBeNull();
  });

  it('a need of something that is no item, a run with no loop, one with no items, and a failed run: not its to say', () => {
    expect(incompleteRunLabel(run([[5, 0]], { run_needs: [NEED] }))).toBeNull();
    expect(incompleteRunLabel(run([], { run_needs: [NEED] }))).toBeNull();
    expect(incompleteRunLabel(run([[0, 0]]))).toBeNull();
    expect(incompleteRunLabel(run([[2, 2]], { success: false, run_needs: [NEED] }))).toBeNull();
  });
});
