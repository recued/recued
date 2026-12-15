/** D-410 ruling 22, step 3a — who let each held action of a chain through, kept as it is decided.
 *
 *  The owner wants the Automation pages to be D-410's history: for each run (or held call), who let each of its held
 *  actions through. The gate's calls (a check that vouched or refused, a lift that opened, Recued's AI confirming), the
 *  owner's answers and a colleague's are kept per chain, each once, read oldest first (`execution.decisions.get`). */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DONE_PAGE_LIMIT, DONE_PAGE_SPAN_MS, RUN_DECISION_KEEP_MS, isRunDecision, type ExecutionSource, type GatewayCallAudit,
} from '@recued/contracts';

import {
  createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry,
} from '@recued/storage';
import { ownerAnswerDecisions } from '../composition/bin/wire-notification-block.js';
import { createDishStore } from '../dish-store.js';
import { dishHistory } from '../dish-handler.js';
import { listDoneChains } from '../done-chains.js';
import { makeExecutionFeedHandlers } from '../execution-feed-handler.js';
import { createOwnerCheckPersonAnswers } from '../owner-check-person-answers.js';
import { colleagueDecisionOf } from '../owner-check-person-chat-call.js';
import { createOwnerCheckPersonAskStore, type OwnerCheckPersonAsk } from '../storage/owner-check-person-store.js';
import { createRunDecisionStore, decisionConversationOf } from '../storage/run-decision-store.js';
import type { WsClient } from '../ws-server.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const HOUR = 3_600_000;

const world = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 1_000 * HOUR };
  return { db, clock, store: createRunDecisionStore(db, { now: () => clock.now }) };
};

const call = (over: Partial<GatewayCallAudit> = {}): GatewayCallAudit => ({
  ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', operation_group: 'payouts',
  connection_name: 'acme', risk_tier: 'write', approval: 'ask', outcome: 'success', chain_id: 'run-1', step_id: 'pay',
  ...over,
} as GatewayCallAudit);

describe('D-410 ruling 22, step 3a — the gate\'s calls, as decisions of their chain', () => {
  it('a call that ran keeps each check that vouched, and the lift that opened it with the checks the AI confirmed', () => {
    const w = world();
    w.store.observe(call({
      owner_checks: { ran: [
        { check_id: 'finance', name: 'Approval in Acme', kind: 'op', passed: true, evidence_id: 'ap_1', tested: true },
        { check_id: 'boss', name: 'The boss\'s yes', kind: 'person', passed: true, evidence_id: 'ask-person-1' },
      ] },
      lift: { opened: true, as: 'known', on: 'evidence', because: 'a payee you approved before', ai_confirmed: ['Approval in Acme'] },
    }));
    expect(w.store.forChain('run-1').map(({ decision_id: _id, ...rest }) => rest)).toEqual([
      { chain_id: 'run-1', at: w.clock.now, ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', step_id: 'pay',
        by: 'check', verdict: 'let_through', check: { check_id: 'finance', name: 'Approval in Acme', kind: 'op', tested: true } },
      { chain_id: 'run-1', at: w.clock.now, ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', step_id: 'pay',
        by: 'check', verdict: 'let_through', check: { check_id: 'boss', name: 'The boss\'s yes', kind: 'person' } },
      { chain_id: 'run-1', at: w.clock.now, ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', step_id: 'pay',
        by: 'lift', verdict: 'let_through', because: 'a payee you approved before',
        lift: { as: 'known', on: 'evidence', ai_confirmed: ['Approval in Acme'] } },
    ]);
  });

  it('a call a check refused keeps the refusal and why; a check that did not refuse it, or another failure, keeps nothing', () => {
    const w = world();
    const refusal = { cause: 'owner_check', term: 'pay_out', record: { kind: 'bill', read_op: 'approval.get' },
      words: '"Approval in Acme" does not vouch: its payee is not the call\'s.', fix: 'Fix it.' } as unknown as GatewayCallAudit['refusal'];
    w.store.observe(call({ outcome: 'failed', refusal, owner_checks: { ran: [
      { check_id: 'finance', name: 'Approval in Acme', kind: 'op', passed: false },
      { check_id: 'other', name: 'Other', kind: 'op', passed: true, evidence_id: 'x' },
    ] } }));
    // A row the gate could not read as a check refuses by its id alone.
    w.store.observe(call({ outcome: 'failed', chain_id: 'run-2', refusal: { ...refusal!, words: 'It could not be read.' },
      owner_checks: { ran: [] } }));
    w.store.observe(call({ outcome: 'failed', chain_id: 'run-3', failure_mode: 'error' }));
    w.store.observe(call({ outcome: 'failed', chain_id: 'run-3', refusal: { ...refusal!, cause: 'record_mismatch' } as never }));
    expect(w.store.forChain('run-1')).toEqual([expect.objectContaining({ by: 'check', verdict: 'refused',
      check: { check_id: 'finance', name: 'Approval in Acme', kind: 'op' }, because: refusal!.words })]);
    expect(w.store.forChain('run-2')).toEqual([expect.objectContaining({ by: 'check', verdict: 'refused', because: 'It could not be read.' })]);
    expect(w.store.forChain('run-2')[0]).not.toHaveProperty('check');
    expect(w.store.forChain('run-3')).toEqual([]);
  });

  it('a call with no chain, or that ran with nothing of the owner\'s deciding it, keeps nothing', () => {
    const w = world();
    w.store.observe(call({ chain_id: undefined, owner_checks: { ran: [{ check_id: 'finance', passed: true }] } }));
    w.store.observe(call({ owner_checks: { ran: [{ check_id: 'finance', passed: false }] } }));
    w.store.observe(call({ lift: { opened: false, because: 'not a payee you approved before' } }));
    expect(w.store.forChain('run-1')).toEqual([]);
  });

  it('keeps each decision once, oldest first, and only so long; a row it cannot read is left out', () => {
    const w = world();
    w.store.record({ decision_id: 'd-late', chain_id: 'run-1', at: w.clock.now + 5, by: 'owner', verdict: 'let_through' });
    w.store.record({ decision_id: 'd-early', chain_id: 'run-1', at: w.clock.now, by: 'owner', verdict: 'refused' });
    w.store.record({ decision_id: 'd-early', chain_id: 'run-1', at: w.clock.now + 9, by: 'owner', verdict: 'let_through' });
    expect(w.store.forChain('run-1').map((decision) => [decision.decision_id, decision.verdict]))
      .toEqual([['d-early', 'refused'], ['d-late', 'let_through']]);
    w.db.prepare('INSERT INTO run_decisions (decision_id, chain_id, at, data) VALUES (?, ?, ?, ?)').run('bad', 'run-1', 0, '{"by":"nobody"}');
    expect(w.store.forChain('run-1')).toHaveLength(2);
    // Past the time they are kept, the next decision prunes them.
    w.clock.now += RUN_DECISION_KEEP_MS + HOUR;
    w.store.record({ chain_id: 'run-2', by: 'owner', verdict: 'let_through' });
    expect(w.store.forChain('run-1')).toEqual([]);
    expect(w.store.forChain('run-2')).toHaveLength(1);
    expect(isRunDecision(w.store.forChain('run-2')[0])).toBe(true);
  });
});

describe('D-410 ruling 22, step 3a — the owner\'s and a colleague\'s answers', () => {
  it('D-410 slice 10, part 3 — a held batch\'s Release lets each call through; its Hold decides none of them', () => {
    const held = {
      ask_id: 'ask_b', handler_kind: 'gateway.preflight.gathered', answered_at: 5_000, answered_via: 'ui',
      handler_payload: { held_batch: true, members: [{ run_id: 'run-1' }, { run_id: 'run-2' }] },
    } as const;
    expect(ownerAnswerDecisions({ ...held, option: 'release' }).map((decision) => [decision.chain_id, decision.verdict]))
      .toEqual([['run-1', 'let_through'], ['run-2', 'let_through']]);
    expect(ownerAnswerDecisions({ ...held, option: 'hold' })).toEqual([]);
    // D-409 ruling 16 — "Always allow (30 days / 100 uses)" lets its call through; it was decided a refusal.
    expect(ownerAnswerDecisions({ ...held, handler_kind: 'gateway.preflight', option: 'allow_learned',
      handler_payload: { run_id: 'run-1' } })).toEqual([expect.objectContaining({ chain_id: 'run-1', verdict: 'let_through' })]);
  });

  it('the owner\'s answer to a held action is a decision of each hold it answered, where they answered it', () => {
    const base = { ask_id: 'ask_1', handler_kind: 'gateway.preflight', answered_at: 5_000, answered_via: 'ui' } as const;
    expect(ownerAnswerDecisions({ ...base, option: 'approve',
      handler_payload: { run_id: 'run-1', gated_step_id: 'pay', tool_slug: 'acme-payouts.payout.create', checkpoint_id: 'cp' } }))
      .toEqual([{ decision_id: 'owner:ask_1:run-1', chain_id: 'run-1', at: 5_000, by: 'owner', verdict: 'let_through', via: 'ui',
        operation_id: 'acme-payouts.payout.create', step_id: 'pay' }]);
    expect(ownerAnswerDecisions({ ...base, option: 'deny', handler_payload: { run_id: 'run-1' } }))
      .toEqual([expect.objectContaining({ verdict: 'refused' })]);
    // A gathered approval answers each of its holds.
    expect(ownerAnswerDecisions({ ...base, handler_kind: 'gateway.preflight.gathered', option: 'approve',
      handler_payload: { members: [{ run_id: 'run-1' }, { run_id: 'run-2' }, { checkpoint_id: 'cp-only' }] } })
      .map((decision) => decision.chain_id)).toEqual(['run-1', 'run-2']);
    // A reminder's answer, or another kind of ask, decides nothing here.
    expect(ownerAnswerDecisions({ ...base, option: 'approve', reminder: true, handler_payload: { run_id: 'run-1' } })).toEqual([]);
    expect(ownerAnswerDecisions({ ...base, handler_kind: 'run.question', option: 'approve', handler_payload: { run_id: 'run-1' } }))
      .toEqual([]);
  });

  it('a colleague\'s answer, their silence and the owner\'s stop are decisions of the chain the ask held; a practice is not', async () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const clock = { now: 1_000 * HOUR };
    const asks = createOwnerCheckPersonAskStore(db, { now: () => clock.now });
    const decided: OwnerCheckPersonAsk[] = [];
    const answers = createOwnerCheckPersonAnswers({ store: asks, now: () => clock.now, decided: (ask) => { decided.push(ask); },
      continueHold: async () => ({ kind: 'resumed' }) });
    const hold = (run_id: string) => asks.hold({ ingredient_id: 'acme', operation_id: 'acme.pay', connection_name: 'acme',
      check_id: 'boss', name: 'The boss\'s yes', from: ['boss@acme.test'], within_hours: 24, action: `${run_id}|pay`,
      counterparty: [], details: [], run_id, gated_step_id: 'pay', checkpoint_id: `cp-${run_id}` });
    const yes = hold('run-yes');
    await answers.answer({ ask_id: yes.ask_id, by: 'boss@acme.test', answer: 'yes' });
    const stopped = hold('run-stop');
    await answers.cancel(stopped.ask_id);
    hold('run-late');
    await answers.answer({ ask_id: yes.ask_id, by: 'boss@acme.test', answer: 'no' });
    clock.now += 25 * HOUR;
    await answers.sweep();
    asks.startTest({ ingredient_id: 'acme', operation_id: 'acme.pay', connection_name: '', check_id: 'boss', name: 'B',
      from: ['boss@acme.test'], within_hours: 1, details: [], definition_hash: 'h' });
    clock.now += 2 * HOUR;
    await answers.sweep();
    // Each hold's ask once, as it ended (a second answer to the first changed nothing); no practice.
    expect(decided.map((ask) => [ask.run_id, ask.state])).toEqual([['run-yes', 'yes'], ['run-stop', 'withdrawn'], ['run-late', 'expired']]);
    expect(decided.map(colleagueDecisionOf)).toEqual([
      { decision_id: `colleague:${yes.ask_id}`, chain_id: 'run-yes', at: 1_000 * HOUR, by: 'colleague', verdict: 'let_through',
        ingredient_id: 'acme', operation_id: 'acme.pay', step_id: 'pay',
        colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } },
      expect.objectContaining({ chain_id: 'run-stop', verdict: 'refused', colleague: { name: 'The boss\'s yes', answer: 'withdrawn' } }),
      expect.objectContaining({ chain_id: 'run-late', verdict: 'refused', colleague: { name: 'The boss\'s yes', answer: 'expired' } }),
    ]);
    expect(colleagueDecisionOf(hold('run-open'))).toBeUndefined();
  });
});

describe('D-410 ruling 22, step 3a — execution.decisions.get', () => {
  it('reads a chain\'s decisions, oldest first; none where none are kept, and a run id is required', async () => {
    const w = world();
    w.store.record({ chain_id: 'run-1', by: 'owner', verdict: 'let_through', via: 'telegram' });
    const client = { instance_id: 'inst_1', client_kind: 'webclient', registered: true } as unknown as WsClient;
    const slice = (runDecisions?: typeof w.store) => makeExecutionFeedHandlers({ db: w.db, auditLog: {} as never,
      ...(runDecisions !== undefined ? { runDecisions } : {}) } as never)!;
    const get = (handlers: ReturnType<typeof slice>, args: unknown) =>
      (handlers.handlers as Record<string, (a: unknown, c: WsClient) => Promise<unknown>>)['execution.decisions.get']!(args, client);
    expect(await get(slice(w.store), { run_id: 'run-1' })).toEqual({ decisions: [expect.objectContaining({ by: 'owner', via: 'telegram' })] });
    expect(await get(slice(w.store), { run_id: 'run-none' })).toEqual({ decisions: [] });
    expect(await get(slice(), { run_id: 'run-1' })).toEqual({ decisions: [] });
    await expect(get(slice(w.store), {})).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('D-410 ruling 22, step 3b — a dish\'s History carries who decided each run\'s held actions', () => {
  it('reads a page of chains at once, each oldest first; a chain with none, or a row it cannot read, is left out', () => {
    const w = world();
    w.store.record({ decision_id: 'b2', chain_id: 'run-b', at: 20, by: 'owner', verdict: 'let_through' });
    w.store.record({ decision_id: 'a1', chain_id: 'run-a', at: 10, by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    w.store.record({ decision_id: 'b1', chain_id: 'run-b', at: 5, by: 'check', verdict: 'refused', check: { check_id: 'finance' } });
    w.store.record({ decision_id: 'z1', chain_id: 'run-z', at: 1, by: 'owner', verdict: 'refused' });
    w.db.prepare('INSERT INTO run_decisions (decision_id, chain_id, at, data) VALUES (?, ?, ?, ?)').run('bad', 'run-a', 15, 'not json');
    const page = w.store.forChains(['run-a', 'run-b', 'run-none', 'run-a']);
    expect([...page.keys()].sort()).toEqual(['run-a', 'run-b']);
    expect(page.get('run-a')!.map((decision) => decision.decision_id)).toEqual(['a1']);
    expect(page.get('run-b')!.map((decision) => decision.decision_id)).toEqual(['b1', 'b2']);
    expect(w.store.forChains([]).size).toBe(0);
  });

  it('dishes.history hands each run its decisions; a run with none carries no field, and a failed read leaves the history', async () => {
    const w = world();
    const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
    const entry = (run_id: string, started_at: number): AuditEntry => ({
      run_id, recipe_id: 'pay-bills', recipe_hash: 'h', started_at, finished_at: started_at + 10, duration_ms: 10,
      commit_status: 'succeeded', config_snapshot: {}, errors: [], trigger_url: null, trigger_source: 'schedule',
      instance_id: null, dish_id: 'dsh_pay',
    });
    await auditLog.append(entry('run-asked', 1_000));
    await auditLog.append(entry('run-plain', 2_000));
    w.store.record({ chain_id: 'run-asked', by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    w.store.record({ chain_id: 'run-asked', by: 'owner', verdict: 'let_through', via: 'ui' });
    const deps = { store: createDishStore(w.db), auditLog, runDecisions: w.store };
    const { runs } = await dishHistory(deps, { dish_id: 'dsh_pay' });
    expect(runs.map((run) => run.run_id)).toEqual(['run-plain', 'run-asked']);
    expect(runs[0]).not.toHaveProperty('decisions');
    expect(runs[1]!.decisions!.map((decision) => [decision.by, decision.verdict])).toEqual([
      ['colleague', 'let_through'], ['owner', 'let_through']]);
    const broken = { ...deps, runDecisions: { forChains: () => { throw new Error('disk I/O error'); } } };
    const kept = await dishHistory(broken, { dish_id: 'dsh_pay' });
    expect(kept.runs.map((run) => run.run_id)).toEqual(['run-plain', 'run-asked']);
    expect(kept.runs.some((run) => run.decisions !== undefined)).toBe(false);
  });
});

describe('D-410 ruling 22, step 3c — Automation\'s Done: each chain that finished, by when it finished', () => {
  const DAY = 24 * HOUR;
  const doneWorld = () => {
    const w = world();
    const anchors = new Map<string, AuditEntry>();
    const anchor = (run_id: string, finished_at: number, commit_status: string, dish_id?: string): void => {
      anchors.set(run_id, { run_id, recipe_id: 'pay-bills', recipe_hash: 'h', started_at: finished_at - 10, finished_at,
        duration_ms: 10, commit_status, config_snapshot: {}, errors: [], trigger_url: null, trigger_source: 'schedule',
        instance_id: null, ...(dish_id !== undefined ? { dish_id } : {}) } as AuditEntry);
    };
    const auditLog = { get: async (run_id: string) => anchors.get(run_id) ?? null };
    const page = (before = w.clock.now) => listDoneChains({ runDecisions: w.store, auditLog }, { before });
    return { ...w, anchor, page, anchors };
  };

  it('a call keeps the conversation it came from: the app\'s chat by its session, a messenger by its vendor', () => {
    const w = world();
    expect(decisionConversationOf({ channel: 'chat', chat_session_id: 's1' } as ExecutionSource)).toEqual({ channel: 'chat', session_id: 's1' });
    expect(decisionConversationOf({ channel: 'messenger', vendor: 'telegram', from: 'x' } as ExecutionSource))
      .toEqual({ channel: 'messenger', vendor: 'telegram' });
    expect(decisionConversationOf({ channel: 'mcp' } as ExecutionSource)).toEqual({ channel: 'mcp' });
    expect(decisionConversationOf(undefined)).toBeUndefined();
    w.store.observe(call({ chain_id: 'hold-1', owner_checks: { ran: [{ check_id: 'finance', passed: true, evidence_id: 'e' }] } }),
      { conversation: { channel: 'chat', session_id: 's1' } });
    expect(w.store.forChain('hold-1')).toEqual([expect.objectContaining({ conversation: { channel: 'chat', session_id: 's1' } })]);
  });

  it('a run is in by its end once it finished; one still held is not; a call by its last decision, unless a colleague\'s yes is it', async () => {
    const w = doneWorld();
    const now = w.clock.now;
    // A run the boss let through and the owner approved, finished an hour ago, a day's dish.
    w.store.record({ chain_id: 'run-done', at: now - 3 * HOUR, by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    w.store.record({ chain_id: 'run-done', at: now - 2 * HOUR, by: 'owner', verdict: 'let_through' });
    w.anchor('run-done', now - HOUR, 'succeeded', 'dsh_pay');
    // A run held for the owner after the boss's yes: not done.
    w.store.record({ chain_id: 'run-held', at: now - HOUR, by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    w.anchor('run-held', now - 50 * 60_000, 'awaiting_approval');
    // A run a check refused, and one that failed after the owner's yes.
    w.store.record({ chain_id: 'run-refused', at: now - 5 * HOUR, by: 'check', verdict: 'refused', check: { check_id: 'finance' } });
    w.anchor('run-refused', now - 5 * HOUR, 'failed');
    w.store.record({ chain_id: 'run-failed', at: now - 6 * HOUR, by: 'owner', verdict: 'let_through' });
    w.anchor('run-failed', now - 6 * HOUR + 5, 'failed');
    // A chat call that ran on the boss's yes; one still waiting for the owner after it.
    w.store.record({ chain_id: 'call-ran', at: now - 4 * HOUR, by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    w.store.record({ chain_id: 'call-ran', at: now - 4 * HOUR + 1, by: 'check', verdict: 'let_through',
      check: { check_id: 'boss', name: 'The boss\'s yes', kind: 'person' }, conversation: { channel: 'chat', session_id: 's1' } });
    w.store.record({ chain_id: 'call-waiting', at: now - 30 * 60_000, by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    const page = await w.page();
    expect(page).toMatchObject({ from: now - DONE_PAGE_SPAN_MS, before: now, total: 4, older: false });
    expect(page.chains.map((chain) => [chain.chain_id, chain.outcome, chain.finished_at])).toEqual([
      ['run-done', 'done', now - HOUR],
      ['call-ran', 'done', now - 4 * HOUR + 1],
      ['run-refused', 'refused', now - 5 * HOUR],
      ['run-failed', 'failed', now - 6 * HOUR + 5],
    ]);
    expect(page.chains[0]).toMatchObject({ run: { recipe_id: 'pay-bills', dish_id: 'dsh_pay', commit_status: 'succeeded' } });
    expect(page.chains[0]!.decisions.map((decision) => decision.by)).toEqual(['colleague', 'owner']);
    expect(page.chains[1]).toMatchObject({ conversation: { channel: 'chat', session_id: 's1' } });
    expect(page.chains[1]).not.toHaveProperty('run');
  });

  it('seven days a page, by when each finished; the next page is the seven before; a page says how many it left out', async () => {
    const w = doneWorld();
    const now = w.clock.now;
    const from = now - DONE_PAGE_SPAN_MS;
    // Decided just before the page, finished inside it: this page's.
    w.store.record({ chain_id: 'run-late', at: from - HOUR, by: 'owner', verdict: 'let_through' });
    w.anchor('run-late', from + HOUR, 'succeeded');
    // Decided inside the page, finished after it: the next newer page's, not this one's.
    w.store.record({ chain_id: 'run-after', at: now - HOUR, by: 'owner', verdict: 'let_through' });
    w.anchor('run-after', now + HOUR, 'succeeded');
    // Finished last week: the next page; a call that finished an hour before the page, too.
    w.store.record({ chain_id: 'call-old', at: from - 2 * DAY, by: 'owner', verdict: 'refused' });
    w.store.record({ chain_id: 'call-margin', at: from - HOUR, by: 'owner', verdict: 'let_through' });
    // A call decided inside the page and again after it: it finished after it, so it is the newer page's.
    w.store.record({ chain_id: 'call-spans', at: now - 3 * HOUR, by: 'colleague', verdict: 'let_through',
      colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } });
    w.store.record({ chain_id: 'call-spans', at: now + HOUR - 1, by: 'owner', verdict: 'let_through' });
    const first = await w.page();
    expect(first.chains.map((chain) => chain.chain_id)).toEqual(['run-late']);
    expect(first.older).toBe(true);
    const second = await w.page(first.from);
    expect(second).toMatchObject({ from: from - DONE_PAGE_SPAN_MS, before: from, older: false });
    expect(second.chains.map((chain) => [chain.chain_id, chain.outcome])).toEqual([['call-margin', 'done'], ['call-old', 'refused']]);
    // Two hours later, the page holds the run that finished after the first one, and run-late has left it.
    expect((await w.page(now + 2 * HOUR)).chains.map((chain) => chain.chain_id)).toEqual(['run-after', 'call-spans']);
    // A busy week: the newest DONE_PAGE_LIMIT, and how many there were.
    for (let i = 0; i <= DONE_PAGE_LIMIT; i++) {
      w.store.record({ chain_id: `call-${String(i).padStart(4, '0')}`, at: now - DAY + i, by: 'lift', verdict: 'let_through',
        lift: { as: 'known', on: 'evidence' } });
    }
    const busy = await w.page();
    expect(busy.total).toBe(DONE_PAGE_LIMIT + 2);
    expect(busy.chains).toHaveLength(DONE_PAGE_LIMIT);
    expect(busy.chains[0]!.chain_id).toBe(`call-${String(DONE_PAGE_LIMIT).padStart(4, '0')}`);
  });

  it('a run whose anchor cannot be read now is left for the next look', async () => {
    const w = world();
    w.store.record({ chain_id: 'run-x', at: w.clock.now - HOUR, by: 'owner', verdict: 'let_through' });
    const page = await listDoneChains({ runDecisions: w.store,
      auditLog: { get: async () => { throw new Error('database is locked'); } } }, { before: w.clock.now });
    expect(page.chains).toEqual([]);
  });

  it('execution.done.list: now when no time is given, a time otherwise; nothing kept is an empty page', async () => {
    const w = world();
    w.store.record({ chain_id: 'call-1', at: w.clock.now - HOUR, by: 'owner', verdict: 'refused' });
    const client = { instance_id: 'inst_1', client_kind: 'webclient', registered: true } as unknown as WsClient;
    const handlers = (extra: Record<string, unknown>) => makeExecutionFeedHandlers({ db: w.db, auditLog: {} as never,
      now: () => w.clock.now, ...extra } as never)!.handlers as Record<string, (a: unknown, c: WsClient) => Promise<unknown>>;
    const list = (extra: Record<string, unknown>, args: unknown) => handlers(extra)['execution.done.list']!(args, client);
    const auditLog = { get: async () => null };
    expect(await list({ runDecisions: w.store, auditLog }, {})).toMatchObject({ before: w.clock.now, total: 1,
      chains: [{ chain_id: 'call-1', outcome: 'refused' }] });
    expect(await list({ runDecisions: w.store, auditLog }, { before: w.clock.now - 2 * HOUR })).toMatchObject({ total: 0 });
    expect(await list({}, {})).toEqual({ chains: [], from: w.clock.now - DONE_PAGE_SPAN_MS, before: w.clock.now,
      total: 0, older: false });
    await expect(list({ runDecisions: w.store }, { before: 'yesterday' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
