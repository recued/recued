/** Reception → Customer work → Receivables counts only the invoices made from customer jobs. Someone who makes theirs in
 *  Invoice Book read "0 matches" and "No receivables match" with four of them open and three late (a story, 2026-12-23),
 *  so the page says in the open which invoices it counts, and leads to the list that has the others. */
import type { CustomerReceivablesAging } from '@recued/contracts';
import { describe, expect, it } from 'vitest';
import { opened } from '../__tests__/helpers/receivables-page.js';

const row = (n: number): CustomerReceivablesAging['rows'][number] => ({ job_id: `job-${n}`, signoff_id: `sig-${n}`, invoice_id: `quote_signoff_sig-${n}`,
  invoice_ref: `INV-${n}`, customer: 'Helen Price', quote_label: 'Repaint the hall', currency: 'GBP',
  availability: 'current', due_on: '2026-12-12', days_overdue: 12, bucket: '1_30', outstanding: '640.0000', refund_due: '0.0000' });

const COUNTED = 'This page counts only invoices from customer jobs, made from a quote your customer accepted.';

describe('which invoices Receivables counts', () => {
  it.each([['none of them open', []], ['some of them open', [row(1), row(2)]]] as const)('says so in the open with %s, and where the others are', async (_, rows) => {
    const { text, links } = await opened({ rows: [...rows] });
    expect(text).toContain(`${COUNTED} For all open invoices in Invoice Book, see Who owes you.\n`);
    expect(links.map(link => link.textContent)).toEqual(['Who owes you']);
  });

  it('never says more than it counted when it is empty', async () => {
    const { text } = await opened({});
    expect(text).toContain('No open invoices from customer jobs match this view.');
    expect(text).toContain('All age bands and pages · All customer jobs');
    expect(text).not.toMatch(/all customers|no receivables/i);
  });

  it.each([['Invoice Book is not there', false], ['the server is too old to say', undefined]])('offers no way to the others when %s', async (_, invoice_book_ready) => {
    const { text, links } = await opened({ invoice_book_ready });
    expect(text).toContain(`${COUNTED}\n`);
    expect(text).not.toContain('Invoice Book');
    expect(links).toEqual([]);
  });
});
