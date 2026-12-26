import { describe, expect, it } from 'vitest';
import {
  CALENDAR_ALERT_CHOICES, CALENDAR_ALL_DAY_ALERT_CHOICES, calendarAlertArg, calendarAlertAt, calendarAlertWords, calendarEventAlerts,
  calendarWallClockValue, calendarWriteLine, tier1CallDetails,
} from '../index.js';

const timed = (at: string, zone = 'Z') => ({ start_at: Date.parse(at + zone), end_at: Date.parse(at + zone) + 3_600_000, is_all_day: false });
const allDay = (day: string, days = 1) => ({ start_at: Date.parse(day), end_at: Date.parse(day) + days * 86_400_000, is_all_day: true });

describe('an alert in words', () => {
  it('reads each choice of an event with a time', () => {
    expect(CALENDAR_ALERT_CHOICES.map((minutes) => calendarAlertWords(minutes))).toEqual([
      'At the start', '5 minutes before', '10 minutes before', '15 minutes before', '30 minutes before', '1 hour before',
      '2 hours before', '1 day before', '2 days before', '1 week before']);
  });
  it('reads any other number in its largest whole unit', () => {
    expect([1, 45, 90, 180, 4320, 20160].map((minutes) => calendarAlertWords(minutes))).toEqual([
      '1 minute before', '45 minutes before', '90 minutes before', '3 hours before', '3 days before', '2 weeks before']);
  });
  it('reads an all-day event’s by its day and time', () => {
    expect(CALENDAR_ALL_DAY_ALERT_CHOICES.map((minutes) => calendarAlertWords(minutes, true))).toEqual([
      'The day before at 18:00', 'The day before at 09:00', '2 days before at 09:00', '1 week before at 09:00']);
    expect([0, 15, 1440].map((minutes) => calendarAlertWords(minutes, true))).toEqual([
      'On the day at 00:00', 'The day before at 23:45', 'The day before at 00:00']);
  });
});

describe('the alerts set on an event', () => {
  it('tells none wanted from nothing set', () => {
    expect(calendarEventAlerts({})).toBeUndefined();
    expect(calendarEventAlerts({ reminders: [] })).toEqual([]);
  });
  it('lists each time once, the earliest first, and leaves out what is no number of minutes', () => {
    expect(calendarEventAlerts({ reminders: [{ method: 'popup', minutes: 10 }, { method: 'email', minutes: 1440 },
      { method: 'email', minutes: 10 }, { method: 'popup', minutes: -5 }, { method: 'popup', minutes: 90_000 }] })).toEqual([1440, 10]);
  });
});

describe('when an alert comes', () => {
  it('is so many minutes before an event with a time, in any zone', () => {
    expect(calendarAlertAt(timed('2027-01-11T09:00:00'), 15, 'Asia/Shanghai')).toBe(Date.parse('2027-01-11T08:45:00Z'));
    expect(calendarAlertAt(timed('2027-01-11T09:00:00'), 0, 'UTC')).toBe(Date.parse('2027-01-11T09:00:00Z'));
  });
  it('is a time of day on the owner’s clock before an all-day event', () => {
    const on = (minutes: number, zone: string) => calendarWallClockValue(calendarAlertAt(allDay('2027-01-15', 2), minutes, zone), zone);
    expect(on(360, 'America/Los_Angeles')).toBe('2027-01-14T18:00');
    expect(on(900, 'Asia/Shanghai')).toBe('2027-01-14T09:00');
    expect(on(9540, 'Europe/Madrid')).toBe('2027-01-08T09:00');
    expect(on(0, 'Europe/Madrid')).toBe('2027-01-15T00:00');
  });
  it('keeps that time of day across a change of clocks', () => {
    // Madrid's clocks go forward on Sunday 28 March 2027.
    expect(calendarWallClockValue(calendarAlertAt(allDay('2027-03-30'), 9540, 'Europe/Madrid'), 'Europe/Madrid')).toBe('2027-03-23T09:00');
  });
  it('still comes where the clocks skip its time', () => {
    // 02:30 on 28 March 2027 is no time in Madrid: 21 hours 30 before that midnight instead.
    const at = calendarAlertAt(allDay('2027-03-29'), 1290, 'Europe/Madrid');
    expect(at).toBe(Date.parse('2027-03-28T22:00:00Z') - 1290 * 60_000);
  });
});

describe('the alert a call asks for', () => {
  it('reads minutes, and "none"', () => {
    expect([0, 15, '30', ' None ', 40_320].map(calendarAlertArg)).toEqual([0, 15, 30, null, 40_320]);
  });
  it('⛔ takes an empty argument as not said, never as no alert', () => {
    expect([undefined, null, ''].map(calendarAlertArg)).toEqual([undefined, undefined, undefined]);
  });
  it('refuses anything else', () => {
    for (const value of [-1, 1.5, 40_321, 'soon', '1 hour', true, [15]]) expect(() => calendarAlertArg(value)).toThrow(/whole number of minutes/u);
  });
});

describe('an alert on its approval', () => {
  const zone = 'Europe/Madrid';
  const once = { summary: 'Dentist', start_at: Date.parse('2027-01-15T09:00Z'), end_at: Date.parse('2027-01-15T10:00Z'), timezone: zone };
  const maths = { ...once, summary: 'Maths', repeat_weekly_on: ['fri'], repeat_until: '2027-04-02' };
  const added = (args: Record<string, unknown>) => calendarWriteLine('calendar.create', args, undefined, zone)!.rest;
  const changed = (args: Record<string, unknown>, labels = {}) =>
    calendarWriteLine('calendar.update', { source_id: 'e', ...args }, { source_id: { e: 'Dentist' }, ...labels }, zone)!.rest;

  it('reads the same for one event and a repeating one', () => {
    expect(added({ ...once, alert_minutes_before: 60 })).toEqual(['Alert: 1 hour before']);
    expect(added({ ...maths, alert_minutes_before: '15' })).toEqual(['From 15 Jan to 2 Apr 2027 (12 dates)', 'Alert: 15 minutes before']);
    expect(added({ ...once, alert_minutes_before: 'none' })).toEqual(['Alert: None']);
    expect(Object.keys(tier1CallDetails('calendar.create', { ...maths, alert_minutes_before: 0, location: 'Room 4' }).args))
      .toEqual(['summary', 'Repeats', 'First date', 'Last date', 'Alert', 'timezone', 'location']);
  });
  it('is a day and a time for an all-day event', () => {
    const day = { ...once, start_at: Date.UTC(2027, 0, 15), end_at: Date.UTC(2027, 0, 16), is_all_day: true };
    expect(added({ ...day, alert_minutes_before: 360 })).toEqual(['Alert: The day before at 18:00']);
    expect(added({ ...day, repeat_weekly_on: ['fri'], repeat_until: '2027-01-22', alert_minutes_before: 360 })).toEqual(['From 15 Jan to 22 Jan 2027 (2 dates)', 'Alert: The day before at 18:00']);
    // Which kind of event a change is of, only the server knows.
    expect(changed({ alert_minutes_before: 360 }, { alert_minutes_before: { '360': 'The day before at 18:00' } })).toEqual(['Alert: The day before at 18:00']);
  });
  it('says which dates a change is for', () => {
    expect(changed({ alert_minutes_before: 10 })).toEqual(['Alert: 10 minutes before']);
    expect(changed({ alert_minutes_before: 10, all_later_dates: false })).toEqual(['Alert: 10 minutes before']);
    expect(changed({ alert_minutes_before: 10, all_later_dates: true })).toEqual(['Alert: 10 minutes before', 'Dates: This date and all later ones']);
    expect(changed({ alert_minutes_before: 10, all_later_dates: true }, { all_later_dates: { true: 'This date and the 35 after it, on Mon, Wed, Fri' } }))
      .toEqual(['Alert: 10 minutes before', 'Dates: This date and the 35 after it, on Mon, Wed, Fri']);
  });
  it('⛔ has no row in a call that says nothing of it, and shows one it cannot read as it came', () => {
    for (const nothing of [null, '', undefined]) {
      expect(added({ ...once, alert_minutes_before: nothing })).toEqual([]);
      expect(added({ ...maths, alert_minutes_before: nothing })).toEqual(['From 15 Jan to 2 Apr 2027 (12 dates)']);
      expect(changed({ status: 'cancelled', alert_minutes_before: nothing })).toEqual(['New status: cancelled']);
      expect(Object.keys(tier1CallDetails('calendar.update', { source_id: 'e', alert_minutes_before: nothing, all_later_dates: null }).args)).toEqual(['Event']);
    }
    expect(changed({ alert_minutes_before: 'soon' })).toEqual(['Alert: soon']);
  });
  it('is an occasion’s own words in `work.create`, not an event’s', () => {
    expect(tier1CallDetails('work.create', { kind: 'occasion', title: 'Dentist', on: '2027-01-15', time: '10:00', alert_minutes_before: 0 }).args.Alert).toBe('At the time');
  });
});
