import { describe, expect, it } from 'vitest';
import { isShortPursuit } from '../yours/pursuit-short.js';

describe('D-342 §109 — planning a short pursuit on the owner’s calendar', () => {
  it('includes today and day 27, even across a leap day, but stops at four weeks', () => {
    const today = '2028-02-15';
    expect(isShortPursuit(today, '2028-02-14')).toBe(false);
    expect(isShortPursuit(today, today)).toBe(true);
    expect(isShortPursuit(today, '2028-03-13')).toBe(true);
    expect(isShortPursuit(today, '2028-03-14')).toBe(false);
  });

  it('needs two real calendar days, including when a date is cleared or incomplete', () => {
    expect(isShortPursuit('2027-02-28', '')).toBe(false);
    expect(isShortPursuit('2027-02-28', '2027-02-29')).toBe(false);
    expect(isShortPursuit('', '1970-01-02')).toBe(false);
  });
});
