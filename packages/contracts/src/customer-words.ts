/** Days and moments as a customer reads them on a page, in an email or on a copy of their account (2026-12-24). Amounts:
 *  `exactAmountText`. The words are the same wherever they are read: the owner's server writes them, and cannot know the
 *  customer's language. */

/** A calendar day in words ("15 December 2026"); undefined for anything that is not a day on the calendar. */
export const calendarDayWords = (day: string): string | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return undefined;
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(year, month - 1, date));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== date) return undefined;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at);
};

/** A stored calendar day: "10 November 2026". What is no such day stays as it was given. */
export const customerDayText = (day: string): string => calendarDayWords(day) ?? day;

/** A moment, with the time zone it is told in: "17 October 2026 at 16:30 GMT-7". The server says the owner's zone; where
 *  none is given it is the one of the browser it is read in. */
export const customerMomentText = (at: number, timeZone?: string): string => new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  ...(timeZone === undefined ? {} : { timeZone }),
}).format(at);
