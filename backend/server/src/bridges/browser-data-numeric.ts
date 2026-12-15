import { BROWSER_OBSERVED_NUMBER_FORMAT, isBrowserNumberFormat, isBrowserObservedNumberFormat,
  type BrowserDataRanking, type BrowserNumberFormat, type BrowserNumericInputFormat, type BrowserNumericReport } from '@recued/contracts';
import type { TransformSchema } from '@recued/transforms';
import { browserDataField as getField } from './browser-data-fields.js';
import { browserDataError } from './browser-data-store.js';
import { browserNumberText, groupingSeparators, inferBrowserNumberFormat, inspectBrowserNumberFormats,
  observedCurrencyUnit, parseBrowserNumber } from './browser-number-format.js';

export { inferBrowserNumberFormat, parseBrowserNumber } from './browser-number-format.js';

const ranked = new Set(['sort', 'min_by', 'max_by', 'sum']);
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
export const browserNumericSchema = (name: string, schema: TransformSchema | undefined): TransformSchema | undefined => {
  if (!schema || name !== 'to_number' && name !== 'map' && !ranked.has(name)) return schema;
  return { ...schema, format: { type: 'object' }, on_invalid: { type: 'string', enum: name === 'to_number' || name === 'map' ? ['error', 'null'] : ['error', 'exclude'] },
    ...(name === 'to_number' ? { range_bound: { type: 'string', enum: ['lower', 'upper'] } } : {}),
    ...(ranked.has(name) ? { value_type: { type: 'string', enum: ['number'] } } : {}) };
};
export const validateBrowserNumeric = (name: string, params: Record<string, unknown>): void => {
  if ((name === 'map' && params.apply === 'to_number' || name === 'to_number' || ranked.has(name) && params.value_type === 'number')
    && ['field', 'output_field'].some(key => params[key] !== undefined && (typeof params[key] !== 'string' || !params[key].length || params[key].length > 160)))
    throw browserDataError('numeric field/output_field must contain 1-160 characters');
  if (name === 'map' && params.apply !== 'to_number' && params.on_invalid !== undefined)
    throw browserDataError('on_invalid on map requires apply:"to_number"');
  if (name === 'map' && params.apply === undefined && params.format !== undefined)
    throw browserDataError('map format needs an apply target that accepts format');
  if (name !== 'to_number' && !ranked.has(name)) return;
  if (params.range_bound !== undefined && !isBrowserNumberFormat(params.format))
    throw browserDataError('range_bound requires an explicit number, currency or percent format for both displayed endpoints');
  if (object(params.format) && params.format.style === 'observed') {
    if (name !== 'to_number') throw browserDataError('format style:"observed" is for conversion. Use an explicit compatible format for numeric comparisons.');
    if (!isBrowserObservedNumberFormat(params.format)) throw browserDataError(
      'Use format:{style:"observed"} alone to infer the displayed format. To supply separators or a unit, use an explicit number, currency, or percent format.');
  } else if (params.format !== undefined && !isBrowserNumberFormat(params.format)) {
    throw browserDataError('format needs style:number/currency/percent, distinct decimal/group separators, and an exact currency unit for currency');
  }
  if (ranked.has(name) && (params.format !== undefined || params.on_invalid !== undefined) && params.value_type !== 'number')
    throw browserDataError('numeric ranking needs value_type:"number" before format or on_invalid');
  if (ranked.has(name) && params.value_type === 'number' && params.fields !== undefined) throw browserDataError('typed numeric sort uses one field, not fields');
};

/** A literal marker changes how the text is read, while the display's number
 * rules and the caller's row selection retain their original meanings. */
export const isBrowserCurrencyMarkerRepair = (declared: BrowserNumericInputFormat, candidate: unknown): candidate is BrowserNumberFormat =>
  declared.style === 'currency' && /^[A-Z]{3}$/u.test(declared.unit ?? '')
  && isBrowserNumberFormat(candidate) && candidate.style === 'currency' && /^\p{Sc}$/u.test(candidate.unit ?? '')
  && candidate.decimal === declared.decimal && candidate.group === declared.group;

/** Strip display formatting while retaining decimal digits for exact currency
 * arithmetic. Shares the number parser's separator and unit rules. */
export function browserFormattedAmount(input: string, format: BrowserNumericInputFormat, currency: string): string | undefined {
  const declared = format.style === 'observed' ? inferBrowserNumberFormat([input]) : format;
  const code = declared?.unit?.match(/^([A-Z]{3})(?:[ \u00a0\u202f]\p{Sc})?$/u)?.[1];
  if (!declared || declared.style === 'percent' || code && code !== currency) return;
  const normalized = browserNumberText(input, declared);
  if (normalized === undefined || normalized.length > 80) return;
  const [mantissa, exponent = '0'] = normalized.split(/[eE]/u);
  const power = Number(exponent);
  if (!Number.isSafeInteger(power) || Math.abs(power) > 56) return;
  const sign = mantissa!.startsWith('-') ? '-' : '';
  const [whole, fraction = ''] = mantissa!.replace(/^[+-]/u, '').split('.');
  const digits = (whole! + fraction).replace(/^0+(?=[0-9])/u, '');
  const scale = fraction.length - power;
  if (scale <= 0) return sign + digits + '0'.repeat(-scale);
  const padded = digits.padStart(scale + 1, '0');
  return sign + padded.slice(0, -scale) + '.' + padded.slice(-scale);
}

const parseObservedBrowserNumber = (value: unknown): { number?: number; ambiguous?: true } => {
  if (typeof value !== 'string') return { number: parseBrowserNumber(value, { style: 'number' }) };
  const displayed = inspectBrowserNumberFormats([value]);
  if (displayed?.alternate) return { ambiguous: true };
  return { number: displayed && parseBrowserNumber(value, displayed.format) };
};

function displayedRange(value: unknown): [string, string] | undefined {
  if (typeof value !== 'string' || value.length > 256) return;
  const [first, second, ...extra] = value.trim().split(/\s+(?:to|-)\s+|\s*[–—]\s*/iu);
  if (first && second && !extra.length) return [first, second];
}

function parseBrowserRangeBound(value: unknown, format: BrowserNumberFormat, bound: 'lower' | 'upper'): number | undefined {
  const range = displayedRange(value);
  if (!range) return parseBrowserNumber(value, format);
  const [first, second] = range.map(endpoint => parseBrowserNumber(endpoint, format));
  if (first === undefined || second === undefined) return;
  return bound === 'lower' ? Math.min(first, second) : Math.max(first, second);
}

/** Complete an omitted separator while preserving the declared interpretation
 * and every numeric value that already parsed. */
const inferBrowserGrouping = (values: readonly unknown[], format: BrowserNumberFormat, original: readonly (number | undefined)[]) => {
  let checked: { format: BrowserNumberFormat; numbers: number[] } | undefined;
  for (const group of groupingSeparators) {
    if (group === format.decimal) continue;
    const candidate = { ...format, group };
    const numbers = values.map(value => parseBrowserNumber(value, candidate));
    if (!numbers.every(number => number !== undefined)
      || original.some((number, index) => number !== undefined && number !== numbers[index])) continue;
    if (checked) return undefined;
    checked = { format: candidate, numbers };
  }
  return checked;
};

/** Browser-only strict conversion. Global recipe transforms retain their
 * existing behavior. Failed conversions never masquerade as valid rankings. */
export const executeBrowserNumeric = (name: string, params: Record<string, unknown>): {
  value: unknown; report: BrowserNumericReport; ranking?: BrowserDataRanking;
} | undefined => {
  const mapped = name === 'map' && params.apply === 'to_number' && params.expression === undefined;
  const typedRank = ranked.has(name) && params.value_type === 'number';
  if (name !== 'to_number' && !mapped && !typedRank) {
    if (ranked.has(name) && Array.isArray(params.array) && params.array.length && typeof params.field === 'string'
      && params.array.every(row => getField(row, params.field as string) == null)) throw browserDataError('ranking field has no present values; no minimum or first ranked row is established');
    return undefined;
  }
  const format: BrowserNumericInputFormat = isBrowserNumberFormat(params.format) || isBrowserObservedNumberFormat(params.format)
    ? params.format : { style: 'number' };
  const items = name === 'to_number' ? [params.input] : params.array as unknown[];
  const values = items.map(item => name === 'to_number' || params.field === undefined ? item : getField(item, params.field as string));
  const rangeBound = params.range_bound === 'lower' || params.range_bound === 'upper' ? params.range_bound : undefined;
  const parse = format.style === 'observed' ? parseObservedBrowserNumber
    : (value: unknown) => ({ number: rangeBound ? parseBrowserRangeBound(value, format, rangeBound) : parseBrowserNumber(value, format) });
  const observations = values.map(parse);
  const parsed = observations.map(value => value.number);
  const ambiguous = observations.filter(value => value.ambiguous).length;
  const grouping = !rangeBound && format.style !== 'observed' && format.decimal !== undefined && format.group === undefined
    && (params.on_invalid ?? 'error') === 'error' && parsed.includes(undefined)
    ? inferBrowserGrouping(values, format, parsed) : undefined;
  const numbers = grouping?.numbers ?? parsed;
  const invalid = numbers.filter(value => value === undefined).length;
  const report: BrowserNumericReport = { converted: numbers.length - invalid, invalid,
    excluded: params.on_invalid === 'exclude' ? invalid : 0, format: grouping?.format ?? format,
    ...(ambiguous ? { ambiguous } : {}), ...(rangeBound ? { range_bound: rangeBound } : {}),
    ...(grouping ? { group_inferred: true } : {}),
    ...(typeof params.field === 'string' ? { field: params.field } : {}),
    ...(typeof params.output_field === 'string' ? { output_field: params.output_field } : {}) };
  const marker = mapped && invalid > 0 && report.converted === 0 && typeof values[0] === 'string'
    ? { ...format, unit: observedCurrencyUnit(values[0]) } : undefined;
  const literal = isBrowserCurrencyMarkerRepair(format, marker)
    && values.every(value => typeof value === 'string' && parseBrowserNumber(value, marker) !== undefined);
  const possibilities = invalid && values.every((value): value is string => typeof value === 'string')
    ? inspectBrowserNumberFormats(values) : undefined;
  const suggested = literal ? marker : possibilities?.alternate === undefined ? possibilities?.format : undefined;
  if (suggested?.style === 'currency') report.suggested_format = suggested;
  else if (invalid && mapped && format.style !== 'observed' && format.decimal !== '' && suggested === undefined
    && values.every((value, index) => {
      const { number } = parseObservedBrowserNumber(value);
      return number !== undefined && (numbers[index] === undefined || number === numbers[index]);
    })) report.suggested_format = BROWSER_OBSERVED_NUMBER_FORMAT;
  if (invalid && (params.on_invalid ?? 'error') === 'error' || typedRank && items.length > 0 && report.converted === 0) {
    const policy = typedRank
      ? 'For a comparison of the usable numbers only, on_invalid:"exclude" omits the other values.'
      : 'For unavailable numbers, on_invalid:"null" keeps the missing value explicit.';
    const missingField = name !== 'to_number' && typeof params.field === 'string' && values.every(value => value === undefined);
    const formats = possibilities?.alternate
      ? ' Both ' + JSON.stringify(possibilities.format) + ' and ' + JSON.stringify(possibilities.alternate) + ' parse this input with different values.'
      : '';
    const rangeFormat = !rangeBound && values.reduce<BrowserNumberFormat | undefined>((found, value, index) => {
      if (found || numbers[index] !== undefined) return found;
      const range = displayedRange(value);
      return range ? inferBrowserNumberFormat(range) : undefined;
    }, undefined);
    const next = missingField
      ? `The selected input has no field ${JSON.stringify(params.field)}. Select an earlier array that contains the field, or preserve the field in your projection.`
      : rangeFormat
        ? `The captured field has displayed ranges. To convert an endpoint, set range_bound:"lower" or "upper" on to_number or map.apply:"to_number" and declare the displayed format, such as ${JSON.stringify(rangeFormat)}. If only availability matters, use the observed booking status and price-presence labels.`
      : literal
        ? `The captured text uses ${JSON.stringify(marker.unit)}. Use the exact displayed marker in format.unit and keep the captured currency when calculating.`
        : ambiguous
          ? `Ambiguous separators in ${ambiguous} displayed inputs.${formats} Choose decimal and group separators for the original field before filtering or ranking. For whole numbers use decimal:"" and the displayed grouping separator.`
          : report.converted > 0
            ? `Some values matched the format. Check the remaining raw values. ${policy} A full-scope result requires every requested number.`
            : 'Check the captured values and declare their observed numeric format before comparing.';
    throw Object.assign(browserDataError(`numeric conversion failed for ${invalid} of ${items.length} values. ${next}`), { browser_numeric_issue: report });
  }
  if (name === 'to_number') return { value: numbers[0] ?? null, report };
  if (mapped) return { value: items.map((item, index) => ({ ...(item as Record<string, unknown>), [params.output_field as string]: numbers[index] ?? null })), report };
  const selected = items.flatMap((item, index) => numbers[index] === undefined ? [] : [{ item, number: numbers[index]! }]);
  if (name === 'sum') {
    const total = selected.reduce((sum, entry) => sum + entry.number, 0);
    if (!Number.isFinite(total) || Number.isInteger(total) && !Number.isSafeInteger(total))
      throw Object.assign(browserDataError('numeric sum exceeds the finite, safe numeric range'), { browser_numeric_issue: report });
    return { value: total, report };
  }
  const descending = name === 'max_by' || name === 'sort' && params.direction === 'desc';
  selected.sort((a, b) => (descending ? -1 : 1) * (a.number - b.number));
  const best = selected[0];
  const match_count = best && invalid === 0 ? selected.filter(entry => entry.number === best.number).length : 0;
  const ranking: BrowserDataRanking | undefined = best && match_count ? {
    order: descending ? 'max' : 'min', ...(report.field ? { field: report.field } : {}),
    score: best.number, compared_count: selected.length, match_count, tied: match_count > 1,
  } : undefined;
  return { value: name === 'sort' ? selected.map(entry => entry.item) : best?.item ?? null, report, ...(ranking ? { ranking } : {}) };
};
