import {
  ASSET_INVENTORY_LIMIT, ASSET_INVENTORY_TITLE_MAX, assetInventoryHref, canCountAsset,
  type Asset, type AssetInventoryCount, type AssetInventoryStart, type YoursReadRequest, type YoursSnapshot,
} from '@recued/contracts';
import { e } from '@recued/ui-shared/template';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

const PAGE_SIZE = 50;

export const mountInventorySelection = (host: HTMLElement, opts: {
  readAssets(input: YoursReadRequest): Promise<YoursSnapshot>;
  start(input: AssetInventoryStart): Promise<AssetInventoryCount>;
  navigate(hash: string): void;
  report(message: string, error?: boolean): void;
  isActive(): boolean;
}) => {
  host.innerHTML = `
    <form data-inventory-search>
      <label>Find equipment <input type="search" maxlength="200" placeholder="Name or equipment type"></label>
      <button type="submit">Search</button>
    </form>
    <form data-inventory-start>
      <label>Count name <input required maxlength="${ASSET_INVENTORY_TITLE_MAX}" placeholder="Studio equipment"></label>
      <button type="submit" class="inventory-primary" disabled>Start count</button>
    </form>
    <details>
      <summary data-inventory-selection-summary>Selected equipment (0)</summary>
      <ul data-inventory-selection></ul>
    </details>
    <section aria-label="Equipment choices" data-inventory-choices></section>`;
  const search = host.querySelector<HTMLFormElement>('[data-inventory-search]')!;
  const query = search.querySelector<HTMLInputElement>('input')!;
  const searchButton = search.querySelector<HTMLButtonElement>('button')!;
  const choices = host.querySelector<HTMLElement>('[data-inventory-choices]')!;
  const selectedList = host.querySelector<HTMLElement>('[data-inventory-selection]')!;
  const selectedSummary = host.querySelector<HTMLElement>('[data-inventory-selection-summary]')!;
  const form = host.querySelector<HTMLFormElement>('[data-inventory-start]')!;
  const title = form.querySelector<HTMLInputElement>('input')!;
  const start = form.querySelector<HTMLButtonElement>('button')!;
  const id = host.ownerDocument.defaultView!.crypto.randomUUID();
  const selected = new Map<string, Asset>();
  let assets: Asset[] = [], offset = 0, total = 0, term = '';
  let searching = false, saving = false, failed = false;

  const toggle = (asset: Asset, checked: boolean) => {
    if (checked && selected.size < ASSET_INVENTORY_LIMIT) selected.set(asset.id, asset);
    if (!checked) selected.delete(asset.id);
    syncSelection();
  };

  function syncSelection() {
    selectedSummary.textContent = 'Selected equipment (' + selected.size + ')';
    selectedList.replaceChildren();
    for (const asset of selected.values()) {
      const row = host.ownerDocument.createElement('li');
      const remove = host.ownerDocument.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + asset.name);
      remove.disabled = saving;
      remove.addEventListener('click', () => {
        toggle(asset, false);
        (selectedList.querySelector('button') ?? selectedSummary).focus({ preventScroll: true });
      });
      row.append(asset.name + ' ', remove);
      selectedList.append(row);
    }
    for (const input of choices.querySelectorAll<HTMLInputElement>('[data-inventory-choice]')) {
      input.checked = selected.has(input.value);
      input.disabled = saving || (!input.checked && selected.size >= ASSET_INVENTORY_LIMIT);
    }
    const page = choices.querySelector<HTMLButtonElement>('[data-inventory-select-page]');
    if (page) page.disabled = saving || selected.size >= ASSET_INVENTORY_LIMIT || assets.every(asset => selected.has(asset.id));
    start.disabled = saving || searching || selected.size === 0;
    searchButton.disabled = saving || searching;
  }

  function renderChoices() {
    choices.innerHTML = searching ? '<p role="status">Loading equipment…</p>' : failed
      ? '<button type="button" data-inventory-retry>Retry equipment search</button>'
      : `${assets.length ? `<button type="button" data-inventory-select-page>Select this page</button>
        <ul class="inventory-choices">${assets.map(asset => `<li><label>
          <input type="checkbox" value="${e(asset.id)}" data-inventory-choice>
          <span>${e(asset.name)}${asset.serial_number ? `<small>Serial ${e(asset.serial_number)}</small>` : ''}</span>
        </label></li>`).join('')}</ul>` : '<p>No eligible equipment on this page.</p>'}
        <div class="inventory-actions">
          ${offset > 0 ? '<button type="button" data-inventory-page="back">Previous</button>' : ''}
          ${offset + PAGE_SIZE < total ? '<button type="button" data-inventory-page="next">Next</button>' : ''}
        </div>`;
    choices.querySelector('[data-inventory-retry]')?.addEventListener('click', () => { void load(offset); });
    choices.querySelector('[data-inventory-page="back"]')?.addEventListener('click', () => { void load(offset - PAGE_SIZE); });
    choices.querySelector('[data-inventory-page="next"]')?.addEventListener('click', () => { void load(offset + PAGE_SIZE); });
    choices.querySelector('[data-inventory-select-page]')?.addEventListener('click', () => {
      for (const asset of assets) {
        if (selected.size >= ASSET_INVENTORY_LIMIT) break;
        if (!selected.has(asset.id)) selected.set(asset.id, asset);
      }
      syncSelection();
    });
    for (const input of choices.querySelectorAll<HTMLInputElement>('[data-inventory-choice]')) {
      const asset = assets.find(row => row.id === input.value)!;
      input.addEventListener('change', () => toggle(asset, input.checked));
    }
    syncSelection();
  }

  async function load(page: number) {
    if (searching || saving) return;
    offset = page;
    searching = true;
    failed = false;
    opts.report('');
    renderChoices();
    try {
      const found = await opts.readAssets({ search: term, offset, limit: PAGE_SIZE, mark_shown: false, pursuits: 'exclude' });
      if (!opts.isActive()) return;
      assets = found.assets.filter(canCountAsset);
      total = found.total_assets;
    } catch (cause) {
      if (!opts.isActive()) return;
      failed = true;
      opts.report(humanizeRpcError(cause), true);
    } finally {
      searching = false;
      if (opts.isActive()) renderChoices();
    }
  }

  search.addEventListener('submit', event => {
    event.preventDefault();
    if (searching || saving) return;
    term = query.value.trim();
    void load(0);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!title.value.trim() || !selected.size || saving || searching) return;
    saving = true;
    title.readOnly = true;
    opts.report('Starting count…');
    syncSelection();
    const input = { id, title: title.value.trim(), assets: [...selected.values()].map(asset => ({
      asset_id: asset.id, asset_created_at: asset.created_at,
    })) };
    void opts.start(input).then(result => {
      if (opts.isActive()) opts.navigate(assetInventoryHref(result.id));
    }).catch(cause => {
      if (opts.isActive()) opts.report(humanizeRpcError(cause), true);
    }).finally(() => {
      saving = false;
      title.readOnly = false;
      if (opts.isActive()) syncSelection();
    });
  });
  const whenLoaded = load(0);
  return { whenLoaded, hasInFlightWork: () => saving };
};
