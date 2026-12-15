import { describe, expect, it } from 'vitest';
import { readBrowserChoiceTable } from '../bridges/browser-choice-table.js';

async function compare(quote: (checked: boolean, writes: number) => string, column = 'Total', order: 'min' | 'max' = 'max') {
  let checked = false;
  const writes: boolean[] = [];
  const result = await readBrowserChoiceTable({
    choices: [{ ref: 'e1' }], choose: { column, order },
    inspect: async () => ({ control_evidence: { scope: 'region', complete: true, note: '', items: [{
      ref: 'e1', label: 'Coverage', kind: 'checkbox', native: true, disabled: false, checked,
      action: { do: 'type' }, value_kind: 'true_or_false',
    }] } }),
    fill: async (_target, value) => {
      if (typeof value !== 'boolean') throw new Error('Unexpected choice value');
      writes.push(value);
      checked = value;
    },
    capture: async () => ({ truncated: false, columns: ['Coverage', 'Total'],
      rows: [[checked ? 'Included' : 'Excluded', quote(checked, writes.length)]] }),
    assertActive: () => undefined,
  });
  return { result, writes, checked };
}

describe('choosing a verified result from a table comparison', () => {
  it.each(['min', 'max'] as const)('selects the %s with exact localized currency evidence', async order => {
    const scores = ['1\u202f950,00\u00a0€', '1\u202f250,00\u00a0€'];
    const { result, writes, checked } = await compare(value => scores[Number(value)]!, 'Total', order);
    const highest = order === 'max';
    expect(result.failure).toBeUndefined();
    expect(result.configurations.map(item => item.rows[0]?.[1])).toEqual(scores);
    expect(result.selected).toEqual({ index: highest ? 0 : 1, values: [!highest], tied: 1 });
    expect(writes).toEqual(highest ? [true, false] : [true]);
    expect(checked).toBe(!highest);
  });

  it('reports ties and selects the first visited matching state', async () => {
    const { result, writes } = await compare(() => '$42.00');
    expect(result.selected).toEqual({ index: 0, values: [false], tied: 2 });
    expect(writes).toEqual([true, false]);
  });

  it('refuses an unobserved ranking column before changing any choices', async () => {
    const { result, writes } = await compare(() => '$42.00', 'Missing');
    expect(result.failure?.error).toMatchObject({ message: expect.stringContaining('unique matching header') });
    expect(writes).toEqual([]);
  });

  it('retains observed rows when a winner cannot be established or verified', async () => {
    const ambiguous = await compare(value => value ? '1,234 €' : '2,345 €');
    expect(ambiguous.result.failure?.error).toMatchObject({ message: expect.stringContaining('ambiguous numbers') });
    expect(ambiguous.result.configurations).toHaveLength(2);
    expect(ambiguous.result.selected).toBeUndefined();
    expect(ambiguous.writes).toEqual([true]);

    const changed = await compare((value, writes) => value ? '$20.00' : writes ? '$30.00' : '$40.00');
    expect(changed.result.failure?.error).toMatchObject({ message: expect.stringContaining('no longer shows the same result row') });
    expect(changed.result.selected).toBeUndefined();
    expect(changed.result.configurations[0]?.rows).toEqual([['Excluded', '$40.00']]);
  });
});
