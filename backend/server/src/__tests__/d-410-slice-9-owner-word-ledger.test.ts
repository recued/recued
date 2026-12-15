/** D-410 slice 9, piece 3 — the ledger of actions that ran on the owner's word (§3.4, 9; §8; §17): a call a lift the
 *  owner chose on their word opened, and nothing else, counted by op for its row on the pack's page; and the durable
 *  audit emitter, which tells it of every call. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { GatewayCallAudit } from '@recued/contracts';

import { createGatewayAuditEmitter } from '../server-executor.js';
import { createOwnerWordLedgerStore } from '../storage/owner-word-ledger-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const DAY = 24 * 60 * 60 * 1000;
const call = (over: Partial<GatewayCallAudit> = {}) => ({
  outcome: 'success' as const, ingredient_id: 'acme-payouts', operation_id: 'acme.acme-payouts.payout.create',
  connection_name: 'acme', lift: { opened: true as const, as: 'known' as const, on: 'owner_word' as const, because: 'a payee paid before' },
  ...over,
}) as GatewayCallAudit;

describe('D-410 slice 9, piece 3 — the actions on the owner\'s word', () => {
  it('keeps only a call a lift opened on the owner\'s word, and counts them by op', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const clock = { now: 100 * DAY };
    const ledger = createOwnerWordLedgerStore(db, { now: () => clock.now });
    ledger.observe(call());
    clock.now += 1000;
    ledger.observe(call());
    // On evidence, not opened, asked, refused: none of them ran on the owner's word.
    ledger.observe(call({ lift: { opened: true, as: 'known', on: 'evidence', because: 'proven' } }));
    ledger.observe(call({ lift: { opened: false, because: 'a new payee' } }));
    ledger.observe(call({ lift: undefined }));
    ledger.observe(call({ outcome: 'failed' }));
    ledger.observe(call({ operation_id: 'acme.acme-payouts.refund.create' }));
    ledger.observe(call({ ingredient_id: 'other-pack', operation_id: 'other.other-pack.pay' }));
    expect(ledger.counts('acme-payouts', 0)).toEqual([
      { operation_id: 'acme.acme-payouts.payout.create', count: 2, last_at: 100 * DAY + 1000 },
      { operation_id: 'acme.acme-payouts.refund.create', count: 1, last_at: 100 * DAY + 1000 },
    ]);
    // Counted since a moment: the page's 30 days.
    expect(ledger.counts('acme-payouts', 100 * DAY + 500)).toEqual([
      { operation_id: 'acme.acme-payouts.payout.create', count: 1, last_at: 100 * DAY + 1000 },
      { operation_id: 'acme.acme-payouts.refund.create', count: 1, last_at: 100 * DAY + 1000 },
    ]);
  });

  it('keeps 90 days, and never throws into a dispatch', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const clock = { now: 100 * DAY };
    const ledger = createOwnerWordLedgerStore(db, { now: () => clock.now });
    ledger.observe(call());
    clock.now += 91 * DAY;
    ledger.observe(call({ operation_id: 'acme.acme-payouts.refund.create' }));
    expect(ledger.counts('acme-payouts', 0)).toEqual([{ operation_id: 'acme.acme-payouts.refund.create', count: 1, last_at: 191 * DAY }]);
    db.close();
    dbs.length = 0;
    expect(() => ledger.observe(call())).not.toThrow();
  });

  it('the durable audit emitter tells the ledger of every call, as it writes the row', async () => {
    const observed: unknown[] = [];
    const rows: string[] = [];
    const emit = createGatewayAuditEmitter({ logActivity: async (entry: { action: string }) => { rows.push(entry.action); } } as never,
      () => 1, { observe: (event) => { observed.push(event); } });
    emit(call());
    emit(call({ outcome: 'failed' }));
    await Promise.resolve();
    expect(observed).toHaveLength(2);
    expect(rows).toEqual(['connection_gateway', 'connection_gateway']);
  });
});
