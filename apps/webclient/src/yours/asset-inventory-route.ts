import {
  assetInventoryHref, hasAssetInventoryDiscrepancy, isAssetInventoryId, sameInventoryIdentity,
  type AssetInventoryCount, type AssetInventoryFinding, type AssetInventoryFinish,
  type AssetInventoryMark, type AssetInventoryPage, type AssetInventoryStart, type AssetInventoryChoiceQuery, type AssetInventoryChoices,
} from '@recued/contracts';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { mountInventorySelection } from './asset-inventory-selection.js';
import { countView, inventoryLabel, inventoryList } from './asset-inventory-views.js';
import { inventoryStyles } from './asset-inventory-styles.js';

export const assetInventorySegment = (segments: readonly string[]): string | null => {
  const [tab, area, id] = segments;
  if (tab !== 'assets' || area !== 'inventory' || segments.length > 3) return null;
  return id === undefined ? '' : id === 'new' || isAssetInventoryId(id) ? id : null;
};

interface InventoryCallers {
  list(offset: number): Promise<AssetInventoryPage>;
  read(id: string): Promise<AssetInventoryCount>;
  start(input: AssetInventoryStart): Promise<AssetInventoryCount>;
  mark(input: AssetInventoryMark): Promise<AssetInventoryCount>;
  finish(input: AssetInventoryFinish): Promise<AssetInventoryCount>;
  choices(input: AssetInventoryChoiceQuery): Promise<AssetInventoryChoices>;
}

type MarkFocus = { index: number; action: string };

export const mountAssetInventoryRoute = (opts: {
  root: HTMLElement; id: string; callers: InventoryCallers; navigate(hash: string): void;
}) => {
  const { root, id, callers, navigate } = opts;
  const doc = root.ownerDocument;
  const page = doc.createElement('section');
  page.className = 'asset-inventory';
  page.setAttribute('aria-label', 'Equipment inventory');
  page.innerHTML = `<style>${inventoryStyles}</style><header>
    <a href="${id ? assetInventoryHref() : '#yours/assets'}">${id ? 'Inventory counts' : 'Assets'}</a>
    <h1 tabindex="-1">${id === 'new' ? 'New inventory count' : id ? 'Inventory count' : 'Equipment inventory'}</h1>
    ${id ? '' : `<a class="inventory-primary" href="${assetInventoryHref('new')}">New count</a>`}
  </header><p data-inventory-status role="status"></p><div data-inventory-body></div>`;
  root.replaceChildren(page);
  const heading = page.querySelector('h1')!;
  const status = page.querySelector<HTMLElement>('[data-inventory-status]')!;
  const body = page.querySelector<HTMLElement>('[data-inventory-body]')!;
  const report = (message: string, error = false) => {
    status.setAttribute('role', error ? 'alert' : 'status');
    status.textContent = message;
    status.hidden = !message;
  };
  report('');
  let disposed = false, busy = false, writing = false, reviewing = false;
  let count: AssetInventoryCount | undefined;
  let term = '', filter = 'all', countScrollTop = 0;
  const selectedTasks = new Set<string>();
  const selection = id === 'new' ? mountInventorySelection(body, {
    ...callers, navigate, report, isActive: () => !disposed,
  }) : undefined;

  function top(target: HTMLElement = heading) {
    root.scrollTop = 0;
    target.focus({ preventScroll: true });
  }

  // A refreshed review replaces its inputs. Never let a click look accepted while
  // a read or write is in flight, and retain the disabled state of guarded actions.
  function lock() {
    busy = true;
    body.setAttribute('aria-busy', 'true');
    const enabled = [...body.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>(
      'button:enabled, input:enabled, select:enabled')];
    for (const control of enabled) control.disabled = true;
    return () => {
      busy = false;
      body.removeAttribute('aria-busy');
      for (const control of enabled) control.disabled = false;
    };
  }

  function retry(cause: unknown, load: () => void, checking = false) {
    report(checking ? 'Couldn’t confirm the saved result. Check the count before making further changes.' : humanizeRpcError(cause), true);
    body.innerHTML = '<button type="button" data-inventory-retry>Retry</button>';
    if (checking) body.querySelector('button')!.textContent = 'Check saved count';
    body.querySelector('button')!.onclick = load;
    top(status);
  }

  async function loadList(offset: number) {
    if (busy) return;
    const unlock = lock();
    report('Loading counts…');
    try {
      const result = await callers.list(offset);
      if (disposed) return;
      report('');
      body.innerHTML = inventoryList(result, offset);
      body.querySelector('[data-list-page="prev"]')?.addEventListener('click', () => { void loadList(Math.max(0, offset - 30)); });
      body.querySelector('[data-list-page="next"]')?.addEventListener('click', () => { void loadList(result.next_offset!); });
      top();
    } catch (cause) {
      if (!disposed) retry(cause, () => { void loadList(offset); });
    } finally { unlock(); }
  }

  function applyFilter() {
    if (!count) return;
    const match = term.trim().toLowerCase();
    let visible = 0;
    const list = body.querySelector<HTMLElement>('.inventory-count-items')!;
    const rows = [...list.querySelectorAll<HTMLElement>('[data-inventory-item]')];
    const historical = new Set<HTMLElement>();
    for (const row of rows) {
      const item = count.items[Number(row.dataset.inventoryItem)]!;
      const inGroup = filter === 'all' || (filter === 'changed' ? item.changed : (item.finding ?? 'unchecked') === filter);
      const matches = (value?: string) => value?.toLowerCase().includes(match);
      const identity = item.current_identity ?? item;
      const current = matches(identity.name) || matches(identity.serial_number);
      row.hidden = !inGroup || !(current || matches(item.name) || matches(item.serial_number));
      if (!row.hidden) visible++;
      const hint = row.querySelector<HTMLElement>('[data-original-match]');
      if (hint) {
        // A serial can now belong to a different item in this very count.
        const oldOnly = !row.hidden && !current;
        if (oldOnly) historical.add(row);
        hint.hidden = !oldOnly;
        row.querySelector<HTMLElement>('.inventory-actions')!.hidden = oldOnly;
      }
    }
    const rank = (row: HTMLElement) => (historical.has(row) ? rows.length : 0) + Number(row.dataset.inventoryItem);
    const ordered = rows.slice().sort((a, b) => rank(a) - rank(b));
    if (ordered.some((row, i) => row !== rows[i])) list.append(...ordered);
    body.querySelector<HTMLElement>('[data-inventory-no-match]')!.hidden = visible > 0;
  }

  function syncReview() {
    if (!count || !reviewing) return;
    const tasks = body.querySelector<HTMLDetailsElement>('[data-inventory-tasks]')!;
    const n = selectedTasks.size;
    tasks.querySelector('summary')!.textContent = n + (n === 1 ? ' follow-up' : ' follow-ups') + ' selected';
    const labels = count.items.filter(item => selectedTasks.has(item.asset_id)).map(item => inventoryLabel(item.current_identity ?? item));
    tasks.querySelector('ul')!.replaceChildren(...(n ? labels : ['No tasks will be created.']).map(text => {
      const row = doc.createElement('li');
      row.textContent = text;
      return row;
    }));
    body.querySelector<HTMLButtonElement>('[data-inventory-finish]')!.disabled =
      !!body.querySelector('[data-recheck], [data-inventory-reviewed]:not(:checked), [data-inventory-partial]:not(:checked)');
  }

  function render(focus?: MarkFocus) {
    if (!count || disposed) return;
    const view = count;
    heading.textContent = view.title;
    page.dataset.inventoryPhase = view.finished_at !== null ? 'finished' : reviewing ? 'review' : 'count';
    const scrollTop = root.scrollTop;
    body.innerHTML = countView(view, reviewing, selectedTasks, term);
    if (view.finished_at !== null) {
      top();
      return;
    }
    const query = body.querySelector<HTMLInputElement>('input[type=search]');
    const group = body.querySelector<HTMLSelectElement>('[data-inventory-filter]');
    if (query && group) {
      group.value = filter;
      query.oninput = () => { term = query.value; applyFilter(); root.scrollTop = 0; };
      group.onchange = () => { filter = group.value; applyFilter(); root.scrollTop = 0; };
      applyFilter();
    }
    syncReview();
    if (focus) {
      root.scrollTop = scrollTop;
      const rows = [...body.querySelectorAll<HTMLElement>('[data-inventory-item]:not([hidden])')];
      const row = rows.find(el => Number(el.dataset.inventoryItem) === focus.index);
      const target = row?.querySelector<HTMLElement>(`[data-finding="${focus.action}"]:enabled`) ??
        row?.querySelector<HTMLElement>('[data-finding]:enabled, [data-follow-up]') ??
        rows.find(el => Number(el.dataset.inventoryItem) > focus.index)?.querySelector<HTMLElement>('[data-finding]:enabled') ??
        body.querySelector<HTMLElement>('[data-inventory-review], [data-inventory-filter]');
      target?.focus({ preventScroll: true });
      if (target) reveal(target);
    }
  }

  // Native focus scrolling only knows the pane edges, not its sticky toolbar.
  function reveal(target: HTMLElement) {
    const pane = root.getBoundingClientRect();
    const bar = body.querySelector('.inventory-count-tools')?.getBoundingClientRect();
    const panel = body.querySelector('.inventory-review-panel')?.getBoundingClientRect();
    const bounds = target.getBoundingClientRect();
    const topEdge = bar && !target.closest('.inventory-count-tools') ? bar.bottom : pane.top;
    const bottomEdge = panel && bounds.right > panel.left && !target.closest('.inventory-review-panel') ? panel.top : pane.bottom;
    if (bounds.top < topEdge) root.scrollTop -= topEdge - bounds.top + 8;
    else if (bounds.bottom > bottomEdge) root.scrollTop += bounds.bottom - bottomEdge + 8;
  }
  body.addEventListener('focusin', event => {
    if (event.target instanceof HTMLElement && event.target.closest('[data-inventory-item]')) reveal(event.target);
  });

  function update(loaded: AssetInventoryCount, review: boolean, message: string, focus?: MarkFocus) {
    const savedTasks = loaded.items.filter(item => item.task_id);
    const differentResult = loaded.finished_at !== null && reviewing && (
      savedTasks.length !== selectedTasks.size || savedTasks.some(item => !selectedTasks.has(item.asset_id)));
    const removed: string[] = [];
    for (const key of selectedTasks) {
      const old = count?.items.find(item => item.asset_id === key);
      const next = loaded.items.find(item => item.asset_id === key);
      if (old && next && next.asset_created_at === old.asset_created_at && hasAssetInventoryDiscrepancy(next)
        && sameInventoryIdentity(old.current_identity ?? old, next.current_identity ?? next)
        && (old.current.status === 'unavailable') === (next.current.status === 'unavailable')) continue;
      selectedTasks.delete(key);
      if (old) removed.push(inventoryLabel(old.current_identity ?? old));
    }
    count = loaded;
    reviewing = review && loaded.finished_at === null;
    if (loaded.finished_at !== null) {
      report(differentResult
        ? 'This count was already finished. The saved follow-ups differ from your selection. Check the result below.'
        : 'Count finished.');
    } else if (removed.length) {
      report('Follow-up selection cleared for ' + removed.join(', ') + '. Review the updated equipment.');
    } else report(message);
    render(focus);
    if (!focus && loaded.finished_at === null) top(body.querySelector<HTMLElement>('[data-inventory-review]') ?? heading);
  }

  async function loadCount(review: boolean, message = '') {
    if (busy) return;
    const unlock = lock();
    report('Checking saved count…');
    try {
      const loaded = await callers.read(id);
      if (!disposed) update(loaded, review, message);
    } catch (cause) {
      if (!disposed) retry(cause, () => { void loadCount(review, message); }, !!message);
    } finally { unlock(); }
  }

  async function write(save: () => Promise<AssetInventoryCount>, focus?: MarkFocus) {
    if (busy) return;
    const unlock = lock();
    writing = true;
    report('Saving…');
    let reload = '';
    try {
      const saved = await save();
      if (!disposed) update(saved, reviewing, 'Finding saved.', focus);
    } catch (cause) {
      if (disposed) return;
      const failure = classifyRpcError(cause);
      if (failure.code === 'resource_changed') reload = 'The count changed. Review the updated equipment.';
      else if (failure.connectionCaused || !failure.code) reload = 'The reply was lost. Check the saved findings before continuing.';
      else {
        report(failure.copy, true);
        top(status);
      }
    } finally {
      writing = false;
      unlock();
    }
    if (reload && !disposed) await loadCount(reviewing, reload);
  }

  body.addEventListener('change', event => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || !count || !reviewing || busy) return;
    if (box.dataset.followUp !== undefined) {
      const key = count.items[Number(box.dataset.followUp)]!.asset_id;
      if (box.checked) selectedTasks.add(key);
      else selectedTasks.delete(key);
    }
    syncReview();
  });
  body.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (!button || button.disabled || busy || !count) return;
    const view = count;
    if (button.hasAttribute('data-inventory-open-review')) {
      countScrollTop = root.scrollTop;
      void loadCount(true);
    } else if (button.hasAttribute('data-inventory-refresh')) void loadCount(false);
    else if (button.hasAttribute('data-inventory-back')) {
      reviewing = false;
      report('');
      render();
      root.scrollTop = countScrollTop;
      body.querySelector<HTMLElement>('[data-inventory-open-review]')?.focus({ preventScroll: true });
    } else if (button.hasAttribute('data-recheck-first')) {
      body.querySelector<HTMLElement>('[data-recheck] [data-finding]:enabled')?.focus();
    } else if (button.hasAttribute('data-show-current')) {
      const row = button.closest<HTMLElement>('[data-inventory-item]')!;
      body.querySelector<HTMLInputElement>('input[type=search]')!.value = term = '';
      applyFilter();
      row.querySelector<HTMLElement>('[data-finding]:enabled')?.focus();
    } else if (button.hasAttribute('data-inventory-finish')) {
      const checked = (key: string) => !!body.querySelector<HTMLInputElement>(`[data-inventory-${key}]`)?.checked;
      const input = { id, review_revision: view.review_revision, follow_up_asset_ids: [...selectedTasks],
        reviewed_changes: checked('reviewed'), accept_unchecked: checked('partial') };
      void write(() => callers.finish(input));
    } else if (button.dataset.finding) {
      const index = Number(button.closest<HTMLElement>('[data-inventory-item]')!.dataset.inventoryItem);
      const item = view.items[index]!;
      const action = button.dataset.finding;
      const finding = action === 'clear' ? null : action as AssetInventoryFinding;
      void write(() => callers.mark({ id, expected_version: view.version, asset_id: item.asset_id,
        expected_identity: item.current_identity ?? null, finding }), { index, action });
    }
  });

  status.tabIndex = -1;
  const pending = selection?.whenLoaded ?? (id ? loadCount(false) : loadList(0));
  const hasInFlightWork = () => writing || selection?.hasInFlightWork() === true;
  return { whenLoaded: () => pending, hasInFlightWork,
    inFlightWorkPrompt: () => hasInFlightWork() ? 'An inventory change is saving. Leave anyway?' : null,
    dispose: () => { disposed = true; page.remove(); } };
};
