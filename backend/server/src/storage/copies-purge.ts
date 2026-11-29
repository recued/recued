/** D-403 slice 4 — the owner deletes a mailbox's or a calendar's copies from before a date.
 *
 *  The owner, 2026-11-27: *"yes confirm with moving the start date"*, then *"do the purging calendar
 *  and file copies"*. Every mail provider lists its whole window again when its cursor lapses (an
 *  expired Gmail history id, Outlook's 404/410 and its full delta walk, a new IMAP UIDVALIDITY), and
 *  a calendar lists its last `backfill_days` again at every start, so a deleted copy would come
 *  back. The purge therefore:
 *
 *  1. moves the collection's sync start date to the cutoff first (`config.sync_from`, written in
 *     place), so from that moment no listing stores a copy from before it again (at the upsert,
 *     `mail-collection.ts` and `calendar-collection.ts`, and in the scan windows);
 *  2. deletes the copies from before it through the collection's retention steps (`pruneBefore`):
 *     a mailbox's by when each message was received, a calendar's by when each event ended;
 *  3. deletes each blob those rows freed that nothing else still references: a body is stored by
 *     its content, so another message or event can hold the same one.
 *
 *  The mail and the events themselves stay in the account: only Recued's copy goes. Recued's own
 *  local calendar holds the only copy of its events, so it is not purged here (the owner, choosing
 *  "Leave them out"). A purge only moves the start date later.
 *
 *  **Moving it back** (`keepFrom`; the owner, 2026-11-27: *"take on the still open items"*) fetches
 *  the copies from the earlier date again. Re-sync lists only the days since the last sync, so the
 *  collection is told to list its window again (`config.relist`, from the new date, until the old
 *  one), and restarted. ⛔ A copy fetched again is one Recued held before, never news: it starts no
 *  trigger, sends no answer, and its people are not counted twice (the collections mark it). The
 *  re-list is written before the earlier date, so no listing in between stores one as news. */
import type Database from 'better-sqlite3';
import type { BlobStore } from './blob-store.js';
import type { CollectionRegistry } from '../collections/registry.js';
import { createInstanceStore, isCollectionRelist, type CollectionInstanceStore } from '../collections/instance-store.js';
import { withCollectionAuthenticationLock } from '../collection-authentication-locks.js';
import { listCollectionReferencedBlobHashes } from './collection-blob-refs.js';
import { listReferencedBlobHashes } from './sqlite-cache-store.js';

export type PurgeableCopyPlatform = 'mail' | 'calendar';

/** Whether a copy can be purged now: `live` can; `only_copy` is Recued's own local calendar, whose
 *  events exist nowhere else; `not_live` has no running collection to purge through. */
export type CopyPurgeState = 'live' | 'only_copy' | 'not_live';

export interface CopiesPurgeDeps {
  db: Database.Database;
  registry: Pick<CollectionRegistry, 'get'>;
  /** The CAS root the bodies live in (`cacheBlobs`). Absent ⇒ freed blobs are left to the orphan sweep. */
  blobs?: Pick<BlobStore, 'delete'>;
  /** Under the collection's own lock (the one Re-sync and a sign-in hold): runs `write`, then stops and
   *  starts the collection, so its next listing reads the new start date. Absent ⇒ a start date is not
   *  moved back here. */
  restart?: (platform: PurgeableCopyPlatform, slug: string, write: () => void) => Promise<void>;
}

/** What `restartUnderCollectionLock` needs of a mailbox's or a calendar's enrol deps. */
export interface CollectionRestartDeps {
  instances: Pick<CollectionInstanceStore, 'authenticationLocks'>;
  authenticationChange?: { stop(slug: string): Promise<void>; restart(slug: string): Promise<void> };
}

/** The composition's `restart` for `keepFrom`: under the collection's own lock (the one Re-sync and a
 *  sign-in hold), `write`, then the stack's own stop and start, so the next listing reads the new date.
 *  A start that does not happen now (a locked vault, the pause) is not an error: the re-list waits on
 *  the row for the next one. */
export const restartUnderCollectionLock = (
  enrollFor: (platform: PurgeableCopyPlatform) => CollectionRestartDeps | undefined,
  log: (message: string) => void = () => {},
) => async (platform: PurgeableCopyPlatform, slug: string, write: () => void): Promise<void> => {
  const enroll = enrollFor(platform);
  const lifecycle = enroll?.authenticationChange;
  if (!enroll || !lifecycle) throw new KeepFromError('not_live', `${platform} collections are not running on this server`);
  await withCollectionAuthenticationLock(enroll.instances.authenticationLocks, `${platform}:${slug}`, async () => {
    write();
    await lifecycle.stop(slug).catch(() => undefined);
    await lifecycle.restart(slug).catch((err: unknown) => {
      log(`${platform}:${slug} did not start again yet: ${err instanceof Error ? err.message : String(err)}`);
    });
  });
};

export class KeepFromError extends Error {
  constructor(readonly code: 'not_live' | 'no_start_date' | 'not_earlier', message: string) {
    super(message);
    this.name = 'KeepFromError';
  }
}

export interface CopiesPurge {
  state(platform: PurgeableCopyPlatform, slug: string): CopyPurgeState;
  purge(platform: PurgeableCopyPlatform, slug: string, before: number): Promise<{ deleted: number; bytes_freed: number }>;
  /** Whether a start date can be moved back here. */
  canKeepFrom(): boolean;
  /** Move a start date back to `from`: the copies from then on are fetched again, as copies, never news.
   *  `until` is the date it moved back from. */
  keepFrom(platform: PurgeableCopyPlatform, slug: string, from: number): Promise<{ from: number; until: number }>;
}

export const createCopiesPurge = (deps: CopiesPurgeDeps): CopiesPurge => {
  const instances = createInstanceStore({ db: deps.db });
  const collection = (platform: PurgeableCopyPlatform, slug: string) => deps.registry.get(platform, slug);
  const state = (platform: PurgeableCopyPlatform, slug: string): CopyPurgeState => {
    if (platform === 'calendar' && instances.get('calendar', slug)?.adapter_type === 'local') return 'only_copy';
    return typeof collection(platform, slug)?.pruneBefore === 'function' ? 'live' : 'not_live';
  };

  return {
    state,
    async purge(platform, slug, before) {
      const live = collection(platform, slug);
      if (state(platform, slug) !== 'live' || !live?.pruneBefore) {
        throw new Error(`${platform}:${slug} is not a ${platform === 'mail' ? 'live mailbox' : "provider's live calendar"}`);
      }
      // 1. The start date first: a listing running meanwhile stores nothing from before it.
      const current = instances.get(platform, slug)?.config?.sync_from;
      const from = typeof current === 'number' && current > before ? current : before;
      if (!instances.updateSyncFrom?.(platform, slug, from)) throw new Error(`${platform}:${slug} has no row`);
      // 2. The rows, as retention deletes them.
      const pruned = await live.pruneBefore(before);
      // 3. The blobs they alone held. Fail-closed: a keepset that cannot be read deletes nothing.
      const freed = [...new Set(pruned.blob_hashes_freed)];
      if (deps.blobs && freed.length > 0) {
        let keep: Set<string> | undefined;
        try { keep = new Set([...listReferencedBlobHashes(deps.db), ...listCollectionReferencedBlobHashes(deps.db)]); }
        catch { keep = undefined; }
        if (keep) {
          for (const hash of freed) {
            if (keep.has(hash)) continue;
            try { await deps.blobs.delete(hash); } catch { /* left to the orphan sweep */ }
          }
        }
      }
      return { deleted: pruned.pruned_count, bytes_freed: pruned.bytes_freed };
    },
    canKeepFrom: () => deps.restart !== undefined,
    async keepFrom(platform, slug, from) {
      if (!deps.restart || state(platform, slug) !== 'live') {
        throw new KeepFromError('not_live', `${platform}:${slug} is not a ${platform === 'mail' ? 'live mailbox' : "provider's live calendar"}`);
      }
      if (!Number.isSafeInteger(from) || from <= 0) throw new RangeError('keepFrom: from must be an epoch ms');
      let until = 0;
      await deps.restart(platform, slug, () => {
        const config = instances.get(platform, slug)?.config as Record<string, unknown> | undefined;
        const current = config?.sync_from;
        if (typeof current !== 'number' || current <= 0) {
          throw new KeepFromError('no_start_date', `${platform}:${slug} keeps every copy its window lists: there is no start date to move back`);
        }
        if (from >= current) throw new KeepFromError('not_earlier', 'Choose a date before the one the copies are kept from.');
        // A re-list not yet done keeps its own boundary: everything before it was purged too.
        const pending = isCollectionRelist(config?.relist) ? config.relist : undefined;
        until = Math.max(current, pending?.until ?? 0);
        // The re-list first: from the moment the date moves, a copy it lets in is one fetched again.
        if (!instances.updateRelist?.(platform, slug, { from, until })) throw new Error(`${platform}:${slug} has no row`);
        if (!instances.updateSyncFrom?.(platform, slug, from)) throw new Error(`${platform}:${slug} has no row`);
      });
      return { from, until };
    },
  };
};
