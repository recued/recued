/** The owner's Re-sync on a mailbox (`collection.mail.resync`): its live
 *  connection is rebuilt and its sync starts again, as after a restart. It
 *  answers once the mailbox has caught up, so the page it reloads shows this
 *  read (`resync-wait.ts`).
 *
 *  The end-to-end case is the one the button is for: an IMAP connection drops,
 *  a message is read on another client meanwhile, and the reconnect brings in
 *  the new mail but not that flag (a reconnect reads no flags, to stay cheap).
 *  The Re-sync does. The real mail stack, collection and IMAP provider run over
 *  a real IMAP server (the dev fixture).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { FileCollectionCaps } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { startImapFixture } from '../../../__tests__/helpers/imap-fixture.js';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createCollectionRegistry } from '../../registry.js';
import { composeMailStack } from '../compose.js';
import { handleMailDelete, handleMailResync, type MailEnrollDeps } from '../enroll.js';
import type { HttpFetcher, OAuthAccountStore } from '../oauth.js';

const DAY = 86_400_000;
const CAPS: FileCollectionCaps = {
  // The placeholder every mailbox is enrolled with (`enroll.ts`), IMAP's too.
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

const unitHarness = () => {
  const db = new Database(':memory:');
  cleanup.push(() => { db.close(); });
  const instances = createInstanceStore({ db });
  instances.upsert({
    platform: 'mail', slug: 'work', adapter_type: 'imap',
    config: { host: 'imap.example.test', port: 993, secure: true, username: 'owner@example.test', folders: ['INBOX'] },
    caps: CAPS, auth_state: 'healthy', last_synced_at: 1234,
  });
  const calls: string[] = [];
  const stop = vi.fn(async (slug: string) => { calls.push(`stop:${slug}`); });
  const restart = vi.fn(async (slug: string) => { calls.push(`restart:${slug}`); });
  const deps: MailEnrollDeps = {
    instances,
    accountStore: { get: async () => null, set: async () => {}, delete: async () => {} },
    authenticationChange: { stop, restart },
  };
  return { deps, instances, calls, stop, restart };
};

describe('collection.mail.resync', () => {
  it('stops the mailbox and starts it again', async () => {
    const h = unitHarness();
    await expect(handleMailResync(h.deps, { slug: 'work' })).resolves.toEqual({ ok: true });
    expect(h.calls).toEqual(['stop:work', 'restart:work']);
  });

  it('starts it again even when the stop failed', async () => {
    const h = unitHarness();
    h.stop.mockRejectedValueOnce(new Error('close failed'));
    await expect(handleMailResync(h.deps, { slug: 'work' })).resolves.toEqual({ ok: true });
    expect(h.restart).toHaveBeenCalledWith('work');
  });

  it('says so when the mailbox did not start again', async () => {
    const h = unitHarness();
    h.restart.mockRejectedValueOnce(new Error('Mail collection did not restart.'));
    await expect(handleMailResync(h.deps, { slug: 'work' })).rejects.toMatchObject({ code: 'restart_failed' });
  });

  it('answers not_found for a mailbox that does not exist, and touches nothing', async () => {
    const h = unitHarness();
    await expect(handleMailResync(h.deps, { slug: 'other' })).rejects.toMatchObject({ code: 'not_found', status: 404 });
    expect(h.calls).toEqual([]);
  });

  it('holds the account\'s lock, so a removal cannot run meanwhile', async () => {
    const h = unitHarness();
    let release!: () => void;
    h.stop.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    const resyncing = handleMailResync(h.deps, { slug: 'work' });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await expect(handleMailDelete(h.deps, { slug: 'work' })).rejects.toMatchObject({ code: 'conflict' });
    release();
    await expect(resyncing).resolves.toEqual({ ok: true });
    expect(h.instances.authenticationLocks?.size).toBe(0);
    expect(h.instances.get('mail', 'work')).toBeDefined();
  });
});

const raw = (id: string, subject: string): string => [
  'From: client@fixture.test', 'To: owner@fixture.test', `Subject: ${subject}`, `Message-ID: <${id}@fixture.test>`,
  'Date: Tue, 29 Sep 2026 12:00:00 +0000', 'Content-Type: text/plain; charset=UTF-8', '', subject, '',
].join('\r\n');

const stackHarness = async () => {
  const fixture = await startImapFixture();
  cleanup.push(() => fixture.close());
  const dir = mkdtempSync(join(tmpdir(), 'mail-resync-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  cleanup.push(() => { bus.dispose(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const registry = createCollectionRegistry();
  const secrets = new Map<string, string>([['imap.work.password', 'bench-imap-password']]);
  const accountStore: OAuthAccountStore = {
    async get(key) { return secrets.get(key) ?? null; },
    async set(key, value) { secrets.set(key, value); },
    async delete(key) { secrets.delete(key); },
  };
  let vaultUnlocked = true;
  const stack = composeMailStack(db, {
    blobs: createBlobStore(join(dir, 'blobs')),
    getGate: () => createStorageGate({ quota: 100 * 1024 * 1024, reservePct: 10, surface: 'mail:work' }),
    bus,
  }, {
    accountStore,
    getCollectionRegistry: () => registry,
    isVaultUnlocked: () => vaultUnlocked,
  });
  cleanup.push(() => stack.disposeAll());
  stack.instances.upsert({
    platform: 'mail', slug: 'work', adapter_type: 'imap',
    config: { host: '127.0.0.1', port: fixture.port, secure: false, username: 'bench', folders: ['INBOX'] },
    caps: CAPS, auth_state: 'healthy', last_synced_at: null,
  });
  return {
    fixture,
    stack,
    registry,
    lockVault() { vaultUnlocked = false; },
    unlockVault() { vaultUnlocked = true; },
    /** The row of the message with this subject, as the live mailbox holds it. */
    row(subject: string): { is_read?: boolean } | undefined {
      return registry.get('mail', 'work')?.list({ platform: 'mail', slug: 'work', limit: 500 })
        .find((record) => (record.hot_fields as { subject?: string }).subject === subject)?.hot_fields as
          { is_read?: boolean } | undefined;
    },
    async firstStart() {
      await stack.startAll('wait');
      await expect.poll(() => [...secrets.keys()].some((key) => key.startsWith('imap.work.cursor.')), { timeout: 5_000 }).toBe(true);
    },
    signIns: () => fixture.status().events.filter((event) => event.command === 'AUTHENTICATE').length,
  };
};

describe('Re-sync on a mailbox over a real IMAP server', () => {
  it('brings in a message read elsewhere while the connection was down, which the reconnect does not', async () => {
    const h = await stackHarness();
    const uid = h.fixture.append(raw('read-elsewhere', 'Read on the phone'), new Date(Date.now() - 30 * DAY), 'INBOX', []);
    await h.firstStart();
    expect(h.row('Read on the phone')).toMatchObject({ is_read: false });

    // The connection drops. Meanwhile the message is read on a phone, and a
    // new one arrives. The provider reconnects: the new mail comes in, the
    // flag does not.
    h.fixture.dropConnections();
    h.fixture.setFlags(uid, ['\\Seen']);
    h.fixture.append(raw('arrived', 'Arrived during the drop'), new Date());
    await expect.poll(() => h.row('Arrived during the drop'), { timeout: 10_000 }).toBeDefined();
    expect(h.row('Read on the phone')).toMatchObject({ is_read: false });

    await expect(handleMailResync(h.stack.enrollDeps, { slug: 'work' })).resolves.toEqual({ ok: true });
    // The answer comes once the mailbox has been read again.
    expect(h.row('Read on the phone')).toMatchObject({ is_read: true });
    expect(h.row('Arrived during the drop')).toBeDefined();
    expect(h.fixture.status().unsupported).toEqual([]);
  }, 30_000);

  it('keeps the sync waiting for the vault while it is locked, as at boot', async () => {
    const h = await stackHarness();
    h.fixture.append(raw('kept', 'Kept readable'), new Date(Date.now() - DAY));
    await h.firstStart();
    const signIns = h.signIns();

    h.lockVault();
    // A wait longer than the test: nothing reads while the vault is locked,
    // and the Re-sync answers without waiting for a read.
    await expect(handleMailResync({ ...h.stack.enrollDeps, resyncWaitMs: 60_000 }, { slug: 'work' }))
      .resolves.toEqual({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(h.signIns()).toBe(signIns);
    // Rebuilt and registered: its mail still reads.
    expect(h.row('Kept readable')).toBeDefined();

    h.unlockVault();
    await h.stack.resumeSync();
    await expect.poll(() => h.signIns(), { timeout: 5_000 }).toBeGreaterThan(signIns);
  }, 30_000);
});

/** One Gmail mailbox, served as the Gmail API would. Listing it, and reading a
 *  message whole (`format=raw`) or its labels alone (`format=minimal`), each take
 *  `latency` ms, as over the network. `reads` lists the formats asked, in order. */
const fakeGmail = () => {
  const messages = new Map<string, number>();
  const reads: string[] = [];
  let latency = 0;
  let refusing = false;
  const reply = (status: number, body: unknown) => ({
    status, ok: status < 300, async json() { return body; }, async text() { return JSON.stringify(body); },
  });
  const fetcher: HttpFetcher = async (url) => {
    const parsed = new URL(url);
    if (parsed.href.startsWith('https://oauth2.googleapis.com/token')) {
      return reply(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    }
    if (refusing) return reply(401, { error: { code: 401, message: 'Invalid Credentials' } });
    const path = parsed.pathname.replace('/gmail/v1/users/me', '');
    if (path === '/profile') return reply(200, { emailAddress: 'owner@gmail.test', historyId: '100' });
    if (path === '/history') return reply(200, { historyId: '100' });
    if (path === '/messages') {
      await new Promise((resolve) => setTimeout(resolve, latency));
      return reply(200, { messages: [...messages.keys()].map((id) => ({ id, threadId: id })), resultSizeEstimate: messages.size });
    }
    const one = /^\/messages\/([^/]+)$/.exec(path);
    const at = one ? messages.get(decodeURIComponent(one[1]!)) : undefined;
    const format = parsed.searchParams.get('format');
    if (one && at !== undefined && (format === 'raw' || format === 'minimal')) {
      await new Promise((resolve) => setTimeout(resolve, latency));
      const id = decodeURIComponent(one[1]!);
      reads.push(format);
      const message = { id, threadId: id, labelIds: ['INBOX'], internalDate: String(at) };
      return reply(200, format === 'minimal'
        ? message
        : { ...message, raw: Buffer.from(raw(id, `Message ${id}`)).toString('base64url') });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  return {
    fetcher,
    reads: () => [...reads],
    put(id: string, at: number) { messages.set(id, at); },
    slow(ms: number) { latency = ms; },
    /** Every API call is refused and the refresh token is dead: a revoked grant. */
    revoke() { refusing = true; },
  };
};

const gmailHarness = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mail-resync-gmail-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  const google = fakeGmail();
  let now = Date.now();
  const secrets = new Map<string, string>([
    ['gmail.work.access_token', 'at-seed'],
    ['gmail.work.expires_at', String(now + 10 * DAY)],
    ['gmail.work.refresh_token', 'rt-seed'],
  ]);
  const accountStore: OAuthAccountStore = {
    async get(key) { return secrets.get(key) ?? null; },
    async set(key, value) { secrets.set(key, value); },
    async delete(key) { secrets.delete(key); },
  };
  const registry = createCollectionRegistry();
  const stack = composeMailStack(db, {
    blobs: createBlobStore(join(dir, 'blobs')),
    getGate: () => createStorageGate({ quota: 100 * 1024 * 1024, reservePct: 10, surface: 'mail:work' }),
    bus,
  }, {
    accountStore,
    getCollectionRegistry: () => registry,
    isVaultUnlocked: () => true,
    oauthConfig: () => ({ tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'cid', clientSecret: 'csecret' }),
    fetcher: google.fetcher,
    now: () => now,
  });
  // Last: the stack stops before its database closes.
  cleanup.push(() => { bus.dispose(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  cleanup.push(() => stack.disposeAll());
  stack.instances.upsert({
    platform: 'mail', slug: 'work', adapter_type: 'gmail',
    // A poll an hour apart: only the polls a start runs at once are made here.
    config: { account_slug: 'work', account_email: 'owner@gmail.test', poll_seconds: 3_600 },
    caps: CAPS, auth_state: 'healthy', last_synced_at: null,
  });
  return {
    google,
    stack,
    advance(ms: number) { now += ms; },
    now: () => now,
    /** The mailbox as the Accounts page reads it. */
    row: () => stack.instances.get('mail', 'work'),
  };
};

describe('Re-sync on a Gmail mailbox', () => {
  it('answers once the mailbox has been read again, so the page it reloads shows this read', async () => {
    const h = await gmailHarness();
    h.google.put('first', h.now() - DAY);
    await h.stack.startAll('wait');
    const firstRead = h.row()?.last_synced_at;
    expect(firstRead).toBe(h.now());

    // An hour on, the owner presses Re-sync. Each call takes a moment, as over
    // the network.
    h.advance(60 * 60_000);
    h.google.slow(150);
    await expect(handleMailResync(h.stack.enrollDeps, { slug: 'work' })).resolves.toEqual({ ok: true });
    expect(h.row()).toMatchObject({ auth_state: 'healthy', last_synced_at: h.now() });
    // The first start read the message whole. The Re-sync read nothing of it again
    // (D-413 slice 2: a message the mailbox holds is not read; its changes come
    // through the history): its slow listing is what it waited for.
    expect(h.google.reads()).toEqual(['raw']);
  }, 30_000);

  it('answers with the failure when the read is refused', async () => {
    const h = await gmailHarness();
    h.google.put('first', h.now() - DAY);
    await h.stack.startAll('wait');
    const firstRead = h.row()?.last_synced_at;

    // The grant was revoked at Google. A wait longer than the test: it
    // answers on the failed read, not on the timer.
    h.advance(60 * 60_000);
    h.google.revoke();
    await expect(handleMailResync({ ...h.stack.enrollDeps, resyncWaitMs: 60_000 }, { slug: 'work' }))
      .resolves.toEqual({ ok: true });
    expect(h.row()).toMatchObject({ auth_state: 'expired', last_synced_at: firstRead });
  }, 30_000);

  it('answers anyway once the wait runs out', async () => {
    const h = await gmailHarness();
    h.google.put('first', h.now() - DAY);
    await h.stack.startAll('wait');
    const firstRead = h.row()?.last_synced_at;

    h.advance(60 * 60_000);
    h.google.slow(2_000);
    const pressed = Date.now();
    await expect(handleMailResync({ ...h.stack.enrollDeps, resyncWaitMs: 100 }, { slug: 'work' }))
      .resolves.toEqual({ ok: true });
    expect(Date.now() - pressed).toBeLessThan(1_500);
    expect(h.row()?.last_synced_at).toBe(firstRead);
    // The read goes on, and lands.
    await expect.poll(() => h.row()?.last_synced_at, { timeout: 5_000 }).toBe(h.now());
  }, 30_000);
});
