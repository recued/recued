/** D-117 Phase 2 — CalendarProvider interface.
 *
 *  Three concrete implementations land in Phases 3 / 4 / 5:
 *    `gcal`   — Google Calendar (OAuth + `events.list` +
 *               `singleEvents=true` + `syncToken`).
 *    `graph`  — Microsoft Graph (OAuth + `/me/calendarView/delta`).
 *    `caldav` — CalDAV (basic / app-password + `REPORT
 *               calendar-query` + per-resource ETag + local
 *               `rrule.js` expansion).
 *
 *  Each adapter owns its transport + canonicalization but presents
 *  the same narrow surface to the outer `CalendarCollection` (Phase
 *  6) so the dispatcher stays provider-agnostic.
 *
 *  Lifecycle mirrors `MailProvider` (D-106):
 *
 *    `connect()`     — bring the provider online. OAuth refresh,
 *                      CalDAV PROPFIND, etc. Called from
 *                      `CalendarCollection.sync.start()` before the
 *                      initial scan.
 *    `initialScan()` — fetch events inside
 *                      `[now - backfill_days, now + expansion_future_days]`,
 *                      firing `onEvent` per expanded instance. Returning
 *                      `false` from the callback aborts the scan —
 *                      used in tests + budget-aware ingestion.
 *    `startSync()`   — begin continuous delta polling. Returns a
 *                      stop function; `CalendarCollection` calls it
 *                      on drain.
 *    `close()`       — release connections + timers. Idempotent.
 *    `health()`      — current provider state snapshot; surfaces
 *                      via the collection's heartbeat envelope.
 *
 *  Mutation methods (`createEvent`, `updateEvent`, `deleteEvent`,
 *  `rsvpEvent`) are the write-back path for
 *  `calendar-create` / `calendar-update` / `calendar-delete` /
 *  `calendar-rsvp` ingredients. Per D-117's load-bearing rule
 *  "Warehouse never holds a version the provider hasn't
 *  acknowledged", each mutation either returns a canonical event
 *  (verified success — caller writes it into the warehouse) or
 *  throws `CalendarAdapterError` (warehouse untouched, recipe
 *  `fail_on` surfaces the error).
 *
 *  Caps probing (`probeCaps`) runs once at enrollment and returns
 *  the `CalendarCollectionCaps` cached onto the `collection_instances`
 *  row. Re-probing is a rare admin action — the dispatcher reads
 *  cached caps on every call for cheap gate enforcement.
 */

import {
  CalendarAdapterError,
  calendarEventAlerts,
  type CalendarCollectionCaps,
  type CanonicalEvent,
} from '@recued/contracts';

/** Calendar adapter kinds. `gcal` / `graph` / `caldav` (D-117) match the
 *  mail launch pattern; `local` (D-173 P4.3) is the credential-free,
 *  warehouse-only calendar — see `local-provider.ts`. */
export type CalendarProviderKind = 'gcal' | 'graph' | 'caldav' | 'local' | 'ics_feed';

/** A canonical event + adapter-side metadata surfaced to the
 *  `CalendarCollection` layer during sync + write-back. The outer
 *  collection decides body-storage split (inline vs CAS) by inspecting
 *  `description_bytes`; the adapter does not touch CAS itself. */
export interface ProviderEventPayload {
  event: CanonicalEvent;
  /** Size of `event.description` in bytes (UTF-8). Zero when the
   *  event has no description. The collection uses this to decide
   *  inline-vs-CAS storage. */
  description_bytes: number;
  /** Provider resource validator when available. Independent of the
   * account sync cursor; used to reject stale invitation responses. */
  etag?: string;
  /** The provider's copy did not change; Recued reads it differently now (a
   *  CalDAV time read in its zone, 2026-10-07). The row is corrected without
   *  an `updated` event — a reschedule tracker would otherwise count every
   *  event once — and one it adds starts no automation. */
  correction?: true;
  /** A create's asked-for UID that the calendar did not keep: Recued's copy
   *  keeps it from now on (`CalendarUpsertInput.kept_ical_uid`). Set by the
   *  create op only. */
  kept_ical_uid?: string;
}

/** CalDAV: the complete set of rows one calendar object resource makes in a
 *  window. A row of that event inside the window and not in `keep` is one the
 *  resource no longer makes — a date deleted, a series cut short, the event
 *  deleted (`keep` empty) — and is removed. Rows outside the window are
 *  history, and stay. */
export interface CalendarSeriesSnapshot {
  calendar_id: string;
  ical_uid: string;
  /** Inclusive bounds on `start_at`. */
  window: { start: number; end: number };
  keep: readonly string[];
  /** As a payload's: the rows it removes were never the event's dates, so no automation starts. */
  correction?: true;
}

/** Every row one calendar makes in a window, after a listing that read all of
 *  it: CalDAV's scan of every resource, or Google's and Outlook's listing of the
 *  window in place of a sync token or delta link (expired, or not yet held, or
 *  the window having moved), which reports no deletion. A row of that calendar
 *  inside the window and not in `keep` is one the calendar no longer holds: an
 *  event deleted while Recued was not watching, or a row an older reader filed
 *  under another identity (it took an alert's UID for its event's). It is
 *  removed. */
export interface CalendarSnapshot {
  calendar_id: string;
  /** Inclusive bounds on `start_at`. */
  window: { start: number; end: number };
  keep: readonly string[];
}

/** A validated published feed is a complete replacement of its mirrored rows. */
export interface CalendarFeedSnapshot {
  calendar_id: string;
  events: readonly ProviderEventPayload[];
}

/** The `start_at` bounds a listing of `[from, until)` speaks for: a day in from
 *  each end. Google and Outlook match an all-day event by midnight in the
 *  calendar's own zone while its row may keep another midnight, up to 14 hours
 *  apart, so a row near either end may be one the listing left out though the
 *  event is still there. */
export const listedWindow = (from: number, until: number): CalendarSnapshot['window'] => ({
  start: from + 86_400_000,
  end: until - 86_400_000,
});

/** How far a calendar's window moves before its days ahead are read again. A
 *  provider tells of a changed event, and a repeating event does not change
 *  when its next date comes into the window as the days pass: read once, a
 *  weekly meeting had no date left after 90 days without a restart
 *  (2026-12-23). A week, or half the days ahead where that is less; at least a
 *  day. */
export const windowMoveMs = (futureDays: number): number =>
  Math.max(1, Math.min(7, futureDays / 2)) * 86_400_000;

/** One event delivered by the continuous sync loop. */
export interface CalendarSyncEvent {
  /** `series` (CalDAV): reconcile one event's rows with `series`.
   *  `calendar` (Google, Outlook): reconcile one calendar's rows with
   *  `calendar`, after a listing of the whole window: one that replaced an
   *  expired or missing cursor, or gave a new one as the window moved. */
  kind: 'created' | 'updated' | 'deleted' | 'series' | 'calendar' | 'feed_snapshot';
  /** Stable identifier within this provider/account. gcal: event id,
   *  graph: message id, caldav: `<calendar>:<uid>[:<occurrence>]`. The
   *  collection hashes into `record_id`. */
  source_id: string;
  /** Present on `created` / `updated`, omitted on `deleted`. */
  payload?: ProviderEventPayload;
  /** Present on `series`. */
  series?: CalendarSeriesSnapshot;
  /** Present on `calendar`. */
  calendar?: CalendarSnapshot;
  feed_snapshot?: CalendarFeedSnapshot;
}

export type CalendarSyncCallback = (
  event: CalendarSyncEvent,
) => Promise<void>;

/** Provider lifecycle snapshot. Folded into
 *  `CalendarCollectionHealth` alongside local counters. */
export interface CalendarProviderHealth {
  /** Unix-ms of the last successful poll tick. 0 before first
   *  success. */
  last_successful_sync_at: number;
  /** Rolling error count across the last 24 h, and when the last one was
   *  (`recent-errors.ts`). */
  error_count_24h: number;
  last_error_at?: number;
  /** Depth of the adapter's internal fetch queue. 0 when idle. */
  pending_queue_size: number;
  /** Count of recurring-event series queued for re-expansion after a
   *  master-RRULE change. Bubbles up to
   *  `CalendarCollectionHealth.pending_queue_size` so operators see
   *  adapter back-pressure. */
  pending_series_expansions: number;
}

export interface InitialScanOptions {
  /** How far back to look. Combined with `expansion_past_days` on
   *  the instance row. */
  backfill_days: number;
  /** Forward window for RRULE expansion. Combined with
   *  `expansion_past_days` for the initial window. */
  expansion_future_days: number;
  expansion_past_days: number;
  /** Emits once per expanded instance. Return `false` to abort the
   *  scan (used in tests / budget-aware ingestion). */
  onEvent: (payload: ProviderEventPayload) => Promise<boolean>;
  /** CalDAV: after a resource's instances, the set of rows it makes in the
   *  window, so rows it no longer makes are removed. */
  onSeries?: (series: CalendarSeriesSnapshot) => Promise<void>;
  /** CalDAV: after a calendar's every resource was read, every row they make
   *  in the window — so a row none makes is removed. */
  onCalendar?: (calendar: CalendarSnapshot) => Promise<void>;
  onFeedSnapshot?: (snapshot: CalendarFeedSnapshot) => Promise<void>;
}

/** Recurrence scope for `updateEvent` / `deleteEvent` on series. */
export type CalendarMutationScope =
  | 'this_instance'
  | 'this_and_future'
  | 'series';

/** Generated from an original, host-owned reviewed invocation. Neither field
 * is accepted from a recipe or an interactive Calendar request. */
export interface ReviewedCalendarCreateProof {
  event_id: string;
  marker: string;
}

export interface ReviewedCalendarEventMatch {
  event_url?: string;
}

/** Payload for `createEvent`. Matches `CanonicalEvent` minus the
 *  provider-assigned identity fields. */
export type CreateEventInput = Omit<
  CanonicalEvent,
  'source_id' | 'ical_uid' | 'created_at' | 'updated_at'
> & {
  /** D-315 slice 7 — the iCalendar UID to give the event: an emailed
   *  invite's own, so the organizer's later updates and cancellation find
   *  the event by it. Kept by CalDAV (when it is safe as a file name), the
   *  local calendar and Google (`events.import`); Outlook (Graph) always
   *  assigns its own. Absent: the provider's own, as before. */
  ical_uid?: string;
  /** Only an explicit invitation create requests guest notifications. Imports keep their semantics. */
  send_invitations?: true;
};

/** D-407 slice 4 — a patch as a provider applies it: the canonical fields, with a private marking that can be taken
 *  away (`false`), where the event read back carries only `true`. */
export type CalendarProviderPatch = Omit<Partial<CanonicalEvent>, 'marked_private'> & { marked_private?: boolean };

/** Payload for `updateEvent` — a partial patch on the canonical
 *  event, applied by the adapter to the provider. */
export interface ProviderEventEditContext {
  payload: ProviderEventPayload;
  editable_fields: Array<keyof import('@recued/contracts').CalendarEventPatch>;
  read_only_reason?: string;
  edit_notice?: string;
  notify_attendees?: boolean;
  /** Guests eligible to vote on the organizer’s Google meeting. */
  poll_guest_emails?: string[];
  /** The provider verified that this occurrence belongs to the connected organizer. */
  can_cancel_occurrence?: true;
  notification_supported?: boolean;
  /** This invitation can be declined without telling its organizer (`RsvpEventInput.send_reply: false`), even where
   *  `notification_supported` is false: Google's copy of an invitation from outside Google. Outlook's rule is the
   *  invitation handler's own. */
  decline_without_reply?: boolean;
  time_proposal_supported?: true;
}

export interface UpdateEventInput {
  expected_etag?: string;
  /** Paired owner edits revalidate their connection and warehouse version at handoff. */
  before_send?: () => void;
  notify_attendees?: boolean;
  /** Which calendar on the account the event lives on. Resolved by
   *  the dispatcher from the warehouse row before the adapter call
   *  — adapters need it to build the provider path. */
  calendar_id: string;
  source_id: string;
  /** D-407 slice 4 — `marked_private: false` takes the marking away; `reminders: []` leaves no alert. */
  patch: CalendarProviderPatch;
  /** Scope for series edits. Default `'this_instance'`. */
  scope?: CalendarMutationScope;
}

export interface DeleteEventInput {
  expected_etag?: string;
  /** D-336 (spec §58) — paired owner deletes revalidate their connection and warehouse version
   *  at handoff, as `UpdateEventInput.before_send` does. */
  before_send?: () => void;
  /** D-336 (spec §48) — ask the provider to tell the event's guests it is cancelled. Only
   *  Google needs asking (`sendUpdates`); Outlook tells them itself. */
  notify_attendees?: boolean;
  calendar_id: string;
  source_id: string;
  scope?: CalendarMutationScope;
}

export type ProviderOccurrenceTarget = import('@recued/contracts').CalendarEventOccurrenceTarget & { source_id: string };
export type CancelOccurrenceInput = ProviderOccurrenceTarget & {
  expected_etag: string;
  before_send: () => void;
  notify_attendees: boolean;
};

export interface RsvpEventInput {
  expected_etag?: string;
  /** Owner UI revalidates its instance/version immediately before handoff. */
  before_send?: () => void;
  calendar_id: string;
  source_id: string;
  response: 'accepted' | 'declined' | 'tentative';
  comment?: string;
  /** `false`: decline without telling the organizer (Graph `sendResponse:
   *  false`; Google deletes its copy of an invitation from outside Google with
   *  `sendUpdates=none`). Only a provider whose invitations advertise
   *  `can_decline_without_reply` is ever asked. */
  send_reply?: false;
  /** Email of the signed-in user, used to locate the self-attendee
   *  entry. gcal + caldav need this; graph's `/me/events/{id}/accept`
   *  endpoint infers self from the token and ignores it. */
  self_email?: string;
}

export interface ProposeEventTimeInput {
  calendar_id: string;
  source_id: string;
  expected_etag: string;
  before_send: () => void;
  proposal: import('@recued/contracts').CalendarEventTimeProposal;
}

export interface CalendarBookingAvailability {
  readonly calendar_id: string;
  readonly name: string;
  readonly synced?: { readonly start: number; readonly end: number; readonly stale_at: number };
}

export interface CalendarProvider {
  readonly kind: CalendarProviderKind;
  readonly slug: string;
  /** The address the account signed in as, once the provider has read it:
   *  Google's primary calendar is named by it, Microsoft's default calendar
   *  carries it as its owner, and a CalDAV username may be one. '' or absent
   *  while unknown, and for a calendar with no account (`local`). */
  readonly accountEmail?: string;
  /** Coverage from the last completed sync, read synchronously at booking time. */
  bookingAvailability?(): readonly CalendarBookingAvailability[];
  /** Live, selected calendars whose permissions allow a new event. `is_default` marks the
   *  account's own main calendar where the provider names one (Google's primary, Outlook's
   *  default); a CalDAV server names none. */
  listWritableCalendars?(): Promise<Array<{ calendar_id: string; name: string;
    can_invite?: true; invitation_unavailable_reason?: string; can_repeat_weekly?: true; is_default?: true }>>;
  /** Live event and per-field write permission, from the event's own calendar. */
  readEventForEdit?(calendar_id: string, source_id: string): Promise<ProviderEventEditContext>;

  /** Bring the provider online. Throws typed
   *  `CalendarAdapterError('auth_expired' | 'io_error')` on failure
   *  so `CalendarCollection` can stamp the right state. */
  connect(): Promise<void>;
  /** Fetch events inside the configured window, firing `onEvent`
   *  per expanded instance. Implementations stream so large
   *  calendars don't land in RAM. */
  initialScan(opts: InitialScanOptions): Promise<void>;
  /** Begin continuous delta polling. Returns a stop function that
   *  cancels timers. */
  startSync(cb: CalendarSyncCallback): Promise<() => Promise<void>>;
  /** Release connections + timers. Called from
   *  `CalendarCollection.close()` on drain. Idempotent. */
  close(): Promise<void>;
  health(): CalendarProviderHealth;
  /** Tell `listener` each poll's outcome; returns its unsubscribe. The
   *  collection advances the instance's `last_synced_at` and auth state
   *  from it.
   *
   *  ⛔ Event delivery alone is no evidence of a sync: an empty or quiet
   *  calendar delivers none, and was shown "First sync pending" forever
   *  (live, 2026-10-15). Optional: a provider with no polling (local) has
   *  nothing to report after its first import. */
  onSyncOutcome?(listener: (outcome: CalendarSyncOutcome) => void): () => void;

  // ── Write-back mutations ──────────────────────────────────────────
  //
  // Each returns a ProviderEventPayload on verified success (an acknowledged
  // RSVP decline may instead report that the provider removed the event). A failure
  // (any 4xx / 5xx / timeout / malformed response) throws a typed
  // `CalendarAdapterError`. The dispatcher writes to the warehouse
  // only on verified success — the warehouse never holds a version
  // the provider hasn't acknowledged.

  /** Create a new event on the named calendar. Not idempotent —
   *  re-invocation creates duplicates. Authors dedupe via
   *  `shared.*` snapshots of `ical_uid`. */
  createEvent(
    calendar_id: string,
    event: CreateEventInput,
    beforeSend?: () => void,
  ): Promise<ProviderEventPayload>;
  /** Optional proof path for adapters that can mark and later verify an exact create. */
  createReviewedEvent?(calendar_id: string, event: CreateEventInput,
    proof: ReviewedCalendarCreateProof, beforeSend: () => void): Promise<ProviderEventPayload>;
  readReviewedCreatedEvent?(calendar_id: string, proof: ReviewedCalendarCreateProof,
    beforeRead: () => void, signal: AbortSignal): Promise<ReviewedCalendarEventMatch | null>;
  /** Patch an event. Idempotent at the provider level — the second
   *  call is a no-op when the state already matches. Throws
   *  `event_not_found` when the source_id is unknown. */
  updateEvent(input: UpdateEventInput): Promise<ProviderEventPayload>;
  /** Remove an event. Idempotent. Throws `event_not_found` on a
   *  stale source_id so the recipe can branch. */
  deleteEvent(input: DeleteEventInput): Promise<void>;
  cancelOccurrence?(input: CancelOccurrenceInput): Promise<void>;
  /** Null means the provider confirmed cancellation of this exact occurrence. */
  readOccurrenceForCancellation?(target: ProviderOccurrenceTarget): Promise<ProviderEventEditContext | null>;
  /** Respond to an invitation on behalf of the signed-in user.
   *  Throws `attendee_not_self` when the user is not an attendee.
   *  CalDAV adapter may throw `permission_denied` when the server
   *  lacks iTIP support. */
  rsvpEvent(input: RsvpEventInput): Promise<ProviderRsvpResult>;
  /** Submit a tentative RSVP with an alternative time for the organizer. */
  proposeEventTime?(input: ProposeEventTimeInput): Promise<void>;
  /** Fresh provider copy plus proof that its RSVP reaches the organizer.
   * Absent for local/imported calendars and unqualified scheduling servers. */
  readInvitation?(calendar_id: string, source_id: string): Promise<{
    payload: ProviderEventPayload;
    notification_supported: boolean;
    /** As `ProviderEventEditContext.decline_without_reply`. */
    decline_without_reply?: boolean;
    time_proposal_supported?: true;
  }>;
}

export type ProviderRsvpResult = ProviderEventPayload | {
  removed: true;
  source_id: string;
  response_status: 'declined';
};

/** One poll's outcome (`CalendarProvider.onSyncOutcome`), as mail's
 *  `MailSyncOutcome`. */
export interface CalendarSyncOutcome {
  /** True for a poll that read every calendar and delivered every change —
   *  INCLUDING one that found nothing. */
  ok: boolean;
  /** Set iff `ok` is false: `auth` when the credential was rejected, else
   *  `transient`. */
  failure?: 'auth' | 'transient';
  at: number;
}

/** A sync failure's kind: `auth` for a rejected credential (the adapters map
 *  401 / 403 and a failed token refresh to `auth_expired`), else `transient`. */
export const calendarSyncFailureOf = (err: unknown): 'auth' | 'transient' =>
  err instanceof CalendarAdapterError && err.code === 'auth_expired' ? 'auth' : 'transient';

/** Minimum shape every `probeCaps` implementation must return. The
 *  registry helper validates + normalises this into
 *  `CalendarCollectionCaps` before it hits the DB. */
export type ProbedCalendarCaps = Pick<
  CalendarCollectionCaps,
  | 'read'
  | 'list_calendars'
  | 'create_event'
  | 'update_event'
  | 'delete_event'
  | 'rsvp'
  | 'search'
  | 'watch'
  | 'auth'
  | 'recurrence'
>;

/** The labels a calendar's provider goes by. Recued's own calendar has no
 *  account: told just "Recued", the model called it "Recued account" (live,
 *  2026-10-19), so its label says where it is instead. */
const CALENDAR_PROVIDER_LABELS: Readonly<Record<CalendarProviderKind, string>> = {
  gcal: 'Google Calendar',
  graph: 'Outlook',
  caldav: 'CalDAV',
  local: 'Recued, on this server',
  ics_feed: 'Calendar feed',
};

const providerOf = (calendar: object): object | undefined =>
  'provider' in calendar && typeof calendar.provider === 'object' && calendar.provider !== null ? calendar.provider : undefined;

/** A calendar's provider kind (`gcal`, `graph`, `caldav`, `local`), read from its live provider; '' when it
 *  does not say. */
export const calendarProviderKindOf = (calendar: object): string => {
  const provider = providerOf(calendar);
  return provider !== undefined && 'kind' in provider && typeof provider.kind === 'string' ? provider.kind : '';
};

/** What the owner knows a calendar by, read from its live provider: the address
 *  its account signed in as and the provider, each '' when it does not say.
 *
 *  ⛔ A calendar's slug is whatever it was connected under, and the owner says
 *  "my Google calendar" or an address (owner, 2026-10-18: the model should see
 *  the address too, because the name does not always match how the owner
 *  refers to one). */
export const calendarAddressOf = (calendar: object): { address: string; provider: string } => {
  const provider = providerOf(calendar);
  const address = provider !== undefined && 'accountEmail' in provider && typeof provider.accountEmail === 'string'
    ? provider.accountEmail.trim() : '';
  const kind = calendarProviderKindOf(calendar);
  return {
    address,
    provider: Object.hasOwn(CALENDAR_PROVIDER_LABELS, kind) ? CALENDAR_PROVIDER_LABELS[kind as CalendarProviderKind] : '',
  };
};

/** 2026-12-24 — the alerts set on an event, as its calendar says them (`calendarEventAlerts`). Google and Recued's own calendar tell
 *  an event with none from one with nothing set on it; Outlook and a CalDAV server say only which it has, so there none is no alert. */
export const eventAlertsIn = (kind: string, event: Pick<CanonicalEvent, 'reminders'>): number[] | undefined =>
  calendarEventAlerts(event) ?? (kind === 'graph' || kind === 'caldav' ? [] : undefined);
