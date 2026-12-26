/** The repeat a `calendar.create` call asks for, read the same way by the tool, its check and its approval. */
import { calendarWallClockValue } from './calendar-wall-clock.js';
import { allDayEventDays } from './calendar-days.js';
import { calendarRepeatDays, calendarRepeatWords, normalizeCalendarEventRepeat, type CalendarEventRepeat, type CalendarMonthDay } from './calendar-repeat.js';
import { calendarDayMs, DAY_MS } from './due-day.js';
import { PURSUIT_DAYS } from './yours.js';

type CallArgs = Readonly<Record<string, unknown>>;
/** An argument as given: a model fills one it has nothing for with null, '' or an empty list. */
const given = (args: CallArgs, key: string): unknown => {
  const value = args[key];
  return value === null || value === '' || Array.isArray(value) && value.length === 0 ? undefined : value;
};

/** The arguments that make an event repeat. */
export const CALENDAR_CREATE_REPEAT_ARGS = ['repeat_weekly_on', 'repeat_every_weeks', 'repeat_monthly_on', 'repeat_every_months', 'repeat_until'] as const;

const NTH = ['first', 'second', 'third', 'fourth', 'fifth'];
/** A day of the month as a call writes it: "15", "last day", "first monday" or "last friday". */
const readMonthDay = (value: unknown): CalendarMonthDay => {
  const words = String(value).trim().toLowerCase().replace(/^the /u, '').replace(/ of (?:the|each|every) month$/u, '').replace(/[\s_-]+/gu, ' ');
  const [, date] = /^(\d{1,2})(?:st|nd|rd|th)?$/u.exec(words) ?? [];
  if (date !== undefined) return { day: Number(date) };
  if (words === 'last day') return { day: -1 };
  const [, nth, day] = /^(first|second|third|fourth|fifth|last|[1-5](?:st|nd|rd|th)) (mon|tue|wed|thu|fri|sat|sun)(?:s|nes|rs|ur)?(?:day)?$/u.exec(words) ?? [];
  const weekday = PURSUIT_DAYS.find(name => name === day);
  if (nth === undefined || weekday === undefined) throw new Error(`"${String(value)}" is not a day Recued can repeat on every month.`);
  return { nth: nth === 'last' ? -1 : NTH.includes(nth) ? NTH.indexOf(nth) + 1 : Number(nth[0]), weekday };
};

/** The repeat the call asks for; undefined for an event that happens once. Throws what is wrong with it. */
export const calendarCreateRepeat = (args: CallArgs): CalendarEventRepeat | undefined => {
  const days = given(args, 'repeat_weekly_on'), monthly = given(args, 'repeat_monthly_on'), until_date = given(args, 'repeat_until');
  // Every one of them is what a repeat does anyway, and a model fills it in.
  const interval = (key: string): unknown => given(args, key) === 1 ? undefined : given(args, key);
  const every_weeks = interval('repeat_every_weeks'), every_months = interval('repeat_every_months');
  if (days !== undefined && monthly !== undefined) throw new Error('An event repeats by the week or by the month: send one call for each.');
  if (days !== undefined) {
    if (every_months !== undefined) throw new Error('An event on weekdays counts weeks: send `repeat_every_weeks`.');
    return normalizeCalendarEventRepeat({ frequency: 'weekly', days, until_date, every_weeks });
  }
  if (monthly !== undefined) {
    if (every_weeks !== undefined) throw new Error('An event on days of the month counts months: send `repeat_every_months`.');
    return normalizeCalendarEventRepeat({ frequency: 'monthly', on: (Array.isArray(monthly) ? monthly : [monthly]).map(readMonthDay), until_date, every_months });
  }
  if (until_date === undefined && every_weeks === undefined && every_months === undefined) return undefined;
  throw new Error('To repeat, name the weekdays in `repeat_weekly_on` or the days of the month in `repeat_monthly_on`.');
};

/** What a repeating event comes to: its first and last date, and how many there are; neither of the two with no end. */
export interface CalendarRepeatDates { first: string; last?: string; count?: number }
export interface CalendarRepeatedCall { repeat: CalendarEventRepeat; words: string; dates: CalendarRepeatDates }

/** A repeating event's call in words ("Every Mon, Wed, Fri, 09:00–10:00") with its dates; undefined for an event that
 *  happens once, and for a call whose times or repeat cannot be read, which its own check refuses. */
export const calendarRepeatedCall = (args: CallArgs): CalendarRepeatedCall | undefined => {
  const { start_at, end_at, timezone } = args;
  if (typeof start_at !== 'number' || typeof end_at !== 'number' || typeof timezone !== 'string') return undefined;
  const event = { start_at, end_at, timezone, is_all_day: args.is_all_day === true };
  try {
    const repeat = calendarCreateRepeat(args);
    if (repeat === undefined) return undefined;
    const wall = (at: number) => calendarWallClockValue(at, timezone);
    const span = event.is_all_day ? allDayEventDays(event) : { first: wall(start_at).slice(0, 10), last: wall(end_at).slice(0, 10) };
    const later = (calendarDayMs(span.last)! - calendarDayMs(span.first)!) / DAY_MS;
    const time = event.is_all_day ? later === 0 ? 'all day' : `${later + 1} days each time`
      : `${wall(start_at).slice(11)}–${wall(end_at).slice(11)}${later === 0 ? '' : later === 1 ? ' the next day' : ` ${later} days later`}`;
    const days = repeat.until_date === undefined ? [] : calendarRepeatDays(repeat, event);
    return { repeat, words: `${calendarRepeatWords(repeat, event)}, ${time}`,
      dates: { first: span.first, ...(days.length > 0 ? { last: new Date(days.at(-1)!).toISOString().slice(0, 10), count: days.length } : {}) } };
  } catch { return undefined; }
};
