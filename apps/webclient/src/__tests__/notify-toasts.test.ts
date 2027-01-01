/** D-169 P2 Slice 5 (toast half) — notify toast overlay acceptance.
 *
 *  Drives `mountNotifyToasts` through a fake Document + a fake broadcast
 *  subscriber (captures the `notification.notify` listener) + a controllable
 *  timer seam (so auto-dismiss fires deterministically without a clock).
 *
 *  Covers Codex adversarial-review's "next steps": malformed frames, manual
 *  dismiss, eviction timer cleanup, fired-auto-dismiss-after-dispose, dispose
 *  idempotency — plus push / stacking / one-way render / a11y. */

import { describe, expect, it, vi } from 'vitest';

import type {
  BroadcastEventKind,
  ServerEvent,
} from '@recued/contracts';

import {
  type BroadcastListener,
  type BroadcastSubscriber,
} from '../realtime/subscriber.js';
import {
  NOTIFY_TOASTS_HOST_ATTR,
  NOTIFY_TOAST_ACTION_ATTR,
  NOTIFY_TOAST_ATTR,
  NOTIFY_TOAST_DISMISS_ATTR,
  NOTIFY_TOASTS_STYLES,
  mountNotifyToasts,
  type MountNotifyToastsOptions,
} from '../notify-toasts.js';

// ──────────────────────────────────────────────────────────────────
// Fake DOM
// ──────────────────────────────────────────────────────────────────

interface FakeElement {
  tagName: string;
  textContent: string;
  disabled: boolean;
  className: string;
  type: string;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(el: FakeElement): FakeElement;
  insertBefore(el: FakeElement, reference: FakeElement | null): FakeElement;
  removeChild(el: FakeElement): FakeElement;
  readonly firstChild: FakeElement | null;
  remove(): void;
  addEventListener(name: string, fn: (ev: unknown) => void): void;
  closest(selector: string): FakeElement | null;
  contains(candidate: FakeElement): boolean;
  focus?: () => void;
  click(event?: object): void;
}

const makeFakeElement = (tagName: string): FakeElement => {
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    disabled: false,
    className: '',
    type: '',
    children: [],
    parent: null,
    attrs: new Map(),
    listeners: new Map(),
    setAttribute(k, v) {
      el.attrs.set(k, v);
    },
    getAttribute(k) {
      return el.attrs.get(k) ?? null;
    },
    hasAttribute(k) {
      return el.attrs.has(k);
    },
    appendChild(child) {
      el.children.push(child);
      child.parent = el;
      return child;
    },
    insertBefore(child, reference) {
      if (child.parent !== null) child.parent.removeChild(child);
      if (reference === null) return el.appendChild(child);
      const idx = el.children.indexOf(reference);
      if (idx < 0) throw new Error('insertBefore: reference is not a child');
      el.children.splice(idx, 0, child);
      child.parent = el;
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx < 0) throw new Error('removeChild: not a child');
      el.children.splice(idx, 1);
      child.parent = null;
      return child;
    },
    get firstChild() {
      return el.children[0] ?? null;
    },
    remove() {
      if (el.parent) el.parent.removeChild(el);
    },
    addEventListener(name, fn) {
      const arr = el.listeners.get(name) ?? [];
      arr.push(fn);
      el.listeners.set(name, arr);
    },
    closest(selector) {
      const attr = selector.match(/^\[([^\]]+)\]$/)?.[1];
      if (attr === undefined) return null;
      let candidate: FakeElement | null = el;
      while (candidate !== null) {
        if (candidate.hasAttribute(attr)) return candidate;
        candidate = candidate.parent;
      }
      return null;
    },
    contains(candidate) {
      if (candidate === el) return true;
      return el.children.some((child) => child.contains(candidate));
    },
    click(event = {}) {
      for (const fn of el.listeners.get('click') ?? []) fn({ target: el, ...event });
    },
  };
  return el;
};

interface FakeDocument {
  activeElement: FakeElement | null;
  createElement(tagName: string): FakeElement;
  createTextNode(text: string): FakeElement;
}

const makeFakeDocument = (): FakeDocument => {
  const document: FakeDocument = {
    activeElement: null,
    createElement(tagName) {
      const element = makeFakeElement(tagName);
      element.focus = () => { document.activeElement = element; };
      return element;
    },
    // D-338 §11 — a text node beside a mention's link.
    createTextNode(text) {
      const node = makeFakeElement('#text');
      node.textContent = text;
      return node;
    },
  };
  return document;
};

const textOf = (el: FakeElement): string =>
  `${el.textContent}${el.children.map(textOf).join('')}`;

const findAllByAttr = (
  root: FakeElement,
  attr: string,
  value?: string,
  out: FakeElement[] = [],
): FakeElement[] => {
  if (
    root.hasAttribute(attr)
    && (value === undefined || root.getAttribute(attr) === value)
  ) {
    out.push(root);
  }
  for (const child of root.children) findAllByAttr(child, attr, value, out);
  return out;
};

const findContainer = (host: FakeElement): FakeElement =>
  findAllByAttr(host, NOTIFY_TOASTS_HOST_ATTR)[0]!;

// ──────────────────────────────────────────────────────────────────
// Fake broadcast subscriber
// ──────────────────────────────────────────────────────────────────

type NotifyEvent = Extract<ServerEvent, { kind: 'notification.notify' }>;

interface CapturedSubscription {
  kind: BroadcastEventKind;
  listener: (event: NotifyEvent) => void;
  unsubscribe: ReturnType<typeof vi.fn>;
}

const makeFakeSubscribe = (): {
  subscribe: BroadcastSubscriber['on'];
  calls: CapturedSubscription[];
} => {
  const calls: CapturedSubscription[] = [];
  const subscribe = (<K extends BroadcastEventKind>(
    kind: K,
    listener: BroadcastListener<K>,
  ) => {
    const unsubscribe = vi.fn();
    calls.push({
      kind,
      listener: listener as unknown as (event: NotifyEvent) => void,
      unsubscribe,
    });
    return unsubscribe;
  }) as BroadcastSubscriber['on'];
  return { subscribe, calls };
};

const notifyListener = (
  fake: ReturnType<typeof makeFakeSubscribe>,
): ((event: NotifyEvent) => void) => {
  const call = fake.calls.find((c) => c.kind === 'notification.notify');
  if (!call) throw new Error('missing notification.notify listener');
  return call.listener;
};

const notifyEvent = (text: string, title?: string): NotifyEvent => ({
  kind: 'notification.notify',
  ...(title !== undefined ? { title } : {}),
  text,
  cursor: 1,
});

// ──────────────────────────────────────────────────────────────────
// Controllable timer seam
// ──────────────────────────────────────────────────────────────────

const makeFakeTimers = () => {
  let seq = 0;
  const scheduled = new Map<number, () => void>();
  const cleared: number[] = [];
  return {
    setTimer: (fn: () => void): unknown => {
      const handle = (seq += 1);
      scheduled.set(handle, fn);
      return handle;
    },
    clearTimer: (handle: unknown): void => {
      cleared.push(handle as number);
      scheduled.delete(handle as number);
    },
    /** Fire (and remove) the scheduled callback for a handle. */
    fire: (handle: number): void => {
      const fn = scheduled.get(handle);
      if (fn) {
        scheduled.delete(handle);
        fn();
      }
    },
    scheduledCount: (): number => scheduled.size,
    clearedCount: (): number => cleared.length,
    /** Handles still pending, in scheduling order. */
    pending: (): number[] => [...scheduled.keys()],
  };
};

const mount = (
  overrides: Partial<MountNotifyToastsOptions> = {},
): {
  host: FakeElement;
  timers: ReturnType<typeof makeFakeTimers>;
  fake: ReturnType<typeof makeFakeSubscribe>;
  toasts: ReturnType<typeof mountNotifyToasts>;
} => {
  const host = makeFakeElement('div');
  const timers = makeFakeTimers();
  const fake = makeFakeSubscribe();
  const toasts = mountNotifyToasts({
    host: host as unknown as HTMLElement,
    document: makeFakeDocument() as unknown as Document,
    subscribe: fake.subscribe,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...overrides,
  });
  return { host, timers, fake, toasts };
};

// ════════════════════════════════════════════════════════════════
// Tests
// ════════════════════════════════════════════════════════════════

describe('D-338 §11 — the names a notice links open their records', () => {
  it('links each name the frame names to where its record opens, and keeps the rest as text', () => {
    const { host, fake } = mount();
    notifyListener(fake)({ ...notifyEvent('Birthdays: Ilsa Varga and Sam Park\n09:00 Dentist', 'Agenda · Tue 20 Oct'),
      mentions: [{ text: 'Ilsa Varga', ref: { collection: 'contact', id: 'contact-ilsa' } },
        { text: 'Sam Park', ref: { collection: 'contact', id: 'contact-sam' } }] });
    const links = findAllByAttr(host, 'data-recued-mention', 'contact');
    expect(links.map(link => [link.textContent, link.getAttribute('href')]))
      .toEqual([['Ilsa Varga', '#data/contact/contact-ilsa'], ['Sam Park', '#data/contact/contact-sam']]);
    expect(textOf(findAllByAttr(host, NOTIFY_TOAST_ATTR)[0]!)).toContain('Birthdays: Ilsa Varga and Sam Park\n09:00 Dentist');
  });

  it('shows the text alone for mentions it cannot use, and for a frame from a server before them', () => {
    const { host, fake } = mount();
    notifyListener(fake)({ ...notifyEvent('Birthday: Ivy Jones'),
      mentions: [{ text: 'Ivy Jones', ref: { collection: 'Contact; DROP', id: 'x' } }, { text: '', ref: { collection: 'contact', id: 'y' } }] as never });
    notifyListener(fake)(notifyEvent('Birthday: Ivy Jones'));
    expect(findAllByAttr(host, 'data-recued-mention')).toEqual([]);
    expect(findAllByAttr(host, NOTIFY_TOAST_ATTR).map(textOf).every(text => text.includes('Birthday: Ivy Jones'))).toBe(true);
  });
});

describe('D-169 P2 Slice 5 notify toasts', () => {
  it.each([
    // D-291 — the canonical saved-view address.
    ['#views/view_00000000-0000-4000-8000-000000000001', true],
    // ⚠ AND THE PRE-D-291 FORM, which notifications already delivered carry.
    // Dropping it from the allowlist does not break the link (the parser still
    // re-points it) — it stops the toast rendering a link AT ALL, silently.
    ['#data/view/view_00000000-0000-4000-8000-000000000001', true],
    ['https://recued.example/#data/view/view_00000000-0000-4000-8000-000000000001', true],
    // D-324 — a delivered reminder's link to the list, exactly.
    ['#data/reminder', true],
    ['#data/reminder/rem_00000000-0000-4000-8000-000000000001', true],
    ['#data/reminder/', false],
    ['#data/reminder/%2F', false],
    ['#data/reminder/rem_1\n', false],
    ['#data/reminder/../settings', false],
    ['#data/task/client%20proof%2F1', true],
    ['#data/task/proof/edit', false],
    // D-149 § A.5.4 — a document a client handed in. No other record.
    ['#data/records/recued-core/client-document-intake/required_doc/nk_1', true],
    ['#data/records/recued-core/client-document-intake/required_doc/nk_1/edit', false],
    ['#data/records/recued-core/invoice-book/invoice/nk_1', false],
    // D-325 — an occasion reminder and the last-time opt-in open their Yours page.
    ['#yours/occasions/occasion/occasion-anniversary', true],
    ['#yours/episodes/episode/vegas%20trip', true],
    ['#yours/episodes', true],
    ['#yours/occurrences', true],
    ['#yours/occasions/occasion/../../settings', false],
    // D-207 — a selling form turned a buyer away: the offer, the recipe that names it, or
    // the requests list. Each exact shape, never a prefix.
    ['#settings/seller/offers/detail/client-kit', true],
    ['#settings/seller/offers/detail/paid-document.outcome', true],
    ['#settings/seller/offers/detail/a%20b%2Fc', true],
    ['#settings/seller/offers/detail/../../connections', false],
    ['#settings/seller/offers/detail/', false],
    ['#recipes/show-order-checkout-link', true],
    ['#recipes/x/../settings', false],
    ['#reception/records', true],
    ['#reception/records/../settings', false],
    // D-402 slice E4b — a hand-off's notice: its run carried on in Chat. One run, never a prefix.
    ['#chat/carry-on/run-1', true],
    ['#chat/carry-on/run%201%2Fa', true],
    ['#chat/carry-on/', false],
    ['#chat/carry-on/run-1/../../settings', false],
    // D-410 slice 4a — an AI automation's case notice opens the case's Chat. One Chat, never a prefix, and never an
    // answer inside one.
    ['#chat/session/chat-1', true],
    ['#connections/others/ai-accounts', true],
    ['#settings/ai-models/providers', true],
    ['#connections/others/ai-accounts/other', false],
    ['#settings/ai-models/providers-extra', false],
    ['#chat/session/chat%2F1', true],
    ['#chat/session/', false],
    // 2026-12-25 — a scheduled prompt's finished answer (`prompt-schedule-done.ts`): one answer, never a prefix.
    ['#chat/session/chat-1/answer/message-1', true],
    ['#chat/session/chat-1/answer/', false],
    ['#chat/session/chat-1/answer/message-1/more', false],
    ['#chat/session/chat-1/../../settings', false],
    // D-268 — a failure notice's links, as the server writes them: the automation's rules
    // (`automationRuleLink`, the recipe id encoded) and the pack where a need is fixed (`automationFixFor`).
    ['#automation/pub%2Frenewal-notice', true],
    ['#automation/buy-lamp', true],
    ['#automation/', false],
    ['#automation/x/../settings', false],
    ['#packs/hubspot', true],
    ['#packs/', false],
    ['#packs/hubspot/../../settings', false],
    // D-348 §8.7 — an automation that saved some of its files and not others opens the run (`runLogLink`). One run,
    // never a prefix.
    ['#logs/run-1', true],
    ['#logs/run%201%2Fa', true],
    ['#logs/', false],
    ['#logs/run-1/../../settings', false],
    // D-410 slice 4b — an AI automation's unrated-messages notice opens its own page (`aiAutomationPageLink`). One dish,
    // never a prefix, and never its log.
    ['#automation/dishes/dish-1', true],
    ['#automation/dishes/dish%201', true],
    ['#automation/dishes/', false],
    ['#automation/dishes/dish-1/log', false],
    ['#automation/dishes/dish-1/../../settings', false],
    // D-419 — a goal's notice: its page.
    ['#automation/goals/goal_00001', true],
    ['#automation/goals/', false],
    ['#automation/goals/goal_00001/more', false],
    // 2026-12-25 — a colleague wrote back about an approval: Approvals itself, never a card of it.
    ['#approvals', true],
    ['#approvals/ask-1', false],
    // ⛔ Neither spelling may be loosened into a general hash allowance.
    ['#views/../settings', false],
    ['#views/not-a-view-id', false],
    ['javascript:alert(1)', false],
    ['data:text/html,hello', false],
    ['//untrusted.example', false],
  ])('renders only safe notification links: %s', (link_url, allowed) => {
    const h = mount();
    notifyListener(h.fake)({ ...notifyEvent('A task now matches.'), link_url });
    expect(findAllByAttr(h.host, 'href')).toHaveLength(allowed ? 1 : 0);
    if (allowed) expect(findAllByAttr(h.host, 'href')[0]?.getAttribute('href')).toBe(link_url);
    h.toasts.dispose();
  });
  it('keeps the dismiss action full-sized with an explicit focus ring', () => {
    expect(NOTIFY_TOASTS_STYLES).toMatch(
      /\.notify-toast-dismiss\s*\{[^}]*width:\s*36px;[^}]*height:\s*36px;/s,
    );
    expect(NOTIFY_TOASTS_STYLES).toMatch(
      /\.notify-toast-dismiss:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\);/s,
    );
    expect(NOTIFY_TOASTS_STYLES).toMatch(
      /@media \(max-width: 520px\)[\s\S]*?\.notify-toast-dismiss\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s,
    );
    expect(NOTIFY_TOASTS_STYLES).toContain(
      'width: min(320px, calc(100vw - 32px));',
    );
    expect(NOTIFY_TOASTS_STYLES).toMatch(
      /\.notify-toast-title\s*\{[^}]*overflow-wrap:\s*anywhere;/s,
    );
  });

  it('subscribes to notification.notify and renders a one-way toast on a frame', () => {
    const { host, fake, toasts } = mount();
    expect(fake.calls.filter((c) => c.kind === 'notification.notify')).toHaveLength(1);

    notifyListener(fake)(notifyEvent('Sync complete', 'Storage ready'));

    expect(toasts.getToasts()).toEqual([
      { id: 'toast-1', title: 'Storage ready', text: 'Sync complete' },
    ]);
    const rendered = findAllByAttr(host, NOTIFY_TOAST_ATTR);
    expect(rendered).toHaveLength(1);
    expect(textOf(rendered[0]!)).toContain('Storage ready');
    expect(textOf(rendered[0]!)).toContain('Sync complete');
    // A dismiss control exists; the toast is one-way (no option buttons).
    const dismissBtns = findAllByAttr(host, NOTIFY_TOAST_DISMISS_ATTR);
    expect(dismissBtns).toHaveLength(1);
    expect(dismissBtns[0]!.tagName).toBe('BUTTON');
    expect(dismissBtns[0]!.getAttribute('aria-label')).toBe(
      'Dismiss notification: Storage ready — Sync complete',
    );
  });

  it('accepts a durable owner status through push without a notify frame', () => {
    const { host, fake, toasts } = mount();

    toasts.push({
      title: 'What you allowed was sent',
      text: 'The export was handed off.',
    });

    expect(fake.calls.filter((c) => c.kind === 'notification.notify')).toHaveLength(1);
    expect(toasts.getToasts()).toEqual([{
      id: 'toast-1',
      title: 'What you allowed was sent',
      text: 'The export was handed off.',
    }]);
    expect(textOf(findAllByAttr(host, NOTIFY_TOAST_ATTR)[0]!))
      .toContain('The export was handed off.');
  });

  it('carries a pushed card’s link through the same allowlist as a live notice’s', () => {
    const { toasts } = mount();

    toasts.push({ title: 'Missed', text: 'A buyer could not pay.', link_url: '#settings/seller/offers/detail/kit', sticky: true });
    toasts.push({ title: 'Odd', text: 'A link it does not know.', link_url: 'javascript:alert(1)', sticky: true });

    expect(toasts.getToasts().map((t) => [t.title, t.link_url])).toEqual([
      ['Missed', '#settings/seller/offers/detail/kit'],
      // Dropped, not rendered: the card still shows, without an Open link.
      ['Odd', undefined],
    ]);
  });

  it('keeps a sticky status until it is dismissed, beside one that still expires', () => {
    const { timers, toasts } = mount();

    toasts.push({ title: 'Webhook off: Camera alert', text: 'Its deliveries are refused.', sticky: true });
    expect(timers.scheduledCount()).toBe(0);
    toasts.push({ title: 'What you allowed was sent', text: 'The export was handed off.' });
    expect(timers.scheduledCount()).toBe(1);

    timers.fire(timers.pending()[0]!);
    expect(toasts.getToasts().map((t) => t.title)).toEqual(['Webhook off: Camera alert']);
    toasts.dismiss(toasts.getToasts()[0]!.id);
    expect(toasts.getToasts()).toEqual([]);
  });

  it('renders an untitled frame as text-only (no title element)', () => {
    const { host, fake } = mount();
    notifyListener(fake)(notifyEvent('Just a body'));
    const row = findAllByAttr(host, NOTIFY_TOAST_ATTR)[0]!;
    expect(textOf(row)).toContain('Just a body');
    // No title means the toast carries exactly the text line + dismiss —
    // no `.notify-toast-title` element is rendered.
    const titleEls = row.children
      .flatMap((c) => c.children)
      .filter((c) => c.className.includes('notify-toast-title'));
    expect(titleEls).toHaveLength(0);
  });

  it('a11y: container is an aria-live polite status region', () => {
    const { host } = mount();
    const container = findContainer(host);
    expect(container.getAttribute('role')).toBe('status');
    expect(container.getAttribute('aria-live')).toBe('polite');
    expect(container.getAttribute('aria-atomic')).toBe('false');
  });

  it('stacks newest-on-top', () => {
    const { host, fake } = mount();
    notifyListener(fake)(notifyEvent('first'));
    notifyListener(fake)(notifyEvent('second'));
    const rows = findAllByAttr(host, NOTIFY_TOAST_ATTR);
    expect(rows.map((r) => r.getAttribute(NOTIFY_TOAST_ATTR))).toEqual([
      'toast-2',
      'toast-1',
    ]);
  });

  it('retains an existing toast node when a newer notification arrives', () => {
    const { host, fake } = mount();
    notifyListener(fake)(notifyEvent('first'));
    const first = findAllByAttr(host, NOTIFY_TOAST_ATTR, 'toast-1')[0]!;

    notifyListener(fake)(notifyEvent('second'));

    expect(findAllByAttr(host, NOTIFY_TOAST_ATTR, 'toast-1')[0]).toBe(first);
  });

  it('auto-dismisses when the timer fires', () => {
    const { fake, timers, toasts } = mount();
    notifyListener(fake)(notifyEvent('disappearing'));
    expect(toasts.getToasts()).toHaveLength(1);
    expect(timers.scheduledCount()).toBe(1);

    timers.fire(timers.pending()[0]!);

    expect(toasts.getToasts()).toHaveLength(0);
  });

  it('defers auto-dismiss while its action owns focus, then expires normally', () => {
    const document = makeFakeDocument();
    const { host, fake, timers, toasts } = mount({
      document: document as unknown as Document,
    });
    notifyListener(fake)(notifyEvent('read this'));
    document.activeElement = findAllByAttr(
      host,
      NOTIFY_TOAST_DISMISS_ATTR,
      'toast-1',
    )[0]!;

    timers.fire(timers.pending()[0]!);

    expect(toasts.getToasts()).toHaveLength(1);
    expect(timers.scheduledCount()).toBe(1);
    document.activeElement = null;
    timers.fire(timers.pending()[0]!);
    expect(toasts.getToasts()).toHaveLength(0);
  });

  it('manual dismiss removes the toast AND cancels its timer', () => {
    const { host, fake, timers, toasts } = mount();
    notifyListener(fake)(notifyEvent('dismiss me'));
    expect(timers.scheduledCount()).toBe(1);

    const dismissBtn = findAllByAttr(host, NOTIFY_TOAST_DISMISS_ATTR)[0]!;
    dismissBtn.click();

    expect(toasts.getToasts()).toHaveLength(0);
    // The pending auto-dismiss timer for that toast was cleared (no leak).
    expect(timers.scheduledCount()).toBe(0);
    expect(timers.clearedCount()).toBe(1);
  });

  it('manual dismiss advances focused ownership to the next visible toast', () => {
    const document = makeFakeDocument();
    const { host, fake, toasts } = mount({
      document: document as unknown as Document,
      durationMs: 0,
    });
    notifyListener(fake)(notifyEvent('older'));
    notifyListener(fake)(notifyEvent('newer'));
    const newerDismiss = findAllByAttr(
      host,
      NOTIFY_TOAST_DISMISS_ATTR,
      'toast-2',
    )[0]!;
    // `focus` is optional on FakeElement but the fake document wires it on every
    // element it creates. Asserted rather than `?.()`-ed: this test is ABOUT
    // focus ownership, so a silently skipped call would leave it passing while
    // measuring nothing.
    newerDismiss.focus!();
    newerDismiss.click();

    expect(toasts.getToasts().map((toast) => toast.id)).toEqual(['toast-1']);
    expect(document.activeElement?.getAttribute(NOTIFY_TOAST_DISMISS_ATTR))
      .toBe('toast-1');
  });

  it('evicts the oldest toast (and clears its timer) beyond maxVisible', () => {
    const { fake, timers, toasts } = mount({ maxVisible: 2 });
    notifyListener(fake)(notifyEvent('one'));
    notifyListener(fake)(notifyEvent('two'));
    notifyListener(fake)(notifyEvent('three'));

    // Cap is 2 → oldest ('one') evicted; 'two' + 'three' remain.
    expect(toasts.getToasts().map((t) => t.text)).toEqual(['two', 'three']);
    expect(toasts.getToasts()).toHaveLength(2);
    // The evicted toast's timer was cleared so it can't fire later.
    expect(timers.clearedCount()).toBe(1);
    expect(timers.scheduledCount()).toBe(2);
  });

  it('evicts the oldest non-focused toast when a burst reaches the cap', () => {
    const document = makeFakeDocument();
    const { host, fake, toasts } = mount({
      document: document as unknown as Document,
      durationMs: 0,
      maxVisible: 2,
    });
    notifyListener(fake)(notifyEvent('one'));
    notifyListener(fake)(notifyEvent('two'));
    const firstCard = findAllByAttr(host, NOTIFY_TOAST_ATTR, 'toast-1')[0]!;
    document.activeElement = findAllByAttr(
      host,
      NOTIFY_TOAST_DISMISS_ATTR,
      'toast-1',
    )[0]!;

    notifyListener(fake)(notifyEvent('three'));

    expect(toasts.getToasts().map((toast) => toast.id)).toEqual([
      'toast-1',
      'toast-3',
    ]);
    expect(findAllByAttr(host, NOTIFY_TOAST_ATTR).map((card) =>
      card.getAttribute(NOTIFY_TOAST_ATTR))).toEqual(['toast-3', 'toast-1']);
    expect(findAllByAttr(host, NOTIFY_TOAST_ATTR, 'toast-1')[0]).toBe(firstCard);
  });

  it('hands focus to the replacement when a one-toast cap must evict it', () => {
    const document = makeFakeDocument();
    const { host, fake, toasts } = mount({
      document: document as unknown as Document,
      durationMs: 0,
      maxVisible: 1,
    });
    notifyListener(fake)(notifyEvent('one'));
    document.activeElement = findAllByAttr(
      host,
      NOTIFY_TOAST_DISMISS_ATTR,
      'toast-1',
    )[0]!;

    notifyListener(fake)(notifyEvent('two'));

    expect(toasts.getToasts().map((toast) => toast.id)).toEqual(['toast-2']);
    expect(document.activeElement?.getAttribute(NOTIFY_TOAST_DISMISS_ATTR))
      .toBe('toast-2');
  });

  it('does not schedule an auto-dismiss timer when durationMs <= 0', () => {
    const { fake, timers, toasts } = mount({ durationMs: 0 });
    notifyListener(fake)(notifyEvent('sticky'));
    expect(toasts.getToasts()).toHaveLength(1);
    expect(timers.scheduledCount()).toBe(0);
  });

  it('drops a malformed frame (non-string text) without state or timer', () => {
    const { host, fake, timers, toasts } = mount();
    // A version-skewed / malformed frame the runtime subscriber only
    // kind-narrows: non-string text must be dropped, not pushed.
    notifyListener(fake)({
      kind: 'notification.notify',
      text: undefined as unknown as string,
      cursor: 1,
    });
    expect(toasts.getToasts()).toHaveLength(0);
    expect(timers.scheduledCount()).toBe(0);
    expect(findAllByAttr(host, NOTIFY_TOAST_ATTR)).toHaveLength(0);
  });

  it('renders a frame with a non-string title as text-only (no throw)', () => {
    const { host, fake, toasts } = mount();
    expect(() => {
      notifyListener(fake)({
        kind: 'notification.notify',
        title: null as unknown as string,
        text: 'body survives',
        cursor: 1,
      });
    }).not.toThrow();
    expect(toasts.getToasts()).toEqual([{ id: 'toast-1', text: 'body survives' }]);
    const row = findAllByAttr(host, NOTIFY_TOAST_ATTR)[0]!;
    expect(textOf(row)).toContain('body survives');
  });

  it('dispose unsubscribes, clears all timers, removes the container, and is idempotent', () => {
    const { host, fake, timers, toasts } = mount();
    notifyListener(fake)(notifyEvent('a'));
    notifyListener(fake)(notifyEvent('b'));
    expect(timers.scheduledCount()).toBe(2);
    const call = fake.calls.find((c) => c.kind === 'notification.notify')!;

    toasts.dispose();
    toasts.dispose(); // idempotent

    expect(call.unsubscribe).toHaveBeenCalledTimes(1);
    expect(timers.scheduledCount()).toBe(0); // every pending timer cleared
    expect(findAllByAttr(host, NOTIFY_TOASTS_HOST_ATTR)).toHaveLength(0);
    expect(toasts.getToasts()).toHaveLength(0);
  });

  it('a timer firing after dispose is a no-op (no throw, no state change)', () => {
    const { fake, timers, toasts } = mount();
    notifyListener(fake)(notifyEvent('stale'));
    const handle = timers.pending()[0]!;

    toasts.dispose();

    // Simulate a setTimeout callback that had already been queued by the
    // platform before dispose cleared it — the disposed guard must hold.
    expect(() => timers.fire(handle)).not.toThrow();
    expect(toasts.getToasts()).toHaveLength(0);
  });

  it('a late bus frame after dispose is ignored', () => {
    const { fake, toasts } = mount();
    const listener = notifyListener(fake);
    toasts.dispose();
    expect(() => listener(notifyEvent('too late'))).not.toThrow();
    expect(toasts.getToasts()).toHaveLength(0);
  });
});

describe('D-325 reminder toasts', () => {
  const event = (ask_id: string): Extract<ServerEvent, { kind: 'notification.ask' }> => ({
    kind: 'notification.ask', cursor: 1, reminder: true, ask_id, text: 'Service due',
    options: [{ id: 'done', label: 'Done' }, { id: 'later', label: 'Later' }],
  });
  const emit = (fake: ReturnType<typeof makeFakeSubscribe>, frame: ServerEvent) => {
    fake.calls.find(call => call.kind === frame.kind)!.listener(frame as unknown as NotifyEvent);
  };
  it('keeps reminder buttons until answer/dismiss, without auto expiry or eviction by ordinary notices', async () => {
    const answerReminder = vi.fn(async () => {});
    const { host, fake, timers, toasts } = mount({ answerReminder, maxVisible: 1 });
    emit(fake, event('first'));
    emit(fake, event('second'));
    emit(fake, event('first')); // Repeated frames do not duplicate a question.
    expect(timers.scheduledCount()).toBe(0);
    notifyListener(fake)(notifyEvent('one-way notice'));
    notifyListener(fake)(notifyEvent('newer notice'));
    expect(toasts.getToasts().filter(toast => toast.ask_id)).toHaveLength(2);
    for (const handle of timers.pending()) timers.fire(handle);
    expect(toasts.getToasts()).toHaveLength(2);
    findAllByAttr(host, 'data-reminder-answer')[0]!.click();
    await Promise.resolve();
    expect(answerReminder).toHaveBeenCalledTimes(1);
    expect(toasts.getToasts()).toHaveLength(1);
    findAllByAttr(host, NOTIFY_TOAST_DISMISS_ATTR)[0]!.click();
    expect(answerReminder).toHaveBeenCalledTimes(1);
    expect(toasts.getToasts()).toHaveLength(0);
    toasts.dispose();
  });

  it('retains a failed answer for retry and clears an answer made on another surface', async () => {
    const { host, fake, toasts } = mount({ answerReminder: async () => { throw new Error('offline'); } });
    emit(fake, event('retry'));
    const button = findAllByAttr(host, 'data-reminder-answer')[0]!;
    button.click();
    await Promise.resolve(); await Promise.resolve();
    expect(button.disabled).toBe(false);
    expect(toasts.getToasts()).toHaveLength(1);
    emit(fake, { kind: 'notification.ask_closed', cursor: 2, ask_id: 'retry' });
    expect(toasts.getToasts()).toHaveLength(0);
    toasts.dispose();
    expect(fake.calls.every(call => call.unsubscribe.mock.calls.length === 1)).toBe(true);
  });
});


// 2027-01-01, the owner: *"yes fix"*. Until then "Open" did nothing on the page it leads to.
it('closes on "Open" when its page is the one that is shown, and stays when it leads elsewhere or to another tab', () => {
  const asked: string[] = [], onClose = vi.fn(), here = '#approvals/preapproval/run-1';
  const { host, toasts } = mount({ openedHere: href => { asked.push(href); return href === here; } });
  const press = (link_url: string, event: object = {}) => {
    const id = toasts.push({ text: 'It failed.', sticky: true, link_url, onClose })!;
    findAllByAttr(host, 'href')[0]!.click({ button: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...event });
    const open = toasts.getToasts().some(toast => toast.id === id); toasts.dismiss(id); return open ? 'stays' : 'closes';
  };
  expect([press(here), press('#approvals/preapproval/run-2'), press(here, { metaKey: true }), press(here, { button: 1 })])
    .toEqual(['closes', 'stays', 'stays', 'stays']);
  expect([asked, onClose.mock.calls.length]).toEqual([[here, '#approvals/preapproval/run-2'], 1]);
});

describe('a question the app itself asks', () => {
  const ask = (over: Partial<Parameters<ReturnType<typeof mountNotifyToasts>['push']>[0]> = {}) => ({
    title: 'Which one?', text: 'Pick one.', sticky: true, link_url: '#settings/server/timezone', link_label: 'Choose another',
    actions: [{ label: 'This', run: vi.fn(async () => {}) }, { label: 'That', run: vi.fn(async () => {}) }], ...over,
  });
  const buttons = (host: FakeElement) => findAllByAttr(host, NOTIFY_TOAST_ACTION_ATTR);
  const settled = async () => { for (let turn = 0; turn < 4; turn += 1) await Promise.resolve(); };

  it('waits for its answer: other notices neither push it off nor lose their own place to it', async () => {
    const { host, fake, timers, toasts } = mount({ maxVisible: 1 });
    const onClose = vi.fn();
    const question = ask({ onClose });
    toasts.push(question);
    expect(timers.scheduledCount()).toBe(0);
    notifyListener(fake)(notifyEvent('one-way notice'));
    notifyListener(fake)(notifyEvent('newer notice'));
    expect(toasts.getToasts().map(toast => toast.text)).toEqual(['Pick one.', 'newer notice']);
    expect(buttons(host).map(button => button.textContent)).toEqual(['This', 'That']);
    buttons(host)[1]!.click();
    expect(buttons(host).every(button => button.disabled)).toBe(true);
    await settled();
    expect(question.actions![1]!.run).toHaveBeenCalledTimes(1);
    expect(question.actions![0]!.run).not.toHaveBeenCalled();
    expect(toasts.getToasts().map(toast => toast.text)).toEqual(['newer notice']);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the card and says why when an answer fails, and takes the next one', async () => {
    let fails = true;
    const { host, toasts } = mount();
    toasts.push(ask({ actions: [{ label: 'This', run: async () => { if (fails) throw new Error('It could not be saved. Try again.'); } }] }));
    buttons(host)[0]!.click();
    await settled();
    const card = findAllByAttr(host, NOTIFY_TOAST_ATTR)[0]!;
    expect(textOf(card)).toContain('It could not be saved. Try again.');
    expect(buttons(host)[0]!.disabled).toBe(false);
    fails = false;
    buttons(host)[0]!.click();
    expect(textOf(card)).not.toContain('It could not be saved.');
    await settled();
    expect(toasts.getToasts()).toHaveLength(0);
  });

  it('hears the owner close it, by its Dismiss or its link, and not the app taking it down', () => {
    const { host, toasts } = mount();
    const onClose = vi.fn();
    toasts.push(ask({ onClose }));
    const body = findAllByAttr(host, NOTIFY_TOAST_ATTR)[0]!.children[0]!;
    const link = body.children.at(-1)!;
    expect([link.tagName.toLowerCase(), link.textContent, link.getAttribute('href')])
      .toEqual(['a', 'Choose another', '#settings/server/timezone']);
    link.click();
    expect(toasts.getToasts()).toHaveLength(0);
    toasts.push(ask({ onClose }));
    findAllByAttr(host, NOTIFY_TOAST_DISMISS_ATTR)[0]!.click();
    expect(onClose).toHaveBeenCalledTimes(2);
    const id = toasts.push(ask({ onClose }));
    toasts.dismiss(id!);
    expect(toasts.getToasts()).toHaveLength(0);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('durable notification identity', () => {
  const link = '#mail/reply-watch/mfw_00000000-0000-4000-8000-000000000001/draft/mad_00000000-0000-4000-8000-000000000002';
  it('updates a ready alert in place without detaching its focused link or repeating a dismissed notice', () => {
    const document = makeFakeDocument(); const f = mount({ document: document as unknown as Document });
    const emit = notifyListener(f.fake);
    const ready = { ...notifyEvent('Open this draft for review.', 'Follow-up draft ready'), activity_id: 'watch-ready', link_url: link };
    emit(ready); const card = findAllByAttr(f.host, NOTIFY_TOAST_ATTR)[0]!;
    const open = findAllByAttr(card, 'href')[0]!; open.focus!();
    emit({ ...ready, title: 'Follow-up no longer needed', text: 'A recipient replied.', replace_existing: true });
    expect(findAllByAttr(f.host, NOTIFY_TOAST_ATTR)).toEqual([card]);
    expect(document.activeElement).toBe(open); expect(open.getAttribute('href')).toBe(link);
    expect(textOf(card)).toContain('A recipient replied.'); expect(textOf(card)).not.toContain('Open this draft for review.');
    emit(ready); expect(f.toasts.getToasts()).toHaveLength(1);
    f.toasts.dismiss(f.toasts.getToasts()[0]!.id); emit({ ...ready, replace_existing: true }); emit(ready);
    expect(f.toasts.getToasts()).toEqual([]);
  });

  it('can update a caught-up card by the same history id and ignores an update for a card that is not present', () => {
    const f = mount(), emit = notifyListener(f.fake);
    emit({ ...notifyEvent('A recipient replied.'), activity_id: 'unknown', replace_existing: true });
    expect(f.toasts.getToasts()).toEqual([]);
    f.toasts.push({ activity_id: 'missed-watch', title: 'Follow-up draft ready', text: 'Ready while away.', sticky: true, link_url: link });
    emit({ ...notifyEvent('Watch cancelled.', 'Follow-up no longer needed'), activity_id: 'missed-watch', link_url: link, replace_existing: true });
    expect(f.toasts.getToasts()).toEqual([expect.objectContaining({ text: 'Watch cancelled.', link_url: link })]);
    expect(f.timers.pending().length).toBe(0);
  });
});
