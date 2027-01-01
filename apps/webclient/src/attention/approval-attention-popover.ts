/** D-174 - global approval attention popover for the webclient.
 *
 *  The shared top-bar attention slot is a pure string renderer. This
 *  adapter gives the webclient a small persistent DOM host and wires
 *  the blocking attention union: approval gates, gateway asks, durable
 *  pending Chat plans, and unresolved connection-recovery checks/reopens.
 *  Reception INBOX awaiting_approval holds surface here through their
 *  gateway.preflight ask rows in notification.pending_asks.
 *  reception_approval_intent is intentionally excluded: it is a
 *  visitor-to-engine flow with no user-pending state.
 */

import { CONNECTION_NAME_REGEX } from '@recued/ui-shared';
import { renderAttentionSlot } from '@recued/ui-shared/top-bar';
import {
  AI_AUTOMATION_LEAD_CASE_HELD_WORDS, answerClickCounts, approvalsShown, askDetailLabel, ASKS_AGAIN_ATTR, ASKS_AGAIN_STYLES,
  askWordsAroundRows, formatAskAge,
  notifyFirstGoesLine, sendAnswer, splitSessionGrantTerms,
} from '@recued/ui-shared/approval-card';
import {
  BROWSER_SECRET_ALWAYS_OPTION,
  BROWSER_SECRET_OFFER_OPTION,
  CONNECTION_AUTH_TYPES,
  approvalHides,
  askConfirmLabel,
  askConfirmWords,
  connectionCredentialRejectionCorrection,
  riskConfirmWords,
} from '@recued/contracts';
import type {
  AiAutomationTakeOverResult,
  ConnectionKind,
  ConnectionView,
  ServerPendingApproval,
  ServerPendingAsk,
} from '@recued/contracts';
import { tookOverWords } from '../chat/ai-automation-case-bar.js';
import { goalHref } from '../goals/goal-links.js';
import { serializeChatSessionAddress, serializeShellRoute } from '../shell/route.js';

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
import { preapprovalHref } from '../approvals/reviewed-runs.js';
import {
  aiAutomationAskLinks,
  askEmailLinks,
  heldAskChatLink,
  pendingChatPlanHref,
  pendingChatPlanResolutionCopy,
  type PendingChatPlan,
  type PendingChatPlanResolution,
  type PendingChatPlansStoreState,
} from '../approvals/pending-chat-plans-store.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import type { WebclientReconnectSubscriber } from '../realtime/connection-status.js';
import type {
  ConnectionsEnrollListCaller,
} from '../settings/connections-enroll-panel.js';
import type {
  ProfileBoundPostSafeStopRecoveryTarget,
} from '../connections/bootstrap-connections-route.js';
import {
  classifyRpcError,
  resolveSurfaceErrorDisplay,
  type SurfaceErrorEntry,
} from '../shell/rpc-error-copy.js';
import {
  isUnresolvedServerControlActionOutcome,
  type ServerControlActionOutcome,
  type ServerControlCurrentStateObservation,
} from '../shell/server-pill-host.js';
import { safeServerSwitchLandingHash } from '../shell/server-switch-continuity.js';

export const ATTENTION_TOPBAR_HOST_ATTR = 'data-recued-attention-topbar';
export const ATTENTION_TOPBAR_STYLES_MARKER =
  'data-recued-attention-topbar-styles';
export const ATTENTION_SEE_ALL_LINK_ATTR =
  'data-recued-attention-see-all-link';
export const ATTENTION_ERROR_ATTR = 'data-recued-attention-error';
export const ATTENTION_ERROR_ANNOUNCER_ATTR =
  'data-recued-attention-error-announcer';
export const ATTENTION_GATEWAY_ASK_ROW_ATTR =
  'data-recued-attention-gateway-ask';
/** D-270 — the held operation's resolved values on a gateway-ask row. */
export const ATTENTION_GATEWAY_ASK_DETAILS_ATTR =
  'data-recued-attention-gateway-ask-details';
/** The link to an approval's own card, where the owner can see what its rows cover (value: the ask id). */
export const ATTENTION_GATEWAY_ASK_HIDDEN_ATTR =
  'data-recued-attention-gateway-ask-hidden';
/** D-336 slice N — a held chat write's link to its card in Chat, on its gateway-ask row. */
export const ATTENTION_GATEWAY_ASK_CHAT_LINK_ATTR =
  'data-recued-attention-gateway-ask-chat-link';
/** D-188 — on a gateway-ask row the owner's pause holds back: why its approve waits. */
export const ATTENTION_GATEWAY_ASK_PAUSED_ATTR =
  'data-recued-attention-gateway-ask-paused';
/** …and on each answer that waits for Resume (shown, not sent). */
export const ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR =
  'data-recued-attention-gateway-ask-paused-option';
/** 2026-12-26 — what a second click is asked for, on the row whose answer waits for it (value: the ask id). */
export const ATTENTION_GATEWAY_ASK_CONFIRM_ATTR =
  'data-recued-attention-gateway-ask-confirm';
/** The buttons that answer a row, or ask whether that is meant, and where each names what it answers (`answerClickCounts`). */
const ANSWERED_ATTR: Readonly<Record<string, string>> = {
  'gateway-ask-answer': 'data-ask-id',
  'approval-arm': 'data-approval-id',
  'approval-decide-server': 'data-approval-id',
  'chat-plan-decide': 'data-plan-id',
};
/** D-410 slice 4a, part 2 — why an AI automation's call asks, on its gateway-ask row. */
export const ATTENTION_GATEWAY_ASK_WHY_ATTR =
  'data-recued-attention-gateway-ask-why';
/** …its Take over (ruling 15). */
export const ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR =
  'data-recued-attention-gateway-ask-take-over';
/** D-410 slice 4b — …the case it is in, linked to its Chat, and the record its call acts on (value: the ask id). */
export const ATTENTION_GATEWAY_ASK_CASE_ATTR =
  'data-recued-attention-gateway-ask-case';
/** D-419 §5.11 — on the line of a goal the ask serves, linked to its page (value: the goal's id). */
export const ATTENTION_GATEWAY_ASK_GOAL_ATTR =
  'data-recued-attention-gateway-ask-goal';
export const ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR =
  'data-recued-attention-gateway-ask-record-link';
/** D-423 P3c — the sign-in code a yes to the ask types, read from its email (value: the ask id). */
export const ATTENTION_GATEWAY_ASK_EMAIL_CODE_ATTR = 'data-recued-attention-gateway-ask-email-code';
/** D-410 part 5b, step 4 — a lead's ask in a case the owner holds: the line saying so, in Take over's place (value: the
 *  ask id). */
export const ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR =
  'data-recued-attention-gateway-ask-case-held';
/** D-410 slice 10 — the notice of a call held for its time: the line saying when it goes, in place of how long it has
 *  waited (value: the ask id). */
export const ATTENTION_GATEWAY_ASK_GOES_ATTR =
  'data-recued-attention-gateway-ask-goes';
/** …and what taking it over did, with the case's Chat. */
export const ATTENTION_CASE_TAKEN_ATTR =
  'data-recued-attention-case-taken';
export const ATTENTION_CHAT_PLAN_LINK_ATTR =
  'data-recued-attention-chat-plan-link';
export const ATTENTION_CHAT_PLAN_RESOLUTION_ATTR =
  'data-recued-attention-chat-plan-resolution';
export const ATTENTION_CHAT_PLAN_RESOLUTION_ANNOUNCER_ATTR =
  'data-recued-attention-chat-plan-resolution-announcer';
export const ATTENTION_CONNECTION_RECOVERY_LINK_ATTR =
  'data-recued-attention-connection-recovery-link';
export const ATTENTION_INACTIVE_PROFILE_RECOVERY_ATTR =
  'data-recued-attention-inactive-profile-recovery';
export const ATTENTION_CONNECTION_RECOVERY_REVIEW_ATTR =
  'data-recued-attention-connection-recovery-review';
export const ATTENTION_RECOVERY_EXCURSION_RETURN_ATTR =
  'data-recued-attention-recovery-excursion-return';
export const ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR =
  'data-recued-attention-recovery-excursion-return-announcer';
export const ATTENTION_RECOVERY_INTENT_CONTINUATION_ATTR =
  'data-recued-attention-recovery-intent-continuation';
export const ATTENTION_RECOVERY_INTENT_EXPIRY_HANDOFF_ATTR =
  'data-recued-attention-recovery-intent-expiry-handoff';
export const ATTENTION_RECOVERY_INTENT_SERVER_OUTCOME_ATTR =
  'data-recued-attention-recovery-intent-server-outcome';
export const ATTENTION_RECOVERY_INTENT_SERVER_STATE_ATTR =
  'data-recued-attention-recovery-intent-server-state';
export const ATTENTION_CONNECTIONS_LINK_ATTR =
  'data-recued-attention-connections-link';
export const ATTENTION_DIALOG_ATTR = 'data-recued-attention-dialog';
export const ATTENTION_CLOSE_BUTTON_ATTR =
  'data-recued-attention-close-button';

export const ATTENTION_TOPBAR_STYLES = `${ASKS_AGAIN_STYLES}
[${ATTENTION_TOPBAR_HOST_ATTR}] {
  position: static;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  min-height: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  box-sizing: border-box;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] *,
[${ATTENTION_TOPBAR_HOST_ATTR}] *::before,
[${ATTENTION_TOPBAR_HOST_ATTR}] *::after {
  box-sizing: border-box;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-anchor {
  position: relative;
  display: flex;
  align-items: center;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention {
  position: relative;
  display: inline-flex;
  width: 36px;
  height: 36px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border, #e4e4e7);
  border-radius: 8px;
  background: var(--surface, #ffffff);
  color: var(--fg-muted, #71717a);
  cursor: pointer;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--active {
  border-color: var(--accent, #0e7490);
  background: var(--accent-weak, rgba(14, 116, 144, 0.10));
  color: var(--accent, #0e7490);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--saved {
  border-color: var(--border-strong, #d4d4d8);
  background: var(--surface-sunk, #f4f6f8);
  color: var(--accent, #0e7490);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--ready {
  border-color: var(--accent, #0e7490);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--retry {
  border-color: var(--warning, #9a6700);
  color: var(--warning, #8a5a00);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--diagnosis {
  border-color: var(--warning, #9a6700);
  color: var(--warning, #8a5a00);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--decision,
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--closure {
  border-color: var(--warning, #9a6700);
  color: var(--warning, #8a5a00);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--retry .top-bar-attention-quiet-indicator {
  background: var(--warning, #9a6700);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--diagnosis .top-bar-attention-quiet-indicator {
  background: var(--warning, #9a6700);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--decision .top-bar-attention-quiet-indicator,
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--closure .top-bar-attention-quiet-indicator {
  background: var(--warning, #9a6700);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention--open {
  box-shadow: 0 0 0 3px var(--accent-weak, rgba(14, 116, 144, 0.10));
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention:focus-visible,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-close:focus-visible,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action:focus-visible,
[${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-footer a:focus-visible {
  outline: 2px solid var(--accent, #0e7490);
  outline-offset: 2px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention-glyph {
  display: inline-flex;
  width: 18px;
  height: 18px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention-glyph svg {
  display: block;
  width: 100%;
  height: 100%;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention-badge {
  display: inline-flex;
  min-width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  padding: 0 5px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  background: var(--danger, #dc2626);
  color: var(--on-danger, #ffffff);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention-badge {
  position: absolute;
  top: -5px;
  right: -5px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention-quiet-indicator {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border: 1px solid var(--surface, #ffffff);
  border-radius: 999px;
  background: var(--accent, #0e7490);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-popover-frame {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 80;
  display: flex;
  flex-direction: column;
  width: min(380px, calc(100vw - 32px));
  max-height: min(560px, calc(100vh - 80px));
  overflow: hidden;
  border: 1px solid var(--border-strong, #d4d4d8);
  border-radius: 12px;
  background: var(--surface, #ffffff);
  box-shadow: 0 16px 40px rgba(15, 23, 42, 0.18);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-header {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 16px 13px;
  border-bottom: 1px solid var(--border, #e4e4e7);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-heading {
  display: grid;
  gap: 3px;
  min-width: 0;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-title {
  margin: 0;
  color: var(--fg, #27272a);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-summary {
  margin: 0;
  color: var(--fg-muted, #71717a);
  font-size: 12px;
  line-height: 1.45;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-close {
  box-sizing: border-box;
  display: inline-flex;
  width: 36px;
  height: 36px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--fg-muted, #71717a);
  cursor: pointer;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-close:hover {
  background: var(--surface-sunk, #f4f6f8);
  color: var(--fg, #27272a);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-close svg {
  width: 16px;
  height: 16px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-body {
  display: grid;
  gap: 12px;
  min-height: 0;
  padding: 12px 12px 14px;
  overflow: auto;
  overscroll-behavior: contain;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-section {
  display: grid;
  gap: 8px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 650;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
/* ⛔ THE ACTION TRACK WAS 'auto' — i.e. max-content — AND THE LABELS ARE NOT
   OURS TO BOUND. renderGatewayAskRow emits one button per declared option, so
   a three-option ask (Approve / Allow this session / Deny) claimed 254px of a
   332px row and left the question 68px, which overflow-wrap: anywhere then
   spilled into a 407px-tall column; a fourth option left it ZERO px and 2179px
   tall. minmax(0, 1fr) let the body lose, and it lost all the way.

   So the row WRAPS rather than divides. The body claims a 200px minimum and
   the actions drop to their own line whenever they cannot sit beside it. That
   is content-driven on purpose — a longer label or an extra option re-flows by
   itself, where a rule keyed on the button COUNT would have to be revisited by
   whoever adds the next one, which is exactly what did not happen here.
   ⚠ Stacking is SHORTER, not taller: 161px against 407px, because the text
   stops being a one-word column. A single action still sits inline — that is
   the only case the side-by-side form was ever paying for. */
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  padding: 10px;
  border: 1px solid var(--border, #e4e4e7);
  border-radius: 8px;
  background: var(--surface, #ffffff);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-body {
  display: grid;
  gap: 3px;
  /* The wrap threshold: below 200px the question stops being readable, so the
     actions take their own line instead of taking the space. */
  flex: 1 1 200px;
  min-width: 0;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-title,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-meta,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-reason {
  overflow-wrap: anywhere;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-title {
  margin: 0;
  font-size: 13px;
  font-weight: 650;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-confirm {
  flex: 1 1 100%;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-meta,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-reason {
  font-size: 12px;
  color: var(--fg-muted, #71717a);
}
/* A gateway ask's body is a STRUCTURED document — one labeled line per
   argument, a shared-fields line, a numbered member list. Rendered into a
   plain span it collapsed to a single run-on paragraph: every newline and
   every list indent became one space, so the reader saw the enumerated
   actions they were approving as one undifferentiated smear. Slack and
   Telegram (plain-text wire) have always shown the structure; this row is
   where the owner actually answers, and it was the one surface that
   destroyed it. pre-wrap keeps the line breaks and the indents while
   still wrapping long values. Matches ASK_CARD_STYLES in
   @recued/ui-shared, which the #approvals queue and the Bridge panel
   already use. */
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-reason {
  white-space: pre-wrap;
}
/* D-270 — what the approval commits to, one "Label value" line each. Never
   collapsed: these are the values the decision is about, a text's whole. Long
   values wrap, so the row never widens the popover. */
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-details {
  display: grid;
  gap: 2px;
  margin: 2px 0 0;
  font-size: 12px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-detail {
  display: flex;
  gap: 6px;
  min-width: 0;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-detail dt {
  flex: none;
  max-width: 45%;
  color: var(--fg-muted, #71717a);
  overflow-wrap: anywhere;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-detail dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
  /* D-410 slice 4a, part 2 - a reply keeps its line breaks, as on the Approvals card. */
  white-space: pre-wrap;
}
/* The argument payload, collapsed. The summary carries its own line count,
   so a reader can tell a short call from a wide one without opening it. */
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-payload {
  min-width: 0;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-payload > summary {
  cursor: pointer;
  font-size: 12px;
  color: var(--fg-muted, #71717a);
  /* A 36px row elsewhere in this popover is the touch target; a disclosure
     twirl that is only as tall as its text is one a thumb misses. */
  min-height: 28px;
  display: flex;
  align-items: center;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-payload > .attention-row-reason {
  display: block;
  margin-top: 3px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-actions {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  justify-content: flex-end;
  /* Keeps the bar on the right edge on the line it wrapped onto. */
  margin-left: auto;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  border: 1px solid var(--border-strong, #d4d4d8);
  border-radius: 8px;
  padding: 0 10px;
  background: var(--surface, #ffffff);
  color: var(--fg, #27272a);
  font: inherit;
  font-size: 12px;
  line-height: 1.2;
  text-decoration: none;
  cursor: pointer;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action--link {
  color: var(--accent, #0e7490);
}
/* D-410 slice 4b - the case an AI automation's ask is in: a line of its own under the row's title, linked to the case's
   Chat, as tall as the row's actions. */
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-case {
  display: flex;
  align-items: center;
  min-height: 36px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] a.attention-row-case {
  color: var(--accent, #0e7490);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action--approve {
  border-color: var(--accent, #0e7490);
  background: var(--accent, #0e7490);
  color: var(--on-accent, #ffffff);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action--reject {
  color: var(--danger, #dc2626);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action--confirm {
  border-color: var(--danger, #dc2626);
  background: var(--danger, #dc2626);
  color: var(--on-danger, #ffffff);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action[aria-busy="true"] {
  cursor: wait;
  opacity: 0.72;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action[disabled]:not([aria-busy="true"]),
/* D-188 — an answer the owner's pause holds back looks unavailable, as it is (found live: it
   read as an active Approve beside the note saying it waits). */
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action[${ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR}] {
  cursor: not-allowed;
  opacity: 0.55;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-empty,
[${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-error {
  padding: 14px;
  border: 1px solid var(--border, #e4e4e7);
  border-radius: 8px;
  background: var(--surface-sunk, #f4f6f8);
  color: var(--fg-muted, #71717a);
  font-size: 13px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-empty {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-empty-glyph {
  display: inline-flex;
  width: 22px;
  height: 22px;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: var(--accent-weak, rgba(14, 116, 144, 0.10));
  color: var(--accent, #0e7490);
  font-size: 12px;
  font-weight: 700;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-empty-copy {
  display: grid;
  gap: 2px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-empty-title {
  color: var(--fg, #27272a);
  font-weight: 650;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-empty-detail {
  line-height: 1.45;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution {
  display: grid;
  gap: 8px;
  padding: 11px;
  border: 1px solid var(--border, #e4e4e7);
  border-left: 3px solid var(--accent, #0e7490);
  border-radius: 8px;
  background: var(--surface-sunk, #f4f6f8);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"] {
  border-left-color: var(--danger, #dc2626);
  background: var(--danger-weak, #fef2f2);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"] .attention-plan-resolution-title {
  color: var(--danger, #dc2626);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"][data-remediation="connection"] {
  border-left-color: var(--warning, #9a6700);
  background: var(--surface-sunk, #f4f6f8);
  background: color-mix(in srgb, var(--warning, #9a6700) 8%, var(--surface, #ffffff));
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"][data-remediation="connection"] .attention-plan-resolution-title {
  color: var(--warning, #8a5a00);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"][data-remediation="review"] {
  border-left-color: var(--accent, #0e7490);
  background: var(--surface-sunk, #f4f6f8);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"][data-remediation="review"] .attention-plan-resolution-title {
  color: var(--fg, #27272a);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"][data-remediation="escalated"] {
  border-left-color: var(--warning, #9a6700);
  background: var(--surface-sunk, #f4f6f8);
  background: color-mix(in srgb, var(--warning, #9a6700) 10%, var(--surface, #ffffff));
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="failed"][data-remediation="escalated"] .attention-plan-resolution-title {
  color: var(--warning, #8a5a00);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="verification_ready"] {
  border-left-color: var(--accent, #0e7490);
  background: var(--surface-sunk, #f4f6f8);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-deferred="true"],
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff {
  border-left-color: var(--border-strong, #d4d4d8);
  background: var(--surface, #ffffff);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="retry"],
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="handoff"],
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="outcome"],
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="closure"] {
  border-left-color: var(--warning, #9a6700);
  background: color-mix(in srgb, var(--warning, #9a6700) 7%, var(--surface, #ffffff));
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="retry"] .attention-plan-resolution-title,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="handoff"] .attention-plan-resolution-title,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="outcome"] .attention-plan-resolution-title,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-expiry-handoff[data-phase="closure"] .attention-plan-resolution-title {
  color: var(--warning, #8a5a00);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="awaiting_review_outcome"],
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="verification_interrupted"],
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="verification_handoff"] {
  border-left-color: var(--warning, #9a6700);
  background: var(--surface-sunk, #f4f6f8);
  background: color-mix(in srgb, var(--warning, #9a6700) 7%, var(--surface, #ffffff));
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="awaiting_review_outcome"] .attention-plan-resolution-title,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="verification_interrupted"] .attention-plan-resolution-title,
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-recovery-intent-continuation[data-phase="verification_handoff"] .attention-plan-resolution-title {
  color: var(--warning, #8a5a00);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-copy {
  display: grid;
  gap: 3px;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-title {
  color: var(--fg, #27272a);
  font-size: 13px;
  font-weight: 650;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-detail {
  color: var(--fg-muted, #71717a);
  font-size: 12px;
  line-height: 1.45;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-meta {
  color: var(--fg-subtle, #8b8b94);
  font-size: 11px;
  line-height: 1.35;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
[${ATTENTION_CHAT_PLAN_RESOLUTION_ANNOUNCER_ATTR}],
[${ATTENTION_ERROR_ANNOUNCER_ATTR}],
[${ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR}] {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-error {
  color: var(--danger, #dc2626);
  background: var(--danger-weak, #fef2f2);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-footer {
  display: flex;
  flex: 0 0 auto;
  justify-content: flex-end;
  gap: 14px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-top: 1px solid var(--border, #e4e4e7);
}
[${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-footer a {
  box-sizing: border-box;
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 5px;
  color: var(--accent, #0e7490);
  font-size: 13px;
  font-weight: 650;
  text-decoration: none;
}
@media (max-width: 520px) {
  [${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-popover-frame {
    position: fixed;
    top: 64px;
    right: 12px;
    left: 12px;
    width: auto;
    max-height: calc(100dvh - 72px);
  }
  /* ⚠ ONE AXIS ONLY — do NOT reach for flex-direction: column here. The row
     stays row-direction + wrap and the body simply claims the whole line;
     switching to a column re-points flex-basis: 200px at the HEIGHT and floors
     every row at 200px (measured 270px against 163px when it was written that
     way). */
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-body {
    flex-basis: 100%;
  }
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-actions {
    flex: 1 1 100%;
    margin-left: 0;
  }
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-actions,
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    justify-content: stretch;
  }
  /* A finger's height on a phone: the bell, the close button, each row's
     actions and twirl, and the footer links. ⛔ They were 36-38px, the
     twirl 28px. */
  [${ATTENTION_TOPBAR_HOST_ATTR}] .top-bar-attention,
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-popover-close {
    width: 44px;
    height: 44px;
  }
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-action,
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-payload > summary,
  [${ATTENTION_TOPBAR_HOST_ATTR}] .webclient-attention-footer a {
    min-height: 44px;
  }
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-actions > :only-child,
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-row-actions > :first-child:nth-last-child(3),
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-actions > :only-child,
  [${ATTENTION_TOPBAR_HOST_ATTR}] .attention-plan-resolution-actions > :first-child:nth-last-child(3) {
    grid-column: 1 / -1;
  }
}
`;

export interface MountApprovalAttentionPopoverOptions {
  host: HTMLElement;
  document?: Document;
  runApprovalList: ApprovalListCaller;
  runApprovalResolve: ApprovalResolveCaller;
  runApprovalSubscribe: ApprovalSubscribeCaller;
  runPendingAsksList: AsksListCaller;
  runPendingAskSubmitAnswer: AsksSubmitAnswerCaller;
  onApprovalChanged?: ApprovalChangedSubscriber;
  subscribe?: BroadcastSubscriber['on'];
  /** Reconnect seam — fires on each transition into `connected`. Re-arms the
   *  one-shot `approval.subscribe` so a restarted server re-registers this
   *  client + any stale `liveError` clears, and refreshes the queues. */
  reconnect?: WebclientReconnectSubscriber;
  /** Bootstrap-scoped durable Chat approval inbox. The popover reads its
   * all-session snapshot plus reconciled live state. Absent → no plans shown. */
  chatPlans?: {
    list(): ReadonlyArray<PendingChatPlan>;
    latestResolution?(): PendingChatPlanResolution | null;
    state?(): PendingChatPlansStoreState;
    refresh?(): Promise<void>;
    whenLoaded?(): Promise<void>;
    recordResolution?(
      plan: PendingChatPlan,
      decision: 'approve' | 'reject',
    ): void;
    dismissResolution?(plan_id: string): void;
    subscribe(listener: () => void): () => void;
  };
  /** R20 — resolve a chat plan: approve → chat.plan.approve, reject →
   *  chat.plan.cancel (wire verb unchanged). The chat.plan_resolved broadcast
   *  then drops it from the store → the row clears. */
  runChatPlanResolve?: (args: {
    plan_id: string;
    decision: 'approve' | 'reject';
  }) => Promise<unknown>;
  /** D-410 slice 4a, part 2 — `ai_automation.case.take_over`: Take over on an AI automation's ask. Absent ⇒ none. */
  runTakeOverCase?: (args: { case_id: string }) => Promise<AiAutomationTakeOverResult>;
  /** Existing authoritative connection-list read. Its privacy-safe post-ack
   * sidecar is projected into Attention without merging backend stores. */
  runConnectionRecoveryList?: ConnectionsEnrollListCaller;
  /** The exact local server profile this shell booted against. Its id binds
   * links; its user-facing label never enters the URL. */
  connectionRecoveryProfile?: {
    id: string;
    label: string;
  };
  /** Builds the exact profile + identity Connections landing for one row. */
  connectionRecoveryHref?: (
    target: ProfileBoundPostSafeStopRecoveryTarget,
  ) => string;
  /** Identity-free sibling-tab wake-up. Every signal is followed by a fresh
   * authoritative list before the queue changes. */
  subscribeConnectionRecovery?: (listener: () => void) => () => void;
  /** Last-observed, profile-only reminders for saved servers that are not live
   * in this tab. They contain no connection identity, count, URL, or status. */
  inactiveConnectionRecoveryHints?: ReadonlyArray<
    AttentionInactiveConnectionRecoveryHint
  >;
  /** Opens Account on the exact profile without selecting it. `opened` means
   * the owner can now make the normal reviewed switch choice. */
  onReviewInactiveConnectionRecovery?: (
    profileId: string,
  ) => 'opened' | 'missing' | 'unavailable';
  /** One-shot destination-boot intent. Attention opens and keeps this context
   * until the target server returns a valid authoritative list. */
  initialConnectionRecoveryReview?: {
    serverProfileId: string;
  };
  /** Records only profile-level availability after a valid current-server
   * list. `observedAt` is captured before the request so an older in-flight
   * response cannot overwrite a newer sibling observation. */
  onConnectionRecoverySnapshot?: (snapshot: {
    serverProfileId: string;
    hasRecoveries: boolean;
    observedAt: number;
  }) => void;
  /** Retire destination-switch continuity after one valid authoritative list. */
  onConnectionRecoveryReviewSettled?: (serverProfileId: string) => void;
  /** Explicitly closing an unverified review abandons its reload continuity. */
  onConnectionRecoveryReviewDismissed?: (serverProfileId: string) => void;
  /** Neutral, durable return affordance after a recovery excursion reaches an
   * authoritative all-clear. It contains only a locally resolved profile. */
  initialRecoveryExcursionReturn?: AttentionRecoveryExcursionReturn;
  /** Opens Account on the source profile. The existing reviewed switch remains
   * the only authority that can change servers. */
  onReviewRecoveryExcursionReturn?: (
    profileId: string,
  ) => 'opened' | 'missing' | 'unavailable';
  /** Explicitly staying on the recovery server retires the saved return. */
  onDismissRecoveryExcursionReturn?: (profileId: string) => void;
  /** Quiet, same-tab continuation after automatic route focus safely expires. */
  initialRecoveryIntentContinuation?: AttentionRecoveryIntentContinuation;
  /** Starts a deliberate route-owned freshness check. `started` closes the
   * popover but keeps the item until bootstrap confirms a useful landing. */
  onResumeRecoveryIntentContinuation?: (
    continuation: AttentionRecoveryIntentContinuation,
  ) => 'started' | 'missing' | 'unavailable';
  /** Opens the broad current area without claiming the failed recheck passed. */
  onReviewRecoveryIntentContinuation?: (
    continuation: AttentionRecoveryIntentContinuation,
  ) => 'started' | 'missing' | 'unavailable';
  /** Opens Account for a connection-bound remediation while retaining the
   * exact scrubbed route and closed-list landing intent for reconnect. */
  onRemediateRecoveryIntentConnection?: (
    continuation: AttentionRecoveryIntentContinuation,
  ) => 'started' | 'missing' | 'unavailable';
  /** Opens Account for direct inspection after this tab reaches its retry
   * limit or when its last server-control receipt remains unresolved. Unlike
   * connection remediation, this never arms another retry or replays an
   * action. */
  onReviewRecoveryIntentServer?: (
    continuation: AttentionRecoveryIntentContinuation,
  ) => 'started' | 'missing' | 'unavailable';
  /** A direct review looked useful to the person. Perform exactly one fresh
   * route-owned check before restoring the saved intent. */
  onResolveRecoveryIntentReview?: (
    continuation: AttentionRecoveryIntentContinuation,
  ) => 'started' | 'missing' | 'unavailable';
  /** Close the explicit outcome handoff without discarding its saved return. */
  onKeepRecoveryIntentReviewBlocked?: (
    continuation: AttentionRecoveryIntentContinuation,
  ) => 'started' | 'missing' | 'unavailable';
  /** Close a prepared exact-area check while retaining its durable marker
   * unchanged. This never starts the check or retires the saved return. */
  onDeferRecoveryIntentVerification?: (
    continuation: AttentionRecoveryIntentContinuation,
  ) => 'started' | 'missing' | 'unavailable';
  /** Intent-free broad-area handoff after a deliberately deferred exact check
   * expires. It stays quiet, caps explicit attempts at two, then points to the
   * broad route or exact active server that owns diagnosis. */
  initialRecoveryIntentExpiryHandoff?:
    AttentionRecoveryIntentExpiryHandoff;
  onReviewRecoveryIntentExpiryHandoff?: (
    handoff: AttentionRecoveryIntentExpiryHandoff,
  ) => 'started' | 'missing' | 'unavailable';
  onDismissRecoveryIntentExpiryHandoff?: () => void;
  /** Explicit dismissal retires the privacy-safe session marker. */
  onDismissRecoveryIntentContinuation?: () => void;
  /** Deterministic relative-time/request-lineage seam. */
  now?: () => number;
}

export interface AttentionConnectionRecovery {
  kind: ConnectionKind;
  name: string;
  displayName: string;
  serverProfileId: string;
  serverProfileLabel: string;
  status: 'pending' | 'auth_failed' | 'unreachable' | 'unknown';
  acknowledgedAt: number;
}

export interface AttentionInactiveConnectionRecoveryHint {
  serverProfileId: string;
  serverProfileLabel: string;
  observedAt: number;
}

export interface AttentionRecoveryExcursionReturn {
  serverProfileId: string;
  serverProfileLabel: string;
}

export type AttentionRecoveryIntentRemediation =
  | 'retry'
  | 'connection'
  | 'review'
  | 'escalated';

export type AttentionRecoveryIntentReviewTarget = 'area' | 'server';
export type AttentionRecoveryIntentInterruption =
  | 'connection'
  | 'navigation'
  | 'ownership'
  | 'reload';

export interface AttentionRecoveryIntentContinuation {
  readonly serverProfileId: string;
  readonly serverProfileLabel: string;
  readonly landingHash: string;
  readonly areaLabel: string;
  readonly intent: 'continue' | 'choose_again';
  /** Closed-list UI state. Only an unfinished direct-review verification gets
   * a separate privacy-safe continuity marker across reloads. */
  readonly phase:
    | 'ready'
    | 'checking'
    | 'failed'
    | 'waiting_for_connection'
    | 'awaiting_review_outcome'
    | 'verification_ready'
    | 'verification_interrupted'
    | 'verification_handoff';
  /** Closed-list recovery posture derived from live shell/route state. Raw
   * errors, credentials, and route-owned detail never enter this value. */
  readonly remediation: AttentionRecoveryIntentRemediation | null;
  /** Direct-review context. An unfinished verification may persist only this
   * closed-list target in a separate marker bound to the saved return. */
  readonly reviewTarget?: AttentionRecoveryIntentReviewTarget;
  /** Closed-list cause for an unfinished post-review verification. It never
   * contains transport errors, route detail, or user-authored content. */
  readonly interruptionReason?: AttentionRecoveryIntentInterruption;
  /** Same-tab, privacy-safe result of an explicit Account server-control
   * review. Never durable and never includes the receipt's raw detail. */
  readonly serverControlOutcome?: ServerControlActionOutcome;
  /** Same-tab current-state baseline from a stable fresh heartbeat. Kept
   * separate so it cannot rewrite an old action receipt into success. */
  readonly serverCurrentState?: ServerControlCurrentStateObservation;
  /** Explicitly quiet posture for a prepared exact-area check. These bounded
   * timestamps contain no route detail or prior intent beyond this card. */
  readonly deferredAt?: number;
  readonly expiresAt?: number;
}

export interface AttentionRecoveryIntentExpiryHandoff {
  readonly serverProfileId: string;
  readonly serverProfileLabel: string;
  readonly landingHash: string;
  readonly areaLabel: string;
  readonly deferredAt: number;
  readonly expiredAt: number;
  readonly phase:
    | 'ready'
    | 'checking'
    | 'retry'
    | 'handoff'
    | 'outcome'
    | 'rechecking'
    | 'closure';
  /** Closed-list, presentation-only cause. Reload restores `interrupted`;
   * raw transport errors and route-owned detail never enter this value. */
  readonly retryReason?: 'offline' | 'unavailable' | 'interrupted';
  /** The second unsuccessful explicit attempt stops retrying and chooses one
   * broad, privacy-safe diagnosis owner. */
  readonly diagnosisTarget?: 'area' | 'server';
  /** Once the one post-diagnosis recheck is consumed, only broad orientation
   * and explicit closure remain. */
  readonly closureTarget?: 'area' | 'server';
  /** A known connection blocker disables the one-shot check without
   * consuming it. Reconnect may enable the button but never clicks it. */
  readonly checkBlocker?: 'server';
}

export interface ApprovalAttentionPopoverMount {
  getApprovals(): ReadonlyArray<ServerPendingApproval>;
  getAsks(): ReadonlyArray<ServerPendingAsk>;
  getConnectionRecoveries(): ReadonlyArray<AttentionConnectionRecovery>;
  getInactiveConnectionRecoveryHints(): ReadonlyArray<
    AttentionInactiveConnectionRecoveryHint
  >;
  isOpen(): boolean;
  /** Approval, gateway-ask, or Chat-plan decisions whose authoritative
   * outcome is not known yet. Queue reads are deliberately excluded. */
  hasInFlightWork(): boolean;
  /** Open and focus Attention from another shell surface without synthesizing
   * a click. Reuses the same freshness boundary as the bell. */
  open(): void;
  refreshApprovals(): Promise<void>;
  refreshAsks(): Promise<void>;
  refreshConnectionRecoveries(): Promise<void>;
  /** A local profile rename updates copy only; row authority and the opaque
   * profile id remain pinned to this boot. */
  setConnectionRecoveryProfileLabel(label: string): void;
  /** Replace profile-only inactive reminders after a roster/storage refresh. */
  setInactiveConnectionRecoveryHints(
    hints: ReadonlyArray<AttentionInactiveConnectionRecoveryHint>,
  ): void;
  /** Set or clear the neutral recovery-excursion return after a roster or
   * authoritative recovery refresh. */
  setRecoveryExcursionReturn(
    value: AttentionRecoveryExcursionReturn | null,
  ): void;
  getRecoveryExcursionReturn(): AttentionRecoveryExcursionReturn | null;
  setRecoveryIntentContinuation(
    value: AttentionRecoveryIntentContinuation | null,
  ): void;
  /** Successful route-owned completion closes an open dialog without moving
   * focus away from the exact destination that just took ownership. */
  completeRecoveryIntentContinuation(): void;
  getRecoveryIntentContinuation(): AttentionRecoveryIntentContinuation | null;
  setRecoveryIntentExpiryHandoff(
    value: AttentionRecoveryIntentExpiryHandoff | null,
  ): void;
  getRecoveryIntentExpiryHandoff():
    AttentionRecoveryIntentExpiryHandoff | null;
  whenLoaded(): Promise<void>;
  dispose(): void;
}

type ActionElement = {
  getAttribute(name: string): string | null;
};

/** One row in the unified attention peek, newest-first by durable server
 * proposal/create time. */
type AttentionRow =
  | { kind: 'approval'; sortAt: number; id: string; approval: ServerPendingApproval }
  | { kind: 'ask'; sortAt: number; id: string; ask: ServerPendingAsk }
  | { kind: 'plan'; sortAt: number; id: string; plan: PendingChatPlan }
  | {
      kind: 'connection_recovery';
      sortAt: number;
      id: string;
      recovery: AttentionConnectionRecovery;
    }
  | {
      kind: 'inactive_profile_recovery';
      sortAt: number;
      id: string;
      hint: AttentionInactiveConnectionRecoveryHint;
    };

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });

const actionElementFromEvent = (event: Event): ActionElement | null => {
  const target = event.target as
    | { closest?: (selector: string) => ActionElement | null }
    | null
    | undefined;
  return target?.closest?.('[data-action]') ?? null;
};

const identifierWordmarks = new Map<string, string>([
  ['api', 'API'],
  ['crm', 'CRM'],
  ['gmail', 'Gmail'],
  ['hubspot', 'HubSpot'],
  ['id', 'ID'],
  ['oauth', 'OAuth'],
  ['url', 'URL'],
]);

const humanizeIdentifier = (value: string): string => {
  const words = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s._/:\-]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
  if (words.length === 0) return 'Action';
  return words
    .map((word, index) => {
      const wordmark = identifierWordmarks.get(word);
      if (wordmark !== undefined) return wordmark;
      return index === 0
        ? `${word.charAt(0).toUpperCase()}${word.slice(1)}`
        : word;
    })
    .join(' ');
};

const approvalRiskLabel = (
  tier: ServerPendingApproval['risk_tier'],
): string => {
  switch (tier) {
    case 'write':
      return 'Changes data';
    case 'admin':
      return 'Changes access';
    case 'destructive':
      return 'Permanent change';
  }
};

const chatPlanSourceLabel = (plan: PendingChatPlan): string => {
  switch (plan.tier) {
    case 1:
      return 'Recued action';
    case 2:
      return 'Recipe';
    case 3:
      return 'Connected tool';
  }
};

const renderApprovalRow = (
  approval: ServerPendingApproval,
  resolving: ReadonlySet<string>,
  armed: ReadonlySet<string>,
): string => {
  const tier = approval.risk_tier;
  const confirmWords = riskConfirmWords(tier);
  const busy = resolving.has(approval.approval_id);
  const busyAttrs = busy
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  const busyClass = busy ? ' is-busy' : '';
  const idAttr = escapeHtml(approval.approval_id);
  const recipeAttr = escapeHtml(approval.recipe_id);
  const titleHtml = escapeHtml(approval.description);
  const actionLabel = escapeHtml(humanizeIdentifier(approval.ingredient_slug));
  const riskLabel = escapeHtml(approvalRiskLabel(tier));

  if (confirmWords !== undefined && armed.has(approval.approval_id)) {
    // Armed: caution + Cancel + a danger Confirm. R20 — the REAL
    // inline confirm that replaces the old hollow Review-then-route.
    return `
      <li class="attention-row attention-row--approval attention-row--server"
        data-attention-kind="approval"
        data-approval-id="${idAttr}"
        data-recipe-id="${recipeAttr}">
        <div class="attention-row-body">
          <h3 class="attention-row-title">${titleHtml}</h3>
          <span class="attention-row-meta">Approval &middot; ${actionLabel} &middot; ${riskLabel}</span>
        </div>
        <div class="attention-row-actions">
          <button type="button"
            class="attention-row-action${busyClass}"
            data-action="approval-disarm"
            data-approval-id="${idAttr}"
            aria-label="Cancel confirmation: ${titleHtml}"${busyAttrs}>
            Cancel
          </button>
          <button type="button"
            class="attention-row-action attention-row-action--confirm${busyClass}"
            data-action="approval-decide-server"
            data-decision="approve"
            data-approval-id="${idAttr}"
            aria-label="Confirm: ${titleHtml}"${busyAttrs}>
            Confirm
          </button>
        </div>
        <span class="attention-row-reason attention-row-confirm">${escapeHtml(confirmWords)}</span>
      </li>
    `;
  }
  if (confirmWords !== undefined) {
    // Unarmed: Reject resolves immediately; Approve ARMS (no resolve).
    return `
      <li class="attention-row attention-row--approval attention-row--server"
        data-attention-kind="approval"
        data-approval-id="${idAttr}"
        data-recipe-id="${recipeAttr}">
        <div class="attention-row-body">
          <h3 class="attention-row-title">${titleHtml}</h3>
          <span class="attention-row-meta">Approval &middot; ${actionLabel} &middot; ${riskLabel}</span>
        </div>
        <div class="attention-row-actions">
          <button type="button"
            class="attention-row-action attention-row-action--reject${busyClass}"
            data-action="approval-decide-server"
            data-decision="reject"
            data-approval-id="${idAttr}"
            aria-label="Reject: ${titleHtml}"${busyAttrs}>
            Reject
          </button>
          <button type="button"
            class="attention-row-action attention-row-action--approve${busyClass}"
            data-action="approval-arm"
            data-approval-id="${idAttr}"
            aria-label="Approve: ${titleHtml}"${busyAttrs}>
            Approve
          </button>
        </div>
      </li>
    `;
  }
  // One click is enough: Reject + Approve (immediate).
  return `
    <li class="attention-row attention-row--approval attention-row--server"
      data-attention-kind="approval"
      data-approval-id="${idAttr}"
      data-recipe-id="${recipeAttr}">
      <div class="attention-row-body">
        <h3 class="attention-row-title">${titleHtml}</h3>
        <span class="attention-row-meta">Approval &middot; ${actionLabel} &middot; ${riskLabel}</span>
      </div>
      <div class="attention-row-actions">
        <button type="button"
          class="attention-row-action attention-row-action--reject${busyClass}"
          data-action="approval-decide-server"
          data-decision="reject"
          data-approval-id="${idAttr}"
          aria-label="Reject: ${titleHtml}"${busyAttrs}>
          Reject
        </button>
        <button type="button"
          class="attention-row-action attention-row-action--approve${busyClass}"
          data-action="approval-decide-server"
          data-decision="approve"
          data-approval-id="${idAttr}"
          aria-label="Approve: ${titleHtml}"${busyAttrs}>
          Approve
        </button>
      </div>
    </li>
  `;
};

const optionModifierClass = (label: string, id?: string): string => {
  // D-423 P3c — one tap types the code; the yes to all of a sender's codes allows more, so it is the quieter one.
  if (id === BROWSER_SECRET_OFFER_OPTION) return ' attention-row-action--approve';
  if (id === BROWSER_SECRET_ALWAYS_OPTION) return '';
  if (/\b(reject|deny|no|cancel)\b/i.test(label)) {
    return ' attention-row-action--reject';
  }
  if (/\b(approve|allow|yes|confirm)\b/i.test(label)) {
    return ' attention-row-action--approve';
  }
  return '';
};

/** Split a gateway ask body into the part that asks the question and the
 *  indented payload that answers "with what?".
 *
 *  The split is STRUCTURAL, not a guess: `buildPreflightAsk` writes its
 *  prose flush-left and every argument line indented by two spaces, so the
 *  leading whitespace IS the marker — no sentence pattern to drift against
 *  the server that writes it. An ask with no indented lines (a custom ask,
 *  a peer's question) yields an empty payload and renders exactly as it
 *  always did.
 *
 *  ⚠ Order is preserved within each part and NOTHING is discarded: the
 *  closing question is flush-left, so it stays with the prose where the
 *  buttons are, which is the placement `buildPreflightAsk` composes it last
 *  to get. */
const splitGatewayAskBody = (
  fullText: string,
  rowsShown = false,
): { prose: string; payload: string; fieldCount: number } => {
  // ⛔ NOT THE TERMS OF "ALLOW THIS SESSION". The #approvals card shows them; the
  // popover leaves them out. The owner, 2026-10-19: "for the popover … maybe not
  // necessary because it takes too much attention away". Their lines start at
  // the left margin, so without this they would land in the visible prose.
  const { text } = splitSessionGrantTerms(fullText);
  const lines = text.split(/\r?\n/);
  // The ids line ("Technical: recipe …, step …, action ….") is a reference, not
  // the question: it goes behind the disclosure with the payload.
  // D-336 (spec §52) — so do a single held call's rows ("- Deal ID: Harbor Line renewal
  // (HubSpot Deal)"): the row above shows them from the server already
  // (`renderGatewayAskDetails`), and in the open they would read twice.
  const isPayload = (line: string): boolean =>
    /^\s{2,}\S/.test(line) || /^Technical: /.test(line) || /^- \S/.test(line);
  // D-410 slice 4a, part 2 — an AI automation's ask: its rows (the reply, why it asks) are shown from the server, whole,
  // so the text's clipped copies of them are left out, not listed a second time behind Details.
  const payloadLines = lines.filter(isPayload).filter((line) => !(rowsShown && /^- \S/.test(line)));
  if (payloadLines.length === 0) {
    return { prose: text, payload: '', fieldCount: 0 };
  }
  const prose = lines
    .filter((line) => !isPayload(line))
    .join('\n')
    // The payload left a blank line behind on both sides of itself.
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    prose,
    payload: payloadLines.join('\n'),
    // ⚠ Group HEADERS are not fields. `metadata:` opens a block and carries
    // no value of its own, so counting it would tell the reader there is one
    // more thing behind the disclosure than there is — and the count is the
    // only thing they have to judge a collapsed payload by.
    fieldCount: payloadLines.filter((line) => !/:\s*$/.test(line)).length,
  };
};

/** The ask body as a popover row: the question in the open, the argument
 *  payload one click away.
 *
 *  ⚠ COLLAPSED, NOT DROPPED, and the summary states HOW MANY lines are
 *  behind it — the owner ruling on approval surfaces is that the reader
 *  decides which fields matter (decisions-log 2026-07-21), so the payload
 *  has to stay reachable from the surface where they answer. This is the
 *  same shape `renderAskCard` gives the #approvals queue and the Bridge
 *  panel; the popover was the one surface still rendering the whole
 *  document inline, which on a real intake hold pushed the buttons below
 *  a dozen lines of identifiers. */
const renderGatewayAskBody = (text: string, rowsShown = false, caseNamed = false, chatLinked = false): string => {
  let shown = text;
  // D-410 slice 4b — the row names the case on a line of its own, linked: the text's sentence would say it twice.
  if (caseNamed) shown = shown.replace(/(?:^|\n\n)Its case is the chat “[^\n]+” in Recued\.(?=\n\n|$)/u, '');
  // …and an AI automation's row links the Chat its call is changed in, as its card does, so the text's sentence
  // naming that Chat is left out too.
  if (chatLinked) shown = shown.replace(/(?:^|\n\n)To change it first, open the chat “[^\n]+” in Recued\.(?=\n\n|$)/u, '');
  const { prose, payload, fieldCount } = splitGatewayAskBody(shown, rowsShown);
  const proseHtml =
    prose === ''
      ? ''
      : `<span class="attention-row-reason">${escapeHtml(prose)}</span>`;
  if (payload === '') return proseHtml;
  return `${proseHtml}
        <details class="attention-row-payload">
          <summary>Details (${fieldCount})</summary>
          <span class="attention-row-reason">${escapeHtml(payload)}</span>
        </details>`;
};

/** D-270 — the resolved "what will happen" rows, as the Approvals card shows
 *  them. ⛔ The tray is where the bell takes the owner, and it rendered only the
 *  prose: a held unlock read "wants to run …lock.unlock (step unlock)" with no
 *  door named, while the card one click away said "Device lock.kitchen_door".
 *  Values are display text resolved server-side — never re-derived here. Absent
 *  or empty ⇒ nothing, exactly as before (all-or-nothing, like the card). */
const renderGatewayAskDetails = (ask: ServerPendingAsk): string => {
  // 2026-12-24 — a value no person can read (`detail`) is on that card alone, under "The technical bits".
  const shown = (ask.details ?? []).filter((row) => row.detail !== true);
  // What an approval covers is shown on its own card, once the owner asks there.
  const hidden = !approvalHides(ask) ? '' : `
        <a class="attention-row-case" href="${escapeHtml(serializeShellRoute('approvals', ask.ask_id))}" data-action="open-approvals"
          ${ATTENTION_GATEWAY_ASK_HIDDEN_ATTR}="${escapeHtml(ask.ask_id)}">See what is hidden</a>`;
  if (shown.length === 0) return hidden;
  const rows = shown.map((row) => `
          <div class="attention-row-detail">
            <dt>${escapeHtml(askDetailLabel(row.label))}</dt>
            <dd>${escapeHtml(row.value)}</dd>
          </div>`).join('');
  return `
        <dl class="attention-row-details" ${ATTENTION_GATEWAY_ASK_DETAILS_ATTR}>${rows}
        </dl>${hidden}`;
};

/** D-410 slice 4a, part 2 — why an AI automation's call asks, collapsed as the payload is: the tray is the compact
 *  surface, and the Approvals card shows them in the open. 2026-12-24 — never how the grid decided it (`detail`), which
 *  that card keeps under "The technical bits". */
const renderGatewayAskWhy = (ask: ServerPendingAsk): string => {
  const why = (ask.ai_automation?.why ?? []).filter((row) => row.detail !== true);
  if (why.length === 0) return '';
  const rows = why.map((row) => `
            <div class="attention-row-detail">
              <dt>${escapeHtml(askDetailLabel(row.label))}</dt>
              <dd>${escapeHtml(row.value)}</dd>
            </div>`).join('');
  return `
        <details class="attention-row-payload" ${ATTENTION_GATEWAY_ASK_WHY_ATTR}="${escapeHtml(ask.ask_id)}">
          <summary>Why it asks (${String(why.length)})</summary>
          <dl class="attention-row-details">${rows}
          </dl>
        </details>`;
};

const renderGatewayAskRow = (
  ask: ServerPendingAsk,
  resolving: ReadonlySet<string>,
  now: number,
  canTakeOver = false,
  armedOptionId?: string,
): string => {
  const title = ask.title?.trim() || 'Gateway ask';
  // ⛔ This tag said "Connected action" on EVERY ask — a booking held on
  // Recued's own data included (live drive, 2026-10-07), and a question from
  // another server too. How long it has waited is true of all of them, and it
  // is how the Approvals card says it (`formatAskAge`).
  const age = formatAskAge(ask.created_at, now);
  const waited = age === '' ? 'Waiting' : age === 'just now' ? 'Raised just now' : `Waiting ${age}`;
  // D-410 slice 10 — the notice of a call held for its time waits for its time, not for an answer: it says when it goes.
  const notice = ask.ai_automation?.notify_first;
  const metaHtml = notice !== undefined
    ? escapeHtml(notifyFirstGoesLine(notice.goes_at, now))
    : ask.owner_review ? `${escapeHtml(waited)} &middot; Review before deciding`
      : `${escapeHtml(waited)} &middot; Answer to continue`;
  const showBody = ask.title !== undefined && ask.title.trim() !== '';
  const busy = resolving.has(ask.ask_id);
  // D-188 — an approval the owner's pause holds back: only its declining answers work until
  // Resume, so the rest stay visible but unavailable, and the row says why.
  const pausedAllowed = ask.paused !== undefined ? new Set(ask.paused.allowed_options) : undefined;
  // 2026-12-26 — the answer clicked once that asks for a second click (`askConfirmWords`, one rule for every surface).
  const armedOption = ask.options.find((option) => option.id === armedOptionId);
  const confirmWords = armedOption === undefined ? undefined : askConfirmWords(ask, armedOption);
  const confirmId = `recued-attention-gateway-ask-confirm-${escapeHtml(ask.ask_id)}`;
  const optionButtons = ask.owner_review ? `
        <a class="attention-row-action attention-row-action--link" data-action="open-chat-plan"
          href="${escapeHtml(preapprovalHref(ask.owner_review.proposal_id))}">Read and decide</a>` : ask.options
    .map((option) => {
      const armed = confirmWords !== undefined && option === armedOption;
      const own = option.label.trim() || option.id;
      const label = armed ? askConfirmLabel(own) : own;
      const asksAgain = askConfirmWords(ask, option) === undefined ? '' : ` ${ASKS_AGAIN_ATTR}="${escapeHtml(askConfirmLabel(own))}"`;
      const held = pausedAllowed !== undefined && !pausedAllowed.has(option.id);
      const busyAttrs = busy
        ? ' aria-disabled="true" aria-busy="true"'
        : held
          ? ` aria-disabled="true" ${ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR}=""`
          : '';
      const busyClass = busy ? ' is-busy' : '';
      return `
        <button type="button"
          class="attention-row-action${armed ? ' attention-row-action--confirm' : optionModifierClass(own, option.id)}${busyClass}"
          data-action="gateway-ask-answer"
          data-ask-id="${escapeHtml(ask.ask_id)}"
          data-option-id="${escapeHtml(option.id)}"${asksAgain}
          aria-label="${escapeHtml(`${label}: ${title}`)}"${armed ? ` aria-describedby="${confirmId}"` : ''}${busyAttrs}>
          ${escapeHtml(label)}
        </button>
      `;
    })
    .join('');
  const pausedNote = ask.paused === undefined ? '' : `
        <p class="attention-row-meta" role="status"
          ${ATTENTION_GATEWAY_ASK_PAUSED_ATTR}="${escapeHtml(ask.ask_id)}">${escapeHtml(ask.paused.message)}</p>`;
  // Under the buttons: above them it would push them down, and another answer would stand under the pointer.
  const confirmNote = confirmWords === undefined ? '' : `
        <span class="attention-row-reason attention-row-confirm" id="${confirmId}"
          ${ATTENTION_GATEWAY_ASK_CONFIRM_ATTR}="${escapeHtml(ask.ask_id)}">${escapeHtml(confirmWords)}</span>`;
  // D-336 slice N — a held chat write links to its card in Chat, where it can be changed
  // before the yes: this row stays read-only (D-270). It closes the tray as the chat plan's
  // "Review in Chat" does (`open-chat-plan`).
  const { chatHref, chatChangeable } = heldAskChatLink(ask);
  const chatLabel = chatChangeable === true ? 'Change it in Chat' : 'Review in Chat';
  const chatLink = chatHref === undefined ? '' : `
        <a class="attention-row-action attention-row-action--link"
          href="${escapeHtml(chatHref)}"
          data-action="open-chat-plan"
          aria-label="${escapeHtml(`${chatLabel}: ${title}`)}"
          ${ATTENTION_GATEWAY_ASK_CHAT_LINK_ATTR}="${escapeHtml(ask.ask_id)}">
          ${chatLabel}
        </a>`;
  // D-410 slice 4a, part 2 — Take over (ruling 15): the owner answers the case themselves. Not an answer: it withdraws
  // every ask in the case, and keeps a reply among them in its Chat as a draft. A case already theirs withdraws them.
  // D-410 part 5b, step 4 — but never a lead's ask, which waits for its own answer: in a case the owner holds it offers
  // none, and says the case is theirs, which its text may not (it says how the case stood when it was raised).
  const leadHeld = ask.ai_automation?.lead === true && ask.ai_automation.handed_over === true;
  // D-410 part 5d, step 4a — nor an order's ask, which holds no call: Not this one hands the case over.
  const automation = canTakeOver && !leadHeld && ask.ai_automation?.order !== true ? ask.ai_automation : undefined;
  const takeOverLabel = automation?.handed_over === true ? 'Withdraw it' : 'Take over';
  const takeOverWords = leadHeld ? `
        <span class="attention-row-meta" ${ATTENTION_GATEWAY_ASK_CASE_HELD_ATTR}="${escapeHtml(ask.ask_id)}">${escapeHtml(AI_AUTOMATION_LEAD_CASE_HELD_WORDS)}</span>`
    : automation === undefined ? '' : `
        <span class="attention-row-meta">${automation.handed_over === true
          ? 'The case is yours already. Withdrawn, a reply stays in its Chat as a draft.'
          : automation.lead === true
            ? 'Take over to answer the case yourself: its other asks are withdrawn, and a reply stays in its Chat as a draft. This ask stays until you answer it.'
            : notice !== undefined
              ? 'Take over to answer the case yourself: it does not go, its other asks are withdrawn, and a reply stays in its Chat as a draft.'
              : 'Take over to answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.'}</span>`;
  // D-410 slice 4b (§17.1) — the case it is in, by its Chat's name, linked to that Chat; and the record its call acts on,
  // on its page in Data (a reply's email). Both close the tray, as the Chat's link does.
  const { caseHref, recordHref } = aiAutomationAskLinks(ask);
  const caseTitle = ask.ai_automation?.case_title?.replace(/\s+/gu, ' ').trim() ?? '';
  const caseLine = caseTitle === '' ? '' : caseHref === undefined ? `
        <span class="attention-row-case" ${ATTENTION_GATEWAY_ASK_CASE_ATTR}="${escapeHtml(ask.ask_id)}">Its case: “${escapeHtml(caseTitle)}”</span>` : `
        <a class="attention-row-case" href="${escapeHtml(caseHref)}" data-action="open-chat-plan"
          ${ATTENTION_GATEWAY_ASK_CASE_ATTR}="${escapeHtml(ask.ask_id)}">Its case: “${escapeHtml(caseTitle)}”</a>`;
  // D-419 §5.11 — the goals it serves, each linked to its page.
  const goalLines = (ask.goals ?? []).map((goal) => `
        <a class="attention-row-case" href="${escapeHtml(goalHref(goal.goal_id))}" data-action="open-chat-plan"
          ${ATTENTION_GATEWAY_ASK_GOAL_ATTR}="${escapeHtml(goal.goal_id)}">For your goal “${escapeHtml(goal.words)}”</a>`).join('');
  // D-410 part 5d, step 4a — a send's ask on an order links the document it would send, read before it goes.
  const recordIsFile = ask.ai_automation?.record?.kind === 'file';
  const recordLink = recordHref === undefined ? '' : `
        <a class="attention-row-action attention-row-action--link"
          href="${escapeHtml(recordHref)}"
          data-action="open-ask-record"
          aria-label="${escapeHtml(`${recordIsFile ? 'Read the document it would send' : 'Open the email it answers'}: ${title}`)}"
          ${ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR}="${escapeHtml(ask.ask_id)}">
          ${recordIsFile ? 'Read the document' : 'Open the email'}
        </a>`;
  // D-423 P3b — the email a typed number came in, which the row's text names.
  const emails = [...new Set((ask.typed_from?.sources ?? []).flatMap(({ email }) =>
    (email === undefined ? [] : [askEmailLinks(ask).emailHref!(email)])))];
  const emailLinks = emails.map((href, i) => {
    const label = emails.length === 1 ? 'Open the email' : `Open email ${String(i + 1)}`;
    return `
        <a class="attention-row-action attention-row-action--link"
          href="${escapeHtml(href)}"
          data-action="open-ask-record"
          aria-label="${escapeHtml(`${label}: ${title}`)}"
          ${ATTENTION_GATEWAY_ASK_RECORD_LINK_ATTR}="${escapeHtml(ask.ask_id)}">
          ${label}
        </a>`;
  }).join('');
  // D-423 P3c — the sign-in code a yes types, which no text of the ask holds.
  const emailCode = ask.email_code === undefined ? '' : `
        <span class="attention-row-meta">The code: <strong ${ATTENTION_GATEWAY_ASK_EMAIL_CODE_ATTR}="${escapeHtml(ask.ask_id)}">${escapeHtml(ask.email_code)}</strong></span>`;
  const takeOver = automation === undefined ? '' : `
        <button type="button"
          class="attention-row-action${busy ? ' is-busy' : ''}"
          data-action="gateway-ask-take-over"
          data-ask-id="${escapeHtml(ask.ask_id)}"
          ${ATTENTION_GATEWAY_ASK_TAKE_OVER_ATTR}="${escapeHtml(ask.ask_id)}"
          aria-label="${escapeHtml(`${takeOverLabel}: ${title}`)}"${busy ? ' aria-disabled="true" aria-busy="true"' : ''}>
          ${takeOverLabel}
        </button>`;
  // D-402 ruling 19 — the question before a run, in its card's order: what it will do, what that sends or changes, what
  // each answer means.
  const around = showBody && ask.ai_automation === undefined ? askWordsAroundRows(ask) : null;
  const words = (text: string): string => (text === '' ? '' : `<span class="attention-row-reason">${escapeHtml(text)}</span>`);
  // R20 — asks resolve INLINE via their options; the old per-row "Review"
  // route to #approvals is dropped (the footer "See all" still opens the full
  // queue).
  return `
    <li class="attention-row attention-row--gateway-ask"
      data-attention-kind="gateway-ask"
      ${ATTENTION_GATEWAY_ASK_ROW_ATTR}="${escapeHtml(ask.ask_id)}">
      <div class="attention-row-body">
        <h3 class="attention-row-title">${escapeHtml(title)}</h3>
        <span class="attention-row-meta"${notice !== undefined ? ` ${ATTENTION_GATEWAY_ASK_GOES_ATTR}="${escapeHtml(ask.ask_id)}"` : ''}>${metaHtml}</span>${goalLines}${caseLine}
        ${around !== null ? `${words(around.before)}${renderGatewayAskDetails(ask)}${words(around.folded)}${words(around.after)}`
      : `${renderGatewayAskDetails(ask)}${renderGatewayAskWhy(ask)}
        ${showBody ? renderGatewayAskBody(ask.text, ask.ai_automation !== undefined, caseLine !== '',
        ask.ai_automation !== undefined && chatHref !== undefined) : ''}`}${emailCode}${pausedNote}${takeOverWords}
      </div>
      <div class="attention-row-actions">${chatLink}${recordLink}${emailLinks}${takeOver}
        ${optionButtons}
      </div>${confirmNote}
    </li>
  `;
};

const renderChatPlanRow = (
  plan: PendingChatPlan,
  resolving: ReadonlySet<string>,
): string => {
  const busy = resolving.has(plan.plan_id);
  const freshReview = plan.retry_of_plan_id !== undefined;
  const payloadAvailable = plan.payload_available !== false;
  const busyAttrs = busy
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  const approveAttrs =
    busyAttrs
    || (
      payloadAvailable
        ? ''
        : ' disabled title="Recued needs the exact details before you can say yes."'
    );
  const busyClass = busy ? ' is-busy' : '';
  const idAttr = escapeHtml(plan.plan_id);
  const chatHref = escapeHtml(pendingChatPlanHref(plan));
  const actionName = humanizeIdentifier(plan.tool);
  const actionLabel = escapeHtml(actionName);
  const sourceLabel = escapeHtml(chatPlanSourceLabel(plan));
  const retryAttr = freshReview
    ? ` data-retry-of-plan-id="${escapeHtml(plan.retry_of_plan_id!)}"`
    : '';
  const reason = !payloadAvailable
    ? 'Recued cannot get the details back. You can safely say no to this, but you cannot say yes.'
    : freshReview
      ? 'Your earlier yes was used up. Look at this again before you say yes.'
      : '';
  return `
    <li class="attention-row attention-row--chat-plan"
      data-attention-kind="chat-plan"
      data-plan-id="${idAttr}"${retryAttr}>
      <div class="attention-row-body">
        <h3 class="attention-row-title">${freshReview ? 'Review again: ' : 'Run '}${actionLabel}</h3>
        <span class="attention-row-meta">${freshReview ? 'A new yes' : 'Chat approval'} &middot; ${sourceLabel}</span>
        ${reason === '' ? '' : `<span class="attention-row-reason">${escapeHtml(reason)}</span>`}
      </div>
      <div class="attention-row-actions">
        <a class="attention-row-action attention-row-action--link"
          href="${chatHref}"
          data-action="open-chat-plan"
          data-plan-id="${idAttr}"
          aria-label="${escapeHtml(`Review ${actionName} in Chat`)}"
          ${ATTENTION_CHAT_PLAN_LINK_ATTR}>
          Review in Chat
        </a>
        <button type="button"
          class="attention-row-action attention-row-action--reject${busyClass}"
          data-action="chat-plan-decide"
          data-decision="reject"
          data-plan-id="${idAttr}"${busyAttrs}
          aria-label="${escapeHtml(`Reject: ${actionName}`)}">
          Reject
        </button>
        <button type="button"
          class="attention-row-action attention-row-action--approve${busyClass}"
          data-action="chat-plan-decide"
          data-decision="approve"
          data-plan-id="${idAttr}"${approveAttrs}
          aria-label="${escapeHtml(`Approve: ${actionName}`)}">
          Approve
        </button>
      </div>
    </li>
  `;
};

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Validate the whole sidecar against the rows in the same authoritative list.
 * A stale or malformed entry cannot become an Attention target. */
const projectConnectionRecoveries = (
  response: Awaited<ReturnType<ConnectionsEnrollListCaller>>,
  profile: { id: string; label: string },
): ReadonlyArray<AttentionConnectionRecovery> | null => {
  const raw = response.credential_post_safe_stop_verifications;
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > response.connections.length) {
    return null;
  }
  const connectionByKey = new Map(
    response.connections.map((connection) => [
      `${connection.kind}/${connection.name}`,
      connection,
    ]),
  );
  const seen = new Set<string>();
  const projected: AttentionConnectionRecovery[] = [];
  for (const candidate of raw as ReadonlyArray<unknown>) {
    if (!isRecordValue(candidate)) return null;
    const kind = candidate.kind;
    const name = candidate.name;
    const status = candidate.status;
    const acknowledgedAt = candidate.acknowledged_at;
    if (
      (kind !== 'api' && kind !== 'mcp' && kind !== 'notification')
      || typeof name !== 'string'
      || !CONNECTION_NAME_REGEX.test(name)
      || (
        status !== 'pending'
        && status !== 'auth_failed'
        && status !== 'unreachable'
        && status !== 'unknown'
      )
      || typeof acknowledgedAt !== 'number'
      || !Number.isSafeInteger(acknowledgedAt)
      || acknowledgedAt < 0
    ) return null;
    const key = `${kind}/${name}`;
    const connection = connectionByKey.get(key) as ConnectionView | undefined;
    if (connection === undefined || seen.has(key)) return null;
    seen.add(key);
    if (status === 'pending') {
      if (
        candidate.checked_at !== undefined
        || candidate.connection_updated_at !== undefined
        || candidate.credential_correction !== undefined
      ) return null;
    } else {
      const checkedAt = candidate.checked_at;
      const connectionUpdatedAt = candidate.connection_updated_at;
      if (
        typeof checkedAt !== 'number'
        || !Number.isSafeInteger(checkedAt)
        || checkedAt < 0
        || typeof connectionUpdatedAt !== 'number'
        || !Number.isSafeInteger(connectionUpdatedAt)
        || connectionUpdatedAt < 0
        || connection.updated_at !== connectionUpdatedAt
        || (
          status !== 'auth_failed'
          && candidate.credential_correction !== undefined
        )
      ) return null;
      if (candidate.credential_correction !== undefined) {
        const rawCorrection = candidate.credential_correction;
        if (!isRecordValue(rawCorrection)) return null;
        const authType = CONNECTION_AUTH_TYPES.find((value) =>
          value === rawCorrection.auth_type);
        if (authType === undefined || !Array.isArray(rawCorrection.field_keys)) {
          return null;
        }
        const expected = connectionCredentialRejectionCorrection(authType);
        if (
          expected === null
          || rawCorrection.field_keys.length !== expected.field_keys.length
          || rawCorrection.field_keys.some((field, index) =>
            field !== expected.field_keys[index])
        ) return null;
      }
    }
    const displayName = typeof connection.display_name === 'string'
      && connection.display_name.trim() !== ''
      ? connection.display_name.trim()
      : name;
    projected.push({
      kind,
      name,
      displayName,
      serverProfileId: profile.id,
      serverProfileLabel: profile.label,
      status,
      acknowledgedAt,
    });
  }
  return projected;
};

const renderConnectionRecoveryRow = (
  recovery: AttentionConnectionRecovery,
  href: string,
): string => {
  const identity = `${recovery.kind}/${recovery.name}`;
  const copy = recovery.status === 'auth_failed'
    ? {
        title: `${recovery.displayName} still needs signing in`,
        meta: 'Fixing a connection · The saved key was refused',
        reason: 'Recued checked again, and it was still refused. Look at the key you have saved.',
        action: 'Look at the key',
      }
    : recovery.status === 'unreachable'
      ? {
          title: `Finish recovery for ${recovery.displayName}`,
          meta: 'Fixing a connection · Recued could not reach them',
          reason: 'Recued could not reach them. That does not mean your saved key is wrong.',
          action: 'Try check again',
        }
      : recovery.status === 'unknown'
        ? {
            title: `Finish recovery for ${recovery.displayName}`,
            meta: 'Fixing a connection · The check did not finish',
            reason: 'Your server could not finish checking. Reconnect, then try again.',
            action: 'Try check again',
          }
        : {
            title: `Finish recovery for ${recovery.displayName}`,
            meta: 'Fixing a connection · Needs a check',
            reason: 'That is sorted now. Check the key you have saved.',
            action: 'Check connection',
          };
  return `
    <li class="attention-row attention-row--connection-recovery"
      data-attention-kind="connection-recovery"
      data-connection-kind="${escapeHtml(recovery.kind)}"
      data-connection-name="${escapeHtml(recovery.name)}">
      <div class="attention-row-body">
        <h3 class="attention-row-title">${escapeHtml(copy.title)}</h3>
        <span class="attention-row-meta">${escapeHtml(`${copy.meta} · Server profile: ${recovery.serverProfileLabel} · ${identity}`)}</span>
        <span class="attention-row-reason">${escapeHtml(copy.reason)}</span>
      </div>
      <div class="attention-row-actions">
        <a class="attention-row-action attention-row-action--link"
          href="${escapeHtml(href)}"
          data-action="open-connection-recovery"
          data-connection-kind="${escapeHtml(recovery.kind)}"
          data-connection-name="${escapeHtml(recovery.name)}"
          aria-label="${escapeHtml(`${copy.action} on ${recovery.serverProfileLabel}: ${identity}`)}"
          ${ATTENTION_CONNECTION_RECOVERY_LINK_ATTR}>
          ${escapeHtml(copy.action)}
        </a>
      </div>
    </li>
  `;
};

const formatInactiveRecoveryObservation = (
  observedAt: number,
  now: number,
): string => {
  const elapsed = Math.max(0, now - observedAt);
  if (elapsed < 60_000) return 'Last checked while in use, just now';
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 60) {
    return `Last checked while in use, ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `Last checked while in use, ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  const days = Math.floor(hours / 24);
  return `Last checked while in use, ${days} ${days === 1 ? 'day' : 'days'} ago`;
};

const renderInactiveConnectionRecoveryRow = (
  hint: AttentionInactiveConnectionRecoveryHint,
  now: number,
): string => `
  <li class="attention-row attention-row--inactive-profile-recovery"
    data-attention-kind="inactive-profile-recovery"
    data-server-profile-id="${escapeHtml(hint.serverProfileId)}"
    ${ATTENTION_INACTIVE_PROFILE_RECOVERY_ATTR}>
    <div class="attention-row-body">
      <h3 class="attention-row-title">${escapeHtml(`${hint.serverProfileLabel} may still have a connection to fix`)}</h3>
      <span class="attention-row-meta">${escapeHtml(`A server you are not using · ${formatInactiveRecoveryObservation(hint.observedAt, now)}`)}</span>
      <span class="attention-row-reason">This is a last-observed reminder, not a live result. Open Account to review the profile switch. After it succeeds, Recued will recheck before revealing connection details or actions.</span>
    </div>
    <div class="attention-row-actions">
      <button type="button"
        class="attention-row-action attention-row-action--link"
        data-action="review-inactive-connection-recovery"
        data-server-profile-id="${escapeHtml(hint.serverProfileId)}"
        aria-label="${escapeHtml(`Switch servers to check the connections on ${hint.serverProfileLabel}`)}">
        Review switch
      </button>
    </div>
  </li>
`;

type ConnectionRecoveryReviewPresentation =
  | { phase: 'checking'; serverProfileId: string; serverProfileLabel: string }
  | { phase: 'retryable'; serverProfileId: string; serverProfileLabel: string }
  | {
      phase: 'verified';
      serverProfileId: string;
      serverProfileLabel: string;
      recoveryCount: number;
    };

const renderConnectionRecoveryReview = (
  review: ConnectionRecoveryReviewPresentation,
): string => {
  const title = review.phase === 'checking'
    ? `Checking ${review.serverProfileLabel} now`
    : review.phase === 'retryable'
      ? `Couldn’t confirm ${review.serverProfileLabel} yet`
      : review.recoveryCount === 0
        ? `${review.serverProfileLabel} is clear`
        : review.recoveryCount === 1
          ? `A new check found 1 connection to fix`
          : `A fresh check found ${review.recoveryCount} connections to fix`;
  const detail = review.phase === 'checking'
    ? 'Recued is asking your server now. It is not trusting the old reminder.'
    : review.phase === 'retryable'
      ? 'Your server did not send back a proper list. Reconnect, or try again here. Recued showed you nothing out of date.'
      : review.recoveryCount === 0
        ? 'A new check found nothing left to fix. The old reminder is gone.'
        : 'These came from your server’s own up-to-date list. They replace the old reminder.';
  return `
    <div class="attention-plan-resolution attention-connection-recovery-review"
      role="status" aria-live="polite" aria-atomic="true"
      data-phase="${review.phase}"
      ${ATTENTION_CONNECTION_RECOVERY_REVIEW_ATTR}="${escapeHtml(review.serverProfileId)}">
      <div class="attention-plan-resolution-copy">
        <span class="attention-plan-resolution-title">${escapeHtml(title)}</span>
        <span class="attention-plan-resolution-detail">${escapeHtml(detail)}</span>
      </div>
      ${review.phase === 'checking'
        ? ''
        : `<div class="attention-plan-resolution-actions">
            ${review.phase === 'retryable'
              ? `<button type="button" class="attention-row-action attention-row-action--approve"
                  data-action="retry-connection-recovery-review">
                  Retry check
                </button>`
              : ''}
            <button type="button" class="attention-row-action"
              data-action="dismiss-connection-recovery-review">
              ${review.phase === 'verified' ? 'Done' : 'Dismiss'}
            </button>
          </div>`}
    </div>
  `;
};

const renderRecoveryExcursionReturn = (
  value: AttentionRecoveryExcursionReturn,
): string => `
  <div class="attention-plan-resolution attention-recovery-excursion-return"
    ${ATTENTION_RECOVERY_EXCURSION_RETURN_ATTR}="${escapeHtml(value.serverProfileId)}">
    <div class="attention-plan-resolution-copy">
      <span class="attention-plan-resolution-title">${escapeHtml(`Return to ${value.serverProfileLabel} when you’re ready`)}</span>
      <span class="attention-plan-resolution-detail">You came here to review connection recovery. The saved return goes through the normal server-switch review and restores only the safe area you left&mdash;not record details, connection identities, credentials, or drafts.</span>
    </div>
    <div class="attention-plan-resolution-actions">
      <button type="button"
        class="attention-row-action attention-row-action--approve"
        data-action="review-recovery-excursion-return"
        data-server-profile-id="${escapeHtml(value.serverProfileId)}">
        Review return
      </button>
      <button type="button"
        class="attention-row-action"
        data-action="dismiss-recovery-excursion-return"
        data-server-profile-id="${escapeHtml(value.serverProfileId)}">
        Stay here
      </button>
    </div>
  </div>
`;

const serverControlActionLabel = (
  action: ServerControlActionOutcome['action'],
): 'Pause' | 'Resume' | 'Restart' => action === 'pause'
  ? 'Pause'
  : action === 'resume'
    ? 'Resume'
    : 'Restart';

const normalizeServerControlActionOutcome = (
  value: ServerControlActionOutcome | null | undefined,
): ServerControlActionOutcome | undefined => {
  if (
    value === null
    || value === undefined
    || (
      value.action !== 'pause'
      && value.action !== 'resume'
      && value.action !== 'restart'
    )
    || (
      value.phase !== 'pending'
      && value.phase !== 'accepted'
      && value.phase !== 'confirmed'
      && value.phase !== 'reconnected'
      && value.phase !== 'superseded'
      && value.phase !== 'failed'
      && value.phase !== 'unconfirmed'
    )
    || (
      value.currentState !== undefined
      && value.currentState !== 'running'
      && value.currentState !== 'paused'
      && value.currentState !== 'restarting'
    )
    || (
      (value.phase === 'accepted' || value.phase === 'reconnected')
      && value.action !== 'restart'
    )
    || (value.phase === 'superseded' && value.action === 'restart')
  ) return undefined;
  return {
    action: value.action,
    phase: value.phase,
    ...(value.currentState === undefined
      ? {}
      : { currentState: value.currentState }),
  };
};

const serverControlOutcomePresentation = (
  value: AttentionRecoveryIntentContinuation,
): {
  readonly title: string;
  readonly detail: string;
  readonly summary: string;
  readonly announcement: string;
  readonly primaryLabel: string;
  readonly primaryAriaLabel: string;
  readonly unresolved: boolean;
} | null => {
  const outcome = value.serverControlOutcome;
  if (outcome === undefined) return null;
  const currentState = value.serverCurrentState;
  const unresolved = currentState === undefined
    && isUnresolvedServerControlActionOutcome(outcome);
  const action = serverControlActionLabel(outcome.action);
  const landingAction = value.intent === 'choose_again'
    ? 'choose again'
    : 'continue';
  const landingActionGerund = value.intent === 'choose_again'
    ? 'choosing again'
    : 'continuing';
  const title = currentState !== undefined
    ? currentState.state === 'paused'
      ? 'Your server right now: paused'
      : 'Your server right now: running'
    : outcome.phase === 'pending'
    ? `${action} was still pending`
    : outcome.phase === 'accepted'
      ? 'Restart was accepted'
      : outcome.phase === 'confirmed'
        ? `${action} completed`
        : outcome.phase === 'reconnected'
          ? 'Recued is not sure the restart finished'
          : outcome.phase === 'superseded'
            ? `The server changed after ${action}`
            : outcome.phase === 'failed'
              ? `${action} did not complete`
              : `${action} was not confirmed`;
  const outcomeSentence = outcome.phase === 'pending'
    ? `The last answer from ${value.serverProfileLabel} had not confirmed the ${action} request.`
    : outcome.phase === 'accepted'
      ? `${value.serverProfileLabel} took the restart, but did not say it had actually started again.`
      : outcome.phase === 'confirmed'
        ? outcome.action === 'restart'
          ? `${value.serverProfileLabel} restarted, and said so.`
          : `${value.serverProfileLabel} confirmed ${action}.`
        : outcome.phase === 'reconnected'
          ? `${value.serverProfileLabel} answered after taking the restart, but did not say it had actually started again.`
          : outcome.phase === 'superseded'
            ? `${action} finished, but a newer answer from ${value.serverProfileLabel} says something different is happening.`
            : outcome.phase === 'failed'
              ? `${value.serverProfileLabel} did not complete ${action}.`
              : `The last answer from ${value.serverProfileLabel} did not say enough for Recued to be sure about ${action}.`;
  const latestState = outcome.currentState === 'paused'
    ? 'work is paused'
    : outcome.currentState === 'running'
      ? 'work is running'
      : outcome.currentState === 'restarting'
        ? 'the server is restarting'
        : null;
  const stateSentence = latestState === null
    ? ''
    : ` Last known state: ${latestState}.`;
  const reconciledStateSentence = currentState === undefined
    ? null
    : `Recued got a new answer from ${value.serverProfileLabel} saying that work was ${currentState.state}.`;
  const attributionBoundary = outcome.action === 'restart'
    ? `This says how things are now. It does not prove the earlier Restart actually started the server again.`
    : `This says how things are now. It does not claim the earlier ${action} caused it.`;
  const detail = currentState !== undefined
    ? `${reconciledStateSentence} ${attributionBoundary} It does not verify ${value.areaLabel}. Check ${value.areaLabel} once against this current baseline before ${landingActionGerund}; ${action} will not replay.`
    : unresolved
      ? `${outcomeSentence}${stateSentence} Review ${value.serverProfileLabel} again to compare its current live state with this receipt or deliberately choose a corrective action. You can verify ${value.areaLabel} instead when ready; ${action} will not replay.`
      : `${outcomeSentence}${stateSentence} This answer from the server does not prove ${value.areaLabel}. Check ${value.areaLabel} once against the latest server state before ${landingActionGerund}; ${action} will not replay.`;
  return {
    title,
    detail,
    summary: currentState !== undefined
      ? `Latest review of ${value.serverProfileLabel} found execution ${currentState.state}; the historical ${action} receipt is reconciled without attribution, and ${value.areaLabel} still needs a fresh check.`
      : unresolved
      ? `${title} on ${value.serverProfileLabel}; review that exact server again or verify ${value.areaLabel} instead.`
      : `${title} on ${value.serverProfileLabel}; ${value.areaLabel} still needs a fresh check.`,
    announcement: currentState !== undefined
      ? `Latest review of ${value.serverProfileLabel} found execution ${currentState.state}. The earlier ${action} result remains historical. Run one fresh ${value.areaLabel} check before ${landingActionGerund}; ${action} will not replay.`
      : unresolved
      ? `${title} on ${value.serverProfileLabel}. Review that exact server again, or verify ${value.areaLabel} instead before ${landingActionGerund}. ${action} will not replay.`
      : `${title} on ${value.serverProfileLabel}. This answer from the server does not prove ${value.areaLabel}. Run one fresh ${value.areaLabel} check before ${landingActionGerund}; ${action} will not replay.`,
    primaryLabel: `Verify ${value.areaLabel} & ${landingAction}`,
    primaryAriaLabel: `Verify ${value.areaLabel} on ${value.serverProfileLabel}, then ${landingAction}; ${action} will not replay`,
    unresolved,
  };
};

const renderRecoveryIntentContinuation = (
  value: AttentionRecoveryIntentContinuation,
  canReview: boolean,
  canRemediateConnection: boolean,
  canReviewServer: boolean,
  now: number,
): string => {
  const waitingForConnection = value.phase === 'waiting_for_connection';
  const awaitingReviewOutcome = value.phase === 'awaiting_review_outcome';
  const verificationReady = value.phase === 'verification_ready';
  const deferredVerification = verificationReady
    && value.deferredAt !== undefined
    && value.expiresAt !== undefined;
  const verificationInterrupted = value.phase === 'verification_interrupted';
  const verificationHandoff = value.phase === 'verification_handoff';
  const landingAction = value.intent === 'choose_again'
    ? 'choose again'
    : 'continue';
  const landingActionGerund = value.intent === 'choose_again'
    ? 'choosing again'
    : 'continuing';
  const serverOutcome = serverControlOutcomePresentation(value);
  const serverOutcomeAttributes = value.serverControlOutcome === undefined
    ? ''
    : `${ATTENTION_RECOVERY_INTENT_SERVER_OUTCOME_ATTR}="${value.serverControlOutcome.phase}"
      data-server-control-action="${value.serverControlOutcome.action}"
      ${value.serverControlOutcome.currentState === undefined
        ? ''
        : `data-server-control-state="${value.serverControlOutcome.currentState}"`}`;
  const serverCurrentStateAttribute = value.serverCurrentState === undefined
    ? ''
    : `${ATTENTION_RECOVERY_INTENT_SERVER_STATE_ATTR}="${value.serverCurrentState.state}"`;
  const escalationReviewTarget = canReview && canReviewServer
    ? `${value.areaLabel} or ${value.serverProfileLabel}`
    : canReview
      ? value.areaLabel
      : canReviewServer
        ? value.serverProfileLabel
        : null;
  const reviewedTargetLabel = value.reviewTarget === 'server'
    ? value.serverProfileLabel
    : value.areaLabel;
  const canReviewInterruptedTarget = value.reviewTarget === 'server'
    ? canReviewServer
    : canReview;
  const boundedAreaReviewAvailable = value.reviewTarget === 'area' && canReview;
  const boundedReviewTarget = canReviewServer
    ? `the ${value.serverProfileLabel} connection${boundedAreaReviewAvailable
      ? ` or ${value.areaLabel}`
      : ''}`
    : boundedAreaReviewAvailable
      ? value.areaLabel
      : null;
  const title = value.phase === 'checking'
    ? `Rechecking ${value.areaLabel}…`
    : waitingForConnection
      ? `Waiting to check ${value.areaLabel}`
      : awaitingReviewOutcome
        ? serverOutcome?.title
          ?? `What happened after you looked at ${reviewedTargetLabel}?`
      : verificationReady
        ? deferredVerification
          ? `${value.areaLabel} check saved for later`
          : `Finish checking ${value.areaLabel}`
      : verificationInterrupted
        ? 'The check was cut short'
      : verificationHandoff
        ? canReviewServer
          ? value.interruptionReason === 'connection'
            ? 'Look at the connection before checking again'
            : 'The check keeps getting cut short'
          : boundedAreaReviewAvailable
              ? `Review ${value.areaLabel} before another check`
              : 'The check keeps getting cut short'
      : value.phase === 'failed'
        ? value.remediation === 'escalated'
          ? `Recued still cannot check ${value.areaLabel}`
          : value.remediation === 'connection'
          ? `Reconnect before returning to ${value.areaLabel}`
          : value.remediation === 'review'
            ? `Review ${value.areaLabel} before ${landingActionGerund}`
            : `${value.areaLabel} could not be brought up to date`
        : value.intent === 'choose_again'
          ? `Return to ${value.areaLabel} and choose again`
          : `Finish returning to ${value.areaLabel}`;
  const detail = value.phase === 'checking'
    ? `Recued is checking ${value.areaLabel} on ${value.serverProfileLabel} against what your server says now. You can close this. It stays here until the check finishes.`
    : waitingForConnection
      ? `Recued will check again when ${value.serverProfileLabel} reconnects, then bring you back to ${landingAction} in ${value.areaLabel}. No action or confirmation will replay.`
      : awaitingReviewOutcome
        ? serverOutcome?.detail
          ?? `Recued will not assume your look at it fixed anything. If it seems sorted, run one more check before going back to ${landingAction} in ${value.areaLabel}. If it is still blocked, keep this reminder for later. No action or confirmation will replay.`
      : verificationReady
        ? deferredVerification
          ? `This check is saved quietly in this tab. Before ${landingActionGerund}, run one fresh ${value.areaLabel} check on ${value.serverProfileLabel}; or leave it here until it expires. Recued kept only the broad return and closed check—not the server action, receipt, current state, credentials, or provider detail. Nothing will run or replay on its own.`
          : `The server finished looking, but the last ${value.areaLabel} check did not. To keep things private, Recued only remembered where to go back to, and that you wanted to ${landingAction}—not the server action, receipt, current state, or credentials. Check ${value.areaLabel} once on ${value.serverProfileLabel} when you are ready, or choose Keep for later. Nothing runs again.`
      : verificationInterrupted
        ? `Recued did not finish checking ${value.areaLabel} after your review of ${reviewedTargetLabel}. Your “Looks resolved” outcome and exact return are still saved. Retry verification when ${value.serverProfileLabel} is available${canReviewInterruptedTarget ? `, or review ${reviewedTargetLabel} again` : ''}. It won’t retry on its own; no action or confirmation will replay.`
      : verificationHandoff
        ? boundedReviewTarget === null
          ? `Two checks did not finish safely on ${value.serverProfileLabel}, so Recued stopped trying. There is nothing safe to open from here. Keep it for later, or stop altogether if you no longer need it. Nothing runs again.`
          : `Two checks did not finish safely on ${value.serverProfileLabel}, so Recued stopped trying. Look at ${boundedReviewTarget}, then say what happened before checking again. Recued keeps your place, and nothing runs again.`
      : value.phase === 'failed'
        ? value.remediation === 'escalated'
          ? escalationReviewTarget === null
            ? 'Two attempts did not finish safely in this tab, so Recued stopped trying. Close this to keep it for later, or stop altogether if you no longer need it. Nothing runs again.'
            : `Two attempts did not finish safely in this tab, so Recued stopped trying. Look at ${escalationReviewTarget} directly before ${landingActionGerund}. Close Attention to keep this saved return for later; no action or confirmation will replay.`
          : value.remediation === 'connection'
          ? `${value.serverProfileLabel} was not connected when Recued checked ${value.areaLabel}. Review that connection so Recued can recheck and return you to the exact place to ${landingAction}.`
          : value.remediation === 'review'
            ? `${value.areaLabel} cannot be checked quietly from here. Open it and look instead. Your work was not changed, and nothing runs again.`
            : `Recued could not check that ${value.areaLabel} is up to date. Try its own check again, or just go and look. Your work was not changed, and nothing runs again.`
        : `Recued paused this return on ${value.serverProfileLabel} so it wouldn’t interrupt you. Recheck the current view when you’re ready; the earlier confirmation won’t repeat.`;
  const reviewAction = (primary: boolean): string => canReview
    ? `<button type="button"
        class="attention-row-action${primary ? ' attention-row-action--approve' : ''}"
        data-action="review-recovery-intent-continuation"
        aria-label="${escapeHtml(`Review ${value.areaLabel} on ${value.serverProfileLabel}`)}">
        Review ${escapeHtml(value.areaLabel)}
      </button>`
    : '';
  const retryAction = (primary: boolean): string => `
    <button type="button"
      class="attention-row-action${primary ? ' attention-row-action--approve' : ''}"
      data-action="resume-recovery-intent-continuation"
      aria-label="${escapeHtml(`Try rechecking ${value.areaLabel} on ${value.serverProfileLabel}`)}">
      Try again
    </button>`;
  const connectionAction = (primary: boolean): string =>
    canRemediateConnection
      ? `<button type="button"
          class="attention-row-action${primary ? ' attention-row-action--approve' : ''}"
          data-action="remediate-recovery-intent-connection"
          aria-label="${escapeHtml(`Review the ${value.serverProfileLabel} connection before returning to ${value.areaLabel}`)}">
          Look at the connection
        </button>`
      : '';
  const serverReviewAction = (primary: boolean): string =>
    canReviewServer
      ? `<button type="button"
          class="attention-row-action${primary ? ' attention-row-action--approve' : ''}"
          data-action="review-recovery-intent-server"
          aria-label="${escapeHtml(`Review ${value.serverProfileLabel} before returning to ${value.areaLabel}`)}">
          Review server
        </button>`
      : '';
  const reviewOutcomeActions = (): string => {
    if (serverOutcome?.unresolved === true && canReviewServer) {
      const receiptAction = value.serverControlOutcome === undefined
        ? 'Server action'
        : serverControlActionLabel(value.serverControlOutcome.action);
      return `
        <button type="button"
          class="attention-row-action attention-row-action--approve"
          data-action="review-recovery-intent-server"
          aria-label="${escapeHtml(`Review the exact active-server controls for ${value.serverProfileLabel} again; ${receiptAction} will not replay`)}">
          Review server again
        </button>
        <button type="button"
          class="attention-row-action"
          data-action="resolve-recovery-intent-review"
          aria-label="${escapeHtml(`Verify ${value.areaLabel} instead on ${value.serverProfileLabel}, then ${landingAction}; ${receiptAction} will not replay`)}">
          Verify ${escapeHtml(value.areaLabel)} instead
        </button>`;
    }
    return `
      <button type="button"
        class="attention-row-action attention-row-action--approve"
        data-action="resolve-recovery-intent-review"
        aria-label="${escapeHtml(serverOutcome?.primaryAriaLabel
          ?? `Looks resolved; verify ${value.areaLabel} on ${value.serverProfileLabel}, then ${landingAction}`)}">
        ${serverOutcome === null
          ? `Looks resolved &mdash; verify &amp; ${escapeHtml(landingAction)}`
          : escapeHtml(serverOutcome.primaryLabel)}
      </button>
      <button type="button"
        class="attention-row-action"
        data-action="keep-recovery-intent-review-blocked"
        aria-label="${escapeHtml(`Still blocked; keep the saved return to ${value.areaLabel}`)}">
        Still blocked &mdash; keep reminder
      </button>`;
  };
  const interruptedVerificationActions = (): string => `
    <button type="button"
      class="attention-row-action attention-row-action--approve"
      data-action="resolve-recovery-intent-review"
      aria-label="${escapeHtml(`Retry verification of ${value.areaLabel} on ${value.serverProfileLabel}`)}">
      Retry verification
    </button>
    ${value.reviewTarget === 'server'
      ? serverReviewAction(false)
      : reviewAction(false)}`;
  const readyVerificationActions = (): string => `
    <button type="button"
      class="attention-row-action attention-row-action--approve"
      data-action="resolve-recovery-intent-review"
      aria-label="${escapeHtml(`Check ${value.areaLabel} now on ${value.serverProfileLabel}; no prior action or receipt will replay`)}">
      Check ${escapeHtml(value.areaLabel)} now
    </button>
    <button type="button"
      class="attention-row-action"
      data-action="defer-recovery-intent-verification"
      aria-label="${escapeHtml(`Keep the ${value.areaLabel} check for later on ${value.serverProfileLabel}`)}">
      Keep for later
    </button>`;
  const connectionReviewAction = (primary: boolean): string =>
    canReviewServer
      ? `<button type="button"
          class="attention-row-action${primary ? ' attention-row-action--approve' : ''}"
          data-action="review-recovery-intent-server"
          aria-label="${escapeHtml(`Review the ${value.serverProfileLabel} connection before another verification of ${value.areaLabel}`)}">
          Look at the connection
        </button>`
      : '';
  const boundedVerificationActions = (): string => {
    const connectionAction = connectionReviewAction(true);
    const areaAction = value.reviewTarget === 'area'
      ? reviewAction(connectionAction.length === 0)
      : '';
    return `${connectionAction}${areaAction}`;
  };
  const phaseActions = value.phase === 'checking'
    ? `<button type="button"
        class="attention-row-action attention-row-action--approve"
        aria-label="${escapeHtml(`Rechecking ${value.areaLabel} on ${value.serverProfileLabel}`)}"
        aria-busy="true"
        aria-disabled="true"
        disabled>
        Rechecking&hellip;
      </button>`
    : waitingForConnection
      ? `<button type="button"
          class="attention-row-action attention-row-action--approve"
          aria-label="${escapeHtml(`Waiting for ${value.serverProfileLabel} before rechecking ${value.areaLabel}`)}"
          aria-busy="true"
          aria-disabled="true"
          disabled>
          Waiting for connection&hellip;
        </button>
        ${connectionAction(false)}`
      : awaitingReviewOutcome
        ? reviewOutcomeActions()
      : verificationReady
        ? readyVerificationActions()
      : verificationInterrupted
        ? interruptedVerificationActions()
      : verificationHandoff
        ? boundedVerificationActions()
      : value.phase === 'failed'
        ? value.remediation === 'escalated'
          ? `${reviewAction(true)}${serverReviewAction(!canReview)}`
          : value.remediation === 'connection'
          ? `${connectionAction(true)}${reviewAction(!canRemediateConnection)}`
          : value.remediation === 'review'
            ? reviewAction(true)
            : `${retryAction(true)}${reviewAction(false)}`
        : `<button type="button"
            class="attention-row-action attention-row-action--approve"
            data-action="resume-recovery-intent-continuation"
            aria-label="${escapeHtml(`Recheck ${value.areaLabel} on ${value.serverProfileLabel}`)}">
            Recheck area
          </button>`;
  const deferredMeta = deferredVerification
    ? (() => {
        const ageMs = Math.max(0, now - value.deferredAt!);
        const remainingMs = Math.max(0, value.expiresAt! - now);
        const age = ageMs < 60_000
          ? 'Kept for later just now'
          : `Kept for later ${Math.max(1, Math.floor(ageMs / 60_000))} min ago`;
        const remaining = remainingMs < 60_000
          ? 'expires in under a minute'
          : `expires in ${Math.max(1, Math.ceil(remainingMs / 60_000))} min`;
        return `${age} · ${remaining}`;
      })()
    : null;
  return `
    <div class="attention-plan-resolution attention-recovery-intent-continuation"
      data-phase="${value.phase}"
      data-remediation="${value.remediation ?? 'none'}"
      ${deferredVerification ? 'data-deferred="true"' : ''}
      ${value.reviewTarget === undefined
        ? ''
        : `data-review-target="${value.reviewTarget}"`}
      ${serverOutcomeAttributes}
      ${serverCurrentStateAttribute}
      ${value.phase === 'checking' || waitingForConnection ? 'aria-busy="true"' : ''}
      ${ATTENTION_RECOVERY_INTENT_CONTINUATION_ATTR}>
      <div class="attention-plan-resolution-copy">
        <span class="attention-plan-resolution-title">${escapeHtml(title)}</span>
        <span class="attention-plan-resolution-detail">${escapeHtml(detail)}</span>
        ${deferredMeta === null
          ? ''
          : `<span class="attention-plan-resolution-meta">${escapeHtml(deferredMeta)}</span>`}
      </div>
      <div class="attention-plan-resolution-actions">
        ${phaseActions}
        <button type="button"
          class="attention-row-action"
          data-action="dismiss-recovery-intent-continuation">
          ${waitingForConnection
            ? 'Stop waiting'
            : value.remediation === 'escalated'
              ? 'Stop recovery'
              : 'Dismiss'}
        </button>
      </div>
    </div>
  `;
};

const renderRecoveryIntentExpiryHandoff = (
  value: AttentionRecoveryIntentExpiryHandoff,
  now: number,
): string => {
  const expiredMs = Math.max(0, now - value.expiredAt);
  const expiredLabel = expiredMs < 60_000
    ? 'Expired just now'
    : `Expired ${Math.max(1, Math.floor(expiredMs / 60_000))} min ago`;
  const checking = value.phase === 'checking';
  const retry = value.phase === 'retry';
  const handoff = value.phase === 'handoff';
  const outcome = value.phase === 'outcome';
  const rechecking = value.phase === 'rechecking';
  const closure = value.phase === 'closure';
  const busy = checking || rechecking;
  const waitingForServer = outcome && value.checkBlocker === 'server';
  const title = checking
    ? `Checking current ${value.areaLabel}`
    : rechecking
      ? `Checking current ${value.areaLabel} once`
      : outcome
        ? waitingForServer
          ? `Reconnect ${value.serverProfileLabel} before the fresh check`
          : `${value.areaLabel} is ready for one fresh check`
        : closure
          ? value.closureTarget === 'server'
            ? `${value.serverProfileLabel} interrupted the final check`
            : `Current ${value.areaLabel} remains unconfirmed`
          : handoff
            ? value.diagnosisTarget === 'server'
              ? `${value.serverProfileLabel} needs connection review`
              : `${value.areaLabel} needs direct review`
            : retry
              ? `${value.areaLabel} could not be brought up to date`
              : `Saved ${value.areaLabel} check expired`;
  const detail = checking
    ? `Recued is asking the current ${value.areaLabel} view for fresh information on ${value.serverProfileLabel}. The expired exact return remains removed, and no prior action or receipt will replay.`
    : rechecking
      ? `This is the single fresh current-area check you chose after reviewing ${value.serverProfileLabel}. It cannot restore the expired return or replay its prior action, and it will not become another retry.`
      : outcome
        ? waitingForServer
          ? `You finished reviewing ${value.serverProfileLabel}, but it is not connected. Reconnect first, then choose one fresh current ${value.areaLabel} check or close this review. Reconnection will not start the check, restore the expired return, or replay an action.`
          : `You finished reviewing ${value.serverProfileLabel}. Check current ${value.areaLabel} once with fresh information, or close this review now. The expired return stays discarded and no prior action or receipt will replay.`
        : closure
          ? value.closureTarget === 'server'
            ? `The one-time current-area check ended when ${value.serverProfileLabel} became unavailable. No more check will run from this reminder. Open current ${value.areaLabel} without replaying saved work, or close the review.`
            : `The one-time current-area check could not confirm fresh information. No more check will run from this reminder. Inspect current ${value.areaLabel} directly, or close the review.`
          : handoff
            ? value.diagnosisTarget === 'server'
              ? `Recued stopped after two connection-blocked checks. Review the exact active server in Account before you decide what to do. Opening it will not retry ${value.areaLabel}, restore the expired return, or replay an action.`
              : `Recued stopped after two unsuccessful checks. Open current ${value.areaLabel} to inspect its latest status or error directly. This will not restore the expired return or separately replay its saved check.`
            : retry
              ? value.retryReason === 'offline'
                ? `${value.serverProfileLabel} is offline, so Recued did not check ${value.areaLabel} again. Reconnect, then retry when you are ready. The expired exact return remains removed and nothing will run automatically.`
                : value.retryReason === 'interrupted'
                  ? `The current ${value.areaLabel} check ended before Recued could confirm fresh information on ${value.serverProfileLabel}. Retry the broad area when you are ready. The expired exact return remains removed and nothing will replay automatically.`
                  : `Recued couldn’t confirm ${value.areaLabel} is current on ${value.serverProfileLabel}. Try the current area again when you’re ready; Recued will ask it for fresh information. The expired exact return remains removed, and no prior action or receipt will replay.`
              : `The 30-minute exact return expired, so Recued discarded the prior intent and unfinished check. You can review ${value.areaLabel} as it is now on ${value.serverProfileLabel}. Nothing will run automatically, and no prior action or receipt will replay.`;
  const actionLabel = outcome
    ? waitingForServer
      ? 'Waiting for server'
      : `Check current ${value.areaLabel} once`
    : closure
      ? `Open current ${value.areaLabel}`
      : handoff
        ? value.diagnosisTarget === 'server'
          ? 'Review server connection'
          : `Open current ${value.areaLabel}`
        : retry
          ? `Retry current ${value.areaLabel}`
          : `Review current ${value.areaLabel}`;
  const actionAriaLabel = outcome
    ? waitingForServer
      ? `Waiting for ${value.serverProfileLabel} before one current ${value.areaLabel} check; reconnect will not start it`
      : `Check current ${value.areaLabel} once; the expired intent and prior action will remain removed`
    : closure
      ? `Open current ${value.areaLabel} without another recovery check or replay`
      : handoff && value.diagnosisTarget === 'server'
        ? `Review ${value.serverProfileLabel} server connection; no expired intent or prior action will replay`
        : `${actionLabel}; no expired intent or prior action will replay`;
  const dismissLabel = outcome || closure
    ? 'Close review'
    : rechecking
      ? 'Stop and close'
      : 'Dismiss';
  return `
    <div class="attention-plan-resolution attention-recovery-intent-expiry-handoff"
      ${ATTENTION_RECOVERY_INTENT_EXPIRY_HANDOFF_ATTR}
      data-expired-at="${value.expiredAt}"
      data-phase="${value.phase}"
      ${value.retryReason === undefined
        ? ''
        : `data-retry-reason="${value.retryReason}"`}
      ${value.diagnosisTarget === undefined
        ? ''
        : `data-diagnosis-target="${value.diagnosisTarget}"`}
      ${value.closureTarget === undefined
        ? ''
        : `data-closure-target="${value.closureTarget}"`}
      ${value.checkBlocker === undefined
        ? ''
        : `data-check-blocker="${value.checkBlocker}"`}
      ${busy ? 'aria-busy="true"' : ''}>
      <div class="attention-plan-resolution-copy">
        <span class="attention-plan-resolution-title">${escapeHtml(title)}</span>
        <span class="attention-plan-resolution-detail">${escapeHtml(detail)}</span>
        <span class="attention-plan-resolution-meta">${escapeHtml(expiredLabel)} · exact return removed</span>
      </div>
      <div class="attention-plan-resolution-actions">
        ${busy
          ? ''
          : `<button type="button"
            class="attention-row-action attention-row-action--approve"
            data-action="review-recovery-intent-expiry-handoff"
            ${waitingForServer ? 'disabled' : ''}
            aria-label="${escapeHtml(actionAriaLabel)}">
            ${escapeHtml(actionLabel)}
          </button>`}
        <button type="button"
          class="attention-row-action"
          data-action="dismiss-recovery-intent-expiry-handoff">
          ${dismissLabel}
        </button>
      </div>
    </div>
  `;
};

const renderUnifiedPopover = (state: {
  blockingCount: number;
  loading: boolean;
  verified: boolean;
  errorText: string | null;
  errorConnectionCaused: boolean;
  rows: ReadonlyArray<AttentionRow>;
  resolvingApprovals: ReadonlySet<string>;
  resolvingAsks: ReadonlySet<string>;
  resolvingPlans: ReadonlySet<string>;
  armedApprovals: ReadonlySet<string>;
  armedAnswers: ReadonlyMap<string, string>;
  planResolution: PendingChatPlanResolution | null;
  /** D-410 slice 4a, part 2 — Take over is offered on an AI automation's ask, and what the last one did. */
  canTakeOver: boolean;
  caseTaken: { readonly words: string; readonly chatHref?: string } | null;
  connectionRecoveryHref: (
    target: ProfileBoundPostSafeStopRecoveryTarget,
  ) => string;
  connectionRecoveryReview: ConnectionRecoveryReviewPresentation | null;
  recoveryExcursionReturn: AttentionRecoveryExcursionReturn | null;
  recoveryIntentContinuation: AttentionRecoveryIntentContinuation | null;
  recoveryIntentExpiryHandoff:
    AttentionRecoveryIntentExpiryHandoff | null;
  canReviewRecoveryIntentContinuation: boolean;
  canRemediateRecoveryIntentConnection: boolean;
  canReviewRecoveryIntentServer: boolean;
  now: number;
}): string => {
  const renderAllClear = (): string => `
    <div class="attention-empty" role="status">
      <span class="attention-empty-glyph" aria-hidden="true">&#10003;</span>
      <span class="attention-empty-copy">
        <span class="attention-empty-title">You&rsquo;re all caught up</span>
        <span class="attention-empty-detail">No items are waiting on you.</span>
      </span>
    </div>
  `;
  const renderLoading = (): string => `
    <div class="attention-empty" role="status">
      <span class="attention-empty-copy">
        <span class="attention-empty-title">Checking what needs you&hellip;</span>
        <span class="attention-empty-detail">This should only take a moment.</span>
      </span>
    </div>
  `;
  const renderUnverified = (): string => `
    <div class="attention-empty" role="status">
      <span class="attention-empty-copy">
        <span class="attention-empty-title">We couldn&rsquo;t verify the queue</span>
        <span class="attention-empty-detail">Reconnect to check for items waiting on you.</span>
      </span>
    </div>
  `;
  const renderPlanResolution = (
    resolution: PendingChatPlanResolution,
  ): string => {
    const copy = pendingChatPlanResolutionCopy(resolution);
    return `
      <div class="attention-plan-resolution"
        data-outcome="${escapeHtml(resolution.outcome)}"
        ${ATTENTION_CHAT_PLAN_RESOLUTION_ATTR}="${escapeHtml(resolution.plan_id)}">
        <div class="attention-plan-resolution-copy">
          <span class="attention-plan-resolution-title">${escapeHtml(copy.title)}</span>
          <span class="attention-plan-resolution-detail">${escapeHtml(copy.detail)}</span>
        </div>
        <div class="attention-plan-resolution-actions">
          <a class="attention-row-action attention-row-action--approve"
            href="${escapeHtml(pendingChatPlanHref(resolution))}"
            data-action="open-chat-plan"
            ${ATTENTION_CHAT_PLAN_LINK_ATTR}>
            ${escapeHtml(copy.linkLabel)}
          </a>
          <button type="button"
            class="attention-row-action"
            data-action="dismiss-chat-plan-resolution"
            data-plan-id="${escapeHtml(resolution.plan_id)}">
            Dismiss
          </button>
        </div>
      </div>
    `;
  };
  // R20 — ONE unified list (gates + asks + chat plans, newest-first); no
  // per-kind sections or empty parallel notification surface.
  const pendingBody =
    state.rows.length === 0
      ? state.connectionRecoveryReview !== null
        || state.recoveryExcursionReturn !== null
        || state.recoveryIntentContinuation !== null
        || state.recoveryIntentExpiryHandoff !== null
        ? ''
        : (
          state.loading
            ? renderLoading()
            : state.verified
              ? state.planResolution === null
                ? renderAllClear()
                : ''
              : renderUnverified()
          )
      : `
        <ul class="attention-list" role="list">
          ${state.rows
            .map((row) =>
              row.kind === 'approval'
                ? renderApprovalRow(
                    row.approval,
                    state.resolvingApprovals,
                    state.armedApprovals,
                  )
                : row.kind === 'ask'
                  ? renderGatewayAskRow(row.ask, state.resolvingAsks, state.now, state.canTakeOver,
                    state.armedAnswers.get(row.ask.ask_id))
                  : row.kind === 'plan'
                    ? renderChatPlanRow(row.plan, state.resolvingPlans)
                    : row.kind === 'connection_recovery'
                      ? renderConnectionRecoveryRow(
                          row.recovery,
                          state.connectionRecoveryHref({
                            serverProfileId: row.recovery.serverProfileId,
                            kind: row.recovery.kind,
                            name: row.recovery.name,
                          }),
                        )
                      : renderInactiveConnectionRecoveryRow(
                          row.hint,
                          state.now,
                        ),
            )
            .join('')}
        </ul>
      `;
  const recoveryIntentServerOutcome =
    state.recoveryIntentContinuation === null
      ? null
      : serverControlOutcomePresentation(state.recoveryIntentContinuation);
  const deferredRecoveryIntent =
    state.recoveryIntentContinuation?.deferredAt !== undefined
    && state.recoveryIntentContinuation.expiresAt !== undefined;
  const summary = state.connectionRecoveryReview?.phase === 'checking'
    ? `Rechecking ${state.connectionRecoveryReview.serverProfileLabel} for connection recovery.`
    : state.connectionRecoveryReview?.phase === 'retryable'
      ? `${state.connectionRecoveryReview.serverProfileLabel} still needs a fresh recovery check.`
      : state.connectionRecoveryReview?.phase === 'verified'
        ? `The fresh ${state.connectionRecoveryReview.serverProfileLabel} recovery check is complete.`
        : state.recoveryIntentExpiryHandoff !== null
            && state.blockingCount === 0
          ? state.recoveryIntentExpiryHandoff.phase === 'checking'
            ? `Checking current ${state.recoveryIntentExpiryHandoff.areaLabel}; the expired exact return remains removed.`
            : state.recoveryIntentExpiryHandoff.phase === 'rechecking'
              ? `Checking current ${state.recoveryIntentExpiryHandoff.areaLabel} once after server review.`
            : state.recoveryIntentExpiryHandoff.phase === 'outcome'
              ? state.recoveryIntentExpiryHandoff.checkBlocker === 'server'
                ? `Server review is finished; reconnect before choosing one current ${state.recoveryIntentExpiryHandoff.areaLabel} check, or close the review.`
                : `Server review is finished; choose one current ${state.recoveryIntentExpiryHandoff.areaLabel} check or close the review.`
            : state.recoveryIntentExpiryHandoff.phase === 'closure'
              ? `The one-time current ${state.recoveryIntentExpiryHandoff.areaLabel} check ended; inspect the area or close the review.`
            : state.recoveryIntentExpiryHandoff.phase === 'handoff'
              ? state.recoveryIntentExpiryHandoff.diagnosisTarget === 'server'
                ? `Current ${state.recoveryIntentExpiryHandoff.areaLabel} could not be confirmed twice; review the exact active server.`
                : `Current ${state.recoveryIntentExpiryHandoff.areaLabel} could not be confirmed twice; review the area directly.`
            : state.recoveryIntentExpiryHandoff.phase === 'retry'
              ? `Current ${state.recoveryIntentExpiryHandoff.areaLabel} could not be confirmed; retry when you are ready.`
              : `A saved ${state.recoveryIntentExpiryHandoff.areaLabel} check expired; review the current area when you are ready.`
        : deferredRecoveryIntent
            && state.recoveryIntentContinuation !== null
            && state.blockingCount === 0
          ? `A ${state.recoveryIntentContinuation.areaLabel} check is saved quietly for later; nothing will run on its own.`
        : state.recoveryExcursionReturn !== null && state.blockingCount === 1
          ? `A saved return to ${state.recoveryExcursionReturn.serverProfileLabel} is ready to review.`
          : state.recoveryIntentContinuation !== null
              && !deferredRecoveryIntent
              && state.blockingCount === 1
            ? state.recoveryIntentContinuation.phase === 'checking'
              ? `Rechecking ${state.recoveryIntentContinuation.areaLabel} on ${state.recoveryIntentContinuation.serverProfileLabel}.`
              : state.recoveryIntentContinuation.phase === 'waiting_for_connection'
                ? `Waiting for ${state.recoveryIntentContinuation.serverProfileLabel} before rechecking ${state.recoveryIntentContinuation.areaLabel}.`
              : state.recoveryIntentContinuation.phase === 'awaiting_review_outcome'
                ? recoveryIntentServerOutcome?.summary
                  ?? `Review outcome needed before returning to ${state.recoveryIntentContinuation.areaLabel}.`
              : state.recoveryIntentContinuation.phase === 'verification_ready'
                ? `One fresh ${state.recoveryIntentContinuation.areaLabel} check remains before the saved return can continue; only where to return was restored.`
              : state.recoveryIntentContinuation.phase === 'verification_interrupted'
                ? `Verification of ${state.recoveryIntentContinuation.areaLabel} was interrupted and will not retry on its own.`
              : state.recoveryIntentContinuation.phase === 'verification_handoff'
                ? state.canReviewRecoveryIntentServer
                  ? `Recued stopped retrying verification of ${state.recoveryIntentContinuation.areaLabel}; review its server connection before another check.`
                  : state.recoveryIntentContinuation.reviewTarget === 'area'
                      && state.canReviewRecoveryIntentContinuation
                    ? `Recued stopped retrying verification of ${state.recoveryIntentContinuation.areaLabel}; review that area before another check.`
                    : `Recued stopped retrying verification of ${state.recoveryIntentContinuation.areaLabel}; keep the saved return for later or stop recovery.`
              : state.recoveryIntentContinuation.phase === 'failed'
                ? state.recoveryIntentContinuation.remediation === 'escalated'
                  ? `Recued stopped retrying ${state.recoveryIntentContinuation.areaLabel} in this tab.`
                  : state.recoveryIntentContinuation.remediation === 'connection'
                  ? `${state.recoveryIntentContinuation.areaLabel} is waiting on its server connection.`
                  : state.recoveryIntentContinuation.remediation === 'review'
                    ? `${state.recoveryIntentContinuation.areaLabel} needs a current-area review.`
                    : `${state.recoveryIntentContinuation.areaLabel} could not be brought up to date; review it or try again.`
                : `A paused return to ${state.recoveryIntentContinuation.areaLabel} is saved for when you are ready.`
          : state.blockingCount > 0
            ? `${state.blockingCount} item${state.blockingCount === 1 ? ' is' : 's are'} waiting for you.`
            : state.loading
              ? 'Checking for anything that needs you.'
              : 'Nothing needs your attention right now.';
  const hasConnectionRecoveries = state.rows.some(
    (row) => row.kind === 'connection_recovery',
  );
  return `
    <div class="attention-popover"
      role="dialog"
      aria-labelledby="webclient-attention-title"
      aria-describedby="webclient-attention-summary"
      ${ATTENTION_DIALOG_ATTR}
      tabindex="-1">
      <div class="attention-popover-header">
        <div class="attention-popover-heading">
          <h2 class="attention-popover-title" id="webclient-attention-title">Attention</h2>
          <p class="attention-popover-summary" id="webclient-attention-summary">${escapeHtml(summary)}</p>
        </div>
        <button type="button"
          class="attention-popover-close"
          data-action="close-attention"
          ${ATTENTION_CLOSE_BUTTON_ATTR}
          aria-label="Close attention">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18"></path>
          </svg>
        </button>
      </div>
      <div class="attention-popover-body">
        ${
          state.errorText === null
            ? ''
            : `<div class="webclient-attention-error" ${ATTENTION_ERROR_ATTR}${state.errorConnectionCaused ? ' data-connection="true"' : ''}>${escapeHtml(state.errorText)}</div>`
        }
        ${state.connectionRecoveryReview === null
          ? ''
          : renderConnectionRecoveryReview(state.connectionRecoveryReview)}
        ${state.recoveryExcursionReturn === null
          ? ''
          : renderRecoveryExcursionReturn(state.recoveryExcursionReturn)}
        ${state.recoveryIntentContinuation === null
          ? ''
          : renderRecoveryIntentContinuation(
              state.recoveryIntentContinuation,
              state.canReviewRecoveryIntentContinuation,
              state.canRemediateRecoveryIntentConnection,
              state.canReviewRecoveryIntentServer,
              state.now,
            )}
        ${state.recoveryIntentExpiryHandoff === null
          ? ''
          : renderRecoveryIntentExpiryHandoff(
              state.recoveryIntentExpiryHandoff,
              state.now,
            )}
        ${state.planResolution === null ? '' : renderPlanResolution(state.planResolution)}
        ${state.caseTaken === null ? '' : `
      <div class="attention-plan-resolution" ${ATTENTION_CASE_TAKEN_ATTR}="">
        <div class="attention-plan-resolution-copy">
          <span class="attention-plan-resolution-detail">${escapeHtml(state.caseTaken.words)}</span>
        </div>${state.caseTaken.chatHref === undefined ? '' : `
        <div class="attention-plan-resolution-actions">
          <a class="attention-row-action attention-row-action--approve"
            href="${escapeHtml(state.caseTaken.chatHref)}"
            data-action="open-chat-plan">Open its Chat</a>
        </div>`}
      </div>`}
        ${pendingBody}
      </div>
      <div class="webclient-attention-footer">
        <a href="#approvals"
          data-action="open-approvals"
          ${ATTENTION_SEE_ALL_LINK_ATTR}>
          Open approvals <span aria-hidden="true">&rarr;</span>
        </a>
        ${hasConnectionRecoveries
          ? `<a href="#connections/others"
              data-action="open-connections"
              ${ATTENTION_CONNECTIONS_LINK_ATTR}>
              Open Connections <span aria-hidden="true">&rarr;</span>
            </a>`
          : ''}
      </div>
    </div>
  `;
};

export const mountApprovalAttentionPopover = (
  opts: MountApprovalAttentionPopoverOptions,
): ApprovalAttentionPopoverMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountApprovalAttentionPopover: no document available - pass `opts.document` for non-browser environments',
    );
  }

  if (
    doc.head.querySelector(`style[${ATTENTION_TOPBAR_STYLES_MARKER}]`) === null
  ) {
    const style = doc.createElement('style');
    style.setAttribute(ATTENTION_TOPBAR_STYLES_MARKER, '');
    style.textContent = ATTENTION_TOPBAR_STYLES;
    doc.head.appendChild(style);
  }

  const topbar = doc.createElement('div');
  topbar.setAttribute(ATTENTION_TOPBAR_HOST_ATTR, '');
  opts.host.appendChild(topbar);

  // Persistent sibling live region. The popover itself is string-rebuilt, so
  // placing role=status inside it would either miss the first announcement or
  // repeat it on every queue refresh.
  const planResolutionAnnouncer = doc.createElement('div');
  planResolutionAnnouncer.setAttribute(
    ATTENTION_CHAT_PLAN_RESOLUTION_ANNOUNCER_ATTR,
    '',
  );
  planResolutionAnnouncer.setAttribute('role', 'status');
  planResolutionAnnouncer.setAttribute('aria-live', 'polite');
  planResolutionAnnouncer.setAttribute('aria-atomic', 'true');
  opts.host.appendChild(planResolutionAnnouncer);

  // Visible errors live inside a string-rebuilt popover. Keep their polite
  // announcement in a persistent sibling so one failure is spoken once, not
  // again after each busy-state or snapshot rerender.
  const errorAnnouncer = doc.createElement('div');
  errorAnnouncer.setAttribute(ATTENTION_ERROR_ANNOUNCER_ATTR, '');
  errorAnnouncer.setAttribute('role', 'status');
  errorAnnouncer.setAttribute('aria-live', 'polite');
  errorAnnouncer.setAttribute('aria-atomic', 'true');
  opts.host.appendChild(errorAnnouncer);

  // A recovery can become clear, or a route resume can pause, while Attention
  // is already open and focused. Announce either neutral affordance from a
  // persistent sibling so the string-rebuilt dialog neither misses that
  // transition nor repeats it on every unrelated queue render.
  const recoveryReturnAnnouncer = doc.createElement('div');
  recoveryReturnAnnouncer.setAttribute(
    ATTENTION_RECOVERY_EXCURSION_RETURN_ANNOUNCER_ATTR,
    '',
  );
  recoveryReturnAnnouncer.setAttribute('role', 'status');
  recoveryReturnAnnouncer.setAttribute('aria-live', 'polite');
  recoveryReturnAnnouncer.setAttribute('aria-atomic', 'true');
  opts.host.appendChild(recoveryReturnAnnouncer);

  let disposed = false;
  let open = false;
  let ignoreOutsideClickUntilNextTask = false;
  let outsideClickEnableTimer: ReturnType<typeof globalThis.setTimeout> | null =
    null;
  let focusLeaveTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let approvalPhase: 'loading' | 'ready' | 'error' = 'loading';
  const reviewRefreshMs = 15_000;
  let lastAskRead = 0;
  let reviewTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  let askPhase: 'loading' | 'ready' | 'error' = 'loading';
  let connectionRecoveryPhase: 'loading' | 'ready' | 'error' =
    opts.runConnectionRecoveryList === undefined ? 'ready' : 'loading';
  let approvals: ReadonlyArray<ServerPendingApproval> = [];
  let asks: ReadonlyArray<ServerPendingAsk> = [];
  let connectionRecoveries: ReadonlyArray<AttentionConnectionRecovery> = [];
  let seq: number | null = null;
  let approvalPendingCountOverride: number | null = null;
  let approvalLoadGeneration = 0;
  let askLoadGeneration = 0;
  let connectionRecoveryLoadGeneration = 0;
  // Bumped per `startApprovalSubscription` so a stale in-flight subscribe can't
  // clobber the baseline a newer reconnect re-subscribe established.
  let approvalSubscribeGeneration = 0;
  let pendingApprovalLoad: Promise<void> = Promise.resolve();
  let pendingAskLoad: Promise<void> = Promise.resolve();
  let pendingConnectionRecoveryLoad: Promise<void> = Promise.resolve();
  let pendingSubscribe: Promise<void> = Promise.resolve();
  let approvalListError: SurfaceErrorEntry | null = null;
  let approvalLiveError: SurfaceErrorEntry | null = null;
  let askListError: SurfaceErrorEntry | null = null;
  let askSubmitError: SurfaceErrorEntry | null = null;
  let caseTaken: { readonly words: string; readonly chatHref?: string } | null = null;
  let connectionRecoveryListError: SurfaceErrorEntry | null = null;
  let inactiveRecoveryActionError: {
    profileId: string;
    text: string;
  } | null = null;
  let recoveryIntentActionError: string | null = null;
  const resolving = new Set<string>();
  const resolvingAsks = new Set<string>();
  // R20 — the armed flag of a gate that asks twice + chat-plan resolve in-flight, host-owned
  // so a confirm-in-progress survives a benign re-render. Safety is the explicit
  // two-step: resolving needs a deliberate Confirm (no auto-confirm) over an
  // immutable pending gate. Armed flags for gates no longer pending are pruned
  // on render (a still-pending armed gate is kept).
  const armedApprovals = new Set<string>();
  // …and each held call's answer that waits for its second click, until another answer to it, or the tray closing. One per
  // call: ended by a click in another row, its line would go, and that row's buttons move away from the pointer.
  const armedAnswers = new Map<string, string>();
  const resolvingPlans = new Set<string>();
  let planResolveError: SurfaceErrorEntry | null = null;
  let planResolveErrorPlanId: string | null = null;
  let announcedPlanResolutionKey: string | null = null;
  let announcedRecoveryReturnKey: string | null = null;
  let announcedErrorText = '';
  const unsubscribers: Array<() => void> = [];

  const planList = (): ReadonlyArray<PendingChatPlan> =>
    opts.chatPlans?.list() ?? [];
  let connectionRecoveryProfile = (() => {
    const profile = opts.connectionRecoveryProfile;
    if (
      profile === undefined
      || profile.id.trim().length === 0
      || profile.id.length > 256
    ) return null;
    const label = profile.label.trim();
    return {
      id: profile.id,
      label: label.length > 0 ? label : 'Current server',
    };
  })();
  const now = (): number => {
    const value = (opts.now ?? Date.now)();
    return Number.isSafeInteger(value) && value >= 0 ? value : Date.now();
  };
  const normalizeInactiveConnectionRecoveryHints = (
    hints: ReadonlyArray<AttentionInactiveConnectionRecoveryHint>,
  ): ReadonlyArray<AttentionInactiveConnectionRecoveryHint> => {
    if (opts.onReviewInactiveConnectionRecovery === undefined) return [];
    const byProfile = new Map<string, AttentionInactiveConnectionRecoveryHint>();
    for (const hint of hints) {
      if (
        hint.serverProfileId.trim().length === 0
        || hint.serverProfileId.length > 256
        || hint.serverProfileId === connectionRecoveryProfile?.id
        || !Number.isSafeInteger(hint.observedAt)
        || hint.observedAt < 0
      ) continue;
      const label = hint.serverProfileLabel.trim();
      const normalized = {
        serverProfileId: hint.serverProfileId,
        serverProfileLabel: label.length > 0 ? label : 'Saved server',
        observedAt: hint.observedAt,
      };
      const existing = byProfile.get(normalized.serverProfileId);
      if (existing === undefined || normalized.observedAt > existing.observedAt) {
        byProfile.set(normalized.serverProfileId, normalized);
      }
    }
    return [...byProfile.values()].sort((a, b) =>
      b.observedAt - a.observedAt
      || a.serverProfileId.localeCompare(b.serverProfileId));
  };
  let inactiveConnectionRecoveryHints =
    normalizeInactiveConnectionRecoveryHints(
      opts.inactiveConnectionRecoveryHints ?? [],
    );
  const normalizeRecoveryExcursionReturn = (
    value: AttentionRecoveryExcursionReturn | null | undefined,
  ): AttentionRecoveryExcursionReturn | null => {
    if (
      value === null
      || value === undefined
      || opts.onReviewRecoveryExcursionReturn === undefined
      || value.serverProfileId.trim().length === 0
      || value.serverProfileId.length > 256
      || value.serverProfileId === connectionRecoveryProfile?.id
    ) return null;
    const label = value.serverProfileLabel.trim();
    return {
      serverProfileId: value.serverProfileId,
      serverProfileLabel: label.length > 0 ? label : 'Previous server',
    };
  };
  let recoveryExcursionReturn = normalizeRecoveryExcursionReturn(
    opts.initialRecoveryExcursionReturn,
  );
  const normalizeRecoveryIntentContinuation = (
    value: AttentionRecoveryIntentContinuation | null | undefined,
  ): AttentionRecoveryIntentContinuation | null => {
    if (
      value === null
      || value === undefined
      || opts.onResumeRecoveryIntentContinuation === undefined
      || value.serverProfileId.trim().length === 0
      || value.serverProfileId.length > 256
      || value.landingHash.length === 0
      || value.landingHash.length > 512
      || safeServerSwitchLandingHash(value.landingHash) !== value.landingHash
      || (value.intent !== 'continue' && value.intent !== 'choose_again')
      || (
        value.phase !== 'ready'
        && value.phase !== 'checking'
        && value.phase !== 'failed'
        && value.phase !== 'waiting_for_connection'
        && value.phase !== 'awaiting_review_outcome'
        && value.phase !== 'verification_ready'
        && value.phase !== 'verification_interrupted'
        && value.phase !== 'verification_handoff'
      )
      || (
        (value.phase === 'ready' || value.phase === 'checking')
        && value.remediation !== null
      )
      || (
        value.phase === 'failed'
        && value.remediation !== 'retry'
        && value.remediation !== 'connection'
        && value.remediation !== 'review'
        && value.remediation !== 'escalated'
      )
      || (
        value.phase === 'waiting_for_connection'
        && value.remediation !== 'connection'
      )
      || (
        (value.phase === 'awaiting_review_outcome'
          || value.phase === 'verification_ready'
          || value.phase === 'verification_interrupted'
          || value.phase === 'verification_handoff')
        && (
          value.remediation !== 'escalated'
          || (value.reviewTarget !== 'area' && value.reviewTarget !== 'server')
          || (
            value.phase === 'verification_ready'
            && value.reviewTarget !== 'server'
          )
          || (
            value.phase !== 'verification_handoff'
            && opts.onResolveRecoveryIntentReview === undefined
          )
          || (
            value.phase === 'awaiting_review_outcome'
            && opts.onKeepRecoveryIntentReviewBlocked === undefined
          )
          || (
            value.phase === 'verification_ready'
            && opts.onDeferRecoveryIntentVerification === undefined
          )
        )
      )
      || (
        value.phase !== 'awaiting_review_outcome'
        && value.phase !== 'verification_ready'
        && value.phase !== 'verification_interrupted'
        && value.phase !== 'verification_handoff'
        && value.reviewTarget !== undefined
      )
      || (
        (value.phase === 'verification_interrupted'
          || value.phase === 'verification_handoff')
        && value.interruptionReason !== 'connection'
        && value.interruptionReason !== 'navigation'
        && value.interruptionReason !== 'ownership'
        && value.interruptionReason !== 'reload'
      )
      || (
        value.phase !== 'verification_interrupted'
        && value.phase !== 'verification_handoff'
        && value.interruptionReason !== undefined
      )
      || (
        (value.deferredAt === undefined) !== (value.expiresAt === undefined)
      )
      || (
        value.deferredAt !== undefined
        && (
          value.phase !== 'verification_ready'
          || !Number.isSafeInteger(value.deferredAt)
          || value.deferredAt < 0
          || !Number.isSafeInteger(value.expiresAt)
          || value.expiresAt! <= value.deferredAt
        )
      )
    ) return null;
    const profileLabel = value.serverProfileLabel.trim();
    const areaLabel = value.areaLabel.trim();
    if (profileLabel.length === 0 || areaLabel.length === 0) return null;
    const serverControlOutcome =
      value.phase === 'awaiting_review_outcome'
      && value.reviewTarget === 'server'
        ? normalizeServerControlActionOutcome(value.serverControlOutcome)
        : undefined;
    const serverCurrentState:
      ServerControlCurrentStateObservation | undefined =
      serverControlOutcome !== undefined
      && isUnresolvedServerControlActionOutcome(serverControlOutcome)
      && (
        value.serverCurrentState?.state === 'running'
        || value.serverCurrentState?.state === 'paused'
      )
        ? { state: value.serverCurrentState.state }
        : undefined;
    return {
      serverProfileId: value.serverProfileId,
      serverProfileLabel: profileLabel,
      landingHash: value.landingHash,
      areaLabel,
      intent: value.intent,
      phase: value.phase,
      remediation: value.remediation,
      ...(value.reviewTarget !== undefined
        ? { reviewTarget: value.reviewTarget }
        : {}),
      ...(value.interruptionReason !== undefined
        ? { interruptionReason: value.interruptionReason }
        : {}),
      ...(serverControlOutcome === undefined
        ? {}
        : { serverControlOutcome }),
      ...(serverCurrentState === undefined
        ? {}
        : { serverCurrentState }),
      ...(value.deferredAt === undefined
        ? {}
        : {
            deferredAt: value.deferredAt,
            expiresAt: value.expiresAt!,
          }),
    };
  };
  let recoveryIntentContinuation = normalizeRecoveryIntentContinuation(
    opts.initialRecoveryIntentContinuation,
  );
  const normalizeRecoveryIntentExpiryHandoff = (
    value: AttentionRecoveryIntentExpiryHandoff | null | undefined,
  ): AttentionRecoveryIntentExpiryHandoff | null => {
    if (
      value === null
      || value === undefined
      || opts.onReviewRecoveryIntentExpiryHandoff === undefined
      || opts.onDismissRecoveryIntentExpiryHandoff === undefined
      || value.serverProfileId.trim().length === 0
      || value.serverProfileId.length > 256
      || value.landingHash.length === 0
      || value.landingHash.length > 512
      || safeServerSwitchLandingHash(value.landingHash) !== value.landingHash
      || !Number.isSafeInteger(value.deferredAt)
      || value.deferredAt < 0
      || !Number.isSafeInteger(value.expiredAt)
      || value.expiredAt < value.deferredAt
      || (
        value.phase !== 'ready'
        && value.phase !== 'checking'
        && value.phase !== 'retry'
        && value.phase !== 'handoff'
        && value.phase !== 'outcome'
        && value.phase !== 'rechecking'
        && value.phase !== 'closure'
      )
      || (
        value.phase === 'retry'
          ? value.retryReason !== 'offline'
            && value.retryReason !== 'unavailable'
            && value.retryReason !== 'interrupted'
          : value.retryReason !== undefined
      )
      || (
        value.phase === 'handoff'
          ? value.diagnosisTarget !== 'area'
            && value.diagnosisTarget !== 'server'
          : value.diagnosisTarget !== undefined
      )
      || (
        value.phase === 'closure'
          ? value.closureTarget !== 'area'
            && value.closureTarget !== 'server'
          : value.closureTarget !== undefined
      )
      || (
        value.phase === 'outcome'
          ? value.checkBlocker !== undefined
            && value.checkBlocker !== 'server'
          : value.checkBlocker !== undefined
      )
    ) return null;
    const profileLabel = value.serverProfileLabel.trim();
    const areaLabel = value.areaLabel.trim();
    if (profileLabel.length === 0 || areaLabel.length === 0) return null;
    return {
      serverProfileId: value.serverProfileId,
      serverProfileLabel: profileLabel,
      landingHash: value.landingHash,
      areaLabel,
      deferredAt: value.deferredAt,
      expiredAt: value.expiredAt,
      phase: value.phase,
      ...(value.retryReason === undefined
        ? {}
        : { retryReason: value.retryReason }),
      ...(value.diagnosisTarget === undefined
        ? {}
        : { diagnosisTarget: value.diagnosisTarget }),
      ...(value.closureTarget === undefined
        ? {}
        : { closureTarget: value.closureTarget }),
      ...(value.checkBlocker === undefined
        ? {}
        : { checkBlocker: value.checkBlocker }),
    };
  };
  let recoveryIntentExpiryHandoff = recoveryIntentContinuation === null
    ? normalizeRecoveryIntentExpiryHandoff(
        opts.initialRecoveryIntentExpiryHandoff,
      )
    : null;
  // True only after this mounted tab starts the broad-area review. It lets an
  // async checking/retry transition announce once even after Attention closes,
  // while a cold restored retry remains deliberately quiet.
  let recoveryIntentExpiryReviewStarted = false;
  let connectionRecoveryReview: ConnectionRecoveryReviewPresentation | null =
    (() => {
      const requested = opts.initialConnectionRecoveryReview;
      if (
        requested === undefined
        || connectionRecoveryProfile === null
        || requested.serverProfileId !== connectionRecoveryProfile.id
        || opts.runConnectionRecoveryList === undefined
      ) return null;
      return {
        phase: 'checking',
        serverProfileId: connectionRecoveryProfile.id,
        serverProfileLabel: connectionRecoveryProfile.label,
      };
    })();
  let connectionRecoveryReviewSettled = false;
  if (connectionRecoveryReview !== null) open = true;
  const connectionRecoveryHref = (
    target: ProfileBoundPostSafeStopRecoveryTarget,
  ): string => opts.connectionRecoveryHref?.(target) ?? '#connections/others';

  const queryTopbar = (selector: string): HTMLElement | null => {
    const queryable = topbar as unknown as {
      querySelector?: (value: string) => HTMLElement | null;
    };
    return queryable.querySelector?.(selector) ?? null;
  };

  const focusPlanResolutionHandoff = (planId: string): void => {
    if (opts.chatPlans?.latestResolution?.()?.plan_id !== planId) return;
    const receipt = queryTopbar(
      `[${ATTENTION_CHAT_PLAN_RESOLUTION_ATTR}]`,
    );
    if (receipt?.getAttribute(ATTENTION_CHAT_PLAN_RESOLUTION_ATTR) !== planId) {
      return;
    }
    receipt
      .querySelector<HTMLElement>(`[${ATTENTION_CHAT_PLAN_LINK_ATTR}]`)
      ?.focus?.({ preventScroll: true });
  };

  const focusAttentionTrigger = (): void => {
    queryTopbar('[data-action="open-attention"]')
      ?.focus?.({ preventScroll: true });
  };

  const focusAttentionDialog = (): void => {
    queryTopbar(`[${ATTENTION_CLOSE_BUTTON_ATTR}]`)
      ?.focus?.({ preventScroll: true });
  };

  const focusAction = (
    expected: Readonly<Record<string, string>>,
  ): void => {
    const queryable = topbar as unknown as {
      querySelectorAll?: (selector: string) => Iterable<HTMLElement>;
    };
    const candidates = Array.from(
      queryable.querySelectorAll?.('[data-action]') ?? [],
    );
    const match = candidates.find((candidate) =>
      Object.entries(expected).every(
        ([attr, value]) => candidate.getAttribute(attr) === value,
      ),
    );
    if (match?.hasAttribute('disabled') === false) {
      match.focus?.({ preventScroll: true });
    }
  };

  const focusIdentityAttrs = [
    'data-action',
    'data-approval-id',
    'data-ask-id',
    'data-option-id',
    'data-plan-id',
    'data-connection-kind',
    'data-connection-name',
    'data-server-profile-id',
    'data-decision',
    'href',
  ] as const;
  type AttentionFocusIdentity = ReadonlyArray<readonly [string, string]>;

  const captureAttentionFocus = (): AttentionFocusIdentity | null => {
    const activeElement = (
      doc as unknown as { activeElement?: HTMLElement | null }
    ).activeElement;
    const containable = topbar as unknown as {
      contains?: (candidate: Node) => boolean;
    };
    if (
      activeElement == null
      || containable.contains?.(activeElement as unknown as Node) !== true
    ) {
      return null;
    }
    return focusIdentityAttrs.flatMap((attr) => {
      const value = activeElement.getAttribute?.(attr);
      return value === null || value === undefined
        ? []
        : [[attr, value] as const];
    });
  };

  /** The rows' unfolded parts, by the row and their place in it. */
  const foldsOnScreen = (): Map<string, HTMLDetailsElement> => new Map(
    Array.from(topbar.querySelectorAll?.<HTMLElement>('.attention-row') ?? []).flatMap((row) => {
      const name = Array.from(row.attributes).filter((attr) => attr.name.startsWith('data-'))
        .map((attr) => `${attr.name}=${attr.value}`).join(' ');
      return Array.from(row.querySelectorAll('details')).map((details, n) => [`${name} ${String(n)}`, details] as const);
    }));
  const scroller = (): HTMLElement | null => topbar.querySelector?.<HTMLElement>('.attention-popover-body') ?? null;
  /** What the owner is looking at, kept over a redraw. Without it the list jumped to its top and folded what they were
   *  reading, a first click that asks for a second one included, and other approvals' buttons stood under the pointer. */
  const keepView = (redraw: () => void): void => {
    const scrolled = scroller()?.scrollTop ?? 0;
    const unfolded = [...foldsOnScreen()].filter(([, details]) => details.open).map(([key]) => key);
    redraw();
    const folds = foldsOnScreen();
    for (const key of unfolded) folds.get(key)?.setAttribute('open', '');
    const list = scroller();
    if (list !== null) list.scrollTop = scrolled;
  };

  const restoreAttentionFocus = (
    identity: AttentionFocusIdentity | null,
  ): void => {
    if (identity === null || identity.length === 0) return;
    const queryable = topbar as unknown as {
      querySelectorAll?: (selector: string) => Iterable<HTMLElement>;
    };
    const candidates = Array.from(
      queryable.querySelectorAll?.('[data-action]') ?? [],
    );
    const match = candidates.find((candidate) =>
      identity.every(
        ([attr, value]) => candidate.getAttribute(attr) === value,
      ),
    );
    if (match !== undefined && !match.hasAttribute('disabled')) {
      match.focus?.({ preventScroll: true });
      return;
    }
    if (open) focusAttentionDialog();
    else focusAttentionTrigger();
  };

  // R20 — the unified peek's rows: gates + asks + chat plans, newest-first.
  const mergedRows = (): AttentionRow[] => {
    const compareRows = (a: AttentionRow, b: AttentionRow): number =>
      a.sortAt !== b.sortAt
        ? b.sortAt - a.sortAt
        : a.id.localeCompare(b.id);
    const rows: AttentionRow[] = [
      ...approvals.map(
        (approval): AttentionRow => ({
          kind: 'approval',
          sortAt: approval.created_at,
          id: approval.approval_id,
          approval,
        }),
      ),
      ...asks.map(
        (ask): AttentionRow => ({
          kind: 'ask',
          sortAt: ask.created_at,
          id: ask.ask_id,
          ask,
        }),
      ),
      ...planList().map(
        (plan): AttentionRow => ({
          kind: 'plan',
          sortAt: plan.proposed_at,
          id: plan.plan_id,
          plan,
        }),
      ),
      ...inactiveConnectionRecoveryHints.map(
        (hint): AttentionRow => ({
          kind: 'inactive_profile_recovery',
          sortAt: hint.observedAt,
          id: `inactive-profile-recovery:${hint.serverProfileId}`,
          hint,
        }),
      ),
    ];
    rows.sort(compareRows);
    const recoveryRows = connectionRecoveries.map(
      (recovery): AttentionRow => ({
        kind: 'connection_recovery',
        sortAt: recovery.acknowledgedAt,
        id: `connection-recovery:${recovery.kind}/${recovery.name}`,
        recovery,
      }),
    );
    // The recovery sidecar is already in durable server-lineage order. Merge
    // that ordered source with the other timestamp-ordered rows without ever
    // sorting recoveries against one another: either acknowledgement or probe
    // wall clocks can move backwards while the server's causal order cannot.
    const merged: AttentionRow[] = [];
    let rowIndex = 0;
    let recoveryIndex = 0;
    while (rowIndex < rows.length && recoveryIndex < recoveryRows.length) {
      if (compareRows(rows[rowIndex]!, recoveryRows[recoveryIndex]!) <= 0) {
        merged.push(rows[rowIndex++]!);
      } else {
        merged.push(recoveryRows[recoveryIndex++]!);
      }
    }
    merged.push(...rows.slice(rowIndex), ...recoveryRows.slice(recoveryIndex));
    return merged;
  };

  // 2026-12-26 — one click gives a plain yes, so nothing may come up under the pointer of someone about to give it. While
  // the list is open its rows stay where they are, and one that arrives joins at the end; opened again, the newest leads.
  let shownRows: readonly string[] = [];
  const keepPlaces = (rows: AttentionRow[]): AttentionRow[] => {
    const place = (row: AttentionRow): number => {
      const at = shownRows.indexOf(`${row.kind}:${row.id}`);
      return at === -1 ? shownRows.length : at;
    };
    if (open) rows.sort((a, b) => place(a) - place(b));
    // Not before both lists are there: the one that loads first would lead whatever its rows' times.
    const there = open && approvalPhase !== 'loading' && askPhase !== 'loading';
    shownRows = there ? rows.map((row) => `${row.kind}:${row.id}`) : [];
    approvalsShown('bell', there ? rows.map((row) => row.id) : undefined);
    return rows;
  };

  const approvalBlockingCount = (): number =>
    Math.max(
      0,
      Math.floor(approvalPendingCountOverride ?? approvals.length),
    );

  const quietCount = (): number =>
    (recoveryIntentContinuation?.deferredAt === undefined ? 0 : 1)
    + (recoveryIntentExpiryHandoff === null ? 0 : 1);

  const blockingCount = (): number =>
    approvalBlockingCount()
    + asks.length
    + planList().length
    + connectionRecoveries.length
    + inactiveConnectionRecoveryHints.length
    + (recoveryExcursionReturn === null ? 0 : 1)
    + (
      recoveryIntentContinuation === null
        || recoveryIntentContinuation.deferredAt !== undefined
        ? 0
        : 1
    );

  const hasReview = (): boolean => asks.some(ask => ask.owner_review);
  const stopReviewTimer = (): void => {
    if (reviewTimer !== undefined) globalThis.clearTimeout(reviewTimer);
    reviewTimer = undefined;
  };

  const render = (): void => {
    if (disposed) return;
    // A change to a saved email on another device sends no close event.
    // Keep the deadline across unrelated renders, only while a review is visible.
    if (!open || doc.hidden || !hasReview()) stopReviewTimer();
    else if (reviewTimer === undefined) {
      reviewTimer = globalThis.setTimeout(() => {
        reviewTimer = undefined;
        void refreshAsks();
      }, reviewRefreshMs);
    }
    const focusIdentity = captureAttentionFocus();
    // Defensive — drop armed flags for gates no longer pending (resolved on
    // another device). A still-pending armed gate is KEPT (benign re-renders
    // must not disarm a confirm-in-progress).
    for (const id of [...armedApprovals]) {
      if (!approvals.some((a) => a.approval_id === id)) {
        armedApprovals.delete(id);
      }
    }
    for (const id of [...armedAnswers.keys()]) if (!open || !asks.some((ask) => ask.ask_id === id)) armedAnswers.delete(id);
    const rows = keepPlaces(mergedRows());
    const chatPlanState = opts.chatPlans?.state?.();
    const planResolution = opts.chatPlans?.latestResolution?.() ?? null;
    if (open && planResolution !== null) {
      const announcementKey =
        `${planResolution.plan_id}:${planResolution.outcome}`;
      if (announcedPlanResolutionKey !== announcementKey) {
        announcedPlanResolutionKey = announcementKey;
        const copy = pendingChatPlanResolutionCopy(planResolution);
        planResolutionAnnouncer.textContent = `${copy.title}. ${copy.detail}`;
      }
    }
    const interruptedReviewAgain = recoveryIntentContinuation !== null
      && recoveryIntentContinuation.phase === 'verification_interrupted'
      && (
        recoveryIntentContinuation.reviewTarget === 'server'
          ? opts.onReviewRecoveryIntentServer !== undefined
          : opts.onReviewRecoveryIntentContinuation !== undefined
      )
      ? `, review ${recoveryIntentContinuation.reviewTarget === 'server'
        ? recoveryIntentContinuation.serverProfileLabel
        : recoveryIntentContinuation.areaLabel} again`
      : '';
    const recoveryIntentServerOutcome = recoveryIntentContinuation === null
      ? null
      : serverControlOutcomePresentation(recoveryIntentContinuation);
    const recoveryAnnouncement = recoveryIntentContinuation !== null
      && recoveryIntentContinuation.deferredAt === undefined
      ? {
          key: JSON.stringify([
            'intent',
            recoveryIntentContinuation.serverProfileId,
            recoveryIntentContinuation.landingHash,
            recoveryIntentContinuation.intent,
            recoveryIntentContinuation.phase,
            recoveryIntentContinuation.remediation,
            recoveryIntentContinuation.reviewTarget ?? null,
            recoveryIntentContinuation.interruptionReason ?? null,
            recoveryIntentContinuation.serverControlOutcome?.action ?? null,
            recoveryIntentContinuation.serverControlOutcome?.phase ?? null,
            recoveryIntentContinuation.serverControlOutcome?.currentState
              ?? null,
            recoveryIntentContinuation.serverCurrentState?.state ?? null,
          ]),
          copy: recoveryIntentContinuation.phase === 'checking'
            ? `Rechecking ${recoveryIntentContinuation.areaLabel} on ${recoveryIntentContinuation.serverProfileLabel}.`
            : recoveryIntentContinuation.phase === 'waiting_for_connection'
              ? `Waiting for ${recoveryIntentContinuation.serverProfileLabel}. ${recoveryIntentContinuation.areaLabel} will be rechecked after it reconnects.`
            : recoveryIntentContinuation.phase === 'awaiting_review_outcome'
              ? recoveryIntentServerOutcome?.announcement
                ?? `Review outcome needed for ${recoveryIntentContinuation.areaLabel}. Choose the Looks resolved option to run one fresh check, or keep the reminder if it is still blocked.`
            : recoveryIntentContinuation.phase === 'verification_ready'
              ? `One fresh ${recoveryIntentContinuation.areaLabel} check remains. Only the saved return was restored—not the server action, receipt, current state, or credentials. Check the area now or keep it for later; nothing will replay.`
            : recoveryIntentContinuation.phase === 'verification_interrupted'
              ? `Verification of ${recoveryIntentContinuation.areaLabel} was interrupted. It won’t retry on its own. Retry verification${interruptedReviewAgain}, or stop recovery.`
            : recoveryIntentContinuation.phase === 'verification_handoff'
              ? opts.onReviewRecoveryIntentServer !== undefined
                ? `Verification of ${recoveryIntentContinuation.areaLabel} was cut short twice. Recued stopped trying. Look at the ${recoveryIntentContinuation.serverProfileLabel} connection${recoveryIntentContinuation.reviewTarget === 'area' && opts.onReviewRecoveryIntentContinuation !== undefined ? ` or ${recoveryIntentContinuation.areaLabel}` : ''}, or stop recovery.`
                : recoveryIntentContinuation.reviewTarget === 'area'
                    && opts.onReviewRecoveryIntentContinuation !== undefined
                  ? `Verification of ${recoveryIntentContinuation.areaLabel} was cut short twice. Recued stopped trying. Look at ${recoveryIntentContinuation.areaLabel}, or stop recovery.`
                  : `Verification of ${recoveryIntentContinuation.areaLabel} was cut short twice. Recued stopped trying. Keep it for later, or stop altogether.`
            : recoveryIntentContinuation.phase === 'failed'
              ? recoveryIntentContinuation.remediation === 'escalated'
                ? `Recued stopped retrying ${recoveryIntentContinuation.areaLabel} in this tab. It won’t retry on its own.`
                : recoveryIntentContinuation.remediation === 'connection'
                ? `${recoveryIntentContinuation.areaLabel} needs ${recoveryIntentContinuation.serverProfileLabel} connected. Review the connection to retry the exact return after reconnect.`
                : recoveryIntentContinuation.remediation === 'review'
                  ? `${recoveryIntentContinuation.areaLabel} cannot be safely rechecked here. Review the current area before ${recoveryIntentContinuation.intent === 'choose_again' ? 'choosing again' : 'continuing'}.`
                  : `${recoveryIntentContinuation.areaLabel} could not be brought up to date. Review the area or try again.`
              : `A paused return to ${recoveryIntentContinuation.areaLabel} is saved for when you are ready.`,
        }
      : recoveryExcursionReturn !== null
        ? {
            key: JSON.stringify([
              'excursion',
              recoveryExcursionReturn.serverProfileId,
              recoveryExcursionReturn.serverProfileLabel,
            ]),
            copy: `A saved return to ${recoveryExcursionReturn.serverProfileLabel} is ready to review.`,
          }
        : recoveryIntentExpiryHandoff !== null
          ? {
              key: JSON.stringify([
                'intent-expiry',
                recoveryIntentExpiryHandoff.serverProfileId,
                recoveryIntentExpiryHandoff.landingHash,
                recoveryIntentExpiryHandoff.deferredAt,
                recoveryIntentExpiryHandoff.expiredAt,
                recoveryIntentExpiryHandoff.phase,
                recoveryIntentExpiryHandoff.retryReason ?? null,
                recoveryIntentExpiryHandoff.diagnosisTarget ?? null,
                recoveryIntentExpiryHandoff.closureTarget ?? null,
                recoveryIntentExpiryHandoff.checkBlocker ?? null,
              ]),
              copy: recoveryIntentExpiryHandoff.phase === 'checking'
                ? `Checking current ${recoveryIntentExpiryHandoff.areaLabel} on ${recoveryIntentExpiryHandoff.serverProfileLabel}. The expired exact return remains removed.`
                : recoveryIntentExpiryHandoff.phase === 'rechecking'
                  ? `Checking current ${recoveryIntentExpiryHandoff.areaLabel} once after reviewing ${recoveryIntentExpiryHandoff.serverProfileLabel}. No expired intent or prior action will replay.`
                : recoveryIntentExpiryHandoff.phase === 'outcome'
                  ? recoveryIntentExpiryHandoff.checkBlocker === 'server'
                    ? `Server review finished. Reconnect ${recoveryIntentExpiryHandoff.serverProfileLabel} before choosing the one current ${recoveryIntentExpiryHandoff.areaLabel} check; reconnect will not start it.`
                    : `Server review finished. Choose one fresh current ${recoveryIntentExpiryHandoff.areaLabel} check or close the review; nothing will run automatically.`
                : recoveryIntentExpiryHandoff.phase === 'closure'
                  ? `The one-time current ${recoveryIntentExpiryHandoff.areaLabel} check did not confirm fresh information. No more check will run from this reminder.`
                : recoveryIntentExpiryHandoff.phase === 'handoff'
                  ? recoveryIntentExpiryHandoff.diagnosisTarget === 'server'
                    ? `Recued stopped after two unsuccessful ${recoveryIntentExpiryHandoff.areaLabel} checks. Review the exact ${recoveryIntentExpiryHandoff.serverProfileLabel} connection; Nothing will run again by itself.`
                    : `Recued stopped after two unsuccessful ${recoveryIntentExpiryHandoff.areaLabel} checks. Review the current area directly; Nothing will run again by itself.`
                : recoveryIntentExpiryHandoff.phase === 'retry'
                  ? recoveryIntentExpiryHandoff.retryReason === 'offline'
                    ? `${recoveryIntentExpiryHandoff.serverProfileLabel} is offline, so current ${recoveryIntentExpiryHandoff.areaLabel} was not checked. Reconnect, then retry when you are ready.`
                    : `Current ${recoveryIntentExpiryHandoff.areaLabel} could not be confirmed on ${recoveryIntentExpiryHandoff.serverProfileLabel}. Retry when you’re ready; nothing will run automatically.`
                  : `A saved ${recoveryIntentExpiryHandoff.areaLabel} check expired. Review the current area when you’re ready; nothing will run automatically.`,
            }
        : null;
    if (recoveryAnnouncement === null) {
      announcedRecoveryReturnKey = null;
      recoveryReturnAnnouncer.textContent = '';
    } else if (
      open
      || (
        recoveryIntentExpiryReviewStarted
        && recoveryIntentContinuation === null
        && recoveryExcursionReturn === null
        && recoveryIntentExpiryHandoff !== null
      )
    ) {
      if (announcedRecoveryReturnKey !== recoveryAnnouncement.key) {
        announcedRecoveryReturnKey = recoveryAnnouncement.key;
        recoveryReturnAnnouncer.textContent = recoveryAnnouncement.copy;
      }
    }
    const chatPlanLoadError: SurfaceErrorEntry | null =
      chatPlanState?.error == null
        ? null
        : {
            error: classifyRpcError(chatPlanState.error),
            label: "Recued could not reload the Chat approvals",
          };
    // Tier 2 — connection-caused failures defer to the global offline banner
    // (keep the last-known counts; show nothing here) instead of stacking 3-5
    // raw rpc lines; only a real per-operation error shows inline, humanized.
    const errorDisplay = resolveSurfaceErrorDisplay(
      [
        approvalListError,
        approvalLiveError,
        askListError,
        askSubmitError,
        connectionRecoveryReview !== null
          && connectionRecoveryReview.phase !== 'verified'
          ? null
          : connectionRecoveryListError,
        chatPlanLoadError,
        planResolveError,
      ],
      { hasData: rows.length > 0 },
    );
    const renderedErrorText = recoveryIntentActionError
      ?? inactiveRecoveryActionError?.text
      ?? errorDisplay?.text
      ?? null;
    const nextErrorAnnouncement = renderedErrorText ?? '';
    if (nextErrorAnnouncement !== announcedErrorText) {
      announcedErrorText = nextErrorAnnouncement;
      errorAnnouncer.textContent = nextErrorAnnouncement;
    }
    const popover = open
      ? `
        <div class="webclient-attention-popover-frame">
          ${renderUnifiedPopover({
            blockingCount: blockingCount(),
            loading:
              approvalPhase === 'loading'
              || askPhase === 'loading'
              || connectionRecoveryPhase === 'loading'
              || chatPlanState?.phase === 'loading',
            verified:
              approvalPhase === 'ready'
              && askPhase === 'ready'
              && connectionRecoveryPhase === 'ready'
              && (chatPlanState?.phase ?? 'ready') === 'ready'
              && approvalListError === null
              && approvalLiveError === null
              && askListError === null
              && connectionRecoveryListError === null
              && chatPlanLoadError === null,
            errorText: renderedErrorText,
            errorConnectionCaused:
              recoveryIntentActionError === null
              && inactiveRecoveryActionError === null
              && (errorDisplay?.connectionCaused ?? false),
            rows,
            resolvingApprovals: resolving,
            resolvingAsks,
            resolvingPlans,
            armedApprovals,
            armedAnswers,
            planResolution,
            canTakeOver: opts.runTakeOverCase !== undefined,
            caseTaken,
            connectionRecoveryHref,
            connectionRecoveryReview,
            recoveryExcursionReturn,
            recoveryIntentContinuation,
            recoveryIntentExpiryHandoff,
            canReviewRecoveryIntentContinuation:
              opts.onReviewRecoveryIntentContinuation !== undefined,
            canRemediateRecoveryIntentConnection:
              opts.onRemediateRecoveryIntentConnection !== undefined,
            canReviewRecoveryIntentServer:
              opts.onReviewRecoveryIntentServer !== undefined,
            now: now(),
          })}
        </div>
      `
      : '';
    keepView(() => { topbar.innerHTML = `
      <div class="webclient-attention-anchor">
        ${renderAttentionSlot({
          blockingCount: blockingCount(),
          quietCount: quietCount(),
          quietStatus: recoveryIntentExpiryHandoff === null
            ? 'saved'
            : recoveryIntentExpiryHandoff.phase === 'outcome'
              ? 'decision'
              : recoveryIntentExpiryHandoff.phase === 'closure'
                ? 'closure'
                : recoveryIntentExpiryHandoff.phase === 'handoff'
              ? 'diagnosis'
              : recoveryIntentExpiryHandoff.phase === 'retry'
              ? 'retry'
              : recoveryIntentExpiryHandoff.phase === 'checking'
                  || recoveryIntentExpiryHandoff.phase === 'rechecking'
                ? 'checking'
                : 'ready',
          open,
        })}
        ${popover}
      </div>
    `; });
    restoreAttentionFocus(focusIdentity);
  };

  const refreshApprovals = (): Promise<void> => {
    const gen = ++approvalLoadGeneration;
    pendingApprovalLoad = (async () => {
      try {
        const res = await opts.runApprovalList();
        if (disposed || gen !== approvalLoadGeneration) return;
        approvals = [...res.approvals];
        approvalPendingCountOverride = null;
        approvalPhase = 'ready';
        approvalListError = null;
        render();
      } catch (err) {
        if (disposed || gen !== approvalLoadGeneration) return;
        approvalPhase = 'error';
        approvalListError = { error: classifyRpcError(err), label: "Couldn't load approvals" };
        render();
      }
    })();
    return pendingApprovalLoad;
  };

  const refreshAsks = (): Promise<void> => {
    const gen = ++askLoadGeneration;
    pendingAskLoad = (async () => {
      try {
        const res = await opts.runPendingAsksList();
        if (disposed || gen !== askLoadGeneration) return;
        asks = [...res.asks];
        lastAskRead = now();
        askPhase = 'ready';
        askListError = null;
        render();
      } catch (err) {
        if (disposed || gen !== askLoadGeneration) return;
        askPhase = 'error';
        askListError = { error: classifyRpcError(err), label: "Couldn't load gateway asks" };
        render();
      }
    })();
    return pendingAskLoad;
  };

  const refreshConnectionRecoveries = (): Promise<void> => {
    const caller = opts.runConnectionRecoveryList;
    if (caller === undefined) return Promise.resolve();
    const gen = ++connectionRecoveryLoadGeneration;
    const observedAt = now();
    if (
      connectionRecoveryReview !== null
      && connectionRecoveryReview.phase !== 'verified'
    ) {
      connectionRecoveryReview = {
        phase: 'checking',
        serverProfileId: connectionRecoveryReview.serverProfileId,
        serverProfileLabel: connectionRecoveryProfile?.label
          ?? connectionRecoveryReview.serverProfileLabel,
      };
    }
    pendingConnectionRecoveryLoad = (async () => {
      try {
        if (connectionRecoveryProfile === null) {
          throw new Error(
            'Recued could not bind connection recovery to this server profile.',
          );
        }
        const response = await caller();
        if (disposed || gen !== connectionRecoveryLoadGeneration) return;
        const projected = projectConnectionRecoveries(
          response,
          connectionRecoveryProfile,
        );
        if (projected === null) {
          // A malformed authoritative snapshot cannot keep older recovery
          // links actionable. Other Attention row kinds retain their own
          // independently verified state.
          connectionRecoveries = [];
          throw new Error('The server returned an invalid connection recovery queue.');
        }
        connectionRecoveries = projected;
        connectionRecoveryPhase = 'ready';
        connectionRecoveryListError = null;
        try {
          opts.onConnectionRecoverySnapshot?.({
            serverProfileId: connectionRecoveryProfile.id,
            hasRecoveries: projected.length > 0,
            observedAt,
          });
        } catch {
          // Local discovery is advisory. A denied persistence sink cannot turn
          // a valid server-authoritative queue into a visible list failure.
        }
        if (
          connectionRecoveryReview !== null
          && connectionRecoveryReview.phase !== 'verified'
        ) {
          connectionRecoveryReview = {
            phase: 'verified',
            serverProfileId: connectionRecoveryProfile.id,
            serverProfileLabel: connectionRecoveryProfile.label,
            recoveryCount: projected.length,
          };
          if (!connectionRecoveryReviewSettled) {
            connectionRecoveryReviewSettled = true;
            try {
              opts.onConnectionRecoveryReviewSettled?.(
                connectionRecoveryProfile.id,
              );
            } catch {
              // The fresh result remains truthful if session-marker cleanup is
              // denied. The marker store itself writes an inert tombstone first.
            }
          }
        }
        render();
      } catch (err) {
        if (disposed || gen !== connectionRecoveryLoadGeneration) return;
        connectionRecoveryPhase = 'error';
        connectionRecoveryListError = {
          error: classifyRpcError(err),
          label: "Couldn't refresh connection recovery",
        };
        if (
          connectionRecoveryReview !== null
          && connectionRecoveryReview.phase !== 'verified'
        ) {
          connectionRecoveryReview = {
            phase: 'retryable',
            serverProfileId: connectionRecoveryReview.serverProfileId,
            serverProfileLabel: connectionRecoveryProfile?.label
              ?? connectionRecoveryReview.serverProfileLabel,
          };
        }
        render();
      }
    })();
    return pendingConnectionRecoveryLoad;
  };

  const startApprovalSubscription = (
    params?: { resetSeqBaseline?: boolean },
  ): void => {
    const gen = (approvalSubscribeGeneration += 1);
    pendingSubscribe = (async () => {
      try {
        const res = await opts.runApprovalSubscribe();
        if (disposed || gen !== approvalSubscribeGeneration) return;
        // On a reconnect the server may have RESTARTED (seq epoch resets to 0);
        // a `Math.max` against the pre-restart high-water would strand us above
        // every post-restart event and drop them as stale. Adopt the snapshot's
        // seq as the new baseline then; the generation guard keeps a stale
        // in-flight subscribe from undoing it. Mount/normal keeps `Math.max`.
        seq = params?.resetSeqBaseline === true
          ? res.seq
          : Math.max(seq ?? 0, res.seq);
        approvals = [...res.approvals];
        approvalPendingCountOverride = null;
        approvalPhase = 'ready';
        approvalLiveError = null;
        approvalListError = null;
        render();
      } catch (err) {
        if (disposed || gen !== approvalSubscribeGeneration) return;
        approvalLiveError = { error: classifyRpcError(err), label: 'Approvals are not updating live' };
        render();
      }
    })();
  };

  const onApprovalChanged = (event: { seq: number; pending_count: number }): void => {
    if (seq !== null && event.seq <= seq) return;
    seq = event.seq;
    approvalPendingCountOverride = event.pending_count;
    render();
    void refreshApprovals();
  };

  const resolveApproval = async (
    approval_id: string,
    decision: 'approve' | 'reject',
  ): Promise<void> => {
    if (resolving.has(approval_id)) return;
    resolving.add(approval_id);
    approvalListError = null;
    approvalLiveError = null;
    render();
    try {
      await sendAnswer(approval_id, () => opts.runApprovalResolve({ approval_id, decision }));
      // Resolved — drop the row + its (now-stale) armed flag. On failure we
      // keep it armed so the Confirm stays up for a retry.
      armedApprovals.delete(approval_id);
      approvals = approvals.filter(
        (approval) => approval.approval_id !== approval_id,
      );
      approvalPendingCountOverride = null;
      approvalPhase = 'ready';
      render();
      await refreshApprovals();
    } catch (err) {
      approvalListError = { error: classifyRpcError(err), label: "Couldn't update approval", origin: 'action' };
      render();
    } finally {
      resolving.delete(approval_id);
      render();
    }
  };

  /** D-410 slice 4a, part 2 — Take over from an AI automation's ask (ruling 15): every ask in its case leaves, and the
   *  tray says what it did, with the case's Chat, where a withdrawn reply is a draft. */
  const takeOverGatewayAsk = async (ask_id: string): Promise<void> => {
    const automation = asks.find((ask) => ask.ask_id === ask_id)?.ai_automation;
    if (automation === undefined || opts.runTakeOverCase === undefined || resolvingAsks.has(ask_id)) return;
    const alreadyYours = automation.handed_over === true;
    // WebKit leaves a pointer-activated button unfocused. Give the redraw a
    // control to follow so focus stays in the tray when this case disappears.
    focusAction({ 'data-action': 'gateway-ask-take-over', 'data-ask-id': ask_id });
    resolvingAsks.add(ask_id);
    askSubmitError = null;
    render();
    try {
      const result = await opts.runTakeOverCase({ case_id: automation.case_id });
      caseTaken = {
        words: tookOverWords(result, alreadyYours, 'its Chat'),
        ...(automation.chat_session_id !== undefined
          ? { chatHref: serializeChatSessionAddress({ sessionId: automation.chat_session_id }) }
          : {}),
      };
      planResolutionAnnouncer.textContent = caseTaken.words;
      // Every ask in the case was withdrawn but a lead's (part 5b, step 4), which stays, now in a case the owner holds.
      asks = asks.flatMap((each) => {
        const its = each.ai_automation;
        if (its?.case_id !== automation.case_id) return [each];
        return its.lead === true ? [{ ...each, ai_automation: { ...its, handed_over: true as const } }] : [];
      });
      askPhase = 'ready';
      render();
      await refreshAsks();
    } catch (err) {
      askSubmitError = {
        error: classifyRpcError(err), label: alreadyYours ? "Couldn't withdraw it" : "Couldn't take it over", origin: 'action',
      };
      render();
    } finally {
      resolvingAsks.delete(ask_id);
      render();
    }
  };

  const submitGatewayAsk = async (
    ask_id: string,
    option_id: string,
  ): Promise<void> => {
    if (resolvingAsks.has(ask_id)) return;
    resolvingAsks.add(ask_id);
    askSubmitError = null;
    render();
    try {
      await sendAnswer(ask_id, () => opts.runPendingAskSubmitAnswer({ ask_id, option_id }));
      asks = asks.filter((ask) => ask.ask_id !== ask_id);
      askPhase = 'ready';
      render();
      await refreshAsks();
    } catch (err) {
      // An "Always allow" the owner cancelled in the warning before it: nothing was answered, and nothing is confirmed.
      if ((err as { code?: unknown } | null | undefined)?.code === 'aborted') armedAnswers.delete(ask_id);
      askSubmitError = { error: classifyRpcError(err), label: "Couldn't answer gateway ask", origin: 'action' };
      render();
    } finally {
      resolvingAsks.delete(ask_id);
      render();
    }
  };

  const resolvePlan = async (
    plan_id: string,
    decision: 'approve' | 'reject',
  ): Promise<void> => {
    const resolve = opts.runChatPlanResolve;
    if (resolve === undefined || resolvingPlans.has(plan_id)) return;
    resolvingPlans.add(plan_id);
    planResolveError = null;
    planResolveErrorPlanId = null;
    render();
    try {
      const plan = planList().find(
        (candidate) => candidate.plan_id === plan_id,
      );
      await sendAnswer(plan_id, () => resolve({ plan_id, decision }));
      if (plan !== undefined) {
        // Preserve an explicit post-decision handoff even if the broadcast is
        // lost immediately after the authoritative RPC succeeds.
        opts.chatPlans?.recordResolution?.(plan, decision);
      }
      // Reconcile immediately so a missed resolving broadcast cannot strand
      // the consumed plan after a transport drop.
      await opts.chatPlans?.refresh?.();
      focusPlanResolutionHandoff(plan_id);
    } catch (err) {
      resolvingPlans.delete(plan_id);
      planResolveError = { error: classifyRpcError(err), label: "Couldn't resolve plan", origin: 'action' };
      planResolveErrorPlanId = plan_id;
      render();
      // If another paired client resolved it first and the terminal event was
      // missed, the authoritative snapshot clears this stale row/error and
      // supplies the neutral Chat handoff.
      await opts.chatPlans?.refresh?.();
      focusPlanResolutionHandoff(plan_id);
    }
  };

  const dismissConnectionRecoveryReview = (): void => {
    const review = connectionRecoveryReview;
    if (review === null) return;
    connectionRecoveryReview = null;
    if (!connectionRecoveryReviewSettled) {
      try {
        opts.onConnectionRecoveryReviewDismissed?.(review.serverProfileId);
      } catch {
        // Explicit UI dismissal still wins in memory when storage is locked.
      }
    }
  };

  const closeAttention = (restoreTrigger: boolean): void => {
    if (!open) return;
    dismissConnectionRecoveryReview();
    open = false;
    render();
    if (restoreTrigger) focusAttentionTrigger();
  };

  const openAttention = (protectExternalOpeningClick = false): void => {
    if (disposed) return;
    if (open) {
      focusAttentionDialog();
      return;
    }
    open = true;
    // The public handoff can open Attention from inside another shell
    // surface's click handler. Protect only that path while the opening click
    // finishes bubbling. A normal bell open must make the very next outside
    // click eligible, even when it arrives before a zero-delay timer.
    if (outsideClickEnableTimer !== null) {
      globalThis.clearTimeout(outsideClickEnableTimer);
      outsideClickEnableTimer = null;
    }
    ignoreOutsideClickUntilNextTask = protectExternalOpeningClick;
    if (protectExternalOpeningClick) {
      outsideClickEnableTimer = globalThis.setTimeout(() => {
        outsideClickEnableTimer = null;
        ignoreOutsideClickUntilNextTask = false;
      }, 0);
    }
    inactiveRecoveryActionError = null;
    // A new opening starts without the last Take over's words.
    caseTaken = null;
    if (approvalPhase !== 'ready') void refreshApprovals();
    // Check a known review immediately. Reuse a recent read for ordinary asks.
    if (askPhase === 'error' || (askPhase === 'ready' && (hasReview() || now() - lastAskRead >= reviewRefreshMs))) {
      void refreshAsks();
    }
    // The post-ack queue has no dedicated event stream. Opening Attention is
    // an explicit, cheap freshness boundary over the existing list read.
    if (connectionRecoveryPhase !== 'loading') {
      void refreshConnectionRecoveries();
    }
    // The Chat inbox may have unlocked since the shell loaded, or a
    // disconnect may have hidden its event. Refresh on every deliberate open.
    if (opts.chatPlans?.state?.().phase !== 'loading') {
      void opts.chatPlans?.refresh?.();
    }
    render();
    focusAttentionDialog();
  };

  const onClick = (event: Event): void => {
    const actionEl = actionElementFromEvent(event);
    if (actionEl === null) return;
    const action = actionEl.getAttribute('data-action');
    const answered = actionEl.getAttribute(ANSWERED_ATTR[action ?? ''] ?? '');
    if (answered !== null && !answerClickCounts(answered, event)) {
      event.preventDefault();
      return;
    }
    if (action === 'open-attention') {
      event.preventDefault();
      if (open) {
        closeAttention(true);
        return;
      }
      openAttention(false);
      return;
    }
    if (action === 'close-attention') {
      event.preventDefault();
      closeAttention(true);
      return;
    }
    if (action === 'review-inactive-connection-recovery') {
      event.preventDefault();
      const profileId = actionEl.getAttribute('data-server-profile-id');
      if (profileId === null) return;
      let result: 'opened' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onReviewInactiveConnectionRecovery?.(profileId)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'opened') {
        inactiveRecoveryActionError = null;
        dismissConnectionRecoveryReview();
        open = false;
        render();
        return;
      }
      inactiveRecoveryActionError = {
        profileId,
        text: result === 'missing'
          ? 'That server profile is no longer saved on this browser. The reminder was retired.'
          : 'That saved server can’t be opened from Account right now. Finish any profile action already in progress, then retry. Your current server and work were not changed.',
      };
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'review-recovery-excursion-return') {
      event.preventDefault();
      const profileId = actionEl.getAttribute('data-server-profile-id');
      if (
        profileId === null
        || recoveryExcursionReturn?.serverProfileId !== profileId
      ) return;
      let result: 'opened' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onReviewRecoveryExcursionReturn?.(profileId)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'opened') {
        inactiveRecoveryActionError = null;
        dismissConnectionRecoveryReview();
        open = false;
        render();
        return;
      }
      if (result === 'missing') recoveryExcursionReturn = null;
      inactiveRecoveryActionError = {
        profileId,
        text: result === 'missing'
          ? 'That return server is no longer saved on this browser. The saved return was retired; this server and your work were not changed.'
          : 'That return server can’t be opened from Account right now. Finish any profile action already in progress, then retry. This server and your work were not changed.',
      };
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'dismiss-recovery-excursion-return') {
      event.preventDefault();
      const profileId = actionEl.getAttribute('data-server-profile-id');
      if (
        profileId === null
        || recoveryExcursionReturn?.serverProfileId !== profileId
      ) return;
      recoveryExcursionReturn = null;
      inactiveRecoveryActionError = null;
      try {
        opts.onDismissRecoveryExcursionReturn?.(profileId);
      } catch {
        // The explicit in-memory dismissal still wins if storage is denied.
      }
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'resume-recovery-intent-continuation') {
      event.preventDefault();
      const continuation = recoveryIntentContinuation;
      if (continuation === null) return;
      if (
        continuation.phase !== 'ready'
        && !(
          continuation.phase === 'failed'
          && continuation.remediation === 'retry'
        )
      ) {
        focusAttentionDialog();
        return;
      }
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onResumeRecoveryIntentContinuation?.(continuation)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        recoveryIntentActionError = null;
        open = false;
        render();
        // The authoritative route check can take long enough to be perceptible.
        // Keep focus on a stable shell control until the fresh route-owned
        // target is ready to take it; removing the activated button alone
        // would otherwise strand keyboard and assistive-technology focus.
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') recoveryIntentContinuation = null;
      recoveryIntentActionError = result === 'missing'
        ? 'That paused return no longer matches this server or work area. The reminder was retired.'
        : 'That work area can’t be rechecked right now. Reconnect or finish the current navigation, then retry. Your current work was not changed.';
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'resolve-recovery-intent-review') {
      event.preventDefault();
      const continuation = recoveryIntentContinuation;
      if (
        continuation === null
        || (
          continuation.phase !== 'awaiting_review_outcome'
          && continuation.phase !== 'verification_ready'
          && continuation.phase !== 'verification_interrupted'
        )
        || continuation.remediation !== 'escalated'
        || continuation.reviewTarget === undefined
      ) return;
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onResolveRecoveryIntentReview?.(continuation)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        recoveryIntentActionError = null;
        open = false;
        render();
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') recoveryIntentContinuation = null;
      recoveryIntentActionError = result === 'missing'
        ? 'That paused return no longer matches this server or work area. The reminder was retired.'
        : 'That outcome can’t be verified right now. The saved return is unchanged; finish the current navigation, then try the resolved check again.';
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'keep-recovery-intent-review-blocked') {
      event.preventDefault();
      const continuation = recoveryIntentContinuation;
      if (
        continuation === null
        || continuation.phase !== 'awaiting_review_outcome'
        || continuation.remediation !== 'escalated'
        || continuation.reviewTarget === undefined
      ) return;
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onKeepRecoveryIntentReviewBlocked?.(continuation)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        recoveryIntentActionError = null;
        open = false;
        render();
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') recoveryIntentContinuation = null;
      recoveryIntentActionError = result === 'missing'
        ? 'That paused return no longer matches this server or work area. The reminder was retired.'
        : 'That reminder couldn’t be confirmed right now. It remains here and no work was changed; try again or stop recovery when you are ready.';
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'defer-recovery-intent-verification') {
      event.preventDefault();
      const continuation = recoveryIntentContinuation;
      if (
        continuation === null
        || continuation.phase !== 'verification_ready'
        || continuation.remediation !== 'escalated'
        || continuation.reviewTarget !== 'server'
      ) return;
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onDeferRecoveryIntentVerification?.(continuation)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        recoveryIntentActionError = null;
        open = false;
        render();
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') recoveryIntentContinuation = null;
      recoveryIntentActionError = result === 'missing'
        ? 'That saved check no longer matches this server or work area. The reminder was retired.'
        : 'That check couldn’t be kept for later right now. It remains here unchanged; no check or prior action ran.';
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'review-recovery-intent-expiry-handoff') {
      event.preventDefault();
      const handoff = recoveryIntentExpiryHandoff;
      if (handoff === null || recoveryIntentContinuation !== null) return;
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onReviewRecoveryIntentExpiryHandoff?.(handoff)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        // A shell callback can synchronously publish `checking` or `retry`.
        // Preserve that newer presentation; only consume the exact item the
        // user clicked when no route-owned state replaced it.
        if (recoveryIntentExpiryHandoff === handoff) {
          recoveryIntentExpiryHandoff = null;
        }
        recoveryIntentExpiryReviewStarted = true;
        recoveryIntentActionError = null;
        open = false;
        render();
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') {
        recoveryIntentExpiryHandoff = null;
        recoveryIntentExpiryReviewStarted = false;
      }
      recoveryIntentActionError = result === 'missing'
        ? 'That expired check no longer matches this server or work area. The notice was retired.'
        : handoff.phase === 'outcome'
          ? `The one-time current ${handoff.areaLabel} check couldn’t start. The choice remains here; no expired intent or prior action ran.`
          : handoff.phase === 'closure'
            ? `Current ${handoff.areaLabel} can’t open right now. The closure choice remains here and no recovery check ran.`
        : handoff.phase === 'handoff'
          ? handoff.diagnosisTarget === 'server'
            ? `The exact ${handoff.serverProfileLabel} diagnosis can’t open right now. The bounded notice remains here; finish any server-profile change, then try again or dismiss it.`
            : `Current ${handoff.areaLabel} can’t open right now. The bounded notice remains here and no check ran; try again later or dismiss it.`
          : handoff.phase === 'retry'
          ? `That current ${handoff.areaLabel} retry couldn’t start right now. The expired check remains discarded; reconnect if needed, then try again or dismiss this notice.`
          : `That current ${handoff.areaLabel} view can’t be opened right now. The expired check remains discarded; try again later or dismiss this notice.`;
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'dismiss-recovery-intent-expiry-handoff') {
      event.preventDefault();
      if (recoveryIntentExpiryHandoff === null) return;
      recoveryIntentExpiryHandoff = null;
      recoveryIntentExpiryReviewStarted = false;
      recoveryIntentActionError = null;
      try {
        opts.onDismissRecoveryIntentExpiryHandoff?.();
      } catch {
        // The local one-shot dismissal still wins if storage is denied.
      }
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'remediate-recovery-intent-connection') {
      event.preventDefault();
      const continuation = recoveryIntentContinuation;
      if (
        continuation === null
        || continuation.remediation !== 'connection'
        || (
          continuation.phase !== 'failed'
          && continuation.phase !== 'waiting_for_connection'
        )
      ) return;
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onRemediateRecoveryIntentConnection?.(continuation)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        recoveryIntentActionError = null;
        open = false;
        render();
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') recoveryIntentContinuation = null;
      recoveryIntentActionError = result === 'missing'
        ? 'That paused return no longer matches this server or work area. The reminder was retired.'
        : 'That server connection can’t be reviewed right now. The saved return is unchanged; review the connection again or dismiss it when you are ready.';
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'review-recovery-intent-continuation') {
      event.preventDefault();
      const continuation = recoveryIntentContinuation;
      if (
        continuation === null
        || !(
          continuation.phase === 'failed'
          || (
            (
              continuation.phase === 'verification_interrupted'
              || continuation.phase === 'verification_handoff'
            )
            && continuation.remediation === 'escalated'
            && continuation.reviewTarget === 'area'
          )
        )
      ) return;
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onReviewRecoveryIntentContinuation?.(continuation)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        recoveryIntentActionError = null;
        open = false;
        render();
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') recoveryIntentContinuation = null;
      recoveryIntentActionError = result === 'missing'
        ? 'That paused return no longer matches this server or work area. The reminder was retired.'
        : 'That work area can’t be opened for review right now. Finish the current navigation, then review the area again. Your current work was not changed.';
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'review-recovery-intent-server') {
      event.preventDefault();
      const continuation = recoveryIntentContinuation;
      const unresolvedReceiptReview = continuation?.phase
        === 'awaiting_review_outcome'
        && continuation.reviewTarget === 'server'
        && continuation.serverControlOutcome !== undefined
        && isUnresolvedServerControlActionOutcome(
          continuation.serverControlOutcome,
        );
      if (
        continuation === null
        || !(
          continuation.phase === 'failed'
          || (
            continuation.phase === 'verification_interrupted'
            && continuation.reviewTarget === 'server'
          )
          || continuation.phase === 'verification_handoff'
          || unresolvedReceiptReview
        )
        || continuation.remediation !== 'escalated'
      ) return;
      let result: 'started' | 'missing' | 'unavailable' = 'unavailable';
      try {
        result = opts.onReviewRecoveryIntentServer?.(continuation)
          ?? 'unavailable';
      } catch {
        result = 'unavailable';
      }
      if (result === 'started') {
        recoveryIntentActionError = null;
        open = false;
        render();
        focusAttentionTrigger();
        return;
      }
      if (result === 'missing') recoveryIntentContinuation = null;
      const canReviewAreaInstead =
        (
          continuation.phase === 'failed'
          || continuation.reviewTarget === 'area'
          || unresolvedReceiptReview
        )
        && opts.onReviewRecoveryIntentContinuation !== undefined;
      recoveryIntentActionError = result === 'missing'
        ? 'That paused return no longer matches this server or work area. The reminder was retired.'
        : canReviewAreaInstead
          ? `That server can’t be opened from Account right now. The saved return is unchanged; review ${continuation.areaLabel} instead, or stop recovery when you are ready.`
          : 'That server can’t be opened from Account right now. The saved return is unchanged; keep it for later, or stop recovery when you are ready.';
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'dismiss-recovery-intent-continuation') {
      event.preventDefault();
      if (recoveryIntentContinuation === null) return;
      recoveryIntentContinuation = null;
      recoveryIntentActionError = null;
      try {
        opts.onDismissRecoveryIntentContinuation?.();
      } catch {
        // The explicit in-memory dismissal still wins if storage is denied.
      }
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'dismiss-connection-recovery-review') {
      event.preventDefault();
      closeAttention(true);
      return;
    }
    if (action === 'retry-connection-recovery-review') {
      event.preventDefault();
      if (connectionRecoveryReview?.phase !== 'retryable') return;
      void refreshConnectionRecoveries();
      render();
      focusAttentionDialog();
      return;
    }
    if (action === 'approval-decide-server') {
      event.preventDefault();
      const approvalId = actionEl.getAttribute('data-approval-id');
      const decision = actionEl.getAttribute('data-decision');
      if (
        approvalId !== null
        && (decision === 'approve' || decision === 'reject')
      ) {
        void resolveApproval(approvalId, decision);
      }
      return;
    }
    if (action === 'gateway-ask-take-over') {
      event.preventDefault();
      const askId = actionEl.getAttribute('data-ask-id');
      if (askId !== null) void takeOverGatewayAsk(askId);
      return;
    }
    if (action === 'gateway-ask-answer') {
      event.preventDefault();
      // D-188 — an answer the pause holds back is shown, not sent.
      if (actionEl.getAttribute(ATTENTION_GATEWAY_ASK_PAUSED_OPTION_ATTR) !== null) return;
      const askId = actionEl.getAttribute('data-ask-id');
      const optionId = actionEl.getAttribute('data-option-id');
      if (askId === null || optionId === null || resolvingAsks.has(askId)) return;
      const ask = asks.find((candidate) => candidate.ask_id === askId);
      const option = ask?.options.find((candidate) => candidate.id === optionId);
      if (armedAnswers.get(askId) !== optionId) {
        armedAnswers.delete(askId);
        if (ask !== undefined && option !== undefined && askConfirmWords(ask, option) !== undefined) {
          armedAnswers.set(askId, optionId);
          render();
          focusAction({ 'data-action': 'gateway-ask-answer', 'data-ask-id': askId, 'data-option-id': optionId });
          return;
        }
      }
      // Confirmed, it stays so while it is sent: one that fails is tried again from the same button.
      void submitGatewayAsk(askId, optionId);
      return;
    }
    // R20 — a gate that asks twice arms an inline confirm here (replacing the old
    // hollow expand-approval route): Approve → arm, Cancel → disarm, Confirm
    // routes back through `approval-decide-server` with decision=approve.
    if (action === 'approval-arm') {
      event.preventDefault();
      const approvalId = actionEl.getAttribute('data-approval-id');
      if (approvalId !== null && !resolving.has(approvalId)) {
        armedApprovals.add(approvalId);
        render();
        focusAction({
          'data-action': 'approval-decide-server',
          'data-approval-id': approvalId,
          'data-decision': 'approve',
        });
      }
      return;
    }
    if (action === 'approval-disarm') {
      event.preventDefault();
      const approvalId = actionEl.getAttribute('data-approval-id');
      if (approvalId !== null && !resolving.has(approvalId)) {
        armedApprovals.delete(approvalId);
        render();
        focusAction({
          'data-action': 'approval-arm',
          'data-approval-id': approvalId,
        });
      }
      return;
    }
    if (
      action === 'open-chat-plan'
      || action === 'open-ask-record'
      || action === 'open-approvals'
      || action === 'open-connections'
      || action === 'open-connection-recovery'
    ) {
      // Do not prevent the anchor's default hash navigation. Closing the
      // overlay on the next microtask leaves the activation target mounted
      // through the browser's default action, then reveals the destination.
      dismissConnectionRecoveryReview();
      open = false;
      void Promise.resolve().then(render);
      return;
    }
    if (action === 'chat-plan-decide') {
      event.preventDefault();
      const planId = actionEl.getAttribute('data-plan-id');
      const decision = actionEl.getAttribute('data-decision');
      if (planId !== null && (decision === 'approve' || decision === 'reject')) {
        const plan = planList().find((candidate) => candidate.plan_id === planId);
        if (decision === 'approve' && plan?.payload_available === false) return;
        void resolvePlan(planId, decision);
      }
      return;
    }
    if (action === 'dismiss-chat-plan-resolution') {
      event.preventDefault();
      const planId = actionEl.getAttribute('data-plan-id');
      if (
        planId !== null
        && opts.chatPlans?.dismissResolution !== undefined
      ) {
        opts.chatPlans.dismissResolution(planId);
        focusAttentionDialog();
      }
    }
  };

  const onDocumentClick = (event: MouseEvent): void => {
    if (!open) return;
    if (ignoreOutsideClickUntilNextTask) return;
    // Opening rebuilds the button before this same click finishes bubbling.
    // `event.target` is therefore detached by the time document sees it, but
    // the browser's original composed path still proves the click came from
    // this attention host.
    if (event.composedPath?.().includes(topbar)) return;
    const containable = topbar as unknown as {
      contains?: (candidate: Node) => boolean;
    };
    if (
      event.target !== null
      && containable.contains?.(event.target as Node) === true
    ) {
      return;
    }
    closeAttention(false);
  };

  const onDocumentFocusin = (event: FocusEvent): void => {
    if (!open) return;
    const dialog = queryTopbar(`[${ATTENTION_DIALOG_ATTR}]`);
    if (
      event.target !== null
      && dialog?.contains(event.target as Node) === true
    ) {
      if (focusLeaveTimer !== null) {
        globalThis.clearTimeout(focusLeaveTimer);
        focusLeaveTimer = null;
      }
      return;
    }
    if (focusLeaveTimer !== null) globalThis.clearTimeout(focusLeaveTimer);
    // Let a pointer gesture finish its click before dismissing. In particular,
    // focusing the bell on pointerdown must not close and then reopen the
    // popover when the bell's click handler runs. Keyboard focus departure has
    // no following click, so the next task closes while preserving its target.
    focusLeaveTimer = globalThis.setTimeout(() => {
      focusLeaveTimer = null;
      if (!open) return;
      const currentDialog = queryTopbar(`[${ATTENTION_DIALOG_ATTR}]`);
      const activeElement = (
        doc as unknown as { activeElement?: HTMLElement | null }
      ).activeElement;
      if (
        activeElement !== null
        && activeElement !== undefined
        && currentDialog?.contains(activeElement as Node) === true
      ) return;
      closeAttention(false);
    }, 0);
  };

  const onDocumentKeydown = (event: KeyboardEvent): void => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeAttention(true);
  };

  topbar.addEventListener('click', onClick);
  doc.addEventListener('click', onDocumentClick);
  const onVisibilityChange = (): void => {
    if (doc.hidden) stopReviewTimer();
    else void refreshAsks();
  };
  doc.addEventListener('visibilitychange', onVisibilityChange);
  doc.addEventListener('focusin', onDocumentFocusin);
  doc.addEventListener('keydown', onDocumentKeydown);
  if (opts.onApprovalChanged !== undefined) {
    unsubscribers.push(opts.onApprovalChanged(onApprovalChanged));
  }
  if (opts.subscribe !== undefined) {
    unsubscribers.push(
      opts.subscribe('approval', () => {
        if (disposed) return;
        approvalPendingCountOverride = null;
        void refreshApprovals();
      }),
    );
    unsubscribers.push(
      opts.subscribe('notification.ask', () => {
        if (disposed) return;
        void refreshAsks();
      }),
    );
    // D-410 slice 10, part 3 — an ask listed with no notice anywhere counts here too.
    unsubscribers.push(
      opts.subscribe('notification.ask_listed', () => {
        if (disposed) return;
        void refreshAsks();
      }),
    );
    unsubscribers.push(
      opts.subscribe('notification.ask_closed', () => {
        if (disposed) return;
        void refreshAsks();
      }),
    );
    // D-410 part 5b — an ask in an AI automation's case shows the case as it stands (a lead's card offers Take over
    // only while the case is the automation's). A case taken over in its Chat with nothing waiting in it closes no ask,
    // so its own change re-reads the asks when one listed is in that case; any other case's change reads nothing.
    unsubscribers.push(
      opts.subscribe('ai_automation.case_changed', (event) => {
        if (disposed) return;
        if (asks.some((ask) => ask.ai_automation?.case_id === event.case_id)) void refreshAsks();
      }),
    );
  }
  // Re-render for snapshot state and live-map changes. Prune resolve guards
  // after authoritative reconciliation removes the row.
  if (opts.chatPlans !== undefined) {
    unsubscribers.push(
      opts.chatPlans.subscribe(() => {
        if (disposed) return;
        const live = new Set(planList().map((p) => p.plan_id));
        for (const id of [...resolvingPlans]) {
          if (!live.has(id)) resolvingPlans.delete(id);
        }
        if (
          planResolveErrorPlanId !== null
          && !live.has(planResolveErrorPlanId)
        ) {
          planResolveError = null;
          planResolveErrorPlanId = null;
        }
        render();
      }),
    );
  }
  if (opts.subscribeConnectionRecovery !== undefined) {
    unsubscribers.push(
      opts.subscribeConnectionRecovery(() => {
        if (disposed) return;
        void refreshConnectionRecoveries();
      }),
    );
  }
  render();
  startApprovalSubscription();
  void refreshApprovals();
  void refreshAsks();
  void refreshConnectionRecoveries();
  if (open) {
    void Promise.resolve().then(() => {
      if (!disposed && open) focusAttentionDialog();
    });
  }

  // Re-arm the one-shot `approval.subscribe` on every reconnect (a restarted
  // server kept no subscription record; a failed boot-time subscribe left a
  // stale `liveError`) + refresh both queues to catch what changed offline.
  if (opts.reconnect !== undefined) {
    unsubscribers.push(
      opts.reconnect(() => {
        if (disposed) return;
        // resetSeqBaseline: adopt the re-subscribe snapshot's seq so a restarted
        // server's low post-restart events aren't dropped against the stale
        // pre-restart high-water.
        startApprovalSubscription({ resetSeqBaseline: true });
        void refreshApprovals();
        void refreshAsks();
        void refreshConnectionRecoveries();
      }),
    );
  }

  return {
    getApprovals: () => approvals,
    getAsks: () => asks,
    getConnectionRecoveries: () => connectionRecoveries,
    getInactiveConnectionRecoveryHints: () =>
      inactiveConnectionRecoveryHints,
    isOpen: () => open,
    hasInFlightWork: () =>
      !disposed
      && (
        resolving.size > 0
        || resolvingAsks.size > 0
        || resolvingPlans.size > 0
      ),
    open: () => openAttention(true),
    refreshApprovals,
    refreshAsks,
    refreshConnectionRecoveries,
    setConnectionRecoveryProfileLabel: (label) => {
      if (connectionRecoveryProfile === null) return;
      const normalized = label.trim();
      if (normalized.length === 0) return;
      connectionRecoveryProfile = {
        ...connectionRecoveryProfile,
        label: normalized,
      };
      connectionRecoveries = connectionRecoveries.map((recovery) => ({
        ...recovery,
        serverProfileLabel: normalized,
      }));
      if (connectionRecoveryReview !== null) {
        connectionRecoveryReview = {
          ...connectionRecoveryReview,
          serverProfileLabel: normalized,
        };
      }
      render();
    },
    setInactiveConnectionRecoveryHints: (hints) => {
      const normalized = normalizeInactiveConnectionRecoveryHints(hints);
      const unchanged = normalized.length === inactiveConnectionRecoveryHints.length
        && normalized.every((hint, index) => {
          const current = inactiveConnectionRecoveryHints[index];
          return current !== undefined
            && current.serverProfileId === hint.serverProfileId
            && current.serverProfileLabel === hint.serverProfileLabel
            && current.observedAt === hint.observedAt;
        });
      if (unchanged) return;
      inactiveConnectionRecoveryHints = normalized;
      if (
        inactiveRecoveryActionError !== null
        && !inactiveConnectionRecoveryHints.some((hint) =>
          hint.serverProfileId === inactiveRecoveryActionError?.profileId)
      ) inactiveRecoveryActionError = null;
      render();
    },
    setRecoveryExcursionReturn: (value) => {
      const normalized = normalizeRecoveryExcursionReturn(value);
      if (
        normalized?.serverProfileId === recoveryExcursionReturn?.serverProfileId
        && normalized?.serverProfileLabel
          === recoveryExcursionReturn?.serverProfileLabel
      ) return;
      recoveryExcursionReturn = normalized;
      if (
        inactiveRecoveryActionError !== null
        && normalized?.serverProfileId !== inactiveRecoveryActionError.profileId
      ) inactiveRecoveryActionError = null;
      render();
    },
    getRecoveryExcursionReturn: () => recoveryExcursionReturn,
    setRecoveryIntentContinuation: (value) => {
      const normalized = normalizeRecoveryIntentContinuation(value);
      if (
        normalized?.serverProfileId
          === recoveryIntentContinuation?.serverProfileId
        && normalized?.serverProfileLabel
          === recoveryIntentContinuation?.serverProfileLabel
        && normalized?.landingHash === recoveryIntentContinuation?.landingHash
        && normalized?.areaLabel === recoveryIntentContinuation?.areaLabel
        && normalized?.intent === recoveryIntentContinuation?.intent
        && normalized?.phase === recoveryIntentContinuation?.phase
        && normalized?.remediation
          === recoveryIntentContinuation?.remediation
        && (normalized?.reviewTarget ?? null)
          === (recoveryIntentContinuation?.reviewTarget ?? null)
        && (normalized?.interruptionReason ?? null)
          === (recoveryIntentContinuation?.interruptionReason ?? null)
        && (normalized?.serverControlOutcome?.action ?? null)
          === (recoveryIntentContinuation?.serverControlOutcome?.action
            ?? null)
        && (normalized?.serverControlOutcome?.phase ?? null)
          === (recoveryIntentContinuation?.serverControlOutcome?.phase
            ?? null)
        && (normalized?.serverControlOutcome?.currentState ?? null)
          === (recoveryIntentContinuation?.serverControlOutcome?.currentState
            ?? null)
        && (normalized?.serverCurrentState?.state ?? null)
          === (recoveryIntentContinuation?.serverCurrentState?.state ?? null)
        && (normalized?.deferredAt ?? null)
          === (recoveryIntentContinuation?.deferredAt ?? null)
        && (normalized?.expiresAt ?? null)
          === (recoveryIntentContinuation?.expiresAt ?? null)
      ) return;
      recoveryIntentContinuation = normalized;
      if (normalized !== null) {
        recoveryIntentExpiryHandoff = null;
        recoveryIntentExpiryReviewStarted = false;
      }
      recoveryIntentActionError = null;
      render();
    },
    completeRecoveryIntentContinuation: () => {
      recoveryIntentContinuation = null;
      recoveryIntentActionError = null;
      open = false;
      render();
    },
    getRecoveryIntentContinuation: () => recoveryIntentContinuation,
    setRecoveryIntentExpiryHandoff: (value) => {
      const normalized = normalizeRecoveryIntentExpiryHandoff(value);
      // A consumed cross-route action can leave the adapter's local item null
      // before the shell publishes its eventual outcome. An explicit clear is
      // still authoritative even when the presentation is already null.
      if (normalized === null) recoveryIntentExpiryReviewStarted = false;
      if (
        normalized?.serverProfileId
          === recoveryIntentExpiryHandoff?.serverProfileId
        && normalized?.serverProfileLabel
          === recoveryIntentExpiryHandoff?.serverProfileLabel
        && normalized?.landingHash
          === recoveryIntentExpiryHandoff?.landingHash
        && normalized?.areaLabel === recoveryIntentExpiryHandoff?.areaLabel
        && normalized?.deferredAt
          === recoveryIntentExpiryHandoff?.deferredAt
        && normalized?.expiredAt
          === recoveryIntentExpiryHandoff?.expiredAt
        && normalized?.phase === recoveryIntentExpiryHandoff?.phase
        && (normalized?.retryReason ?? null)
          === (recoveryIntentExpiryHandoff?.retryReason ?? null)
        && (normalized?.diagnosisTarget ?? null)
          === (recoveryIntentExpiryHandoff?.diagnosisTarget ?? null)
        && (normalized?.closureTarget ?? null)
          === (recoveryIntentExpiryHandoff?.closureTarget ?? null)
        && (normalized?.checkBlocker ?? null)
          === (recoveryIntentExpiryHandoff?.checkBlocker ?? null)
      ) return;
      recoveryIntentExpiryHandoff = normalized;
      if (normalized?.phase === 'ready') {
        recoveryIntentExpiryReviewStarted = false;
      }
      if (normalized !== null) recoveryIntentContinuation = null;
      recoveryIntentActionError = null;
      render();
    },
    getRecoveryIntentExpiryHandoff: () => recoveryIntentExpiryHandoff,
    whenLoaded: async () => {
      await Promise.all([
        pendingApprovalLoad,
        pendingAskLoad,
        pendingConnectionRecoveryLoad,
        pendingSubscribe,
        opts.chatPlans?.whenLoaded?.() ?? Promise.resolve(),
      ]);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (outsideClickEnableTimer !== null) {
        globalThis.clearTimeout(outsideClickEnableTimer);
        outsideClickEnableTimer = null;
      }
      ignoreOutsideClickUntilNextTask = false;
      if (focusLeaveTimer !== null) {
        globalThis.clearTimeout(focusLeaveTimer);
        focusLeaveTimer = null;
      }
      topbar.removeEventListener('click', onClick);
      doc.removeEventListener('click', onDocumentClick);
      stopReviewTimer();
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      doc.removeEventListener('focusin', onDocumentFocusin);
      doc.removeEventListener('keydown', onDocumentKeydown);
      for (const unsub of unsubscribers) {
        try {
          unsub();
        } catch {
          // Route-independent teardown is best effort; DOM removal continues.
        }
      }
      unsubscribers.length = 0;
      try {
        opts.host.removeChild(topbar);
      } catch {
        try {
          topbar.remove();
        } catch {
          // Detached fake DOMs can throw. The host is already inert.
        }
      }
      try {
        opts.host.removeChild(planResolutionAnnouncer);
      } catch {
        try {
          planResolutionAnnouncer.remove();
        } catch {
          // Detached fake DOMs can throw. The announcer is already inert.
        }
      }
      try {
        opts.host.removeChild(errorAnnouncer);
      } catch {
        try {
          errorAnnouncer.remove();
        } catch {
          // Detached fake DOMs can throw. The announcer is already inert.
        }
      }
      try {
        opts.host.removeChild(recoveryReturnAnnouncer);
      } catch {
        try {
          recoveryReturnAnnouncer.remove();
        } catch {
          // Detached fake DOMs can throw. The announcer is already inert.
        }
      }
    },
  };
};
