import {
  RECEIVABLE_AGING_BUCKETS, customerDayText, exactAmountText, type Conn, type ServerRpcRegistry, type CustomerReceivablesAging,
  type CustomerReceivableInvoice, type ReceivableAgingFilter,
} from '@recued/contracts';
import { renderActionIcon, formatClientDateTime, counted } from '@recued/ui-shared';
import { packAppViewAddress } from '../packs/pack-app-navigation.js';
import { AGING_STYLES } from './customer-receivables-aging-styles.js';
import { mountCustomerFinancialWorkspaceStyles } from './customer-financial-workspace-styles.js';
import {
  focusCustomerWorkspace, restoreCustomerWorkspaceControl, trackCustomerWorkspaceFocus,
} from './customer-workspace-focus.js';

export type CustomerReceivablesAgingConn = Conn<Pick<ServerRpcRegistry, 'reception.jobs.receivables'>>;
type AgingQuery = { search: string; currency?: string; bucket: ReceivableAgingFilter };
type AgingPage = { cursor?: string; previous: Array<string | undefined> };

const PAGE_SIZE = 50;
const labels: Record<ReceivableAgingFilter, string> = {
  all: 'Any age', current: 'Current', '1_30': '1–30 days', '31_60': '31–60 days',
  '61_90': '61–90 days', '91_plus': '91+ days', needs_review: 'Needs review',
};

export const mountCustomerReceivablesAging = (opts: {
  host: HTMLElement;
  document: Document;
  conn: CustomerReceivablesAgingConn;
  canOpen: () => boolean;
  onStateChanged: () => void;
  onAction: (action: 'invoice' | 'job', row: CustomerReceivableInvoice, back: () => void) => void;
}) => {
  const doc = opts.document;
  const focusOwner = trackCustomerWorkspaceFocus(doc);
  const root = doc.createElement('section');
  root.hidden = true;
  root.tabIndex = -1;
  root.dataset.receivablesAging = '';
  root.setAttribute('aria-label', 'Receivables aging');
  opts.host.append(root);
  mountCustomerFinancialWorkspaceStyles(doc, root);

  const add = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, text: string, host: HTMLElement = root) => {
    const element = doc.createElement(tag);
    element.textContent = text;
    host.append(element);
    return element;
  };
  const button = (text: string, host: HTMLElement) => {
    const element = add('button', text, host);
    element.type = 'button';
    return element;
  };
  const actions = (host: HTMLElement) => {
    const element = add('div', '', host);
    element.dataset.agingActions = '';
    return element;
  };
  add('style', AGING_STYLES);

  const iconButton = (label: string, icon: 'refresh' | 'close' | 'chevron-left' | 'chevron-right', host: HTMLElement) => {
    const element = button('', host);
    element.className = 'aging-icon';
    element.setAttribute('aria-label', label);
    element.title = label;
    element.innerHTML = renderActionIcon(icon);
    return element;
  };
  const header = add('header', '');
  header.className = 'aging-toolbar';
  const identity = add('div', '', header);
  const heading = add('h3', 'Receivables aging', identity);
  const caption = add('p', '', identity);
  caption.className = 'aging-meta';
  const headerActions = actions(header);
  const refresh = iconButton('Refresh aging', 'refresh', headerActions);
  const close = iconButton('Close receivables aging', 'close', headerActions);
  // In the open, with rows or without: to someone whose invoices were made another way, an empty report reads as
  // "nobody owes me anything".
  const covers = add('p', 'This page counts only invoices from customer jobs, made from a quote your customer accepted.');
  covers.className = 'aging-covers';
  const others = add('span', ' For all open invoices in Invoice Book, see ', covers);
  others.hidden = true;
  add('a', 'Who owes you', others).href = packAppViewAddress('invoice-book', 'list-open-invoices').hash;
  others.append('.');

  const form = add('form', '');
  form.setAttribute('aria-label', 'Find receivables');
  const search = add('input', '', form);
  search.type = 'search';
  search.placeholder = 'Customer, quote or invoice';
  search.setAttribute('aria-label', search.placeholder);
  search.maxLength = 200;
  const filter = add('select', '', form);
  filter.setAttribute('aria-label', 'Age of receivables');
  for (const value of ['all', ...RECEIVABLE_AGING_BUCKETS, 'needs_review'] as const) {
    add('option', labels[value], filter).value = value;
  }
  const currency = add('select', '', form);
  currency.setAttribute('aria-label', 'Currency');
  const allCurrency = add('option', 'All currencies', currency);
  allCurrency.value = '';
  const apply = button('Find', form);
  apply.setAttribute('aria-label', 'Find receivables');
  apply.type = 'submit';

  const problem = add('div', '');
  problem.className = 'aging-problem';
  problem.hidden = true;
  const errorText = add('p', '', problem);
  errorText.setAttribute('role', 'alert');
  errorText.id = 'receivables-error';
  const retry = button('Retry', problem);
  retry.setAttribute('aria-describedby', errorText.id);

  const warning = add('div', '');
  warning.dataset.agingWarning = '';
  warning.hidden = true;
  const warningCopy = add('p', '', warning);
  const review = button('Needs review', warning);
  review.hidden = true;

  const workspace = add('div', '');
  workspace.className = 'aging-workspace';
  const summary = add('aside', '', workspace);
  summary.setAttribute('aria-label', 'Currency totals');
  summary.className = 'aging-summary';
  summary.hidden = true;
  add('h4', 'Currency totals', summary);
  const toggleTotals = button('', summary);
  toggleTotals.className = 'aging-toggle';
  add('span', 'Currency totals', toggleTotals);
  const hint = add('span', '', toggleTotals);
  hint.className = 'aging-meta';
  const summaryBody = add('div', '', summary);
  summaryBody.id = 'receivables-totals';
  summaryBody.className = 'aging-breakdown';
  toggleTotals.setAttribute('aria-controls', summaryBody.id);
  toggleTotals.setAttribute('aria-expanded', 'false');
  toggleTotals.addEventListener('click', () => {
    toggleTotals.setAttribute('aria-expanded', String(toggleTotals.getAttribute('aria-expanded') !== 'true'));
  });
  const scope = add('p', '', summaryBody);
  scope.className = 'aging-meta';
  const totals = add('div', '', summaryBody);
  totals.dataset.agingTotals = '';
  const notes = add('details', '', summaryBody);
  notes.className = 'aging-report-notes';
  add('summary', 'What the report includes', notes);
  const capture = add('p', '', notes);
  const coverage = add('div', '', notes);

  const invoices = add('section', '', workspace);
  invoices.className = 'aging-invoices';
  invoices.setAttribute('aria-labelledby', 'receivables-invoices-heading');
  const listHeader = add('header', '', invoices);
  listHeader.className = 'aging-toolbar aging-list-header';
  const listIdentity = add('div', '', listHeader);
  const invoiceHeading = add('h4', 'Invoices', listIdentity);
  invoiceHeading.id = 'receivables-invoices-heading';
  invoiceHeading.tabIndex = -1;
  const status = add('p', '', listIdentity);
  status.setAttribute('role', 'status');
  status.className = 'aging-meta';
  const applied = add('p', '', listIdentity);
  applied.className = 'aging-meta aging-applied';
  status.id = 'receivables-count';
  applied.id = 'receivables-applied';
  invoiceHeading.setAttribute('aria-describedby', `${status.id} ${applied.id}`);
  const paging = actions(listHeader);
  const previous = iconButton('Previous receivables', 'chevron-left', paging);
  const more = iconButton('More receivables', 'chevron-right', paging);
  const columns = add('div', '', invoices);
  columns.className = 'aging-columns';
  columns.setAttribute('aria-hidden', 'true');
  columns.hidden = true;
  for (const title of ['Invoice', 'Outstanding', 'Due', 'Sources']) add('span', title, columns);
  const rows = add('div', '', invoices);
  rows.dataset.agingRows = '';

  let disposed = false;
  let busy = false;
  let sourceOpen = false;
  let generation = 0;
  let selected: CustomerReceivablesAging | null = null;
  let returnFocus: (() => void) | undefined;
  let query: AgingQuery = { search: '', bucket: 'all' };
  let displayedQuery: AgingQuery | undefined;
  let page: AgingPage = { previous: [] };
  let next: string | undefined;
  let stalePage = false;
  const expandedBands = new Set<string>();

  const controls = () => {
    search.disabled = filter.disabled = currency.disabled = apply.disabled = refresh.disabled = close.disabled = retry.disabled = busy;
    review.disabled = busy || review.hidden;
    paging.hidden = !page.previous.length && !next;
    previous.disabled = busy || stalePage || !page.previous.length;
    more.disabled = busy || stalePage || !next;
    opts.onStateChanged();
  };

  const renderTotals = (report: CustomerReceivablesAging) => {
    const codes = report.balances.map(balance => balance.currency);
    const currencies = codes.length > 2 ? `${codes.length} currencies` : codes.join(' · ') || 'No balances';
    hint.textContent = report.balances.some(balance => balance.refund_invoice_count > 0)
      ? 'Refunds owed' : currencies;
    const oldBands = totals.querySelectorAll<HTMLDetailsElement>('details[data-aging-bands]');
    for (const bands of oldBands) {
      const code = bands.dataset.agingBands!;
      if (bands.open) expandedBands.add(code);
      else expandedBands.delete(code);
    }
    const focusedBands = Array.from(oldBands).find(bands => bands.querySelector('summary') === doc.activeElement)?.dataset.agingBands;
    totals.replaceChildren();
    for (const balance of report.balances) {
      const card = add('section', '', totals);
      card.dataset.agingCurrency = balance.currency;
      const count = balance.invoice_count;
      add('h5', `${balance.currency} · ${count} verified invoice${count === 1 ? '' : 's'}`, card);
      const metric = (label: string, value: string) => {
        const line = add('p', '', card);
        add('span', `${label}: `, line);
        add('span', exactAmountText(value, balance.currency), line);
        return line;
      };
      metric('Outstanding', balance.outstanding).className = 'aging-outstanding';
      metric('Overdue', balance.overdue);
      metric('Refunds owed separately', balance.refund_due).className = 'aging-refunds';
      const bands = add('details', '', card);
      bands.dataset.agingBands = balance.currency;
      bands.open = expandedBands.has(balance.currency);
      const toggle = add('summary', `Age bands for ${balance.currency}`, bands);
      const list = add('dl', '', bands);
      for (const bucket of balance.buckets) {
        add('dt', labels[bucket.bucket], list);
        add('dd', exactAmountText(bucket.amount, balance.currency), list);
      }
      if (focusedBands === balance.currency) toggle.focus({ preventScroll: true });
    }
    if (!report.balances.length) {
      add('p', 'No verified receivables or refund liabilities match this search and currency.', totals);
    }
    coverage.replaceChildren();
    for (const note of report.notes) add('p', note, coverage);
  };

  const openRow = (action: 'invoice' | 'job', row: CustomerReceivableInvoice, opener: HTMLButtonElement) => {
    if (disposed || busy) return;
    if (!opts.canOpen()) {
      status.textContent = 'Save or close other job, payment or email work before opening this source.';
      return;
    }
    const current = ++generation;
    const pane = root.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
    const returnTop = pane?.scrollTop ?? 0;
    sourceOpen = true;
    root.hidden = true;
    controls();
    const back = () => {
      if (disposed || current !== generation) return;
      sourceOpen = false;
      if (opts.canOpen()) {
        root.hidden = false;
        opener.focus({ preventScroll: true });
        if (pane) pane.scrollTop = returnTop;
        opener.scrollIntoView({ block: 'nearest' });
      }
      controls();
    };
    try { opts.onAction(action, row, back); }
    catch (error) {
      back();
      status.textContent = error instanceof Error ? error.message : 'The source could not be opened.';
    }
  };

  const renderRows = (report: CustomerReceivablesAging) => {
    rows.replaceChildren();
    columns.hidden = !report.rows.length;
    for (const row of report.rows) {
      const entry = add('article', '', rows);
      entry.dataset.agingInvoice = row.signoff_id;
      const identity = add('div', '', entry);
      add('h5', `${row.invoice_ref} · ${row.customer}`, identity);
      add('p', row.quote_label + (row.quote_reference ? ` · ${row.quote_reference}` : ''), identity).className = 'aging-meta';
      if (row.availability === 'needs_review') {
        const issue = add('p', `Needs review: ${row.issue}`, entry);
        issue.className = 'aging-issue';
      } else {
        const balance = add('div', '', entry);
        balance.className = 'aging-balance';
        const amount = add('p', '', balance);
        add('span', 'Outstanding ', amount).className = 'aging-balance-label';
        add('strong', exactAmountText(row.outstanding, row.currency), amount);
        if (row.refund_due !== '0.0000') {
          add('p', `Refund owed separately: ${exactAmountText(row.refund_due, row.currency)}`, balance).className = 'aging-meta';
        }
        const due = add('div', '', entry);
        due.className = 'aging-due';
        add('p', `Due ${customerDayText(row.due_on)}`, due);
        add('p', row.days_overdue === 0 ? 'Current' : `${counted(row.days_overdue, 'day')} overdue`, due).className = 'aging-meta';
      }
      const rowActions = actions(entry);
      for (const [action, label] of [['invoice', 'View invoice history'], ['job', 'View job timeline']] as const) {
        const open = button(action === 'invoice' ? 'Invoice history' : 'Job timeline', rowActions);
        open.setAttribute('aria-label', label);
        open.addEventListener('click', () => openRow(action, row, open));
      }
    }
    if (!report.rows.length) add('p', 'No open invoices from customer jobs match this view.', rows);
  };

  const describeFilters = (filters: AgingQuery) => [
    filters.search && `“${filters.search}”`, filters.currency, filters.bucket !== 'all' && labels[filters.bucket],
  ].filter(Boolean).join(' · ');

  const render = (report: CustomerReceivablesAging) => {
    caption.textContent = `As of ${customerDayText(report.as_of)} · ${report.time_zone}`;
    capture.textContent = `Captured ${formatClientDateTime(report.captured_at)}.`;
    others.hidden = !report.invoice_book_ready;
    const scopeName = query.search ? `“${query.search}”` : 'All customer jobs';
    scope.textContent = `All age bands and pages · ${scopeName}${query.currency ? ' · ' + query.currency : ''}`;
    applied.textContent = describeFilters(query);
    applied.hidden = !applied.textContent;
    warning.hidden = report.complete;
    warningCopy.textContent = report.review_count === 1 ? '1 matching invoice needs review and is excluded from totals.'
      : `${report.review_count} matching invoices need review and are excluded from totals.`;
    review.hidden = report.complete || query.bucket === 'needs_review';
    summary.hidden = false;
    renderTotals(report);
    const desired = currency.value;
    currency.replaceChildren(allCurrency);
    const currencies = [...new Set([...report.currencies, ...(query.currency ? [query.currency] : []), ...(desired ? [desired] : [])])].sort();
    for (const value of currencies) add('option', value, currency).value = value;
    currency.value = desired;
    renderRows(report);
  };

  const reportCount = () => {
    if (!selected) return '';
    if (!page.previous.length && !next) {
      return `${selected.matching_rows} ${selected.matching_rows === 1 ? 'match' : 'matches'}`;
    }
    const start = page.previous.length * PAGE_SIZE;
    return `${start + 1}–${start + selected.rows.length} of ${selected.matching_rows}`;
  };

  const revealResult = (trigger: HTMLElement | undefined, priorFocus: Element | null) => {
    if (!trigger) {
      focusCustomerWorkspace(root);
    } else if (stalePage) {
      retry.focus({ preventScroll: true });
      problem.scrollIntoView({ block: 'nearest' });
    } else if (trigger === refresh) {
      // A short result can leave the whole report low in the pane when a refresh adds rows.
      refresh.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    } else {
      if (trigger === more || trigger === previous) {
        restoreCustomerWorkspaceControl(doc, trigger, [previous, more, invoiceHeading], priorFocus);
      } else {
        invoiceHeading.focus({ preventScroll: true });
      }
      // Reveal a match even below expanded totals. Keep the heading and paging controls in reach.
      rows.firstElementChild?.scrollIntoView({ block: 'nearest' });
      listHeader.scrollIntoView({ block: 'nearest' });
    }
  };

  const load = async (trigger?: HTMLElement, desired: AgingPage = { previous: [] }) => {
    if (disposed || busy) return;
    const ownsFocus = focusOwner.capture();
    const priorFocus = doc.activeElement;
    const current = ++generation;
    busy = true;
    controls();
    problem.hidden = true;
    status.textContent = 'Loading current receivables…';
    try {
      const report = await opts.conn('reception.jobs.receivables', {
        ...query, limit: PAGE_SIZE, ...(desired.cursor ? { cursor: desired.cursor } : {}),
      });
      if (disposed || generation !== current) return;
      if (report.format !== 'recued.customer-receivables-aging' || report.version !== 1) {
        throw new Error('This aging report format is unavailable. Refresh and try again.');
      }
      selected = report;
      displayedQuery = query;
      page = desired;
      next = report.next_cursor;
      stalePage = false;
      render(report);
    } catch (error) {
      if (!disposed && generation === current) {
        stalePage = true;
        problem.hidden = false;
        const retained = displayedQuery && (describeFilters(displayedQuery) || 'all receivables');
        errorText.textContent = (error instanceof Error ? error.message : 'Receivables could not be loaded.')
          + (retained ? ` Previously loaded receivables remain visible for ${retained}.` : '');
      }
    } finally {
      if (!disposed && generation === current) {
        busy = false;
        controls();
        status.textContent = reportCount();
        if (ownsFocus()) revealResult(trigger, priorFocus);
      }
    }
  };

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    query = { search: search.value.trim(), bucket: filter.value as ReceivableAgingFilter, ...(currency.value ? { currency: currency.value } : {}) };
    void load(apply);
  });
  review.addEventListener('click', () => {
    if (busy || review.hidden || !displayedQuery) return;
    query = { ...displayedQuery, bucket: 'needs_review' };
    filter.value = query.bucket;
    void load(review);
  });
  refresh.addEventListener('click', () => { if (!busy) void load(refresh); });
  retry.addEventListener('click', () => { if (!busy) void load(retry); });
  more.addEventListener('click', () => {
    if (!busy && !stalePage && next) void load(more, { cursor: next, previous: [...page.previous, page.cursor] });
  });
  previous.addEventListener('click', () => {
    if (!busy && !stalePage && page.previous.length) {
      void load(previous, { cursor: page.previous.at(-1), previous: page.previous.slice(0, -1) });
    }
  });
  close.addEventListener('click', () => {
    if (busy) return;
    root.hidden = true;
    selected = null;
    generation++;
    returnFocus?.();
    controls();
  });
  controls();
  return {
    open: async (onClosed: () => void) => {
      if (disposed || busy || sourceOpen || !opts.canOpen()) return;
      if (!root.hidden) { focusCustomerWorkspace(root); return; }
      generation++;
      returnFocus = onClosed;
      selected = null;
      displayedQuery = undefined;
      page = { previous: [] };
      next = undefined;
      stalePage = false;
      query = { search: '', bucket: 'all' };
      search.value = currency.value = caption.textContent = scope.textContent = '';
      filter.value = 'all';
      summary.hidden = warning.hidden = review.hidden = columns.hidden = true;
      expandedBands.clear();
      notes.open = false;
      totals.replaceChildren();
      rows.replaceChildren();
      coverage.replaceChildren();
      toggleTotals.setAttribute('aria-expanded', 'false');
      applied.textContent = '';
      applied.hidden = problem.hidden = true;
      root.hidden = false;
      await load();
    },
    isOpen: () => !root.hidden,
    hasOpenSource: () => sourceOpen,
    hasInFlightWork: () => busy,
    dispose: () => {
      disposed = true;
      generation++;
      focusOwner.dispose();
      root.remove();
    },
  };
};
