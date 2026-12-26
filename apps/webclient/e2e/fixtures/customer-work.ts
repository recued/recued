import type { CustomerJob, CustomerJobCloseoutReport, QuoteSignoffSummary, QuoteCompletionSummary, CustomerPaymentHistory, CustomerPaymentReceipt, CustomerJobPaymentStatement, CustomerAccountStatement, PurchaseRequest } from '@recued/contracts';
/** Installed before the real full-app bootstrap. Only deterministic local RPC
 * responses are replaced; production navigation, focus and components run. */
export const installCustomerWorkFixture = () => {
    type Reply = {
        result?: unknown;
        error?: {
            code: string;
            message: string;
        };
    };
    const fixture = window as Window & {
        __receptionFixture?: (method: string, args: unknown) => Promise<Reply | undefined>;
        __customerUxCalls?: Array<{
            method: string;
            args: unknown;
        }>;
        __customerUxHold?: string;
        __customerUxRelease?: () => void;
    };
    const calls: Array<{
        method: string;
        args: unknown;
    }> = [];
    fixture.__customerUxCalls = calls;
    const NOW = Date.parse('2026-10-16T12:00:00Z');
    const hash = 'a'.repeat(64);
    const closeoutMode = new URLSearchParams(location.search).get('closeout');
    let closeoutChanged = false;
    let archive = { job_id: 'job-1', revision: 0, archived_at: closeoutMode === 'archived' ? NOW : null, updated_at: closeoutMode === 'archived' ? NOW : null };
    const count = Number(new URLSearchParams(location.search).get('jobs') ?? 6);
    const purchaseCount = Number(new URLSearchParams(location.search).get('job-purchases') ?? 0);
    const offer = (n: number): QuoteSignoffSummary => ({
        signoff_id: 'offer-' + n, quote_id: 'Q' + n, quote_label: 'Drawings ' + n, quote_reference: 'Q-' + n, quote_version: 2, quote_revision: 1,
        customer: 'Morgan Studio', amount: '120.0000', net: '100.0000', vat_amount: '20.0000', currency: 'GBP', scope: 'Three drawings.', task_title: 'Deliver drawings',
        invoice_ref: 'INV-' + n, issued_on: '2026-10-01', due_on: '2026-10-10', state: 'released', availability: 'current', created_at: NOW - 86400000, expires_at: NOW + 604800000,
        responded_at: NOW - 80000000, released_at: NOW - 70000000, endpoint_id: 'ep-' + n, task_id: 'task-' + n, invoice_id: 'invoice-' + n, can_request_completion: true,
        follow_up: { checked_at: NOW, task: { availability: 'current', title: 'Deliver drawings', done: false }, invoice: { availability: 'current', status: 'open', amount_paid: '20.1234', outstanding: '99.8766', due_on: '2026-10-10', overdue: true } },
    });
    const jobs: CustomerJob[] = Array.from({ length: count }, (_, i) => {
        const invoice = offer(i + 1);
        return {
            job_id: 'job-' + (i + 1), created_at: NOW - i, customer: invoice.customer, quote_label: invoice.quote_label, quote_reference: invoice.quote_reference, currency: 'GBP',
            agreed_scope: invoice.scope, agreed_total: '120.0000', offer: invoice, agreement: invoice, invoices: [invoice], work: 'in_progress',
            payment: { status: 'part_paid', amount_paid: '20.1234', outstanding: '99.8766', has_unpaid_balance: true, overdue: true }, completion: null, completion_matches_agreement: false,
            offer_reply: 'received', waiting_customer: false, needs_owner_review: i === 1, corrections: false, needs_attention: false, can_request_completion: true,
        };
    });
    if (jobs[0])
        jobs[0].invoices.push({ ...offer(100), quote_id: 'Q1', amount: '15.1234', net: '15.1234', vat_amount: '0.0000', follow_up: { checked_at: NOW, task: { availability: 'current', title: 'Deliver drawings', done: false }, invoice: { availability: 'current', status: 'open', amount_paid: '0.0000', outstanding: '15.1234', due_on: '2026-10-10', overdue: true } } });
    const payment = { payment_id: 'P1', amount: '20.1234', received_on: '2026-10-11', method: 'bank transfer', reference: 'PAY-1' };
    const selected = (id: string) => jobs.flatMap(j => j.invoices).find(i => i.signoff_id === id)!;
    const history = (id: string): CustomerPaymentHistory => { const i = selected(id); return { signoff_id: id, invoice_id: i.invoice_id!, invoice_ref: i.invoice_ref, business_name: 'Studio', customer: i.customer, quote_label: i.quote_label, quote_reference: i.quote_reference, currency: i.currency, total: i.amount, captured_at: NOW, invoice: i.follow_up!.invoice, payments: [payment], consistency: 'matched', snapshot_hash: hash }; };
    const statement = (job: CustomerJob): CustomerJobPaymentStatement => ({ format: 'recued.customer-job-payment-statement', version: 2, captured_at: NOW, statement_hash: hash, job_id: job.job_id, business_name: 'Studio', customer: job.customer, quote_label: job.quote_label, quote_reference: job.quote_reference, currency: 'GBP', invoiced_total: '120.0000', amount_paid: '20.1234', outstanding: '99.8766', invoices: [{ signoff_id: job.offer.signoff_id, invoice_id: job.offer.invoice_id!, invoice_ref: job.offer.invoice_ref, revision: 0, issued_on: '2026-10-01', due_on: '2026-10-10', total: '120.0000', amount_paid: '20.1234', outstanding: '99.8766', payments: [payment] }] });
    const accounts = Array.from({ length: 8 }, (_, i) => ({ account_id: 'account-' + i, revision: 1, customer: i === 0 ? 'Morgan Studio' : 'Customer ' + i, job_ids: jobs.slice(0, 2).map(j => j.job_id), created_at: NOW, updated_at: NOW }));
    const completions: QuoteCompletionSummary[] = Array.from({ length: Number(new URLSearchParams(location.search).get('completions') ?? 0) }, (_, i) => ({
        completion_id: 'completion-' + (i + 1),signoff_id: 'offer-1',root_signoff_id: 'offer-1',customer: 'Morgan Studio',quote_label: 'Delivery ' + (i + 1),business_name: 'Studio',
        agreed_scope: 'Three drawings.',delivery_summary: 'Delivered three drawings.',customer_preview: 'Saved delivery.',state: 'accepted',availability: 'current',
        created_at: Date.now() - i * 1000,expires_at: Date.now() + 86400000,endpoint_id: 'completion-ep-' + i,
        response: { decision: 'accepted',received_at: 1,recorded_at: 2 },owner_action: null,review: 'waiting',
    }));
    fixture.__receptionFixture = async (method, raw) => {
        const args = (raw ?? {}) as Record<string, any>; // Test transport payload; each response below matches its production contract.
        if (!method.startsWith('reception.'))
            return;
        calls.push({ method, args: structuredClone(args) });
        if(new URLSearchParams(location.search).get('customer_fail')===method)return {error:{code:'UNAVAILABLE',message:'Follow-ups unavailable.'}};
        if (fixture.__customerUxHold === method) {
            fixture.__customerUxHold = undefined;
            await new Promise<void>(resolve => { fixture.__customerUxRelease = resolve; });
        }
        try {
            let result: unknown;
            if (method === 'reception.jobs.list') {
                const matches = jobs.filter(j => (!args.search || (j.customer + j.quote_label).toLowerCase().includes(args.search.toLowerCase())) && (!args.filter || args.filter === 'all' || args.filter === 'owner_review' && j.needs_owner_review || args.filter === 'overdue' && j.payment.overdue));
                const start = Number(args.cursor ?? 0);
                result = { captured_at: NOW, jobs: matches.slice(start, start + 50), ...(start + 50 < matches.length ? { next_cursor: String(start + 50) } : {}) };
            }
            else if (method === 'reception.jobs.closeout.get') {
                const job = jobs.find(j => j.job_id === args.job_id) ?? null;
                const report: CustomerJobCloseoutReport = {
                    job_id: args.job_id, captured_at: NOW, job, archive: { ...archive, job_id: args.job_id },
                    can_archive: closeoutMode === 'ready',
                    blockers: closeoutMode ? [] : ['Finish the open task.', 'Review the unpaid invoice.'],
                    snapshot_hash: hash, reminders: { saved_schedules: 0, uncertain_sends: 1 }, events: [], has_older_events: false,
                };
                if (closeoutMode === 'stale' && job?.job_id === 'job-1') {
                    const invoices = Array.from({ length: 8 }, (_, index): QuoteSignoffSummary => {
                        const number = String(index + 1).padStart(2, '0');
                        const unpaid = closeoutChanged && index === 7;
                        return {
                            ...job.invoices[0]!, invoice_id: 'milestone-invoice-' + number, invoice_ref: 'INV-M' + number,
                            follow_up: {
                                checked_at: NOW,
                                task: { availability: 'current', title: 'Deliver drawings', done: true },
                                invoice: {
                                    availability: 'current', status: unpaid ? 'open' : 'settled',
                                    amount_paid: unpaid ? '85.0000' : '120.0000', outstanding: unpaid ? '35.0000' : '0.0000',
                                    due_on: '2026-12-18', overdue: false,
                                },
                            },
                        };
                    });
                    report.job = {
                        ...job, work: 'complete', invoices, agreed_total: '960.0000',
                        payment: {
                            ...job.payment, status: closeoutChanged ? 'part_paid' : 'paid',
                            amount_paid: closeoutChanged ? '925.0000' : '960.0000',
                            outstanding: closeoutChanged ? '35.0000' : '0.0000',
                            refund_due: '0.0000', overdue: false, has_unpaid_balance: closeoutChanged,
                        },
                    };
                    report.can_archive = !closeoutChanged;
                    report.blockers = closeoutChanged ? ['Record payment or reviewed credits for every unpaid invoice.'] : [];
                    report.snapshot_hash = closeoutChanged ? null : hash;
                    report.reminders = { saved_schedules: 3, uncertain_sends: 0 };
                }
                result = report;
            }
            else if (method === 'reception.jobs.purchase.list' && purchaseCount) {
                const job = jobs.find(j => j.job_id === args.job_id);
                if (!job) return { error: { code: 'UNAVAILABLE', message: 'Job unavailable.' } };
                const requests = Array.from({ length: purchaseCount }, (_, i): PurchaseRequest => ({
                    id: 'purchase-' + (i + 1), job_id: job.job_id, job_label: job.quote_label, revision: 1,
                    supplier: 'Supplier ' + (i + 1), supplier_email: 'supplier@example.test', approver_email: 'approver@example.test',
                    description: 'Materials for the drawings', amount: ((i + 1) * 75).toFixed(2), currency: job.currency, needed_on: '2026-10-30',
                    state: i === 0 ? 'waiting' : 'draft', quote_available: true,
                    quote: { file_id: 'quote-' + i, filename: 'Quote.pdf', version_key: 'latest', version_saved_at: NOW, content_hash: hash, size_bytes: 100 },
                }));
                result = { requests };
            }
            else if (method === 'reception.jobs.archive' || method === 'reception.jobs.restore') {
                if (args.job_id !== archive.job_id || args.expected_revision !== archive.revision || method.endsWith('.archive') && (args.expected_snapshot_hash !== hash || args.confirmed !== true))
                    return { error: { code: 'CONFLICT', message: 'Closeout changed. Recheck it before trying again.' } };
                if (closeoutMode === 'stale' && method === 'reception.jobs.archive') {
                    closeoutChanged = true;
                    return { error: { code: 'resource_changed', message: 'This job changed. Recheck closeout before archiving.' } };
                }
                archive = { job_id: args.job_id, revision: archive.revision + 1, archived_at: method.endsWith('.archive') ? NOW : null, updated_at: NOW };
                result = archive;
            }
            else if (method === 'reception.jobs.timeline') {
                result = { job_id: args.job_id, captured_at: NOW, snapshot_hash: hash, job: jobs.find(j => j.job_id === args.job_id), events: Array.from({ length: 50 }, (_, i) => ({ event_id: 'event-' + i, category: 'agreements', kind: 'offer_prepared', title: 'Quote prepared', recorded_at: NOW - i, business_date: null, signoff_id: 'offer-1', details: [] })), total_events: 50, matching_events: 50, billing_available: true, issues: [], notes: [], schedules: [] };
            }
            else if (method === 'reception.accounts.list')
                result = { accounts };
            else if (method === 'reception.accounts.get')
                result = accounts.find(a => a.account_id === args.account_id);
            else if (method === 'reception.accounts.work') {
                const account = accounts.find(a => a.account_id === args.account_id);
                if (!account) return { error: { code: 'UNAVAILABLE', message: 'Account unavailable.' } };
                result = {
                    account_id: account.account_id, customer: account.customer, linked_job_count: account.job_ids.length,
                    unavailable_job_count: 0,
                    jobs: jobs.filter(job => account.job_ids.includes(job.job_id)).map(job => ({
                        job_id: job.job_id, quote_label: job.quote_label, quote_reference: job.quote_reference,
                        group: 'in_progress', next: { kind: 'view_activity' },
                        milestone: { title: 'Work in progress', recorded_at: job.created_at },
                    })),
                };
            }
            else if (method === 'reception.accounts.statement') {
                const account = accounts.find(a => a.account_id === args.account_id)!;
                result = { format: 'recued.customer-account-statement', version: 1, captured_at: NOW, statement_hash: hash, account_id: account.account_id, account_revision: 1, business_name: 'Studio', customer: account.customer, jobs: jobs.slice(0, 2).map(statement), balances: [{ currency: 'GBP', invoiced_total: '240.0000', amount_paid: '40.2468', amount_credited: '0.0000', amount_refund_credited: '0.0000', amount_refunded: '0.0000', net_received: '40.2468', outstanding: '199.7532', refund_due: '0.0000' }] } satisfies CustomerAccountStatement;
            }
            else if (method === 'reception.jobs.payment.statement')
                result = statement(jobs.find(j => j.job_id === args.job_id)!);
            else if (method === 'reception.signoff.payment.history')
                result = history(args.signoff_id);
            else if (method === 'reception.signoff.payment.receipt') {
                const h = history(args.signoff_id);
                result = { format: 'recued.customer-payment-receipt', version: 1, captured_at: NOW, receipt_hash: hash, signoff_id: h.signoff_id, invoice_id: h.invoice_id, invoice_ref: h.invoice_ref, business_name: h.business_name, customer: h.customer, quote_label: h.quote_label, quote_reference: h.quote_reference, currency: h.currency, total: h.total, payment, amount_paid: '20.1234', outstanding: '99.8766', due_on: '2026-10-10' } satisfies CustomerPaymentReceipt;
            }
            else if (method.endsWith('.reminders.list'))
                result = { reminders: [] };
            else if (method === 'reception.signoff.invoice.credit.history')
                result = { credits: [] };
            else if (method === 'reception.signoff.refund.history')
                result = { actions: [] };
            else if (method.endsWith('.correction.history'))
                result = { corrections: [] };
            else if (method === 'reception.accounts.contact.get')
                result = { account_id: args.account_id, revision: 0, contact: {} };
            else if (method === 'reception.signoff.quotes')
                result = { quotes: [], truncated: false };
            else if (method === 'reception.signoff.list')
                result = { signoffs: jobs.flatMap(j => j.invoices).filter(i => !args.signoff_id || i.signoff_id === args.signoff_id), truncated: false };
            else if (method === 'reception.signoff.completion.list') {
                const start = Number(args.cursor ?? 0);
                result = { completions: completions.slice(start,start+50),...(start+50 < completions.length ? { next_cursor: String(start+50) } : {}) };
            }
            else if (method === 'reception.inbox.list')
                result = { items: [] };
            else
                return;
            return { result };
        }
        catch (error) {
            return { error: { code: 'FIXTURE', message: String(error) } };
        }
    };
};
