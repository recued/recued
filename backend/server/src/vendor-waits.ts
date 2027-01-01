/** D-437 §4.7 — what a vendor said about being called, kept for the connection: until when it asked to be left alone, and how
 *  much of its day is left. Whatever Recued reads by itself keeps to it: an import, and its copy of a CRM.
 *  ⛔ The owner's own clicks don't wait. */
import type { CallsLeft } from '@recued/ingredients';
import type Database from 'better-sqlite3';

const MINUTE_MS = 60_000, LONGEST_GUESS_MS = 60 * MINUTE_MS;
/** What stays for the owner's other programs is a fifth of a day's calls, and no more than this. */
const LEFT_TO_OTHERS = 1000;

/** A reader with a loop of its own waits this long where it stands. A longer wait ends its reading, and is kept here. */
export const WAITED_OUT_MS = 10_000;

export interface VendorWaits {
  /** `ms`: what the vendor said. Without it: a minute, then two, up to an hour. */
  put(connections: readonly string[], ms: number | undefined): void;
  /** When the last of these ends, or undefined when none of them waits. */
  until(connections: readonly string[]): number | undefined;
  /** It answered: the next guess is a minute again. ⛔ A wait that still runs stays: another call was told to. */
  answered(connections: readonly string[]): void;
  /** The owner said "Try now", or removed the connection. */
  clear(connections: readonly string[]): void;
  /** What its last answer said of the day. In memory only: the next one says it again. */
  noteCalls(connection: string, calls: CallsLeft): void;
  /** The first of these whose day is so far used up that the rest is for others. */
  nearlyUsedUp(connections: readonly string[]): string | undefined;
}

const prepared = (db: Database.Database) => {
  db.exec('CREATE TABLE IF NOT EXISTS vendor_waits (connection TEXT PRIMARY KEY, not_before INTEGER NOT NULL, guesses INTEGER NOT NULL) WITHOUT ROWID');
  return {
    read: db.prepare('SELECT not_before, guesses FROM vendor_waits WHERE connection = ?'),
    write: db.prepare('INSERT OR REPLACE INTO vendor_waits (connection, not_before, guesses) VALUES (?, ?, ?)'),
    ended: db.prepare('DELETE FROM vendor_waits WHERE connection = ? AND not_before <= ?'),
    drop: db.prepare('DELETE FROM vendor_waits WHERE connection = ?'),
    calls: new Map<string, CallsLeft>(),
  };
};
const kept = new WeakMap<Database.Database, ReturnType<typeof prepared>>();

export const vendorWaits = (db: Database.Database, now: () => number = Date.now): VendorWaits => {
  let own = kept.get(db);
  if (own === undefined) kept.set(db, own = prepared(db));
  const { read, write, ended, drop, calls } = own;
  const get = (connection: string) => read.get(connection) as { not_before: number; guesses: number } | undefined;
  return {
    put(connections, ms) {
      for (const connection of connections) {
        const { not_before, guesses } = get(connection) ?? { not_before: 0, guesses: 0 };
        const wait = ms ?? Math.min(MINUTE_MS * 2 ** guesses, LONGEST_GUESS_MS);
        write.run(connection, Math.max(not_before, now() + wait), ms === undefined ? guesses + 1 : guesses);
      }
    },
    until(connections) {
      const latest = Math.max(0, ...connections.map((connection) => get(connection)?.not_before ?? 0));
      return latest > 0 && latest > now() ? latest : undefined;
    },
    answered(connections) { for (const connection of connections) ended.run(connection, now()); },
    clear(connections) {
      for (const connection of connections) { drop.run(connection); calls.delete(connection); }
    },
    noteCalls(connection, left) { calls.set(connection, left); },
    nearlyUsedUp: (connections) => connections.find((connection) => {
      const day = calls.get(connection);
      return day !== undefined && day.left < Math.min(day.of / 5, LEFT_TO_OTHERS);
    }),
  };
};
