import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, outlookBookingCalendarKey, type AvailabilityRawCalendarEvent,
  type OutlookBookingCalendarRef, type SchedulingLinkConfig, type SchedulingLinkHost, type SchedulingLinkTeam,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createMailCollection } from '../collections/mail/mail-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { sendBookingHostNotice } from '../ports/reception/notify-booking-host.js';
import { createPreviewHashStore } from '../ports/reception/preview-hash.js';
import { createReceptionBookingCover } from '../reception-booking-cover.js';
import { handleReceptionEndpointSetCalendarCheck, makeReceptionHandlers, type ReceptionRpcDeps } from '../reception-rpc-handler.js';
import type { WsClient } from '../ws-server.js';
import { mintReceptionBookingBinding } from '../ports/reception/projection/reception-booking-binding.js';
import { createReceptionBookingMintSeam } from '../ports/reception/projection/reception-booking-mint.js';
import {
  overlapsSchedulingSlot, readSchedulingAvailability, teamCanTakeSlot, type SchedulingCalendarEventsReader,
} from '../ports/reception/scheduling-calendar-reader.js';
import { generateEndpointId } from '../ports/reception/token-primitives.js';
import { parseSchedulingLinkConfig } from '../ports/reception/transformations/scheduling-link.js';
import { enumerateSchedulingSlots } from '../ports/reception/transformations/scheduling-link-slots.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { createReceptionFormSubmissionStore } from '../storage/reception-form-store.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import type { BookingHostNotice } from '../storage/reception-booking-host-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const START = Date.parse('2026-12-01T17:00:00Z');
const DURATION = 30 * 60_000;
const SOURCE = RECUED_BUILTIN_SOURCE_ID('booking');
const TEAM_MAILBOX = 'studio-mail';
const KEY = Buffer.alloc(32, 17);
const host = (name: string): SchedulingLinkHost => ({
  name, email: `${name.toLowerCase()}@example.test`,
  calendar: { slug: 'outlook', incarnation: 'studio-outlook', calendar_id: name.toLowerCase() },
});
const maya = host('Maya');
const alex = host('Alex');
const team: SchedulingLinkTeam = { hosts: [maya, alex], sender_mail_instance: TEAM_MAILBOX };
const config: SchedulingLinkConfig = {
  display_name: 'Design consultation', duration_options_minutes: [30],
  available_window_definition: {
    tz: 'UTC', explicit_windows: [{ day_of_week: 2, start_minute: 17 * 60, end_minute: 19 * 60 }],
  },
  required_visitor_fields: { name: 'required', email: 'required', phone: 'omit', topic: 'optional', notes: 'optional' },
  min_advance_notice_hours: 1, max_lead_time_days: 7, max_bookings_per_day: 0,
  on_booking: { create_calendar_event: true, create_commitment_entity: true },
};
const slotAt = (start_at: number) => ({ start_at, end_at: start_at + DURATION });

function fixture() {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  ensureReceptionSchema(db);
  const bookings = createWorkEntityStore(db);
  bookings.registerSource({
    id: SOURCE, top_tier_kind: 'booking', source_kind: 'builtin', source_label: 'Recued bookings', write_capable: true,
  });
  const registry = createPublicEndpointRegistryStore(db);
  const submissions = createReceptionFormSubmissionStore(db);
  const calendars = new Map<string, AvailabilityRawCalendarEvent[] | null>();
  const readCalendar = (calendar: OutlookBookingCalendarRef) => {
    const key = outlookBookingCalendarKey(calendar);
    return calendars.has(key) ? calendars.get(key)! : [];
  };
  const setBusy = (person: SchedulingLinkHost, busy: AvailabilityRawCalendarEvent[] | null) =>
    calendars.set(outlookBookingCalendarKey(person.calendar), busy);
  const hosts = bookings.receptionBookingHosts;
  hosts.configureAvailability((person, slot) => {
    const busy = readCalendar(person.calendar);
    return busy !== null && !overlapsSchedulingSlot(busy, slot);
  });
  const reader: SchedulingCalendarEventsReader = {
    list: () => [],
    listOutlook: readCalendar,
    listOutlookComplete: readCalendar,
    outlookCalendars: () => team.hosts.map(person => ({ ...person.calendar, name: person.name, available: readCalendar(person.calendar) !== null })),
    teamMailboxes: () => [TEAM_MAILBOX],
    listUnassignedLinkBookings: bookings.listUnassignedReceptionBookingBusy,
    listHostBookings: (person, bounds) => hosts.listBusy(person, {
      start_at: bounds.window_start, end_at: bounds.window_end,
    }, bounds.exclude_booking_id),
    assignedHost: id => hosts.assignment(id)?.host ?? null,
  };
  const createLink = (metadata: SchedulingLinkConfig) => {
    const endpoint_id = generateEndpointId();
    registry.create({
      endpoint_id, kind: 'scheduling_link',
      packet_declaration: { packet_kind: 'scheduling_link_packet', source_query_ref: { kind: 'data.calendar.combined' } },
      bearer_secret_hmac: KEY, created_at: NOW, created_by_client_id: 'owner', expires_at: null,
      long_lived_acknowledged_at: null, metadata: { ...metadata },
    });
    registry.enable(endpoint_id, NOW);
    return endpoint_id;
  };
  const mint = createReceptionBookingMintSeam({
    readBooking: bookings.readBooking, writeBooking: bookings.writeBooking,
    findBooking: submissions.findById, findEndpoint: registry.findById,
    getFormSubmissionPiiKey: () => KEY, now: () => NOW,
  });
  const request = (endpoint_id: string, start_at = START) => {
    const booking_request_id = generateEndpointId();
    const booking_id = `reception_${booking_request_id}`;
    const slot = slotAt(start_at);
    submissions.insert({
      submission_id: booking_request_id, endpoint_id, form_definition_id: null,
      submitted_at: NOW, source_ip_hash: null, visitor_email_encrypted: null,
      submission_blob_encrypted: 'fixture', schema_version: 1, processing_outcome: 'pending',
      slot: { ...slot, duration_minutes: 30 },
    });
    const booking_binding = mintReceptionBookingBinding(KEY, { booking_request_id, booking_id });
    return () => mint({ booking_request_id, booking_id, booking_binding, notify_visitor: false,
      slot_start_at: slot.start_at, slot_end_at: slot.end_at,
    }).then(id => bookings.readBooking(id)!);
  };
  const availabilityFor = (endpoint_id: string, start: number, end: number, excluded?: string) => {
    const config = parseSchedulingLinkConfig(registry.findById(endpoint_id)!.metadata);
    if (!config) throw new Error('Invalid booking link fixture');
    return readSchedulingAvailability(() => reader, config,
      { endpoint_id, window_start: start, window_end: end, ...(excluded ? { exclude_booking_id: excluded } : {}) });
  };
  return { db, bookings, hosts, registry, reader, setBusy, createLink, request, availabilityFor };
}

let f: ReturnType<typeof fixture>;
beforeEach(() => { f = fixture(); });
afterEach(() => { f.db.close(); });

it('requires one teammate to cover a whole slot and excludes calendars with unavailable reads', () => {
  const link = f.createLink({ ...config, team });
  f.setBusy(maya, [slotAt(START)]);
  f.setBusy(alex, [slotAt(START + DURATION)]);
  const twoBlocks = f.availabilityFor(link, START, START + 2 * DURATION)!;
  expect(teamCanTakeSlot(twoBlocks, slotAt(START))).toBe(true);
  expect(teamCanTakeSlot(twoBlocks, { start_at: START, end_at: START + 2 * DURATION })).toBe(false);
  f.setBusy(alex, null);
  const onlyMaya = f.availabilityFor(link, START, START + 2 * DURATION)!;
  expect(enumerateSchedulingSlots({
    free_windows: [{ start_at: START, end_at: START + 2 * DURATION }],
    duration_minutes: 30, tz: 'UTC', now: NOW, min_advance_notice_hours: 1, max_lead_time_days: 7, max_slots: 1,
    allows_slot: slot => teamCanTakeSlot(onlyMaya, slot),
  }).map(slot => slot.start_at)).toEqual([START + DURATION]);
  f.setBusy(maya, null);
  expect(f.availabilityFor(link, START, START + 2 * DURATION)).toBeNull();
});

it('assigns at approval, takes one reservation per host across links, and keeps the host when moving', async () => {
  const link = f.createLink({ ...config, team, one_booking_at_a_time: true });
  const approveFirst = f.request(link);
  const approveSecond = f.request(link);
  f.setBusy(alex, [slotAt(START)]);
  const [first, second] = await Promise.allSettled([approveFirst(), approveSecond()]);
  expect(first.status).toBe('fulfilled');
  if (first.status !== 'fulfilled') return;
  expect(first.value.assigned_host).toEqual({ name: maya.name, notice: 'pending' });
  expect(second).toMatchObject({ status: 'rejected', reason: { code: 'booking_slot_conflict' } });
  f.setBusy(alex, []);
  expect((await approveSecond()).assigned_host?.name).toBe(alex.name);
  expect((await approveFirst()).id).toBe(first.value.id);
  const alternate = { ...maya, name: 'Maya at the studio', email: 'studio-maya@example.test' };
  const otherLink = f.createLink({ ...config, team: { ...team, hosts: [alternate] } });
  const approveThird = f.request(otherLink);
  await expect(approveThird()).rejects.toMatchObject({ code: 'booking_slot_conflict' });

  expect((await f.request(link, START + DURATION)()).assigned_host?.name).toBe(maya.name);
  expect((await f.request(link, START + 3 * DURATION)()).assigned_host?.name).toBe(alex.name);
  expect(f.registry.setSchedulingAvailability({ endpoint_id: link, team: { expected: team, value: null } })).toBe('updated');
  const booking = first.value;
  const later = slotAt(START + 2 * DURATION);
  const move = () => f.bookings.writeBooking({ id: booking.id, source_id: SOURCE, title: booking.title,
    slot_start_at: later.start_at, slot_end_at: later.end_at }, NOW);
  f.setBusy(maya, [later]);
  expect(teamCanTakeSlot(f.availabilityFor(link, later.start_at, later.end_at, booking.id)!, later)).toBe(false);
  expect(move).toThrow(expect.objectContaining({ code: 'booking_slot_conflict' }));
  f.setBusy(maya, []);
  expect(move().assigned_host?.name).toBe(maya.name);
  expect((await approveThird()).assigned_host?.name).toBe(alternate.name);
  const approveLater = f.request(otherLink, later.start_at);
  await expect(approveLater()).rejects.toMatchObject({ code: 'booking_slot_conflict' });
  f.bookings.writeBooking({ id: booking.id, source_id: SOURCE, title: booking.title, lifecycle_state: 'cancelled',
    slot_start_at: later.start_at, slot_end_at: later.end_at }, NOW);
  expect((await approveLater()).assigned_host?.name).toBe(alternate.name);
});

it('covers only selected bookings after rechecking availability, preserving identity and addressing both notices', async () => {
  const link = f.createLink({ ...config, team });
  const slots = [START, START + DURATION, START + 2 * DURATION].map(slotAt);
  f.setBusy(alex, slots);
  const [first, second, uncovered] = await Promise.all(slots.map(slot => f.request(link, slot.start_at)()));
  const cover = createReceptionBookingCover({
    db: f.db, endpoints: f.registry, work: f.bookings, calendars: f.reader, now: () => NOW,
  });
  const handlers = makeReceptionHandlers({
    bookingCover: cover, getStore: () => f.registry, schedulingCalendarReader: f.reader, getPreviewStore: createPreviewHashStore,
    getPepper: () => KEY, getShareBaseUrl: () => 'https://fixture.example.test', now: () => NOW,
    auditLog: { logActivity: vi.fn(async () => undefined) } as unknown as AuditLogStore, broadcast: vi.fn(),
  })!.handlers;
  const owner = { instance_id: 'owner', client_kind: 'webclient' } as WsClient;
  const review = handlers['reception.booking_cover.review'];
  const apply = handlers['reception.booking_cover.apply'];
  const scope = { endpoint_id: link, absent_email: maya.email, start_at: START, end_at: START + 3 * DURATION };
  await expect(review(scope, owner)).rejects.toMatchObject({ code: 'bad_request' });
  f.setBusy(maya, [scope]);
  f.setBusy(alex, [slots[2]!]);
  const preview = await review(scope, owner);
  expect(preview.appointments.map(row => [row.booking_id, ...row.candidates.map(c => c.email)])).toEqual([
    [first!.id, alex.email], [second!.id, alex.email], [uncovered!.id],
  ]);
  const request = {
    ...scope, request_id: randomUUID(),
    transfers: preview.appointments.slice(0, 2).map(({ booking_id, revision }) =>
      ({ booking_id, revision, replacement_email: alex.email })),
  };

  // Make the second transfer in the transaction unavailable after review.
  const laterId = [first!.id, second!.id].sort((a, b) => a.localeCompare(b))[1];
  const blocked = preview.appointments.find(row => row.booking_id === laterId)!;
  f.setBusy(alex, [{ start_at: blocked.end_at - 60_000, end_at: blocked.end_at }, slots[2]!]);
  await expect(apply(request, owner)).rejects.toMatchObject({ code: 'booking_cover_changed' });
  expect([first, second, uncovered].map(booking => f.hosts.assignment(booking!.id)?.host.name)).toEqual(['Maya', 'Maya', 'Maya']);
  expect(f.db.prepare('SELECT count(*) FROM reception_booking_cover_notice').pluck().get()).toBe(0);

  f.setBusy(alex, [slots[2]!]);
  const applied = await apply(request, owner);
  expect(applied.transfers).toHaveLength(2);
  expect(await apply(request, owner)).toEqual(applied);
  for (const booking of [first!, second!]) {
    expect(f.bookings.readBooking(booking.id)).toMatchObject({
      id: booking.id, reception_record_id: booking.reception_record_id, lifecycle_state: 'confirmed',
      slot_start_at: booking.slot_start_at, slot_end_at: booking.slot_end_at,
      assigned_host: { name: alex.name, notice: 'pending' },
    });
    const original = slotAt(booking.slot_start_at!);
    expect(teamCanTakeSlot(f.availabilityFor(link, original.start_at, original.end_at, booking.id)!, original)).toBe(true);
  }
  expect(f.hosts.assignment(uncovered!.id)?.host.name).toBe(maya.name);

  const delivered: Array<[string, string, string]> = [];
  await f.hosts.deliver({
    now: () => NOW, senderReady: sender => sender === TEAM_MAILBOX,
    async send(notice, current) {
      expect(current()).toBe(true);
      delivered.push([notice.booking_id, notice.kind, notice.email]);
    },
  });
  expect(delivered).toHaveLength(5);
  expect(delivered).toEqual(expect.arrayContaining([
    [first!.id, 'cover_released', maya.email], [first!.id, 'cover_assigned', alex.email],
    [second!.id, 'cover_released', maya.email], [second!.id, 'cover_assigned', alex.email],
    [uncovered!.id, 'confirmed', maya.email],
  ]));
  expect(f.bookings.readBooking(first!.id)?.assigned_host?.notice).toBe('sent');
});

it('keeps times reserved before team bookings were enabled', async () => {
  const link = f.createLink(config);
  const existing = await f.request(link)();
  const deps: ReceptionRpcDeps = {
    getStore: () => f.registry, schedulingCalendarReader: f.reader, getPreviewStore: createPreviewHashStore,
    getPepper: () => KEY, getShareBaseUrl: () => 'https://fixture.example.test', now: () => NOW,
    auditLog: { logActivity: vi.fn(async () => undefined) } as unknown as AuditLogStore,
    broadcast: vi.fn(),
  };
  const save = (value: SchedulingLinkTeam) => handleReceptionEndpointSetCalendarCheck(
    deps, { endpoint_id: link, team: { expected: null, value } }, { instance_id: 'owner' },
  );
  await expect(save({ ...team, sender_mail_instance: 'archive' })).rejects.toMatchObject({ code: 'resource_changed' });
  await expect(save(team)).resolves.toEqual({ ok: true });
  await expect(save({ ...team, hosts: [alex] })).rejects.toMatchObject({ code: 'booking_team_changed' });
  expect(f.availabilityFor(link, START, START + DURATION)?.busy).toEqual([slotAt(START)]);
  await expect(f.request(link)()).rejects.toMatchObject({ code: 'booking_slot_conflict' });
  expect(f.bookings.readBooking(existing.id)?.lifecycle_state).toBe('confirmed');
});

it('sends the assigned teammate confirmation, move and cancellation notices through the configured mailbox', async () => {
  const link = f.createLink({ ...config, team });
  const booking = await f.request(link)();
  const directory = mkdtempSync(join(tmpdir(), 'booking-host-mail-'));
  const providerSend = vi.fn(async () => {
    // Other server surfaces can open a work store while the provider is sending.
    expect(createWorkEntityStore(f.db).readBooking(booking.id)?.assigned_host?.notice).toBe('pending');
    return { source_id: 'fixture-mail', message_id: '<host@example.test>', sent_at: NOW };
  });
  const mail = createMailCollection({
    db: f.db, slug: TEAM_MAILBOX, blobs: createBlobStore(directory),
    gate: createStorageGate({ quota: 10_000_000, reservePct: 10, surface: 'collection:mail:studio-mail' }),
    bus: createWarehouseEventBus(), config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 10_000_000 }),
    provider: { kind: 'imap', slug: TEAM_MAILBOX, sendCapable: true, mutationCapable: false, accountEmail: maya.email,
      async connect() {}, async initialScan() {}, async startSync() { return async () => {}; }, async close() {},
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }), send: providerSend },
  });
  try {
    const registry = createCollectionRegistry();
    registry.register(mail);
    const send = vi.fn((notice: BookingHostNotice) => sendBookingHostNotice(registry, notice, () => true));
    const deliver = () => f.hosts.deliver({ now: () => NOW, senderReady: sender => sender === TEAM_MAILBOX, send });
    await deliver();
    await expect(send.mock.results[0]?.value).resolves.toBeUndefined();
    await deliver();
    expect(f.bookings.readBooking(booking.id)?.assigned_host?.notice).toBe('sent');
    const update = (lifecycle_state: 'confirmed' | 'cancelled') => f.bookings.writeBooking({
      id: booking.id, source_id: SOURCE, title: booking.title, lifecycle_state,
      slot_start_at: START + DURATION, slot_end_at: START + 2 * DURATION,
    }, NOW);
    update('confirmed');
    await deliver();
    update('cancelled');
    providerSend.mockRejectedValueOnce(new Error('The provider acknowledgement was lost'));
    await deliver();
    await deliver();
    expect(f.bookings.readBooking(booking.id)?.assigned_host?.notice).toBe('unconfirmed');
    expect(providerSend).toHaveBeenCalledTimes(3);
    for (const [i, subject] of ['Booking confirmed', 'Booking rescheduled', 'Booking cancelled'].entries()) {
      expect(providerSend).toHaveBeenNthCalledWith(i + 1, expect.objectContaining({
        to: [maya.email], subject, body_text: expect.stringContaining(booking.id),
      }), expect.any(Object));
    }
  } finally {
    await mail.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
