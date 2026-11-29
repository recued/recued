// Shell-frame Step 2 — the route-independent live-control bubble (the bell's
// twin). Lifted out of the chat header into shell chrome and MERGED with the
// D-186 session-grant "Active passes" surface. These tests pin: ambient
// visibility (hidden at idle), the combined `◉ N` count (running + grants), the
// DANGER tint when stalled, expand → RUNNING (Kill / Promote+Cancel) above
// GRANTS (Revoke) with control routing + non-terminal verdict notices, the
// debounced bus re-lists (execution `progress` ignored; contract-definition →
// grants), per-section gating on the caller, and clean teardown.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ActiveExecutionEntry,
  ChainRuleRow,
  ChatToolCallRecord,
  ExecutionActiveRequest,
  ExecutionActiveResponse,
  ExecutionSource,
  SessionGrantListResponse,
  SessionGrantView,
} from '@recued/contracts';

import { WEBCLIENT_DEFAULT_SUBSCRIPTIONS } from '../../realtime/subscriber.js';
import {
  mountLiveControlBubble,
  LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR,
  LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR,
  LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
  LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR,
  LIVE_CONTROL_BUBBLE_HOST_ATTR,
  LIVE_CONTROL_BUBBLE_CLOSE_ATTR,
  LIVE_CONTROL_BUBBLE_NOTICE_ATTR,
  LIVE_CONTROL_BUBBLE_PANEL_ATTR,
  LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR,
  LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
  LIVE_CONTROL_BUBBLE_TOGGLE_ATTR,
  LIVE_CONTROL_BUBBLE_TOOL_ROW_ATTR,
  type MountLiveControlBubbleOptions,
  type LiveControlActiveCaller,
  type LiveControlCancelCaller,
  type LiveControlChainsRevokeCaller,
  type LiveControlGrantsListCaller,
  type LiveControlGrantsRevokeCaller,
  type LiveControlKillCaller,
  type LiveControlPromoteCaller,
} from '../live-control-bubble.js';

const DISC = String.fromCodePoint(0x25c9); // ◉

// ── minimal fake DOM (same shape as the lifted chat-bubble test) ───────────
interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  type: string;
  disabled: boolean;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<() => void>>;
  readonly firstChild: FakeEl | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  remove(): void;
  contains(c: FakeEl | null): boolean;
  focus(): void;
  addEventListener(type: string, fn: () => void): void;
  click(): void;
}

interface FakeDoc {
  styleElements: FakeEl[];
  readonly activeElement: FakeEl | null;
  head: { querySelector(sel: string): FakeEl | null; appendChild(el: FakeEl): FakeEl };
  createElement(tag: string): FakeEl;
}

const makeFakeEl = (tag: string, onFocus: (el: FakeEl) => void): FakeEl => {
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    type: '',
    disabled: false,
    attrs: new Map(),
    children: [],
    parent: null,
    listeners: new Map(),
    get firstChild() {
      return el.children[0] ?? null;
    },
    setAttribute(k, v) {
      el.attrs.set(k, v);
    },
    getAttribute(k) {
      return el.attrs.get(k) ?? null;
    },
    hasAttribute(k) {
      return el.attrs.has(k);
    },
    appendChild(c) {
      c.parent = el;
      el.children.push(c);
      return c;
    },
    removeChild(c) {
      const idx = el.children.indexOf(c);
      if (idx < 0) throw new Error('removeChild: not a child');
      el.children.splice(idx, 1);
      c.parent = null;
      return c;
    },
    remove() {
      if (el.parent === null) return;
      const idx = el.parent.children.indexOf(el);
      if (idx >= 0) el.parent.children.splice(idx, 1);
      el.parent = null;
    },
    contains(c) {
      let candidate = c;
      while (candidate !== null) {
        if (candidate === el) return true;
        candidate = candidate.parent;
      }
      return false;
    },
    focus() {
      if (!el.disabled) onFocus(el);
    },
    addEventListener(type, fn) {
      const list = el.listeners.get(type) ?? [];
      list.push(fn);
      el.listeners.set(type, list);
    },
    click() {
      if (el.disabled) return;
      for (const fn of el.listeners.get('click') ?? []) fn();
    },
  };
  return el;
};

const makeFakeDocument = (): FakeDoc => {
  const styleElements: FakeEl[] = [];
  let activeElement: FakeEl | null = null;
  const matchSelector = (sel: string): { tag: string; attr: string } | null => {
    const m = sel.match(/^([\w-]+)\[([\w-]+)\]$/);
    return m === null ? null : { tag: m[1]!.toUpperCase(), attr: m[2]! };
  };
  return {
    styleElements,
    get activeElement() {
      return activeElement;
    },
    head: {
      querySelector(sel) {
        const parsed = matchSelector(sel);
        if (parsed === null) return null;
        return (
          styleElements.find(
            (s) => s.tagName === parsed.tag && s.attrs.has(parsed.attr),
          ) ?? null
        );
      },
      appendChild(el) {
        styleElements.push(el);
        return el;
      },
    },
    createElement: (tag) => makeFakeEl(tag, (el) => {
      activeElement = el;
    }),
  };
};

const collectByAttr = (root: FakeEl, attr: string, out: FakeEl[] = []): FakeEl[] => {
  if (root.attrs.has(attr)) out.push(root);
  for (const child of root.children) collectByAttr(child, attr, out);
  return out;
};

const tick = async (n = 8): Promise<void> => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

// ── fixtures ───────────────────────────────────────────────────────────────
const SOURCE: ExecutionSource = {
  channel: 'user',
  actor: 'user_self',
  user_id: 'owner_1',
  client_token_id: 'tok_1',
};

const runEntry = (
  overrides: Partial<ActiveExecutionEntry> = {},
): ActiveExecutionEntry => ({
  entry_kind: 'run',
  run_id: 'run_1',
  recipe_id: 'docs/normalize',
  step_id: 'extract',
  lane: 'local-heavy',
  state: 'running',
  origin: 'attended',
  source: SOURCE,
  started_at: 1_000,
  slot_acquired_at: 1_000,
  progress: { contract: 'silent', stalled: false },
  kill: { mechanism: 'sigkill', pid: 4242 },
  ...overrides,
});

const queuedEntry = (
  overrides: Partial<ActiveExecutionEntry> = {},
): ActiveExecutionEntry => ({
  entry_kind: 'queued-call',
  queued_call_id: 'qc_1',
  run_id: 'run_2',
  recipe_id: 'media/transcode',
  step_id: 'ffmpeg',
  lane: 'local-heavy',
  state: 'waiting_slot',
  origin: 'attended',
  source: SOURCE,
  started_at: 2_000,
  progress: { contract: 'silent', stalled: false },
  kill: { mechanism: 'abandon_await', run_id: 'run_2' },
  ...overrides,
});

const activeSnapshot = (
  entries: ActiveExecutionEntry[],
): ExecutionActiveResponse => ({ entries, lanes: [] });

const grantView = (
  overrides: Partial<SessionGrantView> = {},
): SessionGrantView => ({
  contract_id: 'sg_1',
  display_name: 'Batched approval — send-email (3 items)',
  grant_mode: 'batch',
  permits: { operation_ids: ['send-email'], connection_names: ['gmail'] },
  expiry_at: 100_000,
  remaining_ttl_ms: 60_000,
  uses_remaining: 2,
  member_count: 3,
  lifecycle_state: 'active',
  ...overrides,
});

const grantsSnapshot = (
  grants: SessionGrantView[],
): SessionGrantListResponse => ({ grants });

const ruleRow = (overrides: Partial<ChainRuleRow> = {}): ChainRuleRow => ({
  rule_id: 'cr_1',
  key_hash: 'key_1',
  words: 'Tell Ann the new time',
  members: [],
  deletes: [],
  created_at: 1_000,
  expires_at: 1_000 + 30 * 86_400_000,
  max_uses: 100,
  uses_remaining: 97,
  ...overrides,
});

interface MountInit {
  active?: ExecutionActiveResponse;
  grants?: SessionGrantListResponse;
  /** D-348 — the RULES section's rules; set ⇒ its callers are wired. */
  chains?: ChainRuleRow[];
  chainsRevokeCaller?: LiveControlChainsRevokeCaller;
  includeActiveCaller?: boolean;
  includeGrantsCaller?: boolean;
  /** Full override of the active caller (for soft-fail / per-call scripting). */
  activeCaller?: LiveControlActiveCaller;
  dismissToolCall?: MountLiveControlBubbleOptions['dismissToolCall'];
  reconnect?: MountLiveControlBubbleOptions['reconnect'];
  killCaller?: LiveControlKillCaller;
  cancelCaller?: LiveControlCancelCaller;
  promoteCaller?: LiveControlPromoteCaller;
  revokeCaller?: LiveControlGrantsRevokeCaller;
  now?: () => number;
}

const mountBubble = (init: MountInit = {}) => {
  const doc = makeFakeDocument();
  const host = doc.createElement('div');
  const listeners = new Map<string, Array<(e: { kind: string; [k: string]: unknown }) => void>>();

  let activeCurrent: ExecutionActiveResponse = init.active ?? activeSnapshot([]);
  let grantsCurrent: SessionGrantListResponse = init.grants ?? grantsSnapshot([]);
  let chainsCurrent: ChainRuleRow[] = init.chains ?? [];
  const chainsListCaller = vi.fn(async () => ({ rules: chainsCurrent }));
  const chainsRevokeCaller = init.chainsRevokeCaller ?? (vi.fn(async () => ({})) as LiveControlChainsRevokeCaller);

  const activeCaller: LiveControlActiveCaller =
    init.activeCaller ??
    vi.fn(async (_req: ExecutionActiveRequest) => activeCurrent);
  const grantsListCaller: LiveControlGrantsListCaller = vi.fn(
    async () => grantsCurrent,
  );
  const killCaller =
    init.killCaller ??
    (vi.fn(async () => ({ status: 'killed' as const })) as LiveControlKillCaller);
  const cancelCaller =
    init.cancelCaller ??
    (vi.fn(
      async () => ({ status: 'cancelled_before_dispatch' as const }),
    ) as LiveControlCancelCaller);
  const promoteCaller =
    init.promoteCaller ??
    (vi.fn(
      async () => ({ status: 'promoted' as const }),
    ) as LiveControlPromoteCaller);
  const revokeCaller =
    init.revokeCaller ?? (vi.fn(async () => grantView()) as LiveControlGrantsRevokeCaller);

  const mount = mountLiveControlBubble({
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    subscribe: ((kind: string, listener: (e: { kind: string }) => void) => {
      const list = listeners.get(kind) ?? [];
      list.push(listener);
      listeners.set(kind, list);
      return () => {
        const cur = listeners.get(kind) ?? [];
        listeners.set(kind, cur.filter((fn) => fn !== listener));
      };
    }) as never,
    ...(init.includeActiveCaller === false ? {} : { activeCaller }),
    ...(init.includeGrantsCaller === false ? {} : { grantsListCaller }),
    killCaller,
    cancelCaller,
    promoteCaller,
    grantsRevokeCaller: revokeCaller,
    ...(init.chains !== undefined ? { chainsListCaller, chainsRevokeCaller } : {}),
    activeRefreshDebounceMs: 0,
    ...(init.dismissToolCall ? { dismissToolCall: init.dismissToolCall } : {}),
    ...(init.reconnect ? { reconnect: init.reconnect } : {}),
    ...(init.now !== undefined ? { now: init.now } : {}),
  });

  return {
    doc,
    host,
    mount,
    callers: { activeCaller, grantsListCaller, killCaller, cancelCaller, promoteCaller, revokeCaller, chainsListCaller, chainsRevokeCaller },
    setActive: (entries: ActiveExecutionEntry[]) => {
      activeCurrent = activeSnapshot(entries);
    },
    setGrants: (grants: SessionGrantView[]) => {
      grantsCurrent = grantsSnapshot(grants);
    },
    setChains: (rules: ChainRuleRow[]) => {
      chainsCurrent = rules;
    },
    /** Every kind the bubble listens to now. */
    subscribedKinds: (): string[] => [...listeners.entries()].filter(([, fns]) => fns.length > 0).map(([kind]) => kind),
    fire: (kind: string, event: Record<string, unknown> = {}) => {
      for (const fn of listeners.get(kind) ?? []) fn({ kind, ...event });
    },
    listenerCount: (kind: string) => (listeners.get(kind) ?? []).length,
    toggle: (): FakeEl | null =>
      collectByAttr(host, LIVE_CONTROL_BUBBLE_TOGGLE_ATTR)[0] ?? null,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('durable tool calls in the live bubble', () => {
  const call: ChatToolCallRecord = {
    message_id: 'tool:one', session_id: 'chat-one', turn_id: 'turn-one',
    tool_name: 'recued/research', run_id: 'run_1', state: 'running',
    started_at: 1_000, updated_at: 2_000, last_signal_at: 2_000,
  };

  it('counts a linked live run once, refreshes progress, and replaces its controls after reconnect', async () => {
    let snapshot: ExecutionActiveResponse = { entries: [runEntry()], lanes: [], tool_calls: [call] };
    let reconnect!: () => void;
    const unsubscribe = vi.fn();
    const h = mountBubble({ activeCaller: async () => snapshot, now: () => 10_000,
      reconnect: listener => { reconnect = listener; return unsubscribe; },
      dismissToolCall: async () => ({ dismissed: true }),
    });
    await h.mount.whenLoaded();
    expect(h.toggle()?.textContent).toBe(`${DISC} 1`);
    h.toggle()!.click();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_TOOL_ROW_ATTR)).toHaveLength(1);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR)).toHaveLength(1);
    snapshot = { ...snapshot, tool_calls: [{ ...call, last_signal_at: 9_000 }] };
    h.fire('execution', { op: 'progress' });
    await h.mount.whenLoaded();
    expect(h.mount.getToolCalls()[0]?.last_signal_at).toBe(9_000);

    snapshot = { entries: [], lanes: [], tool_calls: [{ ...call, state: 'interrupted' }] };
    reconnect();
    await h.mount.whenLoaded();
    const row = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_TOOL_ROW_ATTR)[0]!;
    expect(row.children.some(child => child.textContent.includes('Stopped part-way. Recued does not know what happened'))).toBe(true);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR)).toHaveLength(0);
    const controls = row.children.find(child => child.className === 'lc-row-controls')!;
    expect(controls.children.find(child => child.textContent === 'Open chat')?.getAttribute('href'))
      .toBe('#chat/session/chat-one');
    expect(controls.children.find(child => child.textContent === 'Mark as looked at')).toBeDefined();
    h.mount.dispose();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('names each call in the chat\'s own words, and its buttons by that name, where it showed the tool\'s', async () => {
    const snapshot: ExecutionActiveResponse = { entries: [runEntry()], lanes: [], tool_calls: [
      { ...call, message_id: 'tool:digest', tool_name: 'recued-core/weekly-digest', recipe_name: 'Weekly digest' },
      { ...call, message_id: 'tool:event', tool_name: 'calendar.update', run_id: 'run_2', state: 'interrupted' },
      // An app's call, or one an older server recorded: nothing names it but its tool.
      { ...call, message_id: 'tool:app', tool_name: 'recued_op_hubspot_deal_search', run_id: 'run_3', state: 'held' },
    ] };
    const h = mountBubble({ activeCaller: async () => snapshot, now: () => 10_000,
      dismissToolCall: async () => ({ dismissed: true }) });
    await h.mount.whenLoaded();
    h.toggle()!.click();
    const rows = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_TOOL_ROW_ATTR);
    expect(rows.map(row => row.children.find(child => child.className === 'lc-row-title')?.textContent))
      .toEqual(['Run “Weekly digest”', 'Change a calendar event', 'recued_op_hubspot_deal_search']);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR).map(button => button.getAttribute('aria-label')))
      .toEqual(['Kill Run “Weekly digest” (run_1)']);
    expect(collectByAttr(h.host, 'data-recued-tool-call-review').map(button => button.getAttribute('aria-label')))
      .toEqual(['Mark as looked at Change a calendar event (tool:event)']);
    h.mount.dispose();
  });

  it('loads interrupted work on a fresh page and dismisses it only after an explicit review', async () => {
    let snapshot: ExecutionActiveResponse = { entries: [], lanes: [], tool_calls: [{ ...call, state: 'interrupted' }] };
    const dismiss = vi.fn(async () => {
      snapshot = { entries: [], lanes: [], tool_calls: [] };
      return { dismissed: true };
    });
    const h = mountBubble({ activeCaller: async () => snapshot, dismissToolCall: dismiss });
    await h.mount.whenLoaded();
    expect(h.toggle()).not.toBeNull();
    expect(dismiss).not.toHaveBeenCalled();
    h.toggle()!.click();
    const review = collectByAttr(h.host, 'data-recued-tool-call-review')[0]!;
    review.click();
    review.click();
    await tick();
    expect(dismiss).toHaveBeenCalledExactlyOnceWith({ session_id: 'chat-one', message_id: 'tool:one' });
    expect(h.toggle()).toBeNull();
    expect(h.callers.killCaller).not.toHaveBeenCalled();
    h.mount.dispose();
  });
});

describe('live-control bubble — ambient visibility + count', () => {
  it('keeps the narrow panel contained and every action at least 36px', () => {
    const h = mountBubble();
    const styles = h.doc.styleElements[0]?.textContent ?? '';
    expect(styles).toContain(
      `[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] {\n  pointer-events: auto;\n  box-sizing: border-box;`,
    );
    expect(styles).toContain(
      `[${LIVE_CONTROL_BUBBLE_CLOSE_ATTR}] {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 36px;\n  height: 36px;`,
    );
    expect(styles).toContain(
      `[${LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR}],\n[${LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR}],\n[${LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR}],\n[data-recued-tool-call-review],\n[data-recued-tool-call-link] {\n  min-width: 36px;\n  min-height: 36px;`,
    );
    h.mount.dispose();
  });

  it('treats a reduced document without activeElement as unfocused', () => {
    const doc = makeFakeDocument();
    const host = doc.createElement('div');
    const reducedDocument = {
      head: doc.head,
      createElement: doc.createElement,
    } as unknown as Document;

    const mount = mountLiveControlBubble({
      host: host as unknown as HTMLElement,
      document: reducedDocument,
    });

    expect(collectByAttr(host, LIVE_CONTROL_BUBBLE_HOST_ATTR)).toHaveLength(1);
    mount.dispose();
  });

  it('renders nothing while idle (no running, no grants)', async () => {
    const h = mountBubble();
    await tick();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_TOGGLE_ATTR)).toHaveLength(0);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_HOST_ATTR)).toHaveLength(1);
    h.mount.dispose();
  });

  it('shows the combined ◉ N counter (running + grants) once loaded', async () => {
    const h = mountBubble({
      active: activeSnapshot([runEntry(), queuedEntry()]),
      grants: grantsSnapshot([grantView()]),
    });
    await tick();
    const toggle = h.toggle();
    expect(toggle).not.toBeNull();
    expect(toggle!.textContent).toBe([DISC, '3'].join(' '));
    expect(toggle!.getAttribute('aria-expanded')).toBe('false');
    h.mount.dispose();
  });

  it('tints the collapsed counter to DANGER when an entry is stalled', async () => {
    const h = mountBubble({
      active: activeSnapshot([
        runEntry({ progress: { contract: 'silent', stalled: true } }),
      ]),
    });
    await tick();
    expect(h.toggle()!.getAttribute('data-stalled')).toBe('true');
    h.mount.dispose();
  });
});

describe('live-control bubble — RUNNING section', () => {
  it('moves focus into the panel on open and back to the trigger on close', async () => {
    const h = mountBubble({ active: activeSnapshot([runEntry()]) });
    await tick();
    const toggle = h.toggle()!;
    toggle.focus();
    toggle.click();
    await tick();

    const close = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_CLOSE_ATTR,
    )[0]!;
    expect(h.doc.activeElement).toBe(close);

    close.click();
    expect(h.doc.activeElement).toBe(h.toggle());
    h.mount.dispose();
  });

  it('expands to per-entry rows with the right controls and routes Kill', async () => {
    const h = mountBubble({ active: activeSnapshot([runEntry(), queuedEntry()]) });
    await tick();
    h.toggle()!.click();
    await tick();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_PANEL_ATTR)).toHaveLength(1);
    const rows = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR);
    expect(rows).toHaveLength(2);
    const controls = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR);
    const actions = controls.map((c) => c.getAttribute(LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR));
    // a run → Kill; a queued call → Promote + Cancel
    expect(actions).toEqual(['kill', 'promote', 'cancel']);
    expect(controls.map((control) => control.getAttribute('aria-label'))).toEqual([
      'Kill docs/normalize · extract (run_1)',
      'Promote media/transcode · ffmpeg (qc_1)',
      'Cancel media/transcode · ffmpeg (qc_1)',
    ]);

    const kill = controls.find((c) => c.getAttribute(LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR) === 'kill');
    kill!.click();
    await tick();
    expect(h.callers.killCaller).toHaveBeenCalledWith({ run_id: 'run_1' });
  });

  it('names each running recipe as the owner knows it, and its buttons so (owner, 2026-11-13)', async () => {
    const h = mountBubble({ active: activeSnapshot([
      runEntry({ recipe_name: 'Normalize documents', step_name: 'Convert to text' }),
      // Passed in with its run: a one-off, by the name it came with, never an installed recipe's.
      queuedEntry({ recipe_inline: true, intent: 'Transcode the clip' }),
    ]) });
    await tick();
    h.toggle()!.click();
    await tick();
    const rows = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR);
    expect(rows.map(row => row.children.find(child => child.className === 'lc-row-title')?.textContent))
      .toEqual(['Normalize documents · Convert to text', 'One-off recipe “Transcode the clip”']);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR).map((control) => control.getAttribute('aria-label')))
      .toEqual([
        'Kill Normalize documents · Convert to text (run_1)',
        'Promote One-off recipe “Transcode the clip” (qc_1)',
        'Cancel One-off recipe “Transcode the clip” (qc_1)',
      ]);
    h.mount.dispose();
  });

  it('routes Promote and Cancel to the queued-call id', async () => {
    const h = mountBubble({ active: activeSnapshot([queuedEntry()]) });
    await tick();
    h.toggle()!.click();
    await tick();
    const controls = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR);
    controls.find((c) => c.getAttribute(LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR) === 'promote')!.click();
    await tick();
    expect(h.callers.promoteCaller).toHaveBeenCalledWith({ queued_call_id: 'qc_1' });
    controls.find((c) => c.getAttribute(LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR) === 'cancel')!.click();
    await tick();
    expect(h.callers.cancelCaller).toHaveBeenCalledWith({ queued_call_id: 'qc_1' });
  });

  it('moves focus to the next run control after the focused action retires', async () => {
    let entries = [
      runEntry({ run_id: 'run_1' }),
      runEntry({ run_id: 'run_2' }),
    ];
    let resolveKill!: () => void;
    const killPending = new Promise<void>((resolve) => {
      resolveKill = resolve;
    });
    const killCaller = vi.fn(async ({ run_id }: { run_id: string }) => {
      await killPending;
      entries = entries.filter((entry) => entry.run_id !== run_id);
      return { status: 'killed' as const };
    });
    const h = mountBubble({
      activeCaller: vi.fn(async () => activeSnapshot(entries)),
      killCaller,
    });
    await tick();
    h.toggle()!.click();
    await tick();
    const first = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
    ).find((control) => control.getAttribute('data-id') === 'run_1')!;
    first.focus();
    first.click();
    await tick();

    const busy = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
    ).find((control) => control.getAttribute('data-id') === 'run_1')!;
    expect(busy).not.toBe(first);
    expect(busy.textContent).toBe('Killing…');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.disabled).toBe(false);
    expect(h.doc.activeElement).toBe(busy);
    busy.click();
    busy.click();
    expect(killCaller).toHaveBeenCalledTimes(1);

    resolveKill();
    await tick(16);

    const next = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
    ).find((control) => control.getAttribute('data-id') === 'run_2')!;
    expect(h.doc.activeElement).toBe(next);
    h.mount.dispose();
  });

  it('surfaces a non-terminal verdict as a notice', async () => {
    const h = mountBubble({
      active: activeSnapshot([runEntry()]),
      killCaller: vi.fn(
        async () => ({ status: 'already_terminal' as const }),
      ) as LiveControlKillCaller,
    });
    await tick();
    h.toggle()!.click();
    await tick();
    collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR)[0]!.click();
    await tick();
    const notices = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_NOTICE_ATTR);
    expect(notices.some((n) => n.textContent.includes('already finished'))).toBe(true);
  });

  it('clears a drained RUNNING notice even while GRANTS stays populated', async () => {
    const h = mountBubble({
      active: activeSnapshot([runEntry()]),
      grants: grantsSnapshot([grantView()]),
      killCaller: vi.fn(
        async () => ({ status: 'already_terminal' as const }),
      ) as LiveControlKillCaller,
    });
    await tick();
    h.toggle()!.click();
    await tick();
    const runningNotice = (): boolean =>
      collectByAttr(h.host, LIVE_CONTROL_BUBBLE_NOTICE_ATTR).some(
        (n) => n.getAttribute(LIVE_CONTROL_BUBBLE_NOTICE_ATTR) === 'running',
      );
    // Kill → a stale RUNNING verdict notice.
    collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR)[0]!.click();
    await tick();
    expect(runningNotice()).toBe(true);
    // RUNNING drains while GRANTS persists — the bubble stays visible (a grant
    // remains) but the stale running notice must be gone (per-section clear)…
    h.setActive([]);
    h.fire('execution', { op: 'retired' });
    await tick();
    expect(h.toggle()).not.toBeNull();
    expect(runningNotice()).toBe(false);
    // …and a NEW running entry shows no leftover notice.
    h.setActive([runEntry({ run_id: 'run_9' })]);
    h.fire('execution', { op: 'start' });
    await tick();
    expect(runningNotice()).toBe(false);
    h.mount.dispose();
  });

  it('re-enables the control after the post-action re-list soft-fails', async () => {
    let calls = 0;
    const h = mountBubble({
      // boot returns one entry; the post-kill re-list throws (soft-fail).
      activeCaller: vi.fn(async () => {
        calls += 1;
        if (calls >= 2) throw new Error('relist failed');
        return activeSnapshot([runEntry()]);
      }) as LiveControlActiveCaller,
      includeGrantsCaller: false,
    });
    await tick();
    h.toggle()!.click();
    await tick();
    const kill = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR)[0]!;
    kill.click();
    await tick();
    // The soft-failed re-list kept the prior list, so the row + button persist;
    // the button must be re-enabled (not stuck disabled) once the action settles.
    const after = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((b) => b.disabled === false)).toBe(true);
    h.mount.dispose();
  });
});

describe('live-control bubble — GRANTS section', () => {
  it('expands to grant rows (Active passes above? RUNNING first) and routes Revoke', async () => {
    const h = mountBubble({
      active: activeSnapshot([runEntry()]),
      grants: grantsSnapshot([grantView(), grantView({ contract_id: 'sg_2', display_name: 'Open pass' })]),
    });
    await tick();
    h.toggle()!.click();
    await tick();
    // RUNNING renders above GRANTS — the running row precedes the grant rows.
    const panel = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_PANEL_ATTR)[0]!;
    const runningRows = collectByAttr(panel, LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR);
    const grantRows = collectByAttr(panel, LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR);
    expect(runningRows).toHaveLength(1);
    expect(grantRows).toHaveLength(2);

    const revoke = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR)[0]!;
    expect(revoke.getAttribute('aria-label')).toBe(
      'Revoke Batched approval — send-email (3 items) (sg_1)',
    );
    revoke.click();
    await tick();
    expect(h.callers.revokeCaller).toHaveBeenCalledWith({ contract_id: 'sg_1' });
  });

  it('says what a pass lets through by the name the server gave it, never its id', async () => {
    const h = mountBubble({
      grants: grantsSnapshot([grantView({ display_name: 'Batched approval — Send mail (3 items)', permit_names: ['Send mail'] })]),
    });
    await tick();
    h.toggle()!.click();
    await tick();
    const [row] = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR);
    const text = row!.children.map((child) => child.textContent).join(' ');
    expect(text).toContain('Send mail via gmail');
    expect(text).not.toContain('send-email');
  });

  it('D-177 N.15 — shows a kind pass by its words, not its internal op', async () => {
    const h = mountBubble({
      grants: grantsSnapshot([grantView({
        display_name: 'Allowed in this chat — Add a task', grant_mode: 'kind',
        permits: { ingredient_ids: ['recued:tier1'], operation_ids: ['work.create:task'] },
        uses_remaining: 80, max_uses: 100, member_count: undefined,
      })]),
    });
    await tick();
    h.toggle()!.click();
    await tick();
    const [row] = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR);
    const [title, meta] = row!.children.map((child) => child.textContent);
    expect(title).toBe('Allowed in this chat — Add a task');
    // Its mode, then straight to its time: no op between them.
    expect(meta).toMatch(/^one kind · (expires in \S+|expiring) · 80\/100 uses left$/);
  });

  it('keeps a pending revoke focused and guarded until its row retires', async () => {
    let resolveRevoke!: () => void;
    const revokePending = new Promise<void>((resolve) => {
      resolveRevoke = resolve;
    });
    let h!: ReturnType<typeof mountBubble>;
    const revokeCaller = vi.fn(async ({ contract_id }: { contract_id: string }) => {
      await revokePending;
      h.setGrants([grantView({ contract_id: 'sg_2' })]);
      return grantView({ contract_id });
    });
    h = mountBubble({
      grants: grantsSnapshot([
        grantView({ contract_id: 'sg_1' }),
        grantView({ contract_id: 'sg_2' }),
      ]),
      revokeCaller,
    });
    await tick();
    h.toggle()!.click();
    await tick();

    const first = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
    )[0]!;
    first.focus();
    first.click();
    await tick();

    const busy = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
    )[0]!;
    expect(busy.textContent).toBe('Revoking…');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.disabled).toBe(false);
    expect(h.doc.activeElement).toBe(busy);
    busy.click();
    busy.click();
    expect(revokeCaller).toHaveBeenCalledTimes(1);

    resolveRevoke();
    await tick(16);
    const successor = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
    )[0]!;
    expect(successor.getAttribute('data-id')).toBe('sg_2');
    expect(h.doc.activeElement).toBe(successor);
    h.mount.dispose();
  });

  it('surfaces a revoke failure as a grants notice', async () => {
    const h = mountBubble({
      grants: grantsSnapshot([grantView()]),
      revokeCaller: vi.fn(async () => {
        throw new Error('pass not found');
      }) as LiveControlGrantsRevokeCaller,
    });
    await tick();
    h.toggle()!.click();
    await tick();
    collectByAttr(h.host, LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR)[0]!.click();
    await tick();
    const notices = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_NOTICE_ATTR);
    expect(notices.some((n) => n.textContent.includes('pass not found'))).toBe(true);
  });
});

describe('live-control bubble — bus liveness', () => {
  it('preserves exact run-control focus through a live re-list', async () => {
    const h = mountBubble({ active: activeSnapshot([runEntry()]) });
    await tick();
    h.toggle()!.click();
    await tick();
    const before = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
    )[0]!;
    before.focus();

    h.fire('execution', { op: 'start' });
    await tick();

    const after = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
    )[0]!;
    expect(after).not.toBe(before);
    expect(h.doc.activeElement).toBe(after);
    h.mount.dispose();
  });

  it('preserves exact grant-control focus through a live re-list', async () => {
    const h = mountBubble({ grants: grantsSnapshot([grantView()]) });
    await tick();
    h.toggle()!.click();
    await tick();
    const before = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
    )[0]!;
    before.focus();

    h.fire('contract.contract_definition_changed', {});
    await tick();

    const after = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
    )[0]!;
    expect(after).not.toBe(before);
    expect(h.doc.activeElement).toBe(after);
    h.mount.dispose();
  });

  it('moves focus to the next grant control after the focused pass retires', async () => {
    const h = mountBubble({
      grants: grantsSnapshot([
        grantView({ contract_id: 'sg_1' }),
        grantView({ contract_id: 'sg_2' }),
      ]),
    });
    await tick();
    h.toggle()!.click();
    await tick();
    const first = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
    )[0]!;
    first.focus();

    h.setGrants([grantView({ contract_id: 'sg_2' })]);
    h.fire('contract.contract_definition_changed', {});
    await tick();

    const next = collectByAttr(
      h.host,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
    )[0]!;
    expect(next.getAttribute('data-id')).toBe('sg_2');
    expect(h.doc.activeElement).toBe(next);
    h.mount.dispose();
  });

  it('re-lists running off a non-progress execution delta; ignores progress', async () => {
    const h = mountBubble({ active: activeSnapshot([]) });
    await tick();
    expect(h.toggle()).toBeNull(); // idle
    const callsBefore = (h.callers.activeCaller as ReturnType<typeof vi.fn>).mock.calls.length;

    // A progress tick must NOT trigger a re-list.
    h.fire('execution', { op: 'progress' });
    await tick();
    expect((h.callers.activeCaller as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);

    // A membership change does — and the bubble appears.
    h.setActive([runEntry()]);
    h.fire('execution', { op: 'start' });
    await tick();
    expect((h.callers.activeCaller as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(callsBefore);
    expect(h.toggle()).not.toBeNull();
  });

  it('re-lists grants off a contract.contract_definition_changed delta', async () => {
    const h = mountBubble({ grants: grantsSnapshot([]) });
    await tick();
    expect(h.toggle()).toBeNull();
    h.setGrants([grantView()]);
    h.fire('contract.contract_definition_changed', {});
    await tick();
    expect(h.toggle()!.textContent).toBe([DISC, '1'].join(' '));
    h.mount.dispose();
  });

  it('disappears + collapses once everything drains', async () => {
    const h = mountBubble({ active: activeSnapshot([runEntry()]) });
    await tick();
    h.toggle()!.click(); // expand
    await tick();
    expect(h.mount.isOpen()).toBe(true);
    h.setActive([]);
    h.fire('execution', { op: 'retired' });
    await tick();
    expect(h.toggle()).toBeNull();
    expect(h.mount.isOpen()).toBe(false);
    h.mount.dispose();
  });
});

describe('live-control bubble — section gating + teardown', () => {
  it('renders only RUNNING when no grants caller is wired', async () => {
    const h = mountBubble({
      includeGrantsCaller: false,
      active: activeSnapshot([runEntry()]),
    });
    await tick();
    h.toggle()!.click();
    await tick();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR)).toHaveLength(1);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR)).toHaveLength(0);
    expect(h.listenerCount('contract.contract_definition_changed')).toBe(0);
    h.mount.dispose();
  });

  it('renders only GRANTS when no active caller is wired', async () => {
    const h = mountBubble({
      includeActiveCaller: false,
      grants: grantsSnapshot([grantView()]),
    });
    await tick();
    h.toggle()!.click();
    await tick();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR)).toHaveLength(1);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR)).toHaveLength(0);
    expect(h.listenerCount('execution')).toBe(0);
    h.mount.dispose();
  });

  it('dispose removes the bubble host and stops re-listing on bus deltas', async () => {
    const h = mountBubble({ active: activeSnapshot([runEntry()]) });
    await tick();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_HOST_ATTR)).toHaveLength(1);
    h.mount.dispose();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_HOST_ATTR)).toHaveLength(0);
    const callsAfterDispose = (h.callers.activeCaller as ReturnType<typeof vi.fn>).mock.calls.length;
    h.fire('execution', { op: 'start' });
    await tick();
    expect((h.callers.activeCaller as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsAfterDispose);
  });
});

describe('live-control bubble — RULES section (D-348)', () => {
  const NOW = 5_000;
  const until = (rule: ChainRuleRow): string => new Date(rule.expires_at).toLocaleDateString();

  it('lists each live rule by the words it is for, with its uses left and until when, and counts it', async () => {
    const first = ruleRow();
    const h = mountBubble({ chains: [first, ruleRow({ rule_id: 'cr_2', words: undefined, uses_remaining: 100 })], now: () => NOW });
    await tick();
    expect(h.toggle()!.textContent).toBe([DISC, '2'].join(' '));
    h.toggle()!.click();
    await tick();
    const rows = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR);
    expect(rows.map((row) => row.getAttribute(LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR))).toEqual(['cr_1', 'cr_2']);
    expect(rows[0]!.children.map((child) => child.textContent).slice(0, 2)).toEqual([
      '“Tell Ann the new time”', ['97 of 100 left', ['until', until(first)].join(' ')].join(' · '),
    ]);
    // Words that could not be opened read as what the rule is.
    expect(rows[1]!.children[0]!.textContent).toBe('A request you repeat');
    h.mount.dispose();
  });

  it('D-409 slice 3 — a recipe\'s rule reads by the recipe and how it is started, never as words you asked', async () => {
    const h = mountBubble({
      chains: [
        ruleRow({ rule_id: 'cr_hand', words: 'Reply to the landlord', recipe: { recipe_id: 'reply', started: 'by_hand' } }),
        ruleRow({ rule_id: 'cr_cron', words: 'File the bill', recipe: { recipe_id: 'file-bill', started: 'schedule' } }),
        ruleRow({ rule_id: 'cr_auto', words: undefined, recipe: { recipe_id: 'watch-mail', started: 'reactive' } }),
      ],
      now: () => NOW,
    });
    await tick();
    h.toggle()!.click();
    await tick();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR).map((row) => row.children[0]!.textContent)).toEqual([
      'Reply to the landlord, when you run it yourself', 'File the bill, on its schedule', 'watch-mail, when it runs by itself',
    ]);
    h.mount.dispose();
  });

  it('a rule that ran out, expired or ended is not live, and shows nothing', async () => {
    const h = mountBubble({
      chains: [ruleRow({ uses_remaining: 0 }), ruleRow({ rule_id: 'cr_2', expires_at: NOW }), ruleRow({ rule_id: 'cr_3', revoked_at: 4_000 })],
      now: () => NOW,
    });
    await tick();
    expect(h.toggle()).toBeNull();
    h.mount.dispose();
  });

  it('End asks once more: Keep keeps it, End for good ends it, and its row drops', async () => {
    let h!: ReturnType<typeof mountBubble>;
    const chainsRevokeCaller = vi.fn(async () => {
      h.setChains([]);
      return {};
    });
    h = mountBubble({ chains: [ruleRow()], chainsRevokeCaller, now: () => NOW });
    await tick();
    h.toggle()!.click();
    await tick();
    const controls = () => collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR);
    expect(controls().map((c) => c.textContent)).toEqual(['End']);
    controls()[0]!.click();
    await tick();
    expect(controls().map((c) => [c.getAttribute(LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR), c.textContent])).toEqual([
      ['end-confirm', 'End for good'], ['keep', 'Keep'],
    ]);
    // Focus moves to what it asks, and back to End when kept.
    expect(h.doc.activeElement).toBe(controls()[0]);
    controls()[1]!.click();
    await tick();
    expect(controls().map((c) => c.textContent)).toEqual(['End']);
    expect(h.doc.activeElement).toBe(controls()[0]);
    expect(chainsRevokeCaller).not.toHaveBeenCalled();
    controls()[0]!.click();
    await tick();
    controls()[0]!.click();
    await tick(16);
    expect(chainsRevokeCaller).toHaveBeenCalledTimes(1);
    expect(chainsRevokeCaller).toHaveBeenCalledWith({ rule_id: 'cr_1' });
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR)).toHaveLength(0);
    expect(h.toggle()).toBeNull();
    h.mount.dispose();
  });

  it('an end that fails says so in its section, and the rule stays', async () => {
    const h = mountBubble({
      chains: [ruleRow()],
      chainsRevokeCaller: vi.fn(async () => { throw new Error('rule not found'); }) as LiveControlChainsRevokeCaller,
      now: () => NOW,
    });
    await tick();
    h.toggle()!.click();
    await tick();
    collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR)[0]!.click();
    await tick();
    collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR)[0]!.click();
    await tick(16);
    const notices = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_NOTICE_ATTR);
    expect(notices.map((n) => [n.getAttribute(LIVE_CONTROL_BUBBLE_NOTICE_ATTR), n.textContent.includes('rule not found')]))
      .toEqual([['chains', true]]);
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR)).toHaveLength(1);
    h.mount.dispose();
  });

  it('re-lists off contract.chain_rule_changed: a use spent moves its uses left', async () => {
    const h = mountBubble({ chains: [ruleRow({ uses_remaining: 99 })], now: () => NOW });
    await tick();
    h.toggle()!.click();
    await tick();
    h.setChains([ruleRow({ uses_remaining: 98 })]);
    h.fire('contract.chain_rule_changed', { op: 'use', rule_id: 'cr_1' });
    await tick();
    const [row] = collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR);
    expect(row!.children[1]!.textContent).toMatch(/^98 of 100 left · until /);
    h.mount.dispose();
  });

  it('no RULES section, and no listener for its kind, without its caller', async () => {
    const h = mountBubble({ grants: grantsSnapshot([grantView()]), now: () => NOW });
    await tick();
    h.toggle()!.click();
    await tick();
    expect(collectByAttr(h.host, LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR)).toHaveLength(0);
    expect(h.listenerCount('contract.chain_rule_changed')).toBe(0);
    h.mount.dispose();
  });

  // ⛔ DERIVED, NOT ENUMERATED: the server fans only the kinds a client names, so a kind the bubble
  // listens to and the web app does not subscribe to never arrives (the subscriber ratchet's lesson).
  it('every kind the bubble listens to, the web app subscribes to', async () => {
    const h = mountBubble({ chains: [], now: () => NOW });
    await tick();
    const kinds = h.subscribedKinds();
    // Guard the guard: the sections' kinds are all there to check.
    expect(kinds).toEqual(expect.arrayContaining(['execution', 'contract.contract_definition_changed', 'contract.chain_rule_changed']));
    for (const kind of kinds) {
      expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS, `the bubble listens to '${kind}' but the web app never asks for it`).toContain(kind);
    }
    h.mount.dispose();
  });
});
