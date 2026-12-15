/** D-410 slice 9, piece 3 — the actions that ran on the owner's word (spec §3.4, 9; §8; §17: "Actions on the owner's
 *  word | the log; the digest, per op | the op on its pack's page | prove it, or keep it").
 *
 *  A call runs on the owner's word when a lift the owner chose on their word opened it: no proof, no tested check of
 *  theirs, stood behind it (`GatewayLiftAudit.on === 'owner_word'`). The log keeps each one on its gateway row; this
 *  ledger keeps only those, by op, so the op's row on its pack's page can say how many ran so in the last 30 days
 *  without scanning everything the server did. They are few by design: each is a place where proof needs another
 *  source (§3.4, 10). Kept 90 days; the page reads 30. */
import type Database from 'better-sqlite3';
import type { GatewayCallAudit } from '@recued/contracts';

const TABLE = 'owner_word_actions';
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

export interface OwnerWordCount {
  readonly operation_id: string;
  readonly count: number;
  readonly last_at: number;
}

export interface OwnerWordLedgerStore {
  /** Keep a call that ran on the owner's word; any other call is not kept. Best effort: never throws. */
  observe(event: Pick<GatewayCallAudit, 'outcome' | 'ingredient_id' | 'operation_id' | 'connection_name' | 'lift'>): void;
  /** The ingredient's ops that ran on the owner's word since `since`, each with how many times and when last. */
  counts(ingredient_id: string, since: number): OwnerWordCount[];
}

export const createOwnerWordLedgerStore = (
  db: Database.Database, opts: { readonly now?: () => number } = {},
): OwnerWordLedgerStore => {
  const now = opts.now ?? Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ingredient_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    connection TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ${TABLE}_op_at ON ${TABLE} (ingredient_id, operation_id, at);
  CREATE INDEX IF NOT EXISTS ${TABLE}_at ON ${TABLE} (at);`);
  const insert = db.prepare(`INSERT INTO ${TABLE} (ingredient_id, operation_id, connection, at) VALUES (?, ?, ?, ?)`);
  const prune = db.prepare(`DELETE FROM ${TABLE} WHERE at < ?`);
  const count = db.prepare(`SELECT operation_id, count(*) AS count, max(at) AS last_at FROM ${TABLE}
    WHERE ingredient_id = ? AND at >= ? GROUP BY operation_id ORDER BY operation_id`);
  return {
    observe: (event) => {
      if (event.outcome !== 'success' || event.lift === undefined || !event.lift.opened || event.lift.on !== 'owner_word') return;
      try {
        const at = now();
        insert.run(event.ingredient_id, event.operation_id, event.connection_name ?? '', at);
        prune.run(at - KEEP_MS);
      } catch { /* the ledger is a count for the page: it never breaks a dispatch */ }
    },
    counts: (ingredient_id, since) => (count.all(ingredient_id, since) as Array<{ operation_id: string; count: number; last_at: number }>)
      .map((row) => ({ operation_id: row.operation_id, count: row.count, last_at: row.last_at })),
  };
};
