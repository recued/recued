// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-12b-customer-jobs-follow-up-shipped.test.ts so the other tests can ship.
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { customerFollowUpOwnsInvoice } from '../customer-payment-reminder-coordination.js';

const closers: Array<() => void> = [];
afterEach(() => { while (closers.length > 0) closers.pop()!(); });

describe('D-410 slice 12b — an invoice whose payment follow-up is the owner\'s, in Customer jobs (the owner, 2026-12-12)', () => {
  it('a server without Customer jobs holds no follow-up of an invoice', () => {
    const db = new Database(':memory:');
    closers.push(() => db.close());
    expect(customerFollowUpOwnsInvoice(db, 'quote_signoff_job_1')).toBe(false);
  });
});
