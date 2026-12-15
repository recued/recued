/** D-410 slice 10, step 2c-1 — a held call nobody stopped in its time went, and a turn that ends waiting for one: each
 *  told for what it is (§3.6, §4.1), never as the owner's approval. The plan's stamp (`hold.unstopped_at`), what the
 *  model reads of it, the turn's end and its activity line. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  renderTransparencyTemplate, validateTransparencyEvent,
  type ChatDispatchResult, type ChatMessage, type ChatPlanProposal, type InternalToolRegistry, type ResourceReview,
  type ToolEntry, type TransparencyEvent,
} from '@recued/contracts';
import { planApproval } from '@recued/gateway';
import { createHeldChatWrites, createRunApprovedTier1Write } from '../chat-held-writes.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { approvedActionState, completedHeldActionState, unconfirmedHeldActionState, withoutUnsuccessfulAttemptEchoes,
  type RequestExecutionEvidence } from '../chat-request-evidence.js';
import { ACTED_ON_OUTCOME_WORDS, actedOnActionEntry } from '../chat-turn-carry.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';

const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});
const key = new Uint8Array(32).fill(7);
const TOOL = 'calendar.update';
const registry = { getByName: (name: string): ToolEntry | null => name === TOOL
  ? { name, tier: 1, classification: 'write', description: name, topic_tags: [], concurrency_safe: false,
    arg_schema: { type: 'object' } } : null };
const owner: ChatMessage = { id: 'owner', session_id: 's', turn_id: 't', target_server: 'self', role: 'user',
  content: 'Move the review.', ts: 1, contributor: 'user',
  picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: 'test', instance_id: 'local' } },
  model_used: { provider: 'test', model_id: 'test' } };
const fixture = () => {
  const db = new Database(':memory:'); databases.push(db); ensureChatSchema(db);
  createChatStore(db, () => key).createSession({ id: 's', now: 1 });
  const plans = createSqliteChatPlanStore(db, () => key, () => 100);
  const put = async (id: string): Promise<ChatPlanProposal> => {
    const plan = planApproval.buildPlanProposal({ session_id: 's', turn_id: 't', tool: TOOL, tier: 1, classification: 'write',
      args: { source_id: `evt_${id}_735ad` }, mintId: () => id, now: () => 2 });
    await plans.put({ ...plan, hold: { run_id: `run-${id}` } });
    return plan;
  };
  return { db, plans, put };
};

describe('D-410 slice 10, step 2c-1 — the plan of a call nobody stopped in its time', () => {
  it('is approved because it ran, and stamped as no one\'s approval, once; one its dispatch approved keeps when', async () => {
    const { plans, put } = fixture();
    await put('a');
    expect(await plans.goUnstopped!('a', 'run-a', 5))
      .toMatchObject({ status: 'approved', resolved_at: 5, hold: { run_id: 'run-a', unstopped_at: 5 } });
    expect(await plans.get('a')).toMatchObject({ status: 'approved', hold: { unstopped_at: 5 } });
    expect((await plans.goUnstopped!('a', 'run-a', 9))?.hold?.unstopped_at).toBe(5);
    await put('b');
    await plans.resolve('b', 'approved', 3);
    expect(await plans.goUnstopped!('b', 'run-b', 5)).toMatchObject({ status: 'approved', resolved_at: 3, hold: { unstopped_at: 5 } });
    // Cancelled, or another run's: as it is.
    await put('c');
    await plans.resolve('c', 'cancelled', 3);
    expect(await plans.goUnstopped!('c', 'run-c', 5)).toMatchObject({ status: 'cancelled' });
    expect((await plans.get('c'))?.hold).not.toHaveProperty('unstopped_at');
    await put('d');
    expect(await plans.goUnstopped!('d', 'another-run', 5)).toMatchObject({ status: 'proposed' });
    expect((await plans.get('d'))?.hold).not.toHaveProperty('unstopped_at');
  });

  it('a database made before the column gains it', () => {
    const db = new Database(':memory:'); databases.push(db); ensureChatSchema(db);
    db.exec('ALTER TABLE chat_plans DROP COLUMN hold_unstopped_at');
    ensureChatSchema(db);
    expect(db.prepare("SELECT name FROM pragma_table_info('chat_plans') WHERE name = 'hold_unstopped_at'").get())
      .toEqual({ name: 'hold_unstopped_at' });
  });

  it('settles stamped, and its card hears it, even when its dispatch approved it first; one the owner approved is not', async () => {
    const { plans, put } = fixture();
    const events: Array<{ readonly kind: string; readonly plan?: ChatPlanProposal }> = [];
    const held = createHeldChatWrites({
      plans,
      chatStore: { appendMessage: async () => undefined, readSessionBrief: async () => null,
        writeSessionBrief: async () => undefined } as never,
      broadcast: { emit: (event: unknown) => { events.push(event as never); } },
      signature: { server_kind: 'recued', version: 'test', instance_id: 'went' } as never,
      now: () => 7,
    });
    const settle = (id: string, result: Record<string, unknown>) =>
      held.settle({ execution_source: undefined, run_id: `run-${id}`, tool_name: TOOL, result, ts: 7 } as never);
    await put('a');
    expect(await settle('a', { success: true, unstopped: true })).toBe(true);
    expect(await plans.get('a')).toMatchObject({ status: 'approved', resolved_at: 7, hold: { unstopped_at: 7 } });
    expect(events.find((event) => event.kind === 'chat.plan_resolved')?.plan).toMatchObject({ plan_id: 'a', hold: { unstopped_at: 7 } });
    await put('b');
    await plans.resolve('b', 'approved', 6);
    events.length = 0;
    await settle('b', { success: true, unstopped: true });
    expect(await plans.get('b')).toMatchObject({ status: 'approved', resolved_at: 6, hold: { unstopped_at: 7 } });
    expect(events.find((event) => event.kind === 'chat.plan_resolved')?.plan).toMatchObject({ plan_id: 'b', hold: { unstopped_at: 7 } });
    await put('c');
    await settle('c', { success: true });
    expect(await plans.get('c')).toMatchObject({ status: 'approved' });
    expect((await plans.get('c'))?.hold).not.toHaveProperty('unstopped_at');
  });

  it('a reviewed change that goes unstopped is approved by no one before it runs', async () => {
    const calls: string[] = [];
    const review = { operation: 'records-update', resources: [{ kind: 'records' }] } as unknown as ResourceReview;
    const plan = { plan_id: 'p', session_id: 's', turn_id: 't', tool: 'work.create', tier: 1, classification: 'write',
      args: {}, args_hash: 'h', status: 'proposed', created_at: 1, hold: { run_id: 'run-1' }, resource_review: review } as ChatPlanProposal;
    const run = createRunApprovedTier1Write({
      plans: {
        findByHoldRun: async () => plan,
        resolve: async () => { calls.push('resolve'); return { ...plan, status: 'approved' as const }; },
        goUnstopped: async (_plan_id: string, run_id: string, at: number) => {
          calls.push(`goUnstopped:${run_id}:${at}`);
          return { ...plan, status: 'approved' as const, hold: { run_id, unstopped_at: at } };
        },
        consumeForDispatch: async () => { calls.push('consume'); return { ...plan, status: 'approved' as const, consumed_at: 2 }; },
        runLocalMutation: async (_plan_id: string, _turn_id: string, _source: unknown, _validate: unknown,
          dispatch: () => Promise<ChatDispatchResult>) => dispatch(),
      } as never,
      // A host that can verify the saved review: it is the one this call was proposed with.
      getResourceReview: () => ({ capture: (_slug: string, _input: unknown, approved: ResourceReview) => approved,
        run: (_review: unknown, effect: () => unknown) => effect() }) as never,
      broadcast: { emit: () => {} }, now: () => 2,
    });
    const ran: ChatDispatchResult = { ok: true, result: {} } as never;
    const source = { channel: 'reactive', actor: 'system' } as never;
    expect(await run({ run_id: 'run-1', tool: 'work.create', args: {}, source, validate: () => {}, unstopped: true }, async () => ran)).toBe(ran);
    expect(calls).toEqual(['goUnstopped:run-1:2', 'consume']);
    calls.length = 0;
    await run({ run_id: 'run-1', tool: 'work.create', args: {}, source, validate: () => {} }, async () => ran);
    expect(calls).toEqual(['resolve', 'consume']);
  });
});

describe('D-410 slice 10, step 2c-1 — what the model reads of it', () => {
  it('an acted-on write that went unstopped: nobody stopped it, never the owner\'s yes', () => {
    const plan = { plan_id: 'p', session_id: 's', turn_id: 't', tool: 'work.create', tier: 1, classification: 'write',
      args: null, args_hash: 'h', status: 'approved', created_at: 1, hold: { run_id: 'r', unstopped_at: 3 } } as ChatPlanProposal;
    const action = { words: 'Add a task: Call Ana', ended: 'held' as const, plan_id: 'p' };
    expect(actedOnActionEntry(action, { plan, execution: { status: 'completed', turn_id: 't' } as never }).outcome)
      .toBe(ACTED_ON_OUTCOME_WORDS.went_done);
    expect(ACTED_ON_OUTCOME_WORDS.went_done).toBe('done: nobody stopped it, so it went when its time came');
    expect(actedOnActionEntry(action, { plan, execution: { status: 'failed', turn_id: 't', reason: 'execution_error' } as never })
      .outcome).toBe('nobody stopped it, so it went when its time came, but it failed');
    expect(actedOnActionEntry(action, { plan, execution: undefined }).outcome).toBe('nobody stopped it, so it went when its time came');
    // The owner's yes, as before.
    const { unstopped_at: _went, ...approvedHold } = plan.hold!;
    expect(actedOnActionEntry(action, { plan: { ...plan, hold: approvedHold }, execution: { status: 'completed', turn_id: 't' } as never })
      .outcome).toBe('done, on the owner\'s yes');
  });

  it('the owner\'s chat reads one that went unstopped as no one\'s approval, done or not, and never as waiting to run', async () => {
    const { plans, put } = fixture();
    const went = async (id: string, execution: Parameters<NonNullable<typeof plans.recordExecution>>[1], approvedFirst = false) => {
      await put(id);
      // Its reviewed dispatch may have approved it first: when it went is its stamp, not that.
      if (approvedFirst) await plans.resolve(id, 'approved', 2);
      await plans.goUnstopped!(id, `run-${id}`, 3);
      await plans.consumeForDispatch!(id, 4, 't');
      await plans.recordExecution!(id, execution);
    };
    await went('a', { status: 'completed', turn_id: 't', run_id: 'run-a', result_ref: 'held-write:a' }, true);
    await went('b', { status: 'failed', turn_id: 't', run_id: 'run-b', reason: 'execution_error' });
    const rows = await plans.readCompletedHeldEvidenceRows('s');
    const done = completedHeldActionState(rows, 's', [owner], registry, 100);
    expect(done.actions).toHaveLength(1);
    expect(done.actions[0]).toMatchObject({ plan_id: 'a', approval_status: 'went_unstopped', went_at: 3, execution_status: 'completed' });
    expect(done.actions[0]).not.toHaveProperty('approved_at');
    const failed = unconfirmedHeldActionState(rows, 's', [owner], registry, 100);
    expect(failed.actions).toHaveLength(1);
    expect(failed.actions[0]).toMatchObject({ plan_id: 'b', approval_status: 'went_unstopped', went_at: 3 });
    expect(failed.actions[0]).not.toHaveProperty('approved_at');
    // Its identifiers are as grounded as an approved one's: it ran.
    const evidence: RequestExecutionEvidence = {
      current_request: { request_id: 'now', message_id: 'now-owner', text: 'Status only.', received_at: 100 },
      successful_calls_for_current_request: [], earlier_requests: [], successful_actions_for_earlier_requests: [],
      recorded_assistant_replies: [],
    };
    expect(withoutUnsuccessfulAttemptEchoes(JSON.stringify({ request_execution_context: { ...evidence, completed_held_actions: done } })))
      .toContain('evt_a_735ad');
    // Going, not yet spent: never "approved, not dispatched".
    await put('c');
    await plans.goUnstopped!('c', 'run-c', 99);
    await put('d');
    await plans.resolve('d', 'approved', 99);
    const pending = await plans.readPendingEvidenceRows('s');
    expect(approvedActionState(pending, 's', [owner], registry, 100).actions.map((action) => action.plan_id)).toEqual(['d']);
  });
});

describe('D-410 slice 10, step 2c-1 — a turn that ends waiting for a call held for its time', () => {
  it('its activity line: an approval, what goes unless the owner stops it, or both', () => {
    const end = (held_for_its_time?: 'all' | 'some'): TransparencyEvent => ({ kind: 'recued.multi_turn.loop_terminated',
      total_rounds: 1, termination_reason: 'waiting_for_approval', ...(held_for_its_time !== undefined ? { held_for_its_time } : {}) });
    expect(renderTransparencyTemplate(end())).toBe('stopped after 1 round — the rest waits for an approval');
    expect(renderTransparencyTemplate(end('all'))).toBe('stopped after 1 round — the rest waits for what goes unless you stop it');
    expect(renderTransparencyTemplate(end('some')))
      .toBe('stopped after 1 round — the rest waits for an approval, and what goes unless you stop it');
    expect(validateTransparencyEvent(end('all'))).toEqual([]);
    expect(validateTransparencyEvent(end('some'))).toEqual([]);
    expect(validateTransparencyEvent({ ...end(), held_for_its_time: 'none' }))
      .toEqual([expect.objectContaining({ kind: 'invalid_enum_value', path: 'held_for_its_time' })]);
  });

  const ENTRY: ToolEntry = { name: 'recued-core/weekly-digest', tier: 2, description: 'A recipe.', arg_schema: { type: 'object' },
    topic_tags: [], classification: 'unknown', concurrency_safe: false };
  /** A turn whose rounds make the given calls, each answered as given, through the real orchestrator. */
  const turnOf = async (rounds: ReadonlyArray<ReadonlyArray<ChatDispatchResult>>) => {
    const db = new Database(':memory:'); databases.push(db);
    ensureChatSchema(db);
    const store = createChatStore(db);
    store.createSession({ id: 'session', now: 1_000 });
    const results = rounds.flat();
    let dispatched = 0;
    const registry: InternalToolRegistry = {
      list: () => [ENTRY], listByTier: (tier) => (tier === 2 ? [ENTRY] : []),
      getByName: (name) => (name === ENTRY.name ? ENTRY : null), subscribeRefresh: () => () => {},
      dispatch: async () => results[dispatched++] ?? ({ ok: true, result: {} } as never),
    };
    let modelCalls = 0;
    const events: Array<{ readonly kind: string; readonly event?: TransparencyEvent }> = [];
    const app = createChatOrchestrator({
      chatStore: store, registry, selfSignature: { server_kind: 'recued', version: '1', instance_id: 'test' },
      broadcast: { emit: (event) => { events.push(event as never); } },
      recipeTitle: (ref) => (ref === ENTRY.name ? 'Send the weekly digest' : undefined),
      executeAiCall: async () => {
        const round = rounds[modelCalls];
        modelCalls += 1;
        return { body: { response: round === undefined ? 'Done.' : '', events: [],
          tool_calls: (round ?? []).map((_one, n) => ({ tool: ENTRY.name, args: { round: modelCalls, n } })) } };
      },
    });
    await app.runTurn({ session_id: 'session', message: 'Send the weekly digest', picker_state: { current: 'self' } });
    const said = (await store.listMessages('session')).find((message) => message.role === 'assistant')?.content;
    const ended = events.flatMap((event) => event.kind === 'chat.transparency'
      && event.event?.kind === 'recued.multi_turn.loop_terminated' ? [event.event] : []).at(-1);
    return { said, ended, modelCalls };
  };
  const waits = (plan: string, its_time: boolean): ChatDispatchResult => ({
    ok: false, reason: 'awaiting_approval', detail: `plan_id=${plan}.`, awaiting_plan_id: plan,
    ...(its_time ? { held_for_its_time: true as const } : {}),
  });
  const ran = { ok: true, result: { sent: true } } as never as ChatDispatchResult;
  const notAsked = { ok: false, reason: 'not_asked_yet', detail: 'Not asked until the call before it is answered.' } as ChatDispatchResult;

  it('a round of held calls only: its end says what waits, as its reply does', async () => {
    expect((await turnOf([[waits('p1', true)]])).ended).toMatchObject({ termination_reason: 'waiting_for_approval', held_for_its_time: 'all' });
    expect((await turnOf([[waits('p1', false), waits('p2', true)]])).ended)
      .toMatchObject({ termination_reason: 'waiting_for_approval', held_for_its_time: 'some' });
    const approval = (await turnOf([[waits('p1', false)]])).ended;
    expect(approval).toMatchObject({ termination_reason: 'waiting_for_approval' });
    expect(approval).not.toHaveProperty('held_for_its_time');
  });

  it('a turn that keeps calling while a call waits for its time ends saying it goes unless the owner stops it', async () => {
    const itsTime = await turnOf([[waits('p1', true), ran], [notAsked], [notAsked]]);
    expect(itsTime.said).toBe('The rest of this request waits for what goes unless you stop it. Once it goes or you stop it, this '
      + 'conversation carries on by itself.');
    expect(itsTime.ended).toMatchObject({ termination_reason: 'waiting_for_approval', held_for_its_time: 'all' });
    expect(itsTime.said).not.toContain('approv');
    // With an approval waiting too, the approval's words, as before, and its end says both wait.
    const both = await turnOf([[waits('p1', true), waits('p2', false), ran], [notAsked], [notAsked]]);
    expect(both.said).toBe('The rest of this request waits for your answer to the approval. Once you answer it, this conversation '
      + 'carries on by itself.');
    expect(both.ended).toMatchObject({ termination_reason: 'waiting_for_approval', held_for_its_time: 'some' });
    const approval = await turnOf([[waits('p1', false), ran], [notAsked], [notAsked]]);
    expect(approval.said).toBe(both.said);
    expect(approval.ended).not.toHaveProperty('held_for_its_time');
  });
});
