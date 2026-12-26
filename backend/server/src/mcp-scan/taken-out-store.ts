/** D-418 slice 2 (R4) — the servers Recued took out of the owner's AI apps, as the apps' settings had them, keys included.
 *
 *  Each is sealed under the server's vault key, to its own row.
 *
 *  ⛔ ONE GOES ONLY WHEN THE OWNER DELETES IT, NOT WHEN IT IS PUT BACK. An app can lose a server that was just put back:
 *  Claude Desktop is known to rewrite its settings file without its servers, and Gemini CLI writes back what it read when
 *  it started. Many services show a key once, so this may be the only one left. */

import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, type McpTakenOut } from '@recued/contracts';
import { decodeCiphertext, decrypt, encodeCiphertext, encrypt } from '@recued/crypto';

export type TakenOutServer = Omit<McpTakenOut, 'back'>;

export interface TakenOutStore {
  /** Keeps the text the app's settings had for a server. Returns its id. */
  save(server: Omit<TakenOutServer, 'id'>, text: string): Promise<string>;
  /** The newest first. */
  list(): TakenOutServer[];
  open(id: string): Promise<string>;
  remove(id: string): void;
}

interface Row {
  readonly id: string;
  readonly app: string;
  readonly name: string;
  readonly project: string | null;
  readonly sealed: string;
  readonly taken_at: number;
}

const boundTo = (id: string): Uint8Array => new TextEncoder().encode(`recued/v1/mcp-taken-out/${id}`);

export const createTakenOutStore = (db: Database.Database, getEncryptionKey: () => Uint8Array | null): TakenOutStore => {
  db.exec(`CREATE TABLE IF NOT EXISTS mcp_taken_out (
    id       TEXT PRIMARY KEY,
    app      TEXT NOT NULL,
    name     TEXT NOT NULL,
    project  TEXT,
    sealed   TEXT NOT NULL,
    taken_at INTEGER NOT NULL
  )`);
  const insert = db.prepare('INSERT INTO mcp_taken_out (id, app, name, project, sealed, taken_at) VALUES (@id, @app, @name, @project, @sealed, @taken_at)');
  const all = db.prepare('SELECT * FROM mcp_taken_out ORDER BY taken_at DESC, rowid DESC');
  const one = db.prepare('SELECT * FROM mcp_taken_out WHERE id = ?');
  const remove = db.prepare('DELETE FROM mcp_taken_out WHERE id = ?');
  const key = (): Uint8Array => {
    const found = getEncryptionKey();
    if (found === null) throw new RpcError('locked', 'Recued is locked, so it cannot keep or open a key now.');
    return found;
  };
  return {
    async save({ app, name, project, taken_at }, text) {
      const id = randomUUID();
      const sealed = encodeCiphertext(await encrypt(key(), new TextEncoder().encode(text), boundTo(id)));
      insert.run({ id, app, name, project: project ?? null, sealed, taken_at });
      return id;
    },
    list: () => (all.all() as Row[]).map(({ id, app, name, project, taken_at }) =>
      ({ id, app, name, taken_at, ...(project === null ? {} : { project }) })),
    async open(id) {
      const row = one.get(id) as Row | undefined;
      if (row === undefined) throw new RpcError('not_found', 'Recued no longer has this copy.');
      return new TextDecoder().decode(await decrypt(key(), decodeCiphertext(row.sealed), boundTo(id)));
    },
    remove: (id) => { remove.run(id); },
  };
};
