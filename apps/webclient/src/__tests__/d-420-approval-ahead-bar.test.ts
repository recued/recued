/** D-420 §10 (Q2) — the bar on a contract's Recipes tab (`contracts/approval-ahead-bar.ts`): how many of its recipes would ask
 *  the owner before their first run, read again as switches move and as permissions change anywhere, and out of the way when
 *  there is nothing to decide. The question it opens, and the page around it, are checked in a real browser
 *  (`e2e/approval-ahead.spec.ts`). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcError, type ApprovalsAhead, type RunQuestion } from '@recued/contracts';

import { APPROVAL_AHEAD_BROADCAST_KINDS, mountApprovalAheadBar } from '../contracts/approval-ahead-bar.js';
import { CALLER_PREAPPROVAL_LIVE_REFRESH_MS } from '../contracts/caller-preapproval-panel.js';
import { WEBCLIENT_DEFAULT_SUBSCRIPTIONS } from '../realtime/subscriber.js';

interface FakeEl { tagName: string; textContent: string; hidden: boolean; children: FakeEl[]; type: string; tabIndex: number; click(): void }
const fakeDocument = () => {
  const doc = { activeElement: null as FakeEl | null, createElement: (tag: string): FakeEl => {
    const clicks: Array<() => void> = [];
    const el = { tagName: tag, textContent: '', hidden: false, children: [] as FakeEl[], type: '', tabIndex: 0,
      setAttribute() {}, append(...nodes: FakeEl[]) { el.children.push(...nodes); }, remove: vi.fn(), focus() { doc.activeElement = el; },
      addEventListener(_type: string, fn: () => void) { clicks.push(fn); }, click() { for (const fn of clicks) fn(); } };
    return el;
  } };
  return doc;
};

const question = (recipe_name: string): RunQuestion => ({ recipe_name, runs: 1, covers: [{ label: 'Change a car’s visit' }], still: [], ai: false,
  secrets: [], saves_files: 0, asked_by: { kind: 'ai_app', name: 'Anna' } });
const ahead = (...names: string[]): ApprovalsAhead => ({ name: 'Anna', recipes: names.map((name) => ({ recipe_id: name, question: question(name), review_id: 'r' })) });

const mount = (list: () => Promise<ApprovalsAhead>) => {
  const doc = fakeDocument();
  const listeners = new Set<(event: { holder: string }) => void>();
  const reads = vi.fn(list);
  const bar = mountApprovalAheadBar({ document: doc as unknown as Document, contractId: 'k-anna', callers: { list: reads, allow: vi.fn() },
    subscribe: ((_kind: string, listener: (event: { holder: string }) => void) => { listeners.add(listener); return () => listeners.delete(listener); }) as never });
  const root = bar.root as unknown as FakeEl;
  return { doc, bar, reads, root, words: root.children[0]!, button: root.children[1]!, listeners,
    changed: (holder: string) => { for (const listener of listeners) listener({ holder }); } };
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('D-420 §10 — what a contract’s recipes would ask before their first run', () => {
  it('is out of the way until something would ask, and says how many once a switch moves', async () => {
    let now = ahead();
    const m = mount(async () => now);
    expect(m.root.hidden).toBe(true);
    await m.bar.whenLoaded();
    expect(m.root.hidden).toBe(true);
    expect(m.reads).toHaveBeenCalledWith({ contract_id: 'k-anna' });
    now = ahead('Move a car');
    await m.bar.refresh();
    expect([m.root.hidden, m.words.textContent, m.button.textContent]).toEqual([false, '“Move a car” asks you the first time Anna runs it.', 'Decide now']);
    now = ahead('Move a car', 'Save a check');
    await m.bar.refresh();
    expect(m.words.textContent).toBe('2 recipes ask you the first time Anna runs them.');
    now = ahead();
    await m.bar.refresh();
    expect(m.root.hidden).toBe(true);
  });

  it('reads again when a permission changes anywhere, once for a burst; a trigger’s changes nothing here; gone, it stops', async () => {
    const m = mount(async () => ahead('Move a car'));
    await m.bar.whenLoaded();
    m.changed('trigger');
    await vi.advanceTimersByTimeAsync(CALLER_PREAPPROVAL_LIVE_REFRESH_MS * 2);
    expect(m.reads).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 9; i += 1) m.changed('caller');
    await vi.advanceTimersByTimeAsync(CALLER_PREAPPROVAL_LIVE_REFRESH_MS * 2);
    expect(m.reads).toHaveBeenCalledTimes(2);
    m.changed('caller');
    m.bar.dispose();
    await vi.advanceTimersByTimeAsync(CALLER_PREAPPROVAL_LIVE_REFRESH_MS * 2);
    await m.bar.refresh();
    expect(m.reads).toHaveBeenCalledTimes(2);
    expect(m.listeners.size).toBe(0);
  });

  it('⛔ an answer that comes late never replaces a newer one', async () => {
    const waiting: Array<(value: ApprovalsAhead) => void> = [];
    const m = mount(() => new Promise((resolve) => { waiting.push(resolve); }));
    const second = m.bar.refresh();
    waiting[1]!(ahead('Move a car', 'Save a check'));
    await second;
    waiting[0]!(ahead());
    await vi.advanceTimersByTimeAsync(0);
    expect(m.words.textContent).toBe('2 recipes ask you the first time Anna runs them.');
  });

  it.each(['unknown_method', 'not_configured', 'not_found'])('shows nothing where there is nothing to decide (%s)', async (code) => {
    const m = mount(async () => { throw new RpcError(code, `${code} from the server`); });
    await m.bar.whenLoaded();
    expect(m.root.hidden).toBe(true);
  });

  it('says when it could not read, without the method’s name, and tries again', async () => {
    let fails = true;
    const m = mount(async () => { if (fails) throw new RpcError('boom', 'collection.contract.approvalsAhead: The disk is full'); return ahead('Move a car'); });
    await m.bar.whenLoaded();
    expect([m.root.hidden, m.words.textContent, m.button.textContent]).toEqual([false, 'Recued could not read which recipes ask you first: The disk is full', 'Try again']);
    fails = false;
    m.button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect([m.words.textContent, m.button.textContent]).toEqual(['“Move a car” asks you the first time Anna runs it.', 'Decide now']);
  });

  it('⛔ the kinds it reads again on are ones the web client names (one it does not name never arrives)', () => {
    for (const kind of APPROVAL_AHEAD_BROADCAST_KINDS) expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain(kind);
  });
});
