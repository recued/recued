/** 2026-12-24 — bringing in the sent mail of a mailbox read over IMAP, from its page. */
import { describe, expect, it, vi } from 'vitest';
import type { MailSentState } from '@recued/contracts';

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
    const el = { dataset: data, textContent: '', tagName: 'BUTTON', closest: () => el, setAttribute: () => {}, getAttribute: () => null };
    for (const fn of [...(listeners.get('click') ?? [])]) fn({ type: 'click', target: el, preventDefault() {} });
  };
  return { host, html: () => html, click };
};

const mount = (opts: { callable?: boolean; refuses?: boolean } = {}) => {
  const h = makeHost();
  let sent_mail: MailSentState = 'off';
  const addSentMail = vi.fn(async (_args: { readonly slug: string }) => {
    if (opts.refuses) throw new Error('Mail is not running on this server.');
    sent_mail = 'on';
    return { ok: true as const };
  });
  const list = vi.fn(async () => ({ instances: [{
    slug: 'work', adapter_type: 'imap', auth_state: 'healthy' as const, last_synced_at: Date.now(),
    sync_status: { access_verified: true, initial_sync_complete: true, sent_mail },
    send_capable: false, account_email: 'me@example.com',
  }] }));
  const mail: MailLaneCallers = {
    list,
    enrollImap: vi.fn(async () => ({ slug: 'x', send_capable: false })),
    delete: vi.fn(async () => ({ ok: true as const })),
    ...(opts.callable === false ? {} : { addSentMail }),
  };
  const panel = mountAccountsLanePanel({
    host: h.host as unknown as HTMLElement, document: {} as Document, initialLane: 'mail', initialDetailSlug: 'work', mail,
  });
  return { h, panel, list, addSentMail };
};

describe('an IMAP mailbox that brings in its inbox alone', () => {
  it('brings in its sent mail with one press, then shows the mailbox as it now stands', async () => {
    const m = mount();
    await m.panel.whenLoaded();
    expect(m.h.html()).toContain('Your sent mail doesn’t come in.');
    m.h.click({ action: 'accounts-sent-mail-add', slug: 'work' });
    m.h.click({ action: 'accounts-sent-mail-add', slug: 'work' });
    await vi.waitFor(() => expect(m.h.html()).not.toContain('data-accounts-sent-mail'));
    expect(m.addSentMail.mock.calls).toEqual([[{ slug: 'work' }]]);
    m.panel.dispose();
  });

  it('says why when the server refuses, and leaves the button', async () => {
    const m = mount({ refuses: true });
    await m.panel.whenLoaded();
    m.h.click({ action: 'accounts-sent-mail-add', slug: 'work' });
    await vi.waitFor(() => expect(m.h.html()).toContain('Mail is not running on this server.'));
    expect(m.h.html()).toMatch(/data-action="accounts-sent-mail-add"[^>]*>Bring in sent mail</);
    m.panel.dispose();
  });

  it('acts on the mailbox shown alone, and offers nothing where the app cannot ask', async () => {
    const m = mount();
    await m.panel.whenLoaded();
    m.h.click({ action: 'accounts-sent-mail-add', slug: 'home' });
    m.h.click({ action: 'accounts-sent-mail-add' });
    expect(m.addSentMail).not.toHaveBeenCalled();
    m.panel.dispose();
    const none = mount({ callable: false });
    await none.panel.whenLoaded();
    expect(none.h.html()).not.toContain('data-accounts-sent-mail');
    none.panel.dispose();
  });
});
