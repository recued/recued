/** D-410 slice 4b — an AI automation's log on its dish's page (`automation/ai-automation-log.ts`): read a page at a time,
 *  newest first; each entry as the case's own items say it, with its case's Chat and its Why; read again a short while
 *  after a case changes, keeping the older pages and each entry still shown as it was (its element, so its open Why and
 *  the owner's focus in it); an older server says so once and is asked no more.
 *
 *  The fake DOM keeps focus as a browser does: an element hidden or off the page cannot hold it, and moving an element
 *  takes it out first, so an entry moved needlessly loses the owner's focus here as it would there. */
import {
  RpcError, aiAutomationAskRows, aiAutomationPresetsRow, decideInsideAiAutomation,
  type AiAutomationLogEntry, type AiAutomationLogPage, type AiAutomationLogRequest,
} from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatClientDateTime } from '@recued/ui-shared';

import { AI_CASE_NAME_SAID_MAX, aiCaseItemLine } from '../../chat/ai-automation-case-bar.js';
import { classifyRpcError } from '../../shell/rpc-error-copy.js';
import {
  AI_AUTOMATION_LOG_AGAIN_MS, AI_AUTOMATION_LOG_CONTROL_ATTR, AI_AUTOMATION_LOG_COUNTED_ATTR, AI_AUTOMATION_LOG_ENTRY_ATTR,
  AI_AUTOMATION_LOG_HEADING_ATTR, AI_AUTOMATION_LOG_STYLES, AI_AUTOMATION_LOG_WHOLE_ATTR, AI_AUTOMATION_LOG_WORDS as W,
  aiAutomationLogBelow, aiAutomationLogLaidOver, mountAiAutomationLogPanel,
} from '../ai-automation-log.js';

interface FakeEl {
  tag: string; className: string; hidden: boolean; tabIndex: number; type: string; href: string;
  attrs: Map<string, string>; children: FakeEl[]; parent: FakeEl | null; textContent: string;
  readonly firstElementChild: FakeEl | null; readonly nextElementSibling: FakeEl | null;
  setAttribute(name: string, value: string): void; getAttribute(name: string): string | null;
  removeAttribute(name: string): void; hasAttribute(name: string): boolean;
  append(...nodes: FakeEl[]): void; appendChild(node: FakeEl): FakeEl; insertBefore(node: FakeEl, ref: FakeEl | null): FakeEl;
  remove(): void; focus(options?: unknown): void; click(): void; contains(child: FakeEl): boolean;
  addEventListener(type: string, listener: () => void): void; removeEventListener(type: string, listener: () => void): void;
}

const fakeDocument = () => {
  let focused: FakeEl | null = null;
  const within = (outer: FakeEl, inner: FakeEl): boolean => {
    for (let at: FakeEl | null = inner; at !== null; at = at.parent) if (at === outer) return true;
    return false;
  };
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
      get nextElementSibling() {
        const siblings = el.parent?.children ?? [];
        return siblings[siblings.indexOf(el) + 1] ?? null;
      },
      setAttribute: (name, value) => { el.attrs.set(name, value); },
      getAttribute: (name) => el.attrs.get(name) ?? null,
      removeAttribute: (name) => { el.attrs.delete(name); },
      hasAttribute: (name) => el.attrs.has(name),
      append: (...nodes) => { for (const node of nodes) el.appendChild(node); },
      appendChild: (node) => el.insertBefore(node, null),
      insertBefore: (node, ref) => {
        node.remove();
        const at = ref === null ? el.children.length : el.children.indexOf(ref);
        if (at < 0) throw new Error('insertBefore: not a child');
        el.children.splice(at, 0, node);
        node.parent = el;
        return node;
      },
      remove: () => {
        const parent = el.parent;
        if (parent === null) return;
        parent.children.splice(parent.children.indexOf(el), 1);
        el.parent = null;
        if (focused !== null && within(el, focused)) focused = null;
      },
      focus: () => { if (shown(el)) focused = el; },
      contains: child => within(el, child),
      click: () => {
        el.focus();
        for (const listener of listeners.get('click') ?? []) listener();
      },
      addEventListener: (type, listener) => { listeners.set(type, [...(listeners.get(type) ?? []), listener]); },
      removeEventListener: (type, listener) => {
        listeners.set(type, (listeners.get(type) ?? []).filter((each) => each !== listener));
      },
    };
    return el;
  };
  const body = element('body');
  const doc = {
    body,
    get activeElement(): FakeEl { return focused !== null && shown(focused) ? focused : body; },
    createElement: element,
    shown,
  };
  return doc;
};

const all = (node: FakeEl): FakeEl[] => [node, ...node.children.flatMap(all)];
const settle = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

const AT = 1_800_000_000_000;
const entry = (n: number, extra: Partial<AiAutomationLogEntry> = {}): AiAutomationLogEntry => ({
  action_id: `act_${String(n)}`, tool_name: 'work.create', turn_id: `turn-${String(n)}`, decision: 'run', outcome: 'auto',
  decided_at: AT + n * 60_000, case_id: 'case_1', chat_session_id: 'chat-1', ...extra,
});
const cursorAt = (n: number) => ({ decided_at: AT + n * 60_000, action_id: `act_${String(n)}` });
const page = (entries: readonly AiAutomationLogEntry[], next?: number): AiAutomationLogPage =>
  ({ entries, ...(next !== undefined ? { next_cursor: cursorAt(next) } : {}) });
const numbered = (...ns: number[]): AiAutomationLogEntry[] => ns.map((n) => entry(n));
const said = (each: AiAutomationLogEntry): string => {
  const line = aiCaseItemLine(each);
  return `${line.what}${line.rest}`;
};

const rig = (more: Partial<Parameters<typeof mountAiAutomationLogPanel>[0]> = {}) => {
  const doc = fakeDocument();
  const reads: Array<{
    readonly request: AiAutomationLogRequest;
    resolve(value: AiAutomationLogPage): void;
    reject(error: unknown): void;
  }> = [];
  const panel = mountAiAutomationLogPanel({
    document: doc as unknown as Document, dish_id: 'dsh_desk',
    read: (request) => new Promise((resolve, reject) => { reads.push({ request, resolve, reject }); }),
    ...more,
  });
  const host = panel.host as unknown as FakeEl;
  doc.body.appendChild(host);
  const find = (test: (el: FakeEl) => boolean): FakeEl | undefined => all(host).find(test);
  const control = (name: 'more' | 'again'): FakeEl => find((el) => el.getAttribute(AI_AUTOMATION_LOG_CONTROL_ATTR) === name)!;
  const entries = (): FakeEl[] => all(host).filter((el) => el.hasAttribute(AI_AUTOMATION_LOG_ENTRY_ATTR));
  const item = (n: number): FakeEl => entries().find((el) => el.getAttribute(AI_AUTOMATION_LOG_ENTRY_ATTR) === `act_${String(n)}`)!;
  /** What the owner can read: each entry's line, and the status and alert lines when shown. */
  const lines = (): string[] => entries().filter(doc.shown).map((el) => el.children[0]!.textContent);
  const status = (): string => {
    const line = find((el) => el.getAttribute('role') === 'status')!;
    return doc.shown(line) ? line.textContent : '';
  };
  const alert = (): string => {
    const box = find((el) => el.getAttribute('role') === 'alert')!;
    return doc.shown(box) ? box.children[0]!.textContent : '';
  };
  /** D-410 slice 10 — the line saying what a digest counted, and its link to the whole log. */
  const counted = (): FakeEl | undefined => find((el) => el.hasAttribute(AI_AUTOMATION_LOG_COUNTED_ATTR));
  const whole = (): FakeEl | undefined => find((el) => el.hasAttribute(AI_AUTOMATION_LOG_WHOLE_ATTR));
  const lead = (): FakeEl => find((el) => el.className === 'automation-ai-log-lead')!;
  return { doc, panel, host, reads, control, entries, item, lines, status, alert, counted, whole, lead };
};

afterEach(() => { vi.useRealTimers(); });

describe('D-410 slice 4b — an AI automation\'s log on its dish\'s page', () => {
  it('shows why the owner was alerted even when the attempted calls never produced a log entry', async () => {
    const h = rig({ formatTime: () => 'noon' });
    h.reads[0]!.resolve({ entries: [], refusal_alert: { at: AT, count: 4, previous_peak: 3 } });
    await settle();
    expect(h.host.textContent).toContain('hour ending noon, Recued blocked 4 attempts');
    expect(h.host.textContent).toContain('previous 30-day high was 3');
    h.panel.refresh();
    h.reads[1]!.resolve({ entries: [] });
    await settle();
    expect(h.host.textContent).not.toContain('blocked 4 attempts');
  });

  it('retries once after an error and never offers a grid or a link back to the same log when no cell can be edited', async () => {
    const correct = vi.fn(async () => ({ corrected_at: AT, ended: 0 })).mockRejectedValueOnce(new Error('offline'));
    const h = rig({ correct });
    const grid = decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: { preset: 'balanced' }, incident: 'normal', action: 4,
      actionBecause: 'public reply', rehearsal: false,
    });
    const result = (corrected_at?: number) => page([entry(1, { grid, decision: 'ask', outcome: 'approved',
      ...(corrected_at === undefined ? {} : { corrected_at }) })]);
    h.reads[0]!.resolve(result());
    await settle();
    const button = (label: string) => all(h.item(1)).find(el => el.tag === 'button' && el.textContent === label)!;
    button('Wrong call').click();
    const reset = button('Reset learning');
    reset.click();
    reset.click();
    await settle();
    expect(correct).toHaveBeenCalledTimes(1);
    expect(reset.textContent).toContain('Try again');
    reset.click();
    await settle();
    expect(correct).toHaveBeenCalledTimes(2);
    expect(h.item(1).textContent).toContain('Marked as wrong');
    expect(h.item(1).textContent).not.toContain('Review');
    h.panel.refresh();
    h.reads[1]!.resolve(result(AT));
    await settle();
    expect(h.item(1).textContent).not.toContain('Wrong call');
  });

  it('corrects the chosen completed action only after confirmation and offers to review its cell', async () => {
    const correct = vi.fn(async () => ({ corrected_at: AT, ended: 1 }));
    const review = vi.fn();
    const h = rig({ correct, review });
    const grid = decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: { preset: 'hands_off' }, incident: 'routine', action: 2,
      actionBecause: 'a task', rehearsal: false,
    });
    h.reads[0]!.resolve(page([entry(2, { grid, decision: 'ask', outcome: undefined }), entry(1, { grid })]));
    await settle();
    const button = (label: string) => all(h.item(1)).find(el => el.tag === 'button' && el.textContent === label)!;
    expect(h.item(2).textContent).not.toContain('Wrong call');
    button('Wrong call').click();
    button('Cancel').click();
    expect(correct).not.toHaveBeenCalled();
    button('Wrong call').click();
    button('Reset learning').click();
    await settle();
    expect(correct).toHaveBeenCalledWith({ automation_id: 'dsh_desk', action_id: 'act_1' });
    expect(h.item(1).textContent).toContain('Marked as wrong');
    expect(review).not.toHaveBeenCalled();
    button('Review this cell').click();
    expect(review).toHaveBeenCalledWith(grid);
  });

  it('reads its newest page; each entry says what the case\'s items say, with its case and why; older ones on asking', async () => {
    const h = rig();
    expect(h.reads.map((read) => read.request)).toEqual([{ automation_id: 'dsh_desk' }]);
    expect(h.status()).toBe(W.reading);
    const grid = decideInsideAiAutomation({
      automationId: 'dsh_desk', grid: { preset: 'balanced' }, incident: 'important', action: 4,
      actionBecause: 'a reply goes out', rehearsal: true,
    });
    const asked = entry(3, { tool_name: 'case.reply', decision: 'ask', outcome: undefined, grid, hold_run_id: 'run-3' });
    const noChat = entry(2, { chat_session_id: null });
    h.reads[0]!.resolve(page([asked, noChat], 2));
    await settle();
    // It moves nobody on its own: only who asked it for something.
    expect(h.doc.activeElement).toBe(h.doc.body);
    expect(h.status()).toBe('');
    expect(h.lines()).toEqual([said(asked), said(noChat)]);
    // Its case, by its Chat; an entry whose case has no Chat yet has no link.
    const link = all(h.item(3)).find((el) => el.tag === 'a')!;
    expect(link.href).toBe('#chat/session/chat-1');
    expect(link.getAttribute('aria-label')).toBe(`Its case: ${said(asked)}`);
    expect(all(h.item(2)).some((el) => el.tag === 'a')).toBe(false);
    // Why: the rows its ask gave, and in rehearsal what each preset would have done; none for an entry with no grid.
    const why = all(h.item(3)).find((el) => el.tag === 'details')!;
    expect(all(why).find((el) => el.tag === 'summary')!.getAttribute('aria-label')).toBe(`Why: ${said(asked)}`);
    const rows = all(why).filter((el) => el.tag === 'div').map((pair) => [pair.children[0]!.textContent, pair.children[1]!.textContent]);
    const presets = aiAutomationPresetsRow(grid);
    expect(presets).toBeDefined();
    expect(rows).toEqual([...aiAutomationAskRows(grid, { inCase: false }), presets!].map((row) => [row.label, row.value]));
    expect(all(h.item(2)).some((el) => el.tag === 'details')).toBe(false);
    expect(h.doc.shown(h.control('more'))).toBe(true);
    expect(h.control('more').textContent).toBe(W.more);
    expect(h.reads).toHaveLength(1);
  });

  it('each entry says which case it is about: a stranger\'s words, so one line, cut, in quotes, and never a link', async () => {
    const h = rig();
    const about = (n: number): FakeEl => h.item(n).children[1]!;
    const url = `https://pay.example/${'x'.repeat(200)}`;
    h.reads[0]!.resolve(page([
      entry(4, { case_name: 'Broken on arrival' }), entry(3, { case_name: ` Two\n lines <b>and</b> marks ` }),
      entry(2, { case_name: url }), entry(1),
    ]));
    await settle();
    expect(about(4).textContent).toBe('About “Broken on arrival”');
    expect(about(3).textContent).toBe('About “Two lines <b>and</b> marks”');
    expect(about(2).textContent).toBe(`About “${url.slice(0, AI_CASE_NAME_SAID_MAX)}…”`);
    // Apart from the words around it, as text: a name written right to left turns nothing but itself.
    expect(about(2).children.map((child) => child.tag)).toEqual(['span', 'bdi']);
    // Its one link is Recued's own, to the case's Chat, and says which case to who cannot see the line.
    const links = all(h.item(2)).filter((el) => el.tag === 'a');
    expect(links.map((link) => link.href)).toEqual(['#chat/session/chat-1']);
    expect(all(h.item(4)).find((el) => el.tag === 'a')!.getAttribute('aria-label'))
      .toBe(`Its case: ${said(entry(4))} · About “Broken on arrival”`);
    // One with no name says nothing of it.
    expect(h.doc.shown(about(1))).toBe(false);
    // The owner names the case's Chat: the entry says the new name, and is the same entry.
    const kept = h.item(4);
    h.panel.refresh();
    h.reads[1]!.resolve(page([entry(4, { case_name: 'Ana, broken mug' }), entry(3), entry(2), entry(1)]));
    await settle();
    expect(h.item(4)).toBe(kept);
    expect(about(4).textContent).toBe('About “Ana, broken mug”');
    expect(h.doc.shown(about(3))).toBe(false);
  });

  it('says so when its AI has not acted yet, and offers nothing older', async () => {
    const h = rig();
    h.reads[0]!.resolve(page([]));
    await settle();
    expect(h.status()).toBe(W.none);
    expect(h.lines()).toEqual([]);
    expect(h.doc.shown(h.control('more'))).toBe(false);
  });

  it('reads older entries from where the page ended, adds what it does not show, and moves who asked to the first', async () => {
    const h = rig();
    h.reads[0]!.resolve(page(numbered(3, 2), 2));
    await settle();
    h.control('more').click();
    expect(h.reads[1]!.request).toEqual({ automation_id: 'dsh_desk', cursor: cursorAt(2) });
    expect(h.control('more').textContent).toBe(W.readingMore);
    expect(h.control('more').getAttribute('aria-busy')).toBe('true');
    // A second ask while it reads is not a second read.
    h.control('more').click();
    expect(h.reads).toHaveLength(2);
    // An older page that starts at the top of a millisecond the last ended in repeats what is shown: shown once.
    h.reads[1]!.resolve(page(numbered(2, 1)));
    await settle();
    expect(h.lines()).toEqual(numbered(3, 2, 1).map(said));
    expect(h.doc.activeElement).toBe(h.item(1));
    expect(h.doc.shown(h.control('more'))).toBe(false);
  });

  it('an older page that fails says so and keeps who asked on Try again, which reads the same page again', async () => {
    const h = rig();
    h.reads[0]!.resolve(page(numbered(3, 2), 2));
    await settle();
    h.control('more').click();
    const failure = new RpcError('internal', 'The log could not be read.');
    h.reads[1]!.reject(failure);
    await settle();
    expect(h.alert()).toBe(`${W.failed.more}: ${classifyRpcError(failure).copy}`);
    expect(h.doc.shown(h.control('more'))).toBe(false);
    expect(h.doc.activeElement).toBe(h.control('again'));
    expect(h.lines()).toEqual(numbered(3, 2).map(said));
    h.control('again').click();
    expect(h.reads[2]!.request).toEqual({ automation_id: 'dsh_desk', cursor: cursorAt(2) });
    h.reads[2]!.resolve(page(numbered(1)));
    await settle();
    expect(h.alert()).toBe('');
    expect(h.lines()).toEqual(numbered(3, 2, 1).map(said));
    expect(h.doc.activeElement).toBe(h.item(1));
  });

  it('a first read that fails says so, and Try again reads it again', async () => {
    const h = rig();
    const failure = new RpcError('internal', 'The log could not be read.');
    h.reads[0]!.reject(failure);
    await settle();
    expect(h.alert()).toBe(`${W.failed.first}: ${classifyRpcError(failure).copy}`);
    expect(h.status()).toBe('');
    h.control('again').click();
    expect(h.reads[1]!.request).toEqual({ automation_id: 'dsh_desk' });
    h.reads[1]!.resolve(page(numbered(1)));
    await settle();
    expect(h.alert()).toBe('');
    expect(h.lines()).toEqual([said(entry(1))]);
    // Its Try again gone, the owner is on its heading, not dropped to the page's top.
    expect(h.doc.activeElement.getAttribute(AI_AUTOMATION_LOG_HEADING_ATTR)).toBe('');
  });

  it('a change is read once, a short while after a burst of them; the newest page goes over what is shown and keeps the rest', async () => {
    vi.useFakeTimers();
    const h = rig();
    h.reads[0]!.resolve(page(numbered(5, 4), 4));
    await settle();
    h.control('more').click();
    h.reads[1]!.resolve(page(numbered(3, 2), 2));
    await settle();
    const kept = h.item(4);
    const link = all(kept).find((el) => el.tag === 'a')!;
    link.focus();
    h.panel.changed(); h.panel.changed(); h.panel.changed();
    vi.advanceTimersByTime(AI_AUTOMATION_LOG_AGAIN_MS - 1);
    expect(h.reads).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(h.reads.map((read) => read.request)).toEqual([
      { automation_id: 'dsh_desk' }, { automation_id: 'dsh_desk', cursor: cursorAt(4) }, { automation_id: 'dsh_desk' },
    ]);
    // A new entry, and one whose ask was answered since.
    const answered = entry(5, { decision: 'ask', outcome: 'approved' });
    h.reads[2]!.resolve(page([entry(6), answered, entry(4)], 4));
    await settle();
    expect(h.lines()).toEqual([entry(6), answered, ...numbered(4, 3, 2)].map(said));
    // Each entry still shown is the same element, the owner still on its link.
    expect(h.item(4)).toBe(kept);
    expect(h.doc.activeElement).toBe(link);
    // Older entries are still offered from where the older pages ended.
    h.control('more').click();
    expect(h.reads[3]!.request).toEqual({ automation_id: 'dsh_desk', cursor: cursorAt(2) });
  });

  it('a change while a read is under way is read once that lands', async () => {
    vi.useFakeTimers();
    const h = rig();
    h.panel.changed();
    vi.advanceTimersByTime(AI_AUTOMATION_LOG_AGAIN_MS);
    expect(h.reads).toHaveLength(1);
    h.reads[0]!.resolve(page(numbered(1)));
    await settle();
    expect(h.reads.map((read) => read.request)).toEqual([{ automation_id: 'dsh_desk' }, { automation_id: 'dsh_desk' }]);
  });

  it('an older server says so once, and is asked no more', async () => {
    vi.useFakeTimers();
    const h = rig();
    h.reads[0]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.log.list'));
    await settle();
    expect(h.status()).toBe(W.unavailable);
    expect(h.alert()).toBe('');
    h.panel.changed();
    vi.advanceTimersByTime(AI_AUTOMATION_LOG_AGAIN_MS);
    h.panel.refresh();
    expect(h.reads).toHaveLength(1);
  });

  it('a link to it moves the owner to its heading', () => {
    const h = rig();
    h.panel.focusHeading();
    expect(h.doc.activeElement.getAttribute(AI_AUTOMATION_LOG_HEADING_ATTR)).toBe('');
  });

  it('gone with its page: what lands after changes nothing, and a change is not read', async () => {
    vi.useFakeTimers();
    const h = rig();
    h.panel.dispose();
    expect(h.host.parent).toBeNull();
    h.reads[0]!.resolve(page(numbered(1)));
    await settle();
    expect(h.entries()).toEqual([]);
    h.panel.changed();
    vi.advanceTimersByTime(AI_AUTOMATION_LOG_AGAIN_MS);
    expect(h.reads).toHaveLength(1);
  });
});

describe('D-410 slice 10, the digest\'s third step, its third part — the log a digest\'s sentence links to: only what it '
  + 'counted (§17.1)', () => {
  const COUNTED = { kind: 'refused', span: 'week', at: AT } as const;
  const counting = (counted: typeof COUNTED | { kind: 'on_its_own'; span: 'day'; at: number } = COUNTED) =>
    rig({ counted, formatTime: (at) => `the time ${String(at)}` });

  it('reads only what it counted, on every read; says what that is, where the lead was, with a link to its whole log', async () => {
    vi.useFakeTimers();
    const h = counting();
    expect(h.reads.map((read) => read.request)).toEqual([{ automation_id: 'dsh_desk', counted: COUNTED }]);
    expect(h.doc.shown(h.counted()!)).toBe(true);
    expect(h.counted()!.getAttribute(AI_AUTOMATION_LOG_COUNTED_ATTR)).toBe('refused');
    expect(h.counted()!.textContent).toBe(`${W.counted(COUNTED, `the time ${String(AT)}`)} ${W.whole} →`);
    expect(h.whole()!.tag).toBe('a');
    expect(h.whole()!.href).toBe('#automation/dishes/dsh_desk/log');
    h.reads[0]!.resolve(page(numbered(3, 2), 2));
    await settle();
    expect(h.lines()).toEqual(numbered(3, 2).map(said));
    // The lead says the log is all it did: not while it shows only this.
    expect(h.doc.shown(h.lead())).toBe(false);
    expect(h.doc.shown(h.counted()!)).toBe(true);
    // An older page, and one read again after a change: only what it counted.
    h.control('more').click();
    h.reads[1]!.resolve(page(numbered(1)));
    await settle();
    h.panel.changed();
    vi.advanceTimersByTime(AI_AUTOMATION_LOG_AGAIN_MS);
    expect(h.reads.map((read) => read.request)).toEqual([
      { automation_id: 'dsh_desk', counted: COUNTED }, { automation_id: 'dsh_desk', counted: COUNTED, cursor: cursorAt(2) },
      { automation_id: 'dsh_desk', counted: COUNTED },
    ]);
  });

  it('its words for each: what it did on its own, or what its grid refused, in the 24 hours or the 7 days before the digest',
    () => {
      expect(W.counted({ kind: 'on_its_own', span: 'day', at: AT }, '11 Dec 2026, 07:30'))
        .toBe('What it did on its own in the 24 hours before 11 Dec 2026, 07:30, as your digest counted it.');
      expect(W.counted({ kind: 'refused', span: 'week', at: AT }, '11 Dec 2026, 07:30'))
        .toBe('The calls its grid refused in the 7 days before 11 Dec 2026, 07:30, as your digest counted them.');
      expect(W.counted({ kind: 'on_its_own', span: 'week', at: AT }, 'then')).toContain('in the 7 days before then');
      expect(W.counted({ kind: 'refused', span: 'day', at: AT }, 'then')).toContain('in the 24 hours before then');
      // Its own time, when none is given: as each entry says when it was decided, so the two compare.
      const h = rig({ counted: { kind: 'on_its_own', span: 'day', at: AT } });
      expect(h.counted()!.textContent).toContain(` before ${formatClientDateTime(AT, { includeSeconds: false })}, `);
    });

  it('none left: its log no longer holds what the digest counted, never that its AI has not acted', async () => {
    const h = counting({ kind: 'on_its_own', span: 'day', at: AT });
    h.reads[0]!.resolve(page([]));
    await settle();
    expect(h.status()).toBe(W.noneCounted);
    expect(h.doc.shown(h.counted()!)).toBe(true);
    expect(h.counted()!.getAttribute(AI_AUTOMATION_LOG_COUNTED_ATTR)).toBe('on_its_own');
  });

  it('a read that fails keeps the line, so the way to its whole log stays (a server before it refuses what it asks); a '
    + 'server before the log hides it with the log', async () => {
    const h = counting();
    const refused = new RpcError('bad_request', 'Unknown field: counted.');
    h.reads[0]!.reject(refused);
    await settle();
    expect(h.alert()).toBe(`${W.failed.first}: ${classifyRpcError(refused).copy}`);
    expect(h.doc.shown(h.counted()!)).toBe(true);
    expect(h.doc.shown(h.whole()!)).toBe(true);
    const older = counting();
    older.reads[0]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.log.list'));
    await settle();
    expect(older.status()).toBe(W.unavailable);
    expect(older.doc.shown(older.counted()!)).toBe(false);
  });

  it('a log that shows all of it has no such line', async () => {
    const h = rig();
    expect(h.counted()).toBeUndefined();
    h.reads[0]!.resolve(page(numbered(1)));
    await settle();
    expect(h.doc.shown(h.lead())).toBe(true);
    expect(h.whole()).toBeUndefined();
  });
});

describe('D-410 slice 4b — the newest page over what is shown, and an older page below it', () => {
  const ids = (shown: { readonly entries: readonly AiAutomationLogEntry[] }): string[] => shown.entries.map((each) => each.action_id);
  it('a newest page that reaches what is shown keeps the older pages below it, and where they end', () => {
    const laid = aiAutomationLogLaidOver({ entries: numbered(5, 4, 3, 2), next_cursor: cursorAt(2) }, page(numbered(6, 5, 4), 4));
    expect(ids(laid)).toEqual(['act_6', 'act_5', 'act_4', 'act_3', 'act_2']);
    expect(laid.next_cursor).toEqual(cursorAt(2));
  });
  it('one that does not reach it is shown alone, from where it ends; one that is the whole log is all of it', () => {
    const alone = aiAutomationLogLaidOver({ entries: numbered(3, 2), next_cursor: cursorAt(2) }, page(numbered(9, 8), 8));
    expect(ids(alone)).toEqual(['act_9', 'act_8']);
    expect(alone.next_cursor).toEqual(cursorAt(8));
    const whole = aiAutomationLogLaidOver({ entries: numbered(3, 2, 1), next_cursor: cursorAt(1) }, page(numbered(4, 3)));
    expect(ids(whole)).toEqual(['act_4', 'act_3']);
    expect(whole).not.toHaveProperty('next_cursor');
  });
  it('an older page adds only what is not shown, and ends where it ends', () => {
    const below = aiAutomationLogBelow({ entries: numbered(3, 2), next_cursor: cursorAt(2) }, page(numbered(2, 1)));
    expect(ids(below)).toEqual(['act_3', 'act_2', 'act_1']);
    expect(below).not.toHaveProperty('next_cursor');
  });
});

/** What Chrome showed wrong once, and this fake document cannot show: each rule's text, read as CSS. */
describe('D-410 slice 4b — what the log\'s styles keep, which only a browser shows', () => {
  /** Every declaration a selector gets, across the rules naming it, media queries included (comments set aside). */
  const declarations = (css: string, selector: string): string[] =>
    [...css.replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
      .filter((rule) => rule[1]!.split(',').some((one) => one.trim() === selector))
      .map((rule) => rule[2]!.replace(/\s+/gu, ' ').trim());

  it('what it hides stays hidden, though the route\'s problem line is a flex row', () => {
    expect(declarations(AI_AUTOMATION_LOG_STYLES, '.automation-ai-log [hidden]')).toEqual(['display: none !important;']);
  });

  it('"Why" stays a list item on a phone, so it keeps its open-or-closed marker', () => {
    const rules = declarations(AI_AUTOMATION_LOG_STYLES, '.automation-ai-log-why > summary');
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).not.toMatch(/display: (?:inline-)?(?:flex|grid|block)/u);
    expect(rules.some((rule) => rule.includes('display: list-item') && rule.includes('min-height: 44px'))).toBe(true);
  });

  it('"Its case" keeps a space before its arrow: a flex row with a gap, the text\'s own space being dropped', () => {
    expect(declarations(AI_AUTOMATION_LOG_STYLES, '.automation-ai-log-case').join(' ')).toMatch(/display: inline-flex;.*gap: 4px;/u);
  });

  it('D-410 slice 10 — "Show its whole log" too, on one line, at the page\'s own link size; a 44px target on a phone', () => {
    const rules = declarations(AI_AUTOMATION_LOG_STYLES, '.automation-ai-log-counted > a');
    expect(rules[0]).toMatch(/display: inline-flex;.*gap: 4px;.*white-space: nowrap;/u);
    // Its size is the route's for every link, as "Its case" shows (`automation-ai-log-case`'s own is overruled there).
    expect(rules.join(' ')).not.toContain('font-size');
    // On a phone, a 44px target on a row of its own: inside the sentence it would open a gap between two of its lines.
    expect(rules.some((rule) => /display: flex;.*width: fit-content;.*min-height: 44px;/u.test(rule))).toBe(true);
  });
});

