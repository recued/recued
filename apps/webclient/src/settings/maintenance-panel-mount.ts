/** Settings ▸ Server ▸ Maintenance panel mount (R25).
 *
 *  The 11 deterministic core housekeeping tasks (TLS renew · audit
 *  compaction · cache GC · due-status sweep · link discovery · lifecycle
 *  drain · merge-candidate scan · deterministic-risk · delegation-
 *  suggestion · upload sweeps) graduated out of the Housekeeping config
 *  page into a Server sub-tab: ops/status, not config. Each row shows
 *  name · state · last-run · [Run now] · a clean one-liner.
 *
 *  It reuses the shared `housekeeping.status.read` +
 *  `housekeeping.task.run_now` seams (the same the Housekeeping panel
 *  wires for enrichment producers) — `status.read` returns every task
 *  and `renderHousekeepingTaskStatusTable({ kind: 'core' })` renders the
 *  core partition. Mirrors the Housekeeping mount's run-now confirm flow
 *  + `housekeeping_cycle` live refresh.
 *
 *  Spec: internal design notes §R25 (LOCKED) point 4. */

import {
  initialHousekeepingRunNowDialogState,
  renderHousekeepingRunNowConfirmDialog,
  renderHousekeepingTaskStatusTable,
  type HousekeepingRunNowDialogState,
} from '@recued/ui-shared/server-settings/housekeeping';

import { formatPressureBytes, pressureSurfaceRows, STORAGE_STATE_RANK } from '@recued/contracts';
import { scrollSettingsTarget } from './settings-scroll.js';
import { button } from '@recued/ui-shared/primitives';
import type {
  HousekeepingTaskStatus,
  PressureDetails,
  PressureSurfaceRow,
} from '@recued/contracts';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type {
  HousekeepingRunNowCaller,
  HousekeepingStatusReadCaller,
} from './housekeeping-panel-mount.js';

export const MAINTENANCE_PANEL_HOST_ATTR = 'data-recued-maintenance-panel-host';

// Actions — reuse the shared run-now confirm-dialog action names the
// `renderHousekeepingRunNowConfirmDialog` component + task table emit.
const ACTION_RUN_NOW_OPEN = 'housekeeping-run-now-open';
const ACTION_RUN_NOW_CONFIRM = 'housekeeping-run-now-confirm';
const ACTION_RUN_NOW_CANCEL = 'housekeeping-run-now-cancel';
const ACTION_RECLAIM = 'maintenance-storage-reclaim';
const ACTION_TASKS = 'maintenance-show-tasks';
const ACTION_STORAGE = 'maintenance-show-storage';
const ACTION_STORAGE_RETRY = 'maintenance-storage-retry';
const ACTION_STATUS_RETRY = 'maintenance-status-retry';
const READ_FOCUS_ATTR = 'data-recued-maintenance-read-focus';
const RECLAIM_PROGRESS_ATTR = 'data-recued-maintenance-reclaim-progress';

/** Stable hook for the storage section. */
export const MAINTENANCE_STORAGE_ATTR = 'data-recued-maintenance-storage';

export interface MountMaintenancePanelOptions {
  /** Host element — owned wholesale (`innerHTML` rewrites on every
   *  state transition; `dispose()` clears it + drops the listeners). */
  host: HTMLElement;
  /** `housekeeping.status.read` — fired on mount + on every
   *  `housekeeping_cycle` broadcast. Returns every task; the core
   *  partition is rendered. */
  runStatusRead: HousekeepingStatusReadCaller;
  /** `housekeeping.task.run_now`. Optional — omitted → the table
   *  renders without Run-now buttons (read-only status view). */
  runRunNow?: HousekeepingRunNowCaller;
  /** `Date.now`-compatible clock for relative-time copy. */
  now?: () => number;
  /** Live broadcast subscription. When provided, subscribes to
   *  `housekeeping_cycle` (reloads status on each cycle). */
  subscribe?: BroadcastSubscriber['on'];
  /** `server.getStatus` — the per-surface storage read-out. Optional;
   *  omitted → no Storage section at all.
   *
   *  ⛔ WHY IT BELONGS HERE. `used_bytes` / `quota_bytes` / `pct` have been on
   *  `server.getStatus` and the heartbeat envelope since Phase B and NO client
   *  rendered them. This tab is the ops/status surface (R25) and already lists
   *  the tasks that RECLAIM these surfaces — audit compaction, cache GC. The
   *  number and the lever that moves it belong on one screen; today you can see
   *  "audit compaction ran 20 min ago" and have no way to tell whether it
   *  helped. */
  runServerStatus?: () => Promise<{ pressure_details?: PressureDetails }>;
  /** `server.runPressureReclaim`. Optional — omitted → the storage rows render
   *  without a Reclaim button.
   *
   *  ⚠ NO CONFIRM DIALOG, unlike task Run-now. Reclaim forces the SAME pipeline
   *  the eviction cascade runs on its own when a surface is pressured; it is
   *  "do now what would happen anyway", debounced server-side, not a new
   *  destructive capability the owner is granting. An extra modal would imply
   *  otherwise. */
  runReclaim?: (args: { surface: string; force?: boolean }) => Promise<{
    ran: boolean;
    bytes_freed: number;
  }>;
}

interface MaintenancePanelState {
  loading: boolean;
  error: string | null;
  tasks: ReadonlyArray<HousekeepingTaskStatus>;
  runNow: HousekeepingRunNowDialogState;
  /** Storage read-out rows, most-constrained first. Empty when
   *  `runServerStatus` is absent or the snapshot carried no pressure block. */
  storage: ReadonlyArray<PressureSurfaceRow>;
  storageCheck: 'ready' | 'failed' | 'retrying';
  /** Surface whose reclaim is in flight, or null. */
  reclaiming: string | null;
  /** Last reclaim outcome, keyed by surface — the receipt the owner needs to
   *  tell "it ran and freed nothing" from "it did not run". */
  reclaimResult: ReadonlyMap<string, string>;
}

type MaintenanceFocusIntent =
  | { kind: 'action'; action: string; taskId?: string }
  | { kind: 'section'; section: string }
  | { kind: 'dialog' }
  | { kind: 'status' };

export interface MaintenancePanelMount {
  getState(): MaintenancePanelState;
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  dispose(): void;
}

export const mountMaintenancePanel = (
  opts: MountMaintenancePanelOptions,
): MaintenancePanelMount => {
  const now = opts.now ?? Date.now;

  let state: MaintenancePanelState = {
    loading: false,
    error: null,
    tasks: [],
    runNow: initialHousekeepingRunNowDialogState(),
    storage: [],
    storageCheck: 'ready',
    reclaiming: null,
    reclaimResult: new Map(),
  };
  let disposed = false;
  let pendingLoad: Promise<void> = Promise.resolve();
  let activeLoad: Promise<void> | null = null;
  let statusGeneration = 0;
  let storageGeneration = 0;
  let lastReclaimAt = new Map<string, number | undefined>();
  // A foreground read retires older background reads. A newer successful
  // cycle can recover an error without a late foreground failure hiding it.
  // A failed cycle still leaves the foreground read able to clear `loading`.
  let displayedStatusGeneration = 0;

  opts.host.setAttribute(MAINTENANCE_PANEL_HOST_ATTR, '');

  const cellLabel = (label: string): string =>
    `<span class="housekeeping-cell-label" aria-hidden="true">${escapeHtml(label)}</span>`;

  const renderStorage = (needsAttention: boolean): string => {
    const stale = state.storageCheck !== 'ready';
    if (!state.storage.length && !stale) return '';
    const retrying = state.storageCheck === 'retrying';
    const warning = stale ? `
      <div class="maintenance-storage-warning">
        <p role="status" tabindex="-1" data-recued-maintenance-check>${retrying
          ? 'Checking storage…'
          : 'Could not check storage.'}${state.storage.length ? ' Showing the last known usage.' : ''}</p>
        ${button({ label: 'Retry', ariaLabel: 'Retry checking storage', icon: 'refresh',
          action: ACTION_STORAGE_RETRY, disabled: retrying })}
      </div>` : '';
    const rows = state.storage.map((row) => {
      const busy = state.reclaiming === row.surface;
      const receipt = state.reclaimResult.get(row.surface);
      const action = opts.runReclaim === undefined ? '' : button({
        action: ACTION_RECLAIM, data: { surface: row.surface }, icon: 'refresh',
        label: busy ? 'Reclaiming…' : 'Reclaim now', disabled: state.reclaiming !== null,
      });
      return `<tr class="maintenance-storage-row${row.attention ? ' maintenance-storage-row--attention' : ''}" role="row">
        <th scope="row" role="rowheader">${escapeHtml(row.surface)}</th>
        <td class="maintenance-storage-state" role="cell">${cellLabel('State')}${escapeHtml(row.stateLabel)}</td>
        <td class="maintenance-storage-size" role="cell">${cellLabel('Used')}${escapeHtml(row.size)} (${escapeHtml(row.pctLabel)})
          <meter min="0" max="100" value="${row.pct}" aria-hidden="true"></meter>
        </td>
        <td class="maintenance-storage-receipt" role="cell">${cellLabel('Last reclaim')}${escapeHtml(receipt ?? (row.lastReclaim || '—'))}</td>
        ${action ? `<td class="maintenance-storage-action" role="cell">${action}
          ${busy ? `<span class="maintenance-reclaim-progress" role="status" aria-atomic="true" tabindex="-1" ${RECLAIM_PROGRESS_ATTR}="${escapeHtml(row.surface)}">Reclaiming space…</span>` : ''}
        </td>` : ''}
      </tr>`;
    }).join('');
    const summary = state.reclaiming !== null
      ? `Wait for ${escapeHtml(state.reclaiming)} to finish before reclaiming space elsewhere.`
      : opts.runReclaim
        ? 'Reclaim now runs the same cleanup the server uses when space runs low.'
        : 'The server reclaims space automatically when a store runs low.';
    return `
      <section class="housekeeping-maintenance${needsAttention ? ' maintenance-attention' : ''}"
        aria-label="Storage" tabindex="-1" data-recued-maintenance-section="storage"
        ${opts.runReclaim ? 'data-recued-maintenance-usage' : ''} ${rows ? MAINTENANCE_STORAGE_ATTR : ''}>
        <h3>Storage</h3>
        ${warning}
        ${rows ? `<p class="housekeeping-summary">${summary}</p>
        <table class="housekeeping-task-table" role="table" aria-label="Storage">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Store</th><th scope="col" role="columnheader">State</th>
            <th scope="col" role="columnheader">Used</th><th scope="col" role="columnheader">Last reclaim</th>
            ${opts.runReclaim ? '<th scope="col" role="columnheader"><span class="sr-only">Actions</span></th>' : ''}
          </tr></thead>
          <tbody role="rowgroup">${rows}</tbody>
        </table>` : ''}
      </section>`;
  };

  const renderTasks = (
    tasks: readonly HousekeepingTaskStatus[],
    group: 'failed' | 'other' | 'all',
  ): string => {
    const label = group === 'failed' ? 'Failed tasks' : group === 'other' ? 'Other tasks' : 'Tasks';
    return `
      <section class="housekeeping-maintenance${group === 'failed' ? ' maintenance-attention' : ''}"
        aria-label="${label}" tabindex="-1" data-recued-maintenance-section="${group === 'other' ? 'other' : 'tasks'}"
        ${group !== 'other' ? 'data-recued-maintenance-tasks' : ''}>
        <h3>${label}</h3>
        ${renderHousekeepingTaskStatusTable({
          tasks, kind: 'core', tableLabel: label, showRunNow: opts.runRunNow !== undefined,
          responsive: true, now: now(),
        })}
      </section>`;
  };

  const renderPanel = (): string => {
    if (state.loading && state.tasks.length === 0) {
      return `<p class="housekeeping-loading" role="status" tabindex="-1" ${READ_FOCUS_ATTR}>Loading maintenance tasks…</p>`;
    }
    if (state.error) {
      return `<div class="housekeeping-panel">`
        + `<p class="housekeeping-error" role="alert">${escapeHtml(state.error)}</p>`
        + `<div>${button({ label: 'Retry', icon: 'refresh', ariaLabel: 'Retry loading maintenance tasks', action: ACTION_STATUS_RETRY })}</div>`
        + `</div>`;
    }
    const core = state.tasks.filter(task => task.meta.kind === 'core');
    const failed = core.filter(task => task.state?.last_status === 'error');
    const other = core.filter(task => task.state?.last_status !== 'error');
    const runNowTask = core.find(task => task.meta.id === state.runNow.task_id);
    const pressure = state.storage.find(row => row.attention);
    const storageFirst = !!pressure || state.storageCheck !== 'ready';
    const storage = renderStorage(storageFirst);
    const issues = [];
    if (failed.length) issues.push(`${failed.length} ${failed.length === 1 ? 'task' : 'tasks'} failed.`);
    if (state.storageCheck !== 'ready') issues.push('Storage needs a fresh check.');
    else if (pressure) issues.push(`${pressure.surface} · ${pressure.stateLabel}`);
    const summary = issues.length ? issues.join(' ') : 'The server runs these tasks when idle.';
    // Each task and store has exactly one action. Move its whole row with its
    // status so review, focus return and search all refer to the same item.
    return `
      <div class="housekeeping-panel">
        <header class="housekeeping-header">
          <div>
            <h2 tabindex="-1" ${READ_FOCUS_ATTR}>Maintenance</h2>
            <p class="housekeeping-summary" aria-live="polite">${escapeHtml(summary)}</p>
          </div>
          ${storage ? `<div class="maintenance-shortcuts" role="group" aria-label="Jump to">
            ${button({ label: `Tasks (${core.length})`, icon: 'task', action: ACTION_TASKS })}
            ${button({ label: state.storage.length ? `Storage (${state.storage.length})` : 'Storage',
              icon: 'database', action: ACTION_STORAGE })}
          </div>` : ''}
        </header>
        ${failed.length ? renderTasks(failed, 'failed') : ''}
        ${storageFirst ? storage : ''}
        ${other.length || !failed.length ? renderTasks(other, failed.length ? 'other' : 'all') : ''}
        ${storageFirst ? '' : storage}
        ${renderHousekeepingRunNowConfirmDialog({ state: state.runNow, ...(runNowTask ? { task: runNowTask } : {}) })}
      </div>`;
  };

  const findAction = (
    action: string,
    taskId?: string,
  ): HTMLElement | null => {
    const nodes = (opts.host as HTMLElement & {
      querySelectorAll?: (selector: string) => ArrayLike<HTMLElement>;
    }).querySelectorAll?.('[data-action]');
    if (!nodes) return null;
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]!;
      if (node.getAttribute('data-action') !== action) continue;
      // ⚠ The reclaim button identifies its row with `data-surface`, not
      // `data-task-id` — without this the focus intent never matches and the
      // button loses focus on every re-render, which for a busy→idle
      // transition means the keyboard user is dropped to <body> mid-action.
      const rowId = node.getAttribute('data-task-id')
        ?? node.getAttribute('data-surface');
      if (taskId === undefined || rowId === taskId) {
        return node as HTMLElement;
      }
    }
    return null;
  };

  const dialogElement = (): HTMLElement | null =>
    (opts.host as HTMLElement & {
      querySelector?: (selector: string) => HTMLElement | null;
    }).querySelector?.('.housekeeping-runnow-dialog') ?? null;

  const reclaimProgress = (surface: string): HTMLElement | null => {
    const nodes = opts.host.querySelectorAll?.<HTMLElement>(`[${RECLAIM_PROGRESS_ATTR}]`);
    if (!nodes) return null;
    for (const node of Array.from(nodes)) {
      if (node.getAttribute(RECLAIM_PROGRESS_ATTR) === surface) return node;
    }
    return null;
  };

  const focusElement = (element: HTMLElement | null): void => {
    (element as (HTMLElement & {
      focus?: (options?: FocusOptions) => void;
    }) | null)?.focus?.({ preventScroll: true });
  };

  const focusIntentFromActiveElement = (): MaintenanceFocusIntent | null => {
    const host = opts.host as HTMLElement & {
      contains?: (node: Node | null) => boolean;
      ownerDocument?: Document;
    };
    const active = host.ownerDocument?.activeElement as HTMLElement | null;
    if (!active || host.contains?.(active) !== true) return null;
    if (active.closest?.(`[${READ_FOCUS_ATTR}]`)
      || active.getAttribute('data-action') === ACTION_STATUS_RETRY) {
      return { kind: 'status' };
    }
    const section = active.getAttribute('data-recued-maintenance-section');
    if (section) return { kind: 'section', section };
    if (active.hasAttribute('data-recued-maintenance-check')) {
      return { kind: 'action', action: ACTION_STORAGE_RETRY };
    }
    const progress = active.closest?.(`[${RECLAIM_PROGRESS_ATTR}]`);
    const surface = progress?.getAttribute(RECLAIM_PROGRESS_ATTR);
    if (surface != null) return { kind: 'action', action: ACTION_RECLAIM, taskId: surface };
    const actionElement = active.closest?.('[data-action]');
    const action = actionElement?.getAttribute('data-action');
    if (action) {
      const taskId = actionElement?.getAttribute('data-task-id')
        ?? actionElement?.getAttribute('data-surface');
      return {
        kind: 'action',
        action,
        ...(taskId !== null && taskId !== undefined ? { taskId } : {}),
      };
    }
    if (active.closest?.('.housekeeping-runnow-dialog')) {
      return { kind: 'dialog' };
    }
    return null;
  };

  const sectionElement = (section: string): HTMLElement | null =>
    opts.host.querySelector?.<HTMLElement>(`[data-recued-maintenance-section="${section}"]`) ?? null;

  const focusTarget = (intent: MaintenanceFocusIntent): HTMLElement | null => {
    const heading = opts.host.querySelector?.<HTMLElement>(`[${READ_FOCUS_ATTR}]`) ?? null;
    if (intent.kind === 'status') return state.error ? findAction(ACTION_STATUS_RETRY) : heading;
    if (intent.kind === 'section') return sectionElement(intent.section) ?? heading;
    if (intent.kind === 'dialog') return dialogElement() ?? heading;
    if (intent.action === ACTION_STORAGE_RETRY) {
      if (state.storageCheck === 'retrying') {
        return opts.host.querySelector?.<HTMLElement>('[data-recued-maintenance-check]') ?? null;
      }
      return findAction(ACTION_STORAGE_RETRY) ?? sectionElement('storage') ?? heading;
    }
    if (intent.action === ACTION_RECLAIM && intent.taskId === state.reclaiming) {
      return reclaimProgress(intent.taskId);
    }
    return findAction(intent.action, intent.taskId) ?? heading;
  };

  // Follow a focused row when it moves between groups, but respect someone
  // who scrolled away during a read or switched Server tabs.
  const inView = (element: Element | null | undefined): boolean => {
    const pane = element?.closest?.('[data-recued-webclient-content]');
    if (!element || !pane) return false;
    const rect = element.getBoundingClientRect(), bounds = pane.getBoundingClientRect();
    return rect.height > 0 && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
  };

  const render = (focusIntent?: MaintenanceFocusIntent): void => {
    if (disposed) return;
    const intent = focusIntent ?? focusIntentFromActiveElement();
    const follow = intent && inView(opts.host.ownerDocument?.activeElement);
    // WebKit can clamp an ancestor's scroll offset while the visible markup
    // is replaced. Restore it before returning focus to the current owner.
    const scrollOffsets: Array<{ node: HTMLElement; top: number; left: number }> = [];
    for (let node: HTMLElement | null = opts.host; node; node = node.parentElement) {
      if (typeof node.scrollTop === 'number' && typeof node.scrollLeft === 'number'
        && (node.scrollTop !== 0 || node.scrollLeft !== 0)) {
        scrollOffsets.push({ node, top: node.scrollTop, left: node.scrollLeft });
      }
    }
    opts.host.innerHTML = renderPanel();
    for (const { node, top, left } of scrollOffsets) {
      node.scrollTop = top;
      node.scrollLeft = left;
    }
    if (!intent) return;
    const target = focusTarget(intent);
    if (!target || !target.getClientRects().length) return;
    focusElement(target);
    if (follow && !inView(target) && !target.closest('.housekeeping-runnow-dialog')) {
      scrollSettingsTarget(target, 'nearest');
    }
  };

  const setState = (
    patch: Partial<MaintenancePanelState>,
    focusIntent?: MaintenanceFocusIntent,
  ): void => {
    if (disposed) return;
    state = { ...state, ...patch };
    render(focusIntent);
  };

  const doLoad = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (activeLoad) return activeLoad;
    const captured = ++statusGeneration;
    displayedStatusGeneration = captured;
    setState({ loading: true, error: null });
    const read = (async (): Promise<void> => {
      try {
        const status = await opts.runStatusRead();
        if (disposed) return;
        if (captured < displayedStatusGeneration) {
          setState({ loading: false });
          return;
        }
        displayedStatusGeneration = captured;
        setState({ loading: false, error: null, tasks: status.tasks });
        await doRefreshStorage();
      } catch (err) {
        if (disposed) return;
        setState({
          loading: false,
          ...(captured >= displayedStatusGeneration ? { error: humanizeRpcError(err) } : {}),
        });
      }
    })();
    activeLoad = read.finally(() => { activeLoad = null; });
    return activeLoad;
  };

  // Background status refresh (on a `housekeeping_cycle` broadcast) — keeps
  // the prior table on failure, never a page-level error.
  const doRefreshStatus = async (): Promise<void> => {
    if (disposed) return;
    const captured = ++statusGeneration;
    try {
      const status = await opts.runStatusRead();
      if (disposed || captured < displayedStatusGeneration) return;
      displayedStatusGeneration = captured;
      setState({ loading: false, tasks: status.tasks, error: null });
      await doRefreshStorage();
    } catch {
      // keep the prior table
    }
  };

  // Storage can refresh from a cycle, a retry or a reclaim independently
  // of the task read. A late response must never clear a newer warning.
  const doRefreshStorage = async (retry = false): Promise<void> => {
    if (disposed || !opts.runServerStatus) return;
    const captured = ++storageGeneration;
    if (retry) setState({ storageCheck: 'retrying' }, { kind: 'action', action: ACTION_STORAGE_RETRY });
    try {
      const status = await opts.runServerStatus();
      if (disposed || captured !== storageGeneration) return;
      // A disk-limited store can block writes even with a lower usage
      // percentage. Keep the shared percentage order within each state.
      const storage = pressureSurfaceRows(status.pressure_details, now())
        .sort((a, b) => STORAGE_STATE_RANK[b.state] - STORAGE_STATE_RANK[a.state]);
      // A click receipt can outlive its own refresh (including a declined
      // repeat). Retire it when the server reports another reclaim.
      const times = new Map(status.pressure_details?.per_surface?.map(row => [row.surface, row.last_reclaim?.at]));
      const reclaimResult = new Map(state.reclaimResult);
      for (const surface of reclaimResult.keys()) {
        if (!times.has(surface) || times.get(surface) !== lastReclaimAt.get(surface)) reclaimResult.delete(surface);
      }
      lastReclaimAt = times;
      setState({ storage, reclaimResult, storageCheck: 'ready' });
    } catch {
      if (!disposed && captured === storageGeneration) setState({ storageCheck: 'failed' });
    }
  };

  const doReclaim = async (surface: string): Promise<void> => {
    if (disposed || !opts.runReclaim || state.reclaiming !== null) return;
    setState(
      { reclaiming: surface },
      { kind: 'action', action: ACTION_RECLAIM, taskId: surface },
    );
    reclaimProgress(surface)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    try {
      const result = await opts.runReclaim({ surface });
      if (disposed) return;
      // ⛔ "ran: false" IS A RESULT, not a failure. The server debounces one
      // reclaim per surface per window, so a second click inside it is
      // declined — and reporting that as success would tell the owner space
      // was reclaimed when nothing ran.
      const receipt = result.ran
        ? `freed ${formatPressureBytes(result.bytes_freed)}`
        : 'already ran recently';
      setState({
        reclaiming: null,
        reclaimResult: new Map(state.reclaimResult).set(surface, receipt),
      });
      await doRefreshStorage();
    } catch (err) {
      if (disposed) return;
      setState({
        reclaiming: null,
        reclaimResult: new Map(state.reclaimResult).set(surface, humanizeRpcError(err)),
      });
    }
  };

  const runNowOwnsFocus = (): boolean => {
    const intent = focusIntentFromActiveElement();
    return intent?.kind === 'dialog' || (intent?.kind === 'action'
      && (intent.action === ACTION_RUN_NOW_CONFIRM || intent.action === ACTION_RUN_NOW_CANCEL));
  };

  const doRunNow = async (taskId: string): Promise<void> => {
    if (disposed || !opts.runRunNow) return;
    setState(
      { runNow: { task_id: taskId, running: true, error: null } },
      { kind: 'dialog' },
    );
    try {
      await opts.runRunNow({ task_id: taskId });
      if (disposed) return;
      setState(
        { runNow: { task_id: null, running: false, error: null } },
        runNowOwnsFocus() ? { kind: 'action', action: ACTION_RUN_NOW_OPEN, taskId } : undefined,
      );
      await doRefreshStatus();
    } catch (err) {
      if (disposed) return;
      setState(
        {
          runNow: {
            task_id: taskId,
            running: false,
            error: humanizeRpcError(err),
          },
        },
        runNowOwnsFocus() ? { kind: 'action', action: ACTION_RUN_NOW_CONFIRM } : undefined,
      );
    }
  };

  const cancelRunNow = (): void => {
    const taskId = state.runNow.task_id;
    if (taskId === null || state.runNow.running) return;
    setState(
      { runNow: { task_id: null, running: false, error: null } },
      { kind: 'action', action: ACTION_RUN_NOW_OPEN, taskId },
    );
  };

  const onClick = (ev: Event): void => {
    if (disposed) return;
    const target = ev.target as (HTMLElement & {
      closest?: (s: string) => HTMLElement | null;
    }) | null;
    const actionEl = target?.closest?.('[data-action]');
    if (!actionEl) return;
    switch (actionEl.getAttribute('data-action')) {
      case ACTION_TASKS:
      case ACTION_STORAGE: {
        const section = sectionElement(actionEl.getAttribute('data-action') === ACTION_TASKS ? 'tasks' : 'storage');
        if (section) {
          scrollSettingsTarget(section);
          focusElement(section);
        }
        return;
      }
      case ACTION_STORAGE_RETRY:
        if (state.storageCheck !== 'failed' || opts.host.contains?.(actionEl) === false) return;
        pendingLoad = doRefreshStorage(true);
        return;
      case ACTION_STATUS_RETRY:
        if (!state.error || state.loading || opts.host.contains?.(actionEl) === false) return;
        pendingLoad = doLoad();
        return;
      case ACTION_RUN_NOW_OPEN: {
        if (!opts.runRunNow || state.runNow.running) return;
        const taskId = actionEl.getAttribute('data-task-id');
        if (!taskId || !state.tasks.some(task => task.meta.kind === 'core' && task.meta.id === taskId)) return;
        setState(
          { runNow: { task_id: taskId, running: false, error: null } },
          { kind: 'action', action: ACTION_RUN_NOW_CANCEL },
        );
        return;
      }
      case ACTION_RUN_NOW_CONFIRM:
        if (state.runNow.task_id && !state.runNow.running) {
          void doRunNow(state.runNow.task_id);
        }
        return;
      case ACTION_RUN_NOW_CANCEL:
        cancelRunNow();
        return;
      case ACTION_RECLAIM: {
        const surface = actionEl.getAttribute('data-surface');
        if (surface && state.storage.some(row => row.surface === surface)) void doReclaim(surface);
        return;
      }
      default:
        return;
    }
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (disposed) return;
    const target = ev.target as HTMLElement | null;
    const dialog = target?.closest?.('.housekeeping-runnow-dialog') as
      | HTMLElement
      | null;
    if (!dialog) return;

    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      cancelRunNow();
      return;
    }
    if (ev.key !== 'Tab') return;

    const buttons = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>('button:not([disabled])'),
    );
    if (buttons.length === 0) {
      ev.preventDefault();
      focusElement(dialog);
      return;
    }
    const currentIndex = buttons.indexOf(
      dialog.ownerDocument.activeElement as HTMLButtonElement,
    );
    // Own every step, including between buttons: WebKit's native Tab order
    // can skip buttons unless full keyboard access is enabled.
    const nextIndex = ev.shiftKey
      ? (currentIndex <= 0 ? buttons.length - 1 : currentIndex - 1)
      : (currentIndex + 1) % buttons.length;
    ev.preventDefault();
    focusElement(buttons[nextIndex]!);
  };

  opts.host.addEventListener('click', onClick);
  opts.host.addEventListener('keydown', onKeyDown);

  const unsubscribers: Array<() => void> = [];
  if (opts.subscribe) {
    unsubscribers.push(
      opts.subscribe('housekeeping_cycle', () => {
        if (disposed) return;
        pendingLoad = doRefreshStatus();
      }),
    );
  }

  render();
  pendingLoad = doLoad();

  return {
    getState: () => state,
    refresh: () => {
      pendingLoad = doLoad();
      return pendingLoad;
    },
    whenLoaded: () => pendingLoad,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const u of unsubscribers) {
        try {
          u();
        } catch {
          // subscriber owns its own teardown; just drop the handle.
        }
      }
      unsubscribers.length = 0;
      opts.host.removeEventListener('click', onClick);
      opts.host.removeEventListener('keydown', onKeyDown);
      try {
        opts.host.innerHTML = '';
      } catch {
        // some fake DOMs throw on innerHTML setter; ignore.
      }
      opts.host.removeAttribute(MAINTENANCE_PANEL_HOST_ATTR);
    },
  };
};

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;'
    : c === '<' ? '&lt;'
    : c === '>' ? '&gt;'
    : c === '"' ? '&quot;'
    : '&#39;',
  );
