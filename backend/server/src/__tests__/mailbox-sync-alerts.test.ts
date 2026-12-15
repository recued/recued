import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import type { FileCollectionCaps } from '@recued/contracts';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import type { NotificationBlock } from '@recued/notification';
import { createAuthenticationAlertRuntime } from '../authentication-alert-runtime.js';
import { AUTHENTICATION_ALERT_GRACE_MS, createAuthenticationAlertStore } from '../authentication-alert-store.js';
import { createAuthenticationRepairSnapshot } from '../authentication-repair-worklist.js';
import { makeCollectionHandlers } from '../collections/collection-handler.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createMailboxSyncAlertRuntime, createMailboxSyncWatchStore, watchCoversAuthenticationNotice } from '../mailbox-sync-alerts.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import type { WsClient } from '../ws-server.js';

const clock = 1_700_000_000_000;
const caps: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'keys', path_style: 'uri' };
const paired: WsClient = { ws: null, realm: 'test', instance_id: 'owner', client_kind: 'webclient', display_name: 'Test', connected_at: 0 };
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
const fixture = (path = ':memory:', initialTime = clock) => {
  const db = new Database(path);
  let time = initialTime;
  let paused = false;
  const now = () => time;
  const instances = createInstanceStore({ db, now });
  const store = createMailboxSyncWatchStore(db, instances, now);
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createSQLiteCollection<ActivityEntry>(db, 'audit_activities'));
  const notify = vi.fn<NotificationBlock['notify']>(async () => {});
  const notifier = { notify };
  const runtime = createMailboxSyncAlertRuntime({ store, auditLog, notifier, canRun: () => !paused, getPublicBaseUrl: () => null });
  const read = createAuthenticationRepairSnapshot({ instances: () => instances.list(), connections: () => [],
    decode: async () => { throw new Error('No API connections in this fixture'); },
    apps: () => [{ id: 'default', issuer: 'microsoft', label: 'Work', client_id: 'client', has_secret: true, revision: 1 }],
    sources: () => [], now });
  const generic = createAuthenticationAlertRuntime({ store: createAuthenticationAlertStore(db), read, auditLog, notifier,
    mailboxWatchOwnsNotice: notice => watchCoversAuthenticationNotice(store, notice) });
  const registry = createCollectionRegistry();
  const rpc = makeCollectionHandlers({ registry, mailEnroll: { instances, syncWatch: store,
    accountStore: { get: async () => null, set: async () => {}, delete: async () => {} } } })!.handlers;
  const add = (slug: string, adapter_type = 'imap', config: Record<string, unknown> = {}) =>
    instances.upsert({ platform: 'mail', slug, adapter_type, caps, config, auth_state: 'healthy', last_synced_at: time });
  const set = (slug: string, enabled: boolean) => rpc['collection.mail.sync_watch.set']({
    slug, incarnation: instances.getIncarnation!('mail', slug)!, enabled,
  }, paired);
  const stop = async () => {
    await Promise.all([runtime.stop(), generic.stop()]);
    if (db.open) db.close();
  };
  cleanups.push(stop);
  return { instances, store, runtime, generic, rpc, add, set, notify, auditLog, stop,
    advance: (ms: number) => { time += ms; }, pause: (value: boolean) => { paused = value; }, now };
};

it('records and delivers one watched sign-in notice across restart, then rearms on a later successful read', async () => {
  const temporary = mkdtempSync(join(tmpdir(), 'mailbox-sync-alerts-'));
  cleanups.push(() => rmSync(temporary, { force: true, recursive: true }));
  const path = join(temporary, 'outage.sqlite');
  const before = fixture(path);
  before.add('watched');
  before.add('send-only', 'smtp');
  const account = await before.set('watched', true);
  const roster = await before.rpc['collection.mail.list'](undefined, paired);
  expect(roster.instances.find(row => row.slug === 'watched')?.sync_watch).toEqual(account);
  expect(roster.instances.find(row => row.slug === 'send-only')?.sync_watch).toBeUndefined();
  const args = { slug: 'watched', incarnation: account.incarnation, enabled: false };
  await expect(before.rpc['collection.mail.sync_watch.set'](args, { ...paired, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
  before.advance(1000);
  before.instances.updateAuthState('mail', 'watched', { auth_state: 'expired' });
  before.pause(true);
  await before.runtime.tick();
  expect(await before.auditLog.listActivities()).toEqual([]);
  before.pause(false);
  await before.generic.tick();
  await before.runtime.tick();
  expect(before.notify).toHaveBeenCalledTimes(1);
  const first = before.notify.mock.calls[0]![2]!;
  expect(first.ui_link_url).toBe('#connections/mail/watched');
  expect((await before.auditLog.listActivities()).map(row => row.activity_id)).toEqual([first.persisted_activity_id]);
  await before.stop();

  const after = fixture(path, clock + 5000);
  expect(after.store.read('watched')).toMatchObject({ enabled: true });
  await after.generic.tick();
  await after.runtime.tick();
  expect(after.notify).not.toHaveBeenCalled();
  // A configuration update can report healthy without verification. Only a
  // new successful provider sync can rearm the watch.
  after.instances.updateAuthState('mail', 'watched', { auth_state: 'healthy' });
  await after.runtime.tick();
  after.instances.updateAuthState('mail', 'watched', { auth_state: 'expired' });
  await after.runtime.tick();
  expect(after.notify).not.toHaveBeenCalled();
  after.advance(1000);
  after.instances.updateAuthState('mail', 'watched', { auth_state: 'healthy', last_synced_at: after.now() });
  after.advance(1000);
  after.instances.updateAuthState('mail', 'watched', { auth_state: 'expired' });
  await after.generic.tick();
  await after.runtime.tick();
  expect(after.notify).toHaveBeenCalledTimes(1);
  expect(after.notify.mock.calls[0]![2]?.persisted_activity_id).not.toBe(first.persisted_activity_id);
  expect(await after.auditLog.listActivities()).toHaveLength(2);
});

it('waits for a persistent non-authentication failure and fences a recreated mailbox', async () => {
  const f = fixture();
  f.add('inbox');
  const watch = await f.set('inbox', true);
  f.advance(100);
  f.instances.updateAuthState('mail', 'inbox', { auth_state: 'degraded' });
  await f.runtime.tick();
  await f.generic.tick();
  f.advance(AUTHENTICATION_ALERT_GRACE_MS - 1);
  await f.runtime.tick();
  expect(f.notify).not.toHaveBeenCalled();
  f.advance(1);
  await f.generic.tick();
  await f.runtime.tick();
  expect(f.notify).toHaveBeenCalledTimes(1);
  expect(f.notify.mock.calls[0]![0].title).toBe('Mailbox sync needs attention');
  expect(await f.auditLog.listActivities()).toMatchObject([{ timestamp: f.now() }]);
  await f.set('inbox', false);
  f.instances.updateAuthState('mail', 'inbox', { auth_state: 'expired' });
  await f.generic.tick();
  await f.runtime.tick();
  expect(f.notify).toHaveBeenCalledTimes(1);
  f.instances.delete('mail', 'inbox');
  f.add('inbox');
  await expect(f.rpc['collection.mail.sync_watch.set']({ slug: 'inbox', incarnation: watch.incarnation, enabled: true }, paired))
    .rejects.toMatchObject({ code: 'resource_changed' });
  expect(f.store.read('inbox')).toMatchObject({ enabled: false });
});

it('still alerts for a separate failure on a shared sign-in and arms late opt-ins after recovery', async () => {
  const f = fixture();
  const grant = { account_slug: 'shared', account_email: 'owner@example.test' };
  f.add('work', 'graph', grant);
  f.add('archive', 'graph', grant);
  await f.set('work', true);
  f.advance(1000);
  f.instances.updateAuthState('mail', 'work', { auth_state: 'expired' });
  await f.generic.tick();
  await f.runtime.tick();
  expect(f.notify.mock.calls.map(call => call[0].title)).toEqual(['Mailbox sign-in needs attention']);

  f.advance(1000);
  f.instances.updateAuthState('mail', 'archive', { auth_state: 'expired' });
  await f.generic.tick();
  expect(f.notify.mock.calls[1]![0].title).toMatch(/^Recued can't sign in to /);
  expect(await f.set('archive', true)).toMatchObject({ enabled: true, waiting_for_sync: true });
  await f.runtime.tick();
  expect(f.notify).toHaveBeenCalledTimes(2);
  f.advance(1000);
  f.instances.updateAuthState('mail', 'archive', { auth_state: 'healthy', last_synced_at: f.now() });
  expect(f.store.read('archive')?.waiting_for_sync).toBeUndefined();
});
