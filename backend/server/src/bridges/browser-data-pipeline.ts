import { isDeepStrictEqual } from 'node:util';
import { browserDataOutputName, browserDataSelection, browserFilterValueSelection, browserLiteralFilter, browserRateSelection, browserReportAppendGroups,
  browserReturnedTextFilterBranch, isBrowserActValuePath,
  isBrowserNumberFormat, isBrowserRankTransform, namespacedDataAlias } from '@recued/contracts';
import { BROWSER_DATA_PIPELINE_REFERENCE, BROWSER_DATA_REF, BROWSER_DATA_TRANSFORMS, BROWSER_ROW_LOOKUP_FORMS, BROWSER_ROW_LOOKUP_TEXT_KEY, browserConcatProjection, browserConvertedEnrichmentPipeline, browserDataAlias, browserDataExpressionError, browserDataReferenceName, CSV_JOIN_TYPES, CSV_TRANSFORM_ARGUMENT_VARIANTS, CSV_TRANSFORM_OPERATIONS, findUnstorableStrings, OPS, UNARY_OPS, parseBrowserJsonConcat, parseBrowserJsonDecode, parseBrowserJsonLookup, parseCsvTransformInput, isBrowserArrayMember, isBrowserDataLatest, isBrowserDataSchemaStep, isBrowserEnrichmentInputsStep, isBrowserFilterBranch, isBrowserGroupMembers, isBrowserJsonRowKey, isBrowserNumericReport, isBrowserObservedNumberFormat, isBrowserPositionalColumns,
  type BrowserActStep, type BrowserComparisonIssue, type BrowserDataFailure, type BrowserDataRanking, type BrowserDataOperation, type BrowserDataSchemaStep, type BrowserDataStep, type BrowserFilterBranch, type BrowserGroupMembers, type BrowserNumericReport, type BrowserPositionalColumns,
  type CsvTransformInput, type NamespaceStores } from '@recued/contracts';
import { getTransform, getTransformSchema, applyValueParam, getField, GROUP_BY_AGGREGATE_OPERATORS,
  type TransformFn, type TransformSchema } from '@recued/transforms';
import { operateCsvTable, type CsvJoinRename, type CsvTable, type CsvTableOperationResult } from '@recued/transforms/csv-toolkit.js';
import { canonicalJSONStringifyStrict } from '@recued/crypto/canonical-json';
import { createTransformContext } from '@recued/engine';
import { bindBrowserBatchData, browserBatchDataRef, type BrowserBatchDataBindings } from './browser-data-batch.js';
import { browserDateRangeSchema, selectBrowserDates } from './browser-data-dates.js';
import { browserDataHint } from './browser-data-hints.js';
import { browserCurrencyNote, browserCurrencyOutput, browserCurrencySchema, convertBrowserCurrency, observedBrowserRateBasis, selectBrowserRows, validateBrowserCurrency } from './browser-data-currency.js';
import { browserDataFailureError, browserGroupComparisonIssues, browserGroupedMapRepair, browserMissingMapInput, browserProjectionInput, browserQueryIssues,
  conditionalMapFields, missingDirectMapFields, type BrowserQueryIssue } from './browser-data-diagnostics.js';
import { browserIndexedProjectionBindings, browserJsonLookupValue, browserMapPositionColumns, browserMappedTableColumns, prepareBrowserItemExpression } from './browser-data-expressions.js';
import { bindJoinedProjection } from './browser-join-projection.js';
import { bindBrowserEnrichmentFields, browserDataField, browserDataFieldParams, browserFilter, browserFilterBoundsEvidence, browserFilterSelectedValue,
  isBrowserOrderedComparison, mapBrowserDataOperands, namePositionalEnrichment, reverseBrowserEnrichmentFields } from './browser-data-fields.js';
import { browserSiblingFilterIds, createBrowserDataFlow } from './browser-data-flow.js';
import { browserNumericSchema, executeBrowserNumeric, isBrowserCurrencyMarkerRepair, validateBrowserNumeric } from './browser-data-numeric.js';
import { BROWSER_DATA_LIMITS, browserDataError, browserDataJson, browserDataSourceIssues, collectionSourceCounts, completeUnscopedBrowserRead, createBrowserDataStore,
  browserDataDocumentsAtAddress, browserDataRows, browserLinkedRead, isBrowserDataDocumentAddress,
  type BrowserDataAccess, type BrowserDataSource, type BrowserDataStore, type BrowserDataValue, type BrowserJsonRowSources,
  type BrowserTableNextStep,
  type BrowserRowLinks } from './browser-data-store.js';

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const jsonRowMembers = (value: Record<string, unknown>, sourceOf: (rows: unknown[]) => string | undefined): BrowserJsonRowSources | undefined => {
  const members = Object.entries(value);
  if (members.length > 4) return;
  const sources = members.flatMap(([key, rows]) => {
    const ref = isBrowserJsonRowKey(key) && Array.isArray(rows) ? sourceOf(rows) : undefined;
    return ref === undefined ? [] : [[key, ref] as const];
  });
  if (sources.length) return Object.fromEntries(sources);
};
const allowed = new Set<string>(BROWSER_DATA_TRANSFORMS);
const groupAggregateOperators = new Set<unknown>(GROUP_BY_AGGREGATE_OPERATORS);
const dataRef = (v: unknown): v is { data_ref: string } => record(v) && Object.keys(v).length === 1 && typeof v.data_ref === 'string';
const tableKind = (name: string): CsvTransformInput['operation'] | undefined => {
  const kind = name.startsWith('table.') ? name.slice(6) : '';
  return CSV_TRANSFORM_OPERATIONS.find(op => op === kind);
};
const browserTableInput = (kind: CsvTransformInput['operation'], options: Record<string, unknown>) => {
  const args: Record<string, unknown> = { ...options, source: 'file:browser-data', operation: kind,
    ...(['join', 'concat', 'diff'].includes(kind) ? { other_source: 'file:browser-data-other' } : {}) };
  if (kind !== 'join') return parseCsvTransformInput(args);
  const { on, how, suffixes, ...join } = args;
  if (on !== undefined) {
    if (join.left_keys !== undefined || join.right_keys !== undefined) throw new Error('table.join uses on or left_keys and right_keys');
    join.left_keys = join.right_keys = typeof on === 'string' ? [on] : on;
  }
  if (how !== undefined) {
    if (join.join_type !== undefined) throw new Error('table.join uses how or join_type');
    join.join_type = how;
  }
  const spec = parseCsvTransformInput(join);
  if (suffixes === undefined) return spec;
  if (join.right_prefix !== undefined) throw new Error('table.join uses suffixes or right_prefix');
  if (!Array.isArray(suffixes) || suffixes.length !== 2 || suffixes.some(suffix =>
    typeof suffix !== 'string' || suffix.length > 64 || findUnstorableStrings(suffix, { limit: 1 }).length > 0)) {
    throw new Error('table.join suffixes needs two text suffixes of at most 64 characters');
  }
  return { ...spec, suffixes: [suffixes[0], suffixes[1]] as readonly [string, string] };
};
const operationSchema = (name: string): TransformSchema | undefined => {
  if (name === 'date_range') return browserDateRangeSchema;
  if (name === 'currency_convert') return browserCurrencySchema;
  if (name === 'table.rows') return { array: { type: 'array', required: true }, columns: { type: 'array', required: true } };
  if (name === 'array.concat') return { array: { type: 'array', required: true }, other: { type: 'array', required: true }, dedupe_by: { type: 'array' } };
  const schema = browserNumericSchema(name, getTransformSchema(name));
  if (schema && (name === 'map' || name === 'project' || name === 'json_stringify')) return { ...schema, lookup_sources: { type: 'array' } };
  return schema && name === 'filter'
    ? { ...schema, other_field: { type: 'string' }, value_from: { type: 'object' }, format: { type: 'object' } } : schema;
};
export const browserDataValidationSchema = (error: unknown): BrowserDataSchemaStep | undefined => record(error)
  && isBrowserDataSchemaStep(error.browser_data_schema_step) ? error.browser_data_schema_step : undefined;

const browserDataParameterError = (transform: string, message: string) => Object.assign(browserDataError(message), {
  browser_data_parameter_schema: { do: 'data', describe: [transform] },
});
export const browserDataParameterSchema = (error: unknown): BrowserDataSchemaStep | undefined => record(error)
  && isBrowserDataSchemaStep(error.browser_data_parameter_schema) ? error.browser_data_parameter_schema : undefined;
// map.apply deliberately excludes collection/object transforms because its
// per-item `field` would collide with their own field parameter. A whole-data
// pipeline has no such collision: use the schema's existing container slot.
const dataInputParam = (name: string): string | undefined => {
  if (tableKind(name)) return 'array';
  const schema = operationSchema(name) ?? {};
  return [applyValueParam(name), 'array', 'source', 'object', 'date', 'event', 'values', 'value', 'count']
    .find(key => Object.hasOwn(schema, key));
};
const checkParams = (name: string, params: Record<string, unknown>, runtime: boolean): void => {
  const schema = operationSchema(name);
  if (!schema) throw browserDataError(`no registered schema for ${name}`);
  const apply = name === 'map' && typeof params.apply === 'string' ? operationSchema(params.apply) : undefined;
  const accepted = new Set([...Object.keys(schema), ...Object.keys(apply ?? {})]);
  for (const key of Object.keys(params)) if (!accepted.has(key)) {
    throw browserDataParameterError(name, `${name} does not take ${key}; use data.describe for its parameters`);
  }
  for (const [key, definition] of Object.entries(schema)) {
    // The apply target owns the format. Numeric and date formats have different types.
    const def = key === 'format' ? apply?.format ?? definition : definition;
    const value = params[key];
    const injected = key === dataInputParam(name);
    if (value === undefined) {
      if (def.required && (runtime || !injected)) throw browserDataParameterError(name, `${name} requires ${key}`);
      continue;
    }
    if (!runtime && (typeof value === 'string' && /^\$[a-zA-Z]/.test(value) || dataRef(value))) continue;
    if (!runtime && name === 'enrich_by' && key === 'with' && browserDataSelection(value)) continue;
    const valid = def.type === 'any' || def.type === undefined || def.type === 'array' && Array.isArray(value)
      || def.type === 'object' && record(value) || def.type !== 'array' && def.type !== 'object' && typeof value === def.type;
    if (!valid || def.enum && !def.enum.includes(String(value))) {
      const error = browserDataParameterError(name, `${name}.${key} has the wrong type or choice; use data.describe`);
      if (runtime && def.type === 'array' && record(value)) Object.assign(error, { browser_array_parameter: key });
      throw error;
    }
  }
  if (name === 'currency_convert') validateBrowserCurrency(params, runtime);
  if (name === 'sort' && Array.isArray(params.fields)) {
    const fields = params.fields;
    if (fields.some(field => typeof field === 'string' ? !field.length
      : !record(field) || typeof field.field !== 'string' || !field.field.length
        || field.direction !== undefined && field.direction !== 'asc' && field.direction !== 'desc')) {
      throw browserDataParameterError('sort', 'sort.fields needs exact column names or objects with field and an optional asc or desc direction');
    }
    if (runtime) params.fields = fields.map(field => typeof field === 'string' ? { field, direction: params.direction ?? 'asc' } : field);
  }
  if (name === 'table.rows' && (!Array.isArray(params.columns) || params.columns.length < 1 || params.columns.length > 128
    || new Set(params.columns).size !== params.columns.length
    || !params.columns.every(column => typeof column === 'string' && column.length > 0 && column.length <= 160))) {
    throw browserDataError('table.rows needs 1-128 unique column names in the requested order');
  }
  if (name === 'array.concat' && params.dedupe_by !== undefined) {
    const keys = params.dedupe_by;
    if (!Array.isArray(keys) || keys.length < 1 || keys.length > 32 || new Set(keys).size !== keys.length
      || keys.some(key => typeof key !== 'string' || !key.trim() || key.length > 160
        || ['__proto__', 'constructor', 'prototype'].includes(key)))
      throw browserDataError('array.concat dedupe_by needs 1-32 distinct literal field names');
  }
  if (name === 'filter' || name === 'find' || name === 'partition') {
    if (name === 'filter' && params.format !== undefined && Array.isArray(params.conditions)) {
      throw browserDataError('filter with conditions puts format inside each ordered condition');
    }
    const conditions = Array.isArray(params.conditions) ? params.conditions : [params];
    if (!conditions.length || conditions.length > 40 || conditions.some(c => !record(c) || typeof c.field !== 'string'
      || !OPS.has(c.operator as never))) throw browserDataError(`${name} needs field/operator/value or valid conditions`);
    for (const condition of conditions) {
      if (record(condition) && condition.format !== undefined && (name !== 'filter'
        || !isBrowserOrderedComparison(condition.operator) || !isBrowserNumberFormat(condition.format))) {
        throw browserDataParameterError('filter', 'filter format needs an ordered condition and an explicit number, currency or percent format. '
          + 'For inferred display conversion, apply to_number to a scalar field before filtering. Then compare its output_field as a number without format.');
      }
      if (record(condition) && Object.hasOwn(condition, 'value_from') && (name !== 'filter' || runtime
        || UNARY_OPS.has(condition.operator as never) || Object.hasOwn(condition, 'value') || Object.hasOwn(condition, 'other_field')
        || !browserFilterValueSelection(condition.value_from))) {
        throw browserDataError('filter value_from needs a row selection and a comparison operator without value');
      }
      if (!record(condition) || condition.other_field === undefined) continue;
      const peer = condition.other_field;
      if (name !== 'filter' || UNARY_OPS.has(condition.operator as never) || Object.hasOwn(condition, 'value')
        || typeof peer !== 'string' || !peer.trim() || peer.length > 160
        || ['__proto__', 'constructor', 'prototype'].includes(peer))
        throw browserDataError('filter other_field needs a literal column and a comparison operator without value');
    }
  }
  if (runtime && name === 'join' && Array.isArray(params.array) && params.array.some(record))
    throw browserDataError('join cannot join object rows. Use pluck with the observed field before join, or json_stringify for structured output');
  if (name === 'map' && params.expression === undefined && params.apply === undefined) throw browserDataError('map needs expression or apply');
  if (name === 'map' && params.expression !== undefined && params.apply !== undefined) throw browserDataError('map chooses expression or apply, not both');
  if (name === 'map' && typeof params.apply === 'string') {
    if (typeof params.output_field !== 'string' || !params.output_field.trim()) throw browserDataParameterError('map',
      'map.apply requires output_field for each computed value. To update the selected column in the result rows, set output_field to the same name as field.');
    if (!apply || !Object.hasOwn(apply, applyValueParam(params.apply))) throw browserDataError(`map.apply cannot receive an item for ${params.apply}; use {transform:"${params.apply}",...} as a separate pipeline operation. Scalar apply targets include split, replace (literal), trim and to_number; describe returns their parameters`);
    const { array: _array, apply: _apply, output_field: _output, field: _field, ...child } = params;
    checkParams(params.apply, child, false);
  }
  validateBrowserNumeric(name, params);
  if (name === 'flatten' && params.depth !== undefined && (!Number.isSafeInteger(params.depth) || Number(params.depth) < 0 || Number(params.depth) > 16))
    throw browserDataError('flatten.depth must be 0-16');
  if ((name === 'chunk' && (Number(params.size) < 1 || !Number.isSafeInteger(params.size)))
    || name === 'slice' && [params.start, params.end].some(n => n !== undefined && !Number.isSafeInteger(n))) throw browserDataError(`${name} needs bounded integer positions`);
  if (name === 'group_by' && params.aggregate !== undefined && (!record(params.aggregate)
    || Object.values(params.aggregate).some(spec => !record(spec) || !groupAggregateOperators.has(spec.operator)
      || spec.field !== undefined && typeof spec.field !== 'string'
      || (spec.operator === 'distinct' || spec.operator === 'count_distinct' || spec.operator === 'values' && spec.field !== undefined)
        && (typeof spec.field !== 'string' || !spec.field.trim())
      || Object.keys(spec).some(key => key !== 'operator' && key !== 'field')))) {
    throw browserDataError('group_by.aggregate names output fields with {operator:' + GROUP_BY_AGGREGATE_OPERATORS.join('/')
      + ',field?}. distinct and count_distinct require a nonempty field; values can return whole rows');
  }
};

/** Static validation is invoked before any browser effect in the batch. Values
 * that depend on a read are validated again after local reference resolution. */
export const validateBrowserDataStep = (step: BrowserDataStep, access?: { store: BrowserDataStore; scope: BrowserDataAccess },
  batch?: BrowserBatchDataBindings<true>, observedInputField?: (ref: string, field: string) => boolean): void => {
  const name = browserDataReferenceName(step.source);
  if (name !== undefined) browserBatchDataRef(batch, name);
  const source = name === undefined && step.source && !isBrowserDataLatest(step.source) && access
    ? access.store.read(access.scope, step.source) : undefined;
  const projectedMembers = new Map<string, string | null>();
  const checkOperandAlias = (operand: string) => {
    const ref = step.source;
    if (!batch?.has(operand) && ref && BROWSER_DATA_REF.test(ref)
      && (source ? record(source.value) && Object.hasOwn(source.value, operand) : observedInputField?.(ref, operand))) {
      throw browserDataError(`$${operand} has no binding here. Keep data.source ${JSON.stringify(ref)}. Use $input.${operand} to access the observed field in that source.`);
    }
    const project = projectedMembers.get(operand);
    if (!batch?.has(operand) && project) {
      throw browserDataError(`$${operand} has no binding here. Use $${project}.${operand} to access the field in the earlier object.`);
    }
    browserBatchDataRef(batch, operand);
  };
  const flow = createBrowserDataFlow(source?.descriptor.kind);
  const seen = new Set(['input']);
  const local = new Set(step.pipeline?.map(op => op.id));
  for (const op of step.pipeline ?? []) {
    try {
      const { id, transform, ...params } = op;
      if (transform === 'map' || transform === 'project') {
        const error = browserDataExpressionError(params.expression);
        if (error) throw browserDataError(error);
        prepareBrowserItemExpression(params.expression);
      }
      const references = (value: unknown): void => {
        if (typeof value === 'string') {
          const name = BROWSER_DATA_PIPELINE_REFERENCE.exec(value)?.[2];
          if (name !== undefined && !seen.has(name)) {
            const dependency = browserDataReferenceName(value);
            if (dependency !== undefined && !local.has(name)) checkOperandAlias(dependency);
            else throw browserDataError('pipeline references must name input or an earlier operation id in this same pipeline');
          }
        } else if (dataRef(value)) {
          if (isBrowserDataLatest(value.data_ref)) {
            throw browserDataError(`${transform} operand uses ${JSON.stringify(value.data_ref)} as a data_ref.`
              + ' Use $name for an earlier named result or {data_ref} with the exact returned reference.'
              + ' Use latest in data.source to select the latest result in this batch.');
          }
          const name = browserDataReferenceName(value.data_ref);
          if (name && !local.has(name.split('.')[0])) checkOperandAlias(name);
          else if (access) access.store.read(access.scope, value.data_ref);
        }
        else if (Array.isArray(value)) value.forEach(references);
        else if (record(value)) Object.values(value).forEach(references);
      };
      mapBrowserDataOperands(transform, params, value => { references(value); return value; });
      const kind = tableKind(transform);
      if (kind) {
        const { array, other: _other, ...options } = params;
        if (array !== undefined && !Array.isArray(array) && !dataRef(array)
          && !(typeof array === 'string' && BROWSER_DATA_PIPELINE_REFERENCE.test(array))) {
          throw browserDataError(`${transform}.array needs rows, an earlier pipeline reference or a retained data_ref`);
        }
        try { browserTableInput(kind, options); }
        catch (error) { throw browserDataError(error instanceof Error ? error.message : 'invalid table operation'); }
        if (['join', 'concat', 'diff'].includes(kind) && params.other === undefined) throw browserDataError(`${transform} needs other: {data_ref} or an earlier pipeline reference`);
      } else checkParams(transform, params, false);
      const input = dataInputParam(transform);
      flow(op, input, kind ? 'array' : input ? operationSchema(transform)?.[input]?.type : undefined);
      if (id && transform === 'project' && record(params.object) && !dataRef(params.object)
        && (params.expression === undefined || params.expression === '{{item}}')) {
        for (const field of Object.keys(params.object)) {
          projectedMembers.set(field, projectedMembers.has(field) ? null : id);
        }
      }
      if (id) seen.add(id);
    } catch (error) {
      const wrapped = error instanceof Error ? error : browserDataError('invalid operation parameters');
      throw Object.assign(wrapped, { browser_data_schema_step: { do: 'data', describe: op.transform === 'project' ? ['project', 'map']
        : op.transform === 'concat' ? ['concat', 'table.concat'] : [op.transform] } });
    }
  }
};

/** A checked alternative for known input shapes and same-column data flow.
 * Keep the caller's source, predicates and expressions. The caller still
 * chooses whether the alternative matches the requested work. */
export const browserDataParameterRepair = (step: BrowserDataStep, batch?: BrowserBatchDataBindings<true>): BrowserDataStep | undefined => {
  if (!step.pipeline) return;
  const flow = createBrowserDataFlow();
  let changed = false;
  const pipeline = step.pipeline.map((original, index, operations) => {
    let op = original;
    const next = operations[index + 1];
    const field = op.field;
    // The following scalar map reads this exact column from these result rows.
    if (op.transform === 'map' && typeof op.apply === 'string' && op.expression === undefined && op.output_field === undefined
      && typeof field === 'string' && field.trim() && field.length <= 160 && !/[.\[\]]/u.test(field)
      && !['__proto__', 'constructor', 'prototype'].includes(field)
      && next?.transform === 'map' && typeof next.apply === 'string' && next.field === field
      && (next.array === undefined || op.id !== undefined && next.array === '$' + op.id)) {
      op = { ...op, output_field: field };
      changed = true;
    }
    const expressionMap = op.transform === 'map' && op.expression !== undefined && op.apply === undefined;
    if ((op.transform === 'sort' || expressionMap || op.transform === 'project')
      && Object.hasOwn(op, 'input') && !Object.hasOwn(op, 'array') && !Object.hasOwn(op, 'object')) {
      const kind = flow.inputKindOf(op, 'input');
      if (kind === 'array' || op.transform === 'project' && kind === 'object') {
        const { input, ...rest } = op;
        op = { ...rest, ...(kind === 'array' ? { transform: op.transform === 'project' ? 'map' : op.transform, array: input } : { object: input }) };
        changed = true;
      }
    }
    if (op.transform === 'project' && !Object.hasOwn(op, 'input') && !Object.hasOwn(op, 'array')
      && flow.inputKindOf(op, 'object') === 'array') {
      const { object, ...rest } = op;
      op = { ...rest, transform: 'map', ...(object !== undefined ? { array: object } : {}) }; changed = true;
    }
    flow(op, dataInputParam(op.transform), undefined);
    return op;
  });
  if (!changed) return;
  const candidate = { ...step, pipeline };
  try { validateBrowserDataStep(candidate, undefined, batch); return candidate; } catch { return; }
};

/** Translate explicit operand names and a single nested row preparation into
 * the existing pipeline syntax. The caller checks the entire data-only retry. */
export function browserDataSyntaxRepair(step: BrowserDataStep): BrowserDataStep | undefined {
  if (!step.pipeline?.length) return;
  const pipeline: BrowserDataOperation[] = [];
  const flow = createBrowserDataFlow();
  const append = (op: BrowserDataOperation) => {
    flow(op, dataInputParam(op.transform), undefined);
    pipeline.push(op);
  };
  let changed = false;
  for (const original of step.pipeline) {
    let op = original;
    if (op.transform === 'map' && op.expression !== undefined && op.apply === undefined
      && Array.isArray(op.pipeline) && op.pipeline.length === 1) {
      const [rows] = op.pipeline;
      if (record(rows) && rows.transform === 'table.rows' && Array.isArray(rows.columns)
        && Object.keys(rows).every(key => key === 'transform' || key === 'columns')) {
        const { array, pipeline: _inner, ...map } = op;
        append({ transform: 'table.rows', columns: rows.columns, ...(array === undefined ? {} : { array }) });
        op = map as BrowserDataOperation;
      }
    }
    if (op.transform === 'table.join' && Object.hasOwn(op, 'keys')
      && !['on', 'left_keys', 'right_keys'].some(key => Object.hasOwn(op, key))) {
      const { keys, ...join } = op;
      op = { ...join, on: keys };
    }
    if (op.transform === 'project' && op.expression === undefined && record(op.object) && !dataRef(op.object)
      && !Object.hasOwn(op, 'input') && !Object.hasOwn(op, 'array')) {
      op = { ...op, expression: '{{item}}' };
    }
    if (op.transform === 'array.concat') {
      if (Object.hasOwn(op, 'input') && !Object.hasOwn(op, 'array')) {
        const { input, ...concat } = op;
        op = { ...concat, array: input };
      }
      if (Object.hasOwn(op, 'other') && flow.inputKindOf(op, 'other') === 'object') op = { ...op, other: [op.other] };
    }
    changed ||= op !== original;
    append(op);
  }
  if (changed) return { ...step, pipeline };
}

const tableColumns = (rows: Record<string, unknown>[]): string[] => [...new Set(rows.flatMap(row => Object.keys(row)))];
const tableCell = (cell: unknown): string => {
  if (cell === undefined || cell === null) return '';
  if (!['string', 'number', 'boolean'].includes(typeof cell)) throw browserDataError('table cells must be scalar; use map/pluck for nested JSON');
  return String(cell);
};
const toTable = (value: unknown, declaredColumns: readonly string[] | undefined, emptyColumns: readonly string[], operand: 'array' | 'other',
  positions: BrowserPositionalColumns | undefined): CsvTable => {
  const shapeError = () => browserDataError('table ' + operand + ' needs object rows or positional rows with proven column names. Use the named capture or an exact column projection.');
  if (!Array.isArray(value)) throw shapeError();
  if (positions) {
    if (!positions.every((name): name is string => name !== null) || new Set(positions).size !== positions.length)
      throw browserDataError('table ' + operand + ' has missing or repeated positional column names. Use the named capture or a projection with distinct column names.');
    const columns = [...positions];
    const rows = value.map(row => {
      if (!Array.isArray(row) || row.length !== columns.length) throw shapeError();
      return row.map(tableCell);
    });
    return { columns, rows };
  }
  if (value.some(row => !record(row))) throw shapeError();
  const columns = declaredColumns ? [...declaredColumns] : value.length ? tableColumns(value) : [...emptyColumns];
  if (!columns.length || columns.length > 128) throw browserDataError('table operations need 1-128 named columns');
  return { columns, rows: value.map(row => columns.map(column => tableCell(row[column]))) };
};
type BrowserJoinCoverage = {
  join_type: 'inner' | 'left';
  left_rows_omitted: number;
  right_rows_omitted: number;
};
const browserJoinCoverage = (spec: CsvTransformInput, result: CsvTableOperationResult): BrowserJoinCoverage | undefined => {
  if (spec.operation !== 'join' || spec.join_type === 'full') return;
  const left_rows_omitted = spec.join_type === 'inner' ? result.counts.unmatched_left ?? 0 : 0;
  const right_rows_omitted = result.counts.unmatched_right ?? 0;
  if (left_rows_omitted || right_rows_omitted) return { join_type: spec.join_type, left_rows_omitted, right_rows_omitted };
};
const tableRecords = (table: CsvTable) =>
  table.rows.map(row => Object.fromEntries(table.columns.map((column, i) => [column, row[i]])));
const sameColumns = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every(column => right.includes(column));

const tableOperation = (name: CsvTransformInput['operation'], value: unknown, params: Record<string, unknown>,
  tableSchema: (operand: unknown) => readonly string[] | undefined,
  positionalSchema: (operand: unknown) => BrowserPositionalColumns | undefined): CsvTableOperationResult & { join_coverage?: BrowserJoinCoverage } => {
  const { other, ...options } = params;
  // Preserve a captured empty table's own headers. Untyped empty arrays keep
  // the legacy fallback to the paired table where one is available.
  const otherPositions = positionalSchema(other);
  const otherColumns = tableSchema(other) ?? otherPositions?.filter((name): name is string => name !== null)
    ?? (Array.isArray(other) ? [...new Set(other.flatMap(row => record(row) ? Object.keys(row) : []))] : []);
  const left = toTable(value, tableSchema(value), otherColumns, 'array', positionalSchema(value));
  const right = other === undefined ? undefined : toTable(other, tableSchema(other), left.columns, 'other', otherPositions);
  const spec = browserTableInput(name, options);
  // Refuse expansion before the canonical CSV engine allocates a cartesian join.
  if (spec.operation === 'join' && right && spec.duplicates === 'all') {
    const indexes = (table: CsvTable, keys: string[]) => keys.map(key => {
      const i = table.columns.indexOf(key); if (i < 0) throw browserDataError(`join column ${key} is absent`); return i;
    });
    const li = indexes(left, spec.left_keys), ri = indexes(right, spec.right_keys), counts = new Map<string, number>();
    for (const row of right.rows) { const key = JSON.stringify(ri.map(i => row[i])); counts.set(key, (counts.get(key) ?? 0) + 1); }
    let size = spec.join_type === 'full' ? right.rows.length : 0;
    for (const row of left.rows) {
      size += Math.max(spec.join_type === 'inner' ? 0 : 1, counts.get(JSON.stringify(li.map(i => row[i]))) ?? 0);
      if (size > BROWSER_DATA_LIMITS.rows) throw browserDataError('join would exceed the row limit');
    }
  }
  if (spec.operation === 'concat' && right && left.rows.length + right.rows.length > BROWSER_DATA_LIMITS.rows) throw browserDataError('concatenation would exceed the row limit');
  let result: CsvTableOperationResult;
  try {
    result = operateCsvTable(left, spec, right);
  } catch (error) {
    if (error instanceof Error && spec.operation === 'concat' && spec.schema === 'strict' && right
      && !sameColumns(left.columns, right.columns)) Object.assign(error, { browser_concat_schema: true });
    if (!(error instanceof Error) || spec.operation !== 'join' || !right
      || options.suffixes !== undefined || options.right_prefix !== undefined) throw error;
    const leftNames = new Set(left.columns);
    const collides = (prefix: string) => right.columns.some(column => leftNames.has(prefix + column));
    if (!collides(spec.right_prefix)) throw error;
    let index = 2;
    let right_prefix = spec.right_prefix + index + '_';
    while (collides(right_prefix)) right_prefix = spec.right_prefix + ++index + '_';
    const alternative = { ...spec, right_prefix };
    try {
      // Check the alternative against the same inputs and output limits.
      const checked = operateCsvTable(left, alternative, right);
      browserDataJson(tableRecords(checked.table));
      Object.assign(error, { browser_join_right_prefix: right_prefix, browser_checked_join: {
        columns: checked.table.columns, renames: checked.join_renames ?? [], coverage: browserJoinCoverage(alternative, checked),
      } });
    } catch { throw error; }
    throw error;
  }
  const join_coverage = browserJoinCoverage(spec, result);
  return join_coverage ? { ...result, join_coverage } : result;
};

/** Browser data is JSON and each operation clones its input. Identity
 * cannot match equal rows from distinct captures or pipeline branches. */
const uniqueBrowserValues: TransformFn = (params, context) => {
  if (params.field !== undefined || params.keys !== undefined) return getTransform('unique')!(params, context);
  const seen = new Set<string>();
  return (params.array as unknown[]).filter(value => {
    const key = canonicalJSONStringifyStrict(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const concatBrowserArrays: TransformFn = (params, context) => {
  const { array, other, dedupe_by } = params;
  if (!Array.isArray(array) || !Array.isArray(other)) throw browserDataError('array.concat needs two arrays');
  const combined = array.concat(other);
  return dedupe_by === undefined ? combined : getTransform('unique')!({ array: combined, keys: dedupe_by }, context);
};

const scalarRowCell = (cell: unknown) => {
  if (cell === null || typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean') return cell;
  throw browserDataError('table.rows requires scalar cells');
};

const positionalTableRows = (params: Record<string, unknown>, positions: BrowserPositionalColumns | undefined): unknown => {
  const columns = params.columns as string[];
  const rows = params.array as unknown[];
  if (positions && Array.isArray(rows[0])) {
    const indexes = columns.map(column => {
      const index = positions.indexOf(column);
      if (index < 0) throw browserDataError(`table.rows column ${JSON.stringify(column)} is absent`);
      if (index !== positions.lastIndexOf(column)) throw browserDataError(`table.rows column ${JSON.stringify(column)} identifies more than one position`);
      return index;
    });
    return rows.map(row => {
      if (!Array.isArray(row) || row.length !== positions.length) throw browserDataError('table.rows needs cell arrays matching the retained column order');
      return indexes.map(index => scalarRowCell(row[index]));
    });
  }
  return rows.map(row => {
    if (!record(row)) throw browserDataError('table.rows requires named object rows');
    return columns.map(column => {
      if (!Object.hasOwn(row, column)) throw browserDataError(`table.rows column ${JSON.stringify(column)} is absent`);
      return scalarRowCell(row[column]);
    });
  });
};

// These operations select or reorder whole rows, preserving their layout.
const preservesRowLayout = new Set(['filter', 'date_range', 'sort', 'slice', 'unique']);

/** A map emits one value per input row. Selection and ordering operations
 * must return the actual rows passed into the transform. */
const transformedRowLinks = (transform: string, links: BrowserRowLinks | undefined,
  operands: unknown, output: unknown): BrowserRowLinks | undefined => {
  if (!links || !Array.isArray(operands) || operands.length !== links.addresses.length
    || !Array.isArray(output) || !output.length || !output.every(record)) return;
  if (transform === 'map') return output.length === operands.length ? links : undefined;
  if (!preservesRowLayout.has(transform)) return;
  const byRow = new Map(operands.map((row, index) => [row, links.addresses[index]]));
  const addresses = output.map(row => byRow.get(row));
  if (addresses.every(address => address !== undefined)) return { field: links.field, addresses };
};

export const describeBrowserData = (names: readonly string[]): Record<string, unknown> => {
  if (!names.length) return { transforms: BROWSER_DATA_TRANSFORMS, note: 'Use data.describe with up to six names for parameters. Pure transforms use their existing recipe parameters. Input is injected automatically; $input and named earlier outputs support branches. table.* uses scalar-cell table operations; other takes {data_ref} or a prior output.' };
  const schemas = Object.fromEntries(names.map(name => {
    const schema = operationSchema(name);
    const ranksRows = isBrowserRankTransform(name);
    const parameters = ranksRows ? { ...schema, conditions: { type: 'array' }, mode: { type: 'string', enum: ['all', 'any'] } } : schema;
    const kind = tableKind(name);
    const tableSchema = kind ? JSON.parse(JSON.stringify(CSV_TRANSFORM_ARGUMENT_VARIANTS[kind])) as {
      required: string[]; properties: Record<string, unknown>; oneOf?: Array<{ required: string[] }>;
    } : undefined;
    if (tableSchema) {
      delete tableSchema.properties.other_source; delete tableSchema.properties.other_delimiter;
      tableSchema.required = tableSchema.required.map(key => key === 'other_source' ? 'other' : key);
      tableSchema.properties.array = { description: 'Optional input rows. Use an earlier $id or {data_ref:"data:…"} to select a branch.' };
      if (['join', 'concat', 'diff'].includes(kind!)) tableSchema.properties.other = { description:
        'An exact retained data_ref, {data_ref:"data:…"}, $input, or an earlier named output.' };
      if (kind === 'join') {
        tableSchema.required = ['other'];
        tableSchema.oneOf = [{ required: ['on'] }, { required: ['left_keys', 'right_keys'] }];
        tableSchema.properties.on = { anyOf: [{ type: 'string' }, tableSchema.properties.left_keys],
          description: 'One key column or an ordered list of key columns with the same names in both tables.' };
        tableSchema.properties.how = { type: 'string', enum: CSV_JOIN_TYPES, description: 'Alternative to join_type.' };
        tableSchema.properties.right_prefix = { type: 'string', default: 'right_', description: 'Prefix for every right-hand column.' };
        tableSchema.properties.suffixes = { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', maxLength: 64 },
          description: 'Left and right suffixes for overlapping non-key names. A shared key appears once. Use in place of right_prefix.' };
      }
    }
    return [name, kind ? { parameters: tableSchema, note: kind === 'join'
      ? 'With array omitted, join the preceding rows. Each right column, including the key, receives right_prefix. Use a distinct prefix for each chained right source. Unmatched outer cells are empty text. Rows need exact column names.'
      : 'With array omitted, input is the preceding value. Cells are processed as text; decimal comparison is explicit.' }
      : { parameters, automatic_input: dataInputParam(name) ?? null,
        ...(name === 'map' ? { note: 'map takes array rows. Put templates in expression. Quoted item["Column Name"] accesses an exact key. '
          + BROWSER_ROW_LOOKUP_FORMS + ' ' + BROWSER_ROW_LOOKUP_TEXT_KEY + ' Lookup reads a unique match. Known positional_columns retain their exact lookup names after projection. A missing match gives null. Use lookup results as scalar operands in comparisons and branches. Use {{item.a !== item.b ? "changed" : ""}} or if ... then ... else ... with optional end. Scalar branches can contain nested conditionals and only the selected branch is evaluated. Literal-text branches use {{if item.a === "yes"}}Match{{else}}{{end}}. Conditional tests accept existing scalar fields and comparisons, with &&/and or ||/or and parentheses. Ordered comparisons accept 24-hour clock strings (H:MM or HH:MM, seconds optional) on both sides. An expression such as {{if item.ready then Number(item.new) - Number(item.old) else null}} returns a number or null. {{item.a ?? item.b}} replaces null or missing while preserving zero, false and empty text. {{item.a || item.b}} uses the next scalar when the preceding value is missing or falsy. apply requires output_field. For currency or percent with apply:"to_number" declare format. Invalid values fail unless on_invalid:"null" is explicit.' }
          : name === 'project' ? { note: 'project reshapes one object. To make one result from chosen array rows, put explicit zero-based paths such as {{input[0].Value}} in expression. For stable row identity, use {{lookup($input,"Key","observed value").Value}} in an assembly object. Use map to reshape every row. The preceding result is the automatic input.' }
          : name === 'json_stringify' ? { note: 'Omit input to serialize the preceding operation’s output. In input, $id selects an earlier value and $input selects the starting dataset. '
            + 'Use {{lookup($rows,0)}} for a row at a zero-based index or {{lookup($rows,"Key","observed value").Field}} for a field on an exact unique match.' }
          : name === 'table.rows' ? { note: 'Project named objects or retained cell arrays with positional_columns into the requested column order. Original scalar values are preserved.' }
          : name === 'date_range' ? { note: 'Use first, on an original complete table or collection. Omit array. Choose the exact date field and format, YYYY-MM-DD from and to days, and both include_from and include_to. For YY supply century such as 2000. ISO_UTC uses the UTC day of a timestamp ending in Z. MMM uses English month abbreviations. Every row must parse. Set require_all:true to reject any date outside the interval. Otherwise keep only matching rows in order.' }
          : name === 'filter' ? { note: 'Use exact column names on named or positional rows. value compares against a literal and other_field compares columns on the same row. Use value_from:{source:{data_ref},where:[{field,operator:"equal",value}],field} to compare against one unique row in another complete capture. Ordered comparisons accept 24-hour times (H:MM or HH:MM, seconds optional). For formatted numeric text set format:{style,decimal?,group?,unit?} on the ordered condition and use a numeric threshold. An empty decimal means whole numbers. Use mode:"all" for both bounds of an interval and mode:"any" when either comparison is sufficient. Rows stay in input order.' }
          : name === 'group_by' ? { note: 'Use exact column names on named rows or ordered rows with positional_columns. group_as renames the grouping column. '
            + 'aggregate maps output names to {operator:' + GROUP_BY_AGGREGATE_OPERATORS.join('/') + ',field?}. '
            + 'values keeps ordered members (whole rows when field is omitted). distinct and count_distinct use exact typed scalar values, including explicit null. '
            + 'An absent field fails. Use map.apply:"join" on a list field to format it.' }
          : name === 'enrich_by' ? { note: 'Pair rows by key using field names or the retained column order. with accepts the right dataset or {source,where:[{field,operator:"equal",value}]}. with_key defaults to key, and fields maps each new column to an observed right field. '
            + 'Keeps left order and typed values, including arrays. match:"unique" uses exact scalar keys and refuses duplicate right keys or missing right fields on a match. A left row without a match gets null for each new field.' }
          : name === 'currency_convert' ? { output: browserCurrencyOutput, note: browserCurrencyNote }
          : name === 'unique' ? { note: 'With field and keys omitted, keep the first occurrence of each equal JSON value. Use keys for record identity and conflicting-row detection.' }
          : name === 'array.concat' ? { note: 'Append other rows in order. other accepts an array, exact retained data_ref or earlier named result. Optional dedupe_by names exact keys and refuses conflicting rows. Use enrich_by to match rows by key.' }
          : name === 'join' ? { note: 'To join a column from object rows, first use pluck with that field. Use json_stringify for structured output.' }
          : name === 'date_from_text' ? { note: 'Supply the relative phrase as input. Bind reference_date to the observed YYYY-MM-DD day in time_zone. Weekdays after today count future occurrences, including ordinal weekdays. A weekday of a relative month uses that month. The result has at (Unix milliseconds), phrase and text. Format at with date_format and the same time_zone.' }
          : name === 'date_format' ? { note: 'Use format:"dddd" for the full weekday name. Map a retained date column with apply:"date_format", field, format and output_field. Date-only values retain their calendar day. A timestamp uses the named time_zone when supplied.' }
          : name === 'date_add' ? { note: 'Returns an ISO timestamp. Pass $id to another date operation or read $id.at as Unix milliseconds.' }
          : name === 'date_align' ? { note: 'Supply date and the available min/max as YYYY-MM-DD, with a positive integer interval_days. The result is the closest occurrence on that schedule within the inclusive bounds, or null. An in-range date stays the same. This computation can start a pipeline with explicit dates and no source dataset.' }
          : name === 'to_number' || name === 'sum' || ranksRows ? { note: 'Numeric comparisons require value_type:"number". Declare format:{style:"number"/"currency"/"percent",unit?,decimal?,group?}; currency needs an exact unit. Conversion fails on invalid values by default; to_number permits on_invalid:"null" and typed comparison permits on_invalid:"exclude", both with reported counts. Raw source values are preserved.'
            + (name === 'to_number' ? ' For a displayed range, specify range_bound:"lower" or "upper" and the exact endpoint format. Use the same arguments in map.apply:"to_number". A displayed currency code plus symbol is one literal marker, e.g. "GBP £".' : '')
            + (name === 'sort' ? ' For ordered column keys, fields accepts exact column names or {field,direction} objects. Names use direction or default to ascending. Exact ties keep input order.' : '')
            + (ranksRows ? ' Optional conditions:[{field,operator,value}] scope the numeric rank using the filter grammar. mode:"all" is the default; mode:"any" accepts any condition. A complete numeric ranking returns ranking.match_count and ranking.tied for the extreme of its eligible input.' : '') } : {}) }];
  }));
  return { schemas };
};

interface BrowserDataComputation extends BrowserDataValue {
  bound_as?: string;
  retained_data?: Readonly<Record<string, string>>;
  branch_values?: Readonly<Record<string, unknown[]>>;
  numeric_operations?: BrowserNumericReport[];
  ranking?: BrowserDataRanking;
  equality_selection?: BrowserEqualityPredicate;
  date_range?: ReturnType<typeof selectBrowserDates>['receipt'];
  currency_output?: { field: string; currency: string; minor_digits: number; value_type: 'integer_minor_units' };
  join_coverage?: Array<BrowserJoinCoverage & { operation: number }>;
  query_diagnostics?: { issues: BrowserQueryIssue[]; truncated: boolean; note: string };
  filter_branch?: BrowserFilterBranch;
  /** 2026-12-20 — a literal filter's text, when it matched nothing in one table capture cut short: the row it asks
   *  for may lie past the capture, and a read can find it on the whole page (`find_past_capture`). */
  capture_find?: { page: string; find: string };
  /** 2026-12-21 — and, when the Bridge said where that capture's next rows start, the Act step that reads them
   *  (`next_rows`). */
  capture_next?: BrowserTableNextStep;
  group_members?: BrowserGroupMembers;
  enrichment_input?: BrowserEnrichmentSelection | null;
  filtered_enrichment?: NonNullable<BrowserDataFailure['filtered_enrichment']> & { operation: number };
  rate_selection?: NonNullable<BrowserDataFailure['rate_selection']> & { operation: number };
  input_source?: { data_ref: string; kind: string; selection: 'explicit' | 'latest_in_batch' | 'explicit_operands'; source_complete: boolean;
    latest_in_batch?: string; array_member?: string; note?: string };
}

interface BrowserEqualityPredicate { field: string; value: string | number | boolean }
interface BrowserEqualitySelection extends BrowserEqualityPredicate { source: string }
interface BrowserEnrichmentSelection extends BrowserEqualitySelection { row_count: number }
export interface BrowserBatchComputation {
  step: number; source: string; data_ref: string; enrichment_input?: BrowserEnrichmentSelection | null;
  equality_selection?: BrowserEqualityPredicate;
}

type BrowserDataPipelineOptions = {
  step: BrowserDataStep; store: BrowserDataStore; scope: BrowserDataAccess;
  latest?: string; latestIsCapture?: boolean; batch?: BrowserBatchDataBindings<string>; retain?: ReadonlySet<string>; assertActive: () => void;
  observedTable?: (page: string, url: string) => readonly string[] | undefined;
  checkingRetry?: true;
  dataOnly?: true;
  batchSourceOutput?: { producer_step: number; data_ref: string };
  batchComputations?: { position: number; prior: readonly BrowserBatchComputation[]; following?: readonly BrowserActStep[] };
};

const browserAssemblyInput = (op: BrowserDataOperation | undefined): 'input' | 'object' | undefined => {
  if (op?.transform === 'json_stringify' && Object.hasOwn(op, 'input')) return 'input';
  if (op?.transform === 'project' && Object.hasOwn(op, 'object')) return 'object';
};

export const runBrowserDataPipeline = (options: BrowserDataPipelineOptions): BrowserDataComputation => {
  const { store, scope, assertActive } = options;
  const step = options.batch?.size ? bindBrowserBatchData(options.step, options.batch) : options.step;
  if (step.classify) throw browserDataError('classify runs as a separate model-backed data step');
  validateBrowserDataStep(step, { store, scope });
  const selected = isBrowserDataLatest(step.source) ? options.latest : step.source ?? options.latest;
  // A first operation can name exact scoped operands. An explicit JSON input
  // can also be complete on its own, with no implied browser observation.
  const first = selected === undefined ? step.pipeline?.[0] : undefined;
  const parameter = first ? dataInputParam(first.transform) : undefined;
  const operand = first && parameter ? first[parameter] : undefined;
  const literalJsonParse = step.source === undefined && first?.transform === 'json_parse'
    && typeof first.input === 'string' && !BROWSER_DATA_PIPELINE_REFERENCE.test(first.input);
  const firstAssembly = browserAssemblyInput(first);
  const independentJson = literalJsonParse || firstAssembly !== undefined;
  const independentDate = step.source === undefined && first?.transform === 'date_align';
  const explicit = step.source !== undefined ? [] : dataRef(operand) ? [operand]
    : Array.isArray(operand) && operand.length && operand.every(dataRef) ? operand : [];
  const ref = selected ?? explicit[0]?.data_ref;
  if (!ref && !independentJson && !independentDate) throw browserDataError(isBrowserDataLatest(step.source)
    ? 'no input dataset; latest only refers to a data result earlier in this batch. For a separate data-only call, use source with the exact returned data_ref'
    : 'no input dataset; read, table or collect first, or supply a returned data_ref');
  const original = ref === undefined ? undefined : store.read(scope, ref);
  if (selected && original && step.pipeline?.length === 0 && step.as !== undefined) {
    assertActive();
    return { ...original, bound_as: step.as, input_source: {
      data_ref: selected, kind: original.descriptor.kind, source_complete: original.descriptor.source_complete,
      selection: isBrowserDataLatest(step.source) ? 'latest_in_batch' : 'explicit',
    } };
  }
  const values: Record<string, unknown> = Object.create(null);
  const dateAddInstants = new Map<string, number>();
  const retain = options.retain ?? new Set(step.retain);
  const retained = new Map<string, { value: unknown; sources: BrowserDataSource[]; parents: string[];
    jsonRowSources?: BrowserJsonRowSources; comparisonIssues: BrowserComparisonIssue[] }>();
  const parents = new Set(selected ? [selected] : []);
  const sources = selected && original ? [...original.descriptor.sources] : [];
  const namedTables = new WeakMap<object, readonly string[]>();
  const positionalTables = new WeakMap<object, BrowserPositionalColumns>();
  const namedArrays = new WeakMap<object, { field: string; rows: unknown[] }>();
  const inputRefs = new WeakMap<object, string>();
  const linkedRows = new WeakMap<unknown[], BrowserRowLinks>();
  const linksFor = (rows: unknown) => Array.isArray(rows) ? linkedRows.get(rows) : undefined;
  const equalitySelections = new WeakMap<object, BrowserEqualitySelection>();
  const projectedRows = new WeakMap<object, BrowserJsonRowSources>();
  let comparisonIssues: BrowserComparisonIssue[] = [];
  const rememberComparisons = (issues?: BrowserComparisonIssue[]) => {
    if (!issues?.length) return;
    const unique = [...new Map([...comparisonIssues, ...issues].map(issue => [JSON.stringify(issue), issue])).values()];
    comparisonIssues = [...unique.filter(issue => issue.kind === 'enrichment_source_on_right'),
      ...unique.filter(issue => issue.kind === 'group_selected_one_value')].slice(0, 4);
  };
  const rowMembers = (input: unknown, retainPositional = false): BrowserJsonRowSources | undefined => {
    if (!record(input)) return;
    const projected = projectedRows.get(input);
    if (projected && !retainPositional) return projected;
    const direct = jsonRowMembers(input, rows => {
      const columns = positionalTables.get(rows);
      if (!columns) return;
      const existing = inputRefs.get(rows);
      if (existing || !retainPositional || !sources.length || sources.some(source => !source.complete)) return existing;
      // An inline table.rows produces the same layout proof as a separate
      // retained projection. Keep that proof when it becomes a JSON member.
      assertActive();
      try {
        const { descriptor } = store.keep(scope, rows, sources, [...parents], undefined, columns);
        if (!descriptor.positional_columns) return;
        inputRefs.set(rows, descriptor.data_ref);
        return descriptor.data_ref;
      } catch { assertActive(); }
    });
    return projected && direct ? { ...projected, ...direct } : projected ?? direct;
  };
  type JoinInput = NonNullable<BrowserDataFailure['join_input']>;
  type JoinedColumns = { input: JoinInput; columns: readonly string[]; renames: readonly CsvJoinRename[] };
  const joins = new WeakMap<object, JoinedColumns>();
  const tableSchema = (value: unknown) => Array.isArray(value) ? namedTables.get(value) : undefined;
  const positionalSchema = (value: unknown) => Array.isArray(value) ? positionalTables.get(value) : undefined;
  const retainSchema = (value: unknown, columns?: readonly string[]) => {
    if (columns && Array.isArray(value)) namedTables.set(value, columns);
    return value;
  };
  const retainInput = (snapshot: BrowserDataValue, reference: string) => {
    if (record(snapshot.value) || Array.isArray(snapshot.value)) inputRefs.set(snapshot.value, reference);
    if (Array.isArray(snapshot.value) && snapshot.descriptor.positional_columns)
      positionalTables.set(snapshot.value, snapshot.descriptor.positional_columns);
    const member = snapshot.arrayReturn;
    const linked = snapshot.rowLinks && browserDataRows(snapshot.value, member);
    if (linked && snapshot.rowLinks) linkedRows.set(linked, snapshot.rowLinks);
    if (member && record(snapshot.value)) {
      const rows = browserDataRows(snapshot.value, member);
      if (rows) {
        namedArrays.set(snapshot.value, { field: member.field, rows });
        retainSchema(rows, member.tableColumns);
        if (member.positionalColumns) positionalTables.set(rows, member.positionalColumns);
      }
    }
    return retainSchema(snapshot.value, snapshot.tableColumns);
  };
  const resolve = (value: unknown, jsonSources?: readonly unknown[]): unknown => {
    if (dataRef(value)) {
      const other = store.read(scope, value.data_ref); parents.add(value.data_ref); sources.push(...other.descriptor.sources);
      rememberComparisons(other.descriptor.comparison_issues);
      return retainInput(other, value.data_ref);
    }
    if (typeof value === 'string') {
      const concat = jsonSources && parseBrowserJsonConcat(value);
      if (concat) {
        const joined: unknown[] = [];
        for (const { source } of concat) {
          assertActive();
          const input = jsonSources[Number(source.slice(1))];
          const rows = record(input) ? namedArrays.get(input)?.rows : input;
          if (!Array.isArray(rows)) throw browserDataError('JSON array concatenation needs an array at each named input');
          if (joined.length + rows.length > BROWSER_DATA_LIMITS.rows) throw browserDataError('JSON array concatenation exceeds the row limit');
          joined.push(...rows);
        }
        return joined;
      }
      const decode = jsonSources && parseBrowserJsonDecode(value);
      if (decode) {
        const source = jsonSources[Number(decode.source.slice(1))];
        if (typeof source !== 'string') throw browserDataError('JSON.parse needs retained JSON text');
        assertActive();
        try { return JSON.parse(source) as unknown; }
        catch { throw browserDataError('The retained JSON text could not be decoded'); }
      }
      const query = jsonSources && parseBrowserJsonLookup(value);
      if (query) {
        const rows = jsonSources[Number(query.source.slice(1))];
        return browserJsonLookupValue(query, rows, positionalSchema(rows), assertActive);
      }
      const match = BROWSER_DATA_PIPELINE_REFERENCE.exec(value);
      if (match) {
        const [, path, id] = match;
        const instant = path === id + '.at' ? dateAddInstants.get(id!) : undefined;
        const found = instant ?? getField(values, path!);
        if (found === undefined) {
          const input = match[2] === 'input' && selected && original
            ? ` in data.source ${JSON.stringify(selected)} (${original.descriptor.kind})` : '';
          const rows = values[id!];
          const member = path!.slice(id!.length + 1);
          let repair = '';
          if (Array.isArray(rows) && member && !/^\d+(?:\.|$)/u.test(member)) {
            const index = rows.findIndex(row => getField(row, member) !== undefined);
            repair = index < 0
              ? ` No row in $${id} has the requested path. Use Act table for an observed table or capture the relevant repeated rows, then use the returned field names.`
              : ` $${id} is an array. For one row use a zero-based index, such as $${id}.${index}.${member}. For every row use pluck or map.apply with the observed field.`;
          }
          throw browserDataError(`pipeline reference ${value} names no value${input}.${repair}`);
        }
        if (match[1] === 'input' || match[1]!.startsWith('input.')) rememberComparisons(original?.descriptor.comparison_issues);
        return found;
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(child => resolve(child, jsonSources));
    if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, resolve(child, jsonSources)]));
    return value;
  };
  const resolveLookupSources = (lookups: unknown) => Array.isArray(lookups) ? lookups.map(source => resolve(source)) : undefined;
  const initialLookupSources = firstAssembly === undefined ? undefined : resolveLookupSources(first?.lookup_sources);
  const initial = firstAssembly !== undefined ? resolve(operand, initialLookupSources)
    : explicit.length || independentJson ? resolve(operand) : original && ref ? retainInput(original, ref) : undefined;
  const initialSourceComplete = sources.length > 0 && sources.every(source => source.complete);
  values.input = initial;
  const initialRows = record(initial) ? namedArrays.get(initial)?.rows : undefined;
  const fromInitialInput = (value: unknown) => value === initial || initialRows !== undefined && value === initialRows;
  let inputMember: string | undefined;
  const bindArray = (value: unknown): unknown => {
    const member = record(value) ? namedArrays.get(value) : undefined;
    if (!member) return value;
    if (value === initial) inputMember = member.field;
    return member.rows;
  };
  const stores: NamespaceStores = { vault: {}, config: {}, context: {}, meta: {}, step: values };
  const context = createTransformContext(stores);
  context.numericExpressionValue = value => {
    assertActive();
    const result = executeBrowserNumeric('to_number', { input: value });
    if (!result || typeof result.value !== 'number') throw browserDataError('arithmetic needs finite numeric values');
    return result.value;
  };
  let current: unknown = initial;
  let jsonRowSources: BrowserJsonRowSources | undefined;
  let filterBranch: BrowserFilterBranch | undefined;
  let groupMembers: BrowserGroupMembers | undefined;
  let enrichmentInput: BrowserEnrichmentSelection | null | undefined;
  const started = Date.now();
  const selectedRows = (value: unknown, selection: NonNullable<ReturnType<typeof browserDataSelection>>, name: string) => {
    const rows = bindArray(value);
    const columns = positionalSchema(rows), named = tableSchema(rows);
    const filtered = selectBrowserRows(rows, selection.where, columns, () => {
      assertActive();
      if (Date.now() - started > 2_000) throw browserDataError('pipeline exceeded its time budget');
    }, name);
    if (columns) positionalTables.set(filtered, columns);
    if (named) namedTables.set(filtered, named);
    return filtered;
  };
  const firstTransform = step.pipeline?.[0]?.transform;
  if (!options.checkingRetry && (step.source === undefined || isBrowserDataLatest(step.source))
    && selected && original && Array.isArray(initial) && initial.length
    && (firstTransform === 'table.concat' || firstTransform === 'array.concat')) {
    const report = firstTransform === 'table.concat' && step.source === undefined
      ? checkReportAppendInputs(options, step, selected, started + 2_000) : undefined;
    if (report) {
      throw browserDataFailureError(browserDataError('The draft starts a report group from another group’s rows. '
        + 'Use the checked data-only step to assemble each group from its own starting rows.'), {
        operation: 1, transform: firstTransform, stage: 'execution', source_ref: selected, input: initial,
        repair_step: report.step, checked_report_append: report.groups,
      });
    }
    const selectedGroup = checkRepeatedSelectionGroup(options, step, original, started + 2_000);
    const computed: Pick<BrowserDataFailure, 'checked_concat' | 'concat_input_missing'> | undefined = selectedGroup
      ? { checked_concat: selectedGroup }
      : firstTransform === 'table.concat' ? checkBatchConcat(options, step, selected, started + 2_000) : undefined;
    if (computed) {
      const missing = computed.concat_input_missing;
      const note = missing
        ? ' Earlier result at step ' + missing.source_step + ' lacks ' + missing.fields.map(field => JSON.stringify(field)).join(', ')
          + '. Complete that result before appending it with the other inputs.'
        : ' A checked append starts from the earlier compatible result.';
      const start = computed.checked_concat?.incompatible_latest_step === undefined
        ? 'The latest result is already listed as an append operand.'
        : 'The latest result belongs to a different row group.';
      throw browserDataFailureError(browserDataError(start + note), {
        operation: 1, transform: firstTransform, stage: 'execution', source_ref: selected, input: initial, ...computed,
      });
    }
    const repeated_concat = checkRepeatedConcat(options, step, original, firstTransform, started + 2_000);
    if (repeated_concat) {
      const overlap = repeated_concat.covered_by
        ? 'The latest dataset is a verified row selection from a listed append operand. Starting there adds those rows a second time. '
        : 'The implicit starting dataset is already listed as an append operand. ';
      throw browserDataFailureError(browserDataError(overlap
        + 'Choose a starting dataset explicitly or use the checked append of the listed operands.'), {
        operation: 1, transform: firstTransform, stage: 'execution', source_ref: selected, input: initial, repeated_concat,
      });
    }
  }
  let nestedBytes = 0;
  const numericOperations: BrowserNumericReport[] = [];
  let dateRange: BrowserDataComputation['date_range'];
  let currencyOutput: BrowserDataComputation['currency_output'];
  let ranking: BrowserDataRanking | undefined;
  const joinCoverage: NonNullable<BrowserDataComputation['join_coverage']> = [];
  const queryIssues: BrowserQueryIssue[] = [];
  let queryIssuesTruncated = false, operation = 0;
  const recordQueryIssue = (issue: BrowserQueryIssue) => {
    if (queryIssues.length === 4 || JSON.stringify([...queryIssues, issue]).length > 2_400) queryIssuesTruncated = true;
    else queryIssues.push(issue);
  };
  const diagnose = (name: string, params: Record<string, unknown>, joinColumns?: readonly string[]) =>
    browserQueryIssues(operation, name, params, joinColumns).forEach(recordQueryIssue);
  context.getTransform = name => {
    const fn = allowed.has(name) ? name === 'unique' ? uniqueBrowserValues : getTransform(name) : undefined;
    return fn ? (params, ctx) => {
      assertActive();
      if (Date.now() - started > 2_000) throw browserDataError('pipeline exceeded its time budget');
      const schema = operationSchema(name)!;
      const { field, ...withoutField } = params;
      checkParams(name, Object.hasOwn(schema, 'field') ? params : withoutField, true);
      diagnose(name, params);
      const numeric = executeBrowserNumeric(name, params);
      const answer = numeric ? numeric.value : fn(browserDataFieldParams(name, params), ctx);
      if (numeric) numericOperations.push(numeric.report);
      nestedBytes += Buffer.byteLength(browserDataJson(answer));
      if (nestedBytes > BROWSER_DATA_LIMITS.bytes) throw browserDataError('nested transform output exceeds the snapshot limit');
      return answer;
    } : undefined;
  };
  for (const [index, op] of (step.pipeline ?? []).entries()) {
    operation = index + 1;
    assertActive();
    if (Date.now() - started > 2_000) throw browserDataError('pipeline exceeded its time budget');
    const { id, transform, ...authored } = op;
    let inputValue = current;
    let enrichRight: unknown;
    let enrichmentParams: Record<string, unknown> | undefined;
    let resolvedOperands: Record<string, unknown> | undefined;
    let stage: 'parameters' | 'execution' | 'output' = 'parameters';
    let outputColumns: readonly string[] | undefined;
    let outputPositions: BrowserPositionalColumns | undefined;
    let outputJoin: JoinedColumns | undefined;
    let outputLinks: BrowserRowLinks | undefined;
    let projected: BrowserJsonRowSources | undefined;
    jsonRowSources = undefined;
    try {
      const assembly = browserAssemblyInput(op);
      const fromInitial = firstAssembly !== undefined && index === 0;
      const lookups = assembly === undefined || fromInitial ? initialLookupSources : resolveLookupSources(authored.lookup_sources);
      const resolved = assembly !== undefined ? Object.fromEntries(Object.entries(authored)
        .filter(([key]) => transform !== 'json_stringify' || key !== 'lookup_sources')
        .map(([key, value]) => [key, key === assembly ? (fromInitial ? initial : resolve(value, lookups))
          : key === 'lookup_sources' ? lookups : resolve(value)]))
        : literalJsonParse && index === 0 ? { ...authored, input: initial }
          : mapBrowserDataOperands(transform, authored, resolve);
      if (!record(resolved)) throw browserDataError('operation parameters must be an object');
      resolvedOperands = resolved;
      const kind = tableKind(transform);
      const input = dataInputParam(transform);
      const schema = kind ? undefined : operationSchema(transform);
      // Resolve a named return only at a parameter that needs an array.
      const arrayParameter = (name: string) => kind ? name === 'array' || name === 'other' : schema?.[name]?.type === 'array';
      for (const [key, value] of Object.entries(resolved)) if (arrayParameter(key)) resolved[key] = bindArray(value);
      const rightSelection = transform === 'enrich_by' ? browserDataSelection(authored.with) : undefined;
      if (rightSelection && record(resolved.with)) {
        const complete = dataRef(rightSelection.source)
          ? store.read(scope, rightSelection.source.data_ref).descriptor.source_complete
          : sources.length > 0 && sources.every(source => source.complete);
        if (!complete) throw browserDataError('enrich_by.with selection needs complete captured rows');
        resolved.with = selectedRows(resolved.with.source, rightSelection, 'enrich_by.with');
      }
      if (transform === 'filter') {
        const predicates = Array.isArray(authored.conditions) ? authored.conditions : [authored];
        const conditions = Array.isArray(resolved.conditions) ? resolved.conditions : [resolved];
        for (const [i, condition] of predicates.entries()) {
          if (!record(condition) || !Object.hasOwn(condition, 'value_from')) continue;
          const selection = browserFilterValueSelection(condition.value_from);
          const target: unknown = conditions[i];
          if (!selection || !record(target) || !record(target.value_from)) {
            throw browserDataError('filter value_from needs source, exact where predicates, and the field to read');
          }
          const complete = dataRef(selection.source)
            ? store.read(scope, selection.source.data_ref).descriptor.source_complete
            : sources.length > 0 && sources.every(source => source.complete);
          if (!complete) throw browserDataError('filter value_from needs complete captured rows');
          const rows = bindArray(target.value_from.source);
          target.value = browserFilterSelectedValue(rows, selection, positionalSchema(rows), assertActive);
          delete target.value_from;
        }
      }
      // A list of rate references can contain individually retained table returns.
      const declaredRates = authored.rates, resolvedRates = resolved.rates;
      const rateOperands = transform === 'currency_convert' && Array.isArray(declaredRates) && declaredRates.length > 0
        && declaredRates.every(value => dataRef(value) || typeof value === 'string' && BROWSER_DATA_PIPELINE_REFERENCE.test(value)
          || browserRateSelection(value) !== undefined)
        && Array.isArray(resolvedRates) ? resolvedRates.map((value, position) => {
          const selection = browserRateSelection(declaredRates[position]);
          if (!selection || !record(value)) return bindArray(value);
          return selectedRows(value.source, selection, 'currency_convert');
        }) : undefined;
      const rateTables = rateOperands?.every(Array.isArray) ? rateOperands : undefined;
      if (rateTables) resolved.rates = rateTables;
      const previous = input && !Object.hasOwn(resolved, input) && arrayParameter(input) ? bindArray(current) : current;
      currencyOutput = undefined;
      if (kind) {
        const { array, ...params } = resolved;
        inputValue = Object.hasOwn(resolved, 'array') ? array : previous;
        if (fromInitialInput(inputValue)) rememberComparisons(original?.descriptor.comparison_issues);
        stage = 'execution';
        const { table, join_renames, join_coverage } = tableOperation(kind, inputValue, params, tableSchema, positionalSchema);
        outputColumns = table.columns;
        current = tableRecords(table);
        if (join_coverage) joinCoverage.push({ operation, ...join_coverage });
        if (join_renames) {
          const left = Array.isArray(inputValue) ? inputRefs.get(inputValue) : undefined;
          const right = Array.isArray(params.other) ? inputRefs.get(params.other) : undefined;
          const same = inputValue === params.other || (left !== undefined && left === right);
          const previous = Array.isArray(inputValue) ? joins.get(inputValue)?.renames ?? [] : [];
          const renames = [
            ...previous.filter(field => table.columns.includes(field.to) && !join_renames.some(rename => rename.from === field.to)),
            ...join_renames,
          ];
          outputJoin = { columns: table.columns, renames, input: { operation,
            ...(left === undefined ? {} : { left_source: left }), ...(right === undefined ? {} : { right_source: right }),
            ...(same ? { same_snapshot: true as const } : {}) } };
        }
      } else {
        inputValue = input && Object.hasOwn(resolved, input) ? resolved[input] : previous;
        if (input !== undefined && fromInitialInput(inputValue)) rememberComparisons(original?.descriptor.comparison_issues);
        if (transform === 'enrich_by') enrichRight = resolved.with;
        const params = JSON.parse(browserDataJson({ ...(input ? { [input]: previous } : {}), ...resolved })) as Record<string, unknown>;
        if (transform === 'to_csv' && params.columns === undefined) {
          const columns = positionalSchema(inputValue);
          if (columns?.every((column): column is string => typeof column === 'string') && new Set(columns).size === columns.length) {
            params.columns = columns.map((label, index) => ({ field: String(index), label }));
          }
        }
        let actualRows = input === undefined ? undefined : params[input];
        const indexed = transform === 'project' && Array.isArray(inputValue) ? browserIndexedProjectionBindings(op.expression) : undefined;
        if (indexed !== undefined) {
          stage = 'execution';
          params.object = { result: resolve(indexed, [inputValue]) };
          params.expression = '{{item.result}}';
        }
        checkParams(transform, params, true);
        diagnose(transform, params, Array.isArray(inputValue) ? joins.get(inputValue)?.columns : undefined);
        stage = 'execution';
        const numeric = executeBrowserNumeric(transform, params);
        if (numeric) {
          current = numeric.value;
          numericOperations.push(numeric.report);
          if (index + 1 === step.pipeline?.length) ranking = numeric.ranking;
        }
        else if (transform === 'date_range') {
          if (index !== 0) throw browserDataError('date_range must be first');
          const checked = selectBrowserDates(op, params.array, original?.descriptor, assertActive);
          current = checked.selected;
          dateRange = checked.receipt;
        } else if (transform === 'currency_convert') {
          const rates = params.rates as unknown[];
          const inputs = rateTables
            ? (rates as unknown[][]).map((rows, position) => ({ rows, columns: positionalSchema(rateTables[position]) }))
            : [{ rows: rates, columns: positionalSchema(resolved.rates) }];
          const converted = convertBrowserCurrency(params, assertActive, inputs, positionalSchema(inputValue));
          current = converted.rows;
          outputPositions = converted.positions;
          currencyOutput = { field: params.output_field as string, currency: params.target_currency as string,
            minor_digits: params.minor_digits as number, value_type: 'integer_minor_units' };
          const columns = tableSchema(inputValue);
          if (columns) outputColumns = [...new Set([...columns, params.output_field as string])];
        } else {
          const fn = transform === 'table.rows' ? (params: Record<string, unknown>) => positionalTableRows(params, positionalSchema(inputValue))
            : transform === 'array.concat' ? concatBrowserArrays
            : transform === 'unique' ? uniqueBrowserValues : getTransform(transform);
          if (!fn) throw browserDataError('registered transform is unavailable');
          const prepare = (transform === 'map' || transform === 'project')
            ? prepareBrowserItemExpression(params.expression, positionalSchema(inputValue), tableSchema(inputValue)) : undefined;
          const { lookup_sources, ...operationParams } = params;
          const adapted = prepare && input ? prepare(params[input], assertActive, lookup_sources,
            Array.isArray(resolved.lookup_sources) ? resolved.lookup_sources.map(positionalSchema) : undefined) : undefined;
          const columns = positionalSchema(inputValue);
          if (transform === 'enrich_by') {
            const right = positionalSchema(enrichRight);
            const complete = sources.length > 0 && sources.every(source => source.complete);
            const inverted = rightSelection && complete && params.match === 'unique' && Array.isArray(enrichRight)
              ? reverseBrowserEnrichmentFields(operationParams.fields, enrichRight, right) : undefined;
            const mapped = inverted ? { ...operationParams, fields: inverted } : operationParams;
            enrichmentParams = bindBrowserEnrichmentFields(mapped, { left: columns, right, rightColumns: tableSchema(enrichRight), complete });
          }
          const operands = adapted && input ? { ...operationParams, [input]: adapted.input, expression: adapted.expression }
            : browserDataFieldParams(transform, enrichmentParams ?? operationParams, columns);
          if (input !== undefined) actualRows = operands[input];
          const filtered = transform === 'filter' ? browserFilter(operationParams, operands, assertActive, columns) : undefined;
          current = filtered ?? fn(operands, context);
          if (transform === 'filter' && Array.isArray(current)) {
            const bounds = browserFilterBoundsEvidence(operationParams, operands, current.length, assertActive);
            if (bounds) recordQueryIssue({ operation, transform, kind: 'overlapping_filter_bounds', ...bounds });
          }
          if (transform === 'enrich_by') {
            if (columns) {
              const named = namePositionalEnrichment(inputValue, current, columns, operands.fields, assertActive);
              current = named.rows;
              outputColumns = named.columns;
            }
            const selection = Array.isArray(enrichRight) ? equalitySelections.get(enrichRight) : undefined;
            enrichmentInput = enrichmentInput === undefined && selection
              ? selectedEnrichmentInput(selection, operands, inputValue, enrichRight) ?? null : null;
          }
          if (transform === 'filter' && index > 0 && !filterBranch && !options.checkingRetry && selected
            && original?.descriptor.source_complete && Array.isArray(current) && current.length === 0) {
            filterBranch = checkFilterBranch(options, step, op, selected,
              operation, operands, started + 2_000);
          }
          if (transform === 'group_by') {
            const issues = browserGroupComparisonIssues(operation, params, operands, context);
            rememberComparisons(issues);
            if (issues.length && !options.checkingRetry && !groupMembers && selected && original?.descriptor.source_complete
              && Array.isArray(inputValue) && Array.isArray(current)) {
              groupMembers = checkGroupMembers(options, step, op, selected, operation, current, inputValue.length, started + 2_000);
            }
          }
          if (transform === 'enrich_by' && step.source && !isBrowserDataLatest(step.source)
            && Array.isArray(inputValue) && Array.isArray(enrichRight)) {
            const left_ref = inputRefs.get(inputValue), right_ref = inputRefs.get(enrichRight);
            if (left_ref && right_ref && right_ref === selected && left_ref !== right_ref) {
              const authored = options.step.pipeline?.[index];
              const left = browserDataAlias(authored?.array);
              const right = browserDataAlias(authored?.with) ?? browserDataAlias(options.step.source);
              rememberComparisons([{ kind: 'enrichment_source_on_right', operation, left_ref, right_ref,
                ...(left ? { left_name: '$' + left } : {}), ...(right ? { right_name: '$' + right } : {}) }]);
            }
          }
        }
        if (current && typeof current === 'object' && 'then' in current && typeof current.then === 'function') throw browserDataError('asynchronous transforms are unavailable');
        outputLinks = transformedRowLinks(transform, linksFor(inputValue), actualRows, current);
        if (transform === 'json_stringify' && typeof current === 'string') jsonRowSources = rowMembers(inputValue, true);
        if (transform === 'project' && record(current) && record(params.object)) {
          // Project can pass or rename whole members. Compare identity on
          // the actual transform input, before cloning the output.
          const from = params.object;
          const refs = new Map(Object.entries(rowMembers(inputValue) ?? {}).map(([key, ref]) => [from[key], ref]));
          if (refs.size) projected = jsonRowMembers(current, rows => refs.get(rows));
        }
        if (transform === 'table.rows') outputPositions = params.columns as string[];
        else if (transform === 'map' && params.apply === undefined && !params.output_field) {
          if (record(op.expression)) {
            outputColumns = browserMappedTableColumns(op.expression, inputValue, positionalSchema(inputValue), tableSchema(inputValue));
          } else {
            outputPositions = browserMapPositionColumns(op.expression, inputValue, positionalSchema(inputValue), tableSchema(inputValue));
          }
        } else if (preservesRowLayout.has(transform)) {
          outputPositions = positionalSchema(inputValue);
          outputColumns = tableSchema(inputValue);
        }
        if ((transform === 'filter' || transform === 'date_range') && !outputColumns && Array.isArray(current) && current.length === 0 && Array.isArray(inputValue)) {
          // Empty tables keep their text columns for later projections.
          if (inputValue.length && inputValue.every((row): row is Record<string, unknown> =>
            record(row) && Object.values(row).every(value => typeof value === 'string'))) outputColumns = tableColumns(inputValue);
        }
      }
      // Clone each output before a later operation can mutate it or a named branch.
      stage = 'output';
      current = retainSchema(JSON.parse(browserDataJson(current)), outputColumns);
      if (outputLinks && Array.isArray(current)) linkedRows.set(current, outputLinks);
      if (transform === 'filter' && (id || index === 0) && Array.isArray(current) && Array.isArray(inputValue)) {
        const source = inputRefs.get(inputValue), predicate = literalEqualityFilter(op);
        if (source && predicate) equalitySelections.set(current, { source, ...predicate });
      }
      if (transform === 'map' && index === 1 && op.array === undefined && Array.isArray(inputValue) && Array.isArray(current)) {
        const selection = equalitySelections.get(inputValue);
        if (selection && isDeepStrictEqual(inputValue, current)) equalitySelections.set(current, selection);
      }
      if (projected && record(current)) projectedRows.set(current, projected);
      if (outputPositions && Array.isArray(current)) positionalTables.set(current, outputPositions);
      if (outputJoin && Array.isArray(current)) joins.set(current, outputJoin);
      if (id) {
        values[id] = current;
        if (transform === 'date_add' && typeof current === 'string') dateAddInstants.set(id, Date.parse(current));
        if (retain.has(id)) retained.set(id, { value: current, sources: [...sources], parents: [...parents], jsonRowSources, comparisonIssues });
      }
    } catch (error) {
      assertActive();
      if (options.checkingRetry) throw error;
      let candidate: BrowserDataStep | undefined;
      let checkedJoin: BrowserDataFailure['checked_join'];
      const joined = Array.isArray(inputValue) ? joins.get(inputValue) : undefined;
      const projectionJoin = transform === 'map' ? joined : undefined;
      let join_input = projectionJoin?.input;
      if (ref && transform === 'table.join' && stage === 'execution' && record(error)
        && typeof error.browser_join_right_prefix === 'string' && Date.now() <= started + 2_000) {
        candidate = { do: 'data', source: ref, pipeline: [
          ...step.pipeline!.slice(0, index), { ...op, right_prefix: error.browser_join_right_prefix },
        ] };
        const proof = error.browser_checked_join as {
          columns: readonly string[]; renames: readonly CsvJoinRename[]; coverage?: BrowserJoinCoverage;
        } | undefined;
        if (proof) {
          const columns = proof.columns.slice(0, 16).filter(column => column.length > 0 && column.length <= 160);
          const omissions = proof.coverage ? [...joinCoverage, { operation, ...proof.coverage }] : joinCoverage;
          if (columns.length) checkedJoin = { columns, columns_complete: columns.length === proof.columns.length,
            omissions: omissions.slice(0, 4), ...(omissions.length > 4 ? { omissions_truncated: true } : {}) };
          const projection = step.pipeline?.[index + 1];
          if (checkedJoin?.columns_complete && projection?.transform === 'map'
            && (projection.array === undefined || op.id !== undefined && projection.array === '$' + op.id)) {
            // The checked retry keeps the left column names. Carry forward only
            // renames whose destinations still exist in the checked output.
            const lineage = [...(joined?.renames ?? []).filter(field => columns.includes(field.to)), ...proof.renames];
            const bound = bindJoinedProjection(projection.expression, columns, lineage, true);
            if (bound) {
              const projected = { ...candidate, pipeline: [...candidate.pipeline!, { ...projection, expression: bound.expression }] };
              if (JSON.stringify(projected).length <= 2_000 && checkBrowserDataRetry(options, projected, started + 2_000)) {
                candidate = projected;
                checkedJoin.projection_renames = bound.renamed_fields;
              }
            }
          }
        }
      } else if (stage === 'parameters' && transform === 'project' && Array.isArray(inputValue)) {
        const { object: projectInput, ...projection } = op;
        const members = record(op.expression) ? Object.values(op.expression) : [];
        // The named members refer to whole retained values. Bind them as the
        // input object so captured text stays literal during projection.
        const assembleObject = projectInput === undefined && members.length > 0 && members.every(dataRef);
        const repaired: BrowserDataOperation = assembleObject ? { ...projection, object: projection.expression, expression: '{{item}}' }
          : { ...projection, transform: 'map', ...(projectInput !== undefined ? { array: projectInput } : {}) };
        candidate = { ...step, ...(selected ? { source: ref } : {}),
          pipeline: step.pipeline!.map((item, n) => n === index ? repaired : item) };
      } else if (selected && stage === 'execution' && record(error)
        && isBrowserNumericReport(error.browser_numeric_issue) && error.browser_numeric_issue.invalid > 0) {
        const { ambiguous, converted, field, format, suggested_format } = error.browser_numeric_issue;
        const prefix = step.pipeline!.slice(0, index);
        const previous = prefix.at(-1);
        if (transform === 'map' && op.apply === 'to_number') {
          const checkedFormat = isBrowserObservedNumberFormat(suggested_format)
            || converted === 0 && isBrowserCurrencyMarkerRepair(format, suggested_format);
          if (checkedFormat && Array.isArray(inputValue)) {
            const retry: BrowserDataStep = { do: 'data', source: selected, pipeline: [...prefix, { ...op, format: suggested_format }] };
            const checked = JSON.stringify(retry).length <= 2_000 && checkBrowserDataRetry(options, retry, started + 2_000);
            const numeric = checked && checked.numeric_operations?.at(-1);
            if (checked && checked.descriptor.source_complete && numeric && numeric.converted === inputValue.length
              && numeric.invalid === 0) candidate = retry;
          }
          if (!candidate && !ambiguous && converted > 0) {
            candidate = { do: 'data', source: selected, pipeline: [...prefix, { ...op, on_invalid: 'null' }] };
          }
        } else if (op.value_type === 'number' && field && previous?.transform === 'map'
          && previous.apply === 'to_number' && previous.output_field === field) {
          const usedConversion = op.array === undefined || previous.id !== undefined && op.array === '$' + previous.id;
          // An explicit reference may point to the input of the successful conversion.
          const usedBeforeConversion = typeof op.array === 'string' && op.array === previous.array && converted === 0
            && Array.isArray(inputValue) && inputValue.every(row => browserDataField(row, field) === undefined);
          if (usedConversion || usedBeforeConversion) candidate = { do: 'data', source: selected, pipeline: prefix };
        }
      }
      if (!candidate && selected && projectionJoin && !projectionJoin.input.same_snapshot && record(error)) {
        const missing = typeof error.browser_data_missing_field === 'string' ? error.browser_data_missing_field : undefined;
        const outputMissing = stage === 'output' && record(error.browser_data_problem) && error.browser_data_problem.reason === 'undefined';
        const bound = (missing || outputMissing) && bindJoinedProjection(op.expression, projectionJoin.columns, projectionJoin.renames);
        if (bound && (outputMissing || bound.renamed_fields.some(field => field.from === missing))) {
          join_input = { ...projectionJoin.input, renamed_fields: bound.renamed_fields };
          candidate = { do: 'data', source: selected, pipeline: [
            ...step.pipeline!.slice(0, index), { ...op, expression: bound.expression },
          ] };
        } else if (missing || outputMissing) {
          // Reproduce only the successful pure prefix on the same retained
          // inputs. A later call can bind to its actual output columns.
          const rows_step: BrowserDataStep = { do: 'data', source: selected,
            pipeline: step.pipeline!.slice(0, projectionJoin.input.operation) };
          if (JSON.stringify(rows_step).length <= 1_200) {
            try {
              validateBrowserDataStep(rows_step, { store, scope });
              join_input = { ...projectionJoin.input, rows_step };
            } catch { /* The current scope must still have access to every input. */ }
          }
        }
      }
      if (transform === 'filter' && stage === 'execution' && index === 1 && joined?.input.operation === 1
        && record(error) && typeof error.browser_data_missing_field === 'string' && !joined.columns.includes(error.browser_data_missing_field)) {
        const source_step = checkJoinSourceStep(options, step, joined.input, error.browser_data_missing_field, started + 2_000);
        if (source_step) join_input = { ...joined.input, source_step };
      }
      let repair: BrowserDataStep | undefined;
      if (candidate && JSON.stringify(candidate).length <= 2_000) {
        try { validateBrowserDataStep(candidate, { store, scope }); repair = candidate; } catch { /* Keep schema discovery when no checked plan fits. */ }
      }
      const missingScalar = stage === 'execution' && record(error) && typeof error.browser_data_missing_field === 'string'
        ? error.browser_data_missing_field : undefined;
      const missingOutput = stage === 'output' && record(error) && record(error.browser_data_problem)
        && error.browser_data_problem.reason === 'undefined';
      const mapInput = missingOutput ? browserMissingMapInput(op, inputValue, error) : undefined;
      const preceding = step.pipeline?.[index - 1];
      const amountField = op.amount_field;
      if (!repair && ref && transform === 'currency_convert' && stage === 'execution'
        && record(error) && error.browser_currency_amount_missing === true && op.array === '$input'
        && typeof amountField === 'string' && preceding?.transform === 'map' && preceding.apply === 'to_number'
        && preceding.output_field === amountField && Array.isArray(inputValue) && inputValue.length) {
        const columns = positionalSchema(inputValue);
        const absent = columns ? !columns.includes(amountField)
          : inputValue.every(row => record(row) && !Object.hasOwn(row, amountField));
        if (absent) {
          const { array: _array, ...conversion } = op;
          const retry: BrowserDataStep = { do: 'data', source: ref,
            pipeline: step.pipeline!.map((item, i) => i === index ? conversion : item),
            ...(step.return ? { return: step.return } : {}), ...(step.select ? { select: step.select } : {}) };
          if (JSON.stringify(retry).length <= 2_000 && checkBrowserDataRetry(options, retry, started + 2_000)?.descriptor.source_complete)
            repair = retry;
        }
      }
      let converted_enrichment_field: string | undefined;
      const convertedPipeline = !repair && ref && missingScalar
        ? browserConvertedEnrichmentPipeline(step.pipeline, index + 1, missingScalar) : undefined;
      if (ref && missingScalar && convertedPipeline) {
        const retry: BrowserDataStep = { do: 'data', source: ref, pipeline: convertedPipeline.pipeline };
        const [numeric, enrich] = step.pipeline ?? [];
        if (index === 2 && !options.checkingRetry && step.source === ref
          && (numeric?.array === undefined || numeric.array === '$input')
          && enrich?.array === '$input' && browserDataSelection(enrich.with)) {
          const completed = { ...step, pipeline: [...convertedPipeline.pipeline, ...step.pipeline!.slice(index + 1)] };
          const deadline = started + 2_000;
          if (checkBrowserDataRetry(options, completed, deadline)?.descriptor.source_complete) {
            return runBrowserDataPipeline({ ...options, step: completed, checkingRetry: true, assertActive: () => {
              assertActive();
              if (Date.now() > deadline) throw browserDataError('pipeline exceeded its time budget');
            } });
          }
        }
        const checked = JSON.stringify(retry).length <= 2_000 && checkBrowserDataRetry(options, retry, started + 2_000);
        if (checked && checked.descriptor.source_complete && checked.descriptor.row_count) {
          repair = retry;
          converted_enrichment_field = missingScalar;
        }
      }
      if (mapInput && !mapInput.missing_from_all_rows) {
        const append = checkMappedAppend(options, step, original, inputValue, index, mapInput, started + 2_000);
        if (append) mapInput.append_step = append;
      }
      if (mapInput && !mapInput.append_step && !mapInput.missing_from_all_rows && preceding?.transform === 'array.concat' && dataRef(preceding.other)
        && (op.array === undefined || preceding.id !== undefined && op.array === '$' + preceding.id)) {
        const { array: _array, ...projection } = op;
        const preview: BrowserDataStep = { do: 'data', source: preceding.other.data_ref, pipeline: [projection] };
        const checked = JSON.stringify(preview).length <= 1_200 && checkBrowserDataRetry(options, preview, started + 2_000);
        if (checked && checked.descriptor.source_complete && checked.descriptor.row_count) mapInput.preview_step = preview;
      }
      const grouped = mapInput && browserGroupedMapRepair(op, preceding, inputValue, mapInput);
      if (mapInput && grouped) {
        mapInput.group_key = grouped.group_key;
        if (!repair && !join_input && ref && grouped.replacement) {
          const retry: BrowserDataStep = { do: 'data', source: ref,
            pipeline: [...step.pipeline!.slice(0, index), grouped.replacement] };
          if (JSON.stringify(retry).length <= 2_000 && checkBrowserDataRetry(options, retry, started + 2_000)) repair = retry;
        }
      }
      const output = options.batchSourceOutput;
      let source_repair: BrowserDataFailure['source_repair'];
      if (output && selected && output.data_ref !== selected && !repair && index === 0 && step.pipeline?.length === 1
        && missingOutput && browserDataAlias(options.step.source) !== undefined) {
        const missing_fields = missingDirectMapFields(op, inputValue);
        const retry = { ...step, source: output.data_ref };
        if (missing_fields && JSON.stringify(retry).length <= 1_200
          && checkBrowserDataRetry(options, retry, started + 2_000)?.descriptor.source_complete) {
          source_repair = { producer_step: output.producer_step, missing_fields, step: retry };
        }
      }
      const projection_input = index > 0 && !candidate && !repair && !join_input && !mapInput?.append_step && (missingOutput || missingScalar !== undefined)
        ? browserProjectionInput(op, inputValue, values, step.pipeline?.[index - 1]?.id, {
          missingScalar,
          withinBudget: () => {
            assertActive();
            return Date.now() <= started + 2_000;
          },
          captureFor: name => {
            const producer = step.pipeline?.find(operation => '$' + operation.id === name);
            const ref = name === '$input' && Array.isArray(initial) ? inputRefs.get(initial)
              : dataRef(producer?.array) ? producer.array.data_ref : undefined;
            if (!ref) return;
            try { return { data_ref: ref, value: store.read(scope, ref).value }; }
            catch { /* The original snapshot may no longer be available in this scope. */ }
          },
        }) : undefined;
      const earlier = projection_input?.retained_array ?? projection_input?.array;
      if (ref && missingScalar !== undefined && earlier !== undefined) {
        const retry: BrowserDataStep = { do: 'data', source: ref,
          pipeline: step.pipeline!.map((operation, i) => i === index ? { ...operation, array: earlier } : operation),
          ...(step.return === undefined ? {} : { return: step.return }),
          ...(step.select === undefined ? {} : { select: step.select }),
        };
        if (JSON.stringify(retry).length <= 2_000 && checkBrowserDataRetry(options, retry, started + 2_000)) repair = retry;
      }
      const sourceRead = index === 0 && step.source === ref && original ? completeUnscopedBrowserRead(original.descriptor) : undefined;
      const parameter = transform === 'enrich_by' && stage === 'execution' && record(error) ? error.transformOperand : undefined;
      const arrayParameter = stage === 'parameters' && record(error) && typeof error.browser_array_parameter === 'string'
        ? error.browser_array_parameter : undefined;
      const failedInput = arrayParameter !== undefined
        ? (arrayParameter === dataInputParam(transform) ? inputValue : resolvedOperands?.[arrayParameter])
        : parameter === 'with' ? enrichRight : inputValue;
      const wrapperRef = record(failedInput) ? inputRefs.get(failedInput) : undefined;
      const array_member = arrayParameter && wrapperRef && record(failedInput)
        ? checkArrayMember(options, wrapperRef, arrayParameter, failedInput, started + 2_000) : undefined;
      let input_operand: BrowserDataFailure['input_operand'];
      if ((parameter === 'array' || parameter === 'with') && Array.isArray(failedInput)) {
        const mention = options.step.pipeline?.[index]?.[parameter] ?? (parameter === 'array' && index === 0 ? options.step.source : undefined);
        const binding = dataRef(mention) ? mention.data_ref : mention;
        const operandRef = inputRefs.get(failedInput);
        input_operand = { parameter,
          ...(typeof binding === 'string' && binding.length <= 160 && BROWSER_DATA_PIPELINE_REFERENCE.test(binding) ? { binding } : {}),
          ...(operandRef ? { data_ref: operandRef } : {}) };
      }
      const mapping = !repair && ref && parameter === 'with' && record(error) && typeof error.transformMissingRightField === 'string'
        && Array.isArray(inputValue) && Array.isArray(enrichRight) && sources.length > 0 && sources.every(source => source.complete)
        ? checkEnrichmentMapping(options, step, ref, index, {
          left: inputValue, right: enrichRight, leftRef: inputRefs.get(inputValue), rightRef: inputRefs.get(enrichRight),
          leftColumns: positionalSchema(inputValue), rightColumns: positionalSchema(enrichRight),
        }, started + 2_000)
        : undefined;
      if (mapping) repair = mapping.step;
      const duplicateRightKey = parameter === 'with' && record(error) && error.transformDuplicateRightKey === true;
      const enrichment_keys = duplicateRightKey ? enrichmentKeyCoverage(enrichmentParams ?? op, inputValue, enrichRight) : undefined;
      const filtered = !repair && ref && duplicateRightKey && enrichment_keys?.matched_left_rows !== 0
        ? checkFilteredEnrichment(options, step, ref, index, inputValue, enrichRight, input_operand?.data_ref, started + 2_000)
        : undefined;
      // An existing primary input still resolves to the same rows when a
      // right-side filter is inserted before the join.
      if (filtered && selected !== undefined) {
        const resumed = resumeFilteredEnrichment(options, step, index, filtered, started + 2_000);
        if (resumed) return resumed;
      }
      const concatRecovery = ref && index === 0 && stage === 'execution' && record(error) && error.browser_concat_schema === true
        ? checkBatchConcat(options, step, ref, started + 2_000, true) : undefined;
      const rateRetry = !repair && index === 0 && transform === 'currency_convert' && stage === 'execution'
        && record(error) && typeof error.browser_missing_rate === 'string' && Array.isArray(inputValue)
        && resolvedOperands?.rates && Array.isArray(resolvedOperands.rates)
        ? checkCurrencyRateRetry(options, op, inputRefs.get(inputValue), inputRefs.get(resolvedOperands.rates), started + 2_000) : undefined;
      if (rateRetry) repair = rateRetry;
      const selectedRate = !repair && selected && original?.descriptor.source_complete && transform === 'currency_convert'
        && stage === 'execution' && record(error) && typeof error.browser_duplicate_rate === 'string' && Array.isArray(inputValue)
        ? checkRateSelection(options, step, selected, index, inputValue, positionalSchema(inputValue), started + 2_000) : undefined;
      if (selectedRate?.proof.selected_rate_ref && options.dataOnly) {
        try {
          const resumed = runBrowserDataPipeline({ ...options, batch: undefined, checkingRetry: true,
            step: { ...step, pipeline: selectedRate.step.pipeline }, assertActive: () => {
              assertActive();
              if (Date.now() >= started + 2_000) throw browserDataError('pipeline exceeded its time budget');
            } });
          return { ...resumed, rate_selection: { operation: index + 1, ...selectedRate.proof } };
        } catch { assertActive(); }
      }
      if (selectedRate) repair = selectedRate.step;
      throw browserDataFailureError(error, { operation: index + 1, transform, stage, source_ref: rateRetry?.source ?? ref, input: failedInput,
        ...(input_operand ? { input_operand } : {}),
        ...(enrichment_keys ? { enrichment_keys } : {}),
        ...(mapping ? { enrichment_mapping: mapping.kind } : {}),
        ...(array_member ? { array_member } : {}),
        ...(filterBranch ? { filter_branch: filterBranch } : {}),
        ...browserDataSourceIssues(sources), ...(repair ? { repair_step: repair } : {}),
        ...(filtered ? { repair_step: filtered.step, filtered_enrichment: filtered.proof } : {}),
        ...concatRecovery,
        ...(checkedJoin ? { checked_join: checkedJoin } : {}),
        ...(source_repair ? { source_repair } : {}),
        ...(converted_enrichment_field ? { converted_enrichment_field } : {}),
        ...(mapInput ? { map_input: mapInput } : {}),
        ...(projection_input ? { projection_input } : {}), ...(join_input ? { join_input } : {}),
        ...(selectedRate ? { rate_selection: selectedRate.proof } : {}),
        ...(index === 0 && step.source === ref ? { source_plan: { step, matchingTable: fields => {
          try { return store.matchingTable(scope, ref, fields); } catch { return undefined; }
        }, captureTable: fields => {
          if (!sourceRead) return;
          const columns = options.observedTable?.(sourceRead.page, sourceRead.url);
          const expected_unique_headers = [...new Set(fields)];
          if (columns && expected_unique_headers.length <= 12 && expected_unique_headers.every(field => columns.includes(field))) {
            return { do: 'table', page: sourceRead.page, expected_unique_headers };
          }
        } } } : {}) });
    }
  }
  assertActive();
  if (Date.now() - started > 2_000) throw browserDataError('pipeline exceeded its time budget');
  let value = step.return ? Object.fromEntries(step.return.map(name => [name, values[name]])) : current;
  if (step.select) {
    const fields = step.select;
    const columns = tableSchema(value);
    const absent = columns && fields.find(field => !columns.includes(field));
    if (absent) throw browserDataError(`select column ${absent} is absent; use returned data_fields`);
    const project = (row: unknown): unknown => {
      if (!record(row)) throw browserDataError('select needs an object or object rows');
      for (const field of fields) if (!Object.hasOwn(row, field)) throw browserDataError(`select column ${field} is absent; use returned data_fields`);
      return Object.fromEntries(fields.map(field => [field, row[field]]));
    };
    if (Array.isArray(value)) {
      const links = linksFor(value);
      const projected = value.map(project);
      if (links) linkedRows.set(projected, links);
      value = retainSchema(projected, columns && fields);
    } else value = project(value);
  }
  const returned = step.return?.find(name => Array.isArray(values[name]) && (!step.select || step.select.includes(name)));
  const returnValue = returned === undefined ? undefined : values[returned];
  const namedColumns = tableSchema(returnValue), positionalColumns = positionalSchema(returnValue);
  const arrayReturn = returned !== undefined && Array.isArray(returnValue) && step.return?.every(name =>
    !Array.isArray(values[name]) || (isDeepStrictEqual(values[name], returnValue)
      && isDeepStrictEqual(tableSchema(values[name]), namedColumns)
      && isDeepStrictEqual(positionalSchema(values[name]), positionalColumns))) ? {
    field: returned, tableColumns: namedColumns, positionalColumns,
  } : undefined;
  const result = store.keep(scope, value, sources, [...parents], tableSchema(value), positionalSchema(value),
    { jsonRowSources: typeof value === 'string' ? jsonRowSources : undefined, comparisonIssues, arrayReturn,
      projectedRowLinks: linksFor(browserDataRows(value, arrayReturn)) });
  const branchValues = result.descriptor.source_complete ? browserSiblingFilterIds(step).flatMap(id => {
    const rows = values[id];
    return Array.isArray(rows) ? [[id, rows] as const] : [];
  }) : [];
  const retained_data = Object.fromEntries([...retained].map(([name, saved]) => [name,
    store.keep(scope, saved.value, saved.sources, saved.parents, tableSchema(saved.value), positionalSchema(saved.value),
      { jsonRowSources: saved.jsonRowSources, comparisonIssues: saved.comparisonIssues,
        projectedRowLinks: linksFor(saved.value) }).descriptor.data_ref]));
  // 2026-12-20 — a literal filter that matched nothing in one table capture cut short: the row it asks for may lie
  // past the capture's first rows (bench AR64, "Box 1517" in a 2,000-box list: Qwen sent the same table and filter
  // until the turn was stopped, 0 of 8 right). Its text lets a read search the whole page.
  const cutTable = !result.descriptor.source_complete && Array.isArray(value) && value.length === 0
    && sources.length === 1 && sources[0]!.kind === 'table' && sources[0]!.truncated ? sources[0] : undefined;
  const literal = cutTable === undefined ? undefined
    : (step.pipeline ?? []).map(browserLiteralFilter).find(filter => filter !== undefined && typeof filter.value !== 'boolean');
  const findText = literal === undefined ? '' : String(literal.value).trim();
  // A read's find is text unless it reads as CSS (`dom-adapter.ts` `isFindSelector`): text that opens on a letter or a
  // digit is never `#…`, `.…` or `[…]`. A tag-led one (`table.x`) still would be; its read refuses it with the reason.
  const capture_find = cutTable !== undefined && findText.length <= 200 && /^[\p{L}\p{N}]/u.test(findText)
    ? { page: cutTable.page, find: findText } : undefined;
  // 2026-12-21 — any filter, not only a literal one: the rows after the capture's are read by the same table step.
  const capture_next = cutTable?.next_step;
  const [firstOp, nextOp] = step.pipeline ?? [];
  const equality_selection = selected && original?.descriptor.source_complete && result.descriptor.source_complete
    && !step.return && !step.select && (!firstOp?.array || firstOp.array === '$input')
    && (step.pipeline?.length === 1 || step.pipeline?.length === 2 && nextOp?.array === undefined
      && (nextOp?.transform === 'table.rows' || nextOp?.transform === 'map'
        && Array.isArray(value) && equalitySelections.get(value)?.source === selected))
    ? literalEqualityFilter(firstOp) : undefined;
  const overlappingBounds = queryIssues.some(issue => issue.kind === 'overlapping_filter_bounds');
  const queryNote = [
    overlappingBounds && 'The filter at the reported operation kept every row with mode:"any". For a bounded interval, set mode:"all" on that filter so both bounds must match. Review later filters separately.',
    (!overlappingBounds || queryIssues.some(issue => issue.kind !== 'overlapping_filter_bounds'))
      && 'Check these query facts before answering or acting. field_not_observed means the selected field was absent from every input row; use the observed fields and selected representation. array_equality does not compare array contents structurally; use membership or an observed scalar field when that matches the request. empty_text_is_not_null counts empty strings tested by is_not_null. Use is_not_empty when text must be nonempty. An empty result and source_complete do not establish that the query selected the intended records. Values and source coverage are unchanged; no replacement query was executed.',
    queryIssues.some(issue => issue.kind === 'literal_row_template')
      && 'literal_row_template names an observed column from a filter.value template. Use other_field with that name for a same-row comparison.',
  ].filter(Boolean).join(' ');
  return { ...result, ...(retained.size ? { retained_data } : {}),
    ...(branchValues.length ? { branch_values: Object.fromEntries(branchValues) } : {}),
    ...(equality_selection ? { equality_selection } : {}),
    ...(capture_find ? { capture_find } : {}),
    ...(capture_next ? { capture_next } : {}),
    ...(dateRange ? { date_range: dateRange } : {}),
    ...(currencyOutput && !step.return && (!step.select || step.select.includes(currencyOutput.field)) ? { currency_output: currencyOutput } : {}),
    ...(enrichmentInput === undefined ? {} : { enrichment_input: enrichmentInput }),
    ...(queryIssues.length || queryIssuesTruncated ? { query_diagnostics: { issues: queryIssues, truncated: queryIssuesTruncated,
      note: queryNote } } : {}),
    ...(numericOperations.length ? { numeric_operations: numericOperations } : {}),
    ...(ranking && result.descriptor.source_complete && !step.return ? { ranking } : {}),
    ...(joinCoverage.length ? { join_coverage: joinCoverage } : {}),
    ...(filterBranch ? { filter_branch: filterBranch } : {}),
    ...(groupMembers ? { group_members: groupMembers } : {}),
    ...(ref !== undefined && original ? { input_source: { data_ref: ref, kind: Array.isArray(initial) ? 'array' : original.descriptor.kind,
      selection: explicit.length ? 'explicit_operands' : step.source && !isBrowserDataLatest(step.source) ? 'explicit' : 'latest_in_batch',
      source_complete: selected ? original.descriptor.source_complete : initialSourceComplete,
      ...(inputMember === undefined ? {} : { array_member: inputMember }),
      ...(step.source && !isBrowserDataLatest(step.source) && options.latestIsCapture && options.latest && ref !== options.latest
        ? { latest_in_batch: options.latest, note: 'This step used its explicit input. The other reference identifies the latest browser capture in this batch.' }
        : {}) } } : {}) };
};

/** Read input snapshots in the same scope and keep trial outputs private. */
export function checkBrowserDataRetry(options: Pick<BrowserDataPipelineOptions, 'store' | 'scope' | 'assertActive'>,
  step: BrowserDataStep, deadline: number): BrowserDataComputation | undefined {
  const { store, scope, assertActive } = options;
  const scratch = createBrowserDataStore();
  const trial: BrowserDataStore = { ...store,
    keep: (access, value, sources, _parents, columns, positions, evidence) => scratch.keep(access, value, sources, [], columns, positions, evidence) };
  try {
    return runBrowserDataPipeline({ step, scope, store: trial, checkingRetry: true, assertActive: () => {
      assertActive();
      if (Date.now() > deadline) throw browserDataError('source check exceeded the pipeline time budget');
    } });
  } catch { assertActive(); }
}

const retainedRateBasis = (table: BrowserDataValue) => {
  const columns = table.descriptor.positional_columns ?? table.tableColumns;
  if (!table.descriptor.source_complete || !columns?.every((column): column is string => column !== null)
    || !Array.isArray(table.value) || !table.value.length) return;
  const cells = table.value.map(row => Array.isArray(row) ? row : record(row) ? columns.map(column => row[column]) : []);
  if (cells.some(row => row.length !== columns.length
    || row.some(cell => typeof cell !== 'string' && typeof cell !== 'number'))) return;
  return observedBrowserRateBasis(columns, cells.map(row => row.map(String)));
};

/** Reuse a unique, complete selection of the exact rate input after a duplicate-rate refusal. */
function checkRateSelection(options: BrowserDataPipelineOptions, step: BrowserDataStep, source: string, at: number,
  amounts: readonly unknown[], positions: BrowserPositionalColumns | undefined, deadline: number):
  { step: BrowserDataStep; proof: NonNullable<BrowserDataFailure['rate_selection']> } | undefined {
  const batch = options.batchComputations;
  const pipeline = step.pipeline!, convert = pipeline[at]!;
  const operand = Array.isArray(convert.rates) && convert.rates.length === 1 ? convert.rates[0] : convert.rates;
  if (!batch || !amounts.length || !dataRef(operand) || operand.data_ref === source) return;
  const rate_source = operand.data_ref;
  const completed = batch.prior.filter(item => item.source === rate_source && item.equality_selection);
  if (completed.length === 0) {
    return checkLaterRateSelection(options, step, source, at, amounts, positions, rate_source, deadline);
  }
  const [candidate] = completed;
  if (completed.length !== 1 || !candidate || batch.following?.some(later => {
    if (later.do !== 'data' || later.pipeline?.[0]?.transform !== 'filter') return false;
    const alias = browserDataReferenceName(later.source);
    return (alias === undefined ? later.source : options.batch?.get(alias)) === rate_source;
  })) return;
  let original: BrowserDataValue | undefined, filtered: BrowserDataValue | undefined;
  try {
    original = options.store.readBounded(options.scope, rate_source, 128_000);
    filtered = options.store.readBounded(options.scope, candidate.data_ref, 128_000);
  } catch { return; }
  if (!original?.descriptor.source_complete || !filtered?.descriptor.source_complete
    || !Array.isArray(original.value) || !Array.isArray(filtered.value) || !filtered.value.length
    || filtered.value.length >= original.value.length || !filtered.descriptor.derived_from?.includes(rate_source)) return;
  const retry: BrowserDataStep = { do: 'data', source,
    pipeline: pipeline.map((op, index) => index === at ? { ...op, rates: { data_ref: candidate.data_ref } } : op),
    ...(step.return ? { return: step.return } : {}), ...(step.select ? { select: step.select } : {}) };
  if (JSON.stringify(retry).length > 2_000 || !checkBrowserDataRetry(options, retry, deadline)?.descriptor.source_complete) return;
  return { step: retry, proof: { selection_step: candidate.step, rate_source, selected_rate_ref: candidate.data_ref } };
}

/** Verify the already authored rate selection and preserve the amount pipeline. */
function checkLaterRateSelection(options: BrowserDataPipelineOptions, step: BrowserDataStep, source: string, at: number,
  amounts: readonly unknown[], positions: BrowserPositionalColumns | undefined, rate_source: string, deadline: number) {
  const batch = options.batchComputations;
  if (!batch?.following?.length) return;
  const pipeline = step.pipeline!, convert = pipeline[at]!;
  let selection: BrowserDataStep | undefined, selection_step = 0;
  for (const [index, later] of batch.following.entries()) {
    if (later.do !== 'data') break;
    if (later.source !== rate_source || later.pipeline?.[0]?.transform !== 'filter') continue;
    if (selection) return;
    selection = later;
    selection_step = batch.position + index + 1;
  }
  const filter = selection?.pipeline?.[0], predicate = literalEqualityFilter(filter);
  if (!selection || !predicate || filter?.array !== undefined && filter.array !== '$input') return;
  let rates: BrowserDataValue | undefined;
  try { rates = options.store.readBounded(options.scope, rate_source, 128_000); } catch { return; }
  if (!rates || !Array.isArray(rates.value) || !isDeepStrictEqual(retainedRateBasis(rates), convert.rate_basis)) return;
  const exactFilter: BrowserDataOperation = { transform: 'filter', ...predicate, operator: 'equal' };
  const filtered = checkBrowserDataRetry(options, { do: 'data', source: rate_source, pipeline: [exactFilter] }, deadline);
  if (!filtered?.descriptor.source_complete || !Array.isArray(filtered.value) || filtered.value.length === 0
    || filtered.value.length >= rates.value.length) return;
  const authored = checkBrowserDataRetry(options, selection, deadline);
  if (!authored?.descriptor.source_complete || !isDeepStrictEqual(authored.value, filtered.value)) return;

  const prefix = pipeline.slice(0, at), normalized = prefix.at(-1);
  const amountField = convert.amount_field;
  const rawAmountMissing = typeof amountField === 'string' && (positions ? !positions.includes(amountField)
    : amounts.every(row => record(row) && !Object.hasOwn(row, amountField)));
  const useNormalized = convert.array === '$input' && at === 1 && normalized?.transform === 'map'
    && normalized.apply === 'to_number' && normalized.output_field === amountField && rawAmountMissing
    && (normalized.array === undefined || normalized.array === '$input');
  const ids = new Set(pipeline.map(op => op.id));
  const name = (base: string) => {
    let id = base;
    for (let i = 2; ids.has(id); i++) id = base + '_' + i;
    ids.add(id);
    return id;
  };
  let array = convert.array ?? '$input';
  if (normalized && (convert.array === undefined || useNormalized)) {
    const id = normalized.id ?? name('amount_rows');
    prefix[at - 1] = { ...normalized, id };
    array = '$' + id;
  }
  const rateId = name('selected_rates');
  const retry: BrowserDataStep = { do: 'data', source, pipeline: [...prefix,
    { ...exactFilter, array: { data_ref: rate_source }, id: rateId },
    { ...convert, array, rates: '$' + rateId }, ...pipeline.slice(at + 1)],
    ...(step.return ? { return: step.return } : {}), ...(step.select ? { select: step.select } : {}) };
  if (JSON.stringify(retry).length > 2_000) return;
  const checked = checkBrowserDataRetry(options, retry, deadline);
  if (checked?.descriptor.source_complete && checked.descriptor.row_count === amounts.length) {
    return { step: retry, proof: { selection_step, rate_source, ...(useNormalized ? { normalized_amount: true as const } : {}) } };
  }
}

/** Use an additional witnessed rate source with the same authored selection
 * and rate basis. The original conversion must succeed with exactly one candidate. */
function checkCurrencyRateRetry(options: BrowserDataPipelineOptions, op: BrowserDataOperation,
  amounts: string | undefined, rates: string | undefined, deadline: number): BrowserDataStep | undefined {
  const prior = options.batchComputations?.prior ?? [];
  const selection = prior.find(item => item.data_ref === rates)?.equality_selection;
  if (!amounts || !rates || !selection || amounts === rates) return;
  const observed = (ref: string): boolean => {
    try { return isDeepStrictEqual(retainedRateBasis(options.store.read(options.scope, ref)), op.rate_basis); }
    catch { return false; }
  };
  if (!observed(rates)) return;
  const { array: _array, ...conversion } = op;
  let checked: BrowserDataStep | undefined;
  const seen = new Set([rates, amounts]);
  for (const candidate of prior) {
    options.assertActive();
    if (Date.now() > deadline) return;
    if (seen.has(candidate.data_ref) || !isDeepStrictEqual(candidate.equality_selection, selection)) continue;
    seen.add(candidate.data_ref);
    if (!observed(candidate.data_ref)) continue;
    const retry: BrowserDataStep = { do: 'data', source: amounts,
      pipeline: [{ ...conversion, rates: [{ data_ref: rates }, { data_ref: candidate.data_ref }] }] };
    const trial = checkBrowserDataRetry(options, retry, deadline);
    if (!trial?.descriptor.source_complete || !trial.descriptor.row_count) continue;
    if (checked) return;
    checked = retry;
  }
  return checked;
}

/** A typed array operand can refer to a named return object. Expose its
 * sole array as a separate checked read and keep the original object intact. */
function checkArrayMember(options: BrowserDataPipelineOptions, source: string, parameter: string,
  input: Record<string, unknown>, deadline: number): BrowserDataFailure['array_member'] {
  const members = Object.entries(input).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]));
  if (members.length !== 1 || Date.now() >= deadline) return;
  const [field, values] = members[0]!;
  const step: BrowserDataStep = { do: 'data', source,
    pipeline: [{ transform: 'project', expression: '{{item[' + JSON.stringify(field) + ']}}' }] };
  const proof = { parameter, field, row_count: values.length, step };
  if (!isBrowserArrayMember(proof)) return;
  const checked = checkBrowserDataRetry(options, step, deadline);
  if (checked && isDeepStrictEqual(checked.value, values)) return proof;
}

/** A map can expose an unrelated implicit starting dataset. Verify the
 * original append order and project every explicitly named input. */
function checkMappedAppend(options: BrowserDataPipelineOptions, step: BrowserDataStep, start: BrowserDataValue | undefined,
  input: unknown, at: number, missing: NonNullable<BrowserDataFailure['map_input']>, deadline: number): BrowserDataStep | undefined {
  if (at < 2 || at > 4 || (step.source !== undefined && !isBrowserDataLatest(step.source))
    || !start?.descriptor.source_complete || !Array.isArray(start.value) || missing.row_index >= start.value.length
    || missing.path.length !== 1 || !Array.isArray(input) || !isDeepStrictEqual(input.slice(0, start.value.length), start.value)
    || step.return !== undefined || step.select !== undefined) return;
  const pipeline = step.pipeline!;
  const projection = pipeline[at]!;
  if (!missingDirectMapFields(projection, start.value)?.includes(missing.path[0]!)) return;
  const append = pipeline.slice(0, at);
  const operands = new Set([start.descriptor.data_ref]);
  let offset = start.value.length;
  for (const operation of append) {
    if (operation.transform !== 'array.concat' || !Object.keys(operation).every(key => key === 'transform' || key === 'other')
      || !dataRef(operation.other) || operands.has(operation.other.data_ref) || Date.now() >= deadline) return;
    const ref = operation.other.data_ref;
    operands.add(ref);
    let rows: BrowserDataValue | undefined;
    try { rows = options.store.readBounded(options.scope, ref, 128_000); }
    catch { return; }
    if (!rows?.descriptor.source_complete || !Array.isArray(rows.value) || !rows.value.length
      || !isDeepStrictEqual(input.slice(offset, offset + rows.value.length), rows.value)) return;
    offset += rows.value.length;
  }
  if (offset !== input.length || !dataRef(append[0]?.other)) return;
  const retry: BrowserDataStep = { do: 'data', source: append[0].other.data_ref, pipeline: [...append.slice(1), projection] };
  if (JSON.stringify(retry).length > 1_200) return;
  const checked = checkBrowserDataRetry(options, retry, deadline);
  if (checked?.descriptor.source_complete && checked.descriptor.row_count === offset - start.value.length) return retry;
}

/** A leading list of distinct append operands can already include the
 * implicit starting dataset. Check the explicit list without adding it twice. */
function checkRepeatedConcat(options: BrowserDataPipelineOptions, step: BrowserDataStep, latest: BrowserDataValue,
  transform: 'table.concat' | 'array.concat', deadline: number): BrowserDataFailure['repeated_concat'] {
  if (transform === 'table.concat' && isBrowserDataLatest(step.source)) {
    const checked = checkRepeatedPositionalAppend(options, step, latest, deadline);
    if (checked) return checked;
  }
  const { pipeline = [] } = step;
  const refs: string[] = [];
  const append: BrowserDataOperation[] = [];
  for (const { id: _id, ...op } of pipeline) {
    if (op.transform !== transform) break;
    if (!Object.keys(op).every(key => key === 'transform' || key === 'other'
      || key === 'schema' && transform === 'table.concat' && op.schema === 'strict')
      || !dataRef(op.other) || !BROWSER_DATA_REF.test(op.other.data_ref)) return;
    refs.push(op.other.data_ref);
    append.push(op);
  }
  if (refs.length < 2) return;
  const { data_ref: source, derived_from } = latest.descriptor;
  const operand = step.source === undefined ? refs.indexOf(source) + 1 : 0;
  if (new Set(refs).size !== refs.length) {
    // Identical table snapshots can share one retained ref. Distinct capture
    // names still matter: neither collapse them nor add an implicit extra copy.
    if (operand && options.latestIsCapture && latest.descriptor.sources[0]?.kind === 'table') {
      const names = options.step.pipeline?.slice(0, refs.length).map(op => browserDataAlias(op.other));
      if (names?.every(Boolean) && new Set(names).size === refs.length) {
        throw browserDataError('Named inputs share a table snapshot and the implicit starting table is already listed. '
          + 'Set source to the first intended data_ref and append each remaining input in order, including any intended repeats.');
      }
    }
    return;
  }
  if (operand === 0) {
    const [parent] = derived_from ?? [];
    if (transform !== 'table.concat' || !parent || derived_from?.length !== 1 || !refs.includes(parent)
      || append.some(op => op.schema !== 'strict') || pipeline.slice(append.length).some(op => op.transform !== 'filter' || op.array !== undefined)
      || step.return !== undefined || step.select !== undefined || step.retain?.length) return;
    const firstId = pipeline[0]?.id;
    if (firstId && options.retain?.has(firstId)) return;
    return checkRepeatedSelection(options, step, latest, parent, refs, deadline);
  }
  const retry: BrowserDataStep = { do: 'data', source: refs[0], pipeline: append.slice(1) };
  if (JSON.stringify(retry).length > 2_000) return;
  const checked = checkBrowserDataRetry(options, retry, deadline);
  if (checked?.descriptor.source_complete && Array.isArray(checked.value) && checked.value.length) {
    return { operand, row_count: checked.value.length, step: retry };
  }
}

function adjacentEqualitySelections(options: BrowserDataPipelineOptions, source: string):
  readonly [BrowserBatchComputation, BrowserBatchComputation] | undefined {
  const batch = options.batchComputations;
  if (!batch) return;
  const [left, right] = batch.prior.slice(-2);
  if (!left?.equality_selection || right?.data_ref !== source || right.step !== batch.position - 1
    || left.step !== right.step - 1 || left.source === right.source || left.data_ref === source
    || !isDeepStrictEqual(left.equality_selection, right.equality_selection)
    || batch.prior.slice(0, -2).some(item => isDeepStrictEqual(item.equality_selection, left.equality_selection))) return;
  return [left, right];
}

/** Preserve the checked selections and the authored named array when the
 * implicit left input repeats the only listed right operand. */
function checkRepeatedSelectionGroup(options: BrowserDataPipelineOptions, step: BrowserDataStep,
  latest: BrowserDataValue, deadline: number): BrowserDataFailure['checked_concat'] {
  const [append, ...suffix] = step.pipeline ?? [];
  const { data_ref: source } = latest.descriptor;
  if (!append || append.array !== undefined || !dataRef(append.other) || append.other.data_ref !== source
    || Object.keys(append).some(key => !['transform', 'other', 'schema', 'id'].includes(key))
    || !(append.transform === 'array.concat' || append.transform === 'table.concat' && append.schema === 'strict')) return;
  const shape = browserConcatProjection(suffix);
  if (shape?.group === undefined) return;
  const selections = adjacentEqualitySelections(options, source);
  if (!selections) return;
  const [left, right] = selections;
  let first: BrowserDataValue | undefined;
  try { first = options.store.readBounded(options.scope, left.data_ref, 128_000); }
  catch { return; }
  if (!first) return;
  function cells({ descriptor, value }: BrowserDataValue, columns: readonly string[]) {
    if (!descriptor.source_complete || !descriptor.fields_complete || !Array.isArray(value) || !value.length) return;
    if (descriptor.positional_columns) {
      if (isDeepStrictEqual(descriptor.positional_columns, columns)
        && value.every(row => Array.isArray(row) && row.length === columns.length)) return value;
      return;
    }
    if (sameColumns(descriptor.fields.map(field => field.field), columns)
      && value.every(row => record(row) && columns.every(column => Object.hasOwn(row, column)))) {
      return value.map(row => columns.map(column => row[column]));
    }
  }
  const leftRows = cells(first, shape.columns), rightRows = cells(latest, shape.columns);
  if (!leftRows || !rightRows || leftRows.length + rightRows.length > BROWSER_DATA_LIMITS.rows) return;
  const retry: BrowserDataStep = { do: 'data', source: left.data_ref, pipeline: [
    { transform: 'table.concat', schema: 'strict', other: { data_ref: right.data_ref } }, ...suffix,
  ] };
  if (JSON.stringify(retry).length > 2_000) return;
  const checked = checkBrowserDataRetry(options, retry, deadline);
  const rows = [...leftRows, ...rightRows];
  if (checked?.descriptor.source_complete && checked.value === JSON.stringify({ [shape.group]: rows })) {
    return { source_steps: [left.step, right.step], added_fields: [], row_count: rows.length, step: retry };
  }
}

/** Recover the distinct preceding selection when a projected union starts
 * from its own right operand. Check the two retained inputs without running
 * any of the later operations. */
function checkRepeatedPositionalAppend(options: BrowserDataPipelineOptions, step: BrowserDataStep,
  latest: BrowserDataValue, deadline: number): BrowserDataFailure['repeated_concat'] {
  const [append, projection] = step.pipeline ?? [];
  const { data_ref: source, positional_columns: columns, source_complete } = latest.descriptor;
  if (append?.schema !== 'union' || append.array !== undefined
    || !dataRef(append.other) || append.other.data_ref !== source || projection?.transform !== 'table.rows'
    || projection.array !== undefined || !columns || !isDeepStrictEqual(columns, projection.columns)
    || !source_complete || !Array.isArray(latest.value) || !latest.value.length) return;
  const selections = adjacentEqualitySelections(options, source);
  if (!selections) return;
  const [left] = selections;
  let first: BrowserDataValue | undefined;
  try { first = options.store.readBounded(options.scope, left.data_ref, 128_000); }
  catch { return; }
  if (!first?.descriptor.source_complete || !isDeepStrictEqual(first.descriptor.positional_columns, columns)
    || !Array.isArray(first.value) || !first.value.length || first.value.length + latest.value.length > BROWSER_DATA_LIMITS.rows) return;
  const retry: BrowserDataStep = { do: 'data', source: left.data_ref, pipeline: [
    { transform: 'table.concat', schema: 'strict', other: { data_ref: source } },
    { transform: 'table.rows', columns },
  ] };
  if (JSON.stringify(retry).length > 2_000) return;
  const checked = checkBrowserDataRetry(options, retry, deadline);
  const rows = [...first.value, ...latest.value];
  if (checked?.descriptor.source_complete && isDeepStrictEqual(checked.descriptor.positional_columns, columns)
    && isDeepStrictEqual(checked.value, rows)) return { operand: 2, row_count: rows.length, step: retry };
}

/** Only omit a leading selection when the checked result removes an extra
 * copy of retained rows. Separate sources may contain identical rows. */
function checkRepeatedSelection(options: BrowserDataPipelineOptions, step: BrowserDataStep, latest: BrowserDataValue,
  parent: string, operands: readonly string[], deadline: number): BrowserDataFailure['repeated_concat'] {
  const subset = (rows: readonly unknown[], within: readonly unknown[]) => {
    let matched = 0;
    for (const row of within) {
      if (Date.now() >= deadline) return false;
      if (!isDeepStrictEqual(rows[matched], row)) continue;
      matched += 1;
      if (matched === rows.length) return true;
    }
    return false;
  };
  let raw: BrowserDataValue | undefined;
  try { raw = options.store.readBounded(options.scope, parent, 128_000); }
  catch { return; }
  if (!latest.descriptor.source_complete || !raw?.descriptor.source_complete || !latest.tableColumns || !raw.tableColumns
    || !sameColumns(latest.tableColumns, raw.tableColumns) || !Array.isArray(latest.value) || !Array.isArray(raw.value)
    || latest.value.length >= raw.value.length || !subset(latest.value, raw.value)) return;
  const retry: BrowserDataStep = { do: 'data', source: operands[0], pipeline: step.pipeline?.slice(1),
    ...(step.as === undefined ? {} : { as: step.as }) };
  if (JSON.stringify(retry).length > 2_000) return;
  const checked = checkBrowserDataRetry(options, retry, deadline);
  if (!checked?.descriptor.source_complete || !Array.isArray(checked.value) || checked.value.length === 0) return;
  const original = checkBrowserDataRetry(options, { ...step, source: latest.descriptor.data_ref }, deadline);
  if (!original?.descriptor.source_complete || !Array.isArray(original.value)) return;
  const removed = original.value.length - checked.value.length;
  if (removed > 0 && removed <= latest.value.length
    && isDeepStrictEqual(original.value.slice(removed), checked.value) && subset(original.value.slice(0, removed), checked.value)) {
    return { operand: operands.indexOf(parent) + 1, covered_by: parent, row_count: checked.value.length, step: retry };
  }
}

/** Check disjoint published groups against the complete earlier results.
 * A form fill can use the rebuilt draft after its explicit inputs are reviewed. */
function checkReportAppendInputs(options: BrowserDataPipelineOptions, step: BrowserDataStep, source: string, deadline: number):
  { step: BrowserDataStep; groups: NonNullable<BrowserDataFailure['checked_report_append']> } | undefined {
  const batch = options.batchComputations, pipeline = step.pipeline;
  const fill = batch?.following?.[0], name = browserDataOutputName(step);
  if (!batch || !pipeline || !name || fill?.do !== 'type'
    || browserDataReferenceName(namespacedDataAlias(fill.value_from) ?? fill.value_from) !== name
    || step.return !== undefined || step.select !== undefined) return;
  const groups = browserReportAppendGroups(pipeline);
  if (!groups || groups.some(group => pipeline[group.start]?.array !== undefined)) return;
  const appendInputs = groups.map(group => pipeline.slice(group.start, group.projection).flatMap(op => {
    return dataRef(op.other) ? [op.other.data_ref] : [];
  }));
  if (appendInputs.some((refs, index) => refs.length !== groups[index]!.projection - groups[index]!.start)) return;
  const rights = appendInputs.flat();
  if (new Set(rights).size !== rights.length) return;

  const earlier = [];
  for (const entry of batch.prior) {
    if (Date.now() >= deadline) return;
    options.assertActive();
    let value: BrowserDataValue | undefined;
    try { value = options.store.readBounded(options.scope, entry.data_ref, 128_000); }
    catch { return; }
    if (!value?.descriptor.source_complete || !value.descriptor.fields_complete) return;
    if (Array.isArray(value.value)) {
      const columns = value.descriptor.fields.map(field => field.field);
      earlier.push({ entry, columns, rows: value.value as unknown[] });
    }
  }
  const fixed = [...pipeline], expected: Record<string, string[][]> = {};
  const proof: NonNullable<BrowserDataFailure['checked_report_append']> = [];
  const used = new Set<string>();
  for (const [index, { name: groupName, columns, start }] of groups.entries()) {
    const right = appendInputs[index]!;
    const candidates = earlier.filter(input => sameColumns(input.columns, columns));
    if (candidates.length !== right.length + 1 || !candidates.every(({ entry, rows }, position) =>
      rows.length > 0 && !used.has(entry.data_ref) && (position === 0
        ? !rights.includes(entry.data_ref)
        : entry.data_ref === right[position - 1] && entry.step === candidates[position - 1]!.entry.step + 1))) return;
    const [first] = candidates;
    if (!first || index === 0 && candidates.some(input => input.entry.data_ref === source)) return;
    // The second and later implicit inputs are the preceding projected rows.
    if (index > 0 && columns.every(column => groups[index - 1]!.columns.includes(column))) return;
    const cells: string[][] = [];
    for (const { entry, rows } of candidates) {
      used.add(entry.data_ref);
      for (const row of rows) {
        if (!record(row) || !columns.every(column => Object.hasOwn(row, column)
          && (row[column] === null || ['string', 'boolean', 'number'].includes(typeof row[column])))) return;
        cells.push(columns.map(column => tableCell(row[column])));
        if (cells.length > BROWSER_DATA_LIMITS.rows) return;
      }
    }
    fixed[start] = { ...fixed[start]!, array: { data_ref: first.entry.data_ref } };
    expected[groupName] = cells;
    proof.push({ name: groupName, row_count: cells.length });
  }
  if (!used.has(source)) return;
  const repair: BrowserDataStep = { do: 'data', source, pipeline: fixed };
  if (JSON.stringify(repair).length > 2_000) return;
  const checked = checkBrowserDataRetry(options, repair, deadline);
  if (checked?.descriptor.source_complete && typeof checked.value === 'string'
    && isDeepStrictEqual(JSON.parse(checked.value), expected)) return { step: repair, groups: proof };
}

/** Recover the leading strict append from verified row extensions. A
 * later unrelated result can otherwise become the implicit starting input. */
function checkBatchConcat(options: BrowserDataPipelineOptions, step: BrowserDataStep, source: string, deadline: number, schemaMismatch = false):
  Pick<BrowserDataFailure, 'checked_concat' | 'concat_input_missing'> | undefined {
  const latestAlias = isBrowserDataLatest(step.source);
  if ((step.source !== undefined && !latestAlias) || !options.batchComputations) return;
  const { position, prior } = options.batchComputations;
  const rightRefs: string[] = [];
  for (const operation of step.pipeline ?? []) {
    if (operation.transform !== 'table.concat') break;
    if (operation.array !== undefined || operation.schema !== 'strict' || !dataRef(operation.other)) return;
    rightRefs.push(operation.other.data_ref);
  }
  if (rightRefs.length < 1 || rightRefs.length > 3) return;
  const latest = prior.at(-1);
  if (!latest || latest.data_ref !== source || latest.step !== position - 1) return;
  let inputs = prior.slice(-rightRefs.length - 1);
  let incompatible_latest_step: number | undefined;
  const suffix = step.pipeline?.slice(rightRefs.length) ?? [];
  const projection = browserConcatProjection(suffix);
  const repeated = rightRefs.at(-1) === source && rightRefs.every((ref, index) => inputs[index + 1]?.data_ref === ref);
  if (!repeated && !schemaMismatch) return;
  const projected = repeated ? projection?.columns : undefined;
  if (repeated) {
    if (!projected) return;
  } else if (latestAlias || rightRefs.some((ref, index) => inputs[index + 1]?.source !== ref)) {
    // Right operands can name the original inputs or the computed results.
    // The ordered match must identify one sibling group and one predecessor.
    const candidates = prior.flatMap((_, index) => index > 0 && index + rightRefs.length < prior.length
      && ((!latestAlias || projection?.group !== undefined)
        && rightRefs.every((ref, offset) => prior[index + offset]?.data_ref === ref)
        || latestAlias && rightRefs.every((ref, offset) => prior[index + offset]?.source === ref))
      ? [prior.slice(index - 1, index + rightRefs.length)] : []);
    if (candidates.length !== 1) return;
    inputs = candidates[0]!;
    incompatible_latest_step = latest.step;
  }
  if (inputs.length !== rightRefs.length + 1
    || new Set(inputs.map(input => input.source)).size !== inputs.length
    || new Set(inputs.map(input => input.data_ref)).size !== inputs.length
    || inputs.some((input, index) => input.step !== inputs[0]!.step + index)) return;

  const expected: unknown[] = [];
  let originalColumns: string[] | undefined;
  let computedColumns: string[] | undefined;
  let firstColumns: string[] | undefined;
  for (const [index, input] of inputs.entries()) {
    if (Date.now() >= deadline) return;
    options.assertActive();
    let raw: BrowserDataValue | undefined, computed: BrowserDataValue | undefined;
    try {
      raw = options.store.readBounded(options.scope, input.source, 128_000);
      computed = options.store.readBounded(options.scope, input.data_ref, 128_000);
    } catch { return; }
    if (!raw?.descriptor.source_complete || !computed?.descriptor.source_complete
      || !raw.descriptor.fields_complete || !computed.descriptor.fields_complete
      || !Array.isArray(raw.value) || !raw.value.length || !Array.isArray(computed.value)
      || raw.value.length !== computed.value.length || expected.length + computed.value.length > BROWSER_DATA_LIMITS.rows) return;
    const originals = raw.descriptor.fields.map(field => field.field);
    const calculated = computed.descriptor.fields.map(field => field.field);
    originalColumns ??= originals;
    if (projected && index === 0) firstColumns = calculated;
    else {
      computedColumns ??= calculated;
      if (!sameColumns(computedColumns, calculated) || calculated.length < originals.length
        || calculated.length === originals.length && !projected) return;
    }
    if (!originals.length || !sameColumns(originalColumns, originals)
      || !originals.every(column => calculated.includes(column))) return;
    for (const [index, row] of raw.value.entries()) {
      const output = computed.value[index];
      if (!record(row) || !record(output) || Object.keys(row).length !== originals.length
        || Object.keys(output).length !== calculated.length
        || !calculated.every(column => Object.hasOwn(output, column) && (output[column] === null || typeof output[column] !== 'object'))
        || !originals.every(column => Object.hasOwn(row, column) && Object.is(row[column], output[column]))) return;
    }
    expected.push(...computed.value);
  }
  if (projected && firstColumns) {
    if (!projected.every(column => computedColumns!.includes(column))
      || !firstColumns.every(column => computedColumns!.includes(column))) return;
    const fields = projected.filter(column => !firstColumns!.includes(column));
    if (fields.length) {
      if (fields.length > 12) return;
      return { concat_input_missing: { source_step: inputs[0]!.step, data_ref: inputs[0]!.data_ref, fields,
        repeated_operand: rightRefs.length, append_sources: rightRefs } };
    }
    if (!sameColumns(firstColumns, computedColumns!)) return;
  }
  if (incompatible_latest_step !== undefined) {
    const chosen = new Set(inputs.map(input => input.data_ref));
    if (chosen.has(source)) return;
    // An alternative with the same schema makes the omitted input
    // ambiguous. This includes another compatible result after the group.
    try {
      if (prior.some(input => {
        if (chosen.has(input.data_ref)) return false;
        const other = options.store.describe(options.scope, input.data_ref);
        return other.kind === 'array' && (!other.fields_complete
          || sameColumns(computedColumns!, other.fields.map(field => field.field)));
      })) return;
    } catch { return; }
  }
  const added_fields = computedColumns!.filter(column => !originalColumns!.includes(column));
  if (added_fields.length > 12 || Date.now() >= deadline) return;
  const retry: BrowserDataStep = { do: 'data', source: inputs[0]!.data_ref, pipeline: inputs.slice(1).map(input =>
    ({ transform: 'array.concat', other: { data_ref: input.data_ref } })) };
  const checked = checkBrowserDataRetry(options, retry, deadline);
  if (!checked?.descriptor.source_complete || !isDeepStrictEqual(checked.value, expected)) return;
  let verified = retry;
  if (projection?.group !== undefined && projection.columns.every(column => computedColumns!.includes(column))) {
    const shaped = { ...retry, pipeline: [...retry.pipeline!, ...suffix] };
    if (JSON.stringify(shaped).length <= 2_000) {
      const result = checkBrowserDataRetry(options, shaped, deadline);
      const cells = expected.map(row => projection.columns.map(column => (row as Record<string, unknown>)[column]));
      const wanted = JSON.stringify({ [projection.group]: cells });
      if (result?.descriptor.source_complete && result.value === wanted) verified = shaped;
    }
  }
  if (!added_fields.length && verified === retry) return;
  const enrichment_inputs = checkEnrichmentInputs(options, inputs, deadline);
  return { checked_concat: { step: verified, source_steps: inputs.map(input => input.step), added_fields, row_count: expected.length,
    ...(incompatible_latest_step === undefined ? {} : { incompatible_latest_step }),
    ...(enrichment_inputs ? { enrichment_inputs } : {}) } };
}


/** Keep the original inputs and test the exact prefix in a private store.
 * Offer an operand swap only to keep the explicitly selected source rows. */
function checkEnrichmentMapping(options: BrowserDataPipelineOptions, step: BrowserDataStep, source: string, index: number,
  input: { left: unknown[]; right: unknown[]; leftRef?: string; rightRef?: string;
    leftColumns?: BrowserPositionalColumns; rightColumns?: BrowserPositionalColumns },
  deadline: number): { step: BrowserDataStep; kind: NonNullable<BrowserDataFailure['enrichment_mapping']> } | undefined {
  const pipeline = step.pipeline!, op = pipeline[index]!;
  const direct = reverseBrowserEnrichmentFields(op.fields, input.right, input.rightColumns);
  let kind: NonNullable<BrowserDataFailure['enrichment_mapping']> = 'fields';
  let operation: BrowserDataOperation, rows = input.left.length;
  if (direct) {
    operation = { ...op, fields: direct };
  } else {
    if (step.source !== source || input.rightRef !== source || !input.leftRef || input.leftRef === source
      || op.array === undefined || !record(op.fields) || typeof op.key !== 'string'
      || Object.keys(op.fields).some(field => input.rightColumns?.includes(field)
        || input.right.some(row => browserDataField(row, field) !== undefined))) return;
    const fields = reverseBrowserEnrichmentFields(op.fields, input.left, input.leftColumns);
    if (!fields) return;
    kind = 'fields_and_operands';
    rows = input.right.length;
    operation = { ...op, array: { data_ref: source }, with: { data_ref: input.leftRef },
      key: op.with_key ?? op.key, with_key: op.key, fields };
  }
  const retry: BrowserDataStep = { do: 'data', source, pipeline: [...pipeline.slice(0, index), operation] };
  if (JSON.stringify(retry).length > 2_000) return;
  const checked = checkBrowserDataRetry(options, retry, deadline);
  if (checked?.descriptor.source_complete && checked.descriptor.row_count === rows) return { step: retry, kind };
}

/** Match typed keys using the same field lookup as the unique enrichment. */
function enrichmentKeyCoverage(op: Record<string, unknown>, left: unknown, right: unknown): BrowserDataFailure['enrichment_keys'] {
  const left_key = op.key, right_key = op.with_key ?? left_key;
  if (op.match !== 'unique' || typeof left_key !== 'string' || !left_key || left_key.length > 160
    || typeof right_key !== 'string' || !right_key || right_key.length > 160
    || !Array.isArray(left) || !left.length || !Array.isArray(right) || right.length < 2) return;
  const valid = (value: unknown): value is string | number | boolean =>
    typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value);
  const leftKeys = left.map(row => browserDataField(row, left_key));
  const rightKeys = right.map(row => browserDataField(row, right_key));
  if (!leftKeys.every(valid) || !rightKeys.every(valid)) return;
  const represented = new Set(rightKeys);
  return { left_key, right_key, left_rows: leftKeys.length, right_rows: rightKeys.length,
    matched_left_rows: leftKeys.filter(key => represented.has(key)).length };
}

/** This selection covers exactly the right keys the enrichment used. */
function selectedEnrichmentInput(selection: BrowserEqualitySelection, params: Record<string, unknown>,
  left: unknown, right: unknown): BrowserEnrichmentSelection | undefined {
  const leftKey = params.key, rightKey = params.with_key ?? leftKey;
  if (params.match !== 'unique' || typeof leftKey !== 'string' || typeof rightKey !== 'string'
    || !Array.isArray(left) || !left.length || !Array.isArray(right) || !right.length) return;
  const key = (row: unknown, field: string) => {
    const value = browserDataField(row, field);
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
  };
  const expected = new Set(left.map(row => key(row, leftKey)));
  if (expected.has(undefined) || expected.size !== right.length
    || right.some(row => !expected.has(key(row, rightKey)))) return;
  return { ...selection, row_count: right.length };
}

/** Reproduce the exact filtered enrichment inputs beside the checked
 * append. Keep the original text and source order for both outputs. */
function checkEnrichmentInputs(options: BrowserDataPipelineOptions, inputs: readonly BrowserBatchComputation[],
  deadline: number): NonNullable<BrowserDataFailure['checked_concat']>['enrichment_inputs'] {
  if (inputs.some(input => input.enrichment_input === null) || Date.now() >= deadline) return;
  const selections = inputs.flatMap(input => input.enrichment_input ? [input.enrichment_input] : []);
  const first = selections[0];
  if (!first || selections.length < 2 || new Set(selections.map(selection => selection.source)).size !== selections.length
    || selections.some(selection => selection.field !== first.field || !Object.is(selection.value, first.value))) return;
  try {
    const sources = selections.map(selection => options.store.describe(options.scope, selection.source));
    const columns = sources[0]!.fields.map(field => field.field);
    if (!columns.includes(first.field) || sources.some(source => !source.source_complete || !source.fields_complete
      || !sameColumns(columns, source.fields.map(field => field.field)))) return;
  } catch { return; }
  const step: BrowserDataStep = { do: 'data', source: first.source, as: 'enrichment_inputs', pipeline: [
    { transform: 'flatten', depth: 1, array: selections.map(selection => ({ data_ref: selection.source })) },
    { transform: 'filter', field: first.field, operator: 'equal', value: first.value },
  ] };
  if (!isBrowserEnrichmentInputsStep(step)) return;
  const row_count = selections.reduce((total, selection) => total + selection.row_count, 0);
  const checked = checkBrowserDataRetry(options, step, deadline);
  if (checked?.descriptor.source_complete && checked.descriptor.row_count === row_count) return { step, row_count };
}

/** Reproduce the same groups and attach their whole rows in source order. */
function checkGroupMembers(options: BrowserDataPipelineOptions, input: BrowserDataStep, operation: BrowserDataOperation,
  source: string, position: number, grouped: readonly unknown[], inputCount: number, deadline: number): BrowserGroupMembers | undefined {
  if (!record(operation.aggregate) || Date.now() >= deadline
    || Object.values(operation.aggregate).some(spec => record(spec) && spec.operator === 'values' && spec.field === undefined)) return;
  let members_field = 'members';
  for (let suffix = 2; Object.hasOwn(operation.aggregate, members_field)
    || grouped.some(row => record(row) && Object.hasOwn(row, members_field)); suffix++) {
    members_field = 'members_' + suffix;
  }
  const step = { do: 'data' as const, source, pipeline: [
    ...input.pipeline!.slice(0, position - 1),
    { ...operation, aggregate: { ...operation.aggregate, [members_field]: { operator: 'values' } } },
  ] };
  if (JSON.stringify(step).length > 1_650) return;
  const checked = checkBrowserDataRetry(options, step, deadline);
  if (!checked?.descriptor.source_complete || !Array.isArray(checked.value) || checked.value.length !== grouped.length) return;

  let member_count = 0;
  for (const [index, row] of checked.value.entries()) {
    if (!record(row)) return;
    const { [members_field]: members, ...values } = row;
    if (!Array.isArray(members) || !members.length || browserDataJson(values) !== browserDataJson(grouped[index])) return;
    member_count += members.length;
  }
  options.assertActive();
  if (member_count !== inputCount || Date.now() >= deadline) return;
  const result = { operation: position, members_field, member_count, step };
  if (isBrowserGroupMembers(result)) return result;
}

function literalEqualityFilter(op: BrowserDataOperation | undefined) {
  const predicate = browserLiteralFilter(op);
  if (predicate?.operator === 'equal') return { field: predicate.field, value: predicate.value };
}

/** Use an authored equality on the right input before its unique enrichment.
 * Check the entire data branch and account for every left row at the filter. */
function checkFilteredEnrichment(options: BrowserDataPipelineOptions, step: BrowserDataStep, source: string, index: number,
  left: unknown, right: unknown, rightRef: string | undefined, deadline: number):
  { step: BrowserDataStep; proof: NonNullable<BrowserDataFailure['filtered_enrichment']> } | undefined {
  const pipeline = step.pipeline!;
  const enrich = pipeline[index]!, follow = pipeline[index + 1];
  const predicate = literalEqualityFilter(follow);
  if (!predicate || !follow || !record(enrich.fields)
    || follow.array !== undefined && (enrich.id === undefined || follow.array !== '$' + enrich.id)
    || !Array.isArray(left) || !left.length || !left.every(record)
    || !Array.isArray(right) || !right.length || !right.every(record) || Date.now() >= deadline) return;
  const { field, value } = predicate;
  const mapped = Object.hasOwn(enrich.fields, field) ? enrich.fields[field] : undefined;
  if (mapped === undefined && left.some(row => Object.hasOwn(row, field))) return;
  const rightField = mapped ?? field;
  if (typeof rightField !== 'string' || !rightField || rightField.length > 160 || field.length > 160
    || !right.every(row => Object.hasOwn(row, rightField))) return;
  const rightInput = rightRef ? { data_ref: rightRef }
    : typeof enrich.with === 'string' && BROWSER_DATA_PIPELINE_REFERENCE.test(enrich.with) ? enrich.with : undefined;
  if (!rightInput) return;

  const prefix = pipeline.slice(0, index);
  const previous = prefix.at(-1);
  const mappedField = previous?.output_field;
  const projection = pipeline[index + 2];
  const convertedField = index === 1 && enrich.array === '$input' && previous?.transform === 'map'
    && previous.apply === 'to_number' && (previous.array === undefined || previous.array === '$input')
    && typeof mappedField === 'string' && !Object.hasOwn(enrich.fields, mappedField) && mappedField !== field
    && left.every(row => !Object.hasOwn(row, mappedField))
    && projection?.transform === 'map' && (projection.array === undefined || follow.id !== undefined && projection.array === '$' + follow.id)
    && conditionalMapFields(projection.expression)?.includes(mappedField) ? mappedField : undefined;
  const ids = new Set(pipeline.flatMap(operation => operation.id ? [operation.id] : []));
  const name = (base: string): string => {
    let id = base;
    for (let suffix = 2; ids.has(id); suffix++) id = base + '_' + suffix;
    ids.add(id);
    return id;
  };
  let leftInput = enrich.array;
  if (leftInput === undefined || convertedField) {
    const id = previous?.id ?? (previous && name('left_rows'));
    if (previous && !previous.id) prefix[prefix.length - 1] = { ...previous, id };
    leftInput = id === undefined ? '$input' : '$' + id;
  }
  const rightId = name('filtered_right');
  const filtered: BrowserDataOperation = { transform: 'filter', field: rightField, operator: 'equal', value, array: rightInput, id: rightId };
  const scopedJoin = { ...enrich, array: leftInput, with: '$' + rightId,
    fields: mapped === undefined ? { ...enrich.fields, [field]: rightField } : enrich.fields };
  const checkedPrefix = [...prefix, filtered, scopedJoin, follow];
  const retry: BrowserDataStep = { do: 'data', source, pipeline: [...checkedPrefix, ...pipeline.slice(index + 2)],
    ...(step.return === undefined ? {} : { return: step.return }), ...(step.select === undefined ? {} : { select: step.select }) };
  if (JSON.stringify(retry).length > 2_000) return;
  const observed = checkBrowserDataRetry(options, { do: 'data', source, pipeline: checkedPrefix }, deadline)?.descriptor;
  if (!observed?.source_complete || observed.row_count !== left.length
    || !checkBrowserDataRetry(options, retry, deadline)?.descriptor.source_complete) return;
  return { step: retry, proof: { field, right_field: rightField, matched_left_rows: left.length,
    ...(convertedField ? { converted_field: convertedField } : {}) } };
}

/** Complete a verified data step before the surrounding browser sequence
 * moves on. Auxiliary columns may feed an explicit projection, but cannot
 * change the shape of a returned or retained intermediate. */
function resumeFilteredEnrichment(options: BrowserDataPipelineOptions, step: BrowserDataStep, index: number,
  checked: NonNullable<ReturnType<typeof checkFilteredEnrichment>>, deadline: number): BrowserDataComputation | undefined {
  const [enrich, filter, projection, ...later] = step.pipeline!.slice(index);
  const { proof } = checked;
  if (Date.now() >= deadline || !enrich || !filter || !record(enrich.fields)) return;
  if (!Object.hasOwn(enrich.fields, proof.field) || proof.converted_field) {
    const visible = new Set([...(step.return ?? []), ...(options.retain ?? step.retain ?? [])]);
    if ([enrich.id, filter.id].some(id => id !== undefined && visible.has(id))) return;
    const refersToIntermediate = (value: unknown): boolean => {
      if (typeof value === 'string') return BROWSER_DATA_PIPELINE_REFERENCE.test(value);
      return (record(value) || Array.isArray(value)) && Object.values(value).some(refersToIntermediate);
    };
    const selected = projection === undefined && step.return === undefined && step.select !== undefined;
    const projected = projection?.transform === 'map' && later.length === 0
      && projection.apply === undefined && projection.output_field === undefined
      && (projection.array === undefined || filter.id !== undefined && projection.array === '$' + filter.id)
      && (record(projection.expression) || Array.isArray(projection.expression))
      && conditionalMapFields(projection.expression) !== undefined && !refersToIntermediate(projection.expression);
    if (!selected && !projected) return;
  }
  const { assertActive } = options;
  try {
    const resumed = runBrowserDataPipeline({ ...options, batch: undefined, checkingRetry: true,
      step: { ...step, pipeline: checked.step.pipeline }, assertActive: () => {
        assertActive();
        if (Date.now() >= deadline) throw browserDataError('pipeline exceeded its time budget');
      } });
    return { ...resumed, filtered_enrichment: { operation: index + 1, ...proof } };
  } catch {
    assertActive();
  }
}

/** Verify a separate branch using the same predicate on the original input. */
function checkFilterBranch(options: BrowserDataPipelineOptions, authored: BrowserDataStep,
  op: BrowserDataOperation, source: string, operation: number, operands: Record<string, unknown>, deadline: number): BrowserFilterBranch | undefined {
  if (op.array !== undefined || !Array.isArray(operands.array) || !operands.array.length || Date.now() >= deadline) return;
  const separate = browserReturnedTextFilterBranch(authored, operation);
  if (separate) {
    const step = { do: 'data', source, pipeline: separate } as const;
    if (JSON.stringify(step).length > 800) return;
    const alternative = checkBrowserDataRetry(options, step, deadline)?.descriptor;
    if (!alternative?.source_complete || !alternative.row_count) return;
    const result = { operation, preceding_rows: operands.array.length, matching_input_rows: alternative.row_count,
      previous_filter_input: true as const, step };
    if (isBrowserFilterBranch(result)) return result;
    return;
  }
  const after = literalEqualityFilter(op);
  if (!after) return;
  const before = literalEqualityFilter(authored.pipeline?.[operation - 2]);
  const consecutive = before?.field === after.field && before.value !== after.value;
  // Inspect the field that the transform actually used. The field adapter
  // can resolve a named column to a position or an alias for a dotted header.
  const condition = Array.isArray(operands.conditions) ? operands.conditions[0] : operands;
  const field = record(condition) ? condition.field : undefined;
  const absent = !consecutive && typeof field === 'string' && operands.array.every(row => getField(row, field) === undefined);
  if (!consecutive && !absent) return;
  const step: BrowserDataStep = { do: 'data', source, pipeline: [
    { transform: 'filter', operator: 'equal', ...after },
  ] };
  if (JSON.stringify(step).length > 800) return;
  const alternative = checkBrowserDataRetry(options, step, deadline)?.descriptor;
  if (!alternative?.source_complete || !alternative.row_count) return;
  const result = { operation, preceding_rows: operands.array.length, matching_input_rows: alternative.row_count,
    ...(absent ? { input_field_absent: true as const } : {}), step };
  if (isBrowserFilterBranch(result)) return result;
}

/** Verify an explicit left input against the original read-only pipeline.
 * Candidate inputs are named earlier results and the right operand stays bound. */
function checkJoinSourceStep(options: BrowserDataPipelineOptions, step: BrowserDataStep,
  join: NonNullable<BrowserDataFailure['join_input']>, missing: string, deadline: number): BrowserDataStep | undefined {
  const { store, scope, batch, assertActive, latest } = options;
  const first = step.pipeline?.[0];
  if (step.source !== undefined || !latest || !batch || first?.array !== undefined
    || join.left_source !== latest || !join.right_source || join.right_source === latest) return;
  const references = new Set([...batch.values()].filter((ref): ref is string =>
    ref !== null && ref !== latest && ref !== join.right_source));
  if (!references.size || references.size > 8) return;
  try {
    const tables = [...references].map(ref => store.describe(scope, ref)).filter(data => data.kind === 'array');
    if (tables.some(data => !data.fields_complete)) return;
    const [match, ambiguous] = tables.filter(data => data.fields.some(field => field.field === missing));
    if (!match?.source_complete || ambiguous) return;
    const candidate: BrowserDataStep = { do: 'data', source: match.data_ref, pipeline: step.pipeline,
      ...(step.return === undefined ? {} : { return: step.return }), ...(step.select === undefined ? {} : { select: step.select }) };
    if (JSON.stringify(candidate).length > 1_200) return;
    if (checkBrowserDataRetry(options, candidate, deadline)?.descriptor.source_complete) return candidate;
  } catch {
    assertActive();
  }
}

/** Preserve exact, small named values when an oversized sibling prevents
 * returning the whole object. The retained data reference still names it all. */
const scalarPreview = (value: unknown, maxChars: number): Record<string, unknown> | undefined => {
  if (!record(value) || maxChars < 8) return undefined;
  const entries: Array<[string, unknown]> = [];
  let used = 2;
  for (const [key, item] of Object.entries(value)) {
    if (key.length > 160 || !(item === null || typeof item === 'number' || typeof item === 'boolean'
      || typeof item === 'string' && item.length <= 512)) continue;
    const size = JSON.stringify(key).length + JSON.stringify(item).length + 1 + Number(entries.length > 0);
    if (used + size > maxChars) continue;
    entries.push([key, item]);
    used += size;
    if (entries.length === 16) break;
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

const withSiblingFilterValues = (answer: Record<string, unknown>, branches: BrowserDataComputation['branch_values'],
  maxChars: number): Record<string, unknown> => {
  if (!branches) return answer;
  const budget = Math.min(2_400, maxChars - JSON.stringify(answer).length - ',"branch_values":'.length);
  const reported: Record<string, unknown[]> = {};
  for (const [id, rows] of Object.entries(branches)) {
    const candidate = { ...reported, [id]: rows };
    if (JSON.stringify(candidate).length <= budget) reported[id] = rows;
  }
  return Object.keys(reported).length ? { ...answer, branch_values: reported } : answer;
};

const resultSourceDocument = ({ value, descriptor }: BrowserDataValue) => {
  if (!descriptor.source_complete || !descriptor.derived_from?.length || !record(value)) return;
  let binding: { document: BrowserDataSource; page_path: string[] } | undefined;
  for (const [field, address] of Object.entries(value)) {
    if (!isBrowserDataDocumentAddress(address)) continue;
    const matches = browserDataDocumentsAtAddress(descriptor.sources, address);
    if (matches.size > 1) return;
    const document = matches.values().next().value;
    if (!document) continue;
    if (binding && binding.document.page !== document.page) return;
    const page_path = [field];
    if (!binding && isBrowserActValuePath(page_path)) binding = { document, page_path };
  }
  if (binding) return {
    title: binding.document.title,
    page: binding.document.page,
    url: binding.document.url,
    click_args: { do: 'click', page_from: descriptor.data_ref, page_path: binding.page_path },
    note: 'For a click on this result, use click_args with the observed selector or exact control label. The retained result binds the click to this document.',
  };
};

export const browserDataResult = (result: BrowserDataValue & Partial<Pick<BrowserDataComputation, 'input_source' | 'join_coverage' | 'numeric_operations' | 'ranking' | 'currency_output' | 'date_range' | 'query_diagnostics' | 'filter_branch' | 'capture_find' | 'capture_next' | 'group_members' | 'filtered_enrichment' | 'rate_selection' | 'retained_data' | 'branch_values' | 'bound_as'>>,
  maxChars = Infinity): Record<string, unknown> => {
  const source = resultSourceDocument(result), linked = browserLinkedRead(result);
  const withSource = (answer: Record<string, unknown>) => {
    if (!source && !linked) return answer;
    const bound = { ...(source ? { source_document: source } : {}), ...(linked ? { linked_read: linked } : {}), ...answer };
    return JSON.stringify(bound).length <= maxChars ? bound : answer;
  };
  if (result.bound_as !== undefined) {
    const { data_ref, kind, source_complete, positional_columns } = result.descriptor;
    const bound = { data_ref, kind, source_complete, bound_as: result.bound_as, input_source: result.input_source, value_omitted: true };
    const withPositions = { ...bound, positional_columns };
    return withSource(positional_columns && JSON.stringify(withPositions).length <= maxChars ? withPositions : bound);
  }
  const json = browserDataJson(result.value);
  const counts = collectionSourceCounts(result.descriptor.sources);
  const sourceCounts = counts ? { ...counts,
    note: 'Observed source rows include repeats and precede filtering or deduplication. Computed counts in value or scalar_preview cover the data passed to the transform.' } : undefined;
  const references = result.retained_data ? { retained_data: result.retained_data } : {};
  const descriptor = { ...result.descriptor, ...references, ...(result.input_source ? { input_source: result.input_source } : {}),
    ...(result.join_coverage ? { join_coverage: result.join_coverage } : {}),
    ...(result.query_diagnostics ? { query_diagnostics: result.query_diagnostics } : {}),
    ...(result.filter_branch ? { filter_branch: result.filter_branch } : {}),
    ...(result.capture_find ? { capture_find: result.capture_find } : {}),
    ...(result.capture_next ? { capture_next: result.capture_next } : {}),
    ...(result.group_members ? { group_members: result.group_members } : {}),
    ...(result.filtered_enrichment ? { filtered_enrichment: result.filtered_enrichment } : {}),
    ...(result.rate_selection ? { rate_selection: result.rate_selection } : {}),
    ...(result.numeric_operations ? { numeric_operations: result.numeric_operations.slice(0, 20) } : {}),
    ...(result.ranking ? { ranking: result.ranking } : {}),
    ...(result.date_range ? { date_range: result.date_range } : {}),
    ...(result.currency_output ? { currency_output: result.currency_output } : {}) };
  if (json.length <= BROWSER_DATA_LIMITS.result_chars) {
    const whole = { ...descriptor, value: result.value };
    if (sourceCounts) {
      const withCounts = { collection_source_counts: sourceCounts, value: result.value, ...descriptor };
      if (JSON.stringify(withCounts).length <= maxChars) return withSiblingFilterValues(withSource(withCounts), result.branch_values, maxChars);
    }
    if (JSON.stringify(whole).length <= maxChars) return withSiblingFilterValues(withSource(whole), result.branch_values, maxChars);
  }
  const omitted = { ...descriptor, value_omitted: true, data_hint: browserDataHint(result),
    note: 'Full result retained on the server. Query this data_ref for additional values. Use slice for arrays and the data step select property for named fields.' };
  const minimal = { data_ref: descriptor.data_ref, ...references, source_complete: descriptor.source_complete, value_omitted: true,
    note: 'Batch output limit; query this data_ref in a later data-only call.' };
  const withPositions = { ...minimal, positional_columns: descriptor.positional_columns };
  const withComparisons = { ...minimal, comparison_issues: descriptor.comparison_issues };
  const withBranch = { ...minimal, filter_branch: result.filter_branch };
  const withMembers = { ...minimal, group_members: result.group_members };
  const withQuery = result.query_diagnostics?.issues.some(issue => issue.kind === 'overlapping_filter_bounds')
    ? { ...minimal, query_diagnostics: result.query_diagnostics } : undefined;
  const compact = JSON.stringify(omitted).length <= maxChars ? omitted
    : withQuery && JSON.stringify(withQuery).length <= maxChars ? withQuery
    : result.filter_branch && JSON.stringify(withBranch).length <= maxChars ? withBranch
      : descriptor.positional_columns && JSON.stringify(withPositions).length <= maxChars ? withPositions
      : result.group_members && JSON.stringify(withMembers).length <= maxChars ? withMembers
      : descriptor.comparison_issues && JSON.stringify(withComparisons).length <= maxChars ? withComparisons : minimal;
  const budget = Math.min(1_200, maxChars - JSON.stringify(compact).length - ',"scalar_preview":'.length);
  const preview = scalarPreview(result.value, budget);
  const answer = preview ? { scalar_preview: preview, ...compact } : compact;
  if (sourceCounts) {
    const withCounts = { collection_source_counts: sourceCounts, ...answer };
    if (JSON.stringify(withCounts).length <= maxChars) return withSource(withCounts);
  }
  return withSource(answer);
};
