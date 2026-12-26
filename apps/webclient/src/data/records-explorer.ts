import type {
  RecordsChangeFeed,
  RecordsEntitySnapshot,
  RecordsEventPointer,
  RecordsFriendlyRecord,
  RecordsGlobalQuotaSnapshot,
  RecordsGroupKey,
  RecordsKindSummary,
  RecordsNamespaceView,
  RecordsOutboxOverview,
  RecordsOwnerRecordDiagnostics,
  RecordsRetentionPolicy,
  RecordsTriggeredRun,
  RecordsWatcherAttempt,
  RunLedgerEntry,
  SavedDataViewReview,
} from '@recued/contracts';
// One byte formatter for the whole product — B / KB / MB / GB / TB. These
// numbers are quota ceilings (`1_000_000`) and payload totals, and both read as
// digit soup at `.toLocaleString()` width.
import { formatPressureBytes, isDateOnlyDue, isRecordsQuotaUnlimited, isRecordsViewGroupField, recordFieldLabel } from '@recued/contracts';
import { e, renderReferenceLink, clientTimeHtml, counted } from '@recued/ui-shared';
import {
  recordsFieldLabel,
  recordsViewHasDraft,
  renderRecordsAppliedView,
  renderRecordsViewForm,
  type RecordsBrowseState,
} from './records-view-controls.js';
import { RECORDS_RELATED_OPEN_ACTION } from './records-related-dialog.js';
import { RECORDS_DUPLICATES_OPEN_ACTION } from './records-duplicates.js';
import { renderRecordsRecipeBatchCheckbox, type RecordsRecipeBatchView } from './records-recipe-batch.js';
// D-410 slice 2 — which runs nobody watched made or changed this record.
import { ledgerEntryOnRecord, ledgerRunHref } from './run-ledger-words.js';
import { serializeLogsRunAddress } from '../shell/route.js';

export const RECORDS_SELECT_NAMESPACE_ACTION = 'records-select-namespace';
export const RECORDS_SELECT_KIND_ACTION = 'records-select-kind';
export const RECORDS_OPEN_RECORD_ACTION = 'records-open-record';
export const RECORDS_OPEN_GROUP_ACTION = 'records-open-group';
export const RECORDS_CLOSE_GROUP_ACTION = 'records-close-group';
export const RECORDS_GROUP_KEY_ATTR = 'data-records-group-key';
export const RECORDS_CLOSE_RECORD_ACTION = 'records-close-record';
export const RECORDS_DELETE_RECORD_ACTION = 'records-delete-record';
export const RECORDS_CONFIRM_DELETE_ACTION = 'records-confirm-delete';
export const RECORDS_CANCEL_DELETE_ACTION = 'records-cancel-delete';
export const RECORDS_MOVE_TO_TRASH_ACTION = 'records-move-to-trash';
export const RECORDS_TRASH_OPEN_ACTION = 'records-trash-open';
export const RECORDS_EXPORT_PACK_ACTION = 'records-export-pack';
export const RECORDS_EXPORT_KIND_ACTION = 'records-export-kind';
export const RECORDS_EXPORT_PACK_CSV_ACTION = 'records-export-pack-csv';
export const RECORDS_EXPORT_KIND_CSV_ACTION = 'records-export-kind-csv';
export const RECORDS_OPEN_REFERENCE_ACTION = 'records-open-reference';
export const RECORDS_TOGGLE_OUTBOX_ACTION = 'records-toggle-outbox';
export const RECORDS_REFRESH_OUTBOX_ACTION = 'records-refresh-outbox';
export const RECORDS_RETIRE_EVENT_ACTION = 'records-retire-event';
export const RECORDS_CONFIRM_RETIRE_EVENT_ACTION = 'records-confirm-retire-event';
export const RECORDS_CANCEL_RETIRE_EVENT_ACTION = 'records-cancel-retire-event';
export const RECORDS_TOGGLE_CHANGES_ACTION = 'records-toggle-changes';
export const RECORDS_REFRESH_CHANGES_ACTION = 'records-refresh-changes';
export const RECORDS_MARK_REVIEWED_ACTION = 'records-mark-reviewed';
export const RECORDS_SELECT_CHANGE_ACTION = 'records-select-change';
export const RECORDS_REVIEW_CHANGE_ACTION = 'records-review-change';
export const RECORDS_HISTORY_OPEN_ACTION = 'records-history-open';
export const RECORDS_PURGE_ACTION = 'records-purge';
export const RECORDS_CONFIRM_PURGE_ACTION = 'records-confirm-purge';
export const RECORDS_CANCEL_PURGE_ACTION = 'records-cancel-purge';
export const RECORDS_NAMESPACE_ATTR = 'data-records-namespace';
export const RECORDS_PACK_PICKER_ACTION = 'records-pick-pack';
export const RECORDS_MANAGEMENT_ATTR = 'data-records-management';
export const RECORDS_FILTERS_ATTR = 'data-records-filters';
export const RECORDS_COMPACT_LIST_MEDIA = '(max-width: 760px)';
export const RECORDS_WIDE_DESKTOP_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
export const RECORDS_KIND_ATTR = 'data-records-kind';
export const RECORDS_KIND_PANEL_ATTR = 'data-records-kind-panel';
export const RECORDS_ID_ATTR = 'data-records-id';
export const RECORDS_EVENT_ID_ATTR = 'data-records-event-id';
export const RECORDS_PURGE_CONFIRMATION_ATTR = 'data-records-purge-confirmation';

export type RecordsExportAction =
  | typeof RECORDS_EXPORT_PACK_ACTION
  | typeof RECORDS_EXPORT_PACK_CSV_ACTION
  | typeof RECORDS_EXPORT_KIND_ACTION
  | typeof RECORDS_EXPORT_KIND_CSV_ACTION;

import { CUSTOMER_WATCH_ACTION } from './customer-decision-watch.js';
import { DOCUMENT_EXPIRING_ACTION, DOCUMENT_UPLOAD_ACTION } from './document-upload-request.js';
import { DOCUMENT_CHECKLIST_ACTION } from './document-checklist.js';
import { DOCUMENT_MONTHLY_BOARD_ACTION, DOCUMENT_MONTHLY_SETUP_ACTION } from './document-monthly.js';

export interface RecordsExplorerState extends RecordsBrowseState {
  canWatchCustomer?: boolean;
  canRequestDocumentUpload?: boolean;
  canBrowseDocumentExpiry?: boolean;
  canShareDocumentChecklist?: boolean;
  canBrowseMonthlyDocuments?: boolean;
  canSetUpMonthlyDocuments?: boolean;
  detailIncarnation?: string;
  canReadHistory?: boolean;
  canReadRelated?: boolean;
  namespaces: readonly RecordsNamespaceView[];
  globalQuota: RecordsGlobalQuotaSnapshot | null;
  selectedNamespace: RecordsNamespaceView | null;
  kinds: readonly RecordsKindSummary[];
  selectedKind: string | null;
  records: readonly RecordsFriendlyRecord[];
  detail: RecordsFriendlyRecord | null;
  diagnostics: RecordsOwnerRecordDiagnostics | null;
  /** D-410 slice 2 — which runs nobody watched made or changed the record shown, newest first (spec §8, §17). Set with
   *  `detail`, so it never outlives the record it belongs to. */
  madeOrChanged?: readonly RunLedgerEntry[];
  outbox: RecordsOutboxOverview | null;
  outboxOpen: boolean;
  outboxRefreshing: boolean;
  /** Pending changes in a saved view, or the pack's history when browsing unbound. */
  changes: RecordsChangeFeed | null;
  selectedReviewEventIds: readonly string[];
  changesOpen: boolean;
  changesRefreshing: boolean;
  /** The bound saved view's mark. `null` when no Records view is bound, which
   *  is also when {@link canMarkReviewed} is false — the mark has nowhere to live. */
  reviewMark: SavedDataViewReview | null;
  canMarkReviewed: boolean;
  canReviewChanges?: boolean;
  markingReviewed: boolean;
  retention: Readonly<Record<string, RecordsRetentionPolicy>>;
  loading: boolean;
  loadingNamespaceKey: string | null;
  loadingKind: string | null;
  error?: string;
  deletePending: boolean;
  deleting: boolean;
  deletingToTrash?: boolean;
  exporting: boolean;
  exportingAction: RecordsExportAction | null;
  /** The shared importer is uploading, running or refreshing this workspace. */
  importBusy?: boolean;
  retiringEventId: string | null;
  retiringEventBusy: boolean;
  purgePending: boolean;
  purgeConfirmation: string;
  purging: boolean;
  canDelete: boolean;
  canTrash?: boolean;
  canExport: boolean;
  canRetireEvents: boolean;
  canPurge: boolean;
}

const namespaceKey = (ns: RecordsNamespaceView): string =>
  `${ns.owner.publisher}/${ns.owner.pack_slug}`;

/** The pack as the owner knows it: its manifest name ("Decision Log") when the server sent one,
 *  else its slug made readable ("Decision log"). ⛔ A label only — `namespaceKey` stays the
 *  identity (the record header, the purge confirmation, every data attribute). */
const packLabel = (ns: RecordsNamespaceView): string => {
  const name = typeof ns.display_name === 'string' ? ns.display_name.trim() : '';
  return name !== '' ? name : recordFieldLabel(ns.owner.pack_slug);
};

const RECORDS_KIND_PANEL_ID = 'recued-records-kind-panel';
const recordsKindTabId = (kind: string): string =>
  `recued-records-kind-tab-${encodeURIComponent(kind)}`;

const recordsControlsLocked = (state: RecordsExplorerState): boolean =>
  state.importBusy === true
  || state.deleting
  || state.retiringEventBusy
  || state.purging
  || state.loadingNamespaceKey !== null
  || state.loadingKind !== null;

const getPath = (record: RecordsFriendlyRecord, path: string): unknown => {
  let current: unknown = record;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
};

const displayValue = (value: unknown, longText = false): string => {
  if (value === null || value === undefined) return '—';
  const rendered = typeof value === 'string'
    ? value
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  return longText && rendered.length > 100 ? `${rendered.slice(0, 100)}…` : rendered;
};

type RecordsField = RecordsEntitySnapshot['fields'][number];

/** A field's value as a person reads it. A moment arrives as a machine stamp (`2026-12-20T23:03:00.000Z`) and stood on the
 *  page like that; one kept as a whole day (midnight UTC) is that day everywhere. */
const valueHtml = (value: unknown, field: RecordsField, longText = false): string => {
  const at = field.kind === 'datetime' && typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? e(displayValue(value, longText))
    : isDateOnlyDue(at) ? `<time datetime="${e(value as string)}">${e(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(at))}</time>`
      : clientTimeHtml(at);
};

const stateLabel = (namespace: RecordsNamespaceView): string => {
  const state = namespace.state;
  if (state.state === 'ready') return `ready · v${state.version}`;
  if (state.state === 'migrating') return `migrating · v${state.from_version} → v${state.target_version}`;
  if (state.state === 'orphaned') return `has no owner · last v${state.last_version}`;
  return 'does not add up · needs fixing';
};

const quotaPercent = (used: number, limit: number): string =>
  limit === 0 ? (used === 0 ? '0' : '∞') : `${Math.round((used / limit) * 100)}%`;

const count = (n: number): string => n.toLocaleString();

/** "12 / 5,000,000 · 0%" against a limit; "12 · no limit" when none is set. ⛔ An unset limit
 *  arrives as `RECORDS_QUOTA_NO_LIMIT`, a number that printed as "9,007,199,254,740,991" rows
 *  and "8192.00 TB" (the global limits have no default). */
const quotaUsage = (used: number, limit: number, format: (n: number) => string): string =>
  isRecordsQuotaUnlimited(limit)
    ? `${format(used)} <small>no limit</small>`
    : `${format(used)} / ${format(limit)} <small>${quotaPercent(used, limit)}</small>`;

const renderPackPicker = (state: RecordsExplorerState, locked: boolean): string => {
  const selected = state.selectedNamespace === null ? '' : namespaceKey(state.selectedNamespace);
  return `<label class="records-pack-picker">Pack
    <select data-action="${RECORDS_PACK_PICKER_ACTION}"${locked ? ' aria-disabled="true"' : ''}
      ${state.loadingNamespaceKey === null ? '' : 'aria-busy="true"'}>
      ${selected === '' ? '<option value="" selected disabled>Choose a pack</option>' : ''}
      ${state.namespaces.map(namespace => {
        const key = namespaceKey(namespace);
        return `<option value="${e(key)}"${key === selected ? ' selected' : ''}>${e(packLabel(namespace))} · ${e(namespace.owner.publisher)} · ${e(stateLabel(namespace))}</option>`;
      }).join('')}
    </select>
  </label>`;
};

const renderQuota = (namespace: RecordsNamespaceView): string => {
  const quota = namespace.quota;
  return `<dl class="records-quota" aria-label="Records quota">
    <div><dt>Rows</dt><dd>${quotaUsage(quota.row_count, quota.row_limit, count)}</dd></div>
    <div><dt>Payload</dt><dd>${quotaUsage(quota.payload_bytes, quota.byte_limit, formatPressureBytes)}</dd></div>
    <div><dt>Event backlog</dt><dd>${quotaUsage(quota.outbox_count, quota.outbox_limit, count)}</dd></div>
  </dl>`;
};

const renderGlobalQuota = (quota: RecordsGlobalQuotaSnapshot | null): string => {
  if (quota === null) return '';
  return `<dl class="records-quota records-global-quota" aria-label="Global Records quota">
    <div><dt>All Records rows</dt><dd>${quotaUsage(quota.row_count, quota.row_limit, count)}</dd></div>
    <div><dt>All payload</dt><dd>${quotaUsage(quota.payload_bytes, quota.byte_limit, formatPressureBytes)}</dd></div>
    <div><dt>Migration reserve</dt><dd>${formatPressureBytes(quota.reserved_payload_bytes)}</dd></div>
    <div><dt>All event backlog</dt><dd>${quotaUsage(quota.outbox_count, quota.outbox_limit, count)}</dd></div>
  </dl>`;
};

const renderKindNav = (state: RecordsExplorerState, reading = false): string => {
  const tabStop = state.kinds.some((kind) => kind.kind === state.selectedKind)
    ? state.selectedKind
    : state.kinds[0]?.kind ?? null;
  return `<div class="records-kind-nav" role="tablist" aria-label="Record kinds">
    ${state.kinds.map((kind) => `<button type="button" role="tab"
      id="${e(recordsKindTabId(kind.kind))}"
      ${state.selectedKind === null ? '' : `aria-controls="${RECORDS_KIND_PANEL_ID}"`}
      data-action="${RECORDS_SELECT_KIND_ACTION}" ${RECORDS_KIND_ATTR}="${e(kind.kind)}"
      ${reading || recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}
      ${state.loadingKind === kind.kind ? 'aria-busy="true"' : ''}
      aria-selected="${kind.kind === state.selectedKind ? 'true' : 'false'}"
      tabindex="${kind.kind === tabStop ? '0' : '-1'}">
      ${e(recordFieldLabel(kind.kind))} <span>${kind.rows.toLocaleString()}</span>
    </button>`).join('')}
  </div>`;
};

const referenceTarget = (value: unknown): { entity: string; id: string } | null => {
  if (typeof value !== 'string') return null;
  const separator = value.indexOf('/');
  if (separator <= 0 || separator !== value.lastIndexOf('/')) return null;
  try {
    const id = decodeURIComponent(value.slice(separator + 1));
    return id.length === 0 ? null : { entity: value.slice(0, separator), id };
  } catch {
    return null;
  }
};

const renderReference = (value: unknown, locked = false): string => {
  const target = referenceTarget(value);
  if (target === null) return e(displayValue(value));
  return renderReferenceLink({
    label: displayValue(value),
    referenceId: typeof value === 'string' ? value : undefined,
    action: { attribute: 'data-action', value: RECORDS_OPEN_REFERENCE_ACTION },
    disabled: locked,
    className: 'records-ref-link',
    attributes: {
      [RECORDS_KIND_ATTR]: target.entity,
      [RECORDS_ID_ATTR]: target.id,
    },
  });
};

const renderCell = (
  record: RecordsFriendlyRecord,
  field: RecordsField,
): string => {
  const value = field.kind === 'id' ? record.id : getPath(record, field.key);
  const classified = field.privacy !== undefined;
  return `<td data-field="${e(field.key)}"${classified ? ' data-masked="true"' : ''}>
    <span>${classified ? '••••' : field.kind === 'ref' ? renderReference(value) : valueHtml(value, field, field.kind === 'text')}</span>
    ${classified ? `<small class="records-pii-tag">${e(field.privacy!)}</small>` : ''}
  </td>`;
};

const renderList = (state: RecordsExplorerState, batch: RecordsRecipeBatchView | undefined, compact = false): string => {
  const namespace = state.selectedNamespace;
  const kind = state.selectedKind;
  if (namespace === null || kind === null) return '<p class="records-empty">Choose a pack and record kind.</p>';
  const entity = namespace.schema.entities[kind];
  if (entity === undefined) return '<p role="alert">The installed schema no longer contains this kind.</p>';
  // Six columns: the first six, unless more fields are hidden here than that leaves room to tell two records apart by.
  const open = entity.fields.filter(field => field.privacy === undefined).slice(0, 6);
  const hidden = entity.fields.filter(field => field.privacy !== undefined).slice(0, 6 - open.length);
  const fields = entity.fields.filter(field => open.includes(field) || hidden.includes(field));
  if (state.records.length === 0) {
    const filtered = Object.keys(state.view.filters ?? {}).length > 0;
    const locked = recordsControlsLocked(state) || state.exporting || state.outboxRefreshing
      || state.changesRefreshing || state.markingReviewed;
    return `<div class="records-empty-state"><p class="records-empty">${state.loading ? 'Loading results…'
      : state.error ? 'No records are shown. Check the message above.'
      : state.selectedGroup ? 'No records match this group.'
      : filtered ? 'No records match the applied filters.' : 'No records in this kind.'}</p>
      ${filtered && !state.loading ? `<button type="button" data-action="records-clear-filters"${locked ? ' aria-disabled="true"' : ''}>Clear filters</button>` : ''}
    </div>`;
  }
  if (compact) return renderCompactList(state, entity, batch);
  return `${hiddenNamesNote(entity)}<div class="records-table-scroll" data-recued-scroll-rail><table class="records-table">
    <thead><tr>${batch?.selecting ? '<th scope="col">Select</th>' : ''}${fields.map((field) => `<th scope="col">${e(recordsFieldLabel(field))}${field.privacy ? `<small>${e(field.privacy)}</small>` : ''}</th>`).join('')}<th scope="col">Revision</th></tr></thead>
    <tbody>${state.records.map((record) => `<tr data-action="${RECORDS_OPEN_RECORD_ACTION}"
      ${RECORDS_ID_ATTR}="${e(record.id)}">${batch?.selecting ? `<td>${renderRecordsRecipeBatchCheckbox(record.id, batch)}</td>` : ''}
      ${fields.map((field) => renderCell(record, field)).join('')}
      <td>v${record._record.version} · r${record._record.revision}
        <button type="button" class="records-row-open" data-action="${RECORDS_OPEN_RECORD_ACTION}"
          ${RECORDS_ID_ATTR}="${e(record.id)}" aria-label="Open record ${e(record.id)}"
          ${recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}>Open</button></td></tr>`).join('')}</tbody>
  </table></div>`;
};

interface RecordsInspectorLayout {
  pendingId?: string;
}

const isWords = (field: RecordsField) => field.kind === 'string' || field.kind === 'text';
const recordTitleField = (entity: RecordsEntitySnapshot | undefined) => entity?.fields.slice(0, 6)
  .find(field => isWords(field) && field.privacy === undefined);

const recordTitle = (record: RecordsFriendlyRecord, field: ReturnType<typeof recordTitleField>): string => {
  const value = field ? getPath(record, field.key) : undefined;
  return typeof value === 'string' && value.trim() ? displayValue(value.trim(), true) : record.id;
};

/** An open record shows every field, so its heading is its own name, hidden in the list or not. */
const ownNameField = (entity: RecordsEntitySnapshot) => entity.fields.slice(0, 6)
  .find(field => isWords(field) && field.privacy !== 'external_id' && field.privacy !== 'account_id');

/** Said above a list that hides what its records are called: what is missing, and where it stands. */
const hiddenNamesNote = (entity: RecordsEntitySnapshot): string => ownNameField(entity)?.privacy !== undefined
  ? '<p class="records-help">Names and other personal details are hidden in this list. Open a record to see them.</p>' : '';

/** What a list says of one record: its title, and the open fields that tell it from the next one. ⛔ A kind whose names are
 *  hidden was a column of equal words ("open", "open", "open") over ids the table beside it hides: there the word carries
 *  its label ("Status open"), and an id the schema hides is not printed. */
const recordRow = (record: RecordsFriendlyRecord, entity: RecordsEntitySnapshot) => {
  const shown = (field: RecordsField) => {
    const value = getPath(record, field.key);
    return typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value.trim() !== '');
  };
  const said = (field: RecordsField) => `<b>${e(recordsFieldLabel(field))}</b> ${valueHtml(getPath(record, field.key), field, true)}`;
  const open = entity.fields.filter(field => field.privacy === undefined && field.kind !== 'id' && field.kind !== 'ref' && shown(field));
  const idHidden = entity.fields.some(field => field.kind === 'id' && field.privacy !== undefined);
  const titleField = recordTitleField(entity);
  const named = titleField !== undefined && shown(titleField)
    && !entity.fields.slice(0, entity.fields.indexOf(titleField)).some(field => isWords(field) && field.privacy !== undefined);
  // Without a word of its own the title is the record's id, unless the schema hides that and another field is open.
  const lead = titleField !== undefined && shown(titleField) ? titleField : idHidden ? open[0] : undefined;
  const title = lead === undefined ? e(record.id) : named ? e(recordTitle(record, lead)) : said(lead);
  const preview = open.filter(field => field !== lead).slice(0, named ? 2 : 3).map(said);
  const id = lead === undefined || idHidden ? '' : `<small>${e(record.id)}</small>`;
  const spoken = lead === undefined ? '' : (id ? [title] : [title, ...preview]).join(' · ').replace(/<[^>]*>/gu, '');
  return { title, id, preview, described: spoken ? ` aria-description="${spoken}"` : '' };
};

const renderCompactList = (
  state: RecordsExplorerState,
  entity: RecordsEntitySnapshot,
  batch?: RecordsRecipeBatchView,
): string => {
  const locked = recordsControlsLocked(state);
  return `${hiddenNamesNote(entity)}<ul class="records-compact-list" aria-label="Records results">
    ${state.records.map(record => {
      const { title, id, preview, described } = recordRow(record, entity);
      return `<li class="records-compact-row">${batch?.selecting ? renderRecordsRecipeBatchCheckbox(record.id, batch) : ''}
        <button type="button" class="records-row-open" data-action="${RECORDS_OPEN_RECORD_ACTION}" ${RECORDS_ID_ATTR}="${e(record.id)}"
          aria-label="Open record ${e(record.id)}"${described}${locked ? ' aria-disabled="true"' : ''}>
          <strong>${title}</strong>
          ${id}
          ${preview.length ? `<span class="records-row-preview">${preview.map(said => `<span>${said}</span>`).join('')}</span>` : ''}
          <span class="records-row-affordance" aria-hidden="true">Open ›</span>
        </button>
      </li>`;
    }).join('')}
  </ul>`;
};

const renderInspectorList = (state: RecordsExplorerState, inspector: RecordsInspectorLayout, batch?: RecordsRecipeBatchView): string => {
  const entity = state.selectedNamespace?.schema.entities[state.selectedKind ?? ''];
  if (entity === undefined) return '';
  const locked = recordsControlsLocked(state) || state.exporting || state.outboxRefreshing || state.changesRefreshing || state.markingReviewed;
  return `${hiddenNamesNote(entity)}<ul class="records-inspector-list" aria-label="Records results">
    ${state.records.map(record => {
      const { title, id, preview, described } = recordRow(record, entity);
      return `<li>${batch?.selecting ? renderRecordsRecipeBatchCheckbox(record.id, batch) : ''}
        <button type="button" data-action="${RECORDS_OPEN_RECORD_ACTION}" ${RECORDS_ID_ATTR}="${e(record.id)}"
        aria-label="Open record ${e(record.id)}"${described}${record.id === state.detail?.id ? ' aria-current="true"' : ''}${record.id === inspector.pendingId ? ' aria-busy="true"' : ''}${locked ? ' aria-disabled="true"' : ''}>
        <strong>${title}</strong>${id || preview.slice(0, 2).map(said => `<small>${said}</small>`).join('')}
      </button></li>`;
    }).join('')}
  </ul>`;
};

const renderDetail = (state: RecordsExplorerState, inspector?: RecordsInspectorLayout): string => {
  const record = state.detail;
  const namespace = state.selectedNamespace;
  const kind = state.selectedKind;
  if (namespace === null || kind === null) return '';
  const entity = namespace.schema.entities[kind];
  if (entity === undefined) return '';
  const closeLocked = recordsControlsLocked(state) || (inspector !== undefined
    && (state.exporting || state.outboxRefreshing || state.changesRefreshing || state.markingReviewed));
  const locked = closeLocked || inspector?.pendingId !== undefined;
  const canTrash = state.canTrash && !!state.detailIncarnation && namespace.state.state === 'ready';
  const error = state.error ? `<p role="alert">${e(state.error)}</p>` : '';
  const title = record && inspector ? recordTitle(record, ownNameField(entity)) : record?.id ?? 'Record details';
  const heading = `<h3 id="records-detail-title" tabindex="-1">${e(title)}</h3>`;
  const identity = `${namespaceKey(namespace)} / ${kind}${inspector && record && title !== record.id ? ` / ${record.id}` : ''}`;
  const scope = `<small>${e(identity)}</small>`;
  const header = `<section class="records-detail${inspector ? ' records-detail--inspector' : ''}" aria-labelledby="records-detail-title">
    <header><div>${inspector ? heading + scope : scope + heading}</div>
      <button type="button" data-action="${RECORDS_CLOSE_RECORD_ACTION}" ${closeLocked ? 'aria-disabled="true"' : ''}>${inspector ? 'Close inspector' : 'Back'}</button></header>
    ${inspector?.pendingId ? `<p class="records-inspector-status" role="status">Loading ${e(inspector.pendingId)}…</p>` : ''}
    ${inspector ? error : ''}`;
  if (record === null) return `${header}</section>`;
  const actions = [
    state.canReadHistory && state.detailIncarnation ? `<button type="button" data-action="${RECORDS_HISTORY_OPEN_ACTION}"${locked || state.loading ? ' disabled' : ''}>Change history</button>` : '',
    state.canReadRelated && state.detailIncarnation ? `<button type="button" data-action="${RECORDS_RELATED_OPEN_ACTION}"${locked || state.loading ? ' disabled' : ''}>Related records</button>` : '',
    state.canRequestDocumentUpload ? `<button type="button" data-action="${DOCUMENT_UPLOAD_ACTION}"${locked ? ' disabled' : ''}>${record.status === 'received' ? 'View received file…' : 'Checklist upload…'}</button>` : '',
    state.canShareDocumentChecklist ? `<button type="button" data-action="${DOCUMENT_CHECKLIST_ACTION}"${locked ? ' disabled' : ''}>Share checklist…</button>` : '',
    state.canSetUpMonthlyDocuments ? `<button type="button" data-action="${DOCUMENT_MONTHLY_SETUP_ACTION}"${locked ? ' disabled' : ''}>Repeat monthly…</button>` : '',
  ].filter(Boolean);
  const customerWatch = state.canWatchCustomer ? `<button type="button" data-action="${CUSTOMER_WATCH_ACTION}"${locked ? ' disabled' : ''}>Watch customer reengagement</button>` : '';
  if (inspector && customerWatch) actions.push(customerWatch);
  const recordActions = inspector
    ? actions.length ? `<div class="records-inspector-actions">${actions.join('')}</div>` : ''
    : actions.map(action => `<div>${action}</div>`).join('');
  const storage = `<div class="records-detail-meta">Pack version ${record._record.version} · revision ${record._record.revision} · created ${clientTimeHtml(record._record.created_at)} · updated ${clientTimeHtml(record._record.updated_at)}</div>`;
  return `${header}
    ${recordActions}
    <dl>${entity.fields.map((field) => {
      const value = field.kind === 'id' ? record.id : getPath(record, field.key);
      return `<div><dt>${e(recordsFieldLabel(field))} ${field.privacy ? `<small class="records-pii-tag">${e(field.privacy)}</small>` : ''}</dt>
        <dd>${field.kind === 'ref' ? renderReference(value, locked) : valueHtml(value, field)}</dd>${inspector ? '' : `<small>${e(field.kind)} · ${e(field.slot)}${field.required ? ' · required' : ''}</small>`}</div>`;
    }).join('')}</dl>
    ${!inspector && customerWatch ? `<div>${customerWatch}</div>` : ''}
    ${inspector ? '' : storage}
    ${state.madeOrChanged !== undefined && state.madeOrChanged.length > 0
      ? `<section class="records-made-or-changed" data-records-made-or-changed><h4>Made or changed by runs nobody watched</h4><ul>${
        state.madeOrChanged.map((entry) => `<li>${e(ledgerEntryOnRecord(entry))} <a href="${e(ledgerRunHref(entry))}">Open the run</a></li>`).join('')
      }</ul></section>` : ''}
    ${state.diagnostics?.incoming.length ? `<section class="records-relationship-impact"><h4>Records that reference this row</h4><ul>${state.diagnostics.incoming.map((impact) =>
      `<li>${renderReference(`${impact.source_entity}/${encodeURIComponent(impact.source_id)}`, locked)}
        through <code>${e(impact.source_field)}</code></li>`).join('')}</ul></section>` : ''}
    <details><summary>Advanced raw-slot diagnostics</summary>${inspector ? storage : ''}<pre>${e(JSON.stringify({
      schema: entity,
      friendly_record: record,
      raw_slots: state.diagnostics?.raw_slots ?? null,
      relationships: state.diagnostics === null ? null : {
        outgoing: state.diagnostics.outgoing,
        incoming: state.diagnostics.incoming,
      },
    }, null, 2))}</pre></details>
    ${inspector ? '' : error}
    ${!state.canDelete ? '' : state.deletePending ? `<div class="records-delete-confirm" role="alert"><p>${canTrash
        ? 'Recently deleted keeps a recoverable copy for 30 days.' : 'Delete this record permanently?'} ${state.diagnostics?.incoming.length
        ? `${state.diagnostics.incoming.length} incoming relationship${state.diagnostics.incoming.length === 1 ? '' : 's'} will be checked, and may stop you deleting this.`
        : 'Nothing else points at this record.'}</p>
      <div class="records-detail-delete-actions">
        ${canTrash ? `<button type="button" data-action="${RECORDS_MOVE_TO_TRASH_ACTION}"
          ${locked ? 'aria-disabled="true"' : ''} ${state.deleting && state.deletingToTrash ? 'aria-busy="true"' : ''}>${state.deleting && state.deletingToTrash
            ? 'Moving…' : 'Move to Recently deleted'}</button>` : ''}
        <button type="button" data-action="${RECORDS_CONFIRM_DELETE_ACTION}" ${locked ? 'aria-disabled="true"' : ''}
          ${state.deleting && !state.deletingToTrash ? 'aria-busy="true"' : ''}>${state.deleting && !state.deletingToTrash
            ? 'Deleting…' : canTrash ? 'Delete permanently' : 'Delete record'}</button>
        <button type="button" data-action="${RECORDS_CANCEL_DELETE_ACTION}" ${locked ? 'aria-disabled="true"' : ''}>Cancel</button>
      </div></div>`
      : `<button type="button" data-action="${RECORDS_DELETE_RECORD_ACTION}" ${locked ? 'aria-disabled="true"' : ''}>Delete record…</button>`}
  </section>`;
};

const renderAge = (milliseconds: number | undefined): string => {
  if (milliseconds === undefined) return 'none';
  const seconds = Math.floor(milliseconds / 1_000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

export const changeVerb = (type: RecordsEventPointer['type']): string =>
  type === 'record.created' ? 'Created' : type === 'record.deleted' ? 'Deleted' : 'Changed';

const watcherOutcomes: Record<RecordsWatcherAttempt['outcome'], string> = {
  succeeded: 'Succeeded',
  skipped: 'Skipped',
  failed: 'Failed',
  awaiting_approval: 'Paused for approval',
  awaiting_peer: 'Paused for a peer',
};

export const renderTriggeredRun = ({ recipe_id, status, last_attempt }: RecordsTriggeredRun): string => {
  const delivery = status === 'pending' ? (last_attempt ? 'Retry pending' : 'Pending')
    : status === 'dead_letter' ? 'Delivery stopped' : (last_attempt ? '' : 'Delivered');
  const outcome = last_attempt ? watcherOutcomes[last_attempt.outcome] : '';
  const runId = last_attempt?.run_id;
  const link = runId ? ` <a href="${e(serializeLogsRunAddress({ runId }))}">Open run</a>` : '';
  return `<code>${e(recipe_id)}</code> · ${e([outcome, delivery].filter(Boolean).join(' · '))}${link}`;
};

/** P2/F2 — what changed since the owner last said they had looked.
 *
 *  ⛔ THE COUNT DISCLOSES WHEN IT IS CLIPPED. The feed is one bounded page, so
 *  `changes.length` is a page size, not a total. Rendering it bare would report
 *  "100 changes" over a backlog of five thousand — the reviewer would believe
 *  they had seen everything. `has_more` turns it into "100+". */
const renderChanges = (state: RecordsExplorerState): string => {
  const feed = state.changes;
  if (feed === null) return '';
  const count = feed.changes.length;
  const locked = recordsControlsLocked(state);
  const busy = state.changesRefreshing || state.markingReviewed;
  const canSelect = state.canMarkReviewed && feed.review_view !== undefined;
  const selected = new Set(state.selectedReviewEventIds);
  const reviewLabel = canSelect
    ? (selected.size > 0 ? 'Mark selected reviewed' : 'Mark page reviewed')
    : 'Mark reviewed';
  const plural = count === 1 ? '' : 's';
  const countLabel = `${count.toLocaleString()}${feed.has_more ? '+' : ''}`;
  // ⚠ SAY WHICH END. The feed walks FORWARD from the mark, so an unmarked view
  // is showing the OLDEST page of the pack's history, not its most recent
  // changes — and "What changed" reads as "lately" unless it says otherwise.
  const headline = count === 0
    ? (feed.has_more ? 'More changes available'
      : canSelect ? 'No pending changes'
      : state.reviewMark === null ? 'No changes recorded' : 'Nothing new since you last reviewed')
    : canSelect ? `${countLabel} pending change${plural}`
      : `${countLabel} change${plural}` + (state.reviewMark === null ? ', oldest first' : ' since you last reviewed');
  // ⛔ `changesOpen` ALONE. The outbox forces itself open on dead letters —
  // an exceptional state. Having changes is the ORDINARY state here, so the
  // same trick made the panel impossible to collapse: every re-render put the
  // `open` attribute back the moment the owner clicked it shut.
  return `<details class="records-changes" ${state.changesOpen ? 'open' : ''}>
    <summary data-action="${RECORDS_TOGGLE_CHANGES_ACTION}" ${locked ? 'aria-disabled="true"' : ''}>What changed · ${e(headline)}</summary>
    <div class="records-changes-summary">
      ${canSelect && state.reviewMark === null ? ''
        : state.reviewMark === null
        ? `<span>${state.canMarkReviewed
            ? 'Not reviewed yet.'
            : 'Open this pack through a saved view to keep a review mark.'}</span>`
        : `<span>${canSelect ? 'Last page reviewed' : 'Last reviewed'} ${e(renderAge(Date.now() - state.reviewMark.reviewed_at))} ago</span>`}
      <div class="records-change-actions">
        <button type="button" data-action="${RECORDS_REFRESH_CHANGES_ACTION}" ${locked || busy ? 'aria-disabled="true"' : ''} ${state.changesRefreshing ? 'aria-busy="true"' : ''}>${state.changesRefreshing ? 'Refreshing…' : 'Check again'}</button>
        ${state.canMarkReviewed
          ? `<button type="button" data-action="${RECORDS_MARK_REVIEWED_ACTION}" ${locked || busy || feed.next === undefined ? 'aria-disabled="true"' : ''} ${state.markingReviewed ? 'aria-busy="true"' : ''}>${state.markingReviewed ? 'Marking…' : reviewLabel}</button>`
          : ''}
      </div>
    </div>
    ${count === 0 ? '' : `<ol class="records-change-events" role="list">${feed.changes.map((change) => `<li>
      <div class="records-change-heading">${canSelect ? `<label class="records-change-select">
        <input type="checkbox" data-action="${RECORDS_SELECT_CHANGE_ACTION}" ${RECORDS_EVENT_ID_ATTR}="${e(change.event_id)}"
          aria-label="${e(`Select change to ${change.entity}/${change.id}, revision ${change.revision}`)}"
          ${selected.has(change.event_id) ? 'checked' : ''} ${locked || busy ? 'disabled' : ''}>
      </label>` : ''}<strong>${e(changeVerb(change.type))}</strong>
        <span><span aria-hidden="true">·</span> ${renderReference(`${change.entity}/${encodeURIComponent(change.id)}`, locked)}</span></div>
      ${change.changed_fields.length === 0 ? '' : `<small>${e(change.changed_fields.join(', '))}</small>`}
      <small>${e(renderAge(Date.now() - change.created_at))} ago</small>
      ${state.canReviewChanges && change.review_available === true ? `<button type="button"
        data-action="${RECORDS_REVIEW_CHANGE_ACTION}" ${RECORDS_EVENT_ID_ATTR}="${e(change.event_id)}"
        ${locked || busy ? 'aria-disabled="true"' : ''}>Review change</button>` : ''}
      ${change.triggered_runs?.length ? `<details class="records-triggered-runs"><summary>Triggered runs</summary>
        <ul>${change.triggered_runs.map(run => `<li>${renderTriggeredRun(run)}</li>`).join('')}</ul></details>` : ''}
    </li>`).join('')}</ol>`}
    ${feed.has_more && count > 0 ? `<p class="records-help">More changes than fit one page. ${canSelect ? 'Mark page reviewed' : 'Mark reviewed'} to work through them.</p>` : ''}
  </details>`;
};

const renderOutbox = (state: RecordsExplorerState): string => {
  const outbox = state.outbox;
  if (outbox === null) return '';
  const outboxOpen =
    state.outboxOpen
    || state.retiringEventId !== null
    || outbox.dead_letter > 0;
  return `<details class="records-outbox" ${outboxOpen ? 'open' : ''}>
    <summary data-action="${RECORDS_TOGGLE_OUTBOX_ACTION}" ${recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}>Watcher delivery · ${outbox.pending.toLocaleString()} pending · ${outbox.dead_letter.toLocaleString()} dead-lettered</summary>
    <div class="records-outbox-summary">
      <dl class="records-outbox-metrics">
        <div><dt>Oldest pending</dt><dd>${e(renderAge(outbox.oldest_pending_age_ms))}</dd></div>
        <div><dt>Total retries</dt><dd>${outbox.total_retries.toLocaleString()}</dd></div>
        <div><dt>Delivered evidence</dt><dd>${outbox.delivered.toLocaleString()}</dd></div>
      </dl>
      <button type="button" data-action="${RECORDS_REFRESH_OUTBOX_ACTION}" ${recordsControlsLocked(state) || state.outboxRefreshing ? 'aria-disabled="true"' : ''} ${state.outboxRefreshing ? 'aria-busy="true"' : ''}>${state.outboxRefreshing ? 'Refreshing…' : 'Check again'}</button>
    </div>
    <p class="records-help">The durable worker drains admitted deliveries automatically. A pending event can be explicitly retired to dead-letter evidence when recovery cannot proceed.</p>
    ${outbox.events.length === 0 ? '<p class="records-empty">No event evidence in this view.</p>' : `<ol class="records-outbox-events" role="list">${outbox.events.map((item) => {
      const pending = item.status === 'pending';
      const confirming = state.retiringEventId === item.event.event_id;
      const retiring = confirming && state.retiringEventBusy;
      return `<li data-status="${e(item.status)}"><div><div class="records-outbox-event-heading"><strong>${e(item.event.type)}</strong><span><span aria-hidden="true">·</span> ${renderReference(`${item.event.entity}/${encodeURIComponent(item.event.id)}`, recordsControlsLocked(state))}</span></div>
        <small>${e(item.status)} · ${counted(item.retry_count, 'retry', 'retries')} · ${clientTimeHtml(item.event.created_at)}</small>
        ${item.error ? `<p role="alert">${e(item.error)}</p>` : ''}</div>
        ${item.deliveries.length ? `<details><summary>${item.deliveries.length} delivery target${item.deliveries.length === 1 ? '' : 's'}</summary><ul>${item.deliveries.map((delivery) =>
          `<li>${renderTriggeredRun(delivery)} · ${counted(delivery.retry_count, 'retry', 'retries')}${delivery.error ? ` · ${e(delivery.error)}` : ''}</li>`).join('')}</ul></details>` : ''}
        ${pending && state.canRetireEvents ? confirming
          ? `<div class="records-delete-confirm" role="alert"><p>Retire this exact pending event? It will not run and will remain dead-letter audit evidence.</p>
              <div class="records-event-actions">
                <button type="button" data-action="${RECORDS_CONFIRM_RETIRE_EVENT_ACTION}" ${RECORDS_EVENT_ID_ATTR}="${e(item.event.event_id)}" ${retiring ? 'aria-disabled="true" aria-busy="true"' : recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}>${retiring ? 'Retiring…' : 'Retire event'}</button>
                <button type="button" data-action="${RECORDS_CANCEL_RETIRE_EVENT_ACTION}" ${recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}>Cancel</button>
              </div></div>`
          : `<button type="button" data-action="${RECORDS_RETIRE_EVENT_ACTION}" ${RECORDS_EVENT_ID_ATTR}="${e(item.event.event_id)}" ${recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}>Retire pending event…</button>` : ''}
      </li>`;
    }).join('')}</ol>`}
  </details>`;
};

const renderPurge = (state: RecordsExplorerState, namespace: RecordsNamespaceView): string => {
  if (!state.canPurge || namespace.state.state !== 'orphaned') return '';
  const fullRef = namespaceKey(namespace);
  if (!state.purgePending) {
    return `<div class="records-purge"><button type="button" class="records-danger" data-action="${RECORDS_PURGE_ACTION}">Purge retained Records…</button></div>`;
  }
  return `<div class="records-purge"><div class="records-delete-confirm records-purge-confirm" role="alert">
    <p>This permanently removes all retained rows, event evidence, policies, and migration receipts for <strong>${e(fullRef)}</strong>. Export first if recovery may be needed.</p>
    <label>Type the full pack reference to confirm
      <input ${RECORDS_PURGE_CONFIRMATION_ATTR} autocomplete="off" spellcheck="false" placeholder="${e(fullRef)}"
        value="${e(state.purgeConfirmation)}" ${recordsControlsLocked(state) ? 'readonly aria-disabled="true"' : ''}>
    </label>
    <div class="records-purge-actions">
      <button type="button" data-action="${RECORDS_CONFIRM_PURGE_ACTION}" ${state.purging ? 'aria-disabled="true" aria-busy="true"' : recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}>${state.purging ? 'Purging…' : 'Delete everything for good'}</button>
      <button type="button" data-action="${RECORDS_CANCEL_PURGE_ACTION}" ${recordsControlsLocked(state) ? 'aria-disabled="true"' : ''}>Cancel</button>
    </div>
  </div></div>`;
};

const renderExportButton = (
  state: RecordsExplorerState,
  action: RecordsExportAction,
  label: string,
): string => {
  const ownsExport = state.exportingAction === action;
  const unavailable = state.exporting || recordsControlsLocked(state);
  return `<button type="button" data-action="${action}"
    ${unavailable ? 'aria-disabled="true"' : ''}
    ${ownsExport ? 'aria-busy="true"' : ''}>${ownsExport ? 'Exporting…' : label}</button>`;
};

const groupKeyLabel = (key: RecordsGroupKey): string => {
  if (key === null) return 'No value';
  if (typeof key === 'boolean') return key ? 'Yes' : 'No';
  return key;
};

const renderRecordGroups = (state: RecordsBrowseState, entity: RecordsEntitySnapshot, locked: boolean): string => {
  const field = entity.fields.find(candidate => candidate.key === state.view.group_by && isRecordsViewGroupField(candidate));
  if (!field) return '';
  const label = e(recordsFieldLabel(field));
  const disabled = locked ? ' aria-disabled="true"' : '';
  if (state.selectedGroup) return `<div class="records-group-heading">
    <button type="button" data-action="${RECORDS_CLOSE_GROUP_ACTION}"${disabled}>Back to groups</button>
    <strong>${label} · ${e(groupKeyLabel(state.selectedGroup.key))}</strong>
  </div>`;
  const counts = state.groupCounts;
  if (!counts) return '';
  return `<section class="records-group-summary" aria-label="Record groups">
    <header class="records-group-heading"><h3>${label} groups</h3>
      <button type="button" data-action="records-first-page"${disabled}>Refresh results</button></header>
    ${counts.groups.length ? `<ul>${counts.groups.map(({ key, count }) => `<li>
      <button type="button" data-action="${RECORDS_OPEN_GROUP_ACTION}" ${RECORDS_GROUP_KEY_ATTR}="${e(JSON.stringify(key))}"${disabled}>
        <span>${e(groupKeyLabel(key))}</span> <span>${count.toLocaleString()} ${count === 1 ? 'record' : 'records'}</span>
      </button></li>`).join('')}</ul>` : '<p>No groups match this view.</p>'}
    ${counts.complete ? '' : `<p role="status">Showing ${counts.groups.length} groups. Narrow the filters to see the remaining groups.</p>`}
  </section>`;
};

export const renderRecordsExplorer = (
  state: RecordsExplorerState,
  importPanel = '',
  layout: { desktop?: boolean; compact?: boolean; pickerVisible?: boolean; filtersOpen?: boolean; managementOpen?: boolean; inspector?: RecordsInspectorLayout; recipeBatch?: RecordsRecipeBatchView;
    duplicateReview?: boolean } = {},
): string => {
  const namespace = state.selectedNamespace;
  const browsingLocked = state.loading || recordsControlsLocked(state) || state.exporting || state.outboxRefreshing;
  const pagingLocked = browsingLocked || recordsViewHasDraft(state);
  const policy = state.selectedKind === null ? undefined : state.retention[state.selectedKind];
  const globalQuota = renderGlobalQuota(state.globalQuota);
  const packExports = namespace && state.canExport
    ? `<div class="records-export-actions">${renderExportButton(state, RECORDS_EXPORT_PACK_ACTION, 'Export pack JSON')}
        ${renderExportButton(state, RECORDS_EXPORT_PACK_CSV_ACTION, 'Export pack CSV')}</div>`
    : '';
  const packSummary = namespace === null ? '' : `<section class="records-pack-summary">
    <div><h3>${e(packLabel(namespace))}</h3><p>by ${e(namespace.owner.publisher)} · ${e(stateLabel(namespace))}</p></div>
    ${renderQuota(namespace)}${renderPurge(state, namespace)}
  </section>`;
  const packActivity = namespace === null ? '' : importPanel + renderChanges(state) + renderOutbox(state);
  const kindTools = state.selectedKind === null ? '' : `<div class="records-kind-toolbar">
    <span>Retention: ${e(policy?.mode ?? 'keep')}${policy?.days ? ` · ${policy.days} days` : ''}${policy?.legal_hold ? ' · legal hold' : ''}</span>
    ${state.canTrash ? `<button type="button" data-action="${RECORDS_TRASH_OPEN_ACTION}"${browsingLocked ? ' aria-disabled="true"' : ''}>Recently deleted</button>` : ''}
    ${layout.duplicateReview ? `<button type="button" data-action="${RECORDS_DUPLICATES_OPEN_ACTION}"${browsingLocked ? ' aria-disabled="true"' : ''}>Review duplicates…</button>` : ''}
    ${state.canExport ? `<div class="records-export-actions">${renderExportButton(state, RECORDS_EXPORT_KIND_ACTION, 'Export kind JSON')}
      ${renderExportButton(state, RECORDS_EXPORT_KIND_CSV_ACTION, 'Export kind CSV')}</div>` : ''}
  </div>`;
  const inspector = layout.inspector;
  const kind = state.selectedKind;
  const entity = kind === null ? undefined : namespace?.schema.entities[kind];
  const browsing = state.detail === null || inspector !== undefined;
  const groupNavigation = entity ? renderRecordGroups(state, entity, pagingLocked) : '';
  const showGroupSummary = groupNavigation !== '' && state.selectedGroup === null;
  const pagination = `<nav class="records-pagination" aria-label="Records pages">
    <span role="status">Page ${state.page} · ${state.records.length} ${state.records.length === 1 ? 'record' : 'records'}</span>
    <div class="records-page-actions">
      <button type="button" data-action="records-prev-page" aria-label="Previous page"${pagingLocked || !state.prevCursor ? ' aria-disabled="true"' : ''}>Previous</button>
      <button type="button" data-action="records-next-page" aria-label="Next page"${pagingLocked || !state.nextCursor ? ' aria-disabled="true"' : ''}>Next</button>
      <button type="button" data-action="records-first-page" aria-label="Refresh results"${pagingLocked ? ' aria-disabled="true"' : ''}>Refresh</button>
    </div>
  </nav>`;
  const results = namespace === null ? ''
    : kind === null ? renderList(state, undefined)
    : `<div class="records-kind-panel" ${RECORDS_KIND_PANEL_ATTR}="" id="${RECORDS_KIND_PANEL_ID}"
        role="tabpanel" aria-labelledby="${e(recordsKindTabId(kind))}">
        ${browsing ? `
          ${groupNavigation}
          ${layout.recipeBatch?.html ?? ''}
          ${showGroupSummary ? '' : pagination}
          ${inspector ? `<div class="records-inspector-workspace">
            <div class="records-inspector-index">${renderInspectorList(state, inspector, layout.recipeBatch)}</div>
            ${renderDetail(state, inspector)}
          </div>` : showGroupSummary ? '' : renderList(state, layout.recipeBatch, layout.compact)}` : renderDetail(state)}
      </div>`;
  const management = namespace !== null || globalQuota ? `
    <details class="records-management" ${RECORDS_MANAGEMENT_ATTR}${layout.managementOpen ? ' open' : ''}>
      <summary data-action="records-toggle-management">Manage records</summary>
      <div class="records-management-body">
        ${packSummary}${globalQuota}
        ${packExports}${kindTools}${packActivity}
      </div>
    </details>` : '';
  const filters = browsing && entity ? `
    <details class="records-filters" ${RECORDS_FILTERS_ATTR}${layout.filtersOpen ? ' open' : ''}>
      <summary data-action="records-toggle-filters">Filters and sort<span class="records-draft-indicator"> · Unapplied changes</span></summary>
      ${renderRecordsViewForm(state, entity, browsingLocked)}
    </details>` : '';
  const scopeBar = state.namespaces.length || management ? `<div class="records-scope-bar">
    ${state.namespaces.length ? renderPackPicker(state, browsingLocked || state.changesRefreshing || state.markingReviewed) : ''}
    ${namespace && state.kinds.length ? renderKindNav(state, inspector?.pendingId !== undefined) : ''}
    ${filters}${management}
    ${namespace && browsing && !inspector && state.error && !browsingLocked
      ? `<button type="button" data-action="${RECORDS_SELECT_NAMESPACE_ACTION}" ${RECORDS_NAMESPACE_ATTR}="${e(namespaceKey(namespace))}">Reload pack</button>`
      : ''}
    ${browsing && entity ? renderRecordsAppliedView(state.view, entity) : ''}
  </div>` : '';
  return `<section class="records-explorer${layout.desktop ? ' records-explorer--desktop' : ''}" data-recued-records-explorer>
    <h2 class="records-heading${layout.pickerVisible ? ' records-heading--picker-visible' : ''}">Records</h2>
    ${state.error && state.detail === null && !inspector ? `<p class="records-status" role="alert">${e(state.error)}</p>` : ''}
    ${state.loading && !inspector?.pendingId ? '<p class="records-status" aria-live="polite">Loading Records…</p>' : ''}
    <section class="records-content" aria-label="Record contents">
        ${scopeBar}
        ${state.namespaces.length === 0 && !state.loading && (!state.error || state.globalQuota !== null) ? '<p class="records-empty">No pack-owned Records are installed or retained.</p>' : ''}
        ${state.canBrowseDocumentExpiry || state.canBrowseMonthlyDocuments ? `<div class="records-kind-toolbar">
          ${state.canBrowseMonthlyDocuments ? `<button type="button" data-action="${DOCUMENT_MONTHLY_BOARD_ACTION}"${browsingLocked ? ' disabled' : ''}>Monthly requests</button>` : ''}
          ${state.canBrowseDocumentExpiry ? `<button type="button" data-action="${DOCUMENT_EXPIRING_ACTION}"${browsingLocked ? ' disabled' : ''}>Expiring documents</button>` : ''}
        </div>` : ''}
        ${results}
    </section>
  </section>`;
};

export const RECORDS_EXPLORER_STYLES = `
  .records-recipe-batch{display:grid;gap:8px;margin-block:8px;padding:12px;border:1px solid var(--border,#d0d5dd);border-radius:var(--wc-radius,9px);min-width:0;overflow-wrap:anywhere}.records-recipe-batch h4,.records-recipe-batch p{margin:4px 0}.records-recipe-batch ul{padding-inline-start:1.25rem}.records-recipe-batch li+li{margin-top:4px}.records-batch-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.records-recipe-batch>button{justify-self:start}.records-inspector-list li:has(>input[type=checkbox]){display:flex;align-items:center;gap:8px}
  .records-batch-selection,
  .records-batch-review { display:grid; align-items:start; gap:12px; min-width:0; }
  .records-batch-selection,
  .records-batch-review-decision,
  .records-batch-review h4 { scroll-margin-block:var(--wc-space-md,16px); }
  .records-batch-review > h4 { margin:0; font-size:16px; line-height:1.35; }
  .records-recipe-batch .records-batch-review-list {
    margin:0; padding:0; list-style:none; min-width:0; border:1px solid var(--border);
    border-radius:var(--wc-radius,9px); background:var(--surface);
  }
  .records-batch-review-list > li {
    display:flex; flex-wrap:wrap; gap:3px 12px; margin:0; padding:6px 12px;
    min-width:0; border-bottom:1px solid var(--border);
  }
  .records-recipe-batch .records-batch-review-list li+li { margin-top:0; }
  .records-batch-review-list > li:last-child { border-bottom:0; }
  .records-batch-review-list strong { flex-basis:100%; min-width:0; font-weight:600; }
  .records-batch-review-list span { min-width:0; color:var(--fg-muted); font-size:13px; }
  .records-batch-review-actions {
    display:grid; gap:8px; min-width:0; padding:12px; border:1px solid var(--border);
    border-radius:var(--wc-radius,9px); background:var(--surface);
  }
  .records-batch-review-decision { display:grid; gap:8px; min-width:0; }
  .records-recipe-batch .records-batch-review-actions p { margin:0; }
  .records-batch-reviewed-count { font-weight:650; }
  .records-batch-review-actions label { display:grid; gap:4px; min-width:0; }
  .records-explorer .records-batch-review-actions select {
    box-sizing:border-box; width:100%; min-width:0; min-height:var(--wc-control-h,44px);
    padding:0 10px; border:1px solid var(--border-strong); border-radius:var(--wc-radius,9px);
    background:var(--surface); color:var(--fg);
  }
  .records-batch-setup { color:var(--fg-muted); font-size:13px; }
  .records-batch-feedback { color:var(--danger); }
  .records-explorer .records-batch-review-actions [data-action="records-recipe-batch-start"] {
    border-color:var(--accent); color:var(--on-accent); background:var(--accent); font-weight:600;
  }
  .records-explorer .records-batch-review-actions [data-action="records-recipe-batch-start"]:disabled { opacity:.6; }
  @media (min-height:520px) {
    @container records-content (min-width:44rem) {
      .records-explorer--desktop .records-batch-review {
        grid-template-columns:minmax(0,1.5fr) minmax(0,1fr); gap:12px 16px;
      }
      .records-explorer--desktop .records-batch-review > h4 { grid-column:1 / -1; }
      .records-explorer--desktop .records-batch-review-list > li {
        display:grid; grid-template-columns:minmax(0,1fr) minmax(0,.6fr) auto; align-items:baseline; padding-block:8px;
      }
      .records-explorer--desktop .records-batch-record-revision { grid-column:3; }
      .records-explorer--desktop .records-batch-review-actions {
        position:sticky; inset-block-start:var(--wc-space-md,16px);
      }
    }
  }
  .records-import{display:grid;gap:16px;margin:16px 0;padding:16px;border:1px solid var(--border,#d0d5dd);border-radius:var(--wc-radius,9px);background:var(--surface,#fff);min-width:0;overflow-wrap:anywhere}.records-import h4,.records-import p{margin:0}.records-import>section{display:grid;gap:12px;min-width:0}
  .records-import-heading{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;min-width:0}.records-import-heading>div:first-child{flex:1 1 20rem;min-width:0}.records-import-heading h4,.records-import-result>h4{font-size:16px;font-weight:600;line-height:1.3}.records-import-heading p{margin-top:6px;font-size:13px;line-height:1.5;color:var(--muted)}
  .records-import-heading>.records-export-actions{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;flex:0 1 12rem;max-width:100%;min-width:0}
  .records-explorer .records-import button[data-action="records-import-open"],.records-explorer .records-import>button[data-action="records-import-retry"]{width:100%;min-width:0;min-height:var(--wc-control-h,44px);padding:0 12px;border-radius:var(--wc-radius,9px);font-weight:600;line-height:1.3;white-space:normal;overflow-wrap:anywhere}
  .records-explorer .records-import button[data-action="records-import-open"],.records-explorer .records-import button[data-action="records-import-open"]:hover:not([aria-disabled=true]){border-color:var(--accent,#087f8c);background:var(--accent,#087f8c);color:var(--on-accent,#fff)}
  .records-explorer .records-import>button[data-action="records-import-retry"]{justify-self:start;width:auto;max-width:100%}.records-import>p,.records-import-result>p{font-size:13px;line-height:1.5;color:var(--muted)}.records-import>[role="alert"]{color:var(--danger,#dc2626)}
  .records-import-result{padding-top:16px;border-top:1px solid var(--border,#d0d5dd)}
  @container records-content (max-width:34rem){.records-import-heading{display:grid;grid-template-columns:minmax(0,1fr)}.records-import-heading>.records-export-actions{width:100%}}
  .records-applied-view{display:grid;gap:6px;min-width:0;margin:12px 0;font-size:13px;overflow-wrap:anywhere}.records-applied-view p{margin:0}.records-applied-filters{display:flex;flex-wrap:wrap;gap:6px;min-width:0;margin:0;padding:0;list-style:none}.records-applied-filters li{box-sizing:border-box;min-width:0;max-width:100%;padding:5px 8px;border:1px solid var(--border,#e4e7ec);border-radius:6px;white-space:pre-wrap}.records-empty-state{min-width:0;overflow-wrap:anywhere}
  .records-view-controls{container:records-filters / inline-size;display:grid;gap:12px;margin:16px 0;min-width:0}
  .records-filter-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;align-items:end;gap:12px;min-width:0}
  .records-filter-row>button{grid-column:4;justify-self:end}
  .records-view-actions{display:flex;align-items:end;gap:12px;flex-wrap:wrap;min-width:0}
  .records-view-tools{display:flex;flex-wrap:wrap;align-items:end;gap:8px;flex:1 1 260px;min-width:0}
  .records-view-tools label{flex:1 1 9rem;min-width:0}
  .records-group-heading{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-block:12px}
  .records-group-heading h3{margin:0}
  .records-group-summary ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr));gap:8px;list-style:none;padding:0;margin:0}
  .records-group-summary li button{display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:start;width:100%;min-height:44px;white-space:normal}
  .records-group-summary li button span:first-child{overflow-wrap:anywhere}
  .records-group-summary li button span:last-child{flex:none;color:var(--muted)}
  .records-view-apply-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;flex:1 1 350px;min-width:0}
  .records-view-controls label{display:grid;gap:6px;min-width:0;max-width:100%;font-size:12px;font-weight:600;line-height:1.4;color:var(--muted)}
  .records-explorer .records-view-controls :is(input,select){box-sizing:border-box;width:100%;min-width:0;min-height:var(--wc-control-h,44px);padding:0 10px;border:1px solid var(--border-strong);border-radius:var(--wc-radius,9px);background:var(--surface);color:var(--fg);font:inherit;font-size:13px;font-weight:400}
  .records-explorer .records-view-controls button{min-height:var(--wc-control-h,44px);padding:0 12px;border-radius:var(--wc-radius,9px);font-weight:600;white-space:normal;overflow-wrap:anywhere}
  .records-view-apply-actions>button{width:100%;min-width:0}
  .records-view-controls .records-help{margin:0;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
  .records-view-controls button:disabled{opacity:.6;cursor:default}
  .records-pagination {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
    padding: 6px 0;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }
  .records-pagination > span { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .records-page-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .records-explorer .records-pagination button {
    min-height: var(--wc-control-h, 44px);
    padding-inline: 10px;
    border-radius: var(--wc-radius, 9px);
    font-weight: 600;
  }
  @container records-filters (max-width:34rem){.records-filter-row{grid-template-columns:repeat(2,minmax(0,1fr))}.records-filter-row>button{grid-column:2;width:100%}}
  @container records-filters (max-width:22rem){.records-filter-row{grid-template-columns:minmax(0,1fr)}.records-filter-row>button{grid-column:1}}
  .records-explorer { display: grid; gap: 12px; min-width: 0; container: records-explorer / inline-size; }
  .records-heading { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.25; }
  .records-heading--picker-visible {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .records-status { margin: 0; }
  .records-explorer button{box-sizing:border-box;min-height:36px;padding:7px 10px;border:1px solid var(--border,#d0d5dd);border-radius:6px;background:var(--surface,#fff);color:var(--fg,#101828);font:inherit;font-size:13px;line-height:1.2;cursor:pointer}.records-explorer button:hover:not([aria-disabled=true]){border-color:var(--border-strong,var(--border,#98a2b3));background:var(--surface-sunk,var(--surface-subtle,#f7f8fa))}.records-explorer button:focus-visible,.records-explorer summary:focus-visible{outline:2px solid var(--accent,#315efb);outline-offset:1px}.records-explorer summary{box-sizing:border-box;min-height:36px;padding:8px 4px;border-radius:6px;cursor:pointer}.records-explorer input{box-sizing:border-box;min-height:38px;padding:7px 9px;border:1px solid var(--border,#d0d5dd);border-radius:6px;background:var(--surface,#fff);color:var(--fg,#101828);font:inherit}
  .records-pack-summary{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px 20px;align-items:start;min-width:0}.records-pack-summary>*{min-width:0}.records-pack-summary>div:first-child{flex:1 1 12rem}.records-pack-summary>.records-quota{flex:1 1 22rem}
  .records-pack-summary h3{margin:0;font-size:16px;font-weight:600;line-height:1.3}.records-pack-summary p{margin:4px 0 0;font-size:13px;line-height:1.5;color:var(--muted,#667085)}.records-pack-summary h3,.records-pack-summary p{overflow-wrap:anywhere}
  .records-quota{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 16px;min-width:0;margin:0}.records-quota div{display:grid;align-content:start;gap:4px;min-width:0}.records-quota dt,.records-quota small{color:var(--muted,#667085);font-size:12px;line-height:1.4}.records-quota dt{overflow-wrap:anywhere}.records-quota dd{margin:0;font-size:13px;line-height:1.5;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.records-quota dd small{display:inline-block}
  .records-global-quota{grid-template-columns:repeat(4,minmax(0,1fr));padding:12px 16px;border:1px solid var(--border,#d0d5dd);border-radius:var(--wc-radius,9px);background:var(--surface-subtle,#f7f8fa)}
  @container records-explorer (max-width:40rem){.records-global-quota{grid-template-columns:repeat(2,minmax(0,1fr));padding:12px}}
  @container records-content (max-width:27rem){.records-pack-summary>.records-quota{grid-template-columns:repeat(2,minmax(0,1fr))}}
  .records-kind-nav {
    display: flex;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    padding: 2px;
    overflow-x: auto;
  }
  .records-explorer .records-kind-nav > button {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    gap: 6px;
    max-width: 100%;
    min-width: 0;
    min-height: var(--wc-control-h, 44px);
    padding-inline: 12px;
    border-color: transparent;
    border-radius: var(--wc-radius, 9px);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .records-explorer .records-kind-nav>button[aria-selected=true]{border-color:var(--border,#d0d5dd);background:var(--surface,#fff);color:var(--fg,#101828)}
  .records-kind-nav span{flex:none;font-size:12px;font-weight:500;font-variant-numeric:tabular-nums}
  .records-kind-toolbar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;min-width:0;margin:12px 0}.records-kind-toolbar>*{min-width:0}.records-kind-toolbar>span{font-size:12px;line-height:1.5;color:var(--muted);overflow-wrap:anywhere}.records-export-actions{display:flex;gap:6px;flex-wrap:wrap;min-width:0}.records-explorer .records-ref-link,.records-explorer .records-ref-link:hover:not([aria-disabled=true]){border:0;padding:0;max-width:100%;min-width:0;background:transparent;color:var(--accent,#315efb);text-decoration:underline;overflow-wrap:anywhere;cursor:pointer;text-align:left}.records-danger{color:#b42318;border-color:#fda29b}
  .records-content { min-width: 0; container: records-content / inline-size; }
  .records-management-body .records-export-actions > button { min-height: var(--wc-control-h, 44px); }
  .records-table-scroll{max-width:100%;min-width:0;overflow:auto}.records-table{width:100%;border-collapse:collapse}.records-table th,.records-table td{text-align:left;padding:9px;border-bottom:1px solid var(--border,#e4e7ec);vertical-align:top;max-width:240px}.records-table th small{display:block;font-weight:400}.records-table tbody tr{cursor:pointer}.records-table tbody tr:hover{background:var(--surface-subtle,#f7f8fa)}.records-row-open{margin-left:8px}.records-pii-tag{display:inline-block;margin-left:5px;padding:1px 4px;border-radius:4px;background:#fff0cc;color:#7a4c00;font-size:10px}.records-empty{color:var(--muted,#667085)}
  .records-explorer button[aria-disabled=true]{cursor:wait;opacity:.7}.records-detail{display:grid;gap:14px;min-width:0}.records-detail>*{min-width:0}.records-detail header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;min-width:0}.records-detail header>div{min-width:0}.records-detail header>button{flex:0 0 auto}.records-detail header small,.records-detail h3{overflow-wrap:anywhere}.records-detail h3{margin:2px 0}.records-detail dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:8px;min-width:0}.records-detail dl div{min-width:0;padding:10px;border:1px solid var(--border,#e4e7ec);border-radius:7px}.records-detail dt{font-weight:600}.records-detail dt,.records-detail dl div>small{overflow-wrap:anywhere}.records-detail dd{margin:5px 0;white-space:pre-wrap;overflow-wrap:anywhere}.records-detail-meta{color:var(--muted,#667085);font-size:13px;overflow-wrap:anywhere}.records-detail details{min-width:0}.records-detail pre{box-sizing:border-box;max-width:100%;min-width:0;overflow:auto;max-height:340px}.records-delete-confirm{min-width:0;border:1px solid #d92d20;padding:12px;border-radius:8px;overflow-wrap:anywhere}.records-delete-confirm button+button{margin-left:8px}.records-relationship-impact li,.records-relationship-impact code{overflow-wrap:anywhere}.records-relationship-impact ul,.records-outbox-events{margin:6px 0;padding-left:22px}.records-changes,.records-outbox{min-width:0;margin:14px 0;padding:10px;border:1px solid var(--border,#e4e7ec);border-radius:8px}.records-changes>*{min-width:0}.records-changes summary{overflow-wrap:anywhere}.records-changes-summary{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:10px}.records-change-events{display:grid;gap:8px;min-width:0;margin:6px 0;padding-left:22px}.records-change-events>li{min-width:0;padding:8px;border-bottom:1px solid var(--border,#e4e7ec);overflow-wrap:anywhere;display:grid;gap:3px}.records-change-heading{display:flex;align-items:baseline;gap:4px;flex-wrap:wrap;min-width:0}.records-change-events small{color:var(--muted,#667085);overflow-wrap:anywhere}.records-outbox>*{min-width:0}.records-outbox summary{overflow-wrap:anywhere}.records-outbox-summary{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:10px}.records-outbox-events{display:grid;gap:8px;min-width:0}.records-outbox-events>li{min-width:0;padding:8px;border-bottom:1px solid var(--border,#e4e7ec);overflow-wrap:anywhere}.records-outbox-events>li>*{min-width:0}.records-outbox-events>li>div:first-child{display:grid;gap:3px}.records-outbox-event-heading{display:flex;align-items:baseline;gap:4px;flex-wrap:wrap;min-width:0}.records-outbox-event-heading>*{min-width:0}.records-outbox-event-heading>span{display:inline-flex;align-items:baseline;gap:4px;max-width:100%}.records-outbox-events details{min-width:0}.records-outbox-events small,.records-help{color:var(--muted,#667085)}.records-outbox-events strong,.records-outbox-events small,.records-outbox-events p,.records-outbox-events code{overflow-wrap:anywhere}.records-purge-confirm{margin-top:10px}.records-purge-confirm label{display:grid;gap:4px;margin:8px 0}.records-purge-confirm input{width:100%;max-width:360px;min-width:0}
  .records-changes,.records-outbox{margin:16px 0;padding:8px 12px;border-radius:var(--wc-radius,9px)}
  .records-changes>summary,.records-outbox>summary,.records-outbox-events summary{min-height:var(--wc-control-h,44px);padding:8px 0;font-size:13px;font-weight:600;line-height:1.5}
  .records-changes-summary,.records-outbox-summary{align-items:center;gap:12px;margin:12px 0 0}.records-changes-summary>span{flex:1 1 15rem;font-size:13px;line-height:1.5;color:var(--muted);overflow-wrap:anywhere}
  .records-change-actions{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:8px;flex:0 1 20rem;max-width:100%;min-width:0}.records-change-actions:has(>button:only-child){flex-basis:9rem}
  .records-change-select{display:inline-grid;place-items:center;width:32px;height:32px;flex:none}
  .records-explorer :is(.records-changes,.records-outbox) button:not(.records-ref-link){min-width:0;min-height:var(--wc-control-h,44px);padding:0 12px;border-radius:var(--wc-radius,9px);font-weight:600;line-height:1.3;white-space:normal;overflow-wrap:anywhere}.records-change-actions>button,.records-event-actions>button{width:100%}
  .records-outbox-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;flex:1 1 22rem;min-width:0;margin:0}.records-outbox-metrics>div{display:grid;align-content:start;gap:4px;min-width:0}.records-outbox-metrics dt{font-size:12px;line-height:1.4;color:var(--muted);overflow-wrap:anywhere}.records-outbox-metrics dd{margin:0;font-size:13px;font-weight:500;line-height:1.5;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
  .records-outbox-summary>button{flex:0 0 9rem;width:9rem;justify-self:end}
  :is(.records-changes,.records-outbox)>.records-help{margin:12px 0 0;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
  .records-change-events,.records-outbox-events{gap:8px;margin:12px 0 0;padding:0;list-style:none}.records-change-events>li,.records-outbox-events>li{gap:6px;padding:12px;border:0;border-radius:var(--wc-radius,9px);background:var(--surface-subtle,#f7f8fa);font-size:13px;line-height:1.5}.records-change-events small,.records-outbox-events small{font-size:12px;line-height:1.5}.records-outbox-events p{margin:0}.records-outbox-events>li>button{justify-self:start;max-width:100%}
  .records-triggered-runs>summary{cursor:pointer;font-weight:600;width:fit-content}.records-triggered-runs>ul{margin:6px 0 0;padding-inline-start:20px}.records-triggered-runs a,.records-outbox-events details a{margin-inline-start:4px}
  @container records-content (max-width:34rem){.records-changes-summary,.records-outbox-summary{display:grid;grid-template-columns:minmax(0,1fr)}.records-change-actions{width:100%}}
  @container records-content (max-width:27rem){.records-outbox-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.records-outbox-summary>button{width:100%}}
  .records-detail{gap:16px}.records-detail>header{scroll-margin-block-start:var(--wc-space-md,16px)}.records-detail header small{font-size:12px;line-height:1.5;color:var(--muted)}.records-detail h3{margin:4px 0 0;font-size:18px;font-weight:600;line-height:1.3}
  .records-explorer .records-detail header>button{min-height:var(--wc-control-h,44px);padding:0 12px;border-radius:var(--wc-radius,9px);font-weight:600}
  .records-detail>dl{grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:12px;margin:0}.records-detail>dl>div{display:grid;align-content:start;gap:6px;padding:12px;border-radius:var(--wc-radius,9px);background:var(--surface,#fff)}
  .records-detail>dl dt{font-size:12px;font-weight:600;line-height:1.4;color:var(--muted)}.records-detail>dl dd{margin:0;font-size:14px;line-height:1.5}.records-detail>dl>div>small{font-size:12px;line-height:1.4;color:var(--muted)}
  .records-detail-meta{padding:12px;border-radius:var(--wc-radius,9px);background:var(--surface-subtle,#f7f8fa);font-size:12px;line-height:1.6}
  .records-detail .records-relationship-impact h4{margin:0;font-size:13px;font-weight:600;line-height:1.5}.records-detail .records-relationship-impact li{font-size:13px;line-height:1.5}
  .records-detail>details{padding:8px 12px;border:1px solid var(--border,#d0d5dd);border-radius:var(--wc-radius,9px)}.records-detail>details>summary{min-height:var(--wc-control-h,44px);padding:8px 0;font-size:13px;font-weight:600;line-height:1.5}.records-detail>details>pre{margin:8px 0 0;font-size:12px;line-height:1.5}
  :is(.records-detail,.records-outbox,.records-purge) .records-delete-confirm{display:grid;gap:12px;padding:16px;border-color:var(--danger,#dc2626);border-radius:var(--wc-radius,9px);background:var(--danger-weak,#fef2f2)}:is(.records-detail,.records-outbox,.records-purge) .records-delete-confirm p{margin:0;font-size:13px;line-height:1.5}
  .records-detail-delete-actions,.records-event-actions,.records-purge-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;width:min(100%,22rem);min-width:0}:is(.records-detail,.records-outbox,.records-purge) .records-delete-confirm button+button{margin-left:0}
  .records-explorer .records-detail :is([data-action="records-delete-record"],.records-detail-delete-actions>button){min-width:0;min-height:var(--wc-control-h,44px);padding:0 12px;border-radius:var(--wc-radius,9px);font-weight:600;line-height:1.3;white-space:normal;overflow-wrap:anywhere}
  .records-detail>[data-action="records-delete-record"]{justify-self:start;max-width:100%}
  .records-explorer :is(.records-detail,.records-outbox,.records-purge) :is([data-action="records-delete-record"],[data-action="records-confirm-delete"],[data-action="records-retire-event"],[data-action="records-confirm-retire-event"],[data-action="records-purge"],[data-action="records-confirm-purge"]){border-color:var(--danger,#dc2626);background:var(--surface,#fff);color:var(--danger,#dc2626)}
  .records-explorer :is(.records-detail,.records-outbox,.records-purge) :is([data-action="records-delete-record"],[data-action="records-confirm-delete"],[data-action="records-retire-event"],[data-action="records-confirm-retire-event"],[data-action="records-purge"],[data-action="records-confirm-purge"]):hover:not([aria-disabled=true]){border-color:var(--danger,#dc2626);background:var(--danger-weak,#fef2f2)}
  .records-purge{display:grid;flex:1 0 100%;min-width:0}.records-purge>button{justify-self:start;max-width:100%}.records-purge-confirm{margin-top:0}
  .records-purge-confirm label{gap:6px;min-width:0;max-width:32rem;margin:0;font-size:12px;font-weight:600;line-height:1.4;color:var(--muted)}
  .records-explorer .records-purge input{box-sizing:border-box;width:100%;max-width:32rem;min-width:0;height:var(--wc-control-h,44px);min-height:var(--wc-control-h,44px);padding:0 10px;border-color:var(--border-strong,var(--border));border-radius:var(--wc-radius,9px);font:inherit;font-size:13px;font-weight:400}
  .records-explorer .records-purge button{min-width:0;min-height:var(--wc-control-h,44px);padding:0 12px;border-radius:var(--wc-radius,9px);font-weight:600;line-height:1.3;white-space:normal;overflow-wrap:anywhere}
  .records-purge-actions{width:min(100%,32rem)}.records-purge-actions>button{width:100%}
  @container records-content (max-width:22rem){.records-purge-actions{grid-template-columns:minmax(0,1fr)}}
  .records-scope-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 12px;
    margin-block-end: 8px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 12px);
    background: var(--surface);
  }
  .records-pack-picker {
    display: flex;
    flex: 1 1 15rem;
    max-width: 23rem;
    align-items: center;
    gap: 8px;
    min-width: 0;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
  }
  .records-pack-picker select {
    box-sizing: border-box;
    flex: 1;
    min-width: 0;
    min-height: var(--wc-control-h, 44px);
    overflow: hidden;
    text-overflow: ellipsis;
    padding-inline: 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--wc-radius, 9px);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
  }
  .records-pack-picker select[aria-disabled="true"] { opacity: .65; }
  .records-scope-bar > details { min-width: 0; max-width: 100%; }
  .records-scope-bar > details[open] { flex: 1 0 100%; }
  .records-scope-bar > details > summary {
    box-sizing: border-box;
    display: list-item;
    min-height: var(--wc-control-h, 44px);
    width: fit-content;
    max-width: 100%;
    padding: 9px 12px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 9px);
    color: var(--fg);
    font-size: 13px;
    font-weight: 600;
    line-height: 20px;
    overflow-wrap: anywhere;
  }
  .records-scope-bar > details > summary:hover { background: var(--surface-subtle); }
  .records-filters .records-view-controls { margin: 8px 0 0; }
  .records-draft-indicator { display: none; color: var(--muted); font-weight: 400; }
  .records-filters:not([open]):has([data-records-draft-status]:not([hidden])) .records-draft-indicator { display: inline; }
  .records-management-body { display: grid; gap: 12px; padding: 12px 0 4px; }
  .records-management-body > :is(.records-import, .records-changes, .records-outbox, .records-kind-toolbar) { margin: 0; }
  .records-scope-bar .records-applied-view {
    display: flex;
    flex: 0 0 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    margin: 0;
    color: var(--muted);
    font-size: 12px;
  }
  .records-scope-bar .records-applied-view--default { display: none; }
  .records-filters[open] ~ .records-applied-view--default { display: flex; }
  .records-scope-bar .records-applied-filters li { padding-block: 3px; color: var(--fg); }
  @container records-content (max-width: 40rem) {
    .records-pack-picker { flex-basis: 100%; max-width: none; }
    .records-scope-bar .records-kind-nav { flex-basis: 100%; }
  }
  .records-compact-list {
    margin: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 9px);
    list-style: none;
  }
  .records-compact-row { display: flex; align-items: center; }
  .records-compact-row + .records-compact-row { border-block-start: 1px solid var(--border); }
  .records-compact-row > input { margin-inline: 12px 0; }
  .records-explorer .records-compact-row button {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 3px 12px;
    min-width: 0;
    min-height: 52px;
    margin: 0;
    padding: 10px 12px;
    border-color: transparent;
    text-align: start;
    scroll-margin-block-start: 108px;
  }
  .records-compact-row strong, .records-compact-row small, .records-row-preview {
    grid-column: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .records-compact-row small { color: var(--muted); font-size: 12px; }
  .records-row-preview { display: flex; flex-wrap: wrap; gap: 3px 10px; color: var(--muted); font-size: 12px; }
  .records-row-preview b { font-weight: 600; }
  .records-row-affordance { grid-column: 2; grid-row: 1 / span 3; color: var(--accent); font-weight: 600; }
  .records-table .records-row-open { scroll-margin-block-start: 108px; }
  .records-inspector-workspace {
    display: grid;
    grid-template-columns: minmax(14rem, 34%) minmax(0, 1fr);
    gap: var(--wc-space-lg, 24px);
    align-items: start;
  }
  .records-inspector-index { min-width: 0; position: sticky; top: 60px; }
  .records-inspector-list {
    margin: 0;
    padding: 4px;
    max-block-size: clamp(14rem, 47dvh, 36rem);
    overflow: auto;
    scroll-padding-block: 4px;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 9px);
    background: var(--surface);
  }
  .records-explorer .records-inspector-list button {
    display: grid;
    gap: 4px;
    width: 100%;
    min-height: 48px;
    padding: 8px 12px;
    border-color: transparent;
    text-align: start;
    overflow-wrap: anywhere;
  }
  .records-inspector-list small { color: var(--muted); font-size: 12px; }
  .records-explorer .records-inspector-list button[aria-current="true"] {
    background: var(--accent-weak);
    box-shadow: inset 3px 0 var(--accent);
  }
  .records-detail--inspector {
    gap: 12px;
    padding: var(--wc-space-md, 16px);
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 9px);
    background: var(--surface);
  }
  .records-detail--inspector h3 { margin: 0; }
  .records-detail--inspector header small { display: block; margin-block-start: 4px; }
  .records-detail--inspector > p { margin: 0; overflow-wrap: anywhere; }
  .records-inspector-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding-block-end: 8px;
    border-block-end: 1px solid var(--border);
  }
  .records-inspector-actions button { max-width: 100%; overflow-wrap: anywhere; }
  .records-detail--inspector > dl > div {
    gap: 4px;
    padding: 8px 10px;
    background: var(--surface-subtle);
  }
  .records-inspector-status { color: var(--muted); font-size: 13px; }
  @media (max-height: 759px) { .records-inspector-index { position: static; } }
`;
