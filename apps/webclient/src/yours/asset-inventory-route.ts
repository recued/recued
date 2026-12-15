import {
  assetInventoryHref, hasAssetInventoryDiscrepancy, isAssetInventoryId,
  type AssetInventoryCount, type AssetInventoryFinding, type AssetInventoryFinish, type AssetInventoryItem,
  type AssetInventoryMark, type AssetInventoryPage, type AssetInventoryStart, type AssetInventoryState,
  type YoursReadRequest, type YoursSnapshot,
} from '@recued/contracts';
import { e } from '@recued/ui-shared/template';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { mountInventorySelection } from './asset-inventory-selection.js';
import { yoursCalendarDate, yoursDateTime } from './yours-dates.js';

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
  readAssets(input: YoursReadRequest): Promise<YoursSnapshot>;
}

const custodyText = (state: AssetInventoryState): string[] => {
  const labels: string[] = [];
  if (state.loan) {
    const { borrower, due_on, kit } = state.loan;
    labels.push('On loan' + (kit ? ' with ' + kit : '') + (borrower ? ' to ' + borrower : '')
      + (due_on ? ' · Due back ' + yoursCalendarDate(due_on) : ' · No return date'));
  } else if (state.status === 'lent') {
    labels.push('Marked lent · No open loan on file');
  }
  if (state.repair) labels.push('Repair hold · ' + state.repair.description);
  if (state.status === 'unavailable') labels.push('Asset record unavailable');
  else if (state.status === 'lost') labels.push('Marked lost');
  return labels;
};

const findingText = (item: AssetInventoryItem): string =>
  item.finding === 'seen' ? 'Seen' : item.finding === 'not_found' ? 'Not found' : 'Unchecked';

const COUNT_WORKSPACE_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const css = `
  .asset-inventory { max-width: 58rem; margin: 0 auto; padding: clamp(12px, 3vw, 28px); color: var(--ink); overflow-wrap: anywhere; }
  .asset-inventory header, .asset-inventory form, .asset-inventory label, .asset-inventory .inventory-actions { display: flex; gap: .6rem; flex-wrap: wrap; align-items: center; }
  .asset-inventory h1 { width: 100%; margin: .25rem 0; }
  .asset-inventory h2 { margin-block: .45rem .2rem; font-size: 1.05rem; }
  .asset-inventory p { margin-block: .4rem; }
  .asset-inventory ul { list-style: none; margin: .65rem 0; padding: 0; }
  .asset-inventory .inventory-items > li, .asset-inventory .inventory-choices > li { border-block-end: 1px solid var(--border); padding: .75rem 0; }
  .asset-inventory .inventory-choices { max-height: min(48vh, 25rem); overflow-y: auto; }
  .asset-inventory li span { min-width: 0; }
  .asset-inventory small { display: block; }
  .asset-inventory form, .asset-inventory details, .asset-inventory .inventory-actions { margin-block: .6rem; }
  .asset-inventory input:not([type=checkbox]), .asset-inventory button {
    min-height: 40px; border: 1px solid var(--border); border-radius: var(--wc-radius-sm, 6px);
    padding: .4rem .65rem; color: inherit; background: var(--surface); font: inherit; max-width: 100%; box-sizing: border-box;
  }
  .asset-inventory input[type=checkbox] { width: 1.1rem; height: 1.1rem; flex: none; }
  .asset-inventory label:has(input[type=checkbox]) { min-height: 36px; }
  .asset-inventory button:not(:disabled) { cursor: pointer; }
  .asset-inventory .inventory-primary { color: var(--on-accent, white); background: var(--accent, #315c9a); border-color: transparent; }
  .asset-inventory button:disabled { opacity: .6; }
  .asset-inventory .inventory-changed { font-weight: 600; }
  .asset-inventory [role=alert] { color: var(--danger, #a62132); }
  .asset-inventory :is(.inventory-count-tools, .inventory-item-identity, .inventory-item-state,
    .inventory-review-workspace, .inventory-review-content, .inventory-review-panel) { display: contents; }

  @media ${COUNT_WORKSPACE_MEDIA} {
    .asset-inventory[data-inventory-phase] { max-width: 72rem; padding: 16px 24px; }
    .asset-inventory[data-inventory-phase] > header { gap: 8px 16px; margin-block-end: 12px; }
    .asset-inventory[data-inventory-phase] > header h1 { width: auto; min-width: 0; margin: 0; }
    .asset-inventory .inventory-count-tools {
      position: sticky; inset-block-start: 0; z-index: 2; display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px 16px;
      padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
    }
    .asset-inventory .inventory-count-tools > p,
    .asset-inventory .inventory-count-tools .inventory-actions,
    .asset-inventory .inventory-review-panel > [data-inventory-status],
    .asset-inventory .inventory-review-panel .inventory-actions { margin: 0; }
    .asset-inventory .inventory-count-tools > label { min-width: 0; flex-wrap: nowrap; }
    .asset-inventory .inventory-count-tools input { flex: 1; min-width: 0; }
    .asset-inventory .inventory-count-items {
      border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
    }
    .asset-inventory .inventory-count-items > li:not([hidden]), .asset-inventory .inventory-review-content .inventory-items > li {
      display: grid; gap: 8px 16px; padding: 8px 12px;
    }
    .asset-inventory .inventory-count-items > li {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) max-content; align-items: center;
    }
    .asset-inventory .inventory-count-items > li:last-child { border-block-end: 0; }
    .asset-inventory[data-inventory-phase] :is(.inventory-item-identity, .inventory-item-state) { display: grid; align-content: start; gap: 4px; min-width: 0; }
    .asset-inventory :is(.inventory-count-items, .inventory-review-content) :is(h2, p) { margin: 0; }
    .asset-inventory[data-inventory-phase] .inventory-item-identity p { color: var(--fg-muted); font-size: .8125rem; }
    .asset-inventory .inventory-count-items .inventory-actions {
      display: grid; grid-template-columns: 4rem 6rem 4rem; gap: 6px; margin: 0;
    }
    .asset-inventory .inventory-count-items [data-finding] { scroll-margin-block-start: 5rem; }
    .asset-inventory .inventory-count-items [aria-pressed="true"] { border-color: var(--accent); background: var(--accent-weak); }
    .asset-inventory .inventory-review-workspace {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(17rem, 29%); align-items: start; gap: 16px 24px;
    }
    .asset-inventory .inventory-review-content { display: block; min-width: 0; }
    .asset-inventory .inventory-review-content .inventory-items > li {
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); padding: 12px 0;
    }
    .asset-inventory .inventory-review-content .inventory-items > li > label { grid-column: 2; }
    .asset-inventory .inventory-review-panel {
      position: sticky; inset-block-start: 12px; display: grid; gap: 12px;
      padding: 16px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
    }
    .asset-inventory .inventory-review-panel > label {
      display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start;
    }
  }
`;

export const mountAssetInventoryRoute = (opts: {
  root: HTMLElement; id: string; callers: InventoryCallers; navigate(hash: string): void;
}) => {
  const { root, id, callers, navigate } = opts;
  const doc = root.ownerDocument;
  const page = doc.createElement('section');
  page.className = 'asset-inventory';
  page.setAttribute('aria-label', 'Equipment inventory');
  page.innerHTML = `<style>${css}</style><header>
    <a href="${id ? assetInventoryHref() : '#yours/assets'}">${id ? 'Inventory counts' : 'Assets'}</a>
    <h1 tabindex="-1">${id === 'new' ? 'New inventory count' : id ? 'Inventory count' : 'Equipment inventory'}</h1>
    ${id ? '' : `<a href="${assetInventoryHref('new')}">New count</a>`}
  </header><p data-inventory-status role="status"></p><div data-inventory-body></div>`;
  root.replaceChildren(page);
  const desktop = doc.defaultView?.matchMedia?.(COUNT_WORKSPACE_MEDIA);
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
  let term = '';
  let countScrollTop = 0;
  const selectedTasks = new Set<string>();
  let reviewedChanges = false;
  const selection = id === 'new' ? mountInventorySelection(body, {
    readAssets: callers.readAssets, start: callers.start, navigate, report, isActive: () => !disposed,
  }) : undefined;

  async function loadList(offset: number) {
    if (busy) return;
    busy = true;
    report('Loading counts…');
    try {
      const result = await callers.list(offset);
      if (disposed) return;
      report('');
      body.innerHTML = result.counts.length ? `<ul class="inventory-items">${result.counts.map(row => `<li>
        <a href="${e(assetInventoryHref(row.id))}">${e(row.title)}</a>
        <p>${row.asset_count} assets · ${row.finished_at === null ? 'In progress' : 'Finished ' + e(yoursDateTime(row.finished_at))}</p>
      </li>`).join('')}</ul>
      <div class="inventory-actions">
        ${offset ? '<button type="button" data-list-page="prev">Previous</button>' : ''}
        ${result.next_offset === undefined ? '' : '<button type="button" data-list-page="next">Next</button>'}
      </div>` : '<p>No inventory counts yet.</p>';
      body.querySelector('[data-list-page="prev"]')?.addEventListener('click', () => { void loadList(Math.max(0, offset - 30)); });
      body.querySelector('[data-list-page="next"]')?.addEventListener('click', () => { void loadList(result.next_offset!); });
    } catch (cause) {
      if (disposed) return;
      report(humanizeRpcError(cause), true);
      body.innerHTML = '<button type="button" data-inventory-retry>Retry</button>';
      body.querySelector('[data-inventory-retry]')!.addEventListener('click', () => { void loadList(offset); });
    } finally { busy = false; }
  }

  const outcome = (item: AssetInventoryItem, index: number): string => `
    <li data-inventory-item="${index}">
      <div class="inventory-item-identity">
        <h2>${e(item.name)}</h2>
        ${item.serial_number ? `<p>Serial ${e(item.serial_number)}</p>` : ''}
      </div>
      <div class="inventory-item-state">
        <p><strong>${findingText(item)}</strong>${item.checked_at !== null && count?.finished_at !== null ? ' · ' + e(yoursDateTime(item.checked_at)) : ''}</p>
        ${custodyText(item.current).map(line => `<p>${e(line)}</p>`).join('')}
        ${item.changed ? `<p class="inventory-changed">Asset or custody records changed during this count.</p>
          ${reviewing || count?.finished_at !== null ? `<p>At start · ${e(custodyText(item.at_start).join(' · ') || 'No loan or repair hold on file')}</p>` : ''}` : ''}
      </div>
      ${reviewing && hasAssetInventoryDiscrepancy(item) ? `<label>
        <input type="checkbox" data-follow-up="${index}"${selectedTasks.has(item.asset_id) ? ' checked' : ''}>Create follow-up for ${e(item.name)}
      </label>` : ''}
      ${count?.finished_at === null && !reviewing ? `<div class="inventory-actions">
        <button type="button" data-finding="seen"${item.current.status === 'unavailable' ? ' disabled' : ''} aria-label="Mark ${e(item.name)} seen" aria-pressed="${item.finding === 'seen'}">Seen</button>
        <button type="button" data-finding="not_found" aria-label="Mark ${e(item.name)} not found" aria-pressed="${item.finding === 'not_found'}">Not found</button>
        ${item.finding ? `<button type="button" data-finding="clear" aria-label="Clear finding for ${e(item.name)}">Clear</button>` : ''}
      </div>` : ''}
      ${item.task_id ? `<p><a href="#data/task/${e(encodeURIComponent(item.task_id))}" aria-label="Open follow-up for ${e(item.name)}">Open follow-up task</a></p>` : ''}
    </li>`;

  function syncReviewLayout() {
    const panel = desktop?.matches ? body.querySelector('.inventory-review-panel') : null;
    if (panel) {
      if (status.parentElement !== panel) panel.prepend(status);
    } else if (status.parentElement !== page) page.insertBefore(status, body);

    const list = body.querySelector('[data-inventory-review-items]');
    if (!list || !count) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-inventory-item]'));
    const items = count.items;
    const rank = (item: AssetInventoryItem) => item.changed ? 0 : hasAssetInventoryDiscrepancy(item) ? 1 : 2;
    const ordered = rows.slice().sort((left, right) => {
      const a = Number(left.dataset.inventoryItem), b = Number(right.dataset.inventoryItem);
      return (desktop?.matches ? rank(items[a]!) - rank(items[b]!) : 0) || a - b;
    });
    if (ordered.every((row, index) => row === rows[index])) return;
    const focused = doc.activeElement as HTMLElement | null;
    list.append(...ordered);
    if (focused && list.contains(focused)) {
      focused.focus({ preventScroll: true });
      focused.scrollIntoView({ block: 'nearest' });
    }
  }

  function renderCount(focus?: { index: number; action: string }) {
    if (!count || disposed) return;
    const view = count;
    const open = view.finished_at === null;
    const changed = view.items.some(item => item.changed);
    const seen = view.items.filter(item => item.finding === 'seen').length;
    const missing = view.items.filter(item => item.finding === 'not_found').length;
    const rows = view.items.map((item, index) => ({ item, html: outcome(item, index) }));
    const needsReview = ({ item }: { item: AssetInventoryItem }) =>
      item.changed || hasAssetInventoryDiscrepancy(item) || !!item.current.loan || !!item.current.repair;
    const relevant = reviewing ? rows.filter(needsReview) : rows;
    const other = reviewing ? rows.filter(row => !needsReview(row)) : [];
    heading.textContent = view.title;
    if (open) page.dataset.inventoryPhase = reviewing ? 'review' : 'count';
    else delete page.dataset.inventoryPhase;
    const progress = `<p data-inventory-progress>${seen} seen · ${missing} not found · ${view.items.length - seen - missing} unchecked</p>`;
    const items = relevant.map(row => row.html).join('');
    body.innerHTML = reviewing ? `
      ${progress}
      <div class="inventory-review-workspace">
        <div class="inventory-review-content">
          <h2 tabindex="-1" data-inventory-review>Review count</h2>
          <ul class="inventory-items" data-inventory-review-items>${items}</ul>
          ${other.length ? `<details><summary>Other equipment (${other.length})</summary><ul class="inventory-items">${other.map(row => row.html).join('')}</ul></details>` : ''}
        </div>
        <div class="inventory-review-panel">
          ${changed ? `<label><input type="checkbox" data-inventory-reviewed${reviewedChanges ? ' checked' : ''}>I reviewed the changed asset and custody records</label>` : ''}
          <div class="inventory-actions">
            <button type="button" class="inventory-primary" data-inventory-finish${changed && !reviewedChanges ? ' disabled' : ''}>Finish count</button>
            <button type="button" data-inventory-back>Back to count</button>
          </div>
        </div>
      </div>` : `
      ${open ? `<div class="inventory-count-tools">
        ${progress}
        <label>Find in count <input type="search" maxlength="200" value="${e(term)}"></label>
        <div class="inventory-actions">
          <button type="button" class="inventory-primary" data-inventory-open-review>Review count</button>
          <button type="button" data-inventory-refresh>Refresh</button>
        </div>
      </div>` : `${progress}<p>Finished ${e(yoursDateTime(view.finished_at!))}</p>`}
      <p hidden data-inventory-no-match>No equipment in this count matches.</p>
      <ul class="inventory-items${open ? ' inventory-count-items' : ''}">${items}</ul>`;
    syncReviewLayout();
    const query = body.querySelector<HTMLInputElement>('input[type=search]');
    const applyFilter = () => {
      const match = term.trim().toLowerCase();
      let visible = 0;
      for (const row of body.querySelectorAll<HTMLElement>('[data-inventory-item]')) {
        const item = view.items[Number(row.dataset.inventoryItem)]!;
        row.hidden = !!match && ![item.name, item.serial_number].some(value => value?.toLowerCase().includes(match));
        if (!row.hidden) visible++;
      }
      body.querySelector<HTMLElement>('[data-inventory-no-match]')!.hidden = visible > 0;
    };
    if (query) {
      query.addEventListener('input', () => { term = query.value; applyFilter(); });
      applyFilter();
    }
    const finishButton = body.querySelector<HTMLButtonElement>('[data-inventory-finish]');
    body.querySelector('[data-inventory-open-review]')?.addEventListener('click', () => {
      countScrollTop = root.scrollTop;
      void loadCount(true);
    });
    body.querySelector('[data-inventory-refresh]')?.addEventListener('click', () => { void loadCount(false); });
    body.querySelector('[data-inventory-back]')?.addEventListener('click', () => {
      reviewing = false;
      reviewedChanges = false;
      selectedTasks.clear();
      renderCount();
      if (desktop?.matches) root.scrollTop = countScrollTop;
      body.querySelector<HTMLElement>('[data-inventory-open-review]')?.focus({ preventScroll: desktop?.matches });
    });
    body.querySelector<HTMLInputElement>('[data-inventory-reviewed]')?.addEventListener('change', event => {
      reviewedChanges = (event.currentTarget as HTMLInputElement).checked;
      if (finishButton) finishButton.disabled = !reviewedChanges;
    });
    for (const box of body.querySelectorAll<HTMLInputElement>('[data-follow-up]')) {
      const item = view.items[Number(box.dataset.followUp)]!;
      box.addEventListener('change', () => {
        if (box.checked) selectedTasks.add(item.asset_id);
        else selectedTasks.delete(item.asset_id);
      });
    }
    finishButton?.addEventListener('click', () => {
      void write(() => callers.finish({ id, review_revision: view.review_revision,
        follow_up_asset_ids: [...selectedTasks], reviewed_changes: reviewedChanges }), 'Count finished.');
    });
    for (const button of body.querySelectorAll<HTMLButtonElement>('[data-finding]')) {
      const index = Number(button.closest<HTMLElement>('[data-inventory-item]')!.dataset.inventoryItem);
      const action = button.dataset.finding!;
      button.addEventListener('click', () => {
        const finding = action === 'clear' ? null : action as AssetInventoryFinding;
        void write(() => callers.mark({ id, expected_version: view.version, asset_id: view.items[index]!.asset_id, finding }),
          'Finding saved.', { index, action });
      });
    }
    if (focus) {
      const row = body.querySelector(`[data-inventory-item="${focus.index}"]`);
      (row?.querySelector<HTMLElement>(`[data-finding="${focus.action}"]:not(:disabled)`) ??
        row?.querySelector<HTMLElement>('[data-finding]:not(:disabled)'))?.focus({ preventScroll: true });
    }
  }

  async function loadCount(review: boolean, afterConflict = false) {
    if (busy) return;
    busy = true;
    report('Loading count…');
    try {
      const loaded = await callers.read(id);
      if (disposed) return;
      count = loaded;
      reviewing = review && count.finished_at === null;
      reviewedChanges = false;
      selectedTasks.clear();
      report(afterConflict ? 'The count was refreshed. Review its current details.' : '');
      renderCount();
      if (reviewing) {
        if (desktop?.matches) root.scrollTop = 0;
        body.querySelector<HTMLElement>('[data-inventory-review]')?.focus({ preventScroll: desktop?.matches });
      }
    } catch (cause) {
      if (disposed) return;
      report(humanizeRpcError(cause), true);
      if (!count) {
        body.innerHTML = '<button type="button" data-inventory-retry>Retry</button>';
        body.querySelector('[data-inventory-retry]')!.addEventListener('click', () => { void loadCount(review); });
      }
    } finally { busy = false; }
  }

  async function write(save: () => Promise<AssetInventoryCount>, message: string, focus?: { index: number; action: string }) {
    if (busy) return;
    busy = writing = true;
    report('Saving…');
    const controls = [...body.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button:not(:disabled), input:not(:disabled)')];
    for (const control of controls) control.disabled = true;
    let reload = false;
    try {
      const saved = await save();
      if (disposed) return;
      count = saved;
      if (saved.finished_at !== null) reviewing = false;
      report(message);
      renderCount(focus);
      if (saved.finished_at !== null) {
        if (desktop?.matches) root.scrollTop = 0;
        heading.focus({ preventScroll: true });
      }
    } catch (cause) {
      if (disposed) return;
      reload = classifyRpcError(cause).code === 'resource_changed';
      report(humanizeRpcError(cause), true);
    } finally {
      busy = writing = false;
      for (const control of controls) control.disabled = false;
    }
    if (reload && !disposed) await loadCount(reviewing, true);
  }

  desktop?.addEventListener('change', syncReviewLayout);
  const pending = selection?.whenLoaded ?? (id ? loadCount(false) : loadList(0));
  const hasInFlightWork = () => writing || selection?.hasInFlightWork() === true;
  return { whenLoaded: () => pending, hasInFlightWork,
    inFlightWorkPrompt: () => hasInFlightWork() ? 'An inventory change is saving. Leave anyway?' : null,
    dispose: () => { disposed = true; desktop?.removeEventListener('change', syncReviewLayout); page.remove(); } };
};
