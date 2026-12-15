/** D-410 slice 1c — where a refusal shows its way back (§17.1, §17.2 1): a run's need and the chat's fix of the new
 *  kind, the record, and a run's line in Logs counting what it refused apart from its other failures. Each links to
 *  the record when it is one of Recued's own Records, and never offers to repair the call. */
import { describe, expect, it } from 'vitest';
import type { OpTermRefusal, RunYield } from '@recued/contracts';

import { recordsRecordAddress } from '../data/records-navigation.js';
import { projectRunYieldNotice } from '../logs/bootstrap-logs-route.js';
import { recordNeedStep, runNeedStep } from '../shell/run-needs-offer.js';

const refusal = (over: Partial<OpTermRefusal> = {}): OpTermRefusal => ({
  cause: 'not_its_counterparty', term: 'take_payment',
  record: { kind: 'invoice', id: 'inv_1', read_op: 'invoice.get', in_records: { publisher: 'recued-core', pack_slug: 'd410-invoices', entity: 'invoice' } },
  words: 'The customer is not the invoice\'s.',
  fix: 'Correct the invoice\'s customer, or approve a new invoice that names them, then try again.',
  ...over,
});

describe('a run\'s need of the record kind', () => {
  it('says what is wrong and what fixes it, and opens the record in Data', () => {
    const step = recordNeedStep({ refusal: refusal(), pack_slug: 'd410-invoices', label: 'D-410 invoices' });
    expect(step.lead).toBe('The customer is not the invoice\'s. Correct the invoice\'s customer, or approve a new invoice that names them, then try again.');
    expect(step.link).toEqual({
      text: 'Open the invoice',
      href: recordsRecordAddress({ owner: { publisher: 'recued-core', pack_slug: 'd410-invoices' }, entity: 'invoice', id: 'inv_1' }),
    });
  });

  it('a record that is not there has no page: its pack\'s is offered, where the owner finds the right one or adds it', () => {
    const missing = refusal({ cause: 'record_missing', words: 'There is no such invoice.', fix: 'Check which invoice this is for, or add it, then try again.' });
    expect(recordNeedStep({ refusal: missing, pack_slug: 'd410-invoices', label: 'D-410 invoices' }).link)
      .toEqual({ text: 'Open D-410 invoices', href: '#packs/d410-invoices' });
    // Without the run's pack, the record's own place names it.
    expect(recordNeedStep({ refusal: missing }).link).toEqual({ text: 'Open its pack', href: '#packs/d410-invoices' });
  });

  it('a vendor\'s record is fixed in the vendor\'s app, so its pack\'s page is offered; with neither, no link', () => {
    const vendor = refusal({ record: { kind: 'bill', id: 'b1', read_op: 'bill.get' } });
    expect(recordNeedStep({ refusal: vendor, pack_slug: 'xero', label: 'Xero' }).link).toEqual({ text: 'Open Xero', href: expect.stringContaining('xero') });
    expect(recordNeedStep({ refusal: vendor }).link).toBeNull();
  });

  it('is what the run dialog and the chat\'s fixes show for it', () => {
    expect(runNeedStep({ kind: 'record', step_id: 'charge', refusal: refusal() }).lead).toContain('The customer is not the invoice\'s.');
  });
});

describe('a run\'s line in Logs', () => {
  const yielded = (over: Partial<RunYield>): RunYield => ({
    steps_run: 1, steps_skipped: 0, items_total: 40, items_failed: 2, skipped_step_ids: [], stopped_at: null, ...over,
  });

  it('counts what it refused apart, says why, and lists each record to open', () => {
    const notice = projectRunYieldNotice(yielded({
      items_refused: 2,
      refusals: [{ step_id: 'charges', index: 4, refusal: refusal() }, { step_id: 'charges', index: 9, refusal: refusal({ record: { ...refusal().record, id: 'inv_9' } }) }],
    }), 'succeeded');
    expect(notice?.message).toBe('2 of 40 refused: the customer is not the invoice\'s. The rest went through, which is why the run still finished without an error.');
    expect(notice?.refused?.map((item) => item.link)).toEqual([
      { text: 'Open the invoice', href: recordsRecordAddress({ owner: { publisher: 'recued-core', pack_slug: 'd410-invoices' }, entity: 'invoice', id: 'inv_1' }) },
      { text: 'Open the invoice', href: recordsRecordAddress({ owner: { publisher: 'recued-core', pack_slug: 'd410-invoices' }, entity: 'invoice', id: 'inv_9' }) },
    ]);
  });

  it('lists a missing record with its pack\'s page, as its need does', () => {
    const notice = projectRunYieldNotice(yielded({ items_failed: 1, items_refused: 1, refusals: [{ step_id: 'charges', index: 3,
      refusal: refusal({ cause: 'record_missing', words: 'There is no such invoice.', fix: 'Check which invoice this is for, or add it, then try again.' }) }] }), 'succeeded');
    expect(notice?.refused?.[0]?.link).toEqual({ text: 'Open its pack', href: '#packs/d410-invoices' });
  });

  it('beside other failures, it keeps both counts', () => {
    const notice = projectRunYieldNotice(yielded({ items_failed: 3, items_refused: 1, refusals: [{ step_id: 'charges', index: 2, refusal: refusal({ cause: 'more_than_due', words: 'The amount is more than is still due on the invoice.' }) }] }), 'succeeded');
    expect(notice?.message).toBe('3 of 40 failed. The rest went through, which is why the run still finished without an error. 1 of 40 refused: the amount is more than is still due on the invoice.');
  });

  it('a run that refused nothing reads as it always did', () => {
    expect(projectRunYieldNotice(yielded({}), 'succeeded')?.message).toBe('2 of 40 failed. The rest went through, which is why the run still finished without an error.');
    expect(projectRunYieldNotice(yielded({}), 'succeeded')?.refused).toBeUndefined();
  });
});
