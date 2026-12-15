import { decimal, type Decimal } from '@recued/transforms/csv-decimal.js';
import { evaluateOp, type TransformSchema } from '@recued/transforms';
import { isBrowserNumberFormat, isBrowserObservedNumberFormat, isBrowserPositionalColumns,
  type BrowserNumericInputFormat, type BrowserPositionalColumns, type BrowserRatePredicate } from '@recued/contracts';
import { browserColumnPosition } from './browser-data-fields.js';
import { browserFormattedAmount } from './browser-data-numeric.js';
import { browserDataError } from './browser-data-store.js';

export interface BrowserRateBasis {
  rate_field: string;
  per_currency_field: string;
  quote_currency: string;
}

export const browserCurrencySchema: TransformSchema = {
  array: { type: 'array', required: true },
  rates: { type: 'array', required: true },
  rate_basis: { type: 'object', required: true },
  amount_field: { type: 'string', required: true },
  currency_field: { type: 'string', required: true },
  target_currency: { type: 'string', required: true },
  minor_digits: { type: 'number', required: true },
  output_field: { type: 'string', required: true },
  format: { type: 'object' },
};

export const browserCurrencyOutput = {
  field_parameter: 'output_field',
  value_type: 'integer',
  unit: 'minor units of target_currency',
  scale_applied: '10 ** minor_digits before rounding',
} as const;

export const browserCurrencyNote = 'currency_convert writes the final rounded integer minor units into output_field on each amount row. '
  + 'Use a plain decimal amount_field or its numeric display format, such as format:{style:"observed"}. '
  + 'array (alias input) selects the amount rows. Omit it to use the preceding output. $input selects the original pipeline input. '
  + 'Both inputs accept named rows or retained positional rows with exact column names. rates also accepts a list of table references, with optional {data_ref,where:[{field,operator:"equal",value}]} filters per table. Select one rate per currency. The result keeps the amount row layout. '
  + 'rate_basis {rate_field,per_currency_field,quote_currency} states that the rate is quote_currency per one unit of the currency in per_currency_field. '
  + 'currency_field names the amount currency and target_currency names the output currency. '
  + 'With minor_digits 2, a converted amount of 1.23 becomes the integer 123. Use the returned integer directly for minor units.';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const code = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/u.test(value);
const column = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 160
  && !['__proto__', 'constructor', 'prototype'].includes(value);
const one: Decimal = { n: 1n, scale: 0 };

const rateBasis = (value: unknown): value is BrowserRateBasis => record(value) && Object.keys(value).length === 3
  && column(value.rate_field) && column(value.per_currency_field) && value.rate_field !== value.per_currency_field && code(value.quote_currency);

export function validateBrowserCurrency(params: Record<string, unknown>, runtime: boolean): void {
  const { rate_basis: basis, minor_digits: digits, format } = params;
  if ((runtime || record(basis) && !Object.hasOwn(basis, 'data_ref')) && !rateBasis(basis))
    throw browserDataError('currency_convert.rate_basis needs rate_field, per_currency_field, and an uppercase three-letter quote_currency');
  if ((runtime || typeof digits === 'number') && (typeof digits !== 'number' || !Number.isInteger(digits) || digits < 0 || digits > 18))
    throw browserDataError('currency_convert.minor_digits needs an integer from 0 through 18');
  if (format !== undefined && !isBrowserObservedNumberFormat(format) && !(isBrowserNumberFormat(format) && format.style !== 'percent'))
    throw browserDataError('currency_convert.format needs observed, number, or currency format');
}

const currencyCell = (field: string, columns: BrowserPositionalColumns | undefined, amount = false, operation = 'currency_convert') => {
  const missing = () => {
    const error = browserDataError(operation + ' needs the exact named column ' + JSON.stringify(field));
    return amount ? Object.assign(error, { browser_currency_amount_missing: true }) : error;
  };
  if (!columns) return (row: unknown): unknown => {
    if (!record(row) || !Object.hasOwn(row, field)) throw missing();
    return row[field];
  };
  const index = browserColumnPosition(columns, field);
  if (index < 0) throw missing();
  return (row: unknown): unknown => {
    if (!Array.isArray(row) || row.length !== columns.length)
      throw browserDataError(operation + ' needs cell arrays matching the retained column order');
    return row[index];
  };
};

export function selectBrowserRows(rows: unknown, where: readonly BrowserRatePredicate[],
  columns: BrowserPositionalColumns | undefined, assertActive: () => void, operation = 'currency_convert'): unknown[] {
  if (!Array.isArray(rows)) throw browserDataError(operation + ' selection needs retained rows');
  const tests = where.map(({ field, value }) => ({ read: currencyCell(field, columns, false, operation), value }));
  return rows.filter(row => {
    assertActive();
    return tests.every(({ read, value }) => evaluateOp(read(row), 'equal', value));
  });
}

const readDecimal = (value: unknown, label: string): Decimal => {
  if (typeof value !== 'number' && typeof value !== 'string') throw browserDataError(label + ' needs a plain decimal');
  let text = String(value);
  if (typeof value === 'number' && /e/iu.test(text)) {
    text = value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 18 });
    if (Number(text) !== value) throw browserDataError(label + ' exceeds supported decimal precision');
  }
  try { return decimal(text, label); }
  catch { throw browserDataError(label + ' needs a plain decimal with up to 38 digits and 18 decimal places'); }
};

function minorUnits(amount: Decimal, from: Decimal, to: Decimal, digits: number): number {
  const scale = digits + to.scale - from.scale - amount.scale;
  const absolute = amount.n < 0n ? -amount.n : amount.n;
  const numerator = absolute * from.n * 10n ** BigInt(Math.max(0, scale));
  const denominator = to.n * 10n ** BigInt(Math.max(0, -scale));
  const rounded = (2n * numerator + denominator) / (2n * denominator);
  const value = Number(amount.n < 0n ? -rounded : rounded);
  if (!Number.isSafeInteger(value)) throw browserDataError('currency_convert produced minor units outside the safe integer range');
  return value;
}

type BrowserRateTable = { rows: readonly unknown[]; columns?: BrowserPositionalColumns };

export function convertBrowserCurrency(params: Record<string, unknown>, assertActive: () => void,
  rateTables: readonly BrowserRateTable[], amountColumns?: BrowserPositionalColumns): {
    rows: unknown[]; positions?: BrowserPositionalColumns;
  } {
  const { array, rate_basis: basis, amount_field: amountField, currency_field: currencyField,
    target_currency: target, minor_digits: digits, output_field: output, format } = params;
  if (!Array.isArray(array) || !rateBasis(basis) || !code(target) || typeof digits !== 'number'
    || !column(amountField) || !column(currencyField) || !column(output)) throw browserDataError('currency_convert needs rows with exact currency and amount fields');
  const readCurrency = currencyCell(currencyField, amountColumns);
  const readAmount = currencyCell(amountField, amountColumns, true);
  const existingOutput = browserColumnPosition(amountColumns, output);
  const positions = amountColumns && (existingOutput < 0 ? [...amountColumns, output] : amountColumns);
  if (positions && !isBrowserPositionalColumns(positions))
    throw browserDataError('currency_convert output exceeds the retained column limits');
  const values = new Map<string, Decimal>();
  for (const { rows, columns } of rateTables) {
    const readRateCurrency = currencyCell(basis.per_currency_field, columns);
    const readRate = currencyCell(basis.rate_field, columns);
    for (const row of rows) {
      assertActive();
      const currency = readRateCurrency(row);
      if (!code(currency)) throw browserDataError('currency_convert rate rows need uppercase three-letter currencies');
      const value = readDecimal(readRate(row), 'Currency rate');
      if (value.n <= 0n) throw browserDataError('currency_convert needs positive rates');
      if (values.has(currency)) throw Object.assign(
        browserDataError('currency_convert found more than one rate for ' + currency + '. Filter rates to the requested date or edition.'),
        { browser_duplicate_rate: currency });
      if (currency === basis.quote_currency && value.n !== 10n ** BigInt(value.scale))
        throw browserDataError('The quote currency has a rate of one in its own units');
      values.set(currency, value);
    }
  }
  values.set(basis.quote_currency, one);
  const rows = array.map(row => {
    assertActive();
    const currency = readCurrency(row);
    if (!code(currency)) throw browserDataError('currency_convert amount rows need uppercase three-letter currencies');
    const raw = readAmount(row);
    const amount = readDecimal(format !== undefined && typeof raw === 'string'
      ? browserFormattedAmount(raw, format as BrowserNumericInputFormat, currency) : raw, 'Currency amount');
    const from = currency === target ? one : values.get(currency);
    const to = currency === target ? one : values.get(target);
    if (!from || !to) {
      const missing = !from ? currency : target;
      throw Object.assign(browserDataError('currency_convert needs a retained rate for ' + missing), { browser_missing_rate: missing });
    }
    const converted = minorUnits(amount, from, to, digits);
    if (!amountColumns) return { ...row, [output]: converted };
    const cells = [...row];
    cells[existingOutput < 0 ? cells.length : existingOutput] = converted;
    return cells;
  });
  return { rows, positions };
}

/** Carry explicit units from a complete captured rate table into the model's
 * evidence. The values themselves stay in the original capture. */
export function observedBrowserRateBasis(columns: readonly string[], rows: readonly string[][]): BrowserRateBasis | undefined {
  const per = columns.findIndex(name => /^currency$/iu.test(name.trim()));
  if (per < 0 || columns.filter(name => /^currency$/iu.test(name.trim())).length !== 1
    || !rows.length || rows.some(row => !code(row[per]))) return;
  const bases = columns.flatMap((rate_field, index) => {
    const match = /^([A-Z]{3}) [Pp]er (unit|[A-Z]{3})$/u.exec(rate_field.trim());
    if (!match || match[2] !== 'unit' && rows.some(row => row[per] !== match[2])) return [];
    if (rows.some(row => !/^\d+(?:\.\d+)?$/u.test(row[index]?.trim() ?? '') || Number(row[index]) <= 0)) return [];
    return [{ rate_field, per_currency_field: columns[per]!, quote_currency: match[1]! }];
  });
  return bases.length === 1 ? bases[0] : undefined;
}
