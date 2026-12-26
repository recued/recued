// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-8-payout-declarations-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';
import {
  RECUED_VENDOR_OP_DECLARATIONS, argAtPath, checkCallAgainstRecord, ledgerStampsFor, operationTermsOf,
  opTermDeclarationIssues, opTermsVerdict, proveOpTerm, recuedVendorOpDeclaration, resolveCatalogOperationPolicy,
  type IngredientManifest, type OpTermDeclaration, type OperationSpec,
} from '../index.js';

describe('D-410 slice 8 — Recued\'s declarations, against the ops as they ship', () => {
  it('each is a Pay out or a Refund, so each asks every time; only those whose pack cannot carry a piece are incomplete', () => {
    const incomplete: string[] = [];
    for (const [operationId, terms] of Object.entries(RECUED_VENDOR_OP_DECLARATIONS)) {
      const verdict = opTermsVerdict(terms)!;
      expect(['pay_out', 'refund'], operationId).toContain(verdict.asksEveryTime);
      if (verdict.incomplete.length > 0) incomplete.push(operationId);
    }
    // Deel's submit names only the payroll; Stripe's billing pack reads no charge.
    expect(incomplete.sort()).toEqual([
      'recued-core/deel-global-payroll.on_demand_payroll.submit_on_demand_payroll',
      'recued-core/stripe-billing.stripe_api.post_charges_charge_refund',
      'recued-core/stripe-billing.stripe_api.post_charges_charge_refunds',
    ]);
  });

  it('only Wise\'s is checked against a record before it acts: the transfer it funds', () => {
    const checked = Object.entries(RECUED_VENDOR_OP_DECLARATIONS)
      .filter(([, terms]) => terms.some((declaration) => declaration.settles?.read !== undefined)).map(([id]) => id);
    expect(checked).toEqual(['recued-core/wise-transfers.transfer.transfer_fund']);
  });
});

describe('D-410 slice 8 — the op\'s terms as the gate reads them', () => {
  const FUND = 'recued-core/wise-transfers.transfer.transfer_fund';
  const manifest = (operationId: string, spec: Partial<OperationSpec> = {}): IngredientManifest => ({
    slug: 'wise-transfers', operations: { 'transfer.transfer_fund': { operation_id: operationId, risk_tier: 'destructive', ...spec } },
  } as unknown as IngredientManifest);

  it('are Recued\'s for that op id, and none for the same op key under another id', () => {
    expect(operationTermsOf(manifest(FUND), 'transfer.transfer_fund')).toBe(RECUED_VENDOR_OP_DECLARATIONS[FUND]);
    expect(operationTermsOf(manifest('acme/wise-copy.transfer.transfer_fund'), 'transfer.transfer_fund')).toBeUndefined();
    expect(recuedVendorOpDeclaration('toString')).toBeUndefined();
    expect(recuedVendorOpDeclaration(undefined)).toBeUndefined();
  });

  it('a pack\'s own terms still win', () => {
    const own: OpTermDeclaration[] = [{ term: 'change_record' }];
    expect(operationTermsOf(manifest(FUND, { terms: own }), 'transfer.transfer_fund')).toBe(own);
  });

  it('the resolver asks every time for them, as for a pack\'s own, over a pack\'s and a ceiling\'s yes', () => {
    const spec: OperationSpec = { operation_id: 'recued-core/deel-global-payroll.on_demand_payroll.submit_on_demand_payroll',
      risk_tier: 'write', approval: 'never' } as OperationSpec;
    const resolution = (extra: Record<string, unknown>) => resolveCatalogOperationPolicy({
      operations: { submit: spec }, operation_id: 'submit',
      profile: { catalog_slug: 'deel-global-payroll', allowed_operations: ['submit'] }, catalog_slug: 'deel-global-payroll',
      ceiling: 'admin', ...extra,
    });
    const terms = operationTermsOf({ operations: { submit: spec } } as unknown as IngredientManifest, 'submit');
    expect(resolution({ operation_terms: terms })).toMatchObject({
      verdict: 'ask', authorization_provenance: { lift_reason: 'term_pay_out' } });
    // Without them, the installed op's own say: none, so the pack's `never` lets it through.
    expect(resolution({})).toMatchObject({ verdict: 'admit' });
  });
});

describe('D-410 slice 8 — the checks read a call\'s arguments as callers pass them', () => {
  it('under a dotted key, under a key that begins the path, or nested; the longest key wins', () => {
    expect(argAtPath({ 'body.amount': 500 }, 'body.amount')).toBe(500);
    expect(argAtPath({ 'body.counterparty': { transferInstrumentId: 'TI_1' } }, 'body.counterparty.transferInstrumentId')).toBe('TI_1');
    expect(argAtPath({ values: { amount: '12.50' } }, 'values.amount')).toBe('12.50');
    expect(argAtPath({ 'body.amount': 1, body: { amount: 2 } }, 'body.amount')).toBe(1);
    expect(argAtPath({ 'body.amount.value': 3, 'body.amount': { value: 4 } }, 'body.amount.value')).toBe(3);
    expect(argAtPath({ amount: 5 }, 'body.amount')).toBeUndefined();
    expect(argAtPath(['body.amount'], '0')).toBeUndefined();
    expect(argAtPath({ toString: 1 }, 'constructor')).toBeUndefined();
  });

  const PAY: OpTermDeclaration = {
    term: 'pay_out',
    counterparty: { kind: 'account', from: [{ arg: 'body.destination' }] },
    measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
    settles: {
      record: 'bill', from: { arg: 'body.transfer_group' },
      read: { op: 'bill.get', args: { id: 'body.transfer_group' }, fields: { counterparty: 'payee', due: 'due', currency: 'currency', state: 'status' },
        due_unit: 'minor', done: ['paid'] },
    },
  };
  const BILL = { payee: 'acct_ana', due: 12_500, currency: 'usd', status: 'open' };
  const flat = { 'body.destination': 'acct_ana', 'body.amount': '12500', 'body.currency': 'usd', 'body.transfer_group': 'bill_1' };
  const check = (args: Record<string, unknown>, record: unknown = BILL) =>
    checkCallAgainstRecord({ declaration: PAY, args, settled: { found: true, record } })?.cause;

  it('a payout under dotted keys is compared with its bill: the right one goes through, each wrong one is refused', () => {
    expect(check(flat)).toBeUndefined();
    expect(check({ ...flat, 'body.destination': 'acct_bob' })).toBe('not_its_counterparty');
    expect(check({ ...flat, 'body.amount': '12501' })).toBe('more_than_due');
    expect(check({ ...flat, 'body.currency': 'eur' })).toBe('currency_differs');
    expect(check(flat, { ...BILL, status: 'paid' })).toBe('already_done');
  });

  it('and nested, as before', () => {
    const nested = { body: { destination: 'acct_ana', amount: 12_500, currency: 'usd', transfer_group: 'bill_1' } };
    expect(check(nested)).toBeUndefined();
    expect(check({ body: { ...nested.body, destination: 'acct_bob' } })).toBe('not_its_counterparty');
  });

  it('its proof changes the very arguments the check reads, so it is proven under dotted keys too', () => {
    const proof = proveOpTerm(PAY, { args: flat, record: BILL });
    expect(proof).toMatchObject({ proven: true, cannot: [] });
    expect(proof.tried.map((attempt) => attempt.refused).sort())
      .toEqual(['already_done', 'more_than_due', 'not_its_counterparty', 'not_the_cases', 'record_missing']);
  });

  it('the ledger of what a run nobody watched changed finds the record a vendor op names under a dotted key', () => {
    const manifest = { slug: 'acme-books', operations: { 'bill.update': { operation_id: 'acme/books.bill.update', risk_tier: 'write' } } } as
      unknown as IngredientManifest;
    const terms: OpTermDeclaration[] = [{ term: 'change_record', record: { from: [{ arg: 'body.bill_id' }] } }];
    const stamps = (args: Record<string, unknown>) => ledgerStampsFor({ manifest, operation: 'bill.update', args, result: {}, terms })
      .map((stamp) => (stamp.record as { id: string }).id);
    expect(stamps({ 'body.bill_id': 'bill_7' })).toEqual(['bill_7']);
    expect(stamps({ body: { bill_id: 'bill_8' } })).toEqual(['bill_8']);
  });

  it('the validator takes a dotted argument and a field inside one, and refuses one the op does not have', () => {
    const context = { argKeys: new Set(['body.destination', 'body.amount', 'body.currency', 'body.counterparty']), risk: 'destructive' as const };
    const codes = (from: string) => opTermDeclarationIssues([{ term: 'pay_out', counterparty: { kind: 'account', from: [{ arg: from }] },
      measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
      settles: { record: 'bill', from: { arg: 'body.destination' } } }], context)
      .filter((issue) => issue.severity === 'error').map((issue) => issue.code);
    expect(codes('body.destination')).toEqual([]);
    expect(codes('body.counterparty.transferInstrumentId')).toEqual([]);
    expect(codes('body.nope')).toEqual(['terms_arg_unknown']);
    expect(codes('body')).toEqual(['terms_arg_unknown']);
    expect(codes('body.destinationx')).toEqual(['terms_arg_unknown']);
  });
});
