/**
 * §D.L1 — the live-control bubble (shell-frame Step 2).
 *
 * The bell's twin: an ambient, route-independent floating control that mounts
 * once into shell chrome (alongside the 🔔 attention popover) and lives off the
 * realtime bus — NOT inside any route. It replaces the D-181 chat-header
 * "running" bubble (lifted out of `chat/bootstrap-chat-route.ts`) and MERGES the
 * D-186 session-grant "Active passes" surface (ported from the Runs route) into
 * one panel, so the owner sees + controls everything in flight from any screen.
 *
 * Three sections, RUNNING above GRANTS above RULES, each with a scope label so
 * "Kill" (a server-wide execution op) is never confused with "Revoke" (a session
 * grant) or "End" (a rule):
 *   RUNNING · server-wide (D-181) — run / queued / detached, with Kill or
 *     Promote+Cancel; the collapsed counter tints to DANGER when one is stalled.
 *   GRANTS  · your active passes (D-177 session grants, surfaced per D-186) —
 *     with Revoke.
 *   RULES   · your rules (D-348) for the requests you repeat, each with its uses
 *     left and until when — with End, asked once more since it is for good.
 *
 * Ambient: the bubble renders only while the total (running + grants + rules) is
 * > 0 (no clutter at idle). Collapsed it is a single `◉ N` counter that expands
 * UPWARD into the panel (it is bottom-anchored, so the panel grows above the
 * button and never displaces it). Each section is gated on its caller being
 * wired, so a host that passes only one set of callers gets only that section.
 *
 * Mirrors `mountApprovalAttentionPopover` (the bell): owns its host element, its
 * own state (closure vars, no shared route state), its own scoped `render()`,
 * its own bus subscriptions + debounce, and a self-contained `dispose()`.
 */
import type {
  ActiveExecutionEntry,
  ChainRuleRow,
  ChatToolCallRecord,
  ExecutionActiveRequest,
  ExecutionActiveResponse,
  ExecutionCancelRequest,
  ExecutionCancelResponse,
  ExecutionKillRequest,
  ExecutionKillResponse,
  ExecutionPromoteRequest,
  ExecutionPromoteResponse,
  SessionGrantListRequest,
  SessionGrantListResponse,
  SessionGrantRevokeRequest,
  SessionGrantView,
} from '@recued/contracts';
import {
  activeEntryOriginWords, activeEntryTitle, chainRecipeRunsLabel, isChainRuleLive, passActionNames, shownPassPermits,
} from '@recued/contracts';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { WebclientReconnectSubscriber } from '../realtime/connection-status.js';
import { serializeChatSessionAddress, serializeLogsRunAddress } from '../shell/route.js';
import { callLabel } from '../chat/activity.js';

// ════════════════════════════════════════════════════════════════
// Attribute constants — stable hooks for tests + host introspection.
// ════════════════════════════════════════════════════════════════

export const LIVE_CONTROL_BUBBLE_HOST_ATTR = 'data-recued-live-control-bubble';
const LIVE_CONTROL_BUBBLE_DOCKED_ATTR = 'data-recued-live-control-docked';
export const LIVE_CONTROL_BUBBLE_TOGGLE_ATTR =
  'data-recued-live-control-toggle';
export const LIVE_CONTROL_BUBBLE_PANEL_ATTR = 'data-recued-live-control-panel';
export const LIVE_CONTROL_BUBBLE_CLOSE_ATTR = 'data-recued-live-control-close';
/** One running entry row. Carries the control id (run_id / queued_call_id). */
export const LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR =
  'data-recued-live-control-running-row';
export const LIVE_CONTROL_BUBBLE_TOOL_ROW_ATTR = 'data-recued-live-control-tool-row';
const TOOL_REVIEW_ATTR = 'data-recued-tool-call-review';
const TOOL_LINK_ATTR = 'data-recued-tool-call-link';
/** A Kill / Cancel / Promote button. Carries the action. */
export const LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR =
  'data-recued-live-control-run-control';
/** One session-grant row. Carries the `contract_id`. */
export const LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR =
  'data-recued-live-control-grant-row';
/** A Revoke button. Carries the `contract_id`. */
export const LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR =
  'data-recued-live-control-grant-control';
/** D-348 — one rule for a request the owner repeats. Carries the `rule_id`. */
export const LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR = 'data-recued-live-control-chain-row';
/** An End / End for good / Keep button on a rule. Carries the action. */
export const LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR = 'data-recued-live-control-chain-control';
/** A per-section non-terminal control verdict line. Carries the section. */
export const LIVE_CONTROL_BUBBLE_NOTICE_ATTR =
  'data-recued-live-control-notice';

const LIVE_CONTROL_BUBBLE_STYLES_MARKER =
  'data-recued-live-control-bubble-styles';

type LiveControlRunAction = 'kill' | 'promote' | 'cancel';
type LiveControlChainAction = 'end' | 'end-confirm' | 'keep';
type LiveControlAction = LiveControlRunAction | LiveControlChainAction | 'revoke' | 'review';

const BUSY_CONTROL_LABELS: Readonly<Record<LiveControlAction, string>> = {
  kill: 'Killing…',
  promote: 'Promoting…',
  cancel: 'Cancelling…',
  revoke: 'Revoking…',
  review: 'Saving…',
  end: 'Ending…',
  'end-confirm': 'Ending…',
  keep: 'Keep',
};

// ════════════════════════════════════════════════════════════════
// Caller seams — typed over the @recued/contracts shapes (same callers
// the Runs route uses, structurally identical). Each section is gated on
// its list caller: RUNNING on `activeCaller`, GRANTS on `grantsListCaller`.
// ════════════════════════════════════════════════════════════════

export type LiveControlActiveCaller = (
  request: ExecutionActiveRequest,
) => Promise<ExecutionActiveResponse>;
export type LiveControlKillCaller = (
  request: ExecutionKillRequest,
) => Promise<ExecutionKillResponse>;
export type LiveControlCancelCaller = (
  request: ExecutionCancelRequest,
) => Promise<ExecutionCancelResponse>;
export type LiveControlPromoteCaller = (
  request: ExecutionPromoteRequest,
) => Promise<ExecutionPromoteResponse>;
export type LiveControlGrantsListCaller = (
  request: SessionGrantListRequest,
) => Promise<SessionGrantListResponse>;
export type LiveControlGrantsRevokeCaller = (
  request: SessionGrantRevokeRequest,
) => Promise<SessionGrantView>;
/** D-348 — the owner's live rules for the requests they repeat (`listChainRules`). */
export type LiveControlChainsListCaller = () => Promise<{ readonly rules: ReadonlyArray<ChainRuleRow> }>;
/** D-348 — end one, for good (`revokeChainRule`). */
export type LiveControlChainsRevokeCaller = (request: { rule_id: string }) => Promise<unknown>;

export interface MountLiveControlBubbleOptions {
  host: HTMLElement;
  /** The shell utility that follows the toggle in its docked position. */
  dockBefore?: HTMLElement;
  document?: Document;
  /** RUNNING section (D-181). Absent `activeCaller` → no RUNNING section. */
  activeCaller?: LiveControlActiveCaller;
  dismissToolCall?: (request: { session_id: string; message_id: string }) => Promise<{ dismissed: boolean }>;
  reconnect?: WebclientReconnectSubscriber;
  killCaller?: LiveControlKillCaller;
  cancelCaller?: LiveControlCancelCaller;
  promoteCaller?: LiveControlPromoteCaller;
  /** GRANTS section (D-186). Absent `grantsListCaller` → no GRANTS section. */
  grantsListCaller?: LiveControlGrantsListCaller;
  grantsRevokeCaller?: LiveControlGrantsRevokeCaller;
  /** RULES section (D-348). Absent `chainsListCaller` → no RULES section. */
  chainsListCaller?: LiveControlChainsListCaller;
  chainsRevokeCaller?: LiveControlChainsRevokeCaller;
  subscribe?: BroadcastSubscriber['on'];
  /** Debounce (ms) for the bus-delta re-list. `<= 0` re-lists immediately. */
  activeRefreshDebounceMs?: number;
  now?: () => number;
}

export interface LiveControlBubbleMount {
  getActiveEntries(): ReadonlyArray<ActiveExecutionEntry>;
  getToolCalls(): ReadonlyArray<ChatToolCallRecord>;
  getSessionGrants(): ReadonlyArray<SessionGrantView>;
  getChainRules(): ReadonlyArray<ChainRuleRow>;
  isOpen(): boolean;
  setDocked(docked: boolean): void;
  refreshActive(): Promise<void>;
  refreshGrants(): Promise<void>;
  refreshChains(): Promise<void>;
  killRun(run_id: string): Promise<void>;
  cancelCall(queued_call_id: string): Promise<void>;
  promoteCall(queued_call_id: string): Promise<void>;
  revokeGrant(contract_id: string): Promise<void>;
  endChainRule(rule_id: string): Promise<void>;
  whenLoaded(): Promise<void>;
  dispose(): void;
}

// ════════════════════════════════════════════════════════════════
// Pure helpers — running (mirror the chat bubble + Runs "Active" feed).
// ════════════════════════════════════════════════════════════════

const errMessage = (err: unknown): string =>
  humanizeRpcError(err);

const ACTIVE_STATE_LABEL: Record<ActiveExecutionEntry['state'], string> = {
  running: 'Running',
  waiting_slot: 'Queued',
  detached: 'Detached',
  stopping: 'Stopping…',
};

/** Compact elapsed-time formatter (`45s` / `12m` / `3h`); empty when unknown. */
const formatElapsed = (ms: number): string => {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
};

/** The id a control targets: a queued call cancels / promotes by its
 *  `queued_call_id`; a run / detached job kills by `run_id`. Falls back across
 *  the two so a row always renders even if one id is briefly absent. */
const activeControlId = (entry: ActiveExecutionEntry): string =>
  entry.entry_kind === 'queued-call'
    ? entry.queued_call_id ?? entry.run_id ?? ''
    : entry.run_id ?? '';

// ════════════════════════════════════════════════════════════════
// Pure helpers — grants (ported from the Runs "Active passes" section).
// ════════════════════════════════════════════════════════════════

const PASS_MODE_LABELS: Record<SessionGrantView['grant_mode'], string> = {
  exact: 'one call',
  batch: 'batch',
  open: 'open-ended',
  scoped: 'scoped',
  raw_op: 'direct op',
  // D-177 N.15 — "Allow in this chat": any call of one kind.
  kind: 'one kind',
};

/** Compact duration (`45s` / `12m` / `3h`); `—` when non-positive/unknown. */
const formatWait = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.round(m / 60)}h`;
};

/** "expires in 4m" — recomputed from `expiry_at` at render time (falls back to
 *  the server's `remaining_ttl_ms` snapshot when the row has no `expiry_at`). */
const formatExpiresIn = (grant: SessionGrantView, now: number): string => {
  const remaining =
    grant.expiry_at !== undefined
      ? grant.expiry_at - now
      : grant.remaining_ttl_ms;
  if (remaining === undefined) return 'no expiry';
  if (remaining <= 0) return 'expiring';
  return `expires in ${formatWait(remaining)}`;
};

/** What the pass lets through — prefer the operation(s), else the
 *  ingredient(s); append the bound connection as "via <conn>". */
const passPermitsSummary = (grant: SessionGrantView): string => {
  const parts: string[] = [];
  // By the names the server gave them ("Send an email"), where it printed "send-email".
  const actions = passActionNames(grant);
  if (actions.length > 0) parts.push(actions.join(', '));
  const conns = shownPassPermits(grant).connection_names ?? [];
  if (conns.length > 0) parts.push(`via ${conns.join(', ')}`);
  return parts.join(' ');
};

/** The remaining budget — a batch grant's count is its items; everything else
 *  shows uses-left. Empty when unbounded (defensive). */
const passBudgetSummary = (grant: SessionGrantView): string => {
  if (grant.grant_mode === 'batch' && grant.member_count !== undefined) {
    return grant.uses_remaining !== undefined &&
      grant.uses_remaining !== grant.member_count
      ? `${grant.uses_remaining}/${grant.member_count} items left`
      : `${grant.member_count} item${grant.member_count === 1 ? '' : 's'}`;
  }
  if (grant.uses_remaining !== undefined && grant.max_uses !== undefined) {
    return `${grant.uses_remaining}/${grant.max_uses} uses left`;
  }
  return '';
};

// ════════════════════════════════════════════════════════════════
// Pure helpers — rules (D-348; the Contracts card's wording, compact).
// ════════════════════════════════════════════════════════════════

/** The request a rule is for, in the owner's words; a recipe's runs by the recipe and how it is started (D-409
 *  slice 3). */
const chainRuleTitle = (rule: ChainRuleRow): string => {
  if (rule.recipe !== undefined) return chainRecipeRunsLabel(rule.recipe, rule.words);
  return rule.words !== undefined && rule.words.trim() !== ''
    ? ['“', rule.words.trim(), '”'].join('')
    : 'A request you repeat';
};

/** "12 of 100 left · until 12/10/2026". Built via join (no interpolation at a space boundary). */
const chainRuleMeta = (rule: ChainRuleRow): string => [
  [String(rule.uses_remaining), 'of', String(rule.max_uses), 'left'].join(' '),
  ['until', Number.isFinite(rule.expires_at) ? new Date(rule.expires_at).toLocaleDateString() : '—'].join(' '),
].join(' · ');

const LIVE_CONTROL_BUBBLE_STYLES = `
/* Bottom-anchored, route-independent shell chrome. §D.L1 wants it "by the
   chatbox, growing UPWARD": the panel sits ABOVE the button (last DOM child) so
   opening grows the bubble upward without moving the counter, and the container
   is pinned to the bottom edge — right-aligned to the centered content column
   (--wc-content-max, where the chat composer lives) rather than the far viewport
   corner, so on the chat home it reads as attached to the chatbox. On a viewport
   narrower than the column the max() clamps it to 16px from the edge.
   pointer-events:none lets clicks fall through the empty gap above the collapsed
   button; children re-arm. */
[${LIVE_CONTROL_BUBBLE_HOST_ATTR}] {
  position: fixed;
  right: max(16px, calc(50% - var(--wc-content-max, 1080px) / 2 + 16px));
  bottom: 16px;
  z-index: 55;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-height: calc(100vh - 32px);
  pointer-events: none;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
[${LIVE_CONTROL_BUBBLE_TOGGLE_ATTR}] {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--fg);
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.16);
}
[${LIVE_CONTROL_BUBBLE_TOGGLE_ATTR}][aria-expanded="true"] {
  border-color: var(--accent);
}
/* Stalled / needs-attention → DANGER tint on the collapsed counter. */
[${LIVE_CONTROL_BUBBLE_TOGGLE_ATTR}][data-stalled="true"] {
  border-color: var(--fail);
  color: var(--fail);
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] {
  pointer-events: auto;
  box-sizing: border-box;
  width: min(360px, calc(100vw - 32px));
  max-height: min(60vh, 520px);
  overflow-y: auto;
  overscroll-behavior: contain;
  display: grid;
  gap: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  padding: 12px 14px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.22);
}
[${LIVE_CONTROL_BUBBLE_HOST_ATTR}][${LIVE_CONTROL_BUBBLE_DOCKED_ATTR}] {
  position: relative;
  inset: auto;
  align-self: center;
  max-height: none;
}
[${LIVE_CONTROL_BUBBLE_DOCKED_ATTR}]:empty { display: none; }
[${LIVE_CONTROL_BUBBLE_DOCKED_ATTR}] [${LIVE_CONTROL_BUBBLE_TOGGLE_ATTR}] {
  box-sizing: border-box;
  min-height: 36px;
  padding: 6px 12px;
  box-shadow: none;
}
[${LIVE_CONTROL_BUBBLE_DOCKED_ATTR}] [${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] {
  position: absolute;
  inset-inline-end: 0;
  inset-block-start: calc(100% + 10px);
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-title {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
[${LIVE_CONTROL_BUBBLE_CLOSE_ATTR}] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
[${LIVE_CONTROL_BUBBLE_CLOSE_ATTR}]:hover {
  background: var(--surface-subtle);
  color: var(--fg);
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-section {
  display: grid;
  gap: 6px;
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-section-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 650;
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-section-scope {
  font-size: 11px;
  color: var(--muted);
}
[${LIVE_CONTROL_BUBBLE_NOTICE_ATTR}] {
  font-size: 12px;
  color: var(--muted);
}
[${LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR}],
[${LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR}],
[${LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR}] {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 6px;
}
[${LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR}]:first-of-type,
[${LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR}]:first-of-type,
[${LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR}]:first-of-type {
  border-top: none;
  padding-top: 0;
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-row-title {
  font-size: 13px;
  font-weight: 650;
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-row-meta {
  font-size: 12px;
  color: var(--muted);
}
[${LIVE_CONTROL_BUBBLE_PANEL_ATTR}] .lc-row-controls {
  display: flex;
  gap: 6px;
  margin-left: auto;
}
[${LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR}],
[${LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR}],
[${LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR}],
[${TOOL_REVIEW_ATTR}],
[${TOOL_LINK_ATTR}] {
  min-width: 36px;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}
[${TOOL_LINK_ATTR}] {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
  box-sizing: border-box;
}
[${LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR}][data-danger="true"],
[${LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR}][data-danger="true"],
[${LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR}][data-danger="true"] {
  border-color: var(--fail);
  color: var(--fail);
}
[${LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR}][aria-disabled="true"],
[${LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR}][aria-disabled="true"],
[${LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR}][aria-disabled="true"],
[${TOOL_REVIEW_ATTR}][aria-disabled="true"] {
  opacity: 0.55;
  cursor: default;
}
@media (prefers-reduced-motion: no-preference) {
  [${LIVE_CONTROL_BUBBLE_TOGGLE_ATTR}] {
    transition: border-color 90ms ease, color 90ms ease;
  }
}
`;

export const mountLiveControlBubble = (
  opts: MountLiveControlBubbleOptions,
): LiveControlBubbleMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountLiveControlBubble: no document available - pass `opts.document` for non-browser environments',
    );
  }

  if (
    doc.head.querySelector(`style[${LIVE_CONTROL_BUBBLE_STYLES_MARKER}]`) === null
  ) {
    const style = doc.createElement('style');
    style.setAttribute(LIVE_CONTROL_BUBBLE_STYLES_MARKER, '');
    style.textContent = LIVE_CONTROL_BUBBLE_STYLES;
    doc.head.appendChild(style);
  }

  const bubbleRoot = doc.createElement('div');
  bubbleRoot.setAttribute(LIVE_CONTROL_BUBBLE_HOST_ATTR, '');
  opts.host.appendChild(bubbleRoot);

  const hasRunning = opts.activeCaller !== undefined;
  const hasGrants = opts.grantsListCaller !== undefined;
  const hasChains = opts.chainsListCaller !== undefined;
  const debounceMs = opts.activeRefreshDebounceMs ?? 250;
  const nowMs = (): number => opts.now?.() ?? Date.now();

  // ── State (closure-owned; no shared route state) ───────────────────
  let disposed = false;
  let expanded = false;
  let dockHome: Comment | null = null;
  // running
  let activeEntries: ReadonlyArray<ActiveExecutionEntry> = [];
  let toolCalls: ReadonlyArray<ChatToolCallRecord> = [];
  const reviewingCalls = new Set<string>();
  let activeNotice: string | null = null;
  let activeSeq = 0;
  const busyControlActions = new Map<string, LiveControlRunAction>();
  let activeRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingActiveLoad: Promise<void> = Promise.resolve();
  // grants
  let sessionGrants: ReadonlyArray<SessionGrantView> = [];
  let grantsNotice: string | null = null;
  let grantsSeq = 0;
  const busyGrantIds = new Set<string>();
  let grantsRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingGrantsLoad: Promise<void> = Promise.resolve();
  // rules (D-348)
  let chainRules: ReadonlyArray<ChainRuleRow> = [];
  let chainsNotice: string | null = null;
  let chainsSeq = 0;
  const busyChainIds = new Set<string>();
  /** The rule whose End waits for "End for good". */
  let confirmingChainId: string | null = null;
  let chainsRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingChainsLoad: Promise<void> = Promise.resolve();
  const unsubscribers: Array<() => void> = [];
  const closeFocusKey = 'close';
  const toggleFocusKey = 'toggle';
  let requestedFocusKey: string | null = null;
  const renderedFocusTargets = new Map<string, HTMLElement>();
  const renderedRunFocusKeys: string[] = [];
  const renderedGrantFocusKeys: string[] = [];
  const renderedChainFocusKeys: string[] = [];

  const visibleActiveEntries = (): ReadonlyArray<ActiveExecutionEntry> => activeEntries.filter(entry =>
    entry.entry_kind !== 'run' || !toolCalls.some(call =>
      call.run_id === entry.run_id && call.state !== 'interrupted'));
  /** A rule that ran out or ended between lists is not shown as live. */
  const liveChainRules = (): ReadonlyArray<ChainRuleRow> => chainRules.filter((rule) => isChainRuleLive(rule, nowMs()));
  const totalCount = (): number =>
    visibleActiveEntries().length + toolCalls.length + sessionGrants.length + liveChainRules().length;

  const clearChildren = (node: HTMLElement): void => {
    while (node.firstChild) node.removeChild(node.firstChild);
  };

  const controlFocusKey = (
    attr: string,
    action: string,
    id: string,
  ): string => JSON.stringify([attr, action, id]);

  const focusKeyForElement = (
    element: Element | null | undefined,
  ): string | null => {
    if (element === null || element === undefined) return null;
    if (!bubbleRoot.contains(element)) return null;
    if (element.hasAttribute(LIVE_CONTROL_BUBBLE_CLOSE_ATTR)) {
      return closeFocusKey;
    }
    if (element.hasAttribute(LIVE_CONTROL_BUBBLE_TOGGLE_ATTR)) {
      return toggleFocusKey;
    }
    for (const attr of [
      LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
      LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
      LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR,
      TOOL_REVIEW_ATTR,
      TOOL_LINK_ATTR,
    ]) {
      const action = element.getAttribute(attr);
      const id = element.getAttribute('data-id');
      if (action !== null && id !== null) {
        return controlFocusKey(attr, action, id);
      }
    }
    return null;
  };

  // ── Render ─────────────────────────────────────────────────────────
  const appendControl = (
    controls: HTMLElement,
    rowAttr: string,
    action: LiveControlAction,
    id: string,
    label: string,
    ownerLabel: string,
    danger: boolean,
    guarded: boolean,
    busy: boolean,
    onClick: () => void,
  ): void => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute(rowAttr, action);
    button.setAttribute('data-id', id);
    button.setAttribute('data-danger', danger ? 'true' : 'false');
    const visibleLabel = busy ? BUSY_CONTROL_LABELS[action] : label;
    button.textContent = visibleLabel;
    button.setAttribute(
      'aria-label',
      `${visibleLabel} ${ownerLabel} (${id})`,
    );
    if (guarded) button.setAttribute('aria-disabled', 'true');
    if (busy) button.setAttribute('aria-busy', 'true');
    const focusKey = controlFocusKey(rowAttr, action, id);
    renderedFocusTargets.set(focusKey, button);
    if (rowAttr === LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR || rowAttr === TOOL_REVIEW_ATTR) {
      renderedRunFocusKeys.push(focusKey);
    } else if (rowAttr === LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR) {
      renderedGrantFocusKeys.push(focusKey);
    } else if (rowAttr === LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR) {
      renderedChainFocusKeys.push(focusKey);
    }
    button.addEventListener('click', () => {
      if (!guarded) onClick();
    });
    controls.appendChild(button);
  };

  const buildSectionHead = (title: string, scope: string): HTMLElement => {
    const head = doc.createElement('div');
    head.className = 'lc-section-head';
    const h = doc.createElement('h3');
    h.className = 'lc-section-title';
    h.textContent = title;
    head.appendChild(h);
    const s = doc.createElement('span');
    s.className = 'lc-section-scope';
    s.textContent = scope;
    head.appendChild(s);
    return head;
  };

  const appendNotice = (
    section: HTMLElement,
    which: 'running' | 'grants' | 'chains',
    text: string,
  ): void => {
    const notice = doc.createElement('div');
    notice.setAttribute(LIVE_CONTROL_BUBBLE_NOTICE_ATTR, which);
    notice.setAttribute('role', 'status');
    notice.textContent = text;
    section.appendChild(notice);
  };

  const buildRunningSection = (): HTMLElement => {
    const section = doc.createElement('div');
    section.className = 'lc-section';
    section.appendChild(buildSectionHead('Running', 'server-wide'));
    if (activeNotice !== null) appendNotice(section, 'running', activeNotice);
    const now = nowMs();
    for (const entry of visibleActiveEntries()) {
      const id = activeControlId(entry);
      const ownerLabel = activeEntryTitle(entry);
      const row = doc.createElement('div');
      row.setAttribute(LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR, id);
      row.setAttribute(
        'data-stalled',
        entry.progress.stalled === true ? 'true' : 'false',
      );

      const title = doc.createElement('span');
      title.className = 'lc-row-title';
      title.textContent = ownerLabel;
      row.appendChild(title);

      const meta = doc.createElement('span');
      meta.className = 'lc-row-meta';
      const sinceTs = entry.slot_acquired_at ?? entry.started_at;
      const origin = activeEntryOriginWords(entry.origin);
      const metaParts: string[] = [
        ACTIVE_STATE_LABEL[entry.state],
        ...(origin !== undefined ? [origin] : []),
      ];
      const elapsed =
        Number.isFinite(now) && now >= sinceTs
          ? formatElapsed(now - sinceTs)
          : '';
      if (elapsed !== '') metaParts.push(elapsed);
      if (entry.progress.stalled === true) metaParts.push('stalled');
      meta.textContent = metaParts.join(' · ');
      row.appendChild(meta);

      if (id !== '') {
        const busyAction = busyControlActions.get(id);
        const guarded = busyAction !== undefined;
        const controls = doc.createElement('span');
        controls.className = 'lc-row-controls';
        if (
          entry.entry_kind === 'queued-call' &&
          entry.queued_call_id !== undefined
        ) {
          appendControl(
            controls,
            LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
            'promote',
            id,
            'Promote',
            ownerLabel,
            false,
            guarded,
            busyAction === 'promote',
            () => void promoteCall(id),
          );
          appendControl(
            controls,
            LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
            'cancel',
            id,
            'Cancel',
            ownerLabel,
            true,
            guarded,
            busyAction === 'cancel',
            () => void cancelCall(id),
          );
        } else if (entry.run_id !== undefined && entry.run_id.length > 0) {
          appendControl(
            controls,
            LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR,
            'kill',
            id,
            'Kill',
            ownerLabel,
            true,
            guarded,
            busyAction === 'kill',
            () => void killRun(id),
          );
        }
        if (controls.children.length > 0) row.appendChild(controls);
      }
      section.appendChild(row);
    }
    return section;
  };

  const buildGrantsSection = (): HTMLElement => {
    const section = doc.createElement('div');
    section.className = 'lc-section';
    section.appendChild(buildSectionHead('Active passes', 'your grants'));
    if (grantsNotice !== null) appendNotice(section, 'grants', grantsNotice);
    const now = nowMs();
    for (const grant of sessionGrants) {
      const row = doc.createElement('div');
      row.setAttribute(LIVE_CONTROL_BUBBLE_GRANT_ROW_ATTR, grant.contract_id);
      row.setAttribute('data-grant-mode', grant.grant_mode);

      const title = doc.createElement('span');
      title.className = 'lc-row-title';
      title.textContent = grant.display_name;
      row.appendChild(title);

      const meta = doc.createElement('span');
      meta.className = 'lc-row-meta';
      const permits = passPermitsSummary(grant);
      const budget = passBudgetSummary(grant);
      const metaParts: string[] = [PASS_MODE_LABELS[grant.grant_mode]];
      if (permits.length > 0) metaParts.push(permits);
      metaParts.push(formatExpiresIn(grant, now));
      if (budget.length > 0) metaParts.push(budget);
      meta.textContent = metaParts.join(' · ');
      row.appendChild(meta);

      const controls = doc.createElement('span');
      controls.className = 'lc-row-controls';
      appendControl(
        controls,
        LIVE_CONTROL_BUBBLE_GRANT_CONTROL_ATTR,
        'revoke',
        grant.contract_id,
        'Revoke',
        grant.display_name,
        true,
        busyGrantIds.has(grant.contract_id),
        busyGrantIds.has(grant.contract_id),
        () => void revokeGrant(grant.contract_id),
      );
      row.appendChild(controls);
      section.appendChild(row);
    }
    return section;
  };

  const buildChainsSection = (): HTMLElement => {
    const section = doc.createElement('div');
    section.className = 'lc-section';
    section.appendChild(buildSectionHead('Requests that run without asking', 'your rules'));
    if (chainsNotice !== null) appendNotice(section, 'chains', chainsNotice);
    for (const rule of liveChainRules()) {
      const id = rule.rule_id;
      const ownerLabel = chainRuleTitle(rule);
      const row = doc.createElement('div');
      row.setAttribute(LIVE_CONTROL_BUBBLE_CHAIN_ROW_ATTR, id);

      const title = doc.createElement('span');
      title.className = 'lc-row-title';
      title.textContent = ownerLabel;
      row.appendChild(title);

      const meta = doc.createElement('span');
      meta.className = 'lc-row-meta';
      meta.textContent = chainRuleMeta(rule);
      row.appendChild(meta);

      const busy = busyChainIds.has(id);
      const controls = doc.createElement('span');
      controls.className = 'lc-row-controls';
      if (confirmingChainId === id || busy) {
        // Asked once more, as on Contracts: an ended rule is never suggested again.
        const prompt = doc.createElement('span');
        prompt.className = 'lc-row-meta';
        prompt.textContent = 'It asks again from now on, and is not suggested again.';
        row.appendChild(prompt);
        appendControl(controls, LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR, 'end-confirm', id, 'End for good',
          ownerLabel, true, busy, busy, () => void endChainRule(id));
        appendControl(controls, LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR, 'keep', id, 'Keep',
          ownerLabel, false, busy, false, () => {
            confirmingChainId = null;
            requestedFocusKey = controlFocusKey(LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR, 'end', id);
            render();
          });
      } else {
        appendControl(controls, LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR, 'end', id, 'End',
          ownerLabel, false, false, false, () => {
            confirmingChainId = id;
            requestedFocusKey = controlFocusKey(LIVE_CONTROL_BUBBLE_CHAIN_CONTROL_ATTR, 'end-confirm', id);
            render();
          });
      }
      row.appendChild(controls);
      section.appendChild(row);
    }
    return section;
  };

  const buildPanel = (): HTMLElement => {
    const panel = doc.createElement('section');
    panel.setAttribute(LIVE_CONTROL_BUBBLE_PANEL_ATTR, '');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Live control');

    const head = doc.createElement('div');
    head.className = 'lc-head';
    const title = doc.createElement('span');
    title.className = 'lc-title';
    title.textContent = 'Live control';
    head.appendChild(title);
    const close = doc.createElement('button');
    close.type = 'button';
    close.setAttribute(LIVE_CONTROL_BUBBLE_CLOSE_ATTR, '');
    close.setAttribute('aria-label', 'Close live control');
    close.textContent = '✕'; // ✕
    close.addEventListener('click', () => setExpanded(false, toggleFocusKey));
    renderedFocusTargets.set(closeFocusKey, close);
    head.appendChild(close);
    panel.appendChild(head);

    // RUNNING above GRANTS — only the non-empty sections render (ambient).
    if (toolCalls.length > 0) panel.appendChild(buildToolCallsSection());
    if (visibleActiveEntries().length > 0) panel.appendChild(buildRunningSection());
    if (sessionGrants.length > 0) panel.appendChild(buildGrantsSection());
    if (liveChainRules().length > 0) panel.appendChild(buildChainsSection());
    return panel;
  };

  const buildToolCallsSection = (): HTMLElement => {
    const section = doc.createElement('div');
    section.className = 'lc-section';
    section.appendChild(buildSectionHead('Tool calls', 'your chats'));
    if (activeNotice !== null) appendNotice(section, 'running', activeNotice);
    const rememberLink = (link: HTMLElement, action: string, id: string): void => {
      link.setAttribute(TOOL_LINK_ATTR, action);
      link.setAttribute('data-id', id);
      const key = controlFocusKey(TOOL_LINK_ATTR, action, id);
      renderedFocusTargets.set(key, link);
      renderedRunFocusKeys.push(key);
    };
    for (const call of toolCalls) {
      const row = doc.createElement('div');
      row.setAttribute(LIVE_CONTROL_BUBBLE_RUNNING_ROW_ATTR, call.message_id);
      row.setAttribute(LIVE_CONTROL_BUBBLE_TOOL_ROW_ATTR, call.message_id);
      const live = call.state === 'interrupted' ? undefined : activeEntries.find(entry =>
        entry.entry_kind === 'run' && entry.run_id === call.run_id);
      // In the chat's own words ("Change a calendar event", "Run “Weekly digest”"), not its tool's.
      const callTitle = callLabel(call);
      const title = doc.createElement('span');
      title.className = 'lc-row-title';
      title.textContent = callTitle;
      row.appendChild(title);
      const meta = doc.createElement('span');
      meta.className = 'lc-row-meta';
      const state = live ? ACTIVE_STATE_LABEL[live.state]
        : call.state === 'interrupted' ? 'Stopped part-way. Recued does not know what happened'
          : call.state === 'held' ? 'Waiting to hear back' : 'Running';
      const lastSignal = live?.progress.last_signal_at ?? call.last_signal_at;
      meta.textContent = [state,
        ...(lastSignal === undefined ? [] : [`last progress ${formatElapsed(nowMs() - lastSignal)} ago`]),
        ...(live?.progress.stalled || call.stalled ? ['stalled'] : []),
      ].join(' · ');
      row.appendChild(meta);
      const controls = doc.createElement('span');
      controls.className = 'lc-row-controls';
      const chatLink = doc.createElement('a');
      chatLink.textContent = 'Open chat';
      chatLink.setAttribute('href', serializeChatSessionAddress({ sessionId: call.session_id }));
      rememberLink(chatLink, 'chat', call.message_id);
      controls.appendChild(chatLink);
      if (call.state === 'held' && call.run_id) {
        const detail = doc.createElement('a');
        detail.textContent = 'View execution';
        detail.setAttribute('href', serializeLogsRunAddress({ runId: call.run_id }));
        rememberLink(detail, 'execution', call.message_id);
        controls.appendChild(detail);
      }
      if (live?.run_id && opts.killCaller) {
        const id = live.run_id;
        appendControl(controls, LIVE_CONTROL_BUBBLE_RUN_CONTROL_ATTR, 'kill', id,
          'Kill', callTitle, true, busyControlActions.has(id),
          busyControlActions.get(id) === 'kill', () => void killRun(id));
      }
      if (call.state === 'interrupted' && opts.dismissToolCall) {
        appendControl(controls, TOOL_REVIEW_ATTR, 'review', call.message_id,
          'Mark as looked at', callTitle, false, reviewingCalls.has(call.message_id),
          reviewingCalls.has(call.message_id), () => {
          if (reviewingCalls.has(call.message_id)) return;
          reviewingCalls.add(call.message_id);
          render();
          void opts.dismissToolCall!({ session_id: call.session_id, message_id: call.message_id })
            .catch(error => { activeNotice = errMessage(error); })
            .finally(async () => {
              await loadActive();
              reviewingCalls.delete(call.message_id);
              render();
            });
        });
      }
      row.appendChild(controls);
      section.appendChild(row);
    }
    return section;
  };

  const render = (): void => {
    if (disposed) return;
    const preservedFocusKey =
      requestedFocusKey ?? focusKeyForElement(doc.activeElement);
    const previousRunIndex = preservedFocusKey === null
      ? -1
      : renderedRunFocusKeys.indexOf(preservedFocusKey);
    const previousGrantIndex = preservedFocusKey === null
      ? -1
      : renderedGrantFocusKeys.indexOf(preservedFocusKey);
    const previousChainIndex = preservedFocusKey === null
      ? -1
      : renderedChainFocusKeys.indexOf(preservedFocusKey);
    requestedFocusKey = null;
    renderedFocusTargets.clear();
    renderedRunFocusKeys.length = 0;
    renderedGrantFocusKeys.length = 0;
    renderedChainFocusKeys.length = 0;
    clearChildren(bubbleRoot);
    const total = totalCount();
    if (total === 0) return; // ambient: nothing in flight → no bubble
    if (expanded) bubbleRoot.appendChild(buildPanel());
    const toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.setAttribute(LIVE_CONTROL_BUBBLE_TOGGLE_ATTR, '');
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    toggle.setAttribute('aria-label', 'Live control');
    const anyStalled = activeEntries.some(
      (entry) => entry.progress.stalled === true,
    ) || toolCalls.some(call => call.state === 'running' && call.stalled === true);
    toggle.setAttribute('data-stalled', anyStalled ? 'true' : 'false');
    // Built via join so no `${a} ${b}` template-literal interpolation sits at a
    // space boundary (a known Write/Edit NUL-corruption site).
    toggle.textContent = ['◉', String(total)].join(' ');
    toggle.addEventListener('click', () => {
      const next = !expanded;
      setExpanded(next, next ? closeFocusKey : toggleFocusKey);
    });
    renderedFocusTargets.set(toggleFocusKey, toggle);
    bubbleRoot.appendChild(toggle);
    let resolvedFocusKey = preservedFocusKey;
    if (
      resolvedFocusKey !== null
      && !renderedFocusTargets.has(resolvedFocusKey)
    ) {
      const survivingKeys = previousRunIndex >= 0
        ? renderedRunFocusKeys
        : previousGrantIndex >= 0
          ? renderedGrantFocusKeys
          : previousChainIndex >= 0
            ? renderedChainFocusKeys
            : [];
      const previousIndex = previousRunIndex >= 0
        ? previousRunIndex
        : previousGrantIndex >= 0
          ? previousGrantIndex
          : previousChainIndex;
      resolvedFocusKey = survivingKeys.length > 0
        ? survivingKeys[Math.min(previousIndex, survivingKeys.length - 1)]!
        : expanded
          ? closeFocusKey
          : toggleFocusKey;
    }
    const focusTarget = resolvedFocusKey === null
      ? null
      : renderedFocusTargets.get(resolvedFocusKey) ?? null;
    focusTarget?.focus({ preventScroll: true });
  };

  // ── Open / close ───────────────────────────────────────────────────
  const setExpanded = (
    next: boolean,
    focusKey: string,
  ): void => {
    expanded = next;
    requestedFocusKey = focusKey;
    if (!next) {
      activeNotice = null;
      grantsNotice = null;
      chainsNotice = null;
      confirmingChainId = null;
    }
    render();
    if (next) {
      if (hasRunning) void loadActive();
      if (hasGrants) void loadGrants();
      if (hasChains) void loadChains();
    }
  };

  // After any re-list: drop a drained section's stale notice (PER section, so a
  // finished run's verdict can't reattach to an unrelated later row even while
  // the other section stays populated), and collapse the panel only once
  // EVERYTHING is gone (ambient — the next thing in flight re-appears collapsed).
  const reconcileEmpty = (): void => {
    if (activeEntries.length === 0 && toolCalls.length === 0) activeNotice = null;
    if (sessionGrants.length === 0) grantsNotice = null;
    if (liveChainRules().length === 0) chainsNotice = null;
    if (totalCount() === 0) expanded = false;
  };

  // ── RUNNING loaders + actions (lifted from the chat bubble) ─────────
  const loadActive = (): Promise<void> => {
    if (opts.activeCaller === undefined || disposed) return Promise.resolve();
    const seq = ++activeSeq;
    const caller = opts.activeCaller;
    pendingActiveLoad = (async () => {
      try {
        const response = await caller({});
        if (disposed || seq !== activeSeq) return;
        activeEntries = response.entries;
        toolCalls = response.tool_calls ?? [];
        reconcileEmpty();
        render();
      } catch {
        /* soft signal — keep the prior list; the next delta / poll retries */
      }
    })();
    return pendingActiveLoad;
  };

  const scheduleActiveRefresh = (): void => {
    if (opts.activeCaller === undefined || disposed) return;
    if (debounceMs <= 0) {
      void loadActive();
      return;
    }
    if (activeRefreshTimer !== null) clearTimeout(activeRefreshTimer);
    activeRefreshTimer = setTimeout(() => {
      activeRefreshTimer = null;
      void loadActive();
    }, debounceMs);
  };

  // Run one live-control mutation, then re-list. The pending action remains
  // focusable while every control for its entry is guarded; `noticed` surfaces
  // the server's non-terminal verdict so a no-op click is legible rather than
  // silent.
  const runControl = async (
    action: LiveControlRunAction,
    busyId: string,
    op: () => Promise<{ noticed?: string } | void>,
  ): Promise<void> => {
    if (busyId.length === 0 || busyControlActions.has(busyId)) return;
    busyControlActions.set(busyId, action);
    activeNotice = null;
    render();
    try {
      const result = await op();
      if (disposed) return;
      activeNotice =
        result && result.noticed !== undefined ? result.noticed : null;
      render();
    } catch (err) {
      if (disposed) return;
      activeNotice = errMessage(err);
      render();
    } finally {
      // Hold the busy flag THROUGH the re-list (no flash-of-enabled), then
      // clear + force a render — `loadActive` soft-fails without rendering, so
      // an unconditional render here is what re-enables the button on that path
      // (mirrors `revokeGrant`). Matches the row staying guarded until settled.
      if (!disposed) await loadActive();
      busyControlActions.delete(busyId);
      if (!disposed) render();
    }
  };

  const killRun = (run_id: string): Promise<void> =>
    runControl('kill', run_id, async () => {
      if (opts.killCaller === undefined) {
        return { noticed: 'You cannot stop it from here.' };
      }
      const { status } = await opts.killCaller({ run_id });
      if (status === 'killed') return;
      return {
        noticed:
          status === 'already_terminal'
            ? 'That run has already finished.'
            : 'That run has stopped.',
      };
    });

  const cancelCall = (queued_call_id: string): Promise<void> =>
    runControl('cancel', queued_call_id, async () => {
      if (opts.cancelCaller === undefined) {
        return { noticed: 'You cannot cancel from here.' };
      }
      const { status } = await opts.cancelCaller({ queued_call_id });
      if (status === 'cancelled_before_dispatch') return;
      return {
        noticed:
          status === 'already_dispatched'
            ? 'That has already started. Use Stop instead.'
            : 'That is no longer waiting.',
      };
    });

  const promoteCall = (queued_call_id: string): Promise<void> =>
    runControl('promote', queued_call_id, async () => {
      if (opts.promoteCaller === undefined) {
        return { noticed: 'You cannot move it up from here.' };
      }
      const { status } = await opts.promoteCaller({ queued_call_id });
      if (status === 'promoted') return;
      return { noticed: 'That is no longer waiting.' };
    });

  // ── GRANTS loaders + actions (ported from the Runs route) ──────────
  const loadGrants = (): Promise<void> => {
    if (opts.grantsListCaller === undefined || disposed) {
      return Promise.resolve();
    }
    const seq = ++grantsSeq;
    const caller = opts.grantsListCaller;
    pendingGrantsLoad = (async () => {
      try {
        // Owner view — empty request: the bubble is the owner's cross-session
        // surface, so the server returns every ACTIVE session grant owner-wide.
        const response = await caller({});
        if (disposed || seq !== grantsSeq) return;
        sessionGrants = response.grants;
        reconcileEmpty();
        render();
      } catch (err) {
        if (disposed || seq !== grantsSeq) return;
        grantsNotice = errMessage(err);
        render();
      }
    })();
    return pendingGrantsLoad;
  };

  const scheduleGrantsRefresh = (): void => {
    if (opts.grantsListCaller === undefined || disposed) return;
    if (debounceMs <= 0) {
      void loadGrants();
      return;
    }
    if (grantsRefreshTimer !== null) clearTimeout(grantsRefreshTimer);
    grantsRefreshTimer = setTimeout(() => {
      grantsRefreshTimer = null;
      void loadGrants();
    }, debounceMs);
  };

  const revokeGrant = async (contract_id: string): Promise<void> => {
    if (contract_id.length === 0 || busyGrantIds.has(contract_id)) return;
    busyGrantIds.add(contract_id);
    grantsNotice = null;
    render();
    try {
      if (opts.grantsRevokeCaller === undefined) {
        grantsNotice = 'You cannot take it back from here.';
        return;
      }
      await opts.grantsRevokeCaller({ contract_id });
      // Success stays silent — the row drops on the re-list below (and the
      // server's `contract.contract_definition_changed` broadcast re-lists
      // every other paired client).
    } catch (err) {
      if (disposed) return;
      grantsNotice = errMessage(err);
    } finally {
      // Hold the busy flag THROUGH the re-list so the row stays disabled until
      // it drops off (no flash-of-enabled-button → no duplicate revoke rpc).
      if (!disposed) await loadGrants();
      busyGrantIds.delete(contract_id);
      if (!disposed) render();
    }
  };

  // ── RULES loaders + actions (D-348) ────────────────────────────────
  const loadChains = (): Promise<void> => {
    if (opts.chainsListCaller === undefined || disposed) return Promise.resolve();
    const seq = ++chainsSeq;
    const caller = opts.chainsListCaller;
    pendingChainsLoad = (async () => {
      try {
        const response = await caller();
        if (disposed || seq !== chainsSeq) return;
        chainRules = response.rules;
        if (confirmingChainId !== null && !chainRules.some((rule) => rule.rule_id === confirmingChainId)) {
          confirmingChainId = null;
        }
        reconcileEmpty();
        render();
      } catch (err) {
        if (disposed || seq !== chainsSeq) return;
        // Shown only beside a rule it lists: a server without rules says nothing.
        chainsNotice = errMessage(err);
        render();
      }
    })();
    return pendingChainsLoad;
  };

  const scheduleChainsRefresh = (): void => {
    if (opts.chainsListCaller === undefined || disposed) return;
    if (debounceMs <= 0) {
      void loadChains();
      return;
    }
    if (chainsRefreshTimer !== null) clearTimeout(chainsRefreshTimer);
    chainsRefreshTimer = setTimeout(() => {
      chainsRefreshTimer = null;
      void loadChains();
    }, debounceMs);
  };

  const endChainRule = async (rule_id: string): Promise<void> => {
    if (rule_id.length === 0 || busyChainIds.has(rule_id)) return;
    busyChainIds.add(rule_id);
    chainsNotice = null;
    render();
    try {
      if (opts.chainsRevokeCaller === undefined) {
        chainsNotice = 'You cannot end it from here.';
        return;
      }
      await opts.chainsRevokeCaller({ rule_id });
      // Success stays silent: the row drops on the re-list below, and the server's
      // `contract.chain_rule_changed` re-lists every other paired client.
    } catch (err) {
      if (disposed) return;
      chainsNotice = errMessage(err);
    } finally {
      // Busy through the re-list, so the row stays guarded until it drops off.
      if (!disposed) await loadChains();
      busyChainIds.delete(rule_id);
      if (confirmingChainId === rule_id) confirmingChainId = null;
      if (!disposed) render();
    }
  };

  // ── Bus + boot ─────────────────────────────────────────────────────
  if (opts.subscribe !== undefined) {
    if (hasRunning) {
      unsubscribers.push(
        opts.subscribe('execution', (event) => {
          if (disposed) return;
          // Skip the high-frequency, non-membership progress op — a stall /
          // start / complete changes the list, a progress tick does not.
          if (event.op === 'progress' && toolCalls.length === 0) return;
          scheduleActiveRefresh();
        }),
      );
      for (const kind of ['chat.tool_call_started', 'chat.tool_call_completed', 'chat.message_complete', 'chat.session_changed'] as const) {
        unsubscribers.push(opts.subscribe(kind, () => scheduleActiveRefresh()));
      }
    }
    if (hasGrants) {
      unsubscribers.push(
        // The authoritative mint/revoke signal — fired by the session-grant
        // resolver on a gate mint and by `session_grant.revoke`. Debounced.
        opts.subscribe('contract.contract_definition_changed', () => {
          if (disposed) return;
          scheduleGrantsRefresh();
        }),
      );
    }
    if (hasChains) {
      unsubscribers.push(
        // D-348 — a rule made, ended or used (its uses left moved). Debounced.
        opts.subscribe('contract.chain_rule_changed', () => {
          if (disposed) return;
          scheduleChainsRefresh();
        }),
      );
    }
  }

  render();
  if (opts.reconnect) unsubscribers.push(opts.reconnect(() => {
    void loadActive();
    void loadGrants();
    void loadChains();
  }));
  if (hasRunning) void loadActive();
  if (hasGrants) void loadGrants();
  if (hasChains) void loadChains();

  const setDocked = (docked: boolean): void => {
    const dockBefore = opts.dockBefore;
    if (disposed || dockBefore === undefined
      || bubbleRoot.hasAttribute(LIVE_CONTROL_BUBBLE_DOCKED_ATTR) === docked) return;
    if (dockHome === null) {
      dockHome = doc.createComment('Live control returns here');
      bubbleRoot.after(dockHome);
    }
    const before = docked ? dockBefore : dockHome;
    if (before.parentNode === null) return;
    const focused = doc.activeElement as HTMLElement | null;
    bubbleRoot.toggleAttribute(LIVE_CONTROL_BUBBLE_DOCKED_ATTR, docked);
    before.parentNode.insertBefore(bubbleRoot, before);
    if (focused !== null && bubbleRoot.contains(focused)) focused.focus({ preventScroll: true });
  };

  return {
    getActiveEntries: () => activeEntries,
    getToolCalls: () => toolCalls,
    getSessionGrants: () => sessionGrants,
    getChainRules: () => chainRules,
    isOpen: () => expanded,
    setDocked,
    refreshActive: loadActive,
    refreshGrants: loadGrants,
    refreshChains: loadChains,
    killRun,
    cancelCall,
    promoteCall,
    revokeGrant,
    endChainRule,
    whenLoaded: async () => {
      await Promise.all([pendingActiveLoad, pendingGrantsLoad, pendingChainsLoad]);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (activeRefreshTimer !== null) {
        clearTimeout(activeRefreshTimer);
        activeRefreshTimer = null;
      }
      if (grantsRefreshTimer !== null) {
        clearTimeout(grantsRefreshTimer);
        grantsRefreshTimer = null;
      }
      if (chainsRefreshTimer !== null) {
        clearTimeout(chainsRefreshTimer);
        chainsRefreshTimer = null;
      }
      for (const unsub of unsubscribers) {
        try {
          unsub();
        } catch {
          // Route-independent teardown is best effort; DOM removal continues.
        }
      }
      unsubscribers.length = 0;
      dockHome?.remove();
      try {
        (bubbleRoot.parentNode ?? opts.host).removeChild(bubbleRoot);
      } catch {
        try {
          bubbleRoot.remove();
        } catch {
          // Detached fake DOMs can throw. The host is already inert.
        }
      }
    },
  };
};
