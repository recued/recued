/** 2026-12-23 — how a calendar event repeats: every week on some weekdays, or every month on some dates or weekdays. The
 *  New event form, Chat's `calendar.create`, its approval and the save all count its dates here. */
import type { CalendarEventCreateRequest } from './calendar-event-rpc.js';
import { ordinal } from './cron-presets.js';
import { calendarDayMs, DAY_MS, localDayAsDateOnly } from './due-day.js';
import { isPursuitDays, PURSUIT_DAYS, pursuitDaysWords, pursuitDayOf, type PursuitDay } from './yours.js';
import { zonedWallClockToEpochMs } from './zoned-wall-clock.js';

export interface CalendarEventWeeklyRepeat {
  frequency: 'weekly';
  /** Inclusive date in the event's time zone. */
  until_date?: string;
  /** The weekdays it falls on, the first event's own among them. Absent: that one alone. */
  days?: readonly PursuitDay[];
  /** Every so many weeks, counted in Monday-first weeks from the first event's. Absent: every week. */
  every_weeks?: number;
}
/** A date, or a weekday's place in the month: "the 15th", "the first Monday". -1 is the last one. */
export type CalendarMonthDay = { day: number } | { nth: number; weekday: PursuitDay };
export interface CalendarEventMonthlyRepeat {
  frequency: 'monthly';
  /** Inclusive date in the event's time zone. */
  until_date?: string;
  /** The days it falls on, the first event's own among them: all dates, or all weekdays. A month without one has none. */
  on: readonly CalendarMonthDay[];
  /** Every so many months, counted from the first event's. Absent: every month. */
  every_months?: number;
}
export type CalendarEventRepeat = CalendarEventWeeklyRepeat | CalendarEventMonthlyRepeat;
export const CALENDAR_REPEAT_MAX_WEEKS = 8;
export const CALENDAR_REPEAT_MAX_MONTHS = 12;

const placeUpTo = (value: unknown, most: number): value is number => value === -1 || Number.isInteger(value) && Number(value) >= 1 && Number(value) <= most;
/** Where a day comes in the month's order: the last ones after the rest. */
const orderOf = (on: CalendarMonthDay): number => 'day' in on ? on.day < 0 ? 32 : on.day : (on.nth < 0 ? 6 : on.nth) * 7 + PURSUIT_DAYS.indexOf(on.weekday);
const normalizeMonthDays = (value: unknown): CalendarMonthDay[] => {
  const on = (Array.isArray(value) ? value as unknown[] : []).map((given): CalendarMonthDay => {
    const { day, nth, weekday } = (given ?? {}) as Record<string, unknown>;
    if (placeUpTo(day, 31) && nth === undefined && weekday === undefined) return { day };
    if (day === undefined && placeUpTo(nth, 5) && isPursuitDays([weekday])) return { nth, weekday: weekday as PursuitDay };
    throw new Error('Choose the days of the month it repeats on.');
  }).sort((a, b) => orderOf(a) - orderOf(b));
  if (on.some(day => 'day' in day !== 'day' in on[0]!)) throw new Error('Choose dates or weekdays of the month, not both.');
  if (on.length === 0 || new Set(on.map(orderOf)).size !== on.length) throw new Error('Choose the days of the month it repeats on.');
  return on;
};

export const normalizeCalendarEventRepeat = (value: unknown): CalendarEventRepeat => {
  const { frequency, until_date, days, every_weeks, on, every_months } = (value ?? {}) as Record<string, unknown>;
  if (frequency !== 'weekly' && frequency !== 'monthly') throw new Error('Choose how often it repeats.');
  if (until_date !== undefined && (typeof until_date !== 'string' || calendarDayMs(until_date) === null)) throw new Error('Choose a valid repeat end date.');
  const every = (given: unknown, most: number, unit: string): number | undefined => {
    if (given === undefined || given === 1) return undefined;
    if (given === -1 || !placeUpTo(given, most)) throw new Error(`Choose a repeat from every ${unit} to every ${most} ${unit}s.`);
    return given;
  };
  const until = until_date === undefined ? {} : { until_date };
  if (frequency === 'monthly') {
    const months = every(every_months, CALENDAR_REPEAT_MAX_MONTHS, 'month');
    return { frequency, ...until, on: normalizeMonthDays(on), ...(months !== undefined ? { every_months: months } : {}) };
  }
  if (days !== undefined && !isPursuitDays(days)) throw new Error('Choose the weekdays it repeats on.');
  const weeks = every(every_weeks, CALENDAR_REPEAT_MAX_WEEKS, 'week');
  return { frequency, ...until, ...(days !== undefined ? { days: PURSUIT_DAYS.filter(day => days.includes(day)) } : {}), ...(weeks !== undefined ? { every_weeks: weeks } : {}) };
};

type RepeatedEvent = Pick<CalendarEventCreateRequest, 'start_at' | 'is_all_day' | 'timezone'>;
/** The day an event starts on, on its own clock, as that day's UTC midnight. */
export const calendarEventDay = (event: RepeatedEvent): number => event.is_all_day ? event.start_at : localDayAsDateOnly(event.start_at, event.timezone);
const weekdayOf = (day: number): PursuitDay => pursuitDayOf(new Date(day).toISOString().slice(0, 10));
const weekdayName = (day: PursuitDay): string => new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1 + PURSUIT_DAYS.indexOf(day)));

/** Months counted from year 0. */
const monthOf = (day: number): number => new Date(day).getUTCFullYear() * 12 + new Date(day).getUTCMonth();
const monthStart = (month: number): number => new Date(0).setUTCFullYear(Math.floor(month / 12), month % 12, 1);
/** The days of one month a repeat is on, in order. */
const daysInMonth = (on: readonly CalendarMonthDay[], month: number): number[] => {
  const start = monthStart(month), length = (monthStart(month + 1) - start) / DAY_MS;
  const dates = on.map(day => {
    if ('day' in day) return day.day < 0 ? length : day.day;
    const first = 1 + (PURSUIT_DAYS.indexOf(day.weekday) - PURSUIT_DAYS.indexOf(weekdayOf(start)) + 7) % 7;
    return first + 7 * (day.nth < 0 ? Math.floor((length - first) / 7) : day.nth - 1);
  });
  return [...new Set(dates)].filter(date => date <= length).sort((a, b) => a - b).map(date => start + (date - 1) * DAY_MS);
};

/** The calendar itself repeats after 400 years, so a day that has not come by then never does. */
const NEVER_MS = 146_097 * DAY_MS;
/** The days a repeat falls on from `first` to `until`, soonest first. */
function* daysOf(repeat: CalendarEventRepeat, first: number, until = first + NEVER_MS): Generator<number, void> {
  if (repeat.frequency === 'monthly') {
    for (let month = monthOf(first); monthStart(month) <= until; month += repeat.every_months ?? 1) {
      for (const day of daysInMonth(repeat.on, month)) if (day >= first && day <= until) yield day;
    }
    return;
  }
  // Weeks run Monday to Sunday, so a weekday already past in the first week waits for the next week it is on.
  const own = PURSUIT_DAYS.indexOf(weekdayOf(first)), step = 7 * (repeat.every_weeks ?? 1);
  const ahead = (repeat.days ?? [weekdayOf(first)]).map(day => PURSUIT_DAYS.indexOf(day) - own).map(days => days < 0 ? days + step : days).sort((a, b) => a - b);
  for (let week = first; week <= until; week += step * DAY_MS) {
    for (const days of ahead) if (week + days * DAY_MS <= until) yield week + days * DAY_MS;
  }
}

/** The day a repeat ends by. Refuses an event that is not on one of its days, and an end one of them does not come before:
 *  a class left out without a word would be missed, not noticed. */
const checkedEnd = (repeat: CalendarEventRepeat, first: number): number | undefined => {
  const until = repeat.until_date === undefined ? undefined : calendarDayMs(repeat.until_date);
  if (until === null) throw new Error('Choose a valid repeat end date.');
  const days = repeat.frequency === 'monthly' ? repeat.on.map(day => ({ name: calendarMonthDayWords(day), alone: { ...repeat, on: [day] } }))
    : (repeat.days ?? [weekdayOf(first)]).map(day => ({ name: weekdayName(day), alone: { ...repeat, days: [day] } }));
  const starts = days.map(({ name, alone }) => ({ name, day: daysOf(alone, first).next().value }));
  if (!starts.some(({ day }) => day === first)) throw new Error('The first event must be on one of the days it repeats on.');
  if (until !== undefined && until < first) throw new Error('The repeat end date must be on or after the first event.');
  const none = starts.find(({ day }) => day === undefined || until !== undefined && day > until);
  if (none) throw new Error(`No ${none.name} it repeats on comes before the repeat end date.`);
  return until;
};

/** The days a repeat falls on, as their UTC midnights, from the first event's own to its end, or the first `most` of them. */
export const calendarRepeatDays = (repeat: CalendarEventRepeat, event: RepeatedEvent, most = Infinity): number[] => {
  const first = calendarEventDay(event), days: number[] = [];
  for (const day of daysOf(repeat, first, checkedEnd(repeat, first))) {
    days.push(day);
    if (days.length >= most) break;
  }
  return days;
};
/** The first day a repeat falls on from an event's own on. */
export const calendarRepeatFirstDay = (repeat: CalendarEventRepeat, event: RepeatedEvent): number => {
  const every = repeat.frequency === 'monthly' ? { ...repeat, every_months: 1 } : { ...repeat, every_weeks: 1 };
  const { value } = daysOf(every, calendarEventDay(event)).next();
  if (value === undefined) throw new Error('Choose the days it repeats on.');
  return value;
};

/** A repeat as Google keeps it. It inherits DTSTART's local time, and its weekday unless `days` names them. A timed rule
 *  ends at a UTC instant, and one that takes whole days on a date. */
export const calendarEventRepeatRule = (repeat: CalendarEventRepeat, event: RepeatedEvent): string => {
  checkedEnd(repeat, calendarEventDay(event));
  const code = (day: PursuitDay): string => day.slice(0, 2).toUpperCase();
  const every = (count = 1, more = ''): string => count > 1 ? `;INTERVAL=${count}${more}` : '';
  const rule = repeat.frequency === 'monthly'
    ? `RRULE:FREQ=MONTHLY${every(repeat.every_months)};${'day' in repeat.on[0]! ? 'BYMONTHDAY' : 'BYDAY'}=${repeat.on.map(day => 'day' in day ? day.day : `${day.nth}${code(day.weekday)}`).join(',')}`
    : `RRULE:FREQ=WEEKLY${every(repeat.every_weeks, ';WKST=MO')}${repeat.days !== undefined ? `;BYDAY=${repeat.days.map(code).join(',')}` : ''}`;
  if (repeat.until_date === undefined) return rule;
  if (event.is_all_day) return `${rule};UNTIL=${repeat.until_date.replaceAll('-', '')}`;
  const until = zonedWallClockToEpochMs(`${repeat.until_date}T23:59:59`, event.timezone);
  if (until === null) throw new Error('Choose a valid repeat end date.');
  const utc = new Date(Math.max(until, event.start_at)).toISOString().slice(0, 19).replace(/[-:]/g, '');
  return `${rule};UNTIL=${utc}Z`;
};

const NTH = ['first', 'second', 'third', 'fourth', 'fifth'];
/** "first", "last" or "second to last". */
export const calendarNthWords = (nth: number): string => nth === -1 ? 'last' : nth < 0 ? `${calendarNthWords(-nth)} to last` : NTH[nth - 1] ?? ordinal(nth);
/** "15th", "last day" or "first Monday". */
export const calendarMonthDayWords = (on: CalendarMonthDay): string => 'day' in on ? on.day > 0 ? ordinal(on.day) : `${calendarNthWords(on.day)} day`
  : `${calendarNthWords(on.nth)} ${weekdayName(on.weekday)}`;
/** The weekdays of a weekly event in words: "Every Mon, Wed", "Every 2 weeks on Mon, Wed" or "Every day". */
export const calendarWeeklyDaysWords = (days: readonly PursuitDay[], every_weeks?: number): string => {
  const on = pursuitDaysWords(days);
  return every_weeks !== undefined && every_weeks > 1 ? `Every ${every_weeks} weeks on ${days.length === 7 ? 'every day' : on}`
    : days.length === 7 ? on : `Every ${on}`;
};
/** How an event repeats, in words: "Every Mon, Wed", "Every month on the first Monday" or "Every 3 months on the 15th". */
export const calendarRepeatWords = (repeat: CalendarEventRepeat, event: RepeatedEvent): string => repeat.frequency === 'weekly'
  ? calendarWeeklyDaysWords(repeat.days ?? [weekdayOf(calendarEventDay(event))], repeat.every_weeks)
  : `${(repeat.every_months ?? 1) > 1 ? `Every ${repeat.every_months} months` : 'Every month'} on the ${repeat.on.map(calendarMonthDayWords).join(' and the ')}`;
