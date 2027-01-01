/** D-410 slice 12d, its second part — a store's orders followed (§7.5, ruling 31): Shopify's orders read by a sweep,
 *  each order's case opened and moved by the reads alone, and the owner told what needs them. The store is the real one;
 *  Shopify is scripted as its pack answers (`order.search`'s edges, newest changed first, 25 a page; `order.read`'s
 *  order), and the notices are recorded. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { aiAutomationStoreOrderCaseKey, type AiAutomationWorks, type IngredientManifest } from '@recued/contracts';

import { createAiAutomationStore } from '../ai-automation-store.js';
import {
  AI_AUTOMATION_STORE_ORDER_READ_SOURCE, STORE_ORDER_READ_OVERLAP_MS, createAiAutomationStoreOrders,
  createShopifyStoreOrderReads, shopifyChangedOrdersQuery, shopifyOrderReadOf, shopifyOrderSearchPage, shopifyStoreOrderMoney,
  shopifyStoreOrderRead,
  // D-410 ruling 33 — Shopify Payments' disputes.
  shopifyDisputeOf, shopifyDisputeSearchPage,
  type StoreOrderDish, type StoreOrderReads,
} from '../store-orders.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import { aiAutomationStoreOrdersInputs } from '../../serve/compose-ai-automation.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T08:00:00Z');
const SETTINGS = { switched_over: true, grid: { preset: 'balanced' } };
const iso = (at: number): string => new Date(at).toISOString();
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

/** An order as Shopify's pack reads it: paid, not sent, £45, created and changed at `at`. */
const order = (n: number, at: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: `gid://shopify/Order/${String(n)}`, name: `#${String(1000 + n)}`, email: `buyer${String(n)}@example.com`,
  createdAt: iso(at), updatedAt: iso(at), displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED',
  totalPriceSet: { shopMoney: { amount: '45.0', currencyCode: 'GBP' } }, ...over,
});

/** Shopify, scripted as its pack answers through `readRecord`: in the executor's envelope, its GraphQL body under
 *  `result` (`d-410-slice-12d-store-orders-installed.test.ts` reads it so off the real path). A search reads the orders
 *  changed within its window, newest changed first, 25 a page, with Shopify's `pageInfo`; each edge's cursor is its
 *  place. */
const shopify = (opts: { readonly disputes?: false } = {}) => {
  const orders = new Map<string, Record<string, unknown>>();
  const searches: Array<{ connection: string; query: string; after?: string }> = [];
  const reads: Array<{ connection: string; order_id: string }> = [];
  let fails: string | undefined;
  // D-410 ruling 33 — Shopify Payments' disputes, by id; their searches; and whether the store's app grants their access.
  const disputes = new Map<string, Record<string, unknown>>();
  const disputeSearches: Array<{ connection: string; query: string; after?: string }> = [];
  let denied = false;
  const window = (query: string) => {
    const from = /updated_at:>'([^']+)'/u.exec(query)?.[1];
    const to = /updated_at:<='([^']+)'/u.exec(query)?.[1];
    return { from: from === undefined ? -Infinity : Date.parse(from), to: to === undefined ? Infinity : Date.parse(to) };
  };
  const api: StoreOrderReads = {
    search: async (connection, query, after) => {
      searches.push({ connection, query, ...(after !== undefined ? { after } : {}) });
      if (fails !== undefined) throw new Error(fails);
      const { from, to } = window(query);
      const found = [...orders.values()]
        .filter((node) => { const at = Date.parse(node.updatedAt as string); return at > from && at <= to; })
        .sort((a, b) => Date.parse(b.updatedAt as string) - Date.parse(a.updatedAt as string));
      const start = after === undefined ? 0 : Number(after.slice(1)) + 1;
      const edges = found.slice(start, start + 25).map((node, i) => ({ cursor: `c${String(start + i)}`, node }));
      return { status: 200, headers: {}, result: { data: { orders: { edges,
        pageInfo: { hasNextPage: start + 25 < found.length, endCursor: edges.at(-1)?.cursor ?? null } } } } };
    },
    read: async (connection, order_id) => {
      reads.push({ connection, order_id });
      if (fails !== undefined) throw new Error(fails);
      return { status: 200, headers: {}, result: { data: { order: orders.get(order_id) ?? null } } };
    },
    // As Shopify's `disputes` answers: its `status:` filters, a page of 25, from a cursor. Denied: as the gateway throws a
    // GraphQL answer with no data, Shopify's own words.
    ...(opts.disputes !== false ? {
      disputes: async (connection: string, query: string, after?: string) => {
        disputeSearches.push({ connection, query, ...(after !== undefined ? { after } : {}) });
        if (denied) throw new Error('Access denied for disputes field. Required access: `read_shopify_payments_disputes` access scope.');
        const statuses = [...query.matchAll(/status:([a-z_]+)/gu)].map((one) => one[1]!.toUpperCase());
        const found = [...disputes.values()].filter((node) => statuses.length === 0 || statuses.includes(node.status as string));
        const start = after === undefined ? 0 : Number(after.slice(1)) + 1;
        const edges = found.slice(start, start + 25).map((node, i) => ({ cursor: `d${String(start + i)}`, node }));
        return { status: 200, headers: {}, result: { data: { disputes: { edges,
          pageInfo: { hasNextPage: start + 25 < found.length, endCursor: edges.at(-1)?.cursor ?? null } } } } };
      },
    } : {}),
  };
  return {
    api, searches, reads, orders, disputes, disputeSearches,
    put: (node: Record<string, unknown>) => { orders.set(node.id as string, node); },
    /** A dispute of an order at Shopify Payments, as `disputes` answers one. */
    dispute: (n: number, order_n: number, over: Record<string, unknown> = {}) => {
      disputes.set(`gid://shopify/ShopifyPaymentsDispute/${String(n)}`, {
        id: `gid://shopify/ShopifyPaymentsDispute/${String(n)}`, status: 'NEEDS_RESPONSE', type: 'CHARGEBACK',
        initiatedAt: iso(NOW), evidenceDueBy: null, finalizedOn: null, amount: { amount: '45.0', currencyCode: 'GBP' },
        order: { id: `gid://shopify/Order/${String(order_n)}`, name: `#${String(1000 + order_n)}` }, ...over,
      });
    },
    set denied(on: boolean) { denied = on; },
    change: (n: number, at: number, over: Record<string, unknown>) => {
      const id = `gid://shopify/Order/${String(n)}`;
      orders.set(id, { ...orders.get(id)!, ...over, updatedAt: iso(at) });
    },
    set fails(why: string | undefined) { fails = why; },
  };
};

const setup = (opts: {
  readonly dishes?: StoreOrderDish[]; readonly connection?: string | undefined; readonly installed?: boolean;
  readonly limits?: { readonly pages_per_sweep?: number; readonly late_reads_per_sweep?: number };
  /** The slot a dish names its store by, and the connections set up (absent: every one). */
  readonly slot?: string; readonly setUp?: readonly string[];
  /** D-410 ruling 33 — false: the pack installed is a version that reads no dispute. */
  readonly disputes?: false;
} = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  let steps = 0;
  // Each method read when called, so a test may change one of the store's; `step` counted.
  const counted = new Proxy(store, {
    get: (target, prop) => (prop === 'step'
      ? (...args: Parameters<typeof store.step>) => { steps += 1; return target.step(...args); }
      : Reflect.get(target, prop) as unknown),
  });
  const dishes: StoreOrderDish[] = opts.dishes ?? [
    { dish_id: 'dsh_desk', recipe_id: 'front-desk', ai_automation: SETTINGS },
    { dish_id: 'dsh_shop', recipe_id: 'shop-orders', ai_automation: SETTINGS },
  ];
  const works: Record<string, AiAutomationWorks> = { 'front-desk': 'mail', 'shop-orders': 'store_orders' };
  const shop = shopify(opts.disputes === false ? { disputes: false } : {});
  const notices: Array<{ dish_id: string; case_id: string; message: { title: string; text: string } }> = [];
  const logs: Array<{ message: string; detail?: Record<string, unknown> }> = [];
  let paused = false;
  const orders = createAiAutomationStoreOrders({
    store: counted,
    dishes: () => dishes,
    worksOf: (recipe_id) => works[recipe_id],
    defaultConnection: () => ('connection' in opts ? opts.connection : 'shopify'),
    ...(opts.slot !== undefined ? { connectionSlot: () => opts.slot! } : {}),
    ...(opts.setUp !== undefined ? { isSetUp: (connection: string) => opts.setUp!.includes(connection) } : {}),
    reads: () => (opts.installed === false ? undefined : shop.api),
    isPaused: () => paused,
    notice: async (notice) => { notices.push(notice); },
    ownerTimeZone: () => 'UTC',
    now: () => clock,
    log: (message, detail) => { logs.push({ message, ...(detail !== undefined ? { detail } : {}) }); },
    ...(opts.limits !== undefined ? { limits: opts.limits } : {}),
  });
  const caseOf = (n: number, connection = 'shopify') =>
    store.storeOrderCaseOf(connection, `gid://shopify/Order/${String(n)}`);
  return {
    db, store, orders, shop, notices, logs, dishes, caseOf,
    at: (when: number) => { clock = when; },
    now: () => clock,
    steps: () => steps,
    set paused(value: boolean) { paused = value; },
  };
};

describe('D-410 slice 12d, its second part — Shopify\'s order, as a store order\'s read', () => {
  it('reads its payment and fulfilment from its display statuses, its total to two decimals, and when it was made', () => {
    const at = NOW - DAY;
    expect(shopifyStoreOrderRead(order(1, at))).toEqual({
      read: { order_id: 'gid://shopify/Order/1', name: '#1001', paid: true, fulfilled: false, delivered: false,
        cancelled: false, refunded: false, total: { currency: 'GBP', amount: '45.00' } },
      created_at: at, updated_at: at,
    });
    const stage = (over: Record<string, unknown>) => shopifyStoreOrderRead(order(1, at, over))!.read;
    expect(stage({ displayFinancialStatus: 'PARTIALLY_REFUNDED' })).toMatchObject({ paid: true, refunded: false });
    expect(stage({ displayFinancialStatus: 'REFUNDED' })).toMatchObject({ paid: false, refunded: true });
    expect(stage({ displayFinancialStatus: 'VOIDED' })).toMatchObject({ paid: false, cancelled: true });
    for (const status of ['PENDING', 'AUTHORIZED', 'PARTIALLY_PAID', 'EXPIRED', 'SOMETHING_NEW', undefined]) {
      expect(stage({ displayFinancialStatus: status }), String(status)).toMatchObject({ paid: false, cancelled: false, refunded: false });
    }
    expect(stage({ displayFulfillmentStatus: 'FULFILLED' })).toMatchObject({ fulfilled: true, delivered: false });
    for (const status of ['PARTIALLY_FULFILLED', 'IN_PROGRESS', 'ON_HOLD', 'RESTOCKED']) {
      expect(stage({ displayFulfillmentStatus: status }), status).toMatchObject({ fulfilled: false });
    }
    expect(shopifyStoreOrderRead(order(1, at, { id: '' }))).toBeNull();
    expect(shopifyStoreOrderRead(order(1, at, { name: 7 }))).toBeNull();
    expect(shopifyStoreOrderRead(null)).toBeNull();
    expect(shopifyStoreOrderRead(order(1, at, { createdAt: 'yesterday', totalPriceSet: null })))
      .toEqual({ read: expect.not.objectContaining({ total: expect.anything() }), updated_at: at });
  });

  it('writes an amount with two decimals, and leaves one it would have to round', () => {
    expect(shopifyStoreOrderMoney('45.0', 'GBP')).toEqual({ currency: 'GBP', amount: '45.00' });
    expect(shopifyStoreOrderMoney('1234', 'USD')).toEqual({ currency: 'USD', amount: '1234.00' });
    expect(shopifyStoreOrderMoney(' 9.99 ', 'EUR')).toEqual({ currency: 'EUR', amount: '9.99' });
    expect(shopifyStoreOrderMoney('12.345', 'KWD')).toBeUndefined();
    expect(shopifyStoreOrderMoney('-5.00', 'GBP')).toBeUndefined();
    expect(shopifyStoreOrderMoney('45.00', 'gbp')).toBeUndefined();
    expect(shopifyStoreOrderMoney(45, 'GBP')).toBeUndefined();
  });

  it('searches the orders changed after a time, and by another while catching up, to the second', () => {
    expect(shopifyChangedOrdersQuery(Date.parse('2026-12-10T07:50:00.900Z'))).toBe("updated_at:>'2026-12-10T07:50:00Z'");
    expect(shopifyChangedOrdersQuery(NOW - 10 * MINUTE, NOW)).toBe("updated_at:>'2026-12-10T07:50:00Z' updated_at:<='2026-12-10T08:00:00Z'");
  });
});

describe('D-410 slice 12d, its second part — the sweep opens a case on each order paid since it started', () => {
  it('starts reading at its first sweep, from a little before; an order made before then opens nothing', async () => {
    const w = setup();
    w.shop.put(order(1, NOW - 2 * DAY, { updatedAt: iso(NOW - 5 * MINUTE) }));
    w.shop.put(order(2, NOW - 3 * MINUTE));
    w.at(NOW + MINUTE);
    await w.orders.sweep();
    expect(w.shop.searches).toEqual([{ connection: 'shopify', query: shopifyChangedOrdersQuery(NOW + MINUTE - STORE_ORDER_READ_OVERLAP_MS) }]);
    // Order 2 was made before the automation started too: its first sweep is when it starts.
    expect(w.caseOf(1)).toBeNull();
    expect(w.caseOf(2)).toBeNull();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW + MINUTE, read_to: NOW + MINUTE });
    w.shop.put(order(3, NOW + 2 * MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.searches[1]).toEqual({ connection: 'shopify', query: shopifyChangedOrdersQuery(NOW + MINUTE - STORE_ORDER_READ_OVERLAP_MS) });
    expect(w.caseOf(3)).toMatchObject({
      dish_id: 'dsh_shop', rank: 'routine', state: 'open', chat_session_id: null,
      thread_key: aiAutomationStoreOrderCaseKey('shopify', 'gid://shopify/Order/3'),
      life: { playbook: 'store_order', state: 'paid', connection: 'shopify', name: '#1003', paid_at: NOW + 5 * MINUTE },
    });
    expect(w.notices).toEqual([]);
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW + MINUTE, read_to: NOW + 5 * MINUTE });
  });

  it('follows its order: sent, then cancelled or refunded, told once; a read that changes nothing writes nothing', async () => {
    const w = setup();
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.shop.put(order(2, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    w.shop.change(1, NOW + 6 * MINUTE, { displayFulfillmentStatus: 'FULFILLED' });
    w.shop.change(2, NOW + 6 * MINUTE, { displayFinancialStatus: 'VOIDED' });
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).toMatchObject({ state: 'open', life: { state: 'fulfilled', sent_at: NOW + 10 * MINUTE } });
    expect(w.caseOf(2)).toMatchObject({ state: 'closed', life: { state: 'cancelled' } });
    expect(w.notices).toEqual([{ dish_id: 'dsh_shop', case_id: w.caseOf(2)!.case_id,
      message: { title: 'AI automation: an order needs you', text: 'Order #1002 (GBP 45.00) was cancelled.' } }]);
    // Read again (the window reaches back), nothing changed: nothing stepped, nothing told.
    const steps = w.steps();
    w.at(NOW + 15 * MINUTE);
    await w.orders.sweep();
    expect(w.steps()).toBe(steps);
    expect(w.notices).toHaveLength(1);
    w.shop.change(1, NOW + 16 * MINUTE, { displayFinancialStatus: 'REFUNDED' });
    w.at(NOW + 20 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).toMatchObject({ state: 'closed', life: { state: 'refunded' } });
    expect(w.notices[1]!.message.text).toBe('Order #1001 (GBP 45.00) was refunded.');
    // With no days set, no order is read again for being late.
    w.at(NOW + 30 * DAY);
    await w.orders.sweep();
    expect(w.shop.reads).toEqual([]);
  });

  it('an order it could not follow keeps the window, and is followed at the next sweep', async () => {
    const w = setup();
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    const open = w.store.openStoreOrderCase;
    let fails = true;
    (w.store as { openStoreOrderCase: typeof open }).openStoreOrderCase = async (input) => {
      if (fails) throw new Error('the vault is locked');
      return open(input);
    };
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).toBeNull();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW });
    expect(w.logs.some((log) => log.message === 'ai automation: a store order was not followed')).toBe(true);
    fails = false;
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).not.toBeNull();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW + 10 * MINUTE });
  });

  it('closes a sent order\'s case quietly 30 days after it was sent, and still tells a refund after', async () => {
    const w = setup();
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE, { displayFulfillmentStatus: 'FULFILLED' }));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).toMatchObject({ state: 'open', life: { state: 'fulfilled', sent_at: NOW + 5 * MINUTE } });
    w.at(NOW + 5 * MINUTE + 30 * DAY - 1);
    await w.orders.sweep();
    expect(w.caseOf(1)).toMatchObject({ state: 'open' });
    w.at(NOW + 5 * MINUTE + 30 * DAY);
    await w.orders.sweep();
    expect(w.caseOf(1)).toMatchObject({ state: 'closed', life: { state: 'fulfilled', closed: true } });
    expect(w.notices).toEqual([]);
    w.shop.change(1, NOW + 31 * DAY, { displayFinancialStatus: 'REFUNDED' });
    w.at(NOW + 31 * DAY + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).toMatchObject({ state: 'closed', life: { state: 'refunded' } });
    expect(w.notices.map((n) => n.message.text)).toEqual(['Order #1001 (GBP 45.00) was refunded.']);
  });

  it('reads again an order whose days to send passed, tells the owner once, and reads it no more', async () => {
    const w = setup({ dishes: [{ dish_id: 'dsh_shop', recipe_id: 'shop-orders',
      ai_automation: { ...SETTINGS, store_orders: { send_within_days: 2 } } }] });
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.shop.put(order(2, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    // Order 2 is sent in time; it changed, so the sweep reads it as changed.
    w.shop.change(2, NOW + DAY, { displayFulfillmentStatus: 'FULFILLED' });
    w.at(NOW + 5 * MINUTE + 2 * DAY - 1);
    await w.orders.sweep();
    expect(w.shop.reads).toEqual([]);
    w.at(NOW + 5 * MINUTE + 2 * DAY);
    await w.orders.sweep();
    expect(w.shop.reads).toEqual([{ connection: 'shopify', order_id: 'gid://shopify/Order/1' }]);
    expect(w.notices.map((n) => n.message.text)).toEqual(['Order #1001 (GBP 45.00) is not sent yet, 2 days after it was paid.']);
    expect(w.caseOf(1)).toMatchObject({ state: 'open', life: { state: 'paid', late_told: true } });
    w.at(NOW + 3 * DAY);
    await w.orders.sweep();
    expect(w.shop.reads).toHaveLength(1);
    expect(w.notices).toHaveLength(1);
  });

  it('keeps a paid order with nothing to send out of the late reads while still following the order', async () => {
    const w = setup({ limits: { late_reads_per_sweep: 1 }, dishes: [{ dish_id: 'dsh_shop', recipe_id: 'shop-orders',
      ai_automation: { ...SETTINGS, store_orders: { send_within_days: 2 } } }] });
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE, { displayFulfillmentStatus: 'FULFILLMENT_NOT_REQUIRED' }));
    w.shop.put(order(2, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    w.shop.put(order(3, NOW + 6 * MINUTE));
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    w.at(NOW + DAY);
    await w.orders.sweep();
    // The first order never needed shipping. The second lost its last item just as it came due.
    w.shop.change(2, NOW + 2 * DAY, { displayFinancialStatus: 'PARTIALLY_REFUNDED', displayFulfillmentStatus: 'FULFILLMENT_NOT_REQUIRED' });
    w.at(NOW + 2 * DAY + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.notices.map(n => n.message.text)).toEqual(['Order #1003 (GBP 45.00) is not sent yet, 2 days after it was paid.']);
    expect(w.shop.reads.map(r => r.order_id)).toEqual(['gid://shopify/Order/3']);
    for (const n of [1, 2]) {
      expect(w.caseOf(n)).toMatchObject({ state: 'open', life: { state: 'paid', late_told: true } });
    }
    w.shop.change(1, NOW + 3 * DAY, { displayFinancialStatus: 'REFUNDED' });
    w.shop.change(2, NOW + 3 * DAY, { displayFulfillmentStatus: 'UNFULFILLED' });
    w.at(NOW + 3 * DAY + MINUTE);
    await w.orders.sweep();
    // A refund still matters. Adding items again does not restart the one late reminder.
    expect(w.notices.slice(1).map(n => n.message.text)).toEqual(['Order #1001 (GBP 45.00) was refunded.']);
  });

  it('reads again at most so many late orders a sweep, the rest at the next', async () => {
    const w = setup({ limits: { late_reads_per_sweep: 1 }, dishes: [{ dish_id: 'dsh_shop', recipe_id: 'shop-orders',
      ai_automation: { ...SETTINGS, store_orders: { send_within_days: 1 } } }] });
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.shop.put(order(2, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    // A sweep before they are due moves the read on: unchanged since, neither is read as changed again.
    w.at(NOW + DAY);
    await w.orders.sweep();
    w.at(NOW + 2 * DAY);
    await w.orders.sweep();
    expect(w.shop.reads).toHaveLength(1);
    w.at(NOW + 2 * DAY + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.reads.map((read) => read.order_id).sort()).toEqual(['gid://shopify/Order/1', 'gid://shopify/Order/2']);
    expect(w.notices).toHaveLength(2);
  });

  it('ranks an order over the owner\'s amount Important, from every read', async () => {
    const w = setup({ dishes: [{ dish_id: 'dsh_shop', recipe_id: 'shop-orders',
      ai_automation: { ...SETTINGS, store_orders: { important_over: { currency: 'GBP', amount: '40.00' } } } }] });
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.shop.put(order(2, NOW + MINUTE, { totalPriceSet: { shopMoney: { amount: '30.00', currencyCode: 'GBP' } } }));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)!.rank).toBe('important');
    expect(w.caseOf(2)!.rank).toBe('routine');
    // Part of it refunded, its total now under the amount: the floor's fact ended, and so did the floor.
    w.shop.change(1, NOW + 6 * MINUTE, { displayFinancialStatus: 'PARTIALLY_REFUNDED', totalPriceSet: { shopMoney: { amount: '35.00', currencyCode: 'GBP' } } });
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)!.rank).toBe('routine');
  });
});

describe('D-410 slice 12d, its second part — what one sweep reads', () => {
  it('reads every page of what changed, each from the last one\'s cursor', async () => {
    const w = setup();
    await w.orders.sweep();
    for (let n = 1; n <= 30; n += 1) w.shop.put(order(n, NOW + n * 1000));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.searches.slice(1).map((search) => search.after)).toEqual([undefined, 'c24']);
    for (let n = 1; n <= 30; n += 1) expect(w.caseOf(n), String(n)).not.toBeNull();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW + 5 * MINUTE });
  });

  it('a full last page is the last when Shopify says so: no window left to catch up on', async () => {
    const w = setup({ limits: { pages_per_sweep: 1 } });
    await w.orders.sweep();
    for (let n = 1; n <= 25; n += 1) w.shop.put(order(n, NOW + n * 1000));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.searches).toHaveLength(2);
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW + 5 * MINUTE });
  });

  it('more changed than it reads at once: it follows what it read, then reads the older window, then carries on', async () => {
    const w = setup({ limits: { pages_per_sweep: 1 } });
    await w.orders.sweep();
    for (let n = 1; n <= 30; n += 1) w.shop.put(order(n, NOW + n * 1000));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    // The newest 25 (orders 6 to 30) are followed; the window up to the oldest of them is read next.
    expect(w.caseOf(6)).not.toBeNull();
    expect(w.caseOf(5)).toBeNull();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW, catch_up_to: NOW + 6000 });
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.searches[2]!.query).toBe(shopifyChangedOrdersQuery(NOW - STORE_ORDER_READ_OVERLAP_MS, NOW + 6000));
    for (let n = 1; n <= 5; n += 1) expect(w.caseOf(n), String(n)).not.toBeNull();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW + 6000 });
    w.at(NOW + 15 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.searches[3]!.query).toBe(shopifyChangedOrdersQuery(NOW + 6000 - STORE_ORDER_READ_OVERLAP_MS));
    expect(w.logs.some((log) => log.message === 'ai automation: more of a store\'s orders changed than one sweep reads')).toBe(true);
  });

  it('a store it could not read keeps its window, and is said once until it reads again', async () => {
    const w = setup();
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.shop.fails = 'Shopify answered 503';
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW });
    expect(w.logs.filter((log) => log.message === 'ai automation: a store\'s orders are not read')).toEqual([
      { message: 'ai automation: a store\'s orders are not read',
        detail: { dish_id: 'dsh_shop', why: 'the store could not be read: Shopify answered 503' } },
    ]);
    w.shop.fails = undefined;
    w.at(NOW + 15 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).not.toBeNull();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW + 15 * MINUTE });
    // Read again, a failure is said again.
    w.shop.fails = 'Shopify answered 503';
    w.at(NOW + 20 * MINUTE);
    await w.orders.sweep();
    expect(w.logs.filter((log) => log.message === 'ai automation: a store\'s orders are not read')).toHaveLength(2);
  });
});

describe('D-410 slice 12d, what you see, its third step — the store an automation follows, as its sweep decides it', () => {
  it('its dish\'s store, else the one set up; one named and gone, none set up, or no pack: none, and why', () => {
    const w = setup({ setUp: ['shopify', 'shopify-eu'], dishes: [
      { dish_id: 'dsh_a', recipe_id: 'shop-orders', ai_automation: SETTINGS },
      { dish_id: 'dsh_eu', recipe_id: 'shop-orders', ai_automation: SETTINGS, connections: { shopify: 'shopify-eu' } },
      { dish_id: 'dsh_gone', recipe_id: 'shop-orders', ai_automation: SETTINGS, connections: { shopify: 'removed' } },
    ] });
    expect(w.orders.storeOf('dsh_a')).toEqual({ connection: 'shopify', shared: [], disputes: 'read' });
    expect(w.orders.storeOf('dsh_eu')).toEqual({ connection: 'shopify-eu', shared: [], disputes: 'read' });
    expect(w.orders.storeOf('dsh_gone')).toEqual({ none: 'gone' });
    expect(setup({ connection: undefined }).orders.storeOf('dsh_shop')).toEqual({ none: 'no_store' });
    expect(setup({ installed: false }).orders.storeOf('dsh_shop')).toEqual({ none: 'not_installed' });
    // Deciding logs nothing: the sweep says why it reads none.
    expect(w.logs).toEqual([]);
  });

  it('whether or not it is switched over or paused; the others are those that would read its store now', () => {
    const w = setup({ dishes: [
      { dish_id: 'dsh_today', recipe_id: 'shop-orders', ai_automation: { ...SETTINGS, switched_over: false } },
      { dish_id: 'dsh_a', recipe_id: 'shop-orders', ai_automation: SETTINGS },
      { dish_id: 'dsh_b', recipe_id: 'shop-orders', ai_automation: SETTINGS },
      { dish_id: 'dsh_paused', recipe_id: 'shop-orders', ai_automation: { ...SETTINGS, paused: true } },
      { dish_id: 'dsh_off', recipe_id: 'shop-orders', enabled: false, ai_automation: SETTINGS },
      { dish_id: 'dsh_desk', recipe_id: 'front-desk', ai_automation: SETTINGS },
    ] });
    expect(w.orders.storeOf('dsh_today')).toEqual({ connection: 'shopify', shared: ['dsh_a', 'dsh_b'], disputes: 'read' });
    expect(w.orders.storeOf('dsh_a')).toEqual({ connection: 'shopify', shared: ['dsh_b'], disputes: 'read' });
    expect(w.orders.storeOf('dsh_paused')).toEqual({ connection: 'shopify', shared: ['dsh_a', 'dsh_b'], disputes: 'read' });
    expect(w.orders.storeOf('dsh_off')).toEqual({ connection: 'shopify', shared: ['dsh_a', 'dsh_b'], disputes: 'read' });
  });

  it('why its last read failed, until a read does not', async () => {
    const w = setup();
    const search = w.shop.api.search;
    (w.shop.api as { search: StoreOrderReads['search'] }).search = async () => { throw new Error('Shopify said 401'); };
    await w.orders.sweep();
    expect(w.orders.storeOf('dsh_shop')).toEqual({ connection: 'shopify', shared: [], failed: 'Shopify said 401', disputes: 'read' });
    (w.shop.api as { search: StoreOrderReads['search'] }).search = search;
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.orders.storeOf('dsh_shop')).toEqual({ connection: 'shopify', shared: [], disputes: 'read' });
  });
});

describe('D-410 slice 12d, its drive — one sweep at a time', () => {
  it('a sweep asked for while one runs starts once it ends: their reads never overlap, and an order opens one case', async () => {
    const w = setup();
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    const search = w.shop.api.search;
    let open = 0;
    let most = 0;
    (w.shop.api as { search: StoreOrderReads['search'] }).search = async (connection, query, after) => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      try {
        return await search(connection, query, after);
      } finally {
        open -= 1;
      }
    };
    await Promise.all([w.orders.sweep(), w.orders.sweep(), w.orders.sweep()]);
    expect(most).toBe(1);
    expect(w.db.prepare(`SELECT COUNT(*) AS n FROM ai_automation_cases WHERE json_extract(life,'$.order_id')=?`)
      .get('gid://shopify/Order/1')).toEqual({ n: 1 });
    // One that fails lets the next run.
    (w.shop.api as { search: StoreOrderReads['search'] }).search = async () => { throw new Error('down'); };
    await w.orders.sweep();
    (w.shop.api as { search: StoreOrderReads['search'] }).search = search;
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.orders.storeOf('dsh_shop')).toEqual({ connection: 'shopify', shared: [], disputes: 'read' });
  });
});

describe('D-410 slice 12d, its second part — which automation reads which store', () => {
  it('the store its dish names, as a run of it reads it, else the one set up; a store two would read is read by neither', async () => {
    const w = setup({ dishes: [
      { dish_id: 'dsh_a', recipe_id: 'shop-orders', ai_automation: SETTINGS },
      { dish_id: 'dsh_b', recipe_id: 'shop-orders', ai_automation: SETTINGS },
      { dish_id: 'dsh_c', recipe_id: 'shop-orders', ai_automation: SETTINGS, connections: { shopify: 'shopify-eu', hubspot: 'crm' } },
    ] });
    await w.orders.sweep();
    expect(w.shop.searches.map((search) => search.connection)).toEqual(['shopify-eu']);
    expect(w.logs.filter((log) => log.message === 'ai automation: a store\'s orders are not read').map((log) => log.detail))
      .toEqual([
        { dish_id: 'dsh_a', why: 'another automation works the same store\'s orders: left to you' },
        { dish_id: 'dsh_b', why: 'another automation works the same store\'s orders: left to you' },
      ]);
  });

  it('reads nothing for one paused, off, not switched over, working mail, with no store, or naming one gone; nor while '
    + 'all are paused', async () => {
    const w = setup({ connection: undefined, setUp: ['one', 'two', 'three', 'four'], dishes: [
      { dish_id: 'dsh_paused', recipe_id: 'shop-orders', ai_automation: { ...SETTINGS, paused: true }, connections: { shopify: 'one' } },
      { dish_id: 'dsh_off', recipe_id: 'shop-orders', enabled: false, ai_automation: SETTINGS, connections: { shopify: 'two' } },
      { dish_id: 'dsh_today', recipe_id: 'shop-orders', ai_automation: { ...SETTINGS, switched_over: false }, connections: { shopify: 'three' } },
      { dish_id: 'dsh_mail', recipe_id: 'front-desk', ai_automation: SETTINGS, connections: { shopify: 'four' } },
      { dish_id: 'dsh_none', recipe_id: 'shop-orders', ai_automation: SETTINGS },
      // The store its dish names is gone: not the default's, which would be another store.
      { dish_id: 'dsh_gone', recipe_id: 'shop-orders', ai_automation: SETTINGS, connections: { shopify: 'removed' } },
    ] });
    await w.orders.sweep();
    expect(w.shop.searches).toEqual([]);
    expect(w.logs.map((log) => log.detail)).toEqual([
      { dish_id: 'dsh_paused', why: 'it is paused' },
      { dish_id: 'dsh_none', why: 'no store is set up, or several and none named' },
      { dish_id: 'dsh_gone', why: 'the store its dish names is not set up' },
    ]);
    // With a default set up, a dish naming one gone still reads nothing; one naming none reads the default.
    const fallback = setup({ setUp: ['shopify'], dishes: [
      { dish_id: 'dsh_none', recipe_id: 'shop-orders', ai_automation: SETTINGS },
      { dish_id: 'dsh_gone', recipe_id: 'shop-orders', ai_automation: SETTINGS, connections: { shopify: 'removed' } },
    ] });
    await fallback.orders.sweep();
    expect(fallback.shop.searches.map((search) => search.connection)).toEqual(['shopify']);
    const all = setup();
    all.paused = true;
    await all.orders.sweep();
    expect(all.shop.searches).toEqual([]);
  });

  it('reads the dish\'s store under the slot a run of it reads, not under another key', async () => {
    const w = setup({ slot: 'my-shop', dishes: [
      { dish_id: 'dsh_a', recipe_id: 'shop-orders', ai_automation: SETTINGS, connections: { 'my-shop': 'shopify-eu' } },
      { dish_id: 'dsh_b', recipe_id: 'shop-orders', ai_automation: SETTINGS, connections: { shopify: 'shopify-us' } },
    ] });
    await w.orders.sweep();
    expect(w.shop.searches.map((search) => search.connection).sort()).toEqual(['shopify', 'shopify-eu']);
  });

  it('reads nothing while Shopify\'s pack is not installed, and says so once', async () => {
    const w = setup({ installed: false });
    await w.orders.sweep();
    await w.orders.sweep();
    expect(w.logs).toEqual([{ message: 'ai automation: a store\'s orders are not read',
      detail: { dish_id: 'dsh_shop', why: 'Shopify\'s pack is not installed' } }]);
  });

  it('leaves another automation\'s case of an order to it', async () => {
    const w = setup({ dishes: [{ dish_id: 'dsh_shop', recipe_id: 'shop-orders', ai_automation: SETTINGS }] });
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    const held = w.caseOf(1)!;
    w.db.prepare('UPDATE ai_automation_cases SET dish_id=? WHERE case_id=?').run('dsh_other', held.case_id);
    w.shop.change(1, NOW + 6 * MINUTE, { displayFinancialStatus: 'VOIDED' });
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).toMatchObject({ dish_id: 'dsh_other', life: { state: 'paid' } });
    expect(w.notices).toEqual([]);
  });

  it('leaves the cases of a store it no longer reads: nothing of them is read on the store it reads now', async () => {
    const dishes: StoreOrderDish[] = [{ dish_id: 'dsh_shop', recipe_id: 'shop-orders',
      ai_automation: { ...SETTINGS, store_orders: { send_within_days: 1 } }, connections: { shopify: 'shopify' } }];
    const w = setup({ dishes });
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).not.toBeNull();
    dishes[0] = { ...dishes[0]!, connections: { shopify: 'shopify-eu' } };
    w.at(NOW + 3 * DAY);
    await w.orders.sweep();
    expect(w.shop.reads).toEqual([]);
    expect(w.caseOf(1)).toMatchObject({ state: 'open', life: { state: 'paid' } });
    expect(w.caseOf(1)!.life).not.toHaveProperty('late_told');
  });

  it('forgets how far it read when its dish is deleted', async () => {
    const w = setup();
    await w.orders.sweep();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).not.toBeNull();
    w.store.forgetDish('dsh_shop');
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toBeNull();
  });
});

describe('D-410 slice 12d, its second part — Shopify\'s reads, as the owner\'s own server makes them', () => {
  it('through its pack\'s order search and read, on the connection, as the owner; none while the pack lacks either', async () => {
    const calls: unknown[] = [];
    const manifest = { operations: { 'order.search': {}, 'order.read': {} } } as unknown as IngredientManifest;
    const reads = createShopifyStoreOrderReads({
      manifestOf: (slug) => (slug === 'shopify' ? manifest : undefined),
      readRecord: async (input) => { calls.push(input); return []; },
    })()!;
    await reads.search('shopify', "updated_at:>'x'", 'c24');
    await reads.search('shopify', "updated_at:>'x'");
    await reads.read('shopify', 'gid://shopify/Order/1');
    expect(calls).toEqual([
      { ingredient_id: 'shopify', operation_key: 'order.search', connection: 'shopify',
        args: { query: "updated_at:>'x'", after: 'c24' }, source: AI_AUTOMATION_STORE_ORDER_READ_SOURCE },
      { ingredient_id: 'shopify', operation_key: 'order.search', connection: 'shopify',
        args: { query: "updated_at:>'x'" }, source: AI_AUTOMATION_STORE_ORDER_READ_SOURCE },
      { ingredient_id: 'shopify', operation_key: 'order.read', connection: 'shopify',
        args: { id: 'gid://shopify/Order/1' }, source: AI_AUTOMATION_STORE_ORDER_READ_SOURCE },
    ]);
    expect(AI_AUTOMATION_STORE_ORDER_READ_SOURCE).toMatchObject({ channel: 'user', actor: 'user_self' });
    const half = { operations: { 'order.search': {} } } as unknown as IngredientManifest;
    expect(createShopifyStoreOrderReads({ manifestOf: () => half, readRecord: async () => [] })()).toBeUndefined();
    expect(createShopifyStoreOrderReads({ manifestOf: () => undefined, readRecord: async () => [] })()).toBeUndefined();
  });

  it('reads a search\'s page and an order from the envelope or the bare body, and pages as Shopify says', async () => {
    const node = order(1, NOW);
    const page = { data: { orders: { edges: [{ cursor: 'c0', node }], pageInfo: { hasNextPage: true, endCursor: 'c0' } } } };
    expect(shopifyOrderSearchPage({ status: 200, headers: {}, result: page })).toEqual({ edges: [{ cursor: 'c0', node }], more: true, end: 'c0' });
    expect(shopifyOrderSearchPage(page)).toEqual({ edges: [{ cursor: 'c0', node }], more: true, end: 'c0' });
    expect(shopifyOrderSearchPage({ result: { data: { orders: { edges: [] } } } })).toEqual({ edges: [] });
    expect(shopifyOrderSearchPage({ result: { data: { orders: { edges: [], pageInfo: { hasNextPage: false, endCursor: '' } } } } }))
      .toEqual({ edges: [], more: false });
    for (const not of [[], { result: [] }, { result: { data: {} } }, { result: { errors: [{ message: 'Throttled' }] } }, null]) {
      expect(shopifyOrderSearchPage(not), JSON.stringify(not)).toBeNull();
    }
    expect(shopifyOrderReadOf({ status: 200, result: { data: { order: node } } })).toBe(node);
    expect(shopifyOrderReadOf({ data: { order: null } })).toBeNull();
    expect(shopifyOrderReadOf(node)).toBeUndefined();
    // A sweep reads either: the bare body here.
    const w = setup({ dishes: [] });
    const bare: StoreOrderReads = {
      search: async (connection, query, after) => ((await w.shop.api.search(connection, query, after)) as { result: unknown }).result,
      read: async (connection, order_id) => ((await w.shop.api.read(connection, order_id)) as { result: unknown }).result,
    };
    const orders = createAiAutomationStoreOrders({
      store: w.store, dishes: () => [{ dish_id: 'dsh_shop', recipe_id: 'shop-orders',
        ai_automation: { ...SETTINGS, store_orders: { send_within_days: 1 } } }],
      worksOf: () => 'store_orders', defaultConnection: () => 'shopify', reads: () => bare, isPaused: () => false,
      notice: async (notice) => { w.notices.push(notice); }, now: w.now, ownerTimeZone: () => 'UTC',
    });
    await orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await orders.sweep();
    expect(w.caseOf(1)).not.toBeNull();
    w.at(NOW + DAY);
    await orders.sweep();
    w.at(NOW + 2 * DAY);
    await orders.sweep();
    expect(w.shop.reads).toEqual([{ connection: 'shopify', order_id: 'gid://shopify/Order/1' }]);
    expect(w.notices.map((n) => n.message.text)).toEqual(['Order #1001 (GBP 45.00) is not sent yet, 1 day after it was paid.']);
  });

  it('a search answered with no page of orders keeps the window', async () => {
    const w = setup();
    await w.orders.sweep();
    const answer = w.shop.api.search;
    (w.shop.api as { search: StoreOrderReads['search'] }).search = async () => ({ status: 200, result: { errors: [{ message: 'Throttled' }] } });
    w.shop.put(order(1, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.store.storeOrderReadsOf('dsh_shop', 'shopify')).toEqual({ since: NOW, read_to: NOW });
    expect(w.logs.at(-1)).toEqual({ message: 'ai automation: a store\'s orders are not read',
      detail: { dish_id: 'dsh_shop', why: 'the store could not be read: the store\'s answer is not a page of orders' } });
    (w.shop.api as { search: StoreOrderReads['search'] }).search = answer;
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).not.toBeNull();
  });

  it('is composed as recued serve composes it: on D-320\'s connection for Shopify\'s catalog', () => {
    const composed = aiAutomationStoreOrdersInputs({
      executeDeps: () => ({}) as never,
      manifestOf: () => undefined,
    });
    expect(composed.storeOrders?.reads()).toBeUndefined();
    expect(composed.storeOrders?.defaultConnection()).toBeUndefined();
  });
});

describe('D-410 ruling 33 — Shopify Payments\' disputes, read by the sweep', () => {
  const disputedOf = (w: ReturnType<typeof setup>) => w.notices.filter((notice) => notice.message.text.includes('disputed'));
  /** The sweep started, and order 1 paid since and followed. */
  const following = async () => {
    const w = setup();
    await w.orders.sweep();
    w.shop.put(order(1, NOW + MINUTE));
    w.at(NOW + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)).not.toBeNull();
    return w;
  };

  it('an open dispute of an order it follows tells its case once: Important, saying when the response is due; Critical once '
    + 'that is within 3 days; ended when Shopify no longer has it open', async () => {
    const w = await following();
    w.shop.dispute(1, 1, { evidenceDueBy: iso(NOW + 10 * DAY) });
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.disputeSearches.at(-1)).toEqual({ connection: 'shopify', query: 'status:needs_response OR status:under_review' });
    expect(w.caseOf(1)).toMatchObject({ rank: 'important', life: { dispute: { due_at: NOW + 10 * DAY } } });
    const due = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(NOW + 10 * DAY);
    expect(disputedOf(w).map((notice) => notice.message.text))
      .toEqual([`Order #1001 (GBP 45.00): its payment is disputed, and the response is due by ${due}.`]);
    // Read again: nothing more said.
    w.at(NOW + 15 * MINUTE);
    await w.orders.sweep();
    expect(disputedOf(w)).toHaveLength(1);
    // Its response due within 3 days: Critical, and still nothing more said.
    w.at(NOW + 8 * DAY);
    await w.orders.sweep();
    expect(w.caseOf(1)!.rank).toBe('critical');
    expect(disputedOf(w)).toHaveLength(1);
    // Won: no longer open, so the case reads its order again saying none is, and its floor goes with it.
    w.shop.dispute(1, 1, { status: 'WON', evidenceDueBy: iso(NOW + 10 * DAY) });
    w.at(NOW + 8 * DAY + 5 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)!.life).not.toHaveProperty('dispute');
    expect(w.caseOf(1)!.rank).toBe('routine');
  });

  it('an order read that says nothing of a dispute keeps it, and its rank', async () => {
    const w = await following();
    w.shop.dispute(1, 1);
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)!.rank).toBe('important');
    w.shop.change(1, NOW + 11 * MINUTE, { displayFulfillmentStatus: 'FULFILLED' });
    w.shop.disputes.clear();
    w.shop.denied = true;
    w.at(NOW + 15 * MINUTE);
    await w.orders.sweep();
    // Its order read found it sent; no dispute read said it ended.
    expect(w.caseOf(1)).toMatchObject({ rank: 'important', life: { state: 'fulfilled', dispute: {} } });
  });

  it('a dispute of an order it does not follow, of another automation\'s case, or naming no order tells nothing', async () => {
    const w = await following();
    w.shop.dispute(2, 9);
    w.shop.dispute(3, 1, { order: null });
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(disputedOf(w)).toEqual([]);
    expect(w.caseOf(1)!.life).not.toHaveProperty('dispute');
    w.db.prepare('UPDATE ai_automation_cases SET dish_id=? WHERE case_id=?').run('dsh_other', w.caseOf(1)!.case_id);
    w.shop.dispute(4, 1);
    w.at(NOW + 15 * MINUTE);
    await w.orders.sweep();
    expect(w.caseOf(1)!.life).not.toHaveProperty('dispute');
  });

  it('a store whose app does not grant the access: said once, none read, and its page says so; granted, read', async () => {
    const w = await following();
    w.shop.dispute(1, 1);
    w.shop.denied = true;
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    w.at(NOW + 15 * MINUTE);
    await w.orders.sweep();
    expect(w.logs.filter((log) => log.message === 'ai automation: a store\'s disputes are not read')).toHaveLength(1);
    expect(w.orders.storeOf('dsh_shop')).toMatchObject({ disputes: 'not_granted' });
    expect(w.caseOf(1)!.life).not.toHaveProperty('dispute');
    w.shop.denied = false;
    w.at(NOW + 20 * MINUTE);
    await w.orders.sweep();
    expect(w.orders.storeOf('dsh_shop')).toMatchObject({ disputes: 'read' });
    expect(w.caseOf(1)!.life).toMatchObject({ dispute: {} });
  });

  it('a pack version that reads no dispute: none asked, and its page says so', async () => {
    const w = setup({ disputes: false });
    await w.orders.sweep();
    expect(w.shop.disputeSearches).toEqual([]);
    expect(w.orders.storeOf('dsh_shop')).toMatchObject({ disputes: 'outdated' });
  });

  it('its open disputes paged as Shopify says', async () => {
    const w = await following();
    for (let n = 1; n <= 30; n += 1) w.shop.dispute(n, n === 30 ? 1 : 100 + n);
    w.at(NOW + 10 * MINUTE);
    await w.orders.sweep();
    expect(w.shop.disputeSearches.slice(-2).map((search) => search.after)).toEqual([undefined, 'd24']);
    expect(w.caseOf(1)!.life).toMatchObject({ dispute: {} });
  });

  it('one dispute as Shopify answers it, and a page of them; an answer saying the access is not granted throws so', () => {
    expect(shopifyDisputeOf({ id: 'gid://shopify/ShopifyPaymentsDispute/1', status: 'UNDER_REVIEW', evidenceDueBy: iso(NOW),
      order: { id: 'gid://shopify/Order/7', name: '#1007' } }))
      .toEqual({ dispute_id: 'gid://shopify/ShopifyPaymentsDispute/1', order_id: 'gid://shopify/Order/7', open: true, due_at: NOW });
    expect(shopifyDisputeOf({ id: 'x', status: 'LOST', evidenceDueBy: null, order: { id: 'gid://shopify/Order/7' } }))
      .toEqual({ dispute_id: 'x', order_id: 'gid://shopify/Order/7', open: false });
    for (const bad of [null, { id: 'x', status: 'WON' }, { id: 'x', order: { id: 'gid://shopify/Order/7' } },
      { status: 'WON', order: { id: 'gid://shopify/Order/7' } }]) {
      expect(shopifyDisputeOf(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(shopifyDisputeSearchPage({ status: 200, result: { data: { disputes: { edges: [], pageInfo: { hasNextPage: false } } } } }))
      .toEqual({ edges: [], more: false });
    expect(shopifyDisputeSearchPage({ result: { data: { orders: { edges: [] } } } })).toBeNull();
    expect(() => shopifyDisputeSearchPage({ result: { data: { disputes: null }, errors: [{ message: 'Access denied for disputes'
      + ' field.', extensions: { code: 'ACCESS_DENIED' } }] } })).toThrow('does not grant read_shopify_payments_disputes');
  });
});

