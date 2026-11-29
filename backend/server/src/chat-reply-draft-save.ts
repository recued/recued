/** D-408 slice 7c — "Save" on Telegram or Slack keeps a Chat reply as a formal draft: in Recued, and in the mailbox's
 *  own Drafts folder, where the owner's phone and desktop mail apps show it.
 *
 *  The owner (2026-11-27): "a draft is pending state copy before send (which does not necessary be reaching the
 *  mailbox), for most people it could just means an in memory working copy before send. but a formal draft still
 *  have its advantages to be built, thought I am worry that may confuse user's intention if the new tool is
 *  available". So the model gets no new tool: "draft a reply" still means the answer, the working copy. The formal
 *  draft is the owner's own step, as the app's "Save as reply draft" button is: replying exactly "Save" to that
 *  answer, from the connection's enrolled account. No model runs for it.
 *
 *  The draft is made through the kernel draft operations (`core.mail.draft.create`, then
 *  `core.mail.draft.save-to-mailbox`) as a run from the owner's Telegram or Slack chat, so the owner's switches for
 *  that chat and the server's pause apply, exactly as they would to any run from there. Its recipients come from
 *  the email (its Reply-To, else its sender), in its thread, never from the model. It is the same draft the app's
 *  button saves (`chatMailReplyDraftKey`), whichever is used first. Nothing is sent. */
import {
  chatMailReplyDraftContent, chatMailReplyDraftKey, chatMailReplyDraftOf, verifyChatMailReplyTarget,
  type ChatMailReplyCallers, type ChatMessage, type ExecutionSource, type MailDraftContent,
} from '@recued/contracts';

/** The owner's word for it, as the answer's last line asks: "Save", in any case, with a full stop or not. */
export const isSaveReplyDraftCommand = (text: string): boolean => /^save[.!]?$/iu.test(text.trim());

export interface ChatReplyDraftSaverDeps {
  readMessage(sessionId: string, messageId: string): Promise<ChatMessage | undefined>;
  mail: ChatMailReplyCallers;
  /** `core.mail.draft.create` as a run from `source`. */
  createDraft(input: { idempotency_key: string; content: MailDraftContent }, source: ExecutionSource): Promise<{ draft_id: string }>;
  /** `core.mail.draft.save-to-mailbox` as a run from `source`. */
  copyToMailbox(draftId: string, source: ExecutionSource): Promise<unknown>;
}

const codeOf = (error: unknown): unknown => (typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined);

/** Why a step was refused, in words that fit after a colon. */
const reason = (error: unknown): string => {
  const code = codeOf(error);
  if (code === 'op_not_granted') return 'saving drafts is switched off for this chat';
  const text = error instanceof Error ? error.message.trim().replace(/[.\s]+$/u, '') : '';
  return text ? text[0]!.toLowerCase() + text.slice(1) : 'it was refused';
};

/** Why the mailbox holds no copy, in the owner's words: never the account's internal name, a status code or the
 *  vendor's own text, all of which a refused copy's error carries. Driven against the real Gmail test account
 *  (`d-408-vendor-drafts.mjs`, 2026-11-28), whose grant cannot write drafts, Save answered "Your mailbox did not take a
 *  copy: mail account gmail/recueddev cannot save drafts to the mailbox. Re-enroll it with write access, …". */
const noCopy = (error: unknown): string => {
  switch (codeOf(error)) {
    case 'op_not_granted': return 'Copying drafts into your mailbox is switched off for this chat';
    case 'MAIL_DRAFT_NOT_CAPABLE': return 'Your mailbox does not let Recued save drafts there';
    case 'MAIL_DRAFT_AUTH_FAILED': return 'Your mailbox refused Recued’s sign-in';
    case 'MAIL_DRAFT_NETWORK_FAILED': return 'Your mailbox could not be reached';
    default: return 'Your mailbox refused it';
  }
};

export const createChatReplyDraftSaver = (deps: ChatReplyDraftSaverDeps) =>
  async (input: { session_id: string; message_id: string; source: ExecutionSource }): Promise<string> => {
    const message = await deps.readMessage(input.session_id, input.message_id);
    const target = chatMailReplyDraftOf(message?.mail_reply_draft);
    if (!message || message.role !== 'assistant' || !target) {
      return 'That message is not a reply draft. Reply Save to the answer that proposes your reply.';
    }
    let draftId: string;
    try {
      const verified = await verifyChatMailReplyTarget(message, deps.mail);
      if (!verified) return 'This reply could not be saved. Nothing was sent.';
      ({ draft_id: draftId } = await deps.createDraft({ idempotency_key: chatMailReplyDraftKey(message, target),
        content: chatMailReplyDraftContent(verified, message.content) }, input.source));
    } catch (error) {
      return `This reply could not be saved: ${reason(error)}. Nothing was sent.`;
    }
    try {
      await deps.copyToMailbox(draftId, input.source);
      return 'Saved as a draft, in Recued and in your mailbox’s Drafts folder. Nothing was sent.';
    } catch (error) {
      return `Saved as a draft in Recued. ${noCopy(error)}, so there is no copy there. Nothing was sent.`;
    }
  };
export type ChatReplyDraftSaver = ReturnType<typeof createChatReplyDraftSaver>;
