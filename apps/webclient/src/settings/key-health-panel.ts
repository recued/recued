/** R26.4 Delta 3 (D-148 § A.11 / § P7) — Settings → Server → Key Health
 *  page.
 *
 *  The operator-facing Rotation Center. Renders one card per key class
 *  from the `key.health` view (full per-class `KeyHealthBundle` + the
 *  per-class `availability` map), and drives `key.rotate` for the
 *  reachable actions. The webclient never runs rotations itself — the
 *  server is the authority; this module renders + dispatches.
 *
 *  ── What actually rotates on a self-host realm ──────────────────────
 *
 *  The `availability` map (server-computed from which engine hooks are
 *  wired) drives each card's action:
 *    - `available`         — inline action(s). On self-host this is
 *      `server_identity_key`: "Rotate now" (`server_identity_rotate`) +
 *      "Mark compromised" (`mark_compromised`, cascades the rotation).
 *    - `managed_elsewhere` — no inline action; a pointer to the surface
 *      that owns it (`tls_private_key` → the TLS cert panel;
 *      `webclient_token` → Settings → Devices).
 *    - `unavailable`       — inventory only. Rotation is unavailable on this
 *      server (e.g. Master DEK / publisher identity / webhook secrets —
 *      the engine would return `key_not_loaded`).
 *
 *  ── The de-pair flow (READ before touching) ─────────────────────────
 *
 *  `server_identity_rotate` (and `mark_compromised` on
 *  `server_identity_key`, which cascades into it) revokes EVERY paired
 *  client's bearer — INCLUDING the one driving this panel. From the
 *  caller's POV the rpc either (a) resolves `{ ok: true }` and the WS
 *  drops a tick later, or (b) rejects with a transport-family
 *  `RpcError.code` when the socket closes first. BOTH mean "rotated —
 *  re-pair now"; only a NON-transport rejection (or `{ ok: false }`) is
 *  a real failure. Mirrors `archive-backup-panel.ts`'s `isTransportDrop-
 *  Error` (the same substrate behaviour). See memory
 *  `reference_webclient_restart_rpc_ws_drop`.
 *
 *  ── State machine ──────────────────────────────────────────────────
 *
 *      loading ── load ok ──▶ idle           (cards rendered)
 *      loading ── load threw ──▶ load_error
 *      load_error ── Retry ──▶ loading
 *      idle ── click action ──▶ confirm      (pendingAction set)
 *      confirm ── Cancel ──▶ idle
 *      confirm ── Yes ──▶ busy
 *      busy ── ok ──▶ done                    (re-pair variant if de-pairing)
 *      busy ── !ok / threw ──▶ error
 *      busy ── de-pair + transport drop ──▶ done (re-pair variant)
 *      done ── Close ──▶ loading              (re-fetch so banners refresh)
 *      error ── Back ──▶ idle (reload first after a leak report)
 *
 *  ── D-212 §7.10: the keyfile posture rides along ────────────────────
 *
 *  This page answers "how are my keys protected", so it is where the
 *  keyfile's own protection belongs — the keyfile is what the server
 *  unwraps its vault key from at boot, i.e. the thing that guards every
 *  class listed below it. It renders FIRST for that reason, from a
 *  separate `system.status` read.
 *
 *  ⚠ That read is deliberately NOT part of the page's load contract. A
 *  `system.status` failure leaves the key inventory rendered and shows the
 *  posture card in its own "couldn't read" state; only `key.health` can put
 *  the page in `load_error`. Two independent reads, two independent
 *  failures — folding them would let a missing posture hide the inventory.
 *
 *  Spec: D-148 § A.11 (Key Health + Rotation Center);
 *  D-212 § 7.10 (standing posture surface). */

import {
  ROTATION_OP_KEY_CLASS,
  type KeyClass,
  type KeyHealthEntry,
  type KeyHealthView,
  type KeyRotateRequest,
  type RotationAvailability,
  type RotationErrorCode,
  type RotationResult,
  type ServerSystemStatus,
} from '@recued/contracts';
import { formatClientDateTime, renderActionLabel, type IconName } from '@recued/ui-shared';

import {
  describeKeyfilePosture,
  type KeyfilePostureInput,
} from './keyfile-posture.js';
import { ROTATION_COPY, ROTATION_ERROR_COPY } from './rotation-center.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { KEY_HEALTH_WORKSPACE_STYLES } from './key-health-workspace-styles.js';

// ════════════════════════════════════════════════════════════════
// Element ids — stable for DOM tests + host introspection
// ════════════════════════════════════════════════════════════════

export const KEY_HEALTH_PANEL_ATTR = 'data-recued-key-health-panel';
export const KEY_HEALTH_PANEL_STATE_ATTR = 'data-recued-key-health-panel-state';
export const KEY_HEALTH_CARD_ATTR = 'data-recued-key-health-card';
export const KEY_HEALTH_CARD_CLASS_ATTR = 'data-recued-key-health-card-class';
export const KEY_HEALTH_ROTATE_BTN_ATTR = 'data-recued-key-health-rotate';
export const KEY_HEALTH_COMPROMISE_BTN_ATTR = 'data-recued-key-health-compromise';
export const KEY_HEALTH_CONFIRM_BTN_ATTR = 'data-recued-key-health-confirm';
export const KEY_HEALTH_CANCEL_BTN_ATTR = 'data-recued-key-health-cancel';
export const KEY_HEALTH_CLOSE_BTN_ATTR = 'data-recued-key-health-close';
export const KEY_HEALTH_BACK_BTN_ATTR = 'data-recued-key-health-back';
export const KEY_HEALTH_RETRY_BTN_ATTR = 'data-recued-key-health-retry';
export const KEY_HEALTH_STATUS_ATTR = 'data-recued-key-health-status';
export const KEY_HEALTH_COMPROMISE_BANNER_ATTR = 'data-recued-key-health-compromise-banner';
export const KEY_HEALTH_ERROR_CODE_ATTR = 'data-recued-key-health-error-code';
/** D-212 §7.10 — the keyfile posture card + its parts. The tone attribute
 *  is the machine-readable posture: `sealed` / `unsealed` / `unreported` /
 *  `unreadable`, never collapsed to two. */
export const KEYFILE_POSTURE_CARD_ATTR = 'data-recued-keyfile-posture';
export const KEYFILE_POSTURE_TONE_ATTR = 'data-recued-keyfile-posture-tone';
export const KEYFILE_POSTURE_CONSEQUENCE_ATTR = 'data-recued-keyfile-posture-consequence';
export const KEYFILE_POSTURE_REMEDIATION_ATTR = 'data-recued-keyfile-posture-remediation';

// ════════════════════════════════════════════════════════════════
// Per-class copy
// ════════════════════════════════════════════════════════════════

/** Display label + one-line description per key class. The owner asked
 *  every class — reachable or not — to carry a brief explanation of what
 *  it is, so the page reads as a complete inventory rather than just the
 *  handful that rotate here. */
const KEY_CLASS_INFO: Record<KeyClass, { label: string; description: string }> = {
  server_identity_key: {
    label: 'Server identity key',
    description: 'Identifies your server to devices.',
  },
  tls_private_key: {
    label: 'TLS certificate key',
    description: 'Secures HTTPS connections. A new key requires a new certificate.',
  },
  master_dek: {
    label: 'Master encryption key',
    description: 'Protects stored data and the keys derived from it.',
  },
  sub_dek: {
    label: 'Derived encryption keys',
    description: 'These change whenever you replace the master encryption key.',
  },
  publisher_identity_key: {
    label: 'Publisher identity key',
    description: 'Signs the Recipes you publish in the Marketplace.',
  },
  webclient_token: {
    label: 'Client tokens',
    description: 'Each paired device uses its own token to sign in.',
  },
  webhook_secret: {
    label: 'Webhook secrets',
    description: 'Verify which service sent an incoming webhook.',
  },
};

/** Stable order within each group. */
const KEY_HEALTH_DISPLAY_ORDER: ReadonlyArray<KeyClass> = [
  'server_identity_key',
  'tls_private_key',
  'webclient_token',
  'master_dek',
  'sub_dek',
  'publisher_identity_key',
  'webhook_secret',
];

const GROUPS: ReadonlyArray<[RotationAvailability, string]> = [
  ['available', 'Manage here'],
  ['managed_elsewhere', 'Managed elsewhere'],
  ['unavailable', 'Replacement unavailable here'],
];

const STATUS_LABELS: Record<KeyHealthEntry['status'], string> = {
  healthy: 'No alerts reported',
  warning: 'Needs attention',
  overdue: 'Rotation overdue',
};

// key.health can overlay a recorded leak on the default healthy status.
// Display one assessment, keeping independent expiry and rotation dates.
const keyStatus = (entry: KeyHealthEntry | undefined) => {
  if (!entry) return { kind: 'unknown', label: 'Status unavailable' };
  if (entry.compromise_alert) return { kind: 'reported', label: 'Possible leak reported' };
  if (entry.expiry_warning && entry.status !== 'overdue') return { kind: 'warning', label: 'Expiry warning' };
  return { kind: entry.status, label: STATUS_LABELS[entry.status] };
};

interface KeyDestination {
  href: string;
  label: string;
  reveal(): boolean;
}

/** The no-selector rotate op for each class that exposes a "Rotate now"
 *  button. `tls_private_key` / `webclient_token` are managed elsewhere;
 *  `webhook_secret` needs a per-vendor selector (and is unavailable on
 *  self-host anyway), so neither appears here. */
/** The rotate ops that need NOTHING beyond `op`, derived rather than listed: an
 *  op belongs here exactly when `{ op }` alone is a valid `KeyRotateRequest`.
 *
 *  ⛔ WHY IT IS DERIVED. `KeyRotateRequest` is a discriminated union and two of
 *  its members carry required arguments (`webhook_secret_rotate` needs `vendor`,
 *  `mark_compromised` needs `key_class`). This map used to be typed with the FULL
 *  op union and the button built `{ op } as KeyRotateRequest`, so adding
 *  `webhook_secret_rotate` here would have shipped a rotate request with no
 *  vendor — silently, because the cast answered for the missing field. Now it is
 *  a compile error at the map. */
type ArgFreeRotateOp = {
  [O in KeyRotateRequest['op']]: { op: O } extends KeyRotateRequest ? O : never;
}[KeyRotateRequest['op']];

const ROTATE_OP_FOR_CLASS: Partial<Record<KeyClass, ArgFreeRotateOp>> = {
  master_dek: 'master_dek_rotate',
  server_identity_key: 'server_identity_rotate',
  publisher_identity_key: 'publisher_identity_rotate',
};

const COPY = {
  intro_heading: 'Key Health',
  loading: 'Loading key health…',
  load_error_heading: 'Recued could not load your keys.',
  busy: 'Rotating…',
  unavailable_note: 'Replacement is unavailable here. Review this key on the server.',
  depair_warning:
    'You will be signed out of this browser. Every device will have to pair again using the server terminal and your 24 words.',
  depair_done_heading: 'Your server has a new identity key.',
  depair_done_body:
    'Every device, including this one, has to pair again using the terminal and your 24 words. This browser is no longer trusted.',
} as const;

// ════════════════════════════════════════════════════════════════
// Options + handle
// ════════════════════════════════════════════════════════════════

export type KeyHealthPanelState =
  | 'loading'
  | 'idle'
  | 'load_error'
  | 'confirm'
  | 'busy'
  | 'done'
  | 'error';

/** `key.health` rpc caller seam — resolves the per-class view. */
export type KeyHealthLoader = () => Promise<KeyHealthView>;

/** `key.rotate` rpc caller seam — resolves the substrate's full
 *  `RotationResult` (success or failure) verbatim. A thrown error
 *  surfaces as an `error` state, EXCEPT a transport-family drop on a
 *  de-pairing op (which means the rotation committed + de-paired us). */
export type KeyRotateCaller = (req: KeyRotateRequest) => Promise<RotationResult>;

/** D-212 §7.10 — `system.status` rpc caller seam. Resolves the whole
 *  snapshot rather than just `keyfile_sealing`: the rpc returns one status
 *  object, and a seam narrowed to a single field would have to be widened
 *  (and every caller rewritten) the moment this page shows a second one. */
export type SystemStatusLoader = () => Promise<ServerSystemStatus>;

export interface MountKeyHealthPanelOptions {
  host: HTMLElement;
  document?: Document;
  /** `key.health` rpc caller (loads on mount + after each rotation). */
  loadHealth: KeyHealthLoader;
  /** `key.rotate` rpc caller. */
  runRotate: KeyRotateCaller;
  /** Only offer routes actually mounted by this host. */
  destinations?: Partial<Record<'tls_private_key' | 'webclient_token', KeyDestination>>;
  /** D-212 §7.10 — `system.status` rpc caller. Optional: absent → the
   *  keyfile posture card is not rendered at all.
   *
   *  ⚠ Absent must mean ABSENT, not "assume sealed" and not "assume
   *  unsealed" — a host that cannot read the posture has nothing to say
   *  about it, and saying nothing is the only honest option. Wiring the
   *  caller is what opts a host into making the claim. */
  loadSystemStatus?: SystemStatusLoader;
  /** `Date.now`-compatible clock for the "last rotated" copy. Defaults
   *  to `Date.now`. */
  now?: () => number;
  /** Best-effort hook after a successful (non-de-pairing) rotation lands
   *  in `done`. A throw is swallowed. */
  onRotated?: (result: Extract<RotationResult, { ok: true }>) => void;
}

export interface KeyHealthPanelMount {
  getState(): KeyHealthPanelState;
  /** Resolves once the initial `key.health` load settles (ok or error). */
  whenReady(): Promise<void>;
  dispose(): void;
  /** Test-only: click a class's "Rotate now" button. */
  clickRotate(key_class: KeyClass): void;
  /** Test-only: click a class's "Mark compromised" button. */
  clickCompromise(key_class: KeyClass): void;
  /** Test-only: drive the confirm → busy → (done | error) transition. */
  clickConfirm(): Promise<void>;
  /** Test-only: drive cancel from `confirm`. */
  clickCancel(): void;
  /** Test-only: drive the done → loading close path. */
  clickClose(): Promise<void>;
  /** Test-only: drive the error → idle back path. */
  clickBack(): void;
  /** Test-only: drive the load_error → loading retry path. */
  clickRetry(): Promise<void>;
}

// ════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════

const errorCodeOf = (err: unknown): string | null => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
};

const messageOf = (err: unknown): string =>
  humanizeRpcError(err);

/** The closed set of transport-family `RpcError.code`s the webclient's
 *  `rpc-conn` rejects with when the socket closes mid-call. On a
 *  de-pairing rotation these mean "committed — re-pair", not a failure.
 *  Mirrors `archive-backup-panel.ts`'s `isTransportDropError`. */
const isTransportDropError = (err: unknown): boolean => {
  const code = errorCodeOf(err);
  return (
    code === 'transport' ||
    code === 'transport_disposed' ||
    code === 'timeout' ||
    code === 'webclient_reauth_required'
  );
};

const isErrorCode = (value: string): value is RotationErrorCode =>
  Object.prototype.hasOwnProperty.call(ROTATION_ERROR_COPY, value);

const remediationFor = (code: string | null, fallback: string): string => {
  if (code !== null && isErrorCode(code)) return ROTATION_ERROR_COPY[code];
  return fallback;
};

/** A dispatch that revokes the caller's own bearer: a plain server-
 *  identity rotation, or marking `server_identity_key` compromised
 *  (which cascades into the identity rotation). */
const dePairs = (req: KeyRotateRequest): boolean =>
  req.op === 'server_identity_rotate' ||
  (req.op === 'mark_compromised' && req.key_class === 'server_identity_key');

const formatRotatedAt = (rotated_at: number): string => {
  if (!Number.isFinite(rotated_at)) return 'unknown';
  return formatClientDateTime(rotated_at, { invalidText: 'unknown' });
};

const focusIfSupported = (element: unknown): void => {
  const focus = (element as { focus?: unknown } | null)?.focus;
  if (typeof focus === 'function') focus.call(element);
};

/** Short label for a dependent/cascade key class in the done summary. */
const labelForKeyClass = (key_class: KeyClass): string =>
  KEY_CLASS_INFO[key_class]?.label ?? key_class;

// ════════════════════════════════════════════════════════════════
// Mount
// ════════════════════════════════════════════════════════════════

export const mountKeyHealthPanel = (
  opts: MountKeyHealthPanelOptions,
): KeyHealthPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountKeyHealthPanel: no document available — pass `opts.document` for non-browser environments',
    );
  }

  // ── State ──────────────────────────────────────────────────────────
  let state: KeyHealthPanelState = 'loading';
  let disposed = false;
  let view: KeyHealthView | null = null;
  let pendingAction: KeyRotateRequest | null = null;
  let lastSuccess: Extract<RotationResult, { ok: true }> | null = null;
  let lastDepaired = false;
  let lastErrorCode: RotationErrorCode | null = null;
  let lastErrorMessage = '';
  let loadErrorMessage = '';
  let pendingActionFocus: Readonly<{ attr: string; value: string }> | null = null;
  let readFocusTarget: HTMLElement | null = null;
  let postureList: HTMLElement | null = null;
  let postureCard: HTMLElement | null = null;
  let recoveryDetails: HTMLDetailsElement | null = null;
  // D-212 §7.10 — posture state, independent of the page state machine.
  // `null` here means "no seam wired" (render nothing); every other value
  // is something we can honestly show.
  let posture: KeyfilePostureInput | 'loading' | null =
    opts.loadSystemStatus === undefined ? null : 'loading';
  // Guards against a stale `system.status` answer landing after a newer
  // load started (Retry / Close both re-enter `runLoad`).
  let postureToken = 0;
  // Latch the in-flight load / rotate so the test seams can await them.
  let pendingLoadPromise: Promise<void> | null = null;
  let pendingRotatePromise: Promise<void> | null = null;

  // ── Wrapper ──────────────────────────────────────────────────────
  const wrapper = doc.createElement('div');
  wrapper.setAttribute(KEY_HEALTH_PANEL_ATTR, '');
  wrapper.setAttribute(KEY_HEALTH_PANEL_STATE_ATTR, state);
  wrapper.className = 'key-health-panel';
  opts.host.appendChild(wrapper);

  const transitionTo = (next: KeyHealthPanelState): void => {
    if (disposed) return;
    state = next;
    wrapper.setAttribute(KEY_HEALTH_PANEL_STATE_ATTR, state);
    render();
  };

  // ── Load ─────────────────────────────────────────────────────────

  /** D-212 §7.10 — the posture read. Never rejects: its failure is a card
   *  state, not a page state, so a `system.status` outage cannot take the
   *  key inventory down with it. */
  const runPostureLoad = async (): Promise<void> => {
    const load = opts.loadSystemStatus;
    if (load === undefined) return;
    const token = (postureToken += 1);
    posture = 'loading';
    recoveryDetails = null;
    try {
      const status = await load();
      if (disposed || token !== postureToken) return;
      posture = { kind: 'value', sealing: status.keyfile_sealing };
    } catch (err) {
      if (disposed || token !== postureToken) return;
      posture = { kind: 'unreadable', message: messageOf(err) };
    }
    // The read owns this card, not the inventory controls or a confirmation
    // the operator may have opened while it was pending.
    if (state === 'idle' && postureList !== null) {
      const card = renderKeyfilePostureCard();
      if (card !== null) {
        postureCard?.remove();
        postureList.insertBefore(card, postureList.firstChild);
        postureCard = card;
      }
    }
  };

  const runLoad = async (): Promise<void> => {
    if (disposed) return;
    transitionTo('loading');
    // Concurrent + un-awaited until the end: the inventory paints as soon
    // as `key.health` settles, and `whenReady()` still covers both reads so
    // a test never observes a half-loaded page.
    const posturePending = runPostureLoad();
    try {
      const result = await opts.loadHealth();
      if (disposed) return;
      view = result;
      loadErrorMessage = '';
      transitionTo('idle');
      pendingActionFocus = null;
    } catch (err) {
      if (disposed) return;
      loadErrorMessage = messageOf(err);
      transitionTo('load_error');
    } finally {
      await posturePending;
    }
  };

  // ── Rotate ───────────────────────────────────────────────────────
  const runRotate = async (req: KeyRotateRequest): Promise<void> => {
    if (disposed) return;
    transitionTo('busy');
    try {
      const result = await opts.runRotate(req);
      if (disposed) return;
      if (result.ok) {
        lastSuccess = result;
        lastDepaired = dePairs(req);
        lastErrorCode = null;
        lastErrorMessage = '';
        transitionTo('done');
        if (opts.onRotated && !lastDepaired) {
          try {
            opts.onRotated(result);
          } catch {
            /* telemetry sink is best-effort; never re-enter the panel */
          }
        }
        return;
      }
      lastSuccess = null;
      lastDepaired = false;
      lastErrorCode = result.error;
      lastErrorMessage = result.message ?? '';
      transitionTo('error');
    } catch (err) {
      if (disposed) return;
      // A de-pairing rotation that drops the socket committed server-side
      // — treat the transport drop as success + prompt re-pair (see the
      // header). Any other throw is a genuine failure.
      if (dePairs(req) && isTransportDropError(err)) {
        lastSuccess = null;
        lastDepaired = true;
        lastErrorCode = null;
        lastErrorMessage = '';
        transitionTo('done');
        return;
      }
      lastSuccess = null;
      lastDepaired = false;
      lastErrorCode = null;
      lastErrorMessage = messageOf(err);
      transitionTo('error');
    }
  };

  // ── Render ───────────────────────────────────────────────────────
  const clearChildren = (): void => {
    while (wrapper.firstChild) wrapper.removeChild(wrapper.firstChild);
  };

  const makeButton = (
    label: string,
    icon: IconName,
    attr: string,
    attrValue: string,
    variant: 'danger' | 'primary' | 'secondary',
    onClick: () => void,
    disabledFlag = false,
  ): HTMLButtonElement => {
    const btn = doc.createElement('button');
    btn.setAttribute(attr, attrValue);
    btn.type = 'button';
    btn.innerHTML = renderActionLabel(icon, label);
    btn.className = `rx-btn rx-btn-${variant} rx-btn-sm key-health-btn`;
    if (disabledFlag) btn.disabled = true;
    btn.addEventListener('click', () => {
      if (disposed || findBtn(attr, attrValue) !== btn) return;
      onClick();
    });
    return btn;
  };

  const renderCard = (key_class: KeyClass, availability: RotationAvailability): HTMLElement => {
    const info = KEY_CLASS_INFO[key_class];
    const entry = view?.key_health[key_class];
    const card = doc.createElement('div');
    card.setAttribute(KEY_HEALTH_CARD_ATTR, '');
    card.setAttribute(KEY_HEALTH_CARD_CLASS_ATTR, key_class);
    card.className = `key-health-card key-health-card-${availability}`;

    const title = doc.createElement('h4');
    title.className = 'key-health-card-title';
    title.textContent = info.label;
    card.appendChild(title);

    const meta = doc.createElement('div');
    meta.className = 'key-health-card-meta';
    const status = keyStatus(entry);
    const reported = status.kind === 'reported';
    const chip = doc.createElement('span');
    chip.setAttribute(KEY_HEALTH_STATUS_ATTR, status.kind);
    chip.className = `key-health-chip key-health-chip-${status.kind}`;
    chip.textContent = status.label;
    if (reported) {
      chip.setAttribute(KEY_HEALTH_COMPROMISE_BANNER_ATTR, '');
      chip.setAttribute('role', 'alert');
    }
    meta.appendChild(chip);
    if (reported && entry?.status === 'overdue') {
      const overdue = doc.createElement('span');
      overdue.textContent = STATUS_LABELS.overdue;
      meta.appendChild(overdue);
    }
    if (entry?.expiry_warning && status.kind !== 'warning') {
      const expiry = doc.createElement('span');
      expiry.textContent = 'Expiry warning';
      meta.appendChild(expiry);
    }
    if (entry?.last_rotated_at !== undefined) {
      const rotated = doc.createElement('span');
      rotated.className = 'key-health-card-rotated';
      rotated.textContent = `Last rotated ${formatRotatedAt(entry.last_rotated_at)}`;
      meta.appendChild(rotated);
    }
    card.appendChild(meta);

    const desc = doc.createElement('p');
    desc.className = 'key-health-card-desc';
    desc.textContent = info.description;
    card.appendChild(desc);

    const actions = doc.createElement('div');
    actions.className = 'key-health-card-actions';

    if (availability === 'available') {
      const rotateOp = ROTATE_OP_FOR_CLASS[key_class];
      if (rotateOp !== undefined) {
        const rotateButton = makeButton(
          'Replace key',
          'refresh',
          KEY_HEALTH_ROTATE_BTN_ATTR,
          key_class,
          'primary',
          () => {
            pendingActionFocus = {
              attr: KEY_HEALTH_ROTATE_BTN_ATTR,
              value: key_class,
            };
            pendingAction = { op: rotateOp };
            transitionTo('confirm');
          },
        );
        rotateButton.setAttribute('aria-label', `Replace key (${info.label})`);
        actions.appendChild(rotateButton);
      }
      if (!reported) {
        const compromiseButton = makeButton(
          'Report possible leak',
          'shield-alert',
          KEY_HEALTH_COMPROMISE_BTN_ATTR,
          key_class,
          'danger',
          () => {
            pendingActionFocus = {
              attr: KEY_HEALTH_COMPROMISE_BTN_ATTR,
              value: key_class,
            };
            pendingAction = { op: 'mark_compromised', key_class };
            transitionTo('confirm');
          },
        );
        compromiseButton.setAttribute(
          'aria-label',
          `Report possible leak (${info.label})`,
        );
        actions.appendChild(compromiseButton);
      }
    } else if (availability === 'managed_elsewhere') {
      const destination = key_class === 'tls_private_key' || key_class === 'webclient_token'
        ? opts.destinations?.[key_class] : undefined;
      if (destination) {
        const link = doc.createElement('a');
        link.className = 'key-health-link';
        link.setAttribute('href', destination.href);
        link.textContent = destination.label;
        link.addEventListener('click', event => {
          if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (disposed || state !== 'idle' || !wrapper.contains(link) || destination.reveal()) event.preventDefault();
        });
        actions.appendChild(link);
      } else {
        const note = doc.createElement('p');
        note.className = 'key-health-card-note';
        note.textContent = 'These controls are unavailable in this session.';
        actions.appendChild(note);
      }
    }
    if (reported && actions.children.length === 0) {
      const note = doc.createElement('p');
      note.className = 'key-health-card-note';
      note.textContent = COPY.unavailable_note;
      actions.appendChild(note);
    }
    if (actions.children.length > 0) card.appendChild(actions);
    return card;
  };

  /** D-212 §7.10 — the standing posture card. Returns null when no seam is
   *  wired (nothing to claim) or while the first read is still in flight
   *  (a posture that flickers through a default is a posture that lied for
   *  a frame). */
  const renderKeyfilePostureCard = (): HTMLElement | null => {
    if (posture === null || posture === 'loading') return null;
    const view_ = describeKeyfilePosture(posture);

    const card = doc.createElement('div');
    card.setAttribute(KEYFILE_POSTURE_CARD_ATTR, '');
    card.setAttribute(KEYFILE_POSTURE_TONE_ATTR, view_.tone);
    card.className = `key-health-card keyfile-posture-card keyfile-posture-card-${view_.tone}`;

    const title = doc.createElement('h4');
    title.className = 'key-health-card-title';
    title.textContent = 'Keyfile';
    const header = doc.createElement('div');
    header.className = 'keyfile-posture-header';
    header.appendChild(title);
    const chip = doc.createElement('span');
    chip.className = `keyfile-posture-chip keyfile-posture-chip-${view_.tone}`;
    chip.textContent = view_.status;
    header.appendChild(chip);
    card.appendChild(header);

    if (view_.consequence === null) {
      const detail = doc.createElement('p');
      detail.className = 'keyfile-posture-detail';
      detail.textContent = view_.detail;
      card.appendChild(detail);
    } else {
      const consequence = doc.createElement('p');
      consequence.setAttribute(KEYFILE_POSTURE_CONSEQUENCE_ATTR, '');
      consequence.setAttribute('role', 'alert');
      consequence.className = 'keyfile-posture-consequence';
      consequence.textContent = view_.consequence;
      card.appendChild(consequence);
    }

    if (view_.remediation !== null) {
      const remediation = doc.createElement('p');
      remediation.setAttribute(KEYFILE_POSTURE_REMEDIATION_ATTR, '');
      remediation.className = 'keyfile-posture-remediation';
      remediation.textContent = view_.remediation;
      const details = doc.createElement('details');
      details.open = recoveryDetails?.open ?? false;
      recoveryDetails = details;
      const summary = doc.createElement('summary');
      summary.textContent = 'How to seal the keyfile';
      details.appendChild(summary);
      details.appendChild(remediation);
      card.appendChild(details);
    }

    return card;
  };

  const renderLoading = (): void => {
    const status = doc.createElement('p');
    status.className = 'key-health-help';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');
    status.setAttribute('tabindex', '-1');
    status.textContent = COPY.loading;
    wrapper.appendChild(status);
    readFocusTarget = status;
  };

  const renderLoadError = (): void => {
    const heading = doc.createElement('h3');
    heading.className = 'key-health-title key-health-title-error';
    heading.textContent = COPY.load_error_heading;
    const hint = doc.createElement('p');
    hint.className = 'key-health-help';
    hint.setAttribute('role', 'alert');
    hint.textContent = loadErrorMessage || 'Check the server is connected, then try again.';
    const actions = doc.createElement('div');
    actions.className = 'key-health-actions';
    const retry = makeButton('Retry', 'refresh', KEY_HEALTH_RETRY_BTN_ATTR, '', 'primary', () => {
      pendingLoadPromise = runLoad();
    });
    retry.setAttribute('aria-label', 'Retry loading key health');
    actions.appendChild(retry);
    readFocusTarget = retry;
    wrapper.appendChild(heading);
    wrapper.appendChild(hint);
    wrapper.appendChild(actions);
  };

  const renderIdle = (): void => {
    const heading = doc.createElement('h3');
    heading.className = 'key-health-title';
    heading.textContent = COPY.intro_heading;
    heading.setAttribute('tabindex', '-1');
    readFocusTarget = heading;
    wrapper.appendChild(heading);

    // Keep the independent posture read anchored ahead of outstanding reports.
    // Every class appears once, with the actions the server actually allows.
    const overview = doc.createElement('div');
    overview.className = 'key-health-overview';
    postureList = overview;
    postureCard = renderKeyfilePostureCard();
    if (postureCard) overview.appendChild(postureCard);
    wrapper.appendChild(overview);
    const groups = new Map<RotationAvailability, HTMLElement>();
    for (const key of KEY_HEALTH_DISPLAY_ORDER) {
      const entry = view?.key_health[key];
      const availability = entry ? view?.availability[key] ?? 'unavailable' : 'unavailable';
      const card = renderCard(key, availability);
      if (entry?.compromise_alert) {
        overview.appendChild(card);
        continue;
      }
      let group = groups.get(availability);
      if (!group) {
        group = doc.createElement('div');
        group.className = 'key-health-list';
        groups.set(availability, group);
      }
      group.appendChild(card);
    }
    for (const [availability, label] of GROUPS) {
      const list = groups.get(availability);
      if (!list) continue;
      const title = doc.createElement('h3');
      title.className = 'key-health-group-title';
      title.textContent = label;
      wrapper.appendChild(title);
      wrapper.appendChild(list);
    }
  };

  const renderConfirm = (): void => {
    const action = pendingAction;
    if (action === null) {
      transitionTo('idle');
      return;
    }
    const copy = ROTATION_COPY[action.op];
    const report = action.op === 'mark_compromised';
    const key = report ? action.key_class : ROTATION_OP_KEY_CLASS[action.op];
    const name = key === 'tls_private_key' ? KEY_CLASS_INFO[key].label : KEY_CLASS_INFO[key].label.toLowerCase();
    const heading = doc.createElement('h3');
    heading.className = 'key-health-title';
    heading.textContent = report ? `Report a possible leak of the ${name}?` : copy.confirm_title;

    const body = doc.createElement('p');
    body.className = 'key-health-help key-health-help-confirm';
    body.setAttribute('role', 'alert');
    body.textContent = copy.confirm_body;
    let confirmLabel = `Replace ${name}`;
    if (report) {
      // Per-device and per-vendor rotations require an explicit selector.
      const manual = key === 'webclient_token' || key === 'webhook_secret';
      confirmLabel = manual ? 'Record leak report' : 'Report and replace';
      if (manual) {
        body.textContent = `Recued records the report. You must replace each affected ${key === 'webclient_token' ? 'device token' : 'webhook secret'} separately.`;
      } else {
        const op = key === 'sub_dek' ? 'master_dek_rotate' : ROTATE_OP_FOR_CLASS[key];
        if (op) body.textContent += ` ${ROTATION_COPY[op].confirm_body}`;
      }
    }
    wrapper.appendChild(heading);
    wrapper.appendChild(body);

    if (dePairs(action)) {
      const warn = doc.createElement('p');
      warn.className = 'key-health-help key-health-depair-warning';
      warn.setAttribute('role', 'alert');
      warn.textContent = COPY.depair_warning;
      wrapper.appendChild(warn);
    }

    const actions = doc.createElement('div');
    actions.className = 'key-health-actions';
    const cancelButton = makeButton(
      'Cancel',
      'close',
      KEY_HEALTH_CANCEL_BTN_ATTR,
      '',
      'secondary',
      () => {
        const focusTarget = pendingActionFocus;
        pendingAction = null;
        transitionTo('idle');
        if (focusTarget !== null) {
          focusIfSupported(findBtn(focusTarget.attr, focusTarget.value));
        }
        pendingActionFocus = null;
      },
    );
    actions.appendChild(cancelButton);
    actions.appendChild(
      makeButton(confirmLabel, report ? 'shield-alert' : 'refresh', KEY_HEALTH_CONFIRM_BTN_ATTR, '', 'danger', () => {
        pendingRotatePromise = runRotate(action);
      }),
    );
    wrapper.appendChild(actions);
    focusIfSupported(cancelButton);
  };

  const renderBusy = (): void => {
    const status = doc.createElement('p');
    status.className = 'key-health-help key-health-help-busy';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');
    status.setAttribute('tabindex', '-1');
    status.textContent = COPY.busy;
    wrapper.appendChild(status);
    readFocusTarget = status;
  };

  const renderDone = (): void => {
    const heading = doc.createElement('h3');
    heading.className = 'key-health-title key-health-title-done';
    const body = doc.createElement('p');
    body.className = 'key-health-help';

    if (lastDepaired) {
      heading.textContent = COPY.depair_done_heading;
      heading.setAttribute('tabindex', '-1');
      readFocusTarget = heading;
      body.textContent = COPY.depair_done_body;
      wrapper.appendChild(heading);
      wrapper.appendChild(body);
      // No Close button — the WS is gone; the reconnect funnel remounts
      // the pair form. The terminal message is the panel's last word.
      return;
    }

    const result = lastSuccess;
    heading.textContent = result ? ROTATION_COPY[result.op].success_title : 'Done.';
    body.textContent = 'Recued recorded this change in the audit log.';
    wrapper.appendChild(heading);
    wrapper.appendChild(body);

    if (result) {
      const list = doc.createElement('dl');
      list.className = 'key-health-result';
      const addRow = (label: string, value: string): void => {
        const dt = doc.createElement('dt');
        dt.className = 'key-health-result-label';
        dt.textContent = label;
        const dd = doc.createElement('dd');
        dd.className = 'key-health-result-value';
        dd.textContent = value;
        list.appendChild(dt);
        list.appendChild(dd);
      };
      if (result.new_fingerprint !== undefined) addRow('New fingerprint', result.new_fingerprint);
      if (result.reencrypted_blob_count !== undefined) {
        addRow('Re-encrypted blobs', String(result.reencrypted_blob_count));
      }
      if (result.dependents && result.dependents.length > 0) {
        addRow(
          'Dependents rotated',
          result.dependents
            .map((d) => `${labelForKeyClass(d.key_class)} (${d.affected_count})`)
            .join(', '),
        );
      }
      if (result.cascade_pending && result.cascade_pending.length > 0) {
        addRow(
          'Still needs a per-target rotation',
          result.cascade_pending.map((c) => labelForKeyClass(c.key_class)).join(', '),
        );
      }
      if (list.children.length > 0) wrapper.appendChild(list);
    }

    const actions = doc.createElement('div');
    actions.className = 'key-health-actions';
    const close = makeButton('Close', 'close', KEY_HEALTH_CLOSE_BTN_ATTR, '', 'secondary', () => {
      pendingAction = null;
      lastSuccess = null;
      pendingLoadPromise = runLoad();
    });
    actions.appendChild(close);
    readFocusTarget = close;
    wrapper.appendChild(actions);
  };

  const renderError = (): void => {
    const heading = doc.createElement('h3');
    heading.className = 'key-health-title key-health-title-error';
    const reporting = pendingAction?.op === 'mark_compromised';
    heading.textContent = reporting ? 'Check the leak report.' : 'Rotation failed.';
    const hint = doc.createElement('p');
    hint.className = 'key-health-help';
    hint.textContent = reporting && lastErrorCode !== 'compromise_already_recorded'
      ? 'The server may have saved the report. Go back to check the latest key status.'
      : remediationFor(lastErrorCode, lastErrorMessage || 'Check the server logs and try again.');

    const errBox = doc.createElement('p');
    errBox.setAttribute('role', 'alert');
    errBox.className = 'key-health-error';
    if (lastErrorCode !== null) {
      errBox.setAttribute(KEY_HEALTH_ERROR_CODE_ATTR, lastErrorCode);
      errBox.textContent = lastErrorMessage
        ? `${lastErrorCode}: ${lastErrorMessage}`
        : lastErrorCode;
    } else {
      errBox.textContent = lastErrorMessage;
    }

    const actions = doc.createElement('div');
    actions.className = 'key-health-actions';
    const back = makeButton('Back', 'undo', KEY_HEALTH_BACK_BTN_ATTR, '', 'secondary', () => {
      const focusTarget = pendingActionFocus;
      pendingAction = null;
      // markCompromised writes the ledger before it attempts replacement.
      // A failure may have changed the available actions on this key.
      if (reporting) {
        pendingLoadPromise = runLoad();
        return;
      }
      transitionTo('idle');
      if (focusTarget !== null) {
        focusIfSupported(findBtn(focusTarget.attr, focusTarget.value));
      }
      pendingActionFocus = null;
    });
    actions.appendChild(back);
    readFocusTarget = back;
    wrapper.appendChild(heading);
    wrapper.appendChild(hint);
    wrapper.appendChild(errBox);
    wrapper.appendChild(actions);
  };

  const render = (): void => {
    if (disposed) return;
    const keepReadFocus = readFocusTarget !== null && doc.activeElement === readFocusTarget;
    const keepRotationFocus = state === 'busy'
      && doc.activeElement?.getAttribute?.(KEY_HEALTH_CONFIRM_BTN_ATTR) != null;
    readFocusTarget = null;
    postureList = null;
    postureCard = null;
    clearChildren();
    switch (state) {
      case 'loading':
        renderLoading();
        break;
      case 'load_error':
        renderLoadError();
        break;
      case 'idle':
        renderIdle();
        break;
      case 'confirm':
        renderConfirm();
        break;
      case 'busy':
        renderBusy();
        break;
      case 'done':
        renderDone();
        break;
      case 'error':
        renderError();
        break;
    }
    const target = keepReadFocus && state === 'idle' && pendingActionFocus !== null
      ? findBtn(pendingActionFocus.attr, pendingActionFocus.value)
        ?? findBtn(KEY_HEALTH_ROTATE_BTN_ATTR, pendingActionFocus.value)
        ?? readFocusTarget
      : readFocusTarget;
    if ((keepReadFocus || keepRotationFocus) && target && (target.getClientRects?.().length ?? 1) > 0) {
      focusIfSupported(target);
    }
  };

  // Initial paint + load.
  render();
  pendingLoadPromise = runLoad();

  // ── Test seams ───────────────────────────────────────────────────
  const findBtn = (attr: string, attrValue?: string): HTMLButtonElement | null => {
    const walk = (node: HTMLElement): HTMLButtonElement | null => {
      if (
        typeof node.hasAttribute === 'function' &&
        node.hasAttribute(attr) &&
        node.tagName === 'BUTTON' &&
        (attrValue === undefined || node.getAttribute(attr) === attrValue)
      ) {
        return node as HTMLButtonElement;
      }
      const kids =
        (node as unknown as { children?: ArrayLike<HTMLElement> }).children ??
        (node as unknown as { childList?: ArrayLike<HTMLElement> }).childList;
      if (!kids) return null;
      const length = (kids as { length: number }).length;
      for (let i = 0; i < length; i += 1) {
        const hit = walk(kids[i] as HTMLElement);
        if (hit) return hit;
      }
      return null;
    };
    return walk(wrapper as HTMLElement);
  };

  const clickAttr = (attr: string, attrValue?: string): void => {
    const b = findBtn(attr, attrValue);
    if (b && !b.disabled) b.click();
  };

  return {
    getState: () => state,
    whenReady: async () => {
      const pending = pendingLoadPromise;
      if (pending) await pending;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      try {
        opts.host.removeChild(wrapper);
      } catch {
        wrapper.remove();
      }
    },
    clickRotate: (key_class) => clickAttr(KEY_HEALTH_ROTATE_BTN_ATTR, key_class),
    clickCompromise: (key_class) => clickAttr(KEY_HEALTH_COMPROMISE_BTN_ATTR, key_class),
    clickConfirm: async () => {
      clickAttr(KEY_HEALTH_CONFIRM_BTN_ATTR);
      const pending = pendingRotatePromise;
      if (pending) await pending;
    },
    clickCancel: () => clickAttr(KEY_HEALTH_CANCEL_BTN_ATTR),
    clickClose: async () => {
      clickAttr(KEY_HEALTH_CLOSE_BTN_ATTR);
      const pending = pendingLoadPromise;
      if (pending) await pending;
    },
    clickBack: () => clickAttr(KEY_HEALTH_BACK_BTN_ATTR),
    clickRetry: async () => {
      clickAttr(KEY_HEALTH_RETRY_BTN_ATTR);
      const pending = pendingLoadPromise;
      if (pending) await pending;
    },
  };
};

// ════════════════════════════════════════════════════════════════
// Styles
// ════════════════════════════════════════════════════════════════

export const KEY_HEALTH_PANEL_STYLES = `
[${KEY_HEALTH_PANEL_ATTR}] {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font-size: 13px;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-title-done {
  color: var(--success);
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-title-error {
  color: var(--danger);
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-help {
  margin: 0;
  line-height: 1.45;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-help-confirm,
[${KEY_HEALTH_PANEL_ATTR}] .key-health-depair-warning {
  font-weight: 600;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-depair-warning {
  color: var(--danger);
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-card-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-card-desc {
  margin: 0;
  line-height: 1.4;
  color: var(--fg-muted);
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-card-meta {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-card-rotated {
  font-size: 12px;
  color: var(--fg-muted);
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-card-note {
  margin: 0;
  font-size: 12px;
  color: var(--fg-muted);
  font-style: italic;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-card-actions,
[${KEY_HEALTH_PANEL_ATTR}] .key-health-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-result {
  margin: 0;
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 12px;
  padding: 8px 10px;
  background: var(--bg-elev);
  border-radius: 4px;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-result-label {
  margin: 0;
  font-weight: 600;
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-result-value {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
  word-break: break-all;
}
/* D-212 §7.10 — the keyfile posture card. It inherits .key-health-card, so
   these rules carry only what makes the posture legible.

   ⚠ Every token here is one the canonical D-174 set actually defines.
   That set is deliberately near-monochrome — ONE accent, ONE danger, and
   --success / --warn resolve to neutral --fg because status is meant to
   read from glyph + label + weight, not hue (WCAG 1.4.1). So the three
   non-danger tones separate by BORDER STYLE, not colour: solid = the
   server answered, dashed = it did not. */
[${KEY_HEALTH_PANEL_ATTR}] .keyfile-posture-card {
  border-left: 3px solid var(--border-strong);
}
[${KEY_HEALTH_PANEL_ATTR}] .keyfile-posture-card-unsealed {
  border-left-color: var(--danger);
}
[${KEY_HEALTH_PANEL_ATTR}] .keyfile-posture-card-unreported,
[${KEY_HEALTH_PANEL_ATTR}] .keyfile-posture-card-unreadable {
  border-left-style: dashed;
}
[${KEY_HEALTH_PANEL_ATTR}] .keyfile-posture-detail {
  margin: 0;
  line-height: 1.45;
}
[${KEY_HEALTH_PANEL_ATTR}] .keyfile-posture-consequence {
  margin: 0;
  padding: 6px 8px;
  background: var(--danger-bg);
  color: var(--danger);
  border-radius: 4px;
  line-height: 1.45;
  font-weight: 600;
}
[${KEY_HEALTH_PANEL_ATTR}] .keyfile-posture-remediation {
  margin: 0;
  line-height: 1.45;
  color: var(--fg-muted);
}
[${KEY_HEALTH_PANEL_ATTR}] .key-health-error {
  margin: 0;
  padding: 6px 8px;
  background: var(--danger-bg);
  color: var(--danger);
  border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
  font-size: 12px;
  word-break: break-all;
}
` + '\n' + KEY_HEALTH_WORKSPACE_STYLES;
