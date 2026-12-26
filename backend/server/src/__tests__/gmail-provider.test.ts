/** Phase D (D-106) — Gmail provider tests (Commit 14).
 *
 *  Exercises the Gmail REST provider against a scripted HTTP fetcher.
 *  The fetcher matches the URL against a routing table and returns
 *  canned responses — we don't talk to Google in CI.
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalizeGmail,
  createGmailProvider,
  GMAIL_LOOKUP_QUOTA_WAIT_BUDGET_MS,
  GMAIL_QUOTA_WAIT_BUDGET_MS,
  gmailPayloadFromRaw,
  gmailQuotaWaitMs,
  isGmailQuotaRefusal,
  sameGmailLabels,
  waitUnlessStopped,
  type GmailProviderConfig,
} from '../collections/mail/gmail-provider.js';
import { CollectionStoppedError } from '../collections/stop-signal.js';
import type { HttpFetcher, OAuthAccountStore, OAuthProviderConfig } from '../collections/mail/oauth.js';
import type {
  MailProvider, MailSentReconciliationQuery, MailStoredMessages, MailSyncOutcome, ProviderSyncEvent, ProviderSyncOptions,
} from '../collections/mail/provider.js';

// ────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────

const makeStore = (seed: Record<string, string> = {}): OAuthAccountStore & { data: Map<string, string> } => {
  const data = new Map<string, string>(Object.entries(seed));
  return {
    data,
    async get(k) { return data.get(k) ?? null; },
    async set(k, v) { data.set(k, v); },
    async delete(k) { data.delete(k); },
  };
};

const providerConfig: OAuthProviderConfig = {
  tokenUrl: 'https://oauth2.googleapis.com/token',
  clientId: 'cid',
  clientSecret: 'csecret',
};

const makeRfc822Base64Url = (opts: {
  from?: string; to?: string; cc?: string; subject?: string;
  body?: string; messageId?: string;
} = {}): string => {
  const lines = [
    `From: ${opts.from ?? 'alice@example.com'}`,
    `To: ${opts.to ?? 'bob@example.com'}`,
    ...(opts.cc ? [`Cc: ${opts.cc}`] : []),
    `Subject: ${opts.subject ?? 'hi'}`,
    `Message-ID: <${opts.messageId ?? 'msg@example.com'}>`,
    'Date: Mon, 1 Jan 2024 10:00:00 +0000',
    'Content-Type: text/plain; charset="utf-8"',
    '',
    opts.body ?? 'hello',
  ].join('\r\n');
  return Buffer.from(lines).toString('base64url');
};

const makeRfc822WithAttachmentBase64Url = (opts: {
  filename?: string;
  mime?: string;
  bytes: Buffer;
}): string => {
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
  ].join('\r\n');
  return Buffer.from(lines).toString('base64url');
};

interface Route {
  match: (url: string) => boolean;
  response: { status: number; body: unknown };
}

const makeRouter = (routes: Route[]): { fetcher: HttpFetcher; calls: string[] } => {
  const calls: string[] = [];
  const fetcher: HttpFetcher = async (url, _init) => {
    calls.push(url);
    for (const r of routes) {
      if (r.match(url)) {
        return {
          status: r.response.status,
          ok: r.response.status >= 200 && r.response.status < 300,
          async json() { return r.response.body; },
          async text() { return typeof r.response.body === 'string' ? r.response.body : JSON.stringify(r.response.body); },
        };
      }
    }
    // Default — 404 for unmapped routes. Fails loud in tests.
    return {
      status: 404,
      ok: false,
      async json() { return { error: 'unmapped', url }; },
      async text() { return `unmapped ${url}`; },
    };
  };
  return { fetcher, calls };
};

const mkConfig = (o: Partial<GmailProviderConfig> = {}): GmailProviderConfig => ({
  account_slug: 'work',
  backfill_days: 7,
  poll_seconds: 30,
  ...o,
});

interface Harness {
  provider: MailProvider;
  store: ReturnType<typeof makeStore>;
  calls: string[];
  events: ProviderSyncEvent[];
}

interface HarnessOpts {
  cfg?: Partial<GmailProviderConfig>;
  routes: Route[];
  accessToken?: string;
}

const newHarness = (opts: HarnessOpts): Harness => {
  const nowMs = Date.now() + 3600_000; // seeds a fresh token by default
  const store = makeStore({
    'gmail.work.access_token': opts.accessToken ?? 'at-seed',
    'gmail.work.expires_at': String(nowMs),
    'gmail.work.refresh_token': 'rt-seed',
  });
  const { fetcher, calls } = makeRouter(opts.routes);
  const events: ProviderSyncEvent[] = [];
  const provider = createGmailProvider({
    slug: 'work',
    config: () => mkConfig(opts.cfg),
    accountStore: store,
    providerConfig,
    fetcher,
    // Inject a noop scheduler so startSync doesn't fire background ticks.
    scheduler: () => () => undefined,
  });
  return { provider, store, calls, events };
};

let h: Harness;
afterEach(async () => { await h?.provider.close(); });

// ────────────────────────────────────────────────────────────────
// connect
// ────────────────────────────────────────────────────────────────

describe('GmailProvider — connect', () => {
  it('ensures a usable access token', async () => {
    h = newHarness({ routes: [] });
    await h.provider.connect();
    // cached token preserved (no network calls)
    expect(h.calls.length).toBe(0);
  });

  it('refreshes via token endpoint when stored token is expired', async () => {
    const store = makeStore({
      'gmail.work.refresh_token': 'rt-only',
    });
    const { fetcher, calls } = makeRouter([
      { match: (u) => u === 'https://oauth2.googleapis.com/token',
        response: { status: 200, body: { access_token: 'fresh', expires_in: 3600 } } },
    ]);
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await provider.connect();
    expect(calls.length).toBe(1);
    expect(store.data.get('gmail.work.access_token')).toBe('fresh');
  });
});

// ────────────────────────────────────────────────────────────────
// initialScan
// ────────────────────────────────────────────────────────────────

describe('GmailProvider — initialScan', () => {
  it('fetches newer_than:Nd and streams canonical messages', async () => {
    const raw = makeRfc822Base64Url({ subject: 'first', messageId: 'a@x' });
    h = newHarness({
      routes: [
        { match: (u) => u.includes('/profile'),
          response: { status: 200, body: { historyId: '1000', emailAddress: 'a@x' } } },
        { match: (u) => u.includes('/messages?') || u.endsWith('/messages'),
          response: { status: 200, body: { messages: [{ id: 'id-1', threadId: 't-1' }] } } },
        { match: (u) => u.includes('/messages/id-1'),
          response: { status: 200, body: { id: 'id-1', threadId: 't-1', labelIds: ['INBOX'], raw, internalDate: '1700000000000' } } },
      ],
    });
    await h.provider.connect();
    const got: string[] = [];
    await h.provider.initialScan({
      backfill_days: 7,
      onMessage: async (m) => { got.push(m.subject); return true; },
    });
    expect(got).toEqual(['first']);
    expect(h.store.data.get('gmail.work.history_id')).toBe('1000');
  });

  it('rejects when it cannot establish the pre-scan history watermark', async () => {
    h = newHarness({
      routes: [
        { match: (u) => u.includes('/profile'),
          response: { status: 503, body: { error: 'temporarily unavailable' } } },
      ],
    });
    await h.provider.connect();

    await expect(h.provider.initialScan({
      backfill_days: 7,
      onMessage: async () => true,
    })).rejects.toThrow('could not establish a history watermark');
    expect(h.store.data.has('gmail.work.history_id')).toBe(false);
  });

  it('rejects an incomplete list page instead of completing the backfill', async () => {
    h = newHarness({
      routes: [
        { match: (u) => u.includes('/profile'),
          response: { status: 200, body: { historyId: 'before-list-failure' } } },
        { match: (u) => u.includes('/messages?'),
          response: { status: 503, body: { error: 'temporarily unavailable' } } },
      ],
    });
    await h.provider.connect();

    await expect(h.provider.initialScan({
      backfill_days: 7,
      onMessage: async () => true,
    })).rejects.toThrow('could not fetch a complete message page');
    expect(h.store.data.get('gmail.work.history_id')).toBe('before-list-failure');
  });

  it('preserves the first pre-scan watermark when an item fails and the backfill retries', async () => {
    const raw = makeRfc822Base64Url({ subject: 'retry me' });
    let profileCalls = 0;
    const store = makeStore({
      'gmail.work.access_token': 'at',
      'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt',
    });
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/profile')) {
        profileCalls++;
        return {
          status: 200,
          ok: true,
          async json() { return { historyId: profileCalls === 1 ? 'before-scan' : 'too-late' }; },
          async text() { return '{}'; },
        };
      }
      if (url.includes('/messages?')) {
        return {
          status: 200,
          ok: true,
          async json() { return { messages: [{ id: 'retry-id', threadId: 't' }] }; },
          async text() { return '{}'; },
        };
      }
      if (url.includes('/messages/retry-id')) {
        return {
          status: 200,
          ok: true,
          async json() {
            return { id: 'retry-id', threadId: 't', raw, internalDate: '1' };
          },
          async text() { return '{}'; },
        };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await provider.connect();

    await expect(provider.initialScan({
      backfill_days: 7,
      onMessage: async () => { throw new Error('collection unavailable'); },
    })).rejects.toThrow('gmail initial scan was incomplete');
    expect(store.data.get('gmail.work.history_id')).toBe('before-scan');

    await provider.initialScan({ backfill_days: 7, onMessage: async () => true });
    expect(profileCalls).toBe(1);
    expect(store.data.get('gmail.work.history_id')).toBe('before-scan');
    await provider.close();
  });

  it('honors onMessage returning false (abort)', async () => {
    const rawA = makeRfc822Base64Url({ subject: 'a' });
    const rawB = makeRfc822Base64Url({ subject: 'b' });
    const routes: Route[] = [
      { match: (u) => u.includes('/profile'), response: { status: 200, body: { historyId: '1', emailAddress: 'a' } } },
      { match: (u) => u.includes('/messages?'), response: { status: 200, body: { messages: [{ id: 'A', threadId: 't' }, { id: 'B', threadId: 't' }] } } },
      { match: (u) => u.includes('/messages/A'), response: { status: 200, body: { id: 'A', threadId: 't', raw: rawA, internalDate: '1' } } },
      { match: (u) => u.includes('/messages/B'), response: { status: 200, body: { id: 'B', threadId: 't', raw: rawB, internalDate: '2' } } },
    ];
    h = newHarness({ routes });
    await h.provider.connect();
    const got: string[] = [];
    await h.provider.initialScan({
      backfill_days: 7,
      onMessage: async (m) => { got.push(m.subject); return false; },
    });
    expect(got).toEqual(['a']);
  });

  it('follows nextPageToken for paginated lists', async () => {
    const raw = makeRfc822Base64Url({});
    let phase = 0;
    const routes: Route[] = [
      { match: (u) => u.includes('/profile'), response: { status: 200, body: { historyId: '1' } } },
      { match: (u) => u.includes('/messages/'), response: { status: 200, body: { id: 'X', threadId: 't', raw, internalDate: '1' } } },
    ];
    h = newHarness({ routes });
    // Swap the list route to a two-page response.
    const listHandler = {
      match: (u: string) => u.includes('/messages?'),
      response: { status: 200, body: { messages: [], nextPageToken: '' } },
    };
    // Implement pagination by re-running fetch via a bespoke fetcher.
    const store = h.store;
    const pageCount = { n: 0 };
    const pagingFetcher: HttpFetcher = async (url, _init) => {
      if (url.includes('/profile')) {
        return { status: 200, ok: true, async json() { return { historyId: '1' }; }, async text() { return '{}'; } };
      }
      if (url.includes('/messages?')) {
        phase = 0;
        pageCount.n++;
        if (pageCount.n === 1) {
          return { status: 200, ok: true,
            async json() { return { messages: [{ id: 'A', threadId: 't' }], nextPageToken: 'P2' }; },
            async text() { return '{}'; } };
        }
        return { status: 200, ok: true,
          async json() { return { messages: [{ id: 'B', threadId: 't' }] }; },
          async text() { return '{}'; } };
      }
      if (url.includes('/messages/')) {
        return { status: 200, ok: true,
          async json() { return { id: 'A', threadId: 't', raw, internalDate: '1' }; },
          async text() { return '{}'; } };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher: pagingFetcher,
      scheduler: () => () => undefined,
    });
    await provider.connect();
    const got: string[] = [];
    await provider.initialScan({ backfill_days: 7, onMessage: async () => { got.push('ok'); return true; } });
    expect(got.length).toBe(2);
    await provider.close();
  });

  it('rejects a repeated nextPageToken before refetching it forever', async () => {
    h = newHarness({
      routes: [
        {
          match: (u) => u.includes('/profile'),
          response: { status: 200, body: { historyId: '1' } },
        },
        {
          match: (u) => u.includes('/messages?'),
          response: { status: 200, body: { messages: [], nextPageToken: 'P2' } },
        },
      ],
    });
    await h.provider.connect();
    await expect(h.provider.initialScan({
      backfill_days: 7,
      onMessage: async () => true,
    })).rejects.toThrow('repeated a page reference');
    expect(h.calls.filter((url) => url.includes('/messages?'))).toHaveLength(2);
  });

  it('rejects a non-string nextPageToken instead of treating a partial list as exhausted', async () => {
    h = newHarness({
      routes: [
        {
          match: (u) => u.includes('/profile'),
          response: { status: 200, body: { historyId: '1' } },
        },
        {
          match: (u) => u.includes('/messages?'),
          response: { status: 200, body: { messages: [], nextPageToken: 0 } },
        },
      ],
    });
    await h.provider.connect();
    await expect(h.provider.initialScan({
      backfill_days: 7,
      onMessage: async () => true,
    })).rejects.toThrow('non-string continuation');
    expect(h.calls.filter((url) => url.includes('/messages?'))).toHaveLength(1);
  });

  it('retries once on 401 with force-refreshed token', async () => {
    let attempts = 0;
    const raw = makeRfc822Base64Url({ subject: 's' });
    const store = makeStore({
      'gmail.work.access_token': 'at-stale',
      'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt',
    });
    const fetcher: HttpFetcher = async (url, init) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        return {
          status: 200, ok: true,
          async json() { return { access_token: 'at-fresh', expires_in: 3600 }; },
          async text() { return '{}'; },
        };
      }
      if (url.includes('/profile')) {
        attempts++;
        if (attempts === 1 && (init?.headers as any)?.Authorization?.includes('at-stale')) {
          return { status: 401, ok: false, async json() { return {}; }, async text() { return 'unauthorized'; } };
        }
        return { status: 200, ok: true,
          async json() { return { historyId: '1' }; },
          async text() { return '{}'; } };
      }
      if (url.includes('/messages?')) {
        return { status: 200, ok: true,
          async json() { return { messages: [] }; },
          async text() { return '{}'; } };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await provider.connect();
    await provider.initialScan({ backfill_days: 7, onMessage: async () => true });
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(store.data.get('gmail.work.access_token')).toBe('at-fresh');
    await provider.close();
  });

  it('takes an attachment from the raw message: no read in full, no read of the attachment, named by its part number', async () => {
    // 2026-12-01 — it took a second read in full (60 units) and a read of each attachment (20), and named the file by
    // Gmail's `attachmentId`, which changes from one read of a message to the next.
    const bytes = Buffer.from('%PDF-1.4 gmail attachment bytes');
    const raw = makeRfc822WithAttachmentBase64Url({
      filename: '../report.pdf',
      mime: 'application/pdf',
      bytes,
    });
    h = newHarness({
      routes: [
        { match: (u) => u.includes('/profile'),
          response: { status: 200, body: { historyId: '1000', emailAddress: 'a@x' } } },
        { match: (u) => u.includes('/messages?') || u.endsWith('/messages'),
          response: { status: 200, body: { messages: [{ id: 'id-attach', threadId: 't-1' }] } } },
        { match: (u) => u.includes('/messages/id-attach?format=raw'),
          response: { status: 200, body: { id: 'id-attach', threadId: 't-1', labelIds: ['INBOX'], raw, internalDate: '1700000000000' } } },
      ],
    });
    await h.provider.connect();
    let message;
    await h.provider.initialScan({
      backfill_days: 7,
      onMessage: async (m) => { message = m; return true; },
    });
    expect(message!.attachments).toHaveLength(1);
    const part = message!.attachments![0];
    expect(part).toMatchObject({
      filename: 'report.pdf',
      mime_type: 'application/pdf',
      size: bytes.length,
      // The message is multipart/mixed: its body is part 0, the PDF part 1, as Gmail numbers them.
      source_part_id: '1',
    });
    await expect(part.fetchBytes()).resolves.toEqual(bytes);
    expect(h.calls.filter((u) => u.includes('format=full') || u.includes('/attachments/'))).toEqual([]);
  });

  it('reads a message that carries another message in full, as before: its parts are named as Gmail names them', async () => {
    // Its inner parts' numbering was not checked against Gmail's, so it is not built from the raw message.
    const inner = ['From: carol@example.com', 'To: alice@example.com', 'Subject: inner', '', 'inner body'].join('\r\n');
    const raw = Buffer.from([
      'From: alice@example.com', 'To: bob@example.com', 'Subject: forwarded', 'Message-ID: <fwd@example.com>',
      'Date: Mon, 1 Jan 2024 10:00:00 +0000', 'Content-Type: multipart/mixed; boundary="B"', '',
      '--B', 'Content-Type: text/plain', '', 'see attached', '',
      '--B', 'Content-Type: message/rfc822', 'Content-Disposition: attachment; filename="inner.eml"', '', inner, '',
      '--B--', '',
    ].join('\r\n')).toString('base64url');
    const eml = Buffer.from(inner);
    h = newHarness({
      routes: [
        { match: (u) => u.includes('/profile'), response: { status: 200, body: { historyId: '1', emailAddress: 'a@x' } } },
        { match: (u) => u.includes('/messages?'), response: { status: 200, body: { messages: [{ id: 'fwd', threadId: 't' }] } } },
        { match: (u) => u.includes('/messages/fwd?format=raw'),
          response: { status: 200, body: { id: 'fwd', threadId: 't', labelIds: ['INBOX'], raw, internalDate: '1' } } },
        { match: (u) => u.includes('/messages/fwd?format=full'),
          response: { status: 200, body: { id: 'fwd', threadId: 't', payload: { partId: '', mimeType: 'multipart/mixed', parts: [
            { partId: '0', mimeType: 'text/plain', body: { size: 12, data: 'c2VlIGF0dGFjaGVk' } },
            { partId: '1', mimeType: 'message/rfc822', filename: 'inner.eml', body: { attachmentId: 'ATT-EML', size: eml.length } },
          ] } } } },
        { match: (u) => u.includes('/messages/fwd/attachments/ATT-EML'),
          response: { status: 200, body: { data: eml.toString('base64url'), size: eml.length } } },
      ],
    });
    await h.provider.connect();
    let message: { attachments?: Array<{ source_part_id: string; filename: string; fetchBytes(): Promise<Buffer> }> } | undefined;
    await h.provider.initialScan({ backfill_days: 7, onMessage: async (m) => { message = m; return true; } });
    expect(message!.attachments!.map((part) => [part.source_part_id, part.filename])).toEqual([['ATT-EML', 'inner.eml']]);
    await expect(message!.attachments![0]!.fetchBytes()).resolves.toEqual(eml);
    expect(h.calls.filter((u) => u.includes('format=full'))).toHaveLength(1);
  });

  it('D-315 slice 7 — keeps an invite’s nameless calendar part as invite.ics, named by its part number', async () => {
    // As Outlook sends an invite: an empty text part, then the calendar, base64, with no name.
    const ics = Buffer.from(['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:abc@example.com',
      'DTSTART:20261015T140000Z', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
    const raw = Buffer.from([
      'From: organizer@example.com', 'To: alice@example.com', 'Subject: Meeting', 'Message-ID: <invite@example.com>',
      'Date: Mon, 1 Jan 2024 10:00:00 +0000', 'Content-Type: multipart/alternative; boundary="_002_X"', '',
      '--_002_X', 'Content-Type: text/plain; charset="iso-8859-1"', 'Content-Transfer-Encoding: quoted-printable', '', '',
      '--_002_X', 'Content-Type: text/calendar; charset="utf-8"; method=REQUEST', 'Content-Transfer-Encoding: base64', '',
      ics.toString('base64'), '',
      '--_002_X--', '',
    ].join('\r\n')).toString('base64url');
    h = newHarness({
      routes: [
        { match: (u) => u.includes('/profile'), response: { status: 200, body: { historyId: '1', emailAddress: 'a@x' } } },
        { match: (u) => u.includes('/messages?'), response: { status: 200, body: { messages: [{ id: 'inv', threadId: 't' }] } } },
        { match: (u) => u.includes('/messages/inv?format=raw'),
          response: { status: 200, body: { id: 'inv', threadId: 't', labelIds: ['INBOX'], raw, internalDate: '1' } } },
      ],
    });
    await h.provider.connect();
    let message: { attachments?: Array<{ source_part_id: string; filename: string; mime_type: string; size: number; fetchBytes(): Promise<Buffer> }> } | undefined;
    await h.provider.initialScan({ backfill_days: 7, onMessage: async (m) => { message = m; return true; } });
    expect(message!.attachments!.map((p) => ({ id: p.source_part_id, name: p.filename, type: p.mime_type, size: p.size })))
      .toEqual([{ id: '1', name: 'invite.ics', type: 'text/calendar', size: ics.length }]);
    await expect(message!.attachments![0]!.fetchBytes()).resolves.toEqual(ics);
    expect(h.calls.filter((u) => u.includes('format=full') || u.includes('/attachments/'))).toEqual([]);
  });

  it('D-318 — an image of a multipart/related with no disposition is the HTML’s own: inline, as Outlook sends a logo', async () => {
    // A real Outlook 16 reply (fixtures/mail-outlook-reply-in-zoho): multipart/related, its logo (part 1) with a
    // Content-ID and no Content-Disposition. And one built beside it: an image a related part holds that says it is
    // an attachment, and one outside a related part that says nothing.
    const outlook = readFileSync(new URL('./fixtures/mail-outlook-reply-in-zoho/reply.eml', import.meta.url));
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');
    const built = Buffer.from([
      'From: alice@example.com', 'To: owner@owner.example', 'Subject: images', 'Message-ID: <images@example.com>',
      'Date: Mon, 1 Jan 2024 10:00:00 +0000', 'Content-Type: multipart/mixed; boundary="M"', '',
      '--M', 'Content-Type: multipart/related; boundary="R"', '',
      '--R', 'Content-Type: multipart/alternative; boundary="A"', '',
      '--A', 'Content-Type: text/plain', '', 'x',
      '--A', 'Content-Type: text/html', '', '<img src="cid:logo@x">',
      '--A--', '',
      '--R', 'Content-Type: image/jpeg; name="logo.jpg"', 'Content-ID: <logo@x>', 'Content-Transfer-Encoding: base64', '', jpeg,
      '--R', 'Content-Type: image/jpeg; name="says-attached.jpg"', 'Content-ID: <att@x>',
      'Content-Disposition: attachment; filename="says-attached.jpg"', 'Content-Transfer-Encoding: base64', '', jpeg,
      '--R--', '',
      '--M', 'Content-Type: image/jpeg; name="plain.jpg"', 'Content-Transfer-Encoding: base64', '', jpeg,
      '--M--', '',
    ].join('\r\n'));
    const messageOf = { 'id-outlook': outlook, 'id-built': built };
    h = newHarness({
      routes: [
        { match: (u) => u.includes('/profile'),
          response: { status: 200, body: { historyId: '1000', emailAddress: 'owner@owner.example' } } },
        { match: (u) => u.includes('/messages?') || u.endsWith('/messages'),
          response: { status: 200, body: { messages: [{ id: 'id-outlook', threadId: 't-9' }, { id: 'id-built', threadId: 't-8' }] } } },
        ...Object.entries(messageOf).map(([id, source]): Route => ({
          match: (u) => u.includes(`/messages/${id}?format=raw`),
          response: { status: 200, body: { id, threadId: 't', labelIds: ['INBOX'], raw: source.toString('base64url'), internalDate: '1790231736000' } },
        })),
      ],
    });
    await h.provider.connect();
    const parts = new Map<string, Array<{ source_part_id: string; filename: string; disposition?: string }>>();
    await h.provider.initialScan({ backfill_days: 7, onMessage: async (m) => { parts.set(m.source_id, m.attachments ?? []); return true; } });
    expect(parts.get('id-outlook')!.map((p) => [p.source_part_id, p.filename, p.disposition])).toEqual([['1', 'image001.jpg', 'inline']]);
    expect(parts.get('id-built')!.map((p) => [p.source_part_id, p.filename, p.disposition])).toEqual([
      ['0.1', 'logo.jpg', 'inline'],
      ['0.2', 'says-attached.jpg', undefined],
      ['1', 'plain.jpg', undefined],
    ]);
    expect(h.calls.filter((u) => u.includes('format=full') || u.includes('/attachments/'))).toEqual([]);
  });

  it('leaves the line break that opens a boundary out of the part before it, wherever the message puts it', async () => {
    // Gmail's sizes and bytes leave it out (41 real messages, 2026-12-01). An empty part stays empty; a part whose
    // text ends with a line break keeps it; a part that does not, has none.
    const raw = Buffer.from([
      'Content-Type: multipart/mixed; boundary="B"', '',
      '--B', 'Content-Type: text/plain', 'Content-Disposition: attachment; filename="empty.txt"', '', '',
      '--B', 'Content-Type: text/plain', 'Content-Disposition: attachment; filename="ends-in-a-break.txt"', '', 'hello', '',
      '--B', 'Content-Type: text/plain', 'Content-Disposition: attachment; filename="no-break.txt"', '', 'hello',
      '--B--', '',
    ].join('\r\n'));
    const tree = await gmailPayloadFromRaw(raw);
    expect(tree?.parts?.map((p) => [p.partId, p.filename, p.body?.bytes?.toString('latin1')])).toEqual([
      ['0', 'empty.txt', ''],
      ['1', 'ends-in-a-break.txt', 'hello\r\n'],
      ['2', 'no-break.txt', 'hello'],
    ]);
  });
});

// ────────────────────────────────────────────────────────────────
// startSync — historyId polling
// ────────────────────────────────────────────────────────────────

describe('GmailProvider — incremental sync', () => {
  it('translates messagesAdded/Deleted/labelAdded(TRASH) to events', async () => {
    const raw = makeRfc822Base64Url({ subject: 'added' });
    const store = makeStore({
      'gmail.work.access_token': 'at-seed',
      'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt',
      'gmail.work.history_id': '100',
    });
    const historyBody = {
      history: [
        { id: '101', messagesAdded: [{ message: { id: 'id-A', threadId: 't' } }] },
        { id: '102', messagesDeleted: [{ message: { id: 'id-B', threadId: 't' } }] },
        { id: '103', labelsAdded: [{ message: { id: 'id-C', threadId: 't' }, labelIds: ['TRASH'] }] },
        { id: '104', labelsAdded: [{ message: { id: 'id-D', threadId: 't' }, labelIds: ['IMPORTANT'] }] },
      ],
      historyId: '105',
    };
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/history')) {
        return { status: 200, ok: true, async json() { return historyBody; }, async text() { return '{}'; } };
      }
      const match = url.match(/\/messages\/(id-[A-D])/);
      if (match) {
        const id = match[1];
        return { status: 200, ok: true,
          async json() { return { id, threadId: 't', raw, internalDate: '1', labelIds: ['INBOX'] }; },
          async text() { return '{}'; } };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
    const events: ProviderSyncEvent[] = [];
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await provider.connect();
    await provider.startSync(async (e) => { events.push(e); });
    const kinds = events.map((e) => `${e.kind}:${e.source_id}`);
    expect(kinds).toEqual(expect.arrayContaining([
      'created:id-A',
      'deleted:id-B',
      'deleted:id-C', // TRASH label → deleted
      'updated:id-D',
    ]));
    // D-318 step 6 — seen as they arrived: no recovery mark.
    expect(events.filter((e) => e.recovered !== undefined)).toEqual([]);
    expect(store.data.get('gmail.work.history_id')).toBe('105');
    await provider.close();
  });

  it('D-423 — looks now when a question waits for a code: while it syncs, and not before or after', async () => {
    const store = makeStore({ 'gmail.work.access_token': 'at-seed', 'gmail.work.expires_at': String(Date.now() + 3600_000), 'gmail.work.refresh_token': 'rt', 'gmail.work.history_id': '100' });
    const now = vi.fn();
    const provider = createGmailProvider({ slug: 'work', config: () => mkConfig(), accountStore: store, providerConfig,
      fetcher: async () => ({ status: 200, ok: true, async json() { return { historyId: '100' }; }, async text() { return '{}'; } }),
      scheduler: () => Object.assign(() => undefined, { now }) });
    await provider.connect();
    provider.lookNow!();
    expect(now).not.toHaveBeenCalled();
    const stop = await provider.startSync(async () => undefined);
    provider.lookNow!();
    expect(now).toHaveBeenCalledOnce();
    await stop();
    provider.lookNow!();
    expect(now).toHaveBeenCalledOnce();
    await provider.close();
  });

  // D-348 §8.8 4e, ruled 2026-12-20: Gmail's Trash counts as deleted here, on every read. Live, a trash came back at
  // once: Gmail records it as TRASH added and INBOX removed, and the second's read stored the email again, labelled
  // TRASH, its facts read again. Each record below is shaped as Gmail records the change.
  const seededStore = (history_id: string) => makeStore({
    'gmail.work.access_token': 'at-seed',
    'gmail.work.expires_at': String(Date.now() + 3600_000),
    'gmail.work.refresh_token': 'rt',
    'gmail.work.history_id': history_id,
  });
  const historyFetcher = (historyBody: unknown, labels: Record<string, string[]> = {}): HttpFetcher => {
    const raw = makeRfc822Base64Url({ subject: 'trash' });
    return async (url) => {
      if (url.includes('/history')) {
        return { status: 200, ok: true, async json() { return historyBody; }, async text() { return '{}'; } };
      }
      const match = url.match(/\/messages\/(id-[A-Z0-9]+)/);
      if (match && labels[match[1]]) {
        const id = match[1];
        return { status: 200, ok: true,
          async json() { return { id, threadId: 't', raw, internalDate: '1', labelIds: labels[id] }; },
          async text() { return '{}'; } };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
  };
  const syncOnce = async (
    store: ReturnType<typeof makeStore>, fetcher: HttpFetcher, syncOpts?: ProviderSyncOptions,
    log?: (level: string, msg: string) => void,
  ): Promise<string[]> => {
    const events: ProviderSyncEvent[] = [];
    const provider = createGmailProvider({
      slug: 'work', config: () => mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined, ...(log ? { log } : {}),
    });
    await provider.connect();
    await provider.startSync(async (e) => { events.push(e); }, syncOpts);
    await provider.close();
    return events.map((e) => `${e.kind}:${e.source_id}`);
  };

  it('reads a message in Trash as deleted: a trash read back stays gone, one added in Trash is never held, a restore comes back', async () => {
    const store = seededStore('200');
    const fetcher = historyFetcher({
      history: [
        // A trash: TRASH added, INBOX removed, one record.
        { id: '201',
          labelsAdded: [{ message: { id: 'id-T', threadId: 't' }, labelIds: ['TRASH'] }],
          labelsRemoved: [{ message: { id: 'id-T', threadId: 't' }, labelIds: ['INBOX'] }] },
        // A message added already in Trash: sent and deleted, or deleted on arrival, before this read.
        { id: '202', messagesAdded: [{ message: { id: 'id-N', threadId: 't' } }] },
        // A restore: INBOX added, TRASH removed.
        { id: '203',
          labelsAdded: [{ message: { id: 'id-R', threadId: 't' }, labelIds: ['INBOX'] }],
          labelsRemoved: [{ message: { id: 'id-R', threadId: 't' }, labelIds: ['TRASH'] }] },
      ],
      historyId: '204',
    }, { 'id-T': ['UNREAD', 'TRASH'], 'id-N': ['TRASH'], 'id-R': ['INBOX', 'UNREAD'] });
    expect(await syncOnce(store, fetcher)).toEqual([
      'deleted:id-T', // TRASH added
      'deleted:id-T', // INBOX removed: read in Trash, so still deleted, not stored again
      'deleted:id-N', // added, but in Trash: never held
      'updated:id-R', 'updated:id-R', // out of Trash: read back, as a restore is (its facts return silently, D-315 §5)
    ]);
    expect(store.data.get('gmail.work.history_id')).toBe('204');
  });

  it('removes the copies an earlier read kept in Trash, once per mailbox, and reads the history as well', async () => {
    const store = seededStore('300');
    const fetcher = historyFetcher({
      history: [{ id: '301', messagesAdded: [{ message: { id: 'id-A', threadId: 't' } }] }], historyId: '302',
    }, { 'id-A': ['INBOX'] });
    const asked: string[] = [];
    const syncOpts: ProviderSyncOptions = { storedLabelled: async (label) => { asked.push(label); return ['id-K1', 'id-K2']; } };
    expect(await syncOnce(store, fetcher, syncOpts)).toEqual(['deleted:id-K1', 'deleted:id-K2', 'created:id-A']);
    expect(store.data.get('gmail.work.kept_trash_removed')).toBe('2');
    // Once: the next start asks nothing.
    store.data.set('gmail.work.history_id', '300');
    expect(await syncOnce(store, fetcher, syncOpts)).toEqual(['created:id-A']);
    expect(asked).toEqual(['TRASH']);
  });

  it('leaves the kept Trash for the next sync when the held copies cannot be listed, reading the history all the same', async () => {
    const store = seededStore('400');
    const fetcher = historyFetcher({
      history: [{ id: '401', messagesAdded: [{ message: { id: 'id-A', threadId: 't' } }] }], historyId: '402',
    }, { 'id-A': ['INBOX'] });
    const warned: string[] = [];
    let fail = true;
    const syncOpts: ProviderSyncOptions = {
      storedLabelled: async () => { if (fail) throw new Error('disk busy'); return ['id-K1']; },
    };
    expect(await syncOnce(store, fetcher, syncOpts, (level, msg) => { if (level === 'warn') warned.push(msg); })).toEqual(['created:id-A']);
    expect(store.data.get('gmail.work.kept_trash_removed')).toBeUndefined();
    expect(warned.some((m) => /kept in Trash/.test(m))).toBe(true);
    fail = false;
    expect(await syncOnce(store, fetcher, syncOpts)).toEqual(['deleted:id-K1', 'created:id-A']);
    expect(store.data.get('gmail.work.kept_trash_removed')).toBe('1');
  });

  it('reseeds watermark from profile when none stored', async () => {
    const store = makeStore({
      'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt',
    });
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/profile')) {
        return { status: 200, ok: true, async json() { return { historyId: '999' }; }, async text() { return '{}'; } };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await provider.connect();
    await provider.startSync(async () => undefined);
    expect(store.data.get('gmail.work.history_id')).toBe('999');
    await provider.close();
  });

  it('replays the current window before replacing an aged-out history watermark', async () => {
    const raw = makeRfc822Base64Url({ subject: 'recovered from full scan' });
    const store = makeStore({
      'gmail.work.access_token': 'at',
      'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt',
      'gmail.work.history_id': 'expired',
    });
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/history')) {
        return {
          status: 404,
          ok: false,
          async json() { return { error: 'historyId too old' }; },
          async text() { return 'historyId too old'; },
        };
      }
      if (url.includes('/profile')) {
        return {
          status: 200,
          ok: true,
          async json() { return { historyId: 'replacement' }; },
          async text() { return '{}'; },
        };
      }
      if (url.includes('/labels')) {
        return { status: 200, ok: true, async json() { return { labels: [] }; }, async text() { return '{}'; } };
      }
      if (url.includes('/messages?')) {
        return {
          status: 200,
          ok: true,
          async json() { return { messages: [{ id: 'recovered-id' }] }; },
          async text() { return '{}'; },
        };
      }
      if (url.includes('/messages/recovered-id')) {
        return {
          status: 200,
          ok: true,
          async json() {
            return { id: 'recovered-id', threadId: 't', raw, internalDate: '1' };
          },
          async text() { return '{}'; },
        };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    await provider.connect();
    const events: ProviderSyncEvent[] = [];

    const stop = await provider.startSync(async (event) => { events.push(event); });
    await stop();

    // D-318 step 6 — found by the recovery scan, not as it arrived.
    expect(events).toEqual([
      expect.objectContaining({ kind: 'updated', source_id: 'recovered-id', recovered: true }),
    ]);
    expect(store.data.get('gmail.work.history_id')).toBe('replacement');
    await provider.close();
  });

  it('holds and replays the history watermark after a collection callback rejects', async () => {
    const raw = makeRfc822Base64Url({ subject: 'must replay' });
    const store = makeStore({
      'gmail.work.access_token': 'at',
      'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt',
      'gmail.work.history_id': '100',
    });
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/history')) {
        return {
          status: 200,
          ok: true,
          async json() {
            return {
              history: [{ id: '101', messagesAdded: [{ message: { id: 'retry-id' } }] }],
              historyId: '101',
            };
          },
          async text() { return '{}'; },
        };
      }
      if (url.includes('/messages/retry-id')) {
        return {
          status: 200,
          ok: true,
          async json() {
            return { id: 'retry-id', threadId: 't', raw, internalDate: '1' };
          },
          async text() { return '{}'; },
        };
      }
      return { status: 404, ok: false, async json() { return {}; }, async text() { return 'nope'; } };
    };
    const provider = createGmailProvider({
      slug: 'work',
      config: () => mkConfig(),
      accountStore: store,
      providerConfig,
      fetcher,
      scheduler: () => () => undefined,
    });
    const outcomes: Array<{ ok: boolean }> = [];
    provider.onSyncOutcome?.((outcome) => { outcomes.push(outcome); });
    await provider.connect();

    let attempts = 0;
    const firstStop = await provider.startSync(async () => {
      attempts++;
      throw new Error('sqlite busy');
    });
    await firstStop();
    expect(store.data.get('gmail.work.history_id')).toBe('100');
    expect(outcomes.at(-1)).toMatchObject({ ok: false });

    const secondStop = await provider.startSync(async () => { attempts++; });
    await secondStop();
    expect(attempts).toBe(2);
    expect(store.data.get('gmail.work.history_id')).toBe('101');
    expect(outcomes.at(-1)).toMatchObject({ ok: true });
    await provider.close();
  });
});

// ────────────────────────────────────────────────────────────────
// canonicalizeGmail
// ────────────────────────────────────────────────────────────────

describe('canonicalizeGmail', () => {
  it('decodes base64url raw + populates labels / folder / read state', async () => {
    const raw = makeRfc822Base64Url({ subject: 'Q3' });
    const msg = await canonicalizeGmail({
      id: 'id-1',
      threadId: 't-1',
      labelIds: ['INBOX', 'IMPORTANT'],
      raw,
      internalDate: '1700000000000',
    });
    expect(msg.source_id).toBe('id-1');
    expect(msg.thread_id).toBe('t-1');
    expect(msg.folder_or_label).toBe('INBOX');
    expect(msg.direction).toBe('inbound');
    expect(msg.labels).toEqual(['INBOX', 'IMPORTANT']);
    expect(msg.is_read).toBe(true);  // no UNREAD in labels
  });

  it('uses stable system labels for direction and excludes sent drafts regardless of UI language', async () => {
    const raw = makeRfc822Base64Url({});
    const sent = await canonicalizeGmail({
      id: 'sent-1', threadId: 't', labelIds: ['SENT', 'INBOX'], raw, internalDate: '1',
    });
    const draft = await canonicalizeGmail({
      id: 'draft-1', threadId: 't', labelIds: ['DRAFT', 'INBOX'], raw, internalDate: '1',
    });

    expect(sent.direction).toBe('outbound');
    expect(draft.direction).toBe('draft');
  });

  it('marks as unread when UNREAD label present', async () => {
    const raw = makeRfc822Base64Url({});
    const msg = await canonicalizeGmail({
      id: 'id-1', threadId: 't', labelIds: ['INBOX', 'UNREAD'], raw, internalDate: '1',
    });
    expect(msg.is_read).toBe(false);
  });

  it('throws when raw is missing', async () => {
    await expect(canonicalizeGmail({ id: 'id-1', threadId: 't' } as any))
      .rejects.toThrow(/missing raw body/);
  });
});

// ────────────────────────────────────────────────────────────────
// 2026-11-28 — a recovery keeps new mail flowing (A); a scan fetches several messages at once (B)
// ────────────────────────────────────────────────────────────────

describe('GmailProvider — a recovery catches up on new mail between its pages', () => {
  const json = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
    async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });
  const message = (id: string) => json(200, { id, threadId: 't', labelIds: ['INBOX'],
    raw: makeRfc822Base64Url({ subject: id, messageId: `${id}@x` }), internalDate: '1' });
  /** An aged-out cursor; the recovery lists old-1 and old-2, then old-3; Gmail's history from the boundary ('100')
   *  holds new-1, which arrived during the recovery. */
  const recovering = (history: (from: string) => ReturnType<typeof json> | undefined) => {
    const calls: string[] = [];
    const fetcher: HttpFetcher = async (url) => {
      calls.push(url);
      if (url.includes('/history')) {
        const from = new URL(url).searchParams.get('startHistoryId')!;
        if (from === 'expired') return json(404, 'historyId too old');
        return history(from) ?? json(404, 'nope');
      }
      if (url.includes('/profile')) return json(200, { historyId: '100' });
      if (url.includes('/labels')) return json(200, { labels: [] });
      if (url.includes('/messages?')) {
        return new URL(url).searchParams.get('pageToken') === 'p2'
          ? json(200, { messages: [{ id: 'old-3' }] })
          : json(200, { messages: [{ id: 'old-1' }, { id: 'old-2' }], nextPageToken: 'p2' });
      }
      const id = /\/messages\/([^?/]+)/u.exec(url)?.[1];
      return id ? message(id) : json(404, 'nope');
    };
    const store = makeStore({
      'gmail.work.access_token': 'at',
      'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt',
      'gmail.work.history_id': 'expired',
    });
    const provider = createGmailProvider({ slug: 'work', config: () => mkConfig(), accountStore: store, providerConfig,
      fetcher, scheduler: () => () => undefined });
    const catchUps = () => calls.filter(u => u.includes('/history') && !u.includes('startHistoryId=expired'))
      .map(u => new URL(u).searchParams.get('startHistoryId'));
    return { provider, store, catchUps };
  };
  const newMail = (from: string) => from === '100'
    ? json(200, { history: [{ id: '101', messagesAdded: [{ message: { id: 'new-1', threadId: 't' } }] }], historyId: '101' })
    : from === '101' ? json(200, { history: [], historyId: '101' }) : undefined;
  const seen = (events: ProviderSyncEvent[]) => events.map(e => [e.kind, (e as { source_id: string }).source_id,
    (e as { recovered?: boolean }).recovered === true]);

  it('delivers mail that arrived during the recovery before it reads what it listed, and moves the cursor past it', async () => {
    const r = recovering(newMail);
    await r.provider.connect();
    const events: ProviderSyncEvent[] = [];
    const stop = await r.provider.startSync(async (event) => { events.push(event); });
    await stop();
    // D-413 slice 1 — the year is listed first (two pages), then caught up on, then read.
    expect(seen(events)).toEqual([
      ['created', 'new-1', false],
      ['updated', 'old-1', true], ['updated', 'old-2', true], ['updated', 'old-3', true],
    ]);
    // After the listing and after each page read: from the boundary, then from past what it delivered.
    expect(r.catchUps()).toEqual(['100', '101']);
    expect(r.store.data.get('gmail.work.history_id')).toBe('101');
    await r.provider.close();
  });

  it('keeps the catch-up where it was when a delivery fails, so the next poll replays it', async () => {
    const r = recovering(newMail);
    await r.provider.connect();
    const events: ProviderSyncEvent[] = [];
    const stop = await r.provider.startSync(async (event) => {
      if ((event as { source_id?: string }).source_id === 'new-1') throw new Error('collection refused');
      events.push(event);
    });
    await stop();
    expect(seen(events)).toEqual([['updated', 'old-1', true], ['updated', 'old-2', true], ['updated', 'old-3', true]]);
    expect(r.catchUps()).toEqual(['100', '100']);
    expect(r.store.data.get('gmail.work.history_id')).toBe('100');
    await r.provider.close();
  });

  it('stops catching up when Gmail refuses the boundary too, and still replaces the cursor once the re-read is done', async () => {
    const r = recovering(() => json(404, 'historyId too old'));
    await r.provider.connect();
    const events: ProviderSyncEvent[] = [];
    const stop = await r.provider.startSync(async (event) => { events.push(event); });
    await stop();
    expect(seen(events)).toEqual([['updated', 'old-1', true], ['updated', 'old-2', true], ['updated', 'old-3', true]]);
    expect(r.catchUps()).toEqual(['100']);
    expect(r.store.data.get('gmail.work.history_id')).toBe('100');
    await r.provider.close();
  });
});

// Fetching several at once was tried and taken out (2026-11-28): Recued's Google project caps each user's requests per
// minute, and four at once drew 736 quota refusals in 12 minutes, each failing the recovery so the next poll began it
// again. These pin what a scan keeps doing either way.
describe('GmailProvider — a scan hands messages on in list order, stops when declined, and counts a failed fetch', () => {
  const ids = Array.from({ length: 10 }, (_, i) => `m${String(i)}`);
  const scanning = (failing?: string) => {
    let inFlight = 0;
    let most = 0;
    const fetcher: HttpFetcher = async (url) => {
      const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
        async json() { return body; }, async text() { return JSON.stringify(body); } });
      if (url.includes('/profile')) return reply(200, { historyId: '1000' });
      if (url.includes('/messages?')) return reply(200, { messages: ids.map(id => ({ id })) });
      const id = /\/messages\/([^?/]+)/u.exec(url)?.[1];
      if (!id) return reply(404, 'nope');
      inFlight++; most = Math.max(most, inFlight);
      // Earlier messages answer later, so they finish out of order.
      await new Promise(done => setTimeout(done, 40 - ids.indexOf(id) * 3));
      inFlight--;
      if (id === failing) return reply(500, { error: 'backend error' });
      return reply(200, { id, threadId: 't', labelIds: ['INBOX'], raw: makeRfc822Base64Url({ subject: id, messageId: `${id}@x` }),
        internalDate: '1' });
    };
    const provider = createGmailProvider({ slug: 'work', config: () => mkConfig(), accountStore: makeStore({
      'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(Date.now() + 3600_000), 'gmail.work.refresh_token': 'rt',
    }), providerConfig, fetcher, scheduler: () => () => undefined });
    return { provider, most: () => most };
  };

  it('hands the messages on in list order', async () => {
    const s = scanning();
    await s.provider.connect();
    const got: string[] = [];
    await s.provider.initialScan({ backfill_days: 7, onMessage: async (m) => { got.push(m.subject); return true; } });
    expect(got).toEqual(ids);
    expect(s.most()).toBe(1);
    await s.provider.close();
  });

  it('stops at the message the collection declines, and still reports a failed fetch as an incomplete scan', async () => {
    const declined = scanning();
    await declined.provider.connect();
    const got: string[] = [];
    await declined.provider.initialScan({ backfill_days: 7, onMessage: async (m) => { got.push(m.subject); return got.length < 3; } });
    expect(got).toEqual(ids.slice(0, 3));
    await declined.provider.close();

    const failed = scanning('m4');
    await failed.provider.connect();
    const delivered: string[] = [];
    await expect(failed.provider.initialScan({ backfill_days: 7,
      onMessage: async (m) => { delivered.push(m.subject); return true; } })).rejects.toThrow('gmail initial scan was incomplete');
    expect(delivered).toEqual(ids.filter(id => id !== 'm4'));
    await failed.provider.close();
  });
});

// ────────────────────────────────────────────────────────────────
// 2026-11-28 — a sync read waits out a quota refusal and tries again
// ────────────────────────────────────────────────────────────────

/** The refusal Gmail sent the test realm when four fetches ran at once (its message, as logged). */
const QUOTA_BODY = JSON.stringify({ error: { code: 403,
  message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' for consumer 'project_number:205914681522'.",
  status: 'PERMISSION_DENIED' } });

describe('Gmail quota refusals', () => {
  it('knows a quota refusal by its status or its reason, and nothing else', () => {
    expect(isGmailQuotaRefusal(403, QUOTA_BODY)).toBe(true);
    expect(isGmailQuotaRefusal(429, '')).toBe(true);
    for (const reason of ['rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED', 'quotaExceeded']) {
      expect(isGmailQuotaRefusal(403, JSON.stringify({ error: { errors: [{ reason }] } }))).toBe(true);
    }
    expect(isGmailQuotaRefusal(403, JSON.stringify({ error: { errors: [{ reason: 'insufficientPermissions' }] } }))).toBe(false);
    expect(isGmailQuotaRefusal(500, QUOTA_BODY)).toBe(false);
    expect(isGmailQuotaRefusal(404, '')).toBe(false);
  });

  it('waits twice as long after each refusal, up to a minute, with under a second of jitter', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(n => gmailQuotaWaitMs(n, 0))).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    expect(gmailQuotaWaitMs(0, 0.999)).toBe(2_999);
  });

  it('ends a wait at once when the collection stops', async () => {
    await expect(waitUnlessStopped(1)).resolves.toBeUndefined();
    const stopping = new AbortController();
    const started = Date.now();
    const wait = waitUnlessStopped(60_000, stopping.signal);
    stopping.abort();
    await expect(wait).rejects.toBeInstanceOf(CollectionStoppedError);
    expect(Date.now() - started).toBeLessThan(1_000);
    await expect(waitUnlessStopped(10, stopping.signal)).rejects.toBeInstanceOf(CollectionStoppedError);
  });
});

describe('GmailProvider — a sync read waits out a quota refusal and tries again', () => {
  const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
    async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });
  const message = (id: string) => reply(200, { id, threadId: 't', labelIds: ['INBOX'],
    raw: makeRfc822Base64Url({ subject: id, messageId: `${id}@x` }), internalDate: '1' });
  const withRefusals = (refuse: (url: string) => ReturnType<typeof reply> | undefined, seed: Record<string, string> = {}) => {
    const waits: number[] = [];
    const store = makeStore({ 'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt', ...seed });
    const fetcher: HttpFetcher = async (url) => {
      const refused = refuse(url);
      if (refused) return refused;
      if (url.includes('/profile')) return reply(200, { historyId: '1000' });
      if (url.includes('/labels')) return reply(200, { labels: [] });
      if (url.includes('/messages?')) {
        return new URL(url).searchParams.get('pageToken') === 'p2'
          ? reply(200, { messages: [{ id: 'm3' }] })
          : reply(200, { messages: [{ id: 'm1' }, { id: 'm2' }], nextPageToken: 'p2' });
      }
      if (url.includes('/history')) {
        return new URL(url).searchParams.get('startHistoryId') === 'expired'
          ? reply(404, 'historyId too old') : reply(200, { history: [], historyId: '1000' });
      }
      const id = /\/messages\/([^?/]+)/u.exec(url)?.[1];
      return id ? message(id) : reply(404, 'nope');
    };
    const provider = createGmailProvider({ slug: 'work', config: () => mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined, sleep: async (ms) => { waits.push(ms); } });
    return { provider, store, waits };
  };
  /** Refuses `match`ing reads `times` times, then lets them through. */
  const refusing = (match: (url: string) => boolean, times: number, status = 403, body: unknown = QUOTA_BODY) => {
    let left = times;
    return (url: string) => (match(url) && left-- > 0 ? reply(status, body) : undefined);
  };

  it('fetches a refused message again after waiting, and counts no failure', async () => {
    const r = withRefusals(refusing(u => u.includes('/messages/m2'), 2));
    await r.provider.connect();
    const got: string[] = [];
    await r.provider.initialScan({ backfill_days: 7, onMessage: async (m) => { got.push(m.subject); return true; } });
    expect(got).toEqual(['m1', 'm2', 'm3']);
    expect(r.waits).toHaveLength(2);
    expect(r.waits[0]).toBeGreaterThanOrEqual(2_000);
    expect(r.waits[0]).toBeLessThan(3_000);
    expect(r.waits[1]).toBeGreaterThanOrEqual(4_000);
    expect(r.waits[1]).toBeLessThan(5_000);
    expect(r.provider.health().error_count_24h).toBe(0);
    await r.provider.close();
  });

  it('waits out a 429 on a list page too', async () => {
    const r = withRefusals(refusing(u => u.includes('pageToken=p2'), 1, 429, 'Too many requests'));
    await r.provider.connect();
    const got: string[] = [];
    await r.provider.initialScan({ backfill_days: 7, onMessage: async (m) => { got.push(m.subject); return true; } });
    expect(got).toEqual(['m1', 'm2', 'm3']);
    expect(r.waits).toHaveLength(1);
    await r.provider.close();
  });

  it('fails a 403 that is not a quota refusal at once, as before', async () => {
    const r = withRefusals(refusing(u => u.includes('/messages/m2'), 99, 403, { error: { errors: [{ reason: 'insufficientPermissions' }] } }));
    await r.provider.connect();
    await expect(r.provider.initialScan({ backfill_days: 7, onMessage: async () => true }))
      .rejects.toThrow('gmail initial scan was incomplete');
    expect(r.waits).toEqual([]);
    await r.provider.close();
  });

  it('stops waiting at its budget and fails as before', async () => {
    const r = withRefusals(refusing(u => u.includes('pageToken=p2'), 999));
    await r.provider.connect();
    await expect(r.provider.initialScan({ backfill_days: 7, onMessage: async () => true }))
      .rejects.toThrow('could not fetch a complete message page');
    // 2 + 4 + 8 + 16 + 32 + 60 + 60 + 60 s (with jitter) fit within five minutes; one more minute would not.
    expect(r.waits).toHaveLength(8);
    expect(r.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(GMAIL_QUOTA_WAIT_BUDGET_MS);
    expect(r.provider.health().error_count_24h).toBe(1);
    await r.provider.close();
  });

  it('lets a recovery that meets the quota finish, instead of starting it again', async () => {
    const r = withRefusals(refusing(u => u.includes('pageToken=p2'), 1), { 'gmail.work.history_id': 'expired' });
    await r.provider.connect();
    const events: ProviderSyncEvent[] = [];
    const stop = await r.provider.startSync(async (event) => { events.push(event); });
    await stop();
    expect(events.map(e => (e as { source_id: string }).source_id)).toEqual(['m1', 'm2', 'm3']);
    expect(r.store.data.get('gmail.work.history_id')).toBe('1000');
    expect(r.waits).toHaveLength(1);
    await r.provider.close();
  });

  it('reports a refusal it gave up on as transient, even when its body carries a credential reason\'s word', async () => {
    const body = JSON.stringify({ error: { code: 403, message: 'Quota exceeded: forbidden for now', errors: [{ reason: 'rateLimitExceeded' }] } });
    const r = withRefusals(u => (u.includes('/history') ? reply(403, body) : undefined), { 'gmail.work.history_id': '900' });
    await r.provider.connect();
    const outcomes: MailSyncOutcome[] = [];
    r.provider.onSyncOutcome?.((outcome) => { outcomes.push(outcome); });
    const stop = await r.provider.startSync(async () => {});
    await stop();
    expect(outcomes.at(-1)).toMatchObject({ ok: false, failure: 'transient' });
    expect(r.waits).toHaveLength(8);
    await r.provider.close();
  });

  it('ends a read waiting out a refusal at once when the collection stops', async () => {
    const store = makeStore({ 'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt' });
    const fetcher: HttpFetcher = async (url) => (url.includes('/profile') ? reply(200, { historyId: '1000' }) : reply(403, QUOTA_BODY));
    const provider = createGmailProvider({ slug: 'work', config: () => mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined });
    await provider.connect();
    const started = Date.now();
    const scan = provider.initialScan({ backfill_days: 7, onMessage: async () => true });
    await new Promise(done => setTimeout(done, 50));
    await provider.close();
    await expect(scan).rejects.toBeInstanceOf(CollectionStoppedError);
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});

// ────────────────────────────────────────────────────────────────
// 2026-11-28 — a sent-mail lookup waits out a quota refusal too, within its own short budget
// ────────────────────────────────────────────────────────────────

describe('GmailProvider — a sent-mail lookup waits out a quota refusal, briefly', () => {
  const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
    async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });
  const REQUEST = 'req-1@mail.example.test';
  const SENT_AT = Date.UTC(2026, 10, 20, 9, 0, 0);
  /** A message in the mailbox's Sent folder, as a metadata read returns it. */
  const sent = (id: string, headers: Record<string, string>) => ({ id, threadId: 't1', labelIds: ['SENT'],
    internalDate: String(SENT_AT), payload: { headers: Object.entries(headers).map(([name, value]) => ({ name, value })) } });
  const QUERY: MailSentReconciliationQuery = { proof_kind: 'envelope', reconciliation_id: `quota-${'a'.repeat(64)}`,
    recipient: 'ann@example.test', subject: 'Your booking', sent_after: SENT_AT - 1_000, sent_before: SENT_AT + 60_000 };
  /** `refuse` answers the reads it refuses. Every other read finds the request's Sent copy and one reply to it, and
   *  the reconciliation scan finds an empty Sent window. `sleep: false` waits on real timers. */
  const lookups = (refuse: (url: string) => ReturnType<typeof reply> | undefined, sleep = true) => {
    const waits: number[] = [];
    const logged: string[] = [];
    const store = makeStore({ 'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt' });
    const fetcher: HttpFetcher = async (url) => {
      const refused = refuse(url);
      if (refused) return refused;
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('/messages')) {
        return (searchParams.get('q') ?? '').startsWith('rfc822msgid:')
          ? reply(200, { messages: [{ id: 's1', threadId: 't1' }] })
          : reply(200, { messages: [] });
      }
      if (pathname.endsWith('/messages/s1')) {
        return reply(200, sent('s1', { 'Message-ID': `<${REQUEST}>`, To: 'chat@example.test', Subject: 'Can you book it?' }));
      }
      if (pathname.endsWith('/threads/t1')) return reply(200, { id: 't1', messages: [sent('a1', { 'In-Reply-To': `<${REQUEST}>` })] });
      return reply(404, 'nope');
    };
    const provider = createGmailProvider({ slug: 'work', config: () => mkConfig(), accountStore: store, providerConfig, fetcher,
      scheduler: () => () => undefined, log: (_level, msg) => { logged.push(msg); },
      ...(sleep ? { sleep: async (ms: number) => { waits.push(ms); } } : {}) });
    return { provider, waits, logged };
  };
  /** Refuses `match`ing reads `times` times, then lets them through. */
  const refusing = (match: (url: string) => boolean, times: number, status = 403, body: unknown = QUOTA_BODY) => {
    let left = times;
    return (url: string) => (match(url) && left-- > 0 ? reply(status, body) : undefined);
  };
  const isSearch = (url: string): boolean => new URL(url).pathname.endsWith('/messages');

  it('reads a refused search again after a wait, and answers as if it had not been refused', async () => {
    const r = lookups(refusing(isSearch, 1));
    await expect(r.provider.lookupSentByMessageId!({ rfc_message_id: REQUEST })).resolves.toEqual({
      status: 'found', matches: [{ to: ['chat@example.test'], subject: 'Can you book it?', sent_at: SENT_AT }] });
    expect(r.waits).toHaveLength(1);
    expect(r.waits[0]).toBeGreaterThanOrEqual(2_000);
    expect(r.waits[0]).toBeLessThan(3_000);
    expect(r.logged).toContain('gmail quota refused a sent-mail lookup; waiting before trying it again');
    expect(r.provider.health().error_count_24h).toBe(0);
  });

  it('waits out a 429 on a reply thread, and a refusal on the reconciliation scan', async () => {
    const replies = lookups(refusing(u => u.includes('/threads/t1'), 1, 429, 'Too many requests'));
    await expect(replies.provider.lookupSentReplies!({ rfc_message_id: REQUEST })).resolves.toEqual({
      status: 'found', matches: [{ reconciliation_id: null, sent_at: SENT_AT }] });
    expect(replies.waits).toHaveLength(1);

    const scan = lookups(refusing(isSearch, 2));
    await expect(scan.provider.lookupSentByReconciliationId!(QUERY)).resolves.toMatchObject({ status: 'not_found' });
    expect(scan.waits).toHaveLength(2);
  });

  it('shares one short budget across the lookup\'s reads, then answers unavailable as before', async () => {
    // The search is refused once (about 2 s), then the Sent copy's read every time: its first wait is the lookup's
    // second (about 4 s, not 2 s), and a third (8 s) would take the lookup past ten seconds of waiting.
    const searchOnce = refusing(isSearch, 1);
    const r = lookups(url => (url.includes('/messages/s1') ? reply(403, QUOTA_BODY) : searchOnce(url)));
    await expect(r.provider.lookupSentByMessageId!({ rfc_message_id: REQUEST }))
      .resolves.toEqual({ status: 'unavailable', reason: 'provider_error' });
    expect(r.waits).toHaveLength(2);
    expect(r.waits[1]).toBeGreaterThanOrEqual(4_000);
    expect(r.waits[1]).toBeLessThan(5_000);
    expect(r.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(GMAIL_LOOKUP_QUOTA_WAIT_BUDGET_MS);
    expect(r.provider.health().error_count_24h).toBe(1);
  });

  it('fails a 403 that is not a quota refusal at once, as before', async () => {
    const r = lookups(refusing(isSearch, 99, 403, { error: { errors: [{ reason: 'insufficientPermissions' }] } }));
    await expect(r.provider.lookupSentByMessageId!({ rfc_message_id: REQUEST }))
      .resolves.toEqual({ status: 'unavailable', reason: 'provider_error' });
    expect(r.waits).toEqual([]);
  });

  it('ends a lookup waiting out a refusal at once when the provider closes', async () => {
    const r = lookups(() => reply(403, QUOTA_BODY), false);
    const started = Date.now();
    const lookup = r.provider.lookupSentByMessageId!({ rfc_message_id: REQUEST });
    await new Promise(done => setTimeout(done, 50));
    await r.provider.close();
    await expect(lookup).resolves.toEqual({ status: 'unavailable', reason: 'provider_error' });
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});

// ────────────────────────────────────────────────────────────────
// 2026-12-01 — a re-scan reads a message the mailbox holds for its labels only
// ────────────────────────────────────────────────────────────────

describe('GmailProvider — a re-scan reads what the mailbox holds for its labels only', () => {
  const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300,
    async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } });
  /** Gmail holding these messages with these labels now; a `gone` one answers 404. */
  const mailbox = (labels: Record<string, string[]>, options: { gone?: string[]; cursor?: string; cfg?: Partial<GmailProviderConfig> } = {}) => {
    const calls: string[] = [];
    const fetcher: HttpFetcher = async (url) => {
      calls.push(url);
      if (url.includes('/profile')) return reply(200, { historyId: '100' });
      if (url.includes('/history')) {
        return new URL(url).searchParams.get('startHistoryId') === 'expired'
          ? reply(404, 'historyId too old') : reply(200, { history: [], historyId: '100' });
      }
      // The mailbox's labels, Trash and Spam among them; a listing names what carries the label it asks for.
      if (url.includes('/labels')) {
        const all = new Set(['TRASH', 'SPAM', ...Object.values(labels).flat()]);
        return reply(200, { labels: [...all].map((id) => ({ id, name: id })) });
      }
      if (url.includes('/messages?')) {
        const label = new URL(url).searchParams.get('labelIds');
        return reply(200, { messages: Object.entries(labels)
          .filter(([, carried]) => label === null || carried.includes(label))
          .map(([id]) => ({ id, threadId: 't' })) });
      }
      const read = /\/messages\/([^?/]+)\?format=(\w+)/u.exec(url);
      if (!read) return reply(404, 'nope');
      const [, id, format] = read as unknown as [string, string, string];
      if (options.gone?.includes(id)) return reply(404, 'Requested entity was not found.');
      if (format === 'minimal') return reply(200, { id, threadId: 't', labelIds: labels[id] });
      if (format === 'raw') {
        return reply(200, { id, threadId: 't', labelIds: labels[id], raw: makeRfc822Base64Url({ subject: id, messageId: `${id}@x` }), internalDate: '1' });
      }
      return reply(404, 'nope');
    };
    const logs: Array<{ msg: string; data: unknown }> = [];
    const store = makeStore({ 'gmail.work.access_token': 'at', 'gmail.work.expires_at': String(Date.now() + 3600_000),
      'gmail.work.refresh_token': 'rt', ...(options.cursor ? { 'gmail.work.history_id': options.cursor } : {}) });
    const provider = createGmailProvider({ slug: 'work', config: () => mkConfig(options.cfg), accountStore: store, providerConfig,
      fetcher, scheduler: () => () => undefined, log: (_level, msg, data) => { logs.push({ msg, data }); } });
    /** The messages read in `format`, in order. */
    const reads = (format: string) => calls.filter((u) => u.includes(`format=${format}`)).map((u) => /\/messages\/([^?/]+)/u.exec(u)![1]);
    return { provider, reads, logs, store };
  };
  const holding = (held: Record<string, { labels: string[]; complete?: boolean }>): MailStoredMessages => async (ids) =>
    new Map(ids.filter((id) => id in held).map((id) => [id, { labels: held[id]!.labels, complete: held[id]!.complete ?? true }]));
  const scan = async (g: ReturnType<typeof mailbox>, storedMessages?: MailStoredMessages) => {
    await g.provider.connect();
    const got: Array<{ id: string; is_read: boolean; labels?: string[] }> = [];
    await g.provider.initialScan({
      backfill_days: 7,
      ...(storedMessages ? { storedMessages } : {}),
      onMessage: async (m) => { got.push({ id: m.subject, is_read: m.is_read, labels: m.labels }); return true; },
    });
    return got;
  };

  it('reads nothing of a message the mailbox holds whole, and in full only what it does not hold', async () => {
    // D-413 slice 2 — a held copy is no longer read even for its labels: its later changes come through the history,
    // whose position the read took before it listed.
    const g = mailbox({ m1: ['INBOX'], m2: ['INBOX', 'UNREAD'], m3: ['SENT'] });
    const got = await scan(g, holding({ m1: { labels: ['INBOX'] }, m3: { labels: ['SENT'] } }));
    expect(got.map((m) => m.id)).toEqual(['m2']);
    expect(g.reads('minimal')).toEqual([]);
    expect(g.reads('raw')).toEqual(['m2']);
    await g.provider.close();
  });

  it('leaves a held message whose labels changed to the history, which hands the change on', async () => {
    // Read on the phone since: UNREAD went. The scan does not read it; the poll's history does.
    const g = mailbox({ m1: ['INBOX'] });
    expect(await scan(g, holding({ m1: { labels: ['INBOX', 'UNREAD'] } }))).toEqual([]);
    expect(g.reads('minimal')).toEqual([]);
    expect(g.reads('raw')).toEqual([]);
    await g.provider.close();
  });

  it('takes the same labels in another order as unchanged', async () => {
    expect(sameGmailLabels(['INBOX', 'UNREAD'], ['UNREAD', 'INBOX'])).toBe(true);
    expect(sameGmailLabels(['INBOX'], ['INBOX', 'UNREAD'])).toBe(false);
    expect(sameGmailLabels(['INBOX', 'UNREAD'], ['INBOX', 'STARRED'])).toBe(false);
    const g = mailbox({ m1: ['INBOX', 'CATEGORY_UPDATES', 'UNREAD'] });
    expect(await scan(g, holding({ m1: { labels: ['UNREAD', 'INBOX', 'CATEGORY_UPDATES'] } }))).toEqual([]);
    expect(g.reads('raw')).toEqual([]);
    await g.provider.close();
  });

  it('reads in full a held message that is not whole, which is the retry for its attachments', async () => {
    const g = mailbox({ m1: ['INBOX'] });
    expect((await scan(g, holding({ m1: { labels: ['INBOX'], complete: false } }))).map((m) => m.id)).toEqual(['m1']);
    expect(g.reads('minimal')).toEqual([]);
    expect(g.reads('raw')).toEqual(['m1']);
    await g.provider.close();
  });

  it('lists only the label filter\'s labels, so it reads nothing outside the filter', async () => {
    // D-413 slice 2 — m2 is not held but carries no filtered label: it is never listed, so never read.
    const g = mailbox({ m1: ['CATEGORY_PROMOTIONS'], m2: ['CATEGORY_SOCIAL'], m3: ['INBOX'] }, { cfg: { label_filter: ['INBOX'] } });
    expect((await scan(g, holding({ m1: { labels: ['INBOX'] } }))).map((m) => m.id)).toEqual(['m3']);
    expect(g.reads('minimal')).toEqual([]);
    expect(g.reads('raw')).toEqual(['m3']);
    await g.provider.close();
  });

  it('skips a held message Gmail no longer has, and counts no failure', async () => {
    const g = mailbox({ m1: ['INBOX'], m2: ['INBOX'] }, { gone: ['m1'] });
    expect((await scan(g, holding({ m1: { labels: ['INBOX'] } }))).map((m) => m.id)).toEqual(['m2']);
    expect(g.reads('raw')).toEqual(['m2']);
    expect(g.provider.health().error_count_24h).toBe(0);
    await g.provider.close();
  });

  it('reads everything in full when the mailbox cannot say what it holds, or is not asked', async () => {
    const failing = mailbox({ m1: ['INBOX'], m2: ['INBOX'] });
    expect((await scan(failing, async () => { throw new Error('database is locked'); })).map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(failing.reads('minimal')).toEqual([]);
    expect(failing.reads('raw')).toEqual(['m1', 'm2']);
    expect(failing.logs.some((l) => l.msg.includes('could not tell which messages the mailbox holds'))).toBe(true);
    await failing.provider.close();
    const unasked = mailbox({ m1: ['INBOX'] });
    expect((await scan(unasked)).map((m) => m.id)).toEqual(['m1']);
    expect(unasked.reads('minimal')).toEqual([]);
    await unasked.provider.close();
  });

  it('a recovery reads none of what the mailbox holds unchanged, deletes nothing on absence alone, and says what it did', async () => {
    // D-413 slice 1 — m1 is held with the labels Gmail lists, so nothing of it is read; m2 is not held and is read in
    // full. The collection also holds m9, which Gmail no longer lists; without the stored copies' dates (`storedIds`)
    // nothing is checked, and absence from a listing proves nothing, so nothing is deleted.
    const g = mailbox({ m1: ['INBOX'], m2: ['INBOX'] }, { cursor: 'expired' });
    await g.provider.connect();
    const asked: string[][] = [];
    const lookup = holding({ m1: { labels: ['INBOX'] }, m9: { labels: ['INBOX'] } });
    const events: ProviderSyncEvent[] = [];
    const stop = await g.provider.startSync(async (event) => { events.push(event); },
      { storedMessages: async (ids) => { asked.push([...ids]); return lookup(ids); } });
    await stop();
    expect(events.map((e) => [e.kind, e.source_id, e.recovered === true])).toEqual([['updated', 'm2', true]]);
    expect(asked).toEqual([['m1', 'm2']]);
    expect(g.reads('minimal')).toEqual([]);
    expect(g.reads('raw')).toEqual(['m2']);
    expect(g.logs.find((l) => l.msg === 'gmail history recovery done')?.data).toMatchObject({
      listed: 2, unchanged: 1, relabelled: 0, read: 1, checked: 0, deleted: 0,
    });
    expect(g.store.data.get('gmail.work.history_id')).toBe('100');
    await g.provider.close();
  });
});
