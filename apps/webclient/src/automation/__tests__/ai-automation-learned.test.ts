/** D-410 slice 7, part 3 — what an AI automation has learned (`automation/ai-automation-learned.ts`), on its dish's page
 *  and on Contracts (§17.1; ruling 24): each rule with what it lets go, where it holds, until when, and the asks that
 *  taught it, each linking to its case; End rule asking once more, then ending it; read again a short while after a case
 *  changes, each rule still listed keeping its element (its opened asks, and the owner's place on it); an older server
 *  said so on the page and nothing on Contracts, where the panel stays hidden until it has a rule.
 *
 *  The fake DOM keeps focus as a browser does: an element hidden or off the page cannot hold it, and one removed takes
 *  the focus in it with it, so a rule ended under the owner's focus is seen to hand it on. */
import {
  RpcError,
  type AiAutomationLearnedEnd, type AiAutomationLearnedEndRequest, type AiAutomationLearnedList,
  type AiAutomationLearnedRequest, type AiAutomationLearnedRule, type AiAutomationLogEntry,
} from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { aiCaseItemLine } from '../../chat/ai-automation-case-bar.js';
import { classifyRpcError } from '../../shell/rpc-error-copy.js';
import {
  AI_AUTOMATION_LEARNED_AGAIN_ATTR, AI_AUTOMATION_LEARNED_AGAIN_MS, AI_AUTOMATION_LEARNED_ATTR,
  AI_AUTOMATION_LEARNED_CANCEL_ATTR, AI_AUTOMATION_LEARNED_CONFIRM_ATTR, AI_AUTOMATION_LEARNED_END_ATTR,
  AI_AUTOMATION_LEARNED_RULE_ATTR, AI_AUTOMATION_LEARNED_STYLES, AI_AUTOMATION_LEARNED_WORDS as W,
  aiAutomationLearnedMeta, mountAiAutomationLearnedPanel,
} from '../ai-automation-learned.js';

interface FakeEl {
  tag: string; className: string; hidden: boolean; tabIndex: number; type: string; href: string; id: string;
  attrs: Map<string, string>; children: FakeEl[]; parent: FakeEl | null; textContent: string;
  readonly firstElementChild: FakeEl | null; readonly nextElementSibling: FakeEl | null;
  setAttribute(name: string, value: string): void; getAttribute(name: string): string | null;
  removeAttribute(name: string): void; hasAttribute(name: string): boolean;
  append(...nodes: FakeEl[]): void; appendChild(node: FakeEl): FakeEl; insertBefore(node: FakeEl, ref: FakeEl | null): FakeEl;
  remove(): void; contains(other: FakeEl | null): boolean; focus(options?: unknown): void; click(): void;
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
      tag, className: '', hidden: false, tabIndex: 0, type: '', href: '', id: '', attrs: new Map(), children: [], parent: null,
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
      contains: (other) => other !== null && within(el, other),
      focus: () => { if (shown(el)) focused = el; },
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
const DAY = 86_400_000;
const ask = (n: number, extra: Partial<AiAutomationLogEntry> = {}): AiAutomationLogEntry => ({
  action_id: `act_${String(n)}`, tool_name: 'case.reply', turn_id: `turn-${String(n)}`, decision: 'ask', outcome: 'approved',
  decided_at: AT + n * 60_000, settled_at: AT + n * 60_000 + 1_000, case_id: 'case_1', chat_session_id: 'chat-1', ...extra,
});
/** A rule's key, made from its sender's name. */
const keyOf = (key: string): string => key.repeat(64).slice(0, 64);
const rule = (key: string, extra: Partial<AiAutomationLearnedRule> = {}): AiAutomationLearnedRule => ({
  automation_id: 'dsh_desk', key_hash: keyOf(key), what: `Replies to ${key}@shop.example`,
  where: 'Reply, in Routine cases', learned_at: AT, lapses_at: AT + 30 * DAY, rehearsal: true,
  taught_by: [ask(1), ask(2), ask(3)], ...extra,
});

const rig = (options: { all?: boolean; againMs?: number } = {}) => {
  const doc = fakeDocument();
  const reads: Array<{
    readonly request: AiAutomationLearnedRequest;
    resolve(value: AiAutomationLearnedList): void;
    reject(error: unknown): void;
  }> = [];
  const ends: Array<{
    readonly request: AiAutomationLearnedEndRequest;
    resolve(value: AiAutomationLearnedEnd): void;
    reject(error: unknown): void;
  }> = [];
  const onEnded = vi.fn();
  const panel = mountAiAutomationLearnedPanel({
    document: doc as unknown as Document,
    ...(options.all === true
      ? { automationHref: (id: string) => `#automation/dishes/${id}`, hideWhenEmpty: true, headingLevel: 2 as const }
      : { automation_id: 'dsh_desk' }),
    read: (request) => new Promise((resolve, reject) => { reads.push({ request, resolve, reject }); }),
    end: (request) => new Promise((resolve, reject) => { ends.push({ request, resolve, reject }); }),
    onEnded,
    ...(options.againMs !== undefined ? { againMs: options.againMs } : {}),
  });
  const host = panel.host as unknown as FakeEl;
  doc.body.appendChild(host);
  const find = (test: (el: FakeEl) => boolean): FakeEl | undefined => all(host).find(test);
  const rules = (): FakeEl[] => all(host).filter((el) => el.hasAttribute(AI_AUTOMATION_LEARNED_RULE_ATTR) && doc.shown(el));
  const ruleEl = (key: string): FakeEl => all(host).find((el) => el.getAttribute(AI_AUTOMATION_LEARNED_RULE_ATTR)?.endsWith(`:${keyOf(key)}`))!;
  const within = (el: FakeEl, attr: string): FakeEl => all(el).find((each) => each.hasAttribute(attr))!;
  /** What the owner can read of a rule: each line shown, in order. */
  const readOf = (el: FakeEl): string[] => el.children.filter(doc.shown).map((child) => child.textContent).filter((text) => text !== '');
  const status = (): string => {
    const line = find((el) => el.getAttribute('role') === 'status')!;
    return doc.shown(line) ? line.textContent : '';
  };
  const alert = (): string => {
    const box = find((el) => el.getAttribute('role') === 'alert' && el.className === 'ai-learned-problem')!;
    return doc.shown(box) ? box.children[0]!.textContent : '';
  };
  const heading = (): FakeEl => find((el) => el.tag === 'h2' || el.tag === 'h3')!;
  return { doc, panel, host, reads, ends, onEnded, rules, ruleEl, within, readOf, status, alert, heading, find };
};

afterEach(() => { vi.useRealTimers(); });

describe('D-410 slice 7, part 3 — what an AI automation has learned, on its page and on Contracts (§17.1; ruling 24)', () => {
  it('on its page: reads its own rules, each saying what it lets go, where, until when, and the asks that taught it', async () => {
    const h = rig();
    expect(h.host.getAttribute(AI_AUTOMATION_LEARNED_ATTR)).toBe('dsh_desk');
    expect(h.heading()).toMatchObject({ tag: 'h3', textContent: W.heading });
    expect(h.status()).toBe(W.reading);
    expect(h.reads.map((read) => read.request)).toEqual([{ automation_id: 'dsh_desk' }]);
    h.reads[0]!.resolve({ rules: [rule('ana'), rule('bo', { rehearsal: undefined, taught_by: [ask(4)] })] });
    await settle();
    expect(h.status()).toBe('');
    expect(h.rules()).toHaveLength(2);
    const ana = h.ruleEl('ana');
    expect(h.readOf(ana)).toEqual([
      'Replies to ana@shop.example',
      aiAutomationLearnedMeta(rule('ana')),
      W.rehearsal,
      `${W.taught(3)}${[1, 2, 3].map((n) => { const line = aiCaseItemLine(ask(n)); return `${line.what}${line.rest}${W.itsCase} →`; }).join('')}`,
      W.end,
    ]);
    expect(aiAutomationLearnedMeta(rule('ana'))).toMatch(/^Reply, in Routine cases · learned .+ · lapses .+$/u);
    // Each ask that taught it links to its case's Chat, saying which ask it is.
    const links = all(ana).filter((el) => el.tag === 'a');
    expect(links.map((link) => link.href)).toEqual(['#chat/session/chat-1', '#chat/session/chat-1', '#chat/session/chat-1']);
    expect(links[0]!.getAttribute('aria-label')).toBe(`${W.itsCase}: ${aiCaseItemLine(ask(1)).what}${aiCaseItemLine(ask(1)).rest}`);
    // A rule out of rehearsal says nothing of Auto; one taught by a single ask says so.
    expect(h.readOf(h.ruleEl('bo'))).not.toContain(W.rehearsal);
    expect(h.readOf(h.ruleEl('bo'))[2]).toMatch(new RegExp(`^${W.taught(1)}`, 'u'));
    // Its End rule names the rule it ends.
    expect(h.within(ana, AI_AUTOMATION_LEARNED_END_ATTR).getAttribute('aria-label'))
      .toBe(`${W.end}: Replies to ana@shop.example (Reply, in Routine cases)`);
  });

  it('the asks that taught it each say which case they were about, and a case renamed since says its new name', async () => {
    const h = rig();
    const about = (): string[] => all(h.ruleEl('ana')).filter((el) => el.className === 'ai-learned-ask-about' && h.doc.shown(el))
      .map((el) => el.textContent);
    const named = (first: string) => rule('ana', { taught_by: [ask(1, { case_name: first }), ask(2, { case_name: 'Opening hours' }), ask(3)] });
    h.reads[0]!.resolve({ rules: [named('Do you ship to Ireland?')] });
    await settle();
    expect(about()).toEqual(['About “Do you ship to Ireland?”', 'About “Opening hours”']);
    expect(all(h.ruleEl('ana')).filter((el) => el.tag === 'a').map((link) => link.getAttribute('aria-label'))[0])
      .toBe(`${W.itsCase}: ${aiCaseItemLine(ask(1)).what}${aiCaseItemLine(ask(1)).rest} · About “Do you ship to Ireland?”`);
    h.panel.refresh();
    h.reads[1]!.resolve({ rules: [named('Ana, shipping')] });
    await settle();
    expect(about()).toEqual(['About “Ana, shipping”', 'About “Opening hours”']);
  });

  it('on its page with none: says how a rule is learned; asks deleted with their cases are said to be', async () => {
    const h = rig();
    h.reads[0]!.resolve({ rules: [] });
    await settle();
    expect(h.status()).toBe(W.none);
    expect(h.host.hidden).toBe(false);
    h.panel.refresh();
    h.reads[1]!.resolve({ rules: [rule('ana', { taught_by: [] })] });
    await settle();
    expect(h.status()).toBe('');
    expect(h.readOf(h.ruleEl('ana'))).toContain(W.taughtGone);
  });

  it('End rule asks once more, saying what ending does; Cancel keeps it and puts the owner back on End rule', async () => {
    const h = rig();
    h.reads[0]!.resolve({ rules: [rule('ana')] });
    await settle();
    const ana = h.ruleEl('ana');
    const end = h.within(ana, AI_AUTOMATION_LEARNED_END_ATTR);
    end.click();
    const endIt = h.within(ana, AI_AUTOMATION_LEARNED_CONFIRM_ATTR);
    expect(h.readOf(ana)).toContain(`${W.confirm}${W.endIt}${W.cancel}`);
    expect(h.doc.shown(end)).toBe(false);
    expect(h.doc.activeElement).toBe(endIt);
    // End it is described by what ending does.
    const describedBy = endIt.getAttribute('aria-describedby');
    expect(all(ana).find((el) => el.id === describedBy)?.textContent).toBe(W.confirm);
    h.within(ana, AI_AUTOMATION_LEARNED_CANCEL_ATTR).click();
    expect(h.ends).toHaveLength(0);
    expect(h.doc.shown(end)).toBe(true);
    expect(h.doc.activeElement).toBe(end);
  });

  it('End it ends that rule: it goes at once, the owner moves on to the next rule, and the list is read again', async () => {
    const h = rig();
    h.reads[0]!.resolve({ rules: [rule('ana'), rule('bo'), rule('cy')] });
    await settle();
    const bo = h.ruleEl('bo');
    h.within(bo, AI_AUTOMATION_LEARNED_END_ATTR).click();
    const endIt = h.within(bo, AI_AUTOMATION_LEARNED_CONFIRM_ATTR);
    endIt.click();
    expect(h.ends.map((end) => end.request)).toEqual([{ automation_id: 'dsh_desk', key_hash: keyOf('bo') }]);
    // While it is ended: End it says so, and no other End rule starts another.
    expect(endIt.textContent).toBe(W.ending);
    expect(endIt.getAttribute('aria-busy')).toBe('true');
    h.within(h.ruleEl('ana'), AI_AUTOMATION_LEARNED_END_ATTR).click();
    expect(h.doc.shown(h.within(h.ruleEl('ana'), AI_AUTOMATION_LEARNED_CONFIRM_ATTR))).toBe(false);
    expect(h.panel.hasInFlightWork()).toBe(true);
    // The owner waits on End it.
    endIt.focus();
    h.ends[0]!.resolve({ ended: true });
    await settle();
    expect(h.panel.hasInFlightWork()).toBe(false);
    expect(h.rules().map((el) => el.getAttribute(AI_AUTOMATION_LEARNED_RULE_ATTR))).toEqual([
      `dsh_desk:${keyOf('ana')}`, `dsh_desk:${keyOf('cy')}`,
    ]);
    expect(h.doc.activeElement).toBe(h.within(h.ruleEl('cy'), AI_AUTOMATION_LEARNED_END_ATTR));
    expect(h.onEnded).toHaveBeenCalledTimes(1);
    expect(h.reads).toHaveLength(2);
    // The last rule ended: the owner is put on the heading, never the page's top.
    h.reads[1]!.resolve({ rules: [rule('cy')] });
    await settle();
    h.within(h.ruleEl('cy'), AI_AUTOMATION_LEARNED_END_ATTR).click();
    h.within(h.ruleEl('cy'), AI_AUTOMATION_LEARNED_CONFIRM_ATTR).click();
    // Ended or lapsed already, it is no rule either way: it goes too.
    h.ends[1]!.resolve({ ended: false });
    await settle();
    expect(h.rules()).toHaveLength(0);
    expect(h.doc.activeElement).toBe(h.heading());
    expect(h.status()).toBe(W.none);
  });

  it('an End rule that failed keeps the rule, says why, and leaves the owner on End it to try again', async () => {
    const h = rig();
    h.reads[0]!.resolve({ rules: [rule('ana')] });
    await settle();
    const ana = h.ruleEl('ana');
    h.within(ana, AI_AUTOMATION_LEARNED_END_ATTR).click();
    const endIt = h.within(ana, AI_AUTOMATION_LEARNED_CONFIRM_ATTR);
    endIt.click();
    const failure = new RpcError('internal', 'The rule could not be ended.');
    h.ends[0]!.reject(failure);
    await settle();
    expect(h.onEnded).not.toHaveBeenCalled();
    expect(h.rules()).toHaveLength(1);
    expect(h.readOf(ana)).toContain(`${W.endFailed}: ${classifyRpcError(failure).copy}`);
    expect(h.doc.activeElement).toBe(endIt);
    expect(endIt.textContent).toBe(W.endIt);
    endIt.click();
    h.ends[1]!.resolve({ ended: true });
    await settle();
    expect(h.rules()).toHaveLength(0);
  });

  it('read again a short while after a case changes: each rule still listed keeps its element, and new ones go in order', async () => {
    vi.useFakeTimers();
    const h = rig({ againMs: AI_AUTOMATION_LEARNED_AGAIN_MS });
    h.reads[0]!.resolve({ rules: [rule('bo')] });
    await settle();
    const bo = h.ruleEl('bo');
    h.within(bo, AI_AUTOMATION_LEARNED_END_ATTR).focus();
    // A burst of changes is one read.
    h.panel.changed();
    h.panel.changed();
    expect(h.reads).toHaveLength(1);
    vi.advanceTimersByTime(AI_AUTOMATION_LEARNED_AGAIN_MS);
    expect(h.reads).toHaveLength(2);
    h.reads[1]!.resolve({ rules: [rule('ana'), rule('bo')] });
    await settle();
    expect(h.ruleEl('bo')).toBe(bo);
    expect(h.doc.activeElement).toBe(h.within(bo, AI_AUTOMATION_LEARNED_END_ATTR));
    expect(h.rules()[0]).toBe(h.ruleEl('ana'));
  });

  it('a read that failed says so, with Try again; an older server is said to need an update and is asked no more', async () => {
    const h = rig();
    const failure = new RpcError('internal', 'Could not read.');
    h.reads[0]!.reject(failure);
    await settle();
    expect(h.alert()).toBe(`${W.failed}: ${classifyRpcError(failure).copy}`);
    const again = h.find((el) => el.hasAttribute(AI_AUTOMATION_LEARNED_AGAIN_ATTR))!;
    again.click();
    h.reads[1]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.learned.list'));
    await settle();
    expect(h.status()).toBe(W.unavailable);
    expect(h.alert()).toBe('');
    h.panel.refresh();
    h.panel.changed();
    expect(h.reads).toHaveLength(2);
  });

  it('on Contracts: every automation\'s rules, each linking its automation\'s page; hidden while it has none', async () => {
    const h = rig({ all: true });
    expect(h.host.getAttribute(AI_AUTOMATION_LEARNED_ATTR)).toBe('');
    expect(h.heading()).toMatchObject({ tag: 'h2', textContent: W.headingAll });
    expect(h.reads.map((read) => read.request)).toEqual([{}]);
    expect(h.host.hidden).toBe(true);
    h.reads[0]!.resolve({ rules: [] });
    await settle();
    expect(h.host.hidden).toBe(true);
    h.panel.refresh();
    h.reads[1]!.resolve({ rules: [
      rule('ana', { automation_name: 'Front desk' }),
      rule('bo', { automation_id: 'dsh_sales' }),
    ] });
    await settle();
    expect(h.host.hidden).toBe(false);
    const named = (key: string) => all(h.ruleEl(key)).find((el) => el.className === 'ai-learned-automation-link')!;
    expect(named('ana')).toMatchObject({ textContent: 'Front desk', href: '#automation/dishes/dsh_desk' });
    // One with no name readable is named by what it is.
    expect(named('bo')).toMatchObject({ textContent: 'An AI automation', href: '#automation/dishes/dsh_sales' });
    h.within(h.ruleEl('bo'), AI_AUTOMATION_LEARNED_END_ATTR).click();
    h.within(h.ruleEl('bo'), AI_AUTOMATION_LEARNED_CONFIRM_ATTR).click();
    expect(h.ends.map((end) => end.request)).toEqual([{ automation_id: 'dsh_sales', key_hash: keyOf('bo') }]);
  });

  it('on Contracts, a read that failed shows, and an older server leaves it hidden; an answer without its list lists nothing', async () => {
    const h = rig({ all: true });
    h.reads[0]!.reject(new RpcError('internal', 'Could not read.'));
    await settle();
    expect(h.host.hidden).toBe(false);
    h.find((el) => el.hasAttribute(AI_AUTOMATION_LEARNED_AGAIN_ATTR))!.click();
    h.reads[1]!.resolve({} as AiAutomationLearnedList);
    await settle();
    expect(h.host.hidden).toBe(true);
    const older = rig({ all: true });
    older.reads[0]!.reject(new RpcError('unknown_method', 'Unknown rpc method: ai_automation.learned.list'));
    await settle();
    expect(older.host.hidden).toBe(true);
  });

  it('disposed, it reads nothing more and leaves the page', async () => {
    vi.useFakeTimers();
    const h = rig({ againMs: 10 });
    h.reads[0]!.resolve({ rules: [rule('ana')] });
    await settle();
    h.panel.changed();
    h.panel.dispose();
    vi.advanceTimersByTime(100);
    expect(h.reads).toHaveLength(1);
    expect(h.host.parent).toBeNull();
  });

  it('keeps its own styles: hidden stays hidden, and its controls reach 44px on a phone', () => {
    expect(AI_AUTOMATION_LEARNED_STYLES).toContain('.ai-learned[hidden], .ai-learned [hidden] { display: none !important; }');
    expect(AI_AUTOMATION_LEARNED_STYLES).toMatch(/@media \(max-width: 640px\)[\s\S]*\.ai-learned-button \{ min-height: 44px; \}/u);
  });
});
