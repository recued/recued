import {
  calendarDayMs, dateTextMs, dotNetDateText, FORMAT_HINTS, formatHint, isDateOnlyDue, knownTimeZone, serviceDateText, toRecentMs,
  type AmountCurrency, type FormatHint,
} from '@recued/contracts';

import { cardWords, cellWords, plainWords } from './plain-words.js';
import type { RenderContext } from './types.js';

type Clock = Pick<RenderContext, 'timeZone' | 'now'>;

/** A public page is drawn on the server. Use a single named clock for all its instants, including file times.
 *  In the owner's browser the implicit local zone is the reader's own. */
export const displayClock = (context: RenderContext): Clock => ({
  now: context.now,
  timeZone: context.audience === 'public'
    ? knownTimeZone(context.timeZone) ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    : undefined,
});

/** Value formatting for display. Takes a raw value + optional format
 *  hint (`currency`, `percent`, `number`, `date`, `relative`), returns
 *  a plain string. Never returns HTML — callers must `escapeHtml` the
 *  result before interpolation.
 *
 *  The hint comes from the recipe schema's `{{ref:format}}` syntax.
 *  Pure references (no hint) return a reasonable default for each
 *  type: `—` for null/undefined, `yes/no` for boolean, a few words
 *  for a list or a record (`plain-words.ts`).
 *
 *  `currency` is the one an amount is in, for `currency` (`cellCurrency` finds a table cell's).
 *  `write` has the last word on each text: `readableTime` on a page in the reader's own browser.
 *  `room` is how many letters of a list a cell holds before it says "(+3 more)".
 */

export const formatValue = (value: unknown, format?: string, currency?: AmountCurrency, write: WriteText = asItIs, clock?: Clock, room?: number): string => (
  value !== null && typeof value === 'object'
    ? inWords(() => cellWords(value, (one, name) => write(name === undefined ? formatPlain(one, format, currency, clock) : plainWords(one, name)), room))
    : write(formatPlain(value, format, currency, clock)));

export type WriteText = (text: string) => string;
const asItIs: WriteText = (text) => text;
/** A record that holds itself never ends. */
const inWords = (words: () => string): string => { try { return words(); } catch { return '[object]'; } };

/** Cards and money columns read amounts sent as text and show a dash for a missing value. */
const hintedValue = (value: unknown, format: FormatHint, currency?: AmountCurrency, clock?: Clock): string => {
  // A ticked box would become 1, $1.00 or 100% through the numeric hints.
  if (typeof value === 'boolean') return plainWords(value);
  return value === null || value === undefined || value === '' ? '—' : formatHint(value, format, clock?.timeZone, currency, clock?.now);
};

const formatPlain = (value: unknown, format?: string, currency?: AmountCurrency, clock?: Clock): string => {
  if (format === 'currency') return hintedValue(value, format, currency);
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return plainWords(value);
  if (typeof value === 'number') {
    if (format === 'percent') return `${(value * 100).toFixed(1)}%`;
    if (format === 'number') return value.toLocaleString();
    // A date hint on an epoch NUMBER used to fall through to String(value) and
    // print the raw integer — `1751328000000` where a date belonged, at
    // success:true, invisible to every gate (12 recipes shipped that way).
    // `toRecentMs` decides ms-vs-seconds from disjoint bounded ranges, so this
    // never guesses; a number outside both ranges is NOT a recent timestamp and
    // falls through to the pre-existing String(value) — ZERO regression, this
    // can only improve a value that renders as a bare integer today.
    if (isDateFormat(format)) {
      const ms = toRecentMs(value);
      if (ms !== null) return formatAsDate(new Date(ms).toISOString(), format, clock);
    }
    return String(value);
  }
  // A timestamp that came as text, and Xero's `/Date(…)/`, print raw as well: JavaScript reads neither.
  if (typeof value === 'string') return isDateFormat(format) ? formatAsDate(serviceDateText(value) ?? value, format, clock) : value;
  return String(value);
};

type DateFormat = 'date' | 'datetime' | 'relative';
const isDateFormat = (format: string | undefined): format is DateFormat =>
  format === 'date' || format === 'datetime' || format === 'relative';
const formatAsDate = (text: string, format: DateFormat, clock?: Clock): string =>
  format === 'date' ? formatDate(text, clock?.timeZone) : format === 'datetime' ? formatDateTime(text, clock?.timeZone)
    : formatRelative(text, clock?.now, clock?.timeZone);

/** A card's value, written the way its field asks (`format`, as on a table's column).
 *
 *  A card has room for each field of a record on a line of its own. `whole` is for a page that shows a list nowhere else. */
export const formatCardValue = (value: unknown, format?: string, currency?: AmountCurrency, write: WriteText = asItIs, whole = false, clock?: Clock): string => {
  const plain = (one: unknown): string => FORMAT_HINTS.has(format as FormatHint)
    ? hintedValue(one, format as FormatHint, currency, clock) : formatPlain(one, format, currency, clock);
  return value !== null && typeof value === 'object'
    ? inWords(() => cardWords(value, (one, name) => write(name === undefined ? plain(one) : plainWords(one, name)), whole)) : write(plain(value));
};

/** Any value where a text belongs: a list or a record in words, yes or no, nothing for nothing. The text "true" stays: it may be
 *  the value of a setting somewhere. */
export const displayText = (value: unknown, write: WriteText = asItIs): string => (value === null || value === undefined ? ''
  : typeof value === 'object' || typeof value === 'boolean' ? formatCardValue(value, undefined, undefined, write) : String(value));

/** A date with no time, `2026-08-01`, names a calendar DAY, not an instant.
 *  `new Date('2026-08-01')` reads it as midnight UTC, and showing that in the
 *  viewer's zone put every such date a day early west of UTC: Jul 31 for
 *  2026-08-01 (the month-end drive, 2026-09-24). Shown in UTC, it stays the
 *  day it names in every zone. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/u;
const isDateOnly = (s: string): boolean => DATE_ONLY.test(s.trim());

export const formatDate = (s: string, timeZone?: string): string => {
  const at = dateTextMs(s, timeZone);
  if (at === null) return s;
  return new Date(at).toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    timeZone: isDateOnly(s) ? 'UTC' : timeZone,
  });
};

/** Day AND time. `formatDate` is day-only by design and every shipped `table`
 *  column with `format: "date"` depends on that, so a datetime needs its own
 *  hint rather than a change to the shared one.
 *
 *  ⛔ Found live: a Cal.com booking rendered "Aug 3, 2026" through the date
 *  path, dropping 16:00 — the single fact a person reading an appointment needs
 *  most. A fixture cannot catch this; it renders exactly as wrongly and looks
 *  fine. */
export const formatDateTime = (s: string, timeZone?: string): string => {
  // A date with no time has no time to show: a midnight would be invented.
  if (isDateOnly(s)) return formatDate(s);
  const at = dateTextMs(s, timeZone);
  if (at === null) return s;
  return dayAndTime(new Date(at), timeZone ? { timeZone, timeZoneName: 'short' } : {});
};

const dayAndTime = (at: Date, clock: Intl.DateTimeFormatOptions = {}): string => at.toLocaleString(undefined, {
  year: 'numeric', month: 'short', day: 'numeric',
  hour: '2-digit', minute: '2-digit',
  ...clock,
});

/** A day and a time as programs write them, with their zone (`Z`, `+02:00`, `-0700`) or without one. */
const MACHINE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)(?:[.,](\d+))?(?:(Z)|([+-]\d{2}):?(\d{2})?)?$/iu;

/** Text for a page in the reader's own browser, where a date and time in a program's form is written for a person:
 *  `2027-01-01T09:30:00.000Z` is "Jan 1, 2027, 10:30 AM" in Madrid. Any other text comes back as it is, and so does a number:
 *  nothing tells a timestamp from an id, so its column or field has to say `format: "datetime"`.
 *
 *  Record packs and most services give a time in this form, and result pages showed it so until 2026-12-25.
 *
 *  ⛔ A page drawn on the server gives the `timeZone` its times are on, and each one names it (`displayWrite`).
 *  ⛔ Midnight UTC is written as midnight UTC. In HubSpot it can be a close date, which the reader's clock would move to the day
 *  before west of Greenwich; in Cal.com it is 4 pm in Los Angeles, which would lose its hour if it were written as a day.
 *  A time without a zone is written as it stands, as there is nothing to convert it from. */
export const readableTime = (text: string, timeZone?: string): string => {
  const [, day, clock, fraction = '', utc, hours, minutes = '00'] = MACHINE_TIME.exec(text.trim()) ?? [];
  if (day === undefined || calendarDayMs(day) === null) {
    const written = dotNetDateText(text);
    return written === null ? text : formatDateTime(written, timeZone);
  }
  const zoned = utc !== undefined || hours !== undefined;
  const at = new Date(`${day}T${clock}${hours === undefined ? 'Z' : `${hours}:${minutes}`}`);
  if (Number.isNaN(at.getTime())) return text;
  const midnight = isDateOnlyDue(at.getTime()) && /^0*$/u.test(fraction);
  if (!zoned) return midnight ? formatDate(day) : dayAndTime(at, { timeZone: 'UTC' });
  if (midnight) return dayAndTime(at, { timeZone: 'UTC', timeZoneName: 'short' });
  return dayAndTime(at, timeZone ? { timeZone, timeZoneName: 'short' } : {});
};

/** The last word on each text of a block (`write`): a visitor reads a time in a program's form on the page's own clock. */
export const displayWrite = (context: RenderContext): WriteText => {
  const { timeZone } = displayClock(context);
  return timeZone === undefined ? asItIs : (text) => readableTime(text, timeZone);
};

export const formatRelative = (s: string, now?: number, timeZone?: string): string =>
  formatHint(s, 'relative', timeZone, undefined, now);
