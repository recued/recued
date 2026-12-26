import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DAY_MS, type BookingLifecycleState, type CanonicalEvent, type CalendarOverlapRequest } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../storage/work-entity-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createCalendarCollection, type CalendarCollection } from '../calendar-collection.js';
import { CALENDAR_MAX_LIST_LIMIT } from '../calendar-table.js';
import { createLocalCalendarProvider, LOCAL_CALENDAR_CAPS } from '../local-provider.js';
import { readBookingCalendarConflicts, readCalendarAvailability, readCalendarClashes, readCalendarOverlaps } from '../event-overlaps.js';

const NOW = Date.parse('2026-11-01T09:00:00Z');
const input: CalendarOverlapRequest = { start_at: NOW, end_at: NOW + 3_600_000, timezone: 'America/Los_Angeles', is_all_day: false };
let db: Database.Database, dir: string;
let instances: ReturnType<typeof createInstanceStore>;
let collections: Map<string, CalendarCollection>;
const deps = () => ({ instances, getCollection: (slug: string) => collections.get(slug), now: () => NOW });
const add = (slug: string, remote = false, backfill = true, adapter: 'gcal' | 'graph' = 'gcal') => {
  instances.upsert({ platform: 'calendar', slug, adapter_type: remote ? adapter : 'local', config: {},
    caps: LOCAL_CALENDAR_CAPS, auth_state: 'healthy', last_synced_at: remote ? NOW : null });
  if (backfill) instances.markBackfillComplete('calendar', slug);
  const provider = createLocalCalendarProvider({ slug, now: () => NOW,
    readEvent: id => collections.get(slug)?.table.get(id)?.event ?? null });
  const collection = createCalendarCollection({ db, slug, provider, bus: createWarehouseEventBus(),
    blobs: createBlobStore(join(dir, slug)), gate: createStorageGate({ quota: 8_000_000, reservePct: 10, surface: `collection:calendar:${slug}` }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 8_000_000, expansion_past_days: 30, expansion_future_days: 90 }) });
  collections.set(slug, collection);
  const health = collection.health();
  vi.spyOn(collection, 'health').mockReturnValue({ ...health, last_indexed_at: NOW, state: 'idle' });
  return collection;
};
const seed = (slug: string, id: string, patch: Partial<CanonicalEvent> = {}) => collections.get(slug)!.applyVerifiedUpsert({
  event: { source_id: id, ical_uid: id, calendar_id: slug, summary: id, start_at: NOW, end_at: NOW + 3_600_000,
    timezone: input.timezone, is_all_day: false, status: 'confirmed', created_at: NOW, updated_at: NOW, ...patch }, description_bytes: 0,
});
beforeEach(() => { db = new Database(':memory:'); dir = mkdtempSync(join(tmpdir(), 'overlaps-')); instances = createInstanceStore({ db }); collections = new Map(); add('local'); });
afterEach(async () => { for (const collection of collections.values()) await collection.close(); vi.restoreAllMocks(); db.close(); rmSync(dir, { recursive: true, force: true }); });

it('reads projected overlaps with exclusive boundaries, including events spanning the whole window', async () => {
  await seed('local', 'inside');
  await seed('local', 'spanning', { start_at: NOW - DAY_MS, end_at: NOW + DAY_MS });
  await seed('local', 'ends-at-start', { start_at: NOW - 3_600_000, end_at: NOW });
  await seed('local', 'starts-at-end', { start_at: input.end_at, end_at: input.end_at + 1000 });
  await seed('local', 'cancelled', { status: 'cancelled' });
  const collection = collections.get('local')!;
  const full = vi.spyOn(collection.table, 'get');
  const reads = vi.spyOn(collection.table, 'list');
  const result = readCalendarOverlaps(deps(), input);
  expect(result.events.map(event => event.summary)).toEqual(['spanning', 'inside']);
  expect(result.sources).toEqual([{ slug: 'local', name: 'On this server', status: 'local', last_synced_at: null }]);
  expect(result.truncated).toBe(false); expect(reads).toHaveBeenCalledTimes(2); expect(full).not.toHaveBeenCalled();
});

it('reads only requested, current confirmed bookings with exclusive slot boundaries', () => {
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  work.registerSource({ id: 'recued.booking', top_tier_kind: 'booking', source_kind: 'builtin', source_label: 'Bookings', write_capable: true });
  const book = (title: string, slot_start_at: number, slot_end_at: number, lifecycle_state: BookingLifecycleState = 'confirmed') =>
    work.writeBooking({ title, source_id: 'recued.booking', slot_start_at, slot_end_at, lifecycle_state }, NOW);
  const confirmed = book('Client appointment', NOW - 1_800_000, NOW + 1_800_000);
  book('Previous appointment', NOW - 1_800_000, NOW);
  book('Next appointment', input.end_at, input.end_at + 1_800_000);
  book('Pending appointment', NOW, input.end_at, 'pending');
  book('Completed appointment', NOW, input.end_at, 'completed');
  const removed = book('Removed appointment', NOW, input.end_at);
  work.deleteBooking(removed.id, { tombstone: true, now: NOW });
  work.writeBooking({ title: 'Undated appointment', source_id: 'recued.booking' }, NOW);
  const read = vi.fn(work.listConfirmedBookingOverlaps);
  expect(readCalendarOverlaps(deps(), input, read).bookings).toBeUndefined();
  expect(read).not.toHaveBeenCalled();

  const request = { ...input, include_bookings: true };
  expect(readCalendarOverlaps(deps(), request, read).bookings).toEqual({
    status: 'checked', truncated: false, overlaps: [{
      id: confirmed.id, title: confirmed.title, start_at: confirmed.slot_start_at, end_at: confirmed.slot_end_at,
    }],
  });
  work.writeBooking({ ...confirmed, lifecycle_state: 'cancelled' }, NOW + 1);
  expect(readCalendarOverlaps(deps(), request, read).bookings).toEqual({ status: 'checked', truncated: false, overlaps: [] });
  expect(readCalendarOverlaps(deps(), request).bookings).toEqual({ status: 'unavailable' });
});

it('compares floating all-day dates on the draft clock across a 25-hour day', async () => {
  const first = Date.parse('2026-11-01T00:00:00Z');
  await seed('local', 'all-day', { is_all_day: true, start_at: first, end_at: first + DAY_MS });
  await seed('local', 'previous', { is_all_day: true, start_at: first - DAY_MS, end_at: first });
  await seed('local', 'last-minute', { start_at: Date.parse('2026-11-02T07:59:00Z'), end_at: Date.parse('2026-11-02T08:00:00Z') });
  await seed('local', 'next-day', { start_at: Date.parse('2026-11-02T08:00:00Z'), end_at: Date.parse('2026-11-02T09:00:00Z') });
  const result = readCalendarOverlaps(deps(), { ...input, is_all_day: true, start_at: first, end_at: first + DAY_MS });
  expect(result.events.map(event => event.summary)).toEqual(['all-day', 'last-minute']);
  // The same floating date starts on October 31 in UTC for this clock.
  expect(readCalendarOverlaps(deps(), { ...input, timezone: 'Pacific/Kiritimati',
    start_at: Date.parse('2026-10-31T10:00:00Z'), end_at: Date.parse('2026-10-31T11:00:00Z') }).events.map(event => event.summary)).toContain('all-day');
});

it('merges duplicate copies, preserves different occurrences, and excludes every copy of the edited event', async () => {
  add('work', true);
  await seed('local', 'self', { ical_uid: 'shared' });
  await seed('work', 'copy', { ical_uid: 'shared' });
  await seed('work', 'next-occurrence', { ical_uid: 'shared', start_at: NOW + 1000, end_at: NOW + 2000 });
  const before = readCalendarOverlaps(deps(), input);
  expect(before.events).toHaveLength(2);
  expect(before.events[0]!.calendars).toEqual(['On this server', 'work']);
  const exclude = { slug: 'local', source_id: 'self', expected_incarnation: instances.getIncarnation!('calendar', 'local')! };
  expect(readCalendarOverlaps(deps(), { ...input, exclude }).events.map(event => event.summary)).toEqual(['next-occurrence']);
  expect(readCalendarAvailability(deps(), { ...input, exclude }).busy).toEqual([{ start_at: NOW + 1000, end_at: NOW + 2000 }]);
  expect(() => readCalendarOverlaps(deps(), { ...input, exclude: { ...exclude, expected_incarnation: 'replaced' } })).toThrow(/changed/);
  await seed('work', 'no-uid-1', { ical_uid: '' }); await seed('work', 'no-uid-2', { ical_uid: '' });
  expect(readCalendarOverlaps(deps(), { ...input, exclude }).events.map(event => event.summary)).toEqual(['no-uid-1', 'no-uid-2', 'next-occurrence']);
});

it('reports unreadable, pending and incomplete sources instead of claiming the range is clear', () => {
  const work = add('work', true), health = work.health();
  const missing = add('missing', true); collections.delete('missing');
  const pending = add('pending', true);
  vi.mocked(pending.health).mockReturnValue({ ...health, slug: 'pending', pending_queue_size: 1 });
  add('backfill', true, false);
  const result = readCalendarOverlaps(deps(), input);
  expect(result.sources.map(source => [source.slug, source.status])).toEqual([
    ['local', 'local'], ['work', 'synced'], ['missing', 'unavailable'], ['pending', 'stale'], ['backfill', 'stale'],
  ]);
  vi.mocked(work.health).mockImplementation(() => { throw new Error('offline'); });
  expect(readCalendarOverlaps(deps(), input).sources.find(source => source.slug === 'work')?.status).toBe('stale');
  vi.spyOn(pending.table, 'list').mockImplementation(() => { throw new Error('unreadable'); });
  expect(readCalendarOverlaps(deps(), input).sources.find(source => source.slug === 'pending')?.status).toBe('unavailable');
  collections.set('missing', missing);
});

it('bounds dense calendars and declares that the displayed preview is incomplete', async () => {
  for (let i = 0; i < 202; i++) await seed('local', `event-${i}`, { start_at: NOW + i });
  const result = readCalendarOverlaps(deps(), input);
  expect(result.events).toHaveLength(12); expect(result.truncated).toBe(true);
  expect(readCalendarAvailability(deps(), input)).toMatchObject({ truncated: true, busy: [] });
});

it('merges every busy event beyond the preview length while preserving the remaining gap', async () => {
  const halfHour = 30 * 60_000;
  const request = { ...input, end_at: NOW + 16 * halfHour };
  for (let index = 0; index < 13; index++) {
    await seed('local', `busy-${index}`, { start_at: NOW + index * halfHour, end_at: NOW + (index + 1) * halfHour });
  }
  await seed('local', 'marked-free', { start_at: NOW + 13 * halfHour, end_at: request.end_at, availability: 'free' });
  await seed('local', 'cancelled', { start_at: NOW + 13 * halfHour, end_at: request.end_at, status: 'cancelled' });
  expect(readCalendarOverlaps(deps(), request)).toMatchObject({ truncated: true });
  expect(readCalendarAvailability(deps(), request)).toEqual({
    ...request, checked_at: NOW, sources: [{ slug: 'local', name: 'On this server', status: 'local', last_synced_at: null }],
    truncated: false, busy: [{ start_at: NOW, end_at: NOW + 13 * halfHour }],
  });
});

it('includes the full checked booking window only on request and closes a genuinely incomplete scan', async () => {
  const fifteenMinutes = 15 * 60_000;
  const request = { ...input, end_at: NOW + 16 * fifteenMinutes };
  await seed('local', 'meeting', { end_at: NOW + fifteenMinutes });
  const bookings = Array.from({ length: 13 }, (_, index) => ({
    id: `booking-${index}`, title: 'Consultation',
    start_at: NOW + (index + 1) * fifteenMinutes, end_at: NOW + (index + 2) * fifteenMinutes,
  }));
  const read = vi.fn(() => bookings);
  expect(readCalendarAvailability(deps(), request, read).busy).toEqual([{ start_at: NOW, end_at: NOW + fifteenMinutes }]);
  expect(read).not.toHaveBeenCalled();
  const optedIn = { ...request, include_bookings: true };
  expect(readCalendarOverlaps(deps(), optedIn, read).bookings).toMatchObject({ status: 'checked', truncated: true });
  expect(readCalendarAvailability(deps(), optedIn, read)).toMatchObject({
    bookings: { status: 'checked', truncated: false }, busy: [{ start_at: NOW, end_at: NOW + 14 * fifteenMinutes }],
  });
  expect(readCalendarAvailability(deps(), optedIn)).toMatchObject({ bookings: { status: 'unavailable' }, busy: [] });
  expect(readCalendarAvailability(deps(), optedIn, () => Array.from({ length: 201 }, () => bookings[0]!)))
    .toMatchObject({ bookings: { status: 'checked', truncated: true }, busy: [] });
});

it('rejects invalid, excessively broad, off-midnight and unknown-zone requests', () => {
  for (const patch of [{ end_at: NOW }, { start_at: NaN }, { end_at: NOW + 367 * DAY_MS },
    { timezone: 'Invalid/Zone' }, { is_all_day: true }]) {
    expect(() => readCalendarOverlaps(deps(), { ...input, ...patch })).toThrow(/valid time range/);
  }
});


it('finds an Outlook conflict synced after confirmation and clears it when the saved occurrence moves', async () => {
  const outlook = add('outlook', true, true, 'graph');
  add('behind', true, false);
  const missing = add('unreadable', true);
  collections.delete('unreadable');
  try {
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    work.registerSource({ id: 'recued.booking', top_tier_kind: 'booking', source_kind: 'builtin', source_label: 'Bookings', write_capable: true });
    const start = NOW + 2 * DAY_MS, end = start + 3_600_000;
    const booking = work.writeBooking({ title: 'Customer consultation', source_id: 'recued.booking',
      lifecycle_state: 'confirmed', slot_start_at: start, slot_end_at: end }, NOW);
    work.writeBooking({ title: 'Other enquiry', source_id: 'recued.booking',
      lifecycle_state: 'pending', slot_start_at: start, slot_end_at: end }, NOW);
    work.writeBooking({ title: 'Later appointment', source_id: 'recued.booking',
      lifecycle_state: 'confirmed', slot_start_at: NOW + 14 * DAY_MS, slot_end_at: NOW + 15 * DAY_MS }, NOW);
    const review = () => readBookingCalendarConflicts(deps(), { timezone: input.timezone }, work.listConfirmedBookingOverlaps);
    expect(review()).toMatchObject({ bookings_checked: 1, conflicts: [], truncated: false });

    await seed('local', 'handoff-at-end', { start_at: end, end_at: end + 1_800_000 });
    await seed('outlook', 'Free time marker', { start_at: start, end_at: end, availability: 'free' });
    await seed('outlook', 'Cancelled hold', { start_at: start, end_at: end, status: 'cancelled' });
    await seed('outlook', 'Moved staff meeting', { start_at: start - 1_800_000, end_at: start + 1_800_000 });
    const savedMeeting = outlook.table.get('Moved staff meeting')!;
    const result = review();
    expect(result.conflicts).toEqual([{
      booking: { id: booking.id, title: booking.title, start_at: start, end_at: end },
      events: [{ slug: 'outlook', record_id: savedMeeting.record_id, summary: 'Moved staff meeting',
        start_at: start - 1_800_000, end_at: start + 1_800_000, is_all_day: false }],
    }]);
    expect(result.sources.map(source => [source.slug, source.status])).toEqual([
      ['local', 'local'], ['outlook', 'synced'], ['behind', 'stale'], ['unreadable', 'unavailable'],
    ]);

    await seed('outlook', 'Moved staff meeting', { start_at: end, end_at: end + 1_800_000, updated_at: NOW + 2000 });
    expect(review().conflicts).toEqual([]);
    expect(work.readBooking(booking.id)).toEqual(booking);
  } finally { collections.set('unreadable', missing); }
});

const HOUR = 3_600_000;
const weeks = (count: number) => Array.from({ length: count }, (_, week) => ({ start_at: NOW + week * 7 * DAY_MS, end_at: NOW + week * 7 * DAY_MS + HOUR }));

it('finds what holds each date of a repeat, soonest first, and says which dates', async () => {
  add('work', true);
  await seed('work', 'third week', { start_at: NOW + 14 * DAY_MS + 60_000, end_at: NOW + 14 * DAY_MS + 120_000 });
  await seed('local', 'first week', { start_at: NOW - HOUR, end_at: NOW + 1 });
  await seed('local', 'away', { start_at: NOW + 6 * DAY_MS, end_at: NOW + 22 * DAY_MS });
  await seed('local', 'between dates', { start_at: NOW + DAY_MS, end_at: NOW + DAY_MS + HOUR });
  await seed('local', 'ends at the start', { start_at: NOW - HOUR, end_at: NOW });
  await seed('local', 'ends as the second week starts', { start_at: NOW + 7 * DAY_MS - HOUR, end_at: NOW + 7 * DAY_MS });
  await seed('local', 'starts as the second week ends', { start_at: NOW + 7 * DAY_MS + HOUR, end_at: NOW + 7 * DAY_MS + 2 * HOUR });
  await seed('local', 'no length', { start_at: NOW + 60_000, end_at: NOW + 60_000 });
  expect(readCalendarClashes(deps(), { dates: weeks(4) }).map(({ slug, summary, on }) => [slug, summary, on])).toEqual([
    ['local', 'first week', [0]], ['local', 'away', [1, 2, 3]], ['work', 'third week', [2]]]);
  expect(readCalendarClashes(deps(), { dates: [] })).toEqual([]);
});

it('leaves out the event being moved with its copies, and every event that holds no time', async () => {
  add('work', true);
  await seed('local', 'moved', { ical_uid: 'shared' }); await seed('work', 'its copy', { ical_uid: 'shared' });
  await seed('local', 'free', { availability: 'free' }); await seed('local', 'called off', { status: 'cancelled' });
  await seed('local', 'all day', { is_all_day: true, start_at: Date.UTC(2026, 10, 1), end_at: Date.UTC(2026, 10, 2) });
  await seed('work', 'declined', { attendees: [{ email: 'me@example.com', is_self: true, response_status: 'declined' }] });
  await seed('work', 'someone else declined', { attendees: [{ email: 'ana@example.com', response_status: 'declined' }] });
  await seed('local', 'mine', { marked_private: true });
  const found = readCalendarClashes(deps(), { dates: weeks(1), exclude: { slug: 'local', source_id: 'moved' } });
  expect(found.map(({ summary, marked_private }) => [summary, marked_private])).toEqual([['mine', true], ['someone else declined', undefined]]);
  // Nothing moved: the event and its copy are one.
  expect(readCalendarClashes(deps(), { dates: weeks(1) }).filter(({ summary }) => /moved|copy/u.test(summary))).toHaveLength(1);
  // One with no UID has no copies to know, and still is not in its own way.
  await seed('local', 'no uid', { ical_uid: '', start_at: NOW + 60_000 });
  expect(readCalendarClashes(deps(), { dates: weeks(1), exclude: { slug: 'local', source_id: 'no uid' } }).map(({ summary }) => summary)).not.toContain('no uid');
});

it('reads past one page, adds bookings, and a calendar or Bookings that cannot be read leaves the rest', async () => {
  const many = CALENDAR_MAX_LIST_LIMIT + 30;
  for (let i = 0; i < many; i++) await seed('local', `e${i}`, { start_at: NOW + i, end_at: NOW + HOUR });
  const booking = vi.fn(() => [{ id: 'b', title: 'Haircut', start_at: NOW + 5000, end_at: NOW + HOUR }]);
  const all = readCalendarClashes(deps(), { dates: weeks(1) }, booking as never);
  expect(all).toHaveLength(many + 1);
  expect(all.at(-1)).toEqual({ summary: 'Haircut', start_at: NOW + 5000, end_at: NOW + HOUR, on: [0] });
  const broken = add('broken', true);
  vi.spyOn(broken.table, 'listBusy').mockImplementation(() => { throw new Error('unreadable'); });
  expect(readCalendarClashes(deps(), { dates: weeks(1) }, () => { throw new Error('no table'); })).toHaveLength(many);
});
