/** D-410 part 5d, step 2 — a paid order's case (§7.6), opened as the order store confirms its payment: for the
 *  paid-documents automation that works its offer, keyed by the order, Routine, its customer the form's email, and the
 *  payer as Stripe names them read on the server's own read of the order's session. Through a real database: the
 *  order store, the seller's offers and the automation's own store. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, aiAutomationOrderCaseKey, type IngredientManifest, type SellerOrder,
} from '@recued/contracts';
import { aiAutomationSenderKey, createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import {
  AI_AUTOMATION_PAYER_READ_SOURCE, createAiAutomationPaidDocuments, createPaidDocumentPayerRead, paidDocumentAutomationFor,
  paidDocumentAutomationsOf, type PaidDocumentAutomation,
} from '../ai-automation/paid-documents.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createSellerStore } from '../storage/seller-store.js';
import { createSellerOrderStore, type SellerOrderStore } from '../storage/seller-order-store.js';
import { createConnectionCatalogBindingStore } from '../storage/connection-catalog-binding-store.js';
import { createContractStore } from '../storage/contract-store.js';

const NOW = 1_000;
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

describe('D-410 part 5d, step 2 — which automation works an order', () => {
  it('the paid-documents automations are the dishes on and switched over whose recipe\'s automation works paid documents', () => {
    const on = { switched_over: true, grid: { preset: 'balanced' } } as const;
    const works = (recipe_id: string) => (recipe_id === 'generate' ? 'paid_documents' as const : recipe_id === 'desk' ? 'mail' as const : undefined);
    expect(paidDocumentAutomationsOf([
      { dish_id: 'a', recipe_id: 'generate', enabled: true, ai_automation: on },
      { dish_id: 'b', recipe_id: 'generate', ai_automation: { ...on, paid_documents: { offer_id: 'brief' } } },
      { dish_id: 'off', recipe_id: 'generate', enabled: false, ai_automation: on },
      { dish_id: 'not-over', recipe_id: 'generate', ai_automation: { ...on, switched_over: false } },
      { dish_id: 'none', recipe_id: 'generate' },
      { dish_id: 'mail', recipe_id: 'desk', ai_automation: on },
      { dish_id: 'other', recipe_id: 'unknown', ai_automation: on },
    ], works)).toEqual([{ dish_id: 'a' }, { dish_id: 'b', offer_id: 'brief' }]);
  });

  const route = (offer: string, ...automations: PaidDocumentAutomation[]) => paidDocumentAutomationFor(offer, automations);
  it('the one that names its offer; else the one that names none; two with an equal claim, neither', () => {
    expect(route('brief', { dish_id: 'a', offer_id: 'brief' }, { dish_id: 'b' })).toEqual({ dish_id: 'a' });
    expect(route('report', { dish_id: 'a', offer_id: 'brief' }, { dish_id: 'b' })).toEqual({ dish_id: 'b' });
    expect(route('report', { dish_id: 'a', offer_id: 'brief' })).toEqual({ none: 'no_automation' });
    expect(route('report')).toEqual({ none: 'no_automation' });
    expect(route('report', { dish_id: 'a' }, { dish_id: 'b' })).toEqual({ none: 'several_automations' });
    expect(route('brief', { dish_id: 'a', offer_id: 'brief' }, { dish_id: 'b', offer_id: 'brief' })).toEqual({ none: 'several_automations' });
    // One naming it wins over two naming none.
    expect(route('brief', { dish_id: 'a' }, { dish_id: 'b' }, { dish_id: 'c', offer_id: 'brief' })).toEqual({ dish_id: 'c' });
  });
});

const world = (opts: { kind?: 'document' | 'service'; email?: string | null; automations?: PaidDocumentAutomation[];
  payer?: () => Promise<string | undefined> } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  const seller = createSellerStore(db);
  let handle = 0;
  const orders = createSellerOrderStore(db, { newHandle: () => `oh_${String(++handle).padStart(64, '0')}` });
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => NOW);
  seller.ensureOffer({ offer_id: 'brief', kind: opts.kind ?? 'document', display_name: 'One research brief', description: 'One PDF',
    pricing_kind: 'fixed', amount_minor: 12_500, currency: 'USD', checkout_url: 'https://buy.stripe.com/test_link', now: NOW });
  seller.transitionOfferState({ offer_id: 'brief', expected_state: 'draft', expected_updated_at: NOW, next_state: 'active', now: NOW });
  const payer = vi.fn(opts.payer ?? (async () => 'Hannah@Mailbox.example'));
  const paid = createAiAutomationPaidDocuments({
    store,
    automations: () => opts.automations ?? [{ dish_id: 'dsh_docs' }],
    offerOf: (offer_id) => { const offer = seller.getOffer(offer_id); return offer === null ? null : { kind: offer.kind, display_name: offer.display_name }; },
    formEmailOf: (submission_id) => (submission_id === 'sub_1' && opts.email !== null ? opts.email ?? 'hannah@mailbox.example' : undefined),
    payerEmailOf: payer,
  });
  const pay = (origin_kind: 'reception_submission' | 'manual' = 'reception_submission', confirm = true) => {
    const opened = orders.openOrder({ offer_id: 'brief', origin_kind, origin_ref: 'sub_1', now: NOW });
    const attached = orders.attachOrderPayment({ order_key: opened.order.order_key, expected_revision: opened.order.revision,
      provider: 'stripe', provider_session_id: 'cs_test_1', now: NOW });
    if (!confirm) return attached.order;
    return orders.confirmOrderPayment({ order_key: opened.order.order_key, expected_revision: attached.order.revision, now: NOW,
      evidence: { provider: 'stripe', provider_session_id: 'cs_test_1', provider_payment_id: 'pi_1',
        client_reference_id: opened.correlation.client_reference_id, payment_status: 'paid', amount_total: 12_500, currency: 'USD' } }).order;
  };
  return { orders, store, paid, payer, pay };
};

describe('D-410 part 5d, step 2 — the order store tells of each order confirmed paid, once', () => {
  it('after the move commits; a replay that changes nothing tells nobody; a listener\'s failure is its own', () => {
    const w = world();
    const heard: SellerOrder[] = [];
    const changed: SellerOrder[] = [];
    w.orders.onChanged((order) => { changed.push(order); });
    const stop = w.orders.onPaid((order) => { heard.push(order); });
    w.orders.onPaid(() => { throw new Error('a listener that fails'); });
    const order = w.pay();
    expect(order.phase).toBe('paid');
    expect(heard.map((one) => [one.order_key, one.phase])).toEqual([[order.order_key, 'paid']]);
    // The same evidence again: the order is paid already, so nothing moves and nobody is told.
    const again = (w.orders as SellerOrderStore).confirmOrderPayment({ order_key: order.order_key, expected_revision: order.revision, now: NOW,
      evidence: { provider: 'stripe', provider_session_id: 'cs_test_1', provider_payment_id: 'pi_1',
        client_reference_id: w.orders.getOrder(order.order_key)!.order_handle, payment_status: 'paid', amount_total: 12_500, currency: 'USD' } });
    expect(again.result).toBe('unchanged');
    expect(heard).toHaveLength(1);
    // Step 3b — every change is told, after it commits; one that changed nothing is not.
    expect(changed.map((one) => one.phase)).toEqual(['awaiting_payment', 'paid']);
    stop();
  });
});

describe('D-410 part 5d, step 2 — a paid order\'s case', () => {
  it('opens for the automation that works its offer: keyed by the order, Routine, its customer the form\'s, its facts sealed', async () => {
    const w = world();
    const order = w.pay();
    expect(await w.paid.orderPaid(order)).toEqual({ outcome: 'opened', case_id: expect.stringMatching(/^case_/), dish_id: 'dsh_docs' });
    const opened = w.store.caseByThread(aiAutomationOrderCaseKey(order.order_key))!;
    expect(opened).toMatchObject({ dish_id: 'dsh_docs', rank: 'routine', sender_key: aiAutomationSenderKey('hannah@mailbox.example'),
      life: { playbook: 'order', state: 'paid', order_key: order.order_key, closed: false, handed_over: false } });
    expect((await w.store.details(opened.case_id))?.order).toEqual({
      order_key: order.order_key, submission_id: 'sub_1', form_email: 'hannah@mailbox.example', payer_email: 'Hannah@Mailbox.example',
      product_name: 'One research brief', amount_minor: 12_500, currency: 'USD',
    });
    expect(w.payer).toHaveBeenCalledWith(order);
    // Told again (a redelivery, a sweep): the case it has, never a second.
    expect(await w.paid.orderPaid(order)).toEqual({ outcome: 'already_open', case_id: opened.case_id, dish_id: 'dsh_docs' });
  });

  it('opens on the store\'s own word: wired to `onPaid`, the payment confirmed opens the case', async () => {
    const w = world();
    const told: Promise<unknown>[] = [];
    w.orders.onPaid((order) => { told.push(w.paid.orderPaid(order)); });
    const order = w.pay();
    await Promise.all(told);
    expect(w.store.caseByThread(aiAutomationOrderCaseKey(order.order_key))).not.toBeNull();
  });

  it('opens none for an order not paid, not a document, not from a form, with no automation or two, or no email', async () => {
    expect(await world().paid.orderPaid(world().pay('reception_submission', false))).toEqual({ outcome: 'not_handled', reason: 'not_paid' });
    const service = world({ kind: 'service' });
    expect(await service.paid.orderPaid(service.pay())).toEqual({ outcome: 'not_handled', reason: 'not_a_document' });
    const manual = world();
    expect(await manual.paid.orderPaid(manual.pay('manual'))).toEqual({ outcome: 'not_handled', reason: 'not_from_a_form' });
    const none = world({ automations: [] });
    expect(await none.paid.orderPaid(none.pay())).toEqual({ outcome: 'not_handled', reason: 'no_automation' });
    const two = world({ automations: [{ dish_id: 'a' }, { dish_id: 'b' }] });
    expect(await two.paid.orderPaid(two.pay())).toEqual({ outcome: 'not_handled', reason: 'several_automations' });
    const noEmail = world({ email: null });
    expect(await noEmail.paid.orderPaid(noEmail.pay())).toEqual({ outcome: 'not_handled', reason: 'no_email' });
    expect(noEmail.payer).not.toHaveBeenCalled();
  });

  it('a payer it cannot read is none: the case opens, and its document will say Stripe named none', async () => {
    const w = world({ payer: async () => { throw new Error('stripe is down'); } });
    const order = w.pay();
    const { case_id } = await w.paid.orderPaid(order) as { case_id: string };
    expect((await w.store.details(case_id))?.order).not.toHaveProperty('payer_email');
  });
});

describe('D-410 part 5d, step 2 — the payer, read from Stripe as the owner\'s own read of the order\'s session', () => {
  const CATALOG = { slug: 'seller-stripe', operations: { 'checkout.session.read': { operation_id: 'recued-core/seller-stripe.checkout.session.read' } } } as unknown as IngredientManifest;
  const order = { provider: 'stripe', provider_session_id: 'cs_test_1' } as SellerOrder;
  const reader = (opts: { bound?: readonly string[]; installed?: boolean; answer?: unknown } = {}) => {
    const db = new Database(':memory:');
    dbs.push(db);
    const contracts = createContractStore(db, { now: () => 1_900_000_000_000 });
    contracts.seedSchema(D165_CONTRACT_SCHEMA);
    for (const name of opts.bound ?? ['stripe-main']) {
      createConnectionCatalogBindingStore(contracts).bind(name, 'seller-stripe', 'recued-core/seller-stripe', 'seller-stripe');
    }
    const readRecord = vi.fn(async () => opts.answer ?? { status: 200, headers: {}, result: { id: 'cs_test_1', customer_details: { email: ' Payer@Mailbox.example ' } } });
    const read = createPaidDocumentPayerRead({
      manifestOf: (slug) => (opts.installed !== false && slug === 'seller-stripe' ? CATALOG : undefined),
      contractScan: () => (scope, prefix) => contracts.scan(scope, prefix),
      enrolled: () => new Set(opts.bound ?? ['stripe-main']),
      readRecord,
    });
    return { read, readRecord };
  };

  it('reads customer_details.email on the order\'s own session, on the one Stripe connection set up', async () => {
    const one = reader();
    expect(await one.read(order)).toBe('Payer@Mailbox.example');
    expect(one.readRecord).toHaveBeenCalledWith({ ingredient_id: 'seller-stripe', operation_key: 'checkout.session.read',
      connection: 'stripe-main', args: { checkout_session_id: 'cs_test_1' }, source: AI_AUTOMATION_PAYER_READ_SOURCE });
    expect(AI_AUTOMATION_PAYER_READ_SOURCE).toMatchObject({ channel: 'user', actor: 'user_self' });
  });

  it('reads none for another session\'s answer, no email, no Stripe pack, no single connection, or an order not paid at Stripe', async () => {
    expect(await reader({ answer: { status: 200, headers: {}, result: { id: 'cs_other', customer_details: { email: 'x@y.example' } } } }).read(order)).toBeUndefined();
    expect(await reader({ answer: { status: 200, headers: {}, result: { id: 'cs_test_1', customer_details: {} } } }).read(order)).toBeUndefined();
    expect(await reader({ installed: false }).read(order)).toBeUndefined();
    expect(await reader({ bound: ['stripe-a', 'stripe-b'] }).read(order)).toBeUndefined();
    const unread = reader();
    expect(await unread.read({ ...order, provider: 'paypal' } as SellerOrder)).toBeUndefined();
    expect(await unread.read({ ...order, provider_session_id: null } as SellerOrder)).toBeUndefined();
    expect(unread.readRecord).not.toHaveBeenCalled();
  });
});
