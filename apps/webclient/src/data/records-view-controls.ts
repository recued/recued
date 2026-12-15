import {
  RECORDS_MAX_PREDICATES, isRecordsViewGroupField, parseRecordsViewSettings, recordFieldLabel,
  type RecordsEntitySnapshot, type RecordsFieldSnapshot, type RecordsGroupCounts, type RecordsGroupKey, type RecordsViewSettings,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';

export interface RecordsFilterDraft { field: string; op: string; value: string }
export interface RecordsViewDraft { filters: RecordsFilterDraft[]; sort: string; groupBy: string }
export interface RecordsBrowseState {
  view: RecordsViewSettings;
  viewDraft: RecordsViewDraft;
  nextCursor: string | null;
  prevCursor: string | null;
  page: number;
  groupCounts: RecordsGroupCounts | null;
  selectedGroup: { key: RecordsGroupKey } | null;
}

export const recordsViewDraft = (view: RecordsViewSettings): RecordsViewDraft => ({
  filters: Object.entries(view.filters ?? {}).map(([field, filter]) => ({
    field,
    op: filter.op === 'is_null' && !filter.value ? 'is_not_null' : filter.op,
    value: filter.op === 'is_null' ? '' : filter.op === 'in' ? JSON.stringify(filter.value) : String(filter.value),
  })),
  sort: view.sort ?? 'id',
  groupBy: view.group_by ?? '',
});
export const initialRecordsBrowseState = (view: RecordsViewSettings = {}): RecordsBrowseState => ({
  view, viewDraft: recordsViewDraft(view), nextCursor: null, prevCursor: null, page: 1,
  groupCounts: null, selectedGroup: null,
});
export const recordsViewHasDraft = (state: RecordsBrowseState): boolean =>
  JSON.stringify(state.viewDraft) !== JSON.stringify(recordsViewDraft(state.view));

const ordered = (field: RecordsFieldSnapshot): boolean =>
  ['number', 'decimal', 'date', 'datetime', 'boolean'].includes(field.kind);
export const recordsFieldLabel = (field: RecordsFieldSnapshot): string =>
  field.label ?? (field.key === 'id' ? 'Record ID' : recordFieldLabel(field.key));
export const recordsFilterOperators = (field: RecordsFieldSnapshot): string[] => [
  ...(field.kind === 'text' || field.kind === 'id' ? [] : ['eq', 'ne', 'in']),
  ...(ordered(field) && field.kind !== 'boolean' ? ['lt', 'lte', 'gt', 'gte'] : []),
  ...(field.kind === 'string' ? ['prefix'] : []),
  ...(field.kind === 'id' ? [] : ['is_null', 'is_not_null']),
];
export const recordsSortFields = (entity: RecordsEntitySnapshot): Array<{ key: string; label: string }> => [
  { key: 'id', label: 'Record ID' },
  { key: '_record.created_at', label: 'Created' },
  { key: '_record.updated_at', label: 'Updated' },
  ...entity.fields.filter(ordered).map(field => ({ key: field.key, label: recordsFieldLabel(field) })),
];
const recordsGroupFields = (entity: RecordsEntitySnapshot): RecordsFieldSnapshot[] =>
  entity.fields.filter(isRecordsViewGroupField);

const filterValue = (field: RecordsFieldSnapshot, value: unknown): string | number | boolean | null => {
  if (value === null) return null;
  if (field.kind === 'number') {
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number))) throw new Error(`Type a number for ${field.key}.`);
    return number;
  }
  if (field.kind === 'boolean') {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    throw new Error(`Choose yes or no for ${field.key}.`);
  }
  if (typeof value !== 'string') throw new Error(`Type some text for ${field.key}.`);
  if (field.kind === 'decimal' && !/^-?\d+(?:\.\d+)?$/.test(value)) throw new Error(`Type an amount for ${field.key}.`);
  if (field.kind === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw new Error(`Type a date for ${field.key}.`);
  if (field.kind === 'datetime' && (!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value)))) {
    throw new Error(`Type a date, a time, and a time zone for ${field.key}.`);
  }
  return value;
};

/** Validate against the currently installed schema before issuing a read. A
 * saved field that disappeared remains visible and fails until the owner edits it. */
export const parseRecordsViewDraft = (draft: RecordsViewDraft, entity: RecordsEntitySnapshot): RecordsViewSettings => {
  const filters: Record<string, unknown> = {};
  for (const row of draft.filters) {
    const field = entity.fields.find(field => field.key === row.field);
    if (!field || !recordsFilterOperators(field).includes(row.op)) throw new Error(`The filter for ${row.field || 'this field'} cannot be used. Pick a different field or test.`);
    if (Object.hasOwn(filters, row.field)) throw new Error(`Use one filter per field (${row.field}).`);
    let value: unknown;
    if (row.op === 'is_null' || row.op === 'is_not_null') value = row.op === 'is_null';
    else if (row.op === 'in') {
      let items: unknown;
      try { items = JSON.parse(row.value); } catch { throw new Error(`Type a list, like ["open", "closed"], for ${row.field}.`); }
      if (!Array.isArray(items)) throw new Error(`Type a list of values for ${row.field}.`);
      value = items.map(item => filterValue(field, item));
    } else value = filterValue(field, row.value);
    Object.defineProperty(filters, row.field, { value: { op: row.op === 'is_not_null' ? 'is_null' : row.op, value }, enumerable: true });
  }
  const sortField = draft.sort.startsWith('-') ? draft.sort.slice(1) : draft.sort;
  if (!recordsSortFields(entity).some(field => field.key === sortField)) throw new Error(`The sort field ${sortField} cannot be used. Pick another order.`);
  if (draft.groupBy && !recordsGroupFields(entity).some(field => field.key === draft.groupBy)) {
    throw new Error(`The grouping field ${draft.groupBy} cannot be used. Choose another field or ungroup the view.`);
  }
  const view = parseRecordsViewSettings({
    filters, sort: draft.sort, ...(draft.groupBy ? { group_by: draft.groupBy } : {}),
  });
  if (view === null) throw new Error('Check what you typed before using this view.');
  return view;
};

const operatorLabels: Record<string, string> = {
  eq: 'Equals', ne: 'Does not equal', in: 'Any of', prefix: 'Starts with',
  lt: 'Less than', lte: 'At most', gt: 'Greater than', gte: 'At least',
  is_null: 'Is not set', is_not_null: 'Is set',
};
const option = (value: string, label: string, selected: string): string =>
  `<option value="${e(value)}"${selected === value ? ' selected' : ''}>${e(label)}</option>`;

/** Describe the query that was applied, independently of unfinished edits. */
export const renderRecordsAppliedView = (view: RecordsViewSettings, entity: RecordsEntitySnapshot): string => {
  const filters = Object.entries(view.filters ?? {}).map(([key, filter]) => {
    const field = entity.fields.find(field => field.key === key);
    const label = field ? recordsFieldLabel(field) : `${recordFieldLabel(key)} (unavailable)`;
    const op = filter.op === 'is_null' && !filter.value ? 'is_not_null' : filter.op;
    const value = filter.op === 'is_null' ? '' : ` ${JSON.stringify(filter.value)}`;
    return `<li><strong>${e(label)}</strong> ${e(operatorLabels[op]!.toLowerCase())}${e(value)}</li>`;
  });
  const sort = view.sort ?? 'id';
  const sortKey = sort.startsWith('-') ? sort.slice(1) : sort;
  const sortLabel = recordsSortFields(entity).find(field => field.key === sortKey)?.label
    ?? `${recordFieldLabel(sortKey)} (unavailable)`;
  const defaults = filters.length === 0 && sort === 'id' && !view.group_by;
  return `<section class="records-applied-view${defaults ? ' records-applied-view--default' : ''}" data-records-applied-view aria-label="Applied filters and sorting">
    ${filters.length === 0 ? '<p><strong>Applied filters:</strong> none</p>' : filters.length > 1 ? '<p>Match all filters</p>' : ''}
    ${filters.length ? `<ul class="records-applied-filters">${filters.join('')}</ul>` : ''}
    <p>Sort: ${e(sortLabel)} — ${sort.startsWith('-') ? 'descending' : 'ascending'}</p>
  </section>`;
};

export const renderRecordsViewForm = (state: RecordsBrowseState, entity: RecordsEntitySnapshot, loading: boolean): string => {
  const fields = entity.fields.filter(field => field.kind !== 'id');
  const disabled = loading ? ' disabled' : '';
  const sorts = recordsSortFields(entity).flatMap(field => [
    { key: field.key, label: `${field.label} — ascending` },
    { key: `-${field.key}`, label: `${field.label} — descending` },
  ]);
  const groupFields = recordsGroupFields(entity);
  const groupedBy = state.viewDraft.groupBy;
  return `<form class="records-view-controls" data-records-view-form aria-label="Records view options">
    <p class="records-help">Match all filters. Apply to refresh results.</p>
    ${state.viewDraft.filters.map((row, index) => {
      const field = fields.find(field => field.key === row.field);
      const operators = field ? recordsFilterOperators(field) : [];
      const rowAttr = `data-records-filter-index="${index}"`;
      const valueAttrs = `data-action="records-filter-value" ${rowAttr} aria-label="Filter ${index + 1} value"${disabled}`;
      return `<div class="records-filter-row">
        <label>Field<select data-action="records-filter-field" ${rowAttr} aria-label="Filter ${index + 1} field"${disabled}>
          ${field ? '' : option(row.field, `${row.field} (unavailable)`, row.field)}
          ${fields.map(field => option(field.key, recordsFieldLabel(field), row.field)).join('')}</select></label>
        <label>Condition<select data-action="records-filter-op" ${rowAttr} aria-label="Filter ${index + 1} condition"${disabled}>
          ${operators.includes(row.op) ? '' : option(row.op, `${row.op} (unavailable)`, row.op)}
          ${operators.map(op => option(op, operatorLabels[op]!, row.op)).join('')}</select></label>
        ${row.op === 'is_null' || row.op === 'is_not_null' ? '' : `<label>Value${field?.kind === 'boolean' && row.op !== 'in'
          ? `<select ${valueAttrs}>${option('', 'Choose a value', row.value)}${option('true', 'True', row.value)}${option('false', 'False', row.value)}</select>`
          : `<input ${valueAttrs} type="${row.op !== 'in' && field?.kind === 'date' ? 'date' : 'text'}" value="${e(row.value)}" maxlength="20000" ${row.op === 'in' ? 'placeholder=\'["open", "closed"]\'' : field?.kind === 'datetime' ? 'placeholder="2026-09-11T09:00:00-07:00"' : ''}>`}</label>`}
        <button type="button" data-action="records-remove-filter" ${rowAttr} aria-label="Remove filter ${index + 1}"${disabled}>Remove</button>
      </div>`;
    }).join('')}
    <div class="records-view-actions">
      <div class="records-view-tools">
      <button type="button" data-action="records-add-filter"${loading || state.viewDraft.filters.length >= Math.min(fields.length, RECORDS_MAX_PREDICATES) ? ' disabled' : ''}>Add filter</button>
      <label>Sort records<select data-action="records-view-sort" aria-label="Sort records"${disabled}>
        ${sorts.some(sort => sort.key === state.viewDraft.sort) ? '' : option(state.viewDraft.sort, `${state.viewDraft.sort} (unavailable)`, state.viewDraft.sort)}
        ${sorts.map(sort => option(sort.key, sort.label, state.viewDraft.sort)).join('')}</select></label>
      ${groupFields.length || groupedBy ? `<label>Group by<select data-action="records-view-group"${disabled}>
        ${option('', 'No grouping', groupedBy)}
        ${groupedBy && !groupFields.some(field => field.key === groupedBy) ? option(groupedBy, `${groupedBy} (unavailable)`, groupedBy) : ''}
        ${groupFields.map(field => option(field.key, recordsFieldLabel(field), groupedBy)).join('')}</select></label>` : ''}
      </div>
      <div class="records-view-apply-actions">
      <button type="submit" data-action="records-apply-view"${loading ? ' aria-disabled="true"' : ''}>Apply view</button>
      <button type="button" data-action="records-reset-view"${loading ? ' aria-disabled="true"' : ''}>Reset view</button>
      </div>
    </div>
    <p class="records-help" data-records-draft-status role="status"${recordsViewHasDraft(state) ? '' : ' hidden'}>Unapplied changes. Apply them before saving this view.</p>
  </form>`;
};

export const renderRecordsViewControls = (state: RecordsBrowseState, entity: RecordsEntitySnapshot, loading: boolean): string =>
  renderRecordsViewForm(state, entity, loading) + renderRecordsAppliedView(state.view, entity);
