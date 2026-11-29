import type { MailWorkChatThreadsResult } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';
import { CHAT_LINKED_MAIL_ATTR, CHAT_LINKED_MAIL_PREPARE_ATTR, createLinkedMailHeader } from '../linked-mail-header.js';

/** Enough DOM for a line of text and links: tags, attributes, properties and children. */
interface FakeNode { tag: string; attrs: Record<string, string>; children: FakeNode[]; textContent: string; href?: string; title?: string;
  setAttribute(name: string, value: string): void; appendChild(child: FakeNode): FakeNode }
const node = (tag: string): FakeNode => {
  let own = '';
  const self: FakeNode = { tag, attrs: {}, children: [],
    get textContent() { return own + self.children.map(child => child.textContent).join(''); },
    set textContent(value: string) { own = value; self.children = []; },
    setAttribute: (name, value) => { self.attrs[name] = value; },
    appendChild: child => { self.children.push(child); return child; } };
  return self;
};
const doc = { createElement: (tag: string) => node(tag) } as unknown as Document;
const links = (line: FakeNode): FakeNode[] => [line, ...line.children.flatMap(links)].filter(item => item.tag === 'a');

const thread = { slug: 'work', thread_id: 'T', subject: 'Lease renewal', latest: { slug: 'work', record_id: 'reply' },
  latest_from: 'Anna Keller <anna@example.com>', latest_received_at: 500, message_count: 3 };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('D-408 — the email a Chat follows, in its header', () => {
  it('names the thread, links its newest email, and says what is new since the last answer', async () => {
    const repaint = vi.fn();
    const header = createLinkedMailHeader({ read: async () => ({ threads: [{ ...thread, new_since_answer: 2 }] }), repaint });
    header.refresh('chat');
    // The read has not answered: nothing shows, and nothing repaints while the Chat renders.
    expect(header.build(doc, 'chat')).toBeNull();
    expect(repaint).not.toHaveBeenCalled();
    await settle();
    expect(repaint).toHaveBeenCalledTimes(1);
    const line = header.build(doc, 'chat') as unknown as FakeNode;
    expect(line.attrs[CHAT_LINKED_MAIL_ATTR]).toBe('');
    expect(line.textContent).toBe('Linked email:Lease renewal · 3 emails · 2 new since the last answer');
    expect(links(line).map(link => [link.textContent, link.href, link.title]))
      .toEqual([['Lease renewal', '#data/mail/record/work/reply', 'Open the newest email, from Anna Keller <anna@example.com>']]);
    // Another Chat never shows this one's line.
    expect(header.build(doc, 'other')).toBeNull();
    // The same answer again does not repaint.
    header.refresh('chat'); await settle();
    expect(repaint).toHaveBeenCalledTimes(1);
  });

  it('says when the thread is the original Chat\'s, and names one email and no count before an answer', async () => {
    const result: MailWorkChatThreadsResult = { threads: [{ ...thread, message_count: 1 }], inherited: true };
    const header = createLinkedMailHeader({ read: async () => result, repaint: () => {} });
    header.refresh('branch'); await settle();
    expect((header.build(doc, 'branch') as unknown as FakeNode).textContent)
      .toBe('Linked email, from the original Chat:Lease renewal · 1 email');
  });

  it('shows nothing for a Chat that follows no email, and stops asking a server without the call', async () => {
    const read = vi.fn(async (sessionId: string): Promise<MailWorkChatThreadsResult> => {
      if (sessionId === 'old') throw Object.assign(new Error('unknown'), { code: 'unknown_method' });
      return { threads: [] };
    });
    const header = createLinkedMailHeader({ read, repaint: () => {} });
    header.refresh('plain'); await settle();
    expect(header.build(doc, 'plain')).toBeNull();
    header.refresh('old'); await settle();
    header.refresh('old'); header.refresh('plain'); await settle();
    expect(read.mock.calls.map(([id]) => id)).toEqual(['plain', 'old']);
  });

  it('keeps the answer of the latest read only', async () => {
    let finish: ((result: MailWorkChatThreadsResult) => void) | undefined;
    const header = createLinkedMailHeader({
      read: sessionId => sessionId === 'slow' ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ threads: [thread] }),
      repaint: () => {},
    });
    header.refresh('slow'); header.refresh('fast'); await settle();
    finish?.({ threads: [{ ...thread, subject: 'Stale' }] }); await settle();
    expect(header.build(doc, 'slow')).toBeNull();
    expect((header.build(doc, 'fast') as unknown as FakeNode).textContent).toContain('Lease renewal');
  });
});

describe('D-408 — the draft handed to this Chat, for an answer\'s reply target', () => {
  it('matches the answer\'s thread in this Chat only', async () => {
    const handed = { draft_id: 'mad_00000000-0000-4000-8000-000000000003', revision: 2, handed_at: 900 };
    const header = createLinkedMailHeader({ read: async () => ({ threads: [{ ...thread, revising_draft: handed }] }), repaint: () => {} });
    header.refresh('chat'); await settle();
    const target = { slug: 'work', record_id: 'reply', conversation: { thread_id: 'T', incarnation: 'v1' } };
    expect(header.revisingDraftFor('chat', target)).toEqual(handed);
    expect(header.revisingDraftFor('chat', { ...target, conversation: { thread_id: 'U', incarnation: 'v1' } })).toBeUndefined();
    expect(header.revisingDraftFor('chat', { ...target, slug: 'home' })).toBeUndefined();
    expect(header.revisingDraftFor('other', target)).toBeUndefined();
  });
});

describe('D-408 slice 8 — prepare an answer when a reply arrives', () => {
  /** The fake node, with what a checkbox needs: its state and its change listener. */
  type Control = FakeNode & { checked?: boolean; disabled?: boolean; type?: string; listeners: Record<string, () => void> };
  const control = (tag: string): Control => {
    const self = node(tag) as Control & { addEventListener(type: string, listener: () => void): void };
    self.listeners = {};
    self.addEventListener = (type, listener) => { self.listeners[type] = listener; };
    return self;
  };
  const controlDoc = { createElement: (tag: string) => control(tag) } as unknown as Document;
  const nodes = (line: FakeNode): Control[] => [line as Control, ...line.children.flatMap(nodes)];
  const switchIn = (line: unknown): Control | undefined => nodes(line as FakeNode).find(item => CHAT_LINKED_MAIL_PREPARE_ATTR in item.attrs);

  it('is off with its cost said; turning it on asks the server and reads the header again', async () => {
    let state = { enabled: false, today: 0, limit: 3 };
    const read = vi.fn(async (): Promise<MailWorkChatThreadsResult> => ({ threads: [thread], reply_prepare: state }));
    const set = vi.fn(async (_session: string, enabled: boolean) => { state = { ...state, enabled }; return state; });
    const header = createLinkedMailHeader({ read, repaint: () => undefined, setReplyPrepare: set });
    header.refresh('chat');
    await settle();
    const line = header.build(controlDoc, 'chat')!;
    const box = switchIn(line)!;
    expect(box.checked).toBe(false);
    expect(line.textContent).toContain('Prepare an answer when a reply arrives · up to 3 a day, each a Chat turn on your model · nothing is sent');
    box.checked = true;
    box.listeners.change!();
    expect(box.disabled).toBe(true);
    await settle(); await settle();
    expect(set).toHaveBeenCalledWith('chat', true);
    expect(read).toHaveBeenCalledTimes(2);
    const again = header.build(controlDoc, 'chat')!;
    expect(switchIn(again)!.checked).toBe(true);
    expect(again.textContent).toContain('Prepare an answer when a reply arrives · 0 of 3 today · nothing is sent');
  });

  it('puts the switch back when the server refuses, and shows none on a server without it', async () => {
    const set = vi.fn(async (): Promise<never> => { throw new Error('refused'); });
    const header = createLinkedMailHeader({ read: async () => ({ threads: [thread], reply_prepare: { enabled: false, today: 0, limit: 3 } }),
      repaint: () => undefined, setReplyPrepare: set });
    header.refresh('chat');
    await settle();
    const box = switchIn(header.build(controlDoc, 'chat'))!;
    box.checked = true;
    box.listeners.change!();
    await settle(); await settle();
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    const older = createLinkedMailHeader({ read: async () => ({ threads: [thread] }), repaint: () => undefined, setReplyPrepare: set });
    older.refresh('chat');
    await settle();
    expect(switchIn(older.build(controlDoc, 'chat'))).toBeUndefined();
  });
});
