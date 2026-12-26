/** Discover — [Installed | Discover] tab shell + recipe-discovery config. */

import { describe, expect, it, vi } from 'vitest';

import {
  DISCOVERY_SURFACE_DISCOVER_ATTR,
  DISCOVERY_SURFACE_INSTALLED_ATTR,
  mountDiscoverySurface,
} from '../discover/discovery-surface.js';
import {
  mountRecipeDiscovery,
  recipeBadges,
  recipeMeta,
  recipeSpec,
} from '../discover/recipe-discovery.js';
import { DISCOVER_PANEL_STATUS_ATTR } from '../discover/discover-panel.js';
import { INSTALL_CONNECT_PICKER_STYLES } from '../settings/install-connect-picker.js';
import { withPacksFirst } from '../discover/packs-first.js';
import { PACK_INSTALL_OFFER_REF_ATTR } from '../shell/pack-install-offer.js';
import type { CatalogPackRow, CatalogRecipeRow } from '../discover/catalog-client.js';
import type { InstallPreview } from '../settings/packs-install-dialog.js';
import { RpcError, type BulkPackManifest, type OpKind, type PackContentRef, type RiskTier } from '@recued/contracts';

// ── manifest builders — a pack as the marketplace has it. `packs.list` sends none. ──
const mkManifest = (over: Partial<BulkPackManifest> = {}): BulkPackManifest => ({
  manifest_version: 2,
  slug: 'p',
  publisher: 'recued-core',
  name: 'P',
  description: '',
  version: 1,
  recipes: [],
  requires: [],
  tags: [],
  ...over,
});

/** A pack whose by-value composition binds a single `connection`-kind op at
 *  the given risk — so `installGrantModelFromManifest` yields a non-null model
 *  and the co-install row renders the {Access × Scope} picker. */
const connManifest = (
  slug: string,
  opRisk: RiskTier = 'read',
  kind: OpKind = 'connection',
): BulkPackManifest => {
  const content: PackContentRef = {
    type: 'composition',
    composition: {
      schema_version: 1,
      slug: `${slug}-composition`,
      ingredients: [{ slug: 'vendor', kind, connection: { connection: slug } }],
      operations: [
        { op: `${slug}.op`, ingredient: 'vendor', risk: opRisk, approval: opRisk === 'read' ? 'never' : 'ask', bind: {} },
      ],
    },
  } as PackContentRef;
  return mkManifest({ slug, service_kind: 'entity_platform', contents: [content] });
};

// ── fake DOM (with a head for the once-injected styles) ─────────────
const makeEl = (tag: string) => {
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
    querySelector: (_sel: string) => null,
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
    removeEventListener: () => {},
    remove: () => {
      if (el.parent) el.parent.removeChild(el);
    },
    click: () => {
      for (const fn of listeners.get('click') ?? []) fn({ stopPropagation() {} });
    },
    focus: () => {},
    keydown: (key: string) => {
      for (const fn of listeners.get('keydown') ?? []) {
        fn({ key, preventDefault() {} });
      }
    },
  };
  return el;
};
const fakeDoc = () => {
  const head = makeEl('head');
  return { head, createElement: (tag: string) => makeEl(tag) } as unknown as Document;
};
const findTab = (host: any, tab: string): any =>
  ((): any => {
    const out: any[] = [];
    const walk = (e: any) => {
      if (e.getAttribute?.('data-recued-discovery-tab') === tab) out.push(e);
      for (const c of e.children ?? []) walk(c);
    };
    walk(host);
    return out[0];
  })();

describe('mountDiscoverySurface', () => {
  const setup = (initialTab?: 'installed' | 'discover') => {
    const root = makeEl('div');
    const installedMount = { dispose: vi.fn() };
    const discoverMount = { dispose: vi.fn() };
    const mountInstalled = vi.fn(() => installedMount);
    const mountDiscover = vi.fn(() => discoverMount);
    const onReactivate = vi.fn();
    const surface = mountDiscoverySurface({
      root: root as unknown as HTMLElement,
      document: fakeDoc(),
      idPrefix: 'recued-recipes-library',
      tabListLabel: 'Recipe library sections',
      mountInstalled,
      mountDiscover,
      onReactivate,
      ...(initialTab !== undefined ? { initialTab } : {}),
    });
    return { root, surface, installedMount, discoverMount, mountInstalled, mountDiscover, onReactivate };
  };

  it('mounts Installed immediately and defers Discover until first activation', () => {
    const { surface, mountInstalled, mountDiscover } = setup();
    expect(mountInstalled).toHaveBeenCalledTimes(1);
    expect(mountDiscover).not.toHaveBeenCalled();
    expect(surface.activeTab()).toBe('installed');
    surface.showTab('discover');
    expect(mountDiscover).toHaveBeenCalledTimes(1);
    expect(surface.activeTab()).toBe('discover');
  });

  it('names the tab group and ties each tab to its panel', () => {
    const { root } = setup();
    const host = root.children[0];
    const tabBar = host.children[0];
    const installed = findTab(root, 'installed');
    const discover = findTab(root, 'discover');
    const installedPane = host.children.find(
      (child: any) => child.getAttribute(DISCOVERY_SURFACE_INSTALLED_ATTR) !== null,
    );
    const discoverPane = host.children.find(
      (child: any) => child.getAttribute(DISCOVERY_SURFACE_DISCOVER_ATTR) !== null,
    );

    expect(tabBar.getAttribute('role')).toBe('tablist');
    expect(tabBar.getAttribute('aria-label')).toBe('Recipe library sections');
    expect(tabBar.getAttribute('aria-orientation')).toBe('horizontal');
    expect(installed.getAttribute('aria-controls')).toBe(
      'recued-recipes-library-installed-panel',
    );
    expect(discover.getAttribute('aria-controls')).toBe(
      'recued-recipes-library-discover-panel',
    );
    expect(installedPane.getAttribute('role')).toBe('tabpanel');
    expect(installedPane.getAttribute('aria-labelledby')).toBe(
      'recued-recipes-library-installed-tab',
    );
    expect(discoverPane.getAttribute('role')).toBe('tabpanel');
    expect(discoverPane.getAttribute('aria-labelledby')).toBe(
      'recued-recipes-library-discover-tab',
    );
  });

  it('mounts Discover only once across repeat switches', () => {
    const { surface, mountDiscover } = setup();
    surface.showTab('discover');
    surface.showTab('installed');
    surface.showTab('discover');
    expect(mountDiscover).toHaveBeenCalledTimes(1);
  });

  it('honours an initial Discover tab', () => {
    const { surface, mountDiscover } = setup('discover');
    expect(mountDiscover).toHaveBeenCalledTimes(1);
    expect(surface.activeTab()).toBe('discover');
  });

  it('toggles pane visibility', () => {
    const { root, surface } = setup();
    const installedPane = root.children[0].children.find(
      (c: any) => c.getAttribute('data-recued-discovery-installed') !== null,
    );
    const discoverPane = root.children[0].children.find(
      (c: any) => c.getAttribute('data-recued-discovery-discover') !== null,
    );
    expect(installedPane.hidden).toBe(false);
    expect(discoverPane.hidden).toBe(true);
    surface.showTab('discover');
    expect(installedPane.hidden).toBe(true);
    expect(discoverPane.hidden).toBe(false);
  });

  it('a tab click switches', () => {
    const { root, surface } = setup();
    findTab(root, 'discover').click();
    expect(surface.activeTab()).toBe('discover');
  });

  it('uses one tab stop and activates adjacent tabs with arrow keys', () => {
    const { root, surface } = setup();
    const installed = findTab(root, 'installed');
    const discover = findTab(root, 'discover');
    expect(installed.tabIndex).toBe(0);
    expect(discover.tabIndex).toBe(-1);

    installed.keydown('ArrowRight');
    expect(surface.activeTab()).toBe('discover');
    expect(installed.tabIndex).toBe(-1);
    expect(discover.tabIndex).toBe(0);

    discover.keydown('ArrowLeft');
    expect(surface.activeTab()).toBe('installed');
    expect(installed.tabIndex).toBe(0);
    expect(discover.tabIndex).toBe(-1);
  });

  it('fires onReactivate on a RE-visit to an already-mounted pane, not first mount', () => {
    const { surface, onReactivate } = setup();
    surface.showTab('discover'); // first open = mount, not a reactivation
    expect(onReactivate).not.toHaveBeenCalled();
    surface.showTab('installed'); // installed was mounted at construction → reactivate
    expect(onReactivate).toHaveBeenLastCalledWith('installed');
    surface.showTab('discover'); // second open of the now-mounted discover → reactivate
    expect(onReactivate).toHaveBeenLastCalledWith('discover');
    expect(onReactivate).toHaveBeenCalledTimes(2);
  });

  it('does not fire onReactivate when clicking the already-active tab', () => {
    const { surface, onReactivate } = setup();
    surface.showTab('installed'); // already active (default) → no change, no reactivate
    expect(onReactivate).not.toHaveBeenCalled();
  });

  it('forwards installed-route in-flight ownership through the tab shell', () => {
    const root = makeEl('div');
    let pending = true;
    const surface = mountDiscoverySurface({
      root: root as unknown as HTMLElement,
      document: fakeDoc(),
      idPrefix: 'recued-recipes-library',
      tabListLabel: 'Recipe library sections',
      mountInstalled: () => ({
        dispose: vi.fn(),
        hasInFlightWork: () => pending,
        inFlightWorkPrompt: () =>
          pending ? 'A recipe action is still in progress.' : null,
      }),
      mountDiscover: () => ({ dispose: vi.fn() }),
    });

    expect(surface.hasInFlightWork()).toBe(true);
    expect(surface.inFlightWorkPrompt()).toBe(
      'A recipe action is still in progress.',
    );
    pending = false;
    expect(surface.hasInFlightWork()).toBe(false);
    expect(surface.inFlightWorkPrompt()).toBeNull();
    surface.dispose();
  });

  it('forwards installed-route unsaved ownership through the tab shell', () => {
    const root = makeEl('div');
    let dirty = true;
    const surface = mountDiscoverySurface({
      root: root as unknown as HTMLElement,
      document: fakeDoc(),
      idPrefix: 'recued-recipes-library',
      tabListLabel: 'Recipe library sections',
      mountInstalled: () => ({
        dispose: vi.fn(),
        hasUnsavedChanges: () => dirty,
        unsavedChangesPrompt: () =>
          dirty ? 'This recipe result has unsaved table changes.' : null,
      }),
      mountDiscover: () => ({ dispose: vi.fn() }),
    });

    expect(surface.hasUnsavedChanges()).toBe(true);
    expect(surface.unsavedChangesPrompt()).toBe(
      'This recipe result has unsaved table changes.',
    );
    dirty = false;
    expect(surface.hasUnsavedChanges()).toBe(false);
    expect(surface.unsavedChangesPrompt()).toBeNull();
    surface.dispose();
  });

  it('dispose tears down both mounted children', () => {
    const { surface, installedMount, discoverMount } = setup();
    surface.showTab('discover');
    surface.dispose();
    expect(installedMount.dispose).toHaveBeenCalledTimes(1);
    expect(discoverMount.dispose).toHaveBeenCalledTimes(1);
  });

  it('dispose without opening Discover only tears down Installed', () => {
    const { surface, installedMount, discoverMount } = setup();
    surface.dispose();
    expect(installedMount.dispose).toHaveBeenCalledTimes(1);
    expect(discoverMount.dispose).not.toHaveBeenCalled();
  });
});

// ── recipe-discovery config ─────────────────────────────────────────
const rr = (over: Partial<CatalogRecipeRow>): CatalogRecipeRow => ({
  recipe_id: 'r',
  publisher_id: 'recued-core',
  name: 'R',
  description: 'd',
  type: 'action',
  version: 1,
  platforms: [],
  tags: [],
  download_count: 0,
  rating_avg: 0,
  rating_count: 0,
  created_at: '2026-01-01',
  depends_on: [],
  ...over,
});

const pr = (over: Partial<CatalogPackRow>): CatalogPackRow => ({
  slug: 'workflow-pack',
  publisher_id: 'recued-core',
  name: 'Workflow Pack',
  description: 'd',
  version: 1,
  pack_kind: 'app_pack',
  tags: [],
  download_count: 0,
  item_count: 0,
  recipe_refs: [],
  created_at: '2026-01-01',
  ...over,
});

describe('recipe-discovery config', () => {
  it('spec searches across name/description/tags/platforms/publisher', () => {
    const row = rr({ name: 'Deal', tags: ['crm'], platforms: ['hubspot'] });
    const text = recipeSpec.searchableText(row);
    expect(text).toContain('Deal');
    expect(text).toContain('crm');
    expect(text).toContain('hubspot');
    expect(text).toContain('recued-core');
  });
  it('badges: certified (accent) + platforms (muted, capped at 3); no dead type badge', () => {
    const b = recipeBadges(rr({ publisher_certified: true, type: 'action', platforms: ['a', 'b', 'c', 'd'] }));
    expect(b[0]).toMatchObject({ label: '✓ Certified', tone: 'accent' });
    // The `type` column was dropped in migration 002, so `r.type` is always ''
    // in the catalog — the badge (and its facet) were removed as dead. Even a
    // row carrying a stray `type` must not render one.
    expect(b.some((x) => x.label === 'action')).toBe(false);
    // certified is the ONLY accent; the 4 platforms are capped to 3 muted badges.
    expect(b.filter((x) => x.tone === 'accent')).toHaveLength(1);
    expect(b.filter((x) => x.label === 'a' || x.label === 'b' || x.label === 'c')).toHaveLength(3);
    expect(b.some((x) => x.label === 'd')).toBe(false);
  });
  it('meta shows publisher · installs · rating (rating only when rated)', () => {
    expect(recipeMeta(rr({ publisher_id: 'p', download_count: 1 }))).toBe('p · 1 install');
    expect(recipeMeta(rr({ publisher_id: 'p', download_count: 5, rating_avg: 4.5, rating_count: 8 }))).toBe(
      'p · 5 installs · ★ 4.5 (8)',
    );
  });
  it('omits the installs chip entirely at 0 — never renders "0 installs"', () => {
    // `download_count` has no writer, so every real row is 0. The chip must be
    // ABSENT, not zero-valued: a rendered "0 installs" is a popularity claim
    // with nothing behind it. Asserted on the whole string so a reappearing
    // chip cannot hide in a substring match.
    expect(recipeMeta(rr({ publisher_id: 'p', download_count: 0 }))).toBe('p');
    expect(recipeMeta(rr({ publisher_id: 'p', download_count: 0, rating_avg: 4.5, rating_count: 8 }))).toBe(
      'p · ★ 4.5 (8)',
    );
  });

  it('installs a recipe by slug → runs installBySlug → re-lists → badge installed', async () => {
    const host = makeEl('div');
    const installBySlug = vi.fn(async (slug: string) => ({
      result: { ok: true as const, recipe_id: slug, version: 2 },
    }));
    let installedRows: Array<{ recipe_id: string; version: number }> = [];
    const listInstalled = vi.fn(async () => ({ recipes: installedRows }));
    const { panel, dispose } = mountRecipeDiscovery({
      host: host as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      listInstalled,
      fetchCatalog: async () => ({
        status: 'ok',
        rows: [rr({ recipe_id: 'deal-risk', version: 2 })],
      }),
    });
    await panel.whenLoaded();
    // initial refreshInstalled resolved (empty) → available.
    await Promise.resolve();
    expect(panel.getInstallState('deal-risk')).toBe('available');
    // Simulate the server now reporting it installed after our install call.
    installedRows = [{ recipe_id: 'deal-risk', version: 2 }];
    await panel.clickInstall('deal-risk');
    // install ran + a re-list was triggered.
    expect(installBySlug).toHaveBeenCalledWith('deal-risk');
    await Promise.resolve();
    await Promise.resolve();
    expect(panel.getInstallState('deal-risk')).toBe('installed');
    dispose();
  });

  // D-410 ruling 17 — Cancel at the warning of what the recipe would let an AI automation's records start ends the
  // install as the caller's own abort, before it is sent: nothing was installed, and nothing failed.
  it('a recipe install cancelled at the warning says nothing and leaves the card as it was; Install then installs', async () => {
    const host = makeEl('div');
    const statusText = (): string => {
      const found: any[] = [];
      const walk = (el: any): void => {
        for (const child of el.children) {
          if (child.getAttribute(DISCOVER_PANEL_STATUS_ATTR) !== null) found.push(child);
          walk(child);
        }
      };
      walk(host);
      return found[0].children.map((child: any) => child.textContent).join('');
    };
    const answers: Array<'fail' | 'cancel' | 'install'> = ['fail', 'cancel', 'install'];
    const installBySlug = vi.fn(async (slug: string) => {
      const answer = answers.shift();
      if (answer === 'cancel') throw new RpcError('aborted', 'Nothing was changed.', undefined, 'recipe.installBySlug');
      return answer === 'fail'
        ? { result: { ok: false as const, failure: { code: 'fetch_error', message: 'The marketplace is down.' } } }
        : { result: { ok: true as const, recipe_id: slug, version: 2 } };
    });
    let installedRows: Array<{ recipe_id: string; version: number }> = [];
    const listInstalled = vi.fn(async () => ({ recipes: installedRows }));
    const { panel, dispose } = mountRecipeDiscovery({
      host: host as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      listInstalled,
      fetchCatalog: async () => ({ status: 'ok', rows: [rr({ recipe_id: 'deal-risk', version: 2 })] }),
    });
    await panel.whenLoaded();
    await Promise.resolve();
    // A failure is said, once the list has repainted.
    await panel.clickInstall('deal-risk');
    expect(statusText()).toBe('The marketplace is down.');
    const listed = listInstalled.mock.calls.length;
    // Cancelled: no failure, only the list's own line; the card is as it was, and nothing is listed again.
    await panel.clickInstall('deal-risk');
    expect(installBySlug).toHaveBeenCalledTimes(2);
    expect(statusText()).toBe('');
    expect(panel.getInstallState('deal-risk')).toBe('available');
    await Promise.resolve();
    expect(listInstalled.mock.calls.length).toBe(listed);
    // Install again: it installs.
    installedRows = [{ recipe_id: 'deal-risk', version: 2 }];
    await panel.clickInstall('deal-risk');
    expect(installBySlug).toHaveBeenCalledTimes(3);
    await Promise.resolve();
    await Promise.resolve();
    expect(panel.getInstallState('deal-risk')).toBe('installed');
    dispose();
  });

  it('hands the directly named recipe_bundle pack to the existing detail flow', async () => {
    const bundle = 'recued-core/task-closure';
    const rows = [
      rr({ recipe_id: 'create-task', recipe_bundle: bundle }),
      rr({ recipe_id: 'watch-task', recipe_bundle: bundle }),
      rr({ recipe_id: 'review-task', recipe_bundle: bundle }),
    ];
    const installBySlug = vi.fn(async (slug: string) => ({
      result: { ok: true as const, recipe_id: slug, version: 1 },
    }));
    const openPack = vi.fn();
    const mount = mountRecipeDiscovery({
      host: makeEl('div') as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      listInstalled: async () => ({ recipes: [] }),
      fetchCatalog: async () => ({ status: 'ok', rows }),
      fetchPackCatalog: async () => ({
        status: 'ok',
        rows: [pr({
          slug: 'task-closure',
          recipe_refs: rows.map((row) => ({ slug: row.recipe_id, version: row.version })),
        })],
      }),
      openPack,
    });
    await mount.panel.whenLoaded();
    await mount.panel.clickInstall('watch-task');

    expect(openPack).toHaveBeenCalledWith('task-closure');
    expect(installBySlug).not.toHaveBeenCalled();
    // Handoff is not an optimistic install; the pack broadcast reconciles it.
    expect(mount.panel.getInstallState('watch-task')).toBe('available');
    mount.dispose();
  });

  /** The meta catalog no longer carries `recipe_refs` — pack MEMBERSHIP belongs
   *  to the per-pack install artifact, and carrying it in the meta was the only
   *  reason that catalog's server-side read had to touch all 927 manifests.
   *
   *  ⚠ The test above injects rows that ALREADY have refs, so it exercises the
   *  fast path and would keep passing with this fetch broken. These cover the
   *  shape the wire actually delivers now: `recipe_refs: []`. */
  const withCarrierFetch = (manifest: unknown, status = 200) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation((async (url: string) =>
      new Response(JSON.stringify(manifest), { status: String(url).includes('/packs/') ? status : 404 })) as never);

  it('tops the carrier up from /packs/<slug>.json when the meta carries no refs', async () => {
    const bundle = 'recued-core/task-closure';
    const rows = [
      rr({ recipe_id: 'create-task', recipe_bundle: bundle }),
      rr({ recipe_id: 'watch-task', recipe_bundle: bundle }),
    ];
    const openPack = vi.fn();
    const spy = withCarrierFetch({
      slug: 'task-closure', publisher: 'recued-core',
      recipes: rows.map((r) => ({ slug: r.recipe_id, version: r.version })),
    });
    try {
      const mount = mountRecipeDiscovery({
        host: makeEl('div') as unknown as HTMLElement,
        document: fakeDoc(),
        installBySlug: vi.fn(async (slug: string) => ({ result: { ok: true as const, recipe_id: slug, version: 1 } })),
        listInstalled: async () => ({ recipes: [] }),
        fetchCatalog: async () => ({ status: 'ok', rows }),
        // The wire shape after the drop: identity, no membership.
        fetchPackCatalog: async () => ({ status: 'ok', rows: [pr({ slug: 'task-closure', recipe_refs: [] })] }),
        openPack,
      });
      await mount.panel.whenLoaded();
      await mount.panel.clickInstall('watch-task');
      expect(openPack).toHaveBeenCalledWith('task-closure');
      mount.dispose();
    } finally { spy.mockRestore(); }
  });

  it('fails CLOSED when the per-pack artifact is unreachable', async () => {
    // No refs from the meta and none from the artifact ⇒ the pack cannot be
    // shown to contain the recipe, so the handoff must not happen — and it must
    // NOT silently degrade into installing the one recipe.
    const bundle = 'recued-core/task-closure';
    const rows = [rr({ recipe_id: 'watch-task', recipe_bundle: bundle })];
    const openPack = vi.fn();
    const installBySlug = vi.fn(async (slug: string) => ({ result: { ok: true as const, recipe_id: slug, version: 1 } }));
    const spy = withCarrierFetch({ error: 'nope' }, 503);
    try {
      const mount = mountRecipeDiscovery({
        host: makeEl('div') as unknown as HTMLElement,
        document: fakeDoc(),
        installBySlug,
        listInstalled: async () => ({ recipes: [] }),
        fetchCatalog: async () => ({ status: 'ok', rows }),
        fetchPackCatalog: async () => ({ status: 'ok', rows: [pr({ slug: 'task-closure', recipe_refs: [] })] }),
        openPack,
      });
      await mount.panel.whenLoaded();
      await mount.panel.clickInstall('watch-task');
      expect(openPack).not.toHaveBeenCalled();
      expect(installBySlug).not.toHaveBeenCalled();
      mount.dispose();
    } finally { spy.mockRestore(); }
  });

  it('fails a missing bundle identity closed without single-recipe install', async () => {
    const bundle = 'recued-core/task-closure';
    const rows = [
      rr({ recipe_id: 'create-task', recipe_bundle: bundle }),
      rr({ recipe_id: 'watch-task', recipe_bundle: bundle }),
    ];
    const refs = rows.map((row) => ({ slug: row.recipe_id, version: row.version }));
    const installBySlug = vi.fn(async (slug: string) => ({
      result: { ok: true as const, recipe_id: slug, version: 1 },
    }));
    const openPack = vi.fn();
    const mount = mountRecipeDiscovery({
      host: makeEl('div') as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      listInstalled: async () => ({ recipes: [] }),
      fetchCatalog: async () => ({ status: 'ok', rows }),
      fetchPackCatalog: async () => ({
        status: 'ok',
        rows: [pr({ slug: 'some-other-pack', recipe_refs: refs })],
      }),
      openPack,
    });
    await mount.panel.whenLoaded();
    await mount.panel.clickInstall('watch-task');

    expect(openPack).not.toHaveBeenCalled();
    expect(installBySlug).not.toHaveBeenCalled();
    expect(mount.panel.getInstallState('watch-task')).toBe('available');
    mount.dispose();
  });

  it('routes a marketplace recipe install intent through its bundled pack', async () => {
    const bundle = 'recued-core/task-closure';
    const rows = [
      rr({ recipe_id: 'create-task', recipe_bundle: bundle }),
      rr({ recipe_id: 'watch-task', recipe_bundle: bundle }),
    ];
    const installBySlug = vi.fn(async (slug: string) => ({
      result: { ok: true as const, recipe_id: slug, version: 1 },
    }));
    const openPack = vi.fn();
    const mount = mountRecipeDiscovery({
      host: makeEl('div') as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      listInstalled: async () => ({ recipes: [] }),
      fetchCatalog: async () => ({ status: 'ok', rows }),
      fetchPackCatalog: async () => ({
        status: 'ok',
        rows: [pr({
          slug: 'task-closure',
          recipe_refs: rows.map((row) => ({ slug: row.recipe_id, version: row.version })),
        })],
      }),
      openPack,
      initialInstallRecipeId: 'watch-task',
    });
    await mount.panel.whenLoaded();
    await vi.waitFor(() => expect(openPack).toHaveBeenCalledWith('task-closure'));

    expect(openPack).toHaveBeenCalledTimes(1);
    expect(installBySlug).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('joins installed versions from recipe.list → update when catalog is newer', async () => {
    const host = makeEl('div');
    const { panel } = mountRecipeDiscovery({
      host: host as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug: vi.fn(async () => ({ result: { ok: true as const, recipe_id: 'x', version: 1 } })),
      listInstalled: vi.fn(async () => ({ recipes: [{ recipe_id: 'old', version: 1 }] })),
      fetchCatalog: async () => ({ status: 'ok', rows: [rr({ recipe_id: 'old', version: 3 })] }),
    });
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    expect(panel.getInstallState('old')).toBe('update');
    expect(panel.getUpdateCount()).toBe(1);
  });
});

const allOf = (el: any): any[] => [el, ...el.children.flatMap(allOf)];
const textOf = (el: any): string => allOf(el).map((one) => one.textContent ?? '').join(' ');

/** `recipe.installBySlug` as the app sends it: with packs to bring in, after them. `answer`: the server's. */
const sending = (answer: (slug: string) => unknown = (slug) => ({ result: { ok: true, recipe_id: slug, version: 2 } })) =>
  vi.fn(async (slug: string, bringInPacks?: () => Promise<boolean>) => {
    const server = { call: async (method: string, args: { slug: string }): Promise<any> =>
      (method === 'recipe.install_preview' ? {} : answer(args.slug)) };
    return (bringInPacks === undefined ? server : withPacksFirst(server, bringInPacks)).call('recipe.installBySlug', { slug });
  });

/** What the server answers when an installed pack has the recipe and its new version comes with the pack. */
const inAPack = (over: { pack_slug?: string } = { pack_slug: 'hubspot' }) => sending(() => ({
  result: { ok: false, failure: { code: 'bundle_pack_required', message: 'It is part of an installed pack.', ...over } },
}));

describe('recipe-discovery — a recipe an installed pack has', () => {
  const update = async (installBySlug: ReturnType<typeof inAPack>) => {
    const openPack = vi.fn();
    const host = makeEl('div');
    const { panel } = mountRecipeDiscovery({
      host: host as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      openPack,
      listInstalled: async () => ({ recipes: [{ recipe_id: 'deal-risk', version: 1 }] }),
      fetchCatalog: async () => ({ status: 'ok', rows: [rr({ recipe_id: 'deal-risk', version: 2 })] }),
    });
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    expect(panel.getInstallState('deal-risk')).toBe('update');
    await panel.clickInstall('deal-risk');
    return { panel, openPack, text: textOf(host) };
  };

  it('its Update opens the pack, which brings the new version; the card still offers it', async () => {
    const { panel, openPack, text } = await update(inAPack());
    expect(openPack.mock.calls).toEqual([['hubspot']]);
    expect(text).not.toContain('It is part of an installed pack.');
    expect(panel.getInstallState('deal-risk')).toBe('update');
  });

  it('says why when the answer names no pack to open', async () => {
    const { openPack, text } = await update(inAPack({}));
    expect(openPack).not.toHaveBeenCalled();
    expect(text).toContain('It is part of an installed pack.');
  });
});

describe('recipe-discovery deps flow', () => {
  const nothingToChoose: InstallPreview = { resolved: true, will_enable: [], hidden_count: 0 };
  /** The server's preview of the marketplace's pack of that name. */
  const previewOf = (over: Partial<BulkPackManifest> = {}) => async (slug: string) =>
    ({ ...nothingToChoose, manifest: mkManifest({ slug, publisher: 'recued-core', requires: ['install_bulk_pack'], ...over }) });
  const mountDeps = (dependsOn: string[] = ['recued-core.salesforce'], over: Record<string, unknown> = {}) => {
    const host = makeEl('div');
    const installPack = vi.fn(async () => ({ result: { ok: true } }));
    const installBySlug = sending();
    let installedRows: Array<{ recipe_id: string; version: number }> = [];
    const listInstalled = vi.fn(async () => ({ recipes: installedRows }));
    const setInstalledRows = (rows: typeof installedRows) => { installedRows = rows; };
    const mount = mountRecipeDiscovery({
      host: host as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      listInstalled,
      listPacks: async () => ({
        packs: [
          { slug: 'salesforce', publisher: 'recued-core', name: 'Salesforce', installed: false, service_kind: 'entity_platform' },
          { slug: 'hubspot', publisher: 'recued-core', name: 'HubSpot', installed: true, service_kind: 'entity_platform' },
        ],
      }),
      installPack,
      previewPack: previewOf(),
      fetchCatalog: async () => ({ status: 'ok', rows: [rr({ recipe_id: 'deal-risk', version: 2, depends_on: dependsOn })] }),
      ...over,
    });
    return { ...mount, host, installPack, installBySlug, setInstalledRows };
  };

  it('a recipe with a MISSING dep opens the consent dialog (does not one-click)', async () => {
    const { panel, dialog, installBySlug } = mountDeps();
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    expect(dialog).not.toBeNull();
    await panel.clickInstall('deal-risk');
    expect(dialog!.isOpen()).toBe(true);
    expect(dialog!.getSelectedPacks()).toEqual(['salesforce']); // hubspot already installed
    expect(installBySlug).not.toHaveBeenCalled(); // handed off, not one-click
    // handed off → the card stays available until the dialog confirms.
    expect(panel.getInstallState('deal-risk')).toBe('available');
  });

  it('confirming the dialog co-installs the pack, installs the recipe, then flips the card', async () => {
    const { panel, dialog, installPack, installBySlug, setInstalledRows } = mountDeps();
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    await panel.clickInstall('deal-risk');
    setInstalledRows([{ recipe_id: 'deal-risk', version: 2 }]); // server now reports it installed
    await dialog!.clickInstall();
    expect(installPack).toHaveBeenCalledWith({ slug: 'salesforce', granted_permissions: ['install_bulk_pack'] });
    expect(installBySlug.mock.calls).toEqual([['deal-risk', expect.any(Function)]]);
    await Promise.resolve();
    await Promise.resolve();
    expect(panel.getInstallState('deal-risk')).toBe('installed');
  });

  it('a recipe whose new version comes with an installed pack closes the dialog and opens that pack', async () => {
    const openPack = vi.fn();
    const { panel, dialog, installPack } = mountDeps(undefined, { installBySlug: inAPack(), openPack });
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    await panel.clickInstall('deal-risk');
    await dialog!.clickInstall();
    expect(installPack).toHaveBeenCalledTimes(1);
    expect(openPack.mock.calls).toEqual([['hubspot']]);
    expect(dialog!.getError()).toBeNull();
    expect(dialog!.isOpen()).toBe(false);
  });

  // The server lists the packs it ships with; an installed one from the marketplace is on its second list only.
  describe('a needed pack from the marketplace', () => {
    const fromTheMarketplace = async () => ({ packs: [], installed_versions: [{ slug: 'attio', version: 3 }] });

    it('counts as installed once it is: the recipe installs at once', async () => {
      const { panel, dialog, installBySlug } = mountDeps(['recued-core.attio'], { listPacks: fromTheMarketplace });
      await panel.whenLoaded();
      await panel.clickInstall('deal-risk');
      expect(dialog!.isOpen()).toBe(false);
      expect(installBySlug.mock.calls).toEqual([['deal-risk']]);
    });

    it('brings the update of a recipe it has: Update opens it', async () => {
      const openPack = vi.fn();
      const { panel, dialog } = mountDeps(['recued-core.attio'], {
        listPacks: fromTheMarketplace, installBySlug: inAPack({ pack_slug: 'attio' }), openPack,
        listInstalled: async () => ({ recipes: [{ recipe_id: 'deal-risk', version: 1 }] }),
      });
      await panel.whenLoaded();
      await panel.clickInstall('deal-risk');
      expect(dialog!.isOpen()).toBe(false);
      expect(openPack.mock.calls).toEqual([['attio']]);
    });

    it('goes in from the dialog while it is missing', async () => {
      const { panel, dialog, installPack } = mountDeps(['recued-core.attio'], { listPacks: async () => ({ packs: [] }) });
      await panel.whenLoaded();
      await panel.clickInstall('deal-risk');
      expect(dialog!.getSelectedPacks()).toEqual(['attio']);
      await dialog!.clickInstall();
      expect(installPack.mock.calls).toEqual([[{ slug: 'attio', granted_permissions: ['install_bulk_pack'] }]]);
    });

    it('is opened from the dialog when only its own page can bring it in', async () => {
      const openPack = vi.fn();
      const { panel, dialog, host, installPack, installBySlug } = mountDeps(['recued-core.attio'], {
        openPack, previewPack: async () => { throw new Error('no answer'); },
      });
      await panel.whenLoaded();
      await panel.clickInstall('deal-risk');
      expect(dialog!.isOpen()).toBe(true);
      const link = allOf(host).find((el) => el.getAttribute(PACK_INSTALL_OFFER_REF_ATTR) === 'recued-core.attio');
      for (const listener of link.listeners.get('click')) listener({ button: 0, preventDefault: () => {} });
      expect(openPack.mock.calls).toEqual([['attio']]);
      expect(dialog!.isOpen()).toBe(false);
      expect(installPack).not.toHaveBeenCalled();
      expect(installBySlug).not.toHaveBeenCalled();
    });
  });

  // That pack's install asks about a recipe of the owner's under this id before it goes in: it goes first, and the recipe
  // after it as before.
  it('a needed pack that has the recipe goes in first, and the recipe is sent after the packs', async () => {
    const row = { publisher: 'recued-core', installed: false };
    const { panel, dialog, installPack, installBySlug } = mountDeps(['recued-core.places', 'recued-core.risks'], {
      listPacks: vi.fn(async () => ({ packs: [{ ...row, slug: 'places', name: 'Places' }, { ...row, slug: 'risks', name: 'Risks' }] })),
      previewPack: (slug: string) => previewOf({ recipes: slug === 'risks' ? [{ slug: 'deal-risk', version: 2 }] : [] })(slug),
    });
    await panel.whenLoaded();
    await panel.clickInstall('deal-risk');
    await dialog!.clickInstall();
    expect(installPack.mock.calls.map(([{ slug }]: any) => slug)).toEqual(['risks', 'places']);
    expect(installBySlug.mock.calls).toEqual([['deal-risk']]);
    expect(dialog!.isOpen()).toBe(false);
  });

  // Cancelled at what the recipe's install asks, before the pack went in: at the warning of what it would let an AI
  // automation's records start (D-410 ruling 17), or at the question before it replaces the owner's own (D-182). Nothing
  // failed, so the dialog says nothing and stays open; Install then installs both.
  it('a recipe cancelled at a question in the dialog brings no pack in, says nothing and keeps the dialog open', async () => {
    const answers: Array<'cancel' | 'install'> = ['cancel', 'install'];
    const send = sending();
    const installBySlug = vi.fn(async (...install: Parameters<typeof send>) => {
      if (answers.shift() === 'cancel') throw new RpcError('aborted', 'Nothing was changed.', undefined, 'recipe.installBySlug');
      return send(...install);
    });
    const { panel, dialog, installPack, setInstalledRows } = mountDeps(['recued-core.salesforce'], { installBySlug });
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    await panel.clickInstall('deal-risk');
    await dialog!.clickInstall();
    expect(installBySlug).toHaveBeenCalledTimes(1);
    expect(installPack).not.toHaveBeenCalled();
    expect(dialog!.getError()).toBeNull();
    expect(dialog!.isOpen()).toBe(true);
    expect(dialog!.isBusy()).toBe(false);
    expect(panel.getInstallState('deal-risk')).toBe('available');
    setInstalledRows([{ recipe_id: 'deal-risk', version: 2 }]);
    await dialog!.clickInstall();
    expect(installBySlug).toHaveBeenCalledTimes(2);
    expect(installPack).toHaveBeenCalledTimes(1);
    expect(dialog!.isOpen()).toBe(false);
  });

  // D-410 ruling 17 — a pack the recipe brings in, cancelled at the warning of what it would let an AI automation's
  // records start: it was never sent, so nothing failed, and the recipe is not installed without it. The dialog says
  // nothing and stays open; Install then installs both.
  it('a pack cancelled at the warning in the dialog says nothing, installs no recipe and keeps the dialog open', async () => {
    const answers: Array<'cancel' | 'install'> = ['cancel', 'install'];
    const installPack = vi.fn(async () => {
      if (answers.shift() === 'cancel') throw new RpcError('aborted', 'Nothing was changed.', undefined, 'packs.installBySlug');
      return { result: { ok: true } };
    });
    const sent: string[] = [];
    const installBySlug = sending((slug) => { sent.push(slug); return { result: { ok: true, recipe_id: slug, version: 2 } }; });
    const { panel, dialog, setInstalledRows } = mountDeps(['recued-core.salesforce'], { installPack, installBySlug });
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    await panel.clickInstall('deal-risk');
    await dialog!.clickInstall();
    expect(installPack).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    expect(dialog!.getError()).toBeNull();
    expect(dialog!.isOpen()).toBe(true);
    expect(dialog!.isBusy()).toBe(false);
    expect(panel.getInstallState('deal-risk')).toBe('available');
    setInstalledRows([{ recipe_id: 'deal-risk', version: 2 }]);
    await dialog!.clickInstall();
    expect(installPack).toHaveBeenCalledTimes(2);
    expect(sent).toEqual(['deal-risk']);
    expect(dialog!.isOpen()).toBe(false);
  });

  // D-182 §7.1 — a pack the recipe brings in that runs a program on the server asks
  // which actions to allow, as an install from Packs does; before, a recipe install
  // left them off with no dialog and the first run was refused "… is switched off".
  it('a recipe install that brings in a program pack opens the program-access dialog for its new actions', async () => {
    let installed = false;
    const runUniverse = vi.fn(async () => ({
      tools: installed
        ? [{ tool: 'rg', catalog_slugs: ['salesforce'], operations: [{ operation_id: 'file.search_content', catalog_slug: 'salesforce', risk_tier: 'read' }] }]
        : [],
    }));
    const runSet = vi.fn(async (args: { ingredient_id: string; operation_id: string; allowed: boolean }) => ({ principal: 'user_self', ...args }));
    const installPack = vi.fn(async () => { installed = true; return { result: { ok: true } }; });
    const { panel, dialog, setInstalledRows, host } = mountDeps(['recued-core.salesforce'], { installPack, programAccess: { runUniverse, runSet } });
    await panel.whenLoaded();
    await Promise.resolve();
    await Promise.resolve();
    await panel.clickInstall('deal-risk');
    setInstalledRows([{ recipe_id: 'deal-risk', version: 2 }]);
    await dialog!.clickInstall();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runUniverse.mock.calls.length).toBeGreaterThanOrEqual(2); // before and after the install
    const text = (el: any): string => [el.textContent ?? '', ...(el.children ?? []).map(text)].join(' ');
    expect(text(host)).toContain('file.search_content');
  });

  // ── §7.1/§7.2 — what the owner can choose for the pack, read when Install is pressed ──
  describe('the choice for a needed pack', () => {
    const manifest = { ...connManifest('salesforce', 'write'), requires: ['install_bulk_pack', 'notification_send'] };
    const row = { slug: 'salesforce', publisher: 'recued-core', name: 'Salesforce', installed: false };
    const press = async (over: Record<string, unknown> = {}) => {
      const previewPack = vi.fn(async () => ({ ...nothingToChoose, manifest, manifest_review_hash: 'as-shown' }));
      const mount = mountDeps(['recued-core.salesforce'], { previewPack, listPacks: async () => ({ packs: [row] }), ...over });
      await mount.panel.whenLoaded();
      await mount.panel.clickInstall('deal-risk');
      return { ...mount, previewPack };
    };

    // The marketplace's pack is the one that goes in: it can be newer than the server's own. Changed since, it does not.
    it('is there when the dialog opens, for the pack as the marketplace has it, and goes with the install', async () => {
      const { dialog, installPack, previewPack } = await press();
      expect(previewPack.mock.calls).toEqual([['salesforce']]);
      dialog!.setDepAccess('salesforce', 'write');
      dialog!.setDepScope('salesforce', 'all_customers');
      await dialog!.clickInstall();
      expect(installPack.mock.calls).toEqual([[{
        slug: 'salesforce',
        granted_permissions: ['install_bulk_pack', 'notification_send'],
        expected_manifest_hash: 'as-shown',
        install_scope: { access: 'write', audience: { owner: true, all_customers: true, all_other_contracts: false } },
      }]]);
    });

    const answering = (over: object) => ({ previewPack: async () => ({ ...nothingToChoose, manifest, ...over }) });
    it.each([
      ['the server can\'t find or read', { previewPack: async () => { throw new Error('no answer'); } }],
      ['the server is too old to read by name', { previewPack: undefined }],
      ['another publisher has under that name', answering({ manifest: { ...manifest, publisher: 'acme' } })],
      // The Packs page holds these installs for a step this dialog doesn't have, and the server refuses them without it.
      ['asks to look over the vendor\'s permissions', answering({ vendor_permissions: { version: 1, resolved: true, fingerprint: 'f', changes: [{}], connections: [] } })],
      ['has a webhook to choose', answering({ webhook_plan: [{}] })],
      ['needs another pack first', answering({ missing_packs: [{ pack_ref: 'recued-core.places' }] })],
      ['needs a newer Recued', answering({ install_refusal: { code: 'version_mismatch', message: 'Update Recued.' } })],
      ['has a mail template that would take the place of one', answering({ mail_templates: [{ recipe_id: 'r', variable: 'v', twin: { id: 't' } }] })],
      ['lets AI clients read mail', answering({ manifest: { ...manifest, mcp_body_visibility_grants: ['mail_body'] } })],
    ])('a pack that %s is got from its own page', async (_what, over) => {
      const { dialog, host } = await press(over);
      expect(allOf(host).filter((el) => el.getAttribute(PACK_INSTALL_OFFER_REF_ATTR) === 'recued-core.salesforce')).toHaveLength(1);
      expect(dialog!.getSelectedPacks()).toEqual([]);
    });

    it('that only its own page can bring in is named as the marketplace names it', async () => {
      const { host } = await press({ ...answering({ webhook_plan: [{}], manifest: { ...manifest, name: 'Sales Force' } }), listPacks: async () => ({ packs: [] }) });
      expect(textOf(host)).toContain('Get Sales Force');
    });

    it('that changed on the marketplace since says what to do', async () => {
      const installPack = vi.fn(async () => ({ result: { ok: false, failure: { code: 'review_stale', message: 'packs.installBySlug: changed' } } }));
      const { dialog } = await press({ installPack });
      await dialog!.clickInstall();
      expect(dialog!.getError()).toBe(
        'A Pack this Recipe needs changed after you looked at it. Cancel, then press Install again to look at the new one.',
      );
    });

    describe('that signs in to a service', () => {
      const requirement = { vendor: 'acme', api_base: 'https://api.acme.com', auth: { type: 'bearer' as const } };
      const signsIn = answering({ manifest: { ...manifest, connection_requirements: [requirement] } });
      const acme = { name: 'work', kind: 'api' as const, display_name: 'Work', base_url: 'https://api.acme.com/v2', auth_type: 'bearer' as const };

      it('uses the owner\'s connection there', async () => {
        const document = fakeDoc();
        const { dialog, host, installPack } = await press({ ...signsIn, document, listConnections: async () => ({ connections: [acme] }) });
        expect(textOf(host)).toContain('Will connect: Work');
        expect(textOf(document.head)).toContain(INSTALL_CONNECT_PICKER_STYLES);
        await dialog!.clickInstall();
        expect(installPack.mock.calls).toMatchObject([[{ slug: 'salesforce', chosen_connection: 'work' }]]);
      });

      it('has the owner connect it once the recipe is in, when there is none', async () => {
        const listSignIns = async () => ({ signins: [
          { slot: 'acme', label: 'acme', connections: [], rows: [{ pack_slug: 'salesforce', pack_name: 'salesforce', members: [], cells: {} }] },
        ] });
        const { dialog, host } = await press({ ...signsIn, listConnections: async () => ({ connections: [] }), listSignIns });
        expect(textOf(host)).toContain('No Acme connection is set up yet.');
        await dialog!.clickInstall();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(textOf(host)).toContain('Connect Acme before you use it.');
      });

      it.each([
        ['can\'t be read', { listConnections: async () => { throw new Error('no answer'); } }],
        ['aren\'t there to read', {}],
      ])('says nothing of connections when they %s', async (_why, over) => {
        const { dialog, host, installPack } = await press({ ...signsIn, ...over });
        expect(textOf(host)).not.toMatch(/Acme/);
        await dialog!.clickInstall();
        expect(installPack.mock.calls).toHaveLength(1);
        expect(installPack.mock.calls[0]).not.toMatchObject([{ chosen_connection: expect.anything() }]);
      });
    });

    it('of a recipe pressed before does not replace the dialog that has opened since', async () => {
      let answer = (_preview: InstallPreview) => {};
      const previewPack = vi.fn((slug: string) => (slug === 'attio'
        ? Promise.reject(new Error('no answer'))
        : new Promise<InstallPreview>((resolve) => { answer = resolve; })));
      const rows = ['deal-risk', 'deal-news'].map((recipe_id) =>
        rr({ recipe_id, name: recipe_id, version: 2, depends_on: [recipe_id === 'deal-risk' ? 'recued-core.salesforce' : 'recued-core.attio'] }));
      const { panel, dialog, host } = mountDeps(undefined, {
        previewPack, listPacks: async () => ({ packs: [row] }), fetchCatalog: async () => ({ status: 'ok', rows }),
      });
      await panel.whenLoaded();
      const first = panel.clickInstall('deal-risk');
      await panel.clickInstall('deal-news'); // its pack can't be read, which is known sooner
      answer({ ...nothingToChoose, ...{ manifest } });
      await first;
      expect(dialog!.isOpen()).toBe(true);
      expect(textOf(host)).toContain('Get attio');
      expect(panel.getInstallState('deal-risk')).toBe('available');
    });
  });

  it('says that it is checking until it knows what the recipe needs, and only then that it installs', async () => {
    let list: (packs: object[]) => void = () => {};
    let install: () => void = () => {};
    const { panel, host } = mountDeps(['recued-core.hubspot'], {
      listPacks: () => new Promise((resolve) => { list = (packs) => resolve({ packs }); }),
      installBySlug: () => new Promise((resolve) => { install = () => resolve({ result: { ok: true, recipe_id: 'deal-risk', version: 2 } }); }),
    });
    await panel.whenLoaded();
    for (const open of allOf(host).find((el) => el.textContent === 'R').listeners.get('click')) open({});
    const running = panel.clickInstall('deal-risk');
    expect(textOf(host)).toContain('Checking…');
    list([{ slug: 'hubspot', publisher: 'recued-core', name: 'HubSpot', installed: true }]);
    await vi.waitFor(() => expect(textOf(host)).toContain('Installing…'));
    expect(textOf(host)).not.toContain('Checking…');
    install();
    await running;
    expect(textOf(host)).not.toMatch(/Checking…|Installing…/);
  });

  // An installed one with an update waiting is there too. The server takes an update only once its page has shown what it
  // changes, so this dialog, which counted it as missing, could only fail.
  it.each([
    ['at the version the server lists', { installed: true }],
    ['at an older one', { installed: false, installed_any_version: true }],
  ])('a recipe whose deps are ALL installed, %s, stays one-click (no dialog)', async (_version, state) => {
    const previewPack = vi.fn();
    const { panel, dialog, installBySlug } = mountDeps(['recued-core.hubspot'], {
      listPacks: async () => ({ packs: [{ slug: 'hubspot', publisher: 'recued-core', name: 'HubSpot', ...state }] }), previewPack,
    });
    await panel.whenLoaded();
    await Promise.resolve();
    await panel.clickInstall('deal-risk');
    expect(dialog!.isOpen()).toBe(false);
    expect(previewPack).not.toHaveBeenCalled();
    expect(installBySlug).toHaveBeenCalledWith('deal-risk');
  });

  it('a recipe with NO deps installs one-click (no dialog)', async () => {
    const { panel, dialog, installBySlug } = mountDeps([]);
    await panel.whenLoaded();
    await Promise.resolve();
    await panel.clickInstall('deal-risk');
    expect(installBySlug).toHaveBeenCalledWith('deal-risk');
    expect(dialog!.isOpen()).toBe(false);
  });

  it('awaits the roster when Install races the initial load (empty-roster fix)', async () => {
    const host = makeEl('div');
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const mount = mountRecipeDiscovery({
      host: host as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug: vi.fn(async (slug: string) => ({ result: { ok: true as const, recipe_id: slug, version: 2 } })),
      listInstalled: async () => ({ recipes: [] }),
      // Roster stays EMPTY until released — simulating a click before it loads.
      listPacks: async () => {
        await gate;
        return { packs: [{ slug: 'salesforce', publisher: 'recued-core', name: 'Salesforce', installed: false, service_kind: 'entity_platform' }] };
      },
      installPack: vi.fn(async () => ({ result: { ok: true } })),
      previewPack: previewOf(),
      fetchCatalog: async () => ({ status: 'ok', rows: [rr({ recipe_id: 'deal-risk', version: 2, depends_on: ['recued-core.salesforce'] })] }),
    });
    await mount.panel.whenLoaded();
    // Roster still gated (empty). install.run must await refreshRoster before it
    // resolves deps — else salesforce would resolve as unknown (not selectable).
    const p = mount.panel.clickInstall('deal-risk');
    release();
    await p;
    expect(mount.dialog!.getSelectedPacks()).toEqual(['salesforce']);
  });

  // Any web page can hold a link to install a recipe. With no pack missing, opening one installed it.
  describe('a link to install a recipe', () => {
    const follow = async (dependsOn: string[], over: Record<string, unknown> = {}) => {
      const mount = mountDeps(dependsOn, {
        initialInstallRecipeId: 'deal-risk',
        fetchCatalog: async () => ({ status: 'ok', rows: [rr({ recipe_id: 'deal-risk', version: 2, name: 'Deal risk', description: 'Scores a deal.', depends_on: dependsOn })] }),
        ...over,
      });
      await mount.panel.whenLoaded();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      return mount;
    };

    it.each([
      ['needs no pack', []],
      ['needs a pack that is there', ['recued-core.hubspot']],
      ['needs a pack that is missing', ['recued-core.salesforce']],
    ])('asks when the recipe %s, and only its Install installs', async (_, dependsOn) => {
      const { dialog, installBySlug, installPack } = await follow(dependsOn);
      expect(dialog!.isOpen()).toBe(true);
      expect(installBySlug).not.toHaveBeenCalled();
      expect(installPack).not.toHaveBeenCalled();

      await dialog!.clickInstall();
      expect(installBySlug.mock.calls.map(([slug]) => slug)).toEqual(['deal-risk']);
    });

    it('says what the recipe does when nothing else goes in', async () => {
      const { host } = await follow([]);
      const asks = allOf(host).find((el) => el.getAttribute('aria-label') === 'Install Deal risk');
      expect(textOf(asks)).toContain('Scores a deal.');
    });

    it('installs nothing where the app has no such dialog, nor for a recipe it does not find', async () => {
      const without = await follow([], { listPacks: undefined });
      expect(without.dialog).toBeNull();
      expect(without.installBySlug).not.toHaveBeenCalled();
      const unknown = await follow([], { initialInstallRecipeId: 'nobody-has-this' });
      expect(unknown.dialog!.isOpen()).toBe(false);
      expect(unknown.installBySlug).not.toHaveBeenCalled();
    });

    it('while a click on the card still installs at once', async () => {
      const { panel, dialog, installBySlug } = mountDeps([]);
      await panel.whenLoaded();
      await panel.clickInstall('deal-risk');
      expect(dialog!.isOpen()).toBe(false);
      expect(installBySlug).toHaveBeenCalledTimes(1);
    });
  });

  it('with the deps flow NOT wired (no listPacks/installPack) → one-click, dialog is null', async () => {
    const host = makeEl('div');
    const installBySlug = vi.fn(async (slug: string) => ({ result: { ok: true as const, recipe_id: slug, version: 2 } }));
    const { panel, dialog } = mountRecipeDiscovery({
      host: host as unknown as HTMLElement,
      document: fakeDoc(),
      installBySlug,
      listInstalled: async () => ({ recipes: [] }),
      fetchCatalog: async () => ({ status: 'ok', rows: [rr({ recipe_id: 'deal-risk', version: 2 })] }),
    });
    expect(dialog).toBeNull();
    await panel.whenLoaded();
    await panel.clickInstall('deal-risk');
    expect(installBySlug).toHaveBeenCalledWith('deal-risk');
  });
});
