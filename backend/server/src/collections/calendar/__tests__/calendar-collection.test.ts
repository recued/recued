/** D-117 Phase 6 — calendar collection composition tests.
 *
 *  Covers the wiring between the table, the provider, and the
 *  warehouse event bus. The provider here is a stub that drives
 *  `initialScan` + `startSync` deterministically.
 */

import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createStorageGate, type StorageGate } from '@recued/storage-gate';
import {
  createWarehouseEventBus,
  type WarehouseEvent,
  type WarehouseEventBus,
} from '@recued/warehouse-events';
import type { CalendarCollectionHealth, CanonicalEvent } from '@recued/contracts';
import { handleCollectionList } from '../../collection-handler.js';
import { createCollectionRegistry } from '../../registry.js';
import { loadToday } from '../../../../../../apps/webclient/src/data/today-view.js';
import { canonicalizeGcalEvent } from '../gcal-provider.js';

import { createBlobStore, type BlobStore } from '../../../storage/blob-store.js';
import {
  createCalendarCollection,
  type CalendarCollection,
  type CalendarCollectionConfig,
} from '../calendar-collection.js';
import type {
  CalendarProvider,
  CalendarSeriesSnapshot,
  CalendarSnapshot,
  CalendarSyncCallback,
  CalendarSyncEvent,
  CreateEventInput,
  DeleteEventInput,
  ProviderEventPayload,
  RsvpEventInput,
  UpdateEventInput,
} from '../provider.js';
import {
  EXCHANGE_MADE_ID, exchangeIdWrapping, LIVE_EXCHANGE_INVITE_ID, LIVE_INVITE_UID,
} from '../../../__tests__/helpers/exchange-meeting-id.js';

const BIG_QUOTA = 1024 * 1024 * 1024;

const baseEvent = (overrides: Partial<CanonicalEvent> = {}): CanonicalEvent => ({
  source_id: 'evt-1',
  ical_uid: 'uid-1',
  calendar_id: 'cal-1',
  summary: 'Standup',
  start_at: 1_700_000_000_000,
  end_at: 1_700_000_900_000,
  timezone: 'UTC',
  is_all_day: false,
  status: 'confirmed',
  created_at: 1_690_000_000_000,
  updated_at: 1_700_000_000_000,
  ...overrides,
});

interface StubControl {
  initialEvents: ProviderEventPayload[];
  /** Handed to `onSeries` after the events, as the CalDAV adapter does. */
  initialSeries?: CalendarSeriesSnapshot[];
  /** Handed to `onCalendar` last. */
  initialCalendars?: CalendarSnapshot[];
  connectWait?: Promise<void>;
  connectCount: number;
  closeCount: number;
  connected: boolean;
  initialScanWait?: Promise<void>;
  pushSyncEvent: (event: CalendarSyncEvent) => Promise<void>;
  fail: { connect?: boolean; initialScan?: boolean; startSync?: boolean; close?: boolean };
  health: { last: number; errors: number; queue: number; pending: number };
}

const makeStubProvider = (control: StubControl): CalendarProvider => {
  let cb: CalendarSyncCallback | null = null;
  control.pushSyncEvent = async (event) => { if (cb) await cb(event); };
  return {
    kind: 'gcal',
    slug: 'work',
    async connect() {
      control.connectCount += 1;
      await control.connectWait;
      if (control.fail.connect) throw new Error('boom');
      control.connected = true;
    },
    async initialScan(opts) {
      if (control.fail.initialScan) throw new Error('scan boom');
      await control.initialScanWait;
      for (const payload of control.initialEvents) {
        const keep = await opts.onEvent(payload);
        if (!keep) break;
      }
      for (const series of control.initialSeries ?? []) await opts.onSeries?.(series);
      for (const calendar of control.initialCalendars ?? []) await opts.onCalendar?.(calendar);
    },
    async startSync(callback) {
      if (control.fail.startSync) throw new Error('start boom');
      cb = callback;
      return async () => { cb = null; };
    },
    async close() {
      control.closeCount += 1;
      control.connected = false;
      cb = null;
      if (control.fail.close) throw new Error('close boom');
    },
    health: () => ({
      last_successful_sync_at: control.health.last,
      error_count_24h: control.health.errors,
      pending_queue_size: control.health.queue,
      pending_series_expansions: control.health.pending,
    }),
    async createEvent(_calendar_id: string, _event: CreateEventInput): Promise<ProviderEventPayload> {
      return { event: baseEvent({ source_id: 'created' }), description_bytes: 0 };
    },
    async updateEvent(_input: UpdateEventInput): Promise<ProviderEventPayload> {
      return { event: baseEvent({ source_id: 'updated' }), description_bytes: 0 };
    },
    async deleteEvent(_input: DeleteEventInput): Promise<void> {/* no-op */},
    async rsvpEvent(_input: RsvpEventInput): Promise<ProviderEventPayload> {
      return { event: baseEvent({ source_id: 'rsvp' }), description_bytes: 0 };
    },
  };
};

interface Harness {
  dir: string;
  db: Database.Database;
  gate: StorageGate;
  blobs: BlobStore;
  bus: WarehouseEventBus;
  events: WarehouseEvent[];
  control: StubControl;
  collection: CalendarCollection;
  close(): Promise<void>;
}

const newHarness = (
  configOverrides: Partial<CalendarCollectionConfig> = {},
  options: {
    failBlobPut?: boolean;
    blobPutGate?: { started(): void; wait: Promise<void> };
    onEventUpserted?: (payload: ProviderEventPayload, prev?: CanonicalEvent | null, ctx?: { relisted?: true }) => void;
  } = {},
): Harness => {
  const dir = mkdtempSync(join(tmpdir(), 'cal-collection-'));
  const dataDir = join(dir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(join(dataDir, 't.db'));
  db.pragma('journal_mode = WAL');
  const gate = createStorageGate({ quota: BIG_QUOTA, reservePct: 10, surface: 'collection:calendar:work' });
  const baseBlobs = createBlobStore(join(dataDir, 'blobs'));
  const blobs: BlobStore = options.failBlobPut || options.blobPutGate
    ? {
        ...baseBlobs,
        async put(bytes) {
          if (options.failBlobPut) throw new Error('blob store unavailable');
          options.blobPutGate?.started();
          await options.blobPutGate?.wait;
          return baseBlobs.put(bytes);
        },
      }
    : baseBlobs;
  const bus = createWarehouseEventBus();
  const events: WarehouseEvent[] = [];
  bus.subscribe('**', (e) => { events.push(e); });
  const control: StubControl = {
    initialEvents: [],
    connectCount: 0,
    closeCount: 0,
    connected: false,
    pushSyncEvent: async () => {/* set by stub */},
    fail: {},
    health: { last: 0, errors: 0, queue: 0, pending: 0 },
  };
  const provider = makeStubProvider(control);
  const config: CalendarCollectionConfig = {
    backfill_days: 30,
    retention_days: 365,
    quota_bytes: BIG_QUOTA,
    expansion_past_days: 30,
    expansion_future_days: 90,
    ...configOverrides,
  };
  const collection = createCalendarCollection({
    db, blobs, gate, bus, slug: 'work',
    provider,
    config: () => config,
    ...(options.onEventUpserted ? { onEventUpserted: options.onEventUpserted } : {}),
  });
  return {
    dir, db, gate, blobs, bus, events, control, collection,
    async close() {
      await collection.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

let h: Harness;
afterEach(async () => { await h?.close(); });

describe('CalendarCollection — initial scan', () => {
  it('connects, scans, persists each event, and emits warehouse events', async () => {
    h = newHarness();
    h.control.initialEvents = [
      { event: baseEvent({ source_id: 'a' }), description_bytes: 0 },
      { event: baseEvent({ source_id: 'b' }), description_bytes: 0 },
    ];
    await h.collection.sync.start();
    expect(h.collection.table.eventCount()).toBe(2);
    expect(h.events.filter((e) => e.event_kind === 'created')).toHaveLength(2);
    const health = h.collection.health() as CalendarCollectionHealth;
    expect(health.platform).toBe('calendar');
    expect(health.event_count).toBe(2);
  });

  it('continues to live sync even if initial scan throws', async () => {
    h = newHarness();
    h.control.fail.initialScan = true;
    await h.collection.sync.start();
    // Live sync still set up; pushing an event after start works.
    await h.control.pushSyncEvent({
      kind: 'created',
      source_id: 'live',
      payload: { event: baseEvent({ source_id: 'live' }), description_bytes: 0 },
    });
    expect(h.collection.table.eventCount()).toBe(1);
  });

  it('marks state error when connect fails and re-throws', async () => {
    h = newHarness();
    h.control.fail.connect = true;
    await expect(h.collection.sync.start()).rejects.toThrow('boom');
    expect(h.collection.health().state).toBe('error');
  });

  it('start is idempotent — second call coalesces', async () => {
    h = newHarness();
    await h.collection.sync.start();
    await h.collection.sync.start(); // should noop without throwing
  });

  it('close invalidates an in-flight initial scan before live sync starts', async () => {
    h = newHarness();
    let release!: () => void;
    h.control.initialScanWait = new Promise<void>((resolve) => { release = resolve; });
    const starting = h.collection.sync.start();
    await Promise.resolve();

    const closing = h.collection.close();
    release();
    await Promise.all([starting, closing]);
    await h.control.pushSyncEvent({
      kind: 'created',
      source_id: 'late',
      payload: { event: baseEvent({ source_id: 'late' }), description_bytes: 0 },
    });

    expect(h.collection.table.eventCount()).toBe(0);
    await h.collection.sync.start();
    expect(h.collection.table.eventCount()).toBe(0);
  });

  it('close seals a provider that finishes connecting after the first close', async () => {
    h = newHarness();
    let releaseConnect!: () => void;
    h.control.connectWait = new Promise<void>((resolve) => { releaseConnect = resolve; });

    const starting = h.collection.sync.start();
    expect(h.control.connectCount).toBe(1);
    const closing = h.collection.close();
    await Promise.resolve();
    expect(h.control.closeCount).toBe(1);

    releaseConnect();
    await Promise.all([starting, closing]);

    expect(h.control.connected).toBe(false);
    expect(h.control.closeCount).toBe(2);
  });

  it('close reports a provider teardown failure', async () => {
    h = newHarness();
    await h.collection.sync.start();
    h.control.fail.close = true;

    await expect(h.collection.close()).rejects.toThrow(/failed to stop/);

    h.control.fail.close = false;
  });
});

describe('CalendarCollection — only a change is an update (D-124)', () => {
  // The contact hook observes only people an event did not involve before, so
  // it must be told what the row held: a restart's scan lists every event again.
  it('hands the upsert hook the event as its row held it, and null for a first sighting', async () => {
    const seen: Array<[string, string | null]> = [];
    h = newHarness({}, { onEventUpserted: (payload, prev) => { seen.push([payload.event.summary, prev?.summary ?? null]); } });
    h.control.initialEvents = [{ event: baseEvent({ source_id: 'evt-1' }), description_bytes: 0 }];
    await h.collection.sync.start();
    await h.collection.sync.stop();
    h.control.initialEvents = [{ event: baseEvent({ source_id: 'evt-1', summary: 'Standup, moved' }), description_bytes: 0 }];
    await h.collection.sync.start();
    expect(seen).toEqual([['Standup', null], ['Standup, moved', 'Standup']]);
  });

  it('emits nothing for an event a restart’s scan lists again as it was', async () => {
    h = newHarness();
    h.control.initialEvents = [
      { event: baseEvent({ source_id: 'evt-1' }), description_bytes: 0 },
      { event: baseEvent({ source_id: 'evt-2', summary: 'Retro' }), description_bytes: 0 },
    ];
    await h.collection.sync.start();
    expect(h.events.map((e) => e.event_kind)).toEqual(['created', 'created']);
    // A restart: the same two events, listed again.
    await h.collection.sync.stop();
    await h.collection.sync.start();
    expect(h.events.map((e) => e.event_kind)).toEqual(['created', 'created']);
  });

  it('names what changed: a meeting moved while the server was down', async () => {
    h = newHarness();
    h.control.initialEvents = [{ event: baseEvent({ source_id: 'evt-1' }), description_bytes: 0 }];
    await h.collection.sync.start();
    await h.collection.sync.stop();
    h.control.initialEvents = [{
      event: baseEvent({ source_id: 'evt-1', start_at: 1_700_003_600_000, end_at: 1_700_004_500_000, updated_at: 1_700_000_500_000 }),
      description_bytes: 0,
    }];
    h.events.length = 0;
    await h.collection.sync.start();
    expect(h.events.map((e) => [e.event_kind, e.changed_fields])).toEqual([['updated', ['end_at', 'start_at', 'updated_at']]]);
    expect(h.events[0]!.prev).toMatchObject({ start_at: 1_700_000_000_000 });
  });
});

describe('CalendarCollection — a CalDAV resource\'s rows (2026-10-07)', () => {
  const WEEK = 7 * 86_400_000;
  const T0 = 1_800_000_000_000;
  const row = (source_id: string, overrides: Partial<CanonicalEvent> = {}): ProviderEventPayload => ({
    event: baseEvent({ source_id, ical_uid: 'u-1', calendar_id: 'cal-1', start_at: T0, end_at: T0 + 1_800_000, ...overrides }),
    description_bytes: 0,
  });

  it('removes the rows of that event in the window it no longer makes; history and other events stay', async () => {
    h = newHarness();
    h.control.initialEvents = [
      row('cal-1:u-1'),
      row(`cal-1:u-1:${T0 + WEEK}`, { start_at: T0 + WEEK, end_at: T0 + WEEK + 1_800_000 }),
      row(`cal-1:u-1:${T0 + 2 * WEEK}`, { start_at: T0 + 2 * WEEK, end_at: T0 + 2 * WEEK + 1_800_000 }),
      // Before the window: history, never reconciled.
      row(`cal-1:u-1:${T0 - 9 * WEEK}`, { start_at: T0 - 9 * WEEK, end_at: T0 - 9 * WEEK + 1_800_000 }),
      // Another event, and the same UID on another calendar.
      row('cal-1:u-2', { ical_uid: 'u-2' }),
      row('cal-2:u-1', { calendar_id: 'cal-2' }),
    ];
    await h.collection.sync.start();
    h.events.length = 0;
    await h.control.pushSyncEvent({
      kind: 'series',
      source_id: 'cal-1:u-1',
      series: {
        calendar_id: 'cal-1',
        ical_uid: 'u-1',
        window: { start: T0 - WEEK, end: T0 + 2 * WEEK },
        keep: ['cal-1:u-1', `cal-1:u-1:${T0 + 2 * WEEK}`],
      },
    });
    expect(h.events.map((e) => [e.event_kind, e.record_id])).toEqual([['deleted', `cal:work:cal-1:u-1:${T0 + WEEK}`]]);
    expect(h.collection.table.get(`cal-1:u-1:${T0 + WEEK}`)).toBeNull();
    for (const kept of ['cal-1:u-1', `cal-1:u-1:${T0 + 2 * WEEK}`, `cal-1:u-1:${T0 - 9 * WEEK}`, 'cal-1:u-2', 'cal-2:u-1']) {
      expect(h.collection.table.get(kept)).not.toBeNull();
    }
  });

  it('removes every row of a gone event inside the window when none is kept', async () => {
    h = newHarness();
    h.control.initialEvents = [row('cal-1:u-1'), row(`cal-1:u-1:${T0 + WEEK}`, { start_at: T0 + WEEK })];
    await h.collection.sync.start();
    await h.control.pushSyncEvent({
      kind: 'series',
      source_id: 'cal-1:u-1',
      series: { calendar_id: 'cal-1', ical_uid: 'u-1', window: { start: T0 - WEEK, end: T0 + WEEK }, keep: [] },
    });
    expect(h.collection.table.get('cal-1:u-1')).toBeNull();
    expect(h.collection.table.get(`cal-1:u-1:${T0 + WEEK}`)).toBeNull();
  });

  it('the initial scan reconciles through onSeries', async () => {
    h = newHarness();
    h.control.initialEvents = [row('cal-1:u-1'), row(`cal-1:u-1:${T0 + WEEK}`, { start_at: T0 + WEEK })];
    await h.collection.sync.start();
    await h.collection.sync.stop();
    h.control.initialEvents = [row('cal-1:u-1')];
    h.control.initialSeries = [{ calendar_id: 'cal-1', ical_uid: 'u-1', window: { start: T0 - WEEK, end: T0 + 2 * WEEK }, keep: ['cal-1:u-1'] }];
    await h.collection.sync.start();
    expect(h.collection.table.get(`cal-1:u-1:${T0 + WEEK}`)).toBeNull();
    expect(h.collection.table.get('cal-1:u-1')).not.toBeNull();
  });

  it("a scan that read the whole calendar removes what no event made — a row filed under an alert's UID included", async () => {
    h = newHarness();
    h.control.initialEvents = [
      row('cal-1:u-1'),
      // What the reader before 2026-10-07 stored: the same event, under its
      // alert's UID.
      row('cal-1:alarm-uid', { ical_uid: 'alarm-uid' }),
      row(`cal-1:u-1:${T0 - 9 * WEEK}`, { start_at: T0 - 9 * WEEK, end_at: T0 - 9 * WEEK + 1_800_000 }),
      row('cal-2:other', { calendar_id: 'cal-2', ical_uid: 'other' }),
    ];
    h.control.initialCalendars = [{ calendar_id: 'cal-1', window: { start: T0 - WEEK, end: T0 + WEEK }, keep: ['cal-1:u-1'] }];
    await h.collection.sync.start();
    expect(h.collection.table.get('cal-1:alarm-uid')).toBeNull();
    for (const kept of ['cal-1:u-1', `cal-1:u-1:${T0 - 9 * WEEK}`, 'cal-2:other']) {
      expect(h.collection.table.get(kept)).not.toBeNull();
    }
  });

  it('a corrected date starts no automation where it was or where it is, and its people are not counted again', async () => {
    const counted: string[] = [];
    h = newHarness({}, { onEventUpserted: (payload, _prev, ctx) => { if (!ctx?.relisted) counted.push(payload.event.source_id); } });
    h.control.initialEvents = [row('cal-1:u-1')];
    await h.collection.sync.start();
    const move = async (from: string, to: string, correction?: true) => {
      h.events.length = 0;
      await h.control.pushSyncEvent({ kind: 'updated', source_id: to,
        payload: { ...row(to, { start_at: T0 + 3_600_000, end_at: T0 + 5_400_000 }), ...(correction ? { correction } : {}) } });
      await h.control.pushSyncEvent({ kind: 'series', source_id: 'cal-1:u-1', series: { calendar_id: 'cal-1', ical_uid: 'u-1',
        window: { start: T0 - WEEK, end: T0 + WEEK }, keep: [to], ...(correction ? { correction } : {}) } });
      expect(h.collection.table.get(from)).toBeNull();
      return h.events.map((e) => [e.event_kind, e.in_drain]);
    };
    expect(await move('cal-1:u-1', 'cal-1:u-1:2', true)).toEqual([['created', true], ['deleted', true]]);
    expect(await move('cal-1:u-1:2', 'cal-1:u-1:3')).toEqual([['created', undefined], ['deleted', undefined]]);
    expect(counted).toEqual(['cal-1:u-1', 'cal-1:u-1:3']);
  });

  it('a correction rewrites the row and wakes no update; a change of the same rows does', async () => {
    h = newHarness();
    h.control.initialEvents = [row('cal-1:u-1')];
    await h.collection.sync.start();
    h.events.length = 0;
    await h.control.pushSyncEvent({
      kind: 'updated',
      source_id: 'cal-1:u-1',
      payload: { ...row('cal-1:u-1', { start_at: T0 + 3_600_000, end_at: T0 + 5_400_000 }), correction: true },
    });
    expect(h.collection.table.get('cal-1:u-1')?.event.start_at).toBe(T0 + 3_600_000);
    expect(h.events).toEqual([]);
    await h.control.pushSyncEvent({
      kind: 'updated',
      source_id: 'cal-1:u-1',
      payload: row('cal-1:u-1', { start_at: T0 + 7_200_000, end_at: T0 + 9_000_000 }),
    });
    expect(h.events.map((e) => e.event_kind)).toEqual(['updated']);
  });

  it('a series rule read for the first time wakes no update on the next start; a change of a known rule does', async () => {
    h = newHarness();
    h.control.initialEvents = [row('cal-1:i-1', { recurring_event_id: 'm-1' }),
      row('cal-1:i-2', { recurring_event_id: 'm-2', recurrence_rule: 'GRAPH:absoluteYearly' })];
    await h.collection.sync.start();
    await h.collection.sync.stop();
    h.events.length = 0;
    // The first start after the providers learned to read the series master.
    h.control.initialEvents = [row('cal-1:i-1', { recurring_event_id: 'm-1', recurrence_rule: 'RRULE:FREQ=YEARLY' }),
      row('cal-1:i-2', { recurring_event_id: 'm-2', recurrence_rule: 'RRULE:FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=24' })];
    await h.collection.sync.start();
    expect(h.collection.table.get('cal-1:i-1')?.event.recurrence_rule).toBe('RRULE:FREQ=YEARLY');
    expect(h.collection.table.get('cal-1:i-2')?.event.recurrence_rule).toBe('RRULE:FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=24');
    expect(h.events).toEqual([]);
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'cal-1:i-1',
      payload: row('cal-1:i-1', { recurring_event_id: 'm-1', recurrence_rule: 'RRULE:FREQ=YEARLY;COUNT=3' }) });
    expect(h.events.map((e) => e.event_kind)).toEqual(['updated']);
  });

  it('D-407 Q8: a private marking read for the first time wakes no update on the next start; one taken off, or set by the owner, does', async () => {
    h = newHarness();
    h.control.initialEvents = [row('cal-1:p-1')];
    await h.collection.sync.start();
    await h.collection.sync.stop();
    h.events.length = 0;
    // The first start after the providers learned to read the marking: the provider's copy is the same.
    h.control.initialEvents = [row('cal-1:p-1', { marked_private: true })];
    await h.collection.sync.start();
    expect(h.collection.table.get('cal-1:p-1')?.event.marked_private).toBe(true);
    expect(h.events).toEqual([]);
    // Taken off at the provider.
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'cal-1:p-1', payload: row('cal-1:p-1') });
    expect(h.collection.table.get('cal-1:p-1')?.event).not.toHaveProperty('marked_private');
    expect(h.events.map((e) => e.event_kind)).toEqual(['updated']);
    h.events.length = 0;
    // Set by the owner there: its own time of change moves with it.
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'cal-1:p-1',
      payload: row('cal-1:p-1', { marked_private: true, updated_at: baseEvent().updated_at + 60_000 }) });
    expect(h.events.map((e) => e.event_kind)).toEqual(['updated']);
  });

  it('2026-12-24: "no alert" read for the first time wakes no update on the next start; an alert set or taken away there does', async () => {
    h = newHarness();
    const later = { updated_at: baseEvent().updated_at + 60_000 };
    h.control.initialEvents = [row('cal-1:a-1')];
    await h.collection.sync.start();
    await h.collection.sync.stop();
    h.events.length = 0;
    h.control.initialEvents = [row('cal-1:a-1', { reminders: [] })];
    await h.collection.sync.start();
    expect(h.collection.table.get('cal-1:a-1')?.event.reminders).toEqual([]);
    expect(h.events).toEqual([]);
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'cal-1:a-1', payload: row('cal-1:a-1', { ...later, reminders: [{ method: 'popup', minutes: 10 }] }) });
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'cal-1:a-1', payload: row('cal-1:a-1', { updated_at: later.updated_at + 1, reminders: [] }) });
    expect(h.events.map((e) => e.event_kind)).toEqual(['updated', 'updated']);
  });

  it('D-421: notes read differently since an update wake no update on the next start; notes somebody changed do', async () => {
    h = newHarness();
    const notes = (description: string, etag: string) => ({ ...row('cal-1:n-1', { description }), etag });
    h.control.initialEvents = [notes('p {margin:0} Agenda Join', 'W/"1"')];
    await h.collection.sync.start();
    await h.collection.sync.stop();
    h.events.length = 0;
    // The same version of the event, as Outlook shows it.
    h.control.initialEvents = [notes('Agenda\n\nJoin <https://teams.example.com/join>', 'W/"1"')];
    await h.collection.sync.start();
    expect(h.collection.table.get('cal-1:n-1')?.event.description).toBe('Agenda\n\nJoin <https://teams.example.com/join>');
    expect(h.events).toEqual([]);
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'cal-1:n-1', payload: notes('Agenda: budget', 'W/"2"') });
    expect(h.events.map((e) => e.event_kind)).toEqual(['updated']);
  });
});

describe('CalendarCollection — all-day rows are stored as days (2026-10-07)', () => {
  it('rewrites an all-day row stored off its days at sync start, quietly', async () => {
    h = newHarness();
    // What an intake form wrote before every write was held to days: Paris
    // midnights of 20 and 23 July (19 and 22 July, 22:00 UTC).
    h.collection.table.upsert({
      event: baseEvent({
        source_id: 'stay', is_all_day: true, timezone: 'Europe/Paris',
        start_at: Date.parse('2026-07-19T22:00:00Z'), end_at: Date.parse('2026-07-22T22:00:00Z'),
      }),
      size_bytes: 0,
    });
    h.collection.table.upsert({ event: baseEvent({ source_id: 'timed' }), size_bytes: 0 });
    await h.collection.sync.start();
    expect(h.collection.table.get('stay')?.event).toMatchObject({
      start_at: Date.UTC(2026, 6, 20), end_at: Date.UTC(2026, 6, 23), timezone: 'Europe/Paris',
    });
    expect(h.collection.table.get('timed')?.event.start_at).toBe(baseEvent().start_at);
    expect(h.events.filter((e) => e.event_kind === 'updated')).toEqual([]);
    expect(h.collection.table.listAllDayOffDays()).toEqual([]);
  });
});

describe("CalendarCollection — an Outlook row stored with Exchange's id gets the invite's UID (2026-11-22)", () => {
  it('reads it at sync start, quietly, and leaves a meeting made in Exchange, or an id it cannot read, as it is', async () => {
    h = newHarness();
    // As a sync before the Graph mapping read the invite's UID stored them.
    h.collection.table.upsert({ event: baseEvent({ source_id: 'from-invite', ical_uid: LIVE_EXCHANGE_INVITE_ID }), size_bytes: 0 });
    h.collection.table.upsert({ event: baseEvent({ source_id: 'made-in-exchange', ical_uid: EXCHANGE_MADE_ID }), size_bytes: 0 });
    // Exchange's form, with no UID inside to read: it keeps Exchange's id.
    h.collection.table.upsert({ event: baseEvent({ source_id: 'unreadable', ical_uid: exchangeIdWrapping('') }), size_bytes: 0 });
    expect(h.collection.table.listExchangeOutsideIds().map((row) => row.event.source_id).sort()).toEqual(['from-invite', 'unreadable']);
    await h.collection.sync.start();
    expect(h.collection.table.get('from-invite')?.event.ical_uid).toBe(LIVE_INVITE_UID);
    expect(h.collection.table.get('made-in-exchange')?.event.ical_uid).toBe(EXCHANGE_MADE_ID);
    expect(h.collection.table.get('unreadable')?.event.ical_uid).toBe(exchangeIdWrapping(''));
    expect(h.events.filter((e) => e.event_kind === 'updated')).toEqual([]);
    expect(h.collection.table.listExchangeOutsideIds().map((row) => row.event.source_id)).toEqual(['unreadable']);
  });
});

describe('CalendarCollection — live sync', () => {
  beforeEach(() => { h = newHarness(); });

  it('emits updated when an existing event is overwritten', async () => {
    h.control.initialEvents = [
      { event: baseEvent({ source_id: 'evt-1' }), description_bytes: 0 },
    ];
    await h.collection.sync.start();
    h.events.length = 0;
    await h.control.pushSyncEvent({
      kind: 'updated',
      source_id: 'evt-1',
      payload: { event: baseEvent({ source_id: 'evt-1', summary: 'Edited' }), description_bytes: 0 },
    });
    expect(h.events.find((e) => e.event_kind === 'updated')).toBeDefined();
    const snapshot = h.collection.table.get('evt-1');
    expect(snapshot?.event.summary).toBe('Edited');
  });

  it('emits deleted when an event drops out and removes the row', async () => {
    h.control.initialEvents = [
      { event: baseEvent({ source_id: 'evt-1' }), description_bytes: 0 },
    ];
    await h.collection.sync.start();
    h.events.length = 0;
    await h.control.pushSyncEvent({ kind: 'deleted', source_id: 'evt-1' });
    expect(h.events.find((e) => e.event_kind === 'deleted')).toBeDefined();
    expect(h.collection.table.get('evt-1')).toBeNull();
  });

  it('rejects a missing payload so the provider cannot acknowledge it', async () => {
    await h.collection.sync.start();
    await expect(h.control.pushSyncEvent({ kind: 'created', source_id: 'broken' }))
      .rejects.toThrow('missing its payload');
    expect(h.collection.health().error_count_24h).toBeGreaterThan(0);
  });

  it('rejects a live event when durable description storage fails', async () => {
    await h.close();
    h = newHarness({}, { failBlobPut: true });
    await h.collection.sync.start();
    const description = 'x'.repeat(70 * 1024);

    await expect(h.control.pushSyncEvent({
      kind: 'created',
      source_id: 'blob-failure',
      payload: {
        event: baseEvent({ source_id: 'blob-failure', description }),
        description_bytes: Buffer.byteLength(description, 'utf8'),
      },
    })).rejects.toThrow('blob store unavailable');

    expect(h.collection.table.get('blob-failure')).toBeNull();
    expect(h.collection.health().error_count_24h).toBeGreaterThan(0);
  });

  it('does not acknowledge a description write that outlives its sync generation', async () => {
    await h.close();
    let release!: () => void;
    let markStarted!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    h = newHarness({}, {
      blobPutGate: { started: markStarted, wait },
    });
    await h.collection.sync.start();
    const description = 'x'.repeat(70 * 1024);
    const delivering = h.control.pushSyncEvent({
      kind: 'created',
      source_id: 'stale-generation',
      payload: {
        event: baseEvent({ source_id: 'stale-generation', description }),
        description_bytes: Buffer.byteLength(description, 'utf8'),
      },
    });
    await started;

    await h.collection.sync.stop();
    release();

    await expect(delivering).rejects.toThrow('generation is no longer active');
    expect(h.collection.table.get('stale-generation')).toBeNull();
  });

  // D-124 Phase 1 — prev passthrough on updated/deleted.
  it('attaches prev hot-fields snapshot to updated events', async () => {
    h.control.initialEvents = [
      { event: baseEvent({ source_id: 'evt-1', summary: 'Original' }), description_bytes: 0 },
    ];
    await h.collection.sync.start();
    h.events.length = 0;
    await h.control.pushSyncEvent({
      kind: 'updated',
      source_id: 'evt-1',
      payload: {
        event: baseEvent({ source_id: 'evt-1', summary: 'Edited' }),
        description_bytes: 0,
      },
    });
    const updated = h.events.find((e) => e.event_kind === 'updated');
    expect(updated).toBeDefined();
    expect(updated?.prev).toBeDefined();
    // Prev is the calendar canonical hot fields — surfaces summary + start_at +
    // attendees etc. The exact full shape is collection-defined; what matters
    // here is that the *prior* summary survives onto `prev` so a recipe can
    // diff it against the current value.
    expect((updated?.prev as { summary?: string }).summary).toBe('Original');
  });

  it('attaches prev hot-fields snapshot to deleted events', async () => {
    h.control.initialEvents = [
      { event: baseEvent({ source_id: 'evt-1', summary: 'Cancelled meeting' }), description_bytes: 0 },
    ];
    await h.collection.sync.start();
    h.events.length = 0;
    await h.control.pushSyncEvent({ kind: 'deleted', source_id: 'evt-1' });
    const deleted = h.events.find((e) => e.event_kind === 'deleted');
    expect(deleted).toBeDefined();
    expect(deleted?.prev).toBeDefined();
    expect((deleted?.prev as { summary?: string }).summary).toBe('Cancelled meeting');
  });

  it('omits prev on created events', async () => {
    await h.collection.sync.start();
    h.control.initialEvents = [];
    await h.control.pushSyncEvent({
      kind: 'created',
      source_id: 'fresh',
      payload: { event: baseEvent({ source_id: 'fresh' }), description_bytes: 0 },
    });
    const created = h.events.find((e) => e.event_kind === 'created' && e.record_id.includes('fresh'));
    expect(created).toBeDefined();
    expect(created?.prev).toBeUndefined();
  });
});

describe('CalendarCollection — a UID a create asked for and the calendar did not keep (2026-11-26)', () => {
  it('stays in the event and its index across every later sync of the row', async () => {
    h = newHarness();
    await h.collection.sync.start();
    // The create: Graph made the event under Exchange's own id; the copy keeps the invite's.
    await h.collection.applyVerifiedUpsert({
      event: baseEvent({ source_id: 'made', ical_uid: 'invite-1@clinic.example' }),
      description_bytes: 0, kept_ical_uid: 'invite-1@clinic.example',
    });
    // Two later syncs of the same event, as Graph lists it: the second proves
    // the first wrote the kept UID down, not only into its own write.
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'made',
      payload: { event: baseEvent({ source_id: 'made', ical_uid: EXCHANGE_MADE_ID, summary: 'Moved' }), description_bytes: 0 } });
    await h.control.pushSyncEvent({ kind: 'updated', source_id: 'made',
      payload: { event: baseEvent({ source_id: 'made', ical_uid: EXCHANGE_MADE_ID, summary: 'Moved again',
        updated_at: baseEvent().updated_at + 60_000 }), description_bytes: 0 } });
    const made = h.collection.table.get('made')!;
    expect(made.event).toMatchObject({ ical_uid: 'invite-1@clinic.example', summary: 'Moved again' });
    expect(made.hot.ical_uid).toBe('invite-1@clinic.example');
    expect(h.collection.table.list({ ical_uid: 'invite-1@clinic.example' }).map((row) => row.source_id)).toEqual(['made']);
    // An event no create asked a UID for keeps the calendar's, as before.
    await h.control.pushSyncEvent({ kind: 'created', source_id: 'theirs',
      payload: { event: baseEvent({ source_id: 'theirs', ical_uid: EXCHANGE_MADE_ID }), description_bytes: 0 } });
    expect(h.collection.table.get('theirs')!.event.ical_uid).toBe(EXCHANGE_MADE_ID);
  });
});

describe('CalendarCollection — verified write-back hooks', () => {
  beforeEach(() => { h = newHarness(); });

  it('applyVerifiedUpsert writes through the table + emits created on first sight', async () => {
    await h.collection.applyVerifiedUpsert({
      event: baseEvent({ source_id: 'fresh' }),
      description_bytes: 0,
    });
    expect(h.collection.table.get('fresh')).not.toBeNull();
    expect(h.events.find((e) => e.event_kind === 'created' && e.record_id.includes('fresh'))).toBeDefined();
  });

  it('applyVerifiedDelete drops the row + emits deleted', async () => {
    await h.collection.applyVerifiedUpsert({
      event: baseEvent({ source_id: 'gone' }),
      description_bytes: 0,
    });
    h.events.length = 0;
    h.collection.applyVerifiedDelete('gone');
    expect(h.collection.table.get('gone')).toBeNull();
    expect(h.events.find((e) => e.event_kind === 'deleted')).toBeDefined();
  });

  it('large descriptions spill to CAS via blob_hash', async () => {
    const big = 'x'.repeat(70 * 1024);
    await h.collection.applyVerifiedUpsert({
      event: baseEvent({ source_id: 'big', description: big }),
      description_bytes: Buffer.byteLength(big, 'utf8'),
    });
    const snap = h.collection.table.get('big');
    expect(snap?.body_inline).toBeNull();
    expect(snap?.blob_hash).toBeTruthy();
  });
});

describe('CalendarCollection — generic collection.list / collection.get (D-198)', () => {
  it.each([
    ['America/Los_Angeles', '2026-09-08T21:00:00-07:00'],
    ['Asia/Tokyo', '2026-09-08T01:00:00+09:00'],
    ['America/Los_Angeles', '2026-03-08T12:00:00-07:00'],
    ['America/Los_Angeles', '2026-11-01T12:00:00-08:00'],
  ])('keeps provider all-day dates through storage, RPC filtering, and Today in %s at %s', async (zone, clock) => {
    const previous = process.env.TZ;
    process.env.TZ = zone;
    try {
      const now = Date.parse(clock);
      const date = new Date(now);
      const encodedToday = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
      const dayString = (offset: number): string => new Date(encodedToday + offset * 86_400_000).toISOString().slice(0, 10);
      for (const [id, start, end] of [
        ['ended', -1, 0], ['today', 0, 1], ['multi-day', -1, 2], ['tomorrow', 1, 2], ['last-day', 6, 7], ['beyond', 7, 8],
      ] as const) {
        await h.collection.applyVerifiedUpsert({ event: canonicalizeGcalEvent({ id, summary: id,
          start: { date: dayString(start) }, end: { date: dayString(end) },
        }, 'cal-1'), description_bytes: 0 });
      }
      await h.collection.applyVerifiedUpsert({ event: baseEvent({ source_id: 'timed', summary: 'timed',
        start_at: now + 3_600_000, end_at: now + 7_200_000,
      }), description_bytes: 0 });
      const registry = createCollectionRegistry();
      registry.register(h.collection);
      const snapshot = await loadToday({
        workEntityListCaller: async () => ({ entities: [], total: 0 }),
        workEntitySourceListCaller: async () => ({ sources: [] }),
        collectionListInstancesCaller: async () => ({ instances: [{
          platform: 'calendar', slug: 'work', adapter_type: 'gcal', auth_state: 'healthy', last_synced_at: now,
          caps: { read: 'yes', list_calendars: 'yes', create_event: 'yes', update_event: 'yes', delete_event: 'yes',
            rsvp: 'yes', search: 'local', watch: 'poll', auth: 'oauth', recurrence: 'server' },
        }] }),
        collectionListCaller: (args) => handleCollectionList({ registry }, args),
      }, now);
      expect(snapshot.issues).toEqual([]);
      expect(snapshot.items.filter((item) => item.group === 'today').map((item) => item.title)).toEqual(['multi-day', 'today', 'timed']);
      expect(snapshot.items.filter((item) => item.group === 'next').map((item) => item.title)).toEqual(['tomorrow', 'last-day']);
      const today = snapshot.items.find((item) => item.title === 'today')!;
      expect(new Date(today.when).getHours()).toBe(0);
      expect(new Date(today.when).getDate()).toBe(date.getDate());
      expect(today.allDay).toBe(true);
      expect(today.ongoing).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it('pages an event overlap window through the RPC handler before applying the calendar cap', async () => {
    const registry = createCollectionRegistry();
    registry.register(h.collection);
    for (let index = 0; index < 605; index++) {
      const start = index < 104 ? 2_000 : 20_000;
      await h.collection.applyVerifiedUpsert({ event: baseEvent({
        source_id: `event-${index}`, start_at: start, end_at: start + 1_000,
      }), description_bytes: 0 });
    }
    for (const [id, start, end] of [['ongoing', 1_000, 2_100], ['ended', 1_000, 2_000], ['boundary', 3_000, 4_000]] as const) {
      await h.collection.applyVerifiedUpsert({ event: baseEvent({ source_id: id, start_at: start, end_at: end }), description_bytes: 0 });
    }
    const query = { platform: 'calendar', slug: 'work', calendar_window: { from: 2_000, before: 3_000 }, limit: 100 };
    const first = await handleCollectionList({ registry }, query);
    const second = await handleCollectionList({ registry }, { ...query, offset: 100 });
    const rows = [...first.records, ...second.records];
    expect(first.records).toHaveLength(100);
    expect(second.records).toHaveLength(5);
    expect(rows[0]?.source_id).toBe('ongoing');
    expect(new Set(rows.map((row) => row.record_id)).size).toBe(105);
    expect(rows.some((row) => row.source_id === 'ended' || row.source_id === 'boundary')).toBe(false);
    expect(first.source_freshness).toBeDefined();
    expect((await handleCollectionList({ registry }, { ...query, offset: 200 })).records).toEqual([]);
  });
  beforeEach(() => { h = newHarness(); });

  it('list() projects warehouse events into CollectionRecords with display hot-fields', async () => {
    await h.collection.applyVerifiedUpsert({
      event: baseEvent({ source_id: 'evt-a', summary: 'Design review', start_at: 1_700_000_000_000, location: 'Room 42' }),
      description_bytes: 0,
    });
    const records = h.collection.list({ platform: 'calendar', slug: 'work' });
    expect(records).toHaveLength(1);
    const r = records[0]!;
    // The D-119 display schema reads summary / start_at / location off hot_fields.
    expect(r.hot_fields.summary).toBe('Design review');
    expect(r.hot_fields.start_at).toBe(1_700_000_000_000);
    expect(r.hot_fields.location).toBe('Room 42');
    expect(r.record_id).toMatch(/^cal:/);
    expect(r.source_id).toBe('evt-a');
  });

  it('get() resolves the SAME record_id list() returns (round-trip); bogus id → null', async () => {
    await h.collection.applyVerifiedUpsert({
      event: baseEvent({ source_id: 'evt-b', summary: 'Standup' }),
      description_bytes: 0,
    });
    const listed = h.collection.list({ platform: 'calendar', slug: 'work' })[0]!;
    const got = h.collection.get(listed.record_id);
    expect(got?.source_id).toBe('evt-b');
    expect(got?.hot_fields.summary).toBe('Standup');
    expect(h.collection.get('cal:nope')).toBeNull();
  });

  it('list() honors limit + most-recent-first (start_at desc) order', async () => {
    for (const [id, start] of [['old', 1_000], ['mid', 2_000], ['new', 3_000]] as const) {
      await h.collection.applyVerifiedUpsert({
        event: baseEvent({ source_id: id, start_at: start, updated_at: start }),
        description_bytes: 0,
      });
    }
    expect(h.collection.list({ platform: 'calendar', slug: 'work' }).map((r) => r.source_id)).toEqual(['new', 'mid', 'old']);
    const limited = h.collection.list({ platform: 'calendar', slug: 'work', limit: 2 });
    expect(limited).toHaveLength(2);
    expect(limited[0]!.source_id).toBe('new');
  });

  it('list() fails loud on since/until (received_at bounds it cannot honor)', async () => {
    await h.collection.applyVerifiedUpsert({
      event: baseEvent({ source_id: 'evt-c' }), description_bytes: 0,
    });
    // Silently dropping these would return wrong data for a received_at cursor.
    expect(() => h.collection.list({ platform: 'calendar', slug: 'work', since: 1 }))
      .toThrow(/since\/until/);
    expect(() => h.collection.list({ platform: 'calendar', slug: 'work', until: 2 }))
      .toThrow(/since\/until/);
    // Supported params still work.
    expect(h.collection.list({ platform: 'calendar', slug: 'work', limit: 1 })).toHaveLength(1);
  });
});

describe('CalendarCollection — health', () => {
  it('folds provider counters into the health snapshot', async () => {
    h = newHarness();
    h.control.health = { last: 5_000, errors: 2, queue: 1, pending: 3 };
    h.control.initialEvents = [
      { event: baseEvent({ source_id: 'evt-1', start_at: Date.now() + 60_000 }), description_bytes: 0 },
    ];
    await h.collection.sync.start();
    const health = h.collection.health() as CalendarCollectionHealth;
    expect(health.error_count_24h).toBeGreaterThanOrEqual(2);
    // pending_queue_size = provider.pending + provider.queue
    expect(health.pending_queue_size).toBe(4);
    expect(health.event_count).toBe(1);
    expect(health.upcoming_count_24h).toBe(1);
  });
});
