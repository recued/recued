import { describe, expect, it } from 'vitest';
import { amount_text } from '../amount.js';
import { map } from '../collection.js';
import { getTransform } from '../index.js';
import { ctx } from './helpers.js';

const text = (params: Record<string, unknown>): unknown => amount_text(params, ctx());
const total = (rows: unknown[], more: object = {}): unknown =>
  text({ array: rows, amount_field: 'due.total', currency_field: 'currency', ...more });
const row = (amount: unknown, currency?: string) => ({ due: { total: amount }, currency });

describe('amount_text', () => {
  it('writes one amount in its currency, and without a sign when that is not known', () => {
    expect(text({ amount: 1250, currency: 'EUR' })).toBe('€1,250.00');
    expect(text({ amount: '1250.5', currency: 'usd' })).toBe('$1,250.50');
    expect(text({ amount: 1250, currency: undefined })).toBe('1,250.00');
    expect(text({ amount: '', currency: 'EUR' })).toBeNull();
  });

  it('reads an amount in the smallest unit by its currency: cents, none in yen, thousandths in Kuwaiti dinars', () => {
    const minor = (currency: string): unknown => text({ amount: 125000, currency, unit: 'minor' });
    expect([minor('usd'), minor('JPY'), minor('KWD')]).toEqual(['$1,250.00', '¥125,000', 'KWD\u00a0125.000']);
  });

  it('reads a currency the way its service counts it: Stripe sends ISK 1,250 as 125000', () => {
    const decimals = { ISK: 2, MGA: 0 };
    const minor = (currency: string): unknown => text({ amount: 125000, currency, unit: 'minor', decimals });
    expect([minor('isk'), minor('MGA'), minor('EUR')]).toEqual(['ISK\u00a01,250', 'MGA\u00a0125,000', '€1,250.00']);
    expect(total([row(125000, 'isk'), row(125000, 'jpy')], { unit: 'minor', decimals })).toBe('ISK\u00a01,250 + ¥125,000');
  });

  it('totals a list, and never adds two currencies together', () => {
    expect(total([row(1000, 'EUR'), row('250', 'EUR'), row(null, 'EUR')])).toBe('€1,250.00');
    expect(total([row(1250, 'EUR'), row(300, 'USD'), row(50, 'USD')])).toBe('€1,250.00 + $350.00');
    expect(total([row(1250, 'EUR'), row(-12, 'USD')])).toBe('€1,250.00 - $12.00');
    expect(total([row(125000, 'eur'), row(300, 'jpy')], { unit: 'minor' })).toBe('€1,250.00 + ¥300');
  });

  it('takes the currency it is given for records that name none, also for an empty list', () => {
    expect(total([row(100), row(5, 'EUR')], { currency: 'GBP' })).toBe('£100.00 + €5.00');
    expect([total([], { currency: 'GBP' }), total([])]).toEqual(['£0.00', '0.00']);
  });

  it('⛔ gives no total rather than one that leaves out an amount it cannot read', () => {
    expect(total([row(100, 'EUR'), row('about 50', 'EUR')])).toBeNull();
  });

  it('writes each row\'s own amount in a `map`, nothing for a row without one', () => {
    const rows = map({
      array: [row(125000, 'USD'), row(300, 'JPY'), row(undefined, 'USD')], apply: 'amount_text', unit: 'minor',
      amount_field: 'due.total', currency_field: 'currency', output_field: 'due_text',
    }, ctx({ getTransform })) as { due_text: unknown }[];
    expect(rows.map(({ due_text }) => due_text)).toEqual(['$1,250.00', '¥300', null]);
  });
});
