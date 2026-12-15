import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { BROWSER_DATA_LATEST_REF, BROWSER_DATA_REF, BRIDGE_TEXT_MAX_CHARS, browserDataOutputName, browserDataReferenceName, isBrowserJsonColumnOrder, isBrowserJsonRowGroups, isBrowserJsonRowKey, isBrowserJsonRowsRecovery, parseBrowserActSteps, parseBrowserDataStep, readBrowserFailure,
  type BrowserActStep, type BrowserCompletedData, type BrowserDataOperation, type BrowserDataStep, type BrowserFailureDetails, type BrowserJsonRowsRecovery,
  type BrowserInteractionTargets, type BrowserJsonNamedGroupMismatch, type BrowserJsonNestedRowGroup, type BrowserJsonRowConcatenation,
  type BrowserJsonRowGroup, type BrowserJsonRowIssue, type BrowserJsonRowMismatch, type ChatPriorToolCall } from '@recued/contracts';
import type { BrowserDataAccess, BrowserDataStore, BrowserDataValue } from './bridges/browser-data-store.js';
import type { BrowserTableEvidence } from './browser-table-inputs.js';

const object = (value: unknown): value is Record<string, unknown> => value !== null
  && typeof value === 'object' && !Array.isArray(value);
export const jsonRowColumns = (definition: string): string[] | undefined => {
  if (definition.length > 460 || !definition.includes('|') || /…|\.\.\./u.test(definition)) return;
  const cells = definition.replace(/^\||\|$/gu, '').split('|').map(cell => cell.trim());
  // Only the last pipe-delimited label can be followed by prose. Keep a
  // literal abbreviation such as U.S. or a decimal inside that label.
  cells[cells.length - 1] = cells.at(-1)!.split(/(?<=\p{Ll})\.(?:\s+(?=\p{Lu})|$)/u, 1)[0]!;
  return isBrowserJsonColumnOrder(cells) ? cells : undefined;
};

export const isJsonTextArea = (item: unknown): item is Record<string, unknown> & { ref: string; label: string } =>
  object(item) && item.tag === 'textarea' && item.disabled !== true && item.readonly !== true
  && typeof item.label === 'string' && /\bjson\b/iu.test(item.label) && Array.isArray(item.actions)
  && item.actions.includes('type') && typeof item.ref === 'string' && /^e[1-9]\d{0,8}$/.test(item.ref);

/** Extract explicitly named row arrays without inferring the shape of a row. */
export function declaredJsonRowArrays(description: unknown): string[] | undefined {
  if (typeof description !== 'string' || description.length > 24_000 || /\boptional\b/iu.test(description)) return;
  const declarations = [...description.matchAll(/(?:^|[.!?]\s+)(?:please )?(?:enter|paste|provide|supply|submit|input) (?:a|one) JSON object (?:with|containing) ([^.!?\r\n]{1,220})\.\s+Each (?:is|must be) an array of rows\./gimu)];
  if (declarations.length !== 1) return;
  const names = declarations[0]![1]!.trim().split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu);
  if (names.length < 2 || names.length > 4 || new Set(names.map(name => name.toLowerCase())).size !== names.length
    || !names.every(name => isBrowserJsonRowKey(name) && /^[A-Za-z_][\w-]{0,39}$/u.test(name))) return;
  return names;
}

export interface BrowserJsonRowInput {
  ref: string;
  row_format: 'text_cell_arrays';
  column_orders: string[][];
  named_arrays?: BrowserJsonRowGroup[];
  required_all?: true;
}

export function declaresJsonRowArray(outline: unknown): boolean {
  if (typeof outline !== 'string' || outline.length > 24_000) return false;
  const prose = outline.split('\n').map(line => line.trim()).filter(line => !line.startsWith('[')).join('\n');
  return /(?:^|[.!?]\s+)(?:please )?(?:enter|paste|provide|supply|submit|input) (?:an?|one) (?:JSON )?array of rows[.!]\s+(?:each|every) row (?:is|must be|should be) an array of (?:(?:text|string) )?(?:cells|strings)\b/imu.test(prose);
}

export const jsonRowInstructionLines = (outline: unknown) => {
  if (typeof outline !== 'string' || outline.length > 24_000) return;
  const lines = outline.split('\n').map(line => line.trim()).filter(line => !line.startsWith('['));
  if (lines.some(line => /\b(?:enter|paste|provide|supply|submit|input)\b[^.]{0,160}\bJSON\b/iu.test(line))
    && lines.some(line => /\b(?:each|every) row (?:is|must be|should be) an array of (?:text cells|string cells|strings)\b/iu.test(line))) return lines;
};

/** A complete current outline can give an exact row format for a unique
 * JSON field. Every heading stays literal and requires a matching row schema. */
export const observedJsonRowInput = (outline: unknown, items: BrowserInteractionTargets['items']): BrowserJsonRowInput | undefined => {
  const [field, other] = items.filter(isJsonTextArea);
  if (!field || other) return;
  const lines = jsonRowInstructionLines(outline);
  if (!lines) return;
  if (isBrowserJsonRowGroups(field.json_row_groups)) {
    return { ref: field.ref, row_format: 'text_cell_arrays', named_arrays: field.json_row_groups,
      ...(field.json_row_groups_required === true ? { required_all: true } : {}),
      column_orders: field.json_row_groups.map(group => group.columns) };
  }
  const orders = new Map<string, string[]>();
  for (const line of lines) {
    const cells = jsonRowColumns(line);
    if (!cells) continue;
    orders.set(JSON.stringify(cells), cells);
    if (orders.size > 4) return;
  }
  return { ref: field.ref, row_format: 'text_cell_arrays', column_orders: [...orders.values()] };
};

export const isBrowserJsonRowInput = (value: unknown): value is BrowserJsonRowInput => object(value)
  && typeof value.ref === 'string' && value.row_format === 'text_cell_arrays' && Array.isArray(value.column_orders)
  && value.column_orders.length <= 4 && value.column_orders.every(isBrowserJsonColumnOrder)
  && (value.required_all === undefined || value.required_all === true && value.named_arrays !== undefined)
  && (value.named_arrays === undefined || isBrowserJsonRowGroups(value.named_arrays)
    && isDeepStrictEqual(value.column_orders, value.named_arrays.map(group => group.columns)));

const ordersFor = (contract: BrowserJsonRowInput, key: string | undefined) => contract.named_arrays
  ? contract.named_arrays.filter(group => group.key === key).map(group => group.columns) : contract.column_orders;

const parseJson = (value: unknown): unknown => {
  if (typeof value !== 'string' || value.length > BRIDGE_TEXT_MAX_CHARS) return;
  try { return JSON.parse(value); } catch { return undefined; }
};
export function preparedJsonHasRowArray(text: unknown): boolean {
  const parsed = parseJson(text);
  return Array.isArray(parsed) && parsed.every(Array.isArray);
}

const recordRows = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.length > 0 && value.every(object);

export const preparedJsonHasObjectRows = (text: unknown): boolean => {
  const value = parseJson(text);
  return recordRows(value) || object(value) && Object.values(value).some(recordRows);
};

/** Check the exact named layout and require every group to contain no rows. */
export const preparedJsonHasEmptyNamedRows = (text: unknown, groups: readonly BrowserJsonRowGroup[]): boolean => {
  const value = parseJson(text);
  return object(value) && groups.length > 0 && Object.keys(value).length === groups.length
    && groups.every(({ key }) => Object.hasOwn(value, key) && Array.isArray(value[key]) && value[key].length === 0);
};

/** Describe present groups whose values conflict with their observed row shape. */
export const namedJsonRowIssues = (value: Record<string, unknown>, groups: readonly BrowserJsonRowGroup[], textCells = true,
  inputs?: () => ReadonlyMap<string, BrowserDataValue>): BrowserJsonRowIssue[] => {
  const issues: BrowserJsonRowIssue[] = [];
  let sources: ReadonlyMap<string, BrowserDataValue> | undefined;
  for (const { key, columns } of groups) {
    if (!Object.hasOwn(value, key)) continue;
    const expected_cells = columns.length;
    const rows = value[key];
    let problem: BrowserJsonRowIssue['problem'] | undefined;
    if (!Array.isArray(rows)) problem = 'not_array';
    else if (recordRows(rows)) problem = 'object_rows';
    else if (!rows.every(Array.isArray)) problem = 'row_not_array';
    else {
      const widths: Array<{ row: number; cells: number }> = [];
      for (const [index, row] of rows.entries()) {
        if (row.length !== expected_cells) widths.push({ row: index + 1, cells: row.length });
        if (widths.length === 4) break;
      }
      if (widths.length) {
        const source = (sources ??= inputs?.())?.get(key);
        const positions = source?.descriptor.positional_columns;
        const missing = source?.descriptor.source_complete && isBrowserJsonColumnOrder(positions)
          && isDeepStrictEqual(source.value, rows) ? columns.filter(column => !positions.includes(column)) : undefined;
        issues.push({ key, expected_cells, problem: 'wrong_width', rows: widths,
          ...(missing?.length ? { missing_columns: missing } : {}) });
        continue;
      }
      const cellAllowed = textCells ? textCell : jsonCell;
      if (rows.some(row => row.some(cell => !cellAllowed(cell)))) problem = 'non_text_cell';
    }
    if (problem) {
      const missing = problem === 'not_array' ? incompleteConcat(rows)?.missing : undefined;
      issues.push({ key, expected_cells, problem, ...(missing ? { missing_concat_inputs: missing } : {}) });
    }
  }
  return issues;
};

export const preparedJsonRowIssues = (text: unknown, groups: readonly BrowserJsonRowGroup[],
  inputs?: () => ReadonlyMap<string, BrowserDataValue>): BrowserJsonRowIssue[] => {
  const value = parseJson(text);
  return object(value) ? namedJsonRowIssues(value, groups, true, inputs) : [];
};

/** Check the row layout when the field declares positional rows as well as the groups. */
export function preparedNamedArrayIssues(text: unknown, groups: readonly BrowserJsonRowGroup[], positional = false,
  inputs?: () => ReadonlyMap<string, BrowserDataValue>):
  { groups: BrowserJsonRowIssue[]; named_groups?: BrowserJsonNamedGroupMismatch } | undefined {
  const draft = parseJson(text);
  if (draft === undefined) return;
  const required = groups.map(group => group.key);
  if (!object(draft)) return { groups: [], named_groups: { required, missing: required, extra_group_count: 0, non_object: true } };
  const missing = required.filter(key => !Object.hasOwn(draft, key));
  const rowIssues = positional ? namedJsonRowIssues(draft, groups, false, inputs) : groups.flatMap(({ key, columns }) => {
    if (!Object.hasOwn(draft, key) || Array.isArray(draft[key])) return [];
    const missing = incompleteConcat(draft[key])?.missing;
    return [{ key, expected_cells: columns.length, problem: 'not_array' as const,
      ...(missing ? { missing_concat_inputs: missing } : {}) }];
  });
  if (missing.length || rowIssues.length) return {
    groups: rowIssues,
    ...(missing.length ? { named_groups: { required, missing,
      extra_group_count: Object.keys(draft).filter(key => !required.includes(key)).length } } : {}),
  };
}

export function preparedJsonNamedGroupMismatch(text: unknown, contract: BrowserJsonRowInput | undefined): BrowserJsonNamedGroupMismatch | undefined {
  if (!contract?.required_all || !contract.named_arrays) return;
  const value = parseJson(text);
  if (value === undefined) return;
  const required = contract.named_arrays.map(group => group.key);
  if (!object(value)) return { required, missing: [...required], extra_group_count: 0, non_object: true };
  const missing = required.filter(group => !Object.hasOwn(value, group));
  const extra_group_count = Object.keys(value).filter(key => !required.includes(key)).length;
  if (missing.length || extra_group_count) return { required, missing, extra_group_count };
}

const textCell = (value: unknown): value is string => typeof value === 'string';
const orderedCellRows = (value: unknown, width: number, cellAllowed: (value: unknown) => boolean): boolean =>
  Array.isArray(value) && value.every(row => Array.isArray(row) && row.length === width && row.every(cellAllowed));
const orderedTextRows = (value: unknown, width: number): value is string[][] => orderedCellRows(value, width, textCell);

const namedRowProjection = (rows: unknown, observed: readonly string[][], allowOmitted: boolean,
  cellAllowed: (value: unknown) => boolean = value => typeof value === 'string') => {
  if (!recordRows(rows)) return;
  const keys = Object.keys(rows[0]!);
  if (!keys.every(isBrowserJsonRowKey)) return;
  const normalize = (key: string) => key.trim().toLowerCase().replace(/[\s_-]+/gu, ' ');
  const byName = new Map(keys.map(key => [normalize(key), key]));
  if (byName.size !== keys.length) return;
  const orders = observed.flatMap(order => {
    const columns = order.map(heading => byName.get(normalize(heading)));
    return (allowOmitted || columns.length === keys.length) && columns.every((key): key is string => key !== undefined)
      && new Set(columns).size === columns.length ? [columns] : [];
  });
  const [columns, other] = orders;
  if (!columns || other || rows.some(row => Object.keys(row).length !== keys.length
    || keys.some(column => !Object.hasOwn(row, column) || !cellAllowed(row[column])))) return;
  const omitted = keys.filter(column => !columns.includes(column));
  return { columns, ...(omitted.length ? { omitted_columns: omitted } : {}) };
};

const concatNode = (value: unknown) => {
  if (!object(value)) return;
  if (value.apply === 'array.concat' && Object.keys(value).length === 2 && Array.isArray(value.array) && value.array.length
    && value.array.every(part => Array.isArray(part) && part.every(row => Array.isArray(row) || object(row)))) {
    return { value, hasOther: false, first: 'array' as const };
  }
  if (value.transform !== 'array.concat'
    || Object.keys(value).some(key => !['transform', 'array', 'input', 'other'].includes(key))) return;
  const hasArray = Object.hasOwn(value, 'array'), hasInput = Object.hasOwn(value, 'input');
  const hasOther = Object.hasOwn(value, 'other');
  if (hasArray && hasInput || !hasOther && (!hasInput || !Array.isArray(value.input)
    || value.input.length === 0 || !value.input.every(Array.isArray))) return;
  return { value, hasOther, first: hasArray ? 'array' as const : hasInput ? 'input' as const : undefined };
};

function incompleteConcat(value: unknown) {
  let tail = value, missing = 0;
  while (object(tail) && tail.transform === 'concat' && Object.hasOwn(tail, 'other') && Object.keys(tail).length === 2) {
    if (++missing > 18) return;
    tail = tail.other;
  }
  if (missing) return { missing, tail };
}

/** The draft can contain a literal concat declaration where the field
 * requires rows. Prove the shape of every part before offering a data step. */
const jsonRowConcatenation = (value: unknown, columns: string[],
  cellAllowed: (value: unknown) => boolean = textCell): BrowserJsonRowConcatenation | undefined => {
  const root = concatNode(value);
  if (!root) return;
  const ordered = (rows: unknown) => orderedCellRows(rows, columns.length, cellAllowed);
  const { first } = root;
  if (root.hasOther && (!first || ordered(root.value[first]))) {
    if (ordered(root.value.other)) return first ? { first } : {};
    if (Array.isArray(root.value.other) && root.value.other.every(ordered)) {
      return { ...(first ? { first } : {}), flatten: true };
    }
  }
  const parts: Extract<BrowserJsonRowConcatenation, { parts: unknown }>['parts'] = [];
  const keep = (rows: unknown, path: string): boolean => {
    if (ordered(rows)) { parts.push(path); return true; }
    const projection = namedRowProjection(rows, [columns], false, cellAllowed);
    if (!projection) return false;
    parts.push({ path, columns: projection.columns });
    return true;
  };
  const collect = (operand: unknown, path: string): boolean => {
    if (keep(operand, path)) return true;
    if (Array.isArray(operand)) return operand.every((rows, index) => keep(rows, path + '[' + index + ']'));
    const node = concatNode(operand);
    return node !== undefined && (!node.first || collect(node.value[node.first], path + '.' + node.first))
      && (!node.hasOther || collect(node.value.other, path + '.other'));
  };
  if (collect(root.value, '')) return { parts };
};

/** Read-only recovery for proven row shapes on the current field. Keep
 * every original property path literal and report any excluded columns. */
export function browserJsonRowsRecovery(text: unknown, field: Pick<BrowserJsonRowsRecovery, 'page' | 'ref' | 'fill_step' | 'source' | 'source_kind' | 'stage'>,
  contract: BrowserJsonRowInput, inputs?: ReadonlyMap<string, BrowserDataValue>): BrowserJsonRowsRecovery | undefined {
  const value = parseJson(text);
  if (field.ref !== contract.ref) return;
  const entries = object(value) ? Object.entries(value) : [[undefined, value] as const];
  if (!entries.length || entries.length > 4) return;
  const groups: BrowserJsonRowsRecovery['groups'] = [];
  for (const [key, rows] of entries) {
    if (key !== undefined && !isBrowserJsonRowKey(key)) return;
    const observed = ordersFor(contract, key);
    if (contract.named_arrays && !observed.length) return;
    const group = key === undefined ? {} : { key };
    if (Array.isArray(rows) && rows.length === 0) { groups.push({ ...group, columns: [] }); continue; }
    const fixedOrder = contract.named_arrays && key !== undefined ? observed[0] : undefined;
    if (fixedOrder && key !== undefined) {
      if (orderedTextRows(rows, fixedOrder.length)) {
        groups.push({ key, columns: fixedOrder, preserve: true });
        continue;
      }
      const concatenate = jsonRowConcatenation(rows, fixedOrder);
      if (concatenate) {
        groups.push({ key, columns: fixedOrder, concatenate });
        continue;
      }
      if (Array.isArray(rows)) {
        const input = inputs?.get(key);
        const positions = input?.descriptor.positional_columns;
        if (input && positions && isDeepStrictEqual(input.value, rows) && orderedTextRows(rows, positions.length)
          && fixedOrder.every(column => positions.includes(column) && positions.indexOf(column) === positions.lastIndexOf(column))) {
          groups.push({ key, columns: fixedOrder, positional_source: input.descriptor.data_ref });
          continue;
        }
      }
    }
    const projection = namedRowProjection(rows, observed, fixedOrder !== undefined);
    if (!projection) return;
    groups.push({ ...group, ...projection });
  }
  const recovery = { ...field, groups };
  return isBrowserJsonRowsRecovery(recovery) && parseBrowserDataStep(browserJsonRowsRepairStep(recovery)).ok ? recovery : undefined;
}

const jsonCell = (value: unknown): boolean => value === null || typeof value === 'string'
  || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value);

/** Match the current field's row layout, preserving every cell and its order
 * within the declared columns. A single array member can wrap row blocks. */
export function normalizePreparedJsonRowGroups(text: unknown, groups: readonly BrowserJsonRowGroup[], textCells = false,
  exactObjectRows = false):
  { nested_groups: BrowserJsonNestedRowGroup[]; text?: string } | undefined {
  const draft = parseJson(text);
  if (!object(draft) || Object.keys(draft).length !== groups.length || groups.some(group => !Object.hasOwn(draft, group.key))) return;
  const prepared = { ...draft };
  const cellAllowed = textCells ? textCell : jsonCell;
  const nested_groups: BrowserJsonNestedRowGroup[] = [];
  let rewritten = false;
  for (const { key, columns } of groups) {
    const group = draft[key];
    const wrapped = object(group) && Object.hasOwn(group, 'array') && Object.keys(group).length === 1;
    const rows = wrapped ? group.array : group;
    const projectRecords = (block: unknown) => {
      if (exactObjectRows && recordRows(block) && block.every(row => Object.keys(row).length === columns.length
        && columns.every(column => Object.hasOwn(row, column) && cellAllowed(row[column])))) {
        return block.map(row => columns.map(column => row[column]));
      }
    };
    const projected = projectRecords(rows);
    if (projected) {
      prepared[key] = projected;
      rewritten = true;
      continue;
    }
    if (wrapped && orderedCellRows(rows, columns.length, cellAllowed)) {
      prepared[key] = rows;
      rewritten = true;
      continue;
    }
    if (!Array.isArray(rows)) continue;
    const blocks = rows.map(part => orderedCellRows(part, columns.length, cellAllowed) ? part : projectRecords(part));
    if (!blocks.every(Array.isArray)) continue;
    const flat = blocks.flat(1);
    if (!flat.length || !isDeepStrictEqual(flat, JSON.parse(JSON.stringify(flat)))) continue;
    prepared[key] = flat;
    // The partial recovery can flatten positional blocks as they were supplied.
    // Record blocks also need the exact projection, so only use them in a complete draft.
    if (wrapped || blocks.some((block, index) => block !== rows[index])) rewritten = true;
    else nested_groups.push({ key, columns, row_count: flat.length });
  }
  const partial = nested_groups.length ? { nested_groups } : undefined;
  if (!rewritten && !partial) return;
  if (groups.some(({ key, columns }) => !orderedCellRows(prepared[key], columns.length, cellAllowed))) return partial;
  const normalized = JSON.stringify(prepared);
  return isDeepStrictEqual(prepared, JSON.parse(normalized)) ? { nested_groups, text: normalized } : partial;
}

export function browserJsonNestedGroupsStep(mismatch: BrowserJsonRowMismatch): BrowserDataStep | undefined {
  if (!mismatch.nested_groups?.length) return;
  const input = mismatch.source_kind === 'object' ? '$input' : '$draft';
  const pipeline: BrowserDataOperation[] = input === '$input' ? [] : [{ transform: 'json_parse', id: 'draft' }];
  const groups = Object.fromEntries(mismatch.nested_groups.map(({ key }, index) => {
    const blocks = 'blocks_' + (index + 1), rows = 'rows_' + (index + 1);
    pipeline.push({ transform: 'project', object: input, expression: '{{item[' + JSON.stringify(key) + ']}}', id: blocks },
      { transform: 'flatten', array: '$' + blocks, depth: 1, id: rows });
    return [key, '$' + rows];
  }));
  pipeline.push({ transform: 'project', object: groups, expression: '{{item}}' });
  return { do: 'data', source: mismatch.source, pipeline };
}

/** Recover a partition of the prepared blocks only when the declared
 * column orders, append counts and authored tail bindings agree. */
export function browserJsonCompletedRowGroups(text: unknown, field: Pick<BrowserJsonRowsRecovery, 'page' | 'ref' | 'fill_step' | 'source' | 'source_kind'>,
  arrays: readonly BrowserJsonRowGroup[], completed: readonly BrowserCompletedData[], steps: readonly BrowserActStep[],
  store: BrowserDataStore, scope: BrowserDataAccess, textCells: boolean) {
  if (field.source_kind || completed.length !== field.fill_step - 1 || completed.at(-1)?.data_ref !== field.source
    || !completed.every((row, index) => row.step === index + 1 && row.from === 'data' && row.source_complete)) return;
  const draft = parseJson(text), producer = steps[field.fill_step - 2];
  if (!object(draft) || Object.keys(draft).length !== arrays.length
    || producer?.do !== 'data' || producer.return || producer.select || producer.pipeline?.length !== 2) return;
  const [projection, serializer] = producer.pipeline;
  if (projection?.transform !== 'project' || !projection.id || !object(projection.object)
    || Object.keys(projection.object).length !== arrays.length
    || projection.expression !== undefined && projection.expression !== '{{item}}'
    || serializer?.transform !== 'json_stringify' || serializer.input !== '$' + projection.id) return;
  const authored = projection.object;
  const blocks: Array<{ ref: string; name?: string; rows: unknown[]; positions?: readonly (string | null)[] }> = [];
  for (const item of completed.slice(0, -1)) {
    const step = steps[item.step - 1];
    if (step?.do !== 'data' || item.kind !== 'array') return;
    let stored: BrowserDataValue | undefined;
    try { stored = store.readBounded(scope, item.data_ref, BRIDGE_TEXT_MAX_CHARS); }
    catch { return; }
    if (!stored?.descriptor.source_complete || !Array.isArray(stored.value)) return;
    blocks.push({ ref: item.data_ref, name: browserDataOutputName(step), rows: stored.value, positions: stored.descriptor.positional_columns });
  }

  const used = new Set<string>(), entries: Array<[string, unknown[][]]> = [];
  const groups: BrowserJsonRowsRecovery['groups'] = [];
  const cellAllowed = textCells ? textCell : jsonCell;
  for (const { key, columns } of arrays) {
    const intended = incompleteConcat(authored[key]), observed = incompleteConcat(draft[key]);
    if (!intended || !observed || intended.missing !== observed.missing || !Array.isArray(observed.tail)) return;
    const matching = blocks.flatMap(block => {
      if (isDeepStrictEqual(block.positions, columns) && orderedCellRows(block.rows, columns.length, cellAllowed)) {
        return [{ ...block, cells: block.rows as unknown[][] }];
      }
      if (!block.positions && recordRows(block.rows) && block.rows.every(row => Object.keys(row).length === columns.length
        && columns.every(column => Object.hasOwn(row, column) && cellAllowed(row[column])))) {
        return [{ ...block, cells: block.rows.map(row => columns.map(column => row[column])) }];
      }
      return [];
    });
    const tail = matching.at(-1), binding = intended.tail;
    const tailRef = object(binding) && Object.keys(binding).length === 1 ? binding.data_ref : binding;
    const alias = browserDataReferenceName(tailRef);
    if (!tail || matching.length !== intended.missing + 1 || matching.some(block => used.has(block.ref))
      || !(tailRef === tail.ref || alias !== undefined && alias === tail.name && blocks.filter(block => block.name === alias).length === 1)
      || !isDeepStrictEqual(tail.rows, observed.tail)) return;
    const retained_rows = matching.map(block => block.ref);
    retained_rows.forEach(ref => used.add(ref));
    groups.push({ key, columns, retained_rows });
    entries.push([key, matching.flatMap(block => block.cells)]);
  }
  if (used.size !== blocks.length) return;
  const recovery = { ...field, stage: 'before_fill' as const, groups };
  const prepared = canonicalJSONStringify(Object.fromEntries(entries));
  if (prepared.length <= BRIDGE_TEXT_MAX_CHARS && isBrowserJsonRowsRecovery(recovery)) return { recovery, text: prepared };
}

/** Recover ordered appends whose terminal serializers each chose their original array. */
export function browserJsonAppendedRowGroups(field: BrowserJsonRowMismatch, arrays: readonly BrowserJsonRowGroup[],
  completed: readonly BrowserCompletedData[], steps: readonly BrowserActStep[],
  store: BrowserDataStore, scope: BrowserDataAccess, textCells: boolean) {
  const named = field.named_groups;
  if (!named?.missing.length || named.extra_group_count || field.source_kind || field.nested_groups
    || !isDeepStrictEqual(named.required, arrays.map(group => group.key))
    || completed.length !== field.fill_step - 1
    || !completed.every((row, i) => row.step === i + 1 && row.from === 'data' && row.source_complete)) return;

  const findArray = (operand: unknown, before: number) => {
    const ref = object(operand) && Object.keys(operand).length === 1 ? operand.data_ref : operand;
    const alias = browserDataReferenceName(ref);
    const [match, other] = completed.slice(0, before - 1).filter(row => row.kind === 'array'
      && (row.data_ref === ref || alias !== undefined && browserDataOutputName(steps[row.step - 1]!) === alias));
    if (!other) return match;
  };
  const cellAllowed = textCells ? textCell : jsonCell;
  const groups = new Map<string, { columns: string[]; retained_rows: string[]; values: unknown[][] }>();
  const used = new Set<string>();
  let selected: string | undefined;
  for (const fragment of completed.filter(row => row.kind === 'string')) {
    const step = steps[fragment.step - 1];
    if (step?.do !== 'data' || step.return || step.select || step.retain || !step.pipeline?.length) return;
    const serializer = step.pipeline.at(-1)!;
    const operations = step.pipeline.slice(0, -1);
    if (serializer.transform !== 'json_stringify' || !object(serializer.input)
      || operations.some((op, i) => {
        const previous = operations[i - 1]?.id;
        const array = i === 0 ? '$input' : previous && '$' + previous;
        return op.transform !== 'array.concat' || op.array !== undefined && op.array !== array
          || Object.keys(op).some(key => !['transform', 'array', 'other', 'id'].includes(key));
      })) return;
    const [key, extra] = Object.keys(serializer.input);
    const columns = arrays.find(group => group.key === key)?.columns;
    if (!key || extra || serializer.input[key] !== '$input' || !columns || groups.has(key)) return;

    const operandRefs = [step.source, ...operations.map(op => op.other)];
    const retained_rows: string[] = [], values: unknown[][] = [];
    try {
      const snapshot = store.readBounded(scope, fragment.data_ref, BRIDGE_TEXT_MAX_CHARS);
      const draft = parseJson(snapshot?.value);
      if (!snapshot?.descriptor.source_complete || !object(draft) || Object.keys(draft).length !== 1) return;
      for (const ref of operandRefs) {
        const operand = findArray(ref, fragment.step);
        if (!operand || used.has(operand.data_ref)) return;
        const kept = store.readBounded(scope, operand.data_ref, BRIDGE_TEXT_MAX_CHARS);
        if (!kept?.descriptor.source_complete || !Array.isArray(kept.value) || !kept.value.length
          || !retained_rows.length && !isDeepStrictEqual(kept.value, draft[key])) return;
        const rows = kept.value;
        if (isDeepStrictEqual(kept.descriptor.positional_columns, columns)
          && orderedCellRows(rows, columns.length, cellAllowed)) values.push(...rows);
        else if (!kept.descriptor.positional_columns && recordRows(rows) && rows.every(row =>
          Object.keys(row).length === columns.length && columns.every(column => Object.hasOwn(row, column) && cellAllowed(row[column])))) {
          values.push(...rows.map(row => columns.map(column => row[column])));
        } else return;
        used.add(operand.data_ref);
        retained_rows.push(operand.data_ref);
      }
    } catch { return; }
    groups.set(key, { columns, retained_rows, values });
    if (fragment.data_ref === field.source) selected = key;
  }
  if (!selected || groups.size !== arrays.length || used.size + groups.size !== completed.length
    || used.size === groups.size || !isDeepStrictEqual(named.missing, named.required.filter(key => key !== selected))) return;
  const { page, ref, fill_step, source } = field;
  const recovery: BrowserJsonRowsRecovery = { page, ref, fill_step, source, stage: 'before_fill',
    groups: arrays.map(({ key }) => ({ key, columns: groups.get(key)!.columns, retained_rows: groups.get(key)!.retained_rows })) };
  const prepared = canonicalJSONStringify(Object.fromEntries(arrays.map(({ key }) => [key, groups.get(key)!.values])));
  if (prepared.length <= BRIDGE_TEXT_MAX_CHARS && isBrowserJsonRowsRecovery(recovery)) return { recovery, text: prepared };
}

/** Assemble complete singleton groups from the stopped batch and the exact
 * retained values named by its fills. */
export function browserJsonRetainedGroups(mismatch: BrowserJsonRowMismatch, arrays: readonly BrowserJsonRowGroup[],
  completed: readonly BrowserCompletedData[], steps: readonly BrowserActStep[], store: BrowserDataStore, scope: BrowserDataAccess) {
  const named = mismatch.named_groups;
  if (!named?.missing.length || named.extra_group_count || mismatch.source_kind || mismatch.nested_groups
    || !isDeepStrictEqual(named.required, arrays.map(group => group.key))) return;
  const fragments = new Map<string, { data_ref: string; value: unknown }>();
  function fragment(data_ref: string) {
    try {
      const kept = store.readBounded(scope, data_ref, BRIDGE_TEXT_MAX_CHARS);
      if (!kept?.descriptor.source_complete || typeof kept.value !== 'string') return;
      const draft = parseJson(kept.value);
      if (!object(draft)) return;
      const [key, ...extra] = Object.keys(draft);
      if (key && !extra.length && named?.required.includes(key)) return { key, data_ref, value: draft[key] };
    } catch { /* The current scope must hold the chosen fragment. */ }
  }
  for (const item of completed) {
    const step = steps[item.step - 1];
    const serializer = step?.do === 'data' ? step.pipeline?.at(-1) : undefined;
    if (serializer?.transform !== 'json_stringify') continue;
    const input = serializer.input;
    const fields = object(input) ? Object.keys(input) : [];
    const [key] = fields;
    if (item.from !== 'data' || !item.source_complete || item.step >= mismatch.fill_step || !key
      || fields.length !== 1 || !named.required.includes(key) || fragments.has(key)) return;
    const retained = fragment(item.data_ref);
    if (retained?.key !== key) return;
    fragments.set(key, retained);
  }
  const selected = fragment(mismatch.source);
  if (!selected || !isDeepStrictEqual(named.missing, named.required.filter(key => key !== selected.key))) return;
  const already = fragments.get(selected.key);
  if (already && already.data_ref !== selected.data_ref) return;
  fragments.set(selected.key, selected);

  const next = steps[mismatch.fill_step];
  if (fragments.size < named.required.length && next?.do === 'type' && next.ref === mismatch.ref
    && (next.page === undefined || next.page === mismatch.page)
    && Object.keys(next).every(key => ['do', 'page', 'ref', 'value_from'].includes(key))
    && typeof next.value_from === 'string' && BROWSER_DATA_REF.test(next.value_from)) {
    const companion = fragment(next.value_from);
    if (!companion || fragments.has(companion.key)) return;
    fragments.set(companion.key, companion);
  }
  const groups: NonNullable<BrowserJsonRowMismatch['retained_groups']> = [];
  const output: Array<[string, unknown]> = [];
  for (const { key, columns } of arrays) {
    const fragment = fragments.get(key);
    if (!fragment || !Array.isArray(fragment.value)) return;
    const { data_ref, value } = fragment;
    if (!value.length || orderedCellRows(value, columns.length, jsonCell)
      && isDeepStrictEqual(preparedJsonRowInputs(store, scope, data_ref, BRIDGE_TEXT_MAX_CHARS).get(key)?.descriptor.positional_columns, columns)) {
      groups.push({ key, data_ref });
      output.push([key, value]);
      continue;
    }
    const order = namedRowProjection(value, [columns], false, jsonCell);
    if (!order) return;
    groups.push({ key, data_ref, columns: order.columns });
    output.push([key, value.map(row => order.columns.map(column => row[column]))]);
  }
  const text = JSON.stringify(Object.fromEntries(output));
  if (text.length <= BRIDGE_TEXT_MAX_CHARS) return { groups, text };
}

export function browserJsonRetainedGroupsStep(mismatch: BrowserJsonRowMismatch): BrowserDataStep | undefined {
  const groups = mismatch.retained_groups;
  if (!groups?.length) return;
  const pipeline: BrowserDataOperation[] = [];
  const input = groups.map(({ key, data_ref, columns }, index) => {
    const part = 'group_' + (index + 1), captured = 'captured_' + (index + 1), ordered = 'ordered_' + (index + 1);
    pipeline.push({ transform: 'json_parse', input: { data_ref }, id: part },
      { transform: 'project', object: '$' + part, expression: '{{item[' + JSON.stringify(key) + ']}}', id: captured });
    if (columns) pipeline.push({ transform: 'table.rows', array: '$' + captured, columns, id: ordered });
    return [key, '$' + (columns ? ordered : captured)];
  });
  pipeline.push({ transform: 'json_stringify', input: Object.fromEntries(input) });
  return { do: 'data', source: mismatch.source, pipeline };
}

/** Project named rows using observed columns. An explicit positional
 * declaration permits verified concatenation and extra record fields
 * outside the listed columns. */
export function browserJsonRowsFromNamedArrays(text: unknown,
  field: Pick<BrowserJsonRowsRecovery, 'page' | 'ref' | 'fill_step' | 'source'>,
  arrays: readonly BrowserJsonRowGroup[], stage: 'before_fill' | 'after_schema_rejection',
  declaredPositional = false): BrowserJsonRowsRecovery | undefined {
  const value = parseJson(text);
  if (!object(value) || Object.keys(value).length !== arrays.length) return;
  const groups: BrowserJsonRowsRecovery['groups'] = [];
  for (const { key, columns } of arrays) {
    if (!Object.hasOwn(value, key)) return;
    const rows = value[key];
    if (!Array.isArray(rows)) {
      const concatenate = declaredPositional ? jsonRowConcatenation(rows, columns, jsonCell) : undefined;
      if (!concatenate) return;
      groups.push({ key, columns, concatenate });
    } else if (!rows.length) groups.push({ key, columns: [] });
    else if (orderedCellRows(rows, columns.length, jsonCell)) {
      groups.push({ key, columns, preserve: true });
    } else {
      const ordered = namedRowProjection(rows, [columns], declaredPositional, jsonCell);
      if (!ordered) return;
      groups.push({ key, ...ordered });
    }
  }
  const recovery = { ...field, groups, stage };
  return isBrowserJsonRowsRecovery(recovery) && parseBrowserDataStep(browserJsonRowsRepairStep(recovery)).ok ? recovery : undefined;
}

export const projectedJsonGroupNames = (recovery: BrowserJsonRowsRecovery): string[] =>
  recovery.groups.flatMap(group => group.key && group.columns.length > 0 && !('preserve' in group) ? [group.key] : []);

export function preparedJsonRowInputs(store: BrowserDataStore, scope: BrowserDataAccess, ref: string, chars: number): ReadonlyMap<string, BrowserDataValue> {
  const inputs = new Map<string, BrowserDataValue>();
  let sources: BrowserDataValue['jsonRowSources'];
  try { sources = store.read(scope, ref).jsonRowSources; }
  catch { return inputs; }
  for (const [key, source] of Object.entries(sources ?? {})) {
    try {
      const input = store.readBounded(scope, source, chars);
      if (input?.descriptor.positional_columns) inputs.set(key, input);
    } catch { /* An unavailable source cannot support a correction. */ }
  }
  return inputs;
}

export function browserJsonRowsRepairStep(recovery: BrowserJsonRowsRecovery): BrowserDataStep {
  const first = recovery.groups[0];
  const retained = first && 'retained_rows' in first ? first.retained_rows[0] : undefined;
  const draft = recovery.source_kind === 'object' ? '$input' : '$submitted';
  const pipeline: BrowserDataOperation[] = retained || recovery.source_kind === 'object' ? [] : [{ transform: 'json_parse', id: 'submitted' }];
  const input: Array<[string, unknown]> = [];
  for (const [index, group] of recovery.groups.entries()) {
    if (!group.columns.length) { input.push([group.key!, []]); continue; }
    const id = 'ordered_' + (index + 1);
    if ('retained_rows' in group) {
      const parts = group.retained_rows.map((data_ref, index) => {
        const part = id + '_part_' + (index + 1);
        pipeline.push({ transform: 'table.rows', array: { data_ref }, columns: group.columns, id: part });
        return '$' + part;
      });
      pipeline.push({ transform: 'flatten', array: parts, depth: 1, id });
      input.push([group.key, '$' + id]);
      continue;
    }
    if ('positional_source' in group) {
      pipeline.push({ transform: 'table.rows', array: { data_ref: group.positional_source }, columns: group.columns, id });
      input.push([group.key, '$' + id]);
      continue;
    }
    const path = group.key === undefined ? 'item' : 'item[' + JSON.stringify(group.key) + ']';
    const member = (name: string, memberPath: string) => {
      const id = name + (index + 1);
      pipeline.push({ transform: 'project', object: draft, expression: '{{' + memberPath + '}}', id });
      return '$' + id;
    };
    if ('preserve' in group) {
      input.push([group.key, member('group_', path)]);
      continue;
    }
    if ('concatenate' in group) {
      const concatenate = group.concatenate;
      if ('parts' in concatenate) {
        const parts = 'parts_' + (index + 1);
        const expression = concatenate.parts.map(part => '{{' + path + (typeof part === 'string' ? part : part.path) + '}}');
        pipeline.push({ transform: 'project', object: draft, expression, id: parts });
        const first = concatenate.parts[0];
        if (typeof first !== 'string' && first && concatenate.parts.every(part => typeof part !== 'string'
          && isDeepStrictEqual(part.columns, first.columns))) {
          const joined = 'joined_' + (index + 1);
          pipeline.push({ transform: 'flatten', array: '$' + parts, depth: 1, id: joined },
            { transform: 'table.rows', array: '$' + joined, columns: first.columns, id });
          input.push([group.key, '$' + id]);
          continue;
        }
        const allPositional = concatenate.parts.every(part => typeof part === 'string');
        const selected = allPositional ? '$' + parts : concatenate.parts.map((part, partIndex) => {
          const array = '$' + parts + '.' + partIndex;
          if (typeof part === 'string') return array;
          const ordered = 'part_' + (index + 1) + '_' + (partIndex + 1);
          pipeline.push({ transform: 'table.rows', array, columns: part.columns, id: ordered });
          return '$' + ordered;
        });
        pipeline.push({ transform: 'flatten', array: selected, depth: 1, id });
        input.push([group.key, '$' + id]);
        continue;
      }
      const { first, flatten } = concatenate;
      let other = member('parts_', path + '.other');
      if (flatten) {
        const joined = 'parts_joined_' + (index + 1);
        pipeline.push({ transform: 'flatten', array: other, depth: 1, id: joined });
        other = '$' + joined;
      }
      if (first) {
        const array = member('first_', path + '.' + first);
        pipeline.push({ transform: 'array.concat', array, other, id });
        other = '$' + id;
      }
      input.push([group.key, other]);
      continue;
    }
    const array = group.key === undefined ? draft : member('group_', path);
    pipeline.push({ transform: 'table.rows', array, columns: group.columns, id });
    input.push([group.key ?? '', '$' + id]);
  }
  pipeline.push({ transform: 'json_stringify', input: recovery.groups[0]!.key === undefined ? input[0]![1] : Object.fromEntries(input) });
  return { do: 'data', source: retained ?? recovery.source, pipeline };
}

/** Add observed access boundaries to a ledger that names the captured pages
 * and matches their row counts. */
export const sourceGroupColumns = (group: BrowserJsonRowGroup) => {
  const columns = group.columns.map(column => column.trim().toLowerCase());
  const indexes = [
    ['source', 'source name', 'source label'].flatMap(name => columns.includes(name) ? [columns.indexOf(name)] : []),
    ['reached url', 'page url', 'source url', 'url'].flatMap(name => columns.includes(name) ? [columns.indexOf(name)] : []),
    ['result', 'status', 'coverage', 'outcome'].flatMap(name => columns.includes(name) ? [columns.indexOf(name)] : []),
  ];
  if (indexes.some(list => list.length !== 1)) return;
  const [label, address, result] = indexes.map(list => list[0]!) as [number, number, number];
  return { label, address, result, dataColumns: group.columns.filter((_, i) => i !== label && i !== address && i !== result) };
};

function missingSourceBoundaryRows(value: Record<string, unknown>, group: BrowserJsonRowGroup, evidence: BrowserTableEvidence) {
  const coverage = group.source_coverage;
  const layout = sourceGroupColumns(group);
  if (!coverage || !layout || !evidence.blocked_after_tables.length || !evidence.input.captures.length) return;
  const { label, address, result, dataColumns } = layout;
  const { captures } = evidence.input;
  const pages = new Set(captures.map(table => table.url));
  if (pages.size !== captures.length || captures.some(table => !table.capture_complete
    || table.columns.length !== dataColumns.length || table.columns.some(column => !dataColumns.includes(column)))) return;
  const draft = value[group.key];
  let rows: string[][];
  if (orderedTextRows(draft, group.columns.length)) rows = draft;
  else {
    const projected = namedRowProjection(draft, [group.columns], false);
    if (!projected || !recordRows(draft)) return;
    rows = draft.map(row => projected.columns.map(column => row[column] as string));
  }
  const blocked = evidence.blocked_after_tables;
  const seen = new Set(rows.map(row => row[address]));
  if ([...seen].some(url => !url || !pages.has(url) && !blocked.some(boundary => boundary.url === url))) return;
  const labels = new Map<string, string>();
  for (const table of captures) {
    const matching = rows.filter(row => row[address] === table.url);
    const value = matching[0]?.[label];
    if (!value?.trim() || matching.length !== Math.max(table.rows, 1)
      || matching.some(row => row[label] !== value || row[result] !== (table.rows ? coverage.listed : coverage.empty)
        || !table.rows && dataColumns.some(name => row[group.columns.indexOf(name)] !== ''))) return;
    labels.set(table.url, value);
  }
  // Preserve the draft's order. The receipt proves missing boundaries follow
  // all captures, but cannot insert before a later boundary already in the draft.
  const firstMissing = blocked.findIndex(item => !seen.has(item.url));
  if (firstMissing < 0 || blocked.slice(firstMissing).some(item => seen.has(item.url))) return;
  const missing: string[][] = [];
  for (const item of blocked.slice(firstMissing)) {
    const source = labels.get(item.source_url);
    if (!source || pages.has(item.url)) return;
    missing.push(group.columns.map((_, i) => i === label ? source : i === address ? item.url : i === result ? coverage.blocked : ''));
  }
  return missing;
}

/** Build the form's source group directly from complete retained captures
 * and the observed access boundaries. No eligibility decisions are inferred. */
export function browserFormSourceRows(group: BrowserJsonRowGroup, ledger: NonNullable<BrowserTableEvidence['ledger']>) {
  const coverage = group.source_coverage, layout = sourceGroupColumns(group);
  if (!coverage?.include_all_rows || !layout || !ledger.tables.length) return;
  const { label, address, result, dataColumns } = layout;
  const staticCell = (value: string) => !/[{}]/u.test(value) && !value.startsWith('$');
  if (ledger.tables.some(table => table.columns.length !== dataColumns.length
    || table.columns.some(column => !dataColumns.includes(column)) || !staticCell(table.title) || !staticCell(table.url))) return;
  const row = (title: string, url: string, status: string, records: boolean) => group.columns.map((column, i) =>
    i === label ? title : i === address ? url : i === result ? status : records ? '{{item[' + JSON.stringify(column) + ']}}' : '');
  const pipeline: BrowserDataOperation[] = [];
  const parts: Array<string | string[][]> = [];
  const titles = new Map(ledger.tables.map(table => [table.url, table.title]));
  let rows = 0;
  for (const table of ledger.tables) {
    rows += Math.max(1, table.rows);
    if (!table.rows) {
      parts.push([row(table.title, table.url, coverage.empty, false)]);
      continue;
    }
    const id = 'source_' + (pipeline.length + 1);
    pipeline.push({ transform: 'map', array: { data_ref: table.data_ref }, expression: row(table.title, table.url, coverage.listed, true), id });
    parts.push('$' + id);
  }
  for (const boundary of ledger.blocked) {
    const title = titles.get(boundary.source_url);
    if (title === undefined || !staticCell(boundary.url)) return;
    parts.push([row(title, boundary.url, coverage.blocked, false)]);
    rows++;
  }
  pipeline.push({ transform: 'flatten', array: parts, depth: 1 });
  const step: BrowserDataStep = { do: 'data', source: ledger.tables[0]!.data_ref, as: 'source_evidence', pipeline };
  if (parseBrowserDataStep(step).ok && JSON.stringify(step).length <= 2_500) return { step, rows };
}

export function prepareBrowserFormRows(draft: { value: string; data_ref: string },
  field: Pick<BrowserJsonRowsRecovery, 'page' | 'ref' | 'fill_step'>, contract: BrowserJsonRowInput,
  evidence?: BrowserTableEvidence) {
  const value = parseJson(draft.value);
  const groups = contract.named_arrays;
  if (!groups || !object(value) || Object.keys(value).length !== groups.length || groups.some(group => !Object.hasOwn(value, group.key))) return;
  const [ledger, ambiguous] = groups.filter(group => group.source_coverage !== undefined);
  const missing = ledger && !ambiguous && evidence ? missingSourceBoundaryRows(value, ledger, evidence) : undefined;
  const issues = namedJsonRowIssues(value, groups);
  if (!missing?.length && !issues.length) return;
  const { page, ref, fill_step } = field;
  const binding = { page, ref, fill_step, source: draft.data_ref, stage: 'before_fill' as const };
  const recovery = issues.length ? browserJsonRowsRecovery(draft.value, binding, contract)
    : { ...binding, groups: groups.map(({ key, columns }) => ({ key, columns, preserve: true as const })) };
  if (!recovery || recovery.groups.some(group => 'omitted_columns' in group && group.omitted_columns?.length)) return;
  const original = browserJsonRowsRepairStep(recovery);
  let step = original;
  if (ledger && missing?.length && original.pipeline) {
    const serialize = original.pipeline.at(-1);
    const input = serialize?.input;
    if (serialize?.transform !== 'json_stringify' || !object(input) || !Object.hasOwn(input, ledger.key)) return;
    step = { ...original, pipeline: [...original.pipeline.slice(0, -1),
      { transform: 'array.concat', array: input[ledger.key], other: missing, id: 'source_boundaries' },
      { ...serialize, input: { ...input, [ledger.key]: '$source_boundaries' } }] };
  }
  if (!parseBrowserDataStep(step).ok || JSON.stringify(step).length > 4_000) return;
  return { step, added_boundaries: missing?.length ?? 0, preserved_groups: recovery.groups.flatMap(group =>
    'preserve' in group && (!missing?.length || group.key !== ledger?.key) ? [group.key] : []) };
}

export const browserJsonRowsRepairDigest = (step: BrowserDataStep): string =>
  createHash('sha256').update(canonicalJSONStringify(step)).digest('hex');

const isAct = (call: ChatPriorToolCall): boolean => call.tier === 2
  && /^(?:recued-core|kitchen)\/act-on-web-page$/.test(call.tool_name)
  && object(call.result) && call.result.recipe_id === 'act-on-web-page';

const passive = (call: ChatPriorToolCall): boolean => {
  if (call.status !== 'ok' || !object(call.result) || call.result.success !== true) return false;
  if (isAct(call) && object(call.args)) {
    const parsed = parseBrowserActSteps(call.args.steps);
    return parsed.ok && parsed.steps.every(step => step.do === 'read');
  }
  const match = /^(?:recued-core|kitchen)\/(inspect-web-page|read-web-text|read-web-element)$/.exec(call.tool_name);
  return call.tier === 2 && match !== null && call.result.recipe_id === match[1];
};

/** Locate the acknowledged fill preceding a same-document submit. A
 * download wait can fail after that submit even without a separate check. */
export function confirmedJsonFill(steps: readonly BrowserActStep[], callPage: unknown, page: string, detail: BrowserFailureDetails,
  code: unknown, options: { rowSchemaRejected?: boolean;
    acknowledgedFill?: { step: number; page: string; ref?: string; selector?: string } } = {}) {
  const post = detail.post_action, progress = detail.batch_progress;
  if (!progress || !post || post.action_status !== 'acknowledged' || post.view_status !== 'fresh'
    || post.transition !== 'same_document' || post.current_page !== page || post.before_page !== page) return;
  const submit = steps[post.after_step - 1];
  if (!submit || !['click', 'submit', 'press'].includes(submit.do)
    || submit.page !== undefined && submit.page !== page || submit.url !== undefined) return;
  const failedCheck = detail.check_failure && post.check_status === 'failed';
  const failedDownload = code === 'INGREDIENT_ADAPTER_ALL_FAILED' && submit.do === 'click'
    && submit.download_wait !== undefined && progress.failed_step === post.after_step && !detail.completed_files?.length;
  const schemaRejection = options.rowSchemaRejected === true && code === 'DOM_CHECK_FAILED' && progress.failed_step === post.after_step;
  if (!failedCheck && !failedDownload && !schemaRejection) return;
  const acknowledged = (step: number) => progress.effects.some(effect => effect.step === step
    && effect.acknowledged > 0 && effect.acknowledged === effect.attempted);
  if (!acknowledged(post.after_step)) return;
  const before = steps.slice(0, post.after_step - 1);
  const position = before.findLastIndex(step => step.do === 'type');
  const fill = before[position];
  if (fill?.do !== 'type' || !progress.completed_steps.includes(position + 1)
    || !acknowledged(position + 1)) return;
  // A URL step or preceding table read can make the authored batch page ambiguous.
  // The acknowledged JSON fill identifies the actual document and control.
  const binding = options.acknowledgedFill;
  const acknowledgedTarget = schemaRejection && binding?.step === position + 1 && binding.page === page
    && (fill.ref !== undefined ? binding.ref === fill.ref : fill.selector !== undefined && binding.selector === fill.selector);
  // Literal text can only be recovered after the site rejected the row layout
  // and the Bridge confirmed the JSON field that received it.
  if (fill.value_from === undefined && (!acknowledgedTarget || typeof fill.value !== 'string'
    || fill.delivery === 'paste' || fill.secret !== undefined || fill.pick !== undefined)) return;
  const boundFill = acknowledgedTarget && fill.page === undefined;
  if (!boundFill && fill.page !== page && (fill.page !== undefined || fill.url !== undefined || callPage !== page
    || !before.slice(0, position).every(step => step.do === 'data'))) return;
  if (!before.slice(position + 1).every(step => step.do === 'data' || step.do === 'read' || step.do === 'wait')) return;
  return { fill, position, before };
}

type PendingJson = { text: string; receipts: BrowserCompletedData[] };

/** Ground the correction in the actual, still-current fill and the values
 * captured by its completed data steps. Passive rereads keep that evidence. */
const submittedJson = (calls: readonly ChatPriorToolCall[], page: string, ref: string): PendingJson | undefined => {
  const call = calls.findLast(call => !passive(call));
  if (!call || !isAct(call) || !object(call.args) || !object(call.result) || call.result.success !== false
    || !Array.isArray(call.result.errors)) return;
  const parsed = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!parsed.ok) return;
  for (const err of call.result.errors) {
    if (!object(err) || !object(err.source) || err.source.ingredient_slug !== 'dom-act') continue;
    const result = readBrowserFailure({ code: err.code, browser_failure: { slug: 'dom-act', details: err.details } });
    const detail = result?.details;
    const confirmation = detail && confirmedJsonFill(parsed.steps, call.args.page, page, detail, err.code);
    if (!detail || !confirmation || confirmation.fill.ref !== ref) continue;
    const { before, fill, position } = confirmation;
    const receipts = detail.completed_data?.filter(receipt => receipt.from === 'data' && receipt.step <= position
      && receipt.source_complete && !receipt.value_omitted) ?? [];
    const latest = before.slice(0, position).findLastIndex(step => step.do === 'data' && step.pipeline !== undefined) + 1;
    const recovery = detail.json_rows_recovery;
    const confirmedSource = recovery?.page === page && recovery.ref === ref && recovery.fill_step === position + 1
      ? recovery.source : undefined;
    const source = browserDataReferenceName(fill.value_from) === undefined ? fill.value_from : confirmedSource;
    const input = receipts.find(receipt => receipt.kind === 'string' && typeof receipt.value === 'string'
      && (source === BROWSER_DATA_LATEST_REF ? receipt.step === latest : receipt.data_ref === source));
    if (input && typeof input.value === 'string') {
      const computation = before[input.step - 1];
      if (computation?.do === 'data' && computation.pipeline?.at(-1)?.transform === 'json_stringify') {
        return { text: input.value, receipts };
      }
    }
  }
};

/** Build a read-only projection only when the stated heading order and the
 * completed, scoped data receipts account for the entire submitted value. */
export const repairBrowserJsonRows = (calls: readonly ChatPriorToolCall[], page: string, contract: BrowserJsonRowInput): BrowserDataStep | undefined => {
  const submitted = submittedJson(calls, page, contract.ref);
  if (!submitted) return;
  const value = parseJson(submitted.text);
  const wrapped = object(value);
  const entries = wrapped ? Object.entries(value) : [['rows', value] as const];
  if (!entries.length || entries.length > 4) return;
  const input: Array<[string, unknown]> = [];
  const pipeline: BrowserDataOperation[] = [];
  for (const [name, rows] of entries) {
    if (!name.length || name.length > 80 || ['constructor', '__proto__', 'prototype'].includes(name)) return;
    const observed = ordersFor(contract, wrapped ? name : undefined);
    if (contract.named_arrays && !observed.length) return;
    if (Array.isArray(rows) && rows.length === 0) { input.push([name, []]); continue; }
    if (!recordRows(rows)) return;
    const first = Object.keys(rows[0]!);
    const [columns, other] = observed.filter(order => first.length === order.length && order.every(key => first.includes(key)));
    if (!columns || other || rows.some(row => Object.keys(row).length !== columns.length || columns.some(k =>
      !Object.hasOwn(row, k) || typeof row[k] !== 'string'))) return;
    const matches = new Set(submitted.receipts.filter(receipt => receipt.kind === 'array'
      && isDeepStrictEqual(receipt.value, rows)).map(receipt => receipt.data_ref));
    const [ref] = matches;
    if (matches.size !== 1 || !ref) return;
    const id = 'ordered_' + String(pipeline.length + 1);
    pipeline.push({ transform: 'table.rows', array: { data_ref: ref }, columns, id });
    input.push([name, '$' + id]);
  }
  if (!pipeline.length) return;
  pipeline.push({ transform: 'json_stringify', input: wrapped ? Object.fromEntries(input) : input[0]![1] });
  return { do: 'data', pipeline };
};
