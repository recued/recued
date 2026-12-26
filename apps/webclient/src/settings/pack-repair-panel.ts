import { formatClientTime } from '@recued/ui-shared';
import type {
  PackRepairApply,
  PackRepairApplyResult,
  PackRepairInspection,
  PackRepairPlan,
  PackRepairReview,
} from '@recued/contracts';

import { PACK_REVIEW_MEDIA } from '../packs/pack-detail-styles.js';
import { readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import type { PackRepairCaller } from './pack-repair-caller.js';

export interface PackRepairPlacement {
  mount(opener: HTMLButtonElement, panel: HTMLElement): void;
  openPack(slug: string): void;
}

const TITLE = 'Installation health and repair';
const PANEL_ID = 'recued-pack-installation-repair';
const PANEL = '[data-pack-repair-panel]';
const OPENER = '[data-pack-repair-opener]';
const FOCUS_ATTR = 'data-pack-repair-focus';
const STATUS = '[data-pack-repair-status]';
const STYLE_MARKER = 'data-pack-repair-styles';

const ensureStyles = (doc: Document): void => {
  if (doc.head?.querySelector?.('style[' + STYLE_MARKER + ']')) return;
  const style = doc.createElement('style');
  style.setAttribute(STYLE_MARKER, '');
  style.textContent = PACK_REPAIR_STYLES;
  doc.head?.appendChild(style);
};

/** Mounted independently of catalog rows so an orphan or lost receipt stays reachable. */
export const createPackRepairPanel = (options: {
  document: Document;
  caller: PackRepairCaller;
  scrollRoot?: HTMLElement;
  openPack?(slug: string): void;
  blocked?(): boolean;
}) => {
  const { document: doc, scrollRoot } = options;
  ensureStyles(doc);
  const desktopReview = doc.defaultView?.matchMedia?.(PACK_REVIEW_MEDIA);
  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K, text?: string,
  ): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const opener = node('button', TITLE);
  opener.type = 'button';
  opener.className = 'rx-btn rx-btn-secondary rx-btn-sm';
  opener.setAttribute('data-pack-repair-opener', '');
  opener.setAttribute('aria-expanded', 'false');
  opener.setAttribute('aria-controls', PANEL_ID);

  const root = node('section');
  root.id = PANEL_ID;
  root.setAttribute('data-pack-repair-panel', '');
  root.hidden = true;
  const header = node('header');
  header.className = 'pack-repair-header';
  const heading = node('h3', TITLE);
  heading.id = PANEL_ID + '-title';
  heading.tabIndex = -1;
  root.setAttribute('aria-labelledby', heading.id);
  const close = node('button', 'Close repair');
  close.type = 'button';
  close.className = 'rx-btn rx-btn-secondary rx-btn-sm';
  close.setAttribute(FOCUS_ATTR, 'close');
  header.append(heading, close);

  const workspace = node('div');
  workspace.className = 'pack-repair-workspace';
  root.append(header, workspace);

  let inspection: PackRepairInspection | undefined;
  let plan: PackRepairPlan | undefined;
  let result: PackRepairApplyResult | undefined;
  let pendingReview: PackRepairReview | undefined;
  let pendingApply: PackRepairApply | undefined;
  let targetKey: string | undefined;
  let busy = false, disposed = false, ack = false, unknown = false, spent = false;
  let message = 'Inspect local installation inventory, recipes, catalogs, grants, bindings and retained lifecycle state.';
  let error = '';
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let returnScroll: ListScrollPosition | undefined;

  const setOpen = (open: boolean): void => {
    if (disposed || open === !root.hidden) return;
    if (open && scrollRoot !== undefined) returnScroll = readListScroll(scrollRoot);
    root.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
    if (open) {
      root.scrollIntoView?.({ block: 'start', inline: 'nearest' });
      heading.focus({ preventScroll: true });
    } else {
      if (scrollRoot !== undefined) restoreListScroll(scrollRoot, returnScroll);
      returnScroll = undefined;
      opener.focus({ preventScroll: scrollRoot !== undefined });
    }
  };
  opener.onclick = () => setOpen(root.hidden);
  close.onclick = () => setOpen(false);
  root.onkeydown = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
  };

  const unavailable = () => busy || options.blocked?.() === true;
  const canApply = () => !unavailable() && !disposed && (
    !!pendingApply || !!plan && !spent && !plan.blockers.length && plan.action !== 'none'
    && plan.expires_at > Date.now() && ack && (!plan.unknown_dependencies.length || unknown)
  );

  const focusKey = (): string | null => {
    const active = doc.activeElement;
    if (active === opener) return 'opener';
    return active && root.contains(active) ? active.getAttribute(FOCUS_ATTR) : null;
  };

  const restoreFocus = (key: string | null): void => {
    if (key === 'opener') {
      if (doc.activeElement !== opener) opener.focus({ preventScroll: true });
      return;
    }
    if (!key || root.hidden) return;
    const target = Array.from(root.querySelectorAll<HTMLElement>('[' + FOCUS_ATTR + ']'))
      .find((element) => element.getAttribute(FOCUS_ATTR) === key);
    if (target && !target.matches(':disabled')) {
      if (doc.activeElement !== target) target.focus();
    } else {
      root.querySelector<HTMLElement>(STATUS)?.focus();
    }
  };

  const button = (label: string, key: string, run: () => void): HTMLButtonElement => {
    const element = node('button', label);
    element.type = 'button';
    element.className = 'rx-btn rx-btn-secondary rx-btn-sm';
    element.disabled = unavailable();
    element.setAttribute(FOCUS_ATTR, key);
    element.onclick = () => { if (!unavailable()) run(); };
    return element;
  };

  const list = (parent: HTMLElement, title: string, values: string[]): void => {
    if (!values.length) return;
    const details = node('details');
    const items = node('ul');
    for (const value of values) items.append(node('li', value));
    details.append(node('summary', title + ' (' + values.length + ')'), items);
    parent.append(details);
  };

  const checkbox = (
    parent: HTMLElement, label: string, key: string, checked: boolean,
    set: (value: boolean) => void,
  ): void => {
    const wrapper = node('label');
    wrapper.className = 'pack-repair-ack';
    const input = node('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.disabled = unavailable() || !!pendingApply || spent;
    input.setAttribute(FOCUS_ATTR, key);
    input.onchange = () => {
      set(input.checked);
      const confirm = root.querySelector<HTMLButtonElement>('[data-pack-repair-confirm]');
      if (confirm) confirm.disabled = !canApply();
    };
    wrapper.append(input, node('span', label));
    parent.append(wrapper);
  };

  const restartReview = (): void => {
    if (unavailable() || !targetKey) return;
    pendingReview = undefined;
    pendingApply = undefined;
    void reviewKey(targetKey);
  };

  const renderInspection = (parent: HTMLElement, current: PackRepairInspection): void => {
    parent.append(node('h4', 'Inspected installations'));
    parent.append(node(
      'p',
      current.entries.length + ' local pack identities inspected at '
        + formatClientTime(current.inspected_at) + '.',
    ));
    if (current.entries.length) {
      const entries = node('ul');
      entries.className = 'pack-repair-entries';
      for (const entry of current.entries) {
        const item = node('li');
        const key = entry.pack.inventory_key;
        item.setAttribute('data-pack-repair-entry', key);
        const selected = targetKey === key;
        if (selected) item.setAttribute('data-pack-repair-selected', '');
        item.append(node('strong', entry.pack.pack_slug + (entry.pack.publisher ? ' · ' + entry.pack.publisher : '')));
        item.append(node(
          'p',
          (entry.inventory ? 'Inventory present' : 'Inventory absent')
            + ' · ' + entry.recipes.length + ' stored recipes · ' + entry.metadata.bindings
            + ' bindings · ' + (entry.metadata.grants + entry.metadata.body_grants) + ' grants.',
        ));
        if (entry.records_state) item.append(node('p', {
          ready: 'Records data is active.',
          migrating: 'Records data is migrating.',
          orphaned: 'Records data is retained after removal.',
          incoherent: 'Records data needs lifecycle inspection.',
        }[entry.records_state]));
        for (const finding of entry.findings) item.append(node('p', finding.message));
        if (!entry.findings.length) item.append(node('p', 'No discrepancy found in the inspected local evidence.'));
        const actions = node('div');
        actions.className = 'pack-repair-actions';
        const review = button(
          entry.next_step === 'review_cleanup' ? 'Review local cleanup' : 'Review local evidence',
          'review:' + key, () => { void reviewKey(key); },
        );
        review.disabled = unavailable() || !!pendingApply;
        if (selected) review.setAttribute('aria-current', 'true');
        actions.append(review);
        if (entry.next_step === 'install' && options.openPack) {
          const install = button(
            'Open normal installation review', 'install:' + key,
            () => options.openPack?.(entry.pack.pack_slug),
          );
          install.disabled = unavailable() || !!pendingApply;
          actions.append(install);
        }
        item.append(actions);
        entries.append(item);
      }
      parent.append(entries);
    }
    list(parent, 'Local catalog bodies without ingredient inventory — inspect ownership before removal', current.unattributed_manifests);
    if (current.recent_repairs.length) {
      parent.append(node('h4', 'Retained repair receipts'));
      const receipts = node('ul');
      receipts.className = 'pack-repair-receipts';
      for (const repair of current.recent_repairs) {
        const recover = button(
          'Recover receipt for ' + repair.receipt.pack.pack_slug, 'receipt:' + repair.receipt.review_id,
          () => {
            targetKey = repair.receipt.pack.inventory_key;
            plan = undefined;
            pendingReview = undefined;
            pendingApply = structuredClone(repair.request);
            void apply();
          },
        );
        recover.disabled = unavailable() || !!pendingApply;
        const item = node('li');
        item.append(recover);
        receipts.append(item);
      }
      parent.append(receipts);
    }
    if (current.unavailable_receipts) {
      parent.append(node('p', current.unavailable_receipts + ' retained repair receipts could not be read. Their effects are not retried.'));
    }
  };

  const renderReview = (parent: HTMLElement, current: PackRepairPlan): void => {
    const review = node('section');
    review.setAttribute('data-pack-repair-review', '');
    review.append(node('h4', 'Review repair for ' + current.entry.pack.pack_slug));
    review.append(node(
      'p',
      'Local identity: ' + current.entry.pack.inventory_key
        + (current.entry.pack.publisher ? ' · ' + current.entry.pack.publisher : '')
        + '. Valid until ' + formatClientTime(current.expires_at) + '.',
    ));
    for (const blocker of current.blockers) {
      const warning = node('p', blocker.message);
      warning.setAttribute('role', 'alert');
      warning.className = 'pack-repair-blocker';
      review.append(warning);
    }
    for (const change of current.changes) review.append(node('p', change));
    list(review, 'Local catalogs removed', current.manifests_removed);
    list(review, 'Ingredient inventory removed', current.ingredients_removed);
    list(review, 'Shared ingredients retained', current.ingredients_kept);
    list(review, 'Connections to reconcile', current.connections);
    list(review, 'Surviving recipes that become blocked', current.would_disable);
    list(review, 'Surviving recipes with reduced runnability', current.would_degrade);
    list(review, 'Packs with unknown dependency evidence', current.unknown_dependencies.map((pack) => pack.pack_slug));
    if (current.unknown_dependencies.length) {
      checkbox(review, 'I understand these installations have unknown dependencies.', 'unknown', unknown, (value) => { unknown = value; });
    }
    if (!pendingApply && !spent && current.action !== 'none') {
      checkbox(
        review, 'I inspected the current state and approve this local cleanup. Provider cleanup may still need attention.',
        'ack', ack, (value) => { ack = value; },
      );
    }
    const actions = node('div');
    actions.className = 'pack-repair-actions';
    const confirm = button(
      pendingApply ? 'Recover repair receipt' : 'Confirm reviewed local cleanup',
      'confirm', () => { void apply(); },
    );
    confirm.setAttribute('data-pack-repair-confirm', '');
    confirm.disabled = !canApply();
    actions.append(confirm, button('Review current state again', 'fresh', restartReview));
    review.append(actions);
    parent.append(review);
  };

  const renderReceipt = (parent: HTMLElement, current: PackRepairApplyResult): void => {
    parent.append(node('p', 'Local cleanup completed; receipt ' + current.receipt.request_id + '. Pack: ' + current.receipt.pack.pack_slug + '.'));
    parent.append(node(
      'p',
      !current.current ? 'Current state could not be refreshed. Inspect again before taking another action.'
        : current.current.records_state === 'incoherent' ? 'Current Records data needs lifecycle inspection. This receipt describes the earlier cleanup.'
        : current.current.inventory || current.current.recipes.length || current.current.records_state === 'ready' || current.current.records_state === 'migrating'
          ? 'A current installation remains. This receipt describes the earlier cleanup.'
          : 'Pack inventory and stored recipes are absent. Any retained data keeps its existing lifecycle.',
    ));
    if (current.reconciliation_pending) {
      parent.append(node('p', 'Local catalog or connection reconciliation is pending. Recover this receipt to retry reconciliation.'));
      parent.append(button('Retry local reconciliation', 'reconcile', () => { void apply(true); }));
    }
  };

  const render = (): void => {
    if (disposed) return;
    const focus = focusKey();
    const inventory = node('div');
    inventory.className = 'pack-repair-inventory';
    const selection = pendingReview || pendingApply || plan || result ? node('div') : null;
    if (selection) selection.className = 'pack-repair-selection';
    const destination = selection ?? inventory;

    const status = node('p', busy ? 'Reading local installation state…' : error || message);
    status.tabIndex = -1;
    status.setAttribute(FOCUS_ATTR, 'status');
    status.setAttribute('role', error ? 'alert' : 'status');
    status.setAttribute('data-pack-repair-status', '');
    destination.append(status);

    if (!inspection) {
      inventory.append(node('p', 'Local cleanup revokes saved authority and removes proven leftovers. Reinstalling content or granting access uses the normal installation review. Provider resources and Records data need their existing lifecycle flows.'));
    }
    inventory.append(button('Inspect local installations', 'inspect', () => { void inspect(); }));
    if (inspection) renderInspection(inventory, inspection);
    if (pendingReview) {
      const request = pendingReview;
      destination.append(button('Retry loading this repair review', 'retry-review', () => { void reviewKey(request.inventory_key); }));
    }
    if (pendingApply && !plan) {
      const actions = node('div');
      actions.className = 'pack-repair-actions';
      actions.append(
        button('Recover repair receipt', 'recover', () => { void apply(); }),
        button('Review current state again', 'fresh', restartReview),
      );
      destination.append(actions);
    }
    if (result) renderReceipt(destination, result);
    if (plan) renderReview(destination, plan);

    workspace.replaceChildren(inventory);
    if (selection) workspace.append(selection);
    restoreFocus(focus);
  };

  const fail = (cause: unknown): void => {
    error = cause instanceof Error ? cause.message : String(cause);
  };

  const focusStatusIfLocal = (): void => {
    const active = doc.activeElement;
    if (root.hidden || active !== doc.body && !root.contains(active)) return;
    const reveal = scrollRoot !== undefined && desktopReview?.matches === true;
    if (reveal) root.scrollIntoView({ block: 'start', inline: 'nearest' });
    workspace.querySelector<HTMLElement>(STATUS)?.focus({ preventScroll: reveal });
  };

  const inspect = async (): Promise<void> => {
    if (unavailable() || disposed) return;
    busy = true;
    error = '';
    render();
    try {
      const next = await options.caller.inspect();
      if (!disposed) {
        inspection = next;
        message = 'Review discrepancies and supported cleanup before making changes.';
      }
    } catch (cause) {
      if (!disposed) fail(cause);
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  };

  const reviewKey = async (key: string): Promise<void> => {
    if (unavailable() || disposed || pendingApply) return;
    targetKey = key;
    if (pendingReview?.inventory_key !== key) {
      pendingReview = { inventory_key: key, request_id: crypto.randomUUID() };
    }
    if (expiry) clearTimeout(expiry);
    busy = true;
    ack = false;
    unknown = false;
    spent = false;
    plan = undefined;
    result = undefined;
    error = '';
    render();
    try {
      const next = await options.caller.review(structuredClone(pendingReview));
      if (disposed) return;
      plan = next;
      pendingReview = undefined;
      message = 'Review the exact local changes and any remaining provider cleanup.';
      expiry = setTimeout(() => {
        if (disposed || pendingApply || spent) return;
        ack = false;
        message = 'The repair review expired. Review current state again.';
        render();
      }, Math.max(0, next.expires_at - Date.now()) + 1);
    } catch (cause) {
      if (!disposed) fail(cause);
    } finally {
      if (!disposed) {
        busy = false;
        render();
        focusStatusIfLocal();
      }
    }
  };

  const apply = async (reconcile = false): Promise<void> => {
    if (unavailable() || disposed || (!reconcile && !canApply())) return;
    pendingApply ??= {
      review_id: plan!.review_id,
      request_id: result?.receipt.request_id ?? crypto.randomUUID(),
      acknowledge_local_cleanup: true,
      ...(unknown ? { acknowledge_unknown_dependencies: true } : {}),
    };
    busy = true;
    error = '';
    render();
    try {
      const next = await options.caller.apply(structuredClone(pendingApply));
      if (disposed) return;
      result = next;
      spent = true;
      ack = false;
      message = 'The local cleanup receipt is confirmed.';
      const current = next.current;
      if (current && inspection) {
        inspection.entries = inspection.entries.map((entry) =>
          entry.pack.inventory_key === current.pack.inventory_key ? current : entry);
      }
      // Keep the same request for cache reconciliation.
      if (!next.reconciliation_pending) pendingApply = undefined;
    } catch (cause) {
      if (!disposed) {
        fail(cause);
        error += ' Completion is unconfirmed. Recover the same receipt before starting another repair.';
      }
    } finally {
      if (!disposed) {
        busy = false;
        render();
        focusStatusIfLocal();
      }
    }
  };

  render();
  return {
    opener, element: root, focusKey, restoreFocus, refresh: render,
    hasInFlightWork: () => busy,
    hasPendingRetry: () => !!pendingApply,
    dispose() {
      disposed = true;
      if (expiry) clearTimeout(expiry);
      opener.remove();
      root.remove();
    },
  };
};

const PACK_REPAIR_STYLES = `
${OPENER} { min-height: 36px; white-space: normal; text-align: start; }
${PANEL} {
  box-sizing: border-box; min-width: 0; max-width: 100%; overflow-wrap: anywhere;
  margin-block: 16px; padding: clamp(14px, 2vw, 24px);
  border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
  background: var(--surface); color: var(--fg); scroll-margin-block-start: 16px;
}
${PANEL}[hidden] { display: none; }
${PANEL} .pack-repair-header {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px 16px; padding-block-end: 12px; margin-block-end: 16px;
  border-bottom: 1px solid var(--border);
}
${PANEL} .pack-repair-header h3 { margin: 0; font-size: 18px; line-height: 1.3; }
${PANEL} :is(h4, p) { margin: 0 0 10px; }
${PANEL} h4 { font-size: 15px; }
${PANEL} p { font-size: 13px; line-height: 1.5; }
${PANEL} ${STATUS}:focus { outline-offset: 3px; }
${PANEL} .pack-repair-inventory > h4 { margin-block-start: 14px; }
${PANEL} .pack-repair-workspace { display: grid; gap: 16px; }
${PANEL} .pack-repair-workspace > * { min-width: 0; }
${PANEL} .pack-repair-entries { list-style: none; margin: 0; padding: 0; }
${PANEL} [data-pack-repair-entry] { padding: 12px 8px; border-top: 1px solid var(--border); }
${PANEL} [data-pack-repair-entry] > strong { display: block; margin-block-end: 4px; font-size: 14px; }
${PANEL} [data-pack-repair-selected] { background: var(--accent-weak); }
${PANEL} .pack-repair-receipts { display: grid; gap: 8px; list-style: none; margin: 0; padding: 0; }
${PANEL} .pack-repair-selection { padding: 14px; border: 1px solid var(--border); border-radius: var(--wc-radius, 8px); }
${PANEL} [data-pack-repair-review] > details > summary {
  padding-block: 6px; cursor: pointer; font-size: 13px; line-height: 1.5;
}
${PANEL} .pack-repair-ack {
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start;
  gap: 8px; min-height: 44px; margin-block: 8px; font-size: 13px; line-height: 1.5;
}
${PANEL} .pack-repair-actions { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
${PANEL} .pack-repair-blocker {
  padding: 8px 10px; border-inline-start: 2px solid var(--danger); background: var(--surface-subtle);
}
${PANEL} button { min-height: 44px; max-width: 100%; white-space: normal; }
@media (pointer: coarse), (max-width: 560px) {
  ${OPENER} { min-height: 44px; }
}
@media ${PACK_REVIEW_MEDIA} {
  ${PANEL} .pack-repair-header {
    position: sticky; z-index: 1; inset-block-start: 0; background: var(--surface); padding-block: 8px;
  }
  ${PANEL} .pack-repair-workspace:has(> .pack-repair-selection) {
    align-items: start; grid-template-columns: minmax(0, 340px) minmax(0, 1fr); gap: 24px;
  }
  ${PANEL} .pack-repair-workspace:has(> .pack-repair-selection) > .pack-repair-inventory {
    padding: 14px; border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
    background: var(--surface-subtle);
  }
  ${PANEL} .pack-repair-ack { min-height: 36px; align-items: center; }
}
`;
