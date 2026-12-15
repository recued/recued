/** D-413 — a start whose sign-in failed is tried again (`retryStart`), whatever the mailbox has read. Live (2026-12-05)
 *  an IMAP mailbox the history setting restarted lost one of its connections to a blip and stayed stopped, live sync
 *  included, its page saying it was bringing in mail, until a resync: only a failed READ was tried again.
 *
 *  A real `createMailCollection` over a provider whose sign-ins go as each test says; then the real IMAP provider,
 *  which tells a refused login from a socket that went at its start, so a refused one is never tried again (repeated
 *  failed sign-ins can lock an account). */

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import type { FetchQueryObject, MailboxObject, SearchObject } from 'imapflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWarehouseEventBus } from '@recued/warehouse-events';

import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createImapProvider, type ImapClient, type ImapProviderConfig } from '../imap-provider.js';
import { createMailCollection } from '../mail-collection.js';
import type { CanonicalMessage, MailProvider, MailSyncOutcome, ProviderSyncCallback } from '../provider.js';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

let db: Database.Database;
let blobsDir: string;

beforeEach(() => {
  db = new Database(':memory:');
  blobsDir = mkdtempSync(join(tmpdir(), 'd413-start-retry-'));
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(blobsDir, { recursive: true, force: true });
});

const message = (source_id: string): CanonicalMessage => ({
  source_id,
  from: 'pkginfo@ups.com',
  from_name: 'UPS',
  to: ['me@example.com'],
  cc: [],
  subject: 'UPS Update',
  thread_id: 'T-1',
  folder_or_label: 'INBOX',
  is_read: false,
  is_flagged: false,
  has_attachments: false,
  received_at: NOW - DAY,
  body_text: 'Tracking Number: 1Z01',
});

const instancesWith = (opts: { readDone?: boolean; paused?: boolean } = {}) => {
  const instances = createInstanceStore({ db });
  instances.upsert({
    platform: 'mail', slug: 'work', adapter_type: 'imap',
    config: {}, caps: {} as never, auth_state: 'healthy', last_synced_at: null,
  });
  if (opts.readDone === true) instances.markBackfillComplete('mail', 'work');
  if (opts.paused === true) instances.updateFirstReadPaused!('mail', 'work', true);
  return instances;
};

const collectionOver = (provider: MailProvider, instances: ReturnType<typeof createInstanceStore>) => createMailCollection({
  db,
  blobs: createBlobStore(blobsDir),
  gate: { addUsed: () => {}, getUsed: () => 0 } as never,
  bus: createWarehouseEventBus(),
  slug: 'work',
  provider,
  config: () => ({ backfill_days: 30 }),
  instances,
  now: () => NOW,
  firstScanRetryMs: 100,
});

type SignIn = 'blip' | 'refused' | 'ok';

/** A mailbox whose sign-ins go as `signIns` says, in turn, and then succeed. */
const mailbox = (signIns: readonly SignIn[], opts: { readDone?: boolean; paused?: boolean } = {}) => {
  const instances = instancesWith(opts);
  const box = { connects: 0, scans: 0, live: null as ProviderSyncCallback | null };
  let listener: ((outcome: MailSyncOutcome) => void) | null = null;
  const provider: MailProvider = {
    kind: 'imap',
    slug: 'work',
    sendCapable: false,
    mutationCapable: false,
    accountEmail: 'me@example.com',
    onSyncOutcome(l) {
      listener = l;
      return () => { listener = null; };
    },
    async connect() {
      const how = signIns[box.connects] ?? 'ok';
      box.connects += 1;
      if (how === 'refused') {
        listener?.({ phase: 'reconnect', ok: false, failure: 'auth', at: NOW });
        throw new Error('AUTHENTICATIONFAILED');
      }
      if (how === 'blip') throw new Error('Client network socket disconnected before secure TLS connection was established');
    },
    async initialScan(scan) {
      box.scans += 1;
      await scan.onMessage(message('m1'));
    },
    async startSync(cb) {
      box.live = cb;
      return async () => { box.live = null; };
    },
    async close() {},
    health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
  };
  return { collection: collectionOver(provider, instances), box, instances };
};

describe('a start whose sign-in failed (D-413)', () => {
  it('is tried again: the mailbox reads its window and runs live once it signs in', async () => {
    vi.useFakeTimers();
    const { collection, box, instances } = mailbox(['blip']);
    try {
      await expect(collection.sync.start()).rejects.toThrow(/disconnected/);
      expect(box.live).toBeNull();
      expect(instances.get('mail', 'work')?.auth_state).toBe('degraded');
      await vi.advanceTimersByTimeAsync(100);
      expect(box.connects).toBe(2);
      expect(box.scans).toBe(1);
      expect(box.live).not.toBeNull();
      expect(instances.get('mail', 'work')?.backfill_complete).toBe(true);
    } finally {
      await collection.close();
    }
  });

  it('is tried again for a mailbox that has read its window too: a restart, live sync and all', async () => {
    vi.useFakeTimers();
    const { collection, box } = mailbox(['blip'], { readDone: true });
    try {
      await expect(collection.sync.start()).rejects.toThrow();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(box.connects).toBe(2);
      expect(box.live).not.toBeNull();
    } finally {
      await collection.close();
    }
  });

  it('waits twice as long each time, one try pending at a time', async () => {
    vi.useFakeTimers();
    const { collection, box } = mailbox(['blip', 'blip', 'blip', 'blip', 'blip'], { readDone: true });
    try {
      await expect(collection.sync.start()).rejects.toThrow();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(box.connects).toBe(2);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(199);
      expect(box.connects).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(box.connects).toBe(3);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(399);
      expect(box.connects).toBe(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(box.connects).toBe(4);
    } finally {
      await collection.close();
    }
  });

  it('is not tried again when the credential was refused: that needs signing in again', async () => {
    vi.useFakeTimers();
    const { collection, box, instances } = mailbox(['refused']);
    try {
      await expect(collection.sync.start()).rejects.toThrow(/AUTHENTICATIONFAILED/);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(box.connects).toBe(1);
      expect(instances.get('mail', 'work')?.auth_state).toBe('expired');
    } finally {
      await collection.close();
    }
  });

  it('stops trying once a later try is refused', async () => {
    vi.useFakeTimers();
    const { collection, box } = mailbox(['blip', 'refused']);
    try {
      await expect(collection.sync.start()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(100);
      expect(box.connects).toBe(2);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(box.connects).toBe(2);
    } finally {
      await collection.close();
    }
  });

  it('is not held by a paused read: live sync comes back, and the read still waits for the owner', async () => {
    vi.useFakeTimers();
    const { collection, box, instances } = mailbox(['blip'], { paused: true });
    try {
      await expect(collection.sync.start()).rejects.toThrow();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(box.connects).toBe(2);
      expect(box.live).not.toBeNull();
      expect(instances.get('mail', 'work')?.backfill_complete).toBe(false);
      expect(collection.list({ platform: 'mail', slug: 'work', limit: 10 })).toEqual([]);
    } finally {
      await collection.close();
    }
  });

  it('is not tried once the mailbox stops: its next start signs in anyway', async () => {
    vi.useFakeTimers();
    const { collection, box } = mailbox(['blip']);
    try {
      await expect(collection.sync.start()).rejects.toThrow();
      expect(vi.getTimerCount()).toBe(1);
      await collection.sync.stop();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(box.connects).toBe(1);
    } finally {
      await collection.close();
    }
  });
});

// ── the IMAP provider at its start ──────────────────────────────────────────

/** A client whose sign-in fails as given; nothing past it is reached. */
class SignInClient extends EventEmitter implements ImapClient {
  usable = true;
  constructor(private readonly failure: Error) { super(); }
  async connect(): Promise<void> { throw this.failure; }
  async logout(): Promise<void> { this.usable = false; }
  close(): void { this.usable = false; }
  async mailboxOpen(path: string): Promise<MailboxObject> {
    return { path, delimiter: '/', flags: new Set(), exists: 0 } as unknown as MailboxObject;
  }
  async search(_query: SearchObject): Promise<number[]> { return []; }
  // eslint-disable-next-line require-yield -- nothing to fetch: the sign-in fails first
  async *fetch(_range: string | number[], _query: FetchQueryObject): AsyncIterable<any> { return; }
  async idle(): Promise<boolean> { return true; }
}

const imapConfig: ImapProviderConfig = {
  host: 'imap.example.test',
  port: 993,
  secure: true,
  username: 'me@example.com',
  password: 'secret',
  folders: ['INBOX', 'Sent'],
};

const refusedLogin = (): Error => Object.assign(new Error('Authentication failed'), { authenticationFailed: true });
const lostSocket = (): Error => new Error('Client network socket disconnected before secure TLS connection was established');

describe('IMAP at its start (D-413)', () => {
  it('reports a sign-in that failed as the reconnect it is: a refused login as auth, a socket that went as transient', async () => {
    for (const [failure, kind] of [[refusedLogin(), 'auth'], [lostSocket(), 'transient']] as const) {
      const provider = createImapProvider({ slug: 'work', config: () => imapConfig, clientFactory: () => new SignInClient(failure) });
      const outcomes: MailSyncOutcome[] = [];
      provider.onSyncOutcome!((outcome) => { outcomes.push(outcome); });
      await expect(provider.connect()).rejects.toBe(failure);
      expect(outcomes).toEqual([expect.objectContaining({ phase: 'reconnect', ok: false, failure: kind })]);
      await provider.close();
    }
  });

  it('a refused login leaves the mailbox needing to sign in again, and nothing tries it again', async () => {
    vi.useFakeTimers();
    const instances = instancesWith({ readDone: true });
    let made = 0;
    const provider = createImapProvider({
      slug: 'work', config: () => imapConfig, clientFactory: () => { made += 1; return new SignInClient(refusedLogin()); },
    });
    const collection = collectionOver(provider, instances);
    try {
      await expect(collection.sync.start()).rejects.toThrow(/Authentication failed/);
      expect(instances.get('mail', 'work')?.auth_state).toBe('expired');
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(made).toBe(1);
    } finally {
      await collection.close();
    }
  });

  it('a socket that went is tried again, signing in afresh', async () => {
    vi.useFakeTimers();
    const instances = instancesWith({ readDone: true });
    let made = 0;
    const provider = createImapProvider({
      slug: 'work', config: () => imapConfig, clientFactory: () => { made += 1; return new SignInClient(lostSocket()); },
    });
    const collection = collectionOver(provider, instances);
    try {
      await expect(collection.sync.start()).rejects.toThrow(/disconnected/);
      expect(instances.get('mail', 'work')?.auth_state).toBe('degraded');
      expect(made).toBe(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(made).toBe(2);
    } finally {
      await collection.close();
    }
  });
});
