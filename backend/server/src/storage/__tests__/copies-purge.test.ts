/** D-403 slice 4 — the owner deletes a mailbox's or a calendar's copies from before a date
 *  (`../copies-purge.ts`): the sync start date moves first, the rows go through retention, and a
 *  blob goes only when nothing else still holds it. Recued's own local calendar is never purged. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { FileCollectionCaps } from '@recued/contracts';

import { createInstanceStore } from '../../collections/instance-store.js';
import { createCollectionTable } from '../../collections/table.js';
import { createCopiesPurge, KeepFromError } from '../copies-purge.js';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const CAPS: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' };

const world = () => {
  const db = new Database(':memory:');
  const instances = createInstanceStore({ db });
  instances.upsert({ platform: 'mail', slug: 'work', adapter_type: 'gmail', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  instances.upsert({ platform: 'calendar', slug: 'team', adapter_type: 'gcal', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  instances.upsert({ platform: 'calendar', slug: 'local', adapter_type: 'local', config: {}, caps: CAPS, auth_state: 'healthy', last_synced_at: null });
  // Another mailbox holds a body this one's purge frees; the cache holds another.
  const other = createCollectionTable({ db, platform: 'mail', slug: 'other', ftsTextFor: () => '' } as never);
  other.upsert({ record_id: 'o1', source_id: 'o1', received_at: NOW, modified_at: NOW, hot_fields: {}, size_bytes: 70_000, blob_hash: 'shared' } as never);
  db.exec("CREATE TABLE cache_entries (key TEXT PRIMARY KEY, blob_hash TEXT); INSERT INTO cache_entries VALUES ('k', 'cached')");
  const seen: Array<{ platform: string; cutoff: number; syncFrom: unknown }> = [];
  const pruner = (platform: 'mail' | 'calendar', slug: string) => ({
    pruneBefore: async (cutoff: number) => {
      seen.push({ platform, cutoff, syncFrom: instances.get(platform, slug)?.config.sync_from });
      return { pruned_count: 3, bytes_freed: 900, blob_hashes_freed: ['alone', 'shared', 'cached', 'alone'], duration_ms: 1 };
    },
  });
  const live: Record<string, ReturnType<typeof pruner>> = {
    'mail:work': pruner('mail', 'work'), 'calendar:team': pruner('calendar', 'team'), 'calendar:local': pruner('calendar', 'local'),
  };
  const registry = { get: (platform: string, slug: string) => live[`${platform}:${slug}`] };
  const deleted: string[] = [];
  const purge = createCopiesPurge({ db, registry: registry as never, blobs: { delete: async (hash: string) => { deleted.push(hash); } } });
  return { db, instances, purge, seen, deleted };
};

describe('createCopiesPurge', () => {
  it('moves the start date before it deletes, then deletes only the blobs nothing else holds', async () => {
    const w = world();
    expect(w.purge.state('mail', 'work')).toBe('live');
    expect(w.purge.state('mail', 'nobody')).toBe('not_live');
    const result = await w.purge.purge('mail', 'work', NOW - 90 * DAY);
    expect(result).toEqual({ deleted: 3, bytes_freed: 900 });
    // The date was already on the row when the rows were pruned: no listing in between restores one.
    expect(w.seen).toEqual([{ platform: 'mail', cutoff: NOW - 90 * DAY, syncFrom: NOW - 90 * DAY }]);
    // `shared` is another mailbox's body and `cached` the cache's: only `alone` goes, once.
    expect(w.deleted).toEqual(['alone']);
  });

  it("a provider's calendar: its own start date first, then its rows", async () => {
    const w = world();
    expect(w.purge.state('calendar', 'team')).toBe('live');
    await w.purge.purge('calendar', 'team', NOW - 30 * DAY);
    expect(w.seen).toEqual([{ platform: 'calendar', cutoff: NOW - 30 * DAY, syncFrom: NOW - 30 * DAY }]);
    // The mailbox's row is not the calendar's.
    expect(w.instances.get('mail', 'work')?.config.sync_from).toBeUndefined();
  });

  it("⛔ Recued's own local calendar holds the only copy of its events: never purged here", async () => {
    const w = world();
    expect(w.purge.state('calendar', 'local')).toBe('only_copy');
    await expect(w.purge.purge('calendar', 'local', NOW - 90 * DAY)).rejects.toThrow(/not a provider's live calendar/u);
    expect(w.seen).toEqual([]);
    expect(w.instances.get('calendar', 'local')?.config.sync_from).toBeUndefined();
  });

  it('only ever moves the start date later', async () => {
    const w = world();
    await w.purge.purge('mail', 'work', NOW - 30 * DAY);
    await w.purge.purge('mail', 'work', NOW - 90 * DAY);
    expect(w.instances.get('mail', 'work')?.config.sync_from).toBe(NOW - 30 * DAY);
  });

  it('⛔ deletes no blob when what holds them cannot be read: fail-closed', async () => {
    const w = world();
    w.db.exec('DROP TABLE cache_entries');
    await w.purge.purge('mail', 'work', NOW - 90 * DAY);
    expect(w.deleted).toEqual([]);
  });

  it('refuses a mailbox that is not live, changing nothing', async () => {
    const w = world();
    await expect(w.purge.purge('mail', 'nobody', NOW - 90 * DAY)).rejects.toThrow(/not a live mailbox/u);
    expect(w.instances.get('mail', 'work')?.config.sync_from).toBeUndefined();
  });
});

// D-403 (2026-11-27, "take on the still open items") — moving a start date back.
describe('keepFrom', () => {
  const withRestart = () => {
    const w = world();
    const steps: string[] = [];
    const purge = createCopiesPurge({ db: w.db, registry: { get: (platform: string, slug: string) =>
      (platform === 'mail' && slug === 'work') || (platform === 'calendar' && slug !== 'nobody') ? { pruneBefore: async () => ({}) } : undefined } as never,
      restart: async (platform, slug, write) => {
        steps.push(`lock ${platform}:${slug}`);
        write();
        const config = w.instances.get(platform, slug)?.config;
        steps.push(`restart with sync_from ${String(config?.sync_from)} and relist ${JSON.stringify(config?.relist)}`);
      } });
    return { ...w, purge, steps };
  };

  it('under the lock writes the re-list, then the earlier date, then restarts the collection', async () => {
    const w = withRestart();
    expect(w.purge.canKeepFrom()).toBe(true);
    w.instances.updateSyncFrom!('mail', 'work', NOW - 100 * DAY);
    expect(await w.purge.keepFrom('mail', 'work', NOW - 300 * DAY)).toEqual({ from: NOW - 300 * DAY, until: NOW - 100 * DAY });
    expect(w.steps).toEqual(['lock mail:work',
      `restart with sync_from ${String(NOW - 300 * DAY)} and relist ${JSON.stringify({ from: NOW - 300 * DAY, until: NOW - 100 * DAY })}`]);
  });

  it('a re-list not yet done keeps its own boundary: everything before it was purged too', async () => {
    const w = withRestart();
    w.instances.updateSyncFrom!('mail', 'work', NOW - 300 * DAY);
    w.instances.updateRelist!('mail', 'work', { from: NOW - 300 * DAY, until: NOW - 100 * DAY });
    expect(await w.purge.keepFrom('mail', 'work', NOW - 350 * DAY)).toEqual({ from: NOW - 350 * DAY, until: NOW - 100 * DAY });
  });

  it('refuses a collection with no start date, a date not earlier, Recued\'s own calendar, and none composed', async () => {
    const w = withRestart();
    await expect(w.purge.keepFrom('mail', 'work', NOW - 300 * DAY)).rejects.toMatchObject({ code: 'no_start_date' });
    w.instances.updateSyncFrom!('mail', 'work', NOW - 100 * DAY);
    await expect(w.purge.keepFrom('mail', 'work', NOW - 100 * DAY)).rejects.toMatchObject({ code: 'not_earlier' });
    await expect(w.purge.keepFrom('calendar', 'local', NOW - 300 * DAY)).rejects.toBeInstanceOf(KeepFromError);
    expect(w.instances.get('mail', 'work')?.config.sync_from).toBe(NOW - 100 * DAY);
    expect(w.instances.get('mail', 'work')?.config.relist).toBeUndefined();
    expect(world().purge.canKeepFrom()).toBe(false);
  });
});
