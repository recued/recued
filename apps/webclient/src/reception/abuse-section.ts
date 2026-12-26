/** Reception → Manage → Abuse. The shell owns reads and writes. The view owns
 *  filters, guidance and the return position for a single investigation. */
import { e } from '@recued/ui-shared/template';
import { button, emptyHint, panel } from '@recued/ui-shared/primitives';
import { createActionDispatcher } from '@recued/ui-shared/action-dispatcher';

import { RECEPTION_ABUSE_WORKSPACE_STYLES } from './followups-abuse-styles.js';
import { trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import { receptionEndpointDetailAddress } from './navigation.js';
import { currentAbuseVisit, rememberInvestigation } from './abuse-investigation.js';
import { renderAbuseInboxPanel, signalKey, type AbuseTab, type AbuseWorkspace } from './abuse-workspace.js';
import { resolveReceptionErrorCopy } from './page-render.js';
import type { ReceptionPageShell } from './page-shell.js';

export const RECEPTION_ABUSE_SECTION_ATTR =
  'data-recued-reception-abuse-section';
export const RECEPTION_ABUSE_HEADING_ATTR =
  'data-recued-reception-abuse-heading';

// ════════════════════════════════════════════════════════════════
// Actions
// ════════════════════════════════════════════════════════════════

/** The four actions the abuse panel emits. `reception-open-abuse-inbox`
 *  doubles as the Refresh button (it re-runs `loadAbuseInbox`). */
const RECEPTION_ABUSE_ACTIONS = [
  'reception-open-abuse-inbox',
  'reception-ban-ip',
  'reception-unban-ip',
  'reception-open-detail',
] as const;
type ReceptionAbuseAction = (typeof RECEPTION_ABUSE_ACTIONS)[number];

// ════════════════════════════════════════════════════════════════
// Options + handle
// ════════════════════════════════════════════════════════════════

export interface ReceptionAbuseSectionOptions {
  /** Host element — replaced on every state change; cleared on dispose. */
  host: HTMLElement;
  /** The SHARED reception page shell — the abuse section drives
   *  `loadAbuseInbox` / `banIp` / `unbanIp` off it and renders
   *  `state.abuse_inbox`. */
  shell: ReceptionPageShell;
  /** Navigation seam for the per-row "Investigate" link → the endpoint
   *  detail deep-link (`#reception/endpoints/<id>`). Defaults to setting
   *  `globalThis.location.hash`. Injected in tests. */
  navigate?: (hash: string) => void;
}

export interface ReceptionAbuseSectionMount {
  navigateDeepLinkAfterLeave(hash: string): boolean;
  /** Force a re-render from current shell state. */
  update(): void;
  /** Unsubscribe + detach the dispatcher + clear the host. Idempotent. */
  dispose(): void;
}

// ════════════════════════════════════════════════════════════════
// mountReceptionAbuseSection
// ════════════════════════════════════════════════════════════════

export const mountReceptionAbuseSection = (
  opts: ReceptionAbuseSectionOptions,
): ReceptionAbuseSectionMount => {
  const { host, shell } = opts;
  const focusOwner = host.ownerDocument ? trackCustomerWorkspaceFocus(host.ownerDocument) : null;
  const navigate =
    opts.navigate ??
    ((hash: string): void => {
      const loc = (globalThis as { location?: { hash: string } }).location;
      if (loc !== undefined) loc.hash = hash;
    });
  let disposed = false;
  let lastHtml = '';

  const doc = host.ownerDocument;
  const view = doc?.defaultView;
  const scroller = () => host.closest?.('[data-recued-webclient-content]') ?? doc?.scrollingElement;
  const origin = currentAbuseVisit(shell, view, 'list');
  const workspace: AbuseWorkspace = {
    tab: 'signals',
    filters: { signals: '', banned: '', ...origin?.filters },
    expanded: new Set(origin?.expanded),
  };
  let pendingVisit: ReturnType<typeof rememberInvestigation>;
  const ownsReturn = focusOwner?.capture();
  const controls = () => Array.from(host.querySelectorAll?.<HTMLButtonElement>('button[data-action]') ?? []);
  const findSignal = (key: string) => controls().find(node =>
    node.dataset.action === 'reception-open-detail' && signalKey(node.dataset) === key);
  const reveal = (control?: HTMLElement | null) => {
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: 'nearest' });
  };

  const selectTab = (tab: AbuseTab) => {
    workspace.tab = tab;
    render();
    host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  };

  const bind = () => {
    for (const tab of host.querySelectorAll?.<HTMLButtonElement>('[data-abuse-tab]') ?? []) {
      tab.addEventListener('click', () => selectTab(tab.dataset.abuseTab as AbuseTab));
      tab.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        selectTab(event.key === 'Home' ? 'signals' : event.key === 'End' ? 'banned'
          : workspace.tab === 'banned' ? 'signals' : 'banned');
      });
    }
    const filter = host.querySelector?.<HTMLSelectElement>('[data-abuse-filter]');
    filter?.addEventListener('change', () => {
      workspace.filters[workspace.tab] = filter.value;
      render();
      host.querySelector<HTMLElement>('[data-abuse-filter]')?.focus({ preventScroll: true });
    });
    for (const toggle of host.querySelectorAll?.<HTMLButtonElement>('.abuse-guidance') ?? []) {
      toggle.addEventListener('click', () => {
        const opener = toggle.parentElement!.querySelector<HTMLElement>('[data-action="reception-open-detail"]')!;
        const key = signalKey(opener.dataset);
        const advice = toggle.closest('li')!.querySelector<HTMLElement>('.abuse-advice')!;
        if (advice.hidden) workspace.expanded.add(key);
        else workspace.expanded.delete(key);
        advice.hidden = !advice.hidden;
        toggle.setAttribute('aria-expanded', String(!advice.hidden));
        if (!advice.hidden) advice.scrollIntoView({ block: 'nearest' });
      });
    }
  };

  const render = (): void => {
    if (disposed) return;
    const state = shell.getState();
    const loading = state.loading
      ? '<div class="reception-loading-bar" role="status" aria-label="Working…"></div>'
      : '';
    const error =
      state.last_error !== null
        ? panel({
            tone: 'danger',
            title: 'Reception action failed',
            role: 'alert',
            // Resolve through the SAME closed-list registries the spine uses
            // (incl. the abuse-specific copy) rather than leaking the raw
            // rpc message.
            body: `<p class="reception-error-copy">${e(resolveReceptionErrorCopy(state.last_error))}</p>`,
          })
        : '';
    const inbox = state.abuse_inbox;
    // An unban or refresh can remove the final entry for a filtered endpoint.
    if (inbox) {
      const { filters } = workspace;
      if (!inbox.rows.some(row => row.endpoint_id === filters.signals)) filters.signals = '';
      if (!inbox.blocked_entries.some(entry => entry.endpoint_id === filters.banned)) filters.banned = '';
    }
    const body = inbox ? renderAbuseInboxPanel(inbox, workspace)
      : state.last_error !== null
        ? emptyHint({ message: 'Could not load abuse signals. Try again.' })
          + button({ label: 'Retry abuse signals', action: 'reception-open-abuse-inbox' })
        : emptyHint({ message: 'Loading abuse signals…' });
    const html = `
      <section class="reception-page reception-abuse-section" ${RECEPTION_ABUSE_SECTION_ATTR}
        role="region" aria-busy="${state.loading}" aria-labelledby="recued-reception-abuse-heading">
        <style>${RECEPTION_ABUSE_WORKSPACE_STYLES}</style>
        ${inbox ? '' : `<h2 class="reception-section-heading" ${RECEPTION_ABUSE_HEADING_ATTR}
          id="recued-reception-abuse-heading">Abuse signals</h2>`}
        ${loading}${error}${body}
      </section>`;
    if (html === lastHtml) return;
    const active = doc?.activeElement as HTMLElement | null;
    const focused = active && host.contains(active) ? active : null;
    const row = focused?.closest('li')?.querySelector<HTMLElement>('[data-action="reception-open-detail"]');
    host.innerHTML = html;
    lastHtml = html;
    for (const control of controls()) control.disabled = state.loading && control.dataset.action !== 'reception-open-detail';
    bind();
    // A later tab, filter or guidance choice owns focus even if a read was pending.
    if (focused?.matches('[role=tab], [data-abuse-filter]')) {
      host.querySelector<HTMLElement>(focused.matches('[role=tab]') ? '[role=tab][aria-selected=true]' : '[data-abuse-filter]')
        ?.focus({ preventScroll: true });
    } else if (row && focused?.matches('.abuse-guidance, [data-action="reception-open-detail"]')) {
      const opener = findSignal(signalKey(row.dataset));
      const target = focused.matches('.abuse-guidance') ? opener?.parentElement?.querySelector<HTMLElement>('.abuse-guidance') : opener;
      target?.focus({ preventScroll: true });
    }
  };

  // Fire-and-forget against the shell — the shell routes rpc failures into
  // `last_error` + the subscription re-renders, so `.catch` only swallows
  // the rejection (same posture as `mountReceptionPage`).
  const swallow = (p: Promise<unknown>): void => {
    void p.catch(() => {});
  };

  const act = (action: ReceptionAbuseAction, data: DOMStringMap, work: () => Promise<unknown>): void => {
    if (disposed || shell.getState().loading) return;
    const ownsFocus = focusOwner?.capture() ?? (() => false);
    swallow(work().finally(() => {
      if (disposed || !ownsFocus()) return;
      const buttons = controls();
      const matchesSource = (node: HTMLButtonElement) => signalKey(node.dataset) === signalKey(data);
      const counterpart = action === 'reception-ban-ip' ? 'reception-unban-ip' : action === 'reception-unban-ip' ? 'reception-ban-ip' : action;
      const target = buttons.find(node => node.dataset.action === action && matchesSource(node))
        ?? buttons.find(node => node.dataset.action === counterpart && matchesSource(node))
        ?? buttons.find(node => node.dataset.action === 'reception-open-abuse-inbox');
      if (!target || target.disabled) return;
      // A failed write near the bottom of the list needs its explanation next
      // to the action. Do this only while the original control still owns focus.
      const alert = host.querySelector<HTMLElement>('[role=alert]');
      const row = target.closest('li');
      if (row && alert) row.appendChild(alert);
      reveal(target);
      if (row && alert) alert.scrollIntoView({ block: 'nearest' });
    }));
  };

  const handlers = {
    'reception-open-abuse-inbox': (d: DOMStringMap) => act('reception-open-abuse-inbox', d, () => shell.loadAbuseInbox()),
    'reception-ban-ip': (d: DOMStringMap) => {
      if (d.endpointId && d.sourceIpHash) {
        act('reception-ban-ip', d, () => shell.banIp(d.endpointId!, d.sourceIpHash!));
      }
    },
    'reception-unban-ip': (d: DOMStringMap) => {
      if (d.endpointId && d.sourceIpHash) {
        act('reception-unban-ip', d, () => shell.unbanIp(d.endpointId!, d.sourceIpHash!));
      }
    },
    'reception-open-detail': (d: DOMStringMap) => {
      if (d.endpointId) {
        pendingVisit = rememberInvestigation(shell, view, {
          endpointId: d.endpointId, signal: signalKey(d),
          filters: { ...workspace.filters }, expanded: new Set(workspace.expanded),
          scrollTop: scroller()?.scrollTop ?? 0,
        });
        navigate(receptionEndpointDetailAddress(d.endpointId).hash);
      }
    },
  } satisfies Record<ReceptionAbuseAction, (dataset: DOMStringMap) => void>;

  const detachDispatcher = createActionDispatcher<ReceptionAbuseAction>({
    root: host,
    handlers,
  });
  const unsubscribe = shell.subscribe(render);
  render();
  // Wait for the authoritative list, including reordering or removal since
  // the visit. A later interaction (e.g. Account) cancels focus and scrolling.
  swallow(shell.loadAbuseInbox().then(() => {
    if (!origin || !view) return;
    view.requestAnimationFrame(() => {
      if (disposed || !ownsReturn?.() || currentAbuseVisit(shell, view, 'list') !== origin) return;
      const pane = scroller();
      if (pane) pane.scrollTop = origin.scrollTop;
      reveal(findSignal(origin.signal) ?? host.querySelector<HTMLElement>('[data-abuse-filter]'));
    });
  }));

  return {
    update: render,
    navigateDeepLinkAfterLeave: hash => {
      pendingVisit?.(hash);
      pendingVisit = undefined;
      return false;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      focusOwner?.dispose();
      unsubscribe();
      detachDispatcher();
      host.innerHTML = '';
    },
  };
};
