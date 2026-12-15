import { browserItemReferences, browserRowLookupMatches, browserRowOperands, parseBrowserJsonLookup, parseBrowserRowExpression, parseBrowserRowLookup,
  type BrowserJsonLookup,
  type BrowserItemReference,
  type BrowserRowValueExpression,
  type BrowserPositionalColumns,
  type BrowserRowBranch, type BrowserRowFallback, type BrowserRowLookup, type BrowserRowOperand, type BrowserRowPredicate, type BrowserRowScalar } from '@recued/contracts';
import { browserDataError } from './browser-data-store.js';
import { browserClockSeconds, browserColumnPosition } from './browser-data-fields.js';
import { parseBrowserNumber } from './browser-data-numeric.js';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const lookup = (value: unknown, path: string[]): unknown => path.reduce<unknown>((current, key) =>
  current !== null && typeof current === 'object' && Object.hasOwn(current, key)
    ? (current as Record<string, unknown>)[key] : undefined, value);

type LookupReader = (item: unknown, query: BrowserRowLookup) => unknown;
type ItemReader = (item: unknown, readLookup: LookupReader) => unknown;
type OperandReader = (operand: BrowserRowOperand) => unknown;

const numeric = (value: unknown): number => {
  const number = parseBrowserNumber(value, { style: 'number' });
  if (number === undefined) throw browserDataError('row arithmetic needs finite numeric values in their observed format');
  return number;
};

const checkedScalar = (value: unknown, operand: BrowserRowOperand, message: string): BrowserRowScalar => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value)) {
    if (operand.asNumber) return numeric(value);
    return operand.asText ? String(value) : value;
  }
  const error = browserDataError(message + ('path' in operand ? ' at ' + JSON.stringify(operand.path) : ''));
  if (value === undefined && 'path' in operand && operand.path.length === 1) {
    throw Object.assign(error, { browser_data_missing_field: operand.path[0] });
  }
  throw error;
};

const scalar = (operand: BrowserRowOperand, read: OperandReader): BrowserRowScalar =>
  checkedScalar(read(operand), operand, 'conditional comparison needs an existing scalar');

const cellIndex = /^(?:0|[1-9]\d*)$/u;
const tableColumnForIndex = (path: string[], reference: string, tableColumns: readonly string[] | undefined) => {
  const first = path[0];
  if (!tableColumns || !first || !cellIndex.test(first)
    || !(reference.startsWith('item[' + first + ']') || reference.startsWith('item.' + first))) return;
  const column = tableColumns[Number(first)];
  if (column && column.length <= 160 && !['__proto__', 'constructor', 'prototype'].includes(column)) return column;
};

const projectedValue = (row: unknown, path: string[], columns: BrowserPositionalColumns | undefined, tableColumn?: string): unknown => {
  const first = path[0];
  if (Array.isArray(row) && columns && first && !cellIndex.test(first)) {
    const position = browserColumnPosition(columns, first);
    if (position !== -1) return lookup(row, [String(position), ...path.slice(1)]);
  }
  if (tableColumn !== undefined && first && object(row) && !Object.hasOwn(row, first)) {
    return lookup(row, [tableColumn, ...path.slice(1)]);
  }
  return lookup(row, path);
};

/** A direct row projection retains the field identity at each known position. */
export const browserMapPositionColumns = (expression: unknown, input: unknown,
  columns: BrowserPositionalColumns | undefined, tableColumns?: readonly string[]): BrowserPositionalColumns | undefined => {
  if (!Array.isArray(expression) || !expression.length || expression.length > 128 || !Array.isArray(input)) return;
  const named = input.length > 0 && input.every(object);
  if (!columns && !named) return;
  const positions = expression.map(member => {
    if (typeof member !== 'string') return null;
    const text = member.trim();
    const refs = browserItemReferences(text);
    const ref = refs?.[0], field = ref?.path[0];
    if (refs?.length !== 1 || ref?.end !== text.length || ref.start !== 0 || ref.path.length !== 1 || field === undefined) return null;
    if (columns) return columns[cellIndex.test(field) ? Number(field) : browserColumnPosition(columns, field)] ?? null;
    if (!named) return null;
    if (input.every(row => Object.hasOwn(row, field))) return field;
    return tableColumnForIndex(ref.path, text.slice(ref.start + 2, ref.end - 2).trimStart(), tableColumns) ?? null;
  });
  if (positions.some(position => position !== null)) return positions;
};

/** A direct projection of every column keeps the recorded order under its
 * new field names. Derived cells or partial projections need an explicit order. */
export const browserMappedTableColumns = (expression: Record<string, unknown>, input: unknown,
  positions: BrowserPositionalColumns | undefined, tableColumns: readonly string[] | undefined): string[] | undefined => {
  const order = tableColumns ?? positions;
  const fields = Object.keys(expression);
  if (!order || order.length !== fields.length || order.includes(null) || new Set(order).size !== order.length) return;
  const projected = browserMapPositionColumns(Object.values(expression), input, positions, tableColumns);
  if (!projected) return;
  const names = new Map(projected.map((column, index) => [column, fields[index]!]));
  const output = order.map(column => names.get(column));
  if (output.every((column): column is string => column !== undefined)) return output;
};

const encodeKey = (key: BrowserRowScalar[]): string => JSON.stringify(key);
type KeyedLookup = Exclude<BrowserRowLookup, { index: number }>;
const lookupKeys = (query: KeyedLookup) => 'keys' in query ? query.keys : [query.key];

const indexLookup = (rows: unknown, keys: ReturnType<typeof lookupKeys>, columns: BrowserPositionalColumns | undefined, assertActive: () => void) => {
  if (!Array.isArray(rows)) throw browserDataError('lookup needs an array of rows');
  const index = new Map<string, unknown>();
  const positions = keys.map(key => typeof key === 'number' ? key : browserColumnPosition(columns, key));
  for (const row of rows) {
    assertActive();
    const value = encodeKey(keys.map((key, i) => {
      const position = positions[i]!;
      const cell = Array.isArray(row) ? position === -1 ? undefined : row[position]
        : typeof key === 'string' && object(row) && Object.hasOwn(row, key) ? row[key] : undefined;
      if (cell == null) {
        if (Array.isArray(row) && position === -1) {
          throw browserDataError('lookup key ' + JSON.stringify(key) + ' has no proven position in these rows. Use the named source rows or retain the exact column projection.');
        }
        if (typeof key === 'number' && !Array.isArray(row)) throw browserDataError('lookup position ' + key + ' requires array rows');
        throw browserDataError('lookup needs a key on every source row at ' + JSON.stringify(key));
      }
      return checkedScalar(cell, { path: [String(key)] }, 'lookup needs a scalar key');
    }));
    if (index.has(value)) throw browserDataError('lookup found duplicate source keys at ' + JSON.stringify(keys.length === 1 ? keys[0] : keys));
    index.set(value, row);
  }
  return index;
};

export const browserJsonLookupValue = (query: BrowserJsonLookup, rows: unknown, columns: BrowserPositionalColumns | undefined,
  assertActive: () => void): unknown => {
  if (!Array.isArray(rows)) throw browserDataError('JSON lookup needs an array of rows');
  const row = 'index' in query ? rows[query.index] : indexLookup(rows, [query.key], columns, assertActive).get(encodeKey([query.equals]));
  if (row === undefined) throw browserDataError('JSON lookup found no row at that index or key');
  if (!query.path.length) return row;
  const value = projectedValue(row, query.path, columns);
  if (value === undefined) throw browserDataError('JSON lookup row lacks the requested field');
  return value;
};

/** Interpret explicit root row indexes in a single projection as strict
 * lookups on its active input. Only whole, authored paths become lookups. */
export function browserIndexedProjectionBindings(expression: unknown): unknown {
  const paths = new Set<string>();
  let valid = true;
  const translate = (value: unknown): unknown => {
    if (typeof value === 'string' && (value.includes('{{') || value.includes('}}'))) {
      const reference = value.replace(/^(\s*\{\{\s*)item(?=\[(?:0|[1-9]\d*)\])/u, '$1@0');
      if (reference === value || !parseBrowserJsonLookup(reference)) valid = false;
      else paths.add(reference);
      return reference;
    }
    if (Array.isArray(value)) return value.map(translate);
    if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, translate(child)]));
    return value;
  };
  const bindings = translate(expression);
  return valid && paths.size > 0 && paths.size <= 64 ? bindings : undefined;
}

const fallback = (expression: BrowserRowFallback, read: OperandReader): BrowserRowScalar => {
  const message = 'row fallback needs a scalar';
  for (const choice of expression.choices) {
    const raw = read(choice);
    if (raw === undefined) continue;
    const value = checkedScalar(raw, choice, message);
    if (expression.kind === 'nullish' ? value !== null : Boolean(value)) return value;
  }
  return checkedScalar(read(expression.otherwise), expression.otherwise, message);
};

const matches = (test: BrowserRowPredicate, read: OperandReader): boolean => {
  if ('predicates' in test) return test.kind === 'all'
    ? test.predicates.every(predicate => matches(predicate, read))
    : test.predicates.some(predicate => matches(predicate, read));
  if (test.kind === 'truthy') return Boolean(evaluateValue(test.operand, read));
  const left = evaluateValue(test.left, read), right = evaluateValue(test.right, read);
  if (test.kind === 'equal') return left === right;
  if (test.kind === 'different') return left !== right;
  const leftClock = browserClockSeconds(left), rightClock = browserClockSeconds(right);
  const [a, b] = leftClock !== undefined && rightClock !== undefined ? [leftClock, rightClock] : [numeric(left), numeric(right)];
  switch (test.kind) {
    case 'less': return a < b;
    case 'less_or_equal': return a <= b;
    case 'greater': return a > b;
    case 'greater_or_equal': return a >= b;
  }
};

function evaluateValue(value: BrowserRowValueExpression, read: OperandReader): BrowserRowScalar {
  if ('round' in value) return numeric(Math.round(numeric(evaluateValue(value.round, read))));
  if (!('operator' in value)) return scalar(value, read);
  const left = numeric(evaluateValue(value.left, read)), right = numeric(evaluateValue(value.right, read));
  switch (value.operator) {
    case '+': return numeric(left + right);
    case '-': return numeric(left - right);
    case '*': return numeric(left * right);
    case '/': return numeric(left / right);
    case '%': return numeric(left % right);
  }
}

function evaluateBranch(branch: BrowserRowBranch, read: OperandReader): BrowserRowScalar {
  if ('test' in branch) return evaluateBranch(matches(branch.test, read) ? branch.then : branch.else, read);
  if ('choices' in branch) return fallback(branch, read);
  return evaluateValue(branch, read);
}

const lookupIndexKey = (query: KeyedLookup) => JSON.stringify([Number(query.source.slice(1)), lookupKeys(query)]);

/** Adapt exact keys and parsed row expressions to the pure expression engine.
 * Aliases are host-owned, non-enumerable and collision-free. */
export const prepareBrowserItemExpression = (expression: unknown, inputColumns?: BrowserPositionalColumns,
  tableColumns?: readonly string[]): ((input: unknown,
  assertActive: () => void, lookupSources?: unknown, sourceColumns?: readonly (BrowserPositionalColumns | undefined)[]) => {
  expression: unknown; input: unknown;
}) | undefined => {
  const readers = new Map<string, ItemReader>();
  const lookupSourcesByKey = new Map<string, KeyedLookup>();
  const authoredKeys = new Set<string>();
  const namedPositions = new Map<string, number>();
  const readOperands = (item: unknown, readLookup: LookupReader, template: string): OperandReader =>
    operand => 'lookup' in operand ? readLookup(item, operand.lookup)
      : 'value' in operand ? operand.value : projectedValue(item, operand.path, inputColumns,
        operand.span && tableColumnForIndex(operand.path, template.slice(operand.span.start, operand.span.end), tableColumns));
  const directAlias = (value: string, ref: BrowserItemReference) => {
    const column = tableColumnForIndex(ref.path, value.slice(ref.start + 2, ref.end - 2).trimStart(), tableColumns);
    if (ref.quoted || column !== undefined) return { key: JSON.stringify([ref.path, column]), column };
  };
  const rememberLookup = (query: BrowserRowLookup) => {
    if (!query.source.startsWith('@')) throw browserDataError('lookup needs a bound input');
    if ('index' in query) return;
    lookupSourcesByKey.set(lookupIndexKey(query), query);
    if (lookupSourcesByKey.size > 64) throw browserDataError('an expression exceeds 64 lookup indexes');
  };
  const inspect = (value: unknown): void => {
    if (typeof value === 'string') {
      const refs = browserItemReferences(value);
      if (refs) {
        for (const ref of refs) {
          const first = ref.path[0];
          if (first) authoredKeys.add(first);
          const alias = directAlias(value, ref);
          if (alias) readers.set(alias.key, item => projectedValue(item, ref.path, inputColumns, alias.column));
          else if (inputColumns && first && !cellIndex.test(first) && !namedPositions.has(first)) {
            const position = browserColumnPosition(inputColumns, first);
            if (position !== -1) namedPositions.set(first, position);
          }
        }
      } else {
        const query = parseBrowserRowLookup(value);
        if (query) {
          rememberLookup(query);
          readers.set(value, (item, readLookup) => {
            const found = readLookup(item, query);
            return query.fallback && (query.fallback.kind === 'nullish' ? found === null : !found)
              ? query.fallback.value : found;
          });
        } else {
          const row = parseBrowserRowExpression(value, tableColumns !== undefined);
          if (!row) throw browserDataError('invalid browser row expression');
          for (const operand of browserRowOperands(row)) if ('lookup' in operand) rememberLookup(operand.lookup);
          readers.set(value, (item, readLookup) => evaluateBranch(row, readOperands(item, readLookup, value)));
        }
      }
    } else if (Array.isArray(value)) value.forEach(inspect);
    else if (object(value)) Object.values(value).forEach(inspect);
    if (readers.size > 64) throw browserDataError('an expression exceeds 64 exact column references or row expressions');
  };
  inspect(expression);
  if (!readers.size && !namedPositions.size) return undefined;
  return (input, assertActive, lookupSources, sourceColumns) => {
    const sources = Array.isArray(lookupSources) ? lookupSources : [];
    const indexes = new Map<string, ReturnType<typeof indexLookup>>();
    for (const [name, query] of lookupSourcesByKey) {
      const source = Number(query.source.slice(1));
      indexes.set(name, indexLookup(sources[source], lookupKeys(query), sourceColumns?.[source], assertActive));
    }
    const readLookup: LookupReader = (item, query) => {
      const source = Number(query.source.slice(1));
      if ('index' in query) {
        assertActive();
        const rows = sources[source];
        if (!Array.isArray(rows)) throw browserDataError('indexed lookup needs an array of rows');
        return projectedValue(rows[query.index], query.path, sourceColumns?.[source]) ?? null;
      }
      const key: BrowserRowScalar[] = [];
      for (const { path } of browserRowLookupMatches(query)) {
        const part = projectedValue(item, path, inputColumns);
        if (part == null) return query.path.length ? null : false;
        key.push(checkedScalar(part, { path }, 'lookup needs a scalar key'));
      }
      const append = 'key' in query && query.append;
      const matchKey = append
        ? [append.reduce((text, part, i) => text + part.separator + String(key[i + 1]), String(key[0]))]
        : key;
      const indexed = indexes.get(lookupIndexKey(query))!;
      const row = indexed.get(encodeKey(matchKey));
      return query.path.length ? projectedValue(row, query.path, sourceColumns?.[source]) ?? null
        : row !== undefined;
    };
    const items = Array.isArray(input) ? input : [input];
    const keys = new Set([...authoredKeys, ...items.flatMap(item => object(item) ? Object.keys(item) : [])]);
    let prefix = '__recued_column_';
    while ([...readers.keys()].some((_, index) => keys.has(prefix + index))) prefix += '_';
    const aliases = new Map([...readers].map(([key, read], index) => [key, { name: prefix + index, read }]));
    const rewrite = (value: unknown): unknown => {
      if (typeof value === 'string') {
        const refs = browserItemReferences(value);
        if (!refs) return '{{item.' + aliases.get(value)!.name + '}}';
        let end = 0, text = '';
        for (const ref of refs) {
          const position = ref.path.length ? namedPositions.get(ref.path[0]!) : undefined;
          const alias = directAlias(value, ref);
          const replacement = alias ? '{{item.' + aliases.get(alias.key)!.name + '}}'
            : position === undefined ? value.slice(ref.start, ref.end)
              : '{{item.' + [position, ...ref.path.slice(1)].join('.') + '}}';
          text += value.slice(end, ref.start) + replacement;
          end = ref.end;
        }
        return text + value.slice(end);
      }
      if (Array.isArray(value)) return value.map(rewrite);
      if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rewrite(child)]));
      return value;
    };
    const wrap = (item: unknown) => {
      assertActive();
      if (item === null || typeof item !== 'object') throw browserDataError('exact keys and row expressions require object or array items');
      const wrapped = Array.isArray(item) ? [...item] : { ...(item as Record<string, unknown>) };
      for (const { name, read } of aliases.values()) Object.defineProperty(wrapped, name, { get: () => read(item, readLookup), enumerable: false });
      return wrapped;
    };
    return { expression: rewrite(expression), input: readers.size ? Array.isArray(input) ? items.map(wrap) : wrap(input) : input };
  };
};
