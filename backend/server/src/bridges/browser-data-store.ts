import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { IngredientError, type ResolvedCall } from '@recued/ingredients';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { BROWSER_TOOLKIT_RECIPE_SLUGS, BRIDGE_TABLE_CELL_URL_LIMITS, browserAddressesMatch, browserReadAddresses,
  isBrowserComparisonIssues, isBrowserDataName, isBrowserKeyTool, isBrowserPositionalColumns, isBrowserSourceIssues,
  type BrowserComparisonIssue, type BrowserDetailCheck, type BrowserPositionalColumns, type BrowserSourceIssue } from '@recued/contracts';

export const BROWSER_DATA_LIMITS = { bytes: 4_000_000, nodes: 100_000, rows: 5_000, depth: 24,
  entries: 64, total_bytes: 32_000_000, ttl_ms: 30 * 60_000, result_chars: 16_000 } as const;
export interface BrowserDataSource {
  kind: 'read' | 'table' | 'collection'; page: string; url: string; title: string;
  complete: boolean; truncated: boolean; loading: boolean;
  coverage?: unknown;
  issues?: BrowserSourceIssue[];
  /** 2026-12-21 — a table capture cut short: the Act step that reads its next rows. */
  next_step?: BrowserTableNextStep;
}

/** The Act step to a table capture's next rows: the same table, `from` the body rows before them. */
export interface BrowserTableNextStep {
  readonly do: 'table';
  readonly page: string;
  readonly ref?: string;
  readonly selector?: string;
  readonly from: number;
}

export const isBrowserDataDocumentAddress = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 2_048 && /^(?:https?:\/\/|\/(?!\/))/iu.test(value);

/** Resolve a value against the captured documents that support it. Multiple
 * captures of the same document count as one source. */
export const browserDataDocumentsAtAddress = (sources: readonly BrowserDataSource[], address: string,
  allowed: (source: BrowserDataSource) => boolean = () => true): Map<string, BrowserDataSource> => {
  const matches = new Map<string, BrowserDataSource>();
  for (const source of sources) {
    if (!source.complete || source.loading || source.truncated || !allowed(source)) continue;
    try {
      if (browserAddressesMatch(source.url, new URL(address, source.url).href)) matches.set(source.page, source);
    } catch { /* An unparseable address cannot identify a source document. */ }
  }
  return matches;
};
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;

/** Sum processed rows only across distinct, fully
 * processed pages. Multiple windows must be linked by their observed continuation.
 * Their order follows the capture receipts and can differ
 * from the order in which a data transform names its operands. */
export const collectionSourceCounts = (sources: unknown) => {
  if (!Array.isArray(sources) || sources.length === 0 || sources.length > 40) return undefined;
  const windows = new Map<string, { processed: number; next?: string; exhausted: boolean }>();
  const seen = new Set<string>();
  for (const source of sources) {
    if (!object(source) || source.kind !== 'collection' || !object(source.coverage)) return undefined;
    const { pages, items_processed, pages_processed, loading_pages, pagination } = source.coverage;
    if (!Array.isArray(pages) || pages.length === 0 || pages.length !== pages_processed || loading_pages !== 0
      || !integer(items_processed) || !object(pagination) || typeof pagination.exhausted !== 'boolean') return undefined;
    let processed = 0;
    for (const page of pages) {
      if (!object(page) || typeof page.url !== 'string' || !integer(page.items) || seen.has(page.url)) return undefined;
      seen.add(page.url);
      processed += Number(page.items);
    }
    if (processed !== items_processed) return undefined;
    const next = typeof pagination.next_url === 'string' ? pagination.next_url
      : pagination.stop_reason === 'items_not_found' && typeof source.url === 'string' ? source.url : undefined;
    if (pagination.exhausted && next !== undefined) return undefined;
    windows.set(pages[0].url, { processed, next, exhausted: pagination.exhausted });
  }
  const successors = new Set([...windows.values()].map(window => window.next));
  const starts = [...windows.keys()].filter(start => !successors.has(start));
  if (starts.length !== 1) return undefined;
  const rowsByWindow: number[] = [];
  let end = false;
  let window = windows.get(starts[0]!);
  while (window && rowsByWindow.length < windows.size) {
    rowsByWindow.push(window.processed);
    end = window.exhausted;
    window = window.next === undefined ? undefined : windows.get(window.next);
  }
  if (window || rowsByWindow.length !== windows.size) return undefined;
  return { rows_processed_by_window: rowsByWindow, observed_rows: rowsByWindow.reduce((sum, count) => sum + count, 0), terminal_window: end };
};

/** Preserve each source receipt while recognizing a verified recovery through the end of the listing. */
export const recoveredCollectionChain = (sources: unknown, counts: ReturnType<typeof collectionSourceCounts>): boolean =>
  counts?.terminal_window === true && counts.rows_processed_by_window.length > 1
  && Array.isArray(sources) && sources.every(source => object(source)
    && source.truncated === false && source.loading === false && (source.complete === true
      || object(source.coverage) && object(source.coverage.pagination) && source.coverage.pagination.stop_reason === 'items_not_found'));

export interface BrowserDataDescriptor {
  data_ref: string; kind: string; row_count?: number;
  fields: Array<{ field: string; types: string[] }>;
  fields_complete: boolean; source_complete: boolean;
  positional_columns?: BrowserPositionalColumns;
  sources: BrowserDataSource[]; derived_from?: string[];
  source_issues?: BrowserSourceIssue[];
  source_issues_truncated?: true;
  comparison_issues?: BrowserComparisonIssue[];
}
export interface BrowserDataValue {
  value: unknown;
  descriptor: BrowserDataDescriptor;
  /** Only a direct collection or a visit receipt can supply a detail plan.
   * Never infer one from data rows or propagate it through transforms. */
  details?: BrowserDetailOrigin;
  /** Column order from a captured table or a table operation. */
  tableColumns?: readonly string[];
  /** Named members serialized directly from retained position-addressed rows. */
  jsonRowSources?: BrowserJsonRowSources;
  /** An array exported under one or more equivalent authored return names. */
  arrayReturn?: BrowserDataArrayReturn;
  /** Observed destinations aligned to these rows outside their authored fields. */
  rowLinks?: BrowserRowLinks;
}
export type BrowserDetailOrigin =
  | { kind: 'listing'; bridge_id: string; urls: readonly string[] }
  | { kind: 'visits'; listing_ref: string; verify?: BrowserDetailCheck };
export type BrowserRowLinks = { field: string; addresses: readonly string[] };
export type BrowserTableRowLinks = BrowserRowLinks & { fields: readonly string[] };
type RowAddressProof = { field: string; fields?: readonly string[]; rows: ReadonlyArray<{ key: string; address: string }> };

export const browserLinkedRead = ({ descriptor, rowLinks, arrayReturn }: BrowserDataValue) => rowLinks && ({
  rows: rowLinks.addresses.length,
  column: rowLinks.field,
  ...(arrayReturn ? { array_member: arrayReturn.field } : {}),
  step: { do: 'read', urls_from: descriptor.data_ref },
  note: 'Use this step to read the observed destinations for these rows in order.',
});

const rowAddressKey = (row: unknown, fields?: readonly string[]): string | undefined => {
  if (!object(row)) return;
  if (!fields) return createHash('sha256').update(canonicalJSONStringify(row)).digest('hex');
  const cells = fields.map(field => Object.hasOwn(row, field) ? row[field] : undefined);
  if (cells.some(cell => typeof cell !== 'string')) return;
  return createHash('sha256').update(JSON.stringify(cells)).digest('hex');
};

const rowAddressKeys = (value: readonly unknown[] | undefined, fields?: readonly string[]): string[] | undefined => {
  if (!value?.length || value.length > BRIDGE_TABLE_CELL_URL_LIMITS.links) return;
  const keys = value.map(row => rowAddressKey(row, fields));
  if (keys.every(key => key !== undefined) && new Set(keys).size === keys.length) return keys;
};

/** Keep the address outside the data columns. A computation may reorder or
 * filter rows and add fields. Each surviving row must match every captured
 * field of a witnessed row with one address. */
const tableRowAddressProof = (value: readonly unknown[] | undefined, observed: BrowserTableRowLinks | undefined,
  parent: RowAddressProof | undefined): RowAddressProof | undefined => {
  const fields = observed?.fields ?? parent?.fields;
  const field = observed?.field ?? parent?.field;
  if (!field || fields !== undefined && (!isBrowserPositionalColumns(fields) || !fields.includes(field)
    || new Set(fields).size !== fields.length)) return;
  const keys = rowAddressKeys(value, fields);
  if (!keys) return;
  const known = parent && new Map(parent.rows.map(row => [row.key, row.address]));
  const addresses = browserReadAddresses(observed?.addresses ?? keys.map(key => known?.get(key)));
  if (addresses?.length !== keys.length) return;
  return { field, ...(fields && { fields: [...fields] }), rows: keys.map((key, index) => ({ key, address: addresses[index]! })) };
};

/** Only a complete, readable parent can supply destinations for projected rows. */
const projectedRowAddressProof = (value: readonly unknown[] | undefined, projected: BrowserRowLinks | undefined,
  parent: RowAddressProof | undefined): RowAddressProof | undefined => {
  if (!projected || !parent || projected.field !== parent.field) return;
  const keys = rowAddressKeys(value);
  const addresses = browserReadAddresses(projected.addresses);
  if (!keys || addresses?.length !== keys.length) return;
  const witnessed = new Set(parent.rows.map(row => row.address));
  if (!addresses.every(address => witnessed.has(address))) return;
  return { field: parent.field, rows: keys.map((key, index) => ({ key, address: addresses[index]! })) };
};

export interface BrowserDataArrayReturn {
  field: string;
  tableColumns?: readonly string[];
  positionalColumns?: BrowserPositionalColumns;
}
/** The same array exposed by a verified named return or a bare array result. */
export const browserDataRows = (value: unknown, arrayReturn?: BrowserDataArrayReturn): unknown[] | undefined => {
  const rows = arrayReturn && object(value) ? value[arrayReturn.field] : value;
  return Array.isArray(rows) ? rows : undefined;
};
export type BrowserJsonRowSources = Readonly<Record<string, string>>;
export const completeUnscopedBrowserRead = (descriptor: BrowserDataDescriptor): BrowserDataSource | undefined => {
  const [read, other] = descriptor.sources;
  if (read?.kind === 'read' && !other && read.complete && read.coverage === undefined
    && read.page && read.url && !descriptor.derived_from) return read;
};
export type BrowserDataAccess = string | {
  targetScope: string;
  recipeRun: string;
  allowCrossTarget?: true;
};
export const browserDataSourceIssues = (sources: readonly BrowserDataSource[]): Pick<BrowserDataDescriptor, 'source_issues' | 'source_issues_truncated'> => {
  const issues = [...new Map(sources.flatMap(source => source.issues ?? []).map(issue => [canonicalJSONStringify(issue), issue])).values()];
  return { ...(issues.length ? { source_issues: structuredClone(issues.slice(-2)) } : {}), ...(issues.length > 2 ? { source_issues_truncated: true as const } : {}) };
};
export interface BrowserDataStore {
  keep(scope: BrowserDataAccess, value: unknown, sources: readonly BrowserDataSource[], parents?: readonly string[],
    tableColumns?: readonly string[], positionalColumns?: BrowserPositionalColumns,
    evidence?: { jsonRowSources?: BrowserJsonRowSources; comparisonIssues?: BrowserComparisonIssue[];
      arrayReturn?: BrowserDataArrayReturn; tableRowLinks?: BrowserTableRowLinks;
      projectedRowLinks?: BrowserRowLinks; details?: BrowserDetailOrigin }): BrowserDataValue;
  read(scope: BrowserDataAccess, ref: string): BrowserDataValue;
  readBounded(scope: BrowserDataAccess, ref: string, maxChars: number): BrowserDataValue | undefined;
  describe(scope: BrowserDataAccess, ref: string): BrowserDataDescriptor;
  matchingTable(scope: BrowserDataAccess, readRef: string, fields: readonly string[]): string | undefined;
}
export const browserDataError = (message: string): IngredientError => new IngredientError('DOM_CHECK_FAILED',
  `Browser data: ${message}`, { slug: 'dom-act', executed: false });

/** JSON snapshots only, with limits applied before serializing or retaining.
 * Never silently coerce non-finite calculations to JSON null. */
export const browserDataJson = (value: unknown): string => {
  let nodes = 0;
  const ancestors = new Set<object>();
  const problem = (message: string, path: string, reason: 'undefined' | 'non_finite' | 'cycle' | 'non_json' | 'limit') =>
    Object.assign(browserDataError(message), { browser_data_problem: { path: path.slice(0, 256), ...(path.length > 256 ? { path_truncated: true } : {}), reason } });
  const visit = (item: unknown, depth: number, path: string): void => {
    if (++nodes > BROWSER_DATA_LIMITS.nodes || depth > BROWSER_DATA_LIMITS.depth) throw problem('data exceeds the node or depth limit', path, 'limit');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (typeof item !== 'object' || item === null || ancestors.has(item)) throw problem('operation must return finite, acyclic JSON data', path,
      item === undefined ? 'undefined' : typeof item === 'number' ? 'non_finite' : typeof item === 'object' ? 'cycle' : 'non_json');
    ancestors.add(item);
    if (Array.isArray(item)) {
      if (item.length > BROWSER_DATA_LIMITS.rows) throw problem(`an array exceeds ${BROWSER_DATA_LIMITS.rows} items; narrow the capture or operation`, path, 'limit');
      for (let index = 0; index < item.length; index++) visit(item[index], depth + 1, `${path}[${index}]`);
    } else {
      const prototype: unknown = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) throw problem('operation returned a non-JSON object', path, 'non_json');
      for (const [key, child] of Object.entries(item)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw problem('prototype-sensitive keys cannot be retained', path, 'non_json');
        visit(child, depth + 1, `${path}[${JSON.stringify(key)}]`);
      }
    }
    ancestors.delete(item);
  };
  visit(value, 0, '$');
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > BROWSER_DATA_LIMITS.bytes) throw problem('data exceeds the 4 MB snapshot limit', '$', 'limit');
  return json;
};

/** Host lineage is independent of authored arguments. Keep chat/session/token
 * and contract boundaries, while allowing a subsequent tool call in that scope. */
const browserDataIdentity = (call: ResolvedCall, fallback: string) => {
  const source = call.stepMeta?.execution_source;
  return source ? Object.fromEntries(Object.entries(source).filter(([key]) => !['turn_id', 'tool_call_id', 'correlation_id'].includes(key)))
    : { internal_run: call.stepMeta?.run_id ?? fallback };
};
export const browserDataScope = (call: ResolvedCall, fallback: string): string =>
  canonicalJSONStringify({ identity: browserDataIdentity(call, fallback), target: call.input.target ?? null });

/** An engine recipe can consume its own prior captures. The interactive tools
 * retain their caller-and-target scope across separately executed calls. */
export const browserDataAccess = (call: ResolvedCall, fallback: string): BrowserDataAccess => {
  const identity = browserDataIdentity(call, fallback);
  const targetScope = canonicalJSONStringify({ identity, target: call.input.target ?? null });
  const meta = call.stepMeta;
  if (!meta?.run_id || !meta.recipe_id || !meta.recipe_definition_sha256 || BROWSER_TOOLKIT_RECIPE_SLUGS.has(meta.recipe_id)
    || meta.entry_tool_name && isBrowserKeyTool(meta.entry_tool_name)) return targetScope;
  return { targetScope, recipeRun: canonicalJSONStringify({ identity, contract_id: meta.contract_id ?? null,
    run_id: meta.run_id, recipe_id: meta.recipe_id, definition: meta.recipe_definition_sha256 }) };
};
const targetScopeOf = (scope: BrowserDataAccess) => typeof scope === 'string' ? scope : scope.targetScope;
const typeOf = (value: unknown): string => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
export const browserDataShape = (value: unknown, emptyTableColumns: readonly string[] = []):
  Pick<BrowserDataDescriptor, 'kind' | 'row_count' | 'fields' | 'fields_complete'> => {
  const rows = Array.isArray(value) ? value : [value];
  const fields = new Map<string, Set<string>>();
  let complete = true;
  for (const field of emptyTableColumns) {
    if (field.length > 160 || fields.size >= 64) { complete = false; continue; }
    fields.set(field, new Set(['string']));
  }
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    for (const [field, item] of Object.entries(row)) {
      if (field.length > 160 || !fields.has(field) && fields.size >= 64) { complete = false; continue; }
      const types = fields.get(field) ?? new Set<string>(); types.add(typeOf(item)); fields.set(field, types);
    }
  }
  return { kind: typeOf(value), ...(Array.isArray(value) ? { row_count: value.length } : {}),
    fields: [...fields].map(([field, types]) => ({ field, types: [...types] })), fields_complete: complete };
};

export const createBrowserDataStore = (now: () => number = Date.now): BrowserDataStore => {
  type Entry = { scope: string; json: string; descriptor: BrowserDataDescriptor; at: number; bytes: number;
    tableColumns?: readonly string[]; jsonRowSources?: BrowserJsonRowSources; arrayReturn?: BrowserDataArrayReturn;
    rowAddressProof?: RowAddressProof; details?: BrowserDetailOrigin; recipeRun?: string; recipeRunOnly: boolean };
  const entries = new Map<string, Entry>();
  const snapshot = (entry: Entry): BrowserDataValue => ({
    value: JSON.parse(entry.json),
    descriptor: structuredClone(entry.descriptor),
    ...(entry.details ? { details: structuredClone(entry.details) } : {}),
    ...(entry.tableColumns ? { tableColumns: [...entry.tableColumns] } : {}),
    ...(entry.jsonRowSources ? { jsonRowSources: { ...entry.jsonRowSources } } : {}),
    ...(entry.arrayReturn ? { arrayReturn: structuredClone(entry.arrayReturn) } : {}),
    ...(entry.rowAddressProof ? { rowLinks: { field: entry.rowAddressProof.field,
      addresses: entry.rowAddressProof.rows.map(row => row.address) } } : {}),
  });
  const canRead = (scope: BrowserDataAccess, entry: Entry): boolean => {
    const sameTarget = entry.scope === targetScopeOf(scope);
    const sameRecipeRun = typeof scope !== 'string' && entry.recipeRun === scope.recipeRun;
    return sameTarget ? !entry.recipeRunOnly || sameRecipeRun
      : typeof scope !== 'string' && scope.allowCrossTarget === true && sameRecipeRun;
  };
  const entryFor = (scope: BrowserDataAccess, ref: string) => {
    const entry = entries.get(ref);
    if (!entry || !canRead(scope, entry) || now() - entry.at >= BROWSER_DATA_LIMITS.ttl_ms) {
      if (entry && now() - entry.at >= BROWSER_DATA_LIMITS.ttl_ms) entries.delete(ref);
      throw browserDataError('reference is unavailable in this caller scope or expired; read or collect again');
    }
    return entry;
  };
  const sweep = () => {
    for (const [key, entry] of entries) if (now() - entry.at >= BROWSER_DATA_LIMITS.ttl_ms) entries.delete(key);
    let bytes = [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    for (const [key, entry] of entries) {
      if (entries.size < BROWSER_DATA_LIMITS.entries && bytes <= BROWSER_DATA_LIMITS.total_bytes - BROWSER_DATA_LIMITS.bytes) break;
      entries.delete(key); bytes -= entry.bytes;
    }
  };
  return {
    keep(scope, value, sources, parents = [], tableColumns, positionalColumns, evidence) {
      const { jsonRowSources, comparisonIssues, details } = evidence ?? {};
      const comparisons = isBrowserComparisonIssues(comparisonIssues) ? comparisonIssues : undefined;
      for (const source of sources) if (source.issues !== undefined && (source.complete || !isBrowserSourceIssues(source.issues))) throw browserDataError('invalid source coverage issue');
      const json = browserDataJson(value);
      const unique = [...new Map(sources.map(source => [canonicalJSONStringify(source), source])).values()];
      if (unique.length > 40 || JSON.stringify(unique).length > 12_000) throw browserDataError('source lineage exceeds its bound');
      const complete = unique.length > 0 && unique.every(source => source.complete);
      const parent = parents.length === 1 ? entries.get(parents[0]!) : undefined;
      const parentAddresses = parent?.rowAddressProof && canRead(scope, parent) && now() - parent.at < BROWSER_DATA_LIMITS.ttl_ms
        ? parent.rowAddressProof : undefined;
      const returned = evidence?.arrayReturn;
      // A scalar alongside the rows can describe them without supplying a second array.
      const arrayReturn = complete && returned && isBrowserDataName(returned.field) && object(value)
        && Object.hasOwn(value, returned.field) && Array.isArray(value[returned.field])
        && Object.values(value).every(member => member === null || typeof member !== 'object'
          || isDeepStrictEqual(member, value[returned.field]))
        ? structuredClone(returned) : undefined;
      const rows = browserDataRows(value, arrayReturn);
      const rowAddressProof = complete ? tableRowAddressProof(rows, evidence?.tableRowLinks, parentAddresses)
        ?? projectedRowAddressProof(rows, evidence?.projectedRowLinks, parentAddresses) : undefined;
      const sourceKey = canonicalJSONStringify(unique);
      const declaredColumns = Array.isArray(value) && tableColumns?.length && tableColumns.length <= 128
        && (value.length === 0 || (isBrowserPositionalColumns(tableColumns)
          && new Set(tableColumns).size === tableColumns.length
          && value.every(row => object(row) && Object.keys(row).length === tableColumns.length
            && tableColumns.every(column => Object.hasOwn(row, column))))) ? [...tableColumns] : undefined;
      const positions = isBrowserPositionalColumns(positionalColumns)
        && Array.isArray(value) && value.every(row => Array.isArray(row) && row.length === positionalColumns.length)
        ? [...positionalColumns] : undefined;
      const columnKey = JSON.stringify(declaredColumns);
      const positionKey = JSON.stringify(positions);
      const rowSourceKey = jsonRowSources && canonicalJSONStringify(jsonRowSources);
      const comparisonKey = comparisons && canonicalJSONStringify(comparisons);
      const arrayReturnKey = arrayReturn && canonicalJSONStringify(arrayReturn);
      const rowAddressKey = rowAddressProof && canonicalJSONStringify(rowAddressProof);
      const detailKey = details && canonicalJSONStringify(details);
      const targetScope = targetScopeOf(scope);
      const recipeRun = typeof scope === 'string' ? undefined : scope.recipeRun;
      // A result derived using the recipe's cross-target access stays within
      // that run, even if the caller later queries its data_ref on this target.
      const recipeRunOnly = typeof scope !== 'string' && parents.some(ref => {
        const parent = entryFor(scope, ref);
        return parent.recipeRunOnly || parent.scope !== targetScope;
      });
      for (const entry of entries.values()) if (entry.scope === targetScope && entry.json === json
        && now() - entry.at < BROWSER_DATA_LIMITS.ttl_ms && canonicalJSONStringify(entry.descriptor.sources) === sourceKey
        && JSON.stringify(entry.tableColumns) === columnKey
        && JSON.stringify(entry.descriptor.positional_columns) === positionKey
        && (entry.jsonRowSources && canonicalJSONStringify(entry.jsonRowSources)) === rowSourceKey
        && (entry.descriptor.comparison_issues && canonicalJSONStringify(entry.descriptor.comparison_issues)) === comparisonKey
        && (entry.arrayReturn && canonicalJSONStringify(entry.arrayReturn)) === arrayReturnKey
        && (entry.rowAddressProof && canonicalJSONStringify(entry.rowAddressProof)) === rowAddressKey
        && (entry.details && canonicalJSONStringify(entry.details)) === detailKey
        && entry.recipeRun === recipeRun && entry.recipeRunOnly === recipeRunOnly
        && canonicalJSONStringify(entry.descriptor.derived_from ?? []) === canonicalJSONStringify([...new Set(parents)].slice(0, 40))) {
        return snapshot(entry);
      }
      sweep();
      const ref = `data:${randomUUID()}`;
      // Source identities and coverage remain exact; source bounds are already
      // the browser's capture bounds, independently of model output clipping.
      const descriptor: BrowserDataDescriptor = { data_ref: ref,
        ...browserDataShape(value, Array.isArray(value) && !value.length ? declaredColumns : undefined),
        ...(positions ? { positional_columns: positions } : {}),
        source_complete: complete,
        sources: structuredClone(unique), ...(parents.length ? { derived_from: [...new Set(parents)].slice(0, 40) } : {}),
        ...(comparisons ? { comparison_issues: structuredClone(comparisons) } : {}) };
      Object.assign(descriptor, browserDataSourceIssues(unique));
      const entry = { scope: targetScope, json, descriptor, at: now(),
        bytes: Buffer.byteLength(json) + Buffer.byteLength(columnKey ?? '') + Buffer.byteLength(positionKey ?? '')
          + Buffer.byteLength(rowSourceKey ?? '') + Buffer.byteLength(comparisonKey ?? '') + Buffer.byteLength(arrayReturnKey ?? '')
          + Buffer.byteLength(rowAddressKey ?? '') + Buffer.byteLength(detailKey ?? ''),
        ...(details ? { details: structuredClone(details) } : {}),
        ...(jsonRowSources ? { jsonRowSources: { ...jsonRowSources } } : {}),
        ...(arrayReturn ? { arrayReturn } : {}),
        ...(rowAddressProof ? { rowAddressProof } : {}),
        ...(declaredColumns ? { tableColumns: declaredColumns } : {}), ...(recipeRun ? { recipeRun } : {}), recipeRunOnly };
      entries.set(ref, entry);
      return snapshot(entry);
    },
    read(scope, ref) { return snapshot(entryFor(scope, ref)); },
    readBounded(scope, ref, maxChars) {
      const entry = entryFor(scope, ref);
      if (entry.json.length > maxChars) return;
      return snapshot(entry);
    },
    describe(scope, ref) { return structuredClone(entryFor(scope, ref).descriptor); },
    matchingTable(scope, readRef, fields) {
      const input = entryFor(scope, readRef);
      const read = completeUnscopedBrowserRead(input.descriptor);
      if (!read) return;
      const current = now();
      let selected: string | undefined;
      for (const [ref, entry] of entries) {
        if (entry.scope !== input.scope || !canRead(scope, entry) || current - entry.at >= BROWSER_DATA_LIMITS.ttl_ms) continue;
        const { descriptor } = entry;
        const [table, additional] = descriptor.sources;
        if (table?.kind !== 'table' || table.page !== read.page || table.url !== read.url || additional
          || descriptor.derived_from || !descriptor.source_complete || !descriptor.fields_complete
          || !descriptor.row_count || !fields.every(field => descriptor.fields.some(column => column.field === field))) continue;
        if (selected !== undefined) return;
        selected = ref;
      }
      return selected;
    },
  };
};
export const browserDataStore = createBrowserDataStore();
