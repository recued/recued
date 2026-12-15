/** 2026-12-01 (the owner, of the findings on pursuits → agenda → closing → advancing: "go ahead with your list of
 *  order") — a messenger turn from the connection's enrolled owner reads the host's own records of the owner's
 *  requests (`request_execution_context`: what waits for their answer, what was approved, cancelled or done), as the
 *  app's chat does.
 *
 *  Since 2026-11-30 a turn's carry keeps no call still waiting (`chat-turn-carry.ts` `isPendingCall`): the season drive's
 *  "awaiting_approval" rode on for days after the owner approved. The app's chat is told what waits by these records
 *  instead; a Telegram turn was given none, so a message sent while the day's record waited could not see it waiting.
 *  D-412 ruling 2 ("enrolled sender only for now") gives them to the enrolled owner's messages alone, as the lookups.
 *
 *  Through the REAL orchestrator (whole turns, a model's rounds), plan store and hold, as D-348's turns are driven: the
 *  first message's write is held for the owner's answer, and the second message's request carries it. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createInMemorySessionStore, type Channel, type ChannelInbound } from '@recued/chat';
import {
  type AIOutput,
  type ChatDispatchResult,
  type Checkpoint,
  type ExecutionSource,
  type InternalToolRegistry,
  type RecuedServerSignature,
  type ToolEntry,
} from '@recued/contracts';
import { registerPreflightHandler } from '@recued/gateway';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type NotificationSettings, type PendingAsk,
} from '@recued/notification';
import {
  createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry, type CheckpointStore,
} from '@recued/storage';

import { createChatOrchestrator } from '../chat-orchestrator.js';
import { createHoldTier1Write } from '../chat-held-writes.js';
import { __clearSessionBriefs, __clearUnfoldedUserMessages, BRIEF_INSTRUCTION } from '../chat-rolling-brief.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { createGatedActionStore, type GatedActionRecord } from '../gated-action-store.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createMcpActionStore, type McpActionRecord } from '../mcp-action-store.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { createRecipeStore } from '../recipe-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';

const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-d412-records' };
const NOW = 1_762_000_000_000;
const SESSION = 'messenger:telegram:42';
const entry = (name: string): ToolEntry => ({
  name, tier: 1, description: name, arg_schema: { type: 'object' }, topic_tags: [], classification: 'write', concurrency_safe: false,
});
const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

const addTask = (title: string): AIOutput => ({ response: '', events: [], tool_calls: [{ tool: 'work.create', args: { kind: 'task', title } }] });
const done = (text: string): AIOutput => ({ response: text, events: [], tool_calls: [] });

/** The owner's Telegram conversation, with the running note on (whose records the turn reads), and a turn's model
 *  scripted round by round: every main-turn packet it is sent is kept. */
const fixture = () => {
  let clock = NOW;
  const now = () => clock;
  const db = new Database(':memory:'); databases.push(db);
  ensureChatSchema(db);
  const chatStore = createChatStore(db);
  chatStore.setRollingBriefEnabled(true);
  const plans = createSqliteChatPlanStore(db, undefined, now);
  const registry: InternalToolRegistry = {
    list: () => [entry('work.create')], listByTier: (tier) => (tier === 1 ? [entry('work.create')] : []),
    getByName: (name) => (name === 'work.create' ? entry(name) : null),
    dispatch: async (): Promise<ChatDispatchResult> => ({ ok: true, result: { created: true } }),
    subscribeRefresh: () => () => undefined,
  };
  const rows = new Map<string, Checkpoint>();
  const checkpointStore = {
    write: async (c: Checkpoint) => { rows.set(c.checkpoint_id, c); },
    get: async (id: string) => rows.get(id) ?? null,
    delete: async (id: string) => { rows.delete(id); },
    listByRun: async (r: string) => [...rows.values()].filter((c) => c.run_id === r),
    list: async () => [...rows.values()],
    size: async () => rows.size,
  } as unknown as CheckpointStore;
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
  const askStore = createAskStore(createInMemoryCollection<PendingAsk>());
  const block = createNotificationBlock({
    askStore, channels: [createUiChannel({ busSink: () => undefined })],
    settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
  });
  let seq = 0;
  const executeDeps = {
    recipeStore: createRecipeStore('/nonexistent'),
    executorConfig: { manifests: createManifestRegistry('/nonexistent') },
    baseVault: {},
    internalRegistry: registry,
    tier1Registry: () => registry,
    checkpointStore,
    preflightNotifier: block,
    gatedActionStore: createGatedActionStore(createInMemoryCollection<GatedActionRecord>()),
    mcpActionStore: createMcpActionStore(createInMemoryCollection<McpActionRecord>()),
    approvalResumeAuthority: {
      resolve: ({ execution_source }: { execution_source: ExecutionSource }) => ({ admitted: true, execution_source }),
    },
    opAdmissionGate: { isOpGranted: () => true, isFrozenByPause: () => false },
    newId: () => `id-${String((seq += 1))}`,
    now,
    auditLog,
  };
  registerPreflightHandler(block, {
    checkpointStore,
    resumer: createPreflightResumer({ auditLog, getExecuteDeps: () => executeDeps as unknown as ExecuteHandlerDeps }),
  });
  let rounds: readonly AIOutput[] = [];
  let round = 0;
  /** Each main-turn packet the model was sent, in order. */
  const packets: Array<Record<string, unknown>> = [];
  const orchestrator = createChatOrchestrator({
    executeAiCall: async (_manifest, input) => {
      const system = String(input['llm.system_prompt'] ?? '');
      if (system.startsWith(BRIEF_INSTRUCTION)) return { body: { intent: '', constraints: [], pending: [], findings: [], completed: [] } };
      const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, unknown>;
      if ('user_message' in packet) packets.push(packet);
      return { body: rounds[Math.min((round += 1), rounds.length) - 1]! };
    },
    chatStore,
    registry,
    selfSignature: signature,
    planApprovalStore: plans,
    // As `wire-chat-orchestrator` wires it.
    readPendingApprovalRows: (sid) => plans.readPendingEvidenceRows(sid),
    auditLog,
    holdTier1Write: createHoldTier1Write(() => executeDeps as never),
    now,
    mintId: () => `mint-${String((seq += 1))}`,
  });
  const sessionStore = createInMemorySessionStore();
  const channel = { surface: 'messenger-telegram', async deliver() { /* the reply is not under test */ }, onInbound() {} } as unknown as Channel;
  const source = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as ExecutionSource;
  /** One Telegram message and its whole turn; `enrolled`: from the connection's enrolled owner (`owner_verified`). */
  const message = async (text: string, turnRounds: readonly AIOutput[], enrolled: boolean) => {
    rounds = turnRounds; round = 0; clock += 60_000;
    sessionStore.append({ session_id: SESSION, surface: 'messenger-telegram', role: 'user', text, ts: clock });
    const inbound = { session_id: SESSION, surface: 'messenger-telegram', text, from: '42', source, dispatch_depth: 0, ts: clock } as ChannelInbound;
    await orchestrator.runMessengerTurn({ channel, sessionStore, inbound, ...(enrolled ? { owner_verified: true as const } : {}) });
  };
  return { message, packets, plans };
};

/** What a packet's records say waits for the owner's answer: each pending plan's tool and arguments, as sent. */
const waiting = (packet: Record<string, unknown> | undefined): string => JSON.stringify(
  (packet?.request_execution_context as { pending_approvals?: unknown } | undefined)?.pending_approvals ?? null);

describe('2026-12-01 — a messenger turn from the enrolled owner reads what waits for their answer', () => {
  it('the second message, sent while the first one\'s write waits, carries it as waiting; from anyone else, no records', async () => {
    const f = fixture();
    await f.message('Add the weekly review task', [addTask('Weekly review'), done('It waits for your approval.')], true);
    // The first message's write is held for the owner's answer.
    expect((await f.plans.readPendingEvidenceRows(SESSION)).plans.map((plan) => plan.tool)).toEqual(['work.create']);
    const before = f.packets.length;
    await f.message('Also remind me to stretch', [done('Noted.')], true);
    const enrolled = f.packets[before];
    expect(enrolled).toHaveProperty('request_execution_context');
    expect(waiting(enrolled)).toContain('work.create');
    expect(waiting(enrolled)).toContain('Weekly review');
    // The same conversation, a message from someone the connection did not enroll: none, as its lookups.
    const after = f.packets.length;
    await f.message('Also remind me to stretch', [done('Noted.')], false);
    expect(f.packets.length).toBeGreaterThan(after);
    expect(f.packets.slice(after).some((packet) => 'request_execution_context' in packet)).toBe(false);
  });
});
