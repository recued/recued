// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-1c-records-refusals-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';
import { checkCallAgainstRecord } from '@recued/contracts';

import { GOOD, RECIPES, SLUG, TAKE_PAYMENT } from './helpers/d410-invoices-fixture.js';
import { runNeedsOf } from '../run-needs.js';

describe('D-410 slice 1c — a charge is checked against its invoice in Recued\'s own store', () => {
  it('the run\'s needs and the chat\'s fixes name each refused record, once per record and cause', () => {
    const checked = checkCallAgainstRecord({
      declaration: TAKE_PAYMENT, args: { values: { ...GOOD, customer: 'mallory@example.com' } },
      settled: { found: true, record: { record: { id: 'inv_1', customer: 'ana@example.com', currency: 'USD', status: 'open', due: 12_500 } } },
    })!;
    // As the gateway carries it: the record's place in Data, from the read's binding.
    const refusal = { ...checked, record: { ...checked.record, in_records: { publisher: 'recued-core', pack_slug: SLUG, entity: 'invoice' } } };
    const needs = runNeedsOf({
      errors: [{ code: 'REFUSED_BY_RECORD', source: { step_id: 'charge' }, details: { refusal } }],
      refusals: [{ step_id: 'charges', index: 1, refusal }, { step_id: 'charges', index: 5, refusal }],
      // As the run resolved it: each step names its catalog.
      recipe: { ...RECIPES['d410-charge']!, steps: [{ id: 'charge', ingredient: 'records-d410' }, { id: 'charges', ingredient: 'records-d410' }] } as never,
      slots: [], used: [], bindings: [],
      // ⛔ As the live server answers for a Records pack (slice 1c's drive): its row's generated id, which no page
      // knows. The record's own place names the pack.
      packOfCatalog: () => 'records-00f3d4a317aae8ed2f2d4929cfa521fc', signInOf: () => ({ label: 'x' }),
      packNameOf: (slug: string) => (slug === SLUG ? 'D-410 invoices' : undefined),
    });
    expect(needs).toEqual([{ kind: 'record', step_id: 'charge', refusal, pack_slug: SLUG, label: 'D-410 invoices' }]);
  });
});
