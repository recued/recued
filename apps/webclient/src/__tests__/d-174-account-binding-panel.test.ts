/** D-174 — Settings -> Account binding touchpoint. */

import { describe, expect, it, vi } from 'vitest';
import { RpcError } from '@recued/contracts';
import type {
  AccountBindResult,
  AccountBindingStatusResponse,
  AccountBindingSummary,
  AccountUnbindResult,
  ProConvenienceItem,
  ProConvenienceItemState,
  ProConvenienceStatusResponse,
} from '@recued/contracts';

import {
  ACCOUNT_BINDING_ACTION_MESSAGE_ATTR,
  ACCOUNT_BINDING_CANCEL_REBIND_ATTR,
  ACCOUNT_BINDING_CANCEL_UNBIND_ATTR,
  ACCOUNT_BINDING_CONNECT_ATTR,
  ACCOUNT_BINDING_CONFIRM_REBIND_ATTR,
  ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR,
  ACCOUNT_BINDING_ERROR_ATTR,
  ACCOUNT_BINDING_FREE_CARD_ATTR,
  ACCOUNT_BINDING_FREE_CLAIM_ATTR,
  ACCOUNT_BINDING_FREE_HANDLE_ATTR,
  ACCOUNT_BINDING_LOADING_ATTR,
  ACCOUNT_BINDING_OTHER_ACCOUNT_ATTR,
  ACCOUNT_BINDING_PANEL_STATE_ATTR,
  ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR,
  ACCOUNT_BINDING_PRO_ITEM_ATTR,
  ACCOUNT_BINDING_PRO_LIFECYCLE_ATTR,
  ACCOUNT_BINDING_PRO_SUBSCRIBE_ATTR,
  ACCOUNT_BINDING_PUBLIC_SERVER_NOTE_ATTR,
  ACCOUNT_BINDING_PUBLISHING_LINK_ATTR,
  ACCOUNT_BINDING_RETRY_ATTR,
  ACCOUNT_BINDING_SESSION_ATTR,
  ACCOUNT_BINDING_SIGNOUT_ATTR,
  ACCOUNT_BINDING_STATUS_CHIP_ATTR,
  ACCOUNT_BINDING_SUMMARY_ATTR,
  ACCOUNT_BINDING_UNBIND_ATTR,
  ACCOUNT_BINDING_UNBIND_CONFIRMATION_ATTR,
  mountAccountBindingPanel,
  type MountAccountBindingPanelOptions,
} from '../settings/account-binding-panel.js';
import type { AccountBindingAuthSession } from '../settings/account-binding-auth-client.js';

interface FakeElement {
  tagName: string;
  textContent: string;
  innerHTML: string;
  disabled: boolean;
  className: string;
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
    className: '',
    children: [],
    parent: null,
    attrs: new Map(),
    listeners: new Map(),
    setAttribute(k, v) {
      el.attrs.set(k, v);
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
    appendChild(child) {
      el.children.push(child);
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
    removeEventListener(name, fn) {
      const arr = el.listeners.get(name);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    click() {
      for (const fn of el.listeners.get('click') ?? []) fn({ target: el });
    },
  };
  return el;
};

const makeFakeDocument = () => ({
  createElement: (tag: string) => makeFakeElement(tag),
});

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

const findByAttr = (
  root: FakeElement,
  attr: string,
  value?: string,
): FakeElement | null => findAllByAttr(root, attr, value)[0] ?? null;

const textOf = (root: FakeElement): string =>
  `${root.textContent}${root.children.map(textOf).join('')}`;

const summary = (
  overrides: Partial<AccountBindingSummary> = {},
): AccountBindingSummary => ({
  account_id: 'acct-1',
  publisher_handle: 'mary',
  server_fingerprint: 'sha256:server',
  bound_at: 1_700_000_000_000,
  ...overrides,
});

const unbound = (): AccountBindingStatusResponse => ({
  status: 'unbound',
  binding: null,
});

const bound = (
  binding: AccountBindingSummary = summary(),
): AccountBindingStatusResponse => ({
  status: 'bound',
  binding,
});

const proItem = (
  state: ProConvenienceItemState,
  overrides: Partial<ProConvenienceItem> = {},
): ProConvenienceItem => ({
  state,
  ...overrides,
});

const proStatus = (
  overrides: Partial<ProConvenienceStatusResponse> = {},
): ProConvenienceStatusResponse => ({
  entitlement: 'entitled',
  account_id: 'acct-1',
  publisher_handle: 'mary',
  ddns_hostname: 'mary.recued.net',
  items: {
    handle: proItem('active'),
    ddns: proItem('active'),
    acme: proItem('active', { expires_at: 1_710_000_000_000 }),
  },
  ...overrides,
});

const authedSession = () => ({
  authenticated: true as const,
  user: { id: 'acct-1', email: 'mary@example.com' },
  expiresAt: 1_700_000_100_000,
  csrfToken: 'csrf',
});

const unboundProStatus = (): ProConvenienceStatusResponse => ({
  entitlement: 'unbound',
  items: {
    handle: proItem('awaiting-server', { detail: 'no_binding' }),
    ddns: proItem('awaiting-server', { detail: 'no_binding' }),
    acme: proItem('awaiting-server', { detail: 'no_binding' }),
  },
});

const mountFixture = (
  overrides: Partial<MountAccountBindingPanelOptions> = {},
) => {
  const host = makeFakeElement('div');
  const doc = makeFakeDocument();
  const opts: MountAccountBindingPanelOptions = {
    host: host as unknown as HTMLElement,
    document: doc as unknown as Document,
    runBindingStatus: vi.fn(async () => unbound()),
    runBind: vi.fn(async (): Promise<AccountBindResult> => ({
      outcome: 'bound',
      binding: summary(),
    })),
    runUnbind: vi.fn(async (): Promise<AccountUnbindResult> => ({
      outcome: 'not_bound',
    })),
    runProStatus: vi.fn(async () => unboundProStatus()),
    mintBindingToken: vi.fn(async () => ({
      binding_token: 'binding-token-1',
      expires_at: 1_700_000_060_000,
    })),
    dashboardUrl: 'https://dashboard.example/',
    ...overrides,
  };
  const mount = mountAccountBindingPanel(opts);
  return { host, mount, opts };
};

describe('D-174 account binding panel — status states', () => {
  it('renders a loading skeleton before the first reads settle', () => {
    let resolveStatus!: (value: AccountBindingStatusResponse) => void;
    const pendingStatus = new Promise<AccountBindingStatusResponse>((resolve) => {
      resolveStatus = resolve;
    });
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(() => pendingStatus),
    });

    expect(findByAttr(host, ACCOUNT_BINDING_LOADING_ATTR)).not.toBeNull();
    resolveStatus(unbound());
    mount.dispose();
  });

  it('renders not-connected from unbound status', async () => {
    const { host, mount } = mountFixture();
    await mount.whenLoaded();

    expect(mount.viewState()).toBe('not-connected');
    expect(findByAttr(host, ACCOUNT_BINDING_PANEL_STATE_ATTR)?.getAttribute(
      ACCOUNT_BINDING_PANEL_STATE_ATTR,
    )).toBe('not-connected');
    expect(textOf(host)).toContain('Not connected');
    mount.dispose();
  });

  // The session is read on an UNBOUND server only inside the user-initiated
  // connect action (never on panel open — see the session-gate describe), so
  // that press is where `connected-no-server` becomes reachable: signed in at
  // recued.com, but the bind that follows didn't land.
  it('renders connected-but-no-server when Connect finds a session the bind cannot use', async () => {
    const { host, mount } = mountFixture({
      runReadSession: vi.fn(async () => ({
        authenticated: true,
        user: { id: 'acct-1', email: 'mary@example.com' },
        expiresAt: 1_700_000_100_000,
        csrfToken: 'csrf',
      })),
      mintBindingToken: vi.fn(async () => {
        throw new Error('Recued could not make the link token.');
      }),
    });
    await mount.whenLoaded();
    expect(mount.viewState()).toBe('not-connected');

    await mount.connect();

    expect(mount.viewState()).toBe('connected-no-server');
    expect(findByAttr(host, ACCOUNT_BINDING_SESSION_ATTR)?.textContent).toContain('mary@example.com');
    expect(findByAttr(host, ACCOUNT_BINDING_STATUS_CHIP_ATTR)?.textContent).toBe('Not connected');
    mount.dispose();
  });

  it('renders bound-active with the secret-free binding summary', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runProStatus: vi.fn(async () => proStatus()),
    });
    await mount.whenLoaded();

    const rendered = textOf(host);
    expect(mount.viewState()).toBe('bound-active');
    expect(findByAttr(host, ACCOUNT_BINDING_SUMMARY_ATTR)).not.toBeNull();
    expect(rendered).toContain('acct-1 (@mary)');
    expect(rendered).toContain('mary.recued.net');
    expect(rendered).not.toContain('server_scoped_credential');
    expect(rendered).not.toContain('binding-token');
    // The word the card's own Connect and Disconnect use. ⛔ It said "Bound".
    expect(findByAttr(host, ACCOUNT_BINDING_STATUS_CHIP_ATTR)?.textContent).toBe('Connected');
    // ⛔ The Pro card named its protocols, "(DDNS)" and "(ACME)".
    expect(rendered).toContain('a public web address and an auto-renewing HTTPS certificate');
    expect(rendered).not.toMatch(/DDNS|ACME/);
    mount.dispose();
  });
});

describe('D-174 account binding panel — connect flow', () => {
  it('owns a Connect mutation through its authoritative refresh', async () => {
    let statusCalls = 0;
    let resolveRefresh!: (value: AccountBindingStatusResponse) => void;
    const refreshed = new Promise<AccountBindingStatusResponse>((resolve) => {
      resolveRefresh = resolve;
    });
    const runBindingStatus = vi.fn(() => {
      statusCalls += 1;
      return statusCalls === 1 ? Promise.resolve(unbound()) : refreshed;
    });
    let resolveBind!: (value: AccountBindResult) => void;
    const runBind = vi.fn(
      () => new Promise<AccountBindResult>((resolve) => {
        resolveBind = resolve;
      }),
    );
    const { mount } = mountFixture({ runBindingStatus, runBind });
    await mount.whenLoaded();

    expect(mount.hasInFlightWork()).toBe(false);
    const pending = mount.connect();
    expect(mount.hasInFlightWork()).toBe(true);
    await Promise.resolve();
    resolveBind({ outcome: 'bound', binding: summary() });
    for (let i = 0; i < 4 && runBindingStatus.mock.calls.length < 2; i += 1) {
      await Promise.resolve();
    }
    expect(runBindingStatus).toHaveBeenCalledTimes(2);
    expect(mount.hasInFlightWork()).toBe(true);

    resolveRefresh(bound());
    await pending;
    expect(mount.hasInFlightWork()).toBe(false);
    mount.dispose();
  });

  it('keeps the Connect command focusable, busy, and single-flight', async () => {
    let resolveBind!: (value: AccountBindResult) => void;
    const runBind = vi.fn(
      () => new Promise<AccountBindResult>((resolve) => {
        resolveBind = resolve;
      }),
    );
    const { host, mount, opts } = mountFixture({ runBind });
    await mount.whenLoaded();

    findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)?.click();
    const pending = findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR);
    expect(pending?.textContent).toBe('Connecting…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    pending?.click();
    pending?.click();
    expect(opts.mintBindingToken).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(runBind).toHaveBeenCalledTimes(1);

    resolveBind({ outcome: 'bound', binding: summary() });
    await Promise.resolve();
    mount.dispose();
  });

  it('mints a binding token and relays it to account.bind on bound', async () => {
    let current = unbound();
    const next = bound();
    const runBind = vi.fn(async (args): Promise<AccountBindResult> => {
      expect(args).toEqual({ binding_token: 'binding-token-1' });
      current = next;
      return { outcome: 'bound', binding: next.binding! };
    });
    const { mount, opts } = mountFixture({
      runBindingStatus: vi.fn(async () => current),
      runBind,
    });
    await mount.whenLoaded();
    await mount.connect();

    expect(opts.mintBindingToken).toHaveBeenCalledTimes(1);
    expect(runBind).toHaveBeenCalledTimes(1);
    expect(mount.getState().bindingStatus?.status).toBe('bound');
    expect(mount.getState().actionMessage).toContain('Your server is hooked up');
    mount.dispose();
  });

  it('refreshes status after a rebound result', async () => {
    let current = unbound();
    const reboundBinding = summary({
      account_id: 'acct-2',
      publisher_handle: 'sara',
      rebound_at: 1_700_000_010_000,
    });
    const runBind = vi.fn(async (): Promise<AccountBindResult> => {
      current = bound(reboundBinding);
      return {
        outcome: 'rebound',
        binding: reboundBinding,
        previous_account_id: 'acct-1',
      };
    });
    const { mount } = mountFixture({
      runBindingStatus: vi.fn(async () => current),
      runBind,
    });
    await mount.whenLoaded();
    await mount.connect();

    expect(mount.getState().bindingStatus?.binding?.account_id).toBe('acct-2');
    expect(mount.getState().actionMessage).toContain('now belongs to this recued.com account');
    mount.dispose();
  });

  const incomingSession = async () => ({
    ...authedSession(), user: { id: 'acct-new', email: 'sara@example.com' },
  });

  it('renders conflict and re-mints before confirm_rebind relay', async () => {
    let current = bound(summary({ account_id: 'acct-old', publisher_handle: 'old' }));
    const reboundBinding = summary({ account_id: 'acct-new', publisher_handle: 'new' });
    const tokens = ['binding-token-1', 'binding-token-2'];
    const runBind = vi.fn(async (args): Promise<AccountBindResult> => {
      if (args.confirm_rebind === true) {
        current = bound(reboundBinding);
        return {
          outcome: 'rebound',
          binding: reboundBinding,
          previous_account_id: 'acct-old',
        };
      }
      return {
        outcome: 'conflict',
        current_owner: current.binding!,
        incoming: { account_id: 'acct-new', publisher_handle: 'new' },
      };
    });
    const { host, mount, opts } = mountFixture({
      runBindingStatus: vi.fn(async () => current),
      runBind,
      runReadSession: incomingSession,
      mintBindingToken: vi.fn(async () => ({
        binding_token: tokens.shift() ?? 'missing',
        expires_at: 1_700_000_060_000,
      })),
    });
    await mount.whenLoaded();
    await mount.connect();

    expect(mount.viewState()).toBe('conflict');
    expect(mount.hasInFlightWork()).toBe(false);
    const conflictDialog = findByAttr(host, 'role', 'alertdialog');
    expect(conflictDialog).not.toBeNull();
    expect(conflictDialog?.getAttribute('aria-labelledby'))
      .toBe('account-binding-conflict-title');
    expect(findByAttr(host, ACCOUNT_BINDING_CONFIRM_REBIND_ATTR)).not.toBeNull();
    expect(textOf(host)).toContain('acct-old (@old)');
    expect(textOf(host)).toContain('sara@example.com (@new)');

    await mount.confirmRebind();
    expect(opts.mintBindingToken).toHaveBeenCalledTimes(2);
    expect(runBind).toHaveBeenLastCalledWith({
      binding_token: 'binding-token-2',
      confirm_rebind: true,
    });
    expect(mount.viewState()).toBe('bound-active');
    mount.dispose();
  });

  it('keeps the move confirmation focusable, busy, and single-flight', async () => {
    let resolveRebind!: (value: AccountBindResult) => void;
    const rebind = new Promise<AccountBindResult>((resolve) => {
      resolveRebind = resolve;
    });
    const runBind = vi.fn((args): Promise<AccountBindResult> => {
      if (args.confirm_rebind === true) return rebind;
      return Promise.resolve({
        outcome: 'conflict',
        current_owner: summary({ account_id: 'acct-old' }),
        incoming: { account_id: 'acct-new', publisher_handle: 'new' },
      });
    });
    const { host, mount, opts } = mountFixture({
      runBindingStatus: vi.fn(async () => bound(summary({ account_id: 'acct-old' }))),
      runBind,
      runReadSession: incomingSession,
    });
    await mount.whenLoaded();
    await mount.connect();

    findByAttr(host, ACCOUNT_BINDING_CONFIRM_REBIND_ATTR)?.click();
    expect(mount.hasInFlightWork()).toBe(true);
    const confirm = findByAttr(host, ACCOUNT_BINDING_CONFIRM_REBIND_ATTR);
    const cancel = findByAttr(host, ACCOUNT_BINDING_CANCEL_REBIND_ATTR);
    expect(confirm?.textContent).toBe('Moving…');
    expect(confirm?.getAttribute('aria-disabled')).toBe('true');
    expect(confirm?.getAttribute('aria-busy')).toBe('true');
    expect(confirm?.disabled).toBe(false);
    expect(cancel?.getAttribute('aria-disabled')).toBe('true');
    expect(cancel?.disabled).toBe(false);
    confirm?.click();
    cancel?.click();
    await vi.waitFor(() => expect(runBind).toHaveBeenCalledTimes(2));
    expect(opts.mintBindingToken).toHaveBeenCalledTimes(2);

    resolveRebind({
      outcome: 'rebound',
      binding: summary({ account_id: 'acct-new' }),
      previous_account_id: 'acct-old',
    });
    await Promise.resolve();
    mount.dispose();
  });

  it('cancels a conflict without relaying a confirm_rebind', async () => {
    const runBind = vi.fn(async (): Promise<AccountBindResult> => ({
      outcome: 'conflict',
      current_owner: summary({ account_id: 'acct-old' }),
      incoming: { account_id: 'acct-new', publisher_handle: 'new' },
    }));
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound(summary({ account_id: 'acct-old' }))),
      runBind,
      runReadSession: incomingSession,
    });
    await mount.whenLoaded();
    await mount.connect();

    mount.cancelRebind();
    expect(mount.viewState()).toBe('bound-other-account');
    expect(findByAttr(host, 'role', 'alertdialog')).toBeNull();
    expect(mount.getState().actionMessage).toBe('Nothing was moved.');
    expect(runBind).toHaveBeenCalledTimes(1);
    mount.dispose();
  });
});

describe('D-174 account binding panel — unbind and Pro status', () => {
  // ⛔ Both alert dialogs ignored Escape.
  it('closes the Disconnect confirmation on Escape, without disconnecting', async () => {
    const { host, mount, opts } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
    });
    await mount.whenLoaded();
    findByAttr(host, ACCOUNT_BINDING_UNBIND_ATTR)?.click();
    expect(findByAttr(host, ACCOUNT_BINDING_UNBIND_CONFIRMATION_ATTR)).not.toBeNull();

    const panel = (host as unknown as { children: Array<{ listeners: Map<string, Array<(ev: unknown) => void>> }> }).children[0]!;
    for (const fn of panel.listeners.get('keydown') ?? []) {
      fn({ key: 'Escape', isComposing: false, preventDefault: () => {} });
    }

    expect(findByAttr(host, ACCOUNT_BINDING_UNBIND_CONFIRMATION_ATTR)).toBeNull();
    expect(opts.runUnbind).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('reviews Disconnect safely and Cancel does not call account.unbind', async () => {
    const { host, mount, opts } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runReadSession: async () => authedSession(),
    });
    await mount.whenLoaded();

    findByAttr(host, ACCOUNT_BINDING_UNBIND_ATTR)?.click();
    const confirmation = findByAttr(
      host,
      ACCOUNT_BINDING_UNBIND_CONFIRMATION_ATTR,
    );
    expect(confirmation).not.toBeNull();
    expect(confirmation?.getAttribute('role')).toBe('alertdialog');
    expect(confirmation?.getAttribute('aria-labelledby'))
      .toBe('account-binding-unbind-title');
    expect(confirmation?.getAttribute('aria-describedby'))
      .toBe('account-binding-unbind-description');
    expect(findByAttr(host, ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR)?.textContent)
      .toBe('Disconnect server');
    expect(textOf(confirmation!)).toContain('This browser stays signed in');
    expect(opts.runUnbind).not.toHaveBeenCalled();

    findByAttr(host, ACCOUNT_BINDING_CANCEL_UNBIND_ATTR)?.click();
    expect(findByAttr(host, ACCOUNT_BINDING_UNBIND_CONFIRMATION_ATTR)).toBeNull();
    expect(opts.runUnbind).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('keeps Confirm Disconnect focusable, busy, and single-flight', async () => {
    let resolveUnbind!: (value: AccountUnbindResult) => void;
    const runUnbind = vi.fn(
      () => new Promise<AccountUnbindResult>((resolve) => {
        resolveUnbind = resolve;
      }),
    );
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runUnbind,
    });
    await mount.whenLoaded();
    findByAttr(host, ACCOUNT_BINDING_UNBIND_ATTR)?.click();

    findByAttr(host, ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR)?.click();
    expect(mount.hasInFlightWork()).toBe(true);
    const confirm = findByAttr(host, ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR);
    const cancel = findByAttr(host, ACCOUNT_BINDING_CANCEL_UNBIND_ATTR);
    expect(confirm?.textContent).toBe('Disconnecting…');
    expect(confirm?.getAttribute('aria-disabled')).toBe('true');
    expect(confirm?.getAttribute('aria-busy')).toBe('true');
    expect(confirm?.disabled).toBe(false);
    expect(cancel?.getAttribute('aria-disabled')).toBe('true');
    expect(cancel?.disabled).toBe(false);
    confirm?.click();
    cancel?.click();
    await vi.waitFor(() => expect(runUnbind).toHaveBeenCalledTimes(1));

    resolveUnbind({ outcome: 'unbound', previous: summary() });
    await Promise.resolve();
    mount.dispose();
  });

  it('calls account.unbind and handles the idempotent not_bound path', async () => {
    const { host, mount, opts } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runUnbind: vi.fn(async (): Promise<AccountUnbindResult> => ({
        outcome: 'not_bound',
      })),
    });
    await mount.whenLoaded();
    await mount.unbind();

    expect(opts.runUnbind).toHaveBeenCalledTimes(1);
    expect(mount.hasInFlightWork()).toBe(false);
    expect(findByAttr(host, ACCOUNT_BINDING_ACTION_MESSAGE_ATTR)).not.toBeNull();
    expect(textOf(host)).toContain('This server was not hooked up');
    mount.dispose();
  });

  // ⛔ It said "no longer hooked up to recued.com" every time, while the
  // server only forgot its own copy and recued.com kept listing it.
  it.each([
    ['released', 'Your server is no longer hooked up to recued.com.'],
    ['not_listed', 'Your server is no longer hooked up to recued.com.'],
    ['not_told', 'recued.com was not told, so it still lists this server'],
    // A server too old to tell recued.com reports nothing — and told nobody.
    [undefined, 'recued.com was not told, so it still lists this server'],
  ] as const)('after Disconnect with recued.com %s, says what happened there', async (cloud, words) => {
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runUnbind: vi.fn(async (): Promise<AccountUnbindResult> => ({
        outcome: 'unbound',
        previous: summary(),
        ...(cloud ? { cloud } : {}),
      })),
    });
    await mount.whenLoaded();
    await mount.unbind();

    expect(findByAttr(host, ACCOUNT_BINDING_ACTION_MESSAGE_ATTR)?.textContent).toContain(words);
    mount.dispose();
  });

  it('offers the Free account a subscription and keeps the handle in Marketplace', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: async () => bound(),
      runProStatus: async () => proStatus({
        entitlement: 'not_entitled',
        items: {
          handle: proItem('active'),
          ddns: proItem('inactive-free', { detail: 'free_account' }),
          acme: proItem('inactive-free', { detail: 'free_account' }),
        },
      }),
    });
    await mount.whenLoaded();
    expect(findAllByAttr(host, ACCOUNT_BINDING_PRO_ITEM_ATTR)).toHaveLength(0);
    expect(textOf(host)).toContain('set up your own domain');
    const cta = findByAttr(host, ACCOUNT_BINDING_PRO_SUBSCRIBE_ATTR);
    expect(cta?.getAttribute('href')).toBe('https://dashboard.example/');
    expect(cta?.className).toContain('rx-btn-secondary');
    expect(textOf(host)).toContain('Subscribe in dashboard');
    // The handle that used to be a Pro item now lives in the Free-account card.
    expect(findByAttr(host, ACCOUNT_BINDING_FREE_HANDLE_ATTR)).not.toBeNull();
    mount.dispose();
  });

  it('surfaces RPC errors inline without rejecting the route load', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => {
        throw new Error('unknown method: account.bindingStatus');
      }),
      runProStatus: vi.fn(async () => {
        throw new Error('not_configured: pro_convenience.status');
      }),
    });
    await expect(mount.whenLoaded()).resolves.toBeUndefined();

    const errors = findAllByAttr(host, ACCOUNT_BINDING_ERROR_ATTR);
    expect(errors).toHaveLength(2);
    expect(textOf(host)).toContain('unknown method: account.bindingStatus');
    expect(textOf(host)).toContain('not_configured: pro_convenience.status');
    mount.dispose();
  });

  it('gates unknown binding state and retries all account reads in place', async () => {
    let bindingAttempt = 0;
    let proAttempt = 0;
    let resolveBinding!: (value: AccountBindingStatusResponse) => void;
    let resolvePro!: (value: ProConvenienceStatusResponse) => void;
    const runBindingStatus = vi.fn(() => {
      bindingAttempt += 1;
      if (bindingAttempt === 1) {
        return Promise.reject(new Error('binding status unavailable'));
      }
      return new Promise<AccountBindingStatusResponse>((resolve) => {
        resolveBinding = resolve;
      });
    });
    const runProStatus = vi.fn(() => {
      proAttempt += 1;
      if (proAttempt === 1) {
        return Promise.reject(new Error('plan status unavailable'));
      }
      return new Promise<ProConvenienceStatusResponse>((resolve) => {
        resolvePro = resolve;
      });
    });
    const runReadSession = vi.fn(async () => authedSession());
    const { host, mount } = mountFixture({
      runBindingStatus,
      runProStatus,
      runReadSession,
    });
    await mount.whenLoaded();

    // Two chips, not three: an UNKNOWN binding state is not a bound one, so the
    // panel must not go ask recued.com about it.
    expect(findAllByAttr(host, ACCOUNT_BINDING_ERROR_ATTR)).toHaveLength(2);
    expect(runReadSession).not.toHaveBeenCalled();
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)).toBeNull();
    findByAttr(host, ACCOUNT_BINDING_RETRY_ATTR)?.click();
    const retry = findByAttr(host, ACCOUNT_BINDING_RETRY_ATTR);
    expect(retry?.textContent).toBe('Refreshing…');
    expect(retry?.getAttribute('aria-disabled')).toBe('true');
    expect(retry?.getAttribute('aria-busy')).toBe('true');
    expect(retry?.disabled).toBe(false);
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)).toBeNull();
    retry?.click();
    retry?.click();
    expect(runBindingStatus).toHaveBeenCalledTimes(2);
    expect(runProStatus).toHaveBeenCalledTimes(2);

    resolveBinding(bound());
    resolvePro(proStatus());
    await mount.whenLoaded();
    // The retry landed a KNOWN bound server — now the session read joins in.
    expect(runReadSession).toHaveBeenCalledTimes(1);
    expect(findAllByAttr(host, ACCOUNT_BINDING_ERROR_ATTR)).toHaveLength(0);
    expect(findByAttr(host, ACCOUNT_BINDING_RETRY_ATTR)?.textContent).toBe('Refresh status');
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_UNBIND_ATTR)).not.toBeNull();
    mount.dispose();
  });

  it('replaces a raw recued.com fetch failure with contextual recovery copy', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runProStatus: vi.fn(async () => proStatus()),
      runReadSession: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });
    await mount.whenLoaded();

    expect(textOf(host)).toContain(
      'Recued could not reach recued.com. Your own server is still connected.',
    );
    expect(textOf(host)).not.toContain('Failed to fetch');
    mount.dispose();
  });
});

describe('R27 account panel — Free-account card', () => {
  it('renders the marketplace handle, Publishing Free, and a Manage-in-dashboard link', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: async () => bound(),
      runProStatus: async () => proStatus({ entitlement: 'not_entitled', publisher_handle: 'mary' }),
    });
    await mount.whenLoaded();

    const freeCard = findByAttr(host, ACCOUNT_BINDING_FREE_CARD_ATTR);
    expect(freeCard).not.toBeNull();
    expect(textOf(freeCard!)).toContain('Marketplace');
    expect(textOf(freeCard!)).toContain(
      'Publishing Recipes and Packs is free on every plan.',
    );
    expect(findByAttr(host, ACCOUNT_BINDING_FREE_HANDLE_ATTR)).not.toBeNull();
    expect(textOf(freeCard!)).toContain('@mary');
    expect(textOf(freeCard!)).toContain('Publishing');
    const manage = findByAttr(host, ACCOUNT_BINDING_PUBLISHING_LINK_ATTR);
    expect(manage?.getAttribute('href')).toBe('https://dashboard.example/');
    expect(manage?.textContent).toBe('Manage in dashboard');
    expect(manage?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(findByAttr(host, ACCOUNT_BINDING_FREE_CLAIM_ATTR)).toBeNull();
    mount.dispose();
  });

  it('never tells a Pro owner that the account is free', async () => {
    // ⛔ It said "Free account" / "Your recued.com account is free" on every
    // plan, beside the Pro card's "Pro — active".
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runProStatus: vi.fn(async () => proStatus()),
    });
    await mount.whenLoaded();
    const card = textOf(findByAttr(host, ACCOUNT_BINDING_FREE_CARD_ATTR)!);
    expect(card).not.toContain('Free account');
    expect(card).not.toContain('account is free');
    expect(textOf(host)).toContain('Pro — active');
    mount.dispose();
  });

  it('prompts to claim a handle in the dashboard when none is reserved', async () => {
    const { host, mount } = mountFixture({
      runProStatus: vi.fn(async () => unboundProStatus()),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, ACCOUNT_BINDING_FREE_HANDLE_ATTR)).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_FREE_CLAIM_ATTR)).not.toBeNull();
    const link = findByAttr(host, ACCOUNT_BINDING_PUBLISHING_LINK_ATTR);
    expect(link?.textContent).toBe('Pick your name in the dashboard');
    expect(link?.getAttribute('href')).toBe('https://dashboard.example/');
    expect(link?.className).toContain('rx-btn-secondary');
    mount.dispose();
  });

  it('surfaces a plan failure once, before Marketplace and billing', async () => {
    const { host, mount } = mountFixture({
      runProStatus: vi.fn(async () => {
        throw new Error('not_configured: pro_convenience.status');
      }),
    });
    await mount.whenLoaded();

    expect(findAllByAttr(host, ACCOUNT_BINDING_ERROR_ATTR, 'proStatus')).toHaveLength(1);
    mount.dispose();
  });
});

// The Settings route mounts EVERY section eagerly, so this panel's mount is
// reached by opening any settings surface. Its session read is the only
// cross-origin call it makes — to the auth Worker at `auth.recued.com` — and a
// self-hosted server with no account must never make it just because its owner
// opened Settings.
describe('account panel — recued.com session gate', () => {
  it('does not read the recued.com session when the server is unbound', async () => {
    const runReadSession = vi.fn(async () => authedSession());
    const { host, mount } = mountFixture({ runReadSession });
    await mount.whenLoaded();

    expect(runReadSession).not.toHaveBeenCalled();
    // …and the panel is still usable: status renders and Connect is offered.
    expect(mount.viewState()).toBe('not-connected');
    expect(mount.getState().errors.session).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)?.textContent)
      .toBe('Connect your recued.com account');
    mount.dispose();
  });

  it('reads the recued.com session when the server holds a binding', async () => {
    const runReadSession = vi.fn(async () => authedSession());
    const { mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runProStatus: vi.fn(async () => proStatus()),
      runReadSession,
    });
    await mount.whenLoaded();

    expect(runReadSession).toHaveBeenCalledTimes(1);
    expect(mount.getState().session?.authenticated).toBe(true);
    mount.dispose();
  });

  it('reads the recued.com session on an unbound server when the owner presses Connect', async () => {
    const runReadSession = vi.fn(async () => authedSession());
    const { host, mount } = mountFixture({ runReadSession });
    await mount.whenLoaded();
    expect(runReadSession).not.toHaveBeenCalled();

    findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)?.click();
    await mount.whenLoaded();

    expect(runReadSession).toHaveBeenCalledTimes(1);
    mount.dispose();
  });

  it('keeps a session already read when the server is later unbound', async () => {
    let status = bound();
    const runReadSession = vi.fn(async () => authedSession());
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => status),
      runProStatus: vi.fn(async () => proStatus()),
      runReadSession,
      runUnbind: vi.fn(async (): Promise<AccountUnbindResult> => {
        status = unbound();
        return { outcome: 'unbound', previous: summary() };
      }),
      runSignOut: vi.fn(async () => {}),
    });
    await mount.whenLoaded();
    expect(runReadSession).toHaveBeenCalledTimes(1);

    await mount.unbind();

    // Unbinding the SERVER does not sign the BROWSER out, so the last known
    // session survives the (now skipped) read — no second cloud call to learn
    // something that did not change.
    expect(runReadSession).toHaveBeenCalledTimes(1);
    expect(mount.getState().bindingStatus?.status).toBe('unbound');
    expect(findByAttr(host, ACCOUNT_BINDING_SESSION_ATTR)?.textContent)
      .toContain('mary@example.com');
    mount.dispose();
  });
});

describe('R27 account panel — recued.com session sign-out', () => {
  const unauthed = (): AccountBindingAuthSession => ({
    authenticated: false,
    user: null,
    expiresAt: 0,
    csrfToken: 'csrf',
  });

  // A signed-in browser on a BOUND server — the only mount that reads the
  // recued.com session (the gate; see the session-gate describe). Mounting
  // these against an unbound server would assert the sign-out UI against a
  // session the panel deliberately never fetched, so "no Sign out button"
  // would pass for the wrong reason.
  const mountSignedInFixture = (
    overrides: Partial<MountAccountBindingPanelOptions> = {},
  ) => mountFixture({
    runBindingStatus: vi.fn(async () => bound()),
    runProStatus: vi.fn(async () => proStatus()),
    ...overrides,
  });

  it('shows "Signed in as" + a Sign out action when authenticated and a signout caller is wired', async () => {
    const { host, mount } = mountSignedInFixture({
      runReadSession: vi.fn(async () => authedSession()),
      runSignOut: vi.fn(async () => {}),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)).not.toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_SESSION_ATTR)?.textContent)
      .toContain('mary@example.com');
    mount.dispose();
  });

  it('hides Sign out when no session is authenticated', async () => {
    const { host, mount } = mountSignedInFixture({
      runReadSession: vi.fn(async () => unauthed()),
      runSignOut: vi.fn(async () => {}),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_SESSION_ATTR)).toBeNull();
    mount.dispose();
  });

  it('hides Sign out when signed in but no signout caller is wired', async () => {
    const { host, mount } = mountSignedInFixture({
      runReadSession: vi.fn(async () => authedSession()),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)).toBeNull();
    mount.dispose();
  });

  it('keeps Sign out focusable, busy, and single-flight', async () => {
    let resolveSignOut!: () => void;
    const runSignOut = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveSignOut = resolve;
      }),
    );
    const { host, mount } = mountSignedInFixture({
      runReadSession: vi.fn(async () => authedSession()),
      runSignOut,
    });
    await mount.whenLoaded();

    findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)?.click();
    expect(mount.hasInFlightWork()).toBe(true);
    const pending = findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR);
    expect(pending?.textContent).toBe('Signing out…');
    expect(pending?.getAttribute('aria-disabled')).toBe('true');
    expect(pending?.getAttribute('aria-busy')).toBe('true');
    expect(pending?.disabled).toBe(false);
    pending?.click();
    pending?.click();
    expect(runSignOut).toHaveBeenCalledTimes(1);

    resolveSignOut();
    await Promise.resolve();
    mount.dispose();
  });

  it('signs out, reports the pairing-unchanged message, and clears the session UI', async () => {
    let session: AccountBindingAuthSession = authedSession();
    const runSignOut = vi.fn(async () => {
      session = unauthed();
    });
    const { host, mount } = mountSignedInFixture({
      runReadSession: vi.fn(async () => session),
      runSignOut,
    });
    await mount.whenLoaded();
    expect(findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)).not.toBeNull();

    await mount.signOut();

    expect(runSignOut).toHaveBeenCalledTimes(1);
    expect(mount.hasInFlightWork()).toBe(false);
    expect(mount.getState().actionMessage).toContain('Signed out of recued.com');
    expect(mount.getState().actionMessage).toContain('Your server is still paired');
    expect(findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_SESSION_ATTR)).toBeNull();
    mount.dispose();
  });

  it('keeps the session cleared even if the post-sign-out re-read fails', async () => {
    let signedOut = false;
    const runReadSession = vi.fn(async () => {
      if (signedOut) throw new Error('network blip on re-read');
      return authedSession();
    });
    const runSignOut = vi.fn(async () => {
      signedOut = true;
    });
    const { host, mount } = mountSignedInFixture({ runReadSession, runSignOut });
    await mount.whenLoaded();
    expect(findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)).not.toBeNull();

    await mount.signOut();

    expect(runSignOut).toHaveBeenCalledTimes(1);
    // The follow-up session read rejected, but the UI must NOT revert to a stale
    // authenticated state — the local clear is authoritative after success.
    expect(findByAttr(host, ACCOUNT_BINDING_SIGNOUT_ATTR)).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_SESSION_ATTR)).toBeNull();
    expect(mount.getState().session).toBeNull();
    expect(mount.getState().actionMessage).toContain('Signed out of recued.com');
    mount.dispose();
  });

  it('does not unbind the server (sign-out is not Disconnect)', async () => {
    let session: AccountBindingAuthSession = authedSession();
    const runUnbind = vi.fn(async (): Promise<AccountUnbindResult> => ({ outcome: 'not_bound' }));
    const { mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runReadSession: vi.fn(async () => session),
      runSignOut: vi.fn(async () => {
        session = unauthed();
      }),
      runUnbind,
    });
    await mount.whenLoaded();
    await mount.signOut();

    expect(runUnbind).not.toHaveBeenCalled();
    expect(mount.getState().bindingStatus?.status).toBe('bound');
    mount.dispose();
  });
});

describe('R27 account panel — Pro lifecycle line', () => {
  const cases: Array<[ProConvenienceStatusResponse['entitlement'], string]> = [
    ['entitled', 'Pro — active'],
    ['not_entitled', 'Free account'],
    ['unbound', 'No account connected'],
    ['pending', 'Checking plan'],
    ['unavailable', 'Plan unavailable'],
  ];

  for (const [entitlement, label] of cases) {
    it(`renders the "${label}" plan line for entitlement=${entitlement}`, async () => {
      const { host, mount } = mountFixture({
        runBindingStatus: async () => entitlement === 'unbound' ? unbound() : bound(),
        runProStatus: async () => entitlement === 'unbound' ? unboundProStatus() : proStatus({ entitlement }),
      });
      await mount.whenLoaded();

      const line = findByAttr(host, ACCOUNT_BINDING_PRO_LIFECYCLE_ATTR);
      expect(line).not.toBeNull();
      expect(textOf(line!)).toContain(label);
      mount.dispose();
    });
  }

  it('labels the Pro CTA "Manage billing" when entitled', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: async () => bound(),
      runProStatus: async () => proStatus(),
    });
    await mount.whenLoaded();

    expect(findByAttr(host, ACCOUNT_BINDING_PRO_SUBSCRIBE_ATTR)?.textContent)
      .toBe('Manage billing in dashboard');
    mount.dispose();
  });
});

/** The card explaining ITSELF on a server that is not the handle's anchor.
 *
 *  The case: several servers bound to one account, on one LAN. Exactly one can
 *  own the forwarded port and exactly one can hold the handle, so the others
 *  reported "Not set up yet" — which reads as a chore the owner forgot, for an
 *  arrangement that is both normal and already decided elsewhere. */
describe('Pro card — handle anchored to another server', () => {
  const elsewhere = (): ProConvenienceStatusResponse =>
    proStatus({
      entitlement: 'entitled',
      items: {
        handle: proItem('inactive-elsewhere', { detail: 'handle_on_another_server' }),
        ddns: proItem('inactive-elsewhere', { detail: 'handle_on_another_server' }),
        acme: proItem('inactive-elsewhere', { detail: 'handle_on_another_server' }),
      },
    });

  it('says where the handle is and why nothing is set up here', async () => {
    const { host, mount } = mountFixture({ runBindingStatus: async () => bound(), runProStatus: async () => elsewhere() });
    await mount.whenLoaded();

    const text = textOf(host);
    expect(text).toContain('On another server');
    expect(findAllByAttr(host, ACCOUNT_BINDING_PRO_ITEM_ATTR)).toHaveLength(2);
    expect(findByAttr(host, ACCOUNT_BINDING_PRO_ITEM_ATTR, 'handle')).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_PRO_ITEM_ATTR, 'ddns')).not.toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_PRO_ITEM_ATTR, 'acme')).not.toBeNull();
    expect(text).toContain('Only one server can use this address at a time');
    // The two words this exists to stop saying.
    expect(text).not.toContain('Not set up yet');
    // And it is not dressed as a fault: the account is fine, the plan is fine.
    expect(text).not.toContain('Error');
    mount.dispose();
  });

  /** ⛔⛔ THE PWA MEETS A NEWER SERVER ACROSS A CACHE LIFETIME, NOT A RELEASE.
   *  The bundle is served by the server but held by a service worker, so a code
   *  minted after an upgrade lands in a renderer that predates it. Both switches
   *  are exhaustive, which is a COMPILE-time guarantee about this build and says
   *  nothing about the value arriving on the wire — and a bare fall-out assigns
   *  `textContent = undefined`, which the DOM renders as the word "undefined". */
  it('does not print "undefined" into the card for vocabulary it predates', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: async () => bound(),
      runProStatus: vi.fn(async () => proStatus({
        entitlement: 'entitled',
        items: {
          handle: proItem('active'),
          ddns: proItem(
            'a-state-from-the-future' as ProConvenienceItemState,
            { detail: 'a-code-from-the-future' as ProConvenienceItem['detail'] },
          ),
          acme: proItem('active', { expires_at: 1_710_000_000_000 }),
        },
      })),
    });
    await mount.whenLoaded();

    expect(textOf(host)).not.toContain('undefined');
    // The state chip is required, so it degrades to a visible admission rather
    // than vanishing; the detail is optional, so it simply drops.
    expect(textOf(host)).toContain('Unknown');
    mount.dispose();
  });
});

describe('D-174 account binding panel — a server on another account', () => {
  const elsewhere = () => bound(summary({ account_id: 'acct-old', publisher_handle: 'legacy' }));

  it('says the server is on another account and offers to move it to the one signed in here', async () => {
    // ⛔ The card said "Bound" beside "Signed in as …" and another account's
    // name; the difference surfaced only after pressing Connect.
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => elsewhere()),
      runReadSession: vi.fn(async () => authedSession()),
    });
    await mount.whenLoaded();
    expect(mount.viewState()).toBe('bound-other-account');
    expect(findByAttr(host, ACCOUNT_BINDING_STATUS_CHIP_ATTR)?.textContent).toBe('On another account');
    expect(findByAttr(host, ACCOUNT_BINDING_OTHER_ACCOUNT_ATTR)?.textContent).toBe(
      'Moving the server to mary@example.com removes it from the current account.',
    );
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)?.textContent).toBe('Move server to mary@example.com');
    mount.dispose();
  });

  it('does not propose an ownership change for the signed-in account', async () => {
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => bound()),
      runReadSession: vi.fn(async () => authedSession()),
    });
    await mount.whenLoaded();
    expect(mount.viewState()).toBe('bound-active');
    expect(findByAttr(host, ACCOUNT_BINDING_OTHER_ACCOUNT_ATTR)).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)).toBeNull();
    mount.dispose();
  });

  it('the move confirmation names where the server goes', async () => {
    // ⛔ "Yes, move it" did not say to which account.
    const { host, mount } = mountFixture({
      runBindingStatus: vi.fn(async () => elsewhere()),
      runReadSession: vi.fn(async () => authedSession()),
      runBind: vi.fn(async (): Promise<AccountBindResult> => ({
        outcome: 'conflict',
        current_owner: summary({ account_id: 'acct-old', publisher_handle: 'legacy' }),
        incoming: { account_id: 'acct-1', publisher_handle: 'mary' },
      })),
    });
    await mount.whenLoaded();
    await mount.connect();
    expect(findByAttr(host, ACCOUNT_BINDING_CONFIRM_REBIND_ATTR)?.textContent)
      .toBe('Move to mary@example.com');
    expect(textOf(host)).toContain('acct-old (@legacy)');
    expect(textOf(host)).toContain('mary@example.com (@mary)');
    mount.dispose();
  });
});

describe('D-174 account binding panel — a failed Connect never shows its code', () => {
  // ⛔ The server's text was shown as-is: "account binding exchange failed
  // (account_not_authenticated)".
  it.each([
    ['token_expired', 'That took too long, so recued.com stopped waiting. Try again.'],
    ['account_not_authenticated', 'Your recued.com sign-in has ended. Sign in again, then try again.'],
    ['exchange_unavailable', 'Your server could not reach recued.com. Check its internet connection, then try again.'],
    ['internal', 'recued.com had a problem. Try again in a minute.'],
    ['proof_invalid', 'recued.com did not accept this request. Try again.'],
    ['a_reason_from_a_newer_server', 'Recued could not connect your server to recued.com. Try again.'],
  ])('%s', async (reason, copy) => {
    const { host, mount } = mountFixture({
      runBind: vi.fn(async (): Promise<AccountBindResult> => {
        throw new RpcError(
          'binding_exchange_failed', `account binding exchange failed (${reason})`, 400, 'account.bind', { reason },
        );
      }),
    });
    await mount.whenLoaded();
    await mount.connect();
    expect(findByAttr(host, ACCOUNT_BINDING_ERROR_ATTR, 'action')?.textContent).toBe(copy);
    expect(textOf(host)).not.toContain(reason);
    mount.dispose();
  });

  it('a server still starting says so', async () => {
    const { host, mount } = mountFixture({
      runBind: vi.fn(async (): Promise<AccountBindResult> => {
        throw new RpcError('not_ready', 'server signing identity is not ready yet; retry after boot', 503);
      }),
    });
    await mount.whenLoaded();
    await mount.connect();
    expect(findByAttr(host, ACCOUNT_BINDING_ERROR_ATTR, 'action')?.textContent)
      .toBe('Your server is still starting. Try again in a moment.');
    mount.dispose();
  });
});

describe("D-174 account binding panel — another of the account's servers holds its web address", () => {
  // recued.com hands the address to whichever of the account's servers
  // connected last, so connecting this one moves it here.
  const elsewhere = () => proItem('inactive-elsewhere', { detail: 'handle_on_another_server' });
  const heldElsewhere = (): ProConvenienceStatusResponse => proStatus({
    items: { handle: elsewhere(), ddns: elsewhere(), acme: elsewhere() },
  });
  const mounted = (runProStatus: MountAccountBindingPanelOptions['runProStatus']) => mountFixture({
    runBindingStatus: vi.fn(async () => bound()),
    runReadSession: vi.fn(async () => authedSession()),
    runProStatus,
  });

  it('names the button for what it does, and says what moves', async () => {
    // ⛔ It read "Check the connection again", and on a second server it took
    // the account's web address and certificate off the first.
    const { host, mount } = mounted(vi.fn(async () => heldElsewhere()));
    await mount.whenLoaded();
    const connect = findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR);
    expect(connect?.textContent).toBe('Make this your public server');
    expect(connect?.getAttribute('aria-describedby')).toBe('account-binding-public-server-note');
    const note = findByAttr(host, ACCOUNT_BINDING_PUBLIC_SERVER_NOTE_ATTR);
    expect(note?.getAttribute('id')).toBe('account-binding-public-server-note');
    expect(note?.textContent).toBe('Only one server can use mary.recued.net at a time. Moving it here takes it off your other server.');
    mount.dispose();
  });

  it.each([
    ['active', proItem('active'), 'This server now holds mary.recued.net and its certificate.'],
    ['pending', proItem('pending'), 'HTTPS certificate pending'],
    ['expired', proItem('error', { detail: 'cert_expired' }), 'HTTPS certificate has expired'],
    ['unreachable', proItem('awaiting-reachability'), 'Waiting for this server to be reachable'],
  ] as const)('reports the refreshed certificate state after a move (%s)', async (kind, acme, words) => {
    let transferred = false;
    const { host, mount, opts } = mountFixture({
      runBindingStatus: async () => bound(),
      runReadSession: async () => authedSession(),
      runProStatus: async () => transferred
        ? proStatus({ items: { handle: proItem('active'), ddns: kind === 'unreachable' ? acme : proItem('active'), acme } })
        : heldElsewhere(),
      runBind: vi.fn(async (): Promise<AccountBindResult> => {
        transferred = true;
        return { outcome: 'bound', binding: summary() };
      }),
    });
    await mount.whenLoaded();
    await mount.connect();
    expect(opts.mintBindingToken).not.toHaveBeenCalled();
    findByAttr(host, ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR)!.click();
    await mount.whenLoaded();
    expect(opts.runBind).toHaveBeenCalledExactlyOnceWith({ binding_token: 'binding-token-1' });
    const message = mount.getState().actionMessage;
    expect(message).toContain(words);
    if (kind !== 'active') expect(message).not.toContain('and its certificate');
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)).toBeNull();
    mount.dispose();
  });

  it('neither infers a transfer from a failed read nor retains the old hostname as an action', async () => {
    const { host, mount } = mounted(vi.fn<() => Promise<ProConvenienceStatusResponse>>()
      .mockResolvedValueOnce(heldElsewhere())
      .mockResolvedValueOnce(heldElsewhere())
      .mockRejectedValue(new Error('Plan unavailable')));
    await mount.whenLoaded();
    await mount.connect();
    findByAttr(host, ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR)!.click();
    await mount.whenLoaded();
    expect(mount.getState().actionMessage).toContain('unconfirmed');
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)).toBeNull();
    expect(findByAttr(host, ACCOUNT_BINDING_ERROR_ATTR, 'proStatus')).not.toBeNull();
    mount.dispose();
  });

  it('leaves the move available if the name is still on the other server', async () => {
    const { host, mount } = mounted(async () => heldElsewhere());
    await mount.whenLoaded();
    await mount.connect();
    findByAttr(host, ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR)!.click();
    await mount.whenLoaded();
    expect(mount.getState().actionMessage).toContain('still on another server');
    expect(findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)?.textContent).toBe('Make this your public server');
    mount.dispose();
  });

  it('keeps refreshing read-only through plan failures, recovery and an active address', async () => {
    const runProStatus = vi.fn<() => Promise<ProConvenienceStatusResponse>>()
      .mockRejectedValueOnce(new Error('Plan unavailable'))
      .mockResolvedValueOnce(proStatus({ entitlement: 'unavailable' }))
      .mockResolvedValueOnce(heldElsewhere())
      .mockResolvedValue(proStatus());
    const { host, mount, opts } = mounted(runProStatus);
    await mount.whenLoaded();
    for (const canMove of [false, false, true, false]) {
      expect(!!findByAttr(host, ACCOUNT_BINDING_CONNECT_ATTR)).toBe(canMove);
      if (!canMove) await mount.connect();
      findByAttr(host, ACCOUNT_BINDING_RETRY_ATTR)!.click();
      await mount.whenLoaded();
    }
    expect(runProStatus).toHaveBeenCalledTimes(5);
    expect(opts.mintBindingToken).not.toHaveBeenCalled();
    expect(opts.runBind).not.toHaveBeenCalled();
    expect(opts.runUnbind).not.toHaveBeenCalled();
    mount.dispose();
  });

  it('keeps a lost connection recoverable without silently reconnecting', async () => {
    const lost = proItem('error', { detail: 'server_disconnected' });
    const { host, mount, opts } = mounted(async () => proStatus({
      entitlement: 'unavailable',
      items: { handle: lost, ddns: lost, acme: lost },
    }));
    await mount.whenLoaded();
    findByAttr(host, ACCOUNT_BINDING_RETRY_ATTR)!.click();
    await mount.whenLoaded();
    findByAttr(host, 'data-recued-account-binding-reconnect')!.click();
    expect(textOf(findByAttr(host, 'role', 'alertdialog')!)).toContain('public address');
    expect(opts.mintBindingToken).not.toHaveBeenCalled();
    findByAttr(host, ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR)!.click();
    await mount.whenLoaded();
    expect(opts.runBind).toHaveBeenCalledExactlyOnceWith({ binding_token: 'binding-token-1' });
    expect(mount.getState().actionMessage).toBeNull();
    expect(mount.getState().errors.action).toContain('disconnected');
    mount.dispose();
  });

  it('requires a new review if the public name changes before confirmation', async () => {
    let pro = heldElsewhere();
    const { host, mount, opts } = mounted(async () => pro);
    await mount.whenLoaded();
    await mount.connect();
    pro = { ...pro, ddns_hostname: 'new.recued.net' };
    findByAttr(host, ACCOUNT_BINDING_CONFIRM_PUBLIC_ATTR)!.click();
    await mount.whenLoaded();
    expect(opts.mintBindingToken).not.toHaveBeenCalled();
    expect(opts.runBind).not.toHaveBeenCalled();
    expect(findByAttr(host, 'role', 'alertdialog')).toBeNull();
    expect(textOf(host)).toContain('new.recued.net');
    mount.dispose();
  });
});

describe('Account reviews belong to the original server and account', () => {
  it('does not disconnect a replacement binding, even for the same account', async () => {
    let owner = summary();
    const { host, mount, opts } = mountFixture({ runBindingStatus: async () => bound(owner) });
    await mount.whenLoaded();
    findByAttr(host, ACCOUNT_BINDING_UNBIND_ATTR)!.click();
    owner = { ...owner, bound_at: owner.bound_at + 1000 };
    findByAttr(host, ACCOUNT_BINDING_CONFIRM_UNBIND_ATTR)!.click();
    await mount.whenLoaded();
    expect(opts.runUnbind).not.toHaveBeenCalled();
    expect(findByAttr(host, 'role', 'alertdialog')).toBeNull();
    expect(mount.getState().bindingStatus?.binding).toEqual(owner);
    mount.dispose();
  });

  it('drops a late conflict when the user leaves Account while the initial bind is pending', async () => {
    const owner = summary({ account_id: 'old' });
    let resolveBind!: (result: AccountBindResult) => void;
    const { host, mount, opts } = mountFixture({
      runBindingStatus: async () => bound(owner),
      runReadSession: async () => authedSession(),
      runBind: vi.fn(() => new Promise<AccountBindResult>(resolve => { resolveBind = resolve; })),
    });
    await mount.whenLoaded();
    const moving = mount.connect();
    await vi.waitFor(() => expect(opts.runBind).toHaveBeenCalledTimes(1));
    mount.dismissReview();
    resolveBind({ outcome: 'conflict', current_owner: owner, incoming: { account_id: 'acct-1' } });
    await moving;
    expect(findByAttr(host, 'role', 'alertdialog')).toBeNull();
    await mount.confirmRebind();
    expect(opts.runBind).toHaveBeenCalledTimes(1);
    expect(mount.hasInFlightWork()).toBe(false);
    mount.dispose();
  });

  it('refuses to confirm a move for a different browser account', async () => {
    const owner = summary({ account_id: 'old' });
    let session = authedSession();
    const { host, mount, opts } = mountFixture({
      runBindingStatus: async () => bound(owner),
      runReadSession: async () => session,
      runBind: vi.fn(async (): Promise<AccountBindResult> => ({
        outcome: 'conflict', current_owner: owner, incoming: { account_id: 'acct-1' },
      })),
    });
    await mount.whenLoaded();
    await mount.connect();
    expect(mount.viewState()).toBe('conflict');
    session = { ...session, user: { id: 'other', email: 'other@example.com' } };
    await mount.confirmRebind();
    expect(opts.runBind).toHaveBeenCalledTimes(1);
    expect(opts.mintBindingToken).toHaveBeenCalledTimes(1);
    expect(findByAttr(host, 'role', 'alertdialog')).toBeNull();
    expect(textOf(host)).toContain('other@example.com');
    mount.dispose();
  });
});
