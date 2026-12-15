import { isDeepStrictEqual } from 'node:util';
import { BROWSER_DATA_REF, browserDataAlias, browserDataOutputName, browserItemReferences, browserLiteralFilter,
  browserRateSelection, namespacedDataAlias, parseBrowserActSteps, type BrowserActStep, type BrowserDataOperation,
  type BrowserDataStep } from '@recued/contracts';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const retainedRef = (value: unknown): value is string => typeof value === 'string' && BROWSER_DATA_REF.test(value);
const plainData = (step: BrowserActStep | undefined): step is BrowserDataStep =>
  step?.do === 'data' && !!step.pipeline?.length && step.return === undefined && step.select === undefined;
const columns = (op: BrowserDataOperation | undefined): string[] | undefined => {
  const names = op?.columns;
  if (op?.transform === 'table.rows' && op.array === undefined && Array.isArray(names) && names.length > 0
    && names.every((name): name is string => typeof name === 'string') && new Set(names).size === names.length) return names;
};
const onDate = (op: BrowserDataOperation | undefined, field: string, date: string) => {
  const predicate = browserLiteralFilter(op);
  return op?.array === undefined && predicate?.field === field && predicate.operator === 'equal' && predicate.value === date;
};

const originalColumns = (op: BrowserDataOperation | undefined, fields: readonly string[], output: string) => {
  const expression = op?.expression;
  return op?.transform === 'map' && op.apply === undefined && op.array === undefined && record(expression)
    && Object.keys(expression).length === fields.length && fields.every(field => {
      const value = expression[field];
      if (field === output) return value === '' || value === null;
      if (typeof value !== 'string') return false;
      const [ref, multiple] = browserItemReferences(value.trim()) ?? [];
      return ref && !multiple && ref.start === 0 && ref.end === value.trim().length && ref.path.length === 1 && ref.path[0] === field;
    });
};

type ReportInput = { quote: string; rates: string };

/** Wire the report to the authored conversions and their dated source picks.
 * Dispatch is available only after the caller checks the observed inputs. */
export function browserDatedCurrencyDraft(steps: readonly BrowserActStep[], date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return;
  const fillIndex = steps.findIndex(step => step.do !== 'data');
  if (fillIndex < 6) return;
  const fill = steps[fillIndex], draft = steps[fillIndex - 1], rates = steps[fillIndex - 2], quotes = steps[fillIndex - 3];
  if (fill?.do !== 'type' || fill.value_path !== undefined || !plainData(draft) || !plainData(rates) || !plainData(quotes)
    || !retainedRef(quotes.source) || !retainedRef(rates.source) || draft.pipeline?.length !== 2 || rates.pipeline?.length !== 2) return;
  const draftName = browserDataOutputName(draft), quoteName = browserDataOutputName(quotes), rateName = browserDataOutputName(rates);
  if (!draftName || !quoteName || !rateName || quoteName === rateName
    || browserDataAlias(namespacedDataAlias(fill.value_from) ?? fill.value_from) !== draftName) return;
  const [project, stringify] = draft.pipeline;
  if (project?.transform !== 'project' || !record(project.object) || Object.keys(project.object).length !== 2
    || !Object.values(project.object).includes('$' + quoteName) || !Object.values(project.object).includes('$' + rateName)
    || stringify?.transform !== 'json_stringify'
    || stringify.input !== undefined && (!project.id || stringify.input !== '$' + project.id)) return;
  const [filter, rateProjection] = rates.pipeline;
  const rateColumns = columns(rateProjection), quoteColumns = columns(quotes.pipeline?.at(-1));
  const dateField = browserLiteralFilter(filter)?.field;
  const appends = quotes.pipeline?.slice(0, -1) ?? [];
  if (!dateField || !onDate(filter, dateField, date) || !rateColumns?.includes(dateField) || !quoteColumns
    || appends.length < 2 || appends.length > 4) return;
  const rawQuotes = appends.map(op => op.transform === 'table.concat' && op.schema === 'strict' && op.array === undefined
    && record(op.other) && Object.keys(op.other).length === 1 && retainedRef(op.other.data_ref) ? op.other.data_ref : undefined);
  if (!rawQuotes.every((ref): ref is string => ref !== undefined) || rawQuotes.includes(quotes.source)
    || new Set(rawQuotes).size !== rawQuotes.length) return;

  const prefix = steps.slice(0, fillIndex - 3);
  const prepared = [...steps.slice(0, fillIndex)];
  const names = new Set(prepared.flatMap(step => step.do === 'data' ? [step.as, ...(step.pipeline?.map(op => op.id) ?? [])] : []));
  const publish = (index: number, step: BrowserDataStep) => {
    const existing = browserDataOutputName(step);
    if (existing) return '$' + existing;
    let name = 'report_input_' + String(index + 1);
    while (names.has(name)) name += '_';
    names.add(name);
    prepared[index] = { ...step, as: name };
    return '$' + name;
  };
  let shape: { output: string; quoteCurrency: string; rateCurrency: string; rateField: string;
    target: string; minorDigits: number } | undefined;
  const inputs: ReportInput[] = [], computed: string[] = [];
  for (const source of rawQuotes) {
    const [converted, other] = prefix.flatMap((step, index) => plainData(step) && step.source === source
      ? [{ step, index }] : []);
    if (!converted || other) return;
    const operations = converted.step.pipeline ?? [];
    const conversion = operations.at(-1), basis = conversion?.rate_basis;
    if (conversion?.transform !== 'currency_convert' || conversion.array !== undefined || operations.length > 2
      || typeof conversion.output_field !== 'string' || !quoteColumns.includes(conversion.output_field)
      || typeof conversion.amount_field !== 'string' || conversion.amount_field === conversion.output_field
      || !quoteColumns.includes(conversion.amount_field)
      || typeof conversion.currency_field !== 'string' || !quoteColumns.includes(conversion.currency_field)
      || !record(basis) || typeof basis.per_currency_field !== 'string' || typeof basis.rate_field !== 'string'
      || !rateColumns.includes(basis.per_currency_field) || !rateColumns.includes(basis.rate_field)
      || typeof conversion.target_currency !== 'string' || conversion.target_currency !== basis.quote_currency
      || typeof conversion.minor_digits !== 'number' || !Array.isArray(conversion.rates) || conversion.rates.length !== 1
      || operations.length === 2 && !originalColumns(operations[0], quoteColumns, conversion.output_field)) return;
    const next = { output: conversion.output_field, quoteCurrency: conversion.currency_field, rateCurrency: basis.per_currency_field,
      rateField: basis.rate_field, target: conversion.target_currency, minorDigits: conversion.minor_digits };
    if (shape && !isDeepStrictEqual(shape, next)) return;
    shape = next;
    const selection = browserRateSelection(conversion.rates[0]);
    if (!selection || typeof selection.source === 'string' || selection.where.length !== 1
      || selection.where[0]?.field !== dateField || selection.where[0]?.value !== date) return;
    const rateSource = selection.source.data_ref;
    if (inputs.some(input => input.rates === rateSource)) return;
    inputs.push({ quote: source, rates: rateSource });
    computed.push(publish(converted.index, converted.step));
  }
  if (!shape || !inputs.some(input => input.rates === rates.source)) return;
  const orderedRates = [rates.source, ...inputs.filter(input => input.rates !== rates.source).map(input => input.rates)];
  const selectedRates: string[] = [];
  for (const source of orderedRates) {
    const [selected, other] = prefix.flatMap((step, index) => plainData(step) && step.source === source
      ? [{ step, index }] : []);
    if (!selected || other) return;
    const [selection, slice, extra] = selected.step.pipeline ?? [];
    if (extra || !onDate(selection, dateField, date)
      || slice && (slice.transform !== 'slice' || slice.start !== 0 || slice.end !== 1 || slice.array !== undefined)) return;
    selectedRates.push(publish(selected.index, selected.step));
  }
  prepared[fillIndex - 3] = { ...quotes, pipeline: [...appends.map((op, index) =>
    ({ ...op, other: { data_ref: computed[index]! } })), quotes.pipeline!.at(-1)!] };
  prepared[fillIndex - 2] = { ...rates, source: selectedRates[0], pipeline: [
    ...selectedRates.slice(1).map<BrowserDataOperation>(data_ref => ({ transform: 'table.concat', schema: 'strict', other: { data_ref } })),
    filter!, rateProjection!,
  ] };
  const checked = parseBrowserActSteps(prepared);
  if (checked.ok) return { steps: checked.steps, inputs, quoteColumns, rateColumns, dateField, ...shape };
}
