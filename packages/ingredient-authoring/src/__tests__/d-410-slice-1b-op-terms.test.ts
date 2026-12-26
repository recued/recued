// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-1b-op-terms-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';

import { validateComposition } from '../validators.js';

const PAY_OUT = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'destination' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'bill_id' } },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const composition = (terms: unknown): any => ({
  schema_version: 1, slug: 'acme-pay', catalog_kind: 'official',
  ingredients: [{ slug: 'acme-pay', kind: 'http', http: { base: 'https://api.example.com' } }],
  operations: [
    {
      op: 'transfer.create', ingredient: 'acme-pay', risk: 'write', approval: 'ask',
      args: ['destination', { key: 'amount', type: 'number' }, 'currency', 'bill_id'],
      bind: { kind: 'rest', method: 'POST', path_template: '/transfers' },
      ...(terms !== undefined ? { terms } : {}),
    },
    {
      op: 'transfer.get', ingredient: 'acme-pay', risk: 'read', approval: 'never', args: ['transfer'],
      bind: { kind: 'rest', method: 'GET', path_template: '/transfers/{{transfer}}' },
    },
  ],
});

const codes = (terms: unknown) => validateComposition(composition(terms)).issues
  .filter((issue) => issue.code.startsWith('composition_operation_'))
  .map((issue) => `${issue.severity} ${issue.code} ${issue.path}`);

describe('D-410 slice 1b — an op\'s terms, as a pack declares them', () => {
  it('a complete declaration is admitted, and lowered onto the installed op', () => {
    const result = validateComposition(composition([PAY_OUT]));
    expect(result.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    const artifacts = result.decomposed;
    if (!artifacts || !('catalog' in artifacts) || artifacts.catalog === undefined) throw new Error('expected a catalog');
    expect(artifacts.catalog.operations?.['transfer.create']?.terms).toEqual([PAY_OUT]);
    expect(artifacts.catalog.operations?.['transfer.get']?.terms).toBeUndefined();
  });

  it('the same op without terms is unchanged, so no declared op moves', () => {
    expect(codes(undefined)).toEqual([]);
  });

  it('refuses a term Recued does not have, and a role pointed at an argument the op lacks', () => {
    expect(codes([{ term: 'wire_money' }])).toEqual(['error composition_operation_terms_term_unknown operations[0].terms[0].term']);
    expect(codes([{ ...PAY_OUT, settles: { record: 'bill', from: { arg: 'invoice_id' } } }]))
      .toEqual(['error composition_operation_terms_arg_unknown operations[0].terms[0].settles.from']);
  });

  it('a Prepared elsewhere read must be one of the pack\'s reads, taking the arguments it maps', () => {
    const prepared = { op: 'transfer.get', args: { transfer: 'bill_id' } };
    expect(codes([{ ...PAY_OUT, prepared_elsewhere: prepared }])).toEqual([]);
    expect(codes([{ ...PAY_OUT, prepared_elsewhere: { ...prepared, op: 'transfer.create' } }]))
      .toEqual(['error composition_operation_terms_prepared_op operations[0].terms[0].prepared_elsewhere.op']);
  });

  it('a declaration that leaves out a piece only warns: the op asks every time until it is whole', () => {
    expect(codes([{ term: 'pay_out', counterparty: PAY_OUT.counterparty }]))
      .toEqual(['warn composition_operation_terms_incomplete operations[0].terms[0]']);
    expect(validateComposition(composition([{ term: 'pay_out', counterparty: PAY_OUT.counterparty }])).valid).toBe(true);
  });
});
