/** D-413 slice 1 — what a mail collection gives a Gmail recovery that lists and compares, and what it does with the
 *  answer: the copies it holds of a date range (`storedIds`), the earliest date it lists (`listingStart`), and a `state` — a
 *  stored message's labels as the listings showed them — folded into its row without reading the message again.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { FileCollectionCaps } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createMailCollection, type MailCollection } from '../mail-collection.js';
import type { CanonicalMessage, MailProvider, ProviderSyncCallback, ProviderSyncOptions } from '../provider.js';

const SLUG = 'compare';
const BIG_QUOTA = 100 * 1024 * 1024;
const T0 = 1_700_000_000_000;
const DAY = 86_400_000;

const MAIL_CAPS: FileCollectionCaps = {
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};

const message = (id: string, opts: { labels?: string[]; at?: number; folder?: string } = {}): CanonicalMessage => {
  const labels = opts.labels ?? ['INBOX', 'UNREAD'];
  return {
    source_id: id,
    rfc_message_id: `<${id}@example.com>`,
    from: 'alice@example.com',
    to: ['me@example.com'],
    cc: [],
    subject: `Message ${id}`,
    thread_id: `thread-${id}`,
    folder_or_label: opts.folder ?? 'INBOX',
    is_read: !labels.includes('UNREAD'),
    is_flagged: labels.includes('STARRED'),
    has_attachments: false,
    received_at: opts.at ?? T0 - DAY,
    body_text: `the body of ${id}`,
    labels,
  };
};

interface Harness {
  collection: MailCollection;
  events: WarehouseEvent[];
  now(): number;
  cb(): ProviderSyncCallback;
  opts(): ProviderSyncOptions;
  get(source_id: string): ReturnType<MailCollection['get']>;
  close(): Promise<void>;
}

const newHarness = async (stored: CanonicalMessage[], options: { syncFrom?: number } = {}): Promise<Harness> => {
  const dir = mkdtempSync(join(tmpdir(), 'd-413-recovery-compare-'));
  const db = new Database(':memory:');
  const now = T0;
  const instances = createInstanceStore({ db, now: () => now });
  instances.upsert({
    platform: 'mail', slug: SLUG, adapter_type: 'gmail', config: {}, caps: MAIL_CAPS, auth_state: 'healthy', last_synced_at: null,
  });
  // A purge's start date is written only by its own path, never by an upsert (`OWNER_HELD_CONFIG_KEYS`).
  if (options.syncFrom !== undefined) instances.updateSyncFrom!('mail', SLUG, options.syncFrom);
  let syncCb: ProviderSyncCallback | undefined;
  let syncOpts: ProviderSyncOptions | undefined;
  const provider: MailProvider = {
    kind: 'gmail',
    slug: SLUG,
    sendCapable: false,
    mutationCapable: false,
    accountEmail: 'me@example.com',
    async connect() {},
    async initialScan(opts) {
      opts.onAccessVerified?.();
      for (const msg of stored) await opts.onMessage(msg);
    },
    async startSync(cb, opts) { syncCb = cb; syncOpts = opts; return async () => {}; },
    async close() {},
    health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
  };
  const bus = createWarehouseEventBus();
  const events: WarehouseEvent[] = [];
  bus.subscribe('**', (event) => { events.push(event); });
  const collection = createMailCollection({
    db,
    blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: BIG_QUOTA, reservePct: 10, surface: `collection:mail:${SLUG}` }),
    bus,
    slug: SLUG,
    provider,
    config: () => ({ backfill_days: 400, retention_days: 3650, quota_bytes: BIG_QUOTA }),
    now: () => now,
    instances,
  });
  await collection.sync.start();
  const recordIdOf = (source_id: string): string | undefined => {
    for (let before: { received_at: number; record_id: string } | undefined; ;) {
      const page = collection.list({ platform: 'mail', slug: SLUG, limit: 500, ...(before ? { before } : {}) });
      const found = page.find((record) => record.source_id === source_id);
      if (found) return found.record_id;
      const last = page.at(-1);
      if (page.length < 500 || !last) return undefined;
      before = { received_at: last.received_at, record_id: last.record_id };
    }
  };
  return {
    collection,
    events,
    now: () => now,
    cb() {
      if (!syncCb) throw new Error('sync did not start');
      return syncCb;
    },
    opts() {
      if (!syncOpts) throw new Error('sync started without options');
      return syncOpts;
    },
    get(source_id) {
      const id = recordIdOf(source_id);
      return id === undefined ? null : h!.collection.get(id);
    },
    async close() {
      await collection.close();
      bus.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

describe('D-413 slice 1 — a mail collection and a recovery that compares', () => {
  it('takes a state\'s labels, read and flag into the row, leaving the message itself as it was', async () => {
    h = await newHarness([message('a1'), message('a2', { labels: ['INBOX'] })]);
    const before = h.get('a1')!;
    const other = h.get('a2')!;
    h.events.length = 0;
    // Read and starred on the phone while the history was lost.
    await h.cb()({
      kind: 'state',
      source_id: 'a1',
      recovered: true,
      state: { source_id: 'a1', is_read: true, is_flagged: true, folder_or_label: 'INBOX', labels: ['INBOX', 'STARRED'] },
    });
    const after = h.get('a1')!;
    expect(after.hot_fields).toMatchObject({ is_read: true, is_flagged: true, labels: ['INBOX', 'STARRED'] });
    // Nothing of the message was read again: its body, size and dates are the stored ones.
    expect(after.body_inline).toBe(before.body_inline);
    expect(after.blob_hash).toBe(before.blob_hash);
    expect(after.size_bytes).toBe(before.size_bytes);
    expect(after.received_at).toBe(before.received_at);
    expect(h.events.map((event) => [event.event_kind, [...(event.changed_fields ?? [])].sort()])).toEqual([
      ['updated', ['is_flagged', 'is_read', 'labels']],
    ]);
    expect(h.get('a2')!.hot_fields).toEqual(other.hot_fields);
  });

  it('adds nothing for a state of a message it no longer holds', async () => {
    h = await newHarness([message('a1')]);
    h.events.length = 0;
    await h.cb()({
      kind: 'state',
      source_id: 'gone',
      state: { source_id: 'gone', is_read: true, is_flagged: false, folder_or_label: 'INBOX', labels: ['INBOX'] },
    });
    expect(h.get('gone')).toBeNull();
    expect(h.events).toEqual([]);
  });

  it('refuses a state event that carries no state', async () => {
    h = await newHarness([message('a1')]);
    await expect(h.cb()({ kind: 'state', source_id: 'a1' })).rejects.toThrow('missing its state');
  });

  it('gives the recovery the copies of a date range, newest first, and where its window starts', async () => {
    h = await newHarness([
      message('d1', { at: T0 - 1 * DAY }),
      message('d10', { at: T0 - 10 * DAY }),
      message('d40', { at: T0 - 40 * DAY }),
      message('d500', { at: T0 - 500 * DAY }),
    ]);
    expect(await h.opts().storedIds!(T0 - 50 * DAY, T0)).toEqual(['d1', 'd10', 'd40']);
    // The range is [from, to): one received at `to` belongs to the next range.
    expect(await h.opts().storedIds!(T0 - 40 * DAY, T0 - 10 * DAY)).toEqual(['d40']);
    expect(h.opts().listingStart!()).toBe(T0 - 400 * DAY);
  });

  it('lists no further back than the start date an owner\'s purge set', async () => {
    h = await newHarness([message('d1', { at: T0 - DAY })], { syncFrom: T0 - 30 * DAY - 3_600_000 });
    // To the millisecond, not rounded to whole days: a copy from before it is not stored again.
    expect(h.opts().listingStart!()).toBe(T0 - 30 * DAY - 3_600_000);
  });

  it('names the copies held under a label, newest first, whatever their date (2026-12-20: Gmail\'s kept Trash)', async () => {
    h = await newHarness([
      message('k1', { labels: ['UNREAD', 'TRASH'], at: T0 - DAY }),
      message('k2', { at: T0 - 2 * DAY }),
      message('k3', { labels: ['TRASH'], at: T0 - 900 * DAY }),
    ]);
    expect(await h.opts().storedLabelled!('TRASH')).toEqual(['k1', 'k3']);
    expect(await h.opts().storedLabelled!('SPAM')).toEqual([]);
    // What Gmail then sends for each is a delete, as for any email deleted there.
    await h.cb()({ kind: 'deleted', source_id: 'k1' });
    expect(h.get('k1')).toBeNull();
    expect(await h.opts().storedLabelled!('TRASH')).toEqual(['k3']);
  });

  it('says each held copy\'s read, flag, folder and Message-ID, and lists one folder\'s copies of a date range', async () => {
    h = await newHarness([
      message('r1', { labels: ['INBOX', 'STARRED'], at: T0 - DAY }),
      message('r2', { at: T0 - 2 * DAY }),
      message('r3', { at: T0 - 3 * DAY, folder: 'Archive' }),
    ]);
    const held = await h.opts().storedMessages!(['r1', 'r2', 'r3', 'nope']);
    expect([...held.keys()]).toEqual(['r1', 'r2', 'r3']);
    expect(held.get('r1')).toMatchObject({ is_read: true, is_flagged: true, folder: 'INBOX', complete: true });
    expect(held.get('r1')!.rfc_message_id).toContain('r1@example.com');
    expect(held.get('r2')).toMatchObject({ is_read: false, is_flagged: false, folder: 'INBOX' });
    expect(held.get('r3')).toMatchObject({ folder: 'Archive' });
    expect(await h.opts().storedIds!(T0 - 10 * DAY, T0, 'INBOX')).toEqual(['r1', 'r2']);
    expect(await h.opts().storedIds!(T0 - 10 * DAY, T0, 'Archive')).toEqual(['r3']);
    expect(await h.opts().storedIds!(T0 - 10 * DAY, T0)).toEqual(['r1', 'r2', 'r3']);
  });

  it('re-keys a renumbered IMAP folder\'s rows through keys no UID can take, so a swap of UIDs loses no email', async () => {
    // Renumbered while the server was down, reusing its UIDs: the email at 1 is now 2, the one at 2 is now 1, 3 is gone.
    h = await newHarness([
      message('1@INBOX', { at: T0 - 6 * DAY }),
      message('2@INBOX', { at: T0 - 5 * DAY }),
      message('3@INBOX', { at: T0 - 4 * DAY }),
    ]);
    const was = { one: h.get('1@INBOX')!, two: h.get('2@INBOX')! };
    const move = (from: string, to: string) => ({ kind: 'state' as const, source_id: from, recovered: true,
      state: { source_id: to, is_read: true, is_flagged: false, folder_or_label: 'INBOX' } });
    for (const event of [
      move('2@INBOX', 'renumbering-2-1@INBOX'),
      move('1@INBOX', 'renumbering-2-2@INBOX'),
      { kind: 'deleted' as const, source_id: '3@INBOX' },
      move('renumbering-2-1@INBOX', '1@INBOX'),
      move('renumbering-2-2@INBOX', '2@INBOX'),
    ]) await h.cb()(event);
    const rows = h.collection.list({ platform: 'mail', slug: SLUG, limit: 500 });
    expect(rows.map((row) => row.source_id).sort()).toEqual(['1@INBOX', '2@INBOX']);
    // Each email kept its own body and subject under its new UID.
    expect(h.get('1@INBOX')!.body_inline).toBe(was.two.body_inline);
    expect(h.get('1@INBOX')!.hot_fields.subject).toBe(was.two.hot_fields.subject);
    expect(h.get('2@INBOX')!.body_inline).toBe(was.one.body_inline);
    expect(h.get('2@INBOX')!.hot_fields.subject).toBe(was.one.hot_fields.subject);
    expect(h.get('1@INBOX')!.hot_fields).toMatchObject({ is_read: true, folder: 'INBOX', message_id: '1@INBOX' });
  });

  it('reads every page of a date range', async () => {
    const stored = Array.from({ length: 1_203 }, (_, i) => message(`p${i}`, { at: T0 - (i + 1) * 60_000 }));
    h = await newHarness(stored);
    const ids = await h.opts().storedIds!(T0 - DAY, T0);
    expect(ids).toHaveLength(1_203);
    expect(new Set(ids).size).toBe(1_203);
  });
});
