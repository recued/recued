import { BROWSER_DATA_LATEST_REF, browserItemReferences, browserRowOperands, parseBrowserItemPath, parseBrowserRowExpression, CSV_TRANSFORM_ARGUMENT_VARIANTS, UNARY_OPS, isBrowserDataFailure, isBrowserDateIssue, isBrowserDataLatest, isBrowserNumericReport,
  type BrowserComparisonIssue, type BrowserCompletedData, type BrowserDataFailure, type BrowserDataOperation, type BrowserDataStep, type BrowserDataTransform,
  type BrowserSourceIssue, type ConditionOp } from '@recued/contracts';
import { evaluateOp, getField, getTransform, getTransformSchema, type TransformContext } from '@recued/transforms';
import { IngredientError } from '@recued/ingredients';
import { browserDataError, browserDataShape } from './browser-data-store.js';
import { browserDateRangeSchema } from './browser-data-dates.js';
import { browserNumericSchema } from './browser-data-numeric.js';
import { browserDataField } from './browser-data-fields.js';

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Only a single object path ending in text has an unambiguous projection. */
export const browserPreparedTextField = (value: unknown): { value: string; expression: string } | undefined => {
  let path = 'item';
  while (record(value) && path.length <= 512) {
    const [key, other] = Object.keys(value);
    if (key === undefined || other !== undefined) return undefined;
    path += '[' + JSON.stringify(key) + ']';
    value = value[key];
  }
  if (typeof value === 'string' && path !== 'item') return { value, expression: '{{' + path + '}}' };
  return undefined;
};

const directMapPaths = (projection: BrowserDataOperation): string[][] | undefined => {
  if (projection.transform !== 'map' || projection.array !== undefined
    || !record(projection.expression) && !Array.isArray(projection.expression)) return;
  const paths: string[][] = [];
  for (const value of Object.values(projection.expression)) {
    if (typeof value !== 'string') return;
    const [ref, other] = browserItemReferences(value) ?? [];
    if (!ref || other || ref.start !== 0 || ref.end !== value.length || !ref.path.length) return;
    paths.push(ref.path);
  }
  return paths;
};

const directMapFields = (projection: BrowserDataOperation): string[] | undefined => {
  const paths = directMapPaths(projection);
  if (paths?.every(path => path.length === 1)) return [...new Set(paths.map(path => path[0]!))];
};

export const conditionalMapFields = (expression: unknown): string[] | undefined => {
  const fields = new Set<string>();
  const visit = (value: unknown): boolean => {
    if (Array.isArray(value) || record(value)) return Object.values(value).every(visit);
    if (typeof value !== 'string' || !value.includes('{{')) return true;
    const refs = browserItemReferences(value);
    const row = refs === undefined ? parseBrowserRowExpression(value) : undefined;
    const operands = refs ?? (row && browserRowOperands(row));
    if (!operands) return false;
    for (const operand of operands) {
      if ('lookup' in operand) return false;
      if ('path' in operand) {
        if (operand.path.length !== 1) return false;
        fields.add(operand.path[0]!);
      }
    }
    return fields.size <= 12;
  };
  if (visit(expression)) return [...fields];
};

const namedRows = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.length > 0 && value.every(record);

const valueAtPath = (start: unknown, path: readonly string[]): unknown => path.reduce<unknown>((value, key) =>
  value !== null && typeof value === 'object' && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key] : undefined, start);

export const missingDirectMapFields = (projection: BrowserDataOperation, input: unknown) => {
  const paths = directMapPaths(projection);
  if (!paths?.length || paths.length > 12 || !namedRows(input)) return;
  const missing = paths.filter(path => input.every(row => valueAtPath(row, path) === undefined));
  const fields = [...new Set(missing.map(path => path[0]!))];
  if (fields.length) return fields;
};

/** Tie a missing output cell back to the exact input row and direct field.
 * A union of the array's fields can include a field absent from that row. */
export const browserMissingMapInput = (projection: BrowserDataOperation, input: unknown, error: unknown):
  BrowserDataFailure['map_input'] => {
  if (projection.transform !== 'map' || projection.apply !== undefined || !Array.isArray(input)
    || !record(error) || !record(error.browser_data_problem)) return;
  const problem = error.browser_data_problem;
  if (problem.reason !== 'undefined' || problem.path_truncated === true
    || typeof problem.path !== 'string' || !problem.path.startsWith('$[')) return;
  const output = parseBrowserItemPath('item' + problem.path.slice(1));
  if (!output?.length) return;
  const [row, ...suffix] = output;
  if (!row || !/^(0|[1-9]\d*)$/u.test(row)) return;
  const row_index = Number(row);
  if (!Number.isSafeInteger(row_index) || row_index >= input.length) return;
  const leaf = valueAtPath(projection.expression, suffix);
  if (typeof leaf !== 'string') return;
  const [ref, other] = browserItemReferences(leaf) ?? [];
  if (!ref || other || ref.start !== 0 || ref.end !== leaf.length || !ref.path.length || ref.path.length > 32
    || ref.path.some(part => part.length > 160)) return;
  if (valueAtPath(input[row_index], ref.path) !== undefined) return;
  return { row_index, path: ref.path, ...(input.every(item => valueAtPath(item, ref.path) === undefined)
    ? { missing_from_all_rows: true } : {}) };
};

/** A group key is evidence only when this map consumes the preceding
 * grouping. Repair the exact same-named output cell if it reads the absent path. */
export const browserGroupedMapRepair = (projection: BrowserDataOperation, previous: BrowserDataOperation | undefined,
  input: unknown, missing: NonNullable<BrowserDataFailure['map_input']>) => {
  if (!missing.missing_from_all_rows || missing.path.length !== 1 || previous?.transform !== 'group_by'
    || projection.array !== undefined && (previous.id === undefined || projection.array !== '$' + previous.id)
    || !namedRows(input)) return;
  const group_key = previous.group_as || previous.field;
  if (typeof group_key !== 'string' || !group_key || group_key.length > 160 || group_key === missing.path[0]
    || !input.every(row => Object.hasOwn(row, group_key))) return;
  const expression = projection.expression;
  const cell = record(expression) ? expression[group_key] : undefined;
  const [path, other] = typeof cell === 'string' ? browserItemReferences(cell) ?? [] : [];
  const replacement = record(expression) && typeof cell === 'string' && path && !other && path.start === 0 && path.end === cell.length
    && path.path.length === 1 && path.path[0] === missing.path[0]
    ? { ...projection, expression: { ...expression, [group_key]: '{{item[' + JSON.stringify(group_key) + ']}}' } }
    : undefined;
  return { group_key, replacement };
};
const sameCell = (left: unknown, right: unknown): boolean => Object.is(left, right)
  || left !== null && right !== null && typeof left === 'object' && typeof right === 'object'
    && JSON.stringify(left) === JSON.stringify(right);

const sameProjectedRows = (left: Record<string, unknown>[], right: Record<string, unknown>[], fields: readonly string[]): boolean =>
  left.length === right.length && left.every((row, index) => fields.every(field => sameCell(row[field], right[index]![field])));

/** Check named operands in the completed prefix. A retained capture can stand
 * in for the named result only when it preserves the exact projection. */
export const browserProjectionInput = (projection: BrowserDataOperation, input: unknown,
  values: Record<string, unknown>, previous: string | undefined, options: {
    withinBudget: () => boolean;
    captureFor: (name: string) => { data_ref: string; value: unknown } | undefined;
    missingScalar?: string;
  }): BrowserDataFailure['projection_input'] => {
  const { withinBudget, captureFor, missingScalar } = options;
  if (projection.transform !== 'map' || projection.array !== undefined) return;
  const fields = missingScalar === undefined ? directMapFields(projection) : conditionalMapFields(projection.expression);
  if (!fields?.length || fields.length > 12 || !namedRows(input) || !withinBudget()) return;
  const missing_fields = fields.filter(field => input.every(row => !Object.hasOwn(row, field)));
  if (!missing_fields.length || missing_fields.some(field => field.length > 160)
    || missingScalar !== undefined && !missing_fields.includes(missingScalar)) return;
  const matches: string[] = [];
  let reference: Record<string, unknown>[] | undefined;
  let equivalent = true;
  for (const [name, rows] of Object.entries(values)) {
    if (!withinBudget()) return;
    if (!namedRows(rows) || !rows.every(row => fields.every(field => Object.hasOwn(row, field)))) continue;
    matches.push('$' + name);
    if (!reference) reference = rows;
    else if (equivalent) equivalent = sameProjectedRows(rows, reference, fields);
  }
  if (!reference || !withinBudget()) return;
  const array = equivalent ? matches[0] : undefined;
  const capture = array === undefined ? undefined : captureFor(array);
  const retained_array = capture && namedRows(capture.value) && sameProjectedRows(reference, capture.value, fields) && withinBudget()
    ? { data_ref: capture.data_ref } : undefined;
  return { ...(previous ? { previous: '$' + previous } : {}), missing_fields, matches,
    ...(array === undefined ? {} : { array }), ...(retained_array ? { retained_array } : {}) };
};

/** Retry an unbound projection only when one completed table from this
 * batch supplies every exact field and the implicit source lacked a field. */
export const browserDataSourceRepair = (step: BrowserDataStep, failure: BrowserDataFailure, completed: readonly BrowserCompletedData[]):
  BrowserDataFailure['source_repair'] => {
  const projection = step.pipeline?.[0];
  if ((step.source !== undefined && !isBrowserDataLatest(step.source)) || step.pipeline?.length !== 1
    || !projection || failure.operation !== 1 || failure.stage !== 'output' || failure.problem !== 'undefined' || !failure.fields_complete) return;
  const fields = directMapFields(projection);
  if (!fields) return;
  const current = new Set(failure.input_fields.map(field => field.name));
  const missing = [...fields].filter(field => !current.has(field));
  if (!missing.length || missing.length > 12) return;
  const captures = completed.filter(item => item.from === 'table');
  if (!captures.some(item => item.data_ref === failure.source_ref && item.source_complete)
    || captures.some(item => !item.fields_complete)) return;
  const [match, other] = captures.filter(item => [...fields].every(field => item.fields.some(column => column.field === field)));
  if (!match || other || !match.source_complete || match.kind !== 'array' || !match.row_count || match.data_ref === failure.source_ref) return;
  return { capture_step: match.step, missing_fields: missing, step: { do: 'data', source: match.data_ref, pipeline: [projection],
    ...(step.return === undefined ? {} : { return: step.return }), ...(step.select === undefined ? {} : { select: step.select }) } };
};

type TableCapture = NonNullable<NonNullable<BrowserDataFailure['source_repair']>['capture']>;
const sameDocumentTableRepair = (failure: BrowserDataFailure, { step, matchingTable, captureTable }: {
  step: BrowserDataStep; matchingTable: (fields: readonly string[]) => string | undefined;
  captureTable?: (fields: readonly string[]) => TableCapture | undefined;
}): BrowserDataFailure['source_repair'] => {
  const projection = step.pipeline?.[0];
  if (!projection || step.pipeline?.length !== 1 || projection.array !== undefined
    || failure.operation !== 1 || failure.input_kind !== 'array' || !failure.fields_complete) return;
  const fields = failure.stage === 'output' && failure.problem === 'undefined' ? directMapFields(projection)
    : failure.stage === 'execution' && projection.transform === 'table.rows' && Array.isArray(projection.columns)
      && projection.columns.every((column): column is string => typeof column === 'string') ? projection.columns : undefined;
  if (!fields) return;
  const actual = new Set(failure.input_fields.map(field => field.name));
  const missing_fields = [...new Set(fields)].filter(field => !actual.has(field));
  if (!missing_fields.length || missing_fields.length > 12) return;
  const source = matchingTable(fields);
  const capture = source === undefined ? captureTable?.(fields) : undefined;
  if (!source && !capture) return;
  const retry: BrowserDataStep = { do: 'data', source: source ?? BROWSER_DATA_LATEST_REF, pipeline: [projection],
    ...(step.return === undefined ? {} : { return: step.return }), ...(step.select === undefined ? {} : { select: step.select }) };
  if (JSON.stringify(retry).length > 1_200) return;
  return { same_document: true, missing_fields, step: retry, ...(capture ? { capture } : {}) };
};

interface BrowserFieldQueryIssue {
  operation: number; transform: string; kind: 'field_not_observed' | 'array_equality' | 'empty_text_is_not_null' | 'literal_row_template'; field: string;
  other_field?: string;
  empty_text_rows?: number;
  input_fields: Array<{ name: string; types: string[] }>; fields_complete: boolean;
}

export type BrowserQueryIssue = BrowserFieldQueryIssue | {
  operation: number; transform: 'filter'; kind: 'overlapping_filter_bounds';
  field: string; input_rows: number; rows_with_both_bounds: number;
};

/** Count the groups where a representative aggregate kept one of several
 * distinct scalar values. Use the transform's own buckets and field adapter. */
export const browserGroupComparisonIssues = (operation: number, params: Record<string, unknown>,
  adapted: Record<string, unknown>, context: TransformContext): BrowserComparisonIssue[] => {
  const bindings = adapted.aggregate;
  if (!Array.isArray(params.array) || params.array.length < 2 || !record(params.aggregate) || !record(bindings)) return [];
  const specs = Object.entries(params.aggregate).flatMap(([output, spec]) => {
    const binding = bindings[output];
    if (!record(spec) || !record(binding) || (spec.operator !== 'first' && spec.operator !== 'last')
      || typeof spec.field !== 'string' || !spec.field || spec.field.length > 80 || !output || output.length > 80
      || typeof binding.field !== 'string') return [];
    return [{ output, field: spec.field, operator: spec.operator, bound: binding.field } as const];
  }).slice(0, 4);
  if (!specs.length) return [];
  const buckets = getTransform('group_by')?.({ array: adapted.array, field: adapted.field }, context);
  if (!record(buckets)) return [];
  const groups = Object.values(buckets).filter((rows): rows is unknown[] => Array.isArray(rows) && rows.length > 1);
  return specs.flatMap(({ bound, ...spec }) => {
    const affected = groups.filter(rows => {
      const values = rows.map(row => getField(row, bound)).filter(value => value !== undefined);
      return values.every(value => value === null || ['string', 'boolean', 'number'].includes(typeof value))
        && new Set(values).size > 1;
    }).length;
    return affected ? [{ kind: 'group_selected_one_value', operation, ...spec, groups: affected }] : [];
  });
};

/** Diagnose the operation's actual rows and refuse an inferred match on a
 * wholly absent field. Sparse rows and explicit presence tests keep their
 * existing semantics. Diagnostics include field names and types. */
export const browserQueryIssues = (operation: number, transform: string, params: Record<string, unknown>,
  joinColumns?: readonly string[]): BrowserQueryIssue[] => {
  if (!(transform === 'map' && joinColumns || ['filter', 'find', 'partition'].includes(transform)) || !Array.isArray(params.array)
    || !params.array.length || !params.array.every(record)) return [];
  const rows = params.array;
  if (transform === 'map' && joinColumns) {
    const actual = new Set(joinColumns);
    const missing = new Set<string>();
    const visit = (expression: unknown): void => {
      if (missing.size >= 5) return;
      if (typeof expression === 'string') {
        const refs = browserItemReferences(expression);
        const parsed = refs === undefined ? parseBrowserRowExpression(expression) : undefined;
        for (const operand of refs ?? (parsed ? browserRowOperands(parsed) : [])) {
          const name = 'path' in operand ? operand.path[0] : undefined;
          if (name && name.length <= 160 && !actual.has(name)) missing.add(name);
          if (missing.size >= 5) break;
        }
      } else if (Array.isArray(expression) || record(expression)) Object.values(expression).forEach(visit);
    };
    visit(params.expression);
    if (!missing.size) return [];
    const shape = browserDataShape(rows);
    const input_fields = shape.fields.slice(0, 16).map(field => ({ name: field.field, types: field.types.slice(0, 8) }));
    return [...missing].map(field => ({ operation, transform, kind: 'field_not_observed', field, input_fields,
      fields_complete: shape.fields_complete && input_fields.length === shape.fields.length }));
  }
  const conditions = Array.isArray(params.conditions) ? params.conditions : [params];
  const shape = browserDataShape(rows), fields = shape.fields.slice(0, 8).map(field => ({ name: field.field, types: field.types.slice(0, 8) }));
  const issues: BrowserQueryIssue[] = [];
  for (const condition of conditions.slice(0, 40)) {
    if (!record(condition) || typeof condition.field !== 'string' || condition.other_field !== undefined) continue;
    const field = condition.field;
    const operator = condition.operator as ConditionOp;
    if (['is_null', 'is_empty', 'is_not_empty'].includes(operator)
      || ['equal', 'not_equal'].includes(operator) && condition.value == null) continue;
    const observed = rows.map(row => browserDataField(row, field));
    const empty_text_rows = operator === 'is_not_null' ? observed.filter(value => value === '').length : 0;
    if (operator === 'is_not_null' && empty_text_rows === 0) continue;
    const absent = observed.every(value => value === undefined);
    if (absent && evaluateOp(undefined, operator, condition.value)) {
      const name = field.length > 160 ? field.slice(0, 160) + '…' : field;
      throw browserDataError(`field ${JSON.stringify(name)} is absent from every input row. Compute the field on this input or choose an observed field before applying the comparison.`);
    }
    if (!field || field.length > 160 || issues.length === 5) continue;
    let other_field: string | undefined;
    if (transform === 'filter' && !absent && !UNARY_OPS.has(operator) && typeof condition.value === 'string'
      && condition.value.startsWith('{{') && !observed.includes(condition.value)) {
      const refs = browserItemReferences(condition.value);
      const ref = refs?.[0];
      const column = ref?.path[0];
      if (refs?.length === 1 && ref?.end === condition.value.length && ref.path.length === 1
        && column !== undefined && rows.every(row => Object.hasOwn(row, column))) other_field = column;
    }
    const kind = other_field !== undefined ? 'literal_row_template' : empty_text_rows > 0 ? 'empty_text_is_not_null' : absent ? 'field_not_observed'
      : ['equal', 'not_equal'].includes(operator) && Array.isArray(condition.value)
        && observed.some(Array.isArray) ? 'array_equality' : undefined;
    if (kind) issues.push({ operation, transform, kind, field,
      ...(empty_text_rows ? { empty_text_rows } : {}), ...(other_field !== undefined ? { other_field } : {}),
      input_fields: fields, fields_complete: shape.fields_complete && fields.length === shape.fields.length });
  }
  return issues;
};

/** Describe the failed input's keys and types. source_ref identifies the capture
 * used to run the pipeline. input_operand can identify a separate failing input. */
export const browserDataFailureError = (error: unknown, at: {
  operation: number; transform: BrowserDataTransform; stage: BrowserDataFailure['stage']; source_ref: string; input: unknown;
  input_operand?: BrowserDataFailure['input_operand'];
  enrichment_keys?: BrowserDataFailure['enrichment_keys'];
  enrichment_mapping?: BrowserDataFailure['enrichment_mapping'];
  array_member?: BrowserDataFailure['array_member'];
  source_issues?: BrowserSourceIssue[]; source_issues_truncated?: true;
  repair_step?: BrowserDataStep;
  rate_selection?: BrowserDataFailure['rate_selection'];
  converted_enrichment_field?: string;
  filtered_enrichment?: BrowserDataFailure['filtered_enrichment'];
  filter_branch?: BrowserDataFailure['filter_branch'];
  projection_input?: BrowserDataFailure['projection_input'];
  map_input?: BrowserDataFailure['map_input'];
  source_repair?: BrowserDataFailure['source_repair'];
  join_input?: BrowserDataFailure['join_input'];
  checked_join?: BrowserDataFailure['checked_join'];
  checked_concat?: BrowserDataFailure['checked_concat'];
  checked_report_append?: BrowserDataFailure['checked_report_append'];
  concat_input_missing?: BrowserDataFailure['concat_input_missing'];
  repeated_concat?: BrowserDataFailure['repeated_concat'];
  source_plan?: Parameters<typeof sameDocumentTableRepair>[1];
}): IngredientError => {
  const shape = browserDataShape(at.input);
  const kind = at.transform.startsWith('table.') ? at.transform.slice(6) : '';
  const table = Object.hasOwn(CSV_TRANSFORM_ARGUMENT_VARIANTS, kind)
    ? CSV_TRANSFORM_ARGUMENT_VARIANTS[kind as keyof typeof CSV_TRANSFORM_ARGUMENT_VARIANTS] : undefined;
  const schema = at.transform === 'date_range' ? browserDateRangeSchema : browserNumericSchema(at.transform, getTransformSchema(at.transform));
  const definitions: Array<[string, { type?: unknown; required?: unknown }]> = table
    ? Object.entries(table.properties).filter(([name]) => name !== 'other_delimiter')
      .map(([name, definition]) => [name === 'other_source' ? 'other' : name,
        { type: name === 'other_source' ? 'object' : 'type' in definition ? definition.type : 'any', required: (table.required as readonly string[]).includes(name) }])
    : Object.entries(schema ?? {});
  const fields = shape.fields.filter(field => field.field.length > 0).slice(0, 12);
  const parameters = definitions.filter(([name]) => name.length <= 80).slice(0, 12);
  const failure: BrowserDataFailure = { operation: at.operation, transform: at.transform, stage: at.stage,
    source_ref: at.source_ref, input_kind: shape.kind, input_fields: fields.map(field => ({ name: field.field, types: field.types.slice(0, 8) })),
    fields_complete: shape.fields_complete && fields.length === shape.fields.length,
    ...(at.input_operand ? { input_operand: at.input_operand } : {}),
    ...(at.enrichment_keys ? { enrichment_keys: at.enrichment_keys } : {}),
    ...(at.enrichment_mapping ? { enrichment_mapping: at.enrichment_mapping } : {}),
    ...(at.array_member ? { array_member: at.array_member } : {}),
    parameters: parameters.map(([name, definition]) => ({ name, type: typeof definition.type === 'string' ? definition.type : 'any', required: definition.required === true })),
    parameters_complete: parameters.length === definitions.length, schema_step: { do: 'data', describe: [at.transform] },
    ...(at.repair_step ? { repair_step: at.repair_step } : {}),
    ...(at.rate_selection ? { rate_selection: at.rate_selection } : {}),
    ...(at.converted_enrichment_field ? { converted_enrichment_field: at.converted_enrichment_field } : {}),
    ...(at.filtered_enrichment ? { filtered_enrichment: at.filtered_enrichment } : {}),
    ...(at.map_input ? { map_input: at.map_input } : {}),
    ...(at.source_repair ? { source_repair: at.source_repair } : {}),
    ...(at.projection_input ? { projection_input: at.projection_input } : {}), ...(at.join_input ? { join_input: at.join_input } : {}) };
  if (record(error) && isBrowserDateIssue(error.browser_date_issue)) failure.date_issue = error.browser_date_issue;
  if (record(error) && isBrowserNumericReport(error.browser_numeric_issue)) failure.numeric = error.browser_numeric_issue;
  if (at.source_issues?.length) failure.source_issues = at.source_issues;
  if (at.source_issues_truncated) failure.source_issues_truncated = true;
  const problem = record(error) && record(error.browser_data_problem) ? error.browser_data_problem : undefined;
  if (problem && ['undefined', 'non_finite', 'cycle', 'non_json', 'limit'].includes(String(problem.reason))) {
    failure.problem = problem.reason as NonNullable<BrowserDataFailure['problem']>;
    if (at.stage === 'output' && typeof problem.path === 'string' && problem.path.startsWith('$') && problem.path.length <= 256) {
      failure.output_path = problem.path;
      if (problem.path_truncated === true) failure.output_path_truncated = true;
    }
  }
  if (at.stage === 'execution' && at.projection_input && record(error) && typeof error.browser_data_missing_field === 'string'
    && at.projection_input.missing_fields.includes(error.browser_data_missing_field)) failure.problem = 'undefined';
  if (at.source_plan && !failure.repair_step && !failure.source_repair) {
    const sourceRepair = sameDocumentTableRepair(failure, at.source_plan);
    if (sourceRepair) failure.source_repair = sourceRepair;
  }
  let checkedJoin = at.checked_join;
  if (checkedJoin?.projection_renames && failure.repair_step
    && JSON.stringify({ ...failure, checked_join: checkedJoin }).length > 3_500) {
    // Keep the original join prefix executable even when the checked
    // projection and its evidence exceed the failure receipt budget.
    const { projection_renames: _renames, ...prefix } = checkedJoin;
    failure.repair_step = { ...failure.repair_step, pipeline: failure.repair_step.pipeline?.slice(0, at.operation) };
    checkedJoin = prefix;
  }
  if (JSON.stringify(failure).length > 3_500) {
    delete failure.repair_step;
    delete failure.rate_selection;
    delete failure.converted_enrichment_field;
    delete failure.filtered_enrichment;
    delete failure.enrichment_mapping;
  }
  if (JSON.stringify(failure).length > 3_500 && failure.map_input) {
    delete failure.map_input.preview_step;
    delete failure.map_input.append_step;
  }
  if (JSON.stringify(failure).length > 3_500) {
    delete failure.projection_input;
    delete failure.source_repair;
    if (failure.join_input) delete failure.join_input.rows_step;
  }
  while (JSON.stringify(failure).length > 3_500 && failure.parameters.length) { failure.parameters.pop(); failure.parameters_complete = false; }
  while (JSON.stringify(failure).length > 3_500 && failure.input_fields.length) { failure.input_fields.pop(); failure.fields_complete = false; }
  if (checkedJoin && failure.repair_step
    && JSON.stringify({ ...failure, checked_join: checkedJoin }).length <= 3_500) failure.checked_join = checkedJoin;
  if (at.checked_concat && JSON.stringify({ ...failure, checked_concat: at.checked_concat }).length <= 3_500) {
    failure.checked_concat = at.checked_concat;
  }
  if (at.checked_report_append && failure.repair_step) {
    if (JSON.stringify({ ...failure, checked_report_append: at.checked_report_append }).length <= 3_500) {
      failure.checked_report_append = at.checked_report_append;
    } else delete failure.repair_step;
  }
  if (at.concat_input_missing && JSON.stringify({ ...failure, concat_input_missing: at.concat_input_missing }).length <= 3_500) {
    failure.concat_input_missing = at.concat_input_missing;
  }
  if (at.repeated_concat && JSON.stringify({ ...failure, repeated_concat: at.repeated_concat }).length <= 3_500) {
    failure.repeated_concat = at.repeated_concat;
  }
  if (at.filter_branch && JSON.stringify({ ...failure, filter_branch: at.filter_branch }).length <= 3_500) {
    failure.filter_branch = at.filter_branch;
  }
  const projection = failure.projection_input;
  const reason = failure.array_member
    ? `${at.transform}.${failure.array_member.parameter} needs an array. The retained object contains one array at ${JSON.stringify(failure.array_member.field)}.`
    : projection
    ? `The implicit input${projection.previous ? ' ' + projection.previous : ''} lacks ${projection.missing_fields.map(field => JSON.stringify(field)).join(', ')}. `
      + (projection.array !== undefined
        ? `Set array to ${JSON.stringify(projection.retained_array ?? projection.array)} on this map and rerun the data step.`
        : 'The matching earlier inputs give different projected rows. Choose the intended input before retrying.')
    : failure.map_input
      ? 'Input row ' + (failure.map_input.row_index + 1) + ' lacks item' + failure.map_input.path.map(key => '[' + JSON.stringify(key) + ']').join('')
        + (failure.map_input.missing_from_all_rows
          ? '. This path is absent from every input row.'
            + (failure.map_input.group_key ? ' The grouping publishes its key as ' + JSON.stringify(failure.map_input.group_key) + '.' : '')
          : '. Other rows in this array supply that field. Select the intended array or handle its absence on this row.')
      : error instanceof Error ? error.message : 'failed';
  const coverage = failure.enrichment_keys;
  const missingKeys = coverage?.matched_left_rows === 0
    ? '. The retained right input matches none of the left rows on ' + JSON.stringify(coverage.right_key) + '.'
    : '';
  const mapping = failure.enrichment_mapping
    ? '. The fields keys name the new columns. Each value names an observed column on with. Use the checked data-only retry.'
    : '';
  const message = `operation ${at.operation} (${at.transform}, ${at.stage}): ${reason}${missingKeys}${mapping}`;
  const wrapped = error instanceof IngredientError ? new IngredientError(error.code, `Browser data ${message}`, error.details) : browserDataError(message);
  return isBrowserDataFailure(failure) ? Object.assign(wrapped, { browser_failure: { slug: 'dom-act', details: { data_failure: failure } } }) : wrapped;
};
