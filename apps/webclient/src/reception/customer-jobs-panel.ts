import { CUSTOMER_JOB_WORKSPACE_STYLES } from './customer-job-workspace-styles.js';
import { customerInvoiceRecordAddress } from '../data/records-navigation.js';
import { createProjectCopyDialog, PROJECT_COPY_STYLES } from '../data/project-copy-dialog.js';
import { focusCustomerWorkspace } from './customer-workspace-focus.js';
import { receptionCustomerJobAddress,receptionSignoffAddress,receptionInboxTargetAddress,type CustomerJobTab } from './navigation.js';
import { mountCustomerReceivablesAging,type CustomerReceivablesAgingConn } from './customer-receivables-aging.js';
import { mountCustomerJobTimeline,type CustomerJobTimelineConn } from './customer-job-timeline.js';
import { mountCustomerJobCloseout,type CustomerJobCloseoutConn } from './customer-job-closeout.js';
import { customerDayText, customerRefundBalanceLines, exactAmountText } from '@recued/contracts';
import { renderActionIcon, stampZone } from '@recued/ui-shared';
import { CUSTOMER_JOB_FILTERS, QUOTE_SIGNOFF_SEARCH_MAX, type Conn, type ServerRpcRegistry,
  type CustomerJob, type CustomerJobArchiveFilter, type CustomerJobFilter, type CustomerJobsListResult, type PurchaseRequest } from '@recued/contracts';
import type { QuoteSignoffConn } from './quote-signoff-panel.js';
import { mountQuoteCompletionReminders,type QuoteCompletionReminderOptions } from './quote-completion-reminders.js';
import { mountQuotePaymentReminders } from './quote-payment-reminders.js';
import { mountQuoteCompletionPanel, type CompletionFileCallers } from './quote-completion-panel.js';
import { appendCustomerCorrections } from './customer-completion-corrections.js';
import { guardCustomerHistoryInteraction } from './customer-history-interaction.js';
import { mountCustomerAccountsPanel,type CustomerAccountsConn } from './customer-accounts-panel.js';
import { mountCustomerJobPaymentStatement } from './customer-job-payment-statement.js';
import { mountCustomerPaymentHistory } from './customer-payment-history.js';
import { mountQuoteSignoffReceipt } from './quote-signoff-receipt.js';
import { createCustomerJobBalanceDialog, type CustomerJobBalanceConn } from './customer-job-balance-dialog.js';
import { createPurchaseRequestDialog, purchaseState, type PurchaseRequestCallers, type PurchaseRequestOptions } from './purchase-requests.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { canRecordSignoffPayment,createQuoteSignoffPayment,type QuoteSignoffPaymentOptions } from './quote-signoff-payment.js';

export type CustomerJobsConn = CustomerJobBalanceConn & CustomerReceivablesAgingConn & CustomerJobTimelineConn & CustomerJobCloseoutConn & CustomerAccountsConn & QuoteSignoffConn & Conn<Pick<ServerRpcRegistry,
  'reception.jobs.list' | 'reception.jobs.payment.statement' | 'reception.jobs.payment.statement.draft'
  | 'reception.jobs.project.start' | 'work_entity.list' | 'work_entity.project.copy.source'>>;
const filters: Record<CustomerJobFilter,string> = { all: 'All jobs',waiting_customer: 'Waiting on the customer',
  owner_review: 'Needs owner review',in_progress: 'Work in progress',corrections: 'Corrections requested',
  complete: 'Work complete',unpaid: 'Unpaid balance',overdue: 'Overdue payment',needs_attention: 'Needs attention' };
const archiveLabels: Record<CustomerJobArchiveFilter, string> = {
  active: 'Active jobs',
  archived: 'Archived jobs',
  all: 'Active and archived jobs',
};
const workLabels: Record<CustomerJob['work'],string> = { not_released: 'Work not released',in_progress: 'Work in progress',complete: 'Work complete',unavailable: 'Work status unavailable' };

export interface CustomerJobsBoardState { search: string;filter: CustomerJobFilter;archive: CustomerJobArchiveFilter;cursor?: string;previous: Array<string | undefined> }
export interface CustomerJobsPanelOptions { host: HTMLElement;document: Document;conn: CustomerJobsConn;payment?: QuoteSignoffPaymentOptions;reminders?: QuoteCompletionReminderOptions;
  completionFiles?: CompletionFileCallers;
  purchases?: Omit<PurchaseRequestOptions, 'document' | 'changed'>;
  jobId?: string;tab?: CustomerJobTab;workspace?: 'accounts' | 'receivables';initialState?: CustomerJobsBoardState;
  /** Returns the primary link already shown in the workspace header, if any. */
  onJobLoaded?: (job: CustomerJob) => string | void;onOpenJob?: (id: string,tab: CustomerJobTab) => void;onCloseWorkspace?: () => void;onBoardStateChanged?: () => void }
export const mountCustomerJobsPanel = (opts: CustomerJobsPanelOptions) => {
  const { document: doc,conn } = opts;
  const root = doc.createElement('section');root.setAttribute('data-customer-jobs','');if(opts.jobId)root.setAttribute('data-job-detail','');opts.host.appendChild(root);
  if (!opts.jobId && !opts.workspace) root.setAttribute('data-customer-jobs-board', '');
  const add = (tag: string,text: string,host: HTMLElement = root) => { const node = doc.createElement(tag);node.textContent = text;host.appendChild(node);return node; };
  const button = (text: string,host: HTMLElement = root) => { const node = doc.createElement('button');node.type = 'button';node.textContent = text;host.appendChild(node);return node; };
  const link = (text: string,href: string,host: HTMLElement) => { const node = add('a',text,host);node.setAttribute('href',href);return node; };
  const projectDialog = createProjectCopyDialog(doc);
  if (opts.jobId) add('style', PROJECT_COPY_STYLES);
  const focusKey = (node: HTMLElement) => node.getAttribute('data-job-action') ?? node.getAttribute('href')
    ?? (node.tagName === 'SUMMARY' ? 'disclosure:'+(node.closest('[data-job-disclosure]')?.getAttribute('data-job-disclosure') ?? 'scope') : null);
  add('style',`[data-customer-jobs]{display:grid;gap:18px;max-width:1100px}
    [data-customer-jobs] [hidden]{display:none!important}
    [data-customer-jobs] h2,[data-customer-jobs] h3,[data-customer-jobs] p{margin:0}
    [data-customer-jobs] form,[data-customer-jobs] label,[data-customer-jobs] [data-job-list]{display:grid;gap:10px}
    [data-customer-jobs] article{display:grid;gap:12px;padding:18px;border:1px solid var(--border);border-radius:12px;min-width:0}
    [data-customer-jobs] .job-statuses{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
    [data-customer-jobs] .job-statuses>div{display:grid;gap:6px;align-content:start;min-width:0;padding:12px;background:var(--surface-sunk);border-radius:8px}
    [data-customer-jobs] .job-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    [data-customer-jobs] input,[data-customer-jobs] select,[data-customer-jobs] textarea{max-width:100%;width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--fg);font:inherit}
    [data-customer-jobs] input[type=checkbox]{width:auto}
    [data-customer-jobs] [data-completion-reminders],[data-customer-jobs] [data-completion-reminder-queue],[data-customer-jobs] [data-completion-reminder-editor],[data-customer-jobs] [data-payment-reminders],[data-customer-jobs] [data-payment-reminder-queue],[data-customer-jobs] [data-payment-reminder-editor]{display:grid;gap:12px}
    [data-customer-jobs] [data-completion-reminders] .signoff-actions{display:flex;flex-wrap:wrap;gap:10px}
    [data-customer-jobs] button{padding:9px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--fg);cursor:pointer;width:fit-content}
    [data-customer-jobs] button:disabled{opacity:.6;cursor:default}
    [data-customer-jobs] pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
    [data-customer-jobs] :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    [data-jobs-board]{display:grid;gap:16px;min-width:0}
    [data-customer-jobs] a{color:var(--accent);text-underline-offset:3px}
    [data-customer-jobs] .job-billing-list{display:grid}
    [data-customer-jobs] .job-invoice{display:grid;gap:10px;padding:14px;border:1px solid var(--border);border-radius:8px}
    @media(max-width:640px){[data-customer-jobs] .job-statuses{grid-template-columns:1fr}}
    ${CUSTOMER_JOB_WORKSPACE_STYLES}
  `);
  const board = add('div', '');
  board.setAttribute('data-jobs-board', '');
  board.hidden = !!opts.workspace;
  const toolbar = opts.jobId ? board : add('header', '', board);
  if (!opts.jobId) toolbar.className = 'job-board-toolbar';
  const heading = add('h2', opts.jobId ? 'Customer job' : 'Customer jobs', toolbar);

  const form = doc.createElement('form');
  form.setAttribute('aria-label', 'Find customer jobs');
  form.hidden = !!opts.jobId;
  toolbar.appendChild(form);
  const searchField = add('div', '', form);
  searchField.className = 'job-search-field';
  const search = doc.createElement('input');
  search.type = 'search';
  search.maxLength = QUOTE_SIGNOFF_SEARCH_MAX;
  search.placeholder = 'Customer or ref.';
  search.setAttribute('aria-label', 'Search customer, quote or invoice');
  searchField.appendChild(search);
  const submit = button('Search', searchField);
  submit.type = 'submit';
  submit.setAttribute('aria-label', 'Search jobs');
  const refresh = button('', form);
  refresh.className = 'job-board-refresh';
  refresh.setAttribute('aria-label', 'Refresh jobs');
  refresh.title = 'Refresh jobs';
  refresh.innerHTML = renderActionIcon('refresh');
  const filterToggle = button('Filters', form);
  filterToggle.setAttribute('aria-expanded', 'false');
  filterToggle.setAttribute('aria-controls', 'customer-jobs-filters');
  const filterFields = add('div', '', form);
  filterFields.id = 'customer-jobs-filters';
  filterFields.className = 'job-filter-fields';
  filterFields.hidden = true;
  const setFiltersOpen = (open: boolean) => {
    filterFields.hidden = !open;
    filterToggle.setAttribute('aria-expanded', String(open));
  };
  filterToggle.addEventListener('click', () => setFiltersOpen(filterFields.hidden));
  filterFields.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    setFiltersOpen(false);
    filterToggle.focus();
  });
  const filter = doc.createElement('select');
  filter.id = 'customer-jobs-status';
  const statusField = add('div', '', filterFields);
  add('label', 'Show jobs', statusField).setAttribute('for', filter.id);
  statusField.appendChild(filter);
  for (const value of CUSTOMER_JOB_FILTERS) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = filters[value];
    filter.appendChild(option);
  }
  const archiveFilter = doc.createElement('select');
  archiveFilter.id = 'customer-jobs-history';
  const historyField = add('div', '', filterFields);
  add('label', 'Job history', historyField).setAttribute('for', archiveFilter.id);
  historyField.appendChild(archiveFilter);
  for (const [value, text] of Object.entries(archiveLabels)) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = text;
    archiveFilter.appendChild(option);
  }
  const applyFilters = button('Apply filters', filterFields);
  applyFilters.type = 'submit';

  const accountsOpen = button('Customer accounts');accountsOpen.hidden = true;
  const agingOpen = button('Receivables aging');agingOpen.hidden = true;
  const retryJob=button('Retry job view',board);retryJob.hidden=true;retryJob.addEventListener('click',()=>{if(!loading)void load();});
  const resultsBar = opts.jobId ? board : add('div', '', board);
  if (!opts.jobId) resultsBar.className = 'job-board-results';
  const resultsStatus = opts.jobId ? board : add('div', '', resultsBar);
  if (!opts.jobId) resultsStatus.className = 'job-board-result-status';
  const message = add('p', opts.jobId ? 'Loading this job…' : 'Loading customer jobs…', resultsStatus);
  const announcement = opts.jobId ? message : resultsStatus;
  announcement.setAttribute('role', 'status');
  announcement.setAttribute('aria-live', 'polite');
  announcement.tabIndex = -1;
  const appliedFilters = add('p', '', resultsStatus);
  appliedFilters.className = 'job-board-applied-filters';
  appliedFilters.hidden = true;
  const paging = add('nav', '', resultsBar);
  paging.setAttribute('aria-label', 'Customer jobs pages');
  paging.className = 'job-board-paging';
  const newer = button('Newer', paging);
  newer.setAttribute('aria-label', 'Newer jobs');
  const older = button('Older', paging);
  older.setAttribute('aria-label', 'Older jobs');
  const list = add('div', '', board);
  list.setAttribute('data-job-list', '');
  const historyInteraction = guardCustomerHistoryInteraction(doc, list);
  let disposed = false;let loading = false;let generation = 0;let nextCursor: string | undefined;
  type Page = { cursor?: string;previous: Array<string | undefined> };
  let page: Page = { cursor: opts.initialState?.cursor,previous: opts.initialState?.previous ?? [] };let pending: Page | undefined;
  let query: { search: string;filter: CustomerJobFilter;archive: CustomerJobArchiveFilter } = { search: opts.initialState?.search ?? '',filter: opts.initialState?.filter ?? 'all',archive: opts.initialState?.archive ?? 'active' };
  search.value = query.search;filter.value = query.filter;archiveFilter.value = query.archive;
  let aging: ReturnType<typeof mountCustomerReceivablesAging> | null = null;
  let timeline: ReturnType<typeof mountCustomerJobTimeline> | null = null;
  let timelineReceiptReturn: (() => void) | undefined;
  let closeout: ReturnType<typeof mountCustomerJobCloseout> | null = null;
  let displayedQuery = { ...query };let hasLoaded = false;
  const changed = () => { if (!disposed) { void load();reminders?.update();paymentReminders?.update();accounts.update(); } };
  const completions = mountQuoteCompletionPanel({ document: doc,host: root,conn,editorOnly: true,reminders: !!opts.reminders,onChanged: changed,
    ...(opts.completionFiles ? { fileCallers: opts.completionFiles } : {}) });
  const reminders = opts.reminders ? mountQuoteCompletionReminders({ ...opts.reminders,autoLoad: false,editorOnly: true,host: root,document: doc,conn,
    canReviewEmail: (): boolean => !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen() && !accounts.hasOpenEmail() && !accounts.hasInFlightWork() && !paymentReminders?.hasOpenEmail() && !paymentReminders?.hasInFlightWork() && !paymentHistory.hasOpenEmail() && !paymentHistory.hasInFlightWork() && !paymentStatement.hasOpenEmail() && !paymentStatement.hasInFlightWork() }) : null;
  const paymentReminders = opts.reminders ? mountQuotePaymentReminders({ ...opts.reminders,autoLoad: false,editorOnly: true,host: root,document: doc,conn,
    canReviewEmail: (): boolean => !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen() && !accounts.hasOpenEmail() && !accounts.hasInFlightWork() && !reminders?.hasOpenEmail() && !reminders?.hasInFlightWork() && !paymentHistory.hasOpenEmail() && !paymentHistory.hasInFlightWork() && !paymentStatement.hasOpenEmail() && !paymentStatement.hasInFlightWork() }) : null;
  const paymentHistory = mountCustomerPaymentHistory({ host: root,document: doc,conn,mail: opts.reminders?.mail,payment: opts.payment,onCorrected: changed,
    canReviewEmail: (): boolean => !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen() && !accounts.hasOpenEmail() && !accounts.hasInFlightWork() && !reminders?.hasOpenEmail() && !reminders?.hasInFlightWork()
      && !paymentReminders?.hasOpenEmail() && !paymentReminders?.hasInFlightWork()
      && !paymentStatement.hasOpenEmail() && !paymentStatement.hasInFlightWork() });
  const paymentStatement = mountCustomerJobPaymentStatement({ host: root,document: doc,conn,mail: opts.reminders?.mail,
    canReviewEmail: (): boolean => !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen() && !accounts.hasOpenEmail() && !accounts.hasInFlightWork() && !reminders?.hasOpenEmail() && !reminders?.hasInFlightWork()
      && !paymentReminders?.hasOpenEmail() && !paymentReminders?.hasInFlightWork()
      && !paymentHistory.hasOpenEmail() && !paymentHistory.hasInFlightWork() });
  const accounts = mountCustomerAccountsPanel({ host: root,document: doc,conn,mail: opts.reminders?.mail,payment: opts.payment,now: opts.reminders?.now,onChanged: changed,
    onStateChanged: () => { queueMicrotask(() => { if (!disposed) controls(); }); },
    canReviewEmail: (): boolean => !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen() && !reminders?.hasOpenEmail() && !reminders?.hasInFlightWork()
      && !paymentReminders?.hasOpenEmail() && !paymentReminders?.hasInFlightWork()
      && !paymentHistory.hasOpenEmail() && !paymentHistory.hasInFlightWork()
      && !paymentStatement.hasOpenEmail() && !paymentStatement.hasInFlightWork() });
  accountsOpen.addEventListener('click',() => { if (!boardBusy() && !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen()) void accounts.open(() => accountsOpen.focus()); });
  let receiptReturnJob: string | null = null;
  const receipts = mountQuoteSignoffReceipt({ document: doc,host: root,timeZone: opts.payment?.serverTimeZone,
    read: id => conn('reception.signoff.receipt',{ signoff_id: id }),returnFocus: () => {
      if (disposed) return;
      if (timelineReceiptReturn) { const back = timelineReceiptReturn;timelineReceiptReturn = undefined;back();return; }
      for (const target of root.querySelectorAll<HTMLButtonElement>('[data-job-receipt-open]')) {
        if (target.getAttribute('data-job-receipt-open') === receiptReturnJob) { target.focus();return; }
      }
      submit.focus();
    } });
  const balanceInvoice = createCustomerJobBalanceDialog(doc, conn);
  const payment = opts.payment ? createQuoteSignoffPayment({ ...opts.payment,document: doc,host: root,
    readOffer: async id => (await conn('reception.signoff.list',{ signoff_id: id })).signoffs.find(entry => entry.signoff_id === id),
    readStage: async id => {
      const history = await conn('reception.signoff.payment.history', { signoff_id: id, limit: 1 });
      return { state: 'released', invoice_id: history.invoice_id, invoice_ref: history.invoice_ref,
        currency: history.currency, amount: history.total, follow_up: { invoice: history.invoice } };
    },
    onChanged: changed,onMessage: text => { message.hidden=false;message.textContent = text; } }) : null;
  const inFlight = (): boolean => purchases?.hasInFlightWork() === true || balanceInvoice.isOpen() || projectDialog.isOpen() || aging?.hasInFlightWork() === true || timeline?.hasInFlightWork() === true || closeout?.hasInFlightWork() === true || accounts.hasInFlightWork() || paymentStatement.hasInFlightWork() || paymentHistory.hasInFlightWork() || completions.hasInFlightWork() || payment?.hasInFlightWork() === true || reminders?.hasInFlightWork() === true || paymentReminders?.hasInFlightWork() === true;
  // Keep board actions from replacing a source and its return to the captured report.
  const boardBusy = (): boolean => inFlight() || aging?.hasOpenSource() === true;
  const controls = () => {
    const busy = boardBusy();accountsOpen.disabled = busy;agingOpen.disabled = busy;submit.disabled = busy;refresh.disabled = busy;applyFilters.disabled = busy;
    const sameQuery = query.search === displayedQuery.search && query.filter === displayedQuery.filter && query.archive === displayedQuery.archive;
    newer.disabled = busy || !sameQuery || page.previous.length === 0;
    older.disabled = busy || !sameQuery || !nextCursor;
    // Keep focus on the activating control until a page is ready.
    for (const button of [newer, older]) {
      if (loading && !button.disabled) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
    paging.hidden = !!opts.jobId || (!page.previous.length && !nextCursor);
  };
  const canReviewJob = () => !accounts.hasUnsavedChanges() && !accounts.hasOpenEmail() && !paymentStatement.hasUnsavedChanges() && !paymentStatement.hasOpenEmail()
    && !paymentHistory.hasUnsavedChanges() && !paymentHistory.hasOpenEmail() && !completions.hasUnsavedChanges()
    && !reminders?.isOpen() && !reminders?.hasUnsavedChanges() && !reminders?.hasOpenEmail() && !paymentReminders?.isOpen() && !paymentReminders?.hasUnsavedChanges() && !paymentReminders?.hasOpenEmail();
  const canCloseout = () => !aging?.isOpen() && !timeline?.isOpen() && canReviewJob();
  const canTimeline = () => !aging?.isOpen() && !closeout?.isOpen() && canReviewJob();
  const canAging = () => !timeline?.isOpen() && !closeout?.isOpen() && !boardBusy() && canReviewJob();
  aging = mountCustomerReceivablesAging({ host: root,document: doc,conn,canOpen: canAging,
    onStateChanged: () => { queueMicrotask(() => { if (!disposed) controls(); }); },
    onAction: (action,row,back) => {
      if (action === 'invoice') { void paymentHistory.open(row.signoff_id,back);return; }
      timelineJob = row.job_id;void timeline?.open(row.job_id,back);
    },
  });
  agingOpen.addEventListener('click',() => {
    if (disposed || boardBusy()) return;
    if (!canAging()) { message.textContent = 'Save or close job, account, payment or email work before opening receivables aging.';return; }
    void aging?.open(() => agingOpen.focus());
  });
  timeline = mountCustomerJobTimeline({ host: root,document: doc,conn,canOpen: canTimeline,
    onStateChanged: () => { queueMicrotask(() => { if (!disposed) controls(); }); },
    onAction: (event,back) => {
      if (event.action === 'closeout' && timelineJob) { void closeout?.open(timelineJob,back);return; }
      if (!event.signoff_id) { back();return; }
      if (event.action === 'payment_history') { void paymentHistory.open(event.signoff_id,back);return; }
      timelineReceiptReturn = back;void receipts.open(event.signoff_id);
    },
  });
  closeout = mountCustomerJobCloseout({ host: root,document: doc,conn,canOpen: canCloseout,onChanged: () => {changed();if(opts.jobId) opts.onCloseWorkspace?.();},
    onStateChanged: () => { queueMicrotask(() => { if (!disposed) controls(); }); } });
  let timelineJob: string | undefined;let initialViewOpened = false;let capturedAt = Date.now();
  const dueLabel = (invoice: CustomerJob['invoices'][number]) => {
    const value = invoice.follow_up?.invoice;if (value?.availability !== 'current') return '';
    let age = 0;try { const timeZone=opts.payment?.serverTimeZone?.();if(timeZone){const day = new Intl.DateTimeFormat('sv-SE',{timeZone}).format(new Date(capturedAt));age = Math.floor((Date.parse(day+'T00:00:00Z')-Date.parse(value.due_on+'T00:00:00Z'))/86400000);} } catch { /* Keep the server-supplied overdue state when a zone is unavailable. */ }
    return `Due ${customerDayText(value.due_on)}${value.overdue ? age > 0 ? ` · ${age} ${age === 1 ? 'day' : 'days'} overdue` : ' · overdue' : ''}`;
  };
  const reviewTarget = (job: CustomerJob) => job.completion_matches_agreement && job.completion?.review === 'waiting' ? job.completion.completion_id : job.offer.signoff_id;
  const renderSummary = (job: CustomerJob) => {
    const card = add('article', '', list);
    card.setAttribute('data-job-id', job.job_id);
    card.className = 'job-summary';
    const jobLink = (text: string, tab: CustomerJobTab, host: HTMLElement) => {
      const a = link(text, receptionCustomerJobAddress(job.job_id, tab).hash, host);
      a.addEventListener('click', event => {
        const click = event as MouseEvent;
        if (opts.onOpenJob && !click.ctrlKey && !click.metaKey && !click.shiftKey && !click.altKey && !click.button) {
          event.preventDefault();
          opts.onOpenJob(job.job_id, tab);
        }
      });
      return a;
    };
    const archived = job.archive?.archived_at != null;
    const title = add('h3', '', card);
    const overview = jobLink('', 'overview', title);
    overview.setAttribute('data-job-open', job.job_id);
    add('span', `${job.quote_label} — ${job.customer}`, overview).className = 'job-summary-title';
    const metadata = [job.quote_reference, archived ? 'Archived' : '', job.needs_attention ? 'Needs attention' : ''].filter(Boolean);
    if (metadata.length) add('span', ' ' + metadata.join(' · '), overview).className = 'job-summary-meta';

    const facts = add('div', '', card);
    facts.className = 'job-summary-facts';
    const fact = (label: string, value: string) => {
      const group = add('div', '', facts);
      add('span', label, group).className = 'job-summary-label';
      add('p', value, group);
      return group;
    };
    fact('Work', workLabels[job.work]);
    const reply = [
      job.needs_owner_review ? 'Needs review' : '',
      job.corrections ? 'Corrections requested' : '',
      job.waiting_customer ? 'Waiting on customer' : '',
      job.offer.availability !== 'current' ? `Offer ${job.offer.availability}` : '',
    ].filter(Boolean).join(' · ');
    fact('Customer reply', reply || (job.offer_reply === 'received' ? 'Offer reply received'
      : job.offer_reply === 'unavailable' ? 'Offer reply unavailable' : 'No offer reply recorded'));
    const money = fact('Payment', job.payment.status === 'not_invoiced' ? 'No invoice released'
      : job.payment.outstanding === null ? 'Balance needs review' : `${exactAmountText(job.payment.outstanding, job.currency)} outstanding`);
    const overdue = job.invoices.find(invoice => invoice.follow_up?.invoice.availability === 'current' && invoice.follow_up.invoice.overdue);
    const dueInvoice = overdue ?? job.invoices.filter(invoice => invoice.follow_up?.invoice.availability === 'current'
      && invoice.follow_up.invoice.status === 'open').sort((a, b) => a.due_on.localeCompare(b.due_on))[0];
    if (dueInvoice) add('p', dueLabel(dueInvoice), money).className = 'job-summary-meta';
    if (job.payment.overdue && !overdue) add('p', 'Overdue', money).className = 'job-summary-meta';
    if (job.payment.refund_due && job.payment.refund_due !== '0.0000') add('p', `Refund owed: ${exactAmountText(job.payment.refund_due, job.currency)}`, money);

    const next = job.needs_owner_review ? link('Review reply', receptionInboxTargetAddress(reviewTarget(job)), card)
      : job.waiting_customer ? link('View request', receptionSignoffAddress(job.offer.signoff_id), card)
      : job.billing?.can_issue_balance && !archived ? jobLink('Review balance invoice', 'billing', card)
      : jobLink(job.payment.overdue ? 'Review payment' : job.corrections ? 'Review corrections' : 'View activity',
        job.payment.overdue ? 'billing' : 'activity', card);
    next.className = 'job-primary-action';
    if (job.needs_owner_review) next.classList.add('job-review-action');
  };
  const createPurchaseOverview = (callers: PurchaseRequestCallers, dialog: ReturnType<typeof createPurchaseRequestDialog>, job: CustomerJob) => {
    const section = doc.createElement('section');
    section.className = 'job-overview-purchases';
    section.setAttribute('aria-label', 'Purchase requests');
    const title = add('div', '', section);
    title.className = 'job-overview-heading';
    add('h3', 'Purchase requests', title);
    const manage = button('Manage purchases…', title);
    manage.setAttribute('data-job-action', 'purchases');
    let jobLabel = job.quote_label;
    const current = () => !disposed && list.contains(section);
    manage.addEventListener('click', () => {
      if (!current() || manage.hidden || boardBusy()) return;
      manage.focus();
      dialog.open({ job: { id: job.job_id, label: jobLabel }, current: () => current() && !manage.hidden });
    });
    const status = add('p', 'Loading purchase requests…', section);
    status.setAttribute('role', 'status');
    const announce = (message: string) => {
      if (status.textContent !== message) status.textContent = message;
    };
    const preview = add('ul', '', section);
    preview.setAttribute('role', 'list');
    preview.hidden = true;
    const more = doc.createElement('details');
    more.setAttribute('data-job-disclosure', 'purchases');
    more.hidden = true;
    section.append(more);
    const summary = add('summary', '', more);
    const remaining = add('ul', '', more);
    remaining.setAttribute('role', 'list');
    const pageNote = add('p', '', more);
    const appendRow = (row: PurchaseRequest, host: HTMLElement) => {
      const item = add('li', '', host);
      add('strong', row.supplier, item);
      add('span', exactAmountText(row.amount, row.currency), item).className = 'job-purchase-amount';
      add('span', purchaseState[row.state], item).className = 'job-purchase-state';
    };
    const setMoreVisible = (visible: boolean) => {
      const focused = doc.activeElement === summary;
      more.hidden = !visible;
      if (!visible && focused) {
        if (manage.hidden) focusCustomerWorkspace(board);
        else manage.focus();
      }
    };
    let purchaseLoad = 0;
    const read = async () => {
      const reading = ++purchaseLoad;
      try {
        const page = await callers.list({ job_id: job.job_id });
        if (!current() || reading !== purchaseLoad) return;
        const visibleCount = 3;
        const extraCount = Math.max(0, page.requests.length - visibleCount);
        announce(page.requests.length ? '' : 'No purchase requests for this job.');
        preview.replaceChildren();
        remaining.replaceChildren();
        for (const [index, row] of page.requests.entries()) appendRow(row, index < visibleCount ? preview : remaining);
        preview.hidden = !page.requests.length;
        summary.textContent = `${extraCount} more purchase ${extraCount === 1 ? 'request' : 'requests'}`;
        pageNote.textContent = page.next ? `Showing the first ${page.requests.length} purchase requests.` : '';
        setMoreVisible(extraCount > 0);
      } catch (error) {
        if (!current() || reading !== purchaseLoad) return;
        announce(humanizeRpcError(error));
        preview.hidden = true;
        setMoreVisible(false);
      }
    };
    return {
      jobId: job.job_id,
      read,
      show(host: HTMLElement, latest: CustomerJob) {
        jobLabel = latest.quote_label;
        manage.hidden = latest.archive?.archived_at != null;
        host.append(section);
        void read();
      },
    };
  };
  let purchaseOverview: ReturnType<typeof createPurchaseOverview> | undefined;
  const purchases = opts.purchases ? createPurchaseRequestDialog({ document: doc, ...opts.purchases,
    changed: id => { if (purchaseOverview?.jobId === id) void purchaseOverview.read(); } }) : undefined;
  const renderOverview = (job: CustomerJob, card: HTMLElement, archived: boolean, primaryHref: string | void) => {
    card.setAttribute('data-job-overview', '');
    const status = add('section', '', card);
    status.className = 'job-overview-status';
    const statusHeading = add('div', '', status);
    statusHeading.className = 'job-overview-heading';
    add('h3', 'Job status', statusHeading);
    if (archived) {
      add('p', job.archive?.needs_review ? 'Archived job changed — restore and review it.' : 'Archived job', status).className = 'job-overview-warning';
    }
    const statuses = add('div','',status);statuses.className = 'job-statuses';
    const work = add('div','',statuses);add('strong','Work',work);add('p',workLabels[job.work],work);
    if (job.agreement?.follow_up?.task.availability === 'current') add('p',job.agreement.follow_up.task.title,work);
    const reply = add('div','',statuses);add('strong','Customer reply',reply);
    if (job.offer.state !== 'released') {
      const offerText = job.offer.availability !== 'current' ? `Offer ${job.offer.availability}`
        : job.offer_reply === 'unavailable' ? 'Offer reply unavailable'
        : job.offer.state === 'waiting' && job.offer_reply === 'received' ? 'Offer reply received; processing pending'
          : job.offer.state === 'waiting' ? 'Waiting for offer sign-off'
            : job.offer.state === 'accepted' ? job.offer.release_review === 'closed' ? 'Owner review ended; work not released' : 'Offer accepted; owner release pending'
              : job.offer.state === 'rejected' ? 'Offer declined' : job.offer.state === 'cancelled' ? 'Offer cancelled' : 'Offer not published';
      add('p',`${job.offer.addition ? 'Added work: ' : ''}${offerText}`,reply);
    }
    if (job.completion) {
      const completion = job.completion;
      add('p',!job.completion_matches_agreement ? 'Completion reply belongs to an earlier agreement'
        : completion.response.decision === 'unavailable' ? 'Completion reply unavailable'
          : completion.state === 'cancelled' ? 'Completion request cancelled'
            : completion.availability !== 'current' ? `Completion request ${completion.availability}`
              : completion.response.decision === 'accepted' ? 'Customer accepted delivery'
                : completion.response.decision === 'corrections_requested' ? 'Customer requested corrections'
                  : completion.state === 'waiting' ? 'Waiting for completion reply' : 'Completion request not published',reply);
      if (completion.owner_action) add('p',completion.owner_action.action === 'close' ? 'Owner closed work after review' : 'Owner reopened work after review',reply);
      if (completion.state === 'waiting' && completion.response.decision !== 'not_recorded') add('p','Reply received; processing pending',reply);
      if (completion.review === 'closed' && completion.owner_action === null) add('p','Owner review ended without applying this completion',reply);
      if (completion.response.corrections) {
        const corrections = appendCustomerCorrections(doc,reply,completion.response.corrections);
        corrections.summary.setAttribute('data-job-correction-summary',''); corrections.details?.setAttribute('data-job-disclosure','corrections');
      }
    } else if (job.agreement) add('p','No completion request yet',reply);
    const balance = add('div','',statuses);add('strong','Payment',balance);
    add('p',job.payment.status === 'not_invoiced' ? 'No invoice released'
      : job.payment.status === 'unavailable' ? 'Balance needs review in Records'
        : job.payment.refund_due && job.payment.refund_due !== '0.0000' ? 'Refund owed to customer'
        : job.payment.amount_refunded && job.payment.amount_refunded !== '0.0000' && job.payment.outstanding === '0.0000' ? 'Balance settled after recorded refund'
        : job.payment.status === 'credited' ? 'Balance cleared with invoice credits'
        : job.payment.status === 'paid' ? (job.billing && job.billing.unbilled_total !== '0.0000' ? 'Issued invoices paid' : 'Recorded paid in full')
        : job.payment.outstanding === null ? 'Balance needs review'
          : `${exactAmountText(job.payment.outstanding,job.currency)} outstanding${job.payment.overdue ? ' · overdue' : ''}`,balance);
    if (job.payment.amount_paid !== null) add('p',`Recorded paid: ${exactAmountText(job.payment.amount_paid,job.currency)}`,balance);
    if (job.payment.amount_credited) add('p',`Recorded credits: ${exactAmountText(job.payment.amount_credited,job.currency)}`,balance);
    if (job.payment.amount_refund_credited!==undefined && job.payment.outstanding!==null) add('p',`Customer still owes: ${exactAmountText(job.payment.outstanding,job.currency)}`,balance);
    customerRefundBalanceLines(job.payment,job.currency).forEach(line=>add('p',line,balance));
    if (job.needs_attention) add('p',job.payment.refund_due && job.payment.refund_due !== '0.0000' ? 'A refund is owed. Record it after returning the money to the customer.' : 'This job needs attention. Review unavailable records or ended reviews before continuing.',status).className = 'job-overview-warning';
    const actions = add('div', '', status);
    actions.className = 'job-actions';
    if (job.needs_owner_review) {
      const href = receptionInboxTargetAddress(reviewTarget(job));
      if (href !== primaryHref) link('Review in Reception Inbox', href, actions);
    }
    if (job.agreement?.task_id && job.agreement.follow_up?.task.availability === 'current') {
      const href = `#data/task/${encodeURIComponent(job.agreement.task_id)}`;
      if (href !== primaryHref) link('Open task', href, actions);
    }
    const projectLink = (id: string, host: HTMLElement) => {
      const action = link('Open project', `#data/project/${encodeURIComponent(id)}`, host);
      action.setAttribute('data-job-action', 'project');
      action.tabIndex = 0;
      return action;
    };
    const project = job.project;
    if (project?.state === 'linked') {
      projectLink(project.project_id, actions).setAttribute('title', project.title);
    } else if (project?.state === 'ready' && !archived) {
      const start = button('Start project', actions);
      start.setAttribute('data-job-action', 'project');
      const currentAction = () => list.querySelector<HTMLElement>('[data-job-action="project"]');
      start.addEventListener('click', () => {
        if (disposed || boardBusy() || closeout?.isOpen() || aging?.isOpen() || timeline?.isOpen() || !canReviewJob()) return;
        start.focus();
        projectDialog.openJob({
          jobId: job.job_id, revision: project.revision, title: job.quote_label, taskTitle: project.task_title,
          completionOpen: job.completion_matches_agreement && job.completion?.availability === 'current'
            && ['draft', 'publishing', 'waiting', 'accepted', 'corrections_requested'].includes(job.completion.state),
          listProjects: args => conn('work_entity.list', args),
          source: args => conn('work_entity.project.copy.source', args),
          create: args => conn('reception.jobs.project.start', args),
          refreshJob: () => {
            currentAction()?.focus();
            void load();
          },
        }, stampZone(opts.payment?.serverTimeZone), () => !disposed,
        result => {
          const current = currentAction();
          if (current?.parentElement) {
            const opened = projectLink(result.project_id, current.parentElement);
            current.replaceWith(opened);
            opened.focus();
            // WebKit can restore native dialog focus after the command returns.
            doc.defaultView?.requestAnimationFrame(() => {
              if (!disposed && doc.activeElement === doc.body) currentAction()?.focus();
            });
          }
          void load();
        }, () => currentAction()?.focus());
      });
    } else if (project?.state === 'unavailable') {
      add('p', 'The linked project is unavailable.', actions).setAttribute('data-job-action', 'project');
    }
    if (!archived && job.can_request_completion && job.agreement) {
      const draft = job.completion_matches_agreement && job.completion?.state === 'draft' && job.completion.availability === 'current' ? job.completion : undefined;
      const request = button(draft ? 'Resume completion preview' : 'Request completion', statusHeading);
      request.setAttribute('data-job-action', 'completion');
      request.classList.toggle('job-overview-primary', !job.needs_owner_review);
      request.addEventListener('click',() => {
        if (disposed || boardBusy() || closeout?.isOpen() || aging?.isOpen() || timeline?.isOpen()) return;
        const onReturn = () => {
          const target = [...list.querySelectorAll<HTMLElement>('[data-job-action="completion"]')].find(node => node.closest('[data-job-id]')?.getAttribute('data-job-id') === job.job_id);
          if (!target) heading.tabIndex = -1;
          (target ?? heading).focus();
        };
        if (draft) void completions.resume(draft.completion_id,job.agreement!.signoff_id,onReturn).finally(() => { if (!disposed) controls(); });
        else completions.open(job.agreement!,onReturn);
        controls();
      });
    }
    if (!actions.children.length) actions.remove();
    const agreement = add('details', '', status);
    agreement.setAttribute('data-job-disclosure', 'scope');
    add('summary', 'Agreement details', agreement);
    const agreementBody = add('div', '', agreement);
    agreementBody.className = 'job-agreement-details';
    const facts = [job.quote_reference ? `Quote ${job.quote_reference}` : '', job.agreed_total === null ? '' : `Agreed total: ${exactAmountText(job.agreed_total, job.currency)}`].filter(Boolean);
    if (facts.length) add('p', facts.join(' · '), agreementBody).className = 'job-agreement-facts';
    const scope = add('div', '', agreementBody);
    add('h4', job.agreed_scope === null ? 'Offered scope' : 'Agreed scope', scope);
    add('pre', job.agreed_scope ?? job.offer.scope, scope);
    const references = add('div', '', agreementBody);
    references.className = 'job-actions';
    const receipt = button('View sign-off receipt',references);receipt.setAttribute('data-job-receipt-open',job.job_id);receipt.setAttribute('data-job-action','receipt');
    receipt.addEventListener('click',() => { if (!disposed && !boardBusy() && !aging?.isOpen() && !timeline?.isOpen() && !closeout?.isOpen()) { timelineReceiptReturn = undefined;receiptReturnJob = job.job_id;void receipts.open((job.agreement ?? job.offer).signoff_id); } });
    const signoffHref = receptionSignoffAddress(job.offer.signoff_id);
    if (signoffHref !== primaryHref) link('View sign-off request', signoffHref, references);

    const callers = opts.purchases?.callers;
    if (purchases && callers) {
      purchaseOverview ??= createPurchaseOverview(callers, purchases, job);
      purchaseOverview.show(card, job);
    }
  };
  const renderFollowups = (job: CustomerJob, actions: HTMLElement, archived: boolean) => {
    if (!archived && reminders && job.completion_matches_agreement && job.completion?.state === 'waiting'
      && job.completion.availability === 'current' && job.completion.response.decision === 'not_recorded') {
      const follow = button('Follow up on completion',actions);follow.setAttribute('data-job-action',`completion-follow-up:${job.completion.completion_id}`);
      follow.addEventListener('click',() => { if (!disposed && !boardBusy() && !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen()) void reminders.open(job.completion!,() => {
        const replacement = [...list.querySelectorAll<HTMLElement>('button[data-job-action]')].find(node =>
          node.closest('[data-job-id]')?.getAttribute('data-job-id') === job.job_id
          && node.getAttribute('data-job-action') === `completion-follow-up:${job.completion!.completion_id}`);
        (replacement ?? submit).focus();
      }); });
    }
    if (!archived && paymentReminders) for (const invoice of job.invoices) if (canRecordSignoffPayment(invoice)) {
      const follow = button(`Follow up on payment — ${invoice.invoice_ref}`,actions);
      const action = `payment-follow-up:${invoice.signoff_id}`;follow.setAttribute('data-job-action',action);
      follow.addEventListener('click',() => { if (!disposed && !boardBusy() && !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen()) void paymentReminders.open(invoice,() => {
        const replacement = [...list.querySelectorAll<HTMLElement>('button[data-job-action]')].find(node =>
          node.closest('[data-job-id]')?.getAttribute('data-job-id') === job.job_id && node.getAttribute('data-job-action') === action);
        (replacement ?? submit).focus();
      }); });
    }
    if (!actions.children.length) add('p','No unanswered completion request or open invoice needs a follow-up. Offer follow-ups are available beside the sign-off request.',actions);
  };
  const renderBilling = (job: CustomerJob, actions: HTMLElement, archived: boolean) => {
    actions.classList.add('job-billing-list');
    if (!archived && payment) for (const invoice of job.invoices) if (canRecordSignoffPayment(invoice)) {
      const pay = button(`Record payment — ${invoice.invoice_ref}`,actions);
      pay.setAttribute('data-job-action',`payment:${invoice.signoff_id}`);
      pay.addEventListener('click',() => { if (!disposed && !boardBusy() && !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen()) void payment.open(invoice).finally(controls); });
    }
    for (const invoice of job.invoices) {
      for (const [section,label] of [['credits','Issue credit'],['refunds','Refunds'],['documents','Documents']] as const) {
        const tool=button(`${label} — ${invoice.invoice_ref}`,actions);const key=`billing-${section}:${invoice.signoff_id}`;tool.setAttribute('data-job-action',key);
        tool.addEventListener('click',()=>{if(!disposed && !boardBusy())void paymentHistory.openSection(invoice.signoff_id,section,()=>{
          const replacement=[...list.querySelectorAll<HTMLElement>('[data-job-action]')].find(n=>n.getAttribute('data-job-action')===key);(replacement??submit).focus();
        });});
      }
      const action = `payment-history:${invoice.signoff_id}`;
      const history = button(`View payment history — ${invoice.invoice_ref}`,actions);history.setAttribute('data-job-action',action);
      history.addEventListener('click',() => { if (!disposed && !boardBusy() && !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen()) void paymentHistory.open(invoice.signoff_id,() => {
        const replacement = [...list.querySelectorAll<HTMLElement>('button[data-job-action]')].find(node =>
          node.closest('[data-job-id]')?.getAttribute('data-job-id') === job.job_id && node.getAttribute('data-job-action') === action);
        (replacement ?? submit).focus();
      }); });
    }
    if (job.invoices.length) {
      const statement = button('View job payment statement',actions);statement.setAttribute('data-job-action','payment-statement');
      statement.addEventListener('click',() => { if (!disposed && !boardBusy() && !closeout?.isOpen() && !aging?.isOpen() && !timeline?.isOpen()) void paymentStatement.open(job.job_id,() => {
        const replacement = [...list.querySelectorAll<HTMLElement>('button[data-job-action]')].find(node =>
          node.closest('[data-job-id]')?.getAttribute('data-job-id') === job.job_id && node.getAttribute('data-job-action') === 'payment-statement');
        (replacement ?? submit).focus();
      }); });
    }
    if (job.billing) {
      const progress = add('section', '', actions);
      progress.className = 'job-invoice';
      add('h3', 'Billing schedule', progress);
      add('p', `Agreed ${exactAmountText(job.agreed_total!, job.currency)} · Invoiced ${exactAmountText(job.billing.invoiced_total, job.currency)} · Still to invoice ${exactAmountText(job.billing.unbilled_total, job.currency)}`, progress);
      if (job.billing.unbilled_total !== '0.0000' && !job.billing.can_issue_balance) {
        add('p', 'The balance can be issued after you review the customer’s completion acceptance.', progress);
      }
      if (!archived && job.billing.can_issue_balance && job.completion) {
        const completion_id = job.completion.completion_id;
        const issue = button('Issue balance invoice', progress);
        issue.addEventListener('click', () => {
          if (disposed || boardBusy() || !canReviewJob()) return;
          balanceInvoice.open({ job_id: job.job_id, completion_id }, result => {
            void load().then(() => {
              if (disposed) return;
              message.hidden = false; message.textContent = `Balance invoice ${result.invoice_ref} issued.`;
              focusCustomerWorkspace(message);
            });
          }, () => { if (!disposed) controls(); });
          controls();
        });
      }
    }
    for (const invoice of job.invoices) {
      const group = add('div','',actions);group.className = 'job-invoice';
      add('h3', invoice.billing_stage === 'deposit' ? `Deposit invoice · ${invoice.invoice_ref}`
        : invoice.billing_stage === 'balance' ? `Balance invoice · ${invoice.invoice_ref}` : invoice.invoice_ref, group);
      const balance = invoice.follow_up?.invoice;
      add('p',balance?.availability === 'current' ? `${exactAmountText(balance.outstanding,invoice.currency)} outstanding · ${dueLabel(invoice)}` : 'Balance needs review',group);
      const tools = add('div','',group);tools.className = 'job-actions';
      if(invoice.invoice_id)link('Open invoice record',customerInvoiceRecordAddress(invoice.invoice_id),tools);
      for (const node of [...actions.children]) if (node.getAttribute('data-job-action')?.endsWith(':'+invoice.signoff_id)) tools.appendChild(node);
    }
    if (!job.invoices.length) add('p','No invoice has been released for this job.',actions);
  };
  const renderDetail = (job: CustomerJob) => {
    const primaryHref = opts.onJobLoaded?.(job);
    const tab = opts.tab ?? 'overview';
    const archived = job.archive?.archived_at != null;
    const card = add('article', '', list);
    card.setAttribute('data-job-id', job.job_id);
    if (tab === 'overview') renderOverview(job, card, archived, primaryHref);
    if (tab === 'billing' || tab === 'followups') {
      const actions = add('div', '', card);
      actions.className = 'job-actions';
      if (tab === 'billing') renderBilling(job, actions, archived);
      else renderFollowups(job, actions, archived);
    }
    list.hidden = tab === 'activity' || tab === 'closeout';
    heading.textContent = `${job.quote_label} — ${job.customer}`;
    if (!initialViewOpened) {
      initialViewOpened = true;
      if (tab === 'activity') { timelineJob = job.job_id;void timeline?.open(job.job_id,opts.onCloseWorkspace ?? (()=>{})); }
      else if (tab === 'closeout') void closeout?.open(job.job_id,opts.onCloseWorkspace ?? (()=>{}));
      else focusCustomerWorkspace(board);
    }

  };
  const readSelectedJob=async():Promise<CustomerJobsListResult>=>{
    const report=await conn('reception.jobs.closeout.get',{job_id:opts.jobId!});
    if(report.job_id!==opts.jobId || report.job && report.job.job_id!==opts.jobId)throw new Error('This response belongs to another job. Retry this job view.');
    return {captured_at:report.captured_at,jobs:report.job ? [report.job] : []};
  };
  const load = async (desired = pending ?? page, origin?: HTMLButtonElement) => {
    if (disposed) return;
    const current = ++generation;
    const savedQuery = { ...query };
    const pagingFromControl = !!origin && origin !== applyFilters && desired.cursor !== page.cursor;
    pending = desired;
    loading = true;
    controls();
    try {
      const result: CustomerJobsListResult = opts.jobId ? await readSelectedJob() : await conn('reception.jobs.list',{ limit: 50,...(savedQuery.search ? { search: savedQuery.search } : {}),
        ...(savedQuery.filter !== 'all' ? { filter: savedQuery.filter } : {}),...(savedQuery.archive !== 'active' ? { archive: savedQuery.archive } : {}),...(desired.cursor ? { cursor: desired.cursor } : {}) });
      if (disposed || current !== generation) return;
      for (const job of result.jobs) completions.reconcileJob(job.job_id,job.completion);
      if (!await historyInteraction.ready() || disposed || current !== generation) return;
      const focused = [...list.querySelectorAll<HTMLElement>('button,a,summary')].find(node => node === doc.activeElement);
      const focusJob = focused?.closest('[data-job-id]')?.getAttribute('data-job-id');const action = focused ? focusKey(focused) : null;
      const disclosureKey = (node: HTMLElement) => JSON.stringify([node.closest('[data-job-id]')?.getAttribute('data-job-id'),node.getAttribute('data-job-disclosure') ?? 'scope']);
      const expanded = new Set([...list.querySelectorAll<HTMLDetailsElement>('details[open]')].map(disclosureKey));
      page = { cursor: desired.cursor,previous: [...desired.previous] };pending = undefined;nextCursor = result.next_cursor;
      retryJob.hidden=true;capturedAt = result.captured_at;displayedQuery = savedQuery;hasLoaded = true;list.replaceChildren();
      for (const job of result.jobs) { if (opts.jobId) renderDetail(job);else renderSummary(job); }
      purchases?.sync();
      for (const details of list.querySelectorAll<HTMLDetailsElement>('details')) {
        details.open = expanded.has(disclosureKey(details));
      }
      if (focused && focusJob && action) {
        const replacement = [...list.querySelectorAll<HTMLElement>('button,a,summary')].find(node =>
          node.closest('[data-job-id]')?.getAttribute('data-job-id') === focusJob && focusKey(node) === action && !node.closest('[hidden]'));
        if(replacement)replacement.focus();else if(opts.jobId)focusCustomerWorkspace(board);else submit.focus();
      }
      if (!result.jobs.length) { add('p',opts.jobId ? 'This job is unavailable. Return to Jobs and refresh.' : result.scan_limited && result.next_cursor
        ? 'More saved jobs remain to check. Choose Older jobs to keep looking.'
        : savedQuery.search || savedQuery.filter !== 'all' || savedQuery.archive !== 'active' || desired.cursor || (result.scanned_jobs ?? 0)>0
          ? 'No customer jobs match this view.' : 'No customer jobs yet. Start with a customer quote.',list);
        if (!opts.jobId && !result.scan_limited && !desired.cursor && !savedQuery.search && savedQuery.filter === 'all'
          && savedQuery.archive === 'active' && !(result.scanned_jobs ?? 0)) link('Start a customer quote','#reception/signoffs/new',list);
      }
      message.hidden=!!opts.jobId && result.jobs.length>0;
      message.textContent = opts.jobId ? result.jobs[0] ? `${workLabels[result.jobs[0].work]} · ${exactAmountText(result.jobs[0].payment.outstanding ?? 'Unavailable', result.jobs[0].currency)} outstanding` : 'This job is unavailable.' : `${result.jobs.length} ${result.jobs.length === 1 ? 'job' : 'jobs'} on this page.`
        +(result.scan_limited && result.next_cursor ? ' More jobs remain to check for this view. Choose Older jobs to continue.' : '');
      const view = [
        savedQuery.search ? `“${savedQuery.search}”` : '',
        savedQuery.filter !== 'all' ? filters[savedQuery.filter] : '',
        savedQuery.archive !== 'active' ? archiveLabels[savedQuery.archive] : '',
      ].filter(Boolean);
      appliedFilters.textContent = view.join(' · ');
      appliedFilters.hidden = !view.length;
      if (origin && doc.activeElement === origin) {
        if (pagingFromControl) {
          board.scrollIntoView({ block: 'start' });
          (list.querySelector<HTMLElement>('[data-job-open]') ?? announcement).focus({ preventScroll: true });
        } else if (origin === applyFilters) {
          setFiltersOpen(false);
          filterToggle.focus({ preventScroll: true });
        }
      }
      opts.onBoardStateChanged?.();
    } catch (error) { if (!disposed && current === generation) {retryJob.hidden=!opts.jobId;message.hidden=false;message.textContent = (error instanceof Error ? error.message : 'Customer jobs could not be loaded. Try again.')
      + (hasLoaded ? ' Previously loaded jobs remain visible. Refresh jobs to retry this view.' : '');} }
    finally { if (!disposed && current === generation) { loading = false;controls(); } }
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (boardBusy()) return;
    query = { search: search.value.trim(), filter: filter.value as CustomerJobFilter, archive: archiveFilter.value as CustomerJobArchiveFilter };
    const origin = event.submitter === applyFilters ? applyFilters : undefined;
    origin?.focus({ preventScroll: true });
    void load({ previous: [] }, origin);
  });
  refresh.addEventListener('click', () => {
    if (boardBusy()) return;
    if (pending && pending.cursor !== page.cursor) refresh.focus({ preventScroll: true });
    void load(pending ?? page, refresh);
  });
  older.addEventListener('click', () => {
    if (loading || older.disabled || boardBusy() || !nextCursor) return;
    older.focus({ preventScroll: true });
    void load({ cursor: nextCursor, previous: [...page.previous, page.cursor] }, older);
  });
  newer.addEventListener('click', () => {
    if (loading || newer.disabled || boardBusy() || !page.previous.length) return;
    newer.focus({ preventScroll: true });
    void load({ cursor: page.previous.at(-1), previous: page.previous.slice(0, -1) }, newer);
  });
  const interval = setInterval(() => { if (!disposed && root.isConnected && !opts.workspace && !loading && !inFlight()) void load();reminders?.update();paymentReminders?.update();accounts.update(); },20_000);
  controls();
  if (opts.workspace === 'accounts') void accounts.open(opts.onCloseWorkspace);
  else if (opts.workspace === 'receivables') void aging?.open(opts.onCloseWorkspace ?? (()=>{}));
  else void load();
  return { suspend:()=>{generation++;loading=false;pending=undefined;query={...displayedQuery};search.value=query.search;filter.value=query.filter;archiveFilter.value=query.archive;controls();},getBoardState: (): CustomerJobsBoardState => ({ ...(hasLoaded?displayedQuery:query),cursor: page.cursor,previous: [...page.previous] }),update: changed,hasUnsavedChanges: () => purchases?.hasUnsavedChanges() === true || payment?.hasUnsavedChanges() === true || accounts.hasOpenEmail() || paymentStatement.hasOpenEmail() || paymentHistory.hasOpenEmail() || closeout?.hasUnsavedChanges() === true || accounts.hasUnsavedChanges() || paymentStatement.hasUnsavedChanges() || paymentHistory.hasUnsavedChanges() || completions.hasUnsavedChanges() || reminders?.hasUnsavedChanges() === true || paymentReminders?.hasUnsavedChanges() === true,hasInFlightWork: inFlight,
    dispose: () => { disposed = true;generation++;purchases?.dispose();balanceInvoice.dispose();projectDialog.dispose();historyInteraction.dispose();clearInterval(interval);aging?.dispose();timeline?.dispose();closeout?.dispose();accounts.dispose();paymentStatement.dispose();paymentHistory.dispose();completions.dispose();reminders?.dispose();paymentReminders?.dispose();receipts.dispose();payment?.dispose();root.remove(); } };
};
