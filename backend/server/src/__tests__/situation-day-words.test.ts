import { describe, expect, it } from 'vitest';
import { dayWords, isOnWords, withDaysInWords } from '../situations/day-words.js';

describe('the days a message names', () => {
  it('writes a day within half a year as its weekday and date, and one further off with its year', () => {
    expect(dayWords('2026-12-29', '2026-12-24')).toBe('Tue 29 Dec');
    expect(dayWords('2026-12-01', '2026-12-24')).toBe('Tue 1 Dec');
    expect(dayWords('2027-06-24', '2026-12-24')).toBe('Thu 24 Jun');
    expect(dayWords('2027-06-25', '2026-12-24')).toBe('25 Jun 2027');
    expect(dayWords('2026-06-23', '2026-12-24')).toBe('23 Jun 2026');
    // What is no day is left as it came.
    expect(dayWords('next spring', '2026-12-24')).toBe('next spring');
  });
  it('says in a sentence when an occasion is', () => {
    expect(['2026-12-24', '2026-12-25', '2027-01-02', '2027-12-24'].map(day => isOnWords(day, '2026-12-24')))
      .toEqual(['is today', 'is tomorrow', 'is on Saturday 2 January', 'is on 24 Dec 2027']);
  });
  it('puts the days inside Recued’s own words into words, and leaves a longer number alone', () => {
    expect(withDaysInWords('issued 2017-01-20; needs one issued after 2017-02-14')).toBe('issued 20 Jan 2017; needs one issued after 14 Feb 2017');
    expect(withDaysInWords('order 2026-12-24-001, ref A2026-12-24, day 2026-13-45')).toBe('order 2026-12-24-001, ref A2026-12-24, day 2026-13-45');
  });
});
