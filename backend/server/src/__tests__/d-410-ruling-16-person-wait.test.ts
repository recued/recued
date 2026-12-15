/** D-410 ruling 16, part 5c-3 — A RUN WAITING FOR A COLLEAGUE'S YES, AS THE OWNER SEES IT AND STOPS IT (§3.8).
 *
 *  Approvals lists each hold still waiting in time, oldest first, with Cancel and no Approve: the owner never answers in
 *  the colleague's place. Cancel withdraws the ask and continues its run, so the gate refuses the action; a late reply
 *  then answers nothing, and a continuation that could not start is the sweep's. A test ask is never a wait. The run's
 *  page names the colleague its hold waits for, never a peer server's question, which holds the same way. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Checkpoint, Commit, OwnerCheckPersonHold } from '@recued/contracts';
import {
  buildAuditEntry, createAuditLogStore, createCheckpointStore, createCommitStore, createInMemoryCollection, type AuditEntry,
} from '@recued/storage';

import { handleExecutionGet } from '../execution-feed-handler.js';
import { ensureMemorySchema } from '../memory-schema.js';
import { createOwnerCheckPersonAnswers } from '../owner-check-person-answers.js';
import { makeOwnerCheckRpcHandlers } from '../owner-check-rpc.js';
import { createOwnerCheckPersonAskStore, personWaitOf } from '../storage/owner-check-person-store.js';
import type { WsClient } from '../ws-server.js';

const HOUR = 3_600_000;
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const HOLD: OwnerCheckPersonHold = {
  ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay', connection_name: 'acct', check_id: 'boss',
  name: 'The boss\'s yes', from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 24,
  action: 'run_1|pay|acme/payouts|pay|h1', counterparty: ['ana@payee.test'],
  details: [{ label: 'What', value: 'Pay out: acme/payouts.pay, in Payouts' }, { label: 'Amount', value: '125.00 USD' }],
};
const KEY = { ingredient_id: HOLD.ingredient_id, operation_id: HOLD.operation_id, connection_name: HOLD.connection_name,
  check_id: HOLD.check_id, action: HOLD.action };
const held = (run_id = 'run_1', action = HOLD.action) => ({ ...HOLD, action, run_id, gated_step_id: 'pay', checkpoint_id: `cp_${run_id}` });
const owner = { instance_id: 'inst_1', client_kind: 'webclient' } as unknown as WsClient;

const world = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 1_000 * HOUR };
  const store = createOwnerCheckPersonAskStore(db, { now: () => clock.now });
  const continued: string[] = [];
  const failNext = { left: 0 };
  const answers = createOwnerCheckPersonAnswers({ store, now: () => clock.now,
    continueHold: async (ask) => {
      if (failNext.left > 0) { failNext.left -= 1; throw new Error('the run could not start yet'); }
      continued.push(ask.ask_id);
      return { kind: 'resumed' } as never;
    } });
  return { db, clock, store, answers, continued, failNext };
};

describe('D-410 ruling 16, part 5c-3 — the waits', () => {
  it('lists each hold still waiting in time, oldest first: never a test ask, an answered, a lapsed or a stopped one', async () => {
    const w = world();
    const first = w.store.hold(held('run_1'));
    w.clock.now += 1_000;
    const second = w.store.hold(held('run_2', 'run_2|pay|acme/payouts|pay|h2'));
    const answered = w.store.hold(held('run_3', 'run_3|pay|acme/payouts|pay|h3'));
    w.store.answer({ ask_id: answered.ask_id, by: 'boss@acme.test', answer: 'yes' });
    const stopped = w.store.hold(held('run_4', 'run_4|pay|acme/payouts|pay|h4'));
    await w.answers.cancel(stopped.ask_id);
    w.store.startTest({ ingredient_id: HOLD.ingredient_id, operation_id: HOLD.operation_id, connection_name: '',
      check_id: HOLD.check_id, name: HOLD.name, from: ['boss@acme.test'], within_hours: 24, details: [], definition_hash: 'd' });
    expect(w.store.waiting().map((ask) => ask.ask_id)).toEqual([first.ask_id, second.ask_id]);
    expect(w.store.waitingFor('run_2')?.ask_id).toBe(second.ask_id);
    expect(w.store.waitingFor('run_3')).toBeUndefined();
    // Past its time, before the sweep expires it: it waits no more.
    w.clock.now = first.expires_at;
    expect(w.store.waiting().map((ask) => ask.ask_id)).toEqual([second.ask_id]);
    expect(w.store.waitingFor('run_1')).toBeUndefined();
  });

  it('cancel withdraws the ask and continues its run once, so the gate refuses the action; a late reply answers nothing', async () => {
    const w = world();
    const ask = w.store.hold(held());
    expect(await w.answers.cancel(ask.ask_id)).toEqual({ cancelled: true, continued: { kind: 'resumed' } });
    expect(w.continued).toEqual([ask.ask_id]);
    expect(w.store.get(ask.ask_id)?.state).toBe('withdrawn');
    // What the gate reads when the run comes back to the step: refused, never answered in the colleague's place.
    expect(w.store.answerFor(KEY)).toEqual({ state: 'withdrawn', ask_id: ask.ask_id });
    expect(w.store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'yes' }).kind).toBe('closed');
    expect(await w.answers.cancel(ask.ask_id)).toEqual({ cancelled: false });
    expect(w.store.toContinue(Number.MAX_SAFE_INTEGER)).toEqual([]);
    // Its continuation claimed once, as any closed ask's.
    expect(w.store.claimContinuation(ask.ask_id, ask.checkpoint_id)).toBe('already_claimed');
  });

  it('a continuation that could not start is the sweep\'s, which continues it once', async () => {
    const w = world();
    const ask = w.store.hold(held());
    w.failNext.left = 1;
    expect(await w.answers.cancel(ask.ask_id)).toEqual({ cancelled: true, deferred: 'the run could not start yet' });
    expect(w.store.claimContinuation(ask.ask_id, ask.checkpoint_id)).toBe('claimed');
    const fresh = world();
    const other = fresh.store.hold(held());
    fresh.failNext.left = 1;
    await fresh.answers.cancel(other.ask_id);
    fresh.clock.now += 61_000;
    expect((await fresh.answers.sweep()).continued).toBe(1);
    expect(fresh.continued).toEqual([other.ask_id]);
  });

  it('a test ask, or one answered already, cannot be withdrawn', async () => {
    const w = world();
    const [test] = w.store.startTest({ ingredient_id: HOLD.ingredient_id, operation_id: HOLD.operation_id, connection_name: '',
      check_id: HOLD.check_id, name: HOLD.name, from: ['boss@acme.test'], within_hours: 24, details: [], definition_hash: 'd' });
    expect(await w.answers.cancel(test!.ask_id)).toEqual({ cancelled: false });
    expect(w.store.get(test!.ask_id)?.state).toBe('pending');
    const ask = w.store.hold(held());
    w.store.answer({ ask_id: ask.ask_id, by: 'cfo@acme.test', answer: 'no' });
    expect(await w.answers.cancel(ask.ask_id)).toEqual({ cancelled: false });
    expect(w.store.get(ask.ask_id)?.state).toBe('no');
    expect(w.continued).toEqual([]);
  });
});

describe('D-410 ruling 16, part 5c-3 — the owner\'s calls', () => {
  const rpc = (w: ReturnType<typeof world>, wired = true) => {
    const logged: Array<{ action: string; target: string; detail: Record<string, unknown> }> = [];
    const slice = makeOwnerCheckRpcHandlers({
      store: { get: () => null, put: () => undefined, delete: () => false, scan: () => [] } as never,
      getManifest: () => null, now: () => w.clock.now,
      auditLog: { logActivity: async (entry: { action: string; target: string; detail?: string }) => {
        logged.push({ action: entry.action, target: entry.target, detail: JSON.parse(entry.detail ?? '{}') as Record<string, unknown> });
      } } as never,
      ...(wired ? { personWaits: { store: w.store, cancel: w.answers.cancel } } : {}),
    })!;
    const call = (method: string, args: Record<string, unknown>) =>
      (slice.handlers as Record<string, (a: unknown, c: WsClient) => Promise<unknown>>)[method]!(args, owner);
    return { call, logged };
  };

  it('lists the waits as Approvals shows them, and cancels one, audited with its run', async () => {
    const w = world();
    const ask = w.store.hold(held());
    w.store.markDeliveryFailed(ask.ask_id, 'the mailbox could not send');
    const { call, logged } = rpc(w);
    expect(await call('collection.operation.listPersonWaits', {})).toEqual({ waits: [{
      ask_id: ask.ask_id, run_id: 'run_1', ingredient_id: HOLD.ingredient_id, operation_id: HOLD.operation_id,
      check_id: 'boss', name: 'The boss\'s yes', from: HOLD.from, details: HOLD.details, asked_at: ask.asked_at,
      expires_at: ask.expires_at, delivered: [], delivery_error: 'the mailbox could not send',
    }] });
    expect(await call('collection.operation.cancelPersonWait', { ask_id: ask.ask_id })).toEqual({ cancelled: true });
    await new Promise((resolve) => setImmediate(resolve));
    expect(logged).toEqual([{ action: 'owner_check_wait_cancelled', target: HOLD.operation_id, detail: { ask_id: ask.ask_id,
      run_id: 'run_1', ingredient_id: HOLD.ingredient_id, operation_id: HOLD.operation_id, check_id: 'boss' } }]);
    expect(await call('collection.operation.listPersonWaits', {})).toEqual({ waits: [] });
    // Again: it no longer waits, and nothing more is audited.
    expect(await call('collection.operation.cancelPersonWait', { ask_id: ask.ask_id })).toEqual({ cancelled: false });
    await new Promise((resolve) => setImmediate(resolve));
    expect(logged).toHaveLength(1);
  });

  it('refuses a cancel with no ask, and one where waits are not wired; lists none there', async () => {
    const w = world();
    const wired = rpc(w);
    await expect(wired.call('collection.operation.cancelPersonWait', {})).rejects.toMatchObject({ code: 'bad_request' });
    const bare = rpc(w, false);
    expect(await bare.call('collection.operation.listPersonWaits', {})).toEqual({ waits: [] });
    await expect(bare.call('collection.operation.cancelPersonWait', { ask_id: 'ask-person-1' }))
      .rejects.toMatchObject({ code: 'not_configured' });
  });
});

describe('D-410 ruling 16, part 5c-3 — the run\'s page names the colleague it waits for', () => {
  const feed = async (status: AuditEntry['commit_status'], hold: boolean) => {
    const w = world();
    w.db.exec('CREATE TABLE IF NOT EXISTS audit_entries (key TEXT PRIMARY KEY, data TEXT NOT NULL);');
    ensureMemorySchema(w.db);
    const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection());
    await auditLog.append(buildAuditEntry({ run_id: 'run_1', recipe_id: 'pay-the-bill', recipe_hash: 'h', now: 1_000,
      duration_ms: 1, commit_status: status, config_snapshot: {}, errors: [], trigger_url: null, trigger_source: 'manual',
      instance_id: 'srv', ...(status === 'awaiting_peer' ? { checkpoint_id: 'cp_run_1' } : {}) }));
    const ask = hold ? w.store.hold(held()) : undefined;
    const run = (await handleExecutionGet({ db: w.db, auditLog, serverInstanceId: 'srv', personWaits: w.store,
      checkpointStore: createCheckpointStore(createInMemoryCollection<Checkpoint>()),
      commitStore: createCommitStore(createInMemoryCollection<Commit>()) }, { run_id: 'run_1' })).run;
    return { run, ask };
  };

  it('a held run waiting for a colleague says whom, and nothing else does', async () => {
    const waiting = await feed('awaiting_peer', true);
    expect(waiting.run.waiting_for).toEqual(personWaitOf(waiting.ask!));
    // A peer server's question holds the same way, and has no colleague to name.
    expect((await feed('awaiting_peer', false)).run.waiting_for).toBeUndefined();
    // A run that no longer holds names nobody, even while an ask of its is left.
    expect((await feed('succeeded', true)).run.waiting_for).toBeUndefined();
  });
});

describe('D-410 ruling 16, part 5c-3 — the gate\'s refusal reads its words', () => {
  it('says the owner stopped waiting, and how to ask again', async () => {
    const { ownerCheckPersonWithdrawnVerdict } = await import('@recued/contracts');
    expect(ownerCheckPersonWithdrawnVerdict({ name: 'The boss\'s yes' })).toEqual({ passed: false, why: 'withdrawn',
      says: '"The boss\'s yes" was not given: you stopped waiting for it, so this action did not run.',
      fix: 'Run it again to ask again.' });
    void vi;
  });
});
