/** 2026-12-24 — an email can carry a private link (a reminder about missing documents, `document-reminders.ts`). Whoever has
 *  it can open its page, and a mail provider that refuses a message can quote it: into the server's log, the audit trail and
 *  the run. Each kind of mailbox, with the provider's words at its real edge. */
import { EventEmitter } from 'node:events';

import { describe, expect, it } from 'vitest';

import { createGmailProvider, GMAIL_SEND_SCOPE } from '../gmail-provider.js';
import { createGraphProvider, GRAPH_MODIFY_SCOPE, GRAPH_SEND_SCOPE } from '../graph-provider.js';
import { createImapProvider, type ImapClient } from '../imap-provider.js';
import type { HttpFetcher, OAuthAccountStore } from '../oauth.js';
import type { MailDispatchBoundary, MailProvider } from '../provider.js';
import { createSmtpProvider } from '../smtp-provider.js';
import { withoutWithheld } from '../withheld-text.js';

const SECRET = 'q7Rk-_3fZbVn0sYtLxWm2EoHcJuA8dPgTi5vKz1BqNe';
const LINK = `https://home.example/reception/drop/rcp_drop_1/checklist?t=${SECRET}&for=abc`;
const NOT_KEPT = 'The mail provider’s words are not kept here, because they repeat the private link in the email.';

describe('what is kept of a mail provider\'s words about a message with a private link', () => {
  const source = `To: ana@client.example\r\n\r\nPlease send them here: ${LINK}\r\n`;
  const [front, back] = [SECRET.slice(0, 20), SECRET.slice(20)];

  it.each([
    ['quoted as it is', `550 blocked: ${LINK} is on a list`],
    ['folded in the email\'s source', `Refused near ?t=3D${front}=\r\n${back}&for`],
    ['folded, in a JSON answer', JSON.stringify({ error: { message: `near ?t=3D${front}=\r\n${back}` } })],
    ['wrapped by the provider', `Refused: ...?t=${front}\n   ${back}`],
    ['the message as it was given, in base64', JSON.stringify({ error: { message: `Invalid value at 'raw': ${Buffer.from(source).toString('base64url')}` } })],
    ['a part of that base64, cut anywhere', `Invalid value: ${Buffer.from(source).toString('base64').slice(38)}`],
  ])('⛔ nothing of them, when the link stands in them: %s', (_how, words) => {
    expect(withoutWithheld(words, SECRET)).toBe(NOT_KEPT);
  });

  it('all of them otherwise, and always for a message that carries no such link', () => {
    const words = '{"error":{"code":400,"message":"Invalid To header","docs":"https://developers.example/mail/api/guides/handle-errors"}}';
    expect(withoutWithheld(words, SECRET)).toBe(words);
    expect(withoutWithheld(`550 blocked: ${LINK}`, undefined)).toContain(LINK);
  });
});

describe('a mailbox whose provider quotes the link', () => {
  const message = { to: ['ana@client.example'], subject: 'Still needed: 1 document', body_text: `Please send it here: ${LINK}` };
  const boundary: MailDispatchBoundary = { assertActive: () => undefined, withhold: SECRET };
  const quoted = (status: number) => ({ error: { code: status, message: `This message was refused because of ${LINK}` } });
  const later = String(Date.now() + 3_600_000);
  const accounts = (kind: 'gmail' | 'graph'): OAuthAccountStore => {
    const kept = new Map([[`${kind}.work.access_token`, 'token'], [`${kind}.work.refresh_token`, 'token'], [`${kind}.work.expires_at`, later]]);
    return { get: async key => kept.get(key) ?? null, set: async (key, value) => { kept.set(key, value); }, delete: async key => { kept.delete(key); } };
  };
  const answers = (answer: (url: string, method: string) => { status: number; body?: unknown }): HttpFetcher => async (url, init) => {
    const { status, body = '' } = answer(url, init?.method ?? 'GET');
    return { status, ok: status >= 200 && status < 300, json: async () => body, text: async () => typeof body === 'string' ? body : JSON.stringify(body) };
  };
  const provider = { tokenUrl: 'https://token.example/', clientId: 'cid', clientSecret: 'secret' };
  const account = { account_slug: 'work', backfill_days: 7, poll_seconds: 30 };
  const shared = { slug: 'work', providerConfig: provider, scheduler: () => () => undefined };

  type Log = (level: 'info' | 'warn' | 'error', message: string, data?: unknown) => void;
  /** Everything one send left behind: what it answered or threw, and what the server's log was told. */
  const leftBy = async (make: (log: Log) => MailProvider, given = boundary, ready?: (mailbox: MailProvider) => Promise<unknown>) => {
    const told: unknown[] = [];
    const mailbox = make((...line) => { told.push(line); });
    await ready?.(mailbox);
    let end: unknown;
    try { end = await mailbox.send!(message, given); }
    catch (error) { end = error instanceof Error ? { ...error, message: error.message } : error; }
    return JSON.stringify([end, told]);
  };
  const gmail = (status: number) => (log: Log) => createGmailProvider({ ...shared, log, accountStore: accounts('gmail'),
    config: () => ({ ...account, granted_scopes: [GMAIL_SEND_SCOPE] }),
    fetcher: answers(url => url === provider.tokenUrl ? { status: 200, body: { access_token: 'token', expires_in: 3600 } } : { status, body: quoted(status) }) });
  /** Outlook makes a draft of the message first, and can refuse either. */
  const outlook = (status: number, at: 'draft' | 'send') => (log: Log) => createGraphProvider({ ...shared, log, accountStore: accounts('graph'),
    config: () => ({ ...account, granted_scopes: [GRAPH_SEND_SCOPE, GRAPH_MODIFY_SCOPE] }),
    fetcher: answers((url, method) => url === provider.tokenUrl ? { status: 200, body: { access_token: 'token', expires_in: 3600 } }
      : method === 'DELETE' ? { status: 204 }
      : url.endsWith('/send') || at === 'draft' ? { status, body: quoted(status) } : { status: 201, body: { id: 'draft-1' } }) });
  const refusal = Object.assign(new Error(`554 5.7.1 refused: ${LINK} is on a list`), { responseCode: 554, response: `554 5.7.1 ${LINK} is on a list` });
  const smtp = { host: 'smtp.example', port: 587, secure: false, from: 'me@owner.example' };
  /** Sending goes over SMTP, and a copy into the account's Sent folder: either server can refuse the message. */
  const imap = (refuses: 'smtp' | 'copy') => (log: Log) => {
    const client = Object.assign(new EventEmitter(), {
      usable: true, connect: async () => undefined, logout: async () => undefined, close: () => undefined,
      mailboxOpen: async (path: string) => ({ path, exists: 0 }), search: async () => [], async *fetch() { /* an empty mailbox */ },
      idle: async () => true, list: async () => [{ path: 'Sent', specialUse: '\\Sent' }], append: async () => { throw refusal; },
    }) as unknown as ImapClient;
    return createImapProvider({ slug: 'work', log, clientFactory: () => client,
      config: () => ({ host: 'imap.example', port: 993, secure: true, username: 'me@owner.example', password: 'pass', folders: ['INBOX'], smtp }),
      smtpFactory: () => ({ close: () => undefined, sendMail: async () => {
        if (refuses === 'smtp') throw refusal;
        return { messageId: 'sent-1', response: '250 OK' };
      } }) });
  };
  const sendOnly = () => createSmtpProvider({ slug: 'work', accountStore: accounts('gmail'), config: { ...smtp, username: 'me', password: 'pass' },
    smtpFactory: () => ({ close: () => undefined, sendMail: async () => { throw refusal; } }) });

  it.each([400, 401, 403, 429, 500])('⛔ Gmail answers %i', async status => {
    expect(await leftBy(gmail(status))).toContain(NOT_KEPT);
    expect(await leftBy(gmail(status))).not.toContain(SECRET);
    // An email without a private link keeps what Gmail said.
    expect(await leftBy(gmail(status), { assertActive: () => undefined })).toContain('This message was refused because of');
  });

  it.each([400, 401, 413, 429, 500].flatMap(status => [[status, 'draft'], [status, 'send']] as const))('⛔ Outlook answers %i to the %s', async (status, at) => {
    expect(await leftBy(outlook(status, at))).toContain(NOT_KEPT);
    expect(await leftBy(outlook(status, at))).not.toContain(SECRET);
    expect(await leftBy(outlook(status, at), { assertActive: () => undefined })).toContain('This message was refused because of');
  });

  it('⛔ an account that sends over SMTP, with or without a mailbox to read', async () => {
    for (const mailbox of [imap('smtp'), sendOnly]) {
      const left = await leftBy(mailbox);
      expect(left).toContain('The outgoing mail server did not take this email, so it was not sent.');
      expect(left).not.toContain(SECRET);
    }
    // The email went; the copy for the Sent folder was refused.
    const sent = await leftBy(imap('copy'), boundary, mailbox => mailbox.connect());
    expect(sent).toContain('MAIL_SEND_APPEND_FAILED');
    expect(sent).toContain(NOT_KEPT);
    expect(sent).not.toContain(SECRET);
  });
});
