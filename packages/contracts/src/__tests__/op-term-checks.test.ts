/** D-410 slice 1c — the checks Recued writes for an op's terms (`op-term-checks.ts`), the proof a declaration owes,
 *  and what a pack may declare for them. Each refusal is paired with the call that must go through, so nothing passes
 *  by refusing everything; and each proof that fails names what kept it from proof. */
import { describe, expect, it } from 'vitest';
import {
  checkCallAgainstRecord, chatFixesOf, currencyExponent, deriveRunYield, isOpTermRefusal, opTermDeclarationIssues,
  proveOpTerm, termsCheckedAgainstRecords, toMinorUnits,
  type OpTermDeclaration, type OpTermRefusal, type RiskTier,
} from '../index.js';

/** A payout settling a bill: the payee and amount are the call's; the bill is read back by its id. */
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'major' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: {
      op: 'bill.get', args: { id: 'bill_id' },
      fields: { counterparty: 'values.payee', due: 'values.due', currency: 'values.currency', state: 'values.status' },
      due_unit: 'minor', done: ['paid'], under_way: ['paying'],
      conditions: [{ field: 'values.approved', is: true, says: 'The bill is not approved.', fix: 'Approve the bill, then try again.' }],
    },
  },
};
const BILL = { values: { payee: 'acct_ana', due: 12_500, currency: 'USD', status: 'open', approved: true } };
const CALL = { bill_id: 'bill_1', payee: 'acct_ana', amount: '125.00', currency: 'usd' };

const check = (over: { args?: Record<string, unknown>; record?: unknown; settled?: Parameters<typeof checkCallAgainstRecord>[0]['settled']; caseCounterparty?: string; declaration?: OpTermDeclaration } = {}) =>
  checkCallAgainstRecord({
    declaration: over.declaration ?? PAY_OUT, args: over.args ?? CALL,
    settled: over.settled ?? { found: true, record: over.record ?? BILL },
    ...(over.caseCounterparty !== undefined ? { caseCounterparty: over.caseCounterparty } : {}),
  });
const bill = (values: Record<string, unknown>) => ({ values: { ...BILL.values, ...values } });

describe('a call is checked against the record it settles, as Recued reads it', () => {
  it('a call consistent with its bill goes through, and the refusal names the bill it is about', () => {
    expect(check()).toBeUndefined();
    const refusal = check({ args: { ...CALL, payee: 'acct_mallory' } });
    expect(refusal).toMatchObject({
      cause: 'not_its_counterparty', term: 'pay_out', record: { kind: 'bill', id: 'bill_1', read_op: 'bill.get' },
      words: 'The payee is not the bill\'s.',
      fix: 'Correct the bill\'s payee, or approve a new bill that names them, then try again.',
    });
    expect(isOpTermRefusal(refusal)).toBe(true);
  });

  it('a record that is not there, or that could not be read, is refused: unreadable is not empty', () => {
    expect(check({ settled: { found: false } })).toMatchObject({ cause: 'record_missing', words: 'There is no such bill.' });
    expect(check({ settled: { unreadable: 'reading it asks first (\'bill.get\')' } }))
      .toMatchObject({ cause: 'record_unreadable', words: 'Recued could not read the bill to check this: reading it asks first (\'bill.get\').' });
  });

  it('a bill settled already, or being settled, is refused; one whose payout failed is open again', () => {
    expect(check({ record: bill({ status: 'paid' }) })).toMatchObject({ cause: 'already_done' });
    expect(check({ record: bill({ status: 'paying' }) })).toMatchObject({ cause: 'under_way' });
    expect(check({ record: bill({ status: 'payout_failed' }) })).toBeUndefined();
  });

  it('the author\'s condition only refuses, in the author\'s words; a field the record lacks fails it', () => {
    expect(check({ record: bill({ approved: false }) }))
      .toMatchObject({ cause: 'condition', words: 'The bill is not approved.', fix: 'Approve the bill, then try again.' });
    expect(check({ record: { values: { ...BILL.values, approved: undefined } } })).toMatchObject({ cause: 'condition' });
  });

  it('never more than is still due, in the bill\'s own currency, counted in the smallest unit', () => {
    expect(check({ args: { ...CALL, amount: '125.01' } })).toMatchObject({ cause: 'more_than_due' });
    expect(check({ args: { ...CALL, amount: '100' } })).toBeUndefined();
    expect(check({ args: { ...CALL, currency: 'EUR' } })).toMatchObject({ cause: 'currency_differs' });
    expect(check({ args: { ...CALL, amount: '125.001' } })).toMatchObject({ cause: 'amount_unreadable' });
    expect(check({ args: { ...CALL, amount: 'all of it' } })).toMatchObject({ cause: 'amount_unreadable' });
    expect(check({ args: { ...CALL, amount: '0' } })).toMatchObject({ cause: 'amount_unreadable' });
  });

  it('a payee named by none of the call\'s arguments cannot be the bill\'s; an address matches in any case', () => {
    expect(check({ args: { ...CALL, payee: undefined } })).toMatchObject({ cause: 'not_its_counterparty' });
    const byMail: OpTermDeclaration = { ...PAY_OUT, counterparty: { kind: 'person', from: [{ arg: 'payee' }] } };
    expect(check({ declaration: byMail, args: { ...CALL, payee: 'Ana@Example.com' }, record: bill({ payee: 'ana@example.com' }) }))
      .toBeUndefined();
  });

  it('in a case, a record must be the case\'s own counterparty\'s', () => {
    expect(check({ caseCounterparty: 'acct_ana' })).toBeUndefined();
    expect(check({ caseCounterparty: 'acct_bob' }))
      .toMatchObject({ cause: 'not_the_cases', fix: 'The customer writes from the address on the bill, or you take the case over.' });
  });

  it('a payment recorded must be the processor\'s own amount, not merely within it', () => {
    const recorded: OpTermDeclaration = {
      term: 'record_payment',
      counterparty: { kind: 'person', from: [{ arg: 'payer' }] },
      record: { from: [{ arg: 'invoice_id' }] },
      measure: { kind: 'money_in', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
      settles: { record: 'payment', from: { arg: 'payment_id' },
        read: { op: 'charge.get', args: { id: 'payment_id' }, fields: { counterparty: 'payer', due: 'amount' }, due_unit: 'minor', currency_code: 'USD' } },
    };
    const charge = { payer: 'ana@example.com', amount: 4200 };
    const args = { payer: 'ana@example.com', amount: 4200, payment_id: 'ch_1', invoice_id: 'inv_1' };
    expect(checkCallAgainstRecord({ declaration: recorded, args, settled: { found: true, record: charge } })).toBeUndefined();
    expect(checkCallAgainstRecord({ declaration: recorded, args: { ...args, amount: 4100 }, settled: { found: true, record: charge } }))
      .toMatchObject({ cause: 'not_the_amount' });
  });

  it('only a term with a Settles read is checked', () => {
    expect(termsCheckedAgainstRecords([{ term: 'change_record', record: { from: [{ arg: 'id' }] } }, PAY_OUT])).toEqual([PAY_OUT]);
    expect(checkCallAgainstRecord({ declaration: { term: 'delete', record: { from: [{ arg: 'id' }] } }, args: {}, settled: { found: false } }))
      .toBeUndefined();
  });
});

describe('money, in the currency\'s smallest unit', () => {
  it('by its ISO 4217 exponent, exactly, never rounded', () => {
    expect([currencyExponent('USD'), currencyExponent('JPY'), currencyExponent('KWD')]).toEqual([2, 0, 3]);
    expect(toMinorUnits('12.5', 'major', 'USD')).toBe(1250n);
    expect(toMinorUnits(1250, 'minor', 'USD')).toBe(1250n);
    expect(toMinorUnits('1250', 'major', 'JPY')).toBe(1250n);
    expect(toMinorUnits('12.5', 'major', 'JPY')).toBeUndefined();
    expect(toMinorUnits('1.234', 'major', 'KWD')).toBe(1234n);
    expect(toMinorUnits('12.50', 'minor', 'USD')).toBeUndefined();
    expect(toMinorUnits(Number.NaN, 'major', 'USD')).toBeUndefined();
  });
});

describe('a declaration counts as proof only once it has refused the calls it must refuse (§3.4, 10)', () => {
  const good = { args: CALL, record: BILL };

  it('a whole payout declaration refuses the wrong payee, more than is due, a second payout and someone else\'s', () => {
    const proof = proveOpTerm(PAY_OUT, good);
    expect(proof).toMatchObject({ proven: true, cannot: [] });
    expect(Object.fromEntries(proof.tried.map((attempt) => [attempt.variant, attempt.refused]))).toEqual({
      missing_record: 'record_missing', someone_elses: 'not_the_cases', wrong_counterparty: 'not_its_counterparty',
      more_than_due: 'more_than_due', second_action: 'already_done',
    });
  });

  it('one that cannot express a wrong call is not proven, and names it', () => {
    const noStates = { ...PAY_OUT, settles: { ...PAY_OUT.settles!, read: { ...PAY_OUT.settles!.read!, done: undefined, under_way: undefined } } };
    expect(proveOpTerm(noStates as OpTermDeclaration, good)).toMatchObject({ proven: false, cannot: ['second_action'] });
    const noRead = { ...PAY_OUT, settles: { record: 'bill' as const, from: { arg: 'bill_id' } } };
    expect(proveOpTerm(noRead, good).proven).toBe(false);
  });

  it('one that refuses the very call it is for is not proven either', () => {
    const proof = proveOpTerm(PAY_OUT, { args: { ...CALL, amount: '999' }, record: BILL });
    expect(proof).toMatchObject({ proven: false, goodCallRefused: { cause: 'more_than_due' } });
  });

  it('a check that never refuses proves nothing: one that lets everything through fails its proof', () => {
    expect(proveOpTerm(PAY_OUT, good, () => undefined)).toMatchObject({ proven: false });
  });
});

describe('what a pack may declare for a Settles read', () => {
  const ARGS = new Set(['bill_id', 'payee', 'amount', 'currency', 'transfer_id']);
  const packOps = new Map<string, { risk: RiskTier; argKeys: ReadonlySet<string> }>([
    ['bill.get', { risk: 'read', argKeys: new Set(['id', 'payee']) }],
    ['transfer.get', { risk: 'read', argKeys: new Set(['transfer']) }],
    ['bill.pay', { risk: 'write', argKeys: ARGS }],
  ]);
  const issues = (declaration: unknown) => opTermDeclarationIssues([declaration], { argKeys: ARGS, risk: 'write', packOps })
    .filter((issue) => issue.severity === 'error').map((issue) => `${issue.code} ${issue.path}`);
  const withRead = (read: Record<string, unknown>) => ({ ...PAY_OUT, settles: { ...PAY_OUT.settles!, read: { ...PAY_OUT.settles!.read!, ...read } } });

  it('a whole read passes', () => {
    expect(issues(PAY_OUT)).toEqual([]);
  });

  it('refuses a read that is not one of the pack\'s, or one called with arguments either side lacks', () => {
    expect(issues(withRead({ op: 'bill.pay' }))).toEqual(['terms_settles_read_op terms[0].settles.read.op']);
    expect(issues(withRead({ args: { id: 'invoice_id' } }))).toEqual(['terms_arg_unknown terms[0].settles.read.args.id']);
    expect(issues(withRead({ args: { number: 'bill_id' } }))).toEqual(['terms_prepared_arg terms[0].settles.read.args.number']);
  });

  it('refuses a due with no unit or currency, and states with nowhere to read them', () => {
    expect(issues(withRead({ due_unit: undefined }))).toEqual(['terms_piece_shape terms[0].settles.read.due_unit']);
    expect(issues(withRead({ fields: { due: 'values.due', state: 'values.status', counterparty: 'values.payee' } })))
      .toEqual(['terms_piece_shape terms[0].settles.read.currency_code']);
    expect(issues(withRead({ fields: { counterparty: 'values.payee' }, done: ['paid'], under_way: undefined })))
      .toEqual(['terms_piece_shape terms[0].settles.read.done']);
  });

  it('refuses a condition that reads nothing, one with two comparators, and one with no words', () => {
    expect(issues(withRead({ conditions: [{ is: true, says: 'x' }] })))
      .toEqual(['terms_condition_reads_nothing terms[0].settles.read.conditions[0].field']);
    expect(issues(withRead({ conditions: [{ field: 'status', is: 'open', in: ['open'], says: 'x' }] })))
      .toEqual(['terms_piece_shape terms[0].settles.read.conditions[0]']);
    expect(issues(withRead({ conditions: [{ field: 'status', is: 'open' }] })))
      .toEqual(['terms_piece_shape terms[0].settles.read.conditions[0].says']);
  });

  it('refuses a comparison of the call with itself: a read the call\'s own payee chooses', () => {
    expect(issues(withRead({ args: { id: 'bill_id', payee: 'payee' } })))
      .toEqual(['terms_compares_itself terms[0].settles.read.args']);
  });

  it('refuses a payee read back from the very field of the very read it is compared with', () => {
    const itself = {
      ...PAY_OUT,
      prepared_elsewhere: { op: 'bill.get', args: { id: 'bill_id' } },
      counterparty: { kind: 'account', from: [{ read: 'values.payee' }] },
    };
    expect(issues(itself)).toEqual(['terms_compares_itself terms[0].settles.read.fields.counterparty']);
    // From another read (the transfer, not the bill), the same field compares two records: allowed.
    const other = { ...itself, prepared_elsewhere: { op: 'transfer.get', args: { transfer: 'transfer_id' } } };
    expect(issues(other)).toEqual([]);
  });
});

describe('where a refusal shows', () => {
  const refusal = check({ args: { ...CALL, payee: 'acct_mallory' } }) as OpTermRefusal;

  it('a run counts its refused items apart from its other failures, and keeps each one\'s record', () => {
    const yielded = deriveRunYield([{ id: 'pay', foreach: { items: 40, failed: 3, refused: 2, refusals: [{ index: 4, refusal }, { index: 9, refusal }] } }]);
    expect(yielded).toMatchObject({ items_total: 40, items_failed: 3, items_refused: 2 });
    expect(yielded.refusals).toEqual([{ step_id: 'pay', index: 4, refusal }, { step_id: 'pay', index: 9, refusal }]);
    // A tally that claims more refused than failed is malformed, and read as none.
    expect(deriveRunYield([{ id: 'pay', foreach: { items: 2, failed: 1, refused: 2 } }]).items_refused).toBeUndefined();
  });

  it('the chat keeps a record need as a fix, once per record and cause, and drops a malformed one', () => {
    const need = { kind: 'record', step_id: 'pay', refusal };
    expect(chatFixesOf([{ kind: 'run_need', need }, { kind: 'run_need', need }])).toEqual([{ kind: 'run_need', need }]);
    expect(chatFixesOf([{ kind: 'run_need', need: { kind: 'record', step_id: 'pay', refusal: { cause: 'made_up' } } }])).toEqual([]);
  });
});
