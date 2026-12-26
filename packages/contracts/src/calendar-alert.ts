/** D-117 follow-up (2026-12-24) — an event's alert: the ones a form offers, how one reads, and when it comes.
 *
 *  An event keeps its own alerts in `CanonicalEvent.reminders`, in minutes before it starts. With none there, nothing is set on
 *  the event: Recued's usual alert for every event with a time stands (Settings, What you are notified about), or a connected
 *  calendar's own default. An empty list is an event that wants none.
 *
 *  An all-day event counts back from the midnight its first day starts at, as Google and Outlook count it: 360 is 18:00 the day
 *  before. */
import type { CanonicalEvent } from './calendar.js';
import { allDayEventDays } from './calendar-days.js';
import { isCalendarEventAlertMinutes, type CalendarEventAlertSetting } from './calendar-event-rpc.js';
import { calendarWallClockCandidates } from './calendar-wall-clock.js';
import { DAY_MS } from './due-day.js';
import { pursuitDaysWords, type PursuitDay } from './yours.js';

const DAY = 1440;
/** The alerts offered for an event with a time. */
export const CALENDAR_ALERT_CHOICES: readonly number[] = [0, 5, 10, 15, 30, 60, 120, DAY, 2 * DAY, 7 * DAY];
/** And for an all-day one: the day before at 18:00 and at 09:00, two days and a week before at 09:00. */
export const CALENDAR_ALL_DAY_ALERT_CHOICES: readonly number[] = [360, 900, DAY + 900, 6 * DAY + 900];

/** An all-day event's alert by the days before it and the time of day there. */
const dayBefore = (minutes: number): { readonly days: number; readonly time: string } => {
  const days = Math.ceil(minutes / DAY), at = days * DAY - minutes;
  return { days, time: `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}` };
};
const UNITS: ReadonlyArray<readonly [size: number, name: string]> = [[7 * DAY, 'week'], [DAY, 'day'], [60, 'hour'], [1, 'minute']];

/** An alert in words: "At the start", "15 minutes before", "1 day before", and an all-day event's "The day before at 18:00". */
export const calendarAlertWords = (minutes: number, isAllDay = false): string => {
  if (isAllDay) {
    const { days, time } = dayBefore(minutes);
    return `${days === 0 ? 'On the day' : days === 1 ? 'The day before' : days === 7 ? '1 week before' : `${days} days before`} at ${time}`;
  }
  if (minutes === 0) return 'At the start';
  const [size, name] = UNITS.find(([unit]) => minutes % unit === 0)!;
  const count = minutes / size;
  return `${count} ${name}${count === 1 ? '' : 's'} before`;
};

/** The dates of a repeating event from one of them on, on all its weekdays: "This date and the 4 after it, on Mon, Wed, Fri". One that
 *  repeats by the date names no weekday. */
export const calendarLaterDatesWords = (count: number, days: readonly PursuitDay[]): string => count === 1 ? 'This date, the last'
  : `This date and the ${count - 1} after it${days.length === 7 ? ', every day' : days.length ? `, on ${pursuitDaysWords(days)}` : ''}`;

/** The alerts set on an event itself, the earliest first: `[]` for one that wants none, undefined when nothing is set on it. */
export const calendarEventAlerts = (event: Pick<CanonicalEvent, 'reminders'>): number[] | undefined => event.reminders === undefined ? undefined
  : [...new Set(event.reminders.map(({ minutes }) => minutes).filter(isCalendarEventAlertMinutes))].sort((a, b) => b - a);

/** What an alert is set to, as the event keeps it. */
export const calendarAlertReminders = (setting: CalendarEventAlertSetting): CanonicalEvent['reminders'] =>
  setting === 'usual' ? undefined : setting === null ? [] : [{ method: 'popup', minutes: setting }];

/** The instant an alert comes. An all-day event's is a time of day in `zone`: "the day before at 09:00" is 09:00 there, whatever its
 *  clocks do that week. Where the clocks skip that time, it is as many minutes before that day. */
export const calendarAlertAt = (
  event: Pick<CanonicalEvent, 'start_at' | 'end_at' | 'is_all_day'>, minutes: number, zone: string,
): number => {
  if (!event.is_all_day) return event.start_at - minutes * 60_000;
  const first = Date.parse(`${allDayEventDays(event).first}T00:00:00Z`);
  const { days, time } = dayBefore(minutes);
  const on = (at: number, clock: string): number | undefined =>
    calendarWallClockCandidates(`${new Date(at).toISOString().slice(0, 10)}T${clock}`, zone)[0];
  return on(first - days * DAY_MS, time) ?? (on(first, '00:00') ?? first) - minutes * 60_000;
};

/** The alert a call of Chat or an AI app asks for (`alert_minutes_before`): its minutes, `null` for "none", and undefined where the
 *  call says nothing of it. ⛔ `null` and '' say nothing: a model fills an argument it has nothing for with one, and a call that only
 *  moved an event would take its alert away. Throws what is wrong with any other value. */
export const calendarAlertArg = (value: unknown): number | null | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const said = typeof value === 'string' ? value.trim().toLowerCase() : value;
  if (said === 'none') return null;
  const minutes = typeof said === 'string' && /^\d+$/u.test(said) ? Number(said) : said;
  if (isCalendarEventAlertMinutes(minutes)) return minutes;
  throw new Error('An alert is a whole number of minutes before the event, from 0 to 40320 (four weeks), or "none".');
};
