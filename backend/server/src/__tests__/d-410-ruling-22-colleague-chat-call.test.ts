/** D-410 ruling 22 — a call of the owner's own conversation held for a colleague's yes, as its conversation tells it.
 *
 *  The owner: "hold until colleague answers". The call is held, not refused; the model is told only the colleague can
 *  approve it; when their answer (their no, their silence, or the owner's stop) ends the wait, the conversation carries
 *  on saying whose answer it was, never as the owner's own. Through the real run-settled sink and chat store, the
 *  continuation module over a recording queue, and the pure projections. The whole hold, end to end on the mock vendor,
 *  is `d-410-ruling-16-person-mock.test.ts`. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  isChatToolCallRecord, isCheckpoint,
  type AIOutput, type ChatDispatchResult, type ChatPriorToolCall, type ExecutionSource, type InternalToolRegistry,
  type RecuedServerSignature,
} from '@recued/contracts';

import {
  createChatOrchestrator, HELD_RESULT_COLLEAGUE_TURN_NOTE, HELD_RESULT_TURN_NOTE, HELD_RESULT_UNCONFIRMED_SENTENCE,
  HELD_RESULTS_COLLEAGUE_TURN_NOTE, HELD_RESULTS_TURN_NOTE, heldResultsTurnNote, type ChatTurnInput, type ExecuteChatAiCall,
} from '../chat-orchestrator.js';
import { renderWaitedCallsContext } from '../chat-waited-calls-context.js';
import { HELD_CARRIES_ON_MESSAGE, HELD_FOR_COLLEAGUE_CARRIES_ON_MESSAGE } from '../chat-carries-on.js';
import {
  createHeldResultContinuations, createWatchedRunSettlement, HELD_RESULT_EXPIRED_DETAIL, HELD_RESULT_QUEUE_FAMILY, HELD_RESULT_REFUSED_DETAIL,
  heldResultCall, heldResultFallback, heldResultRecord, type HeldResultContinuation,
} from '../chat-held-results.js';
import { createHeldRunWatchStore } from '../storage/chat-held-result-store.js';
import { createChatRunSettledSink } from '../chat-run-settled-sink.js';
import { HELD_FOR_COLLEAGUE_NOT_EMAILED, heldForColleagueChatMessage, projectRawOpOutcome } from '../chat-tool-handlers.js';
import { heldCallColleagueOf, type HeldCallColleague } from '../held-call-colleague.js';
import { colleagueSettledResult, continueColleagueChatCall, withColleagueAnswer } from '../owner-check-person-chat-call.js';
import { AFTER_NO_ANSWER, AFTER_OWNER_NO } from '../owner-no-words.js';
import type { PreflightRunSettled } from '../preflight-resumer.js';
import type { RawOpColleagueContinuation } from '../raw-op-dispatch.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import type { OwnerCheckPersonAsk } from '../storage/owner-check-person-store.js';

const signature: RecuedServerSignature = { server_kind: 'recued', version: '1', instance_id: 'test' };
const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'session', turn_id: 'turn', user_id: 'owner' };
const BOSS: HeldCallColleague = { name: 'The boss\'s yes', answer: 'no', by: 'boss@acme.test' };

const ask = (over: Partial<OwnerCheckPersonAsk> = {}): OwnerCheckPersonAsk => ({
  ask_id: 'ask-person-1', ingredient_id: 'acme-payouts', operation_id: 'acme.payout.create', connection_name: 'acme',
  check_id: 'boss', name: 'The boss\'s yes', from: ['boss@acme.test'], counterparty: ['acct_ana'], action: 'hold-1|raw_op|x',
  run_id: 'hold-1', gated_step_id: 'raw_op', checkpoint_id: 'cp-1', asked_at: 1_000, expires_at: 49_000, state: 'no',
  answered_by: 'boss@acme.test', answered_at: 2_000, details: [], delivered: ['boss@acme.test'], kind: 'hold', ...over,
});

const continuation = (over: Partial<HeldResultContinuation> = {}): HeldResultContinuation => ({
  session_id: 'session', turn_id: 'turn', run_id: 'hold-1', tool_name: 'recued_op_acme.payout.create', tier: 2,
  outcome: 'refused', title: 'Pay a bill', called_at: 1_000, settled_at: 5_000, colleague: BOSS, ...over,
});

describe('D-410 ruling 22 — the held call, as the model is told of it', () => {
  it('waits for the colleague: only they can approve it, and the conversation carries on when the wait ends', () => {
    const out = projectRawOpOutcome({ kind: 'held', op_id: 'acme.payout.create', run_id: 'hold-1',
      colleague: { name: 'The boss\'s yes', from: ['boss@acme.test'], until: Date.UTC(2030, 0, 2) } }, CHAT);
    expect(out).toEqual({ ok: true, run_held: { kind: 'colleague', colleague: 'The boss\'s yes' }, run_id: 'hold-1', result: {
      status: 'awaiting_colleague', op: 'acme.payout.create', message: heldForColleagueChatMessage('The boss\'s yes'),
      waits_until: '2030-01-02T00:00:00.000Z', after_approval: HELD_FOR_COLLEAGUE_CARRIES_ON_MESSAGE } });
    // Its message names the check, and never asks the owner to approve it; the addresses stay out of the model's reach.
    expect(heldForColleagueChatMessage('The boss\'s yes')).toContain('do not ask the user to approve it');
    expect(JSON.stringify(out)).not.toContain('boss@acme.test');
    // An email that could not go yet says so; a conversation that does not carry on is not told it will.
    const undelivered = projectRawOpOutcome({ kind: 'held', op_id: 'op', run_id: 'hold-2',
      colleague: { name: 'B', from: ['b@x.test'], until: 0, undelivered: 'the mailbox could not send' } });
    expect(undelivered).toMatchObject({ result: { email: HELD_FOR_COLLEAGUE_NOT_EMAILED } });
    expect((undelivered as { result: Record<string, unknown> }).result).not.toHaveProperty('after_approval');
    // Held again on an ask its colleague already wrote back to: it has no time limit, so none is named (2026-12-25).
    const unlimited = projectRawOpOutcome({ kind: 'held', op_id: 'op', run_id: 'hold-3', colleague: { name: 'B', from: ['b@x.test'] } });
    expect(unlimited).toMatchObject({ result: { status: 'awaiting_colleague' } });
    expect((unlimited as { result: Record<string, unknown> }).result).not.toHaveProperty('waits_until');
    // The owner's own hold is as it was.
    expect(projectRawOpOutcome({ kind: 'held', op_id: 'op', run_id: 'r' }, CHAT))
      .toMatchObject({ run_held: { kind: 'approval' }, result: { status: 'awaiting_approval', after_approval: HELD_CARRIES_ON_MESSAGE } });
  });
});

describe('D-410 ruling 22 — what the conversation is told when the wait ends', () => {
  it('the settled result says whose answer it was: a no or the owner\'s stop is a refusal, no answer an expiry', () => {
    const failed = { kind: 'failed', code: 'refused_by_record', message: 'refused' } as const;
    const no = colleagueSettledResult(failed, ask());
    expect(no).toEqual({ success: false, ...failed, denied: true,
      colleague: { name: 'The boss\'s yes', answer: 'no', by: 'boss@acme.test' } });
    expect(colleagueSettledResult(failed, ask({ state: 'withdrawn', answered_by: undefined })))
      .toMatchObject({ denied: true, colleague: { answer: 'withdrawn' } });
    const expired = colleagueSettledResult(failed, ask({ state: 'expired', answered_by: undefined }));
    expect(expired).toMatchObject({ expired: true, colleague: { name: 'The boss\'s yes', answer: 'expired' } });
    expect(expired).not.toHaveProperty('denied');
    // Their yes and the call ran; their yes and it did not, which is a failure, not their refusal.
    expect(colleagueSettledResult({ kind: 'completed', result: { id: 'po_1' } }, ask({ state: 'yes' })))
      .toEqual({ success: true, kind: 'completed', result: { id: 'po_1' }, colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    const yesFailed = colleagueSettledResult(failed, ask({ state: 'yes' }));
    expect(yesFailed).not.toHaveProperty('denied');
    expect(yesFailed).not.toHaveProperty('expired');
    // Read back off the result as it reaches the chat; anything else is no colleague.
    expect(heldCallColleagueOf(no)).toEqual(BOSS);
    for (const bad of [null, {}, { colleague: { name: '', answer: 'no' } }, { colleague: { name: 'B', answer: 'maybe' } }]) {
      expect(heldCallColleagueOf(bad)).toBeUndefined();
    }
  });

  it('slice 1d: a run\'s end after their answer says whose it was, a refusal or an expiry when it did not go through', () => {
    const failedRun = { success: false, errors: [{ code: 'REFUSED_BY_RECORD' }] };
    expect(withColleagueAnswer(failedRun, ask())).toEqual({ ...failedRun, denied: true,
      colleague: { name: 'The boss\'s yes', answer: 'no', by: 'boss@acme.test' } });
    expect(withColleagueAnswer(failedRun, ask({ state: 'expired', answered_by: undefined })))
      .toMatchObject({ expired: true, colleague: { answer: 'expired' } });
    expect(withColleagueAnswer({ success: true }, ask({ state: 'yes' })))
      .toEqual({ success: true, colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    // A tool's result that ran (a finisher's), and one that did not.
    expect(withColleagueAnswer({ ok: true, result: {} }, ask({ state: 'yes' }))).not.toHaveProperty('denied');
    expect(withColleagueAnswer({ ok: true, result: {}, run_failed: { detail: 'x' } }, ask())).toMatchObject({ denied: true });
    // Not a result, or an ask still open: as it was.
    expect(withColleagueAnswer('text', ask())).toBe('text');
    expect(withColleagueAnswer(failedRun, ask({ state: 'pending' }))).toBe(failedRun);
  });

  it('Recued\'s record of it names the colleague\'s check, and the owner only when the owner stopped waiting', () => {
    expect(heldResultRecord('refused', 'Pay a bill', BOSS)).toBe('boss@acme.test said no ("The boss\'s yes"): Pay a bill.');
    expect(heldResultRecord('refused', 'Pay a bill', { ...BOSS, answer: 'withdrawn', by: undefined }))
      .toBe('You stopped waiting for "The boss\'s yes": Pay a bill.');
    expect(heldResultRecord('expired', 'Pay a bill', { name: 'The boss\'s yes', answer: 'expired' }))
      .toBe('No answer came in time for "The boss\'s yes": Pay a bill.');
    expect(heldResultRecord('ran', 'Pay a bill', { ...BOSS, answer: 'yes' })).toBe('boss@acme.test approved it ("The boss\'s yes"): Pay a bill.');
    expect(heldResultRecord('failed', undefined, { ...BOSS, answer: 'yes' }))
      .toBe('boss@acme.test approved it ("The boss\'s yes"), but it did not go through: the action that waited for "The boss\'s yes".');
    // The owner's own answer reads as it did.
    expect(heldResultRecord('refused', 'Pay a bill')).toBe('You said no: Pay a bill.');
    // A fixed reply, where no conversation carries on, says the same.
    expect(heldResultFallback(continuation())).toBe(heldResultRecord('refused', 'Pay a bill', BOSS));
  });

  it('the model reads that the colleague said no, or that no answer came, never that the owner said no', () => {
    expect(heldResultCall(continuation())).toMatchObject({ status: 'error', reason: 'plan_cancelled',
      detail: `The colleague asked for "The boss's yes" said no to it, so it did not run. ${AFTER_OWNER_NO}` });
    expect(heldResultCall(continuation({ colleague: { ...BOSS, answer: 'withdrawn' } })).detail)
      .toBe(`The owner stopped waiting for "The boss's yes", the colleague's approval it needed, so it did not run. ${AFTER_OWNER_NO}`);
    expect(heldResultCall(continuation({ outcome: 'expired', colleague: { name: 'The boss\'s yes', answer: 'expired' } })).detail)
      .toBe(`No answer came in time for "The boss's yes", the colleague's approval it needed, so it did not run. ${AFTER_NO_ANSWER}`);
    expect(heldResultCall(continuation({ colleague: undefined })).detail).toBe(HELD_RESULT_REFUSED_DETAIL);
    expect(heldResultCall(continuation({ outcome: 'expired', colleague: undefined })).detail).toBe(HELD_RESULT_EXPIRED_DETAIL);
  });

  it('the turn\'s note says a colleague\'s wait ended, for one call or among several, and keeps its unconfirmed sentence', () => {
    const ok: ChatPriorToolCall = { tool_name: 't', tier: 2, args: {}, status: 'ok', started_at: 1, completed_at: 2 };
    const errored: ChatPriorToolCall = { ...ok, status: 'error', reason: 'execution_error' };
    expect(heldResultsTurnNote([ok], 1)).toBe(HELD_RESULT_COLLEAGUE_TURN_NOTE);
    expect(heldResultsTurnNote([ok, ok], 1)).toBe(HELD_RESULTS_COLLEAGUE_TURN_NOTE);
    expect(heldResultsTurnNote([ok])).toBe(HELD_RESULT_TURN_NOTE);
    expect(heldResultsTurnNote([ok, ok], 0)).toBe(HELD_RESULTS_TURN_NOTE);
    expect(heldResultsTurnNote([errored], 1)).toContain(HELD_RESULT_UNCONFIRMED_SENTENCE.trim());
    for (const note of [HELD_RESULT_COLLEAGUE_TURN_NOTE, HELD_RESULTS_COLLEAGUE_TURN_NOTE]) {
      expect(note).not.toContain('The owner answered');
      expect(note.endsWith(' The owner sent no new message.]')).toBe(true);
    }
  });
});

describe('D-410 ruling 22 — the wait ends into the conversation', () => {
  it('the real sink continues the owner\'s chat with the colleague, and the record and note follow it into the turn', async () => {
    const db = new Database(':memory:');
    try {
      ensureChatSchema(db);
      const store = createChatStore(db);
      store.createSession({ id: 'session', now: 1_000 });
      await store.toolCalls!.start({
        id: 'call-1', session_id: 'session', turn_id: 'turn', role: 'tool', tool_name: 'recued_op_acme.payout.create',
        content: 'recued_op_acme.payout.create({})', target_server: 'self', picker_at_send: { display_name: 'self', signature },
        model_used: { provider: 'recued', model_id: 'tool-call' }, execution_source: CHAT, ts: 1_000,
      });
      store.toolCalls!.bind('call-1', 'hold-1');
      store.toolCalls!.hold('call-1');
      const step = vi.fn(async (_c: HeldResultContinuation) => true);
      const sink = createChatRunSettledSink(store, signature, { emit: vi.fn() }, { continueWith: step });
      await sink({ execution_source: CHAT, run_id: 'hold-1', tool_name: 'acme.payout.create', ts: 5_000,
        result: colleagueSettledResult({ kind: 'failed', code: 'refused_by_record', message: 'refused' }, ask()) });
      expect(step).toHaveBeenCalledTimes(1);
      expect(step.mock.calls[0]![0]).toMatchObject({ run_id: 'hold-1', outcome: 'refused', colleague: BOSS });
      // The tool row settles as a refusal, as the owner's no does.
      expect(store.toolCalls!.get('call-1')).toMatchObject({ state: 'failed', denied: true });
    } finally {
      db.close();
    }
  });

  it('the queued turn carries the colleague\'s record, and counts its calls for the note, folded or alone', async () => {
    const submitted: Array<Record<string, unknown>> = [];
    let handler: ((command: never, turn: string, active: () => void, complete: () => void) => Promise<unknown>) | undefined;
    const queue = {
      submit: async (command: Record<string, unknown>, _submission: string, _repeat?: boolean, before?: (turn_id: string) => undefined) => {
        before?.(`queued-${String(submitted.length + 1)}`);
        submitted.push(command);
        return { turn_id: `queued-${String(submitted.length)}`, status: 'queued', disposition: 'accepted' };
      },
      register: (family: string, run: typeof handler) => { expect(family).toBe(HELD_RESULT_QUEUE_FAMILY); handler = run; },
      routing: () => ({ current: 'byok' }),
    };
    const runTurn = vi.fn(async (_input: ChatTurnInput) => ({ turn_id: 'turn-2' }));
    const continuations = createHeldResultContinuations({ queue: queue as never, runTurn });
    expect(await continuations.continueWith(continuation({ source: CHAT }))).toBe(true);
    expect(submitted[0]).toMatchObject({ message: 'boss@acme.test said no ("The boss\'s yes"): Pay a bill.',
      input: { held_colleague: 1, held_fallbacks: [heldResultRecord('refused', 'Pay a bill', BOSS)] } });
    await handler!(submitted[0] as never, 'turn-2', vi.fn(), vi.fn());
    expect(runTurn).toHaveBeenLastCalledWith(expect.objectContaining({ held_colleague_answers: 1 }));
    // The owner's own answer counts none.
    expect(await continuations.continueWith(continuation({ run_id: 'run-2', colleague: undefined, source: CHAT }))).toBe(true);
    expect(submitted[1]!.input).not.toHaveProperty('held_colleague');
    await handler!(submitted[1] as never, 'turn-3', vi.fn(), vi.fn());
    expect(runTurn.mock.lastCall![0]).not.toHaveProperty('held_colleague_answers');
  });

  it('a continued call is told to its conversation once it settles; held again, or gone, it tells nothing', async () => {
    const checkpoint = { checkpoint_id: 'cp-1', run_id: 'hold-1', step_state: {}, created_at: 1,
      raw_op: { op_id: 'acme.payout.create', catalog_slug: 'acme', operation: 'payout.create', connection_name: 'acme',
        op_args: {}, execution_source: CHAT, risk_tier: 'write', waiting_for: 'colleague' as const } };
    const told: PreflightRunSettled[] = [];
    const go = (continued: RawOpColleagueContinuation) => continueColleagueChatCall({
      continueHold: async (checkpoint_id) => { expect(checkpoint_id).toBe('cp-1'); return continued; },
      settled: (settled) => { told.push(settled); }, now: () => 9_000,
    }, ask());
    expect(await go({ kind: 'gone' })).toEqual({ kind: 'skipped', reason: 'its call no longer waits' });
    expect(await go({ kind: 'held', checkpoint, outcome: { kind: 'held', op_id: 'acme.payout.create', run_id: 'hold-1' } }))
      .toEqual({ kind: 'resumed' });
    expect(told).toEqual([]);
    expect(await go({ kind: 'settled', checkpoint, outcome: { kind: 'failed', code: 'refused_by_record', message: 'refused' } }))
      .toEqual({ kind: 'resumed' });
    expect(told).toEqual([{ execution_source: CHAT, run_id: 'hold-1', tool_name: 'acme.payout.create', ts: 9_000,
      result: colleagueSettledResult({ kind: 'failed', code: 'refused_by_record', message: 'refused' }, ask()) }]);
    // In doubt (it may have gone out) is told as interrupted, never as a refusal.
    await go({ kind: 'settled', checkpoint, outcome: { kind: 'in_doubt', code: 'raw_op_dispatch_in_doubt', message: 'm' } });
    expect(told[1]).toMatchObject({ state: 'interrupted' });
  });
});

describe('D-410 ruling 22 — the conversation remembers whom its call waited for', () => {
  const NOW = Date.UTC(2030, 3, 2, 10, 0, 0);
  const pay = {
    name: 'recued_op_acme.payout.create', tier: 2 as const, description: 'Pay a bill', arg_schema: { type: 'object' },
    topic_tags: ['payouts'], classification: 'unknown' as const, concurrency_safe: false,
  };
  const withOrchestrator = (dispatched: ChatDispatchResult) => {
    const db = new Database(':memory:');
    ensureChatSchema(db);
    const chatStore = createChatStore(db);
    chatStore.createSession({ id: 's-app', now: NOW - 1_000 });
    const packets: Array<{ user_message: string }> = [];
    let calls = 0;
    const executeAiCall = vi.fn<ExecuteChatAiCall>(async (_manifest, input) => {
      try { packets.push(JSON.parse(input['llm.prompt'] as string) as { user_message: string }); } catch { /* not a packet */ }
      calls += 1;
      return { body: calls === 1
        ? { response: '', events: [], tool_calls: [{ tool: pay.name, args: { 'body.bill_id': 'b1' } }] }
        : { response: 'It waits for the boss.', events: [], tool_calls: [] } } as { body: AIOutput };
    });
    const registry: InternalToolRegistry = {
      list: () => [pay], listByTier: (tier) => (tier === 2 ? [pay] : []), getByName: (name) => (name === pay.name ? pay : null),
      dispatch: vi.fn(async () => dispatched), subscribeRefresh: () => () => undefined,
    };
    const orchestrator = createChatOrchestrator({ chatStore, registry, selfSignature: signature, executeAiCall, now: () => NOW } as never);
    return { db, chatStore, orchestrator, packets };
  };

  it('a call held for a colleague keeps whose yes it waits for; their no then reads as theirs to every later turn', async () => {
    const held = projectRawOpOutcome({ kind: 'held', op_id: 'acme.payout.create', run_id: 'hold-1',
      colleague: { name: 'The boss\'s yes', from: ['boss@acme.test'], until: NOW + 3_600_000 } }, CHAT);
    expect(held).toMatchObject({ run_held: { kind: 'colleague', colleague: 'The boss\'s yes' } });
    const { db, chatStore, orchestrator } = withOrchestrator(held);
    try {
      await orchestrator.runTurn({ session_id: 's-app', message: 'Pay bill b1.', picker_state: { current: 'self' } });
      const [record] = chatStore.toolCalls!.list('s-app');
      expect(record).toMatchObject({ state: 'held', run_id: 'hold-1', colleague: { name: 'The boss\'s yes' } });
      expect(renderWaitedCallsContext([record!])).toContain('state=still waiting for a colleague\'s approval ("The boss\'s yes")');
      // The boss says no: the real sink settles the row, and every later turn reads it as the boss's no.
      const sink = createChatRunSettledSink(chatStore, signature, { emit: vi.fn() });
      await sink({ execution_source: { ...CHAT, chat_session_id: 's-app' }, run_id: 'hold-1', tool_name: 'acme.payout.create',
        ts: NOW + 5_000, result: colleagueSettledResult({ kind: 'failed', code: 'refused_by_record', message: 'refused' }, ask()) });
      // Settled, it is no longer in progress, so it is read by its id.
      expect(chatStore.toolCalls!.list('s-app')).toEqual([]);
      const settled = chatStore.toolCalls!.get(record!.message_id);
      expect(settled).toMatchObject({ state: 'failed', denied: true, colleague: { name: 'The boss\'s yes', answer: 'no' } });
      const context = renderWaitedCallsContext([settled!])!;
      expect(context).toContain('state=did not run, the colleague asked for "The boss\'s yes" said no');
      expect(context).not.toContain('the owner refused it');
    } finally {
      db.close();
    }
  });

  it('no answer, or the owner stopping, read as such; the owner\'s own hold and refusal read as they did', () => {
    const base = { message_id: 'm', session_id: 's', turn_id: 't', tool_name: 'pay', run_id: 'r', started_at: 1, updated_at: 2,
      held_at: 1, state: 'failed' as const };
    expect(renderWaitedCallsContext([{ ...base, expired: true, colleague: { name: 'B', answer: 'expired' } }]))
      .toContain('state=did not run, no answer came in time for "B"');
    expect(renderWaitedCallsContext([{ ...base, denied: true, colleague: { name: 'B', answer: 'withdrawn' } }]))
      .toContain('state=did not run, the owner stopped waiting for "B"');
    expect(renderWaitedCallsContext([{ ...base, denied: true }])).toContain('state=did not run, the owner refused it');
    expect(renderWaitedCallsContext([{ ...base, state: 'held' }])).toContain('state=still waiting;');
  });

  it('the continuation\'s turn opens with the colleague\'s note and record, not the owner\'s', async () => {
    const { db, orchestrator, packets } = withOrchestrator({ ok: true, result: {} });
    try {
      const record = heldResultRecord('refused', 'Pay a bill', BOSS);
      await orchestrator.runTurn({ session_id: 's-app', message: record, picker_state: { current: 'self' },
        held_results: [heldResultCall(continuation())], held_colleague_answers: 1 });
      expect(packets[0]!.user_message).toBe(`${HELD_RESULT_COLLEAGUE_TURN_NOTE}\n${record}`);
    } finally {
      db.close();
    }
  });
});

describe('D-410 ruling 22 — a messenger or email chat, and what is kept', () => {
  const telegram: ExecutionSource = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' };

  it('a Telegram chat\'s call held for a colleague carries on with whose answer it was, and its fixed reply says so too', async () => {
    const db = new Database(':memory:');
    try {
      ensureChatSchema(db);
      createChatStore(db).createSession({ id: 'messenger:telegram:42', now: 500 });
      const watches = createHeldRunWatchStore(db, () => 9_000);
      const watch = { run_id: 'hold-1', session_id: 'messenger:telegram:42', turn_id: 'turn-asked', tool_name: 'pay', called_at: 1_000 };
      const settled: PreflightRunSettled = { execution_source: telegram, run_id: 'hold-1', tool_name: 'acme.payout.create', ts: 9_000,
        result: colleagueSettledResult({ kind: 'failed', code: 'refused_by_record', message: 'refused' }, ask()) };
      watches.watch(watch);
      const continueWith = vi.fn(async (_c: HeldResultContinuation) => true);
      expect(await createWatchedRunSettlement({ watches, continueWith, toolTitle: () => 'Pay a bill' })(settled)).toBe(true);
      expect(continueWith.mock.calls[0]![0]).toMatchObject({ outcome: 'refused', colleague: BOSS, source: telegram });
      // Where no conversation carries on, Recued's own reply names the colleague's no.
      watches.watch(watch);
      const reply = vi.fn(async () => undefined);
      await createWatchedRunSettlement({ watches, continueWith: async () => false, reply, toolTitle: () => 'Pay a bill' })(settled);
      expect(reply).toHaveBeenCalledWith(expect.objectContaining({ run_id: 'hold-1' }),
        'boss@acme.test said no ("The boss\'s yes"): Pay a bill.', telegram);
    } finally {
      db.close();
    }
  });

  it('a call\'s record keeps a colleague only as it was written; a hold keeps only what it waits for', () => {
    const base = { message_id: 'm', session_id: 's', turn_id: 't', tool_name: 'pay', state: 'held', started_at: 1, updated_at: 2 };
    expect(isChatToolCallRecord({ ...base, colleague: { name: 'B' } })).toBe(true);
    expect(isChatToolCallRecord({ ...base, colleague: { name: 'B', answer: 'withdrawn' } })).toBe(true);
    for (const colleague of [{ name: '' }, { name: 'B', answer: 'maybe' }, 'B', null]) {
      expect(isChatToolCallRecord({ ...base, colleague })).toBe(false);
    }
    const checkpoint = (waiting_for: unknown) => ({ checkpoint_id: 'cp', run_id: 'hold-1', step_state: {}, created_at: 1,
      raw_op: { op_id: 'acme.payout.create', catalog_slug: 'acme', operation: 'payout.create', connection_name: 'acme',
        op_args: {}, execution_source: CHAT, risk_tier: 'write', ...(waiting_for !== undefined ? { waiting_for } : {}) } });
    expect(isCheckpoint(checkpoint('colleague'))).toBe(true);
    expect(isCheckpoint(checkpoint(undefined))).toBe(true);
    expect(isCheckpoint(checkpoint('owner'))).toBe(false);
  });
});
