/** D-410 slice 9 — what Recued's own ledger of payouts tells the owner's lifts (§3.6, §4): a payee the owner approved a
 *  payout to before, at this connection; what changed since; and the sums against the most the owner approved, the
 *  highest of those kept with each approved payout, for the payee and for an automation. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { GatewayCallAudit, NewPayoutLedgerEntry, PayoutLiftQuery } from '@recued/contracts';

import { createGatewayAuditEmitter } from '../server-executor.js';
import { createPayoutLedgerStore } from '../storage/payout-ledger-store.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_760_000_000_000;
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const ledger = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: T0 };
  return { db, clock, store: createPayoutLedgerStore(db, { now: () => clock.now }) };
};
const payout = (over: Partial<NewPayoutLedgerEntry> = {}): NewPayoutLedgerEntry => ({
  operation_id: 'acme-payouts.payout.create', catalog_slug: 'acme-payouts', connection: 'main', term: 'pay_out',
  payee_key: 'id:acct_ana', amount_minor: '10000', currency: 'USD', status: 'paid', actor: 'user_self', channel: 'chat',
  ...over,
});
const query = (over: Partial<PayoutLiftQuery> = {}): PayoutLiftQuery => ({
  term: 'pay_out', catalog_slug: 'acme-payouts', connection: 'main', payee_key: 'id:acct_ana', currency: 'USD',
  now: T0 + DAY / 2, ...over,
});

describe('D-410 slice 9 — the ledger, as the lifts read it', () => {
  it('a payee is known by the owner\'s approved payouts at this connection; the most approved is the highest kept', () => {
    const { store, clock } = ledger();
    expect(store.liftFacts(query())).toEqual({ differs_since: false, settings_changed_since: false,
      settings_changed_by_owner_only: false, payee: { day: 0n, month: 0n } });
    store.record(payout({ approved_by_owner: true }));
    clock.now = T0 + 60_000;
    store.record(payout({ amount_minor: '5000', approved_by_owner: true }));
    clock.now = T0 + 120_000;
    // A payout the owner did not approve counts toward the sums, never toward the most approved.
    store.record(payout({ amount_minor: '40000' }));
    expect(store.liftFacts(query())).toMatchObject({ approved_at: T0 + 60_000,
      payee: { day: 55_000n, month: 55_000n, approved_day: 15_000n, approved_month: 15_000n } });
    // Another connection, another currency, another term: none of them is this.
    expect(store.liftFacts(query({ connection: 'other' }))).not.toHaveProperty('approved_at');
    expect(store.liftFacts(query({ currency: 'EUR' })).payee).toEqual({ day: 0n, month: 0n });
    expect(store.liftFacts(query({ term: 'refund' }))).not.toHaveProperty('approved_at');
  });

  it('an approved payout that paid nothing or paid something else makes no payee known', () => {
    const { store } = ledger();
    store.record(payout({ approved_by_owner: true, status: 'failed' }));
    store.record(payout({ approved_by_owner: true, status: 'differs', differs: ['payee'] }));
    expect(store.liftFacts(query())).not.toHaveProperty('approved_at');
    expect(store.liftFacts(query()).differs_since).toBe(true);
  });

  it('a payout that read back different counts since the last approved one; a later approved one clears it', () => {
    const { store, clock } = ledger();
    store.record(payout({ approved_by_owner: true }));
    clock.now = T0 + 1_000;
    store.record(payout({ status: 'differs', differs: ['amount'] }));
    expect(store.liftFacts(query()).differs_since).toBe(true);
    clock.now = T0 + 2_000;
    store.record(payout({ approved_by_owner: true }));
    expect(store.liftFacts(query()).differs_since).toBe(false);
  });

  it('payment settings changed since the last approved payout count, and whether each change was the owner\'s', () => {
    const { store, clock } = ledger();
    store.payeeChanged({ catalog_slug: 'acme-payouts', connection: 'main', payee_key: 'id:acct_ana', operation_id: 'x', by_owner: false });
    clock.now = T0 + 1_000;
    store.record(payout({ approved_by_owner: true }));
    // A change before the owner's last approved payout is one they paid past.
    expect(store.liftFacts(query())).toMatchObject({ settings_changed_since: false, settings_changed_by_owner_only: false });
    clock.now = T0 + 2_000;
    store.payeeChanged({ catalog_slug: 'acme-payouts', connection: 'main', payee_key: 'id:acct_ana', operation_id: 'x', by_owner: true });
    expect(store.liftFacts(query())).toMatchObject({ settings_changed_since: true, settings_changed_by_owner_only: true });
    clock.now = T0 + 3_000;
    store.payeeChanged({ catalog_slug: 'another-pack', connection: 'x', payee_key: 'id:acct_ana', operation_id: 'y', by_owner: false });
    expect(store.liftFacts(query())).toMatchObject({ settings_changed_since: true, settings_changed_by_owner_only: false });
  });

  it('inside an AI automation, its own sums and the most the owner approved of it', () => {
    const { store } = ledger();
    store.record(payout({ approved_by_owner: true, automation_id: 'dsh_desk', amount_minor: '7000' }));
    store.record(payout({ approved_by_owner: true, payee_key: 'id:acct_bob', automation_id: 'dsh_desk', amount_minor: '3000' }));
    expect(store.liftFacts(query({ automation_id: 'dsh_desk' })).automation)
      .toEqual({ day: 10_000n, month: 10_000n, approved_day: 10_000n, approved_month: 10_000n });
    expect(store.liftFacts(query({ automation_id: 'dsh_other' })).automation).toEqual({ day: 0n, month: 0n });
  });

  it('a ledger kept before the lifts gains their columns, its old payouts approved by nobody known', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    db.exec(`CREATE TABLE payout_ledger (payout_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL, catalog_slug TEXT NOT NULL,
      connection TEXT NOT NULL, term TEXT NOT NULL, payee_hash TEXT, payee_label TEXT, amount_minor TEXT, currency TEXT,
      settles_kind TEXT, settles_id TEXT, status TEXT NOT NULL, differs TEXT, read_back_op TEXT, read_back_args TEXT,
      run_id TEXT, automation_id TEXT, case_id TEXT, actor TEXT NOT NULL, channel TEXT NOT NULL, at INTEGER NOT NULL,
      read_at INTEGER)`);
    db.prepare(`INSERT INTO payout_ledger (payout_id, operation_id, catalog_slug, connection, term, status, actor, channel, at)
      VALUES ('pay_old', 'op', 'acme-payouts', 'main', 'pay_out', 'paid', 'user_self', 'chat', ?)`).run(T0);
    const store = createPayoutLedgerStore(db, { now: () => T0 });
    expect(store.get('pay_old')).toMatchObject({ payout_id: 'pay_old', status: 'paid' });
    expect(store.get('pay_old')).not.toHaveProperty('approved_by_owner');
    store.record(payout({ approved_by_owner: true }));
    expect(store.liftFacts(query()).approved_at).toBe(T0);
  });

  it('the durable audit row keeps what the lift did, so the log can say a payout ran on the owner\'s word (§8)', async () => {
    const details: unknown[] = [];
    const emit = createGatewayAuditEmitter({ logActivity: async (entry: { detail?: string }) => {
      details.push(JSON.parse(entry.detail ?? '{}'));
    } } as never, () => 1);
    const base = { ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', connection_name: 'main',
      risk_tier: 'write', approval: 'ask' } as unknown as GatewayCallAudit;
    emit({ ...base, outcome: 'success', lift: { opened: true, as: 'known', on: 'owner_word', because: 'a payee you approved before' } });
    await Promise.resolve();
    expect(details).toEqual([expect.objectContaining({ outcome: 'success',
      lift: { opened: true, as: 'known', on: 'owner_word', because: 'a payee you approved before' } })]);
  });
});

