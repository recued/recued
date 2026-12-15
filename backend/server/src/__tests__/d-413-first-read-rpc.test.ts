/** D-413 slice 2 — `collection.mail.first_read.set`: the owner pauses or resumes a mailbox's first read from the app,
 *  and is answered with the read as the mailbox now shows it.
 */
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import type { MailFirstRead } from '@recued/contracts';

import { makeCollectionHandlers } from '../collections/collection-handler.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createCollectionRegistry } from '../collections/registry.js';
import type { WsClient } from '../ws-server.js';

const paired: WsClient = { ws: null, realm: 'test', instance_id: 'owner', client_kind: 'webclient', display_name: 'Test', connected_at: 0 };
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const fixture = (opts: { pausable?: boolean } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const instances = createInstanceStore({ db, now: () => 0 });
  const calls: Array<[string, boolean]> = [];
  let paused = false;
  const read = (): MailFirstRead => ({ through: 1_600_000_000_000, read: 10, total: 100, eta_ms: paused ? null : 60_000, paused });
  const rpc = makeCollectionHandlers({
    registry: createCollectionRegistry(),
    mailEnroll: {
      instances,
      accountStore: { get: async () => null, set: async () => {}, delete: async () => {} },
      firstRead: (slug) => (slug === 'work' ? read() : null),
      ...(opts.pausable === false ? {} : {
        setFirstReadPaused: async (slug: string, value: boolean) => {
          calls.push([slug, value]);
          if (slug !== 'work') return false;
          paused = value;
          return true;
        },
      }),
    },
  })!.handlers;
  const set = (args: unknown, client: WsClient = paired) => rpc['collection.mail.first_read.set'](args as never, client);
  return { set, calls };
};

it('pauses and resumes the named mailbox\'s first read, answering with the read as it now stands', async () => {
  const f = fixture();
  await expect(f.set({ slug: 'work', paused: true })).resolves.toEqual({
    first_read: { through: 1_600_000_000_000, read: 10, total: 100, eta_ms: null, paused: true },
  });
  await expect(f.set({ slug: 'work', paused: false })).resolves.toMatchObject({ first_read: { paused: false, eta_ms: 60_000 } });
  expect(f.calls).toEqual([['work', true], ['work', false]]);
});

it('answers only a paired webclient', async () => {
  const f = fixture();
  await expect(f.set({ slug: 'work', paused: true }, { ...paired, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(f.set({ slug: 'work', paused: true }, { ...paired, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
  expect(f.calls).toEqual([]);
});

it('refuses a request that does not name a mailbox and a state', async () => {
  const f = fixture();
  for (const args of [{ paused: true }, { slug: '', paused: true }, { slug: 'work' }, { slug: 'work', paused: 'yes' }, null]) {
    await expect(f.set(args)).rejects.toMatchObject({ code: 'invalid_args' });
  }
  expect(f.calls).toEqual([]);
});

it('says when the mailbox is not syncing, and when the server cannot pause a read', async () => {
  await expect(fixture().set({ slug: 'home', paused: true })).rejects.toMatchObject({ code: 'not_found' });
  await expect(fixture({ pausable: false }).set({ slug: 'work', paused: true })).rejects.toMatchObject({ code: 'not_configured' });
});
