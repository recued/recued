/** D-403 slice 4 — a calendar's copies from before a date, purged by when each event ended, and the
 *  calendar's sync start date (`config.sync_from`). Over the real collection and table, with a stub
 *  provider.
 *
 *  ⛔ A calendar lists its last `backfill_days` again at every start, and Google's sync hands over a
 *  changed event of any date, so a deleted copy would come back: the purge moves the start date
 *  first (`storage/copies-purge.ts`) and no listing stores an event that ended before it again.
 *
 *  ⛔ A row that stands for its whole series (the series' rule, no series id: CalDAV's first
 *  occurrence, the only row of a rule CalDAV cannot expand) is never purged and is still stored,
 *  or a series still running would drop out of Recued with nothing to bring it back. */
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { CalendarCollectionCaps, CanonicalEvent } from '@recued/contracts';

import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore, type CollectionInstanceStore } from '../../instance-store.js';
import { createCalendarCollection, type CalendarCollection } from '../calendar-collection.js';
import type { CalendarProvider, CalendarSyncCallback, InitialScanOptions, ProviderEventPayload } from '../provider.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 27, 12, 0, 0);
const CAPS: CalendarCollectionCaps = {
  read: 'yes', list_calendars: 'yes', create_event: 'yes', update_event: 'yes', delete_event: 'yes',
  rsvp: 'yes', search: 'remote', watch: 'poll', auth: 'oauth', recurrence: 'server',
};

/** An event that ended `endedDaysAgo` days before T0 (negative: in the future). */
const event = (source_id: string, endedDaysAgo: number, extra: Partial<CanonicalEvent> = {}): ProviderEventPayload => ({
  event: {
    source_id, ical_uid: `uid-${source_id}`, calendar_id: 'primary', summary: source_id,
    start_at: T0 - endedDaysAgo * DAY - 3_600_000, end_at: T0 - endedDaysAgo * DAY,
    timezone: 'UTC', is_all_day: false, status: 'confirmed', created_at: T0 - 400 * DAY, updated_at: T0 - 400 * DAY,
    ...extra,
  },
  description_bytes: 0,
});
const ONE_OFF_OLD = event('one-off-old', 100);
const ONE_OFF_RECENT = event('one-off-recent', 10);
const WEEKLY_OLD = event('weekly-old', 100, { ical_uid: 'uid-weekly', recurring_event_id: 'weekly' });
const WEEKLY_NEXT = event('weekly-next', -5, { ical_uid: 'uid-weekly', recurring_event_id: 'weekly' });
/** The only row CalDAV keeps of a rule it cannot expand: the series' DTSTART instance, years back. */
const SERIES_ROW = event('monthly-last-friday', 400, { recurrence_rule: 'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1' });

interface Harness {
  collection: CalendarCollection;
  instances: CollectionInstanceStore;
  scans: Array<Pick<InitialScanOptions, 'backfill_days' | 'expansion_past_days'>>;
  /** Deliver one change, as the provider's poll does. */
  deliver(kind: 'created' | 'updated', payload: ProviderEventPayload): Promise<void>;
  rows(): string[];
  close(): Promise<void>;
}

const harness = async (initial: ProviderEventPayload[]): Promise<Harness> => {
  const dir = mkdtempSync(join(tmpdir(), 'd403-cal-'));
  const dataDir = join(dir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(join(dataDir, 't.db'));
  const instances = createInstanceStore({ db });
  instances.upsert({ platform: 'calendar', slug: 'team', adapter_type: 'gcal', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  const scans: Harness['scans'] = [];
  let sync: CalendarSyncCallback | undefined;
  const provider: CalendarProvider = {
    kind: 'gcal',
    slug: 'team',
    async connect() {},
    async initialScan(opts) {
      scans.push({ backfill_days: opts.backfill_days, expansion_past_days: opts.expansion_past_days });
      for (const payload of initial) if (!(await opts.onEvent(payload))) return;
    },
    async startSync(cb) { sync = cb; return async () => {}; },
    async close() {},
    health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0, pending_series_expansions: 0 }),
    onSyncOutcome: () => () => {},
    async createEvent() { throw new Error('not used'); },
    async updateEvent() { throw new Error('not used'); },
    async deleteEvent() { throw new Error('not used'); },
    async rsvpEvent() { throw new Error('not used'); },
  };
  const collection = createCalendarCollection({
    db,
    blobs: createBlobStore(join(dataDir, 'blobs')),
    gate: createStorageGate({ quota: 1024 ** 3, reservePct: 10, surface: 'collection:calendar:team' }),
    bus: createWarehouseEventBus(),
    slug: 'team',
    provider,
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1024 ** 3, expansion_past_days: 30, expansion_future_days: 90 }),
    instances,
    now: () => T0,
  });
  await collection.sync.start();
  return {
    collection, instances, scans,
    async deliver(kind, payload) {
      if (!sync) throw new Error('the sync has not started');
      await sync({ kind, source_id: payload.event.source_id, payload });
    },
    rows: () => (db.prepare(`SELECT source_id FROM ${collection.table.tableName} ORDER BY source_id`).all() as Array<{ source_id: string }>)
      .map((row) => row.source_id),
    async close() {
      await collection.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

/** The purge's order (`storage/copies-purge.ts`): the start date on the row, then the rows. */
const purge = async (h: Harness, cutoff: number) => {
  h.instances.updateSyncFrom!('calendar', 'team', cutoff);
  return h.collection.pruneBefore!(cutoff);
};

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

describe("D-403 — a calendar's copies from before a date", () => {
  it('go by when each event ended; each occurrence of a series is its own; a row standing for its series stays', async () => {
    h = await harness([ONE_OFF_OLD, ONE_OFF_RECENT, WEEKLY_OLD, WEEKLY_NEXT, SERIES_ROW]);
    expect(h.rows()).toHaveLength(5);
    const result = await purge(h, T0 - 60 * DAY);
    expect(result.pruned_count).toBe(2);
    expect(h.rows()).toEqual(['monthly-last-friday', 'one-off-recent', 'weekly-next']);
  });

  it('⛔ no listing stores an event from before the start date again; one held still updates', async () => {
    h = await harness([ONE_OFF_OLD, ONE_OFF_RECENT, WEEKLY_OLD, SERIES_ROW]);
    await purge(h, T0 - 60 * DAY);
    // Google's sync hands over a changed event of any date: the old one stays deleted.
    await h.deliver('updated', { ...ONE_OFF_OLD, event: { ...ONE_OFF_OLD.event, summary: 'moved' } });
    await h.deliver('created', WEEKLY_OLD);
    // One still held updates.
    await h.deliver('updated', { ...ONE_OFF_RECENT, event: { ...ONE_OFF_RECENT.event, summary: 'renamed' } });
    expect(h.rows()).toEqual(['monthly-last-friday', 'one-off-recent']);
    expect(h.collection.table.get('one-off-recent')?.event.summary).toBe('renamed');
  });

  it('⛔ a row that stands for its whole series is stored though it began long before the date', async () => {
    h = await harness([]);
    await purge(h, T0 - 60 * DAY);
    await h.deliver('created', SERIES_ROW);
    expect(h.rows()).toEqual(['monthly-last-friday']);
  });

  it("a restart's listing stops at the start date", async () => {
    h = await harness([ONE_OFF_OLD]);
    expect(h.scans).toEqual([{ backfill_days: 30, expansion_past_days: 30 }]);
    await purge(h, T0 - 10 * DAY);
    await h.collection.sync.stop();
    await h.collection.sync.start();
    expect(h.scans[1]).toEqual({ backfill_days: 10, expansion_past_days: 10 });
  });

  it("the owner's own change through Recued is stored, whatever its date", async () => {
    h = await harness([]);
    await purge(h, T0 - 60 * DAY);
    await h.collection.applyVerifiedUpsert!(ONE_OFF_OLD);
    expect(h.rows()).toEqual(['one-off-old']);
  });
});

// D-403 (2026-11-27, "take on the still open items") — moving the start date back. A calendar lists
// only its last 30 days at a start, so the re-list reaches back to the new date, and ⛔ what comes
// back is an event Recued held before the purge, never news.
describe('a calendar whose start date moved back', () => {
  it('lists back to the new date once, drained, and then its usual window again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'd403-cal-relist-'));
    const db = new Database(join(dir, 't.db'));
    const instances = createInstanceStore({ db });
    instances.upsert({ platform: 'calendar', slug: 'team', adapter_type: 'gcal', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
    // The purge kept from 60 days back; the owner moves it back to 200.
    instances.updateRelist!('calendar', 'team', { from: T0 - 200 * DAY, until: T0 - 60 * DAY });
    instances.updateSyncFrom!('calendar', 'team', T0 - 200 * DAY);
    const scans: Array<{ backfill: number; past: number }> = [];
    const listing = [ONE_OFF_OLD, ONE_OFF_RECENT];
    const provider: CalendarProvider = {
      kind: 'gcal', slug: 'team', async connect() {},
      async initialScan(opts) {
        scans.push({ backfill: opts.backfill_days, past: opts.expansion_past_days });
        for (const payload of listing) if (!(await opts.onEvent(payload))) return;
      },
      async startSync() { return async () => {}; }, async close() {},
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0, pending_series_expansions: 0 }),
      onSyncOutcome: () => () => {},
      async createEvent() { throw new Error('not used'); }, async updateEvent() { throw new Error('not used'); },
      async deleteEvent() { throw new Error('not used'); }, async rsvpEvent() { throw new Error('not used'); },
    };
    const bus = createWarehouseEventBus();
    const created: Array<{ id: string; in_drain: boolean }> = [];
    bus.subscribe('**', (e) => { if (e.event_kind === 'created') created.push({ id: e.record_id, in_drain: e.in_drain === true }); });
    const hooked: Array<{ source: string; relisted: boolean }> = [];
    const collection = createCalendarCollection({ db, blobs: createBlobStore(join(dir, 'blobs')),
      gate: createStorageGate({ quota: 1024 ** 3, reservePct: 10, surface: 'collection:calendar:team' }), bus, slug: 'team', provider,
      config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1024 ** 3, expansion_past_days: 30, expansion_future_days: 90 }),
      instances, now: () => T0,
      onEventUpserted: (payload, _prev, ctx) => { hooked.push({ source: payload.event.source_id, relisted: ctx?.relisted === true }); } });
    try {
      await collection.sync.start();
      expect(scans[0]).toEqual({ backfill: 200, past: 200 });
      expect(instances.get('calendar', 'team')?.config.relist).toBeUndefined();
      // Ended 100 days ago, before the old date: fetched again. Ended 10 days ago: as any listing brings it.
      const drained = (source: string) => created.find((e) => e.id.endsWith(`:${source}`))?.in_drain;
      expect(drained('one-off-old')).toBe(true);
      expect(drained('one-off-recent')).toBe(false);
      expect(hooked).toEqual(expect.arrayContaining([{ source: 'one-off-old', relisted: true }, { source: 'one-off-recent', relisted: false }]));
      await collection.sync.stop();
      await collection.sync.start();
      expect(scans[1]).toEqual({ backfill: 30, past: 30 });
    } finally {
      await collection.close(); db.close(); rmSync(dir, { recursive: true, force: true });
    }
  });
});
