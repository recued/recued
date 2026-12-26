import { changesOnlyAlert, normalizeCalendarMutationPatch, requireEventTime } from './mutation-patch.js';
import { assertReviewedResource, currentResourceReview } from '../../resource-review.js';
import { captureCalendarResource } from './resource-review.js';
import { currentPreapprovalIo, type ReviewedCalendarCreateDispatch } from '../../preapproval-io-context.js';
/** D-117 Phase 6 — calendar dispatcher.
 *
 *  Eight kernel ingredients route through this module:
 *
 *    Reads (warehouse-only — adapter never consulted):
 *      calendar-list   → table.list({ start_since, start_until, … }), of
 *                        every calendar when it names none
 *      calendar-get    → table.get(source_id)
 *      calendar-search → table.search({ query, limit })
 *      calendar-stat   → table.stat(source_id)
 *
 *    Writes (verified-then-reflected — adapter must return a
 *    canonical event before the warehouse moves):
 *      calendar-create → provider.createEvent  → applyVerifiedUpsert
 *      calendar-update → provider.updateEvent  → applyVerifiedUpsert
 *      calendar-delete → provider.deleteEvent  → applyVerifiedDelete
 *      calendar-rsvp   → provider.rsvpEvent    → applyVerifiedUpsert
 *
 *  The dispatcher enforces three gates before the adapter call:
 *    1. Instance row exists for `(platform='calendar', slug)`.
 *    2. `auth_state === 'healthy'` (reads tolerate degraded; writes
 *       refuse it).
 *    3. `caps[op] === 'yes'` (or 'local' / 'remote' for search). Read
 *       cap is always 'yes' — we still gate to keep the message
 *       legible if a future probe ever reports 'no'.
 *
 *  `scope='this_and_future'` expansion is **dispatcher-owned** for
 *  gcal + graph: the dispatcher splits into two adapter calls (truncate
 *  master series, then create new series with the patched fields).
 *  CalDAV is **adapter-owned**: it holds the whole series as one ICS
 *  file, so its adapter does the RRULE split locally in a single call
 *  and the dispatcher just forwards `scope='this_and_future'` through.
 *  (gcal/graph still throw `rrule_unsupported` on a `this_and_future`
 *  *delete* — that scope isn't expanded for delete on those two.)
 *
 *  Mutation results map to typed `RpcError` via
 *  `calendarAdapterErrorToRpc`; `io_error` is the "outcome unknown"
 *  variant — we **never** touch the warehouse on it, leaving the next
 *  sync tick to reconcile whatever actually landed on the provider.
 */

import {
  collectionSourceFreshnessOf,
  DAY_MS,
  deriveCollectionSourceFreshness,
  eventSpanIn,
  isAllDaySpanNormal,
  localDayAsDateOnly,
  normalizeAllDaySpan,
  RpcError,
} from '@recued/contracts';
import type { CollectionSourceFreshness } from '@recued/contracts';
import type {
  CalendarCollectionCaps,
  CalendarEventAlertSource,
  CalendarEventRef,
  CalendarRecordHotFields,
  CalendarRecordStat,
  CanonicalEvent,
} from '@recued/contracts';
import type { CollectionInstanceStore } from '../instance-store.js';
import {
  effectiveCaps,
  hasCap,
  type CalendarCapRequirement,
} from './caps.js';
import { CalendarAdapterError } from '@recued/contracts';
import { callCalendarAdapter } from './errors.js';
import type { CalendarCollection } from './calendar-collection.js';
import {
  calendarListLimit,
  type CalendarListQuery,
  type CalendarCollectionTable,
  type CalendarListRow,
  type CalendarRowSnapshot,
} from './calendar-table.js';
import {
  eventAlertsIn,
  type CalendarMutationScope,
  type CalendarProviderPatch,
  type CreateEventInput,
  type ProviderEventPayload,
} from './provider.js';

export interface CalendarDispatcherDeps {
  instances: CollectionInstanceStore;
  /** D-188 — the owner's pause. While it holds, an opened event is not read at its calendar. */
  isPaused?(): boolean;
  /** D-236 — injectable clock for the source-freshness verdict. Defaults to
   *  `Date.now`. Mirrors `CollectionHandlerDeps.now`. */
  now?: () => number;
  /** Lookup the live `CalendarCollection` for `(platform='calendar',
   *  slug)`. Returns `undefined` when the adapter isn't started yet
   *  (enroll-in-progress, crash-loop recovery, …). The composition
   *  root in bin.ts (Phase 9) supplies this hook. */
  getCollection: (slug: string) => CalendarCollection | undefined;
  /** The owner's IANA zone, read per call. `calendar-list`'s `since` / `until`
   *  meet an all-day event at the local midnight its first day begins there.
   *  Absent: at the UTC midnight it is stored as. */
  ownerTimeZone?: () => string;
  /** 2026-12-24 — Recued's alert before every event with a time, in minutes, `null` when it is off, or when it does not come for the
   *  event given (a muted occasion's). Absent where this server sends no alerts (`event-alerts.ts`). */
  usualAlertMinutes?: (event?: CalendarEventRef) => number | null;
}

// ────────────────────────────────────────────────────────────────
// Gate helpers
// ────────────────────────────────────────────────────────────────

const requireRow = (
  deps: CalendarDispatcherDeps,
  slug: string,
): { caps: CalendarCollectionCaps; adapter_type: string } => {
  // Instance store keys on `(platform, slug)` PRIMARY KEY — a slug
  // shared with another platform won't surface here. We get a clean
  // not_found instead of needing a cross-platform disambiguator.
  const row = deps.instances.get('calendar', slug);
  if (!row) {
    throw new RpcError(
      'not_found',
      `CALENDAR_INSTANCE_NOT_FOUND: no calendar instance '${slug}'`,
      404,
    );
  }
  const caps = effectiveCaps(
    row.caps as CalendarCollectionCaps,
    row.auth_state,
  );
  return { caps, adapter_type: row.adapter_type };
};

const requireRead = (
  deps: CalendarDispatcherDeps,
  slug: string,
): { collection: CalendarCollection; caps: CalendarCollectionCaps } => {
  const { caps } = requireRow(deps, slug);
  // Reads tolerate degraded auth — the warehouse holds canonical
  // copies even when the next adapter sync would fail. Distinguish
  // legibly from a missing instance by checking the live collection
  // separately.
  const collection = deps.getCollection(slug);
  if (!collection) {
    throw new RpcError(
      'server_not_reachable',
      `CALENDAR_ADAPTER_UNREACHABLE: instance '${slug}' is not running`,
      503,
    );
  }
  return { collection, caps };
};

const requireWrite = (
  deps: CalendarDispatcherDeps,
  slug: string,
  requirement: CalendarCapRequirement,
): { collection: CalendarCollection; caps: CalendarCollectionCaps } => {
  const { collection, caps } = requireRead(deps, slug);
  if (!hasCap(caps, requirement)) {
    throw new RpcError(
      'forbidden',
      `CALENDAR_CAPABILITY_DENIED: instance '${slug}' lacks '${requirement}'`,
      403,
    );
  }
  return { collection, caps };
};

// ────────────────────────────────────────────────────────────────
// Read handlers
// ────────────────────────────────────────────────────────────────

/** The verdict for a read across several calendars: as current as the least
 *  current of them. A calendar not running counts as never synced. */
const leastCurrent = (
  verdicts: readonly CollectionSourceFreshness[],
  now: number,
): CollectionSourceFreshness => {
  if (verdicts.length === 0) return deriveCollectionSourceFreshness(null, now);
  const neverSynced = verdicts.some((verdict) => verdict.last_success_at === null);
  return {
    last_success_at: neverSynced ? null : Math.min(...verdicts.map((verdict) => verdict.last_success_at!)),
    age_ms: neverSynced ? null : Math.max(...verdicts.map((verdict) => verdict.age_ms!)),
    degraded: verdicts.some((verdict) => verdict.degraded),
    pending: verdicts.reduce((total, verdict) => total + verdict.pending, 0),
    stale: verdicts.some((verdict) => verdict.stale),
  };
};

/** When a row starts on the owner's clock: an all-day event at the local
 *  midnight of its first day, a timed one at its own instant. */
const localStartOf = (row: CalendarListRow, timeZone: string | undefined): number =>
  row.is_all_day ? eventSpanIn(row, timeZone).start : row.start_at;

/** `since` / `until` SELECT EVENTS BY WHEN THEY START ON THE OWNER'S CLOCK
 *  (2026-10-07).
 *
 *  ⛔ They filtered the stored `start_at`, and an all-day event is stored as
 *  the UTC midnight of its day (`calendar-days.ts`). A window for the owner's
 *  day — their local midnight to the next — missed that day's all-day events
 *  west of UTC and took the next day's: for an owner in Los Angeles, today's
 *  holiday began at 4 pm yesterday. Each shipped "today" recipe asked for its
 *  window that way once it read days on the owner's clock.
 *
 *  An all-day event starts at the local midnight of its first day, so the days
 *  whose midnight falls inside `[since, until)` are a run of whole days; they
 *  are found exactly and read as UTC midnights, beside the timed events read as
 *  before. Both halves are cut to the limit, then merged in local start order
 *  (a day's all-day events before its first meeting). */
const listOnOwnerClock = (
  table: Pick<CalendarCollectionTable, 'list'>,
  query: CalendarListQuery,
  timeZone: string | undefined,
): CalendarListRow[] => {
  const { start_since: since, start_until: until } = query;
  if (since === undefined && until === undefined) return table.list(query);
  const timed = table.list({ ...query, is_all_day: false });
  const allDay = table.list({
    ...query,
    is_all_day: true,
    // The first day whose local midnight is at or after `since`; the day
    // after the last whose local midnight is before `until`.
    ...(since === undefined ? {} : { start_since: localDayAsDateOnly(since - 1, timeZone) + DAY_MS }),
    ...(until === undefined ? {} : { start_until: localDayAsDateOnly(until - 1, timeZone) + DAY_MS }),
  });
  return [...allDay, ...timed]
    .sort((a, b) => localStartOf(a, timeZone) - localStartOf(b, timeZone))
    .slice(0, calendarListLimit(query.limit));
};

/** Every calendar's events (2026-10-05), for a list that names no calendar.
 *
 *  Eight shipped recipes defaulted their calendar to `primary` and read it
 *  here, and a server has no calendar by that name unless one was enrolled so:
 *  every run failed on `CALENDAR_INSTANCE_NOT_FOUND`, `today` (pre-installed)
 *  among them. The default calendar is `local`, and an owner may have several.
 *  Rows come in start order, each carrying the calendar it is in
 *  (`collection_slug`, as the cross-instance reads carry it), cut to the same
 *  limit one calendar's read is. An event on two calendars is listed for each. */
const listEveryCalendar = (
  deps: CalendarDispatcherDeps,
  query: CalendarListQuery,
  now: number,
): { records: Array<CalendarListRow & { collection_slug: string }>; source_freshness: CollectionSourceFreshness } => {
  const slugs = deps.instances.list('calendar').map((row) => row.slug).sort();
  const timeZone = deps.ownerTimeZone?.();
  const records: Array<CalendarListRow & { collection_slug: string }> = [];
  const verdicts: CollectionSourceFreshness[] = [];
  for (const slug of slugs) {
    const collection = deps.getCollection(slug);
    if (collection === undefined) {
      verdicts.push(deriveCollectionSourceFreshness(null, now));
      continue;
    }
    for (const record of listOnOwnerClock(collection.table, query, timeZone)) records.push({ ...record, collection_slug: slug });
    verdicts.push(collectionSourceFreshnessOf(collection.health, now));
  }
  // Stable: a tie keeps calendar order, then each calendar's own order.
  records.sort((a, b) => localStartOf(a, timeZone) - localStartOf(b, timeZone));
  return {
    records: records.slice(0, calendarListLimit(query.limit)),
    source_freshness: leastCurrent(verdicts, now),
  };
};

export const handleCalendarList = async (
  deps: CalendarDispatcherDeps,
  input: {
    /** The calendar to read. Empty or absent: every calendar. */
    slug?: string;
    calendar_id?: string;
    /** D-315 slice 7 — every row of one iCalendar UID. */
    ical_uid?: string;
    since?: number;
    until?: number;
    status?: CanonicalEvent['status'];
    limit?: number;
  },
): Promise<{
  records: Array<CalendarListRow & { collection_slug?: string }>;
  source_freshness: CollectionSourceFreshness;
}> => {
  const query: CalendarListQuery = {
    ...(input.calendar_id !== undefined ? { calendar_id: input.calendar_id } : {}),
    ...(typeof input.ical_uid === 'string' && input.ical_uid.length > 0 ? { ical_uid: input.ical_uid } : {}),
    ...(input.since !== undefined ? { start_since: input.since } : {}),
    ...(input.until !== undefined ? { start_until: input.until } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  };
  if (input.slug === undefined || input.slug === '') {
    return listEveryCalendar(deps, query, (deps.now ?? Date.now)());
  }
  const { collection } = requireRead(deps, input.slug);
  const records = listOnOwnerClock(collection.table, query, deps.ownerTimeZone?.());
  // D-236 — calendar has its OWN kernel ingredients and its own dispatcher, so
  // it does NOT ride the `collection.list` path the mail/file verdict
  // travels. Its `health()` supplies the same fields (`last_indexed_at` is the
  // max of the local index and the provider's last successful sync;
  // `pending_queue_size` includes pending series expansions), so the verdict is
  // derived identically rather than approximated.
  return {
    records,
    source_freshness: collectionSourceFreshnessOf(collection.health, (deps.now ?? Date.now)()),
  };
};

export const handleCalendarGet = async (
  deps: CalendarDispatcherDeps,
  input: { slug: string; source_id: string },
): Promise<{ record: CanonicalEvent | null; source_freshness: CollectionSourceFreshness }> => {
  const { collection } = requireRead(deps, input.slug);
  const snapshot = collection.table.get(input.source_id);
  return {
    record: snapshot ? snapshot.event : null,
    source_freshness: collectionSourceFreshnessOf(collection.health, (deps.now ?? Date.now)()),
  };
};

export const handleCalendarSearch = async (
  deps: CalendarDispatcherDeps,
  input: { slug: string; query: string; limit?: number },
): Promise<{
  matches: Array<CalendarRecordHotFields & { body?: string; body_truncated?: boolean }>;
  source_freshness: CollectionSourceFreshness;
}> => {
  const { collection, caps } = requireRead(deps, input.slug);
  if (caps.search === 'none') {
    throw new RpcError(
      'forbidden',
      `CALENDAR_CAPABILITY_DENIED: instance '${input.slug}' has no search capability`,
      403,
    );
  }
  const matches = collection.table.search({
    query: input.query,
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
  return {
    matches: matches.map((m) => ({
      ...m.hot,
      // The event's own description, hydrated from the row — not a window over
      // it. `body_truncated` rides along so a cut body is never read as whole.
      ...(m.body !== undefined ? { body: m.body } : {}),
      ...(m.body_truncated ? { body_truncated: true } : {}),
    })),
    // D-236 — zero matches is an absence, same ambiguity as an empty list.
    source_freshness: collectionSourceFreshnessOf(collection.health, (deps.now ?? Date.now)()),
  };
};

export const handleCalendarStat = async (
  deps: CalendarDispatcherDeps,
  input: { slug: string; source_id: string },
): Promise<CalendarRecordStat> => {
  const { collection } = requireRead(deps, input.slug);
  return collection.table.stat(input.source_id);
};

// ────────────────────────────────────────────────────────────────
// Write handlers — verified-then-reflected
// ────────────────────────────────────────────────────────────────

/** An all-day event's times as the days they name (`calendar-days.ts`).
 *
 *  ⛔ Every reader takes an all-day event's `start_at` / `end_at` as UTC
 *  midnights, and every adapter writes them to its provider that way (Google
 *  and Outlook by their UTC date, CalDAV as `VALUE=DATE`). A writer is not
 *  held to it anywhere else: an intake form sends the local midnight in its
 *  zone, a model whatever it chose, a time picked for the event whatever was
 *  picked. Stored as is, the event sat a day off for every reader west (or
 *  east) of UTC — the local calendar kept it, and Google truncated it to the
 *  wrong date. So every write is held to it here, where all of them pass. */
const withAllDayDays = <T extends { start_at: number; end_at: number; timezone: string; is_all_day: boolean }>(
  event: T,
): T =>
  !event.is_all_day || isAllDaySpanNormal(event)
    ? event
    : { ...event, ...normalizeAllDaySpan(event.start_at, event.end_at, event.timezone) };

/** D-329 — what an event create checks before it calls its calendar: the calendar exists
 *  and may create events. `handleCalendarCreate` runs it, and so does `calendar.create`'s
 *  check before the owner is asked, so the two cannot disagree. */
export const checkCalendarCreate = (
  deps: CalendarDispatcherDeps,
  input: { slug: string },
): { collection: CalendarCollection } => requireWrite(deps, input.slug, 'create_event');

/** D-336 (spec §48) — the calendar a create that names none goes on: the account's own main
 *  calendar (`is_default`: Google's primary, Outlook's default), or its only writable one.
 *  ⛔ The chat's `calendar.create` asked every account for the calendar `local`, which only
 *  the local account has: on Google, Outlook or CalDAV it failed with "not found". A CalDAV
 *  server names no main calendar, so one with several is refused, naming them. */
export const defaultCalendarFor = async (
  deps: CalendarDispatcherDeps,
  input: { slug: string },
): Promise<string> => {
  const { collection } = checkCalendarCreate(deps, input);
  const list = collection.provider.listWritableCalendars;
  if (!list) {
    throw new RpcError('forbidden', `CALENDAR_CAPABILITY_DENIED: instance '${input.slug}' cannot list its calendars`, 403);
  }
  const calendars = await callCalendarAdapter(input.slug, 'calendar-list-writable', () => list());
  const chosen = calendars.find((cal) => cal.is_default === true) ?? (calendars.length === 1 ? calendars[0] : undefined);
  if (chosen !== undefined) return chosen.calendar_id;
  if (calendars.length === 0) {
    throw new RpcError('bad_request', `CALENDAR_NO_WRITABLE_CALENDAR: '${input.slug}' has no calendar a new event can go on`, 400);
  }
  const names = calendars.slice(0, 10).map((cal) => `"${cal.name}"`).join(', ');
  throw new RpcError(
    'bad_request',
    `CALENDAR_NO_MAIN_CALENDAR: '${input.slug}' has ${calendars.length} calendars (${names}) and none is its main one, `
      + 'so an event cannot go on it from here. Tell the user they can add it with New event in Data → Calendar, where they choose the calendar',
    400,
  );
};

/** D-336 (spec §48) — whether a change to this event asks its calendar to tell the guests,
 *  as the owner's own edit does (`updateOwnerCalendarEvent`): when it has any. ⛔ An AI's or
 *  a recipe's move or cancel of a Google event changed it for the guests' calendars and told
 *  no one: Google emails a guest only when the change asks it to (`sendUpdates`), and only
 *  the owner's edit asked. Outlook and a CalDAV server tell guests themselves. */
const notifiesGuests = (event: CanonicalEvent): boolean => Boolean(event.attendees?.length);

/** D-329 — what an event update checks before it calls its calendar: the calendar may
 *  update events, the event is on it, and the change leaves it ending after it starts.
 *  `handleCalendarUpdate` runs it, and so does `calendar.update`'s check before the owner
 *  is asked. ⛔ A start moved past the old end, with no new end, went to the provider and
 *  failed only after the owner had approved it. */
export const checkCalendarUpdate = (
  deps: CalendarDispatcherDeps,
  input: { slug: string; source_id: string; patch: CalendarProviderPatch },
): { collection: CalendarCollection; existing: CalendarRowSnapshot; patch: CalendarProviderPatch } => {
  const { collection } = requireWrite(deps, input.slug, 'update_event');
  const existing = collection.table.get(input.source_id);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `CALENDAR_EVENT_NOT_FOUND: '${input.source_id}' on instance '${input.slug}'`,
      404,
    );
  }
  const patch = normalizeCalendarMutationPatch(input.patch, existing.event);
  if ((patch.end_at ?? existing.event.end_at) <= (patch.start_at ?? existing.event.start_at)) {
    throw new RpcError(
      'bad_request',
      'CALENDAR_EVENT_ENDS_BEFORE_IT_STARTS: the event would end before it starts; send end_at with the new start_at',
      400,
    );
  }
  return { collection, existing, patch };
};

/** 2026-12-07 (the owner: "go ahead with A") — what an event update would change, as the chat's `calendar.update` asks
 *  before the owner is: the fields whose value is not the event's already (`changes`), and the event as it stands, for a
 *  refusal to name. */
export interface CalendarUpdateCheck {
  readonly changes: readonly string[];
  readonly event: { readonly summary?: string; readonly start_at: number; readonly end_at: number; readonly is_all_day?: boolean;
    readonly marked_private?: boolean; readonly location?: string; readonly timezone?: string; readonly status?: CanonicalEvent['status'];
    readonly is_recurring?: true };
  /** 2026-12-24 — the alerts set on the event (`eventAlertsIn`), and whether Recued sends them or the event's own calendar does. */
  readonly alert: { readonly set?: readonly number[]; readonly sent_by: CalendarEventAlertSource['sent_by'] };
}
/** 2026-12-07 (the owner: "go ahead with A") — the fields of a checked update (`checkCalendarUpdate`'s patch) whose value
 *  is not what the event has already. A zone the event has none of is no change by itself: its times read the same. An
 *  empty description is none, and so is an empty place. In the §36 season, the strength session moved to Friday at 16:00 on Thursday was moved
 *  there again on three later evenings, each time on a new approval card. 2026-12-11 (D-343 §10.47; the owner: "go ahead
 *  with the proposed approaches") — nor is another zone sent with times: the times are instants, and they decide a move.
 *  In the season's 12-11 run, Sunday's and Monday's evenings sent the times the event had already with a zone it did not
 *  have ("UTC", then "Europe/Dublin"), and each went to the owner as a new card. A zone sent alone is still a change. */
export const calendarUpdateChanges = (existing: CanonicalEvent, patch: CalendarProviderPatch, kind: string): string[] =>
  Object.entries(patch).filter(([key, value]) => {
    if (value === undefined) return false;
    const now = (existing as unknown as Record<string, unknown>)[key];
    if (key === 'timezone') return typeof now === 'string' && now !== '' && now !== value
      && patch.start_at === undefined && patch.end_at === undefined;
    if (key === 'description' || key === 'location') return (now ?? '') !== (value ?? '');
    if (key === 'reminders') return eventAlertsIn(kind, existing)?.join() !== eventAlertsIn(kind, patch)?.join();
    return JSON.stringify(now) !== JSON.stringify(value);
  }).map(([key]) => key);

interface CalendarCreateInput {
  slug: string;
  calendar_id: string;
  event: CreateEventInput;
  /** Owner form's calendar binding, rechecked at handoff and before mirroring. */
  beforeSend?: () => void;
  onStored?: Parameters<CalendarCollection['applyVerifiedUpsert']>[3];
}

export const createCalendarAtProvider = async (
  deps: CalendarDispatcherDeps,
  input: CalendarCreateInput,
  reviewed?: ReviewedCalendarCreateDispatch,
) => {
  const { collection } = checkCalendarCreate(deps, input);
  const calendarId = reviewed?.calendar_id ?? input.calendar_id;
  const checkCollection = () => {
    if (deps.isPaused?.() || deps.getCollection(input.slug) !== collection) {
      throw new RpcError('preapproval_stale', 'The reviewed calendar changed or is paused.', 409);
    }
  };
  const check = reviewed ? () => { checkCollection(); reviewed.assertCurrent(); } : input.beforeSend;
  // A recipe leaves out what nobody gave. Such an event is on, and has no title: Recued's own calendar and a CalDAV one cannot
  // write it down without a status and a title. Only its times nobody can guess.
  const { start_at, end_at, status, summary } = (input.event ?? {}) as Partial<CreateEventInput>;
  requireEventTime(start_at);
  requireEventTime(end_at);
  const event = withAllDayDays({ ...input.event, status: status || 'confirmed', summary: summary ?? '' });
  const payload = await callCalendarAdapter(input.slug, 'calendar-create', () => {
    if (!reviewed) return collection.provider.createEvent(calendarId, event, input.beforeSend);
    if (!collection.provider.createReviewedEvent) throw new RpcError('preapproval_stale', 'The calendar can no longer create a verifiable event.', 409);
    return collection.provider.createReviewedEvent(calendarId, event, reviewed.proof, () => {
      checkCollection();
      reviewed.beforeSend();
    });
  });
  reviewed?.afterReturn();
  check?.();
  if (!payload.event.source_id || payload.event.calendar_id !== calendarId) {
    throw new RpcError('upstream_error', 'The calendar returned an event outside the selected calendar. Check that calendar before creating another event.', 502);
  }
  return { collection, payload, check };
};

export const handleCalendarCreate = async (
  deps: CalendarDispatcherDeps,
  input: CalendarCreateInput,
): Promise<{ source_id: string; ical_uid: string }> => {
  const io = currentPreapprovalIo();
  const reviewed = io?.prepareCalendarCreate ? await io.prepareCalendarCreate({
    slug: input.slug, calendar_id: input.calendar_id, event: input.event,
  }) : undefined;
  const { collection, payload, check } = await createCalendarAtProvider(deps, input, reviewed);
  // ⛔ A UID asked for and not kept: Graph's `iCalUId` is read-only, so an
  // Outlook event made from an invite carries Exchange's own id, and the
  // Calendar Invites recipe never found it again by the invite's UID: every
  // update or cancellation added another event. Recued's copy keeps the UID
  // asked for, across every later sync (2026-11-26).
  const asked = typeof input.event.ical_uid === 'string' && input.event.ical_uid !== '' ? input.event.ical_uid : undefined;
  const stored = asked === undefined || payload.event.ical_uid === asked
    ? payload
    : { ...payload, event: { ...payload.event, ical_uid: asked }, kept_ical_uid: asked };
  await collection.applyVerifiedUpsert(stored, undefined,
    check ? () => { check(); return true; } : undefined, input.onStored);
  return { source_id: stored.event.source_id, ical_uid: stored.event.ical_uid };
};

/** Patch an event. For `scope='this_and_future'` on gcal/graph the
 *  dispatcher splits into two adapter calls (truncate the master
 *  series + create a new series with the patched fields starting at
 *  the triggering instance). The first call lands; if the second
 *  fails, we surface `io_error` with explicit "master truncated, new
 *  series not created" messaging so the recipe's `fail_on` branch
 *  can decide. CalDAV does the same split locally inside its adapter
 *  (single call) since it holds the ICS — the dispatcher just forwards
 *  the scope through and upserts the returned new-series payload. */
/** Only the built-in local provider may prepare a write for a shared commit.
 * Provider/body preparation never runs while holding the realm write lock. */
export const prepareLocalCalendarUpdate = async (deps: CalendarDispatcherDeps,
  input: { slug: string; source_id: string; patch: CalendarProviderPatch; scope?: CalendarMutationScope }):
Promise<import('../../local-transaction.js').PreparedLocalWrite> => {
  const { collection } = requireWrite(deps, input.slug, 'update_event');
  if (collection.provider.kind !== 'local' || !collection.prepareVerifiedUpsert
    || (input.scope != null && input.scope !== 'this_instance') || !currentResourceReview()) {
    throw new RpcError('local_changes_unsupported', 'Atomic changes require a reviewed single-event local Calendar update.', 409);
  }
  const guarded = assertReviewedResource(captureCalendarResource(deps, 'calendar-update', input as unknown as Record<string, unknown>));
  if (guarded?.precondition.kind !== 'local_version') throw new RpcError('local_changes_unsupported', 'A local Calendar version is required.', 409);
  const row = collection.table.get(input.source_id)!;
  const payload = await collection.provider.updateEvent({ calendar_id: row.event.calendar_id, source_id: input.source_id,
    patch: normalizeCalendarMutationPatch(input.patch, row.event), scope: 'this_instance' });
  const prepared = await collection.prepareVerifiedUpsert(payload, guarded.precondition.value);
  return { db: prepared.db, apply: () => {
    const live = requireWrite(deps, input.slug, 'update_event').collection;
    if (live !== collection || live.provider.kind !== 'local') throw new RpcError('resource_conflict', 'The local Calendar was replaced.', 409);
    assertReviewedResource(captureCalendarResource(deps, 'calendar-update', input as unknown as Record<string, unknown>));
    prepared.apply();
  } };
};

export const handleCalendarUpdate = async (
  deps: CalendarDispatcherDeps,
  input: {
    slug: string;
    source_id: string;
    patch: CalendarProviderPatch;
    scope?: CalendarMutationScope;
  },
): Promise<{ source_id: string; deleted?: true }> => {
  const { collection, existing, patch } = checkCalendarUpdate(deps, input);
  const guarded = currentResourceReview() ? assertReviewedResource(
    captureCalendarResource(deps, 'calendar-update', input as unknown as Record<string, unknown>)) : undefined;
  const expected_etag = guarded?.precondition.kind === 'etag' ? guarded.precondition.value : undefined;
  const expected_version = guarded?.precondition.kind === 'local_version' ? guarded.precondition.value : undefined;
  const calendar_id = existing.event.calendar_id;
  const scope: CalendarMutationScope = input.scope ?? 'this_instance';

  if (scope === 'this_and_future') {
    // CalDAV holds the whole series as one ICS file, so its adapter
    // owns the split locally (truncate master + new series) in a single
    // call. gcal/graph are REST APIs with no local ICS — the dispatcher
    // splits those into two adapter calls.
    if (collection.provider.kind === 'caldav') {
      const payload = await callCalendarAdapter(
        input.slug,
        'calendar-update[this_and_future]',
        () =>
          collection.provider.updateEvent({
            calendar_id,
            source_id: input.source_id,
            ...(notifiesGuests(existing.event) ? { notify_attendees: true } : {}),
            patch,
            scope: 'this_and_future',
          }),
      );
      await collection.applyVerifiedUpsert(payload, expected_version);
      return { source_id: payload.event.source_id };
    }
    return executeThisAndFuture(deps, collection, { ...input, patch }, existing.event, calendar_id);
  }

  const reviewedIo = currentPreapprovalIo();
  const review = currentResourceReview();
  // D-336 (spec §56) — Outlook keeps no cancelled event: it takes no status in an update, and
  // cancelling one is deleting it, which on the organizer's calendar sends its guests a
  // cancellation. So a cancel there deletes it, under the same reviewed version (If-Match).
  // Before, the update was refused ("To cancel the event, delete it."), and nothing in Recued
  // could delete an Outlook event (spec §54).
  if (patch.status === 'cancelled' && collection.provider.kind === 'graph') {
    if (review) await reviewedIo?.beforeCalendarProvider?.(review, true);
    await callCalendarAdapter(input.slug, 'calendar-delete', () =>
      collection.provider.deleteEvent({
        calendar_id,
        source_id: input.source_id,
        ...(expected_etag ? { expected_etag } : {}),
        ...(notifiesGuests(existing.event) ? { notify_attendees: true } : {}),
        scope,
      }),
    );
    if (review) reviewedIo?.afterCalendarProvider?.();
    collection.applyVerifiedDelete(input.source_id, expected_version);
    return { source_id: input.source_id, deleted: true };
  }
  if (review) await reviewedIo?.beforeCalendarProvider?.(review, collection.provider.kind !== 'local');
  const payload = await callCalendarAdapter(input.slug, 'calendar-update', () =>
    collection.provider.updateEvent({
      calendar_id,
      source_id: input.source_id,
      ...(expected_etag ? { expected_etag } : {}),
      ...(notifiesGuests(existing.event) && !changesOnlyAlert(patch) ? { notify_attendees: true } : {}),
      patch,
      scope,
    }),
  );
  if (review) reviewedIo?.afterCalendarProvider?.();
  await collection.applyVerifiedUpsert(payload, expected_version);
  return { source_id: payload.event.source_id };
};

const executeThisAndFuture = async (
  deps: CalendarDispatcherDeps,
  collection: CalendarCollection,
  input: {
    slug: string;
    source_id: string;
    patch: CalendarProviderPatch;
  },
  existing: CanonicalEvent,
  calendar_id: string,
): Promise<{ source_id: string }> => {
  // Step 1 — truncate the master series. The adapter receives the
  // triggering instance's start as the patch boundary; how it builds
  // the UNTIL value lives inside gcal/graph adapters per provider
  // quirks (RFC 5545 vs Graph's own RRULE syntax).
  const masterSourceId =
    existing.recurring_event_id ?? input.source_id;
  const truncatePatch: Partial<CanonicalEvent> = {
    recurrence_rule: encodeUntilBoundary(existing),
  };
  const truncated = await callCalendarAdapter(
    input.slug,
    'calendar-update[truncate-series]',
    () =>
      collection.provider.updateEvent({
        calendar_id,
        source_id: masterSourceId,
        ...(notifiesGuests(existing) ? { notify_attendees: true } : {}),
        patch: truncatePatch,
        scope: 'series',
      }),
  );
  await collection.applyVerifiedUpsert(truncated);

  // Step 2 — create a fresh event at the triggering instance's
  // start with the requested patch applied. If this fails, the
  // master series is already truncated — surface the unverified
  // outcome explicitly via io_error.
  const merged = mergeCreateBody(existing, input.patch);
  // The new series invites the guests the old one had, as the truncation tells them.
  const newSeriesEvent = withAllDayDays(merged.attendees?.length ? { ...merged, send_invitations: true as const } : merged);
  let newSeries: ProviderEventPayload;
  try {
    newSeries = await callCalendarAdapter(
      input.slug,
      'calendar-update[create-new-series]',
      () => collection.provider.createEvent(calendar_id, newSeriesEvent),
    );
  } catch (err) {
    // Already an RpcError from callCalendarAdapter — wrap with the
    // partial-progress note so authors can branch.
    if (err instanceof RpcError) {
      throw new RpcError(
        err.code,
        `${err.message} — NOTE: master series '${masterSourceId}' was truncated successfully but the new series at this_and_future was not created. The next sync tick will reflect provider state.`,
        err.status ?? 502,
      );
    }
    throw err;
  }
  await collection.applyVerifiedUpsert(newSeries);
  return { source_id: newSeries.event.source_id };
};

const encodeUntilBoundary = (event: CanonicalEvent): string => {
  // The adapter handles the actual RRULE rewrite — this stub
  // surfaces the cutoff timestamp as a sentinel that gcal/graph
  // adapters parse + transform into provider-specific RRULE syntax.
  // We pass the triggering instance's start; the adapter rounds back
  // by 1 ms so the master series truly ends BEFORE the new series.
  return `RECUED:UNTIL=${event.start_at}`;
};

const mergeCreateBody = (
  existing: CanonicalEvent,
  patch: CalendarProviderPatch,
): CreateEventInput => {
  // Project the existing event minus identity fields, layer patch
  // on top. `recurrence_rule` keeps the pre-truncation form so the
  // new series picks up the same cadence; the adapter computes the
  // window from the new start.
  return {
    calendar_id: existing.calendar_id,
    summary: patch.summary ?? existing.summary,
    ...(patch.description !== undefined ? { description: patch.description } : existing.description !== undefined ? { description: existing.description } : {}),
    ...(patch.location !== undefined ? { location: patch.location } : existing.location !== undefined ? { location: existing.location } : {}),
    start_at: patch.start_at ?? existing.start_at,
    end_at: patch.end_at ?? existing.end_at,
    timezone: patch.timezone ?? existing.timezone,
    is_all_day: patch.is_all_day ?? existing.is_all_day,
    ...(patch.organizer !== undefined ? { organizer: patch.organizer } : existing.organizer !== undefined ? { organizer: existing.organizer } : {}),
    ...(patch.attendees !== undefined ? { attendees: patch.attendees } : existing.attendees !== undefined ? { attendees: existing.attendees } : {}),
    status: patch.status ?? existing.status,
    ...(patch.recurrence_rule !== undefined ? { recurrence_rule: patch.recurrence_rule } : existing.recurrence_rule !== undefined ? { recurrence_rule: existing.recurrence_rule } : {}),
    ...(patch.conference_url !== undefined ? { conference_url: patch.conference_url } : existing.conference_url !== undefined ? { conference_url: existing.conference_url } : {}),
    ...(patch.reminders !== undefined ? { reminders: patch.reminders } : existing.reminders !== undefined ? { reminders: existing.reminders } : {}),
    ...(patch.calendar_name !== undefined ? { calendar_name: patch.calendar_name } : existing.calendar_name !== undefined ? { calendar_name: existing.calendar_name } : {}),
    ...(patch.recurring_event_id !== undefined ? { recurring_event_id: patch.recurring_event_id } : {}),
  };
};

/** Prepare a reviewed local deletion and revalidate its binding at commit. */
export const prepareLocalCalendarDelete = async (deps: CalendarDispatcherDeps,
  input: { slug: string; source_id: string; scope?: CalendarMutationScope }):
Promise<import('../../local-transaction.js').PreparedLocalWrite> => {
  const { collection } = requireWrite(deps, input.slug, 'delete_event');
  if (collection.provider.kind !== 'local' || collection.stopped || !collection.prepareVerifiedDelete
    || (input.scope != null && input.scope !== 'this_instance') || !currentResourceReview()) {
    throw new RpcError('local_changes_unsupported', 'Atomic deletion requires a reviewed single local Calendar event.', 409);
  }
  const guarded = assertReviewedResource(captureCalendarResource(deps, 'calendar-delete', input as unknown as Record<string, unknown>));
  if (guarded?.precondition.kind !== 'local_version') throw new RpcError('local_changes_unsupported', 'A local Calendar version is required.', 409);
  const row = collection.table.get(input.source_id)!;
  await collection.provider.deleteEvent({ calendar_id: row.event.calendar_id, source_id: input.source_id, scope: 'this_instance' });
  const prepared = collection.prepareVerifiedDelete(input.source_id, guarded.precondition.value);
  return { db: prepared.db, apply: () => {
    const live = requireWrite(deps, input.slug, 'delete_event').collection;
    if (live !== collection || live.provider.kind !== 'local' || live.stopped) throw new RpcError('resource_conflict', 'The local Calendar was replaced or stopped.', 409);
    assertReviewedResource(captureCalendarResource(deps, 'calendar-delete', input as unknown as Record<string, unknown>));
    prepared.apply();
  } };
};

export const handleCalendarDelete = async (
  deps: CalendarDispatcherDeps,
  input: {
    slug: string;
    source_id: string;
    scope?: CalendarMutationScope;
  },
): Promise<{ deleted: true; source_id: string }> => {
  const { collection } = requireWrite(deps, input.slug, 'delete_event');
  const existing = collection.table.get(input.source_id);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `CALENDAR_EVENT_NOT_FOUND: '${input.source_id}' on instance '${input.slug}'`,
      404,
    );
  }
  const guarded = currentResourceReview() ? assertReviewedResource(
    captureCalendarResource(deps, 'calendar-delete', input as unknown as Record<string, unknown>)) : undefined;
  const expected_etag = guarded?.precondition.kind === 'etag' ? guarded.precondition.value : undefined;
  const expected_version = guarded?.precondition.kind === 'local_version' ? guarded.precondition.value : undefined;
  const calendar_id = existing.event.calendar_id;
  const scope: CalendarMutationScope = input.scope ?? 'this_instance';

  const reviewedIo = currentPreapprovalIo();
  const review = currentResourceReview();
  if (review) await reviewedIo?.beforeCalendarProvider?.(review, collection.provider.kind !== 'local');
  await callCalendarAdapter(input.slug, 'calendar-delete', () =>
    collection.provider.deleteEvent({
      calendar_id,
      source_id: input.source_id,
      ...(expected_etag ? { expected_etag } : {}),
      ...(notifiesGuests(existing.event) ? { notify_attendees: true } : {}),
      scope,
    }),
  );
  if (review) reviewedIo?.afterCalendarProvider?.();
  // For `this_and_future` the triggering occurrence + its tail are gone
  // on the provider; we drop the triggering row now and let the next
  // sync tick reconcile the truncated tail (the caldav adapter does the
  // RRULE split locally — gcal/graph still throw rrule_unsupported for
  // this scope on delete, which surfaces above before we reach here).
  collection.applyVerifiedDelete(input.source_id, expected_version);
  // D-210 step 3 — echo the removed event's id so the engine's D-120
  // write link can key `calendar:<source_id>` after the warehouse row is
  // gone (the manifest's `writes.id_output_field` reads it here). The
  // caller already knows the id it asked to delete; surfacing it costs
  // nothing and keeps delete symmetric with create/update.
  return { deleted: true, source_id: input.source_id };
};

export const handleCalendarRsvp = async (
  deps: CalendarDispatcherDeps,
  input: {
    slug: string;
    source_id: string;
    response: 'accepted' | 'declined' | 'tentative';
    comment?: string;
  },
): Promise<{ source_id: string; response_status: string }> => {
  const { collection } = requireWrite(deps, input.slug, 'rsvp');
  const existing = collection.table.get(input.source_id);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `CALENDAR_EVENT_NOT_FOUND: '${input.source_id}' on instance '${input.slug}'`,
      404,
    );
  }
  const calendar_id = existing.event.calendar_id;
  const selfAttendee = (existing.event.attendees ?? []).find(
    (a) => a.is_self,
  );
  const payload = await callCalendarAdapter(input.slug, 'calendar-rsvp', () =>
    collection.provider.rsvpEvent({
      calendar_id,
      source_id: input.source_id,
      response: input.response,
      ...(input.comment !== undefined ? { comment: input.comment } : {}),
      ...(selfAttendee?.email ? { self_email: selfAttendee.email } : {}),
    }),
  );
  if ('removed' in payload) {
    collection.applyVerifiedDelete(input.source_id, existing.resource_version);
    return { source_id: payload.source_id, response_status: payload.response_status };
  }
  await collection.applyVerifiedUpsert(payload, existing.resource_version);
  const updatedSelf =
    payload.event.attendees?.find((a) => a.is_self) ?? selfAttendee;
  return {
    source_id: payload.event.source_id,
    response_status: updatedSelf?.response_status ?? input.response,
  };
};

// Re-export for tests + downstream wiring.
export { CalendarAdapterError };
