/** D-117 Phase 1 Commit 2 — per-instance calendar warehouse table.
 *
 *  Parallel to `collections/table.ts` (mail / file) but with
 *  a calendar-specific shape: dedicated hot-field columns (not a JSON
 *  blob), a `record_payload` column carrying the full
 *  `CanonicalEvent` JSON, a `prior_payload` column that rotates one
 *  version back on every overwrite, and an optional `etag` column for
 *  the CalDAV adapter's per-resource validator.
 *
 *  One `CalendarCollectionTable` lives per `(slug)` pair. The factory
 *  creates the data table + FTS5 companion on first call and is
 *  idempotent on subsequent calls with the same slug — same pattern
 *  as `createCollectionTable`.
 *
 *  Body storage mirrors D-106:
 *    description ≤ 64 KB → `body_inline` (TEXT, FTS5-indexed).
 *    description > 64 KB → CAS blob via `blob_hash`; body_inline is
 *                          null and FTS5 skips indexing the
 *                          description text (consistent with mail).
 *
 *  The table owns neither CAS I/O nor the engine's gate — callers
 *  pre-compute `blob_hash` for oversized descriptions and pass the
 *  record ready-to-store. The only invariant this module enforces is
 *  "at most one of body_inline / blob_hash per row" (mutually
 *  exclusive like `CollectionRecord`).
 *
 *  `prior_payload` depth is exactly 1 — not a revision log. First-
 *  ever sync leaves `prior_payload` null. Every subsequent upsert that
 *  changes the event rotates: `prior ← current; current ← new`. One that
 *  changes nothing keeps `prior` — a restart's scan lists every stored
 *  event again (`calendarEventChanges`). Quota accounting counts
 *  both columns together; retention drops by `modified_at` regardless
 *  of prior payload size.
 */

import { createHash, randomUUID } from 'node:crypto';
import { currentResourceReview, resourceConflict, resourceReviewHash } from '../../resource-review.js';
import { recordLocalMutation } from '../../local-mutation-context.js';
import { afterLocalCommit } from '../../local-transaction.js';
import type { LocalUpdateInverse } from '../../local-update-undo-context.js';
import { reverseLocalUpdate } from '@recued/recipes';
import { isDeepStrictEqual } from 'node:util';
import type Database from 'better-sqlite3';
import { createCalendarMailLinkIndex } from './calendar-mail-links.js';
import { EXCHANGE_OUTSIDE_ID_SQL } from './exchange-invite-uid.js';

import {
  FTS_REINDEX_PAGE,
  checkQuerySpelling,
  createFtsTable,
  dropFtsTable,
  indexRecord as ftsIndexRecord,
  deleteRecord as ftsDeleteRecord,
  toFtsExpression,
  type FtsWordCheck,
} from '@recued/fts';
// One definition of the trailing-`*` prefix convention, shared with the generic
// collection table — see the note on `toFtsMatch`.
import {
  applyRecencyFloor,
  plainWordPrefixes,
  relaxToPresentPrefixTokens,
  searchScope,
  toFtsMatch,
} from '../table.js';
import type {
  CalendarRecordHotFields,
  CalendarRecordStat,
  CalendarNeedsReplyCursor,
  CanonicalEvent,
} from '@recued/contracts';

/** Inline / CAS split threshold for descriptions. Matches mail's
 *  `INLINE_CUTOFF_BYTES`; they are load-bearing together so the
 *  shared gate accounting behaves predictably. */
export const CALENDAR_INLINE_CUTOFF_BYTES = 64 * 1024;

/** Max rows returned by a single list / search. */
export const CALENDAR_MAX_LIST_LIMIT = 500;

/** Default page size when `limit` is omitted. */
const DEFAULT_LIST_LIMIT = 100;

/** How many rows a list or search returns for a requested `limit`. A read
 *  across every calendar (`calendar-dispatcher.ts`) cuts its merged rows the
 *  same way. */
export const calendarListLimit = (limit: number | undefined): number =>
  Math.max(1, Math.min(limit ?? DEFAULT_LIST_LIMIT, CALENDAR_MAX_LIST_LIMIT));

/** D-403 — a row that stands for its whole series: it carries the series' rule and no series id.
 *  That is a series master, CalDAV's first occurrence (the adapter gives only the later ones a
 *  `recurring_event_id`), and the only row CalDAV keeps of a rule it cannot expand. The owner's
 *  purge never deletes one, and a listing after a purge still stores one: deleting the last row of
 *  a series still running would drop the series from Recued with nothing to bring it back. Every
 *  other occurrence is its own row, with its own end. */
export const CALENDAR_SERIES_ROW_SQL =
  "json_extract(record_payload, '$.recurrence_rule') IS NOT NULL AND json_extract(record_payload, '$.recurring_event_id') IS NULL";

/** {@link CALENDAR_SERIES_ROW_SQL} for an event in hand. */
export const standsForCalendarSeries = (event: Pick<CanonicalEvent, 'recurrence_rule' | 'recurring_event_id'>): boolean =>
  event.recurrence_rule !== undefined && event.recurring_event_id === undefined;

// ────────────────────────────────────────────────────────────────
// SQL identifier helpers
// ────────────────────────────────────────────────────────────────

const slugHash = (slug: string): string =>
  createHash('sha256').update(slug).digest('hex').slice(0, 10);

const IDENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const assertIdent = (name: string): string => {
  if (!IDENT_PATTERN.test(name)) {
    throw new CalendarTableError(`invalid SQL identifier: ${name}`);
  }
  return name;
};

export class CalendarTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalendarTableError';
  }
}

// ────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────

/** Input to `upsert`. Callers hand the table a ready-to-store record:
 *  the canonical event, the body-split decision (body_inline vs
 *  blob_hash), and adapter-specific bookkeeping (etag for caldav).
 *
 *  The table stamps `received_at` (first-insert only) + `modified_at`
 *  from the event's `updated_at`, rotates `prior_payload`, and writes
 *  the hot-field columns from the event fields. */
export interface CalendarUpsertInput {
  /** Null requires an absent row, including when restoring a verified event after retention. */
  expected_version?: string | null;
  event: CanonicalEvent;
  /** Size of the description body in bytes (UTF-8). Used for the
   *  inline-vs-CAS decision; also summed into the row's `size_bytes`
   *  for quota accounting. */
  size_bytes: number;
  /** Inline description when `size_bytes <= CALENDAR_INLINE_CUTOFF_BYTES`.
   *  Mutually exclusive with `blob_hash`. */
  body_inline?: string;
  /** CAS pointer when the description is too large for inline
   *  storage. Caller has already written the body to CAS. */
  blob_hash?: string;
  /** Provider ETag captured with this exact event payload. Google and
   * CalDAV use it for version-bound writes, independently of sync cursors. */
  etag?: string;
  /** Unix-ms stamp for `received_at` on a first-ever insert. The
   *  column is preserved across replace — only new records pick it
   *  up. Defaults to `Date.now()`. */
  now?: number;
  /** A UID the create asked for that the calendar did not keep: Graph's
   *  `iCalUId` is read-only, so an Outlook event Recued makes from an invite
   *  carries Exchange's own id. Recued's copy keeps the asked-for UID, in the
   *  event and its index, across every later write of the row (a sync, a
   *  repair), so a join by the invite's UID still finds the event Recued made
   *  (2026-11-26). Once kept, a row keeps it; omit it on later writes. */
  kept_ical_uid?: string;
}

/** D-124 — what differs between two versions of an event, by field, each
 *  compared as it is stored (JSON), so a field left out and one set to nothing
 *  agree. Empty for an event listed again as it was: a restart's scan lists
 *  every stored event again, and that is no change. */
/** A series rule Recued newly reads for a row is no change to the event: Google
 *  and Graph list instances without one, and Graph's used to be stored as
 *  `GRAPH:<type>` (D-325). The provider's copy is the same, read differently now,
 *  so a restart's scan must not wake every `updated` trigger once per instance. */
export const calendarRuleLearned = (before: CanonicalEvent, after: CanonicalEvent, changed: readonly string[]): boolean =>
  changed.length === 1 && changed[0] === 'recurrence_rule' && after.recurrence_rule !== undefined
  && (before.recurrence_rule === undefined || before.recurrence_rule.startsWith('GRAPH:'));

/** D-407 Q8 — a private marking Recued newly reads is no change to the event either: the first scan
 *  after the update lists each event its calendar marks private with the marking it always had. The
 *  owner marking one private at the provider changes its `updated_at` too, so that is still a change,
 *  and so is a marking taken off. */
export const calendarMarkingLearned = (before: CanonicalEvent, after: CanonicalEvent, changed: readonly string[]): boolean =>
  changed.length === 1 && changed[0] === 'marked_private' && before.marked_private === undefined && after.marked_private === true;

/** 2026-12-24 — nor is "no alert" at Google, which was read like its calendar's default. */
export const calendarAlertLearned = (before: CanonicalEvent, after: CanonicalEvent, changed: readonly string[]): boolean =>
  changed.length === 1 && changed[0] === 'reminders' && before.reminders === undefined && after.reminders?.length === 0;

/** D-421 — nor are notes Recued reads differently since an update: the provider's version of the event
 *  is the one stored. */
export const calendarNotesReadAnew = (
  before: string | null | undefined, after: string | null | undefined, changed: readonly string[],
): boolean => changed.length === 1 && changed[0] === 'description' && typeof after === 'string' && before === after;

export const calendarEventChanges = (before: CanonicalEvent, after: CanonicalEvent): string[] => {
  const a = JSON.parse(JSON.stringify(before)) as Record<string, unknown>;
  const b = JSON.parse(JSON.stringify(after)) as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    .filter((key) => !isDeepStrictEqual(a[key], b[key]));
};

/** Snapshot of a calendar warehouse row. Returned from `get`, mapped
 *  from the JSON payload on demand. */
export interface CalendarRowSnapshot {
  /** Stable hash of `(slug, source_id)`. Drives primary-key lookup. */
  record_id: string;
  source_id: string;
  received_at: number;
  modified_at: number;
  size_bytes: number;
  /** Current event payload — JSON-deserialized. */
  event: CanonicalEvent;
  /** Previous event payload (depth=1). `null` on first insert. */
  prior: CanonicalEvent | null;
  /** Inline description body. Null when the description was
   *  externalized to CAS or is empty. */
  body_inline: string | null;
  /** CAS pointer for oversized description bodies. */
  blob_hash: string | null;
  /** Provider validator retained with this exact payload, when available. */
  etag: string | null;
  resource_version: string;
  hot: CalendarRecordHotFields;
}

/** Result of a delete — returns the removed row's CAS pointer (if
 *  any) so the caller can route into the orphan-CAS sweep, the row's
 *  size so gate accounting stays consistent, and (D-124 Phase 1) a
 *  full prior snapshot so the warehouse-event emitter can attach
 *  `prev` to the `deleted` event for trigger consumers. `prior` is
 *  null when `deleted` is false. */
export interface CalendarDeleteResult {
  deleted: boolean;
  size_bytes: number;
  blob_hash: string | null;
  prior: CalendarRowSnapshot | null;
}

export interface CalendarListQuery {
  is_all_day?: boolean;
  /** Exclusive lower bound on end_at; paired with start_until for overlap. */
  end_after?: number;
  offset?: number;
  /** Lower bound on `start_at` (inclusive, unix-ms). */
  start_since?: number;
  /** Upper bound on `start_at` (exclusive, unix-ms). */
  start_until?: number;
  /** Lower bound on `modified_at` (exclusive, unix-ms): events changed
   *  after a mark. */
  modified_since?: number;
  /** Filter to a specific calendar on the account. */
  calendar_id?: string;
  /** D-315 slice 7 — every row of one iCalendar UID: a one-off event, or each
   *  stored occurrence of a series. How a recipe finds the event an emailed
   *  invite is about, wherever its time has moved. */
  ical_uid?: string | readonly string[];
  recurring_event_id?: string;
  /** Filter on event status. */
  status?: CanonicalEvent['status'];
  /** `'start_at'` (ascending) is the natural order for look-aheads;
   *  `'modified_at'` for what changed since a mark.
   *  `'received_at'` is the warehouse-insertion order. */
  order_by?: 'start_at' | 'modified_at' | 'received_at';
  direction?: 'asc' | 'desc';
  limit?: number;
}

/** A `list` row: the hot fields, and the provider id the write ops take.
 *  ⚠ NOT added to `CalendarRecordHotFields`, which is also what an event's
 *  `prev` carries: `source_id` is the row's address, not one of its fields. */
export type CalendarListRow = CalendarRecordHotFields & { readonly source_id: string };

type CalendarSearchScope = Pick<CalendarListQuery, 'calendar_id' | 'start_since' | 'start_until'>;

export interface CalendarSearchQuery extends CalendarSearchScope {
  /** Raw FTS5 MATCH expression. Callers sanitize user input. */
  query: string;
  limit?: number;
}

/** ⛔ `snippet` RETIRED 2026-08-28. This search ALREADY did `SELECT * FROM
 *  <table> WHERE record_id IN (...)` — it held the whole row and still returned
 *  a 15-token window centred on the query terms. `body` is the event's own
 *  description, bounded; `body_truncated` marks a row that was cut or is
 *  CAS-stored. See `CollectionSearchMatch` in `@recued/contracts`. */
export interface CalendarSearchMatch {
  record_id: string;
  /** D-336 (spec §56) — the provider's own id, the one a write takes (`calendar.update`). */
  source_id: string;
  /** When the warehouse first stored the event, kept across replaces: with `record_id`, the row's identity.
   *  ⛔ `collection.searchAll` dropped it, and "Add records" refuses a match without one ("Invalid
   *  identity"), so on a real server no event could be added from a search; the browser specs' server
   *  sent one (D-406, found by the release drive 2026-11-20). */
  received_at: number;
  hot: CalendarRecordHotFields;
  rank: number;
  body?: string;
  body_truncated?: boolean;
  /** D-407 Q8 — the event's own calendar marks it private (`CanonicalEvent.marked_private`). */
  marked_private?: true;
  /** 2026-12-24 — the alerts set on the event itself (`CanonicalEvent.reminders`). */
  reminders?: CanonicalEvent['reminders'];
}

export interface CalendarOutsideDates {
  count: number;
  distance: number;
  start_at: number;
  end_at: number;
  is_all_day: boolean;
}

interface CalendarSearchPage {
  matches: CalendarSearchMatch[];
  more: boolean;
  /** Only count outside a window if every calendar has missed it. */
  outsideDates?: () => CalendarOutsideDates | undefined;
}

export interface CalendarCollectionTable {
  /** Insert or replace the row keyed by the event's `source_id`.
   *  Rotates the prior payload before overwriting. Returns the prior
   *  row's snapshot, or `null` on first insert. */
  upsert(input: CalendarUpsertInput): CalendarRowSnapshot | null;
  /** Remove by `source_id`. Returns `{ deleted, size_bytes,
   *  blob_hash }`. */
  delete(source_id: string, expected_version?: string): CalendarDeleteResult;
  /** Single-row snapshot or null when the source_id is unknown. */
  get(source_id: string): CalendarRowSnapshot | null;
  /** Single-row snapshot by primary-key `record_id` (the `cal:<hash>` id the
   *  generic `collection.get` addresses) or null when unknown — `get` above
   *  keys on the provider `source_id`. */
  getByRecordId(record_id: string): CalendarRowSnapshot | null;
  /** D-325 §6.3 — what a situation read matches on each event ending after
   *  `end_after`: its summary, location and, when asked, attendee emails,
   *  without decoding every event. */
  situationLines(end_after: number, attendees?: boolean): Array<{ record_id: string; summary: string; location: string | null; attendees: string[] }>;
  /** Hot-field-only stat (file-stat precedent): `exists: false` on
   *  missing rows; other columns omitted. */
  stat(source_id: string): CalendarRecordStat;
  /** Filtered hot-field listing. Returns hot fields only — full
   *  payload isn't materialized, so this is cheap for watcher
   *  queries — plus each row's `source_id`, the id every write op
   *  (`calendar-update` / `-delete` / `-rsvp`) takes. */
  list(query: CalendarListQuery): CalendarListRow[];
  /** Busy hot fields with their exact Data addresses. Free and cancelled rows do not use the limit. */
  listBusy(query: CalendarListQuery): Array<CalendarListRow & { record_id: string }>;
  /** Same filter shape as `list`, but returns full row snapshots
   *  (current + prior payloads + inline body + etag), so a reader gets
   *  `prior` without a second round-trip per event. */
  listSnapshots(query: CalendarListQuery): CalendarRowSnapshot[];
  /** 2026-12-24 — the events that start in `[from, until)` with an alert set on them, soonest first (`event-alerts.ts`). */
  listWithAlerts(from: number, until: number): CalendarRowSnapshot[];
  /** 2026-12-24 — the dates from `from` on of the repeating events saved at one moment, soonest first: Recued's own calendar keeps
   *  one event as a series for each of its weekdays, all with the same `created_at` (`local-weekly-series.ts`). */
  listRepeatingSavedAt(created_at: number, from: number): CalendarRowSnapshot[];
  /** Upcoming saved events with a pending guest. The caller verifies which guest owns the reply. */
  invitationCandidates(query: {
    now: number; today: number; after?: CalendarNeedsReplyCursor;
  }): Iterable<{ record_id: string; event: CanonicalEvent }>;
  /** Indexed explicit links to one mailbox-qualified email, newest changes first. */
  listMailLinks(target: import('@recued/contracts').SavedWorkAddress, limit: number): CalendarRowSnapshot[];
  /** Short samples of event titles and descriptions for the languages to try after a search misses. */
  languageSamples(query: Pick<CalendarListQuery, 'calendar_id' | 'start_since' | 'start_until' | 'limit'>): string[];
  /** FTS5 search over summary + description + location. */
  search(query: CalendarSearchQuery): CalendarSearchMatch[];
  searchPage(query: CalendarSearchQuery): CalendarSearchPage;
  /** Each plain word of a search checked against this calendar's index — see
   *  `CollectionTable.checkSpelling`. */
  checkSpelling(query: string): FtsWordCheck[];
  /** All-day rows whose times are not days: a start or end off a UTC
   *  midnight, or an end not after the start (`calendar-days.ts`). Rows
   *  written before every write was held to the rule (2026-10-07). */
  listAllDayOffDays(): CalendarRowSnapshot[];
  /** Rows whose UID is still Exchange's id for a meeting from outside
   *  (`inviteUidFromExchangeId`): Outlook events stored before the Graph
   *  mapping read the invite's UID out of it (2026-11-22). */
  listExchangeOutsideIds(): CalendarRowSnapshot[];

  /** Metadata-only exact participant aggregate. Matches any supplied canonical
   * or merged email as organizer/attendee, excludes cancelled events, and
   * buckets by whether the event has ended at `as_of`. One event is counted
   * once even when two aliases appear on the same event. */
  summarizeParticipant(
    emails: readonly string[],
    as_of: number,
  ): CalendarParticipantRelationshipCounts;

  /** Sum of `size_bytes` across every row — primes the collection
   *  gate at boot. */
  totalBytes(): number;
  /** Distinct `blob_hash` values across every live row. Consumed by
   *  the orphan-CAS sweep to build its keep-set. */
  referencedBlobHashes(): Set<string>;
  /** Count of rows in the table. Surfaces onto
   *  `CalendarCollectionHealth.event_count`. */
  eventCount(): number;
  /** Events with `start_at` in `[now, now + window_ms)`. Surfaces
   *  onto `CalendarCollectionHealth.upcoming_count_24h` with the
   *  default 24-hour window. */
  upcomingCount(now: number, window_ms: number): number;
  /** Count of non-cancelled events whose interval OVERLAPS
   *  `[window_start, window_end)`.
   *
   *  ⚠ This is NOT `list({ start_since, start_until })`. That filters on
   *  `start_at` alone, so an event running 11:00–15:00 does not match a
   *  12:00–14:00 window even though it plainly collides with it. The
   *  half-open overlap predicate — `start_at < window_end AND end_at >
   *  window_start` — is the only one that answers "is anything happening
   *  then". Counting with the wrong predicate under-reports exactly the
   *  long events most worth knowing about.
   *
   *  `status = 'cancelled'` rows are excluded: a cancelled event occupies
   *  nothing. `tentative` IS counted — it is unresolved, not absent, and the
   *  reader is deciding whether they are free.
   *
   *  Feeds the owner-facing overlap count on the D-157 approval surface
   *  (D-173 D7 — "confirmed at approval"). */
  overlapCount(window_start: number, window_end: number): number;

  /** Drop every row with `modified_at < cutoff`. Returns the deleted
   *  count + freed bytes + orphaned blob hashes so retention can
   *  route into the CAS sweep. Retention is by `modified_at` (not
   *  `received_at`) because calendar events accrete edits — an event
   *  created three years ago but edited last week should be kept. */
  pruneOlderThan(cutoff: number): {
    pruned_count: number;
    bytes_freed: number;
    blob_hashes_freed: string[];
  };

  /** D-403 — the owner's purge of a calendar's copies: drop every event that ended before `cutoff`,
   *  except a row that stands for its whole series ({@link CALENDAR_SERIES_ROW_SQL}). Each
   *  occurrence of a series is its own row and goes by when it ended. Returns what
   *  `pruneOlderThan` does, for the same retention steps. */
  pruneEndedBefore(cutoff: number): {
    pruned_count: number;
    bytes_freed: number;
    blob_hashes_freed: string[];
  };

  /** Drop both the data + FTS tables. Used only by tests + uninstall. */
  dropSchema(): void;

  readonly tableName: string;
  readonly ftsName: string;
}

export interface CalendarParticipantRelationshipCounts {
  active_count: number;
  historical_count: number;
  observed_count: number;
}

export interface CreateCalendarTableOptions {
  db: Database.Database;
  /** User-chosen slug. Hashed before concatenation into SQL
   *  identifiers so TOML content can't escape the grammar. */
  slug: string;
  /** Phase B gate hook. Every write / delete / prune reports the
   *  signed byte delta so the collection's gate tracks live
   *  `SUM(size_bytes)` without needing a separate scan. Exceptions
   *  are swallowed — a misbehaving gate never breaks a write. */
  onBytesChanged?: (delta: number) => void;
}

// ────────────────────────────────────────────────────────────────
// Row helpers
// ────────────────────────────────────────────────────────────────

/** Per-event and whole-result-set body caps — the calendar twins of
 *  `SEARCH_BODY_MAX_CHARS` / `SEARCH_BODY_TOTAL_CHARS` in `collections/table.ts`. */
export const CALENDAR_BODY_MAX_CHARS = 2000;
const CALENDAR_BODY_TOTAL_CHARS = 12000;

interface Row {
  record_id: string;
  source_id: string;
  received_at: number;
  modified_at: number;
  size_bytes: number;
  calendar_id: string;
  summary: string;
  start_at: number;
  end_at: number;
  status: string;
  organizer: string | null;
  ical_uid: string;
  location: string | null;
  is_all_day: number;
  is_recurring: number;
  body_inline: string | null;
  blob_hash: string | null;
  etag: string | null;
  resource_version: string;
  record_payload: string;
  prior_payload: string | null;
  /** `CalendarUpsertInput.kept_ical_uid`, once a create set it. */
  kept_ical_uid: string | null;
}

const rowHotFields = (row: Row): CalendarRecordHotFields => {
  const hot: CalendarRecordHotFields = {
    calendar_id: row.calendar_id,
    summary: row.summary,
    start_at: row.start_at,
    end_at: row.end_at,
    status: row.status as CanonicalEvent['status'],
    ical_uid: row.ical_uid,
    is_all_day: row.is_all_day === 1,
    is_recurring: row.is_recurring === 1,
  };
  if (row.organizer !== null) hot.organizer = row.organizer;
  if (row.location !== null) hot.location = row.location;
  return hot;
};

const rowToSnapshot = (row: Row): CalendarRowSnapshot => ({
  record_id: row.record_id,
  source_id: row.source_id,
  received_at: row.received_at,
  modified_at: row.modified_at,
  size_bytes: row.size_bytes,
  event: JSON.parse(row.record_payload) as CanonicalEvent,
  prior:
    row.prior_payload === null
      ? null
      : (JSON.parse(row.prior_payload) as CanonicalEvent),
  body_inline: row.body_inline,
  blob_hash: row.blob_hash,
  etag: row.etag,
  resource_version: row.resource_version,
  hot: rowHotFields(row),
});

const recordIdFor = (slug: string, source_id: string): string =>
  `cal:${createHash('sha256')
    .update(`${slug}\u0000${source_id}`)
    .digest('hex')
    .slice(0, 32)}`;

const ftsTextFor = (event: CanonicalEvent, body_inline: string | null): string => {
  // FTS index is over summary + description + location + attendee /
  // organizer names and emails — so the chat agent's `calendar.search`
  // can find "meetings with <person>" by that person's name or canonical
  // email. When the description spilled to CAS, body_inline is null and
  // we drop it from the index entirely — same rule mail follows for
  // oversized bodies. Callers searching a CAS-stored description must
  // fall back to a linear scan (documented limit).
  const parts = [event.summary ?? ''];
  if (body_inline !== null && body_inline !== '') parts.push(body_inline);
  if (event.location) parts.push(event.location);
  if (event.organizer) {
    if (event.organizer.display_name) parts.push(event.organizer.display_name);
    parts.push(event.organizer.email);
  }
  for (const a of event.attendees ?? []) {
    if (a.display_name) parts.push(a.display_name);
    parts.push(a.email);
  }
  return parts.join('\n');
};

// ────────────────────────────────────────────────────────────────
// Validation
// ────────────────────────────────────────────────────────────────

const validateUpsert = (input: CalendarUpsertInput): void => {
  if (typeof input.event.source_id !== 'string' || input.event.source_id === '') {
    throw new CalendarTableError('event.source_id required');
  }
  if (input.body_inline !== undefined && input.blob_hash !== undefined) {
    throw new CalendarTableError(
      'body_inline and blob_hash are mutually exclusive',
    );
  }
  if (input.body_inline !== undefined) {
    const bytes = Buffer.byteLength(input.body_inline, 'utf8');
    if (bytes > CALENDAR_INLINE_CUTOFF_BYTES) {
      throw new CalendarTableError(
        `body_inline exceeds CALENDAR_INLINE_CUTOFF_BYTES (${bytes} > ${CALENDAR_INLINE_CUTOFF_BYTES}); caller must CAS-put first`,
      );
    }
  }
};

// ────────────────────────────────────────────────────────────────
// Factory
// ────────────────────────────────────────────────────────────────

export const createCalendarTable = (
  opts: CreateCalendarTableOptions,
): CalendarCollectionTable => {
  const { db, slug } = opts;
  const onBytesChanged = opts.onBytesChanged;

  const hash = slugHash(slug);
  const tableName = assertIdent(`collection_calendar_${hash}`);
  const ftsName = assertIdent(`${tableName}_fts`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${tableName} (
      record_id       TEXT PRIMARY KEY,
      source_id       TEXT NOT NULL UNIQUE,
      received_at     INTEGER NOT NULL,
      modified_at     INTEGER NOT NULL,
      size_bytes      INTEGER NOT NULL,
      calendar_id     TEXT NOT NULL,
      summary         TEXT NOT NULL,
      start_at        INTEGER NOT NULL,
      end_at          INTEGER NOT NULL,
      status          TEXT NOT NULL,
      organizer       TEXT,
      ical_uid        TEXT NOT NULL,
      location        TEXT,
      is_all_day      INTEGER NOT NULL,
      is_recurring    INTEGER NOT NULL,
      body_inline     TEXT,
      blob_hash       TEXT,
      etag            TEXT,
      record_payload  TEXT NOT NULL,
      prior_payload   TEXT
    );
    -- THE BLOB-GC KEEPSET INDEX. The cascade's blob sweep and archive export
    --   both build a keepset with
    --     SELECT DISTINCT blob_hash ... WHERE blob_hash IS NOT NULL
    --   which planned as a full SCAN plus a TEMP B-TREE for the DISTINCT --
    --   reading every row of the table to find the few that carry a CAS blob.
    --   Measured at 200k rows with 2%% blob-bearing: 3.34ms -> 0.01ms (334x),
    --   identical answer.
    --
    -- PARTIAL, so it holds only the blob-bearing rows -- 4,000 of 200,000 in
    --   that measurement. Only ~2%% of writes touch it, which is what makes a
    --   recurring O(all rows) GC pass into an O(blob rows) one for almost no
    --   write cost. It is also COVERING for this query, so the DISTINCT dedups
    --   over already-sorted index values instead of building a b-tree.
    --
    -- One shape, six call sites (collections, calendar, annotation,
    --   shared_store, cache_entries, and the collection_* walk in
    --   collection-blob-refs.ts). Fixing one would have left the rest scanning.
    CREATE INDEX IF NOT EXISTS idx_${tableName}_blob_hash
      ON ${tableName} (blob_hash) WHERE blob_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_${tableName}_start
      ON ${tableName} (start_at);
    CREATE INDEX IF NOT EXISTS idx_${tableName}_modified
      ON ${tableName} (modified_at);
    CREATE INDEX IF NOT EXISTS idx_${tableName}_uid
      ON ${tableName} (ical_uid);
    CREATE INDEX IF NOT EXISTS idx_${tableName}_calendar
      ON ${tableName} (calendar_id);
  `);
  // One-time rebuild when the stored FTS text's format changes — see
  // `FTS_CONTENT_FORMAT`. Format 2 space-separates unspaced scripts so a
  // 2-character CJK/Thai term in an event title matches as an adjacent phrase
  // rather than only where it begins a run.
  //
  // ⚠ Mirrors the upsert path exactly, INCLUDING the CAS rule: a description
  // that spilled to a blob is not in `body_inline`, and the index carries
  // summary-only for that row. Re-deriving it any other way here would make the
  // rebuilt index disagree with every subsequent upsert.
  createFtsTable(db, ftsName, {
    reindex: () => {
      // ⛔ PAGED, NOT `.iterate()` — better-sqlite3 refuses a write while a read
      // statement is iterating, and this loop writes per row. See the note in
      // `collections/table.ts`; the failure is silent and empties the index.
      const page = db.prepare(
        `SELECT record_id, record_payload, body_inline FROM ${tableName} `
        + `WHERE record_id > ? ORDER BY record_id LIMIT ?`,
      );
      let after = '';
      for (;;) {
        const rows = page.all(after, FTS_REINDEX_PAGE) as Array<{
          record_id: string; record_payload: string; body_inline: string | null;
        }>;
        if (rows.length === 0) break;
        for (const row of rows) {
          const event = JSON.parse(row.record_payload) as CanonicalEvent;
          const inline = row.body_inline !== null && row.body_inline !== ''
            ? row.body_inline : null;
          ftsIndexRecord(db, ftsName, row.record_id, ftsTextFor(event, inline));
        }
        after = rows[rows.length - 1].record_id;
      }
    },
  });

  const reportDelta = (delta: number): void => {
    if (!onBytesChanged || delta === 0) return;
    try { afterLocalCommit(db, () => onBytesChanged(delta),'accounting'); } catch { /* never break writes */ }
  };

  const getByIdStmt = db.prepare(
    `SELECT * FROM ${tableName} WHERE record_id = ?`,
  );
  const getBySourceStmt = db.prepare(
    `SELECT * FROM ${tableName} WHERE source_id = ?`,
  );
  const columns = db.prepare('PRAGMA table_info(' + tableName + ')').all() as { name: string }[];
  if (!columns.some(column => column.name === 'resource_version')) {
    db.transaction(() => {
      const currentColumns = db.prepare('PRAGMA table_info(' + tableName + ')').all() as { name: string }[];
      if (!currentColumns.some(column => column.name === 'resource_version')) {
        db.exec('ALTER TABLE ' + tableName + ' ADD COLUMN resource_version TEXT');
      }
      const migrate = db.prepare('UPDATE ' + tableName + ' SET resource_version = ? WHERE record_id = ?');
      for (const row of db.prepare('SELECT record_id FROM ' + tableName + ' WHERE resource_version IS NULL').all() as { record_id: string }[]) {
        migrate.run(randomUUID(), row.record_id);
      }
    }).immediate();
  }
  // 2026-11-26 — the UID a create asked for and the calendar did not keep.
  // Nothing to fill in: only a create after this sets it.
  if (!columns.some(column => column.name === 'kept_ical_uid')) {
    db.transaction(() => {
      const currentColumns = db.prepare('PRAGMA table_info(' + tableName + ')').all() as { name: string }[];
      if (!currentColumns.some(column => column.name === 'kept_ical_uid')) {
        db.exec('ALTER TABLE ' + tableName + ' ADD COLUMN kept_ical_uid TEXT');
      }
    }).immediate();
  }
  const deleteStmt = db.prepare(
    `DELETE FROM ${tableName} WHERE record_id = ?`,
  );
  const upsertStmt = db.prepare(`
    INSERT INTO ${tableName} (
      record_id, source_id, received_at, modified_at, size_bytes,
      calendar_id, summary, start_at, end_at, status,
      organizer, ical_uid, location, is_all_day, is_recurring,
      body_inline, blob_hash, etag, resource_version,
      record_payload, prior_payload, kept_ical_uid
    ) VALUES (
      @record_id, @source_id, @received_at, @modified_at, @size_bytes,
      @calendar_id, @summary, @start_at, @end_at, @status,
      @organizer, @ical_uid, @location, @is_all_day, @is_recurring,
      @body_inline, @blob_hash, @etag, @resource_version,
      @record_payload, @prior_payload, @kept_ical_uid
    )
    ON CONFLICT(record_id) DO UPDATE SET
      modified_at    = excluded.modified_at,
      size_bytes     = excluded.size_bytes,
      calendar_id    = excluded.calendar_id,
      summary        = excluded.summary,
      start_at       = excluded.start_at,
      end_at         = excluded.end_at,
      status         = excluded.status,
      organizer      = excluded.organizer,
      ical_uid       = excluded.ical_uid,
      location       = excluded.location,
      is_all_day     = excluded.is_all_day,
      is_recurring   = excluded.is_recurring,
      body_inline    = excluded.body_inline,
      blob_hash      = excluded.blob_hash,
      etag           = excluded.etag,
      resource_version = excluded.resource_version,
      record_payload = excluded.record_payload,
      prior_payload  = excluded.prior_payload,
      kept_ical_uid  = excluded.kept_ical_uid
  `);

  const totalBytesStmt = db.prepare(
    `SELECT COALESCE(SUM(size_bytes), 0) AS total FROM ${tableName}`,
  );
  const referencedBlobsStmt = db.prepare(
    `SELECT DISTINCT blob_hash FROM ${tableName} WHERE blob_hash IS NOT NULL`,
  );
  const eventCountStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM ${tableName}`,
  );
  const upcomingCountStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM ${tableName}
      WHERE start_at >= ? AND start_at < ?`,
  );
  // Half-open interval overlap: [start_at, end_at) ∩ [window_start, window_end)
  // ≠ ∅. Note the asymmetry against `upcomingCountStmt` above — that one keys on
  // `start_at` alone and would miss an event that STRADDLES the window.
  const overlapCountStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM ${tableName}
      WHERE start_at < ? AND end_at > ? AND status != 'cancelled'`,
  );
  const summarizeParticipantStmt = db.prepare(
    `SELECT
       SUM(CASE WHEN end_at > ? THEN 1 ELSE 0 END) AS active_count,
       SUM(CASE WHEN end_at <= ? THEN 1 ELSE 0 END) AS historical_count,
       COUNT(*) AS observed_count
     FROM ${tableName}
     WHERE status != 'cancelled'
       AND (
         LOWER(COALESCE(organizer, '')) IN (SELECT value FROM json_each(?))
         OR EXISTS (
           SELECT 1 FROM json_each(${tableName}.record_payload, '$.attendees') AS attendee
            WHERE LOWER(COALESCE(json_extract(attendee.value, '$.email'), ''))
              IN (SELECT value FROM json_each(?))
         )
       )`,
  );

  const recordReviewedMutation = (operation: 'calendar-update' | 'calendar-delete', event: CanonicalEvent,
    expectedVersion: string | undefined, inverse?: LocalUpdateInverse): void => {
    const review = currentResourceReview();
    if (expectedVersion === undefined || !review) return;
    const resource = review.resources[0];
    if (review.operation !== operation || review.resources.length !== 1 || resource?.kind !== 'calendar'
      || resource.key !== JSON.stringify([slug, event.calendar_id, event.source_id])
      || resource.precondition.kind !== 'local_version' || resource.precondition.value !== expectedVersion) {
      resourceConflict('The local calendar write does not match its reviewed target.');
    }
    if (operation === 'calendar-update') {
      const actual = Object.fromEntries(Object.keys(resource.after ?? {}).map(key =>
        [key, (event as unknown as Record<string, unknown>)[key] ?? null]));
      if (!resource.after || resourceReviewHash(actual) !== resourceReviewHash(resource.after)) {
        resourceConflict('The local calendar write does not match the reviewed change.');
      }
    } else if (resource.after !== null) resourceConflict('The local calendar deletion has no reviewed deletion.');
    recordLocalMutation(db, 'local_calendar', review, inverse);
  };

  const mailLinks = createCalendarMailLinkIndex(db, tableName);
  const upsert = (input: CalendarUpsertInput): CalendarRowSnapshot | null => {
    validateUpsert(input);
    const now = input.now ?? Date.now();
    const record_id = recordIdFor(slug, input.event.source_id);

    const priorRow = getByIdStmt.get(record_id) as Row | undefined;
    // ⛔ A UID the create asked for and the calendar did not keep wins over the
    // calendar's own on every write of the row, in the event and its index alike.
    const kept_ical_uid = input.kept_ical_uid ?? priorRow?.kept_ical_uid ?? null;
    const event = kept_ical_uid === null || input.event.ical_uid === kept_ical_uid
      ? input.event : { ...input.event, ical_uid: kept_ical_uid };
    const prior = priorRow ? rowToSnapshot(priorRow) : null;
    if (input.expected_version !== undefined && (prior?.resource_version ?? null) !== input.expected_version) {
      resourceConflict('The local calendar event changed after review.');
    }

    const body_inline = input.body_inline ?? null;
    const blob_hash = input.blob_hash ?? null;
    const etag = input.etag ?? null;

    const is_recurring = event.recurring_event_id != null ? 1 : 0;
    const is_all_day = event.is_all_day ? 1 : 0;
    const organizer = event.organizer?.email ?? null;
    const location = event.location ?? null;

    // received_at is preserved across replace — first-ever insert
    // stamps `now`, subsequent upserts keep the original so retention
    // remains meaningful. modified_at always tracks the provider's
    // `updated_at` (load-bearing for cursor-optimized sync ticks).
    const received_at = prior?.received_at ?? now;

    const record_payload = JSON.stringify(event);
    // Only a change moves the event into `prior`: a restart's scan lists every
    // stored event again, and rotating then left `prior` equal to the event —
    // the one before its last change lost.
    const prior_payload = prior === null
      ? null
      : calendarEventChanges(prior.event, event).length === 0 ? priorRow!.prior_payload : JSON.stringify(prior.event);

    upsertStmt.run({
      record_id,
      source_id: event.source_id,
      received_at,
      modified_at: event.updated_at,
      size_bytes: input.size_bytes,
      calendar_id: event.calendar_id,
      summary: event.summary,
      start_at: event.start_at,
      end_at: event.end_at,
      status: event.status,
      organizer,
      ical_uid: event.ical_uid,
      location,
      is_all_day,
      is_recurring,
      body_inline,
      blob_hash,
      etag,
      resource_version: prior && prior.etag === etag && calendarEventChanges(prior.event, event).length === 0
        ? prior.resource_version : randomUUID(),
      record_payload,
      prior_payload,
      kept_ical_uid,
    });

    mailLinks.replace(record_id, event.description ?? '');
    if (body_inline !== null && body_inline !== '') {
      ftsIndexRecord(db, ftsName, record_id, ftsTextFor(event, body_inline));
    } else {
      // Re-index summary-only so a future search still finds the row
      // by title even when the description lives in CAS.
      ftsIndexRecord(db, ftsName, record_id, ftsTextFor(event, null));
    }

    let inverse: LocalUpdateInverse | undefined;
    const resource = currentResourceReview()?.resources[0];
    if (prior && resource?.precondition.kind === 'local_version') {
      const before = prior.event as unknown as Record<string, unknown>;
      const after = event as unknown as Record<string, unknown>;
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of ['source_id', 'calendar_id', 'ical_uid', 'created_at', 'updated_at']) keys.delete(key);
      const reversed = reverseLocalUpdate([...keys].map(key => ({ key, before: before[key], after: after[key],
        beforePresent: Object.hasOwn(before, key) })));
      if (reversed) inverse = { kind: 'local_calendar', slug, source_id: event.source_id, ...reversed,
        binding: resource.binding, version: (getByIdStmt.get(record_id) as Row).resource_version, key: resource.key };
    }
    recordReviewedMutation('calendar-update', event, input.expected_version ?? undefined, inverse);
    reportDelta(input.size_bytes - (prior?.size_bytes ?? 0));
    return prior;
  };

  const del = (source_id: string, expected_version?: string): CalendarDeleteResult => {
    const row = getBySourceStmt.get(source_id) as Row | undefined;
    if (expected_version !== undefined && row?.resource_version !== expected_version) {
      resourceConflict('The local calendar event changed after review.');
    }
    if (!row) return { deleted: false, size_bytes: 0, blob_hash: null, prior: null };
    const prior = rowToSnapshot(row);
    deleteStmt.run(row.record_id);
    ftsDeleteRecord(db, ftsName, row.record_id);
    recordReviewedMutation('calendar-delete', prior.event, expected_version);
    reportDelta(-row.size_bytes);
    return {
      deleted: true,
      size_bytes: row.size_bytes,
      blob_hash: row.blob_hash,
      prior,
    };
  };

  const get = (source_id: string): CalendarRowSnapshot | null => {
    const row = getBySourceStmt.get(source_id) as Row | undefined;
    return row ? rowToSnapshot(row) : null;
  };

  const situationLinesStmt = db.prepare(`SELECT record_id, summary, location, '[]' AS attendees FROM ${tableName} WHERE end_at > ?`);
  const situationAttendeesStmt = db.prepare(`SELECT record_id, summary, location,
      (SELECT json_group_array(json_extract(value, '$.email')) FROM json_each(record_payload, '$.attendees')) AS attendees
    FROM ${tableName} WHERE end_at > ?`);
  const situationLines: CalendarCollectionTable['situationLines'] = (end_after, attendees = false) =>
    ((attendees ? situationAttendeesStmt : situationLinesStmt).all(end_after) as Array<{ record_id: string; summary: string; location: string | null; attendees: string }>)
      .map(row => ({ ...row, attendees: (JSON.parse(row.attendees) as unknown[]).filter((email): email is string => typeof email === 'string' && email.length > 0) }));
  const getByRecordId = (record_id: string): CalendarRowSnapshot | null => {
    const row = getByIdStmt.get(record_id) as Row | undefined;
    return row ? rowToSnapshot(row) : null;
  };

  const stat = (source_id: string): CalendarRecordStat => {
    const row = getBySourceStmt.get(source_id) as Row | undefined;
    if (!row) return { exists: false };
    const event = JSON.parse(row.record_payload) as CanonicalEvent;
    return {
      exists: true,
      start_at: row.start_at,
      end_at: row.end_at,
      status: row.status as CanonicalEvent['status'],
      attendee_count: event.attendees?.length ?? 0,
      last_modified_at: row.modified_at,
    };
  };

  const calendarScope = (query: CalendarSearchScope) => {
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.start_since !== undefined) {
      where.push('start_at >= ?');
      params.push(query.start_since);
    }
    if (query.start_until !== undefined) {
      where.push('start_at < ?');
      params.push(query.start_until);
    }
    if (query.calendar_id !== undefined) {
      where.push('calendar_id = ?');
      params.push(query.calendar_id);
    }
    return { where, params };
  };

  const buildListQuery = (
    query: CalendarListQuery, busyOnly = false,
  ): { sql: string; params: unknown[] } => {
    const { where, params } = calendarScope(query);
    if (busyOnly) where.push("status <> 'cancelled'", "COALESCE(json_extract(record_payload, '$.availability'), 'busy') <> 'free'");
    if (query.end_after !== undefined) {
      where.push('end_at > ?');
      params.push(query.end_after);
    }
    if (query.is_all_day !== undefined) {
      where.push('is_all_day = ?');
      params.push(query.is_all_day ? 1 : 0);
    }
    if (query.modified_since !== undefined) {
      where.push('modified_at > ?');
      params.push(query.modified_since);
    }
    if (query.ical_uid !== undefined) {
      const uids = [query.ical_uid].flat();
      where.push(`ical_uid IN (${uids.map(() => '?').join(', ')})`);
      params.push(...uids);
    }
    if (query.recurring_event_id !== undefined) {
      where.push("json_extract(record_payload, '$.recurring_event_id') = ?");
      params.push(query.recurring_event_id);
    }
    if (query.status !== undefined) {
      where.push('status = ?');
      params.push(query.status);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const orderBy = query.order_by ?? 'start_at';
    const direction = query.direction ?? 'asc';
    // Tiebreaker on record_id so results are stable across runs.
    const orderClause =
      `ORDER BY ${orderBy} ${direction.toUpperCase()}, record_id ${direction.toUpperCase()}`;
    const limit = calendarListLimit(query.limit);
    const sql = `
      SELECT * FROM ${tableName}
      ${whereClause}
      ${orderClause}
      LIMIT ? OFFSET ?
    `;
    params.push(limit, Math.max(0, Math.floor(query.offset ?? 0)));
    return { sql, params };
  };

  const list = (query: CalendarListQuery): CalendarListRow[] => {
    const { sql, params } = buildListQuery(query);
    const rows = db.prepare(sql).all(...params) as Row[];
    return rows.map((row) => ({ ...rowHotFields(row), source_id: row.source_id }));
  };

  const alerting = db.prepare(`
    SELECT * FROM ${tableName}
    WHERE start_at >= ? AND start_at < ? AND status <> 'cancelled' AND json_array_length(record_payload, '$.reminders') > 0
    ORDER BY start_at, record_id`);
  const listWithAlerts: CalendarCollectionTable['listWithAlerts'] = (from, until) =>
    (alerting.all(from, until) as Row[]).map(rowToSnapshot);

  const savedTogether = db.prepare(`
    SELECT * FROM ${tableName}
    WHERE start_at >= ? AND is_recurring = 1 AND status <> 'cancelled' AND json_extract(record_payload, '$.created_at') = ?
    ORDER BY start_at, record_id`);
  const listRepeatingSavedAt: CalendarCollectionTable['listRepeatingSavedAt'] = (created_at, from) =>
    (savedTogether.all(from, created_at) as Row[]).map(rowToSnapshot);

  const invitations = db.prepare(`
    SELECT record_id, record_payload FROM ${tableName}
    WHERE end_at > @earliest
      AND end_at > CASE WHEN is_all_day = 1 THEN @today ELSE @now END
      AND status <> 'cancelled' AND organizer IS NOT NULL
      AND (start_at, record_id) > (@after_start, @after_id)
      AND EXISTS (
        SELECT 1 FROM json_each(record_payload, '$.attendees') AS guest
        WHERE CASE WHEN guest.type = 'object' THEN json_extract(guest.value, '$.response_status') END = 'needs_action'
      )
    ORDER BY start_at, record_id`);
  const invitationCandidates: CalendarCollectionTable['invitationCandidates'] = function* ({ now, today, after }) {
    const rows = invitations.iterate({ now, today, earliest: Math.min(now, today),
      after_start: after?.start_at ?? -8.64e15, after_id: after?.record_id ?? '' }) as Iterable<Pick<Row, 'record_id' | 'record_payload'>>;
    for (const row of rows) yield { record_id: row.record_id, event: JSON.parse(row.record_payload) as CanonicalEvent };
  };

  const listBusy: CalendarCollectionTable['listBusy'] = (query) => {
    const { sql, params } = buildListQuery(query, true);
    const rows = db.prepare(sql).all(...params) as Row[];
    return rows.map((row) => ({ ...rowHotFields(row), source_id: row.source_id, record_id: row.record_id }));
  };

  const listSnapshots = (query: CalendarListQuery): CalendarRowSnapshot[] => {
    const { sql, params } = buildListQuery(query);
    const rows = db.prepare(sql).all(...params) as Row[];
    return rows.map(rowToSnapshot);
  };

  const listAllDayOffDays = (): CalendarRowSnapshot[] => {
    const rows = db.prepare(
      `SELECT * FROM ${tableName} WHERE is_all_day = 1 AND (start_at % 86400000 != 0 OR end_at % 86400000 != 0 OR end_at <= start_at)`,
    ).all() as Row[];
    return rows.map(rowToSnapshot);
  };

  const listExchangeOutsideIds = (): CalendarRowSnapshot[] => {
    const rows = db.prepare(`SELECT * FROM ${tableName} WHERE ${EXCHANGE_OUTSIDE_ID_SQL}`).all() as Row[];
    return rows.map(rowToSnapshot);
  };

  // Read only the first part of the text the index has. A full snapshot decodes two event payloads and a large
  // description. Each sample walks an existing index in reverse, without sorting every event to find the latest.
  const languageSamples: CalendarCollectionTable['languageSamples'] = (query) => {
    const windowed = query.start_since !== undefined || query.start_until !== undefined;
    const recent = windowed ? 'WHERE start_at >= @since AND start_at < @until ORDER BY start_at DESC'
      : query.calendar_id ? 'WHERE calendar_id = @calendar ORDER BY rowid DESC' : 'ORDER BY modified_at DESC';
    // With both filters, look only at a bounded set inside the time window and discard other calendars before
    // reading the text. A sparse calendar may give no hint, but never a language from a different calendar.
    return db.prepare(`SELECT substr(summary, 1, 160) || char(10) || substr(coalesce(body_inline, ''), 1, 360)
      FROM ${tableName} WHERE rowid IN (SELECT rowid FROM ${tableName} ${recent} LIMIT @limit)
      AND (@calendar IS NULL OR calendar_id = @calendar)`).pluck().all({
      since: query.start_since ?? Number.MIN_SAFE_INTEGER, until: query.start_until ?? Number.MAX_SAFE_INTEGER,
      calendar: query.calendar_id ?? null, limit: calendarListLimit(query.limit),
    }) as string[];
  };

  // Called only after a miss inside the dates. A single SQLite MIN takes the event
  // columns from the nearest row. Count all the hits without loading any event text.
  const outsideDates = (query: CalendarSearchQuery, expr: string): CalendarOutsideDates | undefined => {
    const row = db.prepare(`
      SELECT count(*) AS count, start_at, end_at, is_all_day,
        min(CASE WHEN start_at < @since THEN @since - start_at ELSE start_at - @until END) AS distance
      FROM ${ftsName} JOIN ${tableName} ON record_id = key
      WHERE ${ftsName} MATCH @expr AND (@calendar IS NULL OR calendar_id = @calendar)
        AND (start_at < @since OR start_at >= @until)
    `).get({ expr, calendar: query.calendar_id ?? null, since: query.start_since ?? null, until: query.start_until ?? null }) as
      Omit<CalendarOutsideDates, 'is_all_day'> & { is_all_day: number };
    return row.count ? { ...row, is_all_day: row.is_all_day === 1 } : undefined;
  };

  const searchPage = (query: CalendarSearchQuery): CalendarSearchPage => {
    const limit = calendarListLimit(query.limit);
    // FTS5 MATCH parses its argument as a query expression, so a raw query
    // with punctuation (an email's `.`/`@`, a stray quote, a colon) is a
    // *syntax error*, not a miss. Reduce the query to bareword tokens
    // (letters/digits, whitespace-separated) before MATCH so a person's
    // NAME or their canonical EMAIL both match the indexed attendee /
    // summary text without throwing. Empty after stripping → no match.
    // ⛔ WAS a bare punctuation-strip, which also deleted a trailing `*` and so
    // silently turned a PREFIX query into an exact-token one — a false zero for
    // any caller probing whether this store holds a term. Now shares the one
    // definition in `collections/table.ts`, which quotes each token (protecting
    // FTS5 reserved words) and preserves `*` as a real prefix operator.
    // Its OR and AND are kept where the query was written with them, as mail's are.
    const ftsQuery = toFtsExpression(query.query) ?? toFtsMatch(query.query);
    if (ftsQuery === null) return { matches: [], more: false };
    // The FTS column (index 1) contains summary + description + location +
    // attendee / organizer text (see ftsTextFor).
    // The index answers WHICH ROWS; the `SELECT *` below answers what is in
    // them. No `snippet()` — that round-trip was already being made.
    const { where, params } = calendarScope(query);
    const scope = searchScope(ftsName, tableName, where, params);
    // A repeating meeting is many rows of one text and one rank. Inside dates the earliest of them comes first:
    // an owner who asks when the next one is means the nearest, not the first one that was synced.
    const dated = query.start_since !== undefined || query.start_until !== undefined;
    const stmt = db.prepare(`SELECT key, rank ${scope.from} ORDER BY rank${dated ? ', start_at' : ''} LIMIT ?`);
    // Ask for one extra key on a scoped page, never an extra description or a slot from the recency floor.
    const ranked = (expr: string) => stmt.all(expr, ...params, where.length ? limit + 1 : limit) as Array<{ key: string; rank: number }>;
    let matches = ranked(ftsQuery);
    // Which expression produced `matches` — the recency floor must rerun the
    // SAME one or it would surface rows relevance never considered.
    let usedExpr = ftsQuery;
    if (matches.length === 0) {
      // Same empty-result rung as the generic collection table: retry over the
      // tokens the index actually holds, in prefix form. An empty calendar and
      // "your query used a form the calendar does not store" are different
      // facts, and only one of them is worth reporting to the owner.
      const relaxed = relaxToPresentPrefixTokens(db, ftsName, query.query);
      if (relaxed !== null) {
        try {
          matches = ranked(relaxed);
          usedExpr = relaxed;
        } catch {
          matches = [];
        }
      }
    }
    if (!matches.length) {
      if (!dated) return { matches: [], more: false };
      return { matches: [], more: false, outsideDates: () => {
        const exact = outsideDates(query, ftsQuery);
        // A plural counts too. If the retry dropped a word, the dates alone do not explain the miss.
        if (exact || usedExpr === ftsQuery || usedExpr !== plainWordPrefixes(query.query).join(' ')) return exact;
        return outsideDates(query, usedExpr);
      } };
    }
    const more = where.length ? matches.length > limit : matches.length === limit;
    if (matches.length > limit) matches.pop();
    // Same floor as the generic table, keyed on `modified_at`: a rescheduled or
    // corrected event is the calendar's version of a superseding mail, and its
    // `received_at` can be months older than the change that matters. Inside dates
    // it takes no place from the next meeting: not for a later one of the same
    // rank, and not the only one.
    if (!dated || limit > 1) matches = applyRecencyFloor(db, {
      ftsName, tableName, dateColumn: 'modified_at',
      expr: usedExpr, limit, matches, scope, ties: !dated,
    });
    const placeholders = matches.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT * FROM ${tableName} WHERE record_id IN (${placeholders})`)
      .all(...matches.map((m) => m.key)) as Row[];
    const byId = new Map<string, Row>(rows.map((r) => [r.record_id, r]));
    // Same two bounds as the generic table, and for the same reason: per row so
    // one long description cannot take the turn, across the set so a wide search
    // cannot blow the packet. Spent in rank order — the tail degrades first.
    let bodyBudget = CALENDAR_BODY_TOTAL_CHARS;
    const page = matches
      .map((m) => {
        const row = byId.get(m.key);
        if (!row) return null;
        const raw = row.body_inline;
        let body: { body?: string; body_truncated?: boolean };
        if (raw === null || raw === '') {
          // ⛔ NULL `body_inline` IS AMBIGUOUS ON ITS OWN — the description
          // spilled to CAS, or there was never a description. `blob_hash` is
          // the only thing that separates them, and an event with no agenda
          // must not look like one whose agenda was withheld.
          body = row.blob_hash !== null ? { body_truncated: true } : {};
        } else if (bodyBudget <= 0) {
          body = { body_truncated: true };
        } else {
          const room = Math.min(CALENDAR_BODY_MAX_CHARS, bodyBudget);
          const cut = raw.length > room;
          const text = cut ? raw.slice(0, room) : raw;
          bodyBudget -= text.length;
          body = cut ? { body: text, body_truncated: true } : { body: text };
        }
        const { marked_private, reminders } = JSON.parse(row.record_payload) as CanonicalEvent;
        return {
          record_id: m.key,
          source_id: row.source_id,
          received_at: row.received_at,
          hot: rowHotFields(row),
          rank: m.rank,
          ...body,
          ...(marked_private === true ? { marked_private: true as const } : {}),
          ...(reminders !== undefined ? { reminders } : {}),
        };
      })
      .filter((x): x is CalendarSearchMatch => x !== null);
    return { matches: page, more };
  };

  const totalBytes = (): number => {
    const row = totalBytesStmt.get() as { total: number };
    return row.total;
  };

  const referencedBlobHashes = (): Set<string> => {
    const rows = referencedBlobsStmt.all() as Array<{ blob_hash: string }>;
    return new Set(rows.map((r) => r.blob_hash));
  };

  const eventCount = (): number => {
    const row = eventCountStmt.get() as { n: number };
    return row.n;
  };

  const overlapCount = (window_start: number, window_end: number): number => {
    // Empty / inverted window overlaps nothing. Guarded rather than trusted:
    // the SQL would silently return 0 anyway, but a caller passing end <= start
    // has a bug, and a 0 that means "nothing then" is indistinguishable from a
    // 0 that means "I asked wrong" on the surface where the owner decides.
    if (!(window_end > window_start)) return 0;
    const row = overlapCountStmt.get(window_end, window_start) as { n: number };
    return row.n;
  };

  const upcomingCount = (now: number, window_ms: number): number => {
    const row = upcomingCountStmt.get(now, now + window_ms) as { n: number };
    return row.n;
  };

  const summarizeParticipant: CalendarCollectionTable['summarizeParticipant'] = (
    emails,
    as_of,
  ) => {
    const canonical = [...new Set(
      emails.map((email) => email.trim().toLowerCase()).filter((email) => email.length > 0),
    )];
    if (canonical.length === 0 || !Number.isFinite(as_of)) {
      return { active_count: 0, historical_count: 0, observed_count: 0 };
    }
    const identifiersJson = JSON.stringify(canonical);
    const row = summarizeParticipantStmt.get(
      as_of,
      as_of,
      identifiersJson,
      identifiersJson,
    ) as {
      active_count: number | null;
      historical_count: number | null;
      observed_count: number;
    };
    return {
      active_count: row.active_count ?? 0,
      historical_count: row.historical_count ?? 0,
      observed_count: row.observed_count,
    };
  };

  const pruneOlderThan = (
    cutoff: number,
  ): {
    pruned_count: number;
    bytes_freed: number;
    blob_hashes_freed: string[];
  } => {
    const rows = db
      .prepare(`SELECT * FROM ${tableName} WHERE modified_at < ?`)
      .all(cutoff) as Row[];
    if (rows.length === 0) {
      return { pruned_count: 0, bytes_freed: 0, blob_hashes_freed: [] };
    }
    let bytes_freed = 0;
    const blob_hashes_freed: string[] = [];
    const pruneTx = db.transaction((victims: Row[]) => {
      for (const row of victims) {
        bytes_freed += row.size_bytes;
        if (row.blob_hash) blob_hashes_freed.push(row.blob_hash);
        deleteStmt.run(row.record_id);
        ftsDeleteRecord(db, ftsName, row.record_id);
      }
    });
    pruneTx(rows);
    reportDelta(-bytes_freed);
    return { pruned_count: rows.length, bytes_freed, blob_hashes_freed };
  };

  const pruneEndedBefore = (cutoff: number): {
    pruned_count: number;
    bytes_freed: number;
    blob_hashes_freed: string[];
  } => {
    const rows = db
      .prepare(`SELECT record_id, size_bytes, blob_hash FROM ${tableName}
        WHERE end_at < ? AND NOT (${CALENDAR_SERIES_ROW_SQL})`)
      .all(cutoff) as Array<Pick<Row, 'record_id' | 'size_bytes' | 'blob_hash'>>;
    if (rows.length === 0) return { pruned_count: 0, bytes_freed: 0, blob_hashes_freed: [] };
    let bytes_freed = 0;
    const blob_hashes_freed: string[] = [];
    db.transaction(() => {
      for (const row of rows) {
        bytes_freed += row.size_bytes;
        if (row.blob_hash) blob_hashes_freed.push(row.blob_hash);
        // The mail-link index drops its rows by trigger.
        deleteStmt.run(row.record_id);
        ftsDeleteRecord(db, ftsName, row.record_id);
      }
    })();
    reportDelta(-bytes_freed);
    return { pruned_count: rows.length, bytes_freed, blob_hashes_freed };
  };

  const dropSchema = (): void => {
    mailLinks.drop();
    dropFtsTable(db, ftsName);
    db.exec(`DROP TABLE IF EXISTS ${tableName}`);
  };

  return {
    upsert: db.transaction(upsert).immediate,
    delete: db.transaction(del).immediate,
    get,
    getByRecordId,
    situationLines,
    stat,
    list,
    listBusy,
    listSnapshots,
    languageSamples,
    listWithAlerts,
    listRepeatingSavedAt,
    invitationCandidates,
    listMailLinks: (target, limit) => mailLinks.list(target, limit).map(row => rowToSnapshot(row as Row)),
    search: query => searchPage(query).matches,
    searchPage,
    checkSpelling: (query: string): FtsWordCheck[] => checkQuerySpelling(db, ftsName, query),
    summarizeParticipant,
    totalBytes,
    referencedBlobHashes,
    eventCount,
    upcomingCount,
    listAllDayOffDays,
    listExchangeOutsideIds,
    overlapCount,
    pruneOlderThan,
    pruneEndedBefore,
    dropSchema,
    tableName,
    ftsName,
  };
};
