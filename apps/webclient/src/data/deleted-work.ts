import type {
  DeletedWorkCursor,
  DeletedWorkEntry,
  DeletedWorkKind,
  DeletedWorkListRequest,
  DeletedWorkPage,
  DeletedWorkRestoreRequest,
  DeletedWorkRestoreResult,
} from '@recued/contracts';
import { CONTROL, restoreControl, renderDeletedWork, type RestoreOutcome, type WorkFilter, workTitle } from './deleted-work-view.js';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface DeletedWorkCallers {
  list(args: DeletedWorkListRequest): Promise<DeletedWorkPage>;
  restore(args: DeletedWorkRestoreRequest): Promise<DeletedWorkRestoreResult>;
}

const itemKey = (item: Pick<DeletedWorkEntry, 'kind' | 'id'>): string => `${item.kind}:${item.id}`;
const SCAN_PAGES = 3;

interface DeletedWorkVisit {
  returnHash: string;
  destinationHash: string;
  filter: WorkFilter;
  query: string;
  pages: number;
  neighbors: string[];
  offset: number;
  outcomes: Map<string, RestoreOutcome>;
}

/** One round trip to a restored record in this app instance. Do not put
 * titles, queries, deletion tokens or list snapshots into browser history. */
export const createDeletedWorkNavigation = () => {
  let visit: DeletedWorkVisit | undefined;
  return {
    save(value: DeletedWorkVisit) { visit = value; },
    route(hash: string) {
      if (visit && hash !== visit.destinationHash && hash !== visit.returnHash) visit = undefined;
    },
    take(hash: string) {
      if (visit?.returnHash !== hash) return;
      const current = visit;
      visit = undefined;
      return current;
    },
  };
};
export type DeletedWorkNavigation = ReturnType<typeof createDeletedWorkNavigation>;

interface ReadPlan {
  before: DeletedWorkCursor | null;
  entries: Map<string, DeletedWorkEntry>;
  pages: number;
  remaining: number;
  reason: 'initial' | 'refresh' | 'more' | 'filter' | 'changed' | 'back';
  changed?: DeletedWorkEntry;
}

export const renderDeleteWorkAction = (kind: DeletedWorkKind, busy: boolean): string => `
  <details class="data-delete-work-menu" data-${kind}-section="delete-work">
    <summary class="data-button" aria-label="More ${kind} actions" data-${kind}-focus="delete-work-menu">More</summary>
    <button type="button" class="data-button" data-action="delete-local-work" data-${kind}-focus="delete-work"
      ${busy ? 'aria-disabled="true"' : ''}>Delete ${kind}</button>
  </details>`;

export const createDeletedWorkSurface = (deps: {
  callers?: DeletedWorkCallers;
  navigation?: DeletedWorkNavigation;
  root: HTMLElement;
  initial?: { kind?: string; id?: string };
  active(): boolean;
  changed(): void;
  scrollHost(): Element | null;
  onAddressChange(): void;
}) => {
  const initial = deps.initial;
  let target: Pick<DeletedWorkEntry, 'kind' | 'id'> | undefined = (initial?.kind === 'task' || initial?.kind === 'note') && initial.id
    ? { kind: initial.kind, id: initial.id } : undefined;
  const address = () => serializeShellRoute('data', 'recently-deleted', target?.kind, target?.id);
  let visit = initial && deps.navigation?.take(address());
  let query = visit?.query ?? '';
  let filter: WorkFilter = visit?.filter ?? 'all';
  const outcomes = visit?.outcomes ?? new Map<string, RestoreOutcome>();
  let items: DeletedWorkEntry[] = [];
  let pages = 0;
  let next: DeletedWorkCursor | null = null;
  let reading = false;
  let failed: { plan: ReadPlan; message: string } | undefined;
  let restoring: string | undefined;
  let changedKey: string | undefined;
  let notice = '';
  let newer = false;
  let generation = 0;
  let checkPending = false;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let reveal: { key: string; offset?: number } | undefined;

  const busy = () => reading || !!restoring;
  const filtered = () => filter !== 'all' || !!query.trim();
  const paint = (key?: string, offset?: number) => {
    if (!deps.active()) return;
    reveal = key ? { key, offset } : undefined;
    try { deps.changed(); }
    finally { reveal = undefined; }
  };

  // Keep this visit's receipts and unresolved attempts next to the original
  // neighbors. A later deletion of that record always has its own action.
  const listWithReceipts = () => {
    const present = new Set(items.map(itemKey));
    const all = items.slice();
    for (const { item } of outcomes.values()) {
      if (!present.has(itemKey(item))) {
        const index = all.findIndex(row => row.deleted_at < item.deleted_at);
        all.splice(index === -1 ? all.length : index, 0, item);
      }
    }
    return all;
  };
  const rows = (all = listWithReceipts()) => {
    if (target) {
      const key = itemKey(target);
      return all.filter(item => itemKey(item) === key);
    }
    const terms = query.trim().toLocaleLowerCase().split(/\s+/);
    return all.filter(item => (filter === 'all' || item.kind === filter)
      && terms.every(term => workTitle(item).toLocaleLowerCase().includes(term)));
  };

  // A warehouse event is only a hint. Check the head without replacing the
  // list someone may be pointing at, even on the first page.
  const checkForUpdates = async (): Promise<void> => {
    if (!deps.active() || !deps.callers || newer || target) return;
    if (busy()) { checkPending = true; return; }
    if (!pages) return;
    const request = ++generation;
    try {
      const { items: [first] } = await deps.callers.list({ limit: 1 });
      if (!deps.active() || request !== generation || !first) return;
      const head = items[0];
      if (!head || first.deleted_at >= head.deleted_at && !items.some(item => restoreControl(first) === restoreControl(item))) {
        newer = true;
        // Preserve the actual button under a pointer or touch. Rebuilding
        // the list here could detach it between pointerdown and click.
        const button = deps.root.querySelector(`[${CONTROL}="refresh"]`);
        const label = button?.querySelector('span');
        if (label) label.textContent = 'Show new items';
        button?.classList.add('has-new');
      }
    } catch {
      // An advisory check never hides a page error or interrupts a restore.
    }
  };
  const finishCheck = () => {
    if (checkPending) { checkPending = false; void checkForUpdates(); }
  };

  const read = async (plan: ReadPlan): Promise<void> => {
    if (!deps.callers || busy() || !deps.active()) return;
    const request = ++generation;
    const appending = plan.reason === 'more' || plan.reason === 'filter';
    const prior = new Set(items.map(restoreControl));
    reading = true;
    failed = undefined;
    paint();
    try {
      // Keep the successful prefix and failed cursor together. A retry can
      // finish the same request without dropping the list beneath it.
      while (plan.remaining > 0) {
        const page = await deps.callers.list(plan.before ? { before: plan.before } : {});
        if (request !== generation || !deps.active()) return;
        for (const item of page.items) if (!plan.entries.has(itemKey(item))) plan.entries.set(itemKey(item), item);
        plan.before = page.next;
        plan.pages++;
        plan.remaining--;
        if (!page.next || target && plan.entries.has(itemKey(target))) break;
      }
    } catch (error) {
      if (request !== generation || !deps.active()) return;
      reading = false;
      failed = { plan, message: classifyRpcError(error).copy };
      paint(plan.reason === 'filter' ? undefined : 'retry');
      finishCheck();
      return;
    }
    reading = false;
    items = [...plan.entries.values()];
    pages = plan.pages;
    next = plan.before;
    if (!appending) newer = false;
    for (const [key, outcome] of outcomes) {
      const latest = plan.entries.get(itemKey(outcome.item));
      if (latest ? restoreControl(latest) !== key : outcome.state === 'failed' && outcome.refreshRequired) outcomes.delete(key);
    }
    const visible = rows();
    let focus: string | undefined;
    let offset: number | undefined;
    if (visit) {
      const keys = new Set(visible.map(restoreControl));
      const neighbor = visit.neighbors.find(key => keys.has(key));
      focus = neighbor ? 'row:' + neighbor : 'summary';
      offset = visit.offset;
      visit = undefined;
    } else if (plan.changed) {
      const current = plan.entries.get(itemKey(plan.changed));
      changedKey = current && restoreControl(current);
      // An edit between deletions can change the title. An explicit review
      // must still reveal the current row even if the old query excludes it.
      if (current && !visible.includes(current)) query = '';
      notice = current && changedKey === restoreControl(plan.changed) ? 'The list has not caught up yet. Refresh to check again.'
        : current ? 'This item was deleted again. Review the new deletion before restoring.'
        : next ? 'The item is outside the checked range. Check older items to keep looking.'
        : 'This item is no longer in Recently deleted.';
      focus = changedKey ? 'row:' + changedKey : 'message';
    } else if (target) {
      focus = visible.length ? 'row:' + restoreControl(visible[0]!) : 'summary';
    } else if (plan.reason === 'more' || plan.reason === 'refresh') {
      const first = visible.find(item => plan.reason === 'refresh' || !prior.has(restoreControl(item)));
      focus = first ? 'row:' + restoreControl(first) : next ? 'more' : 'summary';
    }
    paint(focus, offset);
    finishCheck();
  };

  const reload = (reason: ReadPlan['reason'], changed?: DeletedWorkEntry) => read({
    reason, changed, before: null, entries: new Map(), pages: 0,
    remaining: Math.max(visit?.pages ?? pages, target || filtered() ? SCAN_PAGES : 1),
  });
  const more = (reason: 'more' | 'filter') => read({
    reason, before: next, pages, entries: new Map(items.map(item => [itemKey(item), item])),
    remaining: filtered() || target ? SCAN_PAGES : 1,
  });

  const restore = async (item: DeletedWorkEntry): Promise<void> => {
    if (!deps.callers || busy() || !deps.active()) return;
    const key = restoreControl(item);
    const request = ++generation;
    restoring = key;
    paint();
    try {
      const { id, kind, deletion_id } = item;
      const result = await deps.callers.restore({ id, kind, deletion_id });
      if (result?.state !== 'restored' && result?.state !== 'already_restored') {
        throw new Error('Recued could not confirm the restore. Try again to check it.');
      }
      if (request !== generation) return;
      outcomes.set(key, { item, state: 'restored' });
      if (key === changedKey) { notice = ''; changedKey = undefined; }
    } catch (error) {
      if (request !== generation) return;
      const failure = classifyRpcError(error);
      outcomes.set(key, { item, state: 'failed', message: failure.copy, refreshRequired: failure.code === 'resource_changed' });
    } finally {
      if (request === generation) {
        restoring = undefined;
        paint(key);
        finishCheck();
      }
    }
  };

  const applyFilter = () => {
    clearTimeout(searchTimer);
    if (!deps.active()) return;
    if (filtered() && next && !busy() && !failed) void more('filter');
    else paint();
  };
  const remember = (control: HTMLElement, key: string) => {
    const destinationHash = control.getAttribute('href');
    if (!destinationHash || !deps.navigation) return;
    const keys = rows().map(restoreControl);
    const index = keys.indexOf(key);
    if (index === -1) return;
    const adjacent = [...keys.slice(index + 1), ...keys.slice(0, index).reverse()];
    const host = deps.scrollHost();
    deps.navigation.save({
      returnHash: address(), destinationHash, query, filter, pages,
      neighbors: [...adjacent.filter(id => !outcomes.has(id)), key],
      offset: (control.closest('li') ?? control).getBoundingClientRect().top - (host?.getBoundingClientRect().top ?? 0),
      outcomes: new Map(outcomes),
    });
  };

  return {
    address,
    targetId: () => target?.id,
    refresh: (silent = false) => silent && pages ? checkForUpdates() : reload(visit ? 'back' : 'initial'),
    checkForUpdates,
    isRestoring: () => restoring !== undefined,
    leave() {
      generation++;
      clearTimeout(searchTimer);
      visit = undefined;
      target = undefined;
      reading = newer = checkPending = false;
      restoring = failed = changedKey = undefined;
      pages = 0;
      next = null;
      items = [];
      notice = query = '';
      filter = 'all';
      outcomes.clear();
    },
    captureFocus(element: Element | null | undefined) {
      const key = element?.getAttribute?.(CONTROL);
      const scrollTop = deps.scrollHost()?.scrollTop;
      const field = key === 'search' ? element as HTMLInputElement : undefined;
      return { key, scrollTop, start: field?.selectionStart, end: field?.selectionEnd };
    },
    restoreFocus(saved: { key?: string | null; scrollTop?: number; start?: number | null; end?: number | null } | null) {
      // WebKit can clamp the scroll offset while Data swaps the old panel
      // for the new one, including on the final route-loading paint.
      if (saved?.scrollTop) {
        const host = deps.scrollHost();
        if (host) host.scrollTop = saved.scrollTop;
      }
      const key = reveal?.key ?? saved?.key;
      if (!key) return;
      const controls = Array.from(deps.root.querySelectorAll<HTMLElement>(`[${CONTROL}]`));
      const matching = controls.find(node => node.getAttribute(CONTROL) === key);
      const node = matching ?? controls.find(node => node.getAttribute(CONTROL) === 'summary');
      if (!node) return;
      node.focus({ preventScroll: true });
      if (key === 'search' && matching && saved?.start != null) {
        (node as HTMLInputElement).setSelectionRange(saved.start, saved.end ?? saved.start);
      }
      if (!reveal) return;
      if (reveal.offset !== undefined && matching) {
        const host = deps.scrollHost();
        if (host) host.scrollTop += node.getBoundingClientRect().top - host.getBoundingClientRect().top - reveal.offset;
      }
      const owner = node.closest('li, .data-deleted-page') ?? node;
      owner.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (owner !== node) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    handleInput(event: Event): boolean {
      const input = event.target as HTMLInputElement | null;
      if (input?.getAttribute?.(CONTROL) !== 'search') return false;
      query = input.value;
      clearTimeout(searchTimer);
      if (!(event as InputEvent).isComposing) searchTimer = setTimeout(applyFilter, 180);
      return true;
    },
    handleClick(event: Event): boolean {
      const control = (event.target as Element | null)?.closest?.<HTMLElement>(`button[${CONTROL}], a[${CONTROL}]`);
      const action = control?.getAttribute(CONTROL);
      if (!control || !action) return false;
      if (control.tagName === 'A' && !busy()) {
        const click = event as MouseEvent;
        if (!click.ctrlKey && !click.metaKey && !click.altKey && !click.shiftKey) remember(control, action);
        return false;
      }
      event.preventDefault();
      if (restoring) return true;
      control.focus({ preventScroll: true });
      if (action === 'all' || action === 'task' || action === 'note') {
        filter = action;
        applyFilter();
      } else if (action === 'clear') {
        clearTimeout(searchTimer);
        query = '';
        filter = 'all';
        if (target) { target = undefined; deps.onAddressChange(); }
        paint('search');
      } else if (!reading) {
        const outcome = outcomes.get(action);
        if (action === 'refresh') {
          notice = '';
          changedKey = undefined;
          void reload('refresh');
        } else if (action === 'retry' && failed) {
          const { plan } = failed;
          if (plan.reason === 'filter') plan.reason = 'more';
          void read(plan);
        } else if (action === 'more' && next) {
          void more('more');
        } else if (outcome?.state === 'failed' && outcome.refreshRequired) {
          void reload('changed', outcome.item);
        } else {
          const entry = rows().find(item => restoreControl(item) === action);
          if (entry && outcome?.state !== 'restored') void restore(entry);
        }
      }
      return true;
    },
    render() {
      const all = listWithReceipts();
      return renderDeletedWork({
        available: !!deps.callers, rows: rows(all), checked: all.length, outcomes,
        query, filter, targeted: target?.kind, newer, reading, restoring,
        loaded: pages > 0, more: !!next, error: failed?.message, notice, changedKey,
      });
    },
  };
};
