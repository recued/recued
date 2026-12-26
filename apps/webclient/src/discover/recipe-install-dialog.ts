/** Discover deps box — the recipe install consent dialog.
 *
 *  Recipes install standalone, but a recipe HARD-depends on the Tier-P packs
 *  whose ops it uses (`recipe.depends_on`). Installing the recipe alone leaves it
 *  born-degraded until those packs are present, so — per the owner — the install
 *  is a consent step that DISCLOSES the dependency packs and CO-INSTALLS the
 *  missing ones in the same dialog (not a chain of hand-offs). A recipe with
 *  nothing missing skips this (one-click, handled by the caller), unless a link
 *  asked for it: then this is the owner's say, with what the recipe does.
 *
 *  It brings in any pack of the marketplace, on the server's roster or not,
 *  whose install asks nothing that this dialog doesn't (`pack-choices.ts`).
 *  Another one's row links to its own page, whose dialog asks the rest
 *  (`shell/pack-install-offer.ts`), and the dialog says the recipe can't run
 *  without it.
 *
 *  The dialog OWNS the install: on confirm it installs each checked missing pack
 *  (`installPack`), then the recipe (`installRecipe`), whose own questions come
 *  before the first pack (`packs-first.ts`), showing progress + per-step errors
 *  inline, and fires `onInstalled` on success so the caller can reconcile its
 *  roster. Last it offers to connect each service that the recipe's packs sign in
 *  to and that has no connection yet. House-style DOM (className + data-* +
 *  per-el listeners + appendChild) — drives under the routes' fake document and a
 *  real browser alike.
 *
 *  ── What a row asks (D-182 §7.1/§7.2, D-194) ─────────────────────────
 *  A co-installed dep pack IS a pack install, so its row shows what the direct
 *  pack install shows: the connection it will use (`renderInstallConnectPicker`),
 *  and the {Access × Audience} grant picker (`renderInstallGrantPicker`). Access
 *  starts where the owner's own AI can use the recipe being installed, else at
 *  `read`; the Audience checklist defaults to `You`. A pure-`cli` dep with no
 *  recipes has nothing to grant, so no grant picker.
 */

import {
  ACCESS_LABEL,
  INSTALL_GRANT_ACCESS_OPTION_ATTR,
  INSTALL_GRANT_AUDIENCE_DETAIL_OPTION_ATTR,
  INSTALL_GRANT_SCOPE_OPTION_ATTR,
  installAudienceFromLegacyScope,
  renderInstallGrantPicker,
  resolveInstallAudienceSelection,
  type InstallGrantPickerModel,
} from '../settings/install-grant-picker.js';
import {
  INSTALL_CONNECT_ALSO_ATTR,
  INSTALL_CONNECT_CANDIDATE_ATTR,
  INSTALL_CONNECT_CUSTOMIZE_ATTR,
  INSTALL_CONNECT_NONE_ATTR,
  alsoConnectsNote,
  connectionSetUpByInstall,
  renderInstallConnectPicker,
  resolveChosenConnection,
} from '../settings/install-connect-picker.js';
import { grantNamer, permissionsInWords } from '../settings/install-names.js';
import { renderInstallRecipeList } from '../settings/install-recipe-list.js';
import {
  dependencyPacksToChoose,
  installDialogGrantModel,
  neededDependencyAccess,
  resolveInstallDialogAccess,
  type InstallDependencyPack,
} from '../settings/packs-install-dialog.js';
import { readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import { wireFocusTrap, type FocusTrapHandle } from '@recued/ui-shared';
import {
  declaredConnectionSlots,
  type InstallAccessTier,
  type InstallAudienceSelection,
  type InstallGrantSelection,
  type InstallScopeWho,
  type PackDependencyInstallScope,
} from '@recued/contracts';

import type { PackSignInsView } from '../connections/sign-in-grid-controls.js';
import { PACK_INSTALL_OFFER_REF_ATTR, packInstallOfferHref } from '../shell/pack-install-offer.js';
import { hasRecipe, permissionsOf, recordsNeeds, startAccess, type NeededPack, type PackChoices } from './pack-choices.js';
import { servicesToConnect, type ServiceToConnect } from './services-to-connect.js';

export const RECIPE_DIALOG_ATTR = 'data-recued-recipe-dialog';
export const RECIPE_DIALOG_DEP_ATTR = 'data-recued-recipe-dialog-dep';
export const RECIPE_DIALOG_INSTALL_ATTR = 'data-recued-recipe-dialog-install';
export const RECIPE_DIALOG_CANCEL_ATTR = 'data-recued-recipe-dialog-cancel';
export const RECIPE_DIALOG_ERROR_ATTR = 'data-recued-recipe-dialog-error';
export const RECIPE_DIALOG_DEP_TOGGLE_ATTR =
  'data-recued-recipe-dialog-dep-toggle';
/** What a pack's row says about its install, beside or in place of the choice. */
export const RECIPE_DIALOG_DEP_NOTE_ATTR = 'data-recued-recipe-dialog-dep-note';
/** The last step's link to the form that connects a service. */
export const RECIPE_DIALOG_CONNECT_ATTR = 'data-recued-recipe-dialog-connect';
const RECIPE_DIALOG_DEP_CONTROL_ATTR =
  'data-recued-recipe-dialog-dep-control';
/** What tells the dialog's controls apart. A repaint builds each anew: the one with the same values gets the focus back. */
const CONTROL_ATTRS = [
  RECIPE_DIALOG_INSTALL_ATTR,
  RECIPE_DIALOG_CANCEL_ATTR,
  RECIPE_DIALOG_DEP_TOGGLE_ATTR,
  RECIPE_DIALOG_DEP_CONTROL_ATTR,
  INSTALL_GRANT_ACCESS_OPTION_ATTR,
  'data-access',
  INSTALL_GRANT_SCOPE_OPTION_ATTR,
  'data-scope',
  INSTALL_GRANT_AUDIENCE_DETAIL_OPTION_ATTR,
  'data-audience-kind',
  'data-audience-id',
  INSTALL_CONNECT_CUSTOMIZE_ATTR,
  INSTALL_CONNECT_CANDIDATE_ATTR,
  INSTALL_CONNECT_NONE_ATTR,
  INSTALL_CONNECT_ALSO_ATTR,
] as const;
const RECIPE_DIALOG_DESKTOP_MEDIA =
  '(min-width: 1280px) and (min-height: 560px) and (hover: hover) and (pointer: fine)';

export interface RecipeDialogRecipe {
  recipe_id: string;
  name: string;
  publisher_id: string;
  version: number;
  /** What it does: the dialog's first sentence when no pack is missing. */
  description: string;
}

/** The install of a pack as the owner chose it here, as `packs.installBySlug` takes it. */
export interface PackInstall {
  slug: string;
  granted_permissions: readonly string[];
  expected_manifest_hash?: string;
  install_scope?: InstallGrantSelection;
  dependency_install_scopes?: readonly PackDependencyInstallScope[];
  chosen_connection?: string;
  also_connections?: readonly string[];
}

/** One this dialog can bring in. */
type PackToBringIn = NeededPack & { readonly choices: PackChoices };

export interface DialogInstallOutcome {
  ok: boolean;
  message?: string;
  /** Cancelled before it was sent, at the warning of what it would let an AI
   *  automation's records start (D-410 ruling 17) or at the question before it
   *  replaces a recipe of the owner's own (D-182): nothing failed, so the dialog
   *  says nothing and stays open for another try. */
  cancelled?: boolean;
}

export interface MountRecipeInstallDialogOptions {
  host: HTMLElement;
  document?: Document;
  /** The Discover catalogue scroller to return to after a desktop review. */
  scrollRoot?: HTMLElement;
  /** Install one dependency pack. */
  installPack: (install: PackInstall) => Promise<DialogInstallOutcome>;
  /** Install the recipe by slug (the existing `recipe.installBySlug`).
   *  `bringInPacks` runs once the owner has answered what the install asks, before
   *  the recipe is sent; it answers false when one did not go in, and the recipe is
   *  not sent then. */
  installRecipe: (recipe_id: string, bringInPacks?: () => Promise<boolean>) => Promise<DialogInstallOutcome>;
  /** Fired after a fully-successful install (recipe + any co-installed packs)
   *  so the caller can re-list + reconcile install-state. */
  onInstalled?: (recipe_id: string) => void;
  /** Restore focus to the current replacement for the recipe's Discover
   *  action. The browse panel repaints after handing off, so the original DOM
   *  opener is detached before this dialog closes. Omit for a stable opener;
   *  the shared focus trap then restores that element directly. */
  returnFocus?: (recipe_id: string) => void;
  /** Open a pack's own page. Without it, a pack's link is a plain link there. */
  openPack?: (slug: string) => void;
  /** Humanize a service_kind slug for the type badge. */
  serviceKindLabel?: (kind: string) => string;
  /** D-182 §7.1 — the program-access dialog (`cli-grant-dialog.ts`), so a pack
   *  this install brings in that runs a program on the server asks which of its
   *  actions to allow, as an install from Packs does. Without it those actions
   *  stay off (cli reachability fails closed) until the owner turns them on in
   *  the pack's Access tab, and the recipe's first run is refused. */
  programAccess?: RecipeInstallProgramAccess;
  /** `packs.connections.signins`, for the last step: which of the recipe's packs
   *  have no connection to sign in with. Without it there is no such step. */
  listSignIns?: () => Promise<PackSignInsView>;
}

/** The two calls of `CliGrantDialogMount` this dialog uses. */
export interface RecipeInstallProgramAccess {
  /** The program actions there are before the install; null when unreadable. */
  snapshot(): Promise<ReadonlySet<string> | null>;
  /** After a successful install: ask about every program action added since. */
  openForNewTools(before: ReadonlySet<string>): Promise<void>;
}

export interface RecipeInstallDialogMount {
  open(recipe: RecipeDialogRecipe, deps: readonly NeededPack[]): void;
  isOpen(): boolean;
  /** Slugs currently checked for co-install. */
  getSelectedPacks(): string[];
  togglePack(slug: string): void;
  /** The derived grant model for a dep; null means no grantable op or tool. */
  getDepGrantModel(slug: string): InstallGrantPickerModel | null;
  /** Legacy single-scope projection of the effective Audience. */
  getDepScope(slug: string): InstallScopeWho;
  setDepScope(slug: string, scope: InstallScopeWho): void;
  /** The effective Access tier for a dep, or null when it has no picker. */
  getDepAccess(slug: string): InstallAccessTier | null;
  setDepAccess(slug: string, access: InstallAccessTier): void;
  clickInstall(): Promise<void>;
  clickCancel(): void;
  isBusy(): boolean;
  getError(): string | null;
  dispose(): void;
}

export const mountRecipeInstallDialog = (
  opts: MountRecipeInstallDialogOptions,
): RecipeInstallDialogMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error('mountRecipeInstallDialog: no document available — pass opts.document');
  }
  const kindLabel = opts.serviceKindLabel ?? ((k: string) => k);
  const desktop = doc.defaultView?.matchMedia?.(RECIPE_DIALOG_DESKTOP_MEDIA);

  let recipe: RecipeDialogRecipe | null = null;
  let deps: readonly NeededPack[] = [];
  /** The recipe is in, and these are still to connect: the last step. */
  let next: { recipe: RecipeDialogRecipe; services: readonly ServiceToConnect[] } | null = null;
  /** The program actions before this recipe's packs install: taken when the
   *  dialog opens with packs to bring in, so a retry after a failed step still
   *  diffs against the state before the first pack landed. */
  let programsBefore: Promise<ReadonlySet<string> | null> | undefined;
  let selected = new Set<string>();
  let busy = false;
  let error: string | null = null;
  let disposed = false;
  let renderedBox: HTMLElement | null = null;
  let renderedReview: HTMLElement | null = null;
  let returnScroll: ListScrollPosition | undefined;
  let focusTrap: FocusTrapHandle | null = null;

  const hasAttr = (element: HTMLElement, name: string): boolean =>
    element.getAttribute?.(name) !== null;

  const walkElements = (
    parent: HTMLElement,
    visit: (element: HTMLElement) => void,
  ): void => {
    for (const child of Array.from(parent.children ?? [])) {
      const element = child as HTMLElement;
      visit(element);
      walkElements(element, visit);
    }
  };

  const controlId = (element: HTMLElement): string | null => {
    const values = CONTROL_ATTRS.map((name) => element.getAttribute?.(name) ?? null);
    return values.every((value) => value === null) ? null : JSON.stringify(values);
  };

  const captureFocus = (): 'dialog' | 'review' | { readonly control: string } | null => {
    const active = doc.activeElement as HTMLElement | null | undefined;
    if (active === null || active === undefined) return null;
    if (active === renderedBox) return 'dialog';
    if (active === renderedReview) return 'review';
    const control = controlId(active);
    return control === null ? null : { control };
  };

  const revealControl = (element: HTMLElement): void => {
    const target = element.closest('label') ?? element;
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const focusControl = (matches: (element: HTMLElement) => boolean): void => {
    if (renderedBox === null) return;
    const found: HTMLElement[] = [];
    walkElements(renderedBox, (element) => {
      if (matches(element)) found.push(element);
    });
    const [target] = found;
    target?.focus?.({ preventScroll: true });
    if (desktop?.matches && target?.closest('.recipe-dialog-dependency-pane')) {
      revealControl(target);
    }
  };

  const restoreFocus = (snapshot: ReturnType<typeof captureFocus>): void => {
    if (snapshot === null || renderedBox === null) return;
    if (snapshot === 'dialog' || snapshot === 'review') {
      const target = snapshot === 'review' && desktop?.matches ? renderedReview : renderedBox;
      target?.focus({ preventScroll: true });
      return;
    }
    focusControl((element) => controlId(element) === snapshot.control);
  };

  // Per-dep grant state (§7.1/§7.2). `grantModels` and `starts` are derived once
  // per open() from each dep's choices (null ⇒ no grantable op/tool ⇒ no picker).
  // The pick maps hold the owner's RAW choice; the effective value is resolved
  // through the model (access is clamped to an offered tier; scope defaults to
  // the safe `owner`).
  let grantModels = new Map<string, InstallGrantPickerModel | null>();
  let starts = new Map<string, InstallAccessTier>();
  const accessPicks = new Map<string, InstallAccessTier>();
  const audiencePicks = new Map<string, InstallAudienceSelection>();
  // The connection each pack uses, as the owner picked it: `undefined` is "not now".
  const connectionPicks = new Map<string, string | undefined>();
  const connectionsShown = new Set<string>();
  const sharedUnticked = new Map<string, Set<string>>();
  const forgetPicks = (): void => {
    for (const picks of [accessPicks, audiencePicks, connectionPicks, connectionsShown, sharedUnticked]) picks.clear();
  };

  const grantModelFor = (slug: string): InstallGrantPickerModel | null =>
    grantModels.get(slug) ?? null;
  /** Effective Access — the pick, or where the choice starts (`startAccess`). */
  const accessFor = (slug: string, model: InstallGrantPickerModel): InstallAccessTier =>
    resolveInstallDialogAccess(accessPicks.get(slug) ?? starts.get(slug), model);
  /** Effective Audience — the pick, or owner-only (the safe default). */
  const audienceFor = (slug: string): InstallAudienceSelection =>
    resolveInstallAudienceSelection(audiencePicks.get(slug));
  const scopeFor = (slug: string): InstallScopeWho => {
    const audience = audienceFor(slug);
    if (audience.all_customers && audience.all_other_contracts) return 'all_contracts';
    if (audience.all_customers) return 'all_customers';
    if (audience.all_other_contracts) return 'all_other_contracts';
    return 'owner';
  };

  /** The `install_scope` a co-install sends: the owner's {Access × Audience}
   *  pick for any dep with grantable composition ops or recipe tools. */
  const installScopeForDep = (dep: NeededPack): InstallGrantSelection | undefined => {
    const model = grantModelFor(dep.pack);
    if (model === null) return undefined;
    return { access: accessFor(dep.pack, model), audience: audienceFor(dep.pack) };
  };
  /** The pick in the pack's own row here, where it is ticked: then its row decides. */
  const pickedInItsRow = (slug: string): InstallGrantSelection | undefined => {
    const row = selected.has(slug) ? deps.find((dep) => dep.pack === slug) : undefined;
    return row === undefined ? undefined : installScopeForDep(row);
  };
  /** The packs `dep` brings in new, each at what the install needs from it, for
   *  whoever `dep` is for: Install all, as the Packs page does it (D-346 ruling 1). */
  const broughtInBy = (dep: NeededPack): Array<{ pack: InstallDependencyPack; scope: InstallGrantSelection }> =>
    dependencyPacksToChoose(dep.choices?.preview).map((pack) => ({
      pack,
      scope: pickedInItsRow(pack.pack_slug)
        ?? { access: neededDependencyAccess(pack), audience: audienceFor(dep.pack) },
    }));
  /** In by now, by itself or with another one that went in from here: an install that chooses for it is refused. */
  const isIn = (slug: string): boolean => deps.some((dep) => dep.installed
    && (dep.pack === slug || dependencyPacksToChoose(dep.choices?.preview).some((pack) => pack.pack_slug === slug)));
  /** The connection `dep` will use: the owner's pick, or the first that fits. */
  const connectionFor = ({ pack, choices }: NeededPack): string | undefined =>
    resolveChosenConnection(
      { touched: connectionPicks.has(pack), pick: connectionPicks.get(pack) },
      choices?.connect?.candidates ?? [],
    );
  const installOf = (dep: PackToBringIn): PackInstall => {
    const { choices } = dep;
    const install_scope = installScopeForDep(dep);
    const others = broughtInBy(dep)
      .filter(({ pack }) => !isIn(pack.pack_slug))
      .map(({ pack, scope }) => ({ pack_slug: pack.pack_slug, install_scope: scope }));
    const chosen = connectionFor(dep);
    const shared = chosen === undefined ? [] : (choices.preview.shared_connections ?? [])
      .map(({ connection_name }) => connection_name)
      .filter((name) => name !== chosen && sharedUnticked.get(dep.pack)?.has(name) !== true);
    return {
      slug: dep.pack,
      granted_permissions: permissionsOf(choices),
      ...(choices.review_hash !== undefined ? { expected_manifest_hash: choices.review_hash } : {}),
      ...(install_scope !== undefined ? { install_scope } : {}),
      ...(others.length > 0 ? { dependency_install_scopes: others } : {}),
      ...(chosen !== undefined ? { chosen_connection: chosen } : {}),
      ...(shared.length > 0 ? { also_connections: shared } : {}),
    };
  };

  const root = doc.createElement('div');
  root.setAttribute(RECIPE_DIALOG_ATTR, '');
  root.className = 'recipe-dialog-backdrop';
  root.hidden = true;
  opts.host.appendChild(root);

  const clear = (el: HTMLElement): void => {
    while (el.firstChild) el.removeChild(el.firstChild);
  };

  const coInstallable = (): PackToBringIn[] =>
    deps.filter((d): d is PackToBringIn => !d.installed && d.choices !== undefined);
  const listed = (names: readonly string[]): string => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
  /** The dialog's first sentence: the packs to get first are the ones it can't bring in. */
  const introText = (r: RecipeDialogRecipe): string => {
    if (deps.every((d) => d.installed)) return r.description;
    const names = deps.filter((d) => !d.installed && d.choices === undefined).map((d) => d.name);
    return names.length === 0
      ? 'Install this Recipe along with the Packs it needs.'
      : `Get ${listed(names)} first: this Recipe can’t run without ${names.length === 1 ? 'it' : 'them'}.`;
  };

  const renderBox = (label: string): HTMLElement => {
    const box = doc.createElement('div');
    box.className = 'recipe-dialog-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', label);
    box.setAttribute('tabindex', '-1');
    renderedBox = box;
    return box;
  };

  const renderText = (tag: 'h2' | 'p', className: string, text: string): HTMLElement => {
    const element = doc.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };

  const renderCancel = (text: string): HTMLButtonElement => {
    const cancel = doc.createElement('button') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.setAttribute(RECIPE_DIALOG_CANCEL_ATTR, '');
    cancel.className = 'recipe-dialog-btn';
    cancel.textContent = text;
    cancel.disabled = busy;
    cancel.addEventListener('click', () => clickCancel());
    return cancel;
  };

  /** The last step: the recipe is in, and can't run until these are connected. */
  const renderNext = (name: string, services: readonly ServiceToConnect[]): void => {
    const title = `${name} is installed`;
    const box = renderBox(title);
    box.className += ' recipe-dialog-box--connect';
    box.appendChild(renderText('h2', 'recipe-dialog-title', title));
    box.appendChild(renderText(
      'p', 'recipe-dialog-intro', `Connect ${listed(services.map((service) => service.name))} before you use it.`,
    ));
    const foot = doc.createElement('div');
    foot.className = 'recipe-dialog-foot';
    foot.appendChild(renderCancel('Later'));
    for (const service of services) {
      const link = doc.createElement('a');
      link.className = 'recipe-dialog-btn recipe-dialog-btn--primary recipe-dialog-connect';
      link.setAttribute('href', service.href);
      link.setAttribute(RECIPE_DIALOG_CONNECT_ATTR, '');
      link.textContent = `Connect ${service.name}`;
      foot.appendChild(link);
    }
    box.appendChild(foot);
    root.appendChild(box);
  };

  const render = (opening = false): void => {
    const focusBeforeRender = opening ? null : captureFocus();
    const reviewScroll = opening ? 0 : renderedReview?.scrollTop ?? 0;
    root.hidden = !isOpen();
    clear(root);
    renderedBox = null;
    renderedReview = null;
    if (next !== null) renderNext(next.recipe.name, next.services);
    if (recipe === null) return;

    const box = renderBox(`Install ${recipe.name}`);

    const review = doc.createElement('div');
    review.className = 'recipe-dialog-review';
    review.setAttribute('role', 'region');
    review.setAttribute('aria-label', 'Recipe installation review');
    if (desktop?.matches) review.setAttribute('tabindex', '0');
    renderedReview = review;
    const dependencyPane = doc.createElement('div');
    dependencyPane.className = 'recipe-dialog-dependency-pane';
    review.appendChild(dependencyPane);

    dependencyPane.appendChild(renderText('h2', 'recipe-dialog-title', `Install ${recipe.name}`));
    dependencyPane.appendChild(renderText('p', 'recipe-dialog-meta', `${recipe.publisher_id} · v${recipe.version}`));
    dependencyPane.appendChild(renderText('p', 'recipe-dialog-intro', introText(recipe)));

    // ── Dependencies ────────────────────────────────────────────────
    if (deps.length > 0) {
      const depsHead = doc.createElement('h3');
      depsHead.className = 'recipe-dialog-section-title';
      depsHead.textContent = 'This Recipe uses these Packs';
      dependencyPane.appendChild(depsHead);

      const list = doc.createElement('div');
      list.className = 'recipe-dialog-deps';
      for (const dep of deps) {
        list.appendChild(renderDepRow(dep));
      }
      dependencyPane.appendChild(list);
    }

    const decision = doc.createElement('div');
    decision.className = 'recipe-dialog-decision';
    const n = coInstallable().filter((d) => selected.has(d.pack)).length;
    if (coInstallable().length > 0) {
      const summary = doc.createElement('p');
      summary.className = 'recipe-dialog-selection';
      summary.setAttribute('role', 'status');
      summary.textContent = `${n} ${n === 1 ? 'Pack' : 'Packs'} selected`;
      decision.appendChild(summary);
    }
    if (error !== null) {
      const err = doc.createElement('p');
      err.setAttribute(RECIPE_DIALOG_ERROR_ATTR, '');
      err.setAttribute('role', 'alert');
      err.className = 'recipe-dialog-error';
      err.textContent = error;
      decision.appendChild(err);
    }

    // ── Actions ─────────────────────────────────────────────────────
    const foot = doc.createElement('div');
    foot.className = 'recipe-dialog-foot';

    const install = doc.createElement('button') as HTMLButtonElement;
    install.type = 'button';
    install.setAttribute(RECIPE_DIALOG_INSTALL_ATTR, '');
    install.className = 'recipe-dialog-btn recipe-dialog-btn--primary';
    if (busy) {
      // Keep the command that owns the RPC keyboard-focusable. State guards
      // duplicate activation; ARIA communicates the lock without ejecting the
      // owner to <body> when this re-render replaces the button.
      install.setAttribute('aria-disabled', 'true');
      install.setAttribute('aria-busy', 'true');
    }
    install.textContent = busy
      ? 'Installing…'
      : n === 0
        ? 'Install recipe'
        : `Install recipe + ${n} pack${n === 1 ? '' : 's'}`;
    install.addEventListener('click', () => void clickInstall());

    foot.appendChild(renderCancel('Cancel'));
    foot.appendChild(install);
    decision.appendChild(foot);
    review.appendChild(decision);
    box.appendChild(review);

    root.appendChild(box);
    if (desktop?.matches) review.scrollTop = reviewScroll;
    restoreFocus(focusBeforeRender);
  };

  /** The link to the page of a pack this dialog can't bring in. */
  const renderGetPack = (dep: NeededPack): HTMLElement => {
    const link = doc.createElement('a');
    link.className = 'recipe-dialog-btn recipe-dialog-dep-get';
    link.setAttribute('href', packInstallOfferHref(dep.pack_ref));
    link.setAttribute(PACK_INSTALL_OFFER_REF_ATTR, dep.pack_ref);
    if (busy) link.setAttribute('aria-disabled', 'true');
    link.textContent = `Get ${dep.name}`;
    link.addEventListener('click', (event) => {
      if (busy) {
        event.preventDefault();
        return;
      }
      if (opts.openPack === undefined || event.button > 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      // Closed first, so coming back finds the recipe's own card.
      close();
      opts.openPack(dep.pack);
    });
    return link;
  };

  const renderDepNote = (text: string): HTMLElement => {
    const note = renderText('p', 'recipe-dialog-dep-note', text);
    note.setAttribute(RECIPE_DIALOG_DEP_NOTE_ATTR, '');
    return note;
  };

  /** The pickers are stateless and this dialog rebuilds them after each choice: their controls carry their pack, so the
   *  exact radio or checkbox can regain focus after that repaint. */
  const ofPack = (pack: string, picker: HTMLElement): HTMLElement => {
    walkElements(picker, (element) => {
      if (controlId(element) !== null) element.setAttribute(RECIPE_DIALOG_DEP_CONTROL_ATTR, pack);
    });
    return picker;
  };

  /** What the owner can choose for a pack that goes in new from here, as the Packs page shows it, and the packs it brings
   *  in. No grant picker where there is nothing to grant (a program with no recipes). */
  const renderChoices = (dep: NeededPack, choices: PackChoices): HTMLElement[] => {
    const out: HTMLElement[] = [];
    const { connect, preview } = choices;
    if (connect !== undefined) {
      out.push(ofPack(dep.pack, renderInstallConnectPicker({
        document: doc,
        requirement: connect.requirement,
        packSlug: dep.pack,
        packName: dep.name,
        linksToSetUp: false,
        candidates: connect.candidates,
        setUpByInstall: connectionSetUpByInstall(dep.pack, connect.requirement, preview.keyless_connections),
        chosen: connectionFor(dep),
        expanded: connectionsShown.has(dep.pack),
        disabled: busy,
        onPick: (name) => {
          if (busy) return;
          connectionPicks.set(dep.pack, name);
          render();
        },
        onToggleExpanded: () => {
          if (busy) return;
          connectionsShown.add(dep.pack);
          render();
          focusControl((element) => element.getAttribute(RECIPE_DIALOG_DEP_CONTROL_ATTR) === dep.pack
            && (hasAttr(element, INSTALL_CONNECT_CANDIDATE_ATTR) || hasAttr(element, INSTALL_CONNECT_NONE_ATTR))
            && (element as HTMLInputElement).checked);
        },
        ...(preview.shared_connections !== undefined ? { shared: preview.shared_connections } : {}),
        alsoUnticked: sharedUnticked.get(dep.pack) ?? new Set(),
        onToggleAlso: (name) => {
          if (busy) return;
          const unticked = sharedUnticked.get(dep.pack) ?? new Set<string>();
          if (!unticked.delete(name)) unticked.add(name);
          sharedUnticked.set(dep.pack, unticked);
          render();
        },
      })));
    }
    const model = grantModelFor(dep.pack);
    if (model !== null) {
      const access = accessFor(dep.pack, model);
      const audience = audienceFor(dep.pack);
      const start = starts.get(dep.pack) ?? 'read';
      const ownNeeds = recordsNeeds(choices);
      out.push(ofPack(dep.pack, renderInstallGrantPicker({
        document: doc,
        model,
        access,
        audience,
        nameOf: grantNamer(preview),
        disabled: busy,
        ...(start !== 'read'
          ? { startNote: `“${recipe!.name}” needs “${ACCESS_LABEL[start]}” before your own AI can use it, so this starts there. Pick another level to change it.` }
          : {}),
        ...(ownNeeds !== undefined ? { ownNeeds } : {}),
        ...(preview.resolved && preview.will_enable.length > 0
          ? {
              recipeList: renderInstallRecipeList({
                document: doc,
                recipes: preview.will_enable,
                level: audience.owner ? access : 'none',
                broughtIn: broughtInBy(dep).map(({ pack, scope }) =>
                  ({ name: pack.name, access: scope.access, recipes: pack.recipes ?? [] })),
                isUpdate: false,
              }),
            }
          : {}),
        onAccess: (tier) => {
          if (busy) return;
          accessPicks.set(dep.pack, tier);
          render();
        },
        onAudience: (picked) => {
          if (busy) return;
          audiencePicks.set(dep.pack, resolveInstallAudienceSelection(picked));
          render();
        },
      })));
    }
    const others = (preview.dependency_packs ?? [])
      .filter((pack) => pack.updates !== true && pickedInItsRow(pack.pack_slug) === undefined);
    if (others.length > 0) {
      const names = others.map((pack) => (pack.access_options.length > 0
        ? `${pack.name} (${ACCESS_LABEL[neededDependencyAccess(pack)]})`
        : pack.name));
      const addresses = (preview.keyless_connections ?? [])
        .flatMap(({ pack_slug, address }) => (others.some((pack) => pack.pack_slug === pack_slug) ? [address] : []));
      out.push(renderDepNote(`It also brings in ${listed(names)}${model !== null ? ', for who you tick in step 2' : ''}.`
        + (addresses.length > 0 ? ` ${alsoConnectsNote(addresses)}` : '')));
    }
    return out;
  };

  const renderDepRow = (dep: NeededPack): HTMLElement => {
    const row = doc.createElement('div');
    row.setAttribute(RECIPE_DIALOG_DEP_ATTR, dep.pack);
    row.className = 'recipe-dialog-dep';

    const head = doc.createElement('div');
    head.className = 'recipe-dialog-dep-head';

    let toggle: HTMLInputElement | null = null;
    if (dep.installed) {
      const tick = doc.createElement('span');
      tick.className = 'recipe-dialog-dep-tick';
      tick.textContent = '✓';
      head.appendChild(tick);
    } else if (dep.choices !== undefined) {
      const cb = doc.createElement('input') as HTMLInputElement;
      cb.type = 'checkbox';
      cb.className = 'recipe-dialog-dep-check';
      cb.setAttribute(RECIPE_DIALOG_DEP_TOGGLE_ATTR, dep.pack);
      cb.setAttribute('aria-label', `Install ${dep.name}`);
      cb.checked = selected.has(dep.pack);
      cb.disabled = busy;
      cb.addEventListener('change', () => togglePack(dep.pack));
      toggle = cb;
    }

    const name = doc.createElement('span');
    name.className = 'recipe-dialog-dep-name';
    name.textContent = dep.name;
    if (toggle === null) {
      head.appendChild(name);
    } else {
      const label = doc.createElement('label');
      label.className = 'recipe-dialog-dep-select';
      label.appendChild(toggle);
      label.appendChild(name);
      head.appendChild(label);
    }

    if (dep.service_kind !== undefined) {
      const badge = doc.createElement('span');
      badge.className = 'recipe-dialog-dep-badge';
      badge.textContent = kindLabel(dep.service_kind);
      head.appendChild(badge);
    }

    if (dep.installed || dep.choices !== undefined) {
      const status = doc.createElement('span');
      status.className = 'recipe-dialog-dep-status';
      status.textContent = dep.installed ? 'installed' : selected.has(dep.pack) ? 'will install' : 'skipped';
      head.appendChild(status);
    } else {
      head.appendChild(renderGetPack(dep));
    }
    row.appendChild(head);

    if (!dep.installed && dep.publisher !== recipe?.publisher_id) {
      row.appendChild(renderDepNote(`Published by ${dep.publisher}.`));
    }
    if (!dep.installed && dep.choices !== undefined) {
      // Permissions the co-install grants.
      const permissions = permissionsInWords(permissionsOf(dep.choices));
      if (permissions.length > 0) row.appendChild(renderText('p', 'recipe-dialog-dep-perms', `It may: ${permissions.join(' · ')}`));
      // Unchecked ⇒ not installing it ⇒ nothing to choose.
      if (selected.has(dep.pack)) for (const element of renderChoices(dep, dep.choices)) row.appendChild(element);
    }
    return row;
  };

  const isOpen = (): boolean => recipe !== null || next !== null;

  const trapFocus = (): void => {
    focusTrap = wireFocusTrap({
      document: doc,
      getContainer: () => renderedBox,
      restoreFocus: opts.returnFocus === undefined,
    });
  };

  const open = (r: RecipeDialogRecipe, d: readonly NeededPack[]): void => {
    // Refuse to clobber an in-flight install (a background card's Install is
    // still keyboard-reachable behind the modal backdrop; re-entering `open`
    // mid-install would reset `busy`/`selected` and half-install both).
    if (busy) return;
    focusTrap?.release();
    focusTrap = null;
    const scrollRoot = opts.scrollRoot;
    returnScroll = desktop?.matches && scrollRoot ? readListScroll(scrollRoot) : undefined;
    recipe = r;
    deps = d;
    next = null;
    // Default: co-install every missing pack that can be.
    selected = new Set(coInstallable().map((x) => x.pack));
    // Derive each new dep's grant model once. Fresh picks each open — the prior
    // recipe's Access/Audience choices must not leak into this one.
    const choosable = d.flatMap(({ pack, choices }) => (choices === undefined ? [] : [{ pack, ...choices }]));
    grantModels = new Map(choosable.map(({ pack, manifest, preview }) => [pack, installDialogGrantModel(manifest, preview)]));
    starts = new Map(choosable.map(({ pack, preview }) => [pack, startAccess(preview, r.recipe_id)]));
    forgetPicks();
    programsBefore = opts.programAccess !== undefined && selected.size > 0
      ? opts.programAccess.snapshot().catch(() => null)
      : undefined;
    busy = false;
    error = null;
    render(true);
    trapFocus();
  };

  const close = (): void => {
    const returnRecipeId = (recipe ?? next?.recipe)?.recipe_id ?? null;
    const trap = focusTrap;
    const scroll = returnScroll;
    focusTrap = null;
    returnScroll = undefined;
    recipe = null;
    next = null;
    deps = [];
    programsBefore = undefined;
    selected = new Set();
    grantModels = new Map();
    starts = new Map();
    forgetPicks();
    busy = false;
    error = null;
    render();
    trap?.release();
    if (returnRecipeId !== null) opts.returnFocus?.(returnRecipeId);
    const scrollRoot = opts.scrollRoot;
    if (scrollRoot !== undefined && scroll !== undefined) {
      restoreListScroll(scrollRoot, scroll);
      const active = doc.activeElement as HTMLElement | null;
      if (active !== null && scrollRoot.contains(active)) revealControl(active);
    }
  };

  const togglePack = (slug: string): void => {
    if (busy) return;
    if (selected.has(slug)) selected.delete(slug);
    else selected.add(slug);
    render();
  };

  const clickCancel = (): void => {
    if (busy) return;
    close();
  };

  root.addEventListener('click', (event) => {
    if (event.target === root) clickCancel();
  });

  const docEvents = doc as unknown as {
    addEventListener?: (type: string, listener: (event: Event) => void) => void;
    removeEventListener?: (type: string, listener: (event: Event) => void) => void;
  };
  const onDocumentKeydown = (event: Event): void => {
    if (!isOpen() || (event as KeyboardEvent).key !== 'Escape') return;
    (event as { preventDefault?: () => void }).preventDefault?.();
    if (!busy) clickCancel();
  };
  docEvents.addEventListener?.('keydown', onDocumentKeydown);

  const onLayoutChange = (): void => {
    if (renderedReview === null || renderedBox === null) return;
    const active = doc.activeElement as HTMLElement | null;
    if (desktop?.matches) renderedReview.setAttribute('tabindex', '0');
    else renderedReview.removeAttribute('tabindex');
    if (active === doc.body || (active === renderedReview && !desktop?.matches)) {
      renderedBox.focus({ preventScroll: true });
    } else if (active !== null && renderedBox.contains(active)) {
      revealControl(active);
    }
  };
  desktop?.addEventListener?.('change', onLayoutChange);

  /** The services still to connect for this recipe: none for a pack whose connection the owner left for later, or that names
   *  no connection (the server lists one that calls a public address too), and none when the server can't say. */
  const toConnect = async (): Promise<readonly ServiceToConnect[]> => {
    if (opts.listSignIns === undefined) return [];
    const packs = deps.filter((dep) => dep.installed).flatMap((dep) => {
      const { connect, manifest, preview } = dep.choices ?? {};
      const left = connect !== undefined && connect.candidates.length > 0 && connectionFor(dep) === undefined;
      const namesNone = manifest !== undefined && Object.keys(declaredConnectionSlots(manifest)).length === 0;
      return left ? [] : [
        ...(namesNone ? [] : [dep.pack]),
        ...(preview?.dependency_packs ?? []).map(({ pack_slug }) => pack_slug),
      ];
    });
    return opts.listSignIns().then(({ signins }) => servicesToConnect(packs, signins), () => []);
  };

  const clickInstall = async (): Promise<void> => {
    if (busy || recipe === null) return;
    const r = recipe;
    busy = true;
    error = null;
    render();
    const chosen = coInstallable().filter((dep) => selected.has(dep.pack));
    // One that has the recipe goes in first: its own install asks about it.
    const bringing = chosen.filter(({ choices }) => hasRecipe(choices, r.recipe_id));
    const packs = [...bringing, ...chosen.filter((dep) => !bringing.includes(dep))];
    /** The pack that did not go in, or that the owner cancelled: those before it are in. */
    let stoppedAt: DialogInstallOutcome | undefined;
    // Packs first, so the recipe lands runnable. A failure stops before the
    // recipe install (a born-degraded recipe from a half-done set is worse
    // than a clear "couldn't install pack X").
    const bringInPacks = async (): Promise<boolean> => {
      for (const dep of packs) {
        const res = await opts.installPack(installOf(dep));
        if (!res.ok) {
          stoppedAt = { ...res, message: res.message ?? `Couldn't install ${dep.name}.` };
          return false;
        }
        // It is in: another try leaves it alone.
        deps = deps.map((one) => (one === dep ? { ...one, installed: true } : one));
      }
      return true;
    };
    try {
      // What the recipe's install asks comes before the first pack, so Cancel leaves them all out (D-182, amended
      // 2026-12-23). Where a pack has asked it, the packs go in ahead of the recipe's install, which has nothing to ask.
      const packAsks = bringing.length > 0;
      const sent = !packAsks || await bringInPacks()
        ? await opts.installRecipe(r.recipe_id, ...(packAsks || packs.length === 0 ? [] : [bringInPacks]))
        : undefined;
      const res = stoppedAt ?? sent;
      if (res?.cancelled === true) {
        busy = false;
        if (!disposed) render();
        return;
      }
      if (res?.ok !== true) {
        error = res?.message ?? "Recued could not install the Recipe.";
        busy = false;
        render();
        return;
      }
    } catch (e) {
      error = (e as Error)?.message ?? 'Install failed.';
      busy = false;
      if (!disposed) render();
      return;
    }
    if (disposed) return; // torn down mid-install → don't fire callbacks / render
    opts.onInstalled?.(r.recipe_id);
    const services = await toConnect();
    if (disposed) return;
    // As an install from Packs: once the packs are in, ask about the program
    // actions they added. Read pre-selected, writes off, "Skip for now" grants
    // nothing; the dialog opens only for a tool that gained an action.
    const before = programsBefore;
    close();
    void (async () => {
      const snapshot = await before ?? null;
      if (snapshot !== null && !disposed) await opts.programAccess?.openForNewTools(snapshot);
      if (services.length === 0 || disposed || isOpen()) return;
      next = { recipe: r, services };
      render(true);
      trapFocus();
    })();
  };

  return {
    open,
    isOpen,
    getSelectedPacks: () => [...selected],
    togglePack,
    getDepGrantModel: (slug) => grantModelFor(slug),
    getDepScope: (slug) => scopeFor(slug),
    setDepScope: (slug, who) => {
      if (busy) return;
      audiencePicks.set(slug, installAudienceFromLegacyScope(who));
      render();
    },
    getDepAccess: (slug) => {
      const model = grantModelFor(slug);
      return model === null ? null : accessFor(slug, model);
    },
    setDepAccess: (slug, tier) => {
      if (busy) return;
      accessPicks.set(slug, tier);
      render();
    },
    clickInstall,
    clickCancel,
    isBusy: () => busy,
    getError: () => error,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      focusTrap?.release();
      focusTrap = null;
      docEvents.removeEventListener?.('keydown', onDocumentKeydown);
      desktop?.removeEventListener?.('change', onLayoutChange);
      try {
        opts.host.removeChild(root);
      } catch {
        root.remove();
      }
    },
  };
};

/** Scoped styles — a centered modal over a dimmed backdrop, on the shell tokens. */
export const RECIPE_DIALOG_STYLES = `
[${RECIPE_DIALOG_ATTR}] {
  box-sizing: border-box; position: fixed; inset: 0; z-index: 60; display: flex;
  max-width: 100%; align-items: flex-start; justify-content: center;
  overflow-y: auto; padding: clamp(16px, 4vw, 36px);
  background: rgba(9,9,11,.56); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
}
[${RECIPE_DIALOG_ATTR}][hidden] { display: none; }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-box {
  box-sizing: border-box; width: 100%; min-width: 0; max-width: 680px;
  max-height: calc(100vh - 48px); overflow-y: auto;
  background: var(--surface); color: var(--fg); border: 1px solid var(--border);
  border-radius: 16px; padding: clamp(20px, 3vw, 28px); display: grid; gap: 12px;
  box-shadow: 0 28px 80px rgba(0,0,0,.34), 0 3px 10px rgba(0,0,0,.16);
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-box > * { min-width: 0; max-width: 100%; }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-box.recipe-dialog-box--connect { max-width: 480px; grid-template-rows: none; }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-box--connect .recipe-dialog-foot { display: flex; }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-connect {
  display: inline-flex; align-items: center; justify-content: center; text-decoration: none;
}
[${RECIPE_DIALOG_ATTR}] :is(.recipe-dialog-review, .recipe-dialog-dependency-pane, .recipe-dialog-decision) {
  display: contents;
}
[${RECIPE_DIALOG_ATTR}] :is(.recipe-dialog-dependency-pane, .recipe-dialog-decision) > * {
  min-width: 0; max-width: 100%;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-selection { display: none; }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-title {
  margin: 0; font-size: 22px; font-weight: 720; line-height: 1.2;
  letter-spacing: -.02em; overflow-wrap: anywhere;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-meta {
  box-sizing: border-box; justify-self: start; margin: -4px 0 0; padding: 3px 8px;
  border: 1px solid var(--border); border-radius: 999px; background: var(--surface-sunk);
  font-size: 11px; color: var(--fg-muted); overflow-wrap: anywhere;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-intro {
  max-width: min(58ch, 100%); margin: 0 0 3px; font-size: 13px;
  line-height: 1.5; color: var(--fg-muted); overflow-wrap: anywhere;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-section-title {
  margin: 8px 0 0; font-size: 11px; text-transform: uppercase; letter-spacing: .08em;
  color: var(--fg-muted); font-weight: 750;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-deps {
  display: grid; min-width: 0; max-width: 100%; gap: 10px;
}
[${RECIPE_DIALOG_DEP_ATTR}] {
  box-sizing: border-box; min-width: 0; max-width: 100%;
  border: 1px solid var(--border); border-radius: 12px; padding: 13px;
  background: var(--surface-sunk); display: grid; gap: 7px;
}
[${RECIPE_DIALOG_DEP_ATTR}] > * { min-width: 0; max-width: 100%; }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-head {
  display: flex; min-width: 0; max-width: 100%; align-items: center;
  gap: 8px; flex-wrap: wrap;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-select {
  display: inline-flex; flex: 1 1 180px; min-width: 0; max-width: 100%;
  align-items: center; gap: 8px; min-height: 36px; cursor: pointer;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-select:has(input:disabled) {
  cursor: not-allowed;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-tick { color: var(--accent); font-weight: 750; }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-check {
  flex: 0 0 auto; width: 17px; height: 17px; margin: 0; accent-color: var(--accent);
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-name {
  flex: 1 1 180px; min-width: 0; max-width: 100%; font-size: 14px;
  font-weight: 700; overflow-wrap: anywhere;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-badge {
  box-sizing: border-box; min-width: 0; max-width: 100%; font-size: 11px;
  padding: 1px 7px; border-radius: 999px; border: 1px solid var(--border);
  color: var(--fg-muted); overflow-wrap: anywhere;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-status {
  min-width: 0; max-width: 100%; margin-left: auto; font-size: 11px;
  color: var(--fg-subtle); overflow-wrap: anywhere;
}
[${RECIPE_DIALOG_ATTR}] :is(.recipe-dialog-dep-perms, .recipe-dialog-dep-note) {
  margin: 0; font-size: 11px; color: var(--fg-muted); line-height: 1.4;
  overflow-wrap: anywhere;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-note { font-size: 12px; }
[${RECIPE_DIALOG_ERROR_ATTR}] {
  box-sizing: border-box; min-width: 0; max-width: 100%; margin: 0;
  padding: 10px 12px; font-size: 12px; color: var(--danger); overflow-wrap: anywhere;
  border: 1px solid var(--danger); border-left: 3px solid var(--danger);
  border-radius: 9px; background: var(--danger-weak);
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-foot {
  display: flex; flex-wrap: wrap; min-width: 0; max-width: 100%;
  justify-content: flex-end; gap: 8px; margin-top: 6px;
  padding-top: 16px; border-top: 1px solid var(--border);
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-btn {
  box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 40px;
  font: inherit; font-size: 13px; font-weight: 650; padding: 8px 16px;
  border-radius: 9px; border: 1px solid var(--border-strong);
  background: var(--surface); color: var(--fg); cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, transform 120ms ease;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-get {
  display: inline-flex; align-items: center; margin-left: auto; text-decoration: none;
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-btn:hover:not(:disabled) { transform: translateY(-1px); }
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-btn--primary {
  border-color: var(--accent); background: var(--accent); color: var(--on-accent);
}
[${RECIPE_DIALOG_ATTR}] .recipe-dialog-btn:is(:disabled, [aria-disabled="true"]) {
  opacity: .65; cursor: progress;
}
/* The shared grant picker is mounted inside a dependency row. Own its outer
   width here so an operation id cannot reopen the modal's grid track. */
[${RECIPE_DIALOG_ATTR}] [data-recued-install-grant-picker] {
  box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%;
}
[${RECIPE_DIALOG_ATTR}] [data-recued-install-grant-picker] :is(
  .igp-access-list, .igp-access-row, .igp-access-label,
  .igp-scope, .igp-scope-list, .igp-scope-row, .igp-scope-label
) { min-width: 0; max-width: 100%; }
[${RECIPE_DIALOG_ATTR}] [data-recued-install-grant-picker] :is(
  .igp-heading, .igp-intro, .igp-access-name, .igp-access-hint,
  .igp-access-ops, .igp-scope-name, .igp-scope-hint
) { overflow-wrap: anywhere; }
[${RECIPE_DIALOG_ATTR}] [data-recued-install-grant-picker] .igp-access-list {
  grid-template-columns: repeat(auto-fit, minmax(min(176px, 100%), 1fr));
}
@media (max-width: 560px) {
  [${RECIPE_DIALOG_ATTR}] { padding: 10px; }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-box {
    max-height: calc(100vh - 20px); padding: 18px 14px; border-radius: 13px;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-title { font-size: 20px; }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-foot .recipe-dialog-btn { flex: 1 1 auto; }
  [${RECIPE_DIALOG_ATTR}] [data-recued-install-grant-picker] :is(
    .igp-access-list, .igp-scope-list
  ) { grid-template-columns: minmax(0, 1fr); }
}
@media ${RECIPE_DIALOG_DESKTOP_MEDIA} {
  [${RECIPE_DIALOG_ATTR}] { overflow: clip; padding: 24px 32px; }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-box {
    max-width: 1024px; max-height: calc(100dvh - 48px);
    grid-template-rows: minmax(0, 1fr); overflow: clip;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-review {
    display: grid; grid-template-columns: minmax(0, 1fr) 312px;
    align-items: start; gap: 20px; min-height: 0;
    overflow: hidden auto; overscroll-behavior: contain;
    padding: 2px; scrollbar-gutter: stable; scroll-padding-block: 8px;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-review:focus-visible {
    outline: 2px solid var(--accent); outline-offset: -2px;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-dependency-pane {
    display: grid; gap: 12px; min-width: 0;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-dep-status { color: var(--fg-muted); }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-decision {
    position: sticky; inset-block-start: 2px;
    display: flex; flex-direction: column; gap: 10px;
    padding: 14px; border: 1px solid var(--border);
    border-radius: 10px; background: var(--surface-subtle);
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-selection {
    display: block; margin: 0; color: var(--fg-muted);
    font-size: 13px; font-weight: 650;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-foot {
    display: grid; grid-template-columns: auto minmax(0, 1fr);
    margin: 0; padding: 0; border: 0;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-foot .recipe-dialog-btn {
    min-height: 44px; overflow-wrap: anywhere;
  }
  [${RECIPE_DIALOG_ATTR}] .recipe-dialog-decision > [${RECIPE_DIALOG_ERROR_ATTR}] { order: 1; }
}
`;
