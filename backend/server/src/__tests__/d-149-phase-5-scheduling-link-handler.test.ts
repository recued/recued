/** D-149 P5 § A.5.2 — scheduling_link GET + POST /book integration tests.
 *
 *  Covers:
 *    - Token-less request returns 401.
 *    - Authorized GET renders the slot picker form + HTTP headers
 *      (CSP / no-store / X-Frame-Options DENY).
 *    - POST /book with valid form succeeds + persists a booking row.
 *    - POST /book rejects stale / missing form_nonce.
 *    - POST /book rejects mismatched Origin.
 *    - POST /book rejects slots not in the enumerated candidate set.
 *    - POST /book enforces max_bookings_per_day.
 *    - Rendered HTML never carries event titles / attendees / agendas
 *      from the underlying calendar fixture (no-leak invariant). */

import Database from 'better-sqlite3';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  PACKET_FIELDS_VISIBLE,
  RECEPTION_ENDPOINT_KIND_TO_PACKET_KIND,
  type CanonicalEvent,
  type SchedulingLinkConfig,
  type SchedulingLinkSpecialHours,
} from '@recued/contracts';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
// D-210 A.8 slice 4b-ii — a booking is a `reception_form_submission` row with a
// slot; `reception_booking_request` has no writer any more.
import { createReceptionFormSubmissionStore } from '../storage/reception-form-store.js';
import { backfillReceptionBookingLinkAssociations, createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { mintReceptionBookingBinding } from '../ports/reception/projection/reception-booking-binding.js';
import { createReceptionBookingMintSeam } from '../ports/reception/projection/reception-booking-mint.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { createPreviewHashStore } from '../ports/reception/preview-hash.js';
import type { SchedulingCalendarEventsReader } from '../ports/reception/scheduling-calendar-reader.js';
import { createLocalBookingCalendarReader, createOutlookBookingCalendarReader } from '../collections/calendar/booking-availability.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createCalendarTable } from '../collections/calendar/calendar-table.js';
import { createLocalCalendarProvider } from '../collections/calendar/local-provider.js';
import { createScheduleStore } from '../schedule-store.js';
import { reviewWorkingDayCalendar, saveWorkingDayCalendar } from '../schedule-closure-calendars.js';
import { createReceptionClosureReview } from '../reception-closure-calendars.js';
import {
  handleReceptionEndpointPreviewDraft,
  handleReceptionEndpointsList,
  handleReceptionEndpointSetCalendarCheck,
  type ReceptionRpcDeps,
} from '../reception-rpc-handler.js';
import {
  computeBearerHmac,
  deriveReceptionPepper,
} from '../ports/reception/server-secret-pepper.js';
import { createReceptionBookingIntake } from '../ports/reception/booking-intake.js';
import { createInMemoryIntakeFormNonceStore } from '../ports/reception/handlers/intake-form.js';
import { createReceptionManageCredentialStore } from '../storage/reception-manage-credential-store.js';
import { openReceptionRecordBlob } from '../ports/reception/open-reception-record.js';
import { createInMemorySchedulingFormNonceStore } from '../ports/reception/handlers/scheduling-link.js';
// ⚠ The FORM key, not the booking one — a booking's fields seal under the key
// its table's readers open with (`booking-blob.ts`).
import { deriveFormSubmissionPiiKeyFromSubDek } from '../ports/reception/form-pii.js';
import type { AuditLogStore } from '@recued/storage';

// 30-min-aligned (a genuinely "round" timestamp — the booking test below
// hardcodes `NOW + 1h` as the first candidate, which only holds when NOW is
// on the tz-local clock grid the enumerator snaps to). `1_700_000_000_000`
// is 800_000 ms past a 30-min boundary, so floor it.
const NOW = 1_700_000_000_000 - (1_700_000_000_000 % (30 * 60 * 1000)); // 1_699_999_200_000
const SUB_DEK = new Uint8Array(32).fill(0x4a);
const PEPPER = deriveReceptionPepper(Buffer.alloc(32, 0x77));
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const HALF_HOUR = HOUR / 2;

const fakeAudit = (): AuditLogStore => {
  return {
    logActivity: async () => undefined,
    listActivity: async () => [],
    listAgentAccess: async () => [],
    listProvenanceLinks: async () => [],
    timeline: async () => [],
    bumpInsightSnapshotIfDifferent: async () => null,
    queryRecipeInsight: async () => null,
  } as unknown as AuditLogStore;
};

const buildEnv = () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const store = createPublicEndpointRegistryStore(db);
  const cache = createReceptionRegistryCache();
  const limiter = createReceptionRateLimiter({ db });
  const booking = createReceptionFormSubmissionStore(db);
  const formNonce = createInMemorySchedulingFormNonceStore();
  return { db, store, cache, limiter, booking, formNonce, intakeNonces: createInMemoryIntakeFormNonceStore() };
};

const goodConfig: SchedulingLinkConfig = {
  display_name: 'Mary Smith',
  instructions: 'Book a 30-minute consult.',
  duration_options_minutes: [30, 60],
  available_window_definition: {
    // Test fixture spans 24h on every day so the slot enumerator
    // doesn't fight the availability intersection in the booking-
    // flow happy-path tests below. The intersection logic itself is
    // exercised by `d-149-phase-5-scheduling-link-slots.test.ts`.
    tz: 'America/New_York',
    explicit_windows: [
      { day_of_week: 0, start_minute: 0, end_minute: 1440 },
      { day_of_week: 1, start_minute: 0, end_minute: 1440 },
      { day_of_week: 2, start_minute: 0, end_minute: 1440 },
      { day_of_week: 3, start_minute: 0, end_minute: 1440 },
      { day_of_week: 4, start_minute: 0, end_minute: 1440 },
      { day_of_week: 5, start_minute: 0, end_minute: 1440 },
      { day_of_week: 6, start_minute: 0, end_minute: 1440 },
    ],
  },
  required_visitor_fields: {
    name: 'required',
    email: 'required',
    topic: 'optional',
    phone: 'omit',
    notes: 'optional',
  },
  min_advance_notice_hours: 1,
  max_lead_time_days: 30,
  max_bookings_per_day: 0,
  on_booking: {
    create_calendar_event: true,
    create_commitment_entity: true,
  },
};

const insertEndpoint = (
  env: ReturnType<typeof buildEnv>,
  bearer: string,
  config: SchedulingLinkConfig = goodConfig,
  endpoint_id = 'ep-scheduling-1',
) => {
  env.store.create({
    endpoint_id,
    kind: 'scheduling_link',
    packet_declaration: {
      packet_kind: 'scheduling_link_packet',
      source_query_ref: { kind: 'data.calendar.combined' },
    },
    bearer_secret_hmac: computeBearerHmac(bearer, PEPPER),
    created_at: NOW - DAY,
    created_by_client_id: 'inst-1',
    expires_at: null,
    long_lived_acknowledged_at: NOW - DAY,
    metadata: config as unknown as Record<string, unknown>,
  });
  env.store.enable(endpoint_id, NOW);
  return endpoint_id;
};

const fakeReq = (method: string, url: string, body?: string, headers?: Record<string, string>): IncomingMessage => {
  const socket = new Socket();
  Object.defineProperty(socket, 'remoteAddress', { value: '203.0.113.5' });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = url;
  Object.assign(req.headers, headers ?? {});
  if (body !== undefined) {
    // Drive the data/end events on next tick so the consumer can subscribe.
    setImmediate(() => {
      req.emit('data', Buffer.from(body, 'utf8'));
      req.emit('end');
    });
  }
  return req;
};

const fakeRes = () => {
  let bodyChunks: Array<string | Buffer> = [];
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(body?: string | Buffer) {
      if (body !== undefined) bodyChunks.push(body);
    },
    write(body: string | Buffer) {
      bodyChunks.push(body);
    },
    get body(): string {
      return bodyChunks
        .map((c) => (typeof c === 'string' ? c : c.toString('utf8')))
        .join('');
    },
    get status(): number {
      return res.statusCode;
    },
  } as unknown as ServerResponse & { status: number; body: string };
  return res;
};

const buildHandler = (
  env: ReturnType<typeof buildEnv>,
  calendarReader: SchedulingCalendarEventsReader = { list: () => [] },
  intake?: ReturnType<typeof createReceptionBookingIntake>,
) =>
  createReceptionPortHandler({
    getStore: () => env.store,
    getCache: () => env.cache,
    getRateLimiter: () => env.limiter,
    getPepper: () => PEPPER,
    now: () => NOW,
    getIntakeFormSubmissionStore: () => env.booking,
    getSchedulingFormNonceStore: () => env.formNonce,
    ...(intake ? { bookingIntake: intake, getIntakeFormNonceStore: () => env.intakeNonces } : {}),
    getSchedulingCalendarReader: () => calendarReader,
    getIntakeFormSubmissionPiiKey: () => deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK),
    auditLog: fakeAudit(),
  });

const calendarFixture = (db: Database.Database, slug = 'local') => {
  const table = createCalendarTable({ db, slug });
  const provider = createLocalCalendarProvider({ slug, now: () => NOW, readEvent: () => null });
  const calendar = { table, provider };
  const reader = createLocalBookingCalendarReader(() => calendar);
  const saveEvent = (source_id: string, start_at: number, end_at: number, changes: Partial<CanonicalEvent> = {}) => {
    table.upsert({
      event: {
        source_id,
        ical_uid: source_id,
        calendar_id: slug,
        summary: 'Private appointment',
        description: 'Private meeting agenda',
        start_at,
        end_at,
        timezone: 'America/New_York',
        is_all_day: false,
        status: 'confirmed',
        created_at: NOW,
        updated_at: NOW,
        ...changes,
      },
      size_bytes: 0,
      now: NOW,
    });
  };
  return { reader, saveEvent, table, provider };
};

describe('Opt-in Calendar availability', () => {
  const schedulePath = '/reception/scheduling/ep-scheduling-1';
  const url = `${schedulePath}?t=goodbearer`;
  const firstSlot = NOW + HOUR;
  const slotValue = (start: number) => `${start}|${start + HALF_HOUR}|30`;

  const getForm = async (handler: ReturnType<typeof buildHandler>, address = url) => {
    const response = fakeRes();
    await handler(fakeReq('GET', address), response);
    return response;
  };

  const postSlot = async (
    handler: ReturnType<typeof buildHandler>,
    html: string,
    start: number,
    visitor = 'Q',
  ) => {
    const form_nonce = html.match(/name="form_nonce" value="([^"]+)"/)?.[1];
    expect(form_nonce).toBeTruthy();
    const body = new URLSearchParams({
      form_nonce: form_nonce!,
      duration: '30',
      slot: slotValue(start),
      visitor_name: visitor,
      visitor_email: `${visitor.toLowerCase()}@example.com`,
    }).toString();
    const response = fakeRes();
    await handler(fakeReq('POST', `${schedulePath}/book?t=goodbearer`, body, {
      host: 'localhost',
      origin: 'http://localhost',
      'content-type': 'application/x-www-form-urlencoded',
    }), response);
    return response;
  };

  it('updates an already shared link, applies its Calendar check in preview and GET, and rejects a stale slot', async () => {
    const env = buildEnv();
    try {
      const endpoint_id = insertEndpoint(env, 'goodbearer');
      const { reader, saveEvent } = calendarFixture(env.db);
      const handler = buildHandler(env, reader);
      const secondSlot = firstSlot + HALF_HOUR;
      const privateStart = firstSlot + 1234;
      saveEvent('existing-event', privateStart, firstSlot + 56_789);
      expect((await getForm(handler)).body).toContain(slotValue(firstSlot));

      const caller = { instance_id: 'inst-1' };
      const rpcDeps = {
        getStore: () => env.store,
        getPreviewStore: () => createPreviewHashStore(),
        schedulingCalendarReader: reader,
        now: () => NOW,
        auditLog: fakeAudit(),
        broadcast: vi.fn(),
      } as unknown as ReceptionRpcDeps;
      await handleReceptionEndpointSetCalendarCheck(rpcDeps, { endpoint_id, check_local_calendar: true }, caller);
      const saved = env.store.findById(endpoint_id)!;
      expect(saved.metadata.check_local_calendar).toBe(true);
      expect(rpcDeps.broadcast).toHaveBeenCalledWith({
        kind: 'reception.endpoint_changed', op: 'calendar_check', endpoint_id,
      });
      const preview = await handleReceptionEndpointPreviewDraft(rpcDeps, {
        kind: 'scheduling_link',
        packet_declaration: saved.packet_declaration,
        metadata: saved.metadata,
      }, caller);
      const form = await getForm(handler);
      expect(form.status).toBe(200);
      for (const html of [preview.html, form.body]) {
        expect(html).not.toContain(slotValue(firstSlot));
        expect(html).toContain(slotValue(secondSlot));
        expect(html).not.toContain('Private appointment');
        expect(html).not.toContain('Private meeting agenda');
        expect(html).not.toContain(String(privateStart));
      }

      saveEvent('added-after-page-load', secondSlot, secondSlot + HALF_HOUR);
      const stale = await postSlot(handler, form.body, secondSlot);
      expect(stale.status).toBe(409);
      expect(stale.body).toContain('That time is no longer available');
      expect(stale.body).toContain(`href="${url}&amp;duration=30"`);
      expect(env.booking.listPendingBookingsForEndpoint(endpoint_id)).toEqual([]);

      await handleReceptionEndpointSetCalendarCheck(rpcDeps, { endpoint_id, check_local_calendar: false }, caller);
      expect((await getForm(handler)).body).toContain(slotValue(firstSlot));
    } finally {
      env.db.close();
    }
  });

  it('applies dated hours to the same link, its preview, and booking confirmation', async () => {
    const env = buildEnv();
    try {
      const config = {
        ...goodConfig,
        check_local_calendar: true,
        available_window_definition: {
          ...goodConfig.available_window_definition,
          explicit_windows: [
            { day_of_week: 1, start_minute: 9 * 60, end_minute: 12 * 60 },
            { day_of_week: 4, start_minute: 9 * 60, end_minute: 12 * 60 },
          ],
        },
      };
      const endpoint_id = insertEndpoint(env, 'goodbearer', config);
      const { reader, saveEvent } = calendarFixture(env.db);
      const handler = buildHandler(env, reader);
      const monday = Date.parse('2023-11-20T14:00:00Z');
      const nextMonday = Date.parse('2023-11-27T14:00:00Z');
      const thursdayMorning = Date.parse('2023-11-16T14:00:00Z');
      const thursdayBusy = Date.parse('2023-11-16T19:00:00Z');
      const thursdayAfternoon = thursdayBusy + HOUR;
      saveEvent('private-thursday', thursdayBusy, thursdayAfternoon);
      const oldPage = await getForm(handler);
      expect(oldPage.body).toContain(slotValue(monday));
      expect(oldPage.body).toContain(slotValue(thursdayMorning));
      expect(oldPage.body).not.toContain(slotValue(thursdayAfternoon));

      const caller = { instance_id: 'inst-1' };
      const deps = {
        getStore: () => env.store, getPreviewStore: () => createPreviewHashStore(),
        schedulingCalendarReader: reader, now: () => NOW, auditLog: fakeAudit(), broadcast: vi.fn(),
      } as unknown as ReceptionRpcDeps;
      const dates: SchedulingLinkSpecialHours[] = [
        { date: '2023-11-20', hours: null },
        { date: '2023-11-16', hours: { start_minute: 14 * 60, end_minute: 18 * 60 } },
      ];
      const save = (next: SchedulingLinkSpecialHours[], expected_dates: SchedulingLinkSpecialHours[] = []) =>
        handleReceptionEndpointSetCalendarCheck(deps, { endpoint_id, special_hours: { dates: next, expected_dates } }, caller);
      await expect(save([dates[0]!, dates[0]!])).rejects.toMatchObject({ code: 'bad_request' });
      await expect(save([{ date: '2024-03-10', hours: { start_minute: 150, end_minute: 240 } }]))
        .rejects.toMatchObject({ code: 'scheduling_link_config_invalid', message: expect.stringContaining('2024-03-10') });
      await save(dates);
      await save(dates); // Lost response after a server write.
      expect(deps.broadcast).toHaveBeenCalledTimes(1);
      await expect(save([])).rejects.toMatchObject({ code: 'special_hours_changed' });

      const saved = env.store.findById(endpoint_id)!;
      const preview = await handleReceptionEndpointPreviewDraft(deps, {
        kind: 'scheduling_link', metadata: saved.metadata, packet_declaration: saved.packet_declaration,
      }, caller);
      const newPage = await getForm(handler);
      for (const html of [newPage.body, preview.html]) {
        expect(html).not.toContain(slotValue(monday));
        expect(html).not.toContain(slotValue(thursdayMorning));
        expect(html).not.toContain(slotValue(thursdayBusy));
        expect(html).toContain(slotValue(thursdayAfternoon));
        expect(html).toContain(slotValue(nextMonday));
      }

      const stale = await postSlot(handler, oldPage.body, monday);
      expect(stale.status).toBe(409);
      expect(stale.body).toContain('That time is no longer available');
      expect(stale.body).toContain(`href="${url}&amp;duration=30"`);
      expect(env.booking.listPendingBookingsForEndpoint(endpoint_id)).toEqual([]);
      expect((await postSlot(handler, newPage.body, thursdayAfternoon)).status).toBe(200);

      await save([], dates);
      const restored = await getForm(handler);
      expect(restored.body).toContain(slotValue(monday));
      expect(restored.body).toContain(slotValue(thursdayMorning));
      expect(restored.body).not.toContain(slotValue(thursdayAfternoon));
    } finally {
      env.db.close();
    }
  });

  it('reviews and applies one closure across local dates on two booking links', async () => {
    const env = buildEnv();
    try {
      ensureWorkEntitySchema(env.db);
      const work = createWorkEntityStore(env.db);
      autoRegisterRecuedBuiltinSources(work);
      const store = createScheduleStore(env.db);
      const calendar_id = 'e05bce13-0e39-4c79-a6f3-4012248583cc';
      const holiday = '2023-11-20';
      const calendarDeps = { store, now: () => NOW, reviewBookingClosures: createReceptionClosureReview(env.store, work) };
      const initial = { calendar_id, name: 'Office holidays', expected_revision: 0, closed_dates: [] };
      const { review_id } = reviewWorkingDayCalendar(calendarDeps, initial);
      const { calendar } = saveWorkingDayCalendar(calendarDeps, { ...initial, review_id });
      const reader = { list: () => [], listClosureCalendars: store.workingDayCalendars!.list,
        readClosureCalendar: store.workingDayCalendars!.get };
      const handler = buildHandler(env, reader);
      const newYork = insertEndpoint(env, 'goodbearer', { ...goodConfig, display_name: 'Consultations',
        available_window_definition: { tz: 'America/New_York', explicit_windows: [
          { day_of_week: 0, start_minute: 19 * 60, end_minute: 20 * 60 },
          { day_of_week: 1, start_minute: 9 * 60, end_minute: 11 * 60 },
        ], special_hours: [{ date: holiday, hours: { start_minute: 9 * 60, end_minute: 11 * 60 } }] } });
      const tokyo = insertEndpoint(env, 'tokyo-bearer', { ...goodConfig, display_name: 'Equipment pickup',
        available_window_definition: { tz: 'Asia/Tokyo', explicit_windows: [
          { day_of_week: 1, start_minute: 9 * 60, end_minute: 11 * 60 },
          { day_of_week: 2, start_minute: 9 * 60, end_minute: 11 * 60 },
        ] } }, 'ep-scheduling-tokyo');
      const tokyoUrl = '/reception/scheduling/ep-scheduling-tokyo?t=tokyo-bearer';
      const rpcDeps = {
        getStore: () => env.store, schedulingCalendarReader: reader, now: () => NOW,
        auditLog: fakeAudit(), broadcast: vi.fn(),
      } as unknown as ReceptionRpcDeps;
      const caller = { instance_id: 'inst-1' };
      const bind = (endpoint_id: string, revision = calendar.revision) => handleReceptionEndpointSetCalendarCheck(
        rpcDeps, { endpoint_id, closure_calendar: { calendar: { calendar_id, revision }, expected_calendar_id: null } }, caller,
      );
      await expect(bind(newYork, calendar.revision + 1)).rejects.toMatchObject({ code: 'closure_calendar_changed' });
      await bind(newYork);
      await bind(tokyo);
      expect((await handleReceptionEndpointsList(rpcDeps, undefined, caller)).booking_closure_calendars)
        .toEqual([{ calendar_id, revision: calendar.revision, name: calendar.name }]);

      const nyMorning = Date.parse('2023-11-20T14:00:00Z');
      const tokyoMorning = Date.parse('2023-11-20T00:00:00Z');
      const oldPage = await getForm(handler);
      expect(oldPage.body).toContain(slotValue(nyMorning));
      expect((await getForm(handler, tokyoUrl)).body).toContain(slotValue(tokyoMorning));
      expect((await postSlot(handler, (await getForm(handler)).body, nyMorning, 'Confirmed')).status).toBe(200);
      const first = env.booking.listPendingBookingsForEndpoint(newYork)[0]!;
      expect((await postSlot(handler, (await getForm(handler)).body, nyMorning + HALF_HOUR, 'Pending')).status).toBe(200);
      const pending = env.booking.listPendingBookingsForEndpoint(newYork)
        .find(row => row.submission_id !== first.submission_id)!;
      const key = deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK);
      const mint = createReceptionBookingMintSeam({
        writeBooking: work.writeBooking, readBooking: work.readBooking, findBooking: env.booking.findById,
        markProcessed: env.booking.markProcessed, findEndpoint: env.store.findById, getFormSubmissionPiiKey: () => key, now: () => NOW,
      });
      const confirm = (booking_request_id: string, slot_start_at: number) => {
        const booking_id = `reception_${booking_request_id}`;
        return mint({ booking_request_id, booking_id,
          booking_binding: mintReceptionBookingBinding(key, { booking_request_id, booking_id }),
          slot_start_at, slot_end_at: slot_start_at + HALF_HOUR, notify_visitor: false });
      };
      const draft = { ...initial, expected_revision: calendar.revision, closed_dates: [holiday] };
      const beforeConfirmation = reviewWorkingDayCalendar(calendarDeps, draft);
      expect(beforeConfirmation.booking_impact?.appointments).toEqual([]);
      const bookingId = await confirm(first.submission_id, nyMorning);
      expect(() => saveWorkingDayCalendar(calendarDeps, { ...draft, review_id: beforeConfirmation.review_id }))
        .toThrow('Review the calendar again');
      const reviewed = reviewWorkingDayCalendar(calendarDeps, draft);
      expect(reviewed.booking_impact).toMatchObject({
        links: [{ endpoint_id: newYork, time_zone: 'America/New_York' }, { endpoint_id: tokyo, time_zone: 'Asia/Tokyo' }],
        appointments: [{ booking_id: bookingId, endpoint_id: newYork, start_at: nyMorning }],
      });
      saveWorkingDayCalendar(calendarDeps, { ...draft, review_id: reviewed.review_id });

      const nyPage = await getForm(handler);
      expect(nyPage.body).not.toContain(slotValue(nyMorning));
      expect(nyPage.body).toContain(slotValue(tokyoMorning)); // Still Sunday in New York.
      const tokyoPage = await getForm(handler, tokyoUrl);
      expect(tokyoPage.body).not.toContain(slotValue(tokyoMorning));
      expect(tokyoPage.body).toContain(slotValue(tokyoMorning + DAY));
      expect(tokyoPage.body).not.toContain(calendar.name);
      const stale = await postSlot(handler, oldPage.body, nyMorning, 'Stale');
      expect(stale.status).toBe(409);
      expect(stale.body).toContain('That time is no longer available');
      await expect(confirm(pending.submission_id, nyMorning + HALF_HOUR)).rejects.toMatchObject({ code: 'booking_slot_conflict' });
      expect(work.readBooking(bookingId)).toMatchObject({ lifecycle_state: 'confirmed', slot_start_at: nyMorning });

      await handleReceptionEndpointSetCalendarCheck(rpcDeps,
        { endpoint_id: tokyo, closure_calendar: { calendar: null, expected_calendar_id: calendar_id } }, caller);
      expect((await getForm(handler, tokyoUrl)).body).toContain(slotValue(tokyoMorning));
    } finally {
      env.db.close();
    }
  });

  it('limits confirmations to one per time and follows the booking through a move or cancellation', async () => {
    const env = buildEnv();
    try {
      ensureWorkEntitySchema(env.db);
      const work = createWorkEntityStore(env.db);
      autoRegisterRecuedBuiltinSources(work);
      const endpoint_id = insertEndpoint(env, 'goodbearer');
      const reader = { list: () => [], listLinkBookings: work.listReceptionBookingBusy };
      const handler = buildHandler(env, reader);
      const rpcDeps = {
        getStore: () => env.store, schedulingCalendarReader: reader, now: () => NOW,
        auditLog: fakeAudit(), broadcast: vi.fn(),
      } as unknown as ReceptionRpcDeps;
      const caller = { instance_id: 'inst-1' };
      await handleReceptionEndpointSetCalendarCheck(rpcDeps, { endpoint_id, one_booking_at_a_time: true }, caller);
      expect(env.store.findById(endpoint_id)?.metadata.one_booking_at_a_time).toBe(true);

      const aliceForm = await getForm(handler);
      const benForm = await getForm(handler);
      const staleForm = await getForm(handler);
      expect((await postSlot(handler, aliceForm.body, firstSlot, 'Alice')).status).toBe(200);
      expect((await postSlot(handler, benForm.body, firstSlot, 'Ben')).status).toBe(200);
      const requests = env.booking.listPendingBookingsForEndpoint(endpoint_id);
      expect(requests).toHaveLength(2);
      expect((await getForm(handler)).body).toContain(slotValue(firstSlot));

      const key = deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK);
      const mint = createReceptionBookingMintSeam({
        writeBooking: work.writeBooking, readBooking: work.readBooking,
        findBooking: env.booking.findById, markProcessed: env.booking.markProcessed,
        findEndpoint: env.store.findById, getFormSubmissionPiiKey: () => key, now: () => NOW,
      });
      const confirm = (booking_request_id: string) => {
        const booking_id = `reception_${booking_request_id}`;
        return mint({ booking_request_id, booking_id,
          booking_binding: mintReceptionBookingBinding(key, { booking_request_id, booking_id }),
          slot_start_at: firstSlot, slot_end_at: firstSlot + HALF_HOUR, notify_visitor: false });
      };
      const [firstRequest, secondRequest] = requests.map(request => request.submission_id) as [string, string];
      const [first, second] = await Promise.allSettled([confirm(firstRequest), confirm(secondRequest)]);
      const firstId = `reception_${firstRequest}`;
      const secondId = `reception_${secondRequest}`;
      expect(first).toEqual({ status: 'fulfilled', value: firstId });
      expect(second).toMatchObject({ status: 'rejected', reason: { code: 'booking_slot_conflict' } });
      expect(work.readBooking(secondId)).toBeNull();

      // Upgrade an existing booking, then purge its source submission.
      env.db.prepare('UPDATE data_booking SET reception_endpoint_id = NULL WHERE id = ?').run(firstId);
      backfillReceptionBookingLinkAssociations(env.db);
      env.db.prepare('DELETE FROM reception_form_submission WHERE submission_id = ?').run(firstRequest);
      const occupied = await getForm(handler);
      expect(occupied.body).not.toContain(slotValue(firstSlot));
      expect(occupied.body).toContain(slotValue(firstSlot + HALF_HOUR));
      expect((await postSlot(handler, staleForm.body, firstSlot, 'Chris')).status).toBe(409);

      const booking = work.readBooking(firstId)!;
      const moved = work.writeBooking({ ...booking, slot_start_at: firstSlot + HALF_HOUR, slot_end_at: firstSlot + HOUR }, NOW);
      expect((await getForm(handler)).body).toContain(slotValue(firstSlot));
      expect((await getForm(handler)).body).not.toContain(slotValue(firstSlot + HALF_HOUR));
      expect(await confirm(secondRequest)).toBe(secondId);
      expect(() => work.writeBooking({ ...moved, slot_start_at: firstSlot, slot_end_at: firstSlot + HALF_HOUR }, NOW))
        .toThrow('already has a confirmed booking');
      expect(work.readBooking(firstId)?.slot_start_at).toBe(firstSlot + HALF_HOUR);
      work.writeBooking({ ...work.readBooking(secondId)!, lifecycle_state: 'cancelled' }, NOW);
      expect((await getForm(handler)).body).toContain(slotValue(firstSlot));

      await handleReceptionEndpointSetCalendarCheck(rpcDeps, { endpoint_id, one_booking_at_a_time: false }, caller);
      expect((await getForm(handler)).body).toContain(slotValue(firstSlot + HALF_HOUR));
    } finally {
      env.db.close();
    }
  });

  it('collects one private form response per confirmed booking, including after a move', async () => {
    const env = buildEnv();
    try {
      ensureWorkEntitySchema(env.db);
      const work = createWorkEntityStore(env.db);
      autoRegisterRecuedBuiltinSources(work);
      const link = insertEndpoint(env, 'goodbearer');
      const formId = 'ep-service-intake';
      const formBearer = 'shared-form-bearer';
      env.store.create({
        endpoint_id: formId, kind: 'intake_form',
        packet_declaration: { packet_kind: 'intake_form_packet',
          source_query_ref: { kind: 'reception_form_definition', form_definition_id: 'service-intake' } },
        bearer_secret_hmac: computeBearerHmac(formBearer, PEPPER), created_at: NOW, created_by_client_id: 'inst-1',
        expires_at: null, long_lived_acknowledged_at: NOW,
        metadata: {
          display_name: 'Service visit details',
          form_definition: { form_definition_id: 'service-intake',
            fields: [{ name: 'equipment_model', label: 'Equipment model', type: 'text', required: true }] },
          required_visitor_fields: { email: 'omit' },
          anti_spam: { honeypot_fields: [], rate_limit_per_ip: 8, require_proof_of_work: false, require_captcha: false },
          submission_processing_rule: { target_kind: 'task', fields_to_include_in_target: ['equipment_model'], fields_to_attach_as_metadata: [] },
        },
      });
      env.store.enable(formId, NOW);
      const reader = { list: () => [] };
      const rpcDeps = {
        getStore: () => env.store, schedulingCalendarReader: reader, now: () => NOW,
        bookingIntakeSupported: true, auditLog: fakeAudit(), broadcast: vi.fn(),
      } as unknown as ReceptionRpcDeps;
      const caller = { instance_id: 'inst-1' };
      const setting = { endpoint_id: link, pre_appointment_form: { form_id: formId, expected_form_id: null } };
      await expect(handleReceptionEndpointSetCalendarCheck(rpcDeps, {
        ...setting, pre_appointment_form: { form_id: link, expected_form_id: null },
      }, caller)).rejects.toMatchObject({ code: 'resource_changed' });
      await handleReceptionEndpointSetCalendarCheck(rpcDeps, setting, caller);
      const credentials = createReceptionManageCredentialStore(env.db);
      const intake = createReceptionBookingIntake({
        endpoints: env.store, submissions: env.booking, credentials, readBooking: work.readBooking, now: () => NOW,
      });
      const handler = buildHandler(env, reader, intake);
      const request = async (method: string, path: string, params?: Record<string, string>) => {
        const res = fakeRes();
        await handler(fakeReq(method, path, params ? new URLSearchParams(params).toString() : undefined, {
          host: 'localhost', origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded',
        }), res);
        return res;
      };
      const book = async (name: string, slot: number) => {
        const form = await getForm(handler);
        const submitted = await postSlot(handler, form.body, slot, name);
        expect(submitted.status).toBe(200);
        const path = submitted.body.match(/href="(\/reception\/booking-intake\/[^"]+)"/)?.[1];
        expect(path).toBeTruthy();
        return path!;
      };
      const firstPath = await book('Alice', firstSlot);
      const secondPath = await book('Ben', firstSlot + HOUR);
      const firstScope = credentials.peek(firstPath.split('/').at(-1)!, NOW, 'booking_intake');
      const secondScope = credentials.peek(secondPath.split('/').at(-1)!, NOW, 'booking_intake');
      if (firstScope.status !== 'ok' || secondScope.status !== 'ok') throw new Error('Missing booking credentials');
      expect((await request('GET', firstPath)).body).toContain('Awaiting confirmation');
      expect(credentials.peek(firstPath.split('/').at(-1)!, NOW, 'manage').status).toBe('not_found');

      const key = deriveFormSubmissionPiiKeyFromSubDek(SUB_DEK);
      const mint = createReceptionBookingMintSeam({
        writeBooking: work.writeBooking, readBooking: work.readBooking,
        findBooking: env.booking.findById, markProcessed: env.booking.markProcessed,
        findEndpoint: env.store.findById, getFormSubmissionPiiKey: () => key, now: () => NOW,
      });
      const confirm = (booking_request_id: string, slot: number) => {
        const booking_id = `reception_${booking_request_id}`;
        return mint({ booking_request_id, booking_id,
          booking_binding: mintReceptionBookingBinding(key, { booking_request_id, booking_id }),
          slot_start_at: slot, slot_end_at: slot + HALF_HOUR, notify_visitor: false });
      };
      // Changing the link applies to future bookings. These requests retain their chosen form.
      await handleReceptionEndpointSetCalendarCheck(rpcDeps, {
        endpoint_id: link, pre_appointment_form: { form_id: null, expected_form_id: formId },
      }, caller);
      const first = await confirm(firstScope.scope.record_id, firstSlot);
      const second = await confirm(secondScope.scope.record_id, firstSlot + HOUR);
      expect(intake.view(work.readBooking(first)!)?.state).toBe('awaiting_response');
      const nonce = (html: string) => html.match(/name="form_nonce" value="([^"]+)"/)?.[1] ?? '';
      const firstForm = await request('GET', firstPath);
      const secondForm = await request('GET', secondPath);
      expect(firstForm.body).toContain('Equipment model');
      expect(firstForm.body).toContain(`action="${firstPath}"`);
      expect(firstForm.body).not.toContain(formBearer);
      expect(firstForm.getHeader('referrer-policy')).toBe('no-referrer');
      const wrongBooking = await request('POST', secondPath, { form_nonce: nonce(firstForm.body), equipment_model: 'Wrong booking' });
      expect(wrongBooking.status).toBe(400);
      expect(wrongBooking.body).toContain('This form is stale');
      work.writeBooking({
        ...work.readBooking(first)!, slot_start_at: firstSlot + HOUR * 4, slot_end_at: firstSlot + HOUR * 5,
      }, NOW);
      const answers = { form_nonce: nonce(firstForm.body), equipment_model: 'Model Q' };
      expect((await request('POST', firstPath, answers)).status).toBe(200);
      const summary = intake.view(work.readBooking(first)!);
      expect(summary).toMatchObject({ state: 'received', form_name: 'Service visit details' });
      const response = env.booking.findById(summary!.response_id!)!;
      expect(response.metadata.booking_intake_request_id).toBe(firstScope.scope.record_id);
      expect((await openReceptionRecordBlob({ key, row: response })).fields).toMatchObject({ equipment_model: 'Model Q' });
      expect((await request('POST', firstPath, answers)).body).toContain('already received');
      work.writeBooking({ ...work.readBooking(second)!, lifecycle_state: 'cancelled' }, NOW);
      expect((await request('POST', secondPath, { form_nonce: nonce(secondForm.body), equipment_model: 'Late answer' })).status).toBe(410);
      expect(intake.view(work.readBooking(second)!)).toMatchObject({ state: 'closed' });
      expect(env.booking.listPendingForEndpoint(formId)).toHaveLength(1);
    } finally {
      env.db.close();
    }
  });

  it('checks a selected Outlook calendar from the mirror again at the booking write', async () => {
    const env = buildEnv();
    try {
      const slug = 'outlook-work';
      const calendar_id = 'my-selected-calendar';
      const instances = createInstanceStore({ db: env.db });
      const registration = { platform: 'calendar' as const, slug, adapter_type: 'graph',
        config: {}, caps: {} as Parameters<typeof instances.upsert>[0]['caps'],
        auth_state: 'healthy' as const, last_synced_at: NOW };
      instances.upsert(registration);
      const ref = { slug, calendar_id, incarnation: instances.getIncarnation!('calendar', slug)! };
      const { table, provider, saveEvent } = calendarFixture(env.db, slug);
      const synced = { start: NOW, end: NOW + 12 * HOUR, stale_at: NOW + HOUR };
      const outlook = { table, provider: { ...provider, kind: 'graph' as const,
        bookingAvailability: () => [{ calendar_id, name: 'Work', synced }] } };
      let clock = NOW;
      const reader = { list: () => [], ...createOutlookBookingCalendarReader(instances, () => outlook, () => clock) };
      const endpoint_id = insertEndpoint(env, 'goodbearer');
      const caller = { instance_id: 'inst-1' };
      const rpcDeps = {
        getStore: () => env.store, getPreviewStore: () => createPreviewHashStore(),
        schedulingCalendarReader: reader, now: () => NOW, auditLog: fakeAudit(), broadcast: vi.fn(),
      } as unknown as ReceptionRpcDeps;
      expect(await handleReceptionEndpointsList(rpcDeps, undefined, caller))
        .toMatchObject({ outlook_booking_calendars: [{ ...ref, name: 'Work', available: true }] });
      await expect(handleReceptionEndpointSetCalendarCheck(rpcDeps, {
        endpoint_id, outlook_calendar: { ...ref, calendar_id: 'separate-calendar' },
      }, caller)).rejects.toMatchObject({ code: 'resource_changed' });
      await handleReceptionEndpointSetCalendarCheck(rpcDeps, { endpoint_id, outlook_calendar: ref }, caller);
      expect(env.store.findById(endpoint_id)?.metadata.outlook_calendar).toEqual(ref);
      const handler = buildHandler(env, reader);
      const secondSlot = firstSlot + HALF_HOUR;
      saveEvent('free', firstSlot, firstSlot + HALF_HOUR, { calendar_id, availability: 'free' });
      saveEvent('other-calendar', firstSlot, firstSlot + HALF_HOUR, { calendar_id: 'separate-calendar', availability: 'busy' });
      saveEvent('busy', secondSlot + 1234, secondSlot + 56_789, { calendar_id, availability: 'busy' });
      const form = await getForm(handler);
      expect(form.status).toBe(200);
      expect(form.body).toContain(slotValue(firstSlot));
      expect(form.body).not.toContain(slotValue(secondSlot));
      expect(reader.listOutlook!(ref, {
        window_start: synced.end - HALF_HOUR, window_end: synced.end + HALF_HOUR, timezone: 'America/New_York',
      })).toEqual([{ start_at: synced.end, end_at: synced.end + HALF_HOUR }]);
      expect(form.body).not.toMatch(/Private appointment|Private meeting agenda|my-selected-calendar/);
      expect(form.body).not.toContain(String(secondSlot + 1234));

      const insert = env.booking.insertIfAvailable.bind(env.booking);
      vi.spyOn(env.booking, 'insertIfAvailable').mockImplementationOnce((input, admit) => {
        saveEvent('free', firstSlot, firstSlot + HALF_HOUR, { calendar_id, availability: 'busy' });
        return insert(input, admit);
      });
      const conflict = await postSlot(handler, form.body, firstSlot);
      expect(conflict.status).toBe(409);
      expect(conflict.body).toContain('That time is no longer available');
      expect(env.booking.insertIfAvailable).toHaveBeenCalledOnce();
      expect(env.booking.listPendingBookingsForEndpoint(endpoint_id)).toEqual([]);

      clock = synced.stale_at;
      expect((await getForm(handler)).body).toContain('Booking availability could not be checked');
      clock = NOW;
      instances.upsert({ ...registration, config: { calendar_filter: ['separate-calendar'] } });
      expect((await getForm(handler)).status).toBe(503);
      instances.delete('calendar', slug);
      instances.upsert(registration);
      expect((await getForm(handler)).status).toBe(503);

      await handleReceptionEndpointSetCalendarCheck(rpcDeps, { endpoint_id, outlook_calendar: null }, caller);
      expect(env.store.findById(endpoint_id)?.metadata.outlook_calendar).toBeUndefined();
      expect((await getForm(handler)).body).toContain(slotValue(firstSlot));
    } finally {
      env.db.close();
    }
  });

  it.each(['calendar', 'special hours'] as const)('rechecks %s after sealing the form, before inserting the booking', async (changed) => {
    const env = buildEnv();
    try {
      const endpoint_id = insertEndpoint(env, 'goodbearer', { ...goodConfig, check_local_calendar: true });
      const { reader, saveEvent } = calendarFixture(env.db);
      const handler = buildHandler(env, reader);
      const form = await getForm(handler);
      const insert = env.booking.insertIfAvailable.bind(env.booking);
      vi.spyOn(env.booking, 'insertIfAvailable').mockImplementationOnce((input, admit) => {
        if (changed === 'calendar') {
          saveEvent('added-before-write', firstSlot, firstSlot + HALF_HOUR);
        } else {
          env.store.setSchedulingAvailability({ endpoint_id, special_hours: {
            dates: [{ date: '2023-11-14', hours: null }], expected_dates: [],
          } });
        }
        return insert(input, admit);
      });
      expect((await postSlot(handler, form.body, firstSlot)).status).toBe(409);
      expect(env.booking.insertIfAvailable).toHaveBeenCalledOnce();
      expect(env.booking.listPendingBookingsForEndpoint(endpoint_id)).toEqual([]);
    } finally {
      env.db.close();
    }
  });

  it('offers no times and accepts no bookings while the opted-in Calendar is unreadable', async () => {
    const env = buildEnv();
    try {
      const endpoint_id = insertEndpoint(env, 'goodbearer', { ...goodConfig, check_local_calendar: true });
      const { reader } = calendarFixture(env.db);
      const handler = buildHandler(env, reader);
      const form = await getForm(handler);
      expect(form.body).toContain(slotValue(firstSlot));
      vi.spyOn(reader, 'list').mockReturnValue(null);
      const unavailable = await getForm(handler);
      expect(unavailable.status).toBe(503);
      expect(unavailable.body).not.toContain('name="slot"');
      expect((await postSlot(handler, form.body, firstSlot)).status).toBe(503);
      expect(env.booking.listPendingBookingsForEndpoint(endpoint_id)).toEqual([]);
    } finally {
      env.db.close();
    }
  });

  it('uses the link’s time zone for all-day events and ignores cancelled events and touching intervals', () => {
    const env = buildEnv();
    try {
      const { reader, saveEvent } = calendarFixture(env.db);
      const day = Date.parse('2026-10-01T00:00:00Z');
      const start = day + DAY + HOUR;
      const end = start + HALF_HOUR;
      saveEvent('all-day', day, day + DAY, { is_all_day: true, timezone: 'UTC' });
      saveEvent('cancelled', start, end, { status: 'cancelled' });
      saveEvent('ends-at-start', start - HALF_HOUR, start);
      saveEvent('starts-at-end', end, end + HALF_HOUR);
      expect(reader.list({ window_start: start, window_end: end, timezone: 'America/New_York' })).toEqual([
        { start_at: day + 4 * HOUR, end_at: day + DAY + 4 * HOUR },
      ]);
    } finally {
      env.db.close();
    }
  });
});

describe('D-149 P5 § A.5.2 — GET /reception/scheduling/<id>', () => {
  it('returns 401 when no token is supplied', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/scheduling/ep-scheduling-1'), res);
    expect(res.status).toBe(401);
  });

  it('returns 200 with slot picker HTML for a valid token', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq('GET', '/reception/scheduling/ep-scheduling-1?t=goodbearer'),
      res,
    );
    expect(res.status).toBe(200);
    expect(res.getHeader('content-type')).toBe('text/html; charset=utf-8');
    expect(res.getHeader('cache-control')).toBe('no-store');
    expect(res.getHeader('x-frame-options')).toBe('DENY');
    expect(res.body).toContain('Schedule with Mary Smith');
    expect(res.body).toContain('script-src \'none\'');
    expect(res.body).toContain('action="/reception/scheduling/ep-scheduling-1/book?t=');
  });

  it('renders 503 placeholder when registry metadata is corrupt', async () => {
    const env = buildEnv();
    // Insert a row with garbage metadata
    env.store.create({
      endpoint_id: 'ep-scheduling-2',
      kind: 'scheduling_link',
      packet_declaration: {
        packet_kind: 'scheduling_link_packet',
        source_query_ref: { kind: 'data.calendar.combined' },
      },
      bearer_secret_hmac: computeBearerHmac('badcfg', PEPPER),
      created_at: NOW - DAY,
      created_by_client_id: 'inst-1',
      expires_at: null,
      long_lived_acknowledged_at: NOW - DAY,
      metadata: { not_a_config: true } as unknown as Record<string, unknown>,
    });
    env.store.enable('ep-scheduling-2', NOW);
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(fakeReq('GET', '/reception/scheduling/ep-scheduling-2?t=badcfg'), res);
    expect(res.status).toBe(503);
    expect(res.body).toContain('not currently accepting bookings');
  });

  it('switches duration via ?duration= query param', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const res = fakeRes();
    await handler(
      fakeReq(
        'GET',
        '/reception/scheduling/ep-scheduling-1?t=goodbearer&duration=60',
      ),
      res,
    );
    expect(res.status).toBe(200);
    // Hidden field carries the active duration
    expect(res.body).toContain('name="duration" value="60"');
  });
});

describe('D-149 P5 § A.5.2 — POST /reception/scheduling/<id>/book', () => {
  it('rejects POST when Origin header is missing', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    // Issue a form nonce
    const nonce = env.formNonce.issue('ep-scheduling-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&duration=30&slot=${NOW + 25 * HOUR}|${NOW + 25 * HOUR + 30 * 60 * 1000}|30&visitor_name=Q&visitor_email=q%40example.com`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/scheduling/ep-scheduling-1/book?t=goodbearer', body, {
        host: 'localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(403);
  });

  it('rejects POST when form_nonce is stale (already consumed)', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-scheduling-1', NOW);
    env.formNonce.consume('ep-scheduling-1', nonce, NOW); // burn it
    const body = `t=goodbearer&form_nonce=${nonce}&duration=30&slot=${NOW + 25 * HOUR}|${NOW + 25 * HOUR + 30 * 60 * 1000}|30&visitor_name=Q&visitor_email=q%40example.com`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/scheduling/ep-scheduling-1/book?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
    expect(res.body).toContain('reload the page');
  });

  it('rejects POST when slot does not match a candidate', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-scheduling-1', NOW);
    // Random slot that is in advance but not aligned to enumerated candidates.
    const body = `t=goodbearer&form_nonce=${nonce}&duration=30&slot=${NOW + 25 * HOUR + 13}|${NOW + 25 * HOUR + 30 * 60 * 1000 + 13}|30&visitor_name=Q&visitor_email=q%40example.com`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/scheduling/ep-scheduling-1/book?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(409);
  });

  it('writes a booking row on a valid submission', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    // Enumerate one candidate to pick a real slot
    const nonceForGet = env.formNonce.issue('ep-scheduling-1', NOW);
    void nonceForGet;
    // Re-issue + reuse a fresh nonce for the POST
    const nonce = env.formNonce.issue('ep-scheduling-1', NOW);
    // Slot: NOW + 25 hours rounded to a 30-minute boundary inside the window
    // is too coarse. Easier: pick the FIRST candidate computeFreeWindows
    // would emit — see slot-enumeration tests; the look-ahead window is
    // 30 * DAY so the first candidate inside the look-ahead is at
    // ceil(NOW + advance_notice_hours * HOUR) snapped to a 30-min step
    // boundary relative to NOW. With min_advance_notice_hours=1 +
    // NOW being a round timestamp, the first candidate is NOW + 1h.
    const slotStart = NOW + 1 * HOUR;
    const slotEnd = slotStart + 30 * 60 * 1000;
    const body = `t=goodbearer&form_nonce=${nonce}&duration=30&slot=${slotStart}|${slotEnd}|30&visitor_name=Q&visitor_email=q%40example.com&visitor_topic=Hello`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/scheduling/ep-scheduling-1/book?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(200);
    expect(res.body).toContain('Booking received');
    const pending = env.booking.listPendingBookingsForEndpoint('ep-scheduling-1');
    expect(pending.length).toBe(1);
    expect(pending[0]!.slot?.start_at).toBe(slotStart);
    // D-210 A.8 slice 4b-ii — name / phone / topic / notes folded into the ONE
    // `submission_blob_encrypted`; the email keeps its own column. Same claim as
    // the four-column assertion it replaces: the visitor's typed fields reached
    // the row SEALED, not dropped.
    expect(pending[0]!.submission_blob_encrypted.length).toBeGreaterThan(0);
    expect(pending[0]!.visitor_email_encrypted).not.toBeNull();
  });

  it('admits TWO visitors booking the SAME slot — capacity is the owner’s call, not the door’s', async () => {
    // The behaviour change of 2026-07-16, driven end-to-end through the real
    // HTTP handler. Until now the second visitor got a 409 error page — "That
    // time was just booked. Please pick another slot." — because an overlap
    // refusal hard-coded capacity to 1 per endpoint. A restaurant with 100
    // tables holds 100 bookings at the same time; a yoga class holds 10. How
    // many is too many is a judgment only the owner can make, and they make it
    // at the D-157 gate — which is what D-173 D7 means by "confirmed at
    // approval". Both bookings now land as separate holds for the owner to
    // approve or reject.
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const slotStart = NOW + 1 * HOUR;
    const slotEnd = slotStart + 30 * 60 * 1000;

    const book = async (visitor: string) => {
      const nonce = env.formNonce.issue('ep-scheduling-1', NOW);
      const body = `t=goodbearer&form_nonce=${nonce}&duration=30&slot=${slotStart}|${slotEnd}|30&visitor_name=${visitor}&visitor_email=${visitor}%40example.com&visitor_topic=Hello`;
      const res = fakeRes();
      await handler(
        fakeReq('POST', '/reception/scheduling/ep-scheduling-1/book?t=goodbearer', body, {
          host: 'localhost',
          origin: 'http://localhost',
          'content-type': 'application/x-www-form-urlencoded',
        }),
        res,
      );
      return res;
    };

    const first = await book('Ana');
    const second = await book('Ben');

    expect(first.status).toBe(200);
    expect(first.body).toContain('Booking received');
    // The one that used to be turned away.
    expect(second.status).toBe(200);
    expect(second.body).toContain('Booking received');

    // Both are real, distinct holds at the same instant — the owner sees two
    // inbox items and decides.
    const pending = env.booking.listPendingBookingsForEndpoint('ep-scheduling-1');
    expect(pending.length).toBe(2);
    expect(pending.map((p) => p.slot?.start_at)).toEqual([slotStart, slotStart]);
    expect(new Set(pending.map((p) => p.submission_id)).size).toBe(2);
  });

  it('rejects POST when an unknown form field is present', async () => {
    const env = buildEnv();
    insertEndpoint(env, 'goodbearer');
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-scheduling-1', NOW);
    const body = `t=goodbearer&form_nonce=${nonce}&duration=30&slot=${NOW + HOUR}|${NOW + HOUR + 30 * 60 * 1000}|30&visitor_name=Q&visitor_email=q%40example.com&malicious=1`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/scheduling/ep-scheduling-1/book?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(400);
  });

  it('enforces max_bookings_per_day cap', async () => {
    const env = buildEnv();
    const cappedConfig: SchedulingLinkConfig = { ...goodConfig, max_bookings_per_day: 1 };
    insertEndpoint(env, 'goodbearer', cappedConfig);
    // Pre-fill one booking. D-210 A.8 slice 4b-ii — `slot` present is what MAKES
    // the row a booking (the store derives the kind from it), and the blob is
    // NOT NULL, so a placeholder ciphertext stands in for the sealed fields the
    // cap never reads.
    env.booking.insert({
      submission_id: 'req-prior',
      endpoint_id: 'ep-scheduling-1',
      form_definition_id: null,
      submitted_at: NOW - HOUR,
      source_ip_hash: null,
      visitor_email_encrypted: null,
      submission_blob_encrypted: 'AQID',
      schema_version: 1,
      processing_outcome: 'pending',
      slot: {
        start_at: NOW + HOUR,
        end_at: NOW + HOUR + 30 * 60 * 1000,
        duration_minutes: 30,
      },
    });
    const handler = buildHandler(env);
    const nonce = env.formNonce.issue('ep-scheduling-1', NOW);
    const slotStart = NOW + 2 * HOUR;
    const slotEnd = slotStart + 30 * 60 * 1000;
    const body = `t=goodbearer&form_nonce=${nonce}&duration=30&slot=${slotStart}|${slotEnd}|30&visitor_name=Q&visitor_email=q%40example.com`;
    const res = fakeRes();
    await handler(
      fakeReq('POST', '/reception/scheduling/ep-scheduling-1/book?t=goodbearer', body, {
        host: 'localhost',
        origin: 'http://localhost',
        'content-type': 'application/x-www-form-urlencoded',
      }),
      res,
    );
    expect(res.status).toBe(429);
  });
});

describe('D-149 P5 § A.5.2 — fields_visible matches the packet ceiling', () => {
  it('PACKET_FIELDS_VISIBLE.scheduling_link_packet excludes calendar event titles', () => {
    const fields = PACKET_FIELDS_VISIBLE['scheduling_link_packet'];
    expect(fields).toContain('free_windows');
    expect(fields).toContain('duration_options');
    expect(fields).not.toContain('calendar_events');
    expect(fields).not.toContain('title');
    expect(fields).not.toContain('attendees');
    expect(fields).not.toContain('notes');
  });

  it('endpoint kind binds to scheduling_link_packet only', () => {
    expect(RECEPTION_ENDPOINT_KIND_TO_PACKET_KIND.scheduling_link).toBe('scheduling_link_packet');
  });
});
