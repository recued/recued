/** D-408 slice 7c — "Save" on Telegram or Slack keeps a Chat reply as a formal draft, in Recued and in the mailbox.
 *  The owner's explicit step, never the model's: the exact word, replying to the answer that proposes the reply.
 *  The draft goes to the email's own reply address in its thread, under the same key the app's button uses, and the
 *  answer says what happened in the owner's words, a refused mailbox copy included. */
import { describe, expect, it } from 'vitest';
import type {
  ChatMailReplyCallers, ChatMailReplyDraft, ChatMessage, ExecutionSource, MailConversationSnapshot, MailDraftContent,
  MailMessageSnapshot,
} from '@recued/contracts';

import { createChatReplyDraftSaver, isSaveReplyDraftCommand } from '../chat-reply-draft-save.js';

const target: ChatMailReplyDraft = { slug: 'gmail', record_id: 'offer', received_at: 10, from: 'Anna Keller <anna@example.com>',
  subject: 'Lease renewal', original_message_id: '<offer@example.test>', conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } };
const source: ExecutionSource = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' };

const mail = (received_at = 10): ChatMailReplyCallers => ({
  get: async () => ({ slug: 'gmail', record_id: 'offer', received_at, reply_draft_message_id: '<offer@example.test>',
    reply: { mailbox_address: 'owner@example.com', original_source_id: 'gmail',
      original_message: { id: '<offer@example.test>', subject: 'Lease renewal', from: 'anna@example.com',
        reply_to: ['leases@example.com'], references: ['<earlier@example.test>'] } },
  }) as unknown as MailMessageSnapshot,
  conversation: async () => ({ slug: 'gmail', thread_id: 'T', incarnation: 'enrolled:gmail', mailbox_address: 'owner@example.com',
    anchor: { record_id: 'offer', received_at: 10 }, messages: [] }) as unknown as MailConversationSnapshot,
});

const answer = (draft: ChatMailReplyDraft | null = target, role = 'assistant'): ChatMessage => ({
  id: 'answer-1', session_id: 'messenger:telegram:42', role, target_server: 'self', content: 'Two years works for me.', ts: 2,
  ...(draft ? { mail_reply_draft: draft } : {}),
}) as unknown as ChatMessage;

const saver = (opts: { message?: ChatMessage; received_at?: number; create?: () => Promise<{ draft_id: string }>;
  copy?: () => Promise<unknown> } = {}) => {
  const created: Array<{ input: { idempotency_key: string; content: MailDraftContent }; source: ExecutionSource }> = [];
  const copied: Array<{ draftId: string; source: ExecutionSource }> = [];
  const save = createChatReplyDraftSaver({
    readMessage: async (_session, id) => (id === 'answer-1' ? opts.message ?? answer() : undefined),
    mail: mail(opts.received_at),
    createDraft: async (input, from) => { created.push({ input, source: from }); return opts.create ? opts.create() : { draft_id: 'mad_1' }; },
    copyToMailbox: async (draftId, from) => { copied.push({ draftId, source: from }); return opts.copy ? opts.copy() : {}; },
  });
  return { save, created, copied, run: (message_id = 'answer-1') => save({ session_id: 'messenger:telegram:42', message_id, source }) };
};

describe('D-408 slice 7c — the word', () => {
  it('is "Save" alone, in any case, with a full stop or not', () => {
    for (const text of ['Save', 'save', ' SAVE ', 'Save.', 'save!']) expect(isSaveReplyDraftCommand(text)).toBe(true);
    for (const text of ['save it', 'please save', 'saved', 'Save as draft', 'draft', '']) expect(isSaveReplyDraftCommand(text)).toBe(false);
  });
});

describe('D-408 slice 7c — saving a Chat reply from Telegram', () => {
  it('saves it in Recued as a run from that chat, to the email\'s own reply address in its thread, then in the mailbox', async () => {
    const f = saver();
    await expect(f.run()).resolves.toBe('Saved as a draft, in Recued and in your mailbox’s Drafts folder. Nothing was sent.');
    expect(f.created).toEqual([{ source, input: { idempotency_key: 'chat-reply:answer-1', content: {
      sender_mail_instance: 'gmail', to: ['leases@example.com'], subject: 'Re: Lease renewal', body: 'Two years works for me.',
      body_format: 'text', in_reply_to: '<offer@example.test>', references: ['<earlier@example.test>', '<offer@example.test>'] } } }]);
    expect(f.copied).toEqual([{ draftId: 'mad_1', source }]);
  });

  it('is the same draft the app\'s button saves: a copied answer keys by the answer that first proposed it', async () => {
    const f = saver({ message: answer({ ...target, proposal_id: 'first-answer' }) });
    await f.run();
    expect(f.created[0]!.input.idempotency_key).toBe('chat-reply:first-answer');
  });

  it('says when the mailbox did not take a copy, and that the draft in Recued stands', async () => {
    // The real door's refusal for a mailbox whose grant cannot write drafts (the live Gmail test account's, 2026-11-28).
    const f = saver({ copy: async () => { throw Object.assign(new Error('Mail account gmail/recueddev cannot save drafts to the mailbox. '
      + 'Re-enroll it with write access, or keep the draft in Recued.'), { code: 'MAIL_DRAFT_NOT_CAPABLE' }); } });
    await expect(f.run()).resolves.toBe('Saved as a draft in Recued. Your mailbox does not let Recued save drafts there, so there is'
      + ' no copy there. Nothing was sent.');
    expect(f.created).toHaveLength(1);
  });

  it('⛔ says why in the owner\'s words, never the account\'s internal name, a status or the vendor\'s text', async () => {
    const refused = async (code: string | undefined, message: string) => {
      const f = saver({ copy: async () => { throw Object.assign(new Error(message), code ? { code } : {}); } });
      return f.run();
    };
    const answers = [
      await refused('MAIL_DRAFT_AUTH_FAILED', 'Gmail rejected the draft save (401): invalid_grant for recueddev'),
      await refused('MAIL_DRAFT_NETWORK_FAILED', 'Gmail draft save failed transiently (503): backendError'),
      await refused('MAIL_DRAFT_WRITE_FAILED', 'Gmail rejected the draft (400): Invalid To header'),
      await refused('op_not_granted', 'This caller cannot access saved drafts with that operation.'),
      await refused(undefined, 'socket hang up at gmail.googleapis.com'),
    ];
    expect(answers).toEqual([
      'Saved as a draft in Recued. Your mailbox refused Recued’s sign-in, so there is no copy there. Nothing was sent.',
      'Saved as a draft in Recued. Your mailbox could not be reached, so there is no copy there. Nothing was sent.',
      'Saved as a draft in Recued. Your mailbox refused it, so there is no copy there. Nothing was sent.',
      'Saved as a draft in Recued. Copying drafts into your mailbox is switched off for this chat, so there is no copy there.'
        + ' Nothing was sent.',
      'Saved as a draft in Recued. Your mailbox refused it, so there is no copy there. Nothing was sent.',
    ]);
    for (const answer of answers) expect(answer).not.toMatch(/recueddev|gmail|\(\d{3}\)|socket/iu);
  });

  it('⛔ says so when the owner\'s switches refuse drafts from this chat, and copies nothing', async () => {
    const f = saver({ create: async () => { throw Object.assign(new Error('This caller cannot access saved drafts with that operation.'), { code: 'op_not_granted' }); } });
    await expect(f.run()).resolves.toBe('This reply could not be saved: saving drafts is switched off for this chat. Nothing was sent.');
    expect(f.copied).toEqual([]);
  });

  it('⛔ saves nothing when the email changed, or the message is not a reply draft', async () => {
    const changed = saver({ received_at: 11 });
    await expect(changed.run()).resolves.toBe('This reply could not be saved: the original email changed. Open it from Mail and ask'
      + ' Chat for a fresh reply. Nothing was sent.');
    expect(changed.created).toEqual([]);
    for (const f of [saver({ message: answer(null) }), saver({ message: answer(target, 'user') })]) {
      await expect(f.run()).resolves.toBe('That message is not a reply draft. Reply Save to the answer that proposes your reply.');
      expect(f.created).toEqual([]);
    }
    const gone = saver();
    await expect(gone.run('no-such-message')).resolves.toBe('That message is not a reply draft. Reply Save to the answer that proposes your reply.');
  });
});
