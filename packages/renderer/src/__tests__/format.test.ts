import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { formatCardValue, formatValue, formatDate, formatDateTime, formatRelative } from '../format.js';

describe('formatValue', () => {
  it('renders null and undefined as em-dash', () => {
    expect(formatValue(null)).toBe('—');
    expect(formatValue(undefined)).toBe('—');
  });

  it('writes yes or no on cards and in table cells even when the field asks for a number', () => {
    for (const format of [undefined, 'currency', 'number', 'percent', 'date', 'datetime', 'relative']) {
      expect([formatValue(true, format), formatValue(false, format)]).toEqual(['yes', 'no']);
      expect([formatCardValue(true, format), formatCardValue(false, format)]).toEqual(['yes', 'no']);
    }
  });

  it('applies numeric format hints', () => {
    expect(formatValue(50_000, 'currency')).toBe('$50,000.00');
    expect(formatValue(2_500_000, 'currency')).toBe('$2,500,000.00');
    expect(formatValue(0.85, 'percent')).toBe('85.0%');
    expect(formatValue(1_234_567, 'number')).toMatch(/1[,.]234[,.]567/);
  });

  it('writes a card\'s value in full, reads a number that came as text, and shows a dash for none', () => {
    expect(formatCardValue(49_882.4, 'currency')).toBe('$49,882.40');
    expect(formatCardValue('12345.6', 'currency')).toBe('$12,345.60');
    expect(formatCardValue(-500, 'currency')).toBe('-$500.00');
    expect(formatCardValue(0.625, 'percent')).toBe('62.5%');
    expect(formatCardValue(1_234_567, 'number')).toBe('1,234,567');
    for (const none of [null, undefined, '']) expect(formatCardValue(none, 'currency')).toBe('—');
    expect(formatCardValue('N/A', 'number')).toBe('N/A');
    // A field that asks for nothing, or for something unknown, reads as it always did.
    for (const format of [undefined, 'soql_string', 'constructor']) expect(formatCardValue(1200, format)).toBe('1200');
  });

  it('writes an amount in its own currency, and without a sign when nobody knows which', () => {
    expect(formatValue(49_882.4, 'currency', 'EUR')).toBe('€49,882.40');
    expect(formatValue(-2_500_000, 'currency', 'EUR')).toBe('-€2,500,000.00');
    expect(formatValue(950, 'currency', 'JPY')).toBe('¥950');
    expect(formatValue(950, 'currency', 'CHF')).toBe('CHF\u00a0950.00');
    expect(formatValue(49_882.4, 'currency', null)).toBe('49,882.40');
    expect(formatCardValue('49882.4', 'currency', 'EUR')).toBe('€49,882.40');
    expect(formatCardValue(49_882.4, 'currency', null)).toBe('49,882.40');
  });

  it('applies string-date format hints', () => {
    expect(formatValue('2026-01-15T12:00:00Z', 'date')).toMatch(/2026/);
    expect(formatValue('not-a-date', 'date')).toBe('not-a-date');
  });

  it('writes a list and a record in words, with a safe fallback', () => {
    expect(formatValue([1, 2, 3])).toBe('1, 2, 3');
    expect(formatValue([])).toBe('—');
    expect(formatValue({ a: 1 })).toBe('A: 1');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(formatValue(cyclic)).toBe('[object]');
  });

  it('returns raw strings unchanged when no hint applies', () => {
    expect(formatValue('hello')).toBe('hello');
  });
});

describe('an amount in a table', () => {
  it('keeps the whole amount, including cents and the decimals of its currency', () => {
    expect(formatValue(999, 'currency')).toBe('$999.00');
    expect(formatValue(1_500, 'currency')).toBe('$1,500.00');
    expect(formatValue(3_200_000, 'currency')).toBe('$3,200,000.00');
    expect(formatValue('1,240.11', 'currency')).toBe('$1,240.11');
    expect(formatValue('-18250.123', 'currency', 'KWD')).toBe('-KWD\u00a018,250.123');
  });

  it('reads even missing, ambiguous and non-finite values the way a card does', () => {
    for (const value of [null, undefined, '', '  ', '1,234', 'N/A', false, 0, -0, '1234.5', Infinity, -Infinity, NaN]) {
      expect(formatValue(value, 'currency', 'JPY')).toBe(formatCardValue(value, 'currency', 'JPY'));
    }
  });

  it('fits a list on one line and counts only the amounts left out', () => {
    const amounts = ['1,240.11', 18_250, 3000, 4000, 5000, 6000, 7000, 8000];
    expect(formatValue(amounts, 'currency', 'EUR')).toBe('€1,240.11; €18,250.00; €3,000.00; €4,000.00; €5,000.00; €6,000.00; €7,000.00 (+1 more)');
  });

  it('still leaves text alone in number and percent columns', () => {
    expect(formatValue('12000', 'number')).toBe('12000');
    expect(formatValue('0.85', 'percent')).toBe('0.85');
  });
});

describe('formatDate', () => {
  it('returns original string when unparseable', () => {
    expect(formatDate('definitely not a date')).toBe('definitely not a date');
  });

  it('formats ISO dates', () => {
    const out = formatDate('2026-04-21T00:00:00Z');
    expect(out).toMatch(/2026/);
    expect(out).toMatch(/Apr/);
  });
});

describe('formatRelative', () => {
  it('keeps the same wording as a card and a sentence, near and far', () => {
    const now = Date.parse('2026-04-21T12:00:00Z');
    expect(formatRelative('2026-04-20T12:00:00Z', now)).toBe('yesterday');
    expect(formatRelative('2026-04-22T12:00:00Z', now)).toBe('tomorrow');
    expect(formatRelative('2026-01-21T12:00:00Z', now)).toBe('90 days ago');
    expect(formatRelative('2024-04-21T12:00:00Z', now)).toBe('2 years ago');
  });

  it('returns original string for unparseable input', () => {
    expect(formatRelative('nope')).toBe('nope');
  });
});

describe('formatValue — epoch NUMBERS with a date hint (the 12-recipe bug)', () => {
  // Before: the number branch had no date case, so an epoch fell through to
  // String(value) and the owner saw `1751328000000` at success:true.
  it('formats a warehouse unix-ms epoch instead of printing the integer', () => {
    const out = formatValue(1783935122879, 'date');
    expect(out).not.toBe('1783935122879');
    expect(out).toMatch(/2026/);
  });

  it('formats a Stripe unix-SECONDS epoch (x1000, not 1970)', () => {
    const out = formatValue(1780825854, 'date');
    expect(out).not.toBe('1780825854');
    expect(out).toMatch(/2026/);
    expect(out).not.toMatch(/1970/);
  });

  it('handles :relative on an epoch too', () => {
    expect(formatValue(1783935122879, 'relative')).not.toBe('1783935122879');
  });

  // ZERO REGRESSION: a number that is NOT a recent timestamp keeps the exact
  // pre-existing behaviour (String(value)) — this can only improve a value that
  // renders as a bare integer today, never change one that already worked.
  it('leaves a non-timestamp number exactly as before', () => {
    expect(formatValue(1200, 'date')).toBe('1200');
    expect(formatValue(0, 'date')).toBe('0');
    expect(formatValue(86_400_000, 'date')).toBe('86400000');
  });

  it('does not touch the other number hints', () => {
    expect(formatValue(1783935122879, 'number')).toBe((1783935122879).toLocaleString());
    expect(formatValue(0.5, 'percent')).toBe('50.0%');
  });

  it('still formats an ISO string date (unchanged)', () => {
    expect(formatValue('2026-07-01', 'date')).toMatch(/2026|Jun 30/);
  });
});

describe('a date with no time is the day it names, west of UTC too', () => {
  // ⛔ Found live (2026-09-24): 2026-08-01 showed as Jul 31 in a browser in
  // California, because `new Date('2026-08-01')` is midnight UTC.
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/Los_Angeles'; });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it('the zone is west of UTC here, so the old reading was a day early', () => {
    expect(new Date('2026-08-01').getDate()).toBe(31);
  });

  it('⛔ shows 2026-08-01 as Aug 1', () => {
    expect(formatDate('2026-08-01')).toMatch(/Aug 1, 2026/);
    expect(formatValue('2026-08-01', 'date')).toMatch(/Aug 1, 2026/);
  });

  it('a datetime hint on it invents no midnight', () => {
    expect(formatDateTime('2026-08-01')).toBe(formatDate('2026-08-01'));
  });

  it('⛔ counts it from the viewer\'s today, not from this instant', () => {
    // 20:00 on Sep 25 in California is 03:00 on Sep 26 in UTC.
    const evening = new Date('2026-09-26T03:00:00Z').getTime();
    expect(formatRelative('2026-09-25', evening)).toBe('today');
    expect(formatRelative('2026-09-24', evening)).toBe('yesterday');
    expect(formatRelative('2026-09-26', evening)).toBe('tomorrow');
  });

  it('the card and table agree across a local midnight and the short spring day', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-03-08T07:55Z') }); // 23:55 on March 7
    try {
      for (const show of [formatValue, formatCardValue]) {
        expect(show('2026-03-08T06:00Z', 'relative')).toBe('today');
        expect(show('2026-03-08T08:05Z', 'relative')).toBe('tomorrow');
        expect(show(Date.parse('2026-03-09T07:00Z'), 'relative')).toBe('in 2 days');
        expect(show('2026-03-07T07:59Z', 'relative')).toBe('yesterday');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('an instant keeps its time and zone', () => {
    expect(formatDate('2026-08-01T00:00:00Z')).toMatch(/Jul 31, 2026/);
  });
});
