/** Discover — generic browse panel (mount) tests. Driven through the mount
 *  handle over a minimal fake document (webclient house style). */

import { describe, expect, it, vi } from 'vitest';

import {
  byNumberDesc,
  byStringAsc,
  type DiscoverSpec,
} from '../discover/discover-model.js';
import {
  DISCOVER_PANEL_ACTION_ATTR,
  DISCOVER_PANEL_CARD_ATTR,
  DISCOVER_PANEL_FACET_MORE_ATTR,
  DISCOVER_PANEL_FACET_SEARCH_ATTR,
  DISCOVER_PANEL_PAGE_ATTR,
  DISCOVER_PANEL_STYLES,
  DISCOVER_PANEL_SUMMARY_ATTR,
  mountDiscoverPanel,
  type MountDiscoverPanelOptions,
} from '../discover/discover-panel.js';

// ── minimal fake DOM (only what the panel touches) ──────────────────
type El = ReturnType<typeof makeEl>;
const makeEl = (tag: string, onFocus?: (el: any) => void) => {
  const children: any[] = [];
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const el: any = {
    tagName: tag.toUpperCase(),
    textContent: '',
    children,
    attrs,
    listeners,
    parent: null,
    get firstChild() {
      return children[0] ?? null;
    },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    appendChild: (c: any) => {
      c.parent = el;
      children.push(c);
      return c;
    },
    removeChild: (c: any) => {
      const i = children.indexOf(c);
      if (i >= 0) children.splice(i, 1);
      c.parent = null;
      return c;
    },
    addEventListener: (t: string, fn: (ev: unknown) => void) => {
      const a = listeners.get(t) ?? [];
      a.push(fn);
      listeners.set(t, a);
    },
    removeEventListener: (t: string, fn: (ev: unknown) => void) => {
      const a = listeners.get(t);
      if (a) {
        const i = a.indexOf(fn);
        if (i >= 0) a.splice(i, 1);
      }
    },
    remove: () => {
      if (el.parent) el.parent.removeChild(el);
    },
    focus: () => onFocus?.(el),
  };
  return el;
};
const fakeDoc = () => {
  const doc: any = { activeElement: null };
  doc.createElement = (tag: string) => makeEl(tag, (el) => {
    doc.activeElement = el;
  });
  return doc as Document;
};

const walk = (el: El, pred: (e: El) => boolean, out: El[] = []): El[] => {
  for (const c of el.children) {
    if (pred(c)) out.push(c);
    walk(c, pred, out);
  }
  return out;
};
const cardEls = (host: El): El[] =>
  walk(host, (e) => e.getAttribute(DISCOVER_PANEL_CARD_ATTR) !== null);
const actionEls = (host: El): El[] =>
  walk(host, (e) => e.getAttribute(DISCOVER_PANEL_ACTION_ATTR) !== null);
const summaryEl = (host: El): El | undefined =>
  walk(host, (e) => e.getAttribute(DISCOVER_PANEL_SUMMARY_ATTR) !== null)[0];

// ── corpus + spec ───────────────────────────────────────────────────
interface PackRow {
  slug: string;
  name: string;
  description: string;
  kind: string;
  tags: string[];
  downloads: number;
  version: number;
}
const pk = (over: Partial<PackRow>): PackRow => ({
  slug: 's',
  name: 'n',
  description: '',
  kind: 'entity',
  tags: [],
  downloads: 0,
  version: 1,
  ...over,
});
const corpus: PackRow[] = [
  pk({ slug: 'sales-pack', name: 'Sales', kind: 'entity', downloads: 100, version: 2 }),
  pk({ slug: 'mail-pack', name: 'Mail Digest', kind: 'channel', downloads: 50, version: 3 }),
  pk({ slug: 'installed-pack', name: 'Installed', kind: 'entity', downloads: 200, version: 5 }),
  pk({ slug: 'wf-pack', name: 'Workflow', kind: 'workflow', downloads: 10, version: 1 }),
];
const spec: DiscoverSpec<PackRow> = {
  searchableText: (r) => `${r.name} ${r.tags.join(' ')}`,
  facets: [{ key: 'kind', values: (r) => [r.kind] }],
  sorters: {
    downloads: byNumberDesc((r) => r.downloads, (r) => r.slug),
    name: byStringAsc((r) => r.name),
  },
};

const mount = (over: Partial<MountDiscoverPanelOptions<PackRow>> = {}) => {
  const host = makeEl('div');
  const document = fakeDoc();
  const install = { label: 'Install', run: vi.fn(async () => ({ ok: true })) };
  const upgrade = { run: vi.fn(async () => ({ ok: true })) };
  const panel = mountDiscoverPanel<PackRow>({
    host: host as unknown as HTMLElement,
    document,
    spec,
    fetchCatalog: async () => ({ status: 'ok', rows: corpus }),
    identity: (r) => r.slug,
    catalogVersion: (r) => r.version,
    // sales-pack installed at v1 (catalog v2 → update); installed-pack at v5
    // (catalog v5 → installed); others not installed (→ available).
    installedVersion: (slug) =>
      slug === 'sales-pack' ? 1 : slug === 'installed-pack' ? 5 : null,
    title: (r) => r.name,
    description: (r) => r.description,
    badges: () => [],
    metaLine: (r) => r.slug,
    filterGroups: [{ key: 'kind', label: 'Kind' }],
    sortOptions: [
      { key: 'downloads', label: 'Most installed' },
      { key: 'name', label: 'Name' },
    ],
    install,
    upgrade,
    copy: { searchPlaceholder: 'Search packs…', kindPlural: 'packs' },
    perPage: 24,
    ...over,
  });
  return { host, panel, install, upgrade, document };
};

describe('mountDiscoverPanel', () => {
  it('keeps frequent facet controls at the desktop control floor', () => {
    expect(DISCOVER_PANEL_STYLES).toContain(
      '.discover-chip {\n  box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 36px;',
    );
    expect(DISCOVER_PANEL_STYLES).toContain(
      'font-weight: 650;\n  min-height: 36px; padding: 4px 11px;',
    );
  });

  it('contains unbroken catalogue text within narrow facets and cards', () => {
    expect(DISCOVER_PANEL_STYLES).toContain(
      'box-sizing: border-box; display: grid; width: 100%; min-width: 0;',
    );
    expect(DISCOVER_PANEL_STYLES).toContain(
      'grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr));',
    );
    expect(DISCOVER_PANEL_STYLES).toContain(
      'padding: 5px 11px; border: 1px solid var(--border); white-space: normal;',
    );
    expect(DISCOVER_PANEL_STYLES).toContain(
      'color: var(--fg); letter-spacing: -.01em; overflow-wrap: anywhere;',
    );
    expect(DISCOVER_PANEL_STYLES).toContain(
      'color: var(--fg-subtle); overflow-wrap: anywhere;',
    );
  });

  it('loads the corpus, renders cards, and derives install state per row', async () => {
    const { host, panel } = mount();
    await panel.whenLoaded();
    expect(panel.getState()).toBe('ready');
    expect(panel.getTotal()).toBe(4);
    expect(cardEls(host)).toHaveLength(4);
    expect(panel.getInstallState('mail-pack')).toBe('available');
    expect(panel.getInstallState('installed-pack')).toBe('installed');
    expect(panel.getInstallState('sales-pack')).toBe('update');
  });

  it('surfaces the update count in the summary', async () => {
    const { host, panel } = mount();
    await panel.whenLoaded();
    expect(panel.getUpdateCount()).toBe(1);
    const s = summaryEl(host);
    expect(s?.hidden).toBe(false);
    expect(s?.textContent).toBe('↑ 1 update available');
  });

  it('search filters + resets to page 1', async () => {
    const { panel } = mount();
    await panel.whenLoaded();
    panel.setPage(1);
    panel.setSearch('mail');
    expect(panel.getRenderedIdentities()).toEqual(['mail-pack']);
    expect(panel.getPage()).toBe(1);
  });

  it('filter chips narrow (OR within a facet)', async () => {
    const { panel } = mount();
    await panel.whenLoaded();
    panel.toggleFilter('kind', 'entity');
    expect(panel.getRenderedIdentities().sort()).toEqual(['installed-pack', 'sales-pack']);
    panel.toggleFilter('kind', 'workflow');
    expect(panel.getRenderedIdentities().sort()).toEqual(['installed-pack', 'sales-pack', 'wf-pack']);
    panel.toggleFilter('kind', 'entity'); // deselect
    expect(panel.getRenderedIdentities()).toEqual(['wf-pack']);
  });

  it('keeps focus on a facet chip when the filtered view repaints it', async () => {
    const { host, panel, document } = mount();
    await panel.whenLoaded();
    const chip = walk(
      host,
      (el) => el.getAttribute('data-facet') === 'kind'
        && el.getAttribute('data-value') === 'entity',
    )[0]!;
    chip.focus();

    for (const listener of chip.listeners.get('click') ?? []) {
      listener({ stopPropagation: () => {} });
    }

    const replacement = walk(
      host,
      (el) => el.getAttribute('data-facet') === 'kind'
        && el.getAttribute('data-value') === 'entity',
    )[0]!;
    expect(replacement).not.toBe(chip);
    expect(replacement.getAttribute('aria-pressed')).toBe('true');
    expect((document as Document).activeElement).toBe(replacement);
  });

  it('⛔⛔ an INSTALLED card is still a working control in navigate mode', async () => {
    /** The state you reach AFTER a successful install was the one that stopped
     *  working: the installed action rendered as a bare `<span>` with no listener,
     *  so the only affordance on the card was dead and the route into its detail
     *  (grants, uninstall) did not respond. The other two states are buttons and
     *  always worked, which is what made it look like a routing problem.
     *  ⚠ Asserted on the ELEMENT TYPE as well as the click, because the tag is also
     *  what made the badge ~52px against ~36px for its siblings — an inline element
     *  taking the shared padding. A CSS patch would have fixed the height and left
     *  the control dead. */
    const onSelect = vi.fn();
    const { host, panel } = mount({ onSelect });
    await panel.whenLoaded();
    const action = actionEls(host).find(
      (element) => element.getAttribute('data-id') === 'installed-pack',
    )!;
    expect(action.getAttribute('data-state')).toBe('installed');
    expect(action.tagName.toLowerCase(),
      'an installed action must be the same element type as its siblings').toBe('button');
    /** The fake document records listeners rather than dispatching, so the click is
     *  driven the way this file's other click tests do it. */
    for (const listener of action.listeners.get('click') ?? []) {
      listener({ stopPropagation: () => {} });
    }
    expect(onSelect, 'clicking an installed card must open its detail')
      .toHaveBeenCalledWith('installed-pack', action);
  });

  it('uses pointer/Space for preview while Enter and the action open detail', async () => {
    const onSelect = vi.fn();
    const onPreview = vi.fn();
    const { host, panel } = mount({ onSelect, onPreview });
    await panel.whenLoaded();
    const card = cardEls(host).find(
      (element) => element.getAttribute('data-id') === 'mail-pack',
    )!;
    const preventDefault = vi.fn();

    for (const listener of card.listeners.get('click') ?? []) listener({});
    expect(onPreview).toHaveBeenLastCalledWith(
      expect.objectContaining({ slug: 'mail-pack' }),
      card,
    );
    expect(onSelect).not.toHaveBeenCalled();

    for (const listener of card.listeners.get('keydown') ?? []) {
      listener({ key: ' ', target: card, preventDefault });
    }
    expect(onPreview).toHaveBeenCalledTimes(2);
    expect(preventDefault).toHaveBeenCalled();

    for (const listener of card.listeners.get('keydown') ?? []) {
      listener({ key: 'Enter', target: card, preventDefault });
    }
    expect(onSelect).toHaveBeenCalledWith('mail-pack', card);

    panel.clickPreview('mail-pack');
    expect(onPreview).toHaveBeenCalledTimes(3);
  });

  it('⚠ outside navigate mode the installed state stays a resting badge', async () => {
    /** There is no detail to open in the install flow, so it must NOT become a
     *  button that does nothing — the opposite failure. */
    const { host, panel } = mount({});
    await panel.whenLoaded();
    const action = actionEls(host).find(
      (element) => element.getAttribute('data-id') === 'installed-pack',
    )!;
    expect(action.getAttribute('data-state')).toBe('installed');
    expect(action.tagName.toLowerCase()).toBe('span');
  });

  it('keeps focus on the same card through a background catalogue refresh', async () => {
    const { host, panel, document } = mount({ onSelect: vi.fn() });
    await panel.whenLoaded();
    const card = cardEls(host).find(
      (element) => element.getAttribute('data-id') === 'mail-pack',
    )!;
    card.focus();

    await panel.refresh();

    const replacement = cardEls(host).find(
      (element) => element.getAttribute('data-id') === 'mail-pack',
    )!;
    expect(replacement).not.toBe(card);
    expect((document as Document).activeElement).toBe(replacement);
  });

  it('moves focus to the first surviving card when a refresh removes its owner', async () => {
    let refreshedRows = corpus;
    const { host, panel, document } = mount({
      onSelect: vi.fn(),
      fetchCatalog: async () => ({ status: 'ok', rows: refreshedRows }),
    });
    await panel.whenLoaded();
    const removed = cardEls(host).find(
      (element) => element.getAttribute('data-id') === 'mail-pack',
    )!;
    removed.focus();
    refreshedRows = corpus.filter((row) => row.slug !== 'mail-pack');

    await panel.refresh();

    expect(cardEls(host)).not.toContain(removed);
    expect((document as Document).activeElement).toBe(cardEls(host)[0]);
  });

  it('bounds large facet groups and keeps the remainder searchable', async () => {
    const largeCorpus = Array.from({ length: 40 }, (_, idx) =>
      pk({
        slug: `pack-${idx}`,
        name: `Pack ${idx}`,
        kind: `kind-${String(idx).padStart(2, '0')}`,
      }));
    const { host, panel } = mount({
      fetchCatalog: async () => ({ status: 'ok', rows: largeCorpus }),
    });
    await panel.whenLoaded();

    const inline = walk(
      host,
      (el) => el.getAttribute('data-facet') === 'kind'
        && el.getAttribute('data-value') !== null,
    );
    expect(inline).toHaveLength(12);
    const more = walk(
      host,
      (el) => el.getAttribute(DISCOVER_PANEL_FACET_MORE_ATTR) === 'kind',
    )[0];
    expect(more?.textContent).toContain('28');

    for (const listener of more?.listeners.get('click') ?? []) {
      listener({ stopPropagation: () => {} });
    }
    const finder = walk(
      host,
      (el) => el.getAttribute(DISCOVER_PANEL_FACET_SEARCH_ATTR) !== null,
    )[0];
    expect(finder).toBeDefined();
    finder.value = 'kind-39';
    for (const listener of finder.listeners.get('input') ?? []) listener({ target: finder });
    expect(walk(host, (el) => el.getAttribute('data-value') === 'kind-39')).toHaveLength(1);
  });

  it('sort reorders (default downloads desc → name asc)', async () => {
    const { panel } = mount();
    await panel.whenLoaded();
    expect(panel.getRenderedIdentities()).toEqual(['installed-pack', 'sales-pack', 'mail-pack', 'wf-pack']);
    panel.setSort('name');
    expect(panel.getRenderedIdentities()).toEqual(['installed-pack', 'mail-pack', 'sales-pack', 'wf-pack']);
  });

  it('paginates and clamps', async () => {
    const { panel } = mount({ perPage: 2 });
    await panel.whenLoaded();
    expect(panel.getTotalPages()).toBe(2);
    expect(panel.getRenderedIdentities()).toEqual(['installed-pack', 'sales-pack']);
    panel.setPage(2);
    expect(panel.getRenderedIdentities()).toEqual(['mail-pack', 'wf-pack']);
    panel.setPage(99);
    expect(panel.getPage()).toBe(2);
  });

  it('hydrates and reports the complete query for route continuity', async () => {
    const onQueryChange = vi.fn();
    const { panel } = mount({
      initialQuery: {
        search: 'workflow',
        filters: { kind: ['workflow'] },
        sort: 'name',
        page: 1,
        perPage: 24,
      },
      onQueryChange,
    });
    await panel.whenLoaded();
    expect(panel.getRenderedIdentities()).toEqual(['wf-pack']);
    expect(panel.getQuery()).toEqual({
      search: 'workflow',
      filters: { kind: ['workflow'] },
      sort: 'name',
      page: 1,
      perPage: 24,
    });
    panel.setSearch('mail');
    expect(onQueryChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'mail', page: 1 }),
    );
  });

  it('keeps pager focus through repaint and moves off a disabled boundary', async () => {
    const { host, panel, document } = mount({ perPage: 2, onSelect: vi.fn() });
    await panel.whenLoaded();
    const next = walk(
      host,
      (element) => element.getAttribute(DISCOVER_PANEL_PAGE_ATTR) === 'next',
    )[0]!;
    next.focus();
    for (const listener of next.listeners.get('click') ?? []) listener({});

    const prev = walk(
      host,
      (element) => element.getAttribute(DISCOVER_PANEL_PAGE_ATTR) === 'prev',
    )[0]!;
    expect(panel.getPage()).toBe(2);
    expect((document as Document).activeElement).toBe(prev);
  });

  it('installs an available row → runs install.run → badge flips to installed', async () => {
    const { panel, install, upgrade } = mount();
    await panel.whenLoaded();
    await panel.clickInstall('mail-pack');
    expect(install.run).toHaveBeenCalledTimes(1);
    expect(upgrade.run).not.toHaveBeenCalled();
    expect(panel.getInstallState('mail-pack')).toBe('installed');
    expect(panel.getUpdateCount()).toBe(1); // unchanged
  });

  it('updates an outdated row → runs upgrade.run → resolves to installed', async () => {
    const { panel, install, upgrade } = mount();
    await panel.whenLoaded();
    await panel.clickInstall('sales-pack');
    expect(upgrade.run).toHaveBeenCalledTimes(1);
    expect(install.run).not.toHaveBeenCalled();
    expect(panel.getInstallState('sales-pack')).toBe('installed');
    expect(panel.getUpdateCount()).toBe(0);
  });

  it('falls back to install.run for an update when no upgrade runner is given', async () => {
    const { panel, install } = mount({ upgrade: undefined });
    await panel.whenLoaded();
    await panel.clickInstall('sales-pack');
    expect(install.run).toHaveBeenCalledTimes(1);
    expect(panel.getInstallState('sales-pack')).toBe('installed');
  });

  it('a handed-off install does NOT optimistically flip (waits for reconcile)', async () => {
    const install = { label: 'Install', run: vi.fn(async () => ({ ok: true, handedOff: true })) };
    const { panel } = mount({ install });
    await panel.whenLoaded();
    await panel.clickInstall('mail-pack');
    expect(install.run).toHaveBeenCalledTimes(1);
    // Still available — the consent flow hasn't confirmed; only a later
    // setInstalled (from the broadcast re-list) would flip it.
    expect(panel.getInstallState('mail-pack')).toBe('available');
    panel.setInstalled((slug) => (slug === 'mail-pack' ? 3 : null));
    expect(panel.getInstallState('mail-pack')).toBe('installed');
  });

  it('keeps a handed-off Install action focused, operable, and single-flight', async () => {
    let release: (value: { ok: true; handedOff: true }) => void = () => {};
    const gate = new Promise<{ ok: true; handedOff: true }>((resolve) => {
      release = resolve;
    });
    const install = { label: 'Install', run: vi.fn(() => gate) };
    const { host, panel, document } = mount({ install });
    await panel.whenLoaded();
    const original = actionEls(host).find(
      (action) => action.getAttribute('data-id') === 'mail-pack',
    )!;
    original.focus();

    const pending = panel.clickInstall('mail-pack');
    const busy = actionEls(host).find(
      (action) => action.getAttribute('data-id') === 'mail-pack',
    )!;
    expect(busy).not.toBe(original);
    expect(busy.disabled).not.toBe(true);
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.textContent).toBe('Installing…');
    expect(document.activeElement).toBe(busy);

    await panel.clickInstall('mail-pack');
    expect(install.run).toHaveBeenCalledTimes(1);
    release({ ok: true, handedOff: true });
    await pending;

    const ready = actionEls(host).find(
      (action) => action.getAttribute('data-id') === 'mail-pack',
    )!;
    expect(ready).not.toBe(busy);
    expect(ready.getAttribute('aria-disabled')).toBeNull();
    expect(ready.getAttribute('aria-busy')).toBeNull();
    expect(document.activeElement).toBe(ready);
    expect(panel.focusAction('mail-pack')).toBe(true);

    panel.setInstalled((slug) => (slug === 'mail-pack' ? 3 : null));
    const receipt = cardEls(host).find(
      (card) => card.getAttribute('data-id') === 'mail-pack',
    )!;
    expect(receipt.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(receipt);
  });

  // Finding out what a row needs is not installing it: the pack's dialog, which asks first, can still be to come.
  it.each([
    ['mail-pack', 'Installing…'],
    ['sales-pack', 'Updating…'],
  ])('%s says "Checking…" while its install only checks, else "%s"', async (id, busy) => {
    let checking: (active: boolean) => void = () => {};
    let done: () => void = () => {};
    const run = (_row: unknown, says: typeof checking) => {
      checking = says;
      return new Promise<{ ok: boolean }>((resolve) => { done = () => resolve({ ok: true }); });
    };
    const { host, panel } = mount({ install: { label: 'Install', run }, upgrade: undefined });
    await panel.whenLoaded();
    const said = () => actionEls(host).find((action) => action.getAttribute('data-id') === id)!.textContent;
    const running = panel.clickInstall(id);
    expect(said()).toBe(busy);
    checking(true);
    expect(said()).toBe('Checking…');
    checking(false);
    expect(said()).toBe(busy);
    checking(true);
    done();
    await running;
    expect(panel.getInstallState(id)).toBe('installed');
    panel.setInstalled(() => null);
    const again = panel.clickInstall(id);
    expect(said()).toBe('Installing…');
    done();
    await again;
  });

  it('a failed install surfaces the message + leaves state unchanged', async () => {
    const install = { label: 'Install', run: vi.fn(async () => ({ ok: false, message: 'nope' })) };
    const { panel } = mount({ install });
    await panel.whenLoaded();
    await panel.clickInstall('mail-pack');
    expect(panel.getInstallState('mail-pack')).toBe('available');
    expect(panel.getError()).toBeNull(); // load error, not install error
  });

  it('setInstalled reconciles install-state without a re-fetch', async () => {
    const { panel } = mount();
    await panel.whenLoaded();
    expect(panel.getInstallState('mail-pack')).toBe('available');
    panel.setInstalled((slug) => (slug === 'mail-pack' ? 3 : null));
    expect(panel.getInstallState('mail-pack')).toBe('installed');
    expect(panel.getInstallState('sales-pack')).toBe('available'); // now unknown → available
  });

  it('error state when the fetch fails', async () => {
    const { panel } = mount({
      fetchCatalog: async () => ({ status: 'error', message: 'offline' }),
    });
    await panel.whenLoaded();
    expect(panel.getState()).toBe('error');
    expect(panel.getError()).toBe('offline');
    expect(panel.getTotal()).toBe(0);
  });

  it('empty state when the corpus is empty', async () => {
    const { panel } = mount({ fetchCatalog: async () => ({ status: 'ok', rows: [] }) });
    await panel.whenLoaded();
    expect(panel.getState()).toBe('empty');
  });

  it('a background refresh swaps in new rows (ok) and keeps last-good on failure', async () => {
    let call = 0;
    const { panel } = mount({
      fetchCatalog: async () => {
        call += 1;
        if (call === 1) return { status: 'ok', rows: corpus };
        if (call === 2) return { status: 'ok', rows: corpus.slice(0, 2) };
        return { status: 'error', message: 'offline' };
      },
    });
    await panel.whenLoaded();
    expect(panel.getTotal()).toBe(4);
    await panel.refresh(); // ok → swap
    expect(panel.getState()).toBe('ready');
    expect(panel.getTotal()).toBe(2);
    await panel.refresh(); // error → keep last-good, no error blanking
    expect(panel.getState()).toBe('ready');
    expect(panel.getTotal()).toBe(2);
    expect(panel.getError()).toBeNull();
  });

  it('drops a stale load that resolves after a newer one (generation guard)', async () => {
    const gates: Array<(v: unknown) => void> = [];
    const { panel } = mount({
      fetchCatalog: () => new Promise((res) => gates.push(res as (v: unknown) => void)),
    });
    // load #1 (mount) in flight → gates[0]; kick a superseding refresh → gates[1].
    const p2 = panel.refresh();
    // Resolve the NEWER load first (2 rows), then the STALE one (4 rows).
    gates[1]({ status: 'ok', rows: corpus.slice(0, 2) });
    await p2;
    expect(panel.getTotal()).toBe(2);
    gates[0]({ status: 'ok', rows: corpus });
    await Promise.resolve();
    await Promise.resolve();
    expect(panel.getTotal()).toBe(2); // stale result ignored, not clobbered to 4
  });

  it('dispose removes the panel from its host', async () => {
    const { host, panel } = mount();
    await panel.whenLoaded();
    expect(host.children.length).toBe(1);
    panel.dispose();
    expect(host.children.length).toBe(0);
  });
});
