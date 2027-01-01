/** The `core.watch.time` window rule, shared by the server's watcher and the
 *  webclient (2026-10-05). Read on a given zone's wall clock, so a window and a
 *  cron schedule beside it mean the same 8:00. */

import { describe, expect, it } from 'vitest';

import { dayRunDone, isWithinTimeWindow, onceADayRuns, timeWindowOpenedAt, wallClockAt } from '../time-window.js';

// Monday 2026-10-05 15:30 UTC = 08:30 in Los Angeles (PDT), 21:00 in Kolkata.
const MONDAY_1530_UTC = Date.parse('2026-10-05T15:30:00Z');

describe('wallClockAt — the day, hour and minute in a zone', () => {
  it('reads the zone it is given', () => {
    expect(wallClockAt(MONDAY_1530_UTC, 'America/Los_Angeles')).toEqual({ day: 1, hour: 8, minute: 30 });
    expect(wallClockAt(MONDAY_1530_UTC, 'UTC')).toEqual({ day: 1, hour: 15, minute: 30 });
    expect(wallClockAt(MONDAY_1530_UTC, 'Asia/Kolkata')).toEqual({ day: 1, hour: 21, minute: 0 });
    // Past midnight in Tokyo: already Tuesday.
    expect(wallClockAt(MONDAY_1530_UTC, 'Asia/Tokyo')).toEqual({ day: 2, hour: 0, minute: 30 });
  });

  it('reads midnight as hour 0, never 24', () => {
    expect(wallClockAt(Date.parse('2026-10-05T07:00:00Z'), 'America/Los_Angeles').hour).toBe(0);
  });

  it("falls back to this process's zone for none, or an unknown one", () => {
    const local = new Date(MONDAY_1530_UTC);
    const own = { day: local.getDay(), hour: local.getHours(), minute: local.getMinutes() };
    expect(wallClockAt(MONDAY_1530_UTC)).toEqual(own);
    expect(wallClockAt(MONDAY_1530_UTC, 'Not/AZone')).toEqual(own);
  });
});

describe('isWithinTimeWindow — the watcher\'s rule', () => {
  const at = (day: number, hour: number) => ({ day, hour });

  it('weekdays and a half-open hour range', () => {
    const window = { weekdays: [1, 2, 3, 4, 5], start_hour: 8, end_hour: 9 };
    expect(isWithinTimeWindow(window, at(1, 8))).toBe(true);
    expect(isWithinTimeWindow(window, at(1, 9))).toBe(false);
    expect(isWithinTimeWindow(window, at(1, 7))).toBe(false);
    expect(isWithinTimeWindow(window, at(6, 8))).toBe(false);
  });

  it('takes Sunday as 0 or 7', () => {
    expect(isWithinTimeWindow({ weekdays: [7] }, at(0, 12))).toBe(true);
    expect(isWithinTimeWindow({ weekdays: [0] }, at(0, 12))).toBe(true);
    expect(isWithinTimeWindow({ weekdays: [6] }, at(0, 12))).toBe(false);
  });

  it('wraps midnight when the start is after the end', () => {
    const night = { start_hour: 20, end_hour: 6 };
    expect(isWithinTimeWindow(night, at(3, 23))).toBe(true);
    expect(isWithinTimeWindow(night, at(3, 5))).toBe(true);
    expect(isWithinTimeWindow(night, at(3, 12))).toBe(false);
  });

  it('an empty day set or a zero-length range never holds; no bounds always does', () => {
    expect(isWithinTimeWindow({ weekdays: [] }, at(1, 8))).toBe(false);
    expect(isWithinTimeWindow({ start_hour: 8, end_hour: 8 }, at(1, 8))).toBe(false);
    expect(isWithinTimeWindow({}, at(4, 3))).toBe(true);
  });
});

const LA = 'America/Los_Angeles';
const MORNING = { weekdays: [1, 2, 3, 4, 5], start_hour: 8, end_hour: 10, once_a_day: true };
/** Monday 2026-10-05 in Los Angeles. */
const monday = (clock: string): number => Date.parse(`2026-10-05T${clock}:00-07:00`);

describe('timeWindowOpenedAt — when the window opened that a check belongs to', () => {
  const opened = (window: object, at: string, zone = LA): string | null => {
    const ms = timeWindowOpenedAt(window, Date.parse(at), zone);
    return ms === null ? null : new Date(ms).toISOString();
  };

  it('the open one, or the one that shut earlier the same day', () => {
    for (const clock of ['08:00', '08:20', '09:59', '10:00', '11:07', '23:59']) {
      expect(timeWindowOpenedAt(MORNING, monday(clock), LA)).toBe(monday('08:00'));
    }
  });

  it('none before it opens, on a day it stays shut, or for an empty one', () => {
    expect(timeWindowOpenedAt(MORNING, monday('07:59'), LA)).toBeNull();
    expect(opened(MORNING, '2026-10-10T09:00:00-07:00')).toBeNull(); // Saturday
    expect(opened({ start_hour: 8, end_hour: 8 }, '2026-10-05T08:30:00-07:00')).toBeNull();
  });

  it('with no hours, each day opens at midnight', () => {
    expect(opened({ weekdays: [1, 2] }, '2026-10-06T15:30:00-07:00')).toBe('2026-10-06T07:00:00.000Z');
    expect(opened({}, '2026-10-06T00:00:00-07:00')).toBe('2026-10-06T07:00:00.000Z');
  });

  it('across midnight, the evening before', () => {
    const night = { start_hour: 22, end_hour: 2 };
    expect(opened(night, '2026-10-06T01:10:00-07:00')).toBe('2026-10-06T05:00:00.000Z');
    expect(opened(night, '2026-10-06T22:10:00-07:00')).toBe('2026-10-07T05:00:00.000Z');
    expect(opened(night, '2026-10-06T11:00:00-07:00')).toBeNull(); // another day's
  });

  it("on the zone's own hours: half-hour zones, and the days the clock is set", () => {
    expect(opened({ start_hour: 8, end_hour: 10 }, '2026-10-05T09:10:00+05:30', 'Asia/Kolkata')).toBe('2026-10-05T02:30:00.000Z');
    // 2:00 does not exist on 8 March: the window opens at 3:00.
    expect(opened({ start_hour: 2, end_hour: 4 }, '2026-03-08T03:30:00-07:00')).toBe('2026-03-08T10:00:00.000Z');
    // 1:00 comes twice on 1 November: the window opened at the first.
    expect(opened({ start_hour: 1, end_hour: 3 }, '2026-11-01T01:30:00-08:00')).toBe('2026-11-01T08:00:00.000Z');
    expect(opened({}, '2026-11-01T23:30:00-08:00')).toBe('2026-11-01T07:00:00.000Z');
  });
});

describe('once_a_day — one run on each day the window opens', () => {
  const YESTERDAY = monday('08:00') - 86_400_000;
  /** What a check says, when the newest run started at `ran` and ended so; the timer is on since yesterday. */
  const check = (clock: string, ran: string | null, commit_status = 'succeeded', on_since = YESTERDAY): boolean =>
    onceADayRuns(MORNING, monday(clock), (opened_at) => {
      const started_at = ran === null ? YESTERDAY : monday(ran);
      return { last: started_at >= opened_at ? { started_at, commit_status } : null, on_since };
    }, LA);

  it('runs at the first check in the window and at no other that day', () => {
    expect(check('08:20', null)).toBe(true);
    expect(check('09:20', '08:20')).toBe(false);
    expect(check('10:20', '08:20')).toBe(false);
    expect(check('07:20', null)).toBe(false);
  });

  it('a run that waits for an answer is the day\'s run; one that failed is tried again while the window is open', () => {
    expect(check('09:20', '08:20', 'awaiting_approval')).toBe(false);
    expect(check('09:20', '08:20', 'awaiting_peer')).toBe(false);
    for (const status of ['failed', 'in_doubt', 'killed']) {
      expect(check('09:20', '08:20', status)).toBe(true);
      expect(check('10:20', '09:20', status)).toBe(false);
    }
  });

  it('the computer slept through the window: later the same day, once', () => {
    expect(check('11:05', null)).toBe(true);
    expect(check('23:30', null)).toBe(true);
    expect(check('12:05', '11:05')).toBe(false);
    expect(check('12:05', '11:05', 'failed')).toBe(false);
  });

  it('switched on after the window opened: not before the next one', () => {
    expect(check('11:05', null, 'succeeded', monday('10:30'))).toBe(false);
    expect(check('09:05', null, 'succeeded', monday('09:00'))).toBe(true);
    expect(check('11:05', null, 'succeeded', monday('08:00'))).toBe(true);
  });

  it('dayRunDone: what the app reads to say when the next one comes', () => {
    const last = (clock: string, commit_status = 'succeeded') => ({ started_at: monday(clock), commit_status });
    expect(dayRunDone(MORNING, monday('09:20'), last('08:20'), LA)).toBe(true);
    expect(dayRunDone(MORNING, monday('09:20'), last('08:20', 'failed'), LA)).toBe(false);
    expect(dayRunDone(MORNING, monday('09:20'), last('08:00'), LA)).toBe(true);
    expect(dayRunDone(MORNING, monday('09:20'), last('07:40'), LA)).toBe(false);
    expect(dayRunDone(MORNING, monday('07:50'), last('07:40'), LA)).toBe(false);
    expect(dayRunDone(MORNING, monday('09:20') + 86_400_000, last('08:20'), LA)).toBe(false);
    expect(dayRunDone(MORNING, monday('09:20'), undefined, LA)).toBe(false);
  });
});
