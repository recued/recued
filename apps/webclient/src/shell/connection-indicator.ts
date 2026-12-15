/** Webclient route-independent connection callout and status announcer.
 *
 *  Connection identity, details, and actions live in Account -> Server
 *  profiles. This module deliberately keeps only what must survive every route:
 *  a sustained-outage banner, a direct handoff to that Account surface, a
 *  polite restoration or reconciled-context receipt, and a visually hidden
 *  live announcer for short reconnecting/stalled transitions. The transport
 *  retries by itself, so no fake manual retry is offered here.
 *
 *  `createElement` + `textContent` only — no `innerHTML`, so the mount remains
 *  usable under the webclient's node-env fake DOM. Styles are exported for the
 *  bootstrap's one-time, marker-guarded injection. */

import type { WebclientConnectionStatus } from '../realtime/connection-status.js';

export const CONNECTION_INDICATOR_ATTR =
  'data-recued-connection-indicator';
export const CONNECTION_BANNER_ATTR = 'data-recued-connection-banner';
/** Custom property carrying the connection banner's measured height, published
 *  on the shell root. The banner is `position: fixed; bottom: 0`, so anything
 *  else anchored to the bottom of the viewport reads this to keep clear of it;
 *  it is `0px` whenever the banner is not showing. */
export const CONNECTION_BANNER_HEIGHT_VAR = '--wc-connection-banner-h';
export const CONNECTION_BANNER_ACTION_ATTR =
  'data-recued-connection-banner-action';
export const CONNECTION_STATUS_ANNOUNCER_ATTR =
  'data-recued-connection-status-announcer';
/** `<head>` `<style>` marker — injected once, marker-guarded. */
export const CONNECTION_INDICATOR_STYLES_MARKER =
  'data-recued-connection-indicator-styles';

export const CONNECTION_RESTORED_RECEIPT_MS = 5_000;
export const CONNECTION_ATTENTION_RECEIPT_MS = 10_000;

/** All that survives of the per-status view model: whether this status shows
 *  the outage banner. The chip's copy (`chipText` / `statusLabel` / `title` /
 *  `detail`) and its recovery steps left with the chip and the popover — the
 *  account menu owns that wording now. Keeping the fields here would read as
 *  live copy nobody renders. */
interface ConnectionPresentation {
  readonly showOfflineBanner: boolean;
}

const PRESENTATION: Record<WebclientConnectionStatus, ConnectionPresentation> = {
  connecting: { showOfflineBanner: false },
  connected: { showOfflineBanner: false },
  // `reconnecting` / `stalled` stay quiet on purpose: both self-heal, and the
  // whole point of the grace window is to ride out a blip without alarming.
  reconnecting: { showOfflineBanner: false },
  stalled: { showOfflineBanner: false },
  offline: { showOfflineBanner: true },
};

export const CONNECTION_INDICATOR_STYLES = `
[${CONNECTION_INDICATOR_ATTR}] { display: contents; }
[${CONNECTION_STATUS_ANNOUNCER_ATTR}] {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
[${CONNECTION_BANNER_ATTR}] {
  position: fixed;
  inset-inline: 0;
  bottom: 0;
  z-index: 70;
  box-sizing: border-box;
  display: none;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 8px 14px max(8px, env(safe-area-inset-bottom));
  font-size: 13px;
}
[${CONNECTION_BANNER_ATTR}][data-state="offline"],
[${CONNECTION_BANNER_ATTR}][data-state="restored"],
[${CONNECTION_BANNER_ATTR}][data-state="attention"] { display: flex; }
[${CONNECTION_BANNER_ATTR}][data-state="offline"] {
  background: #fdeceb;
  color: #b3261e;
}
[${CONNECTION_BANNER_ATTR}][data-state="restored"] {
  background: #e8f5ec;
  color: #2f6b45;
}
[${CONNECTION_BANNER_ATTR}][data-state="attention"] {
  background: var(--surface-sunk, #fff4e5);
  color: var(--fg, #6b4100);
  border-top: 1px solid var(--border-strong, #d4d4d8);
}
[${CONNECTION_BANNER_ATTR}] > span {
  flex: 1 1 20rem;
  min-width: 0;
}
[${CONNECTION_BANNER_ACTION_ATTR}] {
  flex: 0 0 auto;
  margin-left: auto;
  min-height: 44px;
  padding: 7px 12px;
  border-radius: 999px;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
[${CONNECTION_BANNER_ACTION_ATTR}]:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
[data-recued-connection-offline-link] {
  display:inline-flex; align-items:center; min-height:44px; color:inherit;
}
[data-recued-connection-offline-link][hidden] { display:none; }
[${CONNECTION_BANNER_ACTION_ATTR}][hidden] { display: none; }
/* Dark shades follow the theme the way tokens.css does: a pinned Dark, or
   the OS's dark when nothing is pinned. ⛔ Not the OS media query alone, and
   not the background alone: that left the light text colour on the dark
   background — 2.3:1 offline, 2.1:1 restored — on every dark OS. */
:root[data-theme="dark"] [${CONNECTION_BANNER_ATTR}][data-state="offline"] {
  background: #3b1f1d;
  color: var(--danger, #f87171);
}
:root[data-theme="dark"] [${CONNECTION_BANNER_ATTR}][data-state="restored"] {
  background: #1e3527;
  color: var(--fg, #e4e4e7);
}
:root[data-theme="dark"] [${CONNECTION_BANNER_ATTR}][data-state="attention"] {
  background: var(--surface-sunk, #242428);
  color: var(--fg, #e4e4e7);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) [${CONNECTION_BANNER_ATTR}][data-state="offline"] {
    background: #3b1f1d;
    color: var(--danger, #f87171);
  }
  :root:not([data-theme]) [${CONNECTION_BANNER_ATTR}][data-state="restored"] {
    background: #1e3527;
    color: var(--fg, #e4e4e7);
  }
  :root:not([data-theme]) [${CONNECTION_BANNER_ATTR}][data-state="attention"] {
    background: var(--surface-sunk, #242428);
    color: var(--fg, #e4e4e7);
  }
}
@media (max-width: 520px) {
  [${CONNECTION_BANNER_ACTION_ATTR}] {
    width: 100%;
    margin-left: 0;
  }
}
`;

export interface ConnectionReceiptAction {
  readonly label: string;
  readonly onSelect: () => void;
}

export interface ConnectedReceiptPayload {
  readonly copy: string;
  readonly action?: ConnectionReceiptAction;
  readonly tone?: 'success' | 'attention';
}

export interface ConnectedReceipt extends ConnectedReceiptPayload {
  /** A freshness-neutral replacement when the primary receipt cannot be
   * shown until a later connected transition. Omitting it declines delayed
   * delivery rather than replaying potentially stale copy. */
  readonly afterReconnect?: ConnectedReceiptPayload;
}

export interface MountConnectionIndicatorOptions {
  /** Visually hidden live-status host. Kept separate from the banner so short
   *  reconnecting transitions remain screen-reader-visible without a callout. */
  statusHost: HTMLElement;
  /** App-root element the outage/restoration banner is appended to. */
  bannerHost: HTMLElement;
  /** DOM document seam. Defaults to `globalThis.document`. */
  document?: Document;
  /** Current connection status — read once for the initial render. */
  status: () => WebclientConnectionStatus;
  /** Subscribe to status transitions. Returns an unsubscribe fn. */
  onStatus: (listener: (status: WebclientConnectionStatus) => void) => () => void;
  /** What the banner's "Review server profiles" does. Production opens the
   *  Account dialog, which carries the explanation and profiles. Absent ⇒ the
   *  action button never renders, because a button that does nothing is worse
   *  than no button. */
  onRecoveryAction?: () => void;
  offlineLink?: { href: string; label: string };
  /** Stable shell control to receive focus when a status transition retires a
   * focused banner action. Explicit actions and pagehide own their own handoff. */
  focusAfterActionRetires?: () => HTMLElement | null;
  /** Restoration receipt lifetime. Defaults to five seconds. */
  restoredReceiptMs?: number;
  /** Reconciled attention receipt lifetime. Defaults to ten seconds so its
   * corrective copy remains readable. */
  attentionReceiptMs?: number;
  /** Show one restoration receipt on the first connected frame. Used after
   * in-process pairing or startup recovery, whose new controller has no prior
   * outage state. */
  receiptOnFirstConnected?: boolean;
  /** Optional copy for every ordinary restored receipt. */
  restoredReceiptCopy?: string;
  /** One-shot copy for `receiptOnFirstConnected`; later outages return to the
   * ordinary restored copy so a stale re-pair message is never repeated. */
  firstConnectedReceiptCopy?: string;
  /** Optional one-shot action paired with the first-connected receipt. Later
   * reconnect receipts never inherit it. */
  firstConnectedReceiptAction?: ConnectionReceiptAction;
  /** Timer seams for deterministic tests. */
  setTimer?: (handler: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface ConnectionIndicatorMount {
  /** Present a later one-shot receipt after a route-owned reconciliation. If
   * still connecting/offline, only its explicit freshness-neutral
   * `afterReconnect` replacement may wait for the next connected transition. */
  showConnectedReceipt(receipt: ConnectedReceipt): boolean;
  /** Tear down subscription, timers, listeners, and nodes. Idempotent. */
  dispose(): void;
}

export const mountConnectionIndicator = (
  opts: MountConnectionIndicatorOptions,
): ConnectionIndicatorMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountConnectionIndicator: no document available — pass `opts.document` for non-browser environments',
    );
  }

  const setTimer = opts.setTimer
    ?? ((handler: () => void, delayMs: number): unknown =>
      globalThis.setTimeout(handler, delayMs));
  const clearTimer = opts.clearTimer
    ?? ((handle: unknown): void =>
      globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>));
  const restoredReceiptMs =
    opts.restoredReceiptMs ?? CONNECTION_RESTORED_RECEIPT_MS;
  const attentionReceiptMs =
    opts.attentionReceiptMs ?? CONNECTION_ATTENTION_RECEIPT_MS;
  const restoredReceiptCopy =
    opts.restoredReceiptCopy ?? 'Back online. Your server is reachable again.';

  // The topbar chip + its recovery popover were REMOVED. The account menu's
  // badge is the signal now, and that menu carries the explanation and the
  // remedy (switch server) in one place — the popover's own third step used
  // to point at Settings pages the outage made unreachable.
  //
  // What did NOT go: this announcer, and the banner below. A badge is a colour
  // cue; without an aria-live region a screen reader learns nothing about the
  // transitions the badge is silent for.
  const indicator = doc.createElement('div');
  indicator.setAttribute(CONNECTION_INDICATOR_ATTR, '');
  const statusAnnouncer = doc.createElement('span');
  statusAnnouncer.setAttribute(CONNECTION_STATUS_ANNOUNCER_ATTR, '');
  statusAnnouncer.setAttribute('role', 'status');
  statusAnnouncer.setAttribute('aria-live', 'polite');
  statusAnnouncer.setAttribute('aria-atomic', 'true');
  indicator.appendChild(statusAnnouncer);
  opts.statusHost.appendChild(indicator);

  // ── Route-independent outage + restoration banner ─────────────────
  const banner = doc.createElement('div');
  banner.setAttribute(CONNECTION_BANNER_ATTR, '');
  banner.setAttribute('aria-atomic', 'true');
  const bannerText = doc.createElement('span');
  banner.appendChild(bannerText);
  const bannerAction = doc.createElement('button');
  bannerAction.setAttribute('type', 'button');
  bannerAction.setAttribute(CONNECTION_BANNER_ACTION_ATTR, '');
  bannerAction.textContent = 'Look at your servers';
  banner.appendChild(bannerAction);
  const offlineLink = opts.offlineLink ? doc.createElement('a') : null;
  if (offlineLink && opts.offlineLink) {
    offlineLink.setAttribute('data-recued-connection-offline-link', '');
    offlineLink.setAttribute('href', opts.offlineLink.href);
    offlineLink.setAttribute('hidden', '');
    offlineLink.textContent = opts.offlineLink.label;
    banner.appendChild(offlineLink);
  }
  opts.bannerHost.appendChild(banner);

  let currentStatus = opts.status();
  let receiptTimer: unknown = null;
  let receiptAction: MountConnectionIndicatorOptions[
    'firstConnectedReceiptAction'
  ] = undefined;
  let pendingConnectedReceipt: ConnectedReceiptPayload | null = null;
  let visitRetired = false;
  let disposed = false;

  const cancelReceipt = (): void => {
    if (receiptTimer === null) return;
    clearTimer(receiptTimer);
    receiptTimer = null;
  };

  /** Publish the banner's real height so anything anchored to the bottom of the
   *  viewport can get out from under it.
   *
   *  ⛔ MEASURED, NOT ASSUMED. The height is not a constant anyone can write
   *  down: the row wraps, its action button carries a 44px tap-target floor,
   *  and the bottom padding is `env(safe-area-inset-bottom)`. A hard-coded
   *  offset would be wrong on a phone, wrong with a long message, and wrong
   *  again the next time the copy changes.
   *
   *  ⚠ `offsetHeight` is 0 while the banner is `display: none` (state `ok`),
   *  which is exactly the value wanted — no special case for "hidden".
   *
   *  ⚠ GUARDED HARD. The webclient's fake-document double has no `style` on a
   *  created element and no `offsetHeight`; touching either unguarded throws
   *  for every mount. */
  const publishBannerHeight = (): void => {
    const host = opts.bannerHost as unknown as {
      style?: { setProperty?: (name: string, value: string) => void };
    };
    if (typeof host.style?.setProperty !== 'function') return;
    const measured = (banner as unknown as { offsetHeight?: unknown })
      .offsetHeight;
    const px = typeof measured === 'number' && Number.isFinite(measured)
      ? Math.max(0, Math.round(measured))
      : 0;
    host.style.setProperty(CONNECTION_BANNER_HEIGHT_VAR, `${px}px`);
  };

  /** ⛔ WRAPS rather than appends. `renderBannerState` returns EARLY on the
   *  offline branch, so publishing at the bottom of it would cover three of
   *  the four states and leave the one that matters most — the banner that is
   *  actually up — reporting a stale height. Find the early exits first. */
  const renderBanner = (
    state: 'ok' | 'offline' | 'restored' | 'attention',
    action?: MountConnectionIndicatorOptions['firstConnectedReceiptAction'],
    behavior?: { preserveActionFocus?: boolean },
  ): void => {
    renderBannerState(state, action, behavior);
    publishBannerHeight();
  };

  const renderBannerState = (
    state: 'ok' | 'offline' | 'restored' | 'attention',
    action?: MountConnectionIndicatorOptions['firstConnectedReceiptAction'],
    behavior?: { preserveActionFocus?: boolean },
  ): void => {
    const actionHadFocus = doc.activeElement === bannerAction;
    const offlineLinkHadFocus = offlineLink !== null && doc.activeElement === offlineLink;
    receiptAction = state === 'restored' || state === 'attention'
      ? action
      : undefined;
    banner.setAttribute('data-state', state);
    // ⚠ Published at the END of this function, not here — the text and the
    // action's hidden-ness are still being decided below, and both change how
    // tall the row lands.
    if (state === 'offline') {
      offlineLink?.removeAttribute('hidden');
      banner.setAttribute('role', 'alert');
      banner.setAttribute('aria-live', 'assertive');
      bannerText.textContent =
        'Recued cannot reach this server. It will keep trying.';
      bannerAction.textContent = 'Look at your servers';
      if (opts.onRecoveryAction === undefined) {
        bannerAction.setAttribute('hidden', '');
      } else {
        bannerAction.removeAttribute('hidden');
      }
      return;
    }
    offlineLink?.setAttribute('hidden', '');
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    if (
      (state === 'restored' || state === 'attention')
      && action !== undefined
    ) {
      bannerAction.textContent = action.label;
      bannerAction.removeAttribute('hidden');
    } else {
      bannerAction.setAttribute('hidden', '');
    }
    bannerText.textContent = state === 'restored' || state === 'attention'
      ? restoredReceiptCopy
      : '';
    if (
      (offlineLinkHadFocus || (actionHadFocus && bannerAction.hasAttribute('hidden')))
      && behavior?.preserveActionFocus !== false
    ) {
      const fallback = opts.focusAfterActionRetires?.() ?? null;
      if (
        fallback !== null
        && fallback.isConnected !== false
        && !fallback.hasAttribute('hidden')
      ) {
        try {
          fallback.focus({ preventScroll: true });
        } catch {
          // A concurrently detached shell is already yielding focus ownership.
        }
      }
    }
  };

  const showRestoredReceipt = (
    copy = restoredReceiptCopy,
    action?: MountConnectionIndicatorOptions['firstConnectedReceiptAction'],
    tone: ConnectedReceipt['tone'] = 'success',
  ): void => {
    cancelReceipt();
    renderBanner(tone === 'attention' ? 'attention' : 'restored', action);
    bannerText.textContent = copy;
    const receiptMs = tone === 'attention'
      ? attentionReceiptMs
      : restoredReceiptMs;
    if (receiptMs <= 0) return;
    receiptTimer = setTimer(() => {
      receiptTimer = null;
      if (disposed || currentStatus !== 'connected') return;
      renderBanner('ok');
    }, receiptMs);
  };

  const render = (
    status: WebclientConnectionStatus,
    behavior?: {
      restored?: boolean;
      receiptCopy?: string;
      receiptAction?: MountConnectionIndicatorOptions[
        'firstConnectedReceiptAction'
      ];
      receiptTone?: ConnectedReceipt['tone'];
    },
  ): void => {
    const view = PRESENTATION[status];
    currentStatus = status;
    statusAnnouncer.textContent = status === 'reconnecting'
      ? 'The connection dropped. Recued is reconnecting by itself.'
      : status === 'stalled'
        ? 'Your server is not answering. Recued is waiting for it.'
        : status === 'connecting'
          ? 'Connecting to your server.'
          : '';
    if (behavior?.restored === true) {
      showRestoredReceipt(
        behavior.receiptCopy,
        behavior.receiptAction,
        behavior.receiptTone,
      );
    } else {
      cancelReceipt();
      renderBanner(view.showOfflineBanner ? 'offline' : 'ok');
    }
  };

  // Offline hands off to Account. A recovery-arrival receipt instead dismisses
  // itself before returning focus to the exact safe area, so double clicks,
  // timer expiry, and browser-history restoration cannot replay the handoff.
  bannerAction.addEventListener('click', () => {
    if (
      (
        banner.getAttribute('data-state') === 'restored'
        || banner.getAttribute('data-state') === 'attention'
      )
      && receiptAction !== undefined
    ) {
      const action = receiptAction;
      cancelReceipt();
      renderBanner('ok', undefined, { preserveActionFocus: false });
      action.onSelect();
      return;
    }
    if (banner.getAttribute('data-state') === 'offline') {
      opts.onRecoveryAction?.();
    }
  });

  let firstConnectedReceiptPending = opts.receiptOnFirstConnected === true;
  const initialRestored =
    currentStatus === 'connected' && firstConnectedReceiptPending;
  if (initialRestored) firstConnectedReceiptPending = false;
  render(currentStatus, {
    restored: initialRestored,
    ...(initialRestored && opts.firstConnectedReceiptCopy !== undefined
      ? { receiptCopy: opts.firstConnectedReceiptCopy }
      : {}),
    ...(initialRestored && opts.firstConnectedReceiptAction !== undefined
      ? { receiptAction: opts.firstConnectedReceiptAction }
      : {}),
  });
  // A restoration/context banner is transient to this visible visit. Retire
  // it before the document enters browser history / BFCache so returning with
  // Back or Forward cannot replay a pairing, reconnection, or return receipt.
  const pageEvents = doc.defaultView as unknown as {
    addEventListener?: (type: string, listener: (event: Event) => void) => void;
    removeEventListener?: (type: string, listener: (event: Event) => void) => void;
  } | null;
  const onPageHide = (): void => {
    // A late route read must not resurrect an arrival receipt after this page
    // has entered browser history/BFCache. A future bootstrap gets a fresh
    // mount; this visit has already consumed its one-shot marker.
    visitRetired = true;
    firstConnectedReceiptPending = false;
    pendingConnectedReceipt = null;
    if (
      banner.getAttribute('data-state') !== 'restored'
      && banner.getAttribute('data-state') !== 'attention'
    ) return;
    cancelReceipt();
    renderBanner('ok', undefined, { preserveActionFocus: false });
  };
  pageEvents?.addEventListener?.('pagehide', onPageHide);
  // ⚠ The banner WRAPS. Its height changes with the viewport even when its
  // state does not, so a state-change hook alone would leave the published
  // value stale exactly when it matters — a narrow window, where the row goes
  // to two lines and the overlap it causes is worst.
  const onViewportResize = (): void => { publishBannerHeight(); };
  pageEvents?.addEventListener?.('resize', onViewportResize);
  let sustainedInterruptionSeen =
    currentStatus === 'stalled' || currentStatus === 'offline';
  const unsub = opts.onStatus((status) => {
    if (status === 'stalled' || status === 'offline') {
      sustainedInterruptionSeen = true;
    }
    const firstConnectedReceipt =
      status === 'connected' && firstConnectedReceiptPending;
    const queuedConnectedReceipt = status === 'connected'
      ? pendingConnectedReceipt
      : null;
    const restored =
      status === 'connected'
      && (
        sustainedInterruptionSeen
        || firstConnectedReceipt
        || queuedConnectedReceipt !== null
      );
    if (status === 'connected') {
      sustainedInterruptionSeen = false;
      firstConnectedReceiptPending = false;
      pendingConnectedReceipt = null;
    }
    render(status, {
      restored,
      ...(queuedConnectedReceipt !== null
        ? { receiptCopy: queuedConnectedReceipt.copy }
        : firstConnectedReceipt && opts.firstConnectedReceiptCopy !== undefined
        ? { receiptCopy: opts.firstConnectedReceiptCopy }
        : {}),
      ...(queuedConnectedReceipt?.action !== undefined
        ? { receiptAction: queuedConnectedReceipt.action }
        : firstConnectedReceipt && opts.firstConnectedReceiptAction !== undefined
        ? { receiptAction: opts.firstConnectedReceiptAction }
        : {}),
      ...(queuedConnectedReceipt?.tone !== undefined
        ? { receiptTone: queuedConnectedReceipt.tone }
        : {}),
    });
  });

  return {
    showConnectedReceipt(receipt) {
      if (
        disposed
        || visitRetired
        || receipt.copy.trim().length === 0
      ) return false;
      const safeReceipt: ConnectedReceiptPayload = {
        copy: receipt.copy,
        ...(receipt.action !== undefined ? { action: receipt.action } : {}),
        ...(receipt.tone !== undefined ? { tone: receipt.tone } : {}),
      };
      if (currentStatus === 'connected') {
        showRestoredReceipt(
          safeReceipt.copy,
          safeReceipt.action,
          safeReceipt.tone,
        );
      } else {
        const delayed = receipt.afterReconnect;
        if (delayed === undefined || delayed.copy.trim().length === 0) {
          return false;
        }
        pendingConnectedReceipt = {
          copy: delayed.copy,
          ...(delayed.action !== undefined ? { action: delayed.action } : {}),
          ...(delayed.tone !== undefined ? { tone: delayed.tone } : {}),
        };
      }
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pendingConnectedReceipt = null;
      cancelReceipt();
      unsub();
      pageEvents?.removeEventListener?.('pagehide', onPageHide);
      pageEvents?.removeEventListener?.('resize', onViewportResize);
      try {
        opts.statusHost.removeChild(indicator);
      } catch {
        /* already detached (shell torn down first) — best-effort */
      }
      try {
        opts.bannerHost.removeChild(banner);
      } catch {
        /* already detached — best-effort */
      }
    },
  };
};
