/** Owner-started message reading and verified reply/forward context. Never sends or
 * marks mail read. Provider ids and provider thread ids are not RFC headers. */
import { simpleParser } from 'mailparser';
import { MAIL_DRAFT_SOURCE_MAX, RpcError, readReminderMailReference, reminderMailReference, sameReminderMailReference, normalizeMailReplyMessageId as rfcId,
  type MailMessageRef, type MailMessageSnapshot, type MailReplyOriginalRequest } from '@recued/contracts';
import { materializeMailBody } from '../../mail-body-read-handler.js';
import type { BlobStore } from '../../storage/blob-store.js';
import type { MailCollection } from './mail-collection.js';
import { readMailMessageState } from './message-state.js';
import { mailConversationThreadId } from './conversation-read.js';
import { mailSenderName } from './provider.js';

export interface MailMessageReadDeps {
  getCollection(slug: string): (Pick<MailCollection, 'get' | 'accountEmail'> & Partial<Pick<MailCollection, 'findReplyOriginal'>> & {
    readonly provider: Pick<MailCollection['provider'], 'fetchMessage'>;
  }) | undefined;
  listMailInstances(): Promise<{ instances: readonly { slug: string; send_capable: boolean; auth_state: string }[] }>;
  blobs?: BlobStore;
  getIncarnation?(slug: string): string | null;
  /** D-188 — the owner's pause. While it holds, only the stored copy is read. */
  isPaused?(): boolean;
}

/** D-188 — why a paused server shows the stored copy without Reply or Forward. */
export const MAIL_REPLY_PAUSED_REASON = 'The server is paused. Resume it to reply or forward.';

/** D-348 slice 1 — why Forward (and Reply) is unavailable, by name. The owner reads the words;
 *  a recipe's forward (`mail-recipe-reads.ts`) reads the name, to tell a refusal about this email
 *  or a pause (that forward does not go; an automation keeps running) from one about its mailbox
 *  (an automation stops, or retries a check that did not answer). */
export const MAIL_MESSAGE_UNAVAILABLE = {
  paused: MAIL_REPLY_PAUSED_REASON,
  sending_off: 'Sending is unavailable for this mailbox. Enable sending in Connections to reply or forward.',
  sending_unchecked: 'Sending could not be checked. Refresh this email to try again.',
  cannot_verify: 'This mailbox cannot verify the original email.',
  original_unverified: 'The original email could not be verified. Refresh Mail before replying or forwarding.',
  mailbox_changed: 'This mailbox changed. Refresh Mail before replying or forwarding.',
  unchecked: 'Email details could not be checked. Refresh this email to try again.',
  too_long: 'Forward requires the full email text. This long email is only partially loaded.',
  undated: 'This email’s original timestamp could not be verified.',
} as const;
const why = MAIL_MESSAGE_UNAVAILABLE;

const strings = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((item): item is string => typeof item === 'string') : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';

const getMailMessageByRecord = async (deps: MailMessageReadDeps, input: MailMessageRef): Promise<MailMessageSnapshot> => {
  if (!input || typeof input.slug !== 'string' || !input.slug || input.slug.length > 256
    || typeof input.record_id !== 'string' || !input.record_id || input.record_id.length > 4096) {
    throw new RpcError('invalid_args', 'A mailbox and message identity are required.', 400);
  }
  const collection = deps.getCollection(input.slug);
  const record = collection?.get(input.record_id);
  if (!collection || !record) throw new RpcError('not_found', 'This email is unavailable. Refresh Mail.', 404);
  const sourceId = record.source_id;
  const storedRfcId = record.hot_fields.rfc_message_id;
  const storedId = rfcId(storedRfcId);
  const mailboxAddress = collection.accountEmail;
  const incarnation = deps.getIncarnation?.(input.slug);
  const expected = input.expected_reminder_ref === undefined ? undefined : readReminderMailReference(input.expected_reminder_ref);
  if (input.expected_reminder_ref !== undefined && !expected)
    throw new RpcError('invalid_args', 'Choose a valid saved email reference.', 400);
  const scope = input.conversation, single = scope?.single_message;
  if (scope !== undefined && (!scope || scope.thread_id !== null && (typeof scope.thread_id !== 'string' || !scope.thread_id || scope.thread_id.length > 4096)
    || typeof scope.incarnation !== 'string' || !scope.incarnation || scope.incarnation.length > 256)) {
    throw new RpcError('invalid_args', 'A valid conversation identity is required.', 400);
  }
  const assertScope = (): void => {
    if (expected) {
      const current = deps.getCollection(input.slug)?.get(input.record_id);
      const actual = current && reminderMailReference(input.slug, current, deps.getIncarnation?.(input.slug));
      if (deps.getCollection(input.slug) !== collection || !actual || !sameReminderMailReference(expected, actual))
        throw new RpcError('resource_changed', 'This email or mailbox was removed or replaced. Reopen it from Mail.', 409);
    }
    if (!scope) return;
    const current = collection.get(input.record_id);
    if (deps.getCollection(input.slug) !== collection || !current || current.source_id !== sourceId
      || (single && (scope.thread_id !== null || current.source_id !== single.source_id || current.received_at !== single.received_at))
      || mailConversationThreadId(current) !== scope.thread_id || deps.getIncarnation?.(input.slug) !== scope.incarnation) {
      throw new RpcError('resource_changed', 'This conversation or mailbox changed. Refresh the conversation.', 409);
    }
  };
  assertScope();
  const hot = record.hot_fields;
  const snapshot: MailMessageSnapshot = {
    slug: input.slug, record_id: input.record_id, from: text(hot.from),
    ...(typeof hot.sender_name === 'string' ? { sender_name: hot.sender_name } : {}),
    to: strings(hot.to), cc: strings(hot.cc), subject: text(hot.subject),
    received_at: record.received_at,
    body: null, body_truncated: false, read: 'stored', reply: null, forward: null,
    ...(reminderMailReference(input.slug, record, incarnation) ? { reminder_ref: reminderMailReference(input.slug, record, incarnation) } : {}),
  };
  const finish = (): MailMessageSnapshot => {
    if (storedId && deps.getCollection(input.slug) === collection && collection.accountEmail === mailboxAddress
      && deps.getIncarnation?.(input.slug) === incarnation) {
      const original = collection.findReplyOriginal?.(storedId.slice(1, -1));
      if (original?.record_id === record.record_id && original.source_id === sourceId && original.received_at === record.received_at) {
        snapshot.reply_draft_message_id = storedId;
      }
    }
    return snapshot;
  };
  const checkedState = await readMailMessageState(deps, input);
  snapshot.state = checkedState.state;
  let body = typeof record.body_inline === 'string' ? record.body_inline : deps.blobs
    ? await materializeMailBody(record, deps.blobs) : null;
  const unavailable = (reason: string): MailMessageSnapshot => {
    assertScope();
    if (checkedState.state.verified) checkedState.assertCurrent();
    snapshot.body_truncated = body !== null && body.length > MAIL_DRAFT_SOURCE_MAX;
    snapshot.body = body === null ? null : body.slice(0, MAIL_DRAFT_SOURCE_MAX);
    snapshot.reply_unavailable_reason = reason;
    snapshot.forward_unavailable_reason = reason;
    return finish();
  };
  // D-188 — the emergency stop: nothing reaches the mailbox. The owner still reads what this
  // server holds; replying and forwarding verify the original at the mailbox first, so they wait.
  if (deps.isPaused?.() === true) return unavailable(why.paused);
  const canSend = async (): Promise<boolean> => {
    const listed = await deps.listMailInstances();
    return listed.instances.some(row => row.slug === input.slug && row.send_capable && row.auth_state === 'healthy');
  };
  try {
    if (!await canSend()) return unavailable(why.sending_off);
  } catch { return unavailable(why.sending_unchecked); }
  const fetch = collection.provider.fetchMessage;
  if (!fetch) return unavailable(why.cannot_verify);
  try {
    const message = checkedState.message === undefined ? await fetch.call(collection.provider, sourceId) : checkedState.message;
    const messageId = rfcId(message?.rfc_message_id);
    if (!message || message.source_id !== sourceId || storedId !== null && storedId !== messageId) {
      return unavailable(why.original_unverified);
    }
    // Forwarding does not need a Reply-To address, an inbound direction, or
    // RFC thread headers. Those checks govern Reply independently.
    let replyReason = hot.direction !== 'inbound' ? 'Reply is available on received email.'
      : !messageId || !storedId ? 'This email has no verified RFC identity for replying.' : null;
    let replyTo = [message.from];
    if (!replyReason && message.headers?.['reply-to'] !== undefined) {
      try {
        const header = message.headers['reply-to'].replace(/\r?\n[ \t]+/g, ' ');
        if (header.length > 8_000 || /[\r\n]/.test(header)) replyReason = 'This email’s Reply-To address could not be verified.';
        else {
          const parsed = await simpleParser(`Reply-To: ${header}\r\n\r\n`);
          replyTo = parsed.replyTo?.value.map(item => item.address ?? '') ?? [];
        }
      } catch { replyReason = 'This email’s Reply-To address could not be verified.'; }
    }
    if (!replyReason && (!replyTo.length || replyTo.length > 20 || replyTo.some(address => !/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(address)
      || address.toLowerCase() === mailboxAddress.toLowerCase()))) {
      replyReason = 'This email has no usable reply address.';
    }
    const referenceHeader = message.headers?.references ?? message.headers?.['in-reply-to'] ?? '';
    const references = [...new Set((referenceHeader.match(/<[^<>\s]+@[^<>\s]+>/g) ?? [])
      .map(rfcId).filter((id): id is string => id !== null))].slice(-99);
    const stillSending = await canSend();
    const current = collection.get(input.record_id);
    if (deps.getCollection(input.slug) !== collection || !current || current.source_id !== sourceId
      || current.hot_fields.rfc_message_id !== storedRfcId || !stillSending
      || collection.accountEmail !== mailboxAddress || deps.getIncarnation?.(input.slug) !== incarnation) {
      return unavailable(why.mailbox_changed);
    }
    body = message.body_text;
    snapshot.from = message.from; snapshot.to = message.to; snapshot.cc = message.cc; snapshot.subject = message.subject;
    const senderName = mailSenderName(message);
    if (senderName === undefined) delete snapshot.sender_name; else snapshot.sender_name = senderName;
    snapshot.read = 'provider';
    snapshot.body_truncated = body.length > MAIL_DRAFT_SOURCE_MAX;
    snapshot.body = body.slice(0, MAIL_DRAFT_SOURCE_MAX);
    assertScope();
    if (snapshot.body_truncated) snapshot.forward_unavailable_reason = why.too_long;
    else if (!Number.isFinite(new Date(message.received_at).getTime())) snapshot.forward_unavailable_reason = why.undated;
    else snapshot.forward = {
      original_source_id: input.slug, mailbox_address: mailboxAddress,
      original_message: { from: message.from, to: [...message.to], cc: [...message.cc], subject: message.subject,
        received_at: message.received_at, body, body_truncated: false,
        has_attachments: message.has_attachments || Boolean(message.attachments?.length) || hot.has_attachments === true },
    };
    if (replyReason) snapshot.reply_unavailable_reason = replyReason;
    else if (messageId) snapshot.reply = {
      original_source_id: input.slug,
      mailbox_address: mailboxAddress,
      original_message: { id: messageId, from: message.from, subject: message.subject,
        to: [...message.to], cc: [...message.cc], reply_to: replyTo, references,
        body: snapshot.body, body_truncated: snapshot.body_truncated },
    };
    return finish();
  } catch {
    return unavailable(why.unchecked);
  }
};

export const getMailMessage = async (
  deps: MailMessageReadDeps,
  input: MailMessageRef | MailReplyOriginalRequest,
): Promise<MailMessageSnapshot> => {
  if (!input || typeof input !== 'object' || !('rfc_message_id' in input)) return getMailMessageByRecord(deps, input);
  const { slug } = input;
  const id = rfcId(input.rfc_message_id);
  if (!id || typeof slug !== 'string' || !slug || slug.length > 256 || 'record_id' in input) {
    throw new RpcError('invalid_args', 'A mailbox and original Message-ID are required.', 400);
  }
  const mailbox = deps.getCollection(slug);
  const original = mailbox?.findReplyOriginal?.(id.slice(1, -1));
  if (!mailbox || !original) throw new RpcError('not_found', 'The original email is unavailable in this mailbox.', 404);
  const { record_id, source_id, received_at } = original;
  const address = mailbox.accountEmail;
  const incarnation = deps.getIncarnation?.(slug);
  const snapshot = await getMailMessageByRecord(deps, { slug, record_id });
  const current = mailbox.get(record_id);
  // Keep a stored preview subject to the same identity bound as a live read.
  if (deps.getCollection(slug) !== mailbox || deps.getIncarnation?.(slug) !== incarnation || mailbox.accountEmail !== address
    || !current || current.source_id !== source_id || current.received_at !== received_at
    || rfcId(current.hot_fields.rfc_message_id) !== id) {
    throw new RpcError('resource_changed', 'The original email or its mailbox changed. Open the draft again.', 409);
  }
  return snapshot;
};
