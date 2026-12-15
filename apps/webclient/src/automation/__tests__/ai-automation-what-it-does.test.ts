/** D-410 slice 4b — an AI automation's What it does on its dish's page (`automation/ai-automation-what-it-does.ts`,
 *  §17.3): every heading and line as the server words them; each place this app knows linked, any other named
 *  unlinked; a piece the server could not read marked as such; read again on a change, a short while after one of its
 *  cases changes; the owner's place on a link kept across a repaint; an older server said once and asked no more.
 *
 *  The fake DOM keeps focus as a browser does: an element off the page cannot hold it, so a link rebuilt under the
 *  owner loses their place here as it would there. */
import {
  AI_AUTOMATION_WHERE_KINDS, RpcError, type AiAutomationWhatItDoes, type AiAutomationWhatItDoesRequest,
} from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { classifyRpcError } from '../../shell/rpc-error-copy.js';
import {
  AI_AUTOMATION_WHAT_AGAIN_ATTR, AI_AUTOMATION_WHAT_AGAIN_MS, AI_AUTOMATION_WHAT_ATTR, AI_AUTOMATION_WHAT_LINE_ATTR,
  AI_AUTOMATION_WHAT_STYLES, AI_AUTOMATION_WHAT_WHERE_ATTR, AI_AUTOMATION_WHAT_WORDS as W, aiAutomationWhereHref,
  mountAiAutomationWhatPanel,
} from '../ai-automation-what-it-does.js';

interface FakeEl {
  tag: string; className: string; hidden: boolean; tabIndex: number; type: string; href: string;
  attrs: Map<string, string>; children: FakeEl[]; parent: FakeEl | null; textContent: string;
  readonly firstElementChild: FakeEl | null;
  setAttribute(name: string, value: string): void; getAttribute(name: string): string | null;
  removeAttribute(name: string): void; hasAttribute(name: string): boolean;
  append(...nodes: FakeEl[]): void; appendChild(node: FakeEl): FakeEl;
  remove(): void; focus(options?: unknown): void; click(): void;
  addEventListener(type: string, listener: () => void): void; removeEventListener(type: string, listener: () => void): void;
}

const fakeDocument = () => {
  let focused: FakeEl | null = null;
  /** On the page and not hidden, nor inside anything hidden. */
  const shown = (el: FakeEl): boolean => {
    for (let at: FakeEl | null = el; at !== null; at = at.parent) {
      if (at.hidden) return false;
      if (at === body) return true;
    }
    return false;
  };
  const element = (tag: string): FakeEl => {
    let own = '';
    const listeners = new Map<string, Array<() => void>>();
    const el: FakeEl = {
      tag, className: '', hidden: false, tabIndex: 0, type: '', href: '', attrs: new Map(), children: [], parent: null,
      get textContent() { return own + el.children.map((child) => child.textContent).join(''); },
      set textContent(text: string) {
        own = text;
        for (const child of el.children) child.parent = null;
        el.children = [];
      },
      get firstElementChild() { return el.children[0] ?? null; },
      setAttribute: (name, value) => { el.attrs.set(name, value); },
      getAttribute: (name) => el.attrs.get(name) ?? null,
      removeAttribute: (name) => { el.attrs.delete(name); },
      hasAttribute: (name) => el.attrs.has(name),
      append: (...nodes) => { for (const node of nodes) el.appendChild(node); },
      appendChild: (node) => {
        node.remove();
        el.children.push(node);
        node.parent = el;
        return node;
      },
      remove: () => {
        const parent = el.parent;
        if (parent === null) return;
        parent.children.splice(parent.children.indexOf(el), 1);
        el.parent = null;
      },
      focus: () => { if (shown(el)) focused = el; },
      click: () => { for (const listener of listeners.get('click') ?? []) listener(); },
      addEventListener: (type, listener) => { listeners.set(type, [...(listeners.get(type) ?? []), listener]); },
      removeEventListener: (type, listener) => { listeners.set(type, (listeners.get(type) ?? []).filter((each) => each !== listener)); },
    };
    return el;
  };
  const body = element('body');
  return {
    body,
    createElement: element,
    /** The focused element while it is still shown; else the body, as a browser drops focus there. */
    get activeElement() { return focused !== null && shown(focused) ? focused : body; },
  };
};

const all = (el: FakeEl): FakeEl[] => [el, ...el.children.flatMap(all)];
const find = (el: FakeEl, test: (each: FakeEl) => boolean): FakeEl[] => all(el).filter(test);
const byAttr = (el: FakeEl, name: string, value?: string): FakeEl[] =>
  find(el, (each) => each.hasAttribute(name) && (value === undefined || each.getAttribute(name) === value));
const visible = (el: FakeEl): boolean => {
  for (let at: FakeEl | null = el; at !== null; at = at.parent) if (at.hidden) return false;
  return true;
};
/** The page's words as the owner sees them, line by line. */
const lineWords = (host: FakeEl) => byAttr(host, AI_AUTOMATION_WHAT_LINE_ATTR).map((line) => line.textContent);

const PAGE: AiAutomationWhatItDoes = {
  automation_id: 'dsh_desk', name: 'Front desk',
  sections: [
    {
      key: 'reads', title: 'What it reads', lines: [
        { key: 'source', text: 'It works each new email to shop@example.com as a case.', where: { kind: 'automation_line', words: 'its line on the Automation page' } },
        { key: 'knowledge', text: 'Recued could not read its notes.', unreadable: true },
      ],
    },
    {
      key: 'always_asks', title: 'What always asks', lines: [
        { key: 'promises', text: 'A reply asks you every time when it promises something your notes do not state.', shared: true },
      ],
    },
    {
      key: 'tells_you', title: 'When it tells you', lines: [
        { key: 'asks', text: 'Its asks wait in Approvals and the tray.', where: { kind: 'notifications', words: 'Settings → Approval & notifications' } },
        { key: 'pause_all', text: 'Pause AI holds it too, as it holds every automation.', where: { kind: 'ai_models', words: 'Settings → AI / Models' }, shared: true },
        // A place a newer server names, which this app does not know.
        { key: 'digest', text: 'It sends you a digest each morning.', where: { kind: 'digest_settings', words: 'Settings → Digest' } },
      ],
    },
    {
      key: 'others', title: 'What else works its mail', lines: [
        { key: 'automation:dsh_sales', text: '“Sales desk” works new emails to shop@example.com too.', where: { kind: 'automation', automation_id: 'dsh_sales', words: '“Sales desk”' } },
      ],
    },
    {
      key: 'missing', title: 'What is missing', lines: [
        { key: 'lookups', text: 'It looks up nothing of the sender\'s, such as their orders, so a question about one asks you.' },
      ],
    },
  ],
};

const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

afterEach(() => { vi.useRealTimers(); });

const mount = (read: (request: AiAutomationWhatItDoesRequest) => Promise<AiAutomationWhatItDoes>, againMs?: number) => {
  const doc = fakeDocument();
  const panel = mountAiAutomationWhatPanel({
    document: doc as unknown as Document, dish_id: 'dsh_desk', read, lineHref: '#automation/front-desk',
    ...(againMs !== undefined ? { againMs } : {}),
  });
  const host = panel.host as unknown as FakeEl;
  doc.body.appendChild(host);
  return { doc, panel, host };
};

describe('D-410 slice 4b — an automation\'s What it does on its dish\'s page (§17.3)', () => {
  it('shows each section and line as the server words them, each place it knows linked and any other named', async () => {
    const read = vi.fn(async () => PAGE);
    const { host } = mount(read);
    expect(host.getAttribute(AI_AUTOMATION_WHAT_ATTR)).toBe('dsh_desk');
    // Reading, then read once, for its automation.
    expect(find(host, (each) => each.getAttribute('role') === 'status')[0]!.textContent).toBe(W.reading);
    await flush();
    expect(read.mock.calls).toEqual([[{ automation_id: 'dsh_desk' }]]);
    expect(find(host, (each) => each.tag === 'h4').map((each) => each.textContent))
      .toEqual(['What it reads', 'What always asks', 'When it tells you', 'What else works its mail', 'What is missing']);
    expect(lineWords(host)).toEqual([
      'It works each new email to shop@example.com as a case.Set in its line on the Automation page',
      'Recued could not read its notes.',
      'A reply asks you every time when it promises something your notes do not state.For every automation',
      'Its asks wait in Approvals and the tray.Set in Settings → Approval & notifications',
      'Pause AI holds it too, as it holds every automation.Set in Settings → AI / Models · For every automation',
      'It sends you a digest each morning.Set in Settings → Digest',
      '“Sales desk” works new emails to shop@example.com too.Set in “Sales desk”',
      'It looks up nothing of the sender\'s, such as their orders, so a question about one asks you.',
    ]);
    // Each place this app knows is a link; the one it does not is named, unlinked.
    expect(byAttr(host, AI_AUTOMATION_WHAT_WHERE_ATTR).map((link) => [link.getAttribute(AI_AUTOMATION_WHAT_WHERE_ATTR), link.href])).toEqual([
      ['automation_line', '#automation/front-desk'],
      ['notifications', '#settings/notifications'],
      ['ai_models', '#settings/ai-models'],
      ['automation', '#automation/dishes/dsh_sales'],
    ]);
    // A piece it could not read is marked as such, never shown as nothing set.
    const unread = byAttr(host, 'data-unreadable');
    expect(unread.map((line) => line.getAttribute(AI_AUTOMATION_WHAT_LINE_ATTR))).toEqual(['reads:knowledge']);
    expect(unread[0]!.className).toContain('automation-ai-what-line--unreadable');
    const status = find(host, (each) => each.getAttribute('role') === 'status')[0]!;
    expect(visible(status)).toBe(false);
  });

  it('knows each place by its kind: an automation with no id, or a kind it does not know, is not an address', () => {
    expect(aiAutomationWhereHref({ kind: 'automation_line', words: '' })).toBe('#automation');
    expect(aiAutomationWhereHref({ kind: 'automation_line', words: '' }, '#automation/front-desk')).toBe('#automation/front-desk');
    expect(aiAutomationWhereHref({ kind: 'ai_models', words: '' })).toBe('#settings/ai-models');
    expect(aiAutomationWhereHref({ kind: 'notifications', words: '' })).toBe('#settings/notifications');
    expect(aiAutomationWhereHref({ kind: 'automation', automation_id: 'dsh 1/x', words: '' })).toBe('#automation/dishes/dsh%201%2Fx');
    expect(aiAutomationWhereHref({ kind: 'automation', words: '' })).toBeUndefined();
    expect(aiAutomationWhereHref({ kind: 'automation', automation_id: '', words: '' })).toBeUndefined();
    expect(aiAutomationWhereHref({ kind: 'billing', words: '' })).toBeUndefined();
    // D-410 slice 4b (9d) — a recipe's Always allow is turned off on the Contracts page.
    expect(aiAutomationWhereHref({ kind: 'contracts', words: 'Contracts' })).toBe('#contracts');
    // D-410 slice 10, step 4c-3 — "Your day" and Close the day are set on Today's daily stream.
    expect(aiAutomationWhereHref({ kind: 'today', words: 'Today → Daily stream' })).toBe('#today/stream');
    // D-410 ruling 28 — an IMAP mailbox's sender check, pinned on its page in Connections → Mail.
    expect(aiAutomationWhereHref({ kind: 'connections_mail', words: 'Connections → Mail' })).toBe('#connections/mail');
    // Every place this server names is one this app links.
    expect(AI_AUTOMATION_WHERE_KINDS.filter((kind) => aiAutomationWhereHref({ kind, words: '', automation_id: 'dsh_1' })
      ?.startsWith('#') !== true)).toEqual([]);
  });

  it('a read that fails says so with Try again, which reads again; a failure over a page shown says it may be out of date', async () => {
    let fail: unknown = new RpcError('internal', 'boom', 500);
    const read = vi.fn(async () => {
      if (fail !== undefined) throw fail;
      return PAGE;
    });
    const { doc, panel, host } = mount(read);
    await flush();
    const problem = find(host, (each) => each.getAttribute('role') === 'alert')[0]!;
    const copy = classifyRpcError(fail).copy;
    expect(visible(problem)).toBe(true);
    expect(problem.textContent).toBe(`${W.failed}: ${copy}${W.again}`);
    expect(lineWords(host)).toEqual([]);
    // Try again, from its button: read again, and the owner is kept on the panel.
    const again = byAttr(host, AI_AUTOMATION_WHAT_AGAIN_ATTR)[0]!;
    fail = undefined;
    again.focus();
    again.click();
    expect(again.getAttribute('aria-busy')).toBe('true');
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(visible(problem)).toBe(false);
    expect(lineWords(host)).toHaveLength(8);
    expect(doc.activeElement).toBe(find(host, (each) => each.tag === 'h3')[0]);
    // A later read that fails keeps what is shown, and says it may be out of date.
    fail = new RpcError('internal', 'boom', 500);
    panel.refresh();
    await flush();
    expect(problem.textContent).toBe(`${W.stale}: ${copy}${W.again}`);
    expect(lineWords(host)).toHaveLength(8);
  });

  it('an older server, without the call, says so once and is asked no more', async () => {
    const read = vi.fn(async (): Promise<AiAutomationWhatItDoes> => { throw new RpcError('unknown_method', 'no such method', 404); });
    const { panel, host } = mount(read);
    await flush();
    expect(classifyRpcError(new RpcError('unknown_method', 'no such method', 404)).code).toBe('unknown_method');
    expect(find(host, (each) => each.getAttribute('role') === 'status')[0]!.textContent).toBe(W.unavailable);
    expect(visible(find(host, (each) => each.getAttribute('role') === 'alert')[0]!)).toBe(false);
    panel.refresh();
    panel.changed();
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('a change while it waits to read again adds no read of its own', async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => PAGE);
    const { panel } = mount(read);
    await flush();
    panel.changed();
    await vi.advanceTimersByTimeAsync(AI_AUTOMATION_WHAT_AGAIN_MS - 100);
    panel.changed();
    await vi.advanceTimersByTimeAsync(100);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(AI_AUTOMATION_WHAT_AGAIN_MS * 2);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads again a short while after one of its cases changes, once for a burst; a read asked for meanwhile runs after', async () => {
    vi.useFakeTimers();
    let release: (() => void) | undefined;
    const read = vi.fn(() => new Promise<AiAutomationWhatItDoes>((resolve) => { release = () => resolve(PAGE); }));
    const { panel } = mount(read);
    release!();
    await flush();
    panel.changed();
    panel.changed();
    panel.changed();
    await vi.advanceTimersByTimeAsync(AI_AUTOMATION_WHAT_AGAIN_MS - 1);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    // Asked for while one is out: one more read once it is back, never two at once.
    panel.refresh();
    panel.refresh();
    expect(read).toHaveBeenCalledTimes(2);
    release!();
    await flush();
    expect(read).toHaveBeenCalledTimes(3);
    release!();
    await flush();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('keeps the owner on the link they were on when it is read again; one whose line is gone puts them on its heading', async () => {
    let page = PAGE;
    const read = vi.fn(async () => page);
    const { doc, panel, host } = mount(read);
    await flush();
    const link = (kind: string) => byAttr(host, AI_AUTOMATION_WHAT_WHERE_ATTR, kind)[0];
    link('ai_models')!.focus();
    // The same words: nothing is rebuilt, and the owner stays where they were.
    const before = link('ai_models');
    panel.refresh();
    await flush();
    expect(link('ai_models')).toBe(before);
    expect(doc.activeElement).toBe(before);
    // Its words changed: rebuilt, and the owner is on the same line's link.
    page = { ...PAGE, sections: PAGE.sections.map((section) => section.key !== 'tells_you' ? section : {
      ...section, lines: section.lines.map((line) => line.key !== 'pause_all' ? line : { ...line, text: 'Pause AI is on until 15:30 on 4 December.' }),
    }) };
    panel.refresh();
    await flush();
    expect(link('ai_models')).not.toBe(before);
    expect(doc.activeElement).toBe(link('ai_models'));
    // Its line gone: on the heading, never dropped to the page's top.
    page = { ...PAGE, sections: PAGE.sections.filter((section) => section.key !== 'tells_you') };
    panel.refresh();
    await flush();
    expect(link('ai_models')).toBeUndefined();
    expect(doc.activeElement).toBe(find(host, (each) => each.tag === 'h3')[0]);
  });

  it('once disposed, it is gone and reads nothing more', async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => PAGE);
    const { doc, panel, host } = mount(read);
    await flush();
    panel.changed();
    panel.dispose();
    await vi.advanceTimersByTimeAsync(AI_AUTOMATION_WHAT_AGAIN_MS * 2);
    panel.refresh();
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(host.parent).toBeNull();
    expect(doc.body.children).toEqual([]);
  });

  it('at a phone\'s width each link is a 44px target, and nothing it hides shows', () => {
    const phone = AI_AUTOMATION_WHAT_STYLES.slice(AI_AUTOMATION_WHAT_STYLES.indexOf('@media (max-width: 640px)'));
    expect(phone).toMatch(/\.automation-ai-what-where \{[^}]*min-height: 44px/u);
    expect(AI_AUTOMATION_WHAT_STYLES).toContain('.automation-ai-what [hidden] { display: none !important; }');
  });
});
