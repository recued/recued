/** 2026-12-23 — how often a new event repeats, as the form offers it. Each choice is worded from the event's first day
 *  ("Every month on the third Monday") and follows it: a meeting moved to a Wednesday repeats on the third Wednesday. */
import { calendarDayMs, calendarRepeatWords, DAY_MS, pursuitDayOf, type CalendarEventRepeat, type CalendarMonthDay } from '@recued/contracts';

type MonthChoice = 'date' | 'weekday' | 'last_weekday' | 'last_day';
export type CalendarRepeatChoice = 'none' | 'weekly' | MonthChoice;

/** The days of the month a first day is. A fifth Monday is offered as the last one, since not every month has five. */
const monthDaysOf = (first: number): Partial<Record<MonthChoice, CalendarMonthDay>> => {
  const date = new Date(first).getUTCDate(), nth = Math.ceil(date / 7), weekday = pursuitDayOf(new Date(first).toISOString().slice(0, 10));
  const monthOf = (day: number) => new Date(day).getUTCMonth();
  return {
    date: { day: date },
    ...(nth < 5 ? { weekday: { nth, weekday } } : {}),
    ...(monthOf(first + 7 * DAY_MS) !== monthOf(first) ? { last_weekday: { nth: -1, weekday } } : {}),
    ...(monthOf(first + DAY_MS) !== monthOf(first) ? { last_day: { day: -1 } } : {}),
  };
};
const choiceOf = (on: CalendarMonthDay): MonthChoice => 'day' in on ? on.day < 0 ? 'last_day' : 'date' : on.nth < 0 ? 'last_weekday' : 'weekday';
/** The choice nearest to one its first day has moved away from. */
const NEAREST: Readonly<Record<MonthChoice, MonthChoice>> = { date: 'date', last_day: 'date', weekday: 'last_weekday', last_weekday: 'weekday' };
const dayOf = (start: string): number | null => calendarDayMs(start.slice(0, 10));

/** The repeat as chosen, on the days `start` gives it. What was chosen is kept, so typing a date does not lose "the last
 *  day" on the way to the 31st. */
export const calendarRepeatFrom = (repeat: CalendarEventRepeat, start: string): CalendarEventRepeat => {
  const first = dayOf(start);
  if (repeat.frequency === 'weekly' || first === null) return repeat;
  const days = monthDaysOf(first), choice = choiceOf(repeat.on[0]!);
  return { ...repeat, on: [days[choice] ?? days[NEAREST[choice]]!] };
};

/** The repeat a choice makes, ending when the last one did; undefined for none, or for one this first day does not have. */
export const calendarRepeatChosen = (choice: string, start: string, until_date?: string): CalendarEventRepeat | undefined => {
  const until = until_date === undefined ? {} : { until_date };
  if (choice === 'weekly') return { frequency: 'weekly', ...until };
  const first = dayOf(start), days = first === null ? {} : monthDaysOf(first);
  return Object.hasOwn(days, choice) ? { frequency: 'monthly', ...until, on: [days[choice as MonthChoice]!] } : undefined;
};

export interface CalendarRepeatOption { value: CalendarRepeatChoice; label: string; selected: boolean }
/** What the form offers for this first day, the chosen one selected. With no day to go by it offers what was chosen, and
 *  every week. */
export const calendarRepeatOptions = (repeat: CalendarEventRepeat | undefined, start: string, monthly: boolean): CalendarRepeatOption[] => {
  const first = dayOf(start), now = repeat && calendarRepeatFrom(repeat, start);
  const chosen: CalendarRepeatChoice = now === undefined ? 'none' : now.frequency === 'weekly' ? 'weekly' : choiceOf(now.on[0]!);
  const days = first === null || !monthly ? now?.frequency === 'monthly' ? { [chosen]: now.on[0]! } : {} : monthDaysOf(first);
  const weekday = first === null ? '' : ` on ${new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(first)}`;
  const inWords = (on: CalendarMonthDay) => calendarRepeatWords({ frequency: 'monthly', on: [on] }, { start_at: first ?? 0, is_all_day: true, timezone: 'UTC' });
  return ([['none', 'Does not repeat'], ['weekly', `Every week${weekday}`],
    ...(Object.entries(days) as Array<[MonthChoice, CalendarMonthDay]>).map(([value, on]) => [value, inWords(on)])] as Array<[CalendarRepeatChoice, string]>)
    .map(([value, label]) => ({ value, label, selected: value === chosen }));
};
