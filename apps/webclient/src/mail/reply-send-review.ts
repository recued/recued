import {
  RpcError, type MailConversationCursor, type MailConversationItem, type MailConversationRequest,
  type MailConversationSnapshot, type MailMessageRef,
} from '@recued/contracts';

export type MailReplyReviewMessage = Pick<MailConversationItem, 'record_id' | 'source_id' | 'received_at' | 'from' | 'snippet'>;
export type MailConversationRead = (input: MailConversationRequest) => Promise<MailConversationSnapshot>;

export interface MailReplyReviewAnchor {
  ref: MailMessageRef;
  received_at: number;
}

const newer = (item: MailConversationCursor, anchor: MailConversationCursor): boolean =>
  item.received_at > anchor.received_at || item.received_at === anchor.received_at && item.record_id > anchor.record_id;
const changed = () => new RpcError('resource_changed', 'The original email or its conversation changed. Reopen it from Mail before sending.', 409);

/** Only the synced incoming messages newer than the exact reply target. */
export const readMailReplyChanges = async (read: MailConversationRead, original: MailReplyReviewAnchor,
  mailbox: string, current: () => boolean): Promise<MailReplyReviewMessage[] | undefined> => {
  const { ref, received_at } = original;
  const expectedIncarnation = ref.conversation?.incarnation ?? ref.expected_reminder_ref?.incarnation;
  const first = await read({ ...ref, ...(expectedIncarnation ? { expected_incarnation: expectedIncarnation } : {}),
    ...(ref.conversation ? { expected_thread_id: ref.conversation.thread_id } : {}) });
  if (!current()) return;
  const validAnchor = (page: MailConversationSnapshot) => page.slug === ref.slug && page.anchor.record_id === ref.record_id
    && page.mailbox_address.trim().toLowerCase() === mailbox
    && page.anchor.received_at === received_at
    && (!expectedIncarnation || page.incarnation === expectedIncarnation)
    && (!ref.conversation || page.thread_id === ref.conversation.thread_id)
    && (!ref.expected_reminder_ref || page.anchor.source_id === ref.expected_reminder_ref.source_id
      && page.anchor.received_at === ref.expected_reminder_ref.received_at);
  if (!validAnchor(first)) throw changed();
  if (first.thread_id === null) return [];

  const replies = new Map<string, MailReplyReviewMessage>();
  let page = first, before: MailConversationCursor | undefined;
  for (;;) {
    for (const item of page.messages) {
      if (item.direction !== 'inbound' || !newer(item, first.anchor)) continue;
      const { record_id, source_id, received_at, from, snippet } = item;
      replies.set(record_id, { record_id, source_id, received_at, from, snippet });
    }
    const next = page.next_before;
    if (!next || !newer(next, first.anchor)) break;
    if (!first.incarnation || before && !newer(before, next)) {
      throw new RpcError('unavailable', 'The newer messages could not be checked. Try Send again.', 503);
    }
    before = next;
    page = await read({ ...ref, expected_thread_id: first.thread_id, expected_incarnation: first.incarnation, before });
    if (!current()) return;
    if (!validAnchor(page) || page.thread_id !== first.thread_id || page.incarnation !== first.incarnation
      || page.anchor.source_id !== first.anchor.source_id || page.anchor.received_at !== first.anchor.received_at) throw changed();
  }
  return [...replies.values()].sort((a, b) => newer(b, a) ? 1 : newer(a, b) ? -1 : 0);
};
