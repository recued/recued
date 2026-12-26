/** D-413 slice 2: the owner pauses an IMAP mailbox's first read, then resumes it.
 *
 *  Not checked live (§17): the realm's Yandex account holds too little mail for a read long enough to pause. The owner:
 *  *"imap pause should be fine to be mocked"*. So the real mail collection and the real IMAP provider read the dev
 *  fixture (`startImapFixture`) over a socket, with stock imapflow between them, and the Pause comes as an email lands,
 *  as a click between two emails does. `d-413-mail-first-read.test.ts` holds the mailbox's side, with a scripted
 *  provider. What is IMAP's own is here:
 *  - the read stops inside a FETCH whose other emails are still on the wire, and the folder's connection then serves
 *    live sync (imapflow drains the rest of that FETCH);
 *  - live sync's first catch-up takes only mail newer than the folder's listing, never the old mail the read listed and
 *    had not read yet;
 *  - a folder the read had not reached waits for the resume;
 *  - a resume (a stop, then a new connection from the stored cursor) reads only what is still missing;
 *  - a restart while paused reads nothing, and its restart check (`reconcile`) leaves the rows be.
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

const SLUG = 'work';
const QUOTA = 100 * 1024 * 1024;
const DAY = 86_400_000;
const CAPS: FileCollectionCaps = {
  // The placeholder every mailbox is enrolled with (`enroll.ts`), IMAP's too.
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};

const raw = (name: string, date: Date): string => [
  'From: client@fixture.test', 'To: bench@fixture.test', `Subject: ${name}`, `Message-ID: <${name}@fixture.test>`,
  `Date: ${date.toUTCString()}`, 'Content-Type: text/plain; charset=UTF-8', '', `Mail ${name}`, '',
].join('\r\n');
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY);

let fixture: ImapFixture;
let db: Database.Database;
let dir: string;
let instances: CollectionInstanceStore;
/** The provider's stored state (`deliveryStore`): each folder's UID cursor. It outlives a collection, as on a server. */
let store: Map<string, string>;
/** The test mail's source ids: INBOX's by age in days (1 to 10), and Sent's (11 and 12 days old). */
let inbox: Map<number, string>;
let sent: string[];
const opened: MailCollection[] = [];

beforeEach(async () => {
  fixture = await startImapFixture();
  db = new Database(':memory:');
  dir = mkdtempSync(join(tmpdir(), 'd413-imap-pause-'));
  instances = createInstanceStore({ db });
  instances.upsert({ platform: 'mail', slug: SLUG, adapter_type: 'imap', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  store = new Map();
  // Oldest first, so the newest has the highest UID: the read takes the highest UID first, so the newest comes first.
  inbox = new Map();
  for (let days = 10; days >= 1; days -= 1) {
    inbox.set(days, `${fixture.append(raw(`inbox-${days}`, daysAgo(days)), daysAgo(days), 'INBOX')}@INBOX`);
  }
  sent = [12, 11].map((days) => `${fixture.append(raw(`sent-${days}`, daysAgo(days)), daysAgo(days), 'Sent')}@Sent`);
});

afterEach(async () => {
  for (const collection of opened.splice(0).reverse()) await collection.close();
  await fixture.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Mailbox {
  collection: MailCollection;
  /** Each email stored, in order: its source id, and whether it is news (D-413 ruling 5, as `mail-ingest.ts` reads
   *  it): stored once the read is done, or received after the read began. */
  landed: Array<{ id: string; news: boolean }>;
  /** Each time an email was stored: its source id, and whether it was the first time. */
  upserts: Array<[string, boolean]>;
  /** Called as each email lands, with how many have landed. */
  onLand?: (count: number) => void;
}

/** The mailbox as a server runs it: a new provider and collection over the same database and stored state. */
const open = (): Mailbox => {
  const box: Mailbox = { collection: undefined as unknown as MailCollection, landed: [], upserts: [] };
  box.collection = createMailCollection({
    db,
    blobs: createBlobStore(join(dir, 'blobs')),
    gate: createStorageGate({ quota: QUOTA, reservePct: 10, surface: `collection:mail:${SLUG}` }),
    bus: createWarehouseEventBus(),
    slug: SLUG,
    provider: createImapProvider({
      slug: SLUG,
      config: () => ({
        host: '127.0.0.1', port: fixture.port, secure: false, username: 'bench', password: 'bench-imap-password',
        folders: ['INBOX', 'Sent'],
      }),
      deliveryStore: {
        get: async (key) => store.get(key) ?? null,
        set: async (key, value) => { store.set(key, value); },
        delete: async (key) => { store.delete(key); },
      },
    }),
    config: () => ({ backfill_days: 30 }),
    instances,
    // A failed read would be tried again within a tenth of a second: what is waited for below is far longer.
    firstScanRetryMs: 100,
    onMessageStored: (msg, ctx) => {
      box.landed.push({ id: msg.source_id, news: ctx.backfill_complete || ctx.received_during_first_read === true });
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
const storedIds = (box: Mailbox): string[] => {
  const rows = new Set(box.collection.list({ platform: 'mail', slug: SLUG, limit: 500 }).map((r) => r.record_id));
  return [...inbox.values(), ...sent, ...box.landed.map((l) => l.id)]
    .filter((id, at, all) => all.indexOf(id) === at && rows.has(mailRecordIdForSource(id))).sort();
};
const signIns = (): number => fixture.status().events.filter((event) => event.command === 'AUTHENTICATE').length;
/** How many FETCHes asked for exactly these emails. The fixture's events do not name a folder, but no INBOX FETCH
 *  here asks for exactly Sent's two. */
const fetchesOf = (ids: string[]): number => {
  const uids = ids.map((id) => Number(id.slice(0, id.indexOf('@')))).sort((a, b) => a - b);
  return fixture.status().events.filter((event) => event.command === 'UID FETCH result'
    && JSON.stringify([...(event.uids ?? [])].sort((a, b) => a - b)) === JSON.stringify(uids)).length;
};
const cursors = (): number => [...store.keys()].filter((key) => key.startsWith(`imap.${SLUG}.cursor.`)).length;
const pause = async (box: Mailbox): Promise<void> => box.collection.setFirstReadPaused(true);
/** The server stops: the mailbox's connections end, and what it stored stays. */
const close = async (box: Mailbox): Promise<void> => {
  opened.splice(opened.indexOf(box.collection), 1);
  await box.collection.close();
};
const settle = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

describe('D-413: the owner pauses an IMAP first read', () => {
  it('stops it inside a FETCH; live sync then runs on that connection and takes only new mail; a resume reads the rest once', async () => {
    const box = open();
    let fresh = '';
    box.onLand = (count) => {
      if (count !== 3) return;
      // Mail arrives as the owner clicks Pause, with the read part of the way through the folder's emails.
      fresh = `${fixture.append(raw('new', new Date()), new Date(Date.now() + 60_000))}@INBOX`;
      void pause(box);
    };
    await box.collection.sync.start();
    // Live sync started on the connection the read stopped on: its first catch-up brought the new email in.
    await expect.poll(() => box.landed.map((l) => l.id), { timeout: 5_000, interval: 25 }).toContain(fresh);

    // Three of INBOX's emails and the new one; not INBOX's other seven, nor Sent, which the read had not reached. Which
    // three is the server's to say: the read asks for the highest UIDs first, 100 at a time, and a server answers a
    // FETCH in its own order (the fixture's is the folder's, oldest first), so this does not name them.
    expect(box.landed).toHaveLength(4);
    expect(box.landed.slice(0, 3)).toEqual(box.landed.slice(0, 3).map(({ id }) => ({ id, news: false })));
    expect(box.landed.slice(0, 3).every(({ id }) => [...inbox.values()].includes(id))).toBe(true);
    expect(box.landed[3]).toEqual({ id: fresh, news: true });
    expect(row()).toMatchObject({ backfill_complete: false, paused: true });
    expect(instances.get('mail', SLUG)?.auth_state).toBe('healthy');
    expect(box.collection.firstRead()).toMatchObject({ read: 3, total: 12, paused: true, eta_ms: null });
    // Sent was listed, for its flags, and not read: the read stopped in INBOX, and it is the next folder.
    expect(fetchesOf(sent)).toBe(1);
    // No timer tries the read again while it is paused.
    const signedIn = signIns();
    await settle(600);
    expect(signIns()).toBe(signedIn);
    expect(box.landed).toHaveLength(4);

    // More mail before the resume. Nothing fetches it yet (IDLE starts only after 15 s of quiet); the resume's read
    // lists it above the stored cursor and reads it, so its catch-up from that cursor must not read it again.
    const beforeResume = `${fixture.append(raw('before-resume', new Date()), new Date(Date.now() + 60_000))}@INBOX`;
    await box.collection.setFirstReadPaused(false);
    await expect.poll(() => row().backfill_complete, { timeout: 10_000, interval: 25 }).toBe(true);
    // Every email stored once: the resume read the nine still missing and the new one, and none it had stored.
    expect(box.upserts.filter(([, first]) => !first)).toEqual([]);
    expect(box.landed.map((l) => l.id).sort()).toEqual([...inbox.values(), ...sent, fresh, beforeResume].sort());
    // Old mail, however it came in, is not news; mail received after the read began is.
    expect(box.landed.filter((l) => l.news).map((l) => l.id).sort()).toEqual([fresh, beforeResume].sort());
    expect(row()).toEqual({ backfill_complete: true, paused: undefined, began: undefined });
    expect(box.collection.firstRead()).toBeNull();
  });

  it('a restart while paused reads nothing old, catches up from the stored cursor, and keeps the rows; resumed, it completes', async () => {
    const first = open();
    first.onLand = (count) => { if (count === 3) void pause(first); };
    await first.collection.sync.start();
    // Live sync's first catch-up stored each folder's cursor.
    await expect.poll(cursors, { timeout: 5_000, interval: 25 }).toBe(2);
    const kept = first.landed.map((l) => l.id);
    expect(kept).toHaveLength(3);
    await close(first);

    // Mail that came while the server was down: the restart's listing names it, and the paused read does not read it.
    const whileDown = `${fixture.append(raw('while-down', new Date()), new Date(Date.now() + 60_000))}@INBOX`;
    const second = open();
    await second.collection.sync.start();
    // Live sync's catch-up brings it in, from the stored cursor up. Before D-413's fix (2026-12-06) the catch-up took
    // every UID the listing named as known, so this mail waited for the owner's resume.
    await expect.poll(() => second.landed.map((l) => l.id), { timeout: 5_000, interval: 25 }).toContain(whileDown);
    // Still paused: nothing old was read, and the restart check read each folder's flags against the rows and removed
    // none.
    expect(second.landed).toEqual([{ id: whileDown, news: true }]);
    expect(row()).toMatchObject({ backfill_complete: false, paused: true });
    expect(storedIds(second)).toEqual([...kept, whileDown].sort());
    expect(second.upserts).toEqual([[whileDown, true]]);

    await second.collection.setFirstReadPaused(false);
    await expect.poll(() => row().backfill_complete, { timeout: 10_000, interval: 25 }).toBe(true);
    expect(second.upserts.filter(([, firstTime]) => !firstTime)).toEqual([]);
    expect(storedIds(second)).toEqual([...inbox.values(), ...sent, whileDown].sort());
    expect(second.landed.filter((l) => l.news).map((l) => l.id)).toEqual([whileDown]);
  });
});
