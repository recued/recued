import { matchesLocalChangeHistory, type Conn, type LocalChangeHistoryView, type LocalChangeSetInspection,
  type ServerRpcRegistry } from '@recued/contracts';
import { focusListTarget, readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import { serializeShellRoute } from '../shell/route.js';
import { createApprovalReviewLayout } from './review-layout.js';
import { LOCAL_CHANGE_STYLES } from './local-change-styles.js';

export const localChangesHref = (id?: string): string => serializeShellRoute('approvals', 'local-changes', id);

const filters = {
  recent: 'All changes', needs_review: 'Needs review', needs_checking: 'Check result', can_undo: 'Can undo',
} satisfies Record<LocalChangeHistoryView, string>;
const states = {
  pending: 'Pending', completed: 'Completed', denied: 'Declined', failed: 'Failed', unknown: 'Check result', expired: 'Expired',
} satisfies Record<LocalChangeSetInspection['status'], string>;

const requestedTime = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
const reference = (id: string): string => '#' + id.slice(4, 12).toUpperCase();

// Project the same small summary from both sources. Never retain the private review returned by get.
const historyRow = (entry: LocalChangeSetInspection) => {
  const records = entry.receipts.filter(item => item.local_receipt.kind === 'records').length;
  const calendar = entry.receipts.filter(item => item.local_receipt.kind === 'local_calendar').length;
  return {
    id: entry.change_set_id, status: entry.status, undo_available: entry.undo_available, requested: entry.created_at,
    type: entry.source_run_id ? 'Records undo' : entry.undo_of ? 'Undo' : 'Changes',
    receipts: entry.status === 'completed'
      ? [records && `Records ×${records}`, calendar && `Calendar ×${calendar}`].filter(Boolean).join(' · ') : '',
    undo: entry.status !== 'completed' ? '' : entry.undo_change_set_id ? 'Undo confirmed' : entry.undo_available ? 'Can undo' : '',
  };
};
type Row = ReturnType<typeof historyRow>;
interface Visit {
  key: string;
  selectedId: string;
  index: number;
  scroll: ListScrollPosition;
  filter: LocalChangeHistoryView;
  supported: boolean;
  cursor: string | null;
  rows: readonly Row[];
}

// A connection owns one return journey. Browser history only contains an opaque key.
const visits = new WeakMap<object, Visit>();
const currentVisit = (owner: object, win: Window | null) => {
  const visit = visits.get(owner);
  return visit && win?.history.state?.recuedLocalChangesVisit === visit.key ? visit : undefined;
};
const plainClick = (event: MouseEvent) =>
  !event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

export const rememberLocalChange = (owner: object, win: Window | null, inspection: LocalChangeSetInspection): void => {
  const visit = currentVisit(owner, win);
  if (visit?.selectedId !== inspection.change_set_id) return;
  const row = historyRow(inspection);
  const rows = visit.rows.filter(item => item.id !== row.id);
  if (matchesLocalChangeHistory(row, visit.filter)) rows.splice(visit.index, 0, row);
  visit.rows = rows;
};

export const localHistoryLink = (doc: Document, owner: object, id: string) => {
  const link = doc.createElement('a');
  link.href = localChangesHref();
  const win = doc.defaultView;
  const visit = currentVisit(owner, win);
  link.textContent = visit?.selectedId === id ? 'Back to changes' : 'Changes made together';
  link.onclick = event => {
    if (!win || !plainClick(event) || visit?.selectedId !== id || currentVisit(owner, win) !== visit) return;
    event.preventDefault();
    win.history.back();
  };
  return link;
};

export const installLocalChangeStyles = (doc: Document) => {
  if (doc.head.querySelector('[data-local-change-styles]')) return;
  const style = doc.createElement('style');
  style.setAttribute('data-local-change-styles', '');
  style.textContent = LOCAL_CHANGE_STYLES;
  doc.head.append(style);
};

export const changeReference = (doc: Document, id: string) => {
  const details = doc.createElement('details');
  details.className = 'local-change-reference';
  const summary = doc.createElement('summary');
  summary.textContent = `Change ${reference(id)}`;
  const code = doc.createElement('code');
  code.textContent = id;
  const copy = doc.createElement('button');
  copy.type = 'button';
  copy.className = 'approval-review-button';
  copy.textContent = 'Copy ID';
  const status = doc.createElement('span');
  status.setAttribute('role', 'status');
  copy.onclick = async () => {
    try {
      await doc.defaultView!.navigator.clipboard.writeText(id);
      status.textContent = 'Copied';
    } catch { status.textContent = 'Select the ID to copy it manually.'; }
  };
  details.append(summary, code, copy, status);
  return details;
};

export const mountLocalChangeHistory = (opts: {
  document: Document; root: HTMLElement; owner: object; call: Conn<ServerRpcRegistry>;
}) => {
  const { document: doc, root, owner } = opts;
  const win = doc.defaultView;
  const visit = currentVisit(owner, win);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const host = el('section', 'local-history');
  host.setAttribute('data-local-change-sets-route', '');
  root.append(host);
  const refresh = el('button', 'approval-review-button', 'Refresh');
  const frame = createApprovalReviewLayout(doc, host, { title: 'Changes made together', view: 'changes', refresh });
  const bar = el('div', 'local-history-bar');
  const field = el('label', 'local-history-filter');
  const select = el('select', '');
  select.setAttribute('aria-label', 'Show changes');
  for (const [value, text] of Object.entries(filters)) {
    const option = el('option', '', text);
    option.value = value;
    select.append(option);
  }
  field.append(el('span', '', 'Show'), select);
  const count = el('span', 'local-history-count');
  count.setAttribute('role', 'status');
  bar.append(field, count);
  host.insertBefore(bar, frame.summary);
  const columns = el('div', 'local-history-row local-history-columns');
  columns.setAttribute('aria-hidden', 'true');
  for (const label of ['Change', 'Status', 'Requested', 'Confirmed changes']) columns.append(el('span', '', label));
  const list = el('ul', 'local-history-list');
  list.setAttribute('role', 'list');
  const footer = el('div', 'local-history-footer');
  const more = el('button', 'approval-review-button', 'Load more');
  more.type = refresh.type = 'button';
  frame.content.append(columns, list, footer);

  let supported = visit?.supported;
  let filter = visit?.filter ?? 'recent';
  let rows = visit?.rows ?? [];
  let cursor = visit?.cursor ?? null;
  let opening: Visit | undefined;
  let disposed = false;
  let busy = false;
  let pending = Promise.resolve();
  const links = new Map<string, HTMLAnchorElement>();
  const reveal = (target: HTMLElement) => {
    const box = target.getBoundingClientRect();
    if (box.top < bar.getBoundingClientRect().bottom || box.bottom > root.getBoundingClientRect().bottom) {
      target.scrollIntoView({ block: 'nearest' });
    }
  };

  const drawRows = () => {
    const active = (doc.activeElement as HTMLElement | null)?.dataset.localChangeEntry;
    links.clear();
    columns.hidden = !rows.length;
    const refs = new Set<string>();
    const duplicates = new Set<string>();
    for (const row of rows) {
      const ref = reference(row.id);
      if (refs.has(ref)) duplicates.add(ref);
      refs.add(ref);
    }
    list.replaceChildren(...rows.map(row => {
      const item = el('li', '');
      const open = el('a', 'local-history-row');
      links.set(row.id, open);
      open.href = localChangesHref(row.id);
      open.dataset.localChangeEntry = row.id;
      const title = el('span', 'local-history-name', row.type);
      const ref = reference(row.id);
      const code = el('code', '', duplicates.has(ref) ? row.id : ref);
      title.append(code);
      const badge = el('span', 'local-history-status', states[row.status]);
      badge.dataset.state = row.status;
      const time = el('time', '', requestedTime.format(row.requested));
      time.dateTime = new Date(row.requested).toISOString();
      time.setAttribute('aria-label', 'Requested ' + time.textContent);
      const receipts = el('span', 'local-history-receipts', row.receipts);
      if (row.undo) receipts.append(el('strong', '', row.undo));
      open.append(title, badge, time, receipts);
      item.append(open);
      return item;
    }));
    if (active && doc.activeElement === doc.body) focusListTarget(links.get(active) ?? refresh);
  };
  const message = (container: HTMLElement, text: string, error = false) => {
    const notice = el('p', '', text);
    notice.setAttribute('role', error ? 'alert' : 'status');
    container.append(notice);
  };
  const update = (paging: boolean, error = '') => {
    host.setAttribute('aria-busy', String(busy));
    refresh.setAttribute('aria-disabled', String(busy));
    select.setAttribute('aria-disabled', String(busy));
    select.value = filter;
    field.hidden = !supported;
    count.textContent = busy && !paging ? 'Loading changes…' : rows.length
      ? `${rows.length} shown${supported ? ' · Newest\u00a0first' : ''}` : '';
    frame.summary.replaceChildren();
    footer.querySelector('p')?.remove();
    if (error) message(paging ? footer : frame.summary, error, true);
    else if (!busy && !rows.length && !cursor) {
      message(frame.summary, filter === 'recent'
        ? 'No changes have been made together yet. A run you look at before it starts can offer it.'
        : filter === 'needs_review' ? 'No changes need review.'
          : filter === 'needs_checking' ? 'No results need checking.' : 'No changes can be undone right now.');
    }
    if (cursor) {
      more.textContent = error && paging ? 'Retry' : busy && paging ? 'Loading more…' : 'Load more';
      more.setAttribute('aria-disabled', String(busy));
      more.setAttribute('aria-busy', String(busy && paging));
      if (!more.isConnected) footer.append(more);
    } else more.remove();
  };

  const load = async (after?: string) => {
    const paging = !!after;
    busy = true;
    let error = '';
    let added: Row | undefined;
    update(paging);
    try {
      if (supported === undefined) {
        supported = (await opts.call('preapproval.capabilities'))?.local_change_history === true;
        if (disposed) return;
      }
      const page = await opts.call('local_changes.list', { cursor: after ?? '', ...(supported ? { history: filter } : {}) });
      if (disposed) return;
      const next = page.items.map(historyRow);
      added = next.find(row => !links.has(row.id));
      rows = paging ? [...rows, ...next.filter(row => !links.has(row.id))] : next;
      cursor = page.next_cursor;
      drawRows();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'The changes could not be loaded.';
    } finally {
      busy = false;
      if (!disposed) {
        const ownsPager = paging && doc.activeElement === more;
        update(paging, error);
        if (ownsPager) {
          const target = added ? links.get(added.id) : cursor ? more : refresh;
          if (target) {
            focusListTarget(target);
            reveal(error ? footer : target);
          }
        }
      }
    }
  };
  const refreshList = () => {
    if (!disposed && !busy) pending = load();
    return pending;
  };
  refresh.onclick = () => { void refreshList(); };
  select.onchange = () => {
    if (disposed || busy || !supported) { select.value = filter; return; }
    focusListTarget(select);
    filter = select.value as LocalChangeHistoryView;
    rows = [];
    cursor = null;
    drawRows();
    restoreListScroll(root, { top: 0, left: 0 });
    void refreshList();
  };
  more.onclick = () => {
    if (disposed || busy || !cursor) return;
    focusListTarget(more);
    pending = load(cursor);
  };
  list.onclick = event => {
    if (!win || !plainClick(event)) return;
    const id = (event.target as Element | null)?.closest<HTMLElement>('[data-local-change-entry]')?.dataset.localChangeEntry;
    if (!id) return;
    try {
      const snapshot = {
        key: win.crypto.randomUUID(), selectedId: id, index: rows.findIndex(row => row.id === id),
        scroll: readListScroll(root), filter, supported: !!supported, cursor, rows,
      };
      win.history.replaceState({ ...win.history.state, recuedLocalChangesVisit: snapshot.key }, '');
      visits.set(owner, snapshot);
      opening = snapshot;
    } catch { /* The link still works without writable history. */ }
  };

  drawRows();
  if (visit) {
    update(false);
    const selected = links.get(visit.selectedId);
    const neighbor = rows[Math.min(visit.index, rows.length - 1)];
    const target = selected ?? (neighbor && links.get(neighbor.id)) ?? (cursor ? more : select);
    if (!selected) {
      count.textContent = 'Change no longer matches this filter.';
    }
    restoreListScroll(root, visit.scroll);
    focusListTarget(target);
    reveal(target);
  } else void refreshList();

  return {
    refresh: refreshList, whenLoaded: () => pending, hasInFlightWork: () => false,
    navigateDeepLinkAfterLeave: (hash: string) => {
      const snapshot = opening;
      opening = undefined;
      if (win && snapshot && hash === localChangesHref(snapshot.selectedId)) {
        try { win.history.replaceState({ ...win.history.state, recuedLocalChangesVisit: snapshot.key }, ''); }
        catch { /* Browser Back can still restore the original list. */ }
      }
      return false;
    },
    dispose() { disposed = true; host.remove(); },
  };
};
