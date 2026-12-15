/** D-410 slice 9, part 2 — an op's proof (§3.4, 10; §3.6). The call a record allows is what the owner read at the
 *  vendor, never the declaration's own reading of it, which would agree with a field it was wrongly pointed at; each
 *  wrong call is tried with the gate's own comparisons, and one smallest unit over what the owner says is due. A proof
 *  stands for the terms it was proven for until it is withdrawn. */
import { describe, expect, it } from 'vitest';
import { opProofStands, proofCaseFromStatement, proveOpTerms, type StatedRecord, type StoredOpProof } from '../op-proof.js';
import { RECUED_VENDOR_OP_DECLARATIONS } from '../vendor-op-terms.js';
import type { OpTermDeclaration } from '../op-terms.js';

const PAY_BILL: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'body.payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'body.bill_id' },
    read: { op: 'bill.get', args: { bill_id: 'body.bill_id' }, record_at: 'result',
      fields: { counterparty: 'payee', due: 'amount_due', currency: 'currency', state: 'status' }, due_unit: 'minor',
      done: ['paid'], under_way: ['processing'] },
  },
};
/** Bill b1 at the vendor: Ana is paid 125.00 USD, of 200.00, 75.00 paid already. */
const BILL = { status: 200, headers: {}, result: { id: 'b1', payee: 'acct_ana', amount: 20_000, amount_due: 12_500,
  currency: 'USD', status: 'open', created_by: 'acct_owner' } };
const SEEN: StatedRecord = { id: 'b1', payee: 'acct_ana', due: '125.00', currency: 'USD' };
const WISE_FUND = RECUED_VENDOR_OP_DECLARATIONS['recued-core/wise-transfers.transfer.transfer_fund']![0]!;
const readsField = (field: 'due' | 'counterparty', path: string): OpTermDeclaration => ({ ...PAY_BILL, settles: { ...PAY_BILL.settles!,
  read: { ...PAY_BILL.settles!.read!, fields: { ...PAY_BILL.settles!.read!.fields, [field]: path } } } });

describe('D-410 slice 9, part 2 — the call a record allows, as the owner sees it', () => {
  it('names the record, and what the owner read: its payee, what is still due, in its currency, in the call\'s unit', () => {
    expect(proofCaseFromStatement(PAY_BILL, BILL, SEEN)).toEqual({
      good: { record: BILL, args: { 'body.bill_id': 'b1', 'body.payee': 'acct_ana', 'body.amount': 12_500, 'body.currency': 'USD' } },
      over: { 'body.bill_id': 'b1', 'body.payee': 'acct_ana', 'body.amount': 12_501, 'body.currency': 'USD' },
    });
    const major = { ...PAY_BILL, measure: { ...PAY_BILL.measure!, unit: 'major' as const } };
    expect(proofCaseFromStatement(major, BILL, SEEN)).toMatchObject({ good: { args: { 'body.amount': '125.00' } },
      over: { 'body.amount': '125.01' } });
  });

  it('where the call carries none of them (Wise\'s funding), the declaration\'s reading must agree with the owner\'s', () => {
    const transfer = { status: 200, headers: {}, result: { id: 7, targetAccount: 42, sourceValue: 125, sourceCurrency: 'EUR',
      status: 'incoming_payment_waiting' } };
    const seen = { id: '7', payee: '42', due: '125.00', currency: 'EUR' };
    expect(proofCaseFromStatement(WISE_FUND, transfer, seen)).toEqual({ good: { args: { transferId: '7' }, record: transfer, prepared: transfer } });
    expect(proofCaseFromStatement(WISE_FUND, transfer, { ...seen, payee: '43' }))
      .toEqual({ disagrees: 'its pack reads the payee as 42, and you see 43' });
    expect(proofCaseFromStatement(WISE_FUND, transfer, { ...seen, due: '120.00' }))
      .toEqual({ disagrees: 'its pack reads the amount as 125, and you see 120.00' });
  });

  it('cannot be tried with nothing to read, nothing due, an unknown currency, or roles read from another record', () => {
    expect(proofCaseFromStatement({ term: 'pay_out' }, BILL, SEEN)).toEqual({ cannot: 'it reads no record before it acts' });
    expect(proofCaseFromStatement(PAY_BILL, BILL, { ...SEEN, due: '0' })).toEqual({ cannot: '0 is not an amount still due' });
    expect(proofCaseFromStatement(PAY_BILL, BILL, { ...SEEN, currency: 'dollars' }))
      .toEqual({ cannot: 'dollars is not a currency Recued knows' });
    const elsewhere = { ...PAY_BILL, prepared_elsewhere: { op: 'payee.get', args: { id: 'body.payee' } } };
    expect(proofCaseFromStatement(elsewhere, BILL, SEEN))
      .toEqual({ cannot: 'it reads its payee or amount from another record than the one it settles' });
  });
});

describe('D-410 slice 9, part 2 — the test', () => {
  it('a declaration that reads the bill as the owner does, and refuses every wrong call, is proven', () => {
    const proof = proveOpTerms([PAY_BILL], () => BILL, SEEN);
    expect(proof.proven).toBe(true);
    expect(proof.results[0]).toMatchObject({ over_due: 'refused', proof: { proven: true, cannot: [] } });
    expect(proof.results[0]!.proof!.tried.map((attempt) => attempt.variant)).toEqual(expect.arrayContaining([
      'missing_record', 'someone_elses', 'wrong_counterparty', 'more_than_due', 'second_action']));
  });

  it('due read from the bill\'s total: one cent over what is still due goes through, so it is not proven', () => {
    const total = proveOpTerms([readsField('due', 'amount')], () => BILL, SEEN);
    expect(total.proven).toBe(false);
    expect(total.results[0]).toMatchObject({ over_due: 'let_through' });
  });

  it('due read from what was paid, or the payee from who made the bill: the owner\'s own call is refused', () => {
    const paid = proveOpTerms([readsField('due', 'amount_paid')], () => ({ ...BILL, result: { ...BILL.result, amount_paid: 7_500 } }), SEEN);
    expect(paid.proven).toBe(false);
    expect(paid.results[0]!.proof!.goodCallRefused).toMatchObject({ cause: 'more_than_due' });
    const maker = proveOpTerms([readsField('counterparty', 'created_by')], () => BILL, SEEN);
    expect(maker.proven).toBe(false);
    expect(maker.results[0]!.proof!.goodCallRefused).toMatchObject({ cause: 'not_its_counterparty' });
  });

  it('no state that says a bill is paid: a second payout cannot be refused, so it is not proven', () => {
    const noDone = { ...PAY_BILL, settles: { ...PAY_BILL.settles!, read: { ...PAY_BILL.settles!.read!, done: [] } } };
    const proof = proveOpTerms([noDone], () => BILL, SEEN);
    expect(proof.proven).toBe(false);
    expect(proof.results[0]!.proof!.cannot).toContain('second_action');
  });

  it('an op with no payout term, or one that cannot be tried, is not proven', () => {
    expect(proveOpTerms([{ term: 'change_record' }], () => BILL, SEEN)).toEqual({ proven: false, results: [] });
    expect(proveOpTerms([{ term: 'pay_out' }], () => BILL, SEEN))
      .toEqual({ proven: false, results: [{ term: 'pay_out', cannot: 'it reads no record before it acts' }] });
  });
});

describe('D-410 slice 9, part 2 — when a proof stands', () => {
  const stored: StoredOpProof = { ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', terms_hash: 'h1',
    proven: true, at: 1, connection: 'acme', record_id: 'b1', results: [] };

  it('for the terms it was proven for, until it is withdrawn', () => {
    expect(opProofStands(stored, 'h1')).toBe(true);
    expect(opProofStands(stored, 'h2')).toBe(false);
    expect(opProofStands({ ...stored, withdrawn_at: 2, withdrawn_because: 'a payout read back different' }, 'h1')).toBe(false);
    expect(opProofStands({ ...stored, proven: false }, 'h1')).toBe(false);
    expect(opProofStands(undefined, 'h1')).toBe(false);
  });
});
