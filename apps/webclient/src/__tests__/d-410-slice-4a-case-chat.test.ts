/** D-410 slice 4a, part 2 — Take over and Hand back in the Chat page itself (`chat/bootstrap-chat-route.ts`; ruling 15):
 *  the case's bar in the open Chat's top, read by the Chat's id, read again when the server says the case changed and
 *  when the socket comes back, and the owner's focus kept on it as its controls change. The bar's own words and states
 *  are `chat/__tests__/ai-automation-case-bar.test.ts`'s. The fake DOM is `chat-continue-answer-route.test.ts`'s, which
 *  also knows the element in focus. */

import { describe, expect, it, vi } from 'vitest';
vi.mock('../automation/prompt-schedules-panel.js', () => import('./fixtures/prompt-schedules-panel-stub.js'));
import type { AiAutomationCaseView, ChatMessage, ChatSession, ChatSessionSummary } from '@recued/contracts';

import { bootstrapChatRoute, CHAT_ROUTE_SESSION_ROW_ATTR, type ChatRoute, type ChatRouteConn } from '../chat/bootstrap-chat-route.js';
import {
  CHAT_AI_CASE_ATTR, CHAT_AI_CASE_AUTOMATION_ATTR, CHAT_AI_CASE_CONTROL_ATTR, CHAT_AI_CASE_MORE_ATTR, CHAT_AI_CASE_SAID_ATTR,
  // D-410 slice 12e, its fifth part — a tenant's request's line.
  CHAT_AI_CASE_TENANT_ATTR,
} from '../chat/ai-automation-case-bar.js';

interface FakeEl {
  tagName: string; className: string; textContent: string; type: string; disabled: boolean; value: string;
  attrs: Map<string, string>; children: FakeEl[]; parent: FakeEl | null; listeners: Map<string, Array<() => void>>;
  readonly firstChild: FakeEl | null;
  setAttribute(k: string, v: string): void; getAttribute(k: string): string | null; hasAttribute(k: string): boolean;
  removeAttribute(k: string): void; appendChild(c: FakeEl): FakeEl; removeChild(c: FakeEl): FakeEl; remove(): void;
  addEventListener(type: string, fn: () => void): void; click(): void; focus(): void;
  querySelector(selector: string): FakeEl | null; querySelectorAll(selector: string): FakeEl[];
  closest(selector: string): FakeEl | null; contains(candidate: FakeEl): boolean; setSelectionRange(): void;
}

const attrOf = (selector: string): string | null => selector.match(/^\[([\w-]+)\]$/)?.[1] ?? null;

const makeFakeDocument = () => {
  const styleElements: FakeEl[] = [];
  const doc = {
    activeElement: null as FakeEl | null,
    styles: (): string => styleElements.map((el) => el.textContent).join('\n'),
    head: {
      querySelector(sel: string) {
        const attr = attrOf(sel.replace(/^[\w-]+/, ''));
        return attr === null ? null : styleElements.find((s) => s.attrs.has(attr)) ?? null;
      },
      appendChild(el: FakeEl) { styleElements.push(el); return el; },
    },
    createElement: (tag: string) => makeFakeEl(tag),
    createTextNode: (text: string): FakeEl => {
      const node = makeFakeEl('#text');
      node.textContent = text;
      return node;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const makeFakeEl = (tag: string): FakeEl => {
    const el: FakeEl = {
      tagName: tag.toUpperCase(), className: '', textContent: '', type: '', disabled: false, value: '',
      attrs: new Map(), children: [], parent: null, listeners: new Map(),
      get firstChild() { return el.children[0] ?? null; },
      setAttribute(k, v) { el.attrs.set(k, v); },
      getAttribute(k) { return el.attrs.get(k) ?? null; },
      hasAttribute(k) { return el.attrs.has(k); },
      removeAttribute(k) { el.attrs.delete(k); },
      appendChild(c) { c.parent = el; el.children.push(c); return c; },
      removeChild(c) {
        const i = el.children.indexOf(c);
        if (i < 0) throw new Error('removeChild: not a child');
        el.children.splice(i, 1); c.parent = null; return c;
      },
      remove() {
        if (el.parent === null) return;
        const i = el.parent.children.indexOf(el);
        if (i >= 0) el.parent.children.splice(i, 1);
        el.parent = null;
      },
      addEventListener(type, fn) {
        const list = el.listeners.get(type) ?? [];
        list.push(fn); el.listeners.set(type, list);
      },
      click() {
        if (el.disabled) return;
        for (const fn of el.listeners.get('click') ?? []) fn();
      },
      focus() { doc.activeElement = el; },
      setSelectionRange() {},
      querySelector(selector) { return el.querySelectorAll(selector)[0] ?? null; },
      querySelectorAll(selector) {
        const attr = attrOf(selector);
        if (attr === null) return [];
        const found: FakeEl[] = [];
        const visit = (node: FakeEl): void => {
          for (const child of node.children) {
            if (child.attrs.has(attr)) found.push(child);
            visit(child);
          }
        };
        visit(el);
        return found;
      },
      closest(selector) {
        const attr = attrOf(selector);
        if (attr === null) return null;
        let node: FakeEl | null = el;
        while (node !== null) {
          if (node.attrs.has(attr)) return node;
          node = node.parent;
        }
        return null;
      },
      contains(candidate) {
        if (candidate === el) return true;
        return el.children.some((child) => child.contains(candidate));
      },
    };
    return el;
  };
  return doc;
};

const tick = async (n = 8): Promise<void> => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

const chatSession = (id: string): ChatSession => ({
  id, title: `Chat ${id}`, created_at: 1000, last_active_at: 2000, archived: false, picker_state: { current: 'self' },
  model_routing: { current: 'byok', provider: 'local', model_id: 'local-default', overridden: false },
});
const sessionSummary = (id: string): ChatSessionSummary => ({
  id, title: `Chat ${id}`, created_at: 1000, last_active_at: 2000, message_count: 1, archived: false,
  picker_state: { current: 'self' }, model_routing: { current: 'byok', provider: 'local', overridden: false },
});
const message = (id: string, sessionId: string): ChatMessage =>
  ({ id, session_id: sessionId, role: 'user', content: 'Where is my order?', ts: 1_000 } as unknown as ChatMessage);
const caseView = (handedOver: boolean): AiAutomationCaseView => ({
  case_id: 'case_1', automation_id: 'dsh_desk', chat_session_id: 'chat_case', rank: 'normal',
  life: { playbook: 'support', state: 'open', closed: false, handed_over: handedOver, reopened: 0 },
  variables: {}, actions: [], created_at: 1, updated_at: 2,
});

/** D-410 slice 12e, its fifth part — a tenant's request, its repair reported and not yet in full; done, closed. */
const tenantCase = (done: boolean): AiAutomationCaseView => ({
  ...caseView(false),
  life: { playbook: 'tenant_request', state: done ? 'done' : 'reported', contract_id: 'rec_c1', details_read: ['repair'],
    reported_at: 1_000, closed: done, handed_over: false, reopened: 0 },
} as AiAutomationCaseView);

/** What the server answers besides the case: the owner's stored prefs, and the Chat list (slice 4b). */
interface ServerAnswers {
  readonly prefs?: Record<string, unknown>;
  readonly list?: (args: Record<string, unknown>) => unknown;
}

const mount = (cases: { get: (sessionId: string) => AiAutomationCaseView | null }, answers: ServerAnswers = {}) => {
  const doc = makeFakeDocument();
  const root = doc.createElement('div');
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  let reconnected: (() => void) | null = null;
  const conn = vi.fn(async (method: string, payload?: unknown) => {
    const args = (payload ?? {}) as Record<string, string>;
    if (method === 'chat.sessions.list') {
      return answers.list?.(args) ?? { sessions: [sessionSummary('chat_case'), sessionSummary('chat_plain')] };
    }
    if (method === 'chat.session.get') return { ...chatSession(args.session_id!), messages: [message('m1', args.session_id!)] };
    if (method === 'server.getLLMConfig') return { config: {} };
    if (method === 'prefs.get') return { prefs: answers.prefs ?? {} };
    if (method === 'prefs.set') return { prefs: { ...answers.prefs, ...(payload as { patch: Record<string, unknown> }).patch } };
    if (method === 'mail.work.chat_threads') return { threads: [] };
    if (method === 'ai_automation.case.get') return cases.get(args.chat_session_id!);
    if (method === 'ai_automation.case.take_over') return { case: caseView(true), withdrawn: 1, drafts: 1, dropped: 0 };
    if (method === 'ai_automation.case.hand_back') return { case: caseView(false), working_newest: true };
    if (method === 'ai_automation.case.done') return { case: tenantCase(true) };
    throw new Error(`unexpected ${method}`);
  });
  const route: ChatRoute = bootstrapChatRoute({
    root: root as unknown as HTMLElement,
    document: doc as unknown as Document,
    conn: conn as unknown as ChatRouteConn,
    subscribe: ((kind: string, listener: (event: unknown) => void) => {
      listeners.set(kind, [...listeners.get(kind) ?? [], listener]);
      return () => { listeners.set(kind, (listeners.get(kind) ?? []).filter((fn) => fn !== listener)); };
    }) as never,
    reconnect: ((listener: () => void) => { reconnected = listener; return () => { reconnected = null; }; }) as never,
  });
  const bars = (): FakeEl[] => root.querySelectorAll(`[${CHAT_AI_CASE_ATTR}]`);
  const controlsOf = (): string[] => root.querySelectorAll(`[${CHAT_AI_CASE_CONTROL_ATTR}]`)
    .map((item) => item.getAttribute(CHAT_AI_CASE_CONTROL_ATTR)!);
  const calls = (method: string): unknown[] => conn.mock.calls.filter(([name]) => name === method).map(([, payload]) => payload);
  return {
    doc, root, route, bars, controlsOf, calls,
    publish: (event: { kind: string } & Record<string, unknown>) => { for (const fn of listeners.get(event.kind) ?? []) fn(event); },
    reconnect: () => { reconnected!(); },
  };
};

describe('D-410 slice 4a — Take over and Hand back in the case\'s Chat (ruling 15)', () => {
  it('shows the case\'s bar in the open Chat\'s top, read by its Chat; Take over sends the case, and focus stays on the bar', async () => {
    const h = mount({ get: (sessionId) => sessionId === 'chat_case' ? caseView(false) : null });
    await tick();
    await h.route.openSession('chat_case');
    await tick();
    expect(h.calls('ai_automation.case.get')).toContainEqual({ chat_session_id: 'chat_case' });
    expect(h.bars()).toHaveLength(1);
    expect(h.bars()[0]!.parent!.className).toBe('chat-thread-top');
    expect(h.doc.styles()).toContain('.chat-ai-case {');
    expect(h.controlsOf()).toEqual(['take-over']);

    const takeOver = h.bars()[0]!.querySelector(`[${CHAT_AI_CASE_CONTROL_ATTR}]`)!;
    takeOver.focus();
    takeOver.click();
    await tick();
    expect(h.calls('ai_automation.case.take_over')).toEqual([{ case_id: 'case_1' }]);
    expect(h.controlsOf()).toEqual(['hand-back']);
    expect(h.root.querySelector(`[${CHAT_AI_CASE_SAID_ATTR}]`)!.textContent)
      .toBe('Taken over: 1 ask withdrawn, and the reply among them is kept in this Chat as a draft.');
    // The Chat was drawn again with Take over gone: the owner's focus is on what took its place.
    expect(h.doc.activeElement?.getAttribute(CHAT_AI_CASE_CONTROL_ATTR)).toBe('hand-back');
    expect(h.bars()[0]!.contains(h.doc.activeElement!)).toBe(true);

    h.root.querySelector(`[${CHAT_AI_CASE_CONTROL_ATTR}]`)!.click();
    await tick();
    expect(h.calls('ai_automation.case.hand_back')).toEqual([{ case_id: 'case_1' }]);
    expect(h.controlsOf()).toEqual(['take-over']);
  });

  it('a Chat that is no case has no bar until the server says its case changed; another Chat\'s case reads nothing', async () => {
    let isCase = false;
    const h = mount({ get: () => isCase ? caseView(true) : null });
    await tick();
    await h.route.openSession('chat_plain');
    await tick();
    expect(h.bars()).toHaveLength(0);
    const reads = h.calls('ai_automation.case.get').length;

    h.publish({ kind: 'ai_automation.case_changed', case_id: 'case_2', automation_id: 'dsh_desk', chat_session_id: 'chat_case', cursor: 1 });
    await tick();
    expect(h.calls('ai_automation.case.get')).toHaveLength(reads);

    isCase = true;
    h.publish({ kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id: 'dsh_desk', chat_session_id: 'chat_plain', cursor: 2 });
    await tick();
    expect(h.calls('ai_automation.case.get')).toHaveLength(reads + 1);
    expect(h.controlsOf()).toEqual(['hand-back']);
  });

  it('reads the open case again when the socket comes back, since a change made meanwhile said so to nobody', async () => {
    let handedOver = false;
    const h = mount({ get: () => caseView(handedOver) });
    await tick();
    await h.route.openSession('chat_case');
    await tick();
    expect(h.controlsOf()).toEqual(['take-over']);
    handedOver = true;
    h.reconnect();
    await tick();
    expect(h.controlsOf()).toEqual(['hand-back']);
  });

  it('another Chat opened reads its own case, and the first Chat\'s bar does not follow it there', async () => {
    const h = mount({ get: (sessionId) => sessionId === 'chat_case' ? caseView(false) : null });
    await tick();
    await h.route.openSession('chat_case');
    await tick();
    expect(h.bars()).toHaveLength(1);
    await h.route.openSession('chat_plain');
    await tick();
    expect(h.calls('ai_automation.case.get')).toContainEqual({ chat_session_id: 'chat_plain' });
    expect(h.bars()).toHaveLength(0);
  });
});

describe('D-410 slice 12e, its fifth part — the owner\'s Done on a tenant\'s request, in its Chat (ruling 32)', () => {
  it('a tenant\'s request shows what it asks and Done after Take over; Done sends the case, and the closed request offers none',
    async () => {
      const h = mount({ get: (sessionId) => sessionId === 'chat_case' ? tenantCase(false) : null });
      await tick();
      await h.route.openSession('chat_case');
      await tick();
      expect(h.controlsOf()).toEqual(['take-over', 'done']);
      expect(h.root.querySelector(`[${CHAT_AI_CASE_TENANT_ATTR}]`)!.textContent).toMatch(/^It asks the tenant where, since when/u);
      const done = h.root.querySelectorAll(`[${CHAT_AI_CASE_CONTROL_ATTR}]`)
        .find((item) => item.getAttribute(CHAT_AI_CASE_CONTROL_ATTR) === 'done')!;
      done.focus();
      done.click();
      await tick();
      expect(h.calls('ai_automation.case.done')).toEqual([{ case_id: 'case_1' }]);
      expect(h.calls('ai_automation.case.take_over')).toEqual([]);
      expect(h.root.querySelector(`[${CHAT_AI_CASE_SAID_ATTR}]`)!.textContent).toBe('Done: the request is closed.');
      expect(h.controlsOf()).not.toContain('done');
      expect(h.root.querySelector(`[${CHAT_AI_CASE_TENANT_ATTR}]`)).toBeNull();
    });
});

describe('D-410 slice 4b — the case\'s header in its Chat (§7, §17.2)', () => {
  it('the owner\'s focus stays on the same list of the header, or its automation\'s link, when the case is drawn again', async () => {
    const action = (id: string) => ({ action_id: id, tool_name: 'case.reply', turn_id: 't', decision: 'ask' as const, decided_at: 1 });
    // Each change adds an item, so the case is drawn again.
    let items = 1;
    const h = mount({ get: (sessionId) => sessionId !== 'chat_case' ? null : {
      ...caseView(false), variables: { problem: 'The parcel is late' },
      actions: Array.from({ length: items }, (_, i) => action(`a${String(items - i)}`)),
    } });
    await tick();
    await h.route.openSession('chat_case');
    await tick();
    const summary = (name: string) => h.root.querySelectorAll(`[${CHAT_AI_CASE_MORE_ATTR}]`)
      .find((item) => item.getAttribute(CHAT_AI_CASE_MORE_ATTR) === name);
    expect(h.root.querySelectorAll(`[${CHAT_AI_CASE_MORE_ATTR}]`).map((item) => item.getAttribute(CHAT_AI_CASE_MORE_ATTR)))
      .toEqual(['read', 'items']);
    const before = summary('items')!;
    expect(before.textContent).toBe('What it did (1)');
    before.focus();
    items = 2;
    h.publish({ kind: 'ai_automation.case_changed', case_id: 'case_1', chat_session_id: 'chat_case' });
    await tick();
    // Drawn again with the new item: the focus is on the same list's new summary, inside the bar.
    const after = summary('items')!;
    expect(after).not.toBe(before);
    expect(after.textContent).toBe('What it did (2)');
    expect(h.doc.activeElement).toBe(after);
    expect(h.bars()[0]!.contains(after)).toBe(true);

    // On its automation's link, the same: the new bar's link.
    const link = () => h.root.querySelector(`[${CHAT_AI_CASE_AUTOMATION_ATTR}]`)!;
    const linked = link();
    linked.focus();
    items = 3;
    h.publish({ kind: 'ai_automation.case_changed', case_id: 'case_1', chat_session_id: 'chat_case' });
    await tick();
    expect(link()).not.toBe(linked);
    expect(h.doc.activeElement).toBe(link());
  });
});

describe('D-410 slice 4b — the Chats list by AI automation, in the Chat page (§7, §17.2)', () => {
  const marked = (id: string, ai_case?: ChatSessionSummary['ai_case']): ChatSessionSummary =>
    ({ ...sessionSummary(id), ...(ai_case ? { ai_case } : {}) });
  /** The list's rows, each with whether it shows. */
  const rows = (root: FakeEl): Array<[string, boolean]> => root.querySelectorAll(`[${CHAT_ROUTE_SESSION_ROW_ATTR}]`).map((row) => {
    let item: FakeEl | null = row;
    while (item !== null && !item.className.split(' ').includes('chat-session-item')) item = item.parent;
    return [row.getAttribute(CHAT_ROUTE_SESSION_ROW_ATTR)!, (item as unknown as { hidden?: boolean } | null)?.hidden !== true];
  });
  const answers = (prefs: Record<string, unknown>) => ({
    prefs,
    list: () => ({
      sessions: [marked('chat_case', { automation_id: 'dsh_desk', handed_over: true }), marked('chat_plain')],
      history_filters_available: true, messenger_status_available: true,
      ai_case_filters_available: true, ai_automations: [{ automation_id: 'dsh_desk', name: 'Front desk' }],
    }),
  });
  const debounce = (): Promise<void> => new Promise((done) => { setTimeout(done, 200); });

  it('distinguishes YouTube cases in history without renaming their Chats', async () => {
    const session = marked('chat_case', {
      automation_id: 'dsh_desk', handed_over: false, comment: { author: 'Ana Ruiz', status: 'To answer' },
    });
    const h = mount({ get: () => null }, { list: () => ({ ...answers({}).list(), sessions: [session] }) });
    await tick();
    const read = (el: FakeEl): string => el.textContent + el.children.map(read).join('');
    expect(read(h.root.querySelector(`[${CHAT_ROUTE_SESSION_ROW_ATTR}]`)!)).toContain('To answer · Ana Ruiz');
    expect(session.title).toBe('Chat chat_case');
    h.route.dispose();
  });

  it('a saved automation filter keeps its case\'s row, which the server marked, and hides the rest', async () => {
    const h = mount({ get: () => null }, answers({ 'ui.chat.history.automation': ['dsh_desk'] }));
    await tick();
    expect(rows(h.root)).toEqual([['chat_case', true], ['chat_plain', false]]);
    // Named as the list named it: the panel was told which automations the server has.
    expect(h.root.querySelector('[data-chat-history-active-summary]')!.textContent).toBe('Cases of Front desk');
    const yours = mount({ get: () => null }, answers({ 'ui.chat.history.handed_over': true }));
    await tick();
    expect(rows(yours.root)).toEqual([['chat_case', true], ['chat_plain', false]]);
    // No case filter: both show.
    const all = mount({ get: () => null }, answers({}));
    await tick();
    expect(rows(all.root)).toEqual([['chat_case', true], ['chat_plain', true]]);
  });

  it('a case that changed reads the list again while a case filter is on, and not otherwise', async () => {
    const h = mount({ get: () => null }, answers({ 'ui.chat.history.automation': ['dsh_desk'] }));
    await tick();
    const before = h.calls('chat.sessions.list').length;
    h.publish({ kind: 'ai_automation.case_changed', case_id: 'case_1', chat_session_id: 'chat_case' });
    await debounce();
    await tick();
    expect(h.calls('chat.sessions.list').length).toBeGreaterThan(before);
    const plain = mount({ get: () => null }, answers({}));
    await tick();
    const still = plain.calls('chat.sessions.list').length;
    plain.publish({ kind: 'ai_automation.case_changed', case_id: 'case_1', chat_session_id: 'chat_case' });
    await debounce();
    await tick();
    expect(plain.calls('chat.sessions.list').length).toBe(still);
  });
});

