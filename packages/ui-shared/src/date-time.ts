import { escapeHtml } from './template.js';

/** Values accepted by the shared human-facing client date/time formatter. */
export type ClientDateTimeValue = number | string | Date | null | undefined;

export interface ClientDateTimeOptions {
  /** Browser locale by default. Primarily exposed for deterministic tests. */
  locale?: string | string[];
  /** Browser time zone by default. Primarily exposed for deterministic tests. */
  timeZone?: string;
  /** Add the second. A page shows hours and minutes; the second belongs in a `title`, or where the
   *  order within a minute matters (the steps of one run). Defaults to false. */
  includeSeconds?: boolean;
  /** Make the viewer's zone explicit. Defaults to true. */
  includeTimeZone?: boolean;
  /** Name the day of the week, as a booking's time does. Defaults to false. */
  includeWeekday?: boolean;
  /** Copy for null / undefined values. */
  emptyText?: string;
  /** Copy for values that cannot be parsed as an instant. */
  invalidText?: string;
}

/**
 * Format an instant for the viewer, using their browser locale and time zone.
 *
 * This is deliberately for visible UI copy. Machine values (RPC payloads,
 * `<time datetime>`, date inputs, persisted state) should remain canonical ISO.
 */
export const formatClientDateTime = (
  value: ClientDateTimeValue,
  options: ClientDateTimeOptions = {},
): string => {
  if (value === null || value === undefined) return options.emptyText ?? '—';

  const date = value instanceof Date
    ? new Date(value.getTime())
    : typeof value === 'number'
      ? new Date(value)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return options.invalidText ?? 'Unknown time';

  const formatOptions: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(options.includeSeconds === true ? { second: '2-digit' } : {}),
    ...(options.includeTimeZone === false ? {} : { timeZoneName: 'short' }),
    ...(options.includeWeekday === true ? { weekday: 'short' } : {}),
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
  };

  try {
    return new Intl.DateTimeFormat(options.locale, formatOptions).format(date);
  } catch {
    // Minimal-ICU browsers still get a readable local value. This also avoids
    // letting a display-only formatter make a route fail to render.
    try {
      return date.toLocaleString();
    } catch {
      return options.invalidText ?? 'Unknown time';
    }
  }
};

/** The same instant to the second: for a `title`, a file, or the steps of one run. */
export const formatExactDateTime = (value: ClientDateTimeValue, options: ClientDateTimeOptions = {}): string =>
  formatClientDateTime(value, { ...options, includeSeconds: true });

/** Hours and minutes alone, for a time of today. */
export const formatClientTime = (value: number | string | Date, options: Pick<ClientDateTimeOptions, 'locale' | 'timeZone'> = {}): string => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown time' : new Intl.DateTimeFormat(options.locale, {
    hour: 'numeric', minute: '2-digit', ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }) }).format(date);
};

/** The times of one list: to the minute, and to the second only where two of them would read the same. */
export const formatClientDateTimes = (values: readonly number[], options: ClientDateTimeOptions = {}): string[] => {
  const short = values.map(value => formatClientDateTime(value, options));
  return short.map((text, at) => short.indexOf(text) === short.lastIndexOf(text) ? text : formatExactDateTime(values[at], options));
};

/** An instant on a page: hours and minutes to read, the second in its `title`. */
export const clientTimeHtml = (value: number | string | Date, options: ClientDateTimeOptions = {}): string => {
  const date = new Date(value), text = escapeHtml(formatClientDateTime(value, options));
  return Number.isNaN(date.getTime()) ? text
    : `<time datetime="${date.toISOString()}" title="${escapeHtml(formatExactDateTime(value, options))}">${text}</time>`;
};

/** D-266 — how late a schedule's CURRENT occurrence is, in ms, or null
 *  when it is not late (or cannot be told).
 *
 *  🔑 `next_run_at` IS THE EXPECTED SLOT, WHICH IS WHY THIS NEEDS NO
 *  ENGINE CODE AND NO NEW WIRE FIELD. The server sets it at every fire
 *  to the first cron match strictly after that fire, and touches it
 *  nowhere else — driven through a whole miss lifecycle: a 30-day
 *  outage, an `Ask me` tick, and an answered skip all leave it pointing
 *  at the slot that was missed; only a real fire moves it past `now`.
 *  So "late" is simply a slot in the past.
 *
 *  ⛔ DO NOT COMPUTE THIS AS `now - (last_run_at + one interval)`. There
 *  is no honest single interval: driven, a weekday cron (`0 8 * * 1-5`)
 *  that ran Friday and is checked Monday 08:29 is **29 minutes** late by
 *  the cron and **2909 minutes** late by "+1 day", because one day past
 *  Friday is a Saturday the schedule never runs on. Sampling the
 *  interval from two run times is worse still — that pair spans any
 *  outage. The cron already answered this at fire time; read its answer.
 *
 *  ⚠ Returns null for a PAUSED schedule's caller to decide on: a paused
 *  schedule keeps its `next_run_at`, and calling it "late" would blame
 *  the owner for a pause they chose. Callers pass `enabled` explicitly
 *  rather than having that read off a timestamp. */
export const scheduleLatenessMs = (
  nextRunAt: number | null | undefined,
  now: number,
  enabled: boolean,
): number | null => {
  if (!enabled || typeof nextRunAt !== 'number' || !Number.isFinite(nextRunAt)) {
    return null;
  }
  const late = now - nextRunAt;
  return late > 0 ? late : null;
};

/** "29 min late" / "3 h late" / "2 d late" — coarse on purpose: the
 *  owner is judging whether a schedule is drifting or broken, and
 *  seconds never change that answer. */
export const formatLateness = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min late`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h late`;
  return `${Math.floor(hours / 24)} d late`;
};
