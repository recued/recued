import {
  RECEIVABLE_AGING_BUCKETS, type Conn, type ServerRpcRegistry, type CustomerReceivablesAging,
  type CustomerReceivableInvoice, type ReceivableAgingFilter,
} from '@recued/contracts';
import { mountCustomerFinancialWorkspaceStyles } from './customer-financial-workspace-styles.js';
import {
  focusCustomerWorkspace, restoreCustomerWorkspaceControl, trackCustomerWorkspaceFocus,
} from './customer-workspace-focus.js';

export type CustomerReceivablesAgingConn = Conn<Pick<ServerRpcRegistry, 'reception.jobs.receivables'>>;
type AgingQuery = { search: string; currency?: string; bucket: ReceivableAgingFilter };
type AgingPage = { cursor?: string; previous: Array<string | undefined> };

const labels: Record<ReceivableAgingFilter, string> = {
  all: 'All receivables', current: 'Current', '1_30': '1–30 days', '31_60': '31–60 days',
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

  const header = add('header', '');
  header.className = 'aging-toolbar';
  const identity = add('div', '', header);
  add('h3', 'Receivables aging', identity);
  const caption = add('p', '', identity);
  caption.className = 'aging-meta';
  const headerActions = actions(header);
  const refresh = button('Refresh aging', headerActions);
  const close = button('Close receivables aging', headerActions);

  const form = add('form', '');
  form.setAttribute('aria-label', 'Find receivables');
  const searchLabel = add('label', 'Customer, quote or invoice', form);
  const search = add('input', '', searchLabel);
  search.type = 'search';
  search.maxLength = 200;
  const choice = (text: string, id: string) => {
    const field = add('div', '', form);
    field.className = 'financial-field';
    const label = add('label', text, field);
    const select = add('select', '', field);
    select.id = id;
    label.htmlFor = id;
    return select;
  };
  const filter = choice('Age of receivables', 'recued-receivables-bucket');
  for (const value of ['all', ...RECEIVABLE_AGING_BUCKETS, 'needs_review'] as const) {
    add('option', labels[value], filter).value = value;
  }
  const currency = choice('Currency', 'recued-receivables-currency');
  const allCurrency = add('option', 'All currencies', currency);
  allCurrency.value = '';
  const apply = button('Find receivables', form);
  apply.type = 'submit';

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
  const scope = add('p', '', summary);
  scope.className = 'aging-meta';
  const totals = add('div', '', summary);
  totals.dataset.agingTotals = '';
  const notes = add('details', '', summary);
  notes.className = 'aging-report-notes';
  add('summary', 'What the report includes', notes);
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
  const paging = actions(listHeader);
  const previous = button('Previous receivables', paging);
  const more = button('More receivables', paging);
  const columns = add('div', '', invoices);
  columns.className = 'aging-columns';
  columns.setAttribute('aria-hidden', 'true');
  columns.hidden = true;
  for (const title of ['Invoice', 'Outstanding', 'Due', 'Sources']) add('span', title, columns);
  const rows = add('div', '', invoices);
  rows.dataset.agingRows = '';

  let focusOnLoad = false;
  let ownsOpeningFocus = () => false;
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
    search.disabled = filter.disabled = currency.disabled = apply.disabled = refresh.disabled = close.disabled = busy;
    review.disabled = busy || review.hidden;
    previous.disabled = busy || stalePage || !page.previous.length;
    more.disabled = busy || stalePage || !next;
    opts.onStateChanged();
  };

  const renderTotals = (report: CustomerReceivablesAging) => {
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
      add('h5', `${balance.currency} · verified receivables`, card);
      const outstanding = add('p', '', card);
      add('strong', `Outstanding: ${balance.outstanding} ${balance.currency}`, outstanding);
      outstanding.append(` across ${balance.invoice_count} invoice${balance.invoice_count === 1 ? '' : 's'}.`);
      add('p', `Overdue: ${balance.overdue} ${balance.currency}`, card);
      add('p', `Refunds owed separately: ${balance.refund_due} ${balance.currency}.`, card);
      const bands = add('details', '', card);
      bands.dataset.agingBands = balance.currency;
      bands.open = expandedBands.has(balance.currency);
      const toggle = add('summary', `Age bands for ${balance.currency}`, bands);
      const list = add('dl', '', bands);
      for (const bucket of balance.buckets) {
        add('dt', labels[bucket.bucket], list);
        add('dd', `${bucket.amount} ${balance.currency}`, list);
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
    sourceOpen = true;
    root.hidden = true;
    controls();
    const back = () => {
      if (disposed || current !== generation) return;
      sourceOpen = false;
      if (opts.canOpen()) {
        root.hidden = false;
        opener.focus();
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
        const amount = add('p', '', balance);
        add('span', 'Outstanding ', amount).className = 'aging-balance-label';
        add('strong', `${row.outstanding} ${row.currency}`, amount);
        if (row.refund_due !== '0.0000') {
          add('p', `Refund owed separately: ${row.refund_due} ${row.currency}`, balance).className = 'aging-meta';
        }
        const due = add('div', '', entry);
        add('p', `Due ${row.due_on}`, due);
        add('p', row.days_overdue === 0 ? 'Current' : `${row.days_overdue} days overdue`, due).className = 'aging-meta';
      }
      const rowActions = actions(entry);
      for (const [action, label] of [['invoice', 'View invoice history'], ['job', 'View job timeline']] as const) {
        const open = button(label, rowActions);
        open.addEventListener('click', () => openRow(action, row, open));
      }
    }
    if (!report.rows.length) add('p', 'No receivables match this aging view.', rows);
  };

  const render = (report: CustomerReceivablesAging) => {
    caption.textContent = `As of ${report.as_of} in ${report.time_zone}. Captured ${new Date(report.captured_at).toLocaleString()}.`;
    const scopeName = query.search ? `“${query.search}”` : 'all customers, quotes and invoices';
    scope.textContent = `Totals for ${scopeName}. ${query.currency ? `Currency ${query.currency}.` : 'Currencies are shown separately.'}`;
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

  const load = async (desired = page, trigger?: HTMLElement) => {
    if (disposed || busy) return;
    const priorFocus = doc.activeElement;
    const source = trigger ?? (root.contains(priorFocus) ? priorFocus as HTMLElement : null);
    const current = ++generation;
    busy = true;
    controls();
    status.textContent = 'Loading current receivables…';
    try {
      const report = await opts.conn('reception.jobs.receivables', {
        ...query, limit: 50, ...(desired.cursor ? { cursor: desired.cursor } : {}),
      });
      if (disposed || generation !== current) return;
      if (report.format !== 'recued.customer-receivables-aging' || report.version !== 1) {
        throw new Error('This aging report format is unavailable. Refresh and try again.');
      }
      selected = report;
      displayedQuery = query;
      page = { cursor: desired.cursor, previous: [...desired.previous] };
      next = report.next_cursor;
      stalePage = false;
      render(report);
      status.textContent = `${report.rows.length} invoice${report.rows.length === 1 ? '' : 's'} on this page. ${report.matching_rows} match this view.`;
      if (query.bucket !== 'all') status.textContent += ` ${labels[query.bucket]}.`;
    } catch (error) {
      if (!disposed && generation === current) {
        stalePage = true;
        status.textContent = (error instanceof Error ? error.message : 'Receivables could not be loaded.')
          + (selected ? ' Previously loaded receivables remain visible. Refresh aging to retry.' : ' Refresh aging to retry.');
      }
    } finally {
      if (!disposed && generation === current) {
        busy = false;
        controls();
        if (focusOnLoad) {
          focusOnLoad = false;
          if (ownsOpeningFocus()) focusCustomerWorkspace(root);
        } else {
          const fallback = source === review ? [invoiceHeading, refresh] : [previous, more, refresh];
          restoreCustomerWorkspaceControl(doc, source, fallback, priorFocus);
          if (source === review && doc.activeElement === invoiceHeading) {
            const firstRow = rows.firstElementChild ?? invoiceHeading;
            if (firstRow.getBoundingClientRect().bottom > (doc.defaultView?.innerHeight ?? Infinity)) focusCustomerWorkspace(invoices);
          }
        }
      }
    }
  };

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    query = { search: search.value.trim(), bucket: filter.value as ReceivableAgingFilter, ...(currency.value ? { currency: currency.value } : {}) };
    void load({ previous: [] });
  });
  review.addEventListener('click', () => {
    if (busy || review.hidden || !displayedQuery) return;
    query = { ...displayedQuery, bucket: 'needs_review' };
    filter.value = query.bucket;
    void load({ previous: [] }, review);
  });
  refresh.addEventListener('click', () => { if (!busy) void load({ previous: [] }, refresh); });
  more.addEventListener('click', () => {
    if (!busy && !stalePage && next) void load({ cursor: next, previous: [...page.previous, page.cursor] }, more);
  });
  previous.addEventListener('click', () => {
    if (!busy && !stalePage && page.previous.length) {
      void load({ cursor: page.previous.at(-1), previous: page.previous.slice(0, -1) }, previous);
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
      focusOnLoad = true;
      ownsOpeningFocus = focusOwner.capture();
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

const AGING_STYLES = `
[data-receivables-aging][data-customer-financial-workspace] { gap:12px; border:1px solid var(--border); overflow-wrap:anywhere; }
[data-receivables-aging] .aging-toolbar {
  display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:8px 12px;
}
[data-receivables-aging] .aging-toolbar > div { min-width:0; }
[data-receivables-aging] .aging-toolbar h3 { font-size:18px; }
[data-receivables-aging] .aging-meta { color:var(--muted); font-size:12px; }
[data-aging-warning] {
  display:flex; flex-wrap:wrap; align-items:center; gap:6px 12px; justify-content:space-between;
  padding:6px 10px; border:1px solid var(--border); border-radius:var(--wc-radius,9px);
  background:color-mix(in srgb,var(--accent) 7%,var(--surface));
}
[data-receivables-aging] .aging-workspace, [data-receivables-aging] .aging-summary, [data-receivables-aging] .aging-invoices {
  display:grid; min-width:0; gap:8px; align-content:start;
}
[data-receivables-aging] .aging-workspace { gap:16px; }
[data-receivables-aging] [data-aging-totals] { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr)); gap:8px; }
[data-receivables-aging] [data-aging-currency] {
  display:grid; min-width:0; gap:3px; padding:10px 12px; border:1px solid var(--border); border-radius:var(--wc-radius,9px);
}
[data-receivables-aging] :is([data-aging-bands],.aging-report-notes) > summary { cursor:pointer; }
[data-receivables-aging] [data-aging-bands] > summary { margin-block-start:3px; }
[data-receivables-aging] [data-aging-bands] dl { display:grid; grid-template-columns:minmax(0,1fr) auto; margin:6px 0 0; }
[data-receivables-aging] [data-aging-bands] dd { margin:0; overflow-wrap:anywhere; text-align:end; }
[data-receivables-aging] .aging-report-notes > div { display:grid; gap:5px; padding-block-start:6px; }
[data-receivables-aging] [data-aging-rows] { display:grid; gap:8px; }
[data-receivables-aging] .aging-columns { display:none; }
[data-receivables-aging][data-customer-financial-workspace] [data-aging-invoice] { gap:6px; padding:10px 12px; }
[data-receivables-aging] [data-aging-invoice] > div { min-width:0; }
[data-receivables-aging] [data-aging-invoice] strong { font-variant-numeric:tabular-nums; }
[data-receivables-aging] .aging-issue { color:var(--muted); }

@media (min-width:1280px) and (hover:hover) and (pointer:fine) {
  [data-receivables-aging] .aging-workspace {
    grid-template: "invoices summary" / minmax(0,1fr) minmax(14rem,26%);
    align-items:start;
  }
  [data-receivables-aging] .aging-summary { grid-area:summary; }
  [data-receivables-aging] .aging-invoices { grid-area:invoices; }
  [data-receivables-aging] [data-aging-totals] { grid-template-columns:minmax(0,1fr); }
  [data-receivables-aging] .aging-columns,
  [data-receivables-aging][data-customer-financial-workspace] [data-aging-invoice] {
    display:grid; grid-template-columns:minmax(0,1.4fr) minmax(5.25rem,.72fr) minmax(5.5rem,.65fr) 9rem;
    align-items:center; gap:10px;
  }
  [data-receivables-aging] .aging-columns {
    padding-inline:12px; color:var(--muted); font-size:12px; font-weight:600;
  }
  [data-receivables-aging] [data-aging-invoice] > [data-aging-actions] { grid-column:4; gap:4px; }
  [data-receivables-aging][data-customer-financial-workspace] [data-aging-invoice] button { min-height:34px; padding:6px 9px; }
  [data-receivables-aging] .aging-balance-label {
    position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%);
  }
  [data-receivables-aging] .aging-issue { grid-column:2 / 4; }
}
`;
