import { parseBrowserActSteps } from './browser-act.js';

/** A compact displayed row and its one resolved destination in this capture. */
export interface BrowserLinkedRow {
  text: string;
  url: string;
  path: string;
}

/** Visible dates in the same row order as a complete captured link list. */
export interface BrowserLinkedDateColumn {
  column: string;
  dates: string[];
}

/** Displayed fields aligned to the captured rows and their links. */
export interface BrowserLinkedTableFields {
  /** Displayed row header and scalar cells, excluding the last action column. */
  display?: { columns: string[]; rows: string[][] };
  date_columns?: BrowserLinkedDateColumn[];
  status_column?: { column: string; link_column: string; values: string[] };
}

/** Observations from one captured, cleaned DOM, not claims about unseen frames or later states. */
export interface BrowserExtractionTargets {
  source: 'captured_dom';
  scope: 'page' | 'element';
  source_complete: boolean;
  tables_complete: boolean;
  tables: Array<{ step?: { do: 'table'; ref?: string; selector?: string }; label?: string; label_truncated?: true;
    headers?: string[]; columns?: string[]; columns_complete?: boolean }>;
  files?: Array<{ step: { do: 'download'; ref: string }; label?: string; label_truncated?: true; format?: string; filename?: string }>;
  files_truncated?: true;
  file_addresses?: Array<{ address: string; label?: string; label_truncated?: true }>;
  file_addresses_truncated?: true;
  /** The existing collection_hint supplies the checked field selectors, without repeating its plan. */
  collection?: { items: string; fields: string[]; rows_in_snapshot: number; linked_rows?: BrowserLinkedRow[];
    table_fields?: BrowserLinkedTableFields };
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: readonly string[]) => Object.keys(v).every(k => allowed.includes(k));
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const fileLabel = (file: Record<string, unknown>): boolean =>
  (file.label === undefined || text(file.label, 80))
  && (file.label_truncated === undefined || file.label_truncated === true && typeof file.label === 'string');

export const isObservedFileAddress = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\/[^\s<>"\\]+$/iu.test(value) && !value.endsWith('…')
  && parseBrowserActSteps([{ do: 'download', address: value }]).ok;

export const isBrowserCalendarDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(v)) return false;
  const date = new Date(v + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === v;
};
const linkedRow = (v: unknown): v is BrowserLinkedRow => {
  if (!object(v) || !keys(v, ['text', 'url', 'path']) || !text(v.text, 160) || !text(v.url, 256) || !text(v.path, 256)) return false;
  try {
    const address = new URL(v.url);
    return (address.protocol === 'http:' || address.protocol === 'https:') && !address.username && !address.password && address.pathname === v.path;
  } catch { return false; }
};
const dateColumns = (value: unknown, rowCount: unknown): value is BrowserLinkedDateColumn[] =>
  Array.isArray(value) && value.length > 0 && value.length <= 3
  && value.every(column => object(column) && keys(column, ['column', 'dates'])
    && text(column.column, 80) && Array.isArray(column.dates) && column.dates.length === rowCount
    && column.dates.every(isBrowserCalendarDate));
const tableFields = (value: unknown, rowCount: unknown): value is BrowserLinkedTableFields => {
  if (!object(value) || !keys(value, ['date_columns', 'status_column', 'display'])
    || value.date_columns === undefined && value.status_column === undefined && value.display === undefined) return false;
  if (value.display !== undefined) {
    const d = value.display;
    if (!object(d) || !keys(d, ['columns', 'rows']) || !Array.isArray(d.columns) || !Array.isArray(d.rows)) return false;
    const width = d.columns.length;
    if (width < 2 || width > 6 || !d.columns.every(name => text(name, 40)) || new Set(d.columns).size !== width
      || d.rows.length !== rowCount || !d.rows.every(row => Array.isArray(row) && row.length === width
        && row.every(cell => text(cell, 120)))) return false;
  }
  const status = value.status_column;
  return (value.date_columns === undefined || dateColumns(value.date_columns, rowCount))
    && (status === undefined || object(status) && keys(status, ['column', 'link_column', 'values'])
      && text(status.column, 80) && text(status.link_column, 80) && Array.isArray(status.values)
      && status.values.length === rowCount && status.values.every(item => text(item, 48)));
};
export const isBrowserExtractionTargets = (v: unknown): v is BrowserExtractionTargets => object(v)
  && keys(v, ['source', 'scope', 'source_complete', 'tables_complete', 'tables', 'collection', 'files', 'files_truncated',
    'file_addresses', 'file_addresses_truncated']) && v.source === 'captured_dom'
  && ['page', 'element'].includes(String(v.scope)) && typeof v.source_complete === 'boolean' && typeof v.tables_complete === 'boolean'
  && Array.isArray(v.tables) && v.tables.length <= 3 && v.tables.every(table => object(table) && keys(table, ['step', 'label', 'label_truncated', 'headers', 'columns', 'columns_complete'])
    && (table.label === undefined || text(table.label, 80)) && (table.label_truncated === undefined || table.label_truncated === true && table.label !== undefined)
    && (table.step === undefined || object(table.step) && keys(table.step, ['do', 'ref', 'selector']) && table.step.do === 'table'
      && (table.step.ref === undefined || typeof table.step.ref === 'string' && /^e[1-9]\d{0,8}$/.test(table.step.ref))
      && (table.step.selector === undefined || text(table.step.selector, 1_000))
      && !(table.step.ref !== undefined && table.step.selector !== undefined))
    && ['headers', 'columns'].every(key => table[key] === undefined || Array.isArray(table[key]) && (table[key] as unknown[]).length <= 8
      && (table[key] as unknown[]).every(value => typeof value === 'string' && value.length <= 80))
    && (table.columns_complete === undefined || typeof table.columns_complete === 'boolean')
    && (table.columns_complete !== true || v.source_complete === true && Array.isArray(table.columns) && table.columns.length > 0))
  && (v.files === undefined || Array.isArray(v.files) && v.files.length <= 3 && v.files.every(file => object(file)
    && keys(file, ['step', 'label', 'label_truncated', 'format', 'filename']) && object(file.step) && keys(file.step, ['do', 'ref']) && file.step.do === 'download'
    && (file.filename === undefined || typeof file.filename === 'string' && text(file.filename, 120) && !/[\\/\p{Cc}]/u.test(file.filename))
    && typeof file.step.ref === 'string' && /^e[1-9]\d{0,8}$/.test(file.step.ref) && fileLabel(file)
    && (file.format === undefined || typeof file.format === 'string' && /^[a-z0-9]{1,8}$/u.test(file.format))))
  && (v.files_truncated === undefined || v.files_truncated === true)
  && (v.file_addresses === undefined || Array.isArray(v.file_addresses) && v.file_addresses.length <= 3 && v.file_addresses.every(file => object(file)
    && keys(file, ['address', 'label', 'label_truncated']) && isObservedFileAddress(file.address) && fileLabel(file)))
  && (v.file_addresses_truncated === undefined || v.file_addresses_truncated === true)
  && (v.collection === undefined || object(v.collection) && keys(v.collection, ['items', 'fields', 'rows_in_snapshot', 'linked_rows', 'table_fields'])
    && text(v.collection.items, 1_000) && Array.isArray(v.collection.fields) && v.collection.fields.length <= 4
    && v.collection.fields.every(field => text(field, 40)) && Number.isSafeInteger(v.collection.rows_in_snapshot)
    && Number(v.collection.rows_in_snapshot) >= 3 && Number(v.collection.rows_in_snapshot) <= 50
    && (v.collection.linked_rows === undefined || v.scope === 'page' && v.source_complete === true
      && Array.isArray(v.collection.linked_rows) && v.collection.linked_rows.length === v.collection.rows_in_snapshot
      && v.collection.linked_rows.length <= 8 && v.collection.linked_rows.every(linkedRow))
    && (v.collection.table_fields === undefined || Array.isArray(v.collection.linked_rows)
      && tableFields(v.collection.table_fields, v.collection.rows_in_snapshot)))
  && JSON.stringify(v).length <= 2_000;
