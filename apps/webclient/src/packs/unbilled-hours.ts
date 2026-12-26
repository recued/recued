import type { UnbilledEngagement, UnbilledHoursOverview } from '@recued/contracts';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { invoiceHoursDefaultDates, invoiceHoursMoney, invoiceHoursQuantity } from './invoice-hours-review.js';
import { packDetailAddress } from './pack-app-navigation.js';

export type UnbilledHoursCaller = (input: { through: string }) => Promise<UnbilledHoursOverview>;
export type UnbilledSelection = { row: UnbilledEngagement; restoreFocus(): void };

/** A read-only snapshot independent of the pack's current recipe result. */
export function mountUnbilledHours(doc: Document, read: UnbilledHoursCaller,
  review: (selection: UnbilledSelection) => void, subscribe?: BroadcastSubscriber['on']) {
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = doc.createElement(tag);
    node.textContent = text;
    return node;
  };
  const root = element('section');
  root.className = 'unbilled-hours';
  root.setAttribute('aria-label', 'Unbilled hours');
  const header = element('header');
  const reload = element('button', 'Refresh');
  reload.type = 'button';
  reload.className = 'rx-btn rx-btn-outline rx-btn-sm';
  reload.setAttribute('aria-label', 'Refresh unbilled hours');
  const status = element('p', 'Checking for unbilled hours…');
  status.setAttribute('role', 'status');
  const content = element('div');
  header.append(element('h3', 'Unbilled hours'), reload);
  root.append(element('style', STYLES), header, status, content);
  let visible = 3;
  let generation = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const buttons = new Map<string, HTMLButtonElement>();

  const render = (data: UnbilledHoursOverview) => {
    const count = data.engagements.length;
    status.textContent = count
      ? `${count} ${count === 1 ? 'engagement' : 'engagements'} through ${data.through} · Estimated at current rates`
      : `No hours ready to bill through ${data.through}.`;
    const previous = doc.activeElement;
    const focusId = previous && content.contains(previous) ? previous.getAttribute('data-engagement') : null;
    const totals = element('div');
    totals.className = 'unbilled-totals';
    for (const total of data.totals) {
      const amount = element('div');
      amount.append(element('strong', invoiceHoursMoney(total.amount_cents, total.currency)));
      if (total.prior_months_cents) amount.append(element('span',
        'Including ' + invoiceHoursMoney(total.prior_months_cents, total.currency) + ' from earlier months'));
      totals.append(amount);
    }
    const list = element('ul');
    const more = element('button');
    more.type = 'button';
    more.className = 'rx-btn rx-btn-outline rx-btn-sm';
    buttons.clear();
    const appendRows = () => {
      const start = list.childElementCount;
      for (const row of data.engagements.slice(start, visible)) {
        const item = element('li');
        const detail = element('div');
        detail.append(element('strong', row.client), element('span', row.label));
        const work = element('div');
        work.append(element('strong', invoiceHoursMoney(row.amount_cents, row.currency)),
          element('span', `${invoiceHoursQuantity(row.minutes)} h · Oldest ${row.from}`));
        const open = element('button', 'Review');
        open.type = 'button';
        open.className = 'rx-btn rx-btn-outline rx-btn-sm';
        open.dataset.engagement = row.engagement_id;
        open.setAttribute('aria-label', `Review hours for ${row.client} · ${row.label}`);
        open.addEventListener('click', () => {
          open.focus({ preventScroll: true });
          // A refresh while reviewing can replace the trigger or retire its last hours.
          review({ row, restoreFocus() {
            if (root.isConnected && doc.activeElement === doc.body) (buttons.get(row.engagement_id) ?? reload).focus();
          } });
        });
        buttons.set(row.engagement_id, open);
        item.append(detail, work, open);
        list.append(item);
      }
      more.hidden = visible >= count;
      more.textContent = `Show more engagements (${Math.max(0, count - visible)} remaining)`;
      return list.children[start]?.querySelector('button');
    };
    more.addEventListener('click', () => {
      visible += 10;
      appendRows()?.focus();
    });
    appendRows();
    const hadFocus = content.contains(previous);
    content.replaceChildren();
    if (count) content.append(totals, list, more);
    if (data.unpriced_entries) content.append(element('p',
      `${data.unpriced_entries} time ${data.unpriced_entries === 1 ? 'entry has' : 'entries have'} no estimate. Check the engagement, currency and hourly rate in Billable Hours.`));
    if (data.has_retainer_time) {
      const note = element('p', 'Retainer hours are separate. Review them under Monthly retainers in ');
      const link = element('a', 'Billable Hours');
      link.href = packDetailAddress('billable-hours').hash;
      note.append(link, '.');
      content.append(note);
    }
    if (hadFocus) (focusId ? buttons.get(focusId) ?? reload : reload).focus({ preventScroll: true });
  };

  const refresh = async () => {
    if (disposed) return;
    clearTimeout(timer);
    const request = ++generation;
    reload.setAttribute('aria-disabled', 'true');
    root.setAttribute('aria-busy', 'true');
    try {
      const data = await read({ through: invoiceHoursDefaultDates().through });
      if (request !== generation) return;
      root.hidden = false;
      render(data);
    } catch (cause) {
      if (request !== generation) return;
      buttons.clear();
      content.replaceChildren();
      const problem = classifyRpcError(cause);
      root.hidden = problem.code === 'unknown_method';
      status.textContent = problem.copy;
    } finally {
      if (request === generation) { reload.removeAttribute('aria-disabled'); root.removeAttribute('aria-busy'); }
    }
  };
  reload.addEventListener('click', () => { if (!root.hasAttribute('aria-busy')) void refresh(); });
  const unsubscribe = subscribe?.('records', event => {
    if (event.publisher !== 'recued-core' || !['billable-hours', 'invoice-book'].includes(event.pack_slug)) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void refresh(); }, 400);
  });
  void refresh();
  return { root, refresh, dispose() { disposed = true; generation++; clearTimeout(timer); unsubscribe?.(); root.remove(); } };
}

const STYLES = `
  .unbilled-hours { min-width:0; padding:14px; border:1px solid var(--border); border-radius:var(--wc-radius,9px);
    background:var(--surface); overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }
  .unbilled-hours :is(header,.unbilled-totals) { display:flex; align-items:center; flex-wrap:wrap; gap:8px 20px; }
  .unbilled-hours header { justify-content:space-between; }
  .unbilled-hours h3 { font-size:1rem; margin:0; }
  .unbilled-hours :is(span,p) { display:block; font-size:13px; color:var(--fg-muted); margin:3px 0 0; }
  .unbilled-hours .unbilled-totals { margin:10px 0; font-size:1.2rem; }
  .unbilled-hours ul { padding:0; margin:0; list-style:none; }
  .unbilled-hours li { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto; align-items:center;
    gap:6px 14px; border-top:1px solid var(--border); padding:10px 0; font-size:14px; }
  .unbilled-hours li > div:nth-child(2) { text-align:end; }
  .unbilled-hours button[hidden] { display:none; }
  @container pack-work (max-width: 520px) {
    .unbilled-hours li { grid-template-columns:minmax(0,1fr) auto; }
    .unbilled-hours li > div:nth-child(2) { text-align:start; grid-column:1; }
    .unbilled-hours li button { grid-column:2; grid-row:1 / span 2; min-height:42px; }
  }
`;
