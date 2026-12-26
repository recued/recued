import { BROWSER_ACT_MAX_STEPS, BROWSER_DATA_LATEST_REF, BROWSER_DATA_REF, BROWSER_OBSERVED_NUMBER_FORMAT, BROWSER_COLLECT_MAX_PAGES, BROWSER_COLLECT_MAX_ITEMS, BRIDGE_TEXT_MAX_CHARS,
  browserConcatProjection, browserConvertedEnrichmentPipeline, browserDataAlias, browserDataOutputName, browserDisplayedNumberFields, browserItemReferences, browserLiteralFilter, isBridgeFormControls, isBridgeTableCellLinks, isBrowserControlEvidence, isBrowserExtractionTargets, isBrowserJsonNamedGroupMismatch, isBrowserJsonRowGroups, isBrowserJsonRowIssues, isBrowserJsonRowMismatch,
  isBrowserDataLatest, isBrowserDataRanking, isBrowserEnrichmentInputsStep, isBrowserNumberFormat, isBrowserObservedNumberFormat, isBrowserPostActionState, isBrowserReadState,
  parseBrowserActSteps, parseBrowserDataStep, readBrowserFailure, type BrowserActStep, type BrowserDataFailure, type BrowserDataOperation, type BrowserDataStep, type BrowserFailureDetails, type BrowserJsonRowGroup,
  type BrowserJsonRowMismatch, type BrowserJsonRowsRecovery, type ChatPriorToolCall } from '@recued/contracts';
import { collectionSourceCounts, recoveredCollectionChain } from './bridges/browser-data-store.js';
import { inferBrowserNumberFormat, isBrowserCurrencyMarkerRepair } from './bridges/browser-data-numeric.js';
import { browserPageOwner, browserTabKey } from './bridges/browser-routing.js';
import { isBrowserSitemap } from './bridges/browser-sitemap.js';
import { browserJsonNestedGroupsStep, browserJsonRetainedGroupsStep, browserJsonRowsRepairStep, isBrowserJsonRowInput, isJsonTextArea, namedJsonRowIssues, preparedJsonHasObjectRows,
  preparedJsonRowIssues, preparedJsonNamedGroupMismatch, preparedNamedArrayIssues, prepareBrowserFormRows, repairBrowserJsonRows,
  browserFormSourceRows, type BrowserJsonRowInput } from './browser-json-rows.js';
import { capturedTableLinkRead, type BrowserTableEvidence } from './browser-table-inputs.js';
import { browserDatedCurrencyDraft } from './browser-currency-report.js';
import { browserBoundOrderedCurrencyDraft } from './browser-ordered-currency-report.js';
import { browserBoundReportProjection } from './browser-report-projection.js';
import { browserBoundCurrencyDraft } from './browser-observed-currency-report.js';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const handle = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/^https?:/i.test(value);
const dataRef = (value: unknown): value is string => typeof value === 'string' && BROWSER_DATA_REF.test(value);
const validExample = (value: unknown): boolean => parseBrowserActSteps(Array.isArray(value) ? value : [value]).ok;

export function isLinkedTableReadContinuation(steps: readonly BrowserActStep[]): boolean {
  const [table, follow] = steps;
  return steps.length === 2 && table?.do === 'table' && table.choices === undefined && table.as !== undefined
    && follow?.do === 'read' && follow.urls_from === '$' + table.as;
}

function checkedNumberFormat(failure: BrowserDataFailure | undefined): BrowserDataStep | undefined {
  const numeric = failure?.numeric, retry = failure?.repair_step;
  const operation = retry?.pipeline?.at(-1);
  if (!numeric?.suggested_format || !retry || !operation || operation.transform !== 'map' || operation.apply !== 'to_number'
    || operation.on_invalid === 'null' || !validExample(retry)) return;
  if (isBrowserObservedNumberFormat(numeric.suggested_format) && isBrowserObservedNumberFormat(operation.format)
    || numeric.converted === 0 && isBrowserCurrencyMarkerRepair(numeric.format, operation.format)
      && canonicalJSONStringify(operation.format) === canonicalJSONStringify(numeric.suggested_format)) return retry;
}

const browserJsonResults = (result: Record<string, unknown>): Record<string, unknown>[] =>
  object(result.output) && Array.isArray(result.output.render)
    ? result.output.render.flatMap(view => object(view) && view.type === 'json' && object(view.data) ? [view.data] : [])
    : [];

/** Keep the authored state captures together while the data preparation is corrected. */
const plannedChoiceSteps = (page: string, steps: readonly BrowserActStep[]) => {
  const captures = steps.filter(step => step.do !== 'data');
  let selected = false, pending = false;
  for (const step of captures) {
    if (step.url !== undefined || step.page !== undefined && step.page !== page) return;
    if (step.do === 'type') {
      if (pending || !step.ref || typeof step.value !== 'string'
        || Object.keys(step).some(key => !['do', 'page', 'ref', 'value'].includes(key))) return;
      selected = pending = true;
    } else if (step.do === 'read' || step.do === 'table' && step.choices === undefined) {
      pending = false;
    } else if (step.do !== 'wait') return;
  }
  if (selected && !pending) return captures;
};

/** Use only complete native options from the latest retained view of this tab. */
export function observedBrowserChoiceCapture(page: unknown, steps: readonly BrowserActStep[], history: readonly ChatPriorToolCall[]) {
  if (!handle(page)) return;
  const captures = plannedChoiceSteps(page, steps);
  if (!captures) return;
  const tab = browserTabKey(page);
  for (let index = history.length - 1; index >= 0; index--) {
    const call = history[index]!;
    const result = call.result;
    const name = /^(?:recued-core|kitchen)\/(act-on-web-page|inspect-web-page|read-web-text|read-web-element)$/u.exec(call.tool_name)?.[1];
    if (call.tier !== 2 || call.status !== 'ok' || !name || !object(result) || result.recipe_id !== name) continue;
    const state = isBrowserPostActionState(result.browser_state) ? result.browser_state : undefined;
    if (state?.current_page && browserTabKey(state.current_page) === tab && state.current_page !== page) return;
    const view = [state?.view, ...browserJsonResults(result).reverse()].find(item =>
      item && handle(item.page) && browserTabKey(item.page) === tab);
    if (!view) continue;
    const read = view.read_state, evidence = view.control_evidence;
    if (view.page !== page || result.success !== true || !isBrowserReadState(read)
      || !read.complete || read.loading || read.truncated || !read.settled
      || !isBrowserControlEvidence(evidence) || !evidence.complete) return;
    const match = captures.every(step => {
      if (step.do !== 'type') return true;
      const [control, duplicate] = evidence.items.filter(item => item.ref === step.ref);
      return control?.kind === 'select' && control.native && !control.disabled && !duplicate
        && control.options_complete === true && control.value_kind === 'option_value_or_label'
        && control.options?.filter(option => option.value === step.value || option.label === step.value).length === 1
        && control.options.some(option => !option.disabled && (option.value === step.value || option.label === step.value));
    });
    if (match) return captures;
    return;
  }
}

/** A current-turn receipt can explain a reference without granting access
 * to retained data. Match the exact object, rather than a similarly named
 * field from another dataset or a column in a row array. */
export const observedBrowserDataInputField = (history: readonly ChatPriorToolCall[], ref: string, field: string): boolean =>
  history.some(call => call.tier === 2 && call.status === 'ok'
    && ['recued-core/act-on-web-page', 'kitchen/act-on-web-page'].includes(call.tool_name)
    && object(call.result) && call.result.recipe_id === 'act-on-web-page' && call.result.success === true
    && browserJsonResults(call.result).some(root => Array.isArray(root.data) && root.data.some(item =>
      object(item) && item.data_ref === ref && item.kind === 'object' && Array.isArray(item.fields)
      && item.fields.some(known => object(known) && known.field === field))));

/** Read the same named column from a complete current-turn table receipt. */
export function observedBrowserTableColumn(history: readonly ChatPriorToolCall[], ref: string, field: string) {
  for (const call of history.slice(-32).reverse()) {
    const slug = /^(?:recued-core|kitchen)\/(act-on-web-page|read-web-table)$/u.exec(call.tool_name)?.[1];
    const result = call.result;
    if (!slug || call.tier !== 2 || call.status !== 'ok' || !object(result) || result.recipe_id !== slug || result.success !== true) continue;
    for (const root of browserJsonResults(result)) {
      const tables = slug === 'read-web-table' ? [root] : Array.isArray(root.tabs) ? root.tabs.flatMap(tab =>
        object(tab) && Array.isArray(tab.reads) ? tab.reads.map(read => object(read) ? read.table : undefined) : []) : [];
      for (const table of tables) {
        if (!object(table) || table.data_ref !== ref || table.data_source_complete !== true || table.truncated !== false
          || !Array.isArray(table.data_columns) || !Array.isArray(table.rows) || !table.rows.length || table.rows.length > 64) continue;
        const columns = table.data_columns.map(column => object(column) ? column.field : undefined);
        const index = columns.indexOf(field);
        if (index < 0 || index !== columns.lastIndexOf(field)) return;
        const values = table.rows.map(row => Array.isArray(row) && row.length === columns.length ? row[index] : undefined);
        if (!values.every(value => typeof value === 'string' && value.length <= 160)) return;
        return { columns, values };
      }
    }
  }
}

function completeNamedRowsColumn(result: Record<string, unknown>, field: string) {
  if (result.kind !== 'array' || result.source_complete !== true || result.fields_complete !== true || result.value_omitted
    || !Array.isArray(result.fields) || !Array.isArray(result.value) || !result.value.length || result.value.length > 64) return;
  const columns = result.fields.map(item => object(item) ? item.field : undefined);
  if (!columns.includes(field) || columns.indexOf(field) !== columns.lastIndexOf(field)) return;
  const cells = result.value.map(row => object(row) && Object.hasOwn(row, field) ? row[field] : undefined);
  if (cells.every(value => typeof value === 'string' && value.length <= 160)) return { columns, values: cells };
}

/** Read a column in an intact named-row computation from this turn. */
export function retainedBrowserRowsColumn(history: readonly ChatPriorToolCall[], ref: string, field: string) {
  for (const call of history.slice(-32).reverse()) {
    const run = call.result;
    if (call.tier !== 2 || call.status !== 'ok' || !/^(?:recued-core|kitchen)\/act-on-web-page$/u.test(call.tool_name)
      || !object(run) || run.recipe_id !== 'act-on-web-page' || run.success !== true) continue;
    for (const root of browserJsonResults(run)) {
      const reads = Array.isArray(root.tabs) ? root.tabs.flatMap(tab => object(tab) && Array.isArray(tab.reads)
        ? tab.reads.map(read => object(read) ? read.data : undefined) : []) : [];
      const values: unknown[] = [...(Array.isArray(root.data) ? root.data : []), ...reads];
      const result = values.find((item): item is Record<string, unknown> => object(item) && item.data_ref === ref);
      if (!result) continue;
      if (object(result.input_source) && result.input_source.source_complete === true) return completeNamedRowsColumn(result, field);
      return;
    }
  }
}

/** Verify a copied column against the complete raw table captures used by
 * its producer. A filtered singleton must have exactly one matching row. */
export function observedBrowserDerivedColumn(history: readonly ChatPriorToolCall[], ref: string, field: string) {
  const only = (op: BrowserDataOperation, keys: readonly string[]) => Object.keys(op).every(key => keys.includes(key));
  for (const call of history.slice(-32).reverse()) {
    const run = call.result;
    if (call.tier !== 2 || call.status !== 'ok' || !/^(?:recued-core|kitchen)\/act-on-web-page$/u.test(call.tool_name)
      || !object(run) || run.recipe_id !== 'act-on-web-page' || run.success !== true || !object(call.args)) continue;
    for (const root of browserJsonResults(run)) {
      const result = Array.isArray(root.data) ? root.data.find(item => object(item) && item.data_ref === ref) : undefined;
      if (!object(result)) continue;
      const column = completeNamedRowsColumn(result, field);
      const parsed = parseBrowserActSteps(call.args.steps, { page: call.args.page });
      const step = parsed.ok && typeof result.step === 'number' ? parsed.steps[result.step - 1] : undefined;
      if (!column || step?.do !== 'data' || !dataRef(step.source) || step.select !== undefined || step.return !== undefined
        || !step.pipeline?.length || !object(result.input_source) || result.input_source.source_complete !== true
        || result.input_source.data_ref !== step.source || result.input_source.selection !== 'explicit') return;
      const fields = observedBrowserTableColumn(history, step.source, field);
      if (!fields) return;
      const [first, slice, extra] = step.pipeline;
      const filter = browserLiteralFilter(first);
      if (filter && filter.operator === 'equal' && typeof filter.value === 'string' && first
        && only(first, ['transform', 'field', 'operator', 'value', 'id']) && !extra
        && (!slice || slice.transform === 'slice' && slice.start === 0 && slice.end === 1
          && only(slice, ['transform', 'start', 'end', 'id']))) {
        const predicate = observedBrowserTableColumn(history, step.source, filter.field);
        const selected = predicate?.values.length === fields.values.length
          ? fields.values.filter((_, index) => predicate.values[index] === filter.value) : [];
        if (selected.length === 1 && column.values.length === 1 && column.values[0] === selected[0]) {
          return { ...column, source_refs: [step.source] };
        }
        return;
      }
      const map = step.pipeline.at(-1);
      if (map?.transform !== 'map' || !only(map, ['transform', 'expression', 'id']) || !object(map.expression)) return;
      const value = map.expression[field];
      if (typeof value !== 'string') return;
      const text = value.trim(), [copy, other] = browserItemReferences(text) ?? [];
      if (!copy || other || copy.start !== 0 || copy.end !== text.length || copy.path.length !== 1 || copy.path[0] !== field) return;
      const sources = [step.source], expected = [...fields.values];
      for (const op of step.pipeline.slice(0, -1)) {
        if (op.transform !== 'table.concat' || !['strict', 'union'].includes(String(op.schema))
          || !only(op, ['transform', 'other', 'schema', 'id']) || !object(op.other) || Object.keys(op.other).length !== 1
          || !dataRef(op.other.data_ref) || sources.includes(op.other.data_ref)) return;
        const observed = observedBrowserTableColumn(history, op.other.data_ref, field);
        if (!observed) return;
        sources.push(op.other.data_ref);
        expected.push(...observed.values);
      }
      if (expected.length === column.values.length && expected.every((cell, index) => column.values[index] === cell)) {
        return { ...column, source_refs: sources };
      }
      return;
    }
  }
}

/** A later failure can leave a complete, exact computation in its receipt. */
export function completedBrowserRowsColumn(history: readonly ChatPriorToolCall[], ref: string, field: string) {
  for (const call of history.slice(-32).reverse()) {
    const run = call.result;
    if (call.tier !== 2 || call.status !== 'ok' || !/^(?:recued-core|kitchen)\/act-on-web-page$/u.test(call.tool_name)
      || !object(run) || run.recipe_id !== 'act-on-web-page' || run.success !== false || !Array.isArray(run.errors)
      || run.errors.length !== 1) continue;
    const [error] = run.errors;
    if (!object(error) || !object(error.source) || error.source.ingredient_slug !== 'dom-act') continue;
    const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
    const observed = details?.completed_data?.find(item => item.data_ref === ref && item.from === 'data'
      && details.batch_progress?.completed_steps.includes(item.step));
    if (observed && !observed.value_omitted) return completeNamedRowsColumn({ ...observed }, field);
  }
}

/** A per-value conversion requires every displayed value to have one meaning. */
export function observedBrowserNumericColumn(history: readonly ChatPriorToolCall[], ref: string, field: string, perValue = false) {
  const column = observedBrowserTableColumn(history, ref, field);
  const output_field = field + ' (number)';
  if (!column || column.columns.includes(output_field)) return;
  const format = perValue
    ? (column.values.every(value => inferBrowserNumberFormat([value]) !== undefined) ? BROWSER_OBSERVED_NUMBER_FORMAT : undefined)
    : inferBrowserNumberFormat(column.values);
  if (format) return { field, format, output_field };
}

/** Return exact captured operands when the prefix only appends rows in order. */
export function browserNumericConcatSources(source: unknown, prefix: readonly BrowserDataOperation[]): string[] | undefined {
  if (!dataRef(source) || !prefix.length) return;
  const refs = [source];
  for (const [index, op] of prefix.entries()) {
    if (op.transform !== 'array.concat' && op.transform !== 'table.concat') return;
    const prior = index === 0 ? 'input' : prefix[index - 1]?.id;
    if (op.array !== undefined && (prior === undefined || op.array !== '$' + prior)) return;
    const other = op.other;
    if (!object(other) || Object.keys(other).length !== 1 || !dataRef(other.data_ref)) return;
    refs.push(other.data_ref);
  }
  return refs;
}

const dataInput = (operand: unknown) => object(operand) && Object.keys(operand).length === 1 && typeof operand.data_ref === 'string'
  ? operand.data_ref : operand;

/** Prepare the actual enriched rows preceding a refused display-number map. */
export function browserEnrichedNumericPreparation(raw: unknown, stoppedStep: number, stoppedOperation: number) {
  if (typeof raw === 'string' && raw.length <= 20_000) {
    try { raw = JSON.parse(raw); } catch { return; }
  }
  if (!Array.isArray(raw) || raw.length > 20 || !Number.isSafeInteger(stoppedStep) || stoppedStep < 1 || stoppedStep > raw.length
    || !Number.isSafeInteger(stoppedOperation) || stoppedOperation < 1) return;
  const rawPrefix = raw.slice(0, stoppedStep - 1), failed = raw[stoppedStep - 1];
  if (!object(failed) || failed.do !== 'data' || !Array.isArray(failed.pipeline)) return;
  const map = failed.pipeline[stoppedOperation - 1];
  if (!object(map) || map.transform !== 'map' || map.apply !== undefined || map.input !== undefined || map.object !== undefined) return;
  const fields = [...new Set(browserDisplayedNumberFields(map.expression))];
  if (!fields.length || fields.length > 4 || fields.some(field => fields.includes(field + ' (number)'))) return;
  const prefix = failed.pipeline.slice(0, stoppedOperation - 1);
  const enrichesRows = (step: BrowserDataStep) => {
    const operations = step.pipeline;
    if (!operations?.some(operation => operation.transform === 'enrich_by')) return false;
    return operations.every((operation, index) => {
      if (operation.transform !== 'enrich_by' || operation.array === undefined) return true;
      const previous = operations[index - 1]?.id;
      if (index > 0) return previous !== undefined && operation.array === '$' + previous;
      return operation.array === '$input' || dataRef(step.source) && dataInput(operation.array) === step.source;
    });
  };
  let source = failed.source;
  if (prefix.length) {
    const parsed = parseBrowserDataStep({ do: 'data', source, pipeline: prefix });
    if (!parsed.ok || !enrichesRows(parsed.step)) return;
    const last = parsed.step.pipeline?.at(-1)?.id;
    if (map.array !== undefined && (last === undefined || dataInput(map.array) !== '$' + last)) return;
  } else {
    if (map.array !== undefined && map.array !== '$input') source = dataInput(map.array);
    const alias = browserDataAlias(source);
    if (alias === undefined) return;
    const earlier = parseBrowserActSteps(rawPrefix);
    if (!earlier.ok) return;
    const [producer, duplicate] = earlier.steps.filter(step => browserDataOutputName(step) === alias
      || step.do === 'data' && step.pipeline?.some(operation => operation.id === alias));
    if (!producer || duplicate || producer.do !== 'data' || producer.return || producer.select
      || browserDataOutputName(producer) !== alias || !enrichesRows(producer)) return;
  }
  const numeric = fields.map(field => ({ transform: 'map', apply: 'to_number', field,
    output_field: field + ' (number)', format: BROWSER_OBSERVED_NUMBER_FORMAT }));
  const parsed = parseBrowserActSteps([...rawPrefix, { do: 'data', source, pipeline: [...prefix, ...numeric] }]);
  if (parsed.ok && parsed.steps.every(step => step.do === 'data') && JSON.stringify(parsed.steps).length <= 7_500) return parsed.steps;
}

const preparedBrowserJson = (call: ChatPriorToolCall) => {
  const result = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !object(result) || result.recipe_id !== 'act-on-web-page'
    || !['recued-core/act-on-web-page', 'kitchen/act-on-web-page'].includes(call.tool_name)
    || result.success !== true || !object(call.args)) return;
  const parsed = parseBrowserActSteps(call.args.steps);
  if (!parsed.ok || !parsed.steps.every(step => step.do === 'data')) return;
  const last = parsed.steps.at(-1);
  if (last?.do !== 'data' || last.return || last.select || last.pipeline?.at(-1)?.transform !== 'json_stringify') return;
  const matches = browserJsonResults(result).flatMap(root => Array.isArray(root.data) ? root.data.flatMap(item =>
    object(item) && item.step === parsed.steps.length && item.kind === 'string'
      && typeof item.value === 'string' && item.value.length <= BRIDGE_TEXT_MAX_CHARS
      && item.source_complete === true && item.value_omitted !== true && dataRef(item.data_ref)
      ? [{ value: item.value, data_ref: item.data_ref }] : []) : []);
  if (matches.length === 1) return matches[0];
};

const refusedBrowserJson = (result: Record<string, unknown>, field: { page: string; ref: string }) => {
  if (result.success !== false || !Array.isArray(result.errors) || result.errors.length !== 1) return;
  const [error] = result.errors;
  if (!object(error) || !object(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const draft = details?.json_row_mismatch ?? details?.json_rows_recovery;
  if (!draft || draft.page !== field.page || draft.ref !== field.ref
    || ('stage' in draft && draft.stage !== 'before_fill') || details?.batch_progress?.effects.length) return;
  const [data, other] = (details?.completed_data ?? []).filter(item => item.data_ref === draft.source
    && item.kind === 'string' && item.source_complete && !item.value_omitted);
  if (!other && data && 'value' in data && typeof data.value === 'string') {
    return { value: data.value, data_ref: data.data_ref, fill_step: draft.fill_step, producer_step: data.step };
  }
};

/** Repair only a refused non-object draft whose last projection already
 * assembled the requested keys and whose serializer selected the old input. */
const reuseProjectedJson = (call: ChatPriorToolCall, result: Record<string, unknown>,
  mismatch: BrowserJsonRowMismatch) => {
  if (!mismatch.named_groups?.non_object || !object(call.args)) return;
  const receipt = refusedBrowserJson(result, mismatch);
  if (receipt?.data_ref !== mismatch.source || receipt.fill_step !== mismatch.fill_step
    || receipt.producer_step + 1 !== mismatch.fill_step) return;
  const parsed = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!parsed.ok) return;
  const prefix = parsed.steps.slice(0, receipt.producer_step);
  const producer = prefix.at(-1);
  if (producer?.do !== 'data' || producer.return || producer.select || !prefix.every(step => step.do === 'data')) return;
  const pipeline = producer.pipeline;
  const assemble = pipeline?.at(-2), serialize = pipeline?.at(-1);
  const projected = assemble?.object;
  if (!pipeline || assemble?.transform !== 'project' || assemble.expression !== '{{item}}' || !object(projected)
    || serialize?.transform !== 'json_stringify' || serialize.input !== '$input') return;
  const required = mismatch.named_groups.required;
  if (Object.keys(projected).length !== required.length || !required.every(key => Object.hasOwn(projected, key))) return;
  const { input: _old, ...latest } = serialize;
  const steps = [...prefix.slice(0, -1), { ...producer, pipeline: [...pipeline.slice(0, -1), latest] }];
  if (validExample(steps)) return { tool: call.tool_name, args: { steps } };
};

const differsByJsonPunctuation = (a: string, b: string) => {
  if (Math.abs(a.length - b.length) !== 1) return false;
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < shorter.length && longer[i] === shorter[i]) i++;
  return /^[":,{}\[\]]$/u.test(longer.charAt(i)) && longer.slice(i + 1) === shorter.slice(i);
};

const confirmedBrowserJsonFill = (args: Record<string, unknown>, result: Record<string, unknown>,
  field: { page: string; ref: string; label: string }, kind: 'json_input_issue' | 'json_input_fill') => {
  const [issue, other] = browserJsonResults(result).flatMap(root => {
    const binding = root[kind];
    return root.page === field.page && object(binding) ? [binding] : [];
  });
  if (!issue || other || issue.page !== field.page || issue.label !== field.label) return;
  const parsed = parseBrowserActSteps(args.steps, { page: args.page });
  if (!parsed.ok) return;
  const index = parsed.steps.findLastIndex(step => step.do === 'type');
  const fill = parsed.steps[index];
  if (issue.step !== index + 1 || fill?.do !== 'type' || typeof fill.value !== 'string'
    || fill.delivery === 'paste' || fill.pick !== undefined || fill.within !== undefined
    || (fill.page ?? args.page) !== field.page || fill.url !== undefined
    || !parsed.steps.slice(index + 1).every(step => ['click', 'submit', 'wait', 'read'].includes(step.do)
      && step.url === undefined && (step.page === undefined || step.page === field.page))) return;
  const target = issue.ref === field.ref && fill.ref === field.ref ? { ref: field.ref }
    : typeof issue.selector === 'string' && issue.selector === fill.selector ? { selector: issue.selector } : undefined;
  if (target) return { value: fill.value, target };
};

/** Offer the same prepared draft when the exact entered text differs by one JSON punctuation character. */
const retryPreparedBrowserJson = (fill: NonNullable<ReturnType<typeof confirmedBrowserJsonFill>>,
  page: string, groups: unknown, history: readonly ChatPriorToolCall[]) => {
  const matches = new Map<string, string>();
  for (const previous of history) {
    const draft = preparedBrowserJson(previous);
    if (draft && differsByJsonPunctuation(draft.value, fill.value)) matches.set(draft.value, draft.data_ref);
  }
  if (matches.size !== 1) return;
  const [text, value_from] = matches.entries().next().value!;
  if (isBrowserJsonRowGroups(groups)) {
    let draft: unknown;
    try { draft = JSON.parse(text); } catch { return; }
    if (!object(draft) || Object.keys(draft).length !== groups.length || groups.some(group => !Object.hasOwn(draft, group.key))
      || namedJsonRowIssues(draft, groups).length) return;
  }
  const step = { do: 'type', page, ...fill.target, value_from };
  if (validExample(step)) return step;
};

/** Direct saves are one acquisition method. Retain the address facts for other requests. */
export function scopeBrowserAddressSaves(call: ChatPriorToolCall, request: string): ChatPriorToolCall {
  const result = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !object(result) || result.success !== true
    || !object(result.browser_guidance)) return call;
  const guidance = result.browser_guidance;
  const offered = guidance.options;
  if (!Array.isArray(offered)) return call;
  const options = offered.filter(option => !object(option) || option.kind !== 'save_files_by_address');
  if (options.length === offered.length) return call;
  const wantsFiles = /\b(?:save|download|attach)\b/iu.test(request);
  const byAddress = /\b(?:by|via|using|at|from|with)\s+(?:(?:the|an?|its|their|these|those)\s+)?(?:(?:direct|file|download|displayed|observed|listed|given|provided)\s+){0,3}(?:addresses?|urls?)\b/iu.test(request);
  if (wantsFiles && byAddress) return call;
  if (options.length || Object.keys(guidance).some(key => !['tool', 'options', 'note', 'observed'].includes(key))) {
    return { ...call, result: { ...result, browser_guidance: { ...guidance, options } } };
  }
  const { browser_guidance: _guidance, ...other } = result;
  return { ...call, result: other };
}

/** Scope an optional detail-read example to an explicit date window. The
 * original rows and URLs remain available for the model to apply other rules. */
export function scopeBrowserLinkReads(call: ChatPriorToolCall, request: string): ChatPriorToolCall {
  const result = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !object(result) || result.success !== true || result.recipe_id !== 'act-on-web-page'
    || !['recued-core/act-on-web-page', 'kitchen/act-on-web-page'].includes(call.tool_name)
    || !object(result.browser_guidance) || !Array.isArray(result.browser_guidance.options)
    || !object(result.output) || !Array.isArray(result.output.render) || !object(call.args)) return call;
  const option = result.browser_guidance.options.find(option => object(option) && option.kind === 'read_collected_links');
  if (!object(option) || !Array.isArray(option.steps)) return call;
  const offered = option.steps.map(step => object(step) ? step.url : undefined);
  const windows = [...request.matchAll(/\bfrom\s+(\d{4}-\d\d-\d\d)\s+through\s+(\d{4}-\d\d-\d\d)\b/giu)];
  if (windows.length !== 1) return call;
  const [, start, end] = windows[0]!;
  const validDate = (value: string) => {
    const date = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  };
  if (!start || !end || start > end || !validDate(start) || !validDate(end)) return call;
  const parsed = parseBrowserActSteps(call.args.steps);
  if (!parsed.ok) return call;
  let selected: string[] | undefined;
  for (const view of result.output.render) {
    if (!object(view) || view.type !== 'json' || !object(view.data) || !Array.isArray(view.data.tabs)) continue;
    for (const tab of view.data.tabs) {
      if (!object(tab) || !Array.isArray(tab.reads)) continue;
      for (const read of tab.reads) {
        if (!object(read) || !object(read.collection) || read.collection.complete !== true || !Number.isSafeInteger(read.step)) continue;
        const collection = read.collection, step = parsed.steps[Number(read.step) - 1];
        const targets = collection.linked_targets;
        if (step?.do !== 'collect' || !object(targets) || !Array.isArray(targets.urls)
          || !Array.isArray(collection.records) || collection.records.length !== targets.urls.length
          || offered.length !== targets.urls.length || targets.urls.some((url, index) => url !== offered[index])) continue;
        const fields = Object.entries(step.fields).filter(([, field]) =>
          !field.attribute && !field.many && /^time(?:\.[A-Za-z_][A-Za-z0-9_-]*)?$/u.test(field.selector));
        if (fields.length !== 1) continue;
        const name = fields[0]![0];
        const dates = collection.records.map(row => object(row) && object(row.values) && typeof row.values[name] === 'string'
          ? /^(\d{4}-\d\d-\d\d)(?:\b|T)/u.exec(row.values[name])?.[1] : undefined);
        if (!dates.every((date): date is string => date !== undefined && validDate(date))) continue;
        selected = targets.urls.filter((url, index): url is string => typeof url === 'string' && dates[index]! >= start && dates[index]! <= end);
      }
    }
  }
  const steps = selected?.map(url => ({ do: 'read', url, form: 'text' }));
  const options = result.browser_guidance.options.flatMap(option => {
    if (!object(option) || option.kind !== 'read_collected_links') return [option];
    return steps?.length && validExample(steps) ? [{ ...option, steps,
      when: 'These observed rows match the requested date window. Read their URLs in one call to collect detail evidence.' }] : [];
  });
  return { ...call, result: { ...result, browser_guidance: { ...result.browser_guidance, options } } };
}

/** Bind ordered table rows and prepared JSON to one observed input. */
export function scopeBrowserJsonInput(call: ChatPriorToolCall, context: Record<string, unknown> | undefined,
  history: readonly ChatPriorToolCall[] = [], tables?: BrowserTableEvidence): ChatPriorToolCall {
  const result = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !object(result) || result.recipe_id !== 'act-on-web-page'
    || !['recued-core/act-on-web-page', 'kitchen/act-on-web-page'].includes(call.tool_name)
    || !Array.isArray(context?.pages)) return call;
  const fields = context.pages.flatMap(page => {
    if (!object(page) || !handle(page.page) || !object(page.interaction_targets) || !Array.isArray(page.interaction_targets.items)) return [];
    return page.interaction_targets.items.filter(isJsonTextArea).filter(item => object(item.target)
      && item.target.page === page.page && item.target.ref === item.ref)
      .map(item => ({ field: { page: page.page as string, ref: item.ref, label: item.label },
        read: page.read_state, groups: item.json_row_groups, required: item.json_row_groups_required === true,
        arrays: item.json_named_arrays, positional: item.json_rows_in_column_order === true,
        requested: page.requested_json_destination === true,
        rows: isBrowserJsonRowInput(page.json_row_input) && page.json_row_input.ref === item.ref ? page.json_row_input : undefined }));
  });
  const [target, other] = fields;
  if (!target || other) return call;
  const { field, rows, read, groups } = target;
  const draft = preparedBrowserJson(call);
  const named = rows?.named_arrays ?? groups;
  const currentPage = isBrowserReadState(read) && read.scope.kind === 'page'
    && read.complete && !read.loading && !read.truncated && read.settled;
  const arrays = currentPage && isBrowserJsonRowGroups(target.arrays) ? target.arrays : undefined;
  const contract: BrowserJsonRowInput | undefined = isBrowserJsonRowGroups(named) ? {
    ref: field.ref, row_format: 'text_cell_arrays', named_arrays: named, column_orders: named.map(group => group.columns),
    ...(target.required ? { required_all: true } : {}),
  } : undefined;
  if (contract && currentPage) {
    const staged = draft ? { ...draft, fill_step: 1 } : refusedBrowserJson(result, field);
    const prepared = staged && prepareBrowserFormRows(staged, { ...field, fill_step: staged.fill_step }, contract, target.requested ? tables : undefined);
    if (prepared) {
      const guide = object(result.browser_guidance) ? result.browser_guidance : {};
      const { page, ref } = field;
      const options = Array.isArray(guide.options) ? guide.options : [];
      const option = { kind: 'prepare_form_rows', field: { page, ref }, ...prepared };
      return { ...call, result: { ...result, browser_guidance: { ...guide, tool: call.tool_name, options: [option, ...options] } } };
    }
  }
  if (result.success === true && object(call.args) && isBrowserReadState(read) && read.complete && !read.loading && !read.truncated) {
    const syntax = confirmedBrowserJsonFill(call.args, result, field, 'json_input_issue');
    const step = syntax && retryPreparedBrowserJson(syntax, field.page, named, history);
    const entered = draft ?? confirmedBrowserJsonFill(call.args, result, field, 'json_input_fill');
    const arrayIssues = draft && arrays ? preparedNamedArrayIssues(draft.value, arrays, target.positional) : undefined;
    const issues = arrayIssues?.groups ?? (entered && isBrowserJsonRowGroups(named) ? preparedJsonRowIssues(entered.value, named) : []);
    const named_groups = arrayIssues?.named_groups ?? (entered && preparedJsonNamedGroupMismatch(entered.value, contract));
    const option = step ? { kind: 'retry_prepared_json', step }
      : issues.length || named_groups ? { kind: 'review_json_row_shape', field, groups: issues,
        ...(named_groups ? { named_groups } : {}), ...(draft ? { source: draft.data_ref } : {}) }
      : undefined;
    if (option) {
      const guide = object(result.browser_guidance) ? result.browser_guidance : {};
      const options = Array.isArray(guide.options) ? guide.options : [];
      return { ...call, result: { ...result, browser_guidance: { ...guide, tool: call.tool_name,
        options: [option, ...options] } } };
    }
  }
  if (result.success === false && object(result.browser_guidance) && Array.isArray(result.browser_guidance.options)
    && result.browser_guidance.options.some(option => object(option) && dataRef(option.ordered_data_ref))) return call;
  const correction = rows && repairBrowserJsonRows(history, field.page, rows);
  if (correction && validExample(correction)) {
    const browser_guidance = { tool: call.tool_name, options: [{ kind: 'prepare_ordered_json_rows', field, step: correction,
      when: 'The submitted JSON contains row objects. This input asks for arrays of text cells. Run this data-only step to preserve the computed rows in the page’s column order. Check the current validation message before another submission.' }] };
    if (JSON.stringify(browser_guidance).length <= 1_800) return { ...call, result: { ...result, browser_guidance } };
  }
  if (result.success !== true || !object(result.browser_guidance) || !Array.isArray(result.browser_guidance.options)) return call;
  const guide = result.browser_guidance;
  const options = result.browser_guidance.options.map((option: unknown) => {
    if (!object(option)) return option;
    if (option.kind === 'capture_tables' && Array.isArray(option.steps)) return { ...option, field,
      when: 'If the observed JSON field needs exact displayed cells, capture the relevant tables together in read order. Keep the field on its own page.' };
    if (option.kind !== 'combine_tables' || !object(option.step) || !Array.isArray(option.step.pipeline)
      || !object(option.positional_rows) || option.positional_rows.transform !== 'table.rows') return option;
    const step = { ...option.step, pipeline: [...option.step.pipeline, option.positional_rows] };
    const shape = arrays
      ? 'Use the field’s named arrays, displayed column order and cell types. '
      : '';
    return validExample(step) ? { kind: 'prepare_table_rows', field, step,
      when: shape + 'This gives $rows. For comparisons by key use enrich_by; concat appends rows. Name derived arrays with id and use $id in json_stringify.input. $input selects the starting dataset. Leave return unset. In this batch type into field.ref on field.page with value_from "data:latest".' } : option;
  });
  if (draft && !(rows && preparedJsonHasObjectRows(draft.value))) {
    const step = { do: 'type', page: field.page, ref: field.ref, value_from: draft.data_ref };
    if (validExample(step)) options.splice(0, options.length, { kind: 'type_prepared_json', field, step,
      when: 'If the prepared JSON matches this field’s instructions, enter the exact text using its reference and verify the page result.' });
  }
  const scoped = { ...guide, options };
  return JSON.stringify(scoped).length <= 1_800 ? { ...call, result: { ...result, browser_guidance: scoped } } : call;
}

/** Offer a complete source group for the explicitly requested form. Each
 * operand names a captured table or its confirmed access boundary. */
export function browserFormSourceLedger(context: Record<string, unknown> | undefined, evidence: BrowserTableEvidence | undefined,
  history: readonly ChatPriorToolCall[]) {
  const ledger = evidence?.ledger;
  if (!ledger || !Array.isArray(context?.pages)) return;
  const [page, ambiguous]: Array<Record<string, unknown> | undefined> = context.pages.filter((item: unknown): item is Record<string, unknown> =>
    object(item) && item.requested_json_destination === true);
  if (!page || ambiguous || !isBrowserJsonRowInput(page.json_row_input)) return;
  const [group, other] = (page.json_row_input.named_arrays?.filter(item => item.source_coverage?.include_all_rows) ?? []) as [
    BrowserJsonRowGroup?, BrowserJsonRowGroup?, ...BrowserJsonRowGroup[],
  ];
  const plan = group && !other && browserFormSourceRows(group, ledger);
  if (!plan) return;
  const encoded = canonicalJSONStringify(plan.step);
  for (const call of [...history].reverse()) {
    if (call.tier !== 2 || call.status !== 'ok' || !['recued-core/act-on-web-page', 'kitchen/act-on-web-page'].includes(call.tool_name)
      || !object(call.args) || !object(call.result) || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== true) continue;
    const parsed = parseBrowserActSteps(call.args.steps);
    if (!parsed.ok) continue;
    const index = parsed.steps.findIndex(step => step.do === 'data' && step.as === plan.step.as && canonicalJSONStringify(step) === encoded);
    if (index < 0) continue;
    for (const root of browserJsonResults(call.result)) {
      const value = Array.isArray(root.data) ? root.data.find(item => object(item) && item.step === index + 1) : undefined;
      if (object(value) && value.kind === 'array' && value.source_complete === true && value.row_count === plan.rows
        && dataRef(value.data_ref)) return { group: group.key, rows: plan.rows, data_ref: value.data_ref,
          note: 'Use these retained rows for this named source array. Prepare the remaining arrays from the requested criteria.' };
    }
  }
  return { group: group.key, rows: plan.rows, step: plan.step,
    note: 'Run this data step to prepare the complete source array. In the same Act use $source_evidence for this group. In a later call use its returned data_ref. Prepare the remaining arrays from the requested criteria.' };
}

/** Read the current controlled region after a confirmed click and a separate failed predicate. */
export function recoverControlledBrowserRegion(call: ChatPriorToolCall | undefined) {
  const result = call?.result;
  if (!call || call.tier !== 2 || call.status !== 'ok' || !/^(recued-core|kitchen)\/act-on-web-page$/u.test(call.tool_name)
    || !object(result) || result.recipe_id !== 'act-on-web-page' || result.success !== false
    || !Array.isArray(result.errors) || result.errors.length !== 1) return;
  const [error] = result.errors;
  if (!object(error) || error.code !== 'DOM_CHECK_FAILED' || !object(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const post = details?.post_action, check = details?.check_failure, progress = details?.batch_progress;
  if (!post?.controlled_region_ref || !handle(post.current_page) || check?.until !== 'shown'
    || check.match_state !== 'absent' || check.step !== progress?.failed_step || check.step < post.after_step) return;
  const effect = progress.effects.find(item => item.step === post.after_step);
  if (effect?.attempted !== 1 || effect.acknowledged !== 1) return;
  return { state: 'controlled_region_available' as const, failed_step: check.step,
    next_call: { tool: call.tool_name, args: { page: post.current_page, steps: [{ do: 'read', ref: post.controlled_region_ref, form: 'text' }] } },
    note: 'The click completed and this document shows the region it controls. Read the observed region to verify its contents.' };
}

/** Resume a refused prepared fill using the current observation of its requested destination. */
export function recoverPreparedBrowserFill(call: ChatPriorToolCall | undefined, context: Record<string, unknown> | undefined) {
  const result = call?.result;
  if (!call || call.status !== 'ok' || call.tier !== 2 || !/^(recued-core|kitchen)\/act-on-web-page$/.test(call.tool_name)
    || !object(result) || result.recipe_id !== 'act-on-web-page' || result.success !== false
    || !object(call.args) || !Array.isArray(result.errors) || result.errors.length !== 1) return;
  const [error] = result.errors;
  if (!object(error) || error.code !== 'DOM_WRITE_FAILED' || !object(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } });
  const batch = failure?.details.batch_progress, correction = failure?.details.control_correction;
  if (!batch || !correction || !batch.current_page?.startsWith('bridge:') || !['ready', 'unknown'].includes(batch.page_state ?? '')
    || batch.effects.some(effect => effect.step > batch.failed_step || effect.step < batch.failed_step && effect.attempted !== effect.acknowledged)) return;
  const refused = batch.effects.find(effect => effect.step === batch.failed_step);
  const post = failure?.details.post_action;
  if (refused ? refused.attempted !== 1 || refused.acknowledged !== 0 || post?.after_step !== batch.failed_step
    || post.action_status !== 'refused' || post.view_status !== 'fresh' || post.transition !== 'same_document'
    || post.before_page !== batch.current_page || post.current_page !== batch.current_page || post.target?.ref !== correction.ref
    : post !== undefined) return;

  const parsed = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!parsed.ok || parsed.steps.length !== batch.total_steps) return;
  const fill = parsed.steps[batch.failed_step - 1];
  if (fill?.do !== 'type' || !isBrowserDataLatest(fill.value_from) || fill.ref !== correction.ref
    || fill.url || (fill.page ?? call.args.page) !== batch.current_page
    || fill.submit || fill.delivery || fill.pick || fill.within) return;
  const prefix = parsed.steps.slice(0, batch.failed_step - 1);
  if (!prefix.every((step, index) => batch.completed_steps.includes(index + 1)
    && (step.do === 'data' || step.do === 'read' || step.do === 'table' && step.choices === undefined))) return;
  const producerIndex = prefix.findLastIndex(step => step.do === 'data');
  const producer = prefix[producerIndex];
  if (producer?.do !== 'data' || producer.pipeline?.at(-1)?.transform !== 'json_stringify' || producer.return || producer.select) return;
  // The latest fill uses the last completed computation, even after another table read.
  const [draft, other] = failure?.details.completed_data?.filter(item => item.step === producerIndex + 1 && item.from === 'data') ?? [];
  if (!draft || other || draft.kind !== 'string' || !draft.source_complete) return;

  if (!Array.isArray(context?.pages)) return;
  const [destination, otherDestination] = context.pages.filter(page => object(page) && page.requested_json_destination === true);
  if (!destination || otherDestination || typeof destination.page !== 'string' || !destination.page.startsWith('bridge:')
    || browserTabKey(destination.page) === browserTabKey(batch.current_page)
    || !object(destination.interaction_targets) || !Array.isArray(destination.interaction_targets.items)) return;
  try {
    const owner = browserPageOwner(batch.current_page);
    if (!owner || browserPageOwner(destination.page)?.bridge_id !== owner.bridge_id) return;
  } catch { return; }
  const [field, otherField] = destination.interaction_targets.items.filter(isJsonTextArea);
  if (!field || otherField || field.ref !== fill.ref || !object(field.target)
    || field.target.page !== destination.page || field.target.ref !== field.ref) return;
  const step = { do: 'type', ref: field.ref, value_from: draft.data_ref };
  if (!parseBrowserActSteps([step], { page: destination.page }).ok) return;
  return {
    state: 'prepared_json_destination_available', failed_step: batch.failed_step,
    field: { page: destination.page, ref: field.ref, label: field.label },
    next_call: { tool: call.tool_name, args: { page: destination.page, steps: [step] } },
    note: 'This ref named a different control on the source page, and the fill was refused. The request names this other page with the observed JSON field. Check the prepared draft against the field’s instructions, then enter it from the retained reference. Verify the field before any further action.',
  };
}

const orderedRowsOption = (rows: BrowserJsonRowsRecovery) => {
  const ordered = rows.ordered_data_ref;
  const omitted = rows.groups.flatMap(group => 'omitted_columns' in group && group.omitted_columns
    ? [{ key: group.key, columns: group.omitted_columns }] : []);
  const field = { page: rows.page, ref: rows.ref };
  const preview: BrowserDataStep | undefined = ordered
    ? { do: 'data', source: ordered, pipeline: [{ transform: 'json_parse' }] } : undefined;
  if (rows.stage === 'after_schema_rejection' && ordered && preview && handle(rows.page)) {
    return {
      kind: 'fill_ordered_json_rows' as const, field,
      step: { do: 'type', ...field, value_from: ordered },
      when: 'The alternate draft preserves the submitted cell values in the displayed column order. Preview it if needed. After checking the values against the request, fill the same field from the retained draft and verify the fill before submitting.',
      ordered_data_ref: ordered, preview_step: preview,
      stage: rows.stage,
    };
  }
  return {
    kind: 'prepare_ordered_json_rows' as const, step: preview ?? browserJsonRowsRepairStep(rows), field,
    when: rows.stage === 'after_schema_rejection' ? 'The site reported a row schema error. Review this alternate arrangement of the same cell values in the displayed column order.'
      : ordered ? 'The submitted rows are now available as text-cell arrays in the form’s column order. Review these rows against the request. For the same field, use ordered_data_ref as value_from.'
      : rows.stage === 'before_fill' ? 'Prepare the retained draft in the observed column order.'
        : 'Prepare cell arrays from the exact retained input using the current form’s column order. Review the result and validation before another submission.',
    ...(ordered ? { ordered_data_ref: ordered } : {}),
    ...(omitted.length ? { omitted_columns: omitted } : {}),
    ...(rows.stage ? { stage: rows.stage } : {}),
  };
};

const joinPrefixOption = (failure: BrowserDataFailure | undefined) => {
  const step = failure?.repair_step;
  const join = failure && step?.pipeline?.[failure.operation - 1];
  const projected = failure?.checked_join?.projection_renames;
  if (failure?.transform !== 'table.join' || failure.stage !== 'execution' || !step
    || step.pipeline?.length !== failure.operation + Number(Boolean(projected))
    || join?.transform !== 'table.join' || typeof join.right_prefix !== 'string') return;
  return { kind: 'repair_join_prefix', step,
    ...(failure.checked_join ? { checked_join: failure.checked_join } : {}),
    when: 'Join the retained inputs with a non-overlapping prefix. Check the returned columns and omitted rows before continuing.' };
};

const convertedEnrichmentOption = (failure: BrowserDataFailure | undefined) => {
  if (!failure?.converted_enrichment_field || !failure.repair_step || !validExample(failure.repair_step)) return;
  return { step: failure.repair_step, field: failure.converted_enrichment_field,
    note: 'A join selected rows without the converted field. This checked data step carries the converted rows through the joins and keeps their right inputs. Review the returned rows before using them.' };
};

const computedConcatOption = (failure: BrowserDataFailure | undefined) => {
  const proof = failure?.checked_concat;
  if (!proof || !validExample(proof.step)) return;
  const { step, enrichment_inputs, ...inputs } = proof;
  const projection = browserConcatProjection(step.pipeline?.slice(proof.source_steps.length - 1) ?? []);
  const startingInput = proof.incompatible_latest_step === undefined ? ''
    : 'The append had no source and used the incompatible result of step ' + proof.incompatible_latest_step
      + '. The checked retry starts from the one earlier compatible input. ';
  return { step, enrichment_inputs, inputs,
    note: startingInput + (projection
      ? 'Run the checked data-only call. It includes the earlier first row set and preserves the requested columns in order.'
        + (projection.group === undefined ? '' : ' The JSON result contains the complete array ' + JSON.stringify(projection.group) + '.')
        + ' Use this data_ref for that group. The remaining report groups and any form action are pending.'
      : enrichment_inputs
        ? 'Run this checked data-only call to recover both groups. Use the first result, enrichment_inputs, for the filtered source rows used by these calculations. The final result holds the appended calculated rows. Use their exact data_refs in the report.'
        : 'The batch already computed these rows. Run this checked data-only step to append those results in order with their added columns and original cell values. Reuse the returned data_ref for this group. The rest of the batch is pending.') };
};

const plainConcat = (op: BrowserDataOperation, allowId: boolean) =>
  (op.transform === 'array.concat' || op.transform === 'table.concat')
  && Object.keys(op).every(key => key === 'transform' || key === 'other' || allowId && key === 'id'
    || key === 'schema' && op.transform === 'table.concat' && op.schema === 'strict');

const concatOperandRef = (op: BrowserDataOperation, allowId: boolean) => {
  if (!plainConcat(op, allowId)
    || !object(op.other) || Object.keys(op.other).length !== 1 || !dataRef(op.other.data_ref)) return;
  return op.other.data_ref;
};

/** Match a copied append prefix with its source omitted. Trailing operations
 * and writes are outside the checked append and stay pending. */
export function checkedConcatForMissingSource(first: BrowserActStep | undefined, plan: BrowserActStep | undefined):
  BrowserDataStep | undefined {
  if (first?.do !== 'data' || first.source !== undefined || !first.pipeline?.length
    || plan?.do !== 'data' || !dataRef(plan.source) || !plan.pipeline?.length || JSON.stringify(plan).length > 2_000
    || !Object.keys(plan).every(key => ['do', 'source', 'pipeline'].includes(key))) return;
  // A retry may copy just the pipeline or list the starting operand again.
  // Neither spelling supplies data.source in a fresh batch.
  const head = first.pipeline[0]!;
  const offset = concatOperandRef(head, true) === plan.source ? 1 : 0;
  if (offset && head.schema !== plan.pipeline[0]!.schema) return;
  const seen = new Set([plan.source]);
  for (const [index, op] of plan.pipeline.entries()) {
    const ref = concatOperandRef(op, false);
    const copy = first.pipeline[index + offset];
    if (!ref || seen.has(ref) || !copy || copy.transform !== op.transform || op.transform !== head.transform
      || copy.schema !== op.schema || concatOperandRef(copy, true) !== ref) return;
    seen.add(ref);
  }
  const next = first.pipeline[plan.pipeline.length + offset]?.transform;
  if (next === 'array.concat' || next === 'table.concat') return;
  return plan;
}

const filteredEnrichmentOption = (failure: BrowserDataFailure | undefined) => {
  const proof = failure?.filtered_enrichment;
  if (!proof || !failure.repair_step || !validExample(failure.repair_step)) return;
  return { step: failure.repair_step, proof,
    note: 'This checked data-only step applies the existing equality filter to the right input before the join and matches every left row. Review the result before using it.'
      + (proof.converted_field ? ' The join uses the rows with the converted field.' : '') };
};

const checkedDataRecovery = (tool: string, option: unknown, failedStep: unknown) => {
  if (!object(option) || !object(option.step) || option.step.do !== 'data' || !validExample(option.step)) return undefined;
  const rows = option.kind === 'prepare_ordered_json_rows';
  const omitted = rows && Array.isArray(option.omitted_columns) ? { omitted_columns: option.omitted_columns } : {};
  const ordered = rows && dataRef(option.ordered_data_ref) && option.step.source === option.ordered_data_ref
    ? option.ordered_data_ref : undefined;
  return {
    state: ordered ? 'ordered_rows_ready' : rows ? 'ordered_rows_needed'
      : option.kind === 'repair_join_source' ? 'join_source_refused'
      : option.kind === 'repair_join_prefix' ? 'join_prefix_refused'
        : option.kind === 'prepare_data_object' ? 'data_object_refused' : 'projection_refused',
    ...(ordered ? { value_from: ordered, field: option.field } : {}),
    ...(option.kind === 'repair_batch_projection' ? { producer_step: option.producer_step } : {}),
    ...omitted,
    ...(option.checked_join ? { checked_join: option.checked_join } : {}),
    ...(Number.isSafeInteger(failedStep) ? { failed_step: failedStep } : {}),
    next_call: { tool, args: { steps: [option.step] } },
    note: option.stage === 'after_schema_rejection'
      ? ordered
        ? 'The site reported a row schema error. The alternate draft puts the submitted cell values in displayed column order. Review those values against the request before using value_from on the same field.'
        : 'The site reported a row schema error. Preview the same cell values in displayed column order. Review the values before using the new draft.'
      : ordered ? 'The referenced JSON already has ordered text-cell arrays. Review its rows against the request. Use value_from with the observed field when ready.'
      : rows && option.stage === 'before_fill'
        ? 'The batch stopped before the fill. Run the data-only step and check the selected rows before entering its result.'
        : rows ? 'This step prepares the cells in the current form’s order. Review its result and the current form before deciding whether to fill or submit.'
      : option.kind === 'read_join_rows' ? 'Read the exact join output first. Use its data_ref and observed field names in the next projection.'
        : option.kind === 'repair_join_source' ? 'The join used the latest result as its left input. Run the checked data-only step on the earlier matching source and review the resulting rows before continuing.'
        : option.kind === 'repair_join_prefix'
          ? object(option.checked_join) && option.checked_join.projection_renames
            ? 'Run the checked join and rebound projection together. Use its returned rows and account for any omitted records the request requires.'
            : option.checked_join
            ? 'Run the checked data-only join. Use the checked output column names in later projections. Account for omitted records that the request requires.'
            : 'Run the checked data-only join. Review the returned column names and omitted rows before using the result.'
        : option.kind === 'prepare_data_object' ? 'Run the checked data-only step to assemble the named datasets as one object. Review the result before filling or submitting.'
        : option.kind === 'repair_batch_projection'
          ? 'The projection used an intermediate result that lacks the required fields. Run this data-only projection on the completed output of that same step.'
      : option.same_document === true ? 'The selected read is missing required fields. Use the complete table captured from that document for this projection, and review its rows before continuing.'
        : 'Resume with the checked data-only step and use its returned rows. The retained table reads already completed.',
  };
};

/** Keep checked preparation available after a refused batch. */
export function activeBrowserDataArgumentRecovery(call: ChatPriorToolCall | undefined) {
  const result = call?.result;
  if (call?.tier !== 2 || call.status !== 'error' || call.reason !== 'invalid_args'
    || !['recued-core/act-on-web-page', 'kitchen/act-on-web-page'].includes(call.tool_name) || !object(result)) return;
  const guidance = result.browser_guidance;
  if (!object(guidance) || guidance.tool !== call.tool_name || !object(guidance.preflight)
    || guidance.preflight.dispatched !== false || !Array.isArray(guidance.options)) return;
  const observedReport = guidance.options.find(option => object(option) && option.kind === 'prepare_observed_currency_report');
  if (object(observedReport) && object(observedReport.scope) && object(call.args)
    && typeof observedReport.scope.date === 'string' && typeof observedReport.scope.target === 'string') {
    const original = parseBrowserActSteps(call.args.steps, { page: call.args.page });
    const order = observedReport.scope.order;
    const scope = { date: observedReport.scope.date, target: observedReport.scope.target,
      ...(Array.isArray(order) && order.every(currency => typeof currency === 'string') ? { order } : {}) };
    const steps = original.ok && browserBoundCurrencyDraft(original.steps, scope, observedReport.bindings);
    const args = steps && { steps };
    if (args && canonicalJSONStringify(args) === canonicalJSONStringify(observedReport.args)) return {
      state: 'dated_currency_report_available' as const, next_call: { tool: call.tool_name, args },
      note: 'This data-only call calculates cents using each displayed amount and its dated rate. Use the final returned data_ref to fill the report.',
    };
  }
  const projection = guidance.options.find(option => object(option) && option.kind === 'prepare_projected_report');
  if (object(projection) && object(call.args)) {
    const original = parseBrowserActSteps(call.args.steps, { page: call.args.page });
    const steps = original.ok && browserBoundReportProjection(original.steps, projection.bindings);
    const args = steps && { steps };
    if (args && canonicalJSONStringify(args) === canonicalJSONStringify(projection.args)) return {
      state: 'report_projection_available' as const, next_call: { tool: call.tool_name, args },
      note: 'This data-only call uses the calculated rows for the ordered report. Review the returned draft and use its data_ref when filling the form.',
    };
  }
  const ordered = guidance.options.find(option => object(option) && option.kind === 'prepare_ordered_currency_report');
  if (object(ordered) && object(ordered.scope) && object(call.args)
    && typeof ordered.scope.date === 'string' && typeof ordered.scope.target === 'string'
    && Array.isArray(ordered.scope.order) && ordered.scope.order.every(currency => typeof currency === 'string')) {
    const original = parseBrowserActSteps(call.args.steps, { page: call.args.page });
    const scope = { date: ordered.scope.date, target: ordered.scope.target, order: ordered.scope.order };
    const steps = original.ok && browserBoundOrderedCurrencyDraft(original.steps, scope, ordered.evidence);
    const args = steps && { steps };
    if (args && canonicalJSONStringify(args) === canonicalJSONStringify(ordered.args)) return {
      state: 'report_projection_available' as const, next_call: { tool: call.tool_name, args },
      note: 'This data-only draft uses each requested currency once, with the verified dated selections in the requested order. Review its result before filling.',
    };
  }
  const preparedReport = guidance.options.find(option => object(option) && option.kind === 'prepare_dated_currency_report');
  if (object(preparedReport) && typeof preparedReport.date === 'string' && object(call.args)) {
    const original = parseBrowserActSteps(call.args.steps, { page: call.args.page });
    const draft = original.ok && browserDatedCurrencyDraft(original.steps, preparedReport.date);
    const args = draft && { steps: draft.steps };
    if (args && canonicalJSONStringify(args) === canonicalJSONStringify(preparedReport.args)) return {
      state: 'dated_currency_report_available' as const, next_call: { tool: call.tool_name, args },
      note: 'This data-only call uses the completed conversions and dated rate selections. Use the final result’s data_ref to fill the report.',
    };
  }
  const choices = guidance.options.find(option => object(option) && option.kind === 'capture_planned_choices');
  if (object(choices) && object(choices.args) && object(call.args) && handle(call.args.page)
    && choices.args.page === call.args.page && choices.args.bridge_id === call.args.bridge_id
    && Object.keys(choices.args).every(key => ['page', 'bridge_id', 'steps'].includes(key))) {
    const stopped = Number(choices.stopped_step);
    const original = parseBrowserActSteps(call.args.steps, { page: call.args.page });
    const plan = parseBrowserActSteps(choices.args.steps, { page: call.args.page });
    if (Number.isSafeInteger(stopped) && original.ok && plan.ok && original.steps[stopped - 1]?.do === 'data') {
      const prefix = plannedChoiceSteps(call.args.page, original.steps.slice(0, stopped - 1));
      if (prefix && canonicalJSONStringify(prefix) === canonicalJSONStringify(plan.steps)) return {
        state: 'planned_choices_available' as const, stopped_step: stopped,
        next_call: { tool: call.tool_name, args: choices.args },
        note: 'The batch stopped in preflight. This call captures the planned selections and their rows. Use the returned data_refs to prepare the result before continuing.',
      };
    }
  }
  const concat = guidance.options.find(option => object(option) && option.kind === 'bind_computed_concat');
  if (object(concat) && object(concat.args) && object(call.args)) {
    const original = parseBrowserActSteps(call.args.steps, { page: call.args.page });
    const recovered = parseBrowserActSteps(concat.args.steps);
    if (original.ok && recovered.ok && (recovered.steps.length === 1
      || recovered.steps.length === 2 && isBrowserEnrichmentInputsStep(recovered.steps[0]))) {
      const plan = checkedConcatForMissingSource(original.steps[0], recovered.steps.at(-1));
      if (plan) return { state: 'computed_concat_source_missing' as const,
        next_call: { tool: call.tool_name, args: { steps: recovered.steps } },
        note: recovered.steps.length === 2
          ? 'Run this checked data-only call to recover both groups. The first result, enrichment_inputs, contains the filtered source rows used by these calculations. The final result contains the appended calculated rows. Use their exact data_refs to assemble the draft.'
          : 'Copy the entire data step, including source. Use its returned data_ref for any remaining calculations. No step of the refused batch ran.' };
    }
  }
  const enriched = guidance.options.find(option => object(option) && option.kind === 'prepare_enriched_numeric_inputs');
  if (object(enriched) && object(enriched.args) && object(call.args)
    && typeof enriched.stopped_step === 'number' && typeof enriched.stopped_operation === 'number') {
    const steps = browserEnrichedNumericPreparation(call.args.steps, enriched.stopped_step, enriched.stopped_operation);
    const args = steps && { steps };
    if (args && canonicalJSONStringify(args) === canonicalJSONStringify(enriched.args)) return {
      state: 'enriched_numeric_inputs_available' as const, next_call: { tool: call.tool_name, args },
      note: 'This data-only call preserves the authored joins and adds parsed numeric columns to the enriched rows. Use the retained results for the remaining calculation.',
    };
  }
  const numeric = guidance.options.find(option => object(option) && option.kind === 'prepare_numeric_inputs');
  if (object(numeric) && object(numeric.args)) {
    const plan = parseBrowserActSteps(numeric.args.steps);
    if (plan.ok && plan.steps.every(step => {
      if (step.do !== 'data' || !dataRef(step.source) || !step.pipeline?.length) return false;
      const first = step.pipeline.findIndex(op => op.transform === 'map');
      if (first < 0 || first > 0 && !browserNumericConcatSources(step.source, step.pipeline.slice(0, first))) return false;
      return step.pipeline.slice(first).every(op => op.transform === 'map' && op.apply === 'to_number'
        && (first === 0 ? isBrowserNumberFormat(op.format) : isBrowserObservedNumberFormat(op.format))
        && typeof op.field === 'string' && typeof op.output_field === 'string');
    })) {
      return { state: 'numeric_inputs_available' as const, next_call: { tool: call.tool_name, args: { steps: plan.steps } },
        note: 'The batch stopped in preflight. This data-only call adds numeric columns alongside the captured text. Calculate on the returned named records and use map.apply:"round" for the final precision. Use table.rows after the calculation when you need a specific column order. Form actions are still pending.' };
    }
  }
  const retry = guidance.options.find(option => object(option) && option.kind === 'prepare_data_arguments');
  if (!object(retry) || !object(retry.args)) return;
  const parsed = parseBrowserActSteps(retry.args.steps);
  if (!parsed.ok || !parsed.steps.every(step => step.do === 'data')) return;
  const last = parsed.steps.at(-1);
  const operation = retry.stopped_operation;
  if (last?.do === 'data' && Number.isSafeInteger(operation) && Number(operation) > 1 && retry.stopped_step === parsed.steps.length
    && last.pipeline?.length === Number(operation) - 1) {
    const map_join = retry.map_join;
    const join = object(map_join) && map_join.transform === 'map' && map_join.apply === 'join'
      && Object.keys(map_join).every(key => ['transform', 'apply', 'field', 'separator', 'output_field'].includes(key))
      && validExample({ do: 'data', pipeline: [map_join] }) ? map_join : undefined;
    return { state: 'data_arguments_refused' as const, stopped_step: retry.stopped_step, stopped_operation: Number(operation),
      next_call: { tool: call.tool_name, args: { steps: parsed.steps } }, ...(join ? { map_join: join } : {}),
      note: 'No part of the previous batch ran. This data-only call runs the valid operations up to the refused operation. Reuse its retained_data.'
        + (join ? ' Use map_join on the retained rows and project the resulting output field.' : ' Inspect the returned results before preparing the remaining computation.') };
  }
  const prefix = Number.isSafeInteger(retry.stopped_step) && retry.stopped_step === parsed.steps.length + 1;
  return { state: 'data_arguments_refused' as const, next_call: { tool: call.tool_name, args: { steps: parsed.steps } },
    note: prefix
      ? 'No part of the previous batch ran. This checked call prepares the earlier data and leaves the refused calculation pending. Use the returned data_refs. When the returned evidence is sufficient, calculate the remaining cells and pass literal JSON values with the retained rows.'
      : 'No part of the previous batch ran. Use this checked data-only call and review its result before continuing with any browser action.' };
}

/** A batch may list every capture, or only the operands after an omitted
 * starting table. Only the first case authorizes automatic continuation.
 * The second offers a choice over the retained rows, never another click. */
function tableAppendPlan(args: Record<string, unknown>, details: BrowserFailureDetails, mode: 'listed' | 'include_first') {
  const { batch_progress: progress, completed_data: rows, data_failure: failure, post_action: post } = details;
  const proof = failure?.repeated_concat;
  const start = mode === 'listed' ? 0 : 1;
  if (!proof || proof.covered_by || !rows?.length || details.completed_data_truncated || details.executed === false
    || details.failure_observation || details.completed_files?.length || details.check_failure || details.ready_failure
    || !progress || progress.failed_step !== progress.total_steps || progress.completed_steps.length !== progress.failed_step - 1
    || progress.effects.some(effect => effect.step >= progress.failed_step || effect.attempted !== effect.acknowledged)
    || progress.effects.length && !post
    || post && (post.action_status !== 'acknowledged' || post.check_status === 'failed' || post.check_status === 'unknown')
    || proof.operand !== rows.length - start || new Set(rows.map(row => row.data_ref)).size !== rows.length
    || proof.row_count !== rows.slice(start).reduce((sum, row) => sum + (row.row_count ?? 0), 0)) return;
  const plan = parseBrowserActSteps(args.steps, { page: args.page });
  if (!plan.ok || plan.steps.length !== progress.total_steps) return;
  const last = plan.steps.at(-1);
  if (last?.do !== 'data' || last.source !== undefined || !last.pipeline) return;
  if (mode === 'listed' && (last.pipeline.length !== rows.length
    || !Object.keys(last).every(key => ['do', 'as', 'pipeline'].includes(key)))) return;
  const captures = plan.steps.flatMap((step, index) => step.do === 'table' ? [{ step, index }] : []);
  if (captures.length !== rows.length || new Set(captures.map(({ step }) => step.as)).size !== rows.length) return;
  const first = captures[0]!.step;
  if (mode === 'include_first' && (!first.selector || captures.some(({ step }) =>
    step.selector !== first.selector || step.page !== first.page)
    || last.pipeline.slice(proof.operand).some(op => op.transform === 'array.concat' || op.transform === 'table.concat'))) return;
  const fields = canonicalJSONStringify(rows[0]!.fields);
  const pipeline: BrowserDataOperation[] = [];
  for (const [i, row] of rows.entries()) {
    const { step, index } = captures[i]!;
    if (row.step !== index + 1 || row.from !== 'table' || !row.source_complete || !row.fields_complete || !row.row_count
      || !row.fields.length || row.positional_columns || canonicalJSONStringify(row.fields) !== fields
      || !step.as || step.choices) return;
    if (i < start) continue;
    const op = last.pipeline[i - start];
    if (!op || browserDataAlias(op.other) !== step.as || op.transform !== failure.transform || !plainConcat(op, true)) return;
    if (i > 0) {
      const { id: _id, ...append } = op;
      pipeline.push({ ...append, other: { data_ref: row.data_ref } });
    }
  }
  const expected = { do: 'data', source: rows[start]!.data_ref, pipeline: pipeline.slice(start) };
  if (canonicalJSONStringify(proof.step) !== canonicalJSONStringify(expected)) return;
  const step: BrowserDataStep = { do: 'data', source: rows[0]!.data_ref, pipeline };
  if (validExample(step)) return { step, row_count: rows.reduce((sum, row) => sum + row.row_count!, 0) };
}

/** Dispatch only checked computations over retained data. The stopped
 * program's later steps still need their own model decision. */
export function checkedBrowserDataContinuation(call: ChatPriorToolCall | undefined) {
  if (call?.status === 'error') {
    const checked = activeBrowserDataArgumentRecovery(call);
    if (checked?.state === 'enriched_numeric_inputs_available' || checked?.state === 'dated_currency_report_available'
      || checked?.state === 'report_projection_available') return checked.next_call;
  }
  if (!call || call.tier !== 2 || call.status !== 'ok' || !object(call.args) || !object(call.result)
    || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== false
    || !Array.isArray(call.result.errors) || call.result.errors.length !== 1) return;
  const [error] = call.result.errors;
  if (!object(error) || !object(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  if (details?.data_failure?.repeated_concat && error.code === 'DOM_CHECK_FAILED'
    && /^(recued-core|kitchen)\/act-on-web-page$/u.test(call.tool_name)) {
    const append = tableAppendPlan(call.args, details, 'listed');
    if (append) return { tool: call.tool_name, args: { steps: [append.step] } };
  }
  const mismatch = details?.json_row_mismatch;
  const merge = mismatch && browserJsonRetainedGroupsStep(mismatch);
  const rows = details?.json_rows_recovery;
  const retained = rows?.groups.flatMap(group => 'retained_rows' in group ? group.retained_rows : []) ?? [];
  const completedDraft = rows && retained.length ? browserJsonRowsRepairStep(rows) : undefined;
  const data = details?.data_failure;
  const converted = data?.converted_enrichment_field ? data.repair_step : undefined;
  const retry = (data?.rate_selection ? data.repair_step : data?.map_input?.append_step) ?? merge ?? completedDraft ?? converted;
  const progress = details?.batch_progress;
  if (!retry || !progress || progress.effects.length || details?.completed_files?.length
    || details?.post_action || details?.failure_observation || !validExample(retry)) return;
  const plan = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!plan.ok || progress.total_steps !== plan.steps.length
    || progress.completed_steps.some(step => plan.steps[step - 1]?.do !== 'data')) return;
  if (data?.rate_selection) {
    const { selection_step, rate_source, selected_rate_ref } = data.rate_selection;
    const selection = plan.steps[selection_step - 1];
    if (selection?.do !== 'data' || selection.source !== rate_source) return;
    if (selected_rate_ref) {
      if (!progress.completed_steps.includes(selection_step) || !details?.completed_data?.some(row =>
        row.step === selection_step && row.data_ref === selected_rate_ref && row.from === 'data' && row.source_complete)) return;
    } else if (selection_step <= progress.failed_step
      || plan.steps.slice(progress.failed_step, selection_step).some(step => step.do !== 'data')) return;
  }
  const stopped = plan.steps[progress.failed_step - 1];
  if (merge || completedDraft) {
    const field = merge ? mismatch : rows;
    if (stopped?.do !== 'type' || !stopped.value_from || stopped.ref !== field?.ref || details?.completed_data_truncated) return;
    const complete = (ref: string, kind: string) => details?.completed_data?.some(row =>
      row.data_ref === ref && row.from === 'data' && row.kind === kind && row.source_complete);
    if (merge ? !mismatch?.retained_groups?.every(group => complete(group.data_ref, 'string'))
      : !rows || !complete(rows.source, 'string') || !retained.every(ref => complete(ref, 'array'))) return;
  } else {
    if (stopped?.do !== 'data') return;
    if (retry === converted && data?.converted_enrichment_field) {
      if (!dataRef(stopped.source) || stopped.source !== retry.source) return;
      const chain = browserConvertedEnrichmentPipeline(stopped.pipeline, data.operation, data.converted_enrichment_field);
      const conversion = stopped.pipeline?.[data.operation - 3];
      // A single join may have intentionally selected a separate array. A
      // reset to the same source as the conversion keeps the same left rows.
      const sameInput = stopped.pipeline?.[data.operation - 2]?.array === '$input'
        && (conversion?.array === '$input' || data.operation === 3 && conversion?.array === undefined);
      if (!chain || chain.joins === 1 && !sameInput || canonicalJSONStringify({ do: 'data', source: stopped.source, pipeline: chain.pipeline })
        !== canonicalJSONStringify(retry)) return;
    }
  }
  return { tool: call.tool_name, args: { steps: [retry] } };
}

/** A current, checked continuation precedes the rejected plan. */
export function activeBrowserRecovery(call: ChatPriorToolCall | undefined) {
  const checkedArguments = activeBrowserDataArgumentRecovery(call);
  if (checkedArguments) return checkedArguments;
  const result = call?.result;
  if (!call || call.tier !== 2 || !['recued-core/act-on-web-page', 'kitchen/act-on-web-page'].includes(call.tool_name)
    || !object(result)) return undefined;
  const guide = result.browser_guidance;
  if (call.status === 'ok' && result.recipe_id === 'act-on-web-page' && object(guide) && Array.isArray(guide.options)) {
    const form = guide.options.find(option => object(option) && option.kind === 'prepare_form_rows');
    if (object(form) && object(form.step) && form.step.do === 'data' && validExample(form.step)
      && object(form.field) && handle(form.field.page) && typeof form.field.ref === 'string'
      && /^e[1-9]\d{0,8}$/u.test(form.field.ref)) return {
      state: 'prepared_form_rows_needed', field: form.field, preserved_groups: form.preserved_groups,
      added_boundaries: form.added_boundaries, next_call: { tool: call.tool_name, args: { steps: [form.step] } },
      note: 'Run this exact data-only call. It leaves already ordered groups in place, orders the other rows for this field, and includes any confirmed missing source boundaries. Review the decisions and source coverage before filling.',
    };
  }
  const mismatch = object(result.browser_attention) ? result.browser_attention.json_row_mismatch : undefined;
  if (call.status === 'ok' && result.recipe_id === 'act-on-web-page' && result.success === false && isBrowserJsonRowMismatch(mismatch)) {
    const retained = browserJsonRetainedGroupsStep(mismatch);
    if (retained && validExample(retained)) return {
      state: 'prepared_json_fragments_available', field: { page: mismatch.page, ref: mismatch.ref },
      next_call: { tool: call.tool_name, args: { steps: [retained] } },
      note: 'The failed fill selected only one required array. This checked data-only call assembles the supplied groups in the current field’s column order. Review the draft before filling.',
    };
    const next = reuseProjectedJson(call, result, mismatch);
    if (next) return { state: 'prepared_json_shape_mismatch', ...mismatch, next_call: next,
      note: 'The last serializer selected the starting dataset. Run this data-only call to serialize the assembled object. Check every array and its values before filling.' };
    const combine = browserJsonNestedGroupsStep(mismatch);
    if (combine && validExample(combine)) return {
      state: 'prepared_json_shape_mismatch', ...mismatch, next_call: { tool: call.tool_name, args: { steps: [combine] } },
      note: 'This data-only call combines the listed blocks into complete row arrays. Prepare any remaining groups using the reported columns and verify all groups before filling.',
    };
    return {
      state: mismatch.coverage ? 'prepared_json_coverage_mismatch' : 'prepared_json_shape_mismatch', ...mismatch,
      note: mismatch.coverage
        ? 'The fill stopped. Account for the reported scoped candidates and observed source rows in the revised draft.'
        : mismatch.named_groups
        ? 'The fill stopped. Assemble the exact required arrays from retained data. Use an empty array only when the calculation yields no rows. Use the observed column order for each group.'
        : mismatch.groups.some(group => group.missing_concat_inputs)
        ? 'The report contains concat objects with missing inputs. Use separate array.concat operations with array and other bound to the intended rows. Pass the resulting arrays to json_stringify in the observed column order.'
        : 'The batch stopped before this fill. Verify source coverage, then use retained data to assemble each named array in the observed column order before entering the new draft.',
    };
  }
  const document = object(result.browser_attention) ? result.browser_attention.document_recovery : undefined;
  if (call.status === 'ok' && result.recipe_id === 'act-on-web-page' && result.success === true
    && object(document) && document.kind === 'retired_fill_reopened' && handle(document.page) && typeof document.note === 'string') {
    const fill = document.fill_call;
    let fill_call;
    if (object(fill) && fill.tool === call.tool_name && object(fill.args) && fill.args.page === document.page) {
      const parsed = parseBrowserActSteps(fill.args.steps, { page: fill.args.page });
      const step = parsed.ok && parsed.steps.length === 1 ? parsed.steps[0] : undefined;
      if (step?.do === 'type' && step.ref && dataRef(step.value_from)) {
        fill_call = { tool: call.tool_name, args: { page: fill.args.page, steps: [step] } };
      }
    }
    return { state: 'retired_fill_reopened', page: document.page, failed_step: document.failed_step, note: document.note,
      ...(fill_call ? { fill_call } : {}) };
  }
  if (call.status === 'ok' && result.recipe_id === 'act-on-web-page' && result.success === false
    && object(document) && (document.kind === 'linked_destination' || document.kind === 'retired_fill') && typeof document.note === 'string'
    && object(document.next_call) && document.next_call.tool === call.tool_name && object(document.next_call.args)) {
    const parsed = parseBrowserActSteps(document.next_call.args.steps);
    const bridgeId = document.next_call.args.bridge_id;
    const retired = document.kind === 'retired_fill';
    const steps = parsed.ok && (parsed.steps.length === 1 || !retired && isLinkedTableReadContinuation(parsed.steps)) ? parsed.steps : undefined;
    const read = steps?.[0];
    const failedStep = document.failed_step ?? (retired ? undefined : 1);
    if ((read?.do === 'read' || !retired && read?.do === 'table' && read.choices === undefined) && read.url && read.ref === undefined
      && (!retired && bridgeId === undefined || typeof bridgeId === 'string' && bridgeId.length > 0 && bridgeId.length <= 256)
      && typeof failedStep === 'number' && Number.isSafeInteger(failedStep) && failedStep >= 1 && failedStep <= 20) return {
      state: retired ? 'retired_fill_read_available' : 'linked_read_available', failed_step: failedStep,
      next_call: { tool: call.tool_name, args: { steps, ...(bridgeId ? { bridge_id: bridgeId } : {}) } }, note: document.note,
    };
  }
  if (call.status === 'ok' && result.recipe_id === 'act-on-web-page' && result.success === false
    && Array.isArray(result.errors) && result.errors.length === 1) {
    const [error] = result.errors;
    if (object(error) && object(error.source) && error.source.ingredient_slug === 'dom-act') {
      const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } });
      const linked = failure?.details.linked_read_recovery;
      if (linked && object(call.args)) {
        const plan = parseBrowserActSteps(call.args.steps, { page: call.args.page });
        const stopped = plan.ok ? plan.steps[linked.failed_step - 1] : undefined;
        if (stopped?.do === 'read' && stopped.url_field === linked.requested_field && stopped.urls_from
          && (dataRef(stopped.urls_from) ? stopped.urls_from === linked.source : failure?.details.batch_progress !== undefined)) {
          const { url_field: _field, ...read } = stopped;
          const step = { ...read, urls_from: linked.source };
          const bridge = call.args.bridge_id;
          const { table_navigation: _navigation, ...retry } = linked;
          if (validExample(step)) return {
            state: 'retained_row_links_available', ...retry,
            next_call: { tool: call.tool_name, args: { steps: [step],
              ...(typeof bridge === 'string' && bridge.length > 0 && bridge.length <= 256 ? { bridge_id: bridge } : {}) } },
            note: 'The requested URL field is absent. This read uses the proved links for the same retained rows. Previously completed steps stay in place.',
          };
        }
      }
      const data = failure?.details.data_failure;
      if (data?.rate_selection && data.repair_step && validExample(data.repair_step)) return {
        state: 'currency_rate_selection_available', ...data.rate_selection,
        next_call: { tool: call.tool_name, args: { steps: [data.repair_step] } },
        note: 'This checked conversion uses the rate rows selected from the same table in the batch. The result already contains the rounded minor units.',
      };
      const currency = data?.repair_step?.pipeline?.[0];
      if (data?.transform === 'currency_convert' && data.stage === 'execution'
        && data.repair_step?.pipeline?.length === 1 && currency?.transform === 'currency_convert'
        && validExample(data.repair_step)) return {
        state: 'currency_conversion_available',
        next_call: { tool: call.tool_name, args: { steps: [data.repair_step] } },
        output_field: currency.output_field, currency: currency.target_currency, minor_digits: currency.minor_digits,
        note: 'Run this checked data-only conversion using the retained rates selected by the same filter. '
          + 'Its output_field already contains rounded integer minor units. Copy that field directly when reporting minor units.',
      };
      const normalize = checkedNumberFormat(data);
      if (normalize) {
        return { state: 'numeric_inputs_available' as const, next_call: { tool: call.tool_name, args: { steps: [normalize] } },
          note: 'The checked data-only call converts each amount in its displayed format. Use the returned numbers with the observed units and any required conversion rates before calculating or filling.' };
      }
      const joinPrefix = checkedDataRecovery(call.tool_name, joinPrefixOption(data), failure?.details.batch_progress?.failed_step);
      if (joinPrefix) return joinPrefix;
      const append = data?.repeated_concat;
      if (append && failure && object(call.args) && error.code === 'DOM_CHECK_FAILED') {
        const all = tableAppendPlan(call.args, failure.details, 'include_first');
        if (all) return {
          state: 'implicit_append_source_repeated', operand: append.operand, row_count: all.row_count,
          failed_step: failure.details.batch_progress!.failed_step,
          next_call: { tool: call.tool_name, args: { steps: [all.step] } },
          note: 'The listed operands alone omit the first table capture and contain ' + append.row_count + ' rows. '
            + 'For all ' + all.row_count + ' captured rows, use next_call with its explicit source. '
            + 'For a subset choose the intended source and operands explicitly. Apply any remaining transforms after the append. Do not repeat navigation.',
        };
      }
      if (append) return {
        state: 'implicit_append_source_repeated', operand: append.operand, row_count: append.row_count,
        failed_step: failure?.details.batch_progress?.failed_step ?? 1,
        next_call: { tool: call.tool_name, args: { steps: [append.step] } },
        note: (append.covered_by
          ? 'The latest rows are a selection from one of the listed append inputs. This checked data-only call starts with the listed inputs in order and keeps the filters. '
          : append.step.pipeline?.at(-1)?.transform === 'table.rows'
            ? 'The append used the last selection twice. This checked data-only call combines the two distinct selections and preserves the requested column order. '
            : 'The implicit source would repeat a listed input. Copy next_call including source to append each dataset once in order, keeping equal rows. Leave completed actions alone. ')
          + 'Review the returned rows before resuming the unfinished work.',
      };
      const missing = data?.concat_input_missing;
      if (missing) return {
        state: 'append_input_needs_fields', ...missing,
        failed_step: failure?.details.batch_progress?.failed_step ?? 1,
        note: 'The latest rows already appear in append operand ' + missing.repeated_operand + '. '
          + 'Complete the earlier retained result from observed data and select the completed result as the source. '
          + (missing.append_sources ? 'Use the append_sources data_refs as the operands in order. Batch aliases expire after the call.'
            : 'Append the other distinct inputs using their retained data_refs.'),
      };
      const concat = computedConcatOption(data);
      if (concat) return {
        state: 'computed_concat_available', ...concat.inputs, failed_step: failure?.details.batch_progress?.failed_step ?? 1,
        next_call: { tool: call.tool_name, args: { steps: concat.enrichment_inputs ? [concat.enrichment_inputs.step, concat.step] : [concat.step] } },
        note: concat.note,
      };
      if (data?.checked_report_append && data.repair_step && validExample(data.repair_step)) return {
        state: 'report_append_inputs_available', groups: data.checked_report_append,
        failed_step: failure?.details.batch_progress?.failed_step ?? 1,
        next_call: { tool: call.tool_name, args: { steps: [data.repair_step] } },
        note: 'This checked data-only call assembles the named groups from their completed inputs in order. '
          + 'Review the prepared draft, then use its data_ref as value_from in a fresh fill.',
      };
      const filtered = filteredEnrichmentOption(data);
      if (filtered) return {
        state: 'filtered_enrichment_needed', ...filtered.proof, failed_step: failure?.details.batch_progress?.failed_step ?? 1,
        next_call: { tool: call.tool_name, args: { steps: [filtered.step] } }, note: filtered.note,
      };
      if (data?.enrichment_mapping && data.repair_step && validExample(data.repair_step)) return {
        state: 'enrichment_mapping_available', failed_step: failure?.details.batch_progress?.failed_step ?? 1,
        operation: data.operation, next_call: { tool: call.tool_name, args: { steps: [data.repair_step] } },
        note: (data.enrichment_mapping === 'fields_and_operands'
          ? 'This retry keeps the selected source on array and copies from the matching with row. '
          : 'This retry uses the same input rows and keys. ')
          + 'Each fields key is the new output name and its value is the observed right column. '
          + 'Run the checked data-only call or use the same mapping in the remaining plan.',
      };
      const enrichment = convertedEnrichmentOption(data);
      if (enrichment) return {
        state: 'enrichment_input_missing', field: enrichment.field, failed_step: failure?.details.batch_progress?.failed_step ?? 1,
        next_call: { tool: call.tool_name, args: { steps: [enrichment.step] } }, note: enrichment.note,
      };
      const source = data?.source_repair;
      if (source?.producer_step !== undefined) return checkedDataRecovery(call.tool_name,
        { kind: 'repair_batch_projection', step: source.step, producer_step: source.producer_step }, failure?.details.batch_progress?.failed_step);
      const member = data?.array_member;
      if (member) {
        const { step, ...receipt } = member;
        return { state: 'array_member_available', ...receipt, operation: data.operation,
          failed_step: failure?.details.batch_progress?.failed_step ?? 1,
          next_call: { tool: call.tool_name, args: { steps: [step] } },
          note: 'Run this checked data-only call to read the named array. Use its returned data_ref for the indicated parameter, and resume the unfinished work.' };
      }
      const input = data?.projection_input;
      if (input) {
        const { array, retained_array, ...observed } = input;
        const binding = retained_array ?? array;
        const retry = data.repair_step && validExample(data.repair_step)
          ? { tool: call.tool_name, args: { steps: [data.repair_step] } } : undefined;
        return { state: 'projection_input_missing', operation: data.operation, source_ref: data.source_ref,
          failed_step: failure?.details.batch_progress?.failed_step ?? 1, ...observed,
          ...(binding === undefined ? {} : { array: binding }),
          ...(retry ? { next_call: retry } : {}),
          note: retry ? 'Run the checked data-only step on the earlier rows that supply the condition fields. Review the result before acting.'
            : retained_array
            ? 'Set array on this map to the exact retained capture. It yields the same projected rows and can be used in a rewritten data step.'
            : array !== undefined
              ? 'Set array on this map within the original pipeline. Keep the operation that defines the named input.'
              : 'Earlier inputs supply these fields with different projected rows. Select the intended input explicitly before retrying.' };
      }
      if (data?.map_input && !data.source_repair && !data.join_input) {
        const { row_index, path, missing_from_all_rows, group_key, preview_step, append_step } = data.map_input;
        if (append_step && validExample(append_step)) return {
          state: 'append_projection_available', operation: data.operation, source_ref: data.source_ref,
          failed_step: failure?.details.batch_progress?.failed_step ?? 1, row_index, path,
          next_call: { tool: call.tool_name, args: { steps: [append_step] } },
          note: 'The implicit starting rows lack a field required by the map. This checked data-only call projects all the explicitly appended rows in order. Use its returned data_ref to continue.',
        };
        const retry = group_key && data.repair_step && validExample(data.repair_step) ? data.repair_step : undefined;
        return { state: 'map_input_missing', operation: data.operation, source_ref: data.source_ref,
          failed_step: failure?.details.batch_progress?.failed_step ?? 1, row_index, path,
          ...(missing_from_all_rows ? { missing_from_all_rows } : {}), ...(group_key ? { group_key } : {}),
          ...(retry || preview_step ? { next_call: { tool: call.tool_name, args: { steps: [retry ?? preview_step] } } } : {}),
          note: retry
            ? 'The grouping emits its key under the observed group_key. This checked data-only call uses that key in the same-named output. Review the returned rows before continuing.'
            : group_key
            ? 'This path is absent from every input row. Use the observed group_key if the projection needs the grouping key.'
            : missing_from_all_rows
            ? 'This path is absent from every input row. Use an observed field or compute the field on these rows before mapping it.'
            : preview_step
            ? 'This input row lacks the field. The checked data step maps only the appended capture. Select the intended array or handle the missing field before retrying.'
            : 'This input row lacks the field. Other rows supply it. Select the intended array or handle the missing field before retrying.',
        };
      }
      const rows = failure?.details.json_rows_recovery;
      if (rows) {
        // Reconstruct from the failure receipt even if routine guidance was clipped.
        const option = orderedRowsOption(rows);
        const failedStep = failure.details.batch_progress?.failed_step;
        if (option.kind === 'fill_ordered_json_rows' && validExample(option.step)) return {
          state: 'ordered_rows_ready', field: option.field, value_from: option.ordered_data_ref,
          ...(Number.isSafeInteger(failedStep) ? { failed_step: failedStep } : {}),
          ...(rows.comparison_issues ? { comparison_issues: rows.comparison_issues } : {}),
          next_call: { tool: call.tool_name, args: { steps: [option.step] } },
          preview_call: { tool: call.tool_name, args: { steps: [option.preview_step] } },
          note: rows.comparison_issues
            ? 'Review the comparison issues and the preview before filling. In enrich_by, array supplies the left rows and with supplies the right rows. Use values or distinct when the request needs the members selected by first or last. The alternate draft preserves the computed cells.'
            : option.when,
        };
        const recovery = checkedDataRecovery(call.tool_name, option, failedStep);
        if (recovery) return recovery;
      }
    }
  }
  if (!object(result.browser_guidance) || !Array.isArray(result.browser_guidance.options)) return undefined;
  const { preflight, options } = result.browser_guidance;
  if (call.status === 'ok' && result.recipe_id === 'act-on-web-page' && result.success === true) {
    const review = options.find(option => object(option) && option.kind === 'review_json_row_shape');
    if (object(review) && object(review.field) && handle(review.field.page)
      && typeof review.field.ref === 'string' && /^e[1-9]\d{0,8}$/.test(review.field.ref)
      && (isBrowserJsonRowIssues(review.groups) || isBrowserJsonNamedGroupMismatch(review.named_groups))) {
      const source = dataRef(review.source) ? review.source : undefined;
      return {
        state: source ? 'prepared_json_shape_mismatch' : 'literal_json_shape_mismatch',
        stage: source ? 'before_fill' : 'after_fill',
        page: review.field.page, ref: review.field.ref, groups: review.groups,
        ...(isBrowserJsonNamedGroupMismatch(review.named_groups) ? { named_groups: review.named_groups } : {}), ...(source ? { source } : {}),
        note: isBrowserJsonNamedGroupMismatch(review.named_groups)
          ? 'Assemble the exact required arrays from retained data before filling. Include each required group in the observed column order.'
          : source
          ? 'For this field, build each array in the observed column order. Run transforms as pipeline operations and pass their results to json_stringify.'
          : 'Check the page result. Rebuild the affected rows in the observed column order before submitting again.',
      };
    }
    const retry = options.find(option => object(option) && option.kind === 'retry_prepared_json');
    if (object(retry) && object(retry.step)) {
      const { page, ref, selector, value_from } = retry.step;
      const entry = { do: 'type', ...(ref !== undefined ? { ref } : { selector }), value_from };
      if (handle(page) && dataRef(value_from) && parseBrowserActSteps([entry], { page }).ok) return {
        state: 'prepared_json_available',
        next_call: { tool: call.tool_name, args: { page, steps: [entry] } },
        note: 'The entered text differs from this retained draft by one JSON syntax character. Enter the exact prepared text in the observed field and verify the application result.',
      };
    }
  }
  if (call.status === 'error' && call.reason === 'invalid_args'
    && object(preflight) && preflight.dispatched === false) {
    const capture = options.find(option => object(option) && option.kind === 'capture_before_data');
    if (!object(capture) || !object(capture.args)) return undefined;
    const parsed = parseBrowserActSteps(capture.args.steps, { page: capture.args.page });
    if (!parsed.ok || !parsed.steps.every(step => ['table', 'collect', 'read'].includes(step.do))) return undefined;
    return {
      state: 'capture_required',
      next_call: { tool: call.tool_name, args: capture.args },
      note: 'The mixed batch stopped before dispatch. Capture these sources first and use their returned data_refs for the computation.',
    };
  }
  if (call.status !== 'ok' || result.recipe_id !== 'act-on-web-page' || result.success !== false) return undefined;
  const observed = options.find(option => object(option) && option.kind === 'capture_observed_table');
  if (object(observed)) {
    const parsed = parseBrowserActSteps(observed.steps);
    if (parsed.ok && parsed.steps.length === 2) {
      const [table, projection] = parsed.steps;
      if (table?.do === 'table' && handle(table.page) && table.url === undefined && table.ref === undefined
        && table.selector === undefined && table.choices === undefined
        && projection?.do === 'data' && isBrowserDataLatest(projection.source)) {
        const attention = result.browser_attention;
        return {
          state: 'observed_table_available',
          ...(object(attention) && Number.isSafeInteger(attention.failed_step) ? { failed_step: attention.failed_step } : {}),
          next_call: { tool: call.tool_name, args: { steps: [table, { ...projection, source: BROWSER_DATA_LATEST_REF }] } },
          note: 'Capture the table from the observed source and rerun the failed projection on its rows. Use the retained results from earlier completed steps for the rest of the task.',
        };
      }
    }
  }
  const option = options.find(option => object(option)
    && ['prepare_ordered_json_rows', 'repair_data_source', 'read_join_rows', 'repair_join_source', 'prepare_data_object'].includes(String(option.kind)));
  const attention = result.browser_attention;
  return checkedDataRecovery(call.tool_name, option, object(attention) ? attention.failed_step : undefined);
}

const browserReadTable = (read: Record<string, unknown>) => object(read.table) ? read.table
  : object(read.table_data) ? read.table_data : read;

// A table returns rows, not a computed `value`. Describe their availability
// without copying cells or claiming that several page captures are one set.
const returnedTables = (views: Array<{ read: Record<string, unknown> }>) => {
  return views.flatMap(({ read }) => {
    const table = browserReadTable(read);
    if (!dataRef(table.data_ref) || !Array.isArray(table.rows)
      || !Array.isArray(table.data_columns) || typeof table.data_source_complete !== 'boolean'
      || table.value_omitted === true) return [];
    const columns = table.data_columns.every(column => object(column) && typeof column.field === 'string'
      && column.field.length > 0 && column.field.length <= 160)
      ? table.data_columns.map(column => (column as { field: string }).field) : [];
    return [{ data_ref: table.data_ref, rows: table.rows.length, complete: table.data_source_complete,
      ...(Number.isSafeInteger(read.step) ? { step: read.step } : {}),
      ...(typeof table.busy_wait_ms === 'number' && Number.isSafeInteger(table.busy_wait_ms)
        && table.busy_wait_ms >= 0 ? { busy_wait_ms: table.busy_wait_ms } : {}), columns, linked_read: capturedTableLinkRead(table) }];
  });
};

type ComparableTable = { ref: string; columns: string[]; rows: unknown[][] };

/** Only a complete table with one exact link label per row can offer a bound action. */
const linkedRankSteps = (table: Record<string, unknown>, source: string, page: string, numeric: unknown) => {
  const { rows, data_columns: columns, cell_links: links } = table;
  if (table.page !== page || table.truncated !== false || table.loading === true
    || !Array.isArray(rows) || !Array.isArray(columns) || !rows.every(row => Array.isArray(row) && row.length === columns.length)
    || !isBridgeTableCellLinks(links, rows.length, columns.length) || links.length !== rows.length) return;
  const column = links[0]!.column;
  if (!links.every(link => link.column === column && link.label === rows[link.row - 1][column - 1])
    || new Set(links.map(link => link.label.trim().replace(/\s+/gu, ' '))).size !== rows.length) return;
  const action = columns[column - 1];
  if (!object(action) || typeof action.field !== 'string' || !object(numeric) || numeric.source !== source
    || !Array.isArray(numeric.pipeline)) return;
  const conversion = numeric.pipeline[0];
  if (!object(conversion) || conversion.transform !== 'map' || conversion.apply !== 'to_number'
    || typeof conversion.field !== 'string' || !isBrowserNumberFormat(conversion.format)) return;
  return [{ do: 'data', source, as: 'winner', pipeline: [
    { transform: 'min_by', field: conversion.field, value_type: 'number', format: conversion.format },
  ] }, { do: 'click', page, role: 'link', value_from: '$winner', value_path: [action.field] }];
};

/** A copied join uses a shared column only when both complete captures
 * establish one unique correspondence. Keep cell values out of guidance. */
const matchingTableKey = (tables: ComparableTable[]) => {
  const [left, right] = tables;
  if (tables.length !== 2 || !left || !right || left.ref === right.ref
    || left.rows.length < 2 || left.rows.length > 64 || left.rows.length !== right.rows.length
    || left.columns.length === right.columns.length && left.columns.every(column => right.columns.includes(column))) return;
  const keys = left.columns.filter(column => {
    const at = right.columns.indexOf(column);
    if (at < 0) return false;
    const index = left.columns.indexOf(column);
    const identifiers = left.rows.map(row => row[index]);
    if (identifiers.some(item => typeof item !== 'string' || !item.trim() || item.length > 256)) return false;
    const first = new Set(identifiers), second = new Set(right.rows.map(row => row[at]));
    return first.size === left.rows.length && second.size === right.rows.length && [...first].every(value => second.has(value));
  });
  if (keys.length !== 1) return;
  return { left, right, key: keys[0]! };
};

/** Offers existing browser capabilities at the observation that justifies them.
 * Examples do not copy cell values or use another recipe's output.
 * Examples are not executed, corrected automatically or granted new authority. */
export const browserAgentGuidance = (result: Record<string, unknown>): Record<string, unknown> | undefined => {
  const options: Record<string, unknown>[] = [];
  const guide: Record<string, unknown> = { tool: 'recued-core/act-on-web-page', options,
    note: 'When all requested actions and verification are complete and returned facts have sufficient coverage, format the final answer yourself. More calls are for unfinished actions, missing evidence or needed computation. Data-only examples use exact snapshots; latest means the latest capture/result in this call, including scalar counts. Check coverage; pages do not merge. Existing permissions apply.' };
  const add = (kind: string, when: string, example: unknown, facts: Record<string, unknown> = {}) => {
    if (options.length >= 3 || options.some(option => option.kind === kind) || !validExample(example)) return;
    const option = { kind, when, ...(Array.isArray(example) ? { steps: example } : { step: example }), ...facts };
    options.push(option);
    if (JSON.stringify(guide).length > 1_800) options.pop();
  };
  const offerTableOperations = (tables: ComparableTable[]) => {
    const pair = matchingTableKey(tables);
    if (!pair) return;
    const { left, right, key } = pair;
    guide.note = 'Use the captured table references in a data-only call. Use the returned data for the requested report or browser action.';
    const shared = left.columns.filter(column => column !== key && right.columns.includes(column));
    if (shared.length && shared.length <= 6) {
      const leftKey = left.columns.indexOf(key), rightKey = right.columns.indexOf(key);
      const rightRows = new Map(right.rows.map(row => [row[rightKey], row]));
      const changed = shared.filter(column => {
        const from = left.columns.indexOf(column), to = right.columns.indexOf(column);
        return left.rows.some(row => row[from] !== rightRows.get(row[leftKey])?.[to]);
      });
      if (changed.length) {
        const columns = [key, ...changed];
        add('compare_tables', 'For conflicts on this key, use the changed rows with before_ and after_ values.',
          { do: 'data', source: right.ref, pipeline: [
            { transform: 'table.project', columns, id: 'second_table' },
            { transform: 'map', array: { data_ref: left.ref },
              expression: Object.fromEntries(columns.map(column => [column, '{{item[' + JSON.stringify(column) + ']}}'])) },
            { transform: 'table.diff', keys: [key], compare_columns: changed, other: '$second_table' },
          ] });
      }
    }
    add('join_tables', 'If this is the requested key, join in first-table order. Columns from the second table have the second_ prefix.',
      { do: 'data', source: left.ref, pipeline: [{ transform: 'table.join', other: { data_ref: right.ref },
        left_keys: [key], right_keys: [key], join_type: 'left', right_prefix: 'second_', duplicates: 'error' }] });
  };
  const reuse = (value: Record<string, unknown>) => {
    if (value.kind !== 'array' || !dataRef(value.data_ref) || typeof value.source_complete !== 'boolean') return;
    const fields = Array.isArray(value.fields) ? value.fields.filter(object).flatMap(field => typeof field.field === 'string' ? [field.field] : []) : [];
    add('reuse_data', 'Use already captured rows after a failure or omitted output; adjust this bounded preview for the requested filter/calculation.',
      { do: 'data', source: value.data_ref, pipeline: [{ transform: 'slice', start: 0, end: 20 }] },
      { source_complete: value.source_complete, ...(Number.isSafeInteger(value.row_count) ? { captured_rows: value.row_count } : {}),
        ...(fields.length ? { fields: fields.slice(0, 6) } : {}) });
  };
  if (result.recipe_id === 'act-on-web-page' && result.success === false && Array.isArray(result.errors)) {
    for (const error of result.errors) {
      if (!object(error) || !object(error.source) || error.source.ingredient_slug !== 'dom-act') continue;
      const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } });
      if (!failure) continue;
      const rows = failure.details.json_rows_recovery;
      if (rows) {
        guide.note = 'Review the corrected rows and source coverage before using the returned value in the observed field.';
        const { kind, when, step, ...facts } = orderedRowsOption(rows);
        add(kind, when, step, facts);
      }
      const prepared = failure.details.prepared_text_recovery;
      if (prepared) add('extract_prepared_text',
        'Filling stopped before typing. This data-only step returns the retained text directly. Check its content against the request and the field instructions before using the resulting data_ref.',
        { do: 'data', source: prepared.source, pipeline: [{ transform: 'project', expression: prepared.expression }] },
        { failed_step: prepared.failed_step });
      const diagnostic = failure.details.data_failure;
      const completed = failure.details.completed_data ?? [];
      const repair = diagnostic?.source_repair;
      const prefix = joinPrefixOption(diagnostic);
      if (prefix) add(prefix.kind, prefix.when, prefix.step);
      const concat = computedConcatOption(diagnostic);
      if (concat) add('append_computed_rows', 'Append the completed calculations and preserve their original values.',
        concat.step, concat.inputs);
      if (concat?.enrichment_inputs) add('read_enrichment_inputs',
        'Return the filtered source rows used by the completed enrichments.', concat.enrichment_inputs.step,
        { row_count: concat.enrichment_inputs.row_count });
      const append = diagnostic?.map_input?.append_step;
      if (append) add('project_appended_rows',
        'Project every explicitly appended input in order using the checked data-only step.',
        append);
      const filtered = filteredEnrichmentOption(diagnostic);
      if (filtered) add('filter_enrichment_input', filtered.note, filtered.step, filtered.proof);
      const enrichment = convertedEnrichmentOption(diagnostic);
      if (enrichment) add('repair_enrichment_input', enrichment.note, enrichment.step, { field: enrichment.field });
      const join = diagnostic?.join_input;
      const joinRepair = join?.renamed_fields && diagnostic?.repair_step;
      if (join?.same_snapshot) guide.join_input = { ...join,
        note: 'Both join operands used the same retained dataset. For a cross-source join, bind source and other to their exact data_refs. The left input sets row order.' };
      if (join?.source_step) {
        guide.note = 'Resume the failed branch with the checked left source. Review the rows before acting.';
        add('repair_join_source', 'The previous left input lacked a comparison field. The retry uses the earlier left table and the same right table.',
          join.source_step);
      } else if (joinRepair) {
        guide.note = 'The retry uses the recorded join inputs.';
        add('repair_join_columns', 'Use these observed join column names. The data-only step runs through the corrected projection.',
          joinRepair, { renamed_fields: join.renamed_fields });
      } else if (join?.rows_step) {
        add('read_join_rows', 'Read the join output with the recorded inputs. Use the returned data_ref and actual column names for the next projection.',
          join.rows_step);
      }
      if (repair?.producer_step !== undefined) add('repair_batch_projection',
        'Project the same fields from the completed output of the step that produced the original input.',
        repair.step, { producer_step: repair.producer_step, missing_fields: repair.missing_fields });
      else if (repair?.capture) add('capture_observed_table',
        'The source read showed a table with the required columns. Capture that table and run the projection on its rows.',
        [repair.capture, repair.step]);
      else if (repair) add('repair_data_source', repair.same_document
        ? 'This read captured different fields. The checked data-only step uses the complete table captured on the same document. Review its rows before continuing.'
        : 'The latest capture lacks fields used by this projection. Use the matching earlier table in this data-only step. Use exact retained data_refs for the other inputs.',
        repair.step, { ...(repair.same_document ? { same_document: true } : { capture_step: repair.capture_step }),
          missing_fields: repair.missing_fields });
      if (diagnostic) offerTableOperations(completed.flatMap(item => {
        if (item.from !== 'table' || !item.source_complete || !item.fields_complete || item.value_omitted
          || !Array.isArray(item.value) || !item.value.every(object)) return [];
        const columns = item.fields.map(field => field.field);
        return [{ ref: item.data_ref, columns, rows: item.value.map(row => columns.map(column => row[column])) }];
      }));
      const member = diagnostic?.array_member;
      if (member) add('read_array_member', 'Read the named array and use its returned data_ref for this parameter.',
        member.step, { parameter: member.parameter, field: member.field, row_count: member.row_count });
      if (diagnostic?.numeric) guide.numeric_failure = diagnostic.numeric;
      if (diagnostic?.source_issues) guide.source_issues = diagnostic.source_issues.slice(0, 1).map(({ read_step: _read, restart_url: _url, ...issue }) => issue);
      if (diagnostic?.repair_step && !joinRepair && !prefix && !enrichment && !filtered && !diagnostic.checked_report_append) {
        if (diagnostic.numeric) {
          guide.note = 'Recover the selected rows from the retained snapshot. Review numeric and source coverage before answering.';
        }
        const assemblesObject = diagnostic.transform === 'project'
          && diagnostic.repair_step.pipeline?.[diagnostic.operation - 1]?.transform === 'project';
        const when = diagnostic.rate_selection
          ? 'Run this checked conversion with the exact rate selection already authored for the same data source. Its output field is already in minor units.'
          : diagnostic.transform === 'currency_convert'
          ? 'Run this checked data-only conversion using the retained rates from the same selection. Its output field is already in minor units.'
          : diagnostic.projection_input
          ? 'Use the checked data-only step to evaluate the conditions on the earlier rows that have those fields.'
          : assemblesObject
          ? 'The fields name whole retained datasets. This step assembles them once as one object and preserves the remaining operations.'
          : !diagnostic.numeric
          ? 'The input is an array: project accepts one object; map reshapes each row. This checked suggestion preserves the original source and other operations. Review it; do not repeat the rejected plan.'
          : checkedNumberFormat(diagnostic)
            ? 'This checked data-only retry keeps the selected rows and converts each amount in its displayed format. Apply any required unit conversion separately.'
          : diagnostic.transform === 'map'
            ? 'This checked data-only retry keeps the row selection and marks unconverted values as null. A comparison over the full set requires every requested number.'
            : 'This checked data-only retry returns the rows from the successful numeric conversion. Review the numeric values and coverage before reporting a comparison.';
        add(diagnostic.projection_input ? 'repair_projection_input' : assemblesObject ? 'prepare_data_object' : 'data_repair',
          when, diagnostic.repair_step, { input_kind: diagnostic.input_kind });
      }
      const operand = diagnostic?.input_operand;
      if (operand && diagnostic) {
        const fields = diagnostic.input_fields.slice(0, 6).map(field => field.name);
        guide.input_operand = { ...operand, operation: diagnostic.operation, source_ref: diagnostic.source_ref, fields,
          fields_complete: diagnostic.fields_complete && diagnostic.input_fields.length === fields.length,
          note: operand.parameter === 'with'
            ? 'enrich_by reads fields from with. Use the observed right-hand fields or bind the intended right dataset. Reuse completed inputs in a data-only retry.'
            : 'enrich_by keeps rows from array. Choose its observed key or bind the intended left dataset. Reuse completed inputs in a data-only retry.' };
      }
      if (diagnostic && !operand && !member && !diagnostic.map_input && !diagnostic.projection_input && !repair && !joinRepair && !join?.source_step && !enrichment) add('data_schema', 'The data operation failed. Read its schema, then correct the reported parameter/expression using actual keys. Keep the original source and valid earlier operations.',
        diagnostic.schema_step, { source_ref: diagnostic.source_ref, operation: diagnostic.operation,
          input_kind: diagnostic.input_kind, input_fields: diagnostic.input_fields.slice(0, 6).map(field => field.name) });
      if (failure.details.data_schema_step) add('data_schema', 'This data plan was refused before any step ran. Read these schemas before rewriting it; use exact field/select keys or quoted item["Column Name"] paths.',
        failure.details.data_schema_step);
      if (completed.some(saved => saved.value_omitted === false)) guide.result_use = {
        completed_values_returned: true,
        note: 'Small whole values from completed earlier steps are in completed_data.value. Use them if sufficient; the batch still failed and each value retains its own source coverage. Never replay completed browser actions just to recover these values.'
          + (diagnostic?.numeric && completed.some(saved => saved.from === 'collection')
            ? diagnostic.repair_step
              ? ' Earlier collection rows precede the selected numeric rows in the checked retry.'
              : ' Completed collection rows precede the failed calculation. Apply the requested filters and distinct keys before counting or comparing those rows.'
            : '') };
      for (const saved of [...completed].reverse()) if (saved.value_omitted) reuse(saved as unknown as Record<string, unknown>);
    }
  }
  if (result.success === true && object(result.output) && Array.isArray(result.output.render)) {
    const sections = result.output.render.filter(object);
    const roots = sections.filter(item => item.type === 'json').map(item => item.data).filter(object);
    const views: Array<{ read: Record<string, unknown>; page: unknown; url?: unknown; lastOnDocument?: boolean }> = result.recipe_id === 'act-on-web-page' ? roots.flatMap(root => [
      ...(Array.isArray(root.tabs) ? root.tabs.filter(object).flatMap(tab => Array.isArray(tab.reads)
        ? tab.reads.filter(object).map(read => ({ read, page: tab.page, url: tab.url,
          lastOnDocument: root.page === tab.page && typeof read.step === 'number' && root.done === read.step })) : []) : []),
      ...(Array.isArray(root.data) ? root.data.filter(object).map(data => ({ read: { data }, page: undefined })) : []),
    ])
      : roots.map(read => ({ read, page: read.page }));
    const errorStatuses = [...new Set(views.flatMap(({ read }) => {
      const state = read.read_state;
      const status = isBrowserReadState(state) ? state.document_response_status : undefined;
      return status !== undefined && status >= 400 ? [status] : [];
    }))].slice(0, 4);
    if (errorStatuses.length) guide.document_response_coverage = { error_statuses: errorStatuses,
      note: 'Read completeness describes the returned snapshot. Use the response and its content to decide which required lookups returned a result. Refused or unperformed lookups remain unresolved. Derive overall completion from those individual outcomes.' };
    offerTableOperations(views.flatMap(({ read }) => {
      const table = browserReadTable(read);
      if (!object(table) || !dataRef(table.data_ref) || table.data_source_complete !== true || table.value_omitted === true
        || !Array.isArray(table.rows) || !table.rows.every(Array.isArray) || !Array.isArray(table.data_columns)
        || !table.data_columns.every(column => object(column) && typeof column.field === 'string')) return [];
      return [{ ref: table.data_ref, columns: table.data_columns.map(column => column.field), rows: table.rows }];
    }));
    const sitemapReads = views.flatMap(({ read }) => isBrowserSitemap(read.sitemap)
      ? [{ sitemap: read.sitemap, step: typeof read.step === 'number' ? read.step : 0 }] : [])
      .sort((left, right) => left.step - right.step).map(entry => entry.sitemap);
    if (sitemapReads.length) {
      const withoutSitemap = views.filter(({ read }) => read.sitemap === undefined
        && (typeof read.text === 'string' || typeof read.outline === 'string'));
      if (withoutSitemap.length) guide.sitemap_coverage = { sitemap_reads: sitemapReads.length,
        reads_without_sitemap: withoutSitemap.length,
        addresses_without_sitemap: [...new Set(withoutSitemap.map(({ read, url }) => read.url ?? url)
          .filter((url): url is string => typeof url === 'string' && url.length <= 150))].slice(0, 3),
        note: 'These reads did not yield sitemap membership. Traversal of the required sources remains incomplete until each required sitemap has verified membership. Empty sitemaps return an empty locations list.' };
    }
    for (const kind of new Set(sitemapReads.map(sitemap => sitemap.kind))) {
      const sources = sitemapReads.filter(sitemap => sitemap.kind === kind);
      const locations = [...new Set(sources.flatMap(sitemap => sitemap.locations))];
      const steps: Array<{ do: 'read'; url: string; form: 'text' }> = [];
      for (const url of locations.slice(0, 20)) {
        steps.push({ do: 'read', url, form: 'text' });
        if (JSON.stringify(steps).length > 1_050) {
          steps.pop();
          break;
        }
      }
      if (steps.length) add(kind === 'sitemapindex' ? 'read_sitemap_shards' : 'read_sitemap_locations',
        'When the request requires visiting these listed addresses, read each destination with its url. Use each sitemap result for source membership and each destination result for its own evidence.',
        steps, { observed_distinct_locations: locations.length, locations_in_example: steps.length,
          captured_locations_omitted: sources.some(sitemap => !sitemap.locations_complete) });
    }
    const linked = views.map(({ read }) => read.collection).reverse().find(collection => object(collection)
      && collection.complete === true && object(collection.linked_targets));
    if (object(linked) && object(linked.linked_targets)) {
      const { field, urls } = linked.linked_targets;
      if (typeof field === 'string' && Array.isArray(urls) && urls.length > 0 && urls.length <= 8
        && urls.every((url): url is string => typeof url === 'string' && url.length <= 256)) {
        const addressesOnRows = Array.isArray(linked.records) && linked.records.length > 0
          && linked.records.every(row => object(row) && typeof row.link_url === 'string' && urls.includes(row.link_url));
        add('read_collected_links',
          addressesOnRows
            ? 'Select from the returned records in their captured order. Copy each selected record.link_url to read.url in one batch. values contains the captured href and other fields.'
            : 'The listing read is complete. The URLs follow collection order. Select the rows that match the request and use their URL reads in one call. Use the original collection data_ref for independent filters.',
          urls.map(url => ({ do: 'read', url, form: 'text' })), { url_field: field });
      }
    }
    const textViews = views.filter(({ read }) => typeof read.url === 'string' && typeof read.text === 'string'
      && read.complete === true && object(read.read_state) && object(read.read_state.scope)
      && read.read_state.scope.kind === 'page_text');
    const textReads = new Set(textViews.map(({ read }) => read.url));
    const linkedTextRead = textReads.size > 1;
    if (linkedTextRead && textViews.length === textReads.size && textViews.length <= 4) {
      const ordered = textViews.flatMap(({ read, page }) => {
        const targets = read.extraction_targets;
        if (!handle(page) || read.page !== page || typeof read.step !== 'number' || !Number.isSafeInteger(read.step)
          || !isBrowserExtractionTargets(targets) || targets.scope !== 'page'
          || !targets.tables_complete || targets.tables.length !== 1) return [];
        const step = targets.tables[0]?.step;
        return step ? [{ step: { ...step, page }, order: read.step }] : [];
      }).sort((left, right) => left.order - right.order);
      const tables = ordered.map(entry => entry.step);
      if (tables.length === textViews.length && new Set(tables.map(table => table.page)).size === tables.length) {
        add('capture_tables', 'For a form or calculation that needs exact table rows, capture the requested tables together in listing order. Keep the observed input page for form edits.', tables);
      }
    }
    const latest = views.at(-1);
    if (latest) {
      const { read } = latest;
      const tableValue = browserReadTable(read);
      const value = object(read.comparison) ? read.comparison
        : tableValue !== read ? tableValue : object(read.collection) ? read.collection : object(read.data) ? read.data : read;
      const page = handle(value.page) ? value.page : handle(latest.page) ? latest.page : undefined;
      const calendar = object(read.data_hint) && object(read.data_hint.calendar_date) ? read.data_hint.calendar_date : undefined;
      const state = read.read_state;
      if (calendar && typeof calendar.value === 'string' && typeof calendar.index === 'number'
        && Number.isSafeInteger(calendar.index) && calendar.index >= 0 && read.data_source_complete === true
        && dataRef(read.data_ref) && isBrowserReadState(state) && state.source === 'bridge_read'
        && (state.document_response_status ?? 0) < 400 && state.loading === false) {
        add('relative_calendar_date',
          'If the request refers to this observed date, replace input with the requested relative phrase. A named weekday means its next occurrence after the observed day.',
          { do: 'data', source: read.data_ref, pipeline: [
            { id: 'when', transform: 'date_from_text', input: 'relative date phrase', reference_date: `$input.${calendar.index}.calendar_date`, time_zone: 'UTC' },
            { transform: 'date_format', date: '$when.at', format: 'YYYY-MM-DD', time_zone: 'UTC' },
          ] }, { observed_date: calendar.value, line: calendar.line });
      }
      const controls = read.control_evidence;
      const formControl = isBrowserControlEvidence(controls) ? controls.items.find(item => item.form_owned) : undefined;
      if (page && formControl) add('form_data',
        'For native form entries or visible named fields, read form_data once for the current form state.',
        { do: 'read', page, ref: formControl.ref, data_format: 'form_data' }, { example_label: formControl.label });
      if (read.data_format === 'form_data' && Array.isArray(read.entries) && typeof read.complete === 'boolean') {
        const fields = isBridgeFormControls(read.form_controls) ? read.form_controls : undefined;
        guide.result_use = { form_entries_returned: true, entry_count: read.entries.length, source_complete: read.complete,
          ...(fields ? { visible_controls_complete: fields.complete, visible_controls_count: fields.items.length } : {}),
          note: [read.complete ? 'Use these entries for this form state.' : 'The returned entries are the available preview for this form state. Preserve its incomplete flag.',
            fields ? 'Use the native names and disabled flags in form_controls.items for the inventory. Its coverage is separate from entry coverage.' : '',
            'If more form states were requested, continue with the next requested change and read that state.'].filter(Boolean).join(' ') };
      }
      if (Array.isArray(value.rows) && Array.isArray(value.data_columns)) {
        const tables = returnedTables(views), shown = tables.slice(0, 4);
        if (shown.length) guide.note = 'Data examples use the returned snapshots within existing permissions.';
        if (shown.length) guide.result_use = { table_rows_returned: true,
          table_snapshots: shown.map(({ columns: _columns, linked_read: _linked, ...facts }) => facts),
          ...(tables.length > shown.length ? { snapshots_omitted: tables.length - shown.length } : {}),
          note: [
            shown.some(table => (table.busy_wait_ms ?? 0) > 0)
              ? 'Bridge already waited for the declared table update.'
              : '',
            'Each table has its own capture coverage. Use the returned rows directly when they satisfy the request. Combine snapshots for a calculation or a remaining browser action.',
          ].filter(Boolean).join(' ') };
        const linked = tables.flatMap(table => table.complete && table.linked_read ? [table.linked_read] : []);
        if (linked.length >= 2 && linked.length === tables.length && linked.length <= 4
          && new Set(linked.map(step => step.urls_from)).size === linked.length
          && tables.reduce((rows, table) => rows + table.rows, 0) <= BROWSER_ACT_MAX_STEPS) {
          add('read_linked_rows', 'If the request needs facts from the linked detail pages, read the observed destinations in this batch. The table rows cover their current listings.', linked);
        }
        if (!tables.some(table => table.linked_read) && value !== read.table_data
          && tables.length >= 2 && tables.length <= 4 && tables[0]!.columns.length
          && new Set(tables.map(table => table.data_ref)).size === tables.length
          && tables.every(table => JSON.stringify(table.columns) === JSON.stringify(tables[0]!.columns))) {
          const columns = tables[0]!.columns;
          const positional = columns.length <= 12 && tables.every(table => table.complete);
          add('combine_tables', positional
            ? 'For a form expecting positional arrays, append the shown table.rows operation, then json_stringify. Put $rows and known derived literals in the required input object. Run data by itself. In a later call, type with the returned text data_ref as value_from.'
            : 'Concatenate these snapshots when a calculation needs them together. Append further operations as needed. IDs stay inside this pipeline.',
            { do: 'data', source: tables[0]!.data_ref,
              pipeline: tables.slice(1).map(table => ({ transform: 'table.concat', other: { data_ref: table.data_ref }, schema: 'strict' })) },
            positional ? { positional_rows: { transform: 'table.rows', columns, id: 'rows' } } : {});
        }
      }
      if (dataRef(value.data_ref) && Object.hasOwn(value, 'value') && value.value_omitted !== true && typeof value.source_complete === 'boolean') {
        const empty = Array.isArray(value.value) && value.value.length === 0;
        const scalar = value.value === null || ['number', 'boolean', 'string'].includes(typeof value.value);
        const scalarFields = object(value.value) && Object.keys(value.value).length > 0
          && Object.values(value.value).every(field => field === null || ['number', 'boolean', 'string'].includes(typeof field));
        const scalarOnly = scalar || scalarFields;
        const ranking = value.source_complete && object(value.value) && isBrowserDataRanking(value.ranking) ? value.ranking : undefined;
        const recovered = value.source_complete === false && object(value.collection_source_counts)
          && recoveredCollectionChain(value.sources, collectionSourceCounts(value.sources));
        const coverageNote = recovered ? ' The verified collection windows continued through the earlier stop and reached the end of the listing.'
          : value.source_complete ? '' : ' Incomplete source coverage still needs resolution.';
        guide.result_use = { value_returned: true, source_complete: value.source_complete,
          ...(recovered ? { linked_collection_complete: true } : {}),
          ...(ranking ? { result_kind: 'ranked_record', ranking }
            : empty ? { result_kind: 'empty_array', item_facts_returned: false }
            : scalarOnly ? { result_kind: scalar ? 'scalar' : 'scalar_fields', record_rows_returned: false } : {}),
          note: empty ? 'This query returned no items. It supplies no item title, value or last-item fact. It may answer an absence question only when the predicate and scope match that question. For a requested item fact, obtain supporting records before answering; do not substitute unrelated page content. source_complete describes the capture, not whether the predicate selected the intended records.'
            : ranking ? (ranking.tied
              ? 'value contains one of the records tied at the extreme of the ranked input. Resolve any requested tie rule using that input.'
              : 'value is the selected record at the computed extreme of the ranked input. When the rank matches the requested criteria and scope, take the answer from this record and ranking.score.')
            : scalarOnly ? 'Only the returned scalar value or named fields are available, with no accompanying records or unreturned fields. Answer directly when this value and earlier returned evidence satisfy the request. For missing names, titles or other record fields, query retained input_source in a data-only call, preserving the requested filter and projection. Do not infer those facts or replay collection with a page handle from before pagination. Source coverage still applies.'
            : 'The computed value is already returned. If all requested actions and verification are complete and it supplies the requested facts, produce the requested JSON/text directly, including field names and simple presentation edits. Do not run a formatting pipeline just to match the answer shape.' + coverageNote };
        // 2026-12-20 — a filter that matched nothing in a table capture cut short: the row may lie past the captured
        // rows, which a query of the same capture cannot reach (bench AR64: Qwen sent the same table and filter until
        // the turn was stopped). First, so it is the option read; `browser-data-pipeline.ts` names the filter's text.
        const pastCapture = empty && value.source_complete === false && object(value.capture_find)
          && handle(value.capture_find.page) && typeof value.capture_find.find === 'string' ? value.capture_find : undefined;
        if (pastCapture) add('find_past_capture',
          'The filter matched none of the rows this table capture holds, and the table has more. This read searches the whole page for the filter\'s text.',
          { do: 'read', page: pastCapture.page, form: 'outline', find: pastCapture.find });
        // 2026-12-21 — and the table's own next rows, when the Bridge said where they start (`table_row_windows`).
        const nextRows = empty && value.source_complete === false && object(value.capture_next) && value.capture_next.do === 'table'
          && handle(value.capture_next.page) && Number.isSafeInteger(value.capture_next.from) && Number(value.capture_next.from) > 0
          ? value.capture_next : undefined;
        if (nextRows) add('next_rows',
          'The filter matched none of the rows this table capture holds, and the table has more. This reads its next rows; run the same filter on them.',
          { do: 'table', page: nextRows.page, ...(typeof nextRows.ref === 'string' ? { ref: nextRows.ref } : {}),
            ...(typeof nextRows.selector === 'string' ? { selector: nextRows.selector } : {}), from: nextRows.from });
        if (object(value.input_source) && (empty || scalarOnly && (!ranking || ranking.tied)) && value.input_source.kind === 'array' && dataRef(value.input_source.data_ref)) add('inspect_query_source',
          'Only if record facts are missing: query this retained input with the requested filter/projection. This bounded preview is an example, not a replacement query or coverage proof. No browser action is replayed.',
          { do: 'data', source: value.input_source.data_ref, pipeline: [{ transform: 'slice', start: 0, end: 10 }] });
      }
      if (value.value_omitted === true && dataRef(value.data_ref) && object(value.scalar_preview) && typeof value.source_complete === 'boolean') {
        guide.result_use = { value_returned: false, scalar_fields_returned: Object.keys(value.scalar_preview), source_complete: value.source_complete,
          note: 'scalar_preview contains exact named values from the retained result. Use them when they supply the requested facts. Query additional fields by data_ref if needed.' };
      }
      if (value.value_omitted === true) reuse(value);
      if (object(read.comparison) && object(value.selection) && value.selection.verified === true) {
        guide.result_use = { ...(object(guide.result_use) ? guide.result_use : {}), selection_verified: true,
          note: 'The winner was selected and verified in this step. Use comparison.value for displayed records and comparison.selection.record for the winner. Include all requested fields from these records and the page evidence with the requested keys. When browser_json_delivery is offered, bind displayed strings instead of retyping them.' };
      } else if (object(read.comparison) && !value.value_omitted && dataRef(value.data_ref)) {
        add('query_comparison', 'If the requested calculation needs this comparison, query its exact retained snapshot. Values are in the supplied control order and each row is in the supplied column order.',
          { do: 'data', source: value.data_ref, pipeline: [{ transform: 'slice', start: 0, end: 12 }] });
      }
      const targets = read.extraction_targets;
      if (isBrowserExtractionTargets(targets)) {
        guide.observed = { tables: targets.tables.length, tables_complete: targets.tables_complete,
          ...(targets.collection ? { repeated_rows: targets.collection.rows_in_snapshot } : {}) };
        if (targets.collection?.linked_rows) guide.result_use = {
          ...(object(guide.result_use) ? guide.result_use : {}),
          current_linked_rows: targets.collection.linked_rows.length,
          note: 'Use linked_rows for facts already visible here. For a follow-up on one selected row, use its listing control. Batch read only the details needed, keeping the listing page for row actions.',
        };
        for (const file of targets.files ?? []) if (page) add('save_file', 'Download the requested observed link. Saving alone needs its filename/size receipt. When contents are requested, pass the saved file_ref to document.read; reuse an automatic read already returned. A click alone does not prove saving.',
          { ...file.step, page }, file.label ? { example_label: file.label } : {});
        const table = targets.tables.find(table => table.step);
        const collection = read.collection_hint;
        if (page && targets.collection && !targets.collection.linked_rows && object(collection) && object(collection.step)
          && collection.step.do === 'collect' && collection.step.items === targets.collection.items && collection.step.max_pages === 1) {
          const fields = collection.step.fields;
          const linkedRecords = object(fields) && Object.values(fields).some(field => object(field) && field.attribute === 'href');
          const tableLinks = table && targets.source_complete && object(fields) && object(fields.link_href) && fields.link_href.attribute === 'href'
            && targets.collection.items.endsWith(' > tbody > tr') && collection.step.next === undefined;
          if (tableLinks) add('collect_table_links',
            'When the request needs these row destinations, use the checked step to capture the row fields and href together. Copy each requested values.link_href to read.url in one batch within existing permissions.',
            { ...collection.step, page });
          else if (!table) add('collect', `Use these checked fields for repeated records. ${linkedRecords ? 'Keep captured link addresses for requested detail reads after navigation. ' : ''}Set max_pages to the requested scope (1–${BROWSER_COLLECT_MAX_PAGES}) and check coverage. Use visible rows for simple selection when the capture contains the requested fields. For exact text or array membership, where:{field,equals} filters during collection. Query retained data when rows are omitted or a calculation needs it.`,
            { ...collection.step, ...(object(collection.step.next) ? { max_pages: BROWSER_COLLECT_MAX_PAGES, max_items: BROWSER_COLLECT_MAX_ITEMS } : {}), page });
        }
        const captured = value === read.table_data && value.page === latest.page && value.url === latest.url
          && value.data_source_complete === true && value.value_omitted !== true && dataRef(value.data_ref)
          && Array.isArray(value.rows) && targets.source_complete && targets.tables_complete && targets.tables.length === 1;
        if (page && table?.step && !captured && !options.some(option => option.kind === 'capture_tables')) {
          const state = read.read_state;
          const tables = targets.tables.flatMap(({ step }) => step ? [{ ...step, page }] : []);
          const current = page === latest.page && (read.page === page || read.page === undefined && latest.lastOnDocument)
            && isBrowserReadState(state) && state.source === 'bridge_read'
            && state.scope.kind === 'page' && state.complete && state.settled === true && state.loading === false
            && (state.document_response_status ?? 0) < 400;
          if (current && targets.scope === 'page' && targets.source_complete && targets.tables_complete
            && tables.length > 1 && tables.length === targets.tables.length
            && new Set(tables.map(step => step.ref ?? step.selector ?? '')).size === tables.length) {
            add('capture_page_tables',
              'Use visible outline values when sufficient. For structured rows, capture the tables you need before leaving this page. Put these reads before the next requested click in the same Act.',
              tables);
          }
          if (!options.some(option => option.kind === 'capture_page_tables')) add('table',
            'For cells in an observed table/grid, capture its structured rows directly.', { ...table.step, page },
            table.columns ? { columns: table.columns, columns_complete: table.columns_complete } : {});
        }
        const choices = isBrowserControlEvidence(controls) && controls.complete ? controls.items.filter(item => item.native
          && !item.disabled && (item.kind === 'checkbox' && typeof item.checked === 'boolean'
            || item.kind === 'select' && item.options_complete && item.value_kind === 'option_value_or_label')) : [];
        if (page && table?.step && choices.length >= 1 && choices.length <= 3) {
          add('compare_table_choices', 'Keep only requested native controls in dependency order. To leave the best single result selected, add choose with the exact displayed column and order min or max.',
            { ...table.step, page, choices: choices.map(item => ({ ref: item.ref })) });
        }
      }
      const entries = object(read.entry_data) ? read.entry_data : read.data_format === 'entries' ? read : undefined;
      const captured = entries ?? value;
      const hint = captured.data_hint;
      const sourceComplete = typeof captured.data_source_complete === 'boolean' ? captured.data_source_complete : captured.source_complete;
      if (captured.data_scope === 'captured_element' && sourceComplete === true && dataRef(captured.data_ref)
        && (read.then_read_controlled === true || typeof read.then_read === 'string')) {
        guide.result_use = { retained_region: true,
          note: 'This data_ref contains the observed region’s text lines. Use data to apply any requested comparison conditions to the retained results before taking a dependent action.' };
      }
      if (!linkedTextRead && dataRef(captured.data_ref) && typeof sourceComplete === 'boolean' && object(hint)) {
        const facts = { source_complete: sourceComplete,
          ...(entries && Array.isArray(hint.sections) ? { sections: hint.sections.filter((section): section is string => typeof section === 'string' && section.length <= 100).slice(0, 4) } : {}) };
        if (entries && hint.representation === 'semantic_entries' && hint.row_count === 0) {
          guide.empty_entries = { data_ref: captured.data_ref, captured_rows: 0, source_complete: sourceComplete,
            scope: ['captured_element_entries', 'captured_entries'].includes(String(captured.data_scope)) ? captured.data_scope : 'unknown',
            note: 'No semantic list items or definition terms were extracted in this scope. This does not establish absence of prose, page content or other CSS matches. Use returned outline/text when sufficient; otherwise choose a prose read. Source completeness still applies.' };
          if (page) add('read_prose', 'If the requested facts are missing, read the current page as text. This optional page-wide read does not repeat actions or imply that its result will be complete.',
            { do: 'read', page, form: 'text' });
        } else {
          const ranking = !entries && sourceComplete && page ? linkedRankSteps(captured, captured.data_ref, page, hint.numeric_step) : undefined;
          if (ranking) add('rank_linked_row', 'For a requested numeric choice and row action, rank before clicking. Add every requested eligibility test inside the rank as conditions:[{field,operator,value}]. Use min_by or max_by as requested. Click reads the link label from the winning row. If tied rows need another rule, compute first and check ranking.tied before clicking.', ranking, facts);
          if (object(hint.select_step) && hint.select_step.source === captured.data_ref) add('select_columns',
            'Select these exact column names without rebuilding rows. select belongs on the data step, not in pipeline. Keys with spaces are exact names. This example previews up to 20 rows.', hint.select_step, facts);
          if (!ranking && object(hint.numeric_step) && hint.numeric_step.source === captured.data_ref) add('numeric_data',
            sourceComplete
              ? 'For a requested numeric minimum or maximum, run this step before reporting the winner. Scope the rows first and choose min_by or max_by.'
              : 'For a requested numeric minimum, this example normalizes the observed currency field and selects its minimum; adjust only as the request requires.',
            hint.numeric_step, facts);
          if (object(hint.step) && hint.step.source === captured.data_ref) add(entries ? 'entries' : 'data',
            entries ? 'For exact list/definition counts or last entries, query captured records; filter the requested section/kind before grouping. Source coverage bounds the answer.'
              : 'When both rows and a count are needed, return them together. Name the matching rows, then count and return both IDs. This example uses every captured row; add the requested filter first. A later latest source after count is a number.',
            entries && sourceComplete === false && page
              ? [{ do: 'read', page, data_format: 'entries' }, { ...hint.step, source: 'latest' }] : hint.step, facts);
        }
      }
    }
    const destinationTables = views.filter(({ read }) => Number.isSafeInteger(read.address_index)
      && object(read.table_data) && read.table_data.data_source_complete === true && dataRef(read.table_data.data_ref));
    if (destinationTables.length) guide.result_use = {
      ...(object(guide.result_use) && guide.result_use.table_rows_returned === true ? guide.result_use : {}),
      table_sources_returned: destinationTables.length,
      note: 'Keep each detail row with its page conditions. Combine the relevant captures for a comparison after checking coverage.',
    };
    else if (linkedTextRead) guide.result_use = {
      text_sources_returned: textReads.size,
      note: 'Match the complete text captures to the listing records in order. When only reporting is requested and the returned facts suffice, write the answer directly, including simple formatting or arithmetic. Continue any requested page actions.',
    };
    const lastResult = roots.at(-1);
    const action = lastResult?.post_action;
    if (result.recipe_id === 'act-on-web-page' && isBrowserPostActionState(action) && lastResult?.done === action.after_step
      && action.action_status === 'acknowledged' && action.view?.read_state.settled === true
      && action.view.read_state.loading === false
      && !sections.some(section => section.type === 'file_artifact' && Array.isArray(section.data) && section.data.length > 0)) {
      const { page, extraction_targets: targets } = action.view;
      const [file, other] = targets?.files ?? [];
      if (targets?.scope === 'page' && targets.source_complete && file && !other && !targets.files_truncated) {
        add('save_file', 'Use this download step to save the observed file in Recued. For an attachment, select its returned file_ref in output_files.',
          { ...file.step, page }, file.label ? { example_label: file.label } : {});
      }
    }
    const read = latest?.read, page = latest?.page;
    const state = read?.read_state, targets = read?.extraction_targets;
    if (handle(page) && read?.page === page && isBrowserReadState(state) && state.source === 'bridge_read'
      && state.loading !== true && (state.document_response_status ?? 0) < 400
      && isBrowserExtractionTargets(targets) && targets.file_addresses?.length) {
      add('save_files_by_address', 'Select the requested file addresses and run their steps in order. Attach the returned file_ref values.',
        targets.file_addresses.map(file => ({ do: 'download', page, address: file.address })),
        { labels: targets.file_addresses.map(file => file.label ?? null) });
    }
  }
  // Adding observed facts after an option must not bypass the shared budget.
  while (options.length && JSON.stringify(guide).length > 1_800) options.pop();
  return (options.length || guide.result_use || guide.empty_entries || guide.sitemap_coverage || guide.document_response_coverage || guide.join_input || guide.input_operand)
    && JSON.stringify(guide).length <= 1_800 ? guide : undefined;
};
