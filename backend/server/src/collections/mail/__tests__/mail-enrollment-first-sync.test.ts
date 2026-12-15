import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcError } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import {
  createWebclientRpcConn,
  WEBCLIENT_RPC_DEFAULT_TIMEOUT_MS,
  type WebclientRpcRequestEnvelope,
} from '../../../../../../apps/webclient/src/realtime/rpc-conn.js';
import type { WebclientWsClient } from '../../../../../../apps/webclient/src/realtime/ws-client.js';
import { handleCollectionEnrollOAuth } from '../../collection-handler.js';
import { createCollectionRegistry } from '../../registry.js';
import { composeMailStack } from '../compose.js';
import { handleMailDelete, handleMailList } from '../enroll.js';
import type { HttpFetcher, OAuthAccountStore } from '../oauth.js';

const response = (body: unknown, status = 200): Awaited<ReturnType<HttpFetcher>> => ({
  ok: status >= 200 && status < 300,
  status,
  async json() { return body; },
  async text() { return JSON.stringify(body); },
});

const cleanups: Array<() => Promise<void>> = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
  try { for (const cleanup of cleanups.splice(0)) await cleanup(); }
  finally { vi.useRealTimers(); }
});

/** Real OAuth exchange, Gmail provider, SQLite instance store, and collection
 * lifecycle. Only Google's HTTP responses and the WS delivery are fixtures. */
/** D-413 slice 3 — the list shows where the mailbox's mail starts: here, the year it stored when it was enrolled. */
const storedHistory = (h: ReturnType<typeof setup>) => ({ from: h.stack.instances.get('mail', 'work')!.config.history_from as number });

const setup = (opts: { vaultLocked?: boolean; emptyFirstPage?: boolean; backfillDays?: number; historyFrom?: number | 'all' } = {}) => {
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  const registry = createCollectionRegistry();
  const credentials = new Map<string, string>();
  const accountStore: OAuthAccountStore = {
    async get(key) { return credentials.get(key) ?? null; },
    async set(key, value) { credentials.set(key, value); },
    async delete(key) { credentials.delete(key); },
  };
  let releaseScan!: (status: number) => void;
  const scan = new Promise<number>((resolve) => { releaseScan = resolve; });
  let scanStatus = 200;
  let scanRequests = 0;
  const scanQueries: string[] = [];
  let historyRequests = 0;
  let exchanges = 0;
  let vaultUnlocked = opts.vaultLocked !== true;
  const fetcher: HttpFetcher = async (url) => {
    const parsed = new URL(url);
    if (url === 'https://oauth2.googleapis.com/token') {
      exchanges += 1;
      return response({ access_token: 'fixture-access', refresh_token: 'fixture-refresh',
        expires_in: 3600, token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/gmail.readonly' });
    }
    if (parsed.pathname.endsWith('/profile')) {
      return response({ emailAddress: 'owner@example.com', historyId: '100' });
    }
    if (parsed.pathname.endsWith('/messages')) {
      scanRequests += 1;
      scanQueries.push(parsed.searchParams.get('q') ?? '');
      if (opts.emptyFirstPage && !parsed.searchParams.has('pageToken')) {
        return response({ messages: [], nextPageToken: 'second-page' });
      }
      scanStatus = await scan;
      return response(scanStatus === 200 ? { messages: [] } : { error: {
        message: 'Mailbox unavailable', errors: [{ reason: scanStatus === 403 ? 'insufficientPermissions' : 'backendError' }],
      } }, scanStatus);
    }
    if (parsed.pathname.endsWith('/history')) {
      historyRequests += 1;
      return response(scanStatus === 200 ? { history: [], historyId: '101' } : { error: { message: 'Mailbox temporarily unavailable' } }, scanStatus);
    }
    throw new Error(`Unexpected fixture request: ${url}`);
  };
  const compose = () => composeMailStack(db, {
    blobs: { async put() { return 'blob:fixture'; }, async get() { return null; }, async delete() {} } as never,
    getGate: () => createStorageGate({ quota: 1024 * 1024, reservePct: 0, surface: 'mail:work' }),
    bus,
  }, {
    accountStore,
    getCollectionRegistry: () => registry,
    isVaultUnlocked: () => vaultUnlocked,
    oauthConfig: () => ({ clientId: 'fixture-client', clientSecret: 'fixture-secret', tokenUrl: 'https://oauth2.googleapis.com/token' }),
    fetcher,
  });
  const stack = compose();
  /** The server stops and boots again over the same database, its vault
   *  unlocked: the next boot's stack, with the mailboxes the first one saved. */
  const restart = async () => {
    await stack.disposeAll();
    vaultUnlocked = true;
    const next = compose();
    // Before the database closes, and with the scan let go: a held scan holds its stop.
    cleanups.unshift(async () => { releaseScan(200); await next.disposeAll(); });
    return next;
  };
  const enroll = () => handleCollectionEnrollOAuth({ registry, mailEnroll: stack.enrollDeps }, {
    provider: 'gmail', account_slug: 'work', code: 'fixture-code', redirect_uri: 'https://fixture.example/oauth',
    ...(opts.backfillDays !== undefined ? { backfill_days: opts.backfillDays } : {}),
    ...(opts.historyFrom !== undefined ? { history_from: opts.historyFrom } : {}),
  });
  const listeners = new Set<(message: unknown) => void>();
  const ws: WebclientWsClient = {
    state: () => 'connected', queuedSends: () => 0, clearSendQueue() {},
    async connect() {}, async disconnect() {}, applyRotatedBearer() {},
    onState: () => () => {},
    onMessage(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async send(message) {
      const request = message as WebclientRpcRequestEnvelope;
      const handling = request.method === 'collection.mail.enrollOAuth'
        ? enroll() : Promise.resolve(handleMailList(stack.enrollDeps));
      void handling.then((result) => {
        for (const listener of listeners) listener({ type: 'rpc_result', request_id: request.request_id, result });
      }, (error: unknown) => {
        const rpc = error instanceof RpcError ? error : new RpcError('internal_error', String(error));
        for (const listener of listeners) listener({ type: 'rpc_result', request_id: request.request_id,
          error: { code: rpc.code, message: rpc.message } });
      });
    },
  };
  const conn = createWebclientRpcConn({ ws });
  cleanups.push(async () => {
    releaseScan(200);
    conn.dispose();
    await stack.disposeAll();
    bus.dispose();
    db.close();
  });
  return { stack, registry, credentials, conn, enroll, scanQueries, restart,
    releaseScan, unlock: () => { vaultUnlocked = true; },
    counts: () => ({ scanRequests, historyRequests, exchanges }),
  };
};

/** D-413 slice 2 — the listings a first read of `days` makes as of `now`: a month at a time from a day ahead of now,
 *  newest first, each reaching a day into the next older one, never before the window's start. */
const windowQueries = (days: number, now = Date.now()): string[] => {
  const DAY_MS = 86_400_000;
  const start = now - days * DAY_MS;
  const out: string[] = [];
  for (let to = now + DAY_MS; to > start;) {
    const from = Math.max(start, to - 30 * DAY_MS);
    out.push(`after:${Math.floor(Math.max(start, from - DAY_MS) / 1000)} before:${Math.ceil(to / 1000)}`);
    to = from;
  }
  return out;
};

describe('Mail enrollment does not wait for the first sync', () => {
  it('D-325 carries the chosen history window through the RPC bridge into the actual Gmail scan', async () => {
    const h = setup({ backfillDays: 400 });
    await h.enroll();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stack.instances.get('mail', 'work')?.config.backfill_days).toBe(400);
    h.releaseScan(200);
    await vi.advanceTimersByTimeAsync(0);
    // D-413 slice 2 — the window is listed a month at a time, newest first, back to its start, 400 days ago.
    expect(h.scanQueries).toEqual(windowQueries(400));
  });

  it('D-413 slice 3 — carries the year setting through the OAuth bridge: all mail lists with no lower date', async () => {
    const h = setup({ historyFrom: 'all' });
    await h.enroll();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stack.instances.get('mail', 'work')?.config.history_from).toBe('all');
    h.releaseScan(200);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.scanQueries.filter((q) => !q.includes('after:'))).toHaveLength(1);
    expect(h.scanQueries.at(-1)).toMatch(/^before:\d+$/u);
  });

  it('answers the OAuth RPC before a slow Gmail backfill reaches the webclient deadline', async () => {
    const h = setup();
    const received: unknown[] = [];
    const reply = h.conn.call('collection.mail.enrollOAuth', {
      provider: 'gmail', account_slug: 'work', code: 'fixture-code', redirect_uri: 'https://fixture.example/oauth',
    }).then((result) => { received.push(result); }, (error: unknown) => { received.push(error); });
    await vi.advanceTimersByTimeAsync(0);

    expect(h.counts()).toMatchObject({ scanRequests: 1, exchanges: 1 });
    expect(h.registry.get('mail', 'work')).toBe(h.stack.listLive()[0]);
    expect(received).toEqual([{ ok: true, account_key_prefix: 'gmail.work' }]);
    expect(h.conn.pendingCount()).toBe(0);
    expect(h.stack.instances.get('mail', 'work')).toMatchObject({ last_synced_at: null, backfill_complete: false });
    expect(h.credentials.get('gmail.work.refresh_token')).toBe('fixture-refresh');
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]?.sync_status).toEqual({ history: storedHistory(h),
      access_verified: false, initial_sync_complete: false,
      // D-413 slice 2 — the first read, still listing: nothing read yet, its total not known.
      first_read: { through: null, read: 0, total: null, eta_ms: null, paused: false },
    });

    await vi.advanceTimersByTimeAsync(WEBCLIENT_RPC_DEFAULT_TIMEOUT_MS + 5_000);
    expect(received).toEqual([{ ok: true, account_key_prefix: 'gmail.work' }]);
    await expect(h.conn.call('collection.mail.list', undefined)).resolves.toMatchObject({
      instances: [expect.objectContaining({ slug: 'work', last_synced_at: null })],
    });
    expect(h.counts().scanRequests).toBe(1);

    h.releaseScan(200);
    await vi.advanceTimersByTimeAsync(0);
    await reply;
    expect(h.stack.instances.get('mail', 'work')).toMatchObject({ auth_state: 'healthy', backfill_complete: true });
    expect(h.stack.instances.get('mail', 'work')?.last_synced_at).toBeGreaterThan(0);
    expect(h.counts().historyRequests).toBe(1);
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]?.sync_status).toEqual({ history: storedHistory(h),
      access_verified: true, initial_sync_complete: true,
    });
  });

  it('returns from authentication restart while a large mailbox still syncs, and drains it on stop', async () => {
    const h = setup({ vaultLocked: true }); await h.enroll();
    await h.stack.enrollDeps.authenticationChange!.stop('work'); h.unlock();
    let restarted = false;
    const restarting = h.stack.enrollDeps.authenticationChange!.restart('work').then(() => { restarted = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.counts().scanRequests).toBe(1); expect(restarted).toBe(true);
    await vi.advanceTimersByTimeAsync(WEBCLIENT_RPC_DEFAULT_TIMEOUT_MS + 5_000);
    expect(h.stack.instances.get('mail', 'work')?.backfill_complete).toBe(false);
    let stopped = false;
    const stopping = h.stack.enrollDeps.authenticationChange!.stop('work').then(() => { stopped = true; });
    await vi.advanceTimersByTimeAsync(0); expect(stopped).toBe(false);
    h.releaseScan(200); await restarting; await stopping;
    expect(h.stack.listLive()).toEqual([]); expect(h.counts().historyRequests).toBe(0);
    expect(h.credentials.get('gmail.work.refresh_token')).toBe('fixture-refresh');
    expect(h.stack.instances.get('mail', 'work')?.backfill_complete).toBe(false);
  });

  it('verifies access on an empty first page while the remaining backfill runs in the background', async () => {
    const h = setup({ emptyFirstPage: true });
    await expect(h.enroll()).resolves.toMatchObject({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.counts().scanRequests).toBe(2);
    // D-413 slice 2 — the page showed the mailbox readable, so live sync started beside the read, and its first poll
    // read the mailbox's history: mail that arrives during a read that takes a day comes in.
    expect(h.counts().historyRequests).toBe(1);
    expect(h.stack.instances.get('mail', 'work')?.last_synced_at).not.toBeNull();
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]?.sync_status).toEqual({ history: storedHistory(h),
      access_verified: true, initial_sync_complete: false, first_read: { through: null, read: 0, total: null, eta_ms: null, paused: false },
    });
    await vi.advanceTimersByTimeAsync(90_000);
    expect(h.stack.instances.get('mail', 'work')?.backfill_complete).toBe(false);
    h.releaseScan(200);
    await vi.advanceTimersByTimeAsync(0);
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]?.sync_status).toEqual({ history: storedHistory(h),
      access_verified: true, initial_sync_complete: true,
    });
  });

  it('D-413 slice 2 — pauses a first read through the mailbox stack, which the mailbox list shows', async () => {
    const h = setup({ emptyFirstPage: true });
    await h.enroll();
    await vi.advanceTimersByTimeAsync(0);
    await expect(h.stack.enrollDeps.setFirstReadPaused!('work', true)).resolves.toBe(true);
    await expect(h.stack.enrollDeps.setFirstReadPaused!('home', true)).resolves.toBe(false);
    expect(h.stack.instances.get('mail', 'work')?.config.first_read_paused).toBe(true);
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]?.sync_status).toEqual({ history: storedHistory(h),
      access_verified: true, initial_sync_complete: false,
      first_read: { through: null, read: 0, total: null, eta_ms: null, paused: true },
    });
    // Nothing was there to read: the read ends, and the pause goes with it.
    h.releaseScan(200);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stack.instances.get('mail', 'work')?.backfill_complete).toBe(true);
    expect(h.stack.instances.get('mail', 'work')?.config.first_read_paused).toBeUndefined();
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]?.sync_status).toEqual({ history: storedHistory(h),
      access_verified: true, initial_sync_complete: true,
    });
  });

  it('keeps a later permission refusal separate from verified access and never calls the import complete', async () => {
    const h = setup({ emptyFirstPage: true });
    await h.enroll();
    await vi.advanceTimersByTimeAsync(0);
    h.releaseScan(403);
    await vi.advanceTimersByTimeAsync(0);
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]).toMatchObject({
      auth_state: 'expired', sync_status: { access_verified: true, initial_sync_complete: false },
    });
    expect(h.stack.instances.get('mail', 'work')?.backfill_complete).toBe(false);
    expect(h.credentials.get('gmail.work.refresh_token')).toBe('fixture-refresh');
    // D-413 slice 2 — live sync started once the first page showed the mailbox readable, and polled once; the refusal
    // stopped it, so the refused permission is not tried again on every poll.
    expect(h.counts().historyRequests).toBe(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(h.counts().historyRequests).toBe(1);
  });

  it('reports a background sync failure through the mailbox without losing the saved sign-in', async () => {
    const h = setup();
    let enrolled = false;
    void h.enroll().then(() => { enrolled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(enrolled).toBe(true);

    h.releaseScan(503);
    await vi.advanceTimersByTimeAsync(0);
    expect((await handleMailList(h.stack.enrollDeps)).instances[0]).toMatchObject({
      slug: 'work', auth_state: 'degraded', last_synced_at: null,
    });
    expect(h.credentials.get('gmail.work.refresh_token')).toBe('fixture-refresh');
  });

  it('drains a background scan before deleting its mailbox and credentials', async () => {
    const h = setup();
    let enrolled = false;
    void h.enroll().then(() => { enrolled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(enrolled).toBe(true);
    const collection = h.stack.listLive()[0]!;
    let deleted = false;
    const deleting = handleMailDelete(h.stack.enrollDeps, { slug: 'work' }).then(() => { deleted = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(deleted).toBe(false);

    h.releaseScan(200);
    await deleting;
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stack.instances.get('mail', 'work')).toBeNull();
    expect(h.registry.get('mail', 'work')).toBeUndefined();
    expect(h.credentials.has('gmail.work.refresh_token')).toBe(false);
    expect(h.counts().historyRequests).toBe(0);
    expect(collection.mailboxAccessVerified).toBe(false);
  });

  it('keeps shutdown responsible for a scan after the enrollment RPC has returned', async () => {
    const h = setup();
    let enrolled = false;
    void h.enroll().then(() => { enrolled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(enrolled).toBe(true);
    let disposed = false;
    const disposing = h.stack.disposeAll().then(() => { disposed = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(disposed).toBe(false);

    h.releaseScan(200);
    await disposing;
    expect(h.stack.listLive()).toEqual([]);
    expect(h.stack.instances.get('mail', 'work')).toMatchObject({ last_synced_at: null, backfill_complete: false });
    expect(h.counts().historyRequests).toBe(0);
  });

  it('still defers all provider sync while the vault is locked', async () => {
    const h = setup({ vaultLocked: true });
    await expect(h.enroll()).resolves.toMatchObject({ ok: true });
    expect(h.registry.get('mail', 'work')).toBeDefined();
    expect(h.counts().scanRequests).toBe(0);

    h.unlock();
    const resuming = h.stack.resumeSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.counts().scanRequests).toBe(1);
    h.releaseScan(200);
    await resuming;
    expect(h.stack.instances.get('mail', 'work')?.backfill_complete).toBe(true);
  });
});

// The server answers nothing until its boot is done, and a first scan reads all
// that came while it was down: an owner's update waited 254 s for its mailboxes
// and calendar (2026-10-20).
describe('Boot does not wait for the first scan either', () => {
  it('starts each mailbox and returns while its first scan runs; firstScans waits for the scan', async () => {
    const h = setup({ vaultLocked: true });
    await h.enroll();
    expect(h.counts().scanRequests).toBe(0);
    const next = await h.restart();
    await next.startAll('background');
    let scanned = false;
    void next.firstScans().then(() => { scanned = true; });
    await vi.advanceTimersByTimeAsync(0);

    expect(h.counts().scanRequests).toBe(1);
    expect(h.registry.get('mail', 'work')).toBe(next.listLive()[0]);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(scanned).toBe(false);
    expect(next.instances.get('mail', 'work')?.backfill_complete).toBe(false);

    h.releaseScan(200);
    await vi.advanceTimersByTimeAsync(0);
    expect(scanned).toBe(true);
    expect(next.instances.get('mail', 'work')?.backfill_complete).toBe(true);
  });

  // Every boot listed the whole window again, 400 days by default, fetching
  // each message and attachment however short the downtime. The history cursor
  // is what catches the mailbox up, so a restart lists only what it may have
  // missed.
  it('a restart lists the days since the mailbox last synced, not the whole window', async () => {
    const h = setup();
    const enrolledAt = Date.now();
    await h.enroll();
    h.releaseScan(200);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stack.instances.get('mail', 'work')?.backfill_complete).toBe(true);
    h.stack.instances.updateAuthState('mail', 'work', {
      auth_state: 'healthy',
      last_synced_at: Date.now() - 3 * 3_600_000,
    });

    const next = await h.restart();
    await next.startAll('background');
    await next.firstScans();
    // D-413 slice 2 — the first read listed its window a month at a time; the restart lists only the days since
    // the mailbox last synced, plus one. Slice 3: a mailbox enrolled with no setting stores a year (ruling 4).
    expect(h.scanQueries).toEqual([...windowQueries(365, enrolledAt), ...windowQueries(2)]);
  });

  it('with no argument waits for the first scan, as before', async () => {
    const h = setup({ vaultLocked: true });
    await h.enroll();
    const next = await h.restart();
    let started = false;
    const starting = next.startAll().then(() => { started = true; });
    await vi.advanceTimersByTimeAsync(90_000);
    expect(h.counts().scanRequests).toBe(1);
    expect(started).toBe(false);

    h.releaseScan(200);
    await starting;
    expect(next.instances.get('mail', 'work')?.backfill_complete).toBe(true);
  });
});
