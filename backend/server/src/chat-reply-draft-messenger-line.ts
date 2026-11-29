/** D-408 slice 7 — the line a Telegram or Slack answer ends with when it is a reply draft.
 *
 *  The answer's text is the reply itself: it becomes the draft's body when the owner saves it, so this line is added
 *  where the answer goes out and never stored. Where the messenger bridge carries the answer (Telegram, Slack,
 *  Discord), a reply to it can be read, so the line asks for the owner's own step (slice 7c): reply "Save" to keep it
 *  as a draft, in Recued and in the mailbox. Elsewhere it says where to save it in Recued. With the server's public
 *  address it links to the conversation, where the answer carries "Save as reply draft" too.
 *
 *  ⛔ It names the mailbox only when the mailbox can take a copy (`mailboxCopy`). Driven against the real Gmail test
 *  account (`d-408-vendor-drafts.mjs`, 2026-11-28), whose grant is read and send only, the line promised "in Recued and
 *  in your mailbox" and Save then had to say there was no copy. Unknown counts as no: the promise is the smaller one. */
import { chatMailReplyDraftOf } from '@recued/contracts';

export const messengerReplyDraftLine = (
  draft: unknown, sessionId: string, publicBaseUrl: string | null, save?: 'message' | 'thread', mailboxCopy = false,
): string => {
  const target = chatMailReplyDraftOf(draft);
  if (!target) return '';
  const about = `${target.subject ? `“${target.subject}”` : 'the email'}${target.from ? ` from ${target.from}` : ''}`;
  const where = publicBaseUrl ? `${publicBaseUrl.replace(/\/+$/, '')}/#chat/session/${encodeURIComponent(sessionId)}` : null;
  if (save !== undefined) {
    return `\n\nA reply to ${about}. Reply Save ${save === 'thread' ? 'in this thread' : 'to this message'} to keep it as a draft`
      + `${mailboxCopy ? ', in Recued and in your mailbox' : ' in Recued'}. Nothing is sent.${where ? ` Or open it in Recued: ${where}` : ''}`;
  }
  return `\n\nA reply to ${about}. To review and send it, open this conversation in Recued and choose Save as reply draft`
    + `${where ? `: ${where}` : '.'}`;
};
