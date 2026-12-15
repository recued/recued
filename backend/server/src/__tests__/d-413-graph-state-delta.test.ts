/** D-413 — an Outlook delta link seeded with states only (§3.4): the seed walk asks for a message's state, never its
 *  content, so a first read no longer downloads the whole mailbox twice. Its later polls carry states: a message the
 *  mailbox holds whole takes its state, and only what it does not hold (or a draft) is read whole by id. A link seeded
 *  before carries whole messages, taken as before. This fake answers each `$select` as Graph does.
 */
import { describe, expect, it } from 'vitest';

import { createGraphProvider, GRAPH_STATE_SELECT, type GraphMessagePayload } from '../collections/mail/graph-provider.js';
import type { HttpFetcher, OAuthAccountStore, OAuthProviderConfig } from '../collections/mail/oauth.js';
import type { MailStoredMessage, ProviderSyncEvent, ProviderSyncOptions } from '../collections/mail/provider.js';

const BASE = 'https://graph.microsoft.com/v1.0';
const DELTA_KEY = 'graph.work.delta_link.headers_v1.inbox';
const SEEDED_STATES = `${BASE}/me/mailFolders/inbox/messages/delta?$deltatoken=states`;
const SEEDED_WHOLE = `${BASE}/me/mailFolders/inbox/messages/delta?$deltatoken=whole`;
const EXPIRED = `${BASE}/me/mailFolders/inbox/messages/delta?$deltatoken=expired`;
const NEXT = `${BASE}/me/mailFolders/inbox/messages/delta?$deltatoken=next`;
const INBOX = 'inbox-folder-id';

const providerConfig: OAuthProviderConfig = { tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', clientId: 'cid' };

const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
  async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });

const whole = (id: string, o: Partial<GraphMessagePayload> = {}): GraphMessagePayload => ({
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

/** What Graph answers for `GRAPH_STATE_SELECT`: the state fields, nothing of the content. */
const stateOf = (m: GraphMessagePayload): GraphMessagePayload => {
  const out: Record<string, unknown> = {};
  for (const key of GRAPH_STATE_SELECT.split(',')) if (key in m) out[key] = (m as unknown as Record<string, unknown>)[key];
  return out as unknown as GraphMessagePayload;
};

/** Outlook whose inbox holds `inbox`, whose stored link is `link`, and whose next poll hands on `changes` (removed ids
 *  as `@removed`): as states through a link seeded with states, whole through one seeded before. */
const outlook = (opts: {
  inbox?: GraphMessagePayload[];
  link?: string;
  changes?: Array<GraphMessagePayload | { removed: string }>;
  gone?: string[];
  failing?: string[];
}) => {
  const calls: string[] = [];
  const all = new Map((opts.inbox ?? []).map((m) => [m.id, m]));
  for (const c of opts.changes ?? []) if (!('removed' in c)) all.set(c.id, c);
  const fetcher: HttpFetcher = async (url) => {
    calls.push(url);
    if (url === EXPIRED) return reply(410, { error: { code: 'syncStateNotFound' } });
    if (url === SEEDED_STATES || url === SEEDED_WHOLE) {
      const asStates = url === SEEDED_STATES;
      return reply(200, { value: (opts.changes ?? []).map((c) => ('removed' in c
        ? { id: c.removed, '@removed': { reason: 'deleted' } }
        : asStates ? stateOf(c) : c)), '@odata.deltaLink': NEXT });
    }
    const seed = /\/me\/mailFolders\/inbox\/messages\/delta\?\$select=([^&]+)$/u.exec(url);
    if (seed) {
      // A seed walk: the link it ends with carries what it was asked for.
      const states = decodeURIComponent(seed[1]!) === GRAPH_STATE_SELECT;
      return reply(200, { value: (opts.inbox ?? []).map((m) => (states ? stateOf(m) : m)),
        '@odata.deltaLink': states ? SEEDED_STATES : SEEDED_WHOLE });
    }
    if (url.startsWith(`${BASE}/me/mailFolders/inbox?`)) return reply(200, { id: INBOX });
    const read = /\/me\/messages\/([^/?]+)\?\$select=/u.exec(url);
    if (read) {
      const id = decodeURIComponent(read[1]!);
      if (opts.failing?.includes(id)) return reply(500, 'backend error');
      const found = all.get(id);
      return found && !opts.gone?.includes(id) ? reply(200, found) : reply(404, { error: { code: 'ErrorItemNotFound' } });
    }
    return reply(404, 'nope');
  };
  const store = new Map<string, string>(Object.entries({ 'graph.work.access_token': 'at',
    'graph.work.expires_at': String(Date.now() + 3_600_000), 'graph.work.refresh_token': 'rt',
    ...(opts.link ? { [DELTA_KEY]: opts.link } : {}) }));
  const accounts: OAuthAccountStore = {
    async get(k) { return store.get(k) ?? null; }, async set(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); },
  };
  const provider = createGraphProvider({
    slug: 'work',
    config: () => ({ account_slug: 'work', backfill_days: 7, poll_seconds: 30 }),
    accountStore: accounts,
    providerConfig,
    fetcher,
    scheduler: () => () => undefined,
    log: () => {},
  });
  /** The ids read whole by id. */
  const reads = () => calls.flatMap((u) => /\/me\/messages\/([^/?]+)\?\$select=/u.exec(u)?.[1] ?? []).map(decodeURIComponent);
  const seeds = () => calls.flatMap((u) => /\/messages\/delta\?\$select=([^&]+)$/u.exec(u)?.[1] ?? []).map(decodeURIComponent);
  return { provider, reads, seeds, link: () => store.get(DELTA_KEY) ?? null };
};

/** The mailbox holding `held`, each a whole, unread, unflagged row of the inbox unless it says. */
const holding = (held: Record<string, Partial<MailStoredMessage>>): ProviderSyncOptions => ({
  storedMessages: async (ids) => new Map(ids.filter((id) => id in held).map((id) => [id, {
    labels: [], complete: true, is_read: false, is_flagged: false, folder: INBOX, ...held[id] } as MailStoredMessage])),
  storedIds: async () => Object.keys(held),
});

const poll = async (o: ReturnType<typeof outlook>, opts?: ProviderSyncOptions) => {
  await o.provider.connect();
  const events: ProviderSyncEvent[] = [];
  const stop = await o.provider.startSync(async (event) => { events.push(event); }, opts);
  await stop();
  await o.provider.close();
  return events.map((e) => [e.kind, e.source_id, e.recovered === true]);
};

describe('D-413 — an Outlook delta link seeded with states only', () => {
  it('a first seed asks for states, never content, and reads nothing', async () => {
    const o = outlook({ inbox: [whole('m1'), whole('m2')] });
    expect(await poll(o, holding({}))).toEqual([]);
    expect(o.seeds()).toEqual([GRAPH_STATE_SELECT]);
    expect(o.reads()).toEqual([]);
    expect(o.link()).toBe(SEEDED_STATES);
  });

  it('a poll hands on what the mailbox holds as states, and reads whole only what it does not hold, or a draft', async () => {
    const o = outlook({
      link: SEEDED_STATES,
      changes: [
        whole('m1'),
        whole('m2', { isRead: true }),
        whole('m3'),
        whole('d1', { isDraft: true }),
        { removed: 'r1' },
        whole('g1'),
      ],
      gone: ['g1'],
    });
    const events = await poll(o, holding({ m1: {}, m2: {}, d1: {}, r1: {} }));
    expect(events).toEqual([['state', 'm2', false], ['updated', 'm3', false], ['updated', 'd1', false], ['deleted', 'r1', false]]);
    // Read whole: the one it did not hold, the draft, and the one gone by the time it was read.
    expect(o.reads()).toEqual(['m3', 'd1', 'g1']);
    expect(o.link()).toBe(NEXT);
  });

  it('a read that fails leaves the link, so the next poll hands it on again', async () => {
    const o = outlook({ link: SEEDED_STATES, changes: [whole('m4')], failing: ['m4'] });
    expect(await poll(o, holding({}))).toEqual([]);
    expect(o.link()).toBe(SEEDED_STATES);
  });

  it('reads whole every change when the mailbox cannot say what it holds', async () => {
    const o = outlook({ link: SEEDED_STATES, changes: [whole('m1', { isRead: true })] });
    expect(await poll(o)).toEqual([['updated', 'm1', false]]);
    expect(o.reads()).toEqual(['m1']);
  });

  it('a link seeded before carries whole messages, taken as before, reading nothing more', async () => {
    const o = outlook({ link: SEEDED_WHOLE, changes: [whole('m3')] });
    expect(await poll(o, holding({}))).toEqual([['updated', 'm3', false]]);
    expect(o.reads()).toEqual([]);
  });

  it('a recovery walks states, reading whole only what the mailbox does not hold', async () => {
    const o = outlook({ link: EXPIRED, inbox: [whole('m1'), whole('m5')] });
    expect(await poll(o, holding({ m1: {} }))).toEqual([['updated', 'm5', true]]);
    expect(o.seeds()).toEqual([GRAPH_STATE_SELECT]);
    expect(o.reads()).toEqual(['m5']);
    expect(o.link()).toBe(SEEDED_STATES);
  });
});
