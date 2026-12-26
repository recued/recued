import { mailWorkSummary, type MailWorkCursor, type MailWorkDetail, type MailWorkSummary } from '@recued/contracts';
import { escapeHtml as e } from '@recued/ui-shared';
import { focusListTarget, readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { MAIL_WORK_LIST_STYLES } from './mail-work-list-styles.js';
import type { MailWorkRouteOptions } from './mail-work-route.js';

const filters = { all: 'All work', review: 'Needs review', active: 'Active', resolved: 'Resolved', archived: 'Archived' };
type Filter = keyof typeof filters;
const pageSize = 30;
const workHref = (id: string) => serializeShellRoute('mail', 'work', id);
const time = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const priority = (row: MailWorkSummary) => row.status !== 'active' ? 3
  : !row.needs_review ? 2 : row.review_reason === 'first' ? 1 : 0;
const compare = (a: MailWorkSummary, b: MailWorkSummary) =>
  priority(a) - priority(b) || b.updated_at - a.updated_at || a.id.localeCompare(b.id);
const label = (row: MailWorkSummary) => !row.needs_review ? filters[row.status]
  : row.review_reason === 'first' ? 'First review' : row.review_reason === 'changed' ? 'Changed since review' : 'Needs review';

interface Visit {
  key: string;
  selectedId: string;
  index: number;
  scroll: ListScrollPosition;
  query: string;
  filter: Filter;
  limit: number;
  rows: MailWorkSummary[];
  incomplete: boolean;
}

// Only an opaque key travels in browser history. Keep one summary-only visit per connection.
const visits = new WeakMap<object, Visit>();
const currentVisit = (opts: MailWorkRouteOptions) => {
  const visit = visits.get(opts.historyOwner ?? opts.callers);
  return visit && opts.root.ownerDocument.defaultView?.history.state?.recuedMailWorkVisit === visit.key ? visit : undefined;
};
export const plainWorkClick = (event: MouseEvent) =>
  !event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

export const forgetInaccessibleWork = (opts: MailWorkRouteOptions, cause: unknown) => {
  const { kind, code } = classifyRpcError(cause);
  if (kind !== 'auth' && code !== 'server_locked' && code !== 'forbidden' && code !== 'unauthorized') return false;
  visits.delete(opts.historyOwner ?? opts.callers);
  return true;
};

export const rememberMailWork = (opts: MailWorkRouteOptions, id: string, value: MailWorkDetail | null): void => {
  const visit = currentVisit(opts);
  if (visit?.selectedId !== id) return;
  visit.rows = visit.rows.filter(row => row.id !== id);
  if (value) visit.rows.push(mailWorkSummary(value.work, value.needs_review));
};
export const backToMailWork = (opts: MailWorkRouteOptions, id: string): boolean => {
  const win = opts.root.ownerDocument.defaultView;
  if (!win || currentVisit(opts)?.selectedId !== id) return false;
  win.history.back();
  return true;
};

const rowHtml = (row: MailWorkSummary, duplicate: boolean) => `<article class="work-card">
  <a href="${e(workHref(row.id))}" data-work-entry="${e(row.id)}">
    <strong>${e(row.title)}${duplicate ? ` <code>#${e(row.id.slice(3, 11))}</code>` : ''}</strong>
    <span class="work-state"${row.needs_review ? ' data-review' : ''}>${e(label(row))}</span>
    <time datetime="${new Date(row.updated_at).toISOString()}">Work updated ${e(time.format(row.updated_at))}</time>
  </a></article>`;

const groupTitle = (row: MailWorkSummary, filter: Filter) => {
  if (row.needs_review) return 'Needs review';
  if (row.status === 'active') return 'Active';
  return filter === 'resolved' || filter === 'archived' ? filters[filter] : 'Resolved and archived';
};

const renderGroups = (shown: MailWorkSummary[], filter: Filter) => {
  const groups = new Map<string, MailWorkSummary[]>();
  // A conversation can have several investigations with the same subject and edit time.
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const identity = (row: MailWorkSummary) => `${row.title} ${time.format(row.updated_at)}`;
  for (const row of shown) {
    const title = groupTitle(row, filter);
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title)!.push(row);
    const key = identity(row);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return [...groups].map(([title, items]) => `<section class="work-group"><h2>${title}</h2>
    ${items.map(row => rowHtml(row, duplicates.has(identity(row)))).join('')}</section>`).join('');
};

export const mountMailWorkList = (opts: MailWorkRouteOptions) => {
  const { root } = opts;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const visit = currentVisit(opts);
  let query = visit?.query ?? '';
  let filter = visit?.filter ?? 'all';
  let limit = visit?.limit ?? pageSize;
  let rows = visit?.rows.sort(compare) ?? [];
  let complete = !!visit && !visit.incomplete;
  let shown: MailWorkSummary[] = [];
  let opening: Visit | undefined;
  let busy = false;
  let disposed = false;
  let error = '';
  let pending = Promise.resolve();
  const checked = new Map<string, MailWorkSummary>();
  let cursor: MailWorkCursor | null = null;

  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector);
  const focusRow = (index: number) => {
    const link = root.querySelectorAll<HTMLElement>('[data-work-entry]')[index];
    const target = link ?? find('.work-filters:not([hidden]) [data-work-query]') ?? find('[data-work-check]');
    if (!target) return;
    focusListTarget(target);
    const box = target.getBoundingClientRect();
    const pane = root.getBoundingClientRect();
    const top = link ? find('.work-tools')!.getBoundingClientRect().bottom : pane.top;
    if (box.top < top || box.bottom > pane.bottom) {
      target.scrollIntoView({ block: 'center' });
    }
  };
  const matching = () => {
    const term = query.trim().toLocaleLowerCase();
    return rows.filter(row => (filter === 'all' || (filter === 'review' ? row.needs_review : row.status === filter))
      && (!term || row.title.toLocaleLowerCase().includes(term)));
  };
  const progress = () => checked.size ? `Checking for updates… ${checked.size} checked` : 'Checking for updates…';
  const paint = (notice = '') => {
    const matches = matching();
    shown = matches.slice(0, limit);
    const count = matches.length > limit ? `${shown.length} of ${matches.length}`
      : `${matches.length} ${matches.length === 1 ? 'item' : 'items'}`;
    const tools = rows.length > 0 || !!query || filter !== 'all';
    const message = busy ? progress() : notice || (tools ? count : '');
    const coverage = !rows.length ? '' : complete ? ' Showing previous results.' : ` ${rows.length} checked so far.`;
    const status = error
      ? `<div role="alert"><strong>Check incomplete.</strong>${coverage} ${e(error)}</div><button type="button" data-work-retry>Retry</button>`
      : `<span role="status">${e(message)}</span>`;
    let content = '';
    if (shown.length) {
      content = renderGroups(shown, filter);
      if (shown.length < matches.length) content += '<footer><button type="button" data-work-more>More work</button></footer>';
    } else if (tools) {
      content = `<div class="work-empty"><p>${error || busy ? 'No matches in the work shown so far.' : 'No work matches these filters.'}</p>
        <button type="button" data-work-clear>Clear filters</button></div>`;
    } else if (!busy && !error) {
      content = `<div class="work-empty"><p>No work is being followed yet.</p>
        <p>Choose “Follow this work” on an email to keep track of changes and review the conversation here.</p>
        <a href="${serializeShellRoute('data', 'mail')}">Open mail to start following work →</a></div>`;
    }
    const results = find('[data-work-results]');
    if (!results) {
      root.innerHTML = `<style>${MAIL_WORK_LIST_STYLES}</style><section class="mail-work mail-work--list">
        <a class="work-mail" href="${serializeShellRoute('mail')}"><span aria-hidden="true">←</span> Mail</a>
        <header><h1>Work you’re following</h1>
          <button type="button" data-work-check aria-disabled="${busy}">Check for updates</button></header>
        <div class="work-tools">
          <div class="work-filters"${tools ? '' : ' hidden'}>
            <input type="search" data-work-query aria-label="Search by title" placeholder="Search by title" autocomplete="off" value="${e(query)}">
            <select data-work-filter aria-label="Work status">${Object.entries(filters).map(([key, text]) =>
              `<option value="${key}"${filter === key ? ' selected' : ''}>${text}</option>`).join('')}</select>
          </div>
          <div class="work-status">${status}</div>
        </div>
        <div data-work-results aria-busy="${busy}">${content}</div></section>`;
    } else {
      find('[data-work-check]')!.setAttribute('aria-disabled', String(busy));
      find('.work-filters')!.hidden = !tools;
      find('.work-status')!.innerHTML = status;
      results.setAttribute('aria-busy', String(busy));
      results.innerHTML = content;
    }
  };

  // The cursor orders saved work by edit time. A reply can change review state anywhere
  // in that order. Read one page at a time and apply the display limit after ranking.
  const check = async (retry: boolean) => {
    busy = true;
    error = '';
    if (!retry) {
      cursor = null;
      checked.clear();
    }
    const previous = new Set(shown.map(row => row.id));
    paint();
    try {
      do {
        const page = await opts.callers.list(cursor ? { before: cursor } : {});
        if (disposed) return;
        const next = page.next_cursor;
        if (cursor && next && (next.updated_at > cursor.updated_at ||
          (next.updated_at === cursor.updated_at && next.id <= cursor.id))) {
          throw new Error('The work list stopped advancing. Check for updates again.');
        }
        for (const item of page.works) checked.set(item.id, item);
        cursor = next;
        const status = find('[role=status]');
        if (status) status.textContent = progress();
      } while (cursor);
      rows = [...checked.values()].sort(compare);
      complete = true;
      checked.clear();
    } catch (cause) {
      if (disposed) return;
      const failure = classifyRpcError(cause);
      if (forgetInaccessibleWork(opts, cause)) {
        complete = false;
        rows = [];
        checked.clear();
        cursor = null;
      }
      if (!complete) rows = [...checked.values()].sort(compare);
      error = failure.code === 'unknown_method' ? 'Update this server to follow work.' : failure.copy;
    }
    if (disposed) return;
    if (visit) {
      visit.rows = rows;
      visit.incomplete = !!error;
    }
    busy = false;
    const activeId = (doc.activeElement as HTMLElement | null)?.dataset.workEntry;
    paint();
    if (activeId) focusRow(shown.findIndex(row => row.id === activeId));
    else if (retry && doc.activeElement === doc.body) {
      if (error) focusListTarget(find('[data-work-retry]'));
      else focusRow(shown.findIndex(row => !previous.has(row.id)));
    }
  };
  const refresh = (retry = false) => {
    if (!disposed && !busy) pending = check(retry);
    return pending;
  };
  const resetPage = () => {
    limit = pageSize;
    paint();
    restoreListScroll(root, { top: 0, left: 0 });
  };
  const input = (event: Event) => {
    if (event.target instanceof HTMLInputElement && event.target.hasAttribute('data-work-query')) {
      query = event.target.value;
      resetPage();
    }
  };
  const change = (event: Event) => {
    if (event.target instanceof HTMLSelectElement && event.target.hasAttribute('data-work-filter')) {
      filter = event.target.value as Filter;
      resetPage();
    }
  };
  const click = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (button?.hasAttribute('data-work-check')) void refresh();
    else if (button?.hasAttribute('data-work-retry')) void refresh(true);
    else if (button?.hasAttribute('data-work-clear')) {
      find<HTMLInputElement>('[data-work-query]')!.value = query = '';
      find<HTMLSelectElement>('[data-work-filter]')!.value = filter = 'all';
      resetPage();
      focusRow(-1);
    } else if (button?.hasAttribute('data-work-more')) {
      const first = shown.length;
      limit += pageSize;
      paint();
      focusRow(first);
    } else if (win && plainWorkClick(event)) {
      const id = event.target.closest<HTMLElement>('[data-work-entry]')?.dataset.workEntry;
      if (!id) return;
      try {
        const snapshot = {
          key: win.crypto.randomUUID(), selectedId: id, index: shown.findIndex(row => row.id === id),
          scroll: readListScroll(root), query, filter, limit, rows, incomplete: busy || !!error,
        };
        win.history.replaceState({ ...win.history.state, recuedMailWorkVisit: snapshot.key }, '');
        visits.set(opts.historyOwner ?? opts.callers, snapshot);
        opening = snapshot;
      } catch { /* Normal link navigation still works without writable history. */ }
    }
  };
  root.addEventListener('click', click);
  root.addEventListener('input', input);
  root.addEventListener('change', change);
  if (visit) {
    const index = matching().findIndex(row => row.id === visit.selectedId);
    if (index >= limit) limit = Math.ceil((index + 1) / pageSize) * pageSize;
    const removed = !rows.some(row => row.id === visit.selectedId);
    paint(removed ? 'Work deleted.' : index < 0 ? 'Work no longer matches these filters.' : '');
    restoreListScroll(root, visit.scroll);
    focusRow(index < 0 ? Math.min(visit.index, shown.length - 1) : index);
  }
  if (!visit || visit.incomplete) void refresh();

  return {
    refresh: () => refresh(), whenLoaded: () => pending, hasInFlightWork: () => false, inFlightWorkPrompt: () => null,
    hasUnsavedChanges: () => false, unsavedChangesPrompt: () => null,
    navigateDeepLinkAfterLeave(hash: string) {
      const snapshot = opening;
      opening = undefined;
      if (win && snapshot && hash === workHref(snapshot.selectedId)) {
        try { win.history.replaceState({ ...win.history.state, recuedMailWorkVisit: snapshot.key }, ''); }
        catch { /* Browser Back can still restore the list. */ }
      }
      return false;
    },
    dispose() {
      disposed = true;
      root.removeEventListener('click', click);
      root.removeEventListener('input', input);
      root.removeEventListener('change', change);
      root.replaceChildren();
    },
  };
};
