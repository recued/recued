/** D-443 — customers who come back, and a one-time pass whose money went back.
 *
 *  Each subscription has an access of its own, with its own key: a former subscriber who
 *  subscribes again gets a new one, and what is still said of the old one can't reach it.
 *  A one-time pass bought again adds its whole length to the key the buyer already has,
 *  once per paid order.
 *
 *  Every store is the real one over one real database, the orders included. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONTRACT_DEFINITION_SCOPE, type ContractDefinition, type SellerCustomer, type SellerOrder } from '@recued/contracts';

import { createChatInboundTokenStore, ensureChatInboundTokenSchema, type ChatInboundTokenStore } from '../../storage/chat-inbound-token-store.js';
import { createContractGrantEntryStore } from '../../storage/contract-grant-entry-store.js';
import { createContractStore, type ContractStore } from '../../storage/contract-store.js';
import { createSellerClaimStore, type SellerClaimStore } from '../../storage/seller-claim-store.js';
import { createSellerOrderStore, type SellerOrderStore } from '../../storage/seller-order-store.js';
import { createSellerStore, type SellerStore } from '../../storage/seller-store.js';
import {
  createSellerCustomerAccessLifecycle,
  type SellerCustomerAccessIssueInput,
  type SellerCustomerAccessIssueResult,
  type SellerCustomerAccessLifecycle,
  type SellerCustomerAccessLifecycleDeps,
} from '../customer-access-lifecycle.js';

const T0 = 1_900_000_000_000;
const DAY = 24 * 60 * 60_000;
const DOOR = 'door_mcp';
const TEMPLATE = 'ct_template';
const OFFER = 'offer_pass';
const PLAN_OFFER = 'offer_plan';
const ANA = 'ana@example.com';

let db: Database.Database;
let clock: number;
let contracts: ContractStore;
let store: SellerStore;
let orders: SellerOrderStore;
let tokens: ChatInboundTokenStore;
let claims: SellerClaimStore;
let lifecycle: SellerCustomerAccessLifecycle;
let seq: number;

const lifecycleWith = (over: Partial<SellerCustomerAccessLifecycleDeps> = {}): SellerCustomerAccessLifecycle =>
  createSellerCustomerAccessLifecycle({
    sellerStore: store,
    contractStore: contracts,
    grantEntryStore: createContractGrantEntryStore(contracts),
    inboundTokenStore: tokens,
    sellerClaimStore: claims,
    orderStore: orders,
    buildClaimPayload: ({ bearer_plaintext }) => ({
      bearer_plaintext, mcp_url: 'https://seller.example/mcp', llm_gateway_base_url: null, llm_gateway_model_alias: null,
    }),
    mintedBy: 'seller:d443-test',
    now: () => clock,
    transaction: (fn) => contracts.transaction(fn),
    ...over,
  });

const tier = (entitlement_key: string, lifecycle_source: 'manual' | 'paddle', days: number | null, display_name: string) =>
  store.upsertTier({
    tier_id: `tier_${entitlement_key}`, door_id: DOOR, lifecycle_source, entitlement_key, display_name,
    template_contract_id: TEMPLATE, usage_policy_json: {}, pass_duration_seconds: days === null ? null : days * 86_400, now: clock,
  });

/** An order for a pass, as far along as `phase` says; paid before anything but `cancelled`. */
const order = (
  entitlement_key = 'week', phase: SellerOrder['phase'] = 'fulfilling', provider = 'stripe', offer_id = OFFER,
): SellerOrder => {
  seq += 1;
  const opened = orders.openOrder({
    offer_id, origin_kind: 'reception_submission', origin_ref: `submission_${seq}`, entitlement_key, now: clock,
  });
  const move = (from: SellerOrder, next_phase: SellerOrder['phase']): SellerOrder => orders.transitionOrder({
    order_key: from.order_key, expected_revision: from.revision, next_phase, now: clock,
  }).order;
  if (phase === 'cancelled') return move(opened.order, 'cancelled');
  const session = `cs_test_${seq}`;
  const attached = orders.attachOrderPayment({
    order_key: opened.order.order_key, expected_revision: opened.order.revision,
    provider, provider_session_id: session, now: clock,
  });
  if (phase === 'awaiting_payment') return attached.order;
  const paid = orders.confirmOrderPayment({
    order_key: opened.order.order_key, expected_revision: attached.order.revision,
    evidence: {
      provider, provider_session_id: session, provider_payment_id: `pi_test_${seq}`,
      client_reference_id: opened.correlation.client_reference_id, payment_status: 'paid', amount_total: 900, currency: 'USD',
    },
    now: clock,
  }).order;
  if (phase === 'paid') return paid;
  if (phase !== 'refunded') return move(phase === 'fulfilling' ? paid : move(paid, 'fulfilling'), phase);
  return orders.confirmOrderRefund({
    order_key: paid.order_key, expected_revision: paid.revision,
    evidence: {
      provider: 'stripe', provider_payment_id: `pi_test_${seq}`, refund_status: 'succeeded', amount_refunded: 900, currency: 'USD',
    },
    now: clock,
  }).order;
};

/** An order for a subscription's first period. */
const planOrder = (entitlement_key = 'plan', phase: SellerOrder['phase'] = 'fulfilling', provider = 'paddle'): SellerOrder =>
  order(entitlement_key, phase, provider, PLAN_OFFER);

const pass = (order_key: string | undefined, over: Partial<SellerCustomerAccessIssueInput> = {}): SellerCustomerAccessIssueResult =>
  lifecycle.issueCustomer({
    lifecycle_source: 'manual', door_id: DOOR, source_customer_id: ANA, email: ANA, entitlement_key: 'week',
    ...(order_key === undefined ? {} : { order_key }), ...over,
  });
const subscribe = (external_subscription_id: string | undefined, over: Partial<SellerCustomerAccessIssueInput> = {}) =>
  lifecycle.issueCustomer({
    lifecycle_source: 'paddle', door_id: DOOR, source_customer_id: 'ctm_ana', email: ANA, entitlement_key: 'plan',
    current_period_end: clock + 30 * DAY, source_status: 'active',
    ...(external_subscription_id === undefined ? {} : { external_subscription_id }), ...over,
  });
const paddleBuyer = { lifecycle_source: 'paddle', door_id: DOOR, source_customer_id: 'ctm_ana' } as const;
const end = (external_subscription_id: string): SellerCustomer =>
  lifecycle.closeCustomer({ ...paddleBuyer, external_subscription_id, reason: 'cancelled', source_status: 'canceled' });

const reread = (of: SellerCustomer | SellerCustomerAccessIssueResult): SellerCustomer =>
  store.getCustomer('customer' in of ? of.customer.customer_id : of.customer_id)!;
const link = (issued: SellerCustomerAccessIssueResult) => claims.consume(issued.issued_claim!.claim_secret, clock).status;
const keyWorks = (issued: SellerCustomerAccessIssueResult): boolean => {
  const token = tokens.getTokenById(issued.issued_token!.record.token_id)!;
  const contract = contracts.get(CONTRACT_DEFINITION_SCOPE, [token.contract_id!])!.value as ContractDefinition;
  return token.revoked_at === null && contract.revoked_at == null;
};
const handle = (customer: SellerCustomer) => tokens.getTokenById(reread(customer).inbound_token_id!)!.peer_handle;
/** Everything a refused request must leave as it was. */
const everything = () => JSON.stringify([
  store.listCustomers(), orders.listOrders(), tokens.listTokens(), db.prepare('SELECT * FROM seller_customer_claims').all(),
]);
const refused = (attempt: () => unknown, words: string | RegExp): void => {
  const before = everything();
  expect(attempt).toThrow(words);
  expect(everything()).toBe(before);
};

beforeEach(() => {
  db = new Database(':memory:');
  clock = T0;
  seq = 0;
  contracts = createContractStore(db, { now: () => clock });
  ensureChatInboundTokenSchema(db);
  tokens = createChatInboundTokenStore(db);
  store = createSellerStore(db);
  claims = createSellerClaimStore(db);
  orders = createSellerOrderStore(db);
  lifecycle = lifecycleWith();
  contracts.put(CONTRACT_DEFINITION_SCOPE, [TEMPLATE], {
    contract_id: TEMPLATE, minted_at: T0, minted_by: 'owner:test', display_name: 'Template',
    scope: { operation_ids: [`${TEMPLATE}.op`] }, door_types: ['mcp'], grant_kind: 'customer_template',
  } satisfies ContractDefinition);
  tier('plan', 'paddle', null, 'Plan');
  tier('plan-pro', 'paddle', null, 'Plan Pro');
  tier('week', 'manual', 7, 'Week pass');
  tier('life', 'manual', null, 'Lifetime');
  store.ensureOffer({
    offer_id: OFFER, kind: 'access', display_name: 'Pass', description: 'Access', pricing_kind: 'fixed', amount_minor: 900,
    currency: 'USD', fulfillment_recipe_id: 'issue-pass-for-paid-order', fulfillment_config: { entitlement_key: 'week' }, now: clock,
  });
  store.ensureOffer({
    offer_id: PLAN_OFFER, kind: 'access', display_name: 'Plan', description: 'Access', pricing_kind: 'recurring', amount_minor: 900,
    currency: 'USD', now: clock,
  });
  for (const offer_id of [OFFER, PLAN_OFFER]) store.transitionOfferState({
    offer_id, expected_state: 'draft', expected_updated_at: clock, next_state: 'active', now: clock,
  });
});

afterEach(() => { db.close(); });

describe('subscriptions', () => {
  it('a former subscriber who subscribes again gets a new access, key and link, and the old one stays closed', () => {
    const old = subscribe('sub_old');
    expect(link(old)).toBe('claimed');
    end('sub_old');
    clock += 40 * DAY;

    const back = subscribe('sub_new');
    expect(back.result).toBe('created');
    expect(back.customer).toMatchObject({ external_subscription_id: 'sub_new', access_state: 'active', current_period_end: clock + 30 * DAY });
    expect(back.customer.customer_id).not.toBe(old.customer.customer_id);
    expect([keyWorks(old), keyWorks(back), link(back)]).toEqual([false, true, 'claimed']);
    expect(reread(old)).toMatchObject({ access_state: 'closed', external_subscription_id: 'sub_old' });

    // The run that comes again for the same purchase gives nothing more.
    const again = subscribe('sub_new');
    expect([again.result, again.issued_token, again.issued_claim]).toEqual(['extended', null, null]);
    // The old subscription's own late event opens nothing.
    refused(() => subscribe('sub_old'), `extend cannot modify closed customer '${old.customer.customer_id}'`);
    expect(store.listCustomers()).toHaveLength(2);
  });

  it('two at once are two accesses, and what is said of one leaves the other alone', () => {
    const first = subscribe('sub_1');
    const second = subscribe('sub_2');
    expect(second.result).toBe('created');
    // One live key per name is a database rule, so the second has a name of its own, and keeps it.
    expect(handle(first.customer)).toBe(`seller:paddle:${DOOR}:ctm_ana`);
    expect(handle(second.customer)).toBe(`seller:paddle:${DOOR}:ctm_ana:${second.customer.customer_id}`);
    lifecycle.reissueCustomerToken({ customer_id: first.customer.customer_id });
    lifecycle.reissueCustomerToken({ ...paddleBuyer, external_subscription_id: 'sub_2' });
    expect(handle(first.customer)).toBe(`seller:paddle:${DOOR}:ctm_ana`);
    expect(handle(second.customer)).toBe(`seller:paddle:${DOOR}:ctm_ana:${second.customer.customer_id}`);

    const untouched = reread(second);
    lifecycle.extendCustomer({ ...paddleBuyer, external_subscription_id: 'sub_1', current_period_end: T0 + 90 * DAY });
    lifecycle.swapCustomerTier({ ...paddleBuyer, external_subscription_id: 'sub_1', entitlement_key: 'plan-pro' });
    expect(reread(first)).toMatchObject({ current_period_end: T0 + 90 * DAY, tier_id: 'tier_plan-pro' });
    end('sub_1');
    expect(reread(first).access_state).toBe('closed');
    expect(reread(second)).toEqual(untouched);
  });

  it('⛔ a late cancellation or refund of the old one can’t take the access they have just paid for', () => {
    subscribe('sub_old');
    end('sub_old');
    const back = subscribe('sub_new');
    const now = reread(back);
    // By name it is the closed one again; without a name it is refused, in words that say what to do.
    end('sub_old');
    expect(reread(back)).toEqual(now);
    refused(
      () => lifecycle.closeCustomer({ ...paddleBuyer, reason: 'refunded' }),
      `paddle/${DOOR}/ctm_ana has had more than one subscription here, so say which with external_subscription_id or customer_id`,
    );
    // A subscription nobody was given access for closes nothing.
    refused(() => end('sub_other'), `customer not found for paddle/${DOOR}/ctm_ana with subscription 'sub_other'`);
    // …and an access named by its own ID must be that subscription's.
    refused(
      () => lifecycle.closeCustomer({ customer_id: now.customer_id, external_subscription_id: 'sub_old', reason: 'refunded' }),
      `customer_id '${now.customer_id}' does not match external_subscription_id 'sub_old'`,
    );
    end('sub_new');
    expect(reread(back).access_state).toBe('closed');
  });

  it('for a buyer with one subscription, a request that names none goes on as before', () => {
    const only = subscribe('sub_1');
    lifecycle.extendCustomer({ ...paddleBuyer, current_period_end: T0 + 60 * DAY });
    expect(reread(only).current_period_end).toBe(T0 + 60 * DAY);
    expect(lifecycle.closeCustomer({ ...paddleBuyer, reason: 'refunded' }).access_state).toBe('closed');
    expect(lifecycle.closeCustomer({ ...paddleBuyer, reason: 'refunded' }).customer_id).toBe(only.customer.customer_id);
    // A recipe from before, which names none, is refused for a closed one as it always was.
    refused(() => subscribe(undefined), 'extend cannot modify closed customer');
  });

  it('an access given without naming its subscription is the first one’s that does', () => {
    const unnamed = subscribe(undefined);
    expect(unnamed.customer.external_subscription_id).toBeNull();
    const named = subscribe('sub_1');
    expect([named.result, named.customer.customer_id, named.customer.external_subscription_id])
      .toEqual(['extended', unnamed.customer.customer_id, 'sub_1']);
    expect(subscribe('sub_2').result).toBe('created');
    // Now nobody can tell which of the two is meant.
    refused(() => subscribe(undefined), `paddle/${DOOR}/ctm_ana has 2 open accesses here, so say which with external_subscription_id`);
    refused(() => lifecycle.extendCustomer({ ...paddleBuyer, current_period_end: T0 + 99 * DAY }), 'has 2 open accesses here');
  });
});

describe('a one-time pass paid for again', () => {
  it('adds its whole length to what is left, once per order, and the key stays', () => {
    const first = order();
    const bought = pass(first.order_key);
    expect([bought.result, bought.customer.current_period_end, link(bought)]).toEqual(['created', T0 + 7 * DAY, 'claimed']);
    expect(orders.getOrder(first.order_key)!.customer_id).toBe(bought.customer.customer_id);

    clock = T0 + 5 * DAY;
    const second = order();
    const again = pass(second.order_key);
    expect([again.result, again.issued_token, again.issued_claim]).toEqual(['extended', null, null]);
    expect(again.customer).toMatchObject({ customer_id: bought.customer.customer_id, current_period_end: T0 + 14 * DAY });
    expect(keyWorks(bought)).toBe(true);
    expect(orders.getOrder(second.order_key)!.customer_id).toBe(bought.customer.customer_id);
    expect(store.customerStamps(bought.customer.customer_id)!.period_set_by).toBe('package');

    // Either order's run again, at any time, gives no more time.
    clock = T0 + 6 * DAY;
    for (const key of [first.order_key, second.order_key]) expect(pass(key).result).toBe('extended');
    expect(reread(bought).current_period_end).toBe(T0 + 14 * DAY);
  });

  it('counts from today when the pass has already ended, and its grace with it', () => {
    const bought = pass(order().order_key);
    link(bought);
    clock = T0 + 20 * DAY;
    expect(pass(order().order_key).customer).toMatchObject({
      customer_id: bought.customer.customer_id, access_state: 'active',
      current_period_end: T0 + 27 * DAY, grace_until: T0 + 30 * DAY,
    });
  });

  it('⛔ never shortens: an access without an end keeps none, and a package without a length takes the end away', () => {
    const open = pass(undefined, { current_period_end: null });
    link(open);
    expect(pass(order().order_key).customer.current_period_end).toBeNull();

    const dated = pass(undefined, { entitlement_key: 'life', current_period_end: T0 + DAY, former_customer_may_return: true, source_customer_id: 'bo' });
    link(dated);
    const life = pass(order('life').order_key, { entitlement_key: 'life', source_customer_id: 'bo' });
    expect(life.customer).toMatchObject({ customer_id: dated.customer.customer_id, current_period_end: null, grace_until: null });
  });

  it('replaces a link nobody ever opened, so the buyer has one that works', () => {
    const bought = pass(order().order_key);
    clock = T0 + 3 * DAY;
    const second = order();
    const again = pass(second.order_key);
    expect(again.result).toBe('extended');
    expect(again.customer).toMatchObject({ customer_id: bought.customer.customer_id, current_period_end: T0 + 14 * DAY });
    expect([keyWorks(bought), link(bought), keyWorks(again)]).toEqual([false, 'revoked', true]);

    // While the order is being delivered a second run makes the link again; once it is complete, or opened, none.
    const retry = pass(second.order_key);
    expect([link(again), link(retry), retry.customer.current_period_end]).toEqual(['revoked', 'claimed', T0 + 14 * DAY]);
    expect(pass(second.order_key).issued_claim).toBeNull();
  });

  it('a complete order’s second run sends nothing, although its link was never opened', () => {
    const paid = order();
    const bought = pass(paid.order_key);
    const linked = orders.getOrder(paid.order_key)!;
    orders.transitionOrder({ order_key: paid.order_key, expected_revision: linked.revision, next_phase: 'complete', now: clock });
    expect(pass(paid.order_key)).toEqual({ result: 'extended', customer: bought.customer, issued_token: null, issued_claim: null });
    expect([keyWorks(bought), link(bought)]).toEqual([true, 'claimed']);
  });

  it('another package, or the same after its access was closed, is a purchase of its own', () => {
    const week = pass(order().order_key);
    const life = pass(order('life').order_key, { entitlement_key: 'life' });
    expect([life.result, life.customer.current_period_end]).toEqual(['created', null]);
    expect(reread(week)).toEqual(week.customer);
    expect(keyWorks(week)).toBe(true);

    lifecycle.closeCustomer({ customer_id: week.customer.customer_id, reason: 'refunded' });
    const back = pass(order().order_key);
    expect([back.result, back.customer.current_period_end]).toEqual(['created', T0 + 7 * DAY]);
    expect(reread(week).access_state).toBe('closed');
    expect(new Set([week, life, back].map((r) => r.customer.customer_id)).size).toBe(3);
  });

  it('⛔ gives nothing for an order that is not paid, was ended, sold something else or is somebody else’s', () => {
    const mine = order();
    const bought = pass(mine.order_key);
    const words = (of: SellerOrder) => `order ${of.order_handle} is '${of.phase}', so no access is given for it`;
    for (const phase of ['awaiting_payment', 'cancelled', 'refunded', 'failed', 'ambiguous'] as const) {
      const other = order('week', phase);
      refused(() => pass(other.order_key), words(other));
    }
    // Complete without a customer: the owner settled it another way.
    const settled = order('week', 'complete');
    refused(() => pass(settled.order_key), words(settled));
    const life = order('life');
    refused(() => pass(life.order_key), `order ${life.order_handle} did not sell 'week'`);
    refused(() => pass('ord:nothing:here'), "order 'ord:nothing:here' does not exist");
    refused(() => pass(mine.order_key, { source_customer_id: 'bo@example.com' }), `order ${mine.order_handle} already belongs to another customer`);
    // Its access was taken back since: the old order does not open it again.
    lifecycle.closeCustomer({ customer_id: bought.customer.customer_id, reason: 'refunded' });
    refused(() => pass(mine.order_key), `order ${mine.order_handle} cannot modify closed customer '${bought.customer.customer_id}'`);
  });

  it('an order is given only where there are orders', () => {
    const paid = order();
    lifecycle = lifecycleWith({ orderStore: undefined });
    refused(() => pass(paid.order_key), 'order_key cannot be used here: there are no orders');
  });

  it('⛔ the order and the time are written together: a failed link leaves neither', () => {
    const paid = order();
    const later = order();
    const failing = lifecycleWith({
      orderStore: { ...orders, linkOrderCustomer: () => { throw new Error('disk full'); } },
    });
    const working = lifecycle;
    lifecycle = failing;
    refused(() => pass(paid.order_key), 'disk full');
    lifecycle = working;
    pass(paid.order_key);
    lifecycle = failing;
    refused(() => pass(later.order_key), 'disk full');
    lifecycle = working;
    expect(pass(later.order_key).customer.current_period_end).toBe(T0 + 14 * DAY);
  });
});

describe('a plan whose first order was paid', () => {
  const customerOf = (of: SellerOrder) => orders.getOrder(of.order_key)!.customer_id;

  it('the order is linked to the access its subscription gets, with the access itself, and a second run gives no more', () => {
    const paid = planOrder();
    const bought = subscribe('sub_1', { order_key: paid.order_key });
    expect(bought.result).toBe('created');
    expect(customerOf(paid)).toBe(bought.customer.customer_id);

    const again = subscribe('sub_1', { order_key: paid.order_key });
    expect(again).toMatchObject({ result: 'extended', issued_token: null, issued_claim: null,
      customer: { customer_id: bought.customer.customer_id, current_period_end: bought.customer.current_period_end } });
    expect([keyWorks(bought), link(bought)]).toEqual([true, 'claimed']);
  });

  it('a subscription that had its access already takes the order too', () => {
    const had = subscribe('sub_1');
    const paid = planOrder();
    expect(subscribe('sub_1', { order_key: paid.order_key }).customer.customer_id).toBe(had.customer.customer_id);
    expect(customerOf(paid)).toBe(had.customer.customer_id);
  });

  it('⛔ goes only with the subscription it bought: not without one, not through another provider, not for a pass, another plan or nothing paid', () => {
    const only = (of: SellerOrder) => `order ${of.order_handle} can only be given with the subscription it bought, named with external_subscription_id`;
    const mine = planOrder(), elsewhere = planOrder('plan', 'fulfilling', 'stripe'), week = order('plan', 'fulfilling', 'paddle');
    refused(() => subscribe(undefined, { order_key: mine.order_key }), only(mine));
    for (const other of [elsewhere, week]) refused(() => subscribe('sub_1', { order_key: other.order_key }), only(other));
    const pro = planOrder('plan-pro'), unpaid = planOrder('plan', 'awaiting_payment');
    refused(() => subscribe('sub_1', { order_key: pro.order_key }), `order ${pro.order_handle} did not sell 'plan'`);
    refused(() => subscribe('sub_1', { order_key: unpaid.order_key }), `order ${unpaid.order_handle} is 'awaiting_payment', so no access is given for it`);
    // Given to one customer, it is nobody else's.
    subscribe('sub_1', { order_key: mine.order_key });
    refused(() => subscribe('sub_2', { order_key: mine.order_key, source_customer_id: 'ctm_bo' }), /already/u);
  });

  it('⛔ the order and the access are written together: an order that cannot be linked leaves neither', () => {
    const paid = planOrder();
    lifecycle = lifecycleWith({ orderStore: { ...orders, linkOrderCustomer: () => { throw new Error('disk full'); } } });
    refused(() => subscribe('sub_1', { order_key: paid.order_key }), 'disk full');
  });
});

describe('a one-time pass whose money went back', () => {
  /** What the refund recipe does: the order marked first, then the access it gave closed. */
  const refund = (of: SellerOrder): SellerCustomer => {
    const now = orders.getOrder(of.order_key)!;
    orders.confirmOrderRefund({
      order_key: of.order_key, expected_revision: now.revision, now: clock,
      evidence: { provider: 'stripe', provider_payment_id: now.provider_payment_id!, refund_status: 'succeeded', amount_refunded: 900, currency: 'USD' },
    });
    return lifecycle.closeCustomer({ order_key: of.order_key, reason: 'refunded' });
  };

  it('ends the access it gave, its key with it, and a second notice changes nothing', () => {
    const paid = order();
    const bought = pass(paid.order_key);
    clock = T0 + 2 * DAY;
    expect(refund(paid)).toMatchObject({ customer_id: bought.customer.customer_id, access_state: 'closed', source_status: 'refunded' });
    expect([keyWorks(bought), link(bought), orders.getOrder(paid.order_key)!.phase]).toEqual([false, 'revoked', 'refunded']);
    expect(refund(paid)).toMatchObject({ customer_id: bought.customer.customer_id, access_state: 'closed' });
  });

  it('⛔ leaves it on while another pass may still run, whichever of the two was refunded', () => {
    const first = order();
    const bought = pass(first.order_key);
    clock = T0 + 5 * DAY;
    const second = order();
    pass(second.order_key);
    const before = reread(bought);
    // Day 6: the first runs until day 7, the second after it until day 14.
    clock = T0 + 6 * DAY;
    expect(refund(second)).toEqual(before);
    // Day 8: the first is over, and the second was refunded, so nothing is left that was paid for.
    clock = T0 + 8 * DAY;
    expect(lifecycle.closeCustomer({ order_key: second.order_key, reason: 'refunded' }).access_state).toBe('closed');
  });

  it('⛔ leaves it on when the earlier of two is refunded after its own time', () => {
    const first = order();
    const bought = pass(first.order_key);
    clock = T0 + 5 * DAY;
    pass(order().order_key);
    clock = T0 + 8 * DAY;
    expect(refund(first)).toMatchObject({ customer_id: bought.customer.customer_id, access_state: 'active' });
  });

  it('a pass that was over before this one was bought keeps nothing on, however often they bought', () => {
    for (const week of [0, 2, 4]) { clock = T0 + week * 7 * DAY; pass(order().order_key); }
    clock = T0 + 6 * 7 * DAY;
    const latest = order();
    pass(latest.order_key);
    clock += DAY;
    expect(refund(latest).access_state).toBe('closed');
  });

  it('⛔ leaves it on when the owner gave time, before the pass or after it', () => {
    const given = pass(undefined, { current_period_end: T0 + 30 * DAY });
    link(given);
    const paid = order();
    pass(paid.order_key);
    clock = T0 + DAY;
    expect(refund(paid)).toMatchObject({ access_state: 'active', current_period_end: T0 + 37 * DAY });

    const bo = order();
    const bought = pass(bo.order_key, { source_customer_id: 'bo' });
    lifecycle.extendCustomer({ customer_id: bought.customer.customer_id, current_period_end: T0 + 60 * DAY });
    expect(refund(bo).access_state).toBe('active');
  });

  it('a package without a length: ended when it was the only one, left on beside another or for somebody the owner let in', () => {
    const life = (who: string, order_key?: string) => pass(order_key, { entitlement_key: 'life', source_customer_id: who });
    const only = order('life');
    life('only', only.order_key);
    expect(refund(only).access_state).toBe('closed');

    const twice = order('life');
    life('twice', twice.order_key);
    life('twice', order('life').order_key);
    expect(refund(twice).access_state).toBe('active');

    life('let-in');
    clock += DAY;
    const later = order('life');
    life('let-in', later.order_key);
    expect(refund(later).access_state).toBe('active');
  });

  it('⛔ a length the owner changed since can make it stay on, never end a pass that still runs', () => {
    for (const days of [1, 90]) {
      tier('week', 'manual', 7, 'Week pass');
      const who = `buyer-${days}`;
      pass(order().order_key, { source_customer_id: who });
      const second = order();
      pass(second.order_key, { source_customer_id: who });
      tier('week', 'manual', days, 'Week pass');
      clock += DAY;
      expect([days, refund(second).access_state]).toEqual([days, 'active']);
    }
  });

  it('a customer the owner moved to another package is the owner’s to end', () => {
    const paid = order();
    const bought = pass(paid.order_key);
    lifecycle.swapCustomerTier({ customer_id: bought.customer.customer_id, entitlement_key: 'life' });
    clock += DAY;
    expect(refund(paid).access_state).toBe('active');
  });

  it('⛔ refunded while its access waits to be given: marked, and then nothing is given', () => {
    const waiting = order('week', 'fulfilling');
    orders.confirmOrderRefund({
      order_key: waiting.order_key, expected_revision: waiting.revision, now: clock,
      evidence: { provider: 'stripe', provider_payment_id: waiting.provider_payment_id!, refund_status: 'succeeded', amount_refunded: 900, currency: 'USD' },
    });
    refused(() => pass(waiting.order_key), `order ${waiting.order_handle} is 'refunded', so no access is given for it`);
    refused(() => lifecycle.closeCustomer({ order_key: waiting.order_key, reason: 'refunded' }), `order ${waiting.order_handle} gave nobody a one-time pass`);
  });

  it('an order names a pass only: never a subscriber’s access, and never one that does not exist', () => {
    const paid = order();
    const plan = subscribe('sub_1');
    orders.linkOrderCustomer({ order_key: paid.order_key, expected_revision: paid.revision, customer_id: plan.customer.customer_id, now: clock });
    refused(() => lifecycle.closeCustomer({ order_key: paid.order_key, reason: 'refunded' }), 'gave nobody a one-time pass');
    refused(() => lifecycle.closeCustomer({ order_key: 'ord:nothing:here', reason: 'refunded' }), "order 'ord:nothing:here' does not exist");
    lifecycle = lifecycleWith({ orderStore: undefined });
    refused(() => lifecycle.closeCustomer({ order_key: paid.order_key, reason: 'refunded' }), 'order_key cannot be used here: there are no orders');
  });
});

describe('access given by hand', () => {
  it('the owner can give a former customer new access; a recipe or a chat, which name no purchase, can’t', () => {
    const old = pass(undefined);
    lifecycle.closeCustomer({ customer_id: old.customer.customer_id, reason: 'cancelled' });
    refused(() => pass(undefined), `extend cannot modify closed customer '${old.customer.customer_id}'`);
    const back = pass(undefined, { former_customer_may_return: true });
    expect([back.result, link(back), reread(old).access_state]).toEqual(['created', 'claimed', 'closed']);
    // With an open one again, everybody goes on with that.
    expect(pass(undefined).customer.customer_id).toBe(back.customer.customer_id);
  });

  it('goes on with the open access to the same package, and moves nobody onto one they have', () => {
    const week = pass(order().order_key);
    const life = pass(order('life').order_key, { entitlement_key: 'life' });
    expect(pass(undefined, { entitlement_key: 'life' }).customer.customer_id).toBe(life.customer.customer_id);
    expect(pass(undefined).customer.customer_id).toBe(week.customer.customer_id);
    refused(
      () => lifecycle.swapCustomerTier({ customer_id: week.customer.customer_id, entitlement_key: 'life' }),
      `manual/${DOOR}/${ANA} already has an open access to 'Lifetime', customer_id '${life.customer.customer_id}'`,
    );
  });
});
