import { evaluateOp, getField } from '@recued/transforms';
import { browserDataSelection, browserFilterValueSelection, browserItemReferences, browserRateSelection, browserRowLookupMatches, browserRowOperands, isBrowserCalendarDate, parseBrowserRowExpression, parseBrowserRowLookup,
  type BrowserNumberFormat, type BrowserPositionalColumns, type ConditionOp } from '@recued/contracts';

import { browserDataError } from './browser-data-store.js';
import { inspectBrowserNumberFormats, parseBrowserNumber } from './browser-number-format.js';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const forbidden = new Set(['__proto__', 'constructor', 'prototype']);

export const browserColumnPosition = (columns: BrowserPositionalColumns | undefined, key: string): number => {
  if (!columns) return -1;
  const position = columns.indexOf(key);
  if (position !== -1 && columns.lastIndexOf(key) !== position) {
    throw browserDataError('column ' + JSON.stringify(key) + ' identifies more than one position in the projected rows');
  }
  return position;
};

const positionalField = (columns: BrowserPositionalColumns | undefined, field: string): string => {
  if (!columns || /^(?:0|[1-9]\d*)$/u.test(field) || forbidden.has(field)) return field;
  const position = browserColumnPosition(columns, field);
  return position === -1 ? field : String(position);
};

/** The explicit names in a saved data computation, including literal item paths. */
export const browserDataNamedFields = (step: Record<string, unknown>): ReadonlySet<string> => {
  const fields = new Set<string>();
  const add = (field: unknown): void => {
    if (typeof field === 'string') fields.add(field);
  };
  const expression = (value: unknown): void => {
    if (typeof value === 'string') {
      const lookup = parseBrowserRowLookup(value);
      if (lookup) { for (const match of browserRowLookupMatches(lookup)) add(match.path[0]); return; }
      const row = parseBrowserRowExpression(value);
      if (!row) {
        for (const ref of browserItemReferences(value) ?? []) add(ref.path[0]);
      } else {
        for (const operand of browserRowOperands(row)) {
          if ('path' in operand) add(operand.path[0]);
          else if ('lookup' in operand) for (const match of browserRowLookupMatches(operand.lookup)) add(match.path[0]);
        }
      }
    } else if (Array.isArray(value)) value.forEach(expression);
    else if (object(value)) Object.values(value).forEach(expression);
  };
  const nameKeys = new Set(['field', 'column', 'columns', 'key', 'keys', 'left_key', 'right_key', 'compare_columns', 'other_field', 'dedupe_by']);
  const visit = (value: unknown, key: string): void => {
    if (key === 'expression') expression(value);
    else if (Array.isArray(value)) value.forEach(child => visit(child, key));
    else if (object(value)) {
      for (const [name, child] of Object.entries(value)) {
        if (!['array', 'object', 'input', 'other', 'left', 'right', 'value', 'values'].includes(name)) visit(child, name);
      }
    } else if (nameKeys.has(key)) add(value);
  };
  if (Array.isArray(step.select)) step.select.forEach(add);
  visit(step.pipeline, 'pipeline');
  return fields;
};

/** Browser columns use exact own keys before the recipe engine's nested paths.
 * This does not change global recipe transform semantics. */
export const browserDataField = (row: unknown, field: string): unknown => !forbidden.has(field) && object(row) && Object.hasOwn(row, field)
  ? row[field] : getField(row, field);

/** Bind named columns to the corresponding cells on each side of an enrichment. */
export function bindBrowserEnrichmentFields(params: Record<string, unknown>,
  layout: { left?: BrowserPositionalColumns; right?: BrowserPositionalColumns; rightColumns?: readonly string[];
    complete: boolean }): Record<string, unknown> {
  const { key, fields, with: right } = params;
  if (!object(fields) || !Array.isArray(right)) return params;
  const columns = layout.right ?? layout.rightColumns;
  const canResolveQualifier = layout.complete && params.match === 'unique' && columns && right.length > 0;
  const leftKey = typeof key === 'string' ? positionalField(layout.left, key) : key;
  const withKey = params.with_key ?? key;
  const rightKey = typeof withKey === 'string' ? positionalField(layout.right, withKey) : withKey;
  let changed = leftKey !== key || rightKey !== (params.with_key ?? leftKey);
  const mapped = Object.entries(fields).map(([output, field]) => {
    if (typeof field !== 'string') return [output, field];
    let name = field;
    const column = canResolveQualifier ? /^right_\[(.+)\]$/u.exec(field)?.[1] : undefined;
    if (column && !forbidden.has(column) && columns?.includes(column) && !columns.includes(field)) {
      const present = layout.right || right.every(row => object(row) && Object.hasOwn(row, column));
      if (present && right.every(row => browserDataField(row, field) === undefined)) name = column;
    }
    const bound = positionalField(layout.right, name);
    changed ||= bound !== field;
    return [output, bound];
  });
  return changed ? { ...params, key: leftKey, with_key: rightKey, fields: Object.fromEntries(mapped) } : params;
}


/** Propose the reverse only when every authored key names a right column and
 * none of the authored values resolve on either its named or positional rows. */
export function reverseBrowserEnrichmentFields(fields: unknown, rows: unknown[], columns?: BrowserPositionalColumns):
  Record<string, string> | undefined {
  if (!object(fields) || !rows.length) return;
  const entries = Object.entries(fields);
  if (!entries.length || entries.length > 12) return;
  const safe = (field: unknown): field is string =>
    typeof field === 'string' && field.length > 0 && field.length <= 160 && !forbidden.has(field);
  const flipped = new Map<string, string>();
  for (const [name, source] of entries) {
    if (!safe(name) || !safe(source) || flipped.has(source)) return;
    if (columns && [name, source].some(field => columns.indexOf(field) !== columns.lastIndexOf(field))) return;
    const observed = positionalField(columns, name), missing = positionalField(columns, source);
    if (!rows.every(row => browserDataField(row, observed) !== undefined && browserDataField(row, missing) === undefined)) return;
    flipped.set(source, name);
  }
  return Object.fromEntries(flipped);
}

/** Enrichment returns named rows. Copy every left cell and only the declared
 * additions, including when an output name replaces a left column. */
export function namePositionalEnrichment(left: unknown, enriched: unknown, positions: BrowserPositionalColumns,
  fields: unknown, assertActive: () => void): { columns: string[]; rows: Record<string, unknown>[] } {
  if (!positions.every((name): name is string => typeof name === 'string' && !forbidden.has(name))
    || new Set(positions).size !== positions.length) {
    throw browserDataError('enrich_by needs distinct named columns on positional left rows');
  }
  if (!Array.isArray(left) || !Array.isArray(enriched) || left.length !== enriched.length || !object(fields))
    throw browserDataError('enrich_by could not preserve the positional left rows');
  const additions = Object.keys(fields).filter(name => !forbidden.has(name));
  const rows = left.map((cells, index) => {
    assertActive();
    const row: unknown = enriched[index];
    if (!Array.isArray(cells) || cells.length !== positions.length || !object(row))
      throw browserDataError('enrich_by needs rows matching the retained column order');
    return Object.fromEntries([
      ...positions.map((name, i) => [name, cells[i]]),
      ...additions.map(name => [name, row[name]]),
    ]);
  });
  return { rows, columns: [...new Set([...positions, ...additions])] };
}

const filterConditions = (params: Record<string, unknown>): unknown[] =>
  Array.isArray(params.conditions) ? params.conditions : [params];

const peerFilter = (params: Record<string, unknown>): boolean =>
  filterConditions(params).some(condition => object(condition) && Object.hasOwn(condition, 'other_field'));

/** Select a scalar from one exact, named row before filtering another dataset. */
export function browserFilterSelectedValue(rows: unknown, selection: Pick<
  NonNullable<ReturnType<typeof browserFilterValueSelection>>, 'where' | 'field'>,
  columns: BrowserPositionalColumns | undefined, assertActive: () => void): string | number | boolean | null {
  if (!Array.isArray(rows)) throw browserDataError('filter value_from needs a complete row array');
  const read = (field: string) => {
    if (columns) {
      const position = browserColumnPosition(columns, field);
      return (row: unknown): unknown => position >= 0 && Array.isArray(row) && row.length === columns.length
        ? row[position] : undefined;
    }
    return (row: unknown): unknown => object(row) && Object.hasOwn(row, field) ? row[field] : undefined;
  };
  const criteria = selection.where.map(({ field, value }) => ({ read: read(field), value }));
  const matches = rows.filter(row => {
    assertActive();
    return criteria.every(test => test.read(row) === test.value);
  });
  if (matches.length !== 1) throw browserDataError('filter value_from must match exactly one captured row');
  const value = read(selection.field)(matches[0]);
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))) return value;
  throw browserDataError('filter value_from needs an observed scalar in the selected row');
}

/** These parameters contain literal column names. Bind and resolve all their
 * operands without treating a label as a scoped data reference. */
export const mapBrowserDataOperands = (transform: string, params: Record<string, unknown>,
  map: (value: unknown) => unknown): Record<string, unknown> => {
  if (transform === 'table.rows') return Object.hasOwn(params, 'array') ? { ...params, array: map(params.array) } : params;
  if (transform === 'array.concat') return Object.fromEntries(Object.entries(params)
    .map(([key, value]) => [key, key === 'dedupe_by' ? value : map(value)]));
  if (transform === 'enrich_by') {
    const selected = browserDataSelection(params.with);
    if (selected) return Object.fromEntries(Object.entries(params).map(([key, value]) =>
      [key, key === 'with' ? { ...selected, source: map(selected.source) } : map(value)]));
  }
  if (transform === 'currency_convert') {
    const mapped = { ...params };
    if (Object.hasOwn(params, 'array')) mapped.array = map(params.array);
    if (Array.isArray(params.rates)) mapped.rates = params.rates.map(operand => {
      const selected = browserRateSelection(operand);
      return selected ? { ...selected, source: map(selected.source) } : map(operand);
    });
    else if (Object.hasOwn(params, 'rates')) mapped.rates = map(params.rates);
    return mapped;
  }
  if (transform !== 'filter' || !filterConditions(params).some(condition => object(condition)
    && (Object.hasOwn(condition, 'other_field') || Object.hasOwn(condition, 'value_from')))) {
    return map(params) as Record<string, unknown>;
  }
  const predicate = (condition: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(
    Object.entries(condition).map(([key, value]) => {
      if (key === 'field' || key === 'other_field') return [key, value];
      if (key === 'conditions' && Array.isArray(value)) return [key, value.map(child => object(child) ? predicate(child) : map(child))];
      const selected = key === 'value_from' && browserFilterValueSelection(value);
      return [key, selected ? { ...selected, source: map(selected.source) } : map(value)];
    }));
  return predicate(params);
};

const orderedOperations = new Set<ConditionOp>(['less', 'less_or_equal', 'greater', 'greater_or_equal']);
export const isBrowserOrderedComparison = (operator: unknown): boolean => orderedOperations.has(operator as ConditionOp);

export const browserClockSeconds = (value: unknown): number | undefined => {
  if (typeof value !== 'string') return;
  const parts = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/u.exec(value.trim());
  if (parts) return Number(parts[1]) * 3_600 + Number(parts[2]) * 60 + Number(parts[3] ?? 0);
};

type BrowserFilterCondition = { field: string; operator: ConditionOp; other_field?: string; value?: unknown; format?: BrowserNumberFormat };

const missingFilterValue = (value: unknown): boolean =>
  value == null || typeof value === 'string' && value.trim() === '';
const plainFilterNumber = (value: unknown): boolean =>
  (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') && Number.isFinite(Number(value));
const displayedFilterNumber = (value: unknown) => typeof value === 'string' && value.length <= 96
  && !plainFilterNumber(value) && /[0-9]/u.test(value) ? inspectBrowserNumberFormats([value]) : undefined;
const calendarDay = (date: string) => Number(date.replaceAll('-', ''));
const compareToCalendarDay = (value: unknown, operator: ConditionOp, date: string) =>
  isBrowserCalendarDate(value) && evaluateOp(calendarDay(value), operator, calendarDay(date));

const browserOrderedFilterMatches = (left: unknown, right: unknown, condition: BrowserFilterCondition): boolean => {
  if (missingFilterValue(left) || missingFilterValue(right)) return false;
  const { field, operator, format } = condition;
  if (format) {
    if (typeof left === 'object' || typeof right === 'object') {
      throw browserDataError('Ordered filter for ' + JSON.stringify(field)
        + ' received an object or array instead of a scalar. Compare a scalar field directly, or use map.apply:"to_number" on the source field and compare the numeric output_field without format.');
    }
    const a = parseBrowserNumber(left, format), b = parseBrowserNumber(right, format);
    if (a === undefined || b === undefined) {
      throw browserDataError('Ordered filter for ' + JSON.stringify(field)
        + ' found a value that does not match its number format. Use the displayed separators and units or first limit the input to available numbers.');
    }
    return evaluateOp(a, operator, b);
  }
  if (condition.other_field === undefined && isBrowserCalendarDate(right)) return compareToCalendarDay(left, operator, right);
  const a = browserClockSeconds(left), b = browserClockSeconds(right);
  if (a !== undefined && b !== undefined) return evaluateOp(a, operator, b);
  const displayedLeft = displayedFilterNumber(left), displayedRight = displayedFilterNumber(right);
  if (displayedLeft && (plainFilterNumber(right) || displayedRight) || displayedRight && plainFilterNumber(left)) {
    const observed = displayedLeft ?? displayedRight;
    const details = observed?.alternate
      ? ' One observed value admits ' + JSON.stringify(observed.format) + ' and ' + JSON.stringify(observed.alternate) + '.'
      : observed ? ' A displayed value fits ' + JSON.stringify(observed.format) + '.' : '';
    throw browserDataError('Ordered filter for ' + JSON.stringify(field)
      + ' encountered formatted numeric text.' + details + ' Set format on this condition with its explicit style, decimal and group. '
      + 'For whole-number text use decimal:"" with the displayed grouping separator. Use a JSON number for the threshold.');
  }
  return evaluateOp(left, operator, right);
};

/** Compare existing row values and return the original rows in input order. */
export const browserFilter = (params: Record<string, unknown>, bound: Record<string, unknown>, assertActive: () => void,
  columns?: BrowserPositionalColumns): unknown[] | undefined => {
  const peer = peerFilter(params);
  const input = peer ? params : bound;
  if (!Array.isArray(input.array)) return;
  const predicates = filterConditions(input) as BrowserFilterCondition[];
  if (!peer && !predicates.some(condition => isBrowserOrderedComparison(condition.operator))) return;
  const authored = filterConditions(params) as BrowserFilterCondition[];
  const conditions = predicates.map((condition, index) => ({ ...condition, field: authored[index]?.field ?? condition.field,
    leftField: peer ? positionalField(columns, condition.field) : condition.field,
    rightField: condition.other_field === undefined ? undefined : positionalField(columns, condition.other_field) }));
  const mode = input.mode === 'any' ? 'some' : 'every';
  const field = peer ? browserDataField : getField;
  return input.array.filter(row => {
    assertActive();
    return conditions[mode](condition => {
      const left = field(row, condition.leftField);
      const right = condition.rightField === undefined ? condition.value : field(row, condition.rightField);
      if (condition.rightField !== undefined && (left === undefined || right === undefined)) {
        const missing = left === undefined ? condition.field : condition.other_field;
        throw Object.assign(browserDataError('filter comparison field ' + JSON.stringify(missing) + ' is absent on an input row'),
          { browser_data_missing_field: missing });
      }
      return isBrowserOrderedComparison(condition.operator) ? browserOrderedFilterMatches(left, right, condition)
        : evaluateOp(left, condition.operator, right);
    });
  });
};

const browserFilterValueMatches = (left: unknown, operator: ConditionOp, right: unknown): boolean => {
  if (orderedOperations.has(operator)) {
    if (isBrowserCalendarDate(right)) return compareToCalendarDay(left, operator, right);
    const a = browserClockSeconds(left), b = browserClockSeconds(right);
    if (a !== undefined && b !== undefined) return evaluateOp(a, operator, b);
  }
  return evaluateOp(left, operator, right);
};

/** Report how overlapping disjunctive bounds affected the observed rows.
 * Measure the intersection with the same values and comparisons as the filter. */
export function browserFilterBoundsEvidence(params: Record<string, unknown>, bound: Record<string, unknown>,
  matchedRows: number, assertActive: () => void): { field: string; input_rows: number; rows_with_both_bounds: number } | undefined {
  const rows = bound.array;
  if (params.mode !== 'any' || !Array.isArray(rows) || !rows.length || matchedRows !== rows.length) return;
  const conditions = filterConditions(params);
  const [first, second] = conditions;
  if (conditions.length !== 2 || !object(first) || !object(second) || peerFilter(params)
    || first.format !== undefined || second.format !== undefined
    || typeof first.field !== 'string' || !first.field || first.field.length > 160 || first.field !== second.field) return;
  const [lower, upper] = first.operator === 'less' || first.operator === 'less_or_equal' ? [second, first] : [first, second];
  if ((lower.operator !== 'greater' && lower.operator !== 'greater_or_equal')
    || (upper.operator !== 'less' && upper.operator !== 'less_or_equal')) return;
  const a = lower.value, b = upper.value;
  if ((typeof a !== 'number' && typeof a !== 'string') || (typeof b !== 'number' && typeof b !== 'string')) return;
  const clocks = browserClockSeconds(a) !== undefined && browserClockSeconds(b) !== undefined;
  const dates = isBrowserCalendarDate(a) && isBrowserCalendarDate(b);
  if (!clocks && !dates && (!Number.isFinite(Number(a)) || !Number.isFinite(Number(b)))) return;
  const inclusive = lower.operator === 'greater_or_equal' || upper.operator === 'less_or_equal';
  if (!browserFilterValueMatches(a, inclusive ? 'less_or_equal' : 'less', b)) return;
  const [actual] = filterConditions(bound);
  if (!object(actual) || typeof actual.field !== 'string') return;
  let rows_with_both_bounds = 0;
  for (const row of rows) {
    assertActive();
    const value = getField(row, actual.field);
    if (browserFilterValueMatches(value, lower.operator, a) && browserFilterValueMatches(value, upper.operator, b)) {
      rows_with_both_bounds++;
    }
  }
  if (rows_with_both_bounds < rows.length) return { field: first.field, input_rows: rows.length, rows_with_both_bounds };
}

const remapFields = (name: string, params: Record<string, unknown>, field: (value: unknown) => unknown): Record<string, unknown> => {
  const fields = (items: unknown) => Array.isArray(items) ? items.map(item => object(item) ? { ...item, field: field(item.field) } : item) : items;
  const key = field(params.field);
  return { ...params,
    ...(params.field !== undefined ? { field: key } : {}),
    ...(params.conditions !== undefined ? { conditions: fields(params.conditions) } : {}),
    ...(params.fields !== undefined ? { fields: fields(params.fields) } : {}),
    ...(object(params.aggregate) ? { aggregate: Object.fromEntries(Object.entries(params.aggregate).map(([name, item]) =>
      [name, object(item) && item.field !== undefined ? { ...item, field: field(item.field) } : item])) } : {}),
    ...(name === 'group_by' && params.group_as === undefined && key !== params.field ? { group_as: params.field } : {}),
  };
};

/** Adapt literal dotted column names for existing collection transforms.
 * Aliases are non-enumerable, collision-free and discarded by the pipeline's
 * output clone. A known positional layout can also bind filter and group fields
 * directly to existing cells without converting the rows to objects. */
export const browserDataFieldParams = (name: string, params: Record<string, unknown>,
  columns?: BrowserPositionalColumns): Record<string, unknown> => {
  if (!Array.isArray(params.array) || name === 'map' && params.expression !== undefined) return params;
  if (columns && (name === 'filter' || name === 'group_by')) {
    return remapFields(name, params, value => typeof value === 'string' ? positionalField(columns, value) : value);
  }
  const rows = params.array;
  const wanted = new Set<string>();
  const inspect = (field: unknown) => {
    if (typeof field === 'string' && field.includes('.') && !forbidden.has(field)
      && rows.some(row => object(row) && Object.hasOwn(row, field))) wanted.add(field);
  };
  inspect(params.field);
  for (const key of ['conditions', 'fields']) if (Array.isArray(params[key])) for (const item of params[key]) if (object(item)) inspect(item.field);
  if (object(params.aggregate)) for (const item of Object.values(params.aggregate)) if (object(item)) inspect(item.field);
  if (!wanted.size) return params;
  const keys = new Set(rows.flatMap(row => object(row) ? Object.keys(row) : []));
  let prefix = '__recued_field_';
  while ([...wanted].some((_, index) => keys.has(prefix + index))) prefix += '_';
  const aliases = new Map([...wanted].map((field, index) => [field, prefix + index]));
  const field = (value: unknown) => typeof value === 'string' ? aliases.get(value) ?? value : value;
  const adapted = { ...params, array: rows.map(row => {
    if (!object(row)) return row;
    const copy = { ...row };
    for (const [column, alias] of aliases) Object.defineProperty(copy, alias, { value: Object.hasOwn(row, column) ? row[column] : undefined, enumerable: false });
    return copy;
  }) };
  return remapFields(name, adapted, field);
};
