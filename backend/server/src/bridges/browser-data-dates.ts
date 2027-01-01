import { BROWSER_DATE_FORMATS, browserDateRange, calendarDayMs, type BrowserDataOperation, type BrowserDataFailure, type BrowserDateRange } from '@recued/contracts';
import { browserDataError, type BrowserDataDescriptor } from './browser-data-store.js';

export const browserDateRangeSchema = {
  array: { type: 'array', required: true }, field: { type: 'string', required: true },
  format: { type: 'string', required: true, enum: BROWSER_DATE_FORMATS }, century: { type: 'number' },
  from: { type: 'string', required: true }, to: { type: 'string', required: true },
  include_from: { type: 'boolean', required: true }, include_to: { type: 'boolean', required: true },
  require_all: { type: 'boolean' },
} as const;

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Parse a whole cell in the stated convention. Never let the host choose
 * a locale, roll a date forward or shift the day into its own time zone. */
function day(value: unknown, rule: BrowserDateRange): string | undefined {
  if (typeof value !== 'string' || value.length > 40) return;
  let iso: string;
  if (rule.format === 'YYYY-MM-DD') iso = value;
  else if (rule.format === 'ISO_UTC') {
    if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z$/.test(value)) return;
    iso = value.slice(0, 10);
  } else if (rule.format === 'MMM D, YYYY') {
    const match = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(value);
    if (!match) return;
    iso = match[3] + '-' + pad(months.indexOf(match[1]!) + 1) + '-' + pad(Number(match[2]));
  } else {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(value);
    if (!match || match[3]!.length !== (rule.century === undefined ? 4 : 2)) return;
    const year = rule.century === undefined ? match[3] : String(rule.century + Number(match[3])).padStart(4, '0');
    const monthFirst = rule.format.startsWith('M');
    iso = year + '-' + pad(Number(match[monthFirst ? 1 : 2])) + '-' + pad(Number(match[monthFirst ? 2 : 1]));
  }
  return calendarDayMs(iso) === null ? undefined : iso;
}

function rejected(issue: NonNullable<BrowserDataFailure['date_issue']>, message: string) {
  return Object.assign(browserDataError(message), { browser_date_issue: issue });
}

export function selectBrowserDates(op: BrowserDataOperation, rows: unknown, source: BrowserDataDescriptor | undefined,
  assertActive: () => void) {
  const rule = browserDateRange(op);
  if (!rule) throw browserDataError('date_range needs an explicit date field, format and interval');
  const capture = source?.sources[0];
  const coverage = capture?.coverage as { items_processed?: number; pagination?: { exhausted?: boolean } } | undefined;
  if (!Array.isArray(rows) || !rows.length || !source?.source_complete || source.derived_from || source.sources.length !== 1
    || !capture?.complete || capture.loading || capture.truncated || capture.kind === 'read'
    || capture.kind === 'collection' && (coverage?.items_processed !== rows.length || coverage.pagination && !coverage.pagination.exhausted)) {
    throw rejected({ reason: 'incomplete_source' }, 'date_range needs the original complete nonempty table or collection, with every row and no pending pages');
  }
  const { field, from, to, include_from, include_to } = rule;
  const days = rows.map((row, i) => {
    assertActive();
    const text = row && typeof row === 'object' && Object.hasOwn(row, field) ? row[field] : undefined;
    const date = day(text, rule);
    if (!date) throw rejected({ reason: 'invalid_date', row: i + 1 }, 'date_range row ' + (i + 1) + ' needs one valid ' + rule.format
      + ' date in ' + JSON.stringify(field) + '. No rows were selected.');
    return date;
  });
  const selected = rows.filter((_, i) => {
    const date = days[i]!;
    const matches = (date > from || include_from && date === from) && (date < to || include_to && date === to);
    if (rule.require_all && !matches) throw rejected({ reason: 'outside_interval', row: i + 1 }, 'date_range row ' + (i + 1) + ' is outside the required interval for '
      + JSON.stringify(field) + '. No rows were selected.');
    return matches;
  });
  return { selected, receipt: { ...rule, checked_rows: rows.length, matched_rows: selected.length } };
}
