/** D-410 slice 8, part 3 — a payout that read back different pauses the AI automation that made it, saying why, and
 *  tells the owner (spec §3.6, §17), through the ledger's own listener. On SQLite: the real dish store and the real
 *  ledger of payouts. Each "paused and told" paired with what is not: a payout that read back as checked, a second
 *  telling of the same payout, and one made outside any automation (told, nothing paused). */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NewPayoutLedgerEntry, PayoutLedgerEntry } from '@recued/contracts';

import { createDishStore } from '../dish-store.js';
import { createDish, type DishHandlerDeps } from '../dish-handler.js';
import { createPayoutReadBackNotice, payoutReadBackMessage } from '../payout-read-back-notice.js';
import { createPayoutLedgerStore } from '../storage/payout-ledger-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const world = () => {
  const db = new Database(':memory:'); dbs.push(db);
  const touched = vi.fn();
  const dishes: DishHandlerDeps = { store: createDishStore(db), recipeAiAutomation: () => true, automation: { touched } as never };
  const created = createDish({ store: dishes.store }, { recipe_id: 'reply-desk' }).dish;
  dishes.store.set({ ...created, name: 'Front desk', ai_automation: { switched_over: true, grid: { preset: 'balanced' } } });
  const notified: Array<{ message: unknown; extras: unknown }> = [];
  const activities: Array<{ activity_id: string; action: string; detail?: string }> = [];
  const ledger = createPayoutLedgerStore(db);
  ledger.onRecorded(createPayoutReadBackNotice({
    dishes,
    notifier: { notify: async (message, _channels, extras) => { notified.push({ message, extras }); } },
    auditLog: { logActivity: async (row: { activity_id: string; action: string; detail?: string }) => { activities.push(row); } } as never,
    getPublicBaseUrl: () => 'https://ana.recued.example',
    now: () => 1_700_000_000_000,
  }));
  return { db, dishes, dish_id: created.dish_id, ledger, notified, activities, touched };
};

const payout = (extra: Partial<NewPayoutLedgerEntry> = {}): NewPayoutLedgerEntry => ({
  operation_id: 'recued-core/stripe-connect-platform.stripe_api.post_transfers', catalog_slug: 'stripe-connect-platform',
  connection: 'stripe', term: 'pay_out', payee_key: 'id:acct_ana', payee_label: 'acct_ana', amount_minor: '99999',
  currency: 'USD', settles_kind: 'order', settles_id: 'ORDER_95', status: 'differs', differs: ['amount', 'payee'],
  read_back_op: 'stripe_api.get_transfers_transfer', read_back_args: { transfer: 'tr_1' }, actor: 'system', channel: 'reactive',
  ...extra,
});
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('D-410 slice 8, part 3 — a payout that read back different, in an AI automation', () => {
  it('pauses the automation, saying which payout and what differed, and tells the page', async () => {
    const w = world();
    const payout_id = w.ledger.record(payout({ automation_id: w.dish_id, case_id: 'case_1' }));
    expect(w.dishes.store.get(w.dish_id)?.ai_automation).toMatchObject({
      paused: true, paused_why: { cause: 'payout_differs', payout_id, at: 1_700_000_000_000, differs: ['amount', 'payee'] } });
    expect(w.touched).toHaveBeenCalledTimes(1);
  });

  it('tells the owner once, with the history row first, linking the automation\'s rules', async () => {
    const w = world();
    const payout_id = w.ledger.record(payout({ automation_id: w.dish_id }));
    await settle();
    expect(w.activities).toEqual([expect.objectContaining({ activity_id: `payout-read-back:${payout_id}`, action: 'notification_fired' })]);
    expect(w.notified).toEqual([{
      message: {
        title: 'Front desk is paused: a payout read back different',
        text: 'Recued read a payout back from the vendor after it went through for the order ORDER_95, and the amount and the'
          + ' payee are not what Recued checked before it went. It went through'
          + ' recued-core/stripe-connect-platform.stripe_api.post_transfers on the connection stripe; the vendor says it paid'
          + ' 999.99 USD. Recued paused Front desk: it does nothing more until you resume it on the Automation page. Look at'
          + ' the payout at the vendor first.',
        link_url: 'https://ana.recued.example/#automation/reply-desk',
      },
      extras: { persisted_activity_id: `payout-read-back:${payout_id}`, ui_link_url: '#automation/reply-desk' },
    }]);
    // The vendor answering the same payout again, still different, is not told twice.
    w.ledger.record(payout({ automation_id: w.dish_id }));
    await settle();
    expect(w.notified).toHaveLength(1);
  });

  it('a payout that read back as checked, or could not be read, pauses nothing and tells no one', async () => {
    const w = world();
    w.ledger.record(payout({ automation_id: w.dish_id, status: 'paid', differs: undefined }));
    w.ledger.record(payout({ automation_id: w.dish_id, status: 'unread', differs: undefined, read_back_args: { transfer: 'tr_2' } }));
    await settle();
    expect(w.dishes.store.get(w.dish_id)?.ai_automation).not.toHaveProperty('paused');
    expect(w.notified).toEqual([]);
  });
});

describe('D-410 slice 8, part 3 — outside an automation, and when the pause cannot be written', () => {
  it('a payout from the owner\'s chat is told with no link and pauses nothing', async () => {
    const w = world();
    w.ledger.record(payout({ actor: 'user_self', channel: 'chat' }));
    await settle();
    expect(w.notified).toEqual([expect.objectContaining({
      message: expect.objectContaining({ title: 'A payout read back different' }),
      extras: expect.not.objectContaining({ ui_link_url: expect.anything() }) })]);
    expect(JSON.stringify(w.notified[0])).toContain('Look at the payout at the vendor.');
    expect(w.dishes.store.get(w.dish_id)?.ai_automation).not.toHaveProperty('paused');
  });

  it('a pause that cannot be written: the owner is asked to pause it', () => {
    const entry = { ...payout({ automation_id: 'dsh_1' }), payout_id: 'pay_1', at: 1 } as PayoutLedgerEntry;
    const { message } = payoutReadBackMessage(entry, { name: 'Front desk', recipe_id: 'reply-desk', paused: false });
    expect(message.title).toBe('Pause Front desk: a payout read back different');
    expect(message.text).toContain('Recued could not pause Front desk: pause it on the Automation page');
  });

  it('a refund names itself, a single difference reads in the singular, and an amount in a currency with no cents', () => {
    const entry = { ...payout({ term: 'refund', differs: ['amount'], amount_minor: '1500', currency: 'JPY',
      settles_kind: 'payment', settles_id: 'pi_1' }), payout_id: 'pay_2', at: 1 } as PayoutLedgerEntry;
    const { message } = payoutReadBackMessage(entry, undefined);
    expect(message.title).toBe('A refund read back different');
    expect(message.text).toContain('for the payment pi_1, and the amount is not what Recued checked');
    expect(message.text).toContain('the vendor says it paid 1500 JPY');
  });
});
