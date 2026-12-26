/** Discover — the `#recipes` Discovery tab: browse the marketplace recipe
 *  catalog + install standalone recipes (with a hard-dependency consent step).
 *
 *  A recipe without `metadata.recipe_bundle` installs independently through
 *  `recipe.installBySlug`; its Tier-P `depends_on` packs still use the existing
 *  co-install consent dialog. A recipe with `recipe_bundle` instead opens the
 *  directly named pack detail/consent flow. Missing or drifted bundle packs
 *  fail closed and never fall back to installing only one recipe. A new version
 *  of a recipe an installed pack has comes with that pack: its page opens.
 */

import type { DiscoverQuery } from './discover-model.js';
import { makeUpdateVersionResolver } from './update-versions.js';
import {
  DISCOVER_PANEL_STYLES,
  DISCOVER_PANEL_SEARCH_ATTR,
  mountDiscoverPanel,
  type DiscoverBadge,
  type DiscoverInstallOutcome,
  type DiscoverPanelMount,
} from './discover-panel.js';
import {
  fetchCatalogVersions,
  fetchPackCatalog as fetchMarketplacePackCatalog,
  fetchPackRecipeRefs,
  fetchRecipeCatalog,
  fetchRecipeSearch,
  type CatalogPackRow,
  type CatalogPageResult,
  type CatalogRecipeRow,
  type CatalogResult,
} from './catalog-client.js';
import {
  mountRecipeInstallDialog,
  RECIPE_DIALOG_STYLES,
  type MountRecipeInstallDialogOptions,
  type PackInstall,
  type RecipeInstallDialogMount,
} from './recipe-install-dialog.js';
import { readNeededPack, type PackByNamePreviewCaller } from './pack-choices.js';
import {
  missingDeps,
  recipeRequiredPacks,
  resolveRecipeDeps,
  type DepPackInfo,
} from '../recipes/required-packs.js';
import type { ConnectionsListCaller } from '../settings/connections-grant-panel.js';
import { INSTALL_CONNECT_PICKER_STYLES } from '../settings/install-connect-picker.js';
import { INSTALL_GRANT_PICKER_STYLES } from '../settings/install-grant-picker.js';
import { isDecisionTag, tagInWords } from '../settings/install-names.js';
import {
  CLI_GRANT_DIALOG_STYLES,
  mountCliGrantDialog,
  type CliGrantDialogMount,
  type MountCliGrantDialogOptions,
} from '../settings/cli-grant-dialog.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import {
  resolveRecipeBundleInstallPack,
  type MailTemplateInstallOutcome,
} from '@recued/contracts';
import { serializeShellRoute } from '../shell/route.js';
import {
  focusListTarget,
  readListScroll,
  restoreListScroll,
  type ListScrollPosition,
} from '../shell/list-preview-continuity.js';

/** `recipe.installBySlug` caller (the registry result shape). `bringInPacks`: the packs the recipe needs, for after what
 *  its install asks the owner and before it is sent (`packs-first.ts`). */
export type RecipeInstallBySlugCaller = (slug: string, bringInPacks?: () => Promise<boolean>) => Promise<{
  result:
    | { ok: true; recipe_id: string; version: number; mail_templates?: readonly MailTemplateInstallOutcome[] }
    | { ok: false; failure: { code: string; message: string; pack_slug?: string } };
}>;

/** D-315 §5.2 — what a recipe installed on its own did with the templates it
 *  brings, said once it is installed: there is no dialog on this path to ask
 *  first. `undefined` when it brings none. */
export const mailTemplateInstallNotice = (
  outcomes: readonly MailTemplateInstallOutcome[] | undefined,
): string | undefined => {
  const lines = (outcomes ?? []).flatMap((outcome) => {
    if (outcome.action === 'unchanged') return [];
    const verb = outcome.action === 'created' ? 'Added' : 'Updated';
    if (outcome.switched_off !== undefined) {
      return [`${verb} the mail template “${outcome.name}”. Your “${outcome.switched_off.name}” read the same mail, and is off now: switch it back in Data → Mail facts → Templates.`];
    }
    if (!outcome.active && outcome.uses !== undefined) {
      return [`${verb} the mail template “${outcome.name}”, off: your “${outcome.uses.name}” already reads that mail, and the Recipe uses it.`];
    }
    return [`${verb} the mail template “${outcome.name}”; its AI is off.`];
  });
  return lines.length > 0 ? lines.join(' ') : undefined;
};

/** `recipe.list` caller — only the join fields are read. */
export type RecipeInstalledListCaller = () => Promise<{
  recipes: ReadonlyArray<{ recipe_id: string; version: number }>;
}>;

/** `packs.list` caller — the deps box's dependency roster (install-state +
 *  name + type per pack). Only the read fields are typed. */
export type RecipePackRosterCaller = () => Promise<{
  packs: ReadonlyArray<{
    slug: string;
    publisher: string;
    name: string;
    installed: boolean;
    installed_any_version?: boolean;
    service_kind?: string;
  }>;
  /** Every installed pack. One from the marketplace that the server doesn't ship with is on this list only. */
  installed_versions?: ReadonlyArray<{ slug: string; publisher?: string; name?: string }>;
}>;

/** `packs.installBySlug` caller — co-install a missing dependency pack as the
 *  owner chose it in the dialog. */
export type RecipePackInstallCaller = (
  install: PackInstall,
) => Promise<{ result: { ok: boolean; failure?: { code?: string; message?: string } } }>;

export interface RecipeDiscoveryBrowseState {
  query: DiscoverQuery;
  filtersOpen: boolean;
  focusedId: string | null;
  scroll: ListScrollPosition;
}

export interface MountRecipeDiscoveryOptions {
  host: HTMLElement;
  document?: Document;
  scrollRoot?: HTMLElement;
  initialBrowse?: RecipeDiscoveryBrowseState;
  installBySlug: RecipeInstallBySlugCaller;
  listInstalled: RecipeInstalledListCaller;
  /** Deps box (owner: "combine with the consent dialog + install missing
   *  packs"). BOTH must be present to enable it — the dialog resolves the
   *  recipe's `depends_on` against this roster and co-installs the missing packs.
   *  Absent ⇒ the prior one-click install (graceful degrade / read-only host). */
  listPacks?: RecipePackRosterCaller;
  installPack?: RecipePackInstallCaller;
  /** What a pack's install would do: the dialog brings in only a pack it can ask the owner about (`pack-choices.ts`). */
  previewPack?: PackByNamePreviewCaller;
  /** The owner's connections, to choose from for a pack that signs in to a service. */
  listConnections?: ConnectionsListCaller;
  /** Which installed packs have no connection to sign in with: what the dialog offers to connect once the recipe is in. */
  listSignIns?: MountRecipeInstallDialogOptions['listSignIns'];
  /** Server-side search (`/catalog/search?kind=recipe`) — the browse path. When
   *  present the panel asks the server for one page per interaction instead of
   *  downloading + reducing over the whole corpus. Injected in tests; defaults
   *  to the real endpoint. `fetchCatalog` becomes the failure fallback. */
  search?: (query: DiscoverQuery) => Promise<CatalogPageResult<CatalogRecipeRow>>;
  /** Resolve current catalogue versions for a bounded id set (the installed
   *  roster) — drives the "N updates available" badge once the corpus isn't
   *  held. Injected in tests; defaults to the real `/catalog/versions`. */
  fetchVersions?: (ids: readonly string[]) => Promise<
    | { status: 'ok'; versions: Map<string, number> }
    | { status: 'error'; message: string }
  >;
  /** Injected corpus fetch (tests) — defaults to the real apex download. In
   *  server-search mode this is the FALLBACK (a failed search), not the load
   *  path; it also lazily backs bundle resolution. */
  fetchCatalog?: (origin?: string) => Promise<CatalogResult<CatalogRecipeRow>>;
  /** Pack corpus companion used to verify the BulkPackManifest named by
   *  `recipe_bundle`. Failure leaves standalone installs intact but makes a
   *  bundled recipe unavailable; it never becomes a single-recipe install. */
  fetchPackCatalog?: (origin?: string) => Promise<CatalogResult<CatalogPackRow>>;
  /** Open the existing pack detail/consent flow. Defaults to `#packs/<slug>`. */
  openPack?: (slug: string) => void;
  /** Public marketplace `#recipes/install/<id>` intent. Runs once after both
   *  catalogs load; bundled recipes follow their pack just like an in-app click.
   *  ⛔ Any web page can hold such a link: it opens the recipe's dialog and never
   *  installs by itself (until 2026-12-24 it did, when no pack was missing). */
  initialInstallRecipeId?: string;
  /** Apex origin override (tests / staging / a private mirror). */
  origin?: string;
  /** Broadcast bus — refresh the installed index on pack install/uninstall. */
  subscribe?: BroadcastSubscriber['on'];
  /** D-182 §7.1 — the program-access dialog's callers (`cli.reachability.universe`
   *  and `.set`, and `packs.tool_status`). Given, a recipe install that brings in a
   *  pack running a program on the server asks which of its actions to allow, as
   *  an install from Packs does. Absent, those actions stay off until the owner
   *  turns them on in the pack's Access tab, and the recipe's first run is refused
   *  "… is switched off". */
  programAccess?: Pick<MountCliGrantDialogOptions, 'runUniverse' | 'runSet' | 'runToolStatus'>;
}

// ⚠ `searchableText` is mirrored field-for-field by `recipes.searchable`
// (migration 029/030) so the server can be proven equal to `runDiscover` by
// differential. Changing it without changing that generated column turns the
// differential red — which is the intended coupling, not an accident. The spec
// itself lives in `discover-specs.ts` (DOM-free, so the differential imports
// the real thing rather than a mirror); re-exported here for its callers.
import { recipeSpec, SERVICE_KIND_LABEL } from './discover-specs.js';

export { recipeSpec };

export const recipeBadges = (r: CatalogRecipeRow): DiscoverBadge[] => {
  const out: DiscoverBadge[] = [];
  // Certified is the one signal worth the single accent; platforms stay neutral
  // (the near-monochrome shell reserves accent for meaning). No `type` badge:
  // the column was dropped in migration 002, so `r.type` is always `''` — the
  // badge could never render (removed with the dead facet).
  if (r.publisher_certified === true) {
    out.push({ label: '✓ Certified', tone: 'accent', title: 'From a checked publisher' });
  }
  for (const p of r.platforms.slice(0, 3)) out.push({ label: p, tone: 'muted' });
  return out;
};

export const recipeMeta = (r: CatalogRecipeRow): string => {
  // Installs are omitted at 0, same as the rating below: nothing writes
  // `download_count` today (the increment RPCs have no callers), so an
  // unconditional chip rendered "0 installs" — a popularity claim with no
  // backing. Omit rather than assert; it returns when the counter gets a writer.
  const parts = [r.publisher_id];
  if (r.download_count > 0) parts.push(`${r.download_count} install${r.download_count === 1 ? '' : 's'}`);
  if (r.rating_count > 0) parts.push(`★ ${r.rating_avg.toFixed(1)} (${r.rating_count})`);
  return parts.join(' · ');
};

export const mountRecipeDiscovery = (
  opts: MountRecipeDiscoveryOptions,
): {
  dispose: () => void;
  panel: DiscoverPanelMount;
  dialog: RecipeInstallDialogMount | null;
  captureBrowseState(): RecipeDiscoveryBrowseState;
  /** Return-visit refresh — re-run the current query + re-read roster versions. */
  refresh: () => void;
} => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error('mountRecipeDiscovery: no document available — pass opts.document');
  }
  ensureDiscoverStyles(doc);
  const scrollRoot = opts.scrollRoot ?? opts.host;
  let filtersOpen = opts.initialBrowse?.filtersOpen ?? false;
  let disposed = false;

  const fetchCatalog = opts.fetchCatalog
    ?? ((origin?: string) => fetchRecipeCatalog(origin !== undefined ? { origin } : {}));
  const fetchPacks = opts.fetchPackCatalog
    ?? (opts.fetchCatalog === undefined
      ? ((origin?: string) => fetchMarketplacePackCatalog(origin !== undefined ? { origin } : {}))
      // An injected recipe corpus is a self-contained test/private-mirror seam;
      // do not unexpectedly mix it with the public pack catalog.
      : async () => ({ status: 'ok' as const, rows: [] }));
  const openPack = opts.openPack
    ?? ((slug: string): void => {
      const loc = (globalThis as { location?: { hash: string } }).location;
      if (loc !== undefined) loc.hash = serializeShellRoute('packs', slug);
    });

  // Server-side search is the browse path — UNLESS a corpus is injected, which
  // is a self-contained test / private-mirror seam that must not silently start
  // hitting the public endpoint (mirrors the `fetchPacks` rule below). So:
  // `opts.search` wins; else the real endpoint in production; else corpus mode
  // when `fetchCatalog` was injected.
  const searchFn = opts.search
    ?? (opts.fetchCatalog === undefined
      ? ((query: DiscoverQuery) =>
          fetchRecipeSearch(query, opts.origin !== undefined ? { origin: opts.origin } : {}))
      : undefined);
  const serverMode = searchFn !== undefined;

  let recipeCatalog: CatalogRecipeRow[] = [];
  let packCatalog: CatalogPackRow[] = [];
  let packCatalogLoaded = false;
  const initialInstallPending = opts.initialInstallRecipeId ?? null;
  const fetchBundleCatalog = async (): Promise<CatalogResult<CatalogRecipeRow>> => {
    const [recipesResult, packsResult] = await Promise.all([
      fetchCatalog(opts.origin),
      fetchPacks(opts.origin),
    ]);
    // Keep these two snapshots aligned. A pack-catalog failure makes declared
    // bundle installs unavailable; a recipe-catalog failure leaves the panel's
    // existing last-good snapshot untouched on background refresh.
    if (recipesResult.status === 'ok') {
      recipeCatalog = recipesResult.rows;
      packCatalog = packsResult.status === 'ok' ? packsResult.rows : [];
      packCatalogLoaded = packsResult.status === 'ok';
    }
    return recipesResult;
  };

  /** Bundle resolution reads the WHOLE recipe + pack catalogue (to find sibling
   *  recipes sharing a bundle key and verify the carrier pack). Server search
   *  never downloads that, so in server mode the corpus is fetched LAZILY —
   *  once, on the first bundled-recipe install (or a deep-link install intent),
   *  not eagerly on every browse. In corpus mode it is already loaded, so this
   *  is a no-op. A failure is not memoised, so the next install retries. */
  let bundleCorpusLoad: Promise<CatalogResult<CatalogRecipeRow>> | null = null;
  const ensureBundleCorpus = async (): Promise<void> => {
    if (recipeCatalog.length > 0 && packCatalogLoaded) return;
    bundleCorpusLoad ??= fetchBundleCatalog().finally(() => { bundleCorpusLoad = null; });
    await bundleCorpusLoad;
  };

  /** Carrier membership, topped up from the per-pack install artifact.
   *
   *  `recipe_refs` is pack MEMBERSHIP and lives in `/packs/<slug>.json`, not in
   *  the meta catalog — carrying it in the meta was the only reason that
   *  catalog's server-side read had to touch all 927 manifests. There are 56
   *  distinct carriers across 382 bundled recipes, so they are fetched ONE at a
   *  time, when a reader actually acts on a bundled recipe, and cached for the
   *  life of the panel. */
  const carrierRefs = new Map<string, Array<{ slug: string; version: number }>>();

  const bundleCarrierAsync = async (row: CatalogRecipeRow) => {
    // Server mode holds no corpus until an install needs one — load it now.
    await ensureBundleCorpus();
    // Cheap pass first: it also decides WHICH pack we would need refs for, and
    // returns `none` for the cases that never reach a carrier at all.
    const parsed = resolveRecipeBundleInstallPack(row, recipeCatalog, packCatalog);
    if (parsed.status === 'resolved') return parsed;

    const key = row.recipe_bundle;
    if (key === undefined) return parsed;
    const slug = key.slice(key.indexOf('/') + 1);
    const candidate = packCatalog.find((p) => p.slug === slug);
    if (candidate === undefined) return parsed;

    const refs = carrierRefs.get(slug)
      ?? await fetchPackRecipeRefs(slug, opts.origin !== undefined ? { origin: opts.origin } : {});
    if (refs.length === 0) return parsed;
    // Re-run the SAME resolver against a catalog whose carrier now carries its
    // real membership — the ambiguity and identity checks still apply.
    const resolved = resolveRecipeBundleInstallPack(
      row,
      recipeCatalog,
      packCatalog.map((p) => (p.slug === slug ? { ...p, recipe_refs: refs } : p)),
    );
    if (resolved.status === 'resolved') carrierRefs.set(slug, refs);
    else carrierRefs.delete(slug);
    return resolved;
  };

  // Installed-version index — refreshed from `recipe.list`.
  let lookup: (recipeId: string) => number | null = () => null;
  const lookupFn = (recipeId: string): number | null => lookup(recipeId);

  // "N updates available" — server mode can't reduce it out of the corpus (it
  // holds one page), so it is a lookup over the installed roster's catalogue
  // versions. `onChange` re-renders via `setInstalled` (same lookup, so it just
  // repaints and the badge re-reads the freshly-resolved map).
  let panelRef: DiscoverPanelMount | null = null;
  const updates = serverMode
    ? makeUpdateVersionResolver({
        kind: 'recipe',
        onChange: () => panelRef?.setInstalled(lookupFn),
        ...(opts.origin !== undefined ? { origin: opts.origin } : {}),
        ...(opts.fetchVersions !== undefined ? { fetchVersions: opts.fetchVersions } : {}),
      })
    : null;

  // Deps box state — the dependency roster (from packs.list) + the consent
  // dialog. Both stay inert unless `listPacks` + `installPack` are wired.
  let roster: DepPackInfo[] = [];
  let dialog: RecipeInstallDialogMount | null = null;
  let programDialog: CliGrantDialogMount | null = null;

  /** The install, or `cancelled` when the owner cancelled it at the warning of
   *  what the recipe would let an AI automation's records start (D-410 ruling
   *  17), or at the question before it replaces their own recipe (D-182): nothing
   *  was installed. The install is called with no signal of its own, so nothing
   *  else ends it as `aborted`. */
  const installOrCancel = async (
    ...install: Parameters<RecipeInstallBySlugCaller>
  ): Promise<Awaited<ReturnType<RecipeInstallBySlugCaller>>['result'] | 'cancelled'> => {
    try {
      return (await opts.installBySlug(...install)).result;
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'aborted') return 'cancelled';
      throw error;
    }
  };

  /** The server names the installed pack that has this recipe when the recipe's new version comes with that pack's
   *  update: open the pack. False for any other failure. */
  const openedItsPack = (failure: { code: string; pack_slug?: string }): boolean => {
    if (failure.code !== 'bundle_pack_required' || failure.pack_slug === undefined) return false;
    openPack(failure.pack_slug);
    return true;
  };

  const oneClickInstall = async (recipeId: string) => {
    const result = await installOrCancel(recipeId);
    if (result === 'cancelled') return { ok: false, cancelled: true };
    if (result.ok) {
      void refreshInstalled();
      const notice = mailTemplateInstallNotice(result.mail_templates);
      return { ok: true, ...(notice !== undefined ? { notice } : {}) };
    }
    if (openedItsPack(result.failure)) return { ok: true, handedOff: true };
    return { ok: false, message: result.failure.message };
  };

  /** The install flow for one recipe row — bundled recipes hand off to their
   *  pack's consent flow; standalone recipes with missing deps, or asked for
   *  `byLink`, open the deps dialog; the rest install one-click. Extracted so the deep-link intent can
   *  drive it for a recipe that isn't on the current server page (where the
   *  panel's own click path — which resolves the row from the visible page —
   *  couldn't find it). `checking`: whether it is still finding out what the
   *  recipe needs, with nothing under way yet. */
  const runRecipeInstall = async (
    row: CatalogRecipeRow,
    checking: (active: boolean) => void = () => {},
    byLink = false,
  ): Promise<DiscoverInstallOutcome> => {
    if (disposed) return { ok: false, cancelled: true };
    if (row.recipe_bundle !== undefined) {
      // The key directly names the only legal install entry. Verify that
      // current catalog membership before handing off; never bypass the pack
      // when its row is absent, duplicated, malformed, or versioned behind a
      // current declaring recipe.
      const carrier = await bundleCarrierAsync(row);
      if (disposed) return { ok: false, cancelled: true };
      if (carrier.status === 'resolved') {
        openPack(carrier.pack.slug);
        return { ok: true, handedOff: true };
      }
      return {
        ok: false,
        message: 'This Recipe comes as part of a Pack, and that Pack is missing or out of date.',
      };
    }
    // Deps box: when wired, resolve the recipe's `depends_on` and — if any pack
    // is missing — hand off to the consent dialog (which co-installs the missing
    // packs + the recipe). No deps (or not wired) → one-click.
    if (dialog !== null) {
      // depends_on rides the catalog now — resolved from the already-loaded row,
      // no per-recipe body fetch.
      const required = recipeRequiredPacks({ depends_on: row.depends_on });
      if (required.length > 0 || byLink) {
        // Resolve against a FRESH roster — install-state can change out of band,
        // and this also closes the mount-time load race (a click before the
        // roster loaded would else see every dep as unknown).
        checking(true);
        await refreshRoster();
        if (disposed) return { ok: false, cancelled: true };
        const deps = resolveRecipeDeps(required, roster);
        // Only open the dialog when a dep is actually MISSING; an
        // all-installed-deps recipe stays one-click. When it opens, it discloses
        // the full dep set + co-install checkboxes for the missing.
        if (missingDeps(deps).length > 0 || byLink) {
          // Read before it opens, so nothing moves under a tap in it. One that opened for another recipe meanwhile stays.
          const connections = await opts.listConnections?.().then((list) => list.connections, () => null) ?? null;
          const needed = await Promise.all(deps.map((dep) => readNeededPack(dep, opts.previewPack, connections)));
          if (disposed || dialog.isOpen()) return { ok: false, cancelled: true };
          dialog.open(
            {
              recipe_id: row.recipe_id,
              name: row.name,
              publisher_id: row.publisher_id,
              version: row.version,
              description: row.description,
            },
            needed,
          );
          return { ok: true, handedOff: true };
        }
        checking(false);
      }
    }
    if (byLink) {
      // Without the dialog, the recipe's own card has the button.
      panel.clickPreview(row.recipe_id);
      return { ok: true, handedOff: true };
    }
    return oneClickInstall(row.recipe_id);
  };

  const panel = mountDiscoverPanel<CatalogRecipeRow>({
    host: opts.host,
    document: doc,
    scrollRoot,
    spec: recipeSpec,
    fetchCatalog: fetchBundleCatalog,
    ...(searchFn !== undefined
      ? {
          search: async (query: DiscoverQuery) => {
            const res = await searchFn(query);
            return res.status === 'ok'
              ? { status: 'ok' as const, page: res.page }
              : { status: 'error' as const, message: res.message };
          },
        }
      : {}),
    ...(updates !== null ? { updateVersions: () => updates.read() } : {}),
    identity: (r) => r.recipe_id,
    catalogVersion: (r) => r.version,
    installedVersion: lookupFn,
    title: (r) => r.name,
    description: (r) => r.description,
    badges: recipeBadges,
    metaLine: recipeMeta,
    compactFilters: true,
    initialFiltersOpen: filtersOpen,
    onFiltersOpenChange: open => { filtersOpen = open; },
    ...(opts.initialBrowse === undefined ? {} : { initialQuery: opts.initialBrowse.query }),
    previewFacts: (row) => {
      const packs = recipeRequiredPacks(row);
      return [
        { label: 'Publisher', value: row.publisher_id },
        { label: 'Version', value: 'v' + row.version },
        ...(row.recipe_bundle === undefined ? [] : [{ label: 'Workflow pack', value: row.recipe_bundle }]),
        ...(packs.length === 0 ? [] : [{
          label: 'Required packs',
          value: packs.map(pack => pack.pack_ref + (pack.min_version === undefined ? '' : ' v' + pack.min_version + '+')).join(', '),
        }]),
      ];
    },
    // No `type` filter group — the column was dropped in migration 002 and is
    // absent from the catalog payload, so the facet never produced a value.
    filterGroups: [
      { key: 'platform', label: 'Platform' },
      { key: 'tag', label: 'Tag', offer: value => !isDecisionTag(value) },
    ],
    facetLabel: (key, value) => key === 'tag' ? tagInWords(value) : value,
    sortOptions: [
      { key: 'downloads', label: 'Most installed' },
      { key: 'rating', label: 'Top rated' },
      { key: 'newest', label: 'Newest' },
      { key: 'name', label: 'Name' },
    ],
    install: {
      label: (row) => row.recipe_bundle !== undefined ? 'Install workflow' : 'Install',
      run: runRecipeInstall,
    },
    // Standalone upgrade re-installs by slug; the update of a bundled recipe, or of one an installed pack has, reopens the pack.
    copy: { searchPlaceholder: 'Search Recipes…', kindPlural: 'recipes' },
  });
  panelRef = panel;

  const refreshInstalled = async (forceVersions = false): Promise<void> => {
    try {
      const { recipes } = await opts.listInstalled();
      const m = new Map(recipes.map((r) => [r.recipe_id, r.version] as const));
      lookup = (id) => m.get(id) ?? null;
      panel.setInstalled(lookupFn);
      // Resolve the roster's catalogue versions for the update badge (server
      // mode only). Bounded to the installed ids, memoised by id-set.
      void updates?.resolve([...m.keys()], forceVersions ? { force: true } : {});
    } catch {
      // Non-fatal — install-state stays at its last-known values.
    }
  };

  const refreshRoster = async (): Promise<void> => {
    if (opts.listPacks === undefined) return;
    try {
      const { packs, installed_versions = [] } = await opts.listPacks();
      const listed = new Set(packs.map((p) => p.slug));
      roster = packs.map((p): DepPackInfo => ({
        slug: p.slug,
        publisher: p.publisher,
        name: p.name,
        // At any version: an update shows what it changes on the pack's own page, and the server takes none without that.
        installed: p.installed || p.installed_any_version === true,
        ...(p.service_kind !== undefined ? { service_kind: p.service_kind } : {}),
      })).concat(installed_versions.filter((p) => !listed.has(p.slug)).map((p) => ({
        slug: p.slug, publisher: p.publisher ?? '', name: p.name ?? p.slug, installed: true,
      })));
    } catch {
      // Non-fatal — a missing dep degrades to a link to its own page.
    }
  };

  // Enable the deps box only when BOTH the roster + the pack installer are wired.
  if (opts.installPack !== undefined && opts.listPacks !== undefined) {
    ensureDialogStyles(doc);
    const installPack = opts.installPack;
    programDialog = opts.programAccess !== undefined
      ? mountCliGrantDialog({ host: opts.host, document: doc, ...opts.programAccess })
      : null;
    dialog = mountRecipeInstallDialog({
      ...(programDialog !== null ? { programAccess: programDialog } : {}),
      ...(opts.scrollRoot !== undefined ? { scrollRoot: opts.scrollRoot } : {}),
      ...(opts.listSignIns !== undefined ? { listSignIns: opts.listSignIns } : {}),
      host: opts.host,
      document: doc,
      installPack: async (install) => {
        let result: Awaited<ReturnType<RecipePackInstallCaller>>['result'];
        try {
          ({ result } = await installPack(install));
        } catch (error) {
          // D-410 ruling 17 — cancelled at the warning of what it would let an AI automation's records start.
          if ((error as { code?: unknown } | null)?.code === 'aborted') return { ok: false, cancelled: true };
          throw error;
        }
        if (result.ok) return { ok: true };
        const message = result.failure?.code === 'review_stale'
          ? 'A Pack this Recipe needs changed after you looked at it. Cancel, then press Install again to look at the new one.'
          : result.failure?.message;
        return { ok: false, ...(message !== undefined ? { message } : {}) };
      },
      installRecipe: async (...install) => {
        const result = await installOrCancel(...install);
        if (result === 'cancelled') return { ok: false, cancelled: true };
        return result.ok || openedItsPack(result.failure) ? { ok: true } : { ok: false, message: result.failure.message };
      },
      onInstalled: () => {
        void refreshInstalled();
        void refreshRoster();
      },
      // The browse panel repaints its busy action once the handoff returns, so
      // the DOM node the focus trap originally saw is detached before this
      // dialog closes. Resolve the current action/card receipt by recipe id.
      returnFocus: (recipeId) => {
        panel.focusAction(recipeId);
      },
      openPack,
      serviceKindLabel: (k) => SERVICE_KIND_LABEL[k] ?? k,
    });
  }

  void refreshInstalled();

  const initialBrowse = opts.initialBrowse;
  if (initialBrowse !== undefined) {
    const activeAtMount = doc.activeElement;
    const restoreBrowse = () => {
      if (disposed || doc.activeElement !== activeAtMount) return;
      restoreListScroll(scrollRoot, initialBrowse.scroll);
      if (initialBrowse.focusedId === null || !panel.focusAction(initialBrowse.focusedId)) {
        focusListTarget(panel.controls.querySelector<HTMLElement>(`[${DISCOVER_PANEL_SEARCH_ATTR}]`));
      }
    };
    void panel.whenLoaded().then(() => {
      const view = doc.defaultView;
      // Finish the browser's history scroll and let the restored results lay out
      // before applying the catalogue's own scroll position and focus.
      if (view?.requestAnimationFrame !== undefined) {
        view.requestAnimationFrame(() => view.requestAnimationFrame(restoreBrowse));
      } else {
        restoreBrowse();
      }
    });
  }

  if (initialInstallPending !== null) {
    const recipeId = initialInstallPending;
    void panel.whenLoaded().then(async () => {
      // Server mode holds no corpus after browse — load it so the intent can
      // resolve a recipe that isn't on the current page.
      await ensureBundleCorpus();
      const row = recipeCatalog.find((candidate) => candidate.recipe_id === recipeId);
      // Drive the install directly (not through `panel.clickInstall`, which
      // resolves the row from the VISIBLE page — the deep-linked recipe usually
      // isn't on it). `runRecipeInstall` targets the complete pack even when the
      // recipe is already present locally, so the intent isn't swallowed by
      // card install state.
      if (row !== undefined) {
        await runRecipeInstall(row, undefined, true);
        return;
      }
      // Unknown to the corpus (or corpus fetch failed) — fall back to the panel,
      // which can still show it if the row happens to be on the page.
      panel.clickPreview(recipeId);
    });
  }

  const unsubs: Array<() => void> = [];
  if (opts.subscribe !== undefined) {
    // Recipes can arrive via a pack install/uninstall; refresh the installed
    // index so their badges flip. (The dep roster is fetched fresh at each
    // dialog-open, so it needs no broadcast refresh.)
    unsubs.push(opts.subscribe('pack_installed', () => void refreshInstalled()));
    unsubs.push(opts.subscribe('pack_uninstalled', () => void refreshInstalled()));
  }

  return {
    panel,
    dialog,
    captureBrowseState: () => {
      const origin = panel.getPreviewOrigin();
      return {
        query: panel.getQuery(),
        filtersOpen,
        focusedId: origin?.id ?? null,
        scroll: origin?.scroll ?? readListScroll(scrollRoot),
      };
    },
    /** A return visit to Discover — re-run the current query AND force-refresh
     *  the roster's catalogue versions, so an upgrade published upstream since
     *  the last visit (no local install/uninstall to trigger a broadcast) still
     *  lights the badge. Corpus mode's old re-download noticed this for free; in
     *  server mode the version lookup is what carries that guarantee. */
    refresh: () => {
      void panel.refresh();
      void refreshInstalled(true);
    },
    dispose: () => {
      disposed = true;
      for (const u of unsubs) {
        try {
          u();
        } catch {
          /* teardown best-effort */
        }
      }
      updates?.dispose();
      if (dialog !== null) dialog.dispose();
      if (programDialog !== null) programDialog.dispose();
      panel.dispose();
    },
  };
};

const DISCOVER_STYLES_MARKER = 'data-recued-discover-panel-styles';
const ensureDiscoverStyles = (doc: Document): void => {
  if (doc.head?.querySelector?.(`style[${DISCOVER_STYLES_MARKER}]`) != null) return;
  const style = doc.createElement('style');
  style.setAttribute(DISCOVER_STYLES_MARKER, '');
  style.textContent = DISCOVER_PANEL_STYLES;
  doc.head?.appendChild?.(style);
};

const DIALOG_STYLES_MARKER = 'data-recued-recipe-dialog-styles';
const ensureDialogStyles = (doc: Document): void => {
  if (doc.head?.querySelector?.(`style[${DIALOG_STYLES_MARKER}]`) != null) return;
  const style = doc.createElement('style');
  style.setAttribute(DIALOG_STYLES_MARKER, '');
  // Join the shared {Access × Audience} grant-picker CSS — the co-install dialog
  // renders `renderInstallGrantPicker` for a connection-backed dep (§7.1/§7.2) —
  // and the connection picker's, which its row starts with. …and the
  // program-access dialog's, which follows a recipe install that brought in a pack
  // running a program on the server.
  style.textContent = [
    RECIPE_DIALOG_STYLES, INSTALL_CONNECT_PICKER_STYLES, INSTALL_GRANT_PICKER_STYLES, CLI_GRANT_DIALOG_STYLES,
  ].join('\n');
  doc.head?.appendChild?.(style);
};
