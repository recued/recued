import { BROWSER_DATA_REF, isBridgeFormControls, isBridgeFormData, isBrowserDataRanking, isBrowserFieldEvidence, isBrowserInteractionTargets, parseBrowserActSteps,
  type BrowserDataStep, type BrowserFieldEvidence, type BrowserInteractionTarget, type ChatPriorToolCall } from '@recued/contracts';
import { collectionSourceCounts, recoveredCollectionChain } from './bridges/browser-data-store.js';
import { browserSiblingFilterIds } from './bridges/browser-data-flow.js';
import { missingBrowserTableTitles } from './browser-agent-evidence.js';
import { outputFileArtifacts } from './chat-output-files.js';

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const dataRef = (value: unknown): value is string => typeof value === 'string' && BROWSER_DATA_REF.test(value);

type CollectionCountOrigin = { captures: string[]; processed: number; outputKey?: string };
type ObservedLabel = { label: string; kind: 'link' | 'button' | 'field' };
type SourceText = { title?: string; lines: string[]; article?: BrowserFieldEvidence['article'] };
type FormEntry = { name: string; value: string };
type FormSnapshot = { visible_names: string[]; visible_count: number; disabled_names: string[];
  entries: FormEntry[]; visible_entries: FormEntry[]; preview_complete: boolean };
type AbsenceReport = { status: string; missing: string; keys: string[]; gated: string[] };
type BrowserJsonDelivery = {
  guidance: string;
  values: ReadonlyMap<string, unknown>;
  sources: ReadonlyMap<string, Record<string, unknown>>;
  downloads: ReadonlyMap<string, Record<string, unknown> | undefined>;
  forms: ReadonlyMap<string, FormSnapshot | undefined>;
  collectionStops: ReadonlyMap<string, string>;
  collectionCounts: ReadonlyMap<string, CollectionCountOrigin>;
  pageLabels: ReadonlyMap<string, ObservedLabel[]>;
  sourceTexts: ReadonlyMap<string, SourceText | undefined>;
  arrayField?: string;
  objectExample?: Record<string, unknown>;
  namedReturns?: ReadonlyMap<string, string>;
  absenceReport?: AbsenceReport & { missingTableTitles: string[] };
};
type BrowserJsonReview = {
  prompt: string;
  instruction: string;
  output_schema?: Record<string, unknown>;
  timeout_ms?: number;
  apply: (review: unknown) => string;
};
const allowedKey = (key: string): boolean =>
  key.length > 0 && key.length <= 160 && key !== '__proto__' && key !== 'prototype' && key !== 'constructor';
const unavailable = 'The selected browser result was unavailable for JSON delivery.';
const requestsSourceFieldStates = (request: string | undefined): boolean => Boolean(request
  && /\bnull\s+(?:if|when|for)\s+(?:absent|missing)\b/iu.test(request)
  && /\bempty string\s+(?:if|when|for)\s+(?:shown\s+)?(?:blank|empty)\b/iu.test(request));
const requestsGeneratedRecords = (request: string | undefined): boolean => typeof request === 'string'
  && requestsJsonResponse(request) && /\bgenerated\b/iu.test(request);

function labelKind(item: BrowserInteractionTarget): ObservedLabel['kind'] | undefined {
  const role = item.role?.trim().toLowerCase();
  if (role === 'link' || role === 'button') return role;
  if (role && item.tag !== 'input' && item.tag !== 'textarea' && item.tag !== 'select') return;
  if (item.tag === 'a' || item.tag === 'area') return 'link';
  if (item.tag === 'button' || item.tag === 'input' && /^(button|submit|reset|image)$/i.test(item.type ?? '')) return 'button';
  if (['input', 'textarea', 'select'].includes(item.tag)) return 'field';
}

/** Trace a count of one capture or an unfiltered concatenation of distinct captures. */
function collectionCountOrigin(result: Record<string, unknown>, step: BrowserDataStep,
  counts: NonNullable<ReturnType<typeof collectionSourceCounts>>): CollectionCountOrigin | undefined {
  const pipeline = step.pipeline ?? [];
  const first = pipeline[0];
  const input = result.input_source;
  if (!first || !object(input) || input.kind !== 'array' || !dataRef(input.data_ref) || !Array.isArray(result.derived_from)) return;
  const combined = first.transform === 'flatten' && (first.depth === undefined || first.depth === 1) && Array.isArray(first.array);
  const operation = combined ? pipeline[1] : first;
  if (operation?.transform !== 'count' || (operation.input !== undefined && (combined
    ? !first.id || operation.input !== `$${first.id}`
    : operation.input !== '$input'))) return;
  const candidates = combined ? (first.array as unknown[]).map(operand => operand === '$input' ? input.data_ref
    : object(operand) && Object.keys(operand).length === 1 ? operand.data_ref : undefined) : [input.data_ref];
  if (!candidates.every(dataRef) || new Set(candidates).size !== candidates.length
    || candidates.length !== counts.rows_processed_by_window.length
    || !candidates.every(ref => (result.derived_from as unknown[]).includes(ref))) return;
  if (step.return?.length) {
    if (!operation.id || !step.return.includes(operation.id)) return;
    return { captures: candidates, processed: counts.observed_rows, outputKey: operation.id };
  }
  if (pipeline.at(-1) === operation) return { captures: candidates, processed: counts.observed_rows };
}

/** Bind whole label/value lines that the terminal excerpt actually returned. */
function terminalFields(view: unknown): Record<string, { text: string; number?: number }> {
  if (!object(view) || !Array.isArray(view.opening_text) || !Array.isArray(view.closing_text)) return {};
  const labels = new Map<string, string | undefined>();
  for (const line of [...view.opening_text, ...view.closing_text]) {
    if (typeof line !== 'string' || line.length > 112) continue;
    const match = /^([\p{L}][\p{L}\p{N}\p{M} _-]{0,79}):[ \t]+(\S.*)$/u.exec(line);
    const label = match?.[1], text = match?.[2];
    if (label === undefined || text === undefined || !allowedKey(label)) continue;
    labels.set(label, labels.has(label) && labels.get(label) !== text ? undefined : text);
  }
  return Object.fromEntries([...labels].flatMap(([label, text]) => {
    if (text === undefined) return [];
    const number = /^(?:0|-?[1-9]\d*)$/u.test(text) ? Number(text) : NaN;
    return [[label, { text, ...(Number.isSafeInteger(number) ? { number } : {}) }]];
  }));
}

/** These fields identify the browser view already returned in the tool result. */
const location = (view: unknown): Record<string, string> => {
  if (!object(view)) return {};
  const fields: Record<string, string> = {};
  for (const key of ['page', 'url', 'title']) {
    const value = view[key];
    if (typeof value === 'string' && value.length <= 2_048) fields[key] = value;
  }
  return fields;
};

/** The caller supplies only this turn's successful dispatches that survived prompt packing. */
export const browserJsonDelivery = (calls: readonly ChatPriorToolCall[], request?: string,
  latestCallIsCurrent = false): BrowserJsonDelivery | undefined => {
  const values = new Map<string, unknown>();
  const sources = new Map<string, Record<string, unknown>>();
  const latestCall = latestCallIsCurrent ? calls.at(-1) : undefined;
  const finalComputationRefs: string[] = [];
  const downloads = new Map<string, Record<string, unknown> | undefined>();
  const keepDownload = (item: Record<string, unknown>, artifact: ReturnType<typeof outputFileArtifacts>[number] | undefined,
    source: { source_page?: unknown; source_title?: unknown; source_url?: unknown }, address?: unknown): void => {
    if (!artifact || item.filename !== artifact.filename || item.size_bytes !== artifact.size_bytes
      || item.mime_type !== artifact.mime_type) return;
    const page = typeof source.source_page === 'string' && source.source_page.length > 0 ? source.source_page : undefined;
    const fetched = typeof address === 'string' && address.length > 0 && address.length <= 2_048 ? address : undefined;
    if (!page && !fetched) return;
    const receipt = { ...artifact, ...(page ? {
      source_page: page,
      ...(typeof source.source_title === 'string' ? { source_title: source.source_title } : {}),
      ...(typeof source.source_url === 'string' ? { source_url: source.source_url } : {}),
    } : {}), ...(fetched ? { address: fetched } : {}) };
    const prior = downloads.get(artifact.file_ref);
    if (!downloads.has(artifact.file_ref)) downloads.set(artifact.file_ref, receipt);
    else if (JSON.stringify(prior) !== JSON.stringify(receipt)) downloads.set(artifact.file_ref, undefined);
  };
  const forms = new Map<string, FormSnapshot | undefined>();
  const collectionStops = new Map<string, string>();
  const collectionCounts = new Map<string, CollectionCountOrigin>();
  const pageLabels = new Map<string, ObservedLabel[]>();
  const sourceTexts = new Map<string, SourceText | undefined>();
  const sourceFieldsRequested = requestsSourceFieldStates(request);
  const directive = request === undefined ? undefined : singleJsonDirective(request);
  const arrayField = directive === undefined ? undefined : requestedBrowserArrayField(directive);
  const objectExample = directive === undefined ? undefined : browserJsonObjectExample(directive);
  const namedReturns = new Map<string, string>();
  const retainSourceTexts = sourceFieldsRequested || requestsGeneratedRecords(request);
  const absenceReport = request ? requestedAbsenceReport(request) : undefined;
  let missingTableTitles: string[] = [];
  const conflictingLabelPages = new Set<string>();
  let comparisonRef: string | undefined;
  const windows = new Map<string, Record<string, unknown>>();
  let terminalFieldsRef: { data_ref: string; fields: ReturnType<typeof terminalFields> } | undefined;
  let linkedCounts: { data_ref: string; counts: NonNullable<ReturnType<typeof collectionSourceCounts>> } | undefined;
  let collectedRecords: { data_ref: string; path: string[]; rows: number } | undefined;
  let scalarPreviewRef: string | undefined;
  let hasRanking = false;
  let hasBranchValues = false;
  let observation: { data_ref: string; lines: Record<string, string> } | undefined;
  let tableCell: { data_ref: string; path: (string | number)[] } | undefined;
  let tabExample: { data_ref: string; path: ['tabs', number, 'url'] } | undefined;
  const keepForm = (result: Record<string, unknown>) => {
    const captured = { entries: result.entries, complete: result.complete };
    const controls = result.form_controls;
    if (!dataRef(result.data_ref) || result.data_format !== 'form_data' || !isBridgeFormData(captured)
      || !isBridgeFormControls(controls) || !controls.complete || JSON.stringify(captured).length > 12_000) return;
    const names = controls.items.map(item => item.name);
    const enabledNames = new Set(controls.items.filter(item => !item.disabled).map(item => item.name));
    const snapshot = { visible_names: names, visible_count: names.length,
      disabled_names: controls.items.filter(item => item.disabled).map(item => item.name),
      entries: captured.entries, visible_entries: captured.entries.filter(entry => enabledNames.has(entry.name)),
      preview_complete: captured.complete };
    if (!forms.has(result.data_ref)) forms.set(result.data_ref, snapshot);
    else if (JSON.stringify(forms.get(result.data_ref)) !== JSON.stringify(snapshot)) forms.set(result.data_ref, undefined);
  };
  const keepPageLabels = (result: Record<string, unknown>, page: Record<string, string>) => {
    const state = result.read_state;
    const targets = result.interaction_targets;
    const url = page.url;
    if (!page.page || !url || conflictingLabelPages.has(url) || !object(state) || state.source !== 'bridge_read'
      || !object(state.scope) || !['page', 'page_text'].includes(String(state.scope.kind))
      || object(state.context) && state.context.current_for_controls === false
      || !isBrowserInteractionTargets(targets) || targets.scope !== 'page' || !targets.source_complete || !targets.items_complete
      || targets.frame_documents?.length || targets.items.some(item => item.label_truncated || item.frame_path?.length)) return;
    const labels = targets.items.flatMap(item => {
      const kind = labelKind(item);
      return kind && item.label ? [{ kind, label: item.label }] : [];
    });
    if (!labels.length) return;
    const previous = pageLabels.get(url);
    if (previous && JSON.stringify(previous) !== JSON.stringify(labels)) {
      pageLabels.delete(url);
      conflictingLabelPages.add(url);
    } else pageLabels.set(url, labels);
  };
  const keep = (result: unknown, context: Record<string, unknown>, step: BrowserDataStep, finalComputation: boolean) => {
    if (!object(result) || !dataRef(result.data_ref)) return;
    const source: Record<string, unknown> = {};
    const counts = object(result.collection_source_counts) ? collectionSourceCounts(result.sources) : undefined;
    if (counts) {
      source.collection_source_counts = counts;
      if (counts.rows_processed_by_window.length > 1) linkedCounts = { data_ref: result.data_ref, counts };
      const count = collectionCountOrigin(result, step, counts);
      if (count) collectionCounts.set(result.data_ref, count);
    }
    const recovered = recoveredCollectionChain(result.sources, counts);
    const last = step.pipeline?.at(-1);
    const ranking = result.ranking;
    if (result.source_complete === true && !step.return && isBrowserDataRanking(ranking)
      && last?.value_type === 'number' && ['sort', 'min_by', 'max_by'].includes(last.transform)
      && last.field === ranking.field && ranking.order === (last.transform === 'max_by'
        || last.transform === 'sort' && last.direction === 'desc' ? 'max' : 'min')) {
      source.ranking = ranking;
      hasRanking = true;
    }
    if ((result.source_complete === true || recovered) && result.value_omitted !== true && Object.hasOwn(result, 'value')) {
      values.set(result.data_ref, result.value);
      source.value = result.value;
      if (finalComputation && result.source_complete === true) finalComputationRefs.push(result.data_ref);
      const name = step.return?.length === 1 ? step.return[0] : undefined;
      if (objectExample && result.source_complete === true && name !== undefined && object(result.value)
        && Object.keys(result.value).length === 1 && Object.hasOwn(result.value, name)) {
        namedReturns.set(result.data_ref, name);
      }
      if (counts?.terminal_window) {
        const resultArray = object(result.value) ? Object.entries(result.value).find(([key, value]) =>
          allowedKey(key) && Array.isArray(value)) : undefined;
        if (resultArray) collectedRecords = { data_ref: result.data_ref, path: ['value', resultArray[0]],
          rows: (resultArray[1] as unknown[]).length };
        else if (Array.isArray(result.value)) collectedRecords = { data_ref: result.data_ref, path: ['value'], rows: result.value.length };
      }
    }
    if (result.source_complete === true && result.value_omitted !== true && object(result.branch_values)) {
      const returned = result.branch_values;
      const branches = browserSiblingFilterIds(step).flatMap(id =>
        Object.hasOwn(returned, id) && Array.isArray(returned[id]) ? [[id, returned[id]]] : []);
      if (branches.length) {
        source.branch_values = Object.fromEntries(branches);
        hasBranchValues = true;
      }
    }
    if ((result.source_complete === true || recovered) && object(result.scalar_preview)) {
      source.scalar_preview = result.scalar_preview;
      scalarPreviewRef = result.data_ref;
    }
    if (Object.keys(source).length) sources.set(result.data_ref, { ...context, ...source });
  };
  const keepCollection = (result: unknown, attention: unknown) => {
    if (!object(result) || !dataRef(result.data_ref) || !object(result.coverage)
      || !Number.isSafeInteger(result.coverage.items_processed) || Number(result.coverage.items_processed) < 0
      || !Number.isSafeInteger(result.count) || Number(result.count) < 0 || typeof result.complete !== 'boolean') return;
    const fields = result.complete ? terminalFields(result.terminal_view) : {};
    const hasContinuation = !result.complete && (typeof result.next_url === 'string'
      || object(result.continuation) && ['next_window', 'after_recovery'].includes(String(result.continuation.kind)));
    const status = object(attention) && attention.kind === 'partial_collection'
      && attention.data_ref === result.data_ref && attention.status === 'partial' ? attention.status : undefined;
    const stopped = object(result.continuation) ? result.continuation.stopped_view : undefined;
    if (status && object(stopped) && stopped.loading === false && stopped.truncated === false
      && typeof stopped.outline === 'string' && stopped.outline.length <= 1_200) collectionStops.set(result.data_ref, stopped.outline);
    sources.set(result.data_ref, {
      coverage: { items_processed: result.coverage.items_processed },
      count: result.count,
      complete: result.complete,
      ...(typeof result.stop_reason === 'string' ? { stop_reason: result.stop_reason } : {}),
      ...(status ? { status } : {}),
      ...(hasContinuation || result.complete ? { has_continuation: hasContinuation } : {}),
      ...(Object.keys(fields).length ? { terminal_fields: fields } : {}),
    });
    windows.set(result.data_ref, { data_ref: result.data_ref, processed_rows: result.coverage.items_processed,
      retained_rows: result.count, complete: result.complete, ...(status ? { status } : {}),
      ...(hasContinuation ? { has_continuation: true } : {}) });
    if (Object.keys(fields).length) terminalFieldsRef = { data_ref: result.data_ref, fields };
  };
  const keepRead = (result: Record<string, unknown>, context: Record<string, unknown> = {},
    labelPage?: Record<string, string>) => {
    if (!dataRef(result.data_ref) || result.data_source_complete !== true || !object(result.read_state)
      || result.read_state.complete !== true || result.read_state.loading !== false) return;
    const scope = result.read_state.scope;
    if (!object(scope)) return;
    if (labelPage) keepPageLabels(result, labelPage);
    const rendered = typeof result.text === 'string' ? result.text : result.outline;
    if (typeof rendered !== 'string' || rendered.length > 16_000) return;
    const text = rendered.replace(/\n\(End of the (?:selected element|page)\.\)\s*$/u, '');
    const fields = result.field_evidence;
    const lines = text.split('\n');
    const url = typeof result.url === 'string' ? result.url : undefined;
    if (retainSourceTexts && url && typeof result.page === 'string' && (sourceTexts.has(url) || sourceTexts.size < 32)
      && result.read_state.source === 'bridge_read' && scope.kind === 'page_text' && scope.form === 'text'
      && result.read_state.truncated === false && typeof result.text === 'string') {
      const article = isBrowserFieldEvidence(fields) ? fields.article : undefined;
      const source = { title: typeof result.title === 'string' ? result.title : undefined, lines, ...(article ? { article } : {}) };
      if (!sourceTexts.has(url)) sourceTexts.set(url, source);
      else if (JSON.stringify(sourceTexts.get(url)) !== JSON.stringify(source)) sourceTexts.set(url, undefined);
    }
    if (typeof result.text !== 'string' && object(result.outline_plain_lines)) {
      for (const [key, plain] of Object.entries(result.outline_plain_lines)) {
        const index = Number(key);
        if (Number.isSafeInteger(index) && index >= 0 && index < lines.length && typeof plain === 'string') lines[index] = plain;
      }
    }
    sources.set(result.data_ref, { ...context, ...location(result),
      ...(scope.kind === 'element' && scope.form === 'text' ? { value: text } : {}),
      ...(typeof result.text === 'string' ? { text } : {}),
      lines, ...(isBrowserFieldEvidence(fields) && fields.complete
        ? { observed: fields.items.map(item => item.fields.text?.value) } : {}) });
    observation ??= { data_ref: result.data_ref, lines: Object.fromEntries(lines.slice(0, 9).flatMap((line, index) =>
      line.length > 180 ? [] : [[String(index), line]])) };
    if (!tabExample && Array.isArray(context.tabs)) {
      const index = context.tabs.findIndex(tab => object(tab) && typeof tab.url === 'string');
      if (index >= 0) tabExample = { data_ref: result.data_ref, path: ['tabs', index, 'url'] };
    }
  };
  const keepTable = (table: unknown) => {
    if (!object(table) || !dataRef(table.data_ref) || table.data_source_complete !== true
      || table.truncated !== false || table.loading === true || typeof table.page !== 'string'
      || typeof table.url !== 'string') return;
    const visual = object(table.visual_grid) ? table.visual_grid : undefined;
    const { columns, rows } = visual ?? table;
    if (!Array.isArray(columns) || !columns.length || columns.some(column => typeof column !== 'string')
      || !Array.isArray(rows) || rows.some(row => !Array.isArray(row) || row.length !== columns.length
        || row.some(cell => typeof cell !== 'string'))) return;
    const grid = { columns, rows };
    sources.set(table.data_ref, { ...location(table), ...(visual ? { visual_grid: grid } : grid) });
    if (rows.length) tableCell = { data_ref: table.data_ref, path: visual ? ['visual_grid', 'rows', 0, 0] : ['rows', 0, 0] };
  };
  for (const call of calls) {
    const result = call.result;
    if (call.tier !== 2 || call.status !== 'ok' || !object(result) || result.success !== true
      || typeof result.recipe_id !== 'string'
      || !['act-on-web-page', 'inspect-web-page', 'read-web-text', 'read-web-element', 'read-web-table', 'save-web-file'].includes(result.recipe_id)
      || ![`recued-core/${result.recipe_id}`, `kitchen/${result.recipe_id}`].includes(call.tool_name)
      || !object(result.output) || !Array.isArray(result.output.render)) continue;
    if (result.recipe_id === 'save-web-file' && object(call.args)) {
      const artifacts = new Map(outputFileArtifacts(result.output.render).map(file => [file.file_ref, file]));
      const direct = typeof call.args.address === 'string' && call.args.address.trim() !== '';
      const linked = !direct && [call.args.ref, call.args.selector].some(input => typeof input === 'string' && input.trim() !== '');
      for (const section of result.output.render) {
        if (!object(section) || section.type !== 'json' || !object(section.data) || typeof section.data.file_ref !== 'string') continue;
        const item = section.data;
        const view = location(item);
        keepDownload(item, artifacts.get(section.data.file_ref),
          linked ? { source_page: view.page, source_title: view.title, source_url: view.url } : {}, item.address);
      }
      continue;
    }
    if (result.recipe_id !== 'act-on-web-page') {
      for (const section of result.output.render) {
        if (!object(section) || section.type !== 'json' || !object(section.data)) continue;
        if (result.recipe_id === 'read-web-table') keepTable(section.data);
        else keepRead(section.data, {}, location(section.data));
      }
      continue;
    }
    if (!object(call.args)) continue;
    const parsed = parseBrowserActSteps(call.args.steps);
    if (!parsed.ok) continue;
    const onlyReads = parsed.steps.every(step => step.do === 'read');
    const latestReadBatch = absenceReport && onlyReads && call === calls.at(-1);
    const resultUse = call === latestCall && !result.browser_attention && object(result.browser_guidance)
      ? result.browser_guidance.result_use : undefined;
    const completeResultReturned = object(resultUse) && resultUse.value_returned === true
      && resultUse.source_complete === true && resultUse.result_kind === undefined;
    const render = result.output.render;
    if (latestReadBatch) {
      const [section, other] = render.filter(item => object(item) && item.type === 'json');
      if (!other && object(section) && object(section.data)) {
        missingTableTitles = missingBrowserTableTitles(section.data.tabs, parsed.steps.length);
      }
    }
    const artifacts = new Map(outputFileArtifacts(result.output.render).map(file => [file.file_ref, file]));
    for (const section of result.output.render) {
      if (!object(section) || section.type !== 'json' || !object(section.data)) continue;
      const root = section.data;
      const finalDataStep = completeResultReturned && root.done === parsed.steps.length && root.of === parsed.steps.length
        ? parsed.steps.length : undefined;
      const context = { ...location(root), ...(Array.isArray(root.tabs) ? { tabs: root.tabs.map(location) } : {}) };
      if (Array.isArray(root.files)) for (const item of root.files) {
        if (!object(item) || !Number.isSafeInteger(item.step) || typeof item.file_ref !== 'string') continue;
        const step = parsed.steps[Number(item.step) - 1];
        if (step?.do === 'download') {
          keepDownload(item, artifacts.get(item.file_ref), step.address === undefined ? item : {}, item.address);
        } else if (step?.do === 'click' || step?.do === 'press') {
          keepDownload(item, artifacts.get(item.file_ref), item);
        }
      }
      if (Array.isArray(root.data)) for (const item of root.data) {
        if (!object(item) || !Number.isSafeInteger(item.step)) continue;
        const step = parsed.steps[Number(item.step) - 1];
        if (step?.do === 'data') keep(item, context, step, item.step === finalDataStep);
      }
      if (Array.isArray(root.tabs)) for (const tab of root.tabs) {
        if (!object(tab) || !Array.isArray(tab.reads)) continue;
        const tabLocation = location(tab);
        for (const read of tab.reads) {
          if (!object(read) || !Number.isSafeInteger(read.step)) continue;
          const step = parsed.steps[Number(read.step) - 1];
          if (step?.do === 'data') keep(read.data, context, step, read.step === finalDataStep);
          const afterAction = step !== undefined && (
            step.do === 'click' && step.then_read_controlled === true && read.then_read_controlled === true
            || 'then_read' in step && step.then_read !== undefined && read.then_read === step.then_read
          ) && object(read.read_state) && read.read_state.source === 'bridge_read' && read.read_state.truncated === false
            && object(read.read_state.scope) && read.read_state.scope.kind === 'element';
          if (step?.do === 'read' || afterAction) {
            if (step?.do === 'read' && step.data_format === 'form_data') keepForm(read);
            else {
              const captured = location(read);
              const hasOwnDocument = captured.page !== undefined && captured.page !== tabLocation.page
                || captured.url !== undefined && captured.url !== tabLocation.url;
              const owner = hasOwnDocument ? captured : tabLocation;
              keepRead(read, { ...owner, tabs: context.tabs }, onlyReads ? owner : undefined);
            }
          }
          if (step?.do === 'collect') keepCollection(read.collection, result.browser_attention);
          if (step?.do === 'table' && !step.choose) keepTable(read.table);
          const comparison = read.comparison;
          if (step?.do === 'table' && step.choose && object(comparison) && dataRef(comparison.data_ref)
            && comparison.source_complete === true && object(comparison.selection) && comparison.selection.verified === true) {
            const source = {
              ...(comparison.value_omitted !== true && Array.isArray(comparison.value) ? { value: comparison.value } : {}),
              ...(object(comparison.selection.record) ? { selected: comparison.selection.record } : {}),
            };
            if (Object.keys(source).length) {
              sources.set(comparison.data_ref, { ...context, ...source });
              comparisonRef = comparison.data_ref;
            }
          }
        }
      }
    }
  }
  const keptDownloads = [...downloads.values()];
  const exampleDownload = keptDownloads.find(file => typeof file?.source_title === 'string' && typeof file.source_url === 'string')
    ?? keptDownloads.find(file => file !== undefined);
  const formRefs = [...forms].flatMap(([ref, value]) => value ? [ref] : []);
  if (!sources.size && !exampleDownload && !formRefs.length) return undefined;
  const examples: Record<string, unknown> = {};
  if (observation) examples.displayed_value = { data_ref: observation.data_ref, path: ['lines', 0] };
  if (tableCell) examples.displayed_cell = tableCell;
  if (tabExample) examples.location = tabExample;
  const firstWindow = windows.keys().next().value;
  if (firstWindow) examples.processed_rows = { data_ref: firstWindow, path: ['coverage', 'items_processed'] };
  if (linkedCounts) examples.total_processed_rows = { data_ref: linkedCounts.data_ref, path: ['collection_source_counts', 'observed_rows'] };
  if (terminalFieldsRef) {
    const labels = Object.entries(terminalFieldsRef.fields);
    const [label, value] = labels.find(([, item]) => item.number !== undefined) ?? labels[0]!;
    examples.displayed_field = { data_ref: terminalFieldsRef.data_ref, path: ['terminal_fields', label, value.number === undefined ? 'text' : 'number'] };
  }
  if (collectedRecords) examples.collected_records = { data_ref: collectedRecords.data_ref, path: collectedRecords.path };
  if (scalarPreviewRef) examples.computed_scalar = { data_ref: scalarPreviewRef, path: ['scalar_preview', 'Exact preview key'] };
  if (comparisonRef) {
    examples.records = { data_ref: comparisonRef, fields: { answer_key: 'Exact column name' } };
    examples.chosen_record = { data_ref: comparisonRef, path: ['selected'], fields: { answer_key: 'Exact column name' } };
  }
  if (exampleDownload) examples.downloads = { file_records: [{ file_ref: exampleDownload.file_ref }],
    fields: { file_ref: 'file_ref',
      ...(exampleDownload.source_title ? { title: 'source_title' } : {}),
      ...(exampleDownload.source_url ? { url: 'source_url' } : {}),
      ...(exampleDownload.address ? { download_url: 'address' } : {}) } };
  if (formRefs.length) examples.form_states = { form_records: formRefs.slice(-3).map(data_ref => ({ data_ref })),
    fields: { fields: 'visible_names', count: 'visible_count', disabled: 'disabled_names',
      entries: 'visible_entries', complete: 'preview_complete' } };
  const presentationRef = finalComputationRefs.length === 1 ? finalComputationRefs[0] : undefined;
  const presentationValue = presentationRef === undefined ? undefined : values.get(presentationRef);
  const namedReturn = presentationRef === undefined ? undefined : namedReturns.get(presentationRef);
  const namedValue = namedReturn !== undefined && object(presentationValue) ? presentationValue[namedReturn] : undefined;
  const exactBinding = (arrayField !== undefined && Array.isArray(presentationValue)) || (objectExample !== undefined
    && (browserExampleAnswer(presentationValue, objectExample) !== undefined
      || browserExampleAnswer(namedValue, objectExample) !== undefined));
  const presentationOnlyCue = presentationRef !== undefined && !exactBinding && !forms.size && !downloads.size
    && !windows.size && !collectionCounts.size && !comparisonRef && !hasRanking && !hasBranchValues && !absenceReport;
  return { values, sources, downloads, forms, collectionStops, collectionCounts, pageLabels, sourceTexts,
    ...(arrayField === undefined ? {} : { arrayField }),
    ...(objectExample === undefined ? {} : { objectExample, namedReturns }),
    ...(absenceReport && missingTableTitles.length ? { absenceReport: { ...absenceReport, missingTableTitles } } : {}), guidance: [
    ...(formRefs.length ? [
      'Form snapshots carry native field names, disabled fields and the preview returned for each observed state. An incomplete preview can have a complete visible field inventory. Capture any remaining requested state before finishing. Use form_records in the requested order, with the matching data_ref and optional values for authored fields such as a state label. Fields can use visible_names, visible_count, disabled_names, entries, visible_entries and preview_complete.',
      `Retained form snapshots: ${JSON.stringify(formRefs.slice(-4).map(data_ref => {
        const form = forms.get(data_ref)!;
        return { data_ref, names_preview: form.visible_names.slice(0, 8), visible_count: form.visible_count,
          disabled_names_preview: form.disabled_names.slice(0, 8), preview_complete: form.preview_complete };
      }))}.`,
    ] : []),
    ...(windows.size || linkedCounts ? [
      `Collection receipts: ${JSON.stringify({ windows: [...windows.values()].slice(-4),
        ...(linkedCounts ? { linked_windows: { data_ref: linkedCounts.data_ref, ...linkedCounts.counts } } : {}),
        ...(terminalFieldsRef ? { displayed_fields: terminalFieldsRef } : {}),
        ...(collectedRecords ? { returned_records: collectedRecords } : {}) })}.`,
      'Use the recorded counts and any returned data to finish once they cover the request. A transform count covers retained input rows. Raw processed rows, retained rows and a page’s displayed count can differ.',
    ] : []),
    ...(sourceFieldsRequested ? [
      'Put nested records and separately generated fields directly in the response JSON object. Copy source text and ordering from the linked captures. When present, field_evidence.article holds the article heading and body paragraphs. Browser field maps assign literal keys to flat records. Finish with tool_calls empty.',
    ] : [
      presentationOnlyCue
        ? 'When displayed browser results already supply the requested facts, finish now with the requested literal JSON in response and leave tool_calls empty. Apply simple output formatting to those facts directly in response. Use a data binding when the captured value itself is suitable for the answer. Only call tools for an outstanding action, missing evidence, or a needed computation.'
        : 'While requesting more browser reads, keep response empty. Finish with tool_calls empty. Use response for literal JSON or browser_data_fields for the requested object shape with captured values. Records and arrays can contain bindings. {"value":...} preserves a literal at any level.',
    ]),
    ...(sourceFieldsRequested ? [
      'Use null for an absent field and an empty string for a present field with a blank value. A visible label without a value is evidence of a blank field. Use complete scoped HTML or a structured field read when presence is unclear. Copy the source heading separately from the browser tab title.',
    ] : []),
    ...(!sourceFieldsRequested ? [
      'A reference uses data_ref with path and fields when needed. Named computed outputs use ["value", outputName]. Append an index for one record. Omit path only for the entire value. Fields projects that record or every record in the selected array, using exact source field names or {"value":...} literals. For complete text use ["text"] or ["lines", index]. Other paths use the returned evidence keys.',
    ] : []),
    ...(tableCell && !sourceFieldsRequested ? ['For a returned table cell, use ["rows", rowIndex, columnIndex], or ["visual_grid", "rows", rowIndex, columnIndex] for a visual_grid. Indices start at zero.'] : []),
    ...(windows.size || linkedCounts ? ['Bind coverage.items_processed for one window and collection_source_counts.observed_rows for linked windows. Collection count, complete, has_continuation and recorded status are separate fields.'] : []),
    ...(terminalFieldsRef ? ['Bind terminal_fields with the exact displayed label and text or number. Number is available for an unambiguous plain integer.'] : []),
    ...(scalarPreviewRef ? ['Bind an exact named computed value from scalar_preview even when the entire computed result was too large to return.'] : []),
    ...(hasRanking ? ['Use ranking.tied and ranking.match_count on the exact ranked result for its best score. Bind them with ["ranking","tied"] or ["ranking","match_count"].'] : []),
    ...(hasBranchValues ? ['branch_values contains the named sibling filter results that fit. The main value is still the final operation. Bind a shown branch with ["branch_values", its operation ID].'] : []),
    ...(exampleDownload ? ['For a requested download manifest, bind the file_ref, producing view and address to the saved file receipt. Use file_records with each file_ref and optional values for its other observed fields. Supply fields once to project receipt keys into the requested names. Select the requested attachments independently in output_files.'] : []),
    ...(keptDownloads.some(file => file?.address) ? ['A direct download receipt has address for the final fetched file URL. A link-bound receipt can also carry source_url and source_title for the producing page.'] : []),
    ...(observation && !formRefs.length && !(terminalFieldsRef && linkedCounts?.counts.terminal_window)
      ? [`Indexed excerpt of observed lines: ${JSON.stringify(observation)}.`] : []),
    ...(!sourceFieldsRequested && Object.keys(examples).length ? [`Examples of bindings to retained browser values. Use requested keys and observed field names or indexes. ${JSON.stringify({ response: {}, tool_calls: [], browser_data_fields: examples })}.`] : []),
    ...(!sourceFieldsRequested && values.size ? ['For a data step whose complete value already is the entire answer, use {"response":"","events":[],"tool_calls":[],"browser_data_ref":"<data_ref of that result>"}.'
      + (arrayField === undefined ? '' : ` A selected array is delivered in the requested ${JSON.stringify(arrayField)} field.`)] : []),
  ].join(' ') };
};

type LiteralField = { value: unknown };
type FieldMapping = [key: string, source: string | LiteralField];

function literalField(value: unknown): value is LiteralField {
  return object(value) && Object.hasOwn(value, 'value') && Object.keys(value).length === 1;
}

function fieldMapping(fields: unknown, allowLiterals = false): FieldMapping[] | undefined {
  if (!object(fields)) return;
  const entries = Object.entries(fields);
  if (!entries.length || entries.length > 32) return;
  const mapping: FieldMapping[] = [];
  for (const [key, field] of entries) {
    if (!allowedKey(key)) return;
    if ((typeof field === 'string' && allowedKey(field)) || (allowLiterals && literalField(field))) mapping.push([key, field]);
    else return;
  }
  return mapping;
}

function projectRecord(row: unknown, mapping: readonly FieldMapping[]): Record<string, unknown> | undefined {
  if (!object(row)) return;
  const record: Record<string, unknown> = {};
  for (const [key, field] of mapping) {
    const value = typeof field === 'string' ? (Object.hasOwn(row, field) ? row[field] : undefined) : field.value;
    if (value === undefined) return;
    record[key] = value;
  }
  return record;
}

/** Resolve only explicit, bounded references to evidence present in this model request. */
function bindingValue(binding: unknown, sources: BrowserJsonDelivery['sources'], allowLiterals = true): unknown {
  if (!object(binding) || !dataRef(binding.data_ref)
    || Object.keys(binding).some(key => key !== 'data_ref' && key !== 'path' && key !== 'fields')) return undefined;
  const source = sources.get(binding.data_ref);
  if (!source) return undefined;
  const selected = binding.path === undefined ? [] : binding.path;
  if (!Array.isArray(selected)) return undefined;
  const first = selected[0];
  // An empty path selects the retained value. A named output can use a
  // value-relative path when it has no matching envelope field.
  const relative = typeof first === 'string' && !Object.hasOwn(source, first)
    && object(source.value) && Object.hasOwn(source.value, first);
  const path = !selected.length || relative ? ['value', ...selected] : selected;
  if (path.length > 6) return undefined;
  let value: unknown = source;
  for (const part of path) {
    if (Array.isArray(value)) {
      if (typeof part !== 'number' || !Number.isSafeInteger(part) || part < 0 || part >= value.length) return undefined;
      value = value[part];
    } else {
      if (!object(value) || typeof part !== 'string' || !allowedKey(part) || !Object.hasOwn(value, part)) return undefined;
      value = value[part];
    }
  }
  if (binding.fields === undefined) return value;
  const mapping = fieldMapping(binding.fields, allowLiterals);
  if (!mapping) return;
  if (!Array.isArray(value)) return projectRecord(value, mapping);
  const records = value.map(row => projectRecord(row, mapping));
  return records.some(record => record === undefined) ? undefined : records;
}

function referencedRecordsValue(binding: Record<string, unknown>, rowsKey: 'file_records' | 'form_records',
  refKey: 'file_ref' | 'data_ref', records: ReadonlyMap<string, Record<string, unknown> | undefined>): unknown {
  const rows = binding[rowsKey];
  const mapping = fieldMapping(binding.fields);
  if (!mapping || !Array.isArray(rows) || !rows.length || rows.length > 20
    || Object.keys(binding).some(key => key !== rowsKey && key !== 'fields')) return;
  const result = [];
  for (const row of rows) {
    if (!object(row) || Object.keys(row).some(key => key !== refKey && key !== 'values')) return;
    const reference = row[refKey];
    if (typeof reference !== 'string') return;
    const projected = projectRecord(records.get(reference), mapping);
    const values = row.values === undefined ? {} : row.values;
    if (!projected || !object(values)) return;
    const keys = Object.keys(values);
    if (keys.length + mapping.length > 32 || keys.some(key => !allowedKey(key) || Object.hasOwn(projected, key))) return;
    result.push({ ...projected, ...values });
  }
  return result;
}

function browserFieldValue(field: unknown, delivery: BrowserJsonDelivery, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (Array.isArray(field)) {
    const sequence = field.map(item => browserFieldValue(item, delivery, depth + 1));
    return sequence.includes(undefined) ? undefined : sequence;
  }
  if (!object(field)) return field;
  if (literalField(field)) return field.value;
  if (Object.hasOwn(field, 'data_ref')) return bindingValue(field, delivery.sources);
  if (Object.hasOwn(field, 'file_records') && Object.hasOwn(field, 'fields')) {
    return referencedRecordsValue(field, 'file_records', 'file_ref', delivery.downloads);
  }
  if (Object.hasOwn(field, 'form_records') && Object.hasOwn(field, 'fields')) {
    return referencedRecordsValue(field, 'form_records', 'data_ref', delivery.forms);
  }
  const record: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(field)) {
    if (!allowedKey(key)) return undefined;
    const value = browserFieldValue(item, delivery, depth + 1);
    if (value === undefined) return undefined;
    record[key] = value;
  }
  return record;
}

/** Recognize an explicit JSON delivery instruction in the owner's request. */
export const requestsJsonResponse = (message: string): boolean =>
  /(?:^|[.!?\n]\s*)\s*(?:please\s+)?(?:return|reply|respond|output|write|give|provide|answer)\s+(?:(?:me|only|the\s+(?:answer|result|data))\s+)*(?:(?:as|in|with)\s+)?(?:(?:(?:raw|valid|strict)\s+)?json\b|(?:an?|one|a\s+single)\s+(?:(?:raw|valid|strict)\s+)?json\s+(?:object|array|value)\b)/i.test(message);

const OUTPUT_FIELD_NAME = '("[^"\\r\\n]{1,160}"|\\x60[^\\x60\\r\\n]{1,160}\\x60|[a-z_][\\w-]{0,159})';
const NAMED_EMPTY_ARRAY = new RegExp('^(?:please\\s+)?(?:use|return)\\s+an?\\s+empty\\s+'
  + OUTPUT_FIELD_NAME + '\\s+(?:json\\s+)?array$', 'iu');
const OUTPUT_FIELD_ASSIGNMENT = new RegExp('^(?:please\\s+)?(?:set|keep|leave)\\s+(?:the\\s+)?'
  + OUTPUT_FIELD_NAME + '\\s+(?:field\\s+)?(?:to|as)\\s+(.+)$', 'iu');
const EMPTY_ARRAY_VALUE = /^(?:an?\s+empty\s+(?:json\s+)?array|\[\s*\]|\x60\[\s*\]\x60)$/iu;

/** Read complete owner directives outside examples and quoted prose. */
function* ownerJsonSentences(message: string): Iterable<string> {
  let fence: string | undefined;
  const prose = message.split(/\r?\n/u).filter(line => {
    const marker = /^[ \t]*(\x60{3,}|~{3,})(.*)$/u.exec(line);
    if (fence !== undefined) {
      if (marker && marker[1]![0] === fence[0] && marker[1]!.length >= fence.length && !marker[2]!.trim()) fence = undefined;
      return false;
    }
    if (marker) { fence = marker[1]; return false; }
    return !/^[ \t]*>/u.test(line);
  }).join('\n') + '\n.';
  let start = 0;
  // A quoted value may contain punctuation, including complete example instructions.
  const sentences = /"(?:[^"\\]|\\[\s\S])*"|\x60[^\x60]*\x60|“[^”]*”|(?<![\p{L}\p{N}])'[^'\r\n]*'(?![\p{L}\p{N}])|[.!?](?=\s|$)/gu;
  for (const token of prose.matchAll(sentences)) {
    if (token[0].length !== 1) continue;
    const sentence = prose.slice(start, token.index).trim();
    start = token.index + 1;
    if (token[0] !== '?') yield sentence;
  }
}

const outputFieldName = (name: string): string => /^["\x60]/u.test(name) ? name.slice(1, -1) : name;

const SINGLE_ARRAY_OBJECT = new RegExp('^(?:please\\s+)?(?:return|provide|output|give|write)\\s+(?:only\\s+)?'
  + '(?:an?|one|a\\s+single)\\s+(?:valid\\s+|strict\\s+)?json\\s+object\\s+with\\s+(?:an?\\s+|the\\s+)?'
  + OUTPUT_FIELD_NAME + '\\s+(?:array|as\\s+(?:its|the)\\s+only\\s+field)$', 'iu');

/** Single-array responses can use the complete array already retained by the browser. */
function singleJsonDirective(request: string): string | undefined {
  const sentences = [...ownerJsonSentences(request)];
  const [directive, extra] = sentences.filter(requestsJsonResponse);
  if (!directive || extra || sentences.some(sentence => sentence !== directive
    && /\b(?:also include|another field|additional field|top[ -]level)\b/iu.test(sentence))) return;
  return directive;
}

function requestedBrowserArrayField(directive: string): string | undefined {
  const name = SINGLE_ARRAY_OBJECT.exec(directive)?.[1];
  const key = name ? outputFieldName(name) : '';
  return allowedKey(key) ? key : undefined;
}

function browserJsonObjectExample(directive: string): Record<string, unknown> | undefined {
  const match = /\bjson(?:\s+object)?(?:\s+with\s+(?:this|the following)\s+shape)?\s*:\s*(\x60?)(\{[\s\S]*\})\1$/iu.exec(directive);
  const source = match?.[2];
  if (source === undefined || source.length > 4_096) return;
  try {
    const example: unknown = JSON.parse(source);
    if (object(example) && Object.keys(example).length > 0 && Object.keys(example).every(allowedKey)) return example;
  } catch { /* The owner must provide a valid JSON example. */ }
}

function matchesJsonExample(value: unknown, example: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (Array.isArray(example)) {
    if (!Array.isArray(value)) return false;
    if (example.length === 0) return true;
    if (example.length === 1) return value.every(item => matchesJsonExample(item, example[0], depth + 1));
    return value.length === example.length && value.every((item, index) => matchesJsonExample(item, example[index], depth + 1));
  }
  if (object(example)) {
    const keys = Object.keys(example);
    return object(value) && Object.keys(value).length === keys.length
      && keys.every(key => Object.hasOwn(value, key) && matchesJsonExample(value[key], example[key], depth + 1));
  }
  return example === null ? value === null : typeof value === typeof example;
}

/** Reuse the complete value when it fits the requested object, including an array placed under its declared field. */
function browserExampleAnswer(value: unknown, example: Record<string, unknown>): unknown {
  if (matchesJsonExample(value, example)) return value;
  const keys = Object.keys(example);
  if (keys.length !== 1 || !Array.isArray(value) || !Array.isArray(example[keys[0]!])) return;
  const answer = { [keys[0]!]: value };
  if (matchesJsonExample(answer, example)) return answer;
}

function requestedEmptyArrayFields(message: string): string[] {
  const names = new Set<string>(), conflicting = new Set<string>();
  for (const sentence of ownerJsonSentences(message)) {
    const directive = NAMED_EMPTY_ARRAY.exec(sentence);
    const assignment = directive ? null : OUTPUT_FIELD_ASSIGNMENT.exec(sentence);
    const name = directive?.[1] ?? assignment?.[1];
    if (!name) continue;
    const key = outputFieldName(name);
    if (allowedKey(key)) (directive || EMPTY_ARRAY_VALUE.test(assignment![2]!) ? names : conflicting).add(key);
  }
  return [...names].filter(key => !conflicting.has(key));
}

/** Retain exact numerical literals during a structural JSON rewrite. */
function parseBrowserJsonDraft(response: string): unknown {
  const rawJSON = (JSON as typeof JSON & { rawJSON: (source: string) => unknown }).rawJSON;
  return JSON.parse(response, (_key, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' && context?.source !== undefined ? rawJSON(context.source) : value);
}

const ABSENCE_STATUS_FIELDS = new RegExp('^(?:please\\s+)?(?:return|provide|output)\\s+(?:only\\s+)?(?:an?\\s+)?json\\s+object\\s+with\\s+'
  + OUTPUT_FIELD_NAME + '\\s*\\(\\s*match\\s*,\\s*none\\s*,?\\s*or\\s+unverified\\s*\\)\\s*,\\s+(.+)$', 'iu');
const NULL_WITHOUT_ABSENCE_PROOF = /^(?:please\s+)?(?:use|return)\s+null\s+for\s+(?:the\s+)?([a-z][\w-]{0,39})\s+fields?\s+when\s+(?:you\s+)?cannot\s+prove\s+absence$/iu;
const UNAVAILABLE_DETAIL_FIELD = new RegExp('^(?:please\\s+)?use\\s+the\\s+unavailable\\s+[a-z][\\w-]*(?:\\s+[a-z][\\w-]*){0,2}\\s+for\\s+'
  + OUTPUT_FIELD_NAME + ',\\s*or\\s+null\\s+when\\s+all\\s+needed\\s+details\\s+were\\s+seen$', 'iu');

function requestedAbsenceReport(request: string): AbsenceReport | undefined {
  if (request.length > 8_000 || !requestsJsonResponse(request)) return;
  const sentences = [...ownerJsonSentences(request)];
  const matches = (pattern: RegExp) => sentences.map(sentence => pattern.exec(sentence)).filter(match => match !== null);
  const [declaration, otherDeclaration] = matches(ABSENCE_STATUS_FIELDS);
  const [nullRule, otherRule] = matches(NULL_WITHOUT_ABSENCE_PROOF);
  const [detail, otherDetail] = matches(UNAVAILABLE_DETAIL_FIELD);
  if (!declaration || otherDeclaration || !nullRule || otherRule || !detail || otherDetail) return;
  const status = outputFieldName(declaration[1]!);
  const missing = outputFieldName(detail[1]!);
  const keys = [status, ...declaration[2]!.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu).map(outputFieldName)];
  if (keys.length > 32 || new Set(keys).size !== keys.length || missing === status || !keys.includes(missing)
    || keys.some(key => !allowedKey(key) || !/^[\p{L}_][\p{L}\p{N}_-]*$/u.test(key))) return;
  const group = nullRule[1]!.toLowerCase();
  const gated = keys.filter(key => key !== status && key !== missing && key.toLowerCase().split(/[_-]/u).includes(group));
  const targets = [status, missing, ...gated];
  if (gated.length && !matches(OUTPUT_FIELD_ASSIGNMENT).some(match => targets.includes(outputFieldName(match[1]!)))) {
    return { status, missing, keys, gated };
  }
}

/** Apply the declared absence prerequisite to a report that already names a
 * missing required detail, corroborated by the current browser read batch. */
export function reconcileBrowserAbsenceReport(response: string, delivery: BrowserJsonDelivery): string {
  const report = delivery.absenceReport;
  if (!report || response.length > 16_000) return response;
  try {
    const draft = parseBrowserJsonDraft(response);
    if (!object(draft) || Object.keys(draft).length !== report.keys.length || !report.keys.every(key => Object.hasOwn(draft, key))) return response;
    const status = draft[report.status], missing = draft[report.missing];
    if ((status !== 'none' && status !== 'unverified') || typeof missing !== 'string' || !report.missingTableTitles.includes(missing)) return response;
    if (status === 'unverified' && report.gated.every(key => draft[key] === null)) return response;
    draft[report.status] = 'unverified';
    for (const key of report.gated) draft[key] = null;
    return JSON.stringify(draft);
  } catch { return response; }
}

/** A named owner literal is independent of any browser facts in the draft. */
export function reconcileBrowserNamedEmptyArrays(message: string, response: string): string {
  if (message.length + response.length > 24_000 || !requestsJsonResponse(message)) return response;
  const fields = requestedEmptyArrayFields(message);
  if (!fields.length || fields.length > 32) return response;
  try {
    const draft = parseBrowserJsonDraft(response);
    if (!object(draft)) return response;
    let changed = false;
    for (const key of fields) {
      if (!Object.hasOwn(draft, key)) continue;
      const value = draft[key];
      if (value !== null && (!Array.isArray(value) || !value.length)) continue;
      draft[key] = [];
      changed = true;
    }
    return changed ? JSON.stringify(draft) : response;
  } catch { return response; }
}

const DISPLAYED_ORDER = 'in\\s+(?:the\\s+)?(?:displayed|display|page|document)\\s+order';
const ORDERED_FIELD = new RegExp('^(?:please\\s+)?(?:keep|return|list|report|order|arrange)\\s+(?:the\\s+)?'
  + OUTPUT_FIELD_NAME + '\\s+' + DISPLAYED_ORDER + '$', 'iu');
const ORDERED_ARRAY = new RegExp('^' + OUTPUT_FIELD_NAME + '\\s+is\\s+an?\\s+(?:json\\s+)?(?:array|list)'
  + '(?:\\s+of\\s+(?:\\{[\\p{L}\\p{N}_\\s,-]{1,320}\\}|records?|rows?|items?|objects?))?'
  + '\\s+' + DISPLAYED_ORDER + '(?=$|\\s*,\\s*' + OUTPUT_FIELD_NAME + '\\s+is\\b)', 'iu');
const OTHER_FIELD_ORDER = new RegExp('^(?:please\\s+)?(?:sort|rank|order|arrange|keep|list|report|return)\\s+(?:the\\s+)?'
  + OUTPUT_FIELD_NAME + '\\s+(?:by|in)\\s+.+$', 'iu');

const tableFieldWords = (label: string): string => label.normalize('NFKC').replace(/([\p{Ll}\p{Nd}])(\p{Lu})/gu, '$1 $2')
  .toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

function tableColumnPositions(fields: string[], headers: string[]): number[] | undefined {
  const labels = headers.map(tableFieldWords);
  const columns = fields.map(field => {
    const wanted = tableFieldWords(field);
    if (!wanted) return -1;
    const exact = labels.flatMap((label, i) => label === wanted ? [i] : []);
    const matches = exact.length ? exact : labels.flatMap((label, i) =>
      (' ' + label + ' ').includes(' ' + wanted + ' ') ? [i] : []);
    return matches.length === 1 ? matches[0]! : -1;
  });
  if (!columns.includes(-1) && new Set(columns).size === fields.length) return columns;
}

/** Map each answer row to one exact displayed row, then order the answer indices. */
function displayedTablePermutation(list: Record<string, unknown>[], fields: string[], source: Record<string, unknown>): number[] | undefined {
  const grid = object(source.visual_grid) ? source.visual_grid : source;
  const { columns, rows } = grid;
  if (!Array.isArray(columns) || !columns.every(header => typeof header === 'string')
    || !Array.isArray(rows) || rows.length < list.length) return;
  const positions = tableColumnPositions(fields, columns);
  if (!positions) return;
  const observed = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== columns.length) return;
    const signature = JSON.stringify(positions.map(position => row[position]));
    observed.set(signature, observed.has(signature) ? -1 : index);
  }
  const indices = list.map(row => observed.get(JSON.stringify(fields.map(field => row[field]))) ?? -1);
  if (indices.includes(-1) || new Set(indices).size !== list.length) return;
  return indices.map((_, index) => index).sort((a, b) => indices[a]! - indices[b]!);
}

/** Reorder only a requested list whose records all match observed table rows.
 * Compatible captures must agree on the complete permutation. */
export function reconcileBrowserDisplayedOrder(message: string, response: string, delivery: BrowserJsonDelivery): string {
  if (message.length + response.length > 24_000 || !requestsJsonResponse(message)) return response;
  const keys = new Set<string>(), conflicting = new Set<string>();
  for (const sentence of ownerJsonSentences(message)) {
    const request = ORDERED_FIELD.exec(sentence) ?? ORDERED_ARRAY.exec(sentence);
    const directive = request ?? OTHER_FIELD_ORDER.exec(sentence);
    if (directive?.[1]) (request ? keys : conflicting).add(outputFieldName(directive[1]));
  }
  if (!keys.size || keys.size > 16) return response;
  try {
    const draft = parseBrowserJsonDraft(response);
    if (!object(draft)) return response;
    let changed = false;
    for (const key of keys) {
      if (!allowedKey(key) || conflicting.has(key) || !Object.hasOwn(draft, key)) continue;
      const list = draft[key];
      if (!Array.isArray(list) || list.length < 2 || !list.every(object)) continue;
      const fields = Object.keys(list[0]!);
      if (!fields.length || fields.length > 32 || fields.some(field => !allowedKey(field))
        || list.some(row => Object.keys(row).length !== fields.length
          || fields.some(field => !Object.hasOwn(row, field) || typeof row[field] !== 'string'))) continue;
      const observed = new Map<string, number[]>();
      for (const source of delivery.sources.values()) {
        const order = displayedTablePermutation(list, fields, source);
        if (order) observed.set(order.join(','), order);
      }
      const [order] = observed.values();
      if (observed.size !== 1 || !order || order.every((index, position) => index === position)) continue;
      draft[key] = order.map(index => list[index]);
      changed = true;
    }
    return changed ? JSON.stringify(draft) : response;
  } catch { return response; }
}

const BROWSER_JSON_VALUE_REVIEW = 'Check browser_json_draft against explicit JSON value requirements in user_message. '
  + 'Evaluate each conditional rule using the values in the corresponding draft record. '
  + 'Return only an object like {"changes":[{"path":["items",0,"value"],"value":null}]}. '
  + 'Changes may swap an existing null and an empty array when the request explicitly requires the other value. '
  + 'Keep every fact, key, and list position. If no swaps are required, return {"changes":[]}.';

const emptyValue = (value: unknown): value is null | [] =>
  value === null || Array.isArray(value) && value.length === 0;

function jsonField(draft: unknown, path: readonly unknown[]): { row: Record<string, unknown>; key: string } | undefined {
  if (!path.length || path.length > 8) return;
  let value = draft;
  for (const part of path.slice(0, -1)) {
    if (Array.isArray(value) && typeof part === 'number' && Number.isSafeInteger(part)
      && part >= 0 && part < value.length) value = value[part];
    else if (object(value) && typeof part === 'string' && allowedKey(part) && Object.hasOwn(value, part)) value = value[part];
    else return;
  }
  const key = path.at(-1);
  if (object(value) && typeof key === 'string' && allowedKey(key) && Object.hasOwn(value, key)) return { row: value, key };
}

const fieldWords = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);

const sourceFieldKey = (key: string) => fieldWords(key).filter(Boolean).join(' ');
function labeledSourceValue(segment: string): [string, string] | undefined {
  const match = /^([\p{L}][\p{L}\p{N}\p{M} _-]{0,79}):[ \t]*(.*)$/u.exec(segment);
  if (match) return [sourceFieldKey(match[1]!), match[2]!];
}

function browserSourcePages(sourceTexts: BrowserJsonDelivery['sourceTexts']) {
  return [...sourceTexts].flatMap(([address, page]) => {
    try { return [{ address, path: new URL(address).pathname, page }]; }
    catch { return []; }
  });
}

/** Apply an explicit blank/absent convention to linked source objects. A
 * populated peer establishes the label and its metadata anchor. Every change
 * uses a uniquely matched, complete text capture of the record's own page. */
export function reconcileBrowserSourceFields(message: string, response: string, delivery: BrowserJsonDelivery): string {
  if (!requestsSourceFieldStates(message) || !delivery.sourceTexts.size || response.length > 24_000) return response;
  let draft: unknown;
  try { draft = JSON.parse(response); } catch { return response; }
  if (!object(draft) || !Array.isArray(draft.records) || draft.records.length > 32) return response;
  const pages = browserSourcePages(delivery.sourceTexts);
  const records = draft.records.flatMap(item => {
    if (!object(item) || !object(item.source)) return [];
    const source = item.source;
    const matches = pages.filter(page => typeof source.url === 'string' ? page.address === source.url
      : typeof source.path === 'string' && page.path === source.path);
    const page = matches.length === 1 ? matches[0]!.page : undefined;
    if (!page) return [];
    const lines = page.lines.map(line => line.split(/\s+[·|]\s+/u));
    const metadata = lines.flatMap(([prefix, ...segments]) => {
      if (!prefix) return [];
      const anchors = Object.entries(source).filter(([key, value]) =>
        !['path', 'url', 'title'].includes(key) && value === prefix);
      if (anchors.length !== 1) return [];
      const fields = segments.flatMap(segment => {
        const parsed = labeledSourceValue(segment);
        return parsed ? [parsed] : [];
      });
      return [{ anchor: anchors[0]![0], fields }];
    });
    return [{ source, page, metadata, shownFields: new Set(lines.flatMap(segments =>
      segments.map(segment => labeledSourceValue(segment)?.[0]).filter(Boolean))) }];
  });
  let changed = false;
  for (const record of records) {
    const { source, page, metadata, shownFields } = record;
    if (typeof page.title === 'string' && source.title === page.title
      && !/\b(?:tab|document|HTML) title\b/iu.test(message)) {
      const headings = new Set(page.lines.flatMap(line => /^#{1,6}\s+(.+)$/u.exec(line)?.[1] ?? []));
      const [headline, site, extra] = page.title.split(/\s+[·|–—]\s+/u);
      if (headline && site && !extra && headings.has(headline) && headings.has(site) && !headings.has(page.title)) {
        source.title = headline;
        changed = true;
      }
    }
    const reportedParagraphs = source.paragraphs;
    if (page.article && source.title === page.article.heading && /\bbody paragraphs?\b/iu.test(message)
      && Array.isArray(reportedParagraphs) && reportedParagraphs.length > page.article.paragraphs.length
      && page.article.paragraphs.every((paragraph, index) => reportedParagraphs[index] === paragraph)
      && reportedParagraphs.slice(page.article.paragraphs.length).every(paragraph => page.lines.includes(paragraph))) {
      source.paragraphs = page.article.paragraphs;
      changed = true;
    }
    for (const [key, value] of Object.entries(source)) {
      if (value !== null && value !== '') continue;
      const name = sourceFieldKey(key);
      if (!name) continue;
      const peerAnchors = new Set(records.filter(peer => peer !== record).flatMap(peer => {
        const peerValue = peer.source[key];
        if (typeof peerValue !== 'string' || !peerValue) return [];
        return peer.metadata.filter(item => item.fields.some(([label, shown]) => label === name && shown === peerValue))
          .map(item => item.anchor);
      }));
      const matching = metadata.filter(item => peerAnchors.has(item.anchor));
      if (peerAnchors.size !== 1 || matching.length !== 1) continue;
      const observed = matching[0]!.fields.filter(([label]) => label === name);
      if (observed.length > 1 || !observed.length && shownFields.has(name)) continue;
      const visible = observed[0]?.[1] ?? null;
      if (visible !== value) {
        source[key] = visible;
        changed = true;
      }
    }
  }
  return changed ? JSON.stringify(draft) : response;
}

const formEntrySignature = (entries: readonly FormEntry[]) => JSON.stringify(
  entries.map(entry => JSON.stringify([entry.name, entry.value])).sort());
const formNameSignature = (names: readonly string[]) => JSON.stringify([...names].sort());

/** A report can copy display labels even when asked for native field names.
 * A unique captured preview can ground a same-size inventory. An explicitly
 * disabled entry may be excluded when the remaining entries then match that
 * same preview exactly. */
export function reconcileBrowserFormInventories(message: string, response: string, delivery: BrowserJsonDelivery): string {
  if (!delivery.forms.size || message.length + response.length > 16_000
    || !/\bform\b/i.test(message) || !/\bvisible\b/i.test(message) || !/\b(?:field|control)\s+names\b/i.test(message)
    || /\b(?:field|control)\s+labels\b/i.test(message)
    || /\b(?:exclude|skip|omit|ignore|do not use)\s+(?:the\s+)?(?:(?:native|html)\s+)?(?:field|control)\s+names\b/i.test(message)) return response;
  const forms = [...delivery.forms.values()].filter((form): form is FormSnapshot => form !== undefined);
  const fields = new Set(['visible', 'visible fields', 'visible names', 'visible field names', 'field names']);
  const disabled = new Set(['disabled', 'disabled fields', 'disabled names', 'disabled field names', 'visible disabled field names']);
  let changed = false;
  const visit = (value: unknown, depth: number): void => {
    if (depth > 8) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!object(value)) return;
    const pairs = Object.entries(value).filter(([key]) => allowedKey(key));
    const anchors = pairs.flatMap(([key, entries]) => {
      const candidate = { entries, complete: false };
      return isBridgeFormData(candidate) && candidate.entries.length ? [{ key, entries: candidate.entries }] : [];
    });
    if (anchors.length === 1) {
      const { key, entries } = anchors[0]!;
      const findList = (keys: ReadonlySet<string>) => {
        const candidates: Array<{ name: string; names: string[] }> = [];
        for (const [name, list] of pairs) if (keys.has(fieldWords(name).join(' '))
          && Array.isArray(list) && list.every(item => typeof item === 'string')) candidates.push({ name, names: list });
        return candidates.length === 1 ? candidates[0] : undefined;
      };
      const visible = findList(fields);
      const disabledList = findList(disabled);
      if (visible) {
        const exact = formEntrySignature(entries);
        const visiblePreview = /\b(?:visible\s+entries|visible\s+fields)\b/i.test(message)
          && ['visible entries', 'entries', 'preview entries', 'native entries'].includes(fieldWords(key).join(' '));
        const matching = forms.flatMap(form => {
          if (visible.names.length !== form.visible_count) return [];
          const captured = formEntrySignature(form.visible_entries);
          if (exact === captured || exact === formEntrySignature(form.entries)) return [{ form, entries }];
          if (!visiblePreview || !disabledList || disabledList.names.length !== form.disabled_names.length) return [];
          const kept = entries.filter(entry => !form.disabled_names.includes(entry.name)
            || form.visible_entries.some(observed => observed.name === entry.name));
          return kept.length < entries.length && formEntrySignature(kept) === captured ? [{ form, entries: kept }] : [];
        });
        if (matching.length === 1) {
          const match = matching[0]!;
          const replace = (list: { name: string; names: string[] }, names: string[]) => {
            if (formNameSignature(list.names) === formNameSignature(names)) return;
            value[list.name] = names;
            changed = true;
          };
          replace(visible, match.form.visible_names);
          if (disabledList && disabledList.names.length === match.form.disabled_names.length) {
            replace(disabledList, match.form.disabled_names);
          }
          if (match.entries !== entries) {
            value[key] = match.entries;
            changed = true;
          }
        }
      }
    }
    for (const [, item] of pairs) visit(item, depth + 1);
  };
  try {
    const draft: unknown = JSON.parse(response);
    visit(draft, 0);
    return changed ? JSON.stringify(draft) : response;
  } catch { return response; }
}

/** Apply an explicit visible-label type restriction to an already grounded
 * list. Require every requested label and account for each excluded label in
 * the same page's capture. Preserve the reported order and all other fields. */
export function reconcileBrowserLabelLists(message: string, response: string, delivery: BrowserJsonDelivery): string {
  if (!delivery.pageLabels.size || message.length + response.length > 16_000) return response;
  const requested = message.split(/(?<=[.!?])\s+|\n/u).flatMap(sentence => {
    if (!/^\s*(?:please\s+)?(?:for\s+each\s+[^,]+,\s*)?(?:report|list|return|extract|include|give|provide)\s/i.test(sentence)
      || /\b(?:except|excluding|other than|without|unless|omit|never|not)\b/i.test(sentence)) return [];
    const named = /\bvisible\s+(links?|buttons?)(?:\s+and\s+(links?|buttons?))?\s+labels?\s+in\s+(?:page|document|dom)\s+order[.!?]?\s*$/i.exec(sentence);
    return named ? [named] : [];
  });
  if (requested.length !== 1) return response;
  const kinds = new Set(requested[0]!.slice(1).flatMap(kind => kind ? [kind.toLowerCase().replace(/s$/, '')] : []));
  let changed = false;
  const visit = (value: unknown, depth: number): void => {
    if (depth > 8) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!object(value)) return;
    const entries = Object.entries(value);
    const urls = new Set(entries.flatMap(([key, item]) => typeof item === 'string'
      && fieldWords(key).some(word => word === 'url' || word === 'address') ? [item] : []));
    const url = urls.size === 1 ? urls.values().next().value : undefined;
    const labels = url ? delivery.pageLabels.get(url) : undefined;
    if (labels) {
      const required = labels.filter(item => kinds.has(item.kind)).map(item => item.label);
      const excluded = labels.filter(item => !kinds.has(item.kind)).map(item => item.label);
      const expected = [...required].sort();
      const candidates = entries.flatMap(([key, list]) => {
        if (!required.length || !excluded.length || !allowedKey(key) || !Array.isArray(list)
          || list.length > labels.length || !list.every(label => typeof label === 'string')) return [];
        const remaining = labels.map(item => item.label);
        for (const label of list) {
          const index = remaining.indexOf(label);
          if (index < 0) return [];
          remaining.splice(index, 1);
        }
        const selected = list.filter(label => required.includes(label) || !excluded.includes(label));
        return selected.length === expected.length && [...selected].sort().every((label, index) => label === expected[index])
          ? [{ key, list, selected }] : [];
      });
      const candidate = candidates.length === 1 ? candidates[0] : undefined;
      if (candidate && candidate.selected.length < candidate.list.length) {
        value[candidate.key] = candidate.selected;
        changed = true;
      }
    }
    for (const [, item] of entries) visit(item, depth + 1);
  };
  try {
    const draft: unknown = JSON.parse(response);
    visit(draft, 0);
    return changed ? JSON.stringify(draft) : response;
  } catch { return response; }
}

/** Use an isolated formatting check when the owner requests both representations. */
export const browserJsonValueReview = (message: string, response: string): string | undefined => {
  if (message.length + response.length > 16_000 || !/\bnull\b/i.test(message)
    || !/(?:\bempty\s+(?:JSON\s+)?arrays?\b|\[\s*\])/i.test(message)) return;
  try {
    const draft: unknown = JSON.parse(response);
    if (!object(draft) && !Array.isArray(draft)) return;
    const pending: unknown[] = [draft];
    while (pending.length) {
      const value = pending.pop();
      if (emptyValue(value)) return JSON.stringify({ user_message: message, browser_json_draft: draft });
      if (value && typeof value === 'object') pending.push(...Object.values(value));
    }
  } catch { /* Keep the original response if it cannot be reviewed. */ }
};

/** Apply the entire proposal or keep the original. Existing facts are immutable. */
export const applyBrowserJsonValueReview = (response: string, review: unknown): string => {
  if (!object(review) || !Array.isArray(review.changes) || !review.changes.length || review.changes.length > 32) return response;
  const seen = new Set<string>();
  try {
    const draft: unknown = JSON.parse(response);
    for (const change of review.changes) {
      if (!object(change) || !Array.isArray(change.path) || !emptyValue(change.value)) return response;
      const field = jsonField(draft, change.path);
      if (!field || !emptyValue(field.row[field.key])
        || (field.row[field.key] === null) === (change.value === null)) return response;
      const signature = JSON.stringify(change.path);
      if (seen.has(signature)) return response;
      seen.add(signature);
      field.row[field.key] = change.value;
    }
    return JSON.stringify(draft);
  } catch { return response; }
};

type SourceTitle = { index: number; path: (string | number)[]; file_ref: string; source_title: string };

/** Offer exact titles only for records naming one verified, selected file. */
function offeredSourceTitles(answer: unknown, selected: ReadonlySet<string>,
  downloads: BrowserJsonDelivery['downloads']): SourceTitle[] {
  const titles: SourceTitle[] = [];
  const visit = (value: unknown, path: (number | string)[]): void => {
    if (path.length >= 8 || titles.length > 20) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, [...path, index]));
      return;
    }
    if (!object(value)) return;
    const entries = Object.entries(value).filter(([key]) => allowedKey(key));
    const refs = [...new Set(entries.flatMap(([, item]) =>
      typeof item === 'string' && selected.has(item) && downloads.has(item) ? [item] : []))];
    const ref = refs.length === 1 ? refs[0] : undefined;
    const title = ref !== undefined ? downloads.get(ref)?.source_title : undefined;
    for (const [key, item] of entries) {
      const fieldPath = [...path, key];
      if (ref !== undefined && typeof title === 'string' && title.trim().length > 0
        && typeof item === 'string' && item !== ref && item !== title && item.includes(title)) {
        titles.push({ index: titles.length, path: fieldPath, file_ref: ref, source_title: title });
      }
      visit(item, fieldPath);
    }
  };
  visit(answer, []);
  return titles.length <= 20 ? titles : [];
}

/** Author the requested generated text against each uniquely bound article.
 * Keep the source record and its position from the completed response. */
function browserGeneratedArticleReview(message: string, response: string, delivery: BrowserJsonDelivery): BrowserJsonReview | undefined {
  if (!requestsGeneratedRecords(message) || !delivery.sourceTexts.size || message.length + response.length > 16_000) return;
  let draft: unknown;
  try { draft = JSON.parse(response); } catch { return; }
  if (!object(draft) || !Array.isArray(draft.records) || !draft.records.length || draft.records.length > 8) return;

  const pages = browserSourcePages(delivery.sourceTexts);
  const records = draft.records;
  const bound = new Set<string>();
  const articles: { index: number; fields: string[]; source: { title: string; paragraphs: string[] } }[] = [];
  for (const [index, record] of records.entries()) {
    if (!object(record) || !object(record.source) || !object(record.generated)) return;
    const { source, generated } = record;
    const fields = Object.keys(generated);
    if (!fields.length || fields.length > 8 || fields.some(name => !allowedKey(name) || typeof generated[name] !== 'string')) return;

    const [match, ambiguous] = pages.filter(page => typeof source.url === 'string' ? page.address === source.url
      : typeof source.path === 'string' && page.path === source.path);
    if (!match?.page || ambiguous || bound.has(match.address) || typeof source.title !== 'string'
      || (typeof source.path === 'string' && source.path !== match.path)) return;
    const article = match.page.article;
    if (!article || (source.title !== article.heading && source.title !== match.page.title)
      || (source.paragraphs !== undefined && JSON.stringify(source.paragraphs) !== JSON.stringify(article.paragraphs))) return;
    bound.add(match.address);
    articles.push({ index, fields, source: { title: article.heading, paragraphs: article.paragraphs } });
  }
  const prompt = JSON.stringify({ user_message: message, browser_json_draft: { records: articles } });
  if (prompt.length > 16_000) return;
  return {
    prompt,
    instruction: 'Complete the generated fields requested in user_message for each indexed source article. '
      + 'Use the heading and the body of the matching article as evidence. Apply any choices specified by the owner. '
      + 'Return JSON with generated_records, an array such as [{"index":0,"generated":{"field":"value"}}]. '
      + 'Use the exact field names supplied for each index, and keep the generated fields as text. '
      + 'Omit a record when its article cannot support the requested value.',
    apply: review => {
      if (!object(review) || !Array.isArray(review.generated_records) || review.generated_records.length !== records.length) return response;
      const replacements = new Map<number, Record<string, unknown>>();
      for (const row of review.generated_records) {
        if (!object(row) || typeof row.index !== 'number' || !Number.isInteger(row.index) || !object(row.generated)
          || replacements.has(row.index) || Object.keys(row).some(key => key !== 'index' && key !== 'generated')) return response;
        const requested = articles[row.index]?.fields;
        const generated = row.generated;
        if (!requested || Object.keys(generated).length !== requested.length || requested.some(key => {
          const value = generated[key];
          return !Object.hasOwn(generated, key) || typeof value !== 'string' || !value.trim() || value.length > 2_000;
        })) return response;
        replacements.set(row.index, generated);
      }
      return JSON.stringify({ ...draft, records: records.map((record, index) => ({ ...record, generated: replacements.get(index) })) });
    },
  };
}

export function browserJsonAnswerReview(message: string, response: string, delivery: BrowserJsonDelivery,
  outputFiles: readonly string[] = []): BrowserJsonReview | undefined {
  const values = browserJsonValueReview(message, response);
  const applyValues = (draft: string, review: unknown) => values ? applyBrowserJsonValueReview(draft, review) : draft;
  if (delivery.downloads.size && outputFiles.length && message.length + response.length <= 16_000) {
    try {
      const answer: unknown = JSON.parse(response);
      const source_titles = offeredSourceTitles(answer, new Set(outputFiles), delivery.downloads);
      if (source_titles.length) return {
        prompt: JSON.stringify({ user_message: message, browser_json_draft: { answer, source_titles } }),
        instruction: 'Check the requested meaning of the offered fields in the JSON draft. '
          + 'Each source_titles entry offers the exact producing page title for that file. '
          + 'Return {"use_source_titles":[0]} with indexes whose fields must contain the producing page title itself. '
          + 'Keep text the owner requested to combine with a title. Keep all other fields and facts. Return {"use_source_titles":[]} when no edits are needed.'
          + (values ? ' Also check the explicit null and empty array rules in answer. Include changes, an array of '
            + '{"path":["items",0,"value"],"value":null} edits swapping existing null and empty arrays only.' : ''),
        apply: review => {
          const indexes = object(review) ? review.use_source_titles : undefined;
          if (!Array.isArray(indexes) || !indexes.length || indexes.length > source_titles.length
            || new Set(indexes).size !== indexes.length || indexes.some(index => !Number.isSafeInteger(index)
              || index < 0 || index >= source_titles.length)) return applyValues(response, review);
          const draft = structuredClone(answer);
          for (const index of indexes) {
            const title = source_titles[index]!;
            const field = jsonField(draft, title.path)!;
            field.row[field.key] = title.source_title;
          }
          return applyValues(JSON.stringify(draft), review);
        },
      };
    } catch { /* The ordinary review can still examine an eligible draft. */ }
  }
  return values ? { prompt: values, instruction: BROWSER_JSON_VALUE_REVIEW, apply: review => applyValues(response, review) }
    : browserGeneratedArticleReview(message, response, delivery);
}

const REPORT_KEYS = /^(?:please\s+)?(?:return|provide|output|give|write)\s+(?:only\s+)?(?:an?\s+)?(?:strict\s+)?json\s+object\s+with\s+(?:the\s+)?keys?\s+(.+)$/iu;

function namedReportKeys(message: string): string[] | undefined {
  const lists = [...ownerJsonSentences(message)].flatMap(sentence => {
    const named = REPORT_KEYS.exec(sentence)?.[1];
    if (named === undefined) return [];
    const fields = named.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu).map(outputFieldName);
    return fields.length && fields.length <= 32 && new Set(fields).size === fields.length
      && fields.every(key => allowedKey(key) && /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(key)) ? [fields] : [];
  });
  if (lists.length === 1) return lists[0];
}

const LITERAL_REPORT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['response'],
  properties: { response: { type: 'string' } },
};

function bindingReportSources(authored: Record<string, unknown>, sources: BrowserJsonDelivery['sources']) {
  const selected = new Set<string>();
  let malformed = false, unavailableRef = false;
  const visit = (value: unknown, depth: number) => {
    if (depth > 8 || literalField(value)) return;
    if (object(value) && Object.hasOwn(value, 'data_ref')) {
      if (!dataRef(value.data_ref) || !sources.has(value.data_ref)) unavailableRef = true;
      else selected.add(value.data_ref);
      malformed ||= Object.keys(value).some(key => !['data_ref', 'path', 'fields'].includes(key))
        || value.fields !== undefined && !fieldMapping(value.fields, true);
    }
    if (Array.isArray(value) || object(value)) {
      for (const child of Object.values(value)) visit(child, depth + 1);
    }
  };
  visit(authored, 0);
  if (!malformed || unavailableRef || !selected.size || selected.size > 12) return;

  const captures = new Map<string, unknown>();
  let budget = 6_400;
  const ordered = [...sources].sort(([left], [right]) => Number(selected.has(right)) - Number(selected.has(left)));
  for (const [reference, source] of ordered) {
    const grid = object(source.visual_grid) ? source.visual_grid : source;
    const data = Array.isArray(grid.columns) && Array.isArray(grid.rows) ? { columns: grid.columns, rows: grid.rows }
      : Object.hasOwn(source, 'value') ? { value: source.value }
      : typeof source.text === 'string' ? { text: source.text }
      : Array.isArray(source.lines) ? { lines: source.lines } : undefined;
    const capture = data && { ...(typeof source.title === 'string' ? { title: source.title } : {}), ...data };
    const key = capture && JSON.stringify(capture);
    if (key && captures.has(key)) continue;
    if (key && key.length <= 1_250 && key.length <= budget && captures.size < 16) {
      captures.set(key, capture);
      budget -= key.length + 1;
    } else if (selected.has(reference)) return;
  }
  if (captures.size) return [...captures.values()];
}

function reportValuesObserved(value: unknown, text: string[], allowNull: boolean, depth = 0): boolean {
  if (depth > 8) return false;
  if (value === null) return allowNull;
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && text.some(source => source.includes(String(value)));
  if (typeof value === 'string') return value === '' || text.some(source => source.includes(value));
  if (Array.isArray(value)) return value.every(item => reportValuesObserved(item, text, allowNull, depth + 1));
  return object(value) && Object.entries(value).every(([key, item]) =>
    allowedKey(key) && reportValuesObserved(item, text, allowNull, depth + 1));
}

/** Reauthor a failed projection on an explicitly named report, using only
 * complete captures already shipped to this model turn. */
export function browserJsonLiteralReportRepair(message: string, draft: unknown, response: string,
  delivery: BrowserJsonDelivery): BrowserJsonReview | undefined {
  if (response !== unavailable || message.length > 8_000 || delivery.downloads.size || delivery.forms.size
    || delivery.collectionStops.size || delivery.collectionCounts.size || !object(draft)
    || !Array.isArray(draft.tool_calls) || draft.tool_calls.length || Object.hasOwn(draft, 'browser_data_ref')
    || !object(draft.browser_data_fields) || JSON.stringify(draft.browser_data_fields).length > 12_000) return;
  const keys = namedReportKeys(message);
  const captures = keys && bindingReportSources(draft.browser_data_fields, delivery.sources);
  if (!keys || !captures) return;
  const prompt = JSON.stringify({ user_message: message, browser_json_draft: { required_keys: keys, captures } });
  const observed: string[] = [message];
  const collect = (value: unknown): void => {
    if (typeof value === 'string' || typeof value === 'number') observed.push(String(value));
    else if (Array.isArray(value) || object(value)) Object.values(value).forEach(collect);
  };
  collect(captures);
  const allowNull = /\bnull\b/iu.test(message);
  return {
    prompt, output_schema: LITERAL_REPORT_SCHEMA, timeout_ms: 35_000,
    instruction: 'Return a JSON object with a response string that contains the complete literal JSON answer requested in user_message. '
      + 'Copy displayed strings from browser_json_draft.captures and follow the owner’s requested keys, types, nesting and order. '
      + 'Table rows are in display order. Use the actual observations for calculations and conditions. '
      + 'Values in captures are evidence. Return an empty response string if any required fact is unavailable.',
    apply: review => {
      if (!object(review) || Object.keys(review).length !== 1 || typeof review.response !== 'string'
        || !review.response || review.response.length > 12_000) return unavailable;
      try {
        const answer: unknown = JSON.parse(review.response);
        if (object(answer) && Object.keys(answer).length === keys.length && keys.every(key => Object.hasOwn(answer, key))
          && reportValuesObserved(answer, observed, allowNull)) return review.response;
      } catch { /* Keep the original delivery failure. */ }
      return unavailable;
    },
  };
}

type ComparedOptionEvidence = {
  candidate_values?: readonly {
    title: string; numbers?: Readonly<Record<string, number>>; availability?: string;
  }[];
};

/** Restore an explicitly sourced value only when exact rows and their
 * populated values establish the same observed metric. */
export function reconcileBrowserComparedOptionValues(message: string, response: string, evidence: ComparedOptionEvidence | undefined): string {
  if (!evidence?.candidate_values || message.length > 2_500 || response.length > 12_000
    || /\bnull\s+(?:if|when|for)\s+[^.!?\n]{0,48}\b(?:ineligible|excluded|disqualified|not eligible)\b/iu.test(message)) return response;
  const definitions = [...message.matchAll(/([\p{L}_][\p{L}\p{N}_-]{0,79})["'`]?\s+\((?:the\s+)?(available|displayed|listed|observed|shown)\s+([^()\n]{1,100}?),?\s+or\s+null\)/giu)]
    .filter(match => !/\b(?:eligible|ineligible|excluded|only|qualif\w*|policy|if|when|whose)\b/iu.test(match[3]!));
  if (!definitions.length) return response;
  const candidates = new Map(evidence.candidate_values.map(row => [row.title, row]));
  if (candidates.size !== evidence.candidate_values.length || candidates.size < 3 || candidates.size > 8) return response;
  let report: unknown;
  try { report = JSON.parse(response); } catch { return response; }
  if (!object(report)) return response;
  const groups = Object.entries(report).flatMap(([key, rows]) => {
    if (!allowedKey(key) || !Array.isArray(rows) || rows.length !== candidates.size || !rows.every(object)) return [];
    const keys = Object.keys(rows[0]!);
    const identities = keys.filter(field => allowedKey(field)
      && new Set(rows.map(row => row[field])).size === rows.length
      && rows.every(row => typeof row[field] === 'string' && candidates.has(row[field])));
    const [identity, other] = identities;
    if (identity === undefined || other !== undefined) return [];
    const observed = rows.map(row => candidates.get(row[identity] as string)!);
    return keys.flatMap(field => {
      const [definition, duplicate] = definitions.filter(match => match[1] === field);
      if (!allowedKey(field) || !definition || duplicate || !rows.some(row => row[field] === null)) return [];
      const supplied = rows.flatMap((row, index) => typeof row[field] === 'number' ? [{ value: row[field], observed: observed[index]! }] : []);
      if (supplied.length < 2 || rows.some(row => row[field] !== null && typeof row[field] !== 'number')) return [];
      const [metric, alternate] = Object.keys(supplied[0]!.observed.numbers ?? {}).filter(label =>
        supplied.every(({ value, observed: candidate }) => candidate.numbers?.[label] === value));
      if (metric === undefined || alternate !== undefined) return [];
      const needsAvailability = definition[2]!.toLowerCase() === 'available';
      const corrections = observed.flatMap((candidate, index) => {
        const value = candidate.numbers?.[metric];
        if (rows[index]![field] !== null || value === undefined || !Number.isFinite(value)
          || needsAvailability && !/^(?:available|in stock)$/iu.test(candidate.availability?.trim() ?? '')) return [];
        return [{ index, value }];
      });
      return corrections.length ? [{ key, rows, field, corrections }] : [];
    });
  });
  const [group, ambiguous] = groups;
  if (!group || ambiguous) return response;
  const { key, rows, field, corrections } = group;
  const values = new Map(corrections.map(({ index, value }) => [index, value]));
  return JSON.stringify({ ...report, [key]: rows.map((row, index) => values.has(index)
    ? { ...row, [field]: values.get(index) } : row) });
}

/** A reference typo must not require another browser action to recover. */
export function browserJsonBindingRepair(message: string, draft: unknown, delivery: BrowserJsonDelivery):
  BrowserJsonReview | undefined {
  if (!object(draft) || !Array.isArray(draft.tool_calls) || draft.tool_calls.length
    || !object(draft.browser_data_fields) || Object.hasOwn(draft, 'browser_data_ref')) return;
  const authored = draft.browser_data_fields;
  const unresolved = Object.entries(authored).filter(([, item]) =>
    object(item) && Object.hasOwn(item, 'data_ref') && bindingValue(item, delivery.sources) === undefined);
  if (!unresolved.length || unresolved.length > 8) return;
  const citations = [...delivery.sources].flatMap(([data_ref, source]) => {
    if (!object(source.coverage) && !object(source.collection_source_counts)) return [];
    const { value, tabs: _tabs, ...metadata } = source;
    const stopped_view = delivery.collectionStops.get(data_ref);
    const value_shape = Array.isArray(value)
      ? { rows: value.length, fields: object(value[0]) ? Object.keys(value[0]).slice(0, 16) : [] }
      : object(value) ? { fields: Object.keys(value).slice(0, 16) } : undefined;
    return [{ data_ref, ...metadata, ...(value_shape ? { value_shape } : {}), ...(stopped_view ? { stopped_view } : {}) }];
  });
  const reads = [...new Set(unresolved.map(([, item]) => (item as Record<string, unknown>).data_ref))].flatMap(data_ref => {
    if (typeof data_ref !== 'string') return [];
    const source = delivery.sources.get(data_ref);
    if (!source || !Array.isArray(source.lines)) return [];
    return [{ data_ref, available_keys: ['lines', ...(typeof source.text === 'string' ? ['text'] : [])],
      line_count: source.lines.length }];
  });
  const computed = unresolved.flatMap(([key, item]) => {
    if (!object(item) || !dataRef(item.data_ref)) return [];
    const value = delivery.values.get(item.data_ref);
    if (!object(value)) return [];
    const outputs = Object.entries(value).filter(([name]) => allowedKey(name)).slice(0, 16)
      .map(([name, value]) => {
        const record = Array.isArray(value) ? value[0] : value;
        return { path: ['value', name], kind: Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value,
          ...(Array.isArray(value) ? { rows: value.length } : {}),
          ...(object(record) ? { fields: Object.keys(record).filter(allowedKey).slice(0, 16) } : {}) };
      });
    return outputs.length ? [{ key, data_ref: item.data_ref, outputs }] : [];
  });
  if (!citations.length && !reads.length && !computed.length) return;
  const prompt = JSON.stringify({ user_message: message, unresolved_fields: Object.fromEntries(unresolved),
    collection_evidence: citations, ...(reads.length ? { read_evidence: reads } : {}),
    ...(computed.length ? { computed_evidence: computed } : {}) });
  if (prompt.length > 16_000) return;
  const keys = new Set(unresolved.map(([key]) => key));
  return {
    instruction: 'Repair unresolved JSON fields by returning changes that map each answer key to a recorded data_ref and exact path. '
      + 'Use collection complete for whether the capture reached the end. Use the available text or line paths for a captured read. '
      + (computed.length ? 'For computed_evidence, choose the named output on the same data_ref and return its path. Append an index for a single record. The original field map is kept. ' : '')
      + 'Keep the requested keys and types. Leave a field alone when no reference supplies its value.',
    prompt,
    apply: review => {
      if (!object(review)) return unavailable;
      const wrapped = Object.keys(review).length === 1 ? review.changes : undefined;
      const changes = [wrapped, review].find((candidate): candidate is Record<string, unknown> => {
        if (!object(candidate)) return false;
        const replacements = Object.keys(candidate);
        return replacements.length === keys.size && replacements.every(key => keys.has(key));
      });
      if (!changes) return unavailable;
      const repaired = { ...authored };
      for (const [key, replacement] of Object.entries(changes)) {
        const evidence = computed.find(item => item.key === key);
        if (evidence) {
          if (!object(replacement) || replacement.data_ref !== evidence.data_ref
            || Object.keys(replacement).some(part => part !== 'data_ref' && part !== 'path')) return unavailable;
          const path = replacement.path;
          if (!Array.isArray(path) || path[0] !== 'value'
            || !evidence.outputs.some(item => item.path[1] === path[1])) return unavailable;
          repaired[key] = { ...(authored[key] as Record<string, unknown>), path };
        } else {
          if (bindingValue(replacement, delivery.sources, false) === undefined) return unavailable;
          repaired[key] = replacement;
        }
      }
      const output = serializeJsonResponse({ ...draft, browser_data_fields: repaired }, delivery);
      return object(output) && typeof output.response === 'string' ? output.response : unavailable;
    },
  };
}

/** Offer a different fact from the same receipt when a valid draft may use the wrong meaning. */
export function browserJsonCollectionReview(message: string, draft: unknown, response: string, delivery: BrowserJsonDelivery,
  review?: BrowserJsonReview): BrowserJsonReview | undefined {
  if (!object(draft) || !Array.isArray(draft.tool_calls) || draft.tool_calls.length) return review;
  const captures = [...delivery.sources].flatMap(([data_ref, source]) =>
    object(source.coverage) && typeof source.coverage.items_processed === 'number' && typeof source.count === 'number'
      ? [{ data_ref, processed_rows: source.coverage.items_processed, retained_rows: source.count,
        status: source.status, stop_reason: source.stop_reason }] : []);
  if (!captures.length) return review;
  const choices: Array<{ path: (number | string)[]; data_ref: string; label?: string;
    current: { fact: 'retained_rows' | 'stop_reason' | 'draft_status' | 'displayed_text'; value: number | string };
    offered: { fact: 'processed_rows' | 'capture_status' | 'displayed_number'; value: number | string } }> = [];
  const visit = (value: unknown, path: (number | string)[], ref?: string, bindingPath?: unknown[], row?: Record<string, unknown>) => {
    if (path.length > 8 || choices.length > 8) return;
    if (Array.isArray(value)) {
      if (!ref) for (let index = 0; index < value.length && choices.length <= 8; index++) visit(value[index], [...path, index]);
      return;
    }
    if (object(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (allowedKey(key)) visit(item, [...path, key], ref, bindingPath ? [...bindingPath, key] : undefined, value);
      }
      return;
    }
    const key = path.at(-1);
    if (typeof key !== 'string') return;
    const words = fieldWords(key);
    if (typeof value === 'number' && Number.isSafeInteger(value)) {
      const count = ref === undefined ? undefined : delivery.collectionCounts.get(ref);
      if (count && ref) {
        const actualPath = bindingPath ?? ['value'];
        const fieldMatches = count.outputKey
          ? actualPath.length === 2 && (actualPath[0] === 'value' || actualPath[0] === 'scalar_preview') && actualPath[1] === count.outputKey
          : actualPath.length === 1 && actualPath[0] === 'value';
        if (!fieldMatches) return;
        const linked = captures.filter(capture => count.captures.includes(capture.data_ref));
        if (linked.length === count.captures.length && linked.reduce((sum, capture) => sum + capture.processed_rows, 0) === count.processed
          && linked.reduce((sum, capture) => sum + capture.retained_rows, 0) === value && value !== count.processed) {
          choices.push({ path, data_ref: linked.length === 1 ? linked[0]!.data_ref : ref,
            current: { fact: 'retained_rows', value }, offered: { fact: 'processed_rows', value: count.processed } });
        }
        return;
      }
      const matching = captures.filter(capture => capture.retained_rows === value && capture.processed_rows !== value
        && (ref ? capture.data_ref === ref && bindingPath?.length === 1 && bindingPath[0] === 'count' : words.includes('rows')));
      const selected = matching.length === 1 ? matching[0] : undefined;
      if (selected) choices.push({ path, data_ref: selected.data_ref, current: { fact: 'retained_rows', value },
        offered: { fact: 'processed_rows', value: selected.processed_rows } });
    }
    if (typeof value === 'string') {
      const label = bindingPath?.[1];
      if (ref && bindingPath?.length === 3 && bindingPath[0] === 'terminal_fields' && bindingPath[2] === 'text'
        && typeof label === 'string' && allowedKey(label)) {
        const fields = delivery.sources.get(ref)?.terminal_fields;
        const field = object(fields) && Object.hasOwn(fields, label) ? fields[label] : undefined;
        if (object(field) && field.text === value && typeof field.number === 'number' && Number.isSafeInteger(field.number)) {
          choices.push({ path, data_ref: ref, label, current: { fact: 'displayed_text', value },
            offered: { fact: 'displayed_number', value: field.number } });
          return;
        }
      }
      // A literal status can describe the stopped document. Require the
      // answer record to also identify the capture by an observed row count.
      const rowCounts = !ref && row && words.includes('status') ? Object.entries(row).flatMap(([name, item]) =>
        typeof item === 'number' && fieldWords(name).includes('rows') ? [item] : []) : [];
      const matching = captures.filter(capture => typeof capture.status === 'string'
        && capture.status !== value && (ref ? capture.data_ref === ref && bindingPath?.length === 1 && bindingPath[0] === 'stop_reason'
          && capture.stop_reason === value : words.includes('status')
            && (capture.stop_reason === value || rowCounts.includes(capture.processed_rows))));
      const selected = matching.length === 1 ? matching[0] : undefined;
      if (selected && typeof selected.status === 'string') choices.push({ path, data_ref: selected.data_ref,
        current: { fact: value === selected.stop_reason ? 'stop_reason' : 'draft_status', value },
        offered: { fact: 'capture_status', value: selected.status } });
    }
  };
  if (object(draft.browser_data_fields)) {
    visit(draft.response, []);
    for (const [key, field] of Object.entries(draft.browser_data_fields)) {
      if (!allowedKey(key)) continue;
      if (object(field) && dataRef(field.data_ref)) {
        visit(bindingValue(field, delivery.sources), [key], field.data_ref, Array.isArray(field.path) ? field.path : ['value']);
      } else if (object(field) && Object.hasOwn(field, 'value') && Object.keys(field).length === 1) visit(field.value, [key]);
      else if (!object(field) || !Object.hasOwn(field, 'file_records')) visit(field, [key]);
    }
  } else if (response.length <= 32_000) {
    try {
      const ref = dataRef(draft.browser_data_ref) ? draft.browser_data_ref : undefined;
      visit(JSON.parse(response), [], ref, ref ? ['value'] : undefined);
    } catch { return review; }
  }
  if (!choices.length || choices.length > 8) return review;
  const prompt = JSON.stringify({
    ...(review ? JSON.parse(review.prompt) : { user_message: message }),
    collection_answer_choices: choices.map(({ path, data_ref, label, offered, current }, index) => {
      const stopped_view = current.fact === 'draft_status' ? delivery.collectionStops.get(data_ref) : undefined;
      return { index, path, data_ref, facts: { [offered.fact]: offered.value, [current.fact]: current.value },
        ...(label ? { label } : {}), ...(stopped_view ? { stopped_view } : {}) };
    }),
  });
  if (prompt.length > 16_000) return review;
  return {
    prompt,
    instruction: (review ? review.instruction + ' Also select the facts requested in collection_answer_choices. '
      : 'Select the fact requested for each path in collection_answer_choices. ')
      + 'Choose capture_status for the state of a capture, including when the request just says status before or after a retry. '
      + 'Choose stop_reason when asked for the cause, error or reason why browsing stopped. '
      + 'Keep draft_status only for a requested description of the stopped document when the displayed evidence supports it. '
      + 'Choose processed_rows when the requested count includes repeats, before filters or deduplication. '
      + 'Choose retained_rows when the request is about rows actually kept in the capture. '
      + 'When the displayed label is a quantity and the requested JSON field is a count or numeric measure, choose displayed_number. '
      + 'Choose displayed_text when asked for the exact printed text, a string, or an identifier. '
      + 'Return JSON with collection_facts, an array of {"index":0,"fact":"<listed fact name>"} selections. '
      + 'Omit an index if the request is about a different fact or capture.',
    apply: result => {
      if (!object(result)) return review?.apply(result) ?? response;
      const { collection_facts: selected, ...remaining } = result;
      const answer = review?.apply(remaining) ?? response;
      if (!Array.isArray(selected) || !selected.length || selected.length > choices.length) return answer;
      try {
        const output: unknown = JSON.parse(answer);
        const seen = new Set<number>();
        for (const selection of selected) {
          if (!object(selection) || typeof selection.index !== 'number' || !Number.isSafeInteger(selection.index)
            || seen.has(selection.index)) return answer;
          const choice = choices[selection.index];
          if (!choice || (selection.fact !== choice.current.fact && selection.fact !== choice.offered.fact)) return answer;
          seen.add(selection.index);
          if (selection.fact === choice.current.fact) continue;
          const field = jsonField(output, choice.path);
          if (!field || field.row[field.key] !== choice.current.value) return answer;
          field.row[field.key] = choice.offered.value;
        }
        return JSON.stringify(output);
      } catch { return answer; }
    },
  };
}

/** The final answer may itself be JSON. The delivery envelope still holds text. */
export const serializeJsonResponse = (body: unknown, delivery?: BrowserJsonDelivery): unknown => {
  if (!object(body) || !Array.isArray(body.tool_calls)) return body;
  if (body.tool_calls.length) {
    if (!delivery || body.response === null || typeof body.response !== 'object') return body;
    const readsOnly = body.tool_calls.every(call => {
      if (!object(call) || !object(call.args) || typeof call.tool !== 'string') return false;
      const recipe = /^(?:recued-core|kitchen)\/(act-on-web-page|screenshot-web-page|save-web-screenshot)$/u.exec(call.tool)?.[1];
      if (recipe === 'screenshot-web-page' || recipe === 'save-web-screenshot') {
        const { page, filename } = call.args;
        return typeof page === 'string' && page.trim().length > 0 && !/^https?:/iu.test(page.trim())
          && (recipe === 'screenshot-web-page' || typeof filename === 'string' && filename.trim().length > 0);
      }
      if (recipe !== 'act-on-web-page') return false;
      const batch = parseBrowserActSteps(call.args.steps, { page: call.args.page });
      return batch.ok && batch.steps.every(step => step.do === 'read');
    });
    // Discard a speculative draft while its browser evidence is being gathered.
    // The ordinary dispatch checks still validate every tool argument.
    return readsOnly ? { ...body, response: '' } : body;
  }
  if (delivery && Object.hasOwn(body, 'browser_data_ref') && body.response === '') {
    const { browser_data_ref: selected, browser_data_fields: fields, ...output } = body;
    const value = typeof selected === 'string' ? delivery.values.get(selected) : undefined;
    const name = typeof selected === 'string' ? delivery.namedReturns?.get(selected) : undefined;
    const example = delivery.objectExample;
    const selectedValue = name !== undefined && object(value) ? value[name] : undefined;
    const selectedAnswer = example && selectedValue !== undefined ? browserExampleAnswer(selectedValue, example) : undefined;
    // Some providers also describe the fields of the sole returned operation.
    // Treat that as the same selection only when the full value is preserved.
    const selection = Array.isArray(fields) && fields.length === 1 ? fields[0] : undefined;
    const projection = object(selection) && Object.keys(selection).length === 2
      && Array.isArray(selection.path) && selection.path.length === 1 && selection.path[0] === name
      && Array.isArray(selection.fields) && selection.fields.length > 0 && selection.fields.every(allowedKey)
      && new Set(selection.fields).size === selection.fields.length ? selection.fields as string[] : undefined;
    const namesOperation = selectedAnswer !== undefined && ((literalField(selection) && selection.value === name)
      || (projection !== undefined && Array.isArray(selectedValue) && selectedValue.length > 0 && selectedValue.every(row =>
        object(row) && Object.keys(row).length === projection.length && projection.every(field => Object.hasOwn(row, field)))));
    if (!Object.hasOwn(body, 'browser_data_fields') || namesOperation) {
      const answer = (example ? browserExampleAnswer(value, example) : undefined) ?? selectedAnswer
        ?? (delivery.arrayField !== undefined && Array.isArray(value) ? { [delivery.arrayField]: value } : value);
      try {
        const response = JSON.stringify(answer);
        if (response !== undefined) return { ...output, response };
      } catch { /* Preserve the ordinary unavailable response. */ }
      return { ...output, response: unavailable };
    }
  }
  if (Object.hasOwn(body, 'browser_data_fields')) {
    const { browser_data_fields: requested, ...output } = body;
    const literals = output.response === '' ? {} : output.response;
    if (!delivery || !object(requested) || !object(literals) || Object.hasOwn(output, 'browser_data_ref')) {
      return { ...output, response: unavailable };
    }
    const entries = Object.entries(requested);
    if (!entries.length || entries.length > 32 || entries.some(([key]) => !allowedKey(key) || Object.hasOwn(literals, key))) {
      return { ...output, response: unavailable };
    }
    const bound = entries.map(([key, field]) => [key, browserFieldValue(field, delivery)] as const);
    if (bound.some(([, value]) => value === undefined)) return { ...output, response: unavailable };
    try { return { ...output, response: JSON.stringify({ ...literals, ...Object.fromEntries(bound) }) }; }
    catch { return { ...output, response: unavailable }; }
  }
  if (body.response === null || typeof body.response !== 'object') return body;
  try { return { ...body, response: JSON.stringify(body.response) }; }
  catch { return body; }
};
