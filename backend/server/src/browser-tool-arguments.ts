import { BROWSER_DATA_REF, BROWSER_OBSERVED_NUMBER_FORMAT, BROWSER_TOOLKIT_RECIPE_SLUGS, browserActReadsOnly, browserActUploadRefs, browserDataAlias, browserDataOutputName, browserDisplayedNumberFields, browserLiteralFilter, isBrowserDataName, isBrowserEnrichmentInputsStep, isBrowserJsonRowGroups, isBrowserReadState, namespacedDataAlias, parseBrowserActSteps, parseBrowserDataStep, readBrowserFailure, type BrowserActStep, type BrowserDataOperation, type ToolEntry, type ChatDispatchResult, type ChatPriorToolCall, type BrowserDataStep, type BrowserDocumentBindingMismatch } from '@recued/contracts';
import { planBrowserBatchData, unreturnedBrowserFieldMessage } from './bridges/browser-data-batch.js';
import { missingBrowserPageHint } from './browser-native-pages.js';
import { browserDraft, draftReason } from './bridges/browser-draft.js';
import { numericStop, routeStop, rowsStop, searchStop } from './bridges/browser-search.js';
import { recordStop } from './bridges/browser-submission.js';
import { rangeStop } from './bridges/browser-top.js';
import { browserPageOwner } from './bridges/browser-routing.js';
import { validateBrowserDataStep, browserDataParameterRepair, browserDataParameterSchema, browserDataSyntaxRepair, describeBrowserData } from './bridges/browser-data-pipeline.js';
import { BROWSER_TABLE_COMBINATION } from './browser-table-inputs.js';
import { browserCurrentContext } from './browser-current-context.js';
import { browserDatedCurrencyDraft } from './browser-currency-report.js';
import { browserOrderedCurrencyDraft, type OrderedCurrencyScope } from './browser-ordered-currency-report.js';
import { checkedObservedCurrencyDraft, type CurrencyScope } from './browser-observed-currency-report.js';
import { browserProjectedReportDraft } from './browser-report-projection.js';
import { isBrowserJsonRowInput, isJsonTextArea } from './browser-json-rows.js';
import { projectBrowserObservationOrder } from './browser-read-context.js';
import { activeBrowserRecovery, browserEnrichedNumericPreparation, browserNumericConcatSources, checkedConcatForMissingSource, observedBrowserChoiceCapture,
  completedBrowserRowsColumn, observedBrowserDataInputField, observedBrowserDerivedColumn, observedBrowserNumericColumn, observedBrowserTableColumn, retainedBrowserRowsColumn } from './browser-agent-guidance.js';
import type { ChatMainTurnTool } from './chat-orchestrator.js';

export function directBrowserAction(tool: ToolEntry | null | undefined): boolean {
  if (tool?.tier !== 2 || !/^(recued-core|kitchen)\/act-on-web-page$/.test(tool.name)) return false;
  const schema = tool.arg_schema as { properties?: { steps?: { 'x-recued-browser-act-direct'?: unknown } } } | undefined;
  return schema?.properties?.steps?.['x-recued-browser-act-direct'] === true;
}

const browserInput = (tool: ToolEntry | null | undefined, args: unknown): Record<string, unknown> | undefined => {
  if (directBrowserAction(tool) && args !== null && typeof args === 'object' && !Array.isArray(args)) return args as Record<string, unknown>;
};

/** A selected table can be captured separately after a table-and-data
 * batch fails argument validation. Bind it to the original live document. */
export function browserTableCaptureAfterRefusal(tool: ToolEntry | null | undefined, args: unknown) {
  const input = browserInput(tool, args);
  if (!input) return;
  let steps = input.steps;
  if (typeof steps === 'string' && steps.length <= 20_000) {
    try { steps = JSON.parse(steps); } catch { return; }
  }
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > 20
    || !steps.slice(1).every(step => step && typeof step === 'object' && !Array.isArray(step) && step.do === 'data')) return;
  const parsed = parseBrowserActSteps([steps[0]], { page: input.page });
  const table = parsed.ok ? parsed.steps[0] : undefined;
  if (table?.do !== 'table' || table.choices !== undefined || table.url !== undefined) return;
  const page = table.page ?? input.page;
  if (input.page !== undefined && input.page !== '' && input.page !== page) return;
  if (typeof page !== 'string') return;
  try { if (!browserPageOwner(page)) return; } catch { return; }
  return { page, steps: [table], ...(input.bridge_id === undefined ? {} : { bridge_id: input.bridge_id }) };
}

/** Describe a single direct array-field join in declarative terms. The
 * rejected expression and any surrounding projection stay unexecuted. */
const browserMapJoinSuggestion = (op: unknown) => {
  if (!op || typeof op !== 'object' || Array.isArray(op)) return;
  const { transform, expression } = op as Record<string, unknown>;
  if (transform !== 'map' || !expression || typeof expression !== 'object' || Array.isArray(expression)) return;
  const joins = Object.entries(expression).flatMap(([output_field, value]) => {
    if (typeof value !== 'string' || !output_field.trim() || output_field.length > 80
      || ['__proto__', 'constructor', 'prototype'].includes(output_field)) return [];
    const match = /^\s*\{\{\s*item(?:\.([A-Za-z_][A-Za-z0-9_]{0,79})|\["([^"\\\r\n]{1,80})"\])\.join\(\s*(?:"([^"\\\r\n]{0,32})"|'([^'\\\r\n]{0,32})')\s*\)\s*\}\}\s*$/u.exec(value);
    if (!match) return [];
    return [{ transform: 'map', apply: 'join', field: match[1] ?? match[2]!, separator: match[3] ?? match[4]!, output_field }];
  });
  if (joins.length === 1) return joins[0];
};

/** A single column projection preserves the original rows and cell values. */
function projectedNumericSource(operand: unknown, field: string, earlier: readonly Record<string, unknown>[]) {
  const name = browserDataAlias(operand);
  if (name === undefined) return;
  const [producer, duplicate] = earlier.filter(step => step.as === name
    || Array.isArray(step.pipeline) && step.pipeline.some(op => op?.id === name));
  if (!producer || duplicate) return;
  const parsed = parseBrowserDataStep(producer);
  if (!parsed.ok) return;
  const step = parsed.step, projection = step.pipeline?.[0];
  if (!step.source || !BROWSER_DATA_REF.test(step.source) || step.select !== undefined || step.return !== undefined
    || step.pipeline?.length !== 1 || projection?.transform !== 'table.rows' || browserDataOutputName(step) !== name
    || projection.array !== undefined && projection.array !== '$input'
    || !Array.isArray(projection.columns) || !projection.columns.includes(field)) return;
  try { validateBrowserDataStep(step); }
  catch { return; }
  return step.source;
}

const observedMapWithSeparators = (map: BrowserDataOperation | undefined): map is BrowserDataOperation & {
  field: string; output_field: string;
} => {
  if (map?.transform !== 'map' || map.apply !== 'to_number' || map.expression !== undefined
    || typeof map.field !== 'string' || typeof map.output_field !== 'string') return false;
  const format = map.format;
  if (!format || typeof format !== 'object' || Array.isArray(format)) return false;
  const { style, decimal, group, ...other } = format as Record<string, unknown>;
  return style === 'observed' && (decimal !== undefined || group !== undefined) && !Object.keys(other).length
    && (decimal === undefined || decimal === '' || decimal === '.' || decimal === ',')
    && (group === undefined || group === '' || group === '.' || group === ',' || group === ' ');
};

/** Normalize fields on the original retained table referenced by each map. */
function checkedNumericInputs(steps: readonly Record<string, unknown>[], history: readonly ChatPriorToolCall[]): BrowserDataStep[] {
  const reads: BrowserDataStep[] = [];
  const seen = new Set<string>();
  for (const [index, step] of steps.entries()) {
    if (step.do !== 'data') break;
    const map = Array.isArray(step.pipeline) ? step.pipeline[0] : undefined;
    if (!map || map.transform !== 'map' || map.input !== undefined || map.object !== undefined) continue;
    const observed = observedMapWithSeparators(map);
    if (map.apply !== undefined && !observed) continue;
    const array = map.array;
    const operand = array === undefined || array === '$input' ? step.source
      : array && typeof array === 'object' && Object.keys(array).length === 1 ? array.data_ref : array;
    for (const field of new Set(observed ? [map.field] : browserDisplayedNumberFields(map.expression))) {
      const source = typeof operand === 'string' && BROWSER_DATA_REF.test(operand)
        ? operand : projectedNumericSource(operand, field, steps.slice(0, index));
      if (source === undefined) continue;
      const key = JSON.stringify([source, field, observed ? map.output_field : undefined]);
      if (seen.has(key)) continue;
      seen.add(key);
      const column = observedBrowserNumericColumn(history, source, field);
      if (!column) continue;
      const output_field = observed ? map.output_field : column.output_field;
      reads.push({ do: 'data', source, pipeline: [{ transform: 'map', apply: 'to_number', ...column, output_field }] });
      if (reads.length === 4) return reads;
    }
  }
  return reads;
}

/** Prepare a numeric column after a valid append of explicitly captured rows. */
function checkedAppendedNumericInputs(source: unknown, prefix: unknown[], map: Record<string, unknown>,
  history: readonly ChatPriorToolCall[]): BrowserDataStep[] {
  const parsed = parseBrowserDataStep({ do: 'data', source, pipeline: prefix });
  if (!parsed.ok || !parsed.step.pipeline || map.input !== undefined || map.object !== undefined || map.apply !== undefined) return [];
  const { pipeline } = parsed.step;
  const last = pipeline.at(-1)?.id;
  if (map.array !== undefined && (last === undefined || map.array !== '$' + last)) return [];
  const refs = browserNumericConcatSources(parsed.step.source, pipeline);
  if (!refs) return [];
  const conversions = [...new Set(browserDisplayedNumberFields(map.expression))].flatMap(field => {
    if (!refs.every(ref => observedBrowserNumericColumn(history, ref, field, true))) return [];
    return [{ transform: 'map' as const, apply: 'to_number', field, output_field: field + ' (number)',
      format: BROWSER_OBSERVED_NUMBER_FORMAT }];
  });
  return conversions.length ? [{ ...parsed.step, pipeline: [...pipeline, ...conversions] }] : [];
}

/** Host-owned inspector choices. Examples remain reads in the caller's exact scope. */
export const browserInspectArgumentGuidance = (tool: ToolEntry | null | undefined, args: unknown): Record<string, unknown> | undefined => {
  if (tool?.tier !== 2 || !/^(recued-core|kitchen)\/(inspect-web-page|read-web-text)$/.test(tool.name)
    || !args || typeof args !== 'object' || Array.isArray(args)) return;
  const schema = tool.arg_schema as { properties?: Record<string, { 'x-recued-browser-argument'?: unknown }> };
  if (schema.properties?.find?.['x-recued-browser-argument'] !== 'text') return;
  const input = args as Record<string, unknown>;
  const find = typeof input.find === 'string' ? input.find.trim() : '';
  const block = typeof input.block === 'string' ? input.block.trim() : '';
  const from = typeof input.from === 'number' && Number.isSafeInteger(input.from) && input.from > 0 ? input.from : 0;
  if ([Boolean(find), Boolean(block), from > 0].filter(Boolean).length < 2) return;
  const options: Record<string, unknown>[] = [];
  const scope = { ...(typeof input.page === 'string' ? { page: input.page } : {}),
    ...(typeof input.bridge_id === 'string' ? { bridge_id: input.bridge_id } : {}) };
  const guide = { tool: tool.name, preflight: { dispatched: false }, options,
    note: 'Choose one read intent. A new search starts with from:0. Continuation clears find/block. These are alternative read-only calls, not a sequence; nothing ran automatically.' };
  const emptyBlock = schema.properties?.block ? { block: '' } : {};
  if (find && find.length <= 200) options.push({ kind: 'new_search', args: { ...scope, find, from: 0, ...emptyBlock } });
  if (from) options.push({ kind: 'continue', args: { ...scope, from, find: '', ...emptyBlock } });
  if (block && block.length <= 80) options.push({ kind: 'block', args: { ...scope, block, from: 0, find: '' } });
  while (options.length && JSON.stringify(guide).length > 1_800) options.pop();
  return guide;
};

export const browserInspectArgumentError = (tool: ToolEntry | null | undefined, args: unknown): string | undefined =>
  browserInspectArgumentGuidance(tool, args) ? 'Inspect chooses one of search, block or continuation. For a new search set from:0; to continue clear find/block. Choose one of the returned read-only alternatives.' : undefined;

const standaloneBrowserTool = (steps: unknown, offered: readonly ChatMainTurnTool[]): ChatMainTurnTool | undefined => {
  if (!offered.length) return;
  if (typeof steps === 'string' && steps.length <= 20_000) {
    try { steps = JSON.parse(steps); } catch { return; }
  }
  if (!Array.isArray(steps)) return;
  const actions = new Set(steps.slice(0, 20).map(step => (step as { do?: unknown } | null)?.do));
  return offered.find(tool => {
    const slug = /^(?:recued-core|kitchen)\/([a-z-]+)$/u.exec(tool.recipe_slug)?.[1];
    return slug && slug !== 'act-on-web-page' && BROWSER_TOOLKIT_RECIPE_SLUGS.has(slug)
      && (actions.has(slug) || actions.has(tool.recipe_slug));
  });
};

const missingConcatSource = (tool: string, input: Record<string, unknown>, first: BrowserActStep | undefined,
  history: readonly ChatPriorToolCall[]): BrowserDataStep[] | undefined => {
  if (first?.do !== 'data' || first.source !== undefined
    || !['array.concat', 'table.concat'].includes(first.pipeline?.[0]?.transform ?? '')) return;
  const previous = history.at(-1);
  if (previous?.tool_name !== tool || !previous.args || typeof previous.args !== 'object' || Array.isArray(previous.args)) return;
  const earlier = previous.args as Record<string, unknown>;
  if (['page', 'bridge_id'].some(key => typeof input[key] === 'string' && input[key] && input[key] !== earlier[key])) return;
  const recovery = activeBrowserRecovery(previous);
  if (!recovery || !['computed_concat_available', 'computed_concat_source_missing', 'implicit_append_source_repeated'].includes(recovery.state)
    || !('next_call' in recovery) || recovery.next_call?.tool !== tool) return;
  const known = parseBrowserActSteps(recovery.next_call.args.steps);
  if (!known.ok || known.steps.length > 2) return;
  const append = checkedConcatForMissingSource(first, known.steps.at(-1));
  if (!append) return;
  if (known.steps.length === 1) return [append];
  if (isBrowserEnrichmentInputsStep(known.steps[0])) return [known.steps[0], append];
};

/** Use an explicit date for the records the owner asked to report. */
export function requestedBrowserReportDate(request: string) {
  if (request.length > 3_000 || /\b(?:history|historical|earlier|older|all dates)\b/iu.test(request)) return;
  const dates = [...request.matchAll(/\b\d{4}-\d{2}-\d{2}\b/gu)];
  const match = /\buse\s+[^.!?\n]{1,160}?\bdated\s+(\d{4}-\d{2}-\d{2})\s*,?\s*and\s+(?:record|report)\b/iu.exec(request);
  if (dates.length !== 1 || !match?.[1] || dates[0]?.[0] !== match[1]) return;
  const date = new Date(match[1] + 'T00:00:00Z');
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === match[1]) return match[1];
}

/** The date predicate applies to both captured sides of the array being
 * serialized for the form. Keep the two operands and their order intact. */
function checkedDatedReportAppend(step: BrowserDataStep, draft: BrowserActStep | undefined, fill: BrowserActStep | undefined,
  date: string, history: readonly ChatPriorToolCall[]) {
  if (step.pipeline?.length !== 3 || !step.source || !BROWSER_DATA_REF.test(step.source)
    || draft?.do !== 'data' || draft.pipeline?.length !== 2 || fill?.do !== 'type' || !fill.value_from) return;
  const [filter, append, rows] = step.pipeline;
  const predicate = browserLiteralFilter(filter);
  const [project, serialize] = draft.pipeline;
  const group = browserDataOutputName(step), output = browserDataOutputName(draft);
  if (!filter || predicate?.operator !== 'equal' || predicate.value !== date || filter.array !== undefined
    || append?.transform !== 'table.concat' || append.schema !== 'strict' || append.array !== undefined
    || !Object.keys(append).every(key => ['transform', 'schema', 'other', 'id'].includes(key))
    || !append.other || typeof append.other !== 'object' || Object.keys(append.other).length !== 1
    || !('data_ref' in append.other) || typeof append.other.data_ref !== 'string' || !BROWSER_DATA_REF.test(append.other.data_ref)
    || append.other.data_ref === step.source || rows?.transform !== 'table.rows' || rows.array !== undefined
    || !Array.isArray(rows.columns) || !rows.columns.includes(predicate.field)) return;
  const object = project?.object;
  if (!group || !output || project?.transform !== 'project' || !object || typeof object !== 'object'
    || Array.isArray(object) || !Object.values(object).includes('$' + group)
    || serialize?.transform !== 'json_stringify'
    || serialize.input !== undefined && (!project.id || serialize.input !== '$' + project.id)
    || browserDataAlias(namespacedDataAlias(fill.value_from) ?? fill.value_from) !== output) return;
  const left = observedBrowserTableColumn(history, step.source, predicate.field);
  const right = observedBrowserTableColumn(history, append.other.data_ref, predicate.field);
  if (!left?.values.includes(date) || !right?.values.includes(date) || left.columns.length !== right.columns.length
    || left.columns.some((column, i) => right.columns[i] !== column)
    || !right.values.every(value => /^\d{4}-\d{2}-\d{2}$/u.test(value))
    || right.values.every(value => value === date)) return;
  const { id, ...combined } = append;
  return { ...step, pipeline: [filter, combined, { transform: 'filter', ...predicate, ...(id ? { id } : {}) }, rows] } satisfies BrowserDataStep;
}

function observedReportColumns(history: readonly ChatPriorToolCall[], page: unknown, ref: string) {
  if (typeof page !== 'string') return;
  const pages = browserCurrentContext(projectBrowserObservationOrder(history))?.pages;
  if (!Array.isArray(pages)) return;
  const current = pages.find(view => view.page === page);
  const read = current?.read_state, targets = current?.interaction_targets;
  if (!isBrowserReadState(read) || read.scope.kind !== 'page' || !read.complete || read.truncated || read.loading
    || !read.settled || (read.document_response_status ?? 200) >= 400
    || targets?.source_complete !== true || targets.items_complete !== true || !Array.isArray(targets.items)) return;
  const field = targets.items.find((item: unknown) => isJsonTextArea(item) && item.ref === ref);
  if (!isJsonTextArea(field)) return;
  const rowInput = current.json_row_input;
  const groups = isBrowserJsonRowInput(rowInput) && rowInput.ref === ref ? rowInput.named_arrays
    : field.json_rows_in_column_order === true ? field.json_named_arrays : undefined;
  if (isBrowserJsonRowGroups(groups)) return groups.map(({ key, columns }) => ({ key, columns }));
}

type BrowserDataArgumentIssue = {
  index: number;
  message: string;
  schema?: ReturnType<typeof browserDataParameterSchema>;
  unreturnedFields?: ReturnType<typeof planBrowserBatchData>['unreturnedFields'];
  observedCurrencyDraft?: { args: { steps: readonly BrowserActStep[] }; scope: CurrencyScope;
    bindings: NonNullable<ReturnType<typeof checkedObservedCurrencyDraft>>['bindings'] };
  projectedReport?: NonNullable<ReturnType<typeof browserProjectedReportDraft>>;
  orderedCurrencyReport?: NonNullable<ReturnType<typeof browserOrderedCurrencyDraft>> & { scope: OrderedCurrencyScope };
  currencyDraft?: readonly BrowserActStep[];
  datedReport?: BrowserDataStep;
};

function firstBrowserDataArgumentIssue(steps: readonly BrowserActStep[], history: readonly ChatPriorToolCall[],
  reportDate?: string, reportCurrency?: string, page?: unknown, reportOrder?: readonly string[]): BrowserDataArgumentIssue | undefined {
  const currencyScope = reportDate && reportCurrency ? {
    date: reportDate, target: reportCurrency, ...(reportOrder ? { order: reportOrder } : {}),
  } : undefined;
  const draft = currencyScope && history.length ? checkedObservedCurrencyDraft(steps, currencyScope, (ref, field) => {
    const observed = observedBrowserTableColumn(history, ref, field);
    return observed ? { ...observed, source_refs: [ref] } : observedBrowserDerivedColumn(history, ref, field);
  },
    (ref, targetPage) => observedReportColumns(history, targetPage ?? page, ref)) : undefined;
  const observedIssue = currencyScope && draft && JSON.stringify(draft.steps).length <= 7_500 ? {
    index: draft.firstMismatch, observedCurrencyDraft: { args: { steps: draft.steps }, scope: currencyScope, bindings: draft.bindings },
    message: draft.repairedBranches
      ? 'The report repeats one rate input after calculating separate currency branches. The checked draft uses the original quote order and each independently dated rate.'
      : draft.repairedAppend
      ? 'The report applies a publication date filter to the quote rows before conversion. The checked draft converts the original quotes using the separately selected dated rates.'
      : draft.formedFromConversions
      ? 'The formatted currency report combines observed number parsing with explicit separators. Use the checked calculation and fill from its returned draft.'
      : 'The report includes a cents value that disagrees with the observed amount and dated rate. Use the checked calculation and fill from its returned draft.',
  } : undefined;
  if (draft?.formedFromConversions && observedIssue) return observedIssue;
  const { before, unreturnedFields } = planBrowserBatchData(steps);
  const observedInputField = history.length ? (ref: string, field: string) => observedBrowserDataInputField(history, ref, field) : undefined;
  for (const [index, step] of steps.entries()) {
    if (step.do !== 'data') continue;
    const names = before[index]!;
    try { validateBrowserDataStep(step, undefined, names, observedInputField); }
    catch (error) {
      return { index, message: error instanceof Error ? error.message : 'invalid data parameters', schema: browserDataParameterSchema(error) };
    }
    if (browserDataParameterRepair(step, names)) return { index,
      message: 'the data input has a known array/object shape incompatible with its operation. Review the checked input-slot/row-map alternative.' };
  }
  const [field] = unreturnedFields;
  if (field) return { index: field.index, message: unreturnedBrowserFieldMessage(field), unreturnedFields };
  if (observedIssue) return observedIssue;
  if (currencyScope && reportOrder && history.length) {
    const scope = { ...currencyScope, order: reportOrder };
    const ordered = browserOrderedCurrencyDraft(steps, scope, (source, columns, dateField) => {
      const captured = observedBrowserTableColumn(history, source, 'Currency');
      const rows = captured ?? retainedBrowserRowsColumn(history, source, 'Currency') ?? completedBrowserRowsColumn(history, source, 'Currency');
      if (!rows || !columns.every(column => rows.columns.includes(column))) return;
      const currency = rows.values[0];
      if (!currency || !rows.values.every(value => value === currency)) return;
      if (!dateField) return rows.values.length === 1 ? currency : undefined;
      const dates = captured && observedBrowserTableColumn(history, source, dateField);
      if (dates?.values.length === rows.values.length && dates.values.filter(value => value === scope.date).length === 1) return currency;
    });
    if (ordered && JSON.stringify(ordered.steps).length <= 7_500) return {
      index: ordered.index, orderedCurrencyReport: { ...ordered, scope },
      message: 'The ordered currency report starts an append from a currency already listed as an operand. Use the checked draft with each selected currency once.',
    };
  }
  if (history.length) {
    const projectedReport = browserProjectedReportDraft(steps, (source, selected) => {
      for (const field of selected) {
        const observed = observedBrowserTableColumn(history, source, field) ?? retainedBrowserRowsColumn(history, source, field);
        if (observed) return observed.columns;
      }
    });
    if (projectedReport && JSON.stringify(projectedReport.steps).length <= 7_500) return {
      index: projectedReport.index, projectedReport,
      message: 'The ordered report appends input rows missing a selected column that an earlier calculation supplies. Use the checked draft prepared from the calculated rows.',
    };
  }
  if (reportDate) {
    const report = browserDatedCurrencyDraft(steps, reportDate);
    if (report && JSON.stringify(report.steps).length <= 7_500) {
      const taken = new Set<string>();
      const verified = report.inputs.every(input => {
        const quoteColumn = (field: string) => observedBrowserTableColumn(history, input.quote, field)
          ?? retainedBrowserRowsColumn(history, input.quote, field);
        const quotes = quoteColumn(report.quoteCurrency);
        const dates = observedBrowserTableColumn(history, input.rates, report.dateField);
        const rates = observedBrowserTableColumn(history, input.rates, report.rateCurrency);
        const currency = quotes?.values[0];
        if (!quotes || !currency || !/^[A-Z]{3}$/u.test(currency) || currency === report.target || taken.has(currency)
          || !quotes.values.every(value => value === currency)
          || !report.quoteColumns.every(field => field === report.output || quotes.columns.includes(field))
          || !dates || !rates || !report.rateColumns.every(field => dates.columns.includes(field))
          || dates.values.filter(value => value === reportDate).length !== 1
          || rates.values[dates.values.indexOf(reportDate)] !== currency) return false;
        if (quotes.columns.includes(report.output) && !quoteColumn(report.output)?.values.every(value => value === '')) return false;
        taken.add(currency);
        return true;
      });
      if (verified) return { index: report.steps.length - 3, currencyDraft: report.steps,
        message: 'The report appends the original quote rows and drops a dated rate already selected for the conversion. Use the checked data-only draft, then fill the report from its returned data_ref.' };
    }
  }
  if (reportDate) for (const [index, step] of steps.entries()) {
    if (step.do !== 'data') continue;
    const datedReport = checkedDatedReportAppend(step, steps[index + 1], steps[index + 2], reportDate, history);
    if (!datedReport || JSON.stringify(datedReport).length > 1_400) continue;
    try { validateBrowserDataStep(datedReport, undefined, before[index]!); } catch { continue; }
    return { index, datedReport, message: 'The appended input contains rows outside the requested report date ' + reportDate
      + '. Use the checked data-step repair to apply the same date after appending, before filling the report.' };
  }
}

// The outline's dialog marker is easily mistaken for a CSS condition.
// [dialog] is also valid attribute CSS, so preserve a literal spelling
// (*[dialog]) and keep the shared parser and saved recipes unchanged.
const dialogMarker = (value?: string) =>
  value !== undefined && /^\[dialog(?:,\s*(?:read\(.*\)|lines? \d+(?:-\d+)?))?\]$/u.test(value.trim());
function dialogMarkerCheck(step: BrowserActStep): boolean {
  return step.do === 'wait' && dialogMarker(step.selector)
    || 'success_when' in step && (dialogMarker(step.success_when?.shows) || dialogMarker(step.success_when?.gone))
    || 'fail_when' in step && dialogMarker(step.fail_when?.shows)
    || 'then_read' in step && dialogMarker(step.then_read);
}

/** Only the host-derived Toolkit Act surface may classify a failed recipe run
 * as deterministic authoring failure. Remote tools and runtime failures cannot
 * put themselves into the turn's unchanged-argument refusal ledger. */
export const browserActArgumentError = (tool: ToolEntry | null | undefined, args: unknown,
  offered: readonly ChatMainTurnTool[] = [], history: readonly ChatPriorToolCall[] = [], reportDate?: string, reportCurrency?: string,
  reportOrder?: readonly string[], packet?: string): string | undefined => {
  const input = browserInput(tool, args);
  if (!input) return;
  const parsed = parseBrowserActSteps(input.steps, { page: input.page });
  if (parsed.ok) {
    const properties = (tool!.arg_schema as { properties?: Record<string, unknown> }).properties;
    if (Object.hasOwn(input, 'return') && !Object.hasOwn(properties ?? {}, 'return')) {
      return 'Remove the outer return. Each data step returns its final pipeline value by default. Use as to name that result for later steps. Use steps[i].return only to select values by their pipeline operation id. Once the required values are available, finish with tool_calls:[] and response or browser_data_fields.';
    }
    const append = missingConcatSource(tool!.name, input, parsed.steps[0], history);
    if (append) return 'The first append is missing the checked starting dataset. Run browser_recovery.next_call with its explicit data.source, then use the returned data_ref.';
    const first = parsed.steps.find(step => step.do !== 'data');
    if (first && !(typeof input.page === 'string' && input.page.trim())
      && !(('page' in first && typeof first.page === 'string' && first.page.trim())
        || ('url' in first && typeof first.url === 'string' && first.url.trim())
        || (first.do === 'read' && (first.urls !== undefined || first.urls_from !== undefined))
        || (first.do === 'click' && first.page_from !== undefined))) return 'A browser batch needs its starting page on the call or first browser step. Set page beside steps using the owning browser_context page or its full document handle. Data-only calls are exempt.'
        + missingBrowserPageHint(packet, first, input.bridge_id);
    const marker = parsed.steps.findIndex(dialogMarkerCheck);
    if (marker >= 0) return `Step ${marker + 1} uses an outline dialog marker as CSS. No step ran. `
      + 'It cannot verify that a dialog opened or closed. Read the displayed values if it is already open. '
      + 'After an opening or closing action, add {"do":"read"} or check observed CSS. Use *[dialog] only for a literal dialog attribute.';
    const issue = firstBrowserDataArgumentIssue(parsed.steps, history, reportDate, reportCurrency, input.page, reportOrder);
    return issue ? `step ${issue.index + 1}: ${issue.message}`.slice(0, 1_000) : undefined;
  }
  const messages = parsed.violations?.length ? parsed.violations.map(violation =>
    `${violation.path.slice(0, 160)}: ${violation.message.slice(0, 220)}`).join('; ') : parsed.error;
  const standalone = standaloneBrowserTool(input.steps, offered);
  if (standalone) {
    const search = standalone.args_schema === undefined && offered.some(tool => tool.recipe_slug === 'tools.search')
      ? ' Use tools.search for its arguments first.' : '';
    return messages.slice(0, 730) + `. Use \`${standalone.recipe_slug}\` as a separate tool call for that step.${search}`;
  }
  return messages.length > 1_000 ? messages.slice(0, 950) + '; additional diagnostics omitted' : messages;
};

// Same dialog candidates as the Bridge's checkPageElement. Its ordinary
// visibility check (including an overlaid aria-hidden modal) decides when
// none is shown. That alone never establishes that a save succeeded.
const dialogSelector = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
function dialogDisappearance(steps: readonly BrowserActStep[], index: number): BrowserActStep | undefined {
  const step = steps[index]!;
  const action = step.do === 'wait' ? steps[index - 1] : step;
  if (!action || !(action.do === 'click' || action.do === 'press' || action.do === 'submit'
    || action.do === 'type' && action.submit)) return;
  // A generic disappearance must never release a later action or navigate.
  if (steps.slice(index + 1).some(s => s.do !== 'read' || s.page || s.url || s.urls || s.urls_from)) return;
  if (step.do === 'wait') {
    if (step.page || step.url || step.text || step.until !== 'gone' || step.selector?.trim() !== '[dialog]') return;
    return { ...step, selector: dialogSelector };
  }
  const success = action.success_when;
  if (success?.gone?.trim() !== '[dialog]' || success.text || success.url_includes || success.page_changes !== undefined) return;
  return { ...action, success_when: { ...success, gone: dialogSelector } };
}

// Only a plain opening click followed by a visibility check and a local
// read. Check the live document before clicking. A dialog already on screen
// must stop the batch, not satisfy the requested appearance. The Act parser
// requires a positive timeout. One millisecond requests an immediate probe,
// well below the Bridge's normal polling interval.
function dialogAppearance(steps: readonly BrowserActStep[], page: unknown): BrowserActStep[] | undefined {
  const [click, wait, read] = steps;
  if (steps.length !== 3 || click?.do !== 'click' || !click.ref
    || Object.keys(click).some(key => key !== 'do' && key !== 'ref')
    || wait?.do !== 'wait' || wait.selector?.trim() !== '[dialog]' || wait.text !== undefined
    || wait.page !== undefined || wait.url !== undefined || (wait.until ?? 'shown') !== 'shown'
    || dialogMarker(wait.fail_when?.shows)
    || read?.do !== 'read' || Object.keys(read).some(key => key !== 'do' && key !== 'form')) return;
  try { if (!browserPageOwner(page)) return; } catch { return; }
  return [
    { do: 'wait', selector: dialogSelector, until: 'gone', seconds: 0.001 },
    click, { ...wait, selector: dialogSelector, until: 'shown' }, read,
  ];
}

/** Resolve Chat's Act arguments before tool identity, preflight and dispatch.
 * The shared parser and saved recipes retain literal selector semantics. */
export function resolveBrowserActInput(tool: ToolEntry | null | undefined, args: unknown, packet: string): unknown {
  const input = browserInput(tool, args);
  if (!input || !Array.isArray(input.steps)) return args;
  const parsed = parseBrowserActSteps(input.steps, { page: input.page });
  if (!parsed.ok) return args;
  const marker = parsed.steps.findIndex(dialogMarkerCheck);
  if (marker >= 0) {
    // A folded page_changes wait can shift indices. Never edit the wrong
    // authored step or accept a second marker elsewhere in the batch.
    if (parsed.steps.length !== input.steps.length) return args;
    const opening = marker === 1 && dialogAppearance(parsed.steps, input.page);
    if (opening && parseBrowserActSteps(opening, { page: input.page }).ok) return { ...input, steps: opening };
    const checked = dialogDisappearance(parsed.steps, marker);
    if (!checked || dialogMarkerCheck(checked) || parsed.steps.slice(marker + 1).some(dialogMarkerCheck)) return args;
    const steps = input.steps.slice();
    steps[marker] = checked;
    return { ...input, steps };
  }
  // Include the named table merge only when offered and explicitly requested.
  const [first] = parsed.steps;
  if (first?.do !== 'data' || browserDataAlias(first.source) !== BROWSER_TABLE_COMBINATION
    || parsed.steps.some(step => step.do !== 'data' || browserDataOutputName(step) === BROWSER_TABLE_COMBINATION
      || step.pipeline?.some(op => op.id === BROWSER_TABLE_COMBINATION))) return args;

  let offer: unknown;
  try { offer = JSON.parse(packet)?.browser_table_inputs?.combine_tables?.step; }
  catch { return args; }
  const preparation = parseBrowserActSteps([offer]);
  const merge = preparation.ok ? preparation.steps[0] : undefined;
  if (merge?.do !== 'data' || merge.as !== BROWSER_TABLE_COMBINATION) return args;
  const expanded = { ...input, steps: [merge, ...input.steps] };
  return browserActArgumentError(tool, expanded) === undefined ? expanded : args;
}

/** Only a validated host refusal of this exact request, with no planned effect,
 * can close an unchanged binding attempt. A timeout or partial action cannot. */
export const browserActBindingRefusal = (tool: ToolEntry | null | undefined, args: unknown, result: ChatDispatchResult): BrowserDocumentBindingMismatch | undefined => {
  const input = browserInput(tool, args);
  if (!input || !result.ok || !result.run_failed || !result.result || typeof result.result !== 'object') return;
  const run = result.result as Record<string, unknown>;
  if (run.recipe_id !== 'act-on-web-page' || run.success !== false || !Array.isArray(run.errors)) return;
  for (const error of run.errors) {
    if (!error || typeof error !== 'object') continue;
    const item = error as Record<string, unknown>;
    const source = item.source as { ingredient_slug?: unknown } | undefined;
    if (source?.ingredient_slug !== 'dom-act') continue;
    const failure = readBrowserFailure({ code: item.code, browser_failure: { slug: 'dom-act', details: item.details } });
    const binding = failure?.details.binding_mismatch;
    if (binding && binding.requested_page === input.page) return binding;
  }
};

/** Identity of a possible form action within this turn. Changing the timeout,
 * dropping earlier fills or asking for different evidence is still the same
 * action on the same page. Reads and unrelated controls remain available. */
export function browserSubmissionActions(tool: ToolEntry | null | undefined, args: unknown) {
  const input = browserInput(tool, args);
  if (!input) return [];
  const parsed = parseBrowserActSteps(input.steps, { page: input.page });
  if (!parsed.ok) return [];
  let page = input.page;
  const first = parsed.steps[0];
  const captureBefore = first?.do === 'read' && !!first.capture_before;
  return parsed.steps.flatMap((step, index) => {
    page = step.page ?? step.url ?? page;
    if (step.do !== 'submit' && step.do !== 'click' && step.do !== 'press' && !(step.do === 'type' && step.submit)) return [];
    const { page: _page, url: _url, success_when, fail_when, then_read, then_read_form, ...action } = step;
    const next = parsed.steps[index + 1];
    return [{ step: index + 1, page, action, captureBefore, verifySaved: next?.do === 'read' && !!next.verify_saved }];
  });
}

/** Only validated evidence for the failed step can end a turn or close a retry.
 * Untrusted page text and unrelated failed checks cannot create a guard. */
export function stoppedBrowserAction(result: ChatDispatchResult) {
  if (!result.ok || !result.run_failed || !result.result || typeof result.result !== 'object') return;
  const run = result.result as Record<string, unknown>;
  if (run.recipe_id !== 'act-on-web-page' || run.success !== false || !Array.isArray(run.errors)) return;
  for (const error of run.errors) {
    if (error?.source?.ingredient_slug !== 'dom-act') continue;
    const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
    const post = details?.post_action;
    if (details?.before_change) return { beforeChange: details.before_change };
    if (!post || !details) continue;
    // The failure contract binds a saved-state stop to the completed
    // submission immediately before the final, failed read.
    if (post.submission?.reason === 'saved_state_unverified') return { post };
    if (post.after_step !== details.batch_progress?.failed_step) continue;
    if (details.target_mismatch && post.action_status === 'refused') return { post, mismatch: details.target_mismatch };
    if (post.submission && post.action_status === 'acknowledged' && post.submission.status !== 'confirmed') return { post };
  }
}

/** Only a direct draft batch can hand control back to the owner here.
 * A page's words or a field named "draft" cannot complete an ordinary act. */
export function browserDraftOutcome(tool: ToolEntry | null | undefined, args: unknown, result: ChatDispatchResult) {
  const input = browserInput(tool, args);
  if (!input || !Array.isArray(input.steps) || input.steps.at(-1)?.verify_draft !== true || !result.ok) return;
  const parsed = parseBrowserActSteps(input.steps, { page: input.page });
  const plan = parsed.ok && browserDraft(parsed.steps);
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const run = result.result;
  if (!parsed.ok || !plan || !object(run) || run.recipe_id !== 'act-on-web-page') return;
  const count = parsed.steps.length;
  if (result.run_failed && run.success === false && Array.isArray(run.errors) && run.errors.length === 1) {
    const [error] = run.errors;
    if (error?.source?.ingredient_slug !== 'dom-act') return;
    const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
    if (details?.batch_progress?.total_steps !== count) return;
    const reason = details.draft_failure ? draftReason[details.draft_failure] : 'I could not verify the draft';
    return { stopped: reason + '. I stopped for review without requesting submission.' };
  }
  if (run.success !== true || result.run_failed || !object(run.output) || !Array.isArray(run.output.render)) return;
  const data = run.output.render[0]?.data;
  if (run.output.render[0]?.type !== 'json' || !object(data) || data.done !== count || data.of !== count
    || data.url !== plan.url || typeof data.page !== 'string' || !data.page || data.post_action || !object(data.draft)) return;
  const receipt = data.draft;
  if (Object.entries(plan.receipt).every(([key, value]) => receipt[key] === value)) {
    return { ready: 'The draft is ready for your review. I checked the fields and left the form open without requesting submission.' };
  }
}

/** A failed record or population check leaves no verified input.
 * Never stop on text from the page or another batch. */
export function browserCalculationStop(tool: ToolEntry | null | undefined, args: unknown, result: ChatDispatchResult) {
  if (!result.ok || !result.run_failed || !result.result || typeof result.result !== 'object') return;
  const input = browserInput(tool, args);
  const run = result.result as Record<string, unknown>;
  if (!input || run.recipe_id !== 'act-on-web-page' || run.success !== false || !Array.isArray(run.errors) || run.errors.length !== 1) return;
  const [error] = run.errors;
  if (error?.source?.ingredient_slug !== 'dom-act') return;
  const details = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const progress = details?.batch_progress;
  if (!details || !progress || !details.record_failure && !details.search_failure && !details.data_failure?.date_issue) return;
  const parsed = parseBrowserActSteps(input.steps, { page: input.page });
  if (!parsed.ok || parsed.steps.length !== progress.total_steps || parsed.steps.slice(1).some(s => s.do !== 'data')) return;
  const [first, second] = parsed.steps;
  if (details.record_failure && first?.do === 'read' && first.check_record) return recordStop(details.record_failure);
  const failed = details.search_failure;
  // Opening a source tab and following Next count as effects. A completed
  // read can have a navigation receipt without any write to the site.
  const post = details.post_action;
  if (post && (post.after_step !== 1 || post.action_status !== 'acknowledged' || post.submission || post.target)) return;
  if (failed?.step === 1 && !details.completed_data && !details.completed_data_truncated && first?.do === 'collect'
    && progress.effects.every(e => e.step === 1 && e.attempted === e.acknowledged)) {
    if (first.verify_top?.range) return rangeStop(failed);
    if (first.verify_rows) return rowsStop(failed);
    if (first.verify_empty?.fresh) return searchStop(failed);
    if (first.verify_routes) return routeStop(failed);
    if (first.verify_numbers && !post) return numericStop(first.verify_numbers, failed);
  }
  const data = details.data_failure;
  const issue = data?.date_issue;
  if (!data || !issue || details.completed_data_truncated || !browserActReadsOnly(parsed.steps)
    || progress.failed_step !== progress.total_steps || data.repair_step
    || progress.effects.some(e => e.step >= progress.failed_step || e.attempted !== e.acknowledged)) return;
  const capture = details.completed_data?.[0];
  const operation = progress.total_steps === 1 && first?.do === 'data' && first.source === data.source_ref && !capture
    ? first.pipeline?.[0]
    : progress.total_steps === 2 && (first?.do === 'table' || first?.do === 'collect')
      && second?.do === 'data' && second.source === undefined && capture?.step === 1 && capture.data_ref === data.source_ref
      && capture.from === (first.do === 'table' ? 'table' : 'collection') ? second.pipeline?.[0] : undefined;
  if (operation?.transform !== 'date_range' || issue.reason === 'outside_interval' && !operation.require_all
    || issue.reason !== 'incomplete_source' && capture && issue.row > (capture.row_count ?? 0)) return;
  const reason = issue.reason === 'incomplete_source' ? 'I need the original complete table or collection with every row.'
    : issue.reason === 'outside_interval' ? `Row ${issue.row} is outside the required date range.`
    : `Row ${issue.row} lacks a valid date in the specified ${operation.format} format.`;
  return reason + ' I stopped before calculating a result.';
}

/** Only close projection attempts whose prefix can recompute the same rows
 * from pinned captures. Earlier browser actions or other computations can
 * change the input and must remain eligible for retry. */
export const browserActMapInputRefusal = (tool: ToolEntry | null | undefined, args: unknown, result: ChatDispatchResult): string | undefined => {
  const input = browserInput(tool, args);
  if (!input || !result.ok || !result.run_failed || !result.result || typeof result.result !== 'object') return;
  const run = result.result as Record<string, unknown>;
  if (run.recipe_id !== 'act-on-web-page' || run.success !== false || !Array.isArray(run.errors) || run.errors.length !== 1) return;
  const [issue] = run.errors;
  if (issue?.source?.ingredient_slug !== 'dom-act' || issue.code !== 'DOM_CHECK_FAILED') return;
  const details = readBrowserFailure({ code: issue.code, browser_failure: { slug: 'dom-act', details: issue.details } })?.details;
  const progress = details?.batch_progress;
  const data = details?.data_failure;
  const missing = data?.map_input;
  if (!missing || !progress || progress.effects.length || progress.completed_steps.length !== progress.failed_step - 1
    || progress.completed_steps.some((step, index) => step !== index + 1)) return;
  const parsed = parseBrowserActSteps(input.steps, { page: input.page });
  if (!parsed.ok || parsed.steps.length !== progress.total_steps) return;
  const prefix = parsed.steps.slice(0, progress.failed_step);
  const first = prefix[0], failed = prefix.at(-1);
  if (first?.do !== 'data' || !first.source || !BROWSER_DATA_REF.test(first.source)
    || failed?.do !== 'data' || failed.pipeline?.[data.operation - 1]?.transform !== 'map') return;
  if (!prefix.every((step, index) => {
    if (step.do !== 'data' || !step.pipeline) return false;
    const reached = index + 1 === progress.failed_step ? step.pipeline.slice(0, data.operation) : step.pipeline;
    return reached.every(op => op.transform === 'array.concat' || op.transform === 'map' && op.apply === undefined);
  })) return;
  const path = missing.path.map(key => '[' + JSON.stringify(key) + ']').join('');
  return `Step ${progress.failed_step}, map operation ${data.operation}, input row ${missing.row_index + 1} lacks item${path}. `
    + 'Select the intended array or handle the missing field before retrying.';
};

/** Host preflight suggestions leave execution to the next ordinary browser call. */
export const browserActPreflightGuidance = (tool: ToolEntry | null | undefined, args: unknown,
  attachments: readonly { file_ref: string; filename: string }[] = [],
  history: readonly ChatPriorToolCall[] = [], reportDate?: string, reportCurrency?: string,
  reportOrder?: readonly string[]): Record<string, unknown> | undefined => {
  const input = browserInput(tool, args);
  if (!input) return;
  let steps: unknown = input.steps;
  if (typeof steps === 'string' && steps.length <= 20_000) { try { steps = JSON.parse(steps); } catch { return; } }
  const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!Array.isArray(steps) || !steps.length || steps.length > 20 || !steps.every(object)) return;
  const parsed = parseBrowserActSteps(steps, { page: input.page });
  const append = parsed.ok ? missingConcatSource(tool!.name, input, parsed.steps[0], history) : undefined;
  if (append) return { tool: tool!.name, preflight: { dispatched: false }, options: [
    { kind: 'bind_computed_concat', args: { steps: append } },
  ] };
  const violations = !parsed.ok ? parsed.violations ?? [] : [];
  const listed: typeof violations[number][] = [];
  let truncated = !parsed.ok && parsed.violations_truncated === true;
  for (const violation of violations) {
    const bounded = { ...violation, path: violation.path.slice(0, 160), message: violation.message.slice(0, 220) };
    if (bounded.path !== violation.path || bounded.message !== violation.message) truncated = true;
    listed.push(bounded);
    if (JSON.stringify(listed).length > 1_000) { listed.pop(); truncated = true; break; }
  }
  const call = (replacement: unknown[]) => ({ ...(input.page !== undefined ? { page: input.page } : {}),
    ...(input.bridge_id !== undefined ? { bridge_id: input.bridge_id } : {}), steps: replacement });
  const checked = (replacement: unknown[]): boolean => browserActArgumentError(tool, call(replacement)) === undefined;
  if (!parsed.ok) {
    const failed = /^step ([1-9]\d*): data: operation ([1-9]\d*)(?::| )/u.exec(parsed.error);
    if (failed) {
      const stopped_step = Number(failed[1]);
      const stopped_operation = Number(failed[2]);
      const prefix = steps.slice(0, stopped_step - 1);
      const checkedPrefix = (proposed: unknown[], partial: boolean) => {
        if (!proposed.length) return;
        const candidate = parseBrowserActSteps(proposed);
        if (!candidate.ok || !candidate.steps.every(step => step.do === 'data')) return;
        const args = { steps: candidate.steps };
        if (JSON.stringify(args).length <= 7_500 && !browserActArgumentError(tool, args)) {
          const map_join = partial ? browserMapJoinSuggestion(refused?.pipeline[stopped_operation - 1]) : undefined;
          return { tool: tool!.name, preflight: { dispatched: false }, options: [{
            kind: 'prepare_data_arguments', args, stopped_step,
            ...(partial ? { stopped_operation } : {}), ...(map_join ? { map_join } : {}),
          }] };
        }
      };
      const raw = steps[stopped_step - 1];
      const refused = raw?.do === 'data' && Array.isArray(raw.pipeline) ? { step: raw, pipeline: raw.pipeline } : undefined;
      if (prefix.every(step => step.do === 'data')) {
        const rejected = refused?.pipeline[stopped_operation - 1];
        const enriched = browserEnrichedNumericPreparation(steps, stopped_step, stopped_operation);
        if (enriched && !browserActArgumentError(tool, { steps: enriched })) {
          return { tool: tool!.name, preflight: { dispatched: false }, options: [{
            kind: 'prepare_enriched_numeric_inputs', args: { steps: enriched }, stopped_step, stopped_operation,
          }] };
        }
        if (history.length && refused && rejected?.transform === 'map'
          && browserDisplayedNumberFields(rejected.expression).length) {
          const conversion = stopped_operation === 1 ? checkedNumericInputs(steps, history)
            : checkedAppendedNumericInputs(refused.step.source, refused.pipeline.slice(0, stopped_operation - 1), rejected, history);
          if (conversion.length && JSON.stringify(conversion).length <= 7_500 && !browserActArgumentError(tool, { steps: conversion })) {
            return { tool: tool!.name, preflight: { dispatched: false }, options: [{
              kind: 'prepare_numeric_inputs', args: { steps: conversion },
            }] };
          }
        }
        if (refused && stopped_operation > 1 && stopped_operation <= refused.pipeline.length) {
          const { as: _as, select: _select, return: _return, retain: _retain, ...input } = refused.step;
          const pipeline = refused.pipeline.slice(0, stopped_operation - 1);
          const retain = pipeline.flatMap(op => object(op) && isBrowserDataName(op.id) ? [op.id] : []);
          const checkedOperations = checkedPrefix([...prefix, { ...input, pipeline, ...(retain.length ? { retain } : {}) }], true);
          if (checkedOperations) return checkedOperations;
        }
        const checkedSteps = checkedPrefix(prefix, false);
        if (checkedSteps) return checkedSteps;
      }
    }
  }
  const issue = parsed.ok ? firstBrowserDataArgumentIssue(parsed.steps, history, reportDate, reportCurrency, input.page, reportOrder) : undefined;
  if (issue?.observedCurrencyDraft) return { tool: tool!.name, preflight: { dispatched: false }, options: [
    { kind: 'prepare_observed_currency_report', ...issue.observedCurrencyDraft },
  ] };
  if (issue?.projectedReport && !browserActArgumentError(tool, { steps: issue.projectedReport.steps })) return {
    tool: tool!.name, preflight: { dispatched: false }, options: [{
      kind: 'prepare_projected_report', args: { steps: issue.projectedReport.steps }, bindings: issue.projectedReport.bindings,
    }],
  };
  if (issue?.orderedCurrencyReport) {
    const { scope, steps: prepared, evidence } = issue.orderedCurrencyReport;
    if (!browserActArgumentError(tool, { steps: prepared })) return { tool: tool!.name, preflight: { dispatched: false }, options: [
      { kind: 'prepare_ordered_currency_report', args: { steps: prepared }, scope, evidence },
    ] };
  }
  if (issue?.currencyDraft) return { tool: tool!.name, preflight: { dispatched: false }, options: [
    { kind: 'prepare_dated_currency_report', date: reportDate, args: { steps: issue.currencyDraft } },
  ] };
  if (issue?.datedReport) {
    const option = { kind: 'data_step_repair', step: issue.index + 1, replacement_step: issue.datedReport,
      when: 'Replace only this data step. The checked filter keeps rows dated ' + reportDate + ' from both original sources.' };
    const guidance = { tool: tool!.name, preflight: { dispatched: false }, options: [option] };
    if (JSON.stringify(guidance).length <= 1_800) return guidance;
  }
  if (issue?.unreturnedFields?.every(field => field.ref !== undefined)) {
    const bindings = new Map(issue.unreturnedFields.map(field => [field.index, field.ref]));
    const replacement = steps.map((step, index) => {
      const ref = bindings.get(index);
      if (ref === undefined) return step;
      const { value_path: _path, ...original } = step;
      return { ...original, value_from: ref };
    });
    const args = call(replacement);
    if (JSON.stringify(args).length <= 7_500 && checked(replacement)) {
      return { tool: tool!.name, preflight: { dispatched: false },
        options: [{ kind: 'bind_named_operations', stopped_step: issue.index + 1, args }] };
    }
  }
  if (parsed.ok) {
    const capture = issue && observedBrowserChoiceCapture(input.page, parsed.steps.slice(0, issue.index), history);
    if (issue && capture && checked(capture)) {
      const args = call(capture);
      if (JSON.stringify(args).length <= 7_500) return { tool: tool!.name, preflight: { dispatched: false },
        options: [{ kind: 'capture_planned_choices', args, stopped_step: issue.index + 1 }] };
    }
    const firstAction = parsed.steps.findIndex(step => step.do !== 'data');
    const prefix = firstAction < 0 ? parsed.steps : parsed.steps.slice(0, firstAction);
    const refused = issue && prefix[issue.index];
    if (refused?.do === 'data' && observedMapWithSeparators(refused.pipeline?.[0])) {
      const conversions = checkedNumericInputs(steps.slice(0, prefix.length), history);
      const args = { steps: conversions };
      if (conversions.length && JSON.stringify(args).length <= 7_500 && !browserActArgumentError(tool, args)) {
        return { tool: tool!.name, preflight: { dispatched: false }, options: [{ kind: 'prepare_numeric_inputs', args }] };
      }
    }
    const prepared = prefix.map(step => step.do === 'data' ? browserDataSyntaxRepair(step) ?? step : step);
    if (prepared.some((step, index) => step !== prefix[index])) {
      const args = { steps: prepared };
      const candidate = parseBrowserActSteps(prepared);
      if (candidate.ok && JSON.stringify(args).length <= 7_500 && !browserActArgumentError(tool, args) && !checked(steps)) {
        return { tool: tool!.name, preflight: { dispatched: false }, options: [{ kind: 'prepare_data_arguments',
          args: { steps: candidate.steps } }] };
      }
    }
  }
  const options: Record<string, unknown>[] = [];
  const badUpload = steps.findIndex(step => step.do === 'upload' && browserActUploadRefs(step) === undefined);
  const eligible = attachments.filter(file => /^file:[0-9a-f]{32}$/.test(file.file_ref) && file.filename.length > 0).slice(0, 3)
    .map(file => ({ file_ref: file.file_ref, filename: file.filename.slice(0, 120) }));
  const fileReference = badUpload < 0 ? undefined : { kind: 'malformed_file_reference', step: badUpload + 1,
    expected: { prefix: 'file:', hex_digits: 32 },
    received: { type: Array.isArray(steps[badUpload]!.files) ? 'array' : typeof steps[badUpload]!.file,
      ...(typeof steps[badUpload]!.file === 'string' ? { characters: steps[badUpload]!.file.length } : {}) },
    lookup_performed: false, upload_performed: false,
    ...(eligible.length ? { issued_attachments: eligible, references_complete: eligible.length === attachments.length,
      note: 'These exact references were issued with this turn. Select the requested file; availability and permissions are checked on upload.' } : {}) };
  const typePaths = steps.flatMap((step, index) => step.do === 'type' ? [`steps[${index}]`] : []);
  const formInput = violations.some(violation => typePaths.some(path => violation.path === path || violation.path.startsWith(path + '.')))
    ? { operation: 'type', target: 'exactly one observed ref, selector or text',
      input_choices: ['value: text or username/email', 'value_from: returned data_ref, $name or "data:latest". Use value_path to select text in a structured result',
        'secret: password, PIN or sign-in code; omit value'],
      secret_fulfillment: 'The server uses a saved site-bound secret or asks the owner outside the model, then types it.',
      document_context: '/browser_context/pages: copy the current target.page and target.ref together', automatic_execution: false } : undefined;
  const guide = { tool: tool!.name, preflight: { dispatched: false,
    ...(formInput ? { form_input: formInput } : {}),
    ...(fileReference ? { file_reference: fileReference } : {}),
    ...(listed.length ? { violations: listed } : {}), ...(truncated ? { violations_truncated: true } : {}) }, options,
    note: 'No batch steps ran in this attempt. Correct all listed violations together; steps[i] paths use zero-based array indices. Limits are not clamped automatically. Review any read-only replacement call in args; nothing executes automatically. Keep the original scope and page/bridge. Return sufficient facts directly.' };
  const { before } = planBrowserBatchData(parsed.ok ? parsed.steps : []);
  if (parsed.ok) for (const [index, step] of parsed.steps.entries()) {
    const replacement = step.do === 'data' ? browserDataParameterRepair(step, before[index]!) : undefined;
    if (!replacement) continue;
    options.push({ kind: 'data_step_repair', step: index + 1, replacement_step: replacement,
      when: 'Replace only this data step in the original batch. Its source, predicates, expressions and branch IDs are preserved. latest still needs that batch\'s original capture. This is not a standalone call or an executed repair.' });
    if (JSON.stringify(guide).length > 1_800) options.pop();
    break;
  }
  while (eligible.length && JSON.stringify(guide).length > 1_800) {
    eligible.pop();
    if (fileReference) fileReference.references_complete = false;
  }
  if (JSON.stringify(guide).length > 1_800) delete guide.preflight.form_input;
  const add = (kind: string, when: string, replacement: unknown[]) => {
    if (!checked(replacement)) return;
    options.push({ kind, when, args: call(replacement) });
    if (JSON.stringify(guide).length > 1_800) options.pop();
  };
  // A preflight refusal leaves the passive input prefix available as a
  // separate call. Table choice comparisons can operate controls.
  const firstData = steps.findIndex(step => step.do === 'data');
  if (firstData > 0 && firstData <= 4) {
    const prefix = steps.slice(0, firstData);
    const collects = prefix.some(step => step.do === 'collect');
    if ((collects || prefix.length > 1) && prefix.every(step => step.do === 'read'
      || step.do === 'collect' || step.do === 'table' && step.choices === undefined)) {
      add('capture_before_data', collects
        ? 'Run this checked collection to obtain its records and coverage. Use sufficient returned records directly, or query its exact data_ref in a later data-only call.'
        : 'Capture these sources first. In a later data-only call, use the exact data_ref returned for each input. Then continue the requested work from the computed result.', prefix);
    }
  }
  if (issue?.schema && !options.length) {
    const option: Record<string, unknown> = { kind: 'data_schema', stopped_step: issue.index + 1, step: issue.schema,
      when: 'Use the parameter schema to correct the rejected operation, then retry the original batch.',
      ...describeBrowserData(issue.schema.describe) };
    const schemaGuide = { tool: tool!.name, preflight: { dispatched: false }, options: [option] };
    if (JSON.stringify(schemaGuide).length > 1_800) {
      delete option.schemas;
      option.when = 'Call this schema step, then correct the rejected operation in the original batch.';
    }
    return schemaGuide;
  }
  // Mixed batches can expose their passive inputs and diagnostics.
  if (!steps.every(step => ['read', 'table', 'data'].includes(String(step.do)))) return listed.length || fileReference || options.length ? guide : undefined;
  const at = steps.findIndex(step => object(step) && step.do === 'data' && Array.isArray(step.return) && step.return.length === 1
    && Array.isArray(step.pipeline) && !step.pipeline.some(op => object(op) && op.id === (step.return as unknown[])[0]));
  if (at >= 0) {
    const { return: _output, ...lastValue } = steps[at] as Record<string, unknown>;
    add('argument_repair', 'return names operation IDs, not final JSON wrapper keys. This checked plan omits the undefined ID and returns the last pipeline value. Review the requested output.',
      steps.map((step, index) => index === at ? lastValue : step));
  }
  if (!options.some(option => option.kind === 'capture_before_data')
    && object(steps[0]) && ['read', 'table'].includes(String(steps[0].do))) add('preflight_read',
    'If the data plan is unfamiliar, capture the original first read/table on its own. Headers are already excluded from table rows. Answer from sufficient values or query the returned data_ref; do not repeat the rejected plan.', [steps[0]]);
  return options.length || listed.length ? guide : undefined;
};
