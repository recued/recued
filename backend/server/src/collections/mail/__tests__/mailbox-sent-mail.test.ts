/** 2026-12-24 — the sent mail of a mailbox read over IMAP, end to end: the real mail stack, collection and provider over a
 *  real IMAP server (the dev fixture). Its setup used to suggest the inbox alone, so no email of its owner could be
 *  followed up. A new mailbox brings in the folder its server marks as Sent; the page of an older one offers it. Outlook's,
 *  read folder by folder too, through the same stack with Microsoft's answers scripted. */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { FileCollectionCaps } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { startImapFixture } from '../../../__tests__/helpers/imap-fixture.js';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createCollectionRegistry } from '../../registry.js';
import { composeMailStack } from '../compose.js';
import { handleMailList } from '../enroll.js';
import { addMailSentFolder } from '../history.js';
import type { OAuthAccountStore } from '../oauth.js';

const DAY = 86_400_000;
const CAPS: FileCollectionCaps = {
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};
let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

const raw = (id: string, subject: string, at: Date, from = 'client@fixture.test'): string => [
  `From: ${from}`, 'To: someone@fixture.test', `Subject: ${subject}`, `Message-ID: <${id}@fixture.test>`,
  `Date: ${at.toUTCString().replace('GMT', '+0000')}`, 'Content-Type: text/plain; charset=UTF-8', '', subject, '',
].join('\r\n');

const mailbox = async (config: Record<string, unknown>) => {
  const fixture = await startImapFixture();
  cleanup.push(() => fixture.close());
  const dir = mkdtempSync(join(tmpdir(), 'imap-sent-'));
  const db = new Database(':memory:');
  const bus = createWarehouseEventBus();
  cleanup.push(() => { bus.dispose(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const news: string[] = [];
  const registry = createCollectionRegistry();
  const rows = () => (registry.get('mail', 'work')?.list({ platform: 'mail', slug: 'work', limit: 500 }) ?? [])
    .map((record) => ({ id: record.record_id, ...(record.hot_fields as { subject?: string; direction?: string }) }));
  bus.subscribe('data.mail.**', (event) => {
    if (event.event_kind === 'created' && event.in_drain !== true) news.push(rows().find((row) => row.id === event.record_id)?.subject ?? event.record_id);
  });
  const secrets = new Map<string, string>([['imap.work.password', 'bench-imap-password']]);
  const accountStore: OAuthAccountStore = {
    async get(key) { return secrets.get(key) ?? null; }, async set(key, value) { secrets.set(key, value); }, async delete(key) { secrets.delete(key); },
  };
  const stack = composeMailStack(db, {
    blobs: createBlobStore(join(dir, 'blobs')),
    getGate: () => createStorageGate({ quota: 100 * 1024 * 1024, reservePct: 10, surface: 'mail:work' }),
    bus,
  }, { accountStore, getCollectionRegistry: () => registry, isVaultUnlocked: () => true });
  cleanup.push(() => stack.disposeAll());
  stack.instances.upsert({
    platform: 'mail', slug: 'work', adapter_type: 'imap',
    config: { host: '127.0.0.1', port: fixture.port, secure: false, username: 'bench', folders: ['INBOX'], ...config },
    caps: CAPS, auth_state: 'healthy', last_synced_at: null,
  });
  const now = Date.now();
  const put = (id: string, subject: string, days: number, box: 'INBOX' | 'Sent') => fixture.append(
    raw(id, subject, new Date(now - days * DAY), box === 'Sent' ? 'owner@fixture.test' : 'client@fixture.test'), new Date(now - days * DAY), box, ['\\Seen']);
  put('asked', 'An offer?', 21, 'INBOX');
  put('quote', 'Your quote', 20, 'Sent');
  put('long-ago', 'Your older quote', 300, 'Sent');
  const read = () => rows().map((row) => `${row.direction} · ${row.subject}`).sort();
  const state = async () => (await handleMailList(stack.enrollDeps)).instances[0]?.sync_status?.sent_mail;
  const synced = async (expected: string[]) => {
    await expect.poll(read, { timeout: SENT_ROUND }).toEqual(expected);
    await expect.poll(() => stack.instances.get('mail', 'work')?.backfill_complete, { timeout: 10_000 }).toBe(true);
    await expect.poll(() => [...secrets.keys()].some((key) => key.startsWith('imap.work.cursor.')), { timeout: 10_000 }).toBe(true);
  };
  return { fixture, stack, news, now, put, state, synced, config: () => stack.instances.get('mail', 'work')!.config };
};

/** The sent folder is looked at every 15 seconds, so what lands there right after a look comes 15 seconds later. */
const SENT_ROUND = 40_000;

describe('sent mail over a real IMAP server', () => {
  it('a mailbox set up with it reads what its owner sent, and says so', async () => {
    const m = await mailbox({ sent_mail: true, history_from: Date.now() - 100 * DAY });
    expect(await m.state()).toBeUndefined();
    await m.stack.startAll('wait');
    await m.synced(['inbound · An offer?', 'outbound · Your quote']);
    expect(await m.state()).toBe('on');
    m.put('later', 'One more thing', 0, 'Sent');
    await m.synced(['inbound · An offer?', 'outbound · One more thing', 'outbound · Your quote']);
    expect(m.fixture.status().unsupported).toEqual([]);
  }, 120_000);

  it('⛔ an older mailbox reads its inbox alone until its owner adds it; then its sent mail comes in as old mail, never news', async () => {
    const m = await mailbox({ history_from: Date.now() - 100 * DAY });
    await m.stack.startAll('wait');
    await m.synced(['inbound · An offer?']);
    expect(await m.state()).toBe('off');
    m.news.length = 0;

    // Sent ten minutes before the owner adds it, and one that arrives in the inbox at that moment.
    m.put('minutes-ago', 'Sent minutes ago', 10 / 1_440, 'Sent');
    m.fixture.append(raw('arrived', 'Just arrived', new Date()), new Date(), 'INBOX', []);
    await addMailSentFolder(m.stack.enrollDeps, 'work');
    // From where its history starts: the email sent 300 days ago stays out.
    await m.synced(['inbound · An offer?', 'inbound · Just arrived', 'outbound · Sent minutes ago', 'outbound · Your quote']);
    await expect.poll(() => m.config().relist, { timeout: 10_000 }).toBeUndefined();
    expect(m.config()).toMatchObject({ folders: ['INBOX'], sent_mail: true, sent_mail_since: expect.any(Number) });
    expect(await m.state()).toBe('on');
    expect(m.news).toEqual(['Just arrived']);

    // From now on, what they send is news as any other email.
    const later = new Date(Date.now() + 5_000);
    m.fixture.append(raw('today', 'Sent today', later, 'owner@fixture.test'), later, 'Sent', ['\\Seen']);
    await expect.poll(() => m.news, { timeout: SENT_ROUND }).toEqual(['Just arrived', 'Sent today']);
  }, 120_000);
});

describe('sent mail at Outlook', () => {
  it.each([[{ sent_mail: true }, 'on'], [{}, 'off']] as const)('is read where the mailbox was set up with it (%o), and its page says which', async (config, said) => {
    const dir = mkdtempSync(join(tmpdir(), 'outlook-sent-'));
    const db = new Database(':memory:');
    const bus = createWarehouseEventBus();
    const secrets = new Map([['graph.work.access_token', 'at'], ['graph.work.expires_at', String(Date.now() + 3_600_000)], ['graph.work.refresh_token', 'rt']]);
    const accountStore: OAuthAccountStore = {
      async get(key) { return secrets.get(key) ?? null; }, async set(key, value) { secrets.set(key, value); }, async delete(key) { secrets.delete(key); },
    };
    const folders = new Set<string>();
    const stack = composeMailStack(db, {
      blobs: createBlobStore(join(dir, 'blobs')),
      getGate: () => createStorageGate({ quota: 100 * 1024 * 1024, reservePct: 10, surface: 'mail:work' }),
      bus,
    }, {
      accountStore, getCollectionRegistry: () => createCollectionRegistry(), isVaultUnlocked: () => true,
      oauthConfig: () => ({ tokenUrl: 'https://login.example.test/token', clientId: 'cid', clientSecret: 'secret' }),
      fetcher: async (url) => {
        const folder = /\/mailFolders\/([^/?]+)\//u.exec(url)?.[1];
        if (folder !== undefined) folders.add(folder);
        const body = { value: [], '@odata.deltaLink': `${url.split('?')[0]!}?$deltatoken=1` };
        return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) };
      },
    });
    cleanup.push(async () => { await stack.disposeAll(); bus.dispose(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    stack.instances.upsert({
      platform: 'mail', slug: 'work', adapter_type: 'graph', config: { account_slug: 'work', account_email: 'owner@fixture.test', ...config },
      caps: CAPS, auth_state: 'healthy', last_synced_at: null,
    });
    await stack.startAll('wait');
    await expect.poll(() => [...folders].sort(), { timeout: 10_000 }).toEqual(said === 'on' ? ['inbox', 'sentitems'] : ['inbox']);
    expect((await handleMailList(stack.enrollDeps)).instances[0]?.sync_status?.sent_mail).toBe(said);
  }, 30_000);
});
