import { createHash, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  BOOKING_WAITLIST_OFFER_MAIL_PREFIX, DAY_MS, RpcError, computeFreeWindows, isBookingWaitlistOfferMailReference,
  localDayAsDateOnly, normalizeCalendarEventGuests, outlookBookingCalendarKey, parseMailDraftContent,
  type AvailabilityRawCalendarEvent, type BookingWaitlistOffer, type BookingWaitlistSlot, type BookingWaitlistView,
  type EndpointSummary, type MailDraftCreateRequest, type SchedulingLinkConfig,
} from '@recued/contracts';
import {
  readSchedulingAvailability, teamCanTakeSlot, type SchedulingCalendarEventsReader,
} from './ports/reception/scheduling-calendar-reader.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import { generateEndpointId } from './ports/reception/token-primitives.js';
import { parseSchedulingLinkConfig } from './ports/reception/transformations/scheduling-link.js';
import {
  computeSchedulingLookAheadWindow, enumerateSchedulingSlots, formatSlotLabel, intersectWithAvailabilityWindows,
} from './ports/reception/transformations/scheduling-link-slots.js';
import type { FormSubmissionInsertResult } from './storage/reception-form-store.js';
import type { PreapprovalCodec } from './storage/preapproval-codec.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';

export const RECEPTION_BOOKING_OFFER_PATH = '/reception/booking-offer';
const CLAIM_TOKEN = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/u;
const MAX_ENTRIES = 200;
const HOUR_MS = 60 * 60_000;

type Slot = { start_at: number; end_at: number; duration_minutes: number };
type Waiter = {
  id: string;
  endpoint_id: string;
  first_date: string;
  last_date: string;
  duration_minutes: number;
  purge_at: number;
  visitor_blob: string | null;
  start_at: number | null;
  end_at: number | null;
  offer_expires_at: number | null;
  submission_id: string | null;
};
type HeldWaiter = Waiter & Slot & { offer_expires_at: number };
type Link = { endpoint: EndpointSummary; config: SchedulingLinkConfig };
type JoinInput = { email: string; first_date: string; last_date: string; duration_minutes: number };
type JoinResult = 'joined' | 'invalid' | 'closed' | 'available' | 'unavailable' | 'full';
type OfferInput = { start_at?: number; duration_minutes?: number; waitlist_id?: string };
export type BookingOfferAccess = {
  readonly id: string;
  readonly endpoint: EndpointSummary;
  readonly config: SchedulingLinkConfig;
  readonly slot: Slot;
  readonly expires_at: number;
  readonly submitted: boolean;
};

const unavailable = (): never => {
  throw new RpcError('resource_changed', 'This booking link or slot changed. Refresh the waitlist and try again.', 409);
};
const staleOfferEmail = (): never => {
  throw new RpcError('booking_offer_email_refused', 'This appointment offer is no longer available. Refresh the waitlist for current offers.', 409);
};
const dateKey = (instant: number, zone: string): string =>
  new Date(localDayAsDateOnly(instant, zone)).toISOString().slice(0, 10);
const isDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const instant = Date.parse(value);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value;
};
const isHeld = (row: Waiter): row is HeldWaiter =>
  row.start_at !== null && row.end_at !== null && row.offer_expires_at !== null;
const isActive = (endpoint: EndpointSummary, now: number): boolean =>
  endpoint.enabled && endpoint.revoked_at === null && (endpoint.expires_at === null || endpoint.expires_at > now);
const calendarKeys = (config: SchedulingLinkConfig): readonly string[] => [
  ...(config.check_local_calendar ? ['local'] : []),
  ...(config.team ? config.team.hosts.flatMap(host => [outlookBookingCalendarKey(host.calendar), `host:${host.email.toLowerCase()}`])
    : config.outlook_calendar ? [outlookBookingCalendarKey(config.outlook_calendar)] : []),
];

export const bookingWaitlistDates = (config: SchedulingLinkConfig, now: number) => {
  const zone = config.available_window_definition.tz;
  return {
    first_date: dateKey(now, zone),
    last_date: dateKey(computeSchedulingLookAheadWindow({ config, now }).window_end, zone),
  };
};

export const createReceptionBookingWaitlist = (deps: {
  db: Database.Database;
  registry: PublicEndpointRegistryStore;
  codec: PreapprovalCodec;
  getCalendarReader: () => SchedulingCalendarEventsReader;
  getPepper(): Buffer;
  shareBaseUrl(): string;
  isPaused(): boolean;
  now(): number;
}) => {
  const { db, registry, codec, now } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_booking_waitlist_setting (
      endpoint_id TEXT PRIMARY KEY REFERENCES public_endpoint_registry(endpoint_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS reception_booking_waitlist (
      position INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      endpoint_id TEXT NOT NULL REFERENCES public_endpoint_registry(endpoint_id) ON DELETE CASCADE,
      email_hmac BLOB,
      visitor_blob TEXT,
      first_date TEXT NOT NULL,
      last_date TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      purge_at INTEGER NOT NULL,
      start_at INTEGER,
      end_at INTEGER,
      offer_expires_at INTEGER,
      submission_id TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS reception_booking_waitlist_email
      ON reception_booking_waitlist (endpoint_id, email_hmac) WHERE email_hmac IS NOT NULL;
    CREATE INDEX IF NOT EXISTS reception_booking_waitlist_time
      ON reception_booking_waitlist (start_at, end_at) WHERE start_at IS NOT NULL;
  `);
  const enabledStmt = db.prepare('SELECT 1 FROM reception_booking_waitlist_setting WHERE endpoint_id = ?');
  const enableStmt = db.prepare('INSERT OR IGNORE INTO reception_booking_waitlist_setting VALUES (?)');
  const disableStmt = db.prepare('DELETE FROM reception_booking_waitlist_setting WHERE endpoint_id = ?');
  const deleteUnclaimed = db.prepare('DELETE FROM reception_booking_waitlist WHERE endpoint_id = ? AND submission_id IS NULL');
  const deleteOffers = db.prepare(`
    DELETE FROM reception_booking_waitlist WHERE endpoint_id = ? AND submission_id IS NULL AND offer_expires_at IS NOT NULL
  `);
  const findStmt = db.prepare('SELECT * FROM reception_booking_waitlist WHERE id = ?');
  const liveEntries = db.prepare(`
    SELECT * FROM reception_booking_waitlist WHERE endpoint_id = ? AND purge_at > ? AND last_date >= ?
      AND submission_id IS NULL AND (offer_expires_at IS NULL OR offer_expires_at > ?)
    ORDER BY position
  `);
  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO reception_booking_waitlist
      (id, endpoint_id, email_hmac, visitor_blob, first_date, last_date, duration_minutes, purge_at)
    VALUES (@id, @endpoint_id, @email_hmac, @visitor_blob, @first_date, @last_date, @duration_minutes, @purge_at)
  `);
  const holdStmt = db.prepare(`
    UPDATE reception_booking_waitlist SET start_at = ?, end_at = ?, offer_expires_at = ? WHERE id = ?
  `);
  const submittedStmt = db.prepare(`
    UPDATE reception_booking_waitlist SET submission_id = ?, email_hmac = NULL, visitor_blob = NULL WHERE id = ?
  `);
  const pruneStmt = db.prepare(`
    DELETE FROM reception_booking_waitlist
    WHERE purge_at <= @now OR (submission_id IS NULL AND offer_expires_at <= @now)
       OR endpoint_id IN (SELECT endpoint_id FROM public_endpoint_registry WHERE revoked_at IS NOT NULL)
  `);
  const activeHolds = db.prepare(`
    SELECT w.* FROM reception_booking_waitlist w
    LEFT JOIN reception_form_submission s ON s.submission_id = w.submission_id
    WHERE w.start_at < @window_end AND w.end_at > @window_start AND w.purge_at > @now
      AND ((w.submission_id IS NULL AND w.offer_expires_at > @now)
        OR (s.processing_outcome IN ('pending', 'requires_review')
          AND s.slot_start_at = w.start_at AND s.slot_end_at = w.end_at))
  `);
  const pendingBookings = db.prepare(`
    SELECT slot_start_at AS start_at, slot_end_at AS end_at FROM reception_form_submission
    WHERE endpoint_id = @endpoint_id AND slot_start_at < @window_end AND slot_end_at > @window_start
      AND processing_outcome IN ('pending', 'requires_review')
  `);

  const link = (id: string): Link | null => {
    const endpoint = registry.findById(id);
    if (endpoint?.kind !== 'scheduling_link' || endpoint.revoked_at !== null) return null;
    const config = parseSchedulingLinkConfig(endpoint.metadata);
    return config ? { endpoint, config } : null;
  };
  const requireLink = (id: unknown): Link => {
    const found = typeof id === 'string' && id !== '' ? link(id) : null;
    if (!found) throw new RpcError('not_found', 'This booking link could not be found.', 404);
    return found;
  };
  const enabled = (id: string): boolean => enabledStmt.get(id) !== undefined;
  const prune = (at: number) => { pruneStmt.run({ now: at }); };
  const entries = ({ config, endpoint }: Link, at: number): Waiter[] =>
    liveEntries.all(endpoint.endpoint_id, at, dateKey(at, config.available_window_definition.tz), at) as Waiter[];
  const sign = (kind: string, ...parts: string[]): Buffer =>
    computeBearerHmac(JSON.stringify(['booking-waitlist', kind, ...parts]), deps.getPepper());
  const claimPath = (id: string): string =>
    `${RECEPTION_BOOKING_OFFER_PATH}/${id}.${sign('offer', id).toString('base64url')}`;
  const claimUrl = (id: string, base: string): string => base.replace(/\/+$/u, '') + claimPath(id);
  const emailFor = async (row: Waiter): Promise<string> => {
    const email = row.visitor_blob === null ? null : await codec.open(row.visitor_blob);
    if (typeof email !== 'string') return unavailable();
    return email;
  };
  const projectOffer = (row: HeldWaiter, email: string, base: string): BookingWaitlistOffer => ({
    waitlist_id: row.id, email, start_at: row.start_at, end_at: row.end_at,
    expires_at: row.offer_expires_at, claim_url: claimUrl(row.id, base),
  });
  const busy: BookingWaitlistBusyReader = (config, bounds) => {
    const keys = calendarKeys(config);
    const at = now();
    return (activeHolds.all({ window_start: bounds.window_start, window_end: bounds.window_end, now: at }) as HeldWaiter[])
      .filter(row => {
        if (row.id === bounds.exclude_offer_id) return false;
        const owner = link(row.endpoint_id);
        if (!owner || !isActive(owner.endpoint, at)) return false;
        if (row.submission_id === null && !enabled(row.endpoint_id)) return false;
        return row.endpoint_id === bounds.endpoint_id || calendarKeys(owner.config).some(key => keys.includes(key));
      })
      .map(({ start_at, end_at }) => ({ start_at, end_at }));
  };

  const candidateWindows = (
    { config, endpoint }: Link,
    at: number,
    bounds: { window_start: number; window_end: number },
    offerCheck?: { exclude_offer_id?: string },
  ) => {
    const query = { ...bounds, endpoint_id: endpoint.endpoint_id, ...offerCheck };
    const current = readSchedulingAvailability(deps.getCalendarReader, config, query, busy);
    if (current === null) return null;
    const confirmed = offerCheck && !config.one_booking_at_a_time && !config.team
      ? deps.getCalendarReader().listLinkBookings?.(query) : [];
    if (!confirmed) return null;
    const pending = offerCheck ? pendingBookings.all(query) as AvailabilityRawCalendarEvent[] : [];
    const availability = config.available_window_definition;
    const windows = intersectWithAvailabilityWindows({
      free_windows: computeFreeWindows([...current.busy, ...confirmed, ...pending], bounds.window_start, bounds.window_end),
      explicit_windows: availability.explicit_windows ?? [], special_hours: availability.special_hours,
      closed_dates: current.closed_dates,
      tz: availability.tz, ...bounds,
    }).filter(window => window.end_at > at);
    return { windows, allowsSlot: (slot: Pick<Slot, 'start_at' | 'end_at'>) => teamCanTakeSlot(current, slot) };
  };

  const candidates = (current: Link, at: number, rows: readonly Waiter[], date: string): BookingWaitlistSlot[] | null => {
    const zone = current.config.available_window_definition.tz;
    const waiting = rows.filter(row => !isHeld(row) && row.first_date <= date && row.last_date >= date);
    if (!waiting.length) return [];
    const horizon = computeSchedulingLookAheadWindow({ config: current.config, now: at });
    const day = Date.parse(date);
    // The padded UTC slice contains this entire local date, including DST transitions.
    const availability = candidateWindows(current, at, {
      window_start: Math.max(horizon.window_start, day - DAY_MS),
      window_end: Math.min(horizon.window_end, day + 2 * DAY_MS),
    }, {});
    if (!availability) return null;
    const slots: BookingWaitlistSlot[] = [];
    for (const duration of current.config.duration_options_minutes) {
      const first = waiting.find(row => row.duration_minutes === duration);
      if (!first) continue;
      for (const slot of enumerateSchedulingSlots({
        free_windows: availability.windows, allows_slot: availability.allowsSlot, duration_minutes: duration, tz: zone, now: at,
        min_advance_notice_hours: current.config.min_advance_notice_hours,
        max_lead_time_days: current.config.max_lead_time_days, max_slots: 300,
      })) {
        if (dateKey(slot.start_at, zone) === date && slot.start_at > at + current.config.min_advance_notice_hours * HOUR_MS) {
          slots.push({ ...slot, waitlist_id: first.id });
        }
      }
    }
    return slots.sort((a, b) => a.start_at - b.start_at || a.duration_minutes - b.duration_minutes);
  };

  const setEnabled = db.transaction((id: unknown, value: unknown): void => {
    const { endpoint } = requireLink(id);
    if (typeof value !== 'boolean') throw new RpcError('invalid_args', 'Choose whether the waitlist is enabled.', 400);
    if (value) {
      codec.assertUnlocked();
      enableStmt.run(endpoint.endpoint_id);
    } else {
      disableStmt.run(endpoint.endpoint_id);
      deleteUnclaimed.run(endpoint.endpoint_id);
    }
  });

  const join = db.transaction((id: string, input: JoinInput, authorize: () => boolean): JoinResult => {
    if (deps.isPaused() || !authorize() || !enabled(id)) return 'closed';
    const current = link(id);
    const at = now();
    if (!current || !isActive(current.endpoint, at)) return 'closed';
    const limits = bookingWaitlistDates(current.config, at);
    let email: string | undefined;
    try {
      if (input.email.length <= 254) email = normalizeCalendarEventGuests([{ email: input.email }])[0]?.email;
    } catch { return 'invalid'; }
    if (!email || !isDate(input.first_date) || !isDate(input.last_date)
      || input.first_date < limits.first_date || input.last_date > limits.last_date || input.last_date < input.first_date
      || !current.config.duration_options_minutes.includes(input.duration_minutes)) return 'invalid';
    const availability = candidateWindows(current, at, computeSchedulingLookAheadWindow({ config: current.config, now: at }));
    if (availability === null) return 'unavailable';
    if (enumerateSchedulingSlots({
      free_windows: availability.windows, allows_slot: availability.allowsSlot,
      duration_minutes: input.duration_minutes, tz: current.config.available_window_definition.tz,
      min_advance_notice_hours: current.config.min_advance_notice_hours, max_lead_time_days: current.config.max_lead_time_days,
      now: at, max_slots: 1,
    }).length) return 'available';
    prune(at);
    const email_hmac = sign('email', id, email.toLowerCase());
    if (entries(current, at).length >= MAX_ENTRIES) return 'full';
    insertStmt.run({
      ...input, id: generateEndpointId(), endpoint_id: id, email_hmac, visitor_blob: codec.sealSync(email),
      purge_at: Date.parse(input.last_date) + 2 * DAY_MS,
    });
    return 'joined';
  });

  const offer = db.transaction((id: unknown, input: OfferInput) => {
    const current = requireLink(id);
    const at = now();
    const endpointId = current.endpoint.endpoint_id;
    const { start_at, duration_minutes, waitlist_id } = input;
    if (deps.isPaused() || !enabled(endpointId) || !isActive(current.endpoint, at)
      || typeof start_at !== 'number' || !Number.isSafeInteger(start_at)
      || start_at <= at || start_at > at + current.config.max_lead_time_days * DAY_MS
      || duration_minutes === undefined || !current.config.duration_options_minutes.includes(duration_minutes)) return unavailable();
    codec.assertUnlocked();
    const base = deps.shareBaseUrl();
    prune(at);
    const rows = entries(current, at);
    const row = rows.find(waiter => waiter.id === waitlist_id);
    if (row && isHeld(row) && row.start_at === start_at && row.duration_minutes === duration_minutes) return { row, base };
    const zone = current.config.available_window_definition.tz;
    const match = candidates(current, at, rows, dateKey(start_at, zone))
      ?.find(slot => slot.start_at === start_at && slot.duration_minutes === duration_minutes);
    if (!row || !match || match.waitlist_id !== row.id) return unavailable();
    const offer_expires_at = Math.min(at + DAY_MS, start_at - current.config.min_advance_notice_hours * HOUR_MS,
      current.endpoint.expires_at ?? Infinity);
    if (offer_expires_at <= at) return unavailable();
    holdStmt.run(match.start_at, match.end_at, offer_expires_at, row.id);
    return { row: { ...row, start_at: match.start_at, end_at: match.end_at, offer_expires_at }, base };
  });

  const readHeld = (id: string): { row: HeldWaiter; access: BookingOfferAccess } | null => {
    const row = findStmt.get(id) as Waiter | undefined;
    const at = now();
    if (!row || !isHeld(row) || row.offer_expires_at <= at) return null;
    const current = link(row.endpoint_id);
    if (!current || !enabled(row.endpoint_id) || !isActive(current.endpoint, at)) return null;
    return { row, access: {
      id, ...current, slot: { start_at: row.start_at, end_at: row.end_at, duration_minutes: row.duration_minutes },
      expires_at: row.offer_expires_at, submitted: row.submission_id !== null,
    } };
  };
  const resolve = (token: string): BookingOfferAccess | null => {
    const match = CLAIM_TOKEN.exec(token);
    if (!match || deps.isPaused()) return null;
    const id = match[1]!;
    const supplied = Buffer.from(match[2]!, 'base64url');
    if (supplied.toString('base64url') !== match[2] || !timingSafeEqual(supplied, sign('offer', id))) return null;
    return readHeld(id)?.access ?? null;
  };
  const isClaimable = (access: BookingOfferAccess): boolean => {
    if (access.submitted) return false;
    const at = now();
    const { start_at, end_at, duration_minutes } = access.slot;
    const { config } = access;
    if (!config.duration_options_minutes.includes(duration_minutes)
      || start_at < at + config.min_advance_notice_hours * HOUR_MS
      || end_at > computeSchedulingLookAheadWindow({ config, now: at }).window_end) return false;
    const availability = candidateWindows(access, at, { window_start: start_at, window_end: end_at }, { exclude_offer_id: access.id });
    return availability?.allowsSlot(access.slot) === true
      && availability.windows.some(window => window.start_at === start_at && window.end_at === end_at);
  };
  const offerEmail = (id: string, endpointId?: string) => {
    codec.assertUnlocked();
    const held = readHeld(id);
    if (!held || deps.isPaused() || held.row.purge_at <= now() || held.row.start_at <= now()
      || endpointId !== undefined && held.row.endpoint_id !== endpointId || !isClaimable(held.access)) return staleOfferEmail();
    const zone = held.access.config.available_window_definition.tz;
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    });
    const appointment = `Appointment · ${format.formatRange(held.row.start_at, held.row.end_at)} (${zone})`;
    const deadline = `Claim by ${format.format(held.row.offer_expires_at)} (${zone})`;
    return { row: held.row, appointment, deadline, url: claimUrl(id, deps.shareBaseUrl()) };
  };
  const commit = db.transaction((id: string, submissionId: string, insert: () => FormSubmissionInsertResult) => {
    const result = insert();
    if ('row' in result) submittedStmt.run(submissionId, id);
    return result;
  });

  return {
    enabled, busy, resolve, isClaimable,
    claimEmail: (id: string): Promise<string | null> => {
      const row = findStmt.get(id) as Waiter | undefined;
      return row?.visitor_blob ? emailFor(row) : Promise.resolve(null);
    },
    claimSlotLabel: (access: BookingOfferAccess) =>
      formatSlotLabel(access.slot.start_at, access.slot.end_at, access.config.available_window_definition.tz),
    commit: (id: string, submissionId: string, insert: () => FormSubmissionInsertResult): FormSubmissionInsertResult =>
      commit.exclusive(id, submissionId, insert),
    join: (id: string, input: JoinInput, authorize: () => boolean): JoinResult => join.exclusive(id, input, authorize),
    setEnabled: (id: unknown, value: unknown): void => setEnabled.exclusive(id, value),
    invalidateOffers: (id: string) => { deleteOffers.run(id); },
    prune: () => prune(now()),
    async offer(id: unknown, input: OfferInput): Promise<BookingWaitlistOffer> {
      const { row, base } = offer.exclusive(id, input);
      return projectOffer(row, await emailFor(row), base);
    },
    async draftEmail(input: { endpoint_id: string; waitlist_id: string; sender_mail_instance: string }): Promise<MailDraftCreateRequest> {
      if (typeof input?.endpoint_id !== 'string' || !input.endpoint_id
        || typeof input.waitlist_id !== 'string' || !/^[A-Za-z0-9_-]{22}$/u.test(input.waitlist_id)) return staleOfferEmail();
      const { row } = offerEmail(input.waitlist_id, input.endpoint_id);
      const email = await emailFor(row);
      const fresh = offerEmail(row.id, input.endpoint_id);
      if (fresh.row.visitor_blob !== row.visitor_blob) return staleOfferEmail();
      const content = parseMailDraftContent({
        sender_mail_instance: input.sender_mail_instance, to: [email],
        subject: 'An appointment is available', body_format: 'text',
        body: `Hello,\n\nA time has opened up and is held for you.\n\n${fresh.appointment}\n${fresh.deadline}\n\n${fresh.url}\n\nThank you.`,
        reconciliation_id: BOOKING_WAITLIST_OFFER_MAIL_PREFIX + row.id,
      });
      const key = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      return { idempotency_key: 'booking-offer-' + key, content };
    },
    async guardSend(input: { reconciliation_id?: unknown; to?: unknown; cc?: unknown; bcc?: unknown;
      body_text?: unknown; body_html?: unknown }): Promise<(() => void) | undefined> {
      const ref = input.reconciliation_id;
      if (!isBookingWaitlistOfferMailReference(ref)) return;
      const id = ref.slice(BOOKING_WAITLIST_OFFER_MAIL_PREFIX.length);
      if (!/^[A-Za-z0-9_-]{22}$/u.test(id)) return staleOfferEmail();
      const picked = offerEmail(id);
      const email = await emailFor(picked.row);
      const body = typeof input.body_text === 'string' ? new Set(input.body_text.split(/\r?\n/u).map(line => line.trim())) : new Set<string>();
      const assert = () => {
        const fresh = offerEmail(id);
        if (fresh.row.visitor_blob !== picked.row.visitor_blob) return staleOfferEmail();
        if (!Array.isArray(input.to) || input.to.length !== 1 || input.to[0] !== email
          || Array.isArray(input.cc) && input.cc.length > 0 || Array.isArray(input.bcc) && input.bcc.length > 0
          || input.body_html != null || ![fresh.appointment, fresh.deadline, fresh.url].every(line => body.has(line))) {
          throw new RpcError('booking_offer_email_refused', 'Keep the guest as the sole recipient and include the appointment, claim deadline and private link from the offer.', 409);
        }
      };
      assert();
      return assert;
    },
    async view(id: unknown, selectedDate?: unknown): Promise<BookingWaitlistView> {
      const current = requireLink(id);
      const at = now();
      prune(at);
      const { endpoint, config } = current;
      const active = isActive(endpoint, at) && !deps.isPaused();
      const isEnabled = enabled(endpoint.endpoint_id);
      const limits = bookingWaitlistDates(config, at);
      const rows = isEnabled ? entries(current, at) : [];
      const waiters = rows.filter(row => !isHeld(row));
      const first = waiters.reduce((date, row) => row.first_date < date ? row.first_date : date, limits.last_date);
      const date = isDate(selectedDate) && selectedDate >= limits.first_date && selectedDate <= limits.last_date
        ? selectedDate : waiters.length ? (first < limits.first_date ? limits.first_date : first) : limits.first_date;
      const held = rows.filter(isHeld);
      const base = held.length && active ? deps.shareBaseUrl() : '';
      return {
        enabled: isEnabled, active, draft_email_available: true, timezone: config.available_window_definition.tz, ...limits, date,
        slots: active ? candidates(current, at, rows, date) : [],
        waiting: await Promise.all(waiters.map(async row => ({
          id: row.id, email: await emailFor(row), first_date: row.first_date, last_date: row.last_date,
          duration_minutes: row.duration_minutes,
        }))),
        offers: active ? await Promise.all(held.map(async row => projectOffer(row, await emailFor(row), base))) : [],
      };
    },
  };
};

export type ReceptionBookingWaitlist = ReturnType<typeof createReceptionBookingWaitlist>;
export type BookingWaitlistBusyReader = (config: SchedulingLinkConfig, bounds: {
  endpoint_id: string | null;
  window_start: number;
  window_end: number;
  exclude_offer_id?: string;
}) => readonly AvailabilityRawCalendarEvent[];
