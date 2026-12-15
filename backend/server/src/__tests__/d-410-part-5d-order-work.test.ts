/** D-410 part 5d, steps 3b and 3c — an order's case at work (§7.6): it follows its order (the lifecycle's own record);
 *  its document is decided once at the case and made by D-200's own run on that decision; its sending is asked about,
 *  and the owner's yes sends that file by D-200's "Approve and deliver"; a sweep takes up what a stop or a pause left.
 *  Through a real database: the order store, the seller's offers and the automation's own store; D-200's two runs and
 *  the owner's asks are stand-ins. */
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_AUTOMATION_ORDER_ASK_KIND, AI_AUTOMATION_ORDER_ASK_OPTIONS, AI_AUTOMATION_ORDER_DELIVER, AI_AUTOMATION_ORDER_GENERATE,
  AI_AUTOMATION_ORDER_WORDS, GRID_PRESETS, aiAutomationOrderCaseKey, aiAutomationRunDecisionOf, type AiAutomationGrid, type ExecutionSource,
  type PinnedCasFileRef, type AiAutomationTemplateAtom,
} from '@recued/contracts';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import {
  AI_AUTOMATION_ORDER_SWEEP_EVERY_MS, AI_AUTOMATION_ORDER_SWEEP_FIRST_MS, AI_AUTOMATION_PAID_DOCUMENT_DELIVERY_RECIPE,
  AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP, createAiAutomationOrderWork, createAiAutomationPaidDocuments, paidDocumentDraftRead,
  startAiAutomationOrderSweeps, type PaidDocumentDish,
  // D-410 ruling 33 — Stripe's disputes, read by the sweep.
  AI_AUTOMATION_ORDER_DISPUTE_OVERLAP_MS, createStripeDisputeReads, stripeDisputeOf, type StripeDispute,
} from '../ai-automation/paid-documents.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createSellerStore } from '../storage/seller-store.js';
import { createSellerOrderStore } from '../storage/seller-order-store.js';
import type { ExecuteRequest, ExecuteResponse, InternalExecuteOverrides } from '../types.js';

const NOW = 1_000;
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });
const PDF: PinnedCasFileRef = { backing: 'cas', record_id: `file:${'a'.repeat(32)}`, content_sha256: createHash('sha256').update('the brief').digest('hex') };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
type Outcome = 'done' | 'nothing' | 'waits' | 'throws';

const world = (opts: {
  autoOn?: boolean; paused?: string; run?: Outcome; deliver?: Outcome; listen?: false; grid?: AiAutomationGrid;
  /** D-410 slice 7, part 4 — the template its dish makes documents from, as `templateOf` reads it each time. */
  template?: { current: AiAutomationTemplateAtom | null };
  /** The document's saved file, as `documentOf` reads it: its name and size; `throws`: it cannot be read. */
  document?: { name: string; bytes: number } | null | 'throws';
  /** D-410 slice 11 — what D-200's run hands over of its AI's draft as it ends (`step_results`), read at each run: its
   *  text (unsaid: a draft with nothing left to fill in), `skipped` (its dish wrote none), or `unread` (nothing). */
  draft?: string | 'skipped' | 'unread';
  /** D-410 ruling 33 — Stripe's disputes as its read finds them, each time (`throws`: the read fails), on a connection
   *  (`null`: none set up); with them, the work's own clock and its log. */
  disputes?: { list: StripeDispute[] | 'throws'; connection?: string | null };
} = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  const seller = createSellerStore(db);
  let handle = 0;
  const orders = createSellerOrderStore(db, { newHandle: () => `oh_${String(++handle).padStart(64, '0')}` });
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => NOW);
  seller.ensureOffer({ offer_id: 'brief', kind: 'document', display_name: 'One research brief', description: 'One PDF',
    pricing_kind: 'fixed', amount_minor: 12_500, currency: 'USD', checkout_url: 'https://buy.stripe.com/test_link', now: NOW });
  seller.transitionOfferState({ offer_id: 'brief', expected_state: 'draft', expected_updated_at: NOW, next_state: 'active', now: NOW });
  const dish: { current: PaidDocumentDish } = { current: { dish_id: 'dsh_docs', recipe_id: 'generate-paid-document', enabled: true,
    ai_automation: { switched_over: true, grid: opts.grid ?? { preset: 'balanced' } } } };
  const approval = { unavailable: false };
  const pause: { now?: string } = opts.paused !== undefined ? { now: opts.paused } : {};
  const asks: Array<{ message: { title: string; text: string }; options: readonly unknown[]; meta: { kind: string; payload: Record<string, unknown> } }> = [];
  const cancelled: Array<{ ask_id: string; note: string }> = [];
  const notices: Array<{ dish_id: string; case_id: string; message: { title: string; text: string } }> = [];
  const runs: Array<{ request: ExecuteRequest; internal: unknown }> = [];
  let key_ = '';
  const orderKey = () => key_;
  const move = (next_phase: 'fulfilling' | 'approved' | 'delivering' | 'complete' | 'cancelled') =>
    orders.transitionOrder({ order_key: key_, expected_revision: orders.getOrder(key_)!.revision, next_phase, now: NOW });
  /** D-200's generation, as far as the order sees it: the order to fulfilling, and the PDF pinned. */
  const pin = () => {
    const moved = move('fulfilling');
    return orders.attachOrderArtifact({ order_key: key_, expected_revision: moved.order.revision, artifact: PDF, now: NOW });
  };
  /** D-200's "Approve and deliver", as far as the order sees it: approved, delivering, complete. */
  const deliver = () => { move('approved'); move('delivering'); move('complete'); };
  const outcomeOf = async (outcome: Outcome | undefined, act: () => void): Promise<ExecuteResponse> => {
    if (outcome === 'throws') throw new Error('engine down');
    if (outcome === 'waits') return { success: false, awaiting_approval: true } as unknown as ExecuteResponse;
    if (outcome === 'nothing') return { success: false } as unknown as ExecuteResponse;
    act();
    return { success: true } as unknown as ExecuteResponse;
  };
  const runRecipe = vi.fn(async (request: ExecuteRequest, internal: InternalExecuteOverrides): Promise<ExecuteResponse> => {
    runs.push({ request, internal });
    if (request.recipe_id === AI_AUTOMATION_PAID_DOCUMENT_DELIVERY_RECIPE) return outcomeOf(opts.deliver, deliver);
    const response = await outcomeOf(opts.run, pin);
    // D-410 slice 11 — as the execute handler does, the run hands over the steps its host named as it ends.
    if (opts.draft !== 'unread') {
      internal.step_results?.sink([opts.draft === 'skipped'
        ? { id: AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP, skipped: true, result: undefined }
        : { id: AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP, skipped: false, result: opts.draft ?? 'The brief, written in full.' }]);
    }
    return response;
  });
  /** Stripe's session read, once per case opened: never again for an order whose case is open. */
  const payerReads = vi.fn(async () => 'hannah@mailbox.example');
  const paid = createAiAutomationPaidDocuments({
    store, automations: () => [{ dish_id: 'dsh_docs' }],
    offerOf: (offer_id) => { const offer = seller.getOffer(offer_id); return offer === null ? null : { kind: offer.kind, display_name: offer.display_name }; },
    formEmailOf: () => 'hannah@mailbox.example', payerEmailOf: payerReads,
  });
  const clock = { at: NOW };
  const logs: Array<{ message: string; detail?: Record<string, unknown> }> = [];
  const disputeReads = vi.fn(async (_connection: string, after: number): Promise<readonly StripeDispute[]> => {
    const list = opts.disputes!.list;
    if (list === 'throws') throw new Error('Stripe is down');
    return list.filter((one) => one.created_at > after);
  });
  const work = createAiAutomationOrderWork({
    store, dishById: (dish_id) => (dish_id === dish.current.dish_id ? dish.current : undefined), readOrder: (key) => orders.getOrder(key),
    ask: async (message, options, meta) => {
      if (approval.unavailable) throw new Error('approval store unavailable');
      asks.push({ message, options, meta });
      return { ask_id: `ask_${String(asks.length)}` };
    },
    cancelAsk: async (ask_id, { note }) => { cancelled.push({ ask_id, note }); return 'cancelled'; },
    notice: async (notice) => { notices.push(notice); },
    runRecipe: runRecipe as never,
    paused: () => pause.now,
    ...(opts.autoOn === true ? { autoOn: () => true } : {}),
    ...(opts.template !== undefined ? { templateOf: () => opts.template!.current } : {}),
    ...(opts.document !== undefined ? {
      documentOf: (record_id: string) => {
        if (opts.document === 'throws') throw new Error('locked');
        return record_id === PDF.record_id ? opts.document! : null;
      },
    } : {}),
    paidOrders: ({ limit, offset }) => orders.listOrders({ phase: 'paid', limit, offset }),
    openCase: (order) => paid.orderPaid(order),
    ...(opts.disputes !== undefined ? {
      disputes: {
        state: () => (opts.disputes!.connection === null ? 'no_connection' as const : 'read' as const),
        connection: () => (opts.disputes!.connection === null ? undefined : opts.disputes!.connection ?? 'stripe-shop'),
        since: disputeReads,
      },
      orderOfPayment: (payment_id: string) => orders.getOrderByPayment('stripe', payment_id),
      ownerTimeZone: () => 'UTC',
      now: () => clock.at,
      log: (message: string, detail?: Record<string, unknown>) => { logs.push({ message, ...(detail !== undefined ? { detail } : {}) }); },
    } : {}),
  });
  if (opts.listen !== false) orders.onChanged((order) => { void work.orderChanged(order); });
  /** Stripe's checkout completes; the order store says paid. Its case is not opened here (the server stopped). */
  const payOnly = (n = 1) => {
    const opened = orders.openOrder({ offer_id: 'brief', origin_kind: 'reception_submission', origin_ref: `sub_${String(n)}`, now: NOW });
    key_ = opened.order.order_key;
    const attached = orders.attachOrderPayment({ order_key: key_, expected_revision: opened.order.revision, provider: 'stripe',
      provider_session_id: `cs_test_${String(n)}`, now: NOW });
    return orders.confirmOrderPayment({ order_key: key_, expected_revision: attached.order.revision, now: NOW,
      evidence: { provider: 'stripe', provider_session_id: `cs_test_${String(n)}`, provider_payment_id: `pi_${String(n)}`,
        client_reference_id: opened.correlation.client_reference_id, payment_status: 'paid', amount_total: 12_500, currency: 'USD' } }).order;
  };
  /** ...and its case opened, as the order store's listener opens it. */
  const pay = async (n = 1) => {
    const outcome = await paid.orderPaid(payOnly(n));
    if (outcome.outcome === 'not_handled') throw new Error(outcome.reason);
    return outcome.case_id;
  };
  const caseOf = () => store.caseByThread(aiAutomationOrderCaseKey(key_))!;
  const actions = (case_id: string) => db.prepare('SELECT tool_name, decision, outcome, rehearsal FROM ai_automation_actions WHERE case_id=? ORDER BY rowid')
    .all(case_id) as Array<{ tool_name: string; decision: string; outcome: string | null; rehearsal: number }>;
  const refund = () => orders.confirmOrderRefund({ order_key: key_, expected_revision: orders.getOrder(key_)!.revision, now: NOW,
    evidence: { provider: 'stripe', provider_payment_id: 'pi_1', refund_status: 'succeeded', amount_refunded: 12_500, currency: 'USD',
      provider_refund_id: 're_1' } } as never);
  return {
    db, orders, store, dish, pause, approval, asks, cancelled, notices, runs, runRecipe, work, pay, payOnly, pin, deliver, move, refund, caseOf,
    actions, orderKey, payerReads, clock, logs, disputeReads,
  };
};

/** The ask about sending the document, as the owner sees it. */
const deliverAsks = (w: ReturnType<typeof world>) => w.asks.filter((ask) => ask.meta.payload.action === AI_AUTOMATION_ORDER_DELIVER);

describe('D-410 part 5d, step 3b — the document, decided once at the case', () => {
  it('in rehearsal it asks: logged as an ask, naming the order, answered Make it or Not this one', async () => {
    const w = world();
    const case_id = await w.pay();
    await w.work.work(case_id);
    expect(w.runs).toEqual([]);
    expect(w.actions(case_id)).toEqual([{ tool_name: AI_AUTOMATION_ORDER_GENERATE, decision: 'ask', outcome: null, rehearsal: 1 }]);
    expect(w.asks).toHaveLength(1);
    const [ask] = w.asks;
    expect(ask!.message.title).toBe('Make the document for One research brief?');
    expect(ask!.message.text).toContain('Order: One research brief');
    expect(ask!.message.text).toContain('Paid: 125.00 USD');
    expect(ask!.options).toEqual(AI_AUTOMATION_ORDER_ASK_OPTIONS[AI_AUTOMATION_ORDER_GENERATE]);
    expect(ask!.meta).toEqual({ kind: AI_AUTOMATION_ORDER_ASK_KIND,
      payload: { case_id, action: AI_AUTOMATION_ORDER_GENERATE, action_id: expect.stringMatching(/^act_/) } });
  });

  it('yes makes it by D-200\'s own run of the dish, on the case\'s decision and never as a resume; its sending is asked next', async () => {
    const w = world();
    const case_id = await w.pay();
    await w.work.work(case_id);
    await w.work.answer(w.asks[0]!.meta.payload, 'yes');
    expect(w.runs).toHaveLength(1);
    const { request, internal } = w.runs[0]!;
    expect(request).toMatchObject({ recipe_id: 'generate-paid-document', dish_id: 'dsh_docs', config: { submission_id: 'sub_1' }, trigger_source: 'reactive' });
    // ⛔ No run_id: one marks a resume, and a resume skips the dish's own settings (its template and mode). D-410 slice 11 —
    // only its AI's draft, handed over as the run ends.
    expect(internal).toEqual({ step_results: { ids: [AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP], sink: expect.any(Function) } });
    const source = request.execution_source as ExecutionSource;
    expect(source).toMatchObject({ channel: 'reactive', actor: 'system', ai_automation: { automation_id: 'dsh_docs', case_id, incident_rank: 'routine' } });
    expect(aiAutomationRunDecisionOf(source)).toEqual({ action: AI_AUTOMATION_ORDER_GENERATE, order_key: w.orderKey() });
    expect(w.caseOf().life).toMatchObject({ playbook: 'order', state: 'made', artifact_hash: PDF.content_sha256 });
    // Step 3c — sending it is the owner's to read first: asked, naming whom it goes to and the file.
    expect(w.actions(case_id)).toEqual([
      { tool_name: AI_AUTOMATION_ORDER_GENERATE, decision: 'ask', outcome: 'approved', rehearsal: 1 },
      { tool_name: AI_AUTOMATION_ORDER_DELIVER, decision: 'ask', outcome: null, rehearsal: 1 },
    ]);
    const [send] = deliverAsks(w);
    expect(send!.message.title).toBe('Send the document for One research brief?');
    expect(send!.message.text).toContain('To: hannah@mailbox.example');
    expect(send!.message.text).toContain(`SHA-256 ${PDF.content_sha256}`);
    expect(send!.options).toEqual(AI_AUTOMATION_ORDER_ASK_OPTIONS[AI_AUTOMATION_ORDER_DELIVER]);
    // Step 4a — with the file it would send, which its card links, read before the yes.
    expect(send!.meta.payload).toEqual({ case_id, action: AI_AUTOMATION_ORDER_DELIVER, action_id: expect.stringMatching(/^act_/),
      artifact_hash: PDF.content_sha256, artifact_ref: PDF.record_id });
    // Answered again (another channel): nothing runs twice.
    await w.work.answer(w.asks[0]!.meta.payload, 'yes');
    expect(w.runs).toHaveLength(1);
  });

  it('a yes answered twice runs once, even where the first run made nothing; worked again, it asks no more', async () => {
    const w = world({ run: 'nothing' });
    const case_id = await w.pay();
    await w.work.work(case_id);
    await w.work.work(case_id);
    expect(w.asks).toHaveLength(1);
    await w.work.answer(w.asks[0]!.meta.payload, 'yes');
    await w.work.answer(w.asks[0]!.meta.payload, 'yes');
    expect(w.runs).toHaveLength(1);
    // A run that made nothing is not tried again on its own: the owner was told.
    await w.work.work(case_id);
    await w.work.sweep();
    expect(w.asks).toHaveLength(1);
    expect(w.runs).toHaveLength(1);
  });

  it('works from where its order stands: a document made while nobody listened is followed and its sending asked; one being '
    + 'made is left to its run', async () => {
    // Pinned with nobody told (the server stopped between the two): the case still says paid.
    const missed = world({ listen: false });
    const case_id = await missed.pay();
    missed.pin();
    expect(missed.caseOf().life).toMatchObject({ state: 'paid' });
    await missed.work.work(case_id);
    expect(missed.caseOf().life).toMatchObject({ state: 'made', artifact_hash: PDF.content_sha256 });
    expect(missed.asks.map((ask) => ask.meta.payload.action)).toEqual([AI_AUTOMATION_ORDER_DELIVER]);
    // Being made already (the owner's own run): nothing is decided again.
    const underway = world();
    const other = await underway.pay();
    underway.move('fulfilling');
    await underway.work.work(other);
    expect(underway.asks).toEqual([]);
    expect(underway.runs).toEqual([]);
  });

  it('no hands the case to the owner, and nothing runs', async () => {
    const w = world();
    const case_id = await w.pay();
    await w.work.work(case_id);
    await w.work.answer(w.asks[0]!.meta.payload, 'no');
    expect(w.runs).toEqual([]);
    expect(w.caseOf().life).toMatchObject({ state: 'escalated', handed_over: true });
    expect(w.actions(case_id)[0]).toMatchObject({ outcome: 'denied' });
  });

  it('with Auto on, at Routine, it is made on its own; sending it still asks, its template not yet learned', async () => {
    const w = world({ autoOn: true });
    const case_id = await w.pay();
    await w.work.work(case_id);
    expect(w.runs).toHaveLength(1);
    expect(w.actions(case_id)).toEqual([
      { tool_name: AI_AUTOMATION_ORDER_GENERATE, decision: 'run', outcome: 'auto', rehearsal: 0 },
      { tool_name: AI_AUTOMATION_ORDER_DELIVER, decision: 'ask', outcome: null, rehearsal: 0 },
    ]);
    expect(w.asks.map((ask) => ask.meta.payload.action)).toEqual([AI_AUTOMATION_ORDER_DELIVER]);
    expect(w.caseOf().life).toMatchObject({ state: 'made' });
  });

  it('a run that made nothing, or never started, surfaces: one notice, its place the automation\'s page; one that waits is followed', async () => {
    for (const run of ['nothing', 'throws'] as const) {
      const w = world({ autoOn: true, run });
      const case_id = await w.pay();
      await w.work.work(case_id);
      expect(w.notices, run).toEqual([{ dish_id: 'dsh_docs', case_id, message: {
        title: 'AI automation: an order needs you',
        text: 'The order for “One research brief” (hannah@mailbox.example) needs you: its document could not be made.',
      } }]);
      expect(w.caseOf().life).toMatchObject({ state: 'paid', handed_over: false });
    }
    const waits = world({ autoOn: true, run: 'waits' });
    const waited = await waits.pay();
    const steps = vi.spyOn(waits.store, 'step');
    await waits.work.work(waited);
    expect(waits.caseOf().life).toMatchObject({ state: 'paid' });
    // A run that waits for the owner's own word at a gate is no failure: nothing surfaces.
    expect(steps).not.toHaveBeenCalled();
    // The owner's yes at the gate let the held run finish: the order moved, and the case followed it.
    waits.pin();
    await waits.work.work(waited);
    expect(waits.caseOf().life).toMatchObject({ state: 'made', artifact_hash: PDF.content_sha256 });
    expect(deliverAsks(waits)).toHaveLength(1);
  });
});

describe('D-410 part 5d, step 3c — its sending, on the owner\'s yes', () => {
  it('Send it runs D-200\'s "Approve and deliver" for the file it showed: that one address, that file, the order\'s own '
    + 'reconciliation id, the delivery copy of its main dish; the case is delivered and closes', async () => {
    const w = world({ autoOn: true });
    const case_id = await w.pay();
    await w.work.work(case_id);
    await w.work.answer(deliverAsks(w)[0]!.meta.payload, 'yes');
    expect(w.runs).toHaveLength(2);
    const { request, internal } = w.runs[1]!;
    // No dish named: a run that names none takes its main dish's settings, the delivery copy (and so: no run_id).
    expect(request).toEqual({
      recipe_id: AI_AUTOMATION_PAID_DOCUMENT_DELIVERY_RECIPE,
      config: { submission_id: 'sub_1', reviewed_artifact_sha256: PDF.content_sha256 }, trigger_source: 'reactive',
      execution_source: expect.anything(),
    });
    expect(internal).toEqual({});
    expect(aiAutomationRunDecisionOf(request.execution_source)).toEqual({
      action: AI_AUTOMATION_ORDER_DELIVER, order_key: w.orderKey(), to: 'hannah@mailbox.example', artifact_ref: PDF.record_id,
      reconciliation_id: 'ord:paid-doc:sub_1:delivery',
    });
    expect(w.caseOf().life).toMatchObject({ state: 'delivered', closed: true });
    expect(w.actions(case_id).map((action) => action.outcome)).toEqual(['auto', 'approved']);
    expect(w.notices).toEqual([]);
  });

  it('Not this one hands the case to the owner, and their own delivery is followed', async () => {
    const w = world({ autoOn: true });
    const case_id = await w.pay();
    await w.work.work(case_id);
    await w.work.answer(deliverAsks(w)[0]!.meta.payload, 'no');
    expect(w.runs).toHaveLength(1);
    expect(w.caseOf().life).toMatchObject({ state: 'escalated', handed_over: true });
    // The owner runs "Approve and deliver" themselves.
    w.deliver();
    await w.work.work(case_id);
    expect(w.caseOf().life).toMatchObject({ state: 'delivered', closed: true });
  });

  it('a delivery that left the order undelivered surfaces once, and is not tried again on its own; one that waits is followed', async () => {
    for (const deliver of ['nothing', 'throws'] as const) {
      const w = world({ autoOn: true, deliver });
      const case_id = await w.pay();
      await w.work.work(case_id);
      await w.work.answer(deliverAsks(w)[0]!.meta.payload, 'yes');
      expect(w.notices.map((notice) => notice.message.text), deliver)
        .toEqual(['The order for “One research brief” (hannah@mailbox.example) needs you: its document could not be sent.']);
      expect(w.caseOf().life).toMatchObject({ state: 'made', closed: false });
      await w.work.sweep();
      expect(deliverAsks(w), deliver).toHaveLength(1);
      expect(w.runs, deliver).toHaveLength(2);
    }
    const waits = world({ autoOn: true, deliver: 'waits' });
    const waited = await waits.pay();
    await waits.work.work(waited);
    await waits.work.answer(deliverAsks(waits)[0]!.meta.payload, 'yes');
    expect(waits.notices).toEqual([]);
    // The owner's yes at the gate let it finish.
    waits.deliver();
    await waits.work.work(waited);
    expect(waits.caseOf().life).toMatchObject({ state: 'delivered', closed: true });
  });

  it('the owner delivering it themselves: an ask not yet made is not made, and a yes to one made already sends nothing', async () => {
    // Made while a pause held the automation (nothing decided), then approved by the owner's own "Approve and deliver".
    const quiet = world({ autoOn: true, paused: 'Pause AI is on' });
    const case_id = await quiet.pay();
    quiet.pin();
    quiet.move('approved');
    delete quiet.pause.now;
    await quiet.work.sweep();
    expect(quiet.caseOf().life).toMatchObject({ state: 'made' });
    expect(deliverAsks(quiet)).toEqual([]);
    expect(quiet.runs).toEqual([]);
    expect(quiet.actions(case_id)).toEqual([]);
    // Asked, then the owner started their own delivery before answering: the yes sends nothing.
    const asked = world({ autoOn: true });
    const other = await asked.pay();
    await asked.work.work(other);
    asked.move('approved');
    await asked.work.answer(deliverAsks(asked)[0]!.meta.payload, 'yes');
    expect(asked.runs).toHaveLength(1);
  });

  it('a failed approval request leaves the document available for the next sweep', async () => {
    const w = world({ autoOn: true });
    const id = await w.pay();
    w.approval.unavailable = true;
    await w.work.work(id);
    expect(w.store.waitingAsks(id)).toHaveLength(0);
    w.approval.unavailable = false;
    await w.work.sweep();
    expect(deliverAsks(w)).toHaveLength(1);
    expect(w.runs).toHaveLength(1);
  });

  it('a yes while a pause holds the automation sends nothing: the ask is withdrawn, and asked again once the pause ends', async () => {
    const w = world({ autoOn: true });
    const case_id = await w.pay();
    await w.work.work(case_id);
    w.pause.now = 'Pause AI is on';
    await w.work.answer(deliverAsks(w)[0]!.meta.payload, 'yes');
    expect(w.runs).toHaveLength(1);
    expect(w.actions(case_id).map((action) => action.outcome)).toEqual(['auto', 'withdrawn']);
    // Still paused: the sweep decides nothing.
    await w.work.sweep();
    expect(deliverAsks(w)).toHaveLength(1);
    delete w.pause.now;
    await w.work.sweep();
    expect(deliverAsks(w)).toHaveLength(2);
    await w.work.answer(deliverAsks(w)[1]!.meta.payload, 'yes');
    expect(w.caseOf().life).toMatchObject({ state: 'delivered', closed: true });
  });
});

describe('D-410 part 5d, step 3b — a cell that does not allow it', () => {
  it('is a no in the case: handed to the owner, one notice saying the case is theirs, and nothing runs', async () => {
    const cells = GRID_PRESETS.balanced;
    const w = world({ autoOn: true, grid: { preset: 'custom', cells: {
      ...cells, routine: [cells.routine[0], 'not_allowed', cells.routine[2], cells.routine[3], cells.routine[4]] } } });
    const case_id = await w.pay();
    await w.work.work(case_id);
    expect(w.runs).toEqual([]);
    expect(w.asks).toEqual([]);
    expect(w.actions(case_id)).toEqual([{ tool_name: AI_AUTOMATION_ORDER_GENERATE, decision: 'refuse', outcome: 'refused', rehearsal: 0 }]);
    expect(w.caseOf().life).toMatchObject({ state: 'escalated', handed_over: true });
    expect(w.notices).toHaveLength(1);
    expect(w.notices[0]!.message.text).toMatch(/needs you: .+\. The case is yours now: the automation does nothing more in it until you hand it back\.$/);
  });

  it('step 3c — sending it too: made on its own, then refused, handed to the owner with one notice', async () => {
    const cells = GRID_PRESETS.balanced;
    const w = world({ autoOn: true, grid: { preset: 'custom', cells: {
      ...cells, routine: [cells.routine[0], cells.routine[1], cells.routine[2], 'not_allowed', 'not_allowed'] } } });
    const case_id = await w.pay();
    await w.work.work(case_id);
    expect(w.runs).toHaveLength(1);
    expect(w.asks).toEqual([]);
    expect(w.actions(case_id).map((action) => [action.tool_name, action.outcome]))
      .toEqual([[AI_AUTOMATION_ORDER_GENERATE, 'auto'], [AI_AUTOMATION_ORDER_DELIVER, 'refused']]);
    expect(w.caseOf().life).toMatchObject({ state: 'escalated', handed_over: true });
    expect(w.notices).toHaveLength(1);
  });
});

describe('D-410 part 5d, step 3b — the case follows its order', () => {
  it('delivered when complete, which closes it and withdraws its waiting ask; refunded; cancelled — none with a notice of its own', async () => {
    const w = world({ autoOn: true });
    const case_id = await w.pay();
    await w.work.work(case_id);
    w.move('approved'); w.move('delivering');
    await w.work.work(case_id);
    expect(w.caseOf().life).toMatchObject({ state: 'made', closed: false });
    w.move('complete');
    await w.work.work(case_id);
    expect(w.caseOf().life).toMatchObject({ state: 'delivered', closed: true });
    expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: 'Withdrawn: its document was sent. Answering it does nothing now.' }]);
    const refunded = world();
    const other = await refunded.pay();
    refunded.refund();
    await refunded.work.work(other);
    expect(refunded.store.caseById(other)!.life).toMatchObject({ state: 'refunded', closed: true });
    // The owner cancels an order whose document they will not send (D-200's regenerate/reject cancel).
    const cancelled = world({ autoOn: true });
    const third = await cancelled.pay();
    await cancelled.work.work(third);
    cancelled.move('cancelled');
    await cancelled.work.work(third);
    expect(cancelled.store.caseById(third)!.life).toMatchObject({ state: 'cancelled', closed: true });
    // Told already: D-200 tells the owner of a refund itself, and a cancel is the owner's own run.
    await settle();
    expect([...w.notices, ...refunded.notices, ...cancelled.notices]).toEqual([]);
  });

  it('a refund while its making is asked about withdraws the ask, saying why; a late answer, yes or no, does nothing', async () => {
    for (const late of ['yes', 'no'] as const) {
      const w = world();
      const case_id = await w.pay();
      await w.work.work(case_id);
      w.refund();
      await w.work.work(case_id);
      expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: 'Withdrawn: its payment was refunded. Answering it does nothing now.' }]);
      expect(w.actions(case_id)).toEqual([{ tool_name: AI_AUTOMATION_ORDER_GENERATE, decision: 'ask', outcome: 'withdrawn', rehearsal: 1 }]);
      await w.work.answer(w.asks[0]!.meta.payload, late);
      expect(w.runs, late).toEqual([]);
      expect(w.caseOf().life, late).toMatchObject({ state: 'refunded', closed: true, handed_over: false });
    }
  });

  it('a document made another way while its making is asked about withdraws that ask, and asks about sending it', async () => {
    const w = world();
    const case_id = await w.pay();
    await w.work.work(case_id);
    // The owner ran "Generate paid document" themselves.
    w.pin();
    await w.work.work(case_id);
    expect(w.caseOf().life).toMatchObject({ state: 'made', artifact_hash: PDF.content_sha256 });
    expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: 'Withdrawn: its document was made. Answering it does nothing now.' }]);
    expect(w.actions(case_id)[0]).toMatchObject({ outcome: 'withdrawn' });
    expect(deliverAsks(w)).toHaveLength(1);
    expect(w.notices).toEqual([]);
    await w.work.answer(w.asks[0]!.meta.payload, 'yes');
    expect(w.runs).toEqual([]);
  });

  it('an order that moves while its decision is being made is left to its change: nothing is run on a stale order', async () => {
    const w = world({ autoOn: true });
    const case_id = await w.pay();
    const details = w.store.details.bind(w.store);
    // The owner's own run pins the document just as the automation reads the case's facts.
    vi.spyOn(w.store, 'details').mockImplementationOnce(async (id) => { w.pin(); return details(id); });
    await w.work.work(case_id);
    // The pin's own changes were queued behind that working; one more waits for them (a lane runs one at a time).
    await w.work.work(case_id);
    expect(w.runs).toEqual([]);
    expect(w.notices).toEqual([]);
    expect(w.caseOf().life).toMatchObject({ state: 'made' });
    expect(w.actions(case_id).map((action) => action.tool_name)).toEqual([AI_AUTOMATION_ORDER_DELIVER]);
  });

  it('a pause decides nothing and logs nothing; once it ends, the case is taken up', async () => {
    const paused = world({ autoOn: true, paused: 'Pause AI is on' });
    const case_id = await paused.pay();
    await paused.work.work(case_id);
    expect(paused.runs).toEqual([]);
    expect(paused.caseOf().life).toMatchObject({ state: 'paid', handed_over: false });
    expect(paused.actions(case_id)).toEqual([]);
    delete paused.pause.now;
    await paused.work.sweep();
    expect(paused.runs).toHaveLength(1);
    expect(paused.caseOf().life).toMatchObject({ state: 'made' });
  });

  it('works nothing for a dish switched off or over no more; a yes for an order that moved on runs nothing', async () => {
    const off = world({ autoOn: true });
    const case_id = await off.pay();
    off.dish.current = { ...off.dish.current, enabled: false };
    await off.work.work(case_id);
    expect(off.runs).toEqual([]);
    expect(off.actions(case_id)).toEqual([]);
    const moved = world();
    const asked = await moved.pay();
    await moved.work.work(asked);
    moved.pin();
    await moved.work.work(asked);
    await moved.work.answer(moved.asks[0]!.meta.payload, 'yes');
    expect(moved.runs).toEqual([]);
    // An answer that is not one of an order's asks does nothing.
    await moved.work.answer({ case_id: asked }, 'yes');
    expect(moved.runs).toEqual([]);
  });
});

describe('D-410 part 5d, step 3c — the sweep', () => {
  it('a paid order whose case never opened (the server stopped between) gets its case and its ask, once', async () => {
    const w = world();
    w.payOnly();
    expect(w.store.caseByThread(aiAutomationOrderCaseKey(w.orderKey()))).toBeNull();
    await w.work.sweep();
    const held = w.caseOf();
    expect(held.life).toMatchObject({ playbook: 'order', state: 'paid' });
    expect(w.asks.map((ask) => ask.meta.payload.case_id)).toEqual([held.case_id]);
    await w.work.sweep();
    expect(w.asks).toHaveLength(1);
    // Stripe was asked about its payer once, when its case opened: an order with a case is not read again.
    expect(w.payerReads).toHaveBeenCalledTimes(1);
  });

  it('runs soon after boot, then every ten minutes, never two at once; stopped, it runs no more', async () => {
    vi.useFakeTimers();
    try {
      let finish: (() => void) | undefined;
      const sweep = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
      const stop = startAiAutomationOrderSweeps({ sweep });
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_ORDER_SWEEP_FIRST_MS - 1);
      expect(sweep).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(sweep).toHaveBeenCalledTimes(1);
      // Still at work when the next is due: that one passes.
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_ORDER_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(1);
      finish!();
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_ORDER_SWEEP_EVERY_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
      finish!();
      stop();
      await vi.advanceTimersByTimeAsync(AI_AUTOMATION_ORDER_SWEEP_EVERY_MS * 3);
      expect(sweep).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('every open case is taken up from where its order stands: one completed while nobody listened is delivered', async () => {
    const w = world({ autoOn: true, listen: false });
    const case_id = await w.pay();
    await w.work.work(case_id);
    expect(w.caseOf().life).toMatchObject({ state: 'made' });
    w.deliver();
    await w.work.sweep();
    expect(w.store.caseById(case_id)!.life).toMatchObject({ state: 'delivered', closed: true });
    expect(w.cancelled).toEqual([{ ask_id: 'ask_1', note: 'Withdrawn: its document was sent. Answering it does nothing now.' }]);
  });
});

describe('D-410 slice 7, part 4 — a document\'s send, learned per template (§7.6)', () => {
  const TEMPLATE: AiAutomationTemplateAtom = { sha256: 'b'.repeat(64), mode: 'static', name: 'brief-template.md' };
  /** Order `n` paid and made on its own (Auto on), and its send answered when it asks. */
  const order = async (w: ReturnType<typeof world>, n: number, answer?: 'yes' | 'no') => {
    const case_id = await w.pay(n);
    await w.work.work(case_id);
    const ask = deliverAsks(w).find((each) => each.meta.payload.case_id === case_id);
    if (answer !== undefined && ask !== undefined) await w.work.answer(ask.meta.payload, answer);
    return { case_id, ask };
  };
  const deliveries = (w: ReturnType<typeof world>) => w.runs.filter((run) => run.request.recipe_id === AI_AUTOMATION_PAID_DOCUMENT_DELIVERY_RECIPE)
    .map((run) => (run.request.config as { submission_id: string }).submission_id);

  it.each(['prohibited', 'delivering elsewhere', 'disabled'] as const)('a stale delivery approval when %s neither sends nor teaches', async reason => {
    const w = world({ autoOn: true, template: { current: TEMPLATE } });
    const first = await order(w, 1);
    const dish = w.dish.current;
    if (reason === 'delivering elsewhere') w.move('approved');
    if (reason === 'disabled') w.dish.current = { ...dish, enabled: false };
    if (reason === 'prohibited') {
      const shut = ['auto', 'not_allowed', 'not_allowed', 'not_allowed', 'not_allowed'] as const;
      w.dish.current = { ...dish, ai_automation: { ...dish.ai_automation!,
        grid: { preset: 'custom', cells: { routine: shut, normal: shut, important: shut, critical: shut } } } };
    }
    await w.work.answer(first.ask!.meta.payload, 'yes');
    expect(deliveries(w)).toEqual([]);
    expect(w.actions(first.case_id).at(-1)?.outcome).toBe('withdrawn');
    w.dish.current = dish;
    expect((await order(w, 2)).ask?.message.text).toContain('0 of 3 approvals for this template');
  });

  it('asks until three approvals of documents from one template teach it; then, with Auto on, each goes without asking', async () => {
    const w = world({ autoOn: true, template: { current: TEMPLATE } });
    const first = await order(w, 1, 'yes');
    expect(first.ask?.message.text).toContain('0 of 3 approvals for this template');
    expect((await order(w, 2, 'yes')).ask?.message.text).toContain('1 of 3 approvals for this template');
    const third = await order(w, 3, 'yes');
    expect(third.ask?.message.text).toContain('2 of 3 approvals for this template; approving this one teaches it');
    expect(deliveries(w)).toEqual(['sub_1', 'sub_2', 'sub_3']);
    // Learned: the fourth order's document goes on its own, as its rule lets it, and its case is delivered.
    const fourth = await order(w, 4);
    expect(fourth.ask).toBeUndefined();
    expect(deliveries(w)).toEqual(['sub_1', 'sub_2', 'sub_3', 'sub_4']);
    expect(w.actions(fourth.case_id)).toEqual([
      { tool_name: AI_AUTOMATION_ORDER_GENERATE, decision: 'run', outcome: 'auto', rehearsal: 0 },
      { tool_name: AI_AUTOMATION_ORDER_DELIVER, decision: 'run', outcome: 'auto', rehearsal: 0 },
    ]);
    expect(w.caseOf().life).toMatchObject({ state: 'delivered', closed: true });
  });

  it('per template: another template, or the same in another mode, learns again; with no template it teaches nothing', async () => {
    const template = { current: TEMPLATE as AiAutomationTemplateAtom | null };
    const w = world({ autoOn: true, template });
    for (const n of [1, 2, 3]) await order(w, n, 'yes');
    template.current = { ...TEMPLATE, sha256: 'c'.repeat(64) };
    expect((await order(w, 4)).ask?.message.text).toContain('0 of 3 approvals for this template');
    template.current = { ...TEMPLATE, mode: 'ai' };
    expect((await order(w, 5)).ask?.message.text).toContain('0 of 3 approvals for this template');
    // Its name names the rule only: renamed, it is the same template.
    template.current = { ...TEMPLATE, name: 'renamed.md' };
    expect((await order(w, 6)).ask).toBeUndefined();
    // A dish naming no template, or one Recued cannot read: nothing to learn it by, so it asks and says no learning.
    template.current = null;
    const unnamed = await order(w, 7, 'yes');
    expect(unnamed.ask).toBeDefined();
    expect(unnamed.ask?.message.text).not.toContain('approvals');
  });

  it('the owner\'s no, or a send that failed once let go, starts its count again', async () => {
    const w = world({ autoOn: true, template: { current: TEMPLATE } });
    await order(w, 1, 'yes');
    await order(w, 2, 'yes');
    await order(w, 3, 'no');
    expect((await order(w, 4, 'yes')).ask?.message.text).toContain('0 of 3 approvals for this template');
    const failing = world({ autoOn: true, deliver: 'nothing', template: { current: TEMPLATE } });
    await order(failing, 1, 'yes');
    expect((await order(failing, 2, 'yes')).ask?.message.text).toContain('0 of 3 approvals for this template');
    // One a learned rule let go that left its order undelivered resets it too: the next asks again from nothing.
    const options: Parameters<typeof world>[0] = { autoOn: true, template: { current: TEMPLATE } };
    const learned = world(options);
    for (const n of [1, 2, 3]) await order(learned, n, 'yes');
    options!.deliver = 'nothing';
    expect((await order(learned, 4)).ask).toBeUndefined();
    options!.deliver = undefined;
    expect((await order(learned, 5)).ask?.message.text).toContain('0 of 3 approvals for this template');
  });

  it('in rehearsal it learns too, and still asks: what it learned goes once Auto is on', async () => {
    const w = world({ template: { current: TEMPLATE } });
    // In rehearsal making it asks too: the owner says yes to both.
    const answerAll = async (n: number) => {
      const case_id = await w.pay(n);
      await w.work.work(case_id);
      for (const ask of w.asks.filter((each) => each.meta.payload.case_id === case_id)) await w.work.answer(ask.meta.payload, 'yes');
      return w.asks.filter((each) => each.meta.payload.case_id === case_id && each.meta.payload.action === AI_AUTOMATION_ORDER_DELIVER);
    };
    for (const n of [1, 2, 3]) await answerAll(n);
    const fourth = await answerAll(4);
    expect(fourth).toHaveLength(1);
    expect(fourth[0]!.message.text).toContain('once Auto is on');
  });

  it('a payer Stripe names otherwise asks every time, learned or not', async () => {
    const w = world({ autoOn: true, template: { current: TEMPLATE } });
    for (const n of [1, 2, 3]) await order(w, n, 'yes');
    w.payerReads.mockResolvedValue('someone@else.example');
    const fifth = await order(w, 4);
    expect(fifth.ask?.message.text).toContain('the email on the form is not the one Stripe has for the payer');
  });

  // D-410 slice 11 — a placeholder left in its AI's draft (driven live: "Preparation Date: [Date]").
  const AI_TEMPLATE: AiAutomationTemplateAtom = { ...TEMPLATE, mode: 'ai' };

  it('slice 11 — learned, with Auto on, a draft left with a placeholder still asks, naming it; its case keeps what was read',
    async () => {
      const options: Parameters<typeof world>[0] = { autoOn: true, template: { current: AI_TEMPLATE } };
      const w = world(options);
      for (const n of [1, 2, 3]) await order(w, n, 'yes');
      options!.draft = 'Preparation Date: [Date]\n\nThe brief.';
      const fourth = await order(w, 4);
      expect(fourth.ask?.message.text).toContain(`Asks every time: ${AI_AUTOMATION_ORDER_WORDS.draft_placeholder}: [Date]`);
      expect(w.caseOf().life).toMatchObject({ state: 'made', draft: { artifact_hash: PDF.content_sha256, placeholders: ['[Date]'] } });
      expect(deliveries(w)).toEqual(['sub_1', 'sub_2', 'sub_3']);
      // The next, nothing left in its draft, goes on its own: what it learned stands.
      options!.draft = undefined;
      expect((await order(w, 5)).ask).toBeUndefined();
      expect(deliveries(w)).toEqual(['sub_1', 'sub_2', 'sub_3', 'sub_5']);
    });

  it('slice 11 — a draft its run did not hand over is unchecked: it asks every time where its dish drafts with AI; filled in'
    + ' with no AI, it is learned as before', async () => {
    const ai: Parameters<typeof world>[0] = { autoOn: true, template: { current: AI_TEMPLATE } };
    const drafting = world(ai);
    for (const n of [1, 2, 3]) await order(drafting, n, 'yes');
    ai!.draft = 'unread';
    expect((await order(drafting, 4)).ask?.message.text).toContain(`Asks every time: ${AI_AUTOMATION_ORDER_WORDS.draft_unchecked}`);
    // Made, with no draft kept: an order's life, so the absence is its own and not another playbook's.
    const drafted = drafting.caseOf().life;
    expect(drafted).toMatchObject({ playbook: 'order', state: 'made' });
    expect(drafted.playbook === 'order' ? drafted.draft : undefined).toBeUndefined();
    const filled: Parameters<typeof world>[0] = { autoOn: true, template: { current: TEMPLATE }, draft: 'skipped' };
    const fillingIn = world(filled);
    for (const n of [1, 2, 3]) await order(fillingIn, n, 'yes');
    filled!.draft = 'unread';
    expect((await order(fillingIn, 4)).ask).toBeUndefined();
  });

  it('slice 11 — the draft is read from D-200\'s own step: its placeholders, none for a dish that wrote none, nothing for a run'
    + ' that never reached it or a draft that is no text', () => {
    const ran = (result: unknown) => [{ id: AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP, skipped: false, result }];
    expect(paidDocumentDraftRead(ran('Dear [Name], see [our site](https://a.example) and [Name] by [Date].')))
      .toEqual({ placeholders: ['[Name]', '[Date]'] });
    expect(paidDocumentDraftRead(ran('The brief, written in full.'))).toEqual({ placeholders: [] });
    expect(paidDocumentDraftRead([{ id: AI_AUTOMATION_PAID_DOCUMENT_DRAFT_STEP, skipped: true, result: undefined }])).toEqual({ placeholders: [] });
    expect(paidDocumentDraftRead([])).toBeUndefined();
    expect(paidDocumentDraftRead([{ id: 'another_step', skipped: false, result: '[Date]' }])).toBeUndefined();
    expect(paidDocumentDraftRead(ran({ content: '[Date]' }))).toBeUndefined();
    // Kept to a few: enough to say why it asks.
    expect(paidDocumentDraftRead(ran(Array.from({ length: 12 }, (_, i) => `[Field ${'x'.repeat(i + 1)}]`).join(' ')))?.placeholders)
      .toHaveLength(8);
  });
});

describe('D-410 part 5d — the ask to send names its document by its saved file', () => {
  const documentRow = async (document: { name: string; bytes: number } | null | 'throws' | undefined) => {
    const w = world({ autoOn: true, ...(document !== undefined ? { document } : {}) });
    const case_id = await w.pay();
    await w.work.work(case_id);
    const [ask] = deliverAsks(w);
    return ask?.message.text.split('\n').find((line) => line.startsWith('Document: '));
  };

  it('by its file\'s name and size, beside the SHA-256 its yes sends', async () => {
    expect(await documentRow({ name: 'report-hannah.pdf', bytes: 48_000 }))
      .toBe(`Document: report-hannah.pdf · 47 KB · SHA-256 ${PDF.content_sha256}`);
  });

  it('as "The PDF" when its file is not kept here, cannot be read, or nothing reads it; the ask still goes', async () => {
    const plain = `Document: The PDF · SHA-256 ${PDF.content_sha256}`;
    expect(await documentRow(null)).toBe(plain);
    expect(await documentRow('throws')).toBe(plain);
    expect(await documentRow(undefined)).toBe(plain);
    // A name of spaces names nothing; an empty file has no size to say.
    expect(await documentRow({ name: '  ', bytes: 0 })).toBe(plain);
  });
});

describe('D-410 ruling 33 — Stripe\'s disputes, read by the paid orders\' sweep', () => {
  const DAY = 86_400_000;
  const dispute = (dispute_id: string, payment_id: string, created_at: number, due_at?: number): StripeDispute =>
    ({ dispute_id, payment_id, created_at, ...(due_at !== undefined ? { due_at } : {}) });
  const TOLD = 'The order for “One research brief” (hannah@mailbox.example) needs you: its payment is disputed, and its response'
    + ' is due by 20 January 1970.';

  it('starts at its first read; one since, of an order paid in the last 120 days, raises its case and tells the owner once, '
    + 'saying when its response is due', async () => {
    const stripe = { list: [] as StripeDispute[] };
    const w = world({ disputes: stripe });
    await w.pay();
    expect(w.caseOf().rank).toBe('routine');
    // One from before its first read is never told: the read starts there.
    stripe.list.push(dispute('du_0', 'pi_1', DAY));
    w.clock.at = 2 * DAY;
    await w.work.sweep();
    expect(w.disputeReads).not.toHaveBeenCalled();
    w.clock.at = 3 * DAY;
    stripe.list.push(dispute('du_1', 'pi_1', 2 * DAY + 60_000, Date.UTC(1970, 0, 20, 12)));
    await w.work.sweep();
    expect(w.disputeReads).toHaveBeenLastCalledWith('stripe-shop', 2 * DAY - AI_AUTOMATION_ORDER_DISPUTE_OVERLAP_MS);
    expect(w.caseOf()).toMatchObject({ rank: 'important', life: { state: 'disputed', dispute_id: 'du_1' } });
    const told = w.notices.filter((notice) => notice.message.text.includes('disputed'));
    expect(told.map((notice) => [notice.dish_id, notice.message.title, notice.message.text]))
      .toEqual([['dsh_docs', 'AI automation: an order needs you', TOLD]]);
    // Read again from where it stopped, its overlap finding the same dispute: told once.
    stripe.list.push(dispute('du_late', 'pi_1', 3 * DAY - 60_000));
    w.clock.at = 4 * DAY;
    await w.work.sweep();
    expect(w.disputeReads).toHaveBeenLastCalledWith('stripe-shop', 3 * DAY - AI_AUTOMATION_ORDER_DISPUTE_OVERLAP_MS);
    expect(w.notices.filter((notice) => notice.message.text.includes('disputed'))).toHaveLength(2);
    expect(w.caseOf().life).toMatchObject({ dispute_id: 'du_late' });
    w.clock.at = 5 * DAY;
    await w.work.sweep();
    expect(w.notices.filter((notice) => notice.message.text.includes('disputed'))).toHaveLength(2);
  });

  it('tells nothing of a dispute of an order paid more than 120 days before it, or of a payment no order here took', async () => {
    const stripe = { list: [] as StripeDispute[] };
    const w = world({ disputes: stripe });
    await w.pay();
    const disputed = () => w.notices.filter((notice) => notice.message.text.includes('disputed'));
    w.clock.at = 118 * DAY;
    await w.work.sweep();
    // Within its 120 days: told.
    stripe.list.push(dispute('du_in', 'pi_1', 119 * DAY));
    w.clock.at = 119 * DAY + 60_000;
    await w.work.sweep();
    expect(w.caseOf().life).toMatchObject({ dispute_id: 'du_in' });
    expect(disputed()).toHaveLength(1);
    // Past them, or of a payment no order here took: nothing.
    stripe.list.push(dispute('du_old', 'pi_1', NOW + 120 * DAY + 1), dispute('du_other', 'pi_9', 120 * DAY + 3_000));
    w.clock.at = 121 * DAY;
    await w.work.sweep();
    expect(w.disputeReads).toHaveBeenCalledTimes(2);
    expect(w.caseOf().life).toMatchObject({ dispute_id: 'du_in' });
    expect(disputed()).toHaveLength(1);
  });

  it('a delivered order\'s case is told too, kept closed; a paused automation\'s too, its facts followed while it waits', async () => {
    const stripe = { list: [] as StripeDispute[] };
    const w = world({ disputes: stripe });
    await w.pay();
    // Its document made and delivered, as the order store sees D-200's runs.
    w.pin();
    w.deliver();
    await settle();
    expect(w.caseOf()).toMatchObject({ state: 'closed', life: { state: 'delivered' } });
    w.clock.at = DAY;
    await w.work.sweep();
    w.pause.now = 'Pause AI';
    stripe.list.push(dispute('du_1', 'pi_1', DAY + 60_000));
    w.clock.at = 2 * DAY;
    await w.work.sweep();
    expect(w.caseOf()).toMatchObject({ state: 'closed', rank: 'important', life: { state: 'disputed', dispute_id: 'du_1' } });
    expect(w.notices.at(-1)?.message.text).toContain('needs you: its payment is disputed.');
  });

  it('a read that fails is said to the log, and the next sweep reads from where the last stopped; with no connection, none', async () => {
    const stripe = { list: 'throws' as StripeDispute[] | 'throws' };
    const w = world({ disputes: stripe as { list: StripeDispute[] | 'throws' } });
    await w.pay();
    w.clock.at = DAY;
    await w.work.sweep();
    w.clock.at = 2 * DAY;
    await w.work.sweep();
    expect(w.logs).toEqual([{ message: 'ai automation: Stripe\'s disputes were not read',
      detail: { connection: 'stripe-shop', error: 'Stripe is down' } }]);
    stripe.list = [dispute('du_1', 'pi_1', DAY + 60_000)];
    w.clock.at = 3 * DAY;
    await w.work.sweep();
    expect(w.disputeReads).toHaveBeenLastCalledWith('stripe-shop', DAY - AI_AUTOMATION_ORDER_DISPUTE_OVERLAP_MS);
    expect(w.caseOf().life).toMatchObject({ dispute_id: 'du_1' });
    const none = world({ disputes: { list: [dispute('du_1', 'pi_1', 2_000)], connection: null } });
    await none.pay();
    none.clock.at = DAY;
    await none.work.sweep();
    none.clock.at = 2 * DAY;
    await none.work.sweep();
    expect(none.disputeReads).not.toHaveBeenCalled();
  });

  it('a Stripe Dispute object, read: its payment intent, plain or expanded, its times, and none that names no payment', () => {
    expect(stripeDisputeOf({ id: 'du_1', object: 'dispute', payment_intent: 'pi_1', created: 1_700_000_000,
      evidence_details: { due_by: 1_700_600_000 } })).toEqual({ dispute_id: 'du_1', payment_id: 'pi_1', created_at: 1_700_000_000_000,
      due_at: 1_700_600_000_000 });
    expect(stripeDisputeOf({ id: 'du_2', payment_intent: { id: 'pi_2' }, created: '1700000000', evidence_details: { due_by: null } }))
      .toEqual({ dispute_id: 'du_2', payment_id: 'pi_2', created_at: 1_700_000_000_000 });
    for (const bad of [null, [], { id: 'du_3', charge: 'ch_3', created: 1 }, { id: 'x', payment_intent: 'pi_4', created: 1 },
      { id: 'du_5', payment_intent: 'pi_5' }, { id: 'du_6', payment_intent: 'ch_6', created: 1 }]) {
      expect(stripeDisputeOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('read through its pack as the payer is: on D-320\'s connection, its envelope or its list; none where its pack has no read', async () => {
    const answers: unknown[] = [];
    const readRecord = vi.fn(async () => answers.shift());
    const deps = (operations: Record<string, unknown> | undefined) => ({
      manifestOf: () => (operations === undefined ? undefined : { operations }) as never, contractScan: () => undefined,
      enrolled: () => undefined, readRecord: readRecord as never,
    });
    expect(createStripeDisputeReads(deps(undefined)).state()).toBe('not_installed');
    expect(createStripeDisputeReads(deps({})).state()).toBe('outdated');
    // With the read, the connection is D-320's: none set up here, so none.
    expect(createStripeDisputeReads(deps({ 'dispute.list': {} })).state()).toBe('no_connection');
    const reads = createStripeDisputeReads(deps({ 'dispute.list': {} }));
    const one = { id: 'du_1', payment_intent: 'pi_1', created: 1_700_000_000 };
    answers.push({ status: 200, headers: {}, result: [one, { id: 'du_x' }] }, { status: 200, result: { data: [one] } }, { data: [one] }, { result: 7 });
    expect(await reads.since('stripe-shop', 1_699_999_999_500)).toEqual([stripeDisputeOf(one)]);
    expect(readRecord).toHaveBeenLastCalledWith(expect.objectContaining({
      ingredient_id: 'seller-stripe', operation_key: 'dispute.list', connection: 'stripe-shop',
      args: { 'query.created[gt]': '1699999999' },
    }));
    expect(await reads.since('stripe-shop', 0)).toEqual([stripeDisputeOf(one)]);
    expect(await reads.since('stripe-shop', 0)).toEqual([stripeDisputeOf(one)]);
    await expect(reads.since('stripe-shop', 0)).rejects.toThrow('Stripe\'s answer is not a list of disputes');
  });

  it('the order a Stripe payment paid; none for another provider, another payment, or none named', async () => {
    const w = world();
    w.payOnly(1);
    const key = w.orderKey();
    expect(w.orders.getOrderByPayment('stripe', 'pi_1')?.order_key).toBe(key);
    expect(w.orders.getOrderByPayment('paddle', 'pi_1')).toBeNull();
    expect(w.orders.getOrderByPayment('stripe', 'pi_404')).toBeNull();
    expect(w.orders.getOrderByPayment('stripe', '')).toBeNull();
  });
});

