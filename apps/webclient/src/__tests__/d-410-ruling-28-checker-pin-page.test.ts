/** D-410 ruling 28 — an IMAP mailbox's sender check on its page in Connections → Mail: whether its server's checker is
 *  pinned, and pinning it with a code the owner emails it from another of their addresses. Until it is pinned, no
 *  sender who writes there is confirmed, so each AI automation's reply to its mail asks. */
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';
import type { MailCheckerPin, MailCheckerPinMailbox } from '@recued/contracts';

import { mountAccountsLanePanel, type MailLaneCallers } from '../connections/accounts-lane-panel.js';

const makeHost = () => {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  let html = '';
  const host = {
    get innerHTML() { return html; },
    set innerHTML(value: string) { html = value; },
    addEventListener(type: string, fn: (ev: unknown) => void) { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
    removeEventListener(type: string, fn: (ev: unknown) => void) {
      listeners.set(type, (listeners.get(type) ?? []).filter((l) => l !== fn));
    },
    querySelector: () => null,
    contains: () => true,
  };
  const click = (data: Record<string, string>) => {
    const attrs = new Map<string, string>();
    const el = { dataset: data, textContent: '', tagName: 'BUTTON', closest: () => el,
      setAttribute: (k: string, v: string) => attrs.set(k, v), getAttribute: (k: string) => attrs.get(k) ?? null };
    for (const fn of [...(listeners.get('click') ?? [])]) fn({ type: 'click', target: el, preventDefault() {} });
  };
  return { host, html: () => html, click };
};

const ROWS = [
  { slug: 'shop', adapter_type: 'imap', auth_state: 'healthy' as const, last_synced_at: Date.now(),
    sync_status: { access_verified: true, initial_sync_complete: true }, send_capable: true, account_email: 'shop@owner.example' },
  { slug: 'work', adapter_type: 'gmail', auth_state: 'healthy' as const, last_synced_at: Date.now(),
    sync_status: { access_verified: true, initial_sync_complete: true }, send_capable: true, account_email: 'me@owner.example' },
];

const mount = (opts: { detail?: string; pins?: 'none' | 'fails' | 'never'; pin?: MailCheckerPin } = {}) => {
  const h = makeHost();
  // Read as the page mounts: a pin it starts with is given here.
  let pin: MailCheckerPin = opts.pin ?? { state: 'unpinned' };
  const mailbox = (): MailCheckerPinMailbox => ({ slug: 'shop', address: 'shop@owner.example', pin });
  const checkerPins = vi.fn(async () => {
    if (opts.pins === 'fails') throw new Error('unknown method');
    // A server that never answers it (the e2e harness's, for a method it does not know).
    if (opts.pins === 'never') return new Promise<never>(() => {});
    // A pin named for a mailbox that is not IMAP's is never shown on its page: only an IMAP mailbox has one.
    return { mailboxes: [mailbox(), { slug: 'work', address: 'me@owner.example', pin: { state: 'unpinned' as const } }] };
  });
  const setCheckerPin = vi.fn(async (args: { slug: string; start?: true; forget?: true }) => {
    pin = args.start === true ? { state: 'waiting', code: '204811', expires_at: Date.now() + 30 * 60_000 } : { state: 'unpinned' };
    return mailbox();
  });
  const list = vi.fn(async () => ({ instances: ROWS }));
  const mail: MailLaneCallers = {
    list,
    enrollImap: vi.fn(async () => ({ slug: 'x', send_capable: false })),
    delete: vi.fn(async () => ({ ok: true as const })),
    ...(opts.pins === 'none' ? {} : { checkerPins, setCheckerPin }),
  };
  const panel = mountAccountsLanePanel({
    host: h.host as unknown as HTMLElement, document: {} as Document, initialLane: 'mail',
    initialDetailSlug: opts.detail ?? 'shop', mail,
  });
  return { h, panel, list, checkerPins, setCheckerPin, setPin: (next: MailCheckerPin) => { pin = next; } };
};

describe('D-410 ruling 28 — an IMAP mailbox\'s sender check, on its page', () => {
  it('not pinned: it says each reply asks, and Pin it shows the code to send and where; the code\'s email pins it', async () => {
    const m = mount();
    await m.panel.whenLoaded();
    // Read after the list, it comes a moment later.
    await vi.waitFor(() => expect(m.h.html()).toContain('Sender check'));
    expect(m.h.html()).toMatch(/data-accounts-checker-pin data-state="unpinned"/u);
    expect(m.h.html()).toContain('Each AI automation&#39;s reply to its mail asks you. A recipe that its mail starts asks you too, even with'
      + ' “Always allow”. An email from a tenant or a customer is handled as a stranger&#39;s.');
    expect(m.h.html()).toContain('you send it to shop@owner.example from another address of yours');

    const listed = m.list.mock.calls.length;
    m.h.click({ action: 'accounts-checker-pin-start', slug: 'shop' });
    await vi.waitFor(() => expect(m.setCheckerPin).toHaveBeenCalledWith({ slug: 'shop', start: true }));
    await vi.waitFor(() => expect(m.h.html()).toMatch(/data-accounts-checker-pin-code>204811</u));
    // Only its own section changed: the list was not read again.
    expect(m.list.mock.calls.length).toBe(listed);
    expect(m.h.html()).toContain('Send an email to shop@owner.example from another address of yours');
    expect(m.h.html()).toContain('That email is yours: no automation answers it.');

    // The owner's email arrives; Check again reads it as it now stands.
    m.setPin({ state: 'pinned', checker: 'mx.mailhost.example', pinned_at: Date.now() });
    m.h.click({ action: 'accounts-checker-pin-refresh', slug: 'shop' });
    await vi.waitFor(() => expect(m.h.html()).toMatch(/data-accounts-checker-pin data-state="pinned"/u));
    expect(m.h.html()).toContain('checks each sender as mx.mailhost.example');
    expect(m.setCheckerPin).toHaveBeenCalledTimes(1);

    m.h.click({ action: 'accounts-checker-pin-forget', slug: 'shop' });
    await vi.waitFor(() => expect(m.setCheckerPin).toHaveBeenLastCalledWith({ slug: 'shop', forget: true }));
    await vi.waitFor(() => expect(m.h.html()).toMatch(/data-accounts-checker-pin data-state="unpinned"/u));
    m.panel.dispose();
  });

  it('a server that adds no stamp, and each way a code fails, each say why', async () => {
    const cases: Array<[MailCheckerPin, string]> = [
      [{ state: 'no_stamp', at: 1 }, 'A recipe that its mail starts asks you too, even with “Always allow”.'],
      [{ state: 'failed', failure: 'foreign_check', at: 1 }, 'Send the code from an address at another provider.'],
      [{ state: 'failed', failure: 'own_address', at: 1 }, 'that email came from this mailbox itself'],
      [{ state: 'failed', failure: 'expired', at: 1 }, 'the code ran out before its email came'],
      [{ state: 'failed', failure: 'attempts', at: 1 }, 'too many emails came with a wrong code'],
    ];
    for (const [pin, words] of cases) {
      const m = mount({ pin });
      await m.panel.whenLoaded();
      await vi.waitFor(() => expect({ pin, shown: m.h.html().includes(words) }).toEqual({ pin, shown: true }));
      expect(m.h.html()).toContain('data-action="accounts-checker-pin-start"');
      m.panel.dispose();
    }
  });

  it('shows nothing where it cannot be read, on a server without it, or on a mailbox that is not IMAP\'s', async () => {
    for (const opts of [{ pins: 'fails' as const }, { pins: 'none' as const }, { detail: 'work' }]) {
      const m = mount(opts);
      await m.panel.whenLoaded();
      // Its read, if any, has settled.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(m.h.html()).toContain('Provider');
      expect({ opts, section: m.h.html().includes('Sender check') }).toEqual({ opts, section: false });
      m.panel.dispose();
    }
  });
});

describe('⛔ D-410 ruling 28 — a sender check that never comes holds nothing', () => {
  it('the mailbox\'s page shows at once, without the section (found by the e2e, 2026-12-11: the list waited for it)', async () => {
    const m = mount({ pins: 'never' });
    // Before, the list was read together with the pins, so this never resolved and every mail page stayed loading.
    await m.panel.whenLoaded();
    expect(m.h.html()).toContain('Provider');
    expect(m.h.html()).not.toContain('Sender check');
    expect(m.checkerPins).toHaveBeenCalledTimes(1);
    m.panel.dispose();
  });

  it('the list read again keeps the section as it last stood while its own read is still coming', async () => {
    const m = mount({ pin: { state: 'pinned', checker: 'mx.mailhost.example', pinned_at: 1 } });
    await m.panel.whenLoaded();
    await vi.waitFor(() => expect(m.h.html()).toMatch(/data-accounts-checker-pin data-state="pinned"/u));
    // The next read never comes; the list is read again.
    m.checkerPins.mockImplementation(() => new Promise<never>(() => {}));
    await m.panel.refresh();
    expect(m.list).toHaveBeenCalledTimes(2);
    expect(m.h.html()).toMatch(/data-accounts-checker-pin data-state="pinned"/u);
    m.panel.dispose();
  });
});

describe('⛔ D-410 ruling 28 — the app hands the mail lane both calls: no test mounts the app\'s own lane, so its source is read', () => {
  it('reads the pins with `.get`, and starts or forgets one with `.set`, beside the lane\'s other mailbox calls', () => {
    const source = readFileSync(new URL('../webclient-bootstrap.ts', import.meta.url), 'utf8');
    const lane = source.slice(source.indexOf('const connectionsMailLane: MailLaneCallers | undefined ='));
    const block = lane.slice(0, lane.indexOf('\n      };\n'));
    expect(block).toMatch(/\n\s*checkerPins: \(\) => rpcConn\.call\('collection\.mail\.checker_pin\.get', undefined\),\n/u);
    expect(block).toMatch(/\n\s*setCheckerPin: switchWorkTracker\.track\(args => rpcConn\.call\('collection\.mail\.checker_pin\.set', args\)\),\n/u);
  });
});

