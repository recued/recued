/** D-408 slice 7 — the owner's Telegram or Slack Chat answers with a reply draft. Only a message from the
 *  connection's enrolled owner is offered one (the owner, 2026-11-27: "only replies from enrolled account"). The
 *  answer keeps the reply as its text, and the draft with it; the line saying where to save and send it is added
 *  where the answer goes out, by the real messenger bridge (or the turn, for a channel the bridge does not carry),
 *  and never stored, because the stored text becomes the draft's body. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deriveSubDEK } from '@recued/crypto';
import type {
  AIOutput, ChatMailReplyDraft, ExecutionSource, InternalToolRegistry, RecuedServerSignature, ToolEntry,
} from '@recued/contracts';
import type { OutboundMessage } from '@recued/transport';

import { createChatMessengerBridge } from '../chat-messenger-bridge.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { messengerReplyDraftLine } from '../chat-reply-draft-messenger-line.js';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { buildRecord } from '../collections/mail/mail-collection.js';
import { createCollectionTable } from '../collections/table.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' };
const DRAFT: ChatMailReplyDraft = { slug: 'gmail', record_id: 'mail:1', from: 'Anna Keller <anna@example.com>',
  subject: 'Lease renewal', received_at: 30, original_message_id: '<offer@example.test>',
  conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } };

describe('the line', () => {
  it('names the email and links to the conversation when the server has a public address', () => {
    expect(messengerReplyDraftLine(DRAFT, 'messenger:telegram:42', 'https://home.example/')).toBe(
      '\n\nA reply to “Lease renewal” from Anna Keller <anna@example.com>. To review and send it, open this conversation'
      + ' in Recued and choose Save as reply draft: https://home.example/#chat/session/messenger%3Atelegram%3A42');
  });

  it('D-408 slice 7c — where the bridge carries the answer, asks for the owner\'s Save: to the message, or in the Slack thread', () => {
    expect(messengerReplyDraftLine(DRAFT, 's', null, 'message', true)).toBe('\n\nA reply to “Lease renewal” from Anna Keller'
      + ' <anna@example.com>. Reply Save to this message to keep it as a draft, in Recued and in your mailbox. Nothing is sent.');
    expect(messengerReplyDraftLine(DRAFT, 's', 'https://home.example', 'thread', true)).toBe('\n\nA reply to “Lease renewal” from'
      + ' Anna Keller <anna@example.com>. Reply Save in this thread to keep it as a draft, in Recued and in your mailbox. Nothing is'
      + ' sent. Or open it in Recued: https://home.example/#chat/session/s');
  });

  it('⛔ names the mailbox only when it can take the copy: otherwise Save keeps it in Recued, and the line says so', () => {
    // The live Gmail test account's grant cannot write drafts (2026-11-28): the line promised a copy Save could not make.
    expect(messengerReplyDraftLine(DRAFT, 's', null, 'message')).toBe('\n\nA reply to “Lease renewal” from Anna Keller'
      + ' <anna@example.com>. Reply Save to this message to keep it as a draft in Recued. Nothing is sent.');
    expect(messengerReplyDraftLine(DRAFT, 's', null, 'thread', false)).not.toContain('mailbox');
  });

  it('says where to look without one, and is nothing for an answer that is no draft', () => {
    expect(messengerReplyDraftLine(DRAFT, 's', null)).toBe('\n\nA reply to “Lease renewal” from Anna Keller'
      + ' <anna@example.com>. To review and send it, open this conversation in Recued and choose Save as reply draft.');
    expect(messengerReplyDraftLine(undefined, 's', null)).toBe('');
    expect(messengerReplyDraftLine({ slug: 'gmail' }, 's', null)).toBe('');
  });
});

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

describe('through the real bridge', () => {
  it('a Telegram answer that is a reply draft ends with the line; the stored text is the reply alone', async () => {
    const db = new Database(':memory:');
    ensureChatSchema(db);
    const key = deriveSubDEK(Buffer.alloc(32, 5), 'chat');
    const getKey = () => key;
    const store = createChatStore(db, getKey);
    store.createSession({ id: 's' });
    const bridge = createChatMessengerBridge({ db, store, getKey, pollMs: 5, minSendIntervalMs: 0, publicBaseUrl: () => null });
    cleanups.push(() => bridge.close());
    bridge.bind('telegram', '42', 'telegram:bot', 's');
    const sends: OutboundMessage[] = [];
    bridge.register('telegram', {
      resolve: async () => ({ token: 'fixture', recipient: '42', account: 'telegram:bot' }),
      send: async (message) => { sends.push(message); return { ok: true, vendor_message_id: String(sends.length) }; },
    });
    await store.appendMessage({
      id: 'answer', session_id: 's', role: 'assistant', content: 'Two years works for me.',
      target_server: 'self', picker_at_send: { display_name: 'Self', signature },
      model_used: { provider: 'fixture', model_id: 'fixture' }, mail_reply_draft: DRAFT,
    });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]!.text).toBe(`Two years works for me.${messengerReplyDraftLine(DRAFT, 's', null, 'message')}`);
    expect((await store.listMessages('s'))[0]).toMatchObject({ content: 'Two years works for me.', mail_reply_draft: DRAFT });
  });

  it('⛔ names the mailbox for the one whose live collection can take a copy, and not for another', async () => {
    const db = new Database(':memory:');
    ensureChatSchema(db);
    const key = deriveSubDEK(Buffer.alloc(32, 5), 'chat');
    const getKey = () => key;
    const store = createChatStore(db, getKey);
    store.createSession({ id: 's' });
    const asked: string[] = [];
    const bridge = createChatMessengerBridge({ db, store, getKey, pollMs: 5, minSendIntervalMs: 0, publicBaseUrl: () => null,
      mailboxTakesDrafts: slug => { asked.push(slug); return slug === 'gmail'; } });
    cleanups.push(() => bridge.close());
    bridge.bind('telegram', '42', 'telegram:bot', 's');
    const sends: OutboundMessage[] = [];
    bridge.register('telegram', {
      resolve: async () => ({ token: 'fixture', recipient: '42', account: 'telegram:bot' }),
      send: async (message) => { sends.push(message); return { ok: true, vendor_message_id: String(sends.length) }; },
    });
    const append = (id: string, draft: ChatMailReplyDraft) => store.appendMessage({
      id, session_id: 's', role: 'assistant', content: 'Two years works for me.',
      target_server: 'self', picker_at_send: { display_name: 'Self', signature },
      model_used: { provider: 'fixture', model_id: 'fixture' }, mail_reply_draft: draft,
    });
    await append('to-gmail', DRAFT);
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    await append('to-work', { ...DRAFT, slug: 'work', conversation: { thread_id: 'T', incarnation: 'enrolled:work' } });
    await vi.waitFor(() => expect(sends).toHaveLength(2));
    expect(sends[0]!.text).toContain('Reply Save to this message to keep it as a draft, in Recued and in your mailbox. Nothing is sent.');
    expect(sends[1]!.text).toContain('Reply Save to this message to keep it as a draft in Recued. Nothing is sent.');
    expect(sends[1]!.text).not.toContain('mailbox');
    expect(asked).toEqual(['gmail', 'work']);
  });
});

const TOOLS: ToolEntry[] = ['mail.read', 'mail.search'].map(name => ({
  name, tier: 1, description: name, arg_schema: { type: 'object' }, topic_tags: ['read'], classification: 'read', concurrency_safe: true,
}) as ToolEntry);

/** A Telegram turn over the real orchestrator and `mail.read`: the model finds the email, reads it and names it. */
const telegramTurn = async (owner_verified: boolean, quotes?: 'notice') => {
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  ensureChatSchema(db);
  const chatStore = createChatStore(db);
  const table = createCollectionTable({ db, platform: 'mail', slug: 'gmail' });
  const gmail = { ...table, platform: 'mail' as const, slug: 'gmail', findReplyOriginal: () => null };
  const mailboxes = { get: (platform: string, slug: string) => platform === 'mail' && slug === 'gmail' ? gmail : undefined,
    list: () => [gmail] };
  const { record: email } = buildRecord({ source_id: 'offer', rfc_message_id: '<offer@example.test>', direction: 'inbound',
    from: 'anna@example.com', to: ['owner@example.com'], cc: [], subject: 'Lease renewal', thread_id: 'T',
    folder_or_label: 'INBOX', is_read: false, is_flagged: false, has_attachments: false, received_at: 30,
    body_text: 'Could you confirm two years?' }, () => 30);
  table.upsert({ ...email, body_inline: 'Could you confirm two years?' });
  const handlers = buildChatTier1Handlers({ getCollectionRegistry: () => mailboxes } as unknown as ChatToolHandlerDeps);
  const read: string[] = [];
  const registry: InternalToolRegistry = { list: () => TOOLS, listByTier: tier => tier === 1 ? TOOLS : [],
    getByName: name => TOOLS.find(entry => entry.name === name) ?? null, subscribeRefresh: () => () => undefined,
    dispatch: async (name, args, ctx) => {
      const result = await handlers[name]!(args, ctx);
      if (name === 'mail.read' && result.ok) read.push(name);
      return result;
    } };
  const answer: Partial<AIOutput> = { response: 'Two years works for me.', mail_reply_draft: { slug: 'gmail', record_id: email.record_id } };
  // Replying to the alert's notice, the model is handed the email; otherwise it finds and reads it.
  const script: Array<Partial<AIOutput>> = quotes === 'notice' ? [answer] : [
    { tool_calls: [{ tool: 'mail.search', args: { filters: { thread_id: 'T' } } }] },
    { tool_calls: [{ tool: 'mail.read', args: { slug: 'gmail', record_id: email.record_id } }] },
    answer,
  ];
  const orchestrator = createChatOrchestrator({ chatStore, registry, selfSignature: signature, broadcast: { emit() {} },
    mailboxIncarnation: slug => (slug === 'gmail' ? 'enrolled:gmail' : null),
    executeAiCall: async (_manifest, input) => {
      const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, unknown>;
      if (!Array.isArray(packet.available_tools)) return { body: {} };
      return { body: { response: '', events: [], tool_calls: [], ...script.shift() } };
    } });
  const delivered: string[] = [];
  const source: ExecutionSource = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' };
  const session_id = 'messenger:telegram:42';
  const mail_refs = [{ slug: 'gmail', record_id: email.record_id }];
  if (quotes === 'notice') {
    chatStore.createSession({ id: session_id, now: 900 });
    await chatStore.appendMessage({ id: 'notice-1', session_id, role: 'notice', content: 'A recipient replied to your watched email.',
      target_server: 'self', picker_at_send: { display_name: 'self', signature }, model_used: { provider: 'recued', model_id: 'notice' },
      notice: { vendor: 'telegram', title: 'Reply received' }, mail_refs, ts: 950 });
  }
  await orchestrator.runMessengerTurn({
    channel: { surface: 'messenger-telegram', onInbound: () => undefined,
      deliver: async (event) => { if (event.kind === 'message') delivered.push(event.text); } },
    sessionStore: orchestrator.sessionStore,
    inbound: { session_id, surface: 'messenger-telegram', text: 'Draft my reply to Anna: two years is fine.', from: '42',
      source, dispatch_depth: 0, ts: 1_000 },
    ...(owner_verified ? { owner_verified: true as const } : {}),
    ...(quotes === 'notice' ? { native_reply_to: '801', native_reply_vendor: 'telegram',
      native_reply_context: { message_id: 'notice-1', role: 'notice', text: 'Reply received\nA recipient replied to your watched email.',
        mail_refs } } : {}),
  });
  return { answer: (await chatStore.listMessages(session_id)).at(-1), delivered, read, email };
};

describe('a Telegram turn', () => {
  it('from the enrolled owner answers with a reply draft, kept with the reply, and the line goes out with it', async () => {
    const { answer, delivered, read, email } = await telegramTurn(true);
    expect(read).toEqual(['mail.read']);
    expect(answer).toMatchObject({ role: 'assistant', content: 'Two years works for me.',
      mail_reply_draft: { slug: 'gmail', record_id: email.record_id, original_message_id: '<offer@example.test>',
        conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } } });
    expect(delivered).toEqual([`Two years works for me.${messengerReplyDraftLine(answer!.mail_reply_draft, 'messenger:telegram:42', null)}`]);
  });

  it('D-408 slice 7b — from the enrolled owner, replying to the alert, reads the email the alert is about first', async () => {
    const { answer, read, email } = await telegramTurn(true, 'notice');
    expect(read).toEqual(['mail.read']);
    expect(answer).toMatchObject({ role: 'assistant', mail_reply_draft: { slug: 'gmail', record_id: email.record_id } });
  });

  it('⛔ from anyone else, replying to the alert, reads nothing and carries no draft', async () => {
    const { answer, read } = await telegramTurn(false, 'notice');
    expect(read).toEqual([]);
    expect(answer).not.toHaveProperty('mail_reply_draft');
  });

  it('⛔ from anyone else carries no draft and no line, though the model read the email and named it', async () => {
    const { answer, delivered, read } = await telegramTurn(false);
    expect(read).toEqual(['mail.read']);
    expect(answer).toMatchObject({ role: 'assistant', content: 'Two years works for me.' });
    expect(answer).not.toHaveProperty('mail_reply_draft');
    expect(delivered).toEqual(['Two years works for me.']);
  });
});
