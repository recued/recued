/** D-413: an IMAP mailbox restarts while its first read is unfinished, and the read fails partway.
 *
 *  ⛔ STANDALONE (`STANDALONE_DRIVES` in `vitest.config.ts`): out of every run, the full sweep's included. The owner,
 *  2026-12-11: *"outside of the suite so that it won't be used on the full-sweep"*. Run it alone:
 *  `npm run test:d413-imap-restart` (`RECUED_D413_IMAP_RESTART=1`).
 *
 *  No live mailbox holds enough mail for a read that fails partway (the owner: *"we dont have a large enough imap to
 *  test, is it possible to mock it?"*). So the real mail collection and the real IMAP provider read the dev fixture
 *  (`startImapFixture`) over a socket, with stock imapflow between them. INBOX holds 250 emails, so a read asks for
 *  them in FETCHes of 100, and the fixture drops every connection as the first FETCH's last email is stored: the read
 *  fails partway through INBOX, before it reaches Sent. `d-413-imap-first-read-pause.test.ts` holds a paused read; this
 *  holds a failed one, across a restart:
 *  - a failed read keeps what it stored, and live sync runs: each folder signs in again, and its catch-up stores the
 *    folder's cursor;
 *  - after a restart, the email the owner sent while the server was down, in a folder the failed read listed and did
 *    not reach, comes in by live sync's catch-up before the read is tried again (`listedUnread`, 2026-12-06), as news;
 *  - the email that arrived in INBOX meanwhile comes in once, by the read, as news: the first read's start is kept
 *    across the restart (ruling 5);
 *  - the catch-up leaves the older mail the read listed and did not read for the read's retry;
 *  - the retry reads only what is still missing, every email is stored once, and the first read completes.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { FileCollectionCaps } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { startImapFixture, type ImapFixture } from '../../../__tests__/helpers/imap-fixture.js';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore, type CollectionInstanceStore } from '../../instance-store.js';
import { createImapProvider } from '../imap-provider.js';
import { createMailCollection, mailRecordIdForSource, type MailCollection } from '../mail-collection.js';
import type { MailProvider } from '../provider.js';

/** Asked for by its own variable alone (`npm run test:d413-imap-restart`). */
const ASKED = process.env.RECUED_D413_IMAP_RESTART === '1';

const SLUG = 'work';
const QUOTA = 100 * 1024 * 1024;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** As many emails as a first read asks for in one FETCH (`IMAP_FIRST_READ_BATCH`). */
const BATCH = 100;
const INBOX_SIZE = 250;
const CAPS: FileCollectionCaps = {
  // The placeholder every mailbox is enrolled with (`enroll.ts`), IMAP's too.
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};

const raw = (name: string, date: Date): string => [
  'From: client@fixture.test', 'To: bench@fixture.test', `Subject: ${name}`, `Message-ID: <${name}@fixture.test>`,
  `Date: ${date.toUTCString()}`, 'Content-Type: text/plain; charset=UTF-8', '', `Mail ${name}`, '',
].join('\r\n');
const ago = (ms: number): Date => new Date(Date.now() - ms);
const settle = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

interface Mailbox {
  collection: MailCollection;
  /** Each email stored, in order: its source id; whether it is news (D-413 ruling 5, as `mail-ingest.ts` reads it:
   *  stored once the read is done, or received after the read began); and how many reads had begun by then. */
  landed: Array<{ id: string; news: boolean; reads: number }>;
  /** Each time an email was stored: its source id, and whether it was the first time. */
  upserts: Array<[string, boolean]>;
  /** As each read began (`initialScan`): how many emails had landed. */
  reads: number[];
  /** Called as each email lands, with how many have landed. */
  onLand?: (count: number) => void;
}

describe.skipIf(!ASKED)('D-413: an IMAP first read fails partway after a restart', () => {
  let fixture: ImapFixture;
  let db: Database.Database;
  let dir: string;
  let instances: CollectionInstanceStore;
  /** The provider's stored state (`deliveryStore`): each folder's UID cursor. It outlives a collection, as on a server. */
  let store: Map<string, string>;
  /** INBOX's emails' source ids, oldest first. UIDs go up, so the newest has the highest, and a read takes it first. */
  let inbox: string[];
  /** Sent's two, 12 and 11 days old. */
  let sent: string[];
  const opened: MailCollection[] = [];

  beforeEach(async () => {
    fixture = await startImapFixture();
    db = new Database(':memory:');
    dir = mkdtempSync(join(tmpdir(), 'd413-imap-restart-'));
    instances = createInstanceStore({ db });
    instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'imap', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
    store = new Map();
    inbox = [];
    for (let hours = INBOX_SIZE; hours >= 1; hours -= 1) {
      inbox.push(`${fixture.append(raw(`inbox-${hours}`, ago(hours * HOUR)), ago(hours * HOUR), 'INBOX')}@INBOX`);
    }
    sent = [12, 11].map((days) => `${fixture.append(raw(`sent-${days}`, ago(days * DAY)), ago(days * DAY), 'Sent')}@Sent`);
  });

  afterEach(async () => {
    for (const collection of opened.splice(0).reverse()) await collection.close();
    await fixture.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The mailbox as a server runs it: a new provider and collection over the same database and stored state. A failed
   *  read is tried again after `retryMs`; a folder whose connection went signs in again after 20 ms. */
  const open = (retryMs: number): Mailbox => {
    const box: Mailbox = { collection: undefined as unknown as MailCollection, landed: [], upserts: [], reads: [] };
    const real = createImapProvider({
      slug: SLUG,
      config: () => ({
        host: '127.0.0.1', port: fixture.port, secure: false, username: 'bench', password: 'bench-imap-password',
        folders: ['INBOX', 'Sent'], reconnectInitialMs: 20,
      }),
      deliveryStore: {
        get: async (key) => store.get(key) ?? null,
        set: async (key, value) => { store.set(key, value); },
        delete: async (key) => { store.delete(key); },
      },
    });
    // Notes as each read begins; everything else is the provider's own.
    const provider = new Proxy(real, {
      get(target, key, receiver) {
        if (key === 'initialScan') {
          return (scanOpts: Parameters<MailProvider['initialScan']>[0]) => {
            box.reads.push(box.landed.length);
            return target.initialScan(scanOpts);
          };
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    box.collection = createMailCollection({
      db,
      blobs: createBlobStore(join(dir, 'blobs')),
      gate: createStorageGate({ quota: QUOTA, reservePct: 10, surface: `collection:mail:${SLUG}` }),
      bus: createWarehouseEventBus(),
      slug: SLUG,
      provider,
      config: () => ({ backfill_days: 30 }),
      instances,
      firstScanRetryMs: retryMs,
      onMessageStored: (msg, ctx) => {
        box.landed.push({
          id: msg.source_id,
          news: ctx.backfill_complete || ctx.received_during_first_read === true,
          reads: box.reads.length,
        });
        box.onLand?.(box.landed.length);
      },
      onMessageUpserted: (msg, ctx) => { box.upserts.push([msg.source_id, ctx.first_seen]); },
    });
    opened.push(box.collection);
    return box;
  };

  const row = () => {
    const found = instances.get('mail', SLUG)!;
    const config = found.config as Record<string, unknown>;
    return { backfill_complete: found.backfill_complete, paused: config.first_read_paused, began: config.first_read_started_at };
  };
  /** The source ids among `ids` the mailbox holds a row for, and how many rows it holds in all. */
  const stored = (box: Mailbox, ids: string[]): { ids: string[]; rows: number } => {
    const rows = box.collection.list({ platform: 'mail', slug: SLUG, limit: 500 }).map((r) => r.record_id);
    const held = new Set(rows);
    return { ids: ids.filter((id) => held.has(mailRecordIdForSource(id))).sort(), rows: rows.length };
  };
  const cursors = (): number => [...store.keys()].filter((key) => key.startsWith(`imap.${SLUG}.cursor.`)).length;
  /** The server stops: the mailbox's connections end, and what it stored stays. */
  const close = async (box: Mailbox): Promise<void> => {
    opened.splice(opened.indexOf(box.collection), 1);
    await box.collection.close();
  };

  it('live sync brings in what came while the server was down; the retry reads the rest, each email once', async () => {
    // The first start. The read stores INBOX's 100 newest, and its connection drops as the 100th is stored.
    const first = open(60_000);
    first.onLand = (count) => { if (count === BATCH) fixture.dropConnections(); };
    await first.collection.sync.start();
    // Live sync ran after the failed read: each folder signed in again, and its catch-up stored the folder's cursor.
    await expect.poll(cursors, { timeout: 5_000, interval: 25 }).toBe(2);
    expect(first.reads).toEqual([0]);
    expect(first.landed.map((l) => l.id).sort()).toEqual(inbox.slice(-BATCH).sort());
    expect(first.landed.every((l) => !l.news && l.reads === 1)).toBe(true);
    const began = row().began;
    expect(row()).toMatchObject({ backfill_complete: false, paused: undefined, began: expect.any(Number) });
    await close(first);

    // While the server is down: an email arrives, and the owner sends one from the phone. A mailbox dates mail to the
    // second, so both are dated more than a second after the read began, and the restart comes more than a second
    // after them: were the read's start not kept across the restart, neither would count as news.
    await settle(Math.max(0, Number(began) + 1_100 - Date.now()));
    const arrived = `${fixture.append(raw('arrived-while-down', new Date()), new Date(), 'INBOX')}@INBOX`;
    const sentWhileDown = `${fixture.append(raw('sent-while-down', new Date()), new Date(), 'Sent')}@Sent`;
    await settle(1_100);

    // The restart. The read lists both folders, stores INBOX's 100 newest still missing (the email that arrived among
    // them), and its connection drops again as the 100th is stored, before the read reaches Sent.
    const second = open(4_000);
    second.onLand = (count) => { if (count === BATCH) fixture.dropConnections(); };
    await second.collection.sync.start();
    // Live sync's catch-up brings the sent email in, from Sent's stored cursor, before the read is tried again. Before
    // D-413's fix (2026-12-06) the catch-up took every UID the read had listed as known, so it waited for the retry.
    await expect.poll(() => second.landed.map((l) => l.id), { timeout: 10_000, interval: 25 }).toContain(sentWhileDown);
    expect(second.landed.find((l) => l.id === sentWhileDown)).toEqual({ id: sentWhileDown, news: true, reads: 1 });

    // The retry reads the rest, and the first read is done.
    await expect.poll(() => row().backfill_complete, { timeout: 15_000, interval: 25 }).toBe(true);
    // As the retry began, the mailbox had the read's 100 and the catch-up's one: the catch-up left the older mail the
    // read listed, in INBOX and in Sent, below their cursors, for the retry.
    expect(second.reads).toEqual([0, BATCH + 1]);
    const byRead = second.landed.slice(0, BATCH);
    expect(byRead.map((l) => l.id).sort()).toEqual([arrived, ...inbox.slice(-(2 * BATCH - 1), -BATCH)].sort());
    expect(byRead.every((l) => l.reads === 1 && l.news === (l.id === arrived))).toBe(true);
    expect(second.landed[BATCH]).toEqual({ id: sentWhileDown, news: true, reads: 1 });
    const byRetry = second.landed.slice(BATCH + 1);
    expect(byRetry.map((l) => l.id).sort()).toEqual([...inbox.slice(0, INBOX_SIZE - (2 * BATCH - 1)), ...sent].sort());
    expect(byRetry.every((l) => !l.news && l.reads === 2)).toBe(true);

    // Every email stored once, the catch-up's included, and none twice.
    expect([...first.upserts, ...second.upserts].filter(([, firstTime]) => !firstTime)).toEqual([]);
    const all = [...inbox, ...sent, arrived, sentWhileDown];
    expect(stored(second, all)).toEqual({ ids: [...all].sort(), rows: all.length });
    // Mail received after the read began is news, and only that.
    expect(second.landed.filter((l) => l.news).map((l) => l.id).sort()).toEqual([arrived, sentWhileDown].sort());
    expect(row()).toEqual({ backfill_complete: true, paused: undefined, began: undefined });
    expect(instances.get('mail', SLUG)?.auth_state).toBe('healthy');
    expect(fixture.status().unsupported).toEqual([]);
  }, 30_000);
});
