/** 2026-12-25 — an account statement over one job read "1 linked jobs". */
import { expect, it } from 'vitest';
import type { CustomerAccountStatement } from '@recued/contracts';

import { accountStatementDocument } from './customer-financial-document.js';

const statement = (jobs: number): CustomerAccountStatement => ({
  format: 'recued.customer-account-statement', version: 1, captured_at: Date.parse('2026-12-20T10:00:00Z'), statement_hash: 'a'.repeat(64),
  account_id: 'account-1', account_revision: 1, business_name: 'Studio', customer: 'Morgan', balances: [],
  jobs: Array.from({ length: jobs }, (_, at) => ({ job_id: `job-${at}`, quote_label: `Job ${at + 1}`, currency: 'GBP', invoices: [] })),
} as unknown as CustomerAccountStatement);

it('counts the jobs of an account in words that fit the number', () => {
  const identity = (jobs: number) => accountStatementDocument(statement(jobs)).identity;
  expect([identity(1), identity(2)]).toEqual(['Studio · Morgan · 1 linked job', 'Studio · Morgan · 2 linked jobs']);
});
