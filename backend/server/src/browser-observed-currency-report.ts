import { isDeepStrictEqual } from 'node:util';
import { BROWSER_DATA_REF, BROWSER_OBSERVED_NUMBER_FORMAT, browserDataAlias, browserDataOutputName, browserItemReferences,
  browserLiteralFilter, browserRateSelection, isBrowserDataLatest, isBrowserJsonRowGroups, isBrowserNumberFormat,
  isBrowserObservedNumberFormat, isBrowserPositionalColumns, namespacedDataAlias, parseBrowserActSteps, parseBrowserRowExpression,
  type BrowserActStep, type BrowserDataOperation, type BrowserDataStep, type BrowserJsonRowGroup, type BrowserNumberFormat,
  type BrowserRowBranch, type BrowserRowValueExpression } from '@recued/contracts';
import { convertBrowserCurrency, observedBrowserRateBasis, type BrowserRateBasis } from './bridges/browser-data-currency.js';
import { browserFormattedAmount } from './bridges/browser-data-numeric.js';

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const retained = (value: unknown): value is string => typeof value === 'string' && BROWSER_DATA_REF.test(value);
const dataStep = (step: BrowserActStep | undefined): step is BrowserDataStep =>
  step?.do === 'data' && !!step.pipeline?.length && step.return === undefined && step.select === undefined;

/** Scope a cents calculation to an explicit output currency and unit. */
export function requestedBrowserCents(request: string) {
  if (request.length > 3_000 || /\b(?:truncat\w*|round\s+(?:up|down)|markup|surcharge|discount|tax(?:es)?)\b/iu.test(request)) return;
  const targets = [...request.replace(/https?:\/\/[^\s<>]+/giu, '').matchAll(
    /\b(?:report|record|return|express)\s+([A-Z]{3})(?:\s+[\p{L}-]+){0,4}?\s+in\s+(?:(?:integer|whole)\s+)?cents\b/giu)];
  if (targets.length === 1) return targets[0]?.[1]?.toUpperCase();
}

const statedCents = (value: unknown): number | undefined => {
  const literal = typeof value === 'string' && /^-?\d+$/u.test(value) ? Number(value) : value;
  if (typeof literal === 'number' && Number.isSafeInteger(literal)) return literal;
  if (typeof value !== 'string') return;
  const rounded = /^\{\{\s*Math\.round\(\s*(-?\d+(?:\.\d+)?)\s*\*\s*(?:(\d+(?:\.\d+)?)\s*\*\s*)?100\s*\)\s*\}\}$/u.exec(value);
  if (!rounded) return;
  const cents = Math.round(Number(rounded[1]) * Number(rounded[2] ?? '1') * 100);
  if (Number.isSafeInteger(cents)) return cents;
};

const copiesField = (value: unknown, field: string): boolean => {
  if (typeof value !== 'string') return false;
  const text = value.trim(), [ref, extra] = browserItemReferences(text) ?? [];
  return !!ref && !extra && ref.start === 0 && ref.end === text.length && ref.path.length === 1 && ref.path[0] === field;
};

type QuoteRow = { source: string; index: number; map: BrowserDataOperation; expression: Record<string, unknown>;
  cents?: number; declaredFormat?: BrowserNumberFormat; declaredRate?: string; repairsFormat?: boolean; onlyCurrency?: string };
type RateRows = { source: string; field: string; index: number; literal?: Record<string, unknown>; declaredBasis?: unknown; rateColumn?: string };
export type CurrencyScope = { date: string; target: string; order?: readonly string[] };
type RateBindings = { basis: BrowserRateBasis; sources: readonly (string | null)[]; groups: readonly BrowserJsonRowGroup[] };
type Column = { columns: readonly unknown[]; values: readonly string[]; source_refs?: readonly string[] };
type ReadColumn = (data_ref: string, field: string) => Column | undefined;
type ReadBuilder = (ref: string, page?: string) => BrowserJsonRowGroup[] | undefined;

function currencyDraftDestination(steps: readonly BrowserActStep[], branched = false) {
  const fillIndex = steps.findIndex(step => step.do !== 'data');
  if (fillIndex < 4 || fillIndex > (branched ? 14 : 8)) return;
  const fill = steps[fillIndex], draft = steps[fillIndex - 1];
  if (fill?.do !== 'type' || !fill.ref || fill.url !== undefined || !dataStep(draft) || draft.source !== undefined
    || !draft.pipeline || draft.pipeline.length < 2) return;
  const output = browserDataOutputName(draft);
  if (!isBrowserDataLatest(fill.value_from) && (!output || browserDataAlias(namespacedDataAlias(fill.value_from) ?? fill.value_from) !== output)) return;
  const [project, serialize] = draft.pipeline.slice(-2);
  if (project?.transform !== 'project' || !object(project.object) || serialize?.transform !== 'json_stringify'
    || serialize.input !== undefined && (!project.id || serialize.input !== '$' + project.id)) return;
  if (fill.value_path !== undefined && (!branched || !serialize.id || !isDeepStrictEqual(fill.value_path, [serialize.id]))) return;
  const entries = Object.entries(project.object);
  const [firstGroup, secondGroup, extra] = entries;
  if (!firstGroup || !secondGroup || extra) return;
  return { fillIndex, fillRef: fill.ref, fillPage: fill.page, draft, project, serialize, firstGroup, secondGroup,
    assembly: draft.pipeline.slice(0, -2) };
}

function quoteProjection(map: BrowserDataOperation | undefined, target: string) {
  const expression = map?.expression;
  if (map?.transform !== 'map' || map.array !== undefined || map.apply !== undefined || !object(expression)) return;
  const fields = Object.keys(expression).sort();
  const centsField = new RegExp('^(?:(?:Reference|Converted|Equivalent) )?' + target + ' cents$', 'iu');
  const outputs = fields.filter(field => centsField.test(field));
  const amounts = fields.filter(field => /^(?:(?:displayed|quoted|local(?:ized)?) )?(?:price|amount)$/iu.test(field));
  const currencies = fields.filter(field => /^currency$/iu.test(field));
  if (outputs.length !== 1 || amounts.length !== 1 || currencies.length !== 1) return;
  const output = outputs[0]!;
  if (fields.every(field => field === output || copiesField(expression[field], field))) return {
    map, expression, shape: { amount: amounts[0]!, currency: currencies[0]!, output, fields },
  };
}

/** Recover independently selected tables when an authored projection uses
 * constant amounts in place of the observed row's minor units. */
function constantCurrencyDraft(steps: readonly BrowserActStep[], { date, target }: CurrencyScope) {
  const destination = currencyDraftDestination(steps);
  if (!destination || destination.assembly.length) return;
  const { fillIndex, firstGroup, secondGroup } = destination;
  const [firstKey, one] = firstGroup, [secondKey, two] = secondGroup;
  if (!Array.isArray(one) || !Array.isArray(two)
    || !one.length || !two.length || one.length + two.length !== fillIndex - 1
    || new Set([...one, ...two]).size !== fillIndex - 1) return;
  const data = steps.slice(0, fillIndex);
  const inputs = data.slice(0, -1).map((step, index) => ({ step, index, name: browserDataOutputName(step) }));
  const byName = (name: unknown) => {
    const key = browserDataAlias(name);
    if (!key) return;
    const [match, duplicate] = inputs.filter(input => input.name === key);
    if (!duplicate) return match;
  };
  const group = (names: unknown[]) => names.map(byName);
  const first = group(one), second = group(two);
  const quoteGroup = first.every(item => item?.step.do === 'data' && item.step.pipeline?.[0]?.transform === 'map') ? first : second;
  const rateGroup = quoteGroup === first ? second : first;
  const [quoteKey, rateKey] = quoteGroup === first ? [firstKey, secondKey] : [secondKey, firstKey];
  if (quoteGroup.length < 2 || quoteGroup.length > 5 || rateGroup.length !== quoteGroup.length - 1) return;
  const quoteRows: QuoteRow[] = [];
  let shape: NonNullable<ReturnType<typeof quoteProjection>>['shape'] | undefined;
  for (const item of quoteGroup) {
    if (!item || !dataStep(item.step) || !retained(item.step.source) || item.step.pipeline?.length !== 1) return;
    const projection = quoteProjection(item.step.pipeline[0], target);
    if (!projection || shape && !isDeepStrictEqual(projection.shape, shape)) return;
    const { map, expression } = projection;
    shape = projection.shape;
    const cents = statedCents(expression[shape.output]);
    if (cents === undefined) return;
    quoteRows.push({ source: item.step.source, index: item.index, map, expression, cents });
  }
  const rates: RateRows[] = [];
  for (const item of rateGroup) {
    if (!item || !dataStep(item.step) || !retained(item.step.source)) return;
    const [filter, slice, extra] = item.step.pipeline ?? [];
    const predicate = browserLiteralFilter(filter);
    if (filter?.array !== undefined || predicate?.operator !== 'equal' || predicate.value !== date
      || extra || slice && (slice.transform !== 'slice' || slice.start !== 0 || slice.end !== 1 || slice.array !== undefined)) return;
    rates.push({ source: item.step.source, field: predicate.field, index: item.index });
  }
  if (!shape || new Set([...quoteRows.map(row => row.source), ...rates.map(rate => rate.source)]).size !== quoteRows.length + rates.length) return;
  return { ...destination, data, quoteRows, rates, quoteKey, rateKey,
    quoteArgs: quoteGroup === first ? one : two, rateArgs: quoteGroup === first ? two : one, ...shape };
}

type DraftShape = NonNullable<ReturnType<typeof constantCurrencyDraft>> & {
  appended?: { quoteColumns: readonly string[]; rateColumns: readonly string[]; rateDate: string; scratch: readonly string[] };
  branched?: true;
};
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));

/** The observed token requests inference. Limit repair to known separator
 * annotations. The captured rows must still support unambiguous parsing. */
function observedWithSeparators(format: unknown) {
  return object(format) && format.style === 'observed' && !isBrowserObservedNumberFormat(format)
    && hasOnly(format, ['style', 'decimal', 'group'])
    && (format.decimal === undefined || format.decimal === '' || format.decimal === ',' || format.decimal === '.')
    && (format.group === undefined || format.group === '' || format.group === ',' || format.group === '.' || format.group === ' ');
}

/** Bind a conversion report whose appended quotes and copied rates have
 * explicit source steps. The only missing append operand is the first quote. */
function convertedCurrencyDraft(steps: readonly BrowserActStep[], { date, target }: CurrencyScope): DraftShape | undefined {
  const destination = currencyDraftDestination(steps);
  if (!destination) return;
  const { assembly, firstGroup, secondGroup, fillIndex, draft, project, serialize } = destination;
  const quoteSteps = steps.slice(0, fillIndex - 1);
  const names = quoteSteps.map(browserDataOutputName);
  if (quoteSteps.length > 5 || assembly.length !== quoteSteps.length - 1 || names.some(name => !name)
    || new Set(names).size !== names.length) return;
  const appendOutput = assembly.at(-1)?.id;
  if (!appendOutput || !assembly.every((op, index) => op.transform === 'array.concat'
    && hasOnly(op, ['transform', 'array', 'other', 'id']) && op.other === '$' + names[index + 1]
    && (op.array === undefined || op.array === '$' + (index === 0 ? names[0] : assembly[index - 1]?.id)))) return;
  const [[quoteKey, quotes], [rateKey, literals]] = firstGroup[1] === '$' + appendOutput
    ? [firstGroup, secondGroup] : [secondGroup, firstGroup];
  if (quotes !== '$' + appendOutput || !Array.isArray(literals) || literals.length !== quoteSteps.length - 1
    || !literals.every(object) || !hasOnly(project, ['transform', 'id', 'object', 'expression'])
    || project.expression !== undefined && project.expression !== '{{item}}'
    || !hasOnly(serialize, ['transform', 'id', 'input'])) return;

  const quoteRows: QuoteRow[] = [], rates: RateRows[] = [], rateSteps: BrowserDataStep[] = [];
  const usedNames = new Set([...names, project.id, serialize.id, ...assembly.map(op => op.id)]);
  let shape: NonNullable<ReturnType<typeof quoteProjection>>['shape'] | undefined;
  let baseCount = 0, repairsFormat = false;
  for (const [index, step] of quoteSteps.entries()) {
    if (!dataStep(step) || !retained(step.source) || step.pipeline?.length !== 2) return;
    const [operation, map] = step.pipeline;
    const projection = quoteProjection(map, target);
    if (!operation || !projection || !hasOnly(projection.map, ['transform', 'id', 'expression'])
      || operation.array !== undefined && operation.array !== '$input' || shape && !isDeepStrictEqual(projection.shape, shape)) return;
    shape = projection.shape;
    const quote: QuoteRow = { source: step.source, index, map: projection.map, expression: projection.expression };
    quoteRows.push(quote);
    const output = projection.expression[shape.output];
    if (operation.transform === 'map' && operation.apply === 'to_number') {
      const round = typeof output === 'string' && /^\{\{\s*Math\.round\(\s*(.+?)\s*\*\s*100\s*\)\s*\}\}$/u.exec(output);
      if (!round || typeof operation.output_field !== 'string' || !copiesField('{{' + round[1] + '}}', operation.output_field)
        || !hasOnly(operation, ['transform', 'apply', 'field', 'output_field', 'format', 'id', 'array'])
        || operation.field !== shape.amount || !isBrowserNumberFormat(operation.format) || operation.format.style === 'percent') return;
      quote.declaredFormat = operation.format;
      baseCount++;
      continue;
    }
    const mixed = observedWithSeparators(operation.format);
    if (operation.transform !== 'currency_convert' || !mixed && !isBrowserObservedNumberFormat(operation.format)
      || !hasOnly(operation, ['transform', 'amount_field', 'currency_field', 'target_currency', 'minor_digits',
        'rate_basis', 'rates', 'output_field', 'format', 'id', 'array'])
      || operation.amount_field !== shape.amount || operation.currency_field !== shape.currency || operation.target_currency !== target
      || operation.minor_digits !== 2 || typeof operation.output_field !== 'string' || !copiesField(output, operation.output_field)
      || !Array.isArray(operation.rates) || operation.rates.length !== 1) return;
    const selection = browserRateSelection(operation.rates[0]);
    const predicate = selection?.where[0];
    if (!selection || typeof selection.source === 'string' || selection.where.length !== 1 || predicate?.value !== date) return;
    quote.declaredRate = selection.source.data_ref;
    quote.repairsFormat = mixed;
    rates.push({ source: quote.declaredRate, index: quoteSteps.length + rates.length, field: predicate.field,
      literal: literals[rates.length], declaredBasis: operation.rate_basis });
    let id = 'report_rate_' + rates.length;
    while (usedNames.has(id)) id += '_';
    usedNames.add(id);
    rateSteps.push({ do: 'data', source: quote.declaredRate, as: id, pipeline: [{
      transform: 'filter', field: predicate.field, operator: 'equal', value: date,
    }] });
    repairsFormat ||= mixed;
  }
  if (!shape || !repairsFormat || baseCount !== 1 || rates.length !== literals.length
    || new Set([...quoteRows.map(row => row.source), ...rates.map(rate => rate.source)]).size !== quoteRows.length + rates.length) return;
  return { ...destination, ...shape, quoteRows, rates, quoteKey, rateKey, data: [...quoteSteps, ...rateSteps, draft],
    quoteArgs: names.map(name => '$' + name), rateArgs: rateSteps.map(step => '$' + step.as) };
}

function outputOf(operation: BrowserDataOperation | undefined, reference: unknown) {
  return operation?.id !== undefined && reference === '$' + operation.id;
}

const usesPrecedingOutput = (operation: BrowserDataOperation | undefined, reference: unknown) =>
  reference === undefined || outputOf(operation, reference);

function selectedColumns(operation: BrowserDataOperation | undefined, source: BrowserDataOperation | undefined) {
  if (operation?.transform === 'table.rows' && usesPrecedingOutput(source, operation.array)
    && hasOnly(operation, ['transform', 'array', 'columns', 'id']) && isBrowserPositionalColumns(operation.columns)
    && operation.columns.every((column): column is string => typeof column === 'string')) return operation.columns;
}

function appendedRowOperands(value: unknown): string[] {
  if (typeof value === 'string' && browserDataAlias(value)) return [value];
  if (!object(value) || value.transform !== 'array.concat' || !hasOnly(value, ['transform', 'input', 'array', 'other'])
    || Object.hasOwn(value, 'input') === Object.hasOwn(value, 'array')) return [];
  const head = appendedRowOperands(value.array ?? value.input), tail = appendedRowOperands(value.other);
  return head.length && tail.length ? [...head, ...tail] : [];
}

/** Keep the original quote inputs when a conversion already names the dated
 * rate operands and its prelude joins the same unfiltered publications. */
function appendedCurrencyDraft(steps: readonly BrowserActStep[], { date, target }: CurrencyScope): DraftShape | undefined {
  const destination = currencyDraftDestination(steps);
  if (!destination || destination.assembly.length) return;
  const { firstGroup, secondGroup, fillIndex, draft, project, serialize } = destination;
  if (project.expression !== '{{item}}' || !hasOnly(project, ['transform', 'object', 'expression', 'id'])
    || !hasOnly(serialize, ['transform', 'input', 'id'])) return;
  const quote = steps[0], rateSteps = steps.slice(1, fillIndex - 1);
  if (!dataStep(quote) || !retained(quote.source) || !quote.pipeline || quote.retain !== undefined
    || rateSteps.length < 2 || rateSteps.length > 4) return;
  const [filter, numeric, conversion, rows] = quote.pipeline.slice(-4);
  const prelude = quote.pipeline.slice(0, -4);
  const append = prelude.slice(0, rateSteps.length), enrich = prelude.slice(rateSteps.length);
  if (append.length !== rateSteps.length || enrich.length !== rateSteps.length
    || conversion?.transform !== 'currency_convert' || !usesPrecedingOutput(numeric, conversion.array)
    || !hasOnly(conversion, ['transform', 'array', 'rates', 'rate_basis', 'amount_field', 'currency_field',
      'target_currency', 'minor_digits', 'output_field', 'format', 'id'])
    || conversion.target_currency !== target || conversion.minor_digits !== 2
    || !isBrowserObservedNumberFormat(conversion.format) && !observedWithSeparators(conversion.format)
    || typeof conversion.amount_field !== 'string' || typeof conversion.currency_field !== 'string'
    || typeof conversion.output_field !== 'string' || !object(conversion.rate_basis)
    || !Array.isArray(conversion.rates) || conversion.rates.length !== rateSteps.length) return;

  const quoteColumns = selectedColumns(rows, conversion), quoteName = browserDataOutputName(quote);
  const { amount_field: amount, currency_field: currency, output_field: output, rate_basis: basis } = conversion;
  if (!quoteName || !quoteColumns || !quoteColumns.includes(amount) || !quoteColumns.includes(currency)
    || !quoteColumns.includes(output) || new Set([amount, currency, output]).size !== 3) return;
  const [[quoteKey, quoteInput], [rateKey, rateInput]] = firstGroup[1] === '$' + quoteName
    ? [firstGroup, secondGroup] : [secondGroup, firstGroup];
  if (quoteInput !== '$' + quoteName
    || !isDeepStrictEqual(appendedRowOperands(rateInput), rateSteps.map(step => '$' + browserDataOutputName(step)))) return;

  const where = browserLiteralFilter(filter);
  if (!where || where.operator !== 'equal' || where.value !== date || !filter || !usesPrecedingOutput(enrich.at(-1), filter.array)
    || !hasOnly(filter, ['transform', 'field', 'operator', 'value', 'array', 'id'])
    || numeric?.transform !== 'map' || numeric.apply !== 'to_number' || numeric.field !== basis.rate_field
    || numeric.array !== undefined && numeric.input !== undefined || !usesPrecedingOutput(filter, numeric.array ?? numeric.input)
    || !isBrowserNumberFormat(numeric.format) || numeric.format.style !== 'number'
    || typeof numeric.output_field !== 'string'
    || !hasOnly(numeric, ['transform', 'apply', 'field', 'output_field', 'format', 'array', 'input', 'id'])) return;
  const quoteSources = [quote.source];
  for (const op of append) {
    if (op.transform !== 'table.concat' || !['strict', 'union'].includes(String(op.schema))
      || !hasOnly(op, ['transform', 'schema', 'other', 'id']) || !object(op.other)
      || !hasOnly(op.other, ['data_ref']) || !retained(op.other.data_ref)) return;
    quoteSources.push(op.other.data_ref);
  }
  const rates: RateRows[] = [], rateData: BrowserDataStep[] = [], scratch = [numeric.output_field];
  let rateColumns: readonly string[] | undefined;
  for (const [i, step] of rateSteps.entries()) {
    const selection = browserRateSelection(conversion.rates[i]), join = enrich[i];
    if (!dataStep(step) || !retained(step.source) || step.pipeline?.length !== 2 || step.retain !== undefined
      || !selection || typeof selection.source === 'string' || selection.source.data_ref !== step.source
      || selection.where.length !== 1 || !isDeepStrictEqual(selection.where[0], where)
      || join?.transform !== 'enrich_by' || !usesPrecedingOutput(i === 0 ? append.at(-1) : enrich[i - 1], join.array)
      || join.key !== currency || join.match !== 'unique' || !isDeepStrictEqual(join.with, selection.source)
      || !hasOnly(join, ['transform', 'array', 'with', 'key', 'match', 'fields', 'id']) || !object(join.fields)) return;
    const [[field, copied] = [], extra] = Object.entries(join.fields);
    if (!field || extra || copied !== basis.rate_field) return;
    scratch.push(field);
    const [predicate, projected] = step.pipeline;
    const selected = selectedColumns(projected, predicate);
    const name = browserDataOutputName(step);
    if (!predicate || !name || !selected || !hasOnly(predicate, ['transform', 'field', 'operator', 'value', 'id'])
      || !isDeepStrictEqual(browserLiteralFilter(predicate), where)
      || rateColumns && !isDeepStrictEqual(rateColumns, selected)) return;
    rateColumns = selected;
    rates.push({ source: step.source, field: where.field, index: quoteSources.length + i, declaredBasis: basis });
    rateData.push({ ...step, as: name, pipeline: [predicate] });
  }
  if (!rateColumns || scratch.some(field => quoteColumns.includes(field))
    || new Set([...quoteSources, ...rates.map(rate => rate.source)]).size !== quoteSources.length + rates.length) return;

  const names = new Set(steps.slice(0, fillIndex).flatMap(step => step.do === 'data'
    ? [step.as, ...(step.pipeline?.map(op => op.id) ?? [])] : []));
  const expression = Object.fromEntries(quoteColumns.map(column => [column, '{{item[' + JSON.stringify(column) + ']}}']));
  const map = { transform: 'map', expression } satisfies BrowserDataOperation;
  const quoteRows = quoteSources.map((source, index) => ({ source, index, map, expression }));
  const quoteData = quoteSources.map((source, index) => {
    let as = 'quote_input_' + (index + 1);
    while (names.has(as)) as += '_';
    names.add(as);
    return { do: 'data' as const, source, as, pipeline: [map] };
  });
  return { ...destination, amount, currency, output, fields: [...quoteColumns].sort(), quoteKey, rateKey, quoteRows, rates,
    data: [...quoteData, ...rateData, draft], quoteArgs: quoteData.map(step => '$' + step.as),
    rateArgs: rateData.map(step => '$' + step.as), appended: { quoteColumns, rateColumns, rateDate: where.field, scratch } };
}

const scalarPath = (value: BrowserRowValueExpression, field: string): boolean =>
  'path' in value && value.path.length === 1 && value.path[0] === field && !value.asText;

function roundsToCents(template: unknown, amount: string, rate?: string) {
  const row = typeof template === 'string' ? parseBrowserRowExpression(template) : undefined;
  if (!row || !('round' in row) || !('operator' in row.round) || row.round.operator !== '*') return false;
  const { left, right } = row.round;
  if (!('value' in right) || right.value !== 100) return false;
  if (rate === undefined) return scalarPath(left, amount);
  return 'operator' in left && left.operator === '*' && scalarPath(left.left, amount) && scalarPath(left.right, rate);
}

function branchOutput(row: BrowserRowBranch, projection: BrowserDataOperation) {
  if (!('lookup' in row) || row.asText || row.asNumber || !('index' in row.lookup) || row.lookup.index !== 0
    || row.lookup.path.length !== 1 || !Array.isArray(projection.lookup_sources) || !row.lookup.source.startsWith('@')) return;
  const name = browserDataAlias(projection.lookup_sources[Number(row.lookup.source.slice(1))]);
  if (name) return { name, field: row.lookup.path[0]! };
}

/** Normalize a one-row calculation per currency to checked conversions. The
 * final conditional must select the named branch with the same currency. */
function branchedCurrencyDraft(steps: readonly BrowserActStep[], { date, target }: CurrencyScope): DraftShape | undefined {
  const destination = currencyDraftDestination(steps, true);
  if (!destination || destination.assembly.length) return;
  const { fillIndex, firstGroup, secondGroup, draft, project, serialize } = destination;
  if (project.expression !== '{{item}}' || !hasOnly(project, ['transform', 'object', 'expression', 'id'])
    || !hasOnly(serialize, ['transform', 'input', 'id'])) return;
  const base = steps[0], combined = steps[fillIndex - 2];
  if (!dataStep(base) || !retained(base.source) || base.pipeline?.length !== 1 || base.retain !== undefined
    || !dataStep(combined) || !isBrowserDataLatest(combined.source) || combined.pipeline?.length !== 3
    || combined.retain !== undefined) return;
  const baseName = browserDataOutputName(base), rateName = browserDataOutputName(combined);
  const [[quoteKey, quoteInput], [rateKey, rateInput]] = firstGroup[1] === '$' + rateName
    ? [secondGroup, firstGroup] : [firstGroup, secondGroup];
  if (!baseName || !rateName || rateInput !== '$' + rateName) return;
  const quoteIndex = steps.findIndex(step => quoteInput === '$' + browserDataOutputName(step));
  const quoted = steps[quoteIndex], baseMap = base.pipeline[0];
  if (quoteIndex < 3 || quoteIndex > 6 || !dataStep(quoted) || quoted.source !== '$' + baseName
    || quoted.pipeline?.length !== 1 || quoted.retain !== undefined
    || baseMap?.transform !== 'map' || !hasOnly(baseMap, ['transform', 'id', 'expression']) || !object(baseMap.expression)) return;
  const projected = quoteProjection(quoted.pipeline[0], target);
  if (!projected || !hasOnly(projected.map, ['transform', 'id', 'expression', 'lookup_sources'])) return;
  const { shape, expression } = projected;
  const baseFields = shape.fields.filter(field => field !== shape.output);
  const baseExpression = baseMap.expression;
  if (!isDeepStrictEqual(Object.keys(baseExpression).sort(), baseFields)
    || !baseFields.every(field => copiesField(baseExpression[field], field))) return;
  const result = expression[shape.output];
  let conditional = typeof result === 'string' ? parseBrowserRowExpression(result) : undefined;
  const branches = steps.slice(1, quoteIndex);
  const rateSteps = steps.slice(quoteIndex + 1, fillIndex - 2);
  const lastRate = rateSteps.at(-1);
  const [append, dateFilter, limit] = combined.pipeline;
  const dated = browserLiteralFilter(dateFilter);
  if (!conditional || !('test' in conditional) || rateSteps.length !== branches.length - 1 || rateSteps.length < 2
    || append?.transform !== 'table.concat' || !['strict', 'union'].includes(String(append.schema))
    || !hasOnly(append, ['transform', 'schema', 'other', 'id']) || !object(append.other) || !hasOnly(append.other, ['data_ref'])
    || !dataStep(lastRate) || append.other.data_ref !== lastRate.source
    || !dated || dated.operator !== 'equal' || dated.value !== date || !dateFilter
    || !hasOnly(dateFilter, ['transform', 'field', 'operator', 'value', 'id'])
    || limit?.transform !== 'slice' || limit.start !== 0 || limit.end !== rateSteps.length
    || !hasOnly(limit, ['transform', 'start', 'end', 'id'])) return;

  const quoteRows: QuoteRow[] = [], rates: RateRows[] = [], rateData: BrowserDataStep[] = [];
  const availableRates = new Map<string, BrowserDataStep>();
  for (const step of rateSteps) {
    if (!dataStep(step) || !retained(step.source) || step.pipeline?.length !== 1 || step.retain !== undefined) return;
    const choose = step.pipeline[0];
    if (choose?.transform !== 'slice' || choose.start !== 0 || choose.end !== 1
      || !hasOnly(choose, ['transform', 'start', 'end', 'id']) || availableRates.has(step.source)) return;
    availableRates.set(step.source, step);
  }
  const alias = new Map<string, { currency: string; field: string }>();
  const map = { transform: 'map', expression } satisfies BrowserDataOperation;
  for (const [index, step] of branches.entries()) {
    if (!dataStep(step) || step.source !== '$' + baseName || !step.pipeline || step.retain !== undefined) return;
    const [filter, numeric] = step.pipeline;
    const condition = browserLiteralFilter(filter);
    const currency = condition?.value, name = browserDataOutputName(step);
    if (!name || alias.has(name) || condition?.operator !== 'equal' || condition.field !== shape.currency
      || typeof currency !== 'string' || !/^[A-Z]{3}$/u.test(currency) || !filter
      || !hasOnly(filter, ['transform', 'field', 'operator', 'value', 'id'])
      || numeric?.transform !== 'map' || numeric.apply !== 'to_number' || numeric.field !== shape.amount
      || typeof numeric.output_field !== 'string' || !hasOnly(numeric, ['transform', 'apply', 'field', 'output_field', 'format', 'id'])) return;
    const format = isBrowserNumberFormat(numeric.format) && numeric.format.style !== 'percent' ? numeric.format : undefined;
    if (!format && !isBrowserObservedNumberFormat(numeric.format) && !observedWithSeparators(numeric.format)) return;
    const final = step.pipeline.at(-1);
    if (final?.transform !== 'map' || !hasOnly(final, ['transform', 'id', 'expression']) || !object(final.expression)) return;
    const [[field, formula] = [], extra] = Object.entries(final.expression);
    if (!field || extra) return;
    const quote: QuoteRow = { source: base.source, index, map, expression, onlyCurrency: currency, declaredFormat: format };
    if (currency === target) {
      if (step.pipeline.length !== 3 || !roundsToCents(formula, numeric.output_field)) return;
    } else {
      const [, , enrich, parseRate] = step.pipeline;
      if (step.pipeline.length !== 5 || enrich?.transform !== 'enrich_by' || enrich.key !== shape.currency
        || enrich.match !== 'unique' || enrich.array !== undefined && enrich.array !== '$input'
        || !hasOnly(enrich, ['transform', 'with', 'key', 'match', 'fields', 'array', 'id'])
        || !object(enrich.with) || !hasOnly(enrich.with, ['data_ref']) || !retained(enrich.with.data_ref)
        || !object(enrich.fields) || parseRate?.transform !== 'map' || parseRate.apply !== 'to_number'
        || typeof parseRate.field !== 'string' || typeof parseRate.output_field !== 'string'
        || !hasOnly(parseRate, ['transform', 'apply', 'field', 'output_field', 'format', 'id'])
        || !isBrowserNumberFormat(parseRate.format) || parseRate.format.style !== 'number'
        || parseRate.format.decimal === ',' || parseRate.format.group !== undefined
        || !roundsToCents(formula, numeric.output_field, parseRate.output_field)) return;
      const source = enrich.with.data_ref, rate = availableRates.get(source);
      const rateName = rate && browserDataOutputName(rate);
      const rateColumn = enrich.fields[parseRate.field];
      if (!rate || !rateName || typeof rateColumn !== 'string' || Object.keys(enrich.fields).length !== 1) return;
      availableRates.delete(source);
      rates.push({ source, field: dated.field, index: branches.length + rates.length, rateColumn });
      rateData.push({ ...rate, as: rateName });
      quote.declaredRate = source;
    }
    quoteRows.push(quote);
    alias.set(name, { currency, field });
  }
  const order = quoteRows.map(row => row.onlyCurrency);
  if (availableRates.size || !order.includes(target) || new Set(order).size !== order.length) return;
  for (const currency of order.slice(0, -1)) {
    if (!conditional || !('test' in conditional)) return;
    const { test, then } = conditional;
    const output = branchOutput(then, projected.map);
    if (test.kind !== 'equal' || !scalarPath(test.left, shape.currency)
      || !('value' in test.right) || test.right.value !== currency || !output
      || !isDeepStrictEqual(alias.get(output.name), { currency, field: output.field })) return;
    conditional = conditional.else;
  }
  const last = branchOutput(conditional, projected.map);
  if (!last || !isDeepStrictEqual(alias.get(last.name), { currency: order.at(-1), field: last.field })) return;
  if (!isDeepStrictEqual(rateData.map(step => step.source), rateSteps.map(step => step.do === 'data' ? step.source : undefined))) return;
  const quoteData = branches.map(step => ({
    do: 'data' as const, source: base.source, as: browserDataOutputName(step), pipeline: [map],
  }));
  const stepNames = [...quoteData, ...rateData, draft].map(browserDataOutputName);
  if (new Set(stepNames).size !== stepNames.length) return;
  return { ...destination, ...shape, data: [...quoteData, ...rateData, draft], quoteRows, rates, quoteKey, rateKey, branched: true,
    quoteArgs: quoteData.map(step => '$' + step.as), rateArgs: rateData.map(step => '$' + step.as) };
}

function currencyDraftShape(steps: readonly BrowserActStep[], scope: CurrencyScope): DraftShape | undefined {
  if (!/^\d{4}-\d\d-\d\d$/u.test(scope.date) || !/^[A-Z]{3}$/u.test(scope.target)) return;
  return constantCurrencyDraft(steps, scope) ?? convertedCurrencyDraft(steps, scope) ?? appendedCurrencyDraft(steps, scope)
    ?? branchedCurrencyDraft(steps, scope);
}

const currencyOperation = (draft: DraftShape, scope: CurrencyScope, basis: BrowserRateBasis, rate?: RateRows): BrowserDataOperation => ({
  transform: 'currency_convert', rate_basis: basis, amount_field: draft.amount, currency_field: draft.currency,
  target_currency: scope.target, output_field: draft.output, minor_digits: 2, format: BROWSER_OBSERVED_NUMBER_FORMAT,
  rates: rate ? [{ source: { data_ref: rate.source }, where: [{ field: rate.field, operator: 'equal', value: scope.date }] }] : [],
});

function reportGroups(draft: DraftShape, groups: readonly BrowserJsonRowGroup[]) {
  if (groups.length !== 2) return;
  const quote = groups.find(group => group.key === draft.quoteKey);
  const rate = groups.find(group => group.key === draft.rateKey);
  if (quote && rate && isDeepStrictEqual([...quote.columns].sort(), draft.fields)
    && (!draft.appended || isDeepStrictEqual(quote.columns, draft.appended.quoteColumns)
      && isDeepStrictEqual(rate.columns, draft.appended.rateColumns))) return { quote, rate };
}

function wireCurrencyDraft(draft: DraftShape, scope: CurrencyScope, { basis, sources, groups }: RateBindings) {
  const schema = reportGroups(draft, groups);
  if (!schema) return;
  if (sources.length !== draft.quoteRows.length || basis.quote_currency !== scope.target
    || typeof basis.rate_field !== 'string' || !basis.rate_field || typeof basis.per_currency_field !== 'string'
    || !basis.per_currency_field) return;
  const selected = sources.filter(source => source !== null);
  if (selected.length !== draft.rates.length || new Set(selected).size !== selected.length
    || selected.some(source => !draft.rates.some(rate => rate.source === source))
    || draft.rates.some(rate => rate.declaredBasis !== undefined && !isDeepStrictEqual(rate.declaredBasis, basis))
    || draft.quoteRows.some((quote, index) => quote.declaredRate !== undefined && quote.declaredRate !== sources[index]
      || !draft.branched && quote.declaredFormat !== undefined && sources[index] !== null)) return;
  const plan = [...draft.data];
  for (const [index, quote] of draft.quoteRows.entries()) {
    const step = plan[quote.index];
    if (!dataStep(step)) return;
    const rate = draft.rates.find(rate => rate.source === sources[index]);
    const filter: BrowserDataOperation[] = quote.onlyCurrency === undefined ? [] : [
      { transform: 'filter', field: draft.currency, operator: 'equal', value: quote.onlyCurrency },
    ];
    plan[quote.index] = { ...step, as: browserDataOutputName(step), pipeline: [...filter, currencyOperation(draft, scope, basis, rate),
      { ...quote.map, expression: { ...quote.expression, [draft.output]: '{{item[' + JSON.stringify(draft.output) + ']}}' } },
      { transform: 'table.rows', columns: schema.quote.columns }] };
  }
  for (const rate of draft.rates) {
    const step = plan[rate.index];
    if (!dataStep(step) || !step.pipeline) return;
    plan[rate.index] = { ...step, as: browserDataOutputName(step),
      pipeline: [...step.pipeline, { transform: 'table.rows', columns: schema.rate.columns }] };
  }
  // A group contains one array per source. Flatten those source blocks in
  // the authored order so the form receives rows in its declared schema.
  const names = new Set([...draft.data.map(browserDataOutputName), draft.project.id, draft.serialize.id]);
  const blocks = [draft.quoteArgs, draft.rateArgs].map((array, index): BrowserDataOperation => {
    let id = 'report_rows_' + (index + 1);
    while (names.has(id)) id += '_';
    return { transform: 'flatten', array, depth: 1, id };
  });
  plan[plan.length - 1] = { ...draft.draft, pipeline: [...blocks, { ...draft.project,
    object: { [draft.quoteKey]: '$' + blocks[0]!.id, [draft.rateKey]: '$' + blocks[1]!.id } }, draft.serialize] };
  const parsed = parseBrowserActSteps(plan);
  if (parsed.ok) return parsed.steps;
}

/** Reconstruct the data-only call from host-issued rate bindings. */
export function browserBoundCurrencyDraft(steps: readonly BrowserActStep[], scope: CurrencyScope, bindings: unknown) {
  if (!object(bindings) || !object(bindings.basis) || !Array.isArray(bindings.sources)
    || !bindings.sources.every(source => source === null || retained(source)) || !isBrowserJsonRowGroups(bindings.groups)) return;
  const { basis, sources, groups } = bindings;
  if (typeof basis.rate_field !== 'string' || typeof basis.per_currency_field !== 'string' || typeof basis.quote_currency !== 'string') return;
  const draft = currencyDraftShape(steps, scope);
  if (draft) return wireCurrencyDraft(draft, scope, { basis: {
    rate_field: basis.rate_field, per_currency_field: basis.per_currency_field, quote_currency: basis.quote_currency,
  }, sources, groups });
}

/** Compare authored constants with exact conversion of the captured rows.
 * Repair the whole calculation so a saved recipe reuses the current inputs. */
export function checkedObservedCurrencyDraft(steps: readonly BrowserActStep[], scope: CurrencyScope, column: ReadColumn, builder: ReadBuilder) {
  const draft = currencyDraftShape(steps, scope);
  if (!draft) return;
  const groups = builder(draft.fillRef, draft.fillPage);
  const schema = groups && reportGroups(draft, groups);
  if (!groups || !schema) return;
  let basis: BrowserRateBasis | undefined;
  const selected = new Map<string, { rate: RateRows; row: Record<string, string> }>();
  const publications = new Set<string>();
  for (const rate of draft.rates) {
    const dates = column(rate.source, rate.field);
    if (!dates || !schema.rate.columns.every(field => dates.columns.includes(field))
      || dates.values.filter(value => value === scope.date).length !== 1) return;
    const index = dates.values.indexOf(scope.date);
    if (draft.branched) {
      const [publication, extra] = dates.source_refs ?? [];
      if (!publication || extra || dates.values.length !== 1 || publications.has(publication)
        || !schema.rate.columns.every(field => column(rate.source, field)?.source_refs?.[0] === publication)) return;
      publications.add(publication);
    }
    const [currencyField, another] = dates.columns.filter((name): name is string => typeof name === 'string' && /^currency$/iu.test(name.trim()));
    const currency = currencyField && column(rate.source, currencyField)?.values[index];
    if (!currencyField || another || !currency || currency === scope.target || selected.has(currency)) return;
    const matches = dates.columns.flatMap(name => {
      if (typeof name !== 'string' || !/^[A-Z]{3} [Pp]er (?:unit|[A-Z]{3})$/u.test(name.trim())) return [];
      const value = column(rate.source, name)?.values[index];
      if (!value) return [];
      const observed = observedBrowserRateBasis([currencyField, name], [[currency, value]]);
      return observed?.quote_currency === scope.target ? [{ basis: observed, row: { [currencyField]: currency, [name]: value } }] : [];
    });
    const [match, duplicate] = matches;
    if (!match || duplicate || basis && !isDeepStrictEqual(basis, match.basis)) return;
    if (rate.rateColumn !== undefined && rate.rateColumn !== match.basis.rate_field) return;
    if ((rate.literal || rate.declaredBasis !== undefined) && !isDeepStrictEqual(rate.declaredBasis, match.basis)) return;
    if (rate.literal && (Object.keys(rate.literal).length !== schema.rate.columns.length
      || !schema.rate.columns.every(field => {
        const actual = column(rate.source, field)?.values[index];
        return actual !== undefined && actual === rate.literal?.[field];
      }))) return;
    basis = match.basis;
    selected.set(currency, { rate, row: match.row });
  }
  if (!basis) return;
  const sources: Array<string | null> = [], currencies = new Set<string>();
  let firstMismatch: number | undefined = draft.appended || draft.branched ? 0 : undefined;
  const branches = draft.branched ? draft.quoteRows.map(row => row.onlyCurrency) : undefined;
  for (const quote of draft.quoteRows) {
    const observed = column(quote.source, draft.currency);
    const amount = column(quote.source, draft.amount);
    if (branches && (!observed || !isDeepStrictEqual(observed.values, branches) || !observed.source_refs?.length
      || !draft.fields.every(field => field === draft.output
        || isDeepStrictEqual(column(quote.source, field)?.source_refs, observed.source_refs)))) return;
    const index = quote.onlyCurrency === undefined ? 0 : observed?.values.indexOf(quote.onlyCurrency) ?? -1;
    const currency = observed?.values[index], value = amount?.values[index];
    if (!observed || !branches && observed.values.length !== 1 || !currency || !amount || amount.values.length !== observed.values.length
      || value === undefined || currencies.has(currency)
      || !draft.fields.every(field => field === draft.output || observed.columns.includes(field))) return;
    if (draft.appended && [draft.appended.rateDate, ...draft.appended.scratch].some(field => observed.columns.includes(field))) return;
    currencies.add(currency);
    const rate = selected.get(currency);
    if (currency !== scope.target && !rate) return;
    if (quote.declaredRate !== undefined && rate?.rate.source !== quote.declaredRate) return;
    const conversion = currencyOperation(draft, scope, basis, rate?.rate);
    const params = { ...conversion, array: [{ [draft.currency]: currency, [draft.amount]: value }] };
    try {
      if (quote.declaredFormat && (!draft.branched && currency !== scope.target
        || browserFormattedAmount(value, quote.declaredFormat, currency) !== browserFormattedAmount(value, BROWSER_OBSERVED_NUMBER_FORMAT, currency))) return;
      const [expected] = convertBrowserCurrency(params, () => {}, rate ? [{ rows: [rate.row] }] : []).rows;
      if (!object(expected)) return;
      if (draft.branched) {
        const amount = Number(browserFormattedAmount(value, BROWSER_OBSERVED_NUMBER_FORMAT, currency));
        const factor = rate ? Number(rate.row[basis.rate_field]) : 1;
        if (Math.round(amount * factor * 100) !== expected[draft.output]) return;
      }
      if (quote.repairsFormat || quote.cents !== undefined && expected[draft.output] !== quote.cents) firstMismatch ??= quote.index;
    } catch { return; }
    sources.push(rate?.rate.source ?? null);
  }
  if (firstMismatch === undefined || !currencies.has(scope.target) || [...selected.keys()].some(currency => !currencies.has(currency))) return;
  if ((draft.appended || draft.branched) && scope.order && !isDeepStrictEqual([...currencies], scope.order)) return;
  const bindings = { basis, sources, groups };
  const prepared = wireCurrencyDraft(draft, scope, bindings);
  if (prepared) return { steps: prepared, bindings, firstMismatch,
    formedFromConversions: draft.assembly.length > 0 || draft.appended !== undefined || draft.branched === true,
    repairedAppend: draft.appended !== undefined, repairedBranches: draft.branched === true };
}
