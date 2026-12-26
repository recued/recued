/** An email that carries its sender's name shows the name where a list shows who wrote, and name and address where it is opened. */
import { describe, expect, it, vi } from 'vitest';
import type { CollectionRecord, MailConversationItem, MailConversationSnapshot, MailMessageSnapshot, MailWorkDetail } from '@recued/contracts';
import { whyPanel } from '../../automation/flow-live-view.js';
import { bootstrapMailWorkRoute, type MailWorkCallers } from '../../mail/mail-work-route.js';
import { renderMailRow } from '../collection-explorer.js';
import { renderAllMailInboxes } from '../mail-all-inboxes.js';
import { createMailBulkActions } from '../mail-bulk-actions.js';
import { createMailMessageSurface } from '../mail-message-surface.js';

const ADDRESS = 'riverside@garage.example', NAME = 'Riverside Garage';
const row = (hot: Record<string, unknown>): CollectionRecord => ({
  record_id: 'car', source_id: 'car', received_at: 1, modified_at: 1, size_bytes: 1,
  hot_fields: { subject: 'Your car is ready', direction: 'inbound', from: ADDRESS, to: ['robin@example.test'], ...hot },
});
/** What stands where a list says who wrote. */
const sender = (html: string): string | undefined => /<span class="col-explorer-mail-sender">([^<]*)<\/span>/.exec(html)?.[1];

describe('who an email is from', () => {
  it('is the name in a mailbox\'s list, and the address where the email carries none', () => {
    expect(sender(renderMailRow(row({ sender_name: NAME }), 'data-action'))).toBe(NAME);
    expect(sender(renderMailRow(row({}), 'data-action'))).toBe(ADDRESS);
    expect(sender(renderMailRow(row({ from: '' }), 'data-action'))).toBe('Unknown sender');
    // An email you sent goes on saying whom it went to.
    expect(sender(renderMailRow(row({ sender_name: 'Robin Walker', direction: 'outbound' }), 'data-action'))).toBe('To robin@example.test');
  });

  it('is the name in All inboxes', () => {
    const list = (sender_name?: string) => renderAllMailInboxes({ unread: false, loading: false, error: undefined, page: {
      sources: [{ slug: 'work', account: 'robin@example.test', status: 'current' }],
      rows: [{ slug: 'work', record_id: 'car', received_at: 1, from: ADDRESS, ...(sender_name ? { sender_name } : {}), subject: 'Your car is ready', is_read: true }],
    } }, 'data-action', '', () => true);
    expect(sender(list(NAME))).toBe(NAME);
    expect(sender(list())).toBe(ADDRESS);
  });

  it('is the name in what was done with several emails', async () => {
    const record = row({ sender_name: NAME });
    const bulk = createMailBulkActions({ view: () => ({ scope: 'work', slug: 'work', records: [record], ready: true }), get: async () => ({ record }),
      mail: {
        get: async (ref): Promise<MailMessageSnapshot> => ({ ...ref, from: ADDRESS, sender_name: NAME, to: [], cc: [], subject: 'Your car is ready', received_at: 1,
          body: 'It is ready.', body_truncated: false, read: 'provider', reply: null,
          state: { identity: 'a'.repeat(64), is_read: false, is_flagged: false, verified: true, can_mark: true, can_flag: true } }),
        updateState: async () => { throw new Error('The mailbox did not answer.'); },
      }, render: vi.fn(), begin: vi.fn(), confirmed: vi.fn() });
    bulk.handleAction('mail-bulk-all'); await bulk.whenSettled();
    await bulk.submit({ kind: 'read', value: true });
    expect(bulk.render()).toContain(`<strong>Your car is ready</strong><span>${NAME}</span>`);
  });

  it('is the name in a conversation, with the address beside it in the opened email', async () => {
    const item = (record_id: string, sender_name?: string): MailConversationItem => ({ record_id, source_id: record_id, modified_at: 1, size_bytes: 1,
      to: ['robin@example.test'], from: ADDRESS, ...(sender_name ? { sender_name } : {}), subject: 'Your car is ready', received_at: 1,
      direction: 'inbound', folder: 'INBOX', is_read: true, has_attachments: false, snippet: '' });
    const messages = [item('car', NAME), item('older')];
    const onSelectedRecord = vi.fn();
    const surface = createMailMessageSurface({ document: { defaultView: null } as Document, actionAttr: 'data-action', render: vi.fn(), onSelectedRecord, callers: {
      conversation: async (): Promise<MailConversationSnapshot> => ({ slug: 'work', anchor: messages[0]!, thread_id: 'thread', incarnation: 'v1',
        mailbox_address: 'robin@example.test', messages }),
      get: async (ref): Promise<MailMessageSnapshot> => ({ ...ref, from: ADDRESS, ...(ref.record_id === 'car' ? { sender_name: NAME } : {}),
        to: ['robin@example.test'], cc: [], subject: 'Your car is ready', received_at: 1, body: 'It is ready.', body_truncated: false, read: 'stored', reply: null }),
    } });
    await surface.open({ slug: 'work', record_id: 'car' });
    const html = surface.render();
    expect([...html.matchAll(/<strong>([^<]*)<\/strong><time>/g)].map(match => match[1])).toEqual([NAME, ADDRESS]);
    expect(html).toContain(`<dt>From</dt><dd>${NAME} &lt;${ADDRESS}&gt;</dd>`);
    // The list behind it goes on showing the name.
    expect(onSelectedRecord.mock.calls.at(-1)).toMatchObject(['work', { hot_fields: { from: ADDRESS, sender_name: NAME } }]);
    await surface.open({ slug: 'work', record_id: 'older' });
    expect(surface.render()).toContain(`<dt>From</dt><dd>${ADDRESS}</dd>`);
    surface.dispose();
  });

  it('is the name where an email is chosen to see why it got no reply', () => {
    const choice = (sender_name?: string) => whyPanel({ query: 'car', matches: { warnings: [], emails: [
      { slug: 'work', record_id: 'car', subject: 'Your car is ready', from: ADDRESS, ...(sender_name ? { sender_name } : {}), thread_id: null }] } });
    expect(choice(NAME)).toContain(`Your car is ready · ${NAME} · work</option>`);
    expect(choice()).toContain(`Your car is ready · ${ADDRESS} · work</option>`);
  });

  it('is the name in the emails of followed work', async () => {
    const source = (record_id: string, sender_name?: string) => ({ slug: 'work', record_id, subject: 'Your car is ready', from: ADDRESS,
      ...(sender_name ? { sender_name } : {}), date: '2026-12-24', changed: false });
    const detail: MailWorkDetail = { work: { id: 'w', revision: 1, title: 'The car', goal: '', owner_notes: '', status: 'active', resolution_note: '',
      threads: [], brief: null, reviewed_fingerprint: null, created_at: 1, updated_at: 1 }, chat_session_id: 'c', needs_review: true, warnings: [],
      sources: [source('car', NAME), source('older')] };
    const root = { innerHTML: '', ownerDocument: { activeElement: null, visibilityState: 'visible' }, addEventListener() {}, removeEventListener() {},
      replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [] };
    const route = bootstrapMailWorkRoute({ root: root as unknown as HTMLElement, segments: ['work', 'w'],
      callers: { get: async () => detail } as unknown as MailWorkCallers, explore: () => {} });
    await route.whenLoaded();
    expect([...root.innerHTML.matchAll(/<small>([^<]*) · 2026-12-24<\/small>/g)].map(match => match[1])).toEqual([NAME, ADDRESS]);
    route.dispose();
  });

  it('is the name in what a search finds to add to followed work', async () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const root = { innerHTML: '', ownerDocument: { activeElement: null, visibilityState: 'visible' }, removeEventListener() {},
      addEventListener: (kind: string, listener: (event: unknown) => void) => { listeners.set(kind, listener); },
      replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [] };
    const work: MailWorkDetail['work'] = { id: 'w', revision: 1, title: 'The car', goal: '', owner_notes: '', status: 'active', resolution_note: '', threads: [],
      brief: { claims: [], search_queries: ['car'], warnings: [], reviewed_at: 1 }, reviewed_fingerprint: null, created_at: 1, updated_at: 1 };
    const search = vi.fn(async () => ({ warnings: [], emails: [
      { slug: 'work', record_id: 'car', subject: 'Your car is ready', from: ADDRESS, sender_name: NAME, thread_id: null },
      { slug: 'work', record_id: 'older', subject: 'Your car is ready', from: ADDRESS, thread_id: null }] }));
    // A click on the one search the page suggests.
    class Control { dataset = { workAction: 'suggested-search', index: '0' }; closest = (selector: string) => selector === '[data-work-action]' ? this : null; }
    vi.stubGlobal('Element', Control);
    try {
      const route = bootstrapMailWorkRoute({ root: root as unknown as HTMLElement, segments: ['work', 'w'],
        callers: { get: async () => ({ work, chat_session_id: 'c', needs_review: false, warnings: [], sources: [] }), search } as unknown as MailWorkCallers, explore: () => {} });
      await route.whenLoaded();
      listeners.get('click')!({ target: new Control() });
      await vi.waitFor(() => expect(root.innerHTML).toContain('work-card'));
      expect(search).toHaveBeenCalledWith({ query: 'car' });
      expect([...root.innerHTML.matchAll(/<small class="work-meta">([^<]*) · work<\/small>/g)].map(match => match[1])).toEqual([NAME, ADDRESS]);
      route.dispose();
    } finally { vi.unstubAllGlobals(); }
  });
});
