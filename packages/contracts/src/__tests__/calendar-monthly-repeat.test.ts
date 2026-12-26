import { describe, expect, it } from 'vitest';
import {
  calendarCreateRepeat, calendarEventOnFirstDate, calendarEventRepeatRule, calendarRepeatDays, localCalendarRepeatSpans, localCalendarSeries,
  normalizeCalendarEventRepeat, tier1CallDetails, tier1CallTitle, type CalendarEventMonthlyRepeat, type CalendarMonthDay,
} from '../index.js';

/** Monday 1 February 2027, 10:00 to 11:00 in Madrid. */
const budget = { start_at: Date.parse('2027-02-01T09:00:00Z'), end_at: Date.parse('2027-02-01T10:00:00Z'), timezone: 'Europe/Madrid', is_all_day: false };
const allDay = (day: string) => ({ start_at: Date.parse(day), end_at: Date.parse(day) + 86_400_000, timezone: 'Europe/Madrid', is_all_day: true });
const monthly = (on: CalendarMonthDay[], more: Partial<CalendarEventMonthlyRepeat> = {}): CalendarEventMonthlyRepeat => ({ frequency: 'monthly', on, ...more });
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);
const firstMonday: CalendarMonthDay = { nth: 1, weekday: 'mon' };

describe('an event every month', () => {
  it.each([
    ['the first Monday', '2027-02-01', monthly([firstMonday]), ['2027-02-01', '2027-03-01', '2027-04-05', '2027-05-03']],
    ['the first and the third Tuesday', '2027-02-02', monthly([{ nth: 1, weekday: 'tue' }, { nth: 3, weekday: 'tue' }]), ['2027-02-02', '2027-02-16', '2027-03-02', '2027-03-16']],
    ['the last Friday', '2027-01-29', monthly([{ nth: -1, weekday: 'fri' }]), ['2027-01-29', '2027-02-26', '2027-03-26', '2027-04-30']],
    ['the 15th', '2027-01-15', monthly([{ day: 15 }]), ['2027-01-15', '2027-02-15', '2027-03-15', '2027-04-15']],
    ['the 31st, which not every month has', '2027-01-31', monthly([{ day: 31 }]), ['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31']],
    ['the last day', '2027-01-31', monthly([{ day: -1 }]), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']],
    ['the fifth Monday, which not every month has', '2027-03-29', monthly([{ nth: 5, weekday: 'mon' }]), ['2027-03-29', '2027-05-31', '2027-08-30', '2027-11-29']],
    ['every quarter, counted from its first month', '2027-02-15', monthly([{ day: 15 }], { every_months: 3 }), ['2027-02-15', '2027-05-15', '2027-08-15', '2027-11-15']],
    ['every year', '2027-05-09', monthly([{ nth: 2, weekday: 'sun' }], { every_months: 12 }), ['2027-05-09', '2028-05-14', '2029-05-13', '2030-05-12']],
    ['the 29th of February', '2028-02-29', monthly([{ day: 29 }], { every_months: 12 }), ['2028-02-29', '2032-02-29', '2036-02-29', '2040-02-29']],
    // A day already past in the first month waits for the next.
    ['the 1st and the 15th from the 15th', '2027-01-15', monthly([{ day: 1 }, { day: 15 }]), ['2027-01-15', '2027-02-01', '2027-02-15', '2027-03-01']],
    // The fourth Monday and the last are one date in a month with four.
    ['the fourth and the last Monday', '2027-02-22', monthly([{ nth: 4, weekday: 'mon' }, { nth: -1, weekday: 'mon' }]), ['2027-02-22', '2027-03-22', '2027-03-29', '2027-04-26']],
  ])('falls on %s', (_, first, repeat, dates) => {
    expect(calendarRepeatDays(repeat, allDay(first), 4).map(iso)).toEqual(dates);
  });

  it('is one series on the Recued calendar when its dates share a weekday, numbered by week, at the same time all year', () => {
    const [series, ...more] = localCalendarSeries(monthly([firstMonday], { until_date: '2027-06-30' }), budget);
    expect([series!.weekday, more]).toEqual([true, []]);
    // The clocks change on 28 March: the meeting stays at 10:00.
    expect(series!.dates.map(({ week, start_at }) => [week, new Date(start_at).toISOString().slice(0, 16)])).toEqual([
      [0, '2027-02-01T09:00'], [4, '2027-03-01T09:00'], [9, '2027-04-05T08:00'], [13, '2027-05-03T08:00'], [18, '2027-06-07T08:00']]);
  });

  it('is a series for each weekday it names, and one by date for dates', () => {
    const on = localCalendarSeries(monthly([firstMonday, { nth: 1, weekday: 'wed' }], { until_date: '2027-04-30' }), budget);
    expect(on.map(({ weekday, dates }) => [weekday, dates.map(({ start_at }) => iso(start_at))])).toEqual([
      [true, ['2027-02-01', '2027-03-01', '2027-04-05']], [true, ['2027-02-03', '2027-03-03', '2027-04-07']]]);
    const dates = localCalendarSeries(monthly([{ day: 1 }, { day: 15 }], { until_date: '2027-04-01' }), budget);
    expect(dates.map(series => [series.weekday, series.dates.map(({ start_at, week }) => [iso(start_at), week])])).toEqual([
      [false, [['2027-02-01', 0], ['2027-02-15', 2], ['2027-03-01', 4], ['2027-03-15', 6], ['2027-04-01', 8]]]]);
  });

  it('is refused on the Recued calendar with no end, past its weeks, or with two dates in one week', () => {
    const save = (repeat: CalendarEventMonthlyRepeat, event = budget) => () => localCalendarRepeatSpans(repeat, event);
    expect(save(monthly([firstMonday]))).toThrow('Choose an end date for this repeating event.');
    expect(save(monthly([firstMonday], { until_date: '2029-01-01' }))).not.toThrow();
    expect(save(monthly([firstMonday], { until_date: '2029-02-28' }))).toThrow('less than 104 weeks after the first event');
    expect(save(monthly([firstMonday], { until_date: '9999-12-31' }))).toThrow('less than 104 weeks after the first event');
    expect(save(monthly([{ day: 1 }, { day: 3 }], { until_date: '2027-04-30' }))).toThrow('two dates in one week');
  });

  it('must start on one of its days, and each of them must come before the end', () => {
    const refused = (repeat: CalendarEventMonthlyRepeat, message: string) => {
      expect(() => calendarRepeatDays(repeat, budget, 3)).toThrow(message);
      expect(() => calendarEventRepeatRule(repeat, budget)).toThrow(message);
    };
    refused(monthly([{ nth: 2, weekday: 'mon' }]), 'The first event must be on one of the days it repeats on.');
    refused(monthly([firstMonday], { until_date: '2027-01-31' }), 'The repeat end date must be on or after the first event.');
    refused(monthly([firstMonday, { nth: 3, weekday: 'tue' }], { until_date: '2027-02-15' }), 'No third Tuesday it repeats on comes before the repeat end date.');
    refused(monthly([{ day: 1 }, { day: -1 }], { until_date: '2027-02-27' }), 'No last day it repeats on comes before the repeat end date.');
    // February never has one.
    refused(monthly([{ day: 1 }, { day: 30 }], { every_months: 12 }), 'No 30th it repeats on comes before the repeat end date.');
  });

  it.each([
    [monthly([firstMonday]), 'RRULE:FREQ=MONTHLY;BYDAY=1MO'],
    [monthly([firstMonday, { nth: 3, weekday: 'mon' }], { every_months: 2 }), 'RRULE:FREQ=MONTHLY;INTERVAL=2;BYDAY=1MO,3MO'],
    [monthly([{ day: 1 }, { day: -1 }]), 'RRULE:FREQ=MONTHLY;BYMONTHDAY=1,-1'],
    // Its last day is over at midnight in Madrid.
    [monthly([{ day: 1 }], { until_date: '2027-06-30' }), 'RRULE:FREQ=MONTHLY;BYMONTHDAY=1;UNTIL=20270630T215959Z'],
  ])('is written for Google as one rule: %j', (repeat, rule) => expect(calendarEventRepeatRule(repeat, budget)).toBe(rule));

  it('is written with a last date alone when it takes the whole day', () => {
    expect(calendarEventRepeatRule(monthly([{ nth: -1, weekday: 'mon' }], { until_date: '2027-06-30' }), allDay('2027-02-22'))).toBe('RRULE:FREQ=MONTHLY;BYDAY=-1MO;UNTIL=20270630');
  });
});

it('moves an event to the first of its days, on its own clock', () => {
  const on = (day: CalendarMonthDay, event = budget, every_months = 1) => new Date(calendarEventOnFirstDate(event, monthly([day], { every_months })).start_at).toISOString().slice(0, 16);
  expect(on(firstMonday)).toBe('2027-02-01T09:00');
  expect(on({ nth: 1, weekday: 'wed' })).toBe('2027-02-03T09:00');
  expect(on({ day: -1 })).toBe('2027-02-28T09:00');
  // Not in February; and the end of March is on summer time.
  expect(on({ day: 31 })).toBe('2027-03-31T08:00');
  // The first one from there, however many months are between the later ones.
  expect(on({ day: 15 }, { ...budget, start_at: Date.parse('2027-02-20T09:00:00Z'), end_at: Date.parse('2027-02-20T10:00:00Z') }, 3)).toBe('2027-03-15T09:00');
});

describe('the days of the month it is given', () => {
  it('are kept in order, and every month is left unsaid', () => {
    expect(normalizeCalendarEventRepeat(monthly([{ day: -1 }, { day: 15 }, { day: 1 }], { every_months: 1 }))).toEqual(monthly([{ day: 1 }, { day: 15 }, { day: -1 }]));
    expect(normalizeCalendarEventRepeat(monthly([{ nth: -1, weekday: 'mon' }, { nth: 1, weekday: 'fri' }, { nth: 1, weekday: 'mon' }], { every_months: 3, until_date: '2027-12-31' })))
      .toEqual(monthly([{ nth: 1, weekday: 'mon' }, { nth: 1, weekday: 'fri' }, { nth: -1, weekday: 'mon' }], { every_months: 3, until_date: '2027-12-31' }));
  });
  it.each([
    [{ on: undefined }], [{ on: [] }], [{ on: [null] }], [{ on: [{ day: 0 }] }], [{ on: [{ day: 32 }] }], [{ on: [{ day: -2 }] }], [{ on: [{ day: 1.5 }] }],
    [{ on: [{ nth: 6, weekday: 'mon' }] }], [{ on: [{ nth: 1, weekday: 'monday' }] }], [{ on: [{ day: 1, nth: 1, weekday: 'mon' }] }],
    [{ on: [{ day: 1 }, { day: 1 }] }], [{ on: [{ day: 1 }, firstMonday] }], [{ every_months: 0 }], [{ every_months: 13 }], [{ until_date: '2027-02-30' }],
  ])('are refused where they are none: %j', (part) => {
    expect(() => normalizeCalendarEventRepeat({ ...monthly([{ day: 1 }]), ...part })).toThrow(/^Choose /);
  });
  it('are no help without a week or a month to repeat', () => {
    for (const value of [null, [], {}, { frequency: 'yearly' }]) expect(() => normalizeCalendarEventRepeat(value)).toThrow('Choose how often it repeats.');
  });
});

describe('a monthly event as a chat or an AI app asks for it', () => {
  const call = { summary: 'Budget meeting', start_at: budget.start_at, end_at: budget.end_at, timezone: budget.timezone, repeat_monthly_on: ['first monday'], repeat_until: '2027-12-31' };

  it.each([
    [['15'], [{ day: 15 }]], [[15], [{ day: 15 }]], [['1st', 'the 15th'], [{ day: 1 }, { day: 15 }]], [['last day'], [{ day: -1 }]], [['Last Day of the month'], [{ day: -1 }]],
    [['first monday'], [firstMonday]], [['1st Mon', '3rd Thurs'], [firstMonday, { nth: 3, weekday: 'thu' }]], [['the Third Tuesday'], [{ nth: 3, weekday: 'tue' }]], [['last_friday'], [{ nth: -1, weekday: 'fri' }]],
    [['second wednesday', 'fourth wednesday'], [{ nth: 2, weekday: 'wed' }, { nth: 4, weekday: 'wed' }]], ['first monday', [firstMonday]],
  ])('reads %j', (repeat_monthly_on, on) => {
    expect(calendarCreateRepeat({ ...call, repeat_monthly_on })).toEqual(monthly(on as CalendarMonthDay[], { until_date: '2027-12-31' }));
  });

  it.each([
    [{ repeat_monthly_on: ['last working day'] }, '"last working day" is not a day Recued can repeat on'],
    [{ repeat_monthly_on: ['monday'] }, '"monday" is not a day Recued can repeat on'],
    [{ repeat_monthly_on: ['0'] }, 'Choose the days of the month'],
    [{ repeat_monthly_on: ['15', 'first monday'] }, 'not both'],
    [{ repeat_weekly_on: ['mon'] }, 'send one call for each'],
    [{ repeat_every_weeks: 2 }, '`repeat_every_months`'],
    [{ repeat_monthly_on: undefined, repeat_weekly_on: ['mon'], repeat_every_months: 2 }, '`repeat_every_weeks`'],
    [{ repeat_monthly_on: undefined }, '`repeat_weekly_on`'],
    [{ repeat_monthly_on: undefined, repeat_until: undefined, repeat_every_months: 3 }, '`repeat_monthly_on`'],
  ])('refuses %j and says what to send', (part, message) => expect(() => calendarCreateRepeat({ ...call, ...part })).toThrow(message));

  it('takes no notice of an interval of one, which a model fills in', () => {
    expect(calendarCreateRepeat({ ...call, repeat_every_weeks: 1, repeat_every_months: 1, repeat_weekly_on: [] })).toEqual(monthly([firstMonday], { until_date: '2027-12-31' }));
    expect(calendarCreateRepeat({ summary: 'Dentist', repeat_every_months: 1, repeat_monthly_on: null })).toBeUndefined();
  });

  it('is approved in words: its day and time, its real last date, and everything else the call carries', () => {
    expect(tier1CallTitle('calendar.create', call)).toBe('Add a monthly calendar event');
    expect(tier1CallDetails('calendar.create', { ...call, repeat_every_months: 1, location: 'Room 4' })).toEqual({ args: {
      summary: 'Budget meeting', Repeats: 'Every month on the first Monday, 10:00–11:00', 'First date': 'Mon 1 Feb 2027',
      'Last date': 'Mon 6 Dec 2027 (11 dates)', timezone: 'Europe/Madrid', location: 'Room 4',
    } });
  });

  it.each([
    [{ repeat_every_months: 3 }, 'Every 3 months on the first Monday, 10:00–11:00', 'Mon 1 Nov 2027 (4 dates)'],
    [{ repeat_monthly_on: ['1', '15'] }, 'Every month on the 1st and the 15th, 10:00–11:00', 'Wed 15 Dec 2027 (22 dates)'],
    [{ repeat_monthly_on: ['1', 'last day'], repeat_until: null }, 'Every month on the 1st and the last day, 10:00–11:00', 'None: it has no end'],
    // Longer than the Recued calendar keeps, for a Google one.
    [{ repeat_until: '2037-01-31' }, 'Every month on the first Monday, 10:00–11:00', 'Mon 5 Jan 2037 (120 dates)'],
  ])('reads %j on its approval', (patch, repeats, last) => {
    const { args } = tier1CallDetails('calendar.create', { ...call, ...patch });
    expect([args.Repeats, args['Last date']]).toEqual([repeats, last]);
  });

  it('is called repeating where it skips months', () => {
    expect(tier1CallTitle('calendar.create', { ...call, repeat_every_months: 3 })).toBe('Add a repeating calendar event');
  });
});
