/** D-413 slice 2 — a Gmail first read lists its window a month at a time, newest first, then reads in full only what
 *  the mailbox does not hold, at no more than 4,000 of Gmail's 6,000 units a minute (ruling 4), telling the mailbox how
 *  far back it has come. A restart lists again and reads only what is still missing.
 */
import { describe, expect, it } from 'vitest';

import {
  createGmailProvider,
  createUnitPacer,
  GMAIL_ALL_MAIL_DATED_DAYS,
  gmailWindowListings,
  GMAIL_FIRST_READ_UNITS_PER_MINUTE,
  type GmailProviderConfig,
} from '../collections/mail/gmail-provider.js';
import type { HttpFetcher, OAuthAccountStore, OAuthProviderConfig } from '../collections/mail/oauth.js';
import type { CanonicalMessage, InitialScanProgress } from '../collections/mail/provider.js';

const T = Date.UTC(2026, 11, 1, 12, 0, 0);
const DAY = 86_400_000;
const MINUTE = 60_000;

const providerConfig: OAuthProviderConfig = { tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'cid', clientSecret: 'cs' };

const store = (seed: Record<string, string>): OAuthAccountStore => {
  const data = new Map(Object.entries(seed));
  return { async get(k) { return data.get(k) ?? null; }, async set(k, v) { data.set(k, v); }, async delete(k) { data.delete(k); } };
};

const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
  async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });

/** Every message says it was sent on 1 January 2024: a Date header can say anything. Gmail's own date is `at`. */
const rfc822 = (id: string): string => Buffer.from([
  'From: alice@example.com', 'To: me@example.com', `Subject: ${id}`, `Message-ID: <${id}@example.com>`,
  'Date: Mon, 1 Jan 2024 10:00:00 +0000', 'Content-Type: text/plain; charset="utf-8"', '', 'hello',
].join('\r\n')).toString('base64url');

/** A message as Gmail holds it: its labels and its date (`internalDate`). */
interface Mail { labels: string[]; at: number }

/** What Google charges for each call (quota page, read 2026-12-01). */
const unitsOf = (url: string): number => {
  const u = new URL(url);
  if (u.pathname.endsWith('/messages')) return 5;
  if (u.searchParams.get('format') === 'raw') return 60;
  if (u.searchParams.get('format') === 'minimal') return 20;
  if (u.pathname.endsWith('/history')) return 2;
  return 1;
};

/** Gmail holding `mail`, with no history position yet: the mailbox's first read. A listing answers by date (`after:`
 *  inclusive, `before:` exclusive, in seconds) and label, a page at a time, newest first or, with `oldestFirst`,
 *  the other way round (Gmail's reference promises no order). Waiting moves the clock. */
const gmail = (mail: Record<string, Mail>, options: {
  cfg?: Partial<GmailProviderConfig>;
  oldestFirst?: boolean;
  pageSize?: number;
} = {}) => {
  let clock = T;
  const calls: Array<{ url: string; at: number }> = [];
  const fetcher: HttpFetcher = async (url) => {
    calls.push({ url, at: clock });
    const u = new URL(url);
    if (u.pathname.endsWith('/profile')) return reply(200, { historyId: '100' });
    if (u.pathname.endsWith('/history')) return reply(200, { history: [], historyId: '100' });
    if (u.pathname.endsWith('/messages')) {
      const q = u.searchParams.get('q') ?? '';
      const after = /after:(\d+)/u.exec(q);
      const before = /before:(\d+)/u.exec(q);
      const label = u.searchParams.get('labelIds');
      const max = Math.min(Number(u.searchParams.get('maxResults') ?? '100'), options.pageSize ?? Infinity);
      const offset = Number(u.searchParams.get('pageToken') ?? '0');
      const ids = Object.entries(mail)
        .filter(([, m]) => (after === null || m.at >= Number(after[1]) * 1000) && (before === null || m.at < Number(before[1]) * 1000))
        .filter(([, m]) => label === null || m.labels.includes(label))
        .sort(([, a], [, b]) => (options.oldestFirst ? a.at - b.at : b.at - a.at))
        .map(([id]) => id);
      return reply(200, {
        messages: ids.slice(offset, offset + max).map((id) => ({ id, threadId: 't' })),
        ...(offset + max < ids.length ? { nextPageToken: String(offset + max) } : {}),
        resultSizeEstimate: ids.length,
      });
    }
    const read = /\/messages\/([^?/]+)\?format=(\w+)/u.exec(url);
    if (read) {
      const [, id, format] = read as unknown as [string, string, string];
      const m = mail[id];
      if (!m) return reply(404, 'Requested entity was not found.');
      if (format === 'minimal') return reply(200, { id, threadId: 't', labelIds: m.labels });
      if (format === 'raw') return reply(200, { id, threadId: 't', labelIds: m.labels, internalDate: String(m.at), raw: rfc822(id) });
    }
    return reply(404, 'nope');
  };
  const provider = createGmailProvider({
    slug: 'work',
    config: () => ({ account_slug: 'work', backfill_days: 45, poll_seconds: 30, ...options.cfg }),
    accountStore: store({ 'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(T + 365 * DAY),
      'gmail.work.refresh_token': 'rt' }),
    providerConfig,
    fetcher,
    scheduler: () => () => undefined,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    log: () => {},
  });
  /** The ids read in `format`, in order. */
  const reads = (format: string) => calls.filter((c) => c.url.includes(`format=${format}`))
    .map((c) => /\/messages\/([^?/]+)/u.exec(c.url)![1]);
  /** Each listing, as its `q` (with its label, when it names one). */
  const listings = () => calls.map((c) => new URL(c.url)).filter((u) => u.pathname.endsWith('/messages'))
    .map((u) => [u.searchParams.get('q'), ...(u.searchParams.get('labelIds') ? [u.searchParams.get('labelIds')] : [])].join(' '));
  return { provider, calls, reads, listings, now: () => clock };
};

/** The copies the mailbox holds: whole unless `false`. */
type Held = Map<string, boolean>;

/** One first read of `days` into `held`: what it hands on is stored whole. `stopAt` returns false for that email, as
 *  a paused read does. */
const read = async (g: ReturnType<typeof gmail>, held: Held, opts: { days?: number; stopAt?: string; since?: number | null } = {}) => {
  const progress: InitialScanProgress[] = [];
  const stored: CanonicalMessage[] = [];
  await g.provider.connect();
  await g.provider.initialScan({
    backfill_days: opts.days ?? 45,
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    storedMessages: async (ids) => new Map(ids.filter((id) => held.has(id)).map((id) => [id, { labels: [], complete: held.get(id)! }])),
    onProgress: (p) => { progress.push(p); },
    onMessage: async (message) => {
      if (message.source_id === opts.stopAt) return false;
      held.set(message.source_id, true);
      stored.push(message);
      return true;
    },
  });
  return { progress, stored };
};

const sec = (ms: number): number => ms / 1000;

describe('D-413 slice 2 — a Gmail first read', () => {
  it('lists its window a month at a time from a day ahead of now back to its start, each month reaching a day into the older one', async () => {
    const g = gmail({});
    await read(g, new Map());
    // 45 days: this month, then the 15 days before it, from the window's start, never before.
    expect(g.listings()).toEqual([
      `after:${sec(T - 30 * DAY)} before:${sec(T + DAY)}`,
      `after:${sec(T - 45 * DAY)} before:${sec(T - 29 * DAY)}`,
    ]);
    await g.provider.close();
  });

  it('reads the newest month first, whatever order Gmail answers in, and a message two months both list once', async () => {
    const g = gmail({
      old: { labels: ['INBOX'], at: T - 40 * DAY },
      // In the day both months list.
      edge: { labels: ['INBOX'], at: T - 29 * DAY - DAY / 2 },
      mid: { labels: ['INBOX'], at: T - 20 * DAY },
      new: { labels: ['INBOX'], at: T - 2 * DAY },
    }, { oldestFirst: true });
    await read(g, new Map());
    // Within a month, Gmail's order; month by month, newest first.
    expect(g.reads('raw')).toEqual(['edge', 'mid', 'new', 'old']);
    await g.provider.close();
  });

  it('reads in full only what the mailbox does not hold whole, and nothing for its labels', async () => {
    const g = gmail({
      whole: { labels: ['INBOX'], at: T - 1 * DAY },
      // Held without its attachments: reading it again is their retry.
      partial: { labels: ['INBOX'], at: T - 2 * DAY },
      missing: { labels: ['INBOX'], at: T - 3 * DAY },
    });
    const { stored } = await read(g, new Map([['whole', true], ['partial', false]]));
    expect(stored.map((m) => m.source_id)).toEqual(['partial', 'missing']);
    expect(g.reads('raw')).toEqual(['partial', 'missing']);
    expect(g.reads('minimal')).toEqual([]);
    await g.provider.close();
  });

  it('with a label filter, lists each of its labels and nothing else, reading a message two labels list once', async () => {
    const g = gmail({
      both: { labels: ['INBOX', 'SENT'], at: T - 1 * DAY },
      sent: { labels: ['SENT'], at: T - 2 * DAY },
      promo: { labels: ['CATEGORY_PROMOTIONS'], at: T - 3 * DAY },
    }, { cfg: { label_filter: ['INBOX', 'SENT'] } });
    await read(g, new Map(), { days: 20 });
    expect(g.listings()).toEqual([
      `after:${sec(T - 20 * DAY)} before:${sec(T + DAY)} INBOX`,
      `after:${sec(T - 20 * DAY)} before:${sec(T + DAY)} SENT`,
    ]);
    expect(g.reads('raw')).toEqual(['both', 'sent']);
    await g.provider.close();
  });

  it('spends no more than 4,000 units in any minute, so new mail keeps the rest of Gmail\'s 6,000', async () => {
    const mail: Record<string, Mail> = {};
    for (let i = 0; i < 150; i++) mail[`m${String(i).padStart(3, '0')}`] = { labels: ['INBOX'], at: T - DAY - i * 60_000 };
    // A page of one id a call: the listing's own units count too (151 pages, 755 units).
    const g = gmail(mail, { pageSize: 1 });
    const { stored } = await read(g, new Map());
    expect(stored).toHaveLength(150);
    const paced = g.calls.filter((c) => /\/messages(\?|\/)/u.test(c.url));
    let worst = 0;
    for (const first of paced) {
      const minute = paced.filter((c) => c.at >= first.at && c.at < first.at + MINUTE).reduce((sum, c) => sum + unitsOf(c.url), 0);
      worst = Math.max(worst, minute);
    }
    // Ruling 4: two thirds of Gmail's 6,000.
    expect(GMAIL_FIRST_READ_UNITS_PER_MINUTE).toBe(4_000);
    expect(worst).toBeLessThanOrEqual(4_000);
    // 9,000 units of reads and 755 of listing at 4,000 a minute: past two minutes, not all at once.
    expect(g.now() - T).toBeGreaterThanOrEqual(2 * MINUTE);
    await g.provider.close();
  });

  it('tells the mailbox what it listed, what is missing and how far back it has come, by Gmail\'s own date', async () => {
    const g = gmail({
      a: { labels: ['INBOX'], at: T - 1 * DAY },
      b: { labels: ['INBOX'], at: T - 5 * DAY },
      c: { labels: ['INBOX'], at: T - 9 * DAY },
    });
    const { progress } = await read(g, new Map([['a', true]]));
    expect(progress[0]).toEqual({ listed: 3, missing: 2, read: 0, through: null, per_minute: 4_000 / 60 });
    // Each Date header says 2024; how far back is Gmail's date.
    expect(progress.slice(1).map((p) => [p.read, p.through])).toEqual([[1, T - 5 * DAY], [2, T - 9 * DAY]]);
    await g.provider.close();
  });

  it('says how far back it has come only ever further back, when Gmail answers a month oldest first', async () => {
    const g = gmail({
      b: { labels: ['INBOX'], at: T - 5 * DAY },
      c: { labels: ['INBOX'], at: T - 9 * DAY },
    }, { oldestFirst: true });
    const { progress } = await read(g, new Map());
    expect(g.reads('raw')).toEqual(['c', 'b']);
    expect(progress.slice(1).map((p) => p.through)).toEqual([T - 9 * DAY, T - 9 * DAY]);
    await g.provider.close();
  });

  it('stopped partway and started again, lists again and reads only what is still missing, nothing it holds', async () => {
    const mail: Record<string, Mail> = {};
    for (let i = 0; i < 6; i++) mail[`m${i}`] = { labels: ['INBOX'], at: T - (i + 1) * DAY };
    const held: Held = new Map();
    const g = gmail(mail);
    // Paused as it reached m3: m3 was read, and not kept.
    const first = await read(g, held, { stopAt: 'm3' });
    expect(first.stored.map((m) => m.source_id)).toEqual(['m0', 'm1', 'm2']);
    const listedBefore = g.listings().length;
    const readBefore = g.reads('raw').length;
    const second = await read(g, held);
    expect(g.listings().length).toBe(2 * listedBefore);
    expect(g.reads('raw').slice(readBefore)).toEqual(['m3', 'm4', 'm5']);
    expect(second.stored.map((m) => m.source_id)).toEqual(['m3', 'm4', 'm5']);
    // A third start: everything is held, so it lists and reads nothing.
    const third = await read(g, held);
    expect(third.stored).toEqual([]);
    expect(g.reads('raw')).toHaveLength(readBefore + 3);
    await g.provider.close();
  });
});

describe('D-413 slice 2 — the unit pacer', () => {
  const pacer = (unitsPerMinute: number) => {
    let clock = 0;
    const sleeps: number[] = [];
    const pace = createUnitPacer({
      unitsPerMinute,
      now: () => clock,
      sleep: async (ms, signal) => {
        if (signal?.aborted) throw new Error('stopped');
        sleeps.push(ms);
        clock += ms;
      },
    });
    return { pace, sleeps, now: () => clock, advance: (ms: number) => { clock += ms; } };
  };

  it('spends at once while the minute has room, and waits for the oldest spend to leave it when not', async () => {
    const p = pacer(100);
    await p.pace(60);
    p.advance(10_000);
    await p.pace(40);
    expect(p.sleeps).toEqual([]);
    // 100 spent; the first 60 leave the minute 60 s after they were spent, 50 s from now.
    await p.pace(30);
    expect(p.sleeps).toEqual([50_000]);
    expect(p.now()).toBe(60_000);
  });

  it('lets one spend larger than the minute through when nothing else is in it, rather than wait for ever', async () => {
    const p = pacer(100);
    await p.pace(150);
    expect(p.sleeps).toEqual([]);
    await p.pace(1);
    expect(p.sleeps).toEqual([60_000]);
  });

  it('stops waiting when the read is stopped', async () => {
    const p = pacer(10);
    await p.pace(10);
    const controller = new AbortController();
    controller.abort();
    await expect(p.pace(10, controller.signal)).rejects.toThrow('stopped');
  });
});

describe('D-413 slice 3 — a Gmail first read from the mailbox\'s start, all mail included', () => {
  it('lists from a stored start to the millisecond', async () => {
    const g = gmail({ in: { labels: ['INBOX'], at: T - 20 * DAY }, out: { labels: ['INBOX'], at: T - 50 * DAY } });
    const { stored } = await read(g, new Map(), { since: T - 40 * DAY });
    expect(g.listings().at(-1)).toBe(`after:${sec(T - 40 * DAY)} before:${sec(T - 29 * DAY)}`);
    expect(stored.map((m) => m.source_id)).toEqual(['in']);
    await g.provider.close();
  });

  it('all mail: month by month back two years, then everything older in one listing with no lower date', async () => {
    expect(GMAIL_ALL_MAIL_DATED_DAYS).toBe(730);
    const listings = gmailWindowListings(null, T, 30);
    // 731 days ahead of and back from now, 30 at a time: 25 dated listings, then the rest.
    expect(listings).toHaveLength(26);
    expect(listings.at(-2)!.q).toBe(`after:${sec(T - 730 * DAY)} before:${sec(T - 719 * DAY)}`);
    // A day's overlap with the last dated listing, as between any two.
    expect(listings.at(-1)).toEqual({ q: `before:${sec(T - 729 * DAY)}`, from: null, to: T - 729 * DAY });
    const g = gmail({ recent: { labels: ['INBOX'], at: T - 2 * DAY }, ancient: { labels: ['INBOX'], at: T - 15 * 365 * DAY } });
    const { stored } = await read(g, new Map(), { since: null });
    expect(g.listings().every((q) => q.includes('before:'))).toBe(true);
    expect(g.listings().filter((q) => !q.includes('after:'))).toEqual([`before:${sec(T - 729 * DAY)}`]);
    expect(stored.map((m) => m.source_id)).toEqual(['recent', 'ancient']);
    await g.provider.close();
  });

  it('a dated window lists exactly as before', () => {
    expect(gmailWindowListings(T - 45 * DAY, T, 30).map((l) => l.q)).toEqual([
      `after:${sec(T - 30 * DAY)} before:${sec(T + DAY)}`,
      `after:${sec(T - 45 * DAY)} before:${sec(T - 29 * DAY)}`,
    ]);
  });
});

describe('D-413 slice 4 — a read again shares the bulk budget', () => {
  it('waits once a minute\'s 4,000 units are spent: 60 for each read, and a first read\'s too', async () => {
    const reads = gmail({});
    for (let i = 0; i < 66; i += 1) await reads.provider.paceRead!();
    expect(reads.now()).toBe(T);
    await reads.provider.paceRead!();
    expect(reads.now()).toBeGreaterThanOrEqual(T + 60_000);

    // A first read spends from it too: one listing (5 units) and 10 emails read (600), so 56 reads fit, a 57th waits.
    const mail: Record<string, Mail> = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`m${i}`, { labels: ['INBOX'], at: T - i * DAY - 3_600_000 }]));
    const afterRead = gmail(mail);
    await read(afterRead, new Map(), { since: T - 10 * DAY });
    for (let i = 0; i < 56; i += 1) await afterRead.provider.paceRead!();
    expect(afterRead.now()).toBe(T);
    await afterRead.provider.paceRead!();
    expect(afterRead.now()).toBeGreaterThanOrEqual(T + 60_000);
  });
});
