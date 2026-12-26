import { createHash } from 'node:crypto';
import { RpcError, zoneOffsetMsAt, type ExpectedCsvSettings, type ExpectedCsvReport } from '@recued/contracts';
import { parseCsvTable, operateCsvTable, type CsvTable } from '@recued/transforms';

export const MAX_EXPECTED_CSV_BYTES = 1024 * 1024;
export type ExpectedCsvReader = (id: string) => Promise<Uint8Array>;
const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
export const csvIssue = (e: unknown) => e instanceof RpcError && e.code === 'bad_request'
  ? e.message : 'Could not read this CSV. Check the source and try again.';
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const readExpectedCsv = async (read: ExpectedCsvReader | undefined, id: string) => {
  if (!read) return invalid('CSV checks are unavailable on this server.');
  let bytes: Uint8Array;
  try { bytes = await read(id); }
  catch { return invalid('Cannot read the file. Check access and the 1 MiB size limit.'); }
  if (bytes.length > MAX_EXPECTED_CSV_BYTES) return invalid('Choose a CSV of at most 1 MiB.');
  let table: CsvTable;
  try { table = parseCsvTable(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), ','); }
  catch { return invalid('Use a UTF-8 CSV with unique headers, commas and the same number of fields in every row.'); }
  if (table.columns.length > 100 || table.columns.some(c => c.length > 100) || table.rows.length > 5000)
    return invalid('Use up to 5,000 rows and 100 columns with headers up to 100 characters.');
  if (!table.rows.length) return invalid('The report has no data rows.');
  return { table, hash: digest(bytes) };
};

export const csvSettings = (settings: ExpectedCsvSettings, headers: string[]): ExpectedCsvSettings => {
  const { key, columns, date_column } = settings;
  if (!Array.isArray(columns) || columns.length < 1 || columns.length > 8
    || new Set([key, ...columns]).size !== columns.length + 1
    || [key, ...columns, ...(date_column === undefined ? [] : [date_column])].some(c => !headers.includes(c)))
    return invalid('Choose one identifier and 1 to 8 other columns to compare from the example.');
  return { key, columns, ...(date_column === undefined ? {} : { date_column }) };
};

const localDay = (at: number, zone: string) => new Date(at + zoneOffsetMsAt(at, zone)).toISOString().slice(0, 10);

/** Persist just the chosen projection. A zero-row report, missing column or
 * ambiguous key is a failed check, never an instruction to remove rows. */
export const csvBaseline = (table: CsvTable, rule: ExpectedCsvSettings,
  window?: { previous: number; due: number; zone: string }): CsvTable => {
  const columns = [rule.key, ...rule.columns];
  const positions = columns.map(c => table.columns.indexOf(c));
  const date = rule.date_column === undefined ? -1 : table.columns.indexOf(rule.date_column);
  if (positions.includes(-1) || (rule.date_column !== undefined && date < 0))
    return invalid('A required column is missing. Check the headers against the example.');
  const keys = new Set<string>();
  let latest = '';
  const rows = table.rows.map(row => {
    const key = row[positions[0]!]!;
    if (!key.trim() || keys.has(key)) return invalid('The identifier column contains blank or duplicate values.');
    keys.add(key);
    if (date >= 0) {
      const day = row[date]!;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)
        return invalid('Check the report date column. Each row needs a valid YYYY-MM-DD date.');
      if (day > latest) latest = day;
    }
    return positions.map(i => row[i]!);
  });
  if (window && date >= 0) {
    const start = localDay(window.previous, window.zone), end = localDay(window.due, window.zone);
    if (latest <= start || latest > end)
      return invalid('Latest date ' + latest + ' falls outside the reporting period. Expected after ' + start + ' through ' + end + '.');
  }
  return { columns, rows };
};

type Changes = NonNullable<ExpectedCsvReport['changes']>;
const short = (v: string) => v.length <= 96 ? v : v.slice(0, 95) + '…';
export const compareCsv = (baseline: CsvTable, candidate: CsvTable, rule: ExpectedCsvSettings,
  tokenParts: unknown[]): Changes | undefined => {
  const { table, counts } = operateCsvTable(baseline, {
    operation: 'diff', keys: [rule.key], compare_columns: rule.columns,
    source: 'baseline', other_source: 'candidate', delimiter: ',', other_delimiter: ',',
  }, candidate);
  if (!table.rows.length) return;
  const examples: Changes['examples'] = [];
  const width = baseline.columns.length;
  for (const row of table.rows) {
    const kind = row[0]!, key = short(kind === 'added' ? row[width + 1]! : row[1]!);
    if (kind !== 'changed') {
      examples.push({ key, column: rule.key, before: kind === 'added' ? '—' : key, after: kind === 'added' ? key : '—' });
    } else {
      for (let i = 1; i < width && examples.length < 5; i++) {
        const before = row[1 + i]!, after = row[1 + i + width]!;
        if (before !== after) examples.push({ key, column: baseline.columns[i]!, before: short(before), after: short(after) });
      }
    }
    if (examples.length >= 5) break;
  }
  return { added: counts.added!, changed: counts.changed!, removed: counts.removed!, examples,
    token: digest(JSON.stringify(tokenParts)) };
};
