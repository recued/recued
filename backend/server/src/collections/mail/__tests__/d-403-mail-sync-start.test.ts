/** D-403 slice 4 — a mailbox's sync start date: the owner's purge moves it, and no listing stores a
 *  copy from before it again (`mail-collection.ts`, `instance-store.ts` `updateSyncFrom`).
 *
 *  The owner, 2026-11-27: *"yes confirm with moving the start date"*. Every provider lists its whole
 *  window again when its cursor lapses, and Outlook's recovery walks the whole folder, so the date is
 *  kept at the one place every listing passes: the upsert. */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { FileCollectionCaps } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore, type CollectionInstanceStore } from '../../instance-store.js';
import { createMailCollection, type MailCollection, type MailStoredContext, type MailUpsertContext } from '../mail-collection.js';
import type { CanonicalMessage, MailProvider } from '../provider.js';

const SLUG = 'work';
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const WINDOW = 400;
const CAPS: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' };

const message = (id: string, received_at: number, is_flagged = false): CanonicalMessage => ({
  source_id: id, rfc_message_id: `<${id}@example.com>`, from: 'alice@example.com', to: ['me@example.com'], cc: [],
  subject: `Message ${id}`, thread_id: `thread-${id}`, folder_or_label: 'INBOX', is_read: false, is_flagged,
  has_attachments: false, received_at, body_text: `body of ${id}`,
});

interface Harness {
  db: Database.Database;
  instances: CollectionInstanceStore;
  collection: MailCollection;
  scans: number[];
  /** What the next listing hands over. */
  listing: CanonicalMessage[];
  stored(): string[];
  close(): Promise<void>;
}

const harnesses: Harness[] = [];
afterEach(async () => { for (const h of harnesses.splice(0)) await h.close(); });

const harness = (): Harness => {
  const dir = mkdtempSync(join(tmpdir(), 'mail-sync-start-'));
  const db = new Database(':memory:');
  const instances = createInstanceStore({ db, now: () => NOW });
  instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'gmail', config: { backfill_days: WINDOW, label: 'kept' },
    caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  const scans: number[] = [];
  const h = { listing: [] as CanonicalMessage[] } as Harness;
  const provider: MailProvider = {
    kind: 'gmail', slug: SLUG, resumesFromCursor: true, sendCapable: false, mutationCapable: false, accountEmail: 'me@example.com',
    async connect() {},
    async initialScan(opts) {
      scans.push(opts.backfill_days);
      opts.onAccessVerified?.();
      for (const msg of h.listing) await opts.onMessage(msg);
    },
    async startSync() { return async () => {}; },
    async close() {},
    health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
  };
  const collection = createMailCollection({
    db, blobs: createBlobStore(join(dir, 'blobs')), bus: createWarehouseEventBus(), slug: SLUG, provider, instances,
    gate: createStorageGate({ quota: 100 * 1024 * 1024, reservePct: 10, surface: `collection:mail:${SLUG}` }),
    config: () => ({ backfill_days: WINDOW, retention_days: 365, quota_bytes: 100 * 1024 * 1024 }),
    now: () => NOW,
  });
  Object.assign(h, {
    db, instances, collection, scans,
    stored: () => collection.list({ limit: 500 } as never).map((record) => record.source_id).sort(),
    async close() { await collection.close(); db.close(); rmSync(dir, { recursive: true, force: true }); },
  });
  harnesses.push(h);
  return h;
};

describe('the sync start date (instance store)', () => {
  it('is set and cleared in place, leaving the rest of the row as it was', () => {
    const h = harness();
    h.instances.updateAuthState('mail', SLUG, { auth_state: 'expired' });
    const set = h.instances.updateSyncFrom!('mail', SLUG, NOW - 30 * DAY);
    expect(set?.config).toEqual({ backfill_days: WINDOW, label: 'kept', sync_from: NOW - 30 * DAY });
    expect(set?.auth_state).toBe('expired');
    expect(h.instances.updateSyncFrom!('mail', SLUG, null)?.config).toEqual({ backfill_days: WINDOW, label: 'kept' });
    expect(h.instances.updateSyncFrom!('mail', 'nobody', NOW)).toBeNull();
    expect(() => h.instances.updateSyncFrom!('mail', SLUG, Number.NaN)).toThrow(RangeError);
  });

  it('⛔ a whole-row copy read before the date was set keeps it: only updateSyncFrom writes it', () => {
    const h = harness();
    // Calendar Re-sync reads the row, probes, then writes the row it read: a purge can land between.
    const stale = h.instances.get('mail', SLUG)!;
    h.instances.updateSyncFrom!('mail', SLUG, NOW - 30 * DAY);
    expect(h.instances.upsert({ ...stale, config: { ...stale.config, label: 'renamed' } }).config)
      .toEqual({ backfill_days: WINDOW, label: 'renamed', sync_from: NOW - 30 * DAY });
    // Nor can a config given to it move the date or clear it.
    expect(h.instances.upsert({ ...stale, config: { ...stale.config, sync_from: NOW } }).config.sync_from).toBe(NOW - 30 * DAY);
    expect(h.instances.upsert({ ...stale, config: { label: 'bare' } }).config).toEqual({ label: 'bare', sync_from: NOW - 30 * DAY });
    h.instances.updateSyncFrom!('mail', SLUG, null);
    expect(h.instances.upsert({ ...stale, config: { ...stale.config, sync_from: NOW } }).config.sync_from).toBeUndefined();
    // The re-list a moved-back date asks for is held the same way.
    h.instances.updateRelist!('mail', SLUG, { from: NOW - 300 * DAY, until: NOW - 100 * DAY });
    expect(h.instances.upsert({ ...stale, config: { label: 'again' } }).config.relist).toEqual({ from: NOW - 300 * DAY, until: NOW - 100 * DAY });
    expect(() => h.instances.updateRelist!('mail', SLUG, { from: NOW, until: NOW - DAY })).toThrow(RangeError);
    h.instances.updateRelist!('mail', SLUG, null);
    expect(h.instances.get('mail', SLUG)?.config.relist).toBeUndefined();
  });
});

describe('a mailbox with a sync start date', () => {
  it('lists no further back than the start date', async () => {
    const h = harness();
    h.instances.updateSyncFrom!('mail', SLUG, NOW - 30 * DAY);
    await h.collection.sync.start();
    expect(h.scans).toEqual([30]);
  });

  it('⛔ stores no copy from before it again, whichever listing brings it', async () => {
    const h = harness();
    h.instances.updateSyncFrom!('mail', SLUG, NOW - 10 * DAY);
    h.listing = [message('old', NOW - 20 * DAY), message('recent', NOW - DAY)];
    await h.collection.sync.start();
    expect(h.stored()).toEqual(['recent']);
  });

  it('still updates a copy it already holds from before it (moved, flagged)', async () => {
    const h = harness();
    h.listing = [message('old', NOW - 20 * DAY)];
    await h.collection.sync.start();
    expect(h.stored()).toEqual(['old']);
    await h.collection.sync.stop();
    h.instances.updateSyncFrom!('mail', SLUG, NOW - 10 * DAY);
    h.listing = [message('old', NOW - 20 * DAY, true)];
    await h.collection.pruneBefore(1); // clears the held read: the date is read fresh
    await h.collection.sync.start();
    const row = h.collection.list({ limit: 10 } as never).find((record) => record.source_id === 'old');
    expect(row?.hot_fields.is_flagged).toBe(true);
  });

  it('the owner\'s purge takes the rows from before a cutoff through retention', async () => {
    const h = harness();
    h.listing = [message('a', NOW - 300 * DAY), message('b', NOW - 200 * DAY), message('c', NOW - DAY)];
    await h.collection.sync.start();
    const result = await h.collection.pruneBefore(NOW - 100 * DAY);
    expect(result.pruned_count).toBe(2);
    expect(h.stored()).toEqual(['c']);
  });
});

// D-403 (2026-11-27, "take on the still open items") — moving the start date back. Re-sync lists only
// the days since the last sync, so the collection is told to list its window again (`config.relist`),
// and ⛔ what comes back is a copy Recued held before the purge, never news.
describe('a mailbox whose start date moved back', () => {
  const relisting = () => {
    const dir = mkdtempSync(join(tmpdir(), 'mail-relist-'));
    const db = new Database(':memory:');
    const instances = createInstanceStore({ db, now: () => NOW });
    instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'gmail', config: { backfill_days: WINDOW },
      caps: CAPS, auth_state: 'healthy', last_synced_at: null });
    // Its first backfill long done, it synced yesterday: a start lists only the days it missed.
    instances.markBackfillComplete('mail', SLUG);
    instances.updateAuthState('mail', SLUG, { auth_state: 'healthy', last_synced_at: NOW - DAY });
    const scans: number[] = [];
    let listing: CanonicalMessage[] = [];
    let failing = false;
    const provider: MailProvider = {
      kind: 'gmail', slug: SLUG, resumesFromCursor: true, sendCapable: false, mutationCapable: false, accountEmail: 'me@example.com',
      async connect() {},
      async initialScan(opts) {
        scans.push(opts.backfill_days);
        if (failing) throw new Error('the provider is down');
        opts.onAccessVerified?.();
        for (const msg of listing) await opts.onMessage(msg);
      },
      async startSync() { return async () => {}; },
      async close() {},
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
    };
    const bus = createWarehouseEventBus();
    const events: Array<{ id: string; kind: string; in_drain: boolean }> = [];
    bus.subscribe('**', (event) => { events.push({ id: event.record_id, kind: event.event_kind, in_drain: event.in_drain === true }); });
    const stored: Array<[string, MailStoredContext]> = [];
    const upserted: Array<[string, MailUpsertContext]> = [];
    const collection = createMailCollection({
      db, blobs: createBlobStore(join(dir, 'blobs')), bus, slug: SLUG, provider, instances,
      gate: createStorageGate({ quota: 100 * 1024 * 1024, reservePct: 10, surface: `collection:mail:${SLUG}` }),
      config: () => ({ backfill_days: WINDOW, retention_days: 365, quota_bytes: 100 * 1024 * 1024 }),
      onMessageStored: (msg, ctx) => { stored.push([msg.source_id, ctx]); },
      onMessageUpserted: (msg, ctx) => { upserted.push([msg.source_id, ctx]); },
      firstScanRetryMs: 60 * 60_000,
      now: () => NOW,
    });
    harnesses.push({ async close() { await collection.close(); db.close(); rmSync(dir, { recursive: true, force: true }); } } as Harness);
    const idOf = (source: string) => collection.list({ limit: 500 } as never).find((record) => record.source_id === source)?.record_id;
    return { instances, collection, scans, events, stored, upserted, idOf,
      list: (messages: CanonicalMessage[]) => { listing = messages; }, fail: (value: boolean) => { failing = value; } };
  };
  // As `keepFrom` writes them: the re-list first, then the earlier date. The purge had kept from 100 days.
  const moveBack = (instances: CollectionInstanceStore) => {
    instances.updateRelist!('mail', SLUG, { from: NOW - 300 * DAY, until: NOW - 100 * DAY });
    instances.updateSyncFrom!('mail', SLUG, NOW - 300 * DAY);
  };

  it('lists the window again from the new date, then only what it missed', async () => {
    const r = relisting();
    r.instances.updateSyncFrom!('mail', SLUG, NOW - 100 * DAY);
    await r.collection.sync.start();
    await r.collection.sync.stop();
    moveBack(r.instances);
    await r.collection.sync.start();
    await r.collection.sync.stop();
    await r.collection.sync.start();
    // Yesterday's sync: a day missed and the slack; then the whole way back to the new date; then the slack again.
    expect(r.scans[1]).toBe(300);
    expect(r.scans[2]).toBe(r.scans[0]);
    expect(r.scans[0]).toBeLessThan(30);
    expect(r.instances.get('mail', SLUG)?.config.relist).toBeUndefined();
  });

  it('⛔ a copy that comes back is drained: no trigger, no news to a hook; new mail meanwhile is news', async () => {
    const r = relisting();
    moveBack(r.instances);
    r.list([message('purged-long-ago', NOW - 200 * DAY), message('arrived-today', NOW - 1_000)]);
    await r.collection.sync.start();
    const old = r.idOf('purged-long-ago')!, fresh = r.idOf('arrived-today')!;
    expect(r.events.filter((event) => event.kind === 'created')).toEqual(expect.arrayContaining([
      { id: old, kind: 'created', in_drain: true }, { id: fresh, kind: 'created', in_drain: false }]));
    const storedCtx = Object.fromEntries(r.stored), upsertCtx = Object.fromEntries(r.upserted);
    expect(storedCtx['purged-long-ago']).toMatchObject({ backfill_complete: false, relisted: true });
    expect(upsertCtx['purged-long-ago']).toMatchObject({ first_seen: true, backfill_complete: false, relisted: true });
    expect(storedCtx['arrived-today']).toMatchObject({ backfill_complete: true });
    expect(storedCtx['arrived-today']).not.toHaveProperty('relisted');
    expect(upsertCtx['arrived-today']).not.toHaveProperty('relisted');
  });

  it('a listing that fails keeps the re-list for the next start', async () => {
    const r = relisting();
    moveBack(r.instances);
    r.fail(true);
    await r.collection.sync.start();
    expect(r.instances.get('mail', SLUG)?.config.relist).toEqual({ from: NOW - 300 * DAY, until: NOW - 100 * DAY });
    r.fail(false);
    await r.collection.sync.stop();
    await r.collection.sync.start();
    expect(r.scans).toEqual([300, 300]);
    expect(r.instances.get('mail', SLUG)?.config.relist).toBeUndefined();
  });
});
