/** D-403 slice 4 — the owner deletes received files from before a date.
 *
 *  The owner, 2026-11-27: *"do the purging calendar and file copies"*; asked whether a purge should also
 *  take what exists only on this server, *"Leave them out"*; then, once one check of everything that uses
 *  a file was built (`file-usage.ts`), *"commit, the do next step"*.
 *
 *  A file goes when Recued received it before the date, its original stays elsewhere
 *  (`FILE_ORIGIN_COPY`: an email's attachment, a chat app's media, a download, a watched folder's copy),
 *  and nothing uses it:
 *  - no conversation retains it (an attachment version, `file-attachment-lifecycle.ts`) and no read
 *    holds it (a lease). The table's guard checks both again at each delete, under the write lock;
 *  - nothing `file-usage.ts` finds uses it: a dish, a draft, a send not done yet, a link (an email's
 *    attachment while the email's copy is here, a contact's, a task's), a fact read from an email, an
 *    asset, a suggestion, a Records row, a recipe's template, a download link, a run waiting for the
 *    owner. ⛔ A source that cannot be read refuses the purge: a check that did not run never reads as
 *    "nothing uses it".
 *  What Recued holds the only copy of (the owner's uploads, a drop link's files, what a tool made) stays,
 *  counted apart, to be deleted one at a time in Data → Files.
 *
 *  Each file goes through the collection's quiet delete (`purgeQuietly`): its row, its storage ref and
 *  its preapproval identity, with no warehouse event, so no recipe wakes. Its bytes go when no row holds
 *  the same blob any more: a file is stored by its content, so an upload of the same bytes keeps them.
 *
 *  A mailbox's purge takes its messages' attachments the same way (`selectAttachments`): each file an
 *  email from before the date links to goes with it unless something else uses it, another email's
 *  link included. An attachment's original stays in the email, in the mailbox.
 *
 *  Not covered: a chat answer's citations (they are encrypted with the history; a cited file that is
 *  gone opens nothing), and a use that starts while the purge runs, other than the two the guard sees. */
import type Database from 'better-sqlite3';
import { FILE_ORIGIN_COPY, type InboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { collectionTableName } from '../collections/table.js';
import type { BlobStore } from './blob-store.js';
import type { FileUsage, FileUseEmail } from './file-usage.js';

/** What the purge needs of the received files' collection. */
export type ReceivedFilesTarget = Pick<InboundFileCollection, 'purgeQuietly' | 'liveCasBlobHashes' | 'totalBytes' | 'gate'>
  & { attachmentLifecycle?: { migrateMessages(): void } };

export interface ReceivedFilesPurgeDeps {
  db: Database.Database;
  /** The received files (`data.file.received`), looked up as a purge runs, never at composition. */
  files: () => ReceivedFilesTarget | undefined;
  /** Every file something besides a conversation uses. Absent ⇒ received files are not purged here. */
  usage: () => Pick<FileUsage, 'usedFileIds'> | undefined;
  /** The CAS root the files' bytes live in (`cacheBlobs`). Absent ⇒ the orphan sweep takes them later. */
  blobs?: Pick<BlobStore, 'delete'>;
}

export interface ReceivedFilesCount {
  /** Files the purge would delete, their bytes, and when the first and last were received. */
  items: number;
  bytes: number;
  oldest_at?: number;
  newest_at?: number;
  /** Files from before the date that something uses, so they stay. */
  kept: number;
  /** Files from before the date that Recued holds the only copy of. */
  only_copy: number;
}

export interface ReceivedFilesSelection extends ReceivedFilesCount {
  /** The files counted in `items`, for `purge`. */
  ids: readonly string[];
}

export class ReceivedFilesPurgeError extends Error {
  constructor(readonly code: 'not_live' | 'not_ready' | 'not_checked', message: string) {
    super(message);
    this.name = 'ReceivedFilesPurgeError';
  }
}

export interface ReceivedFilesPurge {
  /** Whether received files can be purged here: the collection is live and the check of their uses runs. */
  available(): boolean;
  /** What a purge before `before` would delete and what stays; reads every use afresh. */
  select(before: number): Promise<ReceivedFilesSelection>;
  /** The attachments of a mailbox's messages received before `before` that would go with them: those
   *  nothing else uses, those emails' own links set aside. Read before the messages are deleted. */
  selectAttachments(mailSlug: string, before: number): Promise<ReceivedFilesSelection>;
  /** Deletes the files a selection found, each only if nothing took it up since. `bytes_freed` is the
   *  bytes that left the disk: a blob another row still holds stays, and so does every blob when no
   *  blob store is composed (the orphan sweep takes them later). */
  purge(ids: readonly string[]): Promise<{ deleted: number; blocked: number; bytes_freed: number }>;
}

const ELSEWHERE: ReadonlySet<string> = new Set(Object.entries(FILE_ORIGIN_COPY)
  .filter(([, where]) => where === 'elsewhere').map(([origin]) => origin));
const BATCH = 500;

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
const hasTable = (db: Database.Database, name: string): boolean =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

export const createReceivedFilesPurge = (deps: ReceivedFilesPurgeDeps): ReceivedFilesPurge => {
  const { db } = deps;
  const table = collectionTableName('file', 'received');

  const live = (): ReceivedFilesTarget => {
    const files = deps.files();
    if (!files || typeof files.purgeQuietly !== 'function' || !hasTable(db, table)) {
      throw new ReceivedFilesPurgeError('not_live', 'Received files are not running on this server');
    }
    return files;
  };

  /** A conversation's attachments are indexed before anything is counted: an older message's are bound
   *  only on first use, and one not bound yet would read as unused. */
  const ready = (files: ReceivedFilesTarget): void => {
    files.attachmentLifecycle?.migrateMessages();
    if (hasTable(db, 'chat_turn_queue')
      && (db.prepare('PRAGMA table_info(chat_turn_queue)').all() as Array<{ name: string }>).some((c) => c.name === 'attachments_indexed')
      && db.prepare('SELECT 1 FROM chat_turn_queue WHERE attachments_indexed = 0 LIMIT 1').get()) {
      throw new ReceivedFilesPurgeError('not_ready', 'Attachment history is still being indexed. Try again shortly.');
    }
  };

  const used = async (ignore?: (email: FileUseEmail) => boolean): Promise<Set<string>> => {
    const usage = deps.usage();
    if (!usage) throw new ReceivedFilesPurgeError('not_live', 'The check of what uses a file is not running on this server');
    try { return await usage.usedFileIds(ignore ? { ignore } : undefined); } catch (err) {
      const what = err instanceof Error && err.message ? err.message : 'Could not check what uses each file';
      throw new ReceivedFilesPurgeError('not_checked', `${what}, so no file was deleted. Try again in a moment.`);
    }
  };

  /** A file's origin, its size, and whether a conversation retains it or a read holds it. Both tables
   *  come with the attachment lifecycle, which the collection makes. */
  const columns = (): string => {
    const held = [
      ...(hasTable(db, 'collection_file_attachment_versions')
        ? ['EXISTS (SELECT 1 FROM collection_file_attachment_versions v WHERE v.source_id = f.record_id)'] : []),
      ...(hasTable(db, 'collection_file_attachment_leases')
        ? ['EXISTS (SELECT 1 FROM collection_file_attachment_leases l WHERE l.source_id = f.record_id)'] : []),
    ];
    return `f.record_id, f.received_at, f.size_bytes, json_extract(f.hot_fields, '$.origin') AS origin,
      ${held.length ? held.join(' OR ') : '0'} AS held`;
  };
  type FileRow = { record_id: string; received_at: number; size_bytes: number; origin: unknown; held: number };

  /** What goes and what stays, of the files given, oldest first. */
  const sort = (rows: Iterable<FileRow>, keep: ReadonlySet<string>): ReceivedFilesSelection => {
    const ids: string[] = [];
    let bytes = 0; let kept = 0; let only_copy = 0;
    let oldest: number | undefined; let newest: number | undefined;
    for (const row of rows) {
      if (typeof row.origin !== 'string' || !ELSEWHERE.has(row.origin)) { only_copy++; continue; }
      if (row.held || keep.has(row.record_id)) { kept++; continue; }
      ids.push(row.record_id);
      bytes += row.size_bytes;
      oldest = oldest === undefined ? row.received_at : Math.min(oldest, row.received_at);
      newest = newest === undefined ? row.received_at : Math.max(newest, row.received_at);
    }
    return { ids, items: ids.length, bytes, kept, only_copy,
      ...(oldest !== undefined ? { oldest_at: oldest } : {}), ...(newest !== undefined ? { newest_at: newest } : {}) };
  };

  return {
    available() {
      try { live(); } catch { return false; }
      return deps.usage() !== undefined;
    },

    async select(cutoff) {
      const files = live();
      ready(files);
      const keep = await used();
      return sort(db.prepare(`SELECT ${columns()} FROM ${table} f WHERE f.received_at < ? ORDER BY f.received_at, f.record_id`)
        .iterate(cutoff) as IterableIterator<FileRow>, keep);
    },

    async selectAttachments(mailSlug, cutoff) {
      const files = live();
      ready(files);
      const mail = collectionTableName('mail', mailSlug);
      if (!hasTable(db, mail) || !hasTable(db, 'link')) return { ids: [], items: 0, bytes: 0, kept: 0, only_copy: 0 };
      // The emails the purge deletes are the mailbox's from before the date (`pruneBefore`): their own links
      // do not keep their attachments. Any other use does: another email's link, a dish, a draft, a send.
      const keep = await used((email) => email.table === mail && email.received_at < cutoff);
      return sort(db.prepare(`SELECT ${columns()} FROM ${table} f WHERE f.record_id IN (SELECT l.to_id FROM link l
        JOIN ${mail} m ON m.record_id = l.from_id WHERE l.from_collection = 'mail' AND l.to_collection = 'file' AND m.received_at < ?)
        ORDER BY f.received_at, f.record_id`).iterate(cutoff) as IterableIterator<FileRow>, keep);
    },

    async purge(ids) {
      const files = live();
      ready(files);
      let deleted = 0; let blocked = 0;
      // Each blob the deleted rows held, with its size.
      const freed = new Map<string, number>();
      try {
        for (let at = 0; at < ids.length; at += BATCH) {
          for (const id of ids.slice(at, at + BATCH)) {
            const gone = files.purgeQuietly(id);
            if (!gone) { blocked++; continue; }
            deleted++;
            if (gone.blob_hash) freed.set(gone.blob_hash, Math.max(freed.get(gone.blob_hash) ?? 0, gone.size_bytes));
          }
          await yieldToLoop();
        }
      } finally {
        // Each delete moved the gate by its row; the files' own total settles it.
        files.gate.setUsed(files.totalBytes());
      }
      // The bytes no row holds any more. Fail-closed: a keepset that cannot be read deletes none, and the
      // orphan sweep takes them later.
      let bytesFreed = 0;
      if (deps.blobs && freed.size > 0) {
        let keep: Set<string> | undefined;
        try { keep = files.liveCasBlobHashes(); } catch { keep = undefined; }
        if (keep) {
          for (const [hash, size] of freed) {
            if (keep.has(hash)) continue;
            try { await deps.blobs.delete(hash); bytesFreed += size; } catch { /* left to the orphan sweep */ }
          }
        }
      }
      return { deleted, blocked, bytes_freed: bytesFreed };
    },
  };
};
