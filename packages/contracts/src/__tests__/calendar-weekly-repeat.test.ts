import { describe, expect, it } from 'vitest';
import {
  approvalEventTime, calendarCreateRepeat, calendarEventOnFirstDate, calendarEventRepeatRule, calendarRepeatSpans, calendarWriteLine,
  localCalendarRepeatSpans, localCalendarSeries,
  normalizeCalendarEventRepeat, SAME_TIME_LABELS, SAME_TIME_ROW, tier1CallDetails, tier1CallTitle, type PursuitDay,
} from '../index.js';

/** Monday 11 January 2027, 09:00 to 10:00 in Madrid. */
const maths = { start_at: Date.parse('2027-01-11T08:00:00Z'), end_at: Date.parse('2027-01-11T09:00:00Z'), timezone: 'Europe/Madrid', is_all_day: false };
const weekly = { frequency: 'weekly' as const };
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);
const madrid = (at: number) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid', weekday: 'short', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

describe('a weekly event on several weekdays', () => {
  it('has each weekday as its own dates, at the same time all term', () => {
    const days = localCalendarSeries({ ...weekly, days: ['mon', 'wed', 'fri'], until_date: '2027-04-02' }, maths);
    expect(days.map(({ weekday, dates }) => [weekday, iso(dates[0]!.start_at), dates.length])).toEqual([[true, '2027-01-11', 12], [true, '2027-01-13', 12], [true, '2027-01-15', 12]]);
    const starts = days.flatMap(({ dates }) => dates.map(({ start_at }) => madrid(start_at)));
    // The clocks change on 28 March: the class stays at 09:00.
    expect(new Set(starts.map(text => text.slice(-5)))).toEqual(new Set(['09:00']));
    expect(new Date(days[0]!.dates.at(-1)!.start_at).toISOString()).toBe('2027-03-29T07:00:00.000Z');
    expect(days[1]!.dates[0]).toMatchObject({ week: 0, start_at: maths.start_at + 2 * 86_400_000, end_at: maths.end_at + 2 * 86_400_000 });
  });

  it('puts an earlier weekday in the next week it is on', () => {
    const wednesday = { ...maths, start_at: maths.start_at + 2 * 86_400_000, end_at: maths.end_at + 2 * 86_400_000 };
    const first = (every_weeks?: number) => localCalendarSeries({ ...weekly, days: ['mon', 'wed'], until_date: '2027-02-28', ...(every_weeks ? { every_weeks } : {}) }, wednesday)
      .map(({ dates }) => dates.slice(0, 2).map(({ start_at, week }) => [iso(start_at), week]));
    expect(first()).toEqual([[['2027-01-13', 0], ['2027-01-20', 1]], [['2027-01-18', 0], ['2027-01-25', 1]]]);
    // Every other week: Monday and Wednesday stay in the same weeks, as Google reads the rule below.
    expect(first(2)).toEqual([[['2027-01-13', 0], ['2027-01-27', 2]], [['2027-01-25', 0], ['2027-02-08', 2]]]);
    expect(calendarEventRepeatRule({ ...weekly, days: ['mon', 'wed'], every_weeks: 2 }, wednesday)).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=MO;BYDAY=MO,WE');
  });

  it('refuses a weekday with no date before the last one, naming it', () => {
    const repeat = { ...weekly, days: ['mon', 'fri'] as const, until_date: '2027-01-14' };
    expect(() => localCalendarSeries(repeat, maths)).toThrow('No Friday');
    expect(() => calendarEventRepeatRule(repeat, maths)).toThrow('No Friday');
    expect(() => calendarEventRepeatRule({ ...weekly, days: ['tue'] }, maths)).toThrow('The first event must be on one of the days');
  });

  it('keeps an event with no weekdays named as it was', () => {
    const repeat = { ...weekly, until_date: '2027-02-01' };
    expect(localCalendarRepeatSpans(repeat, maths)).toEqual([0, 1, 2, 3].map(week => ({ start_at: maths.start_at + week * 7 * 86_400_000, end_at: maths.end_at + week * 7 * 86_400_000 })));
    expect(calendarEventRepeatRule(repeat, maths)).toBe('RRULE:FREQ=WEEKLY;UNTIL=20270201T225959Z');
    expect(normalizeCalendarEventRepeat(repeat)).toEqual(repeat);
  });

  it('limits a series by its last week, and by the calendar date of an all-day event', () => {
    expect(() => localCalendarRepeatSpans({ ...weekly, until_date: '9999-12-31' }, maths)).toThrow('less than 104 weeks after the first event');
    expect(() => localCalendarRepeatSpans({ ...weekly, every_weeks: 8, until_date: '2029-01-08' }, maths)).toThrow('less than 104 weeks after the first event');
    const day = { start_at: Date.UTC(2027, 0, 11), end_at: Date.UTC(2027, 0, 12), timezone: 'America/Los_Angeles', is_all_day: true };
    expect(localCalendarRepeatSpans({ ...weekly, days: ['mon', 'tue'], until_date: '2027-01-12' }, day).map(({ start_at }) => start_at)).toEqual([Date.UTC(2027, 0, 11), Date.UTC(2027, 0, 12)]);
  });
});

it('moves an event to the first of its weekdays, on its own clock', () => {
  const first = (days: PursuitDay[], event = maths) => calendarEventOnFirstDate(event, { ...weekly, days }).start_at;
  const on = (days: PursuitDay[]) => madrid(first(days));
  expect(on(['mon'])).toBe(madrid(maths.start_at));
  expect(on(['thu', 'tue'])).toBe(madrid(maths.start_at + 86_400_000));
  expect(on(['sun'])).toBe(madrid(maths.start_at + 6 * 86_400_000));
  // Friday 26 March to Monday 29 March crosses the change to summer time.
  const friday = { ...maths, start_at: Date.parse('2027-03-26T08:00:00Z'), end_at: Date.parse('2027-03-26T09:00:00Z') };
  expect(new Date(first(['mon'], friday)).toISOString()).toBe('2027-03-29T07:00:00.000Z');
});

it.each([{ days: [] }, { days: ['monday'] }, { days: ['mon', 'mon'] }, { every_weeks: 0 }, { every_weeks: 1.5 }, { every_weeks: 9 }])('refuses the repeat %j', (part) => {
  expect(() => normalizeCalendarEventRepeat({ ...weekly, ...part })).toThrow(/^Choose /);
});
it('keeps weekdays in the order of the week, and says nothing for every week', () => {
  expect(normalizeCalendarEventRepeat({ ...weekly, days: ['fri', 'mon'], every_weeks: 1 })).toEqual({ ...weekly, days: ['mon', 'fri'] });
  expect(normalizeCalendarEventRepeat({ ...weekly, every_weeks: 2 })).toEqual({ ...weekly, every_weeks: 2 });
});

describe('a weekly event as a chat or an AI app asks for it', () => {
  const call = { summary: 'Maths', start_at: maths.start_at, end_at: maths.end_at, timezone: maths.timezone, repeat_weekly_on: ['mon', 'wed'], repeat_until: '2027-04-04' };

  it('reads the repeat from the call, and none from fields left empty', () => {
    expect(calendarCreateRepeat(call)).toEqual({ ...weekly, days: ['mon', 'wed'], until_date: '2027-04-04' });
    expect(calendarCreateRepeat({ summary: 'Dentist', repeat_weekly_on: [], repeat_until: '', repeat_every_weeks: null })).toBeUndefined();
    expect(calendarCreateRepeat({ summary: 'Dentist', repeat_every_weeks: 1 })).toBeUndefined();
    expect(() => calendarCreateRepeat({ repeat_until: '2027-04-04' })).toThrow('name the weekdays in `repeat_weekly_on`');
    expect(() => calendarCreateRepeat({ repeat_weekly_on: ['monday'] })).toThrow('Choose the weekdays it repeats on.');
  });

  it('is approved in words: its weekdays and time, its real last date, and everything else the call carries', () => {
    expect(tier1CallTitle('calendar.create', call)).toBe('Add a weekly calendar event');
    expect(tier1CallDetails('calendar.create', { ...call, location: 'Room 4', is_all_day: false })).toEqual({ args: {
      summary: 'Maths', Repeats: 'Every Mon, Wed, 09:00–10:00', 'First date': 'Mon 11 Jan 2027',
      // The last day it can be on is a Sunday: the last class is the Wednesday before.
      'Last date': 'Wed 31 Mar 2027 (24 dates)', timezone: 'Europe/Madrid', location: 'Room 4',
    } });
  });

  it.each([
    [{ repeat_weekly_on: ['mon', 'tue', 'wed', 'thu', 'fri'], repeat_until: '2027-01-15' }, 'Every Mon–Fri, 09:00–10:00', 'Fri 15 Jan 2027 (5 dates)'],
    [{ repeat_weekly_on: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], repeat_until: '2027-01-17' }, 'Every day, 09:00–10:00', 'Sun 17 Jan 2027 (7 dates)'],
    [{ repeat_every_weeks: 2 }, 'Every 2 weeks on Mon, Wed, 09:00–10:00', 'Wed 24 Mar 2027 (12 dates)'],
    [{ repeat_until: '2027-01-12' }, undefined, undefined],
    [{ repeat_until: null }, 'Every Mon, Wed, 09:00–10:00', 'None: it has no end'],
    // A night shift ends the next morning.
    [{ start_at: Date.parse('2027-01-11T21:00:00Z'), end_at: Date.parse('2027-01-12T05:00:00Z') }, 'Every Mon, Wed, 22:00–06:00 the next day', 'Wed 31 Mar 2027 (24 dates)'],
    // Longer than the Recued calendar keeps, for a Google one.
    [{ repeat_until: '2032-01-01' }, 'Every Mon, Wed, 09:00–10:00', 'Wed 31 Dec 2031 (520 dates)'],
    [{ is_all_day: true, start_at: Date.UTC(2027, 0, 11), end_at: Date.UTC(2027, 0, 12) }, 'Every Mon, Wed, all day', 'Wed 31 Mar 2027 (24 dates)'],
  ])('reads %j on its approval', (patch, repeats, last) => {
    const { args } = tier1CallDetails('calendar.create', { ...call, ...patch });
    expect([args.Repeats, args['Last date']]).toEqual([repeats, last]);
  });

  it('leaves an event that happens once as it was', () => {
    const once = { summary: 'Dentist', start_at: maths.start_at, end_at: maths.end_at, timezone: maths.timezone };
    expect(tier1CallTitle('calendar.create', once)).toBe('Add a calendar event');
    expect(tier1CallDetails('calendar.create', once)).toEqual({ args: once });
  });

  it('says what is at the same time on a row of its own, after when it is', () => {
    const labels = { [SAME_TIME_LABELS]: { '0': 'History, 11:30–12:45, on all 12 dates', '1': 'A private event, Tue 19 Jan 2027, 11:00–12:00' } };
    const said = 'History, 11:30–12:45, on all 12 dates · A private event, Tue 19 Jan 2027, 11:00–12:00';
    const rows = (tool: string, args: Record<string, unknown>, given: unknown = labels) => Object.entries(tier1CallDetails(tool, args, given as never).args);
    const once = { summary: 'Dentist', start_at: maths.start_at, end_at: maths.end_at, timezone: maths.timezone };
    expect(rows('calendar.create', call).slice(3, 5)).toEqual([['Last date', 'Wed 31 Mar 2027 (24 dates)'], [SAME_TIME_ROW, said]]);
    expect(rows('calendar.create', once).slice(2)).toEqual([['end_at', maths.end_at], [SAME_TIME_ROW, said], ['timezone', maths.timezone]]);
    expect(rows('calendar.update', { source_id: 'e', start_at: 1, location: 'Lab D' }).slice(1)).toEqual([['start_at', 1], [SAME_TIME_ROW, said], ['location', 'Lab D']]);
    // Only a calendar event has a time, and labels no server wrote say nothing.
    expect(rows('work.create', { kind: 'task', title: 'Pay rent' }).map(([key]) => key)).not.toContain(SAME_TIME_ROW);
    for (const bad of [null, {}, { [SAME_TIME_LABELS]: {} }, { [SAME_TIME_LABELS]: 'x' }, { [SAME_TIME_LABELS]: { '0': 7, '1': '' } }]) {
      expect(rows('calendar.create', once, bad).map(([key]) => key)).toEqual(Object.keys(once));
    }
  });
});

// 2026-12-23 — Chat's card for several events listed their names alone, and one yes is for all of them.
describe('one of several events on a card, in a line', () => {
  const zone = 'Europe/Madrid', at = (iso: string) => Date.parse(iso);
  const once = { summary: 'Dentist', start_at: at('2027-01-15T09:00Z'), end_at: at('2027-01-15T10:00Z'), timezone: zone };
  const football = { ...once, summary: 'Football practice', start_at: at('2027-01-12T10:00Z'), end_at: at('2027-01-12T11:30Z'), repeat_weekly_on: ['tue'], repeat_until: '2027-04-02' };
  const added = (args: Record<string, unknown>, reader = zone) => calendarWriteLine('calendar.create', args, undefined, reader);

  it.each([
    ['a weekly class', football, 'Football practice, every Tue, 11:00–12:30', ['From 12 Jan to 30 Mar 2027 (12 dates)']],
    ['into the next year', { ...football, start_at: at('2026-09-15T09:00Z'), end_at: at('2026-09-15T10:30Z') }, 'Football practice, every Tue, 11:00–12:30', ['From 15 Sep 2026 to 30 Mar 2027 (29 dates)']],
    ['with no end', { ...football, repeat_until: undefined }, 'Football practice, every Tue, 11:00–12:30', ['From 12 Jan 2027, with no end']],
    ['with one date in the end', { ...football, repeat_until: '2027-01-18' }, 'Football practice, every Tue, 11:00–12:30', ['Only on 12 Jan 2027']],
    ['every month', { ...once, summary: 'Rent', start_at: at('2027-02-01T09:00Z'), end_at: at('2027-02-01T09:15Z'), repeat_monthly_on: ['1'], repeat_until: '2027-12-31' },
      'Rent, every month on the 1st, 10:00–10:15', ['From 1 Feb to 1 Dec 2027 (11 dates)']],
    ['once', once, 'Dentist, Fri 15 Jan 2027, 10:00–11:00', []],
    ['past midnight', { ...once, start_at: at('2027-01-15T21:00Z'), end_at: at('2027-01-16T05:00Z') }, 'Dentist, Fri 15 Jan 2027, 22:00 – Sat 16 Jan 2027, 06:00', []],
    ['a day', { ...once, start_at: Date.UTC(2027, 2, 29), end_at: Date.UTC(2027, 2, 30), is_all_day: true }, 'Dentist, Mon 29 Mar 2027, all day', []],
    ['three days', { ...once, start_at: Date.UTC(2027, 2, 29), end_at: Date.UTC(2027, 3, 1), is_all_day: true }, 'Dentist, Mon 29 Mar 2027 – Wed 31 Mar 2027, all day', []],
  ])('says when it is: %s', (_what, args, line, rest) => {
    expect(added(args)).toEqual({ line, rest });
  });

  it('keeps all else the call carries, and leaves out what sets nothing', () => {
    expect(added({ ...football, location: 'Pitch 2', description: '', calendar_id: 'google-work' })!.rest)
      .toEqual(['From 12 Jan to 30 Mar 2027 (12 dates)', 'Location: Pitch 2', 'Calendar id: google-work']);
    // On another clock than the reader's, it says which; one that is no zone reads on the reader's, and is still said.
    const there = { ...once, timezone: 'America/New_York' };
    expect(added(there)).toEqual({ line: 'Dentist, Fri 15 Jan 2027, 04:00–05:00', rest: ['Timezone: America/New_York'] });
    expect(added(there, 'America/New_York')!.rest).toEqual([]);
    expect(added({ ...once, timezone: 'Nowhere/Land' })).toEqual({ line: 'Dentist, Fri 15 Jan 2027, 10:00–11:00', rest: ['Timezone: Nowhere/Land'] });
    // A time it cannot read hides nothing.
    expect(added({ ...once, end_at: 'noon', repeat_weekly_on: ['tue'] })).toEqual({ line: 'Dentist', rest: ['Starts: Fri 15 Jan 2027, 10:00', 'Ends: noon', 'Repeat weekly on: ["tue"]'] });
    // What is on the calendar at its time is a line of the card's own.
    expect(calendarWriteLine('calendar.create', once, { [SAME_TIME_LABELS]: { 0: 'History' } }, zone)!.rest).toEqual([]);
  });

  it('says what a change changes, under the event\'s own name', () => {
    const lab = { source_id: { lab: 'Chemistry lab, Thu 14 Jan 2027, 14:00–16:00' } };
    const changed = (args: Record<string, unknown>, labels = {}) => calendarWriteLine('calendar.update', { source_id: 'lab', ...args }, { ...lab, ...labels }, zone);
    const said = (...rest: string[]) => ({ line: 'Chemistry lab, Thu 14 Jan 2027, 14:00–16:00', rest });
    const next = { start_at: at('2027-01-15T13:00Z'), end_at: at('2027-01-15T15:00Z') };
    expect(changed({ status: 'cancelled' })).toEqual(said('New status: cancelled'));
    expect(changed({ location: 'Lab D' }, { location: { 'Lab D': 'Lab B → Lab D' } })).toEqual(said('Location: Lab B → Lab D'));
    expect(changed({ ...next, timezone: zone })).toEqual(said('New time: Fri 15 Jan 2027, 14:00–16:00'));
    expect(changed({ ...next, timezone: 'Europe/London' })).toEqual(said('New time: Fri 15 Jan 2027, 13:00–15:00', 'Timezone: Europe/London'));
    expect(changed({ end_at: next.end_at })).toEqual(said('Ends: Fri 15 Jan 2027, 16:00'));
    // Its new name is a change, whatever the order they came in; a place taken away is one too.
    expect(calendarWriteLine('calendar.update', { summary: 'Physics lab', source_id: 'lab' }, lab, zone)).toEqual(said('New name: Physics lab'));
    expect(changed({ location: '' })).toEqual(said('Location: (empty)'));
  });

  it('is for an event\'s write alone, and reads no time it is not given', () => {
    expect(calendarWriteLine('work.create', { kind: 'task', title: 'Pay rent' }, undefined, zone)).toBeUndefined();
    for (const bad of [null, undefined, [], 'x', {}, { summary: 7 }]) expect(calendarWriteLine('calendar.create', bad, undefined, zone)).toBeUndefined();
    expect(approvalEventTime({ start_at: once.start_at }, zone)).toBeUndefined();
    expect(approvalEventTime(once, 'Nowhere/Land')).toBeUndefined();
    expect(approvalEventTime({ start_at: 1e300, end_at: 1e300, is_all_day: true }, zone)).toBeUndefined();
  });
});

describe('the first dates of a repeat', () => {
  it('are its own dates, and as many as asked of one with no end', () => {
    const ends = { ...weekly, days: ['mon', 'wed'] as PursuitDay[], until_date: '2027-04-02' };
    expect(calendarRepeatSpans(ends, maths, 500)).toEqual(localCalendarRepeatSpans(ends, maths));
    expect(calendarRepeatSpans({ ...weekly, days: ['mon'] }, maths, 5).map(({ start_at }) => iso(start_at)))
      .toEqual(['2027-01-11', '2027-01-18', '2027-01-25', '2027-02-01', '2027-02-08']);
  });

  it('leave out one whose time the clocks skip', () => {
    // 02:30 does not exist in Madrid on Sunday 28 March 2027.
    const night = { ...maths, start_at: Date.parse('2027-03-21T01:30:00Z'), end_at: Date.parse('2027-03-21T01:45:00Z') };
    expect(calendarRepeatSpans({ ...weekly, days: ['sun'] }, night, 3).map(({ start_at }) => iso(start_at))).toEqual(['2027-03-21', '2027-04-04']);
  });
});
