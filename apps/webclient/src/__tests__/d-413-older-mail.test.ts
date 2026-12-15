/** D-413 slice 3, part 3 — bringing in older mail from a mailbox's page: choose a setting further back, bring it in.
 *  Ruling 6 (2026-12-05): no count first; the read itself shows how many once it has listed. */
import { describe, expect, it, vi } from 'vitest';
import type { MailHistory, MailHistorySetRequest } from '@recued/contracts';

import { mountAccountsLanePanel, type MailLaneCallers } from '../connections/accounts-lane-panel.js';

const DAY = 86_400_000;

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
  const fire = (type: string, data: Record<string, string>, value?: string) => {
    const attrs = new Map<string, string>();
    const el = { dataset: data, value, textContent: '', tagName: 'SELECT', closest: () => el,
      setAttribute: (k: string, v: string) => attrs.set(k, v), getAttribute: (k: string) => attrs.get(k) ?? null };
    for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, target: el, preventDefault() {} });
  };
  return {
    host, html: () => html,
    click: (data: Record<string, string>) => fire('click', data),
    choose: (slug: string, value: string) => fire('change', { acctHistory: slug }, value),
  };
};

const mount = (opts: { movable?: boolean } = {}) => {
  const h = makeHost();
  let history: MailHistory = { from: Date.now() - 365 * DAY };
  const setHistory = vi.fn(async (args: MailHistorySetRequest) => {
    history = { from: args.history_from === 'all' ? null : args.history_from };
    return { history };
  });
  const list = vi.fn(async () => ({ instances: [{
    slug: 'work', adapter_type: 'gmail', auth_state: 'healthy' as const, last_synced_at: Date.now(),
    sync_status: { access_verified: true, initial_sync_complete: true, history },
    send_capable: false, account_email: 'me@example.com',
  }] }));
  const mail: MailLaneCallers = {
    list,
    enrollImap: vi.fn(async () => ({ slug: 'x', send_capable: false })),
    delete: vi.fn(async () => ({ ok: true as const })),
    ...(opts.movable === false ? {} : { setHistory }),
  };
  const panel = mountAccountsLanePanel({
    host: h.host as unknown as HTMLElement, document: {} as Document, initialLane: 'mail', initialDetailSlug: 'work', mail,
  });
  return { h, panel, list, setHistory };
};

describe('D-413 slice 3 — bringing in older mail from a mailbox\'s page', () => {
  it('brings in the setting chosen, with no count first, and shows the mailbox again', async () => {
    const m = mount();
    await m.panel.whenLoaded();
    expect(m.h.html()).toContain('Bring in older mail');
    expect(m.h.html()).toMatch(/data-action="accounts-history-set"[^>]*aria-disabled="true"/);

    m.h.choose('work', '3650');
    expect(m.h.html()).toContain('Recued lists that mail first, then reads it newest first.');
    expect(m.h.html()).not.toMatch(/data-action="accounts-history-set"[^>]*aria-disabled="true"/);

    const listed = m.list.mock.calls.length;
    m.h.click({ action: 'accounts-history-set', slug: 'work' });
    await vi.waitFor(() => expect(m.setHistory).toHaveBeenCalledWith({ slug: 'work', history_from: expect.closeTo(Date.now() - 3650 * DAY, -4) }));
    await vi.waitFor(() => expect(m.list.mock.calls.length).toBeGreaterThan(listed));
    // The mailbox now starts ten years back: only all mail reaches further, and nothing is chosen.
    await vi.waitFor(() => expect(m.h.html()).not.toContain('10 years, from'));
    expect(m.h.html()).toContain('All mail');
    expect(m.h.html()).toMatch(/data-action="accounts-history-set"[^>]*aria-disabled="true"/);
    m.panel.dispose();
  });

  it('brings in the setting chosen last', async () => {
    const m = mount();
    await m.panel.whenLoaded();
    m.h.choose('work', '3650');
    m.h.choose('work', 'all');
    m.h.click({ action: 'accounts-history-set', slug: 'work' });
    await vi.waitFor(() => expect(m.setHistory).toHaveBeenCalledWith({ slug: 'work', history_from: 'all' }));
    expect(m.setHistory).toHaveBeenCalledTimes(1);
    m.panel.dispose();
  });

  it('is not offered where the lane cannot move the start', async () => {
    const m = mount({ movable: false });
    await m.panel.whenLoaded();
    expect(m.h.html()).toContain('Mail history');
    expect(m.h.html()).not.toContain('Bring in older mail');
    m.panel.dispose();
  });
});
