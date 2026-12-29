/** D-169 P2 Slice 4 — side-panel approvals gate on THIS bridge's mode.
 *
 *  `mount.render()` passes `onAnswer` to the approvals section ONLY when
 *  `state.bridge_mode.approval` is true; otherwise it withholds it so
 *  `renderApprovalsSection` falls to its read-only branch. The mode
 *  defaults both-off (fail-closed) and is re-read into the store on a
 *  periodic tick, so an approval-mode toggle flips the section between
 *  interactive and read-only live (TR-12 / I-10).
 *
 *  The interactive approval card uses real click handlers, so this builds
 *  an interactive fake document (the side-panel views' own FakeElement has
 *  no addEventListener) that ALSO supports getElementById + removeChild +
 *  firstChild (mountSidePanel needs the root + clearChildren on re-render).
 */

import { describe, expect, it, vi } from 'vitest';

import { mountSidePanel } from '../mount.js';
import {
  createSidePanelStore,
  DEFAULT_BRIDGE_MODE,
  type SidePanelStoreState,
} from '../store/local-store.js';
import { ASK_CARD_ATTR, ASK_CARD_OPTION_ATTR } from '@recued/ui-shared/approval-card';

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  type: string;
  disabled: boolean;
  hidden: boolean;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<(event?: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: (event?: unknown) => void): void;
  click(event?: unknown): void;
  readonly firstChild: FakeEl | null;
}

const makeFakeDocument = (): { doc: { createElement(t: string): FakeEl; getElementById(id: string): FakeEl | null }; root: FakeEl } => {
  const byId = new Map<string, FakeEl>();
  const make = (tagName: string): FakeEl => {
    const el: FakeEl = {
      tagName: tagName.toUpperCase(),
      className: '',
      textContent: '',
      type: '',
      disabled: false,
      hidden: false,
      attrs: new Map(),
      children: [],
      parent: null,
      listeners: new Map(),
      setAttribute(k, v) {
        el.attrs.set(k, v);
        if (k === 'id') byId.set(v, el);
      },
      removeAttribute(k) {
        el.attrs.delete(k);
      },
      getAttribute(k) {
        return el.attrs.get(k) ?? null;
      },
      hasAttribute(k) {
        return el.attrs.has(k);
      },
      appendChild(c) {
        el.children.push(c);
        c.parent = el;
        return c;
      },
      removeChild(c) {
        const idx = el.children.indexOf(c);
        if (idx < 0) throw new Error('removeChild: not a child');
        el.children.splice(idx, 1);
        c.parent = null;
        return c;
      },
      addEventListener(type, fn) {
        const list = el.listeners.get(type) ?? [];
        list.push(fn);
        el.listeners.set(type, list);
      },
      click(event) {
        if (el.disabled) return;
        for (const fn of el.listeners.get('click') ?? []) fn(event);
      },
      get firstChild() {
        return el.children[0] ?? null;
      },
    };
    return el;
  };
  const root = make('main');
  root.setAttribute('id', 'root');
  return { root, doc: { createElement: make, getElementById: (id) => byId.get(id) ?? null } };
};

const collectByAttr = (root: FakeEl, attr: string, out: FakeEl[] = []): FakeEl[] => {
  if (root.attrs.has(attr)) out.push(root);
  for (const c of root.children) collectByAttr(c, attr, out);
  return out;
};
const allText = (root: FakeEl, acc: string[] = []): string[] => {
  if (root.textContent) acc.push(root.textContent);
  for (const c of root.children) allText(c, acc);
  return acc;
};

const NOW = 1_800_000_000_000;
const ask = {
  ask_id: 'ask-9',
  title: 'Approval needed',
  text: 'Send the follow-up?',
  options: [
    { id: 'send', label: 'Send' },
    { id: 'hold', label: 'Hold' },
  ],
  created_at: NOW - 1000,
};

const storeWith = (
  bridge_mode: SidePanelStoreState['bridge_mode'],
) =>
  createSidePanelStore({
    pair: { paired: true, server_url: 'https://local.recued.test', server_display_name: 'Local' },
    approvals: { items: [ask], fetched_at: NOW, error: null },
    bridge_mode,
  });

describe('D-169 Slice 4 — approvals gate on this bridge approval mode', () => {
  it('renders READ-ONLY (no interactive card) when approval mode is OFF, even with onAnswer wired', () => {
    const { doc, root } = makeFakeDocument();
    const onAnswer = vi.fn();
    mountSidePanel({
      document: doc as unknown as Document,
      store: storeWith({ notification: true, approval: false }),
      now: () => NOW,
      onAnswer,
    });

    expect(collectByAttr(root, ASK_CARD_ATTR)).toHaveLength(0);
    // The read-only fallback still surfaces the pending ask + its options.
    expect(allText(root).join(' ')).toContain('Send');
  });

  it('renders INTERACTIVE cards when approval mode is ON', () => {
    const { doc, root } = makeFakeDocument();
    const onAnswer = vi.fn();
    mountSidePanel({
      document: doc as unknown as Document,
      store: storeWith({ notification: false, approval: true }),
      now: () => NOW,
      onAnswer,
    });

    const cards = collectByAttr(root, ASK_CARD_ATTR);
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute(ASK_CARD_ATTR)).toBe('ask-9');
  });

  it('2026-12-26 — one that goes away without an answer given here holds the next click: the others moved up', () => {
    const { doc, root } = makeFakeDocument();
    const onAnswer = vi.fn();
    const store = storeWith({ notification: false, approval: true });
    const waiting = (...approvals: (typeof ask)[]): void =>
      store.applyBusFrames({ recipe_results: [], notifications: [], approvals }, { fetched_at: NOW, error: null });
    waiting(ask, { ...ask, ask_id: 'ask-8' });
    mountSidePanel({ document: doc as unknown as Document, store, now: () => NOW, onAnswer });
    // The last click is kept for the whole worker, which runs other files too: a spot and a time of this file's own.
    vi.spyOn(performance, 'now').mockReturnValue(2_050_000);
    waiting(ask);
    const click = (timeStamp: number): void =>
      collectByAttr(root, ASK_CARD_OPTION_ATTR)[0]!.click({ detail: 1, clientX: 20, clientY: 20, timeStamp });
    click(2_050_300);
    expect(onAnswer).not.toHaveBeenCalled();
    click(2_051_300);
    expect(onAnswer).toHaveBeenCalledWith('ask-9', 'send');
    vi.restoreAllMocks();
  });

  it('is fail-closed by default: a fresh store (both modes off) renders read-only', () => {
    const { doc, root } = makeFakeDocument();
    const store = createSidePanelStore({
      pair: { paired: true, server_url: 'https://x', server_display_name: 'X' },
      approvals: { items: [ask], fetched_at: NOW, error: null },
      // bridge_mode omitted -> DEFAULT_BRIDGE_MODE (both off).
    });
    expect(store.getState().bridge_mode).toEqual(DEFAULT_BRIDGE_MODE);

    mountSidePanel({ document: doc as unknown as Document, store, now: () => NOW, onAnswer: vi.fn() });

    expect(collectByAttr(root, ASK_CARD_ATTR)).toHaveLength(0);
  });

  it('flips live between read-only and interactive when applyBridgeMode toggles approval (TR-12)', () => {
    const { doc, root } = makeFakeDocument();
    const store = storeWith({ notification: false, approval: false });
    mountSidePanel({ document: doc as unknown as Document, store, now: () => NOW, onAnswer: vi.fn() });

    // Start read-only.
    expect(collectByAttr(root, ASK_CARD_ATTR)).toHaveLength(0);

    // User enables approval mode in Settings -> next mode poll applies it.
    store.applyBridgeMode({ notification: false, approval: true });
    expect(collectByAttr(root, ASK_CARD_ATTR)).toHaveLength(1);

    // ...and back off again.
    store.applyBridgeMode({ notification: false, approval: false });
    expect(collectByAttr(root, ASK_CARD_ATTR)).toHaveLength(0);
  });
});

describe('an approval without buttons says how to get them', () => {
  const HINT = 'To answer here, turn on Approvals for this Bridge in Settings → Approval & notifications.';
  const panelWith = (over: Partial<SidePanelStoreState> = {}) => {
    const { doc, root } = makeFakeDocument();
    const store = createSidePanelStore({
      pair: { paired: true, server_url: 'wss://home.example:7777/ws', server_display_name: 'Home' },
      approvals: { items: [ask], fetched_at: NOW, error: null },
      ...over,
    });
    mountSidePanel({ document: doc as unknown as Document, store, now: () => NOW, onAnswer: vi.fn() });
    const says = (): string => allText(root).join('').replace(/\s+/g, ' ');
    const links = (): string[] => collectByAttr(root, 'href').map((a) => a.getAttribute('href') ?? '')
      .filter((href) => href.includes('#settings'));
    return { store, root, says, links };
  };

  it('once the server has said that the switch is off, above what waits, with a link to the switch', () => {
    const panel = panelWith();
    // Not read yet, so it may well be on.
    expect(panel.says()).toContain('Send the follow-up?');
    expect(panel.says()).not.toContain('turn on Approvals');

    panel.store.applyBridgeMode({ notification: true, approval: false, read: true });
    expect(panel.says()).toContain(HINT);
    expect(panel.says().indexOf(HINT)).toBeLessThan(panel.says().indexOf('Send the follow-up?'));
    expect(panel.links()).toEqual(['https://home.example:7777/#settings/notifications/find/notification-channels']);

    // Turned on: the buttons are there, and nothing is left to turn on.
    panel.store.applyBridgeMode({ notification: true, approval: true, read: true });
    expect(collectByAttr(panel.root, ASK_CARD_ATTR)).toHaveLength(1);
    expect(panel.says()).not.toContain('turn on Approvals');

    // A switch that could not be read again is not one that is off.
    panel.store.applyBridgeMode(DEFAULT_BRIDGE_MODE);
    expect(collectByAttr(panel.root, ASK_CARD_ATTR)).toHaveLength(0);
    expect(panel.says()).not.toContain('turn on Approvals');
  });

  it('while nothing waits as well, and once for any number that do', () => {
    const empty = panelWith({ approvals: { items: [], fetched_at: NOW, error: null } });
    expect(empty.says()).toContain('No pending approvals.');
    expect(empty.says()).not.toContain('turn on Approvals');
    empty.store.applyBridgeMode({ notification: true, approval: false, read: true });
    expect(empty.says()).toContain(HINT);

    const many = panelWith({ approvals: { items: [1, 2, 3].map((n) => ({ ...ask, ask_id: `ask-${n}` })), fetched_at: NOW, error: null } });
    many.store.applyBridgeMode({ notification: true, approval: false, read: true });
    expect(many.says().split(HINT)).toHaveLength(2);
  });

  it('not over a review, which is read and decided in Recued either way', () => {
    const review = { ...ask, owner_review: { proposal_id: 'p-1' } } as unknown as typeof ask;
    const panel = panelWith({ approvals: { items: [review], fetched_at: NOW, error: null } });
    panel.store.applyBridgeMode({ notification: true, approval: false, read: true });
    expect(panel.says()).toContain('Read and decide');
    expect(panel.says()).not.toContain('turn on Approvals');
  });

  it('in words alone while the server has no address to link to', () => {
    const panel = panelWith({ pair: { paired: true, server_url: null, server_display_name: 'Home' } });
    panel.store.applyBridgeMode({ notification: true, approval: false, read: true });
    expect(panel.says()).toContain(HINT);
    expect(panel.links()).toEqual([]);
  });
});

describe('D-169 Slice 4 — store bridge_mode slice', () => {
  it('defaults to both modes off and applyBridgeMode patches + freezes', () => {
    const store = createSidePanelStore();
    expect(store.getState().bridge_mode).toEqual({ notification: false, approval: false });

    store.applyBridgeMode({ notification: true, approval: true });
    expect(store.getState().bridge_mode).toEqual({ notification: true, approval: true });

    // Frozen — a consumer cannot mutate the live mode through getState().
    expect(() => {
      (store.getState().bridge_mode as { approval: boolean }).approval = false;
    }).toThrow();
  });
});
