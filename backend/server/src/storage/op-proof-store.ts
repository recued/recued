/** D-410 slice 9, part 2 — each op's proof (§3.4, 10; §3.6): the last test of its declaration against a record, and
 *  whether it was withdrawn since.
 *
 *  One row per op, the latest test: a test run again replaces it, whether it proves or not, so an op is proven only by
 *  its newest test. A payout that reads back different from what was checked withdraws it (§3.6: "the op's proof is
 *  withdrawn until its test passes again"); the row keeps why and when, for the pack's page. It keeps what each wrong
 *  call was refused for, never what the owner said they saw (the payee and the amount), which the test needs only
 *  while it runs. */
import type Database from 'better-sqlite3';
import type { OpTermProofResult, StoredOpProof } from '@recued/contracts';

const TABLE = 'op_proofs';

export interface OpProofStore {
  /** Keep a test's outcome, replacing any earlier one for the op. */
  keep(proof: Omit<StoredOpProof, 'withdrawn_at' | 'withdrawn_because'>): StoredOpProof;
  /** The op's latest test, if it had one. */
  get(ingredient_id: string, operation_id: string): StoredOpProof | undefined;
  /** Every op of an ingredient that was tested. */
  forIngredient(ingredient_id: string): StoredOpProof[];
  /** Withdraw a proof that stands: false when there was none. */
  withdraw(ingredient_id: string, operation_id: string, because: string): boolean;
}

interface Row {
  ingredient_id: string; operation_id: string; terms_hash: string; proven: number; at: number; connection: string;
  record_id: string; results: string; withdrawn_at: number | null; withdrawn_because: string | null;
}

const proofOf = (row: Row): StoredOpProof => {
  let results: OpTermProofResult[] = [];
  try {
    const parsed = JSON.parse(row.results) as unknown;
    if (Array.isArray(parsed)) results = parsed as OpTermProofResult[];
  } catch { /* a row whose results cannot be read still says whether it proved */ }
  return {
    ingredient_id: row.ingredient_id, operation_id: row.operation_id, terms_hash: row.terms_hash, proven: row.proven === 1,
    at: row.at, connection: row.connection, record_id: row.record_id, results,
    ...(row.withdrawn_at !== null ? { withdrawn_at: row.withdrawn_at } : {}),
    ...(row.withdrawn_because !== null ? { withdrawn_because: row.withdrawn_because } : {}),
  };
};

export const createOpProofStore = (db: Database.Database, options: { readonly now?: () => number } = {}): OpProofStore => {
  const now = options.now ?? Date.now;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      ingredient_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      terms_hash TEXT NOT NULL,
      proven INTEGER NOT NULL,
      at INTEGER NOT NULL,
      connection TEXT NOT NULL,
      record_id TEXT NOT NULL,
      results TEXT NOT NULL,
      withdrawn_at INTEGER,
      withdrawn_because TEXT,
      PRIMARY KEY (ingredient_id, operation_id)
    );
  `);
  const upsert = db.prepare(`INSERT INTO ${TABLE} (ingredient_id, operation_id, terms_hash, proven, at, connection, record_id,
    results, withdrawn_at, withdrawn_because) VALUES (@ingredient_id, @operation_id, @terms_hash, @proven, @at, @connection,
    @record_id, @results, NULL, NULL)
    ON CONFLICT (ingredient_id, operation_id) DO UPDATE SET terms_hash = excluded.terms_hash, proven = excluded.proven,
    at = excluded.at, connection = excluded.connection, record_id = excluded.record_id, results = excluded.results,
    withdrawn_at = NULL, withdrawn_because = NULL`);
  const byOp = db.prepare(`SELECT * FROM ${TABLE} WHERE ingredient_id = ? AND operation_id = ?`);
  const byIngredient = db.prepare(`SELECT * FROM ${TABLE} WHERE ingredient_id = ? ORDER BY operation_id`);
  const withdraw = db.prepare(`UPDATE ${TABLE} SET withdrawn_at = ?, withdrawn_because = ? WHERE ingredient_id = ?
    AND operation_id = ? AND proven = 1 AND withdrawn_at IS NULL`);
  return {
    keep: (proof) => {
      upsert.run({
        ingredient_id: proof.ingredient_id, operation_id: proof.operation_id, terms_hash: proof.terms_hash,
        proven: proof.proven ? 1 : 0, at: proof.at, connection: proof.connection, record_id: proof.record_id,
        results: JSON.stringify(proof.results),
      });
      return proofOf(byOp.get(proof.ingredient_id, proof.operation_id) as Row);
    },
    get: (ingredient_id, operation_id) => {
      const row = byOp.get(ingredient_id, operation_id) as Row | undefined;
      return row === undefined ? undefined : proofOf(row);
    },
    forIngredient: (ingredient_id) => (byIngredient.all(ingredient_id) as Row[]).map(proofOf),
    withdraw: (ingredient_id, operation_id, because) => withdraw.run(now(), because, ingredient_id, operation_id).changes > 0,
  };
};

/** D-410 slice 9, part 2 — a payout that read back different from what was checked withdraws its op's proof (§3.6: "the
 *  mapping or the vendor has changed"), until its test passes again, so no lift on evidence holds for it meanwhile. A
 *  listener for the ledger of payouts (`PayoutLedgerStore.onRecorded`): the ledger keeps the payout either way. */
export const withdrawProofOnDiffers = (proofs: Pick<OpProofStore, 'withdraw'>) =>
  (entry: { readonly status: string; readonly catalog_slug: string; readonly operation_id: string; readonly term: string }): void => {
    if (entry.status !== 'differs') return;
    try {
      proofs.withdraw(entry.catalog_slug, entry.operation_id,
        `a ${entry.term === 'refund' ? 'refund' : 'payout'} read back different from what was checked`);
    } catch { /* the payout is kept either way; the next one that differs withdraws it */ }
  };
