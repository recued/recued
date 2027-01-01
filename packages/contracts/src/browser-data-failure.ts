import { BROWSER_DATA_LATEST_REF, BROWSER_DATA_PIPELINE_REFERENCE, BROWSER_DATA_REF, BROWSER_DATA_TRANSFORMS, browserDataAlias, isBrowserFilterBranch, parseBrowserDataStep, type BrowserDataOperation, type BrowserDataStep, type BrowserDataTransform, type BrowserFilterBranch } from './browser-data.js';
import { isBrowserNumericReport, type BrowserNumericReport } from './browser-numeric.js';
import { isBrowserPositionalColumns } from './browser-retained-data.js';
import { isBrowserJsonRowKey } from './browser-interactions.js';
import { isBrowserSourceIssues, type BrowserSourceIssue } from './browser-source-issue.js';

/** Comparison choices the execution verified. These do not include captured
 * field values or infer the caller's intended rows. */
export type BrowserComparisonIssue =
  | { kind: 'enrichment_source_on_right'; operation: number; left_ref: string; right_ref: string; left_name?: string; right_name?: string }
  | { kind: 'group_selected_one_value'; operation: number; field: string; output: string; operator: 'first' | 'last'; groups: number };

/** Input shape and optional read-only plan suggestion. Never captured values
 * or an automatically executed repair. */
export interface BrowserDataFailure {
  operation: number;
  transform: BrowserDataTransform;
  stage: 'parameters' | 'execution' | 'output';
  source_ref: string;
  input_kind: string;
  input_fields: Array<{ name: string; types: string[] }>;
  fields_complete: boolean;
  input_operand?: { parameter: 'array' | 'with'; binding?: string; data_ref?: string };
  enrichment_mapping?: 'fields' | 'fields_and_operands';
  enrichment_keys?: { left_key: string; right_key: string; left_rows: number; matched_left_rows: number; right_rows: number };
  array_member?: { parameter: string; field: string; row_count: number; step: BrowserDataStep };
  parameters: Array<{ name: string; type: string; required: boolean }>;
  parameters_complete: boolean;
  schema_step: { do: 'data'; describe: [BrowserDataTransform] };
  repair_step?: BrowserDataStep;
  rate_selection?: { selection_step: number; rate_source: string; selected_rate_ref?: string; normalized_amount?: true };
  converted_enrichment_field?: string;
  filtered_enrichment?: { field: string; right_field: string; matched_left_rows: number; converted_field?: string };
  filter_branch?: BrowserFilterBranch;
  projection_input?: {
    previous?: string; missing_fields: string[]; matches: string[]; array?: string;
    retained_array?: { data_ref: string };
  };
  map_input?: { row_index: number; path: string[]; missing_from_all_rows?: true; group_key?: string;
    preview_step?: BrowserDataStep; append_step?: BrowserDataStep };
  source_repair?: { missing_fields: string[]; step: BrowserDataStep } & (
    { capture_step: number; producer_step?: never; same_document?: never; capture?: never }
    | { producer_step: number; capture_step?: never; same_document?: never; capture?: never }
    | { capture_step?: never; producer_step?: never; same_document: true; capture?: { do: 'table'; page: string; expected_unique_headers: string[] } }
  );
  join_input?: {
    operation: number; left_source?: string; right_source?: string; same_snapshot?: true;
    renamed_fields?: Array<{ from: string; to: string }>;
    rows_step?: BrowserDataStep;
    source_step?: BrowserDataStep;
  };
  checked_join?: {
    columns: string[];
    columns_complete: boolean;
    omissions: Array<{ operation: number; join_type: 'inner' | 'left'; left_rows_omitted: number; right_rows_omitted: number }>;
    omissions_truncated?: true;
    projection_renames?: Array<{ from: string; to: string }>;
  };
  checked_concat?: { source_steps: number[]; added_fields: string[]; row_count: number; step: BrowserDataStep;
    incompatible_latest_step?: number;
    enrichment_inputs?: { step: BrowserDataStep; row_count: number } };
  checked_report_append?: Array<{ name: string; row_count: number }>;
  concat_input_missing?: { source_step: number; data_ref: string; fields: string[]; repeated_operand: number; append_sources?: string[] };
  repeated_concat?: { operand: number; covered_by?: string; row_count: number; step: BrowserDataStep };
  output_path?: string;
  output_path_truncated?: true;
  problem?: 'undefined' | 'non_finite' | 'cycle' | 'non_json' | 'limit';
  numeric?: BrowserNumericReport;
  date_issue?: { reason: 'incomplete_source' } | { reason: 'invalid_date' | 'outside_interval'; row: number };
  source_issues?: BrowserSourceIssue[];
  source_issues_truncated?: true;
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: readonly string[]) => Object.keys(v).every(key => allowed.includes(key));
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function convertedEnrichmentStart(pipeline: readonly unknown[] | undefined, operation: number, field: string) {
  const map = pipeline?.[operation - 1];
  if (!pipeline || !object(map) || map.transform !== 'map' || map.array !== undefined) return;
  let start = operation - 1;
  while (start > 0) {
    const previous = pipeline[start - 1];
    if (!object(previous) || previous.transform !== 'enrich_by') break;
    start--;
  }
  const conversion = pipeline[start - 1];
  if (start < operation - 1 && object(conversion) && conversion.transform === 'map'
    && conversion.apply === 'to_number' && conversion.output_field === field) return start;
}

function enrichmentUsesPrevious(pipeline: readonly unknown[], index: number) {
  const enrich = pipeline[index], previous = pipeline[index - 1];
  return object(enrich) && enrich.transform === 'enrich_by' && (enrich.array === undefined
    || object(previous) && typeof previous.id === 'string' && enrich.array === '$' + previous.id);
}

/** Keep the other operands and projection from the authored data step. */
export function browserConvertedEnrichmentPipeline(pipeline: readonly BrowserDataOperation[] | undefined, operation: number, field: string) {
  const start = convertedEnrichmentStart(pipeline, operation, field);
  if (!pipeline || start === undefined) return;
  const steps = pipeline.slice(0, operation);
  const joins = operation - 1 - start;
  let changed = false;
  for (let index = start; index < operation - 1; index++) {
    if (enrichmentUsesPrevious(pipeline, index)) continue;
    const { array, ...enrich } = steps[index]!;
    if (joins > 1 && array !== '$input') return;
    steps[index] = enrich;
    changed = true;
  }
  if (changed) return { pipeline: steps, joins };
}

function checkedConvertedEnrichment(pipeline: readonly unknown[] | undefined, operation: number, field: string) {
  if (!pipeline || pipeline.length !== operation) return false;
  const start = convertedEnrichmentStart(pipeline, operation, field);
  return start !== undefined && pipeline.slice(start, -1).every((_join, i) => enrichmentUsesPrevious(pipeline, start + i));
}
const optionalDataRef = (v: unknown): boolean => v === undefined || typeof v === 'string' && BROWSER_DATA_REF.test(v);
const pipelineAlias = (v: unknown): v is string => v === '$input' || browserDataAlias(v) !== undefined;
const projectionInput = (v: unknown): v is NonNullable<BrowserDataFailure['projection_input']> =>
  object(v) && keys(v, ['previous', 'missing_fields', 'matches', 'array', 'retained_array'])
  && (v.previous === undefined || pipelineAlias(v.previous))
  && Array.isArray(v.missing_fields) && v.missing_fields.length > 0 && v.missing_fields.length <= 12
  && v.missing_fields.every(field => text(field, 160)) && new Set(v.missing_fields).size === v.missing_fields.length
  && Array.isArray(v.matches) && v.matches.length > 0 && v.matches.length <= 20
  && v.matches.every(match => pipelineAlias(match) && match !== v.previous) && new Set(v.matches).size === v.matches.length
  && (v.array === undefined || pipelineAlias(v.array) && v.matches.includes(v.array))
  && (v.retained_array === undefined || v.array !== undefined && object(v.retained_array)
    && keys(v.retained_array, ['data_ref']) && typeof v.retained_array.data_ref === 'string' && BROWSER_DATA_REF.test(v.retained_array.data_ref));
const projectionRetry = (input: NonNullable<BrowserDataFailure['projection_input']>, step: BrowserDataStep, operation: number): boolean => {
  const map = step.pipeline?.[operation - 1];
  if (input.array === undefined || map?.transform !== 'map') return false;
  return input.retained_array === undefined ? map.array === input.array
    : object(map.array) && keys(map.array, ['data_ref']) && map.array.data_ref === input.retained_array.data_ref;
};
const joinInput = (v: unknown, operation: number, source: string): boolean => object(v)
  && keys(v, ['operation', 'left_source', 'right_source', 'same_snapshot', 'renamed_fields', 'rows_step', 'source_step'])
  && Number.isSafeInteger(v.operation) && Number(v.operation) >= 1 && Number(v.operation) < operation
  && optionalDataRef(v.left_source) && optionalDataRef(v.right_source)
  && (v.same_snapshot === undefined || v.same_snapshot === true
    && (v.left_source === undefined || v.right_source === undefined || v.left_source === v.right_source))
  && (v.renamed_fields === undefined || Array.isArray(v.renamed_fields) && v.renamed_fields.length > 0
    && v.renamed_fields.length <= 8 && v.renamed_fields.every(field => object(field) && keys(field, ['from', 'to'])
      && text(field.from, 160) && text(field.to, 160) && field.from !== field.to)
    && new Set(v.renamed_fields.map(field => field.from)).size === v.renamed_fields.length)
  && (v.rows_step === undefined || v.same_snapshot === undefined && v.renamed_fields === undefined
    && repairStep(v.rows_step) && v.rows_step.source === source
    && v.rows_step.return === undefined && v.rows_step.select === undefined
    && v.rows_step.pipeline?.length === v.operation && v.rows_step.pipeline?.at(-1)?.transform === 'table.join')
  && (v.source_step === undefined || v.operation === 1 && operation === 2 && v.left_source === source
    && typeof v.right_source === 'string' && v.right_source !== source && v.same_snapshot === undefined
    && v.renamed_fields === undefined && v.rows_step === undefined
    && repairStep(v.source_step) && typeof v.source_step.source === 'string' && BROWSER_DATA_REF.test(v.source_step.source)
    && v.source_step.source !== source && v.source_step.source !== v.right_source
    && v.source_step.pipeline?.[0]?.transform === 'table.join' && v.source_step.pipeline[0].array === undefined
    && object(v.source_step.pipeline[0].other) && keys(v.source_step.pipeline[0].other, ['data_ref'])
    && v.source_step.pipeline[0].other.data_ref === v.right_source && v.source_step.pipeline[1]?.transform === 'filter');
const repairStep = (v: unknown, named = false): v is BrowserDataStep => object(v)
  && keys(v, named ? ['do', 'source', 'pipeline', 'as'] : ['do', 'source', 'pipeline', 'return', 'select'])
  && v.do === 'data' && Array.isArray(v.pipeline) && parseBrowserDataStep(v).ok && JSON.stringify(v).length <= 2_000;
const checkedRateSelection = (v: unknown, repair: unknown, operation: number, source: string): boolean => {
  if (!object(v) || !keys(v, ['selection_step', 'rate_source', 'selected_rate_ref', 'normalized_amount'])
    || !Number.isSafeInteger(v.selection_step) || Number(v.selection_step) < 1 || Number(v.selection_step) > 20
    || typeof v.rate_source !== 'string' || !BROWSER_DATA_REF.test(v.rate_source) || v.rate_source === source
    || !repairStep(repair) || repair.source !== source) return false;
  const filter = repair.pipeline?.[operation - 1], conversion = repair.pipeline?.[operation];
  if (v.selected_rate_ref !== undefined) return typeof v.selected_rate_ref === 'string' && BROWSER_DATA_REF.test(v.selected_rate_ref)
    && v.selected_rate_ref !== source && v.selected_rate_ref !== v.rate_source && v.normalized_amount === undefined
    && filter?.transform === 'currency_convert' && object(filter.rates) && keys(filter.rates, ['data_ref'])
    && filter.rates.data_ref === v.selected_rate_ref;
  const normalized = repair.pipeline?.[operation - 2];
  return Number(v.selection_step) >= 2 && filter?.transform === 'filter' && keys(filter, ['transform', 'id', 'array', 'field', 'operator', 'value'])
    && filter.operator === 'equal' && text(filter.id, 80) && text(filter.field, 160)
    && object(filter.array) && keys(filter.array, ['data_ref']) && filter.array.data_ref === v.rate_source
    && conversion?.transform === 'currency_convert' && conversion.rates === '$' + filter.id
    && (v.normalized_amount === undefined || v.normalized_amount === true && operation === 2
      && normalized?.transform === 'map' && normalized.apply === 'to_number'
      && text(normalized.id, 80) && normalized.output_field === conversion.amount_field && conversion.array === '$' + normalized.id);
};
const omissionCount = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= 5_000;
export const isBrowserArrayMember = (value: unknown): value is NonNullable<BrowserDataFailure['array_member']> => {
  if (!object(value) || !keys(value, ['parameter', 'field', 'row_count', 'step'])
    || !text(value.parameter, 40) || !/^[a-z][a-z0-9_]*$/u.test(value.parameter)
    || !text(value.field, 160) || !omissionCount(value.row_count) || !repairStep(value.step)
    || !keys(value.step, ['do', 'source', 'pipeline'])
    || typeof value.step.source !== 'string' || !BROWSER_DATA_REF.test(value.step.source)
    || value.step.pipeline?.length !== 1) return false;
  const projection = value.step.pipeline[0]!;
  return keys(projection, ['transform', 'expression']) && projection.transform === 'project'
    && projection.expression === '{{item[' + JSON.stringify(value.field) + ']}}';
};
export const isBrowserEnrichmentInputsStep = (v: unknown): v is BrowserDataStep => {
  if (!object(v) || !keys(v, ['do', 'source', 'as', 'pipeline']) || v.do !== 'data' || v.as !== 'enrichment_inputs'
    || typeof v.source !== 'string' || !BROWSER_DATA_REF.test(v.source) || !parseBrowserDataStep(v).ok
    || !Array.isArray(v.pipeline) || v.pipeline.length !== 2) return false;
  const [flatten, filter] = v.pipeline;
  if (!object(flatten) || !keys(flatten, ['transform', 'array', 'depth']) || flatten.transform !== 'flatten'
    || flatten.depth !== 1 || !Array.isArray(flatten.array) || flatten.array.length < 2 || flatten.array.length > 4
    || !flatten.array.every(operand => object(operand) && keys(operand, ['data_ref'])
      && typeof operand.data_ref === 'string' && BROWSER_DATA_REF.test(operand.data_ref))
    || flatten.array[0].data_ref !== v.source || new Set(flatten.array.map(operand => operand.data_ref)).size !== flatten.array.length
    || !object(filter) || !keys(filter, ['transform', 'field', 'operator', 'value']) || filter.transform !== 'filter'
    || filter.operator !== 'equal' || !text(filter.field, 160) || BROWSER_DATA_PIPELINE_REFERENCE.test(filter.field)) return false;
  return typeof filter.value === 'boolean' || typeof filter.value === 'number' && Number.isFinite(filter.value)
    || typeof filter.value === 'string' && filter.value.length <= 200 && !BROWSER_DATA_PIPELINE_REFERENCE.test(filter.value);
};
/** A row projection, optionally serialized by the caller as a single named array. */
export function browserConcatProjection(operations: readonly BrowserDataOperation[]): { columns: readonly string[]; group?: string } | undefined {
  const [rows, json] = operations;
  if (!object(rows) || operations.length > 2 || rows.transform !== 'table.rows' || !keys(rows, ['transform', 'columns', 'id'])
    || !isBrowserPositionalColumns(rows.columns) || !rows.columns.every((column): column is string => typeof column === 'string')
    || new Set(rows.columns).size !== rows.columns.length) return;
  if (!json) return { columns: rows.columns };
  if (!object(json) || json.transform !== 'json_stringify' || !keys(json, ['transform', 'input', 'id'])
    || !object(json.input) || !text(rows.id, 80)) return;
  const entries = Object.entries(json.input);
  if (entries.length !== 1) return;
  const [group, input] = entries[0]!;
  if (isBrowserJsonRowKey(group) && input === '$' + rows.id) return { columns: rows.columns, group };
}

/** Independent append chains published as the ordered arrays of one JSON draft. */
export function browserReportAppendGroups(pipeline: readonly BrowserDataOperation[]) {
  const json = pipeline.at(-1), project = pipeline.at(-2);
  if (json?.transform !== 'json_stringify' || !keys(json, ['transform', 'id', 'input'])) return;
  const objectProjection = project?.transform === 'project' && project.id !== undefined && json.input === '$' + project.id
    && project.expression === '{{item}}' && keys(project, ['transform', 'id', 'object', 'expression']);
  const bindings = objectProjection ? project.object : json.input;
  if (!object(bindings)) return;
  const members = Object.entries(bindings);
  if (members.length < 2 || members.length > 4 || members.some(([name, ref]) => !isBrowserJsonRowKey(name)
    || typeof ref !== 'string' || browserDataAlias(ref) === undefined)) return;
  const names = new Map(members.map(([name, ref]) => [ref, name]));
  if (names.size !== members.length) return;
  const groups: Array<{ name: string; start: number; projection: number; columns: readonly string[] }> = [];
  let start = 0;
  const body = pipeline.slice(0, objectProjection ? -2 : -1);
  for (const [index, operation] of body.entries()) {
    if (operation.transform === 'table.concat' && keys(operation, ['transform', 'id', 'other', 'array', 'schema'])
      && (operation.schema === 'strict' || operation.schema === 'union')
      && (index === start || operation.array === undefined)) continue;
    const previous = body[index - 1];
    const name = names.get('$' + operation.id);
    if (operation.transform !== 'table.rows' || !keys(operation, ['transform', 'id', 'columns', 'array'])
      || !name || index <= start || index > start + 3 || operation.array !== undefined
        && (previous?.id === undefined || operation.array !== '$' + previous.id)
      || !isBrowserPositionalColumns(operation.columns) || !operation.columns.every((column): column is string => typeof column === 'string')
      || new Set(operation.columns).size !== operation.columns.length) return;
    names.delete('$' + operation.id);
    groups.push({ name, start, projection: index, columns: operation.columns });
    start = index + 1;
  }
  if (start === body.length && names.size === 0) return groups;
}

const checkedReportAppend = (proof: unknown, step: unknown, source: string): boolean => {
  if (!repairStep(step) || !step.pipeline || !keys(step, ['do', 'source', 'pipeline'])
    || !Array.isArray(proof)) return false;
  const groups = browserReportAppendGroups(step.pipeline);
  if (!groups || groups.length !== proof.length) return false;
  const refs = groups.map(({ name, start, projection }, index) => {
    const item = proof[index];
    if (!object(item) || !keys(item, ['name', 'row_count']) || item.name !== name
      || !omissionCount(item.row_count) || Number(item.row_count) < projection - start + 1) return [];
    const operations = step.pipeline!.slice(start, projection);
    const inputs = [operations[0]?.array, ...operations.map(op => op.other)];
    return inputs.flatMap(input => object(input) && keys(input, ['data_ref'])
      && typeof input.data_ref === 'string' && BROWSER_DATA_REF.test(input.data_ref) ? [input.data_ref] : []);
  });
  return refs.every((inputs, index) => inputs.length === groups[index]!.projection - groups[index]!.start + 1)
    && new Set(refs.flat()).size === refs.flat().length && refs.slice(1).some(inputs => inputs.includes(source));
};

const checkedConcat = (v: unknown, previousSource: string): boolean => {
  if (!object(v) || !keys(v, ['source_steps', 'added_fields', 'row_count', 'step', 'incompatible_latest_step', 'enrichment_inputs'])
    || !repairStep(v.step) || !keys(v.step, ['do', 'source', 'pipeline']) || !v.step.pipeline
    || !Array.isArray(v.source_steps) || v.source_steps.length < 2 || v.source_steps.length > 4
    || !v.source_steps.every((step, i, steps) => Number.isSafeInteger(step) && step >= 1 && step < 20
      && (i === 0 || step === steps[i - 1] + 1))
    || (v.incompatible_latest_step !== undefined && (!Number.isSafeInteger(v.incompatible_latest_step)
      || Number(v.incompatible_latest_step) <= v.source_steps.at(-1) || Number(v.incompatible_latest_step) >= 20))
    || !Array.isArray(v.added_fields) || v.added_fields.length > 12
    || !v.added_fields.every(field => text(field, 160)) || new Set(v.added_fields).size !== v.added_fields.length
    || !omissionCount(v.row_count) || Number(v.row_count) < v.source_steps.length
    || (v.enrichment_inputs !== undefined && (!object(v.enrichment_inputs) || !keys(v.enrichment_inputs, ['step', 'row_count'])
      || !isBrowserEnrichmentInputsStep(v.enrichment_inputs.step) || !omissionCount(v.enrichment_inputs.row_count)
      || Number(v.enrichment_inputs.row_count) < 2))) return false;
  const count = v.source_steps.length - 1;
  if (v.step.pipeline.length < count) return false;
  const suffix = v.step.pipeline.slice(count);
  if (suffix.length ? browserConcatProjection(suffix)?.group === undefined : !v.added_fields.length) return false;
  const selectedPair = count === 1 && suffix.length > 0 && !v.added_fields.length;
  const refs = [v.step.source, ...v.step.pipeline.slice(0, count).map(op => {
    const append = op.transform === 'array.concat' && keys(op, ['transform', 'other'])
      || selectedPair && op.transform === 'table.concat'
        && op.schema === 'strict' && keys(op, ['transform', 'other', 'schema']);
    return append && object(op.other) && keys(op.other, ['data_ref']) ? op.other.data_ref : undefined;
  })];
  return refs.every(ref => typeof ref === 'string' && BROWSER_DATA_REF.test(ref))
    && new Set(refs).size === refs.length
    && (v.incompatible_latest_step === undefined ? refs.at(-1) === previousSource : !refs.includes(previousSource));
};
const repeatedConcat = (v: unknown, source: string, transform: 'array.concat' | 'table.concat'): boolean => {
  if (!object(v) || !keys(v, ['operand', 'covered_by', 'row_count', 'step']) || !optionalDataRef(v.covered_by)
    || !repairStep(v.step, v.covered_by !== undefined) || !v.step.pipeline
    || !omissionCount(v.row_count) || Number(v.row_count) < 1
    || !Number.isSafeInteger(v.operand) || Number(v.operand) < 1 || Number(v.operand) > v.step.pipeline.length + 1) return false;
  const covered = v.covered_by !== undefined;
  if (covered ? transform !== 'table.concat' || source === v.covered_by : !keys(v.step, ['do', 'source', 'pipeline'])) return false;
  const firstFilter = covered ? v.step.pipeline.findIndex(op => op.transform === 'filter') : -1;
  const last = v.step.pipeline.at(-1);
  const projected = !covered && last?.transform === 'table.rows';
  if (projected && (transform !== 'table.concat' || !keys(last, ['transform', 'columns']) || !isBrowserPositionalColumns(last.columns))) return false;
  const append = projected ? v.step.pipeline.slice(0, -1) : firstFilter < 0 ? v.step.pipeline : v.step.pipeline.slice(0, firstFilter);
  if (!append.length || (firstFilter >= 0 && v.step.pipeline.slice(firstFilter).some(op => op.transform !== 'filter' || op.array !== undefined))) return false;
  const refs = [v.step.source, ...append.map(op => op.transform === transform
    && keys(op, covered ? ['transform', 'other', 'schema', 'id']
      : transform === 'table.concat' ? ['transform', 'other', 'schema'] : ['transform', 'other'])
    && (op.schema === 'strict' || !covered && op.schema === undefined)
    && object(op.other) && keys(op.other, ['data_ref']) ? op.other.data_ref : undefined)];
  return refs.every(ref => typeof ref === 'string' && BROWSER_DATA_REF.test(ref))
    && new Set(refs).size === refs.length && refs[Number(v.operand) - 1] === (v.covered_by ?? source);
};
const mappedAppend = (v: unknown, operation: number, previous: string): boolean => {
  if (!repairStep(v) || !keys(v, ['do', 'source', 'pipeline']) || typeof v.source !== 'string' || !v.pipeline
    || operation < 3 || operation > 5 || v.pipeline.length !== operation - 1) return false;
  const map = v.pipeline.at(-1);
  if (map?.transform !== 'map' || map.array !== undefined || map.apply !== undefined) return false;
  const refs = [v.source, ...v.pipeline.slice(0, -1).map(op => op.transform === 'array.concat' && keys(op, ['transform', 'other'])
    && object(op.other) && keys(op.other, ['data_ref']) ? op.other.data_ref : undefined)];
  return refs.every(ref => typeof ref === 'string' && BROWSER_DATA_REF.test(ref) && ref !== previous)
    && new Set(refs).size === refs.length;
};
const filteredEnrichment = (v: unknown, operation: number, pipeline: readonly unknown[]): boolean => {
  const filter = pipeline[operation - 1], join = pipeline[operation], following = pipeline[operation + 1];
  const conversion = pipeline[operation - 2];
  return object(v) && keys(v, ['field', 'right_field', 'matched_left_rows', 'converted_field'])
    && text(v.field, 160) && text(v.right_field, 160) && omissionCount(v.matched_left_rows) && Number(v.matched_left_rows) > 0
    && object(filter) && filter.transform === 'filter' && filter.operator === 'equal' && filter.field === v.right_field
    && typeof filter.id === 'string' && object(join) && join.transform === 'enrich_by' && join.match === 'unique'
    && join.with === '$' + filter.id && object(join.fields) && join.fields[v.field as string] === v.right_field
    && object(following) && following.transform === 'filter'
    && (v.converted_field === undefined || text(v.converted_field, 160) && object(conversion)
      && conversion.transform === 'map' && conversion.apply === 'to_number' && conversion.output_field === v.converted_field
      && typeof conversion.id === 'string' && join.array === '$' + conversion.id);
};
const checkedJoin = (v: unknown, operation: number, pipeline: readonly unknown[]): boolean => object(v)
  && keys(v, ['columns', 'columns_complete', 'omissions', 'omissions_truncated', 'projection_renames'])
  && Array.isArray(v.columns) && v.columns.length > 0 && v.columns.length <= 16
  && v.columns.every(column => text(column, 160)) && new Set(v.columns).size === v.columns.length
  && typeof v.columns_complete === 'boolean'
  && (v.projection_renames === undefined ? pipeline.length === operation
    : pipeline.length === operation + 1 && object(pipeline[operation]) && pipeline[operation].transform === 'map'
      && Array.isArray(v.projection_renames) && v.projection_renames.length > 0 && v.projection_renames.length <= 8
      && v.projection_renames.every(item => object(item) && keys(item, ['from', 'to']) && text(item.from, 160)
        && text(item.to, 160) && item.from !== item.to && (v.columns as unknown[]).includes(item.to))
      && new Set(v.projection_renames.map(item => item.from)).size === v.projection_renames.length)
  && Array.isArray(v.omissions) && v.omissions.length <= 4 && (v.omissions_truncated === undefined || v.omissions_truncated === true && v.omissions.length === 4)
  && v.omissions.every((item, index, all) => object(item) && keys(item, ['operation', 'join_type', 'left_rows_omitted', 'right_rows_omitted'])
    && Number.isSafeInteger(item.operation) && Number(item.operation) >= 1 && Number(item.operation) <= operation
    && (index === 0 || Number(item.operation) > Number(all[index - 1].operation))
    && (item.join_type === 'inner' || item.join_type === 'left' && item.left_rows_omitted === 0)
    && omissionCount(item.left_rows_omitted) && omissionCount(item.right_rows_omitted)
    && Number(item.left_rows_omitted) + Number(item.right_rows_omitted) > 0);
const captureStep = (v: unknown): v is { do: 'table'; page: string; expected_unique_headers: string[] } =>
  object(v) && keys(v, ['do', 'page', 'expected_unique_headers']) && v.do === 'table' && text(v.page, 512) && !/^https?:/i.test(v.page)
  && Array.isArray(v.expected_unique_headers) && v.expected_unique_headers.length > 0 && v.expected_unique_headers.length <= 12
  && v.expected_unique_headers.every(header => text(header, 160))
  && new Set(v.expected_unique_headers).size === v.expected_unique_headers.length;
const stepNumber = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= 20;
export const isBrowserComparisonIssues = (value: unknown): value is BrowserComparisonIssue[] =>
  Array.isArray(value) && value.length > 0 && value.length <= 4 && value.every(issue => {
    if (!object(issue) || !stepNumber(issue.operation)) return false;
    if (issue.kind === 'enrichment_source_on_right') return keys(issue, ['kind', 'operation', 'left_ref', 'right_ref', 'left_name', 'right_name'])
      && typeof issue.left_ref === 'string' && BROWSER_DATA_REF.test(issue.left_ref)
      && typeof issue.right_ref === 'string' && BROWSER_DATA_REF.test(issue.right_ref) && issue.left_ref !== issue.right_ref
      && (issue.left_name === undefined || browserDataAlias(issue.left_name) !== undefined)
      && (issue.right_name === undefined || browserDataAlias(issue.right_name) !== undefined);
    return issue.kind === 'group_selected_one_value' && keys(issue, ['kind', 'operation', 'field', 'output', 'operator', 'groups'])
      && text(issue.field, 80) && text(issue.output, 80)
      && (issue.operator === 'first' || issue.operator === 'last') && typeof issue.groups === 'number'
      && Number.isSafeInteger(issue.groups) && issue.groups > 0 && issue.groups <= 5_000;
  }) && JSON.stringify(value).length <= 1_100;
const sourceRepair = (v: unknown): v is NonNullable<BrowserDataFailure['source_repair']> => object(v)
  && keys(v, ['capture_step', 'producer_step', 'same_document', 'capture', 'missing_fields', 'step'])
  && (v.same_document === true ? v.capture_step === undefined && v.producer_step === undefined
    : v.same_document === undefined && (v.producer_step === undefined ? stepNumber(v.capture_step)
      : v.capture_step === undefined && stepNumber(v.producer_step)))
  && Array.isArray(v.missing_fields)
  && v.missing_fields.length > 0 && v.missing_fields.length <= 12 && v.missing_fields.every(field => text(field, 160))
  && new Set(v.missing_fields).size === v.missing_fields.length && repairStep(v.step)
  && (v.capture === undefined ? typeof v.step.source === 'string' && BROWSER_DATA_REF.test(v.step.source)
    : v.same_document === true && captureStep(v.capture) && v.step.source === BROWSER_DATA_LATEST_REF)
  && v.step.pipeline?.length === 1
  && (v.step.pipeline[0]?.transform === 'map' || v.same_document === true && v.step.pipeline[0]?.transform === 'table.rows');
export const isBrowserDateIssue = (v: unknown): v is NonNullable<BrowserDataFailure['date_issue']> =>
  object(v) && (v.reason === 'incomplete_source' ? keys(v, ['reason'])
    : (v.reason === 'invalid_date' || v.reason === 'outside_interval') && keys(v, ['reason', 'row'])
      && Number.isSafeInteger(v.row) && Number(v.row) >= 1 && Number(v.row) <= 5_000);

export const isBrowserDataFailure = (v: unknown): v is BrowserDataFailure => {
  if (!object(v) || !keys(v, ['operation', 'transform', 'stage', 'source_ref', 'input_kind', 'input_fields', 'fields_complete',
    'input_operand', 'enrichment_keys', 'enrichment_mapping', 'array_member', 'parameters', 'parameters_complete', 'schema_step', 'repair_step', 'converted_enrichment_field',
    'filtered_enrichment', 'filter_branch', 'projection_input', 'map_input', 'source_repair',
    'join_input', 'checked_join', 'checked_concat', 'checked_report_append', 'concat_input_missing', 'repeated_concat', 'output_path', 'output_path_truncated', 'problem', 'numeric', 'date_issue', 'source_issues',
    'source_issues_truncated', 'rate_selection'])) return false;
  const repairedPipeline = object(v.repair_step) && Array.isArray(v.repair_step.pipeline) ? v.repair_step.pipeline : undefined;
  const repairedJoin = repairedPipeline?.[Number(v.operation) - 1];
  const missingConcat = v.concat_input_missing;
  return Number.isSafeInteger(v.operation) && Number(v.operation) >= 1 && Number(v.operation) <= 20
    && typeof v.transform === 'string' && (BROWSER_DATA_TRANSFORMS as readonly string[]).includes(v.transform)
    && ['parameters', 'execution', 'output'].includes(String(v.stage)) && typeof v.source_ref === 'string' && BROWSER_DATA_REF.test(v.source_ref)
    && text(v.input_kind, 16) && typeof v.fields_complete === 'boolean' && typeof v.parameters_complete === 'boolean'
    && Array.isArray(v.input_fields) && v.input_fields.length <= 12 && v.input_fields.every(field => object(field)
      && keys(field, ['name', 'types']) && text(field.name, 160) && Array.isArray(field.types) && field.types.length <= 8
      && field.types.every(type => text(type, 16)))
    && (v.input_operand === undefined || v.transform === 'enrich_by' && v.stage === 'execution' && v.input_kind === 'array'
      && object(v.input_operand) && keys(v.input_operand, ['parameter', 'binding', 'data_ref'])
      && (v.input_operand.parameter === 'array' || v.input_operand.parameter === 'with')
      && (v.input_operand.binding === undefined || text(v.input_operand.binding, 160)
        && BROWSER_DATA_PIPELINE_REFERENCE.test(v.input_operand.binding))
      && optionalDataRef(v.input_operand.data_ref))
    && (v.enrichment_keys === undefined || v.transform === 'enrich_by' && v.stage === 'execution'
      && object(v.input_operand) && v.input_operand.parameter === 'with' && object(v.enrichment_keys)
      && keys(v.enrichment_keys, ['left_key', 'right_key', 'left_rows', 'matched_left_rows', 'right_rows'])
      && text(v.enrichment_keys.left_key, 160) && text(v.enrichment_keys.right_key, 160)
      && omissionCount(v.enrichment_keys.left_rows) && Number(v.enrichment_keys.left_rows) > 0
      && omissionCount(v.enrichment_keys.matched_left_rows) && Number(v.enrichment_keys.matched_left_rows) <= Number(v.enrichment_keys.left_rows)
      && omissionCount(v.enrichment_keys.right_rows) && Number(v.enrichment_keys.right_rows) >= 2)
    && (v.enrichment_mapping === undefined || v.transform === 'enrich_by' && v.stage === 'execution'
      && object(v.input_operand) && v.input_operand.parameter === 'with'
      && (v.enrichment_mapping === 'fields' || v.enrichment_mapping === 'fields_and_operands')
      && repairedPipeline?.length === v.operation && object(repairedJoin) && repairedJoin.transform === 'enrich_by')
    && (v.array_member === undefined || v.stage === 'parameters' && v.input_kind === 'object' && isBrowserArrayMember(v.array_member))
    && Array.isArray(v.parameters) && v.parameters.length <= 12 && v.parameters.every(param => object(param)
      && keys(param, ['name', 'type', 'required']) && text(param.name, 80) && text(param.type, 24) && typeof param.required === 'boolean')
    && object(v.schema_step) && keys(v.schema_step, ['do', 'describe']) && v.schema_step.do === 'data'
    && Array.isArray(v.schema_step.describe) && v.schema_step.describe.length === 1 && v.schema_step.describe[0] === v.transform
    && (v.repair_step === undefined || repairStep(v.repair_step) && v.repair_step.source === v.source_ref)
    && (v.rate_selection === undefined || v.transform === 'currency_convert' && v.stage === 'execution' && v.input_kind === 'array'
      && checkedRateSelection(v.rate_selection, v.repair_step, Number(v.operation), v.source_ref))
    && (v.converted_enrichment_field === undefined || text(v.converted_enrichment_field, 160) && v.transform === 'map'
      && v.stage === 'execution' && v.input_kind === 'array'
      && checkedConvertedEnrichment(repairedPipeline, Number(v.operation), v.converted_enrichment_field))
    && (v.filtered_enrichment === undefined || v.transform === 'enrich_by' && v.stage === 'execution'
      && object(v.input_operand) && v.input_operand.parameter === 'with' && repairedPipeline !== undefined
      && filteredEnrichment(v.filtered_enrichment, Number(v.operation), repairedPipeline))
    && (v.checked_concat === undefined || (v.transform === 'table.concat' || v.transform === 'array.concat')
      && v.stage === 'execution' && v.operation === 1
      && v.input_kind === 'array' && checkedConcat(v.checked_concat, v.source_ref))
    && (v.checked_report_append === undefined || v.transform === 'table.concat' && v.stage === 'execution' && v.operation === 1
      && v.input_kind === 'array' && checkedReportAppend(v.checked_report_append, v.repair_step, v.source_ref))
    && (missingConcat === undefined || v.transform === 'table.concat' && v.stage === 'execution' && v.operation === 1
      && v.input_kind === 'array' && v.checked_concat === undefined && object(missingConcat)
      && keys(missingConcat, ['source_step', 'data_ref', 'fields', 'repeated_operand', 'append_sources'])
      && Number.isSafeInteger(missingConcat.source_step) && Number(missingConcat.source_step) > 0
      && Number(missingConcat.source_step) < 20 && typeof missingConcat.data_ref === 'string'
      && BROWSER_DATA_REF.test(missingConcat.data_ref) && missingConcat.data_ref !== v.source_ref
      && Number.isSafeInteger(missingConcat.repeated_operand) && Number(missingConcat.repeated_operand) >= 1
      && Number(missingConcat.repeated_operand) <= 3
      && (missingConcat.append_sources === undefined || Array.isArray(missingConcat.append_sources)
        && missingConcat.append_sources.length === missingConcat.repeated_operand
        && missingConcat.append_sources.at(-1) === v.source_ref
        && new Set(missingConcat.append_sources).size === missingConcat.append_sources.length
        && missingConcat.append_sources.every(ref => typeof ref === 'string' && BROWSER_DATA_REF.test(ref)
          && ref !== missingConcat.data_ref))
      && Array.isArray(missingConcat.fields) && missingConcat.fields.length > 0
      && missingConcat.fields.length <= 12 && new Set(missingConcat.fields).size === missingConcat.fields.length
      && missingConcat.fields.every(field => text(field, 160)))
    && (v.repeated_concat === undefined || (v.transform === 'array.concat' || v.transform === 'table.concat')
      && v.stage === 'execution' && v.operation === 1 && v.input_kind === 'array'
      && repeatedConcat(v.repeated_concat, v.source_ref, v.transform))
    && (v.filter_branch === undefined || isBrowserFilterBranch(v.filter_branch)
      && v.filter_branch.step.source === v.source_ref && v.filter_branch.operation < Number(v.operation))
    && (v.projection_input === undefined || v.transform === 'map' && (v.stage === 'output' || v.stage === 'execution')
      && v.problem === 'undefined' && v.input_kind === 'array' && Number(v.operation) > 1
      && v.source_repair === undefined && projectionInput(v.projection_input)
      && (v.repair_step === undefined || v.stage === 'execution' && projectionRetry(v.projection_input, v.repair_step, Number(v.operation))))
    && (v.map_input === undefined || v.transform === 'map' && v.stage === 'output' && v.problem === 'undefined' && v.input_kind === 'array'
      && object(v.map_input) && keys(v.map_input, ['row_index', 'path', 'missing_from_all_rows', 'group_key', 'preview_step', 'append_step'])
      && Number.isSafeInteger(v.map_input.row_index) && Number(v.map_input.row_index) >= 0
      && typeof v.output_path === 'string' && v.output_path.startsWith('$[' + String(v.map_input.row_index) + ']')
      && Array.isArray(v.map_input.path) && v.map_input.path.length > 0 && v.map_input.path.length <= 32
      && v.map_input.path.every(key => text(key, 160) && !['__proto__', 'constructor', 'prototype'].includes(key as string))
      && (v.map_input.missing_from_all_rows === undefined || v.map_input.missing_from_all_rows === true)
      && (v.map_input.group_key === undefined || v.map_input.missing_from_all_rows === true
        && text(v.map_input.group_key, 160) && v.map_input.path.length === 1 && v.map_input.group_key !== v.map_input.path[0])
      && (v.map_input.preview_step === undefined || v.map_input.missing_from_all_rows === undefined && repairStep(v.map_input.preview_step)
        && v.map_input.preview_step.pipeline?.length === 1 && v.map_input.preview_step.pipeline[0]?.transform === 'map'
        && v.map_input.preview_step.pipeline[0].array === undefined && v.map_input.preview_step.pipeline[0].apply === undefined)
      && (v.map_input.append_step === undefined || v.map_input.path.length === 1 && v.map_input.missing_from_all_rows === undefined
        && v.map_input.preview_step === undefined && mappedAppend(v.map_input.append_step, Number(v.operation), v.source_ref)))
    && (v.source_repair === undefined || sourceRepair(v.source_repair) && v.repair_step === undefined
      && v.operation === 1 && v.source_repair.step.pipeline?.[0]?.transform === v.transform
      && (v.transform === 'map' && v.stage === 'output' && v.problem === 'undefined'
        || v.transform === 'table.rows' && v.stage === 'execution')
      && v.input_kind === 'array' && v.fields_complete === true && v.source_repair.step.source !== v.source_ref)
    && (v.join_input === undefined || object(v.join_input) && v.transform === (v.join_input.source_step === undefined ? 'map' : 'filter')
      && joinInput(v.join_input, Number(v.operation), v.source_ref))
    && (v.checked_join === undefined || v.transform === 'table.join' && v.stage === 'execution'
      && repairedPipeline !== undefined && object(repairedJoin) && repairedJoin.transform === 'table.join'
      && typeof repairedJoin.right_prefix === 'string' && checkedJoin(v.checked_join, Number(v.operation), repairedPipeline))
    && (v.output_path === undefined || text(v.output_path, 256) && v.output_path.startsWith('$'))
    && (v.output_path_truncated === undefined || v.output_path_truncated === true && v.output_path !== undefined)
    && (v.problem === undefined || ['undefined', 'non_finite', 'cycle', 'non_json', 'limit'].includes(String(v.problem)))
    && (v.date_issue === undefined || v.transform === 'date_range' && v.stage === 'execution' && v.operation === 1
      && v.input_kind === 'array' && isBrowserDateIssue(v.date_issue))
    && (v.numeric === undefined || isBrowserNumericReport(v.numeric))
    && (v.source_issues === undefined || isBrowserSourceIssues(v.source_issues))
    && (v.source_issues_truncated === undefined || v.source_issues_truncated === true && v.source_issues !== undefined)
    && JSON.stringify(v).length <= 4_000;
};
