/** D-410 ruling 16 — the evidence each of the owner's own checks vouched with, so each piece vouches once (§3.8).
 *
 *  One row per piece of evidence: the source it was read from (a pack's read, on one connection), its own id there,
 *  and the action that used it. The gate asks before the owner is asked whether another action used it, and binds it
 *  to the action just before the action runs; the bind is one statement, so two actions racing for one approval cannot
 *  both have it. A bound piece is never let go: an action that failed, or was denied, keeps it, and a new one needs new
 *  evidence (failing toward asking for another approval, never toward using one twice). It keeps no value the evidence
 *  held, only where it was and its id. */
import type Database from 'better-sqlite3';
import type { OwnerCheckEvidenceHooks } from '@recued/contracts';

const TABLE = 'owner_check_evidence';

export interface OwnerCheckEvidenceRow {
  readonly source: string;
  readonly evidence_id: string;
  readonly action: string;
  readonly ingredient_id: string;
  readonly operation_id: string;
  readonly check_id: string;
  readonly used_at: number;
}

export interface OwnerCheckEvidenceStore extends OwnerCheckEvidenceHooks {
  /** What a piece of evidence was used for, if it was. */
  get(source: string, evidence_id: string): OwnerCheckEvidenceRow | undefined;
}

export const createOwnerCheckEvidenceStore = (
  db: Database.Database, options: { readonly now?: () => number } = {},
): OwnerCheckEvidenceStore => {
  const now = options.now ?? Date.now;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      source TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      action TEXT NOT NULL,
      ingredient_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      check_id TEXT NOT NULL,
      used_at INTEGER NOT NULL,
      PRIMARY KEY (source, evidence_id)
    );
  `);
  const byPiece = db.prepare(`SELECT * FROM ${TABLE} WHERE source = ? AND evidence_id = ?`);
  // The first action to bind a piece keeps it: a later bind changes nothing, and reads back who holds it.
  const bind = db.prepare(`INSERT INTO ${TABLE} (source, evidence_id, action, ingredient_id, operation_id, check_id, used_at)
    VALUES (@source, @evidence_id, @action, @ingredient_id, @operation_id, @check_id, @used_at)
    ON CONFLICT (source, evidence_id) DO NOTHING`);
  const get = (source: string, evidence_id: string): OwnerCheckEvidenceRow | undefined =>
    byPiece.get(source, evidence_id) as OwnerCheckEvidenceRow | undefined;
  return {
    get,
    usedByAnother: ({ source, evidence_id, action }) => {
      const row = get(source, evidence_id);
      return row !== undefined && row.action !== action;
    },
    claim: (input) => {
      bind.run({ ...input, used_at: now() });
      return get(input.source, input.evidence_id)?.action === input.action;
    },
  };
};
