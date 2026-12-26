/** D-173 N.1 / N.2 — Reception Inbox contracts (the review-then-approve
 *  inbox over held `approval_required` operations).
 *
 *  D-173 reframes the D-149 reception "engine half" from auto-materialize
 *  to review-by-default. An incoming visitor request fires a reactive
 *  trigger that invokes an operation marked `approval_required`, so the
 *  D-157 Gateway gate HOLDS the call pending (a `Checkpoint` is minted,
 *  the run anchor carries `'awaiting_approval'`). The Reception Inbox is
 *  the rich view over those held operations, where the user approves
 *  (editing the operation's args first) or rejects.
 *
 *  No new storage table — the inbox is a *view* over the gate's held
 *  operations (filtered to incoming-trigger origin) joined to the source
 *  record (N.1). This file is contracts-only: the `InboxItem` shape +
 *  the `reception.inbox.*` rpc request/result types + the closed error
 *  set. The query / handler / the `checkpoint.arg_overrides` narrow
 *  writer (the N.5 security boundary) live in `recued-server`
 *  (`reception-inbox-handler.ts`).
 *
 *  The editable-args contract this surface drives — `Checkpoint.
 *  arg_overrides` (the boundary), the engine resume merge, and the
 *  `approved_target` recompute — already exists from D-157 N.5 (Round
 *  1). This surface is the ONLY writer of `arg_overrides` (N.5 MUST):
 *  `reception.inbox.approve` validates the user's `edits` against the
 *  operation's `ArgEditSchema` allowlist, writes them to the checkpoint,
 *  and releases the held op through the EXISTING preflight resume path.
 *
 *  Spec: D-173 § N.1 / N.2 / N.5 / N.6 / D10. */

import type { ArgEditField } from './bulk-pack.js';
import {
  isSourceTopTierKind,
  type SourceTopTierKind,
} from './source-primitive.js';
import type { BookingHistorySummary } from './work-entities.js';
import type { ReceptionRecordOpenResult } from './reception-record.js';
import type { ServerPendingAskDetail } from './rpc/server-registry.js';

/** Reception review destinations include every Source-routed top-tier kind
 * plus the canonical `form_response` terminal, which deliberately creates no
 * second entity after approval. */
export type ReceptionInboxTopTierKind = SourceTopTierKind | 'form_response';

export const isReceptionInboxTopTierKind = (
  value: unknown,
): value is ReceptionInboxTopTierKind =>
  value === 'form_response' || isSourceTopTierKind(value);

// ────────────────────────────────────────────────────────────────
// N.6 — ArgEditSchema (the edit-form contract / allowlist)
// ────────────────────────────────────────────────────────────────

/** D-173 N.6 — the resolved edit-form contract for one held operation:
 *  the **allowlist** of args the inbox lets the user edit at approval
 *  time. ONLY the args named here are editable; every other authored /
 *  prefilled arg is immutable (the projection-prefilled value stands).
 *
 *  This is the shared seam between the inbox (`reception.inbox.approve`
 *  validates `edits` against this allowlist before writing them to the
 *  checkpoint) and the resolver Lane (`resolveArgEditSchema`, which
 *  projects `editable_args` ∩ `request_schema` ∩ the materialize
 *  target's entity-field types/privacy into this shape). The element
 *  shape `ArgEditField` is the D-170 operation-family `editable_args`
 *  field (already in `@recued/contracts`); `ArgEditSchema` is the
 *  resolved wrapper.
 *
 *  Security note (N.5 MUST). The allowlist is load-bearing for the
 *  editable-args boundary: `reception.inbox.approve` REJECTS any edit
 *  key absent from `fields` BEFORE writing `checkpoint.arg_overrides`,
 *  so the engine resume merge (which merges `arg_overrides` wholesale)
 *  never sees a non-allowlisted override. The allowlist gate is upstream
 *  of the merge, not in the engine. */
export interface ArgEditSchema {
  /** The editable-arg allowlist. Empty ⇒ the operation exposes no
   *  editable args (approve runs the held op exactly as prefilled; any
   *  non-empty `edits` is rejected). */
  fields: ArgEditField[];
}

/** An editable key may be a single argument, a field under a dotted
 *  argument (HubSpot's `'body.properties': { jobtitle: … }`), or a path
 *  through a whole body. Use the longest literal argument in both directions. */
const argPath = (args: Record<string, unknown>, key: string): string[] => {
  if (!Object.hasOwn(args, key)) {
    for (let end = key.lastIndexOf('.'); end > 0; end = key.lastIndexOf('.', end - 1)) {
      const prefix = key.slice(0, end);
      if (Object.hasOwn(args, prefix)) return [prefix, ...key.slice(end + 1).split('.')];
    }
  }
  return [key];
};

const isArgGroup = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const readArgPath = (args: Record<string, unknown>, key: string): unknown => {
  let value: unknown = args;
  for (const segment of argPath(args, key)) {
    if (!isArgGroup(value) || !Object.hasOwn(value, segment)) return undefined;
    value = value[segment];
  }
  return value;
};

/** The group without one field, and without a group that held nothing else: `{}` would be sent as an empty group. */
const withoutField = (group: Record<string, unknown>, [part = '', ...rest]: string[]): Record<string, unknown> => {
  const { [part]: value, ...others } = group;
  const left = rest.length > 0 && isArgGroup(value) ? withoutField(value, rest) : {};
  return Object.keys(left).length > 0 ? { ...group, [part]: left } : others;
};

/** Apply already validated approval edits. Copy only the groups on the
 *  edited path so the checkpoint, recipe and other loop items stay intact.
 *  Never discard a scalar or list to make room for an unrelated field.
 *
 *  ⛔ `null` is a field the owner emptied. It is not sent, wherever it stands
 *  in the call: sent empty, it would empty what the service has stored, and
 *  nobody would have said so. */
export const mergeArgEdits = (
  args: Record<string, unknown>,
  edits: Record<string, unknown>,
): Record<string, unknown> => {
  let merged = { ...args };
  for (const [key, value] of Object.entries(edits)) {
    if (key.split('.').some(part => part === '__proto__' || part === 'constructor' || part === 'prototype')) continue;
    // Where it stands in the held call: an earlier edit may have taken the last field of its group.
    const path = argPath(args, key);
    if (value === null || value === undefined) {
      if (readArgPath(merged, key) !== undefined) merged = withoutField(merged, path);
      continue;
    }
    let leaf = path.pop()!;
    let group = merged;
    for (const part of path) {
      const child = Object.hasOwn(group, part) ? group[part] : undefined;
      if (child !== undefined && !isArgGroup(child)) {
        group = merged;
        leaf = key;
        break;
      }
      const copy = { ...child };
      group[part] = copy;
      group = copy;
    }
    group[leaf] = value;
  }
  return merged;
};

// ────────────────────────────────────────────────────────────────
// N.1 — InboxItem (a held approval-required operation)
// ────────────────────────────────────────────────────────────────

/** The reception kind an inbox item originated from, or `'vendor'` for
 *  an external-venue (D8) platform-reference origin. Mirrors the D-149
 *  reception endpoint kinds + the vendor sentinel. The inbox shows ONLY
 *  reception-incoming-triggered holds (N.1) — never arbitrary gated ops
 *  — so this discriminator is recovered from the held op's provenance
 *  (the incoming-trigger origin the gate recorded), not authored. */
export type ReceptionInboxSourceKind =
  | 'reception_page'
  | 'scheduling_link'
  | 'intake_form'
  | 'drop_link'
  | 'approval_link'
  | 'quote_signoff'
  | 'quote_completion'
  | 'status_link'
  | 'vendor';

/** Attachment scan-status (D-172 N.1). A scanner pack (ClamAV / Windows Defender,
 *  D-173 P5 part B) writes `clean` / `flagged`; absent one, drops stay `unscanned`.
 *  The inbox `approve` gate is ADVISORY (N.2): `clean` passes silently; `pending`
 *  is a brief self-clearing hold (a scan is mid-flight, not acknowledgeable);
 *  `unscanned` (not yet scanned) and `flagged` are refused only until the admin
 *  passes `acknowledge_attachment_risk` (warn-and-confirm, not a hard block). */
export type ReceptionInboxScanStatus = 'pending' | 'clean' | 'flagged' | 'unscanned';

/** Lifecycle of an inbox item. `pending` / `requires_review` are the
 *  open view; `dismissed` / `expired` are the subview (D10 — reject →
 *  dismissed; a past-slot booking → expired). */
export type ReceptionInboxStatus = 'pending' | 'requires_review' | 'dismissed' | 'expired';

/** D-173 N.1 — one inbox item = one held `approval_required` operation,
 *  rendered with the operation's prefilled args + the source record for
 *  context. NOT a stored row — the inbox reads the gate's held
 *  operations (filtered to incoming-trigger origin) joined to the source
 *  record. */
export interface InboxItem {
  /** The D-157 gate hold this item represents — the held run's
   *  `Checkpoint.checkpoint_id`. The stable handle `reception.inbox.
   *  {approve,reject}` address the hold by. */
  hold_id: string;
  /** `<ingredient>.<op>` — the projection / write-back operation the
   *  gate is holding. Drives the `ArgEditSchema` resolution (the edit
   *  form) + the audit attribution. */
  operation_id: string;
  /** Destination class → inbox grouping (D2) + Source routing (D5). */
  top_tier_kind: ReceptionInboxTopTierKind;
  /** Where the held op came from — the incoming-trigger origin the gate
   *  recorded. `record_ref` points at the source record (the pending
   *  visitor submission / booking / drop) for the join + open-on-demand
   *  PII reveal. */
  source: {
    kind: ReceptionInboxSourceKind;
    endpoint_id?: string;
    vendor?: string;
    record_ref: string;
  };
  /** The operation's prefilled args (by the projection), editable at
   *  approval per the `arg_schema` allowlist (D4). Concrete values —
   *  what the held op will dispatch with absent any edit. */
  args: Record<string, unknown>;
  /** The edit-form allowlist (N.6) — which `args` keys the user may
   *  edit + their edit-facets. Resolved from the core-pack composition's
   *  `editable_args` (D4). An empty `fields` ⇒ approve-as-prefilled. */
  arg_schema: ArgEditSchema;
  /** 2026-12-26 — every value of `args` that `arg_schema` offers no box for, worded as the approval's card words it: how
   *  long an appointment takes ("Length", "60 minutes"), what the visitor answered. The page named such a value and never
   *  showed it. `detail`: one no person can read, for "The technical bits". Absent from an older server, and where one
   *  approval runs several items or the page shows the whole request in another way. */
  fixed_rows?: readonly ServerPendingAskDetail[];
  /** The card preview — REDACTED (sealed visitor PII stays sealed until
   *  the user opens the item; I-3). Never carries un-revealed PII. */
  preview: {
    title: string;
    subtitle?: string;
    /** Unix-ms — e.g. a booking's proposed slot time. */
    when?: number;
  };
  /** Present iff the held op carries a drop / upload_doc attachment
   *  (D-172 N.1). `approve` gates on `scan_status` (N.2). */
  attachment?: {
    file_id: string;
    filename: string;
    mime_type: string;
    size: number;
    scan_status: ReceptionInboxScanStatus;
    selection_revision?: string;
  };
  /** Human-readable summary of what approve will do (e.g. "Create a
   *  commitment", "Add a contact"). */
  proposed_action: string;
  /** D-173 D7 — what else is already on the owner's calendar at this item's
   *  proposed time. Present only for time-framed items (a booking); absent for
   *  every other kind, and absent when the calendar cannot be reached.
   *
   *  **This is a safety mechanism, not a decoration.** Since the overlap
   *  refusal was retired (2026-07-16), the substrate no longer decides how many
   *  bookings may share an instant — capacity is a judgment only the owner can
   *  make (a 100-table restaurant holds 100 at once). The machine counts; the
   *  owner decides. This field is the count they decide on, and D7's
   *  *"confirmed at approval"* is the decision.
   *
   *  Structured, never a pre-rendered string, and never a bare number: a count
   *  is a CLAIM about the world, and a claim built on a partial read must be
   *  able to say so. `unreadable_calendars > 0` ⇒ `count` is a FLOOR, and the
   *  renderer must not present it as a total — an owner who reads "2" and acts
   *  on it when the truth is "2 that I could see" was misled by a check that
   *  looked like assurance. Absent ⇒ render nothing; never render 0 for
   *  "unknown". */
  calendar_overlap?: {
    /** Non-cancelled events overlapping `[start, end)` of the proposed slot,
     *  across every readable calendar. EXCLUDES this item itself — it has not
     *  been approved, so it is not on the calendar yet. */
    count: number;
    /** The window counted, echoed so the surface can name the span it is
     *  talking about ("12:00–14:00") rather than restating the slot and hoping
     *  they match. */
    window_start: number;
    window_end: number;
    /** How many calendars were successfully read. */
    calendars_read: number;
    /** How many could NOT be read. `> 0` ⇒ `count` is a floor; the surface must
     *  disclose the gap rather than imply completeness. */
    unreadable_calendars: number;
  };
  /** Owner-only prior completed/no-show history for the opaque contact linked
   *  to a scheduling request. Never projected onto visitor/public surfaces. */
  booking_history?: BookingHistorySummary;
  /** How many calls approving this item runs, when that is more than one: the
   *  run paused a loop (`foreach`) at this item, and one approval runs it and
   *  every remaining item of the step on the same account. Absent ⇒ one call.
   *
   *  A count, never a string, and it says whether it is exact. `exact: false` is
   *  an UPPER BOUND — the items could not be listed, and one aimed at another
   *  account is asked about on its own — so the surface words it "up to", as the
   *  hold's ask does. Such an item offers no edits (`arg_schema.fields` is
   *  empty): an edit would be applied to every one of the items. */
  approval_covers?: { count: number; exact: boolean };
  /** D-177 N.14 — the "allow for this form" offer AS RAISED on the hold's
   *  ask (the `(reception, anonymous)` seed's bounds), read off the real
   *  ask row — a rendering hint for the "Approve & allow" affordance.
   *  Absent ⇒ no affordance (unseeded cell / partially-composed boot /
   *  the ask never carried the option). The approve rpc RE-VERIFIES at
   *  the act site regardless — this field never authorizes anything. */
  allow_offer?: { ttl_ms: number; max_uses: number };
  /** D-341 slice B4 — the hold's ask offers "Always allow for this form" (the form's standing
   *  pre-approval, in place of the session's "allow for this form"): a rendering hint for "Say
   *  yes, and always allow this form". Approving with `allow` then answers with it. Re-verified at
   *  the act site. */
  always_allow?: true;
  /** Lifecycle — `pending` / `requires_review` are open; `dismissed` /
   *  `expired` are the subview (D10). */
  status: ReceptionInboxStatus;
  /** 2026-11-28 — a turned-away request the owner keeps ("Keep this request"): when they kept it. The
   *  cleanup never takes it. Absent when not kept, and on every open item. */
  kept_at?: number;
}

// ────────────────────────────────────────────────────────────────
// N.2 — reception.inbox.* rpc (closed set)
// ────────────────────────────────────────────────────────────────

/** Which inbox slice `reception.inbox.list` returns — `'open'`
 *  (`pending` / `requires_review`, default) or `'subview'`
 *  (`dismissed` / `expired`, D10). */
export type ReceptionInboxView = 'open' | 'subview';

/** `reception.inbox.list` request. */
export interface ReceptionInboxListInput {
  /** Which slice — defaults to `'open'`. */
  view?: ReceptionInboxView;
  /** Optional filter by originating reception kind. */
  source?: ReceptionInboxSourceKind;
  /** Opaque forward cursor returned by a prior page. */
  cursor?: string;
  /** Page size cap. The handler clamps to a sane ceiling. */
  limit?: number;
}

/** `reception.inbox.list` result — the projected items + an optional
 *  next-page cursor. */
export interface ReceptionInboxListResult {
  items: InboxItem[];
  cursor?: string;
}

/** `reception.inbox.approve` request. Validates `edits` against the
 *  item's `arg_schema` allowlist (N.6) → writes them to
 *  `checkpoint.arg_overrides` (the N.5 boundary) → recomputes
 *  `approved_target` from the merged args → releases the held op through
 *  the EXISTING preflight resume path. */
export interface ReceptionInboxApproveInput {
  /** The hold to approve — an `InboxItem.hold_id`. */
  hold_id: string;
  /** Optional arg edits. Every key MUST be in the item's `arg_schema`
   *  allowlist (a non-allowlisted key is REJECTED before any write). */
  edits?: Record<string, unknown>;
  /** D-172 Q2 — the admin's explicit acknowledgement to attach an attachment
   *  whose scan is not `clean`: `unscanned` (no scanner wired) or `flagged`
   *  (the scanner flagged it). The scan gate is ADVISORY — it warns + requires
   *  this ack, never a hard block (the human reviewing the drop IS the gate).
   *  Ignored for `clean` items; a `pending` item (scan mid-flight) is briefly
   *  held regardless (not acknowledgeable — the verdict is imminent). */
  acknowledge_attachment_risk?: boolean;
  /** D-177 N.14 — "Approve & allow for this form": answer the hold's ask
   *  with `allow_session` instead of `approve` (D-341 B4: with `allow_trigger`, the form's standing
   *  pre-approval, when that is what the ask offers), minting the door-bound
   *  session grant that absorbs this form's subsequent fires until its
   *  TTL / uses run out. REFUSED when combined with non-empty `edits` (an
   *  edited approval is proof the pipe's output wasn't right — it earns
   *  no standing trust) and when the hold's ask carries no offer
   *  (re-verified at the act site; `submitAnswer` would otherwise
   *  silently no-op an un-offered option). */
  allow?: boolean;
}

/** `reception.inbox.approve` result. */
export interface ReceptionInboxApproveResult {
  /** Echoes the approved hold. */
  hold_id: string;
  /** `true` only once the held op was released through the resume path. */
  released: boolean;
  /** Why the held op could not be released. Present only when
   *  `released` is `false`. */
  reason?: 'not_configured';
  /** The arg keys the user edited (allowlist-validated) — the changed
   *  set the D-120 "approved with edits" audit row recorded. Empty when
   *  approve carried no edits or release was not configured. */
  edited_keys: string[];
}

/** `reception.inbox.reject` request. Moves the item to the subview
 *  (status `dismissed`) + frees any slot hold (D7). */
export interface ReceptionInboxRejectInput {
  /** The hold to reject — an `InboxItem.hold_id`. */
  hold_id: string;
  /** Optional free-text reason recorded on the audit row. */
  reason?: string;
}

/** `reception.inbox.reject` result. */
export interface ReceptionInboxRejectResult {
  hold_id: string;
  /** `'dismissed'` — the subview status the item moved to (D10). */
  status: 'dismissed';
}

/** 2026-11-28 (the owner: "Build all four, with cleanup off by default") — `reception.inbox.keep`: keep one
 *  turned-away request past the cleanup (D10's `auto_cleanup_days`), as evidence, or stop keeping it. */
export interface ReceptionInboxKeepInput {
  hold_id: string;
  keep: boolean;
}

export interface ReceptionInboxKeepResult {
  hold_id: string;
  /** When it was kept (the first time, if kept twice); null once it is no longer kept. */
  kept_at: number | null;
}

/** One turned-away request in `reception.inbox.export` (the owner: "For export, one JSON file fine"). */
export interface ReceptionInboxExportItem {
  hold_id: string;
  status: 'dismissed' | 'expired';
  top_tier_kind: ReceptionInboxTopTierKind;
  reason?: string;
  dismissed_at: number;
  kept_at?: number;
  /** What the request pointed at, as stored: a form post's or booking request's id, or another record's. */
  record_ref: string;
  /** What the visitor sent, opened as `reception.record.open` opens it. Null with `details_note` when the
   *  request pointed at no form post or booking request (a drop, an approval, a quote), or it could not be
   *  opened. */
  details: ReceptionRecordOpenResult | null;
  /** A drop: what the visitor sent with the file, and the file as Data → Files holds it (2026-11-28). */
  drop?: ReceptionInboxExportDrop;
  /** Why neither `details` nor `drop` is there: the request pointed at no form post, booking request or
   *  drop (an approval, a quote), or what it pointed at could not be opened. */
  details_note?: 'not_a_form_post' | 'unreadable';
}

/** A drop in the export. The file's bytes stay in Data → Files: the export names the file, and Data → Files
 *  downloads it. */
export interface ReceptionInboxExportDrop {
  filename: string;
  mime_type: string;
  size_bytes: number;
  received_at: number;
  visitor_email: string | null;
  visitor_name: string | null;
  visitor_note: string | null;
  /** The file in Data → Files, when the drop link made one. */
  file_record_id: string | null;
}

/** `reception.inbox.export` — every turned-away request, newest first, in one file. Owner only. */
export interface ReceptionInboxExportResult {
  exported_at: number;
  items: ReceptionInboxExportItem[];
}

/** 2026-11-28 — `reception.inbox.remove`: the owner removes one turned-away request. The owner: *"if an inbox
 *  file is already becoming a data->file, then it should not be removed along with the purge. though we can
 *  offer per entry removal to remove the linked file together? that way user can clean up the linked files
 *  on entries that don't matter anymore when purge is off"*. `preview: true` says what would go and changes
 *  nothing. A request the owner keeps is refused (`request_kept`): stop keeping it first. */
export interface ReceptionInboxRemoveInput {
  hold_id: string;
  preview?: boolean;
}

/** Why what the visitor sent stays when its request goes: something was made from it (`used`), another
 *  turned-away request points at it (`another_request`), or a request still waiting for the owner names it
 *  (`waiting`). */
export type ReceptionInboxDetailsStay = 'used' | 'another_request' | 'waiting';

export interface ReceptionInboxRemoveResult {
  hold_id: string;
  /** True once the request is gone; false on a preview. */
  removed: boolean;
  /** What the visitor sent that Recued holds: a form post's or booking request's answers (`form_post`), or
   *  a drop's sealed email, name and note (`drop`). `goes`: deleted with the request (on a preview, would
   *  be). Null when the request points at nothing the visitor sent (an approval, a quote). */
  details: { kind: 'form_post' | 'drop'; goes: boolean; stays_because?: ReceptionInboxDetailsStay } | null;
  /** A drop's file in Data → Files. ⛔ This method never deletes it: once there it is the owner's file, and
   *  Data → Files' own delete (`data.file.usage`, then `data.file.mutate`) takes it, with its checks, when the
   *  owner chooses "Remove the request and its file". */
  file: { record_id: string; filename: string } | null;
}

// ────────────────────────────────────────────────────────────────
// Closed error set
// ────────────────────────────────────────────────────────────────

/** D-173 N.2 — the closed `reception.inbox.*` rpc error set. */
export type ReceptionInboxRpcErrorCode =
  /** Caller is not a paired admin client (D-121). */
  | 'permission_denied'
  /** The `hold_id` resolves to no held operation (consumed / never
   *  existed / not a reception-incoming hold). */
  | 'hold_not_found'
  /** An `edits` key is absent from the item's `ArgEditSchema` allowlist
   *  (N.6) — the editable-args boundary rejection. */
  | 'edit_not_allowed'
  /** D-210 step 2c — the key IS editable, but the VALUE does not match the field's declared
   *  shape (`type`, `required`, `validation.min` / `max` / `pattern`).
   *
   *  ⛔ DISTINCT from `edit_not_allowed` on purpose. That one is a CAPABILITY answer — "you
   *  may not edit this key". This is a DATA FACT — "that value is the wrong shape". Folding
   *  them together would tell an owner they lack permission when they made a typo, which is
   *  the wrong sentence AND the wrong next action. */
  | 'edit_invalid'
  /** The held op's attachment is being scanned (`pending`) — approve is held
   *  briefly until the verdict lands (self-clearing; N.2 / D-172 Q2). */
  | 'attachment_scan_pending'
  /** The held op's attachment has not been virus-scanned (`unscanned` — no
   *  scanner is wired) and `acknowledge_attachment_risk` was not supplied: the
   *  advisory warn-and-confirm gate (N.2 / D-172 Q2). */
  | 'attachment_unscanned'
  /** The held op carries a `flagged` attachment and `acknowledge_attachment_risk`
   *  was not supplied (N.2 / D-172 Q2). */
  | 'attachment_flagged'
  /** D-188 — the owner paused the server: a held item came in through a door, which the pause
   *  stops, so it cannot be approved until Resume (the owner's ruling of 2026-11-08). Denying
   *  still works. */
  | 'server_paused'
  /** The rejection was not accepted; no dismissal history was written. */
  | 'decision_not_recorded'
  /** 2026-11-28 — this server's inbox store cannot keep a turned-away request (`reception.inbox.keep`). */
  | 'not_configured'
  /** 2026-11-28 — `reception.inbox.remove` of a request the owner keeps: stop keeping it first. */
  | 'request_kept'
  /** Malformed request shape. */
  | 'bad_request';

/** Compile-time exhaustive keying of the union above. `ReadonlyArray<Union>`
 *  happily accepts a SUBSET, so a hand-maintained list rots silently — and did:
 *  `edit_invalid` (D-210 step 2c) was in the union and had authored webclient
 *  copy, but was missing from the list, so `isReceptionInboxRpcErrorCode`
 *  rejected it and the surface fell through to the raw server message. A
 *  `Record` refuses to compile with a member missing; the list derives from it,
 *  so the two cannot disagree again. */
const RECEPTION_INBOX_RPC_ERROR_CODE_MAP: Readonly<
  Record<ReceptionInboxRpcErrorCode, true>
> = {
  permission_denied: true,
  hold_not_found: true,
  decision_not_recorded: true,
  edit_not_allowed: true,
  edit_invalid: true,
  attachment_scan_pending: true,
  attachment_unscanned: true,
  attachment_flagged: true,
  server_paused: true,
  not_configured: true,
  request_kept: true,
  bad_request: true,
};

export const RECEPTION_INBOX_RPC_ERROR_CODES: ReadonlyArray<ReceptionInboxRpcErrorCode> =
  Object.keys(RECEPTION_INBOX_RPC_ERROR_CODE_MAP) as ReadonlyArray<ReceptionInboxRpcErrorCode>;

export const RECEPTION_INBOX_RPC_ERROR_CODE_SET: ReadonlySet<ReceptionInboxRpcErrorCode> =
  new Set(RECEPTION_INBOX_RPC_ERROR_CODES);

export const isReceptionInboxRpcErrorCode = (
  value: unknown,
): value is ReceptionInboxRpcErrorCode =>
  typeof value === 'string'
  && RECEPTION_INBOX_RPC_ERROR_CODE_SET.has(value as ReceptionInboxRpcErrorCode);

// ────────────────────────────────────────────────────────────────
// Local rpc-registry fragment (the slice's typed method map)
// ────────────────────────────────────────────────────────────────

/** The `reception.inbox.*` method map — an `RpcRegistry`-shaped fragment
 *  the `recued-server` inbox handler slice types against directly.
 *
 *  Why a local fragment, not entries on the global `ServerRpcRegistry`:
 *  the inbox is wired into server boot by a DEFERRED consolidator
 *  integration step (D-173 P2/P3 ship the substrate + handlers
 *  ready-to-wire, not the boot wiring). Keeping the typed method map
 *  local lets the slice compile + test fully now; the integration step
 *  folds these three entries into `ServerRpcRegistry` +
 *  `SERVER_RPC_METHOD_SET` (so the dispatcher routes them) at wire time.
 *  Reserved for local-UI only — `reception.` is in
 *  `MCP_RESERVED_RPC_PREFIXES`. */
export interface ReceptionInboxRpcRegistry {
  'reception.inbox.list': {
    request: ReceptionInboxListInput | undefined;
    response: ReceptionInboxListResult;
  };
  'reception.inbox.approve': {
    request: ReceptionInboxApproveInput;
    response: ReceptionInboxApproveResult;
  };
  'reception.inbox.reject': {
    request: ReceptionInboxRejectInput;
    response: ReceptionInboxRejectResult;
  };
  'reception.inbox.keep': {
    request: ReceptionInboxKeepInput;
    response: ReceptionInboxKeepResult;
  };
  'reception.inbox.export': {
    request: Record<string, never> | undefined;
    response: ReceptionInboxExportResult;
  };
  'reception.inbox.remove': {
    request: ReceptionInboxRemoveInput;
    response: ReceptionInboxRemoveResult;
  };
}

/** The method names, for the slice's `methods` tuple + the
 *  integration step's `ServerRpcRegistry` / `SERVER_RPC_METHOD_SET`
 *  fold. */
export const RECEPTION_INBOX_RPC_METHODS = [
  'reception.inbox.list',
  'reception.inbox.approve',
  'reception.inbox.reject',
  'reception.inbox.keep',
  'reception.inbox.export',
  'reception.inbox.remove',
] as const satisfies ReadonlyArray<keyof ReceptionInboxRpcRegistry>;
