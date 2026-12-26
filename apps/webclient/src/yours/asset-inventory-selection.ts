import {
  ASSET_INVENTORY_CHOICE_PAGE, ASSET_INVENTORY_LIMIT, ASSET_INVENTORY_TITLE_MAX, assetInventoryHref, sameInventoryIdentity,
  type AssetInventoryChoice, type AssetInventoryChoices, type AssetInventoryChoiceQuery, type AssetInventoryCount, type AssetInventoryStart,
} from '@recued/contracts';
import { e } from '@recued/ui-shared/template';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

const label = (asset: AssetInventoryChoice) => asset.name + (asset.serial_number ? ' · ' + asset.serial_number : '');
const details = (asset: AssetInventoryChoice) =>
  `<span><strong>${e(asset.name)}</strong><small>${asset.serial_number ? 'Serial ' + e(asset.serial_number) : 'No serial number'}</small></span>`;

export const mountInventorySelection = (host: HTMLElement, opts: {
  choices(input: AssetInventoryChoiceQuery): Promise<AssetInventoryChoices>;
  start(input: AssetInventoryStart): Promise<AssetInventoryCount>;
  read(id: string): Promise<AssetInventoryCount>;
  navigate(hash: string): void;
  report(message: string, error?: boolean): void;
  isActive(): boolean;
}) => {
  host.innerHTML = `
    <div class="inventory-setup">
      <section class="inventory-card">
        <form data-inventory-start>
          <label>Count name <input required maxlength="${ASSET_INVENTORY_TITLE_MAX}" placeholder="Studio equipment"></label>
          <p hidden role="alert" data-name-error>Enter a name for this count.</p>
          <details>
            <summary data-inventory-selection-summary>Selected equipment (0)</summary>
            <ul data-inventory-selection></ul>
          </details>
          <p class="inventory-note">Choose up to ${ASSET_INVENTORY_LIMIT} items. The equipment list stays fixed once you start.</p>
          <button type="submit" class="inventory-primary" disabled>Start count</button>
          <button type="button" data-check-start hidden>Check saved count</button>
        </form>
      </section>
      <section aria-label="Equipment choices" class="inventory-card">
        <form data-inventory-search>
          <label>Find equipment <input type="search" maxlength="200" placeholder="Name, type or serial"></label>
          <button type="submit">Search</button>
        </form>
        <div data-inventory-choices></div>
      </section>
    </div>`;
  const search = host.querySelector<HTMLFormElement>('[data-inventory-search]')!;
  const query = search.querySelector('input')!;
  const choices = host.querySelector<HTMLElement>('[data-inventory-choices]')!;
  const selectedList = host.querySelector<HTMLElement>('[data-inventory-selection]')!;
  const selectedSummary = host.querySelector<HTMLElement>('[data-inventory-selection-summary]')!;
  const form = host.querySelector<HTMLFormElement>('[data-inventory-start]')!;
  const title = form.querySelector('input')!;
  const error = form.querySelector<HTMLElement>('[data-name-error]')!;
  const start = form.querySelector('button')!;
  const check = form.querySelector<HTMLButtonElement>('[data-check-start]')!;
  const id = host.ownerDocument.defaultView!.crypto.randomUUID();
  const selected = new Map<string, AssetInventoryChoice>();
  const changes = new Map<string, AssetInventoryChoice | null>();
  let found: AssetInventoryChoices = { assets: [], selected: [] };
  let offset = 0, term = '';
  let searching = false, saving = false, uncertain = false, refreshSelection = false;

  function syncSelection() {
    const locked = saving || uncertain;
    title.readOnly = query.readOnly = locked;
    check.hidden = !uncertain;
    check.disabled = saving;
    selectedSummary.textContent = `Selected equipment (${selected.size})`;
    selectedList.innerHTML = [...selected.values()].map(asset => {
      const current = changes.get(asset.asset_id);
      return `<li data-selected-id="${e(asset.asset_id)}">${details(asset)}
        ${current === undefined ? '' : current === null ? '<p>This item is no longer available. Remove it to continue.</p>'
          : `<p>Now recorded as</p>${details(current)}<button type="button" data-accept aria-label="Use current details for ${e(label(current))}">Use current details</button>`}
        <button type="button" data-remove aria-label="Remove ${e(label(asset))}">Remove</button></li>`;
    }).join('') || '<li>Choose equipment from the list.</li>';
    for (const button of host.querySelectorAll<HTMLButtonElement>('button:not([data-check-start])')) button.disabled = locked;
    for (const input of choices.querySelectorAll('input')) {
      input.checked = selected.has(input.value);
      input.disabled = locked || (!input.checked && selected.size >= ASSET_INVENTORY_LIMIT);
    }
    const page = choices.querySelector<HTMLButtonElement>('[data-inventory-select-page]');
    if (page) page.disabled = locked || selected.size >= ASSET_INVENTORY_LIMIT || found.assets.every(asset => selected.has(asset.asset_id));
    start.disabled = locked || searching || !selected.size || !!changes.size;
    search.querySelector('button')!.disabled = locked || searching;
  }

  selectedList.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    const key = button?.closest('li')?.dataset.selectedId;
    if (!button || !key || saving || uncertain) return;
    const current = changes.get(key);
    if (button.hasAttribute('data-accept') && current) selected.set(key, current);
    else selected.delete(key);
    changes.delete(key);
    if (!changes.size) opts.report('');
    syncSelection();
    (selectedList.querySelector<HTMLButtonElement>('button[data-accept]') ?? selectedSummary).focus();
  });

  function renderChoices() {
    choices.innerHTML = `${found.assets.length ? `<button type="button" data-inventory-select-page>Select this page</button>
      <ul class="inventory-choices">${found.assets.map(asset => `<li><label>
        <input type="checkbox" value="${e(asset.asset_id)}" data-inventory-choice>${details(asset)}
      </label></li>`).join('')}</ul>` : '<p>No eligible equipment matched. Try another name, type or serial.</p>'}
      <div class="inventory-actions">
        ${offset > 0 ? '<button type="button" data-inventory-page="back">Previous</button>' : ''}
        ${found.next_offset === undefined ? '' : '<button type="button" data-inventory-page="next">Next</button>'}
      </div>`;
    choices.querySelector('[data-inventory-page="back"]')?.addEventListener('click', () => { void load(offset - ASSET_INVENTORY_CHOICE_PAGE); });
    choices.querySelector('[data-inventory-page="next"]')?.addEventListener('click', () => { void load(found.next_offset!); });
    choices.querySelector('[data-inventory-select-page]')?.addEventListener('click', () => {
      for (const asset of found.assets) {
        if (selected.size >= ASSET_INVENTORY_LIMIT) break;
        if (!selected.has(asset.asset_id)) selected.set(asset.asset_id, asset);
      }
      syncSelection();
    });
    for (const input of choices.querySelectorAll('input')) {
      const asset = found.assets.find(row => row.asset_id === input.value)!;
      input.addEventListener('change', () => {
        if (input.checked) selected.set(asset.asset_id, asset);
        else selected.delete(asset.asset_id);
        if (changes.delete(asset.asset_id) && !changes.size) opts.report('');
        syncSelection();
      });
    }
  }

  async function load(page: number, review = false) {
    if (searching || uncertain) return;
    offset = page;
    searching = true;
    opts.report('');
    choices.innerHTML = '<p role="status">Loading equipment…</p>';
    syncSelection();
    try {
      found = await opts.choices({ search: term, offset,
        selected: [...selected.values()].map(({ asset_id, asset_created_at }) => ({ asset_id, asset_created_at })) });
      if (!opts.isActive()) return;
      changes.clear();
      for (const before of selected.values()) {
        const current = found.selected.find(row => row.asset_id === before.asset_id && row.asset_created_at === before.asset_created_at);
        if (!current || !sameInventoryIdentity(before, current)) changes.set(before.asset_id, current ?? null);
      }
      renderChoices();
      if (changes.size) {
        opts.report('Equipment changed. Review your selection before starting.', true);
        form.querySelector('details')!.open = true;
        selectedSummary.focus();
      } else if (review) opts.report('Check the selection and start again.');
      else if (page) choices.querySelector('button')?.focus();
    } catch (cause) {
      if (!opts.isActive()) return;
      opts.report(humanizeRpcError(cause), true);
      choices.innerHTML = '<button type="button" data-inventory-retry>Retry equipment search</button>';
      choices.querySelector('button')!.onclick = () => { void load(page, review); };
    } finally {
      searching = false;
      if (opts.isActive()) syncSelection();
    }
  }

  search.onsubmit = event => {
    event.preventDefault();
    if (searching || saving || uncertain) return;
    term = query.value.trim();
    void load(0);
  };
  title.oninput = () => { error.hidden = true; title.removeAttribute('aria-invalid'); };

  async function submit(checkOnly: boolean) {
    if (saving || searching || (!checkOnly && start.disabled)) return;
    if (!title.value.trim()) {
      error.hidden = false;
      title.setAttribute('aria-invalid', 'true');
      title.focus();
      return;
    }
    let savedId: string | undefined;
    saving = true;
    syncSelection();
    opts.report(checkOnly ? 'Checking saved count…' : 'Starting count…');
    try {
      if (!checkOnly) {
        try {
          const result = await opts.start({ id, title: title.value.trim(), assets: [...selected.values()] });
          savedId = result.id;
          return;
        } catch (cause) {
          if (!opts.isActive()) return;
          const failure = classifyRpcError(cause);
          refreshSelection = failure.code === 'resource_changed';
          if (!refreshSelection && !failure.connectionCaused && failure.code) throw cause;
        }
      }
      // Never change the request under a possibly committed ID before reading it back.
      uncertain = true;
      try {
        const saved = await opts.read(id);
        savedId = saved.id;
      } catch (cause) {
        if (!opts.isActive()) return;
        if (classifyRpcError(cause).code !== 'not_found') {
          opts.report('Couldn’t confirm whether the count started. Check again before making changes.', true);
          return;
        }
        uncertain = false;
        if (refreshSelection) await load(offset, true);
        else opts.report('No saved count was found. Check your selection and try again.', true);
      }
    } catch (cause) {
      if (opts.isActive()) opts.report(humanizeRpcError(cause), true);
    } finally {
      // Setting the hash can invoke the shell's leave guard synchronously.
      saving = false;
      if (savedId && opts.isActive()) opts.navigate(assetInventoryHref(savedId));
      else if (opts.isActive()) {
        syncSelection();
        if (uncertain && !check.hidden) check.focus();
      }
    }
  }
  check.onclick = () => { void submit(true); };
  form.onsubmit = event => { event.preventDefault(); void submit(false); };
  return { whenLoaded: load(0), hasInFlightWork: () => saving };
};
