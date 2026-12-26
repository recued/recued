/** D-410 slice 4a, part 2's last step — the selection that approves every ask of one kind at once (§15.5; ruling 14).
 *  Each ask is shown with what it would do (a reply whole), every one ticked to begin with; Approve sends only the
 *  ticked ones, Cancel nothing. The production dialog runs unchanged on a small document double with a body and a
 *  modal; the route test covers where it opens from and what the page does with its answer, the e2e test a browser. */
import { RpcError, type AiAutomationAsksApproveResult, type ServerPendingAsk } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  ASK_KIND_APPROVAL_TITLE, ASK_KIND_APPROVE_ATTR, ASK_KIND_CHOICE_ATTR, ASK_KIND_ERROR_ATTR, ASK_KIND_ITEM_ATTR,
  askKindApprovalErrorWords, askKindApprovedWords, openAskKindApproval,
} from '../approvals/ask-kind-approval.js';

type Listener = (event: { key?: string; preventDefault(): void; stopPropagation(): void }) => void;
class El {
  readonly tagName: string;
  children: El[] = [];
  parent: El | null = null;
  readonly attrs = new Map<string, string>();
  ownText = '';
  className = '';
  type = '';
  checked = false;
  disabled = false;
  hidden = false;
  open = false;
  readonly style = { cssText: '' };
  readonly listeners = new Map<string, Listener[]>();
  constructor(tag: string, private readonly doc: FakeDoc) { this.tagName = tag.toUpperCase(); }
  get textContent(): string { return this.ownText + this.children.map((child) => child.textContent).join(''); }
  set textContent(value: string | null) { this.ownText = value ?? ''; for (const child of this.children) child.parent = null; this.children = []; }
  appendChild(child: El): El { child.parent?.removeChild(child); child.parent = this; this.children.push(child); return child; }
  append(...nodes: El[]): void { for (const node of nodes) this.appendChild(node); }
  removeChild(child: El): El { this.children = this.children.filter((each) => each !== child); child.parent = null; return child; }
  remove(): void { this.parent?.removeChild(this); }
  get isConnected(): boolean {
    for (let node: El | null = this; node !== null; node = node.parent) if (node === this.doc.body) return true;
    return false;
  }
  setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  addEventListener(type: string, listener: Listener): void { this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]); }
  fire(type: string, key?: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ ...(key !== undefined ? { key } : {}), preventDefault() {}, stopPropagation() {} });
  }
  click(): void { if (!this.disabled) this.fire('click'); }
  focus(): void { this.doc.activeElement = this; }
  showModal(): void { this.open = true; }
  all(): El[] { return this.children.flatMap((child) => [child, ...child.all()]); }
  find(attr: string, value?: string): El[] {
    return this.all().filter((node) => node.attrs.has(attr) && (value === undefined || node.attrs.get(attr) === value));
  }
}
class FakeDoc {
  activeElement: El | null = null;
  readonly body: El = new El('body', this);
  createElement(tag: string): El { return new El(tag, this); }
}

const REPLY = 'Hello Ana,\n\nWe open 9 to 1 on Saturdays.\n\nSee you then!';
const KIND = { key: '["dsh_desk","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' };
const ask = (ask_id: string, over: Partial<ServerPendingAsk> = {}): ServerPendingAsk => ({
  ask_id, title: 'Approve: Reply to an email', text: `The ask ${ask_id} as its text says it.`,
  options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
  ai_automation: { case_id: `case-${ask_id}`, why: [], kind: KIND }, ...over,
}) as ServerPendingAsk;
const ASKS = [
  ask('a1', { details: [
    { label: 'Reply', value: REPLY, ai_written: true }, { label: 'To', value: 'ana@shop.example' }, { label: 'Thread', value: '“Quick question”' },
    // 2026-12-24 — what its card keeps under "The technical bits" is not listed here.
    { label: 'Its grid', value: 'Ask until learned, from Balanced', detail: true },
  ] }),
  ask('a2', { details: [{ label: 'To', value: 'bo@shop.example' }] }),
  ask('a3', { title: '  ' }),
];

const open = (asks: readonly ServerPendingAsk[] = ASKS, signal?: AbortSignal) => {
  const doc = new FakeDoc();
  const opener = doc.createElement('button');
  doc.body.appendChild(opener);
  opener.focus();
  let settle!: { resolve: (result: AiAutomationAsksApproveResult) => void; reject: (error: unknown) => void };
  const approve = vi.fn((ask_ids: readonly string[]) => {
    void ask_ids;
    return new Promise<AiAutomationAsksApproveResult>((resolve, reject) => { settle = { resolve, reject }; });
  });
  const result = openAskKindApproval(doc as unknown as Document, { kind: KIND, asks, approve, ...(signal ? { signal } : {}) });
  const dialog = doc.body.children.find((child) => child.tagName === 'DIALOG')!;
  const button = (): El => dialog.find(ASK_KIND_APPROVE_ATTR)[0]!;
  const cancel = (): El => dialog.all().find((node) => node.tagName === 'BUTTON' && node.textContent === 'Cancel')!;
  const box = (id: string): El => dialog.find(ASK_KIND_CHOICE_ATTR, id)[0]!;
  const tick = (id: string, checked: boolean): void => { box(id).checked = checked; box(id).fire('change'); };
  const status = (): El => dialog.all().find((node) => node.getAttribute('role') === 'status')!;
  const error = (): El => dialog.find(ASK_KIND_ERROR_ATTR)[0]!;
  return { doc, opener, dialog, result, approve, settle: () => settle, button, cancel, box, tick, status, error };
};
const flush = async (): Promise<void> => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

describe('D-410 slice 4a, part 2\'s last step — the selection of every ask of one kind (§15.5)', () => {
  it('opens as a modal that says the kind, then each ask with what it would do, every one ticked', () => {
    const t = open();
    expect(t.dialog.open).toBe(true);
    expect(t.dialog.getAttribute('aria-label')).toBe(ASK_KIND_APPROVAL_TITLE);
    expect(t.dialog.textContent).toContain(`${KIND.words}.`);
    expect(t.dialog.textContent).toContain('Untick one to leave it waiting on its card.');
    expect(t.dialog.find(ASK_KIND_ITEM_ATTR).map((item) => item.getAttribute(ASK_KIND_ITEM_ATTR))).toEqual(['a1', 'a2', 'a3']);
    for (const id of ['a1', 'a2', 'a3']) expect(t.box(id).checked, id).toBe(true);
    const [ana, bo, third] = t.dialog.find(ASK_KIND_ITEM_ATTR);
    // Ana's: whom it goes to and its thread name the box; the reply is shown whole, its line breaks kept.
    const label = ana!.children[0]!;
    expect(label.tagName).toBe('LABEL');
    expect(label.textContent).toBe('To: ana@shop.example · Thread: “Quick question”');
    const written = ana!.children[1]!;
    expect(written.textContent).toBe(`Reply${REPLY}`);
    expect(written.children[1]!.style.cssText).toContain('white-space:pre-wrap');
    // Bo's has no reply rows: only its own. The third has no rows and a blank title: its own words.
    expect(bo!.textContent).toBe('To: bo@shop.example');
    expect(third!.children[0]!.textContent).toBe('This ask');
    expect(third!.children[1]!.textContent).toBe('The ask a3 as its text says it.');
    expect(t.button().textContent).toBe('Approve 3');
    expect(t.status().hidden).toBe(true);
    expect(t.error().hidden).toBe(true);
  });

  it('says how many it approves as boxes are unticked, and approves none with every box unticked', () => {
    const t = open();
    t.tick('a2', false);
    expect(t.button().textContent).toBe('Approve 2');
    t.tick('a1', false);
    t.tick('a3', false);
    expect(t.button().textContent).toBe('Approve');
    expect(t.button().disabled).toBe(true);
    t.button().click();
    expect(t.approve).not.toHaveBeenCalled();
  });

  it('approves only the ticked asks; while it does nothing else can be pressed, and the answer closes it', async () => {
    const t = open();
    t.tick('a2', false);
    t.button().click();
    expect(t.approve.mock.calls).toEqual([[['a1', 'a3']]]);
    expect(t.status().hidden).toBe(false);
    expect(t.status().textContent).toBe('Approving 2…');
    expect([t.button().disabled, t.cancel().disabled, t.box('a1').disabled, t.box('a2').disabled]).toEqual([true, true, true, true]);
    // Escape and a second press do nothing while it is under way.
    t.dialog.fire('keydown', 'Escape');
    t.button().click();
    expect(t.approve).toHaveBeenCalledTimes(1);
    expect(t.dialog.isConnected).toBe(true);
    const answer = { approved: ['a1'], not_approved: ['a3'] };
    t.settle().resolve(answer);
    expect(await t.result).toEqual(answer);
    expect(t.dialog.isConnected).toBe(false);
    // Focus goes back to what opened it.
    expect(t.doc.activeElement).toBe(t.opener);
  });

  it('a refusal keeps it open, says why, and lets the owner try again or close it', async () => {
    const t = open();
    t.button().click();
    t.settle().reject(new RpcError('server_paused', 'The server is paused.', 409));
    await flush();
    expect(t.error().hidden).toBe(false);
    expect(t.error().getAttribute('role')).toBe('alert');
    expect(t.error().textContent).toBe(askKindApprovalErrorWords({ code: 'server_paused' }));
    expect([t.button().disabled, t.cancel().disabled, t.box('a1').disabled]).toEqual([false, false, false]);
    expect(t.status().hidden).toBe(true);
    // Tried again, the line clears until the answer.
    t.button().click();
    expect(t.error().hidden).toBe(true);
    t.settle().reject(new Error('socket closed'));
    await flush();
    expect(t.error().textContent).toBe('Recued could not approve them all. Close this to see what still waits.');
    t.cancel().click();
    expect(await t.result).toBeNull();
    expect(t.dialog.isConnected).toBe(false);
    expect(t.approve).toHaveBeenCalledTimes(2);
  });

  it('Cancel and Escape approve nothing; the page going away closes it', async () => {
    const cancelled = open();
    cancelled.cancel().click();
    expect(await cancelled.result).toBeNull();
    const escaped = open();
    escaped.dialog.fire('keydown', 'Escape');
    expect(await escaped.result).toBeNull();
    const page = new AbortController();
    const left = open(ASKS, page.signal);
    page.abort();
    expect(await left.result).toBeNull();
    expect(left.dialog.isConnected).toBe(false);
    for (const t of [cancelled, escaped, left]) expect(t.approve).not.toHaveBeenCalled();
  });

  it('shows at most fifty, the oldest, and says the rest wait for the next time', () => {
    const many = Array.from({ length: 52 }, (_, index) => ask(`a${String(index)}`));
    const t = open(many);
    expect(t.dialog.find(ASK_KIND_ITEM_ATTR)).toHaveLength(50);
    expect(t.dialog.find(ASK_KIND_ITEM_ATTR)[49]!.getAttribute(ASK_KIND_ITEM_ATTR)).toBe('a49');
    expect(t.dialog.textContent).toContain('The oldest 50 are here; the other 2 wait for the next time.');
    expect(t.button().textContent).toBe('Approve 50');
    expect(open().dialog.textContent).not.toContain('wait for the next time');
  });

  it('says what was approved in the owner\'s words, and what was answered or withdrawn first', () => {
    expect(askKindApprovedWords({ approved: ['a1', 'a2'], not_approved: [] }, KIND.words))
      .toBe('Approved 2 asks: Reply, in Routine cases, by Front desk.');
    expect(askKindApprovedWords({ approved: ['a1'], not_approved: ['a2'] }, KIND.words))
      .toBe('Approved 1 ask: Reply, in Routine cases, by Front desk. 1 was answered or withdrawn first.');
    expect(askKindApprovedWords({ approved: ['a1'], not_approved: ['a2', 'a3'] }, KIND.words))
      .toBe('Approved 1 ask: Reply, in Routine cases, by Front desk. 2 were answered or withdrawn first.');
    expect(askKindApprovedWords({ approved: [], not_approved: ['a2'] }, KIND.words)).toBe('None was approved: it was answered or withdrawn first.');
    expect(askKindApprovedWords({ approved: [], not_approved: ['a2', 'a3'] }, KIND.words))
      .toBe('None was approved: they were answered or withdrawn first.');
    expect(askKindApprovalErrorWords(new RpcError('conflict', 'x', 409)))
      .toBe('These are no longer all of one kind, so none was approved. Close this and look again.');
    expect(askKindApprovalErrorWords({ code: 'server_paused' }))
      .toBe('The server is paused. Resume it to approve these; you can still deny each one on its card.');
    expect(askKindApprovalErrorWords('boom')).toBe('Recued could not approve them all. Close this to see what still waits.');
  });
});
