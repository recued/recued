import type { CalendarEventCreateRequest, CalendarEventWeeklyRepeat } from './calendar-event-rpc.js';
import { calendarWallClockCandidates, calendarWallClockValue } from './calendar-wall-clock.js';
import { calendarDayMs, DAY_MS } from './due-day.js';
import { zoneOffsetMsAt } from './zoned-wall-clock.js';

export const LOCAL_CALENDAR_WEEKLY_LIMIT = 104;
const WEEK_MS = 7 * DAY_MS;
type Span = Pick<CalendarEventCreateRequest, 'start_at' | 'end_at'>;
type WeeklyEvent = Span & Pick<CalendarEventCreateRequest, 'is_all_day' | 'timezone'>;

/** Enumerate a bounded series using the event's local clock for both ends. */
export const localCalendarWeeklySpans = (
  repeat: CalendarEventWeeklyRepeat,
  event: WeeklyEvent,
): Span[] => {
  if (!repeat.until_date) throw new Error('Choose an end date for this local weekly series.');
  const until = calendarDayMs(repeat.until_date);
  const { start_at, is_all_day, timezone } = event;
  const wallStart = is_all_day ? '' : calendarWallClockValue(start_at, timezone, 'millisecond');
  const firstDay = is_all_day ? start_at : calendarDayMs(wallStart.slice(0, 10));
  if (until === null || firstDay === null || until < firstDay) throw new Error('The repeat end date must be on or after the first event.');
  const count = 1 + Math.floor((until - firstDay) / WEEK_MS);
  if (count > LOCAL_CALENDAR_WEEKLY_LIMIT) throw new Error(`Choose an end date within ${LOCAL_CALENDAR_WEEKLY_LIMIT} weekly occurrences.`);
  return localCalendarWeeklySpansForWeeks(event, Array.from({ length: count }, (_, week) => week));
};

/** Resolve scheduled weeks using the anchor's local start and end. */
export const localCalendarWeeklySpansForWeeks = (event: WeeklyEvent, weeks: readonly number[]): Span[] => {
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
  return weeks.map(week => {
    if (!week) return { start_at, end_at };
    const elapsed = week * WEEK_MS;
    const start = is_all_day ? start_at + elapsed : shifted(wallStart, start_at, elapsed);
    const end = is_all_day ? end_at + elapsed : shifted(wallEnd, end_at, elapsed);
    if (end <= start) throw new Error('An occurrence would end before it starts. Choose different event times.');
    return { start_at: start, end_at: end };
  });
};
