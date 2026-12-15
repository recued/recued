import { preapprovalNeedsChecking, type Conn, type PreapprovalHistoryView, type PreapprovalInspection,
  type ServerRpcRegistry } from '@recued/contracts';
import { focusListTarget, readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import { serializeShellRoute } from '../shell/route.js';
import { createApprovalReviewLayout } from './review-layout.js';

export const preapprovalHref = (proposalId?: string): string =>
  serializeShellRoute('approvals', 'preapproval', proposalId);

const statusLabels = {
  prepared: 'Prepared', active: 'Active', running: 'Running', held: 'Held', succeeded: 'Completed',
  partial: 'Partially completed', failed: 'Failed', in_doubt: 'Outcome checked', cancelled: 'Cancelled',
  expired: 'Expired', invalidated: 'Invalidated',
} as const;

interface RunRow {
  id: string;
  title: string;
  outcome: string;
  needsChecking: boolean;
  requestedAt: number;
  count: number;
}

const runRow = (run: PreapprovalInspection): RunRow => {
  const stopped = run.members.find(member => member.mail_follow_up_stop)?.mail_follow_up_stop;
  const undo = run.mail_undo_send;
  const needsChecking = preapprovalNeedsChecking(run);
  const outcome = undo ? ('draft_id' in undo ? 'Send undone' : 'Waiting to send')
    : needsChecking ? 'Needs checking'
      : stopped ? (stopped.kind === 'review' ? 'Needs review' : 'Skipped')
        : run.status === 'awaiting_owner' ? 'Awaiting review' : statusLabels[run.execution_status];
  return {
    id: run.proposal_id,
    title: run.run_title ?? run.reviewed?.recipe.display_name ?? run.retired_review?.recipe_name
      ?? run.members[0]?.label ?? 'Reviewed run',
    outcome, needsChecking, requestedAt: run.created_at, count: run.members.length,
  };
};

interface HistoryVisit {
  readonly key: string;
  readonly selectedId: string;
  readonly selectedIndex: number;
  readonly scroll: ListScrollPosition;
  readonly supportsHistory: boolean;
  readonly filter: PreapprovalHistoryView;
  readonly cursor: string | null;
  rows: readonly RunRow[];
}

// Only the visit key goes into browser history. Rows stay scoped to the active server connection.
const historyVisits = new WeakMap<object, HistoryVisit>();
const matchingVisit = (owner: object, view: Window | null): HistoryVisit | undefined => {
  const visit = historyVisits.get(owner);
  return visit && view?.history.state?.recuedReviewedRunsVisit === visit.key ? visit : undefined;
};

export const rememberReviewedRun = (owner: object, view: Window | null, run: PreapprovalInspection): void => {
  const visit = matchingVisit(owner, view);
  if (visit?.selectedId !== run.proposal_id) return;
  const row = runRow(run);
  if (visit.filter === 'needs_checking' && !row.needsChecking) {
    visit.rows = visit.rows.filter(item => item.id !== row.id);
  } else if (visit.rows.some(item => item.id === row.id)) {
    visit.rows = visit.rows.map(item => item.id === row.id ? row : item);
  } else {
    // The same run may need checking again while revisiting its detail from browser Forward.
    visit.rows = [...visit.rows.slice(0, visit.selectedIndex), row, ...visit.rows.slice(visit.selectedIndex)];
  }
};

const plainClick = (event: MouseEvent): boolean =>
  !event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

export const reviewedRunsBackLink = (doc: Document, owner: object, proposalId: string): HTMLAnchorElement => {
  const view = doc.defaultView;
  const visit = matchingVisit(owner, view);
  const link = doc.createElement('a');
  link.href = preapprovalHref();
  link.textContent = visit?.selectedId === proposalId ? 'Back to reviewed runs' : 'Every run you have looked at';
  link.onclick = event => {
    if (!view || !plainClick(event) || visit?.selectedId !== proposalId || historyVisits.get(owner) !== visit) return;
    event.preventDefault();
    view.history.back();
  };
  return link;
};

const HISTORY_STYLES = `
[data-recued-reviewed-runs] .approval-review-back,
[data-recued-reviewed-runs] .approval-review-summary:empty,
[data-recued-reviewed-runs] .approval-review-actions:empty { display: none; }
[data-recued-reviewed-runs] .approval-review-header { margin-bottom: 12px; }
[data-recued-reviewed-runs] h1 { flex-basis: 150px; }
[data-recued-reviewed-runs] .approval-view-nav { margin-bottom: 8px; }
.reviewed-runs-toolbar {
  position: sticky; top: 0; z-index: 1; display: flex; align-items: center; flex-wrap: wrap;
  gap: 8px; padding: 6px 0 8px; border-bottom: 1px solid var(--border); background: var(--surface);
}
.reviewed-runs-filter { display: flex; align-items: center; gap: 8px; color: var(--muted); }
.reviewed-runs-toolbar select {
  box-sizing: border-box; min-height: var(--wc-control-h, 40px); max-width: 100%;
  padding: 6px 8px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  background: var(--surface); color: var(--fg); font: inherit;
}
.reviewed-runs-toolbar select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.reviewed-runs-filter[hidden] { display: none; }
.reviewed-runs-toolbar .reviewed-runs-more { margin-inline-start: auto; }
.reviewed-runs-list { margin: 0; padding: 0; list-style: none; }
.reviewed-runs-row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: 'title count' 'outcome time';
  align-items: center; gap: 2px 8px; min-width: 0; padding: 2px 10px 9px;
}
.reviewed-runs-list > .reviewed-runs-row { border-bottom: 1px solid var(--border); }
[data-recued-reviewed-runs] .approval-review-content { gap: 0; }
[data-recued-reviewed-runs] .reviewed-runs-title {
  grid-area: title; justify-self: start; min-width: 0; padding-inline: 0; font-weight: 650;
  scroll-margin-block-start: 108px;
}
.reviewed-runs-outcome { grid-area: outcome; min-width: 0; }
.reviewed-runs-time { grid-area: time; color: var(--muted); }
.reviewed-runs-count { grid-area: count; color: var(--muted); }
.reviewed-runs-row :is(.reviewed-runs-time, .reviewed-runs-count) { justify-self: end; font-size: 12px; }
.reviewed-runs-badge {
  justify-self: start; padding: 2px 6px; border-radius: 5px;
  background: var(--surface-sunk); color: var(--fg); font-size: 12px; font-weight: 600;
}
.reviewed-runs-badge[data-needs-checking] { border-inline-start: 2px solid var(--danger); }
.reviewed-runs-columns { display: none; }
@container approval-review (min-width: 680px) {
  .reviewed-runs-row {
    grid-template-columns: minmax(0, 1.45fr) minmax(0, .85fr) minmax(0, 1fr) minmax(4.5rem, .44fr);
    grid-template-areas: 'title outcome time count';
    padding-block: 2px; gap: 16px;
  }
  .reviewed-runs-row :is(.reviewed-runs-time, .reviewed-runs-count) { justify-self: start; }
  .reviewed-runs-columns:not([hidden]) {
    display: grid; padding-block: 5px; border-bottom: 1px solid var(--border);
    color: var(--muted); font-size: 12px; font-weight: 600;
  }
  [data-recued-reviewed-runs] .reviewed-runs-title { scroll-margin-block-start: 56px; }
}
`;

const requestedTime = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

export const mountReviewedRuns = (opts: { root: HTMLElement; document: Document;
  owner: object; call: Conn<ServerRpcRegistry> }) => {
  const { document: doc, root, owner } = opts;
  const view = doc.defaultView;
  const visit = matchingVisit(owner, view);
  const host = doc.createElement('section');
  host.setAttribute('data-recued-preapproval-route', '');
  host.setAttribute('data-recued-reviewed-runs', '');
  root.append(host);
  if (!doc.head.querySelector('[data-recued-reviewed-runs-styles]')) {
    const styles = doc.createElement('style');
    styles.setAttribute('data-recued-reviewed-runs-styles', '');
    styles.textContent = HISTORY_STYLES;
    doc.head.append(styles);
  }

  const button = (label: string) => {
    const element = doc.createElement('button');
    element.type = 'button';
    element.className = 'approval-review-button';
    element.textContent = label;
    return element;
  };
  const refresh = button('Refresh');
  const frame = createApprovalReviewLayout(doc, host, { title: 'Run reviews', view: 'runs', refresh });
  const controls = doc.createElement('div');
  controls.className = 'reviewed-runs-toolbar';
  const field = doc.createElement('div');
  field.className = 'reviewed-runs-filter';
  const label = doc.createElement('label');
  label.textContent = 'Outcome';
  const select = doc.createElement('select');
  select.id = 'reviewed-runs-outcome';
  label.htmlFor = select.id;
  for (const [value, text] of [['recent', 'All outcomes'], ['needs_checking', 'Needs checking']]) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = text;
    select.append(option);
  }
  field.append(label, select);
  const more = button('Load more');
  more.classList.add('reviewed-runs-more');
  controls.append(field, more);
  host.insertBefore(controls, frame.summary);

  const columns = doc.createElement('div');
  columns.className = 'reviewed-runs-row reviewed-runs-columns';
  columns.setAttribute('aria-hidden', 'true');
  for (const label of ['Run', 'Outcome', 'Requested', 'Operations']) {
    const column = doc.createElement('span');
    column.textContent = label;
    columns.append(column);
  }
  const list = doc.createElement('ul');
  list.className = 'reviewed-runs-list';
  list.setAttribute('role', 'list');
  frame.content.append(columns, list);

  let filter = visit?.filter ?? 'recent';
  let supportsHistory = visit?.supportsHistory;
  let rows: readonly RunRow[] = visit?.rows ?? [];
  let cursor = visit?.cursor ?? null;
  let loaded = visit !== undefined;
  let busy = false;
  let disposed = false;
  let error = '';
  let opening: HistoryVisit | undefined;

  const focusedRow = (id: string): HTMLAnchorElement | undefined =>
    Array.from(list.querySelectorAll<HTMLAnchorElement>('[data-preapproval-entry]'))
      .find(link => link.dataset.preapprovalEntry === id);
  const reveal = (link: HTMLElement) => {
    const box = link.getBoundingClientRect();
    if (view && (box.top < controls.getBoundingClientRect().bottom || box.bottom > view.innerHeight)) {
      link.scrollIntoView({ block: 'nearest' });
    }
  };
  const render = () => {
    const activeId = (doc.activeElement as HTMLElement | null)?.dataset.preapprovalEntry;
    refresh.setAttribute('aria-disabled', String(busy));
    select.value = filter;
    select.setAttribute('aria-disabled', String(busy));
    field.hidden = supportsHistory !== true;
    more.hidden = !cursor;
    more.setAttribute('aria-disabled', String(busy));
    more.setAttribute('aria-busy', String(busy));
    if (busy) host.setAttribute('aria-busy', 'true');
    else host.removeAttribute('aria-busy');

    const notice = error || (rows.length === 0 ? busy || !loaded ? 'Loading reviewed runs…'
      : cursor ? 'Load more to see earlier runs.'
        : filter === 'needs_checking' ? 'No runs need checking.' : 'You have not looked at any runs yet.' : '');
    if (notice) {
      const message = doc.createElement('p');
      message.setAttribute('role', error ? 'alert' : 'status');
      message.textContent = notice;
      frame.summary.replaceChildren(message);
    } else frame.summary.replaceChildren();
    columns.hidden = rows.length === 0;
    list.replaceChildren(...rows.map((row, index) => {
      const item = doc.createElement('li');
      item.className = 'reviewed-runs-row';
      const open = doc.createElement('a');
      open.className = 'reviewed-runs-title';
      open.href = preapprovalHref(row.id);
      open.dataset.preapprovalEntry = row.id;
      open.textContent = row.title;
      const badge = doc.createElement('span');
      badge.className = 'reviewed-runs-outcome reviewed-runs-badge';
      badge.id = `reviewed-run-outcome-${index}`;
      badge.toggleAttribute('data-needs-checking', row.needsChecking);
      badge.textContent = row.outcome;
      const time = doc.createElement('time');
      time.className = 'reviewed-runs-time';
      time.id = `reviewed-run-requested-${index}`;
      const requested = new Date(row.requestedAt);
      time.dateTime = requested.toISOString();
      time.textContent = requestedTime.format(requested);
      time.setAttribute('aria-label', `Requested ${time.textContent}`);
      const count = doc.createElement('span');
      count.className = 'reviewed-runs-count';
      count.id = `reviewed-run-operations-${index}`;
      count.textContent = `${row.count} ${row.count === 1 ? 'operation' : 'operations'}`;
      open.setAttribute('aria-describedby', `${badge.id} ${time.id} ${count.id}`);
      item.append(open, badge, time, count);
      return item;
    }));
    if (activeId && doc.activeElement === doc.body) focusListTarget(focusedRow(activeId) ?? (supportsHistory ? select : refresh));
  };

  const load = async (after?: string) => {
    if (disposed || busy) return;
    busy = true;
    error = '';
    const pastRows = rows.length;
    render();
    try {
      if (supportsHistory === undefined) {
        supportsHistory = (await opts.call('preapproval.capabilities'))?.reviewed_run_history === true;
        if (disposed) return;
      }
      const page = await opts.call('preapproval.list', {
        ...(after ? { cursor: after } : {}),
        ...(supportsHistory ? { history: filter } : {}),
      });
      if (disposed) return;
      const next = page.proposals.map(runRow);
      rows = after ? [...rows, ...next] : next;
      cursor = page.next_cursor;
      loaded = true;
    } catch (cause) {
      if (!disposed) error = cause instanceof Error ? cause.message : 'Recued could not load the reviewed runs.';
    } finally {
      busy = false;
      if (!disposed) {
        const ownsPager = after && doc.activeElement === more;
        render();
        if (ownsPager && !error) {
          const firstAdded = rows[pastRows];
          const target = firstAdded ? focusedRow(firstAdded.id) : cursor === null ? refresh : undefined;
          if (target) { focusListTarget(target); reveal(target); }
        }
      }
    }
  };

  let pending = Promise.resolve();
  const refreshList = () => {
    if (!busy && !disposed) pending = load();
    return pending;
  };
  refresh.onclick = () => { void refreshList(); };
  more.onclick = () => {
    if (!cursor || busy) return;
    more.focus({ preventScroll: true });
    pending = load(cursor);
  };
  select.onchange = () => {
    if (busy) { select.value = filter; return; }
    filter = select.value === 'needs_checking' ? 'needs_checking' : 'recent';
    rows = [];
    cursor = null;
    loaded = false;
    restoreListScroll(root, { top: 0, left: 0 });
    void refreshList();
  };
  list.onclick = event => {
    if (!view || !plainClick(event)) return;
    const id = (event.target as Element | null)?.closest<HTMLElement>('[data-preapproval-entry]')?.dataset.preapprovalEntry;
    if (!id) return;
    const snapshot: HistoryVisit = {
      key: Math.random().toString(36).slice(2), selectedId: id, selectedIndex: rows.findIndex(row => row.id === id),
      scroll: readListScroll(root), filter, supportsHistory: supportsHistory === true, cursor, rows,
    };
    try {
      view.history.replaceState({ ...view.history.state, recuedReviewedRunsVisit: snapshot.key }, '');
      historyVisits.set(owner, snapshot);
      opening = snapshot;
    } catch { /* The review can still open in environments without writable history. */ }
  };

  if (visit) {
    render();
    const neighbor = visit.rows[Math.min(visit.selectedIndex, visit.rows.length - 1)];
    const target = focusedRow(visit.selectedId) ?? (neighbor ? focusedRow(neighbor.id) : undefined)
      ?? (cursor ? more : frame.heading);
    restoreListScroll(root, visit.scroll);
    focusListTarget(target);
    reveal(target);
  } else void refreshList();

  return {
    refresh: refreshList, whenLoaded: () => pending, hasInFlightWork: () => false,
    navigateDeepLinkAfterLeave: (hash: string) => {
      const snapshot = opening;
      opening = undefined;
      if (view && snapshot && hash === preapprovalHref(snapshot.selectedId)) {
        try { view.history.replaceState({ ...view.history.state, recuedReviewedRunsVisit: snapshot.key }, ''); }
        catch { /* The review can still open in environments without writable history. */ }
      }
      return false;
    },
    dispose() { disposed = true; host.remove(); },
  };
};
