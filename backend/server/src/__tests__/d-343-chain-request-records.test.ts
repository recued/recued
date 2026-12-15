/** 2026-12-11 (D-343 §10.47; the owner: "go ahead with the proposed approaches") — a turn that carries an answered write on
 *  (a continuation, D-337) reads the request records of the request its chain began with, however deep, and a write such a
 *  turn proposed counts under that request. One level only, a continuation of a continuation had no owner message at
 *  either level and read no records at all, and a write proposed by a continuation was in no record once it ran. In the
 *  D-342 §36 season the evening's turn after the record's yes then made Thursday's move again, and the turn after that
 *  told the owner the day's record still waited for their approval after it had run (replayed, Qwen: 8 of 8 each; 0 of 8
 *  each with the chain's records). */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatMessage, InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { planApproval, registerPreflightHandler } from '@recued/gateway';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { createHeldResultTurnStore } from '../storage/chat-held-result-store.js';
import { createChatOrchestrator, type ChatTurnInput } from '../chat-orchestrator.js';
import { calendarChatUpdateInput } from '../collections/calendar/chat-update-input.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { createHeldResultContinuations, createCarriedHeldResults } from '../chat-held-results.js';
import { buildWaitedCallsContext } from '../chat-waited-calls-context.js';
import { createHeldChatWrites, createHoldTier1Write, createRunApprovedTier1Write,
  createHeldPlanAskAnswerer, createHoldExpiredReader, settleChatRun } from '../chat-held-writes.js';
import { handlePlanApprove } from '../chat-handler.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { BRIEF_INSTRUCTION, __clearSessionBriefs, __clearUnfoldedUserMessages } from '../chat-rolling-brief.js';
import { approvedActionState, cancelledApprovalState, completedHeldActionState, pendingApprovalState,
  unconfirmedHeldActionState } from '../chat-request-evidence.js';
import { ordinaryLocalFixture } from './ordinary-local-mutations-fixture.js';
import { resourceFixtureDisposers } from './preapproval-resources-fixture.js';

beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });
const databases: Database.Database[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) db.close();
  for (const dispose of resourceFixtureDisposers.splice(0).reverse()) await dispose();
  __clearSessionBriefs(); __clearUnfoldedUserMessages();
});

// ── The records' state: a plan a continuation proposed counts under its chain's request ─────────────────────────────
const key = new Uint8Array(32).fill(4);
const registry = { getByName: (name: string): ToolEntry | null => name === 'calendar.update'
  ? { name, tier: 1, classification: 'write', description: name, topic_tags: [],
    concurrency_safe: false, arg_schema: { type: 'object' } } : null };
/** The owner's message that began the chain ('root'); 'cont' is a turn that carried an answered write on, with none. */
const owner: ChatMessage = { id: 'owner', session_id: 's', turn_id: 'root', target_server: 'self',
  role: 'user', content: 'That\'s everything for today.', ts: 1, contributor: 'user',
  picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: 'test', instance_id: 'local' } },
  model_used: { provider: 'test', model_id: 'test' } };
const rootOf = (turn: string): string => (turn === 'cont' ? 'root' : turn);
const storeFixture = () => {
  const db = new Database(':memory:'); databases.push(db); ensureChatSchema(db);
  createChatStore(db, () => key).createSession({ id: 's', now: 1 });
  const plans = createSqliteChatPlanStore(db, () => key, () => 100);
  const proposed = async (id: string, turn_id: string) => {
    const plan = planApproval.buildPlanProposal({ session_id: 's', turn_id, tool: 'calendar.update', tier: 1,
      classification: 'write', args: { source_id: 'strength', summary: id }, mintId: () => id, now: () => 2 });
    await plans.put({ ...plan, hold: { run_id: 'run-' + id } });
    return plan;
  };
  const ran = async (id: string, turn_id: string, receipt: 'completed' | 'unknown' = 'completed') => {
    const plan = await proposed(id, turn_id);
    await plans.resolve(plan.plan_id, 'approved', 3);
    await plans.consumeForDispatch!(plan.plan_id, 4, plan.turn_id);
    await plans.recordExecution!(plan.plan_id, receipt === 'completed'
      ? { status: 'completed', turn_id: plan.turn_id, run_id: 'run-' + id, result_ref: 'held-write:' + id }
      : { status: 'unknown', turn_id: plan.turn_id });
    return plan;
  };
  return { plans, proposed, ran };
};

it('counts a write a continuation proposed under the request its chain began with, by the host\'s record of the chain', async () => {
  const { plans, ran } = storeFixture();
  await ran('move', 'root'); await ran('record', 'cont');
  const rows = await plans.readCompletedHeldEvidenceRows('s');
  // As before: its own turn has no owner message, so it is in no record, and the list says it is incomplete.
  const before = completedHeldActionState(rows, 's', [owner], registry, 100);
  expect(before.actions.map((a) => a.plan_id)).toEqual(['move']);
  expect(before.incomplete).toBe(true);
  // Its chain's request: both, each for the owner's message that began it.
  const after = completedHeldActionState(rows, 's', [owner], registry, 100, rootOf);
  expect(after.incomplete).toBe(false);
  expect(after.actions.map((a) => [a.plan_id, a.completed_for_request_id, a.owner_request.text])).toEqual(expect.arrayContaining([
    ['move', 'root', 'That\'s everything for today.'], ['record', 'root', 'That\'s everything for today.']]));
  expect(after.actions).toHaveLength(2);
  // Its authority is still the owner's message: a chain's request with none, or one only Recued wrote, gives nothing.
  expect(completedHeldActionState(rows, 's', [], registry, 100, rootOf).actions).toEqual([]);
  expect(completedHeldActionState(rows, 's', [{ ...owner, role: 'system' }], registry, 100, rootOf).actions).toEqual([]);
  // A chain the host cannot read is the turn itself, as before.
  expect(completedHeldActionState(rows, 's', [owner], registry, 100, () => { throw new Error('closed'); }).actions
    .map((a) => a.plan_id)).toEqual(['move']);
});

it('reads the same way for an unconfirmed write, a pending one, an approved one and a cancelled one', async () => {
  const { plans, proposed, ran } = storeFixture();
  await ran('lost', 'cont', 'unknown');
  const unconfirmed = unconfirmedHeldActionState(await plans.readCompletedHeldEvidenceRows('s'), 's', [owner], registry, 100, rootOf);
  expect(unconfirmed.actions.map((a) => [a.plan_id, a.attempted_for_request_id])).toEqual([['lost', 'root']]);
  await proposed('asked', 'cont');
  const pending = pendingApprovalState(await plans.readPendingEvidenceRows('s'), 's', [owner], registry, 100, rootOf);
  expect(pending.plans.map((p) => [p.plan_id, p.proposed_for_request_id, p.owner_request?.text]))
    .toEqual([['asked', 'root', 'That\'s everything for today.']]);
  // Without the chain, as before: the continuation's own turn, and no owner request.
  expect(pendingApprovalState(await plans.readPendingEvidenceRows('s'), 's', [owner], registry, 100).plans[0])
    .toMatchObject({ proposed_for_request_id: 'cont' });
  expect(pendingApprovalState(await plans.readPendingEvidenceRows('s'), 's', [owner], registry, 100).plans[0])
    .not.toHaveProperty('owner_request');
  await plans.resolve('asked', 'approved', 5);
  const approved = approvedActionState(await plans.readPendingEvidenceRows('s'), 's', [owner], registry, 6, rootOf);
  expect(approved.actions.map((a) => [a.plan_id, a.approved_for_request_id])).toEqual([['asked', 'root']]);
  const declined = await proposed('declined', 'cont');
  await plans.resolve(declined.plan_id, 'cancelled', 7);
  const cancelled = cancelledApprovalState(await plans.readCancelledEvidenceRows('s'), 's', [owner], registry, 8, rootOf);
  expect(cancelled.plans.map((p) => [p.plan_id, p.proposed_for_request_id])).toEqual([['declined', 'root']]);
});

// ── The production flow: an owner's request, a held write, the turn its yes starts holds a second, and the turn after ─
const signature = { server_kind: 'recued', version: 'test', instance_id: 'chain-records' } as const;
// The fixture's one event (`meeting`): each write is reviewed against it before it is held.
const ownerText = 'Set the summary of the event with source_id "meeting" to "Friday 16:00", then to "Recorded".';
const move = { source_id: 'meeting', summary: 'Friday 16:00' };
const record = { source_id: 'meeting', summary: 'Recorded' };
const tools: ToolEntry[] = ['calendar.update'].map(name => ({ name, tier: 1, classification: 'write', description: name,
  arg_schema: { type: 'object' }, topic_tags: [], concurrency_safe: false }));

/** Runs the chain and returns what each model call was given. `wired`: the orchestrator reads the host's record of the
 *  chain, as the composition root wires it (`requestRootTurnOf` from the held-result turn store). */
const chain = async (wired: boolean) => {
  const f = await ordinaryLocalFixture();
  const chatKey = new Uint8Array(32).fill(9), session = 'chain-records';
  let paused = true, active = 0, ids = 0;
  const packets: { host: boolean; records?: Record<string, any> }[] = [];
  const tick = () => { f.clock.now++; };
  ensureChatSchema(f.db);
  const store = createChatStore(f.db, () => chatKey);
  store.createSession({ id: session, now: f.clock.now });
  store.setRollingBriefEnabled(true);
  const plans = createSqliteChatPlanStore(f.db, () => chatKey, () => f.clock.now);
  const turnStore = createHeldResultTurnStore(f.db, () => f.clock.now);
  const broadcast = { emit: () => {} };
  const registry: InternalToolRegistry = { list: () => tools, listByTier: () => tools,
    getByName: name => tools.find(tool => tool.name === name) ?? null, subscribeRefresh: () => () => {},
    // The local calendar's own update, as the fixture's chat runs it: its receipt is what the record shows.
    dispatch: async (_name, input) => { tick(); return { ok: true, result: await f.execution.executorConfig.kernelDispatchers!
      .calendarUpdate!(calendarChatUpdateInput({ calendar_id: 'local', ...(input as Record<string, unknown>) })) }; } };
  f.execution.tier1Registry = () => registry;
  f.execution.now = () => f.clock.now;
  f.execution.runApprovedTier1Write = createRunApprovedTier1Write({ plans,
    getResourceReview: () => f.execution.executorConfig.resourceReview, broadcast, now: () => f.clock.now });
  let carry: ReturnType<typeof createCarriedHeldResults> | undefined;
  let host = false;
  const raw = createChatOrchestrator({ chatStore: store, registry, planApprovalStore: plans,
    readPendingApprovalRows: id => plans.readPendingEvidenceRows(id),
    readCancelledApprovalRows: id => plans.readCancelledEvidenceRows(id),
    readCompletedHeldActionRows: plans.readCompletedHeldEvidenceRows?.bind(plans),
    ...(wired ? { requestRootTurnOf: (turn_id: string) => turnStore.rootTurnOf?.(turn_id) } : {}),
    buildInFlightContext: (source, telling) => buildWaitedCallsContext(store.toolCalls, source,
      id => new Set([...turnStore.delivered(id), ...(telling ?? [])])),
    carriedHeldResults: id => carry?.(id) ?? Promise.resolve(undefined),
    holdTier1Write: createHoldTier1Write(() => f.execution), settleHeldCall: async () => undefined,
    getResourceReview: () => f.execution.executorConfig.resourceReview, validateLocalMutation: () => {},
    selfSignature: signature, broadcast, auditLog: f.execution.auditLog,
    now: () => f.clock.now, mintId: () => 'chain-' + (++ids),
    executeAiCall: async (_manifest, input) => {
      tick();
      const system = String(input['llm.system_prompt']), packet = JSON.parse(String(input['llm.prompt']));
      if (system.startsWith(BRIEF_INSTRUCTION)) return { body: { intent: ownerText, constraints: [], pending: [], findings: [] } };
      packets.push({ host, records: packet.request_execution_context });
      // The owner's turn holds the move; the turn the move's yes starts holds the record; the one after answers.
      const nth = packets.filter(p => p.host === host).length;
      if (!host && nth === 1) return { body: { response: '', events: [], tool_calls: [{ tool: 'calendar.update', args: move }] } };
      if (host && nth === 1) return { body: { response: '', events: [], tool_calls: [{ tool: 'calendar.update', args: record }] } };
      return { body: { response: 'Moved and recorded.', events: [], tool_calls: [], nothing_outstanding: true } };
    },
  });
  const observed = { ...raw, runTurn: async (input: ChatTurnInput) => {
    active++; host = input.held_results !== undefined;
    try { return await raw.runTurn(input); } finally { active--; host = false; }
  } };
  const queued = withQueuedChatTurns(observed, { db: f.db, store, getKey: () => chatKey, pollMs: 5,
    isPaused: () => paused, broadcast });
  const queue = queued.turnQueue!;
  carry = createCarriedHeldResults({ turns: turnStore, queue });
  const continuations = createHeldResultContinuations({ turns: turnStore, queue,
    runTurn: input => observed.runTurn(input), later: () => { throw new Error('Unexpected retry'); } });
  const held = createHeldChatWrites({ plans, chatStore: store, broadcast, signature,
    now: () => f.clock.now, continueConversation: continuations.continueWith });
  registerPreflightHandler(f.block, { checkpointStore: f.execution.checkpointStore!,
    resumer: createPreflightResumer({ getExecuteDeps: () => f.execution, auditLog: f.execution.auditLog!,
      gatedActionStore: f.execution.gatedActionStore,
      onRunSettled: settleChatRun(held, async () => { throw new Error('Unexpected ordinary settlement'); }) }) });
  const rpc = { store, orchestrator: queued, selfSignature: signature, planApprovalStore: plans,
    broadcast, now: () => f.clock.now, auditLog: f.execution.auditLog,
    answerHeldPlanAsk: createHeldPlanAskAnswerer(f.block, createHoldExpiredReader({
      checkpointStore: f.execution.checkpointStore!, gatedActionStore: f.execution.gatedActionStore! })) };
  const idle = () => vi.waitFor(async () => {
    expect((await queue.snapshot(session)).turns.filter(t => ['queued', 'running', 'cancelling'].includes(t.status))).toEqual([]);
    expect(active).toBe(0);
  }, { timeout: 30_000, interval: 10 });
  /** Approves the one write waiting, and waits for the turn its yes starts to have called the model (`calls`). */
  const approveOnly = async (calls: number) => {
    const pending = await plans.listPending(session);
    expect(pending).toHaveLength(1);
    tick();
    await handlePlanApprove(rpc, { plan_id: pending[0]!.plan_id });
    await vi.waitFor(async () => expect((await plans.listForSession!(session))
      .find(record => record.plan.plan_id === pending[0]!.plan_id)?.execution?.status).toBe('completed'));
    await vi.waitFor(() => expect(packets.length).toBeGreaterThanOrEqual(calls), { timeout: 30_000, interval: 10 });
    paused = false; await idle();
    return pending[0]!;
  };
  try {
    tick(); paused = false;
    await queued.runTurn({ session_id: session, message: ownerText, picker_state: { current: 'self' } });
    await idle();
    const first = await approveOnly(2);
    const second = await approveOnly(3);
    return { packets, first, second };
  } finally { paused = true; queue.close(); }
};

it('gives a continuation of a continuation the records of the request its chain began with, each write it ran among them', async () => {
  const { packets, first, second } = await chain(true);
  const [ownerTurn, afterMove, afterRecord] = packets;
  expect(packets.map(p => p.host)).toEqual([false, true, true]);
  expect(ownerTurn!.records?.completed_held_actions?.actions ?? []).toEqual([]);
  // The turn the move's yes started: one level, as before: the move.
  expect(afterMove!.records?.completed_held_actions?.actions.map((a: { plan_id: string }) => a.plan_id)).toEqual([first.plan_id]);
  // The turn the record's yes started, a continuation of a continuation: the request, and both writes, each for it.
  expect(second.turn_id).not.toBe(first.turn_id);
  expect(afterRecord!.records?.current_request).toMatchObject({ request_id: first.turn_id, text: ownerText });
  const actions = afterRecord!.records!.completed_held_actions.actions as Array<{ plan_id: string; completed_for_request_id: string;
    owner_request: { text: string }; args: unknown }>;
  expect(actions.map(a => a.plan_id).sort()).toEqual([first.plan_id, second.plan_id].sort());
  for (const action of actions) {
    expect(action.completed_for_request_id).toBe(first.turn_id);
    expect(action.owner_request.text).toBe(ownerText);
  }
  expect(actions.find(a => a.plan_id === second.plan_id)?.args).toEqual(record);
  expect(afterRecord!.records!.completed_held_actions.incomplete).toBe(false);
}, 60_000);

it('without the host\'s record of the chain, that turn reads no records at all (the defect it fixes)', async () => {
  const { packets, first } = await chain(false);
  const [, afterMove, afterRecord] = packets;
  expect(afterMove!.records?.completed_held_actions?.actions.map((a: { plan_id: string }) => a.plan_id)).toEqual([first.plan_id]);
  expect(afterRecord!.records).toBeUndefined();
}, 60_000);
