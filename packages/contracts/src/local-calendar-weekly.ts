import type { CalendarEventCreateRequest } from './calendar-event-rpc.js';
import { calendarEventDay, calendarRepeatDays, calendarRepeatFirstDay, type CalendarEventRepeat } from './calendar-repeat.js';
import { calendarWallClockCandidates, calendarWallClockValue } from './calendar-wall-clock.js';
import { normalizeAllDaySpan } from './calendar-days.js';
import { calendarDayMs, DAY_MS } from './due-day.js';
import { zoneOffsetMsAt } from './zoned-wall-clock.js';

export const LOCAL_CALENDAR_WEEKLY_LIMIT = 104;
const WEEK_MS = 7 * DAY_MS;
type Span = Pick<CalendarEventCreateRequest, 'start_at' | 'end_at'>;
type RepeatedEvent = Span & Pick<CalendarEventCreateRequest, 'is_all_day' | 'timezone'>;

/** The event a whole number of days later, at the same time on its own clock. */
const spansAfter = (event: RepeatedEvent, distances: readonly number[]): Span[] => {
  const { start_at, end_at, is_all_day, timezone } = event;
  const wallStart = is_all_day ? '' : calendarWallClockValue(start_at, timezone, 'millisecond');
  const shifted = (stamp: string, at: number, elapsed: number): number => {
    const day = calendarDayMs(stamp.slice(0, 10));
    if (day === null) throw new Error('Choose valid event dates and times.');
    const date = new Date(day + elapsed).toISOString().slice(0, 10);
    const candidates = calendarWallClockCandidates(date + stamp.slice(10), timezone);
    if (candidates.length === 0) throw new Error(`A time on ${date} falls in a clock change. Choose another event time.`);
    if (candidates.length === 1) return candidates[0]!;
    // Reuse the original offset when it is one of the two readings.
    const offset = zoneOffsetMsAt(at, timezone);
    return candidates.find(candidate => zoneOffsetMsAt(candidate, timezone) === offset) ?? candidates[0]!;
  };

  const wallEnd = is_all_day ? '' : calendarWallClockValue(end_at, timezone, 'millisecond');
  return distances.map(elapsed => {
    if (!elapsed) return { start_at, end_at };
    const start = is_all_day ? start_at + elapsed : shifted(wallStart, start_at, elapsed);
    const end = is_all_day ? end_at + elapsed : shifted(wallEnd, end_at, elapsed);
    if (end <= start) throw new Error('An occurrence would end before it starts. Choose different event times.');
    return { start_at: start, end_at: end };
  });
};

/** One series of a repeating event as a Recued calendar keeps it: its dates, each numbered by its week from the first.
 *  On one weekday its later dates can be moved together, and on dates such as "the 15th" they cannot. */
export interface LocalCalendarSeries { weekday: boolean; dates: Array<Span & { week: number }> }

/** The bounded series of a repeating event, on its own clock for both ends. Each weekday is a series of its own, so moving
 *  or ending Wednesday's class leaves Monday's as it is. An event by date is one series, on whatever weekdays it falls. */
export const localCalendarSeries = (repeat: CalendarEventRepeat, event: RepeatedEvent): LocalCalendarSeries[] => {
  if (repeat.until_date === undefined) throw new Error('Choose an end date for this repeating event.');
  const weekday = repeat.frequency === 'weekly' || 'nth' in repeat.on[0]!;
  const first = calendarEventDay(event), series = new Map<number, number[]>();
  // No more dates than every weekday can have, and one to tell that there are too many.
  for (const day of calendarRepeatDays(repeat, event, 7 * LOCAL_CALENDAR_WEEKLY_LIMIT + 1)) {
    const ahead = (day - first) / DAY_MS, key = weekday ? ahead % 7 : 0;
    series.set(key, [...series.get(key) ?? [], ahead]);
  }
  return [...series.values()].map(ahead => {
    const weeks = ahead.map(days => Math.floor((days - ahead[0]!) / 7));
    if (weeks.at(-1)! >= LOCAL_CALENDAR_WEEKLY_LIMIT) throw new Error(`Choose an end date less than ${LOCAL_CALENDAR_WEEKLY_LIMIT} weeks after the first event.`);
    if (new Set(weeks).size !== weeks.length) throw new Error('The Recued calendar cannot keep two dates in one week as one event. Add an event for each.');
    return { weekday, dates: spansAfter(event, ahead.map(days => days * DAY_MS)).map((span, index) => ({ ...span, week: weeks[index]! })) };
  });
};

/** Every date of a bounded repeat, in order. */
export const localCalendarRepeatSpans = (repeat: CalendarEventRepeat, event: RepeatedEvent): Span[] =>
  localCalendarSeries(repeat, event).flatMap(({ dates }) => dates.map(({ start_at, end_at }) => ({ start_at, end_at })))
    .sort((a, b) => a.start_at - b.start_at);

/** The first `most` dates of any repeat, in order, one with no end too. A date on which its time falls in a clock change is left out. */
export const calendarRepeatSpans = (repeat: CalendarEventRepeat, event: RepeatedEvent, most: number): Span[] => {
  const first = calendarEventDay(event);
  return calendarRepeatDays(repeat, event, most).flatMap(day => {
    try { return spansAfter(event, [day - first]); } catch { return []; }
  });
};

/** Resolve scheduled weeks using the anchor's local start and end. */
export const localCalendarWeeklySpansForWeeks = (event: RepeatedEvent, weeks: readonly number[]): Span[] =>
  spansAfter(event, weeks.map(week => week * WEEK_MS));

/** An event moved to the first day its repeat falls on, from its own on, at the same time on its own clock. */
export const calendarEventOnFirstDate = (given: RepeatedEvent, repeat: CalendarEventRepeat): Span => {
  const event = given.is_all_day ? { ...given, ...normalizeAllDaySpan(given.start_at, given.end_at, given.timezone) } : given;
  return spansAfter(event, [calendarRepeatFirstDay(repeat, event) - calendarEventDay(event)])[0]!;
};
