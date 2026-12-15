/** D-413 slice 3 — a mailbox stores where its history starts (its year setting: a date, or all mail), instead of a
 *  number of days counted back from now, and a first read lists from it: all mail with no lower date. A mailbox
 *  enrolled before keeps its sliding window; a default changed later moves no mailbox that stored a start.
 */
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
import { buildMailCollectionConfig } from '../compose.js';
import { DEFAULT_MAIL_HISTORY_DAYS, handleMailEnrollImap, handleMailEnrollManagedOAuth, type MailEnrollDeps } from '../enroll.js';
import { createMailCollection, type MailCollectionConfig } from '../mail-collection.js';
import type { InitialScanOptions, MailProvider, ProviderSyncOptions } from '../provider.js';

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const DAY = 86_400_000;
const CAPS: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' };

const enroller = () => {
  const instances = createInstanceStore({ db: new Database(':memory:') });
  const data = new Map<string, string>();
  const deps: MailEnrollDeps = {
    instances,
    accountStore: { async get(k) { return data.get(k) ?? null; }, async set(k, v) { data.set(k, v); }, async delete(k) { data.delete(k); } },
    now: () => NOW,
  };
  const enroll = (name: string, extra: Record<string, unknown> = {}) => handleMailEnrollImap(deps, {
    name, host: 'imap.example.com', port: 993, secure: true, username: 'me@example.com', password: 'secret', folders: ['INBOX'], ...extra,
  } as never);
  const config = (name: string) => instances.get('mail', name)!.config as Record<string, unknown>;
  return { enroll, config };
};

describe('D-413 slice 3 — a mailbox stores where its history starts', () => {
  it('stores the setup\'s choice: a date, or all mail', async () => {
    const e = enroller();
    await e.enroll('ten', { history_from: NOW - 3650 * DAY });
    await e.enroll('everything', { history_from: 'all' });
    expect(e.config('ten').history_from).toBe(NOW - 3650 * DAY);
    expect(e.config('everything').history_from).toBe('all');
  });

  it('stores a year when none is named (ruling 4), and an older caller\'s days counted back from now', async () => {
    expect(DEFAULT_MAIL_HISTORY_DAYS).toBe(365);
    const e = enroller();
    await e.enroll('plain');
    await e.enroll('older', { backfill_days: 30 });
    expect(e.config('plain').history_from).toBe(NOW - 365 * DAY);
    // The older caller's window stays the news window, as it was (D-315).
    expect(e.config('older')).toMatchObject({ history_from: NOW - 30 * DAY, backfill_days: 30 });
  });

  it('stores it from the managed path too', async () => {
    const instances = createInstanceStore({ db: new Database(':memory:') });
    const deps = {
      instances, now: () => NOW,
      accountStore: { async get() { return null; }, async set() {}, async delete() {} },
      managedOAuth: { resolve: async () => ({
        fetch: async () => new Response(JSON.stringify({ emailAddress: 'me@gmail.test' })),
        assertCurrent: async () => {}, binding: { connection: 'saved' }, grantedScopes: null,
      }) },
    } as unknown as MailEnrollDeps;
    await handleMailEnrollManagedOAuth(deps, { provider: 'gmail', account_slug: 'managed', connection_name: 'saved', history_from: 'all' });
    expect(instances.get('mail', 'managed')!.config.history_from).toBe('all');
  });

  it('refuses a start that is not a date no later than now, nor all mail', async () => {
    const e = enroller();
    for (const history_from of ['forever', -5, 0, 1.5, NOW + 2 * DAY]) {
      await expect(e.enroll(`bad-${String(history_from).replace(/[^a-z0-9]/giu, '')}`, { history_from }))
        .rejects.toMatchObject({ code: 'bad_request' });
    }
  });

  it('hands the collection the stored start, and nothing for a mailbox that has none', () => {
    const row = (config: Record<string, unknown>) => ({ config }) as never;
    expect(buildMailCollectionConfig(row({ history_from: NOW - DAY }))).toMatchObject({ history_from: NOW - DAY, backfill_days: 400 });
    expect(buildMailCollectionConfig(row({ history_from: 'all' })).history_from).toBe('all');
    for (const junk of [{}, { history_from: 0 }, { history_from: 'some' }]) {
      expect(buildMailCollectionConfig(row(junk))).not.toHaveProperty('history_from');
    }
  });
});

describe('D-413 slice 3 — a first read reads from the mailbox\'s start', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

  /** A mailbox in its first read whose provider records what it was asked. */
  const reading = async (config: Partial<MailCollectionConfig>, before?: (instances: CollectionInstanceStore) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'd413-history-'));
    const db = new Database(':memory:');
    const instances = createInstanceStore({ db, now: () => NOW });
    instances.upsert({ platform: 'mail', slug: 'work', adapter_type: 'gmail', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
    before?.(instances);
    let scan: InitialScanOptions | undefined;
    let sync: ProviderSyncOptions | undefined;
    const provider: MailProvider = {
      kind: 'gmail', slug: 'work', sendCapable: false, mutationCapable: false, accountEmail: 'me@example.com',
      async connect() {},
      async initialScan(opts) { scan = opts; },
      async startSync(_cb, opts) { sync = opts; return async () => {}; },
      async close() {},
      health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
    };
    const collection = createMailCollection({
      db, blobs: createBlobStore(join(dir, 'blobs')), bus: createWarehouseEventBus(), slug: 'work', provider, instances,
      gate: createStorageGate({ quota: 1e8, reservePct: 10, surface: 'collection:mail:work' }),
      config: () => ({ backfill_days: 400, retention_days: 365, quota_bytes: 1e8, ...config }),
      now: () => NOW,
    });
    cleanups.push(async () => { await collection.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    await collection.sync.start();
    return { since: scan?.since, listingStart: sync?.listingStart?.() };
  };

  it('a date: from it, for the read and for a recovery', async () => {
    expect(await reading({ history_from: NOW - 3650 * DAY })).toEqual({ since: NOW - 3650 * DAY, listingStart: NOW - 3650 * DAY });
  });

  it('all mail: with no lower date', async () => {
    expect(await reading({ history_from: 'all' })).toEqual({ since: null, listingStart: null });
  });

  it('a mailbox enrolled before slice 3: its days counted back from now, as before', async () => {
    expect(await reading({ backfill_days: 30 })).toEqual({ since: NOW - 30 * DAY, listingStart: NOW - 30 * DAY });
  });

  it('never before a purge\'s start date (D-403), all mail included', async () => {
    const purged = (instances: CollectionInstanceStore) => { instances.updateSyncFrom!('mail', 'work', NOW - 100 * DAY); };
    expect(await reading({ history_from: NOW - 3650 * DAY }, purged)).toEqual({ since: NOW - 100 * DAY, listingStart: NOW - 100 * DAY });
    expect(await reading({ history_from: 'all' }, purged)).toEqual({ since: NOW - 100 * DAY, listingStart: NOW - 100 * DAY });
  });
});
