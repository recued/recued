import { describe, expect, it, vi } from 'vitest';
import type { MailConversationItem, MailConversationSnapshot } from '@recued/contracts';
import { readMailReplyChanges, type MailReplyReviewAnchor } from '../reply-send-review.js';

const message = (record_id: string, received_at: number, direction: MailConversationItem['direction'] = 'inbound'): MailConversationItem => ({
  record_id, source_id: `remote-${record_id}`, received_at, direction, modified_at: received_at, size_bytes: 24,
  from: 'customer@example.test', to: ['owner@example.test'], subject: 'Delivery', folder: 'INBOX', is_read: true,
  has_attachments: false, snippet: `Message ${record_id}`,
});
const original = message('mail-b', 10);
const anchor: MailReplyReviewAnchor = {
  ref: { slug: 'work', record_id: original.record_id, conversation: { thread_id: 'thread', incarnation: 'v1' } },
  received_at: original.received_at,
};
const page = (messages: MailConversationItem[], next_before?: MailConversationSnapshot['next_before']): MailConversationSnapshot => ({
  slug: 'work', anchor: original, thread_id: 'thread', incarnation: 'v1', mailbox_address: 'owner@example.test', messages, next_before,
});

describe('checking for newer replies before Send', () => {
  it('follows older pages until the reply target, keeping only newer incoming mail across a timestamp tie', async () => {
    const before = { record_id: 'mail-e', received_at: 11 };
    const read = vi.fn()
      .mockResolvedValueOnce(page([message('mail-f', 12, 'outbound'), message('mail-e', 11, 'unknown')], before))
      .mockResolvedValueOnce(page([message('mail-c', 10), original, message('mail-a', 10)], { record_id: 'mail-a', received_at: 10 }));

    await expect(readMailReplyChanges(read, anchor, 'owner@example.test', () => true)).resolves.toEqual([
      { record_id: 'mail-c', source_id: 'remote-mail-c', received_at: 10, from: 'customer@example.test', snippet: 'Message mail-c' },
    ]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith({ ...anchor.ref, expected_incarnation: 'v1', expected_thread_id: 'thread', before });
  });

  it('rejects a changed mailbox incarnation on an older page', async () => {
    const newer = message('mail-c', 11);
    const read = vi.fn()
      .mockResolvedValueOnce(page([newer], { record_id: newer.record_id, received_at: newer.received_at }))
      .mockResolvedValueOnce({ ...page([original]), incarnation: 'v2' });

    await expect(readMailReplyChanges(read, anchor, 'owner@example.test', () => true)).rejects.toMatchObject({ code: 'resource_changed' });
  });
});
