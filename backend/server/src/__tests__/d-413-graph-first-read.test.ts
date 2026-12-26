/** D-413 slice 2 — an Outlook first read lists each folder's ids a month at a time, newest month first across the
 *  folders, compares them with what the mailbox holds, and reads only what it does not hold whole: a month mostly
 *  missing by its pages of whole messages, passing over what is held, a month with a few gaps one message at a time.
 *  Graph bills requests, not bytes, and its listing carries whole messages, so a resume lists ids and goes straight to
 *  what is still missing.
 */
import { describe, expect, it } from 'vitest';

import { createGraphProvider, type GraphMessagePayload } from '../collections/mail/graph-provider.js';
import type { HttpFetcher, OAuthAccountStore, OAuthProviderConfig } from '../collections/mail/oauth.js';
import type { CanonicalMessage, InitialScanProgress } from '../collections/mail/provider.js';

const BASE = 'https://graph.microsoft.com/v1.0';
const T = Date.UTC(2026, 11, 1, 12, 0, 0);
const DAY = 86_400_000;

const providerConfig: OAuthProviderConfig = { tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', clientId: 'cid' };

const store = (seed: Record<string, string>): OAuthAccountStore => {
  const data = new Map(Object.entries(seed));
  return { async get(k) { return data.get(k) ?? null; }, async set(k, v) { data.set(k, v); }, async delete(k) { data.delete(k); } };
};

const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
  async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });

const msg = (id: string, daysAgo: number, folder = 'inbox'): GraphMessagePayload => ({
  id,
  subject: id,
  from: { emailAddress: { address: 'a@example.com', name: 'A' } },
  toRecipients: [{ emailAddress: { address: 'me@example.com' } }],
  ccRecipients: [],
  conversationId: `c-${id}`,
  parentFolderId: folder,
  isRead: false,
  isDraft: false,
  hasAttachments: false,
  receivedDateTime: new Date(T - daysAgo * DAY).toISOString(),
  body: { contentType: 'text', content: `body of ${id}` },
});

/** Outlook holding `mail` by folder, each folder's delta link already taken (so the read alone runs). A listing answers
 *  by its `receivedDateTime` window (`ge` inclusive, `lt` exclusive), ids only when it selects `id`, `$top` a page;
 *  asking after one id answers it whole, a 404 once it is `gone`, a 500 when it is `failing`. With `ignoreFilter`, a
 *  listing answers every message of the folder whatever its window, as no Outlook does. */
const outlook = (mail: Record<string, GraphMessagePayload[]>, options: {
  gone?: string[];
  failing?: string[];
  ignoreFilter?: boolean;
  /** The folders its config names; every one of `mail` by default. */
  named?: { folder_filter?: string[]; sent_mail?: boolean };
} = {}) => {
  const calls: string[] = [];
  const fetcher: HttpFetcher = async (url) => {
    calls.push(url);
    const u = new URL(url);
    const listing = /\/me\/mailFolders\/([^/]+)\/messages$/u.exec(u.pathname);
    if (listing) {
      const folder = decodeURIComponent(listing[1]!);
      const filter = u.searchParams.get('$filter') ?? '';
      const ge = /receivedDateTime ge (\S+)/u.exec(filter)?.[1];
      const lt = /receivedDateTime lt (\S+)/u.exec(filter)?.[1];
      const top = Number(u.searchParams.get('$top') ?? '10');
      const skip = Number(u.searchParams.get('$skip') ?? '0');
      const inWindow = (mail[folder] ?? []).filter((m) => options.ignoreFilter
        || ((ge === undefined || Date.parse(m.receivedDateTime!) >= Date.parse(ge))
          && (lt === undefined || Date.parse(m.receivedDateTime!) < Date.parse(lt))));
      const idsOnly = u.searchParams.get('$select') === 'id';
      const page = inWindow.slice(skip, skip + top).map((m) => (idsOnly ? { id: m.id } : m));
      const next = new URL(url);
      next.searchParams.set('$skip', String(skip + top));
      return reply(200, { value: page, ...(skip + top < inWindow.length ? { '@odata.nextLink': next.toString() } : {}) });
    }
    const one = /\/me\/messages\/([^/?]+)$/u.exec(u.pathname);
    if (one) {
      const id = decodeURIComponent(one[1]!);
      if (options.failing?.includes(id)) return reply(500, 'backend error');
      const found = Object.values(mail).flat().find((m) => m.id === id);
      return found && !options.gone?.includes(id) ? reply(200, found) : reply(404, { error: { code: 'ErrorItemNotFound' } });
    }
    return reply(404, 'nope');
  };
  const folders = Object.keys(mail);
  const named = options.named ?? { folder_filter: folders };
  const provider = createGraphProvider({
    slug: 'work',
    config: () => ({ account_slug: 'work', backfill_days: 45, poll_seconds: 30, ...named }),
    accountStore: store({ 'graph.work.access_token': 'at', 'graph.work.expires_at': String(Date.now() + 3_600_000),
      'graph.work.refresh_token': 'rt',
      ...Object.fromEntries(folders.map((f) => [`graph.work.delta_link.headers_v1.${f}`, `${BASE}/me/mailFolders/${f}/messages/delta?$deltatoken=x`])) }),
    providerConfig,
    fetcher,
    scheduler: () => () => undefined,
    now: () => T,
  });
  const listings = () => calls.map((c) => new URL(c)).filter((u) => /\/messages$/u.test(u.pathname))
    .map((u) => ({ folder: u.pathname.split('/').at(-2)!, ids: u.searchParams.get('$select') === 'id',
      filter: u.searchParams.get('$filter') ?? '' }));
  const pagesOfWhole = () => listings().filter((l) => !l.ids);
  const readOne = () => calls.map((c) => new URL(c)).flatMap((u) => /\/me\/messages\/([^/?]+)$/u.exec(u.pathname)?.[1] ?? []);
  return { provider, calls, listings, pagesOfWhole, readOne };
};

/** The copies the mailbox holds: whole unless `false`. */
type Held = Map<string, boolean>;

const read = async (g: ReturnType<typeof outlook>, held: Held, opts: { stopAt?: string; since?: number | null } = {}) => {
  const stored: CanonicalMessage[] = [];
  const progress: InitialScanProgress[] = [];
  await g.provider.connect();
  await g.provider.initialScan({
    backfill_days: 45,
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    storedMessages: async (ids) => new Map(ids.filter((id) => held.has(id)).map((id) => [id, { labels: [], complete: held.get(id)! }])),
    onProgress: (p) => { progress.push(p); },
    onMessage: async (m) => {
      if (m.source_id === opts.stopAt) return false;
      held.set(m.source_id, true);
      stored.push(m);
      return true;
    },
  });
  return { stored: stored.map((m) => m.source_id), progress };
};

const iso = (ms: number) => new Date(ms).toISOString();
const windowOf = (from: number, to: number) => `receivedDateTime ge ${iso(from)} and receivedDateTime lt ${iso(to)}`;

describe('an Outlook mailbox\'s sent mail (2026-12-24)', () => {
  const mail = () => ({ inbox: [msg('i1', 2)], sentitems: [msg('s1', 3)] });
  const readBy = async (named: { folder_filter?: string[]; sent_mail?: boolean }, held: Record<string, GraphMessagePayload[]> = mail()) => {
    const g = outlook(held, { named });
    const { stored } = await read(g, new Map());
    return { stored: stored.sort(), folders: [...new Set(g.listings().map((l) => l.folder))], sent: g.provider.sentMail };
  };
  it('comes in beside the inbox where it was asked for, and once where its owner named it', async () => {
    await expect(readBy({ sent_mail: true })).resolves.toEqual({ stored: ['i1', 's1'], folders: ['inbox', 'sentitems'], sent: 'on' });
    await expect(readBy({ folder_filter: ['SentItems', 'inbox'], sent_mail: true }, { inbox: [msg('i1', 2)], SentItems: [msg('s1', 3)] }))
      .resolves.toEqual({ stored: ['i1', 's1'], folders: ['SentItems', 'inbox'], sent: 'on' });
  });
  it('stays out where it was not, and the mailbox says so', async () => {
    await expect(readBy({})).resolves.toEqual({ stored: ['i1'], folders: ['inbox'], sent: 'off' });
    await expect(readBy({ folder_filter: ['inbox'] })).resolves.toMatchObject({ stored: ['i1'], sent: 'off' });
  });
});

describe('D-413 slice 2 — an Outlook first read', () => {
  it('lists ids a month at a time, newest month first across the folders, before it reads anything', async () => {
    const g = outlook({ inbox: [msg('i1', 2), msg('i2', 40)], sentitems: [msg('s1', 3)] });
    await read(g, new Map());
    const month0 = windowOf(T - 29 * DAY, T + DAY);
    const month1 = windowOf(T - 45 * DAY, T - 29 * DAY);
    expect(g.listings().filter((l) => l.ids)).toEqual([
      { folder: 'inbox', ids: true, filter: month0 },
      { folder: 'sentitems', ids: true, filter: month0 },
      { folder: 'inbox', ids: true, filter: month1 },
      { folder: 'sentitems', ids: true, filter: month1 },
    ]);
    // Every listing of ids comes before the first read.
    const firstRead = g.calls.findIndex((c) => !c.includes('%24select=id') && !c.includes('$select=id'));
    expect(g.calls.slice(0, firstRead).length).toBe(4);
    await g.provider.close();
  });

  it('reads a month mostly missing by its pages of whole messages, handing on only what is not held', async () => {
    const g = outlook({ inbox: [msg('a', 1), msg('b', 2), msg('c', 3)] });
    const { stored } = await read(g, new Map([['b', true]]));
    expect(stored).toEqual(['a', 'c']);
    expect(g.pagesOfWhole()).toHaveLength(1);
    expect(g.readOne()).toEqual([]);
    await g.provider.close();
  });

  it('reads a month with a few gaps one message at a time, and nothing of a month it holds whole', async () => {
    const inbox = [msg('n1', 1), msg('n2', 2), msg('n3', 3), msg('n4', 4), msg('o1', 35)];
    const g = outlook({ inbox });
    // This month: n2 missing of four. Last month: o1, held whole.
    const { stored } = await read(g, new Map([['n1', true], ['n3', true], ['n4', true], ['o1', true]]));
    expect(stored).toEqual(['n2']);
    expect(g.readOne()).toEqual(['n2']);
    expect(g.pagesOfWhole()).toEqual([]);
    await g.provider.close();
  });

  it('passes over a message gone since it was listed, and leaves the read unfinished when one cannot be read', async () => {
    const inbox = [msg('k1', 1), msg('k2', 2), msg('gone', 3), msg('bad', 4), msg('k5', 5)];
    const g = outlook({ inbox }, { gone: ['gone'], failing: ['bad'] });
    const held: Held = new Map([['k1', true], ['k2', true], ['k5', true]]);
    await expect(read(g, held)).rejects.toThrow('graph initial scan was incomplete');
    expect(g.readOne()).toEqual(['gone', 'bad']);
    await g.provider.close();
  });

  it('tells the mailbox what it listed, what is missing, and how far back it has come', async () => {
    const g = outlook({ inbox: [msg('a', 1), msg('b', 5), msg('c', 9)] });
    const { progress } = await read(g, new Map([['a', true]]));
    expect(progress[0]).toEqual({ listed: 3, missing: 2, read: 0, through: null });
    expect(progress.slice(1).map((p) => [p.read, p.through])).toEqual([[1, T - 5 * DAY], [2, T - 9 * DAY]]);
    await g.provider.close();
  });

  it('stopped partway (paused) and started again, reads no email twice and nothing it holds', async () => {
    const inbox = Array.from({ length: 6 }, (_, i) => msg(`m${i}`, i + 1));
    const g = outlook({ inbox });
    const held: Held = new Map();
    const first = await read(g, held, { stopAt: 'm3' });
    expect(first.stored).toEqual(['m0', 'm1', 'm2']);
    const before = g.calls.length;
    const second = await read(g, held);
    expect(second.stored).toEqual(['m3', 'm4', 'm5']);
    // Three of six missing: read by the month's page, passing over the three it holds.
    expect(g.calls.slice(before).filter((c) => /\/me\/messages\/[^/?]+$/u.test(new URL(c).pathname))).toEqual([]);
    await g.provider.close();
  });

  it('reads once a message two listings both name', async () => {
    const g = outlook({ inbox: [msg('a', 1), msg('b', 40)] }, { ignoreFilter: true });
    const { stored, progress } = await read(g, new Map());
    expect(stored).toEqual(['a', 'b']);
    expect(progress[0]).toMatchObject({ listed: 2, missing: 2 });
    await g.provider.close();
  });
});

describe('D-413 slice 3 — an Outlook first read of all mail', () => {
  it('month by month back two years, then everything older in one listing with no lower date', async () => {
    const g = outlook({ inbox: [msg('recent', 2), msg('ancient', 15 * 365)] });
    const { stored } = await read(g, new Map(), { since: null });
    const filters = g.listings().filter((l) => l.ids).map((l) => l.filter);
    expect(filters.filter((f) => !f.includes(' ge '))).toEqual([`receivedDateTime lt ${iso(T - 730 * DAY)}`]);
    expect(filters.at(-2)).toBe(windowOf(T - 730 * DAY, T - 719 * DAY));
    expect(stored).toEqual(['recent', 'ancient']);
    await g.provider.close();
  });

  it('a stored start: from it, to the millisecond', async () => {
    const g = outlook({ inbox: [msg('in', 20), msg('out', 50)] });
    const { stored } = await read(g, new Map(), { since: T - 40 * DAY });
    expect(g.listings().filter((l) => l.ids).at(-1)!.filter).toBe(windowOf(T - 40 * DAY, T - 29 * DAY));
    expect(stored).toEqual(['in']);
    await g.provider.close();
  });
});
