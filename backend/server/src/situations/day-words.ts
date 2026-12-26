import { calendarDayMs, isAssetDate, shiftAssetDate } from '@recued/contracts';

const near = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dated = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** A day this many months away says its year in place of its weekday. */
const YEAR_AFTER_MONTHS = 6;

/** A day as the owner's messages head it: "Tue 29 Dec". */
export const dayTitle = (day: string): string => near.format(calendarDayMs(day)!);

/** A day beside a thing, in a message sent on `today`: "Tue 29 Dec", or "14 Oct 2027" when it is more than half a year
 *  away. The messages wrote "2026-12-29" (the owner, 2026-12-24). What is no day is left as it came. */
export const dayWords = (day: string, today: string): string => {
  if (!isAssetDate(day)) return day;
  const months = { amount: YEAR_AFTER_MONTHS, unit: 'months' as const };
  return day > shiftAssetDate(today, months) || day < shiftAssetDate(today, months, -1) ? dated.format(calendarDayMs(day)!) : dayTitle(day);
};

const inFull = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
/** When an occasion is, in a sentence sent on `today`: "is today", "is tomorrow", "is on Saturday 2 January". */
export const isOnWords = (day: string, today: string): string => day === today ? 'is today'
  : day === shiftAssetDate(today, { amount: 1, unit: 'days' }) ? 'is tomorrow'
  : `is on ${dayWords(day, today) === dayTitle(day) ? inFull.format(calendarDayMs(day)!).replace(/,/gu, '') : dayWords(day, today)}`;

/** Words with each day in them as a person writes it: "issued 2017-01-20" is "issued 20 Jan 2017". Only for words
 *  Recued wrote: a title the owner or a sender wrote may hold a number that looks like a day. */
export const withDaysInWords = (text: string): string =>
  text.replace(/(?<![\w-])\d{4}-\d{2}-\d{2}(?![\w-])/gu, day => isAssetDate(day) ? dated.format(calendarDayMs(day)!) : day);
