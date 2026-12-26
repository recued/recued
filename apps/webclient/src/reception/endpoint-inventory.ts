import { e } from '@recued/ui-shared/template';
import type { ReceptionPageModel } from './spine.js';

export const renderInventoryFilters = (page: ReceptionPageModel): string => `
  <div class="endpoint-filters" role="search" aria-label="Filter endpoints">
    <input type="search" data-inventory-field="query" aria-label="Search endpoints"
      placeholder="Search by name or ID" autocomplete="off" spellcheck="false">
    <select data-inventory-field="kind" aria-label="Endpoint type">
      <option value="">All types</option>
      ${page.sections.map(section => `<option value="${e(section.kind)}">${e(section.section_label)}</option>`).join('')}
    </select>
    <select data-inventory-field="status" aria-label="Endpoint status">
      <option value="">All statuses</option>
      <option value="active">Active</option>
      <option value="disabled">Disabled</option>
      <option value="expired">Expired</option>
      <option value="revoked">Revoked</option>
    </select>
  </div>
  <div class="endpoint-results">
    <span role="status" aria-live="polite" aria-atomic="true" data-inventory-count></span>
    <button type="button" class="rx-btn" data-inventory-clear hidden>Clear filters</button>
  </div>`;

interface Filters { query: string; kind: string; status: string }
export interface InventoryPosition {
  id: string;
  scrollTop: number;
  filters: Filters;
  expanded: string[];
}

// History is per list entry. Keep the endpoint URL shareable and free of search terms.
export const readInventoryPosition = (value: unknown): InventoryPosition | null => {
  const entry = value as Partial<InventoryPosition> | null;
  if (!entry || typeof entry.id !== 'string' || typeof entry.scrollTop !== 'number'
      || !Number.isFinite(entry.scrollTop) || typeof entry.filters?.query !== 'string'
      || typeof entry.filters.kind !== 'string' || typeof entry.filters.status !== 'string'
      || !Array.isArray(entry.expanded) || !entry.expanded.every(id => typeof id === 'string')) return null;
  return { id: entry.id, scrollTop: entry.scrollTop, filters: entry.filters, expanded: entry.expanded };
};

const menuSelector = 'details[data-inventory-menu]';
const menuId = (menu: HTMLDetailsElement) => menu.closest<HTMLElement>('[data-endpoint-id]')?.dataset.endpointId ?? '';
const initialFilters = (): Filters => ({ query: '', kind: '', status: '' });

/** Local search never repaints the field being edited. The shell can replace the
 * entire page on refresh, preview or a lifecycle change, so keep the current
 * selection and the open disclosures here for the lifetime of this mount. */
export const createEndpointInventory = (host: HTMLElement, saved: InventoryPosition | null) => {
  let filters = saved?.filters ?? initialFilters();
  let expanded = new Set(saved?.expanded);
  const menus = () => Array.from(host.querySelectorAll?.<HTMLDetailsElement>(menuSelector) ?? []);
  const remember = () => {
    const current = menus();
    if (current.length) expanded = new Set(current.filter(menu => menu.open).map(menuId));
  };

  const position = (id: string, scrollTop: number): InventoryPosition => {
    remember();
    return { id, scrollTop, filters: { ...filters }, expanded: [...expanded] };
  };

  const bind = () => {
    for (const menu of menus()) {
      menu.open = expanded.has(menuId(menu));
      menu.querySelector('summary')?.addEventListener('click', () => {
        if (!menu.open) menu.addEventListener('toggle', () => {
          if (menu.open) menu.querySelector('.endpoint-options')?.scrollIntoView({ block: 'nearest' });
        }, { once: true });
      });
      menu.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !menu.open) return;
        event.stopPropagation();
        menu.open = false;
        menu.querySelector('summary')?.focus();
      });
    }
    const root = host.querySelector?.<HTMLElement>('[data-endpoint-inventory]');
    if (!root) return;
    const query = root.querySelector<HTMLInputElement>('[data-inventory-field="query"]')!;
    const kind = root.querySelector<HTMLSelectElement>('[data-inventory-field="kind"]')!;
    const status = root.querySelector<HTMLSelectElement>('[data-inventory-field="status"]')!;
    const count = root.querySelector<HTMLElement>('[data-inventory-count]')!;
    const clear = root.querySelector<HTMLButtonElement>('[data-inventory-clear]')!;
    const rows = Array.from(root.querySelectorAll<HTMLElement>('.reception-row'), row => ({
      row, search: [row.dataset.endpointId, row.querySelector('.reception-row-name')?.textContent].join(' ').toLowerCase(),
    }));
    const apply = () => {
      filters = { query: query.value, kind: kind.value, status: status.value };
      const term = filters.query.trim().toLowerCase();
      let matches = 0;
      for (const { row, search } of rows) {
        row.hidden = (filters.kind !== '' && row.dataset.kind !== filters.kind)
          || (filters.status !== '' && row.dataset.status !== filters.status) || !search.includes(term);
        if (!row.hidden) matches++;
      }
      clear.hidden = !term && !filters.kind && !filters.status;
      count.textContent = clear.hidden ? '' : matches
        ? `${matches} of ${rows.length} ${rows.length === 1 ? 'endpoint' : 'endpoints'}` : 'No matching endpoints';
    };
    const restore = () => {
      query.value = filters.query;
      kind.value = filters.kind;
      status.value = filters.status;
      apply();
    };
    query.addEventListener('input', apply);
    kind.addEventListener('change', apply);
    status.addEventListener('change', apply);
    clear.addEventListener('click', () => {
      filters = initialFilters();
      restore();
      query.focus();
    });
    restore();
  };

  const preserve = (focused: HTMLElement | null) => {
    remember();
    const field = focused?.dataset.inventoryField;
    const selection = field === 'query' ? focused as HTMLInputElement : null;
    const start = selection?.selectionStart;
    const end = selection?.selectionEnd;
    const menu = focused?.closest<HTMLDetailsElement>(menuSelector);
    const key = menu ? menuId(menu) : undefined;
    const clear = focused?.hasAttribute('data-inventory-clear');
    return () => {
      bind();
      if (field) {
        const control = Array.from(host.querySelectorAll<HTMLInputElement>('[data-inventory-field]'))
          .find(input => input.dataset.inventoryField === field);
        control?.focus({ preventScroll: true });
        if (start != null && end != null) control?.setSelectionRange(start, end);
      } else if (clear) {
        host.querySelector<HTMLButtonElement>('[data-inventory-clear]')?.focus({ preventScroll: true });
      } else if (key !== undefined && focused?.matches('summary')) {
        menus().find(item => menuId(item) === key)?.querySelector('summary')?.focus({ preventScroll: true });
      }
    };
  };
  return { position, preserve };
};
