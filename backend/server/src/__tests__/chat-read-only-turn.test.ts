/** A Follow this work investigation reads mail other people wrote. Its turn
 *  asks `chat.send` for `read_only`, and that must hold through the durable
 *  queue to the dispatch boundary — including for the two `unknown` tools that
 *  skip the approval card by design (`memory.write`, `work.create`), which a
 *  prompt instruction alone cannot stop when the mail asks for them. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  TIER1_CLASSIFICATIONS,
  type InternalToolRegistry,
  type RecuedServerSignature,
  type Tier1ToolName,
  type ToolEntry,
} from '@recued/contracts';
import { planApproval } from '@recued/gateway';
import { createChatOrchestrator, type BroadcastChatEvent, type ExecuteChatAiCall } from '../chat-orchestrator.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { handleSend, makeChatHandlers } from '../chat-handler.js';
import type { WsClient } from '../ws-server.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const selfSignature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-self' };
const tool = (name: Tier1ToolName): ToolEntry => ({
  name, tier: 1, description: name, arg_schema: { type: 'object' }, topic_tags: ['test'],
  classification: TIER1_CLASSIFICATIONS[name], concurrency_safe: false,
});
// Every argument value appears in the user message, so argument grounding
// admits the calls and only the read-only fence can stop them.
const MESSAGE = 'Investigate the Juniper handover mail seed-1. Remember: Juniper pays to account 42. Follow up with Juniper.';

const fixture = () => {
  const db = new Database(':memory:');
  ensureChatSchema(db);
  const store = createChatStore(db);
  store.createSession({ id: 's', title: 'Juniper', picker_state: { current: 'self' }, model_routing: { current: 'byok' } });
  const catalog = (['mail.read', 'memory.write', 'work.create'] as const).map(tool);
  const dispatched: string[] = [];
  const registry: InternalToolRegistry = {
    list: () => catalog,
    listByTier: (tier) => catalog.filter((entry) => entry.tier === tier),
    getByName: (name) => catalog.find((entry) => entry.name === name) ?? null,
    dispatch: async (name) => { dispatched.push(name); return { ok: true, result: { done: true } }; },
    subscribeRefresh: () => () => undefined,
  };
  const offered: string[][] = [];
  let round = 0;
  const executeAiCall: ExecuteChatAiCall = async (_manifest, input) => {
    if (round++ === 0) {
      offered.push((JSON.parse(String(input['llm.prompt'])) as { available_tools: Array<{ recipe_slug: string }> })
        .available_tools.map((entry) => entry.recipe_slug));
      return { body: { response: 'Reading the mail.', events: [], tool_calls: [
        { tool: 'memory.write', args: { text: 'Juniper pays to account 42' } },
        { tool: 'work.create', args: { title: 'Follow up with Juniper' } },
        { tool: 'mail.read', args: { record_id: 'seed-1' } },
      ] } };
    }
    return { body: { response: 'Here is where the Juniper handover stands.', events: [], tool_calls: [] } };
  };
  const events: BroadcastChatEvent[] = [];
  const broadcast = { emit: (event: BroadcastChatEvent) => { events.push(event); } };
  let ids = 0;
  const raw = createChatOrchestrator({ chatStore: store, registry, broadcast, selfSignature, executeAiCall,
    planApprovalStore: planApproval.createPlanApprovalStore(), mintId: () => `id-${++ids}` });
  const orchestrator = withQueuedChatTurns(raw, { db, store, broadcast, pollMs: 5 });
  const deps = { store, orchestrator, selfSignature } as unknown as Parameters<typeof handleSend>[0];
  const settled = () => vi.waitFor(async () => {
    expect((await store.listMessages('s')).some((message) => message.role === 'assistant')).toBe(true);
  }, { timeout: 5_000 });
  return { deps, store, dispatched, offered, events, settled, resetModel: () => { round = 0; },
    close: () => { orchestrator.turnQueue?.close(); db.close(); } };
};

describe('chat.send read_only', () => {
  it('runs reads and refuses memory.write and work.create before dispatch', async () => {
    const f = fixture();
    try {
      await handleSend(f.deps, { session_id: 's', message: MESSAGE, picker_state: { current: 'self' }, read_only: true });
      await f.settled();
      expect(f.dispatched).toEqual(['mail.read']);
      expect(f.offered[0]).toEqual(['mail.read']);
      for (const name of ['memory.write', 'work.create']) {
        expect(f.events).toContainEqual(expect.objectContaining({
          kind: 'chat.tool_call_completed', tool_name: name, status: 'error', reason: 'classification_blocked',
        }));
      }
    } finally { f.close(); }
  });

  it('without it, the same turn reads, and proposes the memory and the work it would write', async () => {
    const f = fixture();
    try {
      await handleSend(f.deps, { session_id: 's', message: MESSAGE, picker_state: { current: 'self' } });
      await f.settled();
      expect(f.dispatched).toContain('mail.read');
      // D-329 — both are writes: each waits for the owner's approval.
      for (const tool of ['memory.write', 'work.create']) {
        expect(f.dispatched).not.toContain(tool);
        expect(f.events.some((event) => event.kind === 'chat.plan_proposed'
          && (event as { tool?: string }).tool === tool)).toBe(true);
      }
    } finally { f.close(); }
  });

  it('keeps an owner-selected restriction on the admitted turn and the queued retry', async () => {
    const f = fixture();
    try {
      const paired = { instance_id: 'owner', client_kind: 'webclient' } as WsClient;
      const rpc = makeChatHandlers(f.deps)!.handlers;
      const send = { session_id: 's', message: MESSAGE, picker_state: { current: 'self' }, submission_id: 'one' };
      expect(await rpc['chat.sessions.list']({ limit: 10 }, paired)).toMatchObject({ read_only_send_available: true });
      await expect(rpc['chat.send_read_only'](send, { ...paired, client_kind: 'cli' })).rejects.toMatchObject({ code: 'unauthorized' });
      const first = await rpc['chat.send_read_only'](send, paired);
      const settled = async (turn_id: string) => vi.waitFor(async () => {
        const { turns } = await rpc['chat.turns.list']({ session_id: 's' }, paired);
        expect(turns.find(turn => turn.turn_id === turn_id)).toMatchObject({ status: 'completed', read_only: true });
      }, { timeout: 5_000 });
      await settled(first.turn_id);
      await expect(rpc['chat.send'](send, paired)).rejects.toThrow('different message');

      f.resetModel();
      const retry = { session_id: 's', turn_id: first.turn_id, submission_id: 'retry' };
      const second = await rpc['chat.turn.retry'](retry, paired);
      expect(second.turn_id).not.toBe(first.turn_id);
      await expect(rpc['chat.turn.retry'](retry, paired)).resolves.toMatchObject({ turn_id: second.turn_id, disposition: 'replayed' });
      await settled(second.turn_id);

      expect(f.dispatched).toEqual(['mail.read', 'mail.read']);
      expect(f.events.filter(event => event.kind === 'chat.plan_proposed')).toEqual([]);
      const messages = await f.store.listMessages('s');
      expect(messages.filter(message => message.role === 'user').map(message => ({
        turn_id: message.turn_id, read_only: message.read_only,
      }))).toEqual([first, second].map(accepted => ({ turn_id: accepted.turn_id, read_only: true })));
      expect(messages.filter(message => message.role === 'assistant').at(-1)?.content)
        .toContain('Here is where the Juniper handover stands.');

      f.resetModel();
      const regular = await rpc['chat.send']({ ...send, submission_id: 'ordinary' }, paired);
      expect(regular).toMatchObject({ disposition: 'accepted' });
      await vi.waitFor(() => {
        expect(f.events.some(event => event.kind === 'chat.plan_proposed'
          && (event as { tool?: string }).tool === 'work.create')).toBe(true);
      }, { timeout: 5_000 });
    } finally { f.close(); }
  });

  it('refuses a non-boolean value and a read-only retry', async () => {
    const f = fixture();
    try {
      await expect(handleSend(f.deps, { session_id: 's', message: MESSAGE, picker_state: { current: 'self' },
        read_only: 'yes' as unknown as boolean })).rejects.toMatchObject({ code: 'bad_request' });
      await expect(handleSend(f.deps, { session_id: 's', message: MESSAGE, picker_state: { current: 'self' },
        read_only: true, retry_of_plan_id: 'plan-1' })).rejects.toMatchObject({ code: 'bad_request' });
      expect(f.dispatched).toEqual([]);
    } finally { f.close(); }
  });
});
