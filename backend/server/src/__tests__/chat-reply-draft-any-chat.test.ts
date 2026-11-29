/** D-408 slice 6 — a reply draft from any Chat. The owner's own turn that reads an email with `mail.read` may answer
 *  with a reply to it in a Chat linked to no thread, and the draft carries the mailbox's enrollment as it is when the
 *  answer is written. A turn the owner did not type (a scheduled prompt) is not offered it, and its answer carries
 *  none even when it read the email and named it. Through `chat.send` and `runTurn` over the real orchestrator,
 *  executor and chat store, with a scripted model and the real `mail.read` over a real mail table. */
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import type {
  AIOutput, ChatDispatchResult, ChatMailRef, InternalToolRegistry, RecuedServerSignature, ToolEntry,
} from '@recued/contracts';

import { handleSend } from '../chat-handler.js';
import { MAIL_REPLY_DRAFT_GUIDANCE } from '../chat-linked-mail.js';
import { createChatOrchestrator, type ChatTurnInput } from '../chat-orchestrator.js';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { buildRecord } from '../collections/mail/mail-collection.js';
import { createCollectionTable } from '../collections/table.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' };
const TOOLS: ToolEntry[] = ['mail.read', 'mail.search'].map(name => ({
  name, tier: 1, description: name, arg_schema: { type: 'object' }, topic_tags: ['read'], classification: 'read', concurrency_safe: true,
}) as ToolEntry);

const setup = (steps: (recordId: string) => Array<Partial<AIOutput>>) => {
  const db = new Database(':memory:');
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
  const reads: ChatDispatchResult[] = [];
  const registry: InternalToolRegistry = { list: () => TOOLS, listByTier: tier => tier === 1 ? TOOLS : [],
    getByName: name => TOOLS.find(entry => entry.name === name) ?? null, subscribeRefresh: () => () => undefined,
    dispatch: async (name, args, ctx) => {
      const result = await handlers[name]!(args, ctx);
      if (name === 'mail.read') reads.push(result);
      return result;
    } };
  const prompts: string[] = [];
  const script = steps(email.record_id);
  const orchestrator = createChatOrchestrator({ chatStore, registry, selfSignature: signature, broadcast: { emit() {} },
    mailboxIncarnation: slug => (slug === 'gmail' ? 'enrolled:gmail' : null),
    executeAiCall: async (_manifest, input) => {
      const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, unknown>;
      if (!Array.isArray(packet.available_tools)) return { body: {} };
      prompts.push(String(input['llm.system_prompt']));
      return { body: { response: '', events: [], tool_calls: [], ...script.shift() } };
    } });
  const pickedMail = (ref: { slug: string; record_id: string }): ChatMailRef | null => {
    const row = table.get(ref.record_id);
    return row ? { ...ref, from: String(row.hot_fields.from), subject: String(row.hot_fields.subject), received_at: row.received_at } : null;
  };
  return { db, chatStore, email, orchestrator, prompts, reads, pickedMail };
};

const reply = (record_id: string): Partial<AIOutput> =>
  ({ response: 'Two years works for me.', mail_reply_draft: { slug: 'gmail', record_id } });

it('a Chat linked to no thread proposes a reply to the email the owner attached', async () => {
  // The owner's flow: "I have this reply from Anna, how should I respond?" with the email attached, then a draft.
  const { db, chatStore, email, orchestrator: real, prompts, reads, pickedMail } = setup(id => [reply(id)]);
  try {
    chatStore.createSession({ id: 'plain', now: 1_000 });
    const turns: Array<Promise<unknown>> = [];
    const orchestrator = { ...real, runTurn: (input: ChatTurnInput) => { const run = real.runTurn(input); turns.push(run); return run; } };
    await handleSend({ store: chatStore, orchestrator, selfSignature: signature, pickedMail } as never,
      { session_id: 'plain', picker_state: { current: 'self' }, message: 'Draft my reply to this: two years is fine.',
        mail_refs: [{ slug: 'gmail', record_id: email.record_id }] });
    await Promise.all(turns);

    expect(prompts[0]).toContain(MAIL_REPLY_DRAFT_GUIDANCE);
    expect(reads).toEqual([expect.objectContaining({ ok: true })]);
    expect((await chatStore.listMessages('plain')).at(-1)).toMatchObject({ role: 'assistant', content: 'Two years works for me.',
      mail_reply_draft: { slug: 'gmail', record_id: email.record_id, original_message_id: '<offer@example.test>',
        conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } } });
  } finally {
    db.close();
  }
});

it('⛔ a turn the owner did not type is not offered a reply draft, and its answer carries none though it read the email and named it', async () => {
  // A scheduled prompt runs as the system. Its model found the email, read it and named it as a reply: only the
  // offer, made to the owner's own turn, decides. (A Telegram answer is saved by the messenger path, which keeps no
  // reply draft at all.)
  const { db, chatStore, orchestrator, prompts, reads } = setup(id => [
    { tool_calls: [{ tool: 'mail.search', args: { filters: { thread_id: 'T' } } }] },
    { tool_calls: [{ tool: 'mail.read', args: { slug: 'gmail', record_id: id } }] },
    reply(id),
  ]);
  try {
    chatStore.createSession({ id: 'scheduled', now: 1_000 });
    await orchestrator.runTurn({ session_id: 'scheduled', message: 'Draft my reply to Anna: two years is fine.',
      picker_state: { current: 'self' },
      scheduled_prompt: { schedule_id: 'ps', occurrence_id: 'ps:1:1', revision: 1, due_at: 1, cron: 'one_shot' } });

    expect(reads).toEqual([expect.objectContaining({ ok: true })]);
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.some(prompt => prompt.includes(MAIL_REPLY_DRAFT_GUIDANCE))).toBe(false);
    const answer = (await chatStore.listMessages('scheduled')).at(-1);
    expect(answer).toMatchObject({ role: 'assistant', content: 'Two years works for me.',
      execution_source: expect.objectContaining({ channel: 'schedule' }) });
    expect(answer).not.toHaveProperty('mail_reply_draft');
  } finally {
    db.close();
  }
});

it('a draft named after only a search is read now, through the turn\'s own dispatch, and kept', async () => {
  // Measured live (d-408-telegram-save.mjs, 2026-11-27): the model named the right email after only a mail.search,
  // twice running, and the draft was lost.
  const { db, chatStore, email, orchestrator: real, reads } = setup(id => [
    { tool_calls: [{ tool: 'mail.search', args: { filters: { thread_id: 'T' } } }] },
    reply(id),
  ]);
  try {
    chatStore.createSession({ id: 'plain', now: 1_000 });
    const turns: Array<Promise<unknown>> = [];
    const orchestrator = { ...real, runTurn: (input: ChatTurnInput) => { const run = real.runTurn(input); turns.push(run); return run; } };
    await handleSend({ store: chatStore, orchestrator, selfSignature: signature } as never,
      { session_id: 'plain', picker_state: { current: 'self' }, message: 'Draft my reply to Anna: two years is fine.' });
    await Promise.all(turns);
    expect(reads).toEqual([expect.objectContaining({ ok: true })]);
    expect((await chatStore.listMessages('plain')).at(-1)).toMatchObject({ role: 'assistant',
      mail_reply_draft: { slug: 'gmail', record_id: email.record_id, original_message_id: '<offer@example.test>' } });
  } finally {
    db.close();
  }
});

it('⛔ a draft naming an email the turn never found is not read and not kept', async () => {
  const { db, chatStore, orchestrator: real, reads } = setup(id => [reply(id)]);
  try {
    chatStore.createSession({ id: 'plain', now: 1_000 });
    const turns: Array<Promise<unknown>> = [];
    const orchestrator = { ...real, runTurn: (input: ChatTurnInput) => { const run = real.runTurn(input); turns.push(run); return run; } };
    await handleSend({ store: chatStore, orchestrator, selfSignature: signature } as never,
      { session_id: 'plain', picker_state: { current: 'self' }, message: 'Draft my reply to Anna: two years is fine.' });
    await Promise.all(turns);
    // The turn's own rule refuses an id from nothing it found: the mailbox is never read for it.
    expect(reads).toEqual([]);
    expect((await chatStore.listMessages('plain')).at(-1)).not.toHaveProperty('mail_reply_draft');
  } finally {
    db.close();
  }
});
