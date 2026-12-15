/** Unified `#packs` surface — one list → detail (retires the `[Installed |
 *  Discover]` tab split).
 *
 *  Composition layer only (mirrors `discover/discovery-surface.ts`, but for
 *  list↔detail instead of two tabs): it owns two hosts + toggles visibility by
 *  selection. Both children stay MOUNTED across the toggle, so the browse list's
 *  search / filter / scroll survive a detail visit (the A1 promise) and the
 *  detail keeps its resolved manifest.
 *
 *   - LIST — the `discover` browse panel over the union corpus (catalog ∪ the
 *     installed roster), search / filter / sort / paging + install-state badges.
 *     A row click opens that pack's detail (install/uninstall live there — a pack
 *     install carries grants, so it can't be one-click).
 *   - DETAIL — the packs panel in `detailOnly` mode (`#packs/<slug>`), driven via
 *     `clickSelectPack`; its own selection changes (a row / Back) funnel back
 *     here through `onSelectSlug`, which toggles the hosts + syncs the hash.
 *
 *  The list + detail are supplied as factories so this stays a pure composition
 *  layer — `bootstrap-packs-route.ts` wires the real callers.
 */

import { resolvePackInput } from './resolve-pack-input.js';
import { PACK_REVIEW_MEDIA } from './pack-detail-styles.js';
import {
  DISCOVER_PANEL_ACTION_ATTR,
  DISCOVER_PANEL_CARD_ATTR,
  DISCOVER_PANEL_GRID_ATTR,
  DISCOVER_PANEL_PAGER_ATTR,
  DISCOVER_PANEL_SEARCH_ATTR,
  DISCOVER_PANEL_STATUS_ATTR,
  type DiscoverPanelMount,
} from '../discover/discover-panel.js';
import {
  LIST_PREVIEW_ATTR,
  LIST_PREVIEW_STYLES,
  mountListPreview,
  readListContinuity,
  readListScroll,
  restoreListScroll,
  updateListContinuity,
  type ListPreviewContent,
} from '../shell/list-preview-continuity.js';
import { PACK_BROWSE_CONTINUITY_KEY } from '../discover/pack-discovery.js';
import type { PackRepairPlacement } from '../settings/pack-repair-panel.js';

export const PACKS_SURFACE_HOST_ATTR = 'data-recued-packs-surface';
export const PACKS_SURFACE_LIST_ATTR = 'data-recued-packs-surface-list';
export const PACKS_SURFACE_DETAIL_ATTR = 'data-recued-packs-surface-detail';
export const PACKS_SURFACE_ADD_OPEN_ATTR = 'data-recued-packs-surface-add-open';
export const PACKS_SURFACE_MANAGE_ATTR = 'data-recued-packs-surface-manage';
export const PACKS_SURFACE_ALL_PACKS_ATTR = 'data-recued-packs-surface-all-packs';
export const PACKS_SURFACE_ADD_INPUT_ATTR = 'data-recued-packs-surface-add-input';
export const PACKS_SURFACE_ADD_SUBMIT_ATTR = 'data-recued-packs-surface-add-submit';
export const PACKS_SURFACE_ADD_ERROR_ATTR = 'data-recued-packs-surface-add-error';
/** The installed-only filter toggle. The `[Installed | Discover]` tab split was
 *  retired for one list + a per-row badge; this is what replaces the TAB, since
 *  a badge tells you a row's state but gives you no way to ASK for your own
 *  packs across a 954-row paged corpus. */
export const PACKS_SURFACE_INSTALLED_ONLY_ATTR = 'data-recued-packs-surface-installed-only';
export const PACKS_SURFACE_INSTALLED_ONLY_ERROR_ATTR =
  'data-recued-packs-surface-installed-only-error';

/** The subset of the detail panel's mount the surface drives + tears down. Both
 *  drivers route THROUGH the panel (which then fires `onSelectSlug`) so the
 *  panel's own selection + the surface's view never desync — critical because
 *  the panel's `selectPack` early-returns on a no-op re-select, so leaving its
 *  selection stale would strand a repeat open of the same slug. */
export interface PacksSurfaceDetailHandle {
  clickSelectPack(slug: string): void;
  clickBackToList(): void;
  /** Optional readiness seam used by a direct detail mount: the surface first
   *  owns the detail host, then upgrades focus to its first real control. */
  whenLoaded?(): Promise<void>;
  dispose(): void;
}

export interface MountPacksSurfaceOptions {
  root: HTMLElement;
  document?: Document;
  /** Mount the browse list into `host`; a row click calls `onSelect(slug)`. */
  mountList: (
    host: HTMLElement,
    onSelect: (slug: string, opener?: HTMLElement) => void,
    onPreview: (content: ListPreviewContent, opener: HTMLElement) => void,
  ) => {
    dispose: () => void;
    /** Browse controls that can share a toolbar with the source toggle. */
    panel?: Pick<DiscoverPanelMount, 'controls'>;
    /** Wait for the list, restoring its query focus while the handoff still owns it. */
    whenLoaded?: (ownsRestore: () => boolean) => Promise<void>;
    /** Switch the list between the marketplace corpus and the installed roster.
     *  Optional so a host that mounts a plain list (tests, a private mirror)
     *  still satisfies the contract — the toggle simply does not render. */
    setInstalledOnly?: (on: boolean) => Promise<void>;
    /** The list decides the installed-first default itself, once its roster
     *  lands — the host cannot know at mount time whether anything is installed.
     *  This is how the toggle learns it started pressed. Without it the list
     *  would filter while the control claimed it wasn't, and the first press
     *  would appear to do nothing. */
    onInstalledOnlyChange?: (cb: (on: boolean) => void) => void;
    /** D-321 — read the programs' state again; called on the way back from a
     *  pack's page, where the owner may have changed it (Warn, Check again). */
    refreshPrograms?: () => void;
  };
  /** Mount the detail panel into `host`. `onSelectSlug` fires on the panel's own
   *  selection changes (a detail action / Back → null) — the single funnel the
   *  surface reacts to. */
  mountDetail: (
    host: HTMLElement,
    onSelectSlug: (slug: string | null) => void,
    repairPlacement: PackRepairPlacement,
  ) => PacksSurfaceDetailHandle;
  /** Deep-link segment — open this pack's detail on mount (else the list). */
  initialSlug?: string;
  /** The route-owned scroll container. Browse and detail have independent
   *  reading positions even though they share one mounted surface: opening a
   *  card starts detail at the top, while Back restores the browse position. */
  scrollRoot?: HTMLElement;
  /** Fired AFTER an in-page selection change so the host can `replaceState` the
   *  `#packs/<slug>` (or bare `#packs`) hash + keep the router's `activeHash` in
   *  lockstep (no remount). Not called for the initial deep-link (hash already
   *  matches). */
  onNavigate?: (slug: string | null) => void;
  /** Render the "Add by slug / URL" affordance in the list header (a
   *  resolve-capable host). A marketplace slug / URL navigates to that pack's
   *  detail, which resolves it; an arbitrary URL surfaces the deferred-import
   *  notice inline. */
  enableAdd?: boolean;
  headerActions?: HTMLElement;
  managementContent?: HTMLElement;
  listAlerts?: HTMLElement;
  onCatalogueChange?: (showing: boolean) => void;
  /** D-410 slice 10 — a line the route keeps first in the list: how many of the owner's own settings stand apart from
   *  Recued's proposals. It shows with the list and hides with it, so a pack's page never reads it as its own. */
  listLine?: HTMLElement;
}

export interface PacksSurfaceMount {
  /** The slug shown in DETAIL, or null in LIST view. */
  activeSlug(): string | null;
  /** Open a pack's detail (as a row click does). */
  goToDetail(slug: string): void;
  /** Return to the list (as the detail's Back does). */
  backToList(): void;
  dispose(): void;
}

const ADD_URL_DEFERRED =
  'Recued cannot take a web address yet. Paste a Marketplace name instead.';
const ADD_EMPTY = 'Type a Pack name.';

type CatalogueAnchor = { top: number; gridWidth: number };

// A hovered card translates visually without moving its catalogue row.
const catalogueLayoutTop = (element: HTMLElement): number => {
  let top = 0;
  for (let node: HTMLElement | null = element; node !== null; node = node.offsetParent as HTMLElement | null) {
    top += node.offsetTop;
  }
  return top;
};

const mountCatalogueWorkspace = (
  doc: Document, catalogue: HTMLElement, preview: HTMLElement,
): HTMLElement | null => {
  const status = catalogue.querySelector<HTMLElement>(`[${DISCOVER_PANEL_STATUS_ATTR}]`);
  const grid = catalogue.querySelector<HTMLElement>(`[${DISCOVER_PANEL_GRID_ATTR}]`);
  const pager = catalogue.querySelector<HTMLElement>(`[${DISCOVER_PANEL_PAGER_ATTR}]`);
  if (status === null || grid === null || pager === null) return null;

  const workspace = doc.createElement('div');
  workspace.className = 'packs-catalogue-workspace';
  const results = doc.createElement('div');
  results.className = 'packs-catalogue-results';
  catalogue.insertBefore(workspace, status);
  results.append(status, grid, pager);
  workspace.append(results, preview);
  return grid;
};

const cataloguePane = (doc: Document, label: string, attribute: string, id: string) => {
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'rx-btn rx-btn-secondary packs-catalogue-trigger';
  trigger.setAttribute(attribute, '');
  trigger.setAttribute('aria-controls', id);
  trigger.textContent = label;
  const panel = doc.createElement('div');
  panel.id = id;
  panel.className = 'packs-catalogue-pane';
  const setOpen = (open: boolean): void => {
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  };
  setOpen(false);
  trigger.addEventListener('click', () => setOpen(panel.hidden));
  panel.addEventListener('keydown', (e) => {
    const event = e as KeyboardEvent;
    if (panel.hidden || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    event.stopPropagation();
    setOpen(false);
    trigger.focus();
  });
  return { trigger, panel, setOpen };
};

export const mountPacksSurface = (
  opts: MountPacksSurfaceOptions,
): PacksSurfaceMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error('mountPacksSurface: no document available — pass opts.document');
  }
  const continuityDocument: Document = doc;
  ensureStyles(doc);

  const root = doc.createElement('div');
  root.setAttribute(PACKS_SURFACE_HOST_ATTR, '');

  // The header actions and list controls stay mounted during a detail visit.
  const listView = doc.createElement('div');
  listView.setAttribute(PACKS_SURFACE_LIST_ATTR, '');
  listView.setAttribute('tabindex', '-1');
  const headerActions = opts.headerActions ?? doc.createElement('div');
  headerActions.addEventListener('click', () => { ++focusGeneration; });
  headerActions.className = 'packs-catalogue-header-actions';
  if (opts.headerActions === undefined) listView.appendChild(headerActions);

  let addError: HTMLElement | null = null;
  const setAddError = (msg: string | null): void => {
    if (addError === null) return;
    addError.textContent = msg ?? '';
    addError.hidden = msg === null;
  };
  const add = opts.enableAdd === true
    ? cataloguePane(doc, 'Add pack', PACKS_SURFACE_ADD_OPEN_ATTR, 'packs-add-panel')
    : null;
  if (add !== null) {
    const addForm = doc.createElement('div');
    addForm.className = 'packs-surface-add';
    const input = doc.createElement('input') as HTMLInputElement;
    input.type = 'text';
    input.setAttribute(PACKS_SURFACE_ADD_INPUT_ATTR, '');
    input.className = 'packs-surface-add-input';
    input.placeholder = 'Name or Marketplace address';
    input.setAttribute('aria-label', 'Add a Pack by name or address');
    const submit = doc.createElement('button') as HTMLButtonElement;
    submit.type = 'button';
    submit.setAttribute(PACKS_SURFACE_ADD_SUBMIT_ATTR, '');
    submit.className = 'rx-btn rx-btn-secondary packs-surface-add-submit';
    submit.textContent = 'Add';
    addError = doc.createElement('p');
    addError.setAttribute(PACKS_SURFACE_ADD_ERROR_ATTR, '');
    addError.setAttribute('role', 'alert');
    addError.className = 'packs-surface-add-error';
    addError.hidden = true;

    const runAdd = (): void => {
      const parsed = resolvePackInput(input.value);
      if (parsed === null || 'url' in parsed) {
        setAddError(parsed === null ? ADD_EMPTY : ADD_URL_DEFERRED);
        input.focus();
        return;
      }
      setAddError(null);
      input.value = '';
      add.setOpen(false);
      goToDetail(parsed.slug, false, add.trigger);
    };
    submit.addEventListener('click', runAdd);
    input.addEventListener('keydown', (e) => {
      const event = e as KeyboardEvent;
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        runAdd();
      }
    });
    add.trigger.addEventListener('click', () => {
      if (!add.panel.hidden) input.focus();
    });
    addForm.appendChild(input);
    addForm.appendChild(submit);
    add.panel.appendChild(addForm);
    add.panel.appendChild(addError);
    headerActions.appendChild(add.trigger);
    listView.appendChild(add.panel);
  }

  const management = cataloguePane(doc, 'Manage', PACKS_SURFACE_MANAGE_ATTR, 'packs-manage-panel');
  if (opts.managementContent !== undefined) {
    management.panel.appendChild(opts.managementContent);
    headerActions.appendChild(management.trigger);
  }
  listView.appendChild(management.panel);

  const listHost = doc.createElement('div');
  let installedOnly = false;
  let installedOnlyBusy = false;
  const catalogueScope = doc.createElement('div');
  catalogueScope.className = 'packs-catalogue-scope';
  catalogueScope.setAttribute('role', 'group');
  catalogueScope.setAttribute('aria-label', 'Pack catalogue');
  const scopeButton = (label: string, attr: string, pressed: boolean): HTMLButtonElement => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute(attr, '');
    button.textContent = label;
    button.setAttribute('aria-pressed', String(pressed));
    catalogueScope.appendChild(button);
    return button;
  };
  const installedToggle = scopeButton('Installed', PACKS_SURFACE_INSTALLED_ONLY_ATTR, false);
  const allPacks = scopeButton('All packs', PACKS_SURFACE_ALL_PACKS_ATTR, true);
  const installedToggleError = doc.createElement('p');
  installedToggleError.setAttribute(PACKS_SURFACE_INSTALLED_ONLY_ERROR_ATTR, '');
  installedToggleError.setAttribute('role', 'alert');
  installedToggleError.className = 'packs-surface-installed-error';
  installedToggleError.hidden = true;
  listView.appendChild(catalogueScope);
  listView.appendChild(installedToggleError);
  listView.appendChild(listHost);

  // ── Detail host ───────────────────────────────────────────────────
  const detailHost = doc.createElement('div');
  detailHost.setAttribute(PACKS_SURFACE_DETAIL_ATTR, '');
  detailHost.setAttribute('tabindex', '-1');

  root.appendChild(listView);
  root.appendChild(detailHost);
  opts.root.appendChild(root);

  let active: string | null = opts.initialSlug ?? null;
  const rememberedList = readListContinuity(doc, PACK_BROWSE_CONTINUITY_KEY);
  let listReturnTarget: HTMLElement | null = null;
  let listReturnIdentity: { id: string; action: boolean } | null =
    rememberedList?.focusedId === undefined
      || (rememberedList.focusKind !== 'card'
        && rememberedList.focusKind !== 'action')
      ? null
      : {
          id: rememberedList.focusedId,
          action: rememberedList.focusKind === 'action',
        };
  const scrollRoot = opts.scrollRoot ?? opts.root;
  let listScrollPosition = rememberedList?.scroll ?? { top: 0, left: 0 };
  let focusGeneration = 0;
  let catalogueGrid: HTMLElement | null = null;
  let previewAnchor: CatalogueAnchor | undefined;

  const containsNode = (
    host: HTMLElement,
    candidate: HTMLElement | null,
  ): boolean => {
    if (candidate === null) return false;
    try {
      return host.contains(candidate);
    } catch {
      return false;
    }
  };

  const firstFocusable = (host: HTMLElement): HTMLElement | null => {
    const query = (host as unknown as {
      querySelector?: (selector: string) => Element | null;
    }).querySelector;
    if (typeof query !== 'function') return null;
    try {
      return query.call(
        host,
        'button:not([disabled]), a[href], input:not([disabled]), '
          + 'select:not([disabled]), textarea:not([disabled]), '
          + '[tabindex]:not([tabindex="-1"])',
      ) as HTMLElement | null;
    } catch {
      return null;
    }
  };

  const findDescendant = (
    host: HTMLElement,
    attribute: string,
    id: string,
  ): HTMLElement | null => {
    const walk = (node: HTMLElement): HTMLElement | null => {
      if (
        node.hasAttribute?.(attribute)
        && node.getAttribute?.('data-id') === id
      ) {
        return node;
      }
      const children = (
        node as unknown as { children?: ArrayLike<HTMLElement> }
      ).children;
      if (children === undefined) return null;
      for (let index = 0; index < children.length; index += 1) {
        const hit = walk(children[index] as HTMLElement);
        if (hit !== null) return hit;
      }
      return null;
    };
    return walk(host);
  };

  const restoredSelectionTarget = (): HTMLElement | null => {
    if (listReturnIdentity === null) return null;
    if (listReturnIdentity.action) {
      const action = findDescendant(
        listView,
        DISCOVER_PANEL_ACTION_ATTR,
        listReturnIdentity.id,
      );
      if (action?.tagName === 'BUTTON' && !action.hasAttribute?.('disabled')) {
        return action;
      }
    }
    return findDescendant(
      listView,
      DISCOVER_PANEL_CARD_ATTR,
      listReturnIdentity.id,
    );
  };

  const currentListReturnTarget = (): HTMLElement | null =>
    containsNode(listView, listReturnTarget) || containsNode(headerActions, listReturnTarget)
      ? listReturnTarget
      : restoredSelectionTarget();

  const focusElement = (element: HTMLElement | null): void => {
    if (element === null || element.hasAttribute?.('disabled')) return;
    try {
      element.focus?.({ preventScroll: true });
    } catch {
      // Reduced/fake DOMs keep focus handoff best-effort.
    }
  };

  const readScrollPosition = () => readListScroll(scrollRoot);
  const restoreScrollPosition = (position: { top: number; left: number }): void =>
    restoreListScroll(scrollRoot, position);

  const catalogueAnchor = (target: HTMLElement | null): CatalogueAnchor | undefined => {
    if (catalogueGrid === null || target === null) return undefined;
    return { top: catalogueLayoutTop(target) - readScrollPosition().top, gridWidth: catalogueGrid.clientWidth };
  };

  // Opening or closing the dock changes the number of cards in each row.
  // Translate the scroll to the selected card's visible position in that layout.
  const alignCatalogueAnchor = (target: HTMLElement | null, anchor?: CatalogueAnchor): boolean => {
    if (target === null || anchor === undefined || catalogueGrid?.clientWidth === anchor.gridWidth) return false;
    restoreScrollPosition({
      top: catalogueLayoutTop(target) - anchor.top,
      left: listScrollPosition.left,
    });
    return true;
  };

  const restorePreviewPosition = (): HTMLElement | null => {
    const target = currentListReturnTarget();
    if (target !== null && !alignCatalogueAnchor(target, previewAnchor)) {
      restoreScrollPosition(listScrollPosition);
    }
    previewAnchor = undefined;
    listScrollPosition = readScrollPosition();
    return target;
  };

  const preview = mountListPreview({
    host: root,
    document: doc,
    scrollRoot,
    onOpen: (slug) => goToDetail(slug, true),
    restoreOnClose: () => {
      const target = restorePreviewPosition();
      if (target !== null) {
        updateListContinuity(continuityDocument, PACK_BROWSE_CONTINUITY_KEY, {
          scroll: listScrollPosition,
        });
        focusElement(target);
        return;
      }
      // A query or refresh may have removed the preview's opener.
      const focused = doc.activeElement as HTMLElement | null;
      if (containsNode(listView, focused) && !containsNode(preview.element, focused)) return;
      focusElement(listHost.querySelector?.<HTMLElement>(`[${DISCOVER_PANEL_SEARCH_ATTR}]`) ?? listView);
    },
  });

  // Mount both children ONCE — neither is torn down on the toggle, so the list's
  // browse state + the detail's resolved manifest both survive.
  const listMount = opts.mountList(
    listHost,
    (slug, opener) => goToDetail(slug, false, opener),
    (content, opener) => {
      ++focusGeneration;
      listReturnTarget = opener;
      listReturnIdentity = {
        id: content.id,
        action: opener.hasAttribute?.(DISCOVER_PANEL_ACTION_ATTR) === true,
      };
      listScrollPosition = readScrollPosition();
      previewAnchor = catalogueAnchor(opener);
      updateListContinuity(continuityDocument, PACK_BROWSE_CONTINUITY_KEY, {
        focusedId: content.id,
        focusKind: listReturnIdentity.action ? 'action' : 'card',
        scroll: listScrollPosition,
      });
      preview.open(content, opener);
      alignCatalogueAnchor(opener, previewAnchor);
    },
  );
  const catalogue = listMount.panel?.controls.parentElement;
  if (catalogue != null) {
    catalogueGrid = mountCatalogueWorkspace(doc, catalogue, preview.element);
    const beforeResults = catalogue.querySelector('.packs-catalogue-workspace');
    if (opts.listLine !== undefined) catalogue.insertBefore(opts.listLine, beforeResults);
    if (opts.listAlerts !== undefined) catalogue.insertBefore(opts.listAlerts, beforeResults);
  } else {
    if (opts.listLine !== undefined) listView.insertBefore(opts.listLine, listHost);
    if (opts.listAlerts !== undefined) listView.insertBefore(opts.listAlerts, listHost);
  }
  let catalogueToolbar: HTMLElement | null = null;
  const setInstalledOnly = listMount.setInstalledOnly;
  if (setInstalledOnly === undefined) {
    catalogueScope.remove();
    installedToggleError.remove();
  } else {
    const controls = listMount.panel?.controls;
    if (controls?.parentElement != null) {
      const parent = controls.parentElement;
      catalogueToolbar = doc.createElement('div');
      catalogueToolbar.className = 'packs-catalogue-toolbar';
      parent.insertBefore(catalogueToolbar, controls);
      catalogueToolbar.appendChild(catalogueScope);
      catalogueToolbar.appendChild(controls);
      parent.insertBefore(installedToggleError, catalogueToolbar.nextSibling);
    }
    const paintScope = (on: boolean): void => {
      installedOnly = on;
      installedToggle.setAttribute('aria-pressed', String(on));
      allPacks.setAttribute('aria-pressed', String(!on));
    };
    // The list decides the installed-first default when the roster arrives.
    listMount.onInstalledOnlyChange?.((on) => {
      if (!installedOnlyBusy) paintScope(on);
    });
    const changeScope = (on: boolean, button: HTMLButtonElement): void => {
      if (installedOnlyBusy) return;
      updateListContinuity(continuityDocument, PACK_BROWSE_CONTINUITY_KEY, {
        focusedId: on ? 'installed' : 'all',
        focusKind: 'installed-toggle',
        scroll: readScrollPosition(),
      });
      const previous = installedOnly;
      paintScope(on);
      installedToggleError.textContent = '';
      installedToggleError.hidden = true;
      // Keep the scope controls focusable while the source read is pending.
      installedOnlyBusy = true;
      installedToggle.setAttribute('aria-disabled', 'true');
      allPacks.setAttribute('aria-disabled', 'true');
      button.setAttribute('aria-busy', 'true');
      void setInstalledOnly(on)
        .catch(() => {
          paintScope(previous);
          installedToggleError.textContent = 'Recued could not switch. Try again.';
          installedToggleError.hidden = false;
        })
        .finally(() => {
          installedOnlyBusy = false;
          installedToggle.removeAttribute('aria-disabled');
          allPacks.removeAttribute('aria-disabled');
          button.removeAttribute('aria-busy');
        });
    };
    installedToggle.addEventListener('click', () => changeScope(true, installedToggle));
    allPacks.addEventListener('click', () => changeScope(false, allPacks));
  }
  const detailMount = opts.mountDetail(detailHost, handleSelection, {
    mount(opener, panel) {
      opener.addEventListener('click', () => { ++focusGeneration; });
      management.panel.appendChild(opener);
      if (management.trigger.parentElement !== headerActions) headerActions.appendChild(management.trigger);
      if (catalogueToolbar?.parentElement != null) {
        catalogueToolbar.parentElement.insertBefore(panel, catalogueToolbar.nextSibling);
      } else {
        listView.insertBefore(panel, listHost);
      }
    },
    openPack: goToDetail,
  });

  const paint = (): void => {
    const onDetail = active !== null;
    headerActions.hidden = onDetail;
    listView.hidden = onDetail;
    detailHost.hidden = !onDetail;
    opts.onCatalogueChange?.(!onDetail);
  };

  // The single funnel: the detail panel's own selection change (a row click we
  // drove, or its Back). Toggle the hosts + sync the hash.
  function handleSelection(slug: string | null): void {
    active = slug;
    paint();
    const generation = ++focusGeneration;
    if (slug === null) {
      // D-321 — back on the list: its program badges may be out of date.
      listMount.refreshPrograms?.();
      focusElement(
        currentListReturnTarget()
          ?? listHost.querySelector?.<HTMLElement>(`[${DISCOVER_PANEL_SEARCH_ATTR}]`)
          ?? firstFocusable(listHost)
          ?? listView,
      );
      restoreScrollPosition(listScrollPosition);
      updateListContinuity(continuityDocument, PACK_BROWSE_CONTINUITY_KEY, {
        ...(listReturnIdentity === null
          ? {}
          : {
              focusedId: listReturnIdentity.id,
              focusKind: listReturnIdentity.action ? 'action' : 'card',
            }),
        scroll: listScrollPosition,
      });
      listReturnTarget = null;
    } else {
      restoreScrollPosition({ top: 0, left: 0 });
      // The panel calls this selection hook immediately before it rebuilds the
      // detail. Defer one microtask so the new Back/primary control exists.
      void Promise.resolve().then(() => {
        if (active !== slug || focusGeneration !== generation) return;
        focusElement(firstFocusable(detailHost) ?? detailHost);
      });
    }
    opts.onNavigate?.(slug);
  }

  function goToDetail(slug: string, fromPreview = false, opener?: HTMLElement): void {
    setAddError(null);
    if (fromPreview) {
      // The preview has just hidden. Restore in full-width catalogue coordinates.
      restorePreviewPosition();
    } else if (active === null) {
      const focused = opener ?? (doc!.activeElement as HTMLElement | null);
      const focusedInList = (containsNode(listView, focused) || containsNode(headerActions, focused))
        && !containsNode(preview.element, focused) ? focused : null;
      if (focusedInList !== null) {
        listReturnTarget = focusedInList;
        const focusedId = listReturnTarget.getAttribute?.('data-id') ?? null;
        const isAction = listReturnTarget.hasAttribute?.(
          DISCOVER_PANEL_ACTION_ATTR,
        ) === true;
        const isCard = listReturnTarget.hasAttribute?.(
          DISCOVER_PANEL_CARD_ATTR,
        ) === true;
        listReturnIdentity = focusedId === slug && (isAction || isCard)
          ? { id: slug, action: isAction }
          : null;
      } else if (listReturnIdentity?.id !== slug) {
        listReturnTarget = null;
        listReturnIdentity = preview.activeId() === null ? null : { id: slug, action: false };
      }
      if (preview.activeId() !== null) {
        // An explicit action from the list owns this navigation.
        const target = currentListReturnTarget();
        const anchor = catalogueAnchor(target);
        listScrollPosition = readScrollPosition();
        preview.close(false);
        previewAnchor = undefined;
        alignCatalogueAnchor(target, anchor);
      }
      listScrollPosition = readScrollPosition();
    }
    if (active === null) {
      updateListContinuity(continuityDocument, PACK_BROWSE_CONTINUITY_KEY, {
        focusedId: slug,
        focusKind: listReturnTarget === add?.trigger ? 'add-pack'
          : listReturnIdentity?.action === true ? 'action' : 'card',
        scroll: listScrollPosition,
      });
    }
    // Drive the panel; its onSelectSlug → handleSelection does the toggle + hash.
    detailMount.clickSelectPack(slug);
  }

  // Drive the panel to deselect (its Back does the same) so its selection +
  // the surface's view stay in lockstep; the panel's onSelectSlug(null) →
  // handleSelection(null) is the single funnel that toggles + syncs the hash.
  const backToList = (): void => detailMount.clickBackToList();

  // Initial paint — a deep-link opens the detail directly (the panel was mounted
  // with `initialSlug`, so it already shows it); no `onNavigate` (hash matches).
  let disposed = false;
  paint();
  if (active === null && rememberedList !== null) {
    const generation = ++focusGeneration;
    const ownsRestore = (): boolean =>
      !disposed && active === null && focusGeneration === generation;
    const rememberedHeaderControl = rememberedList.focusKind === 'installed-toggle'
      ? rememberedList.focusedId === 'all' ? allPacks : installedToggle
      : rememberedList.focusKind === 'add-pack' ? add?.trigger ?? null : null;
    // Header controls are ready as soon as the route mounts. The position of
    // a returning card can be restored once the catalogue has read that page.
    if (rememberedHeaderControl !== null) void Promise.resolve().then(() => {
      if (ownsRestore()) focusElement(rememberedHeaderControl);
    });
    const restoreInitialList = (): void => {
      if (!ownsRestore()) return;
      restoreScrollPosition(listScrollPosition);
      if (rememberedList.focusKind === 'card' || rememberedList.focusKind === 'action') {
        focusElement(restoredSelectionTarget());
      }
    };
    const listLoaded = listMount.whenLoaded?.(ownsRestore);
    if (listLoaded === undefined) void Promise.resolve().then(restoreInitialList);
    else void listLoaded.then(restoreInitialList, () => {});
  } else if (active !== null) {
    restoreScrollPosition({ top: 0, left: 0 });
    const initialSlug = active;
    const generation = ++focusGeneration;
    const stillInitialDetail = (): boolean =>
      !disposed
      && active === initialSlug
      && focusGeneration === generation;
    const focusInitialDetail = (): void => {
      if (
        !stillInitialDetail()
        || containsNode(
          detailHost,
          (doc as unknown as { activeElement?: HTMLElement | null })
            .activeElement ?? null,
        )
      ) return;
      focusElement(firstFocusable(detailHost) ?? detailHost);
    };
    void Promise.resolve().then(focusInitialDetail);
    const detailLoaded = detailMount.whenLoaded?.();
    if (detailLoaded !== undefined) {
      void detailLoaded.then(() => {
        if (!stillInitialDetail()) return;
        const focused = (
          doc as unknown as { activeElement?: HTMLElement | null }
        ).activeElement ?? null;
        // The first pass deliberately owns the stable host while the detail is
        // loading. Upgrade only that ownership; never steal a user's later move.
        if (focused !== detailHost) return;
        focusElement(firstFocusable(detailHost) ?? detailHost);
      }, () => {});
    }
  }

  return {
    activeSlug: () => active,
    goToDetail,
    backToList,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      preview.dispose();
      detailMount.dispose();
      listMount.dispose();
      try {
        opts.root.removeChild(root);
      } catch {
        root.remove();
      }
    },
  };
};

const STYLES_MARKER = 'data-recued-packs-surface-styles';
const ensureStyles = (doc: Document): void => {
  if (doc.head?.querySelector?.(`style[${STYLES_MARKER}]`) != null) return;
  const style = doc.createElement('style');
  style.setAttribute(STYLES_MARKER, '');
  style.textContent = `${PACKS_SURFACE_STYLES}\n${LIST_PREVIEW_STYLES}`;
  doc.head?.appendChild?.(style);
};

const catalogueWorkspace = `[${PACKS_SURFACE_HOST_ATTR}] .packs-catalogue-workspace`;
const dockedCatalogue = `${catalogueWorkspace}:has(> [${LIST_PREVIEW_ATTR}]:not([hidden]))`;

export const PACKS_SURFACE_STYLES = `
[${PACKS_SURFACE_HOST_ATTR}] {
  box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; color: var(--fg);
}
[${PACKS_SURFACE_LIST_ATTR}], [${PACKS_SURFACE_DETAIL_ATTR}] {
  box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%;
}
[${PACKS_SURFACE_LIST_ATTR}] > *, [${PACKS_SURFACE_DETAIL_ATTR}] > * {
  min-width: 0; max-width: 100%;
}
[${PACKS_SURFACE_LIST_ATTR}][hidden], [${PACKS_SURFACE_DETAIL_ATTR}][hidden] { display: none; }
${catalogueWorkspace}, ${catalogueWorkspace} > .packs-catalogue-results { display: contents; }
@media ${PACK_REVIEW_MEDIA} {
  ${dockedCatalogue} {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 340px);
    align-items: start;
    gap: 20px;
  }
  ${dockedCatalogue} > .packs-catalogue-results {
    display: grid; align-content: start; min-width: 0; gap: 16px;
  }
  ${dockedCatalogue} > [${LIST_PREVIEW_ATTR}] {
    position: sticky; align-self: start; z-index: auto; inset: 16px auto auto;
    width: 100%; max-height: calc(100dvh - var(--wc-header-height, 56px) - 32px);
    border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
    box-shadow: none;
  }
}
[data-recued-packs-route] .packs-catalogue-header-actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
}
.packs-catalogue-header-actions:is([hidden], :empty) { display: none; }
.packs-catalogue-trigger, [${PACKS_SURFACE_LIST_ATTR}] .discover-filter-trigger {
  box-sizing: border-box; min-height: 40px; padding-inline: 12px;
}
[${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-pane {
  box-sizing: border-box; display: grid; align-items: start; justify-items: start; gap: 8px;
  max-width: min(100%, 640px); margin-block-end: 10px; padding: 10px;
  border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
  background: var(--surface);
}
[${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-pane[hidden] { display: none; }
.packs-catalogue-health { width: 100%; min-width: 0; }
.packs-catalogue-health:empty { display: none; }
.packs-catalogue-health > .packs-route-sign-ins > details { margin: 0; }
[${PACKS_SURFACE_LIST_ATTR}] .packs-surface-add {
  display: flex; width: 100%; gap: 8px; align-items: center;
}
[${PACKS_SURFACE_LIST_ATTR}] .packs-surface-add-input {
  box-sizing: border-box; flex: 1 1 240px; min-width: 0; font: inherit;
  font-size: 13px; color: var(--fg); background: var(--surface);
  border: 1px solid var(--border-strong); border-radius: var(--wc-radius, 6px);
  min-height: 40px; padding: 8px 11px;
}
[${PACKS_SURFACE_LIST_ATTR}] .packs-surface-add-input:focus-visible {
  outline: none; border-color: var(--accent); box-shadow: var(--wc-ring);
}
[${PACKS_SURFACE_ADD_ERROR_ATTR}], [${PACKS_SURFACE_INSTALLED_ONLY_ERROR_ATTR}] {
  margin: 0; font-size: 12px; color: var(--danger);
}
[${PACKS_SURFACE_LIST_ATTR}] [data-discover-compact-filters] { gap: 10px; }
[${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-toolbar {
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px 12px;
}
[${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-scope {
  box-sizing: border-box; display: inline-flex; align-items: stretch; gap: 2px; justify-self: start;
  border: 1px solid var(--border); padding: 2px; border-radius: var(--wc-radius, 8px);
  background: var(--surface-sunk, var(--surface));
}
.packs-catalogue-scope > button {
  box-sizing: border-box; min-height: 34px; min-width: 0; padding: 4px 12px;
  border: 1px solid transparent; border-radius: calc(var(--wc-radius, 8px) - 2px);
  font: inherit; font-size: 13px; color: var(--fg-muted); background: transparent; cursor: pointer;
}
.packs-catalogue-scope > button:hover { color: var(--fg); }
.packs-catalogue-scope > button[aria-pressed="true"] {
  border-color: var(--border); background: var(--surface); color: var(--fg); font-weight: 650;
}
.packs-catalogue-scope > button[aria-disabled="true"] { cursor: progress; opacity: .72; }
.packs-catalogue-scope > button:focus-visible {
  outline: none; border-color: var(--accent); box-shadow: var(--wc-ring);
}
[${PACKS_SURFACE_LIST_ATTR}] [data-discover-compact-filters] .discover-controls {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px;
  padding: 0; border: 0; background: transparent;
}
[${PACKS_SURFACE_LIST_ATTR}] [data-discover-compact-filters] .discover-search { width: 100%; }
[${PACKS_SURFACE_LIST_ATTR}] .discover-filter-panel {
  box-sizing: border-box; display: grid; gap: 8px; padding: 10px 12px; min-width: 0;
  border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px); background: var(--surface);
}
[${PACKS_SURFACE_LIST_ATTR}] .discover-filter-panel[hidden] { display: none; }
[${PACKS_SURFACE_LIST_ATTR}] .discover-filter-order {
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px;
}
[${PACKS_SURFACE_LIST_ATTR}] .discover-filter-order .discover-sort { flex: 0 1 auto; }
[${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-results .discover-grid { align-items: stretch; }
[${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-results .discover-card {
  grid-template-rows: auto 1fr auto; align-items: start; padding: 12px; gap: 6px;
}
[${PACKS_SURFACE_LIST_ATTR}] .discover-card-foot { grid-row: 3; }
[${PACKS_SURFACE_LIST_ATTR}] .discover-action--installed {
  color: var(--fg); cursor: pointer;
}
[${PACKS_SURFACE_LIST_ATTR}] .discover-action--installed:hover { border-color: var(--accent); }
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  [${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-toolbar {
    padding: 10px; border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 12px); background: var(--surface);
  }
}
@media (max-width: 680px) {
  [${PACKS_SURFACE_LIST_ATTR}] .packs-catalogue-toolbar { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px), (pointer: coarse) {
  .packs-catalogue-trigger,
  [${PACKS_SURFACE_LIST_ATTR}] :is(.discover-search,.discover-filter-trigger,.discover-sort,.discover-action,
    .packs-surface-add-input,.packs-surface-add-submit) { min-height: 44px; }
  .packs-catalogue-scope > button { min-height: 40px; }
}
`;
