import type { Conn, CustomerAccountWork, CustomerAccountWorkJob, ServerRpcRegistry } from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import {
  receptionCustomerJobAddress, receptionEndpointDetailAddress, receptionInboxTargetAddress,
  receptionSectionAddress, receptionSignoffAddress,
} from './navigation.js';
import { focusCustomerWorkspace, restoreCustomerWorkspaceControl } from './customer-workspace-focus.js';

const groups = [
  { id: 'needs_action', label: 'Needs your action' },
  { id: 'waiting_customer', label: 'Waiting on the customer' },
  { id: 'in_progress', label: 'In progress' },
] as const;

const nextLink = ({ job_id, next }: CustomerAccountWorkJob) => {
  switch (next.kind) {
    case 'review_signoff':
      return { label: 'Review sign-off reply', href: receptionInboxTargetAddress(next.target_id) };
    case 'review_completion':
      return { label: 'Review completion reply', href: receptionInboxTargetAddress(next.target_id) };
    case 'view_signoff':
      return { label: 'View sign-off request', href: receptionSignoffAddress(next.target_id) };
    case 'view_completion':
      return { label: 'View completion request', href: receptionEndpointDetailAddress(next.target_id).hash };
    case 'review_corrections':
      return { label: 'Review corrections', href: receptionCustomerJobAddress(job_id,'activity').hash };
    case 'view_activity':
      return { label: 'View job activity', href: receptionCustomerJobAddress(job_id,'activity').hash };
  }
};

export const mountCustomerAccountWork = (opts: {
  host: HTMLElement;
  document: Document;
  conn: Conn<Pick<ServerRpcRegistry,'reception.accounts.work'>>;
  accountId: string;
}) => {
  const { document: doc, accountId } = opts;
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string, parent: HTMLElement | DocumentFragment) => {
    const node = doc.createElement(tag);
    node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  const root = add('section','',opts.host);
  root.setAttribute('data-customer-account-work','');
  root.setAttribute('aria-label','Customer account open work');
  add('style', accountWorkStyles, root);
  const header = add('header', '', root);
  header.className = 'account-work-header';
  const heading = add('h2', 'Open work', header);
  const tools = add('div', '', header);
  tools.setAttribute('data-account-work-tools','');
  add('a','← Back to customer accounts',tools).href = receptionSectionAddress('accounts').hash;
  const refresh = add('button', 'Refresh open work', tools);
  refresh.type = 'button';
  const status = add('p', '', header);
  status.setAttribute('role','status');
  const body = add('div', '', root);
  body.className = 'account-work-groups';
  let disposed = false;
  let loading = false;
  let hasReport = false;

  const render = (report: CustomerAccountWork): HTMLElement | undefined => {
    const focusedJob = doc.activeElement?.closest<HTMLElement>('[data-account-work-job]')?.dataset.accountWorkJob;
    let nextFocus: HTMLElement | undefined = focusedJob === undefined ? undefined : refresh;
    const columns = doc.createDocumentFragment();
    heading.textContent = `Open work — ${report.customer}`;
    if (report.unavailable_job_count > 0) {
      const count = report.unavailable_job_count;
      status.textContent = `${count} linked ${count === 1 ? 'job needs' : 'jobs need'} a status check. Refresh open work to try again.`;
    } else if (!report.jobs.length) {
      status.textContent = report.linked_job_count > 0 ? 'No open work on these jobs.' : 'Link jobs to this account to see open work.';
    } else {
      status.textContent = '';
    }
    for (const group of groups) {
      const jobs = report.jobs.filter(job => job.group === group.id);
      if (!jobs.length) continue;
      const section = add('section', '', columns);
      section.setAttribute('aria-label',group.label);
      section.dataset.accountWorkGroup = group.id;
      const groupHeader = add('div', '', section);
      groupHeader.className = 'account-work-group-header';
      add('h3', group.label, groupHeader);
      add('span', `${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}`, groupHeader).className = 'account-work-count';
      const rows = add('ul', '', section);
      rows.setAttribute('role','list');
      for (const job of jobs) {
        const item = add('li', '', rows);
        item.dataset.accountWorkJob = job.job_id;
        const identity = add('div', '', item);
        identity.className = 'account-work-job-heading';
        add('h4', job.quote_label, identity);
        if (job.quote_reference) add('span', job.quote_reference, identity).className = 'account-work-reference';
        const milestone = add('p', job.milestone.title, item);
        milestone.className = 'account-work-milestone';
        const at = new Date(job.milestone.recorded_at);
        if (Number.isFinite(at.getTime())) {
          add('time', formatClientDateTime(job.milestone.recorded_at, { includeSeconds: false }), milestone).dateTime = at.toISOString();
        }
        const action = nextLink(job);
        const link = add('a', action.label, item);
        link.className = 'account-work-action';
        link.href = action.href;
        if (job.job_id === focusedJob) nextFocus = link;
      }
    }
    body.replaceChildren(columns);
    return nextFocus;
  };
  const load = async () => {
    if (disposed || loading) return;
    const trigger = doc.activeElement === refresh ? refresh : null;
    loading = true;
    refresh.disabled = true;
    body.setAttribute('aria-busy', 'true');
    status.textContent = hasReport ? 'Refreshing open work…' : 'Loading open work…';
    let nextFocus: HTMLElement | undefined;
    try {
      const report = await opts.conn('reception.accounts.work', { account_id: accountId });
      if (disposed) return;
      if (report.account_id !== accountId) throw new Error('The open work response belongs to another account. Refresh to try again.');
      nextFocus = render(report);
      hasReport = true;
      refresh.textContent = 'Refresh open work';
    } catch (error) {
      if (disposed) return;
      const failure = classifyRpcError(error);
      const keepReport = hasReport && failure.connectionCaused && failure.kind !== 'auth';
      if (keepReport) {
        status.textContent = 'Could not refresh open work. Showing the last loaded results.';
        refresh.textContent = 'Retry refresh';
      } else {
        if (body.contains(doc.activeElement)) nextFocus = refresh;
        body.replaceChildren();
        hasReport = false;
        heading.textContent = 'Open work';
        status.textContent = failure.copy;
        refresh.textContent = 'Retry loading open work';
      }
    } finally {
      if (!disposed) {
        loading = false;
        refresh.disabled = false;
        body.setAttribute('aria-busy', 'false');
        if (nextFocus && doc.activeElement === doc.body) nextFocus.focus();
        else restoreCustomerWorkspaceControl(doc, trigger);
      }
    }
  };
  refresh.addEventListener('click',() => { void load(); });
  focusCustomerWorkspace(root);
  void load();
  return { dispose: () => { disposed = true; root.remove(); } };
};

const accountWorkStyles = `
[data-customer-account-work] { display: grid; gap: 12px; min-width: 0; overflow-wrap: anywhere; }
.account-work-header {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; column-gap: 16px;
  padding-block: 8px; background: var(--surface);
}
[data-customer-account-work] .account-work-header h2 { margin: 0; font-size: 1.2rem; line-height: 1.4; }
[data-account-work-tools] { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
[data-customer-account-work] [data-account-work-tools] button, [data-customer-account-work] .account-work-action {
  box-sizing: border-box; max-width: 100%; min-height: 44px; padding: 6px 10px;
  color: var(--fg); background: var(--surface); border: 1px solid var(--border-strong);
  border-radius: var(--wc-radius, 9px); font: inherit; line-height: 1.4;
}
[data-account-work-tools] a { display: inline-flex; align-items: center; min-height: 44px; color: var(--accent); }
[data-account-work-tools] button { cursor: pointer; }
[data-account-work-tools] button:disabled { opacity: .6; cursor: default; }
[data-customer-account-work] .account-work-header [role="status"] { flex-basis: 100%; margin: 0; }
[data-customer-account-work] .account-work-header [role="status"]:not(:empty) {
  margin-block-start: 8px; padding: 6px 10px; border-inline-start: 2px solid var(--accent);
  background: var(--surface-sunk);
}
.account-work-groups { display: grid; gap: 12px; min-width: 0; align-items: start; }
[data-account-work-group] {
  min-width: 0; padding: 10px; background: var(--surface-sunk);
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
}
.account-work-group-header, .account-work-job-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.account-work-group-header { justify-content: space-between; margin-block-end: 8px; }
[data-customer-account-work] :is(h3, h4) { margin: 0; font-size: .875rem; line-height: 1.45; }
.account-work-count, .account-work-reference, .account-work-milestone time { color: var(--fg-muted); font-size: .8rem; }
.account-work-reference, .account-work-milestone time { font-variant-numeric: tabular-nums; }
.account-work-groups ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.account-work-groups li {
  display: grid; gap: 5px; min-width: 0; padding: 10px;
  border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
}
[data-customer-account-work] .account-work-milestone { margin: 0; font-size: .875rem; }
.account-work-milestone time { display: block; }
[data-customer-account-work] .account-work-action {
  display: inline-flex; align-items: center; justify-self: start; text-decoration: none;
}
[data-account-work-group="needs_action"] .account-work-action {
  color: var(--accent); background: var(--accent-weak); border-color: transparent; font-weight: 600;
}
.account-work-action:hover { text-decoration: underline; }
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  .account-work-header { position: sticky; inset-block-start: 0; z-index: 1; border-block-end: 1px solid var(--border); }
  .account-work-groups { grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr)); }
  [data-customer-account-work] :is([data-account-work-tools] a, [data-account-work-tools] button, .account-work-action) {
    min-height: 36px;
  }
  .account-work-action { scroll-margin-block-start: 7rem; }
}
`;
