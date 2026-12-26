/** A branch of a Chat linked to a mail thread is another line of thought about the same conversation:
 *  it reads the thread its original links, and a reply proposal it copied stays the same proposal.
 *  Through the real chat store, mail-work service and orchestrator, with a scripted model. */
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { AIOutput, ChatDispatchContext, ChatMailReplyDraft, CollectionRecord, InternalToolRegistry, RecuedServerSignature, ToolEntry } from '@recued/contracts';

import { handleSend } from '../chat-handler.js';
import {
  lastChatAnswerAt, linkedMailThroughBranches, LINKED_MAIL_BRANCH_DEPTH_MAX, LINKED_MAIL_LAST_ANSWER_STATE_KEY,
  LINKED_MAIL_THREADS_STATE_KEY, type ReadLinkedMailThreads, type ResolveLinkedMailThreads,
} from '../chat-linked-mail.js';
import { createChatOrchestrator, type ChatTurnInput } from '../chat-orchestrator.js';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { buildRecord } from '../collections/mail/mail-collection.js';
import { createCollectionTable } from '../collections/table.js';
import { createMailWorkService } from '../mail-work-service.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createMailWorkStore } from '../storage/mail-work-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';

const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' };
const saved = (session_id: string) => ({ session_id, target_server: 'self' as const,
  picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'test', model_id: 'test' } });

describe('a copied reply proposal', () => {
  it('keeps its target in the branch and names the answer that first proposed it', async () => {
    const db = new Database(':memory:');
    try {
      ensureChatSchema(db);
      const store = createChatStore(db, () => Buffer.alloc(32, 7));
      store.createSession({ id: 'original', title: 'Lease renewal' });
      const draft: ChatMailReplyDraft = { slug: 'gmail', record_id: 'offer', received_at: 10,
        original_message_id: '<offer@example.test>', conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } };
      await store.appendMessage({ ...saved('original'), id: 'ask', role: 'user', content: 'Draft a reply.', ts: 1 });
      await store.appendMessage({ ...saved('original'), id: 'proposal', role: 'assistant', content: 'The terms work for me.',
        ts: 2, mail_reply_draft: draft });

      const first = await store.branchSession!({ session_id: 'original', message_id: 'proposal', creation_id: randomUUID() });
      const [, copied] = await store.listMessages(first.session_id);
      expect(copied!.id).not.toBe('proposal');
      expect(copied!.mail_reply_draft).toEqual({ ...draft, proposal_id: 'proposal' });

      // A branch of the branch still names the first answer, not the copy it was made from.
      const second = await store.branchSession!({ session_id: first.session_id, message_id: copied!.id, creation_id: randomUUID() });
      const [, again] = await store.listMessages(second.session_id);
      expect(again!.mail_reply_draft).toEqual({ ...draft, proposal_id: 'proposal' });
      // The answer that proposed it is unchanged: its own id is the proposal.
      expect((await store.listMessages('original'))[1]!.mail_reply_draft).toEqual(draft);
    } finally {
      db.close();
    }
  });
});

describe('linkedMailThroughBranches', () => {
  const thread = (slug: string, thread_id: string, seed_record_id: string) =>
    ({ slug, thread_id, seed_record_id, mailbox_incarnation: `enrolled:${slug}` });
  const noPicks = async () => [];
  const resolverOver = (links: Record<string, ReturnType<typeof thread>[]>): ResolveLinkedMailThreads =>
    async sessionId => sessionId in links ? (async () => links[sessionId]!) as ReadLinkedMailThreads : null;

  it('reads the threads the original links, with the branch’s own, each once', async () => {
    const resolve = resolverOver({ original: [thread('gmail', 'T', 'offer')],
      branch: [thread('gmail', 'T', 'offer'), thread('work', 'W', 'memo')] });
    const origins: Record<string, string> = { branch: 'original', 'branch-of-branch': 'branch' };
    const through = linkedMailThroughBranches(resolve, id => origins[id]);
    await expect((await through('branch-of-branch', noPicks))!()).resolves
      .toEqual([thread('gmail', 'T', 'offer'), thread('work', 'W', 'memo')]);
    // Only the original is linked: the branch reads it alone.
    await expect((await linkedMailThroughBranches(resolverOver({ original: [thread('gmail', 'T', 'offer')] }),
      id => origins[id])('branch', noPicks))!()).resolves.toEqual([thread('gmail', 'T', 'offer')]);
    // A Chat that is neither linked nor a branch of a linked one reads nothing.
    await expect(through('unrelated', noPicks)).resolves.toBeNull();
  });

  it('stops at a loop and at the depth limit', async () => {
    const asked: string[] = [];
    const resolve: ResolveLinkedMailThreads = async id => { asked.push(id); return null; };
    await expect(linkedMailThroughBranches(resolve, id => id === 'a' ? 'b' : 'a')('a', noPicks)).resolves.toBeNull();
    expect(asked).toEqual(['a', 'b']);
    asked.length = 0;
    await expect(linkedMailThroughBranches(resolve, id => `${id}+`)('c', noPicks)).resolves.toBeNull();
    expect(asked).toHaveLength(LINKED_MAIL_BRANCH_DEPTH_MAX);
  });
});

const TOOLS: ToolEntry[] = ['mail.read', 'mail.search'].map(name => ({
  name, tier: 1, description: name, arg_schema: { type: 'object' }, topic_tags: ['read'], classification: 'read', concurrency_safe: true,
}) as ToolEntry);

const mail = (record_id: string, received_at: number, thread_id: string): CollectionRecord => ({
  record_id, source_id: `src-${record_id}`, received_at, modified_at: received_at, size_bytes: 40,
  hot_fields: { from: 'Anna Keller <anna@example.com>', subject: 'Lease renewal', thread_id },
  body_inline: `Body of ${record_id}`,
});

it('a branch of a linked Chat reads the linked thread and proposes a reply to it', async () => {
  const db = new Database(':memory:');
  try {
    ensureChatSchema(db);
    const chatStore = createChatStore(db);
    const table = createCollectionTable({ db, platform: 'mail', slug: 'gmail' });
    const gmail = { ...table, platform: 'mail' as const, slug: 'gmail', findReplyOriginal: (id: string) => {
      const [first, duplicate] = table.findByHotFieldIn('rfc_message_id', [id]);
      return duplicate ? null : first ?? null;
    } };
    const mailboxes = { get: (platform: string, slug: string) => platform === 'mail' && slug === 'gmail' ? gmail : undefined,
      list: () => [gmail] };
    const service = createMailWorkService({
      store: createMailWorkStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(12))), registry: mailboxes,
      mailboxIncarnation: slug => `enrolled:${slug}`, body: async record => record.body_inline ?? null,
    });
    const original = mail('original', 10, 'T');
    table.upsert({ ...original, hot_fields: { ...original.hot_fields, rfc_message_id: 'original@example.test' } });
    table.upsert(mail('other-thread', 20, 'U'));
    const link = await service.threadChat({ email: { slug: 'gmail', record_id: original.record_id } });
    if (link.state !== 'ready') throw new Error('Expected a linked Chat');
    const linkedId = link.chat_session_id;
    chatStore.createSession({ id: linkedId, now: 1_000 });
    await chatStore.appendMessage({ ...saved(linkedId), id: 'ask', role: 'user', content: 'What do they want?', ts: 1_001 });
    await chatStore.appendMessage({ ...saved(linkedId), id: 'answer', role: 'assistant', content: 'A longer lease.', ts: 1_002 });
    const { record: arrival } = buildRecord({ source_id: 'new-reply', rfc_message_id: '<new@example.test>',
      headers: { 'in-reply-to': '<original@example.test>' }, direction: 'inbound',
      from: 'anna@example.com', to: ['owner@example.com'], cc: [], subject: 'Lease renewal', thread_id: 'T',
      folder_or_label: 'INBOX', is_read: false, is_flagged: false, has_attachments: false, received_at: 30,
      body_text: 'Could you confirm two years?' }, () => 30);
    table.upsert({ ...arrival, body_inline: 'Could you confirm two years?' });
    const { session_id: branchId } = await chatStore.branchSession!({ session_id: linkedId, message_id: 'answer', creation_id: randomUUID() });

    const handlers = buildChatTier1Handlers({ getCollectionRegistry: () => mailboxes } as unknown as ChatToolHandlerDeps);
    const dispatches: string[] = [];
    const registry: InternalToolRegistry = {
      list: () => TOOLS, listByTier: tier => tier === 1 ? TOOLS : [],
      getByName: name => TOOLS.find(tool => tool.name === name) ?? null,
      subscribeRefresh: () => () => undefined,
      dispatch: async (name, args, ctx) => { dispatches.push(name); return handlers[name]!(args, ctx); },
    };
    const inputs: Array<Record<string, unknown>> = [];
    const turn = (session_id: string, script: Array<Partial<AIOutput>>) => {
      const real = createChatOrchestrator({ chatStore, registry, selfSignature: signature, broadcast: { emit() {} },
        resolveLinkedMailThreads: service.linkedChatThreadReader,
        executeAiCall: async (_manifest, input) => {
          const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, unknown>;
          if (!Array.isArray(packet.available_tools)) return { body: {} };
          inputs.push(packet);
          return { body: { response: '', events: [], tool_calls: [], ...script.shift() } };
        },
      });
      const turns: Array<Promise<unknown>> = [];
      const orchestrator = { ...real, runTurn: (input: ChatTurnInput) => { const run = real.runTurn(input); turns.push(run); return run; } };
      return { send: async (message: string) => {
        await handleSend({ store: chatStore, orchestrator, selfSignature: signature } as never,
          { session_id, picker_state: { current: 'self' }, message });
        await Promise.all(turns);
      } };
    };

    await turn(branchId, [
      { tool_calls: [{ tool: 'mail.search', args: { linked_thread: true } }] },
      { tool_calls: [{ tool: 'mail.read', args: { slug: 'gmail', record_id: arrival.record_id } }] },
      { response: 'Yes, two years works for me.', mail_reply_draft: { slug: 'gmail', record_id: arrival.record_id } },
    ]).send('Draft a reply to the newest email.');

    expect(inputs[0]?.in_flight_context).toContain('linked_thread');
    expect(dispatches).toEqual(['mail.search', 'mail.read']);
    const observed = inputs.flatMap(input => Array.isArray(input.prior_tool_calls) ? input.prior_tool_calls : []);
    expect(observed).toContainEqual(expect.objectContaining({ tool_name: 'mail.search', result: expect.objectContaining({
      matches: [arrival.record_id, 'original'].map(record_id => expect.objectContaining({ record_id, collection_slug: 'gmail' })),
    }) }));
    const answer = (await chatStore.listMessages(branchId)).at(-1)!;
    expect(answer).toMatchObject({ role: 'assistant', content: 'Yes, two years works for me.',
      mail_reply_draft: { slug: 'gmail', record_id: arrival.record_id, original_message_id: '<new@example.test>',
        conversation: { thread_id: 'T', incarnation: 'enrolled:gmail' } } });
    // A new answer in the branch is its own proposal.
    expect(answer.mail_reply_draft).not.toHaveProperty('proposal_id');
    // The original Chat is untouched, and Mail still opens it for the thread.
    expect((await chatStore.listMessages(linkedId)).map(message => message.id)).toEqual(['ask', 'answer']);
    await expect(service.threadChat({ email: { slug: 'gmail', record_id: arrival.record_id } }))
      .resolves.toMatchObject({ state: 'ready', chat_session_id: linkedId });

    // A Chat that is neither linked nor branched from a linked one is not told about linked mail.
    chatStore.createSession({ id: 'unrelated', now: 2_000 });
    inputs.length = 0;
    await turn('unrelated', [{ response: 'Nothing is linked here.' }]).send('Anything new?');
    expect(String(inputs[0]?.in_flight_context ?? '')).not.toContain('linked_thread');
  } finally {
    db.close();
  }
});

describe('D-408 — what is new in the linked thread since the last answer', () => {
  it('counts from the last answer with text', () => {
    expect(lastChatAnswerAt([])).toBeUndefined();
    expect(lastChatAnswerAt([{ role: 'user', content: 'Hi', ts: 1 }, { role: 'assistant', content: 'Hello', ts: 2 },
      { role: 'user', content: 'More?', ts: 3 }, { role: 'assistant', content: '  ', ts: 4 }])).toBe(2);
  });

  it('marks the linked thread\'s emails received after it, and only when the Chat has answered', async () => {
    const db = new Database(':memory:');
    try {
      const table = createCollectionTable({ db, platform: 'mail', slug: 'gmail' });
      table.upsert(mail('older', 100, 'T'));
      table.upsert(mail('newer', 500, 'T'));
      const mailboxes = { get: (platform: string, slug: string) => platform === 'mail' && slug === 'gmail' ? table : undefined,
        list: () => [table] };
      const search = buildChatTier1Handlers({ getCollectionRegistry: () => mailboxes } as unknown as ChatToolHandlerDeps)['mail.search']!;
      const read: ReadLinkedMailThreads = async () => [{ slug: 'gmail', thread_id: 'T', seed_record_id: 'older' }];
      const ctx = (state: Map<string, unknown>) => ({ channel: 'internal_function_call', session_id: 's', turn_id: 't', turn_state: state,
        execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 's', user_id: 'owner' } }) as unknown as ChatDispatchContext;
      const answered = await search({ linked_thread: true }, ctx(new Map<string, unknown>([
        [LINKED_MAIL_THREADS_STATE_KEY, read], [LINKED_MAIL_LAST_ANSWER_STATE_KEY, 300]])));
      expect(answered).toMatchObject({ ok: true, result: { new_since_last_answer_count: 1, matches: [
        expect.objectContaining({ record_id: 'newer', new_since_last_answer: true }),
        expect.not.objectContaining({ new_since_last_answer: true }),
      ] } });
      const first = await search({ linked_thread: true }, ctx(new Map<string, unknown>([[LINKED_MAIL_THREADS_STATE_KEY, read]])));
      expect(first).toMatchObject({ ok: true, result: { matches: [{ record_id: 'newer' }, { record_id: 'older' }],
        citation_hint: expect.stringContaining('make those words a link to its source_url') } });
      expect(JSON.stringify(first)).not.toContain('new_since_last_answer');
    } finally {
      db.close();
    }
  });
});
