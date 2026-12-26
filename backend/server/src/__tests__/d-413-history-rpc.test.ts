/** D-413 slice 3, part 3 — the rpc behind a mailbox's year setting on its page: moving the start back
 *  (`collection.mail.history.set`). Ruling 6 (2026-12-05): no count first.
 */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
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
  instances.upsert({ platform: 'mail', slug: 'imap', adapter_type: 'imap', config: { folders: ['INBOX'], history_from: NOW - 365 * DAY }, caps: CAPS,
    auth_state: 'healthy', last_synced_at: NOW });
  instances.upsert({ platform: 'mail', slug: 'outlook', adapter_type: 'graph', config: { history_from: 'all' }, caps: CAPS, auth_state: 'healthy',
    last_synced_at: NOW });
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
    addSent: (args: unknown, client: WsClient = paired) => rpc['collection.mail.sent_mail.add'](args as never, client),
    restarts, instances,
    config: (slug = 'work') => instances.get('mail', slug)!.config as Record<string, unknown>,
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

describe('bringing in a mailbox\'s sent mail (2026-12-24)', () => {
  it('writes it, with a re-list from where its mail starts, and starts the mailbox again', async () => {
    const f = fixture();
    await expect(f.addSent({ slug: 'imap' })).resolves.toEqual({ ok: true });
    expect(f.config('imap')).toEqual({ folders: ['INBOX'], history_from: NOW - 365 * DAY, sent_mail: true, sent_mail_since: NOW,
      relist: { from: NOW - 365 * DAY, until: NOW - 3_600_000 } });
    expect(f.restarts).toEqual(['stop:imap', 'restart:imap']);
    // A whole-row copy read before it does not undo it.
    f.instances.upsert({ platform: 'mail', slug: 'imap', adapter_type: 'imap', config: { folders: ['INBOX'] }, caps: CAPS, auth_state: 'healthy', last_synced_at: NOW });
    expect(f.config('imap')).toMatchObject({ sent_mail: true, sent_mail_since: NOW });
  });

  it('does the same at Outlook, whose setup read the inbox alone until then', async () => {
    const f = fixture();
    await expect(f.addSent({ slug: 'outlook' })).resolves.toEqual({ ok: true });
    expect(f.config('outlook')).toEqual({ history_from: 'all', sent_mail: true, sent_mail_since: NOW, relist: { from: 1, until: NOW - 3_600_000 } });
    expect(f.restarts).toEqual(['stop:outlook', 'restart:outlook']);
  });

  it('keeps the boundary of a re-list not yet done, and one for a mailbox that never synced', async () => {
    const f = fixture();
    f.instances.updateRelist!('mail', 'imap', { from: NOW - 365 * DAY, until: NOW - 60_000 });
    await f.addSent({ slug: 'imap' });
    expect(f.config('imap').relist).toEqual({ from: NOW - 365 * DAY, until: NOW - 60_000 });
    f.instances.upsert({ platform: 'mail', slug: 'new', adapter_type: 'imap', config: { history_from: NOW - DAY }, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
    await f.addSent({ slug: 'new' });
    expect(f.config('new').relist).toEqual({ from: NOW - DAY, until: NOW - DAY + 1 });
  });

  it('refuses a mailbox whose sent mail comes anyway, one not connected, and a server whose mail is not running', async () => {
    const f = fixture();
    await expect(f.addSent({ slug: 'work' })).rejects.toMatchObject({ code: 'failed_precondition' });
    await expect(f.addSent({ slug: 'home' })).rejects.toMatchObject({ code: 'not_found' });
    expect(f.restarts).toEqual([]);
    expect(f.config()).toEqual({ history_from: NOW - 365 * DAY });
    await expect(fixture({ running: false }).addSent({ slug: 'imap' })).rejects.toMatchObject({ code: 'not_configured' });
  });

  it('answers only a paired webclient that names a mailbox', async () => {
    const f = fixture();
    await expect(f.addSent({ slug: 'imap' }, { ...paired, instance_id: null })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(f.addSent({ slug: 'imap' }, { ...paired, client_kind: 'bridge' })).rejects.toMatchObject({ code: 'unauthorized' });
    for (const args of [{}, { slug: '' }, null]) await expect(f.addSent(args)).rejects.toMatchObject({ code: 'invalid_args' });
    expect(f.restarts).toEqual([]);
  });
});
