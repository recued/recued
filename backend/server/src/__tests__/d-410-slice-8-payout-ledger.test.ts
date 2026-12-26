// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-8-payout-ledger-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';
import type { GatewayCallAudit, NewPayoutLedgerEntry } from '@recued/contracts';
import { createGatewayAuditEmitter } from '../server-executor.js';
import { createPayoutLedgerStore } from '../storage/payout-ledger-store.js';
import { payoutLedgerFixture } from './fixtures/d410-payout-ledger.js';

const openDb = payoutLedgerFixture();

const entry = (extra: Partial<NewPayoutLedgerEntry> = {}): NewPayoutLedgerEntry => ({
  operation_id: 'recued-core/stripe-connect-platform.stripe_api.post_transfers', catalog_slug: 'stripe-connect-platform',
  connection: 'stripe', term: 'pay_out', payee_key: 'id:acct_ana', payee_label: 'acct_ana', amount_minor: '12500',
  currency: 'USD', settles_kind: 'order', settles_id: 'ORDER_95', status: 'paid', actor: 'user_self', channel: 'chat', ...extra,
});

describe('D-410 slice 8, part 2 — the durable audit row', () => {
  it('keeps how a payout read back, and slice 6\'s reach fields, beside the rest of the call', async () => {
    const details: unknown[] = [];
    const emit = createGatewayAuditEmitter({ logActivity: async (entry: { detail?: string }) => {
      details.push(JSON.parse(entry.detail ?? '{}'));
    } } as never, () => 1);
    const base = { ingredient_id: 'stripe-connect-platform', operation_id: 'recued-core/stripe-connect-platform.stripe_api.post_transfers',
      connection_name: 'stripe', risk_tier: 'destructive', approval: 'always' } as unknown as GatewayCallAudit;
    emit({ ...base, outcome: 'success', payout: { status: 'differs', differs: ['amount'] } });
    emit({ ...base, outcome: 'failed', failure_mode: 'outside_reach', reach_refusal: 'not_in_reach' });
    emit({ ...base, outcome: 'success', reach_dropped: 2 });
    // D-410 ruling 16 — and whose checks it ran on: the owner's, untested, so on the owner's word (§3.8, §8).
    const owner_checks = { ran: [{ check_id: 'finance', passed: true, evidence_id: 'ap_1' }],
      passed_over: [{ check: 'payee' as const, cause: 'not_its_counterparty' as const }], on_owner_word: true as const };
    emit({ ...base, outcome: 'success', owner_checks });
    await Promise.resolve();
    expect(details).toEqual([
      expect.objectContaining({ outcome: 'success', payout: { status: 'differs', differs: ['amount'] } }),
      expect.objectContaining({ failure_mode: 'outside_reach', reach_refusal: 'not_in_reach' }),
      expect.objectContaining({ reach_dropped: 2 }),
      expect.objectContaining({ owner_checks }),
    ]);
  });
});

describe('D-410 slice 8, part 2 — the store', () => {
  it('finds a record\'s payouts to its payee, and those whose payee it does not know, newest first', () => {
    let clock = 1;
    const store = createPayoutLedgerStore(openDb(), { now: () => clock++ });
    const first = store.record(entry());
    store.record(entry({ payee_key: 'id:acct_bob', payee_label: 'acct_bob' }));
    const unknown = store.record(entry({ payee_key: undefined, payee_label: undefined }));
    store.record(entry({ settles_id: 'ORDER_96' }));
    store.record(entry({ connection: 'stripe-eu' }));
    const ref = { catalog_slug: 'stripe-connect-platform', connection: 'stripe', settles_kind: 'order' as const, settles_id: 'ORDER_95' };
    expect(store.forRecord({ ...ref, payee_key: 'id:acct_ana' }).map((row) => row.payout_id)).toEqual([unknown, first]);
    expect(store.forRecord(ref)).toHaveLength(3);
    expect(store.forRecord({ ...ref, payee_key: 'id:acct_carol' }).map((row) => row.payout_id)).toEqual([unknown]);
  });

  it('the vendor\'s same payout answered twice is kept once, as it reads back now; a different one is another row', () => {
    let clock = 1;
    const db = openDb();
    const store = createPayoutLedgerStore(db, { now: () => clock++ });
    const first = store.record(entry({ status: 'unread', read_back_op: 'stripe_api.get_transfers_transfer', read_back_args: { transfer: 'tr_1' } }));
    const replay = store.record(entry({ status: 'paid', read_back_op: 'stripe_api.get_transfers_transfer', read_back_args: { transfer: 'tr_1' } }));
    expect(replay).toBe(first);
    expect(store.get(first)).toMatchObject({ status: 'paid', read_at: 2 });
    store.record(entry({ status: 'paid', read_back_op: 'stripe_api.get_transfers_transfer', read_back_args: { transfer: 'tr_2' } }));
    expect(db.prepare('SELECT COUNT(*) AS n FROM payout_ledger').get()).toEqual({ n: 2 });
  });

  it('sums what was paid to a payee, by an automation and in a case, over 24 hours and 30 days, per currency', () => {
    const HOUR = 60 * 60 * 1000;
    const NOW = 100 * 24 * HOUR;
    let clock = NOW;
    const store = createPayoutLedgerStore(openDb(), { now: () => clock });
    const at = (ago: number, extra: Partial<NewPayoutLedgerEntry>) => { clock = NOW - ago; store.record(entry({ automation_id: 'dsh_desk',
      case_id: 'case_1', ...extra })); };
    at(1 * HOUR, { amount_minor: '1000', currency: 'USD' });
    at(23 * HOUR, { amount_minor: '2000', currency: 'USD' });
    at(25 * HOUR, { amount_minor: '4000', currency: 'USD' });
    at(29 * 24 * HOUR, { amount_minor: '300', currency: 'EUR' });
    at(31 * 24 * HOUR, { amount_minor: '99999', currency: 'USD' });
    // Paid nothing, a refund, another payee, automation and case: none counts.
    at(2 * HOUR, { amount_minor: '50000', currency: 'USD', status: 'failed' });
    at(2 * HOUR, { amount_minor: '70000', currency: 'USD', term: 'refund' });
    at(2 * HOUR, { amount_minor: '80000', currency: 'USD', payee_key: 'id:acct_bob', automation_id: 'dsh_other', case_id: 'case_2' });
    const expected = { day: { USD: '3000' }, month: { USD: '7000', EUR: '300' } };
    expect(store.sums({ term: 'pay_out', payee_key: 'id:acct_ana' }, NOW)).toEqual(expected);
    expect(store.sums({ term: 'pay_out', automation_id: 'dsh_desk' }, NOW)).toEqual(expected);
    expect(store.sums({ term: 'pay_out', case_id: 'case_1' }, NOW)).toEqual(expected);
    expect(store.sums({ term: 'refund', case_id: 'case_1' }, NOW)).toEqual({ day: { USD: '70000' }, month: { USD: '70000' } });
    expect(store.sums({ term: 'pay_out', payee_key: 'id:acct_carol' }, NOW)).toEqual({ day: {}, month: {} });
  });

  it('a payout marked failed is read so, with when', () => {
    const store = createPayoutLedgerStore(openDb(), { now: () => 42 });
    const id = store.record(entry({ status: 'unread' }));
    expect(store.get(id)).not.toHaveProperty('read_at');
    store.markFailed(id);
    expect(store.get(id)).toMatchObject({ status: 'failed', read_at: 42 });
  });

  it('keeps a hash of a payee, never the payee: a bank account is in no column, and has no label', () => {
    const db = openDb();
    const store = createPayoutLedgerStore(db);
    const iban = 'SE4550000000058398257466';
    const id = store.record(entry({ payee_key: `object:{"bankAccount":{"iban":"${iban}"}}`, payee_label: undefined,
      differs: ['payee'], read_back_args: { id: 'tr_9' }, automation_id: 'dsh_desk', case_id: 'case_1' }));
    expect(JSON.stringify(db.prepare('SELECT * FROM payout_ledger').all())).not.toContain(iban);
    expect(store.get(id)).toMatchObject({ differs: ['payee'], read_back_args: { id: 'tr_9' }, automation_id: 'dsh_desk', case_id: 'case_1' });
    expect(store.get(id)).not.toHaveProperty('payee_label');
    expect(store.forAutomation('dsh_desk').map((row) => row.payout_id)).toEqual([id]);
  });
});
