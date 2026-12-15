export interface BrowserNumberFormat {
  style: 'number' | 'currency' | 'percent';
  /** An empty string declares integer text with no decimal separator. */
  decimal?: '.' | ',' | '';
  /** An empty string explicitly disables grouping. Omission may allow inference. */
  group?: '.' | ',' | ' ' | '';
  unit?: string;
}
export const BROWSER_OBSERVED_NUMBER_FORMAT = { style: 'observed' } as const;
export type BrowserNumericInputFormat = BrowserNumberFormat | typeof BROWSER_OBSERVED_NUMBER_FORMAT;

export interface BrowserNumericReport {
  converted: number;
  invalid: number;
  excluded: number;
  format: BrowserNumericInputFormat;
  ambiguous?: number;
  group_inferred?: true;
  field?: string;
  output_field?: string;
  range_bound?: 'lower' | 'upper';
  suggested_format?: BrowserNumericInputFormat;
}
/** The extreme of the complete input of one typed ranking operation. */
export interface BrowserDataRanking {
  order: 'min' | 'max';
  field?: string;
  score: number;
  compared_count: number;
  match_count: number;
  tied: boolean;
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isBrowserDataRanking = (v: unknown): v is BrowserDataRanking => object(v)
  && Object.keys(v).every(key => ['order', 'field', 'score', 'compared_count', 'match_count', 'tied'].includes(key))
  && (v.order === 'min' || v.order === 'max')
  && (v.field === undefined || typeof v.field === 'string' && v.field.length > 0 && v.field.length <= 160)
  && typeof v.score === 'number' && Number.isFinite(v.score)
  && Number.isSafeInteger(v.compared_count) && Number(v.compared_count) <= 5_000
  && Number.isSafeInteger(v.match_count) && Number(v.match_count) >= 1 && Number(v.match_count) <= Number(v.compared_count)
  && v.tied === (Number(v.match_count) > 1);

export const isBrowserObservedNumberFormat = (v: unknown): v is typeof BROWSER_OBSERVED_NUMBER_FORMAT =>
  object(v) && v.style === 'observed' && Object.keys(v).length === 1;
export const isBrowserNumberFormat = (v: unknown): v is BrowserNumberFormat => object(v)
  && Object.keys(v).every(key => ['style', 'decimal', 'group', 'unit'].includes(key))
  && ['number', 'currency', 'percent'].includes(String(v.style))
  && (v.decimal === undefined || v.decimal === '.' || v.decimal === ',' || v.decimal === '')
  && (v.group === undefined || v.group === '' || typeof v.group === 'string'
    && ['.', ',', ' '].includes(v.group) && v.group !== (v.decimal ?? '.'))
  && (v.style === 'currency' ? typeof v.unit === 'string' && /^(?:\p{Sc}|[A-Z]{3}(?:[ \u00a0\u202f]\p{Sc})?)$/u.test(v.unit) : v.unit === undefined);
export const isBrowserNumericReport = (v: unknown): v is BrowserNumericReport => object(v)
  && Object.keys(v).every(key => ['converted', 'invalid', 'excluded', 'format', 'ambiguous', 'group_inferred', 'field', 'output_field', 'range_bound', 'suggested_format'].includes(key))
  && ['converted', 'invalid', 'excluded'].every(key => Number.isSafeInteger(v[key]) && Number(v[key]) >= 0 && Number(v[key]) <= 5_000)
  && Number(v.excluded) <= Number(v.invalid) && (isBrowserNumberFormat(v.format) || isBrowserObservedNumberFormat(v.format))
  && (v.ambiguous === undefined || isBrowserObservedNumberFormat(v.format)
    && Number.isSafeInteger(v.ambiguous) && Number(v.ambiguous) > 0 && Number(v.ambiguous) <= Number(v.invalid))
  && (v.group_inferred === undefined || v.group_inferred === true && isBrowserNumberFormat(v.format) && v.format.decimal !== undefined
    && Boolean(v.format.group) && v.invalid === 0)
  && ['field', 'output_field'].every(key => v[key] === undefined || typeof v[key] === 'string' && v[key].length > 0 && v[key].length <= 160)
  && (v.range_bound === undefined || (v.range_bound === 'lower' || v.range_bound === 'upper') && isBrowserNumberFormat(v.format))
  && (v.suggested_format === undefined || isBrowserNumberFormat(v.suggested_format) || isBrowserObservedNumberFormat(v.suggested_format));
