/** D-173 P6 - Reception Inbox DOM mount.
 *
 *  A thin PWA panel: renders server-projected inbox items, sends approve /
 *  reject rpc requests, and refreshes on `reception_inbox` broadcasts. The
 *  renderer uses DOM nodes (`createElement` + `clearChildren`) throughout.
 */

import {
  calendarWallClockCandidates,
  type Conn,
  type FileLifecyclePreview,
  type InboxItem,
  type ReceptionInboxRemoveResult,
  type ReceptionInboxView,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { RefPicker, renderActionLabel, type IconName, formatClientDateTime } from '@recued/ui-shared';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { openFilePreview } from '../files/file-preview.js';
import { focusListTarget, readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { mountIntakeDetailsInbox, type IntakeDetailsInboxMethod } from './intake-details-inbox.js';
import {
  buildReceptionInboxApproveDispatch,
  buildReceptionInboxListDispatch,
  buildReceptionInboxModel,
  buildReceptionInboxRejectDispatch,
  isReceptionDestinationPickerField,
  mapSourceRegistrationsToDestinationOptions,
  resolveReceptionDestinationEdit,
  resolveReceptionInboxApproveResultCopy,
  resolveReceptionInboxErrorCopy,
  type ReceptionInboxDetailModel,
  type ReceptionInboxFieldModel,
  type ReceptionInboxFixedRow,
  type ReceptionInboxModel,
} from './inbox-model.js';

/** The broadcast kind this panel subscribes to (D-173 Reception Inbox
 *  review-then-approve queue). Exposed as a const so the panel's own test can
 *  assert it's in `WEBCLIENT_DEFAULT_SUBSCRIPTIONS` — the server fans only the
 *  kinds each client names (D-169 TR-10), so an un-listed kind would make this
 *  panel's listener silently never fire. Single source of truth: the panel
 *  subscribes off this list. Mirrors `RECEPTION_PAGE_SHELL_BROADCAST_KINDS`. */
export const RECEPTION_INBOX_BROADCAST_KINDS = ['reception_inbox'] as const;

/** D-177 N.14 — the "Approve & allow for this form" button (rendered only
 *  when the server projected a real offer off the hold's ask). */
export const RECEPTION_INBOX_ALLOW_BUTTON_ATTR =
  'data-recued-reception-inbox-allow';
/** Stable row/detail ownership markers used to carry keyboard focus across
 *  the panel's full-DOM repaints. */
export const RECEPTION_INBOX_ROW_ATTR =
  'data-recued-reception-inbox-row';
export const RECEPTION_INBOX_HEADING_ATTR =
  'data-recued-reception-inbox-heading';
export const RECEPTION_INBOX_DETAIL_HEADING_ATTR =
  'data-recued-reception-inbox-detail-heading';
export const RECEPTION_INBOX_DECISION_ATTR =
  'data-recued-reception-inbox-decision';
export const RECEPTION_INBOX_REFRESH_ATTR =
  'data-recued-reception-inbox-refresh';
export const RECEPTION_INBOX_VIEW_ATTR =
  'data-recued-reception-inbox-view';
/** A failed destination Source-registry read, scoped to the field whose
 *  picker needs it. */
export const RECEPTION_INBOX_DESTINATION_ERROR_ATTR =
  'data-recued-reception-inbox-destination-error';
/** Retry a failed destination Source-registry read. */
export const RECEPTION_INBOX_DESTINATION_RETRY_ATTR =
  'data-recued-reception-inbox-destination-retry';
const RECEPTION_INBOX_FIELD_ATTR =
  'data-recued-reception-inbox-field';
const RECEPTION_INBOX_REASON_ATTR =
  'data-recued-reception-inbox-reason';
const RECEPTION_INBOX_ACKNOWLEDGE_ATTR =
  'data-recued-reception-inbox-acknowledge';
/** D-177 N.14 — allow never combines with edits (the server refuses; the
 *  client explains instead of silently dropping the edits). */
export const RECEPTION_INBOX_ALLOW_WITH_EDITS_COPY =
  "Undo your changes first. If you change something, Recued cannot trust this form from now on.";

/** Render the allow offer's bounds ("24 h / 20 uses"; days past 48 h). */
const formatAllowBounds = (offer: { ttl_ms: number; max_uses: number }): string => {
  const hours = Math.round(offer.ttl_ms / 3_600_000);
  const span = hours >= 48 ? `${Math.round(hours / 24)} d` : `${hours} h`;
  return `${span} / ${offer.max_uses} uses`;
};

export type ReceptionInboxConn = Conn<
  Pick<
    ServerRpcRegistry,
    | 'reception.inbox.list'
    | 'reception.inbox.approve'
    | 'reception.inbox.reject'
    | IntakeDetailsInboxMethod
    // D-173 D10 (2026-11-28) — keep a turned-away request; export them all; and the setting that clears
    // them (`reception.inbox.auto_cleanup_days`), read only when the owner opens it.
    | 'reception.inbox.keep'
    | 'reception.inbox.export'
    | 'server.getConfigSchema'
    | 'server.setConfigField'
    // 2026-11-28 — remove one turned-away request; a drop's file in Data → Files goes through Data → Files'
    // own delete (its check of what uses the file, then the delete), only when the owner chooses it.
    | 'reception.inbox.remove'
    | 'data.file.usage'
    | 'data.file.mutate'
    | 'data.file.attachments.preview'
    | 'data.file.read'
    // D-174 ref-picker — the held-op "Destination" field resolves its
    // options from the work-entity Source registry (no new rpc).
    | 'work_entity.source.list'
  >
>;

/** D-173 D10 (2026-11-28) — the turned-away requests' controls: keep one, export them all, and when to
 *  clear them. */
export const RECEPTION_INBOX_KEEP_ATTR = 'data-recued-reception-inbox-keep';
export const RECEPTION_INBOX_EXPORT_ATTR = 'data-recued-reception-inbox-export';
export const RECEPTION_INBOX_CLEANUP_ATTR = 'data-recued-reception-inbox-cleanup';
/** 2026-11-28 — Remove on a turned-away request: `start`, then `with-file` / `request-only` / `cancel`. */
export const RECEPTION_INBOX_REMOVE_ATTR = 'data-recued-reception-inbox-remove';
const CLEANUP_DAYS_KEY = 'reception.inbox.auto_cleanup_days';
const WORKSPACE_ATTR = 'data-recued-reception-inbox-workspace';
const BACK_ATTR = 'data-recued-reception-inbox-back';
const DECISION_OPTION_ATTR = 'data-recued-reception-inbox-option';

export interface ReceptionInboxPanelOptions {
  host: HTMLElement;
  conn: ReceptionInboxConn;
  subscribe?: BroadcastSubscriber['on'];
  document?: Document;
  now?: () => number;
  /** The panel is reusable below either a route h1 or a settings h2. */
  headingLevel?: 2 | 3;
  initialTargetId?: string;
  /** The routed inbox shares the shell's scrollbar for its queue and review. */
  pageScrollRoot?: HTMLElement;
}

export interface ReceptionInboxPanelMount {
  getState(): {
    view: ReceptionInboxView;
    items: ReadonlyArray<InboxItem>;
    selected_hold_id: string | null;
    loading: boolean;
    in_flight: boolean;
    error: string | null;
  };
  refresh(view?: ReceptionInboxView): Promise<void>;
  hasInFlightWork(): boolean;
  select(holdId: string): void;
  dispose(): void;
}

interface InternalState {
  view: ReceptionInboxView;
  items: ReadonlyArray<InboxItem>;
  selected_hold_id: string | null;
  loading: boolean;
  in_flight: boolean;
  error: string | null;
  acknowledge_risk: boolean;
}

type ReceptionInboxDecisionAction = 'approve' | 'approve-allow' | 'reject';

interface ReceptionInboxDecisionFocus {
  readonly hold_id: string;
  readonly action: ReceptionInboxDecisionAction;
}

interface ReceptionInboxControlDraft {
  readonly value: string;
  readonly checked: boolean;
}

interface ReceptionInboxDecisionDraft {
  readonly fields: ReadonlyMap<string, ReceptionInboxControlDraft>;
  readonly reason: string;
  readonly reasonOpen: boolean;
  readonly allowOpen: boolean;
}

interface ReceptionInboxDraftFocus {
  readonly hold_id: string;
  readonly field_key: string | null;
  readonly reason: boolean;
  readonly selection_start: number | null;
  readonly selection_end: number | null;
}

interface ReceptionInboxDestinationFocus {
  readonly hold_id: string;
  readonly field_key: string;
}

interface ReceptionInboxDestinationQueryDraft
  extends ReceptionInboxDestinationFocus {
  readonly query: string | null;
  readonly selection_start: number | null;
  readonly selection_end: number | null;
}

const errMessage = (err: unknown): string => resolveReceptionInboxErrorCopy(err);

export const RECEPTION_INBOX_STYLES = `
.reception-inbox-shell {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  color: var(--fg);
  box-shadow: 0 1px 2px rgba(24, 24, 27, 0.04), 0 14px 36px rgba(24, 24, 27, 0.045);
}
.reception-inbox-shell *,
.reception-inbox-shell *::before,
.reception-inbox-shell *::after {
  box-sizing: border-box;
  min-width: 0;
}
.reception-inbox-head,
.reception-inbox-toolbar,
.reception-inbox-detail-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.reception-inbox-head {
  justify-content: space-between;
  padding: 17px 18px;
  border-bottom: 1px solid var(--border);
  background: linear-gradient(110deg, var(--accent-weak), transparent 48%), var(--surface);
}
.reception-inbox-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.015em;
}
.reception-inbox-visitor-updates {
  padding: 12px 18px;
  border-bottom: 1px solid var(--border);
}
.reception-inbox-visitor-updates :is(h3, h4, h5) {
  margin: 0 0 8px;
}
.reception-inbox-visitor-updates ul {
  padding: 0;
  margin: 0 0 8px;
  list-style: none;
}
.reception-inbox-visitor-updates li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}
.reception-inbox-visitor-updates time {
  color: var(--fg-muted);
  font-size: 12px;
}
.reception-inbox-visitor-text {
  white-space: pre-wrap;
}
.reception-inbox-meta,
.reception-inbox-muted {
  color: var(--fg-muted);
  font-size: 12px;
}
.reception-inbox-body {
  display: grid;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  grid-template-columns: minmax(270px, 0.82fr) minmax(320px, 1.4fr);
  gap: 0;
}
.reception-inbox-list,
.reception-inbox-detail {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  padding: 16px;
}
.reception-inbox-list {
  border-right: 1px solid var(--border);
  background: var(--surface-sunk);
}
.reception-inbox-detail {
  min-width: 0;
  background: var(--surface);
}
.reception-inbox-group + .reception-inbox-group {
  margin-top: 12px;
}
.reception-inbox-group-title {
  margin: 0 0 8px;
  font-size: 11px;
  font-weight: 700;
  color: var(--fg-muted);
  text-transform: uppercase;
  letter-spacing: 0.07em;
}
.reception-inbox-row {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  display: block;
  text-align: left;
  border: 1px solid transparent;
  border-radius: 10px;
  background: var(--surface);
  color: inherit;
  padding: 11px 12px;
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease, box-shadow 140ms ease, transform 140ms ease;
}
.reception-inbox-row + .reception-inbox-row {
  margin-top: 6px;
}
.reception-inbox-row[aria-selected="true"] {
  border-color: var(--accent);
  background: var(--surface);
  box-shadow: inset 3px 0 0 var(--accent), 0 4px 14px rgba(24, 24, 27, 0.07);
}
.reception-inbox-row:hover {
  border-color: var(--border-strong, var(--border));
  transform: translateY(-1px);
}
.reception-inbox-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.reception-inbox-row-title,
.reception-inbox-detail-title {
  display: block;
  font-weight: 650;
  font-size: 13px;
}
.reception-inbox-detail-title {
  margin: 0;
  font-size: 18px;
  letter-spacing: -0.01em;
}
.reception-inbox-row-subtitle,
.reception-inbox-detail-subtitle {
  display: block;
  margin-top: 3px;
  color: var(--fg-muted);
  font-size: 12px;
}
/* D-173 D7 — the overlap count. Since the substrate stopped refusing
   overlapping bookings, this line is what the owner judges capacity on, so it
   must out-rank the muted metadata above it: full foreground rather than the
   muted token, plus a heavier weight. Per the D-174 sheet it earns that WITHOUT
   a new hue — weight + neutrals only, no alarm colour. It is not an error; it
   is a fact the owner might act on, and colouring it red would cry wolf on
   every consecutive booking. */
.reception-inbox-row-overlap,
.reception-inbox-detail-overlap {
  display: block;
  margin-top: 3px;
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
}
/* How many items one approval runs — read before approving, like the overlap
   count, so it carries the same weight; and like it, no alarm colour. */
.reception-inbox-row-covers,
.reception-inbox-detail-covers {
  display: block;
  margin-top: 3px;
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
}
.reception-inbox-history {
  margin-top: 14px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-sunk);
}
.reception-inbox-history-title { margin: 0 0 8px; font-size: 13px; }
.reception-inbox-history ul { margin: 0; padding-left: 18px; }
.reception-inbox-history li { margin-top: 5px; color: var(--fg-muted); font-size: 12px; }
.reception-inbox-chip {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  min-height: 20px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-sunk);
  color: var(--fg-muted);
  font-size: 11px;
  font-weight: 600;
}
.reception-inbox-chip--target {
  /* Neutral surface (D-174 — meaning rides the label, not an amber hue);
     token-based so it adapts to dark mode instead of a fixed light chip. */
  background: var(--surface-sunk);
  color: var(--fg-muted);
}
/* D-173 D10 — the turned-away requests' note and when-to-clear form. */
.reception-inbox-export-note {
  margin: 10px 12px 0;
  font-size: 12px;
  color: var(--fg-muted);
}
.reception-inbox-remove {
  display: grid;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 9px;
  font-size: 13px;
}
.reception-inbox-remove p { margin: 0; }
.reception-inbox-remove .reception-inbox-error { margin: 0; }
.reception-inbox-cleanup {
  display: grid;
  gap: 8px;
  margin: 10px 12px 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 9px;
  font-size: 13px;
}
.reception-inbox-cleanup p { margin: 0; }
.reception-inbox-cleanup label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.reception-inbox-cleanup input[type='number'] {
  width: 6em;
  padding: 5px 7px;
  border: 1px solid var(--border);
  border-radius: 7px;
  font: inherit;
  color: var(--fg);
  background: var(--surface);
}
.reception-inbox-cleanup .reception-inbox-error { margin: 0; }
.reception-inbox-error {
  margin: 10px 12px 0;
  padding: 9px 10px;
  border-radius: 9px;
  background: var(--danger-weak);
  color: var(--danger);
  font-size: 12px;
}
.reception-inbox-empty {
  padding: 16px;
  color: var(--fg-muted);
  font-size: 13px;
}
.reception-inbox-form {
  display: flex;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  flex-direction: column;
  gap: 14px;
  margin-top: 16px;
}
.reception-inbox-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.reception-inbox-field label {
  font-size: 12px;
  font-weight: 600;
}
.reception-inbox-field input,
.reception-inbox-field select,
.reception-inbox-field textarea,
.reception-inbox-reason {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border);
  min-height: 42px;
  border-radius: 9px;
  background: var(--surface-sunk);
  color: inherit;
  font: inherit;
  font-size: 13px;
  padding: 9px 10px;
  transition: border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
}
.reception-inbox-field input:focus,
.reception-inbox-field select:focus,
.reception-inbox-field textarea:focus,
.reception-inbox-reason:focus {
  outline: none;
  border-color: var(--accent);
  background: var(--surface);
  box-shadow: var(--wc-ring);
}
.reception-inbox-field textarea {
  min-height: 92px;
  resize: vertical;
}
.reception-inbox-field .is-masked {
  -webkit-text-security: disc;
}
.reception-inbox-help {
  color: var(--fg-muted);
  font-size: 11px;
}
/* What a request says that has no box: read beside the boxes, so in their
   size and weight; folded, the same rows, smaller. */
.reception-inbox-facts { margin: 14px 0 0; }
.reception-inbox-facts > div {
  display: grid;
  grid-template-columns: minmax(96px, 34%) minmax(0, 1fr);
  gap: 4px 12px;
  padding: 7px 0;
  border-top: 1px solid var(--border);
  font-size: 13px;
}
.reception-inbox-facts dt { color: var(--fg-muted); overflow-wrap: anywhere; }
.reception-inbox-facts dd { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.reception-inbox-technical { margin-top: 16px; color: var(--fg-muted); font-size: 12px; }
.reception-inbox-technical > summary { cursor: pointer; padding: 8px 0; }
.reception-inbox-technical .reception-inbox-facts { margin-top: 0; }
.reception-inbox-technical .reception-inbox-facts > div { font-size: 12px; }
.reception-inbox-destination-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  border-left: 2px solid var(--danger);
  color: var(--danger);
  font-size: 12px;
}
.reception-inbox-attachment {
  margin-top: 12px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-sunk);
}
.reception-inbox-response-summary {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-sunk);
}
.reception-inbox-response-title {
  margin: 0 0 9px;
  color: var(--fg-muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.reception-inbox-response-body {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  line-height: 1.55;
}
.reception-inbox-detail-actions {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.reception-inbox-btn {
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: inherit;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 7px 11px;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;
}
.reception-inbox-btn--icon { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.reception-inbox-btn--icon > svg { flex-shrink: 0; }
.reception-inbox-btn--icon[hidden] { display: none; }
.reception-inbox-btn:hover:not(:disabled):not([aria-disabled="true"]) {
  border-color: var(--border-strong, var(--border));
  background: var(--surface-sunk);
  transform: translateY(-1px);
}
.reception-inbox-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.reception-inbox-btn:disabled,
.reception-inbox-btn[aria-disabled="true"] {
  cursor: not-allowed;
  opacity: 0.55;
}
.reception-inbox-btn--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
}
.reception-inbox-btn--primary:hover:not(:disabled):not([aria-disabled="true"]) {
  border-color: var(--accent);
  background: var(--accent-dim, var(--accent));
}
.reception-inbox-btn--danger {
  color: var(--danger);
  border-color: var(--danger);
}
/* A finger's height on a phone. ⛔ 36px. */
@media (max-width: 640px) {
  .reception-inbox-btn { min-height: 44px; }
}
@media (max-width: 820px) {
  .reception-inbox-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .reception-inbox-list {
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
}
@media (max-width: 560px) {
  .reception-inbox-shell { border-radius: 12px; }
  .reception-inbox-head { align-items: flex-start; padding: 15px 14px; }
  .reception-inbox-toolbar { width: 100%; }
  .reception-inbox-toolbar .reception-inbox-btn { flex: 1 1 auto; }
  .reception-inbox-list,
  .reception-inbox-detail { padding: 13px; }
  .reception-inbox-detail-actions .reception-inbox-btn { flex: 1 1 auto; }
}
@media (prefers-reduced-motion: reduce) {
  .reception-inbox-shell * { transition: none !important; }
}
`;

const clearChildren = (node: HTMLElement): void => {
  while (node.firstChild) node.removeChild(node.firstChild);
};

const appendText = (doc: Document, parent: HTMLElement, text: string): HTMLElement => {
  const span = doc.createElement('span');
  span.textContent = text;
  parent.appendChild(span);
  return span;
};

const makeButton = (
  doc: Document,
  label: string,
  onClick: () => void,
  opts: {
    icon?: IconName;
    primary?: boolean;
    danger?: boolean;
    disabled?: boolean;
    ariaDisabled?: boolean;
    busy?: boolean;
  } = {},
): HTMLButtonElement => {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = [
    'reception-inbox-btn',
    opts.icon !== undefined ? 'reception-inbox-btn--icon' : '',
    opts.primary === true ? 'reception-inbox-btn--primary' : '',
    opts.danger === true ? 'reception-inbox-btn--danger' : '',
  ].filter(Boolean).join(' ');
  if (opts.icon !== undefined) btn.innerHTML = renderActionLabel(opts.icon, label);
  else btn.textContent = label;
  if (opts.disabled === true) btn.disabled = true;
  if (opts.ariaDisabled === true) btn.setAttribute('aria-disabled', 'true');
  if (opts.busy === true) {
    btn.setAttribute('aria-disabled', 'true');
    btn.setAttribute('aria-busy', 'true');
  }
  btn.addEventListener('click', onClick);
  return btn;
};

const appendChip = (
  doc: Document,
  parent: HTMLElement,
  text: string,
  target = false,
): void => {
  const chip = doc.createElement('span');
  chip.className = target
    ? 'reception-inbox-chip reception-inbox-chip--target'
    : 'reception-inbox-chip';
  chip.textContent = text;
  parent.appendChild(chip);
};

/** Values to read, not to change: each by its name. */
const renderFixedRows = (doc: Document, rows: ReadonlyArray<ReceptionInboxFixedRow>): HTMLElement => {
  const list = doc.createElement('dl');
  list.className = 'reception-inbox-facts';
  for (const row of rows) {
    const line = doc.createElement('div');
    const label = doc.createElement('dt');
    label.textContent = row.label;
    const value = doc.createElement('dd');
    value.textContent = row.value;
    line.appendChild(label);
    line.appendChild(value);
    list.appendChild(line);
  }
  return list;
};

const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
};

const parseFieldValue = (
  field: ReceptionInboxFieldModel,
  control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
): unknown => {
  if (field.type === 'boolean') {
    return (control as HTMLInputElement).checked;
  }
  const raw = control.value;
  if (raw.trim() === '' && field.required === false) return undefined;
  switch (field.type) {
    case 'string':
      return raw;
    case 'number': {
      // A needed number left empty is none: `Number('')` is 0, and Approve does not wait for the browser's own check.
      const n = raw.trim() === '' ? NaN : Number(raw);
      if (!Number.isFinite(n)) throw new Error(`${field.label} must be a number.`);
      return n;
    }
    case 'datetime': {
      // ⚠ D-210 audit finding 7 — this used to read:
      //     if (typeof field.value === 'number') return new Date(raw).getTime();
      //     return raw;
      // …so a `datetime` arg that was never PREFILLED (`field.value` undefined)
      // shipped the raw wall-clock STRING, and the server's edit validator demands
      // a finite number — `edit_invalid`, thrown at step 3, BEFORE release. The
      // whole approve failed and the only way through was to clear the field.
      //
      // Live on the one path that reaches it: `reception-approval.json` declares
      // `promised_for_at` as `datetime` and the approval processor never sets it,
      // so "Due" always renders empty. The server-side enforcement added by
      // `2dd38779c` says it "mirrors what the webclient already enforces … rather
      // than inventing a second rule set. Two rule sets would let the two surfaces
      // disagree about what a valid edit is." They disagreed here, and the `/ask`
      // landing path (which coerces properly) did not — so the owner's two
      // surfaces behaved differently on the same field.
      //
      // The type, not the prefill, decides the coercion.
      //
      // 2026-12-26 — in the zone the box shows, never this device's: read as `new Date(raw)`, a box that shows Greenwich's
      // time moved an appointment by the hours between the two on every change. Of an hour the clocks repeat, the first.
      if (!Number.isFinite(new Date(raw).getTime())) throw new Error(`${field.label} has to be a date and a time.`);
      const [at] = calendarWallClockCandidates(raw, field.time_zone ?? 'UTC');
      if (at === undefined) throw new Error(`${field.label}: the clocks go forward then, and that time does not exist. Pick another one.`);
      return at;
    }
    case 'json':
      try {
        return JSON.parse(raw);
      } catch {
        throw new Error(`${field.label} must be valid JSON.`);
      }
  }
};

const renderFieldControl = (
  doc: Document,
  field: ReceptionInboxFieldModel,
): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement => {
  if (field.input_kind === 'textarea') {
    const textarea = doc.createElement('textarea');
    textarea.value = field.value_text;
    return textarea;
  }
  if (field.input_kind === 'select') {
    const select = doc.createElement('select');
    select.required = field.required;
    const empty = doc.createElement('option');
    empty.value = '';
    // The destination options_source (reception_destination_sources) is
    // resolved upstream as a live ref-picker (renderDestinationPickerShell),
    // so it never reaches here. This select is the generic fallback for any
    // OTHER options_source without a client-side resolver: it renders a clear
    // "unavailable" label (and stays disabled) rather than an empty dropdown.
    empty.textContent =
      field.options_source !== null
        ? `Recued cannot offer choices here: ${field.options_source}`
        : 'Select';
    select.appendChild(empty);
    select.value = typeof field.value === 'string' ? field.value : '';
    return select;
  }
  const input = doc.createElement('input');
  input.type = field.input_kind;
  input.required = field.required;
  if (field.type === 'boolean') {
    input.checked = field.value === true;
  } else {
    input.value = field.value_text;
  }
  if (field.type === 'number') {
    if (field.validation?.min !== undefined) input.min = String(field.validation.min);
    if (field.validation?.max !== undefined) input.max = String(field.validation.max);
  }
  if (field.validation?.pattern !== undefined) input.pattern = field.validation.pattern;
  return input;
};

const applyPrivacyMask = (
  control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  field: ReceptionInboxFieldModel,
): void => {
  if (!field.masked) return;
  control.classList.add('is-masked');
  control.addEventListener('focus', () => control.classList.remove('is-masked'));
  control.addEventListener('blur', () => control.classList.add('is-masked'));
};

export const mountReceptionInboxPanel = (
  opts: ReceptionInboxPanelOptions,
): ReceptionInboxPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountReceptionInboxPanel: no document available - pass opts.document for non-browser environments',
    );
  }
  const now = opts.now ?? (() => Date.now());
  const titleTag = opts.headingLevel === 2 ? 'h2' : 'h3';
  const sectionHeadingTag = opts.headingLevel === 2 ? 'h3' : 'h4';
  const detailSubheadingTag = opts.headingLevel === 2 ? 'h4' : 'h5';
  const visitorUpdates = mountIntakeDetailsInbox(doc, opts.conn, sectionHeadingTag);
  const root = doc.createElement('div');
  root.setAttribute('data-recued-reception-inbox', '');
  opts.host.appendChild(root);
  const pageScrollRoot = opts.pageScrollRoot;
  const narrowPage = pageScrollRoot ? doc.defaultView?.matchMedia?.('(max-width: 820px)') : undefined;
  let queueScroll: ListScrollPosition | undefined;
  const isReviewOpen = (): boolean => root.getAttribute(WORKSPACE_ATTR) === 'review';
  const setReviewOpen = (open: boolean): void => {
    if (pageScrollRoot) root.setAttribute(WORKSPACE_ATTR, open ? 'review' : 'queue');
  };
  setReviewOpen(false);

  let state: InternalState = {
    view: 'open',
    items: [],
    selected_hold_id: null,
    loading: true,
    in_flight: false,
    error: null,
    acknowledge_risk: false,
  };
  let targetToSelect = opts.initialTargetId;
  let disposed = false;
  let loadGeneration = 0;
  let currentModel: ReceptionInboxModel = buildReceptionInboxModel({
    items: [],
    view: 'open',
    selected_hold_id: null,
    now: now(),
  });

  // ── Destination ref-picker (D-174) ──────────────────────────────────
  // The held-op "Destination" field (`options_source:
  // reception_destination_sources`) renders as the shared name→id combobox
  // instead of the old "Picker unavailable" stub. Options come from the
  // work-entity Source registry, loaded lazily the first time a destination
  // field shows. Pickers are EPHEMERAL — `render()` rebuilds the whole DOM
  // tree, so the prior paint's handles are torn down and re-attached each
  // render; the committed pick lives in `pickerValues` (the source of truth),
  // keyed by field, reset when the selected hold changes.
  let destinationOptions: ReadonlyArray<RefPicker.RefPickerOption> | null = null;
  let destinationLoad: 'idle' | 'loading' | 'loaded' | 'error' = 'idle';
  let destinationError: string | null = null;
  let destinationPickers = new Map<string, RefPicker.RefPickerHandle>();
  let pendingDestinationFocus: ReceptionInboxDestinationFocus | null = null;
  let destinationQueryDraft: ReceptionInboxDestinationQueryDraft | null = null;
  let pickerHold: string | null = null;
  let pickerValues = new Map<string, string>();
  // A row activation transfers focus into the newly-selected detail. Once the
  // heading owns focus, later full-DOM repaints (refresh/source hydration)
  // restore that ownership without scrolling the viewport again.
  let pendingDetailFocusHoldId: string | null = null;
  // A successful approve/reject removes the selected row. Retain that action
  // ownership through the in-flight repaints so the authoritative refresh can
  // advance focus to its next visible neighbor (or the inbox heading at empty).
  let pendingDecisionFocus: ReceptionInboxDecisionFocus | null = null;
  let pendingDecisionRetryFocus: ReceptionInboxDecisionFocus | null = null;
  let pendingDecisionSettlement: ReceptionInboxDecisionFocus | null = null;
  let pendingInboxHeadingFocus = false;
  let pendingRefreshFocus = false;
  let viewFocusOwner: ReceptionInboxView | null = null;
  let pendingViewSwitch: ReceptionInboxView | null = null;
  const decisionDrafts = new Map<string, ReceptionInboxDecisionDraft>();
  let renderedDraftHoldId: string | null = null;

  const queueRow = (holdId: string): HTMLElement | null =>
    root.querySelector<HTMLElement>(`[${RECEPTION_INBOX_ROW_ATTR}="${CSS.escape(holdId)}"]`);
  const returnToQueue = (): void => {
    if (!pageScrollRoot) return;
    const position = queueScroll;
    queueScroll = undefined;
    setReviewOpen(false);
    render();
    restoreListScroll(pageScrollRoot, position);
    const row = state.selected_hold_id === null ? null : queueRow(state.selected_hold_id);
    if (focusListTarget(row)) {
      if (position === undefined) row?.scrollIntoView?.({ block: 'nearest' });
    } else {
      const heading = root.querySelector<HTMLElement>(`[${RECEPTION_INBOX_HEADING_ATTR}]`);
      heading?.setAttribute('tabindex', '-1');
      focusListTarget(heading);
    }
  };

  const decisionOwnsFocus = (decision: ReceptionInboxDecisionFocus): boolean =>
    renderedDraftHoldId === decision.hold_id
    && (doc.activeElement as HTMLElement | null | undefined)?.getAttribute?.(
      RECEPTION_INBOX_DECISION_ATTR,
    ) === decision.action;

  const visibleHoldIds = (): string[] =>
    currentModel.groups.flatMap((group) =>
      group.rows.map((row) => row.hold_id),
    );

  const nextSurvivingHoldId = (
    removedId: string,
    nextItems: ReadonlyArray<InboxItem>,
  ): string | null => {
    const priorIds = visibleHoldIds();
    const priorIndex = priorIds.indexOf(removedId);
    if (priorIndex < 0) return nextItems[0]?.hold_id ?? null;
    const live = new Set(nextItems.map((item) => item.hold_id));
    return priorIds
      .slice(priorIndex + 1)
      .find((id) => live.has(id))
      ?? priorIds
        .slice(0, priorIndex)
        .reverse()
        .find((id) => live.has(id))
      ?? nextItems[0]?.hold_id
      ?? null;
  };

  const resolveDestinationLabel = (id: string): string =>
    destinationOptions?.find((option) => option.id === id)?.label ?? id;

  const destinationSearch = (
    query: string,
  ): Promise<readonly RefPicker.RefPickerOption[]> =>
    Promise.resolve(RefPicker.filterRefOptions(destinationOptions ?? [], query));

  const destinationPickerConfig = (
    field: ReceptionInboxFieldModel,
  ): RefPicker.RefPickerRenderConfig => ({
    pickerId: `reception-inbox-dest-${field.key}`,
    placeholder:
      destinationLoad === 'loading' ? 'Loading where it can go…' : 'Search where it can go',
    ariaLabel: field.label,
    emptyText:
      destinationLoad === 'loading'
        ? 'Loading where it can go…'
        : 'Nothing matches.',
  });

  const destinationSeed = (
    field: ReceptionInboxFieldModel,
  ): RefPicker.RefPickerSelection | null => {
    const staged = pickerValues.get(field.key);
    const id =
      staged ?? (typeof field.value === 'string' ? field.value : '');
    if (id === '') return null;
    return { id, label: resolveDestinationLabel(id) };
  };

  const ensureDestinationOptions = (explicitRetry = false): boolean => {
    if (
      destinationLoad === 'loading'
      || destinationLoad === 'loaded'
      || (destinationLoad === 'error' && !explicitRetry)
    ) return false;
    destinationLoad = 'loading';
    void (async () => {
      try {
        const result = await opts.conn('work_entity.source.list');
        if (disposed) return;
        destinationOptions = mapSourceRegistrationsToDestinationOptions(result.sources);
        destinationLoad = 'loaded';
        destinationError = null;
        render();
      } catch (error) {
        if (disposed) return;
        destinationError = errMessage(error);
        destinationLoad = 'error';
        render();
      }
    })();
    return true;
  };

  /** Render the picker shell into a field wrap (the host's static markup);
   *  `attachDestinationPickers` wires it after the paint. */
  const renderDestinationPickerShell = (
    wrap: HTMLElement,
    field: ReceptionInboxFieldModel,
  ): void => {
    const container = doc.createElement('div');
    container.setAttribute('data-recued-reception-inbox-picker', field.key);
    wrap.appendChild(container);
    if (destinationError !== null) {
      const retrying = destinationLoad === 'loading';
      const failure = doc.createElement('div');
      failure.className = 'reception-inbox-destination-error';
      failure.setAttribute(RECEPTION_INBOX_DESTINATION_ERROR_ATTR, field.key);
      failure.setAttribute('role', retrying ? 'status' : 'alert');
      appendText(
        doc,
        failure,
        `Recued could not load where it can go: ${destinationError}`,
      );
      const retry = makeButton(
        doc,
        retrying ? 'Retrying…' : 'Retry',
        () => {
          if (destinationLoad !== 'error') return;
          const holdId = currentModel.selected?.item.hold_id;
          pendingDestinationFocus =
            holdId !== undefined && doc.activeElement === retry
              ? { hold_id: holdId, field_key: field.key }
              : null;
          if (ensureDestinationOptions(true)) render();
        },
        { busy: retrying, icon: 'refresh' },
      );
      retry.setAttribute(RECEPTION_INBOX_DESTINATION_RETRY_ATTR, field.key);
      failure.appendChild(retry);
      container.appendChild(failure);
      return;
    }
    container.innerHTML = RefPicker.renderRefPicker(
      RefPicker.initialRefPickerState(destinationSeed(field)),
      destinationPickerConfig(field),
    );
  };

  const teardownDestinationPickers = (): void => {
    for (const handle of destinationPickers.values()) {
      try {
        handle.destroy();
      } catch {
        // Isolated teardown.
      }
    }
    destinationPickers.clear();
  };

  const attachDestinationPickers = (
    detail: ReceptionInboxDetailModel | null,
  ): void => {
    // Staged picks belong to the selected hold — drop them whenever the
    // selection changes, even to a row WITHOUT a destination field (and on
    // deselect). This runs BEFORE the early return below so `pickerHold`
    // tracks every selection; otherwise a stale pick could survive an
    // A -> other-row -> A detour and leak into A's edits.
    const holdId = detail?.item.hold_id ?? null;
    if (pickerHold !== holdId) {
      pickerHold = holdId;
      pickerValues = new Map();
    }
    const pickerFields = (detail?.fields ?? []).filter(isReceptionDestinationPickerField);
    if (pickerFields.length === 0) return;
    // `render()` starts the Source-registry read before it paints these shells
    // so the initial combobox announces a loading state instead of a false
    // empty match list.
    if (destinationError !== null) return;
    // The unit-test fake DOM stores innerHTML as a string (no parse), so the
    // live picker cannot mount there — wire would no-op; skip cleanly.
    if (typeof root.querySelector !== 'function') return;
    for (const field of pickerFields) {
      const handle = RefPicker.wireRefPicker(root, {
        search: destinationSearch,
        config: destinationPickerConfig(field),
        minChars: 0,
        initialValue: destinationSeed(field),
        onChange: (selection) => {
          if (selection === null) pickerValues.delete(field.key);
          else pickerValues.set(field.key, selection.id);
        },
      });
      destinationPickers.set(field.key, handle);
    }
  };

  const captureDecisionDraft = (): void => {
    const detail = currentModel.selected;
    if (
      renderedDraftHoldId === null
      || detail === null
      || detail.item.hold_id !== renderedDraftHoldId
    ) {
      return;
    }
    const fields = new Map<string, ReceptionInboxControlDraft>();
    for (const field of detail.fields) {
      if (isReceptionDestinationPickerField(field)) continue;
      const control = root.querySelector(
        `[${RECEPTION_INBOX_FIELD_ATTR}="${CSS.escape(field.key)}"]`,
      ) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
      if (control === null) continue;
      const checked = (control as HTMLInputElement).checked === true;
      const changed = field.type === 'boolean'
        ? checked !== (field.value === true)
        : control.value !== field.value_text;
      if (changed) {
        fields.set(field.key, { value: control.value, checked });
      }
    }
    const reason = (root.querySelector(
      `[${RECEPTION_INBOX_REASON_ATTR}]`,
    ) as HTMLTextAreaElement | null)?.value ?? '';
    const reasonOpen = root.querySelector(`[${DECISION_OPTION_ATTR}="reason"]`)?.hasAttribute('open') === true;
    const allowOpen = root.querySelector(`[${DECISION_OPTION_ATTR}="allow"]`)?.hasAttribute('open') === true;
    if (fields.size === 0 && reason.length === 0 && !reasonOpen && !allowOpen) {
      decisionDrafts.delete(renderedDraftHoldId);
      return;
    }
    decisionDrafts.set(renderedDraftHoldId, { fields, reason, reasonOpen, allowOpen });
  };

  const discardDecisionDraft = (holdId: string): void => {
    decisionDrafts.delete(holdId);
    if (renderedDraftHoldId === holdId) renderedDraftHoldId = null;
  };

  const render = (focusDecision = false): void => {
    if (disposed) return;
    const activeBeforeRender = doc.activeElement as HTMLElement | null | undefined;
    const focusedQueueHold = activeBeforeRender?.getAttribute?.(RECEPTION_INBOX_ROW_ATTR) ?? null;
    const backWasFocused = activeBeforeRender?.hasAttribute?.(BACK_ATTR) === true;
    const focusedDecisionOption = activeBeforeRender?.tagName === 'SUMMARY'
      ? activeBeforeRender.parentElement?.getAttribute(DECISION_OPTION_ATTR) ?? null
      : null;
    const visitorUpdateHadFocus = !!activeBeforeRender && visitorUpdates.root.contains?.(activeBeforeRender);
    const decisionBeforeRender = pendingDecisionFocus ?? pendingDecisionRetryFocus;
    const decisionWasFocused = decisionBeforeRender !== null && decisionOwnsFocus(decisionBeforeRender);
    const acknowledgedHoldBeforeRender = activeBeforeRender?.getAttribute?.(RECEPTION_INBOX_ACKNOWLEDGE_ATTR) ?? null;
    const focusedDestinationRetryField = activeBeforeRender?.getAttribute?.(
      RECEPTION_INBOX_DESTINATION_RETRY_ATTR,
    ) ?? null;
    const focusedDestinationContainer =
      activeBeforeRender?.hasAttribute?.(RefPicker.REF_PICKER_INPUT_ATTR) === true
        ? activeBeforeRender.closest?.('[data-recued-reception-inbox-picker]')
        : null;
    const focusedDestinationPickerField =
      focusedDestinationContainer?.getAttribute?.(
        'data-recued-reception-inbox-picker',
      ) ?? null;
    const focusedDestinationHoldId = currentModel.selected?.item.hold_id ?? null;
    const focusedDestination =
      focusedDestinationPickerField !== null
      && focusedDestinationHoldId !== null
        ? {
            hold_id: focusedDestinationHoldId,
            field_key: focusedDestinationPickerField,
          } satisfies ReceptionInboxDestinationFocus
        : null;
    if (focusedDestination !== null) {
      const handle = destinationPickers.get(focusedDestination.field_key);
      const query = handle?.getQuery()
        ?? (activeBeforeRender as HTMLInputElement).value;
      const committedLabel = handle?.getValue()?.label ?? '';
      destinationQueryDraft = {
        ...focusedDestination,
        query: query !== committedLabel ? query : null,
        selection_start: (activeBeforeRender as HTMLInputElement).selectionStart,
        selection_end: (activeBeforeRender as HTMLInputElement).selectionEnd,
      };
    }
    if (
      destinationQueryDraft !== null
      && destinationQueryDraft.hold_id !== state.selected_hold_id
    ) destinationQueryDraft = null;
    if (pendingDestinationFocus !== null) {
      const stillOwnsRequest =
        pendingDestinationFocus.hold_id === focusedDestinationHoldId
        && (
          pendingDestinationFocus.field_key === focusedDestinationRetryField
          || pendingDestinationFocus.field_key === focusedDestinationPickerField
        );
      const liveOwnerMovedElsewhere =
        activeBeforeRender !== null
        && activeBeforeRender !== undefined
        && activeBeforeRender !== doc.body
        && activeBeforeRender.isConnected !== false
        && !stillOwnsRequest;
      if (
        pendingDestinationFocus.hold_id !== state.selected_hold_id
        || liveOwnerMovedElsewhere
      ) pendingDestinationFocus = null;
    }
    const refreshFocusedBeforeRender =
      activeBeforeRender?.hasAttribute?.(RECEPTION_INBOX_REFRESH_ATTR) === true;
    if (refreshFocusedBeforeRender) pendingRefreshFocus = true;
    else if (pendingRefreshFocus) pendingRefreshFocus = false;
    const focusedViewBeforeRender = activeBeforeRender?.getAttribute?.(
      RECEPTION_INBOX_VIEW_ATTR,
    );
    if (
      focusedViewBeforeRender === 'open'
      || focusedViewBeforeRender === 'subview'
    ) {
      viewFocusOwner = focusedViewBeforeRender;
    } else if (viewFocusOwner !== null) {
      viewFocusOwner = null;
      pendingViewSwitch = null;
    }
    const focusedDetailHoldId = activeBeforeRender?.getAttribute?.(
      RECEPTION_INBOX_DETAIL_HEADING_ATTR,
    ) ?? null;
    const focusedFieldKey = activeBeforeRender?.getAttribute?.(
      RECEPTION_INBOX_FIELD_ATTR,
    ) ?? null;
    const focusedReason =
      activeBeforeRender?.hasAttribute?.(RECEPTION_INBOX_REASON_ATTR) === true;
    const selection = activeBeforeRender as unknown as {
      selectionStart?: number | null;
      selectionEnd?: number | null;
    } | null | undefined;
    const draftFocus: ReceptionInboxDraftFocus | null =
      renderedDraftHoldId !== null
      && (focusedFieldKey !== null || focusedReason)
        ? {
            hold_id: renderedDraftHoldId,
            field_key: focusedFieldKey,
            reason: focusedReason,
            selection_start:
              typeof selection?.selectionStart === 'number'
                ? selection.selectionStart
                : null,
            selection_end:
              typeof selection?.selectionEnd === 'number'
                ? selection.selectionEnd
                : null,
          }
        : null;
    captureDecisionDraft();
    renderedDraftHoldId = null;
    // Release the prior paint's pickers before `clearChildren` removes the
    // DOM they attached to (ephemeral — re-created below if still shown).
    teardownDestinationPickers();
    currentModel = buildReceptionInboxModel({
      items: state.items,
      view: state.view,
      selected_hold_id: state.selected_hold_id,
      now: now(),
    });
    if (currentModel.selected === null) {
      setReviewOpen(false);
      queueScroll = undefined;
    }
    if (
      destinationLoad === 'idle'
      && currentModel.selected?.fields.some(isReceptionDestinationPickerField) === true
    ) ensureDestinationOptions();
    clearChildren(root);

    const style = doc.createElement('style');
    style.textContent = [RECEPTION_INBOX_STYLES, RefPicker.REF_PICKER_STYLES].join('\n');
    root.appendChild(style);

    const shell = doc.createElement('section');
    shell.className = 'reception-inbox-shell';
    shell.setAttribute('aria-label', 'Reception Inbox');
    root.appendChild(shell);

    const header = doc.createElement('div');
    header.className = 'reception-inbox-head';
    shell.appendChild(header);

    if (pageScrollRoot) {
      const back = makeButton(doc, 'Back to Inbox', returnToQueue);
      back.setAttribute(BACK_ATTR, '');
      header.appendChild(back);
      if (backWasFocused && isReviewOpen()) focusListTarget(back);
    }
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'reception-inbox-heading-group';
    header.appendChild(titleWrap);
    const title = doc.createElement(titleTag);
    title.className = 'reception-inbox-title';
    title.setAttribute(RECEPTION_INBOX_HEADING_ATTR, '');
    title.textContent = pageScrollRoot ? 'Inbox' : 'Reception Inbox';
    titleWrap.appendChild(title);
    const meta = doc.createElement('div');
    meta.className = 'reception-inbox-meta';
    const count = `${currentModel.total_items} ${currentModel.total_items === 1 ? 'item' : 'items'}`;
    meta.textContent = pageScrollRoot ? count : `${currentModel.view_label} - ${count}`;
    titleWrap.appendChild(meta);

    const toolbar = doc.createElement('div');
    toolbar.className = 'reception-inbox-toolbar';
    header.appendChild(toolbar);
    const viewButtons = new Map<ReceptionInboxView, HTMLButtonElement>();
    const appendViewButton = (
      view: ReceptionInboxView,
      label: string,
    ): void => {
      const ownsFocus = viewFocusOwner === view;
      const switching = pendingViewSwitch === view && state.loading;
      const button = makeButton(
        doc,
        label,
        () => {
          if (state.loading || state.in_flight || state.view === view) return;
          viewFocusOwner = view;
          pendingViewSwitch = view;
          void refresh(view);
        },
        {
          primary: state.view === view,
          disabled:
            state.in_flight
            || (state.loading && !ownsFocus),
          ariaDisabled: state.loading && ownsFocus,
          busy: switching,
        },
      );
      button.setAttribute(RECEPTION_INBOX_VIEW_ATTR, view);
      button.setAttribute(
        'aria-pressed',
        state.view === view ? 'true' : 'false',
      );
      viewButtons.set(view, button);
      toolbar.appendChild(button);
    };
    appendViewButton('open', 'Open');
    appendViewButton('subview', 'Dismissed / expired');
    if (viewFocusOwner !== null) {
      viewButtons.get(viewFocusOwner)?.focus({ preventScroll: true });
      if (!state.loading) {
        viewFocusOwner = null;
        pendingViewSwitch = null;
      }
    }
    const refreshPending = pendingRefreshFocus && state.loading;
    const refreshButton = makeButton(
      doc,
      refreshPending ? 'Refreshing…' : 'Refresh',
      () => {
        if (state.loading || state.in_flight) return;
        pendingRefreshFocus = true;
        void refresh();
      },
      {
        icon: 'refresh',
        disabled:
          state.in_flight
          || (state.loading && !pendingRefreshFocus),
        busy: refreshPending,
      },
    );
    refreshButton.setAttribute(RECEPTION_INBOX_REFRESH_ATTR, '');
    toolbar.appendChild(refreshButton);
    // D-173 D10 — the turned-away requests: one file of them all, and when Recued may clear them.
    if (state.view === 'subview') {
      const exportButton = makeButton(doc, exportPending ? 'Exporting…' : 'Export these requests', () => void exportAll(),
        { disabled: state.in_flight || state.loading, busy: exportPending });
      exportButton.setAttribute(RECEPTION_INBOX_EXPORT_ATTR, '');
      toolbar.appendChild(exportButton);
      const cleanupButton = makeButton(doc, 'When to clear these…', () => {
        cleanup = cleanup.open ? { ...cleanup, open: false } : { ...cleanup, open: true, saved: false, error: null };
        if (cleanup.open) void loadCleanupDays();
        render();
      }, { disabled: state.in_flight });
      cleanupButton.setAttribute(RECEPTION_INBOX_CLEANUP_ATTR, 'toggle');
      cleanupButton.setAttribute('aria-expanded', cleanup.open ? 'true' : 'false');
      toolbar.appendChild(cleanupButton);
      if (subviewNote !== null) {
        const note = doc.createElement('div');
        note.className = 'reception-inbox-export-note';
        note.setAttribute('role', 'status');
        note.textContent = subviewNote;
        shell.appendChild(note);
      }
      if (cleanup.open) renderCleanup(shell);
    }
    if (pendingRefreshFocus) {
      refreshButton.focus({ preventScroll: true });
      if (!state.loading) pendingRefreshFocus = false;
    }
    if (state.view === 'open') {
      shell.appendChild(visitorUpdates.root);
      if (visitorUpdateHadFocus) activeBeforeRender?.focus({ preventScroll: true });
    }

    if (state.error !== null) {
      const error = doc.createElement('div');
      error.className = 'reception-inbox-error';
      error.setAttribute('role', 'alert');
      error.textContent = state.error;
      shell.appendChild(error);
    }

    // A failed read has not established an empty inbox.
    if (state.error !== null && state.items.length === 0) return;

    if (state.loading && state.items.length === 0) {
      const loading = doc.createElement('div');
      loading.className = 'reception-inbox-empty';
      loading.textContent = 'Loading your Reception inbox…';
      shell.appendChild(loading);
      return;
    }

    const body = doc.createElement('div');
    body.className = 'reception-inbox-body';
    shell.appendChild(body);

    const list = doc.createElement('div');
    list.className = 'reception-inbox-list';
    body.appendChild(list);
    if (currentModel.is_empty) {
      const empty = doc.createElement('div');
      empty.className = 'reception-inbox-empty';
      empty.textContent =
        state.view === 'open'
          ? 'Nothing is waiting for you.'
          : 'Nothing has been turned away or run out.';
      list.appendChild(empty);
    } else {
      for (const group of currentModel.groups) {
        const groupEl = doc.createElement('section');
        groupEl.className = 'reception-inbox-group';
        list.appendChild(groupEl);
        const groupTitle = doc.createElement(sectionHeadingTag);
        groupTitle.className = 'reception-inbox-group-title';
        groupTitle.textContent = group.label;
        groupEl.appendChild(groupTitle);
        for (const row of group.rows) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'reception-inbox-row';
          btn.setAttribute(RECEPTION_INBOX_ROW_ATTR, row.hold_id);
          btn.setAttribute(
            'aria-selected',
            row.hold_id === state.selected_hold_id ? 'true' : 'false',
          );
          btn.addEventListener('click', () => {
            targetToSelect = undefined;
            pendingDetailFocusHoldId = row.hold_id;
            if (pageScrollRoot) {
              queueScroll = readListScroll(pageScrollRoot);
              setReviewOpen(true);
            }
            // A Remove confirmation belongs to its own request.
            if (removal !== null && removal.hold_id !== row.hold_id) removal = null;
            state = {
              ...state,
              selected_hold_id: row.hold_id,
              error: null,
              acknowledge_risk: false,
            };
            render();
          });
          const rowTitle = doc.createElement('span');
          rowTitle.className = 'reception-inbox-row-title';
          rowTitle.textContent = row.kept_at !== null ? `${row.title} · Kept` : row.title;
          btn.appendChild(rowTitle);
          const subtitle = doc.createElement('span');
          subtitle.className = 'reception-inbox-row-subtitle';
          subtitle.textContent = [
            row.subtitle,
            row.when_label,
            row.source_label,
          ].filter(Boolean).join(' - ');
          btn.appendChild(subtitle);
          // D-173 D7 — its OWN line, deliberately not folded into the ' - '
          // subtitle above. This is the count the owner judges capacity on now
          // that the substrate no longer refuses an overlapping booking; joined
          // in among source/when metadata it reads as trivia, and the one time
          // it matters is the time it must not be skimmed past.
          if (row.overlap_label !== null) {
            const overlap = doc.createElement('span');
            overlap.className = 'reception-inbox-row-overlap';
            overlap.textContent = row.overlap_label;
            btn.appendChild(overlap);
          }
          // Its own line for the same reason: approving this row runs more
          // than the one item it names.
          if (row.covers_label !== null) {
            const covers = doc.createElement('span');
            covers.className = 'reception-inbox-row-covers';
            covers.textContent = row.covers_label;
            btn.appendChild(covers);
          }
          groupEl.appendChild(btn);
        }
      }
    }

    const detail = doc.createElement('div');
    detail.className = 'reception-inbox-detail';
    body.appendChild(detail);
    if (pageScrollRoot) {
      detail.addEventListener('focusin', (event) => {
        if (!isReviewOpen() && currentModel.selected !== null) {
          setReviewOpen(true);
        }
        const target = event.target as HTMLElement | null;
        const footer = detail.querySelector('.reception-inbox-decision-footer');
        if (!target || !footer || footer.contains(target)) return;
        // Let the browser finish scrolling to the focused control, then account
        // for the part of the viewport covered by the sticky footer.
        doc.defaultView?.requestAnimationFrame?.(() => {
          if (disposed || doc.activeElement !== target) return;
          const overlap = target.getBoundingClientRect().bottom - footer.getBoundingClientRect().top;
          if (overlap >= 0) pageScrollRoot.scrollTop += Math.ceil(overlap + 8);
        });
      });
      for (const queue of [header, list]) {
        queue.addEventListener('focusin', () => {
          if (!narrowPage?.matches) {
            setReviewOpen(false);
            queueScroll = undefined;
          }
        });
      }
    }
    renderDetail(detail, currentModel.selected);

    // (Re-)attach destination pickers to the freshly-painted form shells.
    attachDestinationPickers(currentModel.selected);
    renderedDraftHoldId = currentModel.selected?.item.hold_id ?? null;

    const destinationFocus = pendingDestinationFocus
      ?? (focusedDestinationRetryField !== null && focusedDestinationHoldId !== null
        ? {
            hold_id: focusedDestinationHoldId,
            field_key: focusedDestinationRetryField,
          }
        : focusedDestination);
    if (
      destinationFocus !== null
      && destinationFocus.hold_id === currentModel.selected?.item.hold_id
    ) {
      const wrapper = root.querySelector(
        `[data-recued-reception-inbox-picker="${CSS.escape(destinationFocus.field_key)}"]`,
      ) as HTMLElement | null;
      const retry = wrapper?.querySelector(
        `[${RECEPTION_INBOX_DESTINATION_RETRY_ATTR}]`,
      ) as HTMLElement | null | undefined;
      const input = wrapper?.querySelector(
        `[${RefPicker.REF_PICKER_INPUT_ATTR}]`,
      ) as HTMLInputElement | null | undefined;
      const replacement = destinationError !== null ? retry : input;
      if (
        replacement === input
        && input !== null
        && input !== undefined
        && destinationQueryDraft?.hold_id === destinationFocus.hold_id
        && destinationQueryDraft.field_key === destinationFocus.field_key
      ) {
        if (destinationQueryDraft.query !== null) {
          destinationPickers.get(destinationFocus.field_key)
            ?.setQuery(destinationQueryDraft.query);
        }
        input.focus({ preventScroll: true });
        if (
          destinationQueryDraft.selection_start !== null
          && destinationQueryDraft.selection_end !== null
        ) {
          input.setSelectionRange?.(
            destinationQueryDraft.selection_start,
            destinationQueryDraft.selection_end,
          );
        }
      } else {
        replacement?.focus({ preventScroll: true });
      }
      if (
        pendingDestinationFocus !== null
        && destinationLoad !== 'loading'
      ) pendingDestinationFocus = null;
    }

    const detailFocusHoldId = pendingDetailFocusHoldId ?? focusedDetailHoldId;
    const isActivation = pendingDetailFocusHoldId !== null
      && pendingDetailFocusHoldId === detailFocusHoldId;
    if (isActivation) pendingDetailFocusHoldId = null;
    if (
      detailFocusHoldId !== null
      && detailFocusHoldId === state.selected_hold_id
    ) {
      const heading = root.querySelector(
        `[${RECEPTION_INBOX_DETAIL_HEADING_ATTR}]`,
      ) as HTMLElement | null;
      if (
        heading?.getAttribute(RECEPTION_INBOX_DETAIL_HEADING_ATTR)
        === detailFocusHoldId
      ) {
        if (isActivation && pageScrollRoot && narrowPage?.matches) {
          if (isReviewOpen()) {
            restoreListScroll(pageScrollRoot, { top: 0, left: 0 });
            focusListTarget(heading);
          } else {
            focusListTarget(queueRow(detailFocusHoldId));
          }
        } else if (isActivation) heading.focus();
        else focusListTarget(heading);
      }
    }
    if (pageScrollRoot && !isActivation && focusedQueueHold !== null && !(narrowPage?.matches && isReviewOpen())) {
      const row = queueRow(focusedQueueHold) ?? (state.selected_hold_id === null ? null : queueRow(state.selected_hold_id));
      focusListTarget(row);
    }
    if (pendingInboxHeadingFocus && state.selected_hold_id === null) {
      pendingInboxHeadingFocus = false;
      title.setAttribute('tabindex', '-1');
      title.focus({ preventScroll: true });
    }
    const decisionFocus = pendingDecisionFocus ?? pendingDecisionRetryFocus;
    if (
      decisionFocus !== null
      && decisionFocus.hold_id === state.selected_hold_id
      && (focusDecision || decisionWasFocused)
    ) {
      const decision = root.querySelector(
        `[${RECEPTION_INBOX_DECISION_ATTR}="${decisionFocus.action}"]`,
      ) as HTMLElement | null;
      decision?.focus({ preventScroll: true });
    }
    pendingDecisionRetryFocus = null;
    if (
      draftFocus !== null
      && draftFocus.hold_id === state.selected_hold_id
    ) {
      const control = root.querySelector(
        draftFocus.reason
          ? `[${RECEPTION_INBOX_REASON_ATTR}]`
          : `[${RECEPTION_INBOX_FIELD_ATTR}="${CSS.escape(draftFocus.field_key ?? '')}"]`,
      ) as HTMLInputElement | HTMLTextAreaElement | null;
      control?.focus({ preventScroll: true });
      if (
        control !== null
        && draftFocus.selection_start !== null
        && draftFocus.selection_end !== null
        && typeof control.setSelectionRange === 'function'
      ) {
        try {
          control.setSelectionRange(
            draftFocus.selection_start,
            draftFocus.selection_end,
          );
        } catch {
          // Some input types expose selection APIs but reject range updates.
        }
      }
    }
    if (acknowledgedHoldBeforeRender !== null && acknowledgedHoldBeforeRender === state.selected_hold_id) {
      root.querySelector<HTMLInputElement>(`[${RECEPTION_INBOX_ACKNOWLEDGE_ATTR}]`)?.focus({ preventScroll: true });
    }
    if (focusedDecisionOption !== null && focusedDestinationHoldId === state.selected_hold_id) {
      focusListTarget(root.querySelector<HTMLElement>(`[${DECISION_OPTION_ATTR}="${CSS.escape(focusedDecisionOption)}"] > summary`));
    }
  };

  const setError = (err: unknown): void => {
    if (disposed) return;
    pendingDecisionSettlement = null;
    if (pendingDecisionFocus !== null) {
      pendingDecisionRetryFocus =
        pendingDecisionFocus.hold_id === state.selected_hold_id
          ? pendingDecisionFocus
          : null;
      pendingDecisionFocus = null;
    }
    state = { ...state, error: errMessage(err), loading: false, in_flight: false };
    render();
  };

  const settleAcknowledgedDecisionAfterRefreshFailure = (
    err: unknown,
  ): boolean => {
    const decision = pendingDecisionSettlement;
    if (
      decision === null
      || pendingDecisionFocus?.hold_id !== decision.hold_id
      || pendingDecisionFocus.action !== decision.action
    ) return false;

    const nextItems = state.items.filter(
      (item) => item.hold_id !== decision.hold_id,
    );
    const priorSelectedHoldId = state.selected_hold_id;
    const settledSelected = priorSelectedHoldId === decision.hold_id;
    const selectedHoldId = settledSelected
      ? nextSurvivingHoldId(decision.hold_id, nextItems)
      : priorSelectedHoldId !== null
          && nextItems.some((item) => item.hold_id === priorSelectedHoldId)
        ? priorSelectedHoldId
        : nextItems[0]?.hold_id ?? null;
    if (settledSelected && decisionOwnsFocus(decision)) {
      pendingDetailFocusHoldId = selectedHoldId;
      pendingInboxHeadingFocus = selectedHoldId === null;
    }
    discardDecisionDraft(decision.hold_id);
    pendingDecisionFocus = null;
    pendingDecisionRetryFocus = null;
    pendingDecisionSettlement = null;
    state = {
      ...state,
      items: nextItems,
      selected_hold_id: selectedHoldId,
      loading: false,
      in_flight: false,
      error: `Saved. Recued could not reload your inbox: ${errMessage(err)}`,
      acknowledge_risk: false,
    };
    render();
    return true;
  };

  const refresh = async (view: ReceptionInboxView = state.view): Promise<void> => {
    if (disposed) return;
    if (view === 'open') void visitorUpdates.refresh();
    const gen = ++loadGeneration;
    if (view !== state.view) {
      removal = null;
      setReviewOpen(false);
      queueScroll = undefined;
    }
    state = { ...state, view, loading: true, error: null };
    render();
    try {
      const dispatch = buildReceptionInboxListDispatch(view);
      const result = await opts.conn(dispatch.op, { view: dispatch.view });
      if (disposed || gen !== loadGeneration) return;
      const decisionToSettle = pendingDecisionSettlement;
      const settledDecision =
        decisionToSettle !== null
        && pendingDecisionFocus?.hold_id === decisionToSettle.hold_id
        && pendingDecisionFocus.action === decisionToSettle.action;
      // The decision RPC acknowledgement is authoritative. A racing list
      // snapshot may still contain that row, but must never resurrect its
      // approve/reject controls and invite a duplicate external mutation.
      const reconciledItems = settledDecision
        ? result.items.filter(
            (item) => item.hold_id !== decisionToSettle.hold_id,
          )
        : result.items;
      const stillSelected =
        state.selected_hold_id !== null
        && reconciledItems.some(
          (item) => item.hold_id === state.selected_hold_id,
        );
      const priorSelectedHoldId = state.selected_hold_id;
      const targeted = targetToSelect ? reconciledItems.find(item=>item.hold_id === targetToSelect || item.args.signoff_id === targetToSelect || item.args.completion_id === targetToSelect || item.source.record_ref === targetToSelect) : undefined;
      const requestedTarget = targetToSelect;
      if (targeted) {
        setReviewOpen(true);
        pendingDetailFocusHoldId = targeted.hold_id;
        targetToSelect = undefined;
      }
      const selectedHoldId = targeted ? targeted.hold_id : requestedTarget ? null : stillSelected
        ? priorSelectedHoldId
        : priorSelectedHoldId === null
          ? reconciledItems[0]?.hold_id ?? null
          : nextSurvivingHoldId(priorSelectedHoldId, reconciledItems);
      const focusedDetailHoldId = (
        doc.activeElement as HTMLElement | null | undefined
      )?.getAttribute?.(RECEPTION_INBOX_DETAIL_HEADING_ATTR) ?? null;
      const shouldAdvanceFocus =
        !stillSelected
        && priorSelectedHoldId !== null
        && (
          (settledDecision
            && decisionToSettle.hold_id === priorSelectedHoldId
            && decisionOwnsFocus(decisionToSettle))
          || focusedDetailHoldId === priorSelectedHoldId
        );
      if (shouldAdvanceFocus) {
        pendingDetailFocusHoldId = selectedHoldId;
        pendingInboxHeadingFocus = selectedHoldId === null;
      }
      if (settledDecision) {
        if (
          stillSelected
          && decisionToSettle.hold_id === priorSelectedHoldId
          && decisionOwnsFocus(decisionToSettle)
        ) {
          pendingDetailFocusHoldId = priorSelectedHoldId;
        }
        pendingDecisionFocus = null;
        pendingDecisionSettlement = null;
        discardDecisionDraft(decisionToSettle.hold_id);
      }
      state = {
        ...state,
        items: reconciledItems,
        selected_hold_id: selectedHoldId,
        loading: false,
        in_flight: settledDecision ? false : state.in_flight,
        error: requestedTarget && !targeted ? 'The requested review is no longer waiting. Choose another item from the inbox.' : null,
        acknowledge_risk: false,
      };
      render();
    } catch (err) {
      if (disposed || gen !== loadGeneration) return;
      if (settleAcknowledgedDecisionAfterRefreshFailure(err)) return;
      setError(err);
    }
  };

  const collectEdits = (detail: ReceptionInboxDetailModel): Record<string, unknown> => {
    const edits: Record<string, unknown> = {};
    for (const field of detail.fields) {
      // Resolvable destination fields carry their value in `pickerValues`
      // (the picker is ephemeral; the staged id is the source of truth).
      if (isReceptionDestinationPickerField(field)) {
        const decision = resolveReceptionDestinationEdit(
          field,
          pickerValues.get(field.key) ?? null,
        );
        if (decision.include && decision.value !== undefined) {
          edits[field.key] = decision.value;
        }
        continue;
      }
      if (field.picker_stubbed) continue;
      const control = root.querySelector(
        `[${RECEPTION_INBOX_FIELD_ATTR}="${CSS.escape(field.key)}"]`,
      ) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
      if (control === null) continue;
      // 2026-12-26 — a time left alone is no change, whatever its text reads back as: the box has no seconds, and one
      // that showed Greenwich's time moved an appointment by the hours between the two for the press of Approve alone.
      if (field.type === 'datetime' && control.value === field.value_text) continue;
      const next = parseFieldValue(field, control);
      // A box that was empty before is no change. The workflow may send that value empty on purpose.
      const wasEmpty = field.value === undefined || field.value === null || (typeof field.value === 'string' && field.value.trim() === '');
      if (next === undefined && wasEmpty) continue;
      if (!sameValue(next, field.value)) {
        // ⛔ `undefined` NEVER SURVIVES THE WIRE. `parseFieldValue` returns it
        // for an emptied optional field, and `JSON.stringify` drops own
        // properties valued `undefined` — so the key never reaches the server,
        // `validateEditsAgainstSchema` iterates `Object.keys(edits)` and sees
        // nothing, no override is written, and the ORIGINAL value is promoted.
        // The owner clears the visitor's email, the RPC answers
        // `released: true, edited_keys: []`, and the address they just deleted
        // is what lands on the canonical record.
        //
        // `null` is the server's documented clearing value for a non-required
        // field (`validateEditsAgainstSchema`), and unlike `undefined` it
        // serializes. The sibling destination-picker branch above already
        // guards `decision.value !== undefined`; this arm did not.
        edits[field.key] = next === undefined ? null : next;
      }
    }
    return edits;
  };

  const approveSelected = async (
    detail: ReceptionInboxDetailModel,
    submitOpts: { allow?: boolean } = {},
  ): Promise<void> => {
    if (disposed || detail !== currentModel.selected || state.in_flight || pendingDecisionFocus !== null) return;
    // Mirror the Approve button's disabled predicate so an Enter-key form
    // submit can't bypass the scan-gate UX (the server re-checks regardless —
    // no security gap — but this keeps the client honest): a `pending` hold
    // (approve_disabled_reason) or an un-acknowledged advisory attachment
    // blocks the submit.
    if (
      detail.approve_disabled_reason !== null
      || (detail.attachment?.requires_acknowledgement === true && !state.acknowledge_risk)
    ) {
      return;
    }
    let edits: Record<string, unknown>;
    try {
      edits = collectEdits(detail);
    } catch (err) {
      setError(err);
      return;
    }
    // D-177 N.14 — allow never combines with edits (the server refuses the
    // combination; explain rather than silently dropping the edits).
    if (submitOpts.allow === true && Object.keys(edits).length > 0) {
      state = { ...state, error: RECEPTION_INBOX_ALLOW_WITH_EDITS_COPY };
      render();
      return;
    }
    pendingDecisionRetryFocus = null;
    pendingDecisionSettlement = null;
    pendingDecisionFocus = {
      hold_id: detail.item.hold_id,
      action: submitOpts.allow === true ? 'approve-allow' : 'approve',
    };
    state = { ...state, in_flight: true, error: null };
    render(true);
    try {
      const dispatch = buildReceptionInboxApproveDispatch({
        hold_id: detail.item.hold_id,
        edits,
        ...(state.acknowledge_risk ? { acknowledge_attachment_risk: true } : {}),
        ...(submitOpts.allow === true ? { allow: true } : {}),
      });
      const { op, ...payload } = dispatch;
      const result = await opts.conn(op, payload);
      if (disposed) return;
      const approveError = resolveReceptionInboxApproveResultCopy(result);
      if (approveError !== null) {
        pendingDecisionSettlement = null;
        pendingDecisionRetryFocus = pendingDecisionFocus;
        pendingDecisionFocus = null;
        state = { ...state, in_flight: false, error: approveError };
        render();
        return;
      }
      pendingDecisionSettlement = pendingDecisionFocus;
      await refresh();
    } catch (err) {
      setError(err);
    }
  };

  const rejectSelected = async (detail: ReceptionInboxDetailModel): Promise<void> => {
    if (disposed || detail !== currentModel.selected || state.in_flight || pendingDecisionFocus !== null) return;
    const reasonEl = root.querySelector(
      `[${RECEPTION_INBOX_REASON_ATTR}]`,
    ) as HTMLTextAreaElement | null;
    const reason = reasonEl?.value.trim();
    pendingDecisionRetryFocus = null;
    pendingDecisionSettlement = null;
    pendingDecisionFocus = {
      hold_id: detail.item.hold_id,
      action: 'reject',
    };
    state = { ...state, in_flight: true, error: null };
    render(true);
    try {
      const dispatch = buildReceptionInboxRejectDispatch({
        hold_id: detail.item.hold_id,
        ...(reason !== undefined && reason.length > 0 ? { reason } : {}),
      });
      const { op, ...payload } = dispatch;
      await opts.conn(op, payload);
      if (disposed) return;
      pendingDecisionSettlement = pendingDecisionFocus;
      await refresh();
    } catch (err) {
      setError(err);
    }
  };

  // ── D-173 D10 (2026-11-28) — keep, export, and when to clear ─────────────────────────────────
  let exportPending = false;
  /** What the last export or removal did, under the toolbar. */
  let subviewNote: string | null = null;
  let cleanup: { open: boolean; loading: boolean; days: number | null; draft: string; saved: boolean; error: string | null } =
    { open: false, loading: false, days: null, draft: '', saved: false, error: null };

  const keepSelected = async (detail: ReceptionInboxDetailModel, keep: boolean): Promise<void> => {
    if (disposed || detail !== currentModel.selected || state.in_flight) return;
    state = { ...state, in_flight: true, error: null };
    render(true);
    try {
      await opts.conn('reception.inbox.keep', { hold_id: detail.item.hold_id, keep });
      if (disposed) return;
      // `refresh` reloads the list but leaves `in_flight` as it found it (a decision settles its own).
      state = { ...state, in_flight: false };
      await refresh();
      (root.querySelector(`[${RECEPTION_INBOX_KEEP_ATTR}]`) as HTMLElement | null)?.focus({ preventScroll: true });
    } catch (err) {
      setError(err);
    }
  };

  const renderKeep = (parent: HTMLElement, detail: ReceptionInboxDetailModel): void => {
    const kept = detail.item.kept_at !== null;
    const note = doc.createElement('div');
    note.className = 'reception-inbox-muted';
    note.textContent = kept
      ? `You keep this request (since ${new Date(detail.item.kept_at!).toLocaleDateString()}): Recued never clears it. Stop keeping it to remove it.`
      : 'You turned this away. Keep it to hold it as evidence: Recued never clears a request you keep.';
    parent.appendChild(note);
    const actions = doc.createElement('div');
    actions.className = 'reception-inbox-detail-actions';
    parent.appendChild(actions);
    const button = makeButton(doc, kept ? 'Stop keeping it' : 'Keep this request', () => void keepSelected(detail, !kept),
      { disabled: state.in_flight });
    button.setAttribute(RECEPTION_INBOX_KEEP_ATTR, kept ? 'kept' : 'not-kept');
    button.setAttribute('aria-pressed', kept ? 'true' : 'false');
    actions.appendChild(button);
    if (kept) return;
    if (removal !== null && removal.hold_id === detail.item.hold_id) {
      renderRemove(parent, detail, removal);
      return;
    }
    const remove = makeButton(doc, 'Remove…', () => void startRemove(detail), { disabled: state.in_flight });
    remove.setAttribute(RECEPTION_INBOX_REMOVE_ATTR, 'start');
    actions.appendChild(remove);
  };

  // ── 2026-11-28 — Remove one turned-away request ───────────────────────────────────────────────
  // The owner: "if an inbox file is already becoming a data->file, then it should not be removed along with
  // the purge. though we can offer per entry removal to remove the linked file together?" A drop's file in
  // Data → Files goes only through Data → Files' own delete: its check of what uses the file, then the delete
  // (which checks again), BEFORE the request goes. While something needs the file, only the request goes.
  type RemovalFile =
    | { status: 'here'; record_id: string; filename: string; revision: string; in_use: boolean; uses: string | null }
    | { status: 'gone' }
    | { status: 'unchecked' };
  let removal: {
    hold_id: string;
    preview: ReceptionInboxRemoveResult | null;
    file: RemovalFile | null;
    error: string | null;
  } | null = null;

  /** A file step's refusal is Data → Files' own sentence; only a lost connection gets this panel's copy. */
  const fileErrMessage = (err: unknown): string => {
    const classified = classifyRpcError(err);
    if (classified.connectionCaused) return classified.copy;
    return err instanceof Error ? err.message : String(err);
  };

  const describeUses = (usage: FileLifecyclePreview): string | null => {
    const parts: string[] = [];
    if (usage.message_count > 0) {
      parts.push(`It is in ${usage.message_count} ${usage.message_count === 1 ? 'message' : 'messages'} in ${
        usage.conversation_count} ${usage.conversation_count === 1 ? 'conversation' : 'conversations'}.`);
    }
    const held = (usage.held_by ?? []).filter((use) => !use.blocks).map((use) => use.label);
    if (held.length > 0) parts.push(`Also used by ${held.join(', ')}: removing the file leaves each without it.`);
    return parts.length > 0 ? parts.join(' ') : null;
  };

  const startRemove = async (detail: ReceptionInboxDetailModel): Promise<void> => {
    if (disposed || detail !== currentModel.selected || state.in_flight) return;
    const hold_id = detail.item.hold_id;
    removal = { hold_id, preview: null, file: null, error: null };
    subviewNote = null;
    render(true);
    let preview: ReceptionInboxRemoveResult;
    try {
      preview = await opts.conn('reception.inbox.remove', { hold_id, preview: true });
    } catch (err) {
      if (disposed || removal?.hold_id !== hold_id) return;
      removal = { ...removal, error: errMessage(err) };
      render(true);
      return;
    }
    if (disposed || removal?.hold_id !== hold_id) return;
    let file: RemovalFile | null = null;
    if (preview.file !== null) {
      try {
        const usage = await opts.conn('data.file.usage', { record_id: preview.file.record_id });
        file = usage.deleted
          ? { status: 'gone' }
          : { status: 'here', record_id: usage.record_id, filename: usage.filename, revision: usage.revision,
              in_use: usage.in_use, uses: describeUses(usage) };
      } catch (err) {
        // Data → Files answers a deleted file with `file_not_found` (seen live, 2026-11-28); anything else
        // means the check did not run, and a check that did not run never reads as "gone".
        const code = err !== null && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
        file = code === 'file_not_found' || code === 'not_found' ? { status: 'gone' } : { status: 'unchecked' };
      }
    }
    if (disposed || removal?.hold_id !== hold_id) return;
    removal = { ...removal, preview, file };
    render(true);
    (root.querySelector(`[${RECEPTION_INBOX_REMOVE_ATTR}="with-file"]`) as HTMLElement | null
      ?? root.querySelector(`[${RECEPTION_INBOX_REMOVE_ATTR}="request-only"]`) as HTMLElement | null)?.focus({ preventScroll: true });
  };

  const cancelRemove = (): void => {
    if (state.in_flight) return;
    removal = null;
    render(true);
    (root.querySelector(`[${RECEPTION_INBOX_REMOVE_ATTR}="start"]`) as HTMLElement | null)?.focus({ preventScroll: true });
  };

  const confirmRemove = async (detail: ReceptionInboxDetailModel, withFile: boolean): Promise<void> => {
    if (disposed || detail !== currentModel.selected || state.in_flight || removal === null || removal.preview === null) return;
    const hold_id = detail.item.hold_id;
    const file = removal.file;
    const fileGoes = withFile && file?.status === 'here' && !file.in_use;
    state = { ...state, in_flight: true, error: null };
    removal = { ...removal, error: null };
    render(true);
    if (fileGoes) {
      try {
        await opts.conn('data.file.mutate', { record_id: file.record_id, action: 'delete', revision: file.revision });
      } catch (err) {
        if (disposed) return;
        // The request stays: nothing has changed but what Data → Files refused.
        if (removal?.hold_id === hold_id) removal = { ...removal, error: fileErrMessage(err) };
        state = { ...state, in_flight: false };
        render(true);
        return;
      }
      if (disposed) return;
      // The file is gone: a retry removes the request only.
      if (removal?.hold_id === hold_id) removal = { ...removal, file: { status: 'gone' } };
    }
    try {
      await opts.conn('reception.inbox.remove', { hold_id });
    } catch (err) {
      if (disposed) return;
      if (removal?.hold_id === hold_id) removal = { ...removal, error: errMessage(err) };
      state = { ...state, in_flight: false };
      render(true);
      return;
    }
    if (disposed) return;
    removal = null;
    subviewNote = fileGoes ? 'Removed the request and its file.' : 'Removed the request.';
    state = { ...state, in_flight: false, selected_hold_id: null };
    await refresh();
    if (disposed) return;
    (root.querySelector(`[${RECEPTION_INBOX_ROW_ATTR}]`) as HTMLElement | null
      ?? root.querySelector(`[${RECEPTION_INBOX_VIEW_ATTR}="subview"]`) as HTMLElement | null)?.focus({ preventScroll: true });
  };

  const renderRemove = (
    parent: HTMLElement,
    detail: ReceptionInboxDetailModel,
    current: NonNullable<typeof removal>,
  ): void => {
    const box = doc.createElement('div');
    box.className = 'reception-inbox-remove';
    box.setAttribute(RECEPTION_INBOX_REMOVE_ATTR, 'confirm');
    parent.appendChild(box);
    const line = (text: string, role?: string): void => {
      const p = doc.createElement('p');
      if (role !== undefined) p.setAttribute('role', role);
      p.textContent = text;
      box.appendChild(p);
    };
    const actions = doc.createElement('div');
    actions.className = 'reception-inbox-detail-actions';
    const add = (label: string, value: string, onClick: () => void): void => {
      const button = makeButton(doc, label, onClick, { disabled: state.in_flight });
      button.setAttribute(RECEPTION_INBOX_REMOVE_ATTR, value);
      actions.appendChild(button);
    };
    const preview = current.preview;
    if (preview === null) {
      if (current.error !== null) line(current.error, 'alert');
      else line('Checking what goes with it…', 'status');
      box.appendChild(actions);
      add('Cancel', 'cancel', cancelRemove);
      return;
    }
    const strong = doc.createElement('p');
    const title = doc.createElement('strong');
    title.textContent = 'Remove this request?';
    strong.appendChild(title);
    box.appendChild(strong);
    const details = preview.details;
    const file = current.file;
    if (details === null) {
      line('Only the request goes.');
    } else if (!details.goes) {
      const why = details.stays_because === 'used' ? 'something was made from it'
        : details.stays_because === 'another_request' ? 'another request you turned away points at it'
          : 'a request still waiting for you uses it';
      line(`What the visitor sent stays, because ${why}.`);
    } else if (details.kind === 'form_post') {
      line('What the visitor sent goes with it.');
    } else if (preview.file === null) {
      line('The visitor’s email, name and note go with it, and so does their file: it was never saved to Data → Files.');
    } else {
      line('The visitor’s email, name and note go with it.');
    }
    if (file !== null) {
      if (file.status === 'here' && !file.in_use) {
        line(`Its file, “${file.filename}”, is in Data → Files.${file.uses !== null ? ` ${file.uses}` : ''}`);
      } else if (file.status === 'here') {
        line(`Its file, “${file.filename}”, is in use right now, so it stays in Data → Files: you can delete it there once that finishes.`);
      } else if (file.status === 'gone') {
        line('Its file is no longer in Data → Files.');
      } else {
        line('Recued could not check where its file is used, so the file stays in Data → Files.');
      }
    }
    line('Export these requests first if you need a copy.');
    if (current.error !== null) {
      const error = doc.createElement('div');
      error.className = 'reception-inbox-error';
      error.setAttribute('role', 'alert');
      error.textContent = current.error;
      box.appendChild(error);
    }
    box.appendChild(actions);
    if (file !== null && file.status === 'here' && !file.in_use) {
      add('Remove the request and its file', 'with-file', () => void confirmRemove(detail, true));
      add('Remove the request, keep the file', 'request-only', () => void confirmRemove(detail, false));
    } else {
      add('Remove the request', 'request-only', () => void confirmRemove(detail, false));
    }
    add('Cancel', 'cancel', cancelRemove);
  };

  const exportAll = async (): Promise<void> => {
    if (disposed || state.in_flight || exportPending) return;
    exportPending = true;
    subviewNote = null;
    render();
    try {
      const result = await opts.conn('reception.inbox.export', undefined) as { exported_at: number; items: unknown[] };
      if (disposed) return;
      const view = doc.defaultView;
      if (!view || typeof view.URL?.createObjectURL !== 'function') throw new Error('Downloads are unavailable in this browser.');
      const url = view.URL.createObjectURL(new view.Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
      const link = doc.createElement('a');
      try {
        link.href = url;
        link.download = `reception-turned-away-${new Date(result.exported_at).toISOString().slice(0, 10)}.json`;
        link.hidden = true;
        root.appendChild(link);
        link.click();
      } finally {
        link.remove();
        view.setTimeout(() => view.URL.revokeObjectURL(url), 1_000);
      }
      subviewNote = result.items.length === 1 ? 'Exported 1 request.' : `Exported ${result.items.length} requests.`;
    } catch (err) {
      setError(err);
    } finally {
      exportPending = false;
      if (!disposed) render();
    }
  };

  const loadCleanupDays = async (): Promise<void> => {
    cleanup = { ...cleanup, loading: true, error: null };
    render();
    try {
      const { schema } = await opts.conn('server.getConfigSchema', undefined) as { schema: Array<{ key: string; value: unknown }> };
      const value = schema.find((field) => field.key === CLEANUP_DAYS_KEY)?.value;
      const days = typeof value === 'number' && Number.isFinite(value) ? value : 0;
      cleanup = { ...cleanup, loading: false, days, draft: String(days) };
    } catch {
      cleanup = { ...cleanup, loading: false, error: 'This server cannot say when it clears these.' };
    }
    if (!disposed) render();
  };

  const saveCleanupDays = async (): Promise<void> => {
    const value = Number(cleanup.draft.trim());
    if (cleanup.draft.trim() === '' || !Number.isInteger(value) || value < 0 || value > 3650) {
      cleanup = { ...cleanup, error: 'Give a whole number of days from 0 to 3650.', saved: false };
      render();
      return;
    }
    cleanup = { ...cleanup, loading: true, error: null, saved: false };
    render();
    try {
      await opts.conn('server.setConfigField', { key: CLEANUP_DAYS_KEY, value });
      cleanup = { ...cleanup, loading: false, days: value, draft: String(value), saved: true };
    } catch (err) {
      cleanup = { ...cleanup, loading: false, error: err instanceof Error ? err.message : 'It was not saved.' };
    }
    if (!disposed) render();
  };

  const renderCleanup = (parent: HTMLElement): void => {
    const box = doc.createElement('form');
    box.className = 'reception-inbox-cleanup';
    box.setAttribute(RECEPTION_INBOX_CLEANUP_ATTR, 'form');
    box.addEventListener('submit', (event) => { event.preventDefault(); void saveCleanupDays(); });
    parent.appendChild(box);
    const explain = doc.createElement('p');
    explain.className = 'reception-inbox-muted';
    explain.textContent = cleanup.days === null
      ? 'Reading the setting…'
      : cleanup.days === 0
        ? 'Off: Recued keeps every request you turned away, with what the visitor sent, because a request can be evidence.'
        : `On: Recued clears a turned-away request ${cleanup.days} ${cleanup.days === 1 ? 'day' : 'days'} after you turned it away, with what the visitor sent when nothing else uses it. A request you keep is never cleared.`;
    box.appendChild(explain);
    const label = doc.createElement('label');
    label.textContent = 'Clear them after this many days (0 keeps them for good)';
    const input = doc.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = '3650';
    input.step = '1';
    input.value = cleanup.draft;
    input.disabled = cleanup.loading || cleanup.days === null;
    input.setAttribute(RECEPTION_INBOX_CLEANUP_ATTR, 'days');
    input.addEventListener('input', () => { cleanup = { ...cleanup, draft: input.value, saved: false }; });
    label.appendChild(input);
    box.appendChild(label);
    const save = makeButton(doc, cleanup.loading ? 'Saving…' : 'Save', () => void saveCleanupDays(),
      { disabled: cleanup.loading || cleanup.days === null, busy: cleanup.loading });
    save.setAttribute(RECEPTION_INBOX_CLEANUP_ATTR, 'save');
    box.appendChild(save);
    if (cleanup.saved || cleanup.error !== null) {
      const status = doc.createElement('p');
      status.setAttribute('role', cleanup.error !== null ? 'alert' : 'status');
      status.className = cleanup.error !== null ? 'reception-inbox-error' : 'reception-inbox-muted';
      status.textContent = cleanup.error ?? 'Saved.';
      box.appendChild(status);
    }
  };

  const renderDetail = (
    parent: HTMLElement,
    detail: ReceptionInboxDetailModel | null,
  ): void => {
    if (detail === null) {
      const empty = doc.createElement('div');
      empty.className = 'reception-inbox-empty';
      empty.textContent = 'Pick something from your inbox.';
      parent.appendChild(empty);
      return;
    }
    const title = doc.createElement(sectionHeadingTag);
    const detailHeadingId = [
      'recued-reception-inbox-detail',
      encodeURIComponent(detail.item.hold_id),
      'title',
    ].join('-');
    title.className = 'reception-inbox-detail-title';
    title.setAttribute('id', detailHeadingId);
    title.setAttribute(
      RECEPTION_INBOX_DETAIL_HEADING_ATTR,
      detail.item.hold_id,
    );
    title.setAttribute('tabindex', '-1');
    title.textContent = detail.item.title;
    parent.appendChild(title);
    const subtitle = doc.createElement('span');
    subtitle.className = 'reception-inbox-detail-subtitle';
    subtitle.textContent = [
      detail.item.subtitle,
      detail.item.when_label,
      detail.item.proposed_action,
    ].filter(Boolean).join(' - ');
    parent.appendChild(subtitle);
    // D-173 D7 — the count, on the surface where the decision is actually made.
    // Own line, same reasoning as the row.
    if (detail.item.overlap_label !== null) {
      const overlap = doc.createElement('span');
      overlap.className = 'reception-inbox-detail-overlap';
      overlap.textContent = detail.item.overlap_label;
      parent.appendChild(overlap);
    }
    if (detail.item.covers_label !== null) {
      const covers = doc.createElement('span');
      covers.className = 'reception-inbox-detail-covers';
      covers.textContent = detail.item.covers_label;
      parent.appendChild(covers);
    }

    const bookingHistory = detail.item.booking_history;
    if (bookingHistory !== null && bookingHistory !== undefined) {
      const history = doc.createElement('section');
      history.className = 'reception-inbox-history';
      parent.appendChild(history);
      const heading = doc.createElement(detailSubheadingTag);
      heading.className = 'reception-inbox-history-title';
      heading.textContent = `Previous bookings (${bookingHistory.total})`;
      history.appendChild(heading);
      if (bookingHistory.entries.length === 0) {
        appendText(doc, history, 'No finished bookings, and no no-shows.');
      } else {
        const list = doc.createElement('ul');
        history.appendChild(list);
        for (const entry of bookingHistory.entries) {
          const row = doc.createElement('li');
          const when = entry.slot_start_at !== undefined
            ? formatClientDateTime(entry.slot_start_at)
            : new Date(entry.state_changed_at).toLocaleDateString();
          row.textContent = `${entry.title} — ${entry.lifecycle_state.replace('_', ' ')} — ${when}`;
          list.appendChild(row);
        }
      }
    }

    const chips = doc.createElement('div');
    chips.className = 'reception-inbox-toolbar';
    chips.style.marginTop = '8px';
    parent.appendChild(chips);
    appendChip(doc, chips, detail.destination_label === null
      ? detail.item.top_tier_label : `After approval · ${detail.destination_label}`);
    appendChip(doc, chips, detail.item.status);
    // Named under the technical bits, where the server gives them. A turned-away
    // request has no operation left to name: no empty chip.
    if (detail.fixed_rows === null && detail.item.operation_id !== '') appendChip(doc, chips, detail.item.operation_id);

    if (detail.attachment !== null) {
      const file = detail.attachment;
      const attachment = doc.createElement('div');
      attachment.className = 'reception-inbox-attachment';
      parent.appendChild(attachment);
      appendText(
        doc,
        attachment,
        `${detail.attachment.filename} - ${detail.attachment.mime_type} - ${detail.attachment.size_label}`,
      );
      attachment.appendChild(doc.createElement('br'));
      appendChip(doc, attachment, `scan ${detail.attachment.scan_label}`);
      if (file.file_id) {
        const preview = doc.createElement('button');
        preview.type = 'button';
        preview.textContent = 'Preview attachment';
        preview.addEventListener('click', () => {
          void openFilePreview(doc, {
            record_id: file.file_id, filename: file.filename,
            ...(file.selection_revision ? { selection_revision: file.selection_revision } : {}),
          }, {
            preview: args => opts.conn('data.file.attachments.preview', args),
            read: args => opts.conn('data.file.read', args),
          });
        });
        attachment.appendChild(preview);
      }
      if (detail.attachment.warning !== null) {
        const warn = doc.createElement('div');
        warn.className = 'reception-inbox-help';
        warn.style.marginTop = '6px';
        warn.textContent = `⚠ ${detail.attachment.warning}`;
        attachment.appendChild(warn);
      }
      // Advisory confirm (N.2) — an `unscanned` / `flagged` attachment attaches
      // once the admin ticks the box (warn-and-confirm, not a hard block). A
      // `pending` scan shows no box: it's a brief self-clearing hold, and
      // approve stays disabled via `approve_disabled_reason`.
      if (detail.attachment.requires_acknowledgement) {
        const label = doc.createElement('label');
        label.className = 'reception-inbox-help';
        label.style.display = 'block';
        label.style.marginTop = '8px';
        const checkbox = doc.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.setAttribute(RECEPTION_INBOX_ACKNOWLEDGE_ATTR, detail.item.hold_id);
        checkbox.checked = state.acknowledge_risk;
        checkbox.disabled = state.in_flight;
        checkbox.addEventListener('change', () => {
          state = { ...state, acknowledge_risk: checkbox.checked };
          render();
        });
        label.appendChild(checkbox);
        label.appendChild(
          doc.createTextNode(detail.item.source_kind === 'intake_form'
            ? ' I have reviewed the attachment and want to continue.'
            : ' I have looked at this file. Attach it anyway'),
        );
        attachment.appendChild(label);
      }
    }

    if (detail.review_body !== null) {
      const summary = doc.createElement('section');
      summary.className = 'reception-inbox-response-summary';
      parent.appendChild(summary);
      const heading = doc.createElement(detailSubheadingTag);
      heading.className = 'reception-inbox-response-title';
      heading.textContent = detail.item.operation_id === 'quote-signoff-release' ? 'Accepted quote and release plan'
        : detail.item.operation_id === 'quote-completion-review' ? 'Delivery and completion review' : 'Submitted answers';
      summary.appendChild(heading);
      const body = doc.createElement('pre');
      body.className = 'reception-inbox-response-body';
      body.textContent = detail.review_body;
      summary.appendChild(body);
    }

    // D-173 D10 — a turned-away request cannot be decided again; what the owner can do is keep it.
    if (detail.item.status === 'dismissed' || detail.item.status === 'expired') {
      renderKeep(parent, detail);
      return;
    }

    const form = doc.createElement('form');
    form.className = 'reception-inbox-form';
    form.setAttribute('aria-labelledby', detailHeadingId);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void approveSelected(detail);
    });
    parent.appendChild(form);

    if (detail.fields.length === 0) {
      const noFields = doc.createElement('div');
      noFields.className = 'reception-inbox-muted';
      // A loop's item has fields the server withholds, not none: an edit
      // would be applied to every item the approval runs.
      noFields.textContent = detail.item.covers_label !== null
        ? "This can't be changed here: a change would apply to every item."
        : 'There is nothing to change here.';
      form.appendChild(noFields);
    }

    const decisionDraft = decisionDrafts.get(detail.item.hold_id);
    for (const field of detail.fields) {
      const wrap = doc.createElement('div');
      wrap.className = 'reception-inbox-field';
      form.appendChild(wrap);
      const label = doc.createElement('label');
      label.textContent = field.required ? `${field.label} *` : field.label;
      wrap.appendChild(label);
      const isDestinationPicker = isReceptionDestinationPickerField(field);
      if (isDestinationPicker) {
        renderDestinationPickerShell(wrap, field);
      } else {
        const control = renderFieldControl(doc, field);
        const controlId = [
          'recued-reception-inbox-field',
          encodeURIComponent(detail.item.hold_id),
          encodeURIComponent(field.key),
        ].join('-');
        label.setAttribute('for', controlId);
        control.setAttribute('id', controlId);
        control.setAttribute('aria-label', field.label);
        control.setAttribute(RECEPTION_INBOX_FIELD_ATTR, field.key);
        const fieldDraft = decisionDraft?.fields.get(field.key);
        if (fieldDraft !== undefined) {
          if (field.type === 'boolean') {
            (control as HTMLInputElement).checked = fieldDraft.checked;
          } else {
            control.value = fieldDraft.value;
          }
        }
        control.disabled = state.in_flight || field.picker_stubbed;
        applyPrivacyMask(control, field);
        if (field.type === 'boolean') {
          label.className = 'reception-inbox-check-field';
          label.appendChild(control);
        } else wrap.appendChild(control);
      }
      const helpParts: string[] = [];
      if (field.privacy !== null) helpParts.push(`privacy: ${field.privacy}`);
      if (field.affects_target) helpParts.push('changes where it goes');
      // The live picker IS the affordance for a resolvable destination — only
      // surface the raw `picker:` hint for a source that is still stubbed.
      if (field.options_source !== null && !isDestinationPicker) {
        helpParts.push(`picker: ${field.options_source}`);
      }
      if (helpParts.length > 0) {
        const help = doc.createElement('div');
        help.className = 'reception-inbox-help';
        help.textContent = helpParts.join(' - ');
        wrap.appendChild(help);
      }
      if (field.affects_target) appendChip(doc, wrap, 'changes where it goes', true);
    }
    // 2026-12-26 — what a yes also decides and has no box: how long an appointment takes, what the visitor answered.
    if (detail.fixed_rows !== null && detail.fixed_rows.length > 0) {
      parent.appendChild(renderFixedRows(doc, detail.fixed_rows));
    }

    const footer = pageScrollRoot ? doc.createElement('footer') : parent;
    const options = pageScrollRoot ? doc.createElement('div') : null;
    if (options !== null) {
      footer.className = 'reception-inbox-decision-footer';
      options.className = 'reception-inbox-decision-options';
      footer.appendChild(options);
      parent.appendChild(footer);
    }
    const appendOption = (kind: 'reason' | 'allow', label: string, open: boolean): HTMLElement | null => {
      if (options === null) return null;
      const disclosure = doc.createElement('details');
      disclosure.setAttribute(DECISION_OPTION_ATTR, kind);
      if (open) disclosure.setAttribute('open', '');
      const summary = doc.createElement('summary');
      summary.textContent = label;
      disclosure.appendChild(summary);
      options.appendChild(disclosure);
      return disclosure;
    };
    const reason = doc.createElement('textarea');
    reason.className = 'reception-inbox-reason';
    reason.setAttribute(RECEPTION_INBOX_REASON_ATTR, '');
    reason.setAttribute('aria-label', 'Why you are saying no');
    reason.placeholder = 'Why you are saying no';
    reason.value = decisionDraft?.reason ?? '';
    reason.disabled = state.in_flight;
    const reasonOption = appendOption(
      'reason',
      decisionDraft?.reason ? 'Edit rejection reason' : 'Add a rejection reason',
      decisionDraft?.reasonOpen === true,
    );
    (reasonOption ?? parent).appendChild(reason);

    const actions = doc.createElement('div');
    actions.className = 'reception-inbox-detail-actions';
    footer.appendChild(actions);
    const approvePending =
      pendingDecisionFocus?.hold_id === detail.item.hold_id
      && pendingDecisionFocus.action === 'approve';
    const approveButton = makeButton(
      doc,
      approvePending ? 'Approving…' : 'Approve',
      () => void approveSelected(detail),
      {
        icon: 'check',
        primary: true,
        disabled:
          !approvePending
          && (
            state.in_flight
            || detail.approve_disabled_reason !== null
            || (detail.attachment?.requires_acknowledgement === true
              && !state.acknowledge_risk)
          ),
        busy: approvePending,
      },
    );
    approveButton.setAttribute(RECEPTION_INBOX_DECISION_ATTR, 'approve');
    actions.appendChild(approveButton);
    // D-177 N.14 — "Approve & allow for this form": rendered ONLY when the
    // hold's ask actually carries the offer (the server-projected hint; the
    // rpc re-verifies at the act site). Refused with edits — the submit
    // path checks and explains rather than silently dropping them.
    // D-341 slice B4 — or "always allow", where the ask offers the form's standing
    // pre-approval instead: the same answer, with no end until the owner ends it.
    if (detail.item.always_allow || detail.item.allow_offer !== null) {
      const allowPending =
        pendingDecisionFocus?.hold_id === detail.item.hold_id
        && pendingDecisionFocus.action === 'approve-allow';
      const allowButton = makeButton(
        doc,
        allowPending
          ? 'Approving & allowing…'
          : detail.item.always_allow
            ? 'Say yes, and always allow this form'
            : `Say yes, and allow this form from now on (${formatAllowBounds(detail.item.allow_offer!)})`,
        () => void approveSelected(detail, { allow: true }),
        {
          disabled:
            !allowPending
            && (
              state.in_flight
              || detail.approve_disabled_reason !== null
              || (detail.attachment?.requires_acknowledgement === true
                && !state.acknowledge_risk)
            ),
          busy: allowPending,
        },
      );
      allowButton.setAttribute(RECEPTION_INBOX_ALLOW_BUTTON_ATTR, '');
      allowButton.setAttribute(
        RECEPTION_INBOX_DECISION_ATTR,
        'approve-allow',
      );
      const allowOption = appendOption('allow', 'Allow future requests', decisionDraft?.allowOpen === true);
      (allowOption ?? actions).appendChild(allowButton);
    }
    const rejectPending =
      pendingDecisionFocus?.hold_id === detail.item.hold_id
      && pendingDecisionFocus.action === 'reject';
    const rejectButton = makeButton(
      doc,
      rejectPending ? 'Rejecting…' : 'Reject',
      () => void rejectSelected(detail),
      {
        icon: 'close',
        danger: true,
        disabled: state.in_flight && !rejectPending,
        busy: rejectPending,
      },
    );
    rejectButton.setAttribute(RECEPTION_INBOX_DECISION_ATTR, 'reject');
    actions.appendChild(rejectButton);
    if (detail.approve_disabled_reason !== null) {
      const disabled = doc.createElement('div');
      disabled.className = 'reception-inbox-help';
      disabled.textContent = detail.approve_disabled_reason;
      footer.appendChild(disabled);
    }
    if (detail.technical_rows.length > 0) {
      const technical = doc.createElement('details');
      technical.className = 'reception-inbox-technical';
      const summary = doc.createElement('summary');
      summary.textContent = `The technical bits (${String(detail.technical_rows.length)})`;
      technical.appendChild(summary);
      technical.appendChild(renderFixedRows(doc, detail.technical_rows));
      parent.appendChild(technical);
    }
    // An older server names them only.
    if (detail.fixed_rows === null && detail.immutable_arg_keys.length > 0) {
      const immutable = doc.createElement('div');
      immutable.className = 'reception-inbox-help';
      immutable.textContent = `You cannot change these: ${detail.immutable_arg_keys.join(', ')}`;
      parent.appendChild(immutable);
    }
  };

  const unsubs: Array<() => void> = [];
  const subscribe = opts.subscribe;
  if (subscribe !== undefined) {
    const onInboxChanged = (): void => {
      if (disposed) return;
      void refresh();
    };
    for (const kind of RECEPTION_INBOX_BROADCAST_KINDS) {
      unsubs.push(subscribe(kind, onInboxChanged));
    }
  }

  void refresh('open');

  return {
    getState: () => ({
      view: state.view,
      items: state.items,
      selected_hold_id: state.selected_hold_id,
      loading: state.loading,
      in_flight: state.in_flight,
      error: state.error,
    }),
    refresh,
    hasInFlightWork: () => !disposed && (state.in_flight || visitorUpdates.hasInFlightWork()),
    select: (holdId) => {
      if (!state.items.some((item) => item.hold_id === holdId)) return;
      targetToSelect = undefined;state = { ...state, selected_hold_id: holdId, error: null, acknowledge_risk: false };
      render();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      visitorUpdates.dispose();
      teardownDestinationPickers();
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          // Isolated teardown.
        }
      }
      unsubs.length = 0;
      root.remove();
    },
  };
};
