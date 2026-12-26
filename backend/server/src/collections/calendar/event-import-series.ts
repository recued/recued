/** 2026-12-23 — a calendar file's repeating event, kept on the Recued calendar as New event keeps a weekly one: a series
 *  for each of its weekdays, so a class can later be moved or ended from one of its dates. "The first Monday" is a
 *  series on Mondays with weeks between. "The 15th" is one series, on whatever days it falls. */
import {
  BOOKING_DAY_NAMES, calendarMonthDayWords, calendarNthWords, calendarWeeklyDaysWords, DAY_MS, LOCAL_CALENDAR_WEEKLY_LIMIT, PURSUIT_DAYS, pursuitDaysWords,
  zoneOffsetMsAt,
  type CalendarImportRepeat, type CalendarImportTiming, type CanonicalEvent,
} from '@recued/contracts';
import { icsClock, ICS_MAX_DESCRIPTION } from '@recued/transforms';
import { firstProp, parseIcsDoc, type IcsDocComponent } from './caldav-ics.js';
import { expandCalDavObject, parseRRuleString } from './caldav-provider.js';
import type { CalendarCollectionTable, CalendarRowSnapshot } from './calendar-table.js';
import { readIcsSeries } from './feed-provider.js';
import { importedSeriesId, seriesUid, upcoming } from './local-weekly-series.js';

/** The longest repeat a series keeps whole, less half a day for the clock changes on the way. */
const WHOLE_MS = (LOCAL_CALENDAR_WEEKLY_LIMIT * 7 - 0.5) * DAY_MS;
/** One with no end, or a later one, is added a year at a time. */
const YEAR_MS = 366 * DAY_MS;

export const NOTES_TOO_LONG = 'The event notes exceed the import limit';

export type ImportedEvent = Omit<CanonicalEvent, 'source_id' | 'ical_uid' | 'created_at' | 'updated_at'>;
/** A date in the file: the day its rule puts it on, in days since 1970, which a moved date keeps. `weekday` is its
 *  series', or null for an event that repeats by date. */
export interface ImportedDate { day: number; weekday: number | null; event: ImportedEvent }
/** `on` is how it repeats, in words, or empty for an unusual rule. */
export interface ImportedRepeat { uid: string; dates: ImportedDate[]; on: string; continues: boolean }
/** A date an earlier import saved. `copy` and `weekday` are its series', and `week` its number there, from 0. */
export interface SavedDate { copy: number; weekday: number | null; week: number; row: CalendarRowSnapshot }

/** Sunday is 0. */
const weekdayOf = (day: number): number => new Date(day * DAY_MS).getUTCDay();
/** Weeks since 1970, from Monday. */
const weekOf = (day: number): number => Math.floor((day + 3) / 7);
const daysWhere = (has: (weekday: number) => boolean) => PURSUIT_DAYS.filter((_, index) => has((index + 1) % 7));

/** A rule in words. An unusual one has none, since "Every month" would be wrong for one that only runs in autumn. */
const ruleWords = ({ freq, interval, byday, bymonthday, bymonth, bysetpos }: ReturnType<typeof parseRRuleString>,
  dates: readonly ImportedDate[], startDate: number): string => {
  if (freq === 'DAILY' || freq === 'WEEKLY') return bymonth.length || bymonthday.length || bysetpos.length ? ''
    : calendarWeeklyDaysWords(daysWhere(weekday => dates.some(date => weekdayOf(date.day) === weekday)), interval);
  const unit = freq === 'MONTHLY' ? 'month' : 'year';
  const every = interval > 1 ? `Every ${interval} ${unit}s` : `Every ${unit}`;
  if (freq === 'YEARLY') return dates.every(({ day }, index) => !index || day - dates[index - 1]!.day > 300) ? every : '';
  const group = byday.length === 1 ? BOOKING_DAY_NAMES[(byday[0]!.weekday + 6) % 7]! : byday.length === 7 ? 'day'
    : [1, 2, 3, 4, 5].every(weekday => byday.some(day => day.weekday === weekday)) && byday.length === 5 ? 'weekday' : undefined;
  const on = bymonth.length || byday.length && bymonthday.length ? []
    : bysetpos.length && byday.length ? group ? bysetpos.map(nth => `${calendarNthWords(nth)} ${group}`) : []
    : byday.length ? byday.every(day => day.nth) ? byday.map(({ nth, weekday }) => calendarMonthDayWords({ nth, weekday: PURSUIT_DAYS[(weekday + 6) % 7]! })) : []
    : (bymonthday.length ? bymonthday : [startDate]).map(day => calendarMonthDayWords({ day }));
  return on.length ? `${every} on the ${on.join(' and the ')}` : '';
};

/** Reads a file's repeating events by their ID. One that cannot be kept throws what to tell the owner. */
export const repeatingEventReader = (text: string, timeZone: string, now: number) => {
  const unreadable = (): Error => new Error('Recued cannot read how this event repeats');
  const byId = new Map<string, IcsDocComponent[]>();
  let doc: ReturnType<typeof parseIcsDoc> | undefined;
  try { doc = parseIcsDoc(text, true); } catch { /* Each event says it cannot be read. */ }
  for (const component of doc?.roots.flatMap(root => root.children) ?? []) {
    const uid = component.name === 'VEVENT' ? firstProp(doc!, component, 'UID')?.value.trim() : undefined;
    if (uid) byId.set(uid, [...byId.get(uid) ?? [], component]);
  }
  const clock = icsClock(text, { timeZone });
  return (uid: string, common: ImportedEvent): ImportedRepeat => {
    if (!doc) throw unreadable();
    let series: ReturnType<typeof readIcsSeries>;
    try { series = readIcsSeries(doc, clock, byId.get(uid) ?? []); } catch { throw unreadable(); }
    const { master, overrides } = series;
    if (!master?.rrule) throw unreadable();
    const within = (windowStart: number, windowEnd: number) =>
      expandCalDavObject({ doc: doc!, clock, uid, master, overrides }, { windowStart, windowEnd }).occurrences
        .filter(({ event }) => event.status !== 'cancelled');
    const rule = parseRRuleString(master.rrule);
    // "The 15th" and "the last working day" are on changing weekdays.
    const byDate = rule.byday.length ? rule.bysetpos.length > 0 && rule.byday.length > 1 : rule.freq === 'MONTHLY' || rule.freq === 'YEARLY';
    const endless = rule.count === undefined && rule.until === undefined;
    const goesOnAfter = (at: number): boolean => endless || within(at, at + 10 * YEAR_MS).length > 0;
    const long = goesOnAfter(master.dtstart + WHOLE_MS);
    // A day of slack: an all-day event starts at midnight where its owner is.
    const from = long ? Math.max(master.dtstart, now - DAY_MS) : master.dtstart;
    const to = from + (long ? YEAR_MS : WHOLE_MS);
    const found = within(from, to - 1).sort((a, b) => a.key - b.key);
    // Outlook names zones in its own way. Where the owner's zone shows every date at the same hour, it is that zone.
    const timezone = common.timezone === 'UTC' && master.startForm.kind === 'zoned'
      && found.every(({ key, event, start }) => event !== master || key - start === zoneOffsetMsAt(start, timeZone)) ? timeZone : common.timezone;
    const dates = found.map(({ key, event, start, end }): ImportedDate => {
      if (end <= start) throw unreadable();
      if ((event.description?.length ?? 0) > ICS_MAX_DESCRIPTION) throw new Error(NOTES_TOO_LONG);
      const day = Math.floor(key / DAY_MS);
      return { day, weekday: byDate ? null : weekdayOf(day), event: { ...common, timezone, start_at: start, end_at: end,
        // A date the file changed says what it is itself.
        ...(event === master ? {} : { summary: event.summary?.trim() || common.summary, location: event.location ?? '', description: event.description ?? '',
          status: event.status, is_all_day: event.isAllDay, timezone: event.isAllDay ? timeZone : timezone,
          ...(event.markedPrivate ? { marked_private: true } : {}) }) } };
    }).filter(({ event }) => !long || upcoming(event, now));
    if (!dates.length) throw new Error('It has no dates to add');
    // A changed date the rule does not reach can share a day with one it does.
    if (new Set(dates.map(date => date.day)).size !== dates.length) throw unreadable();
    if (byDate && new Set(dates.map(date => weekOf(date.day))).size !== dates.length) {
      throw new Error('It repeats by date and has two dates in one week, which the Recued calendar cannot keep');
    }
    return { uid, dates, on: ruleWords(rule, dates, new Date(master.startWall).getUTCDate()), continues: long && goesOnAfter(to) };
  };
};

/** What earlier imports of this event left on the calendar. The owner can remove past events, so a copy may be gone
 *  while the next one is still there. */
export const savedDates = (table: CalendarCollectionTable, uid: string): SavedDate[] => {
  const weekdays = [0, 1, 2, 3, 4, 5, 6, null];
  const uidsOf = (copy: number) => weekdays.map(weekday => seriesUid(importedSeriesId(uid, weekday, copy)));
  const dates: SavedDate[] = [];
  if (!table.listSnapshots({ ical_uid: [...uidsOf(0), ...uidsOf(1)], limit: 1 }).length) return dates;
  for (let copy = 0, missing = 0; missing < 2; copy += 1) {
    const found = uidsOf(copy).flatMap((ical_uid, index) => table.listSnapshots({ ical_uid, limit: LOCAL_CALENDAR_WEEKLY_LIMIT })
      .map(row => ({ copy, weekday: weekdays[index]!, week: Number(row.source_id.slice(row.source_id.lastIndexOf('-') + 1)) - 1, row })));
    missing = found.length ? 0 : missing + 1;
    dates.push(...found);
  }
  return dates;
};

export interface PlacedDate { date: ImportedDate; series: string; week: number; saved?: CalendarRowSnapshot }
/** Where each of the file's dates goes: to the event saved for that week, which keeps its reminders and notes, or to a
 *  free week of its series. When a week is outside what the saved series can number, every date goes to a new one. */
export const placeDates = (uid: string, dates: readonly ImportedDate[], saved: readonly SavedDate[]): PlacedDate[] => {
  const place = (copy: number): PlacedDate[] => {
    const rows = saved.filter(row => row.copy === copy);
    const byWeek = new Map(rows.map(({ weekday, week, row }) => [`${weekday}/${week}`, row]));
    // The owner may have moved some, so the week most of them agree on is the series' first.
    const firstWeek = new Map([...new Set(rows.map(row => row.weekday))].map(weekday => [weekday, mostCommon(rows
      .filter(row => row.weekday === weekday).map(({ week, row: { event } }) => weekOf(Math.floor((event.start_at
        + (event.is_all_day ? 0 : zoneOffsetMsAt(event.start_at, event.timezone))) / DAY_MS)) - week))]));
    return dates.map((date): PlacedDate => {
      const { weekday } = date;
      if (!firstWeek.has(weekday)) firstWeek.set(weekday, weekOf(date.day));
      const week = weekOf(date.day) - firstWeek.get(weekday)!;
      const match = byWeek.get(`${weekday}/${week}`);
      return { date, series: importedSeriesId(uid, weekday, copy), week, ...(match ? { saved: match } : {}) };
    });
  };
  const latest = saved.reduce((copy, date) => Math.max(copy, date.copy), 0);
  const placed = place(latest);
  return placed.every(({ week }) => week >= 0 && week < LOCAL_CALENDAR_WEEKLY_LIMIT) ? placed : place(latest + 1);
};
const mostCommon = <T>(values: readonly T[]): T => {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].reduce((best, next) => next[1] > best[1] ? next : best)[0];
};

export const timingOf = ({ start_at, end_at, timezone, is_all_day }: CalendarImportTiming): CalendarImportTiming =>
  ({ start_at, end_at, timezone, is_all_day });
/** The first date and how it repeats, for the review. */
const describe = (dates: readonly CalendarImportTiming[], on: string, continues: boolean):
{ timing: CalendarImportTiming; repeat: CalendarImportRepeat } => {
  const events = [...dates].sort((a, b) => a.start_at - b.start_at);
  const clocks = events.map(({ start_at, end_at, timezone, is_all_day }) =>
    `${is_all_day ? 'all day' : (start_at + zoneOffsetMsAt(start_at, timezone)) % DAY_MS}/${end_at - start_at}`);
  return { timing: timingOf(events[0]!), repeat: { ...(on ? { on } : {}), usual: timingOf(events[clocks.indexOf(mostCommon(clocks))]!),
    last: timingOf(events.at(-1)!), count: events.length, ...(continues ? { continues } : {}) } };
};
export const describeImported = ({ dates, on, continues }: Pick<ImportedRepeat, 'dates' | 'on' | 'continues'>) =>
  describe(dates.map(date => date.event), on, continues);
export const describeSaved = (dates: readonly SavedDate[]) =>
  describe(dates.map(date => date.row.event), pursuitDaysWords(daysWhere(weekday => dates.some(date => date.weekday === weekday))), false);
