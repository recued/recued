/** D-413 slice 3, part 3 — the rpc behind a mailbox's year setting on its page: moving the start back
 *  (`collection.mail.history.set`). Ruling 6 (2026-12-05): no count first.
 */
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import type { FileCollectionCaps } from '@recued/contracts';

import { makeCollectionHandlers } from '../collections/collection-handler.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createCollectionRegistry } from '../collections/registry.js';
import type { WsClient } from '../ws-server.js';

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const DAY = 86_400_000;
const CAPS: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' };
const paired: WsClient = { ws: null, realm: 'test', instance_id: 'owner', client_kind: 'webclient', display_name: 'Test', connected_at: 0 };
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const fixture = (opts: { running?: boolean } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const instances = createInstanceStore({ db, now: () => NOW });
  instances.upsert({ platform: 'mail', slug: 'work', adapter_type: 'gmail', config: { history_from: NOW - 365 * DAY }, caps: CAPS,
    auth_state: 'healthy', last_synced_at: NOW });
  instances.upsert({ platform: 'mail', slug: 'sender', adapter_type: 'smtp', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  const restarts: string[] = [];
  const rpc = makeCollectionHandlers({
    registry: createCollectionRegistry(),
    mailEnroll: {
      instances,
      now: () => NOW,
      accountStore: { get: async () => null, set: async () => {}, delete: async () => {} },
      ...(opts.running === false ? {} : {
        authenticationChange: {
          async stop(slug: string) { restarts.push(`stop:${slug}`); },
          async restart(slug: string) { restarts.push(`restart:${slug}`); },
        } as never,
      }),
    },
  })!.handlers;
  return {
    set: (args: unknown, client: WsClient = paired) => rpc['collection.mail.history.set'](args as never, client),
    restarts,
    config: () => instances.get('mail', 'work')!.config as Record<string, unknown>,
  };
};

it('moves the start back and answers where the mailbox\'s mail now starts', async () => {
  const f = fixture();
  await expect(f.set({ slug: 'work', history_from: NOW - 3650 * DAY })).resolves.toEqual({ history: { from: NOW - 3650 * DAY } });
  expect(f.config()).toMatchObject({ history_from: NOW - 3650 * DAY, relist: { from: NOW - 3650 * DAY, until: NOW - 365 * DAY } });
  expect(f.restarts).toEqual(['stop:work', 'restart:work']);
});

it('refuses a later start, a mailbox not connected, and a server whose mail is not running', async () => {
  const f = fixture();
  await expect(f.set({ slug: 'work', history_from: NOW - 30 * DAY })).rejects.toMatchObject({ code: 'failed_precondition' });
  await expect(f.set({ slug: 'home', history_from: 'all' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(f.set({ slug: 'sender', history_from: 'all' })).rejects.toMatchObject({ code: 'not_found' });
  expect(f.restarts).toEqual([]);
  expect(f.config()).toEqual({ history_from: NOW - 365 * DAY });
  await expect(fixture({ running: false }).set({ slug: 'work', history_from: 'all' })).rejects.toMatchObject({ code: 'not_configured' });
});

it('answers only a paired webclient, and refuses a request that does not name a mailbox and a start', async () => {
  const f = fixture();
  await expect(f.set({ slug: 'work', history_from: 'all' }, { ...paired, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(f.set({ slug: 'work', history_from: 'all' }, { ...paired, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
  for (const args of [{ history_from: 'all' }, { slug: 'work' }, { slug: 'work', history_from: 'soon' }, null]) {
    await expect(f.set(args)).rejects.toMatchObject({ code: 'bad_request' });
  }
  expect(f.restarts).toEqual([]);
});
