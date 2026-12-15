/** D-410 ruling 23, step 23a — every knot's exit, and why (spec §20.3).
 *
 *  Every way a knot ends gives one exit with its reason: the run-outcome event carries it beside `completed` /
 *  `failed`, and a chain something of the owner's decided or held keeps it, so Done reads how a held call ended
 *  instead of guessing from its last decision, and a held run whose approval expired is in Done. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { DONE_PAGE_SPAN_MS, RUN_DECISION_KEEP_MS, type RunDecision } from '@recued/contracts';
import type { WarehouseEvent } from '@recued/warehouse-events';

import { listDoneChains } from '../done-chains.js';
import { endHeldCall, endHeldRun, endRun, exitReasonOf } from '../knot-exits.js';
import { createRunDecisionStore } from '../storage/run-decision-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const HOUR = 3_600_000;

const world = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 1_000 * HOUR };
  const events: WarehouseEvent[] = [];
  return { db, clock, events, bus: { emit: (event: WarehouseEvent) => { events.push(event); } },
    store: createRunDecisionStore(db, { now: () => clock.now }) };
};

let n = 0;
const decision = (over: Partial<RunDecision> & Pick<RunDecision, 'by' | 'verdict'>): RunDecision =>
  ({ decision_id: `d${++n}`, chain_id: 'run-1', at: n, step_id: 'pay', ...over });
const BOSS = 'The boss\'s yes';
const colleague = (answer: 'yes' | 'no' | 'expired' | 'withdrawn') => decision({ by: 'colleague',
  verdict: answer === 'yes' ? 'let_through' : 'refused', colleague: { name: BOSS, answer } });
const bossCheck = () => decision({ by: 'check', verdict: 'refused', check: { check_id: 'boss', name: BOSS, kind: 'person' } });

describe('D-410 ruling 23, step 23a — why a knot ended', () => {
  it('ran: done, whatever was refused on the way; refused: by whose decision', () => {
    expect(exitReasonOf({ ran: true, decisions: [decision({ by: 'owner', verdict: 'refused' })] })).toBe('done');
    expect(exitReasonOf({ ran: false, decisions: [decision({ by: 'owner', verdict: 'refused' })] })).toBe('refused_by_owner');
    expect(exitReasonOf({ ran: false, decisions: [decision({ by: 'check', verdict: 'refused', check: { check_id: 'finance' } })] }))
      .toBe('refused_by_check');
    expect(exitReasonOf({ ran: false, decisions: [colleague('no')] })).toBe('refused_by_colleague');
    expect(exitReasonOf({ ran: false, decisions: [colleague('expired')] })).toBe('nobody_answered');
    // The owner stopping a colleague's wait is the owner's refusal.
    expect(exitReasonOf({ ran: false, decisions: [colleague('withdrawn')] })).toBe('refused_by_owner');
  });

  it('a colleague\'s check that refused it is said by their own answer; nothing refused is nobody answering, or a failure', () => {
    expect(exitReasonOf({ ran: false, decisions: [colleague('no'), bossCheck()] })).toBe('refused_by_colleague');
    expect(exitReasonOf({ ran: false, decisions: [colleague('expired'), bossCheck()] })).toBe('nobody_answered');
    expect(exitReasonOf({ ran: false, decisions: [colleague('withdrawn'), bossCheck()] })).toBe('refused_by_owner');
    // Another colleague's answer is not this check's.
    expect(exitReasonOf({ ran: false, decisions: [decision({ by: 'colleague', verdict: 'refused',
      colleague: { name: 'The CFO\'s yes', answer: 'expired' } }), bossCheck()] })).toBe('refused_by_colleague');
    expect(exitReasonOf({ ran: false, decisions: [colleague('yes')], expired: true })).toBe('nobody_answered');
    expect(exitReasonOf({ ran: false, decisions: [colleague('yes')] })).toBe('failed');
    expect(exitReasonOf({ ran: false, decisions: [] })).toBe('failed');
  });

  it('the refusal at the step that failed the run, over a later one elsewhere', () => {
    const decisions = [decision({ by: 'check', verdict: 'refused', step_id: 'pay', check: { check_id: 'finance' } }),
      decision({ by: 'owner', verdict: 'refused', step_id: 'email' })];
    expect(exitReasonOf({ ran: false, decisions, failedStepId: 'pay' })).toBe('refused_by_check');
    expect(exitReasonOf({ ran: false, decisions, failedStepId: null })).toBe('refused_by_owner');
    expect(exitReasonOf({ ran: false, decisions, failedStepId: 'other' })).toBe('refused_by_owner');
  });
});

describe('D-410 ruling 23, step 23a — each knot keeps one exit', () => {
  it('kept once, by the clock its decisions are kept by; read by chain, by when, and counted as older ones', () => {
    const w = world();
    w.store.recordExit({ chain_id: 'run-1', kind: 'run', reason: 'refused_by_owner', recipe_id: 'pay-bills' });
    w.clock.now += HOUR;
    w.store.recordExit({ chain_id: 'run-1', kind: 'run', reason: 'done', recipe_id: 'pay-bills' });
    w.store.recordExit({ chain_id: 'hold-1', kind: 'call', reason: 'nobody_answered', conversation: { channel: 'chat', session_id: 's1' } });
    const exits = w.store.exitsFor(['run-1', 'hold-1', 'none']);
    expect([...exits.keys()].sort()).toEqual(['hold-1', 'run-1']);
    expect(exits.get('run-1')).toEqual({ chain_id: 'run-1', at: 1_000 * HOUR, kind: 'run', reason: 'refused_by_owner',
      recipe_id: 'pay-bills' });
    expect(w.store.exitsEndingIn(1_000 * HOUR + 1, 1_002 * HOUR)).toEqual([{ chain_id: 'hold-1', at: 1_001 * HOUR }]);
    // An exit older than a page is an older page to read, even with no decision kept.
    expect(w.store.keptBefore(1_000 * HOUR + 1)).toBe(true);
    expect(w.store.keptBefore(1_000 * HOUR)).toBe(false);
    // Past the time they are kept, the next write prunes them.
    w.clock.now += RUN_DECISION_KEEP_MS + 2 * HOUR;
    w.store.recordExit({ chain_id: 'run-2', kind: 'run', reason: 'done' });
    expect([...w.store.exitsFor(['run-1', 'hold-1', 'run-2']).keys()]).toEqual(['run-2']);
  });

  it('a held run the owner denied, or whose approval expired: its outcome published, `failed` with why, and its exit', () => {
    const w = world();
    endHeldRun({ runDecisions: w.store, warehouseBus: w.bus }, { run_id: 'run-1', recipe_id: 'pay-bills', dish_id: 'dsh_pay',
      reason: 'refused_by_owner', error: 'The owner denied the run.' });
    expect(w.events).toEqual([expect.objectContaining({ platform: 'run', slug: 'pay-bills', entity_type: 'dsh_pay',
      event_kind: 'failed', record_id: 'run-1', record: expect.objectContaining({ outcome: 'failed', reason: 'refused_by_owner',
        error: 'The owner denied the run.' }) })]);
    expect(w.store.exitsFor(['run-1']).get('run-1')).toMatchObject({ kind: 'run', reason: 'refused_by_owner', dish_id: 'dsh_pay' });
    // No dish (a run from before dishes), or a backfill run: no event, the exit still kept.
    endHeldRun({ runDecisions: w.store, warehouseBus: w.bus }, { run_id: 'run-2', recipe_id: 'pay-bills', reason: 'nobody_answered' });
    endHeldRun({ runDecisions: w.store, warehouseBus: w.bus }, { run_id: 'run-3', recipe_id: 'pay-bills', dish_id: 'dsh_pay',
      reason: 'nobody_answered', run_mode: 'backfill' });
    expect(w.events).toHaveLength(1);
    expect([...w.store.exitsFor(['run-2', 'run-3']).values()].map((exit) => exit.reason)).toEqual(['nobody_answered', 'nobody_answered']);
  });

  it('a run\'s own end keeps an exit only where something of the owner\'s decided it; a held call\'s, always', () => {
    const w = world();
    expect(endRun(w.store, { run_id: 'run-plain', recipe_id: 'tick', dish_id: 'dsh_t', ran: true })).toBe('done');
    w.store.record({ chain_id: 'run-held', by: 'colleague', verdict: 'refused', colleague: { name: BOSS, answer: 'no' } });
    expect(endRun(w.store, { run_id: 'run-held', recipe_id: 'pay-bills', ran: false, failedStepId: 'pay' }))
      .toBe('refused_by_colleague');
    expect([...w.store.exitsFor(['run-plain', 'run-held']).keys()]).toEqual(['run-held']);
    expect(endHeldCall(w.store, { chain_id: 'hold-1', ran: false, reason: 'refused_by_owner',
      execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'u1' } })).toBe('refused_by_owner');
    expect(endHeldCall(w.store, { chain_id: 'hold-2', ran: false, expired: true })).toBe('nobody_answered');
    expect(w.store.exitsFor(['hold-1', 'hold-2'])).toEqual(new Map([
      ['hold-1', { chain_id: 'hold-1', at: w.clock.now, kind: 'call', reason: 'refused_by_owner',
        conversation: { channel: 'chat', session_id: 's1' } }],
      ['hold-2', { chain_id: 'hold-2', at: w.clock.now, kind: 'call', reason: 'nobody_answered' }],
    ]));
    // A store that cannot write leaves the end as it was.
    expect(endHeldCall({ forChain: () => [], recordExit: () => { throw new Error('disk I/O error'); } },
      { chain_id: 'hold-3', ran: true })).toBe('done');
  });
});

describe('D-410 ruling 23, step 23a — Done reads a knot\'s exit', () => {
  it('a held call is dated and named by its exit; a held run that expired with nothing decided is in Done', async () => {
    const w = world();
    const now = w.clock.now;
    // The boss said yes to a chat call; the owner's own approval came an hour later, and the call ran.
    w.store.record({ chain_id: 'hold-1', at: now - 3 * HOUR, by: 'colleague', verdict: 'let_through',
      colleague: { name: BOSS, answer: 'yes', by: 'boss@acme.test' } });
    w.store.recordExit({ chain_id: 'hold-1', at: now - 2 * HOUR, kind: 'call', reason: 'done',
      conversation: { channel: 'chat', session_id: 's1' } });
    // A run held for the owner whose approval expired: an exit, no decision.
    w.store.recordExit({ chain_id: 'run-x', at: now - HOUR, kind: 'run', reason: 'nobody_answered', recipe_id: 'pay-bills' });
    const anchors = new Map([['run-x', { run_id: 'run-x', recipe_id: 'pay-bills', dish_id: 'dsh_pay', started_at: now - 50 * HOUR,
      finished_at: now - HOUR, duration_ms: 49 * HOUR, commit_status: 'failed' }]]);
    const page = await listDoneChains({ runDecisions: w.store, auditLog: { get: async (id: string) => (anchors.get(id) ?? null) as never } },
      { before: now });
    expect(page.chains.map((chain) => [chain.chain_id, chain.outcome, chain.reason, chain.finished_at])).toEqual([
      ['run-x', 'refused', 'nobody_answered', now - HOUR],
      ['hold-1', 'done', 'done', now - 2 * HOUR],
    ]);
    expect(page.chains[1]).toMatchObject({ conversation: { channel: 'chat', session_id: 's1' } });
    // A call with an exit is in the page its exit is in, whatever its last decision.
    expect((await listDoneChains({ runDecisions: w.store }, { before: now - 2 * HOUR })).chains.map((chain) => chain.chain_id))
      .toEqual([]);
    expect(DONE_PAGE_SPAN_MS).toBeGreaterThan(3 * HOUR);
  });
});
