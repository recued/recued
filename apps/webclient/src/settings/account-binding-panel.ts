/** D-174 — Settings -> Account recued.com binding touchpoint.
 *
 *  Reads secret-free binding status from the paired server, mints the
 *  Worker-issued binding token through the auth cookie session, relays
 *  only that token via `account.bind`, and renders Pro-convenience
 *  posture from `pro_convenience.status`.
 *
 *  Settings mounts every section eagerly. Only read the recued.com
 *  session for a bound server or an explicit Connect. Opening Settings
 *  on a local-only server must never trigger a cloud request.
 */

import { RpcError } from '@recued/contracts';
import type {
  AccountBindRelayRequest,
  AccountBindResult,
  AccountBindingExchangeErrorCode,
  AccountBindingStatusResponse,
  AccountBindingSummary,
  AccountUnbindResult,
  ProConvenienceItem,
  ProConvenienceStatusResponse,
} from '@recued/contracts';
import { formatClientDateTime, renderActionLabel } from '@recued/ui-shared';

import type {
  AccountBindingAuthSession,
  BindingTokenMintResponse,
} from './account-binding-auth-client.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export type AccountBindingStatusCaller = () => Promise<AccountBindingStatusResponse>;
export type AccountBindCaller = (args: AccountBindRelayRequest) => Promise<AccountBindResult>;
export type AccountUnbindCaller = () => Promise<AccountUnbindResult>;

/** What a Disconnect did, in the owner's words.
 *
 *  ⛔ It used to say "no longer hooked up to recued.com" every time, while the
 *  server only forgot its own copy and recued.com kept listing it. Only a
 *  server that reports recued.com let go (`released`, or `not_listed` — it
 *  already had) gets that line. `not_told` — and a `cloud` that is absent,
 *  from a server too old to tell recued.com at all — says where to finish. */
export const unbindMessage = (result: AccountUnbindResult): string => {
  if (result.outcome === 'not_bound') return 'This server was not hooked up to anything.';
  if (result.cloud === 'released' || result.cloud === 'not_listed') {
    return 'Your server is no longer hooked up to recued.com.';
  }
  return 'Your server is disconnected here, but recued.com was not told, so it still lists this server. To remove it there, open the dashboard, go to Account and choose Disconnect.';
};

const BIND_FAILED_COPY = 'Recued could not connect your server to recued.com. Try again.';

const bindFailureCopy = (reason: AccountBindingExchangeErrorCode): string => {
  switch (reason) {
    case 'token_expired':
      return 'That took too long, so recued.com stopped waiting. Try again.';
    case 'account_not_authenticated':
      return 'Your recued.com sign-in has ended. Sign in again, then try again.';
    case 'exchange_unavailable':
      return 'Your server could not reach recued.com. Check its internet connection, then try again.';
    case 'internal':
      return 'recued.com had a problem. Try again in a minute.';
    case 'token_invalid':
    case 'nonce_reused':
    case 'proof_invalid':
    case 'server_identity_mismatch':
      return 'recued.com did not accept this request. Try again.';
  }
  // A reason from a newer server than this bundle gets the plain line, never
  // its code.
  const unknown: never = reason;
  void unknown;
  return BIND_FAILED_COPY;
};

/** A failed Connect in the owner's words.
 *
 *  ⛔ The server's own text was shown as-is, so the owner read "account
 *  binding exchange failed (account_not_authenticated)". The reason travels
 *  as the error's `details.reason`. */
export const bindErrorMessage = (err: unknown): string => {
  if (err instanceof RpcError) {
    if (err.code === 'binding_exchange_failed') {
      const reason = err.details?.reason;
      return typeof reason === 'string'
        ? bindFailureCopy(reason as AccountBindingExchangeErrorCode)
        : BIND_FAILED_COPY;
    }
    if (err.code === 'not_ready') return 'Your server is still starting. Try again in a moment.';
    if (err.code === 'bad_request') return BIND_FAILED_COPY;
  }
  return humanizeRpcError(err);
};
export type ProConvenienceStatusCaller = () => Promise<ProConvenienceStatusResponse>;
export type AccountBindingTokenMintCaller = () => Promise<BindingTokenMintResponse>;
export type AccountBindingSessionCaller = () => Promise<AccountBindingAuthSession>;
export type AccountSignOutCaller = () => Promise<void>;

export type AccountBindingPanelPhase = 'loading' | 'ready';
export type AccountBindingActionPhase =
  | 'idle'
  | 'refreshing'
  | 'connecting'
  | 'confirming'
  | 'unbinding'
  | 'signing-out';
export type AccountBindingViewState =
  | 'not-connected'
  | 'connected-no-server'
  | 'bound-active'
  /** Bound, but not to the recued.com account signed in here. */
  | 'bound-other-account'
  | 'conflict';

export interface AccountBindingPanelState {
  phase: AccountBindingPanelPhase;
  action: AccountBindingActionPhase;
  bindingStatus: AccountBindingStatusResponse | null;
  proStatus: ProConvenienceStatusResponse | null;
  session: AccountBindingAuthSession | null;
  conflict: Extract<AccountBindResult, { outcome: 'conflict' }> | null;
  errors: {
    bindingStatus: string | null;
    proStatus: string | null;
    session: string | null;
    action: string | null;
  };
  actionMessage: string | null;
}

export interface MountAccountBindingPanelOptions {
  host: HTMLElement;
  document?: Document;
  runBindingStatus: AccountBindingStatusCaller;
  runBind: AccountBindCaller;
  runUnbind: AccountUnbindCaller;
  runProStatus: ProConvenienceStatusCaller;
  mintBindingToken: AccountBindingTokenMintCaller;
  runReadSession?: AccountBindingSessionCaller;
  /** Optional recued.com session sign-out (Worker `/v1/auth/signout`, local
   *  scope). When wired, the recued.com card offers a "Sign out" action while
   *  a browser session is live; absent → no sign-out affordance. */
  runSignOut?: AccountSignOutCaller;
  dashboardUrl?: string;
}

export interface AccountBindingPanelMount {
  getState(): AccountBindingPanelState;
  viewState(): AccountBindingViewState;
  /** A user-started account mutation whose authoritative refresh has not
   *  settled yet. Eager/read-recovery status loads are deliberately excluded. */
  hasInFlightWork(): boolean;
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  connect(): Promise<void>;
  confirmRebind(): Promise<void>;
  cancelRebind(): void;
  dismissReview(): void;
  unbind(): Promise<void>;
  signOut(): Promise<void>;
  dispose(): void;
}

export const ACCOUNT_BINDING_PANEL_ATTR = 'data-recued-account-binding-panel';
export const ACCOUNT_BINDING_PANEL_STATE_ATTR = 'data-recued-account-binding-state';
export const ACCOUNT_BINDING_LOADING_ATTR = 'data-recued-account-binding-loading';
export const ACCOUNT_BINDING_ERROR_ATTR = 'data-recued-account-binding-error';
export const ACCOUNT_BINDING_RETRY_ATTR = 'data-recued-account-binding-retry';
export const ACCOUNT_BINDING_STATUS_CHIP_ATTR = 'data-recued-account-binding-status-chip';
export const ACCOUNT_BINDING_SUMMARY_ATTR = 'data-recued-account-binding-summary';
export const ACCOUNT_BINDING_CONNECT_ATTR = 'data-recued-account-binding-connect';
export const ACCOUNT_BINDING_CONFIRM_REBIND_ATTR = 'data-recued-account-binding-confirm-rebind';
export const ACCOUNT_BINDING_CANCEL_REBIND_ATTR = 'data-recued-account-binding-cancel-rebind';
export const ACCOUNT_BINDING_UNBIND_ATTR = 'data-recued-account-binding-unbind';
export const ACCOUNT_BINDING_UNBIND_CONFIRMATION_ATTR = 'data-recued-account-binding-unbind-confirmation';
export const ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR = 'data-recued-account-binding-confirm-unbind';
export const ACCOUNT_BINDING_CANCEL_UNBIND_ATTR = 'data-recued-account-binding-cancel-unbind';
export const ACCOUNT_BINDING_SIGNOUT_ATTR = 'data-recued-account-binding-signout';
export const ACCOUNT_BINDING_SESSION_ATTR = 'data-recued-account-binding-session';
export const ACCOUNT_BINDING_OTHER_ACCOUNT_ATTR = 'data-recued-account-binding-other-account';
export const ACCOUNT_BINDING_PUBLIC_SERVER_NOTE_ATTR = 'data-recued-account-binding-public-server-note';
export const ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR = 'data-recued-account-binding-confirm-public';
export const ACCOUNT_BINDING_CANCEL_PUBLIC_ATTR = 'data-recued-account-binding-cancel-public';
const RECONNECT_ATTR = 'data-recued-account-binding-reconnect';
const ACCOUNT_BINDING_PUBLIC_SERVER_NOTE_ID = 'account-binding-public-server-note';
export const ACCOUNT_BINDING_DASHBOARD_LINK_ATTR = 'data-recued-account-binding-dashboard-link';
export const ACCOUNT_BINDING_FREE_CARD_ATTR = 'data-recued-account-binding-free-card';
export const ACCOUNT_BINDING_FREE_HANDLE_ATTR = 'data-recued-account-binding-free-handle';
export const ACCOUNT_BINDING_FREE_CLAIM_ATTR = 'data-recued-account-binding-free-claim';
export const ACCOUNT_BINDING_PUBLISHING_LINK_ATTR = 'data-recued-account-binding-publishing-link';
export const ACCOUNT_BINDING_PRO_ITEM_ATTR = 'data-recued-account-binding-pro-item';
export const ACCOUNT_BINDING_PRO_LIFECYCLE_ATTR = 'data-recued-account-binding-pro-lifecycle';
export const ACCOUNT_BINDING_PRO_SUBSCRIBE_ATTR = 'data-recued-account-binding-pro-subscribe';
export const ACCOUNT_BINDING_ACTION_MESSAGE_ATTR = 'data-recued-account-binding-action-message';

const DEFAULT_DASHBOARD_URL = 'https://dashboard.recued.com/';

const errMessage = (err: unknown): string =>
  humanizeRpcError(err);

const readErrorMessage = (
  err: unknown,
  source: 'server' | 'recued.com',
): string => {
  const message = errMessage(err);
  if (!/(failed to fetch|network request failed|load failed|networkerror)/i.test(message)) {
    return message;
  }
  return source === 'recued.com'
    ? 'Recued could not reach recued.com. Your own server is still connected.'
    : 'Recued could not read your account from your server. Try again.';
};

const clearChildren = (el: HTMLElement): void => {
  while (el.firstChild) el.removeChild(el.firstChild);
};

const append = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  parent: HTMLElement,
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] => {
  const child = doc.createElement(tag);
  if (className !== undefined) child.className = className;
  parent.appendChild(child);
  return child;
};

const formatTimestamp = (value: number | undefined): string =>
  typeof value === 'number' && Number.isFinite(value)
    ? formatClientDateTime(value, { invalidText: 'Not set' })
    : 'Not set';

const accountLabel = (
  value: { account_id: string; publisher_handle?: string },
): string => {
  const handle = value.publisher_handle ? ` (@${value.publisher_handle})` : '';
  return `${value.account_id}${handle}`;
};

// Post-R27 the marketplace handle is a Free-account item, not a Pro
// convenience; the Pro card carries only the DDNS web address + ACME cert.
const itemLabel = (item: 'ddns' | 'acme'): string => {
  switch (item) {
    case 'ddns':
      return 'Web address';
    case 'acme':
      return 'HTTPS certificate';
  }
};

// The Pro lifecycle line. The contract today carries only the five
// `entitlement` states below; the richer paid lifecycle (past-due /
// suspended / cancelled) arrives with the shared Pro-status feed (treemap
// §ACCOUNT "needs the shared Pro-status + handle FEED") — a marked seam.
const lifecycleLabel = (value: ProConvenienceStatusResponse['entitlement']): string => {
  switch (value) {
    case 'entitled':
      return 'Pro — active';
    case 'not_entitled':
      return 'Free account';
    case 'unbound':
      return 'No account connected';
    case 'pending':
      return 'Checking plan…';
    case 'unavailable':
      return 'Plan unavailable';
  }
  return unknownProVocabulary(value, 'Plan unavailable');
};

/** Runtime door for a Pro vocabulary member this bundle has never heard of.
 *
 *  The switches that call it are exhaustive, and passing the value here is what
 *  enforces that: miss an arm and the parameter no longer narrows to `never`, so
 *  tsc rejects the call. ⚠ That check reads the contracts package's BUILT
 *  `dist/*.d.ts` (project references), so it only fires once contracts has been
 *  rebuilt — a green typecheck straight after editing one of these lists proves
 *  nothing. Rebuild contracts, then read the result.
 *
 *  The runtime half covers what the compiler cannot: this is a PWA behind a
 *  service worker, so a cached older bundle can be handed a member minted by a
 *  server that has since been upgraded — and since the server serves the bundle,
 *  that pairing is a cache-lifetime apart, not a release apart. Without this,
 *  the switch falls out returning undefined and `textContent = undefined` prints
 *  the literal word "undefined" into the card.
 *
 *  Callers choose their own fallback because the two halves degrade differently:
 *  `detail` is optional in the contract, so dropping it yields a row the UI
 *  already renders for every `active` item, while `state` is required — dropping
 *  THAT yields a shape nothing else produces. */
const unknownProVocabulary = <T>(member: never, fallback: T): T => {
  void member;
  return fallback;
};

const itemStateLabel = (state: ProConvenienceItem['state']): string => {
  switch (state) {
    case 'active':
      return 'Active';
    case 'error':
      return 'Error';
    case 'awaiting-server':
      return 'Waiting for your server';
    case 'awaiting-reachability':
      return 'Waiting for reachability';
    case 'inactive-free':
      return 'Free account';
    case 'pending':
      return 'Pending';
    case 'inactive-elsewhere':
      return 'On another server';
  }
  // Unlike the detail, a state chip is not optional — show that we do not
  // recognise it rather than leaving the row without one.
  return unknownProVocabulary(state, 'Unknown');
};

// Human copy for the closed-list detail code on a non-active Pro item; the raw
// code is a display hint, never shown verbatim.
const proDetailCopy = (
  detail: NonNullable<ProConvenienceItem['detail']>,
): string | undefined => {
  switch (detail) {
    case 'entitlement_endpoint_pending':
      return 'Recued cannot check this yet';
    case 'entitlement_unavailable':
      return 'Plan unavailable';
    case 'no_binding':
      return 'Connect your account first';
    case 'not_reachable':
      return 'Waiting for reachability';
    case 'free_account':
      return 'Included with Pro';
    case 'cert_expired':
      return 'Certificate expired';
    case 'not_provisioned':
      return 'Not set up yet';
    case 'server_disconnected':
      return 'Disconnected at recued.com';
    case 'handle_on_another_server':
      return 'Only one server can use this address at a time';
  }
  return unknownProVocabulary(detail, undefined);
};

const renderError = (
  doc: Document,
  parent: HTMLElement,
  scope: string,
  message: string,
): void => {
  const chip = append(doc, parent, 'p', 'account-bind-error');
  chip.setAttribute(ACCOUNT_BINDING_ERROR_ATTR, scope);
  chip.setAttribute('role', 'alert');
  chip.textContent = message;
};

const renderLabelValue = (
  doc: Document,
  parent: HTMLElement,
  label: string,
  value: string,
): void => {
  const row = append(doc, parent, 'div', 'account-bind-kv');
  const k = append(doc, row, 'span', 'account-bind-k');
  k.textContent = label;
  const v = append(doc, row, 'span', 'account-bind-v');
  v.textContent = value;
};

type Conflict = NonNullable<AccountBindingPanelState['conflict']>;
type Review =
  | { kind: 'move'; conflict: Conflict }
  | { kind: 'disconnect' }
  | { kind: 'public'; hostname: string }
  | { kind: 'reconnect'; hostname?: string };
type Reads = Pick<AccountBindingPanelState, 'bindingStatus' | 'session' | 'proStatus' | 'errors'>;

const sameBinding = (a: AccountBindingSummary | null, b: AccountBindingSummary | null): boolean =>
  a === b || (a !== null && b !== null
    && a.account_id === b.account_id && a.server_fingerprint === b.server_fingerprint
    && a.bound_at === b.bound_at && a.rebound_at === b.rebound_at
    && a.publisher_handle === b.publisher_handle);

const signedIn = (session: AccountBindingAuthSession | null) =>
  session?.authenticated ? session.user : null;

const disconnected = (pro: ProConvenienceStatusResponse | null): boolean =>
  pro?.items.ddns.detail === 'server_disconnected';

// A successful bind is a credential exchange. Only the subsequent status read
// can speak for the public address, and only for the name the owner reviewed.
const publicResult = (name: string, pro: ProConvenienceStatusResponse | null): string => {
  if (pro?.entitlement !== 'entitled' || pro.ddns_hostname !== name) {
    return 'Public address unconfirmed. Refresh status to check again.';
  }
  const { ddns, acme } = pro.items;
  if (ddns.state === 'inactive-elsewhere') return `${name} is still on another server.`;
  if (ddns.state === 'awaiting-reachability') {
    return `Waiting for this server to be reachable before setting up ${name}.`;
  }
  if (ddns.state !== 'active') return `${name} is not active here yet. Refresh status to check again.`;
  if (acme.state === 'active') return `This server now holds ${name} and its certificate.`;
  if (acme.detail === 'cert_expired') return `${name} is active here. The HTTPS certificate has expired.`;
  if (acme.state === 'pending') return `${name} is active here. HTTPS certificate pending.`;
  return `${name} is active here. HTTPS is not ready.`;
};

export const mountAccountBindingPanel = (
  opts: MountAccountBindingPanelOptions,
): AccountBindingPanelMount => {
  const docMaybe = opts.document ?? (globalThis as { document?: Document }).document;
  if (docMaybe === undefined) {
    throw new Error(
      'mountAccountBindingPanel: no document available - pass `opts.document` for non-browser environments',
    );
  }
  const doc: Document = docMaybe;
  const dashboardUrl = opts.dashboardUrl ?? DEFAULT_DASHBOARD_URL;
  const root = append(doc, opts.host, 'div');
  root.setAttribute(ACCOUNT_BINDING_PANEL_ATTR, '');
  let state: Omit<AccountBindingPanelState, 'conflict'> = {
    phase: 'loading', action: 'idle', bindingStatus: null, proStatus: null, session: null,
    errors: { bindingStatus: null, proStatus: null, session: null, action: null },
    actionMessage: null,
  };
  let review: Review | null = null;
  let disposed = false;
  let navigation = 0;
  let pendingLoad: Promise<void> = Promise.resolve();
  let detailsOpen = false;
  let feedbackAt: 'browser' | 'server' | 'public' = 'server';

  const binding = () => state.bindingStatus?.status === 'bound' ? state.bindingStatus.binding : null;
  const user = () => signedIn(state.session);
  const otherOwner = (): boolean => {
    const owner = binding();
    const browser = user();
    return owner !== null && browser !== null && owner.account_id !== browser.id;
  };
  const viewState = (): AccountBindingViewState => {
    if (review?.kind === 'move') return 'conflict';
    if (binding()) return otherOwner() ? 'bound-other-account' : 'bound-active';
    return user() ? 'connected-no-server' : 'not-connected';
  };
  const isBusy = (): boolean => state.action !== 'idle' || state.phase === 'loading';
  const canStart = (): boolean => !disposed && !isBusy();
  const hasInFlightWork = (): boolean =>
    !disposed && state.action !== 'idle' && state.action !== 'refreshing';

  const publicName = (): string | undefined => {
    const pro = state.proStatus;
    if (!binding() || otherOwner() || pro?.entitlement !== 'entitled'
      || pro.items.ddns.state !== 'inactive-elsewhere') return undefined;
    return pro.ddns_hostname || undefined;
  };
  const canReconnect = (): boolean => {
    const pro = state.proStatus;
    return !!binding() && !!user() && !otherOwner() && !publicName()
      && (pro?.entitlement === 'entitled' || pro?.entitlement === 'not_entitled' || disconnected(pro));
  };

  const focusControl = (attr: string, block: ScrollLogicalPosition = 'nearest'): void => {
    const el = root.querySelector?.<HTMLElement>(`[${attr}]`);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block });
  };

  const hasFocus = (attr: string): boolean => doc.activeElement?.hasAttribute?.(attr) === true;

  // Action labels come from the shared escaped icon renderer. Keep busy
  // commands focusable and reject duplicate presses, including glyph clicks.
  const button = (
    parent: HTMLElement,
    attr: string,
    icon: Parameters<typeof renderActionLabel>[0],
    label: string,
    onClick: () => void | Promise<void>,
    busy = false,
    style: 'secondary' | 'primary' | 'danger' = 'secondary',
  ): void => {
    const el = append(doc, parent, 'button', `rx-btn rx-btn-${style}`);
    el.setAttribute('type', 'button');
    el.setAttribute(attr, '');
    el.innerHTML = renderActionLabel(icon, label);
    if (isBusy()) el.setAttribute('aria-disabled', 'true');
    if (busy) el.setAttribute('aria-busy', 'true');
    if (attr === ACCOUNT_BINDING_CONNECT_ATTR && publicName()) {
      el.setAttribute('aria-describedby', ACCOUNT_BINDING_PUBLIC_SERVER_NOTE_ID);
    }
    el.addEventListener('click', () => {
      if (!canStart() || el.isConnected === false) return;
      const action = onClick();
      if (action) pendingLoad = action;
    });
  };

  const dashboard = (parent: HTMLElement, attr: string, label: string): void => {
    const link = append(doc, parent, 'a', 'account-bind-dashboard-link rx-btn rx-btn-secondary');
    link.setAttribute('href', dashboardUrl);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    link.setAttribute(attr, '');
    link.innerHTML = renderActionLabel('external-link', label);
  };

  const note = (parent: HTMLElement, text: string): HTMLElement => {
    const p = append(doc, parent, 'p', 'account-note');
    p.textContent = text;
    return p;
  };

  const renderFeedback = (parent: HTMLElement, location: typeof feedbackAt): void => {
    if (feedbackAt !== location) return;
    if (state.actionMessage) {
      const msg = append(doc, parent, 'p', 'account-result');
      msg.setAttribute(ACCOUNT_BINDING_ACTION_MESSAGE_ATTR, '');
      msg.setAttribute('role', 'status');
      msg.textContent = state.actionMessage;
    }
    if (state.errors.action) renderError(doc, parent, 'action', state.errors.action);
  };

  const renderRefresh = (parent: HTMLElement): void => {
    const refreshing = state.action === 'refreshing';
    button(parent, ACCOUNT_BINDING_RETRY_ATTR, 'refresh', refreshing ? 'Refreshing…' : 'Refresh status',
      () => refresh(true), refreshing);
  };

  const renderReview = (parent: HTMLElement, current: Review): void => {
    const box = append(doc, parent, 'div', 'account-review');
    const disconnect = current.kind === 'disconnect';
    const move = current.kind === 'move';
    const id = disconnect ? 'unbind' : move ? 'conflict' : 'public';
    const title = append(doc, box, 'h4');
    const titleId = `account-binding-${id}-title`;
    title.setAttribute('id', titleId);
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-labelledby', titleId);
    box.setAttribute('aria-describedby', `account-binding-${id}-description`);
    const owner = binding();
    let label: string;
    let description: string;
    if (current.kind === 'disconnect') {
      box.setAttribute(ACCOUNT_BINDING_UNBIND_CONFIRMATION_ATTR, '');
      title.textContent = 'Disconnect this server?';
      label = 'Disconnect server';
      description = `This removes the server from ${owner ? accountLabel(owner) : 'recued.com'}. ${
        user() ? 'This browser stays signed in.' : 'Your browser pairing stays in place.'
      } You can connect the server again later.`;
    } else if (current.kind === 'move') {
      const { incoming, current_owner } = current.conflict;
      const browser = user();
      const destination = browser?.id === incoming.account_id ? browser.email : incoming.account_id;
      title.textContent = 'Move this server?';
      renderLabelValue(doc, box, 'Current owner', accountLabel(current_owner));
      renderLabelValue(doc, box, 'New owner',
        incoming.publisher_handle ? `${destination} (@${incoming.publisher_handle})` : destination);
      label = `Move to ${destination}`;
      description = 'The current account will lose this server. Any public address on the new account may move here from another server.';
    } else if (current.kind === 'public') {
      title.textContent = 'Move the public address here?';
      label = 'Move public address';
      description = `${current.hostname} will leave your other server. This server will need to be reachable before HTTPS can be set up.`;
    } else {
      title.textContent = 'Reconnect this server?';
      label = 'Reconnect server';
      description = `Renew the connection to ${user()?.email}. If another server uses this account’s public address, reconnecting can move it here.`;
    }
    const detail = note(box, description);
    detail.setAttribute('id', `account-binding-${id}-description`);
    renderFeedback(box, disconnect || move ? 'server' : 'public');
    const actions = append(doc, box, 'div', 'account-actions');
    const pending = hasInFlightWork();
    const confirm = disconnect ? ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR
      : move ? ACCOUNT_BINDING_CONFIRM_REBIND_ATTR : ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR;
    const cancel = disconnect ? ACCOUNT_BINDING_CANCEL_UNBIND_ATTR
      : move ? ACCOUNT_BINDING_CANCEL_REBIND_ATTR : ACCOUNT_BINDING_CANCEL_PUBLIC_ATTR;
    button(actions, confirm, disconnect ? 'unlink' : 'link',
      pending ? (disconnect ? 'Disconnecting…' : current.kind === 'reconnect' ? 'Reconnecting…' : 'Moving…') : label,
      () => {
        if (review !== current) return;
        return disconnect ? unbindFlow(true) : connectFlow(current, true);
      }, pending, disconnect ? 'danger' : 'primary');
    button(actions, cancel, 'close', 'Cancel', () => {
      if (review === current) cancelReview(true);
    });
  };

  const renderIdentity = (): void => {
    const card = append(doc, root, 'section', 'account-card account-identity');
    const browser = user();
    const owner = binding();
    const browserRow = append(doc, card, 'div', 'account-row');
    const session = append(doc, browserRow, 'div', 'account-identity-info');
    append(doc, session, 'h3').textContent = 'This browser';
    if (state.errors.session) renderError(doc, session, 'session', state.errors.session);
    else if (browser) {
      const email = append(doc, session, 'span');
      email.setAttribute(ACCOUNT_BINDING_SESSION_ATTR, '');
      email.textContent = 'Signed in as ' + browser.email;
    } else {
      note(session, owner
        ? 'Sign in at recued.com, then refresh status here.'
        : 'You can use Recued without a recued.com account.');
    }
    if (browser && opts.runSignOut) {
      const signingOut = state.action === 'signing-out';
      button(browserRow, ACCOUNT_BINDING_SIGNOUT_ATTR, 'sign-out', signingOut ? 'Signing out…' : 'Sign out',
        () => signOutFlow(true), signingOut);
    }
    renderFeedback(browserRow, 'browser');

    const row = append(doc, card, 'div', 'account-row');
    const identity = append(doc, row, 'div', 'account-identity-info');
    const head = append(doc, identity, 'div', 'account-heading');
    append(doc, head, 'h3').textContent = 'Server owner';
    const chip = append(doc, head, 'span', 'account-status');
    chip.setAttribute(ACCOUNT_BINDING_STATUS_CHIP_ATTR, viewState());
    chip.textContent = state.errors.bindingStatus ? 'Unknown' : !owner ? 'Not connected'
      : otherOwner() ? 'On another account' : disconnected(state.proStatus) ? 'Reconnect needed' : 'Connected';
    if (owner && !otherOwner() && !disconnected(state.proStatus)) chip.setAttribute('data-tone', 'active');
    if (state.errors.bindingStatus) renderError(doc, identity, 'bindingStatus', state.errors.bindingStatus);
    if (owner) {
      const summary = append(doc, identity, 'span');
      summary.setAttribute(ACCOUNT_BINDING_SUMMARY_ATTR, '');
      summary.textContent = owner.publisher_handle ? '@' + owner.publisher_handle : owner.account_id;
      button(row, ACCOUNT_BINDING_UNBIND_ATTR, 'unlink', 'Disconnect', () => openReview({ kind: 'disconnect' }));

      const details = append(doc, row, 'details', 'account-details');
      details.open = detailsOpen;
      details.addEventListener('toggle', () => {
        if (details.isConnected) detailsOpen = details.open;
      });
      append(doc, details, 'summary').textContent = 'Connection details';
      renderLabelValue(doc, details, 'Account', accountLabel(owner));
      renderLabelValue(doc, details, 'Connected on', formatTimestamp(owner.bound_at));
      if (owner.rebound_at !== undefined) renderLabelValue(doc, details, 'Reconnected on', formatTimestamp(owner.rebound_at));
      if (owner.credential_expires_at !== undefined) {
        renderLabelValue(doc, details, 'Key expires', formatTimestamp(owner.credential_expires_at));
      }
      renderLabelValue(doc, details, 'Server fingerprint', owner.server_fingerprint);
      if (canReconnect() && !disconnected(state.proStatus) && review?.kind !== 'reconnect') renderReconnect(details);
      if (otherOwner() && browser && review?.kind !== 'move') {
        const warning = note(row, `Moving the server to ${browser.email} removes it from the current account.`);
        warning.setAttribute(ACCOUNT_BINDING_OTHER_ACCOUNT_ATTR, '');
      }
    } else if (!state.errors.bindingStatus) {
      note(identity, 'Connecting can move your account’s public address here from another server.');
    }

    if (!review) renderFeedback(row, 'server');
    if (review?.kind !== 'move' && (state.bindingStatus?.status === 'unbound' || (otherOwner() && browser))) {
      const connecting = state.action === 'connecting';
      button(row, ACCOUNT_BINDING_CONNECT_ATTR, 'link', connecting ? 'Connecting…'
        : owner && browser ? `Move server to ${browser.email}` : 'Connect your recued.com account',
        () => startConnect(true), connecting, 'primary');
    }
    if (review?.kind === 'move' || review?.kind === 'disconnect') renderReview(row, review);
  };

  const renderReconnect = (parent: HTMLElement): void => {
    button(parent, RECONNECT_ATTR, 'link', 'Reconnect server',
      () => openReview({ kind: 'reconnect', hostname: state.proStatus?.ddns_hostname }));
  };

  const renderProItem = (parent: HTMLElement, key: 'ddns' | 'acme', item: ProConvenienceItem, name?: string): void => {
    const row = append(doc, parent, 'div', 'account-service');
    row.setAttribute(ACCOUNT_BINDING_PRO_ITEM_ATTR, key);
    append(doc, row, 'span', 'account-service-label').textContent = itemLabel(key);
    const chip = append(doc, row, 'span', 'account-status');
    const expired = item.detail === 'cert_expired';
    chip.textContent = expired ? 'Certificate expired' : itemStateLabel(item.state);
    if (item.state === 'active' || item.state === 'error') chip.setAttribute('data-tone', item.state);
    const value = append(doc, row, 'div', 'account-service-value');
    if (name) append(doc, value, 'strong').textContent = name;
    if (item.expires_at !== undefined) {
      note(value, (expired ? 'Expired ' : 'Expires ') + formatTimestamp(item.expires_at));
    }
    if (item.detail && !expired && item.detail !== 'not_reachable'
      && item.detail !== 'handle_on_another_server' && item.detail !== 'free_account'
      && item.detail !== 'no_binding' && !disconnected(state.proStatus)) {
      const detail = proDetailCopy(item.detail);
      if (detail) note(value, detail);
    }
  };

  const renderPublicAccess = (): void => {
    const card = append(doc, root, 'section', 'account-card account-public');
    const header = append(doc, card, 'div', 'account-heading');
    append(doc, header, 'h3').textContent = 'Public access';
    renderRefresh(header);
    const pro = state.proStatus;
    if (state.errors.proStatus) renderError(doc, card, 'proStatus', state.errors.proStatus);
    if (!pro) {
      if (!state.errors.proStatus) note(card, 'Refresh status to check the server owner and public address.');
      renderFeedback(card, 'public');
      return;
    }
    const { ddns, acme } = pro.items;
    const elsewhere = publicName();
    if (disconnected(pro)) {
      note(card, 'recued.com no longer recognizes this server. Sign in as the owner and reconnect it.');
      if (canReconnect() && review?.kind !== 'reconnect') renderReconnect(card);
    } else if (pro.entitlement === 'unavailable' || pro.entitlement === 'pending') {
      note(card, 'The plan and public address could not be verified. Refresh status to try again.');
    } else if (pro.entitlement === 'unbound') {
      note(card, 'Connect an account to check its public address and HTTPS certificate.');
    } else if (pro.entitlement === 'not_entitled') {
      note(card, 'On the Free plan, you can set up your own domain and HTTPS certificate in Server settings.');
    } else {
      const services = append(doc, card, 'div', 'account-services');
      renderProItem(services, 'ddns', ddns, pro.ddns_hostname);
      renderProItem(services, 'acme', acme);
      if (ddns.state === 'awaiting-reachability' || acme.state === 'awaiting-reachability') {
        note(card, 'Check that this server can be reached from the internet, then refresh status.');
      } else if (acme.detail === 'cert_expired') {
        note(card, 'Open Server settings to check certificate renewal.');
      }
      if (ddns.state === 'inactive-elsewhere' && review?.kind !== 'public') {
        const actionable = elsewhere && user();
        const warning = note(card, actionable
          ? `Only one server can use ${elsewhere} at a time. Moving it here takes it off your other server.`
          : elsewhere ? 'Only one server can use this address at a time. Sign in as the server owner to move it here.'
            : 'Only one server can use this address at a time. Refresh status to confirm its name.');
        warning.setAttribute('id', ACCOUNT_BINDING_PUBLIC_SERVER_NOTE_ID);
        warning.setAttribute(ACCOUNT_BINDING_PUBLIC_SERVER_NOTE_ATTR, '');
        if (actionable) {
          button(card, ACCOUNT_BINDING_CONNECT_ATTR, 'link', 'Make this your public server',
            () => startConnect(true), false, 'primary');
        }
      }
    }
    if (review?.kind === 'public' || review?.kind === 'reconnect') renderReview(card, review);
    else renderFeedback(card, 'public');
  };

  const renderAccountExtras = (): void => {
    const pro = state.proStatus;
    if (!pro) return;
    const extras = append(doc, root, 'div', 'account-extras');
    const market = append(doc, extras, 'section', 'account-card');
    market.setAttribute(ACCOUNT_BINDING_FREE_CARD_ATTR, '');
    append(doc, market, 'h3').textContent = 'Marketplace';
    if (pro.publisher_handle) {
      const handle = append(doc, market, 'strong');
      handle.setAttribute(ACCOUNT_BINDING_FREE_HANDLE_ATTR, '');
      handle.textContent = '@' + pro.publisher_handle;
      note(market, 'Publishing Recipes and Packs is free on every plan.');
      dashboard(market, ACCOUNT_BINDING_PUBLISHING_LINK_ATTR, 'Manage in dashboard');
    } else {
      const claim = note(market, 'Choose a name to share Recipes and Packs for free.');
      claim.setAttribute(ACCOUNT_BINDING_FREE_CLAIM_ATTR, '');
      dashboard(market, ACCOUNT_BINDING_PUBLISHING_LINK_ATTR, 'Pick your name in the dashboard');
    }
    const plan = append(doc, extras, 'section', 'account-card');
    append(doc, plan, 'h3').textContent = 'Subscription';
    const lifecycle = append(doc, plan, 'strong');
    lifecycle.setAttribute(ACCOUNT_BINDING_PRO_LIFECYCLE_ATTR, '');
    lifecycle.textContent = lifecycleLabel(pro.entitlement);
    note(plan, 'Pro includes a public web address and an auto-renewing HTTPS certificate for $5.99/month.');
    dashboard(plan, ACCOUNT_BINDING_PRO_SUBSCRIBE_ATTR,
      pro.entitlement === 'entitled' ? 'Manage billing in dashboard'
        : pro.entitlement === 'not_entitled' || pro.entitlement === 'unbound' ? 'Subscribe in dashboard'
          : 'Check plan in dashboard');
  };

  function render(): void {
    if (disposed) return;
    root.setAttribute(ACCOUNT_BINDING_PANEL_STATE_ATTR, state.phase === 'loading' ? 'loading' : viewState());
    clearChildren(root);
    const head = append(doc, root, 'div', 'account-heading account-title');
    append(doc, head, 'h2').textContent = 'Account';
    dashboard(head, ACCOUNT_BINDING_DASHBOARD_LINK_ATTR, 'Open dashboard');
    if (state.phase === 'loading') {
      const loading = note(root, 'Loading account status…');
      loading.setAttribute(ACCOUNT_BINDING_LOADING_ATTR, '');
      loading.setAttribute('role', 'status');
      return;
    }
    renderIdentity();
    renderPublicAccess();
    renderAccountExtras();
  }

  const clearFeedback = (): void => {
    state.errors.action = null;
    state.actionMessage = null;
  };

  const openReview = (next: Review): void => {
    if (!canStart()) return;
    review = next;
    clearFeedback();
    feedbackAt = next.kind === 'disconnect' || next.kind === 'move' ? 'server' : 'public';
    render();
    focusControl(next.kind === 'disconnect' ? ACCOUNT_BINDING_CANCEL_UNBIND_ATTR
      : next.kind === 'move' ? ACCOUNT_BINDING_CANCEL_REBIND_ATTR : ACCOUNT_BINDING_CANCEL_PUBLIC_ATTR);
  };

  const cancelReview = (ownFocus: boolean): void => {
    if (!canStart() || !review) return;
    const { kind } = review;
    review = null;
    clearFeedback();
    if (kind === 'move' || kind === 'public') state.actionMessage = 'Nothing was moved.';
    render();
    if (ownFocus) focusControl(kind === 'disconnect' ? ACCOUNT_BINDING_UNBIND_ATTR
      : kind === 'reconnect' ? RECONNECT_ATTR : ACCOUNT_BINDING_CONNECT_ATTR);
  };

  const dismissReview = (): void => {
    // Invalidate pending handoffs as well. A late conflict must never open a
    // confirmation after leaving and returning to Account.
    navigation++;
    if (!review) return;
    review = null;
    clearFeedback();
    render();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.isComposing || !review || !canStart()) return;
    event.preventDefault();
    cancelReview(true);
  };
  root.addEventListener('keydown', onKeyDown as EventListener);

  const readStatus = async (): Promise<Reads> => {
    const [bindingRead, proRead] = await Promise.allSettled([
      opts.runBindingStatus(), opts.runProStatus(),
    ]);
    const bindingStatus = bindingRead.status === 'fulfilled' ? bindingRead.value : null;
    let proStatus = proRead.status === 'fulfilled' ? proRead.value : null;
    const errors: Reads['errors'] = {
      bindingStatus: bindingRead.status === 'rejected' ? readErrorMessage(bindingRead.reason, 'server') : null,
      proStatus: proRead.status === 'rejected' ? readErrorMessage(proRead.reason, 'server') : null,
      action: null, session: null,
    };
    // Never combine a previous owner's plan with a new binding after a race.
    const owner = bindingStatus?.binding;
    if (proStatus && bindingStatus && (bindingStatus.status === 'bound'
      ? !owner || proStatus.account_id !== owner.account_id || proStatus.entitlement === 'unbound'
        || (owner.publisher_handle && proStatus.publisher_handle && proStatus.publisher_handle !== owner.publisher_handle)
      : proStatus.entitlement !== 'unbound')) {
      proStatus = null;
      errors.proStatus = 'The server and plan details changed. Refresh status to check again.';
    }
    if (!bindingStatus) proStatus = null;

    // Only a confirmed binding warrants a background cloud request. Unbinding
    // the server leaves the last known browser session alone.
    let session = state.session;
    if (!disposed && opts.runReadSession && bindingStatus?.status === 'bound') {
      try {
        session = await opts.runReadSession();
      } catch (err) {
        errors.session = readErrorMessage(err, 'recued.com');
        session = null;
      }
    }
    return { bindingStatus, proStatus, session, errors };
  };

  const applyReads = (reads: Reads): void => {
    if (!sameBinding(binding(), reads.bindingStatus?.binding ?? null)) detailsOpen = false;
    review = null;
    state = { ...reads, phase: 'ready', action: 'idle', actionMessage: null };
  };

  const refresh = (ownFocus = false): Promise<void> => {
    if (disposed || state.action !== 'idle') return pendingLoad;
    feedbackAt = 'public';
    review = null;
    clearFeedback();
    state.action = 'refreshing';
    render();
    if (ownFocus) focusControl(ACCOUNT_BINDING_RETRY_ATTR, 'start');
    pendingLoad = readStatus().then((reads) => {
      if (disposed) return;
      const restore = ownFocus && hasFocus(ACCOUNT_BINDING_RETRY_ATTR);
      applyReads(reads);
      render();
      if (restore) focusControl(ACCOUNT_BINDING_RETRY_ATTR, 'start');
    });
    return pendingLoad;
  };

  const begin = (action: AccountBindingActionPhase, attr: string, ownFocus: boolean): void => {
    state.action = action;
    clearFeedback();
    render();
    if (ownFocus) focusControl(attr);
  };

  const finish = (attr: string, ownFocus: boolean, destination = attr): void => {
    if (disposed) return;
    const restore = ownFocus && hasFocus(attr);
    state.action = 'idle';
    render();
    if (restore) {
      const next = root.querySelector?.(`[${destination}]`) ? destination : ACCOUNT_BINDING_RETRY_ATTR;
      // Keep the result and the two service states in view together. Replacing
      // a long confirmation can otherwise leave just the Refresh button visible.
      focusControl(next, next === ACCOUNT_BINDING_RETRY_ATTR && feedbackAt === 'public' ? 'start' : 'nearest');
    }
  };

  const changed = async (attr: string, ownFocus: boolean): Promise<void> => {
    const reads = await readStatus();
    if (disposed) return;
    applyReads(reads);
    state.errors.action = 'Account details changed or could not be verified. Review the current status and try again.';
    finish(attr, ownFocus, ACCOUNT_BINDING_RETRY_ATTR);
  };

  const connectFlow = async (
    current: Exclude<Review, { kind: 'disconnect' }> | null,
    ownFocus: boolean,
  ): Promise<void> => {
    if (!canStart() || !state.bindingStatus || review !== current) return;
    const move = current?.kind === 'move';
    const publicChange = current?.kind === 'public' || current?.kind === 'reconnect';
    const attr = move ? ACCOUNT_BINDING_CONFIRM_REBIND_ATTR
      : publicChange ? ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR : ACCOUNT_BINDING_CONNECT_ATTR;
    const expectedOwner = binding();
    const expectedUser = move ? current.conflict.incoming.account_id : user()?.id;
    const started = navigation;
    feedbackAt = publicChange ? 'public' : 'server';
    begin(current ? 'confirming' : 'connecting', attr, ownFocus);
    try {
      // The owner's Connect press is the one place we look up a browser
      // session for an unbound server. Never confirm a move for a new login.
      if (opts.runReadSession) {
        const session = await opts.runReadSession();
        if (disposed) return;
        state.session = session;
        if (expectedUser && signedIn(session)?.id !== expectedUser) {
          return await changed(attr, ownFocus);
        }
        if (!signedIn(session)) throw new Error('Sign in at recued.com, then try again.');
      }
      if (publicChange) {
        const latest = await opts.runProStatus();
        if (disposed) return;
        if (latest.account_id !== expectedOwner?.account_id || latest.ddns_hostname !== current.hostname
          || latest.publisher_handle !== state.proStatus?.publisher_handle
          || latest.entitlement !== state.proStatus?.entitlement
          || latest.items.ddns.state !== state.proStatus.items.ddns.state
          || disconnected(latest) !== disconnected(state.proStatus)) {
          return await changed(attr, ownFocus);
        }
      }
      if (navigation !== started) return finish(attr, false);
      const token = await opts.mintBindingToken();
      if (disposed) return;
      if (navigation !== started) return finish(attr, false);
      if (expectedOwner || move) {
        const latest = await opts.runBindingStatus();
        if (disposed) return;
        if (latest.status !== state.bindingStatus.status || !sameBinding(expectedOwner, latest.binding)
          || (move && expectedOwner && (current.conflict.current_owner.account_id !== expectedOwner.account_id
            || current.conflict.current_owner.server_fingerprint !== expectedOwner.server_fingerprint))) {
          return await changed(attr, ownFocus);
        }
      }
      if (navigation !== started) return finish(attr, false);
      const result = await opts.runBind({
        binding_token: token.binding_token,
        ...(move ? { confirm_rebind: true } : {}),
      });
      if (disposed) return;
      if (result.outcome === 'conflict') {
        if (started !== navigation) return finish(attr, false);
        if ((user() && result.incoming.account_id !== user()?.id)
          || (expectedOwner && (result.current_owner.account_id !== expectedOwner.account_id
            || result.current_owner.server_fingerprint !== expectedOwner.server_fingerprint))) {
          return await changed(attr, ownFocus);
        }
        const restore = ownFocus && hasFocus(attr);
        state.action = 'idle';
        review = { kind: 'move', conflict: result };
        feedbackAt = 'server';
        render();
        if (restore) focusControl(ACCOUNT_BINDING_CANCEL_REBIND_ATTR);
        return;
      }
      const reads = await readStatus();
      if (disposed) return;
      applyReads(reads);
      if (binding()?.account_id !== result.binding.account_id
        || binding()?.server_fingerprint !== result.binding.server_fingerprint) {
        state.errors.action = 'The server connection could not be confirmed. Refresh status to check again.';
      } else if (disconnected(state.proStatus)) {
        state.errors.action = 'recued.com still reports this server as disconnected. Refresh status to check again.';
      } else if (current?.kind === 'public') {
        state.actionMessage = publicResult(current.hostname, state.proStatus);
      } else {
        state.actionMessage = result.outcome === 'rebound'
          ? 'Your server now belongs to this recued.com account.'
          : 'Your server is hooked up to this recued.com account.';
      }
      finish(attr, ownFocus, ACCOUNT_BINDING_RETRY_ATTR);
    } catch (err) {
      state.errors.action = bindErrorMessage(err);
      finish(attr, ownFocus);
    }
  };

  const startConnect = async (ownFocus: boolean): Promise<void> => {
    if (!canStart() || !state.bindingStatus) return;
    const hostname = publicName();
    if (hostname && user()) {
      openReview({ kind: 'public', hostname });
      return;
    }
    if (binding() && !otherOwner()) return;
    review = null;
    await connectFlow(null, ownFocus);
  };

  const unbindFlow = async (ownFocus = false): Promise<void> => {
    const expected = binding();
    if (!canStart() || !expected) return;
    const started = navigation;
    const attr = ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR;
    feedbackAt = 'server';
    begin('unbinding', attr, ownFocus);
    try {
      // A different login invalidates the wording of an open Disconnect
      // review too. Local-only recovery still works when no session is known.
      if (review?.kind === 'disconnect' && user() && opts.runReadSession) {
        const session = await opts.runReadSession().catch(() => null);
        if (disposed) return;
        if (signedIn(session)?.id !== user()?.id) return await changed(attr, ownFocus);
      }
      const latest = await opts.runBindingStatus();
      if (disposed) return;
      if (started !== navigation) return finish(attr, false);
      if (latest.status !== 'bound' || !sameBinding(expected, latest.binding)) return await changed(attr, ownFocus);
      const result = await opts.runUnbind();
      if (disposed) return;
      const reads = await readStatus();
      if (disposed) return;
      applyReads(reads);
      state.actionMessage = unbindMessage(result);
      finish(attr, ownFocus, ACCOUNT_BINDING_CONNECT_ATTR);
    } catch (err) {
      state.errors.action = errMessage(err);
      finish(attr, ownFocus);
    }
  };

  const signOutFlow = async (ownFocus = false): Promise<void> => {
    if (!canStart() || !opts.runSignOut || !user()) return;
    const attr = ACCOUNT_BINDING_SIGNOUT_ATTR;
    review = null;
    feedbackAt = 'browser';
    begin('signing-out', attr, ownFocus);
    try {
      await opts.runSignOut();
      if (disposed) return;
      // Clear the browser session even if the following status read fails.
      state.session = null;
      const reads = await readStatus();
      if (disposed) return;
      applyReads(reads);
      state.actionMessage = 'Signed out of recued.com in this browser. Your server is still paired.';
      finish(attr, ownFocus, ACCOUNT_BINDING_DASHBOARD_LINK_ATTR);
    } catch (err) {
      state.errors.action = errMessage(err);
      finish(attr, ownFocus);
    }
  };

  void refresh();
  return {
    getState: () => ({ ...state, errors: { ...state.errors }, conflict: review?.kind === 'move' ? review.conflict : null }),
    viewState,
    hasInFlightWork,
    refresh: () => refresh(),
    whenLoaded: () => pendingLoad,
    connect: () => startConnect(false),
    confirmRebind: () => review?.kind === 'move' ? connectFlow(review, false) : Promise.resolve(),
    cancelRebind: () => {
      if (review?.kind === 'move') cancelReview(false);
    },
    dismissReview,
    unbind: () => unbindFlow(),
    signOut: () => signOutFlow(),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      root.removeEventListener('keydown', onKeyDown as EventListener);
      root.remove();
    },
  };
};

export { ACCOUNT_BINDING_PANEL_STYLES } from './account-workspace-styles.js';
