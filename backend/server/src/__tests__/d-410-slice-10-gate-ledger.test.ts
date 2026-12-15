/** D-410 slice 10 — what the gate did with each AI automation's calls, for its digest (§8, §17.1): the calls Recued's
 *  checks refused, by cause (a record check's, or its reach's), and those that ran on the owner's word, by op; kept
 *  only for an AI automation's calls, by its dish; and the durable audit emitter, which tells it, beside the
 *  owner's-word ledger, each call's whole row. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExecutionSource, GatewayCallAudit } from '@recued/contracts';

import { createGatewayAuditEmitter } from '../server-executor.js';
import { createAutomationGateLedgerStore, gateCallLedgers } from '../storage/automation-gate-ledger-store.js';
import { createOwnerWordLedgerStore } from '../storage/owner-word-ledger-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const DAY = 24 * 60 * 60 * 1000;
const PAYOUT = 'acme.acme-payouts.payout.create';

const source = (automation_id: string): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'recued-core/reply-desk',
  ai_automation: { automation_id, case_id: 'case_1', incident_rank: 'routine', grid: { preset: 'balanced' } },
} as unknown as ExecutionSource);
const OWNER_WORD = { opened: true as const, as: 'known' as const, on: 'owner_word' as const, because: 'a payee paid before' };
/** A call of the front desk's that ran on the owner's word, unless `over` says otherwise. */
const call = (over: Partial<GatewayCallAudit> = {}): GatewayCallAudit => ({
  outcome: 'success', ingredient_id: 'acme-payouts', operation_id: PAYOUT, connection_name: 'acme',
  execution_source: source('dsh_desk'), lift: OWNER_WORD, ...over,
}) as GatewayCallAudit;
const refusal = (cause: string) => ({
  cause, term: 'pay_out', record: { kind: 'bill', id: 'b_1', read_op: 'acme.acme-payouts.bill.read' },
  words: 'The payee is not the bill\'s.', fix: 'Correct the bill\'s payee.',
}) as unknown as GatewayCallAudit['refusal'];

const setup = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 100 * DAY };
  return { db, clock, ledger: createAutomationGateLedgerStore(db, { now: () => clock.now }) };
};

describe('D-410 slice 10 — the gate ledger of each AI automation\'s calls (§8)', () => {
  it('keeps its calls Recued\'s checks refused, by cause, and those that ran on the owner\'s word, by op', () => {
    const { clock, ledger } = setup();
    ledger.observe(call());
    clock.now += 1000;
    ledger.observe(call());
    ledger.observe(call({ operation_id: 'acme.acme-payouts.refund.create' }));
    ledger.observe(call({ outcome: 'failed', failure_mode: 'term_refused', lift: undefined, refusal: refusal('not_its_counterparty') }));
    ledger.observe(call({ outcome: 'failed', failure_mode: 'term_refused', lift: undefined, refusal: refusal('not_its_counterparty') }));
    ledger.observe(call({ outcome: 'failed', failure_mode: 'term_refused', lift: undefined, refusal: refusal('owner_check') }));
    ledger.observe(call({ outcome: 'failed', failure_mode: 'outside_reach', lift: undefined, reach_refusal: 'not_in_reach' }));
    expect(ledger.counts('dsh_desk', 0, clock.now)).toEqual({
      refused: { not_its_counterparty: 2, owner_check: 1, not_in_reach: 1 },
      // Most first.
      owner_word: [
        { ingredient_id: 'acme-payouts', operation_id: PAYOUT, count: 2 },
        { ingredient_id: 'acme-payouts', operation_id: 'acme.acme-payouts.refund.create', count: 1 },
      ],
    });
  });

  it('keeps nothing else: another caller\'s, a call on evidence or not opened, a failure that is no refusal, a cause it does not know', () => {
    const { db, clock, ledger } = setup();
    // The owner's chat's call on their word: the owner's-word ledger's, not an automation's.
    ledger.observe(call({ execution_source: { channel: 'chat', actor: 'owner', chat_session_id: 's1' } as unknown as ExecutionSource }));
    ledger.observe(call({ execution_source: undefined }));
    ledger.observe(call({ lift: { opened: true, as: 'known', on: 'evidence', because: 'proven' } }));
    // A lift that did not open ran nothing on the owner's word, whatever else its row says.
    ledger.observe(call({ lift: { opened: false, on: 'owner_word', because: 'no payee paid before' } as never }));
    ledger.observe(call({ lift: undefined }));
    // A call on the owner's word that failed at the vendor did not run.
    ledger.observe(call({ outcome: 'failed', failure_mode: 'vendor_error' }));
    // A refusal's cause on a call that went is no refusal.
    ledger.observe(call({ lift: undefined, refusal: refusal('not_its_counterparty') }));
    ledger.observe(call({ outcome: 'failed', lift: undefined, refusal: refusal('not_a_cause') }));
    ledger.observe(call({ outcome: 'failed', lift: undefined, reach_refusal: 'not_a_cause' as never }));
    expect(ledger.counts('dsh_desk', 0, clock.now)).toEqual({ refused: {}, owner_word: [] });
    // Nothing is stored for any of them.
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_automation_gate_calls').get()).toEqual({ n: 0 });
  });

  it('counts only the causes it knows: a row another version wrote with one it does not is not counted', () => {
    const { db, clock, ledger } = setup();
    db.prepare('INSERT INTO ai_automation_gate_calls (automation_id, cause, at) VALUES (?, ?, ?)').run('dsh_desk', 'a_new_cause', clock.now);
    ledger.observe(call({ outcome: 'failed', lift: undefined, refusal: refusal('not_free') }));
    expect(ledger.counts('dsh_desk', 0, clock.now).refused).toEqual({ not_free: 1 });
  });

  it('counts each automation apart, after `from`, up to and with `to`', () => {
    const { clock, ledger } = setup();
    ledger.observe(call({ outcome: 'failed', lift: undefined, refusal: refusal('already_done') }));
    const first = clock.now;
    clock.now += 1000;
    ledger.observe(call({ outcome: 'failed', lift: undefined, refusal: refusal('already_done') }));
    ledger.observe(call({ execution_source: source('dsh_sales') }));
    const second = clock.now;
    expect(ledger.counts('dsh_desk', first, second).refused).toEqual({ already_done: 1 });
    expect(ledger.counts('dsh_desk', first - 1, second - 1).refused).toEqual({ already_done: 1 });
    expect(ledger.counts('dsh_desk', first - 1, second).refused).toEqual({ already_done: 2 });
    expect(ledger.counts('dsh_desk', first - 1, second).owner_word).toEqual([]);
    expect(ledger.counts('dsh_sales', 0, second)).toEqual({ refused: {}, owner_word: [{ ingredient_id: 'acme-payouts', operation_id: PAYOUT, count: 1 }] });
  });

  it('forgets one automation with it, and keeps 35 days', () => {
    const { clock, ledger } = setup();
    ledger.observe(call());
    ledger.observe(call({ execution_source: source('dsh_sales') }));
    ledger.forget('dsh_desk');
    expect(ledger.counts('dsh_desk', 0, clock.now).owner_word).toEqual([]);
    expect(ledger.counts('dsh_sales', 0, clock.now).owner_word).toHaveLength(1);
    // The next call an hour and 35 days on prunes what is older than 35 days.
    clock.now += 35 * DAY + 60 * 60 * 1000;
    ledger.observe(call({ execution_source: source('dsh_sales'), operation_id: 'acme.acme-payouts.refund.create' }));
    expect(ledger.counts('dsh_sales', 0, clock.now).owner_word)
      .toEqual([{ ingredient_id: 'acme-payouts', operation_id: 'acme.acme-payouts.refund.create', count: 1 }]);
  });

  it('alerts above the busiest rolling hour, once until an hour of silence, including across restart', () => {
    const { db, clock, ledger } = setup();
    const hour = DAY / 24;
    const alerts: unknown[] = [];
    const listen = (id: string, alert: unknown) => { alerts.push([id, alert]); };
    const stop = ledger.onRefusalAlert(listen);
    const denied = call({ outcome: 'failed', refusal: refusal('not_the_cases') });
    // A peak crossing an hour boundary counts as three, not two.
    clock.now -= 1;
    ledger.observe(denied);
    ledger.observe(denied);
    clock.now += 2;
    ledger.observe(denied);
    expect(alerts).toEqual([['dsh_desk', { count: 3, previous_peak: 0, at: clock.now }]]);
    clock.now += 50 * 60_000;
    ledger.observe(denied);
    stop();
    const restarted = createAutomationGateLedgerStore(db, { now: () => clock.now });
    restarted.onRefusalAlert(listen);
    clock.now += 50 * 60_000;
    for (let n = 0; n < 4; n++) restarted.observe(denied);
    expect(alerts).toHaveLength(1);
    clock.now += 2 * hour;
    for (let n = 0; n < 5; n++) restarted.observe(denied);
    // Four at once plus the preceding one in their hour. Matching the high is not enough.
    expect(alerts).toHaveLength(1);
    restarted.observe(denied);
    expect(alerts[1]).toEqual(['dsh_desk', { count: 6, previous_peak: 5, at: clock.now }]);
    expect(restarted.recentAlert('dsh_desk')).toMatchObject({ count: 6 });
    restarted.forget('dsh_desk');
    expect(restarted.recentAlert('dsh_desk')).toBeUndefined();
    for (let n = 0; n < 3; n++) restarted.observe(denied);
    expect(alerts[2]).toEqual(['dsh_desk', { count: 3, previous_peak: 0, at: clock.now }]);
  });

  it('ignores other causes, other automations and history older than 30 days', () => {
    const { ledger, clock } = setup();
    const denied = call({ outcome: 'failed', refusal: refusal('not_the_cases') });
    for (let n = 0; n < 7; n++) ledger.observe(denied);
    clock.now += 32 * DAY;
    const alerts: string[] = [];
    ledger.onRefusalAlert(id => { alerts.push(id); });
    for (let n = 0; n < 2; n++) {
      ledger.observe(denied);
      ledger.observe({ ...denied, execution_source: source('dsh_shop') });
      ledger.observe(call({ outcome: 'failed', refusal: refusal('not_its_counterparty') }));
    }
    expect(alerts).toEqual([]);
    ledger.observe(denied);
    expect(alerts).toEqual(['dsh_desk']);
    expect(ledger.counts('dsh_desk', clock.now - DAY, clock.now).refused).toEqual({ not_the_cases: 3, not_its_counterparty: 2 });
  });

  it('never throws into a dispatch', () => {
    const { db, ledger } = setup();
    db.close();
    dbs.length = 0;
    expect(() => ledger.observe(call())).not.toThrow();
  });

  it('the durable audit emitter tells it and the owner\'s-word ledger each call\'s whole row; one that throws keeps neither from it', async () => {
    const { db, clock, ledger } = setup();
    const ownerWord = createOwnerWordLedgerStore(db, { now: () => clock.now });
    const emit = createGatewayAuditEmitter({ logActivity: async () => undefined } as never, () => 1,
      gateCallLedgers({ observe: () => { throw new Error('broken'); } }, ownerWord, ledger));
    emit(call());
    emit(call({ outcome: 'failed', failure_mode: 'term_refused', lift: undefined, refusal: refusal('more_than_due') }));
    await Promise.resolve();
    expect(ledger.counts('dsh_desk', 0, clock.now)).toEqual({
      refused: { more_than_due: 1 }, owner_word: [{ ingredient_id: 'acme-payouts', operation_id: PAYOUT, count: 1 }],
    });
    expect(ownerWord.counts('acme-payouts', 0)).toEqual([{ operation_id: PAYOUT, count: 1, last_at: clock.now }]);
  });
});
