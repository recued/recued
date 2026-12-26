/** D-210 §4c — the reception RECORDS panel (`#reception/records`).
 *
 *  The DOM half of the read surface; `records-model.ts` owns the meaning and the header there
 *  owns the WHY. In one line: `reception.record.list` shipped in step 2a and nothing called it,
 *  so a record the drain could not hand off was invisible for its entire life — no held op for
 *  the Inbox to join, no destination row for `#data` to browse.
 *
 *  ## ⛔ Read-only, by ruling
 *
 *  D-210 §4 (owner-ruled 2026-07-17): the record is **write-once** and the owner's edits land at
 *  the APPROVE boundary in the DESTINATION. So this panel renders no mutation control, and the
 *  absence is deliberate — there is no edit rpc to call, and adding one would contradict the
 *  ruling rather than fill a gap.
 *
 *  ## Why it lives here and not in `#data`
 *
 *  `reception.record.list`'s axes are `kind` / `endpoint_id` / `outcome` — reception vocabulary,
 *  with `endpoint_id` mapping to the Endpoints section beside this one. And the rows are not a
 *  `data.*` collection: `CanonicalCollectionName` is a closed 14-member union and neither table
 *  is in it, so the `#data` explorer cannot reach them by construction (Appendix A). A `#data`
 *  tab would have been the first non-collection tab there, widening what `#data` means, to show
 *  rows whose destination `#data` already shows better.
 *
 *  ## Redaction, and opening one record
 *
 *  ⛔ The LIST carries neither the visitor's values NOR the ciphertext to recover them
 *  (D-149 § N.6 / D-173 I-3). A booking's SLOT is not PII — it is the booking's substance, and
 *  the inbox card already shows a held booking's slot.
 *
 *  🔑 Who the visitor was is one click further: "Show details" asks `reception.record.open` for
 *  THAT record, and the server opens it (D-149 § N.6 "Open submission detail"). Nothing is
 *  opened until the owner asks, one record at a time, and an opened record is held only in this
 *  panel's memory. It is how the owner picks up a request no recipe answered — a buyer a selling
 *  form turned away, a booking left waiting. */

import type {
  ReceptionRecordListResult,
  ReceptionRecordOpenResult,
  ReceptionRecordSummary,
} from '@recued/contracts';
// ⛔⛔ THE LOCAL COPY ESCAPED FOUR CHARACTERS, NOT FIVE. It was missing
//   `'` → `&#39;` — alone among the twenty `escapeHtml` implementations in this
//   tree, every other one of which escapes `& < > " '`. Nothing was exploitable
//   today: every call site here lands in text content or a DOUBLE-quoted
//   attribute, where an unescaped `'` is inert. That is the whole hazard — the
//   guard is one single-quoted attribute away from being wrong, in a panel that
//   renders ANONYMOUS VISITOR submissions, and a reader would reasonably assume
//   a function of this name escapes what the other nineteen escape.
//
//   🔑 Output is unchanged for every current call site: `'` and `&#39;` render
//   identically as text and both are inert inside `"..."`. Strictly more
//   escaping, same pixels.
import { escapeHtml, renderActionLabel } from '@recued/ui-shared';
import type { Conn } from '@recued/contracts';
import type { ServerRpcRegistry } from '@recued/contracts';
import { openFilePreview } from '../files/file-preview.js';

import {
  buildReceptionRecordsModel,
  receptionRecordsListInput,
  type ReceptionRecordRowModel,
  type ReceptionRecordsKindFilter,
  type ReceptionRecordsModel,
  type ReceptionRecordsOutcomeFilter,
} from './records-model.js';

/** Narrowed to the two reads this panel owns. The wider route conn satisfies it by
 *  contravariance — no shim, and no bootstrap edit to pass a caller through. */
export type ReceptionRecordsConn = Conn<
  Pick<ServerRpcRegistry, 'reception.record.list' | 'reception.record.open' | 'data.file.attachments.preview' | 'data.file.read'>
>;

export const RECEPTION_RECORDS_ROOT_ATTR = 'data-recued-reception-records';
export const RECEPTION_RECORDS_KIND_ATTR = 'data-recued-reception-records-kind';
export const RECEPTION_RECORDS_OUTCOME_ATTR = 'data-recued-reception-records-outcome';
export const RECEPTION_RECORDS_ROW_ATTR = 'data-recued-reception-records-row';
export const RECEPTION_RECORDS_UNRESOLVED_ATTR = 'data-recued-reception-records-unresolved';
export const RECEPTION_RECORDS_TRUNCATED_ATTR = 'data-recued-reception-records-truncated';
export const RECEPTION_RECORDS_EMPTY_ATTR = 'data-recued-reception-records-empty';
export const RECEPTION_RECORDS_ERROR_ATTR = 'data-recued-reception-records-error';
export const RECEPTION_RECORDS_RETRY_ATTR = 'data-recued-reception-records-retry';
/** The "Show details" / "Hide details" button on a row; its value is the record id. */
export const RECEPTION_RECORDS_DETAILS_TOGGLE_ATTR = 'data-recued-reception-records-details-toggle';
/** "Try again" inside a record that could not be opened; its value is the record id. */
export const RECEPTION_RECORDS_DETAILS_RETRY_ATTR = 'data-recued-reception-records-details-retry';
/** The opened record's block under its row; its value is the record id. */
export const RECEPTION_RECORDS_DETAILS_ATTR = 'data-recued-reception-records-details';
const ATTACHMENT_PREVIEW_ATTR = 'data-recued-reception-record-attachment';

/** ⛔ The copy for a row that resolved to nothing. Exported because it is the ONE sentence this
 *  whole surface exists to be able to say, and a test should pin it rather than a class name.
 *
 *  🔑 TWO of them, and the difference is a factual claim about the future. "yet" is true while
 *  something may still materialize and FALSE once the outcome is final — a `spam` row saying
 *  "yet" tells the owner to wait for something that is never coming. */
export const RECEPTION_RECORDS_UNRESOLVED_COPY = 'Nothing has been made yet';
export const RECEPTION_RECORDS_UNRESOLVED_TERMINAL_COPY = 'Nothing materialized';

/** ⚠ Deliberately not "stuck" / "failed". A record seconds old is `pending` too and will drain
 *  on the next tick; the drain also leaves rows pending on purpose (stale pair, unconfirmed
 *  door, failed run) rather than materializing a fallback. "Waiting" is true of every one of
 *  those and alarming about none. */
export const RECEPTION_RECORDS_WAITING_HINT =
  'Waiting requests appear only here. They have no approval in the Inbox or entry in Data.';

/** What the owner reads when a record will not open, by the server's refusal code. Owner
 *  words only: the server's message names the rpc and is for a developer. */
const OPEN_FAILURE_COPY: Readonly<Record<string, string>> = {
  reception_record_not_found: 'This record is no longer here.',
  reception_record_unreadable: 'This record could not be opened. Its contents cannot be read.',
};
const OPEN_FAILURE_DEFAULT = 'Could not open this record. Try again.';

const openFailureCopy = (err: unknown): string => {
  const code = err !== null && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? (OPEN_FAILURE_COPY[code] ?? OPEN_FAILURE_DEFAULT) : OPEN_FAILURE_DEFAULT;
};

/** One row's opened record, held only while this panel lives. */
type RecordDetails =
  | { readonly state: 'loading'; readonly retrying?: boolean }
  | { readonly state: 'open'; readonly result: ReceptionRecordOpenResult }
  | { readonly state: 'error'; readonly message: string };

export interface RequestListPosition {
  kind: ReceptionRecordsKindFilter;
  outcome: ReceptionRecordsOutcomeFilter;
  scrollTop: number;
}

export interface ReceptionRecordsPanelOptions {
  position?: RequestListPosition;
  host: HTMLElement;
  conn: ReceptionRecordsConn;
  document?: Document;
  now?: () => number;
}

export interface ReceptionRecordsPanelMount {
  getState(): {
    kind: ReceptionRecordsKindFilter;
    outcome: ReceptionRecordsOutcomeFilter;
    model: ReceptionRecordsModel;
    loading: boolean;
    error: string | null;
  };
  refresh(): Promise<void>;
  setKind(kind: ReceptionRecordsKindFilter): Promise<void>;
  setOutcome(outcome: ReceptionRecordsOutcomeFilter): Promise<void>;
  /** Show one record's details, opening it on the server the first time. */
  openDetails(record_id: string): Promise<void>;
  /** Hide one record's details. */
  closeDetails(record_id: string): void;
  dispose(): void;
}

const KIND_FILTERS: ReadonlyArray<{ id: ReceptionRecordsKindFilter; label: string }> = [
  { id: 'all', label: 'All kinds' },
  { id: 'scheduling_link', label: 'Bookings' },
  { id: 'intake_form', label: 'Intake forms' },
];

const OUTCOME_FILTERS: ReadonlyArray<{ id: ReceptionRecordsOutcomeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'waiting', label: 'Waiting' },
];


const errMessage = (err: unknown): string =>
  err instanceof Error && err.message.length > 0
    ? err.message
    : 'Could not load reception records.';

/** Absolute, because an appointment time means nothing relative — "in 3 days" is not something
 *  you can put in a calendar. Rendered in the VIEWER's zone from a unix-ms instant, which is
 *  unambiguous; the panel formats it (not the model) so model tests stay environment-free. */
const formatSlot = (slot: { start_at: number; end_at: number; duration_minutes: number }): string => {
  const start = new Date(slot.start_at);
  const end = new Date(slot.end_at);
  let startText: string;
  let endText: string;
  try {
    startText = start.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    endText = end.toLocaleTimeString(undefined, { timeStyle: 'short' });
  } catch {
    // A runtime without full ICU still has to render something truthful.
    startText = start.toISOString();
    endText = end.toISOString();
  }
  const mins = slot.duration_minutes;
  return `${startText} to ${endText} (${String(mins)} min)`;
};

const renderResolved = (row: ReceptionRecordRowModel): string => {
  if (!row.has_resolved) {
    const copy = row.terminal
      ? RECEPTION_RECORDS_UNRESOLVED_TERMINAL_COPY
      : RECEPTION_RECORDS_UNRESOLVED_COPY;
    return `<span class="reception-records-unresolved" ${RECEPTION_RECORDS_UNRESOLVED_ATTR}>${escapeHtml(copy)}</span>`;
  }
  const parts = row.resolved.map((entry) => {
    const label = escapeHtml(entry.kind_label);
    const id = escapeHtml(entry.id);
    return `<span class="reception-records-resolved"><strong>${label}</strong> <code>${id}</code></span>`;
  });
  return parts.join('');
};

/** A DOM id for a row's details block, for `aria-controls`. Record ids are UUIDs; anything
 *  else is reduced to safe characters rather than trusted into an id. */
const detailsDomId = (record_id: string): string =>
  `reception-records-details-${record_id.replace(/[^A-Za-z0-9_-]/g, '_')}`;

/** ⛔ Every value escaped: these are what an ANONYMOUS VISITOR typed. */
const renderDetails = (record_id: string, details: RecordDetails): string => {
  const id = escapeHtml(record_id);
  const domId = escapeHtml(detailsDomId(record_id));
  if (details.state === 'loading') {
    const retry = details.retrying
      ? ` <button type="button" class="reception-records-details-button" ${RECEPTION_RECORDS_DETAILS_RETRY_ATTR}="${id}" aria-disabled="true" aria-busy="true">${renderActionLabel('refresh', 'Trying again…')}</button>`
      : '';
    return `<div class="reception-records-details" id="${domId}" ${RECEPTION_RECORDS_DETAILS_ATTR}="${id}" role="status">Opening…${retry}</div>`;
  }
  if (details.state === 'error') {
    return `<div class="reception-records-details" id="${domId}" ${RECEPTION_RECORDS_DETAILS_ATTR}="${id}">`
      + `<p class="reception-records-details-error" role="alert">${escapeHtml(details.message)} `
      + `<button type="button" class="reception-records-details-button" ${RECEPTION_RECORDS_DETAILS_RETRY_ATTR}="${id}">${renderActionLabel('refresh', 'Try again')}</button></p>`
      + '</div>';
  }
  const { result } = details;
  const answers = result.answers.length === 0
    ? '<p class="reception-records-note">They sent the form without answering any question.</p>'
    : `<dl class="reception-records-answers">${result.answers.map((answer) =>
      `<div class="reception-records-answer"><dt>${escapeHtml(answer.label)}</dt><dd>${escapeHtml(answer.value)}</dd></div>`,
    ).join('')}</dl>`;
  const reply = result.visitor_email === null
    ? '<p class="reception-records-note">They left no email address.</p>'
    : `<p class="reception-records-reply"><a href="mailto:${escapeHtml(encodeURIComponent(result.visitor_email))}">Write to ${escapeHtml(result.visitor_email)}</a></p>`;
  const attachment = result.attachment
    ? `<button type="button" class="reception-records-details-button" ${ATTACHMENT_PREVIEW_ATTR}="${id}">Preview ${escapeHtml(result.attachment.filename)}</button>`
    : '';
  return `<div class="reception-records-details" id="${domId}" ${RECEPTION_RECORDS_DETAILS_ATTR}="${id}">${answers}${attachment}${reply}</div>`;
};

const renderRow = (row: ReceptionRecordRowModel, details: RecordDetails | undefined): string => {
  const slotLine =
    row.slot !== null
      ? `<div class="reception-records-slot">${escapeHtml(formatSlot(row.slot))}</div>`
      : '';
  const waitingClass = row.waiting ? ' reception-records-row--waiting' : '';
  const recordId = escapeHtml(row.record_id);
  const endpointId = escapeHtml(row.endpoint_id);
  const kindLabel = escapeHtml(row.kind_label);
  const outcomeLabel = escapeHtml(row.outcome_label);
  const receivedLabel = escapeHtml(row.received_label);
  // The form by the owner's name for it ("Buy the kit"), which is what a notice about this
  // record calls it; its endpoint id only when the server could not name it.
  const source = row.form_name !== null
    ? `<span class="reception-records-endpoint">${escapeHtml(row.form_name)}</span>`
    : `<span class="reception-records-endpoint">Endpoint <code>${endpointId}</code></span>`;
  const expanded = details !== undefined;
  const toggle = `<button type="button" class="reception-records-details-button" aria-expanded="${expanded ? 'true' : 'false'}" aria-controls="${escapeHtml(detailsDomId(row.record_id))}" ${RECEPTION_RECORDS_DETAILS_TOGGLE_ATTR}="${recordId}">${renderActionLabel(expanded ? 'close' : 'info', expanded ? 'Hide details' : 'Show details')}</button>`;
  return `
    <li class="reception-records-row${waitingClass}" ${RECEPTION_RECORDS_ROW_ATTR}="${recordId}">
      <div class="reception-records-summary">
        <div class="reception-records-row-head">
          <span class="reception-records-kind">${kindLabel}</span>
          <span class="reception-records-outcome">${outcomeLabel}</span>
          <span class="reception-records-received">${receivedLabel}</span>
        </div>
        ${source}
        ${slotLine}
        <div class="reception-records-row-foot">${renderResolved(row)}</div>
        ${toggle}
      </div>
      ${expanded ? renderDetails(row.record_id, details) : ''}
    </li>
  `;
};

const renderFilters = (
  kind: ReceptionRecordsKindFilter,
  outcome: ReceptionRecordsOutcomeFilter,
): string => {
  const kindButtons = KIND_FILTERS.map((filter) => {
    const active = filter.id === kind ? ' reception-records-chip--active' : '';
    const pressed = filter.id === kind ? 'true' : 'false';
    return `<button type="button" class="reception-records-chip${active}" aria-pressed="${pressed}" ${RECEPTION_RECORDS_KIND_ATTR}="${filter.id}">${escapeHtml(filter.label)}</button>`;
  }).join('');
  const outcomeButtons = OUTCOME_FILTERS.map((filter) => {
    const active = filter.id === outcome ? ' reception-records-chip--active' : '';
    const pressed = filter.id === outcome ? 'true' : 'false';
    return `<button type="button" class="reception-records-chip${active}" aria-pressed="${pressed}" ${RECEPTION_RECORDS_OUTCOME_ATTR}="${filter.id}">${escapeHtml(filter.label)}</button>`;
  }).join('');
  return `
    <div class="reception-records-filters">
      <div class="reception-records-chipset" role="group" aria-label="Record kind">${kindButtons}</div>
      <div class="reception-records-chipset" role="group" aria-label="Record outcome">${outcomeButtons}</div>
    </div>
  `;
};

export const RECEPTION_RECORDS_STYLES = `
.reception-records-shell {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; color: var(--fg);
  container: requests / inline-size; overflow-wrap: anywhere;
}
.reception-records-intro, .reception-records-note { margin: 0; color: var(--fg-muted); font-size: 12px; }
.reception-records-toolbar, .reception-records-filters, .reception-records-chipset {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px;
}
.reception-records-toolbar { justify-content: space-between; }
.reception-records-chipset { padding: 2px; gap: 2px; background: var(--surface-sunk); border-radius: 9px; }
.reception-records-chip {
  appearance: none; min-height: 36px; padding: 4px 10px; border: 1px solid transparent; border-radius: 7px;
  background: transparent; color: var(--fg-muted); font-size: 12px; font-weight: 600; cursor: pointer;
}
.reception-records-chip:hover { color: var(--fg); }
.reception-records-chip--active { background: var(--surface); color: var(--fg); border-color: var(--border); }
.reception-records-list {
  display: grid; grid-template-columns: minmax(0,1fr); margin: 0; padding: 0; list-style: none;
  border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
}
.reception-records-row { display: grid; padding: 12px 16px; gap: 12px; }
.reception-records-row + .reception-records-row { border-top: 1px solid var(--border); }
.reception-records-row:first-child { border-radius: 11px 11px 0 0; }
.reception-records-row:last-child { border-end-start-radius: 11px; border-end-end-radius: 11px; }
.reception-records-row--waiting { box-shadow: inset 3px 0 var(--accent); }
.reception-records-summary {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 14px; align-items: center; align-content: start;
}
.reception-records-row-head, .reception-records-row-foot {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 12px; color: var(--fg-muted);
}
.reception-records-kind { font-weight: 600; }
.reception-records-outcome { padding: 2px 8px; border-radius: 20px; background: var(--surface-sunk); font-weight: 600; }
.reception-records-row--waiting .reception-records-outcome { color: var(--accent); background: var(--accent-weak); }
.reception-records-endpoint { font-size: 15px; font-weight: 650; }
.reception-records-slot { font-size: 13px; }
.reception-records-summary > :not(button) { grid-column: 1; }
.reception-records-summary > button { grid-area: 1 / 2 / span 3; }
.reception-records-error, .reception-records-details-error { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0; }
.reception-records-error { padding: 10px 12px; border: 1px solid var(--fail); border-radius: 9px; }
.reception-records-details-button, .reception-records-action {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; max-width: 100%;
  min-height: var(--records-height,40px); padding: 6px 10px; border: 1px solid var(--border);
  border-radius: 8px; background: var(--surface); color: var(--fg); font: inherit; font-weight: 600; cursor: pointer;
}
.reception-records-details-button:is(:hover,[aria-expanded=true]), .reception-records-action:hover {
  border-color: var(--accent); color: var(--accent); background: var(--accent-weak);
}
.reception-records-details-button > svg, .reception-records-action > svg { flex-shrink: 0; }
.reception-records-details { display: grid; align-content: start; gap: 8px; padding: 12px; background: var(--surface-sunk); border-radius: 9px; }
.reception-records-answers { display: grid; gap: 10px; margin: 0; }
.reception-records-answer { display: grid; grid-template-columns: 32% minmax(0, 1fr); gap: 8px; }
.reception-records-answer dt { color: var(--fg-muted); }
.reception-records-answer dd { margin: 0; white-space: pre-wrap; }
.reception-records-reply { margin: 0; }
.reception-records-reply a { display: inline-flex; align-items: center; min-height: var(--records-height,40px); color: var(--accent); font-weight: 600; }
@container requests (min-width: 720px) {
  .reception-records-summary:only-child { grid-template-columns: minmax(0, 42%) minmax(0, 1fr) auto; }
  .reception-records-summary:only-child .reception-records-slot { grid-area: 1 / 2; }
  .reception-records-summary:only-child .reception-records-row-foot { grid-area: 1 / 2 / span 2; }
  .reception-records-summary:only-child .reception-records-slot + .reception-records-row-foot { grid-row: 2; }
  .reception-records-summary:only-child > button { grid-area: 1 / 3 / span 2; }
  .reception-records-row:has(.reception-records-details) { grid-template-columns: minmax(0, 44%) minmax(0, 1fr); gap: 18px; }
  .reception-records-row:has(.reception-records-details) .reception-records-summary > button { grid-area: auto / 1; justify-self: start; margin-top: 6px; }
}
@container requests (max-width: 520px) {
  .reception-records-filters { gap: 6px; }
  .reception-records-chip { padding-inline: 5px; min-height: var(--records-height, 40px); }
  .reception-records-row { padding: 10px 12px; gap: 8px; }
  .reception-records-received { margin-inline-start: auto; }
  .reception-records-summary { gap: 4px 8px; }
  .reception-records-summary > :not(button, .reception-records-row-foot) { grid-column: 1 / -1; }
  .reception-records-summary > button { grid-area: auto / 2; font-size: 12px; padding-inline: 8px; }
  .reception-records-answer { grid-template-columns: minmax(0, 1fr); gap: 2px; }
}
`;

export const mountReceptionRecordsPanel = (
  opts: ReceptionRecordsPanelOptions,
): ReceptionRecordsPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountReceptionRecordsPanel: no document available - pass opts.document for non-browser environments',
    );
  }
  const now = opts.now ?? (() => Date.now());
  const root = doc.createElement('div');
  root.setAttribute(RECEPTION_RECORDS_ROOT_ATTR, '');
  opts.host.appendChild(root);

  const emptyModel = buildReceptionRecordsModel({
    records: [],
    truncated: false,
    kind: 'all',
    outcome: 'all',
    now: now(),
  });

  const scroller = () => root.closest?.<HTMLElement>('[data-recued-webclient-content]');
  let kind: ReceptionRecordsKindFilter = opts.position?.kind ?? 'all';
  let outcome: ReceptionRecordsOutcomeFilter = opts.position?.outcome ?? 'all';
  let restoreTop = opts.position?.scrollTop;
  const origins = new Map<string, number>();
  // The records the owner opened, by id. Kept across a filter change, so a record still listed
  // stays open; never written anywhere else.
  const details = new Map<string, RecordDetails>();
  let model: ReceptionRecordsModel = emptyModel;
  let loading = true;
  let error: string | null = null;
  let retrying = false;
  let disposed = false;
  // ⚠ Generation guard — filter clicks can land while an earlier fetch is in flight, and the
  // slower response must not paint over the newer filter's answer.
  let generation = 0;

  type FilterFocus =
    | { axis: 'kind'; value: ReceptionRecordsKindFilter }
    | { axis: 'outcome'; value: ReceptionRecordsOutcomeFilter };

  const filterButton = (focus: FilterFocus): HTMLButtonElement | null => {
    // The compact unit-test DOM intentionally does not parse `innerHTML`; production browsers
    // do. Keeping this lookup optional lets the string-rendering tests exercise the same path.
    const querySelector = (
      root as HTMLElement & {
        querySelector?: <T extends Element>(selectors: string) => T | null;
      }
    ).querySelector;
    if (typeof querySelector !== 'function') return null;
    const attr = focus.axis === 'kind'
      ? RECEPTION_RECORDS_KIND_ATTR
      : RECEPTION_RECORDS_OUTCOME_ATTR;
    return querySelector.call(
      root,
      `[${attr}="${focus.value}"]`,
    ) as HTMLButtonElement | null;
  };

  const ownsFilterFocus = (focus: FilterFocus): boolean => {
    const activeElement = (doc as Document & { activeElement?: Element | null }).activeElement;
    return activeElement != null && activeElement === filterButton(focus);
  };

  const restoreFilterFocus = (focus: FilterFocus | null): void => {
    if (focus === null) return;
    filterButton(focus)?.focus?.({ preventScroll: true });
  };

  const retryButton = (): HTMLButtonElement | null => {
    const querySelector = (
      root as HTMLElement & {
        querySelector?: <T extends Element>(selectors: string) => T | null;
      }
    ).querySelector;
    if (typeof querySelector !== 'function') return null;
    return querySelector.call(
      root,
      `[${RECEPTION_RECORDS_RETRY_ATTR}]`,
    ) as HTMLButtonElement | null;
  };

  const ownsRetryFocus = (): boolean => {
    const activeElement = (doc as Document & { activeElement?: Element | null }).activeElement;
    return activeElement != null && activeElement === retryButton();
  };

  /** A row's details button, so a re-render that replaced it can hand focus back. */
  const detailsButton = (record_id: string): HTMLButtonElement | null => {
    const querySelector = (
      root as HTMLElement & {
        querySelector?: <T extends Element>(selectors: string) => T | null;
      }
    ).querySelector;
    if (typeof querySelector !== 'function') return null;
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(record_id)
      : record_id.replace(/["\\]/g, '\\$&');
    return querySelector.call(
      root,
      `[${RECEPTION_RECORDS_DETAILS_TOGGLE_ATTR}="${escaped}"]`,
    ) as HTMLButtonElement | null;
  };

  const ownsDetailsFocus = (record_id: string): boolean => {
    const activeElement = (doc as Document & { activeElement?: Element | null }).activeElement;
    return activeElement != null && activeElement === detailsButton(record_id);
  };

  // Opening one record repaints its neighbors too. Keep the control the owner
  // is using now, including a different record's reply link, through that paint.
  // A detail Retry remains the focus owner while pending and returns to the
  // same record's disclosure once the retry succeeds.
  const rememberFocus = (): { attr: string; value: string } | { reply: string } | null => {
    const active = doc.activeElement as HTMLElement | null | undefined;
    if (active == null || typeof root.contains !== 'function' || !root.contains(active)) return null;
    for (const attr of [RECEPTION_RECORDS_KIND_ATTR, RECEPTION_RECORDS_OUTCOME_ATTR, RECEPTION_RECORDS_RETRY_ATTR,
      RECEPTION_RECORDS_DETAILS_TOGGLE_ATTR, RECEPTION_RECORDS_DETAILS_RETRY_ATTR, ATTACHMENT_PREVIEW_ATTR]) {
      const value = active.getAttribute?.(attr);
      if (value != null) return { attr, value };
    }
    if (active.tagName === 'A') {
      const reply = active.closest?.(`[${RECEPTION_RECORDS_DETAILS_ATTR}]`)?.getAttribute(RECEPTION_RECORDS_DETAILS_ATTR);
      if (reply != null) return { reply };
    }
    return null;
  };

  const restoreFocus = (focus: ReturnType<typeof rememberFocus>): void => {
    if (focus === null || typeof root.querySelector !== 'function') return;
    const value = 'reply' in focus ? focus.reply : focus.value;
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&');
    const selector = 'reply' in focus ? `[${RECEPTION_RECORDS_DETAILS_ATTR}="${escaped}"] a[href]` : `[${focus.attr}="${escaped}"]`;
    const candidate = root.querySelector<HTMLElement>(selector)
      ?? ('attr' in focus && focus.attr === RECEPTION_RECORDS_DETAILS_RETRY_ATTR ? detailsButton(focus.value) : null);
    candidate?.focus?.({ preventScroll: true });
    candidate?.scrollIntoView?.({ block: 'nearest' });
  };

  const render = (
    focus: FilterFocus | null = null,
    focusRetry = false,
  ): void => {
    if (disposed) return;
    const focused = rememberFocus();
    const summary = loading
      ? 'Loading records...'
      : model.total === 0
        ? ''
        : `${String(model.total)} shown, ${String(model.waiting_count)} waiting`;
    const errorRole = retrying ? 'status' : 'alert';
    const retryStateAttrs = retrying
      ? ' aria-disabled="true" aria-busy="true"'
      : '';
    const retryLabel = retrying ? 'Retrying…' : 'Retry';
    const errorBlock =
      error !== null
        ? `<div class="reception-records-error" role="${errorRole}" ${RECEPTION_RECORDS_ERROR_ATTR}>${escapeHtml(error)} <button type="button" class="reception-records-action" ${RECEPTION_RECORDS_RETRY_ATTR}${retryStateAttrs}>${renderActionLabel('refresh', retryLabel)}</button></div>`
        : '';
    // ⛔ Truncation is SURFACED, never swallowed — on a reception list "I see all of them" has
    // to be either true or visibly false (contract note on `truncated`).
    const truncatedBlock = model.truncated
      ? `<p class="reception-records-note" ${RECEPTION_RECORDS_TRUNCATED_ATTR}>More records exist than are shown. Narrow the filters to see the rest.</p>`
      : '';
    let body: string;
    if (loading) {
      body = '';
    } else if (error !== null && model.total === 0) {
      // ⛔ NEVER the empty copy on a failed load. "No reception records yet" and "I could not
      // ask" are opposite claims, and the owner acts on the first one. The error block above is
      // the whole message. (A refresh that fails while rows are already shown keeps them — the
      // banner says the reload failed, the rows are still the last truth we had.)
      body = '';
    } else if (model.total === 0) {
      const copy =
        model.empty_reason === 'filtered_out'
          ? 'No records match what you picked.'
          : 'No reception records yet. Bookings and intake submissions appear here as they arrive.';
      body = `<p class="reception-records-note" ${RECEPTION_RECORDS_EMPTY_ATTR}>${escapeHtml(copy)}</p>`;
    } else {
      body = `<ul class="reception-records-list">${model.rows.map((row) => renderRow(row, details.get(row.record_id))).join('')}</ul>`;
    }
    // Injected per render like the inbox panel does — `innerHTML` replaces the whole subtree,
    // so the style element has to be part of it.
    root.innerHTML = `
      <style>${RECEPTION_RECORDS_STYLES}</style>
      <div class="reception-records-shell">
        <div class="reception-records-toolbar">
          ${renderFilters(kind, outcome)}
          <p class="reception-records-note" role="status">${escapeHtml(summary)}</p>
        </div>
        ${errorBlock}
        ${truncatedBlock}
        ${body}
        ${!loading && model.waiting_count ? `<p class="reception-records-intro">${escapeHtml(RECEPTION_RECORDS_WAITING_HINT)}</p>` : ''}
      </div>
    `;
    restoreFocus(focused);
    restoreFilterFocus(focus);
    if (focusRetry) retryButton()?.focus?.({ preventScroll: true });
  };

  let loadedKind = kind;
  let loadedOutcome = outcome;
  const load = async (
    focus: FilterFocus | null = null,
    retryFocus = false,
  ): Promise<void> => {
    const mine = ++generation;
    const retryOwned = retryFocus && ownsRetryFocus();
    if (focus || kind !== loadedKind || outcome !== loadedOutcome) {
      // A failed change of filters must never present the previous filter's rows.
      model = emptyModel;
      restoreTop = undefined;
      origins.clear();
    }
    loading = true;
    if (retryFocus) retrying = true;
    else {
      retrying = false;
      error = null;
    }
    // A filter action replaces its own button in the loading paint. Restore that exact control
    // immediately, then only carry focus through the async result if the replacement still owns
    // it; a user who moves elsewhere while waiting must not have focus stolen back.
    render(focus, retryOwned);
    try {
      const result: ReceptionRecordListResult = await opts.conn(
        'reception.record.list',
        receptionRecordsListInput({ kind, outcome }),
      );
      if (disposed || mine !== generation) return;
      const records: ReadonlyArray<ReceptionRecordSummary> = result.records;
      model = buildReceptionRecordsModel({
        records,
        truncated: result.truncated,
        kind,
        outcome,
        now: now(),
      });
      loadedKind = kind;
      loadedOutcome = outcome;
      const listed = new Set(records.map(record => record.record_id));
      for (const id of details.keys()) {
        if (!listed.has(id)) {
          details.delete(id);
          origins.delete(id);
        }
      }
      const retryStillOwned = retryOwned && ownsRetryFocus();
      loading = false;
      retrying = false;
      error = null;
      render(
        retryStillOwned
          ? { axis: 'kind', value: kind }
          : focus !== null && ownsFilterFocus(focus)
            ? focus
            : null,
      );
      const pane = scroller();
      if (pane && restoreTop && !focus && !retryOwned) pane.scrollTop = restoreTop;
      restoreTop = undefined;
    } catch (err) {
      if (disposed || mine !== generation) return;
      const retryStillOwned = retryOwned && ownsRetryFocus();
      loading = false;
      retrying = false;
      error = errMessage(err);
      render(
        focus !== null && ownsFilterFocus(focus) ? focus : null,
        retryStillOwned,
      );
    }
  };

  /** Open one record. Asked once; a second click while it is opening does nothing. */
  const openDetails = async (record_id: string, retrying = false): Promise<void> => {
    if (disposed) return;
    const current = details.get(record_id);
    if (current?.state === 'loading' || current?.state === 'open') return;
    const hadFocus = ownsDetailsFocus(record_id);
    const pane = scroller();
    if (!retrying && pane) origins.set(record_id, pane.scrollTop);
    const opening: RecordDetails = { state: 'loading', retrying };
    details.set(record_id, opening);
    render();
    if (hadFocus) detailsButton(record_id)?.focus?.({ preventScroll: true });
    let next: RecordDetails;
    try {
      const result = await opts.conn('reception.record.open', { record_id });
      next = { state: 'open', result };
    } catch (err) {
      next = { state: 'error', message: openFailureCopy(err) };
    }
    // Hidden or disposed while it was opening: drop the answer, never paint it.
    if (disposed || details.get(record_id) !== opening) return;
    const active = doc.activeElement;
    const stillFocused = ownsDetailsFocus(record_id)
      || active?.getAttribute?.(RECEPTION_RECORDS_DETAILS_RETRY_ATTR) === record_id;
    details.set(record_id, next);
    render();
    if (stillFocused) {
      const row = detailsButton(record_id)?.closest<HTMLElement>(`[${RECEPTION_RECORDS_ROW_ATTR}]`);
      if (row) {
        // Keep a short disclosure together. For long answers, start with
        // the selected summary and its first field instead of the last one.
        const compact = row.clientWidth < 520 || row.offsetHeight > (pane?.clientHeight ?? 0) - 60;
        row.scrollIntoView({ block: compact ? 'start' : 'nearest' });
      }
    }
  };

  const closeDetails = (record_id: string): void => {
    if (!details.has(record_id)) return;
    const hadFocus = ownsDetailsFocus(record_id);
    const top = origins.get(record_id);
    details.delete(record_id);
    origins.delete(record_id);
    render();
    if (hadFocus) {
      const pane = scroller();
      if (pane && top !== undefined) pane.scrollTop = top;
      detailsButton(record_id)?.closest('li')?.scrollIntoView({ block: 'nearest' });
    }
  };

  const onClick = (ev: Event): void => {
    const origin = ev.target as HTMLElement | null;
    const target = origin?.closest?.('button') ?? origin;
    if (target === null || typeof target.getAttribute !== 'function') return;
    target.focus?.({ preventScroll: true });
    const toggleId = target.getAttribute(RECEPTION_RECORDS_DETAILS_TOGGLE_ATTR);
    if (toggleId !== null) {
      if (details.has(toggleId)) closeDetails(toggleId);
      else void openDetails(toggleId);
      return;
    }
    const retryId = target.getAttribute(RECEPTION_RECORDS_DETAILS_RETRY_ATTR);
    if (retryId !== null) {
      if (details.get(retryId)?.state === 'loading') return;
      void openDetails(retryId, true);
      return;
    }
    const recordId = target.getAttribute(ATTACHMENT_PREVIEW_ATTR);
    if (recordId !== null) {
      const state = details.get(recordId);
      const file = state?.state === 'open' ? state.result.attachment : undefined;
      if (file) {
        void openFilePreview(doc, {
          record_id: file.file_id, filename: file.filename,
          ...(file.selection_revision ? { selection_revision: file.selection_revision } : {}),
        }, {
          preview: args => opts.conn('data.file.attachments.preview', args),
          read: args => opts.conn('data.file.read', args),
        });
      }
      return;
    }
    const nextKind = target.getAttribute(RECEPTION_RECORDS_KIND_ATTR);
    if (nextKind !== null) {
      kind = nextKind as ReceptionRecordsKindFilter;
      void load({ axis: 'kind', value: kind });
      return;
    }
    const nextOutcome = target.getAttribute(RECEPTION_RECORDS_OUTCOME_ATTR);
    if (nextOutcome !== null) {
      outcome = nextOutcome as ReceptionRecordsOutcomeFilter;
      void load({ axis: 'outcome', value: outcome });
      return;
    }
    if (target.getAttribute(RECEPTION_RECORDS_RETRY_ATTR) !== null) {
      if (loading) return;
      void load(null, true);
    }
  };

  root.addEventListener('click', onClick);
  void load();

  return {
    getState: () => ({ kind, outcome, model, loading, error }),
    refresh: () => load(),
    setKind: (next) => {
      kind = next;
      return load();
    },
    setOutcome: (next) => {
      outcome = next;
      return load();
    },
    openDetails,
    closeDetails,
    dispose: () => {
      if (disposed) return;
      if (opts.position) {
        opts.position.kind = kind;
        opts.position.outcome = outcome;
        opts.position.scrollTop = restoreTop ?? scroller()?.scrollTop ?? 0;
      }
      disposed = true;
      details.clear();
      root.removeEventListener('click', onClick);
      root.remove();
    },
  };
};
