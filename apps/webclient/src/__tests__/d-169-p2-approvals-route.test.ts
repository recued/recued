/** D-169 P2 — top-level Approvals route acceptance.
 *
 *  `bootstrapApprovalsRoute` promotes the D-158 ask surface out of a
 *  Settings section into a first-class `#approvals` route. The panel
 *  itself (`asks-panel.ts`) already has its own unit tests
 *  (`d-169-slice-3b-asks-panel.test.ts`); THIS file covers the ROUTE
 *  shell: the chrome (heading + sibling-route nav), marker-guarded
 *  one-shot style injection, that it re-hosts the SAME placement-agnostic
 *  asks mount (seed load + the shared approval card + submit + live
 *  subscription all reach the panel), the document seam, and dispose.
 *
 *  The panel renders real `HTMLElement` cards with click handlers and
 *  rebuilds via `clearChildren` (`while (firstChild) removeChild`), so —
 *  like the panel's own test — this uses an interactive fake document,
 *  extended (like the reception-bootstrap test) with a `head` that tracks
 *  injected `<style>` tags. The webclient ships no jsdom in vitest. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetServerPauseSignal, noteServerPaused } from '../shell/server-pause-signal.js';

import {
  bootstrapApprovalsRoute,
  APPROVALS_ROUTE_ASK_KIND_ATTR,
  APPROVALS_ROUTE_ASK_KIND_REVIEW_ATTR,
  APPROVALS_ROUTE_CASE_TAKEN_ATTR,
  APPROVALS_ROUTE_CLOSED_ATTR,
  APPROVALS_ROUTE_CLOSED_DISMISS_ATTR,
  APPROVALS_ROUTE_KIND_APPROVED_ATTR,
  APPROVALS_ROUTE_HEADING_ATTR,
  APPROVALS_ROUTE_HOST_ATTR,
  APPROVALS_ROUTE_LIST_ATTR,
  APPROVALS_ROUTE_LIST_HEADING_ATTR,
  APPROVALS_ROUTE_FOCUS_ATTR,
  APPROVALS_ROUTE_EMPTY_ATTR,
  APPROVALS_ROUTE_ERROR_ATTR,
  APPROVALS_ROUTE_PLAN_RESOLUTION_ATTR,
  APPROVALS_ROUTE_PLAN_RESOLUTION_ANNOUNCER_ATTR,
  APPROVALS_ROUTE_PLAN_RESOLUTION_DISMISS_ATTR,
  APPROVALS_ROUTE_PLAN_RESOLUTION_LINK_ATTR,
  APPROVALS_ROUTE_REFRESH_ATTR,
  APPROVALS_ROUTE_SUMMARY_ATTR,
  APPROVALS_ROUTE_STYLES,
  APPROVALS_ROUTE_STYLES_MARKER,
  type ApprovalChangedSubscriber,
  type ApprovalListCaller,
  type ApprovalResolveCaller,
  type ApprovalsPairListCaller,
  type ApprovalsRecipeNamesCaller,
  type ApprovalSubscribeCaller,
} from '../approvals/bootstrap-approvals-route.js';
import {
  PERSON_WAIT_ATTR, PERSON_WAIT_CANCEL_ATTR, PERSON_WAIT_CONFIRM_ATTR, PERSON_WAIT_KEEP_ATTR, PERSON_WAITS_ATTR,
  PERSON_WAITS_NOTE_ATTR, PERSON_WAIT_UNREAD_ATTR, PERSON_WAIT_REMIND_ATTR, PERSON_WAIT_CHAT_ATTR, type PersonWaitsCallers,
} from '../approvals/person-waits-section.js';
import type { WebclientReconnectSubscriber } from '../realtime/connection-status.js';
import {
  ASK_CARD_ATTR,
  ASK_CARD_AGE_ATTR,
  ASK_CARD_GOES_ATTR,
  ASK_CARD_CASE_ATTR,
  ASK_CARD_GOAL_ATTR,
  ASK_CARD_HELD_CALL_ATTR,
  ASK_CARD_CASE_HELD_ATTR,
  ASK_CARD_CHAT_LINK_ATTR,
  ASK_CARD_ERROR_ATTR,
  ASK_CARD_GRANT_ATTR,
  ASK_CARD_OPTION_ATTR,
  ASK_CARD_TAKE_OVER_ATTR,
  ASK_CARD_RECORD_LINK_ATTR,
  ASK_CARD_SHOW_HIDDEN_ATTR,
  ASK_CARD_SUMMARY_ATTR,
  ASK_CARD_TYPED_FROM_ATTR,
  ASK_CARD_WHY_ATTR,
  APPROVAL_CARD_ACTION_ATTR,
  APPROVAL_CARD_ATTR,
  APPROVAL_CARD_CAUTION_ATTR,
  APPROVAL_CARD_ERROR_ATTR,
  APPROVAL_CARD_LINK_ATTR,
  APPROVAL_CARD_STYLES,
  CHAT_PLAN_CARD_ATTR,
  CHAT_PLAN_CARD_ACTION_ATTR,
  CHAT_PLAN_CARD_CHAT_LINK_ATTR,
  CHAT_PLAN_CARD_ERROR_ATTR,
  CHAT_PLAN_CARD_RETRY_NOTICE_ATTR,
  CHAT_PLAN_CARD_UNAVAILABLE_NOTICE_ATTR,
} from '@recued/ui-shared/approval-card';
import { ASKS_PANEL_STYLES } from '../approvals/asks-panel.js';
import { APPROVALS_ROUTE_CHROME_STYLES } from '../approvals/decisions-workspace-styles.js';
import type { AsksListCaller, AsksSubmitAnswerCaller } from '../approvals/asks-panel.js';
import type { AskHiddenValuesCaller } from '../approvals/hidden-values.js';
import type {
  PendingChatPlan,
  PendingChatPlanResolution,
} from '../approvals/pending-chat-plans-store.js';
import { PRIMITIVE_STYLES } from '@recued/ui-shared/primitives';
import type {
  AiAutomationAsksApproveResult, AiAutomationTakeOverResult, ServerPendingApproval, ServerPendingAsk,
} from '@recued/contracts';
import type { openAskKindApproval } from '../approvals/ask-kind-approval.js';
import { HIDDEN_SECRET_VALUE, RpcError } from '@recued/contracts';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';

// ════════════════════════════════════════════════════════════════
// Interactive fake DOM (asks-panel pattern) + a head that tracks
// injected <style> tags (reception-bootstrap pattern).
// ════════════════════════════════════════════════════════════════

interface FakeEl {
  tagName: string;
  className: string;
  innerHTML: string;
  textContent: string;
  type: string;
  disabled: boolean;
  hidden: boolean;
  focused: boolean;
  attrs: Map<string, string>;
  children: FakeEl[];
  listeners: Map<string, Array<(event?: unknown) => void>>;
  readonly firstChild: FakeEl | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  removeAttribute(k: string): void;
  appendChild(c: FakeEl): FakeEl;
  append(...children: FakeEl[]): void;
  removeChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: (event?: unknown) => void): void;
  removeEventListener(type: string, fn: () => void): void;
  focus(): void;
  click(event?: unknown): void;
}

interface FakeDoc {
  styleElements: FakeEl[];
  activeElement: FakeEl | null;
  head: { querySelector(sel: string): FakeEl | null; appendChild(el: FakeEl): FakeEl };
  createElement(tag: string): FakeEl;
}

const makeFakeEl = (tag: string, onFocus?: (el: FakeEl) => void): FakeEl => {
  let html = '', text = '';
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    className: '',
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; text = ''; },
    // Model text inside labelled markup without dropping the semantic assertions.
    get textContent() {
      return html ? html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g,
        (_match, entity: 'amp' | 'lt' | 'gt' | 'quot' | '#39') => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]) : text;
    },
    set textContent(value) { text = value; html = ''; },
    type: '',
    disabled: false,
    hidden: false,
    focused: false,
    attrs: new Map(),
    children: [],
    listeners: new Map(),
    get firstChild() {
      return el.children[0] ?? null;
    },
    setAttribute(k, v) {
      el.attrs.set(k, v);
    },
    getAttribute(k) {
      return el.attrs.get(k) ?? null;
    },
    removeAttribute(k) {
      el.attrs.delete(k);
    },
    appendChild(c) {
      el.children.push(c);
      return c;
    },
    append(...children) { for (const child of children) el.appendChild(child); },
    removeChild(c) {
      const i = el.children.indexOf(c);
      if (i >= 0) el.children.splice(i, 1);
      return c;
    },
    addEventListener(type, fn) {
      const list = el.listeners.get(type) ?? [];
      list.push(fn);
      el.listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = el.listeners.get(type) ?? [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    focus() {
      el.focused = true;
      onFocus?.(el);
    },
    click(event) {
      if (el.disabled) return;
      for (const fn of el.listeners.get('click') ?? []) fn(event);
    },
  };
  return el;
};

const makeFakeDocument = (): FakeDoc => {
  const styleElements: FakeEl[] = [];
  // The route's selector is `style[<attr-name>]`. Parse it minimally.
  const matchSelector = (sel: string): { tag: string; attr: string } | null => {
    const m = sel.match(/^([\w-]+)\[([\w-]+)\]$/);
    return m === null ? null : { tag: m[1]!.toUpperCase(), attr: m[2]! };
  };
  const doc: FakeDoc = {
    styleElements,
    activeElement: null,
    head: {
      querySelector(sel) {
        const parsed = matchSelector(sel);
        if (parsed === null) return null;
        return (
          styleElements.find(
            (s) => s.tagName === parsed.tag && s.attrs.has(parsed.attr),
          ) ?? null
        );
      },
      appendChild(el) {
        styleElements.push(el);
        return el;
      },
    },
    createElement: (tag) => makeFakeEl(tag, (el) => {
      if (doc.activeElement !== null) doc.activeElement.focused = false;
      doc.activeElement = el;
    }),
  };
  return doc;
};

const collectByAttr = (root: FakeEl, attr: string, out: FakeEl[] = []): FakeEl[] => {
  if (root.attrs.has(attr)) out.push(root);
  for (const c of root.children) collectByAttr(c, attr, out);
  return out;
};
const firstByAttr = (root: FakeEl, attr: string): FakeEl | undefined =>
  collectByAttr(root, attr)[0];
const optionButton = (root: FakeEl, optionId: string): FakeEl | undefined =>
  collectByAttr(root, ASK_CARD_OPTION_ATTR).find(
    (b) => b.getAttribute(ASK_CARD_OPTION_ATTR) === optionId,
  );
const approvalAction = (root: FakeEl, decision: string): FakeEl | undefined =>
  collectByAttr(root, APPROVAL_CARD_ACTION_ATTR).find(
    (b) => b.getAttribute(APPROVAL_CARD_ACTION_ATTR) === decision,
  );

// ════════════════════════════════════════════════════════════════
// Fake broadcast subscriber + ask factory
// ════════════════════════════════════════════════════════════════

const makeFakeSubscriber = () => {
  const byKind = new Map<string, Set<(e: unknown) => void>>();
  let unsubCount = 0;
  const on = (kind: string, listener: (e: unknown) => void): (() => void) => {
    const set = byKind.get(kind) ?? new Set();
    set.add(listener);
    byKind.set(kind, set);
    return () => {
      unsubCount += 1;
      set.delete(listener);
    };
  };
  return {
    on: on as unknown as BroadcastSubscriber['on'],
    fire: (kind: string, event: unknown = {}): void => {
      for (const fn of [...(byKind.get(kind) ?? [])]) fn(event);
    },
    count: (kind: string): number => byKind.get(kind)?.size ?? 0,
    unsubCount: (): number => unsubCount,
  };
};

const makeFakeApprovalChanged = () => {
  const listeners = new Set<(e: { seq: number; pending_count: number }) => void>();
  let unsubCount = 0;
  const on: ApprovalChangedSubscriber = (listener) => {
    listeners.add(listener);
    return () => {
      unsubCount += 1;
      listeners.delete(listener);
    };
  };
  return {
    on,
    fire: (seq: number, pending_count = 0): void => {
      for (const listener of [...listeners]) listener({ seq, pending_count });
    },
    count: (): number => listeners.size,
    unsubCount: (): number => unsubCount,
  };
};

const makeFakeReconnect = () => {
  const listeners = new Set<() => void>();
  return {
    subscribe: ((listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }) as WebclientReconnectSubscriber,
    fire: (): void => {
      for (const l of [...listeners]) l();
    },
    listenerCount: (): number => listeners.size,
  };
};

const ask = (id: string, over: Partial<ServerPendingAsk> = {}): ServerPendingAsk => ({
  ask_id: id,
  title: `Approval ${id}`,
  text: `Approve ${id}?`,
  options: [
    { id: 'yes', label: 'Yes' },
    { id: 'no', label: 'No' },
  ],
  created_at: 1_000,
  ...over,
});

const approval = (
  id: string,
  over: Partial<ServerPendingApproval> = {},
): ServerPendingApproval => ({
  approval_id: id,
  recipe_id: `recipe-${id}`,
  step_id: `step-${id}`,
  ingredient_slug: 'mail-send',
  risk_tier: 'write',
  description: `Send follow-up ${id}`,
  resolved_input: { to: `${id}@example.com`, subject: 'Follow up' },
  created_at: 1_700_000_000_000,
  timeout_at: 1_700_000_300_000,
  initiator_instance: 'laptop',
  ...over,
});

const tick = async (n = 6): Promise<void> => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

const mountFor = (
  opts: {
    runApprovalList?: ApprovalListCaller;
    runApprovalResolve?: ApprovalResolveCaller;
    runApprovalSubscribe?: ApprovalSubscribeCaller;
    runList?: AsksListCaller;
    runSubmitAnswer?: AsksSubmitAnswerCaller;
    recipeNamesCaller?: ApprovalsRecipeNamesCaller;
    pairListCaller?: ApprovalsPairListCaller;
    chatPlans?: {
      list(): ReadonlyArray<PendingChatPlan>;
      subscribe(listener: () => void): () => void;
    };
    runChatPlanResolve?: (args: {
      plan_id: string;
      decision: 'approve' | 'reject';
    }) => Promise<unknown>;
    runTakeOverCase?: (args: { case_id: string }) => Promise<AiAutomationTakeOverResult>;
    runAskHiddenValues?: AskHiddenValuesCaller;
    runApproveAsksOfKind?: (args: { ask_ids: readonly string[] }) => Promise<AiAutomationAsksApproveResult>;
    openAskKindApproval?: typeof openAskKindApproval;
    personWaits?: PersonWaitsCallers;
    withApprovalChanged?: boolean;
    withSubscriber?: boolean;
    reconnect?: ReturnType<typeof makeFakeReconnect>;
    initialFocusId?: string;
    initialDecisionKind?: 'gate' | 'ask' | 'plan';
    initialDecisionQuery?: string;
    searchReturnHash?: string;
    doc?: FakeDoc;
  } = {},
) => {
  const doc = opts.doc ?? makeFakeDocument();
  const root = doc.createElement('div');
  const runApprovalList =
    opts.runApprovalList ?? vi.fn(async () => ({ approvals: [approval('ap-1')] }));
  const runApprovalResolve =
    opts.runApprovalResolve
    ?? vi.fn(async (args) => ({
      approval_id: args.approval_id,
      accepted: true,
    }));
  const runApprovalSubscribe =
    opts.runApprovalSubscribe
    ?? vi.fn(async () => ({ approvals: [approval('ap-1')], seq: 1 }));
  const approvalChanged =
    opts.withApprovalChanged === false ? undefined : makeFakeApprovalChanged();
  const runList = opts.runList ?? vi.fn(async () => ({ asks: [ask('a1'), ask('a2')] }));
  const runSubmitAnswer =
    opts.runSubmitAnswer ?? vi.fn(async () => ({ ok: true as const }));
  const sub = opts.withSubscriber === false ? undefined : makeFakeSubscriber();
  const route = bootstrapApprovalsRoute({
    root: root as unknown as HTMLElement,
    document: doc as unknown as Document,
    runApprovalList,
    runApprovalResolve,
    runApprovalSubscribe,
    ...(approvalChanged ? { onApprovalChanged: approvalChanged.on } : {}),
    runList,
    runSubmitAnswer,
    ...(sub ? { subscribe: sub.on } : {}),
    ...(opts.reconnect ? { reconnect: opts.reconnect.subscribe } : {}),
    ...(opts.recipeNamesCaller ? { recipeNamesCaller: opts.recipeNamesCaller } : {}),
    ...(opts.pairListCaller ? { pairListCaller: opts.pairListCaller } : {}),
    ...(opts.chatPlans ? { chatPlans: opts.chatPlans } : {}),
    ...(opts.runChatPlanResolve
      ? { runChatPlanResolve: opts.runChatPlanResolve }
      : {}),
    ...(opts.runTakeOverCase ? { runTakeOverCase: opts.runTakeOverCase } : {}),
    ...(opts.runAskHiddenValues ? { runAskHiddenValues: opts.runAskHiddenValues } : {}),
    ...(opts.runApproveAsksOfKind ? { runApproveAsksOfKind: opts.runApproveAsksOfKind } : {}),
    ...(opts.openAskKindApproval ? { openAskKindApproval: opts.openAskKindApproval } : {}),
    ...(opts.personWaits ? { personWaits: opts.personWaits } : {}),
    ...(opts.initialFocusId !== undefined
      ? { initialFocusId: opts.initialFocusId }
      : {}),
    ...(opts.initialDecisionKind ? { initialDecisionKind: opts.initialDecisionKind } : {}),
    ...(opts.initialDecisionQuery !== undefined ? { initialDecisionQuery: opts.initialDecisionQuery } : {}),
    ...(opts.searchReturnHash ? { searchReturnHash: opts.searchReturnHash } : {}),
    now: () => 1_700_000_100_000,
  });
  return {
    doc,
    root,
    route,
    runApprovalList,
    runApprovalResolve,
    runApprovalSubscribe,
    approvalChanged,
    runList,
    runSubmitAnswer,
    sub,
  };
};

// ════════════════════════════════════════════════════════════════
// Chrome
// ════════════════════════════════════════════════════════════════

describe('D-169 P2 — bootstrapApprovalsRoute: chrome', () => {
  it('appends one route shell to root with the heading', () => {
    const { root, route } = mountFor();

    expect(root.children).toHaveLength(1);
    const shell = root.children[0]!;
    expect(shell.attrs.has(APPROVALS_ROUTE_HOST_ATTR)).toBe(true);

    const heading = firstByAttr(shell, APPROVALS_ROUTE_HEADING_ATTR);
    expect(heading?.textContent).toBe('Approvals');
    const listHeading = firstByAttr(shell, APPROVALS_ROUTE_LIST_HEADING_ATTR);
    expect(listHeading?.tagName).toBe('H2');
    expect(listHeading?.textContent).toBe('Pending decisions');
    const list = firstByAttr(shell, APPROVALS_ROUTE_LIST_ATTR);
    expect(list?.getAttribute('role')).toBe('list');
    expect(list?.getAttribute('aria-labelledby')).toBe(
      listHeading?.getAttribute('id'),
    );

    route.dispose();
  });
});

// ════════════════════════════════════════════════════════════════
// Re-hosts the placement-agnostic asks mount
// ════════════════════════════════════════════════════════════════

// D-188 — an approval the server's pause holds back reads so, decided when the server lists the
// asks: the route reads them again when the pause turns on or off, and stops once disposed.
describe('D-188 — bootstrapApprovalsRoute: re-reads its asks when the pause changes', () => {
  afterEach(() => {
    __resetServerPauseSignal();
  });

  it('re-reads on a change, not on the first report, and never after dispose', async () => {
    const runList = vi.fn(async () => ({ asks: [ask('a1')] }));
    noteServerPaused(false);
    const { route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();
    expect(runList).toHaveBeenCalledTimes(1);
    noteServerPaused(true);
    await route.asksPanel().whenLoaded();
    expect(runList).toHaveBeenCalledTimes(2);
    route.dispose();
    noteServerPaused(false);
    expect(runList).toHaveBeenCalledTimes(2);
  });
});

describe('D-169 P2 — bootstrapApprovalsRoute: re-hosts the asks panel', () => {
  it('mounts the asks panel + renders each ask via the SHARED approval card', async () => {
    const runList = vi.fn(async () => ({ asks: [ask('a1'), ask('a2')] }));
    const { root, route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();

    // R20 — the asks panel runs HEADLESS (its host is detached); the route
    // renders the ask cards itself into the ONE unified list.
    expect(collectByAttr(root, APPROVALS_ROUTE_LIST_ATTR)).toHaveLength(1);
    expect(runList).toHaveBeenCalledTimes(1);
    expect(route.asksPanel().getState()).toBe('ready');
    // Same shared card the bridge + the old Settings section render.
    const cards = collectByAttr(root, ASK_CARD_ATTR);
    expect(cards.map((c) => c.getAttribute(ASK_CARD_ATTR))).toEqual(['a1', 'a2']);

    route.dispose();
  });

  it('D-336 slice N — a held chat write\'s card leads to its card in Chat, and stays read-only', async () => {
    const runList = vi.fn(async () => ({
      asks: [
        ask('a1', { title: 'Save to memory', chat_plan: { session_id: 'sess 1', plan_id: 'plan-1', changeable: true } }),
        ask('a2', { chat_plan: { session_id: 'sess-1', plan_id: 'plan-2' } }),
        ask('a3'),
      ],
    }));
    const { root, route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();

    const links = collectByAttr(root, ASK_CARD_CHAT_LINK_ATTR);
    expect(links.map((link) => [link.getAttribute(ASK_CARD_CHAT_LINK_ATTR), link.getAttribute('href'), link.textContent]))
      .toEqual([
        // The route the chat reads (`serializeChatPlanAddress`), each part encoded.
        ['a1', '#chat/session/sess%201/plan/plan-1', 'Change it in Chat'],
        ['a2', '#chat/session/sess-1/plan/plan-2', 'Review in Chat'],
      ]);
    route.dispose();
  });

  it('shows the terms of "Allow this session" on the full card', async () => {
    const runList = vi.fn(async () => ({
      asks: [ask('a1', {
        title: 'Approve: Send a composed email',
        text: [
          'Recipe send-composed-mail wants to run mail-send (step send).',
          'Write actions change data outside Recued, so Recued held it for you.',
          '',
          '  to: recued.dev@outlook.com',
          '  subject: Grant check',
          '',
          "'Allow this session' lets mail-send run up to 5 more times within 1 hour without asking you, as long as these stay exactly as they are now:",
          '- sender_mail_instance = recued.dev@gmail.com (Gmail)',
          '- to = recued.dev@outlook.com',
          '- these stay empty: attachments, bcc, cc',
          'These may change from one run to the next: body, subject. A change to anything above asks you again.',
          '',
          'Approve?',
        ].join('\n'),
        options: [
          { id: 'approve', label: 'Approve' },
          { id: 'allow_session', label: 'Allow this session' },
          { id: 'deny', label: 'Deny' },
        ],
      })],
    }));
    const { root, route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();

    const [grant] = collectByAttr(root, ASK_CARD_GRANT_ATTR);
    expect(grant?.getAttribute(ASK_CARD_GRANT_ATTR)).toBe('a1');
    const text = JSON.stringify(grant);
    expect(text).toContain('sender_mail_instance = recued.dev@gmail.com (Gmail)');
    expect(text).toContain('These may change from one run to the next: body, subject.');

    route.dispose();
  });

  it('routes a card-option click through runSubmitAnswer', async () => {
    const runSubmitAnswer = vi.fn(async () => ({ ok: true as const }));
    const { root, route } = mountFor({
      runList: vi.fn(async () => ({ asks: [ask('a1')] })),
      runSubmitAnswer,
    });
    await route.asksPanel().whenLoaded();

    optionButton(root, 'yes')!.click();
    await tick();

    expect(runSubmitAnswer).toHaveBeenCalledTimes(1);
    expect(runSubmitAnswer).toHaveBeenCalledWith({ ask_id: 'a1', option_id: 'yes' });

    route.dispose();
  });

  it('keeps a slow ask option owned through a live repaint and returns failure focus', async () => {
    let rejectAnswer: (error: unknown) => void = () => {};
    const runSubmitAnswer = vi.fn(
      () => new Promise<never>((_resolve, reject) => {
        rejectAnswer = reject;
      }),
    );
    const runList = vi.fn(async () => ({ asks: [ask('a1')] }));
    const { doc, root, route, sub } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList,
      runSubmitAnswer,
    });
    await route.whenLoaded();

    const answer = optionButton(root, 'yes')!;
    answer.focus();
    answer.click();
    await tick();

    let busyAnswer = optionButton(root, 'yes')!;
    const guardedSibling = optionButton(root, 'no')!;
    expect(doc.activeElement).toBe(busyAnswer);
    expect(busyAnswer.disabled).toBe(false);
    expect(busyAnswer.getAttribute('aria-disabled')).toBe('true');
    expect(busyAnswer.getAttribute('aria-busy')).toBe('true');
    expect(busyAnswer.textContent).toBe('Approving…');
    expect(guardedSibling.getAttribute('aria-disabled')).toBe('true');
    expect(guardedSibling.getAttribute('aria-busy')).toBeNull();
    guardedSibling.click();
    expect(runSubmitAnswer).toHaveBeenCalledTimes(1);
    expect(route.hasInFlightWork()).toBe(true);

    sub!.fire('notification.ask');
    await route.asksPanel().whenLoaded();
    busyAnswer = optionButton(root, 'yes')!;
    expect(doc.activeElement).toBe(busyAnswer);
    expect(busyAnswer.getAttribute('aria-busy')).toBe('true');
    expect(busyAnswer.textContent).toBe('Approving…');

    rejectAnswer(new Error('offline'));
    await tick();

    const retry = optionButton(root, 'yes')!;
    const error = firstByAttr(root, ASK_CARD_ERROR_ATTR)!;
    expect(doc.activeElement).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBeNull();
    expect(retry.getAttribute('aria-busy')).toBeNull();
    expect(retry.textContent).toBe('Yes');
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('Recued could not send that. Try again.');
    expect(route.hasInFlightWork()).toBe(false);

    route.dispose();
  });

  it('D-410 ruling 17 — an Always allow cancelled in the warning before it leaves the card answerable, saying nothing',
    async () => {
      const runSubmitAnswer = vi.fn<AsksSubmitAnswerCaller>()
        .mockRejectedValueOnce(new RpcError('aborted', 'Nothing was changed.', undefined, 'notification.submitAnswer'))
        .mockRejectedValueOnce(new Error('offline'));
      const { root, route } = mountFor({
        runApprovalList: vi.fn(async () => ({ approvals: [] })),
        runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
        runList: vi.fn(async () => ({ asks: [ask('a1', { options: [{ id: 'yes', label: 'Yes' },
          { id: 'allow_trigger', label: 'Always allow for this trigger' }, { id: 'no', label: 'No' }] })] })),
        runSubmitAnswer,
      });
      await route.whenLoaded();

      // The first click only asks whether it is meant.
      optionButton(root, 'allow_trigger')!.click();
      await tick();
      expect(runSubmitAnswer).not.toHaveBeenCalled();
      expect(optionButton(root, 'allow_trigger')!.textContent).toBe('Confirm: Always allow for this trigger');
      optionButton(root, 'allow_trigger')!.click();
      await tick();
      expect(runSubmitAnswer).toHaveBeenCalledWith({ ask_id: 'a1', option_id: 'allow_trigger' });
      // The card is still the ask's, every answer offered and none busy; no error, and nothing left in flight.
      const always = optionButton(root, 'allow_trigger')!;
      expect([always.textContent, always.getAttribute('aria-disabled'), always.getAttribute('aria-busy')])
        .toEqual(['Always allow for this trigger', null, null]);
      expect(optionButton(root, 'yes')!.getAttribute('aria-disabled')).toBeNull();
      expect(firstByAttr(root, ASK_CARD_ERROR_ATTR)!.hidden).toBe(true);
      expect(route.hasInFlightWork()).toBe(false);

      // Answered again and failing for another reason: said so.
      optionButton(root, 'allow_trigger')!.click();
      optionButton(root, 'allow_trigger')!.click();
      await tick();
      const error = firstByAttr(root, ASK_CARD_ERROR_ATTR)!;
      expect([error.hidden, error.textContent]).toEqual([false, 'Recued could not send that. Try again.']);
      route.dispose();
    });

  it('moves focus to the next decision after answering an ask', async () => {
    let asks = [
      ask('a-new', { created_at: 2_000 }),
      ask('a-next', { created_at: 1_000 }),
    ];
    const runList = vi.fn(async () => ({ asks }));
    const runSubmitAnswer = vi.fn(async ({ ask_id }: { ask_id: string }) => {
      asks = asks.filter((row) => row.ask_id !== ask_id);
      return { ok: true as const };
    });
    const { doc, root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList,
      runSubmitAnswer,
    });
    await route.whenLoaded();

    const answered = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).find(
      (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-new',
    )!;
    const answer = optionButton(answered, 'yes')!;
    answer.focus();
    answer.click();
    await tick();

    expect(runSubmitAnswer).toHaveBeenCalledWith({
      ask_id: 'a-new',
      option_id: 'yes',
    });
    expect(
      collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).some(
        (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-new',
      ),
    ).toBe(false);
    const successor = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).find(
      (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-next',
    )!;
    expect(successor.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe(successor);

    route.dispose();
  });

  it('keeps an acknowledged ask retired and advances focus when reconciliation fails', async () => {
    const asks = [
      ask('a-new', { created_at: 2_000 }),
      ask('a-next', { created_at: 1_000 }),
    ];
    const runList = vi
      .fn<() => Promise<{ asks: ReadonlyArray<ServerPendingAsk> }>>()
      .mockResolvedValueOnce({ asks })
      .mockRejectedValueOnce(new Error('ask queue unavailable'));
    const runSubmitAnswer = vi.fn(async () => ({ ok: true as const }));
    const { doc, root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList,
      runSubmitAnswer,
    });
    await route.whenLoaded();

    const answered = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).find(
      (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-new',
    )!;
    const answer = optionButton(answered, 'yes')!;
    answer.focus();
    answer.click();
    await tick();
    await route.asksPanel().whenLoaded();

    expect(runSubmitAnswer).toHaveBeenCalledWith({
      ask_id: 'a-new',
      option_id: 'yes',
    });
    expect(
      collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).some(
        (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-new',
      ),
    ).toBe(false);
    const successor = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).find(
      (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-next',
    )!;
    expect(successor.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe(successor);
    expect(firstByAttr(root, APPROVALS_ROUTE_ERROR_ATTR)?.textContent)
      .toContain('ask queue unavailable');

    route.dispose();
  });

  it('moves focus when a focused ask closes on another surface', async () => {
    let asks = [
      ask('a-new', { created_at: 2_000 }),
      ask('a-next', { created_at: 1_000 }),
    ];
    const runList = vi.fn(async () => ({ asks }));
    const { doc, root, route, sub } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList,
    });
    await route.whenLoaded();

    const closed = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).find(
      (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-new',
    )!;
    closed.focus();
    asks = asks.filter((row) => row.ask_id !== 'a-new');
    sub!.fire('notification.ask_closed');
    await tick();

    const successor = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).find(
      (card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'a-next',
    )!;
    expect(successor.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe(successor);

    route.dispose();
  });

  it('2026-12-26 — one that goes away without an answer given here holds the next click: the others moved up', async () => {
    let asks = [ask('a-first', { created_at: 1_000 }), ask('a-next', { created_at: 2_000 })];
    const runSubmitAnswer = vi.fn(async () => ({ ok: true as const }));
    const { root, route, sub } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks })),
      runSubmitAnswer,
    });
    await route.whenLoaded();
    // The last click is kept for the whole worker, which runs other files too: a spot and a time of this file's own.
    vi.spyOn(performance, 'now').mockReturnValue(4_050_000);
    asks = asks.filter((row) => row.ask_id !== 'a-first');
    sub!.fire('notification.ask_closed');
    await tick();
    const click = async (timeStamp: number): Promise<void> => {
      optionButton(root, 'yes')!.click({ detail: 1, clientX: 420, clientY: 160, timeStamp });
      await tick();
    };
    await click(4_050_300);
    expect(runSubmitAnswer).not.toHaveBeenCalled();
    await click(4_051_300);
    expect(runSubmitAnswer).toHaveBeenCalledWith({ ask_id: 'a-next', option_id: 'yes' });
    vi.restoreAllMocks();
    route.dispose();
  });

  it('forwards the subscribe seam — a notification.ask bus frame re-fetches the list', async () => {
    const runList = vi.fn(async () => ({ asks: [ask('a1')] }));
    const { route, sub } = mountFor({ runList });
    await route.asksPanel().whenLoaded();
    expect(runList).toHaveBeenCalledTimes(1);
    // The panel subscribed to both ask kinds through the route's seam.
    expect(sub!.count('notification.ask')).toBe(1);
    expect(sub!.count('notification.ask_closed')).toBe(1);

    sub!.fire('notification.ask');
    await tick();
    expect(runList).toHaveBeenCalledTimes(2);

    route.dispose();
  });

  it('D-410 ruling 19 — the AI\'s advice on an open ask, read after it was raised, re-fetches the list that carries it', async () => {
    const runList = vi.fn(async () => ({ asks: [ask('a1')] }));
    const { route, sub } = mountFor({ runList });
    await route.asksPanel().whenLoaded();
    expect(sub!.count('notification.ask_advice')).toBe(1);
    sub!.fire('notification.ask_advice');
    await tick();
    expect(runList).toHaveBeenCalledTimes(2);
    route.dispose();
  });
});

// ════════════════════════════════════════════════════════════════
// D-174 deep queue
// ════════════════════════════════════════════════════════════════

describe('D-174 — bootstrapApprovalsRoute: deep queue', () => {
  it('renders approval.list rows via the shared approval card with recipe / connection / runs links', async () => {
    const runApprovalList = vi.fn(async () => ({
      approvals: [approval('ap-1'), approval('ap-2')],
    }));
    const runApprovalSubscribe = vi.fn(async () => ({ approvals: [], seq: 1 }));
    const { root, route } = mountFor({
      runApprovalList,
      runApprovalSubscribe,
      runList: vi.fn(async () => ({ asks: [] })),
    });
    await route.whenLoaded();

    expect(runApprovalList).toHaveBeenCalledTimes(1);
    expect(runApprovalSubscribe).toHaveBeenCalledTimes(1);
    expect(route.getApprovals().map((row) => row.approval_id)).toEqual([
      'ap-1',
      'ap-2',
    ]);
    expect(
      collectByAttr(root, APPROVAL_CARD_ATTR).map((card) =>
        card.getAttribute(APPROVAL_CARD_ATTR),
      ),
    ).toEqual(['ap-1', 'ap-2']);
    const firstCard = collectByAttr(root, APPROVAL_CARD_ATTR)[0]!;
    expect(firstCard.getAttribute('role')).toBe('listitem');
    const firstTitle = firstCard.children.find(
      (child) => child.className === 'rx-approval-card-title',
    );
    expect(firstTitle?.getAttribute('role')).toBe('heading');
    expect(firstTitle?.getAttribute('aria-level')).toBe('3');
    const links = collectByAttr(firstCard, APPROVAL_CARD_LINK_ATTR);
    expect(links.map((link) => link.getAttribute(APPROVAL_CARD_LINK_ATTR))).toEqual([
      'recipe',
      'connection',
      'run',
    ]);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#recipes/recipe-ap-1',
      '#connections',
      '#logs/recipe/recipe-ap-1',
    ]);
    expect(links[2]?.textContent).toBe('Recipe run history');
    expect(collectByAttr(root, APPROVALS_ROUTE_LIST_ATTR)).toHaveLength(1);

    route.dispose();
  });

  it('R17 — focuses + highlights the run-scoped deep-link card; others stay plain', async () => {
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({
        approvals: [approval('ap-1'), approval('ap-2')],
      })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [] })),
      initialFocusId: 'ap-2',
    });
    await route.whenLoaded();

    // Every card carries the uniform focus hook (its row id); only the matching
    // one is highlighted with data-focused.
    const focusCards = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR);
    expect(focusCards).toHaveLength(2);
    const focused = focusCards.filter(
      (c) => c.getAttribute('data-focused') === 'true',
    );
    expect(focused).toHaveLength(1);
    expect(focused[0]!.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR)).toBe('ap-2');
    expect(focused[0]!.getAttribute('tabindex')).toBe('-1');
    expect(focused[0]!.focused).toBe(true);
    const plain = focusCards.filter(
      (c) => c.getAttribute('data-focused') !== 'true',
    );
    expect(plain.map((c) => c.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR))).toEqual([
      'ap-1',
    ]);

    route.dispose();
  });

  it('R17 — an unmatched / already-resolved focus id degrades to the plain queue', async () => {
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [approval('ap-1')] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [] })),
      initialFocusId: 'gone-9',
    });
    await route.whenLoaded();

    const focusCards = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR);
    expect(focusCards).toHaveLength(1);
    expect(
      focusCards.some((c) => c.getAttribute('data-focused') === 'true'),
    ).toBe(false);
    // The queue still rendered normally.
    expect(collectByAttr(root, APPROVALS_ROUTE_LIST_ATTR)).toHaveLength(1);

    route.dispose();
  });

  it('R17 — focuses an ASK card by ask_id (the real awaiting-run case is an ask)', async () => {
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [ask('a1'), ask('a2')] })),
      initialFocusId: 'a1',
    });
    await route.whenLoaded();

    // The focus hook + highlight are kind-agnostic — an awaiting run links to
    // its ask card by ask_id (#approvals/<ask_id>).
    const focused = collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).filter(
      (c) => c.getAttribute('data-focused') === 'true',
    );
    expect(focused).toHaveLength(1);
    expect(focused[0]!.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR)).toBe('a1');
    expect(focused[0]!.getAttribute('tabindex')).toBe('-1');
    expect(focused[0]!.focused).toBe(true);

    route.dispose();
  });

  it('calls approval.resolve on approve and removes the item from the pending queue', async () => {
    let rows: ReadonlyArray<ServerPendingApproval> = [approval('ap-1')];
    const runApprovalList = vi.fn(async () => ({ approvals: rows }));
    const runApprovalResolve = vi.fn(async (args) => {
      rows = [];
      return { approval_id: args.approval_id, accepted: true as const };
    });
    const { root, route } = mountFor({
      runApprovalList,
      runApprovalResolve,
      runApprovalSubscribe: vi.fn(async () => ({ approvals: rows, seq: 1 })),
      runList: vi.fn(async () => ({ asks: [] })),
    });
    await route.whenLoaded();
    expect(collectByAttr(root, APPROVAL_CARD_ATTR)).toHaveLength(1);

    approvalAction(root, 'approve')!.click();
    await tick();

    expect(runApprovalResolve).toHaveBeenCalledTimes(1);
    expect(runApprovalResolve).toHaveBeenCalledWith({
      approval_id: 'ap-1',
      decision: 'approve',
    });
    expect(route.getApprovals()).toEqual([]);
    expect(collectByAttr(root, APPROVAL_CARD_ATTR)).toHaveLength(0);

    route.dispose();
  });

  it('returns a rejected decision to its exact action and announces the error', async () => {
    let rejectResolve: (error: unknown) => void = () => {};
    const runApprovalResolve = vi.fn(
      () => new Promise<never>((_resolve, reject) => {
        rejectResolve = reject;
      }),
    );
    const { doc, root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [approval('ap-1')] })),
      runApprovalSubscribe: vi.fn(async () => ({
        approvals: [approval('ap-1')],
        seq: 1,
      })),
      runApprovalResolve,
      runList: vi.fn(async () => ({ asks: [] })),
    });
    await route.whenLoaded();

    approvalAction(root, 'reject')!.focus();
    approvalAction(root, 'reject')!.click();
    await tick();
    const busyReject = approvalAction(root, 'reject')!;
    expect(doc.activeElement).toBe(busyReject);
    expect(busyReject.disabled).toBe(false);
    expect(busyReject.getAttribute('aria-disabled')).toBe('true');
    expect(busyReject.getAttribute('aria-busy')).toBe('true');
    expect(busyReject.textContent).toBe('Rejecting…');
    expect(route.hasInFlightWork()).toBe(true);
    expect(route.inFlightWorkPrompt()).toBe(
      'Something is still happening here. Leave anyway?',
    );
    rejectResolve(new Error('Decision could not be saved.'));
    await tick();

    const reject = approvalAction(root, 'reject')!;
    const error = firstByAttr(root, APPROVAL_CARD_ERROR_ATTR)!;
    expect(doc.activeElement).toBe(reject);
    expect(reject.disabled).toBe(false);
    expect(error.hidden).toBe(false);
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toBe('Decision could not be saved.');
    expect(route.hasInFlightWork()).toBe(false);
    expect(route.inFlightWorkPrompt()).toBeNull();

    route.dispose();
  });

  it('resolves recipe_id → name + initiator → device in the card meta (#4)', async () => {
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [approval('ap-1')] })),
      recipeNamesCaller: vi.fn(async () => ({
        recipes: [{ recipe_id: 'recipe-ap-1', name: 'Daily digest' }],
      })),
      pairListCaller: vi.fn(async () => ({
        devices: [{ instance_id: 'laptop', display_name: 'Chrome on macOS' }],
      })),
      runList: vi.fn(async () => ({ asks: [] })),
    });
    await route.whenLoaded();
    await tick(); // loadRecipeNames / loadDeviceLabels are fire-and-forget
    const card = collectByAttr(root, APPROVAL_CARD_ATTR)[0]!;
    const texts: string[] = [];
    const walk = (el: FakeEl): void => {
      if (el.textContent) texts.push(el.textContent);
      el.children.forEach(walk);
    };
    walk(card);
    const meta = texts.find((t) => t.includes('recipe ')) ?? '';
    expect(meta).toContain('recipe Daily digest');
    expect(meta).toContain('from Chrome on macOS');
    expect(meta).not.toContain('recipe-ap-1'); // raw id replaced by the name

    route.dispose();
  });

  it('refreshes approval.list from approval.subscribe push events and approval bus events', async () => {
    let rows: ReadonlyArray<ServerPendingApproval> = [approval('ap-1')];
    const runApprovalList = vi.fn(async () => ({ approvals: rows }));
    const { root, route, approvalChanged, sub } = mountFor({
      runApprovalList,
      runApprovalSubscribe: vi.fn(async () => ({ approvals: rows, seq: 1 })),
      runList: vi.fn(async () => ({ asks: [] })),
    });
    await route.whenLoaded();
    expect(approvalChanged!.count()).toBe(1);
    expect(sub!.count('approval')).toBe(1);

    rows = [approval('ap-2')];
    approvalChanged!.fire(2, 1);
    await tick();
    expect(runApprovalList).toHaveBeenCalledTimes(2);
    expect(
      collectByAttr(root, APPROVAL_CARD_ATTR).map((card) =>
        card.getAttribute(APPROVAL_CARD_ATTR),
      ),
    ).toEqual(['ap-2']);

    rows = [approval('ap-3')];
    sub!.fire('approval', { kind: 'approval', subkind: 'pending', id: 'ap-3', cursor: 3 });
    await tick();
    expect(runApprovalList).toHaveBeenCalledTimes(3);
    expect(
      collectByAttr(root, APPROVAL_CARD_ATTR).map((card) =>
        card.getAttribute(APPROVAL_CARD_ATTR),
      ),
    ).toEqual(['ap-3']);

    route.dispose();
  });

  it('renders one all-clear state when both approval gates and asks are empty', async () => {
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [] })),
    });
    await route.whenLoaded();

    expect(collectByAttr(root, APPROVAL_CARD_ATTR)).toHaveLength(0);
    expect(collectByAttr(root, ASK_CARD_ATTR)).toHaveLength(0);
    const empty = firstByAttr(root, APPROVALS_ROUTE_EMPTY_ATTR);
    expect(empty?.hidden).toBe(false);
    expect(empty?.textContent).toBe('All clear.');

    route.dispose();
  });

  it('does not claim the queue is empty when Chat approvals could not load', async () => {
    const chatPlans = {
      list: (): ReadonlyArray<PendingChatPlan> => [],
      state: () => ({
        phase: 'error' as const,
        error: new Error('snapshot unavailable'),
      }),
      subscribe: (): (() => void) => () => {},
    };
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [] })),
      chatPlans,
    });
    await route.whenLoaded();

    expect(firstByAttr(root, APPROVALS_ROUTE_SUMMARY_ATTR)?.textContent).toBe(
      "Recued could not check what is waiting for you.",
    );
    expect(firstByAttr(root, APPROVALS_ROUTE_EMPTY_ATTR)?.hidden).toBe(true);
    expect(firstByAttr(root, APPROVALS_ROUTE_ERROR_ATTR)?.textContent).toContain(
      'snapshot unavailable',
    );
    route.dispose();
  });

  it('R20 — merges gate + ask cards into ONE list, OLDEST-first (no sections)', async () => {
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({
        approvals: [
          approval('ap-old', { created_at: 100 }),
          approval('ap-new', { created_at: 400 }),
        ],
      })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({
        asks: [ask('a-old', { created_at: 200 }), ask('a-new', { created_at: 300 })],
      })),
    });
    await route.whenLoaded();
    await tick();

    const listEl = firstByAttr(root, APPROVALS_ROUTE_LIST_ATTR)!;
    // Walk the ONE list and record both card kinds in DOM order.
    const order: string[] = [];
    const walk = (el: FakeEl): void => {
      const gid = el.getAttribute(APPROVAL_CARD_ATTR);
      const aid = el.getAttribute(ASK_CARD_ATTR);
      if (gid !== null) order.push(gid);
      else if (aid !== null) order.push(aid);
      el.children.forEach(walk);
    };
    walk(listEl);
    // ⛔ OLDEST-first by created_at, interleaved across kinds — gates + asks in
    // ONE list, not two sections.
    //
    // This assertion was `['ap-new', 'a-new', 'a-old', 'ap-old']` until
    // 2026-08-20. `#approvals` is a WORK QUEUE, and newest-first put the
    // longest-waiting decision at the BOTTOM: the further behind you fell, the
    // harder the thing you most needed to answer was to reach. The interleaving
    // across kinds is the part that has not changed and is still the point —
    // a gate, an ask and a plan are all just "something waiting on you".
    expect(order).toEqual(['ap-old', 'a-old', 'a-new', 'ap-new']);

    const summary = firstByAttr(root, APPROVALS_ROUTE_HEADING_ATTR);
    expect(summary?.textContent).toBe('Approvals');

    route.dispose();
  });
});

// ════════════════════════════════════════════════════════════════
// R20 — destructive gate two-step confirm
// ════════════════════════════════════════════════════════════════

describe('R20 — destructive gate confirm', () => {
  const destructive = (id: string): ServerPendingApproval =>
    approval(id, { risk_tier: 'destructive', description: `Delete ${id}` });

  // A resolve that clears the row (so the post-resolve refetch returns []),
  // mirroring the "removes the item from the pending queue" deep-queue test.
  const mountDestructive = () => {
    let rows: ReadonlyArray<ServerPendingApproval> = [destructive('d1')];
    const runApprovalResolve = vi.fn(
      async (args: { approval_id: string }) => {
        rows = rows.filter((r) => r.approval_id !== args.approval_id);
        return { approval_id: args.approval_id, accepted: true as const };
      },
    );
    return mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: rows })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: rows, seq: 1 })),
      runApprovalResolve,
      runList: vi.fn(async () => ({ asks: [] })),
    });
  };

  it('arms on Approve (no resolve) then resolves on Confirm', async () => {
    const { doc, root, route, runApprovalResolve, sub } = mountDestructive();
    await route.whenLoaded();

    // Unarmed: an "arm" Approve button, no resolve "approve"/"confirm", no caution.
    expect(approvalAction(root, 'arm')).toBeDefined();
    expect(approvalAction(root, 'approve')).toBeUndefined();
    expect(approvalAction(root, 'confirm')).toBeUndefined();
    expect(firstByAttr(root, APPROVAL_CARD_CAUTION_ATTR)).toBeUndefined();

    // First Approve click ARMS — it does NOT resolve.
    approvalAction(root, 'arm')!.focus();
    approvalAction(root, 'arm')!.click();
    await tick();
    expect(runApprovalResolve).not.toHaveBeenCalled();
    expect(firstByAttr(root, APPROVAL_CARD_CAUTION_ATTR)).toBeDefined();
    expect(approvalAction(root, 'confirm')).toBeDefined();
    expect(approvalAction(root, 'cancel')).toBeDefined();
    expect(approvalAction(root, 'arm')).toBeUndefined();
    let confirm = approvalAction(root, 'confirm')!;
    expect(doc.activeElement).toBe(confirm);

    // A benign queue repaint keeps ownership on the exact confirm control.
    sub!.fire('approval');
    await tick();
    confirm = approvalAction(root, 'confirm')!;
    expect(doc.activeElement).toBe(confirm);

    // Confirm resolves approve.
    confirm.click();
    await tick();
    expect(runApprovalResolve).toHaveBeenCalledTimes(1);
    expect(runApprovalResolve).toHaveBeenCalledWith({
      approval_id: 'd1',
      decision: 'approve',
    });
    expect(route.getApprovals()).toEqual([]);

    route.dispose();
  });

  it('Cancel disarms back to the unarmed Approve (no resolve fires)', async () => {
    const { doc, root, route, runApprovalResolve } = mountDestructive();
    await route.whenLoaded();

    approvalAction(root, 'arm')!.focus();
    approvalAction(root, 'arm')!.click();
    await tick();
    expect(approvalAction(root, 'confirm')).toBeDefined();

    approvalAction(root, 'cancel')!.focus();
    approvalAction(root, 'cancel')!.click();
    await tick();
    const approve = approvalAction(root, 'arm')!;
    expect(approve).toBeDefined();
    expect(doc.activeElement).toBe(approve);
    expect(approvalAction(root, 'confirm')).toBeUndefined();
    expect(firstByAttr(root, APPROVAL_CARD_CAUTION_ATTR)).toBeUndefined();
    expect(runApprovalResolve).not.toHaveBeenCalled();

    route.dispose();
  });

  it('Reject still resolves immediately on a destructive gate (no arm)', async () => {
    const { root, route, runApprovalResolve } = mountDestructive();
    await route.whenLoaded();

    approvalAction(root, 'reject')!.click();
    await tick();
    expect(runApprovalResolve).toHaveBeenCalledWith({
      approval_id: 'd1',
      decision: 'reject',
    });

    route.dispose();
  });

  it('a non-destructive gate keeps immediate Approve (no confirm step)', async () => {
    const runApprovalResolve = vi.fn(async (args: { approval_id: string }) => ({
      approval_id: args.approval_id,
      accepted: true as const,
    }));
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({
        approvals: [approval('w1', { risk_tier: 'write' })],
      })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runApprovalResolve,
      runList: vi.fn(async () => ({ asks: [] })),
    });
    await route.whenLoaded();

    expect(approvalAction(root, 'arm')).toBeUndefined();
    approvalAction(root, 'approve')!.click();
    await tick();
    expect(runApprovalResolve).toHaveBeenCalledWith({
      approval_id: 'w1',
      decision: 'approve',
    });

    route.dispose();
  });
});

// ════════════════════════════════════════════════════════════════
// R20 — chat plan-approvals pulled into the unified list (Option A)
// ════════════════════════════════════════════════════════════════

describe('R20 — chat plan-approvals in #approvals', () => {
  const plan = (
    plan_id: string,
    over: Partial<PendingChatPlan> = {},
  ): PendingChatPlan => ({
    plan_id,
    session_id: 's1',
    turn_id: 't1',
    tool: 'mail-send',
    tier: 2,
    args: { to: 'a@b.com' },
    payload_available: true,
    proposed_at: 1_700_000_000_500,
    ...over,
  });

  // A fake bootstrap-scoped store: a mutable list + a `set` that fires the
  // route's change listener (production: the chat.plan_proposed/resolved bus).
  const makeFakeChatPlans = (initial: PendingChatPlan[] = []) => {
    let plans: PendingChatPlan[] = [...initial];
    let resolution: PendingChatPlanResolution | null = null;
    const listeners = new Set<() => void>();
    const refresh = vi.fn(async (): Promise<void> => {});
    const notify = (): void => {
      for (const listener of [...listeners]) listener();
    };
    return {
      store: {
        list: (): ReadonlyArray<PendingChatPlan> => plans,
        latestResolution: (): PendingChatPlanResolution | null => resolution,
        recordResolution: (
          resolvedPlan: PendingChatPlan,
          decision: 'approve' | 'reject',
        ): void => {
          plans = plans.filter(
            (candidate) => candidate.plan_id !== resolvedPlan.plan_id,
          );
          resolution = {
            plan_id: resolvedPlan.plan_id,
            session_id: resolvedPlan.session_id,
            turn_id: resolvedPlan.turn_id,
            ...(resolvedPlan.message_id !== undefined
              ? { message_id: resolvedPlan.message_id }
              : {}),
            tool: resolvedPlan.tool,
            outcome: decision === 'approve' ? 'approved' : 'cancelled',
            resolved_at: 1_700_000_001_000,
          };
          notify();
        },
        dismissResolution: (planId: string): void => {
          if (resolution?.plan_id !== planId) return;
          resolution = null;
          notify();
        },
        refresh,
        subscribe: (listener: () => void): (() => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      set: (next: PendingChatPlan[]): void => {
        plans = next;
        notify();
      },
      resolve: (
        planId: string,
        outcome: PendingChatPlanResolution['outcome'],
      ): void => {
        const resolvedPlan = plans.find(
          (candidate) => candidate.plan_id === planId,
        );
        if (resolvedPlan === undefined) return;
        plans = plans.filter((candidate) => candidate.plan_id !== planId);
        resolution = {
          plan_id: resolvedPlan.plan_id,
          session_id: resolvedPlan.session_id,
          turn_id: resolvedPlan.turn_id,
          ...(resolvedPlan.message_id !== undefined
            ? { message_id: resolvedPlan.message_id }
            : {}),
          tool: resolvedPlan.tool,
          outcome,
          resolved_at: 1_700_000_001_000,
        };
        notify();
      },
      refresh,
    };
  };

  const chatPlanAction = (root: FakeEl, decision: string): FakeEl | undefined =>
    collectByAttr(root, CHAT_PLAN_CARD_ACTION_ATTR).find(
      (b) => b.getAttribute(CHAT_PLAN_CARD_ACTION_ATTR) === decision,
    );

  // The action button within a SPECIFIC plan card (when several are rendered).
  const planCardAction = (
    root: FakeEl,
    planId: string,
    decision: string,
  ): FakeEl | undefined => {
    const card = collectByAttr(root, CHAT_PLAN_CARD_ATTR).find(
      (c) => c.getAttribute(CHAT_PLAN_CARD_ATTR) === planId,
    );
    return card === undefined
      ? undefined
      : collectByAttr(card, CHAT_PLAN_CARD_ACTION_ATTR).find(
          (b) => b.getAttribute(CHAT_PLAN_CARD_ACTION_ATTR) === decision,
        );
  };

  const mountWithPlans = (
    chatPlans: ReturnType<typeof makeFakeChatPlans>,
    runChatPlanResolve = vi.fn(async () => ({ ok: true })),
  ) =>
    mountFor({
      runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [] })),
      chatPlans: chatPlans.store,
      runChatPlanResolve,
    });

  it('renders a chat-plan card for each pending plan', async () => {
    const chatPlans = makeFakeChatPlans([plan('pl-1'), plan('pl-2')]);
    const { root, route } = mountWithPlans(chatPlans);
    await route.whenLoaded();

    expect(
      collectByAttr(root, CHAT_PLAN_CARD_ATTR).map((c) =>
        c.getAttribute(CHAT_PLAN_CARD_ATTR),
      ),
    ).toEqual(['pl-1', 'pl-2']);

    route.dispose();
  });

  it('identifies a fresh retry approval as new permission, not execution', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-fresh', { retry_of_plan_id: 'pl-uncertain' }),
    ]);
    const { root, route } = mountWithPlans(chatPlans);
    await route.whenLoaded();

    const card = collectByAttr(root, CHAT_PLAN_CARD_ATTR)[0]!;
    expect(card.getAttribute('data-retry-of-plan-id')).toBe('pl-uncertain');
    const notice = collectByAttr(
      card,
      CHAT_PLAN_CARD_RETRY_NOTICE_ATTR,
    )[0]!;
    expect(notice.textContent).toContain(
      'approving this card grants new one-time permission but does not run it',
    );

    route.dispose();
  });

  it('keeps an unreadable recovered plan visible and rejectable, never approvable', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-unavailable', {
        message_id: 'message-review',
        args: null,
        payload_available: false,
      }),
    ]);
    const runChatPlanResolve = vi.fn(async () => ({ ok: true }));
    const { root, route } = mountWithPlans(chatPlans, runChatPlanResolve);
    await route.whenLoaded();

    const card = collectByAttr(root, CHAT_PLAN_CARD_ATTR)[0]!;
    expect(
      collectByAttr(card, CHAT_PLAN_CARD_UNAVAILABLE_NOTICE_ATTR)[0]
        ?.textContent,
    ).toContain('cannot be approved');
    const reviewLink = collectByAttr(
      card,
      CHAT_PLAN_CARD_CHAT_LINK_ATTR,
    )[0]!;
    expect(reviewLink.getAttribute('href')).toBe(
      '#chat/session/s1/plan/pl-unavailable/answer/message-review',
    );
    expect(planCardAction(root, 'pl-unavailable', 'approve')?.disabled).toBe(
      true,
    );
    expect(planCardAction(root, 'pl-unavailable', 'reject')?.disabled).toBe(
      false,
    );

    planCardAction(root, 'pl-unavailable', 'approve')!.click();
    await tick();
    expect(runChatPlanResolve).not.toHaveBeenCalled();
    planCardAction(root, 'pl-unavailable', 'reject')!.click();
    await tick();
    expect(runChatPlanResolve).toHaveBeenCalledWith({
      plan_id: 'pl-unavailable',
      decision: 'reject',
    });
    route.dispose();
  });

  it('Approve → chat.plan.approve, Reject → chat.plan.cancel (via runChatPlanResolve)', async () => {
    // Two plans so each verb hits a fresh pending card before its successful
    // decision is replaced by the ephemeral handoff receipt.
    const chatPlans = makeFakeChatPlans([plan('pl-a'), plan('pl-b')]);
    const runChatPlanResolve = vi.fn(async () => ({ ok: true }));
    const { root, route } = mountWithPlans(chatPlans, runChatPlanResolve);
    await route.whenLoaded();

    planCardAction(root, 'pl-a', 'approve')!.click();
    await tick();
    expect(runChatPlanResolve).toHaveBeenCalledWith({
      plan_id: 'pl-a',
      decision: 'approve',
    });

    planCardAction(root, 'pl-b', 'reject')!.click();
    await tick();
    expect(runChatPlanResolve).toHaveBeenCalledWith({
      plan_id: 'pl-b',
      decision: 'reject',
    });

    route.dispose();
  });

  it('replaces a successful approval with an exact Chat continuation receipt', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-1', { message_id: 'message-review' }),
    ]);
    const runChatPlanResolve = vi.fn(async () => ({ ok: true }));
    const { root, route } = mountWithPlans(chatPlans, runChatPlanResolve);
    await route.whenLoaded();

    chatPlanAction(root, 'approve')!.click();
    await tick();
    expect(runChatPlanResolve).toHaveBeenCalledTimes(1);
    expect(collectByAttr(root, CHAT_PLAN_CARD_ATTR)).toHaveLength(0);
    const receipt = firstByAttr(root, APPROVALS_ROUTE_PLAN_RESOLUTION_ATTR)!;
    expect(receipt.hidden).toBe(false);
    expect(receipt.getAttribute('data-outcome')).toBe('approved');
    expect(
      collectByAttr(receipt, APPROVALS_ROUTE_PLAN_RESOLUTION_LINK_ATTR)[0]
        ?.getAttribute('href'),
    ).toBe('#chat/session/s1/plan/pl-1/answer/message-review');
    expect(
      collectByAttr(receipt, APPROVALS_ROUTE_PLAN_RESOLUTION_LINK_ATTR)[0]
        ?.textContent,
    ).toBe('Carry on in Chat');
    expect(
      collectByAttr(receipt, APPROVALS_ROUTE_PLAN_RESOLUTION_LINK_ATTR)[0]
        ?.focused,
    ).toBe(true);
    expect(firstByAttr(root, APPROVALS_ROUTE_EMPTY_ATTR)?.hidden).toBe(true);
    const announcer = firstByAttr(
      root,
      APPROVALS_ROUTE_PLAN_RESOLUTION_ANNOUNCER_ATTR,
    )!;
    expect(announcer.getAttribute('role')).toBe('status');
    expect(announcer.getAttribute('aria-live')).toBe('polite');
    expect(announcer.textContent).toContain(
      'You said yes to exactly these details. Nothing has run yet.',
    );

    firstByAttr(
      root,
      APPROVALS_ROUTE_PLAN_RESOLUTION_DISMISS_ATTR,
    )!.click();
    expect(receipt.hidden).toBe(true);
    expect(firstByAttr(root, APPROVALS_ROUTE_EMPTY_ATTR)?.hidden).toBe(false);
    const heading = firstByAttr(root, APPROVALS_ROUTE_HEADING_ATTR)!;
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(heading.focused).toBe(true);

    route.dispose();
  });

  it('turns a paired-device rejection into a truthful receipt', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-remote', { message_id: 'message-remote' }),
    ]);
    const { root, route } = mountWithPlans(chatPlans);
    await route.whenLoaded();

    chatPlans.resolve('pl-remote', 'cancelled');

    expect(collectByAttr(root, CHAT_PLAN_CARD_ATTR)).toHaveLength(0);
    const receipt = firstByAttr(root, APPROVALS_ROUTE_PLAN_RESOLUTION_ATTR)!;
    expect(receipt.getAttribute('data-outcome')).toBe('cancelled');
    expect(
      collectByAttr(receipt, APPROVALS_ROUTE_PLAN_RESOLUTION_LINK_ATTR)[0]
        ?.textContent,
    ).toBe('Return to Chat');
    expect(
      collectByAttr(receipt, APPROVALS_ROUTE_PLAN_RESOLUTION_LINK_ATTR)[0]
        ?.getAttribute('href'),
    ).toBe('#chat/session/s1/plan/pl-remote/answer/message-remote');
    expect(firstByAttr(root, APPROVALS_ROUTE_EMPTY_ATTR)?.hidden).toBe(true);

    route.dispose();
  });

  it('reconciles after a stale resolve failure before leaving the card retryable', async () => {
    const chatPlans = makeFakeChatPlans([plan('pl-stale')]);
    let rejectResolve: (error: unknown) => void = () => {};
    const runChatPlanResolve = vi.fn(
      () => new Promise<never>((_resolve, reject) => {
        rejectResolve = reject;
      }),
    );
    const { doc, root, route } = mountWithPlans(chatPlans, runChatPlanResolve);
    await route.whenLoaded();
    chatPlans.refresh.mockClear();

    chatPlanAction(root, 'approve')!.focus();
    chatPlanAction(root, 'approve')!.click();
    await tick();
    let busyApprove = chatPlanAction(root, 'approve')!;
    const guardedReject = chatPlanAction(root, 'reject')!;
    expect(doc.activeElement).toBe(busyApprove);
    expect(busyApprove.disabled).toBe(false);
    expect(busyApprove.getAttribute('aria-disabled')).toBe('true');
    expect(busyApprove.getAttribute('aria-busy')).toBe('true');
    expect(busyApprove.textContent).toBe('Approving…');
    expect(guardedReject.getAttribute('aria-disabled')).toBe('true');
    expect(guardedReject.getAttribute('aria-busy')).toBeNull();
    guardedReject.click();
    expect(runChatPlanResolve).toHaveBeenCalledTimes(1);
    expect(route.hasInFlightWork()).toBe(true);
    expect(route.inFlightWorkPrompt()).toBe(
      'Something is still happening here. Leave anyway?',
    );

    // A benign store notification rebuilds the unified list while the action
    // is pending; the replacement must retain the exact progress owner.
    chatPlans.set([plan('pl-stale')]);
    busyApprove = chatPlanAction(root, 'approve')!;
    expect(doc.activeElement).toBe(busyApprove);
    expect(busyApprove.getAttribute('aria-busy')).toBe('true');
    expect(busyApprove.textContent).toBe('Approving…');

    doc.activeElement = null;
    rejectResolve(new Error('already resolved elsewhere'));
    await tick();

    expect(chatPlans.refresh).toHaveBeenCalledTimes(1);
    expect(collectByAttr(root, CHAT_PLAN_CARD_ATTR)).toHaveLength(1);
    expect(
      collectByAttr(root, CHAT_PLAN_CARD_ACTION_ATTR).every(
        (action) => action.disabled === false,
      ),
    ).toBe(true);
    expect(doc.activeElement).toBe(chatPlanAction(root, 'approve'));
    const error = firstByAttr(root, CHAT_PLAN_CARD_ERROR_ATTR)!;
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toBe('already resolved elsewhere');
    expect(route.hasInFlightWork()).toBe(false);
    expect(route.inFlightWorkPrompt()).toBeNull();

    route.dispose();
  });

  it('re-renders when the store changes — a resolved plan drops its card', async () => {
    const chatPlans = makeFakeChatPlans([plan('pl-1')]);
    const { root, route } = mountWithPlans(chatPlans);
    await route.whenLoaded();
    expect(collectByAttr(root, CHAT_PLAN_CARD_ATTR)).toHaveLength(1);

    // Production: chat.plan_resolved drops it from the store. Here, `set`.
    chatPlans.set([]);
    expect(collectByAttr(root, CHAT_PLAN_CARD_ATTR)).toHaveLength(0);
    const empty = firstByAttr(root, APPROVALS_ROUTE_EMPTY_ATTR);
    expect(empty?.hidden).toBe(false);

    route.dispose();
  });

  it('interleaves plans with gates + asks OLDEST-first in ONE list', async () => {
    const chatPlans = makeFakeChatPlans([plan('pl-mid', { proposed_at: 250 })]);
    const { root, route } = mountFor({
      runApprovalList: vi.fn(async () => ({
        approvals: [approval('ap-new', { created_at: 400 })],
      })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [ask('a-old', { created_at: 100 })] })),
      chatPlans: chatPlans.store,
      runChatPlanResolve: vi.fn(async () => ({ ok: true })),
    });
    await route.whenLoaded();
    await tick();

    const listEl = firstByAttr(root, APPROVALS_ROUTE_LIST_ATTR)!;
    const order: string[] = [];
    const walk = (el: FakeEl): void => {
      const gid = el.getAttribute(APPROVAL_CARD_ATTR);
      const aid = el.getAttribute(ASK_CARD_ATTR);
      const pid = el.getAttribute(CHAT_PLAN_CARD_ATTR);
      if (gid !== null) order.push(gid);
      else if (aid !== null) order.push(aid);
      else if (pid !== null) order.push(pid);
      el.children.forEach(walk);
    };
    walk(listEl);
    // 400 (gate) · 250 (plan) · 100 (ask) — interleaved across all three kinds.
    // ⛔ OLDEST-first (was `['ap-new', 'pl-mid', 'a-old']` until 2026-08-20).
    // The plan still interleaves BETWEEN the gate and the ask by timestamp,
    // which is what this test is actually for — only the direction moved.
    expect(order).toEqual(['a-old', 'pl-mid', 'ap-new']);

    route.dispose();
  });
});

// ════════════════════════════════════════════════════════════════
// Style injection
// ════════════════════════════════════════════════════════════════

describe('D-169 P2 — bootstrapApprovalsRoute: style injection', () => {
  it('injects exactly one <style> tag carrying the payload + marker', () => {
    const { doc, route } = mountFor();
    expect(doc.styleElements).toHaveLength(1);
    const style = doc.styleElements[0]!;
    expect(style.tagName).toBe('STYLE');
    expect(style.attrs.has(APPROVALS_ROUTE_STYLES_MARKER)).toBe(true);
    expect(style.textContent).toBe(APPROVALS_ROUTE_STYLES);
    route.dispose();
  });

  it('is idempotent across two bootstraps on the same document', () => {
    const doc = makeFakeDocument();
    const a = mountFor({ doc });
    const b = mountFor({ doc });
    expect(doc.styleElements).toHaveLength(1);
    a.route.dispose();
    b.route.dispose();
  });

  it('bundles the route chrome + the shared ask-card / panel styles + primitives', () => {
    // Assert the actual constants are included (not a representative
    // selector another layer might also carry — e.g. `.rx-` appears in
    // both PRIMITIVE_STYLES and the ask card), so dropping either layer
    // from the bundle fails this test.
    expect(APPROVALS_ROUTE_STYLES).toContain(PRIMITIVE_STYLES);
    expect(APPROVALS_ROUTE_STYLES).toContain(ASKS_PANEL_STYLES);
    expect(APPROVALS_ROUTE_STYLES).toContain(APPROVAL_CARD_STYLES);
    expect(APPROVALS_ROUTE_STYLES).toContain(`[${APPROVALS_ROUTE_HOST_ATTR}]`);

  });
});

// ════════════════════════════════════════════════════════════════
// Dispose + document seam
// ════════════════════════════════════════════════════════════════

describe('D-169 P2 — bootstrapApprovalsRoute: dispose + seam', () => {
  it('detaches the route shell from root + unsubscribes on dispose', async () => {
    const { root, route, sub, approvalChanged } = mountFor();
    await route.asksPanel().whenLoaded();
    expect(root.children).toHaveLength(1);

    route.dispose();

    expect(root.children).toHaveLength(0);
    // Four ask-kind subscriptions (raised, closed, D-410 ruling 19's advice, D-410 slice 10 part 3's listed), D-410
    // part 5b's case change, + the approval-bus invalidation dropped.
    expect(sub!.unsubCount()).toBe(6);
    expect(approvalChanged!.unsubCount()).toBe(1);
  });

  it('keeps the injected <style> after dispose (global, may be shared)', () => {
    const { doc, route } = mountFor();
    expect(doc.styleElements).toHaveLength(1);
    route.dispose();
    expect(doc.styleElements).toHaveLength(1);
  });

  it('dispose is idempotent', () => {
    const { route } = mountFor();
    expect(() => {
      route.dispose();
      route.dispose();
      route.dispose();
    }).not.toThrow();
  });

  it('throws a clear error when no document is available', () => {
    // The vitest node env has no `document` global, so omitting the seam
    // reaches the runtime guard.
    expect(() =>
      bootstrapApprovalsRoute({
        root: makeFakeEl('div') as unknown as HTMLElement,
        runApprovalList: vi.fn(async () => ({ approvals: [] })),
        runApprovalResolve: vi.fn(async (args) => ({
          approval_id: args.approval_id,
          accepted: true,
        })),
        runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
        runList: vi.fn(async () => ({ asks: [] })),
        runSubmitAnswer: vi.fn(async () => ({ ok: true as const })),
      }),
    ).toThrow(/no document available/);
  });
});

// ════════════════════════════════════════════════════════════════
// Reconnect re-subscribe (Slice 2)
// ════════════════════════════════════════════════════════════════

describe('bootstrapApprovalsRoute: re-arms approval.subscribe on reconnect', () => {
  it('re-runs the subscription on a reconnect fire and clears a stale liveError', async () => {
    const reconnect = makeFakeReconnect();
    let attempt = 0;
    const runApprovalSubscribe = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('server_offline'); // boot-time failure
      return { approvals: [approval('ap-1')], seq: 2 };
    });
    const { route } = mountFor({ runApprovalSubscribe, reconnect });
    await tick();
    expect(runApprovalSubscribe).toHaveBeenCalledTimes(1);
    // The failed boot-time subscribe leaves a stale "live updates unavailable".
    expect(route.getApprovalError()).toContain('server_offline');

    reconnect.fire(); // server back up
    await tick();
    expect(runApprovalSubscribe).toHaveBeenCalledTimes(2);
    expect(route.getApprovalError()).toBeNull(); // cleared on the successful re-arm
    route.dispose();
  });

  it('refreshes the approval list on reconnect (catches offline changes)', async () => {
    const reconnect = makeFakeReconnect();
    const runApprovalList = vi.fn(async () => ({ approvals: [approval('ap-1')] }));
    const { route } = mountFor({ runApprovalList, reconnect });
    await tick();
    const before = runApprovalList.mock.calls.length;
    reconnect.fire();
    await tick();
    expect(runApprovalList.mock.calls.length).toBeGreaterThan(before);
    route.dispose();
  });

  it('detaches the reconnect listener on dispose', async () => {
    const reconnect = makeFakeReconnect();
    const { route } = mountFor({ reconnect });
    await tick();
    expect(reconnect.listenerCount()).toBe(1);
    route.dispose();
    expect(reconnect.listenerCount()).toBe(0);
    expect(() => reconnect.fire()).not.toThrow();
  });

  it('resets the seq baseline on reconnect so a restarted server\'s low-seq events are accepted', async () => {
    const reconnect = makeFakeReconnect();
    let subSeq = 42; // pre-restart high-water mark
    const runApprovalSubscribe = vi.fn(async () => ({ approvals: [], seq: subSeq }));
    const runApprovalList = vi.fn(async () => ({ approvals: [] }));
    const { route, approvalChanged } = mountFor({
      runApprovalSubscribe,
      runApprovalList,
      reconnect,
    });
    await tick();
    // The mount subscribe set the client baseline to 42.
    subSeq = 0; // server restarts → its seq epoch resets
    reconnect.fire();
    await tick();
    const listBefore = runApprovalList.mock.calls.length;
    // A post-restart change event at seq 1 must be ACCEPTED — without the
    // baseline reset it would be dropped as `1 <= 42` and live updates die.
    approvalChanged!.fire(1, 0);
    await tick();
    expect(runApprovalList.mock.calls.length).toBeGreaterThan(listBefore);
    route.dispose();
  });

  it('shows a calm connection line (no raw internals) when a load fails offline with no data', async () => {
    const offline = (method: string) =>
      new RpcError('server_offline', `webclient rpc: server offline — '${method}' was not delivered`, undefined, method);
    const runApprovalSubscribe = vi.fn(async () => { throw offline('approval.subscribe'); });
    const runApprovalList = vi.fn(async () => { throw offline('approval.list'); });
    const { route, root } = mountFor({ runApprovalSubscribe, runApprovalList });
    await tick();
    const err = firstByAttr(root, APPROVALS_ROUTE_ERROR_ATTR);
    expect(err).toBeDefined();
    expect(err!.getAttribute(APPROVALS_ROUTE_ERROR_ATTR)).toBe('connection');
    expect(err!.textContent).toBe("Can't reach your server right now.");
    // No method name, ms, code, or rpc jargon leaks.
    expect(err!.textContent).not.toMatch(/approval\.|30000ms|webclient rpc|was not delivered|server_offline/);
    route.dispose();
  });

  it('suppresses the connection error when there are approvals to keep (defers to the banner)', async () => {
    const runApprovalSubscribe = vi.fn(async () => ({ approvals: [approval('ap-1')], seq: 1 }));
    const runApprovalList = vi.fn(async () => {
      throw new RpcError('server_offline', 'raw', undefined, 'approval.list');
    });
    const { route, root } = mountFor({ runApprovalSubscribe, runApprovalList });
    await tick();
    // Data is present (from the subscribe) → the banner is the signal; no inline dump.
    expect(firstByAttr(root, APPROVALS_ROUTE_ERROR_ATTR)).toBeUndefined();
    route.dispose();
  });

  it('shows a REAL server error inline, humanized + labelled', async () => {
    const runApprovalList = vi.fn(async () => {
      throw new RpcError('bad_request', 'Bad filter.', undefined, 'approval.list');
    });
    const { route, root } = mountFor({ runApprovalList });
    await tick();
    const err = firstByAttr(root, APPROVALS_ROUTE_ERROR_ATTR);
    expect(err).toBeDefined();
    expect(err!.getAttribute(APPROVALS_ROUTE_ERROR_ATTR)).toBe('error');
    expect(err!.getAttribute('role')).toBe('alert');
    expect(err!.textContent).toBe("Recued could not load the approval rules: Bad filter.");
    route.dispose();
  });

  it('keeps the unified queue Refresh focusable and single-flight', async () => {
    let resolveRetry!: (value: { approvals: ServerPendingApproval[] }) => void;
    const retry = new Promise<{ approvals: ServerPendingApproval[] }>((resolve) => {
      resolveRetry = resolve;
    });
    const runApprovalList = vi.fn<ApprovalListCaller>()
      .mockRejectedValueOnce(
        new RpcError('bad_request', 'Approval queue unavailable.', undefined, 'approval.list'),
      )
      .mockImplementationOnce(() => retry);
    const { doc, root, route } = mountFor({ runApprovalList });
    await route.whenLoaded();

    const refresh = firstByAttr(root, APPROVALS_ROUTE_REFRESH_ATTR)!;
    refresh.focus();
    refresh.click();
    refresh.click();
    expect(runApprovalList).toHaveBeenCalledTimes(2);
    expect(refresh.textContent).toBe('Refreshing…');
    expect(refresh.getAttribute('aria-disabled')).toBe('true');
    expect(refresh.getAttribute('aria-busy')).toBe('true');
    expect(refresh.disabled).toBe(false);
    expect(doc.activeElement).toBe(refresh);

    resolveRetry({ approvals: [approval('ap-recovered')] });
    await tick();
    expect(firstByAttr(root, APPROVALS_ROUTE_ERROR_ATTR)).toBeUndefined();
    expect(refresh.textContent).toBe('Refresh');
    expect(refresh.getAttribute('aria-disabled')).toBeNull();
    expect(refresh.getAttribute('aria-busy')).toBeNull();
    expect(doc.activeElement).toBe(refresh);
    route.dispose();
  });

  it('a stale in-flight subscribe does not clobber a newer reconnect baseline', async () => {
    const reconnect = makeFakeReconnect();
    type SubRes = { approvals: ReadonlyArray<ServerPendingApproval>; seq: number };
    let resolveMount: (v: SubRes) => void = () => {};
    let call = 0;
    const runApprovalSubscribe = vi.fn((): Promise<SubRes> => {
      call += 1;
      if (call === 1) {
        return new Promise<SubRes>((res) => {
          resolveMount = res;
        }); // mount subscribe hangs
      }
      return Promise.resolve({ approvals: [], seq: 0 }); // reconnect: fresh epoch
    });
    const runApprovalList = vi.fn(async () => ({ approvals: [] }));
    const { route, approvalChanged } = mountFor({
      runApprovalSubscribe,
      runApprovalList,
      reconnect,
    });
    await tick();
    reconnect.fire(); // 2nd subscribe resolves immediately with seq 0
    await tick();
    // The stale mount subscribe finally resolves with a HIGH seq — the
    // generation guard must drop it so the baseline stays 0, not 99.
    resolveMount({ approvals: [], seq: 99 });
    await tick();
    const listBefore = runApprovalList.mock.calls.length;
    approvalChanged!.fire(1, 0); // seq 1 must still be accepted
    await tick();
    expect(runApprovalList.mock.calls.length).toBeGreaterThan(listBefore);
    route.dispose();
  });
});

describe('Search matching decision review', () => {
  const navigation = (root: FakeEl): FakeEl => collectByAttr(root, 'aria-label')
    .find(node => node.getAttribute('aria-label') === 'Matching decision navigation')!;

  it('keeps kind identity when stepping and resolving matching rows with the same raw id', async () => {
    const gates = [approval('shared', { description: 'Budget action', created_at: 500 }), approval('unrelated')];
    let asks = [ask('shared', { title: 'Budget question' }), ask('last', { title: 'Budget follow-up', created_at: 2000 })];
    const runSubmitAnswer = vi.fn(async (args: { ask_id: string }) => {
      asks = asks.filter(row => row.ask_id !== args.ask_id); return { ok: true as const };
    });
    const { doc, root, route, runApprovalResolve } = mountFor({
      runApprovalList: async () => ({ approvals: gates }),
      runApprovalSubscribe: async () => ({ approvals: gates, seq: 0 }),
      runList: async () => ({ asks }), runSubmitAnswer,
      initialFocusId: 'shared', initialDecisionKind: 'ask', initialDecisionQuery: 'budget', searchReturnHash: '#data/search',
    });
    await route.whenLoaded();
    const nav = navigation(root), [count, previous, next] = nav.children;
    expect(count!.textContent).toBe('3 matching decisions remaining. Reviewing 2 of 3.');
    expect(doc.activeElement).toBe(collectByAttr(root, ASK_CARD_ATTR).find(card => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'shared'));
    previous!.click();
    expect(doc.activeElement).toBe(collectByAttr(root, APPROVAL_CARD_ATTR).find(card => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'shared'));
    next!.click();
    const question = collectByAttr(root, ASK_CARD_ATTR).find(card => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'shared')!;
    expect(doc.activeElement).toBe(question);
    optionButton(question, 'yes')!.focus(); optionButton(question, 'yes')!.click();
    await tick(20);
    expect(runSubmitAnswer).toHaveBeenCalledWith({ ask_id: 'shared', option_id: 'yes' });
    expect(runApprovalResolve).not.toHaveBeenCalled();
    expect(collectByAttr(root, APPROVAL_CARD_ATTR).find(card => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR) === 'shared')).toBeDefined();
    expect(doc.activeElement?.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR)).toBe('last');
    expect(count!.textContent).toBe('2 matching decisions remaining. Reviewing 2 of 2.');
    route.dispose();
  });

  it('waits for readable display names before declaring the exact arrival no longer matches', async () => {
    let finishNames!: (value: { recipes: Array<{ recipe_id: string; name: string }> }) => void;
    const names = new Promise<{ recipes: Array<{ recipe_id: string; name: string }> }>(resolve => { finishNames = resolve; });
    const gates = [approval('target')];
    const { doc, root, route } = mountFor({
      runApprovalList: async () => ({ approvals: gates }),
      runApprovalSubscribe: async () => ({ approvals: gates, seq: 0 }), runList: async () => ({ asks: [] }),
      recipeNamesCaller: () => names,
      initialFocusId: 'target', initialDecisionKind: 'gate', initialDecisionQuery: 'Field review', searchReturnHash: '#data/search',
    });
    await route.whenLoaded();
    const landing = firstByAttr(root, 'data-decision-search-landing')!;
    expect(landing.textContent).toContain('has not been confirmed');
    expect(doc.activeElement).not.toBe(landing);
    finishNames({ recipes: [{ recipe_id: 'recipe-target', name: 'Field review' }] });
    await tick();
    expect(doc.activeElement?.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR)).toBe('target');
    expect(landing.hidden).toBe(true);
    expect(navigation(root).children[0]!.textContent).toBe('1 matching decision remaining. Reviewing 1 of 1.');
    route.dispose();
  });
});

describe('D-410 slice 4a, part 2 — an AI automation\'s ask in Approvals (ruling 15)', () => {
  const WHY = [{ label: 'Case', value: 'Routine' }, { label: 'Action', value: 'Reply, rank 4 of 5' }];
  const automationAsk = (id: string, over: Partial<ServerPendingAsk> = {}): ServerPendingAsk => ask(id, {
    title: 'Approve: Reply to an email',
    text: 'Your AI automation wants to reply to an email.\nWrite actions change data outside Recued, so Recued held it for you.'
      + '\nTechnical: tool case.reply.\n\n- Case: Routine\n- Action: Reply, rank 4 of 5\n\nApprove?',
    details: [{ label: 'Reply', value: 'Hello Ana,\n\nWe open at 9.' }],
    ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', why: WHY },
    ...over,
  });
  const caseTaken = (root: FakeEl): FakeEl => collectByAttr(root, APPROVALS_ROUTE_CASE_TAKEN_ATTR)[0]!;
  const takeOverOf = (root: FakeEl, id: string): FakeEl | undefined =>
    collectByAttr(root, ASK_CARD_TAKE_OVER_ATTR).find((el) => el.getAttribute(ASK_CARD_TAKE_OVER_ATTR) === id);
  const TAKEN: AiAutomationTakeOverResult = {
    case: { case_id: 'case_1', automation_id: 'dish_1', chat_session_id: 'chat 1', rank: 'routine',
      life: { handed_over: true } as never, variables: {}, actions: [], created_at: 1, updated_at: 2 } as never,
    withdrawn: 2, drafts: 1, dropped: 0,
  };

  it('Take over withdraws the case\'s asks: the page says so, with its Chat, and reads the list again', async () => {
    // a4 waits in another case, which taking this one over leaves alone.
    const other = automationAsk('a4', { ai_automation: { case_id: 'case_2', chat_session_id: 'chat 2', why: WHY } });
    let listed = [automationAsk('a1'), automationAsk('a2'), ask('a3'), other];
    const runList = vi.fn(async () => ({ asks: listed }));
    let finish: (result: AiAutomationTakeOverResult) => void = () => {};
    const runTakeOverCase = vi.fn(() => new Promise<AiAutomationTakeOverResult>((resolve) => { finish = resolve; }));
    const { root, route } = mountFor({ runList, runTakeOverCase });
    await route.asksPanel().whenLoaded();
    expect(caseTaken(root).hidden).toBe(true);
    // Why it asks, on the card; the plain ask has no Take over.
    expect(collectByAttr(root, ASK_CARD_WHY_ATTR).map((el) => el.getAttribute(ASK_CARD_WHY_ATTR))).toEqual(['a1', 'a2', 'a4']);
    expect(takeOverOf(root, 'a3')).toBeUndefined();

    takeOverOf(root, 'a1')!.click();
    await tick();
    expect(runTakeOverCase).toHaveBeenCalledWith({ case_id: 'case_1' });
    // A repaint meanwhile keeps the card busy.
    expect(takeOverOf(root, 'a1')!.getAttribute('aria-busy')).toBe('true');

    listed = [ask('a3'), other];
    finish(TAKEN);
    await vi.waitFor(() => expect(collectByAttr(root, ASK_CARD_ATTR).map((el) => el.getAttribute(ASK_CARD_ATTR))).toEqual(['a3', 'a4']));
    expect(runList).toHaveBeenCalledTimes(2);
    const said = caseTaken(root);
    expect(said.hidden).toBe(false);
    expect(said.children.map((el) => el.textContent)).toEqual([
      'Taken over: 2 asks withdrawn, and the reply among them is kept in its Chat as a draft.', 'Open its Chat',
    ]);
    expect(said.children[1]!.getAttribute('href')).toBe('#chat/session/chat%201');
    route.dispose();
  });

  it('D-410 part 5b, step 4 — Take over from a lead\'s ask withdraws the case\'s other asks; the lead\'s stays, the case the '
    + 'owner\'s', async () => {
    const lead = (over: Partial<NonNullable<ServerPendingAsk['ai_automation']>> = {}): ServerPendingAsk => ask('l1', {
      title: 'AI automation: a new lead',
      text: '“Oak desks” is a lead: oak desks, 20 units.\nRead from mail that passed its sender check. The automation keeps'
        + ' answering from your notes; take the case over in its Chat to answer it yourself.\nCreate the lead makes a task in'
        + ' Recued for them.',
      options: [{ id: 'create_lead', label: 'Create the lead' }, { id: 'not_a_lead', label: 'Not a lead' }],
      ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', lead: true, why: [], case_title: 'Oak desks', ...over },
    });
    let listed = [automationAsk('a1'), lead()];
    const runList = vi.fn(async () => ({ asks: listed }));
    let finish: (result: AiAutomationTakeOverResult) => void = () => {};
    const runTakeOverCase = vi.fn(() => new Promise<AiAutomationTakeOverResult>((resolve) => { finish = resolve; }));
    const { root, route } = mountFor({ runList, runTakeOverCase });
    await route.asksPanel().whenLoaded();
    const cardIds = () => collectByAttr(root, ASK_CARD_ATTR).map((el) => el.getAttribute(ASK_CARD_ATTR));
    const heldLines = () => collectByAttr(root, ASK_CARD_CASE_HELD_ATTR).map((el) => el.getAttribute(ASK_CARD_CASE_HELD_ATTR));
    expect(cardIds()).toEqual(['a1', 'l1']);
    expect(heldLines()).toEqual([]);
    // Its case, linked to its Chat, as a held call's card names it.
    expect(collectByAttr(root, ASK_CARD_CASE_ATTR).map((el) => [el.getAttribute(ASK_CARD_CASE_ATTR), el.getAttribute('href')]))
      .toContainEqual(['l1', '#chat/session/chat%201']);

    takeOverOf(root, 'l1')!.click();
    await tick();
    expect(runTakeOverCase).toHaveBeenCalledWith({ case_id: 'case_1' });
    // The server withdrew the held reply and left the lead's ask, in a case the owner holds now.
    listed = [lead({ handed_over: true })];
    finish({ ...TAKEN, withdrawn: 1 });
    await vi.waitFor(() => expect(cardIds()).toEqual(['l1']));
    await vi.waitFor(() => expect(heldLines()).toEqual(['l1']));
    expect(takeOverOf(root, 'l1')).toBeUndefined();
    expect(caseTaken(root).children[0]!.textContent)
      .toBe('Taken over: 1 ask withdrawn, and the reply among them is kept in its Chat as a draft.');
    route.dispose();
  });

  it('D-410 part 5b — a lead\'s case taken over in its Chat, which closes no ask, re-reads the asks: its card stops offering'
    + ' Take over; another case\'s change reads nothing', async () => {
    let held = false;
    const lead = (): ServerPendingAsk => ask('l1', {
      title: 'AI automation: a new lead',
      text: '“Oak desks” is a lead: oak desks, 20 units.',
      options: [{ id: 'create_lead', label: 'Create the lead' }, { id: 'not_a_lead', label: 'Not a lead' }],
      ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', lead: true, why: [], case_title: 'Oak desks',
        ...(held ? { handed_over: true as const } : {}) },
    });
    const runList = vi.fn(async () => ({ asks: [lead(), ask('a3')] }));
    const { root, route, sub } = mountFor({ runList, runTakeOverCase: vi.fn(async () => TAKEN) });
    await route.asksPanel().whenLoaded();
    const heldLines = () => collectByAttr(root, ASK_CARD_CASE_HELD_ATTR).map((el) => el.getAttribute(ASK_CARD_CASE_HELD_ATTR));
    expect(sub!.count('ai_automation.case_changed')).toBe(1);
    expect(takeOverOf(root, 'l1')).toBeDefined();
    const reads = runList.mock.calls.length;

    // Another case changed, as on every email an automation answers: no ask listed is in it.
    sub!.fire('ai_automation.case_changed', { kind: 'ai_automation.case_changed', case_id: 'case_2', automation_id: 'dsh_1', cursor: 4 });
    await tick();
    expect(runList).toHaveBeenCalledTimes(reads);

    // The lead's case, taken over in its Chat with nothing waiting in it: the list read again says it is the owner's.
    held = true;
    sub!.fire('ai_automation.case_changed', {
      kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id: 'dsh_1', chat_session_id: 'chat 1', cursor: 5,
    });
    await vi.waitFor(() => expect(heldLines()).toEqual(['l1']));
    expect(runList).toHaveBeenCalledTimes(reads + 1);
    expect(takeOverOf(root, 'l1')).toBeUndefined();
    route.dispose();

    // Disposed: a change reads nothing.
    sub!.fire('ai_automation.case_changed', { kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id: 'dsh_1', cursor: 6 });
    await tick();
    expect(runList).toHaveBeenCalledTimes(reads + 1);
  });

  it('when it could not, the card says so and stays; a page with no Take over offers none', async () => {
    const runList = vi.fn(async () => ({ asks: [automationAsk('a1')] }));
    const runTakeOverCase = vi.fn(async () => { throw new Error('offline'); });
    const { root, route } = mountFor({ runList, runTakeOverCase });
    await route.asksPanel().whenLoaded();
    takeOverOf(root, 'a1')!.click();
    await vi.waitFor(() => expect(collectByAttr(root, ASK_CARD_ERROR_ATTR)[0]!.hidden).toBe(false));
    expect(collectByAttr(root, ASK_CARD_ERROR_ATTR)[0]!.textContent).toBe('Recued could not take it over. Try again.');
    expect(takeOverOf(root, 'a1')!.getAttribute('aria-busy')).toBeNull();
    expect(caseTaken(root).hidden).toBe(true);
    expect(runList).toHaveBeenCalledTimes(1);
    route.dispose();

    const without = mountFor({ runList: vi.fn(async () => ({ asks: [automationAsk('a1')] })) });
    await without.route.asksPanel().whenLoaded();
    expect(takeOverOf(without.root, 'a1')).toBeUndefined();
    expect(collectByAttr(without.root, ASK_CARD_WHY_ATTR)).toHaveLength(1);
    without.route.dispose();
  });

  it('the withdrawn asks stay gone when the next list read fails, or still lists them, until one no longer does', async () => {
    const reads: Array<'fail' | ServerPendingAsk[]> = ['fail', [automationAsk('a1'), automationAsk('a2'), ask('a3')], [ask('a3')],
      [automationAsk('a1'), ask('a3')]];
    let first = true;
    const runList = vi.fn(async () => {
      if (first) { first = false; return { asks: [automationAsk('a1'), automationAsk('a2'), ask('a3')] }; }
      const next = reads.shift()!;
      if (next === 'fail') throw new Error('offline');
      return { asks: next };
    });
    const { root, route } = mountFor({ runList, runTakeOverCase: vi.fn(async () => TAKEN) });
    await route.asksPanel().whenLoaded();
    const cardIds = () => collectByAttr(root, ASK_CARD_ATTR).map((el) => el.getAttribute(ASK_CARD_ATTR));
    takeOverOf(root, 'a1')!.click();
    // The read after it fails: the case was taken over all the same, and its asks are not offered again.
    await vi.waitFor(() => expect(caseTaken(root).hidden).toBe(false));
    await tick();
    expect(cardIds()).toEqual(['a3']);
    // A read that still lists them (it started before the take over) does not bring them back.
    await route.asksPanel().refresh();
    expect(cardIds()).toEqual(['a3']);
    // Once a read no longer lists them they are released, so an ask raised again under the same id would show.
    await route.asksPanel().refresh();
    await route.asksPanel().refresh();
    expect(cardIds()).toEqual(['a1', 'a3']);
    route.dispose();
  });

  it('its card links its case\'s Chat when no card in Chat is found for it: one link', async () => {
    const runList = vi.fn(async () => ({ asks: [
      automationAsk('a1'),
      automationAsk('a2', { chat_plan: { session_id: 'chat 1', plan_id: 'plan-2', changeable: true } }),
    ] }));
    const { root, route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();
    expect(collectByAttr(root, ASK_CARD_CHAT_LINK_ATTR)
      .map((link) => [link.getAttribute(ASK_CARD_CHAT_LINK_ATTR), link.getAttribute('href'), link.textContent]))
      .toEqual([
        ['a1', '#chat/session/chat%201', 'Review in Chat'],
        ['a2', '#chat/session/chat%201/plan/plan-2', 'Change it in Chat'],
      ]);
    route.dispose();
  });

  it('D-410 slice 4b — its card names its case, linked to the case\'s Chat, and links the email its reply answers', async () => {
    const runList = vi.fn(async () => ({ asks: [
      automationAsk('a1', { ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', why: WHY, case_title: 'Quick question',
        record: { kind: 'email', slug: 'work', record_id: 'mail:abc' } } }),
      // A case with no Chat to open: named, not linked.
      automationAsk('a2', { ai_automation: { case_id: 'case_2', why: WHY, case_title: 'Call Ana back' } }),
      // A record of a kind a newer server names, which this app does not know: not linked.
      automationAsk('a3', { ai_automation: { case_id: 'case_3', chat_session_id: 'chat 3', why: WHY,
        record: { kind: 'deal', slug: 'crm', record_id: 'deal_1' } as never } }),
    ] }));
    const { root, route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();
    expect(collectByAttr(root, ASK_CARD_CASE_ATTR)
      .map((el) => [el.getAttribute(ASK_CARD_CASE_ATTR), el.tagName, el.getAttribute('href'), el.textContent]))
      .toEqual([
        ['a1', 'A', '#chat/session/chat%201', 'Its case: “Quick question”'],
        ['a2', 'P', null, 'Its case: “Call Ana back”'],
      ]);
    expect(collectByAttr(root, ASK_CARD_RECORD_LINK_ATTR)
      .map((el) => [el.getAttribute(ASK_CARD_RECORD_LINK_ATTR), el.getAttribute('href'), el.textContent]))
      .toEqual([['a1', '#data/mail/record/work/mail%3Aabc', 'Open the email']]);
    route.dispose();
  });

  it('D-423 — a question about a number that came by email opens that email', async () => {
    const typed_from = { sources: [{ words: 'This number came by email at 10:42.', email: { slug: 'work', record_id: 'mail:abc' } }] };
    const text = '"Type into a web page" is waiting for your approval.\nWrite actions change data outside Recued, so Recued held it for you.\n'
      + 'Technical: recipe type-into-web-page, step type, action dom-write.\n\nThis number came by email at 10:42.\n\nApprove?';
    const { root, route } = mountFor({ runList: vi.fn(async () => ({ asks: [ask('a1', { text, typed_from }), ask('a2')] })) });
    await route.asksPanel().whenLoaded();
    const [from, ...others] = collectByAttr(root, ASK_CARD_TYPED_FROM_ATTR);
    expect(others).toEqual([]);
    expect(collectByAttr(from!, 'href').map((el) => [el.getAttribute('href'), el.textContent])).toEqual([['#data/mail/record/work/mail%3Aabc', 'Open the email']]);
    route.dispose();
  });

  it('D-419 §5.11 — its card names the goal it serves, linked to the goal\'s page', async () => {
    const runList = vi.fn(async () => ({ asks: [ask('a1', { goals: [{ goal_id: 'goal_00001', words: 'Ten new clients' }] }), ask('a2')] }));
    const { root, route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();
    expect(collectByAttr(root, ASK_CARD_GOAL_ATTR).map((el) => [el.tagName, el.getAttribute('href'), el.textContent]))
      .toEqual([['A', '#automation/goals/goal_00001', 'For your goal “Ten new clients”']]);
    route.dispose();
  });

  it('D-410 slice 10, part 3 — a held batch lists each call\'s case by its number, linked to the case\'s Chat', async () => {
    const runList = vi.fn(async () => ({ asks: [
      ask('b1', {
        title: 'Release or hold: Reply to an email, 3 actions',
        text: 'Your AI automation “Front desk” wants to reply to an email 3 times, past its limits.\n\nRelease all 3, or hold them?',
        options: [{ id: 'release', label: 'Release' }, { id: 'hold', label: 'Hold' }],
        held_batch: { calls: [
          { n: 1, case_id: 'case_1', chat_session_id: 'chat 1', case_title: 'Quick question' },
          // A case with no Chat to open: named, not linked.
          { n: 3, case_id: 'case_3', case_title: 'Call Ana back' },
        ] },
      }),
    ] }));
    const { root, route } = mountFor({ runList });
    await route.asksPanel().whenLoaded();
    expect(collectByAttr(root, ASK_CARD_HELD_CALL_ATTR).map((item) => {
      const name = item.children[1]!;
      return [item.getAttribute(ASK_CARD_HELD_CALL_ATTR), name.tagName, name.getAttribute('href'), name.textContent];
    })).toEqual([
      ['1', 'A', '#chat/session/chat%201', '“Quick question”'],
      ['3', 'SPAN', null, '“Call Ana back”'],
    ]);
    route.dispose();
  });

  it('D-410 slice 4b — the case\'s line is as tall as the page\'s other controls', () => {
    expect(APPROVALS_ROUTE_CHROME_STYLES).toMatch(
      /\[data-recued-approvals-route\] a\.rx-ask-card-case \{[^}]*min-height: var\(--wc-control-h\);/u,
    );
  });
});

describe('D-410 slice 4a, part 2\'s last step — every ask of one kind, approved at once from Approvals (§15.5)', () => {
  const WHY = [{ label: 'Case', value: 'Routine' }, { label: 'Action', value: 'Reply, rank 4 of 5' }];
  const REPLY = { key: '["dish_1","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' };
  const TASK = { key: '["dish_1","create_inside","routine"]', words: 'Create inside, in Routine cases, by Front desk' };
  const ofKind = (id: string, kind: { key: string; words: string }, over: Partial<ServerPendingAsk> = {}): ServerPendingAsk => ask(id, {
    title: 'Approve: Reply to an email',
    text: 'Your AI automation wants to reply to an email.\n\n- Case: Routine\n\nApprove?',
    options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
    details: [{ label: 'Reply', value: `Hello from ${id}.`, ai_written: true }],
    ai_automation: { case_id: `case_${id}`, chat_session_id: `chat ${id}`, why: WHY, kind },
    ...over,
  });
  // The cards on the page, by id (the page orders them oldest first).
  const cardIds = (root: FakeEl): Array<string | null> =>
    collectByAttr(root, ASK_CARD_ATTR).map((el) => el.getAttribute(ASK_CARD_ATTR)).sort();
  const rowOf = (root: FakeEl, id: string): FakeEl | undefined => collectByAttr(root, ASK_CARD_ATTR)
    .find((card) => card.getAttribute(ASK_CARD_ATTR) === id)?.children.find((el) => el.attrs.has(APPROVALS_ROUTE_ASK_KIND_ATTR));
  const reviewOf = (root: FakeEl, id: string): FakeEl | undefined =>
    collectByAttr(root, APPROVALS_ROUTE_ASK_KIND_REVIEW_ATTR).find((el) => el.getAttribute(APPROVALS_ROUTE_ASK_KIND_REVIEW_ATTR) === id);
  const said = (root: FakeEl): FakeEl => collectByAttr(root, APPROVALS_ROUTE_KIND_APPROVED_ATTR)[0]!;
  const LISTED = [
    ofKind('a1', REPLY, { created_at: 3_000 }), ofKind('a2', REPLY, { created_at: 1_000 }), ofKind('a3', TASK, { created_at: 2_000 }),
    ask('a4'),
  ];
  type Options = Parameters<typeof openAskKindApproval>[1];

  it('an ask that shares its kind offers to review them all; one alone, a plain ask, one paused or one in flight does not', async () => {
    const runList = vi.fn(async () => ({ asks: [...LISTED, ofKind('a5', REPLY, { paused: { message: 'Paused.', allowed_options: ['deny'] } })] }));
    const { root, route } = mountFor({ runList, runApproveAsksOfKind: vi.fn() });
    await route.asksPanel().whenLoaded();
    for (const id of ['a1', 'a2']) {
      const row = rowOf(root, id)!;
      expect(row.getAttribute(APPROVALS_ROUTE_ASK_KIND_ATTR)).toBe(REPLY.key);
      // The paused one is not counted: no held run is approved until Resume.
      expect(row.children.map((el) => el.textContent)).toEqual(['2 asks of this kind: Reply, in Routine cases, by Front desk.', 'Review all 2']);
      expect(reviewOf(root, id)!.disabled).toBe(false);
    }
    for (const id of ['a3', 'a4', 'a5']) expect(rowOf(root, id), id).toBeUndefined();
    route.dispose();
    // A page with no way to approve them offers none.
    const without = mountFor({ runList });
    await without.route.asksPanel().whenLoaded();
    expect(collectByAttr(without.root, APPROVALS_ROUTE_ASK_KIND_ATTR)).toEqual([]);
    without.route.dispose();
  });

  it('D-410 slice 10 — a notice of a call held for its time is never one of a kind\'s: its card says when its call goes '
    + 'unless you stop it, in place of how long it waited, with its own Stop', async () => {
    const goes_at = Date.now() + 10 * 60_000;
    const notice = ofKind('n1', REPLY, {
      title: 'Goes in 10 minutes: Reply to an email', created_at: 500,
      text: 'Your AI automation wants to reply to an email.\n\n- Case: Routine\n\nThis goes in 10 minutes unless you stop it.',
      options: [{ id: 'stop', label: 'Stop' }, { id: 'stop_all', label: 'Stop all' }],
      ai_automation: { case_id: 'case_a1', chat_session_id: 'chat a1', why: [], notify_first: { goes_at } },
    });
    const runList = vi.fn(async () => ({ asks: [...LISTED, notice] }));
    const { root, route } = mountFor({ runList, runApproveAsksOfKind: vi.fn() });
    await route.asksPanel().whenLoaded();
    for (const id of ['a1', 'a2']) {
      expect(rowOf(root, id)!.children.map((el) => el.textContent)).toEqual(['2 asks of this kind: Reply, in Routine cases, by Front desk.', 'Review all 2']);
    }
    expect(rowOf(root, 'n1')).toBeUndefined();
    const card = collectByAttr(root, ASK_CARD_ATTR).find((el) => el.getAttribute(ASK_CARD_ATTR) === 'n1')!;
    const [goes] = collectByAttr(card, ASK_CARD_GOES_ATTR);
    expect(goes!.textContent).toMatch(/^Goes (at|on) .+ unless you stop it$/u);
    expect(collectByAttr(card, ASK_CARD_AGE_ATTR)).toEqual([]);
    expect(collectByAttr(card, ASK_CARD_OPTION_ATTR).map((el) => el.textContent)).toEqual(['Stop', 'Stop all']);
    // A held call's card keeps its age.
    const held = collectByAttr(root, ASK_CARD_ATTR).find((el) => el.getAttribute(ASK_CARD_ATTR) === 'a1')!;
    expect(collectByAttr(held, ASK_CARD_GOES_ATTR)).toEqual([]);
    expect(collectByAttr(held, ASK_CARD_AGE_ATTR)).toHaveLength(1);
    route.dispose();
  });

  it('an ask being answered, or whose case is being taken over, is not counted while that runs', async () => {
    let failed: () => void = () => {};
    const runSubmitAnswer = vi.fn(() => new Promise<{ ok: true }>((_resolve, reject) => { failed = () => reject(new Error('offline')); }));
    let tookOver: () => void = () => {};
    const runTakeOverCase = vi.fn(() => new Promise<AiAutomationTakeOverResult>((resolve) => {
      tookOver = () => resolve({ case: { case_id: 'case_a1' } as never, withdrawn: 1, drafts: 0, dropped: 0 });
    }));
    const runList = vi.fn(async () => ({ asks: [...LISTED] }));
    const { root, route } = mountFor({ runList, runSubmitAnswer, runTakeOverCase, runApproveAsksOfKind: vi.fn() });
    await route.asksPanel().whenLoaded();
    const cardOf = (id: string): FakeEl => collectByAttr(root, ASK_CARD_ATTR).find((el) => el.getAttribute(ASK_CARD_ATTR) === id)!;
    expect(rowOf(root, 'a1')).toBeDefined();
    expect(rowOf(root, 'a2')).toBeDefined();
    collectByAttr(cardOf('a1'), ASK_CARD_OPTION_ATTR).find((el) => el.getAttribute(ASK_CARD_OPTION_ATTR) === 'approve')!.click();
    await tick();
    expect(runSubmitAnswer).toHaveBeenCalledTimes(1);
    expect(rowOf(root, 'a1')).toBeUndefined();
    expect(rowOf(root, 'a2')).toBeUndefined();
    // The answer failed, so a1 still waits, free again: both are counted once more.
    failed();
    await vi.waitFor(() => expect(rowOf(root, 'a2')).toBeDefined());
    expect(rowOf(root, 'a1')).toBeDefined();
    route.dispose();

    const again = mountFor({ runList, runTakeOverCase, runApproveAsksOfKind: vi.fn() });
    await again.route.asksPanel().whenLoaded();
    collectByAttr(again.root, ASK_CARD_TAKE_OVER_ATTR).find((el) => el.getAttribute(ASK_CARD_TAKE_OVER_ATTR) === 'a1')!.click();
    await tick();
    expect(runTakeOverCase).toHaveBeenCalledTimes(1);
    expect(rowOf(again.root, 'a1')).toBeUndefined();
    expect(rowOf(again.root, 'a2')).toBeUndefined();
    tookOver();
    again.route.dispose();
  });

  it('Review opens the asks of its kind, oldest first; what it approved leaves for good, and the page says so', async () => {
    let listed: ServerPendingAsk[] = [...LISTED];
    const runList = vi.fn(async () => ({ asks: listed }));
    const runApproveAsksOfKind = vi.fn(async (args: { ask_ids: readonly string[] }) => ({ approved: [...args.ask_ids], not_approved: [] }));
    let opened: Options | undefined;
    let answer: AiAutomationAsksApproveResult | undefined;
    const openAskKindApproval = vi.fn(async (_doc: Document, options: Options) => {
      opened = options;
      answer = await options.approve(options.asks.map((each) => each.ask_id));
      return answer;
    });
    const { root, route } = mountFor({ runList, runApproveAsksOfKind, openAskKindApproval });
    await route.asksPanel().whenLoaded();
    expect(said(root).hidden).toBe(true);
    // A read that answers before the server has closed them still lists them.
    reviewOf(root, 'a1')!.click();
    await vi.waitFor(() => expect(cardIds(root)).toEqual(['a3', 'a4']));
    expect(opened!.kind).toEqual(REPLY);
    expect(opened!.asks.map((each) => each.ask_id)).toEqual(['a2', 'a1']);
    expect(opened!.signal?.aborted).toBe(false);
    expect(runApproveAsksOfKind.mock.calls).toEqual([[{ ask_ids: ['a2', 'a1'] }]]);
    expect(runList).toHaveBeenCalledTimes(2);
    expect(said(root).hidden).toBe(false);
    expect(said(root).textContent).toBe('Approved 2 asks: Reply, in Routine cases, by Front desk.');
    expect(said(root).getAttribute('role')).toBe('status');
    // Still listed by a read that started before they closed: kept out, as an answered ask is.
    await route.asksPanel().refresh();
    expect(cardIds(root)).toEqual(['a3', 'a4']);
    listed = [LISTED[2]!, LISTED[3]!];
    await route.asksPanel().refresh();
    expect(cardIds(root)).toEqual(['a3', 'a4']);
    route.dispose();
  });

  it('only what the server approved leaves: one answered or withdrawn first is read again, as it now is', async () => {
    const runList = vi.fn(async () => ({ asks: [...LISTED] }));
    const openAskKindApproval = vi.fn(async (_doc: Document, options: Options) => options.approve(['a2', 'a1']));
    const runApproveAsksOfKind = vi.fn(async () => ({ approved: ['a2'], not_approved: ['a1'] }));
    const { root, route } = mountFor({ runList, runApproveAsksOfKind, openAskKindApproval });
    await route.asksPanel().whenLoaded();
    reviewOf(root, 'a2')!.click();
    await vi.waitFor(() => expect(said(root).hidden).toBe(false));
    expect(said(root).textContent).toBe('Approved 1 ask: Reply, in Routine cases, by Front desk. 1 was answered or withdrawn first.');
    // a1 is not hidden on the page's word: the list read says what became of it (here, still listed).
    await vi.waitFor(() => expect(cardIds(root)).toEqual(['a1', 'a3', 'a4']));
    // Alone of its kind now, it offers no review.
    expect(rowOf(root, 'a1')).toBeUndefined();
    route.dispose();
  });

  it('closed without approving, nothing is sent and focus is back on its button', async () => {
    const runList = vi.fn(async () => ({ asks: [...LISTED] }));
    const runApproveAsksOfKind = vi.fn();
    const openAskKindApproval = vi.fn(async () => null);
    const { doc, root, route } = mountFor({ runList, runApproveAsksOfKind, openAskKindApproval });
    await route.asksPanel().whenLoaded();
    reviewOf(root, 'a1')!.click();
    await tick();
    expect(openAskKindApproval).toHaveBeenCalledTimes(1);
    expect(runApproveAsksOfKind).not.toHaveBeenCalled();
    expect(cardIds(root)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(said(root).hidden).toBe(true);
    expect(doc.activeElement).toBe(reviewOf(root, 'a1'));
    route.dispose();
  });

  it('an approval that fails reads the list again and leaves the selection to say why; nothing is cleared', async () => {
    const runList = vi.fn(async () => ({ asks: [...LISTED] }));
    const runApproveAsksOfKind = vi.fn(async () => { throw new Error('offline'); });
    let failure: unknown;
    const openAskKindApproval = vi.fn(async (_doc: Document, options: Options) => {
      await options.approve(['a2', 'a1']).catch((error: unknown) => { failure = error; });
      return null;
    });
    const { root, route } = mountFor({ runList, runApproveAsksOfKind, openAskKindApproval });
    await route.asksPanel().whenLoaded();
    reviewOf(root, 'a1')!.click();
    await vi.waitFor(() => expect(runList).toHaveBeenCalledTimes(2));
    expect((failure as Error).message).toBe('offline');
    expect(cardIds(root)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(said(root).hidden).toBe(true);
    route.dispose();
  });

  it('while it approves, leaving the page asks first; the page going away closes the selection', async () => {
    const runList = vi.fn(async () => ({ asks: [...LISTED] }));
    let release: (result: AiAutomationAsksApproveResult) => void = () => {};
    const runApproveAsksOfKind = vi.fn(() => new Promise<AiAutomationAsksApproveResult>((resolve) => { release = resolve; }));
    let opened: Options | undefined;
    const openAskKindApproval = vi.fn(async (_doc: Document, options: Options) => { opened = options; return options.approve(['a1']); });
    const { root, route } = mountFor({ runList, runApproveAsksOfKind, openAskKindApproval });
    await route.asksPanel().whenLoaded();
    reviewOf(root, 'a1')!.click();
    await vi.waitFor(() => expect(runApproveAsksOfKind).toHaveBeenCalled());
    expect(route.hasInFlightWork()).toBe(true);
    expect(route.inFlightWorkPrompt()).toBe('Something is still happening here. Leave anyway?');
    // A second review cannot open while one is open.
    reviewOf(root, 'a2')?.click();
    expect(openAskKindApproval).toHaveBeenCalledTimes(1);
    route.dispose();
    expect(opened!.signal?.aborted).toBe(true);
    release({ approved: ['a1'], not_approved: [] });
    await tick();
    expect(route.hasInFlightWork()).toBe(false);
  });

  it('Take over and approving by kind say only the newest outcome', async () => {
    const runList = vi.fn(async () => ({ asks: [...LISTED] }));
    const openAskKindApproval = vi.fn(async (_doc: Document, options: Options) => options.approve(['a2', 'a1']));
    const runApproveAsksOfKind = vi.fn(async (args: { ask_ids: readonly string[] }) => ({ approved: [...args.ask_ids], not_approved: [] }));
    const runTakeOverCase = vi.fn(async () => ({
      case: { case_id: 'case_a3', automation_id: 'dish_1', chat_session_id: 'chat a3', rank: 'routine',
        life: { handed_over: true } as never, variables: {}, actions: [], created_at: 1, updated_at: 2 } as never,
      withdrawn: 1, drafts: 0, dropped: 0,
    }) as AiAutomationTakeOverResult);
    const { root, route } = mountFor({ runList, runApproveAsksOfKind, openAskKindApproval, runTakeOverCase });
    await route.asksPanel().whenLoaded();
    collectByAttr(root, ASK_CARD_TAKE_OVER_ATTR).find((el) => el.getAttribute(ASK_CARD_TAKE_OVER_ATTR) === 'a3')!.click();
    const taken = collectByAttr(root, APPROVALS_ROUTE_CASE_TAKEN_ATTR)[0]!;
    await vi.waitFor(() => expect(taken.hidden).toBe(false));
    reviewOf(root, 'a1')!.click();
    await vi.waitFor(() => expect(said(root).hidden).toBe(false));
    expect(taken.hidden).toBe(true);
    // And the other way round: a case taken over after a kind was approved.
    route.dispose();
    const again = mountFor({ runList, runApproveAsksOfKind, openAskKindApproval, runTakeOverCase });
    await again.route.asksPanel().whenLoaded();
    reviewOf(again.root, 'a1')!.click();
    await vi.waitFor(() => expect(said(again.root).hidden).toBe(false));
    collectByAttr(again.root, ASK_CARD_TAKE_OVER_ATTR).find((el) => el.getAttribute(ASK_CARD_TAKE_OVER_ATTR) === 'a3')!.click();
    const takenAgain = collectByAttr(again.root, APPROVALS_ROUTE_CASE_TAKEN_ATTR)[0]!;
    await vi.waitFor(() => expect(takenAgain.hidden).toBe(false));
    expect(said(again.root).hidden).toBe(true);
    again.route.dispose();
  });
});

describe('D-410 ruling 16, part 5c-3 — Approvals lists the runs waiting for a colleague, with Cancel and no Approve', () => {
  const WAIT = {
    ask_id: 'ask-person-1', run_id: 'run-1', ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create',
    check_id: 'boss', name: 'The boss\'s yes', from: ['boss@acme.test', 'cfo@acme.test'],
    details: [{ label: 'What', value: 'Pay out: payout.create, in Acme payouts' }, { label: 'Amount', value: '125.00 USD' }],
    asked_at: 1_700_000_000_000, expires_at: 1_700_086_400_000, delivered: ['boss@acme.test', 'cfo@acme.test'],
  };
  const textOf = (el: FakeEl): string => el.textContent + el.children.map(textOf).join('');
  type Wait = typeof WAIT & { delivery_error?: string; unread_reply?: { by: string; at: number; text: string };
    wrote_back_at?: number; reminded_at?: number; conversation?: { session_id?: string } };
  const waitsWorld = (waits: Wait[], remind?: PersonWaitsCallers['remind']) => {
    let listed = [...waits];
    const callers = {
      list: vi.fn(async () => ({ waits: listed })),
      cancel: vi.fn(async ({ ask_id }: { ask_id: string }) => {
        const was = listed.some((wait) => wait.ask_id === ask_id);
        listed = listed.filter((wait) => wait.ask_id !== ask_id);
        return { cancelled: was };
      }),
      ...(remind !== undefined ? { remind: vi.fn(remind) } : {}),
    };
    return { callers, mounted: mountFor({ personWaits: callers }) };
  };

  it('says when a colleague\'s reply could not be read, and what was read, still with nothing that approves (2026-12-05)', async () => {
    const { mounted } = waitsWorld([{ ...WAIT, unread_reply: { by: 'boss@acme.test', at: 1_700_000_600_000,
      text: 'approve\n________________\nFrom: Acme' } }]);
    await vi.waitFor(() => expect(firstByAttr(mounted.root, PERSON_WAIT_UNREAD_ATTR)).toBeDefined());
    const line = firstByAttr(mounted.root, PERSON_WAIT_UNREAD_ATTR)!;
    expect(line.getAttribute(PERSON_WAIT_UNREAD_ATTR)).toBe('ask-person-1');
    expect(textOf(line)).toBe(`The reply from boss@acme.test on ${new Date(1_700_000_600_000).toLocaleString(undefined,
      { dateStyle: 'medium', timeStyle: 'short' })} could not be read as an answer: “approve ________________ From: Acme”. `
      + 'They can reply again with just Approve or Do not approve.');
    expect(collectByAttr(firstByAttr(mounted.root, PERSON_WAIT_ATTR)!, ASK_CARD_OPTION_ATTR)).toEqual([]);
    // None when their reply was read, or none came.
    const none = waitsWorld([WAIT]);
    await vi.waitFor(() => expect(firstByAttr(none.mounted.root, PERSON_WAIT_ATTR)).toBeDefined());
    expect(firstByAttr(none.mounted.root, PERSON_WAIT_UNREAD_ATTR)).toBeUndefined();
  });

  it('a colleague who wrote back: no time limit, their words, and what the owner can do; an open page reads it when the notice comes (2026-12-25)', async () => {
    const at = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const listed: Wait[][] = [[WAIT], [{ ...WAIT, wrote_back_at: 1_700_000_600_000, unread_reply: { by: 'boss@acme.test', at: 1_700_000_600_000,
      text: 'Why 400? The contract says 350.' } }]];
    const list = vi.fn(async () => ({ waits: listed.length > 1 ? listed.shift()! : listed[0]! }));
    const mounted = mountFor({ personWaits: { list, cancel: vi.fn(async () => ({ cancelled: true })) } });
    await vi.waitFor(() => expect(firstByAttr(mounted.root, PERSON_WAIT_ATTR)).toBeDefined());
    const words = (): string => textOf(firstByAttr(mounted.root, PERSON_WAIT_ATTR)!);
    expect(words()).toContain(`It waits until ${at(WAIT.expires_at)}; no answer by then refuses the action.`);
    // Another notice reads nothing again; the one that opens this page does.
    mounted.sub!.fire('notification.notify', { kind: 'notification.notify', text: 'A task now matches.', link_url: '#today', cursor: 1 });
    await tick();
    expect(list).toHaveBeenCalledTimes(1);
    mounted.sub!.fire('notification.notify', { kind: 'notification.notify', text: 'boss wrote back', link_url: '#approvals', cursor: 2 });
    await vi.waitFor(() => expect(firstByAttr(mounted.root, PERSON_WAIT_UNREAD_ATTR)).toBeDefined());
    expect(words()).toContain('It waits with no time limit, as they wrote back.');
    expect(words()).not.toContain('no answer by then');
    expect(textOf(firstByAttr(mounted.root, PERSON_WAIT_UNREAD_ATTR)!)).toBe(`boss@acme.test wrote back on ${at(1_700_000_600_000)}: `
      + '“Why 400? The contract says 350.”. Only Approve or Do not approve counts as their answer. If they asked you something, '
      + 'answer them yourself, then remind them.');
    expect(collectByAttr(firstByAttr(mounted.root, PERSON_WAIT_ATTR)!, ASK_CARD_OPTION_ATTR)).toEqual([]);
    mounted.route.dispose();
    mounted.sub!.fire('notification.notify', { kind: 'notification.notify', text: 'later', link_url: '#approvals', cursor: 3 });
    await tick();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('names the check, whom it asked, the action and until when; no Approve, and Cancel asks once more', async () => {
    const { callers, mounted } = waitsWorld([WAIT]);
    await vi.waitFor(() => expect(firstByAttr(mounted.root, PERSON_WAIT_ATTR)).toBeDefined());
    const section = firstByAttr(mounted.root, PERSON_WAITS_ATTR)!;
    expect(section.hidden).toBe(false);
    const item = firstByAttr(section, PERSON_WAIT_ATTR)!;
    expect(item.getAttribute(PERSON_WAIT_ATTR)).toBe('ask-person-1');
    const words = textOf(item);
    expect(words).toContain('The boss\'s yes');
    expect(words).toContain('Asked boss@acme.test or cfo@acme.test on');
    expect(words).toContain('Pay out: payout.create, in Acme payouts');
    expect(words).toContain('125.00 USD');
    expect(words).not.toContain('could not be emailed');
    // ⛔ Nothing in it approves: the owner never answers in the colleague's place.
    expect(collectByAttr(item, ASK_CARD_OPTION_ATTR)).toEqual([]);
    expect(words).not.toMatch(/\bApprove\b/u);
    firstByAttr(item, PERSON_WAIT_CANCEL_ATTR)!.click();
    expect(textOf(firstByAttr(section, PERSON_WAIT_ATTR)!)).toContain('Cancel the wait? The action does not run');
    expect(callers.cancel).not.toHaveBeenCalled();
    // Keep waiting: nothing is cancelled.
    firstByAttr(section, PERSON_WAIT_KEEP_ATTR)!.click();
    expect(firstByAttr(section, PERSON_WAIT_CONFIRM_ATTR)).toBeUndefined();
    firstByAttr(section, PERSON_WAIT_CANCEL_ATTR)!.click();
    firstByAttr(section, PERSON_WAIT_CONFIRM_ATTR)!.click();
    await vi.waitFor(() => expect(firstByAttr(section, PERSON_WAIT_ATTR)).toBeUndefined());
    expect(callers.cancel).toHaveBeenCalledWith({ ask_id: 'ask-person-1' });
    expect(textOf(firstByAttr(section, PERSON_WAITS_NOTE_ATTR)!)).toBe('You stopped waiting: the action did not run.');
    mounted.route.dispose();
  });

  it('says when it could not be emailed, and when it no longer waited; shows nothing when none waits', async () => {
    const unsent = waitsWorld([{ ...WAIT, delivered: [], delivery_error: 'the mailbox could not send' }]);
    await vi.waitFor(() => expect(firstByAttr(unsent.mounted.root, PERSON_WAIT_ATTR)).toBeDefined());
    expect(textOf(firstByAttr(unsent.mounted.root, PERSON_WAIT_ATTR)!))
      .toContain('It could not be emailed yet: the mailbox could not send. Recued tries again each minute.');
    // Answered meanwhile: the cancel finds it no longer waiting, and says so.
    unsent.callers.cancel.mockImplementationOnce(async () => ({ cancelled: false }));
    firstByAttr(unsent.mounted.root, PERSON_WAIT_CANCEL_ATTR)!.click();
    firstByAttr(unsent.mounted.root, PERSON_WAIT_CONFIRM_ATTR)!.click();
    await vi.waitFor(() => expect(firstByAttr(unsent.mounted.root, PERSON_WAITS_NOTE_ATTR)).toBeDefined());
    expect(textOf(firstByAttr(unsent.mounted.root, PERSON_WAITS_NOTE_ATTR)!))
      .toBe('It no longer waited: they answered, or its time ran out.');
    unsent.mounted.route.dispose();
    const none = waitsWorld([]);
    await vi.waitFor(() => expect(none.callers.list).toHaveBeenCalled());
    await tick();
    expect(firstByAttr(none.mounted.root, PERSON_WAITS_ATTR)?.hidden).toBe(true);
    none.mounted.route.dispose();
  });

  it('a server older than colleague waits shows no section; any other failure still says it could not be loaded', async () => {
    // The hosted app is the newest release while a server can be older: 26.11.29 has no colleague waits and answers
    // `unknown_method`. Nothing can wait there, so the section stays hidden (2026-12-14). It said "could not be loaded:
    // This needs a newer Recued server" on every visit to Approvals.
    const failing = (err: Error) => {
      const callers = { list: vi.fn(async (): Promise<{ waits: Wait[] }> => { throw err; }), cancel: vi.fn(async () => ({ cancelled: false })) };
      return { callers, mounted: mountFor({ personWaits: callers }) };
    };
    const older = failing(new RpcError('unknown_method', 'Unknown rpc method: collection.operation.listPersonWaits', undefined,
      'collection.operation.listPersonWaits'));
    await vi.waitFor(() => expect(older.callers.list).toHaveBeenCalled());
    await tick();
    expect(firstByAttr(older.mounted.root, PERSON_WAITS_ATTR)?.hidden).toBe(true);
    expect(firstByAttr(older.mounted.root, PERSON_WAITS_NOTE_ATTR)).toBeUndefined();
    older.mounted.route.dispose();
    // Any other failure is not "none": it is said, as before.
    const broken = failing(new RpcError('bad_request', 'The waits could not be read.', undefined, 'collection.operation.listPersonWaits'));
    await vi.waitFor(() => expect(firstByAttr(broken.mounted.root, PERSON_WAITS_NOTE_ATTR)).toBeDefined());
    const note = firstByAttr(broken.mounted.root, PERSON_WAITS_NOTE_ATTR)!;
    expect(textOf(note)).toContain('What waits for a colleague could not be loaded');
    expect(note.getAttribute(PERSON_WAITS_NOTE_ATTR)).toBe('warn');
    expect(firstByAttr(broken.mounted.root, PERSON_WAITS_ATTR)?.hidden).toBe(false);
    broken.mounted.route.dispose();
  });

  it('ruling 22: a chat call\'s wait opens its chat, not a run; one from a conversation the app cannot open names none', async () => {
    const { mounted } = waitsWorld([{ ...WAIT, ask_id: 'ask-chat', conversation: { session_id: 's1' } },
      { ...WAIT, ask_id: 'ask-telegram', conversation: {} }, WAIT]);
    await vi.waitFor(() => expect(collectByAttr(mounted.root, PERSON_WAIT_ATTR)).toHaveLength(3));
    const [chat, telegram, run] = collectByAttr(mounted.root, PERSON_WAIT_ATTR);
    const open = firstByAttr(chat!, PERSON_WAIT_CHAT_ATTR)!;
    expect(open.getAttribute('href')).toBe('#chat/session/s1');
    expect(textOf(open)).toBe('Open the chat');
    expect(textOf(chat!)).not.toContain('Look at the run');
    expect(firstByAttr(telegram!, PERSON_WAIT_CHAT_ATTR)).toBeUndefined();
    expect(textOf(telegram!)).toContain('From one of your conversations');
    expect(textOf(telegram!)).not.toContain('Look at the run');
    expect(textOf(run!)).toContain('Look at the run');
    expect(firstByAttr(run!, PERSON_WAIT_CHAT_ATTR)).toBeUndefined();
    mounted.route.dispose();
  });

  it('slice 1c: Remind emails them again and says so, or when it can again, or why not; never once it is not emailed', async () => {
    const outcomes = [
      { reminded: false as const, why: 'too_soon' as const, next_at: 1_700_003_600_000 },
      { reminded: true as const, sent: 2 },
      { reminded: false as const, why: 'not_sent' as const, failed: 'No email connection to send from.' },
    ];
    const { callers, mounted } = waitsWorld([{ ...WAIT, reminded_at: 1_700_000_900_000 }], async () => outcomes.shift()!);
    await vi.waitFor(() => expect(firstByAttr(mounted.root, PERSON_WAIT_REMIND_ATTR)).toBeDefined());
    const at = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    expect(textOf(firstByAttr(mounted.root, PERSON_WAIT_ATTR)!)).toContain(`You reminded them on ${at(1_700_000_900_000)}.`);
    const note = async (): Promise<string> => {
      await vi.waitFor(() => expect(firstByAttr(mounted.root, PERSON_WAITS_NOTE_ATTR)).toBeDefined());
      return textOf(firstByAttr(mounted.root, PERSON_WAITS_NOTE_ATTR)!);
    };
    firstByAttr(mounted.root, PERSON_WAIT_REMIND_ATTR)!.click();
    expect(await note()).toBe(`You can remind them again from ${at(1_700_003_600_000)}.`);
    expect(callers.remind).toHaveBeenCalledWith({ ask_id: 'ask-person-1' });
    firstByAttr(mounted.root, PERSON_WAIT_REMIND_ATTR)!.click();
    await vi.waitFor(async () => expect(await note()).toBe('Reminded them by email.'));
    firstByAttr(mounted.root, PERSON_WAIT_REMIND_ATTR)!.click();
    await vi.waitFor(async () => expect(await note()).toBe('The reminder could not be emailed: No email connection to send from.'));
    expect(firstByAttr(mounted.root, PERSON_WAITS_NOTE_ATTR)!.getAttribute(PERSON_WAITS_NOTE_ATTR)).toBe('warn');
    // ⛔ Still nothing that approves.
    expect(textOf(firstByAttr(mounted.root, PERSON_WAIT_ATTR)!)).not.toMatch(/\bApprove\b/u);
    mounted.route.dispose();
    // Not emailed to anyone yet (the sweep's), or no reminders on this server: no Remind.
    const unsent = waitsWorld([{ ...WAIT, delivered: [] }], async () => ({ reminded: true, sent: 1 }));
    await vi.waitFor(() => expect(firstByAttr(unsent.mounted.root, PERSON_WAIT_ATTR)).toBeDefined());
    expect(firstByAttr(unsent.mounted.root, PERSON_WAIT_REMIND_ATTR)).toBeUndefined();
    unsent.mounted.route.dispose();
    const bare = waitsWorld([WAIT]);
    await vi.waitFor(() => expect(firstByAttr(bare.mounted.root, PERSON_WAIT_ATTR)).toBeDefined());
    expect(firstByAttr(bare.mounted.root, PERSON_WAIT_REMIND_ATTR)).toBeUndefined();
    bare.mounted.route.dispose();
  });

  it('Refresh reads the waits again', async () => {
    const { callers, mounted } = waitsWorld([WAIT]);
    await vi.waitFor(() => expect(callers.list).toHaveBeenCalledTimes(1));
    firstByAttr(mounted.root, APPROVALS_ROUTE_REFRESH_ATTR)!.click();
    await vi.waitFor(() => expect(callers.list).toHaveBeenCalledTimes(2));
    mounted.route.dispose();
  });
});


describe('D-410 ruling 23, step 23f — an ask shown here that left unanswered says why', () => {
  it('names it with its reason in a status line above the list until the owner dismisses it', async () => {
    let asks = [ask('a-old', { title: 'Approve: Pay the bill' }), ask('a-other')];
    const runList = vi.fn(async () => ({ asks }));
    const { root, route, sub } = mountFor({ runApprovalList: vi.fn(async () => ({ approvals: [] })),
      runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })), runList });
    await route.whenLoaded();
    const line = collectByAttr(root, APPROVALS_ROUTE_CLOSED_ATTR)[0]!;
    expect(line.hidden).toBe(true);
    expect(line.getAttribute('role')).toBe('status');
    // Answered elsewhere: it leaves the list and nothing is said.
    asks = asks.filter((row) => row.ask_id !== 'a-other');
    sub!.fire('notification.ask_closed', { kind: 'notification.ask_closed', ask_id: 'a-other' });
    await tick();
    expect(line.hidden).toBe(true);
    // Replaced: it leaves the list, saying why.
    asks = [];
    sub!.fire('notification.ask_closed', { kind: 'notification.ask_closed', ask_id: 'a-old', note: 'Replaced by a newer version.' });
    await tick();
    await route.asksPanel().whenLoaded();
    expect(line.hidden).toBe(false);
    expect(line.children[0]!.textContent).toBe('Approve: Pay the bill — Replaced by a newer version.');
    expect(collectByAttr(root, APPROVALS_ROUTE_FOCUS_ATTR).map((card) => card.getAttribute(APPROVALS_ROUTE_FOCUS_ATTR)))
      .not.toContain('a-old');
    const dismiss = collectByAttr(line, APPROVALS_ROUTE_CLOSED_DISMISS_ATTR)[0]!;
    expect(dismiss.textContent).toBe('Dismiss');
    dismiss.click();
    expect(line.hidden).toBe(true);
    expect(line.children).toHaveLength(0);
    route.dispose();
  });
});

describe('the owner asks what an approval hides (2026-12-28)', () => {
  it('its card shows it on this page, the others stay covered, and it covers it again', async () => {
    const hiding = (id: string) => ask(id, { text: `"Set up ${id}" is waiting for your approval.\nThis stays in Recued.\nTechnical: recipe r, step s, action a.`, details: [{ label: 'Password', value: HIDDEN_SECRET_VALUE }] });
    const runAskHiddenValues = vi.fn(async ({ ask_id }: { ask_id: string }) => ({ details: [{ label: 'Password', value: `sesame-${ask_id}` }] }));
    const { root, route, runSubmitAnswer } = mountFor({ runApprovalList: vi.fn(async () => ({ approvals: [] })), runApprovalSubscribe: vi.fn(async () => ({ approvals: [], seq: 1 })),
      runList: vi.fn(async () => ({ asks: [hiding('a1'), hiding('a2')] })), runAskHiddenValues });
    await route.whenLoaded();
    const buttons = () => collectByAttr(root, ASK_CARD_SHOW_HIDDEN_ATTR), said = () => JSON.stringify(collectByAttr(root, ASK_CARD_SUMMARY_ATTR).map((rows) => rows.children.map((row) => row.children.map((cell) => cell.textContent))));
    expect(buttons().map((button) => button.textContent)).toEqual(['Show hidden values', 'Show hidden values']);
    buttons()[0]!.click();
    await tick();
    expect(runAskHiddenValues.mock.calls).toEqual([[{ ask_id: 'a1' }]]);
    expect(said()).toContain('sesame-a1');
    expect(said()).not.toContain('sesame-a2');
    expect(buttons().map((button) => button.textContent)).toEqual(['Hide them again', 'Show hidden values']);
    buttons()[0]!.click();
    await tick();
    expect(said()).not.toContain('sesame-');
    expect(runSubmitAnswer).not.toHaveBeenCalled();
    route.dispose();
  });
});
