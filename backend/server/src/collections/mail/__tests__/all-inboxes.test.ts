import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { CollectionRecord, FileCollectionCaps } from '@recued/contracts';
import { createInstanceStore } from '../../instance-store.js';
import { createCollectionTable } from '../../table.js';
import { listAllMailInboxes } from '../all-inboxes.js';
import { createGraphProvider } from '../graph-provider.js';
import { createMailInboxSnooze } from '../inbox-snooze.js';

const NOW = 1_800_000_000_000;
const RECEIVED = NOW - 40_000;
const INBOX_ID = 'AAMk-opaque-inbox-id';
const CAPS: FileCollectionCaps = {
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};
type Mailbox = NonNullable<ReturnType<Parameters<typeof listAllMailInboxes>[0]['mailbox']>>;

function fixture() {
  const db = new Database(':memory:');
  const instances = createInstanceStore({ db, now: () => NOW });
  const mailboxes = new Map<string, Mailbox>();
  const lookups: string[] = [];
  let now = NOW;
  let graphAvailable = true;
  let paused = false;
  const addMailbox = (slug: string, kind: 'gmail' | 'graph' | 'imap') => {
    const accountEmail = `${slug}@example.test`;
    instances.upsert({ platform: 'mail', slug, adapter_type: kind, config: { account_email: accountEmail },
      caps: CAPS, auth_state: 'healthy', last_synced_at: NOW });
    instances.markBackfillComplete('mail', slug);
    const table = createCollectionTable({ db, platform: 'mail', slug });
    const incarnation = instances.getIncarnation!('mail', slug)!;
    const snooze = kind !== 'imap' ? createMailInboxSnooze({
      db, table, slug, incarnation, provider: kind, getIncarnation: () => instances.getIncarnation!('mail', slug), now: () => now,
    }) : undefined;
    const provider = kind === 'graph' ? createGraphProvider({
      slug,
      config: () => ({ account_slug: slug, account_email: accountEmail, backfill_days: 7, poll_seconds: 30 }),
      providerConfig: () => null,
      accountStore: { async get() { return null; }, async set() {}, async delete() {} },
      managedFetcher: async (url, options) => {
        lookups.push(url);
        expect(options?.method).toBe('GET');
        const ok = graphAvailable && url === 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox?$select=id';
        return { ok, status: ok ? 200 : 503, async json() { return { id: INBOX_ID }; }, async text() { return ''; } };
      },
    }) : { kind };
    mailboxes.set(slug, {
      provider, accountEmail, list: table.list,
      health: () => ({ platform: 'mail', slug, state: 'connected', last_indexed_at: NOW, error_count_24h: 0, pending_queue_size: 0 }),
      ...(snooze ? { inboxSnooze: snooze } : {}),
    });
    const put = (id: string, opts: { folder?: string; at?: number; read?: boolean; sender_name?: string } = {}) => {
      const received_at = opts.at ?? RECEIVED;
      const record: CollectionRecord = {
        record_id: id, source_id: id, received_at, modified_at: received_at, size_bytes: 11, body_inline: 'Saved email',
        hot_fields: { subject: id, from: 'sender@example.test', ...(opts.sender_name === undefined ? {} : { sender_name: opts.sender_name }), thread_id: id,
          folder: opts.folder ?? (kind === 'graph' ? INBOX_ID : 'INBOX'), is_read: opts.read ?? false },
      };
      table.upsert(record);
    };
    return { put, snooze, incarnation };
  };
  return {
    addMailbox, lookups, instances, close: () => db.close(),
    setGraphAvailable: (value: boolean) => { graphAvailable = value; },
    setPaused: (value: boolean) => { paused = value; },
    setNow: (value: number) => { now = value; },
    read: (input: Parameters<typeof listAllMailInboxes>[1]) => listAllMailInboxes({
      instances, mailbox: slug => mailboxes.get(slug), isChatOnly: slug => slug === 'chat',
      isPaused: () => paused, now: () => now,
    }, input),
  };
}

describe('All inboxes', () => {
  it('merges the actual inboxes through timestamp ties, preserving paired row identities and Gmail snooze', async () => {
    const f = fixture();
    try {
      const gmail = f.addMailbox('a-gmail', 'gmail');
      const graph = f.addMailbox('m-outlook', 'graph');
      const other = f.addMailbox('z-gmail', 'gmail');
      const gmailIds = Array.from({ length: 27 }, (_, i) => `mail-${i + 10}`).reverse();
      gmailIds.forEach(id => gmail.put(id));
      graph.put('mail-36'); graph.put('mail-30'); graph.put('mail-25', { read: true });
      graph.put('mail-20', { sender_name: 'Riverside Garage' });
      other.put('mail-36');
      gmail.put('archive', { folder: 'IMPORTANT', at: NOW });
      graph.put('unverified-label', { folder: 'Inbox', at: NOW });
      graph.put('archive', { folder: 'opaque-archive-id', at: NOW });
      f.addMailbox('chat', 'gmail').put('chat-only', { at: NOW });
      f.addMailbox('imap', 'imap').put('imap-only', { at: NOW });
      gmail.put('put-aside', { at: RECEIVED - 1 });
      const snooze = gmail.snooze!.change({
        slug: 'a-gmail', record_id: 'put-aside', expected_incarnation: gmail.incarnation, expected_thread_id: 'put-aside',
        expected_revision: null, action: 'snooze', until: NOW + 600_000,
      });

      const first = await f.read({ unread: false });
      expect(first.sources).toEqual([
        { slug: 'a-gmail', account: 'a-gmail@example.test', status: 'current' },
        { slug: 'm-outlook', account: 'm-outlook@example.test', status: 'current' },
        { slug: 'z-gmail', account: 'z-gmail@example.test', status: 'current' },
      ]);
      expect(first.rows.map(row => [row.slug, row.record_id])).toEqual([
        ...gmailIds.map(id => ['a-gmail', id]),
        ['m-outlook', 'mail-36'], ['m-outlook', 'mail-30'], ['m-outlook', 'mail-25'],
      ]);
      expect(first.next).toMatchObject({ slug: 'm-outlook', record_id: 'mail-25', received_at: RECEIVED });
      const next = await f.read({ unread: false, before: first.next! });
      expect(next.rows.map(row => [row.slug, row.record_id])).toEqual([['m-outlook', 'mail-20'], ['z-gmail', 'mail-36']]);
      expect(next.rows.map(row => [row.from, row.sender_name])).toEqual([['sender@example.test', 'Riverside Garage'], ['sender@example.test', undefined]]);
      expect(next.next).toBeUndefined();
      expect(f.lookups).toEqual(['https://graph.microsoft.com/v1.0/me/mailFolders/inbox?$select=id']);

      gmail.snooze!.change({ slug: 'a-gmail', record_id: 'put-aside', expected_incarnation: gmail.incarnation,
        expected_thread_id: 'put-aside', expected_revision: snooze.revision, action: 'return' });
      const unread = await f.read({ unread: true });
      expect(unread.rows.at(-1)).toMatchObject({ slug: 'm-outlook', record_id: 'mail-20' });
      const unreadTail = await f.read({ unread: true, before: unread.next! });
      expect(unreadTail.rows.map(row => row.record_id)).toEqual(['mail-36', 'put-aside']);
    } finally { f.close(); }
  });

  it('hides only the snoozed Outlook copy and reports when it returns', async () => {
    const f = fixture();
    try {
      const graph = f.addMailbox('outlook', 'graph');
      graph.put('shared-message');
      f.addMailbox('gmail', 'gmail').put('shared-message');
      const until = NOW + 60_000;
      graph.snooze!.change({ slug: 'outlook', record_id: 'shared-message', expected_incarnation: graph.incarnation,
        expected_thread_id: 'shared-message', expected_revision: null, action: 'snooze', until }, INBOX_ID);
      const waiting = await f.read({ unread: false });
      expect(waiting.rows.map(row => row.slug)).toEqual(['gmail']);
      expect(waiting).toMatchObject({ now: NOW, next_wake_at: until });

      f.setNow(until);
      const returned = await f.read({ unread: false });
      expect(returned.rows.map(row => [row.slug, row.received_at])).toEqual([['gmail', RECEIVED], ['outlook', RECEIVED]]);
      expect(returned.next_wake_at).toBeUndefined();
    } finally { f.close(); }
  });

  it('reports a cold or failing Outlook inbox while serving Gmail and detects a recovered source during paging', async () => {
    const f = fixture();
    try {
      const gmail = f.addMailbox('gmail', 'gmail');
      for (let i = 0; i < 31; i++) gmail.put(`gmail-${i}`);
      f.addMailbox('outlook', 'graph').put('newest', { at: NOW });

      f.setPaused(true);
      const paused = await f.read({ unread: false });
      expect(paused.sources.map(source => [source.slug, source.status])).toEqual([['gmail', 'behind'], ['outlook', 'unavailable']]);
      expect(paused.rows).toHaveLength(30);
      expect(f.lookups).toEqual([]);

      f.setPaused(false);
      f.setGraphAvailable(false);
      const partial = await f.read({ unread: false });
      expect(partial.sources.map(source => [source.slug, source.status])).toEqual([['gmail', 'current'], ['outlook', 'unavailable']]);
      expect(partial.next).toBeDefined();

      f.setGraphAvailable(true);
      await expect(f.read({ unread: false, before: partial.next! })).rejects.toMatchObject({ code: 'resource_changed' });
      const recovered = await f.read({ unread: false });
      expect(recovered.sources[1]?.status).toBe('current');
      expect(recovered.rows[0]).toMatchObject({ slug: 'outlook', record_id: 'newest' });

      f.setPaused(true);
      const saved = await f.read({ unread: false });
      expect(saved.rows[0]).toMatchObject({ slug: 'outlook', record_id: 'newest' });
      expect(f.lookups).toHaveLength(2);
    } finally { f.close(); }
  });
});
