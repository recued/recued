/** D-403 slice 3 — compacting the database file, a command run with the server stopped.
 *
 *  The owner, 2026-11-27: *"as a command, because restart has a problem it is conflicting with
 *  update"*. A purge frees pages inside the file, which SQLite fills before the file grows again
 *  (ruling 6); only compacting gives that space back to the disk.
 *
 *  - **Refused while a server holds this realm**, and while an update holds the install. The caller
 *    takes a hold for the whole run (`hold`: the install's update lease, which a server's boot and an
 *    update both refuse to start under), so neither can begin underneath it.
 *  - **`VACUUM INTO` through the keyed connection** (`copyDatabaseForSnapshot`, as an update's
 *    snapshot is made), so the copy keeps the realm's cipher and key. The realm's
 *    `temp_store = MEMORY` stays: an encrypted realm must never spill plaintext to a temp file.
 *  - **Verified before it replaces anything:** the copy opens with the realm's key, passes
 *    `quick_check`, holds the same schema, and every table the same number of rows.
 *  - **Swapped without a gap:** the original gets a second name (a hard link), then the copy is
 *    renamed over the database, so there is never a moment with no file at its path (a server
 *    starting then would create an empty one). The swapped file is opened and checked again; on any
 *    failure the original is renamed back. Only then is the original's second name removed, or kept
 *    with `keepOld`.
 *
 *  Nothing here deletes data: the copy holds every row the original held. */
import type Database from 'better-sqlite3';
import { existsSync, linkSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { fsyncDir } from '../durable-fs.js';
import { copyDatabaseForSnapshot } from '../open-database.js';

const MiB = 1024 * 1024;
/** Room kept on top of the copy's own size while it is written. */
export const COMPACT_DISK_SLACK_BYTES = 256 * MiB;

export type CompactRefusal = 'no_database' | 'server_running' | 'update_running' | 'not_enough_disk' | 'database_open' | 'verify_failed';

export class CompactRefusedError extends Error {
  constructor(readonly code: CompactRefusal, message: string) {
    super(message);
    this.name = 'CompactRefusedError';
  }
}

export interface CompactDatabaseDeps {
  dbPath: string;
  /** The live server holding this realm, if any (`liveServerHolding`). */
  serverHolding: () => { pid: number } | null;
  /** Hold off updates and server starts for the run; returns the release. Throws (a refusal the
   *  caller words) when an update or another compaction holds the install. */
  hold: () => () => void;
  /** Open the realm as the server does (`openApplicationDatabase`). */
  open: (dbPath: string) => Promise<Database.Database>;
  /** The realm's key, or null for a plaintext realm (`resolveDatabaseKeyFromServerFiles`). */
  resolveKey: () => Promise<Uint8Array | null>;
  /** Open a copy with an explicit key, read-only (`openDatabase(path, { databaseKey, readonly })`). */
  openWithKey: (path: string, key: Uint8Array | null) => Promise<Database.Database>;
  /** Free bytes on the volume, or null when it cannot be measured (`osFreeBytes`). */
  freeBytes: (dir: string) => number | null;
  /** Keep the original beside the database as `<db>.before-compact`. */
  keepOld?: boolean;
  log?: (line: string) => void;
}

export interface CompactDatabaseResult {
  /** False when there was too little free space inside the file to be worth a copy. */
  compacted: boolean;
  /** The file's size before, and after (the same when nothing was done). */
  before_bytes: number;
  after_bytes: number;
  /** The space inside the file that deletes had freed. */
  free_bytes: number;
  /** Where the original was kept, with `keepOld`. */
  kept_old?: string;
}

/** The copy beside the database while it is written and checked. */
export const compactingPath = (dbPath: string): string => `${dbPath}.compacting`;
/** The original's second name during the swap, and after it with `keepOld`. */
export const beforeCompactPath = (dbPath: string): string => `${dbPath}.before-compact`;

/** Less free space inside the file than this is not worth a copy of the whole database. */
const worthCompacting = (fileBytes: number, freeBytes: number): boolean => freeBytes >= Math.max(MiB, fileBytes / 100);

const fileSize = (path: string): number => { try { return statSync(path).size; } catch { return 0; } };
const removeIfPresent = (path: string): void => { try { unlinkSync(path); } catch { /* absent */ } };

/** Every table's row count, by name, and the schema, as one comparable shape. */
const census = (db: Database.Database): { schema: string; rows: Record<string, number> } => {
  const entries = db.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all() as Array<{ type: string; name: string; sql: string | null }>;
  const rows: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.type !== 'table') continue;
    // A virtual table's shadow tables are counted on their own; the virtual table itself reads them.
    if (entry.sql?.startsWith('CREATE VIRTUAL TABLE')) continue;
    rows[entry.name] = (db.prepare(`SELECT count(*) AS n FROM "${entry.name.replace(/"/gu, '""')}"`).get() as { n: number }).n;
  }
  return { schema: JSON.stringify(entries), rows };
};

/** The copy opens with the realm's key, and holds what the original held. `full`: it also passes
 *  `quick_check` and every table has the original's row count; otherwise (the swapped file, the
 *  same bytes just checked) only that it opens and has the original's schema. */
const verifyCopy = async (deps: CompactDatabaseDeps, path: string, key: Uint8Array | null,
  expected: ReturnType<typeof census>, full: boolean): Promise<void> => {
  let copy: Database.Database | undefined;
  try {
    copy = await deps.openWithKey(path, key);
    if (full) {
      const check = String(copy.pragma('quick_check', { simple: true }));
      if (check !== 'ok') throw new Error(`quick_check said: ${check}`);
      const found = census(copy);
      if (found.schema !== expected.schema) throw new Error('its schema differs from the original\'s');
      for (const [table, n] of Object.entries(expected.rows)) {
        if (found.rows[table] !== n) throw new Error(`${table} holds ${String(found.rows[table])} rows, the original ${String(n)}`);
      }
    } else {
      const schema = JSON.stringify(copy.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master
        WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all());
      if (schema !== expected.schema) throw new Error('the swapped file\'s schema differs from the original\'s');
    }
  } catch (error) {
    throw new CompactRefusedError('verify_failed',
      `The compacted copy did not check out (${error instanceof Error ? error.message : String(error)}). The database was not changed.`);
  } finally {
    try { copy?.close(); } catch { /* best effort */ }
  }
};

export const compactDatabase = async (deps: CompactDatabaseDeps): Promise<CompactDatabaseResult> => {
  const { dbPath } = deps;
  const log = deps.log ?? (() => {});
  if (!existsSync(dbPath)) throw new CompactRefusedError('no_database', `There is no database at ${dbPath}.`);
  const refuseIfServing = (): void => {
    const holder = deps.serverHolding();
    if (holder) {
      throw new CompactRefusedError('server_running',
        `The server is running on this database (pid ${String(holder.pid)}). Stop it first with \`recued stop\`, then compact.`);
    }
  };
  refuseIfServing();
  const release = deps.hold();
  try {
    // Held now: a server cannot start. One may have started before the hold was taken.
    refuseIfServing();
    // A copy a killed run left behind is not ours to trust: it is written again.
    removeIfPresent(compactingPath(dbPath));
    const key = await deps.resolveKey();
    const db = await deps.open(dbPath);
    let open = true;
    const close = (): void => { if (open) { open = false; db.close(); } };
    try {
      const pageSize = Number(db.pragma('page_size', { simple: true }));
      const fileBytes = Number(db.pragma('page_count', { simple: true })) * pageSize;
      const freeBytes = Number(db.pragma('freelist_count', { simple: true })) * pageSize;
      if (!worthCompacting(fileBytes, freeBytes)) {
        log(`Nothing to give back: the database is ${String(fileBytes)} bytes, ${String(freeBytes)} of them free inside it.`);
        return { compacted: false, before_bytes: fileBytes, after_bytes: fileBytes, free_bytes: freeBytes };
      }
      const copyBytes = fileBytes - freeBytes;
      const diskFree = deps.freeBytes(dirname(dbPath));
      if (diskFree !== null && diskFree < copyBytes + COMPACT_DISK_SLACK_BYTES) {
        throw new CompactRefusedError('not_enough_disk',
          `Compacting writes a copy of about ${String(Math.ceil(copyBytes / MiB))} MB beside the database, and the disk has `
          + `${String(Math.floor(diskFree / MiB))} MB free. Free some space first (Settings → Server → Storage deletes older items).`);
      }
      // Fold the write-ahead log in, so the copy and the census read one settled file.
      db.pragma('wal_checkpoint(TRUNCATE)');
      const expected = census(db);
      log(`Writing a compacted copy (about ${String(Math.ceil(copyBytes / MiB))} MB)…`);
      await copyDatabaseForSnapshot(db, compactingPath(dbPath));
      close();
      // The last connection closed: SQLite has folded and removed its log. One still here means
      // something else has the database open, and a file swapped under it would be torn.
      const wal = `${dbPath}-wal`;
      if (fileSize(wal) > 0) {
        throw new CompactRefusedError('database_open',
          'Something else still has the database open (its write-ahead log is not empty). Stop it, then compact again.');
      }
      removeIfPresent(wal);
      removeIfPresent(`${dbPath}-shm`);
      await verifyCopy(deps, compactingPath(dbPath), key, expected, true);
      log('The copy checks out; swapping it in…');

      const aside = beforeCompactPath(dbPath);
      removeIfPresent(aside);
      linkSync(dbPath, aside);
      try {
        renameSync(compactingPath(dbPath), dbPath);
        fsyncDir(dirname(dbPath));
        await verifyCopy(deps, dbPath, key, expected, false);
      } catch (error) {
        // The original is still whole under its second name: put it back.
        renameSync(aside, dbPath);
        fsyncDir(dirname(dbPath));
        removeIfPresent(`${dbPath}-wal`);
        removeIfPresent(`${dbPath}-shm`);
        throw error;
      }
      const afterBytes = fileSize(dbPath);
      if (!deps.keepOld) removeIfPresent(aside);
      return { compacted: true, before_bytes: fileBytes, after_bytes: afterBytes, free_bytes: freeBytes,
        ...(deps.keepOld ? { kept_old: aside } : {}) };
    } finally {
      close();
      removeIfPresent(compactingPath(dbPath));
    }
  } finally {
    release();
  }
};
