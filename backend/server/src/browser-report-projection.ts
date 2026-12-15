import { BROWSER_DATA_REF, browserConcatProjection, browserDataAlias, browserDataOutputName, browserItemReferences,
  browserRowOperands, isBrowserDataLatest, isBrowserJsonRowKey, namespacedDataAlias, parseBrowserActSteps,
  parseBrowserRowExpression, type BrowserActStep, type BrowserDataOperation, type BrowserDataStep } from '@recued/contracts';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const ref = (value: unknown): value is string => typeof value === 'string' && BROWSER_DATA_REF.test(value);
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
const retainedOperand = (value: unknown) => record(value) && Object.keys(value).length === 1 && ref(value.data_ref)
  ? value.data_ref : undefined;
const usableColumns = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 64
  && value.every(column => typeof column === 'string' && column.length > 0 && column.length <= 160)
  && new Set(value).size === value.length;

type ReportInputSchema = { source: string; columns: readonly string[] };
type ReadColumns = (source: string, selected: readonly string[]) => readonly unknown[] | undefined;

function directField(value: unknown) {
  if (typeof value !== 'string') return;
  const text = value.trim(), [path, extra] = browserItemReferences(text) ?? [];
  if (path && !extra && path.start === 0 && path.end === text.length && path.path.length === 1) return path.path[0];
}

function followsSource(pipeline: readonly BrowserDataOperation[], selected: readonly string[], captured: readonly string[]) {
  const output = pipeline.at(-1);
  if (output?.transform !== 'map' || !hasOnly(output, ['transform', 'expression', 'id']) || !record(output.expression)
    || Object.keys(output.expression).length !== selected.length || pipeline.length > 4) return false;
  const expression = output.expression, fields = new Set(captured);
  for (const map of pipeline.slice(0, -1)) {
    if (map.transform !== 'map' || (map.apply !== 'to_number' && map.apply !== 'round')
      || !hasOnly(map, ['transform', 'apply', 'id', 'field', 'output_field', 'format', 'precision'])
      || typeof map.field !== 'string' || !fields.has(map.field) || typeof map.output_field !== 'string'
      || fields.has(map.output_field)) return false;
    fields.add(map.output_field);
  }
  return selected.every(column => {
    const value = expression[column], original = directField(value);
    if (captured.includes(column)) return original === column;
    if (original !== undefined) return fields.has(original);
    if (typeof value !== 'string') return false;
    const parsed = parseBrowserRowExpression(value);
    if (!parsed) return false;
    const operands = browserRowOperands(parsed);
    return operands.some(operand => 'path' in operand)
      && operands.every(operand => 'value' in operand
        || 'path' in operand && operand.path.length === 1 && fields.has(operand.path[0]!));
  });
}

/** An ordered report can accidentally append the original rows after a map
 * added a selected column. Check the same retained source and the unique
 * row-preserving result before preparing a data-only draft. */
export function browserProjectedReportDraft(steps: readonly BrowserActStep[], readColumns: ReadColumns) {
  const at = steps.findIndex(step => step.do !== 'data');
  if (at < 3 || at > 12) return;
  const fill = steps[at], draft = steps[at - 1];
  if (fill?.do !== 'type' || !fill.value_from || fill.value_path !== undefined
    || draft?.do !== 'data' || draft.source !== undefined || draft.pipeline?.length !== 2
    || draft.select !== undefined || draft.return !== undefined) return;
  const output = browserDataOutputName(draft);
  if (!isBrowserDataLatest(fill.value_from)
    && (!output || browserDataAlias(namespacedDataAlias(fill.value_from) ?? fill.value_from) !== output)) return;
  const [project, serialize] = draft.pipeline;
  if (project?.transform !== 'project' || project.expression !== '{{item}}' || !project.id || !record(project.object)
    || !hasOnly(project, ['transform', 'id', 'object', 'expression'])
    || serialize?.transform !== 'json_stringify' || serialize.input !== '$' + project.id
    || !hasOnly(serialize, ['transform', 'input', 'id'])) return;
  const groups = Object.entries(project.object);
  if (!groups.length || groups.length > 4
    || !groups.every(([key, name]) => isBrowserJsonRowKey(key) && browserDataAlias(name) !== undefined)
    || new Set(groups.map(([, name]) => name)).size !== groups.length) return;
  const data = steps.slice(0, at).filter((step): step is BrowserDataStep => step.do === 'data' && !step.classify && !step.describe);
  if (data.length !== at || !ref(data[0]?.source)) return;
  const names = data.map(browserDataOutputName);
  const prepared = [...data];
  const schemas = new Map<string, ReportInputSchema>();
  let first: number | undefined;
  for (const [, name] of groups) {
    const index = names.indexOf(browserDataAlias(name));
    if (index <= 0 || index >= at - 1 || names.indexOf(names[index], index + 1) !== -1) continue;
    const step = data[index]!, pipeline = step.pipeline, source = step.source;
    if (!ref(source) || !pipeline || pipeline.length < 2 || pipeline.length > 6
      || step.select !== undefined || step.return !== undefined) continue;
    const shape = browserConcatProjection(pipeline.slice(-1));
    if (!shape) continue;
    const appends = pipeline.slice(0, -1);
    const operands = [source, ...appends.map(op => op.transform === 'table.concat' && op.schema === 'union'
      && hasOnly(op, ['transform', 'schema', 'other', 'id']) ? retainedOperand(op.other) : undefined)];
    if (operands.some(source => source === undefined) || new Set(operands).size !== operands.length) continue;
    const selected = shape.columns;
    const patches = new Map<number, string>();
    for (const [offset, raw] of operands.entries()) {
      if (!raw) continue;
      const previous = data.slice(0, index).filter(producer => producer.source === raw && producer.pipeline?.length
        && producer.select === undefined && producer.return === undefined);
      if (!previous.length) continue;
      const observed = readColumns(raw, selected);
      if (!usableColumns(observed) || !selected.some(column => observed.includes(column))
        || selected.every(column => observed.includes(column))) continue;
      const candidates = previous.filter(producer => followsSource(producer.pipeline!, selected, observed));
      const [producer, second] = candidates, alias = producer && browserDataOutputName(producer);
      if (!alias || second || names.indexOf(alias) !== names.lastIndexOf(alias) || pipeline.some(op => op.id === alias)) continue;
      patches.set(offset, '$' + alias);
      schemas.set(raw, { source: raw, columns: observed });
    }
    if (!patches.size) continue;
    prepared[index] = { ...step, source: patches.get(0) ?? source, pipeline: [
      ...appends.map((op, i) => {
        const rebound = patches.get(i + 1);
        return rebound ? { ...op, other: rebound } : op;
      }), pipeline.at(-1)!,
    ] };
    first ??= index;
  }
  if (first === undefined) return;
  const parsed = parseBrowserActSteps(prepared);
  if (parsed.ok) return { index: first, steps: parsed.steps, bindings: [...schemas.values()] };
}

export function browserBoundReportProjection(steps: readonly BrowserActStep[], bindings: unknown) {
  if (!Array.isArray(bindings) || !bindings.length || bindings.length > 20) return;
  const schemas = new Map<string, string[]>();
  for (const binding of bindings) {
    if (!record(binding) || !hasOnly(binding, ['source', 'columns']) || !ref(binding.source)
      || !usableColumns(binding.columns) || schemas.has(binding.source)) return;
    schemas.set(binding.source, binding.columns);
  }
  const report = browserProjectedReportDraft(steps, source => schemas.get(source));
  if (report?.bindings.length === schemas.size) return report.steps;
}
