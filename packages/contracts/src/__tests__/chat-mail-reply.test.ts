import { describe, expect, it } from 'vitest';
import { chatMailReplyDraftOf } from '../chat-mail-reply.js';

const draft = { slug: 'gmail', record_id: 'offer', received_at: 10, original_message_id: '<offer@example.test>',
  conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } };

describe('chatMailReplyDraftOf — the answer that first proposed a reply', () => {
  it('keeps a proposal id, and leaves it absent on the answer that proposed the reply', () => {
    expect(chatMailReplyDraftOf(draft)).toEqual(draft);
    expect(chatMailReplyDraftOf(draft)).not.toHaveProperty('proposal_id');
    expect(chatMailReplyDraftOf({ ...draft, proposal_id: 'first-answer' })).toEqual({ ...draft, proposal_id: 'first-answer' });
  });

  it('refuses a stored proposal id it cannot use as a draft identity', () => {
    for (const proposal_id of ['', '   ', 7, null, 'x'.repeat(513)]) {
      expect(chatMailReplyDraftOf({ ...draft, proposal_id })).toBeUndefined();
    }
    expect(chatMailReplyDraftOf({ ...draft, proposal_id: 'x'.repeat(512) })).toMatchObject({ proposal_id: 'x'.repeat(512) });
  });
});
