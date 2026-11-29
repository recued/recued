/** Real storage, mail table, work service and RPC handlers; deterministic AI only. */
import { chatMailRefsOf, TIER1_TOOL_DESCRIPTORS, type CollectionRecord, type MailConversationRequest, type MailMessageRef, type ToolEntry } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { buildChatTier1Handlers } from '../../../../backend/server/src/chat-tool-handlers.js';
import { createCollectionRegistry } from '../../../../backend/server/src/collections/registry.js';
import { createCollectionTable } from '../../../../backend/server/src/collections/table.js';
import { getMailConversation } from '../../../../backend/server/src/collections/mail/conversation-read.js';
import { getMailMessage } from '../../../../backend/server/src/collections/mail/message-read.js';
import type { CanonicalMessage } from '../../../../backend/server/src/collections/mail/provider.js';
import { createMailWorkStore } from '../../../../backend/server/src/storage/mail-work-store.js';
import { createMailDraftStore } from '../../../../backend/server/src/storage/mail-drafts.js';
import { createPreapprovalCodec } from '../../../../backend/server/src/storage/preapproval-codec.js';
import { createMailWorkService } from '../../../../backend/server/src/mail-work-service.js';
import { lastChatAnswerAt } from '../../../../backend/server/src/chat-linked-mail.js';
import { makeMailWorkRpcHandlers } from '../../../../backend/server/src/mail-work-rpc-handler.js';
import { createMailThreadReplyPrepareStore } from '../../../../backend/server/src/mail-thread-reply-prepare.js';
import type { WsClient } from '../../../../backend/server/src/ws-server.js';
import { createQueueFixture } from './chat-queue-backend.js';

export const createMailWorkFixture = (options: {
  emit?: import('../../../../backend/server/src/chat-orchestrator.js').ChatBroadcastEmitter['emit'];
  holdClosingBrief?: boolean;
  replyDrafts?: boolean;
  answer?: string;
  modelResponse?: (packet: Record<string, unknown>) => unknown | Promise<unknown>;
} = {}) => {
  const collections = createCollectionRegistry();
  const mailTools = buildChatTier1Handlers({ getCollectionRegistry: () => collections,
    getContactStore: () => undefined, getAuditLog: () => undefined, getEnrichmentStore: () => undefined,
    getRecipeStore: () => { throw new Error('Unexpected recipe'); }, getExecutorConfig: () => { throw new Error('Unexpected execution'); },
    getExecuteRecipe: () => undefined, readMailBody: async record => record.body_inline ?? null });
  const catalog: ToolEntry[] = (['mail.read', 'mail.search'] as const).map(name => ({ ...TIER1_TOOL_DESCRIPTORS[name], tier: 1 }));
  let answerGate: (() => Promise<void>) | undefined;
  let linkedMail: import('../../../../backend/server/src/chat-linked-mail.js').ResolveLinkedMailThreads | undefined;
  const chat = createQueueFixture({ emit: options.emit ?? (() => {}) }, false, false, { ...options,
    resolveLinkedMailThreads: (sessionId, picked) => linkedMail?.(sessionId, picked) ?? Promise.resolve(null),
    beforeAnswer: async () => { await answerGate?.(); },
    pickedMail: ref => {
      const record = collections.get('mail', ref.slug)?.get(ref.record_id);
      return record ? chatMailRefsOf([{ ...ref, from: record.hot_fields.from, subject: record.hot_fields.subject, received_at: record.received_at }])[0] ?? null : null;
    },
    registry: { list: () => catalog, listByTier: () => catalog, getByName: name => catalog.find(entry => entry.name === name) ?? null,
      subscribeRefresh: () => () => {}, dispatch: (name, args, ctx) => {
        if (name !== 'mail.read' && name !== 'mail.search') throw new Error('Unexpected tool');
        return mailTools[name]!(args, ctx);
      } },
  });
  if (!options.holdClosingBrief) chat.release();
  const table = createCollectionTable({ db: chat.db, platform: 'mail', slug: 'work',
    ftsTextFor: row => `${row.hot_fields.subject} ${row.hot_fields.from} ${row.body_inline ?? ''}` });
  let mailboxIncarnation = 'work-fixture-v1';
  const accountEmail = 'owner@example.test';
  const findReplyOriginal = (id: string): CollectionRecord | null => {
    const [first, duplicate] = table.findByHotFieldIn('rfc_message_id', [id]);
    return duplicate ? null : first ?? null;
  };
  const fetchMessage = async (sourceId: string): Promise<CanonicalMessage | null> => {
    const record = table.get(sourceId.replace(/^rfc-/, ''));
    if (!record || record.source_id !== sourceId) return null;
    return {
      source_id: record.source_id, rfc_message_id: `<${record.hot_fields.rfc_message_id}>`,
      from: String(record.hot_fields.from), to: [accountEmail], cc: [], subject: String(record.hot_fields.subject),
      received_at: record.received_at, body_text: record.body_inline ?? '', thread_id: String(record.hot_fields.thread_id),
      folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false, has_attachments: false,
      headers: { 'reply-to': 'Response desk <replydesk@example.test>', references: '<parent@example.test>' },
    };
  };
  const reader = { get: table.get, list: table.list, accountEmail, findReplyOriginal,
    provider: options.replyDrafts ? { fetchMessage } : {} };
  const instances = options.replyDrafts
    ? [{ slug: 'work', adapter_type: 'gmail', send_capable: true, draft_capable: true, account_email: accountEmail, auth_state: 'healthy' }]
    : [];
  collections.register({ platform: 'mail', slug: 'work', get: table.get, list: table.list, search: table.search,
    upsert: table.upsert, delete: id => table.delete(id) !== null,
    gate: createStorageGate({ quota: 1_000_000, reservePct: 0, surface: 'mail-work-browser' }),
    health: () => ({ platform: 'mail', slug: 'work', last_indexed_at: Date.now(), pending_queue_size: 0, error_count_24h: 0, state: 'idle' }),
    sync: { start: async () => {}, stop: async () => {} }, close: async () => {},
    runRetention: async () => { throw new Error('Unexpected retention'); } });
  const addMail = (id: string, thread_id: string, body: string, subject = 'Acme revised offer'): CollectionRecord => {
    // One clock reading: the date header and the received time of one email agree to the millisecond.
    const at = Date.now();
    const record: CollectionRecord = { record_id: id, source_id: `rfc-${id}`, received_at: at, modified_at: at,
      size_bytes: body.length, body_inline: body, hot_fields: { from: 'client@example.test', to: ['owner@example.test'],
        subject, date: new Date(at).toISOString(), thread_id, direction: 'inbound',
        ...(options.replyDrafts ? { rfc_message_id: `${id}@example.test` } : {}) } };
    table.upsert(record); return record;
  };
  addMail('seed', 'client', 'Please prepare a revised offer for Acme.');
  addMail('coworker', 'internal', 'Acme pricing needs approval. Capacity is available.', 'Acme pricing');
  let reviewGate: (() => Promise<void>) | undefined;
  const store = createMailWorkStore(chat.db, createPreapprovalCodec(() => new Uint8Array(32).fill(21)));
  const drafts = options.replyDrafts ? createMailDraftStore(chat.db, createPreapprovalCodec(() => new Uint8Array(32).fill(31))) : undefined;
  const draftPrincipal = { owner_id: 'mail-work-test', contract_id: null, validate() {} };
  const service = createMailWorkService({ store,
    // D-408 slice 8 — as the server composes it: the mailbox's address, and where the Chat's switch is kept.
    mailboxAddress: () => 'owner@example.test',
    replyPrepare: createMailThreadReplyPrepareStore(chat.db),
    registry: { get: (platform, slug) => platform === 'mail' && slug === 'work' ? table : undefined,
      list: () => [{ platform: 'mail', slug: 'work', search: table.search }] },
    body: async record => record.body_inline ?? null,
    mailboxIncarnation: () => mailboxIncarnation,
    hasInvestigation: async sessionId => Boolean(chat.db.prepare("SELECT 1 FROM chat_messages WHERE session_id=? AND role IN ('user','assistant') LIMIT 1").get(sessionId)),
    // As the server composes them (`compose-listeners.ts`): a branch shows its original's thread, and "new" counts
    // mail after the Chat's last answer.
    chatBranchOrigin: sessionId => chat.store.getSession(sessionId)?.branch_origin?.session_id,
    chatLastAnswerAt: async sessionId => lastChatAnswerAt(await chat.store.listRecentConversational(sessionId, 20)),
    ai: async input => {
      await reviewGate?.();
      const packet = JSON.parse(String(input['llm.prompt']));
      const seed = packet.prior_tool_calls.find((call: { result: { subject: string } }) => call.result.subject === 'Acme revised offer');
      return { review_format: 'source_actions_v2', claims: [
        { id: 'f1', kind: 'request', basis: 'email', sources: [seed.result.source], excerpt: { source: seed.result.source, quote: seed.result.body_text, state: 'current' } },
        { id: 'q1', targets: ['f1'], kind: 'question', text: 'Confirm the approval needed before making a new promise.', basis: 'inference', sources: [] },
        { id: 'a1', targets: ['f1'], kind: 'next_action', text: 'Prepare pricing options and ask for approval.', basis: 'inference', sources: [], action: { mode: 'decision', scope: 'pricing options', permission: 'not_contact', permission_quote: null, conditions: [] } },
      ], search_queries: ['Acme pricing'] };
    },
  });
  linkedMail = service.linkedChatThreadReader;
  const handlers = makeMailWorkRpcHandlers(service)!.handlers;
  const client: WsClient = { ws: null, realm: 'mail-work-test', instance_id: 'browser', display_name: 'Browser', connected_at: 0, client_kind: 'webclient',
    client_token_id: 'browser-token' };
  return { service, store, addMail, close: chat.close, releaseChat: chat.release, modelInputs: chat.modelInputs,
    replaceMailbox: () => { mailboxIncarnation = 'work-fixture-v2'; },
    delayChatAnswer: (gate?: () => Promise<void>) => { answerGate = gate; },
    delayReview: (gate?: () => Promise<void>) => { reviewGate = gate; },
    async rpc(method: string, args: Record<string, unknown>): Promise<unknown> {
      if (method === 'execute') throw new Error('This fixture cannot send mail.');
      if (Object.hasOwn(handlers, method)) return handlers[method as keyof typeof handlers](args as never, client);
      if (method === 'collection.listInstances') return { instances: [{ platform: 'mail', slug: 'work', adapter_type: 'gmail',
        auth_state: 'healthy', last_synced_at: Date.now(), caps: { read: 'yes', write: 'no', delete: 'no', watch: 'none', mirror: 'full', auth: 'none', path_style: 'posix' } }] };
      if (method === 'collection.get') return { record: table.get(String(args.record_id)) };
      if (method === 'collection.list') return { records: table.list({ platform: 'mail', slug: 'work', limit: 100 }) };
      if (method === 'mail_fact.email.get') return { fact_count: 0, security_notice: false };
      if (method === 'data.timeline') return { entries: [], timeline: [] };
      if (method === 'collection.mail.conversation.get') return getMailConversation({
        getCollection: slug => slug === 'work' ? reader : undefined,
        getIncarnation: () => mailboxIncarnation,
      }, args as unknown as MailConversationRequest);
      if (method === 'collection.mail.message.get') return getMailMessage({
        getCollection: slug => slug === 'work' ? reader : undefined,
        getIncarnation: () => mailboxIncarnation, listMailInstances: async () => ({ instances }),
      }, args as unknown as MailMessageRef);
      if (method === 'collection.mail.list') return { instances };
      if (method === 'collection.contract.session_grant.list') return { grants: [] };
      if (method === 'collection.contract.listChainRules') return { rules: [] };
      if (method === 'mail.drafts.list') return drafts ? drafts.list(args, draftPrincipal) : { drafts: [], next_cursor: null };
      if (drafts && method === 'mail.drafts.get') return drafts.get(args, draftPrincipal);
      if (drafts && method === 'mail.drafts.create') return drafts.create(args, draftPrincipal);
      if (drafts && method === 'mail.drafts.update') return drafts.update(args, draftPrincipal);
      if (method === 'chat.plans.pending.list') return { plans: [] };
      return chat.rpc(method, args);
    },
  };
};
