/** Owner-started drafting and body rewrites in the shared composer. */

import {
  MAIL_COMPOSE_REWRITE_ACTIONS,
  MAIL_DRAFT_BRIEF_MAX,
  type MailComposeAiAction,
  type MailComposeModelSlot,
  type MailComposeMode,
  type MailComposeRewriteAction,
} from '@recued/contracts';
import { e } from '../template.js';

export interface AiAssistSidebarProps {
  context?: { label: string; href: string };
  /** Sending and rewriting are mutually exclusive draft mutations. */
  submitting: boolean;
  /** The one transformation awaiting its governed execute response. */
  busyAction?: MailComposeAiAction | null;
  brief?: string;
  draftModels?: readonly { id: MailComposeModelSlot; label: string }[];
  draftModelSlot?: MailComposeModelSlot;
  mode?: MailComposeMode;
  hasBody?: boolean;
  refineOpen?: boolean;
  open?: boolean;
  draftUnavailableReason?: string | null;
  /** Owner-facing failure/local conflict copy. */
  error?: string | null;
  /** Whether the host still holds a safely-applicable one-step undo. */
  canUndo?: boolean;
  /** D-408 — offer "Ask Chat about this draft": a reply goes to its email's thread Chat, which can revise it. */
  askChat?: boolean;
  askChatBusy?: boolean;
}

const AI_ACTION_LABELS: Readonly<Record<MailComposeRewriteAction, string>> = {
  'rewrite-formal': 'Make formal',
  'rewrite-friendly': 'Make friendly',
  polish: 'Polish',
};

const busyLabel = (action: MailComposeRewriteAction): string =>
  action === 'polish' ? 'Polishing…' : 'Rewriting…';

export const mailComposeDraftLabel = (hasBody: boolean): string =>
  hasBody ? 'Revise with AI' : 'Draft with AI';

export const renderAiAssistSidebar = (props: AiAssistSidebarProps): string => {
  const busyAction = props.busyAction ?? null;
  const disabled = props.submitting === true || busyAction !== null;
  const disabledAttr = disabled ? ' disabled aria-disabled="true"' : '';
  const drafting = busyAction === 'compose' || busyAction === 'draft-reply';
  const draftLabel = drafting ? props.hasBody ? 'Revising…' : 'Drafting…' : mailComposeDraftLabel(props.hasBody === true);
  const buttons = MAIL_COMPOSE_REWRITE_ACTIONS.map((action) => {
    const active = busyAction === action;
    const ariaBusy = active ? ' aria-busy="true"' : '';
    return `
      <button
        type="button"
        class="mail-compose-ai-action"
        data-action="mail-compose-ai-${e(action)}"${disabledAttr}${ariaBusy}
      >${e(active ? busyLabel(action) : AI_ACTION_LABELS[action])}</button>
    `;
  }).join('');
  const error = props.error
    ? `<p class="mail-compose-ai-error" role="alert">${e(props.error)}</p>`
    : '';
  const undo = props.canUndo === true
    ? `<button type="button" class="mail-compose-ai-undo" data-action="mail-compose-ai-undo"${disabledAttr}>Undo last AI change</button>`
    : '';
  return `
    <details class="mail-compose-ai" data-mail-compose-ai${props.open ? ' open' : ''}>
      <summary data-mail-compose-disclosure="ai-assist">AI assist</summary>
      <aside class="mail-compose-ai-assist" aria-label="AI assist">
      ${props.context ? `<p class="mail-compose-ai-help" data-mail-compose-contact-context>Drafting for <a href="${e(props.context.href)}">${e(props.context.label)}</a>.</p>` : ''}
      <label class="mail-compose-ai-brief-label">${props.mode === 'reply' ? 'What should your reply say?' : 'What should this email say?'}
        <textarea data-mail-compose-ai-brief rows="4" maxlength="${MAIL_DRAFT_BRIEF_MAX}"${disabledAttr}>${e(props.brief ?? '')}</textarea>
      </label>
      ${props.draftModels?.length ? `<label class="mail-compose-ai-model">Model
        <select data-mail-compose-ai-model${disabledAttr}>
          <option value="">Automatic</option>
          ${props.draftModels.map(model => `<option value="${model.id}"${model.id === props.draftModelSlot ? ' selected' : ''}>${e(model.label)}</option>`).join('')}
        </select>
      </label>` : ''}
      <button type="button" class="mail-compose-ai-action" data-action="mail-compose-ai-draft"${disabled || props.draftUnavailableReason ? ' disabled aria-disabled="true"' : ''}${drafting ? ' aria-busy="true"' : ''}>${draftLabel}</button>
      ${props.draftUnavailableReason ? `<p class="mail-compose-ai-help" role="status">${e(props.draftUnavailableReason)}</p>` : ''}
      ${props.askChat ? `<button type="button" class="mail-compose-ai-action" data-action="mail-compose-ai-chat"${disabled || props.askChatBusy ? ' disabled aria-disabled="true"' : ''}${props.askChatBusy ? ' aria-busy="true"' : ''}>${props.askChatBusy ? 'Opening Chat…' : 'Ask Chat about this draft'}</button>
      <p class="mail-compose-ai-help">Saves this draft and opens the Chat for this conversation. An answer there can update the draft.</p>` : ''}
      <details class="mail-compose-refine" data-mail-compose-refine${props.hasBody ? '' : ' hidden'}${props.refineOpen ? ' open' : ''}>
        <summary data-mail-compose-disclosure="refine">Refine draft</summary>
        <div class="mail-compose-ai-actions">${buttons}</div>
      </details>
      ${error}
      ${undo}
      </aside>
    </details>
  `;
};
