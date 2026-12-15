/** D-413 slice 2 — the mailbox's side of a first read: live sync beside it when the provider allows, the owner's
 *  pause and resume, and how far the read has come. The instance row is real (SQLite); the provider is scripted, and
 *  each of its emails waits on the test when the test holds it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { FileCollectionCaps } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore, type CollectionInstanceStore } from '../../instance-store.js';
import { createMailCollection, mailRecordIdForSource, type MailCollection } from '../mail-collection.js';
import type {
  CanonicalMessage,
  MailProvider,
  MailSyncOutcome,
  MailSyncOutcomeListener,
  ProviderSyncCallback,
} from '../provider.js';

const SLUG = 'first-read';
const QUOTA = 100 * 1024 * 1024;
const T = 1_700_000_000_000;
const DAY = 86_400_000;
const CAPS: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' };

/** An email dated `daysAgo` by its Date header; `arrivedAt`, when given, is when its provider received it. */
const email = (id: string, daysAgo: number, arrivedAt?: number): CanonicalMessage => ({
  source_id: id, rfc_message_id: `<${id}@example.com>`, from: 'alice@example.com', to: ['me@example.com'], cc: [],
  subject: `Message ${id}`, thread_id: `thread-${id}`, folder_or_label: 'INBOX', is_read: false, is_flagged: false,
  has_attachments: false, received_at: T - daysAgo * DAY, body_text: 'hello',
  ...(arrivedAt === undefined ? {} : { provider_received_at: arrivedAt }),
});

/** Named places the scripted provider stops at, when the test holds them, and tells the test it reached. */
const stops = () => {
  const held = new Map<string, Promise<void>>();
  const releases = new Map<string, () => void>();
  const reached = new Map<string, { promise: Promise<void>; resolve: () => void }>();
  const arrival = (name: string) => {
    let entry = reached.get(name);
    if (!entry) {
      let resolve!: () => void;
      entry = { promise: new Promise<void>((r) => { resolve = r; }), resolve };
      reached.set(name, entry);
    }
    return entry;
  };
  return {
    hold(name: string) { held.set(name, new Promise<void>((r) => { releases.set(name, r); })); },
    release(name: string) { releases.get(name)?.(); },
    reached: (name: string) => arrival(name).promise,
    async pass(name: string) { arrival(name).resolve(); await held.get(name); },
  };
};

interface Script {
  liveBeside?: boolean;
  mail: CanonicalMessage[];
  /** What the provider says of its pace; none, and the mailbox measures it. */
  perMinute?: number;
  /** The first read fails, as a network outage fails it. */
  failFirst?: boolean;
  /** The first read fails as it reaches this email. */
  failAt?: string;
  /** Read again by a later read, as a copy held without its attachments is. */
  rereads?: string[];
}

const provider = (script: Script) => {
  const log: string[] = [];
  const at = stops();
  let scans = 0;
  let live: ProviderSyncCallback | undefined;
  const listeners = new Set<MailSyncOutcomeListener>();
  const fake: MailProvider = {
    kind: 'gmail', slug: SLUG, sendCapable: false, mutationCapable: false, accountEmail: 'me@example.com',
    ...(script.liveBeside ? { liveBesideFirstRead: true } : {}),
    async connect() {},
    async initialScan(opts) {
      scans += 1;
      log.push(`scan:${scans}`);
      if (script.failFirst && scans === 1) throw new Error('network unreachable');
      await at.pass(`page:${scans}`);
      log.push('access');
      opts.onAccessVerified?.();
      const held = await opts.storedMessages?.(script.mail.map((m) => m.source_id)) ?? new Map();
      const missing = script.mail.filter((m) => held.get(m.source_id)?.complete !== true
        || (scans > 1 && script.rereads?.includes(m.source_id) === true));
      const report = (read: number, through: number | null) => opts.onProgress?.({
        listed: script.mail.length, missing: missing.length, read, through,
        ...(script.perMinute !== undefined ? { per_minute: script.perMinute } : {}),
      });
      report(0, null);
      let read = 0;
      for (const m of missing) {
        await at.pass(`read:${scans}:${m.source_id}`);
        if (scans === 1 && m.source_id === script.failAt) throw new Error('network unreachable');
        const more = await opts.onMessage(m);
        // An email the mailbox did not keep (paused) is not reported, as Gmail does not.
        if (!more) { log.push(`stopped:${m.source_id}`); break; }
        read += 1;
        report(read, m.received_at);
      }
      await at.pass(`end:${scans}`);
      log.push(`scan-end:${scans}`);
    },
    async startSync(cb) {
      live = cb;
      log.push('live-start');
      return async () => { log.push('live-stop'); live = undefined; };
    },
    async close() {},
    health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
    onSyncOutcome(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return {
    fake, log, at,
    scans: () => scans,
    async deliver(m: CanonicalMessage) {
      if (!live) throw new Error('live sync is not running');
      await live({ kind: 'created', source_id: m.source_id, message: m });
    },
    report(outcome: MailSyncOutcome) { for (const l of listeners) l(outcome); },
  };
};

interface Harness {
  p: ReturnType<typeof provider>;
  collection: MailCollection;
  instances: CollectionInstanceStore;
  /** Each first landing: its id, whether the backfill was done, and whether it arrived after the first read began. */
  news: Array<[string, boolean, boolean]>;
  /** The mail events on the bus. */
  events: WarehouseEvent[];
  stored(): string[];
  row(): { backfill_complete: boolean; paused: unknown };
  /** When the mailbox's first read began, as the row holds it. */
  began(): unknown;
  advance(ms: number): void;
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.useRealTimers();
});

const harness = (script: Script): Harness => {
  const dir = mkdtempSync(join(tmpdir(), 'd413-first-read-'));
  const db = new Database(':memory:');
  let now = T;
  const instances = createInstanceStore({ db, now: () => now });
  instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'gmail', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  const p = provider(script);
  const news: Array<[string, boolean, boolean]> = [];
  const bus = createWarehouseEventBus();
  const events: WarehouseEvent[] = [];
  bus.subscribe('data.mail.**', (event) => { events.push(event); });
  const collection = createMailCollection({
    db,
    blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: QUOTA, reservePct: 10, surface: `collection:mail:${SLUG}` }),
    bus,
    slug: SLUG,
    provider: p.fake,
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: QUOTA }),
    now: () => now,
    firstScanRetryMs: 1_000,
    instances,
    onMessageStored: (msg, ctx) => { news.push([msg.source_id, ctx.backfill_complete, ctx.received_during_first_read === true]); },
  });
  cleanups.push(async () => {
    for (const scan of [1, 2, 3]) {
      for (const name of [`page:${scan}`, `end:${scan}`, ...script.mail.map((m) => `read:${scan}:${m.source_id}`)]) p.at.release(name);
    }
    await collection.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    p, collection, instances, news, events,
    began: () => (instances.get('mail', SLUG)!.config as Record<string, unknown>).first_read_started_at,
    stored: () => {
      const rows = new Set(collection.list({ platform: 'mail', slug: SLUG }).map((r) => r.record_id));
      return [...script.mail, email('new', 0)].map((m) => m.source_id).filter((id) => rows.has(mailRecordIdForSource(id))).sort();
    },
    row: () => {
      const row = instances.get('mail', SLUG)!;
      return { backfill_complete: row.backfill_complete, paused: (row.config as Record<string, unknown>).first_read_paused };
    },
    advance: (ms) => { now += ms; },
  };
};

const mail3 = [email('a', 1), email('b', 2), email('c', 3)];

describe('D-413 slice 2 — live sync beside a first read', () => {
  it('starts live sync once the read has shown the mailbox readable, and start() still waits for the whole read', async () => {
    const h = harness({ liveBeside: true, mail: mail3 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    expect(h.p.log).toEqual(['scan:1', 'access', 'live-start']);
    expect(h.row().backfill_complete).toBe(false);
    // Mail arriving during the read comes in at once, and (ruling 5) it is news: its provider received it after the
    // read began, though the read still runs.
    await h.p.deliver(email('new', 0, T + 60_000));
    expect(h.stored()).toContain('new');
    expect(h.news).toContainEqual(['new', false, true]);
    let started = false;
    void starting.then(() => { started = true; });
    await Promise.resolve();
    expect(started).toBe(false);
    h.p.at.release('read:1:b');
    await starting;
    expect(h.row().backfill_complete).toBe(true);
    expect(h.p.log).toEqual(['scan:1', 'access', 'live-start', 'scan-end:1']);
    expect(h.collection.firstRead()).toBeNull();
  });

  it('starts live sync of any other provider only once its read has ended (D-315: never beside it)', async () => {
    const h = harness({ mail: mail3 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    expect(h.p.log).toEqual(['scan:1', 'access']);
    h.p.at.release('read:1:b');
    await starting;
    expect(h.p.log).toEqual(['scan:1', 'access', 'scan-end:1', 'live-start']);
  });

  it('does not fail the read when a live poll fails beside it; a failure the read reports does', async () => {
    const h = harness({ liveBeside: true, mail: mail3 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    h.p.report({ phase: 'poll', ok: false, failure: 'transient', at: T });
    h.p.at.release('read:1:b');
    await starting;
    expect(h.row().backfill_complete).toBe(true);

    const g = harness({ liveBeside: true, mail: mail3 });
    g.p.at.hold('read:1:b');
    const again = g.collection.sync.start();
    await g.p.at.reached('read:1:b');
    g.p.report({ phase: 'initial_scan', ok: false, failure: 'transient', at: T });
    g.p.at.release('read:1:b');
    await again;
    expect(g.row().backfill_complete).toBe(false);
  });
});

describe('D-413 slice 2 — the owner pauses and resumes a first read', () => {
  it('a pause stops the read before its next email, keeps what it read, starts live sync, and no timer tries it again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = harness({ mail: mail3 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    await h.collection.setFirstReadPaused(true);
    h.p.at.release('read:1:b');
    await starting;
    expect(h.stored()).toEqual(['a']);
    expect(h.row()).toEqual({ backfill_complete: false, paused: true });
    // Paused, the mailbox still takes new mail.
    expect(h.p.log).toEqual(['scan:1', 'access', 'stopped:b', 'scan-end:1', 'live-start']);
    expect(h.collection.firstRead()).toEqual({ through: T - 1 * DAY, read: 1, total: 3, eta_ms: null, paused: true });
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(h.p.scans()).toBe(1);
  });

  it('a resume starts the read again, which reads only what is still missing, and completes it', async () => {
    const h = harness({ mail: mail3 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    await h.collection.setFirstReadPaused(true);
    h.p.at.release('read:1:b');
    await starting;
    await h.collection.setFirstReadPaused(false);
    await vi.waitFor(() => expect(h.row().backfill_complete).toBe(true));
    expect(h.p.scans()).toBe(2);
    expect(h.stored()).toEqual(['a', 'b', 'c']);
    expect(h.row().paused).toBeUndefined();
    // Live sync ran while paused; the resume stopped it, read again, and started it after.
    expect(h.p.log).toEqual(['scan:1', 'access', 'stopped:b', 'scan-end:1', 'live-start',
      'live-stop', 'scan:2', 'access', 'scan-end:2', 'live-start']);
  });

  it('a resume that comes while the read is still stopping for the pause starts it again once it has stopped', async () => {
    const h = harness({ mail: mail3 });
    h.p.at.hold('read:1:b');
    h.p.at.hold('end:1');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    await h.collection.setFirstReadPaused(true);
    h.p.at.release('read:1:b');
    await h.p.at.reached('end:1');
    await h.collection.setFirstReadPaused(false);
    h.p.at.release('end:1');
    await starting;
    await vi.waitFor(() => expect(h.row().backfill_complete).toBe(true));
    expect(h.p.scans()).toBe(2);
    expect(h.stored()).toEqual(['a', 'b', 'c']);
  });

  it('a read waiting to be tried again after a failure is not tried while paused, and is when resumed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = harness({ mail: mail3, failFirst: true });
    await h.collection.sync.start();
    expect(h.p.scans()).toBe(1);
    await h.collection.setFirstReadPaused(true);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(h.p.scans()).toBe(1);
    await h.collection.setFirstReadPaused(false);
    await vi.waitFor(() => expect(h.row().backfill_complete).toBe(true));
    expect(h.p.scans()).toBe(2);
  });

  it('a read that fails after the owner paused it is not tried again on a timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = harness({ mail: mail3, failAt: 'b' });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    await h.collection.setFirstReadPaused(true);
    h.p.at.release('read:1:b');
    await starting;
    expect(h.row()).toEqual({ backfill_complete: false, paused: true });
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(h.p.scans()).toBe(1);
  });

  it('keeps the pause when the mailbox is saved again, as it keeps its start date', async () => {
    const h = harness({ mail: mail3 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    await h.collection.setFirstReadPaused(true);
    h.instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'gmail', config: { backfill_days: 90 }, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
    expect(h.row().paused).toBe(true);
    h.p.at.release('read:1:b');
    await starting;
  });

  it('pausing a mailbox that has read its window writes nothing', async () => {
    const h = harness({ mail: mail3 });
    await h.collection.sync.start();
    await h.collection.setFirstReadPaused(true);
    expect(h.row()).toEqual({ backfill_complete: true, paused: undefined });
    expect(h.collection.firstRead()).toBeNull();
  });

  it('a pause that comes as the last email was read goes with the read, which is done', async () => {
    const h = harness({ mail: mail3 });
    h.p.at.hold('end:1');
    const starting = h.collection.sync.start();
    await h.p.at.reached('end:1');
    await h.collection.setFirstReadPaused(true);
    expect(h.row().paused).toBe(true);
    h.p.at.release('end:1');
    await starting;
    expect(h.row()).toEqual({ backfill_complete: true, paused: undefined });
  });
});

describe('D-413 slice 2 — how far a first read has come', () => {
  it('says how far back it has come, what is left and about how long at the provider\'s pace, and keeps how far back across a restart', async () => {
    const h = harness({ mail: [email('a', 1), email('b', 2), email('c', 3), email('d', 4)], perMinute: 60 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    // a read: 3 left of 4, at 60 a minute.
    expect(h.collection.firstRead()).toEqual({ through: T - 1 * DAY, read: 1, total: 4, eta_ms: 3_000, paused: false });
    await h.collection.setFirstReadPaused(true);
    h.p.at.release('read:1:b');
    await starting;
    // Paused, it is not getting anywhere: no time left to show.
    expect(h.collection.firstRead()).toMatchObject({ paused: true, eta_ms: null, read: 1 });
    h.p.at.hold('read:2:b');
    h.p.at.hold('read:2:c');
    await h.collection.setFirstReadPaused(false);
    await h.p.at.reached('read:2:b');
    // Started again, it has listed: b, c and d are missing. How far back the first read came is kept meanwhile.
    expect(h.collection.firstRead()).toEqual({ through: T - 1 * DAY, read: 0, total: 3, eta_ms: 3_000, paused: false });
    h.p.at.release('read:2:b');
    await h.p.at.reached('read:2:c');
    expect(h.collection.firstRead()).toMatchObject({ through: T - 2 * DAY, read: 1, total: 3 });
    h.p.at.release('read:2:c');
    await vi.waitFor(() => expect(h.row().backfill_complete).toBe(true));
    expect(h.collection.firstRead()).toBeNull();
  });

  it('never says it has come less far back when a restarted read reads something newer again', async () => {
    // a is read again (held without its attachments): newer than where the read had come to.
    const h = harness({ mail: mail3, rereads: ['a'] });
    h.p.at.hold('read:1:c');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:c');
    await h.collection.setFirstReadPaused(true);
    h.p.at.release('read:1:c');
    await starting;
    expect(h.collection.firstRead()?.through).toBe(T - 2 * DAY);
    h.p.at.hold('read:2:c');
    await h.collection.setFirstReadPaused(false);
    await h.p.at.reached('read:2:c');
    expect(h.collection.firstRead()).toMatchObject({ through: T - 2 * DAY, read: 1 });
    h.p.at.release('read:2:c');
    await vi.waitFor(() => expect(h.row().backfill_complete).toBe(true));
  });

  it('measures the pace it has read at when the provider names none, once it has read a few', async () => {
    const mail = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((id, i) => email(id, i + 1));
    const h = harness({ mail });
    h.p.at.hold('read:1:m6');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:m6');
    h.advance(60_000);
    // 5 read in a minute: 2 left, about 24 s.
    expect(h.collection.firstRead()).toMatchObject({ read: 5, total: 7, eta_ms: 24_000 });
    h.p.at.release('read:1:m6');
    await starting;
  });
});

describe('D-413 ruling 5 — mail received after a first read began is new while the read runs', () => {
  const created = (h: Harness) => h.events.filter((e) => e.event_kind === 'created')
    .map((e) => [e.record_id, e.received_during_first_read === true, e.in_drain === true]);

  it('by the provider\'s own date, whichever way it comes in; mail from before stays the read\'s', async () => {
    // a: the read's (received before it began). b: received after it began, and still listed by the read.
    const h = harness({ liveBeside: true, mail: [email('a', 1, T - DAY), email('b', 0, T + 30_000), email('c', 3, T - 3 * DAY)] });
    h.p.at.hold('read:1:c');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:c');
    expect(h.began()).toBe(T);
    // Live sync, meanwhile: new mail; an old email its provider received long ago (relabelled into view); one whose
    // Date header says the future but whose provider gave no date of its own.
    await h.p.deliver(email('n', 0, T + 120_000));
    await h.p.deliver(email('o', 5, T - 5 * DAY));
    await h.p.deliver({ ...email('x', 0), received_at: T + DAY });
    h.p.at.release('read:1:c');
    await starting;
    expect(h.news).toEqual([
      ['a', false, false], ['b', false, true], ['n', false, true], ['o', false, false], ['x', false, false], ['c', false, false],
    ]);
    const ids = new Map(['a', 'b', 'n', 'o', 'x', 'c'].map((id) => [mailRecordIdForSource(id), id]));
    expect(created(h).map(([id, fresh, drain]) => [ids.get(id as string), fresh, drain])).toEqual([
      ['a', false, false], ['b', true, false], ['n', true, false], ['o', false, false], ['x', false, false], ['c', false, false],
    ]);
  });

  it('keeps when the read began across a restart and when the mailbox is saved again, and forgets it once the read is done', async () => {
    const h = harness({ mail: mail3 });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    expect(h.began()).toBe(T);
    await h.collection.setFirstReadPaused(true);
    h.p.at.release('read:1:b');
    await starting;
    h.advance(60 * 60_000);
    h.instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'gmail', config: { backfill_days: 90 }, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
    expect(h.began()).toBe(T);
    // Resumed an hour on, the read starts again: it began when it first began.
    h.p.at.hold('page:2');
    await h.collection.setFirstReadPaused(false);
    await h.p.at.reached('page:2');
    expect(h.began()).toBe(T);
    h.p.at.release('page:2');
    await vi.waitFor(() => expect(h.row().backfill_complete).toBe(true));
    expect(h.p.scans()).toBe(2);
    expect(h.began()).toBeUndefined();
    // Done: what arrives now is news by the backfill state alone.
    await h.p.deliver(email('later', 0, T + 2 * 60 * 60_000));
    expect(h.news.at(-1)).toEqual(['later', true, false]);
  });

  it('never makes new a copy fetched again after a purge, whatever its provider says', async () => {
    const h = harness({ liveBeside: true, mail: mail3 });
    // The owner moved the start date back: copies dated before 5 days ago come back from the purge.
    h.instances.updateRelist!('mail', SLUG, { from: T - 10 * DAY, until: T - 5 * DAY });
    h.p.at.hold('read:1:b');
    const starting = h.collection.sync.start();
    await h.p.at.reached('read:1:b');
    await h.p.deliver(email('back', 7, T + 60_000));
    h.p.at.release('read:1:b');
    await starting;
    expect(h.news.find(([id]) => id === 'back')).toEqual(['back', false, false]);
  });
});
