/** D-173 P6 - Reception Inbox projection model.
 *
 *  Thin webclient surface: server-supplied `InboxItem[]` in, renderable
 *  grouping/detail/form model out. No engine imports, no target resolution,
 *  no synthetic server state. Mutations are shaped as rpc payloads only.
 */

import {
  askDetailLabel,
  calendarWallClockValue,
  isReceptionInboxRpcErrorCode,
  readArgPath,
  visitorRequestTimeZone,
  type ArgEditField,
  type InboxItem,
  type ReceptionInboxApproveInput,
  type ReceptionInboxApproveResult,
  type ReceptionInboxTopTierKind,
  type ReceptionInboxRejectInput,
  type ReceptionInboxRpcErrorCode,
  type ReceptionInboxScanStatus,
  type ReceptionInboxStatus,
  type ReceptionInboxView,
  type ServerPendingAskDetail,
  type SourceRegistration,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const RECEPTION_INBOX_VIEW_LABELS: Readonly<Record<ReceptionInboxView, string>> = {
  open: 'Open',
  subview: 'Dismissed / expired',
};

export const SOURCE_TOP_TIER_COPY: Readonly<Record<ReceptionInboxTopTierKind, string>> = {
  form_response: 'Form responses',
  task: 'Tasks',
  note: 'Notes',
  commitment: 'Commitments',
  project: 'Projects',
  booking: 'Bookings',
  asset: 'Assets',
  mail_message: 'Mail messages',
  'calendar.event': 'Calendar events',
  contact: 'Contacts',
  file: 'Files',
};

export const RECEPTION_INBOX_ERROR_COPY: Readonly<Record<ReceptionInboxRpcErrorCode, string>> = {
  permission_denied:
    'Only an administrator can see this inbox. Pair this browser again with an administrator key, or open Settings on a device that has one.',
  hold_not_found:
    'That is not waiting any more. Somebody may have dealt with it on another device.',
  edit_not_allowed:
    'You cannot change one of those things here. Load the inbox again and try once more.',
  // D-210 step 2c — a bad VALUE, not a missing permission. The server names the field and
  // what it expected, so the copy hands that through rather than restating it generically:
  // "start_at must be a finite number" is the whole message the owner needs.
  edit_invalid:
    'One of your changes does not fit its box. Check the one marked and try again.',
  attachment_scan_pending:
    'Recued is checking the file for viruses. Try again in a moment.',
  // D-188 — the owner's pause holds an approval back until Resume; saying no still works.
  server_paused:
    'The server is paused. Resume it to approve this; you can still deny it.',
  attachment_unscanned:
    'Nobody has checked this file for viruses. Look at it, then say yes if you still want it.',
  attachment_flagged:
    'The virus check flagged this file. Look at it, then say yes if you still want it.',
  decision_not_recorded: 'Your rejection was not recorded. Open the request again and try once more.',
  not_configured: 'This server cannot keep a turned-away request.',
  request_kept: 'You keep this request. Stop keeping it before you remove it.',
  bad_request: 'Recued could not read that. Load the page again and try once more.',
};

export const RECEPTION_INBOX_APPROVE_NOT_CONFIGURED_COPY =
  "Recued could not let this go, because it has no way to tell you.";

export type ReceptionInboxInputKind =
  | 'text'
  | 'number'
  | 'checkbox'
  | 'datetime-local'
  | 'textarea'
  | 'select';

export interface ReceptionInboxFieldModel {
  key: string;
  label: string;
  type: ArgEditField['type'];
  input_kind: ReceptionInboxInputKind;
  required: boolean;
  privacy: ArgEditField['privacy'] | null;
  masked: boolean;
  affects_target: boolean;
  options_source: string | null;
  /** Empty until a picker-options rpc exists and the mount can hydrate it. */
  options: ReadonlyArray<{ value: string; label: string }>;
  picker_stubbed: boolean;
  value: unknown;
  value_text: string;
  /** 2026-12-26 — of a `datetime`: the zone its box shows the time in, and reads it back in. */
  time_zone: string | null;
  validation: ArgEditField['validation'] | null;
}

export interface ReceptionInboxAttachmentModel {
  file_id: string;
  selection_revision?: string;
  filename: string;
  mime_type: string;
  size: number;
  size_label: string;
  scan_status: ReceptionInboxScanStatus;
  scan_label: string;
  /** `pending` only — a scan is mid-flight; approve genuinely can't proceed
   *  yet (self-clearing once the verdict lands). */
  approve_blocked: boolean;
  /** `unscanned` / `flagged` — advisory: approve proceeds once the admin
   *  acknowledges the risk (warn-and-confirm, not a hard block). */
  requires_acknowledgement: boolean;
  /** A short card warning for a non-`clean` scan state (null when clean). */
  warning: string | null;
}

export interface ReceptionInboxRowModel {
  source_kind: InboxItem['source']['kind'];
  hold_id: string;
  operation_id: string;
  top_tier_kind: ReceptionInboxTopTierKind;
  top_tier_label: string;
  source_label: string;
  title: string;
  subtitle: string | null;
  when: number | null;
  when_label: string | null;
  /** D-173 D7 — "what else is on then", the line the owner judges capacity on.
   *  `null` ⇒ render nothing (not a booking, or the calendar couldn't be read).
   *  NEVER render "0 others" for unknown: silence and zero mean opposite things
   *  here, and the owner acts on the difference. */
  overlap_label: string | null;
  /** How many items one approval runs, when it is more than one ("One approval
   *  covers all 3 items"). `null` ⇒ it runs this item alone. */
  covers_label: string | null;
  /** Owner-only prior completed/no-show history. */
  booking_history: InboxItem['booking_history'] | null;
  proposed_action: string;
  status: ReceptionInboxStatus;
  /** 2026-11-28 — a turned-away request the owner keeps ("Keep this request"): when. Null when not kept. */
  kept_at: number | null;
  attachment: ReceptionInboxAttachmentModel | null;
  /** D-177 N.14 — the "allow for this form" offer as projected by the
   *  server off the hold's real ask (null when the ask carries none). */
  allow_offer: { ttl_ms: number; max_uses: number } | null;
  /** D-341 slice B4 — the ask offers "Always allow for this form" (the form's standing
   *  pre-approval) in place of the session's offer. */
  always_allow: boolean;
}

export interface ReceptionInboxGroupModel {
  top_tier_kind: ReceptionInboxTopTierKind;
  label: string;
  rows: ReadonlyArray<ReceptionInboxRowModel>;
}

export interface ReceptionInboxDetailModel {
  item: ReceptionInboxRowModel;
  destination_label: string | null;
  fields: ReadonlyArray<ReceptionInboxFieldModel>;
  /** Read-only submitted-answer summary for a store-only FormResponse. The
   *  server supplies it as the held operation's immutable `body`; it is never
   *  sent back as an approval edit. */
  review_body: string | null;
  immutable_arg_keys: ReadonlyArray<string>;
  /** 2026-12-26 — the values without a box, in words (`InboxItem.fixed_rows`): those the owner decides on, and those
   *  under "The technical bits". Null from an older server, which the page names them for as before. */
  fixed_rows: ReadonlyArray<ReceptionInboxFixedRow> | null;
  technical_rows: ReadonlyArray<ReceptionInboxFixedRow>;
  attachment: ReceptionInboxAttachmentModel | null;
  approve_disabled_reason: string | null;
}

export interface ReceptionInboxFixedRow {
  label: string;
  value: string;
}

export interface ReceptionInboxModel {
  view: ReceptionInboxView;
  view_label: string;
  total_items: number;
  is_empty: boolean;
  groups: ReadonlyArray<ReceptionInboxGroupModel>;
  selected: ReceptionInboxDetailModel | null;
}

export interface ReceptionInboxListDispatch {
  op: 'reception.inbox.list';
  view: ReceptionInboxView;
}

export interface ReceptionInboxApproveDispatch extends ReceptionInboxApproveInput {
  op: 'reception.inbox.approve';
}

export interface ReceptionInboxRejectDispatch extends ReceptionInboxRejectInput {
  op: 'reception.inbox.reject';
}

export type ReceptionInboxDispatch =
  | ReceptionInboxListDispatch
  | ReceptionInboxApproveDispatch
  | ReceptionInboxRejectDispatch;

export const computeReceptionInboxWhenLabel = (
  ts: number,
  now: number,
): string => {
  const delta = ts - now;
  const abs = Math.abs(delta);
  const suffix = delta >= 0 ? 'from now' : 'ago';
  if (abs < MINUTE_MS) return delta >= 0 ? 'now' : 'just now';
  if (abs < HOUR_MS) {
    const m = Math.max(1, Math.round(abs / MINUTE_MS));
    return `${m} ${m === 1 ? 'minute' : 'minutes'} ${suffix}`;
  }
  if (abs < DAY_MS) {
    const h = Math.max(1, Math.round(abs / HOUR_MS));
    return `${h} ${h === 1 ? 'hour' : 'hours'} ${suffix}`;
  }
  const d = Math.max(1, Math.round(abs / DAY_MS));
  return `${d} ${d === 1 ? 'day' : 'days'} ${suffix}`;
};

/** D-173 D7 — the "what else is on then" line the owner judges capacity on.
 *
 *  Since the substrate stopped refusing overlapping bookings (2026-07-16), THIS
 *  LINE IS THE SAFETY MECHANISM. Nothing else stands between the owner and an
 *  unnoticed double-book; they will approve a third booking on the strength of
 *  it reading "2 others". So it is written to the [[substrate_enforces_humans]]
 *  rule — *a check that looks like assurance but isn't is worse than none* —
 *  which here means three things:
 *
 *    1. `null` when unknown. Absent count ⇒ NO LINE. Rendering "0 others" for
 *       "I couldn't look" states the opposite of the truth on the one surface
 *       where it will be acted on.
 *    2. A partial read SAYS SO. `unreadable_calendars > 0` ⇒ the count is a
 *       FLOOR ("at least N"), never a total. An owner reading a confident "1"
 *       when the truth is "1 that I could see" was misled by this function.
 *    3. Zero is worth saying OUT LOUD. "Nothing else booked then" is a real,
 *       useful answer and materially different from silence — it is the
 *       difference between "I checked, you're clear" and "I didn't check".
 *
 *  Returns null (render nothing) when there is no count. */
export const computeReceptionInboxOverlapLabel = (
  overlap: InboxItem['calendar_overlap'],
): string | null => {
  if (overlap === undefined) return null;
  const { count, unreadable_calendars } = overlap;
  const partial = unreadable_calendars > 0;
  // A partial read can never claim "nothing else" — the thing it didn't read is
  // exactly where the clash might be.
  if (count === 0 && !partial) return 'Nothing else booked then';
  const noun = count === 1 ? 'booking' : 'bookings';
  const body = partial
    ? `At least ${count} other ${noun} then`
    : `${count} other ${noun} then`;
  if (!partial) return body;
  const cal = unreadable_calendars === 1 ? 'calendar' : 'calendars';
  return `${body} — ${unreadable_calendars} ${cal} could not be read`;
};

/** The held item is one of a loop's items, and approving it runs the rest too.
 *  An inexact count is an upper bound, so it says "up to" — the same count and
 *  wording as the hold's ask. A count that could not be one renders nothing. */
export const computeReceptionInboxCoversLabel = (
  covers: InboxItem['approval_covers'],
): string | null => {
  if (covers === undefined || !Number.isInteger(covers.count) || covers.count < 2) return null;
  return covers.exact
    ? `One approval covers all ${covers.count} items`
    : `One approval covers up to ${covers.count} items`;
};

export const formatReceptionInboxFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(kib >= 10 ? 0 : 1)} KiB`;
  const mib = kib / 1024;
  if (mib < 1024) return `${mib.toFixed(mib >= 10 ? 0 : 1)} MiB`;
  const gib = mib / 1024;
  return `${gib.toFixed(gib >= 10 ? 0 : 1)} GiB`;
};

const SCAN_STATUS_WARNING: Readonly<Record<ReceptionInboxScanStatus, string | null>> = {
  clean: null,
  pending: 'Checking the file for viruses…',
  unscanned: 'Nobody has checked this file for viruses.',
  flagged: 'The virus check flagged this file.',
};

export const buildReceptionInboxAttachmentModel = (
  attachment: InboxItem['attachment'],
): ReceptionInboxAttachmentModel | null => {
  if (attachment === undefined) return null;
  return {
    file_id: attachment.file_id,
    ...(attachment.selection_revision ? { selection_revision: attachment.selection_revision } : {}),
    filename: attachment.filename,
    mime_type: attachment.mime_type,
    size: attachment.size,
    size_label: formatReceptionInboxFileSize(attachment.size),
    scan_status: attachment.scan_status,
    scan_label: attachment.scan_status.replace(/_/g, ' '),
    approve_blocked: attachment.scan_status === 'pending',
    requires_acknowledgement:
      attachment.scan_status === 'unscanned' || attachment.scan_status === 'flagged',
    warning: SCAN_STATUS_WARNING[attachment.scan_status],
  };
};

const sourceLabel = (item: InboxItem): string => {
  const base =
    item.source.kind === 'vendor' && item.source.vendor
      ? item.source.vendor
      : item.source.kind.replace(/_/g, ' ');
  return item.source.endpoint_id ? `${base} - ${item.source.endpoint_id}` : base;
};

export const buildReceptionInboxRowModel = (
  item: InboxItem,
  now: number,
): ReceptionInboxRowModel => ({
  source_kind: item.source.kind,
  hold_id: item.hold_id,
  operation_id: item.operation_id,
  top_tier_kind: item.top_tier_kind,
  top_tier_label: SOURCE_TOP_TIER_COPY[item.top_tier_kind],
  source_label: sourceLabel(item),
  title: item.preview.title,
  subtitle: item.preview.subtitle ?? null,
  when: item.preview.when ?? null,
  when_label:
    item.preview.when !== undefined
      ? computeReceptionInboxWhenLabel(item.preview.when, now)
      : null,
  overlap_label: computeReceptionInboxOverlapLabel(item.calendar_overlap),
  covers_label: computeReceptionInboxCoversLabel(item.approval_covers),
  booking_history: item.booking_history ?? null,
  proposed_action: item.proposed_action,
  status: item.status,
  kept_at: item.kept_at ?? null,
  attachment: buildReceptionInboxAttachmentModel(item.attachment),
  allow_offer: item.allow_offer ?? null,
  always_allow: item.always_allow === true,
});

const MULTILINE_STRING_FIELD = /(?:^|[._-])(body|content|description|details?|message|notes?|summary)(?:$|[._-])/i;

const inputKindForField = (
  field: ArgEditField,
  value: unknown,
): ReceptionInboxInputKind => {
  if (field.options_source) return 'select';
  switch (field.type) {
    case 'string': {
      const label = field.label ?? '';
      const text = typeof value === 'string' ? value : '';
      return MULTILINE_STRING_FIELD.test(field.key)
        || MULTILINE_STRING_FIELD.test(label)
        || text.includes('\n')
        || text.length > 120
        ? 'textarea'
        : 'text';
    }
    case 'number':
      return 'number';
    case 'boolean':
      return 'checkbox';
    case 'datetime':
      return 'datetime-local';
    case 'json':
      return 'textarea';
  }
};

/** The zone the owner's own times read in on this device. */
const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const valueToReceptionInboxInputText = (
  value: unknown,
  type: ArgEditField['type'],
  time_zone: string = browserTimeZone(),
): string => {
  if (value === undefined || value === null) return '';
  if (type === 'datetime') {
    // 2026-12-26 — the box showed Greenwich's time and read a change as the browser's own: moving an appointment in Paris
    // by a quarter of an hour moved it by an hour and a quarter.
    if (typeof value === 'number' && Number.isFinite(value)) return calendarWallClockValue(value, time_zone);
    // A time given as text with its zone is a moment too; one without a zone is that clock time.
    if (typeof value === 'string') {
      const at = /T.*(?:Z|[+-]\d{2}:?\d{2})$/u.test(value) ? Date.parse(value) : NaN;
      if (Number.isFinite(at)) return calendarWallClockValue(at, time_zone);
      // A day alone is its midnight. What the box cannot show leaves it empty, and an empty box left alone is no change.
      const text = /^\d{4}-\d{2}-\d{2}$/u.test(value) ? `${value}T00:00` : value.slice(0, 16);
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(text) ? text : '';
    }
  }
  if (type === 'json') {
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }
  if (type === 'boolean') return value === true ? 'true' : 'false';
  return String(value);
};

export const buildReceptionInboxFieldModel = (
  field: ArgEditField,
  args: Readonly<Record<string, unknown>>,
  /** The zone the request names (`visitorRequestTimeZone`). Without one, this device's. */
  request_time_zone?: string,
): ReceptionInboxFieldModel => {
  const value = readArgPath(args, field.key);
  const optionsSource = field.options_source ?? null;
  const time_zone = field.type === 'datetime' ? request_time_zone ?? browserTimeZone() : null;
  return {
    key: field.key,
    label: field.label ?? field.key,
    type: field.type,
    input_kind: inputKindForField(field, value),
    required: field.required === true,
    privacy: field.privacy ?? null,
    masked: field.privacy !== undefined,
    affects_target: field.affects_target === true,
    options_source: optionsSource,
    options: [],
    picker_stubbed: optionsSource !== null,
    value,
    value_text: valueToReceptionInboxInputText(value, field.type, time_zone ?? undefined),
    time_zone,
    validation: field.validation ?? null,
  };
};

/** The ONE `options_source` key the reception packs declare on the held-op
 *  destination field (`source_id` / `destination_source_id`, label
 *  "Destination" — see `community/packs/recued-core/reception-*.json`). The
 *  inbox resolves it client-side to the work-entity Source registry via
 *  `work_entity.source.list`. Any other `options_source` stays the
 *  "Picker unavailable" stub until it grows its own resolver. */
export const RECEPTION_DESTINATION_SOURCES_OPTIONS_SOURCE =
  'reception_destination_sources';

/** A ref-picker option projected from a Source — the structural subset the
 *  ui-shared `RefPicker.RefPickerOption` needs, kept import-free so this
 *  model module stays a leaf over `@recued/contracts`. */
export interface ReceptionDestinationOption {
  id: string;
  label: string;
  /** Optional second line. Omitted for destinations, whose label already
   *  names both the kind and the Source — see the mapper below. */
  sublabel?: string;
}

/** True for a destination field the inbox can hydrate into a live ref-picker
 *  (vs. the stub for an unknown `options_source`). Key-agnostic — matches on
 *  the declared `options_source`, so `source_id` and `destination_source_id`
 *  both resolve. */
export const isReceptionDestinationPickerField = (
  field: ReceptionInboxFieldModel,
): boolean =>
  field.options_source === RECEPTION_DESTINATION_SOURCES_OPTIONS_SOURCE;

/** Kind names in the DESTINATION voice. Deliberately not
 *  {@link SOURCE_TOP_TIER_COPY}, which is PLURAL because it heads a group of
 *  rows ("Tasks" over N tasks). A destination names the ONE thing this
 *  request is about to become, so it reads "Task" — and bending one map to
 *  both jobs would make every group heading singular to fix a picker. */
const DESTINATION_KIND_COPY: Readonly<
  Record<ReceptionInboxTopTierKind, string>
> = {
  form_response: 'Form response',
  task: 'Task',
  note: 'Note',
  commitment: 'Commitment',
  project: 'Project',
  booking: 'Booking',
  asset: 'Asset',
  mail_message: 'Mail message',
  'calendar.event': 'Calendar event',
  contact: 'Contact',
  file: 'File',
};

/** Project the work-entity Source registry into destination ref-picker
 *  options. Only write-capable + enabled Sources can receive a reception
 *  materialisation (the boot wire registers builtins `write_capable: true`;
 *  unproven external Sources stay `false` until a write succeeds), so
 *  read-only / disabled Sources are excluded rather than offered as a
 *  destination that would fail at approve.
 *
 *  ⛔ THE KIND LEADS THE LABEL, AND THE LABEL CARRIES BOTH FACTS. The Source
 *  name alone cannot identify a destination: `autoRegisterRecuedBuiltinSources`
 *  labels EVERY built-in "Recued built-in" — one per kind — so a label of
 *  `source_label` rendered four identical rows, and the ref-picker commits
 *  the LABEL alone into its input (correctly: it is a name→id combobox, and
 *  a sublabel there is the record id on other consumers). The kind was in
 *  the sublabel, which the collapsed input never shows, so whichever of the
 *  four you picked the field then read "Recued built-in".
 *
 *  ⚠ And the mirror of that bug is why the Source name stays: a kind-only
 *  label collides the moment a second Source serves one kind — D-129/D-130
 *  register `hubspot.<conn>.task` / `salesforce.<conn>.task`, which are
 *  filtered out here only until their first successful write flips
 *  `write_capable`. Naming both is what is true in either world. */
export const mapSourceRegistrationsToDestinationOptions = (
  sources: ReadonlyArray<SourceRegistration>,
): ReceptionDestinationOption[] =>
  sources
    .filter((source) => source.write_capable === true)
    .map((source) => ({
      id: source.id,
      // No sublabel: it would repeat the half of the label sitting beside
      // it. The label is self-sufficient because it HAS to be — the commit
      // path shows nothing else.
      label: `${DESTINATION_KIND_COPY[source.top_tier_kind]} · ${source.source_label}`,
    }));

/** Decide whether a staged destination pick is a real edit: a non-empty id
 *  that differs from the held op's current arg value. Empty or unchanged →
 *  no edit (the picker never force-clears a destination the op already
 *  carries). Pure, for unit coverage of the collect path. */
export const resolveReceptionDestinationEdit = (
  field: ReceptionInboxFieldModel,
  pickedId: string | null | undefined,
): { include: boolean; value?: string } => {
  const id = typeof pickedId === 'string' ? pickedId.trim() : '';
  if (id === '') return { include: false };
  if (id === field.value) return { include: false };
  return { include: true, value: id };
};

export const buildReceptionInboxDetailModel = (
  item: InboxItem,
  now: number,
): ReceptionInboxDetailModel => {
  const editable = new Set(item.arg_schema.fields.map((f) => f.key));
  // A group such as a contact's `body.properties` counts by its parts: each has a box of its own, or is named here.
  const fixed = (key: string, value: unknown): string[] => editable.has(key) ? []
    : value !== null && typeof value === 'object' && !Array.isArray(value) && [...editable].some((field) => field.startsWith(`${key}.`))
      ? Object.entries(value).flatMap(([name, part]) => fixed(`${key}.${name}`, part))
      : [key];
  const immutable_arg_keys = (item.source.kind === 'quote_signoff' || item.source.kind === 'quote_completion') ? []
    : Object.entries(item.args).flatMap(([key, value]) => fixed(key, value)).sort();
  const attachment = buildReceptionInboxAttachmentModel(item.attachment);
  const approve_disabled_reason =
    attachment?.approve_blocked === true ? 'Recued is checking the file for viruses.' : null;
  const review_body =
    (item.source.kind === 'quote_signoff' || item.source.kind === 'quote_completion') && typeof item.args.summary === 'string'
      ? item.args.summary
      : item.top_tier_kind === 'form_response'
    && typeof item.args.body === 'string'
    && item.args.body.trim().length > 0
      ? item.args.body
      : null;
  const time_zone = visitorRequestTimeZone(item.operation_id, item.args);
  const inWords = (rows: readonly ServerPendingAskDetail[] | undefined, folded: boolean): ReceptionInboxFixedRow[] =>
    (rows ?? []).filter((row) => (row.detail === true) === folded).map((row) => ({ label: askDetailLabel(row.label), value: row.value }));
  return {
    item: buildReceptionInboxRowModel(item, now),
    destination_label: item.source.kind === 'intake_form' && item.args.top_tier_kind === item.top_tier_kind
      && !editable.has('top_tier_kind') ? DESTINATION_KIND_COPY[item.top_tier_kind] : null,
    fields: item.arg_schema.fields.map((field) =>
      buildReceptionInboxFieldModel(field, item.args, time_zone),
    ),
    review_body,
    immutable_arg_keys,
    fixed_rows: item.fixed_rows === undefined ? null : inWords(item.fixed_rows, false),
    technical_rows: item.fixed_rows === undefined ? [] : [
      ...inWords(item.fixed_rows, true),
      // What the chip above named: a turned-away request has no operation left to name.
      ...(item.operation_id === '' ? [] : [{ label: 'Action', value: item.operation_id }]),
    ],
    attachment,
    approve_disabled_reason,
  };
};

export const buildReceptionInboxModel = (args: {
  items: ReadonlyArray<InboxItem>;
  view: ReceptionInboxView;
  selected_hold_id?: string | null;
  now: number;
}): ReceptionInboxModel => {
  const rows = args.items.map((item) => buildReceptionInboxRowModel(item, args.now));
  const groupsByKind = new Map<ReceptionInboxTopTierKind, ReceptionInboxRowModel[]>();
  for (const row of rows) {
    const bucket = groupsByKind.get(row.top_tier_kind) ?? [];
    bucket.push(row);
    groupsByKind.set(row.top_tier_kind, bucket);
  }
  const groups: ReceptionInboxGroupModel[] = [];
  for (const [kind, groupRows] of groupsByKind.entries()) {
    groups.push({
      top_tier_kind: kind,
      label: SOURCE_TOP_TIER_COPY[kind],
      rows: groupRows,
    });
  }
  const selectedItem =
    args.selected_hold_id === undefined || args.selected_hold_id === null
      ? null
      : args.items.find((item) => item.hold_id === args.selected_hold_id) ?? null;
  return {
    view: args.view,
    view_label: RECEPTION_INBOX_VIEW_LABELS[args.view],
    total_items: args.items.length,
    is_empty: args.items.length === 0,
    groups,
    selected:
      selectedItem !== null
        ? buildReceptionInboxDetailModel(selectedItem, args.now)
        : null,
  };
};

export const buildReceptionInboxListDispatch = (
  view: ReceptionInboxView,
): ReceptionInboxListDispatch => ({
  op: 'reception.inbox.list',
  view,
});

export const buildReceptionInboxApproveDispatch = (args: {
  hold_id: string;
  edits: Readonly<Record<string, unknown>>;
  acknowledge_attachment_risk?: boolean;
  /** D-177 N.14 — "Approve & allow for this form" (never combines with
   *  edits; the server refuses the combination). */
  allow?: boolean;
}): ReceptionInboxApproveDispatch => ({
  op: 'reception.inbox.approve',
  hold_id: args.hold_id,
  edits: { ...args.edits },
  ...(args.acknowledge_attachment_risk !== undefined
    ? { acknowledge_attachment_risk: args.acknowledge_attachment_risk }
    : {}),
  ...(args.allow === true ? { allow: true } : {}),
});

export const buildReceptionInboxRejectDispatch = (args: {
  hold_id: string;
  reason?: string;
}): ReceptionInboxRejectDispatch => ({
  op: 'reception.inbox.reject',
  hold_id: args.hold_id,
  ...(args.reason !== undefined ? { reason: args.reason } : {}),
});

export const resolveReceptionInboxApproveResultCopy = (
  result: ReceptionInboxApproveResult,
): string | null => {
  if (result.released) return null;
  if (result.reason === 'not_configured') return RECEPTION_INBOX_APPROVE_NOT_CONFIGURED_COPY;
  return "Recued could not let this go.";
};

export const resolveReceptionInboxErrorCopy = (err: unknown): string => {
  const code = err !== null && typeof err === 'object'
    ? (err as { code?: unknown }).code
    : undefined;
  if (isReceptionInboxRpcErrorCode(code)) return RECEPTION_INBOX_ERROR_COPY[code];
  // Humanize the connection codes; a real server error keeps its own message.
  const classified = classifyRpcError(err);
  if (classified.connectionCaused) return classified.copy;
  if (err instanceof Error) return err.message;
  return String(err);
};
