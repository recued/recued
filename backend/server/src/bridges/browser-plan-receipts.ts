import { createHash } from 'node:crypto';
import { BROWSER_ACT_MAX_STEPS, BROWSER_ACT_TABLE_MAX_EXPECTED_HEADERS, BROWSER_DATA_REF, isBrowserDataName, type BrowserFailureDetails } from '@recued/contracts';
import type { BrowserDataValue } from './browser-data-store.js';

type BrowserOrderedRowsProof = { readonly columns: readonly string[]; readonly count: number; readonly sha256: string };

/** The location of a replayable result and its binding evidence, independent of its rows. */
export type BrowserPlanDataReceipt = {
  readonly ref: string; readonly position: number; readonly kind: 'data';
  readonly field: 'data_ref' | 'entry_data.data_ref' | 'line_data.data_ref' | 'table_data.data_ref' | 'read_group.data_ref' | `retained_data.${string}`;
  readonly address_index?: number;
  readonly unique_headers?: readonly string[]; readonly latest_input?: string;
  readonly batch_name?: string;
  readonly ordered_rows?: BrowserOrderedRowsProof;
  readonly rate_selection?: { readonly operation: number; readonly selection_step: number;
    readonly rate_source: string; readonly selected_rate_ref: string };
  /** The separate source document verified by an automatic table retry. */
  readonly recovered_table?: { readonly page: string; readonly url: string; readonly source_page?: string };
};
export type BrowserPlanReceipt =
  | BrowserPlanDataReceipt
  | { readonly ref: string; readonly position: number; readonly kind: 'files' | 'pdfs' };

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function browserPlanRowsDigest(rows: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** Keep a bounded receipt of exact cells without persisting the cell values. */
export function browserPlanOrderedRows(value: BrowserDataValue): BrowserOrderedRowsProof | undefined {
  const columns = value.tableColumns;
  if (!value.descriptor.source_complete || !columns?.length || columns.length > 16 || !Array.isArray(value.value)
    || value.value.length < 1 || value.value.length > 32 || columns.some(column => column.includes('{{'))) return;
  const rows: unknown[][] = [];
  let size = 0;
  for (const row of value.value) {
    if (!record(row) || Object.keys(row).length !== columns.length || columns.some(column => !Object.hasOwn(row, column))) return;
    const cells = columns.map(column => row[column]);
    if (cells.some(cell => cell !== null && !['string', 'boolean', 'number'].includes(typeof cell))) return;
    size += JSON.stringify(cells).length;
    if (size > 8_192) return;
    rows.push(cells);
  }
  return { columns, count: rows.length, sha256: browserPlanRowsDigest(rows) };
}

const uniqueNamedHeaders = (table: Record<string, unknown>): string[] | undefined => {
  const columns = table.data_columns;
  if (table.data_source_complete !== true || !Array.isArray(columns) || columns.length > BROWSER_ACT_TABLE_MAX_EXPECTED_HEADERS) return;
  const counts = new Map<string, number>();
  const named: string[] = [];
  for (const column of columns) {
    if (!record(column) || typeof column.label !== 'string' || typeof column.field !== 'string') return;
    const label = column.label;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    if (label === column.field && label.length > 0 && label.length <= 160) named.push(label);
  }
  const unique = named.filter(label => counts.get(label) === 1);
  if (unique.length) return unique;
};

export const browserPrimaryPlanReceipt = (value: unknown, position: number): BrowserPlanDataReceipt | undefined => {
  if (!record(value) || typeof value.data_ref !== 'string' || !BROWSER_DATA_REF.test(value.data_ref)) return;
  const unique_headers = uniqueNamedHeaders(value);
  const input = value.input_source;
  const latest_input = record(input) && input.selection === 'latest_in_batch'
    && typeof input.data_ref === 'string' && BROWSER_DATA_REF.test(input.data_ref) ? input.data_ref : undefined;
  return { ref: value.data_ref, position, kind: 'data', field: 'data_ref',
    ...(unique_headers ? { unique_headers } : {}), ...(latest_input ? { latest_input } : {}) };
};

export const browserTablePlanReceipt = (value: Record<string, unknown>, position: number): BrowserPlanDataReceipt | undefined => {
  const receipt = browserPrimaryPlanReceipt(value.table_data, position);
  if (receipt) return { ...receipt, field: 'table_data.data_ref' };
};

export const browserRetainedOperation = (receipt: BrowserPlanDataReceipt): string | undefined => {
  if (receipt.field.startsWith('retained_data.')) {
    const name = receipt.field.slice('retained_data.'.length);
    if (isBrowserDataName(name)) return name;
  }
};

export const browserRetainedPlanReceipts = (value: unknown, position: number): BrowserPlanDataReceipt[] => {
  if (!record(value) || !record(value.retained_data)) return [];
  return Object.entries(value.retained_data).flatMap(([name, ref]): BrowserPlanDataReceipt[] =>
    isBrowserDataName(name) && typeof ref === 'string' && BROWSER_DATA_REF.test(ref)
      ? [{ ref, position, kind: 'data', field: `retained_data.${name}`, batch_name: name }] : []);
};

// These Act operations put the retained descriptor under a named read result.
export const browserDataReadEnvelope: ReadonlyMap<string, string> = new Map([
  ['table', 'table'], ['table.choices', 'comparison'], ['collect', 'collection'], ['data', 'data'],
]);

export const browserPlanReceipts = (results: readonly { result: unknown }[], failure?: BrowserFailureDetails,
  bindings: readonly BrowserPlanDataReceipt[] = []): BrowserPlanReceipt[] => {
  const receipts = new Map<string, BrowserPlanReceipt>();
  const keep = (receipt: BrowserPlanDataReceipt, recorded = false): void => {
    const operation = browserRetainedOperation(receipt);
    const key = `${receipt.ref}:${receipt.position}${operation ? `:${operation}` : ''}`;
    const previous = receipts.get(key);
    if (!previous) receipts.set(key, receipt);
    else if (recorded && previous.kind === 'data' && previous.field === receipt.field) receipts.set(key, { ...previous, ...receipt });
  };
  const addData = (value: unknown, position: number, address_index?: number): void => {
    if (!record(value)) return;
    const keepRead = (receipt: BrowserPlanDataReceipt): void => {
      keep(address_index === undefined ? receipt : { ...receipt, address_index });
    };
    const remember = (ref: unknown, field: BrowserPlanDataReceipt['field']): void => {
      if (typeof ref === 'string' && BROWSER_DATA_REF.test(ref)) {
        keepRead({ ref, position, kind: 'data', field });
      }
    };
    const primary = browserPrimaryPlanReceipt(value, position);
    if (primary) keepRead(primary);
    const table = browserTablePlanReceipt(value, position);
    if (table) keepRead(table);
    for (const receipt of browserRetainedPlanReceipts(value, position)) keepRead(receipt);
    if (record(value.entry_data)) remember(value.entry_data.data_ref, 'entry_data.data_ref');
    if (record(value.line_data)) remember(value.line_data.data_ref, 'line_data.data_ref');
  };
  const addFile = (value: unknown, position: number, kind: 'files' | 'pdfs'): void => {
    if (!record(value)) return;
    const ref = value.file_ref;
    if (typeof ref === 'string' && /^file:[\w-]{1,160}$/u.test(ref) && !receipts.has(ref)) {
      receipts.set(ref, { ref, position, kind });
    }
  };
  for (const { result } of results) {
    if (!record(result)) continue;
    addData(result, 1);
    addFile(result, 1, 'files');
    addFile(result.file, 1, 'files');
    addFile(result.pdf, 1, 'pdfs');
    if (Array.isArray(result.files)) for (const file of result.files) {
      if (record(file)) addFile(file, typeof file.step === 'number' ? file.step : 1, 'files');
    }
    if (Array.isArray(result.data)) for (const row of result.data) {
      if (record(row) && typeof row.step === 'number') addData(row, row.step);
    }
    if (Array.isArray(result.read_groups)) for (const group of result.read_groups) {
      if (!record(group) || typeof group.step !== 'number' || group.bound_as !== undefined && !isBrowserDataName(group.bound_as)) continue;
      const receipt = browserPrimaryPlanReceipt(group, group.step);
      if (receipt) keep({ ...receipt, field: 'read_group.data_ref',
        ...(isBrowserDataName(group.bound_as) ? { batch_name: group.bound_as } : {}) });
    }
    if (!Array.isArray(result.tabs)) continue;
    for (const tab of result.tabs) {
      if (!record(tab)) continue;
      if (Array.isArray(tab.reads)) for (const read of tab.reads) {
        if (!record(read) || typeof read.step !== 'number') continue;
        const address = read.address_index;
        const index = typeof address === 'number' && Number.isSafeInteger(address) && address >= 1 && address <= BROWSER_ACT_MAX_STEPS
          ? address : undefined;
        addData(read, read.step, index);
        for (const field of browserDataReadEnvelope.values()) addData(read[field], read.step, index);
      }
      for (const kind of ['files', 'pdfs'] as const) {
        const files = tab[kind];
        if (!Array.isArray(files)) continue;
        for (const file of files) {
          if (!record(file) || typeof file.step !== 'number') continue;
          addFile(file, file.step, kind);
        }
      }
    }
  }
  for (const file of failure?.completed_files ?? []) {
    addFile(file, file.step, file.note === undefined ? 'files' : 'pdfs');
  }
  for (const datum of failure?.completed_data ?? []) {
    // A failed read can report several representations without their names.
    if (datum.from !== 'read') addData(datum, datum.step);
  }
  for (const binding of bindings) keep(binding, true);
  return [...receipts.values()];
};
