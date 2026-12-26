/** D-182 — chat activity honesty: a FAILED recipe run carries a user-facing
 *  `run_failed` signal so the activity row reads as an error (not "used X ✓"),
 *  while the MODEL-facing result stays `ok: true` (the tuned anti-loop posture). */

import { describe, expect, it } from 'vitest';

import { wrapRecipeRunResult } from '../chat-tool-handlers.js';
import { toolCallProvenanceEntry } from '../chat-turn-executor.js';
import {
  stampExecuteResponseAuditRun,
  stampExecuteResponseStandingDish,
  type ExecuteResponse,
} from '../types.js';

type ProvenanceArgs = Parameters<typeof toolCallProvenanceEntry>;
const provEntry = (result: ProvenanceArgs[1]) =>
  toolCallProvenanceEntry(
    { tool: 'recipe.run', args: {} } as ProvenanceArgs[0],
    result,
    {} as ProvenanceArgs[2],
    1, // started_at
    2, // completed_at
    'sess',
    'turn',
    2, // tier_override (so the empty registry stub is never consulted)
  );

const resp = (over: Partial<ExecuteResponse>): ExecuteResponse =>
  ({ recipe_id: 'r1', success: true, errors: [], ...over }) as ExecuteResponse;

// D-346 follow-up (2026-11-08) — a failed run's needs ride to the owner's answer as fixes
// ("Reconnect …", "Turn it on"), beside what the model reads, never in it.
describe('a failed run in chat carries what it needed as fixes', () => {
  const need = { kind: 'switch' as const, step_id: 'find', ingredient_id: 'rg-catalog', operation_id: 'search', pack_slug: 'ripgrep' };

  it('as fixes beside the result, not in what the model reads', () => {
    const r = wrapRecipeRunResult(resp({
      success: false,
      errors: [{ code: 'NOT_AUTHORIZED', message: 'switched off' }] as never,
      run_needs: [need],
    }));
    expect(r).toMatchObject({ ok: true, fixes: [{ kind: 'run_need', need }] });
    expect(JSON.stringify((r as { result: unknown }).result)).not.toContain('rg-catalog');
  });

  // 2026-12-24 — a loop goes on past an item that failed, so the run went through: OpenCode was switched off, every
  // issue failed for it, and the answer offered nothing.
  it('from a run that went through, past items that needed it', () => {
    const past = { ...need, went_on: true as const };
    const r = wrapRecipeRunResult(resp({ success: true, run_needs: [past] }));
    expect(r).toMatchObject({ ok: true, fixes: [{ kind: 'run_need', need: past }] });
    expect(r.ok && r.run_failed).toBeUndefined();
    expect(JSON.stringify((r as { result: unknown }).result)).not.toContain('rg-catalog');
  });

  it('none when the run needed nothing', () => {
    const r = wrapRecipeRunResult(resp({ success: false, errors: [{ code: 'NETWORK_ERROR', message: 'x' }] as never }));
    expect('fixes' in r).toBe(false);
  });
});

describe('D-182 — wrapRecipeRunResult run_failed', () => {
  it('threads only a host-stamped durable run id outside the model-visible result', () => {
    const response = stampExecuteResponseStandingDish(stampExecuteResponseAuditRun(
      resp({ success: true }),
      'run-exact-1',
    ), 'dsh_standing_1');
    const r = wrapRecipeRunResult(response);

    expect(r.ok).toBe(true);
    expect(r.run_id).toBe('run-exact-1');
    expect(r.dish_id).toBe('dsh_standing_1');
    expect(JSON.stringify(response)).not.toContain('run-exact-1');
    expect(JSON.stringify(response)).not.toContain('dsh_standing_1');
    expect(Object.keys(response)).not.toContain('run_id');
    expect(Object.keys(response)).not.toContain('dish_id');
  });

  it('a FAILED run → ok:true (model anti-loop) + run_failed = the first error message', () => {
    const r = wrapRecipeRunResult(resp({
      success: false,
      errors: [{ message: "cli tool 'whisper' was not found", code: 'CLI_TOOL_NOT_FOUND' }],
    }));
    expect(r.ok).toBe(true);
    expect(r.ok && r.run_failed?.detail).toBe("cli tool 'whisper' was not found");
  });

  it('a failed run with no error message → a generic fallback detail', () => {
    const r = wrapRecipeRunResult(resp({ success: false, errors: [] }));
    expect(r.ok && r.run_failed?.detail).toBe('the run did not complete');
  });

  it('a SUCCESSFUL run → ok:true, NO run_failed', () => {
    const r = wrapRecipeRunResult(resp({ success: true }));
    expect(r.ok).toBe(true);
    expect(r.ok && r.run_failed).toBeUndefined();
  });

  it('a HELD run (awaiting_approval) → ok:true, NO run_failed (it has its own plan card)', () => {
    const r = wrapRecipeRunResult(resp({ success: false, awaiting_approval: true }));
    expect(r.ok).toBe(true);
    expect(r.ok && r.run_failed).toBeUndefined();
    expect(r.ok && r.run_held).toEqual({ kind: 'approval' });
  });

  it('an OWNER-cancelled run → ok:false reason run_cancelled (NOT run_failed)', () => {
    const r = wrapRecipeRunResult(resp({ success: false, run_terminated: 'killed' }), 'do-thing');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe('run_cancelled');
  });
});

describe('D-182 — persisted tool-call provenance honours run_failed (the row STICKS)', () => {
  it('a run_failed dispatch PERSISTS as status:error (not "ok") so message_complete keeps the error row', () => {
    const entry = provEntry({
      ok: true,
      result: {},
      run_failed: { detail: "cli tool 'whisper' was not found" },
    });
    expect(entry.status).toBe('error');
    expect(entry.reason).toBe('execution_error');
    expect(entry.detail).toBe("cli tool 'whisper' was not found");
    // An error row carries no result_ref (no payload to expand).
    expect(entry.result_ref).toBeUndefined();
  });

  it('an ordinary ok dispatch still persists as status:ok with a result_ref', () => {
    const entry = provEntry({
      ok: true,
      result: { rows: [] },
      run_id: 'run-logged-1',
      dish_id: 'dsh_logged_1',
    });
    expect(entry.status).toBe('ok');
    expect(entry.result_ref).toBe('sess:turn:recipe.run');
    expect(entry.run_id).toBe('run-logged-1');
    expect(entry.dish_id).toBe('dsh_logged_1');
    expect(entry).not.toHaveProperty('dish_promotable');
  });

  // D-259 §6.1 retired (2026-10-05): chat no longer offers to keep a run as a
  // dish, so no call is marked for it — a completed ad-hoc run included.
  it('marks no run for keeping as a dish, completed or held', () => {
    const completed = provEntry({
      ok: true,
      result: { rows: [] },
      run_id: 'run-promotable',
    });
    const held = provEntry({
      ok: true,
      result: { awaiting_approval: true },
      run_held: { kind: 'approval' },
      run_id: 'run-held',
    });

    expect(completed.run_id).toBe('run-promotable');
    expect(completed).not.toHaveProperty('dish_promotable');
    expect(held.run_id).toBe('run-held');
    expect(held).not.toHaveProperty('dish_promotable');
  });

  it('a failed/cancelled dispatch keeps its durable addresses and detail', () => {
    const entry = provEntry({
      ok: false,
      reason: 'run_cancelled',
      detail: 'the owner stopped it',
      run_id: 'run-logged-2',
      dish_id: 'dsh_logged_2',
    });
    expect(entry).toMatchObject({
      status: 'error',
      reason: 'run_cancelled',
      detail: 'the owner stopped it',
      run_id: 'run-logged-2',
      dish_id: 'dsh_logged_2',
    });
  });
});
