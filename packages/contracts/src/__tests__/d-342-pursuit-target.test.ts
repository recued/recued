/** D-342 §56 slice 1 (2026-12-11; the owner: "is it a raw string for a pursuit like running 100m at 9..65s, in this case
 *  even seconds matter … there's no coverage or pattern/format of what units pursuits may be using?", then "so now we
 *  have two patterns: total, best?") — a pursuit's target read as a number and what it measures, the one reading the
 *  server's pace and the page's words share. Where it stands against the progress is the server's
 *  (`d-342-pursuit-pace.test.ts`). */

import { describe, expect, it } from 'vitest';

import { pursuitAmountIn, pursuitAmountSaid, pursuitTargetInOneGo, pursuitTargetKind, readPursuitAmount } from '../pursuit-target.js';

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

  it('reads a time, a distance or a weight with words of how or of what after it in its unit, and keeps any other words', () => {
    // 2026-12-19 (case 1: "5 km without stopping" was 5 of "km without stopping", which no progress in km met).
    expect(readPursuitAmount('5 km without stopping')).toEqual({ value: 5, unit: 'km' });
    expect(readPursuitAmount('30 minutes without a break')).toEqual({ value: 30, unit: 'minutes' });
    expect(readPursuitAmount('10 km non-stop')).toEqual({ value: 10, unit: 'km' });
    expect(readPursuitAmount('2 hours of practice')).toEqual({ value: 2, unit: 'hours' });
    expect(readPursuitAmount('21.1 km long run')).toEqual({ value: 21.1, unit: 'km' });
    // A rate, a change or a comparison changes what the number counts: kept as written, so no progress in km meets it.
    expect(readPursuitAmount('5 km a week')).toEqual({ value: 5, unit: 'km a week' });
    expect(readPursuitAmount('2 hours of practice a week')).toEqual({ value: 2, unit: 'hours of practice a week' });
    expect(readPursuitAmount('10 kg lighter')).toEqual({ value: 10, unit: 'kg lighter' });
    expect(readPursuitAmount('5 km more')).toEqual({ value: 5, unit: 'km more' });
    // Other words keep the unit as written, as before: what it counts is theirs.
    expect(readPursuitAmount('20 units of the course')).toEqual({ value: 20, unit: 'units of the course' });
    expect(pursuitAmountIn(3, 'km', readPursuitAmount('5 km without stopping')!.unit)).toBe(3);
    expect(pursuitAmountIn(3, 'km', readPursuitAmount('5 km a week')!.unit)).toBeUndefined();
  });

  it('reads the words of how after a comma, a semicolon or a dash, or in brackets, as after a space', () => {
    // 2026-12-22 (case 1's year 2: "21.1 km, without stopping" was 21.1 of "km, without stopping": no pace).
    for (const words of ['21.1 km, without stopping', '21.1 km; non-stop', '21.1 km — without stopping',
      '21.1 km–in one go', '21.1 km - without a break', '21.1 km (without stopping)', '21.1 km, long run']) {
      expect(readPursuitAmount(words), words).toEqual({ value: 21.1, unit: 'km' });
    }
    expect(readPursuitAmount('2 hours, of practice')).toEqual({ value: 2, unit: 'hours' });
    // A rate, a change or a comparison there is kept as written, as after a space; so are any other unit's words.
    expect(readPursuitAmount('5 km, a week')).toEqual({ value: 5, unit: 'km, a week' });
    expect(readPursuitAmount('10 kg (lighter)')).toEqual({ value: 10, unit: 'kg (lighter)' });
    expect(readPursuitAmount('5 km — more')).toEqual({ value: 5, unit: 'km — more' });
    expect(readPursuitAmount('20 units, of the course')).toEqual({ value: 20, unit: 'units, of the course' });
    expect(pursuitAmountIn(3, 'km', readPursuitAmount('21.1 km, without stopping')!.unit)).toBe(3);
    expect(pursuitAmountIn(3, 'km', readPursuitAmount('5 km, a week')!.unit)).toBeUndefined();
  });

  it('tells a target done in one go: one effort, a best, which does not add up', () => {
    // 2026-12-22 (case 1's year 2, its ninth run: "21.1 km, without stopping" kept as a total, its runs at 1.2 km).
    for (const words of ['21.1 km without stopping', '21.1 km, without stopping', '5 km non-stop', '10 km in one go',
      '30 minutes without a break', '2 h (continuously)']) {
      expect(pursuitTargetInOneGo(words), words).toBe(true);
    }
    for (const words of ['21.1 km', '2 hours of practice', '21.1 km long run', '5 km a week',
      '20 units without stopping', 'without stopping', '100 m in 9.65 s']) {
      expect(pursuitTargetInOneGo(words), words).toBe(false);
    }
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

  // 2026-12-24 (D-342 §102) — what a session on record says was done, for the way back after a long break.
  it('reads the amount some words say was done: the first in the unit\'s measure, in that unit', () => {
    expect(pursuitAmountSaid('Ran 3 km of the planned 10 km, my first since the ankle', 'km')).toBe(3);
    expect(pursuitAmountSaid('Easy 5k at 09:00 round the park', 'km')).toBe(5);
    expect(pursuitAmountSaid('Ran 13.5km with the club', 'km')).toBe(13.5);
    expect(pursuitAmountSaid('Ran 13,5 km with the club', 'km')).toBe(13.5);
    expect(pursuitAmountSaid('Swam 1,500 m', 'km')).toBe(1.5);
    expect(pursuitAmountSaid('Ran 5 miles', 'km')).toBe(8.04672);
    expect(pursuitAmountSaid('Two laps, then 2 x 5 km', 'km')).toBe(5);
    expect(pursuitAmountSaid('Read 20 pages', 'page')).toBe(20);
    expect(pursuitAmountSaid('Ran 5 km in 31 minutes', 'min')).toBe(31);
  });

  it('reads a time said in parts as one, and nothing where the words name no amount in the measure', () => {
    expect(pursuitAmountSaid('Held a plank for 2 min 10 s', 's')).toBe(130);
    expect(pursuitAmountSaid('Played for 1 hour 45 minutes', 'min')).toBe(105);
    expect(pursuitAmountSaid('Played 1h and 5m, then scales', 'min')).toBe(65);
    expect(pursuitAmountSaid('Played 1 hour, 5 minutes, 30 seconds', 's')).toBe(3930);
    // A distance after a time is not part of it, nor is a time as long or longer.
    expect(pursuitAmountSaid('Ran for 40 minutes 5 km from home', 'min')).toBe(40);
    expect(pursuitAmountSaid('Rowed 20 minutes 1 hour after lunch', 'min')).toBe(20);
    // The time of day, a count of steps, a pace and a number of something else are no distance or time done.
    expect(pursuitAmountSaid('Ran with the club at 08:00', 'km')).toBeUndefined();
    expect(pursuitAmountSaid('Ran with the club at 08:00', 'min')).toBeUndefined();
    expect(pursuitAmountSaid('Walked 10k steps', 'km')).toBeUndefined();
    expect(pursuitAmountSaid('Kept to 7:30 min/km', 'min')).toBeUndefined();
    expect(pursuitAmountSaid('Did the ankle exercises, 3 sets of 15', 'km')).toBeUndefined();
    expect(pursuitAmountSaid('', 'km')).toBeUndefined();
  });

  it('is a total unless it says it is a best', () => {
    expect(pursuitTargetKind({ target_kind: 'best' })).toBe('best');
    expect(pursuitTargetKind({ target_kind: 'total' })).toBe('total');
    expect(pursuitTargetKind({ target_kind: 'fastest' })).toBe('total');
    expect(pursuitTargetKind({})).toBe('total');
    expect(pursuitTargetKind(undefined)).toBe('total');
  });
});
