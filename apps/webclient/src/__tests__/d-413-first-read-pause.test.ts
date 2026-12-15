/** D-413 slice 2 — the mailbox's page shows its first read (how far back, time left, how many read) and offers Pause
 *  and Resume, which ask the server (`collection.mail.first_read.set`) and show the read again as it now stands.
 */
import { describe, expect, it, vi } from 'vitest';
import type { MailFirstRead } from '@recued/contracts';

import { mountAccountsLanePanel, type MailLaneCallers } from '../connections/accounts-lane-panel.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A host that renders to a string and dispatches clicks by `data-*`, as the lane's delegated listener reads them. */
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
    const el = { dataset: data, textContent: '', closest: () => el,
      setAttribute: (k: string, v: string) => attrs.set(k, v), getAttribute: (k: string) => attrs.get(k) ?? null };
    for (const fn of [...(listeners.get('click') ?? [])]) fn({ target: el, preventDefault() {} });
  };
  return { host, click, html: () => html };
};

const mount = (opts: { pausable: boolean }) => {
  const h = makeHost();
  let paused = false;
  const firstRead = (): MailFirstRead => ({
    through: Date.UTC(2019, 2, 15), read: 1_204, total: 48_000, eta_ms: paused ? null : 6 * 3_600_000, paused,
  });
  const setFirstReadPaused = vi.fn(async (args: { slug: string; paused: boolean }) => {
    paused = args.paused;
    return { first_read: firstRead() };
  });
  const mail: MailLaneCallers = {
    list: vi.fn(async () => ({ instances: [{
      slug: 'work', adapter_type: 'gmail', auth_state: 'healthy' as const, last_synced_at: Date.UTC(2026, 11, 1),
      sync_status: { access_verified: true, initial_sync_complete: false, first_read: firstRead() },
      send_capable: false, account_email: 'me@example.com',
    }] })),
    enrollImap: vi.fn(async () => ({ slug: 'x', send_capable: false })),
    delete: vi.fn(async () => ({ ok: true as const })),
    ...(opts.pausable ? { setFirstReadPaused } : {}),
  };
  const panel = mountAccountsLanePanel({
    host: h.host as unknown as HTMLElement, document: {} as Document, initialLane: 'mail', initialDetailSlug: 'work', mail,
  });
  return { h, mail, panel, setFirstReadPaused };
};

describe('D-413 slice 2 — a first read on the mailbox\'s page', () => {
  it('shows how far back the read has come and about how long is left, and pauses and resumes it', async () => {
    const m = mount({ pausable: true });
    await m.panel.whenLoaded();
    expect(m.h.html()).toContain('Bringing in mail: back to March 2019, about 6 hours left');
    expect(m.h.html()).toContain('1,204 of 48,000 emails brought in');
    expect(m.h.html()).toMatch(/data-action="accounts-first-read"[^>]*>Pause</);

    m.h.click({ action: 'accounts-first-read', slug: 'work' });
    await vi.waitFor(() => expect(m.h.html()).toContain('Bringing in mail is paused (back to March 2019)'));
    expect(m.h.html()).toContain('1,204 of 48,000 emails brought in, paused');
    expect(m.setFirstReadPaused).toHaveBeenCalledWith({ slug: 'work', paused: true });
    expect(m.h.html()).toMatch(/data-action="accounts-first-read"[^>]*>Resume</);

    m.h.click({ action: 'accounts-first-read', slug: 'work' });
    await vi.waitFor(() => expect(m.setFirstReadPaused).toHaveBeenLastCalledWith({ slug: 'work', paused: false }));
    await vi.waitFor(() => expect(m.h.html()).toContain('about 6 hours left'));
    m.panel.dispose();
  });

  it('offers no Pause where the lane cannot pause a read, and still shows the read', async () => {
    const m = mount({ pausable: false });
    await m.panel.whenLoaded();
    expect(m.h.html()).toContain('Bringing in mail: back to March 2019, about 6 hours left');
    expect(m.h.html()).not.toContain('accounts-first-read');
    m.h.click({ action: 'accounts-first-read', slug: 'work' });
    await tick();
    expect(m.mail.list).toHaveBeenCalledTimes(1);
    m.panel.dispose();
  });
});
