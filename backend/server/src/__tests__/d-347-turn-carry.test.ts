/** D-347 (2026-11-07) — a turn's results ride raw to the next turns until the context nears its limit.
 *  The owner: "closing brief only trigger at context window tail say such as 80%", then "Carry raw until
 *  80%". The closing brief ran after every turn that did tool work, and the next message waited for it.
 *
 *  The rules (`chat-turn-carry.ts`), the store (`chat-store.ts`, encrypted and bound to its session as
 *  the brief is), and turns through the REAL orchestrator and chat store with the model a stub, a brief
 *  call told apart by its packet (`tool_results_since`), as `chat-answer-before-brief.test.ts` does. */

import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveSubDEK } from '@recued/crypto';
import type { ChatDispatchReason, ChatPriorToolCall, InternalToolRegistry, ToolEntry } from '@recued/contracts';

import { createChatOrchestrator, HELD_RESULT_TURN_NOTE } from '../chat-orchestrator.js';
import { heldRoundReply } from '../chat-turn-executor.js';
import { closingFollowUpNote } from '../chat-closing-day.js';
import { __clearSessionBriefs, __clearUnfoldedUserMessages, appendUnfoldedUserMessage, briefAfterWait, dropStatementsAfter,
  dropStatementsSaidBefore, peekUnfoldedUserMessages, restoreUnfoldedUserMessages, statementMark, UNFOLDED_MESSAGE_LIMIT } from '../chat-rolling-brief.js';
import {
  UNLEARNED_BUDGET_TOKENS, carriedResults, carryIsAllowed, carryRefusal, closingFoldDue, closingFoldLimit, parseStoredCarry,
  refusedBeforeRunning, toolKind, withoutStaleReads, writeOutcome,
} from '../chat-turn-carry.js';
import { createChatStore, ensureChatSchema, type ChatStore } from '../storage/chat-store.js';

const call = (tool_name: string, result: unknown, extra: Partial<ChatPriorToolCall> = {}): ChatPriorToolCall => ({
  tool_name, tier: 1, args: {}, status: 'ok', result, started_at: 1, completed_at: 2, ...extra });
const noAlias = () => false;

describe('D-347 — what may ride raw, and when the closing brief is due', () => {
  it('the next packet against 80% of the input budget, or of a stand-in window when none was learned', () => {
    const base = { catalogTokens: 40_000, overheadTokens: 2_000, tailTokens: 500, briefTokens: 400 };
    const small = [call('fixture.lookup', { text: 'x'.repeat(1_000) })];
    expect(closingFoldDue({ ...base, budgetTokens: 64_000, carried: small })).toBe(false);
    const large = [call('fixture.lookup', { text: 'x'.repeat(20_000) })];
    expect(closingFoldDue({ ...base, budgetTokens: 64_000, carried: large })).toBe(true);
    // With no window learned, what a learned 64,000 folds rides on (slice C: three page reads folded
    // under the first cut's cap on the carry alone) ...
    expect(closingFoldDue({ ...base, budgetTokens: undefined, carried: large })).toBe(false);
    // ... until the whole next packet reaches 80% of the stand-in.
    expect(closingFoldLimit(undefined)).toBe(0.8 * UNLEARNED_BUDGET_TOKENS);
    const rest = 42_900; // the base's four parts
    const past = [call('fixture.lookup', { text: 'x'.repeat(2 * (closingFoldLimit(undefined) - rest) + 100) })];
    expect(closingFoldDue({ ...base, budgetTokens: undefined, carried: past })).toBe(true);
  });

  it('ordinary results ride; a recall\'s, a write, a source read, a call still to come or an alias does not', () => {
    expect(carryIsAllowed([call('fixture.lookup', { value: 942.6 })], noAlias)).toBe(true);
    expect(carryRefusal([call('fixture.lookup', { value: 942.6 })], noAlias)).toBeNull();
    expect(carryRefusal([call('memory.search', { rows: [] })], noAlias)).toBe('recall');
    expect(carryRefusal([call('fixture.create_record', { saved: true })], noAlias, (n) => n === 'fixture.create_record')).toBe('write');
    expect(carryRefusal([call('work.read', { value: 1 })], noAlias)).toBe('source_read');
    expect(carryRefusal([call('mail.send', undefined, { status: 'error', reason: 'awaiting_approval' })], noAlias)).toBe('pending');
    expect(carryRefusal([call('fixture.lookup', { status: 'awaiting_approval', awaiting_approval: true })], noAlias)).toBe('pending');
    expect(carryRefusal([call('fixture.lookup', { who: 'pii.Person1' })], (text) => text.includes('pii.Person'))).toBe('alias');
    expect(carryIsAllowed([call('fixture.lookup', { who: 'pii.Person1' })], (text) => text.includes('pii.Person'))).toBe(false);
    // The host's own note is no result: left out, it neither rides nor stops the rest.
    const withNote = [call('context.brief', { intent: 'x' }), call('fixture.lookup', { value: 1 })];
    expect(carryIsAllowed(withNote, noAlias)).toBe(true);
    expect(carriedResults(withNote).map((c) => c.tool_name)).toEqual(['fixture.lookup']);
  });

  it('a stored carry reads back as its calls, and as none when it is not one', () => {
    const calls = [call('fixture.lookup', { value: 942.6 })];
    expect(parseStoredCarry(JSON.parse(JSON.stringify(calls)))).toEqual(calls);
    expect(parseStoredCarry({ not: 'a carry' })).toEqual([]);
    expect(parseStoredCarry([{ tool_name: 'fixture.lookup' }])).toEqual([]);
    expect(parseStoredCarry([call('context.brief', {})])).toEqual([]);
  });

  // 2026-12-04 (the owner: "go ahead with the order of the fixes") — the year time-lapse's "Your day" carried every
  //   close's `request.dissection` into every later one: 34 at the 50th check-in, its first prompt 630 characters larger
  //   each week.
  it('the model\'s notes about its own turn never ride, nor stop the rest; a carry saved with them reads without them', () => {
    const dissection = call('request.dissection', { recorded: true, guidance: 'Classification recorded. Continue with the requested work; do not call request.dissection again in this turn.' });
    const report = call('outcome.report', { recorded: true });
    const lookup = call('fixture.lookup', { value: 942.6 });
    expect(carriedResults([dissection, lookup, report]).map((c) => c.tool_name)).toEqual(['fixture.lookup']);
    expect(carryRefusal([dissection, report], noAlias, () => true)).toBeNull();
    expect(parseStoredCarry(JSON.parse(JSON.stringify([dissection, lookup, report])))).toEqual([lookup]);
    expect(parseStoredCarry(JSON.parse(JSON.stringify([dissection])))).toEqual([]);
    // Anything else that is no call still makes the whole store unreadable, as before.
    expect(parseStoredCarry([dissection, { tool_name: 'fixture.lookup' }])).toEqual([]);
  });
});

const chatKey = (n: number): Uint8Array => deriveSubDEK(Buffer.alloc(32, n), 'chat');

describe('D-347 — the carry beside the brief, in the chat store', () => {
  const CARRY = JSON.stringify([call('fixture.lookup', { note: 'Bonded-warehouse levy is 318 units.' })]);

  it('round-trips encrypted, and survives a new store over the same database', async () => {
    const db = new Database(':memory:'); ensureChatSchema(db);
    const store = createChatStore(db, () => chatKey(1), () => undefined);
    store.createSession({ id: 's1', now: 1000 });
    await store.writeSessionCarry!('s1', CARRY);
    const row = db.prepare('SELECT carry_encrypted FROM chat_session_carry WHERE session_id = ?').get('s1') as { carry_encrypted: string };
    // A phrase no base64 ciphertext holds by chance ("318" alone did, about 1 run in 500: 2026-11-15).
    expect(row.carry_encrypted).not.toContain('Bonded-warehouse');
    expect(await createChatStore(db, () => chatKey(1), () => undefined).readSessionCarry!('s1')).toBe(CARRY);
  });

  // D-347 follow-up 3 — the mark a restarted server rebuilds the waiting statements from.
  it('marks a fold at the newest saved user message, not when it ran; deleting the session takes the mark', async () => {
    const db = new Database(':memory:'); ensureChatSchema(db);
    const store = createChatStore(db, () => chatKey(1), () => undefined);
    store.createSession({ id: 's1', now: 1000 });
    const say = (id: string, content: string, ts: number) => store.appendMessage({ id, session_id: 's1', role: 'user', content,
      target_server: 'self', picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: '1', instance_id: 't' } },
      model_used: { provider: 'local', model_id: 'test' }, ts });
    store.markStatementsFolded!('s1');
    // No message of the owner's yet: nothing was taken, nothing is marked.
    expect(store.readStatementsFoldedAt!('s1')).toBeNull();
    await say('u1', 'The levy is 318 units.', 1100);
    store.markStatementsFolded!('s1');
    // The message's own time: one sent while this fold ran is saved when its turn runs, sent after 1100.
    expect(store.readStatementsFoldedAt!('s1')).toBe(1100);
    await say('u2', 'And the retainer is 274.', 1150);
    expect(store.readStatementsFoldedAt!('s1')).toBe(1100);
    store.deleteSession('s1');
    expect(store.readStatementsFoldedAt!('s1')).toBeNull();
  });

  it('a blob moved to another session reads as absent; deleting the session takes its carry', async () => {
    const db = new Database(':memory:'); ensureChatSchema(db);
    const store = createChatStore(db, () => chatKey(1), () => undefined);
    store.createSession({ id: 's1', now: 1000 });
    store.createSession({ id: 's2', now: 1000 });
    await store.writeSessionCarry!('s1', CARRY);
    const row = db.prepare('SELECT carry_encrypted FROM chat_session_carry WHERE session_id = ?').get('s1') as { carry_encrypted: string };
    db.prepare('INSERT OR REPLACE INTO chat_session_carry (session_id, carry_encrypted, updated_at) VALUES (?,?,?)').run('s2', row.carry_encrypted, 1);
    expect(await store.readSessionCarry!('s2')).toBeNull();
    store.deleteSession('s1');
    expect(await store.readSessionCarry!('s1')).toBeNull();
  });
});

const FACT = 'The retainer is 274 units.';
const tool = (name: string, classification: ToolEntry['classification'] = 'read'): ToolEntry => ({ name, tier: 1,
  description: `${name} for the test.`, arg_schema: { type: 'object', properties: {}, additionalProperties: false },
  topic_tags: ['fixture'], concurrency_safe: classification === 'read', classification });

/** A conversation of the owner's own, a plan per turn: in turn N the model calls `turns[N].tool` once,
 *  unless its packet already holds that tool's result, then answers. Brief calls answer a valid brief. */
let conversations = 0;
const conversation = (turns: ReadonlyArray<{ tool: string; result: unknown; write?: true;
  /** 2026-11-30 — held for the owner's approval, as a chat write is (`awaiting_approval`). */
  held?: true;
  /** 2026-12-05 — refused for this reason (`invalid_args`, …), or failed as it ran (`execution_error`). */
  refused?: ChatDispatchReason;
  /** 2026-12-11 — a second tool the turn calls, in a round of its own, once the first's result is in. */
  then?: string }>,
  options: { carry?: boolean; statements?: boolean;
    /** 2026-11-30 — each brief call waits until `releaseBriefs()`, so the next turn takes it over. */
    holdBriefs?: boolean;
    /** D-337 §7.10 — the calls a turn carries on the owner's own message, by turn. */
    untold?: Readonly<Record<number, readonly ChatPriorToolCall[]>>;
    /** 2026-11-30 — what the situation access answers for a turn's source (a managed run's own context). */
    situation?: Record<string, unknown> } = {}) => {
  // A session of its own: the user's statements wait in module state keyed by session, and one waiting a
  // third turn forces a fold, so a session shared across tests would fold on another test's statements.
  const sid = `s-${String(++conversations)}`;
  const db = new Database(':memory:'); ensureChatSchema(db);
  const full = createChatStore(db);
  const { readSessionCarry: _read, writeSessionCarry: _write, deleteSessionCarry: _delete, ...withoutCarry } = full;
  const { readStatementsFoldedAt: _readFolded, markStatementsFolded: _markFolded, ...withoutStatements } = full;
  const store: ChatStore = options.carry === false ? withoutCarry : options.statements === false ? withoutStatements : full;
  store.createSession({ id: sid });
  // This fixture supplies Standard writer responses for its carry lifecycle.
  store.setRollingBriefEnabled(true);
  const catalog = [...new Set(turns.map((t) => t.tool))].map((name) => tool(name, turns.find((t) => t.tool === name)!.write ? 'write' : 'read'));
  let turn = -1;
  const registry: InternalToolRegistry = { list: () => catalog, listByTier: () => catalog,
    getByName: (name) => catalog.find((t) => t.name === name) ?? null, subscribeRefresh: () => () => {},
    dispatch: async (name) => {
      const planned = turns.find((t) => t.tool === name)!;
      return planned.held === true
        ? { ok: false, reason: 'awaiting_approval', detail: 'plan_id=p-1. It was sent to the owner for approval and runs by itself once they approve it.' }
        : planned.refused !== undefined ? { ok: false, reason: planned.refused, detail: `${name}: \`Learn Spanish\` has already ended` }
          : { ok: true, result: planned.result };
    } };
  /** Each turn's main packets, in order. */
  const packets: Array<Array<Record<string, unknown>>> = turns.map(() => []);
  /** Each turn's rolling-brief decisions, as the bench hears them (`recued.rolling_brief.trail`). */
  const trails: string[][] = turns.map(() => []);
  const hear = (event: unknown) => {
    const heard = event as { kind?: string; event?: { kind?: string; decisions?: string[] } };
    if (heard.kind === 'chat.transparency' && heard.event?.kind === 'recued.rolling_brief.trail') {
      trails[turn]!.push(...(heard.event.decisions ?? []));
    }
  };
  let briefCalls = 0;
  let releaseBriefs = (): void => {};
  const briefsHeld = options.holdBriefs === true ? new Promise<void>((resolve) => { releaseBriefs = resolve; }) : undefined;
  let id = 0;
  // A clock that always moves on, as a real one does between two turns: a fold marks the newest saved
  // message's time, and a rebuild keeps what came after it, so two messages in one millisecond lost
  // the second (the restart test failed 2 of 15 runs).
  let last = 0;
  const now = () => (last = Math.max(Date.now(), last + 1));
  const orchestratorOf = () => createChatOrchestrator({ chatStore: store, registry, mintId: () => `id-${String(++id)}`, now,
    selfSignature: { server_kind: 'recued', version: 'test', instance_id: 'local' }, broadcast: { emit: hear },
    executeAiCall: async (_manifest, input) => {
      const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, unknown>;
      if ('tool_results_since' in packet) {
        briefCalls += 1;
        if (briefsHeld) await briefsHeld;
        return { body: { intent: 'Look up the retainer', constraints: [], pending: [], findings: [FACT], completed: [] } };
      }
      packets[turn]!.push(packet);
      const planned = turns[turn]!;
      const made = ((packet.prior_tool_calls ?? []) as Array<{ tool_name: string }>).map((c) => c.tool_name);
      const next = !made.includes(planned.tool) ? planned.tool
        : planned.then !== undefined && !made.includes(planned.then) ? planned.then : undefined;
      return { body: { response: next === undefined ? 'Done.' : '', events: [], tool_calls: next === undefined ? [] : [{ tool: next, args: {} }] } };
    },
    carriedHeldResults: async () => {
      const calls = options.untold?.[turn];
      return calls === undefined ? undefined : { calls, run_ids: new Set<string>(), told: () => undefined };
    },
    ...(options.situation ? { getSituationAccess: () => ({ namesPrivateIn: () => false, toolRoundCap: () => undefined,
      ...options.situation }) as never } : {}) });
  let orchestrator = orchestratorOf();
  /** A server restart: the process's memory gone, a new orchestrator over the same store. */
  const restart = () => { __clearUnfoldedUserMessages(); __clearSessionBriefs(); orchestrator = orchestratorOf(); };
  /** `extra`: what a host adds to a turn, as the calls a continuation opens with. */
  const send = async (message: string, extra: Record<string, unknown> = {}) => {
    turn += 1;
    await orchestrator.runTurn({ session_id: sid, message, picker_state: { current: 'self' }, ...extra } as never);
  };
  /** Turn `n`'s decisions about its carry: `carried_raw`, `carry_due` or `carry_refused:<reason>`. */
  const carryTrail = (n: number) => trails[n]!.filter((d) => /^carr(ied_raw|y_due|y_refused)/.test(d))
    .map((d) => /^[a-z_]+(?::[a-z_]+)?/.exec(d)![0]);
  return { db, store: full, sid, send, packets, briefs: () => briefCalls, carryTrail, restart, releaseBriefs: () => releaseBriefs() };
};

/** 2026-12-05 — `n` messages of the owner's saved before the conversation's first turn here, which that turn's rebuild of
 *  the waiting list reads (a session this process has not held): the list then holds them, oldest first. */
const saveStatements = async (c: { store: ChatStore; sid: string }, n: number): Promise<void> => {
  for (let k = 1; k <= n; k += 1) {
    await c.store.appendMessage({ id: `saved-${String(k)}`, session_id: c.sid, role: 'user', content: `Earlier note ${String(k)}.`,
      target_server: 'self', picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: '1', instance_id: 't' } },
      model_used: { provider: 'local', model_id: 'test' }, ts: 1000 + k } as never);
  }
};

describe('D-347 — turns through the real orchestrator and chat store', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

  it('a turn\'s result rides to the next turn, and no closing brief runs after it', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.lookup', result: { note: FACT } }]);
    await c.send('Look up the retainer.');
    expect(c.briefs()).toBe(0);
    expect(c.carryTrail(0)).toEqual(['carried_raw']);
    expect(await c.store.readSessionCarry!(c.sid)).toContain('274 units');
    await c.send('And what was the retainer again?');
    // The second turn opens holding the first turn's result: no new lookup is needed.
    expect(c.packets[1]).toHaveLength(1);
    expect(JSON.stringify(c.packets[1]![0]!.prior_tool_calls)).toContain('274 units');
    expect(c.briefs()).toBe(0);
    // A turn with no tool work of its own runs no closing block: the carry it opened with stays as it was.
    expect(c.carryTrail(1)).toEqual([]);
    expect(await c.store.readSessionCarry!(c.sid)).toContain('274 units');
    c.db.close();
  });

  it('a later turn\'s own tool work keeps the earlier results riding, in its rounds and after it', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.other', result: { note: 'The levy is 318 units.' } }]);
    await c.send('Look up the retainer.');
    await c.send('Now look up the levy.');
    // Its second round reads both: the first turn's result did not fall away when this turn's work began.
    expect(c.packets[1]).toHaveLength(2);
    expect(JSON.stringify(c.packets[1]![1]!.prior_tool_calls)).toContain('274 units');
    const carried = await c.store.readSessionCarry!(c.sid);
    expect(carried).toContain('274 units');
    expect(carried).toContain('318 units');
    expect(c.briefs()).toBe(0);
    c.db.close();
  });

  it('past the threshold the closing brief runs, as before, and folds what rode in with it', async () => {
    // No window is learned here, so the threshold is 80% of the stand-in's: this alone passes it.
    const large = { note: 'A long report.', text: 'x'.repeat(2 * UNLEARNED_BUDGET_TOKENS) };
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.report', result: large }]);
    await c.send('Look up the retainer.');
    expect(await c.store.readSessionCarry!(c.sid)).toContain('274 units');
    await c.send('Now read the long report.');
    expect(c.briefs()).toBe(1);
    expect(c.carryTrail(1)).toEqual(['carry_due']);
    // Folded, the first turn's result is in the brief now, and nothing rides twice.
    expect(await c.store.readSessionCarry!(c.sid)).toBeNull();
    c.db.close();
  });

  // D-347 follow-up 3 (the owner, 2026-11-08: "Rebuild, fold when full") — a statement waiting a third turn no
  // longer forces the closing brief, as it did on every fourth turn that used tools; a full list of them does.
  it('eleven tool turns run no closing brief; the turn that fills the waiting list does', async () => {
    const turns = Array.from({ length: UNFOLDED_MESSAGE_LIMIT }, (_, i) => ({ tool: `fixture.step${String(i)}`, result: { note: `Step ${String(i)} done.` } }));
    const c = conversation(turns);
    for (let i = 0; i < UNFOLDED_MESSAGE_LIMIT - 1; i += 1) await c.send(`Do step ${String(i)}.`);
    expect(c.briefs()).toBe(0);
    await c.send(`Do step ${String(UNFOLDED_MESSAGE_LIMIT - 1)}.`);
    expect(c.briefs()).toBe(1);
    expect(c.carryTrail(UNFOLDED_MESSAGE_LIMIT - 1)).toEqual(['carry_refused:statements_full']);
    expect(await c.store.readSessionCarry!(c.sid)).toBeNull();
    c.db.close();
  });

  it('a restart rebuilds the waiting statements from the saved conversation, without what a fold took', async () => {
    const c = conversation([
      { tool: 'fixture.create_record', result: { record_id: 'note-1', saved: true }, write: true },
      { tool: 'fixture.lookup', result: { note: FACT } },
      { tool: 'fixture.other', result: { note: 'The levy is 318 units.' } },
    ]);
    await c.send('Save the Vale note.');
    // The write folded: what was said before it is in the brief now.
    expect(c.briefs()).toBe(1);
    await c.send('Look up the retainer.');
    c.restart();
    await c.send('Now look up the levy.');
    expect(c.packets[2]![0]!.pending_user_statements).toEqual(['Look up the retainer.']);
    c.db.close();
  });

  it('a store that records no fold loses them in a restart, as before', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.other', result: { note: 'x' } }],
      { statements: false });
    await c.send('Look up the retainer.');
    c.restart();
    await c.send('Now look up the levy.');
    expect(c.packets[1]![0]!.pending_user_statements).toBeUndefined();
    c.db.close();
  });

  it('a turn that wrote something still closes with a fold: its completed act is recorded at once', async () => {
    const c = conversation([{ tool: 'fixture.create_record', result: { record_id: 'note-1', saved: true }, write: true }]);
    await c.send('Save the Vale note.');
    expect(c.briefs()).toBe(1);
    expect(c.carryTrail(0)).toEqual(['carry_refused:write']);
    expect(await c.store.readSessionCarry!(c.sid)).toBeNull();
    c.db.close();
  });

  it('a source read still closes with a fold: its next read is re-validated through the brief', async () => {
    const c = conversation([{ tool: 'situation.query', result: { clusters: [] } }]);
    await c.send('What is on today?');
    expect(c.briefs()).toBe(1);
    expect(c.carryTrail(0)).toEqual(['carry_refused:source_read']);
    expect(await c.store.readSessionCarry!(c.sid)).toBeNull();
    c.db.close();
  });

  it('a store without the carry closes every turn with a fold, as before D-347', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }], { carry: false });
    await c.send('Look up the retainer.');
    expect(c.briefs()).toBe(1);
    expect(c.carryTrail(0)).toEqual([]);
    c.db.close();
  });
});

// D-337 slice Z (2026-11-09) — a scheduled prompt's second run, the first without asking, answered "has
// been added" and added nothing. The run before had folded its brief while its write waited ("do not call
// work.create again", "… is awaiting owner approval"), and the continuation that carried the approval on
// answered without calling a tool, so it wrote no brief; its own note rode into the next run as the
// owner's statement. Each, alone, made the next run take its request for the one approved.
describe('D-337 slice Z — a turn carrying the conversation on from an approval clears what was written around the wait', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

  /** A brief written while a held write waited, as the turn that made the call folds it. */
  const WAITING = { intent: 'Add a task titled "Water the plants"', constraints: [], completed: [],
    findings: ['Task creation for "Water the plants" is awaiting owner approval.', FACT],
    pending: ['Wait for approval of work.create (plan_id=p-1) - do not call work.create again'] };
  type Brief = { pending: string[]; findings: string[] };
  const briefIn = (packet: Record<string, unknown>) => (packet.prior_tool_calls as Array<{ tool_name: string; result: Brief }>)
    .find((entry) => entry.tool_name === 'context.brief')!.result;

  it('the wordings the folds wrote for a wait go; a finding about anything else stays', () => {
    const waits = ['Task creation for \'Water the plants\' is awaiting owner approval', 'Task creation is awaiting approval',
      'Task creation for "Water the plants" is awaiting_approval.', 'Status: awaiting_approval',
      'Plan ID c9efc4f8 is awaiting approval', 'Approval required for work.create task "Water the plants" (plan_id=f4b0)',
      'work.create for task \'Water the plants\' is awaiting approval with plan_id=e1c9'];
    const facts = [FACT, 'Task "Water the plants" created', 'Status: created', 'The invoice needs finance approval before it is paid'];
    const brief = { intent: 'x', constraints: [], completed: [], pending: ['Wait for approval'], findings: [...waits, ...facts] };
    expect(briefAfterWait(brief)).toEqual({ ...brief, pending: [], findings: facts });
    // Nothing to drop: the same brief, so nothing is saved.
    const settled = { ...brief, pending: [], findings: facts };
    expect(briefAfterWait(settled)).toBe(settled);
  });

  it('a turn that opens holding the calls its conversation waited on clears them, for later turns too', async () => {
    const made = call('fixture.create_record', { record_id: 'task-1', created: true });
    const c = conversation([{ tool: 'fixture.create_record', result: {}, write: true }, { tool: 'fixture.lookup', result: { note: FACT } }]);
    await c.store.writeSessionBrief(c.sid, JSON.stringify(WAITING));
    // The continuation answers from the call it holds, so it writes no brief of its own.
    await c.send('Approved: Add a task.', { held_results: [made] });
    expect(c.briefs()).toBe(0);
    expect(briefIn(c.packets[0]![0]!)).toMatchObject({ pending: [], findings: [FACT] });
    await c.send('Look up the retainer.');
    expect(briefIn(c.packets[1]![0]!)).toMatchObject({ pending: [], findings: [FACT] });
    expect(JSON.parse((await c.store.readSessionBrief(c.sid))!)).toMatchObject({ pending: [], findings: [FACT] });
    c.db.close();
  });

  it('a turn that opens with no waited calls keeps the brief as it was', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }]);
    await c.store.writeSessionBrief(c.sid, JSON.stringify(WAITING));
    await c.send('Look up the retainer.');
    expect(briefIn(c.packets[0]![0]!)).toMatchObject({ pending: WAITING.pending, findings: WAITING.findings });
    c.db.close();
  });

  it('a continuation\'s note is Recued\'s: the next turn\'s waiting statements are the owner\'s own words', async () => {
    const booked = call('fixture.booking', { booked: true, room: 'Vale' });
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.booking', result: {} },
      { tool: 'fixture.other', result: { note: 'The levy is 318 units.' } }]);
    await c.send('Look up the retainer.');
    await c.send('Approved: Book the room.', { held_results: [booked] });
    expect(c.packets[1]![0]!.user_message).toBe(`${HELD_RESULT_TURN_NOTE}\nApproved: Book the room.`);
    await c.send('Now look up the levy.');
    expect(c.briefs()).toBe(0);
    expect(c.packets[2]![0]!.pending_user_statements).toEqual(['Look up the retainer.']);
    c.db.close();
  });

  it('an owner\'s message that carries calls no model was told of is still theirs', async () => {
    const booked = call('fixture.booking', { booked: true, room: 'Vale' });
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.booking', result: {} },
      { tool: 'fixture.other', result: { note: 'The levy is 318 units.' } }], { untold: { 1: [booked] } });
    await c.send('Look up the retainer.');
    await c.send('And book the room for Friday.');
    // It opened holding the untold call, on the owner's own message.
    expect(JSON.stringify(c.packets[1]![0]!.prior_tool_calls)).toContain('"room":"Vale"');
    await c.send('Now look up the levy.');
    expect(c.packets[2]![0]!.pending_user_statements).toEqual(['Look up the retainer.', 'And book the room for Friday.']);
    c.db.close();
  });
});

describe('2026-11-30 (the owner: "fix the still open items") — a call still waiting never rides raw, even when a turn takes the brief over', () => {
  // The season drive: the owner's reply proposed the day's record, held; its reply went out, and the approval's
  // continuation took the closing brief over (`supersedeAfterReply`). The record's "awaiting_approval" rode in raw
  // and, the continuation doing no tool work of its own, on into every later turn: "Wednesday and Thursday are
  // still waiting for your approval", both recorded days before. What waits is the host's to say (its request
  // records), and the outcome comes as a held call's.
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });
  const awaiting = (packet: Record<string, unknown> | undefined) => JSON.stringify(packet?.prior_tool_calls ?? []).includes('awaiting_approval');

  // 2026-12-05 (the owner: "build together") — a turn that ends waiting writes no brief now (below): it took the brief over
  //   only where the turn folded all the same, its statements filling the list.
  it('the turn that takes the brief over opens with the outcome and not the wait, and so does every turn after it', async () => {
    const recorded = call('fixture.record', { day: '2026-12-02', recorded: 2 });
    const c = conversation([{ tool: 'fixture.record', result: {}, write: true, held: true },
      { tool: 'fixture.record', result: {}, write: true }, { tool: 'fixture.lookup', result: { note: FACT } }], { holdBriefs: true });
    await saveStatements(c, UNFOLDED_MESSAGE_LIMIT - 1);
    // As the turn queue runs it: the turn is done once its reply is saved, while its closing brief is still written.
    const first = c.send('Record my day: a 6 km run and 20 minutes of Spanish.');
    await vi.waitFor(() => expect(c.briefs()).toBe(1));
    // The approval's continuation takes that brief over. Called without the queue, a turn returns once the last
    // brief is written, so the held one is let go once the continuation has made its call.
    const second = c.send('Approved: Record your day.', { held_results: [recorded] });
    await vi.waitFor(() => expect(c.packets[1]!.length).toBeGreaterThan(0));
    c.releaseBriefs(); await second; await first;
    const continued = c.packets[1]![0]!;
    expect(JSON.stringify(continued.prior_tool_calls)).toContain('"recorded":2');
    expect(awaiting(continued)).toBe(false);
    expect(await c.store.readSessionCarry!(c.sid) ?? '').not.toContain('awaiting_approval');
    await c.send('What else is on today?');
    expect(awaiting(c.packets[2]![0])).toBe(false);
    c.db.close();
  });

  it('2026-12-04 — a turn\'s request.dissection never rides to the next turn, nor stays in the store', async () => {
    const dissected = { recorded: true, guidance: 'Classification recorded. Continue with the requested work; do not call request.dissection again in this turn.' };
    const c = conversation([{ tool: 'request.dissection', result: dissected }, { tool: 'fixture.lookup', result: { note: FACT } },
      { tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.lookup', result: { note: FACT } }]);
    await c.send('Close my day: a 6 km run.');
    expect(await c.store.readSessionCarry!(c.sid) ?? '').not.toContain('request.dissection');
    await c.send('Look up the retainer.');
    expect(JSON.stringify(c.packets[1]!.map((packet) => packet.prior_tool_calls))).not.toContain('request.dissection');
    await c.send('And the retainer again?');
    // What rides is the lookup alone.
    expect(((c.packets[2]![0]!.prior_tool_calls ?? []) as Array<{ tool_name: string }>).map((x) => x.tool_name)).toEqual(['fixture.lookup']);
    // One saved before this reads without it.
    await c.store.writeSessionCarry!(c.sid, JSON.stringify([call('request.dissection', dissected), call('fixture.lookup', { note: FACT })]));
    await c.send('Once more, the retainer?');
    expect(JSON.stringify(c.packets[3]![0]!.prior_tool_calls)).not.toContain('request.dissection');
    expect(JSON.stringify(c.packets[3]![0]!.prior_tool_calls)).toContain('274 units');
    c.db.close();
  });

  // 2026-12-05 (the owner: "do the still open items") — a takeover writes all its turn held, a write too, and the six-week
  //   year's "Your day", none of whose folds completed, carried the half marathon's ending into each later evening.
  it('2026-12-05 — a write a carry holds is read as completed, into the brief, and goes from the store', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.record', result: {}, write: true },
      { tool: 'fixture.lookup', result: { note: FACT } }]);
    const ended = call('fixture.record', { updated: true }, { args: { summary: 'Ended Learn Spanish as reached' } });
    await c.store.writeSessionBrief(c.sid, JSON.stringify({ intent: 'Close the day', constraints: [], pending: [], findings: [], completed: [] }));
    // The lookup ran after the write: a read before it, of its kind, goes (D-343 §10.49).
    await c.store.writeSessionCarry!(c.sid, JSON.stringify([ended, call('fixture.lookup', { note: FACT }, { started_at: 3, completed_at: 4 })]));
    await c.send('And the retainer?');
    const opened = (c.packets[0]![0]!.prior_tool_calls ?? []) as Array<{ tool_name: string; result?: unknown }>;
    // It opens with the lookup raw and the write only as the brief's completed record.
    expect(opened.map((x) => x.tool_name)).toEqual(['context.brief', 'fixture.lookup']);
    expect(JSON.stringify(opened[0]!.result)).toContain('fixture.record — completed: Ended Learn Spanish as reached');
    expect(JSON.parse((await c.store.readSessionBrief(c.sid))!)).toMatchObject({ completed: ['fixture.record — completed: Ended Learn Spanish as reached'] });
    expect(await c.store.readSessionCarry!(c.sid) ?? '').not.toContain('fixture.record');
    c.db.close();
  });

  it('2026-12-05 — with no brief, a carried write goes from the store and no brief is made of it', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.record', result: {}, write: true }]);
    await c.store.writeSessionCarry!(c.sid, JSON.stringify([call('fixture.record', { updated: true }),
      call('fixture.lookup', { note: FACT }, { started_at: 3, completed_at: 4 })]));
    await c.send('And the retainer?');
    const opened = (c.packets[0]![0]!.prior_tool_calls ?? []) as Array<{ tool_name: string }>;
    expect(opened.map((x) => x.tool_name)).toEqual(['fixture.lookup']);
    expect(await c.store.readSessionBrief(c.sid)).toBeNull();
    expect(await c.store.readSessionCarry!(c.sid) ?? '').not.toContain('fixture.record');
    c.db.close();
  });

  it('a carry saved with a wait before this reads without it, and is saved again without it', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }]);
    const wait = call('fixture.record', undefined, { status: 'error', reason: 'awaiting_approval', detail: 'plan_id=p-1. It was sent to the owner for approval.' });
    await c.store.writeSessionCarry!(c.sid, JSON.stringify([wait, call('fixture.lookup', { note: FACT })]));
    await c.send('And the retainer?');
    expect(awaiting(c.packets[0]![0])).toBe(false);
    expect(JSON.stringify(c.packets[0]![0]!.prior_tool_calls)).toContain('274 units');
    expect(await c.store.readSessionCarry!(c.sid) ?? '').not.toContain('awaiting_approval');
    c.db.close();
  });
});

/** A run of a prompt schedule, as the scheduler hands it to the chat. */
const scheduledRun = (n: number) => ({ scheduled_prompt: { schedule_id: 'ps_suggestions', occurrence_id: `ps_suggestions:${String(n)}`,
  revision: 1, due_at: n, cron: '30 7 * * *' } });
const slugs = (packet: Record<string, unknown>): string[] => ((packet.available_tools ?? []) as Array<{ recipe_slug: string }>).map((t) => t.recipe_slug);

describe('2026-11-30 (the season drive) — what waits is what the owner said, and the suggestions open fresh', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

  it('a closing note on the owner\'s message never waits: their words do', async () => {
    // Kept with the note, "which is not recorded yet … Close it now" rode into every later turn of
    // "Your day", and the chat asked about days long recorded.
    const quote = { title: 'Close the day · Tue 1 Dec', from: '2026-12-01', to: '2026-12-01' };
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.other', result: { note: 'x' } }]);
    await c.send(`That's everything for today.${closingFollowUpNote(quote, [])}`);
    await c.send('Look up the levy.');
    expect(c.packets[1]![0]!.pending_user_statements).toEqual(["That's everything for today."]);
    c.db.close();
  });

  it('a scheduled run\'s request never waits, and a restart does not bring it back', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.lookup', result: { note: FACT } },
      { tool: 'fixture.other', result: { note: 'x' } }]);
    await c.send('My agenda for today goes to me with your suggestions.', scheduledRun(1));
    await c.send('Look up the retainer.');
    expect(c.packets[1]![0]!.pending_user_statements).toBeUndefined();
    c.restart();
    await c.send('Now look up the levy.');
    expect(c.packets[2]![0]!.pending_user_statements).toEqual(['Look up the retainer.']);
    c.db.close();
  });

  it('the suggestions\' own run opens with no tail, carry or waiting statement, and lists only its tools', async () => {
    const own = (source?: { channel?: string }) => source?.channel === 'schedule';
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'fixture.lookup', result: { note: FACT } },
      { tool: 'fixture.other', result: { note: 'x' } }],
    { situation: { runStartsFresh: own, runTools: (source?: { channel?: string }) => own(source) ? new Set(['fixture.lookup']) : undefined } });
    await c.send('Look up the retainer.');
    // An owner's turn: the whole catalog.
    expect(slugs(c.packets[0]![0]!)).toContain('fixture.other');
    await c.send('My agenda for today goes to me with your suggestions.', scheduledRun(1));
    const fresh = c.packets[1]![0]!;
    expect(fresh.chat_tail).toEqual([]);
    expect(fresh.pending_user_statements).toBeUndefined();
    // The owner's turn rode its result raw to the next turn; the suggestions' run opens without it.
    expect(JSON.stringify(fresh.prior_tool_calls ?? [])).not.toContain('274 units');
    expect(slugs(fresh)).toEqual(['fixture.lookup']);
    // And the owner's next turn is as before: the tail, and their earlier words waiting.
    await c.send('And the levy?');
    expect((c.packets[2]![0]!.chat_tail as unknown[]).length).toBeGreaterThan(0);
    expect(c.packets[2]![0]!.pending_user_statements).toEqual(['Look up the retainer.']);
    c.db.close();
  });

  it('nor the brief an owner\'s turn folded: it is about another day\'s work', async () => {
    // The suggestions' brief on day 3 said "Your earlier tool results for this turn were compressed into
    // this brief", with day 1's and day 2's findings.
    const own = (source?: { channel?: string }) => source?.channel === 'schedule';
    const c = conversation([{ tool: 'fixture.create_record', result: { record_id: 'note-1', saved: true }, write: true },
      { tool: 'fixture.lookup', result: { note: FACT } }], { situation: { runStartsFresh: own } });
    await c.send('Save the Vale note.');
    expect(c.briefs()).toBe(1);
    await c.send('My agenda for today goes to me with your suggestions.', scheduledRun(1));
    expect(((c.packets[1]![0]!.prior_tool_calls ?? []) as Array<{ tool_name: string }>).map((call) => call.tool_name)).not.toContain('context.brief');
    c.db.close();
  });
});

// 2026-12-05 (the owner: "build together", the year on all fixes) — no fold of the year's "Your day" was ever stored: each
//   evening's turn ended waiting on the record's approval, its fold was taken over by the turn the approval started, and
//   that turn answered in one go, running no closing step. The owner's statements waited all year, the first eight
//   evenings' replies, and the 48th evening recorded five of those days again.
describe('2026-12-05 — a turn that waits leaves its fold to the turn the outcome starts, which closes what it holds', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });
  const recorded = () => call('fixture.record', { day: '2026-12-02', recorded: 2 });

  it('a turn that ends waiting on the owner folds nothing: what it holds rides to the turn the answer starts', async () => {
    const c = conversation([{ tool: 'fixture.record', result: {}, write: true, held: true }, { tool: 'fixture.record', result: {}, write: true },
      { tool: 'fixture.lookup', result: { note: FACT } }]);
    await c.send('Record my day: a 6 km run and 20 minutes of Spanish.');
    expect(c.briefs()).toBe(0);
    expect(c.carryTrail(0)).toEqual([]);
    expect(await c.store.readSessionCarry!(c.sid) ?? '').toContain('awaiting_approval');
    await c.send('Approved: Record your day.', { held_results: [recorded()] });
    expect(c.briefs()).toBe(0);
    const continued = c.packets[1]![0]!;
    expect(JSON.stringify(continued.prior_tool_calls)).toContain('"recorded":2');
    expect(JSON.stringify(continued.prior_tool_calls)).not.toContain('awaiting_approval');
    // It closed in one go: nothing waits in the store, nothing rides raw (a write never does).
    expect(c.carryTrail(1)).toEqual(['carried_raw']);
    expect(await c.store.readSessionCarry!(c.sid)).toBeNull();
    await c.send('What else is on today?');
    expect(JSON.stringify(c.packets[2]![0]!.prior_tool_calls ?? [])).not.toContain('awaiting_approval');
    // The owner's own words still wait for a fold: the list is not full. 2026-12-06 (D-343 §10.41) — given as acted on,
    //   not pending: their own turn held the record for the owner's yes. §10.42: with what that turn did; with no plan
    //   record to read here, the record it held says so.
    expect(c.packets[2]![0]!.acted_on_user_statements).toEqual([{ said: 'Record my day: a 6 km run and 20 minutes of Spanish.',
      actions: [{ action: 'fixture.record', outcome: 'held for the owner\'s yes' }] }]);
    expect(c.packets[2]![0]!.pending_user_statements).toBeUndefined();
    c.db.close();
  });

  it('the turn the answer starts records the answered write beside the brief, in code: no model call', async () => {
    const c = conversation([{ tool: 'fixture.record', result: {}, write: true, held: true }, { tool: 'fixture.record', result: {}, write: true }]);
    await c.store.writeSessionBrief(c.sid, JSON.stringify({ intent: 'Keep the diary', constraints: [], pending: [], findings: [FACT], completed: [] }));
    await c.send('Record my day: a 6 km run and 20 minutes of Spanish.');
    await c.send('Approved: Record your day.', { held_results: [recorded()] });
    expect(c.briefs()).toBe(0);
    const brief = JSON.parse(String(await c.store.readSessionBrief(c.sid))) as { completed: string[]; findings: string[] };
    expect(brief.completed).toEqual(['fixture.record — completed']);
    expect(brief.findings).toEqual([FACT]);
    c.db.close();
  });

  it('with the statements filling the list, the turn the answer starts folds them, and the list clears', async () => {
    const c = conversation([{ tool: 'fixture.record', result: {}, write: true, held: true }, { tool: 'fixture.record', result: {}, write: true },
      { tool: 'fixture.lookup', result: { note: FACT } }], { untold: { 1: [recorded()] } });
    await saveStatements(c, UNFOLDED_MESSAGE_LIMIT - 2);
    await c.send('Record my day: a 6 km run and 20 minutes of Spanish.');
    // One short of full: it waits, folding nothing.
    expect(c.briefs()).toBe(0);
    // The owner's next message carries the approval's outcome, and fills the list: answered in one go, it folds.
    await c.send('Thanks, that is everything.');
    expect(c.packets[1]).toHaveLength(1);
    expect(c.briefs()).toBe(1);
    expect(c.carryTrail(1)).toEqual(['carry_refused:statements_full']);
    await c.send('What else is on today?');
    expect(c.packets[2]![0]!.pending_user_statements ?? []).toEqual([]);
    c.db.close();
  });

  it('a turn that waits with the statements filling the list folds them, as before', async () => {
    const c = conversation([{ tool: 'fixture.record', result: {}, write: true, held: true }]);
    await saveStatements(c, UNFOLDED_MESSAGE_LIMIT - 1);
    await c.send('Record my day: a 6 km run and 20 minutes of Spanish.');
    // The list full: the fold runs now, as before.
    await vi.waitFor(() => expect(c.briefs()).toBe(1));
    expect(c.carryTrail(0)).toEqual(['carry_refused:statements_full']);
    c.db.close();
  });
});

describe('2026-12-05 — a close\'s mark of the waiting statements', () => {
  beforeEach(() => { __clearUnfoldedUserMessages(); });
  it('takes what came after the mark, and leaves what came before', () => {
    appendUnfoldedUserMessage('m1', 'No calls before nine.');
    const mark = statementMark('m1');
    appendUnfoldedUserMessage('m1', 'Ran 5 km.');
    appendUnfoldedUserMessage('m1', 'That is everything.');
    expect(dropStatementsAfter('m1', mark)).toEqual({ dropped: 2, left: 1 });
    expect(peekUnfoldedUserMessages('m1')).toEqual(['No calls before nine.']);
    // Again: nothing more to take.
    expect(dropStatementsAfter('m1', mark)).toEqual({ dropped: 0, left: 1 });
  });
  it('a list it leaves empty goes, counters and all: the next mark starts it anew', () => {
    const mark = statementMark('m2');
    appendUnfoldedUserMessage('m2', 'Ran 5 km.');
    expect(dropStatementsAfter('m2', mark)).toEqual({ dropped: 1, left: 0 });
    expect(peekUnfoldedUserMessages('m2')).toEqual([]);
    expect(statementMark('m2')).toEqual({ gen: 0, seq: 0 });
  });
  it('a mark from before the list was rebuilt takes nothing: its ordinals name other statements now', () => {
    appendUnfoldedUserMessage('m3', 'Ran 5 km.');
    const mark = statementMark('m3');
    // A restart's rebuild numbers the saved messages anew, the earlier first.
    restoreUnfoldedUserMessages('m3', [{ text: 'No calls before nine.', ts: 1 }, { text: 'Ran 5 km.', ts: 2 }, { text: 'Spanish too.', ts: 3 }], null, null);
    expect(statementMark('m3').gen).not.toBe(mark.gen);
    expect(dropStatementsAfter('m3', mark)).toEqual({ dropped: 0, left: 3 });
    expect(peekUnfoldedUserMessages('m3')).toHaveLength(3);
  });
});

// 2026-12-11 (D-343 §10.47; the owner: "go ahead with the proposed approaches") — an evening close's record takes what was
//   said before its days ended, served or not.
describe('2026-12-11 — what an evening close\'s record takes, by when it was said', () => {
  beforeEach(() => { __clearUnfoldedUserMessages(); });
  it('takes what was said before the time, and keeps what was said after it and what has no time', () => {
    appendUnfoldedUserMessage('t1', 'Move today\'s strength session to tomorrow at 16:00.', 1_000);
    appendUnfoldedUserMessage('t1', 'No time on this one.');
    appendUnfoldedUserMessage('t1', 'Said after midnight.', 3_000);
    expect(dropStatementsSaidBefore('t1', 2_000)).toEqual({ dropped: 1, left: 2 });
    expect(peekUnfoldedUserMessages('t1')).toEqual(['No time on this one.', 'Said after midnight.']);
    // Again: nothing more to take.
    expect(dropStatementsSaidBefore('t1', 2_000)).toEqual({ dropped: 0, left: 2 });
  });
  it('a list it leaves empty goes, counters and all', () => {
    appendUnfoldedUserMessage('t2', 'Ran 5 km.', 1_000);
    expect(dropStatementsSaidBefore('t2', 2_000)).toEqual({ dropped: 1, left: 0 });
    expect(peekUnfoldedUserMessages('t2')).toEqual([]);
    expect(statementMark('t2')).toEqual({ gen: 0, seq: 0 });
  });
  it('a list rebuilt after a restart knows when each was said, from its saved message', () => {
    restoreUnfoldedUserMessages('t3', [{ text: 'Move today\'s strength session.', ts: 1_000 }, { text: 'Later.', ts: 3_000 }], null, null);
    expect(dropStatementsSaidBefore('t3', 2_000)).toEqual({ dropped: 1, left: 1 });
    expect(peekUnfoldedUserMessages('t3')).toEqual(['Later.']);
  });
});

// 2026-12-05 (the owner: "go ahead", the list's item 5) — the six-week year's one fold of "Your day" was a turn's own
//   ending, refused as already made; its note's `pending` ("Tell owner … could not be ended") rode into every later evening.
describe('2026-12-05 — a write refused before it ran changed nothing: no reason to fold, nothing to carry', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

  it('a refusal before running is told from a failure as it ran, and from a call still waiting', () => {
    expect(refusedBeforeRunning(call('work.update', undefined, { status: 'error', reason: 'invalid_args' }))).toBe(true);
    expect(refusedBeforeRunning(call('work.update', undefined, { status: 'error', reason: 'classification_blocked' }))).toBe(true);
    expect(refusedBeforeRunning(call('work.update', undefined, { status: 'error', reason: 'plan_cancelled' }))).toBe(true);
    expect(refusedBeforeRunning(call('work.update', undefined, { status: 'error', reason: 'execution_error' }))).toBe(false);
    expect(refusedBeforeRunning(call('work.update', undefined, { status: 'error', reason: 'run_cancelled' }))).toBe(false);
    expect(refusedBeforeRunning(call('work.update', undefined, { status: 'error', reason: 'awaiting_approval' }))).toBe(false);
    expect(refusedBeforeRunning(call('work.update', { updated: true }))).toBe(false);
  });

  it('a turn whose own write was refused before it ran folds nothing, and carries nothing of it', async () => {
    const c = conversation([{ tool: 'fixture.end', result: {}, write: true, refused: 'invalid_args' },
      { tool: 'fixture.lookup', result: { note: FACT } }]);
    await c.send('End my Spanish pursuit, I reached it.');
    expect(c.briefs()).toBe(0);
    expect(c.carryTrail(0)).toEqual(['carried_raw']);
    expect(await c.store.readSessionCarry!(c.sid)).toBeNull();
    await c.send('What else is on today?');
    expect(JSON.stringify(c.packets[1]![0]!.prior_tool_calls ?? [])).not.toContain('already ended');
    c.db.close();
  });

  it('a write that failed as it ran still folds, as before: what it did is not known', async () => {
    const c = conversation([{ tool: 'fixture.end', result: {}, write: true, refused: 'execution_error' }]);
    await c.send('End my Spanish pursuit, I reached it.');
    await vi.waitFor(() => expect(c.briefs()).toBe(1));
    expect(c.carryTrail(0)).toEqual(['carry_refused:write']);
    c.db.close();
  });
});

/** 2026-12-11 (D-343 §10.49; the owner: "do the open items") — a read an earlier turn carried, once a write of its kind may
 *  have changed it: the D-342 §36 seasons carried Thursday's 08:06 calendar search, made before the strength session
 *  moved, into every turn to Monday, the session still at 15:00 in it. */
describe('D-343 §10.49 — a carried read goes once a write of its kind ran after it', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

  const search = (at: number) => call('calendar.search', { matches: [{ source_id: 'ev-1', summary: 'Strength session', when: 'Thu 15:00' }] },
    { started_at: at - 1, completed_at: at });
  const moved = (at: number, extra: Partial<ChatPriorToolCall> = {}) => call('calendar.update', { updated: true, source_id: 'ev-1' },
    { args: { source_id: 'ev-1' }, started_at: at - 1, completed_at: at, ...extra });
  const opened = (packet: Record<string, unknown> | undefined) => ((packet?.prior_tool_calls ?? []) as Array<{ tool_name: string }>)
    .map((x) => x.tool_name);

  it('a write ran, or ran and failed, after a read of its kind: the read goes; otherwise it stays', () => {
    const isWrite = (name: string) => name === 'calendar.update' || name === 'work.update';
    const read = search(2);
    expect(toolKind('calendar.search')).toBe('calendar');
    expect(toolKind('situation')).toBe('situation');
    expect(withoutStaleReads([read], [moved(4)], isWrite)).toEqual([]);
    expect(withoutStaleReads([read], [moved(2)], isWrite)).toEqual([]);
    expect(withoutStaleReads([read], [moved(4, { status: 'error', reason: 'execution_error' })], isWrite)).toEqual([]);
    // Made after the write, of another kind, or by a write that changed nothing: it stays.
    expect(withoutStaleReads([search(5)], [moved(4)], isWrite)).toEqual([search(5)]);
    expect(withoutStaleReads([read], [call('work.update', { updated: true }, { completed_at: 4 })], isWrite)).toEqual([read]);
    expect(withoutStaleReads([read], [moved(4, { status: 'error', reason: 'plan_cancelled' })], isWrite)).toEqual([read]);
    expect(withoutStaleReads([read], [moved(4, { status: 'error', reason: 'invalid_args' })], isWrite)).toEqual([read]);
    expect(withoutStaleReads([read], [moved(4, { status: 'error', reason: 'awaiting_approval' })], isWrite)).toEqual([read]);
    // A call no write is no change, whatever its name.
    expect(withoutStaleReads([read], [call('calendar.search', {}, { completed_at: 4 })], isWrite)).toEqual([read]);
    expect(writeOutcome({ status: 'ok' })).toBe('done');
    expect(writeOutcome({ status: 'error', reason: 'execution_error' })).toBe('failed');
    expect(writeOutcome({ status: 'error', reason: 'plan_cancelled' })).toBeUndefined();
    expect(writeOutcome({ status: 'error', reason: 'awaiting_approval', awaiting_plan_id: 'p-1' })).toBeUndefined();
    expect(writeOutcome({ status: 'error', reason: 'not_asked_yet' })).toBeUndefined();
  });

  it('the turn that opens holding the move, answered, reads no search made before it, nor does any later turn', async () => {
    const c = conversation([{ tool: 'calendar.update', result: {}, write: true }, { tool: 'fixture.lookup', result: { note: FACT } }]);
    await c.store.writeSessionCarry!(c.sid, JSON.stringify([search(2)]));
    await c.send('Approved: Change a calendar event.', { held_results: [moved(4)] });
    expect(opened(c.packets[0]![0])).toEqual(['calendar.update']);
    expect(await c.store.readSessionCarry!(c.sid) ?? '').not.toContain('calendar.search');
    await c.send('Look up the retainer.');
    expect(opened(c.packets[1]![0])).not.toContain('calendar.search');
    c.db.close();
  });

  it('a search of another kind, one made after the move, or one the owner said no to the move after: it rides on', async () => {
    const other = conversation([{ tool: 'calendar.update', result: {}, write: true }]);
    await other.store.writeSessionCarry!(other.sid, JSON.stringify([call('fixture.lookup', { note: FACT })]));
    await other.send('Approved: Change a calendar event.', { held_results: [moved(4)] });
    expect(opened(other.packets[0]![0])).toEqual(['fixture.lookup', 'calendar.update']);
    other.db.close();
    const later = conversation([{ tool: 'calendar.update', result: {}, write: true }]);
    await later.store.writeSessionCarry!(later.sid, JSON.stringify([search(6)]));
    await later.send('Approved: Change a calendar event.', { held_results: [moved(4)] });
    expect(opened(later.packets[0]![0])).toEqual(['calendar.search', 'calendar.update']);
    later.db.close();
    const no = conversation([{ tool: 'calendar.update', result: {}, write: true }]);
    await no.store.writeSessionCarry!(no.sid, JSON.stringify([search(2)]));
    await no.send('Declined: Change a calendar event.', { held_results: [moved(4, { status: 'error', reason: 'plan_cancelled', result: undefined })] });
    expect(opened(no.packets[0]![0])).toEqual(['calendar.search', 'calendar.update']);
    no.db.close();
  });

  it('a write the carry holds takes the reads of its kind made before it with it', async () => {
    const c = conversation([{ tool: 'fixture.lookup', result: { note: FACT } }, { tool: 'calendar.update', result: {}, write: true }]);
    await c.store.writeSessionCarry!(c.sid, JSON.stringify([search(2), moved(4), call('fixture.lookup', { note: FACT }, { completed_at: 3 })]));
    await c.send('And the retainer?');
    expect(opened(c.packets[0]![0])).toEqual(['fixture.lookup']);
    expect(await c.store.readSessionCarry!(c.sid) ?? '').not.toContain('calendar.search');
    c.db.close();
  });
});

/** 2026-12-11 (D-343 §10.49; the owner: "do the open items") — a round whose every call waits for the owner answers with
 *  the waiting line, not the model's reply, written before its calls were held. In the D-342 §36 seasons that reply said
 *  "I moved the strength session to tomorrow at 16:00. I recorded your day…": the first half true, the second not yet, and
 *  the line put in its place dropped both. */
describe('D-343 §10.49 — the waiting line says first what the turn\'s writes did', () => {
  beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

  const moved = (extra: Partial<ChatPriorToolCall> = {}) => call('calendar.update', { updated: true }, {
    args: { source_id: 'ev-1' }, started_at: 3, completed_at: 4, ...extra });
  const replyOf = async (c: { store: ChatStore; sid: string }): Promise<string | undefined> =>
    (await c.store.listMessagePage(c.sid, 50)).messages.filter((m) => m.role === 'assistant').at(-1)?.content;
  const WAITS = 'Waiting for your approval: Record your day. Once you answer it, this conversation carries on by itself.';

  it('what ran, then what waits; nothing before it when nothing ran', () => {
    expect(heldRoundReply(['Record your day, Thu 17 Dec'], [], ['Change a calendar event'])).toBe(
      'Done: Change a calendar event. Waiting for your approval: Record your day, Thu 17 Dec. Once you answer it, this conversation carries on by itself.');
    expect(heldRoundReply(['Record your day'], [], ['Add a task', 'Add a task', 'Change a calendar event']))
      .toBe(`Done: Add a task; Change a calendar event. ${WAITS}`);
    expect(heldRoundReply(['Record your day'], ['Reply to an email'], ['Change a calendar event'])).toBe(
      'Done: Change a calendar event. Waiting for your approval: Record your day. Goes unless you stop it: Reply to an email. '
      + 'This conversation carries on by itself as each is answered, goes or is stopped.');
    expect(heldRoundReply([], ['Reply to an email'], ['Change a calendar event'])).toBe(
      'Done: Change a calendar event. Goes unless you stop it: Reply to an email. Once it goes or you stop it, this conversation carries on by itself.');
    expect(heldRoundReply(['Record your day'])).toBe(WAITS);
    expect(heldRoundReply(['Record your day'], [], [])).toBe(WAITS);
  });

  it('the turn after the move\'s yes holds the day\'s record: its reply says the move is done, and the next turn reads it', async () => {
    const c = conversation([{ tool: 'episode.record', result: {}, write: true, held: true }, { tool: 'fixture.lookup', result: { note: FACT } },
      { tool: 'calendar.update', result: {}, write: true }]);
    await c.send('Approved: Change a calendar event.', { held_results: [moved()] });
    expect(await replyOf(c)).toBe(`Done: Change a calendar event. ${WAITS}`);
    await c.send('Look up the retainer.');
    expect(JSON.stringify(c.packets[1]![0]!.chat_tail)).toContain(`Done: Change a calendar event. ${WAITS}`);
    c.db.close();
  });

  it('a move that failed, one the owner said no to, or a call that is no write: none is said done', async () => {
    // A failed one: the answer opens with the host's notice that an attempt returned an error, as before.
    const failed = conversation([{ tool: 'episode.record', result: {}, write: true, held: true }, { tool: 'calendar.update', result: {}, write: true }]);
    await failed.send('Approved: Change a calendar event.', { held_results: [moved({ status: 'error', reason: 'execution_error', result: undefined })] });
    expect(await replyOf(failed)).toMatch(new RegExp(`^An action attempt returned an error and did not confirm completion\\..*\\n\\n${WAITS.replace(/[.]/g, '\\.')}$`, 's'));
    failed.db.close();
    const no = conversation([{ tool: 'episode.record', result: {}, write: true, held: true }, { tool: 'calendar.update', result: {}, write: true }]);
    await no.send('Declined: Change a calendar event.', { held_results: [moved({ status: 'error', reason: 'plan_cancelled', result: undefined })] });
    expect(await replyOf(no)).toBe(WAITS);
    no.db.close();
    const read = conversation([{ tool: 'episode.record', result: {}, write: true, held: true }, { tool: 'fixture.lookup', result: { note: FACT } }]);
    await read.send('Approved: Look it up.', { held_results: [call('fixture.lookup', { note: FACT }, { started_at: 3, completed_at: 4 })] });
    expect(await replyOf(read)).toBe(WAITS);
    read.db.close();
  });

  it('a write of the turn\'s own that ran in an earlier round is said too', async () => {
    // The turn's first round moves the session (a write let through without asking), its second holds the day's record.
    const c = conversation([{ tool: 'calendar.update', result: { updated: true }, write: true, then: 'episode.record' },
      { tool: 'episode.record', result: {}, write: true, held: true }]);
    await c.send('Move it, then record the day.');
    expect(await replyOf(c)).toBe(`Done: Change a calendar event. ${WAITS}`);
    c.db.close();
  });
});
