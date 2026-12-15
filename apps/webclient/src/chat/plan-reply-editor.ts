/** D-410 slice 4a, part 2 — an AI automation's held reply, changed as part of approving it (§1.1, §15.5): its card in
 *  the case's Chat shows the reply whole, in a field, and saying yes sends what the field holds. Left as proposed,
 *  nothing more is sent with the yes, and the reply goes as the automation wrote it. A reply the owner changes is
 *  theirs (§7): it settles the email it answers, as the automation's would.
 *
 *  This is what an ask's "Change it in Chat" and a message's "To change it first, open the chat" lead to: before it,
 *  the card listed the reply as a detail and could change nothing.
 *
 *  Only a card whose server takes a change to the reply offers it (`editable_args` names `body` or a YouTube reply’s `text`): a server that does
 *  not would send the original. The server checks the change again (`chat-plan-edits.ts`), in the same words. */

import {
  AI_AUTOMATION_REPLY_BODY_MAX_CHARS, AI_AUTOMATION_REPLY_TOOL,
  DISCORD_REPLY_MAX_CHARS, DISCORD_REPLY_TOO_LONG, AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS, AI_AUTOMATION_COMMENT_REPLY_TOOL, COMMENT_REPLY_TOO_LONG,
} from '@recued/contracts';

/** The card's reply while the owner looks at it. */
export interface PlanReplyDraft {
  /** The reply as proposed, trimmed, to tell a change from none. */
  readonly proposed: string;
  readonly publicReply?: true;
  readonly discord?: true;
  /** The reply as the field holds it. */
  body: string;
  /** Why the last yes was refused, in the server's words. */
  error?: string;
}

/** The reply's host on the card, valued with its plan id. */
export const PLAN_REPLY_ATTR = 'data-chat-plan-reply';
/** The reply's field. */
export const PLAN_REPLY_FIELD_ATTR = 'data-chat-plan-reply-field';

/** What a card needs for its reply to be changed while approving it. */
interface ReplyCard {
  readonly status: string;
  readonly held?: boolean;
  readonly payload_available?: boolean;
  readonly tool: string;
  readonly editable_args?: readonly string[];
  readonly args: unknown;
}

const bodyOf = (args: unknown, field: 'body' | 'text'): string | undefined => {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const body = (args as Record<string, unknown>)[field];
  return typeof body === 'string' ? body : undefined;
};

/** The card may change the reply while approving it: an AI automation's held reply whose server says so, still
 *  waiting for its answer. */
export const planReplyEditable = (card: ReplyCard): boolean =>
  card.status === 'proposed'
  && card.held === true
  && card.payload_available !== false
  && ((card.tool === AI_AUTOMATION_REPLY_TOOL && card.editable_args?.includes('body') === true && bodyOf(card.args, 'body') !== undefined)
    || (card.tool === AI_AUTOMATION_COMMENT_REPLY_TOOL && card.editable_args?.includes('text') === true && bodyOf(card.args, 'text') !== undefined));

/** The reply as proposed, in its field. */
export const planReplyDraft = (args: unknown, tool: string = AI_AUTOMATION_REPLY_TOOL): PlanReplyDraft => {
  const publicReply = tool === AI_AUTOMATION_COMMENT_REPLY_TOOL;
  const body = bodyOf(args, publicReply ? 'text' : 'body') ?? '';
  const discord = publicReply && !!args && typeof args === 'object' && 'discord_channel' in args;
  return { proposed: body.trim(), body, ...(publicReply ? { publicReply: true } : {}), ...(discord ? { discord: true } : {}) };
};

/** What the card says when the reply is cleared. The server refuses it in the same words. */
export const PLAN_REPLY_EMPTY = 'Write the reply, or say no to sending it.';
/** What the card says when the reply is longer than an email takes. The server refuses it in the same words. */
export const PLAN_REPLY_TOO_LONG = 'The reply is too long for an email; shorten it.';

/** What approving sends as the card's change: the reply when it differs from the proposal, nothing when it does not. */
export const planReplyEdit = (draft: PlanReplyDraft): { body: string } | { text: string } | { error: string } | undefined => {
  const body = draft.body.trim();
  if (body === '') return { error: PLAN_REPLY_EMPTY };
  if (draft.publicReply) {
    if (draft.discord && body.length > DISCORD_REPLY_MAX_CHARS) return { error: DISCORD_REPLY_TOO_LONG };
    if (body.length > AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS) return { error: COMMENT_REPLY_TOO_LONG };
    return body === draft.proposed ? undefined : { text: body };
  }
  if (body.length > AI_AUTOMATION_REPLY_BODY_MAX_CHARS) return { error: PLAN_REPLY_TOO_LONG };
  return body === draft.proposed ? undefined : { body };
};

const escape = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** What the card says before the reply's field. */
export const PLAN_REPLY_NOTE = 'Change the reply before you say yes, if it is not right. Saying yes sends it as shown here.';

/** Rows for a reply of `text`'s length: a short one whole, a long one in a field that scrolls, at most fourteen. */
const replyRows = (text: string): number => {
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 60)), 0);
  return Math.min(14, Math.max(4, lines));
};

/** The card's reply: a field holding it whole, with its line breaks, read-only while approving. */
export const renderPlanReplyEditor = (draft: PlanReplyDraft, idPrefix: string, busy: boolean): string =>
  `<p class="chat-plan-reply-note">${draft.discord ? 'Approving sends this reply to the original message on Discord. Mentions will not notify anyone.' : draft.publicReply ? 'Edit the reply here. Approving it posts these words publicly on YouTube.' : escape(PLAN_REPLY_NOTE)}</p>`
  + `<label class="chat-plan-reply-label" for="${idPrefix}-body">The reply</label>`
  + `<textarea id="${idPrefix}-body" class="chat-plan-reply-text" rows="${String(replyRows(draft.body))}" `
  + `${PLAN_REPLY_FIELD_ATTR}="${draft.publicReply ? 'text' : 'body'}"${busy ? ' readonly' : ''}>${escape(draft.body)}</textarea>`
  + (draft.error !== undefined ? `<p class="chat-plan-reply-error" role="alert">${escape(draft.error)}</p>` : '');

/** The reply's look, in the card's terms. */
export const PLAN_REPLY_STYLES = `
[${PLAN_REPLY_ATTR}] { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
[${PLAN_REPLY_ATTR}] .chat-plan-reply-note { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.4; }
[${PLAN_REPLY_ATTR}] .chat-plan-reply-label { font-size: 12px; font-weight: 650; color: var(--muted); }
[${PLAN_REPLY_ATTR}] .chat-plan-reply-text { box-sizing: border-box; width: 100%; min-width: 0; font: inherit; font-size: 13px;
  line-height: 1.45; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--chat-radius-control);
  background: var(--surface); color: var(--fg); resize: vertical; overflow-wrap: anywhere; }
[${PLAN_REPLY_ATTR}] .chat-plan-reply-error { margin: 0; color: var(--danger); font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
@media (max-width: 520px) {
  [${PLAN_REPLY_ATTR}] .chat-plan-reply-text { font-size: 16px; }
}
`;
