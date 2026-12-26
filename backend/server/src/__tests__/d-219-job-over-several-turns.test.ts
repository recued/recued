/** D-219, 2026-12-25 — "Worth remembering?" about a job the owner's yes cut in several turns.
 *
 *  The owner approves a change of a job in Chat. In time, the chat waits and the job goes on in the
 *  same turn; later, Recued carries it on in a turn of its own (D-337). Measured on the real Chat
 *  with an office pack: after a late yes the question never came (each half was too short to be
 *  asked about), and a change of a pack that the owner refused, or that failed after their yes,
 *  still read as done.
 *
 *  Through the REAL chat, queue, held-call settlement and learner; the model is scripted, and the
 *  notification block is the one fake. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AIOutput, ChatDispatchResult, ExecutionSource, InternalToolRegistry, RecuedServerSignature, ToolEntry,
} from '@recued/contracts';
import { createAuditLogStore } from '@recued/storage';

import { createChatOrchestrator, type ExecuteChatAiCall } from '../chat-orchestrator.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { createHeldResultContinuations } from '../chat-held-results.js';
import { createChatRunSettledSink } from '../chat-run-settled-sink.js';
import { createSpanAnchorSource, SPAN_ANCHOR_EXPLICIT_CONTINUATION_STATE_KEY } from '../chat-span-anchor-middleware.js';
import { composeExecutionCases } from '../composition/bin/wire-execution-cases.js';
import { composeSpanAnchor } from '../composition/bin/wire-span-anchor.js';
import type { ExecutionCaseOfferNotifier } from '../execution-case-offer-lifecycle.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createHeldResultTurnStore } from '../storage/chat-held-result-store.js';
import { createExecutionSpanAnchorStore } from '../storage/execution-span-anchor-store.js';

const signature: RecuedServerSignature = { server_kind: 'recued', version: '1', instance_id: 'job-over-turns' };
const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

/** A pack's actions, called directly: they sit beside the registry, and no run of theirs is on the audit. */
const action = (name: string, classification: 'read' | 'write'): ToolEntry => ({
  name, tier: 2, description: name, arg_schema: { type: 'object' }, topic_tags: ['office'],
  classification, risk_tier: classification, concurrency_safe: classification === 'read',
});
const office = (name: string): string => `recued_op_recued-core.officeroutines.document.${name}`;
const FIND = office('query');
const READ = office('view');
const HELP = office('help');
const WRITE = office('set');
const COPY = office('copy');
const ACTIONS = [action(FIND, 'read'), action(READ, 'read'), action(HELP, 'read'), action(WRITE, 'write'), action(COPY, 'write')];
const actionOf = (name: string): ToolEntry | null => ACTIONS.find((entry) => entry.name === name) ?? null;
const registry: InternalToolRegistry = {
  list: () => [], listByTier: () => [], getByName: () => null,
  dispatch: async () => ({ ok: false, reason: 'not_implemented' }),
  subscribeRefresh: () => () => undefined,
};

type Ask = { ask_id: string; text: string; kind: string; payload: Record<string, unknown>; status: 'open' | 'cancelled' };
const questions = () => {
  const asks: Ask[] = [];
  const notifier: ExecutionCaseOfferNotifier = {
    ask: async (message, _options, handler) => {
      const ask_id = `ask-${asks.length + 1}`;
      asks.push({ ask_id, text: message.text, kind: handler.kind, payload: handler.payload, status: 'open' });
      return { ask_id };
    },
    cancelAsk: async (ask_id) => {
      const ask = asks.find((row) => row.ask_id === ask_id && row.status === 'open');
      if (ask === undefined) return 'not_open';
      ask.status = 'cancelled';
      return 'cancelled';
    },
    listOpenAsks: async () => asks.filter((row) => row.status === 'open')
      .map((row) => ({ ask_id: row.ask_id, handler_kind: row.kind, handler_payload: row.payload })) as never,
    registerAskHandler: () => undefined,
  };
  return { notifier, asks, open: () => asks.filter((row) => row.status === 'open') };
};
/** How many steps a question says the job took. */
const stepsSaid = (ask: Ask): number => Number(/^Recued worked through (\d+) steps /.exec(ask.text)?.[1]);

/** What one model call answers: the actions it calls, or its last words, said once something else has happened. */
type Round = string[] | string | { says: string; once: () => Promise<unknown> };
type Outcome = 'done' | 'failed' | 'refused' | 'policy' | 'held';

/** The owner's chat with a pack whose changes wait for their yes. `rounds` is what the model does, over all its turns;
 *  `outcomes` what an action comes back with, call by call (`done` when it names none). */
const chat = (script: { rounds: Round[]; outcomes?: Partial<Record<string, Outcome[]>>; gather?: number }) => {
  const db = new Database(':memory:');
  ensureChatSchema(db);
  const chatStore = createChatStore(db);
  chatStore.createSession({ id: 's1', now: Date.now() - 1_000 });
  const anchors = composeSpanAnchor({ db, chatKeyProvider: undefined })!;
  const cases = composeExecutionCases({ db, registry, packActionOf: actionOf, getSpanAnchorDeps: anchors });
  const asked = questions();
  cases.publishExecutionCaseOfferNotifier(asked.notifier);

  const rounds = [...script.rounds];
  const model: ExecuteChatAiCall = async (_manifest, aiInput) => {
    let owned = false;
    try { owned = typeof (JSON.parse(String(aiInput['llm.prompt'])) as { user_message?: unknown }).user_message === 'string'; } catch { /* no turn */ }
    const next = owned ? rounds.shift() : undefined;
    if (typeof next === 'object' && 'once' in next) await next.once();
    const body: AIOutput = Array.isArray(next)
      ? { response: '', events: [], tool_calls: next.map((tool) => ({ tool, args: {} })) }
      : { response: typeof next === 'object' ? next.says : next ?? 'ok', events: [], tool_calls: [] };
    return { body };
  };

  const outcomes = structuredClone(script.outcomes ?? {}) as Partial<Record<string, Outcome[]>>;
  const held: Array<{ run_id: string; tool_name: string; source: ExecutionSource }> = [];
  let runs = 0;
  const act = async (tool_name: string, _args: unknown, ctx: { execution_source?: ExecutionSource }): Promise<ChatDispatchResult> => {
    // Calls of two rounds are never of one millisecond: a model answers between them.
    await new Promise((resolve) => { setTimeout(resolve, 2); });
    const outcome = outcomes[tool_name]?.shift() ?? 'done';
    if (outcome === 'done') return { ok: true, result: { done: tool_name } };
    if (outcome === 'policy') return { ok: false, reason: 'classification_blocked' };
    if (outcome !== 'held') return { ok: false, reason: 'execution_error', detail: 'It did not work.' };
    const run_id = `run-${runs += 1}`;
    held.push({ run_id, tool_name, source: ctx.execution_source! });
    return {
      ok: true, run_id, run_held: { kind: 'approval' },
      result: { status: 'awaiting_approval', awaiting_approval: true, message: 'Held for the owner.' },
    };
  };
  const raw = createChatOrchestrator({
    chatStore, registry: cases.registry, selfSignature: signature, executeAiCall: model,
    auditLog: createAuditLogStore(createSQLiteCollection(db, 'audit_entries'), createSQLiteCollection(db, 'audit_activities')),
    rawOpSource: () => ACTIONS, rawOpDispatch: act,
    // The chat's minute, over with no answer.
    settleHeldCall: async () => undefined,
    getSpanAnchorDeps: anchors,
    getExecutionCaseLifecycle: cases.getExecutionCaseLifecycle,
    getExecutionCaseOfferLifecycle: cases.getExecutionCaseOfferLifecycle,
  } as never);
  const orchestrator = withQueuedChatTurns(raw, { db, store: chatStore, pollMs: 2 });
  const queue = orchestrator.turnQueue!;
  cleanups.push(() => { queue.close(); db.close(); });
  const continuations = createHeldResultContinuations({
    queue, runTurn: (input) => raw.runTurn(input), turns: createHeldResultTurnStore(db),
    gather: { quiet_ms: script.gather ?? 0, max_ms: script.gather ?? 0 }, note: async () => undefined,
  });
  const settle = createChatRunSettledSink(chatStore, signature, { emit: () => undefined }, continuations);
  const quiet = () => vi.waitFor(async () => {
    const live = (await queue.snapshot('s1')).turns.filter((turn) => ['queued', 'running', 'cancelling'].includes(turn.status));
    expect(live).toEqual([]);
  }, { timeout: 8_000, interval: 2 });
  /** The owner's answer to the nth change that waited, or what became of it. */
  const answers = async (nth: number, result: Record<string, unknown>): Promise<void> => {
    const call = held[nth - 1]!;
    await settle({ execution_source: call.source, run_id: call.run_id, tool_name: call.tool_name, result, ts: Date.now(),
      ...(result.kind === 'in_doubt' ? { state: 'interrupted' } : {}) } as never);
  };
  return {
    db, asked, held, quiet, answers,
    says: async (message: string, continuation_of_turn_id?: string) => {
      await orchestrator.runTurn({ session_id: 's1', picker_state: { current: 'self' }, message,
        ...(continuation_of_turn_id !== undefined ? { continuation_of_turn_id } : {}) });
      await quiet();
    },
    /** The learner's record: one row a flow of each closed job. */
    records: async () => (await cases.caseStore.listObservations()).map((row) => ({
      steps: row.flow_pattern.tool_sequence, rounds: row.flow_pattern.round_ordinals, execution: row.outcome.execution,
      authorization: row.outcome.authorization, evidence: row.evidence_kinds,
    })),
    left: () => rounds.length,
  };
};
const YES = { success: true, kind: 'completed', result: { total: 1200 } };

describe('a yes that comes after the chat\'s minute', () => {
  it('one job over two turns is one record, and the question counts all its steps', async () => {
    const c = chat({ rounds: [[FIND], [WRITE], 'It waits for your yes.', [READ], 'The total is in.'], outcomes: { [WRITE]: ['held'] } });
    await c.says('Put the total in the sheet.');
    // The change waits: the job is not over, and nobody is asked about it.
    expect(await c.records()).toEqual([]);
    expect(c.asked.asks).toEqual([]);

    await c.answers(1, YES);
    await c.quiet();
    expect(c.left()).toBe(0);
    expect(await c.records()).toEqual([{
      steps: [FIND, WRITE, READ], rounds: [0, 1, 2], execution: 'succeeded', authorization: 'not_required',
      evidence: ['unverified_success', 'model_claim'],
    }]);
    expect(c.asked.open().map(stepsSaid)).toEqual([3]);
  });

  it('a second change that waits in the turn after the first yes keeps the job open, until its yes too', async () => {
    const c = chat({
      rounds: [[FIND], [WRITE], 'It waits.', [READ], [COPY], 'This one waits too.', [HELP], 'It is in, and copied.'],
      outcomes: { [WRITE]: ['held'], [COPY]: ['held'] },
    });
    await c.says('Put the total in the sheet and copy it.');
    await c.answers(1, YES);
    await c.quiet();
    expect(c.held).toHaveLength(2);
    expect(c.asked.asks).toEqual([]);
    await c.answers(2, YES);
    await c.quiet();
    expect((await c.records()).map(({ steps, rounds }) => ({ steps, rounds }))).toEqual([
      { steps: [FIND, WRITE, READ, COPY, HELP], rounds: [0, 1, 2, 3, 4] },
    ]);
    expect(c.asked.open().map(stepsSaid)).toEqual([5]);
  });
});

describe('a change that did not happen', () => {
  const job = { rounds: [[FIND], [READ], [WRITE], 'It waits for your yes.', 'Understood.'] as Round[], outcomes: { [WRITE]: ['held' as const] } };
  it.each([
    ['the owner said no', { success: false, denied: true }, { execution: 'not_executed', authorization: 'denied', evidence: ['gateway_denial', 'model_claim'] }],
    ['nobody answered in time', { success: false, expired: true }, { execution: 'not_executed', authorization: 'expired', evidence: ['abandoned', 'model_claim'] }],
    ['it failed after the yes', { success: false, errors: [{ code: 'X' }] }, { execution: 'failed', authorization: 'not_required', evidence: ['execution_failure', 'model_claim'] }],
    ['the app may have done some of it', { success: false, kind: 'in_doubt', code: 'app_error_in_doubt', message: 'Invalid parent', app_error: 'Check the parent.' },
      { execution: 'failed', authorization: 'not_required', evidence: ['execution_failure', 'model_claim'] }],
  ])('%s: the record says so, and the owner is not asked whether it was right', async (_what, result, outcome) => {
    const c = chat(job);
    await c.says('Put the total in the sheet.');
    await c.answers(1, result);
    await c.quiet();
    expect(await c.records()).toEqual([{ steps: [FIND, READ, WRITE], rounds: [0, 1, 2], ...outcome }]);
    expect(c.asked.asks).toEqual([]);
  });
});

describe('a look that failed', () => {
  it('is no step of a job that went on and worked: the question comes, and counts what worked', async () => {
    const c = chat({ rounds: [[FIND], [HELP], [READ], [WRITE], 'Done.'], outcomes: { [HELP]: ['failed'] } });
    await c.says('Put the total in the sheet.');
    expect((await c.records()).map(({ steps, rounds, execution }) => ({ steps, rounds, execution }))).toEqual([
      { steps: [FIND, READ, WRITE], rounds: [0, 2, 3], execution: 'succeeded' },
    ]);
    expect(c.asked.open().map(stepsSaid)).toEqual([3]);
  });

  it.each([
    ['the job ended on it', [[FIND], [READ], [WRITE], [HELP], 'I could not check it.'] as Round[], { [HELP]: ['failed' as const] }],
    ['it was no look but a change', [[FIND], [WRITE], [WRITE], [READ], 'Done.'] as Round[], { [WRITE]: ['failed' as const, 'done' as const] }],
    ['the owner\'s rules refused it', [[FIND], [HELP], [READ], [WRITE], 'Done.'] as Round[], { [HELP]: ['policy' as const] }],
  ])('still counts when %s: no question', async (_what, rounds, outcomes) => {
    const c = chat({ rounds, outcomes });
    await c.says('Put the total in the sheet.');
    expect(c.left()).toBe(0);
    expect(await c.records()).toHaveLength(1);
    expect((await c.records())[0]!.steps).toHaveLength(4);
    expect(c.asked.asks).toEqual([]);
  });
});

describe('a yes that comes while the turn is ending', () => {
  /** The turn says its last words once the owner's yes is in: it ends with the change done, the next turn queued behind it. */
  const ending = async (after: Round[], outcomes: Partial<Record<string, Outcome[]>> = {}) => {
    const c = chat({
      rounds: [[FIND], [READ], [WRITE], { says: 'It waits for your yes.', once: () => c.answers(1, YES) }, ...after],
      outcomes: { [WRITE]: ['held'], ...outcomes },
    });
    await c.says('Put the total in the sheet.');
    return c;
  };

  it('what the next turn did is in the record too, and one question is open, about all of it', async () => {
    const c = await ending([[READ], 'The total is in.']);
    expect(c.left()).toBe(0);
    expect((await c.records()).map(({ steps }) => steps)).toEqual([[FIND, READ, WRITE, READ]]);
    expect(c.asked.asks.map((ask) => [stepsSaid(ask), ask.status])).toEqual([[3, 'cancelled'], [4, 'open']]);
  });

  it('a next turn that did nothing leaves the record and its question as they are', async () => {
    const c = await ending([{ says: 'The total is in.', once: () => new Promise((resolve) => { setTimeout(resolve, 5); }) }]);
    expect((await c.records()).map(({ steps }) => steps)).toEqual([[FIND, READ, WRITE]]);
    // The first turn's own record: not one made again at the end of the next.
    expect(c.db.prepare(`SELECT COUNT(*) AS n FROM execution_reports
      WHERE closed_at <= (SELECT created_at FROM execution_span_anchors WHERE carried_on = 'one')`).get()).toEqual({ n: 1 });
    expect(c.asked.asks.map((ask) => [stepsSaid(ask), ask.status])).toEqual([[3, 'open']]);
  });

  it('a next turn whose own change the owner refused takes the question back: the job is not one to ask about', async () => {
    const c = await ending([[COPY], 'The copy waits for your yes.', 'Understood, no copy.'], { [COPY]: ['held'] });
    expect(c.asked.asks.map((ask) => [stepsSaid(ask), ask.status])).toEqual([[3, 'open']]);
    await c.answers(2, { success: false, denied: true });
    await c.quiet();
    expect(c.left()).toBe(0);
    expect((await c.records()).map(({ steps, authorization }) => ({ steps, authorization }))).toEqual([
      { steps: [FIND, READ, WRITE, COPY], authorization: 'denied' }]);
    expect(c.asked.asks.map((ask) => ask.status)).toEqual(['cancelled']);
  });
});

describe('whose turn it is', () => {
  it('a turn that carries on the answers of two requests belongs to neither: nothing is learned from it', async () => {
    const c = chat({
      rounds: [[FIND], [READ], [WRITE], 'It waits.', [FIND], [READ], [WRITE], 'This waits too.', [READ], 'Both are in.'],
      outcomes: { [WRITE]: ['held', 'held'] }, gather: 60,
    });
    await c.says('Put the total in the first sheet.');
    await c.says('Now the second sheet.');
    await Promise.all([c.answers(1, YES), c.answers(2, YES)]);
    await c.quiet();
    expect(c.left()).toBe(0);
    expect(await c.records()).toEqual([]);
    expect(c.asked.asks).toEqual([]);
  });

  it('the owner carrying on by themselves makes no second record of the job, nor a second question', async () => {
    const c = chat({ rounds: [[FIND], [READ], [WRITE], 'Done.', [READ], 'As asked.'] });
    await c.says('Put the total in the sheet.');
    const first = c.db.prepare('SELECT turn_id FROM execution_span_anchors').get() as { turn_id: string };
    await c.says('Go on.', first.turn_id);
    expect(c.left()).toBe(0);
    expect(c.db.prepare('SELECT COUNT(*) AS n FROM execution_span_anchors WHERE carried_on IS NOT NULL').get()).toEqual({ n: 0 });
    expect((await c.records()).map(({ steps }) => steps)).toEqual([[FIND, READ, WRITE]]);
    expect(c.asked.asks).toHaveLength(1);
  });

  const hook = async (state: Record<string, unknown>, origin = false) => {
    const db = new Database(':memory:');
    cleanups.push(() => db.close());
    const store = createExecutionSpanAnchorStore(db);
    if (origin) await store.openSpan({ root_request_id: 'r1', session_id: 's1', surface: 'chat', root_request: 'Put it in.', turn_id: 't1', now: 1 });
    await createSpanAnchorSource(() => ({ store, mintRootRequestId: () => 'r2' })).prompt!({
      surface: 'chat', session_id: 's1', turn_id: 't2', history: [{ role: 'user', text: 'Put it in.' }],
      state: new Map([[SPAN_ANCHOR_EXPLICIT_CONTINUATION_STATE_KEY, state]]),
    } as never);
    return db.prepare('SELECT turn_id, root_request_id, origin_turn_id, carried_on FROM execution_span_anchors WHERE turn_id = ?').all('t2');
  };
  it('a turn Recued carried on is tied to the one it continues, and marked so', async () => {
    expect(await hook({ origin_turn_id: 't1', carried_on: 'one' }, true)).toEqual([
      { turn_id: 't2', root_request_id: 'r1', origin_turn_id: 't1', carried_on: 'one' }]);
    expect(await hook({ origin_turn_id: 't1' }, true)).toEqual([
      { turn_id: 't2', root_request_id: 'r1', origin_turn_id: 't1', carried_on: null }]);
  });
  it('carried on from a turn no request is kept of (a Telegram chat\'s), it opens none either; the owner\'s own does', async () => {
    expect(await hook({ origin_turn_id: 't1', carried_on: 'one' })).toEqual([]);
    expect(await hook({ origin_turn_id: 't1' })).toEqual([
      { turn_id: 't2', root_request_id: 'r2', origin_turn_id: null, carried_on: null }]);
  });
});

describe('what is kept', () => {
  it('a server that kept its turns before this gains the column, and reads them as it did', () => {
    const db = new Database(':memory:');
    cleanups.push(() => db.close());
    db.exec(`CREATE TABLE execution_span_anchors (
      session_id TEXT NOT NULL, turn_id TEXT NOT NULL, root_request_id TEXT NOT NULL,
      origin_turn_id TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (session_id, turn_id));
      INSERT INTO execution_span_anchors VALUES ('s1', 't1', 'r1', NULL, 1), ('s1', 't2', 'r1', 't1', 2);`);
    const store = createExecutionSpanAnchorStore(db);
    expect(store.listAnchors('r1')).toEqual([
      { session_id: 's1', turn_id: 't1', root_request_id: 'r1', created_at: 1 },
      { session_id: 's1', turn_id: 't2', root_request_id: 'r1', origin_turn_id: 't1', created_at: 2 },
    ]);
    store.anchorTurn({ session_id: 's1', turn_id: 't3', root_request_id: 'r1', origin_turn_id: 't1', carried_on: 'several', now: 3 });
    expect(createExecutionSpanAnchorStore(db).listAnchors('r1').at(-1)).toEqual(
      { session_id: 's1', turn_id: 't3', root_request_id: 'r1', origin_turn_id: 't1', carried_on: 'several', created_at: 3 });
  });

  it('a turn\'s answers are of several requests when their calls began in more than one, however long the chain', () => {
    const db = new Database(':memory:');
    cleanups.push(() => db.close());
    ensureChatSchema(db);
    createChatStore(db).createSession({ id: 's1', now: 1 });
    const turns = createHeldResultTurnStore(db);
    const record = (turn_id: string, run_id: string, origin_turn_id?: string) =>
      turns.record({ turn_id, session_id: 's1', run_id, ...(origin_turn_id !== undefined ? { origin_turn_id } : {}) });
    record('c1', 'run-1', 't1');
    record('c2', 'run-2', 't1');
    record('c3', 'run-3', 'c1');
    turns.fold(['c2', 'c3'], 'c1');
    expect(turns.severalRequests!('c1')).toBe(false);
    record('c4', 'run-4', 't9');
    expect(turns.severalRequests!('c4')).toBe(false);
    turns.fold(['c4'], 'c1');
    expect(turns.severalRequests!('c1')).toBe(true);
    // Two calls nobody knows the turn of are no one request.
    record('c5', 'run-5');
    record('c6', 'run-6');
    expect(turns.severalRequests!('c5')).toBe(false);
    turns.fold(['c6'], 'c5');
    expect(turns.severalRequests!('c5')).toBe(true);
    expect(turns.severalRequests!('unknown')).toBe(false);
  });
});
