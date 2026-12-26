/** 2026-12-25 — an AI read a rent as the store keeps it, "850.0000", and said it so. Its amounts are shortened where a
 *  result reaches an AI; every other figure stays to the letter. */
import { describe, expect, it } from 'vitest';

import { amountsForAgent } from '../agent-amounts.js';
import { withoutRenderAlias } from '../run-result-agent-projection.js';

const run = (...render: unknown[]) => ({ recipe_id: 'r', success: true, output: { render } });
const read = (...render: unknown[]) => (amountsForAgent(run(...render)) as ReturnType<typeof run>).output.render;

describe('an amount as an AI reads it', () => {
  it('is shortened on a card, in a record, and in the rows of a table', () => {
    expect(read(
      { type: 'summary', data: { fields: [{ label: 'Charged', value: '850.0000', format: 'currency' }, { label: 'Hours', value: '1.5000', format: 'number' }] } },
      { type: 'record_fields', data: { rent: '900.5000' }, record_fields: { fields: [{ key: 'rent', kind: 'decimal', value: '900.5000' }] } },
      { type: 'table', data: [{ amount: '-0.1250' }], record_columns: { columns: [{ field: 'amount', kind: 'decimal' }] } },
      { type: 'table', data: { columns: [{ field: 'line.total', format: 'currency' }], rows: [{ line: { total: '20.1234' } }, { line: { total: '0.0000' } }] } },
    )).toEqual([
      { type: 'summary', data: { fields: [{ label: 'Charged', value: '850.00', format: 'currency' }, { label: 'Hours', value: '1.50', format: 'number' }] } },
      { type: 'record_fields', data: { rent: '900.50' }, record_fields: { fields: [{ key: 'rent', kind: 'decimal', value: '900.50' }] } },
      { type: 'table', data: [{ amount: '-0.125' }], record_columns: { columns: [{ field: 'amount', kind: 'decimal' }] } },
      { type: 'table', data: { columns: [{ field: 'line.total', format: 'currency' }], rows: [{ line: { total: '20.1234' } }, { line: { total: '0.00' } }] } },
    ]);
  });

  it('the raw rows beside a table are shortened under the same name, and only there', () => {
    const row = { rent: '850.0000', number: '2026.1200', note: '1.2500', _record: { entity: 'contract', version: 7 } };
    expect(read({ type: 'filter', data: [row] }, { type: 'table', data: { rows: [] }, record_columns: { columns: [{ field: 'rent', kind: 'decimal' }] } })[0])
      .toEqual({ type: 'filter', data: [{ ...row, rent: '850.00' }] });
  });

  it('⛔ a figure from a page or a file stays to the letter', () => {
    const page = run({ type: 'table', data: { columns: [{ field: 'rate', label: 'Rate' }], rows: [{ rate: '1.2500' }] } }, { type: 'json', data: { version: '10.0000' } });
    expect(amountsForAgent(page)).toBe(page);
    for (const other of [null, undefined, 'text', 7, [1], {}, { output: 'x' }, { output: { render: 'x' } }]) expect(amountsForAgent(other)).toBe(other);
  });

  it('is what every AI reads, and the result itself keeps what is stored', () => {
    const card = { type: 'summary', data: { fields: [{ label: 'Rent', value: '850.0000', format: 'currency' }] } };
    const result = { ...run(card), output: { render: [card], sidebar: [card] } };
    expect(JSON.stringify(withoutRenderAlias(result))).toContain('"value":"850.00"');
    expect(card.data.fields[0]!.value).toBe('850.0000');
  });

  it('the short form is how the long one begins, so a check that looks for it in the stored result finds it', () => {
    for (const stored of ['850.0000', '900.5000', '0.1250', '20.1234', '-3.0100']) {
      const [card] = read({ fields: [{ value: stored, format: 'currency' }] }) as [{ fields: [{ value: string }] }];
      expect(stored.startsWith(card.fields[0].value)).toBe(true);
      expect(Number(card.fields[0].value)).toBe(Number(stored));
    }
  });
});
