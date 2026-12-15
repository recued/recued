/** D-410 slice 9, part 2 — each op's proof, kept (§3.4, 10; §3.6): the latest test replaces the last, and a payout that
 *  reads back different withdraws a proof that stands, until its test passes again. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { createOpProofStore, withdrawProofOnDiffers } from '../storage/op-proof-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const store = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 1_000 };
  return { db, clock, proofs: createOpProofStore(db, { now: () => clock.now }) };
};
const tested = (proven: boolean, at = 1) => ({
  ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', terms_hash: 'h1', proven, at,
  connection: 'acme-sandbox', record_id: 'b1',
  results: [{ term: 'pay_out' as const, over_due: 'refused' as const }],
});

describe('D-410 slice 9, part 2 — the proof store', () => {
  it('keeps the latest test, proven or not, for each op', () => {
    const { proofs } = store();
    expect(proofs.get('acme-payouts', 'acme-payouts.payout.create')).toBeUndefined();
    expect(proofs.keep(tested(true))).toMatchObject({ proven: true, record_id: 'b1', results: [{ term: 'pay_out', over_due: 'refused' }] });
    // A test run again replaces it, failing too: an op is proven only by its newest test.
    expect(proofs.keep(tested(false, 2))).toMatchObject({ proven: false, at: 2 });
    expect(proofs.forIngredient('acme-payouts')).toHaveLength(1);
    expect(proofs.forIngredient('other')).toEqual([]);
  });

  it('a payout that reads back different withdraws a proof that stands, saying why; a new test clears it', () => {
    const { proofs, clock } = store();
    proofs.keep(tested(true));
    const listener = withdrawProofOnDiffers(proofs);
    listener({ status: 'paid', catalog_slug: 'acme-payouts', operation_id: 'acme-payouts.payout.create', term: 'pay_out' });
    expect(proofs.get('acme-payouts', 'acme-payouts.payout.create')).not.toHaveProperty('withdrawn_at');
    clock.now = 5_000;
    listener({ status: 'differs', catalog_slug: 'acme-payouts', operation_id: 'acme-payouts.payout.create', term: 'pay_out' });
    expect(proofs.get('acme-payouts', 'acme-payouts.payout.create')).toMatchObject({ withdrawn_at: 5_000,
      withdrawn_because: 'a payout read back different from what was checked' });
    // Withdrawn once: a second payout that differs keeps the first time and reason.
    clock.now = 6_000;
    expect(proofs.withdraw('acme-payouts', 'acme-payouts.payout.create', 'again')).toBe(false);
    expect(proofs.keep(tested(true, 7))).not.toHaveProperty('withdrawn_at');
  });

  it('withdraws nothing that was not proven, nor another op\'s', () => {
    const { proofs } = store();
    proofs.keep(tested(false));
    expect(proofs.withdraw('acme-payouts', 'acme-payouts.payout.create', 'x')).toBe(false);
    expect(proofs.withdraw('acme-payouts', 'acme-payouts.refund.create', 'x')).toBe(false);
  });
});
