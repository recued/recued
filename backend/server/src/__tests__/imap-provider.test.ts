/** Phase D (D-106) — IMAP provider tests (Commit 13).
 *
 *  Exercises `createImapProvider` against an in-memory fake client so
 *  we don't need a wildduck / dovecot harness. The fake mimics the
 *  imapflow surface: connect / logout / mailboxOpen / search / fetch /
 *  idle + `exists` / `expunge` / `flags` / `close` event emission.
 *
 *  Coverage targets:
 *    - connect opens every configured folder
 *    - initialScan fetches the UIDs matching `since:` and streams
 *      canonical messages to the callback
 *    - onMessage returning false aborts the scan early
 *    - live sync: exists / expunge / flags translate to created /
 *      deleted / updated events
 *    - reconnect path: a `close` event while not stopping triggers
 *      client recreation
 *    - close()/logout(): clean teardown + double-close is a no-op
 *    - health surfaces last_successful_sync / error_count
 *    - canonicalizer folds RFC-822 → CanonicalMessage correctly
 */

import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FetchMessageObject,
  FetchQueryObject,
  MailboxObject,
  SearchObject,
} from 'imapflow';

import {
  canonicalizeImap,
  createImapProvider,
  IMAP_LOGOUT_GRACE_MS,
  imapMessageDirectionForMailbox,
  type ImapClient,
  type ImapClientFactory,
  type ImapProviderConfig,
} from '../collections/mail/imap-provider.js';
import { CollectionStoppedError } from '../collections/stop-signal.js';
import type {
  InitialScanProgress,
  MailProvider,
  ProviderSyncCallback,
  ProviderSyncEvent,
  ProviderSyncOptions,
} from '../collections/mail/provider.js';
import type { OAuthAccountStore } from '../collections/mail/oauth.js';

// ────────────────────────────────────────────────────────────────
// Fake IMAP client — programmatic messages + events per folder.
// ────────────────────────────────────────────────────────────────

interface FakeMessage {
  uid: number;
  seq?: number;
  source: Buffer;
  flags?: Set<string>;
  internalDate?: Date;
}

interface FakeFolder {
  path: string;
  messages: FakeMessage[];
  /** UIDNEXT as SELECT reports it; defaults to one past the highest UID. */
  uidNext?: number;
}

/** An IMAP UID set (`3`, `2:4`, `5:*`, `1,4,9`) against the folder's UIDs;
 *  `*` is the highest UID, and a range's ends may come in either order. */
const inUidSet = (set: string, uid: number, highest: number): boolean =>
  set.split(',').some((part) => {
    const [a, b = a] = part.split(':').map((end) => (end === '*' ? highest : Number(end)));
    return uid >= Math.min(a, b) && uid <= Math.max(a, b);
  });

interface FakeState {
  folders: Map<string, FakeFolder>;
  clients: FakeClient[];
  mailboxes?: Array<{ path: string; specialUse?: string }>;
  connectError?: Error;
  mailboxOpenError?: Error;
  mailboxOpenErrorPath?: string;
  fetchThrows?: boolean;
  fetches: Array<{ range: string | number[]; uidMode: boolean }>;
  /** D-413 slice 2 — the ranges of the FETCHes that asked for bodies (`source`), in order. */
  bodies?: Array<string | number[]>;
  /** D-413 slice 2 — a FETCH answers in sequence order, as a server does, not in the order its UIDs were asked. */
  fetchInSequenceOrder?: boolean;
  /** D-413 slice 2 — the server drops the connection after this many messages of a FETCH of bodies (`bodies`) or of
   *  UIDs and flags: the FETCH ends without an error, and the client is no longer usable. */
  fetchEndsAfter?: { after: number; bodies: boolean };
  /** UIDVALIDITY as SELECT reports it; 1 when unset. */
  uidValidity?: number;
  /** Messages the open folder claims beyond those it holds: a FETCH then
   *  comes back short of its EXISTS count. */
  phantomExists?: number;
  /** LOGOUT is sent but never answered (until the client closes). */
  logoutHangs?: boolean;
  /** CONNECT never completes (until the client closes). */
  connectHolds?: boolean;
  /** A FETCH of bodies stalls after this many messages (until the client closes). */
  fetchHoldsAfter?: number;
}

class FakeClient extends EventEmitter implements ImapClient {
  usable = false;
  path = '';
  closed = false;
  logoutCalls = 0;
  /** Commands waiting on the server: closing rejects them, as imapflow's
   *  `close()` rejects every queued request. */
  private readonly waiting = new Set<(err: Error) => void>();

  constructor(private readonly state: FakeState) {
    super();
    state.clients.push(this);
  }

  private held(): Promise<never> {
    return new Promise<never>((_resolve, reject) => { this.waiting.add(reject); });
  }

  async connect(): Promise<void> {
    if (this.state.connectError) throw this.state.connectError;
    if (this.state.connectHolds) await this.held();
    this.usable = true;
  }

  async logout(): Promise<void> {
    this.logoutCalls += 1;
    if (this.state.logoutHangs) await this.held();
    this.usable = false;
    this.closed = true;
  }

  close(): void {
    this.usable = false;
    this.closed = true;
    for (const reject of this.waiting) reject(Object.assign(new Error('Connection not available'), { code: 'NoConnection' }));
    this.waiting.clear();
  }

  async mailboxOpen(path: string): Promise<MailboxObject> {
    if (
      this.state.mailboxOpenError
      && (this.state.mailboxOpenErrorPath === undefined
        || this.state.mailboxOpenErrorPath === path)
    ) {
      throw this.state.mailboxOpenError;
    }
    this.path = path;
    const folder = this.state.folders.get(path);
    const highest = Math.max(0, ...(folder?.messages.map((m) => m.uid) ?? []));
    return {
      path,
      delimiter: '/',
      flags: new Set(),
      exists: folder?.messages.length ?? 0,
      uidValidity: BigInt(this.state.uidValidity ?? 1),
      uidNext: folder?.uidNext ?? highest + 1,
    } as unknown as MailboxObject;
  }

  /** The open folder as the server last described it, as imapflow keeps it;
   *  `false` once closed, as imapflow clears it. */
  get mailbox(): MailboxObject | false {
    const folder = this.path ? this.state.folders.get(this.path) : undefined;
    if (!folder || this.closed) return false;
    return { path: this.path, exists: folder.messages.length + (this.state.phantomExists ?? 0) } as unknown as MailboxObject;
  }

  async list(): Promise<Array<{ path: string; specialUse?: string }>> {
    return this.state.mailboxes ?? [...this.state.folders.keys()].map((path) => ({ path }));
  }

  async search(query: SearchObject, _o?: { uid?: boolean }): Promise<number[] | false> {
    // imapflow answers `undefined` once its connection is gone (no mailbox).
    if (this.closed) return undefined as unknown as false;
    const folder = this.state.folders.get(this.path);
    if (!folder) return [];
    const since = query.since ? new Date(query.since as string) : null;
    const uidSet = typeof query.uid === 'string' ? query.uid : null;
    const highest = Math.max(0, ...folder.messages.map((m) => m.uid));
    const out: number[] = [];
    for (const m of folder.messages) {
      const when = m.internalDate ?? new Date(0);
      if (since && when.getTime() < since.getTime()) continue;
      if (uidSet !== null && !inUidSet(uidSet, m.uid, highest)) continue;
      out.push(m.uid);
    }
    return out;
  }

  async *fetch(
    range: string | number[],
    _q: FetchQueryObject,
    _o?: { uid?: boolean },
  ): AsyncIterable<FetchMessageObject> {
    if (this.state.fetchThrows) throw new Error('boom');
    this.state.fetches.push({ range, uidMode: _o?.uid === true });
    if (_q.source === true) (this.state.bodies ??= []).push(range);
    const folder = this.state.folders.get(this.path);
    if (!folder) return;
    const highest = Math.max(0, ...folder.messages.map((m) => m.uid));
    const selected = Array.isArray(range)
      ? (_o?.uid === true
          ? range.map((uid) => folder.messages.find((message) => message.uid === uid))
          : range.map((seq) => folder.messages.find(
              (message, index) => (message.seq ?? index + 1) === seq,
            )))
      : _o?.uid === true
        ? folder.messages.filter((message) => inUidSet(range, message.uid, highest))
      : range.split(',').flatMap((part) => {
          const seq = Number.parseInt(part, 10);
          if (!Number.isSafeInteger(seq)) return [];
          const message = folder.messages.find(
            (candidate, index) => (candidate.seq ?? index + 1) === seq,
          );
          return message ? [message] : [];
        });
    let yielded = 0;
    if (this.state.fetchInSequenceOrder) {
      selected.sort((a, b) => (a && b ? folder.messages.indexOf(a) - folder.messages.indexOf(b) : 0));
    }
    for (const m of selected) {
      if (!m) continue;
      const ends = this.state.fetchEndsAfter;
      if (ends && ends.bodies === (_q.source === true) && yielded >= ends.after) {
        this.usable = false;
        this.closed = true;
        return;
      }
      // D-413 slice 2 — a first read lists UIDs and flags first, then fetches bodies: the hold is on the bodies.
      if (this.state.fetchHoldsAfter !== undefined && _q.source === true && yielded >= this.state.fetchHoldsAfter) await this.held();
      yielded += 1;
      const index = folder.messages.indexOf(m);
      const wanted = Array.isArray(_q.headers) ? _q.headers.map((name) => name.toLowerCase()) : null;
      yield {
        seq: m.seq ?? index + 1,
        uid: m.uid,
        source: m.source,
        flags: m.flags,
        internalDate: m.internalDate,
        // D-413 slice 1 — `headers: [...]`: those lines of the header block alone, as imapflow hands them back.
        ...(wanted ? { headers: Buffer.from(`${m.source.toString('utf8').split('\r\n\r\n', 1)[0]!.split('\r\n')
          .filter((line) => wanted.includes(line.slice(0, line.indexOf(':')).toLowerCase())).join('\r\n')}\r\n\r\n`) } : {}),
      } as unknown as FetchMessageObject;
    }
  }

  async idle(): Promise<boolean> {
    return true;
  }
}

const makeFactory = (state: FakeState): ImapClientFactory => () =>
  new FakeClient(state);

const makeDeliveryStore = (): OAuthAccountStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    async get(key) { return data.get(key) ?? null; },
    async set(key, value) { data.set(key, value); },
    async delete(key) { data.delete(key); },
    async getAll() { return Object.fromEntries(data); },
  };
};

const makeRfc822 = (opts: {
  from?: string;
  to?: string;
  cc?: string;
  subject?: string;
  body?: string;
  messageId?: string;
  references?: string;
  date?: string;
}): Buffer => {
  const lines = [
    `From: ${opts.from ?? 'alice@example.com'}`,
    `To: ${opts.to ?? 'bob@example.com'}`,
    ...(opts.cc ? [`Cc: ${opts.cc}`] : []),
    `Subject: ${opts.subject ?? 'hello'}`,
    `Message-ID: <${opts.messageId ?? 'msg-1@example.com'}>`,
    ...(opts.references ? [`References: <${opts.references}>`] : []),
    `Date: ${opts.date ?? 'Mon, 1 Jan 2024 10:00:00 +0000'}`,
    'Content-Type: text/plain; charset="utf-8"',
    '',
    opts.body ?? 'body text',
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8');
};

const makeRfc822WithAttachment = (opts: {
  filename?: string;
  mime?: string;
  bytes: Buffer;
}): Buffer => {
  const boundary = 'recued-test-boundary';
  const lines = [
    'From: alice@example.com',
    'To: bob@example.com',
    'Subject: attachment',
    'Message-ID: <attach@example.com>',
    'Date: Mon, 1 Jan 2024 10:00:00 +0000',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    '',
    'body',
    `--${boundary}`,
    `Content-Type: ${opts.mime ?? 'application/pdf'}`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${opts.filename ?? 'report.pdf'}"`,
    '',
    opts.bytes.toString('base64'),
    `--${boundary}--`,
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8');
};

const mkConfig = (overrides: Partial<ImapProviderConfig> = {}): ImapProviderConfig => ({
  host: 'imap.example.com',
  port: 993,
  secure: true,
  username: 'user',
  password: 'pass',
  folders: ['INBOX'],
  reconnectInitialMs: 1,
  reconnectCapMs: 4,
  ...overrides,
});

interface Harness {
  state: FakeState;
  provider: MailProvider;
  events: ProviderSyncEvent[];
  cb: ProviderSyncCallback;
  cfg: () => ImapProviderConfig;
}

const newHarness = (opts: {
  cfg?: Partial<ImapProviderConfig>;
  seed?: Record<string, FakeMessage[]>;
  connectError?: Error;
  mailboxOpenError?: Error;
  mailboxOpenErrorPath?: string;
  mailboxes?: Array<{ path: string; specialUse?: string }>;
  deliveryStore?: OAuthAccountStore;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
} = {}): Harness => {
  const state: FakeState = {
    folders: new Map(),
    clients: [],
    connectError: opts.connectError,
    mailboxOpenError: opts.mailboxOpenError,
    mailboxOpenErrorPath: opts.mailboxOpenErrorPath,
    mailboxes: opts.mailboxes,
    fetches: [],
  };
  const seed = opts.seed ?? { INBOX: [] };
  for (const [path, messages] of Object.entries(seed)) {
    state.folders.set(path, { path, messages });
  }
  const cfg = (): ImapProviderConfig => mkConfig({ folders: Object.keys(seed), ...opts.cfg });
  const provider = createImapProvider({
    slug: 'work',
    config: cfg,
    clientFactory: makeFactory(state),
    sleep: opts.sleep ?? (() => Promise.resolve()),
    ...(opts.deliveryStore ? { deliveryStore: opts.deliveryStore } : {}),
    ...(opts.now ? { now: opts.now } : {}),
  });
  const events: ProviderSyncEvent[] = [];
  const cb: ProviderSyncCallback = async (e) => { events.push(e); };
  return { state, provider, events, cb, cfg };
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const waitForEvent = async (
  events: readonly ProviderSyncEvent[],
  predicate: (event: ProviderSyncEvent) => boolean,
): Promise<ProviderSyncEvent | undefined> => {
  const deadline = Date.now() + 3_000;
  do {
    const event = events.find(predicate);
    if (event) return event;
    await sleep(25);
  } while (Date.now() < deadline);
  return events.find(predicate);
};

const waitForCondition = async (predicate: () => boolean): Promise<boolean> => {
  const deadline = Date.now() + 3_000;
  do {
    if (predicate()) return true;
    await sleep(25);
  } while (Date.now() < deadline);
  return predicate();
};

let h: Harness;
afterEach(async () => { await h?.provider.close(); });

// ────────────────────────────────────────────────────────────────
// connect + initialScan
// ────────────────────────────────────────────────────────────────

describe('ImapProvider — connect', () => {
  it('does not resume before it is connected, nor without a stored cursor', async () => {
    h = newHarness();
    expect(h.provider.resumesFromCursor).toBe(false);
    await h.provider.connect();
    expect(h.provider.resumesFromCursor).toBe(false);
  });

  it('opens one client per configured folder', async () => {
    h = newHarness({ seed: { INBOX: [], Archive: [] } });
    await h.provider.connect();
    expect(h.state.clients.length).toBe(2);
    expect(h.state.clients[0].path).toBe('INBOX');
    expect(h.state.clients[1].path).toBe('Archive');
  });

  it('carries a localized folder special-use direction through real provider ingest', async () => {
    h = newHarness({
      seed: {
        Gesendet: [{
          uid: 1,
          source: makeRfc822({ from: 'owner@example.com' }),
          flags: new Set(),
          internalDate: new Date(),
        }],
      },
      mailboxes: [{ path: 'Gesendet', specialUse: '\\Sent' }],
    });
    await h.provider.connect();
    const directions: unknown[] = [];
    await h.provider.initialScan({
      backfill_days: 30,
      onMessage: async (message) => {
        directions.push(message.direction);
        return true;
      },
    });

    expect(directions).toEqual(['outbound']);
  });

  it('surfaces connect errors to the caller', async () => {
    h = newHarness({ connectError: new Error('offline') });
    await expect(h.provider.connect()).rejects.toThrow(/offline/);
  });

  it('surfaces mailboxOpen errors to the caller', async () => {
    h = newHarness({ mailboxOpenError: new Error('no such folder') });
    await expect(h.provider.connect()).rejects.toThrow(/no such folder/);
  });

  it('closes folders opened before a later folder fails to connect', async () => {
    h = newHarness({
      seed: { INBOX: [], Archive: [] },
      mailboxOpenError: new Error('archive unavailable'),
      mailboxOpenErrorPath: 'Archive',
    });

    await expect(h.provider.connect()).rejects.toThrow('archive unavailable');

    expect(h.state.clients).toHaveLength(2);
    expect(h.state.clients[0]?.path).toBe('INBOX');
    expect(h.state.clients.every((client) => client.closed || !client.usable)).toBe(true);
  });
});

describe('ImapProvider — sent mail (2026-12-24)', () => {
  const refused = (message: string) => Object.assign(new Error(message), { responseStatus: 'NO' });
  const paths = () => h.state.clients.map((client) => client.path);
  const SENT = [{ path: 'INBOX' }, { path: 'Archive' }, { path: 'Gesendet', specialUse: '\\Sent' }];

  it('also reads the folder the server marks as Sent, whatever its name, after the folders named', async () => {
    h = newHarness({
      seed: { INBOX: [], Gesendet: [{ uid: 4, source: makeRfc822({ from: 'owner@example.com' }), flags: new Set(), internalDate: new Date() }] },
      cfg: { folders: ['INBOX'], sent_mail: true }, mailboxes: SENT,
    });
    expect(h.provider.sentMail).toBeUndefined();
    await h.provider.connect();
    expect(paths()).toEqual(['INBOX', 'Gesendet']);
    expect(h.provider.sentMail).toBe('on');
    const read: unknown[] = [];
    await h.provider.initialScan({ backfill_days: 30, onMessage: async (message) => { read.push([message.source_id, message.direction]); return true; } });
    expect(read).toEqual([['4@Gesendet', 'outbound']]);
  });

  it('reads it once when its owner named it too', async () => {
    h = newHarness({ seed: { INBOX: [], Gesendet: [] }, cfg: { folders: ['Gesendet', 'INBOX'], sent_mail: true }, mailboxes: SENT });
    await h.provider.connect();
    expect(paths()).toEqual(['Gesendet', 'INBOX']);
    expect(h.provider.sentMail).toBe('on');
  });

  it('reads only the folders named where it was not asked for, and says which it is', async () => {
    h = newHarness({ seed: { INBOX: [], Gesendet: [] }, cfg: { folders: ['INBOX'] }, mailboxes: SENT });
    await h.provider.connect();
    expect(paths()).toEqual(['INBOX']);
    expect(h.provider.sentMail).toBe('off');
    await h.provider.close();
    h = newHarness({ seed: { INBOX: [], Gesendet: [] }, cfg: { folders: ['INBOX', 'Gesendet'] }, mailboxes: SENT });
    await h.provider.connect();
    expect(h.provider.sentMail).toBe('on');
  });

  it('a server that marks no folder as Sent, or lists none, keeps the mailbox online and says so', async () => {
    h = newHarness({ seed: { INBOX: [] }, cfg: { folders: ['INBOX'], sent_mail: true }, mailboxes: [{ path: 'INBOX' }] });
    await h.provider.connect();
    expect(paths()).toEqual(['INBOX']);
    expect(h.provider.sentMail).toBe('not_found');
    await h.provider.close();
    h = newHarness({ seed: { INBOX: [] }, cfg: { folders: ['INBOX'], sent_mail: true } });
    const list = vi.spyOn(FakeClient.prototype, 'list').mockRejectedValue(new Error('LIST refused'));
    try { await h.provider.connect(); } finally { list.mockRestore(); }
    expect(paths()).toEqual(['INBOX']);
    expect(h.provider.sentMail).toBe('not_found');
  });

  it('a Sent folder the server refuses to open does not take the mailbox offline; a dropped connection still does', async () => {
    const sent = { seed: { INBOX: [], Gesendet: [] }, cfg: { folders: ['INBOX'], sent_mail: true }, mailboxes: SENT, mailboxOpenErrorPath: 'Gesendet' };
    h = newHarness({ ...sent, mailboxOpenError: refused('Permission denied') });
    await h.provider.connect();
    expect(h.provider.sentMail).toBe('not_found');
    expect(h.state.clients.map((client) => client.closed)).toEqual([false, true]);
    await h.provider.close();
    h = newHarness({ ...sent, mailboxOpenError: new Error('Connection not available') });
    await expect(h.provider.connect()).rejects.toThrow('Connection not available');
    expect(h.state.clients.every((client) => client.closed)).toBe(true);
  });

  it('a folder its owner named and the server refuses still fails the start', async () => {
    h = newHarness({ seed: { INBOX: [], Gesendet: [] }, cfg: { folders: ['INBOX', 'Gesendet'], sent_mail: true }, mailboxes: SENT,
      mailboxOpenError: refused('Permission denied'), mailboxOpenErrorPath: 'Gesendet' });
    await expect(h.provider.connect()).rejects.toThrow('Permission denied');
  });
});

describe('ImapProvider — initialScan', () => {
  it('streams canonical messages matching since:', async () => {
    const msg1 = {
      uid: 1,
      source: makeRfc822({ subject: 'first', messageId: 'a@x' }),
      flags: new Set<string>(['\\Seen']),
      internalDate: new Date('2026-04-01T00:00:00Z'),
    };
    const msg2 = {
      uid: 2,
      source: makeRfc822({ subject: 'second', messageId: 'b@x' }),
      flags: new Set<string>(),
      internalDate: new Date('2026-04-15T00:00:00Z'),
    };
    h = newHarness({ seed: { INBOX: [msg1, msg2] } });
    await h.provider.connect();

    const got: string[] = [];
    await h.provider.initialScan({
      backfill_days: 365,
      onMessage: async (m) => { got.push(m.subject); return true; },
    });
    expect(got.sort()).toEqual(['first', 'second']);
  });

  it('honors onMessage returning false (abort)', async () => {
    const msgs = [1, 2, 3].map((uid) => ({
      uid,
      source: makeRfc822({ subject: `s${uid}`, messageId: `id-${uid}@x` }),
      flags: new Set<string>(),
      internalDate: new Date(),
    }));
    h = newHarness({ seed: { INBOX: msgs } });
    await h.provider.connect();
    const got: string[] = [];
    await h.provider.initialScan({
      backfill_days: 30,
      onMessage: async (m) => { got.push(m.subject); return got.length < 2; },
    });
    expect(got.length).toBe(2);
  });

  it('throws when called before connect()', async () => {
    h = newHarness();
    await expect(h.provider.initialScan({ backfill_days: 7, onMessage: async () => true }))
      .rejects.toThrow(/before connect/);
  });

  it('rejects an incomplete folder scan after recording the error', async () => {
    h = newHarness({ seed: { INBOX: [{
      uid: 1,
      source: makeRfc822({}),
      flags: new Set(),
      internalDate: new Date(),
    }] } });
    await h.provider.connect();
    h.state.fetchThrows = true;
    await expect(h.provider.initialScan({
      backfill_days: 30,
      onMessage: async () => true,
    })).rejects.toThrow('imap initial scan was incomplete');
    expect(h.provider.health().error_count_24h).toBeGreaterThan(0);
  });

  it('rejects an initial scan item whose RFC-822 source is missing', async () => {
    h = newHarness({ seed: { INBOX: [{
      uid: 7,
      source: undefined as unknown as Buffer,
      flags: new Set(),
      internalDate: new Date(),
    }] } });
    await h.provider.connect();

    await expect(h.provider.initialScan({
      backfill_days: 30,
      onMessage: async () => true,
    })).rejects.toThrow('imap initial scan was incomplete');
  });
});

// ────────────────────────────────────────────────────────────────
// Live sync via event emission
// ────────────────────────────────────────────────────────────────

describe('ImapProvider — live sync', () => {
  it('translates exists → created for each new UID', async () => {
    h = newHarness({ seed: { INBOX: [] } });
    await h.provider.connect();
    const stop = await h.provider.startSync(h.cb);

    // Arriving message — seed the folder then simulate an EXISTS push.
    h.state.folders.get('INBOX')!.messages.push({
      uid: 900,
      source: makeRfc822({ subject: 'new' }),
      flags: new Set(),
      internalDate: new Date(),
    });
    h.state.clients[0].emit('exists', { count: 1, prevCount: 0, path: 'INBOX' });

    const created = await waitForEvent(h.events, (e) => e.kind === 'created');
    expect(created).toBeDefined();
    expect(created?.message?.subject).toBe('new');
    expect(created?.source_id).toBe('900@INBOX');
    expect(h.state.fetches).toContainEqual({ range: '1', uidMode: false });
    await stop();
  });

  it('replays a rejected IDLE delivery from the durable journal after restart', async () => {
    const deliveryStore = makeDeliveryStore();
    const never = (): Promise<void> => new Promise(() => {});
    const first = newHarness({
      seed: { INBOX: [{
        uid: 41,
        source: makeRfc822({ subject: 'retry me', messageId: 'retry@example.com' }),
        flags: new Set(),
        internalDate: new Date(),
      }] },
      deliveryStore,
      sleep: never,
    });
    h = first;
    await first.provider.connect();
    await first.provider.startSync(async () => {
      throw new Error('collection unavailable');
    });
    first.state.clients[0].emit('exists', { count: 1, prevCount: 0, path: 'INBOX' });

    // The folder's UID cursor is kept beside the journal.
    const journal = (): string[] => [...deliveryStore.data.keys()].filter((key) => key.includes('.pending_delivery.'));
    expect(await waitForCondition(() => journal().length === 1)).toBe(true);
    await first.provider.close();

    const recovered = newHarness({
      seed: { INBOX: [{
        uid: 41,
        source: makeRfc822({ subject: 'retry me', messageId: 'retry@example.com' }),
        flags: new Set(),
        internalDate: new Date(),
      }] },
      deliveryStore,
    });
    h = recovered;
    await recovered.provider.connect();
    await recovered.provider.startSync(recovered.cb);

    const replayed = await waitForEvent(
      recovered.events,
      (event) => event.kind === 'created' && event.source_id === '41@INBOX',
    );
    expect(replayed).toBeDefined();
    expect(journal()).toHaveLength(0);
  });

  it('drains an admitted IDLE callback before the sync stop resolves', async () => {
    h = newHarness({ seed: { INBOX: [{
      uid: 12,
      source: makeRfc822({ subject: 'in flight' }),
      flags: new Set(),
      internalDate: new Date(),
    }] } });
    await h.provider.connect();
    let release!: () => void;
    let markStarted!: () => void;
    const callbackWait = new Promise<void>((resolve) => { release = resolve; });
    const callbackStarted = new Promise<void>((resolve) => { markStarted = resolve; });
    const stop = await h.provider.startSync(async () => {
      markStarted();
      await callbackWait;
    });
    h.state.clients[0].emit('exists', { count: 1, prevCount: 0, path: 'INBOX' });
    await callbackStarted;

    let stopped = false;
    const stopping = stop().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);

    release();
    await stopping;
    expect(stopped).toBe(true);
  });

  it('translates expunge → deleted', async () => {
    h = newHarness({ seed: { INBOX: [] } });
    await h.provider.connect();
    const stop = await h.provider.startSync(h.cb);
    h.state.clients[0].emit('expunge', { uid: 7, seq: 7, path: 'INBOX' });
    const deleted = await waitForEvent(
      h.events,
      (e) => e.kind === 'deleted' && e.source_id === '7@INBOX',
    );
    expect(deleted).toBeDefined();
    await stop();
  });

  it('translates flags → updated with the new canonical message', async () => {
    h = newHarness({ seed: { INBOX: [{
      uid: 3,
      source: makeRfc822({ subject: 'flagged' }),
      flags: new Set(['\\Seen']),
      internalDate: new Date(),
    }] } });
    await h.provider.connect();
    const stop = await h.provider.startSync(h.cb);
    h.state.clients[0].emit('flags', { uid: 3, seq: 3, path: 'INBOX', flags: new Set(['\\Seen']) });
    const updated = await waitForEvent(h.events, (e) => e.kind === 'updated');
    expect(updated?.message?.is_read).toBe(true);
    await stop();
  });

  it('throws when startSync called before connect', async () => {
    h = newHarness();
    await expect(h.provider.startSync(h.cb)).rejects.toThrow(/before connect/);
  });
});

// ────────────────────────────────────────────────────────────────
// Reconnect on close
// ────────────────────────────────────────────────────────────────

// IDLE reports only what happens while it is attached: mail that came while a
// folder's connection was down was counted into its size and never fetched
// until a restart's re-list, and a message expunged meanwhile stayed.
describe('ImapProvider — catching up on what it missed', () => {
  const DAY = 86_400_000;
  const T0 = Date.UTC(2026, 9, 21, 12);
  const mail = (uid: number, at: number): FakeMessage => ({
    uid,
    source: makeRfc822({ subject: `uid ${uid}`, messageId: `<uid-${uid}@example.com>` }),
    internalDate: new Date(at),
  });
  const reconnect = async (): Promise<void> => {
    const before = h.state.clients.length;
    h.state.clients[before - 1].emit('close');
    expect(await waitForCondition(() => h.state.clients.length > before)).toBe(true);
  };
  const scan = async (days: number): Promise<void> => {
    await h.provider.initialScan({ backfill_days: days, onMessage: async () => true });
  };

  it('fetches the mail that arrived while the connection was down', async () => {
    h = newHarness({ seed: { INBOX: [mail(1, Date.now())] } });
    await h.provider.connect();
    await scan(30);
    await h.provider.startSync(h.cb);
    h.state.folders.get('INBOX')!.messages.push(mail(2, Date.now()));
    await reconnect();
    expect(await waitForEvent(h.events, (e) => e.kind === 'created' && e.source_id === '2@INBOX')).toBeDefined();
    await sleep(50);
    expect(h.events.filter((e) => e.source_id === '2@INBOX')).toHaveLength(1);
    expect(h.events.some((e) => e.source_id === '1@INBOX')).toBe(false);
  });

  it('reports a message expunged meanwhile, and not one that only left the window', async () => {
    let now = T0;
    h = newHarness({ seed: { INBOX: [mail(1, T0 - 2 * DAY), mail(2, T0)] }, now: () => now });
    await h.provider.connect();
    await scan(3);
    await h.provider.startSync(h.cb);
    // Two days on, uid 1 is older than the window; uid 2 was deleted.
    now = T0 + 2 * DAY;
    const inbox = h.state.folders.get('INBOX')!;
    inbox.messages = inbox.messages.filter((m) => m.uid !== 2);
    await reconnect();
    expect(await waitForEvent(h.events, (e) => e.kind === 'deleted' && e.source_id === '2@INBOX')).toBeDefined();
    await sleep(50);
    expect(h.events.some((e) => e.source_id === '1@INBOX')).toBe(false);
  });

  it('fetches mail that arrived after the first scan, before IDLE attached', async () => {
    h = newHarness({ seed: { INBOX: [mail(1, Date.now())] } });
    await h.provider.connect();
    await scan(30);
    h.state.folders.get('INBOX')!.messages.push(mail(2, Date.now()));
    await h.provider.startSync(h.cb);
    expect(await waitForEvent(h.events, (e) => e.kind === 'created' && e.source_id === '2@INBOX')).toBeDefined();
    expect(h.events.some((e) => e.source_id === '1@INBOX')).toBe(false);
  });

  // Nothing listened for its `close` yet, so IDLE attached to a dead connection
  // and the folder heard nothing until the next restart.
  it('reconnects a folder whose connection closed before sync started, and fetches what came meanwhile', async () => {
    h = newHarness({ seed: { INBOX: [mail(1, Date.now())] } });
    await h.provider.connect();
    await scan(30);
    h.state.folders.get('INBOX')!.messages.push(mail(2, Date.now()));
    const [first] = h.state.clients;
    first!.close();
    first!.emit('close');
    await h.provider.startSync(h.cb);
    expect(await waitForCondition(() => h.state.clients.length === 2)).toBe(true);
    expect(await waitForEvent(h.events, (e) => e.kind === 'created' && e.source_id === '2@INBOX')).toBeDefined();
    // And IDLE listens on the new connection.
    h.state.folders.get('INBOX')!.messages.push(mail(3, Date.now()));
    h.state.clients[1]!.emit('exists', { count: 3, prevCount: 2, path: 'INBOX' });
    expect(await waitForEvent(h.events, (e) => e.kind === 'created' && e.source_id === '3@INBOX')).toBeDefined();
    expect(h.events.some((e) => e.source_id === '1@INBOX')).toBe(false);
  });

  // A restart: the stored UID cursor reaches what was added while the server
  // was down, so the collection lists only the days since the last sync.
  describe('across a restart, from the stored cursor', () => {
    const cursorOf = (store: ReturnType<typeof makeDeliveryStore>): number | undefined => {
      const raw = store.data.get(`imap.work.cursor.${Buffer.from('INBOX', 'utf8').toString('base64url')}`);
      return raw === undefined ? undefined : (JSON.parse(raw) as { uid_next: number }).uid_next;
    };
    const firstSession = async (store: ReturnType<typeof makeDeliveryStore>): Promise<void> => {
      h = newHarness({ seed: { INBOX: [mail(1, Date.now())] }, deliveryStore: store });
      await h.provider.connect();
      expect(h.provider.resumesFromCursor).toBe(false);
      await scan(30);
      await h.provider.startSync(h.cb);
      expect(await waitForCondition(() => cursorOf(store) === 2)).toBe(true);
      await h.provider.close();
    };

    it('fetches mail moved in while the server was down, though its date is older than the listed days', async () => {
      const store = makeDeliveryStore();
      await firstSession(store);
      // While down: a message moved in from another folder (its date is old)
      // and one that arrived today.
      h = newHarness({ seed: { INBOX: [mail(1, Date.now()), mail(2, Date.now() - 200 * DAY), mail(3, Date.now())] }, deliveryStore: store });
      await h.provider.connect();
      expect(h.provider.resumesFromCursor).toBe(true);
      const scanned: string[] = [];
      await h.provider.initialScan({ backfill_days: 2, onMessage: async (m) => { scanned.push(m.source_id); return true; } });
      await h.provider.startSync(h.cb);
      expect(await waitForEvent(h.events, (e) => e.kind === 'created' && e.source_id === '2@INBOX')).toBeDefined();
      expect(scanned.sort()).toEqual(['1@INBOX', '3@INBOX']);
      expect(h.events.some((e) => e.source_id === '3@INBOX')).toBe(false);
      expect(await waitForCondition(() => cursorOf(store) === 4)).toBe(true);
    });

    // The reconnect stands in for the start: from the stored cursor, not from
    // this open's UIDNEXT, which is past the mail moved in while down.
    it('reconnects a folder that closed during the scan, and still fetches mail moved in while the server was down', async () => {
      const store = makeDeliveryStore();
      await firstSession(store);
      h = newHarness({ seed: { INBOX: [mail(1, Date.now()), mail(2, Date.now() - 200 * DAY)] }, deliveryStore: store });
      await h.provider.connect();
      await scan(2);
      const [first] = h.state.clients;
      first!.close();
      first!.emit('close');
      await h.provider.startSync(h.cb);
      expect(await waitForCondition(() => h.state.clients.length === 2)).toBe(true);
      expect(await waitForEvent(h.events, (e) => e.kind === 'created' && e.source_id === '2@INBOX')).toBeDefined();
      // The restart's read of every message's flags, as the start would have.
      expect(await waitForEvent(h.events, (e) => e.kind === 'folder')).toBeDefined();
      expect(await waitForCondition(() => cursorOf(store) === 3)).toBe(true);
    });

    // D-413 slice 1 — a renumbered folder used to make the next start list the whole window and read every message in
    // full, under new ids beside the old rows. Its rows are now matched to its messages by Message-ID.
    const validityOf = (store: ReturnType<typeof makeDeliveryStore>): string | undefined => {
      const raw = store.data.get(`imap.work.cursor.${Buffer.from('INBOX', 'utf8').toString('base64url')}`);
      return raw === undefined ? undefined : (JSON.parse(raw) as { uid_validity: string }).uid_validity;
    };
    const lettered = (uid: number, letter: string, at: number): FakeMessage => ({
      uid, source: makeRfc822({ subject: letter, messageId: `${letter}@example.com` }), internalDate: new Date(at),
    });
    /** The rows the collection holds, by source id: each one's Message-ID. */
    const rows = (held: Record<string, string>): ProviderSyncOptions => ({
      storedIds: async (_from, _to, folder) => (folder === 'INBOX' ? Object.keys(held) : []),
      storedMessages: async (ids) => new Map(ids.filter((id) => id in held)
        .map((id) => [id, { labels: [], complete: true, rfc_message_id: `${held[id]}@example.com` }])),
      listingStart: () => Date.now() - 30 * DAY,
    });
    const renumbered = async (store: ReturnType<typeof makeDeliveryStore>): Promise<void> => {
      await firstSession(store);
      // While down, the server renumbered INBOX, reusing UIDs: B is now 1, A is 2; C was deleted; D arrived; E is old
      // mail the mailbox never held.
      h = newHarness({ seed: { INBOX: [
        lettered(1, 'b', Date.now() - 5 * DAY),
        lettered(2, 'a', Date.now() - 6 * DAY),
        lettered(3, 'd', Date.now()),
        lettered(4, 'e', Date.now() - 100 * DAY),
      ] }, deliveryStore: store });
      h.state.uidValidity = 2;
      await h.provider.connect();
    };

    it('resumes a mailbox renumbered while the server was down, and lists none of its mail in full', async () => {
      const store = makeDeliveryStore();
      await renumbered(store);
      expect(h.provider.resumesFromCursor).toBe(true);
      const scanned: string[] = [];
      await h.provider.initialScan({ backfill_days: 2, onMessage: async (m) => { scanned.push(m.source_id); return true; } });
      expect(scanned).toEqual([]);
    });

    it('matches a renumbered folder\'s rows by Message-ID, in two steps, and reads in full only what no row held', async () => {
      const store = makeDeliveryStore();
      await renumbered(store);
      await scan(2);
      await h.provider.startSync(h.cb, rows({ '1@INBOX': 'a', '2@INBOX': 'b', '3@INBOX': 'c' }));
      expect(await waitForCondition(() => validityOf(store) === '2')).toBe(true);
      const seen = h.events.map((e) => [e.kind, e.source_id, e.state?.source_id ?? null]);
      expect(seen).toEqual([
        // Each matched row first to a key no UID can take: 1 and 2 swap.
        ['state', '2@INBOX', 'renumbering-2-1@INBOX'],
        ['state', '1@INBOX', 'renumbering-2-2@INBOX'],
        // The row nothing matched: C is gone.
        ['deleted', '3@INBOX', null],
        // Then each to its new UID.
        ['state', 'renumbering-2-1@INBOX', '1@INBOX'],
        ['state', 'renumbering-2-2@INBOX', '2@INBOX'],
        // D, which no row held, read in full; E is older than the window, and left.
        ['updated', '3@INBOX', null],
      ]);
      expect(h.events.filter((e) => e.kind === 'state').every((e) => e.recovered === true)).toBe(true);
      expect(h.events.at(-1)).toMatchObject({ recovered: true, message: { subject: 'd' } });
      // One FETCH of headers for the folder, one in full for D, and nothing else read.
      expect(h.state.fetches.filter((f) => f.range === '1:*')).toHaveLength(1);
      expect(cursorOf(store)).toBe(5);
    });

    it('reads the window in full and deletes nothing when the mailbox cannot say what it holds', async () => {
      const store = makeDeliveryStore();
      await renumbered(store);
      await scan(30);
      await h.provider.startSync(h.cb);
      expect(await waitForCondition(() => validityOf(store) === '2')).toBe(true);
      expect(h.events.map((e) => [e.kind, e.source_id]).sort()).toEqual([
        ['updated', '1@INBOX'], ['updated', '2@INBOX'], ['updated', '3@INBOX'],
      ]);
    });

    it('keeps the cursor under the old numbering when the collection refuses a step, so the next start matches again', async () => {
      const store = makeDeliveryStore();
      await renumbered(store);
      await scan(2);
      await h.provider.startSync(async (event) => {
        if (event.kind === 'deleted') throw new Error('collection unavailable');
        h.events.push(event);
      }, rows({ '1@INBOX': 'a', '2@INBOX': 'b', '3@INBOX': 'c' }));
      expect(await waitForCondition(() => h.events.some((e) => e.kind === 'updated'))).toBe(true);
      await sleep(50);
      expect(validityOf(store)).toBe('1');
    });

    it('moves past what IDLE delivers, and holds after a batch it could not deliver', async () => {
      const store = makeDeliveryStore();
      await firstSession(store);
      h = newHarness({ seed: { INBOX: [mail(1, Date.now())] }, deliveryStore: store });
      await h.provider.connect();
      await scan(2);
      let refuse = false;
      await h.provider.startSync(async (event) => {
        if (refuse) throw new Error('collection unavailable');
        h.events.push(event);
      });
      const inbox = h.state.folders.get('INBOX')!;
      inbox.messages.push(mail(2, Date.now()));
      h.state.clients[h.state.clients.length - 1].emit('exists', { count: 2, prevCount: 1, path: 'INBOX' });
      expect(await waitForCondition(() => cursorOf(store) === 3)).toBe(true);

      refuse = true;
      inbox.messages.push(mail(3, Date.now()));
      h.state.clients[h.state.clients.length - 1].emit('exists', { count: 3, prevCount: 2, path: 'INBOX' });
      await sleep(100);
      expect(cursorOf(store)).toBe(3);
    });

    const flagged = (message: FakeMessage, ...flags: string[]): FakeMessage => ({ ...message, flags: new Set(flags) });
    const firstOfThree = async (store: ReturnType<typeof makeDeliveryStore>): Promise<void> => {
      h = newHarness({ seed: { INBOX: [mail(1, Date.now() - 90 * DAY), mail(2, Date.now() - 60 * DAY), mail(3, Date.now() - 30 * DAY)] }, deliveryStore: store });
      await h.provider.connect();
      await scan(400);
      await h.provider.startSync(h.cb);
      expect(await waitForCondition(() => cursorOf(store) === 4)).toBe(true);
      // A first start has no numbering to check its rows against.
      expect(h.events.some((e) => e.kind === 'folder')).toBe(false);
      await h.provider.close();
    };

    it('reads every message\'s flags once, and hands the folder to the collection', async () => {
      const store = makeDeliveryStore();
      await firstOfThree(store);
      // While down, on another client: 1 read, 2 deleted, 3 starred.
      h = newHarness({
        seed: { INBOX: [flagged(mail(1, Date.now() - 90 * DAY), '\\Seen'), flagged(mail(3, Date.now() - 30 * DAY), '\\Flagged')] },
        deliveryStore: store,
      });
      await h.provider.connect();
      await scan(2);
      const before = h.state.fetches.length;
      await h.provider.startSync(h.cb);
      const folder = await waitForEvent(h.events, (e) => e.kind === 'folder');
      expect(folder).toMatchObject({ source_id: 'INBOX', folder: { folder: 'INBOX' } });
      expect([...folder!.folder!.messages]).toEqual([
        ['1@INBOX', { is_read: true, is_flagged: false }],
        ['3@INBOX', { is_read: false, is_flagged: true }],
      ]);
      // One FETCH of flags, not one per message; and the provider reports no
      // deletion of its own: the collection decides from the rows it holds.
      expect(h.state.fetches.slice(before)).toEqual([{ range: '1:*', uidMode: true }]);
      expect(h.events.filter((e) => e.kind !== 'folder')).toEqual([]);
    });

    it('hands over nothing when the read comes back short of what the folder holds', async () => {
      const store = makeDeliveryStore();
      await firstOfThree(store);
      h = newHarness({ seed: { INBOX: [mail(1, Date.now() - 90 * DAY)] }, deliveryStore: store });
      h.state.phantomExists = 1;
      await h.provider.connect();
      await scan(2);
      await h.provider.startSync(h.cb);
      expect(await waitForCondition(() => h.state.fetches.some((f) => f.range === '1:*'))).toBe(true);
      await sleep(50);
      expect(h.events).toEqual([]);
      expect(h.provider.health().error_count_24h).toBeGreaterThan(0);
    });
  });

  it('compares nothing when the mailbox was renumbered (UIDVALIDITY changed)', async () => {
    h = newHarness({ seed: { INBOX: [mail(1, Date.now())] } });
    await h.provider.connect();
    await scan(30);
    await h.provider.startSync(h.cb);
    h.state.uidValidity = 2;
    h.state.folders.get('INBOX')!.messages = [mail(7, Date.now())];
    await reconnect();
    await sleep(100);
    expect(h.events).toEqual([]);
  });
});

describe('ImapProvider — reconnect', () => {
  it('re-opens the client when the underlying connection drops', async () => {
    h = newHarness({ seed: { INBOX: [] } });
    await h.provider.connect();
    await h.provider.startSync(h.cb);

    const firstClient = h.state.clients[0];
    firstClient.emit('close');
    // Reconnect sleeps via our injected zero-sleep hook; give the
    // event loop one more tick for the async factory + connect chain.
    expect(await waitForCondition(() => h.state.clients.length > 1)).toBe(true);
    const latest = h.state.clients[h.state.clients.length - 1];
    expect(latest.path).toBe('INBOX');
  });

  it('does not reconnect after close()', async () => {
    h = newHarness({ seed: { INBOX: [] } });
    await h.provider.connect();
    await h.provider.startSync(h.cb);
    await h.provider.close();
    const before = h.state.clients.length;
    // Even if a residual close event fires, provider is stopped.
    await sleep(20);
    expect(h.state.clients.length).toBe(before);
  });
});

// ────────────────────────────────────────────────────────────────
// An 'error' nobody listens for ends the server
// ────────────────────────────────────────────────────────────────

/** What imapflow emits once `connect()` has resolved and the socket is reset. */
const resetError = (): Error => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });

// An emitter with no 'error' listener throws the error — out of a socket
// callback, where the server's crash handler exits. A folder's client listened
// only once sync started.
describe('ImapProvider — a folder connection always listens for errors', () => {
  it('during the first scan, before sync starts', async () => {
    h = newHarness({ seed: { INBOX: [], Archive: [] } });
    await h.provider.connect();
    for (const client of h.state.clients) {
      expect(() => client.emit('error', resetError())).not.toThrow();
    }
    // Counted, not swallowed.
    expect(h.provider.health().error_count_24h).toBe(2);
  });

  it('while a reconnect opens the folder', async () => {
    h = newHarness();
    await h.provider.connect();
    await h.provider.startSync(h.cb);
    h.state.connectHolds = true;
    h.state.clients[0]!.emit('close');
    expect(await waitForCondition(() => h.state.clients.length === 2)).toBe(true);
    expect(() => h.state.clients[1]!.emit('error', resetError())).not.toThrow();
  });

  it('while a stop logs the folder out, its sync listeners gone', async () => {
    h = newHarness();
    await h.provider.connect();
    const stop = await h.provider.startSync(h.cb);
    await stop();
    h.state.logoutHangs = true;
    const closing = h.provider.close();
    expect(await waitForCondition(() => h.state.clients[0]!.logoutCalls === 1)).toBe(true);
    expect(() => h.state.clients[0]!.emit('error', resetError())).not.toThrow();
    await closing;
  });
});

// ────────────────────────────────────────────────────────────────
// close / idempotency / health
// ────────────────────────────────────────────────────────────────

describe('ImapProvider — close + health', () => {
  it('logs out every client on close() and is idempotent', async () => {
    h = newHarness({ seed: { INBOX: [], Archive: [] } });
    await h.provider.connect();
    await h.provider.close();
    expect(h.state.clients.every((c) => c.closed || !c.usable)).toBe(true);
    await h.provider.close();
  });

  it('health reflects sync progress + errors', async () => {
    h = newHarness({ seed: { INBOX: [{
      uid: 1,
      source: makeRfc822({}),
      flags: new Set(),
      internalDate: new Date('2026-04-10T00:00:00Z'),
    }] } });
    await h.provider.connect();
    await h.provider.initialScan({ backfill_days: 30, onMessage: async () => true });
    const hr = h.provider.health();
    expect(hr.last_successful_sync_at).toBeGreaterThan(0);
    expect(hr.error_count_24h).toBe(0);
    expect(hr.pending_queue_size).toBe(0);
  });
});

// ────────────────────────────────────────────────────────────────
// Stopping within the grace — the lifecycle drain's 5 s step
// ────────────────────────────────────────────────────────────────

/** Whether a promise has settled yet, readable without awaiting it. */
const track = (work: Promise<unknown>): { readonly done: boolean } => {
  const settled = { done: false };
  void work.then(() => { settled.done = true; }, () => { settled.done = true; });
  return settled;
};

describe('ImapProvider — close returns within the grace', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('logs every folder out at once, and closes the sockets whose LOGOUT is never answered', async () => {
    h = newHarness({ seed: { INBOX: [], Archive: [] } });
    await h.provider.connect();
    h.state.logoutHangs = true;
    vi.useFakeTimers();

    const closing = track(h.provider.close());
    await vi.advanceTimersByTimeAsync(0);
    // Both LOGOUTs went out before either was answered: side by side, not one
    // queued behind the other.
    expect(h.state.clients.map((client) => client.logoutCalls)).toEqual([1, 1]);
    expect(closing.done).toBe(false);
    await vi.advanceTimersByTimeAsync(IMAP_LOGOUT_GRACE_MS);
    expect(closing.done).toBe(true);
    expect(h.state.clients.every((client) => client.closed)).toBe(true);
  });

  it('closes a client mid-FETCH without a LOGOUT, and the first scan it cut short rejects', async () => {
    const now = Date.now();
    h = newHarness({ seed: { INBOX: [1, 2, 3].map((uid) => ({
      uid, source: makeRfc822({ messageId: `m${uid}@example.com` }), internalDate: new Date(now),
    })) } });
    h.state.fetchHoldsAfter = 1;
    await h.provider.connect();
    const scanned: string[] = [];
    const scanning = h.provider.initialScan({
      backfill_days: 30,
      onMessage: async (message) => { scanned.push(message.source_id); return true; },
    });
    scanning.catch(() => {});
    expect(await waitForCondition(() => scanned.length === 1)).toBe(true);

    vi.useFakeTimers();
    const closing = track(h.provider.close());
    // No LOGOUT to wait for: it would queue behind the rest of the FETCH.
    await vi.advanceTimersByTimeAsync(0);
    expect(closing.done).toBe(true);
    const [client] = h.state.clients;
    expect(client!.logoutCalls).toBe(0);
    expect(client!.closed).toBe(true);
    vi.useRealTimers();
    // A scan that did not reach the end of the folder is not complete.
    await expect(scanning).rejects.toBeInstanceOf(CollectionStoppedError);
    // D-413 slice 2 — highest UID first: the newest mail comes in first.
    expect(scanned).toEqual(['3@INBOX']);
  });

  it('reaches a folder still connecting, and the connect it cut short fails', async () => {
    h = newHarness({ seed: { INBOX: [], Archive: [] } });
    h.state.connectHolds = true;
    const connecting = h.provider.connect();
    connecting.catch(() => {});
    expect(await waitForCondition(() => h.state.clients.length === 1)).toBe(true);

    await h.provider.close();
    await expect(connecting).rejects.toBeDefined();
    // The first folder's client was closed; the second never began.
    expect(h.state.clients).toHaveLength(1);
    expect(h.state.clients[0]!.closed).toBe(true);
    // Nothing of that connection is left for a later start to trip over.
    await expect(h.provider.startSync(h.cb)).rejects.toThrow(/before connect/);
  });

  it('gives a one-off lookup client short timeouts, and a folder\'s IDLE client none', async () => {
    const state: FakeState = {
      folders: new Map([['INBOX', { path: 'INBOX', messages: [{
        uid: 1, source: makeRfc822({}), internalDate: new Date(),
      }] }]]),
      clients: [],
      fetches: [],
    };
    const made: Array<{ options: Parameters<ImapClientFactory>[0]; client: FakeClient }> = [];
    h = {
      state,
      provider: createImapProvider({
        slug: 'work',
        config: () => mkConfig({ folders: ['INBOX'] }),
        clientFactory: (options) => {
          const client = new FakeClient(state);
          made.push({ options, client });
          return client;
        },
        sleep: () => Promise.resolve(),
      }),
      events: [],
      cb: async () => {},
      cfg: () => mkConfig({ folders: ['INBOX'] }),
    };
    await h.provider.connect();
    await h.provider.startSync(h.cb);
    // The folder's connection drops, and the reconnect opens another.
    made[0]!.client.emit('close');
    expect(await waitForCondition(() => made.length === 2)).toBe(true);
    // One message read again, on a connection of its own.
    await h.provider.fetchMessage!('1@INBOX');
    expect(made).toHaveLength(3);

    const [folder, reconnected, lookup] = made;
    for (const sync of [folder!, reconnected!]) {
      expect(sync.options).not.toHaveProperty('socketTimeout');
      expect(sync.options).not.toHaveProperty('connectionTimeout');
      expect(sync.options).not.toHaveProperty('greetingTimeout');
    }
    expect(lookup!.options).toMatchObject({ connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 15_000 });
    // imapflow reports a socket timeout as an 'error' event, which an emitter
    // with no listener throws — out of a socket callback, taking the process.
    expect(() => lookup!.client.emit('error', Object.assign(new Error('Socket timeout'), { code: 'ETIMEOUT' })))
      .not.toThrow();
  });

  it('leaves the stored cursor where it was when a catch-up resumes after the close', async () => {
    const store = makeDeliveryStore();
    const cursorKey = `imap.work.cursor.${Buffer.from('INBOX', 'utf8').toString('base64url')}`;
    // The last session delivered uid 1; 2 and 3 arrived while the server was down.
    store.data.set(cursorKey, JSON.stringify({ schema_version: 1, uid_validity: '1', uid_next: 2 }));
    const now = Date.now();
    h = newHarness({
      seed: { INBOX: [1, 2, 3].map((uid) => ({
        uid, source: makeRfc822({ messageId: `m${uid}@example.com` }), internalDate: new Date(now),
      })) },
      deliveryStore: store,
    });
    await h.provider.connect();
    let releaseFolder!: () => void;
    const folderHeld = new Promise<void>((resolve) => { releaseFolder = resolve; });
    let folderSeen = false;
    // The collection is still storing the folder's flags when the stop comes.
    await h.provider.startSync(async (event) => {
      if (event.kind === 'folder') { folderSeen = true; await folderHeld; return; }
      h.events.push(event);
    });
    expect(await waitForCondition(() => folderSeen)).toBe(true);

    const closing = h.provider.close();
    releaseFolder();
    await closing;
    await sleep(25);

    // Read against the closed connection, the folder would look empty and the
    // cursor would move past 2 and 3, which the next start would then never
    // fetch. It stays, and the next start fetches them.
    expect(JSON.parse(store.data.get(cursorKey)!)).toMatchObject({ uid_next: 2 });
    expect(h.events).toEqual([]);
  });
});

// ────────────────────────────────────────────────────────────────
// Canonicalizer — direct unit tests
// ────────────────────────────────────────────────────────────────

describe('canonicalizeImap', () => {
  it('extracts from / to / cc / subject / body', async () => {
    const source = makeRfc822({
      from: 'alice@example.com',
      to: 'bob@example.com',
      cc: 'carol@example.com',
      subject: 'Q3 review',
      body: 'plain body',
    });
    const canonical = await canonicalizeImap(source, {
      uid: 42,
      folder: 'INBOX',
      flags: new Set(['\\Seen']),
      internalDate: new Date('2026-04-10T00:00:00Z'),
    });
    expect(canonical.from).toBe('alice@example.com');
    expect(canonical.to).toEqual(['bob@example.com']);
    expect(canonical.cc).toEqual(['carol@example.com']);
    expect(canonical.subject).toBe('Q3 review');
    expect(canonical.body_text.trim()).toBe('plain body');
    expect(canonical.is_read).toBe(true);
    expect(canonical.folder_or_label).toBe('INBOX');
    expect(canonical.direction).toBe('inbound');
    expect(canonical.source_id).toBe('42@INBOX');
  });

  it('uses RFC special-use flags for localized Sent and Drafts folder names', () => {
    const mailboxes = [
      { path: 'Gesendet', specialUse: '\\Sent' },
      { path: 'Brouillons', specialUse: '\\Drafts' },
    ];

    expect(imapMessageDirectionForMailbox('Gesendet', mailboxes)).toBe('outbound');
    expect(imapMessageDirectionForMailbox('Brouillons', mailboxes)).toBe('draft');
    expect(imapMessageDirectionForMailbox('Projet secret', mailboxes)).toBe('unknown');
  });

  it('names Sent and Drafts by the folders the send and draft lookups fall back to, when no folder is flagged', () => {
    const plain = [{ path: 'INBOX' }, { path: 'Sent Items' }, { path: 'Sent' }, { path: 'Drafts' }, { path: 'Archive' }];
    // The first candidate the server lists, as `findSentFolder` picks it.
    expect(imapMessageDirectionForMailbox('Sent', plain)).toBe('outbound');
    expect(imapMessageDirectionForMailbox('Sent Items', plain)).toBe('unknown');
    expect(imapMessageDirectionForMailbox('Drafts', plain)).toBe('draft');
    expect(imapMessageDirectionForMailbox('Archive', plain)).toBe('unknown');
    // A flagged folder is the one: a plain "Sent" beside it is not.
    const flagged = [...plain, { path: 'Gesendet', specialUse: '\\Sent' }];
    expect(imapMessageDirectionForMailbox('Sent', flagged)).toBe('unknown');
    expect(imapMessageDirectionForMailbox('Gesendet', flagged)).toBe('outbound');
  });

  it('derives thread_id from References header', async () => {
    const source = makeRfc822({
      messageId: 'child@x',
      references: 'root@x',
    });
    const canonical = await canonicalizeImap(source, {
      uid: 1,
      folder: 'INBOX',
      flags: new Set(),
      internalDate: new Date(),
    });
    expect(canonical.thread_id).toBe('root@x');
  });

  it('falls back to Message-ID when no references', async () => {
    const source = makeRfc822({ messageId: 'only@x' });
    const canonical = await canonicalizeImap(source, {
      uid: 1,
      folder: 'INBOX',
      flags: new Set(),
      internalDate: new Date(),
    });
    expect(canonical.thread_id).toBe('only@x');
  });

  it('strips HTML when no plaintext present', async () => {
    const html = [
      'From: a@x',
      'To: b@x',
      'Subject: html only',
      'Message-ID: <h@x>',
      'Content-Type: text/html',
      '',
      '<p>Hello <b>world</b></p>',
    ].join('\r\n');
    const canonical = await canonicalizeImap(Buffer.from(html), {
      uid: 1,
      folder: 'INBOX',
      flags: new Set(),
      internalDate: new Date(),
    });
    expect(canonical.body_text).toContain('Hello');
    expect(canonical.body_text).toContain('world');
    expect(canonical.body_text).not.toContain('<b>');
    expect(canonical.body_html).toBeDefined();
  });

  it('surfaces MIME attachment parts with copied bytes', async () => {
    const bytes = Buffer.from('%PDF-1.4 imap attachment bytes');
    const canonical = await canonicalizeImap(
      makeRfc822WithAttachment({
        filename: '../report.pdf',
        mime: 'application/pdf',
        bytes,
      }),
      {
        uid: 1,
        folder: 'INBOX',
        flags: new Set(),
        internalDate: new Date(),
      },
    );
    const part = canonical.attachments![0];
    expect(part).toMatchObject({
      filename: 'report.pdf',
      mime_type: 'application/pdf',
      size: bytes.length,
      source_part_id: 'part-0',
    });
    await expect(part.fetchBytes()).resolves.toEqual(bytes);
  });
});

describe('D-413 slice 2 — an IMAP first read lists first, then reads only what is missing, newest first', () => {
  const at = (daysAgo: number): Date => new Date(Date.now() - daysAgo * 86_400_000);
  /** `n` messages, a day apart (or `stepDays` apart), the newest a day old: all inside a 30-day window when n ≤ 30. */
  const inbox = (n: number, flags: Record<number, string[]> = {}, stepDays = 1): FakeMessage[] => Array.from({ length: n }, (_, i) => ({
    uid: i + 1, source: makeRfc822({ messageId: `m${i + 1}@example.com` }), internalDate: at((n - i) * stepDays),
    ...(flags[i + 1] ? { flags: new Set(flags[i + 1]) } : {}),
  }));
  /** The mailbox holds these, by UID: whole unless `complete: false`, with the flags it stored. */
  const holding = (held: Record<number, { complete?: boolean; is_read?: boolean; is_flagged?: boolean }>) =>
    async (ids: readonly string[]) => new Map(ids.flatMap((id) => {
      const row = held[Number(id.split('@')[0])];
      return row ? [[id, { labels: [], complete: row.complete ?? true, is_read: row.is_read ?? false, is_flagged: row.is_flagged ?? false }] as const] : [];
    }));
  const read = async (stored?: Parameters<typeof holding>[0], opts: { stopAt?: string; lookupFails?: boolean } = {}) => {
    const scanned: string[] = [];
    const progress: InitialScanProgress[] = [];
    await h.provider.initialScan({
      backfill_days: 30,
      ...(opts.lookupFails ? { storedMessages: async () => { throw new Error('database unavailable'); } }
        : stored ? { storedMessages: holding(stored) } : {}),
      onProgress: (p) => { progress.push(p); },
      onMessage: async (message) => {
        if (message.source_id === opts.stopAt) return false;
        scanned.push(message.source_id);
        return true;
      },
    });
    return { scanned, progress };
  };

  it('lists every UID with its flags, no bodies, then fetches bodies only for what the mailbox does not hold whole', async () => {
    h = newHarness({ seed: { INBOX: inbox(5) } });
    await h.provider.connect();
    // 2 and 4 held whole with the flags they have; 3 held without its attachments.
    const { scanned } = await read({ 2: {}, 3: { complete: false }, 4: {} });
    expect(h.state.bodies).toEqual([[5, 3, 1]]);
    expect(scanned).toEqual(['5@INBOX', '3@INBOX', '1@INBOX']);
  });

  it('reads again a held copy whose flags changed on the server, so the read leaves them right', async () => {
    // Read and flagged on the phone since it was stored.
    h = newHarness({ seed: { INBOX: inbox(3, { 2: ['\\Seen', '\\Flagged'] }) } });
    await h.provider.connect();
    const { scanned } = await read({ 1: {}, 2: { is_read: false, is_flagged: false }, 3: {} });
    expect(scanned).toEqual(['2@INBOX']);
  });

  it('reads everything, newest first, when the mailbox cannot say what it holds', async () => {
    h = newHarness({ seed: { INBOX: inbox(3) } });
    await h.provider.connect();
    const { scanned } = await read(undefined, { lookupFails: true });
    expect(scanned).toEqual(['3@INBOX', '2@INBOX', '1@INBOX']);
  });

  it('tells the mailbox what it listed, what is missing, and how far back it has come by the server\'s own date', async () => {
    h = newHarness({ seed: { INBOX: inbox(4) } });
    await h.provider.connect();
    const { progress } = await read({ 4: {} });
    expect(progress[0]).toEqual({ listed: 4, missing: 3, read: 0, through: null });
    // INTERNALDATE, not the Date header every message here shares.
    expect(progress.slice(1).map((p) => [p.read, p.through])).toEqual([
      [1, at(2).getTime()], [2, at(3).getTime()], [3, at(4).getTime()],
    ].map(([n, t]) => [n, expect.closeTo(t as number, -3)]));
  });

  it('stopped partway (paused) and started again, reads no email twice and nothing it holds', async () => {
    h = newHarness({ seed: { INBOX: inbox(5) } });
    await h.provider.connect();
    const held: Record<number, object> = {};
    const first = await read(held, { stopAt: '3@INBOX' });
    expect(first.scanned).toEqual(['5@INBOX', '4@INBOX']);
    for (const id of first.scanned) held[Number(id.split('@')[0])] = {};
    const second = await read(held);
    expect(second.scanned).toEqual(['3@INBOX', '2@INBOX', '1@INBOX']);
    expect(h.state.bodies).toEqual([[5, 4, 3, 2, 1], [3, 2, 1]]);
  });

  it('says how far back it has come only ever further back, when the server answers a batch oldest first', async () => {
    h = newHarness({ seed: { INBOX: inbox(3) } });
    h.state.fetchInSequenceOrder = true;
    await h.provider.connect();
    const { scanned, progress } = await read({});
    expect(scanned).toEqual(['1@INBOX', '2@INBOX', '3@INBOX']);
    const oldest = at(3).getTime();
    expect(progress.slice(1).map((p) => p.through)).toEqual([0, 0, 0].map(() => expect.closeTo(oldest, -3)));
  });

  it('does not call a folder read when the connection closed while the read listed it', async () => {
    h = newHarness({ seed: { INBOX: inbox(3) } });
    h.state.fetchEndsAfter = { after: 1, bodies: false };
    await h.provider.connect();
    // The one UID it listed is held, so no FETCH of bodies follows to notice the closed connection.
    await expect(read({ 1: {} })).rejects.toThrow('imap initial scan was incomplete');
  });

  it('does not call a folder read when the connection closed while its bodies came in', async () => {
    h = newHarness({ seed: { INBOX: inbox(3) } });
    h.state.fetchEndsAfter = { after: 1, bodies: true };
    await h.provider.connect();
    await expect(read({})).rejects.toThrow('imap initial scan was incomplete');
  });

  it('reads a large folder a batch at a time, the newest batch first', async () => {
    h = newHarness({ seed: { INBOX: inbox(150, {}, 1 / 24) } });
    await h.provider.connect();
    const { scanned } = await read({});
    expect(scanned).toHaveLength(150);
    expect(h.state.bodies!.map((range) => (range as number[]).length)).toEqual([100, 50]);
    expect((h.state.bodies![0] as number[])[0]).toBe(150);
    expect((h.state.bodies![1] as number[])[0]).toBe(50);
  });
});

describe('D-413 slice 3 — an IMAP first read from the mailbox\'s start, all mail included', () => {
  const DAY_IN_MS = 86_400_000;
  const message = (uid: number, daysAgo: number): FakeMessage => ({
    uid, source: makeRfc822({ messageId: `s3-${uid}@example.com` }), internalDate: new Date(Date.now() - daysAgo * DAY_IN_MS),
  });
  const scanned = async (since: number | null | undefined): Promise<string[]> => {
    h = newHarness({ seed: { INBOX: [message(1, 15 * 365), message(2, 50), message(3, 2)] } });
    await h.provider.connect();
    const got: string[] = [];
    await h.provider.initialScan({
      backfill_days: 30,
      ...(since !== undefined ? { since } : {}),
      onMessage: async (m) => { got.push(m.source_id); return true; },
    });
    return got;
  };

  it('all mail: every message the folder holds, the oldest included', async () => {
    expect(await scanned(null)).toEqual(['3@INBOX', '2@INBOX', '1@INBOX']);
  });

  it('a stored start: nothing from before it', async () => {
    expect(await scanned(Date.now() - 100 * DAY_IN_MS)).toEqual(['3@INBOX', '2@INBOX']);
  });

  it('without one, its days back, as a start\'s short scan asks', async () => {
    expect(await scanned(undefined)).toEqual(['3@INBOX']);
  });
});
