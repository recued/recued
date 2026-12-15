/** D-410 ruling 16 — the evidence the owner's own checks vouched with, each piece once (§3.8): the first action to bind
 *  a piece keeps it, the same action binding again is the same use (a run's step tried again), and no other action
 *  ever has it, failed or not. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { createOwnerCheckEvidenceStore } from '../storage/owner-check-evidence-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const store = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  return createOwnerCheckEvidenceStore(db, { now: () => 42 });
};
const piece = { source: 'acme/erp.approval.get@erp', evidence_id: 'ap_1', ingredient_id: 'acme/payouts',
  operation_id: 'acme/payouts.pay', check_id: 'finance' };

describe('D-410 ruling 16 — the ledger of the owner\'s checks\' evidence', () => {
  it('binds a piece to the first action, and keeps it there', () => {
    const evidence = store();
    expect(evidence.usedByAnother({ ...piece, action: 'a1' })).toBe(false);
    expect(evidence.claim({ ...piece, action: 'a1' })).toBe(true);
    // The same action again: its step tried again.
    expect(evidence.claim({ ...piece, action: 'a1' })).toBe(true);
    expect(evidence.usedByAnother({ ...piece, action: 'a1' })).toBe(false);
    // Any other action, ever.
    expect(evidence.usedByAnother({ ...piece, action: 'a2' })).toBe(true);
    expect(evidence.claim({ ...piece, action: 'a2' })).toBe(false);
    expect(evidence.get(piece.source, piece.evidence_id)).toMatchObject({ action: 'a1', check_id: 'finance', used_at: 42 });
  });

  it('keeps pieces apart by their source and their id', () => {
    const evidence = store();
    expect(evidence.claim({ ...piece, action: 'a1' })).toBe(true);
    expect(evidence.claim({ ...piece, evidence_id: 'ap_2', action: 'a2' })).toBe(true);
    // The same id read on another connection is another system's.
    expect(evidence.claim({ ...piece, source: 'acme/erp.approval.get@erp-eu', action: 'a3' })).toBe(true);
  });

  it('keeps no value the evidence held', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    createOwnerCheckEvidenceStore(db).claim({ ...piece, action: 'a1' });
    expect(Object.keys(db.prepare('SELECT * FROM owner_check_evidence').get() as object).sort())
      .toEqual(['action', 'check_id', 'evidence_id', 'ingredient_id', 'operation_id', 'source', 'used_at']);
  });
});
