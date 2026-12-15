/** D-413 slice 1 — when Gmail's history position has aged out, a recovery lists and compares instead of reading the
 *  history again: a listing costs 5 quota units for up to 500 ids, where reading a message's labels costs 20 and
 *  reading it in full 60. What the mailbox holds unchanged is not read at all; a label change is handed on as a
 *  `state`; only what the mailbox does not hold is read in full; a stored copy the listing missed is checked once.
 */
import { describe, expect, it } from 'vitest';

import { createGmailProvider, GMAIL_LIST_PAGE_SIZE, type GmailProviderConfig } from '../collections/mail/gmail-provider.js';
import type { HttpFetcher, OAuthAccountStore, OAuthProviderConfig } from '../collections/mail/oauth.js';
import type { ProviderSyncEvent, ProviderSyncOptions } from '../collections/mail/provider.js';

const T = Date.UTC(2026, 11, 1, 12, 0, 0);
const DAY = 86_400_000;

const providerConfig: OAuthProviderConfig = { tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'cid', clientSecret: 'cs' };

const store = (seed: Record<string, string>): OAuthAccountStore & { data: Map<string, string> } => {
  const data = new Map(Object.entries(seed));
  return { data, async get(k) { return data.get(k) ?? null; }, async set(k, v) { data.set(k, v); }, async delete(k) { data.delete(k); } };
};

const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
  async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });

const rfc822 = (id: string): string => Buffer.from([
  'From: alice@example.com', 'To: me@example.com', `Subject: ${id}`, `Message-ID: <${id}@example.com>`,
  'Date: Mon, 1 Jan 2024 10:00:00 +0000', 'Content-Type: text/plain; charset="utf-8"', '', 'hello',
].join('\r\n')).toString('base64url');

/** A message as Gmail holds it: its labels and its date (`internalDate`). */
interface Mail { labels: string[]; at: number; gone?: boolean }
/** A copy as the mailbox holds it: its labels, its stored date, and whether it is whole. */
interface Held { labels: string[]; at: number; complete?: boolean }

/** Gmail holding `mail`, its history position aged out. A listing answers by date (`after:` inclusive, `before:`
 *  exclusive, in seconds), by label, a page at a time, leaving Spam and Trash out, as Gmail does. */
const gmail = (mail: Record<string, Mail>, options: {
  labels?: string[];
  refuseLabels?: boolean;
  history?: (from: string) => unknown;
  cfg?: Partial<GmailProviderConfig>;
  /** `after:` exclusive too: Gmail does not say which its bounds are. */
  exclusiveAfter?: boolean;
} = {}) => {
  const calls: string[] = [];
  const fetcher: HttpFetcher = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith('/profile')) return reply(200, { historyId: '100' });
    if (u.pathname.endsWith('/history')) {
      const from = u.searchParams.get('startHistoryId')!;
      if (from === 'expired') return reply(404, 'historyId too old');
      return reply(200, options.history?.(from) ?? { history: [], historyId: '100' });
    }
    if (u.pathname.endsWith('/labels')) {
      if (options.refuseLabels) return reply(500, 'backend error');
      const all = options.labels ?? [...new Set(['TRASH', 'SPAM', ...Object.values(mail).flatMap((m) => m.labels)])];
      return reply(200, { labels: all.map((id) => ({ id, name: id })) });
    }
    if (u.pathname.endsWith('/messages')) {
      const q = u.searchParams.get('q') ?? '';
      const after = /after:(\d+)/u.exec(q);
      const before = /before:(\d+)/u.exec(q);
      const label = u.searchParams.get('labelIds');
      const max = Number(u.searchParams.get('maxResults') ?? '100');
      const offset = Number(u.searchParams.get('pageToken') ?? '0');
      const ids = Object.entries(mail)
        .filter(([, m]) => !m.gone && !m.labels.includes('TRASH') && !m.labels.includes('SPAM'))
        .filter(([, m]) => (after === null || (options.exclusiveAfter ? m.at > Number(after[1]) * 1000 : m.at >= Number(after[1]) * 1000))
          && (before === null || m.at < Number(before[1]) * 1000))
        .filter(([, m]) => label === null || m.labels.includes(label))
        .sort(([, a], [, b]) => b.at - a.at)
        .map(([id]) => id);
      return reply(200, {
        messages: ids.slice(offset, offset + max).map((id) => ({ id, threadId: 't' })),
        ...(offset + max < ids.length ? { nextPageToken: String(offset + max) } : {}),
      });
    }
    const read = /\/messages\/([^?/]+)\?format=(\w+)/u.exec(url);
    if (read) {
      const [, id, format] = read as unknown as [string, string, string];
      const m = mail[id];
      if (!m || m.gone) return reply(404, 'Requested entity was not found.');
      if (format === 'minimal') return reply(200, { id, threadId: 't', labelIds: m.labels });
      if (format === 'raw') return reply(200, { id, threadId: 't', labelIds: m.labels, internalDate: String(m.at), raw: rfc822(id) });
    }
    return reply(404, 'nope');
  };
  const logs: Array<{ msg: string; data: unknown }> = [];
  const accounts = store({ 'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(T + 3_600_000),
    'gmail.work.refresh_token': 'rt', 'gmail.work.history_id': 'expired' });
  const provider = createGmailProvider({
    slug: 'work',
    config: () => ({ account_slug: 'work', backfill_days: 7, poll_seconds: 30, ...options.cfg }),
    accountStore: accounts,
    providerConfig,
    fetcher,
    scheduler: () => () => undefined,
    now: () => T,
    sleep: async () => undefined,
    log: (_level, msg, data) => { logs.push({ msg, data }); },
  });
  /** The ids read in `format`, in order. */
  const reads = (format: string) => calls.filter((u) => u.includes(`format=${format}`)).map((u) => /\/messages\/([^?/]+)/u.exec(u)![1]);
  /** Each listing of every id (no label), as its `q`. */
  const listings = () => calls.map((u) => new URL(u))
    .filter((u) => u.pathname.endsWith('/messages') && u.searchParams.get('labelIds') === null)
    .map((u) => u.searchParams.get('q')!);
  const tally = () => logs.find((l) => l.msg === 'gmail history recovery done')?.data;
  return { provider, accounts, calls, reads, listings, tally };
};

/** The mailbox holding `held`, listing from `days` back (a start between whole days is allowed). */
const holding = (held: Record<string, Held>, days = 30): ProviderSyncOptions => ({
  storedMessages: async (ids) => new Map(ids.filter((id) => id in held)
    .map((id) => [id, { labels: held[id]!.labels, complete: held[id]!.complete ?? true }])),
  storedIds: async (from, to) => Object.entries(held)
    .filter(([, h]) => h.at >= from && h.at < to)
    .sort(([, a], [, b]) => b.at - a.at)
    .map(([id]) => id),
  listingStart: () => T - days * DAY,
});

const recover = async (g: ReturnType<typeof gmail>, opts: ProviderSyncOptions) => {
  await g.provider.connect();
  const events: ProviderSyncEvent[] = [];
  const stop = await g.provider.startSync(async (event) => { events.push(event); }, opts);
  await stop();
  await g.provider.close();
  return events;
};

const seen = (events: ProviderSyncEvent[]) => events.map((e) => [e.kind, e.source_id]);

describe('D-413 slice 1 — a Gmail recovery lists and compares', () => {
  it('reads nothing of what the mailbox holds unchanged, hands on a label change as a state, and reads in full only what it does not hold', async () => {
    const g = gmail({
      a1: { labels: ['INBOX'], at: T - 1 * DAY },
      // Read on the phone while the history was lost: UNREAD went.
      a2: { labels: ['INBOX'], at: T - 2 * DAY },
      // Arrived while the history was lost.
      a3: { labels: ['INBOX', 'UNREAD'], at: T - 3 * DAY },
    });
    const events = await recover(g, holding({
      a1: { labels: ['INBOX'], at: T - 1 * DAY },
      a2: { labels: ['INBOX', 'UNREAD'], at: T - 2 * DAY },
    }));
    expect(seen(events)).toEqual([['state', 'a2'], ['updated', 'a3']]);
    expect(events[0]).toMatchObject({ recovered: true,
      state: { source_id: 'a2', is_read: true, is_flagged: false, folder_or_label: 'INBOX', labels: ['INBOX'] } });
    expect(events[1]).toMatchObject({ recovered: true });
    expect(g.reads('minimal')).toEqual([]);
    expect(g.reads('raw')).toEqual(['a3']);
    expect(g.tally()).toMatchObject({ listed: 3, unchanged: 1, relabelled: 1, read: 1, checked: 0, deleted: 0 });
    expect(g.accounts.data.get('gmail.work.history_id')).toBe('100');
  });

  it('checks once each copy the listing did not name: gone or in Trash it is deleted, otherwise its labels are taken', async () => {
    const g = gmail({
      b1: { labels: ['INBOX'], at: T - 1 * DAY, gone: true },
      b2: { labels: ['TRASH'], at: T - 2 * DAY },
      // Gmail dates these before the 30 days listed; their stored dates are inside them.
      b3: { labels: ['INBOX', 'STARRED'], at: T - 40 * DAY },
      b4: { labels: ['INBOX'], at: T - 41 * DAY },
    });
    const events = await recover(g, holding({
      b1: { labels: ['INBOX'], at: T - 1 * DAY },
      b2: { labels: ['INBOX'], at: T - 2 * DAY },
      b3: { labels: ['INBOX'], at: T - 3 * DAY },
      b4: { labels: ['INBOX'], at: T - 4 * DAY },
      // Not a Gmail id: never checked against Gmail, so never deleted by a 404.
      'local-copy@example.com': { labels: ['INBOX'], at: T - 5 * DAY },
    }));
    expect(seen(events)).toEqual([['deleted', 'b1'], ['deleted', 'b2'], ['state', 'b3']]);
    expect(events[2]).toMatchObject({ state: { is_flagged: true, labels: ['INBOX', 'STARRED'] } });
    // b4 is still there with the same labels: absence from a listing deletes nothing a check did not confirm.
    expect(g.reads('minimal')).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(g.reads('raw')).toEqual([]);
    expect(g.tally()).toMatchObject({ listed: 0, checked: 4, deleted: 2, relabelled: 1 });
  });

  it('lists no further back than the mailbox\'s start, and reads nothing older', async () => {
    const g = gmail({ c1: { labels: ['INBOX'], at: T - 10 * DAY }, c2: { labels: ['INBOX'], at: T - 100 * DAY } });
    await recover(g, holding({}, 30));
    expect(g.listings()).toEqual([`after:${Math.floor((T - 30 * DAY) / 1000)} before:${Math.ceil((T + DAY) / 1000)}`]);
    expect(g.reads('raw')).toEqual(['c1']);
    expect(g.tally()).toMatchObject({ since: new Date(T - 30 * DAY).toISOString() });
  });

  it('D-413 slice 3 — all mail: years back two, then everything older at once; held unchanged is read nothing', async () => {
    const g = gmail({
      recent: { labels: ['INBOX'], at: T - 2 * DAY },
      ancient: { labels: ['INBOX'], at: T - 15 * 365 * DAY },
      // Never held, from long ago: read in full, as any copy the mailbox does not hold.
      lost: { labels: ['INBOX'], at: T - 12 * 365 * DAY },
    });
    const events = await recover(g, { ...holding({
      recent: { labels: ['INBOX'], at: T - 2 * DAY },
      ancient: { labels: ['INBOX'], at: T - 15 * 365 * DAY },
    }), listingStart: () => null });
    expect(g.listings().filter((q) => !q.includes('after:'))).toEqual([`before:${Math.ceil((T - 729 * DAY) / 1000)}`]);
    expect(seen(events)).toEqual([['updated', 'lost']]);
    expect(g.reads('minimal')).toEqual([]);
    expect(g.tally()).toMatchObject({ since: 'all', unchanged: 2, read: 1 });
  });

  it('lists from a start between whole days to the second, reading nothing from the hours before it', async () => {
    // A purge set the start at noon, 10½ days back: the copies from that morning are not stored again, so listing
    // them would read them in full at every recovery (the realm's 196, 2026-12-01).
    const g = gmail({ c3: { labels: ['INBOX'], at: T - 10.4 * DAY }, c4: { labels: ['INBOX'], at: T - 10.7 * DAY } });
    await recover(g, holding({}, 10.5));
    expect(g.reads('raw')).toEqual(['c3']);
  });

  it('lists a year at a time, newest first, and handles once what two years both list', async () => {
    const g = gmail({
      d1: { labels: ['INBOX'], at: T - 10 * DAY },
      // On the day the newer year reaches into the older one: both list it.
      d2: { labels: ['INBOX'], at: T - 364 * DAY - DAY / 2 },
      d3: { labels: ['INBOX'], at: T - 700 * DAY },
      d4: { labels: ['INBOX'], at: T - 790 * DAY },
    });
    await recover(g, holding({}, 800));
    const afters = g.listings().map((q) => Number(/after:(\d+)/u.exec(q)![1]));
    expect(afters).toHaveLength(3);
    expect([...afters].sort((a, b) => b - a)).toEqual(afters);
    expect(afters.at(-1)).toBe(Math.floor((T - 800 * DAY) / 1000));
    expect(g.reads('raw')).toEqual(['d1', 'd2', 'd3', 'd4']);
  });

  it('misses no message dated exactly where one year ends, whichever way Gmail counts its bounds', async () => {
    // The newer year ends (from `T` plus a day of clock slack) 365 days back, to the second.
    const boundary = T + DAY - 365 * DAY;
    const g = gmail({ e2: { labels: ['INBOX'], at: boundary } }, { exclusiveAfter: true });
    await recover(g, holding({}, 400));
    expect(g.reads('raw')).toEqual(['e2']);
  });

  it('fails without the mailbox\'s labels, keeping the aged-out cursor for the next poll, and hands nothing on', async () => {
    const g = gmail({ a1: { labels: ['INBOX'], at: T - DAY } }, { refuseLabels: true });
    const events = await recover(g, holding({}));
    expect(events).toEqual([]);
    expect(g.reads('raw')).toEqual([]);
    expect(g.accounts.data.get('gmail.work.history_id')).toBe('expired');
  });

  it('leaves a message a catch-up delivered as the catch-up delivered it', async () => {
    // Starred after the recovery began: the history from its boundary says so, and is newer than its listing.
    const g = gmail({ e1: { labels: ['INBOX', 'STARRED'], at: T - DAY } }, {
      history: (from) => (from === '100'
        ? { history: [{ id: '101', labelsAdded: [{ message: { id: 'e1', threadId: 't' }, labelIds: ['STARRED'] }] }], historyId: '101' }
        : { history: [], historyId: '101' }),
    });
    const events = await recover(g, holding({ e1: { labels: ['INBOX', 'UNREAD'], at: T - DAY } }));
    expect(events.map((e) => [e.kind, e.source_id, e.recovered === true])).toEqual([['updated', 'e1', false]]);
    expect(g.accounts.data.get('gmail.work.history_id')).toBe('101');
  });

  it('reads no message outside the label filter that the mailbox does not hold', async () => {
    const g = gmail({ f1: { labels: ['CATEGORY_PROMOTIONS'], at: T - DAY }, f2: { labels: ['INBOX'], at: T - 2 * DAY } },
      { cfg: { label_filter: ['INBOX'] } });
    await recover(g, holding({}));
    expect(g.reads('raw')).toEqual(['f2']);
  });

  it('keeps a label the mailbox\'s list of labels does not show', async () => {
    const g = gmail({ a1: { labels: ['INBOX', 'CHAT'], at: T - DAY } }, { labels: ['INBOX', 'UNREAD', 'TRASH', 'SPAM'] });
    const events = await recover(g, holding({ a1: { labels: ['INBOX', 'CHAT'], at: T - DAY } }));
    expect(events).toEqual([]);
    expect(g.tally()).toMatchObject({ unchanged: 1, relabelled: 0 });
  });

  it('reads the same whether the mailbox holds a thousand copies or ten thousand: only what changed', async () => {
    for (const n of [1_000, 10_000]) {
      const mail: Record<string, Mail> = {};
      const held: Record<string, Held> = {};
      for (let i = 0; i < n; i++) {
        const id = `a${i.toString(16)}`;
        const at = T - 1 * DAY - i * 60_000;
        // Three were read on the phone meanwhile.
        mail[id] = { labels: i < 3 ? ['INBOX'] : ['INBOX', 'UNREAD'], at };
        held[id] = { labels: ['INBOX', 'UNREAD'], at };
      }
      const g = gmail(mail);
      const events = await recover(g, holding(held));
      expect(seen(events)).toEqual([['state', 'a0'], ['state', 'a1'], ['state', 'a2']]);
      expect(g.reads('minimal')).toEqual([]);
      expect(g.reads('raw')).toEqual([]);
      // Listing every id, then each label's: a call per 500 ids.
      expect(g.listings()).toHaveLength(Math.ceil(n / GMAIL_LIST_PAGE_SIZE));
    }
  });
});
