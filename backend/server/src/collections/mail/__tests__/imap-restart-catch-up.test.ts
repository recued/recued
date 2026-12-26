/** An IMAP mailbox across a restart: the collection lists only the days since
 *  the last sync, and the folder's stored UID cursor brings in what was added
 *  while the server was down, a message moved in with an old date included.
 *  One read of every message's flags brings in what another mail client did
 *  meanwhile to mail older than those days: flags changed, messages deleted.
 *
 *  The real mail collection and the real IMAP provider, over a real IMAP
 *  server (the dev fixture). Every start used to list the whole window, 400
 *  days by default, fetching each message again.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { FileCollectionCaps } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { startImapFixture, type ImapFixture } from '../../../__tests__/helpers/imap-fixture.js';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createImapProvider } from '../imap-provider.js';
import { createMailCollection, type MailCollection } from '../mail-collection.js';
import type { MailProvider } from '../provider.js';

const SLUG = 'fixture';
const BIG_QUOTA = 100 * 1024 * 1024;
const DAY = 86_400_000;
const CAPS: FileCollectionCaps = {
  // The placeholder every mailbox is enrolled with (`enroll.ts`), IMAP's too.
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};

const raw = (id: string, subject: string): string => [
  'From: client@fixture.test', 'To: owner@fixture.test', `Subject: ${subject}`, `Message-ID: <${id}@fixture.test>`,
  'Date: Tue, 29 Sep 2026 12:00:00 +0000', 'Content-Type: text/plain; charset=UTF-8', '', subject, '',
].join('\r\n');
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY);

let cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

interface Harness {
  fixture: ImapFixture;
  collection: MailCollection;
  /** Each scan's window, in days. */
  scans: number[];
  /** The row of the message with this subject, as its hot fields hold it. */
  row(subject: string): { is_read?: boolean; is_flagged?: boolean } | undefined;
  /** Starts sync, and waits until the folder's cursor is stored. */
  firstStart(): Promise<void>;
  /** Runs `step` as the next scan begins, once the folder is open. */
  onNextScan(step: () => void): void;
}

const newHarness = async (): Promise<Harness> => {
  const fixture = await startImapFixture();
  cleanup.push(() => fixture.close());
  const dir = mkdtempSync(join(tmpdir(), 'imap-restart-'));
  const db = new Database(':memory:');
  cleanup.push(async () => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const instances = createInstanceStore({ db });
  instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'imap', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  const store = new Map<string, string>();
  const real = createImapProvider({
    slug: SLUG,
    config: () => ({ host: '127.0.0.1', port: fixture.port, secure: false, username: 'bench', password: 'bench-imap-password', folders: ['INBOX'] }),
    deliveryStore: {
      get: async (key) => store.get(key) ?? null,
      set: async (key, value) => { store.set(key, value); },
      delete: async (key) => { store.delete(key); },
    },
  });
  // Records each scan's window; everything else, `resumesFromCursor` included,
  // is the provider's own.
  const scans: number[] = [];
  let beforeScan: (() => void) | undefined;
  const provider = new Proxy(real, {
    get(target, key, receiver) {
      if (key === 'initialScan') {
        return (opts: Parameters<MailProvider['initialScan']>[0]) => {
          scans.push(opts.backfill_days);
          const step = beforeScan;
          beforeScan = undefined;
          step?.();
          return target.initialScan(opts);
        };
      }
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
  const collection: MailCollection = createMailCollection({
    db,
    blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: BIG_QUOTA, reservePct: 10, surface: `collection:mail:${SLUG}` }),
    bus: createWarehouseEventBus(),
    slug: SLUG,
    provider,
    config: () => ({ backfill_days: 400, retention_days: 3650, quota_bytes: BIG_QUOTA }),
    instances,
  });
  cleanup.push(() => collection.close());
  return {
    fixture,
    collection,
    scans,
    row: (subject) => collection.list({ platform: 'mail', slug: SLUG, limit: 500 })
      .find((record) => (record.hot_fields as { subject?: string }).subject === subject)?.hot_fields as
        { is_read?: boolean; is_flagged?: boolean } | undefined,
    async firstStart() {
      await collection.sync.start();
      await expect.poll(() => [...store.keys()].some((key) => key.startsWith(`imap.${SLUG}.cursor.`)), { timeout: 5_000 }).toBe(true);
    },
    onNextScan(step) { beforeScan = step; },
  };
};

describe('an IMAP mailbox across a restart', () => {
  it('lists only the days since the last sync, and its cursor brings in mail moved in meanwhile', async () => {
    const h = await newHarness();
    h.fixture.append(raw('first', 'Before the first start'), daysAgo(1));
    await h.firstStart();
    expect(h.scans).toEqual([400]);
    expect(h.row('Before the first start')).toBeDefined();
    await h.collection.sync.stop();

    // While the server is down: one message filed in from another folder, its
    // date seven months old, and one that arrived today.
    h.fixture.append(raw('moved-in', 'Filed from the archive'), daysAgo(200));
    h.fixture.append(raw('arrived', 'Arrived while down'), new Date());

    await h.collection.sync.start();
    expect(h.scans).toHaveLength(2);
    expect(h.scans[1]).toBeLessThanOrEqual(2);
    await expect.poll(() => h.row('Filed from the archive'), { timeout: 5_000 }).toBeDefined();
    expect(h.row('Arrived while down')).toBeDefined();
    expect(h.fixture.status().unsupported).toEqual([]);
  }, 30_000);

  it('brings in the flags changed and the messages deleted meanwhile, on mail older than the days it lists', async () => {
    const h = await newHarness();
    const read = h.fixture.append(raw('read', 'Read on the phone'), daysAgo(30), 'INBOX', []);
    const starred = h.fixture.append(raw('starred', 'Starred on the phone'), daysAgo(90));
    const deleted = h.fixture.append(raw('deleted', 'Deleted on the phone'), daysAgo(60));
    h.fixture.append(raw('kept', 'Left alone'), daysAgo(120));
    await h.firstStart();
    expect(h.row('Read on the phone')).toMatchObject({ is_read: false, is_flagged: false });
    expect(h.row('Starred on the phone')).toMatchObject({ is_read: true, is_flagged: false });
    expect(h.row('Deleted on the phone')).toBeDefined();
    await h.collection.sync.stop();

    // While the server is down, on another mail client.
    h.fixture.setFlags(read, ['\\Seen']);
    h.fixture.setFlags(starred, ['\\Seen', '\\Flagged']);
    h.fixture.remove(deleted);

    await h.collection.sync.start();
    expect(h.scans[1]).toBeLessThanOrEqual(2);
    await expect.poll(() => h.row('Deleted on the phone'), { timeout: 5_000 }).toBeUndefined();
    expect(h.row('Read on the phone')).toMatchObject({ is_read: true, is_flagged: false });
    expect(h.row('Starred on the phone')).toMatchObject({ is_read: true, is_flagged: true });
    expect(h.row('Left alone')).toMatchObject({ is_read: true, is_flagged: false });
    expect(h.fixture.status().unsupported).toEqual([]);
  }, 30_000);

  // The reset reached the folder's client as an 'error' event before anything
  // listened for one, and the server's crash handler exited. Had it not, the
  // folder would have listened on a dead connection until the next restart.
  it('survives a connection reset during its scan, and the folder reconnects and catches up', async () => {
    const h = await newHarness();
    h.fixture.append(raw('first', 'Before the first start'), daysAgo(1));
    await h.firstStart();
    await h.collection.sync.stop();

    h.fixture.append(raw('moved-in', 'Filed from the archive'), daysAgo(200));
    // A router drops the connection as the restart's scan begins.
    h.onNextScan(() => h.fixture.resetConnections());
    await h.collection.sync.start();
    await expect.poll(() => h.row('Filed from the archive'), { timeout: 5_000 }).toBeDefined();

    // The new connection hears the next drop, and catches up again.
    h.fixture.append(raw('later', 'Arrived after the reconnect'), new Date());
    h.fixture.dropConnections();
    await expect.poll(() => h.row('Arrived after the reconnect'), { timeout: 5_000 }).toBeDefined();
    expect(h.fixture.status().unsupported).toEqual([]);
  }, 30_000);
});
