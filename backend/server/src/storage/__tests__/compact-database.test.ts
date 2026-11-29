/** D-403 slice 3 — compacting the database with the server stopped (`../compact-database.ts`).
 *
 *  Over real files in a temporary folder, through the server's own `openDatabase`: a plaintext realm
 *  and an encrypted one, whose compacted file must stay encrypted under the same key. */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openDatabase } from '../../open-database.js';
import {
  beforeCompactPath,
  compactDatabase,
  compactingPath,
  CompactRefusedError,
  type CompactDatabaseDeps,
} from '../compact-database.js';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const SECRET = 'a private note only the owner should read';
/** A file's bytes as one comparable value: `toEqual` on megabytes of Buffer takes a minute. */
const digest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** A realm with a few thousand rows, most of them then deleted: the file keeps their pages. */
const realm = async (key: Uint8Array | null): Promise<string> => {
  const dir = mkdtempSync(join(tmpdir(), 'recued-compact-'));
  dirs.push(dir);
  const path = join(dir, 'recued-server.db');
  const db = await openDatabase(path, { databaseKey: key, writeLockWarning: false });
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT); CREATE INDEX notes_body ON notes (body)');
  const insert = db.prepare('INSERT INTO notes (body) VALUES (?)');
  db.transaction(() => { for (let i = 0; i < 4000; i++) insert.run(`${SECRET} #${String(i)} ${'x'.repeat(900)}`); })();
  db.exec('DELETE FROM notes WHERE id > 200');
  db.close();
  return path;
};

const deps = (path: string, key: Uint8Array | null, over: Partial<CompactDatabaseDeps> = {}) => {
  const released = vi.fn();
  const hold = vi.fn(() => released);
  const d: CompactDatabaseDeps = {
    dbPath: path,
    serverHolding: () => null,
    hold,
    open: (p) => openDatabase(p, { databaseKey: key, writeLockWarning: false }),
    resolveKey: async () => key,
    openWithKey: (p, k) => openDatabase(p, { databaseKey: k, readonly: true, writeLockWarning: false }),
    freeBytes: () => 100 * 1024 ** 3,
    ...over,
  };
  return { d, hold, released };
};

const rows = async (path: string, key: Uint8Array | null): Promise<number> => {
  const db: Database.Database = await openDatabase(path, { databaseKey: key, readonly: true, writeLockWarning: false });
  try { return (db.prepare('SELECT count(*) AS n FROM notes').get() as { n: number }).n; } finally { db.close(); }
};

describe('compactDatabase', () => {
  it('gives the freed pages back to the disk and keeps every row, holding the install for the whole run', async () => {
    const path = await realm(null);
    const before = statSync(path).size;
    const { d, hold, released } = deps(path, null);
    const result = await compactDatabase(d);
    expect(result.compacted).toBe(true);
    expect(result.before_bytes).toBe(before);
    expect(result.after_bytes).toBeLessThan(before / 4);
    expect(statSync(path).size).toBe(result.after_bytes);
    expect(await rows(path, null)).toBe(200);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
    // Nothing left beside it: no copy, no second name.
    expect(readdirSync(join(path, '..')).filter((name) => name !== 'recued-server.db' && !name.endsWith('-wal') && !name.endsWith('-shm'))).toEqual([]);
  });

  it('⛔ an encrypted realm\'s compacted file stays encrypted under the same key, and no plaintext lands beside it', async () => {
    const key = new Uint8Array(32).fill(41);
    const path = await realm(key);
    const result = await compactDatabase(deps(path, key).d);
    expect(result.compacted).toBe(true);
    expect(readFileSync(path).includes(Buffer.from(SECRET))).toBe(false);
    for (const name of readdirSync(join(path, '..'))) {
      expect(readFileSync(join(path, '..', name)).includes(Buffer.from(SECRET)), name).toBe(false);
    }
    expect(await rows(path, key)).toBe(200);
    // Without the key it is not a database at all.
    await expect(rows(path, null)).rejects.toThrow();
  });

  it('does nothing when too little is free inside the file to be worth a copy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-compact-')); dirs.push(dir);
    const path = join(dir, 'recued-server.db');
    const db = await openDatabase(path, { databaseKey: null, writeLockWarning: false });
    db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes (body) VALUES ('one')");
    db.close();
    const before = digest(path);
    const result = await compactDatabase(deps(path, null).d);
    expect(result).toMatchObject({ compacted: false, before_bytes: result.after_bytes });
    expect(digest(path)).toBe(before);
  });

  it('refuses while a server holds the realm, before taking the hold', async () => {
    const path = await realm(null);
    const { d, hold } = deps(path, null, { serverHolding: () => ({ pid: 4242 }) });
    await expect(compactDatabase(d)).rejects.toMatchObject({ code: 'server_running', message: expect.stringContaining('pid 4242') });
    expect(hold).not.toHaveBeenCalled();
  });

  it('refuses when a server started before the hold was taken, and releases the hold', async () => {
    const path = await realm(null);
    let calls = 0;
    const { d, released } = deps(path, null, { serverHolding: () => (++calls > 1 ? { pid: 7 } : null) });
    await expect(compactDatabase(d)).rejects.toMatchObject({ code: 'server_running' });
    expect(released).toHaveBeenCalledTimes(1);
  });

  it('refuses without the room for the copy, leaving the database as it was', async () => {
    const path = await realm(null);
    const before = digest(path);
    const { d, released } = deps(path, null, { freeBytes: () => 1024 });
    await expect(compactDatabase(d)).rejects.toMatchObject({ code: 'not_enough_disk' });
    expect(digest(path)).toBe(before);
    expect(released).toHaveBeenCalledTimes(1);
  });

  it('⛔ a copy that does not check out is never swapped in: the original stays, and the copy is removed', async () => {
    const path = await realm(null);
    const before = await rows(path, null);
    // The copy is read back as a database holding something else.
    const decoy = join(path, '..', 'decoy.db');
    const other = await openDatabase(decoy, { databaseKey: null, writeLockWarning: false });
    other.exec('CREATE TABLE elsewhere (x)'); other.close();
    const { d } = deps(path, null, {
      openWithKey: (p, k) => openDatabase(p === compactingPath(path) ? decoy : p, { databaseKey: k, readonly: true, writeLockWarning: false }),
    });
    await expect(compactDatabase(d)).rejects.toMatchObject({ code: 'verify_failed' });
    expect(await rows(path, null)).toBe(before);
    expect(existsSync(compactingPath(path))).toBe(false);
    expect(existsSync(beforeCompactPath(path))).toBe(false);
  });

  it('⛔ a swapped file that does not open puts the original back', async () => {
    const path = await realm(null);
    const originalSize = statSync(path).size;
    let opens = 0;
    const { d } = deps(path, null, {
      // The copy checks out; the file at the database's path after the swap does not.
      openWithKey: async (p, k) => {
        opens += 1;
        if (opens === 2) throw new Error('cannot open');
        return openDatabase(p, { databaseKey: k, readonly: true, writeLockWarning: false });
      },
    });
    await expect(compactDatabase(d)).rejects.toBeInstanceOf(CompactRefusedError);
    expect(statSync(path).size).toBe(originalSize);
    expect(await rows(path, null)).toBe(200);
    expect(existsSync(beforeCompactPath(path))).toBe(false);
  });

  it('keeps the original beside it when asked', async () => {
    const path = await realm(null);
    const before = statSync(path).size;
    const result = await compactDatabase(deps(path, null, { keepOld: true }).d);
    expect(result.kept_old).toBe(beforeCompactPath(path));
    expect(statSync(beforeCompactPath(path)).size).toBe(before);
    expect(await rows(path, null)).toBe(200);
  });

  it('refuses a path with no database, rather than creating one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-compact-')); dirs.push(dir);
    const path = join(dir, 'recued-server.db');
    await expect(compactDatabase(deps(path, null).d)).rejects.toMatchObject({ code: 'no_database' });
    expect(existsSync(path)).toBe(false);
  });
});
