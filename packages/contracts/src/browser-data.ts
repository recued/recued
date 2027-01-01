import { calendarDayMs, DAY_MS } from './due-day.js';
import { browserItemReferences } from './browser-item-path.js';
import { BROWSER_LOOKUP_MAX_SOURCES, browserRowLookups, parseBrowserJsonConcat, parseBrowserJsonDecode, parseBrowserJsonLookup, parseBrowserRowExpression, parseBrowserRowLookup } from './browser-row-conditional.js';
export { parseBrowserJsonLookup, type BrowserJsonLookup } from './browser-row-conditional.js';
export * from './browser-row-conditional.js';

/** Server-side operations over retained browser data. No new Bridge command or
 * model tool: these are read-only steps in core.dom.act. */
export const BROWSER_DATA_TRANSFORMS = [
  'filter', 'date_range', 'sort', 'map', 'project', 'reduce', 'unique', 'flatten', 'slice', 'chunk', 'group_by', 'enrich_by', 'currency_convert', 'to_list', 'partition',
  'merge', 'prefix_keys', 'pick', 'omit', 'rename', 'set', 'json_byte_length', 'json_stringify', 'json_parse', 'csv_parse',
  'utf8_byte_length', 'sha256', 'lowercase', 'uppercase', 'trim', 'string_length', 'split', 'contains_any', 'concat', 'replace',
  'template', 'truncate', 'strip_html', 'encode_base64', 'decode_base64', 'round', 'clamp', 'to_number', 'math', 'decimal_math',
  'weighted_score', 'date_diff', 'date_format', 'date_add', 'date_align', 'date_parse', 'is_past', 'is_future', 'date_period', 'to_recent_date',
  'event_when', 'date_from_text', 'compare', 'coalesce', 'switch', 'all', 'any', 'count', 'default', 'defaults', 'not', 'ternary',
  'pluralize', 'to_checklist', 'to_table', 'to_summary', 'to_csv', 'starts_with', 'ends_with', 'find', 'pluck', 'sum', 'min_by',
  'max_by', 'percent', 'join', 'array.concat',
  'table.filter', 'table.project', 'table.concat', 'table.join', 'table.diff', 'table.aggregate', 'table.map', 'table.sort', 'table.deduplicate', 'table.rows',
] as const;
export type BrowserDataTransform = typeof BROWSER_DATA_TRANSFORMS[number];
/** Read-only discovery for a rejected plan. Carries names, never a repaired execution. */
export interface BrowserDataSchemaStep { do: 'data'; describe: BrowserDataTransform[] }
export const isBrowserDataSchemaStep = (value: unknown): value is BrowserDataSchemaStep => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const step = value as Record<string, unknown>;
  return Object.keys(step).every(key => ['do', 'describe'].includes(key)) && step.do === 'data'
    && Array.isArray(step.describe) && step.describe.length <= 6 && new Set(step.describe).size === step.describe.length
    && step.describe.every(name => typeof name === 'string' && (BROWSER_DATA_TRANSFORMS as readonly string[]).includes(name));
};
export const BROWSER_DATA_MAX_OPERATIONS = 20;
export const BROWSER_DATA_MAX_PLAN_CHARS = 20_000;
export const BROWSER_DATA_CLASSIFY_MAX_ROWS = 32;
export const isBrowserRankTransform = (name: unknown): boolean => name === 'sort' || name === 'min_by' || name === 'max_by';
export const BROWSER_DATA_REF = /^data:[a-f0-9-]{36}$/;
/** Capture the local value path and its input or operation name. */
export const BROWSER_DATA_PIPELINE_REFERENCE = /^\$(([a-zA-Z][a-zA-Z0-9_]*)(?:\.[a-zA-Z0-9_]+)*)$/;
/** The last computation for type.value_from, or the latest capture/result for data.source. */
export const BROWSER_DATA_LATEST_REF = 'data:latest';
export const BROWSER_ROW_LOOKUP_FORMS = 'One key: {{lookup($rows,"id",item.id).field}}. Compound key: {{lookup($rows,["org","id"],[item.org,item.id]).field}}.';
export const BROWSER_ROW_LOOKUP_TEXT_KEY = 'For a stored text key: {{lookup($rows,"key",item.org + "|" + item.id).field}}.';
export const isBrowserDataLatest = (value: unknown): boolean => value === 'latest' || value === BROWSER_DATA_LATEST_REF;
export interface BrowserDataOperation {
  readonly transform: BrowserDataTransform;
  readonly id?: string;
  readonly [parameter: string]: unknown;
}
export const BROWSER_DATE_FORMATS = ['YYYY-MM-DD', 'M/D/YY', 'D/M/YY', 'M/D/YYYY', 'D/M/YYYY', 'MMM D, YYYY', 'ISO_UTC'] as const;
export interface BrowserDateRange {
  field: string;
  format: typeof BROWSER_DATE_FORMATS[number];
  century?: number;
  from: string;
  to: string;
  include_from: boolean;
  include_to: boolean;
  require_all?: boolean;
}

/** Calendar days, never locale inference, a moving pivot year or implicit endpoints. */
export function browserDateRange(op: Record<string, unknown>): BrowserDateRange | undefined {
  const { field, format, century, from, to, include_from, include_to, require_all } = op;
  const choice = BROWSER_DATE_FORMATS.find(name => name === format);
  if (op.transform !== 'date_range' || Object.keys(op).some(key =>
    !['transform', 'id', 'field', 'format', 'century', 'from', 'to', 'include_from', 'include_to', 'require_all'].includes(key))
    || typeof field !== 'string' || !field || field !== field.trim() || field.length > 160 || field.startsWith('$')
    || !choice || typeof from !== 'string' || typeof to !== 'string'
    || typeof include_from !== 'boolean' || typeof include_to !== 'boolean'
    || require_all !== undefined && typeof require_all !== 'boolean') return;
  if (choice === 'M/D/YY' || choice === 'D/M/YY') {
    if (typeof century !== 'number' || century < 100 || century > 9900 || century % 100 !== 0) return;
  } else if (century !== undefined) return;
  const start = calendarDayMs(from), end = calendarDayMs(to);
  if (start === null || end === null || start + (include_from ? 0 : DAY_MS) > end - (include_to ? 0 : DAY_MS)) return;
  return { field, format: choice, from, to, include_from, include_to,
    ...(typeof century === 'number' ? { century } : {}), ...(require_all !== undefined ? { require_all } : {}) };
}

export interface BrowserDataClassification {
  readonly categories: readonly string[];
  readonly context: string;
  readonly field: string;
}
export type BrowserDataStep = {
  readonly do: 'data';
  /** The latest result in this call, a named earlier result, or an exact retained reference. */
  readonly source?: string;
  /** Publish the result to later data steps in this Act call. */
  readonly as?: string;
  readonly pipeline?: readonly BrowserDataOperation[];
  readonly classify?: BrowserDataClassification;
  /** Keep exact operation outputs available when a replay splits the Act call. */
  readonly retain?: readonly string[];
  /** Operation names whose parameter schemas should be returned, or [] for
   * the compact available-name list. Never runs a pipeline. */
  readonly describe?: readonly BrowserDataTransform[];
  /** Named pipeline outputs. Absent: last operation's value. */
  readonly return?: readonly string[];
  /** Project columns from the final object or array of objects. */
  readonly select?: readonly string[];
};

export interface BrowserFilterBranch {
  operation: number;
  preceding_rows: number;
  matching_input_rows: number;
  input_field_absent?: true;
  previous_filter_input?: true;
  step: BrowserDataStep & { source: string };
}

/** A single literal predicate in either supported filter argument form. */
export function browserLiteralFilter(op: BrowserDataOperation | undefined):
  { field: string; operator: 'contains' | 'equal'; value: string | boolean | number } | undefined {
  if (op?.transform !== 'filter') return;
  const { id: _id, array: _array, transform: _transform, conditions, mode, ...scalar } = op;
  if (conditions === undefined ? mode !== undefined : !Array.isArray(conditions) || conditions.length !== 1
    || Object.keys(scalar).length || mode !== undefined && mode !== 'all' && mode !== 'any') return;
  const predicate = Array.isArray(conditions) ? conditions[0] : scalar;
  if (!record(predicate) || !Object.keys(predicate).every(key => ['field', 'operator', 'value'].includes(key))
    || typeof predicate.field !== 'string' || BROWSER_DATA_PIPELINE_REFERENCE.test(predicate.field)) return;
  const { field, operator, value } = predicate;
  const literalText = typeof value === 'string' && !BROWSER_DATA_PIPELINE_REFERENCE.test(value);
  if (operator === 'contains' && literalText && value.length > 0) return { field, operator, value };
  if (operator === 'equal' && (literalText || typeof value === 'number' && Number.isFinite(value) || typeof value === 'boolean')) {
    return { field, operator, value };
  }
}

/** Keep the common prefix when the two filters are independently exported. */
export function browserReturnedTextFilterBranch(step: BrowserDataStep, operation: number): BrowserDataOperation[] | undefined {
  const pipeline = step.pipeline;
  const first = pipeline?.[operation - 2], second = pipeline?.[operation - 1];
  if (!pipeline || !first?.id || !second?.id || second.array !== undefined
    || !step.return?.includes(first.id) || !step.return.includes(second.id)) return;
  const earlier = browserLiteralFilter(first), later = browserLiteralFilter(second);
  if (later?.operator !== 'contains' || earlier?.field !== later.field || earlier.value === later.value) return;
  const array = first.array;
  if (array !== undefined && (typeof array !== 'string' || !BROWSER_DATA_PIPELINE_REFERENCE.test(array))) return;
  return [...pipeline.slice(0, operation - 2),
    { transform: 'filter', ...later, ...(array === undefined ? {} : { array }) }];
}

/** A read-only alternative for a filter whose starting input had matches. */
export function isBrowserFilterBranch(value: unknown): value is BrowserFilterBranch {
  if (!record(value) || !Object.keys(value).every(key =>
    ['operation', 'preceding_rows', 'matching_input_rows', 'input_field_absent', 'previous_filter_input', 'step'].includes(key))
    || value.input_field_absent !== undefined && value.input_field_absent !== true
    || value.previous_filter_input !== undefined && value.previous_filter_input !== true
    || value.previous_filter_input === true && value.input_field_absent !== undefined
    || typeof value.operation !== 'number' || !Number.isSafeInteger(value.operation)
    || value.operation < 2 || value.operation > BROWSER_DATA_MAX_OPERATIONS
    || ![value.preceding_rows, value.matching_input_rows].every(count =>
      typeof count === 'number' && Number.isSafeInteger(count) && count > 0 && count <= 5_000)
    || !record(value.step) || value.step.do !== 'data' || !Object.keys(value.step).every(key => ['do', 'source', 'pipeline'].includes(key))
    || typeof value.step.source !== 'string' || !BROWSER_DATA_REF.test(value.step.source)
    || !Array.isArray(value.step.pipeline) || JSON.stringify(value).length > 1_000) return false;
  const filter = value.step.pipeline.at(-1);
  if (value.previous_filter_input === true) {
    return value.step.pipeline.length === value.operation - 1 && record(filter)
      && Object.keys(filter).every(key => ['transform', 'field', 'operator', 'value', 'array'].includes(key))
      && filter.transform === 'filter' && filter.operator === 'contains' && typeof filter.field === 'string'
      && !BROWSER_DATA_PIPELINE_REFERENCE.test(filter.field) && typeof filter.value === 'string' && filter.value.length > 0
      && !BROWSER_DATA_PIPELINE_REFERENCE.test(filter.value)
      && (filter.array === undefined || typeof filter.array === 'string' && BROWSER_DATA_PIPELINE_REFERENCE.test(filter.array))
      && parseBrowserDataStep(value.step).ok;
  }
  if (value.step.pipeline.length !== 1) return false;
  return record(filter) && Object.keys(filter).every(key => ['transform', 'field', 'operator', 'value'].includes(key))
    && filter.transform === 'filter' && filter.operator === 'equal' && typeof filter.field === 'string'
    && (['string', 'boolean'].includes(typeof filter.value) || typeof filter.value === 'number' && Number.isFinite(filter.value))
    && parseBrowserDataStep(value.step).ok;
}

/** A checked replay of a grouping prefix with the original member rows attached. */
export interface BrowserGroupMembers {
  operation: number;
  members_field: string;
  member_count: number;
  step: BrowserDataStep & { source: string };
}

export function isBrowserGroupMembers(value: unknown): value is BrowserGroupMembers {
  if (!record(value) || !Object.keys(value).every(key => ['operation', 'members_field', 'member_count', 'step'].includes(key))
    || typeof value.operation !== 'number' || !Number.isSafeInteger(value.operation)
    || value.operation < 1 || value.operation > BROWSER_DATA_MAX_OPERATIONS
    || typeof value.members_field !== 'string' || !/^members(?:_\d+)?$/u.test(value.members_field)
    || typeof value.member_count !== 'number' || !Number.isSafeInteger(value.member_count)
    || value.member_count < 2 || value.member_count > 5_000
    || !record(value.step) || value.step.do !== 'data' || !Object.keys(value.step).every(key => ['do', 'source', 'pipeline'].includes(key))
    || typeof value.step.source !== 'string' || !BROWSER_DATA_REF.test(value.step.source)
    || !Array.isArray(value.step.pipeline) || value.step.pipeline.length !== value.operation
    || JSON.stringify(value).length > 1_800 || !parseBrowserDataStep(value.step).ok) return false;
  const group = value.step.pipeline.at(-1);
  if (!record(group) || group.transform !== 'group_by' || !record(group.aggregate)) return false;
  const members = group.aggregate[value.members_field];
  return record(members) && members.operator === 'values' && Object.keys(members).length === 1;
}

/** Identify direct columns that a rejected expression tried to parse using
 * string methods. The expression and its arithmetic stay unexecuted. */
export function browserDisplayedNumberFields(expression: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  if (typeof expression === 'string') {
    if (expression.length > 4_000 || !expression.includes('{{')) return [];
    return Array.from(expression.matchAll(/\b(?:Number|parseFloat|parseInt)\s*\(\s*item(?:\.([A-Za-z_$][\w$]{0,79})|\[(?:"([^"\\\r\n]{1,80})"|'([^'\\\r\n]{1,80})')\])\s*\.\s*[A-Za-z_$][\w$]*\s*\(/gu),
      match => match[1] ?? match[2] ?? match[3]!);
  }
  return expression && typeof expression === 'object'
    ? Object.values(expression).slice(0, 32).flatMap(value => browserDisplayedNumberFields(value, depth + 1)) : [];
}

/** Browser expressions are data templates, never JavaScript. Keep this parser
 * shared with the model-call guard so accepted local references reach execution. */
export const browserDataExpressionError = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    const references = browserItemReferences(value);
    if (!references && (parseBrowserRowExpression(value) || parseBrowserRowLookup(value))) return;
    if (!references && /^\s*\{\{\s*(?:if\s+)?lookup\s*\(/u.test(value))
      return 'lookup needs rows, key fields, and matching item paths or a joined text key. Numeric keys select zero-based positions in array rows. A lookup without a result field tests for a match. '
        + BROWSER_ROW_LOOKUP_FORMS + ' ' + BROWSER_ROW_LOOKUP_TEXT_KEY;
    const hasItem = (references?.length ?? 0) > 0;
    if (browserDisplayedNumberFields(value).length || value.includes('{{') && /\bMath\s*\.\s*round\s*\(/u.test(value)) {
      return 'Use map.apply:"to_number" with field, observed format and output_field. Use map.expression for arithmetic on numeric columns, then map.apply:"round" with field, precision and output_field.';
    }
    if (!references && /^\s*\{\{\s*new\s+Date\s*\(/u.test(value)
      && /\.\s*get(?:UTC)?Day\s*\(\s*\)\s*\}\}\s*$/u.test(value)) {
      return 'Capture visible date tables with Act table or collect repeated rows. For an observed ISO date column use map with apply:"date_format", field set to the exact date column, format:"dddd" and output_field:"weekday". Filter weekday using a name such as "Monday".';
    }
    if (/\bitem(?:\.[A-Za-z0-9_]+)+\s*\(|=>/.test(value)
      || hasItem && (/\}\}\s*\.\s*[A-Za-z_$][\w$]*\s*\(/.test(value)
        || /\b(?:parseInt|parseFloat|Number|String|Boolean)\s*\(|\b(?:Math|JSON)\s*\.\s*\w+\s*\(/.test(value)))
      return 'JavaScript methods/functions are not supported; use map.apply:"replace", "split", "join" or "to_number" with field and output_field. For join supply separator. Return an existing count/last aggregate directly when it already answers the question';
    if (!references) return 'expression templates use bounded item paths, e.g. {{item["Student Name"]}} and {{item.parts[0]}}. Row comparisons such as {{item.a !== item.b}} return booleans. Use ? and : or if ... then ... else ... for scalar branches. For a number or null use {{if item.ready then Number(item.new) - Number(item.old) else null}}. Literal blocks keep their text. A block branch can also hold a whole template, such as {{null}}. Tests can combine scalar fields and comparisons with and/&& or or/||. Use ?? for null or missing and || for falsy values. Use data.describe for schemas';
    if (hasItem && /^\s*\{\s*(?:"[^"\n]+"|'[^'\n]+'|[A-Za-z_$][\w$]*)\s*:/.test(value))
      return 'expression is quoted object text and would return a string. Use an actual JSON object, e.g. expression:{"name":"{{item.name}}","count":"{{item.count}}"}, to preserve value types. Use select for columns, or return the existing aggregate directly; json_stringify explicitly produces JSON text';
  } else if (Array.isArray(value)) {
    for (const child of value) { const error = browserDataExpressionError(child); if (error) return error; }
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) { const error = browserDataExpressionError(child); if (error) return error; }
  }
  return;
};

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const retainedOperand = (value: unknown): value is { data_ref: string } => record(value) && Object.keys(value).length === 1
  && typeof value.data_ref === 'string' && BROWSER_DATA_REF.test(value.data_ref);
const operation = (value: unknown): value is BrowserDataTransform => typeof value === 'string'
  && (BROWSER_DATA_TRANSFORMS as readonly string[]).includes(value);
export const isBrowserDataName = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(value)
  && !['input', '__proto__', 'constructor', 'prototype'].includes(value);
export const browserDataAlias = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.startsWith('$') && isBrowserDataName(value.slice(1))) return value.slice(1);
};

/** A batch dependency can name a result or an operation of a named step. */
export const browserDataReferenceName = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !value.startsWith('$')) return;
  const name = value.slice(1);
  const parts = name.split('.');
  if (parts.length <= 2 && parts.every(isBrowserDataName)) return name;
};

/** A namespaced name still needs an earlier result in the batch. Retained
 * handles and the special latest source keep their existing meanings. */
export const namespacedDataAlias = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !value.startsWith('data:')
    || isBrowserDataLatest(value) || BROWSER_DATA_REF.test(value)) return;
  const address = value.slice('data:'.length);
  const reference = address.startsWith('$') ? address : '$' + address;
  if (browserDataReferenceName(reference) !== undefined) return reference;
};
const normalizeWrappedDataAliases = (value: unknown, latestUsesInput: boolean): unknown => {
  if (Array.isArray(value)) return value.map(item => normalizeWrappedDataAliases(item, latestUsesInput));
  if (!record(value)) return value;
  if (Object.keys(value).length === 1) {
    const reference = value.data_ref;
    if (latestUsesInput && isBrowserDataLatest(reference)) return '$input';
    if (reference === '$input' || browserDataReferenceName(reference)) return reference;
    const alias = namespacedDataAlias(reference);
    if (alias !== undefined) return alias;
  }
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, normalizeWrappedDataAliases(child, latestUsesInput)]));
};

/** A named step publishes its primary dataset; an unprojected final operation
 * can publish the whole result by its existing ID. */
export const browserDataOutputName = (step: { readonly do: string; readonly as?: unknown;
  readonly pipeline?: readonly BrowserDataOperation[]; readonly return?: unknown; readonly select?: unknown }): string | undefined => {
  if (isBrowserDataName(step.as)) return step.as;
  if (step.do === 'data' && step.return === undefined && step.select === undefined) return step.pipeline?.at(-1)?.id;
};
const lookupSource = (value: unknown): unknown => {
  if (typeof value === 'string') {
    const source = namespacedDataAlias(value) ?? value;
    if (source === '$input' || browserDataReferenceName(source)) return source;
    if (BROWSER_DATA_REF.test(source)) return { data_ref: source };
  } else if (retainedOperand(value)) return value;
};

const containsDatasetBinding = (value: unknown): boolean => {
  if (typeof value === 'string') return BROWSER_DATA_PIPELINE_REFERENCE.test(value)
    || parseBrowserJsonDecode(value) !== undefined || parseBrowserJsonLookup(value) !== undefined
    || parseBrowserJsonConcat(value) !== undefined;
  if (Array.isArray(value)) return value.some(containsDatasetBinding);
  return record(value) && (retainedOperand(value) || Object.values(value).some(containsDatasetBinding));
};
const datasetBindings = (value: unknown): value is Record<string, unknown> =>
  record(value) && !retainedOperand(value) && Object.values(value).some(containsDatasetBinding);

const assemblyExpression = (value: unknown): boolean => {
  if (typeof value === 'string') return parseBrowserJsonDecode(value) !== undefined || parseBrowserJsonLookup(value) !== undefined
    || parseBrowserJsonConcat(value) !== undefined
    || !value.includes('{{') && !value.includes('}}') && browserDataExpressionError(value) === undefined;
  if (Array.isArray(value)) return value.every(assemblyExpression);
  return !record(value) || Object.values(value).every(assemblyExpression);
};

/** Normalize a direct projection of the current object before validating its paths. */
const normalizeProjectInputPaths = (value: unknown): unknown => {
  if (typeof value === 'string') {
    const match = /^\{\{\s*input(.*?)\s*\}\}$/su.exec(value);
    if (match) {
      const expression = '{{item' + match[1] + '}}';
      if (browserItemReferences(expression)?.length === 1) return expression;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(normalizeProjectInputPaths);
  if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) =>
    [key, normalizeProjectInputPaths(child)]));
  return value;
};

/** Assemble dataset bindings and literal JSON into one object. Resolve them
 * in the input slot so captured text remains literal. An authored expression
 * with row templates keeps its normal projection semantics. */
const normalizeProjectAssembly = (op: Record<string, unknown>, source: unknown): string | undefined => {
  if (Object.hasOwn(op, 'array')) return;
  if (!Object.hasOwn(op, 'object') && !Object.hasOwn(op, 'input')
    && datasetBindings(op.expression) && assemblyExpression(op.expression)) {
    op.object = op.expression;
    op.expression = '{{item}}';
  } else if (!Object.hasOwn(op, 'expression') && datasetBindings(op.object)) {
    if (Object.hasOwn(op, 'input')) {
      const input = op.input;
      const repeatedSource = input === '$input' || (input === source && browserDataReferenceName(input) !== undefined)
        || (retainedOperand(input) && input.data_ref === source);
      if (!repeatedSource) return 'project dataset assembly uses object for its bindings. Set input to $input or the exact data.source, or omit it.';
      delete op.input;
    }
    op.expression = '{{item}}';
  }
};

/** Rebind assembly and row lookup dependencies through ordinary data operands. */
const normalizeBrowserDataSources = (op: Record<string, unknown>, parameters: readonly ('expression' | 'input' | 'object')[]): string | undefined => {
  const authored = op.lookup_sources;
  if (authored !== undefined && (!Array.isArray(authored) || authored.length > BROWSER_LOOKUP_MAX_SOURCES))
    return 'lookup_sources needs a bounded list of retained data references';
  const sources = Array.isArray(authored) ? authored.map(lookupSource) : [];
  if (sources.some(source => source === undefined)) return 'lookup_sources needs exact references or named earlier data. Use lookup($rows, "key", item.key) in the expression and omit lookup_sources.';
  const used = new Set<number>();
  let invalid = false;
  let invalidJsonLookup = false;
  let invalidJsonDecode = false;
  const normalize = (value: unknown, inExpression: boolean): unknown => {
    if (typeof value === 'string') {
      const decode = inExpression ? undefined : parseBrowserJsonDecode(value);
      const lookup = inExpression ? undefined : parseBrowserJsonLookup(value);
      const dependency = decode ?? lookup;
      const lookups = inExpression ? browserRowLookups(value)
        : dependency ? [dependency] : parseBrowserJsonConcat(value) ?? [];
      if (!inExpression && !lookup && /^\s*\{\{\s*lookup\s*\(\s*(?:\$|@|data:)/u.test(value)
        && value.trimEnd().endsWith('}}')) invalidJsonLookup = true;
      if (!inExpression && !decode && /^\s*\{\{\s*(?:JSON\.parse|json_parse)\s*\(/u.test(value)
        && value.trimEnd().endsWith('}}')) invalidJsonDecode = true;
      if (!lookups.length) return value;
      let end = 0, rewritten = '';
      for (const lookup of lookups) {
        const spanEnd = lookup.sourceStart + lookup.source.length;
        if (lookup.source.startsWith('@')) {
          const index = Number(lookup.source.slice(1));
          if (Array.isArray(authored) && index < authored.length) used.add(index);
          else invalid = true;
          continue;
        }
        const source = lookupSource(decode && lookup.source === 'input' ? '$input' : lookup.source);
        if (source === undefined) { invalid = true; continue; }
        let index = sources.findIndex(existing => JSON.stringify(existing) === JSON.stringify(source));
        if (index < 0) { index = sources.length; sources.push(source); }
        used.add(index);
        rewritten += value.slice(end, lookup.sourceStart) + '@' + index;
        end = spanEnd;
      }
      return rewritten + value.slice(end);
    }
    if (Array.isArray(value)) return value.map(child => normalize(child, inExpression));
    if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, normalize(child, inExpression)]));
    return value;
  };
  for (const parameter of parameters) {
    if (Object.hasOwn(op, parameter)) op[parameter] = normalize(op[parameter], parameter === 'expression');
  }
  if (invalidJsonLookup)
    return 'JSON lookup needs named rows, a nonnegative row index or an exact key and scalar match, and an optional result field.';
  if (invalidJsonDecode)
    return 'JSON.parse in an assembly operand needs one named or retained JSON text input.';
  if (invalid || sources.length > BROWSER_LOOKUP_MAX_SOURCES || used.size !== sources.length)
    return 'lookup requires an exact retained reference or earlier named rows for each input';
  if (sources.length) op.lookup_sources = sources;
  else if (authored !== undefined) delete op.lookup_sources;
};

/** Resolve peer notation or validate a referenced scalar before comparing. */
const normalizeBrowserFilter = (op: Record<string, unknown>, inputName: string | undefined): string | undefined => {
  const conditions = Array.isArray(op.conditions) ? op.conditions : [op];
  if (Array.isArray(op.conditions) && (Object.hasOwn(op, 'value_from') || Object.hasOwn(op, 'other_field')))
    return 'filter with conditions puts each column comparison inside its condition';
  for (const condition of conditions) {
    if (!record(condition) || !Object.hasOwn(condition, 'value_from')) continue;
    if (Object.hasOwn(condition, 'value') || Object.hasOwn(condition, 'other_field'))
      return 'filter chooses value, other_field or value_from for a comparison';
    if (record(condition.value_from)) {
      const selected = browserFilterValueSelection(condition.value_from);
      if (!selected) return 'filter value_from needs source, exact where predicates, and the field to read';
      condition.value_from = selected;
      continue;
    }
    const match = typeof condition.value_from === 'string'
      ? /^\$([A-Za-z][A-Za-z0-9_]{0,39})\.(.+)$/u.exec(condition.value_from) : null;
    if (!match || match[1] !== 'input' && match[1] !== inputName)
      return 'filter value_from needs $input.column or a column of the current named input. Join separate datasets first';
    condition.other_field = match[2];
    delete condition.value_from;
  }
};

const safeValue = (value: unknown, depth = 0): boolean => depth <= 20 && (value === null || typeof value === 'boolean'
  || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)
  || Array.isArray(value) && value.every(child => safeValue(child, depth + 1))
  || record(value) && Object.entries(value).every(([key, child]) => !['__proto__', 'constructor', 'prototype'].includes(key)
    && safeValue(child, depth + 1)));

export type BrowserRatePredicate = { field: string; operator: 'equal'; value: string | number | boolean };

// Keep the source as an ordinary data operand for batch binding and recipe
// capture substitution. The predicates contain only literal column values.
export const browserDataSelection = (value: unknown): {
  source: string | { data_ref: string }; where: BrowserRatePredicate[];
} | undefined => {
  if (!record(value) || Object.keys(value).length !== 2 || !Array.isArray(value.where)
    || !value.where.length || value.where.length > 40) return;
  const { source, where } = value;
  const reference = typeof source === 'string' && BROWSER_DATA_PIPELINE_REFERENCE.test(source) ? source
    : record(source) && Object.keys(source).length === 1 && typeof source.data_ref === 'string' && BROWSER_DATA_REF.test(source.data_ref)
      ? { data_ref: source.data_ref } : undefined;
  if (reference === undefined) return;
  if (!where.every((predicate): predicate is BrowserRatePredicate =>
    record(predicate) && Object.keys(predicate).length === 3 && predicate.operator === 'equal'
    && typeof predicate.field === 'string' && predicate.field.trim().length > 0 && predicate.field.length <= 160
    && !['__proto__', 'constructor', 'prototype'].includes(predicate.field)
    && (typeof predicate.value === 'string' || typeof predicate.value === 'boolean'
      || typeof predicate.value === 'number' && Number.isFinite(predicate.value)))) return;
  return { source: reference, where };
};

export const browserRateSelection = browserDataSelection;

const authoredDataSelection = (value: unknown) => {
  if (!record(value) || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'where')) return;
  const operand = Object.hasOwn(value, 'data_ref') ? value.data_ref : value.source;
  const source = typeof operand === 'string' && BROWSER_DATA_REF.test(operand) ? { data_ref: operand }
    : namespacedDataAlias(operand) ?? operand;
  return browserDataSelection({ source, where: value.where });
};

export function browserFilterValueSelection(value: unknown): (NonNullable<ReturnType<typeof browserRateSelection>>
  & { field: string }) | undefined {
  if (!record(value) || Object.keys(value).length !== 3 || typeof value.field !== 'string'
    || !value.field.trim() || value.field.length > 160 || ['__proto__', 'constructor', 'prototype'].includes(value.field)) return;
  const selection = browserRateSelection({ source: value.source, where: value.where });
  if (selection) return { ...selection, field: value.field };
}

export const parseBrowserDataStep = (value: Record<string, unknown>): { ok: true; step: BrowserDataStep } | { ok: false; error: string } => {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!safeValue(value) || JSON.stringify(value).length > BROWSER_DATA_MAX_PLAN_CHARS) return fail('data: plan exceeds its JSON, depth or character bound');
  if (value.describe !== undefined) {
    if (value.source !== undefined || value.pipeline !== undefined || value.classify !== undefined || value.return !== undefined || value.select !== undefined || value.as !== undefined || value.retain !== undefined) return fail('data: describe cannot be combined with source, pipeline, classify, return, select, as or retain');
    if (!Array.isArray(value.describe) || value.describe.length > 6 || !value.describe.every(operation)) return fail('data: describe is a list of up to six available transform names; [] lists names');
    return { ok: true, step: { do: 'data', describe: value.describe } };
  }
  const source = isBrowserDataLatest(value.source) ? 'latest' : namespacedDataAlias(value.source) ?? value.source;
  if (source !== undefined && source !== 'latest' && (typeof source !== 'string' || !BROWSER_DATA_REF.test(source) && !browserDataReferenceName(source))) {
    return fail('data: source must be latest, a named result from an earlier step in this call, or an exact returned data_ref');
  }
  if (value.as !== undefined && !isBrowserDataName(value.as)) return fail('data: as needs a safe name starting with a letter');
  if (value.classify !== undefined) {
    const spec = value.classify;
    if (typeof source !== 'string' || Object.keys(value).some(key => !['do', 'source', 'classify', 'as'].includes(key))) {
      return fail('data: classify needs an explicit retained source and allows as, with no pipeline, select or return');
    }
    if (!record(spec) || Object.keys(spec).some(key => !['categories', 'context', 'field'].includes(key))
      || !Array.isArray(spec.categories) || spec.categories.length < 2 || spec.categories.length > 12
      || !spec.categories.every(label => typeof label === 'string' && !!label.trim() && label === label.trim() && label.length <= 80)
      || new Set(spec.categories).size !== spec.categories.length
      || typeof spec.context !== 'string' || !spec.context.trim() || spec.context.length > 2_400
      || !isBrowserDataName(spec.field)) {
      return fail('data: classify requires 2-12 distinct categories, comparison context, and a new field name');
    }
    return { ok: true, step: { do: 'data', source, classify: { categories: spec.categories, context: spec.context.trim(), field: spec.field },
      ...(typeof value.as === 'string' ? { as: value.as } : {}) } };
  }
  const returnsBinding = typeof value.as === 'string' && Array.isArray(value.return) && value.return.length === 1
    && value.return[0] === value.as;
  if (typeof source === 'string' && typeof value.as === 'string'
    && (value.pipeline === undefined || Array.isArray(value.pipeline) && value.pipeline.length === 0)
    && Object.keys(value).every(key => ['do', 'source', 'as', 'pipeline'].includes(key) || key === 'return' && returnsBinding)) {
    return { ok: true, step: { do: 'data', source, as: value.as, pipeline: [] } };
  }
  if (!Array.isArray(value.pipeline) || !value.pipeline.length) return fail(`data: pipeline needs 1-${BROWSER_DATA_MAX_OPERATIONS} transform objects`);
  if (value.pipeline.length > BROWSER_DATA_MAX_OPERATIONS) {
    return fail(`data: pipeline has ${value.pipeline.length} transforms. Split it into data steps in the same Act, each with at most ${BROWSER_DATA_MAX_OPERATIONS} transforms. Give a step an as name and use source:"$name" to continue from it. Use $id for a unique earlier operation result.`);
  }
  const named = new Set<string>();
  const pipeline: BrowserDataOperation[] = [];
  let currentName = browserDataAlias(source);
  for (const [n, item] of value.pipeline.entries()) {
    if (!record(item) || !operation(item.transform)) {
      const name = record(item) && typeof item.transform === 'string' && /^[a-z][a-z0-9_.-]{0,63}$/iu.test(item.transform)
        ? item.transform : undefined;
      if (name === undefined) return fail(`data: operation ${n + 1} needs an available transform name; use {"do":"data","describe":[]} for names`);
      const distinct = name === 'deduplicate' || name === 'dedupe'
        ? ' Use "unique" with field or keys to deduplicate an array, or "table.deduplicate" for a retained table.'
        : '';
      return fail(`data: operation ${n + 1} uses unsupported transform "${name}".${distinct} Use data.describe for the argument schema.`);
    }
    if (item.id !== undefined && (!isBrowserDataName(item.id) || named.has(item.id))) return fail(`data: operation ${n + 1} has an invalid or duplicate id`);
    if (typeof item.id === 'string') named.add(item.id);
    if (item.transform === 'date_range' && (n !== 0 || !browserDateRange(item))) {
      return fail('data: date_range must be first. Give field, format, ISO from/to days, include_from and include_to for a nonempty interval. Set century only for two-digit years. Use the step source, without an array override.');
    }
    if (item.apply === 'date_range') return fail('data: date_range checks the whole source as the first operation');
    if (item.apply !== undefined && !operation(item.apply)) return fail(`data: operation ${n + 1} apply must name an available pure transform`);
    // At the first JSON assembly, the declared source identifies the input for a nested latest operand.
    const latestUsesInput = item.transform === 'json_stringify' && n === 0 && typeof source === 'string';
    const normalized = Object.fromEntries(Object.entries(item).map(([key, operand]) =>
      [key, normalizeWrappedDataAliases(operand, latestUsesInput && key === 'input')]));
    const keys = Object.keys(item);
    const arrayConcatAlias = item.transform === 'concat' && (Object.hasOwn(item, 'array') || Object.hasOwn(item, 'other'))
      && keys.every(key => ['transform', 'id', 'array', 'input', 'other', 'dedupe_by'].includes(key));
    if ((item.transform === 'filter' || item.transform === 'table.rows' || item.transform === 'array.concat'
      || item.transform === 'currency_convert' || arrayConcatAlias)
      && Object.hasOwn(normalized, 'input')) {
      if (Object.hasOwn(normalized, 'array')) return fail('data: operation ' + (n + 1) + ': ' + item.transform + ' chooses array or input');
      normalized.array = normalized.input;
      delete normalized.input;
    }
    // An array operand can select a retained result. Strings in row values
    // and expressions remain literal text even if they match a reference.
    if (typeof normalized.array === 'string' && BROWSER_DATA_REF.test(normalized.array)) {
      normalized.array = { data_ref: normalized.array };
    }
    if (item.transform === 'enrich_by') {
      const operand = Array.isArray(normalized.with) && normalized.with.length === 1 ? normalized.with[0] : normalized.with;
      const selected = authoredDataSelection(operand);
      if (selected) normalized.with = selected;
      else if (record(normalized.with) && Object.hasOwn(normalized.with, 'where')
        && (Object.hasOwn(normalized.with, 'source') || Object.hasOwn(normalized.with, 'data_ref'))) {
        return fail('data: operation ' + (n + 1) + ': enrich_by.with needs an exact data source and literal equality predicates');
      }
    }
    if (item.transform === 'currency_convert' && Array.isArray(normalized.rates)) {
      const rates: unknown[] = [];
      let hasSelection = false;
      for (const operand of normalized.rates) {
        // A literal rate row can use these same column names.
        if (!record(operand) || Object.keys(operand).length !== 2 || !Array.isArray(operand.where)
          || !(Object.hasOwn(operand, 'source') || Object.hasOwn(operand, 'data_ref'))) {
          rates.push(operand);
          continue;
        }
        const selection = browserRateSelection(Object.hasOwn(operand, 'data_ref')
          ? { source: normalizeWrappedDataAliases({ data_ref: operand.data_ref }, false), where: operand.where }
          : operand);
        if (!selection) return fail(`data: operation ${n + 1}: currency_convert.rates needs an exact data source and a nonempty where list of literal field/operator:"equal"/value conditions`);
        rates.push(selection);
        hasSelection = true;
      }
      if (hasSelection && rates.some(operand => !browserRateSelection(operand)
        && !(typeof operand === 'string' && BROWSER_DATA_PIPELINE_REFERENCE.test(operand))
        && !(record(operand) && Object.keys(operand).length === 1 && typeof operand.data_ref === 'string'
          && BROWSER_DATA_REF.test(operand.data_ref)))) return fail(`data: operation ${n + 1}: currency_convert.rates uses table references with a filtered source`);
      normalized.rates = rates;
    }
    const inputName = normalized.array === undefined ? currentName : browserDataAlias(normalized.array);
    if (isBrowserRankTransform(item.transform) && Object.hasOwn(normalized, 'conditions')) {
      const { conditions, mode, array } = normalized;
      if (normalized.value_type !== 'number' || !Array.isArray(conditions) || conditions.length < 1 || conditions.length > 40)
        return fail(`data: operation ${n + 1}: ranking needs value_type:"number" and 1-40 filter conditions`);
      // Lower the scope to the existing filter so comparison semantics,
      // operand binding, and recipe capture stay identical to an explicit pipeline.
      const filter: BrowserDataOperation = { transform: 'filter', conditions,
        ...(array === undefined ? {} : { array }), ...(mode === undefined ? {} : { mode }) };
      const error = normalizeBrowserFilter(filter, inputName);
      if (error) return fail(`data: operation ${n + 1}: ${error}`);
      pipeline.push(filter);
      delete normalized.conditions;
      delete normalized.mode;
      delete normalized.array;
    }
    if (item.transform === 'filter') {
      const error = normalizeBrowserFilter(normalized, inputName);
      if (error) return fail('data: operation ' + (n + 1) + ': ' + error);
    }
    if (item.transform === 'map' || item.transform === 'project') {
      if (item.transform === 'project' && Object.hasOwn(normalized, 'expression')) {
        normalized.expression = normalizeProjectInputPaths(normalized.expression);
      }
      const assemblyError = item.transform === 'project' ? normalizeProjectAssembly(normalized, source) : undefined;
      const lookupParameters = item.transform === 'project' ? ['object', 'expression'] as const : ['expression'] as const;
      const error = assemblyError ?? browserDataExpressionError(normalized.expression) ?? normalizeBrowserDataSources(normalized, lookupParameters);
      if (error) return fail('data: operation ' + (n + 1) + ': ' + error);
    }
    if (item.transform === 'json_stringify' && (Object.hasOwn(normalized, 'input') || Object.hasOwn(normalized, 'lookup_sources'))) {
      const error = normalizeBrowserDataSources(normalized, ['input']);
      if (error) return fail('data: operation ' + (n + 1) + ': ' + error);
    }
    // Keyed joins have a second dataset and declared keys. The string
    // join transform has neither of these parameters.
    const keyed = item.transform === 'join' && Object.hasOwn(item, 'other')
      && (Object.hasOwn(item, 'on') || Object.hasOwn(item, 'left_keys') && Object.hasOwn(item, 'right_keys'));
    let transform = keyed ? 'table.join' : item.transform;
    if (arrayConcatAlias) {
      transform = 'array.concat';
      if (!Object.hasOwn(item, 'other')) {
        normalized.other = normalized.array;
        delete normalized.array;
      }
    } else if (item.transform === 'merge' && Object.hasOwn(item, 'other') && Object.hasOwn(item, 'dedupe_by')
      && keys.every(key => ['transform', 'id', 'other', 'dedupe_by'].includes(key))) {
      transform = 'array.concat';
    }
    // Normalize only dataset operands. Cell values and text transforms can
    // legitimately contain a string that looks like a retained reference.
    const right = transform === 'enrich_by' ? 'with'
      : transform === 'array.concat' || transform === 'table.concat' || transform === 'table.join' || transform === 'table.diff' ? 'other' : undefined;
    if (right !== undefined && typeof normalized[right] === 'string' && BROWSER_DATA_REF.test(normalized[right])) {
      normalized[right] = { data_ref: normalized[right] };
    }
    pipeline.push({ ...normalized, transform, ...(typeof item.id === 'string' ? { id: item.id } : {}) });
    currentName = typeof item.id === 'string' ? item.id : transform === 'filter' ? inputName : undefined;
  }
  if (pipeline.length > BROWSER_DATA_MAX_OPERATIONS || pipeline.length > value.pipeline.length
    && JSON.stringify({ ...value, pipeline }).length > BROWSER_DATA_MAX_PLAN_CHARS) {
    return fail('data: ranking conditions add a filter transform and the expanded plan exceeds its limit. Split the pipeline into named data steps.');
  }
  // Repeating the step's own binding asks for the final value it already emits.
  // A declared operation with that name takes precedence and keeps its return shape.
  const returned = returnsBinding && !named.has(value.as!) ? undefined : value.return;
  if (returned !== undefined && (!Array.isArray(returned) || !returned.length || returned.length > 10
    || !returned.every(name => typeof name === 'string' && named.has(name)))) return fail('data: return selects named operation IDs, not columns. Omit return for the final result; use select:["title","price"] for columns, or add id to operations and return those IDs');
  if (value.select !== undefined && (value.return !== undefined || !Array.isArray(value.select) || !value.select.length || value.select.length > 32
    || new Set(value.select).size !== value.select.length || !value.select.every(field => typeof field === 'string' && field.length > 0 && field.length <= 160
      && !['__proto__', 'constructor', 'prototype'].includes(field)))) return fail('data: select names 1-32 unique final-result columns; it cannot be combined with return');
  if (value.retain !== undefined && (!Array.isArray(value.retain) || !value.retain.length
    || value.retain.length > BROWSER_DATA_MAX_OPERATIONS || new Set(value.retain).size !== value.retain.length
    || !value.retain.every(name => typeof name === 'string' && named.has(name)))) return fail('data: retain needs unique IDs defined in this pipeline');
  return { ok: true, step: { do: 'data', pipeline,
    ...(typeof source === 'string' ? { source } : {}),
    ...(typeof value.as === 'string' ? { as: value.as } : {}),
    ...(Array.isArray(value.retain) ? { retain: value.retain as string[] } : {}),
    ...(Array.isArray(returned) ? { return: returned as string[] } : {}),
    ...(Array.isArray(value.select) ? { select: value.select as string[] } : {}) } };
};
