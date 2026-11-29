import { chatMailRefsOf, type ChatMailRef } from './chat-mail-refs.js';
import { deriveReplyValues } from './mail-compose/reply-context.js';
import {
  normalizeMailReplyMessageId, type MailConversationRequest, type MailConversationScope, type MailConversationSnapshot,
  type MailMessageRef, type MailMessageSnapshot,
} from './mail-compose/message.js';
import type { MailDraftContent } from './mail-drafts.js';

/** The verified target of a proposed reply. The assistant message holds the reply text. */
export interface ChatMailReplyDraft extends ChatMailRef {
  readonly conversation: MailConversationScope;
  readonly original_message_id: string;
  readonly received_at: number;
  /** The answer that first proposed this reply. A branch copies the answer under a new message id and keeps
   *  this one, so saving the reply from the original Chat or from any branch of it opens one draft. Absent on
   *  the answer that proposed it, whose own message id is the proposal. */
  readonly proposal_id?: string;
}

const PROPOSAL_ID_MAX = 512;

export const chatMailReplyDraftOf = (value: unknown): ChatMailReplyDraft | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const [ref] = chatMailRefsOf([value]);
  const original = normalizeMailReplyMessageId(row.original_message_id);
  if (!ref || ref.received_at === undefined || !original || !row.conversation
    || typeof row.conversation !== 'object' || Array.isArray(row.conversation)) return undefined;
  const { thread_id, incarnation } = row.conversation as Record<string, unknown>;
  if ((thread_id !== null && (typeof thread_id !== 'string' || !thread_id.trim() || thread_id.length > 4096))
    || typeof incarnation !== 'string' || !incarnation.trim() || incarnation.length > 256) return undefined;
  const proposal = row.proposal_id;
  const proposal_id = typeof proposal === 'string' && proposal.trim() && proposal.length <= PROPOSAL_ID_MAX ? proposal : undefined;
  if (proposal !== undefined && proposal_id === undefined) return undefined;
  return { ...ref, received_at: ref.received_at, original_message_id: original, conversation: { thread_id, incarnation },
    ...(proposal_id !== undefined ? { proposal_id } : {}) };
};

/** D-408 — how a reply draft's target is read again before it is saved: the email as Mail reads it, and its
 *  conversation. The app reads them over its paired connection; the server reads them directly (a Telegram "Save"). */
export interface ChatMailReplyCallers {
  get(input: MailMessageRef): Promise<MailMessageSnapshot>;
  conversation(input: MailConversationRequest): Promise<MailConversationSnapshot>;
}

/** The answer a reply draft is saved from. */
export interface ChatMailReplyAnswer {
  readonly id: string;
  readonly role: string;
  readonly target_server?: unknown;
  readonly content: string;
  readonly mail_reply_draft?: unknown;
}

export interface VerifiedChatMailReply {
  readonly target: ChatMailReplyDraft;
  readonly original: MailMessageSnapshot;
  readonly values: ReturnType<typeof deriveReplyValues>;
  /** The conversation holds an email newer than the one the answer replies to. */
  readonly newerMessage: boolean;
}

/** D-408 — the answer's reply target, read again: the same email, mailbox and conversation the answer was written for.
 *  Undefined when `isCurrent` turns false while it reads; otherwise it throws, in words to show the owner. */
export const verifyChatMailReplyTarget = async (
  message: ChatMailReplyAnswer, mail: ChatMailReplyCallers, isCurrent: () => boolean = () => true,
): Promise<VerifiedChatMailReply | undefined> => {
  const target = chatMailReplyDraftOf(message.mail_reply_draft);
  if (!target || message.role !== 'assistant' || message.target_server !== 'self' || !message.content.trim()) {
    throw new Error('The proposed reply could not be confirmed.');
  }

  const { slug, record_id, conversation } = target;
  const original = await mail.get({ slug, record_id, conversation });
  if (!isCurrent()) return undefined;
  if (original.slug !== slug || original.record_id !== record_id || original.received_at !== target.received_at) {
    throw new Error('The original email changed. Open it from Mail and ask Chat for a fresh reply.');
  }
  const reply = original.reply;
  if (!reply) throw new Error(original.reply_unavailable_reason || 'Reply is unavailable for this email.');
  const address = reply.mailbox_address?.trim().toLowerCase();
  if (!address || reply.original_source_id !== slug || original.reply_draft_message_id !== target.original_message_id
    || normalizeMailReplyMessageId(reply.original_message.id) !== target.original_message_id) {
    throw new Error('The original email could not be verified for this draft. Open it again from Mail.');
  }
  const thread = await mail.conversation({ slug, record_id, expected_thread_id: conversation.thread_id,
    expected_incarnation: conversation.incarnation });
  if (!isCurrent()) return undefined;
  if (thread.slug !== slug || thread.anchor.record_id !== record_id || thread.anchor.received_at !== target.received_at
    || thread.thread_id !== conversation.thread_id || thread.incarnation !== conversation.incarnation
    || thread.mailbox_address.trim().toLowerCase() !== address) {
    throw new Error('The conversation or mailbox changed. Open the original email again from Mail.');
  }
  const newerMessage = thread.messages.some(item => item.received_at > target.received_at
    || (item.received_at === target.received_at && item.record_id > record_id));
  return { target, original, values: deriveReplyValues(reply), newerMessage };
};

/** D-408 — the saved draft a verified reply becomes: to the email's own reply address (its Reply-To, else its sender),
 *  in its thread, with the answer as its body. The recipients come from the email, never from the model. */
export const chatMailReplyDraftContent = (verified: VerifiedChatMailReply, body: string): MailDraftContent => ({
  sender_mail_instance: verified.target.slug, to: [...verified.values.to], subject: verified.values.subject, body,
  body_format: 'text', in_reply_to: verified.target.original_message_id, references: [...(verified.values.references ?? [])],
});

/** D-408 — one saved draft per proposed reply: across repeated saves, reloads and a branch of the Chat (a copied
 *  answer names the answer that first proposed it), and whether it is saved in the app or from a messenger. */
export const chatMailReplyDraftKey = (message: Pick<ChatMailReplyAnswer, 'id'>, target: Pick<ChatMailReplyDraft, 'proposal_id'>): string =>
  `chat-reply:${target.proposal_id ?? message.id}`;
