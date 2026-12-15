/** D-410 ruling 16, part 3 — each of the owner's own checks' test (spec §3.8; §3.4, 10): the latest, proven or not,
 *  for the definition it tried, and whether a payout that read back different withdrew it since.
 *
 *  One row per check: a test run again replaces it, so a check vouches only by its newest test. A payout of the op
 *  that reads back different from what was checked withdraws every check's test on that op, as it withdraws the op's
 *  own proof (§3.6: "the mapping or the vendor has changed"), until each is tested again. It keeps what each wrong
 *  call did, and the piece of evidence the example used by its id, never the example's values. */
import type Database from 'better-sqlite3';
import type { OwnerCheckTestResult, StoredOwnerCheckTest } from '@recued/contracts';

const TABLE = 'owner_check_tests';

export interface OwnerCheckTestStore {
  /** Keep a test's outcome, replacing the check's earlier one. */
  keep(test: Omit<StoredOwnerCheckTest, 'withdrawn_at' | 'withdrawn_because'>): StoredOwnerCheckTest;
  get(ingredient_id: string, operation_id: string, check_id: string): StoredOwnerCheckTest | undefined;
  forIngredient(ingredient_id: string): StoredOwnerCheckTest[];
  /** Withdraw every proven test of an op's checks that stands, and (part 5c-3) a test ask still waiting for answers, which
   *  would otherwise prove the check when they come: how many it withdrew. */
  withdrawForOp(ingredient_id: string, operation_id: string, because: string): number;
  /** A check removed takes its test with it. */
  forget(ingredient_id: string, operation_id: string, check_id: string): void;
}

interface Row {
  ingredient_id: string; operation_id: string; check_id: string; definition_hash: string; proven: number; at: number;
  evidence_id: string | null; result: string; withdrawn_at: number | null; withdrawn_because: string | null;
}

const testOf = (row: Row): StoredOwnerCheckTest => {
  let result: OwnerCheckTestResult = { proven: false, tried: [], cannot: ['its result could not be read'] };
  try {
    const parsed = JSON.parse(row.result) as unknown;
    if (parsed !== null && typeof parsed === 'object') result = parsed as OwnerCheckTestResult;
  } catch { /* a row whose result cannot be read still says whether it proved */ }
  return {
    ingredient_id: row.ingredient_id, operation_id: row.operation_id, check_id: row.check_id,
    definition_hash: row.definition_hash, proven: row.proven === 1, at: row.at, result,
    ...(row.evidence_id !== null ? { evidence_id: row.evidence_id } : {}),
    ...(row.withdrawn_at !== null ? { withdrawn_at: row.withdrawn_at } : {}),
    ...(row.withdrawn_because !== null ? { withdrawn_because: row.withdrawn_because } : {}),
  };
};

export const createOwnerCheckTestStore = (
  db: Database.Database, options: { readonly now?: () => number } = {},
): OwnerCheckTestStore => {
  const now = options.now ?? Date.now;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      ingredient_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      check_id TEXT NOT NULL,
      definition_hash TEXT NOT NULL,
      proven INTEGER NOT NULL,
      at INTEGER NOT NULL,
      evidence_id TEXT,
      result TEXT NOT NULL,
      withdrawn_at INTEGER,
      withdrawn_because TEXT,
      PRIMARY KEY (ingredient_id, operation_id, check_id)
    );
  `);
  const upsert = db.prepare(`INSERT INTO ${TABLE} (ingredient_id, operation_id, check_id, definition_hash, proven, at,
    evidence_id, result, withdrawn_at, withdrawn_because) VALUES (@ingredient_id, @operation_id, @check_id, @definition_hash,
    @proven, @at, @evidence_id, @result, NULL, NULL)
    ON CONFLICT (ingredient_id, operation_id, check_id) DO UPDATE SET definition_hash = excluded.definition_hash,
    proven = excluded.proven, at = excluded.at, evidence_id = excluded.evidence_id, result = excluded.result,
    withdrawn_at = NULL, withdrawn_because = NULL`);
  const byCheck = db.prepare(`SELECT * FROM ${TABLE} WHERE ingredient_id = ? AND operation_id = ? AND check_id = ?`);
  const byIngredient = db.prepare(`SELECT * FROM ${TABLE} WHERE ingredient_id = ? ORDER BY operation_id, check_id`);
  const withdraw = db.prepare(`UPDATE ${TABLE} SET withdrawn_at = ?, withdrawn_because = ? WHERE ingredient_id = ?
    AND operation_id = ? AND withdrawn_at IS NULL AND (proven = 1 OR json_extract(result, '$.waits_until') IS NOT NULL)`);
  const remove = db.prepare(`DELETE FROM ${TABLE} WHERE ingredient_id = ? AND operation_id = ? AND check_id = ?`);
  return {
    keep: (test) => {
      upsert.run({
        ingredient_id: test.ingredient_id, operation_id: test.operation_id, check_id: test.check_id,
        definition_hash: test.definition_hash, proven: test.proven ? 1 : 0, at: test.at,
        evidence_id: test.evidence_id ?? null, result: JSON.stringify(test.result),
      });
      return testOf(byCheck.get(test.ingredient_id, test.operation_id, test.check_id) as Row);
    },
    get: (ingredient_id, operation_id, check_id) => {
      const row = byCheck.get(ingredient_id, operation_id, check_id) as Row | undefined;
      return row === undefined ? undefined : testOf(row);
    },
    forIngredient: (ingredient_id) => (byIngredient.all(ingredient_id) as Row[]).map(testOf),
    withdrawForOp: (ingredient_id, operation_id, because) => withdraw.run(now(), because, ingredient_id, operation_id).changes,
    forget: (ingredient_id, operation_id, check_id) => { remove.run(ingredient_id, operation_id, check_id); },
  };
};

/** A payout that read back different withdraws the tests of its op's checks, until each is tested again: a listener
 *  for the ledger of payouts (`PayoutLedgerStore.onRecorded`), as the op's proof's is. */
export const withdrawOwnerCheckTestsOnDiffers = (tests: Pick<OwnerCheckTestStore, 'withdrawForOp'>) =>
  (entry: { readonly status: string; readonly catalog_slug: string; readonly operation_id: string; readonly term: string }): void => {
    if (entry.status !== 'differs') return;
    try {
      tests.withdrawForOp(entry.catalog_slug, entry.operation_id,
        `a ${entry.term === 'refund' ? 'refund' : 'payout'} read back different from what was checked`);
    } catch { /* the payout is kept either way; the next one that differs withdraws them */ }
  };
