// 2026-12-21 — a table step reads from a row offset: the `from` a cut capture's `next_step` carries.
import { describe, expect, it } from 'vitest';
import { browserActReadsOnly, parseBrowserActSteps } from '../browser-act.js';
import { BRIDGE_TABLE_OUTPUT_KEYS } from '../bridge.js';

describe('a table step read from a row offset', () => {
  it('takes from as the rows to skip on a plain table read, and drops 0, the plain read', () => {
    const parsed = parseBrowserActSteps([{ do: 'table', from: 500 }, { do: 'table', ref: 'e12', from: 0 }]);
    expect(parsed.ok && parsed.steps).toEqual([{ do: 'table', from: 500 }, { do: 'table', ref: 'e12' }]);
    expect(parsed.ok && browserActReadsOnly(parsed.steps)).toBe(true);
  });

  it('refuses a from that is not a whole count of rows, and one on a table comparison', () => {
    for (const from of [-1, 1.5, '500', null]) {
      const parsed = parseBrowserActSteps([{ do: 'table', from }]);
      expect(parsed.ok, String(from)).toBe(false);
      expect(!parsed.ok && parsed.error).toContain('next_step');
    }
    expect(parseBrowserActSteps([{ do: 'table', ref: 'e12', from: 500, choices: [{ ref: 'e13' }] }]).ok).toBe(false);
  });

  it('expects where the next rows start in every table answer', () => {
    expect(BRIDGE_TABLE_OUTPUT_KEYS).toEqual(expect.arrayContaining(['from', 'next_from']));
  });
});
