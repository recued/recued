import {
  customerDayText, exactAmountText, type Conn, type CustomerJobCloseoutReport, type QuoteSignoffSummary, type ServerRpcRegistry,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { customerInvoiceRecordAddress } from '../data/records-navigation.js';
import { CUSTOMER_JOB_CLOSEOUT_STYLES } from './customer-job-closeout-styles.js';
import { focusCustomerWorkspace, restoreCustomerWorkspaceControl } from './customer-workspace-focus.js';
import { receptionInboxTargetAddress, receptionSignoffAddress } from './navigation.js';

export type CustomerJobCloseoutConn = Conn<Pick<ServerRpcRegistry,
  'reception.jobs.closeout.get' | 'reception.jobs.archive' | 'reception.jobs.restore'>>;

const link = (label: string, href: string) => `<a href="${e(href)}">${e(label)}</a>`;
const fact = (label: string, value: string) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`;
const money = (amount: string | null | undefined, currency: string) => amount == null ? 'Unavailable' : exactAmountText(amount, currency);
const invoiceNeedsReview = (invoice: QuoteSignoffSummary): boolean => {
  const balance = invoice.follow_up?.invoice;
  return balance?.availability !== 'current' || balance.outstanding !== '0.0000'
    || !!balance.refund_due && balance.refund_due !== '0.0000';
};

const renderBlockers = (report: CustomerJobCloseoutReport) => {
  if (!report.blockers.length) return '';
  const job = report.job;
  const actions: string[] = [];
  for (const invoice of job?.invoices ?? []) {
    if (invoice.invoice_id && invoiceNeedsReview(invoice)) {
      actions.push(link('Review invoice ' + invoice.invoice_ref, customerInvoiceRecordAddress(invoice.invoice_id)));
    }
  }
  if (job?.agreement?.task_id) actions.push(link('Open task', '#data/task/' + encodeURIComponent(job.agreement.task_id)));
  if (job?.needs_owner_review) {
    const target = job.completion_matches_agreement && job.completion?.review === 'waiting'
      ? job.completion.completion_id : job.offer.signoff_id;
    actions.push(link('Review customer reply', receptionInboxTargetAddress(target)));
  }
  if (job) actions.push(link('Review sign-off request', receptionSignoffAddress(job.offer.signoff_id)));
  if (report.reminders.uncertain_sends) actions.push(link('Check email outcome', '#mail'));
  return `<section class="closeout-card" data-closeout-blockers aria-label="Before you archive">
    <h4>Before you archive</h4>
    <ul data-closeout-checklist>${report.blockers.map(reason => `<li>${e(reason)}</li>`).join('')}</ul>
    ${actions.length ? `<nav class="closeout-blocker-links" aria-label="Resolve closeout blockers">${actions.join('')}</nav>` : ''}
  </section>`;
};

const renderFacts = (job: NonNullable<CustomerJobCloseoutReport['job']>) => {
  const reply = job.completion;
  const completion = !reply ? 'Not requested'
    : !job.completion_matches_agreement ? 'Belongs to earlier work'
      : reply.state === 'cancelled' ? 'Cancelled' : reply.response.decision.replaceAll('_', ' ');
  const refund = job.payment.status === 'unavailable' ? null : job.payment.refund_due ?? '0.0000';
  return `<div class="closeout-facts">
    <section class="closeout-card" aria-label="Work and customer">
      <h4>Work and customer</h4>
      <dl>${fact('Offer', job.offer.state.replaceAll('_', ' '))}
        ${fact('Work', job.work.replaceAll('_', ' '))}${fact('Customer completion', completion)}</dl>
    </section>
    <section class="closeout-card closeout-balances" aria-label="Balances">
      <h4>Balances</h4>
      ${job.agreement ? `<dl>${fact('Customer still owes', money(job.payment.outstanding, job.currency))}
        ${fact('Refund still owed', money(refund, job.currency))}</dl>` : '<p>No invoice or work was released.</p>'}
    </section>
  </div>`;
};

const renderInvoices = (job: NonNullable<CustomerJobCloseoutReport['job']>) => job.invoices.length ? `
  <section class="closeout-card">
    <h4>Invoices</h4>
    <table class="closeout-invoices" aria-label="Job invoices">
      <thead><tr><th scope="col">Invoice</th><th scope="col">Still owed</th><th scope="col">Due</th></tr></thead>
      <tbody>${job.invoices.map(invoice => {
        const balance = invoice.follow_up?.invoice;
        const current = balance?.availability === 'current' ? balance : undefined;
        return `<tr>
          <td>${invoice.invoice_id ? link(invoice.invoice_ref, customerInvoiceRecordAddress(invoice.invoice_id)) : e(invoice.invoice_ref)}</td>
          <td>${current ? e(money(current.outstanding, job.currency)) : 'Balance needs review'}</td>
          <td>${current ? e(customerDayText(current.due_on)) : '—'}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>
  </section>` : '';

const renderEvidence = ({ job, reminders, archive, events, has_older_events }: CustomerJobCloseoutReport) => `
  ${job ? `${renderInvoices(job)}
    <details class="closeout-card closeout-scope">
      <summary>${job.agreed_scope === null ? 'Offered scope' : 'Agreed scope'}</summary>
      <pre>${e(job.agreed_scope ?? job.offer.scope)}</pre>
    </details>` : ''}
  <section class="closeout-card" aria-label="Follow-ups">
    <h4>Follow-ups</h4>
    <p>${e(String(reminders.saved_schedules))} saved follow-up schedules · ${e(String(reminders.uncertain_sends))} unknown email outcomes</p>
    <p class="closeout-note">Saved schedules stay saved. Archived job reminders cannot notify, prepare email or send. Owner-paused schedules stay paused after restore. Account statements keep linked archived jobs.</p>
  </section>
  ${archive.archived_at !== null || events.length || has_older_events ? `<section class="closeout-card closeout-history">
    <h4>Recent archive history</h4>
    ${archive.archived_at !== null ? `<p>Archived ${e(formatClientDateTime(archive.archived_at))}.</p>` : ''}
    ${events.length ? `<ul>${events.map(event => `<li>${event.action === 'archive' ? 'Archived' : 'Restored'} ${e(formatClientDateTime(event.recorded_at))}</li>`).join('')}</ul>` : ''}
    ${has_older_events ? '<p class="closeout-note">Earlier archive events remain saved. This view shows the latest 50.</p>' : ''}
  </section>` : ''}`;

const message = (error: unknown) => error instanceof Error
  ? error.message : 'Job closeout could not be completed. Refresh and try again.';

/** Keep the reviewed copy outside refreshed job cards. */
export const mountCustomerJobCloseout = (opts: {
  host: HTMLElement;
  document: Document;
  conn: CustomerJobCloseoutConn;
  canOpen: () => boolean;
  onChanged: () => void;
  onStateChanged: () => void;
}) => {
  const { document: doc, conn } = opts;
  const root = doc.createElement('section');
  root.hidden = true;
  root.tabIndex = -1;
  root.setAttribute('data-job-closeout', '');
  root.setAttribute('aria-label', 'Job closeout');
  root.innerHTML = `
    <style>${CUSTOMER_JOB_CLOSEOUT_STYLES}</style>
    <h3>Job closeout</h3>
    <div class="closeout-layout">
      <div data-job-closeout-copy hidden></div>
      <aside class="closeout-decision" aria-label="Closeout decision">
        <p data-closeout-job hidden></p>
        <p class="closeout-note" data-closeout-policy>Archiving keeps records and stops this job’s reminders. Restore before starting more work.</p>
        <p data-closeout-archived-change hidden>The job changed after closeout. Restore it and review the changes.</p>
        <label><input type="checkbox"><span>I reviewed this job’s work, customer replies, balances and follow-ups.</span></label>
        <div class="closeout-controls">
          <p role="status" data-closeout-feedback></p>
          <div data-job-closeout-actions>
            <button type="button" data-closeout-archive data-primary>Archive job</button>
            <button type="button" data-closeout-restore data-primary hidden>Restore job</button>
            <button type="button" data-closeout-refresh>Recheck closeout</button>
            <button type="button" data-closeout-close aria-label="Close job closeout">Close</button>
          </div>
        </div>
      </aside>
      <div class="closeout-evidence" hidden></div>
    </div>`;
  opts.host.appendChild(root);

  const copy = root.querySelector<HTMLElement>('[data-job-closeout-copy]')!;
  const evidence = root.querySelector<HTMLElement>('.closeout-evidence')!;
  const decisionControls = root.querySelector<HTMLElement>('.closeout-controls')!;
  const status = root.querySelector<HTMLElement>('[data-closeout-feedback]')!;
  const identity = root.querySelector<HTMLElement>('[data-closeout-job]')!;
  const policy = root.querySelector<HTMLElement>('[data-closeout-policy]')!;
  const changedArchive = root.querySelector<HTMLElement>('[data-closeout-archived-change]')!;
  const confirm = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const confirmation = confirm.closest('label')!;
  const refresh = root.querySelector<HTMLButtonElement>('[data-closeout-refresh]')!;
  const archive = root.querySelector<HTMLButtonElement>('[data-closeout-archive]')!;
  const restore = root.querySelector<HTMLButtonElement>('[data-closeout-restore]')!;
  const close = root.querySelector<HTMLButtonElement>('[data-closeout-close]')!;
  const header = root.closest('[data-customer-work]')?.querySelector<HTMLElement>('[data-customer-job-header]');
  const syncHeaderTop = () => {
    if (header) root.style.setProperty('--closeout-header-top', `${Math.ceil(header.getBoundingClientRect().height) + 8}px`);
  };
  const resize = header && doc.defaultView?.ResizeObserver ? new doc.defaultView.ResizeObserver(syncHeaderTop) : undefined;
  if (header) resize?.observe(header);

  let jobId: string | null = null;
  let selected: CustomerJobCloseoutReport | null = null;
  let reviewStale = false;
  let busy = false;
  let disposed = false;
  let generation = 0;
  let returnFocus: (() => void) | undefined;

  const isArchived = () => selected?.archive.archived_at != null;
  const canConfirm = () => !busy && !reviewStale && !isArchived() && selected?.can_archive === true && !!selected.snapshot_hash;
  const controls = () => {
    const archived = isArchived();
    const ready = canConfirm();
    refresh.disabled = busy || !jobId;
    close.disabled = busy;
    policy.hidden = archived || !selected;
    confirmation.hidden = archived || !selected;
    confirm.disabled = !ready;
    archive.hidden = archived;
    archive.disabled = !ready || !confirm.checked;
    restore.hidden = !archived;
    restore.disabled = busy || reviewStale || !archived;
    opts.onStateChanged();
  };
  const feedback = (text: string, problem = false) => {
    status.textContent = text;
    status.toggleAttribute('data-problem', problem);
  };
  const finish = () => {
    root.hidden = true;
    selected = null;
    jobId = null;
    reviewStale = false;
    confirm.checked = false;
    generation++;
    controls();
    returnFocus?.();
  };
  const render = (report: CustomerJobCloseoutReport | null) => {
    const job = report?.job;
    identity.textContent = job ? `${job.quote_label} — ${job.customer}` : '';
    identity.hidden = !job || !!header;
    changedArchive.hidden = !job?.archive?.needs_review;
    copy.innerHTML = report ? renderBlockers(report) + (job ? renderFacts(job) : '') : '';
    copy.hidden = !copy.childElementCount;
    evidence.innerHTML = report ? renderEvidence(report) : '';
    evidence.hidden = !report;
  };
  const load = async (id: string, trigger?: HTMLElement) => {
    if (disposed || busy) return;
    const priorFocus = doc.activeElement;
    const source = trigger ?? (root.contains(priorFocus) ? priorFocus as HTMLElement : null);
    const current = ++generation;
    const recheckingStaleReview = reviewStale;
    let blockers: HTMLElement | null = null;
    busy = true;
    confirm.checked = false;
    controls();
    feedback('Loading current closeout…');
    try {
      const report = await conn('reception.jobs.closeout.get', { job_id: id });
      if (disposed || current !== generation) return;
      if (report.job_id !== id || report.archive.job_id !== id || (report.job && report.job.job_id !== id)) {
        throw new Error('The closeout belongs to another job. Recheck closeout and try again.');
      }
      selected = report;
      reviewStale = false;
      render(report);
      if (recheckingStaleReview) blockers = copy.querySelector<HTMLElement>('[data-closeout-blockers]');
      if (isArchived()) feedback('This job is archived. Restore keeps its history.');
      else if (report.can_archive && report.snapshot_hash) feedback('This job is ready for your closeout review.');
      else feedback('Finish the listed items before archiving.', true);
    } catch (error) {
      if (!disposed && current === generation) {
        selected = null;
        render(null);
        feedback(message(error), true);
      }
    } finally {
      if (!disposed && current === generation) {
        busy = false;
        controls();
        if (!trigger) focusCustomerWorkspace(root);
        else {
          restoreCustomerWorkspaceControl(doc, source, [refresh], priorFocus);
          if (blockers && doc.activeElement === refresh) focusCustomerWorkspace(blockers);
        }
      }
    }
  };
  const mutate = async (action: 'archive' | 'restore', source: HTMLButtonElement) => {
    const target = selected;
    if (disposed || busy || reviewStale || !target || !opts.canOpen()) return;
    if (action === 'archive' ? !canConfirm() || !confirm.checked : !isArchived()) return;
    const priorFocus = doc.activeElement;
    let failed = false;
    busy = true;
    controls();
    feedback(action === 'archive' ? 'Archiving job…' : 'Restoring job…');
    try {
      const result = action === 'archive'
        ? await conn('reception.jobs.archive', {
          job_id: target.job_id, expected_revision: target.archive.revision,
          expected_snapshot_hash: target.snapshot_hash!, confirmed: true,
        })
        : await conn('reception.jobs.restore', { job_id: target.job_id, expected_revision: target.archive.revision });
      if (disposed) return;
      if (result.job_id !== target.job_id || result.revision !== target.archive.revision + 1
        || (result.archived_at !== null) !== (action === 'archive')) {
        throw new Error('The archive result could not be confirmed. Recheck closeout before trying again.');
      }
      busy = false;
      finish();
      opts.onChanged();
    } catch (error) {
      if (!disposed) {
        failed = true;
        confirm.checked = false;
        reviewStale = true;
        feedback(message(error), true);
      }
    } finally {
      if (!disposed) {
        busy = false;
        controls();
        if (failed) {
          restoreCustomerWorkspaceControl(doc, source, [refresh], priorFocus);
          if (doc.activeElement === refresh) decisionControls.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  };

  refresh.addEventListener('click', () => { if (jobId) void load(jobId, refresh); });
  archive.addEventListener('click', () => { void mutate('archive', archive); });
  restore.addEventListener('click', () => { void mutate('restore', restore); });
  close.addEventListener('click', () => { if (!busy) finish(); });
  confirm.addEventListener('change', controls);
  controls();
  return {
    async open(id: string, onClosed: () => void) {
      if (disposed || busy || !opts.canOpen()) return;
      if (!root.hidden && confirm.checked) {
        feedback('Close this closeout before reviewing another job.', true);
        return;
      }
      jobId = id;
      reviewStale = false;
      returnFocus = onClosed;
      selected = null;
      render(null);
      root.hidden = false;
      syncHeaderTop();
      await load(id);
    },
    isOpen: () => !root.hidden,
    hasUnsavedChanges: () => confirm.checked,
    hasInFlightWork: () => busy,
    dispose() {
      disposed = true;
      generation++;
      resize?.disconnect();
      root.remove();
    },
  };
};
