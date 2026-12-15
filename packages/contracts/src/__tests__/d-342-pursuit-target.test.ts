/** D-342 §56 slice 1 (2026-12-11; the owner: "is it a raw string for a pursuit like running 100m at 9..65s, in this case
 *  even seconds matter … there's no coverage or pattern/format of what units pursuits may be using?", then "so now we
 *  have two patterns: total, best?") — a pursuit's target read as a number and what it measures, the one reading the
 *  server's pace and the page's words share. Where it stands against the progress is the server's
 *  (`d-342-pursuit-pace.test.ts`). */

import { describe, expect, it } from 'vitest';

import { pursuitAmountIn, pursuitTargetKind, readPursuitAmount } from '../pursuit-target.js';

describe('2026-12-11 — a pursuit target read as a number and what it measures (D-342 §56)', () => {
  it('reads a number and what it counts', () => {
    expect(readPursuitAmount('9.65 s')).toEqual({ value: 9.65, unit: 's' });
    expect(readPursuitAmount(' 21.1 km ')).toEqual({ value: 21.1, unit: 'km' });
    expect(readPursuitAmount('21.1km')).toEqual({ value: 21.1, unit: 'km' });
    expect(readPursuitAmount('20 units')).toEqual({ value: 20, unit: 'units' });
    expect(readPursuitAmount('100 books')).toEqual({ value: 100, unit: 'books' });
    expect(readPursuitAmount('30 hours')).toEqual({ value: 30, unit: 'hours' });
  });

  it('reads a time as a clock of three parts, or in parts largest first, in its smallest part', () => {
    expect(readPursuitAmount('1:59:30')).toEqual({ value: 7170, unit: 's' });
    expect(readPursuitAmount('0:24:59.5')).toEqual({ value: 1499.5, unit: 's' });
    expect(readPursuitAmount('2h 30m')).toEqual({ value: 150, unit: 'min' });
    expect(readPursuitAmount('2H30M')).toEqual({ value: 150, unit: 'min' });
    expect(readPursuitAmount('2 hours 30 minutes')).toEqual({ value: 150, unit: 'min' });
    expect(readPursuitAmount('1 h 5 min 3 s')).toEqual({ value: 3903, unit: 's' });
    expect(readPursuitAmount('1 hr 30 secs')).toEqual({ value: 3630, unit: 's' });
    // One part alone is a number and its unit: "m" alone is metres, minutes only after hours.
    expect(readPursuitAmount('2h')).toEqual({ value: 2, unit: 'h' });
    expect(readPursuitAmount('30 m')).toEqual({ value: 30, unit: 'm' });
  });

  it('reads none it cannot read so, rather than a number with words it does not count', () => {
    for (const words of [
      // Were 100 of "m in 9.65 s", 1 of ":59:30" read by the old form, and 1 of ":59".
      '100 m in 9.65 s', '1:59', 'under 2 hours', 'Finish all 20 units of the course', 'B1', '', '1,000 pages', '20',
      // Parts smallest first, the same part twice, or a part with no unit.
      '30m 2h', '2h 2h', '2 hours 30', '1:60:00',
    ]) expect(readPursuitAmount(words), words).toBeUndefined();
  });

  it('converts a time, a distance or a weight within its measure, and nothing across them', () => {
    expect(pursuitAmountIn(1200, 'min', 'hours')).toBe(20);
    expect(pursuitAmountIn(30, 'h', 'minutes')).toBe(1800);
    expect(pursuitAmountIn(7170, 's', 'min')).toBe(119.5);
    expect(pursuitAmountIn(12, 'kilometres', 'km')).toBe(12);
    expect(pursuitAmountIn(5, 'mi', 'km')).toBe(8.04672);
    expect(pursuitAmountIn(21100, 'm', 'KM')).toBe(21.1);
    expect(pursuitAmountIn(100, 'kg', 'lb')).toBe(220.462262);
    expect(pursuitAmountIn(2, 'km', 'hours')).toBeUndefined();
    expect(pursuitAmountIn(60, 'kg', 'km')).toBeUndefined();
    expect(pursuitAmountIn(Number.NaN, 'km', 'km')).toBeUndefined();
  });

  it('matches any other unit as written, singular or plural, and not one measured', () => {
    expect(pursuitAmountIn(19, 'unit', 'units')).toBe(19);
    expect(pursuitAmountIn(3, 'Books', 'book')).toBe(3);
    expect(pursuitAmountIn(4, 'classes', 'class')).toBe(4);
    expect(pursuitAmountIn(2, 'grade levels', 'grade  level')).toBe(2);
    expect(pursuitAmountIn(7, 'lessons', 'units')).toBeUndefined();
    // "k" is not read as km: it is matched as written, and a measured unit is not.
    expect(pursuitAmountIn(5, 'k', 'km')).toBeUndefined();
    expect(pursuitAmountIn(5, 'k', 'k')).toBe(5);
    expect(pursuitAmountIn(5, '', '')).toBeUndefined();
  });

  it('is a total unless it says it is a best', () => {
    expect(pursuitTargetKind({ target_kind: 'best' })).toBe('best');
    expect(pursuitTargetKind({ target_kind: 'total' })).toBe('total');
    expect(pursuitTargetKind({ target_kind: 'fastest' })).toBe('total');
    expect(pursuitTargetKind({})).toBe('total');
    expect(pursuitTargetKind(undefined)).toBe('total');
  });
});
