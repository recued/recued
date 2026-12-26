import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createStorageGate, type StorageGate } from '@recued/storage-gate';
import {
  createWarehouseEventBus,
  type WarehouseEvent,
  type WarehouseEventBus,
} from '@recued/warehouse-events';

import { createBlobStore, type BlobStore } from '../storage/blob-store.js';
import {
  buildRecord,
  mailChangedFields,
  mailSentByOwner,
  resolveMailMessageDirection,
  createMailCollection,
  type MailCollection,
  type MailCollectionConfig,
} from '../collections/mail/mail-collection.js';
import type {
  CanonicalMessage,
  MailProvider,
  ProviderSyncCallback,
  ProviderSyncEvent,
} from '../collections/mail/provider.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { makeCollectionHandlers } from '../collections/collection-handler.js';
import type { CollectionRecord, MailInboxListRequest } from '@recued/contracts';

const BIG_QUOTA = 100 * 1024 * 1024;
const OUTLOOK_INBOX = 'AAMk-outlook-inbox';

const mkMessage = (overrides: Partial<CanonicalMessage> = {}): CanonicalMessage => ({
  source_id: 'msg-1',
  from: 'alice@example.com',
  to: ['bob@example.com'],
  cc: [],
  subject: 'Q3 review',
  thread_id: 'T-1',
  folder_or_label: 'INBOX',
  direction: 'inbound',
  is_read: false,
  is_flagged: false,
  has_attachments: false,
  received_at: 1_700_000_000_000,
  body_text: 'body text contents',
  ...overrides,
});

// ────────────────────────────────────────────────────────────────
// Stub provider — scripted initialScan + manual push for live sync
// ────────────────────────────────────────────────────────────────

interface StubProviderHooks {
  kind?: 'gmail' | 'graph' | 'imap';
  now?: () => number;
  /** Called on `connect` — lets tests inject failures. */
  onConnect?: () => Promise<void>;
  /** Messages fed through `initialScan`. */
  scanMessages?: CanonicalMessage[];
  /** Called inside `initialScan` to abort after N messages when the
   *  returned callback value is `false`. */
  scanAbortAfter?: number;
  /** Reported via `provider.health()`. */
  health?: () => { last_successful_sync_at: number; error_count_24h: number; pending_queue_size: number };
  /** When set, initialScan throws with this message. */
  scanError?: string;
}

interface StubProviderHandle {
  provider: MailProvider;
  push: (event: ProviderSyncEvent) => Promise<void>;
  connectCalls: number;
  closeCalls: number;
  stopCalls: number;
}

const makeStubProvider = (slug: string, hooks: StubProviderHooks = {}): StubProviderHandle => {
  let syncCb: ProviderSyncCallback | null = null;
  let stopCalls = 0;
  let connectCalls = 0;
  let closeCalls = 0;
  const provider: MailProvider = {
    kind: hooks.kind ?? 'imap',
    slug,
    sendCapable: false,
    mutationCapable: false,
    accountEmail: '',
    ...(hooks.kind === 'graph' ? { inboxFolderId: async () => OUTLOOK_INBOX } : {}),
    async connect() {
      connectCalls++;
      if (hooks.onConnect) await hooks.onConnect();
    },
    async initialScan(opts) {
      if (hooks.scanError) throw new Error(hooks.scanError);
      const msgs = hooks.scanMessages ?? [];
      const abortAt = hooks.scanAbortAfter ?? Infinity;
      for (let i = 0; i < msgs.length; i++) {
        if (i >= abortAt) break;
        const cont = await opts.onMessage(msgs[i]);
        if (!cont) break;
      }
    },
    async startSync(cb) {
      syncCb = cb;
      return async () => { stopCalls++; syncCb = null; };
    },
    async close() { closeCalls++; },
    health() {
      return hooks.health?.() ?? { last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 };
    },
  };
  return {
    provider,
    push: async (event) => {
      if (!syncCb) throw new Error('push called before startSync');
      await syncCb(event);
    },
    get connectCalls() { return connectCalls; },
    get closeCalls() { return closeCalls; },
    get stopCalls() { return stopCalls; },
  };
};

// ────────────────────────────────────────────────────────────────
// Harness
// ────────────────────────────────────────────────────────────────

interface Harness {
  dir: string;
  db: Database.Database;
  gate: StorageGate;
  blobs: BlobStore;
  bus: WarehouseEventBus;
  events: WarehouseEvent[];
  stub: StubProviderHandle;
  collection: MailCollection;
  instances?: ReturnType<typeof createInstanceStore>;
  close(): Promise<void>;
}

const newHarness = (hooks: StubProviderHooks = {}, configOverrides: Partial<MailCollectionConfig> = {}): Harness => {
  const dir = mkdtempSync(join(tmpdir(), 'mail-collection-'));
  const dataDir = join(dir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(join(dataDir, 'test.db'));
  db.pragma('journal_mode = WAL');
  const gate = createStorageGate({ quota: BIG_QUOTA, reservePct: 10, surface: 'collection:mail:work' });
  const blobs = createBlobStore(join(dataDir, 'blobs'));
  const bus = createWarehouseEventBus();
  const events: WarehouseEvent[] = [];
  bus.subscribe('**', (e) => { events.push(e); });
  const stub = makeStubProvider('work', hooks);
  const instances = hooks.kind === 'gmail' || hooks.kind === 'graph' ? createInstanceStore({ db, now: hooks.now }) : undefined;
  instances?.upsert({ platform: 'mail', slug: 'work', adapter_type: stub.provider.kind, config: {},
    caps: { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' },
    auth_state: 'healthy', last_synced_at: null });
  const config: MailCollectionConfig = {
    backfill_days: 30,
    ...configOverrides,
  };
  const collection = createMailCollection({
    db, blobs, gate, bus, slug: 'work',
    provider: stub.provider,
    config: () => config, instances, now: hooks.now,
  });
  return {
    dir, db, gate, blobs, bus, events, stub, collection, instances,
    async close() {
      await collection.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

let h: Harness;
afterEach(async () => { await h?.close(); });

const inboxQuery = { slug: 'work', view: 'inbox', status: 'all', direction: 'all', attachments: false, limit: 30 } as const;
const snoozeFixture = async (kind: 'gmail' | 'graph' = 'gmail') => {
  const now = { at: 1_700_000_010_000 };
  const folder = kind === 'graph' ? OUTLOOK_INBOX : 'INBOX';
  h = newHarness({ kind, now: () => now.at, scanMessages: [
    mkMessage({ source_id: 'first', received_at: now.at - 300 }),
    mkMessage({ source_id: 'latest', received_at: now.at - 200 }),
    mkMessage({ source_id: 'other', thread_id: 'T-2', received_at: now.at - 100 }),
  ].map(message => ({ ...message, folder_or_label: folder })) });
  await h.collection.sync.start();
  const inbox = h.collection.inboxSnooze!;
  const anchor = h.collection.list({ platform: 'mail', slug: 'work', filters: { thread_id: 'T-1' } })[0]!;
  const incarnation = h.instances!.getIncarnation!('mail', 'work')!;
  const request = { slug: 'work', record_id: anchor.record_id, expected_incarnation: incarnation,
    expected_thread_id: 'T-1', expected_revision: null };
  const list = (query?: Partial<MailInboxListRequest>) => inbox.list({ ...inboxQuery, ...query }, folder);
  return { now, inbox, anchor, request, list, folder };
};

describe('D-423 — a mailbox looks for a new email now', () => {
  it('where its provider reads on a clock, and does nothing where it needs none', () => {
    h = newHarness();
    const lookNow = vi.fn();
    expect(() => { h.collection.lookNow!(); }).not.toThrow();
    Object.assign(h.stub.provider, { lookNow });
    h.collection.lookNow!();
    expect(lookNow).toHaveBeenCalledOnce();
  });
});

describe('Gmail Inbox snooze', () => {
  it('sets aside a whole thread and pages it back at its due time using the return order', async () => {
    const f = await snoozeFixture();
    const until = f.now.at + 1000;
    const snooze = f.inbox.change({ ...f.request, action: 'snooze', until });
    expect(f.list().records.map(row => row.source_id)).toEqual(['other']);
    expect(f.list({ view: 'snoozed' }).records).toMatchObject([{ source_id: 'latest', snoozed_until: until,
      snooze_scope: { expected_revision: snooze.revision, expected_incarnation: f.request.expected_incarnation } }]);
    expect(f.list().next_wake_at).toBe(until);
    expect(h.collection.get(f.anchor.record_id)).toEqual(f.anchor);
    f.now.at = until;
    const first = f.list({ limit: 1 }).records[0]!;
    expect(first).toMatchObject({ source_id: 'latest', received_at: f.anchor.received_at, sort_at: until, returned_at: until });
    expect(f.list({ before: { record_id: first.record_id, sort_at: first.sort_at } }).records.map(row => row.source_id))
      .toEqual(['other', 'first']);
    expect(f.list({ view: 'snoozed' }).records).toEqual([]);
  });

  it('returns on a new inbound provider arrival and refuses a stale or replaced mailbox snooze', async () => {
    const f = await snoozeFixture();
    const until = f.now.at + 10_000;
    const saved = f.inbox.change({ ...f.request, action: 'snooze', until });
    expect(() => f.inbox.change({ ...f.request, action: 'return' })).toThrow(expect.objectContaining({ code: 'resource_changed' }));
    const deliver = (message: CanonicalMessage) => h.stub.push({ kind: 'created', source_id: message.source_id, message });
    await deliver(mkMessage({ source_id: 'history', received_at: f.now.at + 50, provider_received_at: f.now.at - 1 }));
    await deliver(mkMessage({ source_id: 'sent', direction: 'outbound', provider_received_at: f.now.at + 1 }));
    expect(f.inbox.read('T-1')).toEqual(saved);
    f.now.at += 100;
    await deliver(mkMessage({ source_id: 'reply', received_at: f.now.at - 2000, provider_received_at: f.now.at }));
    expect(f.list().records[0]).toMatchObject({ source_id: 'reply', returned_at: f.now.at });
    expect(f.list({ view: 'snoozed' }).records).toHaveLength(0);
    const reopened = f.inbox.read('T-1')!;
    const snoozedAgain = f.inbox.change({ ...f.request, expected_revision: reopened.revision, action: 'snooze', until });
    const returned = f.inbox.change({ ...f.request, expected_revision: snoozedAgain.revision, action: 'return' });
    expect(returned.until).toBeNull();
    expect(f.list({ view: 'snoozed' }).records).toHaveLength(0);
    h.instances!.delete('mail', 'work');
    expect(h.db.prepare('SELECT COUNT(*) FROM mail_inbox_snoozes').pluck().get()).toBe(0);
    expect(() => f.inbox.change({ ...f.request, expected_revision: returned.revision, action: 'snooze', until }))
      .toThrow(expect.objectContaining({ code: 'resource_changed' }));
    expect(f.inbox.read('T-1')).toBeUndefined();
  });
});

describe('a snoozed conversation in the list of all saved mail', () => {
  it.each(['gmail', 'graph'] as const)('keeps its emails there and tells the app when they come back, over %s', async kind => {
    const f = await snoozeFixture(kind);
    const registry = createCollectionRegistry(); registry.register(h.collection);
    const { handlers } = makeCollectionHandlers({ registry })!;
    const list = async (client_kind?: string) => (await handlers['collection.list']({ platform: 'mail', slug: 'work' }, { client_kind } as never))
      .records.map(row => [row.source_id, row.snoozed_until]);
    const plain = [['other', undefined], ['latest', undefined], ['first', undefined]];
    expect(await list('webclient')).toEqual(plain);
    const until = f.now.at + 1000;
    const saved = f.inbox.change({ ...f.request, action: 'snooze', until }, f.folder);
    expect(await list('webclient')).toEqual([['other', undefined], ['latest', until], ['first', until]]);
    // Only the paired app: any other reader gets the saved emails as they are.
    expect(await list('bridge')).toEqual(plain);
    // Brought back by hand, then snoozed again until its time has come.
    const back = f.inbox.change({ ...f.request, expected_revision: saved.revision, action: 'return' }, f.folder);
    expect(await list('webclient')).toEqual(plain);
    f.inbox.change({ ...f.request, expected_revision: back.revision, action: 'snooze', until }, f.folder);
    f.now.at = until;
    expect(await list('webclient')).toEqual(plain);
  });
});

describe('Outlook Inbox snooze', () => {
  it('returns for a newly synced Inbox reply to the exact conversation', async () => {
    const f = await snoozeFixture('graph');
    const until = f.now.at + 60_000;
    expect(f.inbox.read('T-1')).toBeUndefined();
    expect(() => f.inbox.change({ ...f.request, action: 'snooze', until }, 'Inbox'))
      .toThrow(expect.objectContaining({ code: 'resource_changed' }));
    const saved = f.inbox.change({ ...f.request, action: 'snooze', until }, f.folder);
    const deliver = (sourceId: string, fields: Partial<CanonicalMessage> = {}) => h.stub.push({
      kind: 'updated', source_id: sourceId,
      message: mkMessage({ source_id: sourceId, folder_or_label: f.folder, received_at: f.now.at, provider_received_at: f.now.at, ...fields }),
    });
    f.now.at += 100;
    await deliver('old', { provider_received_at: f.now.at - 200 });
    await deliver('sent', { direction: 'outbound' });
    await deliver('filed', { folder_or_label: 'opaque-archive' });
    await deliver('different-thread', { thread_id: 'T-2' });
    expect(f.inbox.read('T-1')).toEqual(saved);
    expect(f.list().records.map(row => row.source_id)).toEqual(['different-thread', 'other']);
    f.now.at += 100;
    await deliver('reply');
    expect(f.list().records[0]).toMatchObject({ source_id: 'reply', returned_at: f.now.at });
    expect(f.list({ view: 'snoozed' }).records).toEqual([]);
    expect(f.inbox.read('T-1', f.folder)).toMatchObject({ until: null });
  });

  it('uses current Inbox membership when a snoozed Outlook message moves to a new source ID', async () => {
    const f = await snoozeFixture('graph');
    const until = f.now.at + 60_000;
    f.inbox.change({ ...f.request, action: 'snooze', until }, f.folder);
    const other = f.list().records.find(row => row.source_id === 'other')!;
    f.inbox.change({ ...f.request, record_id: other.record_id, expected_thread_id: 'T-2', action: 'snooze', until }, f.folder);
    const file = async (message: CollectionRecord, source_id: string) => {
      await h.stub.push({ kind: 'deleted', source_id: message.source_id });
      await h.stub.push({ kind: 'updated', source_id, message: mkMessage({
        source_id, thread_id: String(message.hot_fields.thread_id), folder_or_label: 'opaque-archive',
        received_at: message.received_at, provider_received_at: message.received_at,
      }) });
    };
    await file(f.anchor, 'moved-latest');
    await file(other, 'moved-other');
    expect(f.list().records).toEqual([]);
    expect(f.inbox.list({ ...inboxQuery, view: 'snoozed' }).records.map(row => row.source_id).sort())
      .toEqual(['moved-latest', 'moved-other']);
    f.now.at = until;
    expect(f.list().records).toMatchObject([{ source_id: 'first', received_at: until - 60_300, returned_at: until }]);
    expect(f.inbox.read('T-2', f.folder)).toBeUndefined();
  });
});

// ────────────────────────────────────────────────────────────────
// Initial scan
// ────────────────────────────────────────────────────────────────

describe('MailCollection — initial scan', () => {
  it('connects the provider and upserts every message', async () => {
    h = newHarness({
      scanMessages: [
        mkMessage({ source_id: 'a', subject: 'First', received_at: 1 }),
        mkMessage({ source_id: 'b', subject: 'Second', received_at: 2 }),
        mkMessage({ source_id: 'c', subject: 'Third', received_at: 3 }),
      ],
    });
    await h.collection.sync.start();
    expect(h.stub.connectCalls).toBe(1);
    const rows = h.collection.list({ platform: 'mail', slug: 'work' });
    expect(rows.length).toBe(3);
    expect(h.events.filter((e) => e.event_kind === 'created').length).toBe(3);
  });

  it('populates hot fields from the canonical message', async () => {
    h = newHarness({
      scanMessages: [mkMessage({
        source_id: 'a', from: 'p@x.com', to: ['q@x.com', 'r@x.com'],
        cc: ['c@x.com'], subject: 'hi', thread_id: 'T-9',
        folder_or_label: 'INBOX', is_read: true, has_attachments: true,
        labels: ['INBOX', 'IMPORTANT'],
      })],
    });
    await h.collection.sync.start();
    const row = h.collection.list({ platform: 'mail', slug: 'work' })[0];
    expect(row.hot_fields).toMatchObject({
      from: 'p@x.com',
      to: ['q@x.com', 'r@x.com'],
      cc: ['c@x.com'],
      subject: 'hi',
      thread_id: 'T-9',
      folder: 'INBOX',
      direction: 'inbound',
      is_read: true,
      has_attachments: true,
      labels: ['INBOX', 'IMPORTANT'],
      message_id: 'a',
    });
  });

  it('uses enrolled account headers only as a strong fallback for unknown provider direction', () => {
    expect(resolveMailMessageDirection(mkMessage({
      direction: 'unknown',
      from: 'customer@example.test',
      to: ['owner@example.test'],
    }), 'OWNER@example.test')).toBe('inbound');
    expect(resolveMailMessageDirection(mkMessage({
      direction: 'unknown',
      from: 'owner@example.test',
      to: ['customer@example.test'],
    }), 'owner@example.test')).toBe('outbound');
    expect(resolveMailMessageDirection(mkMessage({
      direction: 'unknown',
      from: 'customer@example.test',
      to: ['group@example.test'],
    }), 'owner@example.test')).toBe('unknown');
    expect(resolveMailMessageDirection(mkMessage({
      direction: 'inbound',
      from: 'owner@example.test',
      to: ['owner@example.test'],
    }), 'owner@example.test')).toBe('outbound');
  });

  it('D-417 — tells an email the owner sent, or is writing, from one that came; one sent only to themself came', () => {
    const sent = (email: { direction?: unknown; to?: unknown; cc?: unknown }) => mailSentByOwner(email, 'OWNER@example.test');
    expect(sent({ direction: 'outbound', to: ['books@accountant.example'], cc: [] })).toBe(true);
    expect(sent({ direction: 'outbound', to: ['owner@example.test'], cc: ['books@accountant.example'] })).toBe(true);
    expect(sent({ direction: 'draft', to: ['owner@example.test'] })).toBe(true);
    // Only hidden recipients: someone got it.
    expect(sent({ direction: 'outbound', to: [], cc: [] })).toBe(true);
    // A scanner or a phone sends what it made so.
    expect(sent({ direction: 'outbound', to: ['owner@example.test'], cc: ['Owner@Example.test'] })).toBe(false);
    expect(sent({ direction: 'inbound', to: ['owner@example.test'] })).toBe(false);
    expect(sent({ direction: 'unknown', to: ['group@example.test'] })).toBe(false);
    expect(sent({})).toBe(false);
  });

  it('⛔ D-417 — an email with the owner as its sender that came in says so on its row, and is none they sent', () => {
    const row = (overrides: Partial<CanonicalMessage>) => buildRecord(mkMessage({ from: 'owner@example.test', to: ['customer@example.test'], ...overrides }),
      () => 1, 'owner@example.test').record.hot_fields;
    const received = { headers: { received: 'from mx.example.test' } };
    for (const [email, came_in] of [
      [{ direction: 'inbound' }, true], [{ direction: 'unknown', ...received }, true], [{ direction: undefined, ...received }, true],
      // The mailbox's own record that they sent it, or no trace that it came.
      [{ direction: 'outbound', ...received }, undefined], [{ direction: 'unknown', headers: {} }, undefined], [{ direction: 'unknown' }, undefined],
    ] as const) {
      expect(row(email), JSON.stringify(email)).toMatchObject({ direction: 'outbound' });
      expect(row(email).came_in, JSON.stringify(email)).toBe(came_in);
      expect(mailSentByOwner(row(email), 'owner@example.test'), JSON.stringify(email)).toBe(came_in === undefined);
    }
    // Only where the two disagree: anyone else's email says how it came by itself.
    expect(row({ from: 'customer@example.test', to: ['owner@example.test'], direction: 'inbound', ...received })).not.toHaveProperty('came_in');
    // An email stored before says it once read again, which is no change of the email.
    const stored = { hot_fields: { direction: 'outbound' } };
    expect(mailChangedFields(stored as never, { hot_fields: { direction: 'outbound', came_in: true } } as never)).toEqual([]);
  });

  it('stores bodies ≤ 64 KB inline (FTS-indexed)', async () => {
    h = newHarness({
      scanMessages: [mkMessage({ source_id: 'a', body_text: 'Q3 planning notes' })],
    });
    await h.collection.sync.start();
    const row = h.collection.list({ platform: 'mail', slug: 'work' })[0];
    expect(row.body_inline).toBe('Q3 planning notes');
    expect(row.blob_hash).toBeUndefined();
    const hits = h.collection.search({ platform: 'mail', slug: 'work', query: 'planning' });
    expect(hits.length).toBe(1);
  });

  it('spills bodies > 64 KB to CAS (not FTS-indexed)', async () => {
    const big = 'x'.repeat(70 * 1024);
    h = newHarness({
      scanMessages: [mkMessage({ source_id: 'a', body_text: big })],
    });
    await h.collection.sync.start();
    const row = h.collection.list({ platform: 'mail', slug: 'work' })[0];
    expect(row.body_inline).toBeUndefined();
    expect(typeof row.blob_hash).toBe('string');
    // CAS blob matches — retrievable via the blob store.
    const fromCas = await h.blobs.get(row.blob_hash!);
    expect(fromCas?.toString('utf8')).toBe(big);
  });

  it('honors onMessage returning false (abort scan)', async () => {
    h = newHarness({
      scanMessages: [
        mkMessage({ source_id: 'a' }),
        mkMessage({ source_id: 'b' }),
        mkMessage({ source_id: 'c' }),
      ],
      scanAbortAfter: 2,
    });
    await h.collection.sync.start();
    expect(h.collection.list({ platform: 'mail', slug: 'work' }).length).toBe(2);
  });

  it('picks a folder from labels when provider omits folder_or_label', async () => {
    h = newHarness({
      scanMessages: [mkMessage({
        source_id: 'a', folder_or_label: '',
        labels: ['STARRED', 'INBOX'],
      })],
    });
    await h.collection.sync.start();
    const row = h.collection.list({ platform: 'mail', slug: 'work' })[0];
    expect(row.hot_fields.folder).toBe('INBOX');
  });
});

// ────────────────────────────────────────────────────────────────
// Live sync via stub push
// ────────────────────────────────────────────────────────────────

describe('MailCollection — live sync', () => {
  it('handles created → updated → deleted for a source_id', async () => {
    h = newHarness();
    await h.collection.sync.start();
    await h.stub.push({ kind: 'created', source_id: 'a', message: mkMessage({ source_id: 'a', subject: 'v1', is_read: false }) });
    await h.stub.push({ kind: 'updated', source_id: 'a', message: mkMessage({ source_id: 'a', subject: 'v1', is_read: true }) });
    await h.stub.push({ kind: 'deleted', source_id: 'a' });
    const kinds = h.events.map((e) => e.event_kind);
    expect(kinds).toEqual(['created', 'updated', 'deleted']);
    expect(h.collection.list({ platform: 'mail', slug: 'work' }).length).toBe(0);
  });

  it('rejects created/updated events with no message so they cannot be acknowledged', async () => {
    h = newHarness();
    await h.collection.sync.start();
    await expect(h.stub.push({ kind: 'created', source_id: 'x' } as ProviderSyncEvent))
      .rejects.toThrow('missing its message payload');
    expect(h.collection.list({ platform: 'mail', slug: 'work' }).length).toBe(0);
  });
});

// ────────────────────────────────────────────────────────────────
// What an update is (D-124)
// ────────────────────────────────────────────────────────────────

describe('the sender\'s name on a stored email', () => {
  it('is kept as one plain line, and is none where it names nobody or holds an address', () => {
    const name = (from_name?: string) => buildRecord(mkMessage({ from: 'riverside@garage.example', ...(from_name === undefined ? {} : { from_name }) }), () => 1)
      .record.hot_fields;
    expect(name('Riverside Garage')).toMatchObject({ from: 'riverside@garage.example', sender_name: 'Riverside Garage' });
    expect(name('  Riverside\r\n\tGarage\u202e ').sender_name).toBe('Riverside Garage');
    expect(name('Ødegård & Søn 🚗').sender_name).toBe('Ødegård & Søn 🚗');
    expect(name('x'.repeat(500)).sender_name).toHaveLength(200);
    // In a list the name stands where the address stood: one that shows another address could pass for it.
    for (const none of [undefined, '', ' \u202e ', '"-"', 'riverside@garage.example', 'service@bank.example', 'service＠bank.example']) {
      expect(name(none), String(none)).not.toHaveProperty('sender_name');
    }
  });

  it('comes to an email stored before it when its mailbox reads that email again, and wakes nothing', async () => {
    h = newHarness();
    await h.collection.sync.start();
    const email = mkMessage({ source_id: 'a', from: 'riverside@garage.example' });
    await h.stub.push({ kind: 'created', source_id: 'a', message: email });
    await h.stub.push({ kind: 'updated', source_id: 'a', message: { ...email, from_name: 'Riverside Garage' } });
    expect(h.collection.list({ platform: 'mail', slug: 'work' }).map((r) => r.hot_fields.sender_name)).toEqual(['Riverside Garage']);
    expect(h.events.map((e) => e.event_kind)).toEqual(['created']);
  });
});

describe('MailCollection — only a change is an update (D-124)', () => {
  it('emits nothing for a message a restart’s scan lists again as it was', async () => {
    h = newHarness({ scanMessages: [mkMessage({ source_id: 'a' }), mkMessage({ source_id: 'b', subject: 'Other' })] });
    await h.collection.sync.start();
    expect(h.events.map((e) => e.event_kind)).toEqual(['created', 'created']);
    // A restart: the same two messages, listed again.
    await h.collection.sync.stop();
    await h.collection.sync.start();
    expect(h.events.map((e) => e.event_kind)).toEqual(['created', 'created']);
  });

  it('names what changed: a flag, the folder with its labels, the body', async () => {
    h = newHarness();
    await h.collection.sync.start();
    const read = mkMessage({ source_id: 'a', is_read: true });
    const archived = { ...read, folder_or_label: 'Archive', labels: ['Archive'] };
    await h.stub.push({ kind: 'created', source_id: 'a', message: mkMessage({ source_id: 'a' }) });
    await h.stub.push({ kind: 'updated', source_id: 'a', message: read });
    await h.stub.push({ kind: 'updated', source_id: 'a', message: read });
    await h.stub.push({ kind: 'updated', source_id: 'a', message: archived });
    await h.stub.push({ kind: 'updated', source_id: 'a', message: { ...archived, body_text: 'edited' } });
    const redated = { ...archived, body_text: 'edited', received_at: 1_700_000_500_000 };
    await h.stub.push({ kind: 'updated', source_id: 'a', message: redated });
    // Its last label gone: the field goes, which is a change too.
    await h.stub.push({ kind: 'updated', source_id: 'a', message: { ...redated, labels: [] } });
    const updates = h.events.filter((e) => e.event_kind === 'updated');
    // The same state pushed twice is one update.
    expect(updates.map((e) => e.changed_fields)).toEqual([['is_read'], ['folder', 'labels'], ['body'], ['received_at'], ['labels']]);
    expect(updates[0]!.prev).toMatchObject({ is_read: false });
  });

  it('a verified mutation that changed nothing is no update; one that did, or a move, names what changed', async () => {
    h = newHarness({ scanMessages: [mkMessage({ source_id: 'a' })] });
    await h.collection.sync.start();
    const mail = h.collection as MailCollection;
    const id = h.collection.list({ platform: 'mail', slug: 'work' })[0]!.record_id;
    const before = h.events.length;
    // Marking an unread message unread.
    mail.applyVerifiedMutation(id, { source_id: 'a', is_read: false, is_flagged: false, folder_or_label: 'INBOX' });
    expect(h.events).toHaveLength(before);
    mail.applyVerifiedMutation(id, { source_id: 'a', is_read: true, is_flagged: false, folder_or_label: 'INBOX' });
    const moved = mail.applyVerifiedMutation(id, { source_id: 'a2', is_read: true, is_flagged: false, folder_or_label: 'Archive' });
    const updates = h.events.slice(before);
    expect(updates.map((e) => [e.event_kind, e.record_id, e.changed_fields])).toEqual([
      ['updated', id, ['is_read']],
      ['updated', moved!.record_id, ['folder', 'message_id']],
    ]);
  });
});

// ────────────────────────────────────────────────────────────────
// Lifecycle + health
// ────────────────────────────────────────────────────────────────

describe('MailCollection — lifecycle', () => {
  it('stop() calls stopSync + provider.close', async () => {
    h = newHarness();
    await h.collection.sync.start();
    await h.collection.close();
    expect(h.stub.stopCalls).toBe(1);
    expect(h.stub.closeCalls).toBe(1);
    expect(h.collection.health().state).toBe('disconnected');
  });

  it('flips state to error when provider.connect throws', async () => {
    h = newHarness({ onConnect: async () => { throw new Error('offline'); } });
    await expect(h.collection.sync.start()).rejects.toThrow(/offline/);
    expect(h.collection.health().state).toBe('error');
  });

  it('initialScan failures are logged but don\'t stop live sync', async () => {
    h = newHarness({ scanError: 'fetch failed' });
    await h.collection.sync.start();
    expect(h.collection.health().state).toBe('connected');
    // Live sync still works.
    await h.stub.push({ kind: 'created', source_id: 'a', message: mkMessage({ source_id: 'a' }) });
    expect(h.collection.list({ platform: 'mail', slug: 'work' }).length).toBe(1);
  });

  it('folds provider health into the collection health snapshot', async () => {
    h = newHarness({ health: () => ({ last_successful_sync_at: 42, error_count_24h: 7, pending_queue_size: 3 }) });
    await h.collection.sync.start();
    const h1 = h.collection.health();
    expect(h1.last_indexed_at).toBeGreaterThanOrEqual(42);
    expect(h1.error_count_24h).toBeGreaterThanOrEqual(7);
    expect(h1.pending_queue_size).toBe(3);
  });
});

// ────────────────────────────────────────────────────────────────
// Retention pass-through
// ────────────────────────────────────────────────────────────────

describe('MailCollection — retention', () => {
  it('D-413 slice 5 — runRetention deletes nothing: retention is off for mail, whatever its row once held', async () => {
    h = newHarness({}, { retention_days: 1 } as never);
    await h.collection.sync.start();
    const res = await h.collection.runRetention();
    expect(res).toMatchObject({ pruned_count: 0, skipped_reason: 'retention_disabled' });
  });
});
