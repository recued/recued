import { expect, it } from 'vitest';
import type { CalendarImportRepeat, CalendarImportTiming } from '@recued/contracts';
import { calendarImportDateChange, calendarImportGoesOn, calendarImportWhen } from '../calendar-import-copy.js';

const at = (start: string, end: string, timezone = 'Europe/Madrid'): CalendarImportTiming =>
  ({ start_at: Date.parse(start), end_at: Date.parse(end), timezone, is_all_day: false });
const allDay = (first: string, end: string): CalendarImportTiming =>
  ({ start_at: Date.parse(first), end_at: Date.parse(end), timezone: 'America/Los_Angeles', is_all_day: true });
/** Formatters put a narrow space before PM and thin ones around a dash. */
const plain = (words: string) => words.replace(/\s/gu, ' ');
const first = at('2027-01-11T09:00+01:00', '2027-01-11T10:00+01:00'), last = at('2027-04-07T09:00+02:00', '2027-04-07T10:00+02:00');
const weekly = (repeat: Partial<CalendarImportRepeat>, timing = first) => plain(calendarImportWhen({ timing, repeat: { on: 'Every Mon, Wed', usual: first, last, count: 25, ...repeat } }));

it('says when one event is', () => {
  expect(plain(calendarImportWhen({ timing: first }))).toBe('Jan 11, 2027, 9:00 – 10:00 AM · Europe/Madrid');
  expect(plain(calendarImportWhen({ timing: allDay('2027-01-11', '2027-01-13') }))).toBe('Jan 11 – 12, 2027 · All day');
  expect(plain(calendarImportWhen({ timing: { ...first, timezone: 'Romance Standard Time' } }))).toBe('Jan 11, 2027, 8:00 – 9:00 AM · UTC');
});

it('says how an event repeats, at its usual time even when its first date was moved', () => {
  expect(weekly({})).toBe('Every Mon, Wed · 9:00 AM – 10:00 AM · Jan 11 – Apr 7, 2027 · 25 dates · Europe/Madrid');
  expect(weekly({ on: undefined }, at('2027-01-12T16:00+01:00', '2027-01-12T17:00+01:00')))
    .toBe('9:00 AM – 10:00 AM · Jan 12 – Apr 7, 2027 · 25 dates · Europe/Madrid');
  expect(weekly({ on: 'Every Mon', last: first, count: 1 })).toBe('Every Mon · 9:00 AM – 10:00 AM · Jan 11, 2027 · 1 date · Europe/Madrid');
  const shift = at('2027-01-11T22:00+01:00', '2027-01-12T06:00+01:00');
  expect(weekly({ on: 'Every Mon', usual: shift, last: shift, count: 1 }, shift)).toBe('Every Mon · 10:00 PM – 6:00 AM · Jan 11, 2027 · 1 date · Europe/Madrid');
  const weekend = allDay('2027-01-09', '2027-01-11');
  expect(weekly({ on: 'Every Sat', usual: weekend, last: allDay('2027-01-23', '2027-01-25'), count: 3 }, weekend))
    .toBe('Every Sat · 2 days each time · Jan 9 – 23, 2027 · 3 dates');
});

it('says when the file goes on after the dates it adds', () => {
  expect(calendarImportGoesOn({ usual: first, last, count: 25, continues: true }))
    .toBe('The file goes on after Apr 7, 2027. Import it again later to add more dates.');
});

it('names each date an update changes', () => {
  expect(plain(calendarImportDateChange({ before: first, after: at('2027-01-12T16:00+01:00', '2027-01-12T17:00+01:00') })))
    .toBe('Mon, Jan 11, 2027, 9:00 – 10:00 AM moves to Tue, Jan 12, 2027, 4:00 – 5:00 PM');
  expect(plain(calendarImportDateChange({ before: first }))).toBe('Mon, Jan 11, 2027, 9:00 – 10:00 AM: removed');
  expect(plain(calendarImportDateChange({ after: first }))).toBe('Mon, Jan 11, 2027, 9:00 – 10:00 AM: added');
  expect(plain(calendarImportDateChange({ before: first, after: first }))).toBe('Mon, Jan 11, 2027, 9:00 – 10:00 AM: other details change');
  expect(plain(calendarImportDateChange({ after: allDay('2027-01-11', '2027-01-12') }))).toBe('Mon, Jan 11, 2027 · All day: added');
});
