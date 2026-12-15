/** D-413 — IMAP's message reader (`openMessageReader`): many emails read again on ONE connection, where `fetchMessage`
 *  signs in once per email. Live (2026-12-05) a backfill's every IMAP read was a sign-in, a SELECT, one FETCH and a
 *  sign-out; reaching years of mail (slice 4) that is a sign-in per email.
 *
 *  And the read both share: a FETCH the connection closed under ends without an error, which used to read as the email
 *  being gone. */

import { EventEmitter } from 'node:events';

import type { FetchQueryObject, MailboxObject, SearchObject } from 'imapflow';
import { describe, expect, it } from 'vitest';

import { createImapProvider, type ImapClient, type ImapProviderConfig } from '../imap-provider.js';

const AT = Date.UTC(2026, 8, 20, 10);

const raw = (subject: string, id: string): Buffer => Buffer.from([
  'From: "UPS" <pkginfo@ups.com>',
  'To: me@example.com',
  `Subject: ${subject}`,
  `Message-ID: <${id}@ups.example>`,
  `Date: ${new Date(AT).toUTCString()}`,
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Tracking Number: 1Z999AA10123456784',
  '',
].join('\r\n'));

/** The account's folders, as the server holds them. */
const account = (): Map<string, Map<number, Buffer>> => new Map([
  ['INBOX', new Map([[41, raw('Delivered', 'm41')], [42, raw('Out for delivery', 'm42')], [43, raw('Label created', 'm43')]])],
  ['Sent', new Map([[7, raw('Re: where is it', 's7')]])],
]);

class ReaderClient extends EventEmitter implements ImapClient {
  usable = true;
  connects = 0;
  logouts = 0;
  opened: { path: string; readOnly: boolean }[] = [];
  /** The next FETCH ends with nothing as the connection closes under it, as imapflow's does. */
  dropOnNextFetch = false;
  private current: string | null = null;

  constructor(private readonly folders: Map<string, Map<number, Buffer>>, private readonly failure?: Error) { super(); }

  async connect(): Promise<void> {
    this.connects += 1;
    if (this.failure !== undefined) throw this.failure;
  }
  async logout(): Promise<void> { this.logouts += 1; this.usable = false; }
  close(): void { this.usable = false; }
  async mailboxOpen(path: string, options?: { readOnly?: boolean }): Promise<MailboxObject> {
    if (!this.usable) throw new Error('Connection not available');
    await Promise.resolve();
    if (!this.folders.has(path)) throw Object.assign(new Error('Mailbox does not exist'), { serverResponseCode: 'NONEXISTENT' });
    this.opened.push({ path, readOnly: options?.readOnly === true });
    this.current = path;
    return { path, delimiter: '/', flags: new Set(), exists: this.folders.get(path)?.size ?? 0 } as unknown as MailboxObject;
  }
  async search(_query: SearchObject): Promise<number[]> { return []; }
  async *fetch(range: string | number[], _query: FetchQueryObject): AsyncIterable<any> {
    if (this.dropOnNextFetch) {
      this.dropOnNextFetch = false;
      this.usable = false;
      return;
    }
    const folder = this.folders.get(this.current ?? '') ?? new Map<number, Buffer>();
    for (const uid of Array.isArray(range) ? range : []) {
      await Promise.resolve();
      const source = folder.get(uid);
      if (source !== undefined) yield { uid, flags: new Set(['\\Seen']), internalDate: new Date(AT), source };
    }
  }
  async idle(): Promise<boolean> { return true; }
}

const imapConfig: ImapProviderConfig = {
  host: 'imap.example.test',
  port: 993,
  secure: true,
  username: 'me@example.com',
  password: 'secret',
  folders: ['INBOX', 'Sent'],
};

/** An IMAP provider whose clients are made from `failures` in turn (one each; none past the list fail). */
const providerWith = (failures: readonly (Error | undefined)[] = []) => {
  const folders = account();
  const made: ReaderClient[] = [];
  const provider = createImapProvider({
    slug: 'work',
    config: () => imapConfig,
    clientFactory: () => {
      const client = new ReaderClient(folders, failures[made.length]);
      made.push(client);
      return client;
    },
  });
  return { provider, made };
};

const refusedLogin = (): Error => Object.assign(new Error('Authentication failed'), { authenticationFailed: true });
const lostSocket = (): Error => new Error('Client network socket disconnected before secure TLS connection was established');

describe('IMAP’s message reader (D-413)', () => {
  it('reads many emails on one connection: one sign-in, a folder EXAMINEd only when it changes', async () => {
    const { provider, made } = providerWith();
    const reader = provider.openMessageReader!();
    const subjects: (string | undefined)[] = [];
    for (const id of ['41@INBOX', '42@INBOX', '7@Sent', '43@INBOX']) subjects.push((await reader.fetchMessage(id))?.subject);
    expect(subjects).toEqual(['Delivered', 'Out for delivery', 'Re: where is it', 'Label created']);
    expect(made).toHaveLength(1);
    expect(made[0]!.connects).toBe(1);
    expect(made[0]!.opened).toEqual([
      { path: 'INBOX', readOnly: true },
      { path: 'Sent', readOnly: true },
      { path: 'INBOX', readOnly: true },
    ]);
    await reader.close();
    expect(made[0]!.logouts).toBe(1);
    await expect(reader.fetchMessage('41@INBOX')).rejects.toThrow(/closed/);
    expect(made).toHaveLength(1);
  });

  it('where fetchMessage signs in once per email', async () => {
    const { provider, made } = providerWith();
    for (const id of ['41@INBOX', '42@INBOX']) await provider.fetchMessage!(id);
    expect(made).toHaveLength(2);
    expect(made.map((client) => client.logouts)).toEqual([1, 1]);
  });

  it('signs in again once the connection it kept has closed', async () => {
    const { provider, made } = providerWith();
    const reader = provider.openMessageReader!();
    await reader.fetchMessage('41@INBOX');
    made[0]!.close(); // a lookup connection closes after 15 s of silence
    expect((await reader.fetchMessage('42@INBOX'))?.subject).toBe('Out for delivery');
    expect(made).toHaveLength(2);
    expect(made[1]!.opened).toEqual([{ path: 'INBOX', readOnly: true }]);
    await reader.close();
  });

  it('tries a read the connection closed under once more on a new one: the email is not gone', async () => {
    const { provider, made } = providerWith();
    const reader = provider.openMessageReader!();
    await reader.fetchMessage('41@INBOX');
    made[0]!.dropOnNextFetch = true;
    expect((await reader.fetchMessage('42@INBOX'))?.subject).toBe('Out for delivery');
    expect(made).toHaveLength(2);
    await reader.close();
  });

  it('answers null only for a UID the folder no longer has', async () => {
    const { provider, made } = providerWith();
    const reader = provider.openMessageReader!();
    await expect(reader.fetchMessage('99@INBOX')).resolves.toBeNull();
    expect((await reader.fetchMessage('41@INBOX'))?.subject).toBe('Delivered');
    expect(made).toHaveLength(1);
    await reader.close();
  });

  it('fails a read its connection refused without signing in again: a folder gone is the read’s own failure', async () => {
    const { provider, made } = providerWith();
    const reader = provider.openMessageReader!();
    await reader.fetchMessage('41@INBOX');
    await expect(reader.fetchMessage('5@Archive')).rejects.toThrow(/does not exist/);
    expect(made).toHaveLength(1);
    expect((await reader.fetchMessage('42@INBOX'))?.subject).toBe('Out for delivery');
    expect(made).toHaveLength(1);
    await reader.close();
  });

  it('signs in once per read that needs it: a failed sign-in is not tried twice, and the next read signs in again', async () => {
    const { provider, made } = providerWith([lostSocket()]);
    const reader = provider.openMessageReader!();
    await expect(reader.fetchMessage('41@INBOX')).rejects.toThrow(/disconnected/);
    expect(made).toHaveLength(1);
    expect((await reader.fetchMessage('41@INBOX'))?.subject).toBe('Delivered');
    expect(made).toHaveLength(2);
    await reader.close();
  });

  it('fails every read after a refused login without signing in again: failed sign-ins can lock an account', async () => {
    const { provider, made } = providerWith([refusedLogin()]);
    const reader = provider.openMessageReader!();
    for (const id of ['41@INBOX', '42@INBOX', '7@Sent']) await expect(reader.fetchMessage(id)).rejects.toThrow(/Authentication failed/);
    expect(made).toHaveLength(1);
    await reader.close();
  });

  it('reads one at a time: reads asked together each read their own folder', async () => {
    const { provider, made } = providerWith();
    const reader = provider.openMessageReader!();
    const both = await Promise.all([reader.fetchMessage('41@INBOX'), reader.fetchMessage('7@Sent'), reader.fetchMessage('42@INBOX')]);
    expect(both.map((message) => message?.subject)).toEqual(['Delivered', 'Re: where is it', 'Out for delivery']);
    expect(made).toHaveLength(1);
    await reader.close();
  });
});

describe('a single read (D-315 §4.4, D-413)', () => {
  it('a FETCH the connection closed under is a failed read, never an email gone', async () => {
    const folders = account();
    const client = new ReaderClient(folders);
    client.dropOnNextFetch = true;
    const provider = createImapProvider({ slug: 'work', config: () => imapConfig, clientFactory: () => client });
    await expect(provider.fetchMessage!('41@INBOX')).rejects.toThrow(/closed during the read/);
  });
});
