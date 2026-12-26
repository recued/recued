import { readSavedViewSearchRow, sameSavedViewSearchSelection, type SavedViewSearchRow } from './saved-view-search.js';
import { savedViewSettingsSummary as settingsSummary, savedViewAlertSummary as alertSummary } from './saved-view-summary.js';
/** Server-backed named views wrap the existing Data reader; opening a link only reads. */
import {
  SAVED_DATA_VIEW_NAME_LIMIT, parseSavedDataViewDefinition, sameSavedDataViewDefinition, savedDataViewSupportsAlerts,
  type SavedDataView, type SavedDataViewCreateRequest,
  type SavedDataViewRenameRequest, type SavedDataViewDeleteRequest,
  type SavedDataViewUpdateRequest, type SavedDataViewDefinition, type SavedDataViewRetiredResolveRequest,
  type SavedDataViewCreateOnceRequest, type SavedDataViewCreation,
} from '@recued/contracts';
import { bootstrapDataRoute, type BootstrapDataRouteOptions, type DataRoute } from './bootstrap-data-route.js';
import { newSavedViewCreateAttempt, checkSavedViewCreation, submitSavedViewCreation, type SavedViewCreateAttempt, type SavedViewCreateResult } from './saved-view-creation.js';
import { stampZone } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import { readListScroll, restoreListScroll } from '../shell/list-preview-continuity.js';
import {
  createSavedViewDirectoryHeader, SAVED_VIEW_DIRECTORY_STYLES,
  type SavedViewDirectoryGroup, type SavedViewDirectoryNavigation,
} from './saved-view-directory.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface SavedDataViewsClient {
  /** `retired` (D-300): pack views an update replaced that the owner had set up. */
  list(): Promise<{ views: SavedDataView[]; retired?: SavedDataView[]; create_once?: true }>;
  get(args: { id: string }): Promise<{ view: SavedDataView | null }>;
  create(args: SavedDataViewCreateRequest): Promise<{ view: SavedDataView }>;
  createOnce?(args: SavedDataViewCreateOnceRequest): Promise<SavedDataViewCreation>;
  getCreation?(args: SavedDataViewCreateOnceRequest): Promise<{ creation: SavedDataViewCreation | null }>;
  update(args: SavedDataViewUpdateRequest): Promise<{ view: SavedDataView }>;
  rename(args: SavedDataViewRenameRequest): Promise<{ view: SavedDataView }>;
  delete(args: SavedDataViewDeleteRequest): Promise<{ deleted: boolean }>;
  /** D-300 — resolve a retired pack view. Absent on an older host: nothing is offered. */
  resolveRetired?(args: SavedDataViewRetiredResolveRequest): Promise<{ view: SavedDataView | null }>;
}

/** D-300 — what the owner had set up on a view a pack update replaced, in their words. */
const retiredSetup = (view: SavedDataView): string => [
  ...(view.retired?.alert?.enabled ? ['an alert on it'] : []),
  ...(view.hidden ? ['hidden it'] : []),
  ...(view.review !== undefined ? ['marked what you reviewed'] : []),
].join(', ') || 'set it up';
export interface SavedDataRouteOptions extends BootstrapDataRouteOptions {
  /** D-269 step 1 — the server's resolved IANA zone for a new alert's stamp.
   *  Absent ⇒ this browser's, as before. */
  serverTimeZone?: () => string | undefined;
  savedViews: SavedDataViewsClient;
  savedViewId?: string;
  directoryNavigation?: SavedViewDirectoryNavigation;
  viewSearchReturn?: { hash: string; destinationHash: string; selection: SavedViewSearchRow };
  /** D-291 — which half of this module the host wants.
   *
   *  `'data'` (the default) is `#data`: the Data route plus the one control
   *  that CANNOT live anywhere else, "Save current view" — you can only save
   *  the surface you are looking at. No list.
   *
   *  `'views'` is `#views`: the list and everything that manages it, plus the
   *  Data route underneath when an id is addressed.
   *
   *  ⛔ ONE MODULE, TWO CHROMES, deliberately. The save control needs
   *  `child.currentView()` and the list does not — but they share the create
   *  editor, the conflict resolution and the notice plumbing. Splitting them
   *  into two modules would duplicate that, and a saved view whose two halves
   *  disagree is worse than one surface that renders less. */
  chrome?: 'data' | 'views';
}

const e = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const savedDataViewHref = (id: string): string => serializeShellRoute('views', id);
const DESKTOP_SAVED_VIEW_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const VIEW_SWITCHER = '[data-view-switcher]';
const ALERT_DETAILS = '[data-view-alert-details]';
const ALERT_DETAILS_PANEL = '[data-view-alert-details-panel]';
const READER_DISCLOSURES = `${VIEW_SWITCHER}, ${ALERT_DETAILS}`;
const VIEW_LIBRARY = '[data-view-library]';

const renderViewSwitcher = (
  current: SavedDataView, ownViews: SavedDataView[], packViews: SavedDataView[], open: boolean,
): string => {
  const visiblePackViews = packViews.filter(view => !view.hidden);
  // Safari's default keyboard navigation can skip links without an explicit tab stop.
  const links = (entries: SavedDataView[]) => `<ul>${entries.map(view => `<li>
    <a href="${e(savedDataViewHref(view.id))}" tabindex="0" data-view-action="open" data-view-id="${e(view.id)}"${view.id === current.id ? ' aria-current="page"' : ''}>
      <span>${e(view.name)}</span>
      ${view.pack === undefined ? '' : `<small>From ${e(view.pack.slug)}</small>`}
    </a></li>`).join('')}</ul>`;
  return `<details class="saved-data-reader-disclosure" data-view-switcher ${open ? 'open' : ''}>
    <summary aria-label="Switch saved view: ${e(current.name)}" title="${e(current.name)}"><span>${e(current.name)}</span></summary>
    <div class="saved-data-reader-popover" data-view-switcher-panel>
      ${ownViews.length ? links(ownViews) : ''}
      ${visiblePackViews.length ? `<p>From packs</p>${links(visiblePackViews)}` : ''}
      ${ownViews.length || visiblePackViews.length ? '' : '<p>No views to switch to.</p>'}
    </div>
  </details>`;
};

const ALERT_GUIDANCE = 'Checks run every minute while this server is running. Turning alerts on or resuming starts from the current matches.';
const ALERT_UNSAVED = 'Your unsaved filter changes are not monitored. Update view to use them for alerts.';
const alertUnavailable = (view: SavedDataView): string => view.alert?.enabled && view.alert.status === 'unavailable'
  ? `<p class="saved-data-alert-help">Open this view to check its ${view.definition.tab === 'records' ? 'pack and filters' : 'source and filters'}. Alerts resume when the data is available.</p>`
  : '';

const alertBadge = (view: SavedDataView): string => {
  const state = !view.alert ? 'off' : !view.alert.enabled ? 'paused' : view.alert.status === 'unavailable' ? 'waiting' : 'on';
  const [status] = alertSummary(view).split(' · ', 1);
  return `<span class="saved-data-alert-state" data-alert-state="${state}">${e(status!)}</span>`;
};

const alertControls = (
  view: SavedDataView, disabled: boolean, pendingId: string | null,
  placement: 'library' | 'inline' | 'toolbar' | 'directory-actions' = 'library', expanded = false,
): string => {
  if (!savedDataViewSupportsAlerts(view.definition)) return '';
  const action = !view.alert ? 'Notify me' : view.alert.enabled ? 'Pause alerts' : 'Resume alerts';
  const pending = pendingId === view.id;
  const label = pending ? !view.alert ? 'Turning on alerts…' : view.alert.enabled ? 'Pausing alerts…' : 'Resuming alerts…' : action;
  const [status, ...activity] = alertSummary(view).split(' · ');
  const badge = alertBadge(view);
  const detail = activity.length ? `<span class="saved-data-alert-detail">${e(activity.join(' · '))}</span>` : '';
  const toolbar = placement === 'toolbar';
  const statusControl = toolbar ? `<details class="saved-data-reader-disclosure" data-view-alert-details${expanded ? ' open' : ''}>
    <summary aria-label="Alert details: ${e(status!)}">${badge}</summary>
    <div class="saved-data-reader-popover" data-view-alert-details-panel role="region" aria-label="Alert details" tabindex="0">
      ${detail}<p>${ALERT_GUIDANCE}</p>
    </div>
  </details>` : placement === 'directory-actions' ? '' : badge;
  return `<div class="saved-data-alert" data-view-alert="${e(view.id)}"${placement === 'inline' || toolbar ? ` data-opened-view-alert="${placement}"` : ''} aria-busy="${pending}">
    ${statusControl}
    <button type="button"${toolbar ? ' class="wc-button"' : ''} data-view-action="alert" data-view-id="${e(view.id)}"
      aria-label="${e(label)} for ${e(view.name)}"${placement !== 'library' && pending ? ' aria-disabled="true"' : disabled ? ' disabled' : ''}>${label}</button>
    ${toolbar ? '' : detail}
    ${placement === 'inline' || placement === 'directory-actions' ? alertUnavailable(view) : ''}
    ${placement === 'directory-actions' ? `<p class="saved-data-alert-help">${ALERT_GUIDANCE}</p>` : ''}
  </div>`;
};
const viewName = (view: SavedDataView, includeSource = false): string => {
  const name = e(view.name);
  const sourceId = `saved-view-source-${e(view.id)}`;
  const source = includeSource && view.pack ? `<small id="${sourceId}">From ${e(view.pack.slug)}</small>` : '';
  return view.hidden ? `<span class="saved-data-pack-name">${name}${source}</span>`
    : `<a href="${e(savedDataViewHref(view.id))}" tabindex="0" data-view-action="open" data-view-id="${e(view.id)}"${source
      ? ` aria-label="${name}" aria-describedby="${sourceId}"` : ''}>${name}${source}</a>`;
};

const viewManagement = (view: SavedDataView, busy: boolean, popup: string, pendingHiddenId: string | null): string =>
  view.pack === undefined ? `
    <button type="button" data-view-action="rename" data-view-id="${e(view.id)}" aria-label="Rename ${e(view.name)}"${popup}${busy ? ' disabled' : ''}>Rename</button>
    <button type="button" data-view-action="delete" data-view-id="${e(view.id)}" aria-label="Delete ${e(view.name)}"${popup}${busy ? ' disabled' : ''}>Delete</button>`
    : `<button type="button" data-view-action="hide" data-view-id="${e(view.id)}" aria-label="${view.hidden ? 'Show' : 'Hide'} ${e(view.name)}"
      ${pendingHiddenId === view.id ? 'aria-disabled="true" aria-busy="true"' : busy ? 'disabled' : ''}>${pendingHiddenId === view.id ? '…' : view.hidden ? 'Show' : 'Hide'}</button>`;

const renderRouteTitle = (title: 'Data' | 'Saved views' | 'Search' | 'Recently deleted'): string =>
  `<h1 class="data-title" data-recued-data-route-heading tabindex="-1">${title}</h1>`;

const createDataHeader = (doc: Document, tools: HTMLElement) => {
  const header = doc.createElement('header');
  header.className = 'saved-data-header';
  header.innerHTML = renderRouteTitle('Data');
  const lens = doc.createElement('div');
  lens.className = 'saved-data-header-lens';
  const actions = doc.createElement('div');
  actions.className = 'saved-data-header-actions';
  const rail = doc.createElement('div');
  rail.className = 'saved-data-header-rail';
  const panels = doc.createElement('div');
  panels.className = 'saved-data-tools-panels';
  header.append(lens, actions, rail);
  tools.append(header, panels);
  return { lens, actions, rail, panels, heading: header.querySelector('h1') };
};

type ViewEdit = { kind: 'create'; view: null; name: string; title: 'Save current view' | 'Save as new'; reviewed?: SavedDataViewDefinition }
  | { kind: 'rename'; view: SavedDataView; name: string };
type ViewCreateRecovery = { input: SavedViewCreateAttempt; phase: 'retryable' | 'uncertain'; message: string };
type ViewConflictReview = { saved: SavedDataView; changes: SavedDataViewDefinition };
type ViewDialogKind = ViewEdit['kind'] | 'delete' | 'conflict';
const VIEW_DIALOG = '[data-saved-view-dialog]';
const CONFLICT_DIALOG = '[data-saved-view-dialog="conflict"]';
const CONFLICT_BODY = '[data-view-conflict-body]';

const matchesConflictReview = (
  review: ViewConflictReview | null, saved: SavedDataView | null, definition: SavedDataViewDefinition | null | undefined,
): review is ViewConflictReview =>
  review !== null && saved !== null && definition != null
  && review.saved.id === saved.id && review.saved.revision === saved.revision
  && sameSavedDataViewDefinition(review.changes, definition);

const renderViewDialog = (kind: ViewDialogKind, title: string, content: string, description?: string): string =>
  `<dialog class="saved-data-dialog" data-saved-view-dialog="${kind}" aria-labelledby="saved-view-dialog-title"${description ? ` aria-describedby="${description}"` : ''}>
    <h2 id="saved-view-dialog-title" tabindex="-1">${title}</h2>
    ${content}
  </dialog>`;

const renderViewEditor = (edit: ViewEdit, attempt: ViewCreateRecovery | null, busy: boolean, modal: boolean, error: string, refresh = ''): string => {
  const recovery = edit.kind === 'create' ? attempt : null;
  const preview = edit.kind === 'create' ? (recovery?.input.request.definition ?? edit.reviewed) : undefined;
  const name = `<label>View name<input data-view-name name="view-name" maxlength="${SAVED_DATA_VIEW_NAME_LIMIT}" value="${e(edit.name)}"
    required${busy && !modal ? ' disabled' : ''}${recovery || (modal && busy) ? ' readonly' : ''}${modal && edit.kind === 'rename' ? ' autofocus' : ''}></label>`;
  const actions = `
    ${refresh}
    ${!recovery || recovery.phase === 'retryable'
      ? `<button type="submit" data-view-action="save"${busy || refresh ? ' disabled' : ''}>${busy ? 'Saving…' : recovery ? 'Try saving again' : 'Save view'}</button>` : ''}
    ${recovery ? `<button type="button" data-view-action="check-create"${busy ? ' disabled' : ''}>${busy ? 'Checking…' : recovery.input.safe ? 'Check saved view' : 'Check saved views'}</button>` : ''}
    <button type="button" data-view-action="cancel"${busy ? ' disabled' : ''}>${recovery ? 'Close' : 'Cancel'}</button>`;
  const details = `${preview ? `<p data-view-create-settings${modal ? ' id="saved-view-create-preview"' : ''}>${modal ? '' : 'Settings in this save: '}${e(settingsSummary(preview))}</p>` : ''}
    ${recovery ? `<p data-view-create-status role="status">${e(recovery.message)}</p>
      ${recovery.input.safe ? '' : `<p><a href="${e(serializeShellRoute('views'))}">Open Saved views</a> to inspect your views. This server cannot safely repeat an unconfirmed save.</p>`}` : ''}`;
  if (!modal) return `<form class="saved-data-editor" data-view-editor="${e(edit.view?.id ?? 'new')}">${name}${actions}${details}</form>`;
  const context = edit.kind === 'create'
    ? `<div class="saved-data-dialog-details" role="region" aria-label="View settings" tabindex="0">${details}${error}</div>`
    : error ? `<div class="saved-data-dialog-details">${error}</div>` : '';
  const form = `<form class="saved-data-editor" data-view-editor="${e(edit.view?.id ?? 'new')}" aria-busy="${busy}">
    ${context}${name}<footer class="saved-data-dialog-actions">${actions}</footer>
  </form>`;
  return edit.kind === 'create' ? renderViewDialog('create', edit.title, form, 'saved-view-create-preview')
    : renderViewDialog('rename', 'Rename saved view', form);
};

const renderViewDelete = (view: SavedDataView, busy: boolean, modal: boolean, error: string, refresh: string): string => {
  const message = `<p${modal ? ' id="saved-view-delete-description"' : ''}>Delete “${e(view.name)}”? Its records will stay.</p>`;
  const confirm = `<button type="button" data-view-action="confirm-delete"${busy && modal ? ' aria-disabled="true"' : busy || refresh ? ' disabled' : ''}>${busy ? 'Deleting…' : 'Delete view'}</button>`;
  const cancel = `<button type="button" data-view-action="cancel"${modal ? ' autofocus' : ''}${busy ? ' disabled' : ''}>Cancel</button>`;
  if (!modal) {
    return `<div class="saved-data-confirm" role="group" aria-label="Delete saved view">${message}${confirm}${cancel}</div>`;
  }
  return renderViewDialog('delete', 'Delete saved view', `<div class="saved-data-confirm" aria-busy="${busy}">
    <div class="saved-data-dialog-details">${message}${error}</div>
    <footer class="saved-data-dialog-actions">${refresh}${cancel}${confirm}</footer>
  </div>`, 'saved-view-delete-description');
};

const renderConflictReview = ({ saved, changes }: ViewConflictReview, busy: boolean, error: string): string =>
  renderViewDialog('conflict', 'Review saved view changes', `
    <div class="saved-data-dialog-details" data-view-conflict-body role="region" aria-label="Settings comparison" tabindex="0">
      ${error}
      <div class="saved-data-conflict-columns">
        <section aria-labelledby="saved-view-current-title">
          <h3 id="saved-view-current-title">Currently saved</h3>
          <p><strong>${e(saved.name)}</strong></p>
          <p>${e(settingsSummary(saved.definition))}</p>
          ${savedDataViewSupportsAlerts(saved.definition) ? `<p>${e(alertSummary(saved))}</p>` : ''}
        </section>
        <section aria-labelledby="saved-view-changes-title">
          <h3 id="saved-view-changes-title">Your changes</h3>
          <p>${e(settingsSummary(changes))}</p>
        </section>
      </div>
    </div>
    <footer class="saved-data-dialog-actions">
      <button type="button" data-view-action="cancel-conflict" autofocus${busy ? ' disabled' : ''}>Cancel</button>
      <button type="button" data-view-action="replace"${busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${busy ? 'Replacing…' : 'Replace saved settings'}</button>
    </footer>`);

const updateAround = (parent: Element, next: Element, retained: Element, nextRetained: Element): void => {
  for (const node of Array.from(parent.childNodes)) if (node !== retained) parent.removeChild(node);
  let following = false;
  for (const node of Array.from(next.childNodes)) {
    if (node === nextRetained) following = true;
    else parent.insertBefore(node, following ? null : retained);
  }
};

const siblingMarkup = (parent: Element, retained: Element): string => Array.from(parent.childNodes)
  .filter(node => node !== retained)
  .map(node => node.nodeType === 1 ? (node as Element).outerHTML : node.textContent ?? '').join('');

const STYLES = `
  .saved-data-header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
  .saved-data-header h1 { flex:1 0 auto; margin:0; font-size:20px; font-weight:650; }
  .saved-data-header-actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; max-width:100%; }
  .saved-data-tools { min-width:0; max-width:var(--wc-content-max, 1080px); margin:0 auto; padding:16px 16px 0; color:var(--fg); }
  .saved-data-tools-panels { display:contents; }
  .saved-data-header > :is(.saved-data-header-lens, .saved-data-header-rail):empty { display:none; }
  .saved-data-tools:has(> .saved-data-header > .saved-data-header-lens:not(:empty)) { padding-inline:var(--wc-page-pad, 24px); }
  .saved-data-header:has(> .saved-data-header-lens:not(:empty)) { justify-content:flex-start; margin-bottom:0; }
  .saved-data-header:has(> .saved-data-header-lens:not(:empty)) > h1 { flex:none; }
  .saved-data-header:has(> .saved-data-header-lens:not(:empty)) > .saved-data-header-actions { margin-inline-start:auto; }
  .saved-data-header-lens .data-lens-switch { margin:0; padding-block:0; }
  .saved-data-header-lens .data-lens-btn { min-height:var(--wc-control-h, 40px); padding-block:0; }
  .saved-data-tools details { border:1px solid var(--border); border-radius:8px; padding:8px 12px; background:var(--surface-subtle); }
  .saved-data-tools a { color:var(--accent); overflow-wrap:anywhere; }
  /* Keep navigation beside the view actions, with the same control height. */
  .saved-data-header .saved-data-views-link { display:inline-flex; align-items:center; justify-content:center;
    box-sizing:border-box; min-height:var(--wc-control-h, 44px); padding:0 10px; border-radius:var(--wc-radius, 6px);
    font-size:13px; font-weight:600; line-height:1.2; text-decoration:none; }
  .saved-data-header .saved-data-views-link:hover { background:var(--surface-subtle); text-decoration:underline; }
  .saved-data-tools p { line-height:1.45; }
  .saved-data-tools :focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
  .saved-data-tools summary { cursor:pointer; min-height:44px; display:list-item; align-content:center; }
  .saved-data-tools ul { list-style:none; padding:0; margin:8px 0; }
  .saved-data-tools li, .saved-data-editor { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin:8px 0; }
  .saved-data-dialog {
    box-sizing:border-box; width:min(30rem,calc(100% - 32px)); max-height:calc(100dvh - 32px); padding:16px 20px;
    border:1px solid var(--border); border-radius:var(--wc-radius-lg,12px); background:var(--surface); color:var(--fg);
    box-shadow:var(--wc-shadow-panel,0 8px 28px rgb(15 23 42 / 16%)); overflow:hidden;
  }
  .saved-data-dialog[open] { display:flex; flex-direction:column; gap:12px; }
  .saved-data-dialog::backdrop { background:rgb(15 23 42 / 40%); }
  .saved-data-dialog h2 { margin:0; flex:none; font-size:20px; line-height:1.25; }
  .saved-data-dialog :is(.saved-data-editor,.saved-data-confirm) {
    display:flex; flex-flow:column nowrap; align-items:stretch; gap:12px; margin:0; min-height:0;
  }
  .saved-data-dialog[data-saved-view-dialog="create"] .saved-data-editor {
    display:grid; grid-template-rows:minmax(0,auto) auto auto;
  }
  .saved-data-dialog label { flex:none; gap:4px; font-size:13px; font-weight:600; }
  .saved-data-dialog-details { display:grid; align-content:start; gap:8px; min-height:0; padding:4px; overflow:auto; overflow-wrap:anywhere; overscroll-behavior:contain; }
  .saved-data-dialog-details p { margin:0; font-size:13px; }
  .saved-data-dialog-details [data-view-create-settings] { color:var(--fg-muted); }
  .saved-data-dialog-actions { display:flex; flex:none; flex-wrap:wrap; justify-content:flex-end; gap:8px; }
  .saved-data-dialog-actions button[type="submit"] { background:var(--accent); border-color:var(--accent); color:var(--on-accent); }
  .saved-data-dialog-actions button[data-view-action="confirm-delete"] { background:var(--danger); border-color:var(--danger); color:var(--on-danger); }
  .saved-data-dialog[data-saved-view-dialog="conflict"] { width:min(54rem,calc(100% - 32px)); }
  .saved-data-conflict-columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
  .saved-data-conflict-columns section {
    min-width:0; padding:12px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface-subtle);
  }
  .saved-data-conflict-columns h3 { margin:0 0 8px; font-size:15px; }
  .saved-data-conflict-columns p + p { margin-top:6px; }
  .saved-data-dialog-actions button[data-view-action="replace"] { background:var(--accent); border-color:var(--accent); color:var(--on-accent); }
  .saved-data-tools li a { flex:1; min-width:120px; overflow-wrap:anywhere; padding:10px 0; }
  .saved-data-tools button:where(:not(.data-lens-btn)), .saved-data-tools input { min-height:44px; font:inherit; }
  .saved-data-tools button:where(:not(.data-lens-btn)) { padding:8px 12px; border:1px solid var(--border); border-radius:6px; color:inherit; background:var(--surface); cursor:pointer; }
  .saved-data-tools button:disabled, .saved-data-header button:disabled,
  .saved-data-tools button[aria-disabled="true"] { opacity:.6; cursor:default; }
  .saved-data-tools input { max-width:100%; min-width:0; box-sizing:border-box; padding:8px; border:1px solid var(--border); border-radius:6px; color:var(--fg); background:var(--bg); }
  .saved-data-tools label { display:grid; gap:4px; min-width:0; }
  .saved-data-tools [role=alert], .saved-data-tools [role=status] { overflow-wrap:anywhere; }
  .saved-data-tools .saved-data-confirm[role="group"] { flex-basis:100%; }
  /* D-289 — the pack group. Sized from the panel's own scale, not fresh
     literals: an unstyled class inside a styled panel is the defect
     bootstrap-stats-route records, where markup rendered flush and as
     bullet points beside neighbours that did not. */
  .saved-data-pack-heading { margin:16px 0 2px; font-size:13px; font-weight:650; }
  .saved-data-pack-help { margin:0 0 4px; color:var(--muted, #667085); font-size:13px; }
  .saved-data-pack-views li[data-view-hidden] { opacity:.62; }
  .saved-data-pack-name { flex:1; min-width:120px; overflow-wrap:anywhere; padding:10px 0; }
  .saved-data-pack-origin { color:var(--muted, #667085); font-size:12px; white-space:nowrap; }
  .saved-data-library-groups, .saved-data-library-group { display:contents; }
  .saved-data-own-heading { display:none; }
  /* D-300 — a pack update replaced a view the owner had set up. */
  .saved-data-retired { display:flex; flex-direction:column; gap:8px; margin:12px 0; }
  .saved-data-retired-item { padding:10px 12px; border:1px solid var(--warn, #b54708); border-left-width:3px;
    border-radius:9px; background:var(--warn-bg, transparent); }
  .saved-data-retired-item p { margin:0 0 8px; overflow-wrap:anywhere; }
  .saved-data-opened { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
  .saved-data-modified { font-weight:600; }
  .saved-data-alert { display:flex; flex-wrap:wrap; gap:8px; align-items:center; flex-basis:100%; min-width:0; }
  .saved-data-alert span { overflow-wrap:anywhere; }
  .saved-data-alert-state { display:inline-flex; padding:4px 8px; border:1px solid var(--border); border-radius:6px; font-size:12px; font-weight:600; }
  .saved-data-alert-state[data-alert-state=on] { color:var(--accent); background:var(--surface-subtle, var(--surface)); }
  .saved-data-alert-state[data-alert-state=waiting] { background:var(--warn-soft); }
  .saved-data-alert-detail { flex-basis:100%; color:var(--muted); font-size:12px; }
  .saved-data-alert-help { flex-basis:100%; margin:0 0 8px; color:var(--muted); font-size:13px; }
  .saved-data-opened > .saved-data-alert-help { margin-top:0; }
  .saved-data-conflict { border:1px solid var(--border); border-radius:8px; padding:12px; overflow-wrap:anywhere; }
  .saved-data-reader-title { display:flex; align-items:center; gap:12px; flex:1 1 260px; min-width:0; }
  .saved-data-reader-title h1 { flex:none; }
  .saved-data-reader-header .saved-data-header-actions { margin-inline-start:auto; }
  .saved-data-tools .saved-data-reader-disclosure { position:relative; flex:0 1 auto; min-width:0; max-width:280px;
    padding:0; border:0; background:transparent; }
  .saved-data-reader-disclosure > summary { display:flex; align-items:center; gap:12px; padding:0 12px; box-sizing:border-box; min-height:var(--wc-control-h, 44px);
    border:1px solid var(--border); border-radius:var(--wc-radius, 9px); background:var(--surface); font-size:13px; font-weight:650; }
  .saved-data-reader-disclosure > summary::-webkit-details-marker { display:none; }
  .saved-data-reader-disclosure > summary span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .saved-data-reader-disclosure > summary::after { content:''; width:6px; height:6px; flex:none;
    border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:translateY(-2px) rotate(45deg); }
  .saved-data-reader-disclosure[open] > summary, .saved-data-reader-disclosure > summary:hover { background:var(--surface-subtle); }
  .saved-data-reader-popover { position:absolute; z-index:5; inset-block-start:calc(100% + 6px); inset-inline-start:0;
    box-sizing:border-box; width:clamp(240px, 26vw, 360px); max-height:min(360px, 50vh); overflow:auto;
    overscroll-behavior:contain; padding:6px; border:1px solid var(--border); border-radius:var(--wc-radius, 9px);
    background:var(--surface); box-shadow:var(--wc-shadow-panel, 0 8px 28px rgb(15 23 42 / 16%)); }
  .saved-data-reader-popover ul, .saved-data-reader-popover li { margin:0; }
  .saved-data-reader-popover p { margin:8px 10px 4px; color:var(--muted); font-size:12px; }
  .saved-data-reader-popover li a { display:grid; align-content:center; gap:2px; min-width:0; min-height:38px;
    box-sizing:border-box; padding:6px 10px; border-radius:6px; color:var(--fg); font-size:13px; text-decoration:none; }
  .saved-data-reader-popover a small { color:var(--muted); }
  .saved-data-reader-popover a:focus-visible { outline-offset:-2px; }
  .saved-data-reader-popover a:hover { background:var(--surface-subtle); }
  .saved-data-reader-popover a[aria-current] { background:var(--accent-soft, var(--surface-subtle)); color:var(--accent); font-weight:650; }
  .saved-data-alert[data-opened-view-alert="toolbar"] { flex:0 1 auto; flex-wrap:nowrap; gap:6px; }
  .saved-data-alert[data-opened-view-alert="toolbar"] > button { white-space:nowrap; }
  [data-view-alert-details] .saved-data-alert-state { border:0; padding:0; background:transparent; }
  .saved-data-reader-popover[data-view-alert-details-panel] {
    inset-inline-start:auto; inset-inline-end:0; display:grid; gap:8px; padding:12px; overflow-wrap:anywhere;
  }
  .saved-data-reader-popover[data-view-alert-details-panel] p { margin:0; font-size:13px; }
  @media (max-width:640px) { .saved-data-header-actions { justify-content:flex-start; } }
  @media (max-width:600px) { .saved-data-tools li a { flex-basis:100%; } }
`;

export const bootstrapSavedDataRoute = (opts: SavedDataRouteOptions) => {
  const doc = opts.document ?? document;
  if (doc.head.querySelector('style[data-saved-data-styles]') === null) {
    const style = doc.createElement('style');
    style.setAttribute('data-saved-data-styles', '');
    style.textContent = STYLES + SAVED_VIEW_DIRECTORY_STYLES;
    doc.head.appendChild(style);
  }
  const frame = doc.createElement('div');
  frame.setAttribute('data-saved-data-route', '');
  const tools = doc.createElement('div');
  const content = doc.createElement('div');
  tools.className = 'saved-data-tools';
  tools.setAttribute('data-saved-data-views', '');
  frame.appendChild(tools);
  frame.appendChild(content);
  opts.root.appendChild(frame);
  const chrome = opts.chrome ?? 'data';
  const isDirectory = chrome === 'views' && opts.savedViewId === undefined;
  if (isDirectory) frame.setAttribute('data-saved-view-directory', '');
  let directoryReturn = isDirectory ? opts.directoryNavigation?.restoreDirectory() : undefined;
  let directoryGroup: SavedViewDirectoryGroup = directoryReturn?.group ?? 'all';
  let directoryQuery = directoryReturn?.query ?? '';
  let openActions = directoryReturn?.openActions ?? null;
  const directory = isDirectory ? createSavedViewDirectoryHeader(doc, tools, directoryQuery) : undefined;
  // The header slots stay connected while the saved-view editor and messages repaint.
  const dataHeader = chrome === 'data' && opts.savedViewId === undefined && opts.viewSearchReturn === undefined
    && doc.defaultView?.matchMedia ? createDataHeader(doc, tools) : undefined;
  const panels = directory?.panels ?? dataHeader?.panels ?? tools;
  let lastHeaderActions = '';
  let child: DataRoute | null = null;
  let viewSearchReturn = opts.viewSearchReturn;
  let disposed = false;
  let views: SavedDataView[] = [];
  /** D-300 — views a pack update replaced that the owner had set up. */
  let retired: SavedDataView[] = [];
  let listing = false;
  let listError: string | null = null;
  let actionError: string | null = null;
  let notice: string | null = null;
  let busy = false;
  let pendingAlertId: string | null = null;
  let pendingHiddenId: string | null = null;
  let edit: ViewEdit | null = null;
  let deleting: SavedDataView | null = null;
  // Require a new read after a failed review. A reply already in flight may be stale.
  let managementRefreshAfter: number | null = null;
  let createMode: 'unknown' | 'safe' | 'legacy' = opts.savedViews.createOnce && opts.savedViews.getCreation ? 'unknown' : 'legacy';
  let createAttempt: ViewCreateRecovery | null = null;
  let listOpen = opts.savedViewId === undefined;
  let listSeq = 0;
  let loadSeq = 0;
  let loadError: string | null = null;
  let selectedView: SavedDataView | null = null;
  // A newer revision stays separate until the owner explicitly reviews/replaces it.
  let conflictView: SavedDataView | null = null;
  let conflictReview: ViewConflictReview | null = null;
  let conflictRefreshAfter: number | null = null;
  let lastDefinition: SavedDataViewDefinition | null = null;
  let pending: Promise<void> = Promise.resolve();
  type ViewFocus = { action: string; id: string | null; order: string[] };
  let formOrigin: ViewFocus | null = null;

  const focus = (selector: string): void => tools.querySelector?.<HTMLElement>(selector)?.focus();
  const viewControls = (): HTMLElement[] => Array.from(tools.querySelectorAll?.<HTMLElement>('[data-view-action]') ?? []);
  const viewOrder = (): string[] => [...new Set(viewControls().flatMap(control => {
    const id = control.getAttribute('data-view-id');
    return id !== null && control.closest?.('li') != null ? [id] : [];
  }))];
  const restoreViewFocus = (origin: ViewFocus, reveal: boolean): void => {
    const controls = viewControls().filter(control => !control.hasAttribute?.('disabled') && control.getClientRects?.().length !== 0);
    let target = controls.find(control => control.getAttribute('data-view-action') === origin.action
      && control.getAttribute('data-view-id') === origin.id);
    if (!target && origin.id !== null) {
      const index = origin.order.indexOf(origin.id);
      const nearby = [...origin.order.slice(index + 1), ...origin.order.slice(0, Math.max(index, 0)).reverse()];
      for (const id of nearby) {
        target = controls.find(control => control.getAttribute('data-view-action') === 'open'
          && control.getAttribute('data-view-id') === id);
        if (target) break;
      }
    }
    target ??= directory?.search ?? tools.querySelector<HTMLElement>('details > summary') ?? tools.querySelector<HTMLElement>('h1') ?? undefined;
    target?.focus?.(reveal ? undefined : { preventScroll: true });
  };
  // A completed view write must not pull focus out of a Data action started
  // while it was settling. Removed controls may leave native focus on body
  // or, in Safari, the focusable content root.
  const canFocusCompletion = (): boolean => {
    const active = doc.activeElement;
    return active == null || active === doc.body || active === opts.root
      || (tools.contains?.(active) === true && !dataHeader?.lens.contains(active) && !dataHeader?.rail.contains(active)
        && active !== directory?.search && active.getAttribute('data-view-action') !== 'directory-group');
  };
  const switcherBreakpoint = chrome === 'views' && opts.savedViewId !== undefined
    ? doc.defaultView?.matchMedia?.(DESKTOP_SAVED_VIEW_MEDIA) : undefined;
  const supportsDialog = typeof doc.defaultView?.HTMLDialogElement?.prototype.showModal === 'function';
  const dialogBreakpoint = (dataHeader || isDirectory) && supportsDialog
    ? doc.defaultView?.matchMedia?.(DESKTOP_SAVED_VIEW_MEDIA) : undefined;
  const createTitle = () => selectedView === null ? 'Save current view' : 'Save as new';
  const canReviewInDialog = (settings: SavedDataViewDefinition | null): boolean =>
    supportsDialog && (dataHeader ? dialogBreakpoint : switcherBreakpoint)?.matches === true
    && settings !== null && settings.tab !== 'search';
  const canManageInDialog = (): boolean => isDirectory && dialogBreakpoint?.matches === true;
  const canReviewConflictOnDesktop = (): boolean => supportsDialog && switcherBreakpoint?.matches === true
    && selectedView !== null && conflictView !== null;
  /** ⛔ THE SAVE CONTROL FOLLOWS THE CHILD, NOT THE CHROME. It is hidden only
   *  when there is no data surface mounted to save — bare `#views`, which is a
   *  list and nothing else. Keying it on `selectedView === null` instead looked
   *  equivalent and was not: a bookmark DELETED IN ANOTHER BROWSER detaches to
   *  `selectedView = null` while its filters stay on screen, and hiding the
   *  button there strands the owner with settings they can see, cannot save,
   *  and lose on the next navigation. Caught by the e2e, not by a unit test. */
  const renderDirectory = (own: SavedDataView[], packs: SavedDataView[], popup: string): string => {
    const fold = (text: string): string => text.normalize('NFKC').toLowerCase();
    const words = fold(directoryQuery).trim().split(/\s+/u).filter(Boolean);
    const matches = (view: SavedDataView): boolean => {
      const text = fold([view.name, view.pack?.slug, view.pack?.publisher].join(' '));
      return words.every(word => text.includes(word));
    };
    const personal = directoryGroup === 'packs' ? [] : own.filter(matches);
    const packaged = directoryGroup === 'own' ? [] : packs.filter(matches);
    if (openActions !== null && !directoryReturn && ![...personal, ...packaged].some(view => view.id === openActions)) {
      openActions = null;
    }
    const row = (view: SavedDataView): string => {
      const opened = view.id === openActions;
      const actionId = `saved-view-actions-${view.id}`;
      const actions = opened ? `${viewManagement(view, busy, popup, pendingHiddenId)}
        ${view.hidden ? '' : alertControls(view, busy, pendingAlertId, 'directory-actions')}` : '';
      return `<li data-view-directory-row="${e(view.id)}"${view.hidden ? ' data-view-hidden' : ''}>
        <div class="saved-view-directory-identity">${viewName(view, true)}</div>
        <span class="saved-view-directory-meta">${view.hidden ? 'Hidden'
          : savedDataViewSupportsAlerts(view.definition) ? alertBadge(view) : ''}</span>
        <button type="button" data-view-action="row-actions" data-view-id="${e(view.id)}" aria-label="Actions for ${e(view.name)}"
          aria-controls="${e(actionId)}" aria-expanded="${opened}">Actions</button>
        <div class="saved-view-directory-actions" id="${e(actionId)}"${opened ? '' : ' hidden'}>${actions}</div>
      </li>`;
    };
    const group = (id: string, name: string, rows: SavedDataView[]): string => rows.length === 0 ? '' : `
      <section class="saved-data-library-group" aria-labelledby="${id}">
        <h2 id="${id}">${name}</h2>
        <ul>${rows.map(row).join('')}</ul>
      </section>`;
    if (views.length === 0) return '';
    const empty = words.length ? 'No saved views match your search.'
      : directoryGroup === 'packs' ? 'No saved views from packs yet.' : 'No personal views yet.';
    return `<div class="saved-view-directory-list" data-view-library data-view-directory-group="${directoryGroup}">
      ${personal.length || packaged.length ? `<div class="saved-data-library-groups">
          ${group('saved-data-own-title', 'Your views', personal)}
          ${group('saved-data-packs-title', 'From packs', packaged)}
        </div>` : `<p role="status">${empty}</p>`}
    </div>`;
  };
  const render = (returnTo?: ViewFocus): void => {
    if (disposed) return;
    const active = doc.activeElement as HTMLInputElement | null;
    const searchBackFocused = active?.hasAttribute('data-search-saved-view-return') === true;
    const nameFocused = active?.hasAttribute('data-view-name') === true;
    const selection = nameFocused ? [active.selectionStart, active.selectionEnd, active.selectionDirection] as const : null;
    const action = active?.getAttribute('data-view-action');
    const id = active?.getAttribute('data-view-id');
    const priorOrder = viewOrder();
    const formFocused = active?.closest?.('[data-view-editor], .saved-data-confirm') != null;
    const inlineConflictFocused = active?.closest?.('[data-view-conflict-inline]') != null;
    const listFocused = active != null && active === tools.querySelector('details > summary');
    const previousSwitcher = tools.querySelector<HTMLDetailsElement>(VIEW_SWITCHER);
    const switcherScroll = previousSwitcher?.querySelector('[data-view-switcher-panel]')?.scrollTop ?? 0;
    const previousAlertDetails = tools.querySelector<HTMLDetailsElement>(ALERT_DETAILS);
    const previousAlertPanel = previousAlertDetails?.querySelector<HTMLElement>(ALERT_DETAILS_PANEL);
    const alertPanelScroll = previousAlertPanel?.scrollTop ?? 0;
    const alertDetailsFocused = previousAlertDetails?.contains(active) === true;
    const desktopView = switcherBreakpoint?.matches === true ? selectedView : null;
    const definition = child?.currentView() ?? null;
    const desktopConflict = canReviewConflictOnDesktop();
    if (conflictReview && (!desktopConflict || (!busy && !matchesConflictReview(conflictReview, conflictView, definition)))) {
      conflictReview = null;
    }
    const candidate = createAttempt?.input.request.definition ?? (edit?.kind === 'create' ? edit.reviewed : undefined) ?? definition;
    directory?.setState(directoryGroup, listing, busy);
    const desktopManagement = canManageInDialog();
    const managePopup = desktopManagement ? ' aria-haspopup="dialog"' : '';
    const dialogKind: ViewDialogKind | null = edit?.kind === 'create' && canReviewInDialog(candidate) ? 'create'
      : desktopManagement && edit?.kind === 'rename' ? 'rename'
      : desktopManagement && deleting !== null ? 'delete'
      : conflictReview !== null ? 'conflict' : null;
    const modal = dialogKind !== null;
    const managementDialog = dialogKind === 'rename' || dialogKind === 'delete';
    const conflictDialog = dialogKind === 'conflict';
    const manageTarget = edit?.view ?? deleting;
    const refreshState = `${listing || busy ? ' aria-disabled="true"' : ''}${listing ? ' aria-busy="true"' : ''}`;
    const reviewRefresh = managementDialog && managementRefreshAfter !== null && manageTarget
      ? `<button type="button" data-view-action="refresh" data-view-id="${e(manageTarget.id)}" aria-label="Refresh saved views"${refreshState}>${listing ? 'Refreshing…' : 'Refresh saved views'}</button>`
      : '';
    if (dialogKind === 'create' && edit?.kind === 'create' && !createAttempt && !edit.reviewed && candidate !== null) {
      edit.reviewed = structuredClone(candidate);
    }
    const feedback = managementDialog || conflictDialog ? listError ?? actionError : actionError;
    const error = feedback === null ? '' : `<p role="alert" tabindex="-1" data-view-error>${e(feedback)}</p>`;
    const canSave = !busy && definition !== null;
    const modified = selectedView !== null && lastDefinition !== null
      && !sameSavedDataViewDefinition(lastDefinition, selectedView.definition);
    const modifiedLabel = modified ? '<span class="saved-data-modified" data-view-modified>Modified</span>' : '';
    const updateButton = `<button type="button"${desktopView ? ' class="wc-button"' : ''} data-view-action="update" ${canSave && modified && conflictView === null ? '' : 'disabled'}>Update view</button>`;
    const desktopUpdate = desktopConflict
      ? `<span class="saved-data-modified" data-view-conflict-status role="status">View changed</span>
        <button type="button" class="wc-button" data-view-action="review-conflict" aria-haspopup="dialog"${!canSave || conflictRefreshAfter !== null ? ' aria-disabled="true"' : ''}>Review changes</button>`
      : modifiedLabel + updateButton;
    const supportsAlerts = selectedView !== null && savedDataViewSupportsAlerts(selectedView.definition);
    const alertDisabled = busy || conflictView !== null;
    const desktopAlertHelp = desktopConflict
      ? 'Your unsaved filter changes are not monitored. Review changes to replace the saved filters.'
      : ALERT_UNSAVED;
    const desktopWarnings = desktopView && supportsAlerts
      ? `${alertUnavailable(desktopView)}${modified ? `<p class="saved-data-alert-help">${desktopAlertHelp}</p>` : ''}` : '';
    const openedContext = selectedView && !desktopView
      ? `<p>Opened from <a href="${e(savedDataViewHref(selectedView.id))}" data-view-action="open" data-view-id="${e(selectedView.id)}">${e(selectedView.name)}</a></p>
        ${modifiedLabel}${updateButton}
        ${alertControls(selectedView, alertDisabled, pendingAlertId, 'inline')}
        ${supportsAlerts ? `<p class="saved-data-alert-help">${modified ? ALERT_UNSAVED : ALERT_GUIDANCE}</p>` : ''}` : desktopWarnings;
    // D-289 — two groups, because they answer to different people: the owner
    // owns their own views outright, and a pack owns its views' name and
    // settings. Mixing them would put Rename/Delete beside rows where those
    // controls are refused. Hidden pack views stay LISTED (sorted last) — the
    // only way back from Hide is a row you can still see.
    const ownViews = views.filter((view) => view.pack === undefined);
    const packViews = views.filter((view) => view.pack !== undefined)
      .sort((a, b) => Number(a.hidden ?? false) - Number(b.hidden ?? false));
    listOpen = tools.querySelector<HTMLDetailsElement>(VIEW_LIBRARY)?.open ?? listOpen;
    const searching = chrome === 'data' && definition?.tab === 'search';
    const deleted = chrome === 'data' && child?.activeLens() === 'data' && child.activeTab() === 'recently-deleted';
    const pageTitle = chrome === 'views' ? 'Saved views' : searching ? 'Search' : deleted ? 'Recently deleted' : 'Data';
    const title = renderRouteTitle(pageTitle);
    if (dataHeader?.heading && dataHeader.heading.textContent !== pageTitle) dataHeader.heading.textContent = pageTitle;
    tools.classList?.toggle('saved-data-compact', searching || deleted);
    const actions = `
      ${desktopView ? alertControls(desktopView, alertDisabled, pendingAlertId, 'toolbar', previousAlertDetails?.open === true) : ''}
      ${desktopView ? desktopUpdate : ''}
      ${((child === null || deleted) && !createAttempt) || (createAttempt && edit?.kind === 'create') ? '' : `<button type="button" class="wc-button" data-view-action="new"${canReviewInDialog(candidate) ? ' aria-haspopup="dialog"' : ''} ${!busy && (createAttempt || canSave) ? '' : 'disabled'}>${createAttempt ? 'Check saved view' : createTitle()}</button>`}
      ${chrome === 'views' ? `<button type="button" class="wc-button" data-view-action="refresh" aria-label="Refresh saved views"${refreshState}>${listing ? 'Refreshing…' : desktopView ? 'Refresh' : 'Refresh saved views'}</button>` : ''}
      ${desktopView ? `<a class="saved-data-views-link" data-view-action="manage" href="${e(serializeShellRoute('views'))}">Manage views</a>` : ''}
      ${chrome === 'data' ? `<a class="saved-data-views-link" href="${e(serializeShellRoute('views'))}">Saved views</a>` : ''}`;
    if (dataHeader && actions !== lastHeaderActions) {
      const viewsLinkFocused = dataHeader.actions.querySelector('.saved-data-views-link') === active && active !== null;
      dataHeader.actions.innerHTML = actions;
      lastHeaderActions = actions;
      if (viewsLinkFocused) dataHeader.actions.querySelector<HTMLElement>('.saved-data-views-link')?.focus({ preventScroll: true });
    }
    const header = dataHeader || directory ? '' : `
      <header class="saved-data-header${desktopView ? ' saved-data-reader-header' : ''}">${desktopView === null ? title : `
        <div class="saved-data-reader-title">
          ${title}${renderViewSwitcher(desktopView, ownViews, packViews, previousSwitcher?.open === true)}
        </div>`}
      ${viewSearchReturn ? `<a class="rx-btn rx-btn-outline" data-search-saved-view-return href="${e(viewSearchReturn.hash)}">Back to search</a>` : ''}
        <div class="saved-data-header-actions">${actions}</div></header>`;
    const noticeMarkup = notice === null ? '' : `<p role="status" tabindex="-1" data-view-notice>${e(notice)}</p>`;
    const directoryError = isDirectory && edit === null && deleting === null;
    const html = `${header}
      ${chrome !== 'views' ? '' : `${listing ? '<p role="status">Loading saved views…</p>' : ''}
        ${listError === null || managementDialog || conflictDialog ? '' : `<p role="alert">${e(listError)}</p>`}
        ${views.length === 0 && !listing && listError === null ? `<p>No saved views yet. Open Data, choose your records and filters, then select “Save current view”.</p>
          <a href="${e(serializeShellRoute('data'))}">Browse Data to save a view</a>` : ''}`}
      ${chrome === 'views' && retired.length > 0 && opts.savedViews.resolveRetired !== undefined
        ? `<section class="saved-data-retired" data-view-retired-list aria-label="Views a pack update replaced">
        ${retired.map((view) => `<div class="saved-data-retired-item" data-view-retired="${e(view.id)}" role="alert">
          <p>⚠ The ${e(view.pack?.slug ?? 'pack')} update replaced “${e(view.name)}”, and you had ${e(retiredSetup(view))}.</p>
          ${(view.retired?.replacements ?? []).map((next) => `<button type="button" data-view-action="retired-apply" data-view-id="${e(view.id)}" data-view-to="${e(next.id)}" ${busy ? 'disabled' : ''}>Set up “${e(next.name)}” the same way</button>`).join('')}
          <button type="button" data-view-action="retired-keep" data-view-id="${e(view.id)}" ${busy ? 'disabled' : ''}>Keep it as my own view</button>
          <button type="button" data-view-action="retired-dismiss" data-view-id="${e(view.id)}" ${busy ? 'disabled' : ''}>Dismiss</button>
        </div>`).join('')}
      </section>` : ''}
      ${isDirectory ? noticeMarkup + (directoryError ? error : '') + renderDirectory(ownViews, packViews, managePopup)
        : chrome === 'data' || desktopView !== null ? '' : `<details data-view-library ${listOpen ? 'open' : ''}><summary>Saved views${views.length ? ` (${views.length})` : ''}</summary>
        <p>Open a view to reload its current records on this server.</p>
        ${views.some(view => savedDataViewSupportsAlerts(view.definition)) ? '<p>Alerts notify you when additional tasks or records match the saved filters. Checks run every minute while this server runs. Enabling or resuming starts from the current matches.</p>' : ''}
        <div class="saved-data-library-groups">
          ${ownViews.length ? `<section class="saved-data-library-group" aria-labelledby="saved-data-own-title">
            <h3 class="saved-data-own-heading" id="saved-data-own-title">Your views</h3>
            <ul>${ownViews.map((view) => `<li>
              ${viewName(view)}
              ${viewManagement(view, busy, managePopup, pendingHiddenId)}
              ${alertControls(view, busy, pendingAlertId)}
            </li>`).join('')}</ul>
          </section>` : ''}
          ${packViews.length ? `<section class="saved-data-library-group" aria-labelledby="saved-data-packs-title">
            <h3 class="saved-data-pack-heading" id="saved-data-packs-title">From packs</h3>
            <p class="saved-data-pack-help">A pack sets these names and settings, and resets them when it updates. Hide one to drop it from your list — hiding is yours and survives the update.</p>
            <ul class="saved-data-pack-views">${packViews.map((view) => `<li ${view.hidden ? 'data-view-hidden=""' : ''}>
              ${viewName(view)}
              <span class="saved-data-pack-origin">From ${e(view.pack!.slug)}</span>
              ${view.hidden ? '<span class="saved-data-pack-origin">Hidden</span>' : ''}
              ${viewManagement(view, busy, managePopup, pendingHiddenId)}
              ${view.hidden ? '' : alertControls(view, busy, pendingAlertId)}
            </li>`).join('')}</ul>
          </section>` : ''}
        </div>
      </details>`}
      ${openedContext ? `<div class="saved-data-opened">${openedContext}</div>` : ''}
      ${conflictView === null || desktopConflict ? '' : `<div class="saved-data-conflict" data-view-conflict-inline role="group" aria-label="Review saved view changes" tabindex="-1">
        <p>This view changed in another browser. Review its saved settings before replacing them, or save your settings as a new view.</p>
        <p><strong>Currently saved as “${e(conflictView.name)}”:</strong> ${e(settingsSummary(conflictView.definition))}</p>
        ${savedDataViewSupportsAlerts(conflictView.definition) ? `<p>${e(alertSummary(conflictView))}</p>` : ''}
        ${lastDefinition === null ? '' : `<p><strong>Your settings:</strong> ${e(settingsSummary(lastDefinition))}</p>`}
        <button type="button" data-view-action="replace" ${canSave && conflictRefreshAfter === null ? '' : 'disabled'}>Replace saved settings</button>
      </div>`}
      ${edit === null ? '' : renderViewEditor(edit, createAttempt, busy, dialogKind === 'create' || dialogKind === 'rename', error, reviewRefresh)}
      ${deleting === null ? '' : renderViewDelete(deleting, busy, dialogKind === 'delete', error, reviewRefresh)}
      ${conflictDialog && conflictReview ? renderConflictReview(conflictReview, busy, error) : ''}
      ${modal || directoryError ? '' : error}
      ${isDirectory ? '' : noticeMarkup}`;
    const previousDialog = panels.querySelector<HTMLDialogElement>(VIEW_DIALOG);
    const previousKind = previousDialog?.getAttribute('data-saved-view-dialog') ?? null;
    const restoreConflictFocus = previousKind === 'conflict' && canFocusCompletion();
    const previousConflictBody = previousDialog?.querySelector<HTMLElement>(CONFLICT_BODY);
    const conflictScroll = previousConflictBody?.scrollTop ?? 0;
    const editor = panels.querySelector<HTMLFormElement>('[data-view-editor]');
    const editorName = editor?.querySelector<HTMLInputElement>('[data-view-name]');
    const currentEdit = edit;
    const keepEditor = currentEdit && editor && editorName && editorName.value === currentEdit.name
      && previousKind !== 'conflict' && previousKind === dialogKind && editor.getAttribute('data-view-editor') === (currentEdit.view?.id ?? 'new');
    const keepDialog = (previousKind === 'delete' || previousKind === 'conflict') && previousKind === dialogKind;
    if (keepEditor || keepDialog) {
      const next = doc.createElement('div');
      next.innerHTML = html;
      const nextDialog = next.querySelector<HTMLDialogElement>(VIEW_DIALOG);
      const nextEditor = next.querySelector('[data-view-editor]');
      updateAround(panels, next, (previousDialog ?? editor)!, (nextDialog ?? nextEditor)!);
      if (keepEditor) {
        // Keep the input connected for selection, composition and native Undo.
        editorName.disabled = busy && !modal;
        editorName.readOnly = (modal && busy) || (currentEdit.kind === 'create' && createAttempt !== null);
        if (modal) editor.setAttribute('aria-busy', String(busy));
        // Keep an unchanged button connected through pointer-down and pointer-up.
        const label = editorName.closest('label')!;
        const nextLabel = nextEditor!.querySelector('label')!;
        if (siblingMarkup(editor, label) !== siblingMarkup(nextEditor!, nextLabel)) {
          updateAround(editor, nextEditor!, label, nextLabel);
        }
      } else if (previousDialog && nextDialog && previousDialog.innerHTML !== nextDialog.innerHTML) {
        previousDialog.innerHTML = nextDialog.innerHTML;
      }
    } else {
      if (previousDialog?.open) previousDialog.close();
      panels.innerHTML = html;
    }
    const dialog = panels.querySelector<HTMLDialogElement>(VIEW_DIALOG);
    if (dialog && !dialog.open) dialog.showModal();
    const revealInline = (previousKind === 'rename' || previousKind === 'delete') && dialog === null
      && (edit !== null || deleting !== null);
    const focusOptions = revealInline ? undefined : { preventScroll: true };
    const switcherPanel = tools.querySelector<HTMLElement>('[data-view-switcher-panel]');
    if (switcherPanel && switcherScroll > 0) switcherPanel.scrollTop = switcherScroll;
    const alertPanel = tools.querySelector<HTMLElement>(ALERT_DETAILS_PANEL);
    if (alertPanel && alertPanelScroll > 0) alertPanel.scrollTop = alertPanelScroll;
    const conflictBody = dialog?.querySelector<HTMLElement>(CONFLICT_BODY);
    if (conflictBody && conflictScroll > 0) conflictBody.scrollTop = conflictScroll;
    if (returnTo) restoreViewFocus(returnTo, previousKind !== 'create');
    else if ((restoreConflictFocus && !conflictDialog) || (desktopConflict && inlineConflictFocused)) {
      const target = tools.querySelector<HTMLElement>('[data-view-action="review-conflict"]')
        ?? tools.querySelector<HTMLElement>('[data-view-conflict-inline]')
        ?? tools.querySelector<HTMLElement>('[data-view-action="refresh"]');
      target?.focus({ preventScroll: desktopView !== null });
    } else if (conflictBody && active === previousConflictBody && active !== conflictBody) conflictBody.focus({ preventScroll: true });
    else if (previousDialog && edit === null && deleting === null && formOrigin) restoreViewFocus(formOrigin, previousKind !== 'create');
    else if (alertDetailsFocused) {
      const wasPanelFocused = previousAlertDetails?.open && active === previousAlertPanel;
      const target = (wasPanelFocused ? alertPanel : tools.querySelector<HTMLElement>(`${ALERT_DETAILS} > summary`))
        ?? tools.querySelector<HTMLElement>('[data-opened-view-alert] button:enabled')
        ?? tools.querySelector<HTMLElement>('[data-view-action="refresh"]');
      target?.focus(alertPanel ? { preventScroll: true } : undefined);
    }
    else if (listFocused || (desktopView === null && previousSwitcher?.contains(active))) {
      tools.querySelector<HTMLElement>('details > summary')?.focus({ preventScroll: true });
    } else if (nameFocused) {
      const input = tools.querySelector<HTMLInputElement>('[data-view-name]');
      if (input !== active) {
        input?.focus(focusOptions);
        if (selection !== null) input?.setSelectionRange(selection[0] ?? 0, selection[1] ?? 0, selection[2] ?? undefined);
      }
      if (!input && formOrigin) restoreViewFocus(formOrigin, false);
    } else if (action !== null && action !== undefined && action !== 'directory-group') {
      const target = viewControls().find(element => element.getAttribute('data-view-action') === action
        && element.getAttribute('data-view-id') === id);
      if (target) target.focus(focusOptions);
      else if (formFocused && formOrigin) restoreViewFocus(formOrigin, false);
      else if (id != null) restoreViewFocus({ action, id, order: priorOrder }, false);
      else if (action === 'manage') tools.querySelector<HTMLElement>('details > summary')?.focus({ preventScroll: true });
    }
    if (previousDialog && previousKind !== 'conflict' && !dialog && (edit !== null || deleting !== null) && active?.closest('.saved-data-dialog-details')) {
      tools.querySelector<HTMLElement>(edit ? '[data-view-name]' : '[data-view-error]')?.focus(focusOptions);
    }
    if (dialog && !dialog.contains(doc.activeElement)) {
      const target = dialog.querySelector<HTMLElement>('[data-view-error], [data-view-name], [data-view-action="cancel"]:enabled, [data-view-action="cancel-conflict"]:enabled')
        ?? dialog.querySelector<HTMLElement>('h2');
      target?.focus({ preventScroll: true });
    }
    if (searchBackFocused) tools.querySelector<HTMLElement>('[data-search-saved-view-return]')?.focus({ preventScroll: true });
    if (edit === null && deleting === null) { formOrigin = null; managementRefreshAfter = null; }
  };

  const refreshViews = async (): Promise<void> => {
    const seq = ++listSeq;
    listing = true;
    listError = null;
    render();
    try {
      const result = await opts.savedViews.list();
      if (disposed || seq !== listSeq) return;
      createMode = result.create_once === true && opts.savedViews.createOnce && opts.savedViews.getCreation ? 'safe' : 'legacy';
      views = result.views;
      retired = result.retired ?? [];
      if (managementRefreshAfter !== null && seq > managementRefreshAfter) managementRefreshAfter = null;
      if (conflictRefreshAfter !== null && seq > conflictRefreshAfter) conflictRefreshAfter = null;
      if (selectedView !== null) {
        const latest = views.find((view) => view.id === selectedView?.id);
        if (latest === undefined) {
          notice = `“${selectedView.name}” was deleted in another browser. You can save your current settings as a new view.`;
          selectedView = null; conflictView = null;
          child?.detachSavedView();
        } else if (latest.revision > selectedView.revision && latest.revision >= (conflictView?.revision ?? 0)) conflictView = latest;
        else if (latest.revision === selectedView.revision) selectedView = latest;
      }
      if (edit?.view != null) {
        const latest = views.find((view) => view.id === edit?.view?.id);
        if (latest === undefined) edit = null;
        else if (latest.revision !== edit.view.revision) {
          edit = { ...edit, view: latest };
          actionError = `The current name is “${latest.name}”. Review your name and save again.`;
        }
      }
      if (deleting !== null) {
        const latest = views.find(view => view.id === deleting?.id);
        if (canManageInDialog() && latest && latest.revision !== deleting.revision) {
          actionError = `This view changed in another browser. Review “${latest.name}” before deleting it.`;
        }
        deleting = latest ?? null;
      }
    } catch (error) {
      if (disposed || seq !== listSeq) return;
      listError = humanizeRpcError(error);
    } finally {
      if (!disposed && seq === listSeq) {
        listing = false;
        render();
        if (directoryReturn && listError === null) {
          const origin = directoryReturn;
          directoryReturn = undefined;
          const link = viewControls().find(control => control.getAttribute('data-view-action') === 'open'
            && control.getAttribute('data-view-id') === origin.id);
          restoreListScroll(opts.root, origin.scroll);
          if (link) {
            link.focus({ preventScroll: true });
            const rect = link.getBoundingClientRect(), bounds = opts.root.getBoundingClientRect();
            if (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) link.scrollIntoView({ block: 'nearest' });
          } else directory?.search.focus();
        }
      }
    }
  };
  const showLoadError = (message: string): void => {
    child?.dispose();
    child = null;
    loadError = message;
    content.innerHTML = `<section data-recued-data-route><p role="alert">${e(message)}</p>
      <button type="button" data-view-load-retry>Retry saved view</button> <a href="#data">Browse Data</a></section>`;
    render();
  };
  const mountData = (view?: SavedDataView): DataRoute => {
    child?.dispose();
    child = null;
    content.innerHTML = '';
    selectedView = view ?? null;
    conflictView = null; conflictReview = null; conflictRefreshAfter = null; lastDefinition = null;
    const options: BootstrapDataRouteOptions = { ...opts, root: content, hideHeading: true, desktopToolbar: dataHeader,
      onHashSync: hash => {
        if (viewSearchReturn && hash !== viewSearchReturn.destinationHash) { viewSearchReturn = undefined; render(); }
        opts.onHashSync?.(hash);
      },
      onViewChange: (definition) => {
        if (definition !== null) lastDefinition = definition;
        opts.onViewChange?.(definition);
        render();
      },
      onSavedViewReviewed: (reviewed) => {
        if (selectedView?.id !== reviewed.id || selectedView.revision >= reviewed.revision
          || (conflictView !== null && conflictView.revision > reviewed.revision)) return;
        views = views.map(entry => entry.id === reviewed.id ? reviewed : entry);
        listSeq += 1;
        listing = false;
        if (sameSavedDataViewDefinition(selectedView.definition, reviewed.definition)) {
          selectedView = reviewed;
          conflictView = null;
          conflictReview = null;
        } else {
          conflictView = reviewed;
        }
        opts.onSavedViewReviewed?.(reviewed);
        render();
      },
    };
    if (view !== undefined) {
      options.savedView = view;
      options.initialTab = view.definition.tab;
      delete options.initialEntityId;
      delete options.initialCollectionSlug;
      if ('collection_slug' in view.definition && view.definition.collection_slug !== null) {
        options.initialCollectionSlug = view.definition.collection_slug;
      }
    }
    child = bootstrapDataRoute(options);
    render();
    return child;
  };
  const loadView = async (): Promise<void> => {
    const id = opts.savedViewId;
    if (id === undefined) {
      // ⛔ `#views` WITH NO ID MOUNTS NOTHING UNDERNEATH. The bare views surface
      // is the list; mounting a Data route beneath it would run four collection
      // reads to paint a Contacts table nobody asked for, under a heading that
      // says "Saved views".
      if (chrome === 'views') { render(); return; }
      await mountData().whenLoaded();
      return;
    }
    const seq = ++loadSeq;
    loadError = null;
    child?.dispose();
    child = null;
    content.innerHTML = '<section data-recued-data-route aria-busy="true"><p role="status">Loading saved view…</p></section>';
    render();
    try {
      const { view } = await opts.savedViews.get({ id });
      if (disposed || seq !== loadSeq) return;
      if (view === null) { showLoadError('This server does not have that saved view any more.'); return; }
      if (viewSearchReturn && !sameSavedViewSearchSelection(viewSearchReturn.selection, readSavedViewSearchRow(view))) {
        showLoadError('This saved view changed or is no longer available. Return to search and refresh saved views before opening it.'); return;
      }
      const definition = parseSavedDataViewDefinition(view.definition);
      if (view.id !== id || definition === null) { showLoadError('This saved view has settings this version of Recued cannot open.'); return; }
      // ⛔ A PRE-D-290 "Today" VIEW MEANT "take me to Today", and Today is its
      // own route now. Mounting it here would set `initialTab = 'today'`, which
      // is no longer a `DataTabId`, so the Data route would fall back to
      // Contacts — the owner presses "My day" and lands on their contact list,
      // with nothing anywhere saying why. Send them where they meant to go.
      if (definition.tab === 'today') {
        const target = serializeShellRoute('today');
        const view_ = doc.defaultView;
        if (view_ != null) {
          if (viewSearchReturn || opts.directoryNavigation?.redirect(id, target)) view_.location.replace(target);
          else view_.location.hash = target;
        }
        return;
      }
      // ⛔ The same, for a view of the removed "Webhook deliveries" tab
      // (2026-10-10): it browsed a collection nothing ever filled. The owner's
      // webhooks and their deliveries are on Connections → Webhooks.
      if (definition.tab === 'webhook') {
        const target = serializeShellRoute('connections', 'webhooks');
        const view_ = doc.defaultView;
        if (view_ != null) {
          if (viewSearchReturn || opts.directoryNavigation?.redirect(id, target)) view_.location.replace(target);
          else view_.location.hash = target;
        }
        return;
      }
      await mountData({ ...view, definition }).whenLoaded();
    } catch (error) {
      if (!disposed && seq === loadSeq) showLoadError(humanizeRpcError(error));
    }
  };

  const saveNewView = async (checking = false): Promise<void> => {
    if (busy || edit?.kind !== 'create') return;
    if (createAttempt?.phase === 'uncertain' && !checking) return;
    const name = edit.name;
    const definition = createAttempt?.input.request.definition ?? edit.reviewed ?? child?.currentView();
    if (!definition) { actionError = 'Go back to a list or a search before you save a view.'; render(); return; }
    if (!name.trim()) { actionError = 'Give this view a name.'; render(); return; }
    const captured = structuredClone(definition);
    const retrying = createAttempt !== null;
    busy = true; actionError = null; render();
    try {
      if (createMode === 'unknown' && createAttempt === null) {
        await refreshViews();
        if (disposed) return;
        if (createMode === 'unknown') throw new Error('Could not check saved-view support. Try saving again when your server is available.');
      }
      createAttempt ??= { input: newSavedViewCreateAttempt(name, captured, createMode === 'safe'), phase: 'uncertain', message: 'Saving this view…' };
      const attempt = createAttempt;
      let observation = listSeq;
      let result: SavedViewCreateResult;
      if (checking && !attempt.input.safe) {
        await refreshViews();
        result = { kind: 'uncertain', message: listError === null ? 'Inspect Saved views before starting another save. The original save may already exist.' : `Could not load Saved views: ${listError}` };
      } else result = checking ? await checkSavedViewCreation(opts.savedViews, attempt.input) : await submitSavedViewCreation(opts.savedViews, attempt.input, retrying);
      if (disposed || createAttempt !== attempt) return;
      if (attempt.input.safe && observation !== listSeq && (result.kind === 'saved' || result.kind === 'removed')) {
        observation = listSeq;
        result = await checkSavedViewCreation(opts.savedViews, attempt.input);
        if (disposed || createAttempt !== attempt) return;
        if (observation !== listSeq) result = { kind: 'uncertain', message: 'Saved views changed while this save was being checked. Check it again.' };
      }
      if (result.kind === 'saved') {
        const existing = views.find(view => view.id === result.view.id);
        const view = existing && existing.revision > result.view.revision ? existing : result.view;
        views = [...views.filter(entry => entry.id !== view.id), view].sort((a, b) => a.name.localeCompare(b.name));
        listSeq++; listing = false; createAttempt = null; edit = null;
        const changed = view.name !== attempt.input.request.name || !sameSavedDataViewDefinition(view.definition, attempt.input.request.definition);
        notice = changed ? `Your save completed. The view is now “${view.name}” with newer settings. Open it from Saved views to review it.`
          : `Saved “${view.name}”. Open it from Saved views.`;
      } else if (result.kind === 'removed') {
        views = views.filter(view => view.id !== result.view_id);
        listSeq++; listing = false;
        createAttempt = null; edit = null;
        notice = 'This view was saved and later removed. It has not been recreated.';
      } else if (result.kind === 'rejected') {
        createAttempt = null; actionError = result.message;
        // Re-read support after an explicit refusal rather than silently
        // falling back to a different write on the same click.
        if (opts.savedViews.createOnce && opts.savedViews.getCreation) createMode = 'unknown';
      } else {
        createAttempt = { ...attempt, phase: result.kind, message: result.message };
      }
    } catch (error) { if (!disposed) actionError = humanizeRpcError(error); }
    finally { if (!disposed) { busy = false; render(); } }
  };

  const showManagementError = (error: unknown): void => {
    actionError = humanizeRpcError(error);
    const { code } = classifyRpcError(error);
    if (code === 'conflict' || code === 'not_found') managementRefreshAfter = listSeq;
  };
  const finishManagement = (completed: boolean, startedInDialog: boolean): void => {
    const returnFocus = canFocusCompletion();
    const focusRow = isDirectory || startedInDialog || panels.querySelector(VIEW_DIALOG) !== null;
    busy = false;
    render(completed && focusRow && returnFocus ? formOrigin ?? undefined : undefined);
    if (completed && !focusRow && returnFocus) focus('[data-view-notice]');
  };
  const save = async (): Promise<void> => {
    if (busy || edit === null) return;
    if (edit.kind === 'create') { await saveNewView(); return; }
    const startedInDialog = canManageInDialog();
    if (startedInDialog && managementRefreshAfter !== null) return;
    const editing = edit;
    if (!editing.name.trim()) { actionError = 'Give this view a name.'; render(); return; }
    busy = true;
    actionError = null;
    render();
    try {
      const result = await opts.savedViews.rename({ id: editing.view.id, expected_revision: editing.view.revision, name: editing.name });
      if (disposed) return;
      views = [...views.filter((view) => view.id !== result.view.id), result.view]
        .sort((a, b) => a.name.localeCompare(b.name));
      listSeq += 1;
      listing = false;
      edit = null;
      if (selectedView?.id === result.view.id) {
        if (editing.view.revision === selectedView.revision) {
          selectedView = result.view; conflictView = null;
          child?.bindSavedView(result.view);
        } else conflictView = result.view;
      }
      notice = `Saved “${result.view.name}”. Open it from Saved views.`;
    } catch (error) {
      if (!disposed) showManagementError(error);
    } finally {
      if (!disposed) finishManagement(edit === null, startedInDialog);
    }
  };
  const update = async (replace: boolean, fromReview = false): Promise<void> => {
    const draft = child?.currentView();
    const review = fromReview ? conflictReview : null;
    if (replace && (conflictRefreshAfter !== null || (canReviewConflictOnDesktop() && !fromReview))) return;
    if (fromReview && !matchesConflictReview(review, conflictView, draft)) { render(); return; }
    const base = review?.saved ?? (replace ? conflictView : selectedView);
    const definition = review?.changes ?? draft;
    if (busy || base === null || definition == null
      || (!replace && (conflictView !== null || sameSavedDataViewDefinition(definition, base.definition)))) return;
    if (child?.hasInFlightWork()) {
      actionError = 'Finish what you are doing before you change a saved view.'; render(); return;
    }
    busy = true; actionError = null; notice = null;
    render();
    try {
      // Freeze both the reviewed revision and settings before awaiting the write.
      const { view } = await opts.savedViews.update({ id: base.id, expected_revision: base.revision, definition });
      if (disposed || selectedView?.id !== view.id) return;
      const latest = conflictView && conflictView.revision > view.revision ? conflictView : null;
      views = [...views.filter((entry) => entry.id !== view.id), latest ?? view].sort((a, b) => a.name.localeCompare(b.name));
      listSeq += 1; listing = false;
      selectedView = view; conflictView = latest; conflictReview = null;
      child?.bindSavedView(view);
      notice = `Updated “${view.name}”. Its bookmark stays the same.`;
    } catch (error) {
      if (disposed) return;
      actionError = humanizeRpcError(error);
      const code = classifyRpcError(error).code;
      if (code === 'conflict' || code === 'not_found') {
        if (fromReview) {
          conflictReview = null;
          conflictRefreshAfter = listSeq;
        }
        await refreshViews();
        if (!disposed && listError === null && canReviewConflictOnDesktop()) actionError = null;
      }
    } finally {
      if (!disposed) {
        const returnFocus = canFocusCompletion();
        const active = doc.activeElement;
        const focusReview = !fromReview && (active == null || active === doc.body || active === opts.root
          || active.getAttribute('data-view-action') === 'update');
        busy = false; render();
        if (notice !== null && returnFocus) focus('[data-view-notice]');
        else if (focusReview && canReviewConflictOnDesktop()) {
          tools.querySelector<HTMLElement>('[data-view-action="review-conflict"]')?.focus({ preventScroll: true });
        }
      }
    }
  };
  const remove = async (): Promise<void> => {
    if (busy || deleting === null) return;
    const startedInDialog = canManageInDialog();
    if (startedInDialog && managementRefreshAfter !== null) return;
    const view = deleting;
    busy = true;
    actionError = null;
    render();
    try {
      const result = await opts.savedViews.delete({ id: view.id, expected_revision: view.revision });
      if (disposed) return;
      if (!result.deleted) {
        managementRefreshAfter = listSeq;
        actionError = 'The view was not deleted. Load your saved views again and try once more.';
        return;
      }
      views = views.filter((entry) => entry.id !== view.id);
      listSeq += 1;
      listing = false;
      deleting = null;
      notice = `Deleted “${view.name}”.`;
      if (selectedView?.id === view.id) {
        selectedView = null; conflictView = null;
        child?.detachSavedView();
      }
    } catch (error) {
      if (!disposed) showManagementError(error);
    } finally {
      if (!disposed) finishManagement(deleting === null, startedInDialog);
    }
  };
  /** D-289 — the owner's dismissal of a pack view.
   *
   *  ⛔ HIDE, NOT DELETE, AND THE DIFFERENCE IS WHO OWNS THE ROW. The pack sets
   *  the name and settings and re-asserts them on every update, so a Delete
   *  here would be undone by the next install — D-145 PA10's rule is not to
   *  render a control the substrate reverses. Hiding is the owner's, and the
   *  install path steps around it. */
  const toggleHidden = async (view: SavedDataView): Promise<void> => {
    if (busy || view.pack === undefined) return;
    busy = true; pendingHiddenId = view.id; actionError = null; notice = null; render();
    const hidden = view.hidden !== true;
    try {
      const { view: saved } = await opts.savedViews.update({
        id: view.id, expected_revision: view.revision, hidden,
      });
      if (disposed) return;
      views = views.map(entry => entry.id === saved.id && entry.revision <= saved.revision ? saved : entry);
      listSeq += 1; listing = false;
      notice = hidden
        ? `Hid “${saved.name}”. It stays hidden when ${view.pack.slug} updates.`
        : `Showing “${saved.name}” again.`;
    } catch (error) {
      if (!disposed) actionError = humanizeRpcError(error);
    } finally {
      if (!disposed) {
        const active = doc.activeElement;
        const returnTo = active?.getAttribute('data-view-action') === 'hide' && active.getAttribute('data-view-id') === view.id
          ? { action: 'hide', id: view.id, order: viewOrder() } : undefined;
        busy = false; pendingHiddenId = null; render(returnTo);
      }
    }
  };

  /** D-300 — the owner's answer to a view a pack update replaced. */
  const resolveRetiredView = async (
    view: SavedDataView,
    action: 'retired-apply' | 'retired-keep' | 'retired-dismiss',
    toId: string | null,
  ): Promise<void> => {
    const resolve = opts.savedViews.resolveRetired;
    if (busy || resolve === undefined) return;
    const next = view.retired?.replacements.find((replacement) => replacement.id === toId);
    if (action === 'retired-apply' && next === undefined) return;
    busy = true; actionError = null; notice = null; render();
    try {
      await resolve(action === 'retired-apply'
        ? { id: view.id, action: 'apply', to_id: next!.id }
        : { id: view.id, action: action === 'retired-keep' ? 'keep' : 'dismiss' });
      if (disposed) return;
      retired = retired.filter((entry) => entry.id !== view.id);
      notice = action === 'retired-apply'
        ? `Set up “${next!.name}” the way “${view.name}” was.`
        : action === 'retired-keep'
          ? `Kept “${view.name}” as your own view.`
          : `Dismissed “${view.name}”.`;
    } catch (error) {
      if (disposed) return;
      actionError = humanizeRpcError(error);
    } finally {
      if (!disposed) {
        busy = false;
        pending = refreshViews();
      }
    }
  };

  const toggleAlert = async (view: SavedDataView, fromToolbar: boolean): Promise<void> => {
    if (busy || !savedDataViewSupportsAlerts(view.definition)) return;
    busy = true; pendingAlertId = view.id; actionError = null; notice = null; render();
    const enabled = !view.alert?.enabled;
    try {
      const { view: saved } = await opts.savedViews.update({ id: view.id, expected_revision: view.revision,
        // D-269 — the SERVER's zone. This alert is evaluated by a server-side
        // sweep with no client attached, so the browser's zone was never right;
        // and because the value is FROZEN at first enable, an alert switched on
        // from a laptop abroad carried the travel zone for good.
        alert: { enabled, time_zone: view.alert?.time_zone ?? stampZone(opts.serverTimeZone) },
      });
      if (disposed) return;
      views = [...views.filter(entry => entry.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name));
      listSeq += 1; listing = false;
      if (selectedView?.id === saved.id) {
        if (selectedView.revision === view.revision) {
          selectedView = saved; conflictView = null; child?.bindSavedView(saved);
        } else conflictView = saved;
      }
      notice = enabled ? `Alerts on for “${saved.name}”. You’ll be notified when another ${saved.definition.tab === 'records' ? 'record' : 'task'} matches its saved filters.`
        : `Alerts paused for “${saved.name}”.`;
    } catch (error) {
      if (disposed) return;
      actionError = humanizeRpcError(error);
      const code = classifyRpcError(error).code;
      if (code === 'conflict' || code === 'not_found') await refreshViews();
    } finally {
      if (!disposed) {
        const returnFocus = canFocusCompletion();
        const active = doc.activeElement;
        const keepFocus = (isDirectory && active?.getAttribute('data-view-action') === 'alert'
          && active.getAttribute('data-view-id') === view.id)
          || (fromToolbar && active?.closest('.saved-data-reader-header, [data-opened-view-alert]') != null
            && (actionError === null || active.getAttribute('data-view-action') !== 'alert'));
        busy = false; pendingAlertId = null; render();
        if (returnFocus && !keepFocus) {
          if (notice !== null) focus('[data-view-notice]');
          else if (actionError !== null) focus('[data-view-error]');
        }
      }
    }
  };
  const closeDisclosure = (details: HTMLDetailsElement, restoreFocus: boolean): void => {
    details.open = false;
    if (restoreFocus) details.querySelector('summary')?.focus({ preventScroll: true });
  };
  const dismissReaderDisclosuresOutside = (event: Event): void => {
    for (const details of Array.from(tools.querySelectorAll<HTMLDetailsElement>(READER_DISCLOSURES))) {
      if (details.open && !details.contains(event.target as Node)) closeDisclosure(details, false);
    }
  };
  const dismissEditor = (): void => {
    const origin = formOrigin;
    edit = null; deleting = null; actionError = null;
    if (createAttempt) notice = 'An earlier save still needs confirmation. Choose Check saved view to continue.';
    render(origin ?? undefined);
  };
  const dismissConflictReview = (): void => {
    conflictReview = null; actionError = null;
    render();
  };
  const cancelDialog = (event: Event): void => {
    const kind = (event.target as Element | null)?.getAttribute('data-saved-view-dialog');
    if (kind == null) return;
    event.preventDefault();
    if (busy) return;
    if (kind === 'conflict') dismissConflictReview();
    else dismissEditor();
  };
  const click = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const control = target?.closest<HTMLElement>('[data-view-action]');
    if (control === null || control === undefined) return;
    const action = control.getAttribute('data-view-action');
    if (action === 'save') return; // native form submission also supports Enter
    if (busy || action === 'refresh' && listing) { event.preventDefault(); return; }
    if (action === 'manage') return;
    if (action === 'open') {
      const pointer = event as MouseEvent;
      const ordinary = !event.defaultPrevented && !pointer.altKey && !pointer.ctrlKey
        && !pointer.metaKey && !pointer.shiftKey && !pointer.button;
      const switcher = control.closest<HTMLDetailsElement>(VIEW_SWITCHER);
      const sameAddress = doc.defaultView?.location.hash === control.getAttribute('href');
      if (switcher) {
        const { altKey, ctrlKey, metaKey, shiftKey } = event as MouseEvent;
        if (altKey || ctrlKey || metaKey || shiftKey) return;
        closeDisclosure(switcher, switcher.contains(doc.activeElement));
      }
      if (child !== null && (child.hasInFlightWork() || child.currentView() === null)) {
        event.preventDefault(); actionError = 'Finish or close what you are doing before you open a saved view.'; render();
      } else if (sameAddress) {
        event.preventDefault(); pending = loadView();
      } else if (isDirectory && ordinary) {
        const id = control.getAttribute('data-view-id'), href = control.getAttribute('href');
        if (id && href) opts.directoryNavigation?.remember({
          id, group: directoryGroup, query: directoryQuery, openActions, scroll: readListScroll(opts.root),
        }, href);
      }
      return;
    }
    event.preventDefault();
    if (action === 'directory-group') {
      const group = control.getAttribute('data-view-group');
      if (group === 'all' || group === 'own' || group === 'packs') {
        directoryGroup = group;
        openActions = null;
        render();
        restoreListScroll(opts.root, { top: 0, left: 0 });
      }
      return;
    }
    if (action === 'row-actions') {
      const id = control.getAttribute('data-view-id');
      openActions = id === openActions ? null : id;
      control.focus({ preventScroll: true });
      render();
      return;
    }
    actionError = null;
    notice = null;
    if (action === 'check-create') { pending = saveNewView(true); return; }
    if (action === 'refresh') { pending = refreshViews(); return; }
    if (action === 'review-conflict') {
      const draft = child?.currentView();
      if (conflictView && draft && canReviewConflictOnDesktop() && conflictRefreshAfter === null) {
        conflictReview = { saved: structuredClone(conflictView), changes: structuredClone(draft) };
        render();
      }
      return;
    }
    if (action === 'update' || action === 'replace') {
      const fromReview = control.closest(CONFLICT_DIALOG) !== null;
      if (fromReview) control.focus({ preventScroll: true });
      pending = update(action === 'replace', fromReview);
      return;
    }
    if (action === 'cancel-conflict') { dismissConflictReview(); return; }
    if (action === 'cancel') { dismissEditor(); return; }
    if (action === 'confirm-delete') { pending = remove(); return; }
    if (action === 'retired-apply' || action === 'retired-keep' || action === 'retired-dismiss') {
      const replaced = retired.find((entry) => entry.id === control.getAttribute('data-view-id'));
      if (replaced) pending = resolveRetiredView(replaced, action, control.getAttribute('data-view-to'));
      return;
    }
    const view = views.find((entry) => entry.id === control.getAttribute('data-view-id'));
    if (action === 'hide') {
      if (view) {
        control.focus({ preventScroll: true });
        pending = toggleHidden(view);
      }
      return;
    }
    if (action === 'alert') {
      const openedAlert = control.closest('[data-opened-view-alert]');
      const targetView = openedAlert ? selectedView : view;
      if (targetView && (!openedAlert || conflictView === null)) {
        const fromToolbar = openedAlert?.getAttribute('data-opened-view-alert') === 'toolbar';
        if (fromToolbar || isDirectory) control.focus({ preventScroll: true });
        pending = toggleAlert(targetView, fromToolbar);
      }
      return;
    }
    if (action === 'new') {
      if (!createAttempt && (child?.currentView() == null || child.hasInFlightWork())) {
        actionError = 'Go back to a list or a search before you save a view.'; render(); return;
      }
      formOrigin = { action: 'new', id: null, order: viewOrder() };
      edit = { kind: 'create', view: null, name: createAttempt?.input.request.name ?? '', title: createTitle() }; deleting = null;
    } else if (view !== undefined && action === 'rename') {
      formOrigin = { action, id: view.id, order: viewOrder() };
      managementRefreshAfter = null;
      edit = { kind: 'rename', view, name: view.name }; deleting = null;
    } else if (view !== undefined && action === 'delete') {
      formOrigin = { action, id: view.id, order: viewOrder() };
      managementRefreshAfter = null;
      deleting = view; edit = null;
    }
    render();
    if (edit !== null) focus('[data-view-name]');
    else if (!canManageInDialog()) focus('[data-view-action="confirm-delete"]');
  };
  const input = (event: Event): void => {
    const target = event.target as HTMLInputElement | null;
    if (target !== null && target === directory?.search) {
      directoryQuery = target.value;
      openActions = null;
      render();
      restoreListScroll(opts.root, { top: 0, left: 0 });
    } else if (!busy && edit !== null && !(edit.kind === 'create' && createAttempt) && target?.hasAttribute('data-view-name')) {
      edit.name = target.value;
    }
  };
  const submit = (event: Event): void => { event.preventDefault(); pending = save(); };
  const keydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    if ((event.target as HTMLElement | null)?.closest(VIEW_DIALOG)) {
      event.stopPropagation();
      return;
    }
    const disclosure = Array.from(tools.querySelectorAll<HTMLDetailsElement>(READER_DISCLOSURES)).find(details => details.open);
    if (disclosure) {
      event.preventDefault(); event.stopPropagation(); closeDisclosure(disclosure, true); return;
    }
    if (busy) return;
    if (edit !== null || deleting !== null) {
      event.preventDefault();
      dismissEditor();
    } else if (openActions !== null && (event.target as HTMLElement | null)?.closest('[data-view-directory-row]')) {
      event.preventDefault();
      event.stopPropagation();
      const id = openActions;
      openActions = null;
      render({ action: 'row-actions', id, order: viewOrder() });
    }
  };
  const retry = (event: Event): void => {
    if ((event.target as HTMLElement | null)?.hasAttribute('data-view-load-retry')) pending = loadView();
  };
  const onSwitcherBreakpointChange = (): void => render();
  switcherBreakpoint?.addEventListener?.('change', onSwitcherBreakpointChange);
  const onDialogBreakpointChange = (): void => render();
  dialogBreakpoint?.addEventListener?.('change', onDialogBreakpointChange);
  if (switcherBreakpoint) {
    doc.addEventListener('pointerdown', dismissReaderDisclosuresOutside);
    doc.addEventListener('focusin', dismissReaderDisclosuresOutside);
  }
  const cancelDirectoryReturn = (): void => { directoryReturn = undefined; };
  if (isDirectory) {
    doc.addEventListener('pointerdown', cancelDirectoryReturn, true);
    doc.addEventListener('keydown', cancelDirectoryReturn, true);
    tools.addEventListener('focusin', cancelDirectoryReturn);
  }
  tools.addEventListener('click', click);
  tools.addEventListener('input', input);
  tools.addEventListener('submit', submit);
  tools.addEventListener('keydown', keydown);
  tools.addEventListener('cancel', cancelDialog, true);
  content.addEventListener('click', retry);
  pending = Promise.all([loadView(), refreshViews()]).then(() => {});
  return {
    whenLoaded: async () => { await pending; await child?.whenLoaded(); },
    navigateDeepLink: (hash: string): boolean => !busy && edit === null && deleting === null
      && child?.navigateDeepLink?.(hash) === true,
    navigateDeepLinkAfterLeave: (hash: string): boolean => !busy && edit === null && deleting === null
      && child?.navigateDeepLinkAfterLeave?.(hash) === true,
    getRunPageContext: () => child?.getRunPageContext() ?? null,
    getRecoveryContextFreshness: (): 'current' | 'unavailable' =>
      disposed || child === null || loadError !== null || listError !== null
        ? 'unavailable' : child.getRecoveryContextFreshness(),
    refresh: () => {
      const listing = refreshViews();
      if (loadError !== null) pending = Promise.all([loadView(), listing]).then(() => {});
      else {
        child?.refresh();
        pending = Promise.all([listing, child?.whenLoaded()]).then(() => {});
      }
    },
    hasInFlightWork: () => busy || child?.hasInFlightWork() === true,
    inFlightWorkPrompt: () => busy ? 'You are part-way through changing a saved view. Leave anyway?' : child?.inFlightWorkPrompt() ?? null,
    hasUnsavedChanges: () => child?.hasUnsavedChanges() === true,
    unsavedChangesPrompt: () => child?.unsavedChangesPrompt() ?? null,
    dispose: () => {
      disposed = true; listSeq += 1; loadSeq += 1;
      child?.dispose();
      switcherBreakpoint?.removeEventListener?.('change', onSwitcherBreakpointChange);
      dialogBreakpoint?.removeEventListener?.('change', onDialogBreakpointChange);
      panels.querySelector<HTMLDialogElement>(VIEW_DIALOG)?.close();
      if (switcherBreakpoint) {
        doc.removeEventListener('pointerdown', dismissReaderDisclosuresOutside);
        doc.removeEventListener('focusin', dismissReaderDisclosuresOutside);
      }
      if (isDirectory) {
        doc.removeEventListener('pointerdown', cancelDirectoryReturn, true);
        doc.removeEventListener('keydown', cancelDirectoryReturn, true);
        tools.removeEventListener('focusin', cancelDirectoryReturn);
      }
      tools.removeEventListener('click', click); tools.removeEventListener('input', input);
      tools.removeEventListener('submit', submit); content.removeEventListener('click', retry);
      tools.removeEventListener('keydown', keydown);
      tools.removeEventListener('cancel', cancelDialog, true);
      frame.remove();
    },
  };
};
