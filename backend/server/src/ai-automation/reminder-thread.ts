/** A reminder's place in its email thread, as an invoice's (12b) and a rent's (12e) case keep it.
 *
 *  A client answers a reminder in its thread, and the case has to know that thread to hear them: the next reminder
 *  must not go past an answer. The thread is learned when the reminder is SENT. Its copy landing back in the mailbox
 *  says it too, but only where the mailbox reads its sent mail: an IMAP account set to read its inbox alone never sees
 *  one, and a customer who had written "I've paid" got the next reminder (found 2026-12-24).
 *
 *  Spec: D-410 §7.5. */
import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { mailChatAnswerReferences } from '../mail-chat-door/answers.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import type { AiAutomationCaseDetails, AiAutomationStore } from './ai-automation-store.js';

/** The reminder the next one answers, by its Message-ID and the one it answered itself. */
export interface ReminderParent { readonly rfc_message_id?: string; readonly in_reply_to?: string }

/** The case's newest reminder: as its send named it, else as its copy landed. Null: none is known. */
export const reminderParentOf = (
  details: Pick<AiAutomationCaseDetails, 'reminder_sent' | 'reminder_mail'>,
  readMail: (ref: { readonly slug: string; readonly record_id: string }) => ReminderParent | null,
): ReminderParent | null => {
  const { reminder_sent: sent, reminder_mail: mail } = details;
  if (sent !== undefined) {
    return { rfc_message_id: sent.message_id, ...(sent.in_reply_to !== undefined ? { in_reply_to: sent.in_reply_to } : {}) };
  }
  return mail === undefined ? null : readMail(mail);
};

/** A Message-ID, without its brackets. Undefined for an id of the provider's own (Gmail's send gives no Message-ID). */
const messageIdOf = (id: string): string | undefined => /^<?([^<>\s@]+@[^<>\s@]+)>?$/u.exec(id)?.[1];

/** What the next reminder is sent with, from the mailbox `from`, to answer `parent` in the case's thread. An IMAP thread
 *  is named by its first message, so that one stays first in the chain: with the last two alone, the fourth reminder
 *  began a thread of its own. The provider is told the thread only in the mailbox that thread is in: another refuses it. */
export const reminderAnswers = (
  details: Pick<AiAutomationCaseDetails, 'slug' | 'thread_id'>, parent: ReminderParent | null, from: string,
): Pick<MailSendInput, 'in_reply_to' | 'references' | 'thread_id'> => {
  const first = details.thread_id === null ? undefined : messageIdOf(details.thread_id);
  return {
    ...(parent?.rfc_message_id !== undefined
      ? { in_reply_to: `<${parent.rfc_message_id}>`,
        // Nearest first, as it reads them.
        references: mailChatAnswerReferences([parent.in_reply_to, first].filter((id) => id !== undefined), parent.rfc_message_id) }
      : {}),
    ...(details.thread_id !== null && details.slug === from ? { thread_id: details.thread_id } : {}),
  };
};

/** What a case keeps of a reminder that went from `slug`, answering `parent`. Undefined where the send named no thread
 *  (an earlier attempt that had gone): its copy says it once it lands. `sent` null: the send gave no Message-ID, so its
 *  copy says which one the next answers, never an older reminder. */
export const reminderSentOf = (
  slug: string, sent: MailSendResult, parent: ReminderParent | null,
): Parameters<AiAutomationStore['reminderLanded']>[1] | undefined => {
  const { thread_id } = sent;
  if (thread_id === undefined || thread_id === '') return undefined;
  const message_id = messageIdOf(sent.message_id);
  return {
    thread_key: mailThreadLinkKey({ slug, thread_id, seed_record_id: sent.source_id }), slug, thread_id,
    sent: message_id === undefined ? null
      : { message_id, ...(parent?.rfc_message_id !== undefined ? { in_reply_to: parent.rfc_message_id } : {}) },
  };
};
