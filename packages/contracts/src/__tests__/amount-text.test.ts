/** Until 2026-12-24 every amount a recipe showed had a dollar sign, also one in euros. */
import { describe, expect, it } from 'vitest';

import { amountIn, amountText, currencyDecimals, currencyIn, isCurrencyDeclaration, resolveValue, type NamespaceStores } from '../index.js';

const NBSP = '\u00a0';
const stores = (currency: unknown, step: Record<string, unknown> = {}): NamespaceStores =>
  ({ vault: {}, config: {}, context: {}, meta: currency === undefined ? {} : { currency }, step }) as NamespaceStores;

describe('an amount with the sign of its own currency', () => {
  it('writes the whole amount as its currency does', () => {
    expect(amountText(1234.5, 'EUR')).toBe('€1,234.50');
    expect(amountText(1234.5, 'JPY')).toBe('¥1,235');
    expect(amountText(-500, 'GBP')).toBe('-£500.00');
    expect(amountText(950, 'CHF')).toBe(`CHF${NBSP}950.00`);
  });

  it('⛔ never writes "$" for a currency it does not know; one nobody asked about is in dollars, as always', () => {
    for (const unknown of [null, '', 'euro', 'XX']) {
      expect(amountText(1234.5, unknown)).toBe('1,234.50');
      expect(currencyDecimals(unknown)).toBe(2);
    }
    expect(amountText(1234.5)).toBe('$1,234.50');
  });

  it('reads an amount given as text, also one with its thousands set apart; "1,234" alone may be one and a bit', () => {
    expect(['1234.5', '1,234.50', '-12,345,678.90', 7].map(amountIn)).toEqual([1234.5, 1234.5, -12345678.9, 7]);
    expect(['1,234', '1.234,50', '12,34.50', 'EUR 5'].map(amountIn)).toEqual([NaN, NaN, NaN, NaN]);
    expect(resolveValue('{{step.total:currency}} due', stores('GBP', { total: '1,234.50' }))).toBe('£1,234.50 due');
  });

  it('gives the decimals each currency uses', () => {
    expect([currencyDecimals('EUR'), currencyDecimals('JPY')]).toEqual([2, 0]);
  });
});

describe('the currency a recipe says its amounts are in', () => {
  it('is a code, or one reference to where the run finds it', () => {
    expect(currencyIn(stores('EUR'))).toBe('EUR');
    expect(currencyIn(stores('{{step.hubspot_account.result.companyCurrency}}', { hubspot_account: { result: { companyCurrency: 'SEK' } } }))).toBe('SEK');
    expect(['EUR', '{{step.currency}}', '{{ step.currency }}'].every(isCurrencyDeclaration)).toBe(true);
    expect(['', 'euro', '{{step.a}}{{step.b}}', 'in {{step.a}}', '{{step.a:currency}}', '{{step.a|number}}', 978, null].some(isCurrencyDeclaration)).toBe(false);
  });

  it('⛔ is unknown, not dollars, when the run could not find out; a recipe that says nothing has none', () => {
    const asked = '{{step.hubspot_account.result.companyCurrency}}';
    for (const step of [{}, { hubspot_account: null }, { hubspot_account: { result: {} } }, { hubspot_account: { result: { companyCurrency: 'crowns' } } }]) {
      expect(currencyIn(stores(asked, step))).toBeNull();
    }
    expect(currencyIn(stores('the usual'))).toBeNull();
    expect(currencyIn(stores(undefined))).toBeUndefined();
  });

  it('is the one its texts are written in', () => {
    const text = 'Open: {{step.total:currency}}';
    expect(resolveValue(text, stores('{{step.code}}', { total: '12000', code: 'EUR' }))).toBe('Open: €12,000.00');
    expect(resolveValue(text, stores('{{step.code}}', { total: '12000', code: null }))).toBe('Open: 12,000.00');
    expect(resolveValue(text, stores(undefined, { total: '12000' }))).toBe('Open: $12,000.00');
  });
});
