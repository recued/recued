/** D-410 slice 8, part 3 — why Recued paused an AI automation (§3.6, §17): kept with the automation's settings only
 *  while it is paused, so a client that resumes it, sending the stored settings back with `paused: false`, clears the
 *  reason with them. Each kept reason paired with the same reason dropped. */
import { describe, expect, it } from 'vitest';
import { parseDishAiAutomation } from '../index.js';

const BASE = { switched_over: true, grid: { preset: 'balanced' } };
const WHY = { cause: 'payout_differs', payout_id: 'pay_1', at: 1_700_000_000_000, differs: ['amount', 'payee'] };

describe('D-410 slice 8, part 3 — the reason an automation is paused', () => {
  it('is kept while it is paused', () => {
    expect(parseDishAiAutomation({ ...BASE, paused: true, paused_why: WHY })).toEqual({
      ok: true, value: expect.objectContaining({ paused: true, paused_why: WHY }) });
  });

  it('goes when it is resumed, or was never paused, whatever it holds', () => {
    for (const paused of [false, undefined]) {
      const parsed = parseDishAiAutomation({ ...BASE, ...(paused !== undefined ? { paused } : {}), paused_why: WHY });
      expect(parsed.ok).toBe(true);
      expect(parsed.ok && parsed.value).not.toHaveProperty('paused_why');
    }
    expect(parseDishAiAutomation({ ...BASE, paused: false, paused_why: 'junk' }).ok).toBe(true);
  });

  it('is read closed while it is kept: an unknown cause, a missing payout, an unknown difference or key is refused', () => {
    const reason = (why: unknown) => { const parsed = parseDishAiAutomation({ ...BASE, paused: true, paused_why: why }); return parsed.ok ? 'ok' : parsed.reason; };
    expect(reason({ ...WHY, cause: 'the_owner_said_so' })).toMatch(/paused_why\.cause/);
    expect(reason({ ...WHY, payout_id: '' })).toMatch(/payout_id/);
    expect(reason({ ...WHY, at: 'yesterday' })).toMatch(/paused_why\.at/);
    expect(reason({ ...WHY, differs: ['fee'] })).toMatch(/paused_why\.differs/);
    expect(reason({ ...WHY, note: 'x' })).toMatch(/has no 'note'/);
    expect(reason({ cause: 'payout_differs', payout_id: 'pay_1', at: 5 })).toBe('ok');
  });
});
