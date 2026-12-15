/** D-410 slice 8, part 2 — Recued's own ledger of payouts, as contracts states it (§3.6): what a payout is as Recued
 *  checked it, what the vendor says it paid, how the two differ, and where a payout is read back. Each on Recued's own
 *  declarations for the shipped vendor packs, and each paired with the case that does not differ. */
import { describe, expect, it } from 'vitest';
import {
  RECUED_VENDOR_OP_DECLARATIONS, opTermDeclarationIssues, payeeKeyOf, payeeLabelOf, payoutDifferences, payoutFactsOf,
  payoutReadBackArgs, payoutReadBackOf, payoutStillPays, payoutTermsOf,
  type OpReadBack, type OpTermDeclaration,
} from '../index.js';

const only = (operationId: string): OpTermDeclaration => RECUED_VENDOR_OP_DECLARATIONS[operationId]![0]!;
const CONNECT = only('recued-core/stripe-connect-platform.stripe_api.post_transfers');
const ADYEN = only('recued-core/adyen-transfers.transfers.post_transfers');
const WISE = only('recued-core/wise-transfers.transfer.transfer_fund');
const REFUND = only('recued-core/stripe-billing.payment.refund');
const DEEL = only('recued-core/deel-global-payroll.on_demand_payroll.submit_on_demand_payroll');

const transferCall = { 'body.destination': 'acct_ana', 'body.amount': '12500', 'body.currency': 'usd', 'body.transfer_group': 'ORDER_95' };
const stripeTransfer = (extra: Record<string, unknown> = {}) =>
  ({ status: 200, headers: {}, result: { id: 'tr_1', amount: 12_500, currency: 'usd', destination: 'acct_ana', reversed: false, ...extra } });

describe('D-410 slice 8, part 2 — a payout as Recued checked it', () => {
  it('a Stripe Connect transfer: its payee, its amount in the smallest unit, its currency, and the order it pays', () => {
    expect(payoutFactsOf(CONNECT, transferCall)).toEqual({
      term: 'pay_out', payee: 'acct_ana', amount_minor: 12_500n, currency: 'USD', settles: { kind: 'order', id: 'ORDER_95' } });
  });

  it('a Wise funding: its payee and amount from the transfer it funds, read before the call', () => {
    const transfer = { status: 200, headers: {}, result: { targetAccount: 9001, sourceValue: 120.5, sourceCurrency: 'EUR' } };
    expect(payoutFactsOf(WISE, { profileId: 7, transferId: 50_001 }, transfer)).toEqual({
      term: 'pay_out', payee: 9001, amount_minor: 12_050n, currency: 'EUR', settles: { kind: 'transfer', id: '50001' } });
  });

  it('a Stripe refund that names no amount: the customer and currency of the payment, and no amount', () => {
    const payment = { status: 200, headers: {}, result: { customer: 'cus_1', currency: 'usd' } };
    expect(payoutFactsOf(REFUND, { 'body.payment_intent': 'pi_1' }, payment)).toEqual({
      term: 'refund', payee: 'cus_1', currency: 'USD', settles: { kind: 'payment', id: 'pi_1' } });
  });

  it('an amount in a currency Recued cannot read is not kept; a term it keeps no ledger of has no facts', () => {
    expect(payoutFactsOf(CONNECT, { ...transferCall, 'body.currency': 'dollars' })).not.toHaveProperty('amount_minor');
    expect(payoutFactsOf({ term: 'change_record', record: { from: [{ arg: 'id' }] } }, { id: 'x' })).toBeUndefined();
    expect(payoutTermsOf([{ term: 'change_record' }, CONNECT, { term: 'delete' }])).toEqual([CONNECT]);
  });
});

describe('D-410 slice 8, part 2 — what the vendor says it paid, and how it differs', () => {
  const checked = payoutFactsOf(CONNECT, transferCall)!;
  const paid = (extra: Record<string, unknown> = {}) => payoutReadBackOf(CONNECT.read_back!, stripeTransfer(extra));

  it('read back as checked: no difference', () => {
    expect(paid()).toEqual({ payee: 'acct_ana', amount_minor: 12_500n, currency: 'USD', state: false, failed: false });
    expect(payoutDifferences(checked, paid())).toEqual([]);
  });

  it('another amount, currency or payee: each named', () => {
    expect(payoutDifferences(checked, paid({ amount: 99_999 }))).toEqual(['amount']);
    expect(payoutDifferences(checked, paid({ currency: 'eur' }))).toEqual(['currency']);
    expect(payoutDifferences(checked, paid({ destination: 'acct_bob' }))).toEqual(['payee']);
  });

  it('reversed in full, or failed, returned or cancelled at the vendor: it paid nothing', () => {
    expect(paid({ reversed: true }).failed).toBe(true);
    const adyen = (status: string) => payoutReadBackOf(ADYEN.read_back!, { result: { status } }).failed;
    expect([adyen('returned'), adyen('refused'), adyen('booked')]).toEqual([true, true, false]);
    const wise = (status: string) => payoutReadBackOf(WISE.read_back!, { result: { status } }).failed;
    expect([wise('bounced_back'), wise('outgoing_payment_sent')]).toEqual([true, false]);
    expect(payoutStillPays({ status: 'failed' })).toBe(false);
    expect(payoutStillPays({ status: 'differs' })).toBe(true);
  });

  it('a payee the call described: the fields it named must stay, and fields the vendor adds change nothing', () => {
    const named = payoutFactsOf(ADYEN, { 'body.counterparty': { transferInstrumentId: 'SE322JV' }, 'body.amount.value': 500,
      'body.amount.currency': 'EUR', 'body.reference': 'bill-7' })!;
    const back = (counterparty: unknown) => payoutReadBackOf(ADYEN.read_back!, { result: { counterparty, amount: { value: 500, currency: 'EUR' } } });
    expect(payoutDifferences(named, back({ transferInstrumentId: 'SE322JV', bankAccount: { accountHolder: { fullName: 'Ana' } } }))).toEqual([]);
    expect(payoutDifferences(named, back({ transferInstrumentId: 'SE999XX' }))).toEqual(['payee']);
    expect(payoutDifferences(named, back({ balanceAccountId: 'BA1' }))).toEqual(['payee']);
  });

  it('a refund that went back to another payment differs; one that named no amount is compared on nothing else', () => {
    const asked = payoutFactsOf(REFUND, { 'body.payment_intent': 'pi_1' })!;
    const refund = (payment_intent: string) => payoutReadBackOf(REFUND.read_back!,
      { result: { id: 're_1', amount: 700, currency: 'usd', status: 'succeeded', payment_intent } });
    expect(payoutDifferences(asked, refund('pi_1'))).toEqual([]);
    expect(payoutDifferences(asked, refund('pi_2'))).toEqual(['settles']);
  });
});

describe('D-410 slice 8, part 2 — where a payout is read back', () => {
  it('by the id the create returned, or by the call\'s own argument; none when it cannot be found', () => {
    expect(payoutReadBackArgs(CONNECT.read_back!, transferCall, stripeTransfer())).toEqual({ transfer: 'tr_1' });
    expect(payoutReadBackArgs(WISE.read_back!, { transferId: 50_001 }, { result: { status: 'COMPLETED' } })).toEqual({ transferId: 50_001 });
    expect(payoutReadBackArgs(CONNECT.read_back!, transferCall, { result: {} })).toBeUndefined();
  });

  it('Deel\'s submit and Stripe\'s older charge refund cannot be read back', () => {
    expect(DEEL.read_back).toBeUndefined();
    expect(only('recued-core/stripe-billing.stripe_api.post_charges_charge_refund').read_back).toBeUndefined();
  });

  it('a payee\'s key: an id, or an object in canonical form; only an id is shown', () => {
    expect(payeeKeyOf('acct_ana')).toBe('id:acct_ana');
    expect(payeeKeyOf(9001)).toBe('id:9001');
    expect(payeeKeyOf({ b: 1, a: { d: 2, c: 3 } })).toBe(payeeKeyOf({ a: { c: 3, d: 2 }, b: 1 }));
    expect(payeeKeyOf(null)).toBeUndefined();
    expect(payeeLabelOf({ iban: 'SE45 5000 0000 0583 9825 7466' })).toBeUndefined();
    expect(payeeLabelOf('acct_ana')).toBe('acct_ana');
  });
});

describe('D-410 slice 8, part 2 — a read-back, as a pack declares it', () => {
  const context = {
    argKeys: new Set(['body.destination', 'body.amount', 'body.currency', 'body.transfer_group']), risk: 'destructive' as const,
    packOps: new Map([['transfer.get', { risk: 'read' as const, argKeys: new Set(['transfer']) }],
      ['transfer.cancel', { risk: 'write' as const, argKeys: new Set(['transfer']) }]]),
  };
  const GOOD: OpReadBack = { op: 'transfer.get', args: { transfer: { result: 'result.id' } }, record_at: 'result',
    fields: { counterparty: 'destination', amount: 'amount', currency: 'currency', state: 'reversed' }, amount_unit: 'minor', failed: [true] };
  const codes = (read_back: unknown) => opTermDeclarationIssues([{ ...CONNECT, read_back }], context)
    .filter((issue) => issue.severity === 'error').map((issue) => issue.code);

  it('one of the pack\'s reads, by what the call returned, reading what was paid', () => {
    expect(codes(GOOD)).toEqual([]);
  });

  it('refused: a write, a read chosen by the call\'s own payee, one that reads nothing paid, and loose ends', () => {
    expect(codes({ ...GOOD, op: 'transfer.cancel' })).toEqual(['terms_read_back_op']);
    expect(codes({ ...GOOD, args: { transfer: { arg: 'body.destination' } } })).toContain('terms_compares_itself');
    expect(codes({ ...GOOD, fields: { state: 'reversed' } })).toEqual(['terms_read_back_reads_nothing']);
    expect(codes({ ...GOOD, amount_unit: undefined })).toEqual(['terms_piece_shape']);
    expect(codes({ ...GOOD, fields: { amount: 'amount' }, amount_unit: 'minor' })).toEqual(['terms_piece_shape']);
    expect(codes({ ...GOOD, fields: { ...GOOD.fields, fee: 'fee' } })).toEqual(['terms_key_unknown']);
    expect(codes({ ...GOOD, args: { nope: { result: 'result.id' } } })).toEqual(['terms_prepared_arg']);
  });

  it('only a term that moves money says where it is read back: Change a record may not', () => {
    const issues = opTermDeclarationIssues([{ term: 'change_record', record: { from: [{ arg: 'body.destination' }] }, read_back: GOOD }], context);
    expect(issues.map((issue) => issue.code)).toContain('terms_piece_not_in_term');
  });
});
