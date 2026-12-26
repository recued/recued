/** R26.2 Delta 1 — Settings → Server → Exposure grid (`mountExposurePanel`).
 *
 *  Drives the panel through a node fake-Document (no jsdom — same shape
 *  as the TLS-renew / key-health panel tests, extended with input
 *  `value` / `checked` + change-on-click so the radios + checkboxes fire
 *  their `change` handlers).
 *
 *  Covers:
 *    - cold load hydrates from `runGet` (preset rows + the per-path grid,
 *      incl. the /mcp + /reception rows the owner couldn't find).
 *    - `runGet` rejection → load-error banner → Retry refetches.
 *    - preset radio → `exposure.apply_preset` (direct, no gate).
 *    - /reception public cell → `exposure.set_path_resolution` (the
 *      reception on/off — direct, no gate).
 *    - /mcp public cell while unacknowledged → opens the public-MCP
 *      modal (NO rpc yet); phrase + submit → ack rpc THEN the chained
 *      path-set that flips /mcp.public on (DD#4).
 *    - /ws going fully off → opens the /ws lockout modal; phrase +
 *      submit → set_path_resolution carrying the lockout phrase.
 *    - public-MCP card button opens the acknowledge / revoke modal.
 *    - `exposure_changed` broadcast applies live (remaps changed_at).
 *    - no DDNS → the public preset renders disabled (requires_ddns).
 *    - dispose removes the panel + unsubscribes. */

import { afterEach, describe, expect, it } from 'vitest';
import {
  PUBLIC_MCP_ACKNOWLEDGEMENT_PHRASE,
  WS_LOCKOUT_DISCONNECT_PHRASE,
  type ExposureState,
  type PathResolution,
  type PathRole,
  type PublicMcpAcknowledgement,
  type RootApexMode,
} from '@recued/contracts';
import {
  EXPOSURE_APEX_ROW_ATTR,
  EXPOSURE_APEX_WARNING_ATTR,
  EXPOSURE_CELL_ATTR,
  EXPOSURE_GRID_GUIDANCE_ATTR,
  EXPOSURE_LAN_POSTURE_ATTR,
  EXPOSURE_LAN_STATE_ATTR,
  EXPOSURE_LOAD_ERROR_ATTR,
  EXPOSURE_MODAL_ATTR,
  EXPOSURE_PANEL_ATTR,
  EXPOSURE_PANEL_STYLES,
  EXPOSURE_PATH_ROW_ATTR,
  EXPOSURE_PRESET_ROW_ATTR,
  EXPOSURE_PUBLIC_MCP_BTN_ATTR,
  EXPOSURE_RETRY_BTN_ATTR,
  mountExposurePanel,
  EXPOSURE_CONNECT_BTN_ATTR,
  EXPOSURE_CONNECT_MODAL_ATTR,
  EXPOSURE_CONNECT_SNIPPET_ATTR,
  type ExposureMutationResponse,
  type ExposureGetCaller,
  type MountExposurePanelOptions,
} from '../settings/exposure-panel.js';
import { PUBLIC_MCP_MODAL_COPY } from '../settings/public-mcp-modal.js';

// ──────────────────────────────────────────────────────────────────
// Fake DOM — TLS-renew panel shape + input value/checked + change-on-
// click (browsers fire `change` when a checkbox / radio is clicked).
// ──────────────────────────────────────────────────────────────────

interface FakeElement {
  tagName: string;
  textContent: string;
  innerHTML: string;
  disabled: boolean;
  checked: boolean;
  value: string;
  className: string;
  type: string;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(el: FakeElement): FakeElement;
  removeChild(el: FakeElement): FakeElement;
  readonly firstChild: FakeElement | null;
  remove(): void;
  addEventListener(name: string, fn: (ev: unknown) => void): void;
  removeEventListener(name: string, fn: (ev: unknown) => void): void;
  click(): void;
}

const makeFakeElement = (tagName: string): FakeElement => {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const attrs = new Map<string, string>();
  const children: FakeElement[] = [];
  let html = '';
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    get innerHTML() { return html; },
    set innerHTML(value: string) {
      html = value;
      for (const child of el.children) child.parent = null;
      el.children.length = 0;
      const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
      el.textContent = value.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g,
        (match, entity: string) => entities[entity] ?? match);
    },
    disabled: false,
    checked: false,
    value: '',
    className: '',
    type: '',
    children,
    parent: null,
    attrs,
    listeners,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    appendChild: (next) => {
      children.push(next);
      next.parent = el;
      return next;
    },
    removeChild: (target) => {
      const idx = children.indexOf(target);
      if (idx < 0) throw new Error('removeChild: not a child');
      children.splice(idx, 1);
      target.parent = null;
      return target;
    },
    get firstChild() {
      return children[0] ?? null;
    },
    remove: () => {
      if (el.parent) el.parent.removeChild(el);
    },
    addEventListener: (name, fn) => {
      const arr = listeners.get(name) ?? [];
      arr.push(fn);
      listeners.set(name, arr);
    },
    removeEventListener: (name, fn) => {
      const arr = listeners.get(name);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    click: () => {
      // A real click on an input fires both click + change.
      for (const fn of listeners.get('click') ?? []) fn({ target: el });
      for (const fn of listeners.get('change') ?? []) fn({ target: el });
    },
  };
  return el;
};

const makeFakeDocument = () => ({
  createElement: (tag: string) => makeFakeElement(tag),
});

const findByAttr = (
  root: FakeElement,
  attr: string,
  value?: string,
): FakeElement | null => {
  if (root.hasAttribute(attr) && (value === undefined || root.getAttribute(attr) === value)) {
    return root;
  }
  for (const c of root.children) {
    const hit = findByAttr(c, attr, value);
    if (hit) return hit;
  }
  return null;
};

/** Every line under a connection example (`exposure-connect-snippet-note`), in order. */
const collectNotes = (root: FakeElement): FakeElement[] => [
  ...(root.className === 'exposure-connect-snippet-note' ? [root] : []),
  ...root.children.flatMap((child) => collectNotes(child)),
];

const collectText = (root: FakeElement): string => {
  let out = root.textContent ?? '';
  for (const c of root.children) out += ` ${collectText(c)}`;
  return out;
};

// ──────────────────────────────────────────────────────────────────
// State builders
// ──────────────────────────────────────────────────────────────────

const ackOff = (): PublicMcpAcknowledgement => ({ acknowledged: false });
const ackOn = (): PublicMcpAcknowledgement => ({
  acknowledged: true,
  acknowledged_at: 1000,
  acknowledged_by_client_id: 'cli',
  free_text_confirmation: PUBLIC_MCP_ACKNOWLEDGEMENT_PHRASE,
});

const resolution = (
  override: Partial<Record<PathRole, PathResolution>> = {},
): Record<PathRole, PathResolution> => ({
  health: { lan: true, public: false },
  ws: { lan: true, public: false },
  mcp: { lan: true, public: false },
  llm_gateway: { lan: true, public: false },
  webhooks: { lan: true, public: false },
  reception: { lan: false, public: false },
  oauth: { lan: false, public: false },
  ask: { lan: false, public: false },
  webclient: { lan: true, public: false },
  ...override,
});

const buildState = (over: Partial<ExposureState> = {}): ExposureState => ({
  resolution: resolution(),
  derived_preset_label: 'lan_only',
  public_mcp_acknowledgement: ackOff(),
  last_changed_at: 1_000,
  changed_by_client_id: 'cli',
  ...over,
});

const okResponse = (state: ExposureState): ExposureMutationResponse => ({
  state,
  clients_disconnected: 0,
});

// ──────────────────────────────────────────────────────────────────
// Setup
// ──────────────────────────────────────────────────────────────────

interface SetupOpts {
  state?: ExposureState;
  hasDdns?: boolean;
  /** The server's own answer in `exposure.get` (servers from 2026-10-10);
   *  unset = an older server that does not send it. */
  hasPublicAddress?: boolean;
  getRejects?: boolean;
  applyPresetState?: ExposureState;
  setPathState?: ExposureState;
  setAckState?: ExposureState;
  withSubscribe?: boolean;
  apexMode?: RootApexMode;
  /** When set, runSetApex rejects with an error carrying this `code`. */
  setApexRejectCode?: string;
  /** Omit runSetApex entirely (read-only picker). */
  noSetApex?: boolean;
  /** Keeps `runApplyPreset` pending until this resolves — the only honest way
   *  to observe the `busy` guard. */
  applyPresetHold?: Promise<void>;
  /** Paired server URL for the "Connection example" button. Absent ⇒ the
   *  button does not render, which is the production fail-quiet. */
  serverUrl?: string;
  getServerUrl?: () => string | undefined;
}

const setup = async (over: SetupOpts = {}) => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const initial = over.state ?? buildState();
  const calls = {
    get: 0,
    applyPreset: [] as Array<{ preset: string; lockout_confirmation_phrase?: string }>,
    setPath: [] as Array<{ path: string; resolution: PathResolution; lockout_confirmation_phrase?: string }>,
    setAck: [] as Array<{ acknowledge: boolean; free_text_confirmation?: string }>,
    setApex: [] as Array<{ apex_mode: RootApexMode }>,
    hasDdns: 0,
    unsubscribe: 0,
  };
  let getRejects = over.getRejects ?? false;

  const subscribers: Array<{ kind: string; cb: (evt: unknown) => void }> = [];
  const subscribe = over.withSubscribe === false
    ? undefined
    : (kind: string, cb: (evt: unknown) => void) => {
        subscribers.push({ kind, cb });
        return () => {
          calls.unsubscribe += 1;
        };
      };

  const mount = mountExposurePanel({
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    ...(over.getServerUrl !== undefined ? { getServerUrl: over.getServerUrl }
      : over.serverUrl !== undefined ? { getServerUrl: () => over.serverUrl } : {}),
    runGet: async () => {
      calls.get += 1;
      if (getRejects) throw new Error('boom');
      return {
        state: initial,
        apex_mode: over.apexMode ?? 'redirect',
        ...(over.hasPublicAddress !== undefined ? { has_public_address: over.hasPublicAddress } : {}),
      };
    },
    ...(over.noSetApex
      ? {}
      : {
          runSetApex: async (req: { apex_mode: RootApexMode }) => {
            calls.setApex.push(req);
            if (over.setApexRejectCode) {
              throw Object.assign(new Error('rejected'), {
                code: over.setApexRejectCode,
              });
            }
            return { apex_mode: req.apex_mode };
          },
        }),
    runApplyPreset: async (req) => {
      calls.applyPreset.push(req);
      // ⚠ HOLDS THE RPC OPEN so `busy` is observably true while a second click
      // arrives. Poking the flag instead would prove the guard reads a variable,
      // not that the variable is set when it matters.
      if (over.applyPresetHold !== undefined) await over.applyPresetHold;
      return okResponse(over.applyPresetState ?? buildState({ derived_preset_label: req.preset }));
    },
    runSetPathResolution: async (req) => {
      calls.setPath.push(req);
      return okResponse(
        over.setPathState ??
          buildState({ resolution: resolution({ [req.path]: req.resolution }) }),
      );
    },
    runSetPublicMcpAck: async (req) => {
      calls.setAck.push(req);
      return okResponse(
        over.setAckState ??
          buildState({ public_mcp_acknowledgement: req.acknowledge ? ackOn() : ackOff() }),
      );
    },
    runHasDdns: async () => {
      calls.hasDdns += 1;
      return over.hasDdns ?? true;
    },
    ...(subscribe !== undefined ? { subscribe: subscribe as never } : {}),
  });

  // Deterministic initial load (the constructor also fires it; refresh is
  // idempotent). Reset the read counters so per-test assertions are clean.
  await mount.refresh();
  calls.get = 0;
  calls.hasDdns = 0;

  const fireBroadcast = (evt: unknown): void => {
    for (const s of subscribers) {
      if (s.kind === 'exposure_changed') s.cb(evt);
    }
  };
  const setGetRejects = (v: boolean): void => {
    getRejects = v;
  };

  return { host, doc, mount, calls, fireBroadcast, setGetRejects, subscribers };
};

afterEach(() => {
  // The panel reads `globalThis.document` only when `opts.document` is
  // omitted; every test injects the fake, so nothing global to restore.
});

// ══════════════════════════════════════════════════════════════════
// Cold load
// ══════════════════════════════════════════════════════════════════

describe('R26.2 Delta 1 — mountExposurePanel: cold load', () => {
  it('throws when no document is available', () => {
    const host = makeFakeElement('div');
    const original = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = undefined;
    try {
      expect(() =>
        mountExposurePanel({
          host: host as unknown as HTMLElement,
          runGet: async () => ({ state: buildState(), apex_mode: 'redirect' as const }),
          runApplyPreset: async () => okResponse(buildState()),
          runSetPathResolution: async () => okResponse(buildState()),
          runSetPublicMcpAck: async () => okResponse(buildState()),
        }),
      ).toThrow(/no document available/);
    } finally {
      (globalThis as { document?: unknown }).document = original;
    }
  });

  it('hydrates the preset rows + the per-path grid from runGet', async () => {
    const { host, mount } = await setup();
    expect(findByAttr(host, EXPOSURE_PANEL_ATTR)).not.toBeNull();
    // Three presets.
    for (const p of ['lan_only', 'public', 'maintenance']) {
      expect(findByAttr(host, EXPOSURE_PRESET_ROW_ATTR, p)).not.toBeNull();
    }
    // Every path role row — incl. the /mcp + /reception rows.
    for (const path of ['health', 'ws', 'mcp', 'webhooks', 'reception', 'oauth', 'ask']) {
      expect(findByAttr(host, EXPOSURE_PATH_ROW_ATTR, path)).not.toBeNull();
    }
    const receptionPublic = findByAttr(host, EXPOSURE_CELL_ATTR, 'reception.public');
    expect(receptionPublic).not.toBeNull();
    expect(receptionPublic?.parent?.tagName).toBe('LABEL');
    expect(receptionPublic?.parent?.className).toContain('exposure-cell-target');
    expect(findByAttr(host, EXPOSURE_CELL_ATTR, 'mcp.public')).not.toBeNull();
    expect(EXPOSURE_PANEL_STYLES).toMatch(
      /\.exposure-cell-target\s*\{[^}]*min-width:\s*36px[^}]*min-height:\s*36px/s,
    );
    expect(mount.getState().state?.derived_preset_label).toBe('lan_only');
  });

  it('surfaces a load-error banner when runGet rejects, then Retry recovers', async () => {
    const { host, mount, setGetRejects } = await setup({ getRejects: true });
    expect(findByAttr(host, EXPOSURE_LOAD_ERROR_ATTR)).not.toBeNull();
    expect(mount.getState().loadError).not.toBeNull();
    // Retry once the read recovers.
    setGetRejects(false);
    await mount.refresh();
    expect(findByAttr(host, EXPOSURE_LOAD_ERROR_ATTR)).toBeNull();
    expect(mount.getState().state).not.toBeNull();
  });
});

// ══════════════════════════════════════════════════════════════════
// Direct (ungated) actions
// ══════════════════════════════════════════════════════════════════

describe('R26.2 Delta 1 — direct preset + grid actions', () => {
  it('applies a preset directly (no gate) and reflects the returned state', async () => {
    const { mount, calls } = await setup();
    mount.clickPreset('public');
    await mount.settle();
    expect(calls.applyPreset).toEqual([{ preset: 'public' }]);
    expect(mount.getState().state?.derived_preset_label).toBe('public');
  });

  it('toggles /reception public via set_path_resolution (the reception on/off)', async () => {
    const { mount, calls } = await setup();
    mount.clickCell('reception', 'public');
    await mount.settle();
    expect(calls.setPath).toHaveLength(1);
    expect(calls.setPath[0]).toMatchObject({
      path: 'reception',
      resolution: { lan: false, public: true },
    });
    // No lockout phrase on an ungated path.
    expect(calls.setPath[0]?.lockout_confirmation_phrase).toBeUndefined();
  });
});

// ══════════════════════════════════════════════════════════════════
// /mcp.public acknowledgement gate (DD#4)
// ══════════════════════════════════════════════════════════════════

describe('R26.2 Delta 1 — /mcp.public ack gate', () => {
  it('opens the public-MCP modal (no rpc) then acks + chains the path-set', async () => {
    const { host, mount, calls } = await setup();
    mount.clickCell('mcp', 'public');
    // Modal is open; no rpc fired yet.
    expect(findByAttr(host, EXPOSURE_MODAL_ATTR)).not.toBeNull();
    expect(calls.setAck).toHaveLength(0);
    expect(calls.setPath).toHaveLength(0);

    mount.setModalPhrase(PUBLIC_MCP_ACKNOWLEDGEMENT_PHRASE);
    await mount.submitModal();

    // Ack first, then the chained set_path_resolution that flips it on.
    expect(calls.setAck).toEqual([
      { acknowledge: true, free_text_confirmation: PUBLIC_MCP_ACKNOWLEDGEMENT_PHRASE },
    ]);
    expect(calls.setPath).toHaveLength(1);
    expect(calls.setPath[0]).toMatchObject({
      path: 'mcp',
      resolution: { lan: true, public: true },
    });
    // Modal closed.
    expect(mount.getState().publicMcpModal.kind).toBe('idle');
  });

  it('public-MCP card button opens the acknowledge modal', async () => {
    const { host, mount } = await setup();
    mount.clickManagePublicMcp();
    const modal = findByAttr(host, EXPOSURE_MODAL_ATTR);
    expect(modal).not.toBeNull();
    expect(modal?.getAttribute('role')).toBe('dialog');
    expect(modal?.getAttribute('aria-modal')).toBe('true');
    const titleId = modal?.getAttribute('aria-labelledby');
    const descriptionId = modal?.getAttribute('aria-describedby');
    expect(titleId).toMatch(/^recued-exposure-modal-\d+-title$/);
    expect(descriptionId).toMatch(/^recued-exposure-modal-\d+-description$/);
    expect(findByAttr(host, 'id', titleId ?? '')?.textContent).toBe(
      'Let AI apps in from outside?',
    );
    // ⛔ PIN THE WIRING, NOT THE WORDS. This assertion exists to prove
    // `aria-describedby` resolves to the acknowledge SUBTITLE; it used to
    // hardcode a phrase from that copy, so a consent-copy correction broke a
    // test that was never about the copy. Comparing against the constant keeps
    // the a11y guarantee and lets the words change.
    expect(findByAttr(host, 'id', descriptionId ?? '')?.textContent).toBe(
      PUBLIC_MCP_MODAL_COPY.acknowledge.subtitle,
    );
    expect(mount.getState().publicMcpModal.kind).toBe('open');
  });

  it('preserves the pending enable when the chained path-set fails, so a retry re-enables (Codex fold)', async () => {
    const host = makeFakeElement('div');
    const doc = makeFakeDocument();
    const ackCalls: Array<{ acknowledge: boolean }> = [];
    let setPathCalls = 0;
    const mount = mountExposurePanel({
      host: host as unknown as HTMLElement,
      document: doc as unknown as Document,
      runGet: async () => ({ state: buildState(), apex_mode: 'redirect' as const }),
      runApplyPreset: async () => okResponse(buildState()),
      runSetPathResolution: async (req) => {
        setPathCalls += 1;
        if (setPathCalls === 1) {
          // Ack already landed; the first path-set rejects with a substrate code.
          throw Object.assign(new Error('no ddns'), {
            code: 'preset_unachievable_no_ddns',
          });
        }
        return okResponse(buildState({ resolution: resolution({ [req.path]: req.resolution }) }));
      },
      runSetPublicMcpAck: async (req) => {
        ackCalls.push(req);
        return okResponse(buildState({ public_mcp_acknowledgement: ackOn() }));
      },
      runHasDdns: async () => true,
    });
    await mount.refresh();

    // Open the ack modal + submit — ack ok, first path-set rejects.
    mount.clickCell('mcp', 'public');
    mount.setModalPhrase(PUBLIC_MCP_ACKNOWLEDGEMENT_PHRASE);
    await mount.submitModal();
    expect(mount.getState().publicMcpModal.kind).toBe('error');
    expect(setPathCalls).toBe(1);

    // Retry — re-typing transitions error→open; submit re-acks + re-chains.
    mount.setModalPhrase(PUBLIC_MCP_ACKNOWLEDGEMENT_PHRASE);
    await mount.submitModal();
    expect(setPathCalls).toBe(2); // the ENABLE was retried, not just the ack
    expect(ackCalls).toHaveLength(2); // re-ack is idempotent server-side
    expect(mount.getState().publicMcpModal.kind).toBe('idle');
    expect(mount.getState().state?.resolution.mcp.public).toBe(true);
  });

  it('public-MCP card shows Revoke when already acknowledged', async () => {
    const { host } = await setup({
      state: buildState({
        public_mcp_acknowledgement: ackOn(),
        resolution: resolution({ mcp: { lan: true, public: true } }),
      }),
    });
    const btn = findByAttr(host, EXPOSURE_PUBLIC_MCP_BTN_ATTR);
    expect(btn?.textContent).toMatch(/Shut AI apps out/);
  });
});

// ══════════════════════════════════════════════════════════════════
// /ws lockout gate
// ══════════════════════════════════════════════════════════════════

describe('R26.2 Delta 1 — /ws lockout gate', () => {
  it('opens the lockout modal when /ws goes fully off, then submits with the phrase', async () => {
    // /ws starts { lan: true, public: false }; toggling lan off → both off.
    const { host, mount, calls } = await setup();
    mount.clickCell('ws', 'lan');
    expect(findByAttr(host, EXPOSURE_MODAL_ATTR)).not.toBeNull();
    expect(calls.setPath).toHaveLength(0);

    mount.setModalPhrase(WS_LOCKOUT_DISCONNECT_PHRASE);
    await mount.submitModal();

    expect(calls.setPath).toHaveLength(1);
    expect(calls.setPath[0]).toMatchObject({
      path: 'ws',
      resolution: { lan: false, public: false },
      lockout_confirmation_phrase: WS_LOCKOUT_DISCONNECT_PHRASE,
    });
    expect(mount.getState().wsLockoutModal.kind).toBe('idle');
  });

  it('cancel closes the modal without firing the rpc', async () => {
    const { mount, calls } = await setup();
    mount.clickCell('ws', 'lan');
    expect(mount.getState().wsLockoutModal.kind).toBe('open');
    mount.cancelModal();
    expect(mount.getState().wsLockoutModal.kind).toBe('idle');
    expect(calls.setPath).toHaveLength(0);
  });
});

// ══════════════════════════════════════════════════════════════════
// Live broadcast + DDNS gating + dispose
// ══════════════════════════════════════════════════════════════════

describe('R26.2 Delta 1 — broadcast, DDNS gate, dispose', () => {
  it('applies an exposure_changed broadcast live (remaps changed_at)', async () => {
    const { mount, fireBroadcast } = await setup();
    fireBroadcast({
      kind: 'exposure_changed',
      resolution: resolution({ reception: { lan: false, public: true } }),
      derived_preset_label: 'custom',
      public_mcp_acknowledgement: ackOff(),
      changed_at: 9_999,
      changed_by_client_id: 'other-client',
      cursor: 7,
    });
    const s = mount.getState().state;
    expect(s?.resolution.reception.public).toBe(true);
    expect(s?.last_changed_at).toBe(9_999);
    expect(s?.changed_by_client_id).toBe('other-client');
  });

  it('a newer broadcast during the cold-load read window is not clobbered by the stale read (Codex fold)', async () => {
    const host = makeFakeElement('div');
    const doc = makeFakeDocument();
    const subscribers: Array<{ kind: string; cb: (evt: unknown) => void }> = [];
    // A deferred DDNS probe — the read returns its (older) snapshot first, then
    // `refresh` parks on this gate; we fire a newer broadcast before resolving.
    let resolveDdns: (v: boolean) => void = () => {};
    const ddnsGate = new Promise<boolean>((r) => {
      resolveDdns = r;
    });
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    };

    const mount = mountExposurePanel({
      host: host as unknown as HTMLElement,
      document: doc as unknown as Document,
      runGet: async () => ({
        state: buildState({ last_changed_at: 1_000 }),
        apex_mode: 'redirect' as const,
      }),
      runApplyPreset: async () => okResponse(buildState()),
      runSetPathResolution: async () => okResponse(buildState()),
      runSetPublicMcpAck: async () => okResponse(buildState()),
      runHasDdns: () => ddnsGate,
      subscribe: ((kind: string, cb: (evt: unknown) => void) => {
        subscribers.push({ kind, cb });
        return () => {};
      }) as never,
    });

    // Let the constructor's refresh resolve `runGet` + park at `await ddns`.
    await flush();
    // A newer transition broadcasts before the DDNS probe resolves.
    for (const sub of subscribers) {
      if (sub.kind === 'exposure_changed') {
        sub.cb({
          kind: 'exposure_changed',
          resolution: resolution({ mcp: { lan: true, public: true } }),
          derived_preset_label: 'custom',
          public_mcp_acknowledgement: ackOff(),
          changed_at: 5_000,
          changed_by_client_id: 'other-client',
          cursor: 3,
        });
      }
    }
    // Now the read's DDNS probe resolves; `refresh` tries to apply the OLDER
    // (1_000) read snapshot — the monotonic guard must reject it.
    resolveDdns(true);
    await flush();

    expect(mount.getState().state?.last_changed_at).toBe(5_000);
    expect(mount.getState().state?.resolution.mcp.public).toBe(true);
  });

  it('disables the public preset when DDNS is not configured', async () => {
    const { host, mount } = await setup({ hasDdns: false });
    const publicRow = mount.getState().model?.preset_rows.find((r) => r.preset === 'public');
    expect(publicRow?.requires_ddns).toBe(true);
    const rowEl = findByAttr(host, EXPOSURE_PRESET_ROW_ATTR, 'public');
    // The radio (first child) is disabled.
    expect(rowEl?.children[0]?.disabled).toBe(true);
    expect(collectText(rowEl as FakeElement)).toMatch(/Set up a web address first/);
  });

  // ⛔ The hostname-list guess counted a Pro name as enough while the server
  // refused every Public choice, so the panel offered a button that always
  // failed. A server that answers in `exposure.get` is believed instead, in
  // both directions; the guess is only for a server too old to answer.
  it("believes the server's answer over the hostname guess, both ways", async () => {
    const refused = await setup({ hasDdns: true, hasPublicAddress: false });
    expect(refused.mount.getState().model?.preset_rows
      .find((r) => r.preset === 'public')?.requires_ddns).toBe(true);
    const allowed = await setup({ hasDdns: false, hasPublicAddress: true });
    expect(allowed.mount.getState().model?.preset_rows
      .find((r) => r.preset === 'public')?.requires_ddns).toBe(false);
  });

  it('dispose removes the panel from the host + unsubscribes', async () => {
    const { host, mount, calls } = await setup();
    expect(host.children.length).toBe(1);
    mount.dispose();
    expect(host.children.length).toBe(0);
    expect(calls.unsubscribe).toBe(1);
  });
});

// ══════════════════════════════════════════════════════════════════
// R26.2 Delta 2 — apex (`GET /`) picker
// ══════════════════════════════════════════════════════════════════

const receptionPublicState = (): ExposureState =>
  buildState({ resolution: resolution({ reception: { lan: true, public: true } }) });

const webclientPublicState = (): ExposureState =>
  buildState({ resolution: resolution({ webclient: { lan: true, public: true } }) });

describe('R26.2 Delta 2 — apex picker', () => {
  it('renders all four apex rows + reflects the current mode from runGet', async () => {
    const { host, mount } = await setup({ apexMode: 'not_found' });
    for (const mode of ['redirect', 'serve_reception', 'serve_webclient', 'not_found']) {
      expect(findByAttr(host, EXPOSURE_APEX_ROW_ATTR, mode)).not.toBeNull();
    }
    expect(mount.getState().apexMode).toBe('not_found');
    const current = findByAttr(host, EXPOSURE_APEX_ROW_ATTR, 'not_found');
    expect(current?.getAttribute('data-current')).toBe('true');
  });

  it('disables serve_webclient + serve_reception when their grid bits are private', async () => {
    const { host } = await setup(); // default: webclient + reception not public
    const wc = findByAttr(host, EXPOSURE_APEX_ROW_ATTR, 'serve_webclient');
    expect(wc?.children[0]?.disabled).toBe(true);
    expect(collectText(wc as FakeElement)).toMatch(/public access to \/webclient/);
    const rec = findByAttr(host, EXPOSURE_APEX_ROW_ATTR, 'serve_reception');
    expect(rec?.children[0]?.disabled).toBe(true);
    expect(collectText(rec as FakeElement)).toMatch(/public access to \/reception/);
  });

  it('enables serve_reception once /reception is public + selecting it calls runSetApex', async () => {
    const { host, mount, calls } = await setup({ state: receptionPublicState() });
    const rec = findByAttr(host, EXPOSURE_APEX_ROW_ATTR, 'serve_reception');
    expect(rec?.children[0]?.disabled).toBe(false);
    mount.clickApex('serve_reception');
    await mount.settle();
    expect(calls.setApex).toEqual([{ apex_mode: 'serve_reception' }]);
    expect(mount.getState().apexMode).toBe('serve_reception');
  });

  it('R26.2 Delta 3 — enables serve_webclient once /webclient is public + selecting it calls runSetApex', async () => {
    const { host, mount, calls } = await setup({ state: webclientPublicState() });
    const wc = findByAttr(host, EXPOSURE_APEX_ROW_ATTR, 'serve_webclient');
    expect(wc?.children[0]?.disabled).toBe(false);
    mount.clickApex('serve_webclient');
    await mount.settle();
    expect(calls.setApex).toEqual([{ apex_mode: 'serve_webclient' }]);
    expect(mount.getState().apexMode).toBe('serve_webclient');
  });

  it('R26.2 Delta 3 — a rejected serve_webclient (no bundle) surfaces remediation + leaves the mode unchanged', async () => {
    // /webclient public client-side, but the server rejects because no verified
    // bundle is deployed (apex_webclient_unavailable — the slice-2 setter gate).
    const { mount, calls } = await setup({
      state: webclientPublicState(),
      apexMode: 'redirect',
      setApexRejectCode: 'apex_webclient_unavailable',
    });
    mount.clickApex('serve_webclient');
    await mount.settle();
    expect(calls.setApex).toHaveLength(1);
    expect(mount.getState().apexMode).toBe('redirect'); // unchanged on reject
    expect(mount.getState().actionError).toMatch(/webclient/i);
  });

  it('selecting not_found persists via runSetApex', async () => {
    const { mount, calls } = await setup({ apexMode: 'redirect' });
    mount.clickApex('not_found');
    await mount.settle();
    expect(calls.setApex).toEqual([{ apex_mode: 'not_found' }]);
    expect(mount.getState().apexMode).toBe('not_found');
  });

  it('a rejected set_apex surfaces the remediation copy + leaves the mode unchanged', async () => {
    const { mount, calls } = await setup({
      state: receptionPublicState(),
      apexMode: 'redirect',
      setApexRejectCode: 'apex_reception_not_public',
    });
    mount.clickApex('serve_reception');
    await mount.settle();
    expect(calls.setApex).toHaveLength(1);
    expect(mount.getState().apexMode).toBe('redirect'); // unchanged on reject
    expect(mount.getState().actionError).toMatch(/reception public/i);
  });

  it('shows a drift warning when the current apex is serve_reception but /reception went private', async () => {
    // apex persisted as serve_reception, but the grid has reception private.
    const { host } = await setup({ apexMode: 'serve_reception' });
    expect(findByAttr(host, EXPOSURE_APEX_WARNING_ATTR)).not.toBeNull();
  });

  it('R26.2 Delta 3 — shows a drift warning when the current apex is serve_webclient but /webclient went private', async () => {
    // apex persisted as serve_webclient, but the grid has webclient private.
    const { host } = await setup({ apexMode: 'serve_webclient' });
    expect(findByAttr(host, EXPOSURE_APEX_WARNING_ATTR)).not.toBeNull();
  });

  it('renders the picker read-only when runSetApex is absent', async () => {
    const { host } = await setup({ noSetApex: true, state: receptionPublicState() });
    // Even an otherwise-enabled row is non-interactive without a setter.
    const redirectRow = findByAttr(host, EXPOSURE_APEX_ROW_ATTR, 'redirect');
    expect(redirectRow?.children[0]?.disabled).toBe(true);
  });
});

describe('Connection example — the MCP snippet lives where the endpoint is decided', () => {
  it('adds a late saved address without repainting controls or fetching inventory', async () => {
    let url: string | undefined;
    const { host, mount, calls } = await setup({ getServerUrl: () => url });
    const originalAction = findByAttr(host, EXPOSURE_PUBLIC_MCP_BTN_ATTR);
    expect(originalAction).not.toBeNull();
    expect(findByAttr(host, EXPOSURE_CONNECT_BTN_ATTR)).toBeNull();
    url = 'wss://saved.example.test/ws';
    mount.refreshConnectionExample();
    const connect = findByAttr(host, EXPOSURE_CONNECT_BTN_ATTR);
    expect(connect).not.toBeNull();
    expect(findByAttr(host, EXPOSURE_PUBLIC_MCP_BTN_ATTR)).toBe(originalAction);
    mount.refreshConnectionExample();
    expect(findByAttr(host, EXPOSURE_CONNECT_BTN_ATTR)).toBe(connect);
    expect(calls.get).toBe(0);
    expect(calls.applyPreset).toEqual([]);
    expect(calls.setPath).toEqual([]);
    expect(calls.setAck).toEqual([]);
    mount.dispose();
  });

  it('renders the button only when a server URL is known', async () => {
    const withUrl = await setup({ serverUrl: 'ws://127.0.0.1:3001/ws' });
    expect(findByAttr(withUrl.host, EXPOSURE_CONNECT_BTN_ATTR)).not.toBeNull();

    // ⛔ ABSENT ⇒ NO BUTTON, not a guessed endpoint. A snippet naming the wrong
    // host sends the owner to debug a connection that was never going to work.
    const withoutUrl = await setup();
    expect(findByAttr(withoutUrl.host, EXPOSURE_CONNECT_BTN_ATTR)).toBeNull();
  });

  it('opens a modal whose snippets carry the REWRITTEN mcp endpoint', async () => {
    const { host } = await setup({ serverUrl: 'ws://127.0.0.1:3001/ws' });
    expect(findByAttr(host, EXPOSURE_CONNECT_MODAL_ATTR)).toBeNull();

    const btn = findByAttr(host, EXPOSURE_CONNECT_BTN_ATTR);
    (btn as unknown as { click: () => void }).click();

    expect(findByAttr(host, EXPOSURE_CONNECT_MODAL_ATTR)).not.toBeNull();

    // 🔑 THE REWRITE IS THE ASSERTION. `ws://…/ws` is the pairing socket; an MCP
    // client needs `http://…/mcp`. A snippet that echoed the raw server URL
    // would render, look right, and never connect. Asserted on the snippet
    // ELEMENT rather than the modal's aggregate text: this suite's fake DOM does
    // not roll `textContent` up through children, so an aggregate read is
    // vacuously '' and would pass any assertion phrased as `.not.toContain`.
    for (const id of ['claude-code', 'chatgpt-http', 'cursor', 'cline', 'codex', 'custom']) {
      const pre = findByAttr(host, EXPOSURE_CONNECT_SNIPPET_ATTR, id);
      expect(pre, id).not.toBeNull();
      const body = (pre as unknown as { textContent: string }).textContent;
      expect(body, id).toContain('http://127.0.0.1:3001/mcp');
      expect(body, id).not.toContain('ws://');
    }
    // Claude Desktop runs Recued's stdio mode locally, so it names no address.
    const desktop = findByAttr(host, EXPOSURE_CONNECT_SNIPPET_ATTR, 'claude');
    expect(desktop).not.toBeNull();
    const desktopBody = (desktop as unknown as { textContent: string }).textContent;
    expect(desktopBody).toContain('"--mcp"');
    expect(desktopBody).not.toContain('://');
    // So does the ChatGPT desktop app on the server's computer.
    const chatgpt = findByAttr(host, EXPOSURE_CONNECT_SNIPPET_ATTR, 'chatgpt');
    expect(chatgpt).not.toBeNull();
    const chatgptBody = (chatgpt as unknown as { textContent: string }).textContent;
    expect(chatgptBody).toContain('args = ["--mcp", "--app", "chatgpt-desktop"]');
    expect(chatgptBody).not.toContain('://');
    // Its second step follows it as a plain line, the command as code, and is
    // no tab stop: it carries neither the snippet attribute nor a tabindex.
    const lines = collectNotes(host);
    // Claude Desktop's two steps; the ChatGPT desktop app's (the form instead, the
    // saved-key command, older servers) and its HTTP entry's form line; Codex's line
    // that the app sees no terminal variables; then the Codex plugin's: the
    // saved-key command, and a plain line for older servers with no code at all.
    expect(lines.map((line) => line.children[0]?.textContent)).toEqual([
      'recued mcp-key set --app claude-desktop',
      expect.stringContaining('"RECUED_MCP_TOKEN"'),
      undefined,
      'recued mcp-key set --app chatgpt-desktop',
      undefined,
      undefined,
      undefined,
      'recued mcp-key set',
      undefined,
    ]);
    const plugin = findByAttr(host, EXPOSURE_CONNECT_SNIPPET_ATTR, 'codex-plugin');
    expect((plugin as unknown as { textContent: string }).textContent).not.toContain('://');
    for (const line of lines) {
      expect(line.hasAttribute(EXPOSURE_CONNECT_SNIPPET_ATTR)).toBe(false);
      expect(line.hasAttribute('tabindex')).toBe(false);
    }
  });
});

describe('D-272 — the LAN bind posture, moved here from Connect a device', () => {
  const mountWith = async (over: Record<string, unknown>) => {
    const host = makeFakeElement('div');
    const doc = makeFakeDocument();
    const panel = mountExposurePanel({
      host: host as unknown as HTMLElement,
      document: doc as unknown as Document,
      runGet: async () => ({ state: buildState(), apex_mode: 'redirect' as const }),
      runApplyPreset: async () => ({ state: buildState() }),
      runSetPathResolution: async () => ({ state: buildState() }),
      runSetPublicMcpAck: async () => ({ state: buildState() }),
      ...over,
    } as unknown as Parameters<typeof mountExposurePanel>[0]);
    for (let i = 0; i < 8; i++) await Promise.resolve();
    return { host, panel, text: () => collectText(host) };
  };

  const exposed = {
    lanPort: 7717,
    publiclyRoutable: true,
    publicAddresses: ['203.0.113.7'],
  };

  it('⛔ says the local-only case OUT LOUD rather than leaving it blank', async () => {
    // "Nothing here" and "we did not look" render identically as silence, and
    // this page's whole job is to say what is open — including when the answer
    // is "only your own network".
    const m = await mountWith({
      readLanPosture: async () => ({
        lanPort: 7717, publiclyRoutable: false, publicAddresses: [],
      }),
    });
    expect(m.text()).toContain('only reachable from your own network');
  });

  it('⛔⛔ names the public address the LAN port is also open on', async () => {
    const m = await mountWith({ readLanPosture: async () => exposed });
    expect(m.text()).toContain('203.0.113.7');
    expect(m.text()).toContain('not encrypted');
  });

  it('⛔ escalates when a check from outside actually GOT IN', async () => {
    const m = await mountWith({
      readLanPosture: async () => exposed,
      readLanReachedFromOutside: () => true,
    });
    expect(m.text()).toContain('was reached from the internet');
    // ⚠ FOUND BY MUTATION: deleting "and it is not encrypted" from THIS branch
    // reddened nothing — the phrase is asserted on the milder unknown-state
    // note above, and the two were never checked in the same test. This is the
    // worst branch (the port was actually reached), so it is the one that must
    // say what is at stake, and it must name the way out.
    expect(m.text(), 'the worst branch stopped saying the port is unencrypted')
      .toContain('not encrypted');
    expect(m.text()).toMatch(/firewall|bind it/i);
  });

  it('says the worst of it in words on red, not with a sign in front', async () => {
    const seen = async (posture: typeof exposed, reached: boolean | null) => {
      const m = await mountWith({ readLanPosture: async () => posture, readLanReachedFromOutside: () => reached });
      return [findByAttr(m.host, 'data-tone')!.getAttribute('data-tone'), /⛔/u.test(m.text())];
    };
    expect(await seen(exposed, true)).toEqual(['danger', false]);
    expect(await seen(exposed, false)).toEqual(['warning', false]);
    expect(await seen(exposed, null)).toEqual(['warning', false]);
    expect(await seen({ ...exposed, publiclyRoutable: false, publicAddresses: [] }, null)).toEqual(['calm', false]);
  });

  it('⛔ a LAN check cannot be started twice at once', async () => {
    // ⚠ HELD OPEN, not flag-poked: `checkingLan` is set around the call, so a
    // second press while the first is in flight is the only thing that proves
    // the guard. Without it the button re-fires a 5s cloud probe per click.
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => { release = r; });
    let started = 0;
    const m = await mountWith({
      readLanPosture: async () => exposed,
      checkLanFromOutside: async () => { started += 1; await gate; },
    });
    const btn = findByAttr(m.host, 'data-recued-exposure-lan-check')!;
    btn.click();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    btn.click();
    btn.click();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(started, 'the LAN check re-fired while one was already running').toBe(1);
    release!();
    await gate;
  });

  it('⛔⛔ a LAN check that THROWS leaves the reader\'s last verdict alone', async () => {
    // ⛔ A check that could not RUN says nothing about the port. Clearing the
    // verdict on a failed check would turn "we could not ask" into "it is not
    // reachable" — a false all-clear about an unencrypted listener on a public
    // address, which is the one direction this page must never fail in.
    const m = await mountWith({
      readLanPosture: async () => exposed,
      readLanReachedFromOutside: () => true,
      checkLanFromOutside: async () => { throw new Error('probe unavailable'); },
    });
    expect(m.text()).toContain('was reached from the internet');
    findByAttr(m.host, 'data-recued-exposure-lan-check')!.click();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(
      m.text(),
      'a failed check downgraded a port we KNOW was reached from the internet',
    ).toContain('was reached from the internet');
  });

  it('⚠ softens but does NOT reassure when the check could not get in', async () => {
    // "Did not get in" is not "safe": the listener is still on a public address
    // and a firewall rule is the only thing in front of it.
    const m = await mountWith({
      readLanPosture: async () => exposed,
      readLanReachedFromOutside: () => false,
    });
    expect(m.text()).toContain('something is blocking it');
    expect(m.text()).toContain('a public address');
  });

  it('⛔⛔ renders NOTHING when the server did not report the bind', async () => {
    // Absent is "nobody looked", never "the listener is local". A section
    // claiming the latter on the strength of not having asked is the mistake
    // D-272 spent a decision on.
    const m = await mountWith({});
    expect(m.text()).not.toContain('reachable from your own network');
  });

  it('⚠ offers a check ONLY where it could say something new', async () => {
    // With the listener on no public address there is nothing outside could
    // reach, so a check would spend five seconds confirming what the bind
    // already proved.
    const local = await mountWith({
      readLanPosture: async () => ({
        lanPort: 7717, publiclyRoutable: false, publicAddresses: [],
      }),
      checkLanFromOutside: async () => {},
    });
    expect(findByAttr(local.host, 'data-recued-exposure-lan-check')).toBeNull();

    const open = await mountWith({
      readLanPosture: async () => exposed,
      checkLanFromOutside: async () => {},
    });
    expect(findByAttr(open.host, 'data-recued-exposure-lan-check')).not.toBeNull();
  });

  it('⚠ the check reports the port it was asked about', async () => {
    const asked: number[] = [];
    const m = await mountWith({
      readLanPosture: async () => ({ ...exposed, lanPort: 9100 }),
      checkLanFromOutside: async (port: number) => { asked.push(port); },
    });
    findByAttr(m.host, 'data-recued-exposure-lan-check')!.click();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(asked).toEqual([9100]);
  });
});

/** ⚠ FOUND BY MUTATION (2026-09-17). The CELL click path is covered — its ack
 *  modal and its lockout modal both red when deleted. The PRESET click path,
 *  four lines away, had NONE of its four guards pinned: busy, is_current,
 *  requires_ddns and triggers_ws_lockout all survived.
 *
 *  ⛔ THE LOCKOUT ONE IS THE POINT. `maintenance` projects /ws to
 *  `{ lan: false, public: false }`, and the confirmation phrase is the only
 *  thing between a click and the owner losing the admin channel they are
 *  clicking in. The cell path that reaches the same state IS gated and IS
 *  tested; the preset path was gated and untested, which is one edit away from
 *  gated nowhere. */
describe('R26.2 Delta 1 — the preset click path is gated too', () => {
  it('⛔⛔ the maintenance preset opens the lockout modal instead of firing', async () => {
    const { host, mount, calls } = await setup();
    mount.clickPreset('maintenance');
    expect(
      calls.applyPreset,
      'maintenance fired with no confirmation — /ws goes fully off on one click',
    ).toHaveLength(0);
    expect(findByAttr(host, EXPOSURE_MODAL_ATTR)).not.toBeNull();
    expect(mount.getState().wsLockoutModal.kind).toBe('open');
  });

  it('⛔⛔ the phrase the owner types REACHES the rpc', async () => {
    // ⚠ Dropping it from the dispatch survived every test: the modal opens, the
    // owner types the phrase, the server refuses for want of it, and the modal
    // re-opens. A gate that cannot be satisfied reads as a broken page.
    const { mount, calls } = await setup();
    mount.clickPreset('maintenance');
    mount.setModalPhrase(WS_LOCKOUT_DISCONNECT_PHRASE);
    await mount.submitModal();
    expect(calls.applyPreset).toHaveLength(1);
    expect(calls.applyPreset[0]).toMatchObject({
      preset: 'maintenance',
      lockout_confirmation_phrase: WS_LOCKOUT_DISCONNECT_PHRASE,
    });
  });

  it('⛔ the preset that is ALREADY current does not fire an rpc', async () => {
    // A no-op write still emits an audit row, a broadcast and a listener
    // rebind — every client re-renders so the owner can click the preset they
    // are already on.
    const { mount, calls } = await setup();
    const current = mount.getState().model!.preset_rows.find((r) => r.is_current);
    expect(current, 'fixture drifted — no preset reads as current').toBeDefined();
    mount.clickPreset(current!.preset);
    expect(calls.applyPreset, 'the current preset re-fired').toHaveLength(0);
  });

  it('⛔ a preset that needs DDNS does not fire on a server without it', async () => {
    // The row renders disabled; this pins the HANDLER, because the disabled
    // attribute is a rendering choice and a keyboard or programmatic activation
    // reaches the handler either way.
    const { mount, calls } = await setup({ hasDdns: false });
    const needsDdns = mount.getState().model!.preset_rows.find((r) => r.requires_ddns);
    expect(needsDdns, 'fixture drifted — no preset requires DDNS here').toBeDefined();
    mount.clickPreset(needsDdns!.preset);
    expect(
      calls.applyPreset,
      'fired a preset the server will refuse for want of DDNS',
    ).toHaveLength(0);
  });

  it('⛔ neither a preset nor a cell fires while a write is in flight', async () => {
    // ⚠ DRIVEN THROUGH A PENDING RPC, not by setting a flag. `busy` is set by
    // `setBusy` around the dispatch, so a test that pokes the flag would prove
    // the guard reads a variable, not that the variable is ever true when a
    // second click arrives.
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const { mount, calls } = await setup({
      applyPresetHold: gate,
    });
    const target = mount.getState().model!.preset_rows.find(
      (r) => !r.is_current && !r.requires_ddns && !r.triggers_ws_lockout,
    );
    expect(target, 'fixture drifted — no directly-clickable preset').toBeDefined();
    mount.clickPreset(target!.preset);
    expect(mount.getState().busy).toBe(true);

    mount.clickPreset(target!.preset);
    mount.clickCell('webhooks', 'lan');
    expect(calls.applyPreset, 'a second preset click fired mid-write').toHaveLength(1);
    expect(calls.setPath, 'a cell click fired mid-write').toHaveLength(0);

    release!();
    await gate;
  });

  it('⛔⛔ no MODAL opens while a write is in flight', async () => {
    // ⚠ THIS IS THE ONLY THING THE CLICK-LEVEL `busy` GUARD UNIQUELY DOES, and
    // mutation is what showed it: deleting `if (busy) return` from
    // `onPresetClick` / `onCellClick` reddened NOTHING, because `fireDirect`
    // opens with `if (disposed || busy) return` and refuses the dispatch anyway.
    // One rule at two ends — the direct path is covered twice and the MODAL path
    // only once.
    //
    // ⛔ And the modal path is the one that matters. A lockout or ack modal
    // opened mid-write is a confirmation prompt about a grid that is being
    // rewritten underneath it: the owner types a phrase for a transition
    // computed from state the in-flight response is about to replace.
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const { mount, calls } = await setup({ applyPresetHold: gate });
    const target = mount.getState().model!.preset_rows.find(
      (r) => !r.is_current && !r.requires_ddns && !r.triggers_ws_lockout,
    );
    mount.clickPreset(target!.preset);
    expect(mount.getState().busy).toBe(true);

    mount.clickPreset('maintenance');
    expect(
      mount.getState().wsLockoutModal.kind,
      'the /ws lockout modal opened over an in-flight write',
    ).toBe('idle');

    mount.clickCell('mcp', 'public');
    expect(
      mount.getState().publicMcpModal.kind,
      'the public-MCP ack modal opened over an in-flight write',
    ).toBe('idle');

    expect(calls.applyPreset).toHaveLength(1);
    release!();
    await gate;
  });

  it('⛔ the controls are DISABLED while a write is in flight', async () => {
    // ⚠ THIS IS THE ENFORCEMENT THAT REACHES A USER, and the reason the
    // handler-level `busy` guard on `onCellClick` is untestable: the render
    // disables the input, so no click — real or driven — arrives at the handler
    // at all. Mutation proved the ordering: deleting `if (busy ...)` from
    // `onCellClick` reddens nothing, because the disabled input swallows the
    // click first and `fireDirect` refuses the dispatch after.
    //
    // ⇒ Three places enforce one rule. That is defensible for a destructive
    // action, but it means the handler guard is NOT what is keeping the page
    // honest — this is. If the render ever stops disabling, no other guard
    // produces a visible difference, and the owner clicks a live grid mid-write.
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const { host, mount } = await setup({ applyPresetHold: gate });
    // ⛔ A CELL THAT IS ENABLED AT REST, found rather than named. The first
    // version of this test asserted `webhooks.lan` was disabled during the
    // write — and it is disabled at rest too, for want of DDNS, so it passed
    // whether or not `busy` was consulted. Two rules agreeing on one fixture,
    // the same shape this sweep keeps finding, in the test written to close it.
    const liveCell = (() => {
      for (const row of mount.getState().model!.path_rows) {
        for (const bit of ['lan', 'public'] as const) {
          const id = `${row.path}.${bit}`;
          const el = findByAttr(host, EXPOSURE_CELL_ATTR, id) as
            | (FakeElement & { disabled?: boolean })
            | null;
          if (el && el.disabled !== true) return { id, disabled: el.disabled };
        }
      }
      return null;
    })();
    expect(liveCell, 'fixture drifted — every cell is already disabled at rest').not.toBeNull();

    const target = mount.getState().model!.preset_rows.find(
      (r) => !r.is_current && !r.requires_ddns && !r.triggers_ws_lockout,
    );
    mount.clickPreset(target!.preset);
    expect(mount.getState().busy).toBe(true);

    const cellOf = (id: string) =>
      findByAttr(host, EXPOSURE_CELL_ATTR, id) as
        | (FakeElement & { disabled?: boolean })
        | null;
    expect(
      liveCell!.disabled,
      `fixture drifted — ${liveCell!.id} was expected enabled at rest`,
    ).not.toBe(true);
    expect(
      cellOf(liveCell!.id)!.disabled,
      'a cell that was clickable at rest stayed clickable during a write',
    ).toBe(true);

    // ⚠ AND THE PRESET ROWS, which are disabled by a SEPARATE line. Mutation
    // treats them separately because they are separate: deleting `busy` from
    // the cell branch and from the preset branch are two different edits, and
    // the first test here caught only the first.
    const presetRow = findByAttr(host, EXPOSURE_PRESET_ROW_ATTR, target!.preset) as
      | (FakeElement & { children?: ArrayLike<FakeElement & { disabled?: boolean }> })
      | null;
    expect(
      presetRow?.children?.[0]?.disabled,
      'a preset stayed clickable during a write',
    ).toBe(true);

    release!();
    await gate;
  });
});

describe('Exposure grid guidance', () => {
  const allByAttr = (root: FakeElement, attr: string): FakeElement[] => [
    ...(root.hasAttribute(attr) ? [root] : []),
    ...root.children.flatMap(child => allByAttr(child, attr)),
  ];

  it('shares one explanation between the named table and the blocked Public switches', async () => {
    const { host, mount, calls } = await setup({ hasPublicAddress: false });
    const hints = allByAttr(host, EXPOSURE_GRID_GUIDANCE_ATTR);
    expect(hints).toHaveLength(1);
    expect(collectText(hints[0]!)).toContain('access from the internet');
    expect(collectText(hints[0]!)).toContain('Settings, Server, Hostnames');
    const hintId = hints[0]!.getAttribute('id')!;
    expect(hintId).not.toBe('');
    const table = findByAttr(host, 'aria-describedby', hintId)!;
    expect(table.tagName).toBe('TABLE');
    const label = findByAttr(host, 'id', table.getAttribute('aria-labelledby')!);
    expect(label?.textContent).toBe('What each part allows');
    expect(allByAttr(table, 'scope').map(node => node.getAttribute('scope'))).toEqual(['col', 'col', 'col']);
    for (const row of mount.getState().model!.path_rows) {
      const publicInput = findByAttr(host, EXPOSURE_CELL_ATTR, `${row.path}.public`)!;
      const lanInput = findByAttr(host, EXPOSURE_CELL_ATTR, `${row.path}.lan`)!;
      expect(publicInput.disabled).toBe(true);
      expect(publicInput.checked).toBe(row.resolution.public);
      expect(publicInput.getAttribute('aria-describedby')).toBe(hintId);
      expect(lanInput.disabled).toBe(false);
      expect(lanInput.checked).toBe(row.resolution.lan);
      expect(lanInput.getAttribute('aria-describedby')).toBeNull();
    }
    expect(calls.setPath).toEqual([]);
    mount.dispose();
  });

  it('omits the prerequisite explanation when the server permits Public access', async () => {
    const { host, mount } = await setup({ hasPublicAddress: true, hasDdns: false });
    await mount.refresh();
    expect(allByAttr(host, EXPOSURE_GRID_GUIDANCE_ATTR)).toEqual([]);
    for (const row of mount.getState().model!.path_rows) {
      const input = findByAttr(host, EXPOSURE_CELL_ATTR, `${row.path}.public`)!;
      expect(input.disabled).toBe(false);
      expect(input.getAttribute('aria-describedby')).toBeNull();
    }
    expect(findByAttr(host, 'aria-describedby')).toBeNull();
    mount.dispose();
  });

  it('lets an already-public path close while the other Public switches describe the missing address', async () => {
    const { host, mount, calls } = await setup({ hasPublicAddress: false,
      state: buildState({ resolution: resolution({ reception: { lan: false, public: true } }) }) });
    expect(allByAttr(host, EXPOSURE_GRID_GUIDANCE_ATTR)).toHaveLength(1);
    const reception = findByAttr(host, EXPOSURE_CELL_ATTR, 'reception.public')!;
    expect(reception.checked).toBe(true);
    expect(reception.disabled).toBe(false);
    expect(reception.getAttribute('aria-describedby')).toBeNull();
    expect(findByAttr(host, EXPOSURE_CELL_ATTR, 'health.public')?.getAttribute('aria-describedby')).not.toBeNull();
    mount.clickCell('reception', 'public');
    await mount.settle();
    expect(calls.setPath).toEqual([{ path: 'reception', resolution: { lan: false, public: false } }]);
    expect(findByAttr(host, EXPOSURE_CELL_ATTR, 'reception.public')?.disabled).toBe(true);
    expect(findByAttr(host, EXPOSURE_CELL_ATTR, 'reception.public')?.getAttribute('aria-describedby'))
      .toBe(findByAttr(host, EXPOSURE_GRID_GUIDANCE_ATTR)?.getAttribute('id'));
    mount.dispose();
  });
});

const deferredRead = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
type ExposureRead = Awaited<ReturnType<ExposureGetCaller>>;
const readResult = (): ExposureRead => ({ state: buildState(), apex_mode: 'redirect', has_public_address: false });
const mountReadPanel = (runGet: ExposureGetCaller, extra: Partial<MountExposurePanelOptions> = {}) => {
  const host = makeFakeElement('div');
  let broadcast: ((event: unknown) => void) | null = null;
  const noWrite = async (): Promise<ExposureMutationResponse> => { throw new Error('Unexpected exposure mutation'); };
  const mount = mountExposurePanel({
    host: host as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
    runGet, runApplyPreset: noWrite, runSetPathResolution: noWrite, runSetPublicMcpAck: noWrite,
    subscribe: ((_kind: string, cb: (event: unknown) => void) => { broadcast = cb; return () => {}; }) as never,
    ...extra,
  });
  return { host, mount, fireBroadcast: (next = buildState({ last_changed_at: 9_999 })) => broadcast?.({
    kind: 'exposure_changed', ...next, changed_at: next.last_changed_at, cursor: 1,
  }) };
};

describe('Exposure read recovery', () => {
  it('shares the pending mount read, including the legacy DDNS gate', async () => {
    const inventory = deferredRead<ExposureRead>();
    const ddns = deferredRead<boolean>();
    let reads = 0;
    let ddnsReads = 0;
    const { host, mount } = mountReadPanel(() => { reads += 1; return inventory.promise; }, {
      runHasDdns: () => { ddnsReads += 1; return ddns.promise; },
    });
    const first = mount.refresh();
    expect(mount.refresh()).toBe(first);
    expect(reads).toBe(1);
    expect(ddnsReads).toBe(1);
    expect(findByAttr(host, 'role', 'status')?.textContent).toBe('Loading exposure state…');
    inventory.resolve({ state: buildState(), apex_mode: 'redirect' });
    await Promise.resolve();
    expect(mount.refresh()).toBe(first);
    ddns.resolve(true);
    await first;
    expect(mount.getState().hasDdns).toBe(true);
    expect(findByAttr(host, EXPOSURE_PATH_ROW_ATTR, 'reception')).not.toBeNull();
    mount.dispose();
  });

  it('retires Retry immediately and shares one retry while advisory reads remain pending', async () => {
    const inventory = deferredRead<ExposureRead>();
    let reads = 0;
    let lanReads = 0;
    const { host, mount } = mountReadPanel(async () => {
      reads += 1;
      if (reads === 1) throw new Error('Initial read unavailable');
      return inventory.promise;
    }, {
      runHasDdns: () => new Promise(() => {}),
      readLanPosture: () => { lanReads += 1; return new Promise(() => {}); },
    });
    await mount.refresh();
    const oldRetry = findByAttr(host, EXPOSURE_RETRY_BTN_ATTR)!;
    expect(oldRetry.getAttribute('aria-label')).toBe('Retry loading exposure settings');
    oldRetry.click(); oldRetry.click();
    const retryRead = mount.refresh();
    expect(mount.refresh()).toBe(retryRead);
    expect(reads).toBe(2);
    expect(lanReads).toBe(2);
    expect(findByAttr(host, EXPOSURE_RETRY_BTN_ATTR)).toBeNull();
    expect(findByAttr(host, EXPOSURE_LOAD_ERROR_ATTR)).toBeNull();
    expect(findByAttr(host, 'role', 'status')?.getAttribute('aria-atomic')).toBe('true');
    inventory.resolve(readResult());
    await retryRead;
    oldRetry.click();
    expect(reads).toBe(2);
    expect(mount.getState().loadError).toBeNull();
    mount.dispose();
  });

  it('requires the current Retry after another failure and ignores it after disposal', async () => {
    let reads = 0;
    const { host, mount } = mountReadPanel(async () => {
      reads += 1;
      if (reads < 3) throw new Error('Read unavailable');
      return readResult();
    });
    await mount.refresh();
    const firstRetry = findByAttr(host, EXPOSURE_RETRY_BTN_ATTR)!;
    firstRetry.click();
    await mount.refresh();
    const currentRetry = findByAttr(host, EXPOSURE_RETRY_BTN_ATTR)!;
    expect(currentRetry).not.toBe(firstRetry);
    firstRetry.click();
    expect(reads).toBe(2);
    currentRetry.click();
    await mount.refresh();
    expect(reads).toBe(3);
    mount.dispose();
    currentRetry.click();
    await mount.refresh();
    expect(reads).toBe(3);
  });

  it('a pending read failure cannot hide a newer live recovery', async () => {
    const inventory = deferredRead<ExposureRead>();
    const { host, mount, fireBroadcast } = mountReadPanel(() => inventory.promise);
    const pending = mount.refresh();
    fireBroadcast();
    const cell = findByAttr(host, EXPOSURE_CELL_ATTR, 'reception.public');
    inventory.reject(new Error('Older read unavailable'));
    await pending;
    expect(mount.getState().state?.last_changed_at).toBe(9_999);
    expect(mount.getState().loadError).toBeNull();
    expect(findByAttr(host, EXPOSURE_CELL_ATTR, 'reception.public')).toBe(cell);
    expect(findByAttr(host, EXPOSURE_LOAD_ERROR_ATTR)).toBeNull();
    mount.dispose();
  });

  it('a complete live state can recover a failed initial read', async () => {
    const { host, mount, fireBroadcast } = mountReadPanel(async () => { throw new Error('Read unavailable'); });
    await mount.refresh();
    expect(findByAttr(host, EXPOSURE_LOAD_ERROR_ATTR)).not.toBeNull();
    fireBroadcast();
    expect(mount.getState().loadError).toBeNull();
    expect(findByAttr(host, EXPOSURE_LOAD_ERROR_ATTR)).toBeNull();
    expect(findByAttr(host, EXPOSURE_PATH_ROW_ATTR, 'reception')).not.toBeNull();
    mount.dispose();
  });

  it.each(['success', 'error'] as const)('ignores a disposed inventory %s', async outcome => {
    const inventory = deferredRead<ExposureRead>();
    const { host, mount } = mountReadPanel(() => inventory.promise);
    const pending = mount.refresh();
    mount.dispose();
    if (outcome === 'success') inventory.resolve(readResult());
    else inventory.reject(new Error('Late failure'));
    await pending;
    expect(host.children).toHaveLength(0);
  });

  it.each(['idle', 'confirm'] as const)('a late LAN reply preserves the %s controls', async phase => {
    const lan = deferredRead<Awaited<ReturnType<NonNullable<MountExposurePanelOptions['readLanPosture']>>>>();
    const { host, mount } = mountReadPanel(async () => readResult(), { readLanPosture: () => lan.promise });
    await mount.refresh();
    if (phase === 'confirm') mount.clickManagePublicMcp();
    const control = findByAttr(host, phase === 'confirm' ? EXPOSURE_MODAL_ATTR : EXPOSURE_CELL_ATTR);
    lan.resolve({ lanPort: 7717, publiclyRoutable: false, publicAddresses: [] });
    await lan.promise;
    expect(findByAttr(host, phase === 'confirm' ? EXPOSURE_MODAL_ATTR : EXPOSURE_CELL_ATTR)).toBe(control);
    expect(findByAttr(host, EXPOSURE_LAN_POSTURE_ATTR)).not.toBeNull();
    mount.dispose();
  });

  it('rejects an older LAN reply after a newer retry has supplied the posture', async () => {
    const oldLan = deferredRead<Awaited<ReturnType<NonNullable<MountExposurePanelOptions['readLanPosture']>>>>();
    let reads = 0;
    let lanReads = 0;
    const { host, mount } = mountReadPanel(async () => {
      if (++reads === 1) throw new Error('Initial read unavailable');
      return readResult();
    }, { readLanPosture: () => ++lanReads === 1 ? oldLan.promise
      : Promise.resolve({ lanPort: 7717, publiclyRoutable: true, publicAddresses: ['203.0.113.7'] }) });
    await mount.refresh();
    findByAttr(host, EXPOSURE_RETRY_BTN_ATTR)!.click();
    await mount.refresh();
    const current = findByAttr(host, EXPOSURE_LAN_POSTURE_ATTR);
    expect(current?.getAttribute(EXPOSURE_LAN_STATE_ATTR)).toBe('public');
    oldLan.resolve({ lanPort: 7717, publiclyRoutable: false, publicAddresses: [] });
    await oldLan.promise;
    expect(findByAttr(host, EXPOSURE_LAN_POSTURE_ATTR)).toBe(current);
    expect(findByAttr(host, EXPOSURE_LAN_STATE_ATTR)?.getAttribute(EXPOSURE_LAN_STATE_ATTR)).toBe('public');
    mount.dispose();
  });
});

/* ─── Mutation sweep of `settings/exposure-panel.ts`, 2026-09-17 ────────────
 *  21 mutations of the decision logic (copy branches, the monotonic broadcast
 *  guard, both click paths, the LAN check, dispatch routing); 20 caught.
 *
 *  The one survivor is `onCellClick`'s `if (busy || state === null) return`,
 *  specifically its `busy` half. It is REDUNDANT THREE TIMES OVER and cannot
 *  be distinguished by any test:
 *    1. the render sets `input.disabled = true` while busy, so the browser
 *       never delivers the click — and `clickCell` honours `disabled`, exactly
 *       as a real user's pointer does;
 *    2. `fireDirect` opens with `if (disposed || busy) return`, so the dispatch
 *       is refused even if the handler runs;
 *    3. the modal paths, which ARE uniquely the handler's, are covered by
 *       "no MODAL opens while a write is in flight" above.
 *  ⇒ Keep it (defence-in-depth on a destructive control) but know that (1) is
 *  what keeps the page honest: it is pinned here in both directions, and if the
 *  render ever stops disabling, nothing else produces a visible difference.
 *
 *  ⚠ The equivalent guard on `onPresetClick` is NOT redundant and IS pinned —
 *  its modal path (`maintenance` → the lockout phrase) reaches the handler.
 * ────────────────────────────────────────────────────────────────────────── */

