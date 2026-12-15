/** D-410 ruling 16, part 3 — the test that lets a check of the owner's own vouch (§3.8; §3.4, 10): the owner's example
 *  must be vouched for, and each wrong call refused: another value for each same match, one smallest unit over what
 *  the owner says the evidence approves, the evidence in another state, or a day too old. A path pointed at a larger
 *  figure agrees with itself, so the owner states the amount. Kept for the check's definition only. */
import { describe, expect, it } from 'vitest';
import {
  ownerCheckDefinitionHash, ownerCheckTestStands, testOwnerCheck,
  type OwnerCheck, type OwnerCheckInput, type StoredOwnerCheckTest,
} from '../index.js';

const NOW = Date.UTC(2026, 11, 4, 12);
const FINANCE: OwnerCheckInput = {
  check_id: 'finance', name: 'Finance\'s approval',
  source: { kind: 'op', ingredient_id: 'acme/erp', operation: 'approval.get', args: { reference: 'bill_id' }, connection: 'erp',
    record_at: 'result' },
  matches: [
    { kind: 'same', call: 'payee', source: 'payee' },
    { kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
    { kind: 'one_of', source: 'state', values: ['approved'] },
    { kind: 'within_days', source: 'approved_at', days: 7 },
  ],
  evidence_id: 'id',
};
const check = (input: OwnerCheckInput = FINANCE): OwnerCheck => ({ ...input, ingredient_id: 'acme/payouts',
  operation_id: 'acme/payouts.pay', terms_hash: 'h' });
const APPROVAL = { result: { id: 'ap_1', payee: 'acct_ana', approved: '125.00', budget: '9000.00', state: 'approved',
  approved_at: '2026-12-03T09:00:00Z' } };
const EXAMPLE = { args: { bill_id: 'b1', payee: 'acct_ana', amount: 12_500 }, approved: { approved: '125.00' } };

describe('D-410 ruling 16, part 3 — testing a check of the owner\'s own', () => {
  it('vouches for the example and refuses each wrong call: proven', () => {
    expect(testOwnerCheck({ check: check(), example: EXAMPLE, record: APPROVAL, now: NOW })).toEqual({
      proven: true, cannot: [],
      tried: [
        { match: 0, kind: 'other_value', refused: true },
        { match: 1, kind: 'over_approved', refused: true },
        { match: 2, kind: 'other_state', refused: true },
        { match: 3, kind: 'too_old', refused: true },
      ],
    });
  });

  it('a check that refuses its own example proves nothing, saying why', () => {
    const out = testOwnerCheck({ check: check(), example: { ...EXAMPLE, args: { ...EXAMPLE.args, payee: 'acct_bob' } },
      record: APPROVAL, now: NOW });
    expect(out).toMatchObject({ proven: false, example_refused: '"Finance\'s approval" does not vouch for this call: its "payee" is not the call\'s "payee".' });
  });

  it('a path pointed at a larger figure agrees with itself, and is caught by what the owner says was approved', () => {
    const wrongPath = { ...FINANCE, matches: FINANCE.matches!.map((match) => (match.kind === 'at_most' ? { ...match, source: 'budget' } : match)) };
    const out = testOwnerCheck({ check: check(wrongPath), example: { ...EXAMPLE, approved: { budget: '125.00' } }, record: APPROVAL, now: NOW });
    expect(out.proven).toBe(false);
    expect(out.tried.find((trial) => trial.kind === 'over_approved')).toEqual({ match: 1, kind: 'over_approved', refused: false });
  });

  it('an amount not stated cannot be tried, and keeps it from vouching', () => {
    const out = testOwnerCheck({ check: check(), example: { args: EXAMPLE.args }, record: APPROVAL, now: NOW });
    expect(out).toMatchObject({ proven: false, cannot: ['what "approved" approves is not stated'] });
  });

  it('is kept for the check\'s definition: a change to what it reads or compares needs a new test, its name does not', () => {
    const hash = ownerCheckDefinitionHash(check());
    const renamed: OwnerCheck = { ...check(), name: 'Another name', replaces: ['payee'] };
    const narrower: OwnerCheck = { ...check(), matches: FINANCE.matches!.slice(1) };
    expect(ownerCheckDefinitionHash(renamed)).toBe(hash);
    expect(ownerCheckDefinitionHash(narrower)).not.toBe(hash);
    const stored: StoredOwnerCheckTest = { ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay', check_id: 'finance',
      definition_hash: hash, proven: true, at: 1, result: { proven: true, tried: [], cannot: [] } };
    expect(ownerCheckTestStands(stored, hash)).toBe(true);
    expect(ownerCheckTestStands(stored, 'other')).toBe(false);
    expect(ownerCheckTestStands({ ...stored, withdrawn_at: 2 }, hash)).toBe(false);
    expect(ownerCheckTestStands({ ...stored, proven: false }, hash)).toBe(false);
    expect(ownerCheckTestStands(undefined, hash)).toBe(false);
  });

  it('a mail fact\'s piece is tried by its own id', () => {
    const emailed: OwnerCheckInput = {
      check_id: 'emailed', name: 'Finance\'s emailed approval',
      source: { kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example'], identity: { invoice_number: 'bill_id' } },
      matches: [{ kind: 'at_most', call: 'amount', source: 'amount_due.amount', call_unit: 'minor', source_unit: 'major',
        currency: { source: 'amount_due.currency' } }],
    };
    const fact = { invoice_number: 'b1', amount_due: { amount: '125.00', currency: 'USD' } };
    expect(testOwnerCheck({ check: check(emailed), example: { args: EXAMPLE.args, approved: { 'amount_due.amount': '125.00' } },
      record: fact, evidence_id: 'fact_1', now: NOW })).toEqual({ proven: true, cannot: [],
      tried: [{ match: 0, kind: 'over_approved', refused: true }] });
  });
});
