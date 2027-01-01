/** D-174 - global top-bar approval attention popover. */

import { describe, expect, it, vi } from 'vitest';
import { HIDDEN_SECRET_VALUE, RpcError } from '@recued/contracts';
import { formatGoesAt } from '@recued/ui-shared/approval-card';
import type {
  AiAutomationTakeOverResult,
  ConnectionCredentialPostSafeStopVerificationSummary,
  ConnectionView,
  ServerPendingApproval,
  ServerPendingAsk,
} from '@recued/contracts';

import {
  ATTENTION_CLOSE_BUTTON_ATTR,
  ATTENTION_CHAT_PLAN_LINK_ATTR,
  ATTENTION_CHAT_PLAN_RESOLUTION_ATTR,
  ATTENTION_CHAT_PLAN_RESOLUTION_ANNOUNCER_ATTR,
  ATTENTION_CONNECTION_RECOVERY_REVIEW_ATTR,
  ATTENTION_CONNECTION_RECOVERY_LINK_ATTR,
  ATTENTION_CONNECTIONS_LINK_ATTR,
  ATTENTION_DIALOG_ATTR,
  ATTENTION_ERROR_ANNOUNCER_ATTR,
  ATTENTION_GATEWAY_ASK_CASE_ATTR,
  ATTENTION_GATEWAY_ASK_GOAL_ATTR,
  ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR,
  ATTENTION_GATEWAY_ASK_CHAT_LINK_ATTR,
  ATTENTION_GATEWAY_ASK_DETAILS_ATTR,
  ATTENTION_GATEWAY_ASK_HIDDEN_ATTR,
  ATTENTION_GATEWAY_ASK_GOES_ATTR,
  ATTENTION_GATEWAY_ASK_PAUSED_ATTR,
  ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR,
  ATTENTION_GATEWAY_ASK_EMAIL_CODE_ATTR,
  ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR,
  ATTENTION_GATEWAY_ASK_CONFIRM_ATTR,
  ATTENTION_GATEWAY_ASK_ROW_ATTR,
  ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR,
  ATTENTION_GATEWAY_ASK_WHY_ATTR,
  ATTENTION_CASE_TAKEN_ATTR,
  ATTENTION_INACTIVE_PROFILE_RECOVERY_ATTR,
  ATTENTION_RECOVERY_EXCURSION_RETURN_ATTR,
  ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
  ATTENTION_RECOVERY_INTENT_CONTINUATION_ATTR,
  ATTENTION_RECOVERY_INTENT_EXPIRY_HANDOFF_ATTR,
  ATTENTION_RECOVERY_INTENT_SERVER_OUTCOME_ATTR,
  ATTENTION_RECOVERY_INTENT_SERVER_STATE_ATTR,
  ATTENTION_SEE_ALL_LINK_ATTR,
  ATTENTION_TOPBAR_HOST_ATTR,
  ATTENTION_TOPBAR_STYLES,
  ATTENTION_TOPBAR_STYLES_MARKER,
  mountApprovalAttentionPopover,
  type AttentionInactiveConnectionRecoveryHint,
  type AttentionRecoveryExcursionReturn,
  type AttentionRecoveryIntentContinuation,
  type AttentionRecoveryIntentExpiryHandoff,
  type ApprovalAttentionPopoverMount,
} from '../attention/approval-attention-popover.js';
import type {
  ApprovalChangedSubscriber,
  ApprovalListCaller,
  ApprovalResolveCaller,
  ApprovalSubscribeCaller,
} from '../approvals/bootstrap-approvals-route.js';
import type {
  AsksListCaller,
  AsksSubmitAnswerCaller,
} from '../approvals/asks-panel.js';
import type { ConnectionsEnrollListCaller } from '../settings/connections-enroll-panel.js';
import type {
  PendingChatPlan,
  PendingChatPlanResolution,
} from '../approvals/pending-chat-plans-store.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import type { WebclientReconnectSubscriber } from '../realtime/connection-status.js';

interface FakeEl extends HTMLElement {
  attrs: Map<string, string>;
  childList: FakeEl[];
  parentRef: FakeEl | null;
  listeners: Map<string, Set<(event: Event) => void>>;
  /** `at` where the time and the place of the click matter. */
  fireAction(attrs: Record<string, string>, at?: Partial<MouseEvent>): void;
}

interface FakeDoc {
  head: HTMLHeadElement;
  styleElements: FakeEl[];
  listeners: Map<string, Set<(event: Event) => void>>;
  createElement(tag: string): FakeEl;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  fire(type: string, event: Event): void;
}

const makeFakeEl = (tag: string): FakeEl => {
  let html = '';
  let text = '';
  const attrs = new Map<string, string>();
  const childList: FakeEl[] = [];
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const el: Partial<FakeEl> = {
    tagName: tag.toUpperCase(),
    attrs,
    childList,
    parentRef: null,
    listeners,
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
    },
    get textContent() {
      return text;
    },
    set textContent(value: string) {
      text = value;
    },
    setAttribute(name, value) {
      attrs.set(name, value);
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    contains(candidate: Node | null) {
      if (candidate === (el as FakeEl)) return true;
      return childList.some((child) => child.contains(candidate));
    },
    appendChild: ((child: FakeEl): FakeEl => {
      childList.push(child);
      child.parentRef = el as FakeEl;
      return child;
    }) as unknown as HTMLElement['appendChild'],
    removeChild: ((child: FakeEl): FakeEl => {
      const idx = childList.indexOf(child);
      if (idx < 0) throw new Error('removeChild: not a child');
      childList.splice(idx, 1);
      child.parentRef = null;
      return child;
    }) as unknown as HTMLElement['removeChild'],
    remove: (): void => {
      const parent = el.parentRef;
      if (parent === null || parent === undefined) return;
      const idx = parent.childList.indexOf(el as FakeEl);
      if (idx >= 0) parent.childList.splice(idx, 1);
      el.parentRef = null;
    },
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn as (event: Event) => void);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      listeners.get(type)?.delete(fn as (event: Event) => void);
    },
    fireAction(actionAttrs, at) {
      const actionTarget = {
        getAttribute(name: string): string | null {
          return actionAttrs[name] ?? null;
        },
        closest(selector: string) {
          return selector === '[data-action]' ? actionTarget : null;
        },
      };
      const event = {
        target: actionTarget,
        preventDefault: vi.fn(),
        ...at,
      } as unknown as Event;
      for (const fn of listeners.get('click') ?? []) fn(event);
    },
  };
  return el as FakeEl;
};

const makeFakeDocument = (): FakeDoc => {
  const styleElements: FakeEl[] = [];
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const matchSelector = (sel: string): { tag: string; attr: string } | null => {
    const m = sel.match(/^([\w-]+)\[([\w-]+)\]$/);
    return m === null ? null : { tag: m[1]!.toUpperCase(), attr: m[2]! };
  };
  const head: Partial<HTMLHeadElement> = {
    querySelector(selector: string) {
      const parsed = matchSelector(selector);
      if (parsed === null) return null;
      return (
        styleElements.find(
          (s) => s.tagName === parsed.tag && s.attrs.has(parsed.attr),
        ) ?? null
      );
    },
    appendChild: ((el: FakeEl): FakeEl => {
      styleElements.push(el);
      return el;
    }) as unknown as HTMLHeadElement['appendChild'],
  };
  return {
    head: head as HTMLHeadElement,
    styleElements,
    listeners,
    createElement: (tag: string): FakeEl => makeFakeEl(tag),
    addEventListener: (type, listener): void => {
      const byType = listeners.get(type) ?? new Set();
      byType.add(listener);
      listeners.set(type, byType);
    },
    removeEventListener: (type, listener): void => {
      listeners.get(type)?.delete(listener);
    },
    fire: (type, event): void => {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
    },
  };
};

const firstByAttr = (root: FakeEl, attr: string): FakeEl | undefined => {
  if (root.attrs.has(attr)) return root;
  for (const child of root.childList) {
    const found = firstByAttr(child, attr);
    if (found !== undefined) return found;
  }
  return undefined;
};

const approval = (
  id: string,
  overrides: Partial<ServerPendingApproval> = {},
): ServerPendingApproval => ({
  approval_id: id,
  recipe_id: `recipe-${id}`,
  step_id: `step-${id}`,
  ingredient_slug: 'mail-send',
  risk_tier: 'write',
  description: `Send follow-up ${id}`,
  resolved_input: { to: `${id}@example.com` },
  created_at: 1_700_000_000_000,
  timeout_at: 1_700_000_300_000,
  initiator_instance: 'laptop',
  ...overrides,
});

const ask = (
  id: string,
  overrides: Partial<ServerPendingAsk> = {},
): ServerPendingAsk => ({
  ask_id: id,
  title: `Gateway write approval ${id}`,
  text: `Allow gateway write ${id}?`,
  options: [
    { id: 'approve', label: 'Approve' },
    { id: 'reject', label: 'Reject' },
  ],
  created_at: 1_700_000_000_500,
  ...overrides,
});

const connection = (
  name: string,
  overrides: Partial<ConnectionView> = {},
): ConnectionView => ({
  kind: 'api',
  name,
  display_name: name,
  updated_at: 1,
  auth_type: 'bearer',
  ...overrides,
});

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
    on: on as BroadcastSubscriber['on'],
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
    fire: (seq: number, pending_count: number): void => {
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

const makeFakeRecoverySubscribe = () => {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fire: (): void => {
      for (const listener of [...listeners]) listener();
    },
    listenerCount: (): number => listeners.size,
  };
};

const tick = async (n = 6): Promise<void> => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};
const nextTask = (): Promise<void> => new Promise((resolve) => {
  globalThis.setTimeout(resolve, 0);
});

const mountFor = (
  opts: {
    rows?: () => ReadonlyArray<ServerPendingApproval>;
    asks?: () => ReadonlyArray<ServerPendingAsk>;
    runApprovalList?: ApprovalListCaller;
    runApprovalResolve?: ApprovalResolveCaller;
    runApprovalSubscribe?: ApprovalSubscribeCaller;
    runPendingAsksList?: AsksListCaller;
    runPendingAskSubmitAnswer?: AsksSubmitAnswerCaller;
    runConnectionRecoveryList?: ConnectionsEnrollListCaller;
    connectionRecoveryProfile?: { id: string; label: string };
    inactiveConnectionRecoveryHints?: ReadonlyArray<
      AttentionInactiveConnectionRecoveryHint
    >;
    onReviewInactiveConnectionRecovery?: (
      profileId: string,
    ) => 'opened' | 'missing' | 'unavailable';
    initialConnectionRecoveryReview?: { serverProfileId: string };
    onConnectionRecoverySnapshot?: (snapshot: {
      serverProfileId: string;
      hasRecoveries: boolean;
      observedAt: number;
    }) => void;
    onConnectionRecoveryReviewSettled?: (profileId: string) => void;
    onConnectionRecoveryReviewDismissed?: (profileId: string) => void;
    initialRecoveryExcursionReturn?: AttentionRecoveryExcursionReturn;
    onReviewRecoveryExcursionReturn?: (
      profileId: string,
    ) => 'opened' | 'missing' | 'unavailable';
    onDismissRecoveryExcursionReturn?: (profileId: string) => void;
    initialRecoveryIntentContinuation?: AttentionRecoveryIntentContinuation;
    onResumeRecoveryIntentContinuation?: (
      continuation: AttentionRecoveryIntentContinuation,
    ) => 'started' | 'missing' | 'unavailable';
    onReviewRecoveryIntentContinuation?: (
      continuation: AttentionRecoveryIntentContinuation,
    ) => 'started' | 'missing' | 'unavailable';
    onRemediateRecoveryIntentConnection?: (
      continuation: AttentionRecoveryIntentContinuation,
    ) => 'started' | 'missing' | 'unavailable';
    onReviewRecoveryIntentServer?: (
      continuation: AttentionRecoveryIntentContinuation,
    ) => 'started' | 'missing' | 'unavailable';
    onResolveRecoveryIntentReview?: (
      continuation: AttentionRecoveryIntentContinuation,
    ) => 'started' | 'missing' | 'unavailable';
    onKeepRecoveryIntentReviewBlocked?: (
      continuation: AttentionRecoveryIntentContinuation,
    ) => 'started' | 'missing' | 'unavailable';
    onDeferRecoveryIntentVerification?: (
      continuation: AttentionRecoveryIntentContinuation,
    ) => 'started' | 'missing' | 'unavailable';
    initialRecoveryIntentExpiryHandoff?:
      AttentionRecoveryIntentExpiryHandoff;
    onReviewRecoveryIntentExpiryHandoff?: (
      handoff: AttentionRecoveryIntentExpiryHandoff,
    ) => 'started' | 'missing' | 'unavailable';
    onDismissRecoveryIntentExpiryHandoff?: () => void;
    onDismissRecoveryIntentContinuation?: () => void;
    now?: () => number;
    recoverySubscription?: ReturnType<typeof makeFakeRecoverySubscribe>;
    chatPlans?: {
      list(): ReadonlyArray<PendingChatPlan>;
      subscribe(listener: () => void): () => void;
    };
    runChatPlanResolve?: (args: {
      plan_id: string;
      decision: 'approve' | 'reject';
    }) => Promise<unknown>;
    runTakeOverCase?: (args: { case_id: string }) => Promise<AiAutomationTakeOverResult>;
    reconnect?: ReturnType<typeof makeFakeReconnect>;
  } = {},
): {
  doc: FakeDoc;
  root: FakeEl;
  topbar: FakeEl;
  handle: ApprovalAttentionPopoverMount;
  runApprovalList: ApprovalListCaller;
  runApprovalResolve: ApprovalResolveCaller;
  runApprovalSubscribe: ApprovalSubscribeCaller;
  runPendingAsksList: AsksListCaller;
  runPendingAskSubmitAnswer: AsksSubmitAnswerCaller;
  runConnectionRecoveryList?: ConnectionsEnrollListCaller;
  approvalChanged: ReturnType<typeof makeFakeApprovalChanged>;
  sub: ReturnType<typeof makeFakeSubscriber>;
} => {
  const doc = makeFakeDocument();
  const root = doc.createElement('div');
  const rows = opts.rows ?? (() => [approval('ap-1')]);
  const asks = opts.asks ?? (() => []);
  const runApprovalList =
    opts.runApprovalList ?? vi.fn(async () => ({ approvals: rows() }));
  const runApprovalResolve =
    opts.runApprovalResolve
    ?? vi.fn(async (args) => ({
      approval_id: args.approval_id,
      accepted: true as const,
    }));
  const runApprovalSubscribe =
    opts.runApprovalSubscribe
    ?? vi.fn(async () => ({ approvals: rows(), seq: 1 }));
  const runPendingAsksList =
    opts.runPendingAsksList ?? vi.fn(async () => ({ asks: asks() }));
  const runPendingAskSubmitAnswer =
    opts.runPendingAskSubmitAnswer
    ?? vi.fn(async () => ({ ok: true as const }));
  const approvalChanged = makeFakeApprovalChanged();
  const sub = makeFakeSubscriber();
  const handle = mountApprovalAttentionPopover({
    host: root as unknown as HTMLElement,
    document: doc as unknown as Document,
    runApprovalList,
    runApprovalResolve,
    runApprovalSubscribe,
    runPendingAsksList,
    runPendingAskSubmitAnswer,
    onApprovalChanged: approvalChanged.on,
    subscribe: sub.on,
    ...(opts.chatPlans ? { chatPlans: opts.chatPlans } : {}),
    ...(opts.runChatPlanResolve
      ? { runChatPlanResolve: opts.runChatPlanResolve }
      : {}),
    ...(opts.runTakeOverCase ? { runTakeOverCase: opts.runTakeOverCase } : {}),
    ...(opts.reconnect ? { reconnect: opts.reconnect.subscribe } : {}),
    ...(opts.runConnectionRecoveryList
      ? {
          runConnectionRecoveryList: opts.runConnectionRecoveryList,
          connectionRecoveryProfile: opts.connectionRecoveryProfile ?? {
            id: 'profile-home',
            label: 'Home server',
          },
          connectionRecoveryHref: ({ serverProfileId, kind, name }) =>
            `#connections/others/finish-recovery/profile/${serverProfileId}/${kind}/${name}`,
        }
      : {}),
    ...(opts.recoverySubscription
      ? {
          subscribeConnectionRecovery:
            opts.recoverySubscription.subscribe,
        }
      : {}),
    ...(opts.inactiveConnectionRecoveryHints !== undefined
      ? {
          inactiveConnectionRecoveryHints:
            opts.inactiveConnectionRecoveryHints,
        }
      : {}),
    ...(opts.onReviewInactiveConnectionRecovery !== undefined
      ? {
          onReviewInactiveConnectionRecovery:
            opts.onReviewInactiveConnectionRecovery,
        }
      : {}),
    ...(opts.initialConnectionRecoveryReview !== undefined
      ? {
          initialConnectionRecoveryReview:
            opts.initialConnectionRecoveryReview,
        }
      : {}),
    ...(opts.onConnectionRecoverySnapshot !== undefined
      ? { onConnectionRecoverySnapshot: opts.onConnectionRecoverySnapshot }
      : {}),
    ...(opts.onConnectionRecoveryReviewSettled !== undefined
      ? {
          onConnectionRecoveryReviewSettled:
            opts.onConnectionRecoveryReviewSettled,
        }
      : {}),
    ...(opts.onConnectionRecoveryReviewDismissed !== undefined
      ? {
          onConnectionRecoveryReviewDismissed:
            opts.onConnectionRecoveryReviewDismissed,
        }
      : {}),
    ...(opts.initialRecoveryExcursionReturn !== undefined
      ? {
          initialRecoveryExcursionReturn:
            opts.initialRecoveryExcursionReturn,
        }
      : {}),
    ...(opts.onReviewRecoveryExcursionReturn !== undefined
      ? {
          onReviewRecoveryExcursionReturn:
            opts.onReviewRecoveryExcursionReturn,
        }
      : {}),
    ...(opts.onDismissRecoveryExcursionReturn !== undefined
      ? {
          onDismissRecoveryExcursionReturn:
            opts.onDismissRecoveryExcursionReturn,
        }
      : {}),
    ...(opts.initialRecoveryIntentContinuation !== undefined
      ? {
          initialRecoveryIntentContinuation:
            opts.initialRecoveryIntentContinuation,
        }
      : {}),
    ...(opts.onResumeRecoveryIntentContinuation !== undefined
      ? {
          onResumeRecoveryIntentContinuation:
            opts.onResumeRecoveryIntentContinuation,
        }
      : {}),
    ...(opts.onReviewRecoveryIntentContinuation !== undefined
      ? {
          onReviewRecoveryIntentContinuation:
            opts.onReviewRecoveryIntentContinuation,
        }
      : {}),
    ...(opts.onRemediateRecoveryIntentConnection !== undefined
      ? {
          onRemediateRecoveryIntentConnection:
            opts.onRemediateRecoveryIntentConnection,
        }
      : {}),
    ...(opts.onReviewRecoveryIntentServer !== undefined
      ? {
          onReviewRecoveryIntentServer:
            opts.onReviewRecoveryIntentServer,
        }
      : {}),
    ...(opts.onResolveRecoveryIntentReview !== undefined
      ? {
          onResolveRecoveryIntentReview:
            opts.onResolveRecoveryIntentReview,
        }
      : {}),
    ...(opts.onKeepRecoveryIntentReviewBlocked !== undefined
      ? {
          onKeepRecoveryIntentReviewBlocked:
            opts.onKeepRecoveryIntentReviewBlocked,
        }
      : {}),
    ...(opts.onDeferRecoveryIntentVerification !== undefined
      ? {
          onDeferRecoveryIntentVerification:
            opts.onDeferRecoveryIntentVerification,
        }
      : {}),
    ...(opts.initialRecoveryIntentExpiryHandoff !== undefined
      ? {
          initialRecoveryIntentExpiryHandoff:
            opts.initialRecoveryIntentExpiryHandoff,
        }
      : {}),
    ...(opts.onReviewRecoveryIntentExpiryHandoff !== undefined
      ? {
          onReviewRecoveryIntentExpiryHandoff:
            opts.onReviewRecoveryIntentExpiryHandoff,
        }
      : {}),
    ...(opts.onDismissRecoveryIntentExpiryHandoff !== undefined
      ? {
          onDismissRecoveryIntentExpiryHandoff:
            opts.onDismissRecoveryIntentExpiryHandoff,
        }
      : {}),
    ...(opts.onDismissRecoveryIntentContinuation !== undefined
      ? {
          onDismissRecoveryIntentContinuation:
            opts.onDismissRecoveryIntentContinuation,
        }
      : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
  });
  const topbar = firstByAttr(root, ATTENTION_TOPBAR_HOST_ATTR);
  if (topbar === undefined) throw new Error('topbar not mounted');
  return {
    doc,
    root,
    topbar,
    handle,
    runApprovalList,
    runApprovalResolve,
    runApprovalSubscribe,
    runPendingAsksList,
    runPendingAskSubmitAnswer,
    ...(opts.runConnectionRecoveryList
      ? { runConnectionRecoveryList: opts.runConnectionRecoveryList }
      : {}),
    approvalChanged,
    sub,
  };
};

describe('D-174 - approval attention top-bar adapter', () => {
  it('mounts a bell, one plain-language queue, and the full-queue handoff', async () => {
    const rows = [approval('ap-1'), approval('ap-2')];
    const { doc, topbar, handle, runApprovalList, runApprovalSubscribe } =
      mountFor({ rows: () => rows });
    await handle.whenLoaded();

    expect(runApprovalList).toHaveBeenCalledTimes(1);
    expect(runApprovalSubscribe).toHaveBeenCalledTimes(1);
    expect(topbar.innerHTML).toContain('top-bar-attention-badge');
    expect(topbar.innerHTML).toContain('top-bar-attention-bell');
    expect(topbar.innerHTML).not.toContain('⚠');
    expect(topbar.innerHTML).toContain('>2<');
    expect(doc.styleElements).toHaveLength(1);
    expect(doc.styleElements[0]!.attrs.has(ATTENTION_TOPBAR_STYLES_MARKER))
      .toBe(true);
    expect(doc.styleElements[0]!.textContent).toBe(ATTENTION_TOPBAR_STYLES);
    expect(ATTENTION_TOPBAR_STYLES).toMatch(
      /\.attention-popover-close\s*\{[^}]*width:\s*36px;[^}]*height:\s*36px/s,
    );
    expect(ATTENTION_TOPBAR_STYLES).toMatch(
      /\.attention-row-action\s*\{[^}]*min-height:\s*36px/s,
    );
    expect(ATTENTION_TOPBAR_STYLES).toMatch(
      /\.webclient-attention-footer a\s*\{[^}]*min-height:\s*36px/s,
    );

    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(handle.isOpen()).toBe(true);
    expect(topbar.innerHTML).toContain(ATTENTION_DIALOG_ATTR);
    expect(topbar.innerHTML).toContain(ATTENTION_CLOSE_BUTTON_ATTR);
    expect(topbar.innerHTML).toContain('2 items are waiting for you.');
    expect(topbar.innerHTML).not.toContain('Other notifications');
    expect(topbar.innerHTML).not.toContain('role="tablist"');
    expect(topbar.innerHTML).toContain('data-action="approval-decide-server"');
    expect(topbar.innerHTML).toContain(
      '<h3 class="attention-row-title">Send follow-up ap-1</h3>',
    );
    expect(topbar.innerHTML).toContain('Approval &middot; Mail send &middot; Changes data');
    expect(topbar.innerHTML).toContain(
      'aria-label="Approve: Send follow-up ap-1"',
    );
    expect(topbar.innerHTML).toContain('data-action="open-approvals"');
    expect(topbar.innerHTML).toContain(ATTENTION_SEE_ALL_LINK_ATTR);
    expect(topbar.innerHTML).toContain('Open approvals');
    handle.dispose();
  });

  it('closes from the header, Escape, outside click, focus departure, and full-queue handoff', async () => {
    const { doc, root, topbar, handle } = mountFor();
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({ 'data-action': 'close-attention' });
    expect(handle.isOpen()).toBe(false);

    topbar.fireAction({ 'data-action': 'open-attention' });
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    doc.fire('keydown', {
      key: 'Escape',
      preventDefault,
      stopPropagation,
    } as unknown as KeyboardEvent);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(handle.isOpen()).toBe(false);

    topbar.fireAction({ 'data-action': 'open-attention' });
    doc.fire('click', { target: root } as unknown as MouseEvent);
    expect(handle.isOpen()).toBe(false);

    topbar.fireAction({ 'data-action': 'open-attention' });
    doc.fire('focusin', { target: root } as unknown as FocusEvent);
    await nextTask();
    expect(handle.isOpen()).toBe(false);

    // Another shell surface can open Attention from its own click handler.
    // That same event must not bubble into the outside-click closer and undo
    // the handoff before the dialog is painted.
    handle.open();
    doc.fire('click', { target: root } as unknown as MouseEvent);
    expect(handle.isOpen()).toBe(true);
    await nextTask();
    doc.fire('click', { target: root } as unknown as MouseEvent);
    expect(handle.isOpen()).toBe(false);

    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({ 'data-action': 'open-approvals' });
    await tick();
    expect(handle.isOpen()).toBe(false);
    expect(topbar.innerHTML).not.toContain(ATTENTION_DIALOG_ATTR);
    handle.dispose();
  });

  it('counts pending notification.pending_asks entries in the top-bar badge', async () => {
    const { topbar, handle, runPendingAsksList } = mountFor({
      rows: () => [],
      asks: () => [ask('gw-1')],
    });
    await handle.whenLoaded();

    expect(runPendingAsksList).toHaveBeenCalledTimes(1);
    expect(handle.getApprovals()).toEqual([]);
    expect(handle.getAsks().map((row) => row.ask_id)).toEqual(['gw-1']);
    expect(topbar.innerHTML).toContain('top-bar-attention-badge');
    expect(topbar.innerHTML).toContain('>1<');
    handle.dispose();
  });

  it('surfaces every authoritative post-ack recovery with exact, privacy-safe Connections handoffs', async () => {
    const reconnect = makeFakeReconnect();
    const recoverySubscription = makeFakeRecoverySubscribe();
    const connections = [
      connection('billing-crm', {
        display_name: 'Billing CRM',
        updated_at: 11,
      }),
      connection('research-bridge', {
        kind: 'mcp',
        display_name: 'Research bridge',
        updated_at: 22,
      }),
    ];
    let recoveries: ConnectionCredentialPostSafeStopVerificationSummary[] = [
      {
        kind: 'mcp',
        name: 'research-bridge',
        status: 'auth_failed',
        // The server puts this causally newer row first even though both wall
        // clocks moved backwards. Attention must preserve that lineage order.
        acknowledged_at: 1_700_000_001_000,
        checked_at: 1_700_000_000_500,
        connection_updated_at: 22,
        credential_correction: {
          auth_type: 'bearer',
          field_keys: ['auth.token'],
        },
      },
      {
        kind: 'api',
        name: 'billing-crm',
        status: 'pending',
        acknowledged_at: 1_700_000_002_000,
      },
    ];
    const runConnectionRecoveryList = vi.fn(async () => ({
      connections,
      credential_post_safe_stop_verifications: recoveries,
    }));
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      runConnectionRecoveryList,
      recoverySubscription,
      reconnect,
    });
    await handle.whenLoaded();

    expect(handle.getConnectionRecoveries()).toHaveLength(2);
    expect(handle.getConnectionRecoveries()[0]).toMatchObject({
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home server',
    });
    expect(topbar.innerHTML).toContain('>2<');
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('Finish recovery for Billing CRM');
    expect(topbar.innerHTML).toContain(
      'Research bridge still needs signing in',
    );
    expect(topbar.innerHTML).toContain(
      '#connections/others/finish-recovery/profile/profile-home/api/billing-crm',
    );
    expect(topbar.innerHTML).toContain(
      '#connections/others/finish-recovery/profile/profile-home/mcp/research-bridge',
    );
    expect(topbar.innerHTML).toContain('Server profile: Home server');
    expect(topbar.innerHTML.indexOf(
      'Research bridge still needs signing in',
    )).toBeLessThan(topbar.innerHTML.indexOf(
      'Finish recovery for Billing CRM',
    ));
    expect(topbar.innerHTML).toContain(ATTENTION_CONNECTION_RECOVERY_LINK_ATTR);
    expect(topbar.innerHTML).toContain(ATTENTION_CONNECTIONS_LINK_ATTR);
    expect(topbar.innerHTML).not.toContain('auth.token');
    expect(topbar.innerHTML).not.toContain('1700000000500');

    handle.setConnectionRecoveryProfileLabel('Renamed home');
    expect(topbar.innerHTML).toContain('Server profile: Renamed home');
    expect(topbar.innerHTML).toContain(
      '#connections/others/finish-recovery/profile/profile-home/api/billing-crm',
    );

    topbar.fireAction({
      'data-action': 'open-connection-recovery',
      'data-connection-kind': 'api',
      'data-connection-name': 'billing-crm',
    });
    await tick();
    expect(handle.isOpen()).toBe(false);

    recoveries = [recoveries[0]!];
    recoverySubscription.fire();
    await tick();
    expect(handle.getConnectionRecoveries().map((item) => item.name)).toEqual([
      'research-bridge',
    ]);
    expect(topbar.innerHTML).toContain('>1<');

    reconnect.fire();
    await tick();
    expect(runConnectionRecoveryList.mock.calls.length).toBeGreaterThanOrEqual(3);

    // A newly malformed authoritative snapshot must revoke the older exact
    // action instead of leaving a stale recovery link clickable.
    recoveries = [{
      kind: 'mcp',
      name: 'research-bridge',
      status: 'auth_failed',
      acknowledged_at: 1_700_000_004_000,
      checked_at: 1_700_000_004_100,
      connection_updated_at: 21,
    }];
    recoverySubscription.fire();
    await tick();
    expect(handle.getConnectionRecoveries()).toEqual([]);
    expect(topbar.innerHTML).not.toContain(
      'Research bridge still needs signing in',
    );
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      'The server returned an invalid connection recovery queue.',
    );
    handle.dispose();
    expect(recoverySubscription.listenerCount()).toBe(0);
  });

  it('keeps a stale or malformed post-ack projection out of Attention', async () => {
    const runConnectionRecoveryList = vi.fn(async () => ({
      connections: [connection('changed-row', { updated_at: 8 })],
      credential_post_safe_stop_verifications: [{
        kind: 'api' as const,
        name: 'changed-row',
        status: 'auth_failed' as const,
        acknowledged_at: 5,
        checked_at: 6,
        connection_updated_at: 7,
      }],
    }));
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      runConnectionRecoveryList,
    });
    await handle.whenLoaded();

    expect(handle.getConnectionRecoveries()).toEqual([]);
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      'The server returned an invalid connection recovery queue.',
    );
    expect(topbar.innerHTML).not.toContain('Finish recovery for changed-row');
    handle.dispose();
  });

  it('shows an inactive profile as a stale identity-free reminder and opens its deliberate switch review', async () => {
    const reviewInactive = vi.fn(() => 'opened' as const);
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      runConnectionRecoveryList: async () => ({ connections: [] }),
      inactiveConnectionRecoveryHints: [{
        serverProfileId: 'profile-office',
        serverProfileLabel: 'Office <shared>',
        observedAt: 2 * 60 * 60_000,
      }],
      onReviewInactiveConnectionRecovery: reviewInactive,
      now: () => 4 * 60 * 60_000,
    });
    await handle.whenLoaded();

    expect(handle.getInactiveConnectionRecoveryHints()).toEqual([{
      serverProfileId: 'profile-office',
      serverProfileLabel: 'Office <shared>',
      observedAt: 2 * 60 * 60_000,
    }]);
    expect(topbar.innerHTML).toContain('>1<');
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(ATTENTION_INACTIVE_PROFILE_RECOVERY_ATTR);
    expect(topbar.innerHTML).toContain('Office &lt;shared&gt; may still have a connection to fix');
    expect(topbar.innerHTML).toContain('Last checked while in use, 2 hours ago');
    expect(topbar.innerHTML).toContain('not a live result');
    expect(topbar.innerHTML).toContain('Open Account to review the profile switch');
    expect(topbar.innerHTML).toContain('Review switch');
    expect(topbar.innerHTML).not.toContain('api/');
    expect(topbar.innerHTML).not.toContain('connection-name');

    handle.setInactiveConnectionRecoveryHints([{
      serverProfileId: 'profile-office',
      serverProfileLabel: 'Renamed office',
      observedAt: 2 * 60 * 60_000,
    }]);
    expect(topbar.innerHTML).toContain('Renamed office may still have a connection to fix');

    topbar.fireAction({
      'data-action': 'review-inactive-connection-recovery',
      'data-server-profile-id': 'profile-office',
    });
    expect(reviewInactive).toHaveBeenCalledWith('profile-office');
    expect(handle.isOpen()).toBe(false);
    handle.dispose();
  });

  it('keeps an inactive reminder actionable when Account is temporarily unavailable', async () => {
    const reviewInactive = vi.fn(() => 'unavailable' as const);
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      runConnectionRecoveryList: async () => ({ connections: [] }),
      inactiveConnectionRecoveryHints: [{
        serverProfileId: 'profile-office',
        serverProfileLabel: 'Office server',
        observedAt: 1_000,
      }],
      onReviewInactiveConnectionRecovery: reviewInactive,
      now: () => 2_000,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({
      'data-action': 'review-inactive-connection-recovery',
      'data-server-profile-id': 'profile-office',
    });

    expect(handle.isOpen()).toBe(true);
    expect(handle.getInactiveConnectionRecoveryHints()).toHaveLength(1);
    expect(topbar.innerHTML).toContain('can’t be opened from Account right now');
    expect(topbar.innerHTML).toContain('profile action already in progress');
    expect(topbar.innerHTML).toContain('Review switch');

    handle.setInactiveConnectionRecoveryHints([]);
    expect(topbar.innerHTML).not.toContain('can’t be opened from Account right now');
    expect(handle.getInactiveConnectionRecoveryHints()).toEqual([]);
    handle.dispose();
  });

  it('auto-opens a destination review and replaces the stale hint with fresh authoritative rows', async () => {
    const snapshot = vi.fn();
    const settled = vi.fn();
    const dismissed = vi.fn();
    const saved = connection('fresh-check', { updated_at: 10 });
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      connectionRecoveryProfile: {
        id: 'profile-office',
        label: 'Office server',
      },
      runConnectionRecoveryList: async () => ({
        connections: [saved],
        credential_post_safe_stop_verifications: [{
          kind: 'api',
          name: 'fresh-check',
          status: 'pending',
          acknowledged_at: 9,
        }],
      }),
      initialConnectionRecoveryReview: {
        serverProfileId: 'profile-office',
      },
      onConnectionRecoverySnapshot: snapshot,
      onConnectionRecoveryReviewSettled: settled,
      onConnectionRecoveryReviewDismissed: dismissed,
      now: () => 50_000,
    });

    expect(handle.isOpen()).toBe(true);
    await handle.whenLoaded();
    expect(topbar.innerHTML).toContain(ATTENTION_CONNECTION_RECOVERY_REVIEW_ATTR);
    expect(topbar.innerHTML).toContain('A new check found 1 connection to fix');
    expect(topbar.innerHTML).toContain('Finish recovery for fresh-check');
    expect(topbar.innerHTML).toContain('server’s own up-to-date list');
    expect(snapshot).toHaveBeenCalledWith({
      serverProfileId: 'profile-office',
      hasRecoveries: true,
      observedAt: 50_000,
    });
    expect(settled).toHaveBeenCalledOnce();

    topbar.fireAction({
      'data-action': 'dismiss-connection-recovery-review',
    });
    expect(handle.isOpen()).toBe(false);
    expect(dismissed).not.toHaveBeenCalled();
    handle.dispose();
  });

  it('keeps a failed destination review retryable, then retires it only after an authoritative all-clear', async () => {
    let unavailable = true;
    const settled = vi.fn();
    const dismissed = vi.fn();
    const runConnectionRecoveryList = vi.fn(async () => {
      if (unavailable) throw new Error('offline');
      return { connections: [] };
    });
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      connectionRecoveryProfile: {
        id: 'profile-office',
        label: 'Office server',
      },
      runConnectionRecoveryList,
      initialConnectionRecoveryReview: {
        serverProfileId: 'profile-office',
      },
      onConnectionRecoveryReviewSettled: settled,
      onConnectionRecoveryReviewDismissed: dismissed,
      now: () => 50_000,
    });
    await handle.whenLoaded();

    expect(topbar.innerHTML).toContain('Couldn’t confirm Office server yet');
    expect(topbar.innerHTML).toContain('Recued showed you nothing out of date');
    expect(topbar.innerHTML).toContain('Office server still needs a fresh recovery check');
    expect(topbar.innerHTML).toContain('Retry check');
    expect(topbar.innerHTML).not.toContain('You&rsquo;re all caught up');
    expect(topbar.innerHTML).not.toContain("Couldn't refresh connection recovery");
    expect(settled).not.toHaveBeenCalled();
    expect(dismissed).not.toHaveBeenCalled();

    unavailable = false;
    topbar.fireAction({
      'data-action': 'retry-connection-recovery-review',
    });
    await handle.whenLoaded();
    expect(topbar.innerHTML).toContain('Office server is clear');
    expect(topbar.innerHTML).toContain('A new check found nothing left to fix');
    expect(topbar.innerHTML).toContain('fresh Office server recovery check is complete');
    expect(topbar.innerHTML).not.toContain('You&rsquo;re all caught up');
    expect(settled).toHaveBeenCalledWith('profile-office');
    expect(dismissed).not.toHaveBeenCalled();
    handle.dispose();
  });

  it('keeps a reload-safe neutral return discoverable without replaying the all-clear receipt', async () => {
    const reviewReturn = vi.fn(() => 'opened' as const);
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      connectionRecoveryProfile: {
        id: 'profile-office',
        label: 'Office server',
      },
      runConnectionRecoveryList: async () => ({ connections: [] }),
      initialRecoveryExcursionReturn: {
        serverProfileId: 'profile-home',
        serverProfileLabel: 'Home <private>',
      },
      onReviewRecoveryExcursionReturn: reviewReturn,
    });
    await handle.whenLoaded();

    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryExcursionReturn()).toEqual({
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
    });
    const returnAnnouncer = firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    );
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      `[${ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR}]`,
    );
    expect(returnAnnouncer?.getAttribute('role')).toBe('status');
    expect(returnAnnouncer?.getAttribute('aria-live')).toBe('polite');
    expect(returnAnnouncer?.textContent).toBe('');
    expect(topbar.innerHTML).toContain('>1<');
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(returnAnnouncer?.textContent).toBe(
      'A saved return to Home <private> is ready to review.',
    );
    expect(topbar.innerHTML).toContain(ATTENTION_RECOVERY_EXCURSION_RETURN_ATTR);
    expect(topbar.innerHTML).toContain('Return to Home &lt;private&gt; when you’re ready');
    expect(topbar.innerHTML).toContain('normal server-switch review');
    expect(topbar.innerHTML).toContain('not record details');
    expect(topbar.innerHTML).not.toContain('is clear');
    expect(topbar.innerHTML).not.toContain('fresh authoritative check');
    expect(topbar.innerHTML).not.toContain('You&rsquo;re all caught up');

    topbar.fireAction({
      'data-action': 'review-recovery-excursion-return',
      'data-server-profile-id': 'profile-home',
    });
    expect(reviewReturn).toHaveBeenCalledWith('profile-home');
    expect(handle.isOpen()).toBe(false);
    // Opening Account reviews the switch; it does not consume the return.
    expect(handle.getRecoveryExcursionReturn()?.serverProfileId)
      .toBe('profile-home');
    handle.dispose();
  });

  it('announces a newly ready return and lets the owner explicitly stay', async () => {
    const stay = vi.fn();
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      connectionRecoveryProfile: {
        id: 'profile-office',
        label: 'Office server',
      },
      runConnectionRecoveryList: async () => ({ connections: [] }),
      onReviewRecoveryExcursionReturn: () => 'opened',
      onDismissRecoveryExcursionReturn: stay,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    handle.setRecoveryExcursionReturn({
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Renamed home',
    });
    expect(topbar.innerHTML).toContain('Return to Renamed home');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'A saved return to Renamed home is ready to review.',
    );

    topbar.fireAction({
      'data-action': 'dismiss-recovery-excursion-return',
      'data-server-profile-id': 'profile-home',
    });
    expect(stay).toHaveBeenCalledWith('profile-home');
    expect(handle.getRecoveryExcursionReturn()).toBeNull();
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe('');
    expect(topbar.innerHTML).toContain('You&rsquo;re all caught up');
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    handle.dispose();
  });

  it('offers a quiet paused-return recheck without claiming readiness or replaying a receipt', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'continue',
      phase: 'ready',
      remediation: null,
    };
    const resume = vi.fn(() => 'started' as const);
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: resume,
    });
    const triggerFocus = vi.fn();
    (topbar as unknown as {
      querySelector: (selector: string) => HTMLElement | null;
    }).querySelector = (selector) => selector === '[data-action="open-attention"]'
      ? { focus: triggerFocus } as unknown as HTMLElement
      : null;
    await handle.whenLoaded();

    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryIntentContinuation()).toEqual(continuation);
    expect(topbar.innerHTML).toContain('>1<');
    const announcer = firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    );
    expect(announcer?.textContent).toBe('');

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      ATTENTION_RECOVERY_INTENT_CONTINUATION_ATTR,
    );
    expect(topbar.innerHTML).toContain('Finish returning to Contracts');
    expect(topbar.innerHTML).toContain(
      'Recued paused this return on Home &lt;private&gt; so it wouldn’t interrupt you.',
    );
    expect(topbar.innerHTML).not.toContain('Home <private>');
    expect(topbar.innerHTML).toContain('Recheck area');
    expect(topbar.innerHTML).toContain(
      'aria-label="Recheck Contracts on Home &lt;private&gt;"',
    );
    expect(topbar.innerHTML).not.toContain('Contracts is ready');
    expect(topbar.innerHTML).not.toContain('Back on');
    expect(announcer?.textContent).toBe(
      'A paused return to Contracts is saved for when you are ready.',
    );

    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    expect(resume).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledWith(continuation);
    expect(handle.isOpen()).toBe(false);
    expect(triggerFocus).toHaveBeenCalledOnce();
    expect(triggerFocus).toHaveBeenCalledWith({ preventScroll: true });
    // Starting the authoritative check is not completion. Bootstrap clears the
    // item only after it focuses a useful current-route target.
    expect(handle.getRecoveryIntentContinuation()).toEqual(continuation);
    handle.setRecoveryIntentContinuation(null);
    expect(handle.getRecoveryIntentContinuation()).toBeNull();
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    handle.dispose();
  });

  it('keeps a failed paused recheck actionable and retires it on dismissal', async () => {
    const dismiss = vi.fn();
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      onResumeRecoveryIntentContinuation: () => 'unavailable',
      onDismissRecoveryIntentContinuation: dismiss,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    handle.setRecoveryIntentContinuation({
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home server',
      landingHash: '#connections/mail',
      areaLabel: 'Mail',
      intent: 'choose_again',
      phase: 'ready',
      remediation: null,
    });

    expect(topbar.innerHTML).toContain('Return to Mail and choose again');
    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    expect(handle.isOpen()).toBe(true);
    expect(topbar.innerHTML).toContain('can’t be rechecked right now');
    expect(topbar.innerHTML).toContain('Recheck area');

    topbar.fireAction({
      'data-action': 'dismiss-recovery-intent-continuation',
    });
    expect(dismiss).toHaveBeenCalledOnce();
    expect(handle.getRecoveryIntentContinuation()).toBeNull();
    expect(topbar.innerHTML).not.toContain('can’t be rechecked right now');
    expect(topbar.innerHTML).toContain('You&rsquo;re all caught up');
    handle.dispose();
  });

  it('shows an explicit non-repeatable pending recheck when Attention is reopened', async () => {
    const resume = vi.fn(() => 'started' as const);
    const dismiss = vi.fn();
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: {
        serverProfileId: 'profile-home',
        serverProfileLabel: 'Home server',
        landingHash: '#contracts',
        areaLabel: 'Contracts',
        intent: 'continue',
        phase: 'checking',
        remediation: null,
      },
      onResumeRecoveryIntentContinuation: resume,
      onDismissRecoveryIntentContinuation: dismiss,
    });
    await handle.whenLoaded();

    const announcer = firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    );
    expect(announcer?.textContent).toBe('');
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-phase="checking"');
    expect(topbar.innerHTML).toContain('aria-busy="true"');
    expect(topbar.innerHTML).toContain('Rechecking Contracts');
    expect(topbar.innerHTML).toContain('Rechecking&hellip;');
    expect(topbar.innerHTML).toContain('disabled');
    expect(topbar.innerHTML).toMatch(
      /<button[^>]*aria-busy="true"[^>]*disabled[^>]*>\s*Rechecking&hellip;/s,
    );
    expect(topbar.innerHTML).not.toContain(
      'data-action="resume-recovery-intent-continuation"',
    );
    expect(announcer?.textContent).toBe(
      'Rechecking Contracts on Home server.',
    );

    // A stale/synthetic activation cannot start a duplicate request even if
    // it bypasses the browser's disabled-button behavior.
    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    expect(resume).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(true);
    topbar.fireAction({
      'data-action': 'dismiss-recovery-intent-continuation',
    });
    expect(dismiss).toHaveBeenCalledOnce();
    handle.dispose();
  });

  it('turns a failed recheck into explicit Review and Try again choices', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'failed',
      remediation: 'retry',
    };
    const review = vi.fn(() => 'started' as const);
    const resume = vi.fn(() => 'started' as const);
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: resume,
      onReviewRecoveryIntentContinuation: review,
    });
    const triggerFocus = vi.fn();
    (topbar as unknown as {
      querySelector: (selector: string) => HTMLElement | null;
    }).querySelector = (selector) => selector === '[data-action="open-attention"]'
      ? { focus: triggerFocus } as unknown as HTMLElement
      : null;
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-phase="failed"');
    expect(topbar.innerHTML).toContain('Contracts could not be brought up to date');
    expect(topbar.innerHTML).toContain('Review Contracts');
    expect(topbar.innerHTML).toContain('Try again');
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '.attention-recovery-intent-continuation[data-phase="failed"]',
    );
    expect(topbar.innerHTML).toContain(
      'aria-label="Review Contracts on Home &lt;private&gt;"',
    );
    expect(topbar.innerHTML).not.toContain('Home <private>');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Contracts could not be brought up to date. Review the area or try again.',
    );

    topbar.fireAction({
      'data-action': 'review-recovery-intent-continuation',
    });
    expect(review).toHaveBeenCalledWith(continuation);
    expect(resume).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(false);
    expect(triggerFocus).toHaveBeenCalledWith({ preventScroll: true });
    handle.dispose();
  });

  it('routes a disconnected recheck through Account without exposing failure detail', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'failed',
      remediation: 'connection',
    };
    const remediate = vi.fn(() => 'started' as const);
    const review = vi.fn(() => 'started' as const);
    const resume = vi.fn(() => 'started' as const);
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: resume,
      onReviewRecoveryIntentContinuation: review,
      onRemediateRecoveryIntentConnection: remediate,
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-remediation="connection"');
    expect(topbar.innerHTML).toContain(
      'Reconnect before returning to Contracts',
    );
    expect(topbar.innerHTML).toContain(
      'return you to the exact place to choose again',
    );
    expect(topbar.innerHTML).toContain('Look at the connection');
    expect(topbar.innerHTML).toContain('Review Contracts');
    expect(topbar.innerHTML).not.toContain('Try again');
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '[data-phase="failed"][data-remediation="connection"]',
    );
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '.attention-plan-resolution-actions > :first-child:nth-last-child(3)',
    );
    expect(topbar.innerHTML).toContain(
      'aria-label="Review the Home &lt;private&gt; connection before returning to Contracts"',
    );
    expect(topbar.innerHTML).not.toContain('Home <private>');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Contracts needs Home <private> connected. Review the connection to retry the exact return after reconnect.',
    );

    topbar.fireAction({
      'data-action': 'remediate-recovery-intent-connection',
    });
    expect(remediate).toHaveBeenCalledWith(continuation);
    expect(review).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(false);
    handle.dispose();
  });

  it('makes the armed reconnect retry explicit and non-repeatable', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home server',
      landingHash: '#connections/mail',
      areaLabel: 'Mail',
      intent: 'continue',
      phase: 'waiting_for_connection',
      remediation: 'connection',
    };
    const remediate = vi.fn(() => 'started' as const);
    const resume = vi.fn(() => 'started' as const);
    const dismiss = vi.fn();
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: resume,
      onRemediateRecoveryIntentConnection: remediate,
      onDismissRecoveryIntentContinuation: dismiss,
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-phase="waiting_for_connection"');
    expect(topbar.innerHTML).toContain('data-remediation="connection"');
    expect(topbar.innerHTML).toContain('Waiting to check Mail');
    expect(topbar.innerHTML).toContain('Waiting for connection&hellip;');
    expect(topbar.innerHTML).toContain('aria-busy="true"');
    expect(topbar.innerHTML).toContain('Stop waiting');
    expect(topbar.innerHTML).not.toContain(
      'data-action="resume-recovery-intent-continuation"',
    );
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Waiting for Home server. Mail will be rechecked after it reconnects.',
    );

    // A synthetic resume activation cannot race the reconnect-owned retry.
    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    expect(resume).not.toHaveBeenCalled();
    topbar.fireAction({
      'data-action': 'dismiss-recovery-intent-continuation',
    });
    expect(dismiss).toHaveBeenCalledOnce();
    expect(handle.getRecoveryIntentContinuation()).toBeNull();
    expect(remediate).not.toHaveBeenCalled();
    handle.dispose();
  });

  it('ends a repeated recovery loop with direct review and explicit closure', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'failed',
      remediation: 'escalated',
    };
    const review = vi.fn(() => 'started' as const);
    const reviewServer = vi.fn(() => 'started' as const);
    const resume = vi.fn(() => 'started' as const);
    const remediate = vi.fn(() => 'started' as const);
    const resolveReview = vi.fn(() => 'started' as const);
    const keepBlocked = vi.fn(() => 'started' as const);
    const dismiss = vi.fn();
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: resume,
      onReviewRecoveryIntentContinuation: review,
      onRemediateRecoveryIntentConnection: remediate,
      onReviewRecoveryIntentServer: reviewServer,
      onResolveRecoveryIntentReview: resolveReview,
      onKeepRecoveryIntentReviewBlocked: keepBlocked,
      onDismissRecoveryIntentContinuation: dismiss,
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-remediation="escalated"');
    expect(topbar.innerHTML).toContain('Recued still cannot check Contracts');
    expect(topbar.innerHTML).toContain(
      'Two attempts did not finish safely in this tab',
    );
    expect(topbar.innerHTML).toContain('stopped trying');
    expect(topbar.innerHTML).toContain('Review Contracts');
    expect(topbar.innerHTML).toContain('Review server');
    expect(topbar.innerHTML).toContain('Stop recovery');
    expect(topbar.innerHTML).not.toContain('Try again');
    expect(topbar.innerHTML).not.toContain('Look at the connection');
    expect(topbar.innerHTML).toContain(
      'aria-label="Review Home &lt;private&gt; before returning to Contracts"',
    );
    expect(topbar.innerHTML).not.toContain('Home <private>');
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '[data-phase="failed"][data-remediation="escalated"]',
    );
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Recued stopped retrying Contracts in this tab. It won’t retry on its own.',
    );

    // Synthetic stale actions cannot bypass the cap.
    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    topbar.fireAction({
      'data-action': 'remediate-recovery-intent-connection',
    });
    expect(resume).not.toHaveBeenCalled();
    expect(remediate).not.toHaveBeenCalled();

    topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    expect(reviewServer).toHaveBeenCalledWith(continuation);
    expect(review).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryIntentContinuation()).toEqual(continuation);

    const serverOutcome: AttentionRecoveryIntentContinuation = {
      ...continuation,
      phase: 'awaiting_review_outcome',
      reviewTarget: 'server',
    };
    handle.setRecoveryIntentContinuation(serverOutcome);
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      'data-phase="awaiting_review_outcome"',
    );
    expect(topbar.innerHTML).toContain('data-review-target="server"');
    expect(topbar.innerHTML).toContain(
      'What happened after you looked at Home &lt;private&gt;?',
    );
    expect(topbar.innerHTML).toContain(
      'Recued will not assume your look at it fixed anything',
    );
    expect(topbar.innerHTML).toContain(
      'Looks resolved &mdash; verify &amp; choose again',
    );
    expect(topbar.innerHTML).toContain(
      'aria-label="Looks resolved; verify Contracts on Home &lt;private&gt;, then choose again"',
    );
    expect(topbar.innerHTML).toContain(
      'Still blocked &mdash; keep reminder',
    );
    expect(topbar.innerHTML).toContain('Stop recovery');
    expect(topbar.innerHTML).not.toContain('Try again');
    expect(topbar.innerHTML).not.toContain(
      'data-action="review-recovery-intent-server"',
    );
    expect(topbar.innerHTML).not.toContain(
      'data-action="review-recovery-intent-continuation"',
    );
    expect(topbar.innerHTML).not.toContain(
      'data-action="resume-recovery-intent-continuation"',
    );
    expect(topbar.innerHTML).not.toContain('Home <private>');
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '[data-phase="awaiting_review_outcome"]',
    );
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Review outcome needed for Contracts. Choose the Looks resolved option to run one fresh check, or keep the reminder if it is still blocked.',
    );

    // Synthetic stale actions cannot escape the explicit outcome handoff.
    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    topbar.fireAction({
      'data-action': 'review-recovery-intent-continuation',
    });
    topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    expect(resume).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(reviewServer).toHaveBeenCalledOnce();

    topbar.fireAction({
      'data-action': 'keep-recovery-intent-review-blocked',
    });
    expect(keepBlocked).toHaveBeenCalledWith(serverOutcome);
    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryIntentContinuation()).toEqual(serverOutcome);

    const receiptOutcome: AttentionRecoveryIntentContinuation = {
      ...serverOutcome,
      serverControlOutcome: {
        action: 'pause',
        phase: 'superseded',
        currentState: 'running',
      },
    };
    handle.setRecoveryIntentContinuation({
      ...receiptOutcome,
      serverControlOutcome: {
        ...receiptOutcome.serverControlOutcome!,
        detail: 'private transport detail',
      } as NonNullable<
        AttentionRecoveryIntentContinuation['serverControlOutcome']
      > & { readonly detail: string },
    });
    expect(handle.getRecoveryIntentContinuation()).toEqual(receiptOutcome);
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      `${ATTENTION_RECOVERY_INTENT_SERVER_OUTCOME_ATTR}="superseded"`,
    );
    expect(topbar.innerHTML).toContain(
      'data-server-control-action="pause"',
    );
    expect(topbar.innerHTML).toContain(
      'data-server-control-state="running"',
    );
    expect(topbar.innerHTML).toContain('The server changed after Pause');
    expect(topbar.innerHTML).toContain(
      'Pause finished, but a newer answer from Home &lt;private&gt; says something different is happening.',
    );
    expect(topbar.innerHTML).toContain(
      'Last known state: work is running.',
    );
    expect(topbar.innerHTML).toContain(
      'This answer from the server does not prove Contracts.',
    );
    expect(topbar.innerHTML).toContain('Pause will not replay.');
    expect(topbar.innerHTML).toContain(
      'Verify Contracts &amp; choose again',
    );
    expect(topbar.innerHTML).toContain(
      'aria-label="Verify Contracts on Home &lt;private&gt;, then choose again; Pause will not replay"',
    );
    expect(topbar.innerHTML).not.toContain(
      'What happened after reviewing',
    );
    expect(topbar.innerHTML).not.toContain('private transport detail');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'The server changed after Pause on Home <private>. This answer from the server does not prove Contracts. Run one fresh Contracts check before choosing again; Pause will not replay.',
    );
    topbar.fireAction({
      'data-action': 'keep-recovery-intent-review-blocked',
    });
    expect(keepBlocked).toHaveBeenLastCalledWith(receiptOutcome);
    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryIntentContinuation()).toEqual(receiptOutcome);

    // A baseline belongs only to an unresolved historical receipt. Ignore a
    // malformed/redundant observation attached to an already settled result.
    handle.setRecoveryIntentContinuation({
      ...receiptOutcome,
      serverCurrentState: { state: 'paused' },
    });
    expect(handle.getRecoveryIntentContinuation()).toEqual(receiptOutcome);

    const pendingReceiptOutcome: AttentionRecoveryIntentContinuation = {
      ...serverOutcome,
      serverControlOutcome: {
        action: 'restart',
        phase: 'pending',
      },
    };
    handle.setRecoveryIntentContinuation(pendingReceiptOutcome);
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('Restart was still pending');
    expect(topbar.innerHTML).toContain(
      'The last answer from Home &lt;private&gt; had not confirmed the Restart request.',
    );
    expect(topbar.innerHTML).toContain(
      'Review Home &lt;private&gt; again to compare its current live state with this receipt',
    );
    expect(topbar.innerHTML).toContain('Review server again');
    expect(topbar.innerHTML).toContain('Verify Contracts instead');
    expect(topbar.innerHTML).not.toContain(
      'Still blocked &mdash; keep reminder',
    );
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Restart was still pending on Home <private>. Review that exact server again, or verify Contracts instead before choosing again. Restart will not replay.',
    );
    expect(topbar.innerHTML).not.toContain('Restart is still pending');
    topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    expect(reviewServer).toHaveBeenLastCalledWith(pendingReceiptOutcome);
    expect(handle.isOpen()).toBe(false);

    const reconciledReceiptOutcome: AttentionRecoveryIntentContinuation = {
      ...pendingReceiptOutcome,
      serverCurrentState: { state: 'running' },
    };
    handle.setRecoveryIntentContinuation(reconciledReceiptOutcome);
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      `${ATTENTION_RECOVERY_INTENT_SERVER_STATE_ATTR}="running"`,
    );
    expect(topbar.innerHTML).toContain('Your server right now: running');
    expect(topbar.innerHTML).toContain(
      'Recued got a new answer from Home &lt;private&gt; saying that work was running.',
    );
    expect(topbar.innerHTML).toContain(
      'does not prove the earlier Restart actually started the server again',
    );
    expect(topbar.innerHTML).toContain(
      'Verify Contracts &amp; choose again',
    );
    expect(topbar.innerHTML).toContain(
      'Still blocked &mdash; keep reminder',
    );
    expect(topbar.innerHTML).not.toContain('Review server again');
    expect(topbar.innerHTML).not.toContain('Verify Contracts instead');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Latest review of Home <private> found execution running. The earlier Restart result remains historical. Run one fresh Contracts check before choosing again; Restart will not replay.',
    );
    topbar.fireAction({
      'data-action': 'resolve-recovery-intent-review',
    });
    expect(resolveReview).toHaveBeenLastCalledWith(
      reconciledReceiptOutcome,
    );
    expect(handle.isOpen()).toBe(false);

    const areaOutcome: AttentionRecoveryIntentContinuation = {
      ...serverOutcome,
      reviewTarget: 'area',
    };
    handle.setRecoveryIntentContinuation(areaOutcome);
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      'What happened after you looked at Contracts?',
    );
    topbar.fireAction({
      'data-action': 'resolve-recovery-intent-review',
    });
    expect(resolveReview).toHaveBeenCalledWith(areaOutcome);
    expect(handle.isOpen()).toBe(false);

    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({
      'data-action': 'dismiss-recovery-intent-continuation',
    });
    expect(dismiss).toHaveBeenCalledOnce();
    expect(handle.getRecoveryIntentContinuation()).toBeNull();
    handle.dispose();

    const routeOnly = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: resume,
      onReviewRecoveryIntentContinuation: review,
    });
    await routeOnly.handle.whenLoaded();
    routeOnly.topbar.fireAction({ 'data-action': 'open-attention' });
    expect(routeOnly.topbar.innerHTML).toContain(
      'Look at Contracts directly before choosing again',
    );
    expect(routeOnly.topbar.innerHTML).not.toContain('Review server');
    expect(routeOnly.topbar.innerHTML).not.toContain(
      'or Home &lt;private&gt; directly',
    );
    routeOnly.handle.dispose();
  });

  it('fails closed to route review when no authoritative retry exists', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home server',
      landingHash: '#settings',
      areaLabel: 'Settings',
      intent: 'continue',
      phase: 'failed',
      remediation: 'review',
    };
    const review = vi.fn(() => 'started' as const);
    const resume = vi.fn(() => 'unavailable' as const);
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: resume,
      onReviewRecoveryIntentContinuation: review,
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-remediation="review"');
    expect(topbar.innerHTML).toContain('Review Settings before continuing');
    expect(topbar.innerHTML).toContain('Review Settings');
    expect(topbar.innerHTML).not.toContain('Try again');
    expect(topbar.innerHTML).not.toContain('Look at the connection');
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '[data-phase="failed"][data-remediation="review"]',
    );
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Settings cannot be safely rechecked here. Review the current area before continuing.',
    );

    // A stale/synthetic retry activation cannot bypass the closed-list
    // review-only remediation selected by bootstrap.
    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    expect(resume).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(true);
    topbar.fireAction({
      'data-action': 'review-recovery-intent-continuation',
    });
    expect(review).toHaveBeenCalledWith(continuation);
    expect(resume).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(false);
    handle.dispose();
  });

  it('restores one privacy-safe exact-area check after reconciliation', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'verification_ready',
      remediation: 'escalated',
      reviewTarget: 'server',
    };
    const resolveReview = vi.fn(() => 'started' as const);
    const review = vi.fn(() => 'started' as const);
    const reviewServer = vi.fn(() => 'started' as const);
    const keepBlocked = vi.fn(() => 'started' as const);
    const deferVerification = vi.fn(
      (): 'started' | 'missing' | 'unavailable' => 'started',
    );
    deferVerification.mockReturnValueOnce('unavailable');
    const dismiss = vi.fn();
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: {
        ...continuation,
        // Memory-only reconciliation material must be discarded even if a
        // stale caller tries to attach it to the restored phase.
        serverControlOutcome: {
          action: 'restart',
          phase: 'pending',
        },
        serverCurrentState: { state: 'running' },
      },
      onResumeRecoveryIntentContinuation: vi.fn(() => 'started' as const),
      onResolveRecoveryIntentReview: resolveReview,
      onReviewRecoveryIntentContinuation: review,
      onReviewRecoveryIntentServer: reviewServer,
      onKeepRecoveryIntentReviewBlocked: keepBlocked,
      onDeferRecoveryIntentVerification: deferVerification,
      onDismissRecoveryIntentContinuation: dismiss,
    });
    await handle.whenLoaded();

    expect(handle.getRecoveryIntentContinuation()).toEqual(continuation);
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-phase="verification_ready"');
    expect(topbar.innerHTML).toContain('data-review-target="server"');
    expect(topbar.innerHTML).toContain('Finish checking Contracts');
    expect(topbar.innerHTML).toContain(
      'The server finished looking, but the last Contracts check did not',
    );
    expect(topbar.innerHTML).toContain(
      'only remembered where to go back to, and that you wanted to choose again',
    );
    expect(topbar.innerHTML).toContain(
      'not the server action, receipt, current state, or credentials',
    );
    expect(topbar.innerHTML).toContain('Check Contracts now');
    expect(topbar.innerHTML).toContain('Keep for later');
    expect(topbar.innerHTML).toContain(
      'aria-label="Keep the Contracts check for later on Home &lt;private&gt;"',
    );
    expect(topbar.innerHTML).not.toContain(
      ATTENTION_RECOVERY_INTENT_SERVER_OUTCOME_ATTR,
    );
    expect(topbar.innerHTML).not.toContain(
      ATTENTION_RECOVERY_INTENT_SERVER_STATE_ATTR,
    );
    expect(topbar.innerHTML).not.toContain('Restart was still pending');
    expect(topbar.innerHTML).not.toContain('Your server right now: running');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'One fresh Contracts check remains. Only the saved return was restored—not the server action, receipt, current state, or credentials. Check the area now or keep it for later; nothing will replay.',
    );
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '[data-phase="verification_ready"]',
    );

    // The restored marker offers only the route-owned check or explicit stop;
    // synthetic direct-review/outcome actions cannot bypass that boundary.
    topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    topbar.fireAction({
      'data-action': 'review-recovery-intent-continuation',
    });
    topbar.fireAction({
      'data-action': 'keep-recovery-intent-review-blocked',
    });
    expect(reviewServer).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(keepBlocked).not.toHaveBeenCalled();

    topbar.fireAction({
      'data-action': 'defer-recovery-intent-verification',
    });
    expect(deferVerification).toHaveBeenCalledWith(continuation);
    expect(handle.isOpen()).toBe(true);
    expect(handle.getRecoveryIntentContinuation()).toEqual(continuation);
    expect(topbar.innerHTML).toContain(
      'That check couldn’t be kept for later right now',
    );
    expect(topbar.innerHTML).toContain(
      'It remains here unchanged; no check or prior action ran',
    );
    expect(dismiss).not.toHaveBeenCalled();

    topbar.fireAction({
      'data-action': 'defer-recovery-intent-verification',
    });
    expect(deferVerification).toHaveBeenCalledTimes(2);
    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryIntentContinuation()).toEqual(continuation);
    expect(dismiss).not.toHaveBeenCalled();

    // Deferral is visibly reversible from the bell and cannot silently turn
    // into either the check or the destructive Stop recovery action.
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(handle.isOpen()).toBe(true);
    expect(topbar.innerHTML).toContain('data-phase="verification_ready"');
    expect(topbar.innerHTML).toContain('Keep for later');
    expect(resolveReview).not.toHaveBeenCalled();
    topbar.fireAction({
      'data-action': 'resolve-recovery-intent-review',
    });
    expect(resolveReview).toHaveBeenCalledWith(continuation);
    expect(handle.isOpen()).toBe(false);
    handle.setRecoveryIntentContinuation({
      ...continuation,
      reviewTarget: 'area',
    });
    expect(handle.getRecoveryIntentContinuation()).toBeNull();
    handle.dispose();
  });

  it('never renders an ownerless exact-area defer action', async () => {
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home server',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'verification_ready',
      remediation: 'escalated',
      reviewTarget: 'server',
    };
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: vi.fn(() => 'started' as const),
      onResolveRecoveryIntentReview: vi.fn(() => 'started' as const),
      // Deliberately omit onDeferRecoveryIntentVerification. A durable card
      // without an owner would promise a Keep for later action that can only
      // fail after activation.
    });
    await handle.whenLoaded();

    expect(handle.getRecoveryIntentContinuation()).toBeNull();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).not.toContain('verification_ready');
    expect(topbar.innerHTML).not.toContain(
      'data-action="defer-recovery-intent-verification"',
    );
    handle.dispose();
  });

  it('resurfaces a deferred exact-area check quietly with bounded timing', async () => {
    const now = 1_700_000_600_000;
    const continuation: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home server',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'verification_ready',
      remediation: 'escalated',
      reviewTarget: 'server',
      deferredAt: now - 5 * 60_000,
      expiresAt: now + 10 * 60_000,
    };
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: continuation,
      onResumeRecoveryIntentContinuation: vi.fn(() => 'started' as const),
      onResolveRecoveryIntentReview: vi.fn(() => 'started' as const),
      onDeferRecoveryIntentVerification: vi.fn(() => 'started' as const),
      now: () => now,
    });
    await handle.whenLoaded();

    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    expect(topbar.innerHTML).toContain('top-bar-attention--saved');
    expect(topbar.innerHTML).not.toContain('top-bar-attention--ready');
    expect(topbar.innerHTML).toContain(
      'No items need your attention; 1 item saved for later',
    );
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-deferred="true"');
    expect(topbar.innerHTML).toContain('Contracts check saved for later');
    expect(topbar.innerHTML).toContain(
      'This check is saved quietly in this tab',
    );
    expect(topbar.innerHTML).toContain(
      'Kept for later 5 min ago · expires in 10 min',
    );
    expect(topbar.innerHTML).toContain(
      'A Contracts check is saved quietly for later',
    );
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe('');
    handle.dispose();
  });

  it('makes expiry an intent-free one-shot broad-area handoff', async () => {
    const now = 1_700_002_100_000;
    const handoff: AttentionRecoveryIntentExpiryHandoff = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      deferredAt: now - 20 * 60_000,
      expiredAt: now - 5 * 60_000,
      phase: 'ready',
    };
    const review = vi.fn(
      (): 'started' | 'missing' | 'unavailable' => 'started',
    );
    review.mockReturnValueOnce('unavailable');
    const dismiss = vi.fn();
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentExpiryHandoff: handoff,
      onReviewRecoveryIntentExpiryHandoff: review,
      onDismissRecoveryIntentExpiryHandoff: dismiss,
      now: () => now,
    });
    await handle.whenLoaded();

    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    expect(topbar.innerHTML).toContain('top-bar-attention--saved');
    expect(topbar.innerHTML).toContain('top-bar-attention--ready');
    expect(topbar.innerHTML).toContain(
      'No items need your attention; 1 saved item ready to review',
    );
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      ATTENTION_RECOVERY_INTENT_EXPIRY_HANDOFF_ATTR,
    );
    expect(topbar.innerHTML).toContain('Saved Contracts check expired');
    expect(topbar.innerHTML).toContain(
      'discarded the prior intent and unfinished check',
    );
    expect(topbar.innerHTML).toContain(
      'Expired 5 min ago · exact return removed',
    );
    expect(topbar.innerHTML).toContain('Review current Contracts');
    expect(topbar.innerHTML).not.toContain('choose_again');
    expect(topbar.innerHTML).not.toContain('Home <private>');

    topbar.fireAction({
      'data-action': 'review-recovery-intent-expiry-handoff',
    });
    expect(review).toHaveBeenCalledWith(handoff);
    expect(handle.isOpen()).toBe(true);
    expect(handle.getRecoveryIntentExpiryHandoff()).toEqual(handoff);
    expect(topbar.innerHTML).toContain(
      'The expired check remains discarded',
    );

    topbar.fireAction({
      'data-action': 'review-recovery-intent-expiry-handoff',
    });
    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryIntentExpiryHandoff()).toBeNull();
    expect(dismiss).not.toHaveBeenCalled();

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      landingHash: '#contracts/private-contract',
    });
    expect(handle.getRecoveryIntentExpiryHandoff()).toBeNull();

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      retryReason: 'offline',
    });
    expect(handle.getRecoveryIntentExpiryHandoff()).toBeNull();
    handle.setRecoveryIntentExpiryHandoff(null);

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'retry',
      retryReason: 'offline',
    });
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe('');
    expect(topbar.innerHTML).toContain('top-bar-attention--retry');
    expect(topbar.innerHTML).toContain(
      'No items need your attention; 1 saved review needs retry',
    );
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-phase="retry"');
    expect(topbar.innerHTML).toContain('data-retry-reason="offline"');
    expect(topbar.innerHTML).toContain('Contracts could not be brought up to date');
    expect(topbar.innerHTML).toContain('Home &lt;private&gt; is offline');
    expect(topbar.innerHTML).toContain('Retry current Contracts');
    expect(topbar.innerHTML).not.toContain('Home <private>');

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'handoff',
      diagnosisTarget: 'area',
    });
    expect(topbar.innerHTML).toContain('top-bar-attention--diagnosis');
    expect(topbar.innerHTML).toContain(
      'No items need your attention; 1 saved review needs diagnosis',
    );
    expect(topbar.innerHTML).toContain('data-phase="handoff"');
    expect(topbar.innerHTML).toContain('data-diagnosis-target="area"');
    expect(topbar.innerHTML).toContain('Contracts needs direct review');
    expect(topbar.innerHTML).toContain('Open current Contracts');
    expect(topbar.innerHTML).not.toContain('Retry current Contracts');

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'handoff',
      diagnosisTarget: 'server',
    });
    expect(topbar.innerHTML).toContain(
      'Home &lt;private&gt; needs connection review',
    );
    expect(topbar.innerHTML).toContain('Review server connection');
    expect(topbar.innerHTML).toContain(
      'Review Home &lt;private&gt; server connection',
    );
    expect(topbar.innerHTML).toContain(
      'stopped after two connection-blocked checks',
    );

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'outcome',
    });
    expect(topbar.innerHTML).toContain('top-bar-attention--decision');
    expect(topbar.innerHTML).toContain(
      'No items need your attention; 1 saved review needs a decision',
    );
    expect(topbar.innerHTML).toContain('data-phase="outcome"');
    expect(topbar.innerHTML).toContain(
      'Contracts is ready for one fresh check',
    );
    expect(topbar.innerHTML).toContain('Check current Contracts once');
    expect(topbar.innerHTML).toContain('Close review');
    expect(topbar.innerHTML).not.toContain('data-diagnosis-target');

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'outcome',
      checkBlocker: 'server',
    });
    expect(topbar.innerHTML).toContain('data-check-blocker="server"');
    expect(topbar.innerHTML).toContain(
      'Reconnect Home &lt;private&gt; before the fresh check',
    );
    expect(topbar.innerHTML).toContain('Waiting for server');
    expect(topbar.innerHTML).toContain('disabled');
    expect(topbar.innerHTML).toContain(
      'reconnect will not start it',
    );

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'rechecking',
    });
    expect(topbar.innerHTML).toContain('data-phase="rechecking"');
    expect(topbar.innerHTML).toContain('aria-busy="true"');
    expect(topbar.innerHTML).toContain('Checking current Contracts once');
    expect(topbar.innerHTML).toContain('Stop and close');
    expect(topbar.innerHTML).not.toContain(
      'data-action="review-recovery-intent-expiry-handoff"',
    );

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'closure',
      closureTarget: 'area',
    });
    expect(topbar.innerHTML).toContain('top-bar-attention--closure');
    expect(topbar.innerHTML).toContain(
      'No items need your attention; 1 saved review needs closure',
    );
    expect(topbar.innerHTML).toContain('data-phase="closure"');
    expect(topbar.innerHTML).toContain('data-closure-target="area"');
    expect(topbar.innerHTML).toContain(
      'Current Contracts remains unconfirmed',
    );
    expect(topbar.innerHTML).toContain('Open current Contracts');
    expect(topbar.innerHTML).toContain('Close review');
    topbar.fireAction({
      'data-action': 'dismiss-recovery-intent-expiry-handoff',
    });
    expect(dismiss).toHaveBeenCalledOnce();
    expect(handle.getRecoveryIntentExpiryHandoff()).toBeNull();
    handle.dispose();
  });

  it('announces only user-started expired-area checking and retry transitions', async () => {
    const now = 1_700_002_100_000;
    const handoff: AttentionRecoveryIntentExpiryHandoff = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home server',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      deferredAt: now - 20 * 60_000,
      expiredAt: now - 5 * 60_000,
      phase: 'ready',
    };
    let publishChecking = (): void => undefined;
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentExpiryHandoff: handoff,
      onReviewRecoveryIntentExpiryHandoff: () => {
        publishChecking();
        return 'started';
      },
      onDismissRecoveryIntentExpiryHandoff: vi.fn(),
      now: () => now,
    });
    publishChecking = () => handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'checking',
    });
    await handle.whenLoaded();

    const announcer = firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )!;
    expect(announcer.textContent).toBe('');
    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({
      'data-action': 'review-recovery-intent-expiry-handoff',
    });
    expect(handle.isOpen()).toBe(false);
    expect(handle.getRecoveryIntentExpiryHandoff()?.phase).toBe('checking');
    expect(topbar.innerHTML).toContain('top-bar-attention--checking');
    expect(topbar.innerHTML).toContain(
      'No items need your attention; 1 saved review is being checked',
    );
    expect(announcer.textContent).toContain('Checking current Contracts');

    handle.setRecoveryIntentExpiryHandoff({
      ...handoff,
      phase: 'retry',
      retryReason: 'unavailable',
    });
    expect(announcer.textContent).toContain(
      'Current Contracts could not be confirmed',
    );
    expect(announcer.textContent).toContain('nothing will run automatically');

    handle.setRecoveryIntentExpiryHandoff(null);
    expect(announcer.textContent).toBe('');
    handle.dispose();
  });

  it('keeps a blocking saved return ahead of a quiet expired review in spoken priority', async () => {
    const now = 1_700_002_100_000;
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryExcursionReturn: {
        serverProfileId: 'profile-office',
        serverProfileLabel: 'Office server',
      },
      onReviewRecoveryExcursionReturn: vi.fn(() => 'opened' as const),
      initialRecoveryIntentExpiryHandoff: {
        serverProfileId: 'profile-home',
        serverProfileLabel: 'Home server',
        landingHash: '#contracts',
        areaLabel: 'Contracts',
        deferredAt: now - 20 * 60_000,
        expiredAt: now - 5 * 60_000,
        phase: 'retry',
        retryReason: 'unavailable',
      },
      onReviewRecoveryIntentExpiryHandoff: vi.fn(() => 'started' as const),
      onDismissRecoveryIntentExpiryHandoff: vi.fn(),
      now: () => now,
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    const announcer = firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )!;
    expect(announcer.textContent).toBe(
      'A saved return to Office server is ready to review.',
    );
    expect(announcer.textContent).not.toContain('Contracts');
    handle.dispose();
  });

  it('makes interrupted resolved verification an explicit safe re-entry', async () => {
    const areaInterrupted: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'verification_interrupted',
      remediation: 'escalated',
      reviewTarget: 'area',
      interruptionReason: 'connection',
    };
    const resolveReview = vi.fn(() => 'started' as const);
    const review = vi.fn(() => 'started' as const);
    const reviewServer = vi.fn(() => 'started' as const);
    const keepBlocked = vi.fn(() => 'started' as const);
    const deferVerification = vi.fn(() => 'started' as const);
    const dismiss = vi.fn();
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: areaInterrupted,
      onResumeRecoveryIntentContinuation: vi.fn(() => 'started' as const),
      onResolveRecoveryIntentReview: resolveReview,
      onReviewRecoveryIntentContinuation: review,
      onReviewRecoveryIntentServer: reviewServer,
      onKeepRecoveryIntentReviewBlocked: keepBlocked,
      onDeferRecoveryIntentVerification: deferVerification,
      onDismissRecoveryIntentContinuation: dismiss,
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      'data-phase="verification_interrupted"',
    );
    expect(topbar.innerHTML).toContain('The check was cut short');
    expect(topbar.innerHTML).toContain(
      'Your “Looks resolved” outcome and exact return are still saved',
    );
    expect(topbar.innerHTML).toContain('It won’t retry on its own');
    expect(topbar.innerHTML).toContain('Retry verification');
    expect(topbar.innerHTML).toContain('Review Contracts');
    expect(topbar.innerHTML).toContain('Stop recovery');
    expect(topbar.innerHTML).not.toContain(
      'Looks resolved &mdash; verify',
    );
    expect(topbar.innerHTML).not.toContain(
      'Still blocked &mdash; keep reminder',
    );
    expect(topbar.innerHTML).not.toContain('Home <private>');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Verification of Contracts was interrupted. It won’t retry on its own. Retry verification, review Contracts again, or stop recovery.',
    );
    expect(ATTENTION_TOPBAR_STYLES).toContain(
      '[data-phase="verification_interrupted"]',
    );

    // Only the persisted target's direct-review action is valid.
    topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    topbar.fireAction({
      'data-action': 'keep-recovery-intent-review-blocked',
    });
    topbar.fireAction({
      'data-action': 'defer-recovery-intent-verification',
    });
    expect(reviewServer).not.toHaveBeenCalled();
    expect(keepBlocked).not.toHaveBeenCalled();
    expect(deferVerification).not.toHaveBeenCalled();
    topbar.fireAction({
      'data-action': 'review-recovery-intent-continuation',
    });
    expect(review).toHaveBeenCalledWith(areaInterrupted);
    expect(handle.isOpen()).toBe(false);

    const serverInterrupted: AttentionRecoveryIntentContinuation = {
      ...areaInterrupted,
      reviewTarget: 'server',
    };
    handle.setRecoveryIntentContinuation(serverInterrupted);
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('Review server');
    expect(topbar.innerHTML).not.toContain(
      'data-action="review-recovery-intent-continuation"',
    );
    topbar.fireAction({
      'data-action': 'resolve-recovery-intent-review',
    });
    expect(resolveReview).toHaveBeenCalledWith(serverInterrupted);
    expect(handle.isOpen()).toBe(false);
    expect(dismiss).not.toHaveBeenCalled();
    handle.dispose();
  });

  it('bounds repeated verification interruptions with connection-first review', async () => {
    const handoff: AttentionRecoveryIntentContinuation = {
      serverProfileId: 'profile-home',
      serverProfileLabel: 'Home <private>',
      landingHash: '#contracts',
      areaLabel: 'Contracts',
      intent: 'choose_again',
      phase: 'verification_handoff',
      remediation: 'escalated',
      reviewTarget: 'area',
      interruptionReason: 'connection',
    };
    const resume = vi.fn(() => 'started' as const);
    const resolveReview = vi.fn(() => 'started' as const);
    const review = vi.fn(() => 'started' as const);
    const reviewServer = vi.fn(
      (): 'started' | 'unavailable' => 'started',
    );
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: handoff,
      onResumeRecoveryIntentContinuation: resume,
      onResolveRecoveryIntentReview: resolveReview,
      onReviewRecoveryIntentContinuation: review,
      onReviewRecoveryIntentServer: reviewServer,
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('data-phase="verification_handoff"');
    expect(topbar.innerHTML).toContain(
      'Look at the connection before checking again',
    );
    expect(topbar.innerHTML).toContain(
      'Two checks did not finish safely',
    );
    expect(topbar.innerHTML).toContain('stopped trying');
    expect(topbar.innerHTML).toContain('Look at the connection');
    expect(topbar.innerHTML).toContain('Review Contracts');
    expect(topbar.innerHTML).toContain('Stop recovery');
    expect(topbar.innerHTML).not.toContain('Retry verification');
    expect(topbar.innerHTML).not.toContain('Looks resolved');
    expect(topbar.innerHTML).not.toContain('Home <private>');
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Verification of Contracts was cut short twice. Recued stopped trying. Look at the Home <private> connection or Contracts, or stop recovery.',
    );

    // The closed-list reason participates in presentation identity. A later
    // interruption must update the cue even when phase, target, and route stay
    // unchanged through a live shell render.
    const navigationHandoff: AttentionRecoveryIntentContinuation = {
      ...handoff,
      interruptionReason: 'navigation',
    };
    handle.setRecoveryIntentContinuation(navigationHandoff);
    expect(topbar.innerHTML).toContain('The check keeps getting cut short');
    expect(topbar.innerHTML).not.toContain(
      'Look at the connection before checking again',
    );
    handle.setRecoveryIntentContinuation(handoff);
    expect(topbar.innerHTML).toContain(
      'Look at the connection before checking again',
    );

    // A synthetic stale outcome/retry cannot bypass the connection-aware cap.
    topbar.fireAction({
      'data-action': 'resolve-recovery-intent-review',
    });
    topbar.fireAction({
      'data-action': 'resume-recovery-intent-continuation',
    });
    expect(resolveReview).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(true);

    topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    expect(reviewServer).toHaveBeenCalledWith(handoff);
    expect(review).not.toHaveBeenCalled();
    expect(handle.isOpen()).toBe(false);

    reviewServer.mockReturnValue('unavailable');
    handle.open();
    expect(handle.isOpen()).toBe(true);
    topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    expect(handle.isOpen()).toBe(true);
    expect(topbar.innerHTML).toContain(
      'review Contracts instead, or stop recovery',
    );
    handle.dispose();

    // A degraded shell without Account must not advertise an unavailable
    // connection action; the route-owned review becomes the honest primary.
    const areaOnly = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: handoff,
      onResumeRecoveryIntentContinuation: resume,
      onReviewRecoveryIntentContinuation: review,
    });
    await areaOnly.handle.whenLoaded();
    areaOnly.topbar.fireAction({ 'data-action': 'open-attention' });
    expect(areaOnly.topbar.innerHTML).toContain(
      'Review Contracts before another check',
    );
    expect(areaOnly.topbar.innerHTML).toContain(
      'Look at Contracts, then say what happened',
    );
    expect(areaOnly.topbar.innerHTML).toContain(
      'review that area before another check',
    );
    expect(areaOnly.topbar.innerHTML).not.toContain(
      'Look at the connection before checking again',
    );
    expect(areaOnly.topbar.innerHTML).not.toContain(
      'data-action="review-recovery-intent-server"',
    );
    expect(firstByAttr(
      areaOnly.root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Verification of Contracts was cut short twice. Recued stopped trying. Look at Contracts, or stop recovery.',
    );
    areaOnly.handle.dispose();

    const stopOnly = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: handoff,
      onResumeRecoveryIntentContinuation: resume,
    });
    await stopOnly.handle.whenLoaded();
    stopOnly.topbar.fireAction({ 'data-action': 'open-attention' });
    expect(stopOnly.topbar.innerHTML).toContain(
      'There is nothing safe to open from here',
    );
    expect(stopOnly.topbar.innerHTML).toContain(
      'keep the saved return for later or stop recovery',
    );
    expect(stopOnly.topbar.innerHTML).not.toContain(
      'data-action="review-recovery-intent-continuation"',
    );
    expect(stopOnly.topbar.innerHTML).not.toContain(
      'data-action="review-recovery-intent-server"',
    );
    expect(firstByAttr(
      stopOnly.root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )?.textContent).toBe(
      'Verification of Contracts was cut short twice. Recued stopped trying. Keep it for later, or stop altogether.',
    );
    stopOnly.handle.dispose();

    const serverOnlyHandoff: AttentionRecoveryIntentContinuation = {
      ...handoff,
      reviewTarget: 'server',
      interruptionReason: 'reload',
    };
    const unavailableServer = mountFor({
      rows: () => [],
      asks: () => [],
      initialRecoveryIntentContinuation: serverOnlyHandoff,
      onResumeRecoveryIntentContinuation: resume,
      onReviewRecoveryIntentServer: vi.fn(() => 'unavailable' as const),
    });
    await unavailableServer.handle.whenLoaded();
    unavailableServer.topbar.fireAction({ 'data-action': 'open-attention' });
    unavailableServer.topbar.fireAction({
      'data-action': 'review-recovery-intent-server',
    });
    expect(unavailableServer.handle.isOpen()).toBe(true);
    expect(unavailableServer.topbar.innerHTML).toContain(
      'keep it for later, or stop recovery',
    );
    expect(unavailableServer.topbar.innerHTML).not.toContain(
      'review Contracts instead',
    );
    unavailableServer.handle.dispose();
  });

  it('covers reception inbox awaiting_approval holds through notification.pending_asks gateway.preflight attention', async () => {
    const receptionInboxAsk = ask('gw-reception-inbox-preflight', {
      title: 'Reception inbox approval required',
      text: 'gateway.preflight ask for a reception inbox awaiting_approval hold',
    });
    const { topbar, handle, runPendingAsksList } = mountFor({
      rows: () => [],
      asks: () => [receptionInboxAsk],
    });
    await handle.whenLoaded();

    expect(runPendingAsksList).toHaveBeenCalledTimes(1);
    expect(handle.getApprovals()).toEqual([]);
    expect(handle.getAsks().map((row) => row.ask_id)).toEqual([
      'gw-reception-inbox-preflight',
    ]);
    expect(topbar.innerHTML).toContain('top-bar-attention-badge');
    expect(topbar.innerHTML).toContain('>1<');

    topbar.fireAction({ 'data-action': 'open-attention' });

    // R20 — ONE unified list, no per-kind section headers.
    expect(topbar.innerHTML).not.toContain('Gateway asks');
    expect(topbar.innerHTML).toContain('class="attention-list"');
    expect(topbar.innerHTML).toContain('Reception inbox approval required');
    expect(topbar.innerHTML).toContain(
      'gateway.preflight ask for a reception inbox awaiting_approval hold',
    );
    // How long it has waited, never a category ("Connected action" was on
    // every ask, a held local booking included).
    expect(topbar.innerHTML).toMatch(/Waiting \d+w &middot; Answer to continue/);
    expect(topbar.innerHTML).not.toContain('Connected action');
    expect(topbar.innerHTML).not.toContain('notification.pending_asks');
    expect(topbar.innerHTML).toContain(
      `${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-reception-inbox-preflight"`,
    );
    handle.dispose();
  });

  it('keeps the ids line behind the disclosure: the owner\'s words stay in the open', async () => {
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-owner-words', {
          title: 'Approve: Send a composed email',
          text: [
            '"Send a composed email" is waiting for your approval.',
            'Write actions change data outside Recued, so Recued held it for you.',
            'Technical: recipe send-composed-mail, step send, action mail-send.',
            '',
            '  to: sam.rivera@meridian-systems.example',
            '',
            'Approve?',
          ].join('\n'),
        }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const detailsAt = html.indexOf('attention-row-payload');
    expect(html.indexOf('is waiting for your approval')).toBeLessThan(detailsAt);
    expect(html.indexOf('Technical: recipe send-composed-mail')).toBeGreaterThan(detailsAt);
    expect(html).toContain('<summary>Details (2)</summary>');
    handle.dispose();
  });

  it("D-336 §52 — a single held call's rows show once in the open, from the server's rows", async () => {
    // Its text lists them for Telegram, Slack and email; the row above shows them already.
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-held-rows', {
          title: 'Approve: Update a deal',
          text: [
            'An AI agent wants to run recued-core.hubspot.deal.update on main-crm.',
            'Write actions change data outside Recued, so Recued held it for you.',
            '',
            '- Deal ID: Harbor Line renewal (HubSpot Deal)',
            '- Deal stage: closedwon',
            '',
            'Approve?',
          ].join('\n'),
          details: [
            { label: 'Deal ID', value: 'Harbor Line renewal (HubSpot Deal)' },
            { label: 'Deal stage', value: 'closedwon' },
          ],
        }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const detailsAt = html.indexOf('attention-row-payload');
    expect(detailsAt).toBeGreaterThan(-1);
    // In the open: the server's rows, once each, and the question.
    const open = html.slice(0, detailsAt);
    expect(open.split('Harbor Line renewal (HubSpot Deal)').length - 1).toBe(1);
    expect(open).toContain('<dt>Deal ID</dt>');
    expect(open).not.toContain('- Deal ID:');
    expect(open).toContain('An AI agent wants to run');
    expect(html.indexOf('Approve?')).toBeLessThan(detailsAt);
    expect(html).toContain('<summary>Details (2)</summary>');
    handle.dispose();
  });

  it('collapses the argument payload behind a counted disclosure', async () => {
    // A real intake hold pushed the Approve button below a dozen lines of
    // identifiers. The question stays in the open; the payload is one
    // click away — the shape `renderAskCard` already gives the #approvals
    // queue and the Bridge panel.
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-payload', {
          title: 'Approve mail-send (write)',
          text: [
            'Recipe send-email wants to run mail-send (step send).',
            'Write actions change data outside Recued, so Recued held it for you.',
            '',
            '  to: sam.rivera@meridian-systems.example',
            '  subject: Re: Renewal',
            '  not set: cc, bcc, attachments',
            '',
            'Approve?',
          ].join('\n'),
        }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;

    expect(html).toContain('<summary>Details (3)</summary>');
    // COLLAPSED, NOT DROPPED — the owner decides which fields matter, so
    // every one of them is still on the surface where they answer.
    expect(html).toContain('sam.rivera@meridian-systems.example');
    expect(html).toContain('not set: cc, bcc, attachments');
    // The question the buttons answer is composed LAST for a reason: it
    // must not end up behind the disclosure with the payload.
    const detailsAt = html.indexOf('attention-row-payload');
    expect(html.indexOf('Approve?')).toBeLessThan(detailsAt);
    handle.dispose();
  });

  it('leaves out the terms of "Allow this session": the #approvals card shows them', async () => {
    // The owner, 2026-10-19: "for the popover … maybe not necessary because it
    // takes too much attention away". The terms' lines start at the left
    // margin, so without this they would sit in the open prose.
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-grant', {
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
        }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;

    expect(html).toContain('wants to run mail-send (step send).');
    expect(html).toContain('Approve?');
    expect(html).not.toContain('lets mail-send run');
    expect(html).not.toContain('these stay empty');
    expect(html).not.toContain('These may change');
    // The button is still there to press.
    expect(html).toContain('Allow this session');
    handle.dispose();
  });

  it('names what a held action would change, as the Approvals card does', async () => {
    // Live 2026-10-04: a held unlock read "wants to run …lock.unlock (step
    // unlock)" here with no door named, while the Approvals card said which.
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-unlock', {
          title: 'Approve home-assistant.lock.unlock (admin)',
          text: 'Recipe control-device wants to run home-assistant.lock.unlock (step unlock).\n\nApprove?',
          details: [
            { label: 'Device', value: 'lock.kitchen_door' },
            { label: 'body.transition', value: '<b>2</b>' },
            // 2026-12-24 — an id of Recued's own is on the ask's card, under "The technical bits".
            { label: 'signoff_id', value: '82e274b9-09b4', detail: true },
          ],
        }),
        ask('gw-no-details'),
        ask('gw-only-an-id', { details: [{ label: 'signoff_id', value: '82e274b9-09b4', detail: true }] }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    expect(html.split(ATTENTION_GATEWAY_ASK_DETAILS_ATTR)).toHaveLength(2);
    expect(html).toContain('<dt>Device</dt>');
    expect(html).toContain('<dd>lock.kitchen_door</dd>');
    // A raw key reads as the card reads it; a value is text, never markup.
    expect(html).toContain('<dt>Body transition</dt>');
    expect(html).toContain('<dd>&lt;b&gt;2&lt;/b&gt;</dd>');
    expect(html).not.toContain('82e274b9-09b4');
    // The values come before the prose, inside the unlock's own row.
    const rowAt = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-unlock"`);
    const detailsAt = html.indexOf(ATTENTION_GATEWAY_ASK_DETAILS_ATTR);
    expect(rowAt).toBeLessThan(detailsAt);
    expect(detailsAt).toBeLessThan(html.indexOf('wants to run home-assistant.lock.unlock'));
    handle.dispose();
  });

  it('leads to the card of an approval that hides a value, where the owner can see it (2026-12-28)', async () => {
    const typed = 'Types into the password field “Password”. The text is not shown here, because the field is for a password, a sign-in code or a card.';
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw/hides', { details: [{ label: 'password', value: HIDDEN_SECRET_VALUE }] }),
        ask('gw-folded', { details: [{ label: 'address', value: 'postgres://mia:•••@db.example.org', detail: true }] }),
        ask('gw-types', { text: typed, details: [{ label: 'steps', value: '2 steps, listed below' }] }),
        ask('gw-hides-nothing', { details: [{ label: 'to', value: 'dana@example.com' }] }),
      ],
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const links = [...topbar.innerHTML.matchAll(/<a [^>]*href="([^"]+)"[^>]*data-recued-attention-gateway-ask-hidden="([^"]+)">([^<]+)</gu)].map(([, href, id, words]) => [id, href, words]).sort();
    expect(links).toEqual([['gw-folded', '#approvals/gw-folded', 'See what is hidden'], ['gw-types', '#approvals/gw-types', 'See what is hidden'], ['gw/hides', '#approvals/gw%2Fhides', 'See what is hidden']]);
    expect(ATTENTION_GATEWAY_ASK_HIDDEN_ATTR).toBe('data-recued-attention-gateway-ask-hidden');
    handle.dispose();
  });

  it('D-336 slice N — leads a held chat write to its card in Chat, and closes as it goes', async () => {
    // The row stays read-only (D-270: the link owns editing). A held save's card in Chat
    // can change it before the yes; another held write's card is there to review.
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-save', { title: 'Save to memory', chat_plan: { session_id: 'sess-1', plan_id: 'plan-1', changeable: true } }),
        ask('gw-event', { title: 'Add a calendar event', chat_plan: { session_id: 'sess-1', plan_id: 'plan-2' } }),
        ask('gw-offer', { title: 'Worth remembering?', chat_session_id: 'sess-2' }),
        ask('gw-other'),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const rowOf = (id: string) => {
      const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="${id}"`);
      return html.slice(at, html.indexOf('</li>', at));
    };
    expect(rowOf('gw-save')).toContain('href="#chat/session/sess-1/plan/plan-1"');
    expect(rowOf('gw-save')).toContain('aria-label="Change it in Chat: Save to memory"');
    expect(rowOf('gw-save')).toContain(`${ATTENTION_GATEWAY_ASK_CHAT_LINK_ATTR}="gw-save"`);
    expect(rowOf('gw-event')).toContain('href="#chat/session/sess-1/plan/plan-2"');
    expect(rowOf('gw-event')).toContain('aria-label="Review in Chat: Add a calendar event"');
    // 2026-12-25 — the ask about how an answer turned out leads to the conversation it means.
    expect(rowOf('gw-offer')).toContain('href="#chat/session/sess-2"');
    expect(rowOf('gw-offer')).toContain('aria-label="Review in Chat: Worth remembering?"');
    expect(rowOf('gw-other')).not.toContain(ATTENTION_GATEWAY_ASK_CHAT_LINK_ATTR);
    // Its answers are still there to press, after the link.
    expect(rowOf('gw-save').indexOf(ATTENTION_GATEWAY_ASK_CHAT_LINK_ATTR))
      .toBeLessThan(rowOf('gw-save').indexOf('data-action="gateway-ask-answer"'));
    // Following it closes the tray, as a chat plan's "Review in Chat" does.
    topbar.fireAction({ 'data-action': 'open-chat-plan' });
    await tick();
    expect(topbar.innerHTML).not.toContain('role="dialog"');
    handle.dispose();
  });

  it('counts FIELDS behind the disclosure, not group headers', async () => {
    // `metadata:` opens a block and carries no value of its own. Counting
    // it would promise one more thing behind the disclosure than there is
    // — and the count is the only thing a reader has to judge a collapsed
    // payload by before deciding whether to open it.
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-grouped', {
          title: 'Approve intake.materialize (write)',
          text: [
            'Recipe intake wants to run intake.materialize (step go).',
            '',
            '  title: Dana Whitfield',
            '  metadata:',
            '    timeline: asap',
            '    budget_range: under_10k',
            '',
            'Approve?',
          ].join('\n'),
        }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(topbar.innerHTML).toContain('<summary>Details (3)</summary>');
    // The header and its leaves all survive into the disclosure.
    expect(topbar.innerHTML).toContain('metadata:');
    expect(topbar.innerHTML).toContain('budget_range: under_10k');
    handle.dispose();
  });

  it('leaves an ask with no indented payload exactly as it was', async () => {
    // The split is structural, so a custom ask or a peer's question — no
    // indented lines — renders with no disclosure at all rather than an
    // empty one.
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-plain', {
          title: 'Review HubSpot write',
          text: 'Allow update to HubSpot contact?',
        }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(topbar.innerHTML).toContain('Allow update to HubSpot contact?');
    expect(topbar.innerHTML).not.toContain('attention-row-payload');
    handle.dispose();
  });

  it('tags an ask with how long it has waited, as the Approvals card does', async () => {
    const raised = 1_700_000_000_000;
    const open = async (now: number): Promise<string> => {
      const { topbar, handle } = mountFor({
        rows: () => [],
        asks: () => [ask('gw-age', { created_at: raised })],
        now: () => now,
      });
      await handle.whenLoaded();
      topbar.fireAction({ 'data-action': 'open-attention' });
      const html = topbar.innerHTML;
      handle.dispose();
      return html;
    };
    expect(await open(raised + 5 * 60_000)).toContain('Waiting 5m &middot; Answer to continue');
    expect(await open(raised + 3 * 3_600_000)).toContain('Waiting 3h &middot; Answer to continue');
    expect(await open(raised + 10_000)).toContain('Raised just now &middot; Answer to continue');
  });

  it('opens the exact prepared run from the bell and offers no inline decision', async () => {
    let pending = true;
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => pending ? [ask('review', {
      title: 'Approve: Send an email', owner_review: { kind: 'preapproval', proposal_id: 'pap_review' }, options: [],
    })] : [] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    await handle.whenLoaded();
    expect(topbar.innerHTML).toContain('href="#approvals/preapproval/pap_review"');
    expect(topbar.innerHTML).toContain('Send an email');
    expect(topbar.innerHTML).not.toContain('Answer to continue');
    expect(topbar.innerHTML).not.toContain('data-action="gateway-ask-answer"');
    topbar.fireAction({ 'data-action': 'close-attention' });
    pending = false;
    topbar.fireAction({ 'data-action': 'open-attention' });
    await handle.whenLoaded();
    expect(topbar.innerHTML).not.toContain('pap_review');
    handle.dispose();
  });

  it('removes a review changed elsewhere while the bell stays open and stops checking once it is gone', async () => {
    vi.useFakeTimers();
    let pending = true;
    const { handle, runPendingAsksList, topbar } = mountFor({ rows: () => [], asks: () => pending ? [ask('review', {
      owner_review: { kind: 'preapproval', proposal_id: 'pap_email' }, options: [],
    })] : [] });
    try {
      await handle.whenLoaded();
      topbar.fireAction({ 'data-action': 'open-attention' });
      await handle.whenLoaded();
      expect(topbar.innerHTML).toContain('pap_email');
      pending = false;
      await vi.advanceTimersByTimeAsync(10_000);
      await handle.refreshApprovals(); // An unrelated repaint must not postpone the read.
      await vi.advanceTimersByTimeAsync(5_000);
      expect(topbar.innerHTML).not.toContain('pap_email');
      expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
      vi.mocked(runPendingAsksList).mockClear();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(runPendingAsksList).not.toHaveBeenCalled();
    } finally { handle.dispose(); vi.useRealTimers(); }
  });

  it('renders pending notification.pending_asks entries in the popover list with gateway labels', async () => {
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [
        ask('gw-1', {
          title: 'Review HubSpot write',
          text: 'Allow update to HubSpot contact?',
        }),
      ],
    });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });

    // R20 — ONE unified list, no per-kind section headers.
    expect(topbar.innerHTML).not.toContain('Gateway asks');
    expect(topbar.innerHTML).toContain('class="attention-list"');
    expect(topbar.innerHTML).toContain('Review HubSpot write');
    expect(topbar.innerHTML).toContain('Allow update to HubSpot contact?');
    // How long it has waited, never a category ("Connected action" was on
    // every ask, a held local booking included).
    expect(topbar.innerHTML).toMatch(/Waiting \d+w &middot; Answer to continue/);
    expect(topbar.innerHTML).not.toContain('Connected action');
    expect(topbar.innerHTML).not.toContain('notification.pending_asks');
    expect(topbar.innerHTML).toContain(
      `${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-1"`,
    );
    expect(topbar.innerHTML).toContain('data-action="gateway-ask-answer"');
    expect(topbar.innerHTML).toContain(
      'aria-label="Approve: Review HubSpot write"',
    );
    expect(topbar.innerHTML).toContain(ATTENTION_SEE_ALL_LINK_ATTR);
    handle.dispose();
  });

  it('refreshes pending asks from notification.ask and notification.ask_closed broadcasts', async () => {
    let asks: ReadonlyArray<ServerPendingAsk> = [];
    const runPendingAsksList = vi.fn(async () => ({ asks }));
    const { topbar, handle, sub } = mountFor({
      rows: () => [],
      runPendingAsksList,
    });
    await handle.whenLoaded();
    expect(sub.count('notification.ask')).toBe(1);
    expect(sub.count('notification.ask_closed')).toBe(1);
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');

    asks = [ask('gw-live')];
    sub.fire('notification.ask', {
      kind: 'notification.ask',
      ask_id: 'gw-live',
    });
    await tick();

    expect(runPendingAsksList).toHaveBeenCalledTimes(2);
    expect(topbar.innerHTML).toContain('top-bar-attention-badge');
    expect(topbar.innerHTML).toContain('>1<');
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(
      `${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-live"`,
    );

    asks = [];
    sub.fire('notification.ask_closed', {
      kind: 'notification.ask_closed',
      ask_id: 'gw-live',
    });
    await tick();

    expect(runPendingAsksList).toHaveBeenCalledTimes(3);
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    expect(topbar.innerHTML).toContain('You&rsquo;re all caught up');
    handle.dispose();
  });

  it('answers a gateway ask through notification.submitAnswer and refreshes the union count', async () => {
    let asks: ReadonlyArray<ServerPendingAsk> = [ask('gw-submit')];
    const runPendingAsksList = vi.fn(async () => ({ asks }));
    const runPendingAskSubmitAnswer = vi.fn(async () => {
      asks = [];
      return { ok: true as const };
    });
    const { topbar, handle } = mountFor({
      rows: () => [],
      runPendingAsksList,
      runPendingAskSubmitAnswer,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    topbar.fireAction({
      'data-action': 'gateway-ask-answer',
      'data-ask-id': 'gw-submit',
      'data-option-id': 'approve',
    });
    await tick();

    expect(runPendingAskSubmitAnswer).toHaveBeenCalledTimes(1);
    expect(runPendingAskSubmitAnswer).toHaveBeenCalledWith({
      ask_id: 'gw-submit',
      option_id: 'approve',
    });
    expect(runPendingAsksList).toHaveBeenCalledTimes(2);
    expect(handle.getAsks()).toEqual([]);
    expect(topbar.innerHTML).not.toContain(
      `${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-submit"`,
    );
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    handle.dispose();
  });

  it('D-410 ruling 17 — an Always allow cancelled in the warning before it keeps its row, saying nothing', async () => {
    const runPendingAskSubmitAnswer = vi.fn<AsksSubmitAnswerCaller>()
      .mockRejectedValueOnce(new RpcError('aborted', 'Nothing was changed.', undefined, 'notification.submitAnswer'))
      .mockRejectedValueOnce(new Error('offline'));
    const always = ask('gw-always', { options: [{ id: 'approve', label: 'Approve' },
      { id: 'allow_trigger', label: 'Always allow for this trigger' }, { id: 'reject', label: 'Reject' }] });
    const { topbar, handle } = mountFor({
      rows: () => [],
      runPendingAsksList: vi.fn(async () => ({ asks: [always] })),
      runPendingAskSubmitAnswer,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const answer = { 'data-action': 'gateway-ask-answer', 'data-ask-id': 'gw-always', 'data-option-id': 'allow_trigger' };
    const confirmed = async (): Promise<void> => { topbar.fireAction(answer); topbar.fireAction(answer); await tick(); };
    await confirmed();
    expect(runPendingAskSubmitAnswer).toHaveBeenCalledWith({ ask_id: 'gw-always', option_id: 'allow_trigger' });
    // The row stays, answerable, and nothing says it failed: a cancel is the caller's own abort, which the tray never
    // shows (`resolveSurfaceErrorDisplay`).
    expect(handle.getAsks().map((each) => each.ask_id)).toEqual(['gw-always']);
    expect(topbar.innerHTML).toContain(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-always"`);
    expect(topbar.innerHTML).not.toContain('aria-busy="true"');
    expect(topbar.innerHTML).not.toContain('Couldn&#39;t answer gateway ask');
    expect(topbar.innerHTML).not.toContain('Cancelled.');
    // The owner took the whole answer back, so it asks for its second click again.
    expect(topbar.innerHTML).not.toContain(ATTENTION_GATEWAY_ASK_CONFIRM_ATTR);
    // Answered again and failing for another reason: said so, and one click tries it once more.
    await confirmed();
    expect(topbar.innerHTML).toContain('Couldn&#39;t answer gateway ask');
    expect(topbar.innerHTML).toContain('Confirm: Always allow for this trigger');
    topbar.fireAction(answer);
    expect(runPendingAskSubmitAnswer).toHaveBeenCalledTimes(3);
    handle.dispose();
  });

  // 2026-12-26 — the owner: "in webclient -> always allow youtube.com -> click -> done, bridge -> … confirm?": one rule
  // everywhere. This list took one click for everything, what cannot be undone included.
  const ASKS_TWICE = {
    removal: ask('gw-remove', { title: 'Approve: Remove an event — cannot be undone',
      options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }] }),
    site: ask('gw-site', { title: 'Approve: Click a button on a page', options: [{ id: 'approve', label: 'Approve' },
      { id: 'allow_site_always', label: 'Always allow youtube.com' }, { id: 'deny', label: 'Deny' }] }),
  };
  const answerOf = (ask_id: string, option_id: string) =>
    ({ 'data-action': 'gateway-ask-answer', 'data-ask-id': ask_id, 'data-option-id': option_id });
  const openedWith = async (...asks: ReturnType<typeof ask>[]) => {
    const runPendingAskSubmitAnswer = vi.fn<AsksSubmitAnswerCaller>(() => new Promise(() => {}));
    const { topbar, handle } = mountFor({ rows: () => [], runPendingAsksList: vi.fn(async () => ({ asks })), runPendingAskSubmitAnswer });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    return { topbar, handle, sent: runPendingAskSubmitAnswer };
  };

  it.each([
    ['what cannot be undone', ASKS_TWICE.removal, 'approve', 'Confirm: Approve', 'This cannot be undone. Confirm only if you mean it.'],
    ['an answer that allows more than this one time', ASKS_TWICE.site, 'allow_site_always', 'Confirm: Always allow youtube.com',
      'This allows more than this one time. Confirm only if you mean it.'],
  ])('asks a second click for %s, on its own button, saying why', async (_name, held, option_id, label, why) => {
    const { topbar, handle, sent } = await openedWith(held);
    expect(topbar.innerHTML).not.toContain(ATTENTION_GATEWAY_ASK_CONFIRM_ATTR);
    // Room for the longer label from the start: the button stays where it was clicked.
    expect([...topbar.innerHTML.matchAll(/data-recued-asks-again="([^"]+)"/gu)].map(([, room]) => room)).toEqual([label]);
    topbar.fireAction(answerOf(held.ask_id, option_id));
    await tick();
    expect(sent).not.toHaveBeenCalled();
    expect(topbar.innerHTML).toContain(`${ATTENTION_GATEWAY_ASK_CONFIRM_ATTR}="${held.ask_id}">${why}`);
    const button = topbar.innerHTML.split('<button').find((each) => each.includes(`data-option-id="${option_id}"`))!;
    expect(button).toContain('attention-row-action--confirm');
    expect(button).toContain(`aria-label="${label}: `);
    topbar.fireAction(answerOf(held.ask_id, option_id));
    expect(sent.mock.calls).toEqual([[{ ask_id: held.ask_id, option_id }]]);
    handle.dispose();
  });

  it('answers a plain yes with one click, and a no to what cannot be undone', async () => {
    const { topbar, handle, sent } = await openedWith(ASKS_TWICE.site, ASKS_TWICE.removal);
    topbar.fireAction(answerOf('gw-site', 'approve'));
    topbar.fireAction(answerOf('gw-remove', 'deny'));
    expect(sent.mock.calls).toEqual([[{ ask_id: 'gw-site', option_id: 'approve' }], [{ ask_id: 'gw-remove', option_id: 'deny' }]]);
    handle.dispose();
  });

  // One click gives a plain yes, so a new approval must not come up under the pointer of someone about to give it.
  it('keeps its rows where they are while it is open, a new one at the end, and opens with the newest first', async () => {
    let asks = [ask('gw-1', { created_at: 1_700_000_000_100 }), ask('gw-3', { created_at: 1_700_000_000_300 })];
    const { topbar, handle, sub } = mountFor({ rows: () => [approval('ap-2', { created_at: 1_700_000_000_200 })], asks: () => asks });
    await handle.whenLoaded();
    const rows = (): string[] => [...topbar.innerHTML.matchAll(/data-(?:ask|approval)-id="([^"]+)"/g)].map(([, id]) => id!)
      .filter((id, at, all) => all.indexOf(id) === at);
    const bell = { 'data-action': 'open-attention' };
    topbar.fireAction(bell);
    expect(rows()).toEqual(['gw-3', 'ap-2', 'gw-1']);
    asks = [...asks, ask('gw-4', { created_at: 1_700_000_000_400 })];
    sub.fire('notification.ask', { kind: 'notification.ask', ask_id: 'gw-4' });
    await handle.whenLoaded();
    expect(rows()).toEqual(['gw-3', 'ap-2', 'gw-1', 'gw-4']);
    // Answered elsewhere, one leaves; the others stay in their order.
    asks = asks.filter(({ ask_id }) => ask_id !== 'gw-3');
    sub.fire('notification.ask_closed', { kind: 'notification.ask_closed', ask_id: 'gw-3' });
    await handle.whenLoaded();
    expect(rows()).toEqual(['ap-2', 'gw-1', 'gw-4']);
    topbar.fireAction(bell);
    topbar.fireAction(bell);
    expect(rows()).toEqual(['gw-4', 'ap-2', 'gw-1']);
    handle.dispose();
  });

  it('opened before its lists are there, it leads with the newest once both are', async () => {
    let load!: (value: { asks: ServerPendingAsk[] }) => void;
    const { topbar, handle } = mountFor({ rows: () => [approval('ap-2', { created_at: 1_700_000_000_200 })],
      runPendingAsksList: () => new Promise((resolve) => { load = resolve; }) });
    topbar.fireAction({ 'data-action': 'open-attention' });
    await tick();
    load({ asks: [ask('gw-3', { created_at: 1_700_000_000_300 })] });
    await handle.whenLoaded();
    expect(topbar.innerHTML.indexOf('data-ask-id="gw-3"')).toBeGreaterThan(-1);
    expect(topbar.innerHTML.indexOf('data-ask-id="gw-3"')).toBeLessThan(topbar.innerHTML.indexOf('data-approval-id="ap-2"'));
    handle.dispose();
  });

  // The row that moves up has its button where the answered one had it, and the button that asks stands in its own place.
  it('two quick clicks on one spot give no lasting answer, and none for the next approval', async () => {
    const { topbar, handle, sent } = await openedWith(ASKS_TWICE.site, ASKS_TWICE.removal);
    const spot = (timeStamp: number) => ({ detail: 1, clientX: 700, clientY: 300, timeStamp });
    vi.spyOn(performance, 'now').mockReturnValue(9_001_700);
    sent.mockResolvedValue({ ok: true } as never);
    topbar.fireAction(answerOf('gw-site', 'allow_site_always'), spot(9_000_000));
    topbar.fireAction(answerOf('gw-site', 'allow_site_always'), spot(9_000_150));
    expect(sent).not.toHaveBeenCalled();
    expect(topbar.innerHTML).toContain('Confirm: Always allow youtube.com');
    topbar.fireAction(answerOf('gw-site', 'allow_site_always'), spot(9_001_600));
    expect(sent).toHaveBeenCalledTimes(1);
    await tick();
    topbar.fireAction(answerOf('gw-remove', 'deny'), spot(9_002_300));
    expect(sent).toHaveBeenCalledTimes(1);
    topbar.fireAction(answerOf('gw-remove', 'deny'), spot(9_002_900));
    expect(sent.mock.calls.at(-1)).toEqual([{ ask_id: 'gw-remove', option_id: 'deny' }]);
    vi.restoreAllMocks();
    handle.dispose();
  });

  it('a first click on one answer is none for another that asks twice too', async () => {
    const both = ask('gw-both', { title: 'Approve: Click a button on a page', options: [{ id: 'approve', label: 'Approve' },
      { id: 'allow_site_session', label: 'Allow on youtube.com for this session' }, { id: 'allow_site_always', label: 'Always allow youtube.com' }] });
    const { topbar, handle, sent } = await openedWith(both);
    topbar.fireAction(answerOf('gw-both', 'allow_site_session'));
    topbar.fireAction(answerOf('gw-both', 'allow_site_always'));
    expect(sent).not.toHaveBeenCalled();
    expect([...topbar.innerHTML.matchAll(/>\s*(Confirm: [^<]+?)\s*</gu)].map(([, label]) => label)).toEqual(['Confirm: Always allow youtube.com']);
    topbar.fireAction(answerOf('gw-both', 'allow_site_always'));
    expect(sent).toHaveBeenCalledWith({ ask_id: 'gw-both', option_id: 'allow_site_always' });
    handle.dispose();
  });

  it('one that goes away without an answer given here holds the next click: the others moved up', async () => {
    let asks = [ask('gw-1', { created_at: 1_700_000_000_100 }), ask('gw-3', { created_at: 1_700_000_000_300 })];
    const runPendingAskSubmitAnswer = vi.fn(async () => ({ ok: true as const }));
    const { topbar, handle, sub } = mountFor({ rows: () => [], runPendingAsksList: vi.fn(async () => ({ asks })), runPendingAskSubmitAnswer });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    vi.spyOn(performance, 'now').mockReturnValue(20_000_000);
    asks = asks.filter(({ ask_id }) => ask_id !== 'gw-3');
    sub.fire('notification.ask_closed', { kind: 'notification.ask_closed', ask_id: 'gw-3' });
    await handle.whenLoaded();
    const click = (timeStamp: number): void => { topbar.fireAction(answerOf('gw-1', 'reject'), { detail: 1, clientX: 700, clientY: 300, timeStamp }); };
    click(20_000_300);
    expect(runPendingAskSubmitAnswer).not.toHaveBeenCalled();
    click(20_001_300);
    expect(runPendingAskSubmitAnswer).toHaveBeenCalledWith({ ask_id: 'gw-1', option_id: 'reject' });
    vi.restoreAllMocks();
    handle.dispose();
  });

  it('one answered here holds no click on another further away, and neither does one that went while the list was closed', async () => {
    let asks = [1, 2, 3].map((n) => ask(`gw-${n}`, { created_at: 1_700_000_000_000 + n }));
    const runPendingAskSubmitAnswer = vi.fn(async ({ ask_id }: { ask_id: string }) => {
      asks = asks.filter((each) => each.ask_id !== ask_id);
      return { ok: true as const };
    });
    const { topbar, handle, sub } = mountFor({ rows: () => [], runPendingAsksList: vi.fn(async () => ({ asks })), runPendingAskSubmitAnswer });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    vi.spyOn(performance, 'now').mockReturnValue(30_000_100);
    topbar.fireAction(answerOf('gw-3', 'approve'), { detail: 1, clientX: 700, clientY: 300, timeStamp: 30_000_000 });
    await handle.whenLoaded();
    await tick();
    topbar.fireAction(answerOf('gw-1', 'approve'), { detail: 1, clientX: 700, clientY: 600, timeStamp: 30_000_400 });
    await tick();
    expect(runPendingAskSubmitAnswer.mock.calls.map(([sent]) => sent.ask_id)).toEqual(['gw-3', 'gw-1']);
    // Closed, one goes away on its own; opened at once, nothing moved under the pointer.
    asks = [ask('gw-4'), ask('gw-5')];
    sub.fire('notification.ask', { kind: 'notification.ask', ask_id: 'gw-5' });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    vi.spyOn(performance, 'now').mockReturnValue(30_010_000);
    asks = [ask('gw-4')];
    sub.fire('notification.ask_closed', { kind: 'notification.ask_closed', ask_id: 'gw-5' });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction(answerOf('gw-4', 'approve'), { detail: 1, clientX: 700, clientY: 300, timeStamp: 30_010_300 });
    await tick();
    expect(runPendingAskSubmitAnswer.mock.calls.at(-1)![0].ask_id).toBe('gw-4');
    vi.restoreAllMocks();
    handle.dispose();
  });

  it('each approval keeps its own question, and closing the list ends them all', async () => {
    const { topbar, handle, sent } = await openedWith(ASKS_TWICE.site, ASKS_TWICE.removal);
    topbar.fireAction(answerOf('gw-site', 'allow_site_always'));
    // Another approval asks too, and the first one's line stays: gone, it would move the rows below it under the pointer.
    topbar.fireAction(answerOf('gw-remove', 'approve'));
    const asked = [...topbar.innerHTML.matchAll(/aria-describedby="(recued-attention-gateway-ask-confirm[^"]*)"/gu)].map(([, id]) => id!);
    expect(new Set(asked).size).toBe(2);
    for (const id of asked) expect(topbar.innerHTML.split(`id="${id}"`)).toHaveLength(2);
    expect(sent).not.toHaveBeenCalled();
    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).not.toContain(ATTENTION_GATEWAY_ASK_CONFIRM_ATTR);
    topbar.fireAction(answerOf('gw-site', 'allow_site_always'));
    expect(sent).not.toHaveBeenCalled();
    handle.dispose();
  });

  // D-188 — the owner's ruling of 2026-11-08: an approval the server's pause holds back says
  // so in its row and its held answers send nothing; declining still works.
  it('D-188 — says why a held approval waits, and sends only the answers that still work', async () => {
    const paused = {
      message: 'The server is paused. Resume it to approve this; you can still deny it.',
      allowed_options: ['reject'],
    };
    const runPendingAskSubmitAnswer = vi.fn(async () => ({ ok: true as const }));
    const { topbar, handle } = mountFor({
      rows: () => [],
      runPendingAsksList: vi.fn(async () => ({ asks: [ask('gw-paused', { paused })] })),
      runPendingAskSubmitAnswer,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(`${ATTENTION_GATEWAY_ASK_PAUSED_ATTR}="gw-paused"`);
    expect(topbar.innerHTML).toContain(paused.message);
    const approveButton = topbar.innerHTML.slice(
      topbar.innerHTML.lastIndexOf('<button', topbar.innerHTML.indexOf('data-option-id="approve"')),
      topbar.innerHTML.indexOf('</button>', topbar.innerHTML.indexOf('data-option-id="approve"')),
    );
    expect(approveButton).toContain(`${ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR}=""`);
    expect(approveButton).toContain('aria-disabled="true"');
    const rejectButton = topbar.innerHTML.slice(
      topbar.innerHTML.lastIndexOf('<button', topbar.innerHTML.indexOf('data-option-id="reject"')),
      topbar.innerHTML.indexOf('</button>', topbar.innerHTML.indexOf('data-option-id="reject"')),
    );
    expect(rejectButton).not.toContain(ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR);

    topbar.fireAction({
      'data-action': 'gateway-ask-answer',
      'data-ask-id': 'gw-paused',
      'data-option-id': 'approve',
      [ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR]: '',
    });
    await tick();
    expect(runPendingAskSubmitAnswer).not.toHaveBeenCalled();
    topbar.fireAction({
      'data-action': 'gateway-ask-answer',
      'data-ask-id': 'gw-paused',
      'data-option-id': 'reject',
    });
    await tick();
    expect(runPendingAskSubmitAnswer).toHaveBeenCalledWith({ ask_id: 'gw-paused', option_id: 'reject' });
    handle.dispose();
  });

  it('resolves an approval inline, removes it, and updates the badge count', async () => {
    let rows: ReadonlyArray<ServerPendingApproval> = [approval('ap-1')];
    const runApprovalResolve = vi.fn(async (args) => {
      rows = [];
      return { approval_id: args.approval_id, accepted: true as const };
    });
    const { topbar, handle } = mountFor({
      rows: () => rows,
      runApprovalResolve,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    topbar.fireAction({
      'data-action': 'approval-decide-server',
      'data-approval-id': 'ap-1',
      'data-decision': 'approve',
    });
    await tick();

    expect(runApprovalResolve).toHaveBeenCalledTimes(1);
    expect(runApprovalResolve).toHaveBeenCalledWith({
      approval_id: 'ap-1',
      decision: 'approve',
    });
    expect(handle.getApprovals()).toEqual([]);
    expect(topbar.innerHTML).not.toContain('data-approval-id="ap-1"');
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    handle.dispose();
  });

  it('reports an unresolved inline decision as in-flight work', async () => {
    let rows: ReadonlyArray<ServerPendingApproval> = [approval('ap-owned')];
    let resolveDecision!: () => void;
    const decision = new Promise<void>((resolve) => {
      resolveDecision = resolve;
    });
    const { topbar, handle } = mountFor({
      rows: () => rows,
      runApprovalResolve: vi.fn(async (args) => {
        await decision;
        rows = [];
        return { approval_id: args.approval_id, accepted: true as const };
      }),
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(handle.hasInFlightWork()).toBe(false);

    topbar.fireAction({
      'data-action': 'approval-decide-server',
      'data-approval-id': 'ap-owned',
      'data-decision': 'approve',
    });
    expect(handle.hasInFlightWork()).toBe(true);

    resolveDecision();
    await tick(12);
    expect(handle.hasInFlightWork()).toBe(false);
    handle.dispose();
  });

  it('refreshes from approval.subscribe push events and the D-121 approval bus', async () => {
    let rows: ReadonlyArray<ServerPendingApproval> = [approval('ap-1')];
    const runApprovalList = vi.fn(async () => ({ approvals: rows }));
    const { topbar, handle, approvalChanged, sub } = mountFor({
      rows: () => rows,
      runApprovalList,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(approvalChanged.count()).toBe(1);
    expect(sub.count('approval')).toBe(1);
    expect(sub.count('notification.ask')).toBe(1);
    expect(sub.count('notification.ask_closed')).toBe(1);
    // D-410 slice 10, part 3 — and an ask listed with no notice anywhere, which counts here too.
    expect(sub.count('notification.ask_listed')).toBe(1);

    rows = [approval('ap-2')];
    approvalChanged.fire(2, 1);
    await tick();
    expect(runApprovalList).toHaveBeenCalledTimes(2);
    expect(topbar.innerHTML).toContain('data-approval-id="ap-2"');

    rows = [];
    sub.fire('approval', {
      kind: 'approval',
      subkind: 'resolved',
      id: 'ap-2',
      cursor: 3,
    });
    await tick();
    expect(runApprovalList).toHaveBeenCalledTimes(3);
    expect(topbar.innerHTML).toContain('You&rsquo;re all caught up');
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    handle.dispose();
  });

  it('renders a calm all-caught-up state when no decision is pending', async () => {
    const { topbar, handle } = mountFor({ rows: () => [] });
    await handle.whenLoaded();

    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(topbar.innerHTML).toContain('You&rsquo;re all caught up');
    expect(topbar.innerHTML).toContain('No items are waiting on you.');
    expect(topbar.innerHTML).not.toContain('top-bar-attention-badge');
    handle.dispose();
  });

  it('removes the persistent host and unsubscribes on dispose', async () => {
    const { doc, root, handle, approvalChanged, sub } = mountFor();
    await handle.whenLoaded();
    expect(root.childList).toHaveLength(4);
    expect(firstByAttr(
      root,
      ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    )).toBeDefined();

    handle.dispose();

    expect(root.childList).toHaveLength(0);
    expect(approvalChanged.unsubCount()).toBe(1);
    // Approvals, the asks raised, listed (D-410 slice 10, part 3) and closed, and D-410 part 5b's case change.
    expect(sub.unsubCount()).toBe(5);
    expect(doc.listeners.get('click')?.size ?? 0).toBe(0);
    expect(doc.listeners.get('keydown')?.size ?? 0).toBe(0);
  });
});

describe('D-174 - attention popover: re-arms approval.subscribe on reconnect', () => {
  it('re-runs the subscription + refreshes the queues on a reconnect fire', async () => {
    const reconnect = makeFakeReconnect();
    const { handle, runApprovalSubscribe, runApprovalList } = mountFor({ reconnect });
    await handle.whenLoaded();
    const subsBefore = (runApprovalSubscribe as ReturnType<typeof vi.fn>).mock.calls.length;
    const listBefore = (runApprovalList as ReturnType<typeof vi.fn>).mock.calls.length;

    reconnect.fire(); // server back up
    await tick();

    expect((runApprovalSubscribe as ReturnType<typeof vi.fn>).mock.calls.length)
      .toBeGreaterThan(subsBefore);
    expect((runApprovalList as ReturnType<typeof vi.fn>).mock.calls.length)
      .toBeGreaterThan(listBefore);
    handle.dispose();
  });

  it('detaches the reconnect listener on dispose', async () => {
    const reconnect = makeFakeReconnect();
    const { handle } = mountFor({ reconnect });
    await handle.whenLoaded();
    expect(reconnect.listenerCount()).toBe(1);
    handle.dispose();
    expect(reconnect.listenerCount()).toBe(0);
    expect(() => reconnect.fire()).not.toThrow();
  });

  it('resets the seq baseline on reconnect so a restarted server\'s low-seq events are accepted', async () => {
    const reconnect = makeFakeReconnect();
    let subSeq = 42; // pre-restart high-water
    const runApprovalSubscribe = vi.fn(async () => ({ approvals: [], seq: subSeq }));
    const runApprovalList = vi.fn(async () => ({ approvals: [] }));
    const { handle, approvalChanged } = mountFor({
      runApprovalSubscribe,
      runApprovalList,
      reconnect,
    });
    await handle.whenLoaded();
    subSeq = 0; // server restarts → seq epoch resets
    reconnect.fire();
    await tick();
    const listBefore = runApprovalList.mock.calls.length;
    // Post-restart event at seq 1 must be ACCEPTED (baseline reset to 0), not
    // dropped as `1 <= 42` — otherwise the always-present badge stops updating.
    approvalChanged.fire(1, 0);
    await tick();
    expect(runApprovalList.mock.calls.length).toBeGreaterThan(listBefore);
    handle.dispose();
  });
});

describe('D-174 / R20 - bell popover: chat plans + destructive confirm', () => {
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
    proposed_at: 1_700_000_000_700,
    ...over,
  });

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

  it('renders chat-plan rows in the unified peek + resolves via runChatPlanResolve', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-1', { message_id: 'message-review' }),
    ]);
    const runChatPlanResolve = vi.fn(async () => ({ ok: true }));
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans: chatPlans.store,
      runChatPlanResolve,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(topbar.innerHTML).toContain('Run Mail send');
    expect(topbar.innerHTML).toContain('Chat approval &middot; Recipe');
    expect(topbar.innerHTML).toContain('aria-label="Approve: Mail send"');
    expect(topbar.innerHTML).toContain(
      'aria-label="Review Mail send in Chat"',
    );
    expect(topbar.innerHTML).toContain('data-action="chat-plan-decide"');

    topbar.fireAction({
      'data-action': 'chat-plan-decide',
      'data-plan-id': 'pl-1',
      'data-decision': 'approve',
    });
    await tick();
    expect(runChatPlanResolve).toHaveBeenCalledWith({
      plan_id: 'pl-1',
      decision: 'approve',
    });
    expect(topbar.innerHTML).not.toContain('data-action="chat-plan-decide"');
    expect(topbar.innerHTML).toContain(
      `${ATTENTION_CHAT_PLAN_RESOLUTION_ATTR}="pl-1"`,
    );
    expect(topbar.innerHTML).toContain('Approved mail-send');
    expect(topbar.innerHTML).toContain(
      'You said yes to exactly these details. Nothing has run yet.',
    );
    expect(topbar.innerHTML).toContain('Carry on in Chat');
    expect(topbar.innerHTML).toContain(
      'href="#chat/session/s1/plan/pl-1/answer/message-review"',
    );
    expect(topbar.innerHTML).not.toContain('You&rsquo;re all caught up');
    const announcer = firstByAttr(
      root,
      ATTENTION_CHAT_PLAN_RESOLUTION_ANNOUNCER_ATTR,
    )!;
    expect(announcer.getAttribute('role')).toBe('status');
    expect(announcer.getAttribute('aria-live')).toBe('polite');
    expect(announcer.textContent).toContain(
      'You said yes to exactly these details. Nothing has run yet.',
    );
    topbar.fireAction({ 'data-action': 'open-chat-plan' });
    await tick();
    expect(topbar.innerHTML).not.toContain('role="dialog"');
    handle.dispose();
  });

  it('announces a resolution only when the attention handoff is visible', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-tab', { message_id: 'message-tab' }),
    ]);
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans: chatPlans.store,
      runChatPlanResolve: vi.fn(async () => ({ ok: true })),
    });
    await handle.whenLoaded();
    const announcer = firstByAttr(
      root,
      ATTENTION_CHAT_PLAN_RESOLUTION_ANNOUNCER_ATTR,
    )!;
    chatPlans.resolve('pl-tab', 'approved');
    expect(topbar.innerHTML).not.toContain(
      ATTENTION_CHAT_PLAN_RESOLUTION_ATTR,
    );
    expect(announcer.textContent).toBe('');

    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain(ATTENTION_CHAT_PLAN_RESOLUTION_ATTR);
    expect(announcer.textContent).toContain(
      'You said yes to exactly these details. Nothing has run yet.',
    );
    handle.dispose();
  });

  it('keeps an unverified-queue warning visible beside a resolution receipt', async () => {
    const resolution: PendingChatPlanResolution = {
      plan_id: 'pl-unverified',
      session_id: 's1',
      turn_id: 't1',
      message_id: 'message-unverified',
      tool: 'mail-send',
      outcome: 'approved',
      resolved_at: 1_700_000_001_000,
    };
    const chatPlans = {
      list: (): ReadonlyArray<PendingChatPlan> => [],
      latestResolution: (): PendingChatPlanResolution => resolution,
      state: () => ({
        phase: 'error' as const,
        error: new Error('snapshot unavailable'),
      }),
      subscribe: (): (() => void) => () => {},
    };
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(topbar.innerHTML).toContain(ATTENTION_CHAT_PLAN_RESOLUTION_ATTR);
    expect(topbar.innerHTML).toContain('We couldn&rsquo;t verify the queue');
    handle.dispose();
  });

  it('labels a fresh retry approval as new permission after uncertainty', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-fresh', { retry_of_plan_id: 'pl-uncertain' }),
    ]);
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans: chatPlans.store,
      runChatPlanResolve: vi.fn(async () => ({ ok: true })),
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(topbar.innerHTML).toContain('Review again: Mail send');
    expect(topbar.innerHTML).toContain('A new yes &middot; Recipe');
    expect(topbar.innerHTML).toContain(
      'Your earlier yes was used up. Look at this again before you say yes.',
    );
    expect(topbar.innerHTML).toContain(
      'data-retry-of-plan-id="pl-uncertain"',
    );

    handle.dispose();
  });

  it('links recovered plans to Chat and withholds approval without exact details', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-unavailable', {
        message_id: 'message-review',
        args: null,
        payload_available: false,
      }),
    ]);
    const runChatPlanResolve = vi.fn(async () => ({ ok: true }));
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans: chatPlans.store,
      runChatPlanResolve,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    expect(topbar.innerHTML).toContain(ATTENTION_CHAT_PLAN_LINK_ATTR);
    expect(topbar.innerHTML).toContain(
      'href="#chat/session/s1/plan/pl-unavailable/answer/message-review"',
    );
    expect(topbar.innerHTML).toContain(
      'Recued cannot get the details back.',
    );
    expect(topbar.innerHTML).toMatch(
      /data-decision="approve"\s+data-plan-id="pl-unavailable" disabled/,
    );
    expect(topbar.innerHTML).not.toMatch(
      /data-decision="reject"\s+data-plan-id="pl-unavailable" disabled/,
    );

    topbar.fireAction({
      'data-action': 'chat-plan-decide',
      'data-plan-id': 'pl-unavailable',
      'data-decision': 'approve',
    });
    await tick();
    expect(runChatPlanResolve).not.toHaveBeenCalled();
    topbar.fireAction({
      'data-action': 'chat-plan-decide',
      'data-plan-id': 'pl-unavailable',
      'data-decision': 'reject',
    });
    await tick();
    expect(runChatPlanResolve).toHaveBeenCalledWith({
      plan_id: 'pl-unavailable',
      decision: 'reject',
    });
    handle.dispose();
  });

  it('replaces a stale error with the paired-device resolution handoff', async () => {
    const chatPlans = makeFakeChatPlans([
      plan('pl-remote-resolve', { message_id: 'message-remote' }),
    ]);
    const { root, topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans: chatPlans.store,
      runChatPlanResolve: vi.fn(async () => {
        throw new Error('temporary resolve failure');
      }),
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    chatPlans.refresh.mockClear();
    topbar.fireAction({
      'data-action': 'chat-plan-decide',
      'data-plan-id': 'pl-remote-resolve',
      'data-decision': 'reject',
    });
    await tick();
    expect(topbar.innerHTML).toContain('temporary resolve failure');
    const errorAnnouncer = firstByAttr(
      root,
      ATTENTION_ERROR_ANNOUNCER_ATTR,
    )!;
    expect(errorAnnouncer.getAttribute('role')).toBe('status');
    expect(errorAnnouncer.getAttribute('aria-live')).toBe('polite');
    expect(errorAnnouncer.textContent).toContain('temporary resolve failure');
    expect(chatPlans.refresh).toHaveBeenCalledTimes(1);

    // Production equivalent: chat.plan_resolved arrives from another paired
    // client and the shared store removes the row + retains its outcome.
    chatPlans.resolve('pl-remote-resolve', 'cancelled');
    expect(topbar.innerHTML).not.toContain('temporary resolve failure');
    expect(errorAnnouncer.textContent).toBe('');
    expect(topbar.innerHTML).toContain('Rejected mail-send');
    expect(topbar.innerHTML).toContain(
      'This will not run. Go back to Chat if you want to change it.',
    );
    expect(topbar.innerHTML).toContain(
      'href="#chat/session/s1/plan/pl-remote-resolve/answer/message-remote"',
    );
    expect(topbar.innerHTML).not.toContain('You&rsquo;re all caught up');

    topbar.fireAction({
      'data-action': 'dismiss-chat-plan-resolution',
      'data-plan-id': 'pl-remote-resolve',
    });
    expect(topbar.innerHTML).not.toContain(ATTENTION_CHAT_PLAN_RESOLUTION_ATTR);
    expect(topbar.innerHTML).toContain('You&rsquo;re all caught up');
    handle.dispose();
  });

  it('removes the resolved row immediately after a successful authoritative rpc', async () => {
    const chatPlans = makeFakeChatPlans([plan('pl-1')]);
    const runChatPlanResolve = vi.fn(async () => ({ ok: true }));
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans: chatPlans.store,
      runChatPlanResolve,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    topbar.fireAction({
      'data-action': 'chat-plan-decide',
      'data-plan-id': 'pl-1',
      'data-decision': 'approve',
    });
    await tick();
    expect(runChatPlanResolve).toHaveBeenCalledTimes(1);
    expect(topbar.innerHTML).not.toContain('chat-plan-decide');
    expect(topbar.innerHTML).toContain(ATTENTION_CHAT_PLAN_RESOLUTION_ATTR);
    handle.dispose();
  });

  it('re-renders the peek when the chat-plan store changes', async () => {
    const chatPlans = makeFakeChatPlans([]);
    const { topbar, handle } = mountFor({
      rows: () => [],
      asks: () => [],
      chatPlans: chatPlans.store,
      runChatPlanResolve: vi.fn(async () => ({ ok: true })),
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).not.toContain('chat-plan-decide');

    chatPlans.set([plan('pl-2')]);
    expect(topbar.innerHTML).toContain('data-action="chat-plan-decide"');
    expect(topbar.innerHTML).toContain('Run Mail send');
    handle.dispose();
  });

  it('destructive gate: Approve arms an inline Confirm (no resolve), then Confirm resolves', async () => {
    const runApprovalResolve = vi.fn(async (args: { approval_id: string }) => ({
      approval_id: args.approval_id,
      accepted: true as const,
    }));
    const { topbar, handle } = mountFor({
      rows: () => [approval('d1', { risk_tier: 'destructive' })],
      asks: () => [],
      runApprovalResolve,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });

    // Unarmed: an arm action, no inline Confirm yet.
    expect(topbar.innerHTML).toContain('data-action="approval-arm"');
    expect(topbar.innerHTML).not.toContain('Confirm');

    topbar.fireAction({ 'data-action': 'approval-arm', 'data-approval-id': 'd1' });
    expect(runApprovalResolve).not.toHaveBeenCalled();
    expect(topbar.innerHTML).toContain('Confirm');
    expect(topbar.innerHTML).toContain('can’t always be undone');
    expect(topbar.innerHTML).toContain('data-action="approval-disarm"');

    // Confirm routes through approval-decide-server with decision=approve.
    topbar.fireAction({
      'data-action': 'approval-decide-server',
      'data-approval-id': 'd1',
      'data-decision': 'approve',
    });
    await tick();
    expect(runApprovalResolve).toHaveBeenCalledWith({
      approval_id: 'd1',
      decision: 'approve',
    });
    handle.dispose();
  });

  it('destructive gate: Cancel disarms back to Approve (no resolve)', async () => {
    const runApprovalResolve = vi.fn(async (args: { approval_id: string }) => ({
      approval_id: args.approval_id,
      accepted: true as const,
    }));
    const { topbar, handle } = mountFor({
      rows: () => [approval('d1', { risk_tier: 'destructive' })],
      asks: () => [],
      runApprovalResolve,
    });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({ 'data-action': 'approval-arm', 'data-approval-id': 'd1' });
    expect(topbar.innerHTML).toContain('data-action="approval-disarm"');

    topbar.fireAction({ 'data-action': 'approval-disarm', 'data-approval-id': 'd1' });
    expect(topbar.innerHTML).not.toContain('data-action="approval-disarm"');
    expect(topbar.innerHTML).toContain('data-action="approval-arm"');
    expect(runApprovalResolve).not.toHaveBeenCalled();
    handle.dispose();
  });
});

/** The action bar must never be allowed to price the question out of the row.
 *
 *  ⛔ THE ROW USED TO BE `minmax(0, 1fr) auto`, AND THE `auto` TRACK HELD
 *  BUTTONS WHOSE LABELS COME FROM THE ASK. `renderGatewayAskRow` emits one per
 *  declared option, so the width of that track is content the server supplies,
 *  not a constant this stylesheet controls. Measured in real Chromium against
 *  this exact stylesheet at the shipped 380px popover width: three options
 *  (Approve / Allow this session / Deny) left the body **67.67px** and a
 *  407px-tall row; four left it **0px** and 2179px. The reader could not see
 *  what they were approving.
 *
 *  ⚠ WHAT THIS TEST IS AND IS NOT. jsdom does no layout, so this cannot
 *  measure a width — it pins the MECHANISM that produced the measured result:
 *  a wrapping row plus a body that declares a minimum, which together move the
 *  actions onto their own line instead of onto the body's space. It would not
 *  catch a regression that kept both declarations and broke the outcome some
 *  other way; the numbers above came from a browser, and a browser is what
 *  would have to re-derive them.
 *
 *  🔑 THE EXISTING SWEEP POINTS THE OTHER WAY. `e2e/harness/surface-sweep.mjs`
 *  flags horizontal OVERFLOW — content wider than its box. This row never
 *  overflowed: `overflow-wrap: anywhere` let the squeezed text wrap downward
 *  forever, which is why a 2179px row passed every check we had. */
describe('D-174 - attention row: the action bar cannot squeeze the body', () => {
  const rule = (selector: string): string => {
    const at = ATTENTION_TOPBAR_STYLES.indexOf(`.${selector} {`);
    expect(at, `no rule for .${selector}`).toBeGreaterThan(-1);
    return ATTENTION_TOPBAR_STYLES.slice(
      at,
      ATTENTION_TOPBAR_STYLES.indexOf('}', at) + 1,
    );
  };

  it('⛔ sizes no action track by its content', () => {
    // The exact shape that shipped the defect, and any relative of it: a
    // second track sized by what happens to be in it.
    expect(rule('attention-row')).not.toMatch(/grid-template-columns/);
  });

  it('wraps the row instead of dividing it', () => {
    expect(rule('attention-row')).toMatch(/display:\s*flex/);
    expect(rule('attention-row')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('gives the body a minimum width, which is what forces the wrap', () => {
    // Without a non-auto basis the body would still collapse — the wrap only
    // happens because the body refuses to go below this.
    expect(rule('attention-row-body')).toMatch(/flex:\s*1\s+1\s+200px/);
  });

  it('keeps the bar right-aligned on the line it wraps onto', () => {
    expect(rule('attention-row-actions')).toMatch(/margin-left:\s*auto/);
  });

  it('⚠ stacks on the narrow branch WITHOUT switching axis', () => {
    // flex-direction: column here would re-point the 200px basis at the
    // HEIGHT and floor every row at 200px — measured 270px against 163px.
    const narrow = ATTENTION_TOPBAR_STYLES.slice(
      ATTENTION_TOPBAR_STYLES.indexOf('@media (max-width: 520px)'),
    );
    expect(narrow).toMatch(/\.attention-row-body\s*\{[^}]*flex-basis:\s*100%/s);
    expect(narrow).not.toMatch(/\.attention-row\s*\{[^}]*flex-direction:\s*column/s);
  });
});

describe('D-402 ruling 19 — the question before a run, in the tray', () => {
  it('says what it will do, shows the email it would send, then what the buttons mean; nothing twice', async () => {
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [ask('gw-run', {
      title: 'Run “Send a composed email”?',
      text: 'Claude asks to run it. Without asking, it will: send an email to dana@example.com.\n\n- To: dana@example.com\n- Body: Hi Dana, <b>See you.</b>'
        + '\n\n“Always, for this recipe” also lets later runs go ahead without asking, even when these details change.',
      details: [{ label: 'to', value: 'dana@example.com' }, { label: 'body', value: 'Hi Dana,\n\n<b>See you.</b>' }],
      options: [{ id: 'run_once', label: 'Yes, this time' }, { id: 'run_no', label: 'No' }],
    })] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-run"`);
    const row = html.slice(at, html.indexOf('</li>', at));
    const places = ['it will: send an email to dana@example.com.', '<dt>To</dt>', '<dd>Hi Dana,\n\n&lt;b&gt;See you.&lt;/b&gt;</dd>',
      '“Always, for this recipe” also', '>\n          Yes, this time'].map((part) => row.indexOf(part));
    expect(places.every((place) => place >= 0), row).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(row).not.toContain('- To:');
    expect(row).not.toContain('<summary>Details');
    handle.dispose();
  });

  it('2026-12-25 — an email written in HTML shows its words; its source is only named, as on the Approvals page', async () => {
    const folded = 'and in Recued: Body, exactly as it is sent (HTML)';
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [ask('gw-html', {
      title: 'Run “Send the hall note”?',
      text: `Hall Helper asks to run it. Without asking, it will: send an email to ella@parker.example.\n\n- Body: Hi Ella, the hall is yours.\n- ${folded}`,
      details: [{ label: 'body', value: 'Hi Ella,\n\nthe hall is yours.' },
        { label: 'Body, exactly as it is sent (HTML)', value: '<p>Hi Ella,</p><p>the hall is yours.</p>', detail: true }],
      options: [{ id: 'run_once', label: 'Yes, this time' }, { id: 'run_no', label: 'No' }],
    })] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-html"`);
    const row = html.slice(at, html.indexOf('</li>', at));
    expect(row).toContain('<dd>Hi Ella,\n\nthe hall is yours.</dd>');
    expect(row).toContain(folded);
    expect(row).not.toContain('- Body');
    expect(row).not.toContain('&lt;p&gt;');
    handle.dispose();
  });
});

describe('2026-12-25 — a value no person can read, in the question before a run in the tray', () => {
  it('is only named there: the Approvals card keeps it under the technical bits', async () => {
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [ask('gw-run', {
      title: 'Run “Set the currency”?',
      text: 'Your chat asks to run it. Without asking, it will: save a value.\n\n- Saved as: Rental book, currency\n- and 1 internal reference in Recued: Key',
      details: [{ label: 'saved_as', value: 'Rental book, currency' }, { label: 'key', value: 'data.shared.recipe.x', detail: true }],
      options: [{ id: 'run_once', label: 'Yes, this time' }, { id: 'run_no', label: 'No' }],
    })] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const at = topbar.innerHTML.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-run"`);
    const row = topbar.innerHTML.slice(at, topbar.innerHTML.indexOf('</li>', at));
    expect(row).toContain('<dd>Rental book, currency</dd>');
    expect(row).toContain('and 1 internal reference in Recued: Key');
    expect(row).not.toMatch(/data\.shared|- Saved as/u);
    handle.dispose();
  });
});

describe('D-410 slice 4a, part 2 — an AI automation\'s ask in the tray (ruling 15)', () => {
  const automationAsk = (id: string, over: Partial<ServerPendingAsk> = {}): ServerPendingAsk => ask(id, {
    title: 'Approve: Reply to an email',
    text: [
      'Your AI automation wants to reply to an email.',
      'Write actions change data outside Recued, so Recued held it for you.',
      'Technical: tool case.reply.',
      '',
      '- Reply: Hello Ana, We open at 9.',
      '- To: ana@shop.example',
      '',
      '- Why: its settings ask you until you have approved this a few times',
      '- If you deny: the case becomes yours',
      '',
      'Approve?',
    ].join('\n'),
    details: [{ label: 'Reply', value: 'Hello Ana,\n\nWe open at 9.' }, { label: 'To', value: 'ana@shop.example' }],
    ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', why: [
      { label: 'Case', value: 'Routine', detail: true }, { label: 'Action', value: 'Reply, rank 4 of 5', detail: true },
      { label: 'Why', value: 'its settings ask you until you have approved this a few times' },
      { label: 'If you deny', value: 'the case becomes yours' },
    ] },
    ...over,
  });
  const TAKEN = {
    case: { case_id: 'case_1' } as never, withdrawn: 2, drafts: 1, dropped: 0,
  } satisfies AiAutomationTakeOverResult;

  it('its row says why it asks behind a disclosure, keeps the reply\'s line breaks, and lists nothing twice', async () => {
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [automationAsk('gw-reply')],
      runTakeOverCase: vi.fn(async () => TAKEN) });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-reply"`);
    const row = html.slice(at, html.indexOf('</li>', at));
    expect(row).toContain(`${ATTENTION_GATEWAY_ASK_WHY_ATTR}="gw-reply"`);
    expect(row).toContain('<summary>Why it asks (2)</summary>');
    expect(row).toContain('<dt>If you deny</dt>');
    expect(row).toContain('<dd>its settings ask you until you have approved this a few times</dd>');
    // 2026-12-24 — how its grid came to it is on the Approvals card, under "The technical bits": never here.
    expect(row).not.toContain('<dt>Case</dt>');
    expect(row).not.toContain('rank 4 of 5');
    // The reply whole from the server, with its line breaks (the tray keeps them, as the card does).
    expect(row).toContain('<dd>Hello Ana,\n\nWe open at 9.</dd>');
    expect(ATTENTION_TOPBAR_STYLES).toMatch(/\.attention-row-detail dd \{[^}]*white-space: pre-wrap;/su);
    // The text's clipped copies of those rows are not listed again behind Details: only its Technical line is.
    expect(row).toContain('<summary>Details (1)</summary>');
    expect(row).not.toContain('- Reply:');
    expect(row).not.toContain('- Why:');
    // Take over, with what it does, among the row's actions; and its Chat, by the case's Chat.
    expect(row).toContain('Take over to answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.');
    expect(row).toContain(`${ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR}="gw-reply"`);
    expect(row).toContain('aria-label="Take over: Approve: Reply to an email"');
    expect(row).toContain('href="#chat/session/chat%201"');
    handle.dispose();
  });

  it('Take over withdraws the case\'s asks from the tray and says so, with its Chat', async () => {
    let asks: ReadonlyArray<ServerPendingAsk> = [automationAsk('gw-reply'), automationAsk('gw-task'), ask('gw-other')];
    const runPendingAsksList = vi.fn(async () => ({ asks }));
    const runTakeOverCase = vi.fn(async () => {
      asks = [ask('gw-other')];
      return TAKEN;
    });
    const { root, topbar, handle } = mountFor({ rows: () => [], runPendingAsksList, runTakeOverCase });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).not.toContain(`${ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR}="gw-other"`);

    topbar.fireAction({ 'data-action': 'gateway-ask-take-over', 'data-ask-id': 'gw-reply' });
    await tick();
    expect(runTakeOverCase).toHaveBeenCalledWith({ case_id: 'case_1' });
    expect(handle.getAsks().map((each) => each.ask_id)).toEqual(['gw-other']);
    expect(runPendingAsksList).toHaveBeenCalledTimes(2);
    const html = topbar.innerHTML;
    expect(html).toContain(`${ATTENTION_CASE_TAKEN_ATTR}=""`);
    expect(html).toContain('Taken over: 2 asks withdrawn, and the reply among them is kept in its Chat as a draft.');
    expect(html).toContain('href="#chat/session/chat%201"');
    expect(firstByAttr(root, ATTENTION_CHAT_PLAN_RESOLUTION_ANNOUNCER_ATTR)!.textContent)
      .toBe('Taken over: 2 asks withdrawn, and the reply among them is kept in its Chat as a draft.');
    // Opened again, the tray starts without them.
    topbar.fireAction({ 'data-action': 'open-chat-plan' });
    await tick();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).not.toContain(ATTENTION_CASE_TAKEN_ATTR);
    handle.dispose();
  });

  it('when it could not, the tray says so and keeps the ask; a case already the owner\'s offers to withdraw it', async () => {
    const runTakeOverCase = vi.fn(async () => { throw new Error('offline'); });
    const { topbar, handle } = mountFor({ rows: () => [],
      asks: () => [automationAsk('gw-reply', { ai_automation: { case_id: 'case_1', handed_over: true, why: [] } })],
      runTakeOverCase });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).toContain('aria-label="Withdraw it: Approve: Reply to an email"');
    expect(topbar.innerHTML).toContain('The case is yours already. Withdrawn, a reply stays in its Chat as a draft.');
    expect(topbar.innerHTML).not.toContain(ATTENTION_GATEWAY_ASK_WHY_ATTR);
    topbar.fireAction({ 'data-action': 'gateway-ask-take-over', 'data-ask-id': 'gw-reply' });
    await tick();
    expect(topbar.innerHTML).toContain('Couldn&#39;t withdraw it');
    expect(handle.getAsks().map((each) => each.ask_id)).toEqual(['gw-reply']);
    expect(topbar.innerHTML).not.toContain(ATTENTION_CASE_TAKEN_ATTR);
    handle.dispose();
  });

  it('the case\'s asks leave the tray even when the list read after Take over fails', async () => {
    let reads = 0;
    const runPendingAsksList = vi.fn(async () => {
      reads += 1;
      if (reads > 1) throw new Error('offline');
      return { asks: [automationAsk('gw-reply'), automationAsk('gw-task'), ask('gw-other')] };
    });
    const { topbar, handle } = mountFor({ rows: () => [], runPendingAsksList, runTakeOverCase: vi.fn(async () => TAKEN) });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    topbar.fireAction({ 'data-action': 'gateway-ask-take-over', 'data-ask-id': 'gw-reply' });
    await tick();
    expect(runPendingAsksList).toHaveBeenCalledTimes(2);
    expect(handle.getAsks().map((each) => each.ask_id)).toEqual(['gw-other']);
    const html = topbar.innerHTML;
    expect(html).not.toContain(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-reply"`);
    expect(html).not.toContain(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-task"`);
    // It was taken over all the same; the list says it could not be read.
    expect(html).toContain('Taken over: 2 asks withdrawn, and the reply among them is kept in its Chat as a draft.');
    expect(html).toContain('Couldn&#39;t load gateway asks');
    expect(html).not.toContain('Couldn&#39;t take it over');
    handle.dispose();
  });

  // D-410 part 5b, step 4 — a lead's ask, as the list gives it: the case it asks about, and no call held.
  const LEAD_TEXT = [
    '“Oak desks” is a lead: oak desks, 20 units.',
    'Read from mail that passed its sender check. The automation keeps answering from your notes; take the case over in'
      + ' its Chat to answer it yourself.',
    'Create the lead makes a task in Recued for them.',
  ].join('\n');
  const leadAsk = (id: string, over: Partial<NonNullable<ServerPendingAsk['ai_automation']>> = {}): ServerPendingAsk => ask(id, {
    title: 'AI automation: a new lead',
    text: LEAD_TEXT,
    options: [{ id: 'create_lead', label: 'Create the lead' }, { id: 'not_a_lead', label: 'Not a lead' }],
    ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', lead: true, why: [], case_title: 'Oak desks', ...over },
  });
  const rowOf = (html: string, id: string): string => {
    const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="${id}"`);
    return at < 0 ? '' : html.slice(at, html.indexOf('</li>', at));
  };

  it('D-419 §5.11 — an ask names each goal it serves, linked to the goal\'s page', async () => {
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [
      ask('gw-goal', { goals: [{ goal_id: 'goal_00001', words: 'Ten <new> clients' }] }), ask('gw-other')] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const row = rowOf(topbar.innerHTML, 'gw-goal');
    expect(row).toContain(`${ATTENTION_GATEWAY_ASK_GOAL_ATTR}="goal_00001"`);
    expect(row).toContain('href="#automation/goals/goal_00001"');
    expect(row).toContain('For your goal “Ten &lt;new&gt; clients”');
    expect(rowOf(topbar.innerHTML, 'gw-other')).not.toContain(ATTENTION_GATEWAY_ASK_GOAL_ATTR);
    handle.dispose();
  });

  it('D-410 part 5b, step 4 — a lead\'s ask names its case and offers Take over, which leaves it, the case the owner\'s',
    async () => {
      // The list read after Take over fails, so what the tray shows is what it kept itself.
      let reads = 0;
      const runPendingAsksList = vi.fn(async () => {
        reads += 1;
        if (reads > 1) throw new Error('offline');
        return { asks: [automationAsk('gw-reply'), leadAsk('gw-lead'), ask('gw-other')] };
      });
      const runTakeOverCase = vi.fn(async () => ({ ...TAKEN, withdrawn: 1 }));
      const { topbar, handle } = mountFor({ rows: () => [], runPendingAsksList, runTakeOverCase });
      await handle.whenLoaded();
      topbar.fireAction({ 'data-action': 'open-attention' });
      let row = rowOf(topbar.innerHTML, 'gw-lead');
      expect(row).toContain(`${ATTENTION_GATEWAY_ASK_CASE_ATTR}="gw-lead"`);
      expect(row).toContain('Its case: “Oak desks”');
      expect(row).toContain('href="#chat/session/chat%201"');
      expect(row).toContain('Take over to answer the case yourself: its other asks are withdrawn, and a reply stays in its'
        + ' Chat as a draft. This ask stays until you answer it.');
      expect(row).toContain(`${ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR}="gw-lead"`);
      expect(row).toContain('aria-label="Take over: AI automation: a new lead"');
      // It holds no call: no reasons, and its text whole, its sentences as the server wrote them.
      expect(row).not.toContain(ATTENTION_GATEWAY_ASK_WHY_ATTR);
      expect(row).toContain('Create the lead makes a task in Recued for them.');
      expect(row).not.toContain(ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR);

      topbar.fireAction({ 'data-action': 'gateway-ask-take-over', 'data-ask-id': 'gw-lead' });
      await tick();
      expect(runTakeOverCase).toHaveBeenCalledWith({ case_id: 'case_1' });
      // The held reply in its case left; the lead's ask stayed, its case the owner's now.
      expect(handle.getAsks().map((each) => each.ask_id)).toEqual(['gw-lead', 'gw-other']);
      expect(handle.getAsks()[0]!.ai_automation).toMatchObject({ case_id: 'case_1', lead: true, handed_over: true });
      const html = topbar.innerHTML;
      expect(html).toContain('Taken over: 1 ask withdrawn, and the reply among them is kept in its Chat as a draft.');
      row = rowOf(html, 'gw-lead');
      expect(row).toContain(`${ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR}="gw-lead"`);
      expect(row).toContain('The case is yours: the automation only drafts in it.');
      expect(row).not.toContain(ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR);
      expect(row).not.toContain('Withdraw it');
      expect(row).toContain('Create the lead');
      expect(row).toContain('Not a lead');
      handle.dispose();
    });

  it('D-410 part 5b, step 4 — a lead\'s ask in a case the owner holds offers no Take over and says so, in any tray',
    async () => {
      for (const runTakeOverCase of [vi.fn(async () => TAKEN), undefined]) {
        const { topbar, handle } = mountFor({ rows: () => [], asks: () => [leadAsk('gw-held', { handed_over: true }), leadAsk('gw-lead')],
          ...(runTakeOverCase !== undefined ? { runTakeOverCase } : {}) });
        await handle.whenLoaded();
        topbar.fireAction({ 'data-action': 'open-attention' });
        const held = rowOf(topbar.innerHTML, 'gw-held');
        expect(held).toContain(`${ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR}="gw-held"`);
        expect(held).toContain('The case is yours: the automation only drafts in it.');
        expect(held).not.toContain(ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR);
        expect(held).toContain('Its case: “Oak desks”');
        // Not held: Take over only where the tray has it.
        const open = rowOf(topbar.innerHTML, 'gw-lead');
        expect(open.includes(`${ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR}="gw-lead"`)).toBe(runTakeOverCase !== undefined);
        expect(open).not.toContain(ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR);
        handle.dispose();
      }
    });

  it('D-410 part 5b — a lead\'s case taken over in its Chat, which closes no ask, re-reads the asks: its card stops offering'
    + ' Take over; another case\'s change reads nothing', async () => {
    let held = false;
    const runPendingAsksList = vi.fn(async () => ({
      asks: [leadAsk('gw-lead', held ? { handed_over: true } : {}), ask('gw-other')],
    }));
    const { topbar, handle, sub } = mountFor({ rows: () => [], runPendingAsksList, runTakeOverCase: vi.fn(async () => TAKEN) });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(sub.count('ai_automation.case_changed')).toBe(1);
    expect(rowOf(topbar.innerHTML, 'gw-lead')).toContain(`${ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR}="gw-lead"`);
    const reads = runPendingAsksList.mock.calls.length;

    // Another case changed, as on every email an automation answers: no ask listed is in it.
    sub.fire('ai_automation.case_changed', { kind: 'ai_automation.case_changed', case_id: 'case_2', automation_id: 'dsh_1', cursor: 4 });
    await tick();
    expect(runPendingAsksList).toHaveBeenCalledTimes(reads);

    // The lead's case, taken over in its Chat with nothing waiting in it: the list read again says it is the owner's.
    held = true;
    sub.fire('ai_automation.case_changed', {
      kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id: 'dsh_1', chat_session_id: 'chat 1', cursor: 5,
    });
    await tick();
    expect(runPendingAsksList).toHaveBeenCalledTimes(reads + 1);
    const row = rowOf(topbar.innerHTML, 'gw-lead');
    expect(row).toContain(`${ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR}="gw-lead"`);
    expect(row).toContain('The case is yours: the automation only drafts in it.');
    expect(row).not.toContain(ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR);
    handle.dispose();

    // Disposed: a change reads nothing.
    sub.fire('ai_automation.case_changed', { kind: 'ai_automation.case_changed', case_id: 'case_1', automation_id: 'dsh_1', cursor: 6 });
    await tick();
    expect(runPendingAsksList).toHaveBeenCalledTimes(reads + 1);
  });

  it('D-410 part 5d, step 4a — an order\'s ask to send its document links the document, and offers no Take over', async () => {
    const FILE = `file:${'a'.repeat(32)}`;
    const { topbar, handle } = mountFor({ rows: () => [], runTakeOverCase: vi.fn(async () => TAKEN), asks: () => [
      automationAsk('gw-send', {
        title: 'Send the document for One research brief?', text: 'To: hannah@mailbox.example\nOrder: One research brief',
        details: undefined, options: [{ id: 'yes', label: 'Send it' }, { id: 'no', label: 'Not this one' }],
        ai_automation: { case_id: 'case_9', order: true, why: [], record: { kind: 'file', record_id: FILE } },
      }),
    ] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="gw-send"`);
    const row = html.slice(at, html.indexOf('</li>', at));
    expect(row).toContain(`href="#data/files/record/received/file%3A${'a'.repeat(32)}/preview"`);
    expect(row).toMatch(/>\s*Read the document\s*</u);
    expect(row).toContain('aria-label="Read the document it would send: Send the document for One research brief?"');
    expect(row).not.toContain(ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR);
    expect(row).not.toContain('Take over to answer');
    handle.dispose();
  });

  it('a tray with no Take over offers none', async () => {
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [automationAsk('gw-reply')] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect(topbar.innerHTML).not.toContain(ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR);
    expect(topbar.innerHTML).not.toContain('Take over to answer');
    expect(topbar.innerHTML).toContain(`${ATTENTION_GATEWAY_ASK_WHY_ATTR}="gw-reply"`);
    handle.dispose();
  });

  it('D-410 slice 4b — its row names its case, linked to the case\'s Chat, and links the email its reply answers', async () => {
    const why = [{ label: 'Case', value: 'Routine' }, { label: 'Action', value: 'Create inside, rank 2 of 5' }];
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [
      // Its Chat's title as the owner wrote it, on one line, escaped; its card in Chat, which the row links.
      automationAsk('gw-reply', {
        text: automationAsk('x').text.replace('\n\nApprove?', '\n\nTo change it first, open the chat “Ana asks” in Recued.\n\nApprove?'),
        chat_plan: { session_id: 'chat 1', plan_id: 'plan-1', changeable: true },
        ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', why, case_title: '  Ana\n <asks> ',
          record: { kind: 'email', slug: 'work', record_id: 'mail:abc' } },
      }),
      // A record of a kind a newer server names, which this app does not know: not linked.
      automationAsk('gw-deal', { ai_automation: { case_id: 'case_4', chat_session_id: 'chat 4', why,
        record: { kind: 'deal', slug: 'crm', record_id: 'deal_1' } as never } }),
      // A task, in a case with no Chat to open: named, not linked; its text's sentence naming the case is not said again.
      automationAsk('gw-task', {
        title: 'Approve: Add a task', details: undefined,
        text: 'Your AI automation “Front desk” wants to add a task.\nWrite actions change your data in Recued, so Recued held'
          + ' it for you.\nTechnical: tool work.create.\n\n  title: Call Ana back\n\n- Case: Routine\n- Action: Create inside,'
          + ' rank 2 of 5\n\nIts case is the chat “Call Ana” in Recued.\n\nApprove?',
        ai_automation: { case_id: 'case_2', why, case_title: 'Call Ana' },
      }),
      // Unnamed (a server that sends no title): its text's sentence stays.
      automationAsk('gw-old', {
        text: 'Your AI automation wants to add a task.\nWrite actions change your data in Recued, so Recued held it for you.'
          + '\nTechnical: tool work.create.\n\nIts case is the chat “Call Ana” in Recued.\n\nApprove?',
        details: undefined, ai_automation: { case_id: 'case_3', chat_session_id: 'chat 3', why },
      }),
    ] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const rowOf = (id: string) => {
      const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="${id}"`);
      return html.slice(at, html.indexOf('</li>', at));
    };
    const reply = rowOf('gw-reply');
    expect(reply).toMatch(new RegExp(`<a class="attention-row-case" href="#chat/session/chat%201" data-action="open-chat-plan"\\s+`
      + `${ATTENTION_GATEWAY_ASK_CASE_ATTR}="gw-reply">Its case: “Ana &lt;asks&gt;”</a>`, 'u'));
    // Its Chat is named by the case's line and linked by "Change it in Chat": the text's sentence is not said again.
    expect(reply).toContain('aria-label="Change it in Chat: Approve: Reply to an email"');
    expect(reply).not.toContain('To change it first');
    expect(rowOf('gw-deal')).not.toContain(ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR);
    expect(rowOf('gw-deal')).not.toContain('#data/');
    expect(reply).toContain(`${ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR}="gw-reply"`);
    expect(reply).toContain('href="#data/mail/record/work/mail%3Aabc"');
    expect(reply).toContain('data-action="open-ask-record"');
    expect(reply).toContain('aria-label="Open the email it answers: Approve: Reply to an email"');
    // Under the row's title, before why it asks; the email among the row's actions.
    expect(reply.indexOf(ATTENTION_GATEWAY_ASK_CASE_ATTR)).toBeLessThan(reply.indexOf(ATTENTION_GATEWAY_ASK_WHY_ATTR));
    expect(reply.indexOf(ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR)).toBeGreaterThan(reply.indexOf('attention-row-actions'));
    const task = rowOf('gw-task');
    expect(task).toContain(`<span class="attention-row-case" ${ATTENTION_GATEWAY_ASK_CASE_ATTR}="gw-task">Its case: “Call Ana”</span>`);
    expect(task).not.toContain('Its case is the chat');
    expect(task).not.toContain(ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR);
    const old = rowOf('gw-old');
    expect(old).not.toContain(ATTENTION_GATEWAY_ASK_CASE_ATTR);
    expect(old).toContain('Its case is the chat “Call Ana” in Recued.');
    expect(ATTENTION_TOPBAR_STYLES).toMatch(/\.attention-row-case \{[^}]*min-height: 36px;[^}]*overflow-wrap: anywhere;/su);

    // Following the email closes the tray, as the Chat's link does; the link itself navigates.
    topbar.fireAction({ 'data-action': 'open-ask-record' });
    await tick();
    expect(topbar.innerHTML).not.toContain('role="dialog"');
    handle.dispose();
  });

  it('D-423 — a question about a number that came by email says so in the open, and opens that email', async () => {
    const words = 'This number came by email at 10:42: “Your security code”, from no-reply@bank.example.';
    const typed = (id: string, ...emails: string[]): ServerPendingAsk => ({
      ask_id: id, title: 'Approve: Type into a web page', created_at: 1, options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
      text: `"Type into a web page" is waiting for your approval.\nWrite actions change data outside Recued, so Recued held it for you.\nTechnical: recipe a, step b, action dom-write.\n\n${words}\n\nApprove?`,
      typed_from: { sources: [...emails.map((record_id) => ({ words, email: { slug: 'work', record_id } })), { words }] },
    });
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [typed('one', 'mail:abc', 'mail:abc'), typed('two', 'mail:abc', 'mail:def'), typed('none')] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const rowOf = (id: string) => {
      const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="${id}"`);
      return html.slice(at, html.indexOf('</li>', at));
    };
    const links = (id: string) => [...rowOf(id).matchAll(/href="(#data\/[^"]+)"[^>]*aria-label="([^"]+)"/gu)].map(([, href, label]) => [href, label]);
    expect(links('one')).toEqual([['#data/mail/record/work/mail%3Aabc', 'Open the email: Approve: Type into a web page']]);
    expect(links('two').map(([, label]) => label)).toEqual(['Open email 1: Approve: Type into a web page', 'Open email 2: Approve: Type into a web page']);
    expect(links('none')).toEqual([]);
    expect(rowOf('one')).toMatch(/<span class="attention-row-reason">[^<]*This number came by email at 10:42/u);
    // Following it closes the tray, as every link here does.
    topbar.fireAction({ 'data-action': 'open-ask-record' });
    await tick();
    expect(topbar.innerHTML).not.toContain('role="dialog"');
    handle.dispose();
  });

  it('D-423 — the code a yes types is in the open too, from the ask alone', async () => {
    const email = { slug: 'work', record_id: 'mail:abc' }, words = 'It came by email at 10:42: “Your security code”, from no-reply@bank.example.';
    const code = (id: string, email_code?: string): ServerPendingAsk => ({
      ask_id: id, title: 'The sign-in code for bank.example', created_at: 1, text: `A step in “Work” needs the sign-in code bank.example sent you.\n${words}`,
      options: [{ id: 'browser_secret_offer', label: 'Type it in' }, { id: 'browser_secret_always', label: 'Always allow codes from no-reply@bank.example here' }, { id: 'browser_secret_stop', label: 'Stop the task' }],
      typed_from: { sources: [{ words, email }], code_in: email }, ...(email_code !== undefined ? { email_code } : {}),
    });
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [code('one', '482<915'), code('unread')] });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    expect([...topbar.innerHTML.matchAll(new RegExp(`The code: <strong ${ATTENTION_GATEWAY_ASK_EMAIL_CODE_ATTR}="([^"]+)">([^<]+)</strong>`, 'gu'))].map(([, id, digits]) => [id, digits]))
      .toEqual([['one', '482&lt;915']]);
    expect(topbar.innerHTML.match(/The code:/gu)).toHaveLength(1);
    // The tap is the filled button. The yes to every code of this sender allows more, so it is not.
    expect([...topbar.innerHTML.matchAll(/class="attention-row-action([^"]*)"[^>]*data-ask-id="one"[^>]*>\s*([^<]+?)\s*</gu)].map(([, look, label]) => [label, look!.trim()]))
      .toEqual([['Type it in', 'attention-row-action--approve'], ['Always allow codes from no-reply@bank.example here', ''], ['Stop the task', '']]);
    handle.dispose();
  });

  it('D-410 slice 10 — a notice of a call held for its time says when it goes unless you stop it, never "Answer to '
    + 'continue", leads to its call\'s card, and its Take over says the call does not go', async () => {
    const NOW = new Date(2026, 11, 8, 14, 0).getTime();
    const GOES = new Date(2026, 11, 8, 14, 5).getTime();
    const notice = (id: string, goes_at?: number): ServerPendingAsk => automationAsk(id, {
      title: 'Goes in 10 minutes: Reply to an email',
      created_at: NOW - 3 * 60_000,
      options: [{ id: 'stop', label: 'Stop' }, { id: 'stop_all', label: 'Stop all' }],
      chat_plan: { session_id: 'chat 1', plan_id: 'plan_1', changeable: true },
      ai_automation: { case_id: 'case_1', chat_session_id: 'chat 1', why: [], case_title: 'Quick question',
        notify_first: goes_at === undefined ? {} : { goes_at } },
    });
    const { topbar, handle } = mountFor({ rows: () => [], asks: () => [notice('gw-notice', GOES), notice('gw-untimed'),
      automationAsk('gw-reply', { created_at: NOW - 3 * 60_000 })], now: () => NOW, runTakeOverCase: vi.fn(async () => TAKEN) });
    await handle.whenLoaded();
    topbar.fireAction({ 'data-action': 'open-attention' });
    const html = topbar.innerHTML;
    const rowOf = (id: string) => {
      const at = html.indexOf(`${ATTENTION_GATEWAY_ASK_ROW_ATTR}="${id}"`);
      return html.slice(at, html.indexOf('</li>', at));
    };
    const row = rowOf('gw-notice');
    expect(row).toContain(`<span class="attention-row-meta" ${ATTENTION_GATEWAY_ASK_GOES_ATTR}="gw-notice">Goes `
      + `${formatGoesAt(GOES, NOW)} unless you stop it</span>`);
    expect(row).not.toContain('Answer to continue');
    expect(row).not.toContain('Waiting 3m');
    expect(rowOf('gw-untimed')).toContain(`${ATTENTION_GATEWAY_ASK_GOES_ATTR}="gw-untimed">Goes unless you stop it</span>`);
    // Its own answers, its case, and its call's card, where it can be changed before it goes.
    expect(row).toContain('data-option-id="stop"');
    expect(row).toContain('data-option-id="stop_all"');
    expect(row).toContain('Its case: “Quick question”');
    expect(row).toContain('aria-label="Change it in Chat: Goes in 10 minutes: Reply to an email"');
    expect(row).toContain('Take over to answer the case yourself: it does not go, its other asks are withdrawn, and a reply'
      + ' stays in its Chat as a draft.');
    expect(row).not.toContain(ATTENTION_GATEWAY_ASK_WHY_ATTR);
    // A held call's row is as it was.
    const reply = rowOf('gw-reply');
    expect(reply).toContain('Waiting 3m &middot; Answer to continue');
    expect(reply).not.toContain(ATTENTION_GATEWAY_ASK_GOES_ATTR);
    expect(reply).toContain('Take over to answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.');
    handle.dispose();
  });
});
