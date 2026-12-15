import { collectionOAuthBinding } from '../../collection-oauth-sources.js';
import { managedOAuthFetcherFor, type ManagedOAuthConsumers } from '../../managed-oauth-consumers.js';
/** D-117 Phase 4 — Microsoft Graph calendar adapter.
 *
 *  Implements `CalendarProvider` against the Graph REST API directly —
 *  no SDK, matching the dep-bloat stance from `mail/graph-provider.ts`.
 *
 *  Endpoints used:
 *    POST https://login.microsoftonline.com/.../token   — via mail/oauth.ts
 *    GET  /me/calendars                                 — list calendars
 *    GET  /me/calendars/{id}/calendarView              — initial scan
 *    GET  /me/calendars/{id}/calendarView/delta         — incremental sync
 *    POST /me/calendars/{id}/events                     — create
 *    PATCH /me/events/{id}                              — update
 *    DELETE /me/events/{id}                             — delete
 *    POST /me/events/{id}/accept|decline|tentativelyAccept — rsvp
 *    GET  /me/events/{id}                               — post-rsvp refresh
 *
 *  Incremental sync uses `calendarView/delta` with `@odata.deltaLink`.
 *  Like gcal, an expired deltaLink surfaces as 410 Gone → the adapter
 *  seeds a new link over the window and replays its walk. That walk
 *  reports no deletion, so a row in the window it does not hold is
 *  removed (`CalendarSnapshot`); a window move's re-seed does the same.
 *  Recurrence expansion is server-side (calendarView returns
 *  pre-expanded instances); seriesMaster / occurrence distinction is
 *  preserved via `seriesMasterId` → `recurring_event_id`.
 *
 *  Every request sets `Prefer: outlook.timezone="UTC"`, so a read's
 *  datetimes arrive in UTC; a write's reply does not (`parseGraphEventTime`).
 *  The canonical `timezone` field is populated from
 *  `originalStartTimeZone` (IANA on modern tenants, Windows-style on
 *  older tenants — preserved verbatim).
 *
 *  Mutation methods return a verified `ProviderEventPayload` on 2xx
 *  success or throw `CalendarAdapterError`. RSVP calls Graph's
 *  accept/decline/tentativelyAccept (202 Accepted, empty body) and
 *  refetches the event to shape the verified response.
 */

import { createHash } from 'node:crypto';

import {
  CalendarAdapterError,
  MICROSOFT_TOKEN_URL,
  zonedWallClockToEpochMs,
  type CanonicalEvent,
} from '@recued/contracts';
import {
  assertProviderPageUrl,
  ProviderPaginationGuard,
  readProviderStringContinuation,
} from '../../provider-pagination-guard.js';

import { inviteUidFromExchangeId } from './exchange-invite-uid.js';
import { calendarSyncFailureOf, listedWindow } from './provider.js';
import type {
  CalendarBookingAvailability,
  CalendarProvider,
  CalendarProviderHealth,
  CalendarSyncCallback,
  CalendarSyncOutcome,
  CreateEventInput,
  InitialScanOptions,
  ProbedCalendarCaps,
  ProviderEventPayload,
  ProviderRsvpResult,
  RsvpEventInput,
  UpdateEventInput,
} from './provider.js';
import type {
  CalendarAdapterContext,
  CalendarAdapterFactory,
} from './adapter-registry.js';
import {
  defaultHttpFetcher,
  getAccessToken,
  keyPrefix,
  OAuthError,
  requireProviderConfig,
  bindOAuthProviderConfig,
  type HttpFetcher,
  type OAuthAccountStore,
  type OAuthProviderConfigSource,
} from '../mail/oauth.js';
import { oauthAuthorizationHeaders } from '../mail/oauth.js';
import {
  startDrainingInterval,
  type ProviderPollScheduler,
  type ProviderPollStop,
} from '../draining-interval.js';
import { CollectionStoppedError, throwIfStopped } from '../stop-signal.js';

// ────────────────────────────────────────────────────────────────
// Config
// ────────────────────────────────────────────────────────────────

export interface GraphCalProviderConfig {
  account_slug: string;
  expansion_future_days: number;
  expansion_past_days: number;
  poll_seconds: number;
  /** Calendars to sync. Empty = every entry in `/me/calendars`. */
  calendar_filter?: string[];
}

export interface CreateGraphCalProviderOptions {
  slug: string;
  config: GraphCalProviderConfig;
  accountStore: OAuthAccountStore;
  providerConfig: OAuthProviderConfigSource;
  fetcher?: HttpFetcher;
  /** D-322: broker-owned OAuth; no local access token or 401 replay. */
  managedFetcher?: HttpFetcher;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: unknown) => void;
  /** Test hook — override the poll scheduler. Production uses
   *  `setInterval`. */
  scheduler?: ProviderPollScheduler;
}

const GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0';

// ────────────────────────────────────────────────────────────────
// Graph event shape (narrow — only fields we canonicalize)
// ────────────────────────────────────────────────────────────────

export interface GraphCalDateTime {
  dateTime: string;
  /** "UTC" on a read, because we send `Prefer: outlook.timezone="UTC"`; a
   *  write's reply names the zone its request sent (`parseGraphEventTime`). */
  timeZone?: string;
}

export interface GraphCalEmailAddress {
  address?: string;
  name?: string;
}

export interface GraphCalAttendee {
  emailAddress?: GraphCalEmailAddress;
  type?: 'required' | 'optional' | 'resource';
  status?: {
    response?:
      | 'none'
      | 'organizer'
      | 'tentativelyAccepted'
      | 'accepted'
      | 'declined'
      | 'notResponded';
    time?: string;
  };
}

export interface GraphCalRecurrence {
  pattern?: { type?: string; interval?: number; month?: number; dayOfMonth?: number; daysOfWeek?: string[]; index?: string };
  range?: { startDate?: string; endDate?: string; type?: string; numberOfOccurrences?: number };
}

const GRAPH_FREQ: Readonly<Record<string, string>> = { daily: 'DAILY', weekly: 'WEEKLY', absoluteMonthly: 'MONTHLY',
  relativeMonthly: 'MONTHLY', absoluteYearly: 'YEARLY', relativeYearly: 'YEARLY' };
const GRAPH_DAY: Readonly<Record<string, string>> = { sunday: 'SU', monday: 'MO', tuesday: 'TU', wednesday: 'WE',
  thursday: 'TH', friday: 'FR', saturday: 'SA' };
const GRAPH_WEEK_INDEX: Readonly<Record<string, string>> = { first: '1', second: '2', third: '3', fourth: '4', last: '-1' };

/** Graph's `patternedRecurrence` as the RRULE `recurrence_rule` promises.
 *  Inspection only: dates still come from Graph's expanded instances. */
export const graphRecurrenceRule = (recurrence: GraphCalRecurrence | null | undefined): string | undefined => {
  const pattern = recurrence?.pattern;
  const freq = pattern?.type ? GRAPH_FREQ[pattern.type] : undefined;
  if (!pattern || !freq) return undefined;
  const relative = pattern.type === 'relativeMonthly' || pattern.type === 'relativeYearly';
  const days = (pattern.daysOfWeek ?? []).flatMap(day => GRAPH_DAY[day] ? [GRAPH_DAY[day]] : []);
  const parts = [`FREQ=${freq}`];
  if (pattern.interval && pattern.interval > 1) parts.push(`INTERVAL=${pattern.interval}`);
  if (freq === 'YEARLY' && pattern.month) parts.push(`BYMONTH=${pattern.month}`);
  if (!relative && freq !== 'DAILY' && freq !== 'WEEKLY' && pattern.dayOfMonth) parts.push(`BYMONTHDAY=${pattern.dayOfMonth}`);
  if (days.length && (pattern.type === 'weekly' || relative)) {
    const index = relative ? GRAPH_WEEK_INDEX[pattern.index ?? 'first'] ?? '1' : '';
    parts.push(`BYDAY=${days.map(day => `${index}${day}`).join(',')}`);
  }
  const range = recurrence?.range;
  if (range?.type === 'numbered' && range.numberOfOccurrences) parts.push(`COUNT=${range.numberOfOccurrences}`);
  if (range?.type === 'endDate' && range.endDate) parts.push(`UNTIL=${range.endDate.replace(/-/gu, '')}`);
  return `RRULE:${parts.join(';')}`;
};

export interface GraphCalEvent {
  isOnlineMeeting?: boolean;
  locations?: Array<{ displayName?: string }>;
  '@odata.etag'?: string;
  allowNewTimeProposals?: boolean;
  isOrganizer?: boolean;
  responseStatus?: GraphCalAttendee['status'];
  id: string;
  /** Graph spells this `iCalUId` (capital U, lower d). ⚠ Exchange's meeting
   *  id in hex, not an iCalendar UID: one from an outside invite wraps the
   *  invite's UID (`inviteUidFromExchangeId`). */
  iCalUId?: string;
  /** Present on `@removed` delta entries only — absent on live events. */
  '@removed'?: { reason: string };
  subject?: string;
  body?: { contentType?: 'html' | 'text'; content?: string };
  bodyPreview?: string;
  location?: { displayName?: string };
  start?: GraphCalDateTime;
  end?: GraphCalDateTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  /** D-407 Q8 — `private` and `confidential` hide the event's details from those the calendar is
   *  shared with; `personal` only labels it. */
  sensitivity?: 'normal' | 'personal' | 'private' | 'confidential';
  organizer?: { emailAddress?: GraphCalEmailAddress };
  attendees?: GraphCalAttendee[];
  recurrence?: GraphCalRecurrence | null;
  seriesMasterId?: string | null;
  type?: 'singleInstance' | 'occurrence' | 'exception' | 'seriesMaster';
  showAs?:
    | 'free'
    | 'tentative'
    | 'busy'
    | 'oof'
    | 'workingElsewhere'
    | 'unknown';
  onlineMeeting?: { joinUrl?: string };
  originalStartTimeZone?: string;
  reminderMinutesBeforeStart?: number;
  isReminderOn?: boolean;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
}

export interface GraphCalListEntry {
  id: string;
  name?: string;
  isDefaultCalendar?: boolean;
  canEdit?: boolean;
  isTallyingResponses?: boolean;
  /** Who the calendar belongs to: on the default calendar, the signed-in
   *  account. Returned with the calendar's default properties. */
  owner?: { name?: string; address?: string };
}

interface GraphListResponse<T> {
  value?: T[];
  '@odata.nextLink'?: unknown;
  '@odata.deltaLink'?: unknown;
}

// ────────────────────────────────────────────────────────────────
// Canonicalization
// ────────────────────────────────────────────────────────────────

const GRAPH_OFFSET_RE = /[Zz]|[+-]\d{2}:?\d{2}$/;

const parseGraphDate = (value?: string): number => {
  if (!value) return 0;
  // Graph returns dateTime without a trailing 'Z' when `Prefer:
  // outlook.timezone="UTC"` is set; append it so Date.parse treats it
  // as UTC rather than local.
  const normalised = GRAPH_OFFSET_RE.test(value) ? value : `${value}Z`;
  const parsed = Date.parse(normalised);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** An event's start or end as an instant. Graph's `dateTime` carries no
 *  offset: it is a wall clock IN its `timeZone`.
 *
 *  ⛔⛔ A WRITE'S REPLY IS NOT IN UTC. Every request asks for UTC, and a read
 *  is answered in it, but a create, and an update that sends times, is
 *  answered in the zone the request named, labelled with it. Measured live
 *  2026-11-03 (D-336 spec §57): a create asking for UTC got back
 *  `{"dateTime":"2026-11-07T10:00:00.0000000","timeZone":"America/Los_Angeles"}`.
 *  Read as UTC, an event made or moved at 10:00 in Los Angeles was held at
 *  02:00, and the approvals that named it said 02:00. So a clock labelled
 *  with a zone is read in that zone. The label is the zone Recued sent, which
 *  `Intl` reads (`toGraphDateTime` sends one it cannot read as UTC); a label
 *  it cannot read is read as UTC, as before.
 *
 *  An all-day event keeps its date at midnight UTC (the canonical
 *  convention), whatever zone labels it. */
const parseGraphEventTime = (value: GraphCalDateTime | undefined, isAllDay: boolean): number => {
  const raw = value?.dateTime;
  if (!raw) return 0;
  const zone = value.timeZone?.trim() ?? '';
  if (!isAllDay && zone !== '' && zone.toUpperCase() !== 'UTC' && !GRAPH_OFFSET_RE.test(raw)) {
    // Graph writes seven fractional digits; the wall clock it means is to the second.
    const at = zonedWallClockToEpochMs(raw.replace(/\.\d+$/, ''), zone);
    if (at !== null) return at;
  }
  return parseGraphDate(raw);
};

const mapAttendeeResponse = (
  v: GraphCalAttendee['status'],
): 'accepted' | 'declined' | 'tentative' | 'needs_action' => {
  const r = v?.response;
  if (r === 'accepted' || r === 'organizer') return 'accepted';
  if (r === 'declined') return 'declined';
  if (r === 'tentativelyAccepted') return 'tentative';
  return 'needs_action';
};

const mapStatus = (event: GraphCalEvent): CanonicalEvent['status'] => {
  if (event.isCancelled) return 'cancelled';
  if (event.showAs === 'tentative') return 'tentative';
  return 'confirmed';
};

const mapReminders = (
  event: GraphCalEvent,
): CanonicalEvent['reminders'] | undefined => {
  if (
    event.isReminderOn === false ||
    typeof event.reminderMinutesBeforeStart !== 'number'
  ) {
    return undefined;
  }
  return [{ method: 'popup', minutes: event.reminderMinutesBeforeStart }];
};

const stripHtml = (html: string): string =>
  html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const extractDescription = (event: GraphCalEvent): string | undefined => {
  const body = event.body;
  if (body?.content) {
    if (body.contentType === 'html') {
      const stripped = stripHtml(body.content);
      return stripped.length > 0 ? stripped : undefined;
    }
    return body.content;
  }
  return event.bodyPreview && event.bodyPreview.length > 0
    ? event.bodyPreview
    : undefined;
};

/** Convert a Graph event + its hosting calendar id into the canonical
 *  shape. Pure — adapters test this directly. */
export const canonicalizeGraphEvent = (
  event: GraphCalEvent,
  calendarId: string,
  calendarName?: string,
): CanonicalEvent => {
  const isAllDay = event.isAllDay ?? false;
  const startAt = parseGraphEventTime(event.start, isAllDay);
  const endAt = parseGraphEventTime(event.end, isAllDay);
  const timezone =
    event.originalStartTimeZone && event.originalStartTimeZone.length > 0
      ? event.originalStartTimeZone
      : (event.start?.timeZone ?? 'UTC');

  const organizer = event.organizer?.emailAddress?.address
    ? {
        email: event.organizer.emailAddress.address,
        ...(event.organizer.emailAddress.name
          ? { display_name: event.organizer.emailAddress.name }
          : {}),
      }
    : undefined;

  const attendees = event.attendees
    ?.filter(
      (a): a is GraphCalAttendee & { emailAddress: { address: string } } =>
        typeof a.emailAddress?.address === 'string' &&
        a.emailAddress.address.length > 0,
    )
    .map((a) => ({
      email: a.emailAddress.address,
      ...(a.emailAddress.name ? { display_name: a.emailAddress.name } : {}),
      response_status: mapAttendeeResponse(a.status),
      ...(a.type === 'resource' ? {} : {}),
    }));

  const description = extractDescription(event);
  const location = event.location?.displayName;
  const conferenceUrl = event.onlineMeeting?.joinUrl;
  const reminders = mapReminders(event);

  const recurrenceRule = graphRecurrenceRule(event.recurrence);
  // Outlook's free/busy view also treats "Working elsewhere" as available.
  const availability = event.showAs === 'free' || event.showAs === 'workingElsewhere' ? 'free'
    : event.showAs && event.showAs !== 'unknown' ? 'busy' : undefined;

  const canonical: CanonicalEvent = {
    source_id: event.id,
    // ⛔ The invite's UID where Exchange's id wraps one: the booking and the
    // recipes that tell events apart join by it (live 2026-11-22).
    ical_uid: inviteUidFromExchangeId(event.iCalUId) ?? event.iCalUId ?? event.id,
    calendar_id: calendarId,
    ...(calendarName ? { calendar_name: calendarName } : {}),
    summary: event.subject ?? '',
    ...(description ? { description } : {}),
    ...(location ? { location } : {}),
    start_at: startAt,
    end_at: endAt,
    timezone,
    is_all_day: isAllDay,
    ...(organizer ? { organizer } : {}),
    ...(attendees && attendees.length > 0 ? { attendees } : {}),
    status: mapStatus(event),
    ...(availability ? { availability } : {}),
    ...(event.sensitivity === 'private' || event.sensitivity === 'confidential' ? { marked_private: true as const } : {}),
    ...(recurrenceRule ? { recurrence_rule: recurrenceRule } : {}),
    ...(event.seriesMasterId
      ? { recurring_event_id: event.seriesMasterId }
      : {}),
    ...(conferenceUrl ? { conference_url: conferenceUrl } : {}),
    ...(reminders ? { reminders } : {}),
    created_at: parseGraphDate(event.createdDateTime),
    updated_at: parseGraphDate(event.lastModifiedDateTime),
  };
  return canonical;
};

const buildPayload = (
  event: GraphCalEvent,
  calendarId: string,
  calendarName?: string,
  seriesRule?: string,
): ProviderEventPayload => {
  const own = canonicalizeGraphEvent(event, calendarId, calendarName);
  const canonical = seriesRule && !own.recurrence_rule ? { ...own, recurrence_rule: seriesRule } : own;
  const descriptionBytes = canonical.description
    ? Buffer.byteLength(canonical.description, 'utf8')
    : 0;
  return { event: canonical, description_bytes: descriptionBytes };
};

// ────────────────────────────────────────────────────────────────
// Error mapping
// ────────────────────────────────────────────────────────────────

const toAdapterError = (
  status: number,
  body: string,
  operation: string,
): CalendarAdapterError => {
  if (status === 412) return new CalendarAdapterError('version_conflict', 'This Outlook event changed. Refresh its details before saving.', body);
  if (status === 401 || status === 403) {
    return new CalendarAdapterError(
      'auth_expired',
      `graph ${operation}: ${status} — credentials rejected`,
      body,
    );
  }
  if (status === 404) {
    return new CalendarAdapterError(
      'event_not_found',
      `graph ${operation}: 404 — event or calendar not found`,
      body,
    );
  }
  if (status === 410) {
    return new CalendarAdapterError(
      'io_error',
      `graph ${operation}: 410 Gone (deltaLink expired)`,
      body,
    );
  }
  if (status === 429) {
    return new CalendarAdapterError(
      'quota_exceeded',
      `graph ${operation}: 429 — rate limit / quota exceeded`,
      body,
    );
  }
  return new CalendarAdapterError(
    'io_error',
    `graph ${operation}: ${status}`,
    body,
  );
};

// ────────────────────────────────────────────────────────────────
// Provider
// ────────────────────────────────────────────────────────────────

const calendarIdKeySuffix = (calendarId: string): string =>
  createHash('sha1').update(calendarId).digest('hex').slice(0, 16);

export const createGraphCalProvider = (
  opts: CreateGraphCalProviderOptions,
): CalendarProvider => {
  const fetcher: HttpFetcher =
    opts.managedFetcher ?? opts.fetcher ?? defaultHttpFetcher;
  const nowOf = (): number => opts.now?.() ?? Date.now();

  let lastSuccessfulSyncAt = 0;
  let errorCount24h = 0;
  let pendingQueueSize = 0;
  let accessToken = '';
  let pollStop: ProviderPollStop | null = null;
  type Window = { start: number; end: number };
  const bookingBaselines = new Map<string, Window>();
  let bookingScanAttempted = false;
  let bookingAvailability: CalendarBookingAvailability[] = [];
  const forgetBookingCoverage = () => {
    bookingAvailability = bookingAvailability.map(({ calendar_id, name }) => ({ calendar_id, name }));
  };
  /** Aborted by `close()`, armed again by `connect()`: the first scan and the
   *  poll `startSync` runs at once go by it, and each scheduled poll by its
   *  loop's own signal. A scan or poll captures the signal when it begins, so
   *  one begun before a close stays stopped across the next connect. */
  let lifecycle = new AbortController();
  /** `onSyncOutcome` listeners: told of each poll's outcome. */
  const outcomeListeners = new Set<(outcome: CalendarSyncOutcome) => void>();
  const reportOutcome = (outcome: CalendarSyncOutcome): void => {
    for (const listener of outcomeListeners) {
      try { listener(outcome); } catch { /* a listener never breaks a sync */ }
    }
  };
  const markSynced = (): void => {
    lastSuccessfulSyncAt = nowOf();
    reportOutcome({ ok: true, at: lastSuccessfulSyncAt });
  };

  const deltaLinkKey = (calendarId: string): string =>
    `${keyPrefix('graph', opts.config.account_slug)}.cal_delta_link.${calendarIdKeySuffix(calendarId)}`;
  /** When a calendar's delta link was seeded, and over which window. Under the
   *  link's own key, so removing a mailbox's cursors removes it too. */
  const deltaWindowKey = (calendarId: string): string => `${deltaLinkKey(calendarId)}.window`;

  /** ⛔ Graph's calendarView delta reports changes only inside the window its
   *  link was seeded with, and the link outlived it: seeded at the first scan
   *  and replaced only on a 410, so an event past that window's end was never
   *  seen by a poll again. Ninety days after enrolment no new meeting arrived
   *  but through a restart's scan, and none deleted was removed. Due again once
   *  half the forward horizon (at least a day) has passed, or when the window
   *  is not on record: a link seeded before this rule. */
  const readDeltaWindow = async (calendarId: string): Promise<{ start?: string; end?: string; seeded_at?: unknown } | null> => {
    const raw = await opts.accountStore.get(deltaWindowKey(calendarId));
    if (!raw) return null;
    try { return JSON.parse(raw) as { start?: string; end?: string; seeded_at?: unknown } | null; }
    catch { return null; }
  };
  const deltaWindowDue = async (calendarId: string, now: number): Promise<boolean> => {
    const seededAt = (await readDeltaWindow(calendarId))?.seeded_at;
    if (typeof seededAt !== 'number' || !Number.isFinite(seededAt)) return true;
    const reseedAfterMs = Math.max(86_400_000, (opts.config.expansion_future_days * 86_400_000) / 2);
    return now - seededAt >= reseedAfterMs;
  };

  const ensureToken = async (force: boolean): Promise<string | undefined> => {
    if (opts.managedFetcher) return undefined;
    if (accessToken && !force) return accessToken;
    accessToken = await getAccessToken({
      provider: 'graph',
      slug: opts.config.account_slug,
      providerConfig: requireProviderConfig(opts.providerConfig),
      accountStore: opts.accountStore,
      fetcher,
      now: opts.now,
      force,
    });
    return accessToken;
  };

  const markError = (msg: string, err: unknown): void => {
    errorCount24h++;
    opts.log?.('warn', msg, {
      err: err instanceof Error ? err.message : String(err),
    });
  };

  /** Shared headers: bearer + UTC-normalised datetimes. */
  const graphHeaders = (token: string | undefined): Record<string, string> => ({
    ...oauthAuthorizationHeaders(token),
    Prefer: 'outlook.timezone="UTC"',
  });

  /** `signal`: a sync's stop, which aborts the request; none starts once it
   *  fired. */
  const graphGet = async <T>(url: string, operation: string, signal?: AbortSignal): Promise<T> => {
    const safeUrl = assertProviderPageUrl(url, GRAPH_API_BASE, 'graph calendar');
    throwIfStopped(signal);
    let token = await ensureToken(false);
    let res = await fetcher(safeUrl, { method: 'GET', headers: graphHeaders(token), ...(signal ? { signal } : {}) });
    if (res.status === 401 && !opts.managedFetcher) {
      throwIfStopped(signal);
      token = await ensureToken(true);
      res = await fetcher(safeUrl, {
        method: 'GET',
        headers: graphHeaders(token),
        ...(signal ? { signal } : {}),
      });
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw toAdapterError(res.status, body, operation);
    }
    return (await res.json()) as T;
  };

  const graphMutate = async <T>(
    url: string,
    method: 'POST' | 'PATCH' | 'DELETE',
    body: unknown,
    operation: string,
    returnsBody = true,
    beforeSend?: () => void,
    expected_etag?: string,
  ): Promise<T | null> => {
    let token = await ensureToken(false);
    const headers: Record<string, string> = graphHeaders(token);
    if (expected_etag) headers['If-Match'] = expected_etag;
    let payload: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    beforeSend?.();
    let res = await fetcher(url, { method, headers, body: payload });
    if (res.status === 401 && !opts.managedFetcher) {
      token = await ensureToken(true);
      const retryHeaders: Record<string, string> = graphHeaders(token);
      if (expected_etag) retryHeaders['If-Match'] = expected_etag;
      if (payload) retryHeaders['Content-Type'] = 'application/json';
      beforeSend?.();
      res = await fetcher(url, {
        method,
        headers: retryHeaders,
        body: payload,
      });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw toAdapterError(res.status, text, operation);
    }
    if (!returnsBody) return null;
    if (method === 'DELETE') return null;
    return (await res.json()) as T;
  };

  // The account's address: the default calendar's owner, read with the list at
  // every sync (`CalendarProvider.accountEmail`). A calendar shared with the
  // account has another owner, so only the default one counts.
  let accountEmail = '';
  const listCalendars = async (signal?: AbortSignal): Promise<GraphCalListEntry[]> => {
    const out: GraphCalListEntry[] = [];
    let url: string | undefined = `${GRAPH_API_BASE}/me/calendars?$top=250`;
    const pagination = new ProviderPaginationGuard('graph calendar list', {
      trustedBaseUrl: GRAPH_API_BASE,
    });
    while (url) {
      const page: GraphListResponse<GraphCalListEntry> = await graphGet(
        pagination.claim(url),
        'calendars.list',
        signal,
      );
      for (const entry of page.value ?? []) out.push(entry);
      url = readProviderStringContinuation(
        page['@odata.nextLink'],
        'graph calendar list',
      );
    }
    const owner = out.find((entry) => entry.isDefaultCalendar === true)?.owner?.address;
    accountEmail = typeof owner === 'string' && owner.includes('@') ? owner : '';
    return out;
  };

  const selectedCalendars = async (signal?: AbortSignal): Promise<GraphCalListEntry[]> => {
    const all = await listCalendars(signal);
    const filter = opts.config.calendar_filter ?? [];
    if (filter.length === 0) return all;
    const allow = new Set(filter);
    return all.filter((c) => allow.has(c.id));
  };

  // calendarView occurrences carry `recurrence: null`; only the series master
  // has the pattern. One read per series per sync pass puts it on the
  // occurrences, so a yearly event can become an occasion (D-325 P16). A failed
  // read leaves the occurrence as listed.
  let seriesRules = new Map<string, Promise<string | undefined>>();
  const seriesRule = (calendarId: string, event: GraphCalEvent, signal?: AbortSignal): Promise<string | undefined> => {
    const master = event.seriesMasterId;
    if (!master || event.recurrence?.pattern?.type) return Promise.resolve(undefined);
    const key = JSON.stringify([calendarId, master]);
    let rule = seriesRules.get(key);
    if (!rule) {
      const url = new URL(`${GRAPH_API_BASE}/me/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(master)}`);
      url.searchParams.set('$select', 'recurrence');
      rule = graphGet<Pick<GraphCalEvent, 'recurrence'>>(url.toString(), 'events.get', signal)
        .then(found => graphRecurrenceRule(found.recurrence), () => undefined);
      seriesRules.set(key, rule);
    }
    return rule;
  };
  const payloadOf = async (
    event: GraphCalEvent, calendarId: string, calendarName?: string, signal?: AbortSignal,
  ): Promise<ProviderEventPayload> => {
    const payload = buildPayload(event, calendarId, calendarName, await seriesRule(calendarId, event, signal));
    const selfEmail = accountEmail.toLowerCase();
    if (selfEmail) payload.event.attendees = payload.event.attendees?.map(attendee =>
      attendee.email.toLowerCase() === selfEmail ? { ...attendee, is_self: true,
        ...(event.responseStatus ? { response_status: mapAttendeeResponse(event.responseStatus) } : {}) } : attendee);
    if (event['@odata.etag']) payload.etag = event['@odata.etag'];
    return payload;
  };

  // ── initial scan ────────────────────────────────────────────
  /** `signal` stops the scan between pages and events by THROWING: a normal
   *  return tells the collection the backfill is complete. */
  const runInitialScan = async (
    scanOpts: InitialScanOptions,
    calendars: GraphCalListEntry[],
    signal: AbortSignal,
  ): Promise<Window | null> => {
    seriesRules = new Map();
    const now = nowOf();
    const startDateTime = new Date(now - scanOpts.backfill_days * 86_400_000)
      .toISOString();
    const endDateTime = new Date(
      now + scanOpts.expansion_future_days * 86_400_000,
    ).toISOString();

    let aborted = false;
    const failures: unknown[] = [];
    for (const cal of calendars) {
      if (aborted) break;
      const base = new URL(
        `${GRAPH_API_BASE}/me/calendars/${encodeURIComponent(cal.id)}/calendarView`,
      );
      base.searchParams.set('startDateTime', startDateTime);
      base.searchParams.set('endDateTime', endDateTime);
      base.searchParams.set('$top', '250');
      let url: string | undefined = base.toString();
      const pagination = new ProviderPaginationGuard('graph calendar initial scan', {
        trustedBaseUrl: GRAPH_API_BASE,
      });
      while (url && !aborted) {
        const page: GraphListResponse<GraphCalEvent> = await graphGet(
          pagination.claim(url),
          'calendarView',
          signal,
        );
        for (const event of page.value ?? []) {
          if (event['@removed'] || event.isCancelled) continue;
          // Outside the per-event catch, which would count a stop as one
          // failed event and read on.
          throwIfStopped(signal);
          try {
            const payload = await payloadOf(event, cal.id, cal.name, signal);
            const cont = await scanOpts.onEvent(payload);
            lastSuccessfulSyncAt = nowOf();
            if (!cont) {
              aborted = true;
              break;
            }
          } catch (err) {
            if (signal.aborted) throw new CollectionStoppedError();
            markError(`graph canonicalize failed id=${event.id}`, err);
            failures.push(err);
          }
        }
        url = readProviderStringContinuation(
          page['@odata.nextLink'],
          'graph calendar initial scan',
        );
      }
    }
    if (!aborted && failures.length > 0) {
      throw new AggregateError(failures, 'Graph calendar initial scan was incomplete');
    }
    return aborted ? null : { start: Date.parse(startDateTime), end: Date.parse(endDateTime) };
  };

  // ── incremental sync tick ───────────────────────────────────
  const emitDeltaEvent = async (
    calendar: GraphCalListEntry,
    event: GraphCalEvent,
    cb: CalendarSyncCallback,
    signal: AbortSignal,
  ): Promise<boolean> => {
    pendingQueueSize++;
    try {
      if (event['@removed'] || event.isCancelled) {
        await cb({ kind: 'deleted', source_id: event.id });
      } else {
        const payload = await payloadOf(event, calendar.id, calendar.name, signal);
        await cb({
          kind: 'updated',
          source_id: event.id,
          payload,
        });
      }
      lastSuccessfulSyncAt = nowOf();
      return true;
    } catch (err) {
      // Not acknowledged, so the delta link stays; a stop is no failure.
      if (!signal.aborted) markError(`graph dispatch failed id=${event.id}`, err);
      return false;
    } finally {
      pendingQueueSize = Math.max(0, pendingQueueSize - 1);
    }
  };

  /** Walks the window's whole change feed: `signal` stops it between pages and
   *  events by throwing, so a stopped walk reconciles nothing (its listing is
   *  partial) and stores no link — the next start walks again. */
  const seedDeltaLink = async (
    calendar: GraphCalListEntry,
    startDateTime: string,
    endDateTime: string,
    signal: AbortSignal,
    recoveryCallback?: CalendarSyncCallback,
  ): Promise<string | null> => {
    const base = new URL(
      `${GRAPH_API_BASE}/me/calendars/${encodeURIComponent(calendar.id)}/calendarView/delta`,
    );
    base.searchParams.set('startDateTime', startDateTime);
    base.searchParams.set('endDateTime', endDateTime);
    let url: string | undefined = base.toString();
    const pagination = new ProviderPaginationGuard('graph calendar delta seed', {
      trustedBaseUrl: GRAPH_API_BASE,
    });
    let terminalDeltaLink: string | undefined;
    let deliveryFailed = false;
    // The ids the walk holds, when it is replayed.
    const listed: string[] = [];
    while (url) {
      const page: GraphListResponse<GraphCalEvent> = await graphGet(
        pagination.claim(url),
        'calendarView.delta (seed)',
        signal,
      );
      if (recoveryCallback) {
        for (const event of page.value ?? []) {
          throwIfStopped(signal);
          if (!event['@removed'] && !event.isCancelled) listed.push(event.id);
          if (!(await emitDeltaEvent(calendar, event, recoveryCallback, signal))) {
            deliveryFailed = true;
          }
        }
      }
      const rawDeltaLink = readProviderStringContinuation(
        page['@odata.deltaLink'],
        'graph calendar delta watermark',
      );
      if (rawDeltaLink !== undefined) {
        const deltaLink = assertProviderPageUrl(
          rawDeltaLink,
          GRAPH_API_BASE,
          'graph calendar delta watermark',
        );
        terminalDeltaLink = deltaLink;
      }
      url = readProviderStringContinuation(
        page['@odata.nextLink'],
        'graph calendar delta seed',
      );
    }
    if (deliveryFailed) {
      throw new Error(
        `Graph calendar delta recovery was not acknowledged for '${calendar.id}'`,
      );
    }
    if (terminalDeltaLink === undefined) return null;
    throwIfStopped(signal);
    // A new link's first walk is the window's current state and reports no
    // deletion, and on a 410 it replaces a link that would have: an event the
    // walk did not hold is gone, so its row is removed (`CalendarSnapshot`).
    // A rejection throws before the link is stored, so the walk runs again.
    if (recoveryCallback) {
      await recoveryCallback({
        kind: 'calendar',
        source_id: calendar.id,
        calendar: {
          calendar_id: calendar.id,
          window: listedWindow(Date.parse(startDateTime), Date.parse(endDateTime)),
          keep: listed,
        },
      });
    }
    throwIfStopped(signal);
    await opts.accountStore.set(deltaLinkKey(calendar.id), terminalDeltaLink);
    await opts.accountStore.set(deltaWindowKey(calendar.id), JSON.stringify({
      seeded_at: nowOf(),
      start: startDateTime,
      end: endDateTime,
    }));
    throwIfStopped(signal);
    if (recoveryCallback) bookingBaselines.set(calendar.id, { start: Date.parse(startDateTime), end: Date.parse(endDateTime) });
    return terminalDeltaLink;
  };

  /** `signal` stops the poll between pages and events by throwing; a stopped
   *  poll stores no delta link, and the next one replays the range. */
  const runSyncTick = async (cb: CalendarSyncCallback, signal: AbortSignal): Promise<void> => {
    // Clean until a failure is swallowed: only a tick that read every calendar
    // and delivered every change says the calendar is synced.
    let clean = true;
    seriesRules = new Map();
    const calendars = await selectedCalendars(signal);
    throwIfStopped(signal);
    bookingAvailability = calendars.map(cal => ({ calendar_id: cal.id, name: cal.name || cal.id }));
    const verified = new Set<string>();
    const now = nowOf();
    const startDateTime = new Date(
      now - opts.config.expansion_past_days * 86_400_000,
    ).toISOString();
    const endDateTime = new Date(
      now + opts.config.expansion_future_days * 86_400_000,
    ).toISOString();

    for (const cal of calendars) {
      let link = await opts.accountStore.get(deltaLinkKey(cal.id));
      // Up to two passes: the first with the cached link, the second
      // after a 410 Gone forces a fresh seed + scan.
      for (let attempt = 0; attempt < 2; attempt++) {
        let retry = false;
        let deliveryFailed = false;
        let terminalDeltaLink: string | undefined;
        let url: string | undefined;
        if (link) {
          url = link;
        } else {
          // A calendar added since the backfill also needs its initial rows.
          const seeded = await seedDeltaLink(cal, startDateTime, endDateTime, signal, bookingScanAttempted ? cb : undefined);
          if (!seeded) { clean = false; break; }
          if (bookingScanAttempted) verified.add(cal.id);
          break;
        }

        const pagination = new ProviderPaginationGuard('graph calendar delta', {
          trustedBaseUrl: GRAPH_API_BASE,
        });
        while (url) {
          let page: GraphListResponse<GraphCalEvent>;
          try {
            page = await graphGet<GraphListResponse<GraphCalEvent>>(
              pagination.claim(url),
              'calendarView.delta',
              signal,
            );
          } catch (err) {
            if (
              err instanceof CalendarAdapterError &&
              err.code === 'io_error' &&
              typeof err.message === 'string' &&
              err.message.includes('410') &&
              attempt === 0
            ) {
              // A new delta query is a full current-state walk. Replay it
              // before replacing the rejected cursor; otherwise recovery makes
              // the adapter look healthy while silently discarding the gap.
              // Keep the old link when the replay is not acknowledged so the
              // next tick retries this same recovery path.
              markError(`graph delta cursor expired calendar=${cal.id}`, err);
              try {
                const seeded = await seedDeltaLink(
                  cal,
                  startDateTime,
                  endDateTime,
                  signal,
                  cb,
                );
                if (seeded === null) {
                  throw new Error('replacement delta sync returned no watermark');
                }
                link = seeded;
                verified.add(cal.id);
              } catch (recoveryErr) {
                // A stop leaves the rejected link for the next poll to recover.
                if (signal.aborted) throw recoveryErr;
                markError(`graph delta recovery failed calendar=${cal.id}`, recoveryErr);
                clean = false;
                // Not acknowledged: no window re-seed walks it again this tick.
                deliveryFailed = true;
              }
              retry = false;
              break;
            }
            throw err;
          }
          for (const event of page.value ?? []) {
            throwIfStopped(signal);
            if (!(await emitDeltaEvent(cal, event, cb, signal))) { deliveryFailed = true; clean = false; }
          }
          const rawDeltaLink = readProviderStringContinuation(
            page['@odata.deltaLink'],
            'graph calendar delta watermark',
          );
          if (rawDeltaLink !== undefined) {
            const deltaLink = assertProviderPageUrl(
              rawDeltaLink,
              GRAPH_API_BASE,
              'graph calendar delta watermark',
            );
            terminalDeltaLink = deltaLink;
          }
          url = readProviderStringContinuation(
            page['@odata.nextLink'],
            'graph calendar delta',
          );
        }

        if (retry) continue;
        // The stored deltaLink is the replay boundary. Advance it only after
        // every event in the drained range has been acknowledged by the
        // collection; otherwise the next tick replays the range.
        if (!deliveryFailed && terminalDeltaLink !== undefined) {
          throwIfStopped(signal);
          await opts.accountStore.set(deltaLinkKey(cal.id), terminalDeltaLink);
          link = terminalDeltaLink;
          verified.add(cal.id);
        }
        // Moving the window: the old link has just reported every change up to
        // now, so a new one seeded over today's window takes over with no gap.
        // Its first walk is the window's current state, replayed as the 410
        // recovery does, which brings in the events past the old window's end.
        // A failed seed keeps the old link, and the next tick tries again.
        if (!deliveryFailed && ((bookingScanAttempted && !bookingBaselines.has(cal.id)) || await deltaWindowDue(cal.id, now))) {
          try {
            const seeded = await seedDeltaLink(cal, startDateTime, endDateTime, signal, cb);
            if (seeded === null) throw new Error('re-seeded delta sync returned no watermark');
            link = seeded;
            verified.add(cal.id);
          } catch (err) {
            if (signal.aborted) throw err;
            markError(`graph delta window re-seed failed calendar=${cal.id}`, err);
            clean = false;
          }
        }
        break;
      }
    }
    if (!clean) {
      reportOutcome({ ok: false, failure: 'transient', at: nowOf() });
      return;
    }
    const stale_at = nowOf() + 2 * Math.max(1, opts.config.poll_seconds) * 1000;
    const coverage = await Promise.all(bookingAvailability.map(async choice => {
      const baseline = bookingBaselines.get(choice.calendar_id);
      if (!baseline || !verified.has(choice.calendar_id)) return choice;
      const delta = await readDeltaWindow(choice.calendar_id);
      const from = typeof delta?.start === 'string' ? Date.parse(delta.start) : NaN;
      const until = typeof delta?.end === 'string' ? Date.parse(delta.end) : NaN;
      if (!Number.isFinite(from) || !Number.isFinite(until)) return choice;
      const window = listedWindow(Math.max(baseline.start, from), Math.min(baseline.end, until));
      return window.end > window.start ? { ...choice, synced: { ...window, stale_at } } : choice;
    }));
    throwIfStopped(signal);
    bookingAvailability = coverage;
    markSynced();
  };

  /** A poll tick that reports a thrown failure too: `auth` for a rejected
   *  credential, else `transient`. Rethrows, so it is logged as before. */
  const runReportedTick = async (cb: CalendarSyncCallback, signal: AbortSignal): Promise<void> => {
    throwIfStopped(signal);
    forgetBookingCoverage();
    try {
      await runSyncTick(cb, signal);
    } catch (err) {
      // A stopped poll did not fail: there is no outcome to report.
      if (!signal.aborted) reportOutcome({ ok: false, failure: calendarSyncFailureOf(err), at: nowOf() });
      throw err;
    }
  };

  const defaultScheduler: ProviderPollScheduler = (cb, intervalMs) =>
    startDrainingInterval({
      tick: cb,
      intervalMs,
      onError: (err) => markError('graph poll tick failed', err),
    });

  // ── write-back ──────────────────────────────────────────────
  const requireCalendarId = (calendarId: string, operation: string): void => {
    if (!calendarId || calendarId.length === 0) {
      throw new CalendarAdapterError(
        'calendar_not_found',
        `graph ${operation}: missing calendar_id`,
      );
    }
  };

  /** `at` as the wall clock Graph reads it in: `dateTime` carries no offset,
   *  and Graph takes it as a time IN `timeZone`.
   *
   *  ⛔⛔ IT USED TO SEND THE UTC CLOCK UNDER ANY ZONE, so an event created or
   *  moved with `timezone: 'America/Los_Angeles'` landed seven hours late. It
   *  held only while every caller sent `'UTC'` — found 2026-10-07, when the
   *  Calendar Invites recipe began giving events the owner's zone.
   *
   *  An all-day event's `at` is midnight UTC of its date (the canonical
   *  convention), and Graph wants that date's midnight in the zone, so its UTC
   *  clock is already right. A zone `Intl` cannot read (a Windows name Graph
   *  would accept) falls back to the UTC clock labelled UTC: the same instant,
   *  shown in UTC. */
  const toGraphDateTime = (
    at: number,
    timezone: string,
    isAllDay = false,
  ): GraphCalDateTime => {
    const utc = new Date(at).toISOString().replace(/\.\d{3}Z$/, '');
    const zone = timezone || 'UTC';
    if (isAllDay || zone === 'UTC') return { dateTime: utc, timeZone: zone };
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(new Date(at));
      const part = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((p) => p.type === type)?.value ?? '';
      // Some ICU builds still say midnight as 24.
      const hour = part('hour') === '24' ? '00' : part('hour');
      return {
        dateTime: `${part('year')}-${part('month')}-${part('day')}T${hour}:${part('minute')}:${part('second')}`,
        timeZone: zone,
      };
    } catch {
      return { dateTime: utc, timeZone: 'UTC' };
    }
  };

  const fromCreateInput = (input: CreateEventInput): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      subject: input.summary,
      start: toGraphDateTime(input.start_at, input.timezone, input.is_all_day),
      end: toGraphDateTime(input.end_at, input.timezone, input.is_all_day),
      isAllDay: input.is_all_day,
    };
    if (input.description !== undefined) {
      body.body = { contentType: 'text', content: input.description };
    }
    if (input.location !== undefined) {
      body.location = { displayName: input.location };
    }
    if (input.attendees && input.attendees.length > 0) {
      body.attendees = input.attendees.map((a) => ({
        emailAddress: {
          address: a.email,
          ...(a.display_name ? { name: a.display_name } : {}),
        },
        type: 'required',
      }));
    }
    // D-407 slice 4 — private at Outlook, and its one alert as given: an empty list is none, absent Outlook's default.
    if (input.marked_private) body.sensitivity = 'private';
    if (input.reminders !== undefined) {
      body.isReminderOn = input.reminders.length > 0;
      if (input.reminders.length > 0) body.reminderMinutesBeforeStart = input.reminders[0]!.minutes;
    }
    return body;
  };

  const fromUpdatePatch = (
    patch: UpdateEventInput['patch'],
  ): Record<string, unknown> => {
    const body: Record<string, unknown> = {};
    if (patch.summary !== undefined) body.subject = patch.summary;
    if (patch.description !== undefined) {
      body.body = { contentType: 'text', content: patch.description };
    }
    if (patch.location !== undefined) {
      body.location = { displayName: patch.location };
    }
    if (patch.timezone && patch.start_at !== undefined) {
      body.start = toGraphDateTime(patch.start_at, patch.timezone, patch.is_all_day ?? false);
    }
    if (patch.timezone && patch.end_at !== undefined) {
      body.end = toGraphDateTime(patch.end_at, patch.timezone, patch.is_all_day ?? false);
    }
    if (patch.is_all_day !== undefined) body.isAllDay = patch.is_all_day;
    if (patch.attendees) {
      body.attendees = patch.attendees.map((a) => ({
        emailAddress: {
          address: a.email,
          ...(a.display_name ? { name: a.display_name } : {}),
        },
        type: 'required',
      }));
    }
    // D-407 slice 4 — the private marking set or taken away, and its one alert.
    if (patch.marked_private !== undefined) body.sensitivity = patch.marked_private ? 'private' : 'normal';
    if (patch.reminders !== undefined) {
      body.isReminderOn = patch.reminders.length > 0;
      if (patch.reminders.length > 0) body.reminderMinutesBeforeStart = patch.reminders[0]!.minutes;
    }
    return body;
  };

  const eventUrl = (eventId: string, calendarId?: string): string =>
    `${GRAPH_API_BASE}/me/${calendarId ? `calendars/${encodeURIComponent(calendarId)}/` : ''}events/${encodeURIComponent(eventId)}`;

  const fetchEvent = async (eventId: string, calendarId?: string): Promise<GraphCalEvent> =>
    graphGet<GraphCalEvent>(eventUrl(eventId, calendarId), 'events.get');

  const allowsProposal = (event: GraphCalEvent): boolean =>
    event.allowNewTimeProposals === true && event.type === 'singleInstance'
    && event.isOrganizer === false && event.isAllDay !== true && event.isCancelled !== true;

  const timeProposalCapability = async (event: GraphCalEvent, canRespond: boolean) => {
    if (!canRespond || !allowsProposal(event) || !event['@odata.etag']) return {};
    // A directory profile confirms a work or school account through the same
    // live grant. The profile is also available when the broker holds the token.
    try {
      const { userType } = await graphGet<{ userType?: string }>(`${GRAPH_API_BASE}/me?$select=userType`, 'me.get');
      if (userType === 'Member' || userType === 'Guest') return { time_proposal_supported: true as const };
    } catch { /* Ordinary RSVP remains available when the profile cannot be verified. */ }
    return {};
  };

  return {
    kind: 'graph',
    slug: opts.slug,
    get accountEmail() { return accountEmail; },
    bookingAvailability: () => bookingAvailability,
    async listWritableCalendars() {
      return (await selectedCalendars()).filter(cal => cal.canEdit === true)
        .map(cal => ({ calendar_id: cal.id, name: cal.name || cal.id,
          ...(cal.isDefaultCalendar === true ? { is_default: true as const } : {}),
          ...(accountEmail && cal.owner?.address?.toLowerCase() === accountEmail.toLowerCase()
            && cal.isTallyingResponses !== false && (cal.isDefaultCalendar === true || cal.isTallyingResponses === true)
            ? { can_invite: true as const }
            : { invitation_unavailable_reason: 'Choose your primary Outlook calendar to send invitations and track responses.' }) }));
    },

    async connect() {
      // `sync.stop()` closes the provider and a later `sync.start()` reuses it
      // (the vault lock edge): a new connection gets a new signal.
      if (lifecycle.signal.aborted) lifecycle = new AbortController();
      try {
        await ensureToken(false);
      } catch (err) {
        if (err instanceof OAuthError) {
          throw new CalendarAdapterError(
            err.code === 'token_refresh_failed' ? 'auth_expired' : 'io_error',
            `graph connect failed: ${err.message}`,
            err,
          );
        }
        throw err;
      }
    },

    async initialScan(scanOpts) {
      const signal = lifecycle.signal;
      forgetBookingCoverage();
      bookingBaselines.clear();
      bookingScanAttempted = true;
      const calendars = await selectedCalendars(signal);
      // Capture the delta boundary before walking the backfill. A message/event
      // created or deleted during a long initial list must remain visible to the
      // first live tick. Preserve that first boundary across failed retries.
      const now = nowOf();
      const startDateTime = new Date(
        now - scanOpts.expansion_past_days * 86_400_000,
      ).toISOString();
      const endDateTime = new Date(
        now + scanOpts.expansion_future_days * 86_400_000,
      ).toISOString();
      for (const cal of calendars) {
        if ((await opts.accountStore.get(deltaLinkKey(cal.id))) === null) {
          const seeded = await seedDeltaLink(cal, startDateTime, endDateTime, signal);
          if (seeded === null) {
            throw new Error(
              `Graph calendar initial scan could not establish a delta watermark for '${cal.id}'`,
            );
          }
        }
      }
      const window = await runInitialScan(scanOpts, calendars, signal);
      throwIfStopped(signal);
      if (window) for (const calendar of calendars) bookingBaselines.set(calendar.id, window);
    },

    async startSync(cb) {
      const scheduler = opts.scheduler ?? defaultScheduler;
      const intervalMs = Math.max(1, opts.config.poll_seconds) * 1000;
      const session = lifecycle.signal;
      // Fire an immediate tick so downstream consumers don't wait on
      // the first interval.
      await runReportedTick(cb, session);
      // Closed during that first poll: start no loop that nothing would stop.
      if (session.aborted) throw new CollectionStoppedError();
      // A scheduled poll gets its loop's signal; a test scheduler calls it bare.
      pollStop = scheduler((signal) => runReportedTick(cb, signal ?? session), intervalMs);
      return async () => {
        const stop = pollStop;
        pollStop = null;
        await stop?.();
      };
    },

    async close() {
      // Close admission and abort the scan, delta walk or poll in flight; the
      // poll loop's stop then waits for its pass at most `STOP_GRACE_MS`.
      lifecycle.abort(new CollectionStoppedError('the graph calendar provider was closed'));
      forgetBookingCoverage();
      bookingBaselines.clear();
      bookingScanAttempted = false;
      const stop = pollStop;
      pollStop = null;
      await stop?.();
    },

    onSyncOutcome(listener) {
      outcomeListeners.add(listener);
      return () => { outcomeListeners.delete(listener); };
    },

    health(): CalendarProviderHealth {
      return {
        last_successful_sync_at: lastSuccessfulSyncAt,
        error_count_24h: errorCount24h,
        pending_queue_size: pendingQueueSize,
        pending_series_expansions: 0,
      };
    },

    async createEvent(calendarId, event, beforeSend) {
      requireCalendarId(calendarId, 'events.insert');
      const url = `${GRAPH_API_BASE}/me/calendars/${encodeURIComponent(calendarId)}/events`;
      const data = await graphMutate<GraphCalEvent>(
        url,
        'POST',
        fromCreateInput(event),
        'events.insert',
        true,
        beforeSend,
      );
      if (!data) {
        throw new CalendarAdapterError(
          'io_error',
          'graph events.insert: empty response',
        );
      }
      return payloadOf(data, calendarId);
    },

    async updateEvent(input) {
      requireCalendarId(input.calendar_id, 'events.patch');
      if (input.scope === 'this_and_future') {
        throw new CalendarAdapterError(
          'rrule_unsupported',
          "graph update: scope='this_and_future' must be expanded by the dispatcher into series-truncate + new-series-create",
        );
      }
      // D-336 (spec §46) — Outlook takes no status in an update (`fromUpdatePatch` has no field
      // for it): a cancel sent as `status: 'cancelled'` PATCHed nothing and reported success. A
      // status it cannot set is refused before the call; cancelling is deleting the event.
      if (input.patch.status !== undefined && input.patch.status !== 'confirmed') {
        throw new CalendarAdapterError(
          'change_unsupported',
          `graph update: Outlook does not set an event's status to '${input.patch.status}' by an update. `
            + 'To cancel the event, delete it.',
        );
      }
      const data = await graphMutate<GraphCalEvent>(
        eventUrl(input.source_id, input.calendar_id),
        'PATCH',
        fromUpdatePatch(input.patch),
        'events.patch',
        true,
        input.before_send,
        input.expected_etag,
      );
      if (!data) {
        throw new CalendarAdapterError(
          'io_error',
          'graph events.patch: empty response',
        );
      }
      return payloadOf(data, input.calendar_id);
    },

    async deleteEvent(input) {
      requireCalendarId(input.calendar_id, 'events.delete');
      if (input.scope === 'this_and_future') {
        throw new CalendarAdapterError(
          'rrule_unsupported',
          "graph delete: scope='this_and_future' must be expanded by the dispatcher into series-truncate",
        );
      }
      // D-336 (spec §56) — the reviewed version, as the update sends it: an event changed in
      // Outlook since the owner approved is refused (412 → version_conflict), never deleted.
      // Deleting a meeting from the organizer's calendar sends its guests a cancellation.
      await graphMutate<void>(
        eventUrl(input.source_id),
        'DELETE',
        undefined,
        'events.delete',
        false,
        input.before_send,
        input.expected_etag,
      );
    },

    async readEventForEdit(calendar_id, source_id) {
      const calendars = await selectedCalendars();
      const calendar = calendars.find(cal => cal.id === calendar_id);
      const current = await fetchEvent(source_id, calendar_id);
      const reason = calendar?.canEdit !== true ? 'This Outlook calendar does not allow event changes.'
        : current.isOrganizer !== true && current.responseStatus?.response !== 'organizer'
          ? 'The organizer manages this event’s details.' : undefined;
      const richNotes = current.body?.contentType?.toLowerCase() !== 'text' || current.isOnlineMeeting === true;
      const multipleLocations = (current.locations?.length ?? 0) > 1;
      const editable_fields: Array<'summary' | 'description' | 'location' | 'start_at' | 'end_at' | 'marked_private' | 'alert_minutes'> = reason ? []
        : ['summary', 'start_at', 'end_at', ...(!richNotes ? ['description' as const] : []), ...(!multipleLocations ? ['location' as const] : []),
          // D-407 slice 4 — its private marking (`sensitivity`) and its one alert.
          'marked_private', 'alert_minutes'];
      const notices = ['Changes are saved to this Outlook calendar.',
        current.attendees?.length ? 'Outlook handles attendee updates.' : '',
        richNotes ? 'Edit rich notes and online-meeting details in Outlook; they are kept when saving other fields.' : '',
        multipleLocations ? 'Edit this event’s multiple locations in Outlook.' : ''].filter(Boolean);
      const notificationSupported = Boolean(accountEmail) && calendar?.canEdit === true
        && current.isOrganizer === false && current.responseStatus?.response !== 'organizer';
      return { payload: await payloadOf(current, calendar_id, calendar?.name), editable_fields,
        ...(reason ? { read_only_reason: reason } : {}), edit_notice: notices.join(' '),
        notification_supported: notificationSupported,
        ...await timeProposalCapability(current, notificationSupported) };
    },

    async readInvitation(calendar_id, source_id) {
      const calendars = await listCalendars();
      const calendar = calendars.find(cal => cal.id === calendar_id);
      const account = calendars.find(cal => cal.isDefaultCalendar)?.owner?.address;
      const current = await fetchEvent(source_id, calendar_id);
      const notificationSupported = Boolean(account?.includes('@')) && calendar?.canEdit === true
        && current.isOrganizer === false && current.responseStatus?.response !== 'organizer';
      return { payload: await payloadOf(current, calendar_id),
        notification_supported: notificationSupported,
        ...await timeProposalCapability(current, notificationSupported) };
    },

    async proposeEventTime(input) {
      requireCalendarId(input.calendar_id, 'events.tentativelyAccept');
      const current = await fetchEvent(input.source_id, input.calendar_id);
      if (!input.expected_etag || current['@odata.etag'] !== input.expected_etag || !allowsProposal(current)) {
        throw new CalendarAdapterError('version_conflict', 'The invitation changed before proposing a new time.');
      }
      const utc = (at: number) => ({ dateTime: new Date(at).toISOString().slice(0, -1), timeZone: 'UTC' });
      await graphMutate<void>(
        `${eventUrl(input.source_id, input.calendar_id)}/tentativelyAccept`,
        'POST',
        { sendResponse: true, ...(input.proposal.note ? { comment: input.proposal.note } : {}),
          proposedNewTime: { start: utc(input.proposal.start_at), end: utc(input.proposal.end_at) } },
        'events.tentativelyAccept',
        false,
        input.before_send,
      );
    },

    async rsvpEvent(input: RsvpEventInput): Promise<ProviderRsvpResult> {
      requireCalendarId(input.calendar_id, 'events.rsvp');
      if (input.expected_etag) {
        const current = await fetchEvent(input.source_id, input.calendar_id);
        if (current['@odata.etag'] !== input.expected_etag) {
          throw new CalendarAdapterError('version_conflict', 'The invitation changed before responding.');
        }
      }
      const endpoint =
        input.response === 'accepted'
          ? 'accept'
          : input.response === 'declined'
            ? 'decline'
            : 'tentativelyAccept';
      // `sendResponse: false` declines without telling the organizer; Outlook
      // still takes a declined invitation off the calendar.
      const body: Record<string, unknown> = { sendResponse: input.send_reply !== false };
      if (input.comment) body.comment = input.comment;
      input.before_send?.();
      await graphMutate<void>(
        `${eventUrl(input.source_id, input.calendar_id)}/${endpoint}`,
        'POST',
        body,
        `events.${endpoint}`,
        false,
        input.before_send,
      );
      // Graph's accept/decline/tentativelyAccept returns 202 with no
      // body — fetch the event back so the dispatcher gets a verified
      // canonical payload to write into the warehouse.
      try {
        const refreshed = await fetchEvent(input.source_id, input.calendar_id);
        return await payloadOf(refreshed, input.calendar_id);
      } catch (error) {
        // Only a successful decline handoff followed by a missing copy proves
        // removal. A timeout/404 on the POST itself remains an unknown result.
        if (input.response === 'declined' && error instanceof CalendarAdapterError && error.code === 'event_not_found') {
          return { removed: true, source_id: input.source_id, response_status: 'declined' };
        }
        throw error;
      }
    },
  };
};

// ────────────────────────────────────────────────────────────────
// Adapter factory
// ────────────────────────────────────────────────────────────────

export interface CreateGraphCalAdapterFactoryOptions {
  managedOAuth?: ManagedOAuthConsumers;
  accountStore: OAuthAccountStore;
  providerConfig: OAuthProviderConfigSource;
  fetcher?: HttpFetcher;
  /** D-322: broker-owned OAuth; no local access token or 401 replay. */
  managedFetcher?: HttpFetcher;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: unknown) => void;
  scheduler?: ProviderPollScheduler;
}

const parseGraphCalConfig = (
  input: Record<string, unknown>,
): GraphCalProviderConfig => {
  const accountSlug =
    typeof input.account_slug === 'string' ? input.account_slug : undefined;
  if (!accountSlug) {
    throw new Error('graph adapter: config.account_slug is required');
  }
  const expansionFuture =
    typeof input.expansion_future_days === 'number'
      ? input.expansion_future_days
      : 90;
  const expansionPast =
    typeof input.expansion_past_days === 'number'
      ? input.expansion_past_days
      : 30;
  const pollSeconds =
    typeof input.poll_seconds === 'number' ? input.poll_seconds : 300;
  const filter = Array.isArray(input.calendar_filter)
    ? input.calendar_filter.filter((v): v is string => typeof v === 'string')
    : undefined;
  return {
    account_slug: accountSlug,
    expansion_future_days: expansionFuture,
    expansion_past_days: expansionPast,
    poll_seconds: pollSeconds,
    ...(filter ? { calendar_filter: filter } : {}),
  };
};

const probeGraphCalCaps = async (
  cfg: GraphCalProviderConfig,
  opts: CreateGraphCalAdapterFactoryOptions,
): Promise<ProbedCalendarCaps> => {
  const fetcher: HttpFetcher =
    opts.managedFetcher ?? opts.fetcher ?? defaultHttpFetcher;
  const token = opts.managedFetcher ? undefined : await getAccessToken({
    provider: 'graph',
    slug: cfg.account_slug,
    providerConfig: requireProviderConfig(opts.providerConfig),
    accountStore: opts.accountStore,
    fetcher,
    now: opts.now,
  });
  const res = await fetcher(`${GRAPH_API_BASE}/me/calendars?$top=1`, {
    method: 'GET',
    headers: {
      ...oauthAuthorizationHeaders(token),
      Prefer: 'outlook.timezone="UTC"',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw toAdapterError(res.status, body, 'calendars.list (probe)');
  }
  return {
    read: 'yes',
    list_calendars: 'yes',
    create_event: 'yes',
    update_event: 'yes',
    delete_event: 'yes',
    rsvp: 'yes',
    search: 'remote',
    watch: 'poll',
    auth: 'oauth',
    recurrence: 'server',
  };
};

export const createGraphCalAdapterFactory = (
  opts: CreateGraphCalAdapterFactoryOptions,
): CalendarAdapterFactory => ({
  kind: 'graph',
  async probeCaps(ctx: CalendarAdapterContext) {
    const cfg = parseGraphCalConfig(ctx.config);
    const managedFetcher = managedOAuthFetcherFor(opts.managedOAuth, 'graph', collectionOAuthBinding(ctx.config));
    const providerConfig = bindOAuthProviderConfig(opts.providerConfig, ctx.config.oauth_app_id);
    const caps = await probeGraphCalCaps(cfg, { ...opts, providerConfig, ...(managedFetcher ? { managedFetcher } : {}) });
    if (ctx.config.native_write_enabled === false || managedFetcher && ctx.config.managed_write_enabled !== true) {
      return { ...caps, create_event: 'no', update_event: 'no', delete_event: 'no', rsvp: 'no' };
    }
    return caps;
  },
  create(ctx: CalendarAdapterContext): CalendarProvider {
    const cfg = parseGraphCalConfig(ctx.config);
    return createGraphCalProvider({
      slug: ctx.slug,
      config: cfg,
      accountStore: opts.accountStore,
      providerConfig: bindOAuthProviderConfig(opts.providerConfig, ctx.config.oauth_app_id),
      fetcher: opts.fetcher,
      managedFetcher: managedOAuthFetcherFor(opts.managedOAuth, 'graph', collectionOAuthBinding(ctx.config)) ?? opts.managedFetcher,
      now: opts.now,
      log: opts.log ?? ctx.log,
      scheduler: opts.scheduler,
    });
  },
});

// ────────────────────────────────────────────────────────────────
// Shipped OAuth client config
// ────────────────────────────────────────────────────────────────

/** Graph calendar's token endpoint — a PROTOCOL constant, not a credential.
 *
 *  This used to be `GRAPH_CAL_OAUTH_CONFIG`, which deliberately SHARED the
 *  `RECUED_GRAPH_*` env pair with the mail adapter so one Graph registration
 *  covered both surfaces via scope-differentiated consents. That sharing now
 *  happens properly: both read the same `OAuthAppConfigStore` record under
 *  issuer `microsoft`. The env pair was DELETED (2026-07-28). */
export const GRAPH_CAL_TOKEN_URL = MICROSOFT_TOKEN_URL;
