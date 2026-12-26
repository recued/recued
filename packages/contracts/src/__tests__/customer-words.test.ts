/** Until 2026-12-24 a customer read "640.0000 GBP", "2026-11-10" and "2026-10-17T23:30:00.000Z". */
import { describe, expect, it } from 'vitest';

import { calendarDayWords, customerDayText, customerMomentText, exactAmountText } from '../index.js';

describe('an amount, a day and a moment as a customer reads them', () => {
  it('writes an amount as its currency does', () => {
    expect(exactAmountText('640.0000', 'GBP')).toBe('£640.00');
    expect(exactAmountText('1420.5000', 'EUR')).toBe('€1,420.50');
    expect(exactAmountText('640.0000', 'JPY')).toBe('¥640');
    expect(exactAmountText('-15.0000', 'USD')).toBe('-$15.00');
  });

  it('⛔ never rounds one, however small or long', () => {
    expect(exactAmountText('20.1234', 'GBP')).toBe('£20.1234');
    expect(exactAmountText('0.0050', 'GBP')).toBe('£0.005');
    expect(exactAmountText('9007199254740993.1234', 'GBP')).toBe('£9,007,199,254,740,993.1234');
  });

  it('leaves what is no amount or no currency as it was given', () => {
    expect(exactAmountText('640.0000', 'pounds')).toBe('640.0000 pounds');
    expect(exactAmountText('unknown', 'GBP')).toBe('unknown GBP');
  });

  it('writes a day in words, and leaves what is no day', () => {
    expect(customerDayText('2026-11-10')).toBe('10 November 2026');
    expect(customerDayText('2026-02-30')).toBe('2026-02-30');
    expect(calendarDayWords('2026-02-30')).toBeUndefined();
  });

  it('tells a moment in the zone it is given, and names the zone', () => {
    const at = Date.parse('2026-10-17T23:30:00.000Z');
    expect(customerMomentText(at, 'Europe/London')).toBe('18 October 2026 at 00:30 BST');
    expect(customerMomentText(at, 'America/Los_Angeles')).toBe('17 October 2026 at 16:30 GMT-7');
  });
});
