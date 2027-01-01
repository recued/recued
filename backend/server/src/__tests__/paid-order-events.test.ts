/** D-196 §4.7 — the event a paid order makes, off the real order store: once, with nothing of the buyer in it. And what
 *  becomes of it in the real dispatcher: a pause does not lose it, and a recipe that refuses it stays on. */
import type { NotificationMessage } from '@recued/notification';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWarehouseEventBus, type WarehouseEvent, type WarehouseEventBus } from '@recued/warehouse-events';

import { emitPaidOrderEvent } from '../seller/paid-order-events.js';
import { createSellerOrderStore, type SellerOrderStore } from '../storage/seller-order-store.js';
import { createSellerStore } from '../storage/seller-store.js';
import { createEventTriggerDispatcher, type TriggerDispatchRuntime } from '../triggers/dispatcher.js';
import { createEventTriggersStore } from '../triggers/store.js';

const T0 = 1_900_000_000_000;
let db: Database.Database, bus: WarehouseEventBus, orders: SellerOrderStore, seen: WarehouseEvent[];

beforeEach(() => {
  db = new Database(':memory:');
  const seller = createSellerStore(db);
  orders = createSellerOrderStore(db);
  for (const [offer_id, pricing_kind] of [['week', 'fixed'], ['plan', 'recurring'], ['brief', 'fixed']] as const) {
    seller.ensureOffer({ offer_id, kind: 'access', display_name: offer_id, description: '', pricing_kind,
      amount_minor: 900, currency: 'USD', checkout_url: null, now: T0 });
    seller.transitionOfferState({ offer_id, expected_state: 'draft', expected_updated_at: T0, next_state: 'active', now: T0 });
  }
  bus = createWarehouseEventBus();
  seen = [];
  bus.subscribe('data.paid_order.**', (event) => { seen.push(event); });
  orders.onPaid((order) => emitPaidOrderEvent(bus, order));
});
afterEach(() => { db.close(); });

const sell = (offer_id: string, entitlement_key: string | null, provider = 'paddle') => {
  const { order, correlation } = orders.openOrder({ offer_id, origin_kind: 'reception_submission', origin_ref: `sub_${offer_id}`,
    ...(entitlement_key === null ? {} : { entitlement_key }), now: T0 });
  const attached = orders.attachOrderPayment({ order_key: order.order_key, expected_revision: order.revision, provider, provider_session_id: 'txn_1', now: T0 });
  const confirm = () => orders.confirmOrderPayment({
    order_key: order.order_key, expected_revision: orders.getOrder(order.order_key)!.revision, now: T0 + 5,
    evidence: { provider, provider_session_id: 'txn_1', provider_payment_id: 'pay_1', client_reference_id: correlation.client_reference_id,
      payment_status: 'paid', amount_total: attached.order.amount_minor!, currency: 'USD' },
  }).order;
  return { order, confirm };
};

describe('the event of a paid order', () => {
  it('names the order by its public handle, and says through whom it was paid and what it sold', () => {
    const { order, confirm } = sell('week', 'week');
    expect(seen).toEqual([]);
    confirm();
    expect(seen).toEqual([{
      platform: 'paid_order', slug: 'paddle', entity_type: 'pass', event_kind: 'created', record_id: order.order_handle, at: T0 + 5,
      record: { offer_id: 'week', entitlement_key: 'week', amount_minor: 900, currency: 'USD' },
    }]);
  });

  it('goes out once, however often the payment is told', () => {
    const { confirm } = sell('week', 'week');
    confirm();
    confirm();
    expect(seen).toHaveLength(1);
  });

  it('tells a plan and an order that gives no access apart from a pass', () => {
    sell('plan', 'pro', 'stripe').confirm();
    sell('brief', null, 'lemonsqueezy').confirm();
    expect(seen.map((event) => `${event.slug}.${String(event.entity_type)}`)).toEqual(['stripe.plan', 'lemonsqueezy.other']);
  });

  it('a start that fails takes nothing back: the order is paid', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    orders.onPaid(() => { throw new Error('bus down'); });
    const { order, confirm } = sell('week', 'week');
    confirm();
    expect(orders.getOrder(order.order_key)!.phase).toBe('paid');
    logged.mockRestore();
    warned.mockRestore();
  });
});

describe('what becomes of it', () => {
  const PASSES = { trigger_id: 't-pass', recipe_id: 'give-pass', publisher_id: 'local', pattern: 'data.paid_order.paddle.pass.created', enabled: true, created_at: 1 };
  /** The recipe that gives the access, switched on, over the orders above. */
  const dispatch = (runRecipe: TriggerDispatchRuntime['runRecipe'], isPaused = () => false) => {
    const store = createEventTriggersStore(db);
    store.create(PASSES);
    const told: NotificationMessage[] = [];
    const dispatcher = createEventTriggerDispatcher({
      bus, store, runtime: { runRecipe }, isPaused, onAutomationFailure: (notice) => { told.push(notice); },
    });
    dispatcher.rebuild();
    return { store, told, dispatcher };
  };
  const order = (n: number): WarehouseEvent => ({ platform: 'paid_order', slug: 'paddle', entity_type: 'pass', event_kind: 'created', record_id: `oh_${n}`, at: T0 + n });

  it('orders paid during a pause start their recipe once it ends, each once', async () => {
    const started: unknown[] = [];
    let paused = true;
    const { dispatcher } = dispatch(async ({ context }) => {
      started.push((context as { event: { payload: { record_id: string } } }).event.payload.record_id);
    }, () => paused);
    const { order: paid, confirm } = sell('week', 'week');
    confirm();
    bus.emit(order(2));
    await dispatcher.drained();
    expect(started).toEqual([]);

    paused = false;
    dispatcher.rebuild();
    await vi.waitFor(() => expect(started).toEqual([paid.order_handle, 'oh_2']));
    dispatcher.rebuild();
    await dispatcher.drained();
    expect(started).toHaveLength(2);
  });

  it('a recipe that refuses an order stays on, and Recued says nothing of it: a message is the recipe’s to send', async () => {
    const { store, told, dispatcher } = dispatch(async () => {
      throw Object.assign(new Error('Stripe lists no active entitlement.'), { code: 'RECIPE_GUARD_TRIGGERED', run_id: 'run-1' });
    });
    for (const n of [1, 2]) bus.emit(order(n));
    await dispatcher.drained();
    expect(told).toEqual([]);
    expect(store.get('t-pass')).toMatchObject({ enabled: true, last_error: null });
  });
});
