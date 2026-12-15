import { BROWSER_DATA_LATEST_REF, browserDataReferenceName, browserDataOutputName, type BrowserDataStep } from '@recued/contracts';
import { browserDataError } from './browser-data-store.js';
import { mapBrowserDataOperands } from './browser-data-fields.js';
import { browserDataHasScalarOutput } from './browser-data-flow.js';

export type BrowserBatchDataBindings<T> = ReadonlyMap<string, T | null>;
type NamedBrowserStep = BrowserDataStep | {
  readonly do: string; readonly as?: string; readonly value_from?: string; readonly page_from?: string; readonly urls_from?: string;
  readonly value_path?: readonly (string | number)[];
};

type UnreturnedBrowserField = { index: number; producer: number; id: string; ref?: string };

export const unreturnedBrowserFieldMessage = ({ producer, id }: UnreturnedBrowserField): string =>
  `Data step ${producer + 1} returns only its final scalar. ${JSON.stringify(id)} is an operation ID. `
  + "Add the required IDs to that data step's return to use value_path, or bind to the operation with value_from.";

/** Reusing a terminal operation ID in separate pipelines remains valid.
 * A later cross-step reference must identify a unique retained result. */
export const rememberBrowserBatchData = <T>(bindings: Map<string, T | null>,
  name: string | undefined, value: T): void => {
  if (name !== undefined) bindings.set(name, bindings.has(name) ? null : value);
};

export const rememberBrowserBatchOperation = <T>(bindings: Map<string, T | null>,
  name: string | undefined, step: NamedBrowserStep | undefined, value: T): void => {
  if (name === undefined) return;
  const published = step && browserDataOutputName(step);
  if (name !== published) rememberBrowserBatchData(bindings, name, value);
  if (published !== undefined) rememberBrowserBatchData(bindings, published + '.' + name, value);
  else if (step && 'return' in step && step.return?.length === 1 && step.return[0] === name) {
    // An unnamed single-member return exposes that member without changing the bare operation binding.
    rememberBrowserBatchData(bindings, name + '.' + name, value);
  }
};

export const browserBatchDataRef = <T>(bindings: BrowserBatchDataBindings<T> | undefined, name: string): T => {
  const [step, operation] = name.split('.');
  if (operation !== undefined && bindings?.get(step!) === null) {
    throw browserDataError(`$${step} names more than one earlier step. Give the expected step a unique as name.`);
  }
  const ref = bindings?.get(name);
  if (ref === null) throw browserDataError(`$${name} names more than one earlier result. Give the expected step a unique as name.`);
  if (ref === undefined && operation !== undefined) throw browserDataError(`$${name} needs that operation ID on the named earlier step in this batch.`);
  if (ref === undefined) throw browserDataError(`$${name} needs a named earlier result in this batch or an earlier operation id in the current pipeline.`);
  return ref;
};

/** Walk only cross-step aliases. Local IDs and literal column names belong
 * to the current pipeline. The same walk drives planning and execution. */
const mapBrowserBatchData = (step: BrowserDataStep, resolve: (name: string) => string | undefined): BrowserDataStep => {
  const sourceName = browserDataReferenceName(step.source);
  const source = sourceName === undefined ? undefined : resolve(sourceName);
  const local = new Set(step.pipeline?.map(op => op.id));
  let changed = source !== undefined;
  const external = (value: unknown): string | undefined => {
    const name = browserDataReferenceName(value);
    if (name === undefined || local.has(name.split('.')[0])) return;
    const ref = resolve(name);
    changed ||= ref !== undefined;
    return ref;
  };
  const bind = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const ref = external(value);
      return ref === undefined ? value : { data_ref: ref };
    }
    if (Array.isArray(value)) return value.map(bind);
    if (value === null || typeof value !== 'object') return value;
    const fields = Object.entries(value);
    if (fields.length === 1 && fields[0]![0] === 'data_ref') {
      const ref = external(fields[0]![1]);
      return ref === undefined ? value : { data_ref: ref };
    }
    return Object.fromEntries(fields.map(([key, child]) => [key, bind(child)]));
  };
  const pipeline = step.pipeline?.map(({ transform, id, ...params }) => {
    const bound = mapBrowserDataOperands(transform, params, bind);
    return { transform, ...(id === undefined ? {} : { id }), ...bound };
  });
  if (!changed) return step;
  return { ...step, ...(source === undefined ? {} : { source }),
    ...(pipeline === undefined ? {} : { pipeline }) };
};

/** Keep named step results authoritative when an operation reuses a name. */
export const browserBatchBindings = <T>(primary: BrowserBatchDataBindings<T>,
  operations: BrowserBatchDataBindings<T>): BrowserBatchDataBindings<T> =>
  operations.size ? new Map([...operations, ...primary]) : primary;

export const bindBrowserBatchData = (step: BrowserDataStep, bindings: BrowserBatchDataBindings<string>): BrowserDataStep =>
  mapBrowserBatchData(step, name => browserBatchDataRef(bindings, name));

/** Export only operation IDs actually used later, or explicitly retained for
 * another call. An operation ID declared by two prior steps is ambiguous. */
export const planBrowserBatchData = (steps: readonly NamedBrowserStep[]) => {
  const primary = new Map<string, number | null>();
  const operations = new Map<string, number | null>();
  const unreturnedFields: UnreturnedBrowserField[] = [];
  let latestComputation: number | undefined;
  const before: BrowserBatchDataBindings<true>[] = [];
  const retainAt: Set<string>[] = [];
  const sourceOutputs: Array<{ name: string; step: number } | undefined> = [];
  const retainOperation = (name: string): undefined => {
    if (primary.has(name)) return;
    const position = operations.get(name);
    if (typeof position === 'number') retainAt[position]!.add(name.split('.').at(-1)!);
    return undefined;
  };
  for (const [index, step] of steps.entries()) {
    const data = step.do === 'data' && ('pipeline' in step || 'classify' in step) ? step : undefined;
    const source = browserDataReferenceName(data?.source);
    const producer = source !== undefined && !primary.has(source) ? operations.get(source) : undefined;
    const output = typeof producer === 'number' ? browserDataOutputName(steps[producer]!) : undefined;
    sourceOutputs.push(output !== undefined && typeof primary.get(output) === 'number' && typeof producer === 'number'
      ? { name: output, step: producer + 1 } : undefined);
    retainAt.push(new Set(data?.retain));
    const available = new Map<string, true | null>();
    for (const [name, position] of operations) available.set(name, position === null ? null : true);
    for (const [name, position] of primary) available.set(name, position === null ? null : true);
    before.push(available);
    if (data) {
      mapBrowserBatchData(data, retainOperation);
      latestComputation = index;
    }
    if ((step.do === 'type' || step.do === 'click') && 'value_from' in step) {
      const name = browserDataReferenceName(step.value_from);
      if (name !== undefined) retainOperation(name);
      const origin = step.value_from === BROWSER_DATA_LATEST_REF ? latestComputation
        : name === undefined ? undefined : primary.get(name);
      const id = step.value_path?.length === 1 ? step.value_path[0] : undefined;
      if (typeof origin === 'number' && typeof id === 'string') {
        const source = steps[origin]!;
        if ('pipeline' in source && source.return === undefined && source.select === undefined) {
          const final = source.pipeline?.at(-1);
          if (final && browserDataHasScalarOutput(final) && source.pipeline?.some(op => op.id === id)) {
            // Preserve the original result for whole-value consumers. An operation
            // binding can be offered only when it still resolves to this producer.
            const published = browserDataOutputName(source);
            const qualified = published === undefined ? undefined : published + '.' + id;
            const direct = primary.has(id) ? primary.get(id) === origin && final.id === id : operations.get(id) === origin;
            const ref = direct ? '$' + id
              : published !== undefined && qualified !== undefined && primary.get(published) === origin
                && operations.get(qualified) === origin ? '$' + qualified : undefined;
            unreturnedFields.push({ index, producer: origin, id, ref });
          }
        }
      }
    }
    const address = step.do === 'click' && 'page_from' in step ? step.page_from
      : step.do === 'read' && 'urls_from' in step ? step.urls_from : undefined;
    const destination = browserDataReferenceName(address);
    if (destination !== undefined) retainOperation(destination);
    const name = browserDataOutputName(step);
    rememberBrowserBatchData(primary, name, index);
    for (const op of data?.pipeline ?? []) {
      rememberBrowserBatchOperation(operations, op.id, step, index);
    }
  }
  return { before, retainAt, sourceOutputs, unreturnedFields };
};
