/** D-413 slice 1 — when an Outlook folder's delta link has expired, the recovery walks the folder again (Graph offers
 *  no other way to a new link) but compares each message with what the mailbox holds before doing anything with it: a
 *  copy held whole with the same read, flag and folder costs nothing more, a state change is handed on as a `state`,
 *  and only what the mailbox does not hold is read in full (its attachments fetched, its row written). A copy the walk
 *  did not name is asked about once: gone, or moved out, it is deleted.
 */
import { describe, expect, it } from 'vitest';

import { createGraphProvider, type GraphMessagePayload } from '../collections/mail/graph-provider.js';
import type { HttpFetcher, OAuthAccountStore, OAuthProviderConfig } from '../collections/mail/oauth.js';
import type { MailStoredMessage, ProviderSyncEvent, ProviderSyncOptions } from '../collections/mail/provider.js';

const BASE = 'https://graph.microsoft.com/v1.0';
const DELTA_KEY = 'graph.work.delta_link.headers_v1.inbox';
const EXPIRED = `${BASE}/me/mailFolders/inbox/messages/delta?$deltatoken=expired`;
const REPLACEMENT = `${BASE}/me/mailFolders/inbox/messages/delta?$deltatoken=replacement`;
const INBOX = 'inbox-folder-id';

const providerConfig: OAuthProviderConfig = { tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', clientId: 'cid' };

const store = (seed: Record<string, string>): OAuthAccountStore & { data: Map<string, string> } => {
  const data = new Map(Object.entries(seed));
  return { data, async get(k) { return data.get(k) ?? null; }, async set(k, v) { data.set(k, v); }, async delete(k) { data.delete(k); } };
};

const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
  async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });

const msg = (id: string, o: Partial<GraphMessagePayload> = {}): GraphMessagePayload => ({
  id,
  subject: id,
  from: { emailAddress: { address: 'a@example.com', name: 'A' } },
  toRecipients: [{ emailAddress: { address: 'me@example.com' } }],
  ccRecipients: [],
  conversationId: `c-${id}`,
  parentFolderId: INBOX,
  isRead: false,
  isDraft: false,
  hasAttachments: false,
  receivedDateTime: '2026-11-20T00:00:00Z',
  body: { contentType: 'text', content: `body of ${id}` },
  ...o,
});

/** Outlook whose inbox delta link has expired: the new walk lists `inbox` (two pages when `pages`), the folder's id is
 *  `INBOX`, and asking after an id answers from `elsewhere` (its folder), `failing` (a 500), or a 404. */
const outlook = (inbox: GraphMessagePayload[], options: {
  elsewhere?: Record<string, string>;
  failing?: string[];
  pages?: boolean;
} = {}) => {
  const calls: string[] = [];
  const fetcher: HttpFetcher = async (url) => {
    calls.push(url);
    if (url === EXPIRED) return reply(410, { error: { code: 'syncStateNotFound' } });
    if (url.includes('/me/mailFolders/inbox/messages/delta')) {
      const second = url.includes('$skiptoken=2');
      const half = options.pages ? Math.ceil(inbox.length / 2) : inbox.length;
      return second
        ? reply(200, { value: inbox.slice(half), '@odata.deltaLink': REPLACEMENT })
        : reply(200, options.pages
          ? { value: inbox.slice(0, half), '@odata.nextLink': `${BASE}/me/mailFolders/inbox/messages/delta?$skiptoken=2` }
          : { value: inbox, '@odata.deltaLink': REPLACEMENT });
    }
    if (url.startsWith(`${BASE}/me/mailFolders/inbox?`)) return reply(200, { id: INBOX });
    const attachments = /\/me\/messages\/([^/?]+)\/attachments/u.exec(url);
    if (attachments) {
      return reply(200, { value: [{ id: `att-${attachments[1]}`, '@odata.type': '#microsoft.graph.fileAttachment',
        name: 'a.pdf', contentType: 'application/pdf', size: 3, contentBytes: Buffer.from('pdf').toString('base64') }] });
    }
    const asked = /\/me\/messages\/([^/?]+)\?\$select=id,parentFolderId/u.exec(url);
    if (asked) {
      const id = decodeURIComponent(asked[1]!);
      if (options.failing?.includes(id)) return reply(500, 'backend error');
      const folder = options.elsewhere?.[id];
      return folder === undefined ? reply(404, { error: { code: 'ErrorItemNotFound' } }) : reply(200, { id, parentFolderId: folder });
    }
    return reply(404, 'nope');
  };
  const logs: Array<{ msg: string; data: unknown }> = [];
  const accounts = store({ 'graph.work.access_token': 'at', 'graph.work.expires_at': String(Date.now() + 3_600_000),
    'graph.work.refresh_token': 'rt', [DELTA_KEY]: EXPIRED });
  const provider = createGraphProvider({
    slug: 'work',
    config: () => ({ account_slug: 'work', backfill_days: 7, poll_seconds: 30 }),
    accountStore: accounts,
    providerConfig,
    fetcher,
    scheduler: () => () => undefined,
    log: (_level, m, data) => { logs.push({ msg: m, data }); },
  });
  const attachmentReads = () => calls.flatMap((u) => /\/me\/messages\/([^/?]+)\/attachments/u.exec(u)?.[1] ?? []);
  const asked = () => calls.flatMap((u) => /\/me\/messages\/([^/?]+)\?\$select=id,parentFolderId/u.exec(u)?.[1] ?? [])
    .map((id) => decodeURIComponent(id));
  const tally = () => logs.find((l) => l.msg === 'graph delta recovery done')?.data;
  return { provider, accounts, calls, attachmentReads, asked, tally };
};

/** The mailbox holding `held` (each a row of `INBOX` unless it says), with its stored state. */
const holding = (held: Record<string, Partial<MailStoredMessage>>): ProviderSyncOptions => ({
  storedMessages: async (ids) => new Map(ids.filter((id) => id in held).map((id) => [id, {
    labels: [], complete: true, is_read: false, is_flagged: false, folder: INBOX, ...held[id] } as MailStoredMessage])),
  storedIds: async (_from, _to, folder) => Object.entries(held)
    .filter(([, h]) => folder === undefined || (h.folder ?? INBOX) === folder)
    .map(([id]) => id),
});

const recover = async (o: ReturnType<typeof outlook>, opts?: ProviderSyncOptions, onEvent?: (e: ProviderSyncEvent) => Promise<void>) => {
  await o.provider.connect();
  const events: ProviderSyncEvent[] = [];
  const stop = await o.provider.startSync(async (event) => { await onEvent?.(event); events.push(event); }, opts);
  await stop();
  await o.provider.close();
  return events;
};

const seen = (events: ProviderSyncEvent[]) => events.map((e) => [e.kind, e.source_id, e.recovered === true]);

describe('D-413 slice 1 — an Outlook recovery compares its walk with what the mailbox holds', () => {
  it('does nothing more for a copy held unchanged, hands on a state change, and reads in full only what it does not hold', async () => {
    const o = outlook([
      msg('m1', { isRead: true, hasAttachments: true }),
      // Read and flagged on the phone while the link was lost.
      msg('m2', { isRead: true, flag: { flagStatus: 'flagged' }, hasAttachments: true }),
      // Arrived while the link was lost.
      msg('m3', { hasAttachments: true }),
      // Its row names another folder: the walk found it here.
      msg('m4'),
    ], { pages: true });
    const events = await recover(o, holding({ m1: { is_read: true }, m2: { is_read: false }, m4: { folder: 'old-folder-id' } }));
    expect(seen(events)).toEqual([['state', 'm2', true], ['updated', 'm3', true], ['state', 'm4', true]]);
    expect(events[0]).toMatchObject({ state: { source_id: 'm2', is_read: true, is_flagged: true, folder_or_label: INBOX } });
    expect(events[2]).toMatchObject({ state: { source_id: 'm4', folder_or_label: INBOX } });
    // Only the message it did not hold had its attachments fetched.
    expect(o.attachmentReads()).toEqual(['m3']);
    expect(o.accounts.data.get(DELTA_KEY)).toBe(REPLACEMENT);
    expect(o.tally()).toMatchObject({ walked: 4, unchanged: 1, restated: 2, read: 1, checked: 0, deleted: 0 });
  });

  it('reads a draft, and a copy missing its attachments, in full whatever their state', async () => {
    const o = outlook([msg('d1', { isDraft: true }), msg('d2', { hasAttachments: true })]);
    const events = await recover(o, holding({ d1: {}, d2: { complete: false } }));
    expect(seen(events)).toEqual([['updated', 'd1', true], ['updated', 'd2', true]]);
  });

  it('reads in full a message whose draft state it was not told', async () => {
    const { isDraft: _omit, ...withoutDraft } = msg('u1');
    const o = outlook([withoutDraft as GraphMessagePayload]);
    const events = await recover(o, holding({ u1: {} }));
    expect(seen(events)).toEqual([['updated', 'u1', true]]);
  });

  it('asks once about each copy of the folder the walk did not name: gone or moved out, it is deleted; still here, it stays', async () => {
    const o = outlook([msg('m1', { isRead: true })], { elsewhere: { g2: 'archive-folder-id', g3: INBOX } });
    const events = await recover(o, holding({
      m1: { is_read: true },
      g1: {},
      g2: {},
      g3: {},
      // A row of another folder: not this walk's to question.
      a1: { folder: 'archive-folder-id' },
      // Not a Graph id: never asked about, so never deleted by a 404.
      '<local@example.com>': {},
    }));
    expect(seen(events)).toEqual([['deleted', 'g1', true], ['deleted', 'g2', true]]);
    expect(o.asked()).toEqual(['g1', 'g2', 'g3']);
    expect(o.tally()).toMatchObject({ checked: 3, deleted: 2 });
  });

  it('leaves the row of a check that failed, and keeps the new delta link', async () => {
    const o = outlook([], { failing: ['g4'] });
    const events = await recover(o, holding({ g4: {} }));
    expect(events).toEqual([]);
    expect(o.accounts.data.get(DELTA_KEY)).toBe(REPLACEMENT);
  });

  it('keeps the expired link when the collection refuses a state, so the next poll recovers again', async () => {
    const o = outlook([msg('m2', { isRead: true })]);
    await recover(o, holding({ m2: { is_read: false } }), async (event) => {
      if (event.kind === 'state') throw new Error('collection unavailable');
    });
    expect(o.accounts.data.get(DELTA_KEY)).toBe(EXPIRED);
  });

  it('D-413 — passes over a message it does not hold from before where the mailbox\'s mail starts, as Gmail\'s does', async () => {
    const o = outlook([
      msg('old', { receivedDateTime: '2020-01-01T00:00:00Z' }),
      // Held, though older: its state is the mailbox's to keep.
      msg('held-old', { receivedDateTime: '2020-01-01T00:00:00Z', isRead: true }),
      msg('new', { receivedDateTime: '2026-11-20T00:00:00Z' }),
      // No date: nothing says it is older.
      msg('undated', { receivedDateTime: undefined }),
    ]);
    const start = Date.parse('2025-01-01T00:00:00Z');
    const events = await recover(o, { ...holding({ 'held-old': { is_read: false } }), listingStart: () => start });
    expect(seen(events)).toEqual([['state', 'held-old', true], ['updated', 'new', true], ['updated', 'undated', true]]);
    expect(o.tally()).toMatchObject({ walked: 4, outside: 1, restated: 1, read: 2 });
  });

  it('D-413 — passes nothing over for all mail, nor for a mailbox that names no start', async () => {
    for (const more of [{ listingStart: () => null }, {}]) {
      const o = outlook([msg('old', { receivedDateTime: '2020-01-01T00:00:00Z' })]);
      const events = await recover(o, { ...holding({}), ...more });
      expect(seen(events)).toEqual([['updated', 'old', true]]);
      expect(o.tally()).toMatchObject({ outside: 0, read: 1 });
    }
  });

  it('reads every message as before when the mailbox cannot say what it holds', async () => {
    const o = outlook([msg('m1', { isRead: true, hasAttachments: true }), msg('m2', { hasAttachments: true })]);
    const events = await recover(o);
    expect(seen(events)).toEqual([['updated', 'm1', true], ['updated', 'm2', true]]);
    expect(o.attachmentReads()).toEqual(['m1', 'm2']);
    expect(o.tally()).toBeUndefined();
  });
});
