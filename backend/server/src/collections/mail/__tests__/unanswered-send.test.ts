/** 2026-12-25 — an email through Gmail or Outlook whose request got no answer, over the real fetch: the connection never came
 *  about (nothing left), or it broke after the email was handed over (nobody can say). */
import { createServer, type Server } from 'node:net';
import { describe, expect, it } from 'vitest';
import { IngredientError } from '@recued/ingredients';
import { makeBoundedOriginHttpFetcher } from '../../../bounded-origin-http-fetcher.js';
import { createGmailProvider, GMAIL_SEND_SCOPE } from '../gmail-provider.js';
import { createGraphProvider, GRAPH_MODIFY_SCOPE, GRAPH_SEND_SCOPE } from '../graph-provider.js';
import { OAuthError, type HttpFetcher, type OAuthAccountStore } from '../oauth.js';
import type { OutgoingMessage } from '../provider.js';
import { beforeTheSend, provedNotSent, unansweredSend } from '../unanswered-send.js';

const listen = (server: Server) => new Promise<number>(done =>
  server.listen(0, '127.0.0.1', () => done((server.address() as { port: number }).port)));
const close = (server: Server) => new Promise<void>(done => server.close(() => done()));
/** A port that was just free: a connection to it is refused, as with the internet down. */
const refusedPort = async () => { const server = createServer(); const port = await listen(server); await close(server); return port; };

const store = (kind: 'gmail' | 'graph', seed: Record<string, string> = {}): OAuthAccountStore => {
  const data = new Map(Object.entries({ [`${kind}.work.access_token`]: 'at', [`${kind}.work.refresh_token`]: 'rt',
    [`${kind}.work.expires_at`]: String(Date.now() + 3_600_000), ...seed }));
  return { async get(key) { return data.get(key) ?? null; }, async set(key, value) { data.set(key, value); }, async delete(key) { data.delete(key); } };
};
const message: OutgoingMessage = { to: ['ella@parker.example'], subject: 'The hall', body_text: 'Yours from two.' };

/** The account, with the request that sends the email going to `port` and everything before it answered as the vendor does. */
const account = (kind: 'gmail' | 'graph', port: number, accountStore = store(kind), token = 200) => {
  const real = makeBoundedOriginHttpFetcher({ fetchImpl: ((_url: unknown, init?: RequestInit) => fetch(`http://127.0.0.1:${port}/`, init)) as typeof fetch });
  const answer = (status: number, body: unknown) => ({ status, ok: status < 300, async json() { return body; }, async text() { return JSON.stringify(body); } });
  const fetcher: HttpFetcher = async (url, init) => {
    if (url.endsWith('/token')) return answer(token, token === 200 ? { access_token: 'fresh', expires_in: 3600 } : { error: 'invalid_grant' });
    if (url.endsWith('/send')) return real(url, init);
    return answer(201, { id: 'draft-1', internetMessageId: '<i@example.com>' });
  };
  const common = { slug: 'work', accountStore, fetcher, scheduler: () => () => undefined };
  return kind === 'gmail'
    ? createGmailProvider({ ...common, config: () => ({ account_slug: 'work', backfill_days: 7, poll_seconds: 30, granted_scopes: [GMAIL_SEND_SCOPE] }),
      providerConfig: { tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'c', clientSecret: 's' } })
    : createGraphProvider({ ...common, config: () => ({ account_slug: 'work', backfill_days: 7, poll_seconds: 30, granted_scopes: [GRAPH_SEND_SCOPE, GRAPH_MODIFY_SCOPE] }),
      providerConfig: { tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', clientId: 'c' } });
};
const failureOf = (sending: Promise<unknown>) => sending.then(() => { throw new Error('it was sent'); }, (error: unknown) => error);

describe.each([['gmail', 'Gmail'], ['graph', 'Outlook']] as const)('an email through %s that got no answer', (kind, name) => {
  it('never left when the connection did not come about, and says so', async () => {
    const error = await failureOf(account(kind, await refusedPort()).send!(message));
    expect(error).toBeInstanceOf(IngredientError);
    expect(error).toMatchObject({ code: 'MAIL_SEND_NETWORK_FAILED', message: `${name} could not be reached, so this email was not sent.`,
      details: { kind, slug: 'work', not_sent: true } });
    expect(provedNotSent(error)).toBe(true);
  });

  it('⛔ may be out when the line broke after it was handed over: a failure of the send, never one to simply try again', async () => {
    let taken = '';
    const dropping = createServer((socket) => { socket.on('error', () => {}); socket.once('data', (data) => { taken = String(data); socket.destroy(); }); });
    const port = await listen(dropping);
    try {
      const error = await failureOf(account(kind, port).send!(message));
      expect(taken).toMatch(/^POST /u);
      expect(error).toBeInstanceOf(IngredientError);
      expect(error).toMatchObject({ code: 'MAIL_SEND_NETWORK_FAILED', message: `The connection to ${name} broke before it said whether this email went out.` });
      expect(provedNotSent(error)).toBe(false);
    } finally { await close(dropping); }
  });
});

it('a Gmail account whose sign-in has ended sends nothing, and still says which it is', async () => {
  const expired = store('gmail', { 'gmail.work.expires_at': '0' });
  const error = await failureOf(account('gmail', await refusedPort(), expired, 400).send!(message));
  expect(error).toBeInstanceOf(OAuthError);
  expect(error).toMatchObject({ code: 'token_refresh_failed', oauth_error: 'invalid_grant' });
  expect(provedNotSent(error)).toBe(true);
});

it('a run stopped before the request, and what is not an error at all, stay as they are', () => {
  const stopped = new IngredientError('run_killed', 'Stopped before dispatch.', { not_sent: true });
  expect(unansweredSend(stopped, { kind: 'gmail', slug: 'work' })).toBe(stopped);
  const kept = Object.assign(new Error('oauth_app_not_configured'), { details: { app: 'mine' } });
  expect(beforeTheSend(kept)).toBe(kept);
  expect(kept.details).toEqual({ app: 'mine', not_sent: true });
  for (const nothing of [undefined, null, 'refused', { details: null }, { details: { not_sent: 'yes' } }]) expect(provedNotSent(nothing)).toBe(false);
});
