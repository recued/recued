/** D-403 (2026-11-27, "take on the still open items") — moving a mailbox's start date back, end to end:
 *  the real mail stack, collection and IMAP provider over a real IMAP server (the dev fixture), the
 *  owner's purge, then `keepFrom` through the composition's own restart (`restartUnderCollectionLock`).
 *
 *  Re-sync lists only the days since the last sync, so the copies the purge took would never come
 *  back. Moving the date back lists the window again from the new date. ⛔ What comes back is a copy
 *  Recued held before, never news: its warehouse event is drained (no trigger starts), while mail that
 *  arrives meanwhile is news as ever. */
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
import { createCopiesPurge, restartUnderCollectionLock } from '../../../storage/copies-purge.js';
import { createCollectionRegistry } from '../../registry.js';
import { composeMailStack } from '../compose.js';
import type { OAuthAccountStore } from '../oauth.js';

const DAY = 86_400_000;
const CAPS: FileCollectionCaps = {
  read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri',
};

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

const raw = (id: string, subject: string, at: Date): string => [
  'From: client@fixture.test', 'To: owner@fixture.test', `Subject: ${subject}`, `Message-ID: <${id}@fixture.test>`,
  `Date: ${at.toUTCString().replace('GMT', '+0000')}`, 'Content-Type: text/plain; charset=UTF-8', '', subject, '',
].join('\r\n');

describe('moving a mailbox start date back, over a real IMAP server', () => {
  it('⛔ lists the window again from the new date: what the purge took comes back drained, new mail as news', async () => {
    const fixture = await startImapFixture();
    cleanup.push(() => fixture.close());
    const dir = mkdtempSync(join(tmpdir(), 'd403-keep-from-'));
    const db = new Database(':memory:');
    const bus = createWarehouseEventBus();
    cleanup.push(() => { bus.dispose(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    const created: Array<{ subject: string; in_drain: boolean }> = [];
    const registry = createCollectionRegistry();
    const subjectOf = (recordId: string): string | undefined => (registry.get('mail', 'work')?.list({ platform: 'mail', slug: 'work', limit: 500 })
      .find((record) => record.record_id === recordId)?.hot_fields as { subject?: string } | undefined)?.subject;
    bus.subscribe('data.mail.**', (event) => {
      if (event.event_kind === 'created') created.push({ subject: subjectOf(event.record_id) ?? event.record_id, in_drain: event.in_drain === true });
    });
    const secrets = new Map<string, string>([['imap.work.password', 'bench-imap-password']]);
    const accountStore: OAuthAccountStore = {
      async get(key) { return secrets.get(key) ?? null; },
      async set(key, value) { secrets.set(key, value); },
      async delete(key) { secrets.delete(key); },
    };
    const stack = composeMailStack(db, {
      blobs: createBlobStore(join(dir, 'blobs')),
      getGate: () => createStorageGate({ quota: 100 * 1024 * 1024, reservePct: 10, surface: 'mail:work' }),
      bus,
    }, { accountStore, getCollectionRegistry: () => registry, isVaultUnlocked: () => true });
    cleanup.push(() => stack.disposeAll());
    stack.instances.upsert({
      platform: 'mail', slug: 'work', adapter_type: 'imap',
      config: { host: '127.0.0.1', port: fixture.port, secure: false, username: 'bench', folders: ['INBOX'] },
      caps: CAPS, auth_state: 'healthy', last_synced_at: null,
    });
    const now = Date.now();
    for (const [id, days] of [['oldest', 200], ['older', 150], ['recent', 10]] as const) {
      fixture.append(raw(id, `Mail ${id}`, new Date(now - days * DAY)), new Date(now - days * DAY), 'INBOX', ['\\Seen']);
    }
    const subjects = () => (registry.get('mail', 'work')?.list({ platform: 'mail', slug: 'work', limit: 500 }) ?? [])
      .map((record) => (record.hot_fields as { subject?: string }).subject).sort();
    await stack.startAll('wait');
    await expect.poll(subjects, { timeout: 10_000 }).toEqual(['Mail older', 'Mail oldest', 'Mail recent']);
    await expect.poll(() => stack.instances.get('mail', 'work')?.backfill_complete, { timeout: 10_000 }).toBe(true);
    // ⛔ The mailbox holds its cursor now: a restart lists only the days since its last sync, so only the
    // re-list brings the older mail back (without the cursor every start lists the whole window anyway).
    await expect.poll(() => [...secrets.keys()].some((key) => key.startsWith('imap.work.cursor.')), { timeout: 10_000 }).toBe(true);

    // The owner's purge of everything from before 100 days ago, as Storage runs it.
    const copies = createCopiesPurge({ db, registry,
      restart: restartUnderCollectionLock((platform) => (platform === 'mail' ? stack.enrollDeps : undefined)) });
    expect(await copies.purge('mail', 'work', now - 100 * DAY)).toMatchObject({ deleted: 2 });
    expect(subjects()).toEqual(['Mail recent']);
    created.length = 0;

    // A message arrives; then the owner moves the date back to 300 days ago.
    fixture.append(raw('arrived', 'Mail arrived', new Date()), new Date(), 'INBOX', []);
    expect(await copies.keepFrom('mail', 'work', now - 300 * DAY)).toEqual({ from: now - 300 * DAY, until: now - 100 * DAY });
    await expect.poll(subjects, { timeout: 15_000 }).toEqual(['Mail arrived', 'Mail older', 'Mail oldest', 'Mail recent']);
    await expect.poll(() => stack.instances.get('mail', 'work')?.config.relist, { timeout: 10_000 }).toBeUndefined();
    expect(stack.instances.get('mail', 'work')?.config.sync_from).toBe(now - 300 * DAY);

    // The two the purge took came back drained; the one that arrived is news.
    const drainOf = (subject: string) => created.filter((event) => event.subject === subject).map((event) => event.in_drain);
    expect(drainOf('Mail oldest')).toEqual([true]);
    expect(drainOf('Mail older')).toEqual([true]);
    expect(drainOf('Mail arrived')).toEqual([false]);
    // The one Recued kept was not created again.
    expect(drainOf('Mail recent')).toEqual([]);
    expect(fixture.status().unsupported).toEqual([]);
  }, 60_000);
});
