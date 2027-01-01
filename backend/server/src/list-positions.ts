/** D-437 §4.1 — the places in vendors' lists that runs gave out (a step's `next_position`), each under a random name.
 *
 *  ⛔ A recipe, an app and an AI only ever have the name. What it stands for can be an address that is called with the owner's
 *  sign-in, so nobody may write one, and a name opens only for the list it came from: the same operation, connection and
 *  arguments. It lasts a day, or as long as the import that holds it. */
import { randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ListPositionHost, ListPositionOf } from '@recued/engine';

const DAY_MS = 86_400_000;

export interface ListPositions extends ListPositionHost {
  /** What a name stands for, to tell a list that does not move on. */
  placeOf(name: string): string | undefined;
  /** Keep this name for as long as `holder` lives, in place of any other it held. */
  hold(name: string, holder: string): void;
  release(holder: string): void;
}

const refused = (message: string): Error => Object.assign(new Error(message), { code: 'BAD_INPUT' });
const listKey = (of: ListPositionOf): string => JSON.stringify([of.slug, of.operation, of.connection_name, of.args_hash ?? null]);

const kept = new WeakMap<Database.Database, ListPositions>();

export const listPositions = (db: Database.Database, now: () => number = Date.now): ListPositions => {
  const existing = kept.get(db);
  if (existing !== undefined) return existing;
  db.exec(`CREATE TABLE IF NOT EXISTS list_positions (
    name TEXT PRIMARY KEY, place TEXT NOT NULL, list TEXT NOT NULL, kept_at INTEGER NOT NULL, holder TEXT
  );
  CREATE INDEX IF NOT EXISTS list_positions_kept_at ON list_positions (kept_at) WHERE holder IS NULL;
  CREATE INDEX IF NOT EXISTS list_positions_holder ON list_positions (holder) WHERE holder IS NOT NULL;`);
  const read = db.prepare('SELECT place, list, kept_at, holder FROM list_positions WHERE name = ?');
  const write = db.prepare('INSERT INTO list_positions (name, place, list, kept_at) VALUES (?, ?, ?, ?)');
  const drop = db.prepare('DELETE FROM list_positions WHERE holder IS NULL AND kept_at <= ?');
  const hold = db.prepare('UPDATE list_positions SET holder = ? WHERE name = ?');
  const letGo = db.prepare('DELETE FROM list_positions WHERE holder = ? AND name <> ?');
  const find = (name: string) => {
    const row = read.get(name) as { place: string; list: string; kept_at: number; holder: string | null } | undefined;
    return row !== undefined && (row.holder !== null || row.kept_at > now() - DAY_MS) ? row : undefined;
  };
  const store: ListPositions = {
    keep(place, of) {
      const name = `list_${randomBytes(18).toString('base64url')}`;
      const at = now();
      drop.run(at - DAY_MS);
      write.run(name, place, listKey(of), at);
      return name;
    },
    open(name, of) {
      const row = find(name);
      if (row === undefined) {
        throw refused('This place in the list is unknown, or older than a day. Start from the beginning of the list. Nothing ran.');
      }
      if (row.list !== listKey(of)) {
        throw refused('This place belongs to another list, or to the same one asked for in another way. Start from the beginning of the list. Nothing ran.');
      }
      return row.place;
    },
    placeOf: (name) => find(name)?.place,
    hold: db.transaction((name: string, holder: string) => {
      hold.run(holder, name);
      letGo.run(holder, name);
    }),
    release: (holder) => { letGo.run(holder, ''); },
  };
  kept.set(db, store);
  return store;
};
