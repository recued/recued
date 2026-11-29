import {
  chatMailReplyDraftOf, chatMailRefsOf, MAIL_DRAFT_SOURCE_MAX,
  type AIOutput, type ChatMailReplyDraft, type ChatMessage, type MailWorkEmailRef,
} from '@recued/contracts';
import { holdsPiiAliasToken } from '@recued/transforms';
import { mailThreadIdentity, type MailThreadLocator } from './storage/mail-work-store.js';

/** Process-local callback. Recheck availability and enrollment when the governed tool runs. */
export type ReadLinkedMailThreads = () => Promise<readonly (MailThreadLocator & { mailbox_incarnation?: string })[]>;

/** Checks saved Chat linkage without reading mailbox records. */
export type ResolveLinkedMailThreads = (
  sessionId: string, pickedMail: () => Promise<readonly MailWorkEmailRef[]>,
) => Promise<ReadLinkedMailThreads | null>;

/** A branch of a branch of… stops here. Each step is one saved-link lookup. */
export const LINKED_MAIL_BRANCH_DEPTH_MAX = 32;

/** A branch is another line of thought about the same conversation, so it reads the threads its original Chat
 *  links, as well as any of its own. The thread still opens one Chat: Mail's "Chat about this" keeps the
 *  original. `branchOrigin` names the Chat a session was branched from, and the link survives the original
 *  being deleted (the thread keeps its link to that Chat's id). */
export const linkedMailThroughBranches = (
  resolve: ResolveLinkedMailThreads, branchOrigin: (sessionId: string) => string | undefined,
): ResolveLinkedMailThreads => async (sessionId, pickedMail) => {
  const readers: ReadLinkedMailThreads[] = [];
  const visited = new Set<string>();
  for (let id: string | undefined = sessionId; id !== undefined && !visited.has(id)
    && visited.size < LINKED_MAIL_BRANCH_DEPTH_MAX; id = branchOrigin(id)) {
    visited.add(id);
    const reader = await resolve(id, pickedMail);
    if (reader) readers.push(reader);
  }
  if (readers.length <= 1) return readers[0] ?? null;
  return async () => {
    const seen = new Set<string>();
    return (await Promise.all(readers.map(read => read()))).flat().filter(thread => {
      const key = JSON.stringify([mailThreadIdentity(thread), thread.mailbox_incarnation ?? null]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
};

export const LINKED_MAIL_THREADS_STATE_KEY = 'linked_mail_threads';
/** D-408 — set on a turn that was offered the reply-draft answer (`MAIL_REPLY_DRAFT_GUIDANCE`); only such a turn's
 *  answer can carry a draft. */
export const MAIL_REPLY_DRAFT_OFFER_STATE_KEY = 'mail_reply_draft_offer';
/** D-408 — when the Chat last answered (epoch ms); `mail.search {"linked_thread":true}` marks mail received after it. */
export const LINKED_MAIL_LAST_ANSWER_STATE_KEY = 'linked_mail_last_answer_at';

/** The time of the Chat's last answer with text, from its messages oldest first. The Chat's header and the model's
 *  linked-thread search both count "new" from here, so they agree. */
export const lastChatAnswerAt = (messages: readonly Pick<ChatMessage, 'role' | 'content' | 'ts'>[]): number | undefined =>
  messages.filter(message => message.role === 'assistant' && message.content.trim().length > 0).at(-1)?.ts;
export const LINKED_MAIL_THREADS_NOTE = 'This Chat has linked mail. When the request depends on the current thread, call mail.search with {"linked_thread":true}, then use mail.read for the relevant emails. Follow mail.read’s reply_parent when the email it answers matters.';

/** D-408 — offered on the owner's own turn in any Chat that can read mail, not only one linked to a thread.
 *  ⚠ Model-facing string, see `chat-prompt-optimization-log.md`. */
export const MAIL_REPLY_DRAFT_GUIDANCE = `When the owner asks you to draft or revise a reply to an email, gather the facts needed for their reply, and before you write it read the exact received email with mail.read in this turn: a mail.search result is not enough. A picked email's opening read counts. Use the target the owner chose. If the target is unclear, ask which email to reply to. The reply goes to that email's sender, in its thread; for an email to anyone else, use "mail_reply_draft":null.
In the final AIOutput set "mail_reply_draft":{"slug":"<mailbox from mail.read>","record_id":"<record id from mail.read>"}. Put the outgoing plain-text body in "response" with no preface, subject, recipient list, source links or code fences. Use empty "events" and "tool_calls" for the finished draft and set "mail_work_plan" to null when that field is present. The owner can save it for review. Drafting itself neither saves nor sends mail. Use "mail_reply_draft":null while gathering facts or answering anything else.`;

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

interface ReadingReceipt { tool_name: string; args: unknown; result?: unknown }

/** A mailbox's current enrollment, or null when it is not enrolled. */
export type MailboxIncarnation = (slug: string) => string | null;

/** Only a completed body with a current-turn read of the received original can become a reply draft. D-408: in any
 *  Chat, not only one linked to the original's thread. The draft carries the mailbox's enrollment as it is now
 *  (`mailboxIncarnation`), so a mailbox enrolled again before the owner saves it is refused then. With no lookup
 *  wired, a linked thread's enrollment stands in, and an email outside the linked threads has none. */
export const captureMailReplyDraft = async (
  readThreads: ReadLinkedMailThreads | undefined, mailboxIncarnation: MailboxIncarnation | undefined,
  output: AIOutput | undefined, answer: string, calls: readonly ReadingReceipt[] | undefined,
): Promise<ChatMailReplyDraft | undefined> => {
  if (!output || output.tool_calls.length || output.events.length
    || answer !== output.response || !answer.trim() || answer.length > MAIL_DRAFT_SOURCE_MAX
    || answer.includes('\0') || holdsPiiAliasToken(answer)) return undefined;
  const [target] = chatMailRefsOf([output.mail_reply_draft]);
  if (!target) return undefined;
  const receipt = calls?.slice().reverse().find(call => {
    const args = object(call.args);
    return call.tool_name === 'mail.read' && args?.slug === target.slug && args.record_id === target.record_id;
  });
  const result = object(receipt?.result);
  const read = object(result?.result);
  const fields = object(read?.hot_fields);
  if (result?.ok !== true || read?.status !== 'read' || read.slug !== target.slug
    || read.record_id !== target.record_id || fields?.direction !== 'inbound') return undefined;
  const threadId = typeof fields.thread_id === 'string' && fields.thread_id.trim() ? fields.thread_id : null;
  const incarnation = mailboxIncarnation ? mailboxIncarnation(target.slug)
    : (await readThreads?.())?.find(row => row.slug === target.slug && row.thread_id === threadId
      && (threadId !== null || row.seed_record_id === target.record_id) && row.mailbox_incarnation)?.mailbox_incarnation;
  if (!incarnation) return undefined;
  return chatMailReplyDraftOf({
    slug: target.slug, record_id: target.record_id, from: fields.from, subject: fields.subject,
    received_at: read.received_at, original_message_id: fields.rfc_message_id,
    conversation: { thread_id: threadId, incarnation },
  });
};
