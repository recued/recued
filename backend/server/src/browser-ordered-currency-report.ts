import { BROWSER_DATA_REF, browserConcatProjection, browserDataAlias, browserDataOutputName, browserItemReferences,
  browserLiteralFilter, isBrowserDataLatest, isBrowserJsonRowKey, namespacedDataAlias, parseBrowserActSteps,
  type BrowserActStep, type BrowserDataOperation, type BrowserDataStep } from '@recued/contracts';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const retained = (value: unknown): value is string => typeof value === 'string' && BROWSER_DATA_REF.test(value);
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
const code = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/u.test(value);
const latestSource = (step: BrowserDataStep) => step.source === undefined || isBrowserDataLatest(step.source);
const uniqueOrder = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length >= 3 && value.length <= 5 && value.every(code) && new Set(value).size === value.length;

export function requestedBrowserCurrencyOrder(request: string) {
  if (request.length > 3_000) return;
  const sentences = request.replace(/https?:\/\/[^\s<>]+/giu, url => /[.!?]$/u.exec(url)?.[0] ?? '').split(/[.!?\n]+/u);
  const ordered = /\bin (?:that|this|the listed) order\b/iu;
  const scopes = sentences.flatMap((sentence, i) => {
    if (!/^\s*(?:compare|list|report|record|return)\b/iu.test(sentence)
      || !ordered.test(sentence) && !ordered.test(sentences[i + 1] ?? '')
      || /\b(?:except|skip|exclude|reverse)\b/iu.test(sentence)) return [];
    const currencies = sentence.match(/\b[A-Z]{3}\b/gu);
    return uniqueOrder(currencies) ? [currencies] : [];
  });
  if (scopes.length === 1) return scopes[0];
}

export type OrderedCurrencyScope = { date: string; target: string; order: readonly string[] };
type Evidence = { source: string; currency: string };
type ReadCurrency = (source: string, columns: readonly string[], dateField?: string) => string | undefined;

function exactCopy(expression: unknown, columns: readonly string[]) {
  return record(expression) && Object.keys(expression).length === columns.length && columns.every(column => {
    const value = expression[column];
    if (typeof value !== 'string') return false;
    const text = value.trim(), [ref, other] = browserItemReferences(text) ?? [];
    return ref && !other && ref.start === 0 && ref.end === text.length && ref.path.length === 1 && ref.path[0] === column;
  });
}

const sameOrder = (left: readonly string[] | undefined, right: readonly string[]) =>
  left?.length === right.length && left.every((value, index) => value === right[index]);

const explicitAppend = (step: BrowserDataStep | undefined) => {
  if (!step || !latestSource(step) || step.pipeline?.length !== 1
    || !hasOnly(step, ['do', 'source', 'pipeline', 'as'])) return;
  const op = step.pipeline[0];
  if (op?.transform === 'table.concat' && op.schema === 'union' && hasOnly(op, ['transform', 'schema', 'other', 'id'])
    && record(op.other) && Object.keys(op.other).length === 1 && retained(op.other.data_ref)) return op.other.data_ref;
};

function preparedGroup(step: BrowserDataStep | undefined, columns: readonly string[], dateField: string | undefined, date: string) {
  if (!step || !retained(step.source) || !hasOnly(step, ['do', 'source', 'pipeline', 'as'])) return;
  const output = browserDataOutputName(step);
  const pipeline = step.pipeline;
  if (!output || !pipeline || pipeline.length !== (dateField ? 2 : 1)) return;
  const first = pipeline[0]!;
  if (dateField) {
    const predicate = browserLiteralFilter(first);
    if (predicate?.field !== dateField || predicate.operator !== 'equal' || predicate.value !== date
      || !hasOnly(first, ['transform', 'field', 'operator', 'value', 'id'])
      || !sameOrder(browserConcatProjection(pipeline.slice(1))?.columns, columns)) return;
  } else if (first.transform !== 'map' || !hasOnly(first, ['transform', 'expression', 'id'])
    || !exactCopy(first.expression, columns)) return;
  return { source: step.source, operand: '$' + output };
}

/** Recover a report that seeds an append chain from the same source as one
 * of its explicit operands. Bind distinct inputs in the requested order. */
export function browserOrderedCurrencyDraft(steps: readonly BrowserActStep[], scope: OrderedCurrencyScope, readCurrency: ReadCurrency) {
  const { date, target, order } = scope;
  if (!/^\d{4}-\d\d-\d\d$/u.test(date) || !uniqueOrder(order) || !order.includes(target)) return;
  const fillIndex = steps.findIndex(step => step.do !== 'data');
  if (fillIndex < 6 || fillIndex > 16) return;
  const fill = steps[fillIndex], draft = steps[fillIndex - 1];
  if (fill?.do !== 'type' || !fill.value_from || fill.value_path !== undefined
    || draft?.do !== 'data' || !latestSource(draft) || draft.pipeline?.length !== 2
    || draft.select !== undefined || draft.return !== undefined) return;
  const draftName = browserDataOutputName(draft);
  if (!isBrowserDataLatest(fill.value_from) && (!draftName
    || browserDataAlias(namespacedDataAlias(fill.value_from) ?? fill.value_from) !== draftName)) return;
  const [project, serialize] = draft.pipeline;
  if (project?.transform !== 'project' || !project.id || project.expression !== '{{item}}' || !record(project.object)
    || !hasOnly(project, ['transform', 'id', 'object', 'expression'])
    || serialize?.transform !== 'json_stringify' || serialize.input !== '$' + project.id
    || !hasOnly(serialize, ['transform', 'input', 'id'])) return;
  const groups = Object.entries(project.object);
  if (groups.length !== 2 || !groups.every(([key, alias]) => isBrowserJsonRowKey(key) && browserDataAlias(alias))) return;
  const prefix = steps.slice(0, fillIndex).filter((step): step is BrowserDataStep => step.do === 'data' && !step.classify && !step.describe);
  if (prefix.length !== fillIndex || !retained(prefix[0]?.source)) return;
  const publications = prefix.map(step => [browserDataOutputName(step), step.pipeline?.at(-1)?.id]);
  const resolved = new Map<number, BrowserDataStep>();
  const removed = new Set<number>(), removedNames = new Set<string>(), evidence: Evidence[] = [];
  let dated = 0;
  for (const [, alias] of groups) {
    const name = browserDataAlias(alias)!;
    const indexes = publications.flatMap((ids, index) => ids.includes(name) ? [index] : []);
    const [index] = indexes;
    if (indexes.length !== 1 || index === undefined || index >= fillIndex - 1) return;
    const rows = prefix[index]!, rowPlan = rows.pipeline;
    if (!rowPlan || !latestSource(rows) || !hasOnly(rows, ['do', 'source', 'pipeline', 'as'])
      || rowPlan.length < 1 || rowPlan.length > 2) return;
    const projection = rowPlan.at(-1)!;
    const columns = browserConcatProjection([projection])?.columns;
    if (!columns?.includes('Currency')) return;
    const predicate = rowPlan.length === 2 ? browserLiteralFilter(rowPlan[0]) : undefined;
    if (rowPlan.length === 2 && (!predicate || predicate.operator !== 'equal' || predicate.value !== date
      || !columns.includes(predicate.field) || !hasOnly(rowPlan[0]!, ['transform', 'field', 'operator', 'value', 'id']))) return;
    if (predicate) dated++;

    const appends: string[] = [];
    let start = index;
    for (let append = explicitAppend(prefix[start - 1]); append; append = explicitAppend(prefix[start - 1])) {
      appends.unshift(append);
      start--;
    }
    if (appends.length < 1 || appends.length > 4 || new Set(appends).size !== appends.length
      || prefix[start - 1]?.source !== appends[0]) return;
    const prior = new Map<string, string>();
    for (let i = start - 1; i >= 0; i--) {
      const source = preparedGroup(prefix[i], columns, predicate?.field, date);
      if (!source) break;
      if (prior.has(source.source) || publications.filter(ids => ids.includes(source.operand.slice(1))).length !== 1) return;
      prior.set(source.source, source.operand);
    }
    if (!prior.has(appends[0]!) || predicate && (prior.size !== appends.length || appends.some(source => !prior.has(source)))) return;
    const sources = [...new Set([...appends, ...prior.keys()])];
    const wanted = predicate ? order.filter(currency => currency !== target) : order;
    if (sources.length !== wanted.length) return;
    const sorted = new Map<string, string>();
    for (const source of sources) {
      const currency = readCurrency(source, columns, predicate?.field);
      if (!currency || !wanted.includes(currency) || sorted.has(currency)
        || evidence.some(item => item.source === source)) return;
      sorted.set(currency, prior.get(source) ?? source);
      evidence.push({ source, currency });
    }
    const operands = wanted.map(currency => sorted.get(currency)!);
    const join: BrowserDataOperation = { transform: 'flatten', depth: 1, array: operands.map(source =>
      retained(source) ? { data_ref: source } : source), ...(predicate && projection.id ? { id: projection.id } : {}) };
    resolved.set(index, { ...rows, source: operands[0], pipeline: predicate ? [join] : [join, projection] });
    for (let i = start; i < index; i++) {
      removed.add(i);
      for (const name of publications[i]!) if (name) removedNames.add(name);
    }
  }
  if (dated !== 1 || resolved.size !== groups.length || [...resolved.keys()].some(index => removed.has(index))) return;
  const prepared = prefix.flatMap((step, index) => removed.has(index) ? [] : [resolved.get(index) ?? step]);
  const serialized = JSON.stringify(prepared);
  if ([...removedNames].some(name => serialized.includes('$' + name) || serialized.includes('data:' + name))) return;
  const parsed = parseBrowserActSteps(prepared);
  if (parsed.ok) return { index: Math.min(...removed), steps: parsed.steps, evidence };
}

export function browserBoundOrderedCurrencyDraft(steps: readonly BrowserActStep[], scope: OrderedCurrencyScope, evidence: unknown) {
  if (!Array.isArray(evidence) || evidence.length < 2 || evidence.length > 9) return;
  const known = new Map<string, string>();
  for (const item of evidence) {
    if (!record(item) || !hasOnly(item, ['source', 'currency']) || !retained(item.source)
      || !code(item.currency) || known.has(item.source)) return;
    known.set(item.source, item.currency);
  }
  const draft = browserOrderedCurrencyDraft(steps, scope, source => known.get(source));
  if (draft?.evidence.length === known.size) return draft.steps;
}
